// La caja que entiende frases (docs/js/app/frases.js): qué filtros salen de lo que se escribe.
import assert from "node:assert/strict";
import test from "node:test";
import { cargar, plano } from "./cargar.mjs";

const FEATURES = [
  ["apto_credito", "Apto crédito"], ["mascotas", "Permite mascotas"], ["luminoso", "Luminoso"], ["balcon", "Balcón"], ["terraza", "Terraza"], ["patio", "Patio"], ["jardin", "Jardín"], ["cochera", "Cochera"], ["ascensor", "Ascensor"],
  ["pileta", "Pileta"], ["parrilla", "Parrilla"], ["sum", "SUM"], ["aire", "Aire acondicionado"], ["lavarropas", "Conexión para lavarropas"], ["seguridad", "Seguridad o vigilancia"], ["baulera", "Baulera"], ["horno", "Horno"], ["solo_anafe", "Solo anafe (sin horno)"],
].map(([key, label]) => ({ key, label }));
const S = {
  meta: { features: FEATURES, barrios: ["Palermo", "Belgrano", "Coghlan", "Núñez", "Villa Crespo", "Villa Urquiza"], barrios_resto: ["Parque Chas", "Villa del Parque", "Caballito", "La Boca"], partidos: ["Vicente López", "San Isidro"] },
  counts: { zo: { "Palermo Soho": 9, "Barrio Norte": 4, Once: 2, "Villa del Parque": 1 } },
};
const NUM = new Intl.NumberFormat("es-AR");
const NOMBRES = ["NUMEROS", "N", "PLATA", "HASTA", "enNumero", "enPlata", "rangoTxt", "precioFrase", "marcar", "poneRango", "deCantidad", "CERCANIAS", "LUGARES_CERCA", "CERCA_OPTS", "cerca", "publicados", "RUMBOS", "TIPOS", "ANT_OBRA", "metros", "EN_M2", "REGLAS_FRASE",
  "gastoExpensas", "entregaFrase", "entregaRango", "mesAnio", "precio", "OTRAS_PALABRAS", "RELLENO", "escRe", "lugaresDeFrase", "leerFrase", "esFrase", "tambienTexto", "fold", "lower1"];
const f = cargar(NOMBRES, {
  S, fmt: (n) => NUM.format(Math.round(n)),
  MESES: ["enero", "febrero", "marzo", "abril", "mayo", "junio", "julio", "agosto", "septiembre", "octubre", "noviembre", "diciembre"],
  DIMS: { tp: { fmt: (v) => ({ s: "Subte", t: "Tren" })[v] }, pv: { fmt: () => "Plaza o parque" }, es: { fmt: (v) => ({ p: "Primaria" })[v] } },
});
// Los filtros que quedan, sin lo vacío
function filtros(texto) {
  const st = { tri: {}, rng: {}, price: {}, supc: {}, supt: {}, antig: {} }, { partes, resto } = f.leerFrase(texto);
  for (const p of partes) p.hacer(st);
  const limpio = JSON.parse(JSON.stringify(st, (k, v) => (v === null || (typeof v === "object" && !Object.keys(v).length) ? undefined : v)));
  for (const k of Object.keys(limpio)) if (typeof limpio[k] === "object" && !Object.keys(limpio[k]).length) delete limpio[k];
  return { ...limpio, ...(resto.length ? { resto: plano(resto) } : {}) };
}

test("la frase del plan", () => {
  const texto = "3 ambientes en Palermo hasta 120 mil con balcón";
  assert.deepEqual(filtros(texto), { rng: { am: { min: 3, max: 3 } }, tri: { "b:Palermo": 2, "f:balcon": 2 }, price: { max: 120000 } });
  assert.deepEqual(plano(f.leerFrase(texto).partes.map((p) => p.txt)), ["3 ambientes", "Palermo", "hasta USD 120.000", "Balcón"]);
  assert.equal(f.esFrase(f.leerFrase(texto)), true);
});

