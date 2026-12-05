import { test, expect } from '@playwright/test';

test.beforeEach(async ({ page }) => {
  await page.route('http://127.0.0.1:8001/**', route => route.fulfill({
    json: { status: 'ok', providers: { groq: { configurado: false, conectividad: 'no_verificada' },
      gemini: { configurado: false, conectividad: 'no_verificada' } } },
    headers: { 'Access-Control-Allow-Origin': 'http://127.0.0.1:4173' },
  }));
});

test('inicio seguro, estados accesibles y anchura de pantalla', async ({ page }) => {
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.goto('/');
  await expect(page.getByRole('heading', { name: 'Control por voz.' })).toBeVisible();
  await expect(page.locator('#state')).toHaveText('DESARMADO');
  await expect(page.locator('#ai-status')).toHaveText('Proveedor sin configurar');
  await expect(page.getByRole('button', { name: 'Habilitar modo remoto' })).toBeDisabled();
  await page.keyboard.press('Tab');
  await expect(page.getByRole('link', { name: 'Ir a la consola' })).toBeFocused();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  expect(errors).toEqual([]);
});

test('laboratorio de texto confirma una vez y STOP cancela el pulso', async ({ page }) => {
  await page.goto('/');
  await page.locator('#test-text').fill('Ve hacia delante y a la derecha');
  await page.getByRole('button', { name: 'Probar frase' }).click();
  await expect(page.locator('#code')).toHaveText('9');
  await page.getByRole('button', { name: 'Confirmar propuesta' }).click();
  await expect(page.getByRole('button', { name: 'Confirmar propuesta' })).toBeDisabled();
  await page.locator('#stop').click();
  await expect(page.locator('#state')).toHaveText('DESARMADO');
  await expect(page.locator('#console li').filter({ hasText: 'Acción local simulada' })).toHaveCount(1);
  await expect(page.locator('#http')).toHaveText('Sin solicitud');
});

for (const [name, message] of [
  ['NotAllowedError', 'Permiso de micrófono denegado.'],
  ['NotFoundError', 'No se encontró ningún micrófono.'],
]) {
  test('captura · ' + name, async ({ page }) => {
    await page.addInitScript(errorName => {
      navigator.mediaDevices.getUserMedia = async () => { throw new DOMException('mock', errorName); };
    }, name);
    await page.goto('/');
    await page.getByRole('button', { name: 'Grabar' }).click();
    await expect(page.locator('#feedback')).toHaveText(message);
    await expect(page.locator('#state')).toHaveText('ERROR');
  });
}

test('flujo completo simulado con captura sintética y WSS de laboratorio', async ({ page }) => {
  await simulatedRemote(page, 'academico');
});

test('flujo extendido simulado mantiene correlación y envía un único STOP', async ({ page }) => {
  await page.clock.install();
  await simulatedRemote(page, 'extendido');
});

async function simulatedRemote(page, mode) {
  const network = [];
  page.on('request', request => { if (!request.url().startsWith('http://127.0.0.1:4173/')) network.push(request.url()); });
  await page.addInitScript(() => {
    // El temporizador de la UI puede avanzar antes del primer fragmento del codificador.
    window.MediaRecorder = class extends window.MediaRecorder {
      constructor(...args) {
        super(...args);
        this.addEventListener('dataavailable', event => {
          if (event.data.size) window.testRecorderHasAudio = true;
        });
      }
    };
    navigator.mediaDevices.getUserMedia = async () => {
      const context = new AudioContext();
      await context.resume();
      const oscillator = context.createOscillator();
      const gain = context.createGain();
      const destination = context.createMediaStreamDestination();
      gain.gain.value = .1;
      oscillator.connect(gain).connect(destination);
      oscillator.start();
      window.testMicrophone = destination.stream;
      return destination.stream;
    };
  });
  await page.goto('/practica-5-3-ia-iot/?lab=1');
  await page.getByLabel('Correo').fill('comprador@example.test');
  await page.getByLabel('Contraseña').fill('mock');
  await page.getByRole('button', { name: 'Iniciar sesión' }).click();
  await page.getByRole('button', { name: 'Comprobar servicios' }).click();
  await expect(page.locator('#ws-status')).toHaveText('Disponible · simulado');
  await page.getByLabel('Modo de movimiento').selectOption(mode);
  await page.getByRole('checkbox').check();
  await page.getByRole('button', { name: 'Habilitar modo remoto' }).click();
  await expect(page.locator('#test-button')).toBeDisabled();
  await page.getByRole('button', { name: 'Grabar' }).click();
  await expect(page.locator('#elapsed')).not.toHaveText('0.0 s');
  await page.waitForFunction(() => window.testRecorderHasAudio === true);
  await page.getByRole('button', { name: 'Finalizar' }).click();
  await expect(page.locator('#intent')).toHaveText('AVANZAR_DERECHA');
  await expect(page.locator('#duration')).toHaveText(mode === 'extendido' ? '5000 ms' : '500 ms');
  expect(await page.evaluate(() => window.testMicrophone.getTracks().every(track => track.readyState === 'ended'))).toBe(true);
  await page.getByRole('button', { name: 'Confirmar propuesta' }).click();
  await expect(page.locator('#console')).toContainText('HTTP 200 · AVANZAR_DERECHA aceptado');
  await expect(page.locator('#console')).toContainText('AVANZAR_DERECHA · Evento compatible');
  if (mode === 'extendido') {
    await expect(page.locator('#record')).toBeDisabled();
    await expect(page.locator('#countdown')).not.toHaveText('—');
    await page.clock.fastForward(5100);
  }
  await expect(page.locator('#http')).toContainText('HTTP 200 · DETENER');
  await expect(page.locator('#console li').filter({ hasText: /HTTP 200 · DETENER aceptado/ })).toHaveCount(1);
  await expect(page.locator('#event')).toContainText('DETENER');
  expect(network).toEqual([]);
}

