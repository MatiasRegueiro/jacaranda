// Pruebas de lo que se descarga de los favoritos: la planilla y los .zip (docs/js/exportar.js).
import assert from "node:assert/strict";
import test from "node:test";
import { cargar, plano } from "./cargar.mjs";

// Lee un .zip sin comprimir: { nombre: texto }, comprobando el CRC de cada archivo
function leerZip(bytes, crc32) {
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength), out = {};
  let at = 0;
  while (dv.getUint32(at, true) === 0x04034b50) {
    const crc = dv.getUint32(at + 14, true), size = dv.getUint32(at + 18, true), largo = dv.getUint16(at + 26, true);
    const nombre = new TextDecoder().decode(bytes.subarray(at + 30, at + 30 + largo));
    const cuerpo = bytes.subarray(at + 30 + largo, at + 30 + largo + size);
    assert.equal(crc32(cuerpo), crc, `CRC de ${nombre}`);
    out[nombre] = new TextDecoder().decode(cuerpo);
    at += 30 + largo + size;
  }
  assert.equal(dv.getUint32(bytes.length - 22, true), 0x06054b50, "falta el final del .zip");
  assert.equal(dv.getUint16(bytes.length - 22 + 8, true), Object.keys(out).length);
  return out;
}

const EXPORTAR = ["CRC_TABLE", "crc32", "zipStore", "xmlEsc", "colName", "sheetName", "sheetRef", "xlsxStyles", "xlsxSheet", "xlsxBook", "wrapLines",
  "referencesSheet", "favoritesXlsx", "exportTable", "EXPORT_GROUPS", "ENCANTA_COL", "ORO", "RAYA", "plural", "yesF", "yesNo", "featNames", "AMENITIES",
  "exportAntig", "EXPORT_FMT", "exportFmt", "exportText", "exportRail", "exportPay", "exportOutdoor", "exportWasher", "exportAir", "TONOS", "tonoPrecio", "tonoRuido", "exportHeat", "exportWater",
  "exportKitchen", "exportStatus"];

