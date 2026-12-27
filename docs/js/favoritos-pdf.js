'use strict';
// El PDF de los favoritos: una hoja por departamento, con seis fotos, los mismos datos que el Excel (exportar.js) con
// los íconos de la ficha, el mapa de la cuadra y un casillero para las notas que se escribe en el mismo PDF.
//
// Las fotos las prepara la PC de casa (jacaranda/fotos.py): los portales las dejan ver, pero no leer desde otra
// página. Si de alguno todavía no están, se usan las de los portales que sí dejan.

const FP = {
  margen: 34, tinta: '#1e2b25', gris: '#616d67', claro: '#a3ada8', raya: '#dde3e0', violeta: '#7656c8', enlace: '#4f3594',
  aviso: '#b2462e', nota: '#fffbea', bordeNota: '#cbb877', sinFoto: '#eef2f0',
  notas: 14 + 14 + 16 + 95 + 14,  // lo que ocupan, como mínimo, con sus márgenes
  mapa: 190,  // el ancho del mapa, al lado de las notas
  // los grupos del Excel, en tres columnas (las notas van abajo)
  columnas: [
    [['Precio y gastos', 'FINANCIERO'], ['Superficie', 'SUPERFICIE']],
    [['Ubicación', 'UBICACIÓN'], ['Características', 'CARACTERÍSTICAS']],
    [['Equipamiento', 'EQUIPAMIENTO'], ['El aviso', 'MIS NOTAS']],
  ],
};
// Los servidores que dejan leer sus fotos desde esta página
const FOTOS_LEGIBLES = /^https:\/\/(www\.argenprop\.com|cdn-images\.xintelweb\.com)\//;
const FOTOS_PDF = 6;

// Dónde va cada foto, según cuántas hay: [columna, fila, columnas que ocupa, filas], de una grilla de 6 × 6
const GRILLAS = {
  1: [[1, 0, 4, 6]],
  2: [[0, 0, 3, 6], [3, 0, 3, 6]],
  3: [[0, 0, 4, 6], [4, 0, 2, 3], [4, 3, 2, 3]],
  4: [[0, 0, 4, 6], [4, 0, 2, 2], [4, 2, 2, 2], [4, 4, 2, 2]],
  5: [[0, 0, 3, 3], [3, 0, 3, 3], [0, 3, 2, 3], [2, 3, 2, 3], [4, 3, 2, 3]],
  6: [[0, 0, 2, 3], [2, 0, 2, 3], [4, 0, 2, 3], [0, 3, 2, 3], [2, 3, 2, 3], [4, 3, 2, 3]],
};

function fotosEnLaHoja(pdf, fotos, url, y, alto) {
  const { margen } = FP, sep = 5, ancho = PDF_ANCHO - 2 * margen, celda = [(ancho + sep) / 6, (alto + sep) / 6];
  if (!fotos.length) {
    pdf.caja(margen, y, ancho, alto, { fondo: FP.sinFoto, radio: 5 });
    const texto = 'Las fotos están en el aviso', estilo = { letra: 'fuerte', px: 10 };
    pdf.texto(texto, (PDF_ANCHO - pdf.medir(texto, estilo)) / 2, y + alto / 2 + 3, { ...estilo, color: FP.enlace });
  }
  GRILLAS[fotos.length]?.forEach(([c, f, cs, fs], i) => pdf.foto(fotos[i], margen + c * celda[0], y + f * celda[1], cs * celda[0] - sep, fs * celda[1] - sep, { radio: 4 }));
  if (url) pdf.enlace(url, margen, y, ancho, alto);
}

