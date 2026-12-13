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
const ficha = async (html, url) => JSON.parse(JSON.stringify(await extractores(html).zp.detail(url)));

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