// Dos favoritos con lo que usa la planilla (las funciones de app/*.js, simplificadas)
function planilla(marca = {}) {
  const xs = [
    { id: "zo:1", u: ["zo:1"], s: [["zonaprop", "https://www.zonaprop.com.ar/propiedades/-1.html"]], a: "THAMES 1174", b: "Palermo",
      p: 85000, ex: 95000, m2: 2742, sc: 28, st: 31, am: 1, do: 0, ba: 1, an: 0, di: "Contrafrente", or: "NO", _c: { d: -3 }, f: { balcon: 1, aire: -1, pileta: 1, sum: 2 } },
    { id: "ar:2", u: ["ar:2"], s: [["argenprop", ["javascript", "alert(1)"].join(":")]], a: "Conde 2700 & <Otra>", b: "Coghlan", p: null, f: {}, gn: "2026-12-01" },
  ];
  const marks = { "zo:1": { fav: 1, note: "Llamar el sábado", ...marca } };
  const globales = {
    S: { profile: "Matías", state: { useDesc: true } },
    fmt: (n) => n.toLocaleString("es-AR"), tidy: (t) => t, direccion: (x) => x.a, placeName: (x) => x.b, srcNames: (x) => x.s.map((s) => s[0]),
    markFor: (x) => marks[x.id] || {}, featLabel: (k) => ({ balcon: "Balcón", pileta: "Pileta", sum: "SUM" })[k] || k,
    listingUrl: (u) => (/^https:\/\//.test(u || "") ? u : "#"), totalPrice: (x) => x.p, enObra: () => false, ORIENT: { NO: "Noroeste" },
    cocheras: () => null, nearRail: () => null, station: () => null, lineName: () => "", fmtDist: (m) => `${m} m`,
    dayDb: () => null, noiseBand: () => "", hasSpot: () => false, isPartido: () => false, isFlood: () => false,
    gmapsUrl: (x) => (x.a ? `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(x.a)}` : null),
    dmy: () => "20/12/2026", todayISO: () => "2026-12-20",
  };
  return { xs, f: cargar(EXPORTAR, globales) };
}

test("el CRC de los .zip es el estándar", () => {
  const { crc32 } = cargar(["CRC_TABLE", "crc32"]);
  assert.equal(crc32(new TextEncoder().encode("123456789")), 0xcbf43926);
});

test("las columnas sin ningún dato no van a la planilla", () => {
  const { xs, f } = planilla();
  const cols = f.exportTable(xs).flatMap((g) => g.cols.map((c) => c.h));
  assert.ok(cols.includes("Mi nota") && cols.includes("Amenities") && cols.includes("Balcón o terraza"));
  for (const h of ["Subte o tren", "Cochera", "Bajó de precio", "Forma de pago"]) assert.ok(!cols.includes(h), h);
  // las de siempre van aunque estén vacías, y las de las notas, para completarlas
  assert.deepEqual(plano(cols.slice(0, 3)), ["Aviso", "Dirección", "Precio (USD)"]);
  assert.deepEqual(plano(cols.slice(-4)), ["Me encanta", "Visitado", "Contactado", "Mi nota"]);
});

test("la planilla de favoritos: un .xlsx con grupos, enlaces, filtro y encabezado fijo", () => {
  const { xs, f } = planilla();
  const zip = leerZip(f.favoritesXlsx(xs), cargar(["CRC_TABLE", "crc32"]).crc32);
  assert.deepEqual(Object.keys(zip).sort(), [
    "[Content_Types].xml", "_rels/.rels", "docProps/app.xml", "docProps/core.xml", "xl/_rels/workbook.xml.rels",
    "xl/styles.xml", "xl/workbook.xml", "xl/worksheets/_rels/sheet1.xml.rels", "xl/worksheets/sheet1.xml", "xl/worksheets/sheet2.xml",
  ]);
  const hoja = zip["xl/worksheets/sheet1.xml"];
  assert.match(zip["xl/workbook.xml"], /<sheet name="Matías" sheetId="1"/);
  assert.match(zip["xl/workbook.xml"], /_xlnm\._FilterDatabase" localSheetId="0" hidden="1">'Matías'!\$A\$2:\$[A-Z]+\$4</);
  assert.match(hoja, /<pane xSplit="2" ySplit="2" topLeftCell="C3"/);
  assert.match(hoja, /<autoFilter ref="A2:[A-Z]+4"\/>/);
  assert.match(hoja, /<mergeCell ref="A1:B1"\/>/);  // IDENTIFICACIÓN sobre Aviso y Dirección
  assert.match(hoja, /<t xml:space="preserve">IDENTIFICACIÓN<\/t>/);
  // el precio es un número (con su formato), el texto se escapa, sin dato va "—"
  assert.match(hoja, /<c r="C3" s="\d+"><v>85000<\/v><\/c>/);
  assert.match(hoja, /Conde 2700 &amp; &lt;Otra&gt;/);
  assert.match(hoja, /<c r="C4" s="\d+" t="inlineStr"><is><t xml:space="preserve">—<\/t>/);
  assert.match(hoja, /Ya no está publicado/);
  assert.match(hoja, /Llamar el sábado/);
  // solo el aviso con un enlace web lleva enlace; la dirección va a Google Maps
  assert.deepEqual([...hoja.matchAll(/<hyperlink ref="(\w+)"/g)].map((m) => m[1]), ["A3", "B3", "B4"]);
  assert.match(zip["xl/worksheets/_rels/sheet1.xml.rels"], /Id="rId3"[^>]*query=Conde%202700%20%26%20%3COtra%3E"/);
  assert.match(zip["xl/worksheets/_rels/sheet1.xml.rels"], /Target="https:\/\/www\.zonaprop\.com\.ar\/propiedades\/-1\.html" TargetMode="External"/);
  assert.match(zip["xl/styles.xml"], /formatCode="&quot;USD &quot;#,##0"/);
  assert.match(zip["xl/worksheets/sheet2.xml"], /Favoritos de Matías/);
  // cada fila con su alto (Excel no lo calcula si viene puesto), y el título y las páginas al imprimir
  assert.match(hoja, /<row r="3" ht="\d+" customHeight="1">/);
  assert.match(hoja, /<oddHeader>&amp;L&amp;&quot;Calibri,Bold&quot;&amp;11Favoritos de Matías/);
  assert.match(hoja, /<oddFooter>&amp;C&amp;&quot;Calibri&quot;&amp;9Página &amp;P de &amp;N<\/oddFooter>/);
});

test("los que le encantan: la fila en negrita, con fondo y borde dorados", () => {
  const { xs, f } = planilla({ encanta: 1 });
  const zip = leerZip(f.favoritesXlsx(xs), cargar(["CRC_TABLE", "crc32"]).crc32), hoja = zip["xl/worksheets/sheet1.xml"], hojaDeEstilos = zip["xl/styles.xml"];
  const col = hoja.match(/<c r="([A-Z]+)2"[^>]*><is><t[^>]*>Me encanta</)[1], fin = hoja.match(/<autoFilter ref="A2:([A-Z]+)4"/)[1], anterior = f.colName(f.exportTable(xs).flatMap((g) => g.cols).length - 2);
  // el borde de la fila es de los comunes, y grueso: Excel lo muestra siempre
  const bordes = [...hojaDeEstilos.matchAll(/<border>.*?<\/border>/g)].map((m) => m[0]), xfs = [...hojaDeEstilos.split("<cellXfs")[1].matchAll(/borderId="(\d+)"/g)].map((m) => bordes[m[1]]);
  const lados = (celda) => { const b = xfs[hoja.match(new RegExp(`<c r="${celda}" s="(\\d+)"`))[1]]; return ["left", "right", "top", "bottom"].filter((l) => b.includes(`<${l} style="medium"><color rgb="FF${f.ORO.borde}"/>`)); };
  assert.deepEqual([`A3`, `C3`, `${col}3`, `${fin}3`, `A4`].map(lados), [["left", "top", "bottom"], ["top", "bottom"], ["top", "bottom"], ["right", "top", "bottom"], []]);
  // la negrita y el fondo, por la columna «Me encanta»; y al ordenar, el borde va con la fila y no queda donde estaba
  const reglas = [...hoja.matchAll(/<conditionalFormatting sqref="([^"]+)"><cfRule type="expression" dxfId="(\d)" priority="(\d)"><formula>([^<]+)</g)].map((m) => m.slice(1));
  const si = (fila) => `AND($${col}${fila}&lt;&gt;&quot;&quot;,$${col}${fila}&lt;&gt;&quot;No&quot;)`;
  assert.deepEqual(reglas.map((r) => [r[0], r[3]]), [[`A3:${fin}3`, si(3)], ["A3:A3", `NOT(${si(3)})`], [`B3:${anterior}3`, `NOT(${si(3)})`], [`${fin}3:${fin}3`, `NOT(${si(3)})`],
    ["A4:A4", si(4)], [`B4:${anterior}4`, si(4)], [`${fin}4:${fin}4`, si(4)]]);
  assert.deepEqual(reglas.map((r) => r[2]), ["1", "2", "3", "4", "5", "6", "7"]);
  assert.ok(hoja.indexOf("</mergeCells>") < hoja.indexOf("<conditionalFormatting") && hoja.indexOf("<conditionalFormatting") < hoja.indexOf("<hyperlinks>"));
  const dxfs = [...hojaDeEstilos.matchAll(/<dxf>.*?<\/dxf>/g)].map((m) => m[0]), [negrita, tapa, , , izq, medio, der] = reglas.map((r) => dxfs[r[1]]);
  for (const d of [negrita, izq, medio, der]) assert.ok(d.includes("<b/>") && d.includes(`<bgColor rgb="FF${f.ORO.fondo}"/>`));
  assert.ok(!negrita.includes("<border>"));  // (el suyo queda)
  assert.deepEqual([izq, medio, der].map((d) => ["left", "right", "top"].map((l) => d.includes(`<${l} style="thin"><color rgb="FF${f.ORO.borde}"/>`))), [[true, false, true], [false, false, true], [false, true, true]]);
  assert.ok(!tapa.includes(f.ORO.borde) && tapa.includes('<left style="thin"><color rgb="FFFFFFFF"/>'));
  // si no le encanta ninguno, no hay nada que tapar
  const { xs: otros, f: g } = planilla();
  const sin = leerZip(g.favoritesXlsx(otros), cargar(["CRC_TABLE", "crc32"]).crc32)["xl/worksheets/sheet1.xml"];
  assert.equal([...sin.matchAll(/<conditionalFormatting/g)].length, 3);
});

test("se descarga lo que se ve en Favoritos, con los que le encantan primero", () => {
  const marcas = { a: { fav: 1, encanta: 0 }, b: { fav: 1, encanta: 1 }, c: { fav: 0, encanta: 0 }, d: { fav: 1, encanta: 1 } };
  const S = { profile: "Matías", filtered: ["a", "b", "c", "d"] };  // (c: se sacó recién, y la lista todavía no se rehízo)
  const f = cargar(["exportItems", "encantanPrimero", "exportName"], { S, markFor: (x) => marcas[x], todayISO: () => "2026-12-27" });
  assert.deepEqual(plano(f.exportItems()), ["b", "d", "a"]);
  assert.equal(f.exportName("pdf"), "Favoritos de Matías 2026-12-27.pdf");
  S.soloEncantan = true;
  assert.deepEqual(plano(f.exportItems()), ["b", "d"]);
  assert.equal(f.exportName("xlsx"), "Me encantan de Matías 2026-12-27.xlsx");
});

test("los números de la planilla van como números, sin restos de la cuenta, y con su formato", () => {
  const { xs, f } = planilla();
  Object.assign(xs[0], { sc: 41.87, st: 47 });
  const zip = leerZip(f.favoritesXlsx(xs), cargar(["CRC_TABLE", "crc32"]).crc32), hoja = zip["xl/worksheets/sheet1.xml"];
  const titulos = plano(f.exportTable(xs).flatMap((g) => g.cols.map((c) => c.h)));
  const formatos = Object.fromEntries([...zip["xl/styles.xml"].matchAll(/<numFmt numFmtId="(\d+)" formatCode="([^"]*)"/g)].map((m) => [m[1], m[2].replaceAll("&quot;", '"')]));
  const estilos = [...zip["xl/styles.xml"].split("<cellXfs")[1].matchAll(/<xf numFmtId="(\d+)"/g)].map((m) => formatos[m[1]] || "");
  const celda = (h, fila) => {
    const col = cargar(["colName"]).colName(titulos.indexOf(h));
    const [, s, v] = hoja.match(new RegExp(`<c r="${col}${fila}" s="(\\d+)"(?:/>|><v>([^<]*)</v>)`)) || [];
    return [v, estilos[+s]];
  };
  assert.deepEqual(celda("Descubierta (m²)", 3), ["5.13", "#,##0.##"]);  // 47 − 41,87 = 5,130000000000003
  assert.deepEqual(celda("Total (m²)", 3), ["47", "#,##0"]);
  assert.deepEqual(celda("Vs. parecidos", 3), ["-3", '0" % más caro";0" % más barato";"Igual que parecidos"']);
  assert.deepEqual(celda("Antigüedad", 3), ["0", '[=0]"A estrenar";[=1]0" año";0" años"']);
  assert.deepEqual(celda("Visitado", 3), [undefined, ""]);  // en blanco, para completar
  // impresa: tres hojas de ancho, y cada una repite la dirección
  assert.match(hoja, /orientation="landscape" fitToWidth="3" fitToHeight="0"/);
  assert.match(zip["xl/workbook.xml"], /Print_Titles" localSheetId="0">'Matías'!\$A:\$B,'Matías'!\$1:\$2</);
  // y en palabras, para el PDF
  const texto = [[119000, "usd"], [250000, "ars"], [41.87, "m2"], [45, "m2"], [600, "dist"], [-3, "vs"], [5, "vs"], [0, "vs"], [0, "anios"], [1, "anios"], [5, "anios"], ["En pozo", "anios"], [2]];
  assert.deepEqual(plano(texto.map(([v, k]) => f.exportText(v, k))), ["USD 119.000", "$ 250.000", "41,87", "45", "600 m", "3 % más barato", "5 % más caro",
    "Igual que parecidos", "A estrenar", "1 año", "5 años", "En pozo", "2"]);
});

test("los colores: el precio contra los parecidos, el ruido y la inundación", () => {
  const { xs, f } = planilla();
  const tonos = Object.fromEntries(Object.entries(f.TONOS).map(([k, c]) => [c, k]));
  const de = (h, x, extra = {}) => {
    const g = cargar(EXPORTAR, { S: { state: { useDesc: true } }, markFor: () => ({}), dayDb: (y) => y.rd, isFlood: (y) => y.rh, hasSpot: () => true, isPartido: () => false, noiseBand: String, fmt: String,
      srcNames: () => [], totalPrice: () => null, direccion: () => "", gmapsUrl: () => null, listingUrl: () => "#", nearRail: () => null, enObra: () => false, cocheras: () => null, placeName: () => "", featLabel: String, ...extra });
    const col = g.exportTable([{ s: [], f: {}, ...x }]).flatMap((k) => k.cols).find((c) => c.h === h);
    return tonos[col?.tonos[0]] || null;
  };
  assert.deepEqual([-5, 5, 0].map((d) => de("USD por m²", { m2: 2500, _c: { d } })), ["bien", "mal", null]);
  assert.equal(de("USD por m²", { m2: 2500 }), null);  // sin parecidos no se sabe
  assert.deepEqual([60, 65, 70, 75, 80].map((rd) => de("Ruido de día", { rd })), ["bien", "bien", "medio", "mal", "mal"]);
  assert.deepEqual([1, 0].map((rh) => de("Inundación", { rh })), ["mal", "bien"]);
  assert.deepEqual([{ ev: "Reservado" }, {}].map((x) => de("Estado", x)), ["mal", null]);
  // en la planilla, con ese color de letra
  const zip = leerZip(f.favoritesXlsx(xs), cargar(["CRC_TABLE", "crc32"]).crc32);
  assert.ok(zip["xl/styles.xml"].includes(`<b/><sz val="11"/><color rgb="FF${f.TONOS.bien}"/>`));
});

test("el aire: el equipo instalado o solo la preinstalación", () => {
  const { exportAir } = cargar(["yesF", "yesNo", "exportAir"], { S: { state: { useDesc: true } } });
  assert.deepEqual([{ aire: 1 }, { aire: 2, aire_pre: 2 }, { aire_pre: 2 }, { aire: -1 }, {}].map((f) => exportAir({ f })), ["Sí", "Sí, y preinstalación", "Preinstalación", "No", null]);
});

test("Google Maps: el punto, o la dirección si el aviso no lo trae", () => {
  const { gmapsUrl } = cargar(["gmapsUrl"], { hasSpot: (x) => x.la != null, isPartido: (b) => b === "Vicente López" });
  const que = (x) => gmapsUrl(x) && decodeURIComponent(gmapsUrl(x).split("query=")[1]);
  assert.equal(que({ la: -34.6, lo: -58.4, a: "Thames 1174" }), "-34.6,-58.4");
  assert.equal(que({ la: -34.6, lo: -58.4, ca: 1, a: "Thames 1174" }), "Thames 1174, CABA");
  assert.equal(que({ a: "Borges 2700", b: "Vicente López", zo: "Olivos" }), "Borges 2700, Olivos, Buenos Aires");
  assert.equal(que({ a: "Palermo" }), null);
});

test("la planilla: todo centrado, y cada columna tan ancha como su texto", () => {
  const { xs, f } = planilla();
  xs[0].a = "La Rioja 167/69 9°A, entre Alsina e Hipólito Yrigoyen";
  const zip = leerZip(f.favoritesXlsx(xs), cargar(["CRC_TABLE", "crc32"]).crc32);
  const hoja = zip["xl/worksheets/sheet1.xml"];
  const anchos = [...hoja.matchAll(/<col min="(\d+)" max="\d+" width="(\d+)"/g)].map((m) => +m[2]);
  assert.equal(anchos[0], 9);  // Aviso
  assert.ok(anchos[1] > 26 && anchos[1] <= 52, `Dirección: ${anchos[1]}`);
  // en la primera hoja no hay nada alineado a la izquierda (la segunda sí, con sangría)
  const estilos = [...zip["xl/styles.xml"].matchAll(/<xf numFmtId[^>]*>(<alignment[^>]*\/>)<\/xf>/g)].map((m) => m[1]);
  const usados = new Set([...hoja.matchAll(/ s="(\d+)"/g)].map((m) => +m[1]));
  for (const i of usados) assert.match(estilos[i], /horizontal="center"/);
  assert.ok(estilos.some((e) => /horizontal="left" vertical="center" indent="1"/.test(e)));
});

test("cuántas líneas ocupa un texto en una columna", () => {
  const { wrapLines } = cargar(["wrapLines"]);
  assert.equal(wrapLines("Palermo", 22), 1);
  // (mejor de más que de menos: una línea que no entra en el alto no se ve)
  assert.equal(wrapLines("Pileta, Parrilla, SUM, Gimnasio, Solárium, Quincho, Sauna, spa o hidromasaje", 36), 3);
  assert.equal(wrapLines("una\ndos", 40), 2);
  assert.equal(wrapLines("Supercalifragilísticoespialidoso", 10), 4);  // una palabra larga se corta
  assert.equal(wrapLines("", 10), 1);
});

test("nombres de hoja y de columnas como los pide Excel", () => {
  const { colName, sheetName, sheetRef, xmlEsc } = cargar(["colName", "sheetName", "sheetRef", "xmlEsc"]);
  assert.deepEqual([0, 25, 26, 27, 701, 702].map(colName), ["A", "Z", "AA", "AB", "ZZ", "AAA"]);
  assert.equal(sheetName("Ana/Juan [casa]: 2026 y algo más largo que treinta y un"), "Ana Juan casa 2026 y algo más l");
  assert.equal(sheetRef("O'Brien"), "'O''Brien'");
  assert.equal(xmlEsc("a\u0001b<c>\"d\""), "ab&lt;c&gt;&quot;d&quot;");
});
