import { COMMANDS, DEMO } from './config.js';

// Doble en memoria para loopback. Nunca abre sockets ni realiza solicitudes de red.
export function createLabFixture() {
  const vehicle = 1;
  const rows = Object.values(COMMANDS).filter(command => command.code !== DEMO).map(command => ({
    id_comando: 1000 + command.code, id_vehiculo: vehicle, nombre: command.name,
    codigo: command.code, descripcion: null, activo: true,
  }));
  const unit = { id_vehiculo: vehicle, nombre: 'RC-IOT-001', modelo: 'Mini RC Forklift HJ2025-1D',
    descripcion: null, microcontrolador: null, fecha_registro: null, activo: true };
  const dispatch = { estado: 'inhibido', demo_original: false, demo_original_pendiente: false,
    revision_comandos: rows.map(row => row.id_comando).join(',') };
  const observers = new Set();
  const tickets = new Set();
  const opaque = () => crypto.randomUUID().replaceAll('-', '') + crypto.randomUUID().slice(0, 8) + 'lab';
  const time = () => new Date().toISOString();
  const json = (value, status = 200) => Response.json(value, { status });
  let token;

  class LabSocket extends EventTarget {
    constructor(url, [protocol, ticket]) {
      super();
      this.readyState = 0;
      this.protocol = protocol;
      const valid = url.endsWith('/plataforma/ws/vehiculos/1') && protocol === 'iot43' && tickets.delete(ticket);
      setTimeout(() => {
        if (this.readyState !== 0) return;
        if (!valid) { this.dispatchEvent(new Event('error')); return; }
        this.readyState = 1;
        observers.add(this);
        this.dispatchEvent(new Event('open'));
        this.receive({ tipo_evento: 'estado_actual', id_vehiculo: vehicle, comando: null, codigo: null,
          timestamp: time(), estado: { id_vehiculo: vehicle, vehiculo: unit.nombre, id_comando: null,
            comando: null, codigo: null, conectado: false, fecha_actualizacion: null } });
      }, 0);
    }

    receive(data) {
      this.dispatchEvent(new MessageEvent('message', { data: JSON.stringify(data) }));
    }

    close() {
      this.readyState = 3;
      observers.delete(this);
      this.dispatchEvent(new Event('close'));
    }
  }

  async function fetchImpl(url, { method, headers, body, signal }) {
    signal.throwIfAborted();
    const path = url.pathname;
    if (method === 'GET' && path === '/') return json({ status: 'ok', service: 'Laboratorio', environment: 'development' });
    if (method === 'GET' && path === '/health/database') return json({ status: 'ok', database: 'available' });
    if (path === '/plataforma/sesion' && method === 'POST') {
      const { email, password } = JSON.parse(body);
      if (email !== 'comprador@example.test' || !password) return json({ detail: 'Rechazado' }, 401);
      token = opaque();
      return json({ token, id: 1, rol: 'usuario', nombre: 'Comprador de laboratorio', vehiculo: null,
        vence: new Date(Date.now() + 30 * 60000).toISOString() });
    }
    if (!token || headers.Authorization !== 'Bearer ' + token) return json({ detail: 'Sin sesión' }, 401);
    if (path === '/plataforma/sesion' && method === 'DELETE') {
      token = undefined;
      tickets.clear();
      for (const socket of observers) socket.close();
      return new Response(null, { status: 204 });
    }
    if (path === '/plataforma/vehiculos' && method === 'GET') {
      return json([{ id_vehiculo: vehicle, nombre: unit.nombre }]);
    }
    const unitPath = '/plataforma/vehiculos/1';
    if (method === 'GET' && path === unitPath) return json(unit);
    if (method === 'GET' && path === unitPath + '/comandos') return json(rows);
    if (method === 'GET' && path === unitPath + '/despacho') return json(dispatch);
    if (method === 'POST' && path === unitPath + '/ticket') {
      const ticket = opaque();
      tickets.add(ticket);
      return json({ ticket }, 201);
    }
    if (method === 'POST' && path === unitPath + '/movimientos') {
      const payload = JSON.parse(body);
      const row = rows.find(command => command.id_comando === payload.id_comando);
      if (!row || Object.keys(payload).length !== 1) return json({ detail: 'Comando inválido' }, 422);
      const fields = { id_vehiculo: vehicle, id_comando: row.id_comando, comando: row.nombre,
        codigo: row.codigo, conectado: false, origen: 'API' };
      const timestamp = time();
      for (const socket of observers) socket.receive({ ...fields, timestamp, tipo_evento: 'movimiento',
        id_evento: crypto.randomUUID().replaceAll('-', '') });
      return json({ ...fields, fecha_actualizacion: timestamp, resultado: 'ok' });
    }
    return json({ detail: 'Ruta desconocida' }, 404);
  }
  return { fetchImpl, WebSocketImpl: LabSocket };
}
