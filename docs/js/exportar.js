'use strict';
/* Jacarandá: descargar los favoritos en Excel (.xlsx) o en PDF (para imprimir o guardar).

   El Excel se arma acá mismo, sin bibliotecas: un .xlsx es un .zip con unos archivos XML. Sigue el modelo de las
   planillas de compra: columnas agrupadas por tema (identificación, precio, ubicación, superficie,
   características, equipamiento, mis notas), cada grupo con su color, el encabezado fijo, filtros y el enlace a cada
   aviso. Las columnas que no tienen ningún dato no se ponen. El PDF es una vista para imprimir: una tabla para
   comparar y una ficha por departamento, con su foto. Usa funciones de app/*.js (S, fmt, tidy, placeName…). */

// ----------------------------------------------------------------------------
// Qué va en cada columna
// ----------------------------------------------------------------------------
const yesF = v => v === 1 || (v === 2 && S.state.useDesc);
const yesNo = v => (yesF(v) ? 'Sí' : v === -1 ? 'No' : null);
const featNames = (x, keys) => keys.filter(k => yesF(x.f[k])).map(featLabel);
const AMENITIES = ['pileta', 'parrilla', 'sum', 'gimnasio', 'solarium', 'quincho', 'cancha', 'spa', 'cowork', 'bicicletero'];
const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;

const exportAntig = x => (enObra(x) ? x.eo : x.an == null ? null : x.an === 0 ? 'A estrenar' : plural(x.an, 'año', 'años'));
const exportVs = x => (x._c ? (x._c.d < 0 ? `${-x._c.d} % más barato` : x._c.d > 0 ? `${x._c.d} % más caro` : 'Igual que parecidos') : null);
const exportRail = x => { const t = nearRail(x); return t ? `${lineName(station(t[0]))}, ${fmtDist(t[1])}` : null; };
const exportPay = x => (x.aq ? `Anticipo USD ${fmt(x.aq[0])}${x.aq[2] ? ` + ${x.aq[2]}` : ''}` : null);
const exportOutdoor = x => (featNames(x, ['balcon', 'terraza', 'patio', 'jardin']).join(', ')
  || (['balcon', 'terraza'].every(k => x.f[k] === -1) ? 'No' : null));
const exportWasher = x => {
  const out = [yesF(x.f.lavarropas) && 'Conexión', yesF(x.f.lavadero) && 'Lavadero', yesF(x.f.laundry) && 'Laundry'].filter(Boolean);
  return out.join(', ') || (x.f.lavarropas === -1 ? 'No' : null);
};
const exportHeat = x => (yesF(x.f.losa_radiante) ? 'Losa radiante' : yesNo(x.f.calefaccion));
const exportWater = x => [yesF(x.f.termotanque) && 'Termotanque', yesF(x.f.calefon) && 'Calefón',
  yesF(x.f.agua_caliente_central) && 'Central'].filter(Boolean).join(', ') || null;
const exportKitchen = x => [yesF(x.f.cocina_separada) && 'Separada', yesF(x.f.horno) ? 'con horno' : yesF(x.f.solo_anafe) && 'solo anafe',
  yesF(x.f.gas) && 'gas natural'].filter(Boolean).join(', ').replace(/^./, c => c.toUpperCase()) || null;
const exportStatus = x => (x.gn ? 'Ya no está publicado' : x.ev || 'Disponible');

