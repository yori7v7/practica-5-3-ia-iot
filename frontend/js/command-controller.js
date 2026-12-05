import { COMMANDS, DEMO } from './config.js';

export const isDirection = code => COMMANDS[code]?.kind === 'direction';
export const isPulse = code => isDirection(code) || code === 128;
export const allowedDuration = (code, duration, mode = 'academico') =>
  ['academico', 'extendido'].includes(mode) && Number.isInteger(duration) &&
  (isPulse(code) ? duration >= 500 && duration <= (mode === 'extendido' && isDirection(code) ? 10000 : 1000) : duration === 0);

export class CommandController {
  constructor({ change, now = Date.now, ttl = 30000 }) {
    Object.assign(this, { change, now, ttl });
    this.state = 'DESARMADO';
    this.generation = 0;
  }

  set(state, message = '') {
    this.state = state;
    this.change(state, message);
  }

  begin(state) {
    if (['GRABANDO', 'INTERPRETANDO', 'CONFIRMADO'].includes(this.state)) return null;
    this.proposal = null;
    const generation = ++this.generation;
    this.set(state);
    return generation;
  }

  current(generation) { return generation === this.generation; }

  offer(generation, data, source, remote, permitted) {
    if (!this.current(generation)) return false;
    if (!data.valido || (remote && (source !== 'voice' || data.codigo === DEMO || !permitted(data.codigo)))) {
      this.set('ERROR', data.valido ? 'Propuesta fuera del alcance remoto.' : 'No se reconoció una sola orden válida.');
      return false;
    }
    this.proposal = { data, source, remote, expires: this.now() + this.ttl };
    this.set('PROPUESTA');
    return true;
  }

  take(remote, permitted) {
    const proposal = this.proposal;
    if (this.state !== 'PROPUESTA' || !proposal || this.now() >= proposal.expires || remote !== proposal.remote ||
        (remote && (proposal.source !== 'voice' || !permitted(proposal.data.codigo)))) {
      this.reset('ERROR', 'La propuesta caducó o perdió autorización.');
      return null;
    }
    this.proposal = null;
    this.set('CONFIRMADO');
    return proposal.data;
  }

  reset(state = 'DESARMADO', message = '') {
    this.generation++;
    this.proposal = null;
    this.set(state, message);
  }
}
