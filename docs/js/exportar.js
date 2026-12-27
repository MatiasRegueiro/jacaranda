'use strict';
// Descargar los favoritos en Excel (.xlsx) o en PDF: qué datos van en los dos, y el Excel (el PDF, en favoritos-pdf.js).
//
// El Excel se arma acá mismo, sin bibliotecas: un .xlsx es un .zip con unos archivos XML. Sigue el modelo de las
// planillas de compra: columnas agrupadas por tema (identificación, precio, ubicación, superficie, características,
// equipamiento, mis notas), cada grupo con su color, el encabezado fijo, filtros y el enlace a cada aviso. Las columnas
// que no tienen ningún dato no se ponen, salvo las de las notas: quedan vacías, para completar. Usa funciones de
// app/*.js (S, tidy, placeName…).

// ----------------------------------------------------------------------------
// Qué va en cada columna
// ----------------------------------------------------------------------------
const yesF = v => v === 1 || (v === 2 && S.state.useDesc);
const yesNo = v => (yesF(v) ? 'Sí' : v === -1 ? 'No' : null);
const featNames = (x, keys) => keys.filter(k => yesF(x.f[k])).map(featLabel);
const AMENITIES = ['pileta', 'parrilla', 'sum', 'gimnasio', 'solarium', 'quincho', 'cancha', 'spa', 'cowork', 'bicicletero'];
const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;

const exportAntig = x => (enObra(x) ? x.eo : x.an);
const exportRail = x => { const t = nearRail(x); return t ? `${lineName(station(t[0]))}, ${fmtDist(t[1])}` : null; };
const exportPay = x => (x.aq ? `Anticipo USD ${fmt(x.aq[0])}${x.aq[2] ? ` + ${x.aq[2]}` : ''}` : null);
const exportOutdoor = x => (featNames(x, ['balcon', 'terraza', 'patio', 'jardin']).join(', ')
  || (['balcon', 'terraza'].every(k => x.f[k] === -1) ? 'No' : null));
const exportWasher = x => {
  const out = [yesF(x.f.lavarropas) && 'Conexión', yesF(x.f.lavadero) && 'Lavadero', yesF(x.f.laundry) && 'Laundry'].filter(Boolean);
  return out.join(', ') || (x.f.lavarropas === -1 ? 'No' : null);
};
// El equipo instalado, o solo los caños («preinstalación»)
const exportAir = x => (yesF(x.f.aire) ? (yesF(x.f.aire_pre) ? 'Sí, y preinstalación' : 'Sí') : yesF(x.f.aire_pre) ? 'Preinstalación' : yesNo(x.f.aire));
const exportHeat = x => (yesF(x.f.losa_radiante) ? 'Losa radiante' : yesNo(x.f.calefaccion));
const exportWater = x => [yesF(x.f.termotanque) && 'Termotanque', yesF(x.f.calefon) && 'Calefón',
  yesF(x.f.agua_caliente_central) && 'Central'].filter(Boolean).join(', ') || null;
const exportKitchen = x => [yesF(x.f.cocina_separada) && 'Separada', yesF(x.f.horno) ? 'con horno' : yesF(x.f.solo_anafe) && 'solo anafe',
  yesF(x.f.gas) && 'gas natural'].filter(Boolean).join(', ').replace(/^./, c => c.toUpperCase()) || null;
const exportStatus = x => (x.gn ? 'Ya no está publicado' : x.ev || 'Disponible');

// El de los que le encantan (en el Excel y en el PDF)
const ORO = { borde: 'C8960C', fondo: 'FFF6D8', letra: '4A3600' };
const RAYA = 'E5E7EB';  // entre una fila y otra del Excel

// Los colores de algunos datos: a favor, intermedio y en contra. El precio, contra los parecidos (mismo barrio, ambientes y
// antigüedad); el ruido, como en los filtros: tranquila es menos de 70 dBA y muy ruidosa, 75 o más.
const TONOS = { bien: '1D7A46', medio: '9A5B00', mal: 'C2281D' };
const tonoPrecio = x => (x._c?.d < 0 ? 'bien' : x._c?.d > 0 ? 'mal' : null);
const tonoRuido = x => (!dayDb(x) ? null : dayDb(x) < 70 ? 'bien' : dayDb(x) < 75 ? 'medio' : 'mal');

