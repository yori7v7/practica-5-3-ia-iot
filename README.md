# IoT Voice Control · Actividad 5.3

**Diego Yorel Castelán Silva · 22200717**

Tecnológico Nacional de México, campus Pachuca · M.C. Víctor Manuel Pinedo Fernández

Convierte una instrucción hablada en español en una propuesta para el Mini RC Forklift HJ2025-1D, unidad RC-IOT-001 (ID 1). El comprador revisa la propuesta y confirma una sola vez. El resultado HTTP y su evento WSS se muestran por separado. El ESP8266 y el vehículo permanecen desconectados y la actuación física queda fuera de la evaluación.

## Estado de producción

La actividad 5.3 está publicada en el commit funcional `4b5d99525b12bb8fcdf1626e7162f582076538b7`. El auxiliar FastAPI se actualizó en EC2 y se verificaron las rutas existentes y la salud de RDS. El workflow de GitHub Actions `47483121328` publicó únicamente el frontend con `connect_aws=true`. [Ejecución del workflow](https://github.com/yori7v7/practica-5-3-ia-iot/actions/runs/47483121328)

- [Aplicación IoT Voice Control](https://yori7v7.github.io/practica-5-3-ia-iot/)
- [Repositorio](https://github.com/yori7v7/practica-5-3-ia-iot)
- [CONTROL](https://yori7v7.github.io/control-iot-u4/)
- [Salud del auxiliar](https://100-30-4-62.nip.io/voice/health) · [Salud de la API](https://100-30-4-62.nip.io/) · [Salud de RDS](https://100-30-4-62.nip.io/health/database)

## Arquitectura

1. MediaRecorder captura desde un gesto explícito. Web Audio muestra las muestras reales. El cliente solicita el fin a los 7.8 s para dejar margen al codificador. El servidor admite hasta 8 s y 2 MiB.
2. FastAPI valida el bearer, el rol comprador y el catálogo mediante GET protegidos. Comprueba MIME y contenedor, decodifica WAV/WebM/MP4/Ogg en memoria y normaliza a WAV mono de 16 kHz. En Groq, Whisper Large V3 Turbo transcribe. Si la orden puede verificarse, GPT-OSS 20B clasifica mediante JSON Schema estricto y devuelve internamente solo `{"codigo":9}` o `{"codigo":null}`. Gemini procesa el WAV directamente y cuenta con un adaptador implementado y probado con dobles. Su validación con el servicio real sigue pendiente.
3. Pydantic estricto valida los datos del proveedor. Un analizador independiente comprueba el acuerdo semántico con la transcripción y los permisos del catálogo. Python calcula la duración direccional determinísticamente a partir de cantidades y unidades expresadas en números o palabras y construye la respuesta pública con `valido`, `transcripcion`, `codigo` y `duracion_ms`. El navegador consume una confirmación por propuesta. La prueba textual opera en local.
4. El transporte reutiliza la sesión en memoria, Fetch, catálogo efectivo, WSS por ticket y correlación de 5.2. En un ensayo remoto autorizado, el frontend envía el ID autorizado por POST. El auxiliar de voz solo interpreta.

    frontend/
    ├── index.html, css/styles.css
    ├── assets/                         Bootstrap, favicon y frases
    └── js/
        ├── app.js, ui.js, config.js
        ├── audio-manager.js, ai-client.js, command-controller.js
        ├── api-client.js, ws-client.js, lab-session.js
        └── remote-control.js, remote-config.js, correlation.js, security.js, lab-fixture.js
    backend/                            FastAPI, adaptadores, validación, configuración y pruebas
    scripts/                            Servidor estático local y CLI de contratos/WSS
    tests/                              Node y Playwright
    docs/                               Contratos, pruebas humanas y operación

## Instalación y ejecución en PowerShell

Entorno probado con Git 2.56.0.windows.2, Node 24.22.0, npm 11.19.1 y Python 3.14.8. Bootstrap 5.3.9 se sirve desde el proyecto. FFmpeg 9.0.2 viene con `imageio-ffmpeg` y decodifica por pipes. Las versiones directas se fijan en `backend/requirements.txt`.

    Set-Location 'C:\Users\alf13\Documents\practica-5-3-ia-iot'
    npm ci
    python -m venv backend/.venv
    & .\backend\.venv\Scripts\python.exe -m pip install -r backend/requirements.txt
    npx playwright install chromium

Desde la raíz, ejecuta frontend y backend en dos terminales. En Windows usa un proceso Uvicorn sin recarga para el soporte de subprocesos de asyncio.

    npm run serve

    & .\backend\.venv\Scripts\python.exe -m uvicorn backend.main:app --host 127.0.0.1 --port 8001 --no-access-log

- [Consola local](http://127.0.0.1:4173/practica-5-3-ia-iot/). Usa **Entrada de texto · prueba local**, confirma y observa el pulso simulado o DETENER. **Comprobar servicios** consulta el auxiliar local y los GET públicos de API y RDS.
- [Laboratorio en memoria](http://127.0.0.1:4173/practica-5-3-ia-iot/?lab=1). Usa `comprador@example.test` con una contraseña ficticia. Comprueba servicios, confirma la desconexión y habilita el remoto simulado. Al finalizar la grabación, el doble devuelve una frase fija y descarta el audio. Los resultados de REST, RDS y WSS se identifican como simulados.
- [Salud del auxiliar](http://127.0.0.1:8001/voice/health) y [OpenAPI](http://127.0.0.1:8001/voice/openapi.json). `configurado` indica presencia de clave. `conectividad` empieza como `no_verificada` y refleja el último resultado observado del proveedor. Consultar salud no consume cuota.
- En local, la bandera de acceso real viene deshabilitada. El artefacto publicado activa la conexión y la API de producción admite el origen de GitHub Pages.

## Proveedores y configuración local

| Proveedor | Configuración | Flujo |
| --- | --- | --- |
| Groq Cloud Free | `GROQ_API_KEY`, `GROQ_STT_MODEL=whisper-large-v3-turbo`, `GROQ_CHAT_MODEL=openai/gpt-oss-20b` | STT en español y clasificación estricta de un solo campo `codigo`. |
| Gemini | `GEMINI_API_KEY`, `GEMINI_MODEL=gemini-3.5-flash-lite` | Audio con `Part.from_bytes` y JSON con esquema. Adaptador sin validación real. |
| Entorno | `VOICE_ENV=local` o `VOICE_ENV=production` | CORS para loopback o para el origen exacto de GitHub Pages, respectivamente. |

Groq documenta STT, JSON estricto y cuotas Free para estos modelos. Gemini documenta audio y tarifa gratuita estándar de 3.5 Flash-Lite, sujeta a disponibilidad y cuota del proyecto. El servicio devuelve 429 al agotar cuota. Para fallos recuperables de la salida de GPT-OSS se permite un único reintento de clasificación con la misma transcripción, dentro del presupuesto de tiempo. No se reenvía el audio ni se reintentan errores de cuota, credenciales o rechazos semánticos. Usa únicamente audio de prueba de personas que hayan dado su consentimiento. Consulta el uso de datos descrito para cada plan. [Groq STT](https://console.groq.com/docs/speech-to-text) · [Groq límites](https://console.groq.com/docs/rate-limits) · [Groq JSON](https://console.groq.com/docs/structured-outputs) · [Gemini audio](https://ai.google.dev/gemini-api/docs/audio) · [Gemini tarifas](https://ai.google.dev/gemini-api/docs/pricing)

1. En Groq Cloud Console, abre **API Keys**, crea una clave y verifica que usas el Free Plan. [Inicio rápido de Groq](https://console.groq.com/docs/quickstart)
2. En Google AI Studio, usa **Get API key** con un proyecto apto para Free Tier. Deja la facturación deshabilitada. [Claves para Gemini](https://ai.google.dev/gemini-api/docs/api-key)
3. Copia la plantilla una vez. Escribe las claves solo en el editor local, guarda y reinicia Uvicorn. Git debe ignorar `backend/.env`. Configura únicamente los proveedores que vas a probar. Conserva las claves en el servidor y fuera del navegador, del historial de comandos y del chat.

    if (-not (Test-Path backend/.env)) { Copy-Item backend/.env.example backend/.env }
    notepad backend/.env
    git check-ignore backend/.env

## Frases y códigos físicos

| Frase | Código | Intención |
| --- | ---: | --- |
| Detente | 0 | DETENER |
| Avanza un poquito | 1 | AVANZAR |
| Échate para atrás | 2 | RETROCEDER |
| Gira a la izquierda | 4 | IZQUIERDA |
| Avanza hacia la izquierda | 5 | AVANZAR_IZQUIERDA |
| Retrocede a la izquierda | 6 | RETROCEDER_IZQUIERDA |
| Gira a la derecha | 8 | DERECHA |
| Ve hacia delante y a la derecha | 9 | AVANZAR_DERECHA |
| Retrocede hacia la derecha | 10 | RETROCEDER_DERECHA |
| Prende las luces | 16 | LUCES |
| Cambia la velocidad | 32 | VELOCIDAD |
| Activa la demostración | 64 | DEMO_ORIGINAL, exclusivamente local |
| Toca el claxon | 128 | CLAXON |

El modo académico conserva pulsos lógicos de 500 a 1000 ms. El modo extendido admite 500 a 10000 ms solo para las ocho direcciones, con 5000 ms por defecto. El claxon conserva el pulso y DETENER. Con Groq usa 500 ms. Los pulsos terminan con una orden lógica de DETENER. Las funciones discretas tienen duración cero. Para LUCES (16), cero indica una solicitud discreta de cambio de luces. No programa un pulso ni un DETENER automático. La propuesta no representa el estado previo o resultante de los faros. Para una solicitud inválida el resultado es `{"valido":false,"transcripcion":"","codigo":null,"duracion_ms":0}`, con transcripción si está disponible. Las diagonales requieren ambas capacidades y los pulsos requieren DETENER autorizado.

## Razonamiento semántico compuesto

Las direcciones longitudinal y lateral se componen en una sola propuesta. La oposición invierte los ejes comprendidos en su ámbito. El validador rechaza negaciones, secuencias, acciones independientes y frases con ámbitos ambiguos.

| Frase | Propuesta en modo extendido |
| --- | --- |
| Haz lo contrario de avanzar y ve al lado opuesto de la izquierda | RETROCEDER_DERECHA (10), 5000 ms |
| Haz lo contrario de avanzar y ve al lado opuesto de la derecha | RETROCEDER_IZQUIERDA (6), 5000 ms |
| Avanza hacia el lado contrario de la derecha durante tres segundos | AVANZAR_IZQUIERDA (5), 3000 ms |
| Haz lo contrario de apagar las luces | LUCES (16), 0 ms. La confirmación dice **Confirmar alternancia de faros**. |
| Haz lo contrario de detenerte | Rechazo |

## Seguridad y verificación

La aplicación inicia local y DESARMADA. Los estados GRABANDO, INTERPRETANDO, PROPUESTA, CONFIRMADO y ERROR reflejan la operación en curso. La propuesta caduca en 30 s. STOP y los cambios de contexto descartan respuestas obsoletas. El modo remoto requiere comprador, catálogo vigente, STOP autorizado, estado inhibido o sin dispositivo, DEMO original inactiva y sin pendiente, confirmación humana y una instantánea WSS. Una DEMO programada observada desarma. STOP se serializa detrás de un POST en curso, con el resultado HTTP visible. Un timeout del navegador puede ocurrir después del registro en servidor. La duración lógica puede alargarse por latencia o suspensión del navegador y carece de interpretación física.

Se limitan seis interpretaciones por comprador por minuto y una concurrente por proceso. Las credenciales y resultados se manejan en memoria. La aplicación no persiste audio ni transcripciones. UI segura mediante `textContent`. Una frase válida con redacción inédita puede ser rechazada por la gramática.

### Validación final

- **Automatizada.** 81 pruebas aprobadas y cero fallos. 37 en Python, 22 en Node y 22 en Playwright, en escritorio y móvil emulado. Se usaron dobles y análisis local.
- **Humana local.** Con micrófono físico y Groq real se validaron los 13 comandos, casos de rechazo, confirmación, cancelación y STOP simulado. La última ronda semántica pasó las ocho pruebas. En una ronda anterior se percibió una mejora de velocidad y no se reportaron nuevos 502. La percepción no corresponde a una medición de latencia.
- **Móvil físico, prueba anterior.** El usuario comprobó la aplicación desde un teléfono físico y validó el catálogo remoto mediante MONITOREO de CONTROL en la versión publicada anterior.
- **Producción, comprobación final.** Tras actualizar EC2 y Pages, el usuario confirmó el razonamiento semántico compuesto, las duraciones dinámicas y las funciones discretas. Esa confirmación no identifica el dispositivo utilizado ni acredita actuación física.

El antiguo 502 genérico agrupaba fallos reproducibles de sintaxis JSON, tipos rechazados por Pydantic y duraciones que incumplían el contrato interno. La revisión redujo la respuesta de GPT-OSS al código, eliminó el marcador de duración de ese proveedor y separó los diagnósticos de esquema, truncamiento, HTTP, timeout y cuota. Esto no garantiza la ausencia de fallos futuros del proveedor. [Diagnóstico de Groq](docs/diagnostico-groq.md) · [Registro de pruebas](docs/pruebas.md)

    & .\backend\.venv\Scripts\python.exe -m unittest discover -s backend/tests -v
    npm test
    npm run test:browser
    & .\backend\.venv\Scripts\python.exe -m scripts.platform contracts

[Semántica, duración extendida y matriz humana](docs/voz-extendida.md) · [Diagnóstico Groq y prueba escrita](docs/diagnostico-groq.md) · [Contratos e inventario](docs/contratos.md) · [Pruebas y ensayo posterior](docs/pruebas.md) · [Actualización final EC2 y Pages](docs/actualizacion-final.md)

## Limitaciones y pendientes físicos

La integración de 5.1–5.4 en CONTROL requiere arbitraje exclusivo de fuentes. La actuación física sigue sin evaluarse. Un temporizador del navegador no garantiza un tiempo físico. Se requieren vencimiento en servidor, watchdog y acuses del equipo. DEMO_ORIGINAL sigue solo en local y la eventual habilitación física requiere revisión. El código 16 alterna los faros y su estado final requiere telemetría real. Antes de transferir el control, invalida las propuestas, inicia STOP con la fuente anterior y verifica su resultado. Si queda incierto, permanece desarmado. La nueva fuente requiere habilitación humana.

## Validación local con Groq real

Para una prueba aislada de producción, ejecuta el laboratorio dedicado desde la raíz. Sirve la
interfaz y la ruta de voz en un único origen. La API de comprador 4.3 conserva
su autenticación y la ruta del laboratorio queda fuera del servicio publicado. El laboratorio exige loopback, Host, Origin de POST y una política de
conexiones locales en el navegador. Solo Groq recibe audio. Ni API, RDS ni WSS de
AWS participan. La confirmación y DETENER afectan a la simulación local y no
generan peticiones de movimiento.

    Set-Location 'C:\Users\alf13\Documents\practica-5-3-ia-iot'
    & .\backend\.venv\Scripts\python.exe -m uvicorn backend.groq_lab:create_lab --factory --host 127.0.0.1 --port 8002 --no-proxy-headers --no-access-log

Abrir [Groq real en loopback](http://127.0.0.1:8002/). Verifica el aviso **Groq real**.
Pulsa **Grabar**, concede permiso, pronuncia una frase y pulsa **Finalizar**.
Usa las 13 frases de la tabla para comparar transcripción, nombre y código.
Haz una pausa si llegas al límite local de seis cargas por minuto. Prueba una
negación, una orden múltiple, una frase ambigua y silencio. En una orden
válida, confirma una sola vez. Prueba **Cancelar propuesta** y pulsa **DETENER**
mientras hay una propuesta o el pulso local está activo. Para probar los dobles
de REST/WSS e IA, arranca aparte el servidor de 4173 y usa su URL con ?lab=1.
