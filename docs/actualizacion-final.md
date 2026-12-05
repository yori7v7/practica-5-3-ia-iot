# Actualización final de IoT Voice Control

Este procedimiento actualiza el auxiliar ya instalado en `C:\ProgramData\IoTVoiceControl`. Úsalo al autorizar la ventana de producción. Mantén el hardware desconectado y las consolas desarmadas durante la actualización. Habrá una interrupción breve del auxiliar al reiniciar únicamente su tarea programada. La revisión del backend original, Caddy, RDS y firmware está fuera de esta actualización.

## Orden compatible

| Combinación | Resultado |
| --- | --- |
| Frontend publicado en `45262bb` y auxiliar nuevo | Compatible. El frontend original omite `modo`. El auxiliar usa `academico`, devuelve las mismas cuatro propiedades y conserva las duraciones del contrato original. El pulso direccional predeterminado es de 500 ms. El header adicional de diagnóstico es opcional para el cliente. |
| Frontend nuevo y auxiliar en `45262bb` | Solo el modo académico conserva el contrato. El multipart extendido añade `modo`; el auxiliar publicado rechaza ese formulario con 422. |

**Orden de avance:** actualizar y verificar EC2 primero, luego publicar Pages con `connect_aws=true`. Si ya se publicó el frontend nuevo y se necesita volver al auxiliar anterior, restaura primero el frontend compatible cuando la situación lo permita. Si el auxiliar exige reversión urgente, restaura el backend de inmediato y deja el modo extendido fuera de uso hasta restaurar el frontend anterior o recuperar el auxiliar nuevo. Después de actualizar Pages, recarga las pestañas abiertas para que tomen sus módulos y el catálogo de la misma revisión.

## Laptop · paquete y transferencia

En PowerShell desde el repositorio limpio, crea un paquete del commit final. El generador crea el ZIP con una lista explícita de siete archivos, su SHA-256, el commit y los dos scripts. El traslado usa una sesión RDP administrativa ya autorizada, con redirección de la unidad que contiene la carpeta. También puedes usar el mecanismo de transferencia aprobado que ya utilices.

    Set-Location 'C:\Users\alf13\Documents\practica-5-3-ia-iot'
    $voiceRelease = (git rev-parse --short HEAD).Trim()
    $voiceTransfer = Join-Path $env:USERPROFILE "iot-voice-transfer\release-$voiceRelease"
    New-Item -ItemType Directory -Force -Path (Split-Path $voiceTransfer) | Out-Null
    & .\deploy\New-VoiceUpdate.ps1 -OutputDirectory $voiceTransfer
    Get-Content -LiteralPath (Join-Path $voiceTransfer 'SHA256SUMS.txt')
    tar.exe -tf (Join-Path $voiceTransfer 'iot-voice-ec2.zip')

Copia la carpeta completa a una ruta nueva bajo `C:\ProgramData\IoTVoiceControl` en EC2 desde `\\tsclient\C\Users\alf13\iot-voice-transfer\release-<id>`. El archivo de hashes detecta corrupción. Contrasta también su contenido con el listado de la laptop antes de ejecutar los scripts. El ZIP excluye `.env`, el entorno virtual, el laboratorio 8002, pruebas y cualquier archivo de Caddy.

## EC2 · PowerShell elevado

Usa una cuenta con permiso para leer/escribir los archivos del auxiliar y detener/arrancar su tarea raíz `IoTVoiceControl`. El script comprueba que la tarea instalada apunta al Python del entorno existente y a Uvicorn en loopback. Si la tarea autorizada tiene otro nombre, compruébalo y proporciona `-TaskName`. El modo de comprobación no detiene el auxiliar.

    $ErrorActionPreference = 'Stop'
    $voiceRoot = 'C:\ProgramData\IoTVoiceControl'
    $voiceRdp = Read-Host 'Ruta de la carpeta release en \\tsclient\C\Users\alf13\iot-voice-transfer'
    $voiceIncoming = Join-Path $voiceRoot ('incoming-' + (Get-Date -Format 'yyyyMMdd-HHmmss'))
    Copy-Item -LiteralPath $voiceRdp -Destination $voiceIncoming -Recurse
    Get-Content -LiteralPath (Join-Path $voiceIncoming 'SHA256SUMS.txt')
    $voiceSums = @(Get-Content -LiteralPath (Join-Path $voiceIncoming 'SHA256SUMS.txt'))
    if ($voiceSums.Count -ne 5) { throw 'El manifiesto debe contener cinco hashes.' }
    $voiceSeen = @()
    foreach ($line in $voiceSums) {
        if ($line -notmatch '^([A-Fa-f0-9]{64})  (iot-voice-ec2\.zip(?:\.sha256)?|commit\.txt|Update-VoiceAux\.ps1|Test-VoiceRoutes\.ps1)$') {
            throw 'Entrada de hash no válida.'
        }
        if ($Matches[2] -in $voiceSeen) { throw 'Archivo duplicado en el manifiesto.' }
        $voiceSeen += $Matches[2]
        $voiceExpected = $Matches[1]
        $voiceFile = Join-Path $voiceIncoming $Matches[2]
        if ((Get-FileHash -LiteralPath $voiceFile).Hash -ne $voiceExpected) { throw "SHA-256 distinto para $voiceFile" }
    }
    Get-Content -LiteralPath (Join-Path $voiceIncoming 'commit.txt')
    $voiceUpdater = Join-Path $voiceIncoming 'Update-VoiceAux.ps1'
    $voiceZip = Join-Path $voiceIncoming 'iot-voice-ec2.zip'
    & $voiceUpdater -Bundle $voiceZip -ValidateOnly

