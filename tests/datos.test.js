// Pruebas de la página (node --test tests/).
import { test } from "node:test";
import assert from "node:assert/strict";
import { combinarMarcas, escribirPrograma, grupoDeFicha, leerPrograma } from "../docs/js/datos.js";
import { claveDeArchivo } from "../docs/js/texto.js";

test("el archivo de fichas coincide con publicar.py", () => {
  const casos = { a: "2c", b: "25", "zo:1": "3f", "ar:123": "10", "me:MLA1": "0c" };
  for (const [id, esperado] of Object.entries(casos)) assert.equal(grupoDeFicha(id), esperado);
});

test("la clave de un perfil es como slugify en Python", () => {
  assert.equal(claveDeArchivo("Matías"), "matias");
  assert.equal(claveDeArchivo("  Ñandú Pérez "), "nandu-perez");
});

test("la búsqueda automática se lee y se cambia en el flujo", () => {
  const flujo = 'on:\n  schedule:\n    - cron: "0 12 * * *"\n  workflow_dispatch:\n';
  assert.deepEqual(leerPrograma(flujo), { supported: true, enabled: true, hora: "09:00" });
  const apagado = escribirPrograma(flujo, false, "07:30");
  assert.deepEqual(leerPrograma(apagado), { supported: true, enabled: false, hora: "07:30" });
  assert.match(apagado, /# - cron: "30 10 \* \* \*"/);
  assert.deepEqual(leerPrograma(escribirPrograma(apagado, true, "23:05")), { supported: true, enabled: true, hora: "23:05" });
  assert.throws(() => escribirPrograma(flujo, true, "25:00"));
});

test("al combinar marcas gana la cambiada más tarde", () => {
  const propias = { "zo:1": { fav: 1, updated: "2026-12-03T10:00:00" }, "zo:2": { updated: "2026-12-03T09:00:00" } };
  const ajenas = { "zo:1": { discard: 1, updated: "2026-12-03T09:00:00" }, "zo:2": { fav: 1, updated: "2026-12-03T11:00:00" }, "zo:3": { fav: 1 } };
  const res = combinarMarcas(propias, ajenas);
  assert.deepEqual(res["zo:1"], propias["zo:1"]);
  assert.deepEqual(res["zo:2"], ajenas["zo:2"]);
  assert.ok(res["zo:3"]);
});
