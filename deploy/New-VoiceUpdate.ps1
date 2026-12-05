[CmdletBinding()]
param([Parameter(Mandatory)][string]$OutputDirectory)

$ErrorActionPreference = 'Stop'
$repo = (Resolve-Path -LiteralPath (Join-Path $PSScriptRoot '..')).Path
$files = @('backend/access.py','backend/audio.py','backend/main.py','backend/providers.py',
           'backend/schemas.py','backend/requirements.txt','frontend/assets/phrases.json')
$changes = & git -C $repo status --porcelain
if ($LASTEXITCODE -ne 0 -or $changes) { throw 'Se requiere un árbol de trabajo limpio.' }
$commit = & git -C $repo rev-parse HEAD
if ($LASTEXITCODE -ne 0 -or $commit -notmatch '^[a-f0-9]{40}$') { throw 'HEAD no identificado.' }
if (Test-Path -LiteralPath $OutputDirectory) { throw 'Usa un directorio de salida nuevo.' }
$destination = (New-Item -ItemType Directory -Path $OutputDirectory).FullName
$bundle = Join-Path $destination 'iot-voice-ec2.zip'
& git -C $repo archive --format=zip "--output=$bundle" $commit -- $files
if ($LASTEXITCODE -ne 0) { throw 'No se pudo crear el ZIP.' }
(Get-FileHash -LiteralPath $bundle).Hash | Set-Content -LiteralPath "$bundle.sha256" -Encoding ASCII
Set-Content -LiteralPath (Join-Path $destination 'commit.txt') -Value $commit -Encoding ASCII
foreach ($name in 'Update-VoiceAux.ps1', 'Test-VoiceRoutes.ps1') {
    Copy-Item -LiteralPath (Join-Path $PSScriptRoot $name) -Destination $destination
}
Get-ChildItem -LiteralPath $destination -File | Sort-Object Name | ForEach-Object {
    '{0}  {1}' -f (Get-FileHash -LiteralPath $_.FullName).Hash, $_.Name
} | Set-Content -LiteralPath (Join-Path $destination 'SHA256SUMS.txt') -Encoding ASCII
Write-Output "Commit: $commit"
Write-Output "Paquete: $destination"
