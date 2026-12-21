'use strict';

// El mapa: capas, puntos de los departamentos y lo que hay cerca.

// ----------------------------------------------------------------------------
// Mapa
// ----------------------------------------------------------------------------
// OpenStreetMap exige que cada pedido de mapa diga desde qué sitio sale (si no, muestra "Access blocked")
const OSM_REFERRER = 'strict-origin-when-cross-origin';
const esriLayer = (svc, extra = {}) => L.tileLayer(`https://server.arcgisonline.com/ArcGIS/rest/services/${svc}/MapServer/tile/{z}/{y}/{x}`, Object.assign({ maxZoom: 19, maxNativeZoom: 18, attribution: 'Tiles &copy; Esri' }, extra));
// Mapa de calles: OpenStreetMap; si sus servidores no lo dan (los bloqueos son por equipo), el de Esri
const streetLayer = () => (S.osmBlocked ? esriLayer('World_Street_Map')
  : L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', { maxZoom: 19, attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>', referrerPolicy: OSM_REFERRER }));

function initMap() {
  if (!window.L) { $('#map').innerHTML = '<div class="empty" style="margin:20px">El mapa necesita conexión a internet.</div>'; return; }
  S.map = L.map('map', { preferCanvas: true, zoomControl: true }).setView([-34.598, -58.43], 13);
  const esri = esriLayer;
  const bases = {
    'Calles': streetLayer(),
    'Calles (Esri)': esri('World_Street_Map'),
    'Gris': L.layerGroup([esri('Canvas/World_Light_Gray_Base', { maxNativeZoom: 16 }), esri('Canvas/World_Light_Gray_Reference', { maxNativeZoom: 16 })]),
    'Satélite': esri('World_Imagery'),
  };
  // Si OpenStreetMap rechaza los pedidos ("Access blocked"), se pasa solo al mapa de calles de Esri
  let osmOk = 0, osmBad = 0;
  bases['Calles'].on('tileload', () => { osmOk++; });
  bases['Calles'].on('tileerror', () => {
    if (++osmBad < 4 || osmOk || S.osmBlocked) return;
    S.osmBlocked = true;
    if (S.map.hasLayer(bases['Calles'])) {
      S.map.removeLayer(bases['Calles']);
      bases['Calles (Esri)'].addTo(S.map);
      toast('El mapa de OpenStreetMap no respondió: se muestra el de Esri (podés cambiarlo en Capas)', 6000);
    }
  });
  const ml = S.state.mapLayers || {};
  if (ml.base === 'Gris claro') ml.base = 'Gris';  // se llamaba así antes del modo oscuro
  (bases[ml.base] || bases['Calles']).addTo(S.map);
  S.geoLayers = { barrios: L.layerGroup(), comunas: L.layerGroup() };
  S.map.createPane('env').style.zIndex = 390;  // capas del entorno: debajo de los departamentos
  S.envLayers = Object.fromEntries(Object.keys(ENV_LAYERS).map(k => [k, L.layerGroup()]));
  const overlays = { 'Límites de barrios': S.geoLayers.barrios, 'Límites de comunas': S.geoLayers.comunas };
  for (const [k, label] of Object.entries(ENV_LAYERS)) overlays[label] = S.envLayers[k];
  // Plegado en un botón "Capas" (desplegado tapaba buena parte del mapa)
  L.control.layers(bases, overlays, { collapsed: true, position: 'topright' }).addTo(S.map);
  const tg = S.map.getContainer().querySelector('.leaflet-control-layers-toggle');
  if (tg) { tg.textContent = 'Capas'; tg.title = 'Mapa base y capas (transporte, escuelas, inundación, ruido, delitos, límites)'; tg.setAttribute('aria-label', tg.title); }
  S.noiseLegend = L.control({ position: 'bottomright' });
  S.noiseLegend.onAdd = () => L.DomUtil.create('div', 'noise-legend');
  S.map.on('baselayerchange', e => { (S.state.mapLayers ||= {}).base = e.name; saveState(); updateMapDim(); });
  const kindOf = layer => Object.keys(S.geoLayers).find(k => S.geoLayers[k] === layer) || Object.keys(S.envLayers).find(k => S.envLayers[k] === layer);
  S.map.on('overlayadd overlayremove', e => {
    const kind = kindOf(e.layer);
    if (!kind) return;
    const on = e.type === 'overlayadd';
    (S.state.mapLayers ||= {})[kind] = on;
    saveState();
    if (kind in S.geoLayers) { if (on) loadGeo(kind); return; }
    if (on && kind.startsWith('ruido_')) {  // de día o de noche, no las dos encimadas
      const other = kind === 'ruido_diurno' ? 'ruido_nocturno' : 'ruido_diurno';
      if (S.map.hasLayer(S.envLayers[other])) S.map.removeLayer(S.envLayers[other]);
    }
    if (on) loadEnv(kind);
    updateNoiseLegend();
  });
  for (const kind of ['barrios', 'comunas']) if (ml[kind]) S.geoLayers[kind].addTo(S.map);
  for (const kind of Object.keys(ENV_LAYERS)) if (ml[kind]) S.envLayers[kind].addTo(S.map);
  S.nearLayer = L.layerGroup().addTo(S.map);
  S.points = createPointsLayer().addTo(S.map);
  S.points.onHover = id => {
    if (S.hoverId) $(`.card[data-id="${CSS.escape(S.hoverId)}"]`)?.classList.remove('hover');
    S.hoverId = id;
    if (id) $(`.card[data-id="${CSS.escape(id)}"]`)?.classList.add('hover');
    updateHot();
  };
  S.points.onClick = id => { selectItem(id, true); openPointPopup(S.byId.get(id), true); };
  S.map.getContainer().addEventListener('click', e => {
    const o = e.target.closest('.pop [data-open]');
    if (o) openDetail(o.dataset.open);
  });
  S.map.createPane('hot').style.zIndex = 450;  // el que se está mirando, arriba de todos
  S.hot = L.circleMarker([0, 0], { pane: 'hot', renderer: L.svg({ pane: 'hot' }), interactive: false });
  restyleMap();
  S.map.on('popupclose', () => { if (!$('#drawer').classList.contains('open')) clearSelection(); });
  S.map.on('moveend', debounce(() => { if (S.state.inBounds) refresh(); }, 250));
  renderNear(false);
}