test("precios, como se escriben", () => {
  for (const [t, price] of [
    ["hasta 120.000", { max: 120000 }], ["hasta usd 120000", { max: 120000 }], ["hasta 120k", { max: 120000 }], ["menos de 100 lucas", { max: 100000 }], ["hasta 120", { max: 120000 }],
    ["entre 80 y 120 mil", { min: 80000, max: 120000 }], ["de 80.000 a 95.000 dolares", { min: 80000, max: 95000 }], ["desde 70 mil hasta 90 mil", { min: 70000, max: 90000 }],
    ["más de 60 mil", { min: 60000 }], ["80 a 100 mil", { min: 80000, max: 100000 }], ["80.000 - 95.000", { min: 80000, max: 95000 }], ["95 mil dólares", { max: 95000 }], ["hasta 1,2 millones", { max: 1200000 }], ["USD 110.000", { max: 110000 }],
  ]) assert.deepEqual(filtros(t), { price }, t);
  assert.deepEqual(filtros("expensas hasta 90 mil"), { expmax: 90000 });
  assert.deepEqual(filtros("hasta 100 mil con expensas de hasta $ 80.000"), { price: { max: 100000 }, expmax: 80000 });
  assert.deepEqual(filtros("hasta 90 mil de expensas"), { expmax: 90000 });
  assert.deepEqual(filtros("expensas menores a 150000"), { expmax: 150000 });
});

test("ambientes, dormitorios, metros y antigüedad", () => {
  for (const [t, res] of [
    ["monoambiente", { rng: { am: { min: 1, max: 1 } } }], ["mono", { rng: { am: { min: 1, max: 1 } } }], ["mínimo 45 m2 cubiertos, máximo 60", { supc: { min: 45, max: 60 } }], ["de 40 m2 a 60 m2", { supc: { min: 40, max: 60 } }],
    ["45 m2 máximo 90 mil", { supc: { min: 45 }, price: { max: 90000 } }], ["2 o 3 ambientes", { rng: { am: { min: 2, max: 3 } } }], ["2 a 4 amb", { rng: { am: { min: 2, max: 4 } } }], ["tres ambientes o más", { rng: { am: { min: 3 } } }],
    ["más de 2 ambientes", { rng: { am: { min: 3 } } }], ["dos dormitorios y 2 baños", { rng: { do: { min: 2, max: 2 }, ba: { min: 2, max: 2 } } }],
    ["40 m²", { supc: { min: 40 } }], ["de 40 a 60 metros", { supc: { min: 40, max: 60 } }], ["más de 50 metros cuadrados totales", { supt: { min: 50 } }], ["hasta 45 m2", { supc: { max: 45 } }],
    ["hasta 20 años", { antig: { max: 20 } }], ["menos de 10 años de antigüedad", { antig: { max: 10 } }], ["a estrenar", { tri: { "an:A estrenar": 2 } }], ["en pozo", { tri: { "an:En pozo": 2 } }],
    ["en preventa", { tri: { "an:En pozo": 2 } }], ["en pozo o en construcción", { tri: { "an:En pozo": 2, "an:En construcción": 2 } }], ["en obra", { tri: { "an:En pozo": 2, "an:En construcción": 2 } }],
  ]) assert.deepEqual(filtros(t), res, t);
  assert.deepEqual(filtros("que no sea de pozo"), { tri: { "an:En pozo": -1, "an:En construcción": -1, "an:A estrenar, pero parece pozo": -1 } });
  assert.equal(filtros("usado").tri["an:A estrenar"], -1);
});

test("lugares: varios, zonas, con otro nombre o para sacar", () => {
  assert.deepEqual(filtros("Palermo, Belgrano o Coghlan"), { tri: { "b:Palermo": 2, "b:Belgrano": 2, "b:Coghlan": 2 } });
  assert.deepEqual(filtros("en Palermo Soho"), { tri: { "zo:Palermo Soho": 2 } });
  assert.deepEqual(filtros("urquiza y nuñez"), { tri: { "b:Villa Urquiza": 2, "b:Núñez": 2 } });
  assert.deepEqual(filtros("parque chas"), { tri: { "b:Parque Chas": 2 } });  // no es «un parque»
  assert.deepEqual(filtros("en Villa del Parque"), { tri: { "b:Villa del Parque": 2 } });  // barrio, aunque haya una zona igual
  assert.deepEqual(filtros("en vicente lópez, menos san isidro"), { tri: { "b:Vicente López": 2, "b:San Isidro": -1 } });
  assert.deepEqual(filtros("no en palermo"), { tri: { "b:Palermo": -1 } });
  assert.deepEqual(filtros("que no sea en Belgrano"), { tri: { "b:Belgrano": -1 } });
});

