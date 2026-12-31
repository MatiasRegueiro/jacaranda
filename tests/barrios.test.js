// Las páginas de precios por barrio y «¿Dónde me alcanza?»: el mapa de colores y las cuentas.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { cargar, plano } from "./cargar.mjs";
import { PAGINAS } from "../herramientas/paginas.mjs";

const datos = (f) => JSON.parse(readFileSync(new URL(`../docs/datos/${f}`, import.meta.url), "utf8"));
const DIBUJO = datos("barrios.json").barrios, INFORME = datos("precios-m2.json"), SERIES = datos("m2-historia.json");
const NUM = new Intl.NumberFormat("es-AR"), fmt = (n) => NUM.format(Math.round(n)), esc = (s) => s;

test("los 48 barrios: los mismos nombres en el dibujo, el informe, la búsqueda y las páginas", () => {
  const { direccionDe } = cargar(["direccionDe"]);
  const nombres = DIBUJO.map((b) => b.nombre).sort();
  assert.equal(nombres.length, 48);
  assert.deepEqual(INFORME.barrios.map((b) => b.barrio).sort(), nombres);
  const lugares = readFileSync(new URL("../jacaranda/lugares.py", import.meta.url), "utf8");
  const comunas = Object.fromEntries([.../COMUNA_DE = \{[\s\S]*?\n\}/.exec(lugares)[0].matchAll(/"([^"]+)": (\d+)/g)].map((m) => [m[1], Number(m[2])]));
  assert.deepEqual(Object.fromEntries(DIBUJO.map((b) => [b.nombre, b.comuna])), comunas);
  const rutas = new Set(PAGINAS.map((p) => `/${p.ruta}/`));
  assert.deepEqual(nombres.filter((n) => !rutas.has(direccionDe(n))), []);
  assert.equal(direccionDe("Villa del Parque"), "/precios/villa-del-parque/");
  assert.equal(direccionDe("Núñez"), "/precios/nunez/");
  // los vecinos, de los dos lados
  const de = new Map(DIBUJO.map((b) => [b.nombre, b]));
  for (const b of DIBUJO) {
    assert.ok(b.vecinos.length, b.nombre);
    for (const v of b.vecinos) assert.ok(de.get(v)?.vecinos.includes(b.nombre), `${b.nombre} y ${v}`);
  }
});

test("los colores del mapa: cinco grupos con la misma cantidad de barrios", () => {
  const { enQuintos } = cargar(["enQuintos"]);
  const q = enQuintos([10, 20, 30, 40, 50, 60, 70, 80, 90, 100, null]);
  assert.deepEqual([10, 29, 30, 50, 90, 100, null].map(q.clase), ["q0", "q0", "q1", "q2", "q4", "q4", "sin"]);
  assert.deepEqual(plano(q.refs(fmt)), [["q0", "10 a 29"], ["q1", "30 a 49"], ["q2", "50 a 69"], ["q3", "70 a 89"], ["q4", "90 o más"], ["sin", "Sin dato"]]);
  const real = INFORME.barrios.map((b) => b.m2 ?? null), clases = enQuintos(real), n = {};
  for (const v of real) n[clases.clase(v)] = (n[clases.clase(v)] || 0) + 1;
  assert.ok(Object.values(n).every((c) => c >= 9 && c <= 10), JSON.stringify(n));
});

test("el dibujo: cada barrio lleva a su página y el elegido se marca", () => {
  const { mapaBarriosHTML } = cargar(["direccionDe", "mapaBarriosHTML"], { esc, BARRIOS: { ancho: 1000, alto: 1106, lista: DIBUJO } });
  const svg = mapaBarriosHTML((n) => ({ clase: "gris", tip: `USD de ${n}` }), { titulo: "Dónde queda Palermo", elegido: "Palermo" });
  assert.equal([...svg.matchAll(/<a href="\/precios\/[a-z-]+\/"/g)].length, 48);
  assert.match(svg, /<a href="\/precios\/palermo\/" tabindex="-1"><path class="gris elegido"/);
  assert.match(svg, /data-tip="<b>Núñez<\/b><br>USD de Núñez"/);
  assert.match(svg, /<span class="sr">Dónde queda Palermo\. Los valores están en la tabla\.<\/span><svg [^>]+ aria-hidden="true">/);  // (los lectores de pantalla leen la tabla)
  assert.match(svg, /<text class="q4 grande"[^>]*><tspan[^>]+>Palermo<\/tspan>/);
  assert.match(svg, />Villa<\/tspan><tspan[^>]+>Crespo</);  // en dos renglones
});

// «¿Dónde me alcanza?», con los datos de verdad
function alcanza(D, avisos = null) {
  const f = cargar(["METROS", "D", "paraElDepto", "precioDeReferencia", "sirve", "resultados", "linkAlBuscador", "EV", "evSeries", "evPct", "evStats",
    "GASTOS_DEF", "LUGAR", "gastosDefaults", "isoDate", "todayISO", "leerValores", "ownGastos", "gastosParams", "pctOf", "sellosTodo", "calcGastos", "dec"], {
    M2: { ref: INFORME }, BARRIOS: { lista: DIBUJO }, AVISOS: avisos, DIA: { dolar: { venta: 1500 } }, store: () => null, fmt, URLSearchParams,
  });
  f.EV.data = { oficial: SERIES };
  Object.assign(f.D, D);
  return f;
}

test("lo que queda para el departamento: el presupuesto menos los gastos de compra", () => {
  const f = alcanza({});
  assert.equal(f.paraElDepto(100000, false), 100000);
  for (const total of [50000, 100000, 400000]) {
    const neto = f.paraElDepto(total, true), con = (p) => p + f.calcGastos(p, f.gastosParams(), "caba").total;
    assert.ok(con(neto) <= total && con(neto + 2) > total, `${total}: ${neto}`);
  }
});

test("en qué barrios alcanza, con los precios de referencia", () => {
  const f = alcanza({ ambientes: 2, metros: 40, estado: "u", fuente: "referencia" }), rs = f.resultados(100000);
  assert.equal(rs.length, 48);
  for (const r of rs.filter((x) => x.m2)) {
    assert.equal(r.metros, Math.floor(100000 / r.m2), r.nombre);
    assert.equal(r.clase, r.metros >= 40 ? "si" : r.metros >= 36 ? "justo" : "no", r.nombre);
  }
  // del más grande al más chico; con más plata alcanza en más barrios
  assert.ok(rs.every((r, i) => !i || (rs[i - 1].metros ?? -1) >= (r.metros ?? -1)));
  const cuantos = (neto) => f.resultados(neto).filter((r) => r.clase === "si").length;
  assert.ok(cuantos(60000) < cuantos(100000) && cuantos(100000) < cuantos(200000));
  // el promedio del instituto para ese tipo; si no hay, la mediana del informe
  assert.equal(f.precioDeReferencia("Palermo").viene, "instituto");
  assert.ok(DIBUJO.some((b) => f.precioDeReferencia(b.nombre)?.viene === "informe"));
  assert.equal(f.precioDeReferencia("Ningún lado"), null);
});

test("en qué barrios alcanza, con los avisos de Jacarandá", () => {
  const x = { b: "Almagro", p: 90000, am: 2, sc: 42, an: 30 };
  const avisos = [x, { ...x, sc: null, st: 45 }, { ...x, an: null }, { ...x, eo: "En construcción" }, { ...x, sc: 40 }, { ...x, p: 120000 }, { ...x, am: 3 }, { ...x, sc: 35 }, { ...x, an: 0 }, { ...x, gn: 1 }, { ...x, p: null }, { ...x, b: "Boedo" }];
  const f = alcanza({ ambientes: 2, metros: 40, estado: "u", fuente: "avisos" }, avisos);
  assert.deepEqual(plano(f.resultados(100000).filter((r) => r.n)), [{ nombre: "Almagro", n: 2, clase: "justo" }, { nombre: "Boedo", n: 1, clase: "justo" }]);
  assert.equal(alcanza({ ambientes: 2, metros: 40, estado: "e", fuente: "avisos" }, avisos).resultados(100000)[0].n, 1);
});

test("el link al buscador lleva los mismos filtros", () => {
  const f = alcanza({ ambientes: 2, metros: 40, estado: "e" }), q = new URL(f.linkAlBuscador("Villa Crespo", 92000), "https://x").searchParams;
  assert.deepEqual(Object.fromEntries(q), { barrio: "Villa Crespo", precio: "-92000", ambientes: "2-2", cubierta: "40-", anios: "0-0" });
});

test("los precios que leyó la búsqueda, encima de los que trae la página", () => {
  const guardado = {}, M2 = { ref: null };
  const { mercadoAlDia, recordarMercado } = cargar(["mercadoAlDia", "recordarMercado", "MESES", "dataDate"], { M2, store: (k, v) => { guardado[k] = v; } });
  const hoy = { fecha: "3 de enero de 2030", caba: { m2: 2700 }, por_ambientes: [], barrios: { Palermo: [3600, 215000, 11000] } };
  const r = mercadoAlDia(INFORME, hoy), de = (x, b) => x.barrios.find((y) => y.barrio === b);
  assert.equal(r.fecha, "3 de enero de 2030");
  assert.deepEqual([r.caba.m2, r.caba.anios2, r.por_ambientes.length], [2700, INFORME.caba.anios2, 4]);
  assert.deepEqual(plano(de(r, "Palermo")), { ...de(INFORME, "Palermo"), m2: 3600, precio: 215000, avisos: 11000 });
  assert.deepEqual(plano(de(r, "Boedo")), de(INFORME, "Boedo"));  // (ese día no estaba)
  // sin nada, o más viejos que los de la página: quedan estos
  assert.equal(mercadoAlDia(INFORME, null), INFORME);
  assert.equal(mercadoAlDia(INFORME, { ...hoy, fecha: "2 de diciembre de 2026" }), INFORME);
  // al leer tus datos quedan para la próxima página
  M2.ref = INFORME;
  recordarMercado({});
  assert.deepEqual(guardado, {});
  recordarMercado({ m2_mercado: hoy });
  assert.deepEqual([JSON.parse(guardado.m2Mercado).fecha, M2.ref.fecha], ["3 de enero de 2030", "3 de enero de 2030"]);
});