async function loadGeo(kind) {
  const grp = S.geoLayers[kind];
  if (grp._loaded || grp._loading) return;
  grp._loading = true;
  try {
    const gj = await J().geo(kind);
    if (!gj) throw new Error('todavía no se descargaron (se bajan en la próxima búsqueda)');
    const isB = kind === 'barrios';
    // con los barrios van los partidos del Gran Buenos Aires (si no se pudieron bajar, quedan solo los barrios)
    if (isB && S.meta.partidos?.length) {
      const p = await J().geo('partidos').catch(() => null);
      if (p) gj.features.push(...p.features);
    }
    L.geoJSON(gj, {
      interactive: false,
      style: isB ? { color: '#7656c8', weight: 1.6, dashArray: '5 4', fill: true, fillOpacity: 0.03 }
                 : { color: pal().base, weight: 2.6, opacity: 0.7, fill: false },
      onEachFeature: (f, layer) => {
        const p = f.properties || {};
        const label = isB ? p.nombre : `Comuna ${p.comuna}`;
        if (label) layer.bindTooltip(esc(label), { permanent: true, direction: 'center', className: isB ? 'glabel' : 'glabel com' });
      },
    }).addTo(grp);
    grp._loaded = true;
  } catch (e) {
    toast(`No se pudieron cargar los límites: ${e.message}`, 5000);
  } finally {
    grp._loading = false;
  }
}

// Capas del entorno en el mapa (se bajan del servidor la primera vez que se prenden)
const ENV_LAYERS = {
  transporte: 'Subte, tren y Metrobús', escuelas: 'Escuelas',
  riesgo: 'Zonas de riesgo hídrico', anegamiento: 'Sitios de anegamiento (2019)', arroyos: 'Arroyos entubados',
  ruido_diurno: 'Ruido de día', ruido_nocturno: 'Ruido de noche', boliches: 'Boliches', delitos: 'Robos y hurtos',
};
// Colores de las líneas de subte y del premetro (los de los planos y carteles); tren y Metrobús, uno por modo
const LINE_COLORS = { A: '#00aeda', B: '#ee4035', C: '#0067b2', D: '#008067', E: '#6c2180', H: '#ffde00', p: '#fbac23', t: '#5b5b5b', m: '#2e8b57' };
const lineKey = e => (e[0] === 's' ? e[1] : e[0]);
const lineColor = e => LINE_COLORS[lineKey(e)] || '#5b5b5b';
// El punto de color de una línea (con borde, para que el amarillo de la H se vea sobre fondo claro)
const lineDot = e => `<i class="ln" style="background:${lineColor(e)}"></i>`;
const envData = () => (S.envData ||= J().capas().catch(e => { S.envData = null; throw e; }));
const lonlat = c => c.map(r => (typeof r[0] === 'number' ? [r[1], r[0]] : lonlat(r)));

