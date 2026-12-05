import { COMMANDS, DEMO } from './config.js';
import { API_BASE, TRANSPORT } from './remote-config.js';

export const validId = value => Number.isInteger(value) && value > 0 && value <= 2147483647;
export const validCode = value => Number.isInteger(value) && value >= -2147483648 && value <= 2147483647;
export const validName = value => typeof value === 'string' && value.trim().length > 0 && value.length <= 80;
export const validDate = value => value === null ||
  (typeof value === 'string' && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}/.test(value) && Number.isFinite(Date.parse(value)));
const opaque = value => typeof value === 'string' && /^[A-Za-z0-9_-]{43}$/.test(value);

export class ApiError extends Error {
  constructor(kind, message, status = null) {
    super(message);
    this.name = 'ApiError';
    this.kind = kind;
    this.status = status;
  }
}

export function catalogFor(rows, vehicle) {
  if (!Array.isArray(rows) || !validId(vehicle)) throw new ApiError('format', 'Catálogo inválido.');
  const byCode = new Map();
  const ids = new Set();
  for (const row of rows) {
    if (!validId(row?.id_comando) || ids.has(row.id_comando) || row.id_vehiculo !== vehicle ||
        !validName(row.nombre) || !validCode(row.codigo) || typeof row.activo !== 'boolean' ||
        (row.descripcion !== null && typeof row.descripcion !== 'string')) {
      throw new ApiError('format', 'El catálogo contiene una fila inválida.');
    }
    ids.add(row.id_comando);
    if (!row.activo) continue;
    if (byCode.has(row.codigo)) throw new ApiError('format', 'Hay códigos activos ambiguos.');
    byCode.set(row.codigo, Object.freeze({ id: row.id_comando, code: row.codigo, name: row.nombre }));
  }
  return byCode;
}

export function safeDispatch(status, checkedAt, now, freshness = TRANSPORT.dispatchFreshMs) {
  return ['sin_dispositivo', 'inhibido'].includes(status?.estado) &&
    status.demo_original === false && status.demo_original_pendiente === false &&
    Number.isFinite(checkedAt) && now >= checkedAt && now - checkedAt <= freshness;
}

const statusMessages = {
  401: 'Sesión inválida o credenciales incorrectas.', 403: 'Acceso denegado.',
  404: 'Unidad o comando fuera del alcance autorizado.', 409: 'Conflicto con el estado actual.',
  422: 'La API rechazó los datos.', 429: 'Demasiadas solicitudes.',
  503: 'El servicio no pudo completar la operación.',
};

export class ApiClient {
  constructor({ base = API_BASE, fetchImpl = globalThis.fetch.bind(globalThis), timeout,
    healthTimeout = timeout ?? TRANSPORT.healthRequestMs, authTimeout = timeout ?? TRANSPORT.authRequestMs,
    onUnauthorized = () => {} } = {}) {
    this.base = new URL(base);
    if (this.base.protocol !== 'https:' || this.base.username || this.base.password) throw new TypeError('Se requiere HTTPS.');
    this.fetch = fetchImpl;
    this.timeout = timeout ?? TRANSPORT.requestMs;
    this.healthTimeout = healthTimeout;
    this.authTimeout = authTimeout;
    this.onUnauthorized = onUnauthorized;
  }