test("características: con, sin y si se puede", () => {
  assert.deepEqual(filtros("con balcón, cochera si se puede y sin pileta"), { tri: { "f:balcon": 2, "f:cochera": 1, "f:pileta": -1 } });
  assert.deepEqual(filtros("luminoso, apto crédito, que tenga aire y garage"), { tri: { "f:luminoso": 2, "f:apto_credito": 2, "f:aire": 2, "f:cochera": 2 } });
  assert.deepEqual(filtros("sin ascensor ni pileta"), { tri: { "f:ascensor": -1, "f:pileta": -1 } });
  assert.deepEqual(filtros("cerca del subte y de una plaza en calle tranquila").tri, { "tp:s": 2 });
  assert.deepEqual(filtros("a 300 metros del subte"), { tri: { "tp:s": 2 }, cercaR: 300 });
  assert.deepEqual(filtros("a cuatro cuadras de una plaza"), { tri: { "pv:pv": 2 }, cercaR: 500 });
  assert.equal(filtros("calle tranquila").maxNoise, 70);
  assert.deepEqual(filtros("que acepte mascotas"), { tri: { "f:mascotas": 2 } });
  assert.deepEqual(filtros("publicados esta semana"), { pub: 7 });
  assert.deepEqual(filtros("bajó de precio, más barato que parecidos"), { onlyDrop: true, onlyDeal: true });
  assert.deepEqual(filtros("contrafrente orientación norte"), { tri: { "di:Contrafrente": 2, "or:N": 2 } });
});

test("para cuándo se entrega", () => {
  for (const [texto, min, max] of [
    ["entrega hasta marzo de 2027", null, 202703], ["que se entregue antes de 03/2027", null, 202703], ["entrega marzo 2027", 202703, 202703], ["con entrega en 2027", 202701, 202712],
    ["posesión desde junio 2028", 202806, null], ["entrega estimada para 12/2026", 202612, 202612], ["fecha de entrega: 2028", 202801, 202812],
  ]) {
    const r = filtros(texto);
    assert.deepEqual([r.entrega.min ?? null, r.entrega.max ?? null, r.resto], [min, max, undefined], texto);
  }
  // no se confunde con la plata
  assert.deepEqual(filtros("en construcción hasta 120 mil, entrega hasta 03/2027"), { tri: { "an:En construcción": 2 }, price: { max: 120000 }, entrega: { max: 202703 } });
});

test("una frase larga, como la diría alguien", () => {
  assert.deepEqual(filtros("Busco un depto de 2 ambientes en Villa Crespo o Palermo, de 40 m2 o más, entre 80 y 110 mil dólares, luminoso y con balcón."), {
    rng: { am: { min: 2, max: 2 } }, tri: { "b:Villa Crespo": 2, "b:Palermo": 2, "f:luminoso": 2, "f:balcon": 2 }, supc: { min: 40 }, price: { min: 80000, max: 110000 },
  });
});

test("lo que no se reconoce se sigue buscando como texto", () => {
  assert.deepEqual(filtros("Gurruchaga 1500"), { resto: ["gurruchaga", "1500"] });
  assert.deepEqual(filtros("Thames 1174"), { resto: ["thames", "1174"] });
  assert.deepEqual(filtros("terraza propia"), { tri: { "f:terraza": 2 }, resto: ["propia"] });
  assert.deepEqual(filtros("2 ambientes con vista al rio"), { rng: { am: { min: 2, max: 2 } }, resto: ["vista", "rio"] });
  for (const [t, frase, texto] of [
    ["Gurruchaga 1500", false, true], ["2 ambientes con vista al rio", false, true], ["terraza", true, true], ["hasta 120 mil", true, false], ["2 ambientes en palermo con vista al rio", true, false],
  ]) {
    const leida = f.leerFrase(t);
    assert.deepEqual([f.esFrase(leida), f.tambienTexto(leida, t)], [frase, texto], t);
  }
  for (const nada of ["", "   ", "¿?", "de la"]) assert.deepEqual(filtros(nada), {}, nada);
});
