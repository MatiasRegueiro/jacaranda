// Pruebas del mapa: lo que se calcula sin dibujarlo (la zona, lo que hay cerca, la sombra, el estilo de las calles).
import assert from "node:assert/strict";
import test from "node:test";
import { cargar, plano } from "./cargar.mjs";

// ---------------------------------------------------------------------------
// Dibujar una zona
// ---------------------------------------------------------------------------
test("qué queda adentro de la zona dibujada", () => {
  const { enPoligono } = cargar(["enPoligono"]);
  const ele = [[0, 0], [4, 0], [4, 2], [2, 2], [2, 4], [0, 4]];  // una L: tiene un rincón afuera
  assert.equal(enPoligono(1, 1, ele), true);
  assert.equal(enPoligono(3, 1, ele), true);
  assert.equal(enPoligono(3, 3, ele), false);
  assert.equal(enPoligono(-1, 1, ele), false);
});

test("el trazo se simplifica sin perder las esquinas", () => {
  const { simplificar } = cargar(["simplificar"]);
  const trazo = [];
  for (let i = 0; i <= 50; i++) trazo.push([i, Math.sin(i) * 0.3]);  // una línea con temblor
  for (let i = 1; i <= 50; i++) trazo.push([50, i]);
  assert.deepEqual(plano(simplificar(trazo, 1)), [[0, 0], [50, trazo[50][1]], [50, 50]]);
  assert.deepEqual(plano(simplificar([[0, 0], [1, 1]], 1)), [[0, 0], [1, 1]]);
});

// ---------------------------------------------------------------------------
// Lo que hay cerca: leer una tesela vectorial
// ---------------------------------------------------------------------------
// Una tesela de prueba, armada a mano: capas con puntos { x, y (0 a 1), etiquetas }
const varint = (n) => { const out = []; do { out.push((n & 127) | (n > 127 ? 128 : 0)); n = Math.floor(n / 128); } while (n); return out; };
const campo = (n, datos) => [...varint(n << 3 | 2), ...varint(datos.length), ...datos];
const numero = (n, v) => [...varint(n << 3), ...varint(v)];
const texto = (s) => [...new TextEncoder().encode(s)];
const zigzag = (v) => (v < 0 ? -2 * v - 1 : 2 * v);
export function tesela(capas) {
  return new Uint8Array(Object.entries(capas).flatMap(([nombre, puntos]) => {
    const claves = [...new Set(puntos.flatMap((p) => Object.keys(p.etiquetas)))], valores = [...new Set(puntos.flatMap((p) => Object.values(p.etiquetas)))];
    return campo(3, [
      ...campo(1, texto(nombre)),
      ...puntos.flatMap((p) => campo(2, [
        ...campo(2, Object.entries(p.etiquetas).flatMap(([k, v]) => [...varint(claves.indexOf(k)), ...varint(valores.indexOf(v))])),
        ...numero(3, p.tipo ?? 1),
        ...campo(4, [9, ...varint(zigzag(Math.round(p.x * 4096))), ...varint(zigzag(Math.round(p.y * 4096)))]),
      ])),
      ...claves.flatMap((c) => campo(3, texto(c))),
      ...valores.flatMap((v) => campo(4, typeof v === "string" ? campo(1, texto(v)) : numero(4, v))),
      ...numero(5, 4096),
      ...numero(15, 2),
    ]);
  }));
}

test("los comercios de una tesela del mapa", () => {
  const { leerPois } = cargar(["leerPois"], { TextDecoder });
  const bytes = tesela({
    building: [{ x: 0.1, y: 0.1, tipo: 3, etiquetas: { render_height: 200 } }],
    poi: [
      { x: 0.5, y: 0.25, etiquetas: { class: "grocery", subclass: "supermarket", name: "Día", rank: 300 } },
      { x: -0.01, y: 1.02, etiquetas: { subclass: "pharmacy" } },  // (en el borde: se pasa un poco)
      { x: 0.2, y: 0.2, tipo: 2, etiquetas: { subclass: "cafe" } },  // no es un punto
    ],
  });
  const pois = plano(leerPois(bytes));
  assert.deepEqual(pois.map((p) => [p.sub, p.nombre]), [["supermarket", "Día"], ["pharmacy", undefined]]);
  assert.deepEqual([pois[0].x, pois[0].y], [0.5, 0.25]);
  assert.ok(pois[1].x < 0 && pois[1].y > 1);
  assert.deepEqual(plano(leerPois(new Uint8Array())), []);
});