// Un renglón de datos: ícono, qué es y el valor a la derecha (en varias líneas si no entra). Devuelve su alto.
function datoEnLaHoja(pdf, { ico, titulo, valor, enlaces, tono }, x, y, ancho) {
  const chico = { px: 9.2 }, fuerte = { letra: 'fuerte', px: 9.4 }, alto = 11.4, renglon = 17.5;
  const libre = ancho - 17 - pdf.medir(titulo, chico) - 8;
  pdf.icono(ICONOS[ico], x, y + 3, 11.5, FP.violeta);
  pdf.texto(titulo, x + 17, y + 12.2, { ...chico, color: FP.gris });
  // cada portal es un enlace: van de a uno por línea si no entran juntos
  if (enlaces) {
    let linea = 0, usado = 0;
    const filas = [[]];
    for (const e of enlaces) {
      const w = pdf.medir(e.texto, fuerte) + (usado ? pdf.medir(', ', fuerte) : 0);
      if (usado && usado + w > libre) { filas.push([]); linea++; usado = 0; }
      filas[linea].push(e);
      usado += pdf.medir(e.texto, fuerte) + (filas[linea].length > 1 ? pdf.medir(', ', fuerte) : 0);
    }
    filas.forEach((fila, i) => {
      let der = x + ancho;
      for (const [k, e] of [...fila.entries()].reverse()) {
        if (k < fila.length - 1 || i < filas.length - 1) der = pdf.texto(k < fila.length - 1 ? ', ' : ',', der, y + 12.2 + i * alto, { ...fuerte, color: FP.gris, alinea: 'der' });
        const izq = pdf.texto(e.texto, der, y + 12.2 + i * alto, { ...fuerte, color: e.url ? FP.enlace : FP.tinta, alinea: 'der' });
        if (e.url) pdf.enlace(e.url, izq, y + 3 + i * alto, der - izq, alto);
        der = izq;
      }
    });
    return renglon + linea * alto;
  }
  const lineas = valor == null ? ['—'] : pdf.renglones(valor, libre, fuerte);
  lineas.forEach((t, i) => pdf.texto(t, x + ancho, y + 12.2 + i * alto, { ...fuerte, color: valor == null ? FP.claro : tono ? `#${tono}` : FP.tinta, alinea: 'der' }));
  return renglon + (lineas.length - 1) * alto;
}

// Todos los datos, en tres columnas. Devuelve dónde termina la más larga.
function datosEnLaHoja(pdf, grupos, i, enlaces, y) {
  const { margen } = FP, sep = 20, ancho = (PDF_ANCHO - 2 * margen - 2 * sep) / 3;
  return Math.max(...FP.columnas.map((columna, c) => {
    const x0 = margen + c * (ancho + sep);
    let yy = y;
    columna.forEach(([titulo, clave], k) => {
      const cols = (grupos.find(g => g.name === clave)?.cols || []).filter(col => col.ico);
      if (!cols.length) return;
      if (k) yy += 10;
      pdf.texto(titulo, x0, yy + 9, { letra: 'fuerte', px: 11, color: FP.tinta });
      yy += 15;
      for (const col of cols) {
        pdf.linea(x0, yy, x0 + ancho, yy, { color: FP.raya });
        const v = col.vals[i];
        yy += datoEnLaHoja(pdf, { ico: col.ico, titulo: col.pdf || col.h, valor: v == null ? null : exportText(v, col.fmt) + (col.un || ''), enlaces: col.h === 'Portales' ? enlaces : null, tono: col.tonos[i] }, x0, yy, ancho);
      }
    });
    return yy;
  }));
}

// Para medir sin dibujar
const borrador = pdf => Object.assign(Object.create(pdf), {
  icono() {}, linea() {}, enlace() {},
  texto: (t, x, y, estilo) => (estilo.alinea === 'der' ? x - pdf.medir(t, estilo) : x),
});

