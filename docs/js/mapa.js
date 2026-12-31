'use strict';
// El mapa del buscador, el grande y el de cada ficha: las calles, los íconos y una clase con lo que los dos necesitan. Las capas del entorno están en app/capas.js.
//
// La librería (MapLibre, en vendor/) se baja recién cuando hace falta un mapa. Las calles, los edificios y los comercios
// son de OpenStreetMap, en teselas vectoriales que sirve OpenFreeMap (gratis y sin clave); si no responde, las calles
// se ven con el mapa de Esri. La foto satelital también es de Esri.

const VENDOR = `${SITIO}vendor/maplibre-6.23.1/`;
const TESELAS = 'https://tiles.openfreemap.org';
const ESRI = svc => `https://server.arcgisonline.com/ArcGIS/rest/services/${svc}/MapServer/tile/{z}/{y}/{x}`;
const CREDITO_OSM = '<a href="https://openfreemap.org" target="_blank" rel="noopener">OpenFreeMap</a> © <a href="https://www.openmaptiles.org/" target="_blank" rel="noopener">OpenMapTiles</a> © <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">OpenStreetMap</a>';

let ML = null;  // la librería, cuando ya se bajó
function cargarML() {
  cargarML.pedido ||= (async () => {
    const hoja = Object.assign(document.createElement('link'), { rel: 'stylesheet', href: `${VENDOR}maplibre-gl.css` });
    const lista = new Promise(r => { hoja.onload = hoja.onerror = r; });
    document.head.prepend(hoja);  // antes que la propia, que cambia algunas cosas
    [ML] = await Promise.all([import(`${VENDOR}maplibre-gl.mjs`), lista]);
    return ML;
  })();
  cargarML.pedido.catch(() => { cargarML.pedido = null; });
  return cargarML.pedido;
}

// ----------------------------------------------------------------------------
// Las calles: un estilo propio y tranquilo, para que se destaquen los departamentos
// ----------------------------------------------------------------------------
const COLORES_CALLES = {
  claro: {
    fondo: '#ecede8', verde: '#c3dfb6', agua: '#b9d8ea', edificio: '#e4e3dc', calle: '#ffffff', borde: '#d2d3cb', avenida: '#fff4d6', autopista: '#fbdc9a',
    via: '#b9bdb7', texto: '#4a5852', barrio: '#6a5a96', halo: '#ffffff',
  },
  oscuro: {
    fondo: '#151b18', verde: '#1b3024', agua: '#16303f', edificio: '#1f2824', calle: '#2c3631', borde: '#10150f', avenida: '#3b4640', autopista: '#5a4d2c',
    via: '#46524c', texto: '#a9b7b0', barrio: '#b9a8ee', halo: '#121815',
  },
};
const segunZoom = (...pares) => ['interpolate', ['exponential', 1.5], ['zoom'], ...pares];
const LETRA = ['Noto Sans Regular'], LETRA_FUERTE = ['Noto Sans Bold'];
const NOMBRE = ['coalesce', ['get', 'name:es'], ['get', 'name']];
// Los barrios que en OpenStreetMap figuran también con otro nombre
const COMO_EN_EL_MAPA = { 'Villa Santa Rita': ['Santa Rita'] };

