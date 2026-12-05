[CmdletBinding(DefaultParameterSetName='Apply')]
param(
    [Parameter(Mandatory,ParameterSetName='Apply')][string]$Bundle,
    [Parameter(ParameterSetName='Apply')][switch]$ValidateOnly,
    [Parameter(Mandatory,ParameterSetName='Rollback')][string]$RollbackFrom,
    [string]$Root = 'C:\ProgramData\IoTVoiceControl',
    [string]$TaskName = 'IoTVoiceControl'
)

$ErrorActionPreference = 'Stop'
$rootItem = Get-Item -LiteralPath $Root
if (-not $rootItem.PSIsContainer -or ($rootItem.Attributes -band [IO.FileAttributes]::ReparsePoint)) {
    throw 'La raíz debe ser un directorio normal.'
}
$Root = $rootItem.FullName
$python = Join-Path $Root '.venv\Scripts\python.exe'
$probe = Join-Path $PSScriptRoot 'Test-VoiceRoutes.ps1'
$store = Join-Path $Root 'voice-update-backups'
$payload = @('backend/access.py','backend/audio.py','backend/main.py','backend/providers.py',
             'backend/schemas.py','frontend/assets/phrases.json')
$files = $payload + 'backend/requirements.txt'
$envFile = Join-Path $Root 'backend\.env'

