'use strict';
// Guarda la página en el aparato, para que abra sin esperar a la red. Es un «service worker»: queda entre la página y la red.
// Solo guarda lo público de este sitio (las páginas y su código, letras y dibujos). Los datos de los departamentos y la
// sesión no pasan por acá.
//
// - Lo que lleva la huella en la dirección (juntos/buscador.js?v=…) no cambia nunca: se baja una sola vez.
// - Cada página se muestra como quedó guardada y enseguida se fija si hay una nueva. Si hay, primero baja todo lo que usa y
//   recién entonces la cambia (así nunca queda a medias) y le avisa a la página abierta, que ofrece recargar.
// - Con eso, además, pone al día las otras páginas guardadas: si no, cada una se vería vieja la próxima vez que se abra.

const GUARDADO = 'jacaranda-pagina-1';  // (lo nombran también js/comun.js y js/principal.js)
const REVISADAS = '/revisadas';  // cuándo se revisaron todas (se guarda con las páginas)
const CADA = 60 * 60 * 1000;
const FIJO = /^\/(juntos|js|fuentes|vendor)\//;
// Lo que nombra una página: su código, sus estilos y sus letras
const usa = html => [...html.matchAll(/(?:src|href)="(\/(?:juntos|js|fuentes)\/[^"]+)"/g)].map(m => new URL(m[1], location.origin).href);

self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', e => e.waitUntil((async () => {
  for (const k of await caches.keys()) if (k.startsWith('jacaranda-pagina-') && k !== GUARDADO) await caches.delete(k);
  await self.clients.claim();
})()));

self.addEventListener('fetch', e => {
  const { request } = e, url = new URL(request.url);
  if (request.method !== 'GET' || url.origin !== location.origin) return;
  if (request.mode === 'navigate') { if (url.pathname.endsWith('/')) e.respondWith(pagina(e, url.pathname)); }
  else if (FIJO.test(url.pathname)) e.respondWith(fijo(request));
});

async function fijo(request) {
  const denuevo = request.cache === 'reload' && !request.destination;  // (lo pide principal.js, si la página no arrancó)
  const cache = await caches.open(GUARDADO), hay = denuevo ? null : await cache.match(request.url);
  if (hay) return hay;
  const res = await fetch(request);
  if (await esEse(res, request.url)) await cache.put(request.url, res.clone()).catch(() => {});  // (sin lugar en el disco: se baja cada vez)
  return res;
}

// ¿Es el que dice la huella? Recién publicado, el servidor puede dar por unos minutos el archivo de antes: ese no se guarda
async function esEse(res, url) {
  if (!res.ok) return false;
  const v = new URL(url).searchParams.get('v');
  if (!v) return true;
  const huella = new Uint8Array(await crypto.subtle.digest('SHA-256', await res.clone().arrayBuffer()));
  return [...huella.slice(0, 5)].map(b => b.toString(16).padStart(2, '0')).join('') === v;
}

async function pagina(e, ruta) {
  const cache = await caches.open(GUARDADO), hay = await cache.match(ruta);
  if (hay) {
    e.waitUntil(revisar(cache, ruta, hay.clone(), e.resultingClientId).catch(() => {}));  // (sin conexión: queda para la próxima)
    return hay;
  }
  const res = await fetch(e.request);
  if (res.ok && !res.redirected) e.waitUntil(guardar(cache, ruta, res.clone()).catch(() => {}));
  return res;
}

async function revisar(cache, ruta, hay, cliente) {
  await sacarViejos(cache);
  const cambio = await ponerAlDia(cache, ruta, hay);
  if (cambio) (await self.clients.get(cliente))?.postMessage('version-nueva');
  await revisarLasDemas(cache, ruta, cambio);
}

// Si hay una nueva, la guarda
async function ponerAlDia(cache, ruta, hay) {
  const res = await fetch(ruta, { cache: 'no-cache' });
  if (!res.ok || res.redirected || await res.clone().text() === await hay.text()) return false;
  await guardar(cache, ruta, res);
  return true;
}

// Las otras que se abrieron alguna vez: si esta cambió y, si no, cada una hora
async function revisarLasDemas(cache, ruta, cambio) {
  const ultima = Number(await (await cache.match(REVISADAS))?.text()) || 0;
  if (!cambio && Date.now() - ultima < CADA) return;
  await cache.put(REVISADAS, new Response(String(Date.now())));
  for (const k of await cache.keys()) {
    const otra = new URL(k.url).pathname, hay = otra.endsWith('/') && otra !== ruta && await cache.match(k);
    if (hay) await ponerAlDia(cache, otra, hay).catch(() => {});
  }
}

async function guardar(cache, ruta, res) {
  for (const u of usa(await res.clone().text())) {
    if (await cache.match(u)) continue;
    const archivo = await fetch(u, { cache: 'no-cache' });
    if (!await esEse(archivo, u)) throw new Error(u);  // (se intenta en la próxima visita)
    await cache.put(u, archivo);
  }
  await cache.put(ruta, res);
}

// Lo que ya no usa ninguna de las páginas guardadas. Se saca al abrir otra y no apenas cambia: la que se está abriendo puede
// no haber pedido todavía su código y, sin el guardado, recibiría el nuevo
async function sacarViejos(cache) {
  const guardados = await cache.keys(), codigo = guardados.filter(k => k.url.includes('?v=')), usados = new Set();
  if (new Set(codigo.map(k => new URL(k.url).pathname)).size === codigo.length) return;  // (uno de cada uno: no hay viejos)
  for (const k of guardados) if (k.url.endsWith('/')) for (const u of usa(await (await cache.match(k))?.text() ?? '')) usados.add(u);
  for (const k of codigo) if (!usados.has(k.url)) await cache.delete(k);
}
