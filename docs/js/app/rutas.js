'use strict';

// Las direcciones del buscador: /buscar/ (con los filtros en la dirección), /depto/?id=… y /favoritos/. Son la misma
// página (cada una tiene su copia, ver herramientas/paginas.mjs): al abrir algo, la dirección cambia y Atrás lo cierra;
// recargar o mandar el link abre lo mismo.

const VISTAS = { buscar: 'buscar/', depto: 'depto/', favoritos: 'favoritos/' };
const TITULOS = { buscar: () => 'Buscador', depto: ({ id }) => tidy(S.byId?.get(id)?.t || '') || 'Departamento', favoritos: () => 'Favoritos' };
// lista: ya se aplicó la del arranque; aplicando: no cambiar la dirección; atras: se pidió Atrás y todavía no llegó;
// luego: lo que se abrió mientras tanto (de una ficha, tocar Favoritos en el menú)
const R = { lista: false, aplicando: false, atras: false, luego: null };

function rutaDe(url = location.href) {
  const u = new URL(url), raiz = new URL(SITIO).pathname;
  const resto = u.pathname.startsWith(raiz) ? u.pathname.slice(raiz.length).replace(/index\.html$/, '') : '';
  const vista = Object.keys(VISTAS).find(k => resto === VISTAS[k] || resto === VISTAS[k].slice(0, -1)) || 'buscar';
  return { vista, id: u.searchParams.get('id') || '', params: u.searchParams };
}

function urlDe(vista, { id = '' } = {}) {
  const u = new URL(VISTAS[vista], SITIO);
  if (vista === 'buscar') u.search = filtrosAParams(S.state).toString();
  if (vista === 'depto') u.searchParams.set('id', id);
  return u.pathname + u.search;
}

const aqui = () => location.pathname + location.search;

function titular(vista, extra = {}) {
  document.title = `${TITULOS[vista](extra)} · Jacarandá`;
  marcarMenu(`/${VISTAS[vista]}`);
}

// Abrir algo: la dirección pasa a la suya (reemplazar: sin sumar un paso a Atrás)
function irA(vista, extra = {}, { reemplazar = false } = {}) {
  if (!R.lista || R.aplicando) return;
  if (R.atras) { R.luego = [vista, extra]; return; }
  const url = urlDe(vista, extra);
  if (url !== aqui()) history[reemplazar ? 'replaceState' : 'pushState']({ jac: vista }, '', url);
  titular(vista, extra);
}

// Cerrar algo que tiene dirección: si se abrió desde acá, como Atrás; si no (vino por un link), al buscador
function salirDe(vista) {
  if (!R.lista || R.aplicando || R.atras || rutaDe().vista !== vista) return;
  if (history.state?.jac === vista) { R.atras = true; history.back(); }
  else irA('buscar', {}, { reemplazar: true });
}

// Después de cada cambio de filtros: la dirección del buscador los lleva (y si se dejaron los favoritos, se vuelve)
function actualizarDireccion() {
  if (!R.lista || R.aplicando || R.atras) return;
  const { vista } = rutaDe();
  if (vista === 'favoritos' && !S.favView) irA('buscar', {}, { reemplazar: true });
  else if (vista === 'buscar') irA('buscar', {}, { reemplazar: true });
}

// Lo que dice la dirección, en la pantalla (al arrancar y con Atrás/Adelante). directo: el navegador ya mostró su
// propia animación (el gesto de volver del celular)
async function aplicarRuta({ directo = false } = {}) {
  const ruta = rutaDe();
  R.aplicando = true;
  try {
    if (ruta.vista !== 'depto') {
      openDetail.turno++;  // (si una ficha se estaba por abrir, ya no)
      if (fichaAbierta()) { if (directo) closeDetail(); else await volverDeLaFicha(); }
    }
    if (ruta.vista !== 'favoritos' && S.favView) setFavView(false);
    if (ruta.vista === 'depto') {
      const x = S.byId.get(ruta.id) || S.byUid?.get(ruta.id);
      if (x) { if (S.selected !== x.id || !fichaAbierta()) await openDetail(x.id); }
      else {
        toast('Ese departamento ya no está publicado (o no entra en tu rango de precios).', 6000);
        history.replaceState(null, '', urlDe('buscar'));
      }
    } else if (ruta.vista === 'favoritos' && !S.favView) setFavView(true);
    titular(rutaDe().vista, ruta);
  } finally {
    R.aplicando = false;
  }
}

// Al arrancar (después de cargar la lista): abre lo que pide la dirección y escucha Atrás/Adelante
async function rutaInicial() {
  addEventListener('popstate', e => {
    const { luego } = R;
    Object.assign(R, { atras: false, luego: null });
    if (luego) irA(...luego); else aplicarRuta({ directo: e.hasUAVisualTransition });
  });
  await aplicarRuta();
  R.lista = true;
  actualizarDireccion();
  volverAlLugar();
  addEventListener('pagehide', anotarLugar);
  addEventListener('pageshow', e => { if (e.persisted) volverAlLugar(); });  // (Safari guarda la página entera, pero no por dónde iba la lista)
}

