import { COMMANDS, MAX_AUDIO_BYTES } from './config.js';
import { allowedDuration, isDirection, isPulse } from './command-controller.js';
import { API_BASE } from './remote-config.js';

const loopback = ['127.0.0.1', 'localhost'].includes(globalThis.location?.hostname);
export const localGroq = globalThis.location?.origin === 'http://127.0.0.1:8002';
const base = localGroq ? '/voice/lab' : loopback ? 'http://127.0.0.1:8001/voice' : API_BASE + '/voice';

export function checkedProposal(value, mode = 'academico') {
  if (!value || Object.keys(value).sort().join() !== 'codigo,duracion_ms,transcripcion,valido' ||
      typeof value.valido !== 'boolean' || typeof value.transcripcion !== 'string' ||
      value.transcripcion.length > 400 || (value.valido
        ? !Number.isInteger(value.codigo) || !Object.hasOwn(COMMANDS, value.codigo) ||
          !allowedDuration(value.codigo, value.duracion_ms, mode)
        : value.codigo !== null || value.duracion_ms !== 0)) throw new Error('JSON de interpretación inválido.');
  return value;
}

function normalize(text, courtesy) {
  if (text.includes('...') || text.includes('…')) return '';
  return text.toLowerCase().normalize('NFD').replace(/\p{M}/gu, '')
    .replace(/^[\s.!¡]+|[\s.!¡]+$/g, '').replace(/\s+/g, ' ').replaceAll('’', "'")
    .replace(new RegExp('^' + courtesy + ',?\\s+|(?:,\\s*|\\s+)' + courtesy + '$|,\\s*' + courtesy + ',', 'g'), ' ')
    .trim().replace(/\s+/g, ' ');
}

function expand(pattern, parts) {
  return pattern.replace(/\{([a-zA-Z]+)\}/g, (_, token) => expand(parts[token], parts));
}

function wordValue(words, numbers) {
  const subtotal = part => part.split(' ').reduce((sum, word) => sum + (numbers[word] ?? 0), 0);
  const [head, tail] = words.split('mil');
  return tail === undefined ? subtotal(head) : (subtotal(head) || 1) * 1000 + subtotal(tail);
}

function composedCode(clause, parts, commands, syntax) {
  const opposition = new RegExp(syntax.opposition);
  const lateralOpposition = new RegExp(syntax.lateral_opposition);
  const lightReference = new RegExp('^(?:' + syntax.light_reference + ')$');

  function simpleCode(text) {
    const opposite = opposition.exec(text);
    const lateral = lateralOpposition.exec(text);
    if (opposite && lateral && lateral.index >= opposite[0].length) return [undefined, true];
    if (opposite) {
      text = text.slice(opposite[0].length);
      if (lightReference.test(text)) return [16, true];
    } else if (lateral) {
      const direction = lateral[1] === 'izquierda' ? 'derecha' : 'izquierda';
      text = (text.slice(0, lateral.index) + ' a la ' + direction).trimStart();
    }
    const code = commands.find(([, , pattern]) => new RegExp('^(?:' + expand(pattern, parts) + ')$').test(text))?.[0];
    return [opposite ? syntax.opposites[code] : code, Boolean(opposite || lateral)];
  }

  const [code] = simpleCode(clause);
  const arms = clause.split(' y ');
  if (arms.length !== 2) return code;
  const [first, firstOpposite] = simpleCode(arms[0]);
  const [second, secondOpposite] = simpleCode(arms[1]);
  const [longitudinal, lateral] = [1, 2].includes(first) ? [first, second] : [second, first];
  if ((firstOpposite || secondOpposite) && [1, 2].includes(longitudinal) && [4, 8].includes(lateral)) {
    const composed = longitudinal + lateral;
    return code === undefined || code === composed ? composed : undefined;
  }
  return code;
}

export function textProposal(text, { parts, commands, syntax }, mode = 'academico') {
  const invalid = { valido: false, transcripcion: text, codigo: null, duracion_ms: 0 };
  let clause = normalize(text, syntax.courtesy).replace(new RegExp(syntax.directive), '');
  let duration;
  const timePattern = syntax.time.replace('{number}', expand(syntax.word_amount, syntax.word_parts))
    .replaceAll('{digit}', syntax.digit);
  const time = new RegExp(timePattern).exec(clause);
  if (time) {
    const [, directive, digits, decimal, word, spokenFraction, unit, half] = time;
    const fraction = spokenFraction ? spokenFraction.split(' ').map(digit => syntax.numbers[digit]).join('') : decimal;
    clause = directive;
    const amount = digits ? Number(digits) : wordValue(word, syntax.numbers);
    if (unit.startsWith('m')) {
      if (half || fraction || !Number.isInteger(amount)) return invalid;
      duration = amount;
    } else {
      if ((half || fraction) && ((half && fraction) || !Number.isInteger(amount))) return invalid;
      duration = amount * 1000 + Number((fraction ?? '').padEnd(3, '0')) + (half ? 500 : 0);
    }
  }
  clause = clause.replace(new RegExp('(?<!\\S)' + syntax.intensity + '(?!\\S)', 'g'), ' ').trim().replace(/\s+/g, ' ');
  const code = composedCode(clause, parts, commands, syntax);
  if (code === undefined || (duration !== undefined && !isDirection(code))) return invalid;
  duration ??= isDirection(code) && mode === 'extendido' ? 5000 : isPulse(code) ? 500 : 0;
  if (!allowedDuration(code, duration, mode)) return invalid;
  return { valido: true, transcripcion: text, codigo: code, duracion_ms: duration };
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

export async function interpret(blob, provider, token, signal, mode = 'academico', onDiagnostic = () => {}) {
  if (!localGroq && !token) throw new Error('Inicia sesión como comprador para usar un proveedor real.');
  if (blob.size <= 0 || blob.size > MAX_AUDIO_BYTES) throw new Error('Tamaño de audio fuera de rango.');
  const data = new FormData();
  const extension = { 'audio/webm': 'webm', 'audio/ogg': 'ogg', 'audio/mp4': 'm4a' };
  data.append('audio', blob, 'voz.' + (extension[blob.type.split(';')[0]] ?? 'wav'));
  data.append('proveedor', provider);
  if (mode === 'extendido') data.append('modo', mode);
  try {
    const response = await fetch(base + '/interpret', {
      method: 'POST', body: data, headers: localGroq ? {} : { Authorization: 'Bearer ' + token },
      signal: AbortSignal.any([signal, AbortSignal.timeout(46000)]),
      credentials: 'omit', redirect: 'error', cache: 'no-store',
    });
    let value;
    try { value = await response.json(); } catch (error) {
      if (error.name === 'TimeoutError' || error.name === 'AbortError') throw error;
      throw new Error('Respuesta de voz sin JSON válido.');
    }
    if (!response.ok) {
      const detail = typeof value?.detail === 'string' && value.detail.length <= 180 ? value.detail : 'Falló la interpretación.';
      throw Object.assign(new Error('HTTP ' + response.status + ' · ' + detail), { status: response.status });
    }
    const proposal = checkedProposal(value, mode);
    if (!proposal.valido) onDiagnostic(response.headers.get("X-Voice-Diagnostic"));
    return proposal;
  } catch (error) {
    if (error.name === 'TimeoutError') throw new Error('La interpretación agotó el tiempo de espera.');
    if (error instanceof TypeError) throw new Error('Servicio de voz no disponible.');
    throw error;
  }
}