async function loadEnv(kind) {
  const grp = S.envLayers[kind];
  if (grp._loaded || grp._loading) return;
  grp._loading = true;
  try {
    const d = await envData();
    const pane = 'env';
    if (kind.startsWith('ruido_') || kind === 'delitos') {
      const g = d.grilla;
      const ok = kind === 'delitos' ? d.delitos?.png : d.ruido?.[kind];
      const img = ok && g ? await J().capaImagen(kind) : null;
      if (!img) throw new Error('todavía no se descargó (se baja en la próxima búsqueda)');
      L.imageOverlay(img, [[g.lat0, g.lon0], [g.lat1, g.lon1]],
        { opacity: kind === 'delitos' ? 0.6 : 0.7, pane, interactive: false }).addTo(grp);
    } else if (kind === 'transporte') {
      // borde blanco; el de la H (amarilla) más oscuro, para que se vea sobre el mapa claro
      (S.ent.estaciones || []).forEach(e => L.circleMarker([e[3], e[4]], { pane, radius: e[0] === 'm' ? 4 : 6, color: lineKey(e) === 'H' ? '#8a7400' : '#fff', weight: 1.5, fillColor: lineColor(e), fillOpacity: 0.95 })
        .bindTooltip(`<b>${esc(lineName(e))}</b><br>${esc(e[2])}`).addTo(grp));
    } else if (kind === 'escuelas') {
      (S.ent.escuelas || []).forEach(e => L.circleMarker([e[3], e[4]], { pane, radius: 4, color: '#fff', weight: 1, fillColor: e[2] === 'E' ? '#1d5f9e' : '#8a5a00', fillOpacity: 0.9 })
        .bindTooltip(`<b>${esc(e[0])}</b><br>${[...e[1]].map(k => NIVEL[k]).join(', ')} · ${e[2] === 'E' ? 'pública' : 'privada'}`).addTo(grp));
    } else if (kind === 'riesgo') {
      d.riesgo.forEach(p => L.polygon(lonlat(p), { pane, color: '#1d5f9e', weight: 1, fillColor: '#2f86d6', fillOpacity: 0.28 })
        .bindTooltip('Área de prevención de riesgo hídrico (Código Urbanístico)', { sticky: true }).addTo(grp));
    } else if (kind === 'anegamiento') {
      d.anegamiento.forEach(z => L.polygon(lonlat(z.p), { pane, color: '#0b3d6b', weight: 1, dashArray: '3 3', fillColor: z.c === 'c' ? '#0b4f8a' : '#7fb3e0', fillOpacity: 0.35 })
        .bindTooltip(`Sitio de anegamiento por lluvias (2019): ${z.c === 'c' ? 'sector crítico' : 'a monitorear'}`, { sticky: true }).addTo(grp));
    } else if (kind === 'arroyos') {
      d.arroyos.forEach(a => L.polyline(lonlat(a.l), { pane, color: '#1d5f9e', weight: 3, opacity: 0.8, dashArray: '8 6' })
        .bindTooltip(`${esc(a.n)} (entubado)`, { sticky: true }).addTo(grp));
    } else if (kind === 'boliches') {
      d.boliches.forEach(b => L.circleMarker([b.la, b.lo], { pane, radius: 6, color: '#fff', weight: 1.5, fillColor: '#c2185b', fillOpacity: 0.95 })
        .bindTooltip(`<b>${esc(b.n)}</b><br>${esc(b.d)}${b.cap ? `<br>Capacidad: ${fmt(b.cap)} personas` : ''}`).addTo(grp));
    }
    if (!grp.getLayers().length) throw new Error('todavía no se descargó');
    grp._loaded = true;
  } catch (e) {
    toast(`No se pudo mostrar “${ENV_LAYERS[kind]}”: ${e.message}`, 5000);
    if (S.map.hasLayer(grp)) S.map.removeLayer(grp);
  } finally {
    grp._loading = false;
    updateNoiseLegend();
  }
}

