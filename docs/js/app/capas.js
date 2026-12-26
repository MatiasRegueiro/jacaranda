'use strict';

// Las capas del entorno, iguales en el mapa grande y en el de cada ficha: transporte, escuelas, verde, compras y comida,
// salud, agua, ruido, robos, obras y los límites. Cada botón de la barra prende o apaga una; abajo, las referencias.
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

// En el modo oscuro, el ruido se aclara (el más alto es azul oscuro: no se veía)
const aclarar = c => (isDark() ? c.map(v => Math.round(80 + v * 175 / 255)) : c);

// Robos y hurtos: cada lugar, comparado con el resto de la Ciudad. Azul, menos que en la mitad; de amarillo a rojo, más.
// (los colores de lado a lado se distinguen también con daltonismo; los de la imagen publicada eran cinco rojos)
const ROBOS = [  // [cuántos, cómo se dice en las referencias, y al tocar un lugar]
  ['Muy pocos', 'el 25 % con menos', 'Está en el 25 % de la Ciudad con menos'], ['Pocos', 'menos que en la mitad', 'Menos que en la mitad de la Ciudad'],
  ['Bastantes', 'más que en la mitad', 'Más que en la mitad de la Ciudad'], ['Muchos', 'más que en el 75 %', 'Más que en el 75 % de la Ciudad'],
  ['Muchísimos', 'el 10 % con más', 'Está en el 10 % de la Ciudad con más'],
];
const COLOR_ROBOS = { claro: [[43, 123, 186], [156, 203, 230], [251, 210, 106], [240, 127, 53], [179, 18, 58]], oscuro: [[42, 120, 194], [122, 184, 222], [240, 207, 85], [240, 125, 43], [216, 31, 74]] };
const coloresDeRobos = () => COLOR_ROBOS[isDark() ? 'oscuro' : 'claro'];
const OPACIDAD = { delitos: 0.65, ruido: 0.65 };

// La imagen de una capa con otros colores (de: [r, g, b] de cada clase; a: los nuevos) y qué clase tiene cada punto
// (0: nada; 1 en adelante, en el orden de los colores)
async function recolorear(url, de, a) {
  const img = await createImageBitmap(await (await fetch(url)).blob()), lienzo = new OffscreenCanvas(img.width, img.height), ctx = lienzo.getContext('2d');
  ctx.drawImage(img, 0, 0);
  const datos = ctx.getImageData(0, 0, img.width, img.height), px = datos.data, clases = new Uint8Array(px.length / 4);
  // (con transparencia, el navegador redondea los colores: se elige el más parecido)
  for (let i = 0; i < px.length; i += 4) {
    if (!px[i + 3]) continue;
    const lejos = c => Math.abs(c[0] - px[i]) + Math.abs(c[1] - px[i + 1]) + Math.abs(c[2] - px[i + 2]);
    let k = 0;
    for (let j = 1; j < de.length; j++) if (lejos(de[j]) < lejos(de[k])) k = j;
    [px[i], px[i + 1], px[i + 2]] = a[k];
    px[i + 3] = 255;
    clases[i / 4] = k + 1;
  }
  ctx.putImageData(datos, 0, 0);
  return { url: URL.createObjectURL(await lienzo.convertToBlob()), clases, ancho: img.width, alto: img.height };
}
const RECOLOREADAS = new Map();  // "claro|blob:…" → la imagen con los colores de ese modo

async function capaDeGrilla(kind) {
  const d = await envData(), g = d.grilla, robos = kind === 'delitos', hay = robos ? d.delitos?.png : d.ruido?.[kind];
  let url = hay && g ? await J().capaImagen(kind) : null, leer = null;
  if (!url) throw sinDatos();
  if (robos) {
    const clave = `${isDark()}|${url}`;
    if (!RECOLOREADAS.has(clave)) RECOLOREADAS.set(clave, recolorear(url, d.delitos.clases.map(c => c[1]), coloresDeRobos()));
    const { url: nueva, clases, ancho, alto } = await RECOLOREADAS.get(clave);
    url = nueva;
    // cuánto hay en ese lugar, al tocar el mapa
    leer = ({ lng, lat }) => {
      const x = Math.floor((lng - g.lon0) / (g.lon1 - g.lon0) * ancho), y = Math.floor((g.lat1 - lat) / (g.lat1 - g.lat0) * alto), k = x >= 0 && x < ancho && y >= 0 && y < alto ? clases[y * ancho + x] : 0;
      return k ? `<b>${ROBOS[k - 1][0]} robos y hurtos</b><br>${ROBOS[k - 1][2]}${d.delitos.anio ? `, en ${esc(d.delitos.anio)}` : ''}` : '';
    };
  }
  return {
    fuentes: { [`e-${kind}`]: { type: 'image', url, coordinates: [[g.lon0, g.lat1], [g.lon1, g.lat1], [g.lon1, g.lat0], [g.lon0, g.lat0]] } },
    capas: [{ id: `e-${kind}`, source: `e-${kind}`, type: 'raster', debajo: true, paint: { 'raster-opacity': OPACIDAD[robos ? kind : 'ruido'], 'raster-brightness-min': isDark() && !robos ? 80 / 255 : 0 } }],
    leer,
  };
}

