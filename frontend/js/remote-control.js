import { ApiError } from './api-client.js';
import { apiDetail } from './lab-session.js';
import { eligibleForRemote } from './security.js';
import { allowedDuration, isPulse } from './command-controller.js';
import { COMMANDS, STOP } from './config.js';
import { Correlation } from './correlation.js';
import { TEST_VEHICLE, TRANSPORT } from './remote-config.js';

// Adaptado del flujo serializado y la parada prioritaria de la práctica 5.2.
export class RemoteControl {
  constructor({ lab, onChange, onDisarm, onNotice = () => {}, now = Date.now }) {
    Object.assign(this, { lab, onChange, onDisarm, onNotice, now });
    this.remote = this.risk = this.stopPending = false;
    this.generation = 0;
    this.http = 'Sin solicitud';
    this.event = 'Sin eventos';
    this.match = 'Sin correlación';
    this.latency = 'Sin medición';
    this.observations = new Set();
  }

  get busy() { return Boolean(this.flight || this.pulse || this.stopPending); }

  get needsStop() { return Boolean(this.failedStopSession && this.failedStopSession === this.lab.session); }

  enable() {
    if (this.busy || this.needsStop || !this.lab.gates().operate) return false;
    this.remote = true;
    this.onChange();
    return true;
  }

  exit(reason, { manual = false } = {}) {
    const wasRemote = this.remote;
    this.remote = false;
    this.stop(reason, manual && (wasRemote || this.needsStop));
    if (wasRemote) this.onDisarm(reason);
    this.onChange();
  }

  send(code, duration, source, mode = 'academico') {
    if (!this.remote || this.busy || !allowedDuration(code, duration, mode) || !eligibleForRemote(code, source, this.lab)) return false;
    this.start(code, duration);
    return true;
  }

  stop(reason, explicit = false) {
    clearTimeout(this.pulse);
    this.pulse = null;
    this.pulseEndsAt = null;
    if (this.stopPending || this.flight?.code === STOP || (!explicit && !this.risk && !this.flight)) return;
    this.generation++;
    this.stopPending = explicit || this.risk;
    if (this.stopPending) this.onNotice('DETENER pendiente · ' + reason);
    this.flushStop();
  }

  flushStop() {
    if (this.flight || !this.stopPending) return;
    this.stopPending = false;
    this.start(STOP, 0);
  }

  start(code, duration) {
    const flight = { code, generation: ++this.generation, session: this.lab.session };
    this.flight = flight;
    this.http = 'Verificando despacho · ' + COMMANDS[code].name;
    this.latency = 'Pendiente';
    this.onChange();
    this.completing = this.complete(flight, duration);
  }

  async complete({ code, generation, session }, duration) {
    const name = COMMANDS[code].name;
    const current = () => generation === this.generation && session === this.lab.session;
    try {
      const verified = await this.lab.refreshDispatch();
      if (generation !== this.generation) return;
      const gates = this.lab.gates();
      const command = this.lab.resolve(code);
      const stopAllowed = !this.lab.stopBlocker({ safetyStop: this.risk });
      if (!current() || !verified || !command || (code === STOP ? !stopAllowed : !gates.operate || !this.remote)) {
        throw new ApiError('access', 'Despacho, catálogo o canal sin autorización vigente.');
      }
      this.http = `POST pendiente · ${name} · ID ${command.id}`;
      const observation = { correlation: new Correlation(command, TEST_VEHICLE, TRANSPORT.correlationMs), name,
        start: this.now(), samples: new Map() };
      this.observations.add(observation);
      this.latest = observation;
      this.match = 'Esperando HTTP y WSS';
      observation.timeout = setTimeout(() => {
        this.report(observation, true);
        this.observations.delete(observation);
      }, TRANSPORT.requestMs + TRANSPORT.correlationMs);
      if (code !== STOP) {
        this.risk = true;
        if (isPulse(code)) {
          this.pulseEndsAt = performance.now() + duration;
          this.pulse = setTimeout(() => {
            this.pulse = null;
            this.pulseEndsAt = null;
            // Normal fin de pulso. Si REST sigue pendiente, serializar STOP sin reenviar.
            this.stopPending = true;
            this.flushStop();
            this.onChange();
          }, duration);
        }
      }
      this.onChange();
      const response = await this.lab.apiClient.sendCommand(session.token, TEST_VEHICLE, command);
      const acceptedAt = this.now();
      if (!current()) {
        clearTimeout(observation.timeout);
        this.observations.delete(observation);
        this.onNotice('Respuesta REST tardía · HTTP 200 · ' + name + ' · propuesta invalidada');
        return;
      }
      if (code === STOP || !isPulse(code)) this.risk = false;
      if (code === STOP) this.failedStopSession = null;
      const message = `HTTP 200 · ${name} aceptado · ${acceptedAt - observation.start} ms`;
      observation.correlation.accept(response, acceptedAt);
      this.onNotice(message);
      this.http = message;
      this.latency = `REST ${acceptedAt - observation.start} ms`;
      this.report(observation);
    } catch (error) {
      if (generation !== this.generation) return;
      this.http = (code === STOP ? 'DETENER sin confirmación · ' : '') + apiDetail(error);
      this.onNotice(this.http);
      if (code === STOP) {
        this.risk = false;
        this.failedStopSession = session;
        this.lab.checkedAt = null;
      }
      this.exit(this.http);
    } finally {
      this.flight = null;
      this.flushStop();
      this.onChange();
    }
  }

  observe(event) {
    this.event = event.tipo_evento === 'movimiento'
      ? `${event.comando} · ${event.id_evento}` : 'Instantánea · ' + (event.comando ?? 'sin comando');
    const now = this.now();
    for (const observation of this.observations) {
      observation.correlation.observe(event, now);
      if (observation.correlation.events.has(event.id_evento) && !observation.samples.has(event.id_evento)) {
        observation.samples.set(event.id_evento, now - observation.start);
      }
      this.report(observation);
    }
    this.onChange();
  }

  report(observation, expired = false) {
    const { status, event } = observation.correlation.result();
    const match = status === 'compatible' ? `Evento compatible · ${event.id_evento}`
      : status === 'ambiguous' ? 'Coincidencia ambigua'
        : expired ? 'Evento sin verificar' : 'Esperando evidencia WSS';
    if (observation.match !== match && (status !== 'pending' || expired)) {
      this.onNotice(observation.name + ' · ' + match);
    }
    observation.match = match;
    if (this.latest === observation) {
      this.match = match;
      if (status === 'compatible') this.latency = this.latency.split(' / ')[0] +
        ` / WSS ${observation.samples.get(event.id_evento)} ms`;
      else this.latency = this.latency.split(' / ')[0];
    }
    this.onChange();
  }

  async settled() {
    while (this.flight) await this.completing;
  }
}