function estiloCalles(c, sobreFoto) {
  const de = (capa, extra) => ({ source: 'calles', 'source-layer': capa, ...extra });
  const clase = (...cs) => ['in', ['get', 'class'], ['literal', cs]];
  const calle = (id, clases, desde, ancho, color) => de('transportation', { id, type: 'line', minzoom: desde, filter: ['all', clase(...clases), ['!=', ['get', 'brunnel'], 'tunnel']],
    layout: { 'line-cap': 'round', 'line-join': 'round' }, paint: { 'line-color': color, 'line-width': ancho } });
  const menores = ['minor', 'service', 'pedestrian', 'busway', 'bus_guideway'], medias = ['tertiary', 'secondary'], avenidas = ['primary', 'trunk'];
  const anchoMenor = segunZoom(12.5, 0.4, 14, 1.8, 16, 8, 18, 22), anchoMedia = segunZoom(11, 0.6, 14, 3.2, 16, 11, 18, 28), anchoAvenida = segunZoom(9, 0.6, 14, 5, 16, 14, 18, 34);
  const conBorde = ancho => ['interpolate', ['exponential', 1.5], ['zoom'], ...ancho.slice(3).map((v, i) => (i % 2 ? v + 1.6 : v))];
  const halo = { 'text-halo-color': sobreFoto ? 'rgba(10, 15, 12, .75)' : c.halo, 'text-halo-width': 1.4 };
  const texto = sobreFoto ? '#ffffff' : c.texto;
  const nombres = (id, clases, desde, letra) => de('transportation_name', { id, type: 'symbol', minzoom: desde, filter: clase(...clases),
    layout: { 'symbol-placement': 'line', 'symbol-spacing': 320, 'text-field': NOMBRE, 'text-font': LETRA, 'text-size': letra, 'text-max-angle': 30 }, paint: { 'text-color': texto, ...halo } });
  const dibujo = [
    de('landcover', { id: 'pasto', type: 'fill', filter: clase('grass', 'wood', 'farmland'), paint: { 'fill-color': c.verde, 'fill-opacity': 0.6 } }),
    de('landuse', { id: 'cementerio', type: 'fill', filter: clase('cemetery', 'pitch', 'stadium'), paint: { 'fill-color': c.verde, 'fill-opacity': 0.5 } }),
    de('park', { id: 'parque', type: 'fill', paint: { 'fill-color': c.verde, 'fill-opacity': 0.6 } }),
    de('water', { id: 'agua', type: 'fill', paint: { 'fill-color': c.agua } }),
    de('waterway', { id: 'arroyo', type: 'line', paint: { 'line-color': c.agua, 'line-width': segunZoom(11, 0.8, 16, 4) } }),
    de('building', { id: 'edificio', type: 'fill', minzoom: 14.5, paint: { 'fill-color': c.edificio, 'fill-opacity': ['interpolate', ['linear'], ['zoom'], 14.5, 0, 15.5, 1] } }),
    calle('borde-menor', menores, 13.5, conBorde(anchoMenor), c.borde),
    calle('borde-media', medias, 12, conBorde(anchoMedia), c.borde),
    calle('borde-avenida', avenidas, 11, conBorde(anchoAvenida), c.borde),
    calle('borde-autopista', ['motorway'], 10, conBorde(anchoAvenida), c.borde),
    calle('menor', menores, 12.5, anchoMenor, c.calle),
    calle('media', medias, 11, anchoMedia, c.calle),
    calle('avenida', avenidas, 9, anchoAvenida, c.avenida),
    calle('autopista', ['motorway'], 8, anchoAvenida, c.autopista),
    calle('sendero', ['path', 'track'], 15.5, segunZoom(15, 0.8, 18, 3), c.borde),
    calle('tren', ['rail'], 12, segunZoom(12, 0.8, 16, 2.4), c.via),
  ];
  return [
    { id: 'fondo', type: 'background', paint: { 'background-color': c.fondo } },
    ...(sobreFoto ? [{ id: 'foto', type: 'raster', source: 'foto' }] : dibujo),
    nombres('nombre-avenida', [...avenidas, 'motorway', 'secondary'], 12.5, segunZoom(12.5, 11, 17, 15)),
    nombres('nombre-calle', ['tertiary', 'minor'], 14.5, segunZoom(14.5, 11, 18, 15)),
    de('housenumber', { id: 'altura', type: 'symbol', minzoom: 17.2, layout: { 'text-field': ['get', 'housenumber'], 'text-font': LETRA, 'text-size': 11 }, paint: { 'text-color': texto, 'text-opacity': 0.8, ...halo } }),
    de('place', { id: 'barrio', type: 'symbol', minzoom: 11, maxzoom: 15.5, filter: clase('suburb', 'quarter', 'neighbourhood', 'town', 'village'),
      layout: { 'text-field': NOMBRE, 'text-font': LETRA_FUERTE, 'text-size': segunZoom(11, 11, 15, 15), 'text-max-width': 7, 'symbol-sort-key': ['get', 'rank'] }, paint: { 'text-color': sobreFoto ? '#ffffff' : c.barrio, ...halo } }),
  ];
}

