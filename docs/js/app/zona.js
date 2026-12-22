'use strict';

// Dibujar una zona en el mapa, con el mouse o el dedo, como filtro: solo quedan los departamentos de adentro. Va en
// S.state.zona ([[lng, lat], …]), así que se guarda con Mis filtros y viaja en el link (dibujo=…).

const ZONA_MAX = 60;  // vértices: alcanza para cualquier forma y el link no se hace eterno

// ¿El punto está adentro? (cuenta cuántos lados cruza una línea hacia el este)
function enPoligono(lng, lat, anillo) {
  let adentro = false;
  for (let i = 0, j = anillo.length - 1; i < anillo.length; j = i++) {
    const [xi, yi] = anillo[i], [xj, yj] = anillo[j];
    if ((yi > lat) !== (yj > lat) && lng < (xj - xi) * (lat - yi) / (yj - yi) + xi) adentro = !adentro;
  }
  return adentro;
}

// Saca los puntos que no cambian la forma (Douglas-Peucker). tolerancia, en las unidades de los puntos
function simplificar(pts, tolerancia) {
  if (pts.length < 3) return pts;
  const [ax, ay] = pts[0], [bx, by] = pts.at(-1), largo = Math.hypot(bx - ax, by - ay);
  let peor = 0, k = 0;
  for (let i = 1; i < pts.length - 1; i++) {
    const [x, y] = pts[i], d = largo ? Math.abs((bx - ax) * (ay - y) - (ax - x) * (by - ay)) / largo : Math.hypot(x - ax, y - ay);
    if (d > peor) { peor = d; k = i; }
  }
  if (peor <= tolerancia) return [pts[0], pts.at(-1)];
  return [...simplificar(pts.slice(0, k + 1), tolerancia).slice(0, -1), ...simplificar(pts.slice(k), tolerancia)];
}

const zonaATexto = z => z.map(([x, y]) => `${x.toFixed(4)}_${y.toFixed(4)}`).join('*');
function zonaDeTexto(t) {
  const z = String(t || '').split('*').slice(0, ZONA_MAX).map(p => p.split('_').map(Number));
  return z.length >= 3 && z.every(p => p.length === 2 && p.every(Number.isFinite)) ? z : null;
}

// La zona guardada, en el mapa
function dibujarZona(encuadrar = !!S.state.zona) {
  const z = S.state.zona, b = $('#zonaBtn');
  b.innerHTML = z ? `${icono('lapiz')}Borrar la zona` : `${icono('lapiz')}Dibujar una zona`;
  if (!S.mapa) return;
  const rasgo = z && { type: 'Feature', properties: {}, geometry: { type: 'Polygon', coordinates: [[...z, z[0]]] } };
  if (!S.mapa.map.getSource('zona')) {
    S.mapa.poner({ zona: geojson([]) }, [
      { id: 'zona-fondo', source: 'zona', type: 'fill', debajo: true, paint: { 'fill-color': '#7656c8', 'fill-opacity': 0.1 } },
      { id: 'zona', source: 'zona', type: 'line', layout: { 'line-join': 'round' }, paint: { 'line-color': '#7656c8', 'line-width': 3 } },
    ]);
  }
  S.mapa.datos('zona', rasgo ? [rasgo] : []);
  if (rasgo && encuadrar) S.mapa.encuadrar(cajaDe(z));
}

function cambiarZona(z) {
  S.state.zona = z;
  dibujarZona(false);
  saveState();
  renderFilters();
  refresh();
}

function botonDeZona() {
  if (S.state.zona) { cambiarZona(null); toast('Listo, sin la zona.'); } else empezarZona();
}

async function empezarZona() {
  if (enCelular.matches) setFiltersHidden(true);
  const mapa = await verMapa();
  if (!mapa || $('#zonaAviso')) return;
  const { map } = mapa, lienzo = map.getCanvasContainer(), aviso = Object.assign(document.createElement('div'), { id: 'zonaAviso', className: 'zona-aviso' });
  aviso.setAttribute('role', 'status');
  aviso.innerHTML = `Dibujá el contorno ${esDedo.matches ? 'con el dedo' : 'manteniendo apretado el mouse'} <button type="button" class="link">Cancelar</button>`;
  $('.mapwrap').append(aviso);
  mapa.ventana(null);
  map.dragPan.disable();
  lienzo.classList.add('dibujando');
  let pts = null;
  const lugar = e => { const r = lienzo.getBoundingClientRect(); return [e.clientX - r.left, e.clientY - r.top]; };
  const trazo = () => mapa.datos('zona', [{ type: 'Feature', properties: {}, geometry: { type: 'LineString', coordinates: pts.map(p => map.unproject(p).toArray()) } }]);
  const bajar = e => { if (!e.isPrimary || e.button) return; e.preventDefault(); lienzo.setPointerCapture(e.pointerId); pts = [lugar(e)]; };
  const mover = e => {
    if (!pts) return;
    const p = lugar(e), [x, y] = pts.at(-1);
    if (Math.hypot(p[0] - x, p[1] - y) < 5) return;
    pts.push(p);
    trazo();
  };
  const terminar = () => {
    aviso.remove();
    lienzo.classList.remove('dibujando');
    map.dragPan.enable();
    for (const [ev, fn] of [['pointerdown', bajar], ['pointermove', mover], ['pointerup', soltar], ['pointercancel', cancelar]]) lienzo.removeEventListener(ev, fn);
    document.removeEventListener('keydown', tecla, true);
  };
  const cancelar = () => { terminar(); dibujarZona(false); };
  const soltar = () => {
    if (!pts) return;
    let tolerancia = 2, forma = simplificar(pts, tolerancia);
    while (forma.length > ZONA_MAX) forma = simplificar(pts, tolerancia *= 1.5);
    const [o, s, e, n] = cajaDe(pts);
    if (forma.length < 3 || (e - o < 12 && n - s < 12)) { pts = null; toast('Es muy chica: mantené apretado y dibujá el contorno de la zona.'); return; }
    terminar();
    cambiarZona(forma.map(p => map.unproject(p).toArray().map(v => Number(v.toFixed(4)))));
  };
  const tecla = e => { if (e.key === 'Escape') { e.stopPropagation(); cancelar(); } };
  for (const [ev, fn] of [['pointerdown', bajar], ['pointermove', mover], ['pointerup', soltar], ['pointercancel', cancelar]]) lienzo.addEventListener(ev, fn);
  document.addEventListener('keydown', tecla, true);
  $('button', aviso).addEventListener('click', cancelar);
}