// Los números van como números (en el Excel se ordenan y se suman), con el formato de cada uno: en el Excel, el código
// de formato; en el PDF, el texto
const EXPORT_FMT = {
  usd: ['"USD "#,##0', n => `USD ${fmt(n)}`],
  ars: ['"$ "#,##0', n => `$ ${fmt(n)}`],
  num: ['#,##0', n => fmt(n)],
  m2: ['#,##0.##', n => n.toLocaleString('es-AR', { maximumFractionDigits: 2 })],
  dist: ['#,##0" m"', n => fmtDist(n)],
  vs: ['0" % más caro";0" % más barato";"Igual que parecidos"', n => (n ? `${Math.abs(n)} % más ${n < 0 ? 'barato' : 'caro'}` : 'Igual que parecidos')],
  anios: ['[=0]"A estrenar";[=1]0" año";0" años"', n => (n ? plural(n, 'año', 'años') : 'A estrenar')],
};
// (con decimales, su formato; si no, el de los enteros: "42," quedaría mal)
const exportFmt = (v, f) => (typeof v !== 'number' ? null : f === 'm2' && Number.isInteger(v) ? 'num' : f || 'num');
const exportText = (v, f) => (typeof v === 'number' ? EXPORT_FMT[exportFmt(v, f)][1](v) : String(v));