// ----------------------------------------------------------------------------
// Volver al mismo lugar de la lista: al irse a otra página se anota la primera tarjeta que se veía y, al volver con los
// mismos filtros (con Atrás o desde el menú, en la misma pestaña), se muestra ahí
// ----------------------------------------------------------------------------
history.scrollRestoration = 'manual';
// En la compu se desplaza la lista; en el celular, la página
const listaPropia = () => { const r = $('.results'); return r.scrollHeight > r.clientHeight + 1 ? r : null; };

function anotarLugar() {
  const arriba = techoDeLaLista(), bajo = (listaPropia()?.scrollTop ?? scrollY) > 0 || S.desde > 0;
  const tarjeta = bajo && $$('#list .card[data-id]').find(el => el.getBoundingClientRect().bottom > arriba);
  const lugar = tarjeta && { url: aqui(), id: tarjeta.dataset.id, y: Math.round(tarjeta.getBoundingClientRect().top) };
  try { if (lugar) sessionStorage.setItem('lugar', JSON.stringify(lugar)); else sessionStorage.removeItem('lugar'); } catch (e) { /* sin almacenamiento */ }
}

function volverAlLugar() {
  let l;
  try { l = JSON.parse(sessionStorage.getItem('lugar')); } catch (e) { return; }
  const tarjeta = l?.id && l.url === aqui() && traerTarjeta(l.id);
  if (tarjeta) (listaPropia() ?? window).scrollBy({ top: tarjeta.getBoundingClientRect().top - l.y, behavior: 'instant' });
}

// ----------------------------------------------------------------------------
// Los filtros en la dirección: /buscar/?barrio=Palermo&barrio-deseable=Belgrano&con=balcon&sin=cochera&precio=-120000
// Cada opción de una lista va sola, con el nombre de la lista (obligatoria), -deseable o -excluida detrás; las
// características van como con, prefiero y sin. Los rangos, "desde-hasta" (cualquiera de los dos puede faltar; la
// entrega, como 202701-202703). Solo va lo que no está como viene.
// ----------------------------------------------------------------------------
const DIM_PARAM = {
  b: 'barrio', zo: 'zona', cm: 'comuna', su: 'tipo', an: 'antiguedad', di: 'disposicion', or: 'orientacion',
  src: 'portal', tp: 'cerca', pv: 'plaza', es: 'escuela', f: 'con',
};
// el nombre del parámetro de cada lista para obligatoria (2), deseable (1) y excluida (-1)
const nombreDe = (dim, s) => {
  const base = DIM_PARAM[dim] || dim;
  if (base === 'con') return { 2: 'con', 1: 'prefiero', '-1': 'sin' }[s];
  return { 2: base, 1: `${base}-deseable`, '-1': `${base}-excluida` }[s];
};
// parámetro → [lista, marca]
const PARAM_DIM = Object.fromEntries(Object.keys(DIM_PARAM).flatMap(dim => [2, 1, -1].map(s => [nombreDe(dim, s), [dim, s]])));
// [parámetro, clave en S.state, tipo]
const FILTROS_URL = [
  ['precio', 'price', 'rango'], ['m2-hasta', 'm2max', 'num'], ['expensas-hasta', 'expmax', 'num'],
  ['cubierta', 'supc', 'rango'], ['total', 'supt', 'rango'], ['anios', 'antig', 'rango'], ['entrega', 'entrega', 'rango'],
  ['ambientes', 'rng.am', 'rango'], ['dormitorios', 'rng.do', 'rango'], ['banos', 'rng.ba', 'rango'], ['cocheras', 'rng.co', 'rango'],
  ['publicado-hace', 'pub', 'num'], ['publicado-desde', 'pubFrom', 'texto'], ['nuevos', 'onlyNew', 'bool'], ['bajaron', 'onlyDrop', 'bool'],
  ['marcas', 'marks', 'texto'], ['ocultar-descartados', 'hideDiscarded', 'bool'], ['sin-dato', 'unknown', 'bool'],
  ['usar-descripcion', 'useDesc', 'bool'], ['orden', 'sort', 'texto'], ['orden2', 'sort2', 'texto'], ['texto', 'q', 'texto'],
  ['sin-precio', 'noPrice', 'texto'], ['radio', 'nearR', 'num'], ['oportunidades', 'onlyDeal', 'bool'],
  ['ocultar-raros', 'hideOdd', 'bool'], ['vendidos', 'sold', 'texto'], ['sin-inundacion', 'avoidFlood', 'bool'],
  ['ruido-hasta', 'maxNoise', 'num'], ['sin-boliches', 'noBoliche', 'bool'], ['delitos-hasta', 'maxCrime', 'num'],
  ['cerca-a', 'cercaR', 'num'],
];
const leer = (o, k) => k.split('.').reduce((v, p) => v?.[p], o);
const poner = (o, k, v) => { const ps = k.split('.'); const last = ps.pop(); ps.reduce((a, p) => (a[p] ||= {}), o)[last] = v; };
const numero = v => (v === '' || v == null || !Number.isFinite(Number(v)) ? null : Number(v));

