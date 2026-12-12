// Pruebas de la página (node --test tests/).
import { test } from "node:test";
import assert from "node:assert/strict";
import { combinarMarcas, grupoDeFicha, leerPrograma, ultimaHora } from "../docs/js/datos.js";
import { claveDeArchivo } from "../docs/js/texto.js";

test("el archivo de fichas coincide con publicar.py", () => {
  const casos = { a: "2c", b: "25", "zo:1": "3f", "ar:123": "10", "me:MLA1": "0c" };
  for (const [id, esperado] of Object.entries(casos)) assert.equal(grupoDeFicha(id), esperado);
});

test("la clave de un perfil es como slugify en Python", () => {
  assert.equal(claveDeArchivo("Matías"), "matias");
  assert.equal(claveDeArchivo("  Ñandú Pérez "), "nandu-perez");
});

test("la búsqueda automática se lee de los ajustes", () => {
  assert.deepEqual(leerPrograma({}), { supported: true, enabled: true, hora: "09:00" });
  assert.deepEqual(leerPrograma({ programa: { activo: false, hora: "21:30" } }), { supported: true, enabled: false, hora: "21:30" });
  assert.deepEqual(leerPrograma({ programa: { hora: "25:00" } }), { supported: true, enabled: true, hora: "09:00" });
});

test("al combinar marcas gana la cambiada más tarde", () => {
  const propias = { "zo:1": { fav: 1, updated: "2026-12-03T10:00:00" }, "zo:2": { updated: "2026-12-03T09:00:00" } };
  const ajenas = { "zo:1": { discard: 1, updated: "2026-12-03T09:00:00" }, "zo:2": { fav: 1, updated: "2026-12-03T11:00:00" }, "zo:3": { fav: 1 } };
  const res = combinarMarcas(propias, ajenas);
  assert.deepEqual(res["zo:1"], propias["zo:1"]);
  assert.deepEqual(res["zo:2"], ajenas["zo:2"]);
  assert.ok(res["zo:3"]);
});

test("la última hora programada es la de Buenos Aires", () => {
  // 11/12/2026 08:00 en Buenos Aires = 11:00 UTC: las 09:00 de hoy todavía no llegaron
  assert.equal(new Date(ultimaHora("09:00", Date.UTC(2026, 11, 11, 11))).toISOString(), "2026-12-10T12:00:00.000Z");
  // a las 09:30 de Buenos Aires ya pasaron
  assert.equal(new Date(ultimaHora("09:00", Date.UTC(2026, 11, 11, 12, 30))).toISOString(), "2026-12-11T12:00:00.000Z");
  // 22:00 en Buenos Aires ya es el día siguiente en UTC
  assert.equal(new Date(ultimaHora("21:30", Date.UTC(2026, 11, 12, 1))).toISOString(), "2026-12-12T00:30:00.000Z");
});
