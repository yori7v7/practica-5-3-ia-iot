# IoT Voice Control · Actividad 5.3

**Diego Yorel Castelán Silva · 22200717**

Tecnológico Nacional de México, campus Pachuca · M.C. Víctor Manuel Pinedo Fernández

Convierte una instrucción hablada en español en una propuesta para el Mini RC Forklift HJ2025-1D, unidad RC-IOT-001 (ID 1). El comprador revisa la propuesta y confirma una sola vez. El resultado HTTP y su evento WSS se muestran por separado. El ESP8266 y el vehículo permanecen desconectados y la actuación física queda fuera de la evaluación.

## Arquitectura

1. MediaRecorder captura desde un gesto explícito. Web Audio muestra las muestras reales. El cliente solicita el fin a los 7.8 s para dejar margen al codificador. El servidor admite hasta 8 s y 2 MiB.
2. FastAPI valida el bearer, el rol comprador y el catálogo mediante GET protegidos. Comprueba MIME y contenedor, decodifica WAV/WebM/MP4/Ogg en memoria y normaliza a WAV mono de 16 kHz. Groq transcribe y clasifica en dos llamadas. Gemini procesa el WAV directamente.
3. Pydantic estricto y una gramática conservadora comprueban código, intención, duración y capacidades. El navegador consume una confirmación por propuesta. La prueba textual opera en local.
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
    docs/                               Contratos, pruebas humanas y publicación futura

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
- La conexión con comprador real está deshabilitada en el árbol de trabajo. El workflow manual puede habilitarla solo en el artefacto publicado tras autorizar la integración. El código 4.3 de referencia admite CORS de loopback únicamente en desarrollo y acepta el origen GitHub Pages en producción.

## Proveedores y claves para la fase siguiente

| Proveedor | Configuración | Flujo |
| --- | --- | --- |
| Groq Cloud Free | `GROQ_API_KEY`, `GROQ_STT_MODEL=whisper-large-v3-turbo`, `GROQ_CHAT_MODEL=openai/gpt-oss-20b` | STT en español y JSON Schema estricto con el modelo predeterminado. |
| Gemini | `GEMINI_API_KEY`, `GEMINI_MODEL=gemini-3.5-flash-lite` | Audio con `Part.from_bytes` y JSON con esquema. |
| Entorno | `VOICE_ENV=local` o `VOICE_ENV=production` | CORS para loopback o para el origen exacto de GitHub Pages, respectivamente. |

Groq documenta STT, JSON estricto y cuotas Free para estos modelos. Gemini documenta audio y tarifa gratuita estándar de 3.5 Flash-Lite, sujeta a disponibilidad y cuota del proyecto. El servicio devuelve 429 al agotar cuota y requiere una decisión humana para volver a intentar o cambiar de proveedor. Usa únicamente audio de prueba de personas que hayan dado su consentimiento. Consulta el uso de datos descrito para cada plan. [Groq STT](https://console.groq.com/docs/speech-to-text) · [Groq límites](https://console.groq.com/docs/rate-limits) · [Groq JSON](https://console.groq.com/docs/structured-outputs) · [Gemini audio](https://ai.google.dev/gemini-api/docs/audio) · [Gemini tarifas](https://ai.google.dev/gemini-api/docs/pricing)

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

El modo académico conserva pulsos lógicos de 500 a 1000 ms. El modo extendido admite 500 a 10000 ms solo para las ocho direcciones, con 5000 ms por defecto. El claxon conserva su rango original. Los pulsos terminan con una orden lógica de DETENER. Las funciones discretas tienen duración cero. Para LUCES (16), cero indica una solicitud discreta de cambio de luces. No programa un pulso ni un DETENER automático. La propuesta no representa el estado previo o resultante de los faros. Para una solicitud inválida el resultado es `{"valido":false,"transcripcion":"","codigo":null,"duracion_ms":0}`, con transcripción si está disponible. Las diagonales requieren ambas capacidades y los pulsos requieren DETENER autorizado.

## Seguridad y verificación

La aplicación inicia local y DESARMADA. Los estados GRABANDO, INTERPRETANDO, PROPUESTA, CONFIRMADO y ERROR reflejan la operación en curso. La propuesta caduca en 30 s. STOP y los cambios de contexto descartan respuestas obsoletas. El modo remoto requiere comprador, catálogo vigente, STOP autorizado, estado inhibido o sin dispositivo, DEMO original inactiva y sin pendiente, confirmación humana y una instantánea WSS. Una DEMO programada observada desarma. STOP se serializa detrás de un POST en curso, con el resultado HTTP visible. Un timeout del navegador puede ocurrir después del registro en servidor. La duración lógica puede alargarse por latencia o suspensión del navegador y carece de interpretación física.

Se limitan seis interpretaciones por comprador por minuto y una concurrente por proceso. Las credenciales y resultados se manejan en memoria. La aplicación no persiste audio ni transcripciones. UI segura mediante `textContent`. Una frase válida con redacción inédita puede ser rechazada por la gramática. El ensayo humano con micrófono físico y Groq real quedó aprobado para los 13 comandos y seis rechazos, además de las confirmaciones y STOP en simulación. El usuario aceptó los HTTP 502 intermitentes por JSON inválido del proveedor. Se recuperó repitiendo manualmente la grabación. La comprobación en móviles físicos, Gemini y AWS se documenta como pendiente.

    & .\backend\.venv\Scripts\python.exe -m unittest discover -s backend/tests -v
    npm test
    npm run test:browser
    & .\backend\.venv\Scripts\python.exe -m scripts.platform contracts

[Semántica, duración extendida y matriz humana](docs/voz-extendida.md) · [Diagnóstico Groq y prueba escrita](docs/diagnostico-groq.md) · [Contratos e inventario](docs/contratos.md) · [Pruebas y ensayo posterior](docs/pruebas.md) · [Actualización final EC2 y Pages](docs/actualizacion-final.md)

En la integración futura, CONTROL puede arbitrar de manera exclusiva voz, joystick, visión y sensores. Antes de transferir el control, invalida las propuestas, inicia STOP con la fuente anterior y verifica su resultado. Si queda incierto, permanece desarmado. La nueva fuente requiere habilitación humana.

Destinos previstos: [repositorio](https://github.com/yori7v7/practica-5-3-ia-iot) · [GitHub Pages](https://yori7v7.github.io/practica-5-3-ia-iot/).

## Validación local con Groq real

Con AWS apagado, ejecutar solo el laboratorio dedicado desde la raíz. Sirve la
interfaz y la ruta de voz en un único origen. La API de comprador 4.3 conserva
su autenticación y esta ruta de laboratorio no forma parte del servicio que se
publicaría. El laboratorio exige loopback, Host, Origin de POST y una política de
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