// [grupo, color, columnas]. Cada columna: h (título), w (ancho), v (valor), y opcionales: fmt (número: usd, ars,
// num), link, b (en negrita), max (el ancho hasta el que se agranda si el texto es largo; si no, 40), keep (va aunque
// no tenga datos). Todo va centrado; lo que no entra en el ancho máximo sigue en otra línea.
const EXPORT_GROUPS = [
  ['IDENTIFICACIÓN', '6366F1', [
    { h: 'Aviso', w: 9, v: () => '🔗 Ver', link: x => listingUrl(x.s[0]?.[1]), keep: true },
    { h: 'Dirección', w: 26, max: 52, v: x => tidy(x.a) || null, keep: true },
  ]],
  ['FINANCIERO', '059669', [
    { h: 'Precio (USD)', w: 14, v: x => totalPrice(x), fmt: 'usd', b: true, keep: true },
    { h: 'Expensas ($)', w: 13, v: x => x.ex, fmt: 'ars' },
    { h: 'USD por m²', w: 11, v: x => x.m2, fmt: 'num' },
    { h: 'Vs. parecidos', w: 18, v: exportVs },
    { h: 'Bajó de precio', w: 24, v: x => (x.dr ? `${String(x.dr).replace('.', ',')} % (antes USD ${fmt(x.pp)})` : null) },
    { h: 'Forma de pago', w: 26, v: exportPay },
  ]],
  ['UBICACIÓN', 'DC2626', [
    { h: 'Barrio', w: 22, v: x => placeName(x) },
    { h: 'Subte o tren', w: 20, v: exportRail },
    { h: 'Plaza o parque', w: 13, v: x => (x.pv ? fmtDist(x.pv[1]) : null) },
    { h: 'Ruido de día', w: 13, v: x => (dayDb(x) ? noiseBand(dayDb(x)) : null) },
    { h: 'Inundación', w: 15, v: x => (!hasSpot(x) || isPartido(x.b) ? null : isFlood(x) ? 'Zona inundable' : 'No') },
  ]],
  ['SUPERFICIE', 'D97706', [
    { h: 'Cubierta (m²)', w: 11, v: x => x.sc, fmt: 'num' },
    { h: 'Descubierta (m²)', w: 14, v: x => (x.sc && x.st && x.st >= x.sc ? x.st - x.sc : null), fmt: 'num' },
    { h: 'Total (m²)', w: 11, v: x => x.st, fmt: 'num' },
  ]],
  ['CARACTERÍSTICAS', '0284C7', [
    { h: 'Ambientes', w: 11, v: x => x.am, fmt: 'num' },
    { h: 'Dormitorios', w: 11, v: x => x.do, fmt: 'num' },
    { h: 'Baños', w: 11, v: x => (x.ba == null ? null : x.to ? `${x.ba} + toilette` : x.ba), fmt: 'num' },
    { h: 'Disposición', w: 14, v: x => x.di },
    { h: 'Orientación', w: 13, v: x => (x.or ? ORIENT[x.or] : null) },
    { h: 'Antigüedad', w: 17, v: exportAntig },
    { h: 'Cochera', w: 10, v: x => { const c = cocheras(x); return c ? 'Sí' : c === 0 ? 'No' : null; } },
  ]],
  ['EQUIPAMIENTO', '7C3AED', [
    { h: 'Balcón o terraza', w: 18, v: exportOutdoor },
    { h: 'Lavarropas', w: 18, v: exportWasher },
    { h: 'Aire acondicionado', w: 15, v: x => yesNo(x.f.aire) },
    { h: 'Calefacción', w: 14, v: exportHeat },
    { h: 'Agua caliente', w: 22, v: exportWater },
    { h: 'Cocina', w: 22, v: exportKitchen },
    { h: 'Amenities', w: 20, max: 56, v: x => featNames(x, AMENITIES).join(', ') || null },
  ]],
  ['MIS NOTAS', '475569', [
    { h: 'Estado', w: 15, v: exportStatus },
    { h: 'Portales', w: 20, max: 52, v: x => srcNames(x).join(', ') },
    { h: 'Visitado', w: 10, v: x => (markFor(x).visited ? 'Sí' : null) },
    { h: 'Contactado', w: 12, v: x => (markFor(x).contacted ? 'Sí' : null) },
    { h: 'Mi nota', w: 24, max: 60, v: x => markFor(x).note || null },
  ]],
];

// Los favoritos del perfil, en el orden de la lista (o por precio, si no se está viendo la lista de favoritos)
function exportItems() {
  if (S.favView) return S.filtered.slice();
  const xs = [...S.items, ...(S.goneFavs || [])].filter(x => markFor(x).fav);
  return xs.sort((a, b) => (totalPrice(a) ?? Infinity) - (totalPrice(b) ?? Infinity));
}

// Los grupos con las columnas que tienen algún dato (y sus valores, ya calculados)
function exportTable(xs) {
  const groups = [];
  for (const [name, color, cols] of EXPORT_GROUPS) {
    const kept = cols.map(c => ({ ...c, vals: xs.map(x => { const v = c.v(x); return v === '' || v == null ? null : v; }) }))
      .filter(c => c.keep || c.vals.some(v => v != null));
    if (kept.length) groups.push({ name, color, cols: kept });
  }
  return groups;
}

const exportName = ext => `Favoritos de ${S.profile || 'Jacarandá'} ${new Date().toISOString().slice(0, 10)}.${ext}`.replace(/[\\/:*?"<>|]/g, '');

function download(blob, name) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 30000);
}

