# Propuesta de publicación posterior

El destino de frontend previsto es el proyecto `practica-5-3-ia-iot` de `yori7v7.github.io`. Usar **GitHub Actions** como origen de Pages. El workflow, cuando se autorice, se ejecutará desde `main` y subirá **solo `frontend/`** como raíz del artefacto. Así `index.html` queda en la raíz del sitio y se excluyen código Python, entorno, pruebas y documentos del despliegue. Publicar `main / (root)` directamente incluiría el árbol del repositorio en el origen del sitio. Confirmar con el docente la modalidad Actions antes de desplegar. Los enlaces de la interfaz son relativos y mantienen la ruta de proyecto. No hay workflow activo. [Configuración de origen de Pages](https://docs.github.com/en/pages/getting-started-with-github-pages/configuring-a-publishing-source-for-your-github-pages-site)

En EC2 Windows Server, instalar el auxiliar en una carpeta independiente que conserve `backend/` y `frontend/assets/phrases.json`. Crear su propio entorno virtual, configurar `VOICE_ENV=production` y las variables del proveedor en el entorno del servicio o en `backend/.env` con ACL restringida. Ejecutar un proceso Uvicorn desde la raíz del proyecto, únicamente en `127.0.0.1:8001`. El servicio de 4.3 continúa en `127.0.0.1:8000`. No agregar el puerto 8001 a grupos de seguridad ni al firewall público.

Propuesta para el bloque HTTPS existente, pendiente de validación y aplicación autorizada. `handle` conserva la ruta `/voice/…`; el bloque final mantiene el proxy anterior para salud, Swagger, plataforma y WSS. [Configuración original](https://github.com/yori7v7/vehiculo_iot_api_dev/blob/4561b8aee97587b4eb77c17bb09692e6f1ca861f/deploy/windows/Caddyfile) · [Directiva handle](https://caddyserver.com/docs/caddyfile/directives/handle)

    100-30-4-62.nip.io {
        @voice path /voice/health /voice/interpret
        handle @voice {
            reverse_proxy 127.0.0.1:8001
        }

        handle {
            reverse_proxy 127.0.0.1:8000
        }
    }

Antes de habilitar conexiones desde la app publicada, validar Caddy sin recargarlo y confirmar el candidato contra el bloque realmente instalado. Comprobar primero `GET /voice/health`, salud del backend original, CORS y Caddy. Dejar el hardware desconectado. Tras autorización expresa para la integración, cambiar `AWS_ENABLED` en `frontend/js/remote-config.js` y volver a generar el artefacto. El código exige el origen de Pages, además de confirmaciones de sesión, despacho y comprador. Para el primer ensayo real, permanecer en modo local al probar cada proveedor. La activación del remoto requiere una autorización posterior y explícita.
