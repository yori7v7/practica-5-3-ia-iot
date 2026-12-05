# Diagnóstico local de la voz con Groq

## Hallazgos reproducidos

El código anterior convertía varios fallos en **HTTP 502 · JSON del proveedor inválido**. Con respuestas controladas se reprodujo el mismo resultado para JSON mal formado, un booleano en lugar de un código entero y una dirección que el proveedor marcó con 5000 ms. Esa última respuesta era JSON válido, pero incumplía el límite de 1000 ms del marcador interno. La longitud de la frase podía agravar la repetición de transcripción que pedía el esquema anterior. También faltaba revisar la finalización del proveedor. Sin las respuestas históricas, no se puede atribuir una proporción de los 502 reales a cada causa.

El validador anterior bloqueaba «Muévete hacia enfrente a la derecha» por el vocabulario del eje frontal. Sí verificaba «Avanza hacia adelante por cinco segundos» como código 1 y 5000 ms. El segundo rechazo pudo originarse en el resultado de GPT-OSS o en su marcador de duración. Los datos disponibles no permiten decidir cuál ocurrió.

## Flujo y diagnóstico

- **Groq.** Whisper Large V3 Turbo aporta el texto, el servidor verifica si la orden es comprobable y autorizada, y GPT-OSS 20B devuelve solo `{"codigo":9}` o `{"codigo":null}`. El servidor comprueba el acuerdo semántico y arma la propuesta pública. El claxon mantiene su pulso con DETENER y usa 500 ms con el contrato mínimo de Groq. Gemini conserva su esquema multimodal porque también suministra la transcripción.
- **SDK.** GPT-OSS usa Structured Outputs con `strict: true`, un único campo obligatorio y `additionalProperties: false`. Se configura `reasoning_effort=low`, `include_reasoning=false`, presupuesto de 384 tokens para el primer intento y 768 para el segundo, y `max_retries=0` en el SDK. Whisper tiene un máximo de 8 s, la clasificación comparte 12 s entre ambos intentos y la llamada al proveedor tiene un límite externo de 22 s. [Structured Outputs](https://console.groq.com/docs/structured-outputs) · [API Reference](https://console.groq.com/docs/api-reference) · [Reasoning](https://console.groq.com/docs/reasoning)
- **Reintento.** Como máximo otro POST de Chat ante una salida vacía, truncada, JSON ilegible o rechazo de generación estructurada del proveedor. Reutiliza la misma transcripción. El audio se envía una sola vez. Un esquema incompatible, una discrepancia semántica, una abstención del modelo, un fallo de credenciales, un timeout, un 429 o una orden inválida no se reintentan. La cuota agotada conserva HTTP 429. [Errores](https://console.groq.com/docs/errors) · [Límites](https://console.groq.com/docs/rate-limits)

El servidor registra etapa, categoría, tipo de excepción, HTTP del proveedor y `finish_reason` cuando existe, usando solo categorías conocidas. No registra el cuerpo de error, mensajes de excepción, transcripción, audio, credenciales ni razonamiento. La interfaz muestra un diagnóstico de error o el motivo de rechazo en su consola. El encabezado `X-Voice-Diagnostic` conserva la forma de cuatro campos de la propuesta pública.

| Ejemplo de diagnóstico | Significado |
| --- | --- |
| `clasificacion.http_proveedor`, `clasificacion.credenciales`, `clasificacion.permisos` | Fallo HTTP en el proveedor. Su estatus va en el registro. |
| `clasificacion.salida_estructurada_rechazada` | Groq rechazó la generación estructurada con un código de error reconocido. |
| `clasificacion.json_malformado`, `clasificacion.esquema_incompatible`, `clasificacion.pydantic` | Respectivamente, error de sintaxis JSON, forma incompatible y tipo o valor de campo rechazado por Pydantic. |
| `clasificacion.respuesta_vacia`, `clasificacion.respuesta_truncada` | Falta contenido utilizable o se alcanzó el límite de generación. |
| `transcripcion.respuesta_vacia`, `clasificacion.timeout`, `clasificacion.cuota` | Sin texto de Whisper, presupuesto temporal agotado o cuota agotada. |
| `validacion.duracion_fuera_contrato` | La salida del proveedor incumplió el contrato interno de pulso. |
| `intencion_no_verificable`, `rechazo_modelo`, `discrepancia_semantica`, `duracion_fuera_rango`, `sin_permiso` | Propuestas rechazadas con HTTP 200 y `valido=false`. |

## Orden de validación sin gastar cuota innecesariamente

Desde la raíz, ejecuta el analizador local e introduce una frase cuando se solicite. No llama a ningún proveedor. Escribe primero «Muévete hacia enfrente a la derecha» y espera código 9 y 5000 ms. Repite con «Avanza hacia adelante por cinco segundos», código 1 y 5000 ms.

    Set-Location 'C:\Users\alf13\Documents\practica-5-3-ia-iot'
    & .\backend\.venv\Scripts\python.exe -m scripts.voice_semantics --mode extendido

Tras la autorización de una prueba real, valida primero una sola transcripción escrita. Agrega `--groq` para usar el mismo clasificador y validador que usa la ruta de voz. Consume solo Chat, hasta dos peticiones si la primera falla de forma recuperable. Este CLI usa el catálogo de referencia y no se conecta a AWS ni comprueba permisos de comprador reales.

    & .\backend\.venv\Scripts\python.exe -m scripts.voice_semantics --mode extendido --groq

Si esa comprobación pasa y se autoriza una grabación, inicia el laboratorio desde la raíz. Abre [el laboratorio en loopback](http://127.0.0.1:8002/), comprueba Groq real, selecciona **Extendido** y graba una de las dos frases. Mantén el hardware desconectado. Ante un rechazo, lee primero el diagnóstico y evita repetir audio para distinguir categorías que se pueden reproducir por escrito.

    & .\backend\.venv\Scripts\python.exe -m uvicorn backend.groq_lab:create_lab --factory --host 127.0.0.1 --port 8002 --no-proxy-headers --no-access-log

Las pruebas de esta revisión usan dobles y no certifican la desaparición del 502 con Groq real. El usuario registró posteriormente una ronda humana satisfactoria sin nuevos 502 reportados. Véase el [cierre funcional](pruebas.md#cierre-funcional-definitivo). [Auditoría de comandos y tiempos](voz-extendida.md)
