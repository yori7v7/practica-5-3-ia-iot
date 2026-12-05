"""Normaliza en memoria con un decodificador real y un límite de muestras."""
import asyncio
import io
import math
import struct
import wave

import imageio_ffmpeg
from fastapi import HTTPException

MAX_BYTES = 2 * 1024 * 1024
RATE = 16000
MAX_SAMPLES = 8 * RATE


def container(data: bytes, mime: str) -> str:
    declared = mime.lower().split(";", 1)[0].strip()
    if declared in {"audio/wav", "audio/x-wav", "audio/wave"} and data[:4] == b"RIFF" and data[8:12] == b"WAVE":
        return "wav"
    if declared == "audio/webm" and data.startswith(b"\x1a\x45\xdf\xa3") and b"webm" in data[:128]:
        return "matroska"
    if declared == "audio/ogg" and data.startswith(b"OggS"):
        return "ogg"
    if declared in {"audio/mp4", "audio/x-m4a"} and data[4:8] == b"ftyp":
        return "mov"
    raise HTTPException(415, "El MIME o el formato real del audio es incompatible.")


async def to_wav(data: bytes, mime: str) -> bytes | None:
    if not data:
        raise HTTPException(422, "Grabación vacía.")
    if len(data) > MAX_BYTES:
        raise HTTPException(413, "El audio supera 2 MB.")
    fmt = container(data, mime)
    process = None
    try:
        process = await asyncio.create_subprocess_exec(
            imageio_ffmpeg.get_ffmpeg_exe(), "-hide_banner", "-loglevel", "error", "-xerror",
            "-threads", "1", "-protocol_whitelist", "pipe", "-f", fmt, "-i", "pipe:0",
            "-map", "0:a:0", "-vn", "-sn", "-dn", "-ac", "1", "-ar", str(RATE),
            "-t", "8.05", "-f", "s16le", "pipe:1", stdin=asyncio.subprocess.PIPE,
            stdout=asyncio.subprocess.PIPE, stderr=asyncio.subprocess.DEVNULL,
        )
        async with asyncio.timeout(5):
            pcm, _ = await process.communicate(data)
    except (OSError, RuntimeError, TimeoutError) as exc:
        raise HTTPException(503, "Decodificador de audio no disponible o fuera de tiempo.") from exc
    finally:
        if process is not None and process.returncode is None:
            try:
                process.kill()
            except ProcessLookupError:
                pass
            await process.wait()
    if process.returncode or len(pcm) % 2:
        raise HTTPException(422, "Audio corrupto o incompleto.")
    samples = len(pcm) // 2
    if samples > MAX_SAMPLES:
        raise HTTPException(422, "La grabación supera ocho segundos.")
    if samples < RATE // 4:
        raise HTTPException(422, "La grabación es demasiado breve.")
    power = math.fsum(sample * sample for (sample,) in struct.iter_unpack("<h", pcm)) / samples
    if power < 60 ** 2:
        return None
    out = io.BytesIO()
    with wave.open(out, "wb") as handle:
        handle.setparams((1, 2, RATE, 0, "NONE", "not compressed"))
        handle.writeframes(pcm)
    return out.getvalue()
