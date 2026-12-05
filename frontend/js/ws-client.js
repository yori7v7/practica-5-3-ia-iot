import { API_BASE, TRANSPORT } from './remote-config.js';
import { validId, validName, validDate, validCode } from './api-client.js';

const limit = 16_384;
const demoEvents = new Set(['demo_inicio', 'demo_movimiento', 'demo_fin', 'demo_cancelada', 'demo_error']);
const nullableName = value => value === null || validName(value);
const nullableCode = value => value === null || validCode(value);

export function validEvent(data, vehicle) {
  if (data?.id_vehiculo !== vehicle || !validDate(data.timestamp)) return false;
  if (data.tipo_evento === 'estado_actual') {
    const state = data.estado;
    return nullableName(data.comando) && nullableCode(data.codigo) && (state === null ||
      (state?.id_vehiculo === vehicle && validName(state.vehiculo) && nullableName(state.comando) &&
        nullableCode(state.codigo) && (state.id_comando === null || validId(state.id_comando)) &&
        typeof state.conectado === 'boolean' && validDate(state.fecha_actualizacion)));
  }
  if (demoEvents.has(data.tipo_evento)) {
    return validId(data.id_demo) && typeof data.id_evento === 'string' && /^[a-f0-9]{32}$/.test(data.id_evento);
  }
  return data.tipo_evento === 'movimiento' && typeof data.id_evento === 'string' &&
    /^[a-f0-9]{32}$/.test(data.id_evento) && validId(data.id_comando) && validName(data.comando) &&
    validCode(data.codigo) && typeof data.conectado === 'boolean' && data.origen === 'API';
}

export function socketUrl(vehicle, base = API_BASE) {
  if (!validId(vehicle)) throw new TypeError('Identificador de WebSocket inválido.');
  const url = new URL('/plataforma/ws/vehiculos/' + vehicle, base);
  if (url.protocol !== 'https:' || url.username || url.password) throw new TypeError('Se requiere HTTPS/WSS.');
  url.protocol = 'wss:';
  return url.href;
}

export class WsClient {
  constructor({ vehicle, ticket, base = API_BASE, WebSocketImpl = globalThis.WebSocket,
    onState = () => {}, onEvent = () => {}, onInvalid = () => {}, maxAttempts = TRANSPORT.socketAttempts,
    retryBase = 700, handshakeMs = 5000, stableMs = 10000 }) {
    Object.assign(this, { vehicle, ticket, url: socketUrl(vehicle, base), WebSocketImpl, onState, onEvent,
      onInvalid, maxAttempts, retryBase, handshakeMs, stableMs });
    this.generation = 0;
    this.ids = new Set();
    this.running = false;
  }

  start() {
    if (this.running) return;
    this.running = true;
    this.attempts = 0;
    void this.connect(++this.generation);
  }

  stop() {
    this.running = false;
    this.generation++;
    clearTimeout(this.retry);
    this.release();
    this.ids.clear();
    this.onState('Desconectado');
  }

  release() {
    clearTimeout(this.handshake);
    clearTimeout(this.stable);
    this.listeners?.abort();
    if (this.socket?.readyState < 2) this.socket.close();
    this.socket = null;
  }

  async connect(generation) {
    this.onState(this.attempts ? 'Reconectando' : 'Conectando');
    try {
      const { ticket } = await this.ticket();
      if (generation !== this.generation || !this.running) return;
      const socket = new this.WebSocketImpl(this.url, ['iot43', ticket]);
      this.socket = socket;
      this.listeners = new AbortController();
      const listeners = { signal: this.listeners.signal };
      const fail = () => this.failed(generation);
      this.handshake = setTimeout(fail, this.handshakeMs);
      socket.addEventListener('open', () => {
        if (socket.protocol !== 'iot43') { fail(); return; }
        clearTimeout(this.handshake);
        this.onState('Disponible');
        this.stable = setTimeout(() => { this.attempts = 0; }, this.stableMs);
      }, listeners);
      socket.addEventListener('message', event => this.receive(event.data), listeners);
      socket.addEventListener('error', fail, listeners);
      socket.addEventListener('close', fail, listeners);
    } catch (error) {
      if (error.status === 401 && generation === this.generation) { this.stop(); return; }
      this.failed(generation);
    }
  }

  failed(generation) {
    if (!this.running || generation !== this.generation) return;
    const next = ++this.generation;
    this.release();
    this.onState('Desconectado');
    if (this.attempts >= this.maxAttempts) {
      this.running = false;
      this.onState('Error');
      return;
    }
    const delay = Math.min(10000, this.retryBase * 2 ** this.attempts++);
    this.retry = setTimeout(() => { if (this.running && next === this.generation) void this.connect(next); }, delay);
  }

  receive(value) {
    let event;
    if (typeof value === 'string' && value.length <= limit) {
      try { event = JSON.parse(value); } catch { /* Descartar tramas inválidas. */ }
    }
    if (!validEvent(event, this.vehicle)) {
      this.onInvalid();
      return;
    }
    if (event.id_evento) {
      if (this.ids.has(event.id_evento)) return;
      this.ids.add(event.id_evento);
      if (this.ids.size > 256) this.ids.delete(this.ids.values().next().value);
    }
    this.onEvent(event);
  }
}