// ----------------------------------------------------------------------------
// ZIP (sin comprimir: los archivos son chicos) y Excel
// ----------------------------------------------------------------------------
const CRC_TABLE = Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xEDB88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});
function crc32(bytes) {
  let c = 0xFFFFFFFF;
  for (let i = 0; i < bytes.length; i++) c = CRC_TABLE[(c ^ bytes[i]) & 0xFF] ^ (c >>> 8);
  return (c ^ 0xFFFFFFFF) >>> 0;
}

// files: [[nombre, texto]] → bytes del .zip
function zipStore(files, when = new Date()) {
  const enc = new TextEncoder(), chunks = [], central = [];
  const time = (when.getHours() << 11) | (when.getMinutes() << 5) | (when.getSeconds() >> 1);
  const date = ((when.getFullYear() - 1980) << 9) | ((when.getMonth() + 1) << 5) | when.getDate();
  let offset = 0;
  for (const [name, text] of files) {
    const nb = enc.encode(name), body = enc.encode(text), crc = crc32(body);
    const head = new DataView(new ArrayBuffer(30));
    [[0, 0x04034b50, 4], [4, 20, 2], [6, 0x0800, 2], [8, 0, 2], [10, time, 2], [12, date, 2], [14, crc, 4],
      [18, body.length, 4], [22, body.length, 4], [26, nb.length, 2], [28, 0, 2]]
      .forEach(([at, v, n]) => (n === 4 ? head.setUint32(at, v, true) : head.setUint16(at, v, true)));
    const dir = new DataView(new ArrayBuffer(46));
    [[0, 0x02014b50, 4], [4, 20, 2], [6, 20, 2], [8, 0x0800, 2], [10, 0, 2], [12, time, 2], [14, date, 2], [16, crc, 4],
      [20, body.length, 4], [24, body.length, 4], [28, nb.length, 2], [30, 0, 2], [32, 0, 2], [34, 0, 2], [36, 0, 2],
      [38, 0, 4], [42, offset, 4]]
      .forEach(([at, v, n]) => (n === 4 ? dir.setUint32(at, v, true) : dir.setUint16(at, v, true)));
    chunks.push(new Uint8Array(head.buffer), nb, body);
    central.push(new Uint8Array(dir.buffer), nb);
    offset += 30 + nb.length + body.length;
  }
  const size = central.reduce((n, c) => n + c.length, 0);
  const end = new DataView(new ArrayBuffer(22));
  [[0, 0x06054b50, 4], [8, files.length, 2], [10, files.length, 2], [12, size, 4], [16, offset, 4]]
    .forEach(([at, v, n]) => (n === 4 ? end.setUint32(at, v, true) : end.setUint16(at, v, true)));
  const parts = [...chunks, ...central, new Uint8Array(end.buffer)];
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of parts) { out.set(p, at); at += p.length; }
  return out;
}

// (sin los caracteres de control que XML no admite: un aviso puede traer alguno)
const xmlEsc = s => [...String(s)].filter(c => c >= ' ' || c === '\t' || c === '\n' || c === '\r').join('')
  .replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const colName = i => { let s = ''; for (let n = i + 1; n; n = Math.floor((n - 1) / 26)) s = String.fromCharCode(65 + ((n - 1) % 26)) + s; return s; };
const sheetName = s => String(s || 'Favoritos').replace(/[\\/?*[\]:]/g, ' ').replace(/\s+/g, ' ').slice(0, 31).trim() || 'Favoritos';
const sheetRef = s => `'${s.replace(/'/g, "''")}'`;

