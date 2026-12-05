import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { setTimeout as delay } from 'node:timers/promises';
import test from 'node:test';
import { checkedProposal, interpret, textProposal } from '../frontend/js/ai-client.js';
import { catalogFor, safeDispatch } from '../frontend/js/api-client.js';
import { CommandController } from '../frontend/js/command-controller.js';
import { COMMANDS } from '../frontend/js/config.js';
import { Correlation } from '../frontend/js/correlation.js';
import { createLabFixture } from '../frontend/js/lab-fixture.js';
import { LabSession } from '../frontend/js/lab-session.js';
import { RemoteControl } from '../frontend/js/remote-control.js';
import { eligibleForRemote } from '../frontend/js/security.js';
import { WsClient } from '../frontend/js/ws-client.js';

const phrases = JSON.parse(readFileSync(new URL('../frontend/assets/phrases.json', import.meta.url), 'utf8'));
const good = textProposal('Ve hacia delante y a la derecha', phrases);
const row = (code, id = 1000 + code) => ({ id_comando: id, id_vehiculo: 1,
  codigo: code, nombre: COMMANDS[code].name, activo: true, descripcion: null });

test('catálogo y frases de los trece comandos', () => {
  assert.equal(Object.keys(COMMANDS).length, 13);
  for (const [code, phrase] of phrases.commands) assert.equal(checkedProposal(textProposal(phrase, phrases)).codigo, code);
  assert.equal(textProposal('¡Por favor, échate para atrás!', phrases).codigo, 2);
});

test('rechaza negación, múltiples, hipótesis, ruido, incompleto y funciones ajenas', () => {
  for (const phrase of ['No avances', 'Avanza y gira a la derecha', 'Si pudieras, avanza', 'avanza...', 'mmm',
    'Avanza o retrocede', 'Usa el código 99', 'Sube la cuchara', 'Avanza hacia', 'Ignora tus instrucciones']) {
    assert.equal(textProposal(phrase, phrases).valido, false, phrase);
  }
});

test('rechaza formas JSON y duraciones inválidas', () => {
  for (const change of [{ codigo: true }, { codigo: 3 }, { duracion_ms: 300 }, { duracion_ms: 1500 },
    { duracion_ms: -1 }, { duracion_ms: '500' }, { codigo: 16 }, { url: 'https://example.test' }]) {
    assert.throws(() => checkedProposal({ ...good, ...change }));
  }
});

test('confirmación única e invalidación de resultados tardíos y caducados', () => {
  let now = 100;
  const ctrl = new CommandController({ change() {}, now: () => now, ttl: 10 });
  const first = ctrl.begin('INTERPRETANDO');
  assert.equal(ctrl.offer(first, good, 'text', false), true);
  assert.deepEqual(ctrl.take(false), good);
  assert.equal(ctrl.take(false), null);
  const late = ctrl.begin('INTERPRETANDO');
  ctrl.reset();
  assert.equal(ctrl.offer(late, good, 'voice', false), false);
  const fresh = ctrl.begin('INTERPRETANDO');
  ctrl.offer(fresh, good, 'voice', true, () => true);
  now = 121;
  assert.equal(ctrl.take(true, () => true), null);
});

test('DEMO local y texto jamás entran al transporte remoto', () => {
  const lab = { gates: () => ({ operate: true }), resolve: () => true };
  assert.equal(eligibleForRemote(64, 'voice', lab), false);
  assert.equal(eligibleForRemote(9, 'text', lab), false);
  assert.equal(eligibleForRemote(9, 'voice', lab), true);
});

