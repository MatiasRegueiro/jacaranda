'use strict';

// El mapa grande del buscador: los puntos de los departamentos, el que se está mirando, las ventanitas, el círculo de
// «Cerca de» y el contorno de los barrios elegidos. El mapa en sí está en mapa.js y las capas del entorno, en capas.js.

// ----------------------------------------------------------------------------
// Puntos: uno por lugar. Varios departamentos en el mismo punto (un edificio con muchas unidades) van con un aro y, al
// tocarlos, se listan todos.
// ----------------------------------------------------------------------------
// Rectángulo de la Ciudad, Vicente López y San Isidro: un punto afuera es un error del portal (la búsqueda ya los
// saca; esto es por las dudas)
const hasSpot = x => x.la != null && x.lo != null && x.la > -34.71 && x.la < -34.43 && x.lo > -58.61 && x.lo < -58.33;

// Colores de los puntos: salen de las variables de la hoja de estilos (cambian con el modo claro/oscuro)
function pal() {
  if (S.pal) return S.pal;
  const cs = getComputedStyle(document.documentElement), v = n => cs.getPropertyValue(n).trim();
  return (S.pal = { base: v('--ink'), seen: v('--seen'), nw: v('--taxi'), drop: v('--tipa'), fav: v('--jaca'), encanta: v('--jaca'), oro: v('--oro'), hot: v('--hot'), ring: isDark() ? '#0c110f' : '#fff' });
}

// "Nuevo": apareció en los últimos 3 días y todavía no lo abriste (si ya lo viste, no es una novedad para vos)
const isNewFor = x => x.nw && daysSince(x.fs) <= 3 && !isSeen(x);

// Qué color le toca, de menos a más importante: común, visto, nuevo, bajó de precio, favorito y me encanta (con el borde dorado)
const RANGO_PUNTO = ['base', 'seen', 'nw', 'drop', 'fav', 'encanta'], FAVORITO = 4, ENCANTA = 5;
const rangoDe = (x, mk = markFor(x)) => (mk.encanta ? ENCANTA : mk.fav ? FAVORITO : x.dr ? 3 : isNewFor(x) ? 2 : isSeen(x) ? 1 : 0);
const spotKey = x => (x._k ??= Math.round(x.la * 1e6) * 1e8 + Math.round(x.lo * 1e6));  // el lugar, en un número
const byPrice = (a, b) => (a.p ?? Infinity) - (b.p ?? Infinity);

function pinturaDePuntos() {
  const P = pal(), encanta = ['==', ['get', 'r'], ENCANTA], guardado = ['>=', ['get', 'r'], FAVORITO];
  return {
    'circle-color': ['match', ['get', 'r'], ...RANGO_PUNTO.flatMap((k, i) => [i, P[k]]), P.base], 'circle-stroke-color': ['case', encanta, P.oro, P.ring], 'circle-stroke-width': ['case', encanta, 3, 1.5],
    'circle-radius': segunZoom(10, ['case', guardado, 5, 3.5], 13, ['case', guardado, 7.5, 6], 17, ['case', guardado, 9.5, 8]),
    'circle-opacity': ['case', ['get', 'descartado'], 0.35, 0.95], 'circle-stroke-opacity': ['case', ['get', 'descartado'], 0.35, 1],
  };
}

// Miles de puntos, de lejos, son una mancha: van en la fuente «juntos», que los agrupa en círculos con cuántos hay y los suelta
// al acercar el mapa. Si son pocos, y los favoritos siempre, van en «deptos», cada uno con su punto.
const AGRUPAR_DESDE = 500;  // lugares
const JUNTAR = { cluster: true, clusterRadius: 52, clusterMaxZoom: 14, clusterMinPoints: 3,
  clusterProperties: { cuantos: ['+', ['get', 'n']], desde: ['min', ['get', 'p']] } };
const SUELTO = ['!', ['has', 'point_count']];

const puntosDe = fuente => [
  { id: `${fuente}-aro`, source: fuente, type: 'circle', filter: ['all', SUELTO, ['>', ['get', 'n'], 1]], paint: { 'circle-radius': segunZoom(10, 5.5, 13, 9.5, 17, 12), 'circle-color': 'transparent', 'circle-stroke-color': pal().base, 'circle-stroke-width': 1.5, 'circle-stroke-opacity': 0.75 } },
  { id: fuente, source: fuente, type: 'circle', filter: SUELTO, layout: { 'circle-sort-key': ['get', 'r'] }, paint: pinturaDePuntos() },
];
const preciosDe = fuente => ({ id: `${fuente}-precio`, source: fuente, type: 'symbol', minzoom: 14.5, filter: SUELTO,
  layout: { 'text-field': ['get', 'precio'], 'text-font': LETRA_FUERTE, 'text-size': 12, 'text-offset': [0, -0.9], 'text-anchor': 'bottom', 'symbol-sort-key': ['-', 0, ['get', 'r']] },
  paint: { 'text-color': pal().base, 'text-halo-color': pal().ring, 'text-halo-width': 1.8 } });