// Referencias de colores del mapa de ruido (las mismas del mapa oficial) o del de robos y hurtos
async function updateNoiseLegend() {
  const kind = ['ruido_diurno', 'ruido_nocturno', 'delitos'].find(k => S.map.hasLayer(S.envLayers[k]) && S.envLayers[k]._loaded);
  if (!kind) { S.noiseLegend.remove(); return; }
  if (kind === 'delitos') {
    const d = (await envData()).delitos || {}, cl = d.clases || [];
    S.noiseLegend.addTo(S.map);
    S.noiseLegend.getContainer().innerHTML = `<b>Robos y hurtos${d.anio ? ` (${d.anio})` : ''}</b>`
      + cl.map(([p, c], i) => `<span><i style="background:rgb(${c.join(',')})"></i>${!i ? `El ${cl[1][0]} % con menos` : i < cl.length - 1 ? `Del ${p} al ${cl[i + 1][0]} %` : `El ${100 - p} % con más`}</span>`).join('')
      + '<span class="dim">de la Ciudad (300 m a la redonda)</span>';
    return;
  }
  const cols = (await envData()).ruido_colores?.[kind] || {};
  S.noiseLegend.addTo(S.map);
  S.noiseLegend.getContainer().innerHTML = `<b>Ruido ${kind === 'ruido_diurno' ? 'de día' : 'de noche'}</b>`
    + Object.entries(cols).map(([lv, c]) => `<span><i style="background:rgb(${c.join(',')})"></i>${noiseBand(Number(lv))}</span>`).join('');
}

function renderNear(fit = true) {
  if (!S.map || !S.nearLayer) return;
  S.nearLayer.clearLayers();
  const n = S.state.near;
  if (!n) return;
  const c = L.circle([n.lat, n.lng], { radius: n.r, color: '#7656c8', weight: 2, fillColor: '#7656c8', fillOpacity: 0.07, interactive: false }).addTo(S.nearLayer);
  L.circleMarker([n.lat, n.lng], { radius: 6, color: '#fff', weight: 2, fillColor: '#b2462e', fillOpacity: 1 })
    .bindTooltip(esc(n.label), { direction: 'top' }).addTo(S.nearLayer);
  if (fit) S.map.fitBounds(c.getBounds(), { padding: [30, 30] });
}

// Rectángulo de la Ciudad, Vicente López y San Isidro: un punto afuera es un error del portal (el servidor ya los
// saca; esto es por las dudas)
const hasSpot = x => x.la != null && x.lo != null && x.la > -34.71 && x.la < -34.43 && x.lo > -58.61 && x.lo < -58.33;

// Colores de los puntos: salen de las variables de la hoja de estilos (cambian con el modo claro/oscuro)
function pal() {
  if (S.pal) return S.pal;
  const cs = getComputedStyle(document.documentElement), v = n => cs.getPropertyValue(n).trim();
  return (S.pal = { base: v('--ink'), seen: v('--seen'), nw: v('--taxi'), drop: v('--tipa'), fav: v('--jaca'), hot: v('--hot'), ring: isDark() ? '#0c110f' : '#fff' });
}

// "Nuevo": apareció en los últimos 3 días y todavía no lo abriste (si ya lo viste, no es una novedad para vos)
const isNewFor = x => x.nw && daysSince(x.fs) <= 3 && !isSeen(x);

function markerStyle(x, hot) {
  const mk = markFor(x);
  const radius = mk.fav ? 7 : 5.5;
  const P = pal();
  if (hot) return { radius, color: P.ring, weight: 2.5, fillColor: P.hot, fillOpacity: 1 };
  let fill = isSeen(x) ? P.seen : P.base, rank = isSeen(x) ? 1 : 0;
  if (isNewFor(x)) { fill = P.nw; rank = 2; }
  if (x.dr) { fill = P.drop; rank = 3; }
  if (mk.fav) { fill = P.fav; rank = 4; }
  return { radius, color: P.ring, weight: 1.5, fillColor: fill, fillOpacity: mk.discard ? 0.35 : 0.92, rank };
}