test('cambiar de proveedor o perder visibilidad invalida la propuesta', async ({ page }) => {
  await page.goto('/');
  await page.locator('#test-text').fill('Toca el claxon');
  await page.getByRole('button', { name: 'Probar frase' }).click();
  await expect(page.locator('#code')).toHaveText('128');
  await page.getByLabel('Proveedor').selectOption('gemini');
  await expect(page.locator('#confirm')).toBeDisabled();
  await page.getByRole('button', { name: 'Probar frase' }).click();
  await expect(page.locator('#confirm')).toBeEnabled();
  await page.evaluate(() => {
    Object.defineProperty(document, 'hidden', { configurable: true, value: true });
    document.dispatchEvent(new Event('visibilitychange'));
  });
  await expect(page.locator('#state')).toHaveText('DESARMADO');
  await expect(page.locator('#confirm')).toBeDisabled();
});

test('extendido muestra cuenta regresiva y no admite otra orden mientras corre', async ({ page }) => {
  await page.clock.install();
  await page.goto('/');
  const selector = page.getByLabel('Modo de movimiento');
  await expect(selector).toHaveValue('academico');
  await selector.selectOption('extendido');
  await page.locator('#test-text').fill('Haz lo contrario a retroceder durante cuatro segundos');
  await page.locator('#test-button').click();
  await expect(page.locator('#intent')).toHaveText('AVANZAR');
  await expect(page.locator('#duration')).toHaveText('4000 ms');
  await page.locator('#confirm').click();
  await expect(selector).toBeDisabled();
  await expect(page.locator('#record')).toBeDisabled();
  await expect(page.locator('#test-button')).toBeDisabled();
  await expect(page.locator('#countdown')).toHaveText(/^\d\.\d s$/);
  await page.clock.fastForward(4100);
  await expect(page.locator('#state')).toHaveText('DESARMADO');
  await expect(page.locator('#countdown')).toHaveText('—');
  await expect(page.locator('#console')).toContainText('DETENER · fin de pulso local simulado');
});

test('cambiar de modo invalida propuestas y STOP trabaja durante el extendido', async ({ page }) => {
  await page.goto('/');
  const mode = page.getByLabel('Modo de movimiento');
  await page.locator('#test-text').fill('Girar a la derecha');
  await page.locator('#test-button').click();
  await expect(page.locator('#duration')).toHaveText('500 ms');
  await mode.selectOption('extendido');
  await expect(page.locator('#confirm')).toBeDisabled();
  await page.locator('#test-button').click();
  await expect(page.locator('#duration')).toHaveText('5000 ms');
  await page.locator('#confirm').click();
  await expect(page.locator('#countdown')).not.toHaveText('—');
  await page.locator('#stop').click();
  await expect(page.locator('#state')).toHaveText('DESARMADO');
  await expect(page.locator('#countdown')).toHaveText('—');
  await expect(page.locator('#http')).toHaveText('Sin solicitud');
});

test('ocultar la pestaña cancela una orden extendida activa', async ({ page }) => {
  await page.goto('/');
  await page.getByLabel('Modo de movimiento').selectOption('extendido');
  await page.locator('#test-text').fill('Avanzar por 10 segundos');
  await page.locator('#test-button').click();
  await page.locator('#confirm').click();
  await expect(page.locator('#countdown')).not.toHaveText('—');
  await page.evaluate(() => {
    Object.defineProperty(document, 'hidden', { configurable: true, value: true });
    document.dispatchEvent(new Event('visibilitychange'));
  });
  await expect(page.locator('#countdown')).toHaveText('—');
  await expect(page.locator('#state')).toHaveText('DESARMADO');
  await expect(page.locator('#feedback')).toContainText('Pantalla oculta');
});

test('la confirmación de LUCES nombra la alternancia y conserva el pulso discreto', async ({ page }) => {
  await page.goto('/');
  await page.locator('#test-text').fill('Haz lo contrario de apagar las luces');
  await page.locator('#test-button').click();
  await expect(page.locator('#intent')).toHaveText('LUCES · Alternar faros');
  await expect(page.locator('#duration')).toHaveText('0 ms');
  const confirm = page.getByRole('button', { name: 'Confirmar alternancia de faros' });
  await expect(confirm).toBeEnabled();
  await confirm.click();
  await expect(page.locator('#console')).toContainText('Acción local simulada · LUCES');
  await expect(page.locator('#countdown')).toHaveText('—');
  await expect(confirm).toBeDisabled();
});
