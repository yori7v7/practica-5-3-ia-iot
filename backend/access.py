"""Comprueba la identidad y las capacidades mediante lecturas HTTPS de 4.3."""
import asyncio
import re
from datetime import datetime, timezone

import httpx
from fastapi import HTTPException

from .schemas import NAMES

API_BASE = "https://100-30-4-62.nip.io"
UNIT = "/plataforma/vehiculos/1"


def bearer(header: str) -> str:
    match = re.fullmatch(r"Bearer ([A-Za-z0-9_-]{43})", header, flags=re.IGNORECASE)
    if not match:
        raise HTTPException(401, "Se requiere una sesión de comprador.", headers={"WWW-Authenticate": "Bearer"})
    return match[1]


async def authorize(token: str) -> tuple[int, set[int]]:
    async def get(path):
        response = await client.get(path)
        if response.status_code in {401, 403, 404}:
            raise HTTPException(401 if response.status_code == 401 else 403, "Sesión o unidad sin autorización.")
        response.raise_for_status()
        return response.json()

    try:
        async with asyncio.timeout(8), httpx.AsyncClient(
            base_url=API_BASE, headers={"Authorization": "Bearer " + token, "Accept": "application/json"},
            timeout=4, follow_redirects=False, trust_env=False,
        ) as client:
            profile = await get("/plataforma/perfil")
            buyer = profile.get("id")
            if profile.get("rol") != "usuario" or type(buyer) is not int or buyer <= 0:
                raise HTTPException(403, "Se requiere el rol comprador.")
            if datetime.fromisoformat(profile["vence"]) <= datetime.now(timezone.utc):
                raise HTTPException(401, "Sesión caducada.")
            unit = await get(UNIT)
            if type(unit.get("id_vehiculo")) is not int or unit["id_vehiculo"] != 1 or unit.get("activo") is not True:
                raise HTTPException(403, "Unidad 1 fuera de alcance o inactiva.")
            rows = await get(UNIT + "/comandos")
            return buyer, effective_codes(rows)
    except (httpx.HTTPError, TimeoutError, ValueError, KeyError, TypeError, AttributeError) as exc:
        raise HTTPException(503, "No fue posible verificar la autorización y el catálogo.") from exc


def effective_codes(rows) -> set[int]:
    if not isinstance(rows, list):
        raise ValueError("Catálogo inválido.")
    codes, ids = set(), set()
    for row in rows:
        code, command_id = row["codigo"], row["id_comando"]
        if (type(code) is not int or type(command_id) is not int or not 0 < command_id <= 2147483647
                or command_id in ids or type(row["id_vehiculo"]) is not int or row["id_vehiculo"] != 1
                or type(row["activo"]) is not bool or not isinstance(row["nombre"], str)):
            raise ValueError("Fila del catálogo inválida.")
        ids.add(command_id)
        if row["activo"] and code in NAMES and NAMES[code] == row["nombre"]:
            if code in codes:
                raise ValueError("Código ambiguo.")
            codes.add(code)
    return codes
