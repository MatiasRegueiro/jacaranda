'use strict';
// Escribe un PDF, sin bibliotecas: texto con las letras del sitio, íconos, fotos, enlaces y casilleros para completar
// (el texto y las tildes se pueden escribir en cualquier lector de PDF). Lo usa favoritos-pdf.js.
//
// Se dibuja como en una pantalla: las medidas son en puntos (72 por pulgada) y el 0 está arriba a la izquierda. Las
// letras salen de /fuentes/pdf.json (herramientas/fuentes_pdf.py), con el ancho de cada una.

const PDF_ANCHO = 595.28, PDF_ALTO = 841.89;  // una hoja A4
// Las letras que no están donde en Unicode (WinAnsi, como en Windows): del 128 al 159
const PDF_ALTAS = '€\u0081‚ƒ„…†‡ˆ‰Š‹Œ\u008dŽ\u008f\u0090‘’“”•–—˜™š›œ\u009džŸ';
const pdfNum = n => String(Math.round(n * 1000) / 1000);
const pdfBytes = s => Uint8Array.from(s, c => c.charCodeAt(0) & 255);
// El código de una letra en el PDF (null si no la tiene: un emoji, un símbolo)
const pdfCodigo = c => {
  const n = c.codePointAt(0), alta = PDF_ALTAS.indexOf(c);
  return alta >= 0 ? 128 + alta : (n >= 32 && n < 127) || (n >= 160 && n < 256) ? n : null;
};
// Un texto entre paréntesis (lo que se ve) y en Unicode (títulos, notas: lo que se guarda)
const pdfTexto = codigos => `(${codigos.map(n => (n === 40 || n === 41 || n === 92 ? '\\' : '') + String.fromCharCode(n)).join('')})`;
const pdfUnicode = s => `<FEFF${Array.from({ length: s.length }, (_, i) => s.charCodeAt(i).toString(16).padStart(4, '0')).join('').toUpperCase()}>`;
const pdfColor = hex => [1, 3, 5].map(i => pdfNum(parseInt(hex.slice(i, i + 2), 16) / 255)).join(' ');

// Un arco de SVG como curvas de Bézier: [[x1, y1, x2, y2, x, y], …]
function arcoEnCurvas(x0, y0, rx, ry, giro, grande, sentido, x, y) {
  if (!rx || !ry || (x0 === x && y0 === y)) return [[x0, y0, x, y, x, y]];
  const fi = giro * Math.PI / 180, cos = Math.cos(fi), sen = Math.sin(fi);
  const dx = (x0 - x) / 2, dy = (y0 - y) / 2, u = cos * dx + sen * dy, v = cos * dy - sen * dx;
  const falta = Math.sqrt(Math.max(1, (u / rx) ** 2 + (v / ry) ** 2)), a = Math.abs(rx) * falta, b = Math.abs(ry) * falta;
  const k = Math.sqrt(Math.max(0, (a * a * b * b - a * a * v * v - b * b * u * u) / (a * a * v * v + b * b * u * u))) * (grande === sentido ? -1 : 1);
  const cu = k * a * v / b, cv = -k * b * u / a, cx = cos * cu - sen * cv + (x0 + x) / 2, cy = sen * cu + cos * cv + (y0 + y) / 2;
  const desde = Math.atan2((v - cv) / b, (u - cu) / a);
  let abre = Math.atan2((-v - cv) / b, (-u - cu) / a) - desde;
  if (sentido && abre < 0) abre += 2 * Math.PI;
  if (!sentido && abre > 0) abre -= 2 * Math.PI;
  const n = Math.max(1, Math.ceil(Math.abs(abre) / (Math.PI / 2) - 1e-6)), paso = abre / n, t = 4 / 3 * Math.tan(paso / 4);
  const punto = (p, q) => [cx + cos * a * p - sen * b * q, cy + sen * a * p + cos * b * q];
  return Array.from({ length: n }, (_, i) => {
    const p = desde + i * paso, q = p + paso;
    return [...punto(Math.cos(p) - t * Math.sin(p), Math.sin(p) + t * Math.cos(p)), ...punto(Math.cos(q) + t * Math.sin(q), Math.sin(q) - t * Math.cos(q)),
      ...punto(Math.cos(q), Math.sin(q))];
  });
}