No cambió `requirements.txt` desde `45262bb`, por lo que la actualización no ejecuta `pip install`. La comprobación coteja el manifiesto instalado, verifica las versiones exactas de las dependencias directas dentro del entorno existente, ejecuta `pip check` e importa el auxiliar candidato sin claves. Una discrepancia detiene el procedimiento antes de parar la tarea. Si la instalación real difiere, diagnostica esa diferencia como un cambio separado. El script conserva los archivos temporales de staging para inspección.

Cuando la comprobación termine correctamente y haya autorización:

    & $voiceUpdater -Bundle $voiceZip

Ese comando realiza una línea base HTTPS, verifica la instancia saludable, respalda y coteja los hashes de los archivos que reemplazará, detiene solo la tarea del auxiliar, reemplaza los archivos conservando sus ACL y reinicia la tarea existente. El control posterior verifica propietario del puerto, salud, OpenAPI extendido en loopback, CORS público, 401 sin bearer, ausencia de laboratorio y conservación de las rutas y del OpenAPI del backend original. Los chequeos se hacen con TLS, sin autenticar como comprador, sin tickets y sin llamadas a Groq. La lectura de salud solo confirma que Groq está configurado. La conectividad real se acreditó en el ensayo humano local.

## Reversión

Ante un fallo tras iniciar el reemplazo, el script intenta restaurar los archivos del respaldo, compara sus hashes, inicia nuevamente la tarea y repite las comprobaciones de rutas. Conserva la ruta de respaldo que imprime antes de intervenir, bajo `voice-update-backups`. Para una reversión manual, incluso tras una interrupción de la terminal:

    $voiceBackup = Read-Host 'Ruta exacta del respaldo impresa por el actualizador'
    & $voiceUpdater -RollbackFrom $voiceBackup

Si el script no puede verificar la reversión, detén la publicación y conserva la ruta de respaldo para recuperar el auxiliar. El procedimiento no toca el binario de Python, `.venv`, las ACL instaladas, la definición de la tarea, `.env` o Caddy. La compatibilidad se comprobó localmente con dobles. En una instalación desechable se ensayó la prevalidación real del paquete y del entorno. Con la tarea y las sondas simuladas se verificaron aplicación, reversión manual y reversión automática tras un fallo posterior. Los permisos efectivos, la tarea, la sesión RDP y las rutas de la instancia siguen sujetos a la comprobación de la ventana.

## Laptop · publicar después de verificar EC2

Con acceso de escritura al repositorio y permiso para ejecutar el workflow, revisa que `origin` corresponda a `yori7v7/practica-5-3-ia-iot`, que el árbol esté limpio y que el HEAD sea el commit del paquete. La configuración de Pages debe usar GitHub Actions. Solo tras autorización:

    Set-Location 'C:\Users\alf13\Documents\practica-5-3-ia-iot'
    git status --short --branch
    git rev-parse HEAD
    git remote -v
    git push origin main
    if ($LASTEXITCODE -ne 0) { throw 'Falló el push; no ejecutes el workflow.' }
    gh workflow run pages.yml --repo yori7v7/practica-5-3-ia-iot --ref main -f connect_aws=true
    gh run watch --repo yori7v7/practica-5-3-ia-iot

El workflow permanece igual. Empaqueta exclusivamente los archivos versionados de `frontend/`, y aplica el flag `connect_aws` en el artefacto. Comprueba el despliegue y recarga [IoT Voice Control](https://yori7v7.github.io/practica-5-3-ia-iot/). Para volver a la versión publicada anterior mediante el workflow de `main`, crea una revisión de reversión de los cambios de frontend bajo autorización y vuelve a publicar con `connect_aws=true`. Un despacho con `connect_aws=false` puede dejar temporalmente la UI sin acceso remoto para las nuevas cargas.

## Integración universal pendiente en CONTROL

- **Arbitraje de 5.1, 5.2, 5.3 y 5.4.** Definir un único propietario de control mediante una sesión o concesión revocable. Antes de cambiar de fuente, invalidar propuestas, coordinar STOP y verificar la liberación. El cambio debe requerir una habilitación explícita y manejar concurrencia, desconexión, expiración y pérdida de visibilidad sin rearmado automático.
- **Actuación física.** Verificar con autorización la relación entre registro HTTP, evento WSS y ejecución en el vehículo. Exigir acuses del equipo y correlación de inicio/parada.
- **Temporización física.** El navegador solo mide plazo lógico. La integración requiere vencimiento en el backend, reloj monotónico y watchdog en firmware que corte las salidas al vencer la orden o perder la comunicación.
- **DEMO_ORIGINAL.** Sigue exclusivamente local. Su eventual habilitación requiere revisar firmware, permisos, cancelación, condiciones del escenario y exclusión con fuentes concurrentes.
- **Faros.** El código 16 alterna. La futura UI necesita telemetría y acuse de estado real antes de ofrecer indicaciones fiables de encendido o apagado.
