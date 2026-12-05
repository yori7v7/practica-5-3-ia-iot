import { AudioManager } from './audio-manager.js';
import { checkedProposal, interpret, localGroq, textProposal, voiceHealth } from './ai-client.js';
import { CommandController, isPulse } from './command-controller.js';
import { COMMANDS, STOP, DEMO } from './config.js';
import { createLabFixture } from './lab-fixture.js';
import { LabSession } from './lab-session.js';
import { AWS_ENABLED, PAGES_ORIGIN } from './remote-config.js';
import { RemoteControl } from './remote-control.js';
import { eligibleForRemote } from './security.js';
import { byId, disable, log, renderProposal, set, waveform } from './ui.js';

const simulated = !localGroq && ['localhost', '127.0.0.1'].includes(location.hostname) &&
  new URLSearchParams(location.search).get('lab') === '1';
const enabled = simulated || (AWS_ENABLED && location.origin === PAGES_ORIGIN);
const mock = simulated ? createLabFixture() : {};
const click = (id, fn) => byId(id).addEventListener('click', fn);
const listen = (id, event, fn) => byId(id).addEventListener(event, fn);
const provider = () => byId('provider').value;
const movementMode = () => byId('movement-mode').value;
let health;
let auxOK;
let interpreting;
let localPulse;
let localPulseEndsAt;
let expiry;
let recording = false;
let lastCatalog;
let lastReady;
let interrupting = false;
let phrases;
const startup = new AbortController();

const controller = new CommandController({
  change(state, message) {
    set('state', state);
    set('feedback', message);
    if (message) log(message);
    render();
  },
});

const lab = new LabSession({
  enabled, ...mock, onChange: render, onFault: reason => interrupt(reason, { error: true }),
  onEvent: event => transport.observe(event),
});
const transport = new RemoteControl({
  lab, onChange() {
    if (controller.state === 'CONFIRMADO' && !transport.busy && !localPulse) controller.reset();
    render();
  },
  onDisarm: reason => {
    if (!interrupting) interrupt(reason, { error: true });
  },
  onNotice: log,
});

const audio = new AudioManager({
  frame: waveform,
  started() {
    recording = true;
    set('capture-status', 'Grabando');
    byId('wave').classList.add('live');
    render();
  },
  async captured(generation, blob) {
    if (!controller.current(generation)) return;
    recording = false;
    byId('wave').classList.remove('live');
    waveform();
    set('capture-status', 'Audio capturado');
    log(`Audio capturado · ${blob.size} bytes`);
    const requestGeneration = generation;
    controller.set('INTERPRETANDO');
    const request = new AbortController();
    interpreting = request;
    try {
      if (!simulated && health?.[provider()]?.configurado === false) throw new Error('Proveedor no configurado.');
      const mode = movementMode();
      const result = simulated
        ? checkedProposal({valido: true, transcripcion: 'Avanza hacia la derecha', codigo: 9,
          duracion_ms: mode === 'extendido' ? 5000 : 500}, mode)
        : await interpret(blob, provider(), lab.session?.token, request.signal, mode, diagnostic => {
          if (controller.current(requestGeneration) && /^[a-z_]{1,40}$/.test(diagnostic ?? "")) {
            log("Validación de voz · " + diagnostic);
          }
        });
      if (!controller.current(requestGeneration)) return;
      log(simulated ? 'Transcripción fija del doble de IA' : 'Transcripción recibida del proveedor');
      showProposal(requestGeneration, result, 'voice');
    } catch (error) {
      if (!controller.current(requestGeneration)) return;
      if (error.status === 401) lab.clear('Sesión rechazada por el servicio de voz.');
      else interrupt(error.message, { error: true });
    } finally {
      if (interpreting === request) interpreting = null;
      if (!simulated) void diagnoseVoice();
    }
  },
  failed(generation, reason) {
    if (controller.current(generation)) interrupt(reason, { error: true });
  },
});

function invalidate() {
  audio.cancel();
  waveform();
  recording = false;
  interpreting?.abort();
  interpreting = null;
  clearTimeout(expiry);
  clearTimeout(localPulse);
  if (localPulse) log('DETENER · fin de pulso local simulado');
  localPulse = null;
  localPulseEndsAt = null;
  byId('wave').classList.remove('live');
  set('capture-status', 'Micrófono cerrado');
  set('elapsed', '0.0 s');
  renderProposal(null);
}

function interrupt(reason, { manual = false, error = false } = {}) {
  if (interrupting) return;
  interrupting = true;
  try {
    invalidate();
    controller.reset(error ? 'ERROR' : 'DESARMADO', reason);
    transport.exit(reason, { manual });
  } finally {
    interrupting = false;
    render();
  }
}

