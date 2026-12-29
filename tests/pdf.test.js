// El PDF de los favoritos: el archivo (pdf.js) y sus hojas (favoritos-pdf.js).
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { inflateSync } from "node:zlib";
import vm from "node:vm";
import { cargar, plano } from "./cargar.mjs";

const PDF = ["PDF_ANCHO", "PDF_ALTAS", "pdfNum", "pdfBytes", "pdfCodigo", "pdfTexto", "pdfUnicode", "pdfColor", "arcoEnCurvas", "svgEnPdf", "pdfComprimir", "Pdf"];
const NAVEGADOR = { Blob, Response, CompressionStream, URL, atob, btoa };
const FUENTES = JSON.parse(readFileSync(new URL("../docs/fuentes/pdf.json", import.meta.url), "utf8"));

// Los del mapa y los de la ficha (iconos.js los suma)
const { ICONOS } = cargar(["ICONOS"]);
vm.runInNewContext(readFileSync(new URL("../docs/js/app/iconos.js", import.meta.url), "utf8"), { ICONOS });

// Lee un PDF: cada objeto, buscado donde dice la tabla del final. { n: { dic, datos (texto, descomprimido) } }
function leerPdf(bytes) {
  const todo = Buffer.from(bytes), txt = todo.toString("latin1");
  assert.ok(txt.startsWith("%PDF-1.7\n") && txt.endsWith("%%EOF\n"));
  const tabla = +txt.match(/startxref\n(\d+)\n/)[1], objetos = {};
  assert.equal(txt.slice(tabla, tabla + 5), "xref\n");
  const filas = [...txt.slice(tabla).matchAll(/^(\d{10}) (\d{5}) ([nf]) $/gm)];
  assert.equal(filas.length, +txt.match(/\/Size (\d+)/)[1]);
  filas.slice(1).forEach(([, donde], i) => {
    const desde = txt.slice(+donde), m = desde.match(/^(\d+) 0 obj\n<< ([\s\S]*?) >>\n(stream\n|endobj)/);
    assert.equal(+m[1], i + 1);
    let datos = null;
    if (m[3] === "stream\n") {
      const at = +donde + m[0].length, largo = +m[2].match(/\/Length (\d+)$/)[1];
      assert.equal(txt.slice(at + largo, at + largo + 18), "\nendstream\nendobj\n");
      const crudo = todo.subarray(at, at + largo);
      datos = (m[2].includes("/FlateDecode") ? inflateSync(crudo) : crudo).toString("latin1");
    }
    objetos[i + 1] = { dic: m[2], datos };
  });
  // todo lo que se nombra existe
  for (const { dic } of Object.values(objetos)) for (const [, n] of dic.matchAll(/(\d+) 0 R/g)) assert.ok(objetos[n], `falta el objeto ${n}`);
  return objetos;
}
const deUnicode = (hex) => Buffer.from(hex, "hex").swap16().toString("utf16le").slice(1);

test("los íconos pasan de SVG a PDF: líneas, curvas y arcos", () => {
  const { svgEnPdf } = cargar(PDF, NAVEGADOR);
  assert.equal(svgEnPdf("M4 4h16v16H4z"), "4 4 m\n20 4 l\n20 20 l\n4 20 l\nh");
  assert.equal(svgEnPdf("M3 21l18 0m-1 -1 2 2"), "3 21 m\n21 21 l\n20 20 m\n22 22 l");  // el segundo par de «m» es una línea
  assert.equal(svgEnPdf("M0 0q3 3 6 0"), "0 0 m\n2 2 4 2 6 0 c");
  assert.equal(svgEnPdf("M0 0c1 1 2 1 3 0s2 -1 3 0"), "0 0 m\n1 1 2 1 3 0 c\n4 -1 5 -1 6 0 c");
  // un círculo de radio 9: dos medios arcos, cada uno en dos curvas que terminan en sus puntos
  const circulo = svgEnPdf("M3 12a9 9 0 1 0 18 0a9 9 0 1 0 -18 0").split("\n").map((l) => l.split(" ").slice(-3, -1).map(Number));
  assert.deepEqual(circulo.slice(1), [[12, 21], [21, 12], [12, 3], [3, 12]]);
  // los dos indicadores del arco pueden venir pegados al número que sigue
  assert.equal(svgEnPdf("M0 0a1 1 0 012 0"), svgEnPdf("M0 0a1 1 0 0 1 2 0"));
  for (const [k, d] of Object.entries(ICONOS)) assert.match(svgEnPdf(d), /^-?[\d.]+ -?[\d.]+ m\n(?:(?:-?[\d.]+ )*[mlch]\n?)+$/, k);
});