// [grupo, color, columnas]. Cada columna: h (título), w (ancho), v (valor), y opcionales: fmt (el formato del número),
// link, b (en negrita), max (el ancho hasta el que se agranda si el texto es largo; si no, 40), keep (va aunque no tenga
// datos), escribir (es para completar: vacía queda en blanco y no con «—»), tono (su color: ver TONOS). Todo va centrado; lo que no entra en el
// ancho máximo sigue en otra línea. Para el PDF: ico (su ícono), pdf (el título, si es otro) y un (la unidad).
const ENCANTA_COL = 'Me encanta';
const EXPORT_GROUPS = [
  ['IDENTIFICACIÓN', '6366F1', [
    { h: 'Aviso', w: 9, v: x => (listingUrl(x.s[0]?.[1]) === '#' ? null : '🔗 Ver'), link: x => listingUrl(x.s[0]?.[1]), keep: true },
    { h: 'Dirección', w: 26, max: 52, v: x => direccion(x) || null, link: x => gmapsUrl(x), keep: true },
  ]],
  ['FINANCIERO', '059669', [
    { h: 'Precio (USD)', pdf: 'Precio', ico: 'precio', w: 14, v: x => totalPrice(x), fmt: 'usd', b: true, keep: true },
    { h: 'Expensas ($)', pdf: 'Expensas', ico: 'expensas', w: 13, v: x => x.ex, fmt: 'ars' },
    { h: 'USD por m²', ico: 'cuenta', w: 11, v: x => x.m2, fmt: 'num', tono: tonoPrecio },
    { h: 'Vs. parecidos', ico: 'balanza', w: 18, v: x => x._c?.d, fmt: 'vs', tono: tonoPrecio },
    { h: 'Bajó de precio', ico: 'baja', w: 24, v: x => (x.dr ? `${String(x.dr).replace('.', ',')} % (antes USD ${fmt(x.pp)})` : null), tono: () => 'bien' },
    { h: 'Forma de pago', ico: 'financiacion', w: 26, v: exportPay },
  ]],
  ['UBICACIÓN', 'DC2626', [
    { h: 'Barrio', ico: 'lugar', w: 22, v: x => placeName(x) },
    { h: 'Subte o tren', ico: 'bus', w: 20, v: exportRail },
    { h: 'Plaza o parque', ico: 'arbol', w: 13, v: x => (x.pv ? x.pv[1] : null), fmt: 'dist' },
    { h: 'Ruido de día', ico: 'parlante', w: 13, v: x => (dayDb(x) ? noiseBand(dayDb(x)) : null), tono: tonoRuido },
    { h: 'Inundación', ico: 'gota', w: 15, v: x => (!hasSpot(x) || isPartido(x.b) ? null : isFlood(x) ? 'Zona inundable' : 'No'), tono: x => (isFlood(x) ? 'mal' : 'bien') },
  ]],
  ['SUPERFICIE', 'D97706', [
    { h: 'Cubierta (m²)', pdf: 'Cubierta', un: ' m²', ico: 'cubierta', w: 11, v: x => x.sc, fmt: 'm2' },
    // (redondeada: 47 − 41,87 da 5,130000000000003)
    { h: 'Descubierta (m²)', pdf: 'Descubierta', un: ' m²', ico: 'sol', w: 14, v: x => (x.sc && x.st && x.st >= x.sc ? Math.round((x.st - x.sc) * 100) / 100 : null), fmt: 'm2' },
    { h: 'Total (m²)', pdf: 'Total', un: ' m²', ico: 'total', w: 11, v: x => x.st, fmt: 'm2' },
  ]],
  ['CARACTERÍSTICAS', '0284C7', [
    { h: 'Ambientes', ico: 'ambientes', w: 11, v: x => x.am },
    { h: 'Dormitorios', ico: 'dormitorios', w: 11, v: x => x.do },
    { h: 'Baños', ico: 'banos', w: 11, v: x => (x.ba == null ? null : x.to ? `${x.ba} + toilette` : x.ba) },
    { h: 'Disposición', ico: 'disposicion', w: 14, v: x => x.di },
    { h: 'Orientación', ico: 'orientacion', w: 13, v: x => (x.or ? ORIENT[x.or] : null) },
    { h: 'Antigüedad', ico: 'antiguedad', w: 17, v: exportAntig, fmt: 'anios' },
    { h: 'Cochera', ico: 'cochera', w: 10, v: x => { const c = cocheras(x); return c ? 'Sí' : c === 0 ? 'No' : null; } },
  ]],
  ['EQUIPAMIENTO', '7C3AED', [
    { h: 'Balcón o terraza', ico: 'balcon', w: 18, v: exportOutdoor },
    { h: 'Lavarropas', ico: 'lavarropas', w: 18, v: exportWasher },
    { h: 'Aire acondicionado', pdf: 'Aire acond.', ico: 'aire', w: 15, v: exportAir },
    { h: 'Calefacción', ico: 'calefaccion', w: 14, v: exportHeat },
    { h: 'Agua caliente', ico: 'termotanque', w: 22, v: exportWater },
    { h: 'Cocina', ico: 'horno', w: 22, v: exportKitchen },
    { h: 'Amenities', ico: 'pileta', w: 20, max: 56, v: x => featNames(x, AMENITIES).join(', ') || null },
  ]],
  ['MIS NOTAS', '475569', [
    { h: 'Estado', ico: 'tilde', w: 15, v: exportStatus, tono: x => (exportStatus(x) === 'Disponible' ? null : 'mal') },
    { h: 'Portales', ico: 'afuera', w: 20, max: 52, v: x => srcNames(x).join(', ') },
    { h: ENCANTA_COL, w: 12, v: x => (markFor(x).encanta ? 'Sí' : null), escribir: true },
    { h: 'Visitado', w: 10, v: x => (markFor(x).visited ? 'Sí' : null), escribir: true },
    { h: 'Contactado', w: 12, v: x => (markFor(x).contacted ? 'Sí' : null), escribir: true },
    { h: 'Mi nota', w: 40, max: 60, v: x => markFor(x).note || null, escribir: true },
  ]],
];

// Los que se están viendo en la lista de favoritos, en ese orden; los que le encantan, primero (aunque se hayan marcado
// recién: la lista se reordena después)
const exportItems = () => encantanPrimero(S.filtered.filter(x => markFor(x)[S.soloEncantan ? 'encanta' : 'fav']));

// Los grupos con las columnas que tienen algún dato (y sus valores y colores, ya calculados)
function exportTable(xs) {
  const groups = [];
  for (const [name, color, cols] of EXPORT_GROUPS) {
    const kept = cols.map(c => ({ ...c, vals: xs.map(x => { const v = c.v(x); return v === '' || v == null ? null : v; }), tonos: xs.map(x => TONOS[c.tono?.(x)] || null) }))
      .filter(c => c.keep || c.escribir || c.vals.some(v => v != null));
    if (kept.length) groups.push({ name, color, cols: kept });
  }
  return groups;
}