// El mapa, que al tocarlo abre Google Maps
function mapaEnLaHoja(pdf, x, mapa, url, xm, y, h) {
  const w = FP.mapa, letra = { px: 6 }, credito = '© OpenStreetMap', wc = pdf.medir(credito, letra) + 6;
  pdf.foto(mapa, xm, y, w, h, { radio: 4 });
  pdf.caja(xm + w - wc - 3, y + h - 12, wc, 9, { fondo: '#ffffff', radio: 2 });
  pdf.texto(credito, xm + w - wc, y + h - 5.4, { ...letra, color: FP.gris });
  if (x.ca) {
    const aprox = 'Ubicación aproximada', wa = pdf.medir(aprox, { px: 7 }) + 8;
    pdf.caja(xm + 4, y + 4, wa, 11, { fondo: '#ffffff', radio: 2 });
    pdf.texto(aprox, xm + 8, y + 12, { px: 7, color: FP.gris });
  }
  pdf.caja(xm, y, w, h, { borde: FP.raya, radio: 4 });
  if (url) pdf.enlace(url, xm, y, w, h);
}

// La hoja de uno que le encanta: un marco dorado, con el corazón arriba
function marcoDorado(pdf) {
  const borde = 16, alto = 16, texto = 'Me encanta', estilo = { letra: 'fuerte', px: 9.5 }, ancho = pdf.medir(texto, estilo) + 31, x = (PDF_ANCHO - ancho) / 2;
  pdf.caja(borde, borde, PDF_ANCHO - 2 * borde, PDF_ALTO - 2 * borde, { borde: `#${ORO.borde}`, grosor: 3, radio: 12 });
  pdf.caja(x, borde - alto / 2, ancho, alto, { fondo: `#${ORO.fondo}`, borde: `#${ORO.borde}`, grosor: 1.2, radio: alto / 2 });
  pdf.icono(ICONOS.corazon, x + 8, borde - 5.7, 11, `#${ORO.borde}`, { lleno: true });
  pdf.texto(texto, x + 22, borde + 3.4, { ...estilo, color: `#${ORO.letra}` });
}