  async request(path, { method = 'GET', token, body, status = 200, timeout = this.timeout, validate = () => true } = {}) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeout);
    const headers = { Accept: 'application/json' };
    if (token) headers.Authorization = 'Bearer ' + token;
    if (body !== undefined) headers['Content-Type'] = 'application/json';
    try {
      const response = await this.fetch(new URL(path, this.base), {
        method, headers, body: body === undefined ? undefined : JSON.stringify(body),
        signal: controller.signal, cache: 'no-store', referrerPolicy: 'no-referrer',
        credentials: 'omit', redirect: 'error',
      });
      if (response.status === 401 && token) this.onUnauthorized(token);
      if (!response.ok) throw new ApiError('http', statusMessages[response.status] ??
        'La API devolvió un error.', response.status);
      if (response.status !== status) throw new ApiError('format', 'Código HTTP inesperado.', response.status);
      if (status === 204) return null;
      let data;
      try { data = await response.json(); }
      catch (error) {
        if (controller.signal.aborted) throw error;
        throw new ApiError('format', 'La respuesta no contiene JSON válido.', response.status);
      }
      if (!validate(data)) throw new ApiError('format', 'La respuesta no coincide con el contrato.', response.status);
      return data;
    } catch (error) {
      if (controller.signal.aborted) throw new ApiError('timeout', 'La solicitud agotó el tiempo de espera.');
      if (error instanceof ApiError) throw error;
      throw new ApiError('network', 'No se pudo contactar con la API.');
    } finally {
      clearTimeout(timer);
    }
  }

  login(email, password) {
    return this.request('/plataforma/sesion', { method: 'POST', body: { email, password }, timeout: this.authTimeout,
      validate: data => opaque(data?.token) && validId(data.id) && validName(data.nombre) &&
        ['usuario','administrador'].includes(data.rol) && data.vehiculo === null &&
        data.vence !== null && validDate(data.vence) && Date.parse(data.vence) > Date.now() });
  }

  logout(token) { return this.request('/plataforma/sesion', { method: 'DELETE', token, status: 204 }); }
  health() { return this.request('/', { timeout: this.healthTimeout,
    validate: d => d?.status === 'ok' && typeof d.service === 'string' &&
    ['development','production'].includes(d.environment) }); }
  database() { return this.request('/health/database', {
    timeout: this.healthTimeout,
    validate: d => d?.status === 'ok' && d.database === 'available',
  }); }

  vehicles(token) { return this.request('/plataforma/vehiculos', { token, timeout: this.authTimeout, validate: rows =>
    Array.isArray(rows) && rows.every(row => validId(row?.id_vehiculo) && validName(row.nombre)) &&
    new Set(rows.map(row => row.id_vehiculo)).size === rows.length }); }

  vehiclePath(vehicle) {
    if (!validId(vehicle)) throw new ApiError('input', 'Identificador de vehículo inválido.');
    return '/plataforma/vehiculos/' + vehicle;
  }

  vehicle(token, vehicle) { return this.request(this.vehiclePath(vehicle), { token, timeout: this.authTimeout, validate: d =>
    d?.id_vehiculo === vehicle && validName(d.nombre) && typeof d.activo === 'boolean' &&
    ['modelo','descripcion','microcontrolador'].every(key => d[key] === null || typeof d[key] === 'string') &&
    validDate(d.fecha_registro) }); }

  async commands(token, vehicle) { return catalogFor(await this.request(this.vehiclePath(vehicle) + '/comandos',
    { token, validate: Array.isArray }), vehicle); }

  dispatch(token, vehicle) { return this.request(this.vehiclePath(vehicle) + '/despacho', { token, validate: d =>
    ['inhibido', 'sin_dispositivo', 'disponible_sin_ack'].includes(d?.estado) &&
    typeof d.demo_original === 'boolean' && typeof d.demo_original_pendiente === 'boolean' &&
    typeof d.revision_comandos === 'string' && /^(?:[1-9]\d*(?:,[1-9]\d*)*)?$/.test(d.revision_comandos) }); }

  ticket(token, vehicle) { return this.request(this.vehiclePath(vehicle) + '/ticket', {
    method: 'POST', token, status: 201, validate: d => opaque(d?.ticket),
  }); }

  sendCommand(token, vehicle, command) {
    if (!validId(command?.id) || !Object.hasOwn(COMMANDS, command.code) || command.code === DEMO ||
        COMMANDS[command.code].name !== command.name) {
      throw new ApiError('input', 'Comando remoto no disponible en el laboratorio.');
    }
    return this.request(this.vehiclePath(vehicle) + '/movimientos', { method: 'POST', token,
      body: { id_comando: command.id }, validate: d => d?.resultado === 'ok' && d.id_vehiculo === vehicle &&
        d.id_comando === command.id && d.comando === command.name && d.codigo === command.code &&
        validDate(d.fecha_actualizacion) && d.conectado === false && d.origen === 'API' });
  }
}
