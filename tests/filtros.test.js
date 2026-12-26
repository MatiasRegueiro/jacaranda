// Pruebas de los filtros: los guardados, por qué algo queda afuera y cómo van en la dirección.
import assert from "node:assert/strict";
import test from "node:test";
import { cargar, plano } from "./cargar.mjs";

// ---------------------------------------------------------------------------
// Filtros guardados
// ---------------------------------------------------------------------------

test("de los filtros guardados queda solo lo que se usa", () => {
  const { normalizeState } = cargar(["defaultState", "mapaNuevo", "normalizeState"]);
  const st = plano(normalizeState({ tri: { "b:Palermo": 2 }, wiz: 1, yaNoExiste: { a: 1 }, mapa: { base: "Satélite" } }));
  assert.deepEqual([st.tri, st.wiz, "yaNoExiste" in st], [{ "b:Palermo": 2 }, 1, false]);
  assert.deepEqual([st.mapa.base, st.mapa.capas], ["Satélite", []]);
});

test("filtros guardados rotos no rompen la página", () => {
  const { normalizeState } = cargar(["defaultState", "mapaNuevo", "normalizeState"]);
  const st = plano(normalizeState({ v: 2, presets: [null, { name: 3 }, { name: "ok", f: {} }], sold: "raro", compare: "x" }));
  assert.deepEqual(st.presets.map((p) => p.name), ["ok"]);
  assert.equal(st.sold, "show");
  assert.deepEqual(st.compare, []);
  assert.equal(plano(normalizeState(null)).sort, "score");
});

// ---------------------------------------------------------------------------
// Por qué un favorito queda fuera de los filtros
// ---------------------------------------------------------------------------
const ENTREGA = ["entregaDe", "entregaTxt", "entregaRango", "mesAnio", "MESES", "enObra", "pozoDudoso"];

test("la entrega: solo los que están en obra, y se suma a los años", () => {
  const S = { state: { price: {}, noPrice: "show", unknown: false, supc: {}, supt: {}, antig: {}, entrega: {}, useDesc: true, rng: {}, tri: {}, marks: "all", hideDiscarded: true }, marks: {} };
  const f = cargar(["evaluate", "SIN_PUNTAJE", "compile", "SIN_MARCAS", "markFor", "totalPrice", "inRange", "fmt", "NUM", "rangeTxt", "priceTxt", "lower1", "unkWhy", "antigWhy", ...ENTREGA, "dimShown", "dimWhy",
    "listTxt", "listY", "RANGES", "cocheras", "DIMS", "ANT", "antBucket"], { S, ORIENT: {}, MODO: {}, NIVEL: {} });
  const obra = (po) => ({ u: ["a"], f: {}, eo: "En construcción", an: 0, po });
  const x = {
    marzo: obra("Marzo 2027"), junio: obra("Junio 2027"), anio: obra("2027"), sinFecha: obra(null), usado: { u: ["a"], f: {}, eo: "Terminado", an: 8 },
    nuevo: { u: ["a"], f: {}, eo: "Terminado", an: 0 }, parece: { u: ["a"], f: {}, eo: "Terminado", an: 0, ob: "Entrega marzo 2027", po: "Marzo 2027" },
  };
  const quedan = (cambios) => {
    Object.assign(S.state, { antig: {}, entrega: {}, tri: {}, unknown: false }, cambios);
    const C = f.compile();
    return Object.keys(x).filter((k) => f.evaluate(x[k], C, {})).join(" ");
  };
  const POZO = "an:En pozo o en construcción";
  assert.equal(quedan({}), "marzo junio anio sinFecha usado nuevo parece");
  assert.equal(quedan({ entrega: { max: 202703 } }), "marzo parece");
  assert.equal(quedan({ entrega: { min: 202704, max: 202712 } }), "junio anio");  // (el que dice solo el año, diciembre)
  assert.equal(quedan({ entrega: { min: 202703, max: 202703 } }), "marzo parece");
  assert.equal(quedan({ entrega: { max: 202703 }, unknown: true }), "marzo sinFecha parece");
  // con los años o con otra opción, se suman; con "en pozo o en construcción", manda la fecha
  assert.equal(quedan({ entrega: { max: 202703 }, antig: { max: 10 } }), "marzo usado nuevo parece");
  assert.equal(quedan({ entrega: { max: 202703 }, tri: { "an:A estrenar": 2 } }), "marzo nuevo parece");
  assert.equal(quedan({ entrega: { max: 202703 }, tri: { [POZO]: 2 } }), "marzo parece");
  assert.equal(quedan({ entrega: { max: 202703 }, tri: { "an:A estrenar, pero parece pozo": -1 } }), "marzo");
  // sin fecha elegida, como siempre
  assert.equal(quedan({ antig: { max: 10 } }), "usado nuevo parece");
  assert.equal(quedan({ antig: { max: 10 }, tri: { [POZO]: 2 } }), "marzo junio anio sinFecha usado nuevo parece");
  // por qué queda afuera
  Object.assign(S.state, { antig: { max: 5 }, entrega: { max: 202703 }, tri: {} });
  const why = [];
  f.evaluate(x.junio, f.compile(), {}, why);
  f.evaluate(x.sinFecha, f.compile(), {}, why);
  f.evaluate(x.usado, f.compile(), {}, why);
  assert.deepEqual([...why], ["Entrega: 06/2027 (filtro: hasta 5 años o entrega hasta 03/2027)", "Está en obra (filtro: hasta 5 años o entrega hasta 03/2027)", "Antigüedad: 8 años (filtro: hasta 5 años o entrega hasta 03/2027)"]);
});