test("cerca de un punto: de todas las teselas, sin repetir y por distancia", async () => {
  const lo = -58.43, la = -34.59, pedidas = [];
  const f = cargar(["poisCerca", "leerPois", "aTesela", "deTesela", "Z_POI", "circulo", "cajaDe", "distM", "CERCA_RADIO", "TESELAS"], {
    TextDecoder,
    fetch: async (url) => {
      if (url.endsWith("/planet")) return { json: async () => ({ tiles: ["https://t/{z}/{x}/{y}.pbf"] }) };
      pedidas.push(url);
      const [, x, y] = url.match(/14\/(\d+)\/(\d+)\.pbf/).map(Number);
      const en = (dx, dy) => { const [tx, ty] = f.aTesela(lo + dx / 91600, la + dy / 111320); return { x: tx - x, y: ty - y }; };
      // los dos comercios van en todas las teselas (como en los bordes): se cuentan una vez
      const poi = [{ ...en(300, 0), etiquetas: { subclass: "cafe", name: "Lejos" } }, { ...en(0, 100), etiquetas: { subclass: "cafe", name: "Cerca" } }, { ...en(2000, 0), etiquetas: { subclass: "cafe", name: "Otro barrio" } }];
      return { ok: true, arrayBuffer: async () => tesela({ poi }).buffer };
    },
  });
  const pois = await f.poisCerca(lo, la, 800);
  assert.ok(pedidas.length >= 1 && pedidas.length <= 4);
  assert.deepEqual(plano(pois.map((p) => p.nombre)), ["Cerca", "Lejos"]);
  assert.ok(Math.abs(pois[0].d - 100) < 3 && Math.abs(pois[1].d - 300) < 3, pois.map((p) => p.d).join());
});

test("transporte cerca: estaciones y las líneas de colectivo de las paradas a menos de 400 m", () => {
  const f = cargar(["transporteCerca", "renglon", "esc", "lineDot", "lineColor", "lineKey", "LINE_COLORS", "lineName", "MODO", "station", "distM", "fmtDist"], {
    S: { ent: { estaciones: [["s", "D", "Bulnes", -34.588, -58.411]] } },
  });
  const x = { la: -34.59, lo: -58.43, tp: [[0, 640]] };
  const lineas = [[-34.5905, -58.43, [152, 39]], [-34.5925, -58.43, [39, 60]], [-34.6, -58.43, [7]]];
  const txt = f.transporteCerca(x, lineas, []).map(f.renglon).map((h) => h.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim());
  assert.deepEqual(plano(txt), ["Subte D Bulnes 640 m", "Colectivos 39, 60, 152 56 m"]);
  // sin las líneas (la Provincia), la parada más cercana del mapa
  assert.match(f.transporteCerca({ ...x, tp: [] }, [], [{ nombre: "Maipú y Roca", d: 90, lo: 1, la: 2 }]).map(f.renglon).join(), /Ni subte.*Parada de colectivo <small>Maipú y Roca/s);
});

test("el rubro no se repite si ya está en el nombre", () => {
  const { conRubro } = cargar(["conRubro", "esc", "fold"]);
  assert.equal(conRubro("Farmacia", "Farmacity"), "Farmacia <small>Farmacity</small>");
  assert.equal(conRubro("Farmacia", "FARMACIA Charité"), "FARMACIA Charité");
  assert.equal(conRubro("Café", "Cafe <b>"), "Cafe &lt;b&gt;");
  assert.equal(conRubro("Café", ""), "Café");
  assert.equal(conRubro("Jardín", "Jardín N° 11", "(pública)"), "Jardín N° 11 <small>(pública)</small>");
  assert.equal(conRubro("Primaria", "Escuela 3", "(pública)"), "Primaria <small>Escuela 3 (pública)</small>");
});

// ---------------------------------------------------------------------------
// Sol y sombra
// ---------------------------------------------------------------------------
const grados = (r) => Math.round(r * 180 / Math.PI);

test("dónde está el sol en Buenos Aires", () => {
  const { sol } = cargar(["sol"]);
  // al mediodía solar (cerca de las 12:55), al norte: 32° en invierno y 79° en verano
  const invierno = sol(-34.6, -58.43, 172, 12.93), verano = sol(-34.6, -58.43, 355, 12.87);
  assert.ok(Math.abs(grados(invierno.altura) - 32) <= 1, String(grados(invierno.altura)));
  assert.ok(Math.abs(grados(verano.altura) - 79) <= 1, String(grados(verano.altura)));
  assert.ok([0, 1, 2, 358, 359, 360].includes(grados(invierno.azimut)), String(grados(invierno.azimut)));
  // a la mañana, al este; a la tarde, al oeste; a la noche, abajo del horizonte
  assert.ok(grados(sol(-34.6, -58.43, 172, 9).azimut) > 30 && grados(sol(-34.6, -58.43, 172, 9).azimut) < 70);
  assert.ok(grados(sol(-34.6, -58.43, 172, 17).azimut) > 290);
  assert.ok(sol(-34.6, -58.43, 172, 22).altura < 0);
});