function showProposal(generation, result, source) {
  if (!controller.current(generation)) return;
  renderProposal(result, source === 'text' ? 'Prueba textual local' : simulated ? 'Doble de IA' : 'Audio');
  const remote = transport.remote;
  if (controller.offer(generation, result, source, remote, code => eligibleForRemote(code, source, lab))) {
    log('Propuesta pendiente de confirmación · ' + COMMANDS[result.codigo].name);
    expiry = setTimeout(() => {
      if (controller.current(generation) && controller.state === 'PROPUESTA') interrupt('La propuesta caducó.');
    }, controller.ttl);
  } else if (remote) {
    transport.exit('Propuesta rechazada. Habilita de nuevo el modo remoto si se cumplen las condiciones.');
  }
}

async function diagnoseVoice() {
  try {
    health = await voiceHealth();
    auxOK = true;
  } catch {
    health = null;
    auxOK = false;
  }
  render();
}

function renderCountdown() {
  const deadline = localPulseEndsAt ?? transport.pulseEndsAt;
  const value = deadline == null ? '—' : (Math.max(0, deadline - performance.now()) / 1000).toFixed(1) + ' s';
  set('countdown', value);
}

function render() {
  renderCountdown();
  const busy = transport.busy || ['GRABANDO', 'INTERPRETANDO', 'CONFIRMADO'].includes(controller.state);
  const entry = health?.[provider()];
  const mockLabel = value => simulated ? value + ' · simulado' : value;
  set('target', localGroq ? 'Validación local · Groq real · sin conexión con AWS ni despacho remoto.' : simulated ? 'Laboratorio en memoria · IA fija, API, WSS y RDS simulados · usa datos ficticios.'
    : enabled ? 'AWS · API y WSS de la unidad autorizada.' : 'Simulación local · la fase inicial deshabilita la escritura en AWS.');
  set('mode', localGroq ? 'Local · Groq real' : transport.remote ? mockLabel('Modo remoto') : 'Modo local');
  set('ai-status', localGroq && entry?.conectividad === 'respuesta_observada' ? 'Groq · respuesta real' : simulated ? 'Doble de IA' : auxOK === false ? 'Auxiliar no disponible'
    : !entry ? 'Sin verificar' : !entry.configurado ? 'Proveedor sin configurar'
      : ({ no_verificada: 'Configurado · sin conexión verificada', respuesta_observada: 'Respuesta observada',
        fallo_observado: 'Fallo observado' })[entry.conectividad]);
  set('api-status', localGroq ? 'Sin conexión con AWS' : mockLabel(lab.api));
  set('db-status', localGroq ? 'Fuera de la prueba' : mockLabel(lab.database));
  set('ws-status', localGroq ? 'Fuera de la prueba' : mockLabel(lab.ws));
  for (const id of ['http', 'event', 'match', 'latency']) set(id, transport[id]);
  set('session-status', localGroq ? 'Laboratorio de micrófono · sin sesión de comprador' : lab.feedback || 'Sin sesión de comprador');
  set('blocker', localGroq ? 'La confirmación y DETENER actúan solo sobre la simulación local.' : transport.remote ? 'Modo remoto habilitado para esta sesión.' :
    busy ? 'Espera a que termine la orden activa.' : transport.needsStop ? 'DETENER quedó sin confirmar. Pulsa DETENER para reintentar manualmente.' : lab.remoteBlocker() || 'Condiciones de despacho verificadas.');
  set('privacy', simulated ? 'Captura de micrófono real. El laboratorio usa una frase fija y descarta el audio sin enviarlo.'
    : 'Máximo 8 s y 2 MB. Al finalizar, el audio se enviará a ' + (provider() === 'groq' ? 'Groq Cloud' : 'Gemini') + '.');
  set('movement-help', movementMode() === 'extendido'
    ? 'Direcciones · 5 s si no indicas un tiempo. La cuenta es lógica.'
    : 'Direcciones · pulso predeterminado de 500 ms.');
  disable('movement-mode', transport.busy || controller.state === 'CONFIRMADO');
  disable('record', busy);
  disable('finish', !recording);
  disable('cancel-audio', !['GRABANDO', 'INTERPRETANDO'].includes(controller.state));
  disable('test-button', busy || transport.remote);
  disable('test-text', busy || transport.remote);
  disable('confirm', controller.state !== 'PROPUESTA');
  disable('cancel-proposal', controller.state !== 'PROPUESTA');
  disable('enable-remote', transport.remote || busy || transport.needsStop || lab.remoteBlocker());
  disable('enable-local', !transport.remote);
  for (const id of ['email', 'password', 'login']) disable(id, !enabled || lab.session || lab.busy || lab.closing);
  disable('logout', !lab.session || lab.closing);
  disable('hardware', !lab.session || lab.closing);
  byId('hardware').checked = Boolean(lab.hardwareOff);
  if (lastCatalog !== lab.catalog || lastReady !== lab.catalogReady || !byId('catalog').hasChildNodes()) {
    lastCatalog = lab.catalog;
    lastReady = lab.catalogReady;
    byId('catalog').replaceChildren(...Object.values(COMMANDS).map(({ code, name }) => {
      const li = document.createElement('li');
      const effective = lastReady && lab.resolve(code);
      li.textContent = `${code} · ${name} · ${code === DEMO ? 'Solo local' : effective ? 'ID ' + effective.id : 'Sin ID autorizado'}`;
      return li;
    }));
  }
}