// La hoja de un departamento. grupos: los del Excel, ya con sus valores; i: cuál es
function hojaDeFavorito(pdf, x, i, n, grupos, fotos, mapa) {
  const { margen } = FP, der = PDF_ANCHO - margen, dir = direccion(x) || 'Sin dirección', precio = totalPrice(x), mk = markFor(x);
  const enlaces = x.s.map((s, k) => ({ texto: srcNames(x)[k], url: listingUrl(s[1]) })).map(e => (e.url === '#' ? { ...e, url: null } : e));
  const url = enlaces[0]?.url;
  pdf.hoja(`${i + 1}. ${mk.encanta ? '♥ ' : ''}${dir}${precio ? ` · USD ${fmt(precio)}` : ''}`);
  if (mk.encanta) marcoDorado(pdf);
  // arriba: la dirección y el precio
  const textoPrecio = precio ? `USD ${fmt(precio)}` : 'Precio a consultar', serif = { letra: 'titulo', px: 19 };
  pdf.texto(textoPrecio, der, margen + 15, { ...serif, color: FP.tinta, alinea: 'der' });
  const libre = PDF_ANCHO - 2 * margen - pdf.medir(textoPrecio, serif) - 18;
  let px = 19;
  while (px > 13 && pdf.medir(dir, { letra: 'titulo', px }) > libre) px -= 0.5;
  const [primera, ...resto] = pdf.renglones(dir, libre, { letra: 'titulo', px });
  pdf.texto(primera, margen, margen + 15, { letra: 'titulo', px, color: FP.tinta });
  if (resto.length) pdf.texto(resto.join(' '), margen, margen + 15 + px * 1.15, { letra: 'titulo', px, color: FP.tinta });
  let y = margen + 30 + (resto.length ? px * 1.15 : 0);
  pdf.texto(placeName(x), margen, y, { px: 10, color: FP.gris });
  // la dirección lleva a Google Maps
  const maps = gmapsUrl(x);
  if (maps) {
    const ver = 'Ver en Google Maps', xv = margen + pdf.medir(placeName(x), { px: 10 }) + 12;
    pdf.icono(ICONOS.lugar, xv, y - 8.5, 10.5, FP.enlace);
    pdf.texto(ver, xv + 13, y, { px: 9.2, color: FP.enlace });
    pdf.enlace(maps, xv, y - 9, 13 + pdf.medir(ver, { px: 9.2 }), 12);
    pdf.enlace(maps, margen, margen - 2, Math.max(...[primera, resto.join(' ')].map(t => pdf.medir(t, { letra: 'titulo', px }))), y - margen - 8);
  }
  const estado = exportStatus(x);
  if (estado !== 'Disponible') pdf.texto(estado, der, y, { letra: 'fuerte', px: 10, color: FP.aviso, alinea: 'der' });
  y += 11;
  // las fotos: lo más grandes que entren, dejando lugar para los datos y las notas
  const datos = (lapiz, arriba) => datosEnLaHoja(lapiz, grupos, i, enlaces, arriba), pie = PDF_ALTO - 24;
  const altoFotos = Math.max(150, Math.min(262, pie - y - datos(borrador(pdf), 0) - FP.notas));
  fotosEnLaHoja(pdf, fotos, url, y, altoFotos);
  y = datos(pdf, y + altoFotos + 14) + 14;
  // abajo, lo que cada uno escribe y el mapa: ocupan lo que queda de la hoja
  const hasta = mapa ? der - FP.mapa - 14 : der;
  if (mapa) mapaEnLaHoja(pdf, x, mapa, maps, der - FP.mapa, y - 2, pie - 14 - y + 2);
  pdf.icono(ICONOS.lapiz, margen, y - 1.5, 12, FP.violeta);
  pdf.texto('Mis notas', margen + 16, y + 9, { letra: 'fuerte', px: 10.5, color: FP.tinta });
  let xc = hasta;
  for (const [k, texto] of [['visited', 'Visitado'], ['contacted', 'Contactado']]) {
    xc = pdf.texto(texto, xc, y + 9, { px: 9.2, color: FP.tinta, alinea: 'der' }) - 15;
    pdf.casilla(`${texto} ${i + 1}`, !!mk[k], xc, y - 0.5, 11, { ayuda: `${texto}: ${dir}`, color: FP.violeta, borde: FP.gris });
    xc -= 14;
  }
  y += 16;
  pdf.casillero(`Nota ${i + 1}`, mk.note || '', margen, y, hasta - margen, pie - 14 - y, { ayuda: `Mis notas: ${dir}`, fondo: FP.nota, borde: FP.bordeNota, color: FP.tinta, radio: 4 });
  // el pie
  const abajo = { px: 8, color: FP.gris };
  pdf.texto(`Favoritos de ${S.profile || ''} · ${dmy(todayISO())}`, margen, pie, abajo);
  const ficha = 'Ver la ficha en Jacarandá', izq = (PDF_ANCHO - pdf.medir(ficha, abajo)) / 2;
  pdf.texto(ficha, izq, pie, { ...abajo, color: FP.enlace });
  pdf.enlace(new URL(urlDe('depto', { id: x.id }), 'https://jacaranda.dev.ar').href, izq, pie - 8, pdf.medir(ficha, abajo), 11);
  pdf.texto(`${i + 1} de ${n}`, der, pie, { ...abajo, alinea: 'der' });
}

// Los bytes del PDF. fotos: { id: [{ jpg (bytes), w, h }] }; mapas: { id: { jpg, w, h } }
function favoritesPdf(xs, fuentes, fotos, mapas = {}) {
  const pdf = new Pdf(fuentes), grupos = exportTable(xs);
  xs.forEach((x, i) => hojaDeFavorito(pdf, x, i, xs.length, grupos, (fotos[x.id] || []).slice(0, FOTOS_PDF), mapas[x.id]));
  return pdf.bytes({ titulo: `Favoritos de ${S.profile || 'Jacarandá'}` });
}

// Lo dibujado en un lienzo, como foto para el PDF
const fotoDeLienzo = (lienzo, calidad) => new Promise(listo => {
  lienzo.toBlob(async b => listo(b && { jpg: new Uint8Array(await b.arrayBuffer()), w: lienzo.width, h: lienzo.height }), 'image/jpeg', calidad);
});