// base: "Calles", "Satélite" o "Esri" (las calles de Esri, si OpenFreeMap no responde)
function estiloMapa(base, oscuro = isDark()) {
  const foto = svc => ({ type: 'raster', tiles: [ESRI(svc)], tileSize: 256, maxzoom: 18, attribution: 'Fotos © Esri' });
  if (base === 'Esri') return { version: 8, sources: { esri: { ...foto('World_Street_Map'), attribution: 'Mapa © Esri' } }, layers: [{ id: 'esri', type: 'raster', source: 'esri', paint: isDark() ? { 'raster-brightness-max': 0.65, 'raster-saturation': -0.5 } : {} }] };
  const satelite = base === 'Satélite';
  return {
    version: 8,
    glyphs: `${TESELAS}/fonts/{fontstack}/{range}.pbf`,
    sources: { calles: { type: 'vector', url: `${TESELAS}/planet`, attribution: CREDITO_OSM }, ...(satelite ? { foto: foto('World_Imagery') } : {}) },
    layers: estiloCalles(COLORES_CALLES[oscuro ? 'oscuro' : 'claro'], satelite),
  };
}

// ----------------------------------------------------------------------------
// Íconos: el mismo dibujo en la barra de capas (icono) y en el mapa, blanco sobre un círculo de color (imagenDe)
// ----------------------------------------------------------------------------
const ICONOS = {
  bus: 'M6 17V7a3 3 0 0 1 3-3h6a3 3 0 0 1 3 3v10zM6 12h12M8.5 17v2.5M15.5 17v2.5M9 14.6h.01M15 14.6h.01',
  gorro: 'M3 9.5 12 5l9 4.5-9 4.5zM7 11.8V16c1.5 1.4 8.5 1.4 10 0v-4.2M21 9.5V14',
  arbol: 'M12 21v-9M12 15c-4 0-6-2.4-6-5.2C6 7 8.6 4 12 4s6 3 6 5.8c0 2.8-2 5.2-6 5.2zM12 14l2.6-2.6',
  carrito: 'M4 5h2l2 10h9l2-7H7M9.5 19h.01M16 19h.01',
  taza: 'M6 8h10v5a4 4 0 0 1-4 4h-2a4 4 0 0 1-4-4zM16 9h1.5a2 2 0 0 1 0 4H16M8 20h6',
  cubiertos: 'M8 4v6a2 2 0 0 1-4 0V4M6 12v8M17 4c-2 1-3 3.5-3 6.5h3zM17 4v16',
  pan: 'M5 11c-1.5-3 1-5.5 3.5-5h7c2.5-.5 5 2 3.5 5v7H5zM9.5 10v2M14.5 10v2',
  cruz: 'M10 4h4v6h6v4h-6v6h-4v-6H4v-4h6z',
  hospital: 'M8 5v14M16 5v14M8 12h8',
  gota: 'M12 4c3.5 4.2 5.5 7 5.5 10a5.5 5.5 0 0 1-11 0C6.5 11 8.5 8.2 12 4z',
  parlante: 'M5 10v4h3l4 3.5v-11L8 10zM15.5 9.5a4 4 0 0 1 0 5M18 7a7.5 7.5 0 0 1 0 10',
  escudo: 'M12 4l7 2.5V12c0 4-3 6.7-7 8-4-1.3-7-4-7-8V6.5z',
  limites: 'M4 6l5-2 6 2 5-2v14l-5 2-6-2-5 2zM9 4v14M15 6v14',
  sol: 'M12 8a4 4 0 1 0 0 8 4 4 0 0 0 0-8zM12 3v2M12 19v2M3 12h2M19 12h2M5.6 5.6 7 7M17 17l1.4 1.4M18.4 5.6 17 7M7 17l-1.4 1.4',
  lapiz: 'M5 19l1-4L16 5l3 3L9 18zM14 7l3 3',
  grua: 'M7 20V4M7 4h12M7 4l-3 4h3M5 20h4M7 8l5-4M16 4v5M14.5 9h3v3h-3z',
  persona: 'M12 7.5a2 2 0 1 0 0-4 2 2 0 0 0 0 4zM9 10h6v5h-1.4v5.5h-3.2V15H9z',
  capas: 'M12 4l8.5 4.5L12 13 3.5 8.5zM4 12.4l8 4.3 8-4.3M4 16.2l8 4.3 8-4.3', orden: 'M7 5v14M7 19l-3-3M7 19l3-3M13 7h8M13 12h6M13 17h4',
  corazon: 'M12 20s-7.5-4.6-7.5-10.2A4.3 4.3 0 0 1 12 7.1a4.3 4.3 0 0 1 7.5 2.7C19.5 15.4 12 20 12 20z',
  columnas: 'M4 5h6v14H4zM14 5h6v14h-6z', sacar: 'M12 4a8 8 0 1 0 0 16 8 8 0 0 0 0-16zM6.4 6.4l11.2 11.2',
  atras: 'M14.5 5.5 8 12l6.5 6.5', sigue: 'M9.5 5.5 16 12l-6.5 6.5', afuera: 'M10 6H5v13h13v-5M13.5 5H19v5.5M18.6 5.4 11.5 12.5',
};
const icono = k => `<svg class="ico" viewBox="0 0 24 24" aria-hidden="true"><path d="${ICONOS[k]}"/></svg>`;