click('record', () => {
  if (transport.busy) return;
  const generation = controller.begin('GRABANDO');
  if (generation === null) return;
  clearTimeout(expiry);
  renderProposal(null);
  set('elapsed', '0.0 s');
  set('capture-status', 'Solicitando micrófono…');
  void audio.start(generation);
});
click('finish', () => audio.finish());
click('cancel-audio', () => interrupt('Captura o interpretación cancelada.'));
click('cancel-proposal', () => interrupt('Propuesta cancelada.'));
click('stop', () => interrupt('DETENER prioritario.', { manual: true }));
listen('provider', 'change', () => interrupt('Proveedor cambiado.'));
listen('movement-mode', 'change', () => interrupt('Modo de movimiento cambiado.'));

listen('text-form', 'submit', async event => {
  event.preventDefault();
  if (transport.remote || transport.busy) return;
  const text = byId('test-text').value;
  const generation = controller.begin('INTERPRETANDO');
  if (generation === null) return;
  clearTimeout(expiry);
  renderProposal(null);
  try {
    if (!phrases) {
      const response = await fetch(new URL('../assets/phrases.json', import.meta.url), { signal: startup.signal });
      if (!response.ok) throw new Error('Catálogo de frases no disponible.');
      phrases = await response.json();
    }
    showProposal(generation, textProposal(text, phrases, movementMode()), 'text');
  } catch {
    if (controller.current(generation)) interrupt('Catálogo de frases no disponible.', { error: true });
  }
});

click('confirm', () => {
  if (transport.busy || controller.state !== 'PROPUESTA') return;
  const source = controller.proposal?.source;
  const remote = transport.remote;
  const result = controller.take(remote, code => eligibleForRemote(code, source, lab));
  clearTimeout(expiry);
  if (!result) { interrupt('La propuesta caducó o perdió autorización.', { error: true }); return; }
  log('Confirmación humana · ' + COMMANDS[result.codigo].name);
  if (remote) {
    if (!transport.send(result.codigo, result.duracion_ms, source, movementMode())) interrupt('Envío bloqueado.', { error: true });
    return;
  }
  log('Acción local simulada · ' + COMMANDS[result.codigo].name);
  if (isPulse(result.codigo)) {
    localPulseEndsAt = performance.now() + result.duracion_ms;
    localPulse = setTimeout(() => {
      localPulse = null;
      localPulseEndsAt = null;
      log('DETENER · fin de pulso local simulado');
      controller.reset();
    }, result.duracion_ms);
  } else controller.reset();
});

listen('buyer-form', 'submit', async event => {
  event.preventDefault();
  const password = byId('password');
  const login = lab.login(byId('email').value, password.value);
  password.value = '';
  await login;
  if (lab.session) await lab.health();
});
click('logout', () => void lab.logout(() => {
  interrupt('Cierre de sesión.');
  return transport.settled();
}));
click('check', () => {
  if (!simulated) void diagnoseVoice();
  if (!localGroq) void lab.health();
});
listen('hardware', 'change', event => {
  lab.hardwareOff = event.target.checked;
  if (!lab.hardwareOff) interrupt('Confirmación de hardware retirada.');
  else void lab.refreshDispatch();
  render();
});
click('enable-remote', () => {
  if (transport.busy) return;
  interrupt('Cambio de modo solicitado.');
  if (transport.enable()) log(simulated ? 'Modo remoto simulado habilitado.' : 'Modo remoto habilitado.');
});
click('enable-local', () => interrupt('Modo local.'));
document.addEventListener('visibilitychange', () => {
  if (document.hidden) interrupt('Pantalla oculta. Control desarmado.');
});
addEventListener('pagehide', () => { interrupt('Página cerrada.'); startup.abort(); });
addEventListener('offline', () => lab.offline());
addEventListener('resize', () => { if (!recording) waveform(); });
setInterval(() => lab.check(transport.remote), 1000);
setInterval(renderCountdown, 100);

if (localGroq) disable('provider', true);
log(localGroq ? 'Validación local de Groq real lista.' : simulated ? 'Laboratorio listo. Doble de IA con frase fija.' : 'Modo local listo.');
waveform();
render();
if (!simulated) void diagnoseVoice();