// Los límites (y lo que se marca en el mapa): una línea con un borde del color contrario, para que se vea también sobre los
// robos y el ruido, que pintan todo
const colorDeLimites = () => (isDark() ? { linea: '#c9baff', borde: '#0c110f' } : { linea: '#5636ad', borde: '#ffffff' });
const lineaConBorde = (id, source, ancho, extra = {}) => {
  const { linea, borde } = colorDeLimites(), capa = (k, color, width, opacidad) => ({ id: k, source, type: 'line', layout: { 'line-join': 'round', 'line-cap': 'round' }, paint: { 'line-color': color, 'line-width': width, 'line-opacity': opacidad }, ...extra });
  return [capa(`${id}-borde`, borde, ancho + 3, 0.8), capa(id, linea, ancho, 1)];
};

async function capaDeLimites(kind) {
  const gj = await J().geo(kind);
  if (!gj) throw sinDatos();
  const esBarrios = kind === 'barrios';
  // con los barrios van los partidos del Gran Buenos Aires (si no se pudieron bajar, quedan solo los barrios)
  const partidos = esBarrios ? await J().geo('partidos').catch(() => null) : null;
  const rasgos = [...gj.features, ...(partidos?.features || [])];
  const nombres = rasgos.map(f => punto(...centroDe(f.geometry), { nombre: esBarrios ? f.properties.nombre : `Comuna ${f.properties.comuna}` }));
  const { linea, borde } = colorDeLimites();
  return {
    fuentes: { [`e-${kind}`]: geojson(rasgos), [`e-${kind}-n`]: geojson(nombres) },
    capas: [
      { id: `e-${kind}-borde`, source: `e-${kind}`, type: 'line', debajo: true, paint: { 'line-color': borde, 'line-width': esBarrios ? 4 : 5.5, 'line-opacity': 0.8 } },
      { id: `e-${kind}`, source: `e-${kind}`, type: 'line', debajo: true, paint: { 'line-color': linea, 'line-width': esBarrios ? 1.6 : 2.6, ...(esBarrios ? { 'line-dasharray': [3, 2] } : {}) } },
      { id: `e-${kind}-n`, source: `e-${kind}-n`, type: 'symbol', layout: { 'text-field': ['get', 'nombre'], 'text-font': LETRA_FUERTE, 'text-size': 13, 'text-max-width': 6 }, paint: { 'text-color': linea, 'text-halo-color': borde, 'text-halo-width': 1.8 } },
    ],
  };
}

// Las obras: [lat, lng, por dónde va, m², empezó, última novedad, dirección, parada] (ver obras.py)
const OBRA_COLOR = { lote: '#9c6b3f', empieza: '#d1495b', pisos: '#edae49', final: '#2f86d6', parada: '#7d8884' };
const OBRA_FASE = ['Ya se demolió y todavía no empezó otra obra', 'Se está demoliendo', 'Excavación o cimientos', 'Están levantando los pisos', 'La estructura está: van las paredes y los caños', 'Terminaciones'];
const colorDeObra = o => (o[7] ? OBRA_COLOR.parada : o[2] === 0 ? OBRA_COLOR.lote : o[2] < 3 ? OBRA_COLOR.empieza : o[2] === 3 ? OBRA_COLOR.pisos : OBRA_COLOR.final);
const queObra = o => (o[2] === 0 ? 'Terreno demolido' : o[2] === 1 ? 'Demolición' : `Edificio nuevo${o[3] ? ` de ${fmt(o[3])} m²` : ''}`);
const mesDe = ym => { const [a, m] = String(ym).split('-'); return `${MESES[m - 1]} de ${a}`; };
const obraTip = o => `<b>${esc(o[6])}</b><br>${queObra(o)}<br>${o[7] ? 'Está parada o clausurada. ' : ''}${OBRA_FASE[o[2]]}.<br><span class="dim">${o[4] ? `Empezó en ${mesDe(o[4])}. ` : ''}Última novedad: ${mesDe(o[5])}.</span>`;