// Estilos: cada combinación de letra, relleno, borde, formato y alineación es un número (cellXfs)
function xlsxStyles() {
  const fonts = ['<font><sz val="11"/><color rgb="FF1F2937"/><name val="Calibri"/><family val="2"/></font>'];
  const fills = ['<fill><patternFill patternType="none"/></fill>', '<fill><patternFill patternType="gray125"/></fill>'];
  const borders = ['<border><left/><right/><top/><bottom/><diagonal/></border>'];
  const xfs = [], index = new Map();
  const add = (list, xml) => { let i = list.indexOf(xml); if (i < 0) i = list.push(xml) - 1; return i; };
  const NUM = { usd: 164, ars: 165, num: 166 };
  // border: la línea de abajo de cada fila; sep: una línea a la izquierda, del color del grupo, donde empieza uno
  const style = ({ font = {}, fill = null, border = false, sep = null, fmt = null, h = 'center', wrap = false } = {}) => {
    const f = add(fonts, `<font>${font.b ? '<b/>' : ''}${font.u ? '<u/>' : ''}<sz val="${font.sz || 11}"/><color rgb="FF${font.color || '1F2937'}"/><name val="${font.name || 'Calibri'}"/><family val="2"/></font>`);
    const fi = fill ? add(fills, `<fill><patternFill patternType="solid"><fgColor rgb="FF${fill}"/><bgColor indexed="64"/></patternFill></fill>`) : 0;
    const b = border || sep ? add(borders, `<border>${sep ? `<left style="thin"><color rgb="FF${sep}"/></left>` : '<left/>'}<right/><top/>${border ? '<bottom style="thin"><color rgb="FFE5E7EB"/></bottom>' : '<bottom/>'}<diagonal/></border>`) : 0;
    const key = [f, fi, b, fmt, h, wrap].join('|');
    if (!index.has(key)) {
      const nf = fmt ? NUM[fmt] : 0;
      index.set(key, xfs.push(`<xf numFmtId="${nf}" fontId="${f}" fillId="${fi}" borderId="${b}" xfId="0"${nf ? ' applyNumberFormat="1"' : ''} applyFont="1"${fi ? ' applyFill="1"' : ''}${b ? ' applyBorder="1"' : ''} applyAlignment="1"><alignment horizontal="${h}" vertical="center"${h === 'left' ? ' indent="1"' : ''}${wrap ? ' wrapText="1"' : ''}/></xf>`) - 1);
    }
    return index.get(key);
  };
  style();  // el 0: el de siempre
  const xml = () => `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
<numFmts count="3"><numFmt numFmtId="164" formatCode="&quot;USD &quot;#,##0"/><numFmt numFmtId="165" formatCode="&quot;$ &quot;#,##0"/><numFmt numFmtId="166" formatCode="#,##0"/></numFmts>
<fonts count="${fonts.length}">${fonts.join('')}</fonts>
<fills count="${fills.length}">${fills.join('')}</fills>
<borders count="${borders.length}">${borders.join('')}</borders>
<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>
<cellXfs count="${xfs.length}">${xfs.join('')}</cellXfs>
<cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles>
</styleSheet>`;
  return { style, xml };
}