test("el texto: las letras del castellano, el ancho y los renglones", () => {
  const { pdfCodigo, Pdf } = cargar(PDF, NAVEGADOR), pdf = new Pdf(FUENTES);
  assert.deepEqual(["A", "ñ", "²", "–", "“", "€", "✓", "👍"].map(pdfCodigo), [65, 241, 178, 150, 147, 128, null, null]);
  for (const k of ["normal", "fuerte", "titulo", "casillero"]) {
    assert.equal(FUENTES[k].anchos.length, 224);
    for (const c of "áéíóúüñÁÉÍÓÚÑ¿¡²°ªº«»–—·%$/") assert.ok(FUENTES[k].anchos[pdfCodigo(c) - 32] > 0, `${k}: ${c}`);
  }
  assert.equal(pdf.medir("m", { px: 20 }), 2 * pdf.medir("m", { px: 10 }));
  assert.equal(pdf.medir("día ✓"), pdf.medir("día "));  // lo que la letra no tiene no se dibuja
  assert.deepEqual(plano(pdf.renglones("Balcón, Terraza, Patio", pdf.medir("Balcón, Terraza,"))), ["Balcón, Terraza,", "Patio"]);
  assert.deepEqual(plano(pdf.renglones("uno\n\ndos", 500)), ["uno", "", "dos"]);
  assert.ok(pdf.renglones("Supercalifragilístico", 40).every((r) => pdf.medir(r) <= 40));
});

test("cada dato del PDF tiene su ícono", () => {
  const { EXPORT_GROUPS } = cargar(["EXPORT_GROUPS", "ENCANTA_COL", "exportPay", "exportRail", "exportAntig", "exportOutdoor", "exportWasher", "exportAir", "TONOS", "tonoPrecio", "tonoRuido", "exportHeat", "exportWater", "exportKitchen", "exportStatus"]);
  const { FP } = cargar(["FP"]);
  const enLaHoja = FP.columnas.flat().map(([, clave]) => clave);
  // (todos los grupos del Excel, menos el de la dirección, que va arriba)
  assert.deepEqual(plano(enLaHoja).sort(), plano(EXPORT_GROUPS.map((g) => g[0]).slice(1)).sort());
  for (const [grupo, , cols] of EXPORT_GROUPS.slice(1)) {
    for (const c of cols) assert.ok(c.ico ? ICONOS[c.ico] : c.escribir, `${grupo}: ${c.h}`);
  }
});