const numerosDeGrupos = () => (
  { id: 'grupos-n', source: 'juntos', type: 'symbol', filter: ['has', 'point_count'],
    layout: { 'text-field': ['number-format', ['get', 'cuantos'], { locale: 'es-AR' }], 'text-font': LETRA_FUERTE, 'text-size': 12, 'text-allow-overlap': true, 'text-ignore-placement': true }, paint: { 'text-color': pal().ring } });

// El contorno y el nombre de los barrios elegidos, y el círculo de «Cerca de»
const CAPAS_DE_LINEAS = () => [
  ...lineaConBorde('contorno', 'contorno', 2.5), ...lineaConBorde('cerca-de', 'cerca-de', 2, { filter: ['==', ['geometry-type'], 'Polygon'] }),
  { id: 'contorno-n', source: 'contorno-n', type: 'symbol', maxzoom: 15.5, layout: { 'text-field': ['get', 'nombre'], 'text-font': LETRA_FUERTE, 'text-size': segunZoom(10, 10.5, 12, 12, 15, 15), 'text-max-width': 5, 'text-line-height': 1.05, 'text-padding': 1,
    'text-variable-anchor': ['center', 'bottom', 'top', 'left', 'right'], 'text-radial-offset': 0.5, 'text-allow-overlap': ['step', ['zoom'], false, 11.5, true] },  // (de cerca, todos; de lejos, los que entran)
    paint: { 'text-color': colorDeLimites().linea, 'text-halo-color': colorDeLimites().borde, 'text-halo-width': 1.8 } },
];

const CAPAS_DE_PUNTOS = () => [
  { id: 'grupos', source: 'juntos', type: 'circle', filter: ['has', 'point_count'],
    paint: { 'circle-radius': ['step', ['get', 'cuantos'], 14, 100, 18, 1000, 23, 5000, 29], 'circle-color': pal().base, 'circle-opacity': 0.88, 'circle-stroke-color': pal().ring, 'circle-stroke-width': 2 } },
  ...puntosDe('juntos'), ...puntosDe('deptos'), numerosDeGrupos(),  // (los números, encima de los favoritos)
  { id: 'mirado', source: 'mirado', type: 'circle', paint: { 'circle-radius': 9, 'circle-color': pal().hot, 'circle-stroke-color': pal().ring, 'circle-stroke-width': 2.5 } },
  preciosDe('juntos'), preciosDe('deptos'),
];

// "95 mil", "USD 1,2 M": el precio corto, al lado del punto
const precioCorto = p => (p >= 1e6 ? `${dec((p / 1e6).toFixed(1).replace('.0', ''))} M` : `${Math.round(p / 1000)} mil`);

// Lo que va en cada una de las dos fuentes
const SIN_PRECIO = 1e12;
const esFavorito = r => r.properties.r >= FAVORITO;
function puntosDelMapa() {
  const todos = rasgosDeDeptos(), agrupar = todos.length > AGRUPAR_DESDE;
  $('#refGrupos').hidden = !agrupar;
  return agrupar ? { juntos: todos.filter(r => !esFavorito(r)), deptos: todos.filter(esFavorito) } : { juntos: [], deptos: todos };
}

function rasgosDeDeptos() {
  const lugares = new Map();
  for (const x of S.filtered) if (hasSpot(x)) { const k = spotKey(x), l = lugares.get(k); if (l) l.push(x); else lugares.set(k, [x]); }
  S.lugares = [...lugares.values()];
  const marcados = conMarcas(), marcasDe = x => (marcados.has(x) ? markFor(x) : SIN_MARCAS);
  return S.lugares.map((xs, i) => {
    const barato = xs.length > 1 ? xs.reduce((a, b) => (byPrice(a, b) <= 0 ? a : b)) : xs[0];
    return punto(xs[0].lo, xs[0].la, { i, id: xs[0].id, n: xs.length, r: Math.max(...xs.map(x => rangoDe(x, marcasDe(x)))), descartado: xs.every(x => marcasDe(x).discard), p: barato.p || SIN_PRECIO, precio: barato.p ? `${xs.length > 1 ? 'desde ' : ''}${precioCorto(barato.p)}` : '' });
  });
}