// Una hoja: rows = [[celda]], celda = { v, s, link } (v número o texto; null = vacía)
function xlsxSheet({ rows, widths, merges = [], freeze = null, filter = null, heights = {}, landscape = false, header = '' }) {
  const links = [];
  const data = rows.map((row, r) => `<row r="${r + 1}"${heights[r] ? ` ht="${heights[r]}" customHeight="1"` : ''}>${row.map((c, i) => {
    if (!c) return '';
    const ref = `${colName(i)}${r + 1}`, s = c.s ? ` s="${c.s}"` : '';
    if (c.link) links.push([ref, c.link]);
    if (c.v == null || c.v === '') return `<c r="${ref}"${s}/>`;
    return typeof c.v === 'number' ? `<c r="${ref}"${s}><v>${c.v}</v></c>`
      : `<c r="${ref}"${s} t="inlineStr"><is><t xml:space="preserve">${xmlEsc(c.v)}</t></is></c>`;
  }).join('')}</row>`).join('');
  const last = `${colName(Math.max(...rows.map(r => r.length)) - 1)}${rows.length}`;
  const pane = freeze ? `<pane${freeze.x ? ` xSplit="${freeze.x}"` : ''} ySplit="${freeze.y}" topLeftCell="${colName(freeze.x)}${freeze.y + 1}" activePane="${freeze.x ? 'bottomRight' : 'bottomLeft'}" state="frozen"/>` : '';
  const xml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">
<sheetPr><pageSetUpPr fitToPage="1"/></sheetPr><dimension ref="A1:${last}"/>
<sheetViews><sheetView workbookViewId="0" showGridLines="0">${pane}</sheetView></sheetViews>
<sheetFormatPr defaultRowHeight="15"/>
<cols>${widths.map((w, i) => `<col min="${i + 1}" max="${i + 1}" width="${w}" customWidth="1"/>`).join('')}</cols>
<sheetData>${data}</sheetData>
${filter ? `<autoFilter ref="${filter}"/>` : ''}
${merges.length ? `<mergeCells count="${merges.length}">${merges.map(m => `<mergeCell ref="${m}"/>`).join('')}</mergeCells>` : ''}
${links.length ? `<hyperlinks>${links.map(([ref], i) => `<hyperlink ref="${ref}" r:id="rId${i + 1}"/>`).join('')}</hyperlinks>` : ''}
<pageMargins left="0.4" right="0.4" top="0.5" bottom="0.5" header="0.3" footer="0.3"/>
<pageSetup paperSize="9" orientation="${landscape ? 'landscape' : 'portrait'}" fitToWidth="1" fitToHeight="0"/>
${header ? `<headerFooter><oddHeader>${xmlEsc(`&L&"Calibri,Bold"&11${header.replace(/&/g, '&&')}&R&"Calibri"&9&D`)}</oddHeader><oddFooter>${xmlEsc('&C&"Calibri"&9Página &P de &N')}</oddFooter></headerFooter>` : ''}
</worksheet>`;
  const rels = links.length ? `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${links.map(([, url], i) => `<Relationship Id="rId${i + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/hyperlink" Target="${xmlEsc(url)}" TargetMode="External"/>`).join('')}</Relationships>` : null;
  return { xml, rels };
}

// El libro: sheets = [{ name, ...xlsxSheet }], names = definidos (filtro, títulos para imprimir)
function xlsxBook(sheets, styles, { title, names = [] }) {
  const now = new Date().toISOString().replace(/\.\d+Z$/, 'Z');
  const files = [
    ['[Content_Types].xml', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>${sheets.map((_, i) => `<Override PartName="/xl/worksheets/sheet${i + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`).join('')}<Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/><Override PartName="/docProps/core.xml" ContentType="application/vnd.openxmlformats-package.core-properties+xml"/><Override PartName="/docProps/app.xml" ContentType="application/vnd.openxmlformats-officedocument.extended-properties+xml"/></Types>`],
    ['_rels/.rels', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/><Relationship Id="rId2" Type="http://schemas.openxmlformats.org/package/2006/relationships/metadata/core-properties" Target="docProps/core.xml"/><Relationship Id="rId3" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/extended-properties" Target="docProps/app.xml"/></Relationships>`],
    ['docProps/core.xml', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:dcterms="http://purl.org/dc/terms/" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance"><dc:title>${xmlEsc(title)}</dc:title><dc:creator>Jacarandá</dc:creator><dcterms:created xsi:type="dcterms:W3CDTF">${now}</dcterms:created><dcterms:modified xsi:type="dcterms:W3CDTF">${now}</dcterms:modified></cp:coreProperties>`],
    ['docProps/app.xml', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Properties xmlns="http://schemas.openxmlformats.org/officeDocument/2006/extended-properties"><Application>Jacarandá</Application></Properties>`],
    ['xl/workbook.xml', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><bookViews><workbookView/></bookViews><sheets>${sheets.map((sh, i) => `<sheet name="${xmlEsc(sh.name)}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`).join('')}</sheets>${names.length ? `<definedNames>${names.map(([name, sheet, ref]) => `<definedName name="${name}" localSheetId="${sheet}"${name.endsWith('FilterDatabase') ? ' hidden="1"' : ''}>${xmlEsc(ref)}</definedName>`).join('')}</definedNames>` : ''}</workbook>`],
    ['xl/_rels/workbook.xml.rels', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${sheets.map((_, i) => `<Relationship Id="rId${i + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${i + 1}.xml"/>`).join('')}<Relationship Id="rId${sheets.length + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/></Relationships>`],
    ['xl/styles.xml', styles.xml()],
  ];
  sheets.forEach((sh, i) => {
    files.push([`xl/worksheets/sheet${i + 1}.xml`, sh.xml]);
    if (sh.rels) files.push([`xl/worksheets/_rels/sheet${i + 1}.xml.rels`, sh.rels]);
  });
  return zipStore(files);
}

// Cuántas líneas ocupa un texto en una columna de ancho w (aproximado: en Calibri 11 entran unas 1,1 letras por
// unidad de ancho, menos el margen; en los títulos, en Arial 10 negrita, 0,95). Sirve para dar a cada fila su alto:
// con el alto puesto, Excel no lo calcula.
function wrapLines(text, w, perUnit = 1.1) {
  const cap = Math.max(1, Math.floor((w - 1) * perUnit));
  let lines = 0;
  for (const par of String(text).split('\n')) {
    let len = 0;
    lines++;
    for (const word of par.split(/\s+/).filter(Boolean)) {
      const n = [...word].length;
      if (len && len + 1 + n <= cap) len += 1 + n;
      else {
        if (len) lines++;
        len = n;
      }
      while (len > cap) { lines++; len -= cap; }
    }
  }
  return Math.max(1, lines);
}

// Los favoritos como planilla (bytes del .xlsx)
function favoritesXlsx(xs) {
  const st = xlsxStyles(), groups = exportTable(xs);
  // cada columna, tan ancha como su texto más largo (entre su ancho y su máximo)
  const shown = (v, f) => (typeof v !== 'number' ? String(v) : { usd: 'USD ', ars: '$ ' }[f] || '') + fmt(v);
  const fit = c => Math.min(c.max || 40, Math.max(c.w, ...c.vals.filter(v => v != null).map(v => Math.ceil([...shown(v, c.fmt)].length / 1.1) + 2)));
  for (const g of groups) g.cols = g.cols.map(c => ({ ...c, w: c.link ? c.w : fit(c) }));
  const cols = groups.flatMap(g => g.cols.map((c, i) => ({ ...c, color: g.color, first: i === 0 && g !== groups[0] })));
  const headFont = { b: true, sz: 10, color: 'FFFFFF', name: 'Arial' };
  const band = [], heads = [], merges = [];
  let at = 0;
  for (const g of groups) {
    const s = st.style({ font: headFont, fill: g.color });
    g.cols.forEach((c, i) => {
      band.push({ v: i ? null : g.name, s });
      heads.push({ v: c.h, s: st.style({ font: headFont, fill: g.color, wrap: true }) });
    });
    if (g.cols.length > 1) merges.push(`${colName(at)}1:${colName(at + g.cols.length - 1)}1`);
    at += g.cols.length;
  }
  const cell = (c, zebra, extra = {}) => ({ fill: zebra, border: true, sep: c.first ? c.color : null, wrap: true, ...extra });
  const heights = { 0: 22, 1: Math.max(32, 13 * Math.max(...cols.map(c => wrapLines(c.h, c.w, 0.95))) + 12) };
  const rows = [band, heads, ...xs.map((x, r) => {
    const zebra = r % 2 ? 'F8FAFC' : null;
    let lines = 1;
    const row = cols.map(c => {
      const v = c.vals[r];
      if (c.link) {
        const url = c.link(x);
        if (url && url !== '#') return { v, link: url, s: st.style(cell(c, zebra, { font: { color: '2563EB', u: true } })) };
      }
      if (v == null || c.link) return { v: '—', s: st.style(cell(c, zebra, { font: { color: '9CA3AF' } })) };
      if (typeof v === 'string') lines = Math.max(lines, wrapLines(v, c.w));
      return { v, s: st.style(cell(c, zebra, { font: c.b ? { b: true } : {}, fmt: typeof v === 'number' ? c.fmt : null })) };
    });
    heights[r + 2] = Math.max(24, 15 * lines + 9);
    return row;
  })];
  const name = sheetName(S.profile), lastCol = colName(cols.length - 1);
  const main = { name, ...xlsxSheet({
    rows, widths: cols.map(c => c.w), merges, freeze: { x: 2, y: 2 }, filter: `A2:${lastCol}${rows.length}`, heights, landscape: true,
    header: `Favoritos de ${S.profile || 'Jacarandá'}`,
  }) };
  const refs = { name: 'Referencias', ...xlsxSheet(referencesSheet(st, xs.length)) };
  return xlsxBook([main, refs], st, {
    title: `Favoritos de ${S.profile || ''}`.trim(),
    names: [
      ['_xlnm._FilterDatabase', 0, `${sheetRef(name)}!$A$2:$${lastCol}$${rows.length}`],
      ['_xlnm.Print_Titles', 0, `${sheetRef(name)}!$1:$2`],
    ],
  });
}

// La segunda hoja: qué dice cada columna que no es obvia, y una nota sobre la orientación
function referencesSheet(st, n) {
  const title = st.style({ font: { b: true, sz: 16 }, h: 'left' });
  const sub = st.style({ font: { sz: 10, color: '6B7280' }, h: 'left' });
  const head = st.style({ font: { b: true, sz: 10, color: 'FFFFFF', name: 'Arial' }, fill: '475569', h: 'left' });
  const key = st.style({ font: { b: true }, border: true, h: 'left' });
  const text = st.style({ border: true, h: 'left', wrap: true });
  const ROWS = [
    ['Aviso', 'El enlace al aviso. Si el departamento está en varios portales, va al primero; los demás están en «Portales».'],
    ['Precio (USD)', 'El precio publicado. Si el aviso publica solo un anticipo y dice las cuotas, el total estimado («Forma de pago» dice lo publicado).'],
    ['Vs. parecidos', 'El precio por m² comparado con otros parecidos: mismo barrio, mismos ambientes y antigüedad parecida (el valor del medio).'],
    ['Bajó de precio', 'La última baja de precio, y el precio de antes.'],
    ['Subte o tren', 'La estación más cercana, si está a menos de 1 km.'],
    ['Ruido de día', 'Según el mapa de ruido de la Ciudad (dBA: 55 es una calle tranquila; 70, una avenida).'],
    ['Inundación', 'Zonas de riesgo hídrico o calles que se anegan, según datos de la Ciudad.'],
    ['Descubierta (m²)', 'La superficie total menos la cubierta: balcón, terraza o patio.'],
    ['Equipamiento', 'Lo que dicen el aviso o su descripción.'],
    ['—', 'El aviso no lo dice.'],
  ];
  const rows = [
    [{ v: `Favoritos de ${S.profile || ''}`.trim(), s: title }],
    [{ v: `${plural(n, 'departamento', 'departamentos')} · descargado el ${dmy(new Date().toISOString())} de jacaranda.dev.ar`, s: sub }],
    [],
    [{ v: 'Columna', s: head }, { v: 'Qué dice', s: head }],
    ...ROWS.map(([k, t]) => [{ v: k, s: key }, { v: t, s: text }]),
    [],
    [{ v: 'Orientación', s: head }, { v: 'Hacia dónde dan las ventanas', s: head }],
    [{ v: 'Norte o noroeste', s: key }, { v: 'La más buscada en Buenos Aires: sol directo casi todo el día (luz y calor en invierno).', s: text }],
    [{ v: 'Este', s: key }, { v: 'Sol de mañana; más fresco a la tarde.', s: text }],
    [{ v: 'Oeste', s: key }, { v: 'Sol de tarde: luminoso, pero caluroso en verano.', s: text }],
    [{ v: 'Sur', s: key }, { v: 'Casi sin sol directo: luz pareja, más frío en invierno.', s: text }],
  ];
  const heights = { 0: 28, 1: 18 };
  rows.forEach((r, i) => {
    if (r[1]?.s === text) heights[i] = Math.max(22, 15 * wrapLines(r[1].v, 88) + 7);
    else if (r[0]?.s === head) heights[i] = 24;
  });
  return { rows, widths: [22, 90], heights };
}

function exportExcel() {
  const xs = exportItems();
  if (!xs.length) { toast('Todavía no tenés favoritos: marcalos con el ♡ y después descargalos.', 5000); return; }
  download(new Blob([favoritesXlsx(xs)], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }), exportName('xlsx'));
  toast(`Listo: se descargó el Excel con ${plural(xs.length, 'favorito', 'favoritos')}.`, 5000);
}

// ----------------------------------------------------------------------------
// PDF: una vista para imprimir (o guardar como PDF desde la ventana de impresión)
// ----------------------------------------------------------------------------
function printViewHTML(xs) {
  const groups = exportTable(xs), col = h => groups.flatMap(g => g.cols).find(c => c.h === h);
  const val = (h, i) => col(h)?.vals[i] ?? null;
  const usd = v => (v == null ? '—' : `USD ${fmt(v)}`);
  const m2 = (x, i) => [val('Cubierta (m²)', i), val('Total (m²)', i)].filter(v => v != null).map(fmt).join(' / ') || '—';
  const today = new Date().toLocaleDateString('es-AR', { day: 'numeric', month: 'long', year: 'numeric' });
  const rows = xs.map((x, i) => `<tr>
      <td class="pv-n">${i + 1}</td>
      <td><b>${esc(tidy(x.a) || 'Sin dirección')}</b><span>${esc(placeName(x))}</span></td>
      <td class="r">${usd(totalPrice(x))}</td>
      <td class="r">${x.m2 ? fmt(x.m2) : '—'}</td>
      <td class="r">${x.ex ? `$ ${fmt(x.ex)}` : '—'}</td>
      <td class="c">${x.am ?? '—'}</td>
      <td class="c">${m2(x, i)}</td>
      <td>${esc(exportAntig(x) || '—')}</td>
      <td class="nw">${esc(exportVs(x) || '—')}</td></tr>`).join('');
  const cards = xs.map((x, i) => {
    const mono = x.am === 1 && !x.do;
    const facts = [mono ? 'Monoambiente' : x.am != null && `${x.am} amb.`, !mono && x.do != null && `${x.do} dorm.`,
      x.ba != null && plural(x.ba, 'baño', 'baños'), m2(x, i) !== '—' && `${m2(x, i)} m²`, exportAntig(x), x.di,
      x.or && `Orientación ${ORIENT[x.or].toLowerCase()}`].filter(Boolean);
    const eq = [val('Balcón o terraza', i) !== 'No' && val('Balcón o terraza', i), val('Lavarropas', i) !== 'No' && val('Lavarropas', i) && `Lavarropas: ${val('Lavarropas', i)}`,
      val('Aire acondicionado', i) === 'Sí' && 'Aire acondicionado', val('Calefacción', i) && val('Calefacción', i) !== 'No' && (val('Calefacción', i) === 'Sí' ? 'Calefacción' : val('Calefacción', i)),
      val('Cochera', i) === 'Sí' && 'Cochera', ...featNames(x, AMENITIES)].filter(Boolean);
    const near = [exportRail(x), x.pv && `Plaza a ${fmtDist(x.pv[1])}`, dayDb(x) && `Ruido de día ${noiseBand(dayDb(x))}`,
      val('Inundación', i) === 'Zona inundable' && 'Zona inundable'].filter(Boolean);
    const note = markFor(x).note, ph = safeImg(x.ph?.[0]);
    const links = x.s.map((s, k) => `<a href="${esc(listingUrl(s[1]))}">${esc(srcNames(x)[k])}</a>`).join(' · ');
    return `<article class="pv-card">
      <div class="pv-photo">${ph ? `<img src="${esc(ph)}" alt="" referrerpolicy="no-referrer">` : '<span>Sin foto</span>'}<i>${i + 1}</i></div>
      <div class="pv-body">
        <div class="pv-price"><b>${totalPrice(x) == null ? 'Precio a consultar' : usd(totalPrice(x))}</b>${x.m2 ? `<span>USD ${fmt(x.m2)}/m²</span>` : ''}${x.ex ? `<span>+ $ ${fmt(x.ex)} de expensas</span>` : ''}${x.gn ? '<em>Ya no está publicado</em>' : x.ev ? `<em>${esc(x.ev)}</em>` : ''}</div>
        <h3>${esc(tidy(x.a) || 'Sin dirección')} <small>${esc(placeName(x))}</small></h3>
        <p class="pv-facts">${facts.map(esc).join(' · ')}</p>
        ${eq.length ? `<p class="pv-chips">${eq.map(t => `<span>${esc(t)}</span>`).join('')}</p>` : ''}
        ${near.length ? `<p class="pv-near">${near.map(esc).join(' · ')}</p>` : ''}
        ${exportVs(x) || x.dr ? `<p class="pv-deal">${[x._c && (x._c.d ? `${exportVs(x)} que parecidos` : exportVs(x)), x.dr && `bajó ${String(x.dr).replace('.', ',')} % (antes USD ${fmt(x.pp)})`].filter(Boolean).map(esc).join(' · ')}</p>` : ''}
        ${note ? `<p class="pv-note">${esc(note)}</p>` : ''}
        <p class="pv-links">${links}</p>
      </div></article>`;
  }).join('');
  return `<header class="pv-head"><div><h1>Favoritos de ${esc(S.profile || '')}</h1><p>${plural(xs.length, 'departamento', 'departamentos')} · ${esc(today)} · jacaranda.dev.ar</p></div><img src="${SITIO}icon.svg" alt="" class="pv-logo"></header>
    <table class="pv-table"><thead><tr><th>#</th><th>Dirección</th><th class="r">Precio</th><th class="r">USD/m²</th><th class="r">Expensas</th><th class="c">Amb.</th><th class="c">m² (cub. / tot.)</th><th>Antigüedad</th><th>Vs. parecidos</th></tr></thead><tbody>${rows}</tbody></table>
    <section class="pv-cards">${cards}</section>`;
}

async function exportPdf() {
  const xs = exportItems();
  if (!xs.length) { toast('Todavía no tenés favoritos: marcalos con el ♡ y después descargalos.', 5000); return; }
  $('#printView')?.remove();
  const view = document.createElement('div');
  view.id = 'printView';
  view.innerHTML = printViewHTML(xs);
  document.body.appendChild(view);
  document.body.classList.add('printing');
  // que carguen las fotos antes de imprimir (hasta 4 segundos)
  const imgs = [...view.querySelectorAll('img')];
  await Promise.race([Promise.all(imgs.map(i => (i.complete ? null : new Promise(r => { i.onload = i.onerror = r; })))), new Promise(r => setTimeout(r, 4000))]);
  const done = () => { document.body.classList.remove('printing'); view.remove(); removeEventListener('afterprint', done); };
  addEventListener('afterprint', done);
  toast('En la ventana de impresión elegí «Guardar como PDF» (o una impresora).', 6000);
  window.print();
}
