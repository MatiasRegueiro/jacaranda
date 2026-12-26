'use strict';

// Las capas del entorno, iguales en el mapa grande y en el de cada ficha: transporte, escuelas, verde, compras y comida,
// salud, agua, ruido, seguridad y los límites. Cada botón de la barra prende o apaga una; abajo, las referencias.
// Los datos son los oficiales que publica la búsqueda (capas.json; ver capas.py) y, los comercios, la salud y las
// paradas de colectivo, los de OpenStreetMap que ya vienen con el mapa.

// Colores de las líneas de subte y del premetro (los de los planos y carteles); tren y Metrobús, uno por modo
const LINE_COLORS = { A: '#00aeda', B: '#ee4035', C: '#0067b2', D: '#008067', E: '#6c2180', H: '#ffde00', p: '#fbac23', t: '#5b5b5b', m: '#2e8b57' };
const lineKey = e => (e[0] === 's' ? e[1] : e[0]);
const lineColor = e => LINE_COLORS[lineKey(e)] || '#5b5b5b';
// El punto de color de una línea (con borde, para que el amarillo de la H se vea sobre fondo claro)
const lineDot = e => `<i class="ln" style="background:${lineColor(e)}"></i>`;
const COLOR_ESCUELA = { E: '#1d5f9e', P: '#8a5a00' };

const envData = () => (S.envData ||= J().capas().catch(e => { S.envData = null; throw e; }));
const sinDatos = () => new Error('todavía no se descargó (se baja en la próxima búsqueda)');
const poligono = (coordinates, properties) => ({ type: 'Feature', properties, geometry: { type: 'MultiPolygon', coordinates } });

// Puntos de color, más grandes cuanto más cerca
const puntos = (id, source, radio, extra = {}) => ({ id, source, type: 'circle', tip: true,
  paint: { 'circle-radius': segunZoom(11, radio * 0.6, 15, radio, 18, radio * 1.7), 'circle-color': ['get', 'color'], 'circle-stroke-color': ['coalesce', ['get', 'borde'], '#fff'], 'circle-stroke-width': 1.5 }, ...extra });

// Los comercios de OpenStreetMap de esos rubros: el ícono y, bien de cerca, el nombre (con el mapa más lejos, no vienen)
const DESDE_COMERCIOS = 14;
const comercios = (id, rubros) => ({ id, source: 'calles', 'source-layer': 'poi', type: 'symbol', minzoom: DESDE_COMERCIOS, tip: true,
  filter: ['in', ['get', 'subclass'], ['literal', rubros]],
  layout: {
    'icon-image': ['match', ['get', 'subclass'], ...rubros.flatMap(r => [r, RUBROS[r].slice(0, 2).join('|')]), ''], 'icon-size': segunZoom(14, 0.6, 16, 0.85, 18, 1.1),
    'icon-padding': 0, 'symbol-sort-key': ['get', 'rank'], 'text-field': ['step', ['zoom'], '', 16.5, NOMBRE], 'text-font': LETRA, 'text-size': 11, 'text-offset': [0, 1.3], 'text-anchor': 'top', 'text-optional': true, 'text-max-width': 8,
  },
  paint: { 'text-color': RUBROS[rubros[0]][1], 'text-halo-color': '#fff', 'text-halo-width': 1.4 } });

// En el modo oscuro, el ruido se aclara (el más alto es azul oscuro: no se veía) y en los robos lo que resalta es donde hay
// más, como en el claro. De menos a más, un color por clase.
const ROBOS_OSCURO = [[58, 38, 46], [104, 44, 52], [154, 52, 52], [212, 74, 54], [255, 138, 92]];
const OSCURAS = new Map();  // la imagen publicada → la recoloreada
const aclarar = c => (isDark() ? c.map(v => Math.round(80 + v * 175 / 255)) : c);
const colorDeClase = (clases, i) => (isDark() ? ROBOS_OSCURO[i] : clases[i][1]);