// ----------------------------------------------------------------------------
// Puntos del mapa: una sola capa dibujada en un canvas propio. Con 30.000 avisos, un marcador de Leaflet por
// aviso trababa la página casi medio segundo en cada cambio de filtro, zoom o movimiento; así tarda unos milisegundos.
// El que se está mirando (pasando el mouse o abierto) va aparte, encima de todos (S.hot).
// ----------------------------------------------------------------------------
function createPointsLayer() {
  const PAD = 0.25;  // se dibuja un poco más de lo que se ve: al arrastrar el mapa no aparece el borde vacío
  const CELL = 16;   // grilla para encontrar el punto bajo el mouse sin recorrer todos
  return new (L.Layer.extend({
    initialize() { this.items = []; this.proj = null; this.zoom = null; this.grid = new Map(); this.drawn = []; this.over = null; this.frame = 0; this.styles = new Map(); },
    onAdd(map) {
      this.canvas = L.DomUtil.create('canvas', 'pts leaflet-zoom-hide');
      map.getPane('overlayPane').appendChild(this.canvas);
      map.on('moveend resize', this.redraw, this);
      map.on('zoomstart', this.leave, this);
      map.on('mousemove', this.onMove, this);
      map.on('click', this.onTap, this);
      map.on('mouseout', this.leave, this);
      this.tip = L.tooltip({ direction: 'top', offset: [0, -7] });
      this.redraw();
    },
    onRemove(map) {
      this.canvas.remove();
      map.off('moveend resize', this.redraw, this).off('zoomstart', this.leave, this).off('mousemove', this.onMove, this)
        .off('click', this.onTap, this).off('mouseout', this.leave, this);
    },
    setItems(items) {
      this.items = items; this.proj = null;
      // varios departamentos en el mismo punto (un edificio con muchas unidades): se dibujan con un aro y al
      // tocarlos se listan todos (si no, solo se podía abrir el de arriba)
      this.stacks = new Map();
      for (const x of items) { const k = spotKey(x), s = this.stacks.get(k); if (s) s.push(x); else this.stacks.set(k, [x]); }
      this.redraw();
    },
    stackOf(x) { return this.stacks?.get(spotKey(x)) || [x]; },
    restyle() { this.styles.clear(); this.redraw(); },  // cambiaron marcas, vistos o el modo claro/oscuro
    redraw() {  // una vez por cuadro aunque se pida muchas veces seguidas
      if (!this._map || this.frame) return;
      this.frame = requestAnimationFrame(() => { this.frame = 0; this.draw(); });
    },
    draw() {
      const map = this._map, size = map.getSize(), z = map.getZoom();
      if (!size.x || !size.y) return;
      if (!this.proj || this.zoom !== z) {  // posición en píxeles a este zoom: se calcula una vez por zoom
        this.zoom = z;
        this.proj = new Float64Array(this.items.length * 2);
        this.items.forEach((x, i) => { const p = map.project([x.la, x.lo], z); this.proj[2 * i] = p.x; this.proj[2 * i + 1] = p.y; });
      }
      const w = Math.round(size.x * (1 + 2 * PAD)), h = Math.round(size.y * (1 + 2 * PAD));
      const corner = map.containerPointToLayerPoint([-size.x * PAD, -size.y * PAD]).round();
      L.DomUtil.setPosition(this.canvas, corner);
      const dpr = window.devicePixelRatio || 1, c = this.canvas;
      if (c.width !== w * dpr || c.height !== h * dpr) { c.width = w * dpr; c.height = h * dpr; c.style.width = w + 'px'; c.style.height = h + 'px'; }
      const ctx = c.getContext('2d');
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, w, h);
      const org = map.getPixelOrigin(), ox = corner.x + org.x, oy = corner.y + org.y;
      const shiftX = size.x * PAD, shiftY = size.y * PAD;  // del canvas a la pantalla
      const batches = new Map(), rings = new Map();
      this.grid = new Map();
      this.drawn = [];
      for (let i = 0; i < this.items.length; i++) {
        const px = this.proj[2 * i] - ox, py = this.proj[2 * i + 1] - oy;
        if (px < -8 || py < -8 || px > w + 8 || py > h + 8) continue;
        const x = this.items[i];
        let st = this.styles.get(x);
        if (!st) { st = markerStyle(x, false); st.key = `${st.rank}|${st.fillColor}|${st.fillOpacity}|${st.radius}`; this.styles.set(x, st); }
        const key = st.key;
        let b = batches.get(key);
        if (!b) batches.set(key, b = { st, pts: [] });
        b.pts.push(px, py);
        if (this.stacks.get(spotKey(x)).length > 1) rings.set(spotKey(x), [px, py]);
        const sx = px - shiftX, sy = py - shiftY, k = Math.floor(sx / CELL) * 100003 + Math.floor(sy / CELL);
        const cell = this.grid.get(k);
        if (cell) cell.push(this.drawn.length); else this.grid.set(k, [this.drawn.length]);
        this.drawn.push(x, sx, sy, st.radius);
      }
      // de abajo hacia arriba: comunes, vistos, nuevos, bajaron de precio, favoritos. Cada punto con su borde.
      for (const { st, pts } of [...batches.values()].sort((a, b) => a.st.rank - b.st.rank)) {
        ctx.globalAlpha = st.fillOpacity === 1 ? 1 : Math.min(1, st.fillOpacity + 0.05);
        ctx.fillStyle = st.color;
        ctx.beginPath();
        for (let j = 0; j < pts.length; j += 2) { ctx.moveTo(pts[j] + st.radius + 1.5, pts[j + 1]); ctx.arc(pts[j], pts[j + 1], st.radius + 1.5, 0, 6.2832); }
        ctx.fill();
        ctx.globalAlpha = st.fillOpacity;
        ctx.fillStyle = st.fillColor;
        ctx.beginPath();
        for (let j = 0; j < pts.length; j += 2) { ctx.moveTo(pts[j] + st.radius, pts[j + 1]); ctx.arc(pts[j], pts[j + 1], st.radius, 0, 6.2832); }
        ctx.fill();
      }
      ctx.globalAlpha = 0.75;
      ctx.strokeStyle = pal().base;
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      for (const [px, py] of rings.values()) { ctx.moveTo(px + 9.5, py); ctx.arc(px, py, 9.5, 0, 6.2832); }
      ctx.stroke();
      ctx.globalAlpha = 1;
    },
    find(cp) {  // el punto más cercano bajo el mouse (el de más arriba si se encimaban)
      let best = null, bd = 1e9;
      const cx = Math.floor(cp.x / CELL), cy = Math.floor(cp.y / CELL);
      for (let dx = -1; dx <= 1; dx++) {
        for (let dy = -1; dy <= 1; dy++) {
          for (const j of this.grid.get((cx + dx) * 100003 + cy + dy) || []) {
            const d = (this.drawn[j + 1] - cp.x) ** 2 + (this.drawn[j + 2] - cp.y) ** 2, r = this.drawn[j + 3] + 3;
            if (d <= r * r && d <= bd) { bd = d; best = this.drawn[j]; }
          }
        }
      }
      return best;
    },
    onMove(e) {
      const x = this.find(e.containerPoint);
      if (x === this.over) return;
      this.over = x;
      this._map.getContainer().classList.toggle('on-point', !!x);
      if (x) this._map.openTooltip(this.tip.setLatLng([x.la, x.lo]).setContent(stackTip(this.stackOf(x))));
      else this._map.closeTooltip(this.tip);
      this.onHover?.(x ? x.id : null);
    },
    leave() {
      if (!this.over) return;
      this.over = null;
      this._map.getContainer().classList.remove('on-point');
      this._map.closeTooltip(this.tip);
      this.onHover?.(null);
    },
    onTap(e) { const x = this.find(e.containerPoint); if (x) this.onClick?.(x.id); },
  }))();
}

