export class Correlation {
  constructor(command, vehicle, windowMs = 5000) {
    Object.assign(this, { command, vehicle, windowMs });
    this.events = new Map();
    this.overflow = false;
  }
  accept(response, now) { this.response = response; this.until = now + this.windowMs; return this.result(); }
  observe(event, now) {
    if (event.tipo_evento !== 'movimiento' || !event.timestamp || !event.id_evento ||
        event.id_vehiculo !== this.vehicle || event.id_comando !== this.command.id ||
        event.codigo !== this.command.code || (this.until !== undefined && now > this.until)) return this.result();
    if (this.events.has(event.id_evento)) return this.result();
    if (this.events.size >= 32) this.overflow = true;
    else this.events.set(event.id_evento, event);
    return this.result();
  }
  result() {
    if (!this.response) return { status: 'pending' };
    const r = this.response;
    const matches = [...this.events.values()].filter(e => e.timestamp === r.fecha_actualizacion &&
      e.comando === r.comando && e.conectado === r.conectado && e.origen === r.origen);
    if (this.overflow || matches.length > 1) return { status: 'ambiguous' };
    return matches.length === 1 ? { status: 'compatible', event: matches[0] } : { status: 'pending' };
  }
}
