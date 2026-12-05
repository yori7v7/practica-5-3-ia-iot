import { ApiClient, ApiError, safeDispatch } from './api-client.js';
import { WsClient } from './ws-client.js';
import { COMMANDS, DEMO, STOP } from './config.js';
import { TEST_VEHICLE, TRANSPORT } from './remote-config.js';

export function apiDetail(error) {
  if (!(error instanceof ApiError)) return 'No se pudo completar la operación.';
  return error.status === null ? error.message : 'HTTP ' + error.status + ' · ' + error.message;
}

// Adaptado de LabSession de la actividad 5.1. El mando sensorial conserva su propio armado.
export class LabSession {
  constructor({ enabled, fetchImpl, WebSocketImpl, onChange, onFault, onEvent,
    online = () => navigator.onLine, now = Date.now, timeout, socketOptions }) {
    Object.assign(this, { enabled, WebSocketImpl, onChange, onFault, onEvent, online, now, socketOptions });
    this.apiClient = new ApiClient({ fetchImpl, timeout, onUnauthorized: token => {
      if (token === this.session?.token) this.clear('Sesión revocada o caducada.');
    } });
    this.api = enabled ? 'Sin verificar' : 'Bloqueada';
    this.database = 'Sin verificar';
    this.ws = 'Sin conexión';
    this.feedback = '';
  }

  resolve(code) {
    const entry = this.catalog?.get(code);
    if (code === DEMO || !entry || COMMANDS[code]?.name !== entry.name) return null;
    return COMMANDS[code].requires.every(dependency =>
      this.catalog.get(dependency)?.name === COMMANDS[dependency].name) ? entry : null;
  }

  stopBlocker({ safetyStop = false } = {}) {
    const now = this.now();
    if (!this.enabled) return 'La conexión con AWS está desactivada en esta revisión.';
    if (!this.online()) return 'El navegador está sin conexión.';
    if (this.session?.rol !== 'usuario' || !(Date.parse(this.session.vence) > now)) return 'Inicia una sesión de comprador vigente.';
    if (this.api !== 'Disponible') return 'Comprueba los servicios para verificar la API REST.';
    if (!this.hardwareOff && !safetyStop) return 'Confirma que el dispositivo y el hardware están desconectados.';
    if (this.unit?.id_vehiculo !== TEST_VEHICLE || !this.unit.activo) return 'La unidad 1 no está autorizada o activa.';
    if (!this.dispatch) return 'Comprueba los servicios para consultar el despacho.';
    if (!safeDispatch(this.dispatch, now, now)) return 'El despacho no está inhibido o sin dispositivo, o hay una DEMO autorizada o pendiente.';
    if (!this.catalogReady || !this.resolve(STOP)) return 'Verifica la revisión del catálogo y la disponibilidad de DETENER.';
    if (!safeDispatch(this.dispatch, this.checkedAt, now)) return 'El diagnóstico de despacho caducó. Pulsa Comprobar servicios.';
    return '';
  }

  remoteBlocker(stopBlocker = this.stopBlocker()) {
    if (this.busy || this.closing) return 'Hay una operación de sesión en curso.';
    if (stopBlocker) return stopBlocker;
    if (this.ws !== 'Disponible') return 'El canal WSS de la unidad 1 no está conectado.';
    if (this.demoActive) return 'WSS informó una DEMO en curso.';
    if (!this.observedDisconnected) return 'WSS aún no acredita un estado desconectado para la unidad 1.';
    return '';
  }

  gates() {
    const blocker = this.stopBlocker();
    return { stop: !blocker, operate: !this.remoteBlocker(blocker) };
  }

  async health() {
    if (this.checkingHealth) return;
    this.checkingHealth = true;
    try {
      await this.apiClient.health();
      if (!this.online()) return;
      this.api = 'Disponible';
      try {
        await this.apiClient.database();
        if (this.online()) this.database = 'Disponible';
      } catch (error) {
        this.database = error.status === 503 ? 'No disponible' : 'Sin verificar';
        this.feedback = apiDetail(error);
      }
      if (this.session) await this.refreshDispatch();
    } catch (error) {
      this.api = 'No disponible';
      this.database = 'Sin verificar';
      this.feedback = apiDetail(error);
      this.onFault('API no disponible.');
    } finally {
      this.checkingHealth = false;
      this.onChange();
    }
  }