// El punto resaltado en rojo: el que tiene el mouse encima (en el mapa o en la lista) o, si no, el abierto
function updateHot() {
  if (!S.hot) return;
  const x = S.byId.get(S.hoverId || S.selected);
  if (!x || !hasSpot(x) || !S.filtered.includes(x)) { S.hot.remove(); return; }
  S.hot.setLatLng([x.la, x.lo]).setStyle(markerStyle(x, true)).setRadius(markerStyle(x, true).radius + 1);
  if (!S.map.hasLayer(S.hot)) S.hot.addTo(S.map);
}

const tipText = x => [priceHTML(x), x.am ? (x.am === 1 ? 'monoambiente' : x.am + ' amb.') : '', x.sc ? fmt(x.sc) + ' m²' : ''].filter(Boolean).join(', ');
const spotKey = x => `${x.la},${x.lo}`;
const byPrice = (a, b) => (a.p ?? Infinity) - (b.p ?? Infinity);

// Lo que dice el punto al pasar el mouse: el departamento o, si hay varios en el mismo lugar, cuántos y desde cuánto
function stackTip(st) {
  if (st.length === 1) return tipText(st[0]);
  const ps = st.map(x => x.p).filter(Boolean);
  const range = ps.length ? `: USD ${fmt(Math.min(...ps))}${Math.max(...ps) > Math.min(...ps) ? ` a ${fmt(Math.max(...ps))}` : ''}` : '';
  return `${st.length} departamentos en el mismo lugar${range}`;
}