// El dibujo de un ícono (el «d» de un <path>) con las instrucciones de un PDF
function svgEnPdf(d) {
  const partes = d.match(/[a-z]|-?(?:\d*\.\d+|\d+)(?:e-?\d+)?/gi) || [], out = [];
  const CUANTOS = { M: 2, L: 2, H: 1, V: 1, C: 6, S: 4, Q: 4, T: 2, A: 7, Z: 0 };
  let i = 0, orden = '', x = 0, y = 0, inicioX = 0, inicioY = 0, cx = 0, cy = 0, antes = '';
  const curva = (a, b, c, e, f, g) => { out.push(`${[a, b, c, e, f, g].map(pdfNum).join(' ')} c`); [cx, cy, x, y] = [c, e, f, g]; };
  while (i < partes.length) {
    if (/[a-z]/i.test(partes[i])) orden = partes[i++];
    const tipo = orden.toUpperCase(), rel = orden !== tipo, n = [];
    while (n.length < CUANTOS[tipo]) {
      // en un arco, los dos indicadores (0 o 1) pueden venir pegados al número que sigue: «a1 1 0 01.5 .5»
      if (tipo === 'A' && (n.length === 3 || n.length === 4) && partes[i].length > 1) {
        n.push(+partes[i][0]);
        partes[i] = partes[i].slice(1);
      } else n.push(+partes[i++]);
    }
    const dx = rel ? x : 0, dy = rel ? y : 0;
    if (tipo === 'M') {
      [x, y] = [n[0] + dx, n[1] + dy];
      [inicioX, inicioY] = [x, y];
      out.push(`${pdfNum(x)} ${pdfNum(y)} m`);
      orden = rel ? 'l' : 'L';  // los pares que siguen son líneas
    } else if (tipo === 'L' || tipo === 'H' || tipo === 'V') {
      [x, y] = [tipo === 'V' ? x : n[0] + dx, tipo === 'H' ? y : (tipo === 'V' ? n[0] : n[1]) + dy];
      out.push(`${pdfNum(x)} ${pdfNum(y)} l`);
    } else if (tipo === 'C') curva(n[0] + dx, n[1] + dy, n[2] + dx, n[3] + dy, n[4] + dx, n[5] + dy);
    else if (tipo === 'S') curva(...(/[CS]/.test(antes) ? [2 * x - cx, 2 * y - cy] : [x, y]), n[0] + dx, n[1] + dy, n[2] + dx, n[3] + dy);
    else if (tipo === 'Q' || tipo === 'T') {
      const [qx, qy] = tipo === 'Q' ? [n[0] + dx, n[1] + dy] : /[QT]/.test(antes) ? [2 * x - cx, 2 * y - cy] : [x, y];
      const [fx, fy] = [n[n.length - 2] + dx, n[n.length - 1] + dy];
      curva(x + (qx - x) * 2 / 3, y + (qy - y) * 2 / 3, fx + (qx - fx) * 2 / 3, fy + (qy - fy) * 2 / 3, fx, fy);
      [cx, cy] = [qx, qy];
    } else if (tipo === 'A') for (const c of arcoEnCurvas(x, y, n[0], n[1], n[2], n[3], n[4], n[5] + dx, n[6] + dy)) curva(...c);
    else { out.push('h'); [x, y] = [inicioX, inicioY]; }
    antes = tipo;
  }
  return out.join('\n');
}

const pdfComprimir = async bytes => new Uint8Array(await new Response(new Blob([bytes]).stream().pipeThrough(new CompressionStream('deflate'))).arrayBuffer());

