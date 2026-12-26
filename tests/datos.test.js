// Pruebas de la página (node --test tests/).
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { combinarMarcas, grupoDeFicha, leerPrograma, queDicen, ultimaHora } from "../docs/js/datos.js";
import { Indice, pedido } from "../docs/js/indice.js";
import { claveDeArchivo } from "../docs/js/texto.js";

test("el archivo de fichas coincide con publicar.py", () => {
  const casos = { a: "2c", b: "25", "zo:1": "3f", "ar:123": "10", "me:MLA1": "0c" };
  for (const [id, esperado] of Object.entries(casos)) assert.equal(grupoDeFicha(id), esperado);
});

test("se busca por cómo empieza cada palabra", () => {
  const palabras = { a: "airbnb balcon c consumo led philips 1174", b: "melian 3200 ph sum balcones", c: "" };
  const buscar = (texto) => queDicen(palabras, pedido(texto));
  assert.deepEqual(buscar("balc"), ["a", "b"]);
  assert.deepEqual(buscar("sum"), ["b"]);  // no "consumo"
  assert.deepEqual(buscar("c/balcon -sum"), ["a"]);
  assert.deepEqual(buscar("melian 3200"), ["b"]);
  assert.deepEqual(buscar("-ph -"), ["c"]);
});

test("el índice para buscar (el de tests/datos lo arma palabras.py)", () => {
  const indice = new Indice(new Uint8Array(readFileSync(new URL("datos/buscar.bin", import.meta.url))));
  const buscar = (texto) => indice.buscar(pedido(texto));
  assert.deepEqual(buscar("balc"), ["zo:1", "zo:300"]);
  assert.deepEqual(buscar("balcones"), ["zo:300"]);
  assert.deepEqual(buscar("sum"), ["zo:300"]);  // no "consumo"
  assert.deepEqual(buscar("c/balcon -sum"), ["zo:1"]);
  assert.deepEqual(buscar("aviso").length, 300);
  assert.deepEqual(buscar("aviso -balcon").length, 298);
  assert.deepEqual(buscar("45.000"), ["zo:1"]);
  assert.deepEqual(buscar("zzz"), []);
  assert.deepEqual(buscar("balcon zzz"), []);
  assert.deepEqual(buscar("numero299"), ["zo:299"]);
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

test("las direcciones acortadas se arman como en cambios.py", async () => {
  const { expandirDirecciones } = await import("../docs/js/datos.js");
  const pref = ["https://a.com/x/", "https://img.com/"];
  const items = [
    { id: "1", s: [["zonaprop", "0/1.html", 5, "USD"], ["mercadolibre", null, 5, "USD"], ["argenprop", "https://b.com/2", 5, "USD"]], ph: ["1/9/7/", "12/1.jpg", "2.jpg"] },
    { id: "2", ph: ["1/a.jpg"] },
    { id: "3", ph: ["1/a.jpg", "0/b.jpg"] },
  ];
  expandirDirecciones(items, pref);
  assert.deepEqual(items[0].s.map((s) => s[1]), ["https://a.com/x/1.html", null, "https://b.com/2"]);
  assert.deepEqual(items[0].ph, ["https://img.com/9/7/", "12/1.jpg", "2.jpg"]); // el resto no se toca
  assert.deepEqual(items[1].ph, ["https://img.com/a.jpg"]);
  assert.deepEqual(items[2].ph, ["https://img.com/a.jpg", "https://a.com/x/b.jpg"]);
  const viejo = [{ id: "4", s: [["zonaprop", "0/1.html"]] }];
  assert.deepEqual(expandirDirecciones(viejo, undefined), viejo); // lista sin prefijos: igual
});

test("los cambios se aplican solo si son posteriores a la lista guardada", async () => {
  const { aplicarCambios } = await import("../docs/js/datos.js");
  const base = () => ({ items: [{ id: "a", p: 1 }, { id: "b", p: 1 }], entorno: { v: 1 } });
  const cambios = { version: "x", n: 2, quita: [[3, "b"], [1, "z"]], pone: [[2, { id: "a", p: 2 }], [3, { id: "c", p: 1 }]], entorno: [2, { v: 2 }] };
  const desde1 = aplicarCambios(base(), 1, cambios);
  assert.deepEqual(desde1.items, [{ id: "a", p: 2 }, { id: "c", p: 1 }]);
  assert.deepEqual(desde1.entorno, { v: 2 });
  // la de la versión 2 ya tenía el precio nuevo y el entorno: no hay que tocarlos
  const desde2 = aplicarCambios({ items: [{ id: "a", p: 2 }, { id: "b", p: 1 }], entorno: { v: 2 } }, 2, cambios);
  assert.deepEqual(desde2.items, [{ id: "a", p: 2 }, { id: "c", p: 1 }]);
  assert.equal(aplicarCambios(base(), 1, { ...cambios, n: 3 }), null);
});

test("la fecha en que vence el token se guarda en acceso.json (o nada)", async () => {
  const { crearAcceso, cambiarToken, validarVencimiento } = await import("../docs/js/cifrado.js");
  assert.equal(validarVencimiento(""), "");
  assert.equal(validarVencimiento("2027-03-21"), "2027-03-21");
  assert.equal(validarVencimiento("nunca"), "nunca");
  assert.throws(() => validarVencimiento("2027-02-30"), /Revisá la fecha/);
  const token = "github_pat_" + "A".repeat(60);
  const acceso = await crearAcceso({ token, repoDatos: "a/b", repoSitio: "a/c", usuarios: [], tokenVence: "2027-03-21" });
  assert.equal(acceso.token_vence, "2027-03-21");
  await cambiarToken(acceso, crypto.getRandomValues(new Uint8Array(32)), token, "");
  assert.ok(!("token_vence" in acceso));
});