// La cuadra de cada uno: el mapa de Jacarandá (siempre el claro), dibujado fuera de la pantalla. Si el mapa no responde o
// el navegador no puede dibujarlo, las hojas van sin él.
const MAPA_PDF = { w: 285, h: 300, zoom: 15.1, espera: 7000 };
async function mapasDeFavoritos(xs, avance = () => {}) {
  const con = xs.filter(hasSpot), mapas = {};
  if (!con.length) return mapas;
  const caja = Object.assign(document.createElement('div'), { inert: true });
  Object.assign(caja.style, { position: 'fixed', left: '-9999px', top: '0', width: `${MAPA_PDF.w}px`, height: `${MAPA_PDF.h}px` });
  document.body.appendChild(caja);
  let mapa;
  try {
    await cargarML();
    const lugar = x => ({ center: [x.lo, x.la], zoom: MAPA_PDF.zoom });
    mapa = new ML.Map({ container: caja, style: estiloMapa('Calles', false), ...lugar(con[0]), interactive: false, attributionControl: false, fadeDuration: 0, pixelRatio: 2, canvasContextAttributes: { preserveDrawingBuffer: true } });
    for (const x of con) {
      const quieto = new Promise(r => { mapa.once('idle', () => r(true)); setTimeout(r, MAPA_PDF.espera, false); });
      mapa.jumpTo(lugar(x));
      mapa.triggerRepaint();
      if (!await quieto || !mapa.isSourceLoaded('calles')) break;  // (sin las calles no se sigue probando con los demás)
      mapas[x.id] = await fotoDeLienzo(conMarca(mapa.getCanvas(), !!x.ca), 0.82);
      avance();
    }
  } catch (e) {
    keepError(e?.message || 'no se pudo dibujar', 'Mapa del PDF');
  } finally {
    mapa?.remove();
    caja.remove();
  }
  return mapas;
}

// El mapa con la marca en el medio: el punto o, si la ubicación es aproximada, la zona
function conMarca(calles, aproximada) {
  const lienzo = Object.assign(document.createElement('canvas'), { width: calles.width, height: calles.height }), ctx = lienzo.getContext('2d');
  const [x, y] = [lienzo.width / 2, lienzo.height / 2], u = lienzo.width / MAPA_PDF.w;
  ctx.drawImage(calles, 0, 0);
  if (aproximada) {
    ctx.beginPath();
    ctx.arc(x, y, 46 * u, 0, 7);
    Object.assign(ctx, { fillStyle: 'rgba(118, 86, 200, .18)', strokeStyle: 'rgba(118, 86, 200, .8)', lineWidth: 1.5 * u });
    ctx.fill();
    ctx.stroke();
  }
  // la punta de la gota está en el lugar
  ctx.beginPath();
  ctx.moveTo(x, y);
  ctx.bezierCurveTo(x - 4 * u, y - 9 * u, x - 13 * u, y - 14 * u, x - 13 * u, y - 23 * u);
  ctx.arc(x, y - 23 * u, 13 * u, Math.PI, 0);
  ctx.bezierCurveTo(x + 13 * u, y - 14 * u, x + 4 * u, y - 9 * u, x, y);
  Object.assign(ctx, { fillStyle: FP.violeta, strokeStyle: '#ffffff', lineWidth: 2 * u });
  ctx.fill();
  ctx.stroke();
  ctx.beginPath();
  ctx.arc(x, y - 23 * u, 4.6 * u, 0, 7);
  ctx.fillStyle = '#ffffff';
  ctx.fill();
  return lienzo;
}

// Una foto de un portal que la deja leer, achicada (null si no se pudo)
function fotoLegible(url) {
  return new Promise(listo => {
    const img = Object.assign(new Image(), { crossOrigin: 'anonymous', referrerPolicy: 'no-referrer' }), corta = setTimeout(() => listo(null), 10000);
    img.onerror = () => { clearTimeout(corta); listo(null); };
    img.onload = () => {
      clearTimeout(corta);
      const k = Math.min(1, 600 / Math.max(img.naturalWidth, img.naturalHeight));
      const lienzo = Object.assign(document.createElement('canvas'), { width: Math.round(img.naturalWidth * k), height: Math.round(img.naturalHeight * k) });
      lienzo.getContext('2d').drawImage(img, 0, 0, lienzo.width, lienzo.height);
      fotoDeLienzo(lienzo, 0.75).then(listo);
    };
    img.src = url;
  });
}