// Los departamentos de un punto del mapa. (El mapa se actualiza un momento después que la lista: si en el medio cambiaron los
// filtros, en ese lugar puede haber otros)
function lugarDe(f) {
  dibujarPuntos();
  const xs = S.lugares[f.properties.i], id = f.properties.id;
  return xs?.[0].id === id ? xs : S.lugares.find(l => l.some(x => x.id === id)) || null;
}

// Se tocó un punto: la lista baja hasta su tarjeta; si ahí hay varios, primero se elige cuál en el cartelito
function tocarPunto(f) {
  if (f.properties.cluster) { abrirGrupo(f); return; }
  const xs = lugarDe(f);
  if (!xs) return;
  openPointPopup(xs[0], true);  // (primero: al cerrarse el cartelito de antes, deja de estar elegido el suyo)
  selectItem(xs[0].id, xs.length === 1);
}

// Se tocó un círculo con varios: el mapa se acerca hasta que se separan
async function abrirGrupo(f) {
  const { map } = S.mapa, zoom = await map.getSource('juntos').getClusterExpansionZoom(f.properties.cluster_id).catch(() => map.getZoom() + 2);  // (si justo cambió la lista, ese grupo ya no está)
  S.mapa.ir(f.geometry.coordinates, Math.max(zoom + 0.2, map.getZoom() + 1.5));  // (que cada toque se note)
}
const grupoTxt = ({ cuantos, desde }) => `${fmt(cuantos)} departamentos${desde < SIN_PRECIO ? `, desde USD ${fmt(desde)}` : ''}<br>Tocá para acercar`;

// ----------------------------------------------------------------------------
// El mapa: se crea la primera vez que se ve (en el celular, recién al pasar a la vista de mapa)
// ----------------------------------------------------------------------------
const mapVisible = () => { const el = $('#map'); return el.offsetWidth > 0 && el.offsetHeight > 0; };
const mapaArmado = () => !!S.mapa?.map.getSource('contorno');  // (mientras se prepara no se le puede agregar nada: al terminar, abrirMapa dibuja lo que haya)
const mapShown = () => !!S.mapa && S.state.view !== 'list' && mapVisible();

function abrirMapa() {
  if (abrirMapa.pedido || !mapVisible()) return abrirMapa.pedido || Promise.resolve(null);
  const memoria = S.state.mapa;
  abrirMapa.pedido = (async () => {
    await cargarML();
    S.mapa = new Mapa($('#map'), {
      centro: [-58.43, -34.598], zoom: 12, base: memoria.base, piso: 'contorno-n', margen: { top: 52 },  // (las ventanitas, debajo de los botones de arriba)
      tocables: { capas: ['grupos', 'juntos', 'juntos-aro', 'deptos', 'deptos-aro'], alPasar: puntoBajoElMouse, alTocar: tocarPunto },
    });
    await S.mapa.listo;
    redrawPoints.faltan = false;
    const { juntos, deptos } = puntosDelMapa();
    S.mapa.poner({ juntos: geojson(juntos, JUNTAR), deptos: geojson(deptos), mirado: geojson([]), contorno: geojson([]), 'contorno-n': geojson([]), 'cerca-de': geojson([]) }, [
      { id: 'contorno-fondo', source: 'contorno', type: 'fill', debajo: true, paint: { 'fill-color': '#7656c8', 'fill-opacity': 0.06 } },
      { id: 'cerca-de-fondo', source: 'cerca-de', type: 'fill', debajo: true, filter: ['==', ['geometry-type'], 'Polygon'], paint: { 'fill-color': '#7656c8', 'fill-opacity': 0.08 } },
      ...CAPAS_DE_LINEAS(), ...CAPAS_DE_PUNTOS(),
      { id: 'cerca-de-centro', source: 'cerca-de', type: 'circle', tip: true, filter: ['==', ['geometry-type'], 'Point'], paint: { 'circle-radius': 6, 'circle-color': '#b2462e', 'circle-stroke-color': '#fff', 'circle-stroke-width': 2 } },
    ]);
    S.capas = new Capas(S.mapa, { barra: $('#mapBar'), puestas: $('#mapPuestas'), leyenda: $('#mapRefs'), aviso: $('#mapLejos'), destino: deptoCentral, memoria, alCambiar: nombrarBarrios });
    S.mapa.map.addControl(new BotonCalle(S.mapa), 'bottom-right');
    S.mapa.map.on('moveend', debounce(() => { if (S.state.inBounds) refresh(); }, 250));
    updateHot();
    renderNear(!!S.state.near);
    dibujarZona();
    renderContornos();
    if (S.state.inBounds) refresh();  // (hasta que no hubo mapa, no se podía filtrar por lo que se ve)
    return S.mapa;
  })();
  abrirMapa.pedido.catch(e => {
    keepError(e.message, 'mapa');
    $('#map').innerHTML = '<div class="empty mapa-sin"><h2>No se pudo mostrar el mapa</h2><p>Puede ser la conexión o que este navegador no tenga activados los gráficos (WebGL). La lista funciona igual.</p><button class="ghost" id="mapaOtraVez">Probar de nuevo</button></div>';
    $('#mapaOtraVez').addEventListener('click', () => { $('#map').innerHTML = ''; abrirMapa.pedido = null; abrirMapa().catch(() => {}); });
    S.mapa = null;
  });
  return abrirMapa.pedido;
}

