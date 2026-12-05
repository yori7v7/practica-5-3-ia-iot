"""Consola de validación Groq en loopback, separada del servicio de comprador."""
import os
import time
from collections import deque
from pathlib import Path

from fastapi import FastAPI, HTTPException, Request, Response
from fastapi.responses import JSONResponse
from fastapi.staticfiles import StaticFiles

from .main import configured_providers, interpret_audio
from .schemas import NAMES, Proposal

ORIGIN = "http://127.0.0.1:8002"


def create_lab(*, adapters=None):
    if os.getenv("VOICE_ENV") == "production":
        raise RuntimeError("El laboratorio Groq requiere VOICE_ENV=local.")
    app = FastAPI(title="Validación local Groq", docs_url=None, redoc_url=None, openapi_url=None)
    providers = configured_providers() if adapters is None else adapters
    groq = {"groq": providers["groq"]} if "groq" in providers else {}
    checks = {"groq": "no_verificada"}
    calls = deque()
    active = False

    @app.middleware("http")
    async def local_only(request, call_next):
        if request.client is None or request.client.host != "127.0.0.1" or request.headers.get("host") != "127.0.0.1:8002":
            return JSONResponse({"detail": "El laboratorio solo admite conexiones de loopback."}, status_code=403)
        if request.method == "POST" and request.headers.get("origin") != ORIGIN:
            return JSONResponse({"detail": "Origen local requerido."}, status_code=403)
        response = await call_next(request)
        if response.status_code == 200 and request.url.path.startswith('/js/') and request.url.path.endswith('.js'):
            response.headers["Content-Type"] = "text/javascript; charset=utf-8"
        response.headers["X-Content-Type-Options"] = "nosniff"
        response.headers["Cache-Control"] = "no-store"
        response.headers["Content-Security-Policy"] = (
            "default-src 'self'; connect-src 'self'; img-src 'self' data:; frame-ancestors 'none'; base-uri 'none'"
        )
        return response

    @app.get("/voice/lab/health")
    async def health():
        return {"status": "ok", "providers": {
            "groq": {"configurado": bool(groq), "conectividad": checks["groq"]},
            "gemini": {"configurado": False, "conectividad": "no_verificada"},
        }}

    @app.post("/voice/lab/interpret", response_model=Proposal)
    async def interpret(request: Request, response: Response):
        nonlocal active
        now = time.monotonic()
        while calls and now - calls[0] >= 60:
            calls.popleft()
        if active or len(calls) >= 6:
            raise HTTPException(429, "Límite del laboratorio. Espera antes de volver a grabar.")
        calls.append(now)
        active = True
        try:
            return await interpret_audio(request, groq, set(NAMES), checks, response=response)
        finally:
            active = False

    app.mount("/", StaticFiles(directory=Path(__file__).resolve().parents[1] / "frontend", html=True))
    return app
