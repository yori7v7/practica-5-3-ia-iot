import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { resolve, relative, isAbsolute, extname, sep } from 'node:path';

const root = fileURLToPath(new URL('../frontend/', import.meta.url));
const host = '127.0.0.1';
const port = Number(process.env.IOT53_PORT ?? 4173);
const prefix = '/practica-5-3-ia-iot/';
const allowedRoots = new Set(['assets', 'css', 'js']);
const types = new Map([
  ['.html', 'text/html; charset=utf-8'], ['.css', 'text/css; charset=utf-8'],
  ['.js', 'text/javascript; charset=utf-8'], ['.svg', 'image/svg+xml'],
  ['.json', 'application/json'], ['.map', 'application/json'],
]);

createServer(async (request, response) => {
  if (!['GET', 'HEAD'].includes(request.method)) {
    response.writeHead(405, { Allow: 'GET, HEAD' }).end();
    return;
  }
  try {
    const url = new URL(request.url, 'http://localhost');
    if (url.pathname === '/' || url.pathname === prefix.slice(0, -1)) {
      response.writeHead(302, { Location: prefix }).end();
      return;
    }
    if (!url.pathname.startsWith(prefix)) throw new Error('Ruta fuera del sitio.');
    const path = resolve(root, decodeURIComponent(url.pathname.slice(prefix.length) || 'index.html'));
    const local = relative(root, path);
    const type = types.get(extname(path));
    if (isAbsolute(local) || !type || (local !== 'index.html' && !allowedRoots.has(local.split(sep)[0]))) {
      throw new Error('Recurso fuera del sitio.');
    }
    const data = await readFile(path);
    response.writeHead(200, {
      'Content-Type': type,
      'X-Content-Type-Options': 'nosniff',
      'Cache-Control': 'no-store',
    }).end(request.method === 'HEAD' ? undefined : data);
  } catch {
    response.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' }).end('Recurso no encontrado.');
  }
}).listen(port, host, () => console.log(`IoT Voice Control · http://${host}:${port}${prefix}`));