// Dónde está el departamento de la lista más cercano al centro del mapa (o el centro, si no hay ninguno)
function deptoCentral() {
  dibujarPuntos();
  const { lng, lat } = S.mapa.map.getCenter(), lejos = ([x]) => Math.hypot((x.lo - lng) * 0.82, x.la - lat);
  const [x] = S.lugares.reduce((a, b) => (a && lejos(a) <= lejos(b) ? a : b), null) || [{ lo: lng, la: lat }];
  return [x.lo, x.la];
}

// El mapa de calles o la foto satelital
function cambiarBase(base) {
  S.state.mapa.base = base;
  saveState();
  marcarBase();
  S.mapa?.base(base);
}
function marcarBase() { for (const b of $$('#mapBase button')) b.setAttribute('aria-pressed', b.dataset.base === S.state.mapa.base); }

// Cambió el modo claro/oscuro: las calles, los puntos y las capas toman los colores nuevos
function restyleMap() {
  S.pal = null;
  if (S.fichaMapa) initDetailMap(S.byId.get(S.selected));
  if (!S.mapa) return;
  S.mapa.base(undefined, Object.fromEntries([...CAPAS_DE_LINEAS(), ...CAPAS_DE_PUNTOS()].map(c => [c.id, c.paint])));
  S.capas?.rearmar();
}

// Resalta la tarjeta de ese departamento en la lista; devuelve lo que va en el cartelito
function puntoBajoElMouse(f) {
  const grupo = f?.properties.cluster && f.properties, xs = f && !grupo ? lugarDe(f) : null, id = xs?.[0].id || null;
  if (id !== S.hoverId) {
    if (S.hoverId) $(`.card[data-id="${CSS.escape(S.hoverId)}"]`)?.classList.remove('hover');
    S.hoverId = id;
    if (id) $(`.card[data-id="${CSS.escape(id)}"]`)?.classList.add('hover');
    updateHot();
  }
  return grupo ? grupoTxt(grupo) : xs && stackTip(xs);
}

// Cambió la lista o la marca de un aviso (favorito, visto, descartado): se vuelven a dibujar los puntos. Un momento después
// que la lista, que es lo que se está mirando; si el mapa no se ve, cuando se vea (applyView)
function redrawPoints() {
  redrawPoints.faltan = true;
  updateHot();
  cancelAnimationFrame(redrawPoints.turno);
  redrawPoints.turno = requestAnimationFrame(() => setTimeout(() => { if (mapShown()) dibujarPuntos(); }));
}
function dibujarPuntos() {
  if (!redrawPoints.faltan || !S.mapa) return;
  redrawPoints.faltan = false;
  for (const [fuente, rasgos] of Object.entries(puntosDelMapa())) S.mapa.datos(fuente, rasgos);
}
function renderMarkers() { redrawPoints(); renderContornos(); }

// El punto resaltado en rojo: el que tiene el mouse encima (en el mapa o en la lista) o, si no, el abierto
function updateHot() {
  if (!S.mapa) return;
  const x = S.byId.get(S.hoverId || S.selected);
  S.mapa.datos('mirado', x && hasSpot(x) && S.evals.has(x.id) ? [punto(x.lo, x.la)] : []);
}