function filtrosAParams(st) {
  const d = defaultState(), p = new URLSearchParams();
  for (const [param, k, tipo] of FILTROS_URL) {
    const v = leer(st, k), def = leer(d, k);
    if (tipo === 'rango') { if (v?.min != null || v?.max != null) p.set(param, `${v.min ?? ''}-${v.max ?? ''}`); }
    else if (tipo === 'bool') { if (!!v !== !!def) p.set(param, v ? '1' : '0'); }
    else if (v != null && v !== '' && v !== def) p.set(param, String(v));
  }
  for (const [clave, s] of Object.entries(st.tri || {})) {
    const i = clave.indexOf(':'), nombre = nombreDe(clave.slice(0, i), s);
    if (nombre) p.append(nombre, clave.slice(i + 1));
  }
  if (st.zona) p.set('dibujo', zonaATexto(st.zona));
  if (st.near?.lat != null) {
    p.set('lugar', [st.near.lat, st.near.lng, st.near.r ?? ''].join(','));
    if (st.near.label) p.set('lugar-nombre', st.near.label);
    if (st.near.q && st.near.q !== st.near.label) p.set('lugar-texto', st.near.q);
  }
  return p;
}

// Los filtros de la dirección sobre `base` (de ella queda lo que no es filtro: vista, Mis filtros…); null si la
// dirección no trae filtros
const PARAMS_DE_FILTROS = new Set([...FILTROS_URL.map(f => f[0]), ...Object.keys(PARAM_DIM), 'dibujo', 'lugar', 'lugar-nombre', 'lugar-texto']);
// Solo los filtros (sin ?ayuda ni otros), en un orden fijo: para comparar dos direcciones
const soloFiltros = p => { const q = new URLSearchParams([...p].filter(([k]) => PARAMS_DE_FILTROS.has(k))); q.sort(); return q.toString(); };

function filtrosDeParams(p, base = defaultState()) {
  if (!soloFiltros(p)) return null;
  const st = defaultState();
  for (const k of PRESET_SKIP) if (k in base && k !== 'q') st[k] = base[k];
  for (const [param, k, tipo] of FILTROS_URL) {
    const v = p.get(param);
    if (v == null) continue;
    if (tipo === 'rango') {
      const [a, b = ''] = v.split('-');
      poner(st, k, { min: numero(a), max: numero(b) });
    } else if (tipo === 'bool') poner(st, k, v === '1');
    else if (tipo === 'num') poner(st, k, numero(v));
    else poner(st, k, v.slice(0, 200));
  }
  const tri = {};
  for (const [param, valor] of p) {
    const [dim, s] = PARAM_DIM[param] || [];
    if (dim && valor) tri[`${dim}:${valor.slice(0, 120)}`] = s;
  }
  st.tri = tri;
  st.zona = zonaDeTexto(p.get('dibujo'));
  const [lat, lng, r] = (p.get('lugar') || '').split(',').map(numero);
  if (lat != null && lng != null) {
    const label = (p.get('lugar-nombre') || '').slice(0, 120);
    st.near = { label, lat, lng, r: r ?? st.nearR, q: (p.get('lugar-texto') || label).slice(0, 120) };
  }
  return normalizeState(st);
}

// Al leer el perfil: si se abrió un link con filtros, valen esos. Los de antes quedan en Mis filtros, por las dudas.
function filtrosDeLaDireccion(st) {
  const ruta = rutaDe();
  if (ruta.vista !== 'buscar') return st;
  // (la misma búsqueda que ya tenías, por ejemplo al recargar: nada que cambiar)
  if (soloFiltros(ruta.params) === soloFiltros(filtrosAParams(st))) return st;
  const nuevo = filtrosDeParams(ruta.params, st);
  if (!nuevo) return st;
  S.filtrosDelLink = true;
  if (stableStr(presetOf(nuevo)) !== stableStr(presetOf(st)) && !currentPresetOf(st)) {
    const nombre = 'Antes del link';
    nuevo.presets = nuevo.presets.filter(x => x.name !== nombre);
    if (nuevo.presets.length < PRESET_MAX) nuevo.presets.push({ id: newPresetId(), name: nombre, at: todayISO(), f: presetOf(st) });
    S.avisoLink = `Se aplicaron los filtros del link. Los que tenías quedaron en Mis filtros, como “${nombre}”.`;
  }
  return nuevo;
}

// El guardado de Mis filtros que coincide con `st` (como currentPreset, para otro estado)
const currentPresetOf = st => st.presets.find(p => presetKey(p.f) === stableStr(presetOf(st)));
