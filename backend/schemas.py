"""Validación independiente de intención, tiempo, catálogo y JSON."""
import json
import re
import unicodedata
from pathlib import Path
from typing import Self

from pydantic import BaseModel, ConfigDict, Field, ValidationError, field_validator, model_validator
from pydantic_core import PydanticCustomError

RULES = json.loads((Path(__file__).resolve().parents[1] / "frontend/assets/phrases.json").read_text(encoding="utf-8"))
PHRASES = RULES["commands"]
NAMES = dict(zip((row[0] for row in PHRASES), (
    "DETENER", "AVANZAR", "RETROCEDER", "IZQUIERDA", "AVANZAR_IZQUIERDA",
    "RETROCEDER_IZQUIERDA", "DERECHA", "AVANZAR_DERECHA", "RETROCEDER_DERECHA",
    "LUCES", "VELOCIDAD", "DEMO_ORIGINAL", "CLAXON",
), strict=True))
DIAGONALS = {5: {1, 4}, 6: {2, 4}, 9: {1, 8}, 10: {2, 8}}
SYNTAX = RULES["syntax"]
OPPOSITES = {int(code): opposite for code, opposite in SYNTAX["opposites"].items()}
DIRECTIONS = frozenset(OPPOSITES)
PULSES = DIRECTIONS | {128}
MODES = ("academico", "extendido")


def expand(pattern: str, parts: dict[str, str]) -> str:
    return re.sub(r"\{([a-zA-Z]+)\}", lambda token: expand(parts[token[1]], parts), pattern)


PATTERNS = [(code, re.compile(expand(pattern, RULES["parts"])))
            for code, _, pattern in PHRASES]
COURTESY = SYNTAX["courtesy"]
INTENSITY = re.compile(r"(?<!\S)" + SYNTAX["intensity"] + r"(?!\S)")
WORD_AMOUNT = expand(SYNTAX["word_amount"], SYNTAX["word_parts"])
TIME = re.compile(SYNTAX["time"].replace("{number}", WORD_AMOUNT).replace("{digit}", SYNTAX["digit"]), re.ASCII)
DIRECTIVE = re.compile(SYNTAX["directive"])
OPPOSITION = re.compile(SYNTAX["opposition"])
LATERAL_OPPOSITION = re.compile(SYNTAX["lateral_opposition"])
LIGHT_REFERENCE = re.compile(SYNTAX["light_reference"])


def normalize_intent(transcript: str) -> str:
    if "..." in transcript or "…" in transcript:
        return ""
    normalized = unicodedata.normalize("NFD", transcript.lower())
    words = "".join(ch for ch in normalized if not unicodedata.combining(ch))
    words = " ".join(words.strip(" \t\r\n.!¡").split()).replace("’", "'")
    words = re.sub(r"^" + COURTESY + r",?\s+|(?:,\s*|\s+)" + COURTESY + r"$|,\s*" + COURTESY + r",", " ", words)
    return " ".join(words.split())


def word_value(words: str) -> float:
    head, thousand, tail = words.partition("mil")
    numbers = SYNTAX["numbers"]

    def subtotal(segment: str) -> float:
        return sum(numbers[word] for word in segment.split() if word != "y")

    return ((subtotal(head) or 1) * 1000 + subtotal(tail)) if thousand else subtotal(head)


def parse_instruction(transcript: str) -> tuple[int | None, int | None]:
    clause = DIRECTIVE.sub("", normalize_intent(transcript))
    duration = None
    if time := TIME.fullmatch(clause):
        clause, digits, fraction, word, spoken_fraction, unit, half = time.groups()
        if spoken_fraction:
            fraction = "".join(str(SYNTAX["numbers"][digit]) for digit in spoken_fraction.split())
        amount = int(digits) if digits else word_value(word)
        if unit.startswith("m"):
            if half or fraction or amount != int(amount):
                return None, None
            duration = int(amount)
        else:
            if (half or fraction) and (half and fraction or amount != int(amount)):
                return None, None
            duration = int(amount * 1000) + int((fraction or "").ljust(3, "0")) + (500 if half else 0)
    clause = " ".join(INTENSITY.sub(" ", clause).split())
    return composed_code(clause), duration


def simple_code(clause: str) -> tuple[int | None, bool]:
    opposite = OPPOSITION.match(clause)
    lateral = LATERAL_OPPOSITION.search(clause)
    if opposite and lateral and lateral.start() >= opposite.end():
        return None, True  # Dos ámbitos superpuestos sin un conector que los separe.
    if opposite:
        clause = clause[opposite.end():]
        if LIGHT_REFERENCE.fullmatch(clause):
            return 16, True  # La capacidad disponible es alternar, no establecer un estado.
    elif lateral:
        direction = "derecha" if lateral[1] == "izquierda" else "izquierda"
        clause = (clause[:lateral.start()] + " a la " + direction).lstrip()
    code = next((code for code, pattern in PATTERNS if pattern.fullmatch(clause)), None)
    return (OPPOSITES.get(code) if opposite else code), bool(opposite or lateral)


