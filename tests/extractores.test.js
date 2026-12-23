// Pruebas de los extractores que corren dentro de la página de cada portal (jacaranda/extractors.js).
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import vm from "node:vm";

// tests/datos/emprendimiento.json: un emprendimiento real de Zonaprop (recortado, con otro nombre de inmobiliaria)
const AQUI = new URL(".", import.meta.url);
const EMPRENDIMIENTO = readFileSync(new URL("datos/emprendimiento.json", AQUI), "utf8");

// Los extractores en una página de mentira que responde siempre lo mismo
function extractores(html) {
  const ctx = {
    location: { origin: "https://www.zonaprop.com.ar", href: "https://www.zonaprop.com.ar/", host: "www.zonaprop.com.ar" },
    fetch: async url => ({ status: 200, url, text: async () => html }),
    AbortController, URL, setTimeout, clearTimeout, performance, atob, Promise,
  };
  ctx.window = ctx;
  vm.runInNewContext(readFileSync(new URL("../jacaranda/extractors.js", AQUI), "utf8"), ctx);
  return ctx.window.__BD;
}

// Como le llega a Python (pasado a JSON)
const plano = (x) => JSON.parse(JSON.stringify(x));
const ficha = async (html, url) => plano(await extractores(html).zp.detail(url));

test("un emprendimiento de Zonaprop trae sus unidades, cada una con sus datos", async () => {
  const html = `<html><script>const usersViews = 408;\nconst avisoInfo = ${EMPRENDIMIENTO};\nconst dataLayerInfo = {};</script></html>`;
  const d = await ficha(html, "/propiedades/emprendimiento/x-58427853.html");
  assert.equal(d.ok, true);
  assert.equal(d.kind, "DEVELOPMENT");
  assert.equal(d.units.length, 3);
  const [u] = d.units;
  assert.equal(u.id, "58427857");
  assert.equal(u.kind, "UNIT");
  assert.equal(u.parent, "zo:58427853");
  assert.equal(u.url, "https://www.zonaprop.com.ar/propiedades/emprendimiento/veunapna-venta-departamento-1-ambiente-en-palermo-capital-58427857.html");
  assert.deepEqual([u.price, u.currency, u.expensas], [113000, "USD", 144800]);
  assert.deepEqual([u.ambientes, u.banos, u.toilettes, u.sup_cubierta, u.sup_total], [1, 1, 1, 30, 34]);
  assert.deepEqual([u.lat, u.lng, u.address], [-34.5975075, -58.4218966, "AV FRANCISCO ACUÑA DE FIGUEROA al 1212"]);
  assert.deepEqual(u.loc_chain, ["Palermo", "Capital Federal", "Argentina"]);
  assert.equal(u.publisher, "Inmobiliaria de Prueba");
  assert.equal(u.published_at, "2026-02-24");
  assert.equal(u.photos.length, 2);
  assert.match(u.description, /^Venta Departamento 1 AMBIENTE/);
  assert.ok(!u.description.includes("<br"));
  assert.ok(u.features.includes("Ambientes » Balcón"));
  // el de 3 ambientes, con sus dormitorios y su orientación
  assert.deepEqual([d.units[1].ambientes, d.units[1].dormitorios, d.units[1].orientacion], [3, 2, "SE"]);
});

test("un aviso común no tiene unidades", async () => {
  const comun = JSON.stringify({ postingType: "PROPERTY", description: "Lindo<br>depto", mainFeatures: {}, pictures: [] });
  const d = await ficha(`<script>const avisoInfo = ${comun};</script>`, "/propiedades/clasificado/x-1.html");
  assert.equal(d.ok, true);
  assert.equal(d.units, undefined);
  assert.equal(d.description, "Lindo\ndepto");
});