// La imagen de una capa con otros colores (de: [r, g, b] de cada uno; a: los nuevos)
async function recolorear(url, de, a) {
  const img = await createImageBitmap(await (await fetch(url)).blob()), lienzo = new OffscreenCanvas(img.width, img.height), ctx = lienzo.getContext('2d');
  ctx.drawImage(img, 0, 0);
  const datos = ctx.getImageData(0, 0, img.width, img.height), px = datos.data;
  // (con transparencia, el navegador redondea los colores: se elige el más parecido)
  for (let i = 0; i < px.length; i += 4) {
    if (!px[i + 3]) continue;
    const lejos = c => Math.abs(c[0] - px[i]) + Math.abs(c[1] - px[i + 1]) + Math.abs(c[2] - px[i + 2]);
    let k = 0;
    for (let j = 1; j < de.length; j++) if (lejos(de[j]) < lejos(de[k])) k = j;
    [px[i], px[i + 1], px[i + 2]] = a[k];
  }
  ctx.putImageData(datos, 0, 0);
  return URL.createObjectURL(await lienzo.convertToBlob());
}

async function capaDeGrilla(kind, opacidad) {
  const d = await envData(), g = d.grilla, hay = kind === 'delitos' ? d.delitos?.png : d.ruido?.[kind];
  let url = hay && g ? await J().capaImagen(kind) : null;
  if (!url) throw sinDatos();
  if (isDark() && kind === 'delitos') {
    if (!OSCURAS.has(url)) OSCURAS.set(url, recolorear(url, d.delitos.clases.map(c => c[1]), ROBOS_OSCURO));
    url = await OSCURAS.get(url);
  }
  return {
    fuentes: { [`e-${kind}`]: { type: 'image', url, coordinates: [[g.lon0, g.lat1], [g.lon1, g.lat1], [g.lon1, g.lat0], [g.lon0, g.lat0]] } },
    capas: [{ id: `e-${kind}`, source: `e-${kind}`, type: 'raster', debajo: true, paint: { 'raster-opacity': opacidad, 'raster-brightness-min': isDark() && kind !== 'delitos' ? 80 / 255 : 0 } }],
  };
}

async function capaDeLimites(kind) {
  const gj = await J().geo(kind);
  if (!gj) throw sinDatos();
  const esBarrios = kind === 'barrios';
  // con los barrios van los partidos del Gran Buenos Aires (si no se pudieron bajar, quedan solo los barrios)
  const partidos = esBarrios ? await J().geo('partidos').catch(() => null) : null;
  const rasgos = [...gj.features, ...(partidos?.features || [])];
  const nombres = rasgos.map(f => { const [o, s, e, n] = cajaDe(f.geometry.coordinates); return punto((o + e) / 2, (s + n) / 2, { nombre: esBarrios ? f.properties.nombre : `Comuna ${f.properties.comuna}` }); });
  const color = isDark() ? '#b9a8ee' : '#6a4ec0';
  return {
    fuentes: { [`e-${kind}`]: geojson(rasgos), [`e-${kind}-n`]: geojson(nombres) },
    capas: [
      { id: `e-${kind}`, source: `e-${kind}`, type: 'line', debajo: true, paint: { 'line-color': color, 'line-width': esBarrios ? 1.6 : 2.6, ...(esBarrios ? { 'line-dasharray': [3, 2] } : {}) } },
      { id: `e-${kind}-n`, source: `e-${kind}-n`, type: 'symbol', layout: { 'text-field': ['get', 'nombre'], 'text-font': LETRA_FUERTE, 'text-size': 13 }, paint: { 'text-color': color, 'text-halo-color': isDark() ? '#121815' : '#fff', 'text-halo-width': 1.6 } },
    ],
  };
}

