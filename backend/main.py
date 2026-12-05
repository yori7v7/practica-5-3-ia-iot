"""Servicio de interpretación en loopback. No dispone de cliente de movimientos."""
import asyncio
import os
import time
from collections import deque
from pathlib import Path

from dotenv import load_dotenv
from fastapi import Depends, FastAPI, HTTPException, Request, Response
from fastapi.middleware.cors import CORSMiddleware
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer
from fastapi.responses import JSONResponse
from python_multipart.exceptions import MultipartParseError
from starlette.datastructures import UploadFile
from starlette.formparsers import MultiPartException, MultiPartParser

from .access import authorize, bearer
from .audio import MAX_BYTES, to_wav
from .providers import GroqAdapter, ProviderFailure, configured_providers, interpret_groq_text, logger, provider_failure
from .schemas import MODES, OutputError, Proposal, evaluate_output, rejected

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
        return await MemoryForm(request.headers, stream(), max_files=1, max_fields=2, max_part_size=64).parse()
    except (MultiPartException, MultipartParseError) as exc:
        raise HTTPException(422, "Formulario de audio inválido.") from exc


async def interpret_audio(request, adapters, codes, checks, decode=to_wav, ai_timeout=22, response=None):
    try:
        form = await read_form(request)
    except TimeoutError as exc:
        raise HTTPException(408, "Carga de audio fuera de tiempo.") from exc
    try:
        audio, provider = form.get("audio"), form.get("proveedor")
        mode = form.get("modo", "academico")
        fields = [name for name, _ in form.multi_items()]
        if (sorted(fields) not in (["audio", "proveedor"], ["audio", "modo", "proveedor"])
                or not isinstance(audio, UploadFile)
                or not isinstance(provider, str) or provider not in checks):
            raise HTTPException(422, "Se requiere audio y un proveedor permitido.")
        if not isinstance(mode, str) or mode not in MODES:
            raise HTTPException(422, "Modo de movimiento inválido.")
        if provider not in adapters:
            raise HTTPException(503, "Proveedor no configurado.")
        wav = await decode(await audio.read(MAX_BYTES + 1), audio.content_type or "")
    finally:
        await form.close()
    if wav is None:
        return rejected()
    try:
        async with asyncio.timeout(ai_timeout):
            adapter = adapters[provider]
            if isinstance(adapter, GroqAdapter):
                transcript = await adapter.transcribe(wav)
                proposal, reason = await interpret_groq_text(adapter, transcript, codes, mode)
            else:
                raw, transcript = await adapter.interpret(wav)
                proposal, reason = evaluate_output(raw, codes, transcript, mode)
    except OutputError as exc:
        failure = ProviderFailure("validacion", exc.category, exc.exception_type, status=200)
        raise interpretation_error(provider, failure) from None
    except Exception as exc:
        checks[provider] = "fallo_observado"
        failure = exc if isinstance(exc, ProviderFailure) else provider_failure("proveedor", exc)
        raise interpretation_error(provider, failure) from None
    checks[provider] = "respuesta_observada"
    if reason:
        logger.info("voice_rejected proveedor=%s etapa=validacion categoria=%s", provider, reason)
        if response is not None:
            response.headers["X-Voice-Diagnostic"] = reason
    return proposal


def interpretation_error(provider: str, failure: ProviderFailure):
    logger.warning("voice_failure proveedor=%s %s", provider, failure.metadata())
    if failure.category == "cuota":
        status, detail = 429, "Cuota del proveedor agotada. Espera antes de realizar otra grabación."
    elif failure.category == "timeout":
        status, detail = 504, "El proveedor agotó el tiempo de espera."
    else:
        status, detail = 502, "No se pudo interpretar la respuesta del proveedor."
    diagnostic = f"{failure.stage}.{failure.category}"
    return HTTPException(status, f"{detail} Diagnóstico: {diagnostic}.",
                         headers={"X-Voice-Diagnostic": diagnostic})


def create_app(*, authorization=authorize, providers=None, decode=to_wav, clock=time.monotonic, ai_timeout=22):
    app = FastAPI(title="IoT Voice Control", docs_url="/voice/docs", openapi_url="/voice/openapi.json",
                  redoc_url=None, swagger_ui_oauth2_redirect_url=None)
    origins = [PAGES] if os.getenv("VOICE_ENV") == "production" else [
        "http://127.0.0.1:4173", "http://localhost:4173",
    ]
    app.add_middleware(CORSMiddleware, allow_origins=origins, allow_methods=["GET", "POST"],
                       allow_headers=["Authorization", "Content-Type"],
                       expose_headers=["X-Voice-Diagnostic"], allow_credentials=False)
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
                                      "proveedor": {"type": "string", "enum": ["groq", "gemini"]},
                                      "modo": {"type": "string", "enum": list(MODES), "default": "academico"}}},
        }}},
    })
    async def interpret(request: Request, response: Response, credentials: HTTPAuthorizationCredentials | None = Depends(security)):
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
            return await interpret_audio(request, adapters, codes, checks, decode, ai_timeout, response)
        finally:
            active.discard(user)

    return app


load_dotenv(Path(__file__).with_name(".env"), override=False)
app = create_app()