test("Mercado Libre: si manda a su verificación no es que falte internet", async () => {
  // el navegador no deja seguir una redirección a otro sitio: da el mismo error que sin conexión
  const enMercadoLibre = (host, manual) => {
    const pedidos = [];
    const ctx = {
      location: { origin: `https://${host}`, href: `https://${host}/MLA-1-x-_JM`, host },
      fetch: async (url, opts = {}) => {
        pedidos.push(opts.redirect ?? "follow");
        if (opts.redirect === "manual" && manual) return { type: manual, status: 0 };
        throw new TypeError("Failed to fetch");
      },
      AbortController, URL, setTimeout, clearTimeout, performance, atob, Promise,
    };
    ctx.window = ctx;
    vm.runInNewContext(readFileSync(new URL("../jacaranda/extractors.js", AQUI), "utf8"), ctx);
    const fichas = async (n) => plano(await ctx.window.__BD.details("ml", Array(n).fill(ctx.location.href), 2, 0));
    return { fichas, lista: async () => plano(await ctx.window.__BD.ml.list({}, 1)), pedidos };
  };
  const frenado = { error: "challenge", status: "redirección" };
  const desviado = enMercadoLibre("departamento.mercadolibre.com.ar", "opaqueredirect");
  assert.deepEqual(await desviado.fichas(3), [frenado, frenado, frenado]);
  assert.equal(desviado.pedidos.filter((p) => p === "manual").length, 1); // (se pregunta una sola vez)
  assert.deepEqual(await enMercadoLibre("departamento.mercadolibre.com.ar", "basic").fichas(1), [{ error: "fetch Failed to fetch" }]);
  assert.deepEqual(await enMercadoLibre("departamento.mercadolibre.com.ar").fichas(1), [{ error: "fetch Failed to fetch" }]);
  // la pestaña quedó en la página de verificación: no se pide nada
  const afuera = enMercadoLibre("www.mercadolibre.com.ar");
  assert.deepEqual([await afuera.fichas(1), await afuera.lista()], [[frenado], frenado]);
  assert.deepEqual(afuera.pedidos, []);
});

// tests/datos/favoritos.json: cómo responde Zonaprop la lista de favoritos de una cuenta (datos inventados)
const FAVORITOS = JSON.parse(readFileSync(new URL("datos/favoritos.json", AQUI), "utf8"));

// Los extractores en una página de Zonaprop con sesión (cookie sessionId) que responde la lista de favoritos de
// a `limite` por pedido; `responder` cambia la respuesta (por ejemplo, sesión vencida).
function conFavoritos({ cookie = "sessionId=abc%3D1; otra=2", limite = 100, responder = null } = {}) {
  const pedidos = [];
  const ctx = {
    location: { origin: "https://www.zonaprop.com.ar", href: "https://www.zonaprop.com.ar/", host: "www.zonaprop.com.ar" },
    document: { cookie },
    fetch: async (url, opts) => {
      pedidos.push({ url, headers: opts?.headers || {} });
      const off = Number(new URL(url, "https://www.zonaprop.com.ar").searchParams.get("offset"));
      const r = responder?.(off) || {
        status: 200,
        body: JSON.stringify({ paging: { ...FAVORITOS.paging, offset: off, limit: limite }, content: FAVORITOS.content.slice(off, off + limite) }),
      };
      return { status: r.status, url, text: async () => r.body };
    },
    AbortController, URL, setTimeout, clearTimeout, performance, atob, Promise,
  };
  ctx.window = ctx;
  vm.runInNewContext(readFileSync(new URL("../jacaranda/extractors.js", AQUI), "utf8"), ctx);
  return { BD: ctx.window.__BD, pedidos };
}