function Get-Listener {
    Get-NetTCPConnection -LocalPort 8001 -State Listen -ErrorAction SilentlyContinue
}
function Assert-VoiceListener {
    $listeners = @(Get-Listener)
    if ($listeners.Count -ne 1 -or $listeners[0].LocalAddress -ne '127.0.0.1') {
        throw '8001 debe escuchar exclusivamente en 127.0.0.1.'
    }
    $process = Get-CimInstance Win32_Process -Filter "ProcessId=$($listeners[0].OwningProcess)"
    if ($process.CommandLine -notlike "*$python*" -or $process.CommandLine -notmatch 'uvicorn\s+backend\.main:app') {
        throw 'El listener 8001 no corresponde al auxiliar documentado.'
    }
    if (Get-NetTCPConnection -LocalPort 8002 -State Listen -ErrorAction SilentlyContinue) {
        throw 'Se detectó un listener en 8002.'
    }
}
function Assert-Health([switch]$Extended) {
    Assert-VoiceListener
    $api = 'http://127.0.0.1:8001'
    $health = Invoke-RestMethod "$api/voice/health" -TimeoutSec 4
    if ($health.status -ne 'ok' -or $health.providers.groq.configurado -ne $true) {
        throw 'Salud local o configuración de Groq no válida.'
    }
    if ($Extended) {
        $spec = Invoke-RestMethod "$api/voice/openapi.json" -TimeoutSec 4
        $schema = $spec.paths.'/voice/interpret'.post.requestBody.content.'multipart/form-data'.schema
        if ($schema.properties.modo.enum -notcontains 'extendido' -or
            $spec.components.schemas.Proposal.properties.duracion_ms.maximum -ne 10000) {
            throw 'El contrato extendido no aparece en loopback.'
        }
    }
}
function Stop-Auxiliary {
    if (@(Get-Listener).Count) { Assert-VoiceListener }
    if ((Get-ScheduledTask -TaskPath '\' -TaskName $TaskName).State -eq 'Running') {
        Stop-ScheduledTask -TaskPath '\' -TaskName $TaskName
    }
    for ($i = 0; $i -lt 20; $i++) {
        if (-not @(Get-Listener).Count -and
            (Get-ScheduledTask -TaskPath '\' -TaskName $TaskName).State -ne 'Running') { return }
        Start-Sleep -Seconds 1
    }
    throw 'El auxiliar no se detuvo en el plazo.'
}
function Start-Auxiliary([switch]$Extended) {
    if (@(Get-Listener).Count) { throw 'El puerto 8001 está ocupado antes de arrancar.' }
    Start-ScheduledTask -TaskPath '\' -TaskName $TaskName
    for ($i = 0; $i -lt 25; $i++) {
        try { Assert-Health -Extended:$Extended; return }
        catch { Start-Sleep -Seconds 1 }
    }
    throw 'No se pudo comprobar el arranque y contrato del auxiliar.'
}
function Copy-Payload([string]$Source) {
    foreach ($relative in $payload) {
        [IO.File]::WriteAllBytes((Join-Path $Root $relative), [IO.File]::ReadAllBytes((Join-Path $Source $relative)))
    }
}
function Restore-Backup([string]$Folder) {
    $backup = Get-Item -LiteralPath $Folder
    if (-not $backup.PSIsContainer -or $backup.Parent.FullName -ne $store -or
        ($backup.Attributes -band [IO.FileAttributes]::ReparsePoint)) { throw 'Ruta de respaldo no válida.' }
    $manifest = Get-Content -LiteralPath (Join-Path $Folder 'backup.json') -Raw | ConvertFrom-Json
    if ($manifest.root -ne $Root) { throw 'El respaldo pertenece a otra instalación.' }
    $previous = Join-Path $Folder 'previous'
    foreach ($relative in $payload) {
        $expected = $manifest.hashes.PSObject.Properties[$relative].Value
        if ((Get-FileHash -LiteralPath (Join-Path $previous $relative)).Hash -ne $expected) {
            throw "Respaldo inválido: $relative."
        }
    }
    Stop-Auxiliary
    Copy-Payload $previous
    foreach ($relative in $payload) {
        if ((Get-FileHash -LiteralPath (Join-Path $Root $relative)).Hash -ne $manifest.hashes.PSObject.Properties[$relative].Value) {
            throw "No se restauró el hash de $relative."
        }
    }
    Start-Auxiliary
    & $probe -Phase Verify -Snapshot (Join-Path $Folder 'routes.json') -ResolveToLoopback
    Write-Host "Reversión verificada: $Folder"
}

foreach ($relative in $files + 'backend/.env') {
    $item = Get-Item -LiteralPath (Join-Path $Root $relative)
    if ($item.PSIsContainer -or ($item.Attributes -band [IO.FileAttributes]::ReparsePoint)) {
        throw "Archivo instalado no regular: $relative."
    }
}
if (-not $ValidateOnly) {
    $principal = [Security.Principal.WindowsPrincipal]::new([Security.Principal.WindowsIdentity]::GetCurrent())
    if (-not $principal.IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)) {
        throw 'Ejecuta PowerShell como administrador.'
    }
    $task = Get-ScheduledTask -TaskPath '\' -TaskName $TaskName
    $action = @($task.Actions)
    if ($action.Count -ne 1 -or $action[0].Execute.Trim('"') -ne $python -or
        $action[0].WorkingDirectory.TrimEnd('\') -ne $Root -or
        $action[0].Arguments -notmatch '^-m uvicorn backend\.main:app --host 127\.0\.0\.1 --port 8001(?:\s|$)') {
        throw 'La tarea no corresponde al auxiliar documentado.'
    }
}
if ($PSCmdlet.ParameterSetName -eq 'Rollback') {
    Restore-Backup ((Resolve-Path -LiteralPath $RollbackFrom).Path)
    return
}

$Bundle = (Resolve-Path -LiteralPath $Bundle).Path
$expectedHash = (Get-Content -LiteralPath "$Bundle.sha256" -Raw).Trim()
if ($expectedHash -notmatch '^[A-Fa-f0-9]{64}$' -or (Get-FileHash -LiteralPath $Bundle).Hash -ne $expectedHash) {
    throw 'SHA-256 del paquete incorrecto.'
}
Add-Type -AssemblyName System.IO.Compression.FileSystem
$zip = [IO.Compression.ZipFile]::OpenRead($Bundle)
try {
    $seen = @()
    foreach ($entry in $zip.Entries) {
        if ($entry.FullName -cin @('backend/', 'frontend/', 'frontend/assets/') -and $entry.Length -eq 0) { continue }
        if ($entry.FullName -cnotin $files -or $entry.FullName -in $seen -or $entry.Length -gt 1048576) {
            throw 'El ZIP contiene una entrada no permitida.'
        }
        $seen += $entry.FullName
    }
    if ($seen.Count -ne $files.Count) { throw 'Faltan archivos requeridos en el ZIP.' }
} finally { $zip.Dispose() }

$staging = Join-Path $env:TEMP ('iot-voice-stage-' + [Guid]::NewGuid().ToString('N'))
[IO.Compression.ZipFile]::ExtractToDirectory($Bundle, $staging)
$manifestNow = (Get-Content -LiteralPath (Join-Path $Root 'backend\requirements.txt')) -join [char]10
$manifestNew = (Get-Content -LiteralPath (Join-Path $staging 'backend\requirements.txt')) -join [char]10
if ($manifestNow -cne $manifestNew) { throw 'Cambió requirements.txt. No se modifica el entorno virtual.' }

$offlineCheck = @"
import importlib.metadata
import os
from pathlib import Path
import sys

root = Path(sys.argv[1])
sys.path.insert(0, str(root))
for key in ("GROQ_API_KEY", "GEMINI_API_KEY"):
    os.environ.pop(key, None)
os.environ["VOICE_ENV"] = "production"
for requirement in (root / "backend/requirements.txt").read_text(encoding="utf-8-sig").splitlines():
    package, expected = requirement.split("==", 1)
    if importlib.metadata.version(package) != expected:
        raise SystemExit(f"Dependencia instalada fuera del pin: {package}")
from backend.main import app
from backend.schemas import parse_instruction
assert app.openapi()["components"]["schemas"]["Proposal"]["properties"]["duracion_ms"]["maximum"] == 10000
assert parse_instruction("Haz lo contrario de avanzar y ve al lado opuesto de la derecha") == (6, None)
"@
$offlineCheck | & $python -I - $staging
if ($LASTEXITCODE -ne 0) { throw 'Falló la comprobación local del paquete o de sus dependencias.' }
& $python -m pip check
if ($LASTEXITCODE -ne 0) { throw 'El entorno virtual instalado tiene dependencias inconsistentes.' }
if ($ValidateOnly) {
    Write-Host "Paquete y entorno verificados sin detener la tarea. Staging: $staging"
    return
}

if ($task.State -ne 'Running') { throw 'Se esperaba un auxiliar saludable antes de actualizar.' }
Assert-Health
if (-not (Test-Path -LiteralPath $store)) { New-Item -ItemType Directory -Path $store | Out-Null }
if ((Get-Item -LiteralPath $store).Attributes -band [IO.FileAttributes]::ReparsePoint) {
    throw 'El directorio de respaldos no puede ser un punto de reanálisis.'
}
$journalName = (Get-Date -Format 'yyyyMMdd-HHmmss') + '-' + [Guid]::NewGuid().ToString('N').Substring(0,8)
$journal = (New-Item -ItemType Directory -Path (Join-Path $store $journalName)).FullName
$previous = Join-Path $journal 'previous'
New-Item -ItemType Directory -Path (Join-Path $previous 'backend'), (Join-Path $previous 'frontend\assets') -Force | Out-Null
$routeSnapshot = Join-Path $journal 'routes.json'
& $probe -Phase Baseline -Snapshot $routeSnapshot -ResolveToLoopback
& $probe -Phase Verify -Snapshot $routeSnapshot -ResolveToLoopback
$hashes = @{}
$acls = @{}
foreach ($relative in $payload) {
    $installed = Join-Path $Root $relative
    $saved = Join-Path $previous $relative
    Copy-Item -LiteralPath $installed -Destination $saved
    $hashes[$relative] = (Get-FileHash -LiteralPath $installed).Hash
    if ((Get-FileHash -LiteralPath $saved).Hash -ne $hashes[$relative]) { throw "Respaldo incompleto: $relative." }
    $acls[$relative] = (Get-Acl -LiteralPath $installed).Sddl
}
@{ root = $Root; hashes = $hashes } | ConvertTo-Json -Depth 4 |
    Set-Content -LiteralPath (Join-Path $journal 'backup.json') -Encoding UTF8
$envStamp = (Get-Item -LiteralPath $envFile).LastWriteTimeUtc
$envAcl = (Get-Acl -LiteralPath $envFile).Sddl
$taskXml = Export-ScheduledTask -TaskPath '\' -TaskName $TaskName
Write-Host "Respaldo antes de intervenir: $journal"
$writing = $false
try {
    Stop-Auxiliary
    $writing = $true
    Copy-Payload $staging
    foreach ($relative in $payload) {
        $installed = Join-Path $Root $relative
        if ((Get-Acl -LiteralPath $installed).Sddl -ne $acls[$relative] -or
            (Get-FileHash -LiteralPath $installed).Hash -ne (Get-FileHash -LiteralPath (Join-Path $staging $relative)).Hash) {
            throw "El hash o la ACL instalada no coincide: $relative."
        }
    }
    Start-Auxiliary -Extended
    & $probe -Phase Verify -Snapshot $routeSnapshot -ResolveToLoopback
    if ((Get-Item -LiteralPath $envFile).LastWriteTimeUtc -ne $envStamp -or
        (Get-Acl -LiteralPath $envFile).Sddl -ne $envAcl -or
        (Export-ScheduledTask -TaskPath '\' -TaskName $TaskName) -ne $taskXml) {
        throw 'La configuración privada o la definición de la tarea cambió durante la actualización.'
    }
    Write-Host "Actualización verificada. Respaldo: $journal"
} catch {
    $failure = $_.Exception.Message
    if ($writing) {
        try { Restore-Backup $journal }
        catch { throw "No se verificó la reversión. Respaldo: $journal. $($_.Exception.Message)" }
        throw "Actualización revertida. Motivo: $failure"
    }
    if (-not @(Get-Listener).Count -and (Get-ScheduledTask -TaskPath '\' -TaskName $TaskName).State -ne 'Running') {
        Start-Auxiliary
    }
    throw
}