def composed_code(clause: str) -> int | None:
    # La coordinación explícita y el ámbito completo deben concordar si ambos existen.
    code, _ = simple_code(clause)
    arms = clause.split(" y ")
    if len(arms) != 2:
        return code
    first, first_opposite = simple_code(arms[0])
    second, second_opposite = simple_code(arms[1])
    # Dos verbos comunes siguen siendo órdenes independientes. Una inversión explícita
    # permite leer la coordinación como dos ejes de una sola propuesta.
    pair = (first, second) if first in (1, 2) else (second, first)
    longitudinal, lateral = pair
    if (first_opposite or second_opposite) and longitudinal in (1, 2) and lateral in (4, 8):
        composed = longitudinal + lateral
        return composed if code is None or code == composed else None
    return code


def known_intent(transcript: str) -> int | None:
    return parse_instruction(transcript)[0]


class Proposal(BaseModel):
    model_config = ConfigDict(strict=True, extra="forbid")
    valido: bool
    transcripcion: str = Field(max_length=400)
    codigo: int | None
    duracion_ms: int = Field(ge=0, le=10000)

    @model_validator(mode="after")
    def matching_duration(self) -> Self:
        if not self.valido:
            if self.codigo is not None or self.duracion_ms != 0:
                raise PydanticCustomError("duration_contract", "Propuesta inválida con efecto operativo.")
            return self
        if self.codigo not in NAMES:
            raise ValueError("Código desconocido.")
        if self.codigo in PULSES:
            maximum = 10000 if self.codigo in DIRECTIONS else 1000
            if not 500 <= self.duracion_ms <= maximum:
                raise PydanticCustomError("duration_contract", "Pulso fuera de rango.")
        elif self.duracion_ms != 0:
            raise PydanticCustomError("duration_contract", "La función es discreta.")
        return self


def rejected(transcript: str = "") -> Proposal:
    return Proposal(valido=False, transcripcion=transcript, codigo=None, duracion_ms=0)


class OutputError(ValueError):
    def __init__(self, category: str, exception_type: str):
        super().__init__(category)
        self.category = category
        self.exception_type = exception_type


class Intent(BaseModel):
    model_config = ConfigDict(strict=True, extra="forbid")
    codigo: int | None

    @field_validator("codigo")
    @classmethod
    def known_code(cls, code):
        if code is not None and code not in NAMES:
            raise ValueError("Código desconocido.")
        return code


def decode_output(raw: str, schema: type[Intent] | type[Proposal]):
    def unique_pairs(pairs):
        data = dict(pairs)
        if len(data) != len(pairs):
            raise OutputError("esquema_incompatible", "DuplicateKeys")
        return data

    if raw is None or isinstance(raw, str) and not raw.strip():
        raise OutputError("respuesta_vacia", "EmptyResponse")
    if not isinstance(raw, str) or len(raw) > 4096:
        raise OutputError("esquema_incompatible", "OutputShape")
    try:
        data = json.loads(raw, object_pairs_hook=unique_pairs)
    except json.JSONDecodeError:
        raise OutputError("json_malformado", "JSONDecodeError") from None
    if not isinstance(data, dict) or data.keys() != schema.model_fields.keys():
        raise OutputError("esquema_incompatible", "OutputShape")
    try:
        return schema.model_validate(data)
    except ValidationError as exc:
        duration_error = any(
            item["type"] == "duration_contract" or item["loc"] == ("duracion_ms",)
            and item["type"] in {"less_than_equal", "greater_than_equal"}
            for item in exc.errors(include_input=False)
        )
        raise OutputError("duracion_fuera_contrato" if duration_error else "pydantic", "ValidationError") from None


def verify_intent(code: int | None, authorized: set[int], text: str, mode: str, *, horn_ms: int = 500):
    """Construye la respuesta pública y devuelve un diagnóstico sin contenido."""
    if mode not in MODES:
        raise ValueError("Modo inválido.")
    if not text.strip() or len(text) > 400:
        return rejected(), "sin_instruccion"
    expected, duration = parse_instruction(text)
    if expected is None:
        return rejected(text), "intencion_no_verificable"
    if code is None:
        return rejected(text), "rechazo_modelo"
    if code != expected:
        return rejected(text), "discrepancia_semantica"
    if code != 64 and (code not in authorized or not DIAGONALS.get(code, set()) <= authorized
                       or (code in PULSES and 0 not in authorized)):
        return rejected(text), "sin_permiso"

    extended = mode == "extendido" and code in DIRECTIONS
    if duration is not None and (code not in DIRECTIONS or not 500 <= duration <= (10000 if extended else 1000)):
        return rejected(text), "duracion_fuera_rango"
    if duration is None:
        duration = 5000 if extended else 500 if code in DIRECTIONS else horn_ms if code == 128 else 0
    return Proposal(valido=True, transcripcion=text, codigo=code, duracion_ms=duration), None


def evaluate_output(raw: str | Intent, authorized: set[int], transcript: str | None, mode: str):
    if isinstance(raw, Intent):
        return verify_intent(raw.codigo, authorized, transcript or "", mode)
    proposal = decode_output(raw, Proposal)
    if proposal.duracion_ms > 1000:
        raise OutputError("duracion_fuera_contrato", "PulseMarkerRange")
    text = proposal.transcripcion if transcript is None else transcript
    return verify_intent(proposal.codigo, authorized, text, mode, horn_ms=proposal.duracion_ms)


def validate_proposal(raw: str, authorized: set[int], transcript: str | None = None, mode: str = "academico") -> Proposal:
    return evaluate_output(raw, authorized, transcript, mode)[0]