test("fuera de tus filtros: cada filtro que no cumple, con su valor", () => {
  const S = {
    state: {
      price: { min: 95000, max: 115000 }, noPrice: "show", unknown: false, supc: {}, supt: {}, antig: {}, entrega: {}, useDesc: true,
      rng: { am: { min: 2, max: null }, do: {}, ba: {}, co: {} }, tri: {}, marks: "all", hideDiscarded: true,
    },
    marks: {}, meta: { features: [{ key: "balcon", label: "Balcón" }, { key: "sum", label: "SUM" }, { key: "lavadero", label: "Lavadero" }] },
  };
  const f = cargar(["evaluate", "SIN_PUNTAJE", "compile", "SIN_MARCAS", "markFor", "totalPrice", "inRange", "fmt", "NUM", "rangeTxt", "priceTxt", "lower1", "unkWhy",
    "antigWhy", ...ENTREGA, "dimShown", "dimWhy", "listTxt", "listY", "featLabel", "RANGES", "cocheras", "DIMS", "ANT", "antBucket"], {
    S, ORIENT: {}, MODO: {}, NIVEL: {},
  });
  S.state.tri = { "b:Palermo": 2, "b:Belgrano": 2, "f:balcon": 2, "f:sum": 2, "f:lavadero": -1 };
  const x = { u: ["zo:1"], p: 130000, am: 1, b: "Coghlan", f: { balcon: -1, lavadero: 1 } };
  const C = f.compile();
  assert.equal(f.evaluate(x, C, {}), null);  // (sin why: no la cumple y listo)
  const why = [];
  f.evaluate(x, C, {}, why);
  assert.deepEqual([...why], [
    "Precio: USD 130.000 (filtro: USD 95.000 a 115.000)",
    "Ambientes: 1 (filtro: 2 o más)",
    "Barrio: Coghlan (filtro: Palermo y Belgrano)",
    "No tiene balcón",
    "No dice que tenga SUM",  // (las siglas no pasan a minúsculas)
    "Tiene lavadero (lo sacaste)",
  ]);
  // uno que cumple todo no tiene por qué
  const bien = { u: ["zo:2"], p: 100000, am: 2, b: "Palermo", f: { balcon: 1, sum: 1 } };
  const ok = [];
  assert.ok(f.evaluate(bien, C, {}, ok));
  assert.deepEqual([...ok], []);
});

// ---------------------------------------------------------------------------
// Los filtros en la dirección (rutas.js)
// ---------------------------------------------------------------------------
function rutas() {
  return cargar(["filtrosAParams", "filtrosDeParams", "zonaATexto", "zonaDeTexto", "ZONA_MAX", "defaultState", "mapaNuevo", "normalizeState", "PRESET_SKIP", "DIM_PARAM", "PARAM_DIM",
    "nombreDe", "FILTROS_URL", "leer", "poner", "numero", "PARAMS_DE_FILTROS", "soloFiltros"], { URLSearchParams });
}

test("los filtros van a la dirección y vuelven iguales", () => {
  const f = rutas();
  const st = f.defaultState();
  st.price = { min: null, max: 120000 };
  st.rng.am = { min: 2, max: 3 };
  st.entrega = { min: 202701, max: 202703 };
  st.tri = { "b:Palermo": 2, "b:Belgrano": 1, "f:balcon": 2, "f:cochera": -1, "an:A estrenar, pero parece pozo": -1 };
  st.useDesc = false;
  st.sort = "price";
  st.near = { lat: -34.58, lng: -58.43, label: "Plaza Serrano", q: "Plaza Serrano", r: 800 };
  st.zona = [[-58.43, -34.58], [-58.42, -34.58], [-58.42, -34.5912]];
  st.presets = [{ id: "p1", name: "Mío", f: {} }];
  const p = f.filtrosAParams(st);
  assert.equal(p.get("precio"), "-120000");
  assert.equal(p.get("ambientes"), "2-3");
  assert.equal(p.get("entrega"), "202701-202703");
  assert.deepEqual([p.getAll("barrio"), p.getAll("barrio-deseable")], [["Palermo"], ["Belgrano"]]);
  assert.deepEqual([p.getAll("con"), p.getAll("sin"), p.getAll("antiguedad-excluida")], [["balcon"], ["cochera"], ["A estrenar, pero parece pozo"]]);
  assert.doesNotMatch(p.toString(), /%7E/);  // nada que se lea raro
  assert.equal(p.get("usar-descripcion"), "0");
  assert.ok(!p.has("vista") && !p.has("presets"));
  // de texto y de vuelta: lo mismo (y lo que no es filtro sale de la base)
  const vuelta = f.filtrosDeParams(new URLSearchParams(p.toString()), { ...f.defaultState(), presets: st.presets, view: "map" });
  for (const k of ["price", "rng", "entrega", "tri", "useDesc", "sort", "presets"]) assert.deepEqual(plano(vuelta[k]), plano(st[k]), k);
  assert.equal(vuelta.view, "map");
  assert.deepEqual(plano(vuelta.near), plano(st.near));
  assert.deepEqual(plano(vuelta.zona), plano(st.zona));
  for (const rota of ["x", "1_2*3_4", "1_2*3_4*5"]) assert.equal(f.filtrosDeParams(new URLSearchParams({ dibujo: rota })).zona, null, rota);
  // sin filtros en la dirección: nada que aplicar
  assert.equal(f.filtrosDeParams(new URLSearchParams("ayuda=uso")), null);
  assert.equal(f.filtrosAParams(f.defaultState()).toString(), "");
});