// Dos favoritos en su PDF (las funciones de app/*.js, simplificadas)
function armar(xs, fotos = {}, marcas = {}, mapas = {}) {
  const columna = (h, ico, vals, mas = {}) => ({ h, ico, vals, tonos: xs.map((x) => x.tono || null), ...mas });
  const grupos = [
    { name: "FINANCIERO", cols: [columna("Precio (USD)", "precio", xs.map((x) => x.p), { pdf: "Precio", fmt: "usd" })] },
    { name: "EQUIPAMIENTO", cols: [columna("Amenities", "pileta", xs.map((x) => x.am ?? null))] },
    { name: "MIS NOTAS", cols: [columna("Portales", "afuera", xs.map(() => "Zonaprop, Argenprop")), { h: "Mi nota", vals: xs.map(() => null) }] },
  ];
  const f = cargar([...PDF, "FP", "FOTOS_PDF", "GRILLAS", "fotosEnLaHoja", "mapaEnLaHoja", "datoEnLaHoja", "datosEnLaHoja", "borrador", "marcoDorado", "ORO", "hojaDeFavorito", "favoritesPdf"], {
    ...NAVEGADOR, ICONOS, S: { profile: "Matías" }, exportTable: () => grupos, exportText: (v, k) => (k === "usd" ? `USD ${v}` : String(v)), exportStatus: (x) => x.estado || "Disponible",
    direccion: (x) => x.a, placeName: () => "Palermo", totalPrice: (x) => x.p, fmt: String, srcNames: (x) => x.s.map((s) => s[0]),
    listingUrl: (u) => (/^https:/.test(u) ? u : "#"), markFor: (x) => marcas[x.id] || {}, dmy: () => "24/12/2026", todayISO: () => "", gmapsUrl: (x) => (x.a ? "https://www.google.com/maps" : null), urlDe: (_, { id }) => `/depto/?id=${id}`,
  });
  return f.favoritesPdf(xs, FUENTES, fotos, mapas).then(leerPdf);
}

test("el PDF: una hoja por favorito, con sus fotos, sus enlaces y su nota para escribir", async () => {
  const jpg = (n) => ({ jpg: Uint8Array.from([255, 216, 255, n]), w: 600, h: 450 });
  const xs = [
    { id: "zo:1", a: "Thames 1174 (PB)", p: 85000, s: [["Zonaprop", "https://www.zonaprop.com.ar/-1.html"], ["Argenprop", "https://www.argenprop.com/a--2"]] },
    { id: "ar:2", a: "", tono: "C2281D", p: null, estado: "Reservado", am: "Pileta", s: [["Argenprop", "ftp://x"]] },
  ];
  const nota = "Llamar el sábado (tarde)\nHumedad ✓";
  const objetos = Object.values(await armar(xs, { "zo:1": [1, 2, 3, 4, 5, 6, 7].map(jpg) }, { "zo:1": { note: nota, visited: 1 } }, { "zo:1": jpg(9) }));
  const de = (re) => objetos.filter((o) => re.test(o.dic));
  assert.equal(de(/\/Type \/Page /).length, 2);
  assert.equal(de(/\/Subtype \/Image/).length, 7);  // seis, aunque haya más, y el mapa
  // los enlaces: la dirección, las fotos, cada portal, el mapa y la ficha; lo que no es una página web, no
  const urls = de(/\/Subtype \/Link/).map((o) => o.dic.match(/\/URI \(([^)]*)\)/)[1]);
  const maps = "https://www.google.com/maps";
  assert.deepEqual(urls, [maps, maps, "https://www.zonaprop.com.ar/-1.html", "https://www.argenprop.com/a--2", "https://www.zonaprop.com.ar/-1.html", maps,
    "https://jacaranda.dev.ar/depto/?id=zo:1", "https://jacaranda.dev.ar/depto/?id=ar:2"]);
  // los casilleros: la nota (con lo que decía) y las dos tildes, en cada hoja
  const campos = Object.fromEntries(de(/\/Subtype \/Widget/).map((o) => [deUnicode(o.dic.match(/\/T <([0-9A-F]+)>/)[1]), o.dic]));
  assert.deepEqual(Object.keys(campos), ["Visitado 1", "Contactado 1", "Nota 1", "Visitado 2", "Contactado 2", "Nota 2"]);
  assert.equal(deUnicode(campos["Nota 1"].match(/\/V <([0-9A-F]+)>/)[1]), nota);
  assert.match(campos["Nota 2"], /\/FT \/Tx .*\/Ff 4198400 \/V <FEFF>/);  // varios renglones, sin subrayar la ortografía, y no es de solo lectura
  assert.match(de(/\/Type \/Catalog/)[0].dic, /\/Lang \(es-AR\)/);
  assert.deepEqual(["Visitado 1", "Contactado 1"].map((k) => campos[k].match(/\/AS \/(\w+)/)[1]), ["Si", "Off"]);
  assert.match(de(/\/Fields/)[0].dic, /\/Fields \[(\d+ 0 R ?){6}\]/);
  // lo que se lee en cada hoja (los paréntesis, escapados)
  const hojas = de(/\/Type \/Page /).map((o) => objetos[+o.dic.match(/\/Contents (\d+)/)[1] - 1].datos);
  assert.match(hojas[0], /\(Thames 1174 \\\(PB\\\)\) Tj/);
  assert.match(hojas[0], /\(1 de 2\) Tj/);
  assert.match(hojas[1], /\(Sin direcci\xf3n\) Tj[\s\S]*\(Reservado\) Tj[\s\S]*\(Las fotos est\xe1n en el aviso\) Tj[\s\S]*\(Pileta\) Tj/);
  // con mapa, su crédito, y las notas se angostan; el color de un dato
  assert.match(hojas[0], /\(\xa9 OpenStreetMap\) Tj/);
  assert.doesNotMatch(hojas[1], /OpenStreetMap/);
  assert.match(hojas[1], /0\.761 0\.157 0\.114 rg [\d.]+ [\d.]+ Td \(Pileta\) Tj/);
  const ancho = (k) => { const [x1, , x2] = campos[k].match(/\/Rect \[([^\]]+)\]/)[1].split(" "); return x2 - x1; };
  assert.ok(ancho("Nota 1") < ancho("Nota 2") - 150);
  // el índice del costado
  assert.deepEqual(de(/\/Dest/).map((o) => deUnicode(o.dic.match(/\/Title <([0-9A-F]+)>/)[1])), ["1. Thames 1174 (PB) · USD 85000", "2. Sin dirección"]);
});

