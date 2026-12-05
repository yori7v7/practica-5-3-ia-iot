# Pruebas y cierre de la fase local

## Primera ejecución automatizada

Se verificaron localmente decodificación, validación, límites, timeout, cuota y adaptadores con clientes dobles. Playwright ejecuta la misma consola en Chromium de escritorio y con un perfil Pixel 7 emulado. Las pruebas de audio en navegador usan streams sintéticos y el laboratorio devuelve una transcripción fija. No representan reconocimiento acústico. La validación visual en vivo mediante MONITOREO de CONTROL queda pendiente.

El arranque real de Uvicorn en `127.0.0.1:8001` respondió 200 en `/voice/health`, con ambos proveedores sin configurar, 200 al preflight del origen local permitido y 401 al POST sin bearer. La sonda pública CLI agotó el tiempo de conexión en GET `/`, `/health/database` y `/openapi.json`. El resultado describe esta sesión. No se usaron credenciales, cuotas, tickets AWS, hardware ni órdenes reales.

| Suite | Aprobadas | Fallidas |
| --- | ---: | ---: |
| Python (unittest) | 19 | 0 |
| Node (node:test) | 13 | 0 |
| Playwright (Chromium de escritorio y móvil emulado) | 12 | 0 |
| **Total** | **44** | **0** |

## Validación humana local · Groq real

El usuario completó el ensayo con micrófono físico y Groq real en el laboratorio de loopback. Validó el reconocimiento de los 13 comandos y seis pruebas de rechazo. También comprobó confirmación única, cancelación, fin del pulso simulado y DETENER prioritario. AWS permaneció apagado durante el ensayo local. Las confirmaciones afectaron únicamente a la simulación local.

Se observaron HTTP 502 intermitentes por JSON inválido devuelto por el proveedor. El auxiliar rechazó esas respuestas. Al repetir manualmente la grabación se obtuvieron propuestas correctas. El usuario aceptó esta limitación. No se incorporaron reintentos automáticos ni cambios de reconocimiento después de la aprobación.

### Reejecución automatizada de cierre

| Suite local | Aprobadas | Fallidas |
| --- | ---: | ---: |
| Python | 22 | 0 |
| Node | 14 | 0 |
| Playwright, escritorio y móvil emulado | 12 | 0 |
| **Total** | **48** | **0** |

Estas suites no enviaron grabaciones ni consumieron cuota de Groq. La comprobación de Android/iOS físicos, Gemini y la integración AWS siguen como ensayos independientes. La validación en vivo en MONITOREO de CONTROL queda pendiente.

## Comprobación posterior con dos observadores

1. Ejecutar el modo público de la CLI y comprobar OpenAPI, origen y salud antes de iniciar sesión.
2. Tras autorización expresa, usar una sesión existente del comprador y confirmar el estado desconectado. Los modos autenticados piden el bearer con entrada oculta. `authorized` solo lee. `observe --request-ticket` ejecuta POST de ticket para cada conexión y nunca envía movimientos.
3. En IoT Voice Control, mantener local al verificar los modelos. Durante el ensayo remoto posterior, abrir **MONITOREO** de CONTROL en otra ventana con el mismo permiso, sin armar su fuente de control. Mantener IoT Voice Control visible mientras se prueba. Si se cambia de pestaña y se oculta la consola de voz, se desarma por diseño.
4. Si el despacho está inhibido o sin dispositivo, la DEMO está inactiva, existe STOP y el comprador confirma hardware desconectado, habilitar remoto. Proponer una sola orden, confirmar, distinguir el HTTP 200, observar el WSS compatible y verificar DETENER. Comparar ID del evento, código y hora del servidor entre el observador CLI y el visor de voz. Usar el historial y la señal recibida en CONTROL para la comprobación visual principal.
5. Reservar Swagger o Postman para investigar discrepancias puntuales. OpenAPI y la sonda CLI cubren la comprobación inicial del contrato sin un POST de movimiento.

    & .\backend\.venv\Scripts\python.exe -m scripts.platform contracts
    & .\backend\.venv\Scripts\python.exe -m scripts.platform authorized
    & .\backend\.venv\Scripts\python.exe -m scripts.platform observe --request-ticket --seconds 90

## Matriz para la siguiente integración

| Caso | Comprobación |
| --- | --- |
| Chrome escritorio, Android y Safari iOS | Clic explícito, petición de permiso, onda real, temporizador, finalizar, cierre de pista y máximo de 8 s. Confirmar MIME generado. |
| Permiso denegado o micrófono ausente | Error legible y posibilidad de volver a un estado seguro. |
| Silencio, ruido y frase interrumpida | Rechazo sin propuesta operativa. Registrar dónde aparecen falsos positivos. |
| Acentos y velocidad del habla | Dos o más acentos en español con palabras y volumen naturales. Revisar transcripción y propuesta por separado. |
| Sinónimos y las cuatro diagonales | Probar frases de la tabla y variantes. “Avanza y gira a la derecha” debe rechazarse. |
| Negación, frase hipotética, brazo, código arbitrario | Rechazo, aunque el proveedor proponga un código conocido. |
| Proveedores | Repetir una frase con Groq desde el sitio integrado. La validación local de Groq ya se completó. Gemini queda como ensayo pendiente cuando haya una clave autorizada. |
| Error REST, WSS caído o autorización revocada | Desarme, propuesta invalidada y STOP si corresponde y REST sigue disponible. Recuperación sin rearme automático. |
| REST + WSS + CONTROL | HTTP 200, trama correlacionada, historial y STOP. Actuación física no evaluada. |
| Teclado, contraste y móvil físico | Revisar foco, etiquetas, alertas, lectura de JSON y botón DETENER sin desplazamiento excesivo. |