class Pdf {
  // fuentes: lo de /fuentes/pdf.json
  constructor(fuentes) {
    Object.assign(this, { fuentes, objetos: [null], paginas: [], campos: [], recursos: new Map(), indice: [] });
    [this.catalogo, this.arbol, this.comunes, this.formulario] = [this.lugar(), this.lugar(), this.lugar(), this.lugar()];
    // las letras de los casilleros: las que todo lector de PDF trae
    const [helv, tildes] = ['/BaseFont /Helvetica /Encoding /WinAnsiEncoding', '/BaseFont /ZapfDingbats'].map(f => this.pone(`/Type /Font /Subtype /Type1 ${f}`));
    this.deCampos = this.pone(`/Font << /Helv ${helv} 0 R /ZaDb ${tildes} 0 R >>`);
  }

  // Cada parte del archivo es un objeto con número: se reserva y después se escribe (o las dos cosas a la vez)
  lugar() { return this.objetos.push(null) - 1; }

  pone(dic, bytes = null, n = this.lugar()) {
    this.objetos[n] = { dic, bytes };
    return n;
  }

  // Algo que se usa en varias hojas (un ícono, una foto) se guarda una vez
  recurso(clave, armar) {
    if (!this.recursos.has(clave)) this.recursos.set(clave, { nombre: `X${this.recursos.size + 1}`, n: armar() });
    return this.recursos.get(clave).nombre;
  }

  // --- Medir y partir texto
  codigos(texto) { return [...String(texto).normalize('NFC')].map(pdfCodigo).filter(n => n != null); }

  medir(texto, { letra = 'normal', px = 10 } = {}) {
    const a = this.fuentes[letra].anchos;
    return this.codigos(texto).reduce((s, n) => s + a[n - 32], 0) * px / 1000;
  }

  // En renglones de hasta ese ancho (una palabra más larga se corta)
  renglones(texto, ancho, estilo) {
    const out = [];
    for (const parrafo of String(texto).split(/\r?\n/)) {
      let linea = '';
      for (let palabra of parrafo.split(/\s+/)) {
        const junta = linea ? `${linea} ${palabra}` : palabra;
        if (this.medir(junta, estilo) <= ancho) { linea = junta; continue; }
        if (linea) out.push(linea);
        while (this.medir(palabra, estilo) > ancho && palabra.length > 1) {
          let n = palabra.length - 1;
          while (n > 1 && this.medir(palabra.slice(0, n), estilo) > ancho) n--;
          out.push(palabra.slice(0, n));
          palabra = palabra.slice(n);
        }
        linea = palabra;
      }
      out.push(linea);
    }
    return out;
  }

  // --- Dibujar en la hoja de ahora
  hoja(titulo) {
    this.actual = { trazos: [], anotaciones: [], n: this.lugar() };
    this.paginas.push(this.actual);
    if (titulo) this.indice.push({ titulo, hoja: this.actual.n });
  }

  // En una línea: y es la base de las letras. alinea: 'der' si x es donde termina.
  texto(t, x, y, { letra = 'normal', px = 10, color = '#000000', alinea = 'izq' } = {}) {
    const desde = alinea === 'der' ? x - this.medir(t, { letra, px }) : x;
    this.actual.trazos.push(`BT /${letra} ${pdfNum(px)} Tf ${pdfColor(color)} rg ${pdfNum(desde)} ${pdfNum(PDF_ALTO - y)} Td ${pdfTexto(this.codigos(t))} Tj ET`);
    return desde;
  }

  // Un rectángulo, con las puntas redondeadas si se pide
  caja(x, y, w, h, { fondo = null, borde = null, radio = 0, grosor = 0.6 } = {}) {
    const c = Pdf.contorno(x, PDF_ALTO - y - h, w, h, radio);
    this.actual.trazos.push(`q ${fondo ? `${pdfColor(fondo)} rg ` : ''}${borde ? `${pdfColor(borde)} RG ${pdfNum(grosor)} w ` : ''}${c} ${fondo && borde ? 'B' : fondo ? 'f' : 'S'} Q`);
  }

  static contorno(x, y, w, h, r) {
    const n = (...v) => v.map(pdfNum).join(' '), k = r * 0.448;  // (un cuarto de círculo con una curva)
    if (!r) return `${n(x, y, w, h)} re`;
    return `${n(x + r, y)} m ${n(x + w - r, y)} l ${n(x + w - k, y, x + w, y + k, x + w, y + r)} c ${n(x + w, y + h - r)} l ${n(x + w, y + h - k, x + w - k, y + h, x + w - r, y + h)} c
${n(x + r, y + h)} l ${n(x + k, y + h, x, y + h - k, x, y + h - r)} c ${n(x, y + r)} l ${n(x, y + k, x + k, y, x + r, y)} c h`;
  }