// Las fotos de cada favorito y a cuáles les faltan (la PC todavía no las bajó). avance: se llama con cada uno
async function fotosDeFavoritos(xs, avance = () => {}) {
  const fotos = {}, faltan = [], cola = xs.slice();
  const uno = async x => {
    const listas = await J().fotos(x.id).catch(() => null);
    if (listas) {
      fotos[x.id] = listas.fotos.map(f => ({ jpg: pdfBytes(atob(f.jpg)), w: f.w, h: f.h }));
      return;
    }
    const todas = fotosDe(x, await J().ficha(x.id).catch(() => [])).map(safeImg);
    if (todas.length) faltan.push(x);
    fotos[x.id] = (await Promise.all(todas.filter(u => FOTOS_LEGIBLES.test(u)).slice(0, FOTOS_PDF).map(fotoLegible))).filter(Boolean);
  };
  await Promise.all(Array.from({ length: 6 }, async () => {
    for (let x = cola.shift(); x; x = cola.shift()) { await uno(x); avance(); }
  }));
  return { fotos, faltan };
}

// Pide a la PC las fotos que faltan (las baja al leer los favoritos de Zonaprop). Devuelve qué decir.
async function pedirFotos(faltan) {
  const quienes = faltan.length === 1 ? 'uno le faltan fotos' : `${faltan.length} les faltan fotos`, z = zpAccount();
  const pedido = !S.running && z && z.estado === 'ok' && (S.zpRun?.estado || 'completed') === 'completed';
  if (!pedido) return `A ${quienes}: las baja la PC de casa en la próxima búsqueda.`;
  try {
    await J().guardarPendientes();  // (lo que se marcó recién)
    zpWatch(await J().zonaprop('leer', S.profile), 'leer');
  } catch (e) { return `A ${quienes}: las baja la PC de casa en la próxima búsqueda.`; }
  return `A ${quienes}: ya se las pedí a la PC de casa. Descargalo de nuevo en unos minutos.`;
}

async function exportPdf(btn) {
  const xs = exportItems();
  if (!xs.length) { toast('Todavía no tenés favoritos: marcalos con el ♡ y después descargalos.', 5000); return; }
  if (exportPdf.armando) return;
  exportPdf.armando = true;
  const texto = btn?.textContent;
  if (btn) btn.disabled = true;
  try {
    let van = 0;
    const con = xs.filter(hasSpot).length, sigue = () => { if (btn) btn.textContent = `PDF: ${Math.round(++van * 100 / (xs.length + con))} %`; };
    const [fuentes, { fotos, faltan }, mapas] = await Promise.all([
      fetch('/fuentes/pdf.json').then(r => (r.ok ? r.json() : Promise.reject(new Error(`HTTP ${r.status}`)))),
      fotosDeFavoritos(xs, sigue),
      mapasDeFavoritos(xs, sigue),
    ]);
    download(new Blob([await favoritesPdf(xs, fuentes, fotos, mapas)], { type: 'application/pdf' }), exportName('pdf'));
    const listo = `Listo: se descargó el PDF con ${plural(xs.length, 'favorito', 'favoritos')}.`;
    toast(faltan.length ? `${listo} ${await pedirFotos(faltan)}` : listo, faltan.length ? 10000 : 5000);
  } catch (e) {
    keepError(e?.message || 'no se pudo armar', 'PDF');
    toast('No se pudo armar el PDF. Probá de nuevo; si sigue, avisá desde Ajustes → Si algo no anda.', 7000);
  } finally {
    exportPdf.armando = false;
    if (btn) { btn.disabled = false; btn.textContent = texto; }
  }
}