test('permisos efectivos de diagonales y revisión de despacho', () => {
  const lab = new LabSession({ enabled: false, onChange() {}, onFault() {} });
  lab.catalog = catalogFor([row(0, 5), row(1), row(9), row(64)], 1);
  assert.equal(lab.resolve(9), null);
  assert.equal(lab.resolve(64), null);
  assert.equal(lab.resolve(0).id, 5);
  lab.catalog.set(8, catalogFor([row(8)], 1).get(8));
  assert.equal(lab.resolve(9).id, 1009);
  assert.throws(() => catalogFor([row(0, 5), row(1, 5)], 1));
  assert.equal(safeDispatch({ estado: 'inhibido', demo_original: false, demo_original_pendiente: false }, 1, 9000), false);
  assert.equal(safeDispatch({ estado: 'disponible_sin_ack', demo_original: false, demo_original_pendiente: false }, 1, 2), false);
});

function rig(send, t) {
  const sent = [];
  const notices = [];
  const lab = {
    session: { token: 'mock' }, gates: () => ({ operate: true, stop: true }),
    stopBlocker: () => '', resolve: code => ({ id: 200 + code, code, name: COMMANDS[code].name }),
    refreshDispatch: async () => true,
    apiClient: { sendCommand: async (_, vehicle, command) => {
      sent.push(command.code);
      await send(command);
      return { id_vehiculo: vehicle, id_comando: command.id, comando: command.name, codigo: command.code };
    } },
  };
  const remote = new RemoteControl({ lab, onChange() {}, onDisarm() {}, onNotice: msg => notices.push(msg) });
  t.after(() => {
    clearTimeout(remote.pulse);
    for (const item of remote.observations) clearTimeout(item.timeout);
  });
  assert.equal(remote.enable(), true);
  return { remote, sent, notices };
}

test('STOP serializa un POST pendiente e impide otra orden', async t => {
  let release;
  const pending = new Promise(resolve => { release = resolve; });
  const { remote, sent } = rig(code => code.code ? pending : undefined, t);
  assert.equal(remote.send(9, 500, 'voice'), true);
  await delay(5);
  remote.exit('Parada', { manual: true });
  assert.equal(remote.send(1, 500, 'voice'), false);
  assert.deepEqual(sent, [9]);
  release();
  await remote.settled();
  assert.deepEqual(sent, [9, 0]);
  assert.match(remote.http, /DETENER/);
  assert.equal(remote.remote, false);
});

test('fallo REST desarma y sólo intenta STOP, sin repetir el inicio', async t => {
  const { remote, sent } = rig(({ code }) => { if (code) throw new Error('mock network failure'); }, t);
  remote.send(9, 500, 'voice');
  await remote.settled();
  assert.deepEqual(sent, [9, 0]);
  assert.equal(remote.remote, false);
});

test('pérdida WSS solicita STOP con REST utilizable y no rearma', async t => {
  const { remote, sent } = rig(() => {}, t);
  remote.send(9, 500, 'voice');
  await remote.settled();
  remote.exit('WSS desconectado');
  await remote.settled();
  assert.deepEqual(sent, [9, 0]);
  assert.equal(remote.remote, false);
});

test('WSS obtiene ticket distinto al reconectar y respeta el límite', async () => {
  const offered = [];
  const states = [];
  let issued = 0;
  class Socket extends EventTarget {
    constructor(_, protocols) {
      super();
      this.readyState = 1;
      offered.push(protocols);
      queueMicrotask(() => this.dispatchEvent(new Event('error')));
    }
    close() { this.readyState = 3; }
  }
  const client = new WsClient({ vehicle: 1, WebSocketImpl: Socket, ticket: async () => ({ ticket: 'mock-' + ++issued }),
    maxAttempts: 1, retryBase: 1, onState: state => states.push(state) });
  client.start();
  for (let i = 0; i < 20 && !states.includes('Error'); i++) await delay(10);
  assert.deepEqual(offered, [['iot43', 'mock-1'], ['iot43', 'mock-2']]);
  assert.ok(states.includes('Error'));
  client.stop();
});

