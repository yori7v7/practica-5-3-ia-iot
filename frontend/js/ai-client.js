import { COMMANDS, MAX_AUDIO_BYTES } from './config.js';
import { allowedDuration, isPulse } from './command-controller.js';
import { API_BASE } from './remote-config.js';

const loopback = ['127.0.0.1', 'localhost'].includes(globalThis.location?.hostname);
export const localGroq = globalThis.location?.origin === 'http://127.0.0.1:8002';
const base = localGroq ? '/voice/lab' : loopback ? 'http://127.0.0.1:8001/voice' : API_BASE + '/voice';

export function checkedProposal(value) {
  if (!value || Object.keys(value).sort().join() !== 'codigo,duracion_ms,transcripcion,valido' ||
      typeof value.valido !== 'boolean' || typeof value.transcripcion !== 'string' ||
      value.transcripcion.length > 400 || (value.valido
        ? !Number.isInteger(value.codigo) || !Object.hasOwn(COMMANDS, value.codigo) ||
          !allowedDuration(value.codigo, value.duracion_ms)
        : value.codigo !== null || value.duracion_ms !== 0)) throw new Error('JSON de interpretación inválido.');
  return value;
}

export function textProposal(text, phrases) {
  if (text.includes('...') || text.includes('…')) {
    return { valido: false, transcripcion: text, codigo: null, duracion_ms: 0 };
  }
  const courtesy = '(?:por favor|porfa|porfis)';
  const normalized = text.toLowerCase().normalize('NFD').replace(/\p{M}/gu, '')
    .replace(/^[\s.!¡]+|[\s.!¡]+$/g, '').replace(/\s+/g, ' ')
    .replace(new RegExp('^' + courtesy + ',?\\s+|(?:,\\s*|\\s+)' + courtesy + '$|,\\s*' + courtesy + ',', 'g'), ' ')
    .replace(/(?<!\S)(?:un poquito|un poco|un pelin|un tantito|tantito|ligeramente|suavemente|despacito)(?!\S)/g, ' ')
    .trim().replace(/\s+/g, ' ');
  const code = phrases.find(([, , pattern]) => new RegExp('^(?:' + pattern + ')$').test(normalized))?.[0];
  return { valido: code !== undefined, transcripcion: text, codigo: code ?? null, duracion_ms: isPulse(code) ? 500 : 0 };
}

export async function voiceHealth() {
  const response = await fetch(base + '/health', { signal: AbortSignal.timeout(2500), cache: 'no-store' });
  const data = await response.json();
  if (!response.ok || data.status !== 'ok' || !['groq', 'gemini'].every(
    provider => typeof data.providers?.[provider]?.configurado === 'boolean' &&
      ['no_verificada', 'respuesta_observada', 'fallo_observado'].includes(data.providers[provider].conectividad)
  )) throw new Error('Diagnóstico de voz inválido.');
  return data.providers;
}

export async function interpret(blob, provider, token, signal) {
  if (!localGroq && !token) throw new Error('Inicia sesión como comprador para usar un proveedor real.');
  if (blob.size <= 0 || blob.size > MAX_AUDIO_BYTES) throw new Error('Tamaño de audio fuera de rango.');
  const data = new FormData();
  const extension = { 'audio/webm': 'webm', 'audio/ogg': 'ogg', 'audio/mp4': 'm4a' };
  data.append('audio', blob, 'voz.' + (extension[blob.type.split(';')[0]] ?? 'wav'));
  data.append('proveedor', provider);
  try {
    const response = await fetch(base + '/interpret', {
      method: 'POST', body: data, headers: localGroq ? {} : { Authorization: 'Bearer ' + token },
      signal: AbortSignal.any([signal, AbortSignal.timeout(46000)]),
      credentials: 'omit', redirect: 'error', cache: 'no-store',
    });
    let value;
    try { value = await response.json(); } catch { throw new Error('Respuesta de voz sin JSON válido.'); }
    if (!response.ok) {
      const detail = typeof value?.detail === 'string' && value.detail.length <= 180 ? value.detail : 'Falló la interpretación.';
      throw Object.assign(new Error('HTTP ' + response.status + ' · ' + detail), { status: response.status });
    }
    return checkedProposal(value);
  } catch (error) {
    if (error.name === 'TimeoutError') throw new Error('La interpretación agotó el tiempo de espera.');
    if (error instanceof TypeError) throw new Error('Servicio de voz no disponible.');
    throw error;
  }
}