const exportName = ext => `${S.soloEncantan ? 'Me encantan' : 'Favoritos'} de ${S.profile || 'Jacarandá'} ${todayISO()}.${ext}`.replace(/[\\/:*?"<>|]/g, '');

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
  const xfs = [], dxfs = [], index = new Map();
  const add = (list, xml) => { let i = list.indexOf(xml); if (i < 0) i = list.push(xml) - 1; return i; };
  const NUM = Object.fromEntries(Object.keys(EXPORT_FMT).map((k, i) => [k, 164 + i]));
  // border: la línea de abajo de cada fila; sep: una línea a la izquierda, del color del grupo, donde empieza uno; marco: la
  // fila de uno que le encanta, con su borde dorado arriba y abajo (y en los lados que diga: 'left', 'right')
  const linea = (lado, grosor, color) => (color ? `<${lado} style="${grosor}"><color rgb="FF${color}"/></${lado}>` : `<${lado}/>`);
  const style = ({ font = {}, fill = null, border = false, sep = null, marco = null, fmt = null, h = 'center', wrap = false } = {}) => {
    const f = add(fonts, `<font>${font.b ? '<b/>' : ''}${font.u ? '<u/>' : ''}<sz val="${font.sz || 11}"/><color rgb="FF${font.color || '1F2937'}"/><name val="${font.name || 'Calibri'}"/><family val="2"/></font>`);
    const fi = fill ? add(fills, `<fill><patternFill patternType="solid"><fgColor rgb="FF${fill}"/><bgColor indexed="64"/></patternFill></fill>`) : 0;
    const b = marco ? add(borders, `<border>${marco.includes('left') ? linea('left', 'medium', ORO.borde) : linea('left', 'thin', sep)}${linea('right', 'medium', marco.includes('right') && ORO.borde)}${linea('top', 'medium', ORO.borde)}${linea('bottom', 'medium', ORO.borde)}<diagonal/></border>`)
      : border || sep ? add(borders, `<border>${linea('left', 'thin', sep)}<right/><top/>${linea('bottom', 'thin', border && RAYA)}<diagonal/></border>`) : 0;
    const key = [f, fi, b, fmt, h, wrap].join('|');
    if (!index.has(key)) {
      const nf = fmt ? NUM[fmt] : 0;
      index.set(key, xfs.push(`<xf numFmtId="${nf}" fontId="${f}" fillId="${fi}" borderId="${b}" xfId="0"${nf ? ' applyNumberFormat="1"' : ''} applyFont="1"${fi ? ' applyFill="1"' : ''}${b ? ' applyBorder="1"' : ''} applyAlignment="1"><alignment horizontal="${h}" vertical="center"${h === 'left' ? ' indent="1"' : ''}${wrap ? ' wrapText="1"' : ''}/></xf>`) - 1);
    }
    return index.get(key);
  };
  style();  // el 0: el de siempre
  // Los condicionales: { oro: negrita y fondo dorado; borde: el color de arriba y abajo; lados: { left: color, right: color } }
  const condicional = ({ oro = false, borde = null, lados = {} }) => add(dxfs, `<dxf>${oro ? `<font><b/></font><fill><patternFill patternType="solid"><fgColor rgb="FF${ORO.fondo}"/><bgColor rgb="FF${ORO.fondo}"/></patternFill></fill>` : ''}${borde
    ? `<border>${linea('left', 'thin', lados.left)}${linea('right', 'thin', lados.right)}${linea('top', 'thin', borde)}${linea('bottom', 'thin', borde)}<vertical/><horizontal/></border>` : ''}</dxf>`);
  const xml = () => `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
<numFmts count="${Object.keys(NUM).length}">${Object.entries(NUM).map(([k, n]) => `<numFmt numFmtId="${n}" formatCode="${xmlEsc(EXPORT_FMT[k][0])}"/>`).join('')}</numFmts>
<fonts count="${fonts.length}">${fonts.join('')}</fonts>
<fills count="${fills.length}">${fills.join('')}</fills>
<borders count="${borders.length}">${borders.join('')}</borders>
<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>
<cellXfs count="${xfs.length}">${xfs.join('')}</cellXfs>
<cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles>
<dxfs count="${dxfs.length}">${dxfs.join('')}</dxfs>
</styleSheet>`;
  return { style, condicional, xml };
}

// (formatos: [[rango, fórmula, estilo]]: los condicionales)
// Una hoja: rows = [[celda]], celda = { v, s, link } (v número o texto; null = vacía). hojas: cuántas de ancho al
// imprimirla (apaisada)
function xlsxSheet({ rows, widths, merges = [], freeze = null, filter = null, heights = {}, hojas = 0, header = '', formatos = [] }) {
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
${formatos.map(([rango, formula, estilo], i) => `<conditionalFormatting sqref="${rango}"><cfRule type="expression" dxfId="${estilo}" priority="${i + 1}"><formula>${xmlEsc(formula)}</formula></cfRule></conditionalFormatting>`).join('')}
${links.length ? `<hyperlinks>${links.map(([ref], i) => `<hyperlink ref="${ref}" r:id="rId${i + 1}"/>`).join('')}</hyperlinks>` : ''}
<pageMargins left="0.4" right="0.4" top="0.5" bottom="0.5" header="0.3" footer="0.3"/>
<pageSetup paperSize="9" orientation="${hojas ? 'landscape' : 'portrait'}" fitToWidth="${hojas || 1}" fitToHeight="0"/>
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
  // cada columna, tan ancha como su texto más largo (entre su ancho y su máximo). En negrita entran menos letras
  const letras = xs.map(x => (markFor(x).encanta ? 1 : 1.1));
  const fit = c => Math.min(c.max || 40, Math.max(c.w, ...c.vals.map((v, i) => (v == null ? 0 : Math.ceil([...exportText(v, c.fmt)].length / letras[i]) + 2))));
  for (const g of groups) g.cols = g.cols.map(c => ({ ...c, w: fit(c) }));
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
  const encantan = xs.filter(x => markFor(x).encanta).length, bordes = cols.map((_, i) => [!i && 'left', i === cols.length - 1 && 'right']);
  const celda = (c, zebra, extra) => ({ fill: zebra, border: true, sep: c.first ? c.color : null, wrap: true, ...extra });
  const heights = { 0: 22, 1: Math.max(32, 13 * Math.max(...cols.map(c => wrapLines(c.h, c.w, 0.95))) + 12) };
  const rows = [band, heads, ...xs.map((x, r) => {
    const zebra = r % 2 ? 'F8FAFC' : null, encanta = markFor(x).encanta;
    let lines = 1;
    const row = cols.map((c, i) => {
      const cell = (extra = {}) => celda(c, zebra, { marco: encanta ? bordes[i] : null, ...extra });
      const v = c.vals[r], url = v != null && c.link?.(x);
      if (v == null && c.escribir) return { v: null, s: st.style(cell()) };
      if (v == null) return { v: '—', s: st.style(cell({ font: { color: '9CA3AF' } })) };
      if (typeof v === 'string') lines = Math.max(lines, wrapLines(v, c.w, letras[r]));
      if (url) return { v, link: url, s: st.style(cell({ font: { color: '2563EB', u: true } })) };
      const color = c.tonos[r];
      return { v, s: st.style(cell({ font: { ...(c.b || color ? { b: true } : {}), ...(color ? { color } : {}) }, fmt: exportFmt(v, c.fmt) })) };
    });
    heights[r + 2] = Math.max(24, 15 * lines + 9);
    return row;
  })];
  const name = sheetName(S.profile), lastCol = colName(cols.length - 1), hasta = rows.length;
  // Los que le encantan van primero, con su borde (grueso, de los comunes: se ve en cualquier programa) y la negrita y el
  // fondo por un formato condicional: si se escribe «Sí» en otro, también se destaca. Al ordenar la planilla, los bordes
  // comunes no se mueven con la fila: otros dos condicionales los ponen donde van ahora y los tapan donde estaban.
  const col = colName(cols.findIndex(c => c.h === ENCANTA_COL)), encanta = fila => `AND($${col}${fila}<>"",$${col}${fila}<>"No")`, sigue = encantan + 3;
  const bordear = (de, a, regla, estilo, lado) => (de > a ? [] : [['A', 'A', { left: lado }], ['B', colName(cols.length - 2), {}], [lastCol, lastCol, { right: lado }]]
    .map(([izq, der, lados]) => [`${izq}${de}:${der}${a}`, regla, st.condicional({ ...estilo, lados })]));
  const formatos = [  // (en cada fila vale uno solo: no todos los programas los suman)
    ...(encantan ? [[`A3:${lastCol}${sigue - 1}`, encanta(3), st.condicional({ oro: true })]] : []),
    ...bordear(3, sigue - 1, `NOT(${encanta(3)})`, { borde: RAYA }, 'FFFFFF'), ...bordear(sigue, hasta, encanta(sigue), { oro: true, borde: ORO.borde }, ORO.borde)];
  const main = { name, ...xlsxSheet({
    rows, widths: cols.map(c => c.w), merges, freeze: { x: 2, y: 2 }, filter: `A2:${lastCol}${hasta}`, heights, hojas: 3, formatos,
    header: `Favoritos de ${S.profile || 'Jacarandá'}`,
  }) };
  const refs = { name: 'Referencias', ...xlsxSheet(referencesSheet(st, xs.length)) };
  return xlsxBook([main, refs], st, {
    title: `Favoritos de ${S.profile || ''}`.trim(),
    names: [
      ['_xlnm._FilterDatabase', 0, `${sheetRef(name)}!$A$2:$${lastCol}$${hasta}`],
      // (impresa, son tres hojas de ancho: en una no se leería. Cada una repite la dirección y los títulos)
      ['_xlnm.Print_Titles', 0, `${sheetRef(name)}!$A:$B,${sheetRef(name)}!$1:$2`],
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
    ['Dirección', 'Lleva a Google Maps.'],
    ['Precio (USD)', 'El precio publicado. Si el aviso publica solo un anticipo y dice las cuotas, el total estimado («Forma de pago» dice lo publicado).'],
    ['Vs. parecidos', 'El precio por m² comparado con otros parecidos: mismo barrio, mismos ambientes y antigüedad parecida (el valor del medio).'],
    ['Bajó de precio', 'La última baja de precio, y el precio de antes.'],
    ['Subte o tren', 'La estación más cercana, si está a menos de 1 km.'],
    ['Ruido de día', 'Según el mapa de ruido de la Ciudad (dBA: menos de 70 es una calle tranquila; 75 o más, una avenida).'],
    ['Inundación', 'Zonas de riesgo hídrico o calles que se anegan, según datos de la Ciudad.'],
    ['Descubierta (m²)', 'La superficie total menos la cubierta: balcón, terraza o patio.'],
    ['Equipamiento', 'Lo que dicen el aviso o su descripción.'],
    ['Aire acondicionado', '«Sí» es un equipo instalado. «Preinstalación» son solo los caños y la conexión: el equipo se compra aparte.'],
    ['Colores', 'Verde, a favor; rojo, en contra. El precio por m², contra los parecidos. El ruido: verde, menos de 70 dBA; naranja, de 70 a 75; rojo, 75 o más.'],
    [ENCANTA_COL, 'Los del corazón dorado: van primero, en negrita y con fondo y borde dorados. Si escribís «Sí» en otro, también se destaca.'],
    ['Visitado, Contactado y Mi nota', 'Lo que marcaste y anotaste en Jacarandá. Lo que escribas en la planilla queda solo en la planilla.'],
    ['—', 'El aviso no lo dice.'],
  ];
  const rows = [
    [{ v: `Favoritos de ${S.profile || ''}`.trim(), s: title }],
    [{ v: `${plural(n, 'departamento', 'departamentos')} · descargado el ${dmy(todayISO())} de jacaranda.dev.ar`, s: sub }],
    [],
    [{ v: 'Columna', s: head }, { v: 'Qué dice', s: head }],
    ...ROWS.map(([k, t]) => [{ v: k, s: key }, { v: t, s: text }]),
    [],
    [{ v: 'Orientación', s: head }, { v: 'Hacia dónde dan las ventanas', s: head }],
    [{ v: 'Norte o noreste', s: key }, { v: 'La más buscada en Buenos Aires: sol directo casi todo el día (luz y calor en invierno).', s: text }],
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
