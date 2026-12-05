# Instalación inicial · EC2 Windows Server y GitHub Pages

Para el servicio ya instalado, sigue la [actualización final y reversible](actualizacion-final.md).

Ejecutar este procedimiento únicamente durante la ventana autorizada. Para esta preparación se eligió transferir un ZIP por el canal RDP existente, ejecutar Uvicorn como una tarea propia de Windows con identidad Local Service y publicar Pages con un workflow manual. Las rutas y el archivo Caddy reales se comprobarán en la instancia. El candidato parte del Caddyfile estable 4.3. [Transferencia por RDP](https://docs.aws.amazon.com/us_en/AWSEC2/latest/UserGuide/connect-to-linux-instanceWindowsFileTransfer.html) · [Caddy de referencia](https://github.com/yori7v7/vehiculo_iot_api_dev/blob/4561b8aee97587b4eb77c17bb09692e6f1ca861f/deploy/windows/Caddyfile)

Preparación local verificada con Caddy 2.11.9, actionlint 1.7.12 y un ensayo de ambas fases de la sonda con respuestas de prueba. La sonda rechazó un cambio simulado de OpenAPI. Se inspeccionaron los dos artefactos y se cargó el ZIP del auxiliar localmente en modo producción para verificar CORS, bearer y ausencia del laboratorio. Estas comprobaciones no confirman el estado de la instancia ni del repositorio remoto.

## Requisitos y permisos

- **PC de trabajo.** Git, PowerShell, lector de ZIP y acceso al repositorio. Para Pages, acceso de escritura a `main`, permiso para ejecutar Actions y acceso administrativo para configurar Pages y el entorno `github-pages`.
- **EC2 Windows.** Acceso mediante el canal administrativo existente y PowerShell elevado para crear la carpeta, fijar ACL, registrar la tarea y recargar Caddy. Python 3.14 x64 para todos los usuarios. La combinación probada localmente fue Python 3.14.8 y FFmpeg 9.0.2 del paquete `imageio-ffmpeg`. Conserva el runtime del backend IoT ya instalado.
- **Red.** La instancia necesita salida HTTPS para instalar dependencias, contactar al backend 4.3 y consultar Groq. Confirma en AWS que la IP pública vigente corresponde al hostname `100-30-4-62.nip.io` tras el arranque. Usa la entrada 443 y las reglas administrativas existentes. Uvicorn escucha solo en `127.0.0.1:8001`. El laboratorio 8002 queda excluido del ZIP, de la tarea y del proxy.
- **Prueba autenticada posterior.** Cuenta de comprador con permiso para la unidad 1 y hardware desconectado. Login, logout y ticket tienen efectos en el backend existente y corresponden a la ventana de integración autorizada. Los pasos de salud y CORS se pueden completar sin ellos.

## Terminal 1 · PC de trabajo, empaquetado y transferencia

Construye el artefacto desde los archivos versionados del commit local. Conserva el ZIP y su hash para la instalación. Copia por redirección de unidad RDP el ZIP, su archivo SHA256 y los dos archivos de despliegue que se pasan a la carpeta de transferencia. En RDP elige la unidad que contiene dicha carpeta en **Recursos locales → Más → Unidades**. El ejemplo usa la unidad C mediante `\\tsclient\C`.

    Set-Location 'C:\Users\alf13\Documents\practica-5-3-ia-iot'
    $ErrorActionPreference = 'Stop'
    $voiceTransfer = Join-Path $env:USERPROFILE 'iot-voice-transfer'
    New-Item -ItemType Directory -Path $voiceTransfer -Force | Out-Null
    $voiceZip = Join-Path $voiceTransfer 'iot-voice-ec2.zip'
    git archive --format=zip --output=$voiceZip HEAD -- backend/access.py backend/audio.py backend/main.py backend/providers.py backend/schemas.py backend/requirements.txt frontend/assets/phrases.json
    if ($LASTEXITCODE -ne 0) { throw 'Falló git archive.' }
    (Get-FileHash -LiteralPath $voiceZip -Algorithm SHA256).Hash | Set-Content -LiteralPath "$voiceZip.sha256" -Encoding Ascii
    Copy-Item -LiteralPath deploy/Test-VoiceRoutes.ps1,deploy/voice-routes.caddy -Destination $voiceTransfer
    git rev-parse HEAD
    tar.exe -tf $voiceZip
    Get-Item -LiteralPath $voiceTransfer | Select-Object -ExpandProperty FullName

El listado del ZIP debe contener los seis archivos de `backend` indicados y `frontend/assets/phrases.json`. La llave y el archivo `backend/.env` se configuran directamente en EC2 y quedan fuera de la transferencia.

## Terminal 2 · EC2, PowerShell elevado

### Línea base y preparación del auxiliar

Identifica el comando de inicio de Caddy y confirma qué binario, Caddyfile y dirección administrativa usa. Si el servicio arranca con una envoltura o `--resume`, identifica primero su origen persistente de configuración. El procedimiento de reemplazo de archivo presupone que Caddy arranca desde un Caddyfile. Ejecuta esta parte antes de editar ese archivo.

    $ErrorActionPreference = 'Stop'
    $voiceRoot = 'C:\ProgramData\IoTVoiceControl'
    $voiceRdp = Read-Host 'Ruta RDP de la carpeta iot-voice-transfer (por ejemplo \\tsclient\C\Users\...\iot-voice-transfer)'
    if (Test-Path -LiteralPath $voiceRoot) { throw 'La carpeta ya existe. Revisa la instalación antes de continuar.' }
    if (Get-NetTCPConnection -LocalPort 8001,8002 -State Listen -ErrorAction SilentlyContinue) {
        throw 'Hay un proceso escuchando en 8001 o 8002. Identifícalo antes de continuar.'
    }
    Get-CimInstance Win32_Process -Filter "Name='caddy.exe'" | Select-Object ProcessId, ExecutablePath, CommandLine

    New-Item -ItemType Directory -Path $voiceRoot | Out-Null
    icacls.exe $voiceRoot /inheritance:r /grant:r '*S-1-5-32-544:(OI)(CI)F' '*S-1-5-18:(OI)(CI)F' '*S-1-5-19:(OI)(CI)RX'
    if ($LASTEXITCODE -ne 0) { throw 'Falló la ACL de la carpeta del auxiliar.' }
    Copy-Item -LiteralPath (Join-Path $voiceRdp 'iot-voice-ec2.zip'),(Join-Path $voiceRdp 'iot-voice-ec2.zip.sha256'),(Join-Path $voiceRdp 'Test-VoiceRoutes.ps1'),(Join-Path $voiceRdp 'voice-routes.caddy') -Destination $voiceRoot
    $voiceZip = Join-Path $voiceRoot 'iot-voice-ec2.zip'
    if ((Get-FileHash -LiteralPath $voiceZip).Hash -ne (Get-Content -LiteralPath "$voiceZip.sha256" -Raw).Trim()) {
        throw 'El ZIP recibido no coincide con el SHA256.'
    }

    Set-Location $voiceRoot
    $voiceProbe = Join-Path $voiceRoot 'Test-VoiceRoutes.ps1'
    $voiceBaseline = Join-Path $voiceRoot ('rutas-antes-' + (Get-Date -Format 'yyyyMMdd-HHmmss') + '.json')
    & $voiceProbe -Phase Baseline -Snapshot $voiceBaseline -ResolveToLoopback

    curl.exe --fail --silent --show-error --connect-timeout 5 --max-time 12 https://100-30-4-62.nip.io/
    if ($LASTEXITCODE -ne 0) { throw 'EC2 no alcanza la URL HTTPS que usa el verificador del comprador.' }

La sonda con `-ResolveToLoopback` usa el certificado y SNI públicos para probar el Caddy local. La petición siguiente usa la resolución normal de EC2. Es necesaria porque el auxiliar comprueba perfil y catálogo mediante esa URL HTTPS. Si falla, pausa y comprueba DNS, TLS y el alcance del endpoint desde la instancia antes de continuar.

### Instalación y configuración privada de Groq

    Expand-Archive -LiteralPath $voiceZip -DestinationPath $voiceRoot
    $voiceBasePython = Read-Host 'Ruta absoluta de python.exe 3.14 x64 instalado para todos los usuarios'
    & $voiceBasePython --version
    if ($LASTEXITCODE -ne 0) { throw 'Python no está disponible.' }
    & $voiceBasePython -m venv "$voiceRoot\.venv"
    if ($LASTEXITCODE -ne 0) { throw 'Falló el entorno virtual.' }
    $voicePython = Join-Path $voiceRoot '.venv\Scripts\python.exe'
    & $voicePython -m pip install -r "$voiceRoot\backend\requirements.txt"
    if ($LASTEXITCODE -ne 0) { throw 'Falló la instalación de dependencias.' }
    & $voicePython -m pip check
    if ($LASTEXITCODE -ne 0) { throw 'Hay dependencias incompatibles.' }

    $voiceEnvFile = Join-Path $voiceRoot 'backend\.env'
    if (Test-Path -LiteralPath $voiceEnvFile) { throw 'Ya existe una configuración privada.' }
    $voiceKey = Read-Host 'GROQ_API_KEY del proyecto, entrada oculta' -AsSecureString
    $voiceBstr = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($voiceKey)
    try {
        $voiceSecret = [Runtime.InteropServices.Marshal]::PtrToStringBSTR($voiceBstr)
        if ($voiceSecret -notmatch '^[A-Za-z0-9_-]+$') { throw 'Formato de clave no válido.' }
        [IO.File]::WriteAllLines($voiceEnvFile, @(
            'VOICE_ENV=production'
            ('GROQ_API_KEY=' + $voiceSecret)
            'GROQ_STT_MODEL=whisper-large-v3-turbo'
            'GROQ_CHAT_MODEL=openai/gpt-oss-20b'
        ), [Text.UTF8Encoding]::new($false))
    } finally {
        [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($voiceBstr)
        $voiceKey.Dispose()
        Remove-Variable voiceSecret,voiceKey,voiceBstr -ErrorAction SilentlyContinue
    }
    icacls.exe $voiceEnvFile
    if ($LASTEXITCODE -ne 0) { throw 'Verifica los permisos de la configuración privada.' }

El archivo queda en texto plano con acceso heredado de Administradores, SYSTEM y Local Service. Local Service tiene lectura y ejecución para esta instalación. Mantén la clave fuera del historial, Git y los argumentos del proceso. Evita variables globales del mismo nombre en el entorno de la tarea porque tendrían precedencia sobre `.env`. Para producción usar el proyecto Groq autorizado. Gemini queda sin clave en esta instalación.

### Arranque persistente y comprobación local

    $voiceTask = 'IoTVoiceControl'
    if (Get-ScheduledTask -TaskName $voiceTask -ErrorAction SilentlyContinue) { throw "La tarea $voiceTask ya existe." }
    $voiceAction = New-ScheduledTaskAction -Execute $voicePython -WorkingDirectory $voiceRoot -Argument '-m uvicorn backend.main:app --host 127.0.0.1 --port 8001 --no-proxy-headers --no-access-log'
    $voiceTrigger = New-ScheduledTaskTrigger -AtStartup
    $voicePrincipal = New-ScheduledTaskPrincipal -UserId 'NT AUTHORITY\LOCAL SERVICE' -LogonType ServiceAccount -RunLevel Limited
    $voiceSettings = New-ScheduledTaskSettingsSet -StartWhenAvailable -ExecutionTimeLimit ([TimeSpan]::Zero) -RestartCount 3 -RestartInterval (New-TimeSpan -Minutes 1)
    Register-ScheduledTask -TaskName $voiceTask -Action $voiceAction -Trigger $voiceTrigger -Principal $voicePrincipal -Settings $voiceSettings | Out-Null
    Start-ScheduledTask -TaskName $voiceTask

    $voiceHealth = $null
    foreach ($attempt in 1..15) {
        try {
            $voiceHealth = Invoke-RestMethod -Uri 'http://127.0.0.1:8001/voice/health' -TimeoutSec 2
            break
        } catch {
            Start-Sleep -Seconds 1
        }
    }
    if ($voiceHealth.status -ne 'ok' -or $voiceHealth.providers.groq.configurado -ne $true) {
        Get-ScheduledTaskInfo -TaskName $voiceTask | Select-Object LastRunTime,LastTaskResult
        throw 'El auxiliar no está sano o no cargó la clave. Mantén Caddy con su configuración original.'
    }
    $voiceListeners = @(Get-NetTCPConnection -State Listen -LocalPort 8001)
    if ($voiceListeners.Count -ne 1 -or $voiceListeners[0].LocalAddress -ne '127.0.0.1') { throw '8001 debe escuchar solo en loopback.' }
    if (Get-NetTCPConnection -State Listen -LocalPort 8002 -ErrorAction SilentlyContinue) { throw '8002 debe quedar sin listener.' }
    $voiceHealth.providers.groq | Select-Object configurado,conectividad

El diagnóstico acredita configuración y escucha. La conectividad con Groq se confirma en la primera interpretación autorizada. [Tareas programadas en Windows](https://learn.microsoft.com/en-us/powershell/module/scheduledtasks/register-scheduledtask)

### Respaldo, candidato y validación de Caddy

Indica los valores encontrados en el comando de inicio. Para la instalación de referencia, sustituye el proxy general dentro del bloque del host por las dos secciones `handle` de `voice-routes.caddy`. Si el bloque instalado tiene más directivas, conserva sus matchers, imports, TLS y políticas. Inserta el matcher de voz y conserva el upstream existente como fallback. El candidato vive junto al Caddyfile para conservar el contexto de imports relativos. Mantén la API administrativa de Caddy en su dirección habitual.

    $caddyExe = (Resolve-Path -LiteralPath (Read-Host 'Ruta instalada de caddy.exe')).Path
    $caddyLive = (Resolve-Path -LiteralPath (Read-Host 'Ruta activa del Caddyfile')).Path
    $caddyAdmin = Read-Host 'Dirección administrativa de Caddy (por defecto localhost:2019)'
    if (-not $caddyAdmin) { $caddyAdmin = 'localhost:2019' }
    $voiceStamp = Get-Date -Format 'yyyyMMdd-HHmmss'
    $caddyBackup = "$caddyLive.voice-backup-$voiceStamp"
    $caddyCandidate = "$caddyLive.voice-candidate-$voiceStamp"
    Copy-Item -LiteralPath $caddyLive -Destination $caddyBackup
    Copy-Item -LiteralPath $caddyLive -Destination $caddyCandidate
    notepad.exe "$voiceRoot\voice-routes.caddy"
    notepad.exe $caddyCandidate

Después de guardar el candidato, revisa el diff y valida. El único cambio funcional en Caddy debe ser la selección de upstream para `/voice/health` y `/voice/interpret`. El proxy general sigue apuntando a 8000. Las rutas auxiliares `/voice/docs`, `/voice/openapi.json` y `/voice/lab/...` quedan fuera del matcher. [Directiva handle](https://caddyserver.com/docs/caddyfile/directives/handle) · [Comandos validate y reload](https://caddyserver.com/docs/command-line)

    fc.exe /N $caddyBackup $caddyCandidate
    & $caddyExe validate --config $caddyCandidate --adapter caddyfile
    if ($LASTEXITCODE -ne 0) { throw 'Candidato Caddy inválido.' }

### Aplicación posterior autorizada y verificación

Ejecuta este bloque durante la ventana de cambio. Compara el Caddyfile actual con el respaldo para detectar cambios desde que se preparó el candidato. La recarga usa el proceso en servicio.

    if ((Get-FileHash -LiteralPath $caddyLive).Hash -ne (Get-FileHash -LiteralPath $caddyBackup).Hash) {
        throw 'El Caddyfile cambió después del respaldo. Prepara un candidato nuevo.'
    }
    Copy-Item -LiteralPath $caddyCandidate -Destination $caddyLive -Force
    & $caddyExe reload --config $caddyLive --adapter caddyfile --address $caddyAdmin
    if ($LASTEXITCODE -ne 0) { throw 'La recarga falló. Ejecuta el bloque de reversión.' }
    & $voiceProbe -Phase Verify -Snapshot $voiceBaseline -ResolveToLoopback

La sonda compara HTTP de salud, Swagger y perfil protegido y exige el mismo SHA256 del OpenAPI existente. También revisa CORS, el 401 para voz sin bearer y el 404 de las rutas auxiliares privadas. Si una comprobación falla, revierte. La observación WSS autenticada se completa en el ensayo posterior.

### Reversión si falla una comprobación

    Copy-Item -LiteralPath $caddyBackup -Destination $caddyLive -Force
    & $caddyExe validate --config $caddyLive --adapter caddyfile
    if ($LASTEXITCODE -ne 0) { throw 'El respaldo no se pudo validar.' }
    & $caddyExe reload --config $caddyLive --adapter caddyfile --address $caddyAdmin
    if ($LASTEXITCODE -ne 0) { throw 'Falló la recarga del respaldo. Revisa el proceso Caddy instalado.' }
    Stop-ScheduledTask -TaskName $voiceTask

## Terminal 3 · PC de trabajo, comprobación exterior y publicación posterior

Una vez aplicado y aprobado Caddy, valida HTTPS desde el PC. La sonda pública del backend y el diagnóstico de voz no consumen cuota.

    Set-Location 'C:\Users\alf13\Documents\practica-5-3-ia-iot'
    & .\backend\.venv\Scripts\python.exe -m scripts.platform contracts
    curl.exe --fail --show-error --silent --max-time 12 -H 'Origin: https://yori7v7.github.io' https://100-30-4-62.nip.io/voice/health

Confirma con el docente el origen **GitHub Actions**. El commit procede de `main` y `index.html` queda en la raíz del **sitio**. La opción de Pages **Deploy from a branch → main / (root)** no permite seleccionar `frontend/` como raíz de entrada. El workflow sube un artefacto con solo los archivos versionados de `frontend/`. Se ejecuta por despacho manual y `connect_aws` queda desactivado de forma predeterminada. [Orígenes de Pages](https://docs.github.com/en/pages/getting-started-with-github-pages/configuring-a-publishing-source-for-your-github-pages-site) · [Workflows de Pages](https://docs.github.com/en/pages/getting-started-with-github-pages/using-custom-workflows-with-github-pages)

1. Confirma la existencia, titularidad y visibilidad autorizada de `yori7v7/practica-5-3-ia-iot`. Si falta, créalo vacío con la visibilidad aprobada. Pages para repositorios privados depende del plan de GitHub.
2. En el repositorio abre **Settings → Pages → Build and deployment → Source → GitHub Actions**. Si el entorno `github-pages` tiene reglas de aprobación, usa el aprobador previsto. El workflow requiere `contents: read` para construir y `pages: write` e `id-token: write` para publicar.
3. Tras autorización de push y publicación, configura el remoto y despacha la revisión. Si ya existe `origin`, verifica que su URL coincida antes de usarlo.

    gh auth status
    gh repo view yori7v7/practica-5-3-ia-iot --json nameWithOwner,visibility,url
    git remote -v
    git remote add origin https://github.com/yori7v7/practica-5-3-ia-iot.git
    git push -u origin main
    gh workflow run pages.yml --repo yori7v7/practica-5-3-ia-iot --ref main -f connect_aws=false
    gh run watch --repo yori7v7/practica-5-3-ia-iot

Verifica el sitio en [GitHub Pages](https://yori7v7.github.io/practica-5-3-ia-iot/). Comprueba que carguen el módulo y Bootstrap y que `backend/main.py` no exista bajo la URL del sitio. Después de verificar el auxiliar y obtener autorización para login y tickets, despacha el mismo workflow con `connect_aws=true`. El cambio se aplica al artefacto publicado, y `main` conserva la bandera desactivada. Este input habilita el transporte desde el origen de Pages y la sesión real. En el primer ensayo, mantén **Modo local** y confirma un clip con Groq. La prueba de movimientos requiere autorización separada y el escenario de desconexión validado. Si necesitas retirar el acceso a AWS en Pages, vuelve a despachar con `connect_aws=false`.

    gh workflow run pages.yml --repo yori7v7/practica-5-3-ia-iot --ref main -f connect_aws=true
    gh run watch --repo yori7v7/practica-5-3-ia-iot

Para verificar WSS de forma independiente bajo autorización, usa el observador CLI con un bearer de comprador ya emitido. El observador pide un ticket nuevo por conexión y no publica movimientos. Mantén MONITOREO de CONTROL como verificación visual principal y el hardware desconectado. [Secuencia de ensayo](pruebas.md)