test("la sombra cae del lado contrario al sol y mide lo que tiene que medir", () => {
  const { sombras } = cargar(["sombras", "SOMBRA"]);
  const n = 101, medio = 50, alturas = new Uint8Array(n * n);
  alturas[medio * n + medio] = 10;  // un edificio de 10 m en el centro
  const radio = 20, lado = 2 * radio + 1, en = (r, dx, dy) => r[(radio + dy) * lado + radio + dx];
  // sol al norte a 45°: la sombra va al sur y mide 10 m (5 celdas de 2 m)
  const r = sombras(alturas, n, radio, { altura: Math.PI / 4, azimut: 0 });
  assert.equal(en(r, 0, 0), 2);
  assert.deepEqual([1, 4, 6].map((d) => en(r, 0, d)), [1, 1, 0]);
  assert.deepEqual([en(r, 0, -2), en(r, 2, 0), en(r, -2, 0)], [0, 0, 0]);
  // sol al este, más bajo: sombra al oeste y más larga
  const s = sombras(alturas, n, radio, { altura: Math.atan(0.5), azimut: Math.PI / 2 });
  assert.deepEqual([2, 9, 11].map((d) => en(s, -d, 0)), [1, 1, 0]);
});

test("las alturas alrededor de un punto se arman con los cuadrados que hagan falta", async () => {
  const g = { lado: 512, lon0: -58.535, lat1: -34.525, dlon: 0.0000218, dlat: 0.000018, celdas: ["9_7", "10_7"] };
  const pedidos = [];
  const f = cargar(["alturasDe", "SOMBRA"], {
    envData: async () => ({ alturas: g }),
    // cada celda dice su columna (módulo 200) para ver que quedan en su lugar
    J: () => ({ alturas: async (c) => { pedidos.push(c); const [cx] = c.split("_").map(Number); return Uint8Array.from({ length: 512 * 512 }, (_, i) => (cx * 512 + i % 512) % 200 + 1); } }),
  });
  // justo en el borde entre las columnas 9 y 10
  const x = { lo: g.lon0 + 5120.5 * g.dlon, la: g.lat1 - (7 * 512 + 250.5) * g.dlat };
  const { alturas, n, esquinas } = await f.alturasDe(x);
  assert.deepEqual(pedidos.sort(), ["10_7", "9_7"]);
  const medio = (n - 1) / 2;
  for (const d of [-200, -1, 0, 1, 200]) assert.equal(alturas[medio * n + medio + d], (5120 + d) % 200 + 1, String(d));
  assert.ok(esquinas[0][0] < x.lo && esquinas[1][0] > x.lo && esquinas[0][1] > x.la && esquinas[2][1] < x.la);
  assert.equal(await cargar(["alturasDe", "SOMBRA"], { envData: async () => ({}) }).alturasDe(x), null);
});

// ---------------------------------------------------------------------------
// El mapa de fondo
// ---------------------------------------------------------------------------
test("el estilo de las calles, claro, oscuro y sobre la foto", () => {
  for (const oscuro of [false, true]) {
    const f = cargar(["estiloMapa", "estiloCalles", "COLORES_CALLES", "segunZoom", "LETRA", "NOMBRE", "TESELAS", "ESRI", "CREDITO_OSM"], { isDark: () => oscuro });
    for (const base of ["Calles", "Satélite", "Esri"]) {
      const e = plano(f.estiloMapa(base));
      assert.equal(e.version, 8);
      const ids = e.layers.map((l) => l.id);
      assert.equal(new Set(ids).size, ids.length, "ids repetidos");
      for (const l of e.layers) if (l.source) assert.ok(e.sources[l.source], `${base}: ${l.id} usa ${l.source}`);
      assert.match(JSON.stringify(e.sources), base === "Esri" ? /© Esri/ : /openstreetmap\.org\/copyright/);
      if (base !== "Esri") assert.ok(ids.includes("nombre-avenida"));  // las capas del entorno van debajo de esta
      if (base === "Calles") assert.ok(JSON.stringify(e).includes(f.COLORES_CALLES[oscuro ? "oscuro" : "claro"].fondo));
    }
  }
});