// "carrito|#b2462e" → la imagen para el mapa
function imagenDe(id) {
  const [k, color] = id.split('|'), lado = 48, ctx = Object.assign(document.createElement('canvas'), { width: lado, height: lado }).getContext('2d');
  ctx.fillStyle = color;
  ctx.strokeStyle = '#fff';
  ctx.lineWidth = 3;
  ctx.beginPath();
  ctx.arc(24, 24, 21, 0, 7);
  ctx.fill();
  ctx.stroke();
  ctx.translate(9, 9);
  ctx.scale(1.25, 1.25);
  Object.assign(ctx, { lineWidth: 2, lineCap: 'round', lineJoin: 'round' });
  ctx.stroke(new Path2D(ICONOS[k]));
  return ctx.getImageData(0, 0, lado, lado);
}

// ----------------------------------------------------------------------------
// Un mapa. Lo que dibuja cada página va en capas "propias": pasan solas al cambiar entre calles y foto, o de claro a
// oscuro. Las que llevan debajo: true quedan debajo de los nombres de las calles.
// ----------------------------------------------------------------------------
const ES = {
  'NavigationControl.ZoomIn': 'Acercar', 'NavigationControl.ZoomOut': 'Alejar', 'Popup.Close': 'Cerrar', 'Map.Title': 'Mapa', 'AttributionControl.ToggleAttribution': 'De dónde sale el mapa',
  'CooperativeGesturesHandler.WindowsHelpText': 'Para acercar el mapa: Ctrl y la rueda del mouse', 'CooperativeGesturesHandler.MacHelpText': 'Para acercar el mapa: ⌘ y la rueda del mouse',
  'CooperativeGesturesHandler.MobileHelpText': 'Mové el mapa con dos dedos',
};
const RADIO_TOQUE = { fine: 4, coarse: 14 };  // píxeles alrededor del mouse o del dedo
const esDedo = matchMedia('(pointer: coarse)');

