# Contratos del backend IoT

Se cotejó el estable `4561b8aee97587b4eb77c17bb09692e6f1ca861f` en una copia temporal. La copia local de desarrollo estaba en `bea93fc59d28e10dae654247302c9ba07d183341` y contiene routers de laboratorio adicionales. El estable monta routers distintos según el modo legado o plataforma 4.3. Se inspeccionó CONTROL `bacf2f505e073ca970e1cc9531d9fc6ff265dfb6`, incluido su MonitoringController, y 5.1 local `d74354e`. La reutilización procede de 5.2 `7ff1cc80b3c0ed1cd8b84152d947908967b23f71`. [Código estable](https://github.com/yori7v7/vehiculo_iot_api_dev/tree/4561b8aee97587b4eb77c17bb09692e6f1ca861f) · [CONTROL](https://github.com/yori7v7/control-iot-u4/tree/bacf2f505e073ca970e1cc9531d9fc6ff265dfb6) · [Auditoría 5.2](https://github.com/yori7v7/practica-5-2-sensores-iot/blob/7ff1cc80b3c0ed1cd8b84152d947908967b23f71/auditoria-contratos-5.2.md)

## Operaciones 4.3 empleadas

Base HTTPS `https://100-30-4-62.nip.io`. El comprador se identifica por bearer y rol `usuario`. En esta fase, el host agotó el tiempo de conexión. El cotejo es del código fuente.

| Método y ruta | Contrato de éxito |
| --- | --- |
| GET `/` | 200 con `status: "ok"`, `service`, `environment`. |
| GET `/health/database` | 200 con `database: "available"` y `status: "ok"`. |
| POST `/plataforma/sesion` | JSON `{email,password}`. 200 con token opaco, ID, rol, nombre, vehículo y vencimiento. |
| GET `/plataforma/perfil` | 200 con identidad, rol, vehículo y vencimiento. FastAPI lo usa para validar comprador. |
| GET `/plataforma/vehiculos` | 200 con listado autorizado de IDs y nombres. |
| GET `/plataforma/vehiculos/1` | 200 con unidad, modelo y bandera activa. |
| GET `/plataforma/vehiculos/1/comandos` | 200 con filas autorizadas, incluidos ID, código, nombre y bandera activa. |
| GET `/plataforma/vehiculos/1/despacho` | 200 con estado, DEMO original, DEMO original pendiente y revisión de comandos para comprador. |
| POST `/plataforma/vehiculos/1/movimientos` | JSON `{"id_comando": ID_DEL_CATALOGO}`. 200 con resultado, unidad, ID, comando, código, fecha, conexión y origen. |
| POST `/plataforma/vehiculos/1/ticket` | Cuerpo vacío. 201 con `{ticket}` de un uso durante 20 s. |
| DELETE `/plataforma/sesion` | 204 sin cuerpo. |

El WSS usa `wss://100-30-4-62.nip.io/plataforma/ws/vehiculos/1`, Origin `https://yori7v7.github.io` y subprotocolos `["iot43",ticket]`. Cada conexión requiere un ticket nuevo. `estado_actual` es una instantánea lógica y puede incluir nulos. El código fuerza la bandera de conexión de ese estado a false. Se combina con el diagnóstico de despacho y confirmación humana, sin inferir desconexión física de la instantánea.

`movimiento` lleva `id_evento` generado al publicar. El POST devuelve `fecha_actualizacion`, que coincide con el timestamp del evento compatible. REST carece de `id_evento`. La app coteja unidad, ID, código, nombre, origen, timestamp y estado de conexión, deduplica y señala ambigüedad. Las DEMO programadas tienen eventos propios y el backend rechaza el despacho incompatible. El diagnóstico REST publica banderas de DEMO original. La UI requiere confirmar ausencia de DEMO y se desarma si observa una ejecución programada. [Autenticación](https://github.com/yori7v7/vehiculo_iot_api_dev/blob/4561b8aee97587b4eb77c17bb09692e6f1ca861f/app/platform43/auth.py) · [Operaciones](https://github.com/yori7v7/vehiculo_iot_api_dev/blob/4561b8aee97587b4eb77c17bb09692e6f1ca861f/app/platform43/operations.py) · [Tickets y WSS](https://github.com/yori7v7/vehiculo_iot_api_dev/blob/4561b8aee97587b4eb77c17bb09692e6f1ca861f/app/platform43/sockets.py)

## Inventario heredado

El inventario de 21 de la tabla agrupa 20 operaciones HTTP de recursos y un canal WSS. El código estable también incluye dos acciones HTTP de ejecución/cancelación y dos GET de salud. El recuento completo legado es 24 operaciones HTTP y un WSS. Plataforma 4.3 tiene otro conjunto de rutas. En la tabla `{v}`, `{c}`, `{d}` y `{m}` representan los parámetros de vehículo, comando, DEMO y paso. [Montaje de routers](https://github.com/yori7v7/vehiculo_iot_api_dev/blob/4561b8aee97587b4eb77c17bb09692e6f1ca861f/app/main.py) · [Routers heredados](https://github.com/yori7v7/vehiculo_iot_api_dev/tree/4561b8aee97587b4eb77c17bb09692e6f1ca861f/app/routers)

| Operaciones | Ruta |
| --- | --- |
| 1. GET, 2. POST | `/vehiculos` |
| 3. GET, 4. PUT, 5. DELETE | `/vehiculos/{v}` |
| 6. POST, 7. GET | `/vehiculos/{v}/comandos` |
| 8. PUT, 9. DELETE | `/vehiculos/{v}/comandos/{c}` |
| 10. GET | `/vehiculos/{v}/estado` |
| 11. GET | `/vehiculos/{v}/historial` |
| 12. POST | `/vehiculos/{v}/movimientos` |
| 13. POST, 14. GET | `/vehiculos/{v}/demos` |
| 15. PUT, 16. DELETE | `/vehiculos/{v}/demos/{d}` |
| 17. POST, 18. GET | `/vehiculos/{v}/demos/{d}/movimientos` |
| 19. PUT, 20. DELETE | `/vehiculos/{v}/demos/{d}/movimientos/{m}` |
| 21. WSS | `/ws/vehiculos/{v}` |
| POST, POST | `/vehiculos/{v}/demos/{d}/ejecutar`, `/vehiculos/{v}/demos/{d}/cancelar` |
| GET, GET | `/`, `/health/database` |