  linea(x1, y1, x2, y2, { color = '#000000', grosor = 0.5 } = {}) {
    this.actual.trazos.push(`q ${pdfColor(color)} RG ${pdfNum(grosor)} w ${pdfNum(x1)} ${pdfNum(PDF_ALTO - y1)} m ${pdfNum(x2)} ${pdfNum(PDF_ALTO - y2)} l S Q`);
  }

  // Un ícono de 24 × 24 (el «d» de su <path>), en un cuadrado de ese lado. lleno: también el interior
  icono(d, x, y, lado, color, { lleno = false } = {}) {
    const nombre = this.recurso(`icono ${lleno} ${d}`, () => this.pone('/Type /XObject /Subtype /Form /BBox [-2 -2 26 26]', pdfBytes(`${svgEnPdf(d)} ${lleno ? 'B' : 'S'}`)));
    const k = lado / 24;
    this.actual.trazos.push(`q ${pdfColor(color)} RG ${lleno ? `${pdfColor(color)} rg ` : ''}1.9 w 1 J 1 j ${pdfNum(k)} 0 0 ${pdfNum(-k)} ${pdfNum(x)} ${pdfNum(PDF_ALTO - y)} cm /${nombre} Do Q`);
  }

  // Una foto (JPEG) que llena el cuadro: lo que sobra se recorta, parejo de los dos lados
  foto({ jpg, w, h }, x, y, ancho, alto, { radio = 0 } = {}) {
    const nombre = this.recurso(jpg, () => this.pone(`/Type /XObject /Subtype /Image /Width ${w} /Height ${h} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode`, jpg));
    const k = Math.max(ancho / w, alto / h), aw = w * k, ah = h * k;
    this.actual.trazos.push(`q ${Pdf.contorno(x, PDF_ALTO - y - alto, ancho, alto, radio)} W n ${pdfNum(aw)} 0 0 ${pdfNum(ah)} ${pdfNum(x - (aw - ancho) / 2)} ${pdfNum(PDF_ALTO - y - alto - (ah - alto) / 2)} cm /${nombre} Do Q`);
  }

  static rect(x, y, w, h) { return `/Rect [${[x, PDF_ALTO - y - h, x + w, PDF_ALTO - y].map(pdfNum).join(' ')}]`; }

  enlace(url, x, y, w, h) {
    this.actual.anotaciones.push(this.pone(`/Type /Annot /Subtype /Link ${Pdf.rect(x, y, w, h)} /Border [0 0 0] /A << /S /URI /URI ${pdfTexto(this.codigos(new URL(url).href))} >>`));
  }

  // --- Casilleros para completar. nombre: único en el archivo; ayuda: lo que se ve al pasar el mouse
  campo(dic, x, y, w, h) {
    const n = this.pone(`/Type /Annot /Subtype /Widget /P ${this.actual.n} 0 R ${Pdf.rect(x, y, w, h)} /F 4 ${dic}`);
    this.actual.anotaciones.push(n);
    this.campos.push(n);
  }