test("cada rubro que se muestra tiene su ícono", () => {
  const { RUBROS, ICONOS, CERCA_RUBROS } = cargar(["RUBROS", "ICONOS", "CERCA_RUBROS"]);
  for (const [r, [i, color, nombre]] of Object.entries(RUBROS)) assert.ok(ICONOS[i] && /^#[0-9a-f]{6}$/.test(color) && nombre, r);
  for (const [, , subs] of CERCA_RUBROS) for (const s of subs) assert.ok(RUBROS[s], s);
});

test("el nombre de un barrio va cerca del medio, pero siempre adentro", () => {
  const { centroDe } = cargar(["centroDe", "cajaDe"]);
  const cuadrado = (x, y, l) => [[x, y], [x + l, y], [x + l, y + l], [x, y + l], [x, y]];
  const cerca = ([x, y], [a, b]) => assert.ok(Math.hypot(x - a, y - b) < 0.0015, `${x}, ${y}`);
  cerca(centroDe({ type: "Polygon", coordinates: [cuadrado(-58.4, -34.6, 0.02)] }), [-58.39, -34.59]);
  // de varias partes, en la más grande
  cerca(centroDe({ type: "MultiPolygon", coordinates: [[cuadrado(-58.5, -34.5, 0.001)], [cuadrado(-58.4, -34.6, 0.02)]] }), [-58.39, -34.59]);
  // una U: el centro queda afuera
  const u = [[0, 0], [9, 0], [9, 9], [6, 9], [6, 2], [3, 2], [3, 9], [0, 9], [0, 0]].map(([x, y]) => [-58.4 + x / 500, -34.6 + y / 500]);
  const [x, y] = centroDe({ type: "Polygon", coordinates: [u] }), dx = (x + 58.4) * 500, dy = (y + 34.6) * 500;
  assert.ok(dx > 0 && dx < 9 && dy > 0 && dy < 9 && (dy < 2 || dx < 3 || dx > 6), `${dx}, ${dy}`);
});

test("las obras: qué dice cada una y cuáles van en la ficha", () => {
  const { obraTip, obrasCerca, colorDeObra, OBRA_COLOR } = cargar(
    ["obraTip", "obrasCerca", "colorDeObra", "OBRA_COLOR", "OBRA_FASE", "queObra", "mesDe", "OBRA_CERCA", "esc", "fmt", "NUM", "MESES", "distM", "isPartido"],
    { S: { meta: { partidos: ["Vicente López"] } } },
  );
  const x = { b: "Palermo", la: -34.59, lo: -58.41 }, edificio = [-34.5905, -58.41, 3, 2672, "2026-03", "2026-08", "Acevedo <479", 0];
  const lote = [-34.589, -58.41, 0, null, null, "2026-06", "Av. Santa Fe 3383", 0], parada = [-34.6, -58.41, 4, 900, "2024-01", "2025-11", "Lejos 1", 1];
  assert.equal(obraTip(edificio), '<b>Acevedo &lt;479</b><br>Edificio nuevo de 2.672 m²<br>Están levantando los pisos.<br><span class="dim">Empezó en marzo de 2026. Última novedad: agosto de 2026.</span>');
  assert.match(obraTip(lote), /Terreno demolido<br>Ya se demolió y todavía no empezó otra obra\.<br><span class="dim">Última novedad: junio de 2026/);
  assert.match(obraTip(parada), /Está parada o clausurada\. La estructura está/);
  assert.deepEqual([edificio, lote, parada].map(colorDeObra), [OBRA_COLOR.pisos, OBRA_COLOR.lote, OBRA_COLOR.parada]);
  const hay = plano(obrasCerca(x, [parada, lote, edificio]));
  assert.deepEqual(hay.map(([que, d]) => [que, Math.round(d / 10) * 10]), [
    ["Edificio nuevo de 2.672 m² <small>Acevedo &lt;479: están levantando los pisos</small>", 60], ["Terreno demolido <small>Av. Santa Fe 3383</small>", 110]]);
  assert.deepEqual(plano(obrasCerca(x, [parada])), [["Ninguna obra a menos de 150 m"]]);
  assert.deepEqual(plano(obrasCerca({ ...x, b: "Vicente López" }, [edificio])), []);  // (ahí no se sabe)
  assert.deepEqual(plano(obrasCerca(x, [])), []);
});

test("el link a Street View lleva al lugar, si se sabe dónde es", () => {
  const { linkCalle } = cargar(["linkCalle", "calleUrl", "hasSpot", "esc"]);
  const link = linkCalle({ la: -34.5895123, lo: -58.41 });
  assert.match(link, /href="https:\/\/www\.google\.com\/maps\/@\?api=1&amp;map_action=pano&amp;viewpoint=-34\.589512,-58\.410000"/);
  assert.match(link, /target="_blank" rel="noopener noreferrer"/);
  assert.equal(linkCalle({}), "");
});