test("la hoja de uno que le encanta lleva un marco dorado", async () => {
  const xs = ["zo:1", "zo:2"].map((id) => ({ id, a: "Thames 1174", p: 85000, s: [["Zonaprop", "https://www.zonaprop.com.ar/-1.html"]] }));
  const objetos = Object.values(await armar(xs, {}, { "zo:1": { fav: 1, encanta: 1 }, "zo:2": { fav: 1 } }));
  const hojas = objetos.filter((o) => /\/Type \/Page /.test(o.dic)).map((o) => objetos[+o.dic.match(/\/Contents (\d+)/)[1] - 1].datos);
  assert.match(hojas[0], /0\.784 0\.588 0\.047 RG 3 w [\s\S]*\(Me encanta\) Tj/);
  assert.doesNotMatch(hojas[1], /Me encanta|0\.784 0\.588 0\.047/);
  const indice = objetos.filter((o) => o.dic.includes("/Dest")).map((o) => deUnicode(o.dic.match(/\/Title <([0-9A-F]+)>/)[1]));
  assert.deepEqual(indice, ["1. ♥ Thames 1174 · USD 85000", "2. Thames 1174 · USD 85000"]);
});

test("una nota larga entra en su recuadro, con la letra más chica", async () => {
  const x = { id: "zo:1", a: "Thames 1174", p: 1, s: [["Zonaprop", "https://www.zonaprop.com.ar/-1.html"]] };
  const letra = async (note) => Object.values(await armar([x], {}, { "zo:1": { note } })).find((o) => o.dic.includes("/FT /Tx")).dic.match(/\/DA \(\/Helv ([\d.]+) Tf/)[1];
  assert.equal(await letra("corta"), "10");
  assert.ok(+(await letra("Una nota muy larga, de esas que cuentan toda la visita. ".repeat(200))) < 9);
});