  // Un recuadro para escribir varios renglones, con lo que ya dice. El fondo y el margen son de la hoja: al escribir,
  // cada lector de PDF dibuja de nuevo el casillero a su manera, y algunos lo pegan al borde.
  casillero(nombre, texto, x, y, w, h, { ayuda, px = 10, fondo = '#ffffff', borde = '#000000', color = '#000000', margen = 6, radio = 0 } = {}) {
    this.caja(x, y, w, h, { fondo, borde, radio });
    const [ancho, alto] = [w - 2 * margen, h - 2 * margen];
    // si no entra, un poco más chico
    let renglones;
    for (; ; px -= 0.5) {
      renglones = this.renglones(texto, ancho - 4, { letra: 'casillero', px });
      if (px <= 6 || renglones.length * px * 1.156 <= alto - 4) break;
    }
    const letra = `/Helv ${pdfNum(px)} Tf ${pdfColor(color)} rg`;
    const ap = this.pone(`/Type /XObject /Subtype /Form /BBox [0 0 ${pdfNum(ancho)} ${pdfNum(alto)}] /Resources ${this.deCampos} 0 R`, pdfBytes(`/Tx BMC q 0 0 ${pdfNum(ancho)} ${pdfNum(alto)} re W n BT ${letra} ${pdfNum(px * 1.156)} TL 2 ${pdfNum(alto - 2 - px * 0.9)} Td
${renglones.map(r => `${pdfTexto(this.codigos(r))} Tj T*`).join('\n')} ET Q EMC`));
    // Ff: varios renglones (4096) y sin corregir la ortografía (4194304). El idioma del archivo es el español, pero cada
    // lector corrige con el diccionario que tiene elegido, y con uno en inglés subraya todo
    this.campo(`/FT /Tx /T ${pdfUnicode(nombre)} /TU ${pdfUnicode(ayuda || nombre)} /Ff ${4096 + 4194304} /V ${pdfUnicode(texto)} /DV ${pdfUnicode(texto)} /DA (${letra}) /AP << /N ${ap} 0 R >>`, x + margen, y + margen, ancho, alto);
  }

  // Una casilla para tildar
  casilla(nombre, tildada, x, y, lado, { ayuda, color = '#000000', borde = '#000000', fondo = '#ffffff' } = {}) {
    const marco = `q ${pdfColor(fondo)} rg ${pdfColor(borde)} RG 0.9 w ${Pdf.contorno(0.45, 0.45, lado - 0.9, lado - 0.9, 0)} B Q`, k = v => pdfNum(v * lado);
    const forma = tilde => this.pone(`/Type /XObject /Subtype /Form /BBox [0 0 ${pdfNum(lado)} ${pdfNum(lado)}] /Resources << >>`,
      pdfBytes(tilde ? `${marco} q ${pdfColor(color)} RG ${k(0.14)} w 1 J 1 j ${k(0.24)} ${k(0.5)} m ${k(0.43)} ${k(0.29)} l ${k(0.78)} ${k(0.73)} l S Q` : marco));
    this.campo(`/FT /Btn /T ${pdfUnicode(nombre)} /TU ${pdfUnicode(ayuda || nombre)} /V /${tildada ? 'Si' : 'Off'} /DV /${tildada ? 'Si' : 'Off'} /AS /${tildada ? 'Si' : 'Off'} /DA (/ZaDb 0 Tf ${pdfColor(color)} rg) /BS << /W 1 /S /S >> /MK << /CA (4) /BG [${pdfColor(fondo)}] /BC [${pdfColor(borde)}] >> /AP << /N << /Si ${forma(true)} 0 R /Off ${forma(false)} 0 R >> >>`, x, y, lado, lado);
  }

