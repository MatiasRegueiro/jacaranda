'use strict';

// Utilidades del buscador, aviso de versión nueva, los filtros como vienen y la carga de los datos.
// (La interfaz son varios scripts comunes que comparten funciones y variables: la página los carga en orden.)

// ----------------------------------------------------------------------------
// Utilidades
// ----------------------------------------------------------------------------
// Enlace a un aviso: además, solo a los portales que se leen
const PORTALES = /^https:\/\/([a-z0-9-]+\.)*(zonaprop\.com\.ar|argenprop\.com|mercadolibre\.com\.ar|cabaprop\.com\.ar)\//i;
const listingUrl = u => (PORTALES.test(u || '') ? u : '#');
// Fotos: solo direcciones web, siempre por https (lo demás queda sin imagen)
const safeImg = u => (/^https?:\/\//i.test(u || '') ? u.replace(/^http:/i, 'https:') : '');
// La misma foto puede venir con y sin "?algo" al final (Zonaprop marca así la primera)
const photoKey = u => String(u || '').replace(/[?#].*$/, '');
// Textos escritos todo en mayúsculas (direcciones, inmobiliarias, títulos): en minúsculas con iniciales.
// Con nombre: true, también los escritos todo en minúsculas ("matias santoro")
const SIGLAS = new Set(['PH', 'SUM', 'CABA', 'GBA', 'USD', 'UF', 'SA', 'SAS', 'SRL', 'CUIT', 'CUCICBA', 'CPI']);
const MENORES = new Set(['de', 'del', 'la', 'las', 'los', 'el', 'y', 'e', 'al', 'en', 'con', 'a', 'por', 'para', 'sin']);
const tidy = (s, nombre = false) => {
  if (!s) return '';
  const caps = !/\p{Ll}/u.test(s) && /\p{Lu}{3}/u.test(s);
  if (!caps && !(nombre && !/\p{Lu}/u.test(s))) return s;
  return s.toLowerCase().replace(/[\p{L}\d]+/gu, (w, i) => {
    if (SIGLAS.has(w.toUpperCase())) return w.toUpperCase();
    if (i > 0 && MENORES.has(w)) return w;
    return w[0].toUpperCase() + w.slice(1);
  });
};
// El dólar y la UVA que usan las calculadoras: los que trajo la última búsqueda
function diaDeLaBusqueda() {
  Object.assign(DIA, { dolar: S.meta?.dolar || null, uva: S.meta?.uva || null, fuente: 'el de la última búsqueda' });
}

// ----------------------------------------------------------------------------
// Versión nueva de la página. Suele quedar abierta días enteros: cada tanto se fija si se publicó una versión nueva
// de sus archivos y, si hay, ofrece recargarla (bajándolos de nuevo: si no, el navegador usaría los que guardó).
// ----------------------------------------------------------------------------
const codeFiles = () => [...new Set([location.origin + location.pathname, ...[...document.querySelectorAll('script[src], link[rel=stylesheet], link[rel=modulepreload]')]
  .map(e => e.src || e.href).filter(u => u.startsWith(location.origin) && /\/(js|css)\//.test(u))])];
// La "huella" de los archivos: con 'force-cache', los que se están usando; con 'no-cache', los publicados. Es la de
// su contenido: GitHub Pages cambia la fecha (y el ETag) de todos los archivos cada vez que se publica algo, aunque
// no hayan cambiado.
async function codeStamp(cache) {
  const texts = await Promise.all(codeFiles().map(u => fetch(u, { cache }).then(r => (r.ok ? r.text() : null)).catch(() => null)));
  if (texts.includes(null)) return null;
  const hash = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(texts.join('\u0000')));
  return [...new Uint8Array(hash)].map(b => b.toString(16).padStart(2, '0')).join('');
}

async function checkCode() {
  if (document.hidden || $('.update-bar') || Date.now() - (checkCode.at || 0) < 10 * 60000) return;
  checkCode.at = Date.now();
  checkCode.base ??= await codeStamp('force-cache');
  const now = await codeStamp('no-cache');
  if (!checkCode.base || !now || now === checkCode.base) return;
  const bar = document.createElement('div');
  bar.className = 'update-bar';
  bar.setAttribute('role', 'status');
  bar.innerHTML = 'Hay una versión nueva de Jacarandá. <button class="primary small">Recargar</button><button class="link" aria-label="Más tarde">Más tarde</button>';
  bar.querySelector('.primary').addEventListener('click', async () => {
    await Promise.all(codeFiles().map(u => fetch(u, { cache: 'reload' }).catch(() => {})));
    location.reload();
  });
  bar.querySelector('.link').addEventListener('click', () => bar.remove());
  document.body.appendChild(bar);
}

// ----------------------------------------------------------------------------
// Estado
// ----------------------------------------------------------------------------
function defaultState() {
  return {
    price: { min: null, max: null }, m2max: null, expmax: null,
    supc: { min: null, max: null }, supt: { min: null, max: null }, antig: { min: null, max: null },
    tri: {}, pub: 0, onlyNew: false, onlyDrop: false, marks: 'all', hideDiscarded: true,
    unknown: false, useDesc: true, sort: 'score', sort2: '', view: 'split', q: '', inBounds: false,
    rng: { am: { min: null, max: null }, do: { min: null, max: null }, ba: { min: null, max: null }, co: { min: null, max: null } },
    noPrice: 'show', near: null, nearR: 800, zona: null, pubFrom: null, compare: [], v: 2,
    onlyDeal: false, hideOdd: false, sold: 'show', avoidFlood: false, maxNoise: null, noBoliche: false, maxCrime: null, cercaR: 500,
    open: {}, presets: [], mapa: mapaNuevo(),
  };
}
// Cómo se ve el mapa: calles o satélite, las capas prendidas (las del grande y las de la ficha) y cuál de cada variante
const mapaNuevo = () => ({ base: 'Calles', capas: [], ruido: 'ruido_diurno', limites: 'barrios', ficha: { capas: ['transporte', 'compras'], ruido: 'ruido_diurno' } });

const ORIENT = { N: 'Norte', NE: 'Noreste', E: 'Este', SE: 'Sudeste', S: 'Sur', SO: 'Sudoeste', O: 'Oeste', NO: 'Noroeste' };
const ANT = ['En pozo o en construcción', 'A estrenar, pero parece pozo', 'A estrenar', '1 a 5 años', '6 a 10 años', '11 a 20 años', '21 a 50 años', 'Más de 50 años'];
const ANT_TITLE = { 'A estrenar, pero parece pozo': 'El aviso dice “a estrenar”, pero la descripción habla de pozo, preventa, construcción o una fecha de entrega futura' };
const enObra = x => x.eo === 'En pozo' || x.eo === 'En construcción';
const pozoDudoso = x => !!x.ob && !enObra(x) && x.an === 0;  // x.ob: lo que dice la descripción
const antBucket = x => (enObra(x) ? ANT[0] : x.an == null ? null : x.an === 0 ? (x.ob ? ANT[1] : ANT[2])
  : x.an <= 5 ? ANT[3] : x.an <= 10 ? ANT[4] : x.an <= 20 ? ANT[5] : x.an <= 50 ? ANT[6] : ANT[7]);

const DIMS = {
  cm: { label: 'Comuna', group: 'barrios', values: Array.from({ length: 15 }, (_, i) => String(i + 1)), get: x => (x.cm ? String(x.cm) : null), fmt: v => 'Comuna ' + v },
  b: { label: 'Barrio', group: 'barrios', get: x => x.b },
  zo: { label: 'Zona', group: 'barrios', get: x => x.zo },
  su: { label: 'Tipo de departamento', group: 'caract', values: ['Estándar', 'Monoambiente', 'Semipiso', 'Piso', 'Dúplex', 'Tríplex', 'Loft', 'Penthouse', 'PH', 'Apartaestudio'], get: x => x.su },
  an: { label: 'Antigüedad', group: 'antig', values: ANT, get: antBucket },
  di: { label: 'Disposición', group: 'caract', values: ['Frente', 'Contrafrente', 'Interno', 'Lateral'], get: x => x.di },
  or: { label: 'Orientación', group: 'caract', values: Object.keys(ORIENT), get: x => x.or, fmt: v => ORIENT[v] || v },
  src: { label: 'Portal', group: 'pub', values: ['zonaprop', 'argenprop', 'cabaprop', 'mercadolibre'], multi: true, get: x => [...new Set(x.s.map(s => s[0]))], fmt: v => (S.meta?.sources?.[v] || v) },
  // Lo que hay cerca, a menos de S.state.cercaR metros (ver "Entorno"). Sin nada cerca devuelve ['-'] (un "no" que
  // se sabe); sin ubicación, null (no se sabe). Excluir saca a los que tienen cerca cualquiera de lo excluido.
  tp: { label: 'Cerca', group: 'entorno', values: ['s', 't', 'm', 'p'], multi: true, excAny: true, fmt: v => MODO[v], active: v => `${MODO[v]} a menos de ${S.state.cercaR} m`, get: x => (hasSpot(x) ? nearModes(x) : null) },
  pv: { label: 'Cerca', group: 'entorno', values: ['pv'], fmt: () => 'Plaza o parque', active: () => `Plaza o parque a menos de ${S.state.cercaR} m`, get: x => (!hasSpot(x) || isPartido(x.b) ? null : x.pv && x.pv[1] <= S.state.cercaR ? 'pv' : '-') },
  es: { label: 'Cerca', group: 'entorno', values: ['i', 'p', 's'], multi: true, excAny: true, fmt: v => NIVEL[v], active: v => `${NIVEL[v]} a menos de ${S.state.cercaR} m`, get: x => (hasSpot(x) ? nearLevels(x) : null) },
};

const cocheras = x => (x.co != null ? x.co : (x.f.cochera === 1 || (x.f.cochera === 2 && S.state.useDesc)) ? 1 : x.f.cochera === -1 ? 0 : null);
const RANGES = {
  am: { label: 'Ambientes', opts: [1, 2, 3, 4, 5, 6], fmt: v => (v === 1 ? '1 (mono)' : String(v)), get: x => x.am },
  do: { label: 'Dormitorios', opts: [0, 1, 2, 3, 4, 5], get: x => x.do },
  ba: { label: 'Baños', opts: [1, 2, 3, 4], get: x => x.ba },
  co: { label: 'Cocheras', opts: [0, 1, 2, 3], get: cocheras },
};
const distM = (a, b, c, d) => { const r = Math.PI / 180, x = (d - b) * r * Math.cos((a + c) / 2 * r), y = (c - a) * r; return Math.hypot(x, y) * 6371000; };
const fmtDist = m => (m >= 1000 ? `${String(+(m / 1000).toFixed(1)).replace('.', ',')} km` : `${Math.round(m)} m`);

// ----------------------------------------------------------------------------
// Carga de datos
// ----------------------------------------------------------------------------
let listingsAhead = null;  // la lista pedida de antemano, mientras se prepara el resto

async function boot() {
  // La lista y el perfil se piden ya, junto con los datos generales (no dependen entre sí)
  listingsAhead = J().lista().catch(() => null);
  const yo = window.Jacaranda.sesion;
  const profileAhead = J().cargarPerfil(yo.perfil, yo.nombre);
  profileAhead.catch(() => {});  // si falla, lo informa loadProfile
  try {
    S.meta = await J().meta();
    diaDeLaBusqueda();
  } catch (e) {
    $('#list').innerHTML = `<div class="empty"><h3>No se pudieron leer los datos</h3><p>${esc(e.message)}</p></div>`;
    return;
  }
  // Cada persona tiene su perfil: sus filtros, favoritos y notas
  if (!(await loadProfile(yo.perfil, yo.nombre, profileAhead))) return;
  initFiltersPanel();
  enCelular.addEventListener('change', initFiltersPanel);
  initGutters();
  wireUI();
  wireExtras();
  addEventListener('jacaranda:tema', restyleMap);
  // Al volver a la pestaña se fija si hay novedades (y si hay una versión nueva de la página)
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') { pollStatus(); checkCode(); } });
  setTimeout(checkCode, 5000);
  setInterval(checkCode, 15 * 60000);
  try {
    await loadData();
  } catch (e) {
    $('#list').innerHTML = `<div class="empty"><h3>No se pudo cargar la lista</h3><p>Se reintenta sola en unos segundos.</p></div>`;
  }
  updateStatus();
  pollStatus();
  // Si GitHub no lanzó la búsqueda de todos los días, la pide la página
  J().buscarSiFalta().then(ok => {
    if (!ok) return;
    S.searchAsked = true;  // (la búsqueda lee los favoritos de Zonaprop al empezar: no hace falta pedirlos aparte)
    toast('Empezó la búsqueda de todos los días, que todavía no se había hecho.');
    pollStatus();
  }).catch(() => {});
  // Lo que pide la dirección: una ficha, Favoritos o los filtros de un link (rutas.js). ?recorrido (desde Ayuda) lo
  // muestra; si no, la primera vez, el asistente o el recorrido.
  const recorrido = new URLSearchParams(location.search).has('recorrido');
  await rutaInicial();
  if (S.avisoLink) toast(S.avisoLink, 7000);
  avisoDelToken();
  if (recorrido) startTour();
  else if (rutaDe().vista === 'buscar' && !S.filtrosDelLink && !maybeStartWizard()) maybeStartTour();
  setTimeout(zpOnOpen, 5000);
}

// Lee el perfil de quien entró (si todavía no existe, lo crea vacío). Devuelve false si no se pudo.
// ahead: el pedido del perfil, si ya se hizo.
async function loadProfile(clave, nombre, ahead = null) {
  let perfil;
  try {
    perfil = await (ahead || J().cargarPerfil(clave, nombre));
  } catch (e) {
    $('#list').innerHTML = `<div class="empty"><h3>No se pudo leer tu perfil</h3><p>${esc(e.message)}</p></div>`;
    return false;
  }
  S.profile = perfil.nombre;
  const st = filtrosDeLaDireccion(normalizeState(perfil.estado));  // un link con filtros manda (rutas.js)
  S.state = st;
  if (S.filtrosDelLink) saveState();
  try { S.seen = new Set(JSON.parse(store('vistos:' + S.profile) || '[]')); } catch (e) { S.seen = new Set(); }
  S.marks = perfil.marcas;
  S.zp = perfil.zonaprop;  // qué favoritos de Zonaprop ya se pasaron a este perfil
  $('#q').value = st.q || '';
  if (st.q) await runSearch(st.q);
  return true;
}

function normalizeState(saved) {
  const st = defaultState();
  Object.assign(st, saved || {});
  st.price = Object.assign({ min: null, max: null }, saved?.price || {});
  st.supc = Object.assign({ min: null, max: null }, saved?.supc || {});
  st.supt = Object.assign({ min: null, max: null }, saved?.supt || {});
  st.antig = Object.assign({ min: null, max: null }, saved?.antig || {});
  st.tri = saved?.tri || {};
  st.open = saved?.v >= 2 ? (saved.open || {}) : {};
  st.rng = Object.assign(defaultState().rng, saved?.rng || {});
  st.compare = Array.isArray(saved?.compare) ? saved.compare : [];
  // antes era una casilla: "Ocultar los que dicen reservado o vendido"
  if ('hideSold' in st) { if (st.hideSold) st.sold = 'hide'; delete st.hideSold; }
  if (!['show', 'hide', 'only'].includes(st.sold)) st.sold = 'show';
  for (const k of ['sort', 'sort2']) st[k] = SORT_ALIAS[st[k]] || st[k];
  if (!(saved?.v >= 2)) {  // versión anterior: "sin dato" contaba como cumple (por eso aparecían falsos "A estrenar")
    st.unknown = false;
    st.v = 2;
    const POZO = 'an:En pozo o en construcción';
    for (const [k, v] of Object.entries(st.tri)) {
      if (!k.startsWith('eo:')) continue;
      if (k === 'eo:Terminado') { if (v === 2 && !st.tri[POZO]) st.tri[POZO] = -1; }
      else if (v && !st.tri[POZO]) st.tri[POZO] = v;
      delete st.tri[k];
    }
  }
  // Migración desde la versión anterior: ambientes/dormitorios/baños como fichas -> rangos; barrios del portal -> zonas
  for (const [k, v] of Object.entries(st.tri)) {
    const [dim, val] = [k.slice(0, k.indexOf(':')), k.slice(k.indexOf(':') + 1)];
    if (['am', 'do', 'ba', 'co'].includes(dim)) {
      const n = parseInt(val, 10);
      if (v === 2 && !isNaN(n)) {
        const r = st.rng[dim];
        r.min = r.min == null ? n : Math.min(r.min, n);
        r.max = /\+|más/.test(val) ? null : (r.max == null ? n : Math.max(r.max, n));
      }
      delete st.tri[k];
    } else if (dim === 'b' && ['Barrio Norte'].includes(val)) {
      st.tri['zo:' + val] = v;
      delete st.tri[k];
    }
  }
  if (st.marks === 'fav') st.marks = 'all';  // "Mostrar: favoritos" pasó al botón ♥ Favoritos de arriba
  // Mis filtros: antes había uno solo (preset); ahora, varios con nombre
  if (st.preset && !st.presets?.length) st.presets = [{ id: newPresetId(), name: 'Mis filtros', at: st.presetAt || todayISO(), f: st.preset }];
  delete st.preset;
  delete st.presetAt;
  st.mapa = { ...mapaNuevo(), ...st.mapa };
  if (st.mapLayers) {  // las capas del mapa de antes, una por una
    const viejas = st.mapLayers, prendida = { transporte: ['transporte'], escuelas: ['escuelas'], agua: ['riesgo', 'anegamiento', 'arroyos'], ruido: ['ruido_diurno', 'ruido_nocturno', 'boliches'], seguridad: ['delitos'], limites: ['barrios', 'comunas'] };
    st.mapa.capas = Object.keys(prendida).filter(k => prendida[k].some(v => viejas[v]));
    if (viejas.base === 'Satélite') st.mapa.base = 'Satélite';
    delete st.mapLayers;
  }
  st.presets = (Array.isArray(st.presets) ? st.presets : []).filter(p => p && p.f && typeof p.name === 'string');
  return st;
}

// Los dos selectores del orden: en el segundo no se ofrece el mismo que en el primero
function syncSort() {
  const s1 = $('#sort'), s2 = $('#sort2');
  s1.value = S.state.sort;
  if (S.state.sort2 === S.state.sort) S.state.sort2 = '';
  for (const o of s2.options) o.hidden = !!o.value && o.value === S.state.sort;
  s2.value = S.state.sort2 || '';
  s2.classList.toggle('on', !!S.state.sort2);
}