// ----------------------------------------------------------------------------
// «Cerca de» y los barrios elegidos
// ----------------------------------------------------------------------------
function renderNear(encuadrar = true) {
  const n = S.state.near;
  S.mapa?.datos('cerca-de', n ? [circulo(n.lng, n.lat, n.r), punto(n.lng, n.lat, { tip: esc(n.label) })] : []);
  if (n && encuadrar) S.mapa?.encuadrar(cajaDe(circulo(n.lng, n.lat, n.r).geometry.coordinates));
}

const geoDe = kind => ((geoDe.pedidos ||= {})[kind] ||= J().geo(kind).then(g => g?.features || []).catch(e => { delete geoDe.pedidos[kind]; throw e; }));

// El contorno de los barrios, partidos y comunas obligatorios (y el mapa va hacia ellos cuando se eligen)
async function renderContornos() {
  if (!mapaArmado()) return;
  const mapa = S.mapa;
  const elegidos = Object.entries(S.state.tri).filter(([k, s]) => s === 2 && /^(b|cm):/.test(k)).map(([k]) => k).sort();
  const clave = elegidos.join('|');
  if (clave === mapa.contornoDe) return;
  mapa.contornoDe = clave;
  const rasgos = [], conNombre = [];
  if (elegidos.length) {
    const limites = await Promise.all(['barrios', 'partidos', 'comunas'].map(geoDe)).catch(() => null);
    if (S.mapa !== mapa || mapa.contornoDe !== clave) return;
    if (!limites) {  // no llegaron: se piden de nuevo a los 5 segundos y, si siguen sin llegar, cada vez más espaciado
      mapa.contornoDe = null;
      clearTimeout(renderContornos.t);
      renderContornos.t = setTimeout(renderContornos, renderContornos.espera = Math.min((renderContornos.espera || 2500) * 2, 60000));
      return;
    }
    renderContornos.espera = 0;
    const [barrios, partidos, comunas] = limites;
    for (const f of [...barrios, ...partidos]) {
      const { nombre } = f.properties, si = elegidos.includes(`b:${nombre}`);
      if (si) rasgos.push(f);
      if (si || elegidos.includes(`cm:${S.meta.comunas?.[nombre]}`)) conNombre.push(f);  // (de una comuna, los barrios que tiene)
    }
    for (const f of comunas) if (elegidos.includes(`cm:${f.properties.comuna}`)) rasgos.push(f);
  }
  S.mapa.datos('contorno', rasgos);
  S.mapa.datos('contorno-n', conNombre.map(f => punto(...centroDe(f.geometry), { nombre: f.properties.nombre })));
  renderContornos.nombres = conNombre.map(f => f.properties.nombre);
  nombrarBarrios();
  if (rasgos.length && !S.state.inBounds && !S.state.near && !S.state.zona) S.mapa.encuadrar(cajaDe(rasgos.map(f => f.geometry.coordinates)));
}

// Los nombres que se leen en el mapa: con barrios elegidos, los de esos siempre y los demás recién de cerca. Con la capa
// «Límites», que escribe todos, el mapa de fondo no escribe ninguno
function nombrarBarrios() {
  if (!S.mapa?.map.getLayer('contorno-n')) return;
  const elegidos = renderContornos.nombres || [], todos = S.capas?.puesta('limites') === 'barrios';
  S.mapa.nombres({ sin: elegidos, desde: todos ? Infinity : elegidos.length ? 13.5 : 0 });
  if (todos) S.mapa.map.setFilter('e-barrios-n', ['!', ['in', ['get', 'nombre'], ['literal', elegidos]]]);
}

// ----------------------------------------------------------------------------
// Ventanitas
// ----------------------------------------------------------------------------
const tipText = x => [priceHTML(x), x.am ? (x.am === 1 ? 'monoambiente' : x.am + ' amb.') : '', x.sc ? fmt(x.sc) + ' m²' : ''].filter(Boolean).join(', ');

// Lo que dice el punto al pasar el mouse: el departamento o, si hay varios en el mismo lugar, cuántos y desde cuánto
function stackTip(st) {
  if (st.length === 1) return tipText(st[0]);
  const ps = st.map(x => x.p).filter(Boolean);
  const range = ps.length ? `: USD ${fmt(Math.min(...ps))}${Math.max(...ps) > Math.min(...ps) ? ` a ${fmt(Math.max(...ps))}` : ''}` : '';
  return `${st.length} departamentos en el mismo lugar${range}`;
}

