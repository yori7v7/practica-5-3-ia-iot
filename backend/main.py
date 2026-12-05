"""Servicio de interpretación en loopback. No dispone de cliente de movimientos."""
import asyncio
import os
import time
from collections import deque
from pathlib import Path

from httpx import TimeoutException
from dotenv import load_dotenv
from fastapi import Depends, FastAPI, HTTPException, Request
from fastapi.middleware.cors import CORSMiddleware
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer
from fastapi.responses import JSONResponse
from python_multipart.exceptions import MultipartParseError
from starlette.datastructures import UploadFile
from starlette.formparsers import MultiPartException, MultiPartParser

from .access import authorize, bearer
from .audio import MAX_BYTES, to_wav
from .providers import configured_providers
from .schemas import Proposal, rejected, validate_proposal

BODY_LIMIT = MAX_BYTES + 8192
PAGES = "https://yori7v7.github.io"
security = HTTPBearer(auto_error=False)


class MemoryForm(MultiPartParser):
    spool_max_size = BODY_LIMIT


async def read_form(request: Request):
    if request.headers.get("content-type", "").split(";")[0].strip().lower() != "multipart/form-data":
        raise HTTPException(415, "Se requiere FormData multipart.")
    try:
        declared = int(request.headers.get("content-length", "0"))
    except ValueError as exc:
        raise HTTPException(400, "Longitud HTTP inválida.") from exc
    if declared < 0 or declared > BODY_LIMIT:
        raise HTTPException(413, "La solicitud supera el límite permitido.")
    body = bytearray()
    async with asyncio.timeout(8):
        async for chunk in request.stream():
            if len(body) + len(chunk) > BODY_LIMIT:
                raise HTTPException(413, "La solicitud supera el límite permitido.")
            body.extend(chunk)

    async def stream():
        yield bytes(body)
        yield b""

    try:
        return await MemoryForm(request.headers, stream(), max_files=1, max_fields=1, max_part_size=64).parse()
    except (MultiPartException, MultipartParseError) as exc:
        raise HTTPException(422, "Formulario de audio inválido.") from exc


def create_app(*, authorization=authorize, providers=None, decode=to_wav, clock=time.monotonic, ai_timeout=22):
    app = FastAPI(title="IoT Voice Control", docs_url="/voice/docs", openapi_url="/voice/openapi.json",
                  redoc_url=None, swagger_ui_oauth2_redirect_url=None)
    origins = [PAGES] if os.getenv("VOICE_ENV") == "production" else [
        "http://127.0.0.1:4173", "http://localhost:4173",
    ]
    app.add_middleware(CORSMiddleware, allow_origins=origins, allow_methods=["GET", "POST"],
                       allow_headers=["Authorization", "Content-Type"], allow_credentials=False)
    adapters = configured_providers() if providers is None else providers
    checks = {name: "no_verificada" for name in ("groq", "gemini")}
    calls = {}
    active = set()

    @app.middleware("http")
    async def private_response(request, call_next):
        origin = request.headers.get("origin")
        if origin is not None and origin not in origins:
            return JSONResponse({"detail": "Origen no autorizado."}, status_code=403)
        response = await call_next(request)
        response.headers["Cache-Control"] = "no-store"
        return response

    @app.get("/voice/health")
    async def health():
        return {"status": "ok", "providers": {
            name: {"configurado": name in adapters, "conectividad": checks[name]}
            for name in checks
        }}

    @app.post("/voice/interpret", response_model=Proposal, openapi_extra={
        "requestBody": {"required": True, "content": {"multipart/form-data": {
            "schema": {"type": "object", "required": ["audio", "proveedor"], "additionalProperties": False,
                       "properties": {"audio": {"type": "string", "format": "binary"},
                                      "proveedor": {"type": "string", "enum": ["groq", "gemini"]}}},
        }}},
    })
    async def interpret(request: Request, credentials: HTTPAuthorizationCredentials | None = Depends(security)):
        token = bearer(f"{credentials.scheme} {credentials.credentials}" if credentials else "")
        user, codes = await authorization(token)
        now = clock()
        for key in list(calls):
            if key not in active and (not calls[key] or calls[key][-1] <= now - 60):
                del calls[key]
        window = calls.setdefault(user, deque())
        while window and window[0] <= now - 60:
            window.popleft()
        if len(window) >= 6 or user in active:
            raise HTTPException(429, "Límite local del comprador. Espera antes de intentar de nuevo.")
        window.append(now)
        active.add(user)
        try:
            try:
                form = await read_form(request)
            except TimeoutError as exc:
                raise HTTPException(408, "Carga de audio fuera de tiempo.") from exc
            try:
                audio, provider = form.get("audio"), form.get("proveedor")
                if (len(form.multi_items()) != 2 or not isinstance(audio, UploadFile)
                        or not isinstance(provider, str) or provider not in checks):
                    raise HTTPException(422, "Se requiere audio y un proveedor permitido.")
                if provider not in adapters:
                    raise HTTPException(503, "Proveedor no configurado.")
                wav = await decode(await audio.read(MAX_BYTES + 1), audio.content_type or "")
            finally:
                await form.close()
            if wav is None:
                return rejected()
            try:
                async with asyncio.timeout(ai_timeout):
                    raw, transcript = await adapters[provider].interpret(wav)
            except Exception as exc:
                status = getattr(exc, "status_code", None) or getattr(exc, "code", None)
                checks[provider] = "fallo_observado"
                if status == 429:
                    raise HTTPException(429, "Cuota del proveedor agotada. Cambia de proveedor manualmente o espera.") from exc
                if isinstance(exc, (TimeoutError, TimeoutException)) or "timeout" in type(exc).__name__.lower() or status in {408, 504}:
                    raise HTTPException(504, "El proveedor agotó el tiempo de espera.") from exc
                raise HTTPException(502, "El proveedor no completó la interpretación.") from exc
            checks[provider] = "respuesta_observada"
            try:
                return validate_proposal(raw, codes, transcript)
            except (ValueError, TypeError) as exc:
                raise HTTPException(502, "JSON del proveedor inválido.") from exc
        finally:
            active.discard(user)

    return app


load_dotenv(Path(__file__).with_name(".env"), override=False)
app = create_app()