  // --- El archivo: los bytes
  async bytes({ titulo, autor = 'Jacarandá' }) {
    const fuente = async ({ nombre, anchos, caja, sube, baja, mayuscula, ttf }) => {
      const datos = pdfBytes(atob(ttf));
      const archivo = this.pone(`/Length1 ${datos.length}`, datos);
      const desc = this.pone(`/Type /FontDescriptor /FontName /${nombre} /Flags 32 /FontBBox [${caja.join(' ')}] /ItalicAngle 0 /Ascent ${sube} /Descent ${baja} /CapHeight ${mayuscula} /StemV 80 /FontFile2 ${archivo} 0 R`);
      return this.pone(`/Type /Font /Subtype /TrueType /BaseFont /${nombre} /FirstChar 32 /LastChar 255 /Widths [${anchos.join(' ')}] /Encoding /WinAnsiEncoding /FontDescriptor ${desc} 0 R`);
    };
    const letras = [];
    for (const k of Object.keys(this.fuentes).filter(f => this.fuentes[f].ttf)) letras.push(`/${k} ${await fuente(this.fuentes[k])} 0 R`);
    const equis = [...this.recursos.values()].map(({ nombre, n }) => `/${nombre} ${n} 0 R`).join(' ');
    this.pone(`/Font << ${letras.join(' ')} >> /XObject << ${equis} >>`, null, this.comunes);
    for (const p of this.paginas) {
      const contenido = this.pone('', pdfBytes(p.trazos.join('\n')));
      this.pone(`/Type /Page /Parent ${this.arbol} 0 R /MediaBox [0 0 ${PDF_ANCHO} ${PDF_ALTO}] /Resources ${this.comunes} 0 R /Contents ${contenido} 0 R /Tabs /S /Annots [${p.anotaciones.map(n => `${n} 0 R`).join(' ')}]`, null, p.n);
    }
    this.pone(`/Type /Pages /Count ${this.paginas.length} /Kids [${this.paginas.map(p => `${p.n} 0 R`).join(' ')}]`, null, this.arbol);
    this.pone(`/Fields [${this.campos.map(n => `${n} 0 R`).join(' ')}] /DR ${this.deCampos} 0 R /DA (/Helv 10 Tf 0 g)`, null, this.formulario);
    // el índice del costado: una entrada por hoja
    const raiz = this.lugar(), entradas = this.indice.map(() => this.lugar());
    this.indice.forEach((e, i) => this.pone(`/Title ${pdfUnicode(e.titulo)} /Parent ${raiz} 0 R /Dest [${e.hoja} 0 R /Fit]${i ? ` /Prev ${entradas[i - 1]} 0 R` : ''}${entradas[i + 1] ? ` /Next ${entradas[i + 1]} 0 R` : ''}`, null, entradas[i]));
    this.pone(`/Type /Outlines /Count ${entradas.length}${entradas.length ? ` /First ${entradas[0]} 0 R /Last ${entradas.at(-1)} 0 R` : ''}`, null, raiz);
    this.pone(`/Type /Catalog /Pages ${this.arbol} 0 R /AcroForm ${this.formulario} 0 R /Outlines ${raiz} 0 R /Lang (es-AR) /ViewerPreferences << /DisplayDocTitle true >>`, null, this.catalogo);
    const ahora = new Date(), dos = n => String(n).padStart(2, '0');
    const info = this.pone(`/Title ${pdfUnicode(titulo)} /Author ${pdfUnicode(autor)} /Creator ${pdfUnicode('Jacarandá')} /CreationDate (D:${ahora.getUTCFullYear()}${dos(ahora.getUTCMonth() + 1)}${dos(ahora.getUTCDate())}${dos(ahora.getUTCHours())}${dos(ahora.getUTCMinutes())}${dos(ahora.getUTCSeconds())}Z)`);
    // cada objeto y dónde empieza (los textos, comprimidos; las fotos ya lo están)
    const trozos = [pdfBytes('%PDF-1.7\n%\xe2\xe3\xcf\xd3\n')], donde = [];
    let largo = trozos[0].length;
    const suma = b => { trozos.push(b); largo += b.length; };
    for (let n = 1; n < this.objetos.length; n++) {
      const { dic, bytes } = this.objetos[n], foto = dic.includes('/DCTDecode');
      const datos = bytes && !foto ? await pdfComprimir(bytes) : bytes;
      donde.push(largo);
      suma(pdfBytes(`${n} 0 obj\n<< ${dic}${datos ? `${foto ? '' : ' /Filter /FlateDecode'} /Length ${datos.length}` : ''} >>\n`));
      if (datos) { suma(pdfBytes('stream\n')); suma(datos); suma(pdfBytes('\nendstream\n')); }
      suma(pdfBytes('endobj\n'));
    }
    const tabla = largo;
    suma(pdfBytes(`xref\n0 ${this.objetos.length}\n0000000000 65535 f \n${donde.map(d => `${String(d).padStart(10, '0')} 00000 n \n`).join('')}trailer\n<< /Size ${this.objetos.length} /Root ${this.catalogo} 0 R /Info ${info} 0 R >>\nstartxref\n${tabla}\n%%EOF\n`));
    const out = new Uint8Array(largo);
    let at = 0;
    for (const t of trozos) { out.set(t, at); at += t.length; }
    return out;
  }
}