function renderMarkers() {
  if (!S.points) return;
  S.points.setItems(S.filtered.filter(hasSpot));
  updateHot();
}

function resetMarkers() {  // datos nuevos: los estilos guardados eran de los avisos anteriores
  S.points?.styles.clear();
  S.points?.setItems([]);
}

// Un aviso cambió de marca (favorito, visto, descartado): se vuelven a dibujar los puntos
function redrawPoints() {
  S.points?.restyle();
  updateHot();
}

// stack: tocado en el mapa (si hay varios en ese punto, se listan todos)
function openPointPopup(x, stack = false) {
  if (!x || !S.map || !hasSpot(x)) return;
  const st = stack ? S.points.stackOf(x) : [x];
  L.popup({ maxWidth: 280, offset: [0, -4] }).setLatLng([x.la, x.lo])
    .setContent(st.length > 1 ? stackPopupHTML(st) : popupHTML(x)).openOn(S.map);
}

function stackPopupHTML(st) {
  const x = st[0];
  const rows = [...st].sort(byPrice).map(y => {
    const mk = markFor(y);
    return `<button class="pop-row${isSeen(y) ? ' seen' : ''}" data-open="${esc(y.id)}"><span class="price">${mk.fav ? '♥ ' : ''}${priceHTML(y)}</span>
      <span class="dim">${esc([y.am ? (y.am === 1 ? 'monoambiente' : y.am + ' amb.') : '', y.sc ? fmt(y.sc) + ' m²' : '', y.a !== x.a ? tidy(y.a) : ''].filter(Boolean).join(' · '))}</span></button>`;
  }).join('');
  return `<div class="pop"><div><b>${st.length} departamentos en el mismo lugar</b></div>
    <div>${esc(placeName(x))}${x.a ? ', ' + esc(tidy(x.a)) : ''}${st.some(y => y.ca) ? ' <span class="dim">(ubicación aproximada)</span>' : ''}</div>
    <div class="pop-list">${rows}</div></div>`;
}

function popupHTML(x) {
  return `<div class="pop">${x.ph?.[0] ? `<img src="${esc(safeImg(x.ph[0]))}" alt="" referrerpolicy="no-referrer">` : ''}
    <div class="price">${priceHTML(x)}</div>
    <div>${esc(placeName(x))}${x.a ? ', ' + esc(tidy(x.a)) : ''}${x.ca ? ' <span class="dim">(ubicación aproximada)</span>' : ''}</div>
    <div class="specs">${specsHTML(x)}</div>
    <button class="ghost small" data-open="${esc(x.id)}">Ver detalle</button></div>`;
}

function selectItem(id, fromMap) {
  const prev = S.selected;
  S.selected = id;
  if (prev) $(`.card[data-id="${CSS.escape(prev)}"]`)?.classList.remove('sel');
  const x = S.byId.get(id);
  updateHot();
  if (!x) return;
  const el = $(`.card[data-id="${CSS.escape(id)}"]`);
  if (el) { el.classList.add('sel'); if (fromMap) el.scrollIntoView({ block: 'nearest', behavior: 'smooth' }); }
}