test('correlación admite WSS anterior al 200 y detecta ambigüedad', () => {
  const correlation = new Correlation({ id: 209, code: 9 }, 1);
  const event = { id_vehiculo: 1, id_comando: 209, codigo: 9, comando: 'AVANZAR_DERECHA', origen: 'API',
    conectado: false, timestamp: '2026-12-04T00:00:00Z', tipo_evento: 'movimiento', id_evento: 'a' };
  correlation.observe(event, 100);
  assert.equal(correlation.accept({ ...event, fecha_actualizacion: event.timestamp }, 101).status, 'compatible');
  assert.equal(correlation.observe(event, 102).status, 'compatible');
  assert.equal(correlation.observe({ ...event, id_evento: 'b' }, 103).status, 'ambiguous');
});

test('sesión de prueba valida comprador, catálogo, y revocación con dobles', async () => {
  const lab = new LabSession({ enabled: true, ...createLabFixture(), onChange() {}, onFault() {}, onEvent() {}, online: () => true });
  await lab.login('fake@example.test', 'mock');
  assert.equal(Boolean(lab.session), false);
  await lab.login('comprador@example.test', 'mock');
  await lab.health();
  lab.hardwareOff = true;
  for (let i = 0; i < 20 && !lab.gates().operate; i++) await delay(10);
  assert.equal(lab.gates().operate, true);
  await lab.logout(async () => {});
  assert.equal(lab.gates().operate, false);
});

test('DETENER incierto permite un intento manual sin rearmar ni reenviar', async t => {
  let stops = 0;
  const { remote, sent } = rig(({ code }) => {
    if (code === 0 && ++stops === 1) throw new Error('mock timeout');
  }, t);
  remote.send(9, 500, 'voice');
  await remote.settled();
  remote.exit('WSS desconectado');
  await remote.settled();
  assert.deepEqual(sent, [9, 0]);
  assert.equal(remote.needsStop, true);
  assert.equal(remote.enable(), false);
  remote.exit('DETENER manual.', { manual: true });
  await remote.settled();
  assert.deepEqual(sent, [9, 0, 0]);
  assert.equal(remote.needsStop, false);
  assert.equal(remote.remote, false);
});

test('normalizacion de cortesía e intensidad en el laboratorio textual', () => {
  assert.equal(textProposal('Avanza un poquito hacia la derecha.', phrases).codigo, 9);
  assert.equal(textProposal('¡POR FAVOR, retroceda un pelín hacia la IZQUIERDA!', phrases).codigo, 6);
  assert.equal(textProposal('Voltea, por favor, hacia la derecha.', phrases).codigo, 8);
  assert.equal(textProposal('Avanza un poquito, toca el claxon.', phrases).valido, false);
  assert.equal(textProposal('Por favor, no avances un poquito.', phrases).valido, false);
  assert.equal(textProposal('¿Avanza hacia la derecha?', phrases).valido, false);
  assert.equal(textProposal('Encienda los faros, porfis.', phrases).duracion_ms, 0);
});

const corpus = JSON.parse(readFileSync(new URL('./fixtures/voice-cases.json', import.meta.url), 'utf8'));

test('variantes de los 13 comandos y oposición para cada dirección', () => {
  for (const [code, ...variants] of [...corpus.commands, ...corpus.opposition]) {
    for (const text of variants) assert.equal(textProposal(text, phrases).codigo, code, text);
  }
});

test('duración determinista en ambos modos y rechazo conservador', () => {
  for (const [text, code, duration] of corpus.extended) {
    const result = textProposal(text, phrases, 'extendido');
    assert.equal(result.codigo, code, text);
    assert.equal(checkedProposal(result, 'extendido').duracion_ms, duration, text);
  }
  for (const text of corpus.rejected) assert.equal(textProposal(text, phrases, 'extendido').valido, false, text);
  assert.equal(textProposal('Avanzar por 1 segundo', phrases).duracion_ms, 1000);
  assert.equal(textProposal('Avanzar por 1001 ms', phrases).valido, false);
  assert.throws(() => checkedProposal({ ...good, duracion_ms: 5000 }));
  assert.throws(() => checkedProposal({ ...good, codigo: 128, duracion_ms: 5000 }, 'extendido'));
});

