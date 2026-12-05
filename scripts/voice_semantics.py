"""Diagnóstico local de texto. Solo --groq usa cuota de clasificación."""
import argparse
import asyncio
import json
from pathlib import Path

from dotenv import load_dotenv

from backend.providers import ProviderFailure, configured_providers, interpret_groq_text
from backend.schemas import MODES, NAMES, known_intent, verify_intent


async def run(args):
    phrase = input("Frase de prueba (sin datos personales): ").strip()
    if args.groq:
        load_dotenv(Path(__file__).resolve().parents[1] / "backend/.env", override=False)
        adapter = configured_providers().get("groq")
        if adapter is None:
            print(json.dumps({"diagnostico": "groq_no_configurado"}))
            return 2
        try:
            proposal, reason = await interpret_groq_text(adapter, phrase, set(NAMES), args.mode)
        except ProviderFailure as exc:
            print(json.dumps(exc.metadata(), ensure_ascii=True))
            return 2
    else:
        code = known_intent(phrase) if len(phrase) <= 400 else None
        proposal, reason = verify_intent(code, set(NAMES), phrase, args.mode)

    print(json.dumps({"motor": "groq_chat" if args.groq else "validador_local",
                      "valido": proposal.valido, "codigo": proposal.codigo,
                      "duracion_ms": proposal.duracion_ms, "diagnostico": reason}))
    return 0 if proposal.valido else 1


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--mode", choices=MODES, default="extendido")
    parser.add_argument("--groq", action="store_true", help="Llama a Groq Chat con la frase escrita, sin Whisper.")
    raise SystemExit(asyncio.run(run(parser.parse_args())))