// Cada capa: qué fuentes y capas del mapa suma, sus referencias ([dibujo, color, texto]; lista: una por renglón), desde qué
// zoom se ve, si no es siempre, y qué dice de un lugar que se toca (leer)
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
      const { fuentes, capas } = await capaDeGrilla(variante), d = await envData();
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
    nombre: 'Robos y hurtos', icono: 'escudo', lista: true,
    armar: () => capaDeGrilla('delitos'),
    async leyenda() {
      const { anio } = (await envData()).delitos || {}, colores = coloresDeRobos();
      return [['', '', `Denunciados${anio ? ` en ${anio}` : ''} a menos de 300 m, comparados con el resto de la Ciudad. Tocá un lugar y te dice cómo es.`],
        ...ROBOS.map(([cuantos, que], i) => ['zona', `rgba(${colores[i].join(',')},${OPACIDAD.delitos})`, `${cuantos}: ${que}`])];
    },
  },
  obras: {
    nombre: 'Obras', icono: 'grua', lista: true,
    async armar() {
      const obras = await J().obras();
      if (!obras.length) throw sinDatos();
      return { fuentes: { 'e-obras': geojson(obras.map(o => punto(o[1], o[0], { color: colorDeObra(o), tip: obraTip(o) }))) }, capas: [{ ...puntos('e-obras', 'e-obras', 6),
        // (son unas 3.500: de lejos, chicas y sin borde)
        paint: { 'circle-radius': segunZoom(10, 1.6, 12.5, 2.8, 15, 6, 18, 10), 'circle-color': ['get', 'color'], 'circle-stroke-color': '#fff', 'circle-stroke-width': segunZoom(12, 0, 14, 1.5) } }] };
    },
    leyenda: () => [['', '', 'Edificios nuevos, según el registro de la Ciudad, que se actualiza todos los meses. Tocá uno y te dice por dónde va.'],
      ['punto', OBRA_COLOR.lote, 'Terreno donde ya se demolió'], ['punto', OBRA_COLOR.empieza, 'Demolición, excavación o cimientos'], ['punto', OBRA_COLOR.pisos, 'Están levantando los pisos'],
      ['punto', OBRA_COLOR.final, 'Paredes y terminaciones'], ['punto', OBRA_COLOR.parada, 'Parada o clausurada']],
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
// las que ofrece (van por orden alfabético); aviso: dónde se dice que alguna se ve más de cerca; destino(): qué acercar;
// alCambiar(): se prendió o se apagó alguna. Los botones van todos a la vista en la barra o, si hay dónde poner las prendidas (puestas), en un menú «Capas».
class Capas {
  #m;
  #puestas = new Map();  // capa → { ids, fuentes }
  #pedidas = new Map();

  constructor(mapa, { barra, puestas = null, leyenda, aviso, destino, memoria, cual = Object.keys(CAPAS), alCambiar = () => {} }) {
    this.#m = mapa;
    cual = [...cual].sort((a, b) => CAPAS[a].nombre.localeCompare(CAPAS[b].nombre, 'es'));
    Object.assign(this, { barra, puestas, leyenda, aviso, memoria, cual, alCambiar });
    const botones = clase => cual.map(k => `<button type="button" class="${clase}" data-capa="${k}" data-keep aria-pressed="false">${icono(CAPAS[k].icono)}${CAPAS[k].nombre}</button>`).join('');
    barra.innerHTML = puestas ? `<details class="menu capas-menu"><summary class="capa">${icono('capas')}Capas</summary><div class="menu-pop" style="--filas:${Math.ceil(cual.length / 2)}">${botones('capa-op')}</div></details>` : botones('capa');
    for (const caja of [barra, puestas]) if (caja) caja.onclick = e => { const b = e.target.closest('[data-capa]'); if (b) this.alternar(b.dataset.capa); };
    leyenda.onclick = e => { const b = e.target.closest('[data-variante]'); if (b) this.#variante(...b.dataset.variante.split('|')); };
    aviso.onclick = e => { if (e.target.closest('button')) mapa.ir(destino(), DESDE_COMERCIOS + 1); };
    mapa.map.on('zoomend', () => this.#avisar());
    for (const k of memoria.capas.filter(x => cual.includes(x))) this.prender(k);
  }

  #de(k) { return CAPAS[k].variantes ? this.memoria[k] || CAPAS[k].variantes[0][0] : undefined; }

  // Si está puesta: cuál de sus variantes, o true
  puesta(k) { return this.#puestas.has(k) && (this.#de(k) || true); }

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
      const [{ fuentes, capas, leer }] = await Promise.all([CAPAS[k].armar(variante), this.#m.listo]);
      if (this.#pedidas.get(k) !== pedido) return;  // mientras se bajaba, se apagó o se cambió
      this.#m.poner(fuentes, capas);
      if (leer) this.#m.lecturas.set(k, leer);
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
    this.#m.lecturas.delete(k);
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
    this.alCambiar();
    const puestas = [...this.#puestas.keys()], turno = (this.turno = {});
    const partes = await Promise.all(puestas.map(async k => {
      const c = CAPAS[k], refs = await c.leyenda(this.#de(k));
      const variantes = c.variantes ? `<span class="ref-var">${c.variantes.map(([v, t]) => `<button type="button" class="link" data-variante="${k}|${v}" aria-pressed="${v === this.#de(k)}">${t}</button>`).join('')}</span>` : '';
      return `<div class="ref-capa${c.lista ? ' lista' : ''}"><b>${c.nombre}</b>${variantes}${refs.map(([t, color, txt]) => `<span>${DIBUJO[t](color)}${esc(txt)}</span>`).join('')}</div>`;
    }));
    if (this.turno === turno) this.leyenda.innerHTML = partes.join('');
  }
}