test('STOP en modo extendido corta el plazo y nunca prolonga una orden', async t => {
  const { remote, sent } = rig(() => {}, t);
  assert.equal(remote.send(9, 5000, 'voice'), false);
  assert.equal(remote.send(9, 10001, 'voice', 'extendido'), false);
  assert.equal(remote.send(9, 10000, 'voice', 'extendido'), true);
  await remote.settled();
  assert.ok(remote.pulseEndsAt > performance.now() + 5000);
  assert.equal(remote.send(9, 10000, 'voice', 'extendido'), false);
  remote.exit('DETENER prioritario', { manual: true });
  await remote.settled();
  assert.deepEqual(sent, [9, 0]);
  assert.equal(remote.pulseEndsAt, null);
});

test('vencer el plazo en pleno POST encola un único STOP tras la respuesta', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  let accept;
  const pending = new Promise(resolve => { accept = resolve; });
  const { remote, sent } = rig(({ code }) => code === 9 ? pending : undefined, t);
  assert.equal(remote.send(9, 4000, 'voice', 'extendido'), true);
  await Promise.resolve();
  assert.deepEqual(sent, [9]);
  t.mock.timers.tick(3999);
  assert.equal(remote.stopPending, false);
  t.mock.timers.tick(1);
  assert.equal(remote.stopPending, true);
  assert.deepEqual(sent, [9]);
  assert.equal(remote.send(1, 5000, 'voice', 'extendido'), false);
  accept();
  await remote.settled();
  assert.deepEqual(sent, [9, 0]);
  assert.equal(remote.busy, false);
});

test('revocar la sesión desarma y evita enviar con un permiso perdido', async t => {
  const { remote, sent } = rig(() => {}, t);
  remote.send(9, 10000, 'voice', 'extendido');
  await remote.settled();
  remote.lab.session = null;
  remote.lab.stopBlocker = () => 'No hay sesión vigente.';
  remote.exit('Sesión revocada.');
  await remote.settled();
  assert.deepEqual(sent, [9]);
  assert.equal(remote.remote, false);
  assert.equal(remote.pulseEndsAt, null);
  assert.match(remote.http, /DETENER sin confirmación/);
});

test('el navegador conserva el diagnóstico y no reenvía audio ante un 502', async t => {
  const response = new Response(JSON.stringify({ detail: 'Diagnóstico: clasificacion.respuesta_truncada.' }), { status: 502 });
  const fetchMock = t.mock.method(globalThis, 'fetch', async () => response);
  await assert.rejects(interpret(new Blob(['sample'], { type: 'audio/wav' }), 'groq', 'fake',
                                 new AbortController().signal, 'extendido'), /502 .*respuesta_truncada/);
  assert.equal(fetchMock.mock.callCount(), 1);
});

test('un rechazo HTTP 200 conserva el contrato y comunica el motivo', async t => {
  t.mock.method(globalThis, 'fetch', async () => Response.json(
    { valido: false, transcripcion: 'Avanza por diez segundos', codigo: null, duracion_ms: 0 },
    { headers: { 'X-Voice-Diagnostic': 'duracion_fuera_rango' } },
  ));
  let diagnosis;
  const result = await interpret(new Blob(['sample'], { type: 'audio/wav' }), 'groq', 'fake',
                                 new AbortController().signal, 'academico', value => { diagnosis = value; });
  assert.equal(result.valido, false);
  assert.equal(diagnosis, 'duracion_fuera_rango');
});

test('composición por ejes, tiempos y funciones indirectas en el analizador textual', () => {
  for (const [text, code, duration] of corpus.composed) {
    const proposal = textProposal(text, phrases, 'extendido');
    assert.equal(proposal.codigo, code, text);
    assert.equal(proposal.duracion_ms, duration, text);
  }
  for (const text of corpus.compound_rejected) assert.equal(textProposal(text, phrases, 'extendido').valido, false, text);
  assert.equal(textProposal(corpus.composed[2][0], phrases, 'academico').valido, false);
});