  async login(email, password) {
    if (!this.enabled || this.busy || this.session) return;
    this.busy = true;
    this.feedback = 'Consultando la sesión del comprador…';
    this.onChange();
    let session;
    try {
      session = await this.apiClient.login(email, password);
      if (session.rol !== 'usuario') throw new ApiError('access', 'Se requiere una cuenta de comprador.');
      const units = await this.apiClient.vehicles(session.token);
      if (!units.some(unit => unit.id_vehiculo === TEST_VEHICLE)) {
        throw new ApiError('access', 'La cuenta carece de acceso a la unidad 1.');
      }
      this.unit = await this.apiClient.vehicle(session.token, TEST_VEHICLE);
      if (!this.unit.activo) throw new ApiError('access', 'La unidad 1 está inactiva.');
      this.session = session;
      this.feedback = 'Sesión de comprador activa.';
      await this.refreshDispatch();
      if (this.session !== session) return;
      this.socket = new WsClient({
        ...this.socketOptions, vehicle: TEST_VEHICLE, WebSocketImpl: this.WebSocketImpl,
        ticket: () => this.apiClient.ticket(session.token, TEST_VEHICLE),
        onState: state => {
          if (this.session !== session) return;
          const wasAvailable = this.ws === 'Disponible';
          this.ws = state;
          if (state !== 'Disponible') {
            this.observedDisconnected = false;
            if (wasAvailable) this.onFault('Canal WSS desconectado.');
          }
          this.onChange();
        },
        onEvent: event => {
          if (this.session !== session) return;
          if (event.tipo_evento.startsWith('demo_')) {
            this.demoActive = ['demo_inicio', 'demo_movimiento'].includes(event.tipo_evento);
            if (this.demoActive) this.onFault('WSS informó una DEMO en curso.');
            this.onChange();
            return;
          }
          if (event.tipo_evento === 'estado_actual') this.observedDisconnected = event.estado?.conectado === false;
          if (event.conectado === true || event.estado?.conectado === true) {
            this.observedDisconnected = false;
            this.onFault('El canal informó un dispositivo conectado.');
          } else if (event.tipo_evento === 'estado_actual' && !this.observedDisconnected) {
            this.onFault('La instantánea WSS carece de un estado desconectado verificable.');
          }
          this.onEvent(event);
          this.onChange();
        },
        onInvalid: () => {
          this.observedDisconnected = false;
          this.onFault('Se descartó una trama WSS inválida.');
          this.onChange();
        },
      });
      this.socket.start();
    } catch (error) {
      this.clear(apiDetail(error));
      if (session) await this.apiClient.logout(session.token).catch(() => {});
    } finally {
      this.busy = false;
      this.onChange();
    }
  }

  refreshDispatch() {
    if (!this.session || !this.online()) return Promise.resolve(false);
    if (this.refreshing) return this.refreshing;
    const session = this.session;
    this.refreshing = this.readDispatch(session).finally(() => {
      this.refreshing = null;
      this.onChange();
    });
    return this.refreshing;
  }

  async readDispatch(session) {
    try {
      const status = await this.apiClient.dispatch(session.token, TEST_VEHICLE);
      if (this.session !== session) return false;
      const changed = this.dispatch && this.dispatch.revision_comandos !== status.revision_comandos;
      this.dispatch = status;
      this.checkedAt = this.now();
      if (!safeDispatch(status, this.checkedAt, this.now()) || changed) {
        this.catalogReady = false;
        this.onFault(changed ? 'Cambió la revisión del catálogo.' : 'Despacho fuera del escenario seguro.');
      }
      if (!this.catalogReady) {
        const catalog = await this.apiClient.commands(session.token, TEST_VEHICLE);
        if (this.session !== session) return false;
        this.catalog = catalog;
        this.catalogReady = [...catalog.values()].map(command => command.id).join(',') === status.revision_comandos &&
          Boolean(this.resolve(STOP));
        if (!this.catalogReady) this.onFault('Catálogo incoherente o DETENER ausente.');
      }
      return this.catalogReady && safeDispatch(status, this.checkedAt, this.now());
    } catch (error) {
      if (this.session === session) {
        this.checkedAt = null;
        this.catalogReady = false;
        this.feedback = apiDetail(error);
        this.onFault('Diagnóstico de despacho no disponible.');
      }
      return false;
    }
  }

  clear(reason) {
    this.session = this.unit = this.catalog = this.dispatch = null;
    this.catalogReady = this.observedDisconnected = this.demoActive = false;
    this.hardwareOff = false;
    this.checkedAt = null;
    this.feedback = reason;
    this.socket?.stop();
    this.socket = null;
    this.ws = 'Sin conexión';
    this.onFault(reason);
    this.onChange();
  }

  async logout(before) {
    const session = this.session;
    if (!session || this.closing) return;
    this.closing = true;
    this.onChange();
    let message = 'Sesión revocada · HTTP 204.';
    try {
      await before();
      if (this.session === session) await this.apiClient.logout(session.token);
    } catch (error) {
      message = 'Sesión local cerrada. Revocación sin confirmar. ' + apiDetail(error);
    } finally {
      if (this.session === session) this.clear(message);
      this.closing = false;
      this.onChange();
    }
  }

  check(remote) {
    if (!this.session) return;
    const now = this.now();
    if (Date.parse(this.session.vence) <= now) this.clear('Sesión caducada.');
    else if (remote && !this.gates().operate) this.onFault('Condiciones remotas fuera de vigencia.');
    else if ((remote || this.hardwareOff) && this.online() && this.catalogReady && Number.isFinite(this.checkedAt) &&
      now - this.checkedAt >= TRANSPORT.dispatchFreshMs / 2) void this.refreshDispatch();
  }

  offline() {
    if (!this.enabled) return;
    this.api = 'No disponible';
    this.database = 'Sin verificar';
    this.onFault('Red desconectada.');
    this.onChange();
  }
}
