"""Contrato estricto y comprobación independiente de una sola instrucción."""
import json
import re
import unicodedata
from pathlib import Path
from typing import Self

from pydantic import BaseModel, ConfigDict, Field, model_validator

PHRASES = json.loads((Path(__file__).resolve().parents[1] / "frontend/assets/phrases.json").read_text(encoding="utf-8"))
NAMES = dict(zip((row[0] for row in PHRASES), (
    "DETENER", "AVANZAR", "RETROCEDER", "IZQUIERDA", "AVANZAR_IZQUIERDA",
    "RETROCEDER_IZQUIERDA", "DERECHA", "AVANZAR_DERECHA", "RETROCEDER_DERECHA",
    "LUCES", "VELOCIDAD", "DEMO_ORIGINAL", "CLAXON",
), strict=True))
DIAGONALS = {5: {1, 4}, 6: {2, 4}, 9: {1, 8}, 10: {2, 8}}
PULSES = {1, 2, 4, 5, 6, 8, 9, 10, 128}
PATTERNS = [(code, re.compile(pattern)) for code, _, pattern in PHRASES]
COURTESY = r"(?:por favor|porfa|porfis)"
INTENSITY = re.compile(r"(?<!\S)(?:un poquito|un poco|un pelin|un tantito|tantito|ligeramente|suavemente|despacito)(?!\S)")


def normalize_intent(transcript: str) -> str:
    if "..." in transcript or "…" in transcript:
        return ""
    normalized = unicodedata.normalize("NFD", transcript.lower())
    words = "".join(ch for ch in normalized if not unicodedata.combining(ch))
    words = " ".join(words.strip(" \t\r\n.!¡").split())
    words = re.sub(r"^" + COURTESY + r",?\s+|(?:,\s*|\s+)" + COURTESY + r"$|,\s*" + COURTESY + r",", " ", words)
    return " ".join(INTENSITY.sub(" ", words).split())


def known_intent(transcript: str) -> int | None:
    normalized = normalize_intent(transcript)
    return next((code for code, pattern in PATTERNS if pattern.fullmatch(normalized)), None)


class Proposal(BaseModel):
    model_config = ConfigDict(strict=True, extra="forbid")
    valido: bool
    transcripcion: str = Field(max_length=400)
    codigo: int | None
    duracion_ms: int = Field(ge=0, le=1000)

    @model_validator(mode="after")
    def matching_duration(self) -> Self:
        if not self.valido:
            if self.codigo is not None or self.duracion_ms != 0:
                raise ValueError("Propuesta inválida con efecto operativo.")
            return self
        if self.codigo not in NAMES:
            raise ValueError("Código desconocido.")
        if self.codigo in PULSES:
            if not 500 <= self.duracion_ms <= 1000:
                raise ValueError("Pulso fuera de rango.")
        elif self.duracion_ms != 0:
            raise ValueError("La función es discreta.")
        return self


def rejected(transcript: str = "") -> Proposal:
    return Proposal(valido=False, transcripcion=transcript, codigo=None, duracion_ms=0)


def validate_proposal(raw: str, authorized: set[int], transcript: str | None = None) -> Proposal:
    def unique_pairs(pairs):
        data = dict(pairs)
        if len(data) != len(pairs):
            raise ValueError("Claves duplicadas.")
        return data

    if not isinstance(raw, str) or len(raw) > 4096:
        raise ValueError("Salida del modelo inválida.")
    proposal = Proposal.model_validate(json.loads(raw, object_pairs_hook=unique_pairs))
    text = proposal.transcripcion if transcript is None else transcript
    if len(text) > 400:
        return rejected()
    code = known_intent(text)
    if not proposal.valido or code != proposal.codigo:
        return rejected(text)
    if code != 64 and (code not in authorized or not DIAGONALS.get(code, set()) <= authorized
                       or (code in PULSES and 0 not in authorized)):
        return rejected(text)
    return proposal.model_copy(update={"transcripcion": text})