test("los favoritos de la cuenta de Zonaprop, con los mismos datos que un aviso del listado", async () => {
  const { BD, pedidos } = conFavoritos({ limite: 2 });
  const r = JSON.parse(JSON.stringify(await BD.zp.favorites()));
  assert.equal(r.status, "ok");
  assert.equal(r.total, 3);
  assert.deepEqual(r.items.map(f => [f.id, f.kind]), [["60000001", "PROPERTY"], ["55000002", "UNIT"], ["51000003", "DEVELOPMENT"]]);
  // de a dos: dos pedidos, con la sesión de la cookie
  assert.deepEqual(pedidos.map(p => new URL(p.url, "https://x").searchParams.get("offset")), ["0", "2"]);
  assert.equal(pedidos[0].headers.sessionId, "abc=1");
  const [f] = r.items;
  assert.equal(f.source, "zonaprop");
  assert.equal(f.url, "https://www.zonaprop.com.ar/propiedades/-60000001.html");
  assert.deepEqual([f.price, f.currency, f.expensas, f.expensas_currency], [100000, "USD", 95000, "ARS"]);
  assert.deepEqual([f.ambientes, f.dormitorios, f.banos, f.toilettes, f.cocheras, f.sup_cubierta, f.sup_total], [2, 1, 1, 0, 0, 46, 49]);
  assert.equal(f.antiguedad_raw, "0");
  assert.deepEqual([f.address, f.loc_chain], ["Estomba 2900", ["Coghlan", "Capital Federal"]]);
  assert.equal(f.title, "VTA DPTO 2 AMB CON BALCON COGHLAN");
  assert.equal(f.description, 'Venta departamento 2 ambientes con balcón.\nUnidades "B" al frente.');
  assert.deepEqual(f.features, ["Características » Balcón"]);  // sin los códigos ("Cantidad plantas: 1000019")
  assert.equal(f.photos.length, 2);
  assert.equal(f.photos[0], "https://imgar.zonapropcdn.com/avisos/1/00/60/00/00/01/720x532/1.jpg");
  assert.deepEqual([f.publisher, f.published_at, f.added_at, f.online], ["Inmobiliaria de Prueba", "2026-12-18", "2026-12-19", true]);
  assert.equal(f.lat, null);
});

test("sin sesión o con la sesión vencida, no hay lista", async () => {
  assert.equal((await conFavoritos({ cookie: "otra=2" }).BD.zp.favorites()).status, "sin-sesion");
  const vencida = conFavoritos({ responder: () => ({ status: 401, body: "{}" }) });
  assert.equal((await vencida.BD.zp.favorites()).status, "sin-sesion");
});

// (pasado a JSON: los objetos de la página son de otro "mundo" para assert)
const leer = async x => JSON.parse(JSON.stringify(await x.BD.zp.favorites()));

test("una lista cortada o un error no sirven (sacarían de Jacarandá los que faltan)", async () => {
  // la segunda página falla
  const cortada = conFavoritos({ limite: 2, responder: off => (off ? { status: 500, body: "" } : null) });
  assert.deepEqual(await leer(cortada), { status: "error", error: "http 500" });
  // la segunda página viene vacía aunque dice que hay 3
  const vacia = conFavoritos({ limite: 2, responder: off => (off ? { status: 200, body: JSON.stringify({ paging: { total: 3 }, content: [] }) } : null) });
  assert.deepEqual(await leer(vacia), { status: "error", error: "incompleta" });
  const verificacion = conFavoritos({ responder: () => ({ status: 403, body: "<title>Just a moment</title>" }) });
  assert.deepEqual(await leer(verificacion), { status: "error", error: "challenge" });
});

test("sin favoritos: una lista vacía, que sí sirve", async () => {
  const { BD } = conFavoritos({ responder: () => ({ status: 200, body: JSON.stringify({ paging: { total: 0 }, content: [] }) }) });
  assert.deepEqual(JSON.parse(JSON.stringify(await BD.zp.favorites())), { status: "ok", total: 0, items: [] });
});

test("tests/datos/favoritos-leidos.json (lo que usan las pruebas de Python) es lo que sale de favoritos.json", async () => {
  const leidos = JSON.parse(readFileSync(new URL("datos/favoritos-leidos.json", AQUI), "utf8"));
  assert.deepEqual((await leer(conFavoritos())).items, leidos);
});
