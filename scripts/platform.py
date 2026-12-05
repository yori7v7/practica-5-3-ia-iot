"""Sonda REST de solo lectura y observador WSS sin capacidad de movimiento."""
import argparse
import asyncio
import getpass
import json
import re
import sys
from urllib.parse import urlsplit

import httpx
from websockets.asyncio.client import connect
from websockets.exceptions import WebSocketException

from backend.access import API_BASE, UNIT, authorize, bearer

ORIGIN = "https://yori7v7.github.io"
EXPECTED = {
    "/": {"get": "200"},
    "/health/database": {"get": "200"},
    "/plataforma/perfil": {"get": "200"},
    "/plataforma/sesion": {"post": "200", "delete": "204"},
    "/plataforma/vehiculos": {"get": "200"},
    "/plataforma/vehiculos/{vehicle}": {"get": "200"},
    "/plataforma/vehiculos/{vehicle}/comandos": {"get": "200"},
    "/plataforma/vehiculos/{vehicle}/despacho": {"get": "200"},
    "/plataforma/vehiculos/{vehicle}/movimientos": {"post": "200"},
    "/plataforma/vehiculos/{vehicle}/ticket": {"post": "201"},
}


def output(data):
    print(json.dumps(data, ensure_ascii=True), flush=True)


async def contracts(client):
    async def check(path):
        try:
            response = await client.get(path, headers={"Origin": ORIGIN})
            response.raise_for_status()
            data = response.json()
            cors = response.headers.get("access-control-allow-origin") == ORIGIN
            if path == "/openapi.json":
                paths = data["paths"]
                missing = [f"{method.upper()} {key} → {status}" for key, methods in EXPECTED.items()
                           for method, status in methods.items()
                           if status not in paths.get(key, {}).get(method, {}).get("responses", {})]
                output({"ruta": path, "version": data["info"]["version"], "faltantes": missing})
                return not missing
            valid = data.get("status") == "ok" and (
                data.get("database") == "available" if path == "/health/database" else
                data.get("environment") in {"production", "development"}
            )
            output({"ruta": path, "http": response.status_code, "contrato": valid, "cors_pages": cors})
            return valid and cors
        except (httpx.HTTPError, TypeError, KeyError, ValueError) as exc:
            output({"ruta": path, "error": type(exc).__name__})
            return False

    return all(await asyncio.gather(*(check(path) for path in ("/", "/health/database", "/openapi.json"))))


async def observe(client, token, seconds):
    url = "wss://" + urlsplit(API_BASE).netloc + "/plataforma/ws/vehiculos/1"
    deadline = asyncio.get_running_loop().time() + seconds
    received = False
    for attempt in range(3):
        try:
            async with asyncio.timeout_at(deadline):
                response = await client.post(UNIT + "/ticket", headers={"Authorization": "Bearer " + token})
                if response.status_code != 201:
                    output({"ticket_http": response.status_code})
                    return False
                ticket = response.json().get("ticket")
                if not isinstance(ticket, str) or not re.fullmatch(r"[A-Za-z0-9_-]{43}", ticket):
                    return False
                async with connect(url, origin=ORIGIN, subprotocols=["iot43", ticket],
                                   open_timeout=5, max_size=16384, proxy=None) as socket:
                    if socket.subprotocol != "iot43":
                        return False
                    output({"wss": "iot43", "intento": attempt + 1})
                    async for message in socket:
                        event = json.loads(message)
                        if not isinstance(event, dict) or event.get("id_vehiculo") != 1:
                            continue
                        if event.get("tipo_evento") in {"estado_actual", "movimiento"}:
                            output({key: event[key] for key in (
                                "tipo_evento", "id_evento", "id_vehiculo", "id_comando",
                                "comando", "codigo", "timestamp", "origen", "conectado",
                            ) if key in event} | ({"conectado": (event.get("estado") or {}).get("conectado")}
                                                if event["tipo_evento"] == "estado_actual" else {}))
                            received = True
        except TimeoutError:
            break
        except (httpx.HTTPError, WebSocketException, OSError, ValueError, AttributeError) as exc:
            output({"wss_error": type(exc).__name__})
        if attempt < 2 and asyncio.get_running_loop().time() + 1 < deadline:
            await asyncio.sleep(1)
        else:
            break
    return received


async def main(args):
    async with httpx.AsyncClient(base_url=API_BASE, timeout=8, trust_env=False) as client:
        if args.mode == "contracts":
            return await contracts(client)
        token = bearer("Bearer " + getpass.getpass("Bearer existente del comprador (entrada oculta): "))
        _, codes = await authorize(token)
        output({"comprador": "verificado", "unidad": 1, "codigos_activos": sorted(codes)})
        if args.mode == "authorized":
            response = await client.get(UNIT + "/despacho", headers={"Authorization": "Bearer " + token})
            response.raise_for_status()
            dispatch = response.json()
            output({key: dispatch[key] for key in (
                "estado", "demo_original", "demo_original_pendiente", "revision_comandos",
            )})
            return True
        return await observe(client, token, args.seconds)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("mode", choices=("contracts", "authorized", "observe"))
    parser.add_argument("--request-ticket", action="store_true", help="Autoriza POST ticket para observar; jamás publica movimientos.")
    parser.add_argument("--seconds", type=int, default=60)
    args = parser.parse_args()
    if args.mode == "observe" and not args.request_ticket:
        parser.error("observe requiere --request-ticket porque el backend escribe un ticket de un solo uso.")
    if not 1 <= args.seconds <= 600:
        parser.error("--seconds debe estar entre 1 y 600")
    try:
        sys.exit(0 if asyncio.run(main(args)) else 1)
    except Exception as exc:
        output({"error": type(exc).__name__, "http": getattr(exc, "status_code", None)})
        sys.exit(1)