class Mapa {
  #base;
  #tip;
  #sobre = null;  // sobre qué está el mouse: lo que dice el cartelito
  #fallas = 0;
  #conTip = new Set();  // las capas con cartelito
  #nombres = { sin: [], desde: 0 };  // los nombres de barrios del mapa de fondo (ver nombres)
  eligiendo = null;  // si se está por elegir un lugar: qué hacer con él, en vez de lo de siempre
  lecturas = new Map();  // capa → qué dice de un lugar cualquiera (html, o '' si nada)

  // tocables: capas de la página que se pueden tocar: { capas: [...], alPasar(rasgo|null), alTocar(rasgo) }; lo que
  // devuelve alPasar va en el cartelito
  // piso: el id de la capa que queda encima de todas las del entorno
  // margen: { top } lo que tapan los botones de arriba, para que las ventanitas no queden debajo
  constructor(el, { centro, zoom, base = 'Calles', cooperativo = false, tocables = null, piso = '', margen = {} }) {
    this.#base = base;
    Object.assign(this, { tocables, piso, margen });
    this.map = new ML.Map({
      container: el, style: estiloMapa(base), center: centro, zoom, minZoom: 9, maxZoom: 19.5, cooperativeGestures: cooperativo, locale: ES,
      dragRotate: false, pitchWithRotate: false, touchPitch: false, attributionControl: { compact: true },
    });
    this.map.touchZoomRotate.disableRotation();
    this.map.addControl(new ML.NavigationControl({ showCompass: false }), 'bottom-right');
    this.map.setMissingStyleImageResolver(id => { if (id.includes('|')) this.map.addImage(id, imagenDe(id), { pixelRatio: 2 }); });
    this.map.on('error', e => this.#alFallar(e));
    this.map.on('mousemove', e => this.#alPasar(e));
    this.map.on('mouseout', () => this.#alPasar(null));
    this.map.on('click', e => this.#alTocar(e));
    this.listo = new Promise(r => { this.map.once('style.load', r); });
    // el crédito, plegado en la (i): desplegado tapa el mapa chico
    this.map.once('load', () => el.querySelector('.maplibregl-compact-show')?.classList.remove('maplibregl-compact-show'));
    el.addEventListener('click', e => { if (e.target.closest('.maplibregl-popup-close-button')) this.ventana(null); });
  }

  // Si las teselas no llegan (sin que haya llegado ninguna), el mapa de calles de Esri
  #alFallar({ error, sourceId }) {
    if (sourceId !== 'calles' || this.#base !== 'Calles' || this.map.isSourceLoaded('calles') || ++this.#fallas < 2) return;
    keepError(`Mapa: ${error?.message}`, 'OpenFreeMap');
    this.base('Esri');
  }

  // Cambia el mapa de fondo (sin base: vuelve a armar el mismo, con los colores del modo claro u oscuro).
  // pinturas: { id de una capa propia: sus colores nuevos }
  base(base = this.#base, pinturas = {}) {
    this.#base = base;
    // (si queda igual que antes, el mapa no avisa que cambió: alcanza con que termine de dibujar)
    this.listo = new Promise(r => { for (const aviso of ['styledata', 'idle']) this.map.once(aviso, r); });
    this.map.setStyle(estiloMapa(base), {
      transformStyle: (antes, despues) => {
        const propias = (antes?.layers || []).filter(l => l.metadata?.propia).map(l => ({ ...l, paint: { ...l.paint, ...pinturas[l.id] } })), usa = new Set(propias.map(l => l.source));
        const sources = { ...despues.sources, ...Object.fromEntries(Object.entries(antes?.sources || {}).filter(([k]) => usa.has(k) && k !== 'calles')) };
        const sirve = propias.filter(l => sources[l.source]), corte = despues.layers.findIndex(l => l.type === 'symbol'), i = corte < 0 ? despues.layers.length : corte;
        const debajo = sirve.filter(l => l.metadata.debajo), encima = sirve.filter(l => !l.metadata.debajo);
        const fondo = despues.layers.map(l => (l.id === 'barrio' ? { ...l, ...this.#capaDeNombres(l) } : l));
        return { ...despues, sources, layers: [...fondo.slice(0, i), ...debajo, ...fondo.slice(i), ...encima] };
      },
    });
    this.map.triggerRepaint();
  }

  // Los nombres de los barrios que trae el mapa de fondo: sin estos (los escribe la página) y, los demás, recién desde ese
  // zoom (Infinity: nunca)
  nombres({ sin = [], desde = 0 }) {
    this.#nombres = { sin, desde };
    const l = this.map.getLayer('barrio');
    if (!l) return;
    const { minzoom, maxzoom, filter } = this.#capaDeNombres(l);
    this.map.setLayerZoomRange('barrio', minzoom, maxzoom);
    this.map.setFilter('barrio', filter);
  }
  #capaDeNombres({ filter, maxzoom }) {
    const { sin, desde } = this.#nombres, clases = filter[0] === 'all' ? filter[1] : filter;
    return { minzoom: Math.min(Math.max(11, desde), maxzoom), maxzoom, filter: ['all', clases, ['!', ['in', NOMBRE, ['literal', sin.flatMap(n => [n, ...(COMO_EN_EL_MAPA[n] || [])])]]]] };
  }

  // Suma capas propias, la primera abajo de todo. fuentes: { id: fuente }; de cada capa: debajo (de los nombres de las calles)
  // y tip (cartelito)
  poner(fuentes, capas) {
    const piso = this.map.getLayer(this.piso) && this.piso;  // (las que se ponen junto con esa van encima)
    for (const [id, f] of Object.entries(fuentes)) if (!this.map.getSource(id)) this.map.addSource(id, f);
    for (const { debajo = false, tip = false, ...capa } of capas) {
      if (this.map.getLayer(capa.id)) continue;
      const otra = debajo ? 'nombre-avenida' : piso;
      this.map.addLayer({ ...capa, metadata: { propia: true, debajo } }, otra && this.map.getLayer(otra) ? otra : undefined);
      if (tip) this.#conTip.add(capa.id);
    }
  }

  sacar(ids, fuentes = []) {
    for (const id of ids) {
      this.#conTip.delete(id);
      if (this.map.getLayer(id)) this.map.removeLayer(id);
    }
    for (const id of fuentes) if (this.map.getSource(id)) this.map.removeSource(id);
  }

  // Los datos de una fuente GeoJSON que ya está puesta
  datos(fuente, rasgos) { this.map.getSource(fuente)?.setData(coleccion(rasgos)); }

  // Lo que hay bajo el mouse o el dedo en esas capas: el más cercano, o el de más arriba si es un polígono
  #enElPunto({ point }, capas) {
    const hay = [...capas].filter(id => this.map.getLayer(id));
    if (!hay.length) return null;
    const r = RADIO_TOQUE[esDedo.matches ? 'coarse' : 'fine'];
    const encontrados = this.map.queryRenderedFeatures([[point.x - r, point.y - r], [point.x + r, point.y + r]], { layers: hay });
    const lejos = f => { if (f.geometry.type !== 'Point') return r; const p = this.map.project(f.geometry.coordinates); return Math.hypot(p.x - point.x, p.y - point.y); };
    return encontrados.map(f => [lejos(f), f]).sort((a, b) => a[0] - b[0])[0]?.[1] || null;
  }

  #alPasar(e) {
    if (this.eligiendo) { this.tip(null); return; }
    const t = this.tocables, f = e && t && this.#enElPunto(e, t.capas);
    const texto = t?.alPasar(f || null);
    this.map.getCanvas().style.cursor = f ? 'pointer' : '';
    const otro = f || !e ? f : this.#enElPunto(e, this.#conTip);
    this.tip(otro && (otro.geometry.type === 'Point' ? otro.geometry.coordinates : e.lngLat), otro && (f ? texto : textoDelRasgo(otro)));
  }

  #alTocar(e) {
    if (this.eligiendo) { this.eligiendo(e.lngLat); return; }
    const t = this.tocables, f = t && this.#enElPunto(e, t.capas);
    if (f) { this.tip(null); t.alTocar(f); return; }
    const otro = this.#enElPunto(e, this.#conTip), dice = otro ? textoDelRasgo(otro) : [...this.lecturas.values()].map(leer => leer(e.lngLat)).filter(Boolean).join('<br>');
    if (dice) this.ventana(otro?.geometry.type === 'Point' ? otro.geometry.coordinates : e.lngLat, dice);
  }

  // El cartelito que sigue al mouse
  tip(donde, html) {
    if (!donde || !html) { this.#tip?.remove(); this.#sobre = null; return; }
    this.#tip ||= new ML.Popup({ closeButton: false, closeOnClick: false, className: 'mapa-tip', offset: 9, maxWidth: '260px' });
    if (this.#sobre !== html) this.#tip.setHTML(html);
    this.#sobre = html;
    this.#tip.setLngLat(donde).addTo(this.map);
  }

  // Una ventanita con un botón para cerrarla. html ya escapado.
  ventana(donde, html, alCerrar) {
    this.tip(null);
    this.abierta?.remove();
    if (!donde) return;
    this.abierta = new ML.Popup({ offset: 10, maxWidth: '290px', padding: this.margen }).setLngLat(donde).setHTML(html).addTo(this.map);
    if (alCerrar) this.abierta.once('close', alCerrar);
  }

  ir(donde, zoom) { this.map.easeTo({ center: donde, zoom: zoom ?? this.map.getZoom(), duration: 500 }); }
  encuadrar([o, s, e, n], margen = 40) { this.map.fitBounds([[o, s], [e, n]], { padding: margen, duration: 500, maxZoom: 16 }); }
  borrar() { this.abierta?.remove(); this.map.remove(); }
}

// ----------------------------------------------------------------------------
// GeoJSON
// ----------------------------------------------------------------------------
const coleccion = rasgos => ({ type: 'FeatureCollection', features: rasgos });
const punto = (lo, la, properties = {}, id) => ({ type: 'Feature', id, properties, geometry: { type: 'Point', coordinates: [lo, la] } });
const geojson = (rasgos, extra = {}) => ({ type: 'geojson', data: Array.isArray(rasgos) ? coleccion(rasgos) : rasgos, ...extra });

// Un círculo de tantos metros (un polígono de 64 lados)
function circulo(lo, la, metros, properties = {}) {
  const dLa = metros / 111320, dLo = dLa / Math.cos(la * Math.PI / 180);
  const anillo = Array.from({ length: 65 }, (_, i) => { const a = i / 32 * Math.PI; return [lo + dLo * Math.cos(a), la + dLa * Math.sin(a)]; });
  return { type: 'Feature', properties, geometry: { type: 'Polygon', coordinates: [anillo] } };
}

// [oeste, sur, este, norte] de unas coordenadas con cualquier anidado
function cajaDe(coords, caja = [Infinity, Infinity, -Infinity, -Infinity]) {
  if (typeof coords[0] !== 'number') { for (const c of coords) cajaDe(c, caja); return caja; }
  const [x, y] = coords;
  caja[0] = Math.min(caja[0], x); caja[1] = Math.min(caja[1], y); caja[2] = Math.max(caja[2], x); caja[3] = Math.max(caja[3], y);
  return caja;
}

// Dónde escribir el nombre de una zona: cerca del medio pero bien adentro, lejos de los bordes (de sus partes, en la más
// grande)
function centroDe({ type, coordinates }) {
  const partes = type === 'MultiPolygon' ? coordinates : [coordinates], tamano = p => { const [o, s, e, n] = cajaDe(p[0]); return (e - o) * (n - s); };
  const anillos = partes.reduce((a, b) => (tamano(b) > tamano(a) ? b : a)), [o, s, e, n] = cajaDe(anillos[0]), kx = Math.cos((s + n) / 2 * Math.PI / 180);
  const alBorde = (x, y) => {  // negativo si está afuera
    let adentro = false, d2 = Infinity;
    for (const anillo of anillos) for (let i = 0, j = anillo.length - 1; i < anillo.length; j = i++) {
      const [ax, ay] = anillo[i], [bx, by] = anillo[j];
      if ((ay > y) !== (by > y) && x < (bx - ax) * (y - ay) / (by - ay) + ax) adentro = !adentro;
      const dx = (bx - ax) * kx, dy = by - ay, t = Math.min(Math.max((((x - ax) * kx) * dx + (y - ay) * dy) / (dx * dx + dy * dy || 1), 0), 1);
      d2 = Math.min(d2, ((x - ax) * kx - t * dx) ** 2 + (y - ay - t * dy) ** 2);
    }
    return adentro ? Math.sqrt(d2) : -Math.sqrt(d2);
  };
  let area = 0, mx = 0, my = 0;  // el centro de gravedad
  for (let i = 0, p = anillos[0]; i < p.length - 1; i++) {
    const [ax, ay] = [p[i][0] - o, p[i][1] - s], [bx, by] = [p[i + 1][0] - o, p[i + 1][1] - s], c = ax * by - bx * ay;
    area += c;
    mx += (ax + bx) * c;
    my += (ay + by) * c;
  }
  const medio = area ? [o + mx / area / 3, s + my / area / 3] : [(o + e) / 2, (s + n) / 2];
  const puntaje = (x, y) => alBorde(x, y) - 0.35 * Math.hypot((x - medio[0]) * kx, y - medio[1]);
  let mejor = medio, d = puntaje(...medio), [w, h] = [e - o, n - s];
  for (let paso = 0; paso < 4; paso++) {  // una grilla, y otra más fina alrededor del mejor punto
    const [cx, cy] = mejor;
    for (let i = -5; i <= 5; i++) for (let j = -5; j <= 5; j++) {
      const p = [cx + i * w / 10, cy + j * h / 10], q = puntaje(...p);
      if (q > d) { d = q; mejor = p; }
    }
    w /= 5;
    h /= 5;
  }
  return mejor;
}

const enCaja = (x, y, [o, s, e, n]) => x >= o && x <= e && y >= s && y <= n;

// Lo que dice un rasgo de una capa: "tip" (armado al crearlo) o, los de OpenStreetMap, su nombre y su rubro
const textoDelRasgo = f => f.properties.tip || `<b>${esc(f.properties['name:es'] || f.properties.name || rubroDe(f.properties.subclass) || '')}</b>${f.properties.name ? `<br>${esc(rubroDe(f.properties.subclass) || '')}` : ''}`;

// Los rubros de OpenStreetMap que se muestran, en castellano: [ícono, color, singular]
const RUBROS = {
  supermarket: ['carrito', '#b2462e', 'Supermercado'], greengrocer: ['carrito', '#b2462e', 'Verdulería'], butcher: ['carrito', '#b2462e', 'Carnicería'],
  convenience: ['carrito', '#b2462e', 'Almacén'], bakery: ['pan', '#a35a1f', 'Panadería'], ice_cream: ['taza', '#a35a1f', 'Heladería'],
  cafe: ['taza', '#a35a1f', 'Café'], restaurant: ['cubiertos', '#a35a1f', 'Restaurante'], fast_food: ['cubiertos', '#a35a1f', 'Comida al paso'],
  pharmacy: ['cruz', '#1a7f6b', 'Farmacia'], hospital: ['hospital', '#c2185b', 'Hospital o sanatorio'], clinic: ['hospital', '#c2185b', 'Centro de salud'],
  bus_stop: ['bus', '#2563a8', 'Parada de colectivo'],
};
const rubroDe = sub => RUBROS[sub]?.[2];