// stack: tocado en el mapa (si hay varios en ese punto, se listan todos)
function openPointPopup(x, stack = false) {
  if (!x || !S.mapa || !hasSpot(x)) return;
  dibujarPuntos();
  const k = spotKey(x), st = stack ? S.lugares.find(l => spotKey(l[0]) === k) || [x] : [x];
  S.mapa.ventana([x.lo, x.la], st.length > 1 ? stackPopupHTML(st) : popupHTML(x), () => { if (!fichaAbierta()) clearSelection(); });
}

function stackPopupHTML(st) {
  const x = st[0];
  const rows = [...st].sort(byPrice).map(y => {
    const mk = markFor(y);
    return `<button class="pop-row${isSeen(y) ? ' seen' : ''}" data-open="${esc(y.id)}"><span class="price">${mk.fav ? `<span${mk.encanta ? ' class="oro"' : ''}>♥</span> ` : ''}${priceHTML(y)}</span>
      <span class="dim">${esc([y.am ? (y.am === 1 ? 'monoambiente' : y.am + ' amb.') : '', y.sc ? fmt(y.sc) + ' m²' : '', y.a !== x.a ? direccion(y) : piso(y)].filter(Boolean).join(' · '))}</span></button>`;
  }).join('');
  return `<div class="pop"><div><b>${st.length} departamentos en el mismo lugar</b></div>
    <div>${esc(placeName(x))}${x.a ? ', ' + esc(tidy(x.a)) : ''}${st.some(y => y.ca) ? ' <span class="dim">(ubicación aproximada)</span>' : ''} ${linkCalle(x)}</div>
    <div class="pop-list">${rows}</div></div>`;
}

function popupHTML(x) {
  return `<div class="pop">${x.ph?.[0] ? `<img src="${esc(safeImg(x.ph[0]))}" data-de="${esc(x.id)}" alt="" referrerpolicy="no-referrer">` : ''}
    <div class="price">${priceHTML(x)}</div>
    <div>${esc([placeName(x), direccion(x)].filter(Boolean).join(', '))}${x.ca ? ' <span class="dim">(ubicación aproximada)</span>' : ''}</div>
    ${specsHTML(x)}
    <div class="pop-pie"><button class="ghost small" data-open="${esc(x.id)}">Ver la ficha</button>${linkCalle(x)}</div></div>`;
}

function selectItem(id, fromMap) {
  const prev = S.selected;
  S.selected = id;
  if (prev) $(`.card[data-id="${CSS.escape(prev)}"]`)?.classList.remove('sel');
  const x = S.byId.get(id);
  updateHot();
  if (!x) return;
  const el = $(`.card[data-id="${CSS.escape(id)}"]`);
  el?.classList.add('sel');
  if (fromMap) irALaTarjeta(id);
}

// ----------------------------------------------------------------------------
// Los jacarandás de la Ciudad (el easter egg: se prende y se apaga desde la ficha)
// ----------------------------------------------------------------------------
async function toggleJacarandas(id) {
  const mapa = await verMapa();
  if (!mapa) return;
  if (mapa.map.getLayer('jacarandas')) { mapa.sacar(['jacarandas'], ['jacarandas']); toast('Listo, sin jacarandás.'); return; }
  let pts;
  try { pts = await J().jacarandas(); } catch (e) { toast(`No se pudieron cargar los jacarandás: ${e.message}`, 5000); return; }
  mapa.poner({ jacarandas: geojson([{ type: 'Feature', properties: {}, geometry: { type: 'MultiPoint', coordinates: pts } }]) },
    [{ id: 'jacarandas', source: 'jacarandas', type: 'circle', paint: { 'circle-color': '#8e5bd6', 'circle-opacity': 0.8, 'circle-radius': segunZoom(11, 1.2, 15, 3.5, 18, 6) } }]);
  toast(`${fmt(pts.length)} jacarandás en las veredas y plazas de la Ciudad (censo de arbolado 2017-2018). Para sacarlos, tocá de nuevo “Ver los jacarandás en el mapa”.`, 7000);
  showOnMap(id);
}

// Pasa a una vista con mapa (si no se ve) y espera a que esté
async function verMapa() {
  if (S.state.view === 'list' || !mapVisible()) {
    S.state.view = enCelular.matches ? 'map' : 'split';
    applyView();
    saveState();
  }
  return abrirMapa().catch(() => null);
}

// Cierra la ficha y muestra el departamento en el mapa grande
async function showOnMap(id) {
  const x = S.byId.get(id);
  if (!x || !hasSpot(x)) return;
  closeDetail();
  const mapa = await verMapa();
  if (!mapa) return;
  mapa.ir([x.lo, x.la], 16.5);
  openPointPopup(x);
  selectItem(id, true);
}