// Cada capa: qué fuentes y capas del mapa suma, sus referencias ([dibujo, color, texto]) y desde qué zoom se ve, si no es siempre
const CAPAS = {
  transporte: {
    nombre: 'Transporte', icono: 'bus',
    async armar() {
      const lineas = await J().colectivos().catch(() => []);
      const est = (S.ent.estaciones || []).map(e => punto(e[4], e[3], { color: lineColor(e), borde: lineKey(e) === 'H' ? '#8a7400' : '#fff', metrobus: e[0] === 'm', nombre: e[2], tip: `<b>${esc(lineName(e))}</b><br>${esc(e[2])}` }));
      return {
        fuentes: { 'e-estaciones': geojson(est), 'e-colectivos': geojson(lineas.map(([la, lo, ls]) => punto(lo, la, { lineas: ls.join(' · ') }))) },
        capas: [
          { id: 'e-vias', source: 'calles', 'source-layer': 'transportation', type: 'line', debajo: true, filter: ['==', ['get', 'class'], 'transit'], paint: { 'line-color': isDark() ? '#8f9d96' : '#6c757d', 'line-width': segunZoom(11, 1.5, 16, 4), 'line-opacity': 0.55 } },
          { id: 'e-paradas', source: 'calles', 'source-layer': 'poi', type: 'circle', minzoom: 15, tip: true, filter: ['==', ['get', 'subclass'], 'bus_stop'], paint: { 'circle-radius': segunZoom(15, 2.5, 18, 6), 'circle-color': '#fff', 'circle-stroke-color': RUBROS.bus_stop[1], 'circle-stroke-width': 2 } },
          { id: 'e-colectivos', source: 'e-colectivos', type: 'symbol', minzoom: 16, layout: { 'text-field': ['get', 'lineas'], 'text-font': LETRA_FUERTE, 'text-size': 11, 'text-offset': [0, 0.8], 'text-anchor': 'top', 'text-max-width': 9 }, paint: { 'text-color': RUBROS.bus_stop[1], 'text-halo-color': '#fff', 'text-halo-width': 1.5 } },
          puntos('e-metrobus', 'e-estaciones', 5, { filter: ['get', 'metrobus'] }),
          puntos('e-estaciones', 'e-estaciones', 7, { filter: ['!', ['get', 'metrobus']] }),
          { id: 'e-estaciones-n', source: 'e-estaciones', type: 'symbol', minzoom: 14.5, filter: ['!', ['get', 'metrobus']], layout: { 'text-field': ['get', 'nombre'], 'text-font': LETRA_FUERTE, 'text-size': 12, 'text-offset': [0, 1], 'text-anchor': 'top', 'text-optional': true }, paint: { 'text-color': isDark() ? '#dfe7e2' : '#1e2b25', 'text-halo-color': isDark() ? '#121815' : '#fff', 'text-halo-width': 1.5 } },
        ],
      };
    },
    leyenda: () => [['punto', '#008067', 'Subte y premetro (el color de cada línea)'], ['punto', LINE_COLORS.t, 'Tren'], ['punto', LINE_COLORS.m, 'Metrobús'], ['aro', RUBROS.bus_stop[1], 'Colectivo, de cerca']],
  },
  escuelas: {
    nombre: 'Escuelas', icono: 'gorro',
    armar() {
      const es = (S.ent.escuelas || []).map(e => punto(e[4], e[3], { color: COLOR_ESCUELA[e[2]] || COLOR_ESCUELA.P, tip: `<b>${esc(e[0])}</b><br>${[...e[1]].map(k => NIVEL[k]).join(', ')} · ${e[2] === 'E' ? 'pública' : 'privada'}` }));
      if (!es.length) throw sinDatos();
      return { fuentes: { 'e-escuelas': geojson(es) }, capas: [puntos('e-escuelas', 'e-escuelas', 6)] };
    },
    leyenda: () => [['punto', COLOR_ESCUELA.E, 'Escuela pública'], ['punto', COLOR_ESCUELA.P, 'Escuela privada']],
  },
  verde: {
    nombre: 'Verde', icono: 'arbol',
    armar: () => ({ fuentes: {}, capas: [
      { id: 'e-verde', source: 'calles', 'source-layer': 'landcover', type: 'fill', debajo: true, filter: ['==', ['get', 'class'], 'grass'], paint: { 'fill-color': '#3f9b56', 'fill-opacity': 0.4 } },
      { id: 'e-verde-n', source: 'calles', 'source-layer': 'poi', type: 'symbol', minzoom: 14, tip: true, filter: ['in', ['get', 'subclass'], ['literal', ['park', 'garden', 'playground', 'dog_park']]],
        layout: { 'icon-image': 'arbol|#29754b', 'icon-size': segunZoom(14, 0.6, 17, 1), 'text-field': ['step', ['zoom'], '', 15.5, NOMBRE], 'text-font': LETRA, 'text-size': 11, 'text-offset': [0, 1.3], 'text-anchor': 'top', 'text-optional': true, 'text-max-width': 8, 'symbol-sort-key': ['get', 'rank'] },
        paint: { 'text-color': '#29754b', 'text-halo-color': '#fff', 'text-halo-width': 1.4 } },
    ] }),
    leyenda: () => [['zona', '#3f9b56', 'Plazas, parques y otros espacios con pasto']],
  },
  compras: {
    nombre: 'Compras y comida', icono: 'carrito', desde: DESDE_COMERCIOS,
    armar: () => ({ fuentes: {}, capas: [comercios('e-compras', ['supermarket', 'greengrocer', 'butcher', 'convenience', 'bakery', 'cafe', 'ice_cream', 'restaurant', 'fast_food'])] }),
    leyenda: () => [['icono', 'supermarket', 'Supermercados, almacenes, verdulerías y carnicerías'], ['icono', 'bakery', 'Panaderías'], ['icono', 'cafe', 'Cafés y heladerías'], ['icono', 'restaurant', 'Restaurantes y comida al paso']],
  },
  salud: {
    nombre: 'Salud', icono: 'cruz', desde: DESDE_COMERCIOS,
    armar: () => ({ fuentes: {}, capas: [comercios('e-salud', ['pharmacy', 'clinic', 'hospital'])] }),
    leyenda: () => [['icono', 'pharmacy', 'Farmacias'], ['icono', 'hospital', 'Hospitales, sanatorios y centros de salud']],
  },
  agua: {
    nombre: 'Agua', icono: 'gota',
    async armar() {
      const d = await envData();
      if (!d.riesgo?.length && !d.anegamiento?.length) throw sinDatos();
      const riesgo = d.riesgo.map(p => poligono(p, { tip: 'Área de prevención de riesgo hídrico (Código Urbanístico)' }));
      const aneg = d.anegamiento.map(z => poligono(z.p, { critico: z.c === 'c', tip: `Sitio de anegamiento por lluvias (2019): ${z.c === 'c' ? 'sector crítico' : 'a monitorear'}` }));
      const arroyos = d.arroyos.map(a => ({ type: 'Feature', properties: { tip: `${esc(a.n)} (entubado)` }, geometry: { type: 'MultiLineString', coordinates: a.l } }));
      return {
        fuentes: { 'e-riesgo': geojson(riesgo), 'e-anegamiento': geojson(aneg), 'e-arroyos': geojson(arroyos) },
        capas: [
          { id: 'e-riesgo', source: 'e-riesgo', type: 'fill', debajo: true, tip: true, paint: { 'fill-color': '#2f86d6', 'fill-opacity': 0.28 } },
          { id: 'e-anegamiento', source: 'e-anegamiento', type: 'fill', debajo: true, tip: true, paint: { 'fill-color': ['case', ['get', 'critico'], '#0b4f8a', '#7fb3e0'], 'fill-opacity': 0.45 } },
          { id: 'e-arroyos', source: 'e-arroyos', type: 'line', debajo: true, tip: true, paint: { 'line-color': '#1d5f9e', 'line-width': 3, 'line-opacity': 0.8, 'line-dasharray': [2.5, 1.5] } },
        ],
      };
    },
    leyenda: () => [['zona', '#2f86d6', 'Riesgo hídrico'], ['zona', '#0b4f8a', 'Anegamiento: sector crítico'], ['zona', '#7fb3e0', 'Anegamiento: a monitorear'], ['linea', '#1d5f9e', 'Arroyo entubado']],
  },
  ruido: {
    nombre: 'Ruido', icono: 'parlante', variantes: [['ruido_diurno', 'De día'], ['ruido_nocturno', 'De noche']],
    async armar(variante) {
      const { fuentes, capas } = await capaDeGrilla(variante, 0.65), d = await envData();
      const boliches = (d.boliches || []).map(b => punto(b.lo, b.la, { color: '#c2185b', tip: `<b>${esc(b.n)}</b><br>${esc(b.d)}${b.cap ? `<br>Capacidad: ${fmt(b.cap)} personas` : ''}` }));
      return { fuentes: { ...fuentes, 'e-boliches': geojson(boliches) }, capas: [...capas, puntos('e-boliches', 'e-boliches', 6)] };
    },
    async leyenda(variante) {
      const cols = (await envData()).ruido_colores?.[variante] || {};
      const bandas = new Map(Object.entries(cols).map(([lv, c]) => [noiseBand(Number(lv)), `rgb(${aclarar(c).join(',')})`]));  // (de 80 para arriba, una sola)
      return [...(variante === 'ruido_diurno' ? [['', '', 'En San Nicolás, Monserrat, Retiro, San Telmo y Constitución la Ciudad publicó solo el de noche.']] : []),
        ...[...bandas].map(([txt, c]) => ['zona', c, txt]), ['punto', '#c2185b', 'Boliche']];
    },
  },
  seguridad: {
    nombre: 'Seguridad', icono: 'escudo',
    armar: () => capaDeGrilla('delitos', 0.55),
    async leyenda() {
      const d = (await envData()).delitos || {}, cl = d.clases || [];
      return [['', '', `Robos y hurtos denunciados${d.anio ? ` en ${d.anio}` : ''}, a 300 m a la redonda:`], ...cl.map(([p], i) => ['zona', `rgb(${colorDeClase(cl, i).join(',')})`, !i ? `el ${cl[1][0]} % de la Ciudad con menos` : i < cl.length - 1 ? `del ${p} al ${cl[i + 1][0]} %` : `el ${100 - p} % con más`])];
    },
  },
  limites: {
    nombre: 'Límites', icono: 'limites', variantes: [['barrios', 'Barrios'], ['comunas', 'Comunas']],
    armar: variante => capaDeLimites(variante),
    leyenda: () => [],
  },
};

