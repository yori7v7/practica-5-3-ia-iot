import { COMMANDS } from './config.js';

export const byId = id => document.getElementById(id);
export const set = (id, value) => {
  const node = byId(id);
  if (node.textContent !== value) node.textContent = value;
};
export const disable = (id, value) => { byId(id).disabled = Boolean(value); };

export function renderProposal(proposal, source = '') {
  set('transcript', proposal?.transcripcion || 'Sin transcripción');
  const lights = proposal?.valido && proposal.codigo === 16;
  set('intent', lights ? 'LUCES · Alternar faros' : proposal?.valido ? COMMANDS[proposal.codigo].name
    : proposal ? 'Sin orden válida' : '—');
  set('confirm', lights ? 'Confirmar alternancia de faros' : 'Confirmar propuesta');
  set('code', proposal?.codigo ?? '—');
  set('duration', proposal ? `${proposal.duracion_ms} ms` : '—');
  set('json', proposal ? JSON.stringify(proposal, null, 2) : 'Sin propuesta');
  byId('json').setAttribute('aria-label', source ? 'JSON · ' + source : 'JSON de la propuesta');
}

export function log(message) {
  const list = byId('console');
  const row = document.createElement('li');
  row.textContent = new Intl.DateTimeFormat('es-MX', { timeStyle: 'medium', hour12: false }).format(new Date()) + ' · ' + message;
  list.append(row);
  if (list.childElementCount > 60) list.firstElementChild.remove();
  list.scrollTop = list.scrollHeight;
}

export function waveform(samples, elapsed) {
  const canvas = byId('waveform');
  const ratio = Math.min(2, devicePixelRatio || 1);
  const width = Math.round(canvas.clientWidth * ratio);
  const height = Math.round(canvas.clientHeight * ratio);
  if (canvas.width !== width || canvas.height !== height) {
    canvas.width = width;
    canvas.height = height;
  }
  const ctx = canvas.getContext('2d');
  ctx.clearRect(0, 0, width, height);
  ctx.beginPath();
  ctx.strokeStyle = samples ? '#ff9eb0' : '#a55c73';
  ctx.lineWidth = 1.5 * ratio;
  const total = samples?.length ?? 2;
  for (let i = 0; i < total; i++) {
    const x = i * width / (total - 1);
    const y = height * (.46 - (samples?.[i] ?? 0) * .42);
    if (!i) ctx.moveTo(x, y);
    else ctx.lineTo(x, y);
  }
  ctx.stroke();
  if (elapsed !== undefined) set('elapsed', (Math.min(8000, elapsed) / 1000).toFixed(1) + ' s');
}