const DIBUJO = {
  punto: c => `<i class="ref-punto" style="background:${c}"></i>`, aro: c => `<i class="ref-punto aro" style="border-color:${c}"></i>`,
  zona: c => `<i class="ref-zona" style="background:${c}"></i>`, linea: c => `<i class="ref-linea" style="border-color:${c}"></i>`,
  icono: r => `<i class="ref-ico" style="background:${RUBROS[r][1]}">${icono(RUBROS[r][0])}</i>`, '': () => '',
};

// Las capas de un mapa y sus referencias. memoria: { capas: [las prendidas], ruido, limites } (se guarda en el perfil); cual:
// las que ofrece; aviso: dónde se dice que alguna se ve más de cerca; destino(): qué acercar. Los botones van todos a la
// vista en la barra o, si hay dónde poner las prendidas (puestas), en un menú «Capas».
class Capas {
  #m;
  #puestas = new Map();  // capa → { ids, fuentes }
  #pedidas = new Map();

  constructor(mapa, { barra, puestas = null, leyenda, aviso, destino, memoria, cual = Object.keys(CAPAS) }) {
    this.#m = mapa;
    Object.assign(this, { barra, puestas, leyenda, aviso, memoria, cual });
    const botones = clase => cual.map(k => `<button type="button" class="${clase}" data-capa="${k}" data-keep aria-pressed="false">${icono(CAPAS[k].icono)}${CAPAS[k].nombre}</button>`).join('');
    barra.innerHTML = puestas ? `<details class="menu capas-menu"><summary class="capa">${icono('capas')}Capas</summary><div class="menu-pop">${botones('capa-op')}</div></details>` : botones('capa');
    for (const caja of [barra, puestas]) if (caja) caja.onclick = e => { const b = e.target.closest('[data-capa]'); if (b) this.alternar(b.dataset.capa); };
    leyenda.onclick = e => { const b = e.target.closest('[data-variante]'); if (b) this.#variante(...b.dataset.variante.split('|')); };
    aviso.onclick = e => { if (e.target.closest('button')) mapa.ir(destino(), DESDE_COMERCIOS + 1); };
    mapa.map.on('zoomend', () => this.#avisar());
    for (const k of memoria.capas.filter(x => cual.includes(x))) this.prender(k);
  }

  #de(k) { return CAPAS[k].variantes ? this.memoria[k] || CAPAS[k].variantes[0][0] : undefined; }

  alternar(k) {
    if (this.memoria.capas.includes(k)) { this.memoria.capas = this.memoria.capas.filter(x => x !== k); this.#apagar(k); }
    else { this.memoria.capas.push(k); this.prender(k); }
    saveState();
  }

  async prender(k) {
    const pedido = {}, variante = this.#de(k), menu = $('details', this.barra);
    if (menu && this.#m.map.getZoom() < CAPAS[k].desde) menu.open = false;  // (que se vea el aviso de que está lejos)
    this.#pedidas.set(k, pedido);
    this.#boton(k, true);
    try {
      const [{ fuentes, capas }] = await Promise.all([CAPAS[k].armar(variante), this.#m.listo]);
      if (this.#pedidas.get(k) !== pedido) return;  // mientras se bajaba, se apagó o se cambió
      this.#m.poner(fuentes, capas);
      this.#puestas.set(k, { ids: capas.map(c => c.id), fuentes: Object.keys(fuentes) });
      this.#leyenda();
      this.#avisar();
    } catch (e) {
      if (this.#pedidas.get(k) !== pedido) return;
      this.memoria.capas = this.memoria.capas.filter(x => x !== k);
      this.#apagar(k);
      toast(`No se pudo mostrar «${CAPAS[k].nombre}»: ${e.message}`, 5000);
    }
  }

  #apagar(k) {
    this.#pedidas.delete(k);
    const p = this.#puestas.get(k);
    if (p) this.#m.sacar(p.ids, p.fuentes);
    this.#puestas.delete(k);
    this.#boton(k, false);
    this.#leyenda();
    this.#avisar();
  }

  #boton(k, si) {
    $(`[data-capa="${k}"]`, this.barra)?.setAttribute('aria-pressed', si);
    if (!this.puestas) return;
    const prendidas = this.cual.filter(c => $(`[data-capa="${c}"]`, this.barra).getAttribute('aria-pressed') === 'true');
    actualizar(this.puestas, prendidas.map(c => `<button type="button" class="capa" data-capa="${c}" aria-pressed="true" title="Sacarla">${icono(CAPAS[c].icono)}${CAPAS[c].nombre}<b aria-hidden="true">×</b></button>`).join(''));
  }

  #variante(k, v) {
    this.memoria[k] = v;
    this.#apagar(k);
    this.prender(k);
    saveState();
  }

  // Los colores cambian con el modo claro u oscuro: se vuelven a armar
  async rearmar() { for (const k of [...this.#puestas.keys()]) { this.#apagar(k); await this.prender(k); } }

  // Una capa prendida que con el mapa así de lejos no se ve: se dice, con un botón para acercarlo
  #avisar() {
    const zoom = this.#m.map.getZoom(), lejos = [...this.#puestas.keys()].filter(k => zoom < CAPAS[k].desde).map(k => `«${CAPAS[k].nombre}»`);
    this.aviso.hidden = !lejos.length;
    if (lejos.length) this.aviso.innerHTML = `${lejos.join(' y ')} se ${lejos.length > 1 ? 'ven' : 've'} con el mapa más cerca. <button type="button" class="link">Acercar</button>`;
  }

  async #leyenda() {
    const puestas = [...this.#puestas.keys()], turno = (this.turno = {});
    const partes = await Promise.all(puestas.map(async k => {
      const c = CAPAS[k], refs = await c.leyenda(this.#de(k));
      const variantes = c.variantes ? `<span class="ref-var">${c.variantes.map(([v, t]) => `<button type="button" class="link" data-variante="${k}|${v}" aria-pressed="${v === this.#de(k)}">${t}</button>`).join('')}</span>` : '';
      return `<div class="ref-capa"><b>${c.nombre}</b>${variantes}${refs.map(([t, color, txt]) => `<span>${DIBUJO[t](color)}${esc(txt)}</span>`).join('')}</div>`;
    }));
    if (this.turno === turno) this.leyenda.innerHTML = partes.join('');
  }
}
