'use strict';

// Los últimos errores de la página, para el diagnóstico de Ajustes ("Si algo no anda")
const ERRS = [];
const keepError = (msg, where = '') => { ERRS.push({ at: new Date().toISOString().slice(0, 19), msg: String(msg).slice(0, 300), where }); ERRS.splice(0, ERRS.length - 10); };
addEventListener('error', e => { if (e.message) keepError(e.message, `${(e.filename || '').split('/').pop()}:${e.lineno || ''}`); });
addEventListener('unhandledrejection', e => keepError(e.reason?.message || e.reason || 'promesa rechazada'));

// ----------------------------------------------------------------------------
// Utilidades
// ----------------------------------------------------------------------------
const $ = (s, el = document) => el.querySelector(s);
const $$ = (s, el = document) => [...el.querySelectorAll(s)];
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const mapVisible = () => { const el = S.map?.getContainer(); return !!el && el.offsetWidth > 0 && el.offsetHeight > 0; };
const mapShown = () => !!S.map && S.state.view !== 'list' && mapVisible();
// Enlaces y fotos que vienen de afuera: solo direcciones web comunes (nunca "javascript:" u otros esquemas)
const safeUrl = u => (/^https?:\/\//i.test(u || '') ? u : '#');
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
const NUM = new Intl.NumberFormat('es-AR', { maximumFractionDigits: 0 });  // uno solo: crearlo en cada número es lento
const fmt = n => (n == null || isNaN(n) ? '' : NUM.format(Math.round(n)));
const debounce = (fn, ms) => { let t; return (...a) => { clearTimeout(t); t = setTimeout(() => fn(...a), ms); }; };
// Fechas "AAAA-MM-DD" en la hora de acá (toISOString da la de Greenwich: después de las 21 h ya era mañana)
const isoDate = d => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const todayISO = () => isoDate(new Date());
const daysAgoISO = n => { const d = new Date(); d.setDate(d.getDate() - n); return isoDate(d); };
const dmy = iso => iso.slice(0, 10).split('-').reverse().join('/');
// Días de calendario entre una fecha "AAAA-MM-DD" y hoy (ayer = 1, aunque hayan pasado menos de 24 horas).
const daysSince = iso => {
  if (!iso) return 9999;
  const [y, m, d] = iso.slice(0, 10).split('-').map(Number), t = new Date();
  return Math.round((new Date(t.getFullYear(), t.getMonth(), t.getDate()) - new Date(y, m - 1, d)) / 86400000);
};

// Los datos están en GitHub (js/datos.js): se usan después de entrar con usuario y contraseña.
const J = () => window.Jacaranda.datos;

// Hace algo que puede fallar sin tirar error: devuelve { ok, error } (y lo que devuelva la tarea)
async function attempt(task) {
  try {
    return { ...(await task()), ok: true };
  } catch (e) {
    return { ok: false, error: e?.message || 'No hay conexión con GitHub' };
  }
}

function toast(msg, ms = 3200) {
  const t = $('#toast');
  t.textContent = msg;
  t.classList.add('show');
  clearTimeout(toast._t);
  toast._t = setTimeout(() => t.classList.remove('show'), ms);
}

// ----------------------------------------------------------------------------
// Versión nueva de la página. Suele quedar abierta días enteros: cada tanto se fija si se publicó una versión nueva
// de sus archivos y, si hay, ofrece recargarla (bajándolos de nuevo: si no, el navegador usaría los que guardó).
// ----------------------------------------------------------------------------
const codeFiles = () => [...new Set([...document.querySelectorAll('script[src], link[rel=stylesheet], link[rel=modulepreload]')]
  .map(e => e.src || e.href).filter(u => u.startsWith(location.origin) && /\/(js|css)\//.test(u)))];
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

function store(k, v) { try { if (v === undefined) return localStorage.getItem(k); localStorage.setItem(k, v); } catch (e) { return null; } }

// ----------------------------------------------------------------------------
// Modo claro / oscuro: "auto" sigue a la compu. Se guarda en este navegador (index.html lo aplica antes de pintar).
// ----------------------------------------------------------------------------
const THEMES = [['auto', 'Automático (como la compu)'], ['light', 'Claro'], ['dark', 'Oscuro']];
const darkMQ = window.matchMedia ? window.matchMedia('(prefers-color-scheme: dark)') : null;
const themePref = () => store('tema') || 'auto';
const isDark = () => document.documentElement.dataset.theme === 'dark';
const ICON_MOON = '<svg viewBox="0 0 20 20" aria-hidden="true"><path d="M16.5 12.3A7 7 0 0 1 7.7 3.5a7 7 0 1 0 8.8 8.8z"/></svg>';
const ICON_SUN = '<svg viewBox="0 0 20 20" aria-hidden="true"><circle cx="10" cy="10" r="3.6"/><path d="M10 1.8v2M10 16.2v2M1.8 10h2M16.2 10h2M4.2 4.2l1.4 1.4M14.4 14.4l1.4 1.4M4.2 15.8l1.4-1.4M14.4 5.6l1.4-1.4"/></svg>';
function applyTheme(pref = themePref()) {
  const dark = pref === 'dark' || (pref === 'auto' && !!darkMQ?.matches);
  document.documentElement.dataset.theme = dark ? 'dark' : 'light';
  const b = document.getElementById('themeBtn');
  if (b) {
    b.innerHTML = dark ? ICON_SUN : ICON_MOON;
    b.title = dark ? 'Pasar a modo claro' : 'Pasar a modo oscuro';
    b.setAttribute('aria-label', b.title);
  }
  S.pal = null;
  if (S.map) restyleMap();
}
function setTheme(pref) { store('tema', pref); applyTheme(pref); }
darkMQ?.addEventListener?.('change', () => { if (themePref() === 'auto') applyTheme(); });

// En modo oscuro el mapa de calles se oscurece con un filtro (la foto satelital no)
const updateMapDim = () => $('#map').classList.toggle('map-dim', (S.state?.mapLayers?.base || 'Calles') !== 'Satélite');
// Cambió el modo claro/oscuro: los puntos y los límites toman los colores nuevos
function restyleMap() {
  updateMapDim();
  S.points?.restyle();
  updateHot();
  S.geoLayers?.comunas.eachLayer(l => l.setStyle?.({ color: pal().base }));
}

// ----------------------------------------------------------------------------
// Estado
// ----------------------------------------------------------------------------
const S = {
  meta: null, items: [], byId: new Map(), marks: {}, profile: null, state: null,
  searchIds: null, filtered: [], evals: new Map(), shown: 0, selected: null,
  map: null, points: null, hot: null, hoverId: null, counts: {}, version: null, running: false, seen: new Set(),
};

function defaultState() {
  return {
    price: { min: null, max: null }, m2max: null, expmax: null,
    supc: { min: null, max: null }, supt: { min: null, max: null }, antig: { min: null, max: null },
    tri: {}, pub: 0, onlyNew: false, onlyDrop: false, marks: 'all', hideDiscarded: true,
    unknown: false, useDesc: true, sort: 'score', sort2: '', view: 'split', q: '', inBounds: false,
    rng: { am: { min: null, max: null }, do: { min: null, max: null }, ba: { min: null, max: null }, co: { min: null, max: null } },
    noPrice: 'show', near: null, nearR: 800, pubFrom: null, compare: [], v: 2,
    onlyDeal: false, hideOdd: false, sold: 'show', avoidFlood: false, maxNoise: null, noBoliche: false, maxCrime: null, cercaR: 500,
    open: {}, presets: [],
  };
}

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
  } catch (e) {
    $('#list').innerHTML = `<div class="empty"><h3>No se pudieron leer los datos</h3><p>${esc(e.message)}</p></div>`;
    return;
  }
  document.title = S.meta.nombre;
  $('#appName').textContent = S.meta.nombre;
  // Cada persona tiene su perfil: sus filtros, favoritos y notas
  $('#whoBtn').textContent = yo.nombre;
  if (!(await loadProfile(yo.perfil, yo.nombre, profileAhead))) return;
  setFiltersHidden(!!store('filtrosOcultos'));
  initMap();
  initGutters();
  wireUI();
  wireExtras();
  wireHelp();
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
  if (!maybeStartWizard()) maybeStartTour();
  setTimeout(loadSched, 4000);  // para que Ajustes ya lo tenga al abrirse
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
  const st = normalizeState(perfil.estado);
  S.state = st;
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

// ----------------------------------------------------------------------------
// Mis filtros: juegos de filtros guardados con nombre, para volver a ellos con un clic. Cada perfil tiene los suyos.
// ----------------------------------------------------------------------------
const PRESET_SKIP = ['view', 'open', 'compare', 'mapLayers', 'preset', 'presetAt', 'presets', 'v', 'q', 'inBounds', 'wiz'];
const PRESET_MAX = 20;
const presetOf = st => Object.fromEntries(Object.entries(st).filter(([k]) => !PRESET_SKIP.includes(k))
  .map(([k, v]) => [k, k === 'sort' || k === 'sort2' ? SORT_ALIAS[v] || v : JSON.parse(JSON.stringify(v ?? null))]));
// Comparación que no depende del orden de las claves ni de vacíos (null, 0, false): "sin filtro" de varias formas
const stableStr = v => (v && typeof v === 'object' ? (Array.isArray(v) ? `[${v.map(stableStr)}]`
  : `{${Object.keys(v).sort().filter(k => ![null, undefined, 0, false, ''].includes(v[k])).map(k => `${k}:${stableStr(v[k])}`)}}`) : JSON.stringify(v ?? null));
const presetKey = f => stableStr(presetOf(Object.assign(defaultState(), f)));
// El guardado que coincide con los filtros de ahora (o undefined)
function currentPreset() {
  const now = stableStr(presetOf(S.state));
  return S.state.presets.find(p => presetKey(p.f) === now);
}
const newPresetId = () => 'p' + Date.now().toString(36) + Math.random().toString(36).slice(2, 5);
// Un nombre para los filtros de ahora: dónde, tamaño y precio ("Palermo, Belgrano · 2 a 3 amb. · hasta USD 115.000")
function suggestPresetName() {
  const parts = ['barrios', 'tamano', 'precio'].map(g => groupSummary(g)).filter(Boolean);
  let name = parts.join(' · ');
  if (name.length > 60) name = name.slice(0, 59).replace(/[\s·,]+\S*$/, '') + '…';
  if (name && !S.state.presets.some(p => p.name === name)) return name;
  let n = S.state.presets.length + 1;
  while (S.state.presets.some(p => p.name === `Mis filtros ${n}`)) n++;
  return S.state.presets.length ? `Mis filtros ${n}` : 'Mis filtros';
}

// Guarda los filtros de ahora con un nombre (si ya hay uno con ese nombre, lo reemplaza)
function savePreset(name) {
  name = String(name || '').trim().slice(0, 80) || suggestPresetName();
  const list = S.state.presets, old = list.find(p => p.name.toLowerCase() === name.toLowerCase());
  if (!old && list.length >= PRESET_MAX) { toast(`Ya tenés ${PRESET_MAX} guardados: borrá alguno antes de guardar otro`, 5000); return false; }
  const p = { id: old?.id || newPresetId(), name, at: todayISO(), f: presetOf(S.state) };
  if (old) list[list.indexOf(old)] = p; else list.push(p);
  saveState();
  renderPresetMenu(true);
  toast(old ? `Listo: “${name}” ahora tiene los filtros de ahora` : `Listo: guardado como “${name}”. Para volver: “Mis filtros”`, 5000);
  return true;
}

function loadPreset(id) {
  const st = S.state, p = st.presets.find(x => x.id === id);
  if (!p) return;
  const keep = Object.fromEntries(PRESET_SKIP.filter(k => k in st && k !== 'q' && k !== 'inBounds').map(k => [k, st[k]]));
  S.state = normalizeState(Object.assign({}, JSON.parse(JSON.stringify(p.f)), keep, { v: st.v }));
  S.searchIds = null;
  $('#q').value = '';
  if ($('#inBounds')) $('#inBounds').checked = false;
  S.favView = false;
  syncSort();
  renderFilters();
  renderNear();
  saveState();
  refresh();
  renderPresetMenu(true);
  toast(`Volviste a “${p.name}”`);
}

function renamePreset(id, name) {
  const list = S.state.presets, p = list.find(x => x.id === id);
  name = String(name || '').trim().slice(0, 80);
  if (!p || !name || name === p.name) return;
  if (list.some(x => x !== p && x.name.toLowerCase() === name.toLowerCase())) { toast(`Ya hay uno que se llama “${name}”`, 4000); return; }
  p.name = name;
  saveState();
}

function deletePreset(id) {
  const p = S.state.presets.find(x => x.id === id);
  if (!p || !confirm(`¿Borrar “${p.name}”? Los filtros de ahora no cambian.`)) return;
  S.state.presets = S.state.presets.filter(x => x !== p);
  saveState();
  renderPresetMenu(true);
  toast(`“${p.name}” borrado`);
}

// El menú: los guardados (tocar uno vuelve a él) y un casillero para guardar los de ahora. Se arma de nuevo al
// abrirlo; mientras está abierto, no (se perdería lo que se está escribiendo), salvo después de un cambio en él.
function renderPresetMenu(force = false) {
  const menu = $('#presetMenu'), cur = currentPreset();
  const sum = menu.querySelector('summary');
  sum.textContent = cur ? cur.name : 'Mis filtros';
  sum.title = cur ? `Estás usando “${cur.name}”` : 'Guardar tus filtros o volver a ellos';
  sum.classList.toggle('on', !!cur);
  if (menu.open && !force) return;
  const list = S.state.presets;
  const rows = list.map(p => `<li class="pm-row${p === cur ? ' on' : ''}" data-pid="${esc(p.id)}">
      <button class="pm-name" data-preset="load" title="${p === cur ? 'Estás usando estos filtros' : `Volver a estos filtros (guardados el ${dmy(p.at).slice(0, 5)})`}"${p === cur ? ' aria-current="true"' : ''}>${p === cur ? '<span aria-hidden="true">✓ </span>' : ''}${esc(p.name)}</button>
      <button class="icon pm-act" data-keep data-preset="rename" aria-label="Cambiar el nombre de “${esc(p.name)}”" title="Cambiar el nombre">✎</button>
      <button class="icon pm-act" data-keep data-preset="update" aria-label="Guardar en “${esc(p.name)}” los filtros de ahora" title="Guardar acá los filtros de ahora"${p === cur ? ' disabled' : ''}>↻</button>
      <button class="icon pm-act" data-keep data-preset="del" aria-label="Borrar “${esc(p.name)}”" title="Borrar">×</button>
    </li>`).join('');
  menu.querySelector('.menu-pop').innerHTML = `
    ${list.length ? `<ul class="pm-list">${rows}</ul>` : '<p class="hint">Todavía no guardaste ninguno.</p>'}
    <form class="pm-save" data-preset-form>
      <label for="presetName">${cur ? 'Guardar una copia como' : 'Guardar los filtros de ahora como'}</label>
      <div><input type="text" id="presetName" maxlength="80" value="${esc(suggestPresetName())}" autocomplete="off"><button class="primary small" type="submit" data-keep>Guardar</button></div>
    </form>
    <p class="hint">Cada perfil guarda los suyos. “Limpiar” no los borra.</p>`;
}

// Cambiar el nombre en el lugar: el botón se vuelve un casillero (Enter o salir de él guarda; Escape, no)
function startRename(row) {
  const p = S.state.presets.find(x => x.id === row.dataset.pid);
  if (!p) return;
  const btn = row.querySelector('.pm-name'), inp = document.createElement('input');
  Object.assign(inp, { type: 'text', value: p.name, maxLength: 80, className: 'pm-edit' });
  inp.setAttribute('aria-label', 'Nombre');
  let done = false;
  const finish = ok => {
    if (done) return;
    done = true;
    if (ok) renamePreset(p.id, inp.value);
    renderPresetMenu(true);
    $('#presetMenu').querySelector(`[data-pid="${CSS.escape(p.id)}"] .pm-name`)?.focus();
  };
  inp.addEventListener('keydown', e => {
    if (e.key === 'Enter') { e.preventDefault(); finish(true); }
    else if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); finish(false); }
  });
  inp.addEventListener('blur', () => finish(true));
  btn.replaceWith(inp);
  inp.focus();
  inp.select();
}

// Se guarda el estado del perfil del momento (js/datos.js lo sube a GitHub unos segundos después del último cambio).
const saveState = () => J().guardarEstado(S.profile, JSON.parse(JSON.stringify(S.state)));

// La lista llega compacta (ver build_clusters en server.py): sin datos vacíos, las características por número y
// sin "u" ni "fs" cuando se deducen. Se completa una sola vez al cargar.
function expandItems(items) {
  const keys = S.meta.features.map(f => f.key);
  for (const x of items) {
    x.u ||= [x.id];
    x.fs = x.ft.slice(0, 10);
    const ph = x.ph || [];  // fotos: si el primero termina en "/", es la parte común de las demás
    x.ph = ph.length > 1 && ph[0].endsWith('/') ? ph.slice(1).map(p => ph[0] + p) : ph;
    const f = x.f;
    x.f = {};
    if (f) for (const i in f) x.f[keys[i] ?? i] = f[i];
  }
  return items;
}

async function loadData(keepScroll = false) {
  if (!keepScroll) $('#statusText').textContent = 'Cargando avisos…';
  const ahead = listingsAhead;
  listingsAhead = null;
  const data = (ahead && await ahead) || await J().lista();
  S.version = data.version;
  S.ent = data.entorno || {};
  const all = expandItems(data.items || []);
  S.items = all.filter(x => !x.gn);
  S.goneFavs = all.filter(x => x.gn);  // favoritos que ya no están publicados: solo en la vista de favoritos
  for (const x of S.goneFavs) { x._q = []; x._sk = []; }
  S.byId = new Map(all.map(x => [x.id, x]));
  S.byUid = new Map(all.flatMap(x => x.u.map(u => [u, x])));  // aviso de un portal → departamento
  syncZonaprop();
  renderZp();
  S.favN = null;
  S.envData = S.envInfo = null;  // las capas del entorno pueden haberse actualizado
  analyze();
  resetMarkers();
  computeCounts();
  renderFilters();
  applyView();
  refresh(keepScroll);
}

function computeCounts() {
  const c = {};
  for (const k of Object.keys(DIMS)) c[k] = {};
  c.f = {};
  const dims = Object.entries(DIMS), desc = S.state.useDesc;
  const inc = (o, v) => { if (v != null) o[v] = (o[v] || 0) + 1; };
  for (const x of S.items) {
    for (const [k, d] of dims) {
      const v = d.get(x);
      if (Array.isArray(v)) for (const vv of v) inc(c[k], vv); else inc(c[k], v);
    }
    for (const k in x.f) { const v = x.f[k]; if (v === 1 || (v === 2 && desc)) inc(c.f, k); }
  }
  S.counts = c;
}

// ----------------------------------------------------------------------------
// Datos para revisar y comparación con departamentos parecidos
// ----------------------------------------------------------------------------
// median() está en ayuda.js
const DEAL = -15;           // % por debajo de los parecidos para mostrar "más barato que parecidos"
const MIN_PARECIDOS = 8;    // con menos, la comparación no dice mucho
const ambGroup = x => (x.am == null ? null : Math.min(x.am, 4));
const AMB_TXT = { 1: 'monoambientes', 2: 'de 2 ambientes', 3: 'de 3 ambientes', 4: 'de 4 ambientes o más' };
const antGroup = x => (enObra(x) || x.an === 0 ? 'nuevo' : x.an == null ? null : x.an <= 20 ? 'reciente' : x.an <= 50 ? 'medio' : 'viejo');
const ANT_TXT = { nuevo: 'a estrenar o en obra', reciente: 'de hasta 20 años', medio: 'de 21 a 50 años', viejo: 'de más de 50 años' };

// Datos del aviso que conviene mirar dos veces antes de entusiasmarse.
// ref: valor del medio del USD/m² de departamentos parecidos (ver analyze).
function oddData(x, ref) {
  const q = [], sup = x.sc || x.st;
  if (x.mo === 'dudosa') q.push('El aviso dice que el precio está en pesos, pero el número parece en dólares (así lo tomamos).');
  if (x.aq && !x.aq[1]) q.push('El precio publicado es solo el anticipo y el aviso no dice el total.');
  if (x.alq) q.push('El título dice “alquiler”: puede ser un error del aviso o que se venda con inquilino.');
  if (x._ant) q.push(`Pozo a USD ${fmt(x.m2)} por m², menos de la mitad de lo común en ${x.b} (USD ${fmt(x._ant)}): el precio parece ser solo el anticipo.`);
  else if (x.p && !x.aq && x.p < 20000) q.push(`Precio muy bajo para un departamento (USD ${fmt(x.p)}).`);
  if (x.m2 && ref && !x._ant) {
    if (x.m2 < ref.med * 0.45) q.push(`USD ${fmt(x.m2)} por m² es menos de la mitad de lo que piden otros parecidos en ${x.b} (USD ${fmt(ref.med)}): revisá el precio y la superficie.`);
    else if (x.m2 > ref.med * 2.2) q.push(`USD ${fmt(x.m2)} por m² es más del doble de lo que piden otros parecidos en ${x.b} (USD ${fmt(ref.med)}): revisá el precio y la superficie.`);
  }
  if (sup && sup < 15) q.push(`Superficie muy chica (${fmt(sup)} m²).`);
  else if (sup && x.am >= 2 && sup / x.am < 9) q.push(`${fmt(sup)} m² es poco para ${x.am} ambientes.`);
  if (x.am && x.do != null && (x.do > x.am || (x.do === x.am && x.am >= 2)) && !/dependencia|dep\.? de serv/i.test(x.t)) {
    q.push(`Dice ${x.do} dormitorios y ${x.am} ambientes; los ambientes cuentan también el living, así que tendrían que ser más.`);
  }
  if (x.am && x.ba && x.ba > x.am) q.push(`Tiene más baños (${x.ba}) que ambientes (${x.am}).`);
  if (x.ex != null) {
    if (x.ex < 10000) q.push(`Expensas demasiado bajas ($ ${fmt(x.ex)}): quizás estén mal cargadas.`);
    else if (sup && x.ex / sup > 20000) q.push(`Expensas muy altas para ${fmt(sup)} m² ($ ${fmt(x.ex)}).`);
  }
  if (x.an != null && x.an > 130) q.push(`Antigüedad poco creíble (${x.an} años).`);
  return q;
}

// Parecidos: mismo barrio, ambientes y antigüedad; si no alcanzan, mismo barrio y ambientes; si no, el barrio.
const simKeys = x => { const a = ambGroup(x), g = antGroup(x); return [a != null && g ? `${x.b}|${a}|${g}` : null, a != null ? `${x.b}|${a}` : null, x.b]; };

// Valor del medio de USD/m² entre los parecidos, o null si hay pocos (para contar si alcanzan no se cuenta a sí mismo;
// el medio sí lo incluye: con 8 o más casi no cambia y así se calcula una sola vez por grupo).
function similar(x, groups, meds, inside) {
  const ks = x._sk || simKeys(x);
  for (let lvl = 0; lvl < ks.length; lvl++) {
    const arr = ks[lvl] && groups.get(ks[lvl]);
    const n = arr ? arr.length - (inside ? 1 : 0) : 0;
    if (n < MIN_PARECIDOS) continue;
    let med = meds.get(ks[lvl]);
    if (med == null) meds.set(ks[lvl], med = median(arr));
    return { med: Math.round(med), n, lvl, k: ks[lvl], am: ambGroup(x), ag: antGroup(x) };
  }
  return null;
}

function analyze() {
  const push = (m, k, v) => { const a = m.get(k); if (a) a.push(v); else m.set(k, [v]); };
  const grouped = ok => {
    const g = new Map();
    for (const x of S.items) if (ok(x)) for (const k of x._sk) if (k) push(g, k, x.m2);
    return g;
  };
  for (const x of S.items) x._sk = simKeys(x);  // grupos de "parecidos" (barrio, ambientes, antigüedad)
  // 0) pozos con un precio por m² de menos de la mitad del barrio: casi seguro publican solo el anticipo sin decirlo
  //    (x._ant: lo común en el barrio). No cuentan para comparar.
  const byBarrio = new Map();
  for (const x of S.items) if (x.m2 && x.b && !x.alq && !x.aq) push(byBarrio, x.b, x.m2);
  const barrioMed = new Map([...byBarrio].map(([b, a]) => [b, a.length >= MIN_PARECIDOS ? Math.round(median(a)) : null]));
  for (const x of S.items) {
    const med = x.m2 && x.b ? barrioMed.get(x.b) : null;
    x._ant = med && (enObra(x) || pozoDudoso(x)) && !x.aq && x.m2 < med * 0.45 ? med : 0;
  }
  // 1) con todos los avisos con precio por m², para detectar valores fuera de escala
  const base = comparable;
  const all = grouped(base), allMeds = new Map();
  for (const x of S.items) x._q = oddData(x, x.m2 && x.b ? similar(x, all, allMeds, base(x)) : null);
  S.envReady = S.items.some(x => x.rd || x.rh || x.sa || x.bo || x.tp || x.dl);
  // 2) sin los que tienen datos raros, para la comparación que se muestra
  const usable = x => base(x) && !x._q.length;
  const clean = grouped(usable), meds = new Map();
  S.simGroups = clean;  // para la escala de precio de la ficha (simStats) y "Ver los parecidos"
  S.simSorted = new Map();
  for (const x of S.items) {
    const c = x.m2 && x.b && !x._q.length ? similar(x, clean, meds, usable(x)) : null;
    x._c = c && Object.assign(c, { d: Math.round((x.m2 / c.med - 1) * 100) });
  }
}

// Los que cuentan para comparar precios: con precio por m² y barrio, sin anticipos ni "alquiler" en el título
const comparable = x => !!(x.m2 && x.b && !x.alq && !x.aq && !x._ant);

// El precio por m² de los parecidos de un grupo: los cortes del 10, 25, 50, 75 y 90 % (de menor a mayor)
function simStats(k) {
  let a = S.simSorted?.get(k);
  if (!a) {
    a = [...(S.simGroups?.get(k) || [])].sort((p, q) => p - q);
    S.simSorted?.set(k, a);
  }
  if (!a.length) return null;
  const at = f => a[Math.min(a.length - 1, Math.max(0, Math.round(f * (a.length - 1))))];
  return { n: a.length, p10: at(0.1), p25: at(0.25), p50: at(0.5), p75: at(0.75), p90: at(0.9) };
}

// La escala de la ficha: dónde cae el precio por m² entre el de los parecidos (la franja es la mitad del medio)
function priceScaleHTML(x) {
  const st = x._c && x.m2 ? simStats(x._c.k) : null;
  if (!st) return '';
  const lo = Math.min(st.p10, x.m2) * 0.97, hi = Math.max(st.p90, x.m2) * 1.03;
  const pos = v => `${Math.round(((v - lo) / (hi - lo)) * 1000) / 10}%`;
  const d = x._c.d, word = d <= DEAL ? 'barato' : d >= -DEAL ? 'caro' : 'habitual';
  const vs = d === 0 ? 'igual que el del medio' : `${Math.abs(d)} % ${d < 0 ? 'menos' : 'más'} que el del medio`;
  const label = `Precio por m² comparado con ${fmt(x._c.n)} parecidos: la mitad pide entre USD ${fmt(st.p25)} y USD ${fmt(st.p75)}; este pide USD ${fmt(x.m2)}, ${vs}.`;
  return `<div class="pscale ${word}" role="img" aria-label="${esc(label)}">
      <div class="ps-track"><span class="ps-mid" style="left:${pos(st.p25)};width:calc(${pos(st.p75)} - ${pos(st.p25)})"></span><span class="ps-med" style="left:${pos(st.p50)}"></span><span class="ps-dot" style="left:${pos(x.m2)}"></span></div>
      <div class="ps-ends" aria-hidden="true"><span>Más barato</span><span>Más caro</span></div>
      <p class="ps-txt" aria-hidden="true">Este: <b>USD ${fmt(x.m2)}/m²</b>, ${vs}. La mitad de los ${fmt(x._c.n)} parecidos pide entre USD ${fmt(st.p25)} y USD ${fmt(st.p75)}.</p>
    </div>`;
}

// Los parecidos con los que se compara un departamento (los mismos que usa la escala)
function similarItems(x) {
  if (!x._c) return [];
  const lvl = x._c.lvl, k = x._c.k;
  return S.items.filter(y => y._sk?.[lvl] === k && comparable(y) && !y._q.length);
}

// "Ver los parecidos": la lista muestra solo esos (sin los filtros), de más barato a más caro por m²
function showSimilar(id) {
  const x = S.byId.get(id), items = x ? similarItems(x) : [];
  if (!items.length) return;
  const c = x._c, kind = c.lvl === 2 ? 'departamentos' : c.am === 1 ? 'monoambientes' : `departamentos ${AMB_TXT[c.am]}`;
  S.simView = { ids: new Set(items.map(y => y.id)), of: x.id, label: `${c.lvl === 0 ? `${kind} ${ANT_TXT[c.ag]}` : kind} en ${x.b}` };
  S.favView = false;
  closeDetail();
  refresh();
}

const isDeal = x => !!(x._c && x._c.d <= DEAL);
const dealLabel = x => `${Math.abs(x._c.d)} % más barato que parecidos`;
function dealText(x) {
  const c = x._c;
  if (!c) return '';
  const kind = c.lvl === 2 ? 'departamentos' : c.am === 1 ? 'monoambientes' : `departamentos ${AMB_TXT[c.am]}`;
  const who = c.lvl === 0 ? `${kind} ${ANT_TXT[c.ag]}` : kind;
  const vs = c.d === 0 ? 'lo mismo que la mitad' : `${Math.abs(c.d)} % ${c.d < 0 ? 'menos' : 'más'}`;
  return `En ${x.b} hay ${fmt(c.n)} ${who}: la mitad pide menos de USD ${fmt(c.med)} por m² y la otra mitad, más. `
    + `Este pide USD ${fmt(x.m2)} por m², ${vs}.`;
}

// El precio: "USD 55.000", "≈ USD 64.400" (total estimado) o lo que publica el aviso.
function priceHTML(x) {
  if (x.p) return `${x.aq && x.aq[1] === 'e' ? '≈ ' : ''}USD ${fmt(x.p)}`;
  if (x.pc && x.pc[0]) return `${x.pc[1] === 'ARS' || x.pc[1] === '$' ? '$' : esc(x.pc[1])} ${fmt(x.pc[0])}`;
  return 'Precio a consultar';
}

// Aclaración del precio: pozos que publican el anticipo, precios en pesos.
function priceNote(x) {
  if (x.aq) {
    // lo que publica el aviso: el anticipo, y las cuotas si las dice ("USD 110.000 + 24 cuotas de USD 5.400")
    const a = `USD ${fmt(x.aq[0])}${x.aq[2] ? ` + ${esc(x.aq[2])}` : ''}`;
    if (!x.aq[1]) return `<div class="pnote warn">Es solo el anticipo (${a}): el aviso no dice el precio total</div>`;
    if (x.aq[1] === 'e') return `<div class="pnote">Total estimado: el aviso publica solo el anticipo (${a})</div>`;
    return `<div class="pnote">Precio total según la descripción; el aviso publica solo el anticipo (${a})</div>`;
  }
  if (x._ant) return `<div class="pnote warn">Muy barato para un pozo en ${esc(x.b)}: puede ser solo el anticipo</div>`;
  if (x.mo === 'pesos') {
    const d = S.meta.dolar;
    return `<div class="pnote">Publicado en pesos ($ ${fmt(x.ars)}), pasado a dólares al MEP${d?.venta ? ` ($ ${fmt(Math.round(d.venta))}${d.at ? ` del ${dmy(d.at)}` : ''})` : ''}</div>`;
  }
  return '';
}

const saleBand = x => (x.ev ? `<div class="sale-band${x.ev === 'Vendido' ? ' sold' : ''}" title="El aviso lo dice, pero sigue publicado: preguntá si sigue disponible">Dice que está ${x.ev === 'Vendido' ? 'vendido' : 'reservado'}</div>` : '');

// ----------------------------------------------------------------------------
// Entorno (datos oficiales, ver capas.py, cerca.py y Ayuda → El entorno)
//   x.rh = área de prevención de riesgo hídrico · x.sa = sitio de anegamiento ('c' crítico, 'm' a monitorear)
//   x.rd / x.rn = ruido de día / de noche (dBA, piso del rango) · x.ar = [arroyo, metros] · x.bo = [boliches a 300 m, metros al más cercano, nombre]
//   x.dl = [robos y hurtos a menos de 300 m en un año, % de la Ciudad con menos]
//   Lo que hay cerca (a menos de 1 km): x.tp = [[estación, metros], …] (la más cercana de cada línea) · x.pv = [plaza, metros]
//   x.es = {i|p|s: [escuela, metros]} (la más cercana de cada nivel) · x.ja = jacarandás en la cuadra
//   Los índices apuntan a S.ent.estaciones ([modo, línea, nombre, lat, lng]), S.ent.verdes ([nombre, tipo]) y
//   S.ent.escuelas ([nombre, niveles, 'E' pública o 'P' privada, lat, lng]).
// ----------------------------------------------------------------------------
const noiseBand = v => (v >= 80 ? '80 dBA o más' : `${v}–${v + 5} dBA`);
// El mapa oficial estima el ruido sobre la calzada, así que en Buenos Aires casi todo da alto: una calle con tránsito
// tiene 70–75 dBA de día y una avenida, 75–80. Las palabras comparan con el resto de la Ciudad.
const NOISE_DAY = [[80, 'de lo más ruidoso de la Ciudad'], [75, 'muy ruidoso, nivel de avenida'], [70, 'lo común en una calle con tránsito'], [65, 'calle tranquila para la Ciudad'], [0, 'muy tranquila']];
const NOISE_NIGHT = [[75, 'de lo más ruidoso de la Ciudad'], [70, 'muy ruidoso, nivel de avenida'], [65, 'lo común en una calle con tránsito'], [60, 'calle tranquila para la Ciudad'], [0, 'muy tranquila']];
const noiseWord = (v, scale) => scale.find(([min]) => v >= min)[1];
const isFlood = x => !!(x.rh || x.sa);
// De día el tránsito siempre hace más ruido que de noche: si el mapa de día da menos, ese dato está incompleto
// (pasa con la Comuna 1 en el mapa publicado) y se usa el de noche + 5 dBA, que es la diferencia habitual.
const dayDb = x => (x.rd && !(x.rn && x.rd < x.rn) ? x.rd : null);
const dayEq = x => dayDb(x) ?? (x.rn ? x.rn + 5 : null);
const noiseTitle = x => `Ruido de día: ${dayDb(x) ? noiseBand(dayDb(x)) : 'sin dato'}${x.rn ? ` · de noche: ${noiseBand(x.rn)}` : ''}`;
const isLoud = x => dayEq(x) >= 75;
const isQuiet = x => !!dayEq(x) && dayEq(x) < 70 && (!x.rn || x.rn < 65);
const nearBoliche = x => !!(x.bo && x.bo[0]);

const MODO = { s: 'Subte', t: 'Tren', m: 'Metrobús', p: 'Premetro' };
const NIVEL = { i: 'Jardín', p: 'Primaria', s: 'Secundaria' };
const CERCA_OPTS = [[300, '300 m'], [500, '500 m'], [800, '800 m']];
const CRIME_OPTS = [[0, 'Sin límite'], [90, 'Sacar el 10 % de la Ciudad con más'], [75, 'Sacar el 25 % con más'], [50, 'Solo la mitad con menos']];
const station = i => S.ent?.estaciones?.[i];
const lineName = e => (e[0] === 'p' ? 'Premetro' : `${MODO[e[0]]} ${e[1]}`);
const nearModes = x => {
  const r = S.state.cercaR, m = new Set((x.tp || []).filter(([, d]) => d <= r).map(([i]) => station(i)?.[0]).filter(Boolean));
  return m.size ? [...m] : ['-'];
};
const nearLevels = x => {
  const r = S.state.cercaR, l = Object.entries(x.es || {}).filter(([, [, d]]) => d <= r).map(([k]) => k);
  return l.length ? l : ['-'];
};
// La estación de subte, premetro o tren más cercana: [estación, metros]
const nearRail = x => (x.tp || []).find(([i]) => 'stp'.includes(station(i)?.[0]));
const crimeWord = p => (p >= 50 ? `más que en el ${p} %` : `menos que en el ${100 - p} %`);

function transitList(x, max = 4) {
  return (x.tp || []).slice(0, max).map(([i, d]) => {
    const e = station(i);
    return e ? `${esc(lineName(e))} <span class="dim">(${esc(e[2])})</span>, ${fmtDist(d)}` : '';
  }).filter(Boolean);
}

function schoolList(x) {
  return Object.keys(NIVEL).filter(k => x.es?.[k]).map(k => {
    const [i, d] = x.es[k], e = S.ent?.escuelas?.[i];
    return e ? `${NIVEL[k]}: ${esc(e[0])} <span class="dim">(${e[2] === 'E' ? 'pública' : 'privada'})</span>, ${fmtDist(d)}` : '';
  }).filter(Boolean);
}

function greenText(x) {
  const v = x.pv && S.ent?.verdes?.[x.pv[0]];
  if (!v) return 'Ninguna a menos de 1 km';
  const name = v[0] && !v[0].toLowerCase().startsWith(v[1].toLowerCase()) ? `${v[1]} ${v[0]}` : v[0] || v[1];
  return x.pv[1] ? `${esc(name)}, a ${fmtDist(x.pv[1])}` : `Enfrente o al lado: ${esc(name)}`;
}

const crimeText = x => `${fmt(x.dl[0])} denunciados en ${S.meta.delitos_anio || 'el último año'} a menos de 300 m: ${crimeWord(x.dl[1])} de la Ciudad`;

function floodText(x) {
  const t = [];
  if (x.rh) t.push('Está en un área de prevención de riesgo hídrico del Código Urbanístico');
  if (x.sa) t.push(`Está en un sitio que la Ciudad marcó como ${x.sa === 'c' ? 'crítico' : 'a monitorear'} por anegamiento con lluvias (2019)`);
  return t.join('. ') + '.';
}

function envChips(x) {
  const c = [];
  if (isFlood(x)) c.push(`<span class="env flood" title="${esc(floodText(x))}">Zona inundable</span>`);
  if (isLoud(x)) c.push(`<span class="env loud" title="${noiseTitle(x)}">Calle muy ruidosa</span>`);
  else if (isQuiet(x)) c.push(`<span class="env quiet" title="${noiseTitle(x)}">Calle tranquila</span>`);
  if (nearBoliche(x)) c.push(`<span class="env bol" title="${esc(x.bo[2])}${x.bo[0] > 1 ? ` y ${x.bo[0] - 1} más a menos de 300 m` : ''}">Boliche a ${fmt(x.bo[1])} m</span>`);
  // subte, premetro o tren si hay a 500 m; si no, el Metrobús
  const near = (x.tp || []).filter(([i, d]) => d <= 500 && station(i));
  const t = near.find(([i]) => station(i)[0] !== 'm') || near[0];
  if (t) {
    const e = station(t[0]);
    c.push(`<span class="env tr" title="${esc(`${lineName(e)} (${e[2]}) a ${fmtDist(t[1])}`)}">${lineDot(e)}${esc(lineName(e))} · ${fmtDist(t[1])}</span>`);
  }
  if (x.ja) c.push(`<span class="env jaca" title="${x.ja === 1 ? 'Un jacarandá' : `${x.ja} jacarandás`} en la cuadra">${JACA_ICON}</span>`);
  return c.length ? `<div class="envs">${c.join('')}</div>` : '';
}

// Un jacarandá en flor (el easter egg: los de la cuadra, del censo de arbolado de la Ciudad)
const JACA_ICON = '<svg viewBox="0 0 20 20" aria-hidden="true" class="jaca-i">'
  + [0, 72, 144, 216, 288].map(a => `<ellipse cx="10" cy="5" rx="3" ry="4.6" transform="rotate(${a} 10 10)"/>`).join('')
  + '<circle cx="10" cy="10" r="2.2" class="c"/></svg>';

function envSection(x) {
  if (!hasSpot(x)) return '';
  const rows = [];
  const tr = transitList(x), sc = schoolList(x), has = k => !!S.ent?.[k]?.length;  // sin datos todavía, ni se dice
  if (has('estaciones')) rows.push(['Transporte', tr.length ? tr.join('<br>') : 'Ni subte, ni tren, ni Metrobús a menos de 1 km']);
  if (has('verdes') && !isPartido(x.b)) rows.push(['Plaza o parque', greenText(x)]);
  if (has('escuelas')) rows.push(['Escuelas', sc.length ? sc.join('<br>') : 'Ninguna a menos de 1 km']);
  if (isPartido(x.b)) {
    return `<div class="d-sec"><h3>Entorno</h3><dl class="d-env">${rows.map(([k, v]) => `<dt>${k}</dt><dd>${v}</dd>`).join('')}</dl>
      <p class="hint">Plazas, ruido, inundación, boliches y delitos son mapas de la Ciudad: no cubren ${esc(x.b)}.${x.ca ? ' La ubicación del aviso es aproximada.' : ''}</p></div>`;
  }
  if (dayDb(x)) rows.push(['Ruido de día', `${noiseBand(dayDb(x))}: ${noiseWord(dayDb(x), NOISE_DAY)}`]);
  else if (x.rn) rows.push(['Ruido de día', '<span class="dim">El mapa oficial de día no tiene datos completos en esta zona</span>']);
  if (x.rn) rows.push(['Ruido de noche', `${noiseBand(x.rn)}: ${noiseWord(x.rn, NOISE_NIGHT)}`]);
  rows.push(['Inundación', isFlood(x) ? esc(floodText(x)) : 'No está en las zonas de riesgo hídrico ni en los sitios de anegamiento que marca la Ciudad.']);
  if (x.ar) rows.push(['Arroyo entubado', `A unos ${fmt(x.ar[1])} m del ${esc(x.ar[0])}`]);
  rows.push(['Boliches', x.bo ? (x.bo[0] ? `${x.bo[0] === 1 ? 'Uno' : x.bo[0]} a menos de 300 m; el más cercano, ${esc(x.bo[2])}, a ${fmt(x.bo[1])} m`
    : `Ninguno a menos de 300 m (el más cercano, ${esc(x.bo[2])}, a ${fmt(x.bo[1])} m)`) : 'Ninguno a menos de 500 m']);
  if (x.dl) rows.push(['Robos y hurtos', crimeText(x)]);
  const jaca = x.ja ? `<p class="jaca-line">${JACA_ICON} ${x.ja === 1 ? 'Hay un jacarandá' : `Hay ${x.ja} jacarandás`} en la cuadra: en noviembre se pone violeta. <button class="link" data-jaca>Ver los jacarandás en el mapa</button></p>` : '';
  return `<div class="d-sec"><h3>Entorno</h3><dl class="d-env">${rows.map(([k, v]) => `<dt>${k}</dt><dd>${v}</dd>`).join('')}</dl>${jaca}
    <p class="hint">Datos oficiales de la Ciudad y de la Provincia. Qué miden y sus límites, en <button class="link" data-helpopen="entorno">Ayuda → El entorno</button>.${x.ca ? ' La ubicación del aviso es aproximada.' : ''}</p></div>`;
}

// ----------------------------------------------------------------------------
// Panel de filtros
// ----------------------------------------------------------------------------
function chip(key, label, count, title) {
  const s = S.state.tri[key] || 0;
  return `<button class="chip s${s}${count === 0 ? ' zero' : ''}" data-tri="${esc(key)}" aria-pressed="${s !== 0}"${title ? ` title="${esc(title)}"` : ''}>${esc(label)}${count != null ? ` <span class="n">${fmt(count)}</span>` : ''}</button>`;
}

function dimChips(dim, values) {
  const d = DIMS[dim];
  return `<div class="chips">${(values || d.values).map(v => chip(`${dim}:${v}`, d.fmt ? d.fmt(v) : v, S.counts[dim]?.[v] || 0, dim === 'an' ? ANT_TITLE[v] : undefined)).join('')}</div>`;
}

// Secciones del panel. Las esenciales arrancan abiertas; todas se pueden plegar. Plegadas, muestran lo elegido.
const OPEN_BY_DEFAULT = { precio: true, barrios: true, tamano: true };
const GROUP_HINT = {
  precio: 'Precio, expensas y USD por m²', barrios: 'Barrios, comunas o cerca de un lugar', tamano: 'Ambientes, dormitorios, baños y m²',
  antig: 'A estrenar, años o en pozo', caract: 'Balcón, cochera, apto crédito, horno…', entorno: 'Transporte, plazas, escuelas, ruido, delitos…',
  pub: 'Fecha de publicación y portales', avanzado: 'Visitados, descartados, reservados…',
};
const isOpen = id => S.state.open[id] ?? !!OPEN_BY_DEFAULT[id];

function group(id, title, body) {
  return `<details class="fgroup" data-g="${id}"${isOpen(id) ? ' open' : ''}>
    <summary><span class="fg-t">${esc(title)}<small data-sum="${id}">${esc(GROUP_HINT[id] || '')}</small></span><span class="badge" data-badge="${id}" hidden></span></summary>
    <div class="fbody">${body}</div></details>`;
}

const sub = (title, body, hint) => `<div><div class="sub">${esc(title)}</div>${hint ? `<p class="hint">${hint}</p>` : ''}${body}</div>`;

// Números con separador de miles (110.000): se escriben libres y se acomodan al salir del casillero
function numInput(path, ph) {
  const v = path.split('.').reduce((o, k) => (o ? o[k] : null), S.state);
  return `<input type="text" inputmode="numeric" autocomplete="off" data-num="${path}" placeholder="${esc(ph)}" value="${v == null ? '' : fmt(v)}">`;
}
// Si el mínimo quedó más grande que el máximo, se dan vuelta (devuelve true si cambió algo)
function fixRange(r) {
  if (!r || r.min == null || r.max == null || r.min === '' || r.max === '' || Number(r.min) <= Number(r.max)) return false;
  [r.min, r.max] = [r.max, r.min];
  return true;
}
const rangeOf = path => { const [a, b] = path.split('.'); return b && (a === 'rng' ? null : S.state[a]); };

function readNum(el) {
  const d = el.value.replace(/\D/g, '');
  const v = d === '' ? null : Number(d);
  const path = el.dataset.num.split('.');
  if (path.length === 1) S.state[path[0]] = v; else S.state[path[0]][path[1]] = v;
}

const rangeInputs = key => `<div class="range">${numInput(key + '.min', 'Desde')}<span>a</span>${numInput(key + '.max', 'Hasta')}</div>`;
const numRow = (key, label) => `<div class="rng"><span class="rng-l">${label}</span>${numInput(key + '.min', 'Mín.')}<span class="rng-a">a</span>${numInput(key + '.max', 'Máx.')}</div>`;

function rangeRow(key) {
  const d = RANGES[key], r = S.state.rng[key];
  const opt = (v, sel) => `<option value="${v}"${sel === v ? ' selected' : ''}>${d.fmt ? d.fmt(v) : v}</option>`;
  return `<div class="rng"><span class="rng-l">${d.label}</span>
    <select data-rng="${key}.min" aria-label="${d.label}: mínimo"><option value="">Mín.</option>${d.opts.map(v => opt(v, r.min)).join('')}</select>
    <span class="rng-a">a</span>
    <select data-rng="${key}.max" aria-label="${d.label}: máximo"><option value="">Máx.</option>${d.opts.map(v => opt(v, r.max)).join('')}</select></div>`;
}

const radios = (name, opts, current) => `<div class="radios">${opts.map(([v, l]) =>
  `<label><input type="radio" name="${name}" value="${v}"${current === v ? ' checked' : ''}><span class="chip">${l}</span></label>`).join('')}</div>`;

const NEAR_PRESETS = [300, 500, 1000, 2000];
function nearHTML() {
  const n = S.state.near;
  const r = n?.r || S.state.nearR || 800;
  const km = r >= 1000 && r % 100 === 0;
  return `<div class="near">
    <div class="near-row">
      <input id="nearQ" type="search" placeholder="Ej: Cabildo 2000 o Plaza Serrano" value="${esc(n?.q || '')}" autocomplete="off" aria-label="Dirección o lugar">
      <button class="ghost small" id="nearGo">Buscar</button>
    </div>
    <div class="near-dist">
      <span>a menos de</span>
      <input id="nearVal" type="number" min="0.1" step="${km ? '0.1' : '50'}" value="${km ? r / 1000 : r}" aria-label="Distancia">
      <select id="nearUnit" aria-label="Unidad"><option value="m"${km ? '' : ' selected'}>m</option><option value="km"${km ? ' selected' : ''}>km</option></select>
    </div>
    <div class="chips near-pre">${NEAR_PRESETS.map(p => `<button class="chip${p === r ? ' on' : ''}" data-near-r="${p}">${fmtDist(p)}</button>`).join('')}</div>
    <div id="nearResults" class="near-results"></div>
    ${n ? `<div class="near-on"><span>A menos de <b>${fmtDist(n.r)}</b> de <b>${esc(n.label)}</b></span><button class="link" id="nearClear">Quitar</button></div>` : ''}
  </div>`;
}

// Barrios principales de la búsqueda (config.json), tengan o no avisos todavía. Solo los oficiales (los de la Ciudad
// tienen comuna): "Barrio Norte" es una zona y va en "Zona según el aviso". Los partidos del Gran Buenos Aires
// (Vicente López, San Isidro) van aparte.
const isPartido = b => (S.meta.partidos || []).includes(b);
const isOfficial = b => !!S.meta.comunas?.[b] || isPartido(b);
const myBarrios = () => (S.meta.barrios || []).filter(isOfficial);
const partidosLabel = () => listY(S.meta.partidos || []);
// Dónde está un aviso, para los gastos y el crédito: en la Ciudad o en la Provincia
const whereOf = x => (isPartido(x.b) ? 'pba' : 'caba');
const barrioKey = b => (isOfficial(b) ? 'b:' : 'zo:') + b;
const barrioCount = b => (isOfficial(b) ? S.counts.b?.[b] : S.counts.zo?.[b]) || 0;
const barrioChip = b => chip(barrioKey(b), b, barrioCount(b), isOfficial(b) ? undefined : 'Zona según el aviso (no es un barrio oficial)');

// Las características más buscadas van a la vista; el resto, en "Más características"
const TOP_FEATS = ['apto_credito', 'balcon', 'terraza', 'patio', 'cochera', 'ascensor', 'luminoso', 'lavadero', 'lavarropas', 'mascotas', 'aire', 'pileta', 'horno', 'solo_anafe'];
const NOISE_OPTS = [[0, 'Sin límite'], [75, 'Sin avenidas (menos de 75 dBA)'], [70, 'Calles tranquilas (menos de 70 dBA)'], [65, 'Muy tranquilas (menos de 65 dBA)']];
const PUB_OPTS = [[0, 'Cualquier fecha'], [1, 'Hoy o ayer'], [7, 'Última semana'], [15, 'Últimos 15 días'], [30, 'Último mes'], [45, 'Últimos 45 días']];
const MARK_OPTS = [['all', 'Todos'], ['visited', 'Los que visité'], ['contacted', 'Los que contacté'], ['note', 'Con nota'], ['discard', 'Los descartados']];

// Piezas de los filtros que usan el panel y el asistente
const SHOW_OPTS = [['show', 'Mostrar'], ['hide', 'Ocultar'], ['only', 'Solo esos']];
const chipRow = list => `<div class="chips">${list.join('')}</div>`;
const moreBox = (title, on, body, hint) => `<details class="more-b"${on ? ' open' : ''}><summary>${title}</summary>
    ${hint ? `<p class="hint">${hint}</p>` : ''}${body}</details>`;
const boolToggle = (key, label) => `<label class="toggle"><input type="checkbox" data-bool="${key}"${S.state[key] ? ' checked' : ''}> ${label}</label>`;
// ¿Hay algo elegido en estas dimensiones?
const triOn = (...dims) => Object.keys(S.state.tri).some(k => S.state.tri[k] && dims.includes(k.slice(0, k.indexOf(':'))));
const byCount = dim => Object.keys(S.counts[dim] || {}).sort((a, b) => (S.counts[dim][b] || 0) - (S.counts[dim][a] || 0));
const abcName = (a, b) => a.localeCompare(b, 'es');
// Sin las opciones que no tiene ningún aviso (si todavía no hay avisos, se muestran todas)
const nonZero = dim => (S.items.length ? DIMS[dim].values.filter(v => S.counts[dim]?.[v] || S.state.tri[`${dim}:${v}`]) : DIMS[dim].values);
// El resto de la Ciudad: los barrios sumados a la búsqueda y cualquier otro que aparezca en los avisos
function otherBarrios() {
  const mine = myBarrios();
  return [...new Set([...(S.meta.barrios_resto || []), ...byCount('b').filter(b => !mine.includes(b) && !isPartido(b))])].sort(abcName);
}
const comunaTitle = c => Object.entries(S.meta.comunas || {}).filter(([, n]) => String(n) === c).map(([b]) => b).join(', ');
const otherZones = () => byCount('zo').filter(z => !isOfficial(z)).sort(abcName);  // los barrios oficiales ya están arriba
const zonesHint = () => `Como la nombra el portal: Barrio Norte, Palermo Soho, Las Cañitas${(S.meta.partidos || []).length ? ', Olivos, Martínez' : ', Almagro Norte'}…`;
// Las características, en orden alfabético para encontrarlas fácil: las más buscadas a la vista y el resto aparte
function featLists() {
  const abc = list => list.slice().sort((a, b) => abcName(a.label, b.label));
  return { top: abc(TOP_FEATS.map(k => S.meta.features.find(f => f.key === k)).filter(Boolean)), rest: abc(S.meta.features.filter(f => !TOP_FEATS.includes(f.key))) };
}
const featChips = list => chipRow(list.map(f => chip('f:' + f.key, f.label, S.counts.f?.[f.key] || 0)));

// Las secciones del panel, en orden. El asistente pregunta por las mismas, en el mismo orden.
const FILTER_GROUPS = [['precio', 'Precio y gastos'], ['barrios', 'Ubicación'], ['tamano', 'Tamaño'], ['antig', 'Antigüedad'],
  ['caract', 'Características'], ['entorno', 'Entorno'], ['pub', 'Publicación y portales'], ['avanzado', 'Mis marcas y otras opciones']];

const GROUP_BODY = {
  precio: () => `
    ${sub('Precio (USD)', rangeInputs('price'))}
    <div class="row2">${sub('Expensas hasta ($)', numInput('expmax', 'Ej: 150.000'))}${sub('USD por m², hasta', numInput('m2max', 'Ej: 2.500'))}</div>
    ${sub('Avisos sin precio (“a consultar” o solo el anticipo)', radios('noPrice', SHOW_OPTS, S.state.noPrice))}`,

  barrios: () => {
    const st = S.state, resto = otherBarrios(), gba = S.meta.partidos || [], comunas = DIMS.cm.values, zonas = otherZones();
    return `
    ${chipRow(myBarrios().slice().sort(abcName).map(barrioChip))}
    ${moreBox(`Más barrios de la Ciudad (${resto.length})`, resto.some(b => st.tri[barrioKey(b)]), chipRow(resto.map(barrioChip)))}
    ${gba.length ? sub('Gran Buenos Aires', chipRow(gba.map(barrioChip))) : ''}
    ${moreBox(`Comunas (${comunas.length})`, triOn('cm'), chipRow(comunas.map(v => chip('cm:' + v, 'Comuna ' + v, S.counts.cm?.[v] || 0, comunaTitle(v)))))}
    ${zonas.length ? moreBox(`Zona según el aviso (${zonas.length})`, zonas.some(z => st.tri['zo:' + z]), chipRow(zonas.map(z => chip('zo:' + z, z, S.counts.zo[z]))), zonesHint()) : ''}
    ${sub('Cerca de una dirección o lugar', nearHTML())}`;
  },

  tamano: () => `
    <div class="rngs">${['am', 'do', 'ba'].map(k => rangeRow(k)).join('')}
      ${numRow('supc', 'Cubierta (m²)')}${numRow('supt', 'Total (m²)')}</div>`,

  antig: () => `
    ${dimChips('an', nonZero('an'))}
    ${sub('O elegí los años', `<div class="range antig">${numInput('antig.min', 'Desde')}<span>a</span>${numInput('antig.max', 'Hasta')}<span>años</span></div>`,
      '0 es a estrenar. Pozo y construcción van aparte: para sumarlos, marcá también su opción.')}`,

  caract: () => {
    const { top, rest } = featLists();
    return `
    ${featChips(top)}
    ${moreBox(`Más características (${rest.length})`, rest.some(f => S.state.tri['f:' + f.key]), featChips(rest))}
    ${moreBox('Tipo, disposición y orientación', triOn('su', 'di', 'or'),
      sub('Tipo de departamento', dimChips('su', nonZero('su'))) + sub('Disposición', dimChips('di', nonZero('di'))) + sub('Orientación', dimChips('or', nonZero('or'))))}`;
  },

  entorno: () => {
    const st = S.state, gba = S.meta.partidos || [];
    return `
    ${S.ent?.estaciones?.length ? sub('Cerca, a menos de', `${radios('cercaR', CERCA_OPTS, st.cercaR)}
      <div class="near-k"><span>Transporte</span>${dimChips('tp')}</div>
      <div class="near-k"><span>Escuela</span>${dimChips('es')}</div>
      <div class="near-k"><span>Verde</span>${dimChips('pv')}</div>`) : ''}
    ${boolToggle('avoidFlood', 'Evitar zonas inundables')}
    ${boolToggle('noBoliche', 'Sin boliches a menos de 300 m')}
    ${sub('Ruido de día en la calle', radios('maxNoise', NOISE_OPTS, st.maxNoise || 0))}
    ${S.meta.delitos_anio ? sub(`Robos y hurtos denunciados (${S.meta.delitos_anio})`, radios('maxCrime', CRIME_OPTS, st.maxCrime || 0),
      'Cuenta los de 300 m a la redonda y compara con el resto de la Ciudad.') : ''}
    <p class="hint">El tren y las escuelas cubren todo; las plazas, la inundación, el ruido, los boliches y los delitos son mapas de la Ciudad${gba.length ? ` (${esc(listY(gba))} no se filtran por esto)` : ''}. <button class="link" data-helpopen="entorno">Qué miden</button>${S.envReady ? '' : ' Todavía se están descargando: aparecen solos en unos minutos.'}</p>`;
  },

  pub: () => {
    const st = S.state;
    return `
    ${sub('Publicados', `${radios('pub', PUB_OPTS, st.pubFrom ? null : st.pub)}
      <label class="date-from">o desde el <input type="date" id="pubFrom" value="${esc(st.pubFrom || '')}" max="${todayISO()}"></label>`)}
    ${sub('Reservados o vendidos', radios('sold', SHOW_OPTS, st.sold),
      'Los que dicen “reservado” o “vendido” en el título o la descripción pero siguen publicados.')}
    ${sub('Portales', dimChips('src'))}`;
  },

  avanzado: () => `
    ${sub('Mostrar', radios('marks', MARK_OPTS, S.state.marks))}
    ${boolToggle('hideDiscarded', 'Ocultar los que descarté')}
    ${boolToggle('hideOdd', 'Ocultar los que tienen datos para revisar (precio o superficie raros, precio en pesos o solo el anticipo)')}
    ${boolToggle('unknown', 'Si un aviso no informa un dato que marqué como obligatorio, mostrarlo igual')}
    ${boolToggle('useDesc', 'Contar las características que solo aparecen en la descripción')}`,
};

function renderFilters() {
  $('#filterBody').innerHTML = FILTER_GROUPS.map(([id, title]) => group(id, title, GROUP_BODY[id]())).join('');
  updateBadges();
}

// Un cambio en un casillero de los filtros (del panel o del asistente, que se pasa como root). Actualiza S.state y
// devuelve 'redraw' si hay que redibujar (cambiaron los números o se dio vuelta un rango), 'filter' si alcanza con
// volver a filtrar y '' si no hace falta nada más (o no era un filtro).
const FLIPPED = 'El mínimo era más grande que el máximo: los di vuelta';
function readFilterInput(el, root) {
  const st = S.state;
  if (el.dataset.num) {  // mientras se escribe ya se aplicó: acá solo se acomoda
    readNum(el);
    const d = el.value.replace(/\D/g, '');
    el.value = d ? fmt(Number(d)) : '';
    if (!fixRange(rangeOf(el.dataset.num))) return '';
    toast(FLIPPED);
    return 'redraw';
  }
  if (el.dataset.bool) {
    st[el.dataset.bool] = el.checked;
    if (el.dataset.bool !== 'useDesc') return 'filter';
    computeCounts();  // cambian los números de las características
    return 'redraw';
  }
  if (el.dataset.rng) {
    const [k, which] = el.dataset.rng.split('.');
    st.rng[k][which] = el.value === '' ? null : Number(el.value);
    if (!fixRange(st.rng[k])) return 'filter';
    toast(FLIPPED);
    return 'redraw';
  }
  switch (el.name || el.id) {
    case 'noPrice': case 'sold': case 'marks': st[el.name] = el.value; return 'filter';
    case 'maxNoise': case 'maxCrime': st[el.name] = Number(el.value) || null; return 'filter';
    case 'cercaR': st.cercaR = Number(el.value) || 500; computeCounts(); return 'redraw';
    case 'pub':
      st.pub = Number(el.value);
      st.pubFrom = null;
      root.querySelector('#pubFrom').value = '';
      return 'filter';
    case 'pubFrom':
      st.pubFrom = el.value || null;
      st.pub = 0;
      root.querySelectorAll('input[name=pub]').forEach(r => { r.checked = false; });
      return 'filter';
    case 'nearVal': case 'nearUnit': { const r = nearRadius(); if (r) setNearRadius(r); return ''; }
    default: return '';
  }
}

// Lo elegido en cada sección, en pocas palabras (se ve con la sección plegada)
const rangeTxt = (min, max, unit = '', pre = '') => (min != null && max != null ? (min === max ? `${pre}${fmt(min)}${unit}` : `${pre}${fmt(min)} a ${fmt(max)}${unit}`)
  : min != null ? `${pre}${fmt(min)}${unit} o más` : max != null ? `hasta ${pre}${fmt(max)}${unit}` : '');
const priceTxt = st => rangeTxt(st.price.min || null, st.price.max || null, '', 'USD ');
const pubTxt = st => (st.pubFrom ? `desde el ${dmy(st.pubFrom)}` : st.pub ? (PUB_OPTS.find(([v]) => v === st.pub)?.[1] || `últimos ${st.pub} días`).toLowerCase() : '');
const listTxt = (a, n = 3) => (a.length > n ? `${a.slice(0, n).join(', ')} y ${a.length - n} más` : listY(a));

function groupSummary(id) {
  const st = S.state, out = [];
  const tri = dims => Object.entries(st.tri).filter(([k, v]) => v && dims.includes(k.slice(0, k.indexOf(':'))));
  const triLabel = k => { const i = k.indexOf(':'), dim = k.slice(0, i), v = k.slice(i + 1); return dim === 'f' ? featLabel(v) : dim === 'cm' ? 'Comuna ' + v : DIMS[dim]?.fmt ? DIMS[dim].fmt(v) : v; };
  const triTxt = dims => {
    const t = tri(dims), yes = t.filter(([, v]) => v === 2).map(([k]) => triLabel(k)), want = t.filter(([, v]) => v === 1).map(([k]) => triLabel(k));
    const no = t.filter(([, v]) => v === -1).map(([k]) => triLabel(k));
    return [yes.length && listTxt(yes), want.length && 'suman: ' + listTxt(want, 2), no.length && 'sin ' + listTxt(no, 2)].filter(Boolean);
  };
  const r = k => st.rng[k];
  if (id === 'precio') {
    if (priceTxt(st)) out.push(priceTxt(st));
    if (st.expmax) out.push(`expensas hasta $ ${fmt(st.expmax)}`);
    if (st.m2max) out.push(`hasta USD ${fmt(st.m2max)}/m²`);
    if (st.noPrice !== 'show') out.push(st.noPrice === 'hide' ? 'sin “a consultar”' : 'solo “a consultar”');
  } else if (id === 'barrios') {
    out.push(...triTxt(['b', 'zo', 'cm']));
    if (st.near) out.push(`a menos de ${fmtDist(st.near.r)} de ${st.near.label}`);
  } else if (id === 'tamano') {
    const a = rangeTxt(r('am').min, r('am').max, ' amb.'), d = rangeTxt(r('do').min, r('do').max, ' dorm.'), b = rangeTxt(r('ba').min, r('ba').max, ' baños');
    const c = rangeTxt(st.supc.min, st.supc.max, ' m² cub.'), t = rangeTxt(st.supt.min, st.supt.max, ' m² tot.');
    out.push(...[a, d, b, c, t].filter(Boolean));
    if (r('co').min != null || r('co').max != null) out.push(rangeTxt(r('co').min, r('co').max, ' cocheras'));
  } else if (id === 'antig') {
    const y = rangeTxt(st.antig.min, st.antig.max, ' años'), t = triTxt(['an']);
    // con años elegidos, las opciones obligatorias se suman ("hasta 10 años o en pozo")
    const req = tri(['an']).filter(([, v]) => v === 2).map(([k]) => triLabel(k).toLowerCase());
    if (y && req.length) { out.push(`${y} o ${listY(req)}`); t.shift(); } else if (y) out.push(y);
    out.push(...t);
  } else if (id === 'caract') {
    out.push(...triTxt(['f', 'su', 'di', 'or']));
  } else if (id === 'entorno') {
    const near = triTxt(['tp', 'es', 'pv']);
    if (near.length) out.push(`a menos de ${st.cercaR} m: ${near.join(', ')}`);
    if (st.maxCrime) out.push(CRIME_OPTS.find(([v]) => v === st.maxCrime)?.[1].toLowerCase() + ' robos');
    if (st.avoidFlood) out.push('sin zonas inundables');
    if (st.noBoliche) out.push('sin boliches cerca');
    if (st.maxNoise) out.push(`ruido de día menor a ${st.maxNoise} dBA`);
  } else if (id === 'pub') {
    if (pubTxt(st)) out.push(pubTxt(st));
    if (st.sold !== 'show') out.push(st.sold === 'hide' ? 'sin reservados ni vendidos' : 'solo reservados o vendidos');
    out.push(...triTxt(['src']));
  } else if (id === 'avanzado') {
    if (st.marks !== 'all') out.push(MARK_OPTS.find(([v]) => v === st.marks)?.[1] || st.marks);
    if (!st.hideDiscarded) out.push('con descartados');
    if (st.hideOdd) out.push('sin datos para revisar');
    if (st.unknown) out.push('incluye los sin dato');
    if (!st.useDesc) out.push('sin contar la descripción');
  }
  const txt = out.filter(Boolean).join(' · ');
  return txt ? txt[0].toUpperCase() + txt.slice(1) : '';
}


function updateBadges() {
  const st = S.state, per = {};
  const add = (g, n = 1) => { per[g] = (per[g] || 0) + n; };
  for (const [k, s] of Object.entries(st.tri)) {
    if (!s) continue;
    const i = k.indexOf(':'), dim = k.slice(0, i);
    add(dim === 'f' ? 'caract' : DIMS[dim]?.group);
  }
  const set = v => v != null && v !== '';
  const rngN = k => (st.rng[k].min != null ? 1 : 0) + (st.rng[k].max != null ? 1 : 0);
  add('precio', [st.price.min, st.price.max, st.m2max, st.expmax].filter(set).length + (st.noPrice !== 'show' ? 1 : 0));
  add('barrios', st.near ? 1 : 0);
  add('tamano', rngN('am') + rngN('do') + rngN('ba') + rngN('co') + [st.supc.min, st.supc.max, st.supt.min, st.supt.max].filter(set).length);
  add('antig', [st.antig.min, st.antig.max].filter(set).length);
  add('entorno', (st.avoidFlood ? 1 : 0) + (st.maxNoise ? 1 : 0) + (st.noBoliche ? 1 : 0) + (st.maxCrime ? 1 : 0));
  add('pub', (st.pub || st.pubFrom ? 1 : 0) + (st.sold !== 'show' ? 1 : 0));
  add('avanzado', (st.marks !== 'all' ? 1 : 0) + (st.unknown ? 1 : 0) + (st.hideOdd ? 1 : 0) + (st.hideDiscarded ? 0 : 1) + (st.useDesc ? 0 : 1));
  $$('[data-badge]').forEach(b => {
    const n = per[b.dataset.badge] || 0;
    b.hidden = !n;
    b.textContent = n;
    b.title = n === 1 ? '1 filtro activo' : `${n} filtros activos`;
  });
  $$('[data-sum]').forEach(el => {
    const t = groupSummary(el.dataset.sum);
    el.textContent = t || GROUP_HINT[el.dataset.sum] || '';
    el.classList.toggle('on', !!t);
  });
  const total = Object.values(per).reduce((a, b) => a + b, 0);
  $$('.filters-badge').forEach(b => { b.hidden = !total; b.textContent = total; });
}

// Mostrar u ocultar el panel de filtros (se recuerda en este navegador)
function setFiltersHidden(hidden) {
  $('#layout').dataset.filters = hidden ? 'off' : 'on';
  $$('[data-showfilters]').forEach(b => { b.hidden = !hidden; });
  store('filtrosOcultos', hidden ? '1' : '');
  if (S.map) setTimeout(() => S.map.invalidateSize({ pan: false }), 60);
}

// ----------------------------------------------------------------------------
// Filtrado y puntaje
// ----------------------------------------------------------------------------
function compile() {
  const dims = {}, feats = [];
  for (const [k, s] of Object.entries(S.state.tri)) {
    if (!s) continue;
    const i = k.indexOf(':');
    const dim = k.slice(0, i), val = k.slice(i + 1);
    if (dim === 'f') { feats.push([val, s]); continue; }
    const d = (dims[dim] ||= { req: new Set(), exc: new Set(), des: new Set() });
    (s === 2 ? d.req : s === -1 ? d.exc : d.des).add(val);
  }
  return { dims, feats };
}

function markFor(x) {
  const out = { fav: 0, discard: 0, visited: 0, contacted: 0, note: null, uid: x.u[0] };
  for (const u of x.u) {
    const m = S.marks[u];
    if (!m) continue;
    for (const k of ['fav', 'discard', 'visited', 'contacted']) if (m[k]) out[k] = 1;
    if (m.note) { out.note = m.note; out.uid = u; }
  }
  return out;
}

// Precio para filtrar y ordenar: el de un pozo que publica solo el anticipo (sin decir el total) no cuenta,
// como si fuera "a consultar"
const totalPrice = x => (x.aq && !x.aq[1] ? null : x.p);

const inRange = (v, r, unknown) => {
  const lo = r.min === '' ? null : r.min, hi = r.max === '' ? null : r.max;
  if (lo == null && hi == null) return true;
  if (v == null) return unknown;
  return (lo == null || v >= lo) && (hi == null || v <= hi);
};

// Por qué un favorito queda fuera de los filtros, en pocas palabras (lo usa evaluate con why)
const lower1 = t => (/^\p{Lu}\p{Ll}/u.test(t) ? t[0].toLowerCase() + t.slice(1) : t);  // (las siglas quedan: SUM)
const unkWhy = label => `No dice ${lower1(label)}`;
const antigWhy = (x, st) => (enObra(x) ? 'Está en obra' : x.an == null ? unkWhy('la antigüedad') : x.an === 0 ? 'Es a estrenar' : `Antigüedad: ${fmt(x.an)} años`)
  + ` (filtro: ${rangeTxt(st.antig.min ?? null, st.antig.max ?? null, ' años')})`;
const dimShown = (dim, v) => (DIMS[dim].fmt ? DIMS[dim].fmt(v) : v);
const dimWhy = (dim, vals, sel) => `${DIMS[dim].label}: ${vals.length ? vals.filter(v => v !== '-').map(v => dimShown(dim, v)).join(', ') || 'nada' : 'sin dato'}`
  + ` (filtro: ${listTxt([...sel.req].map(v => dimShown(dim, v)))})`;

// Si cumple los filtros: { score, max, met, miss } (los deseables que tiene y los que no) o null. Con why (una lista),
// no corta en el primero que no cumple: anota cada uno ("Precio: USD 120.000 (filtro: hasta USD 115.000)"), para decir
// por qué un favorito queda fuera de los filtros. (Sin why, nada de eso: se evalúa la lista entera en cada cambio.)
function evaluate(x, C, ctx, why) {
  const st = S.state;
  const price = totalPrice(x), hasPrice = !!(price || (x.pc && x.pc[0]));
  if (st.noPrice === 'hide' && !hasPrice) { if (!why) return null; why.push('No dice el precio'); }
  if (st.noPrice === 'only' && hasPrice) { if (!why) return null; why.push('Dice el precio (estás viendo solo los que no)'); }
  if (hasPrice && !inRange(price, st.price, st.unknown)) {
    if (!why) return null;
    why.push(price == null ? unkWhy('el precio total') : `Precio: USD ${fmt(price)} (filtro: ${priceTxt(st)})`);
  }
  if (st.m2max && (x.m2 == null ? !st.unknown : x.m2 > st.m2max)) {
    if (!why) return null;
    why.push(x.m2 == null ? unkWhy('el precio por m²') : `USD ${fmt(x.m2)} por m² (filtro: hasta ${fmt(st.m2max)})`);
  }
  if (st.expmax && (x.ex == null ? !st.unknown : x.ex > st.expmax)) {
    if (!why) return null;
    why.push(x.ex == null ? unkWhy('las expensas') : `Expensas: $ ${fmt(x.ex)} (filtro: hasta $ ${fmt(st.expmax)})`);
  }
  if (!inRange(x.sc, st.supc, st.unknown)) {
    if (!why) return null;
    why.push(x.sc == null ? unkWhy('la superficie cubierta') : `Superficie cubierta: ${fmt(x.sc)} m² (filtro: ${rangeTxt(st.supc.min || null, st.supc.max || null, ' m²')})`);
  }
  if (!inRange(x.st, st.supt, st.unknown)) {
    if (!why) return null;
    why.push(x.st == null ? unkWhy('la superficie total') : `Superficie total: ${fmt(x.st)} m² (filtro: ${rangeTxt(st.supt.min || null, st.supt.max || null, ' m²')})`);
  }
  // Años elegidos a mano: solo edificios terminados (0 = a estrenar). Si además se marcó una opción de antigüedad
  // como obligatoria (por ejemplo "En pozo o en construcción"), alcanza con cumplir una de las dos.
  const antigOn = st.antig && [st.antig.min, st.antig.max].some(v => v != null && v !== '');
  const antigOk = !antigOn || (!enObra(x) && inRange(x.an, st.antig, st.unknown));
  if (!antigOk && !C.dims.an?.req.size) { if (!why) return null; why.push(antigWhy(x, st)); }
  for (const [k, d] of Object.entries(RANGES)) {
    const r = st.rng[k];
    if (!r || (r.min == null && r.max == null)) continue;
    const v = d.get(x);
    if (v == null) { if (!st.unknown) { if (!why) return null; why.push(unkWhy(`los ${lower1(d.label)}`)); } continue; }
    if ((r.min != null && v < r.min) || (r.max != null && v > r.max)) { if (!why) return null; why.push(`${d.label}: ${v} (filtro: ${rangeTxt(r.min, r.max)})`); }
  }
  if (st.near) {
    if (!hasSpot(x)) { if (!why) return null; why.push('No tiene la ubicación en el mapa'); } else {
      x._d = distM(st.near.lat, st.near.lng, x.la, x.lo);
      if (x._d > st.near.r) { if (!why) return null; why.push(`Queda a ${fmtDist(x._d)} de ${st.near.label} (filtro: ${fmtDist(st.near.r)})`); }
    }
  }
  if (ctx.pubCut && (x.pu || x.fs) < ctx.pubCut) { if (!why) return null; why.push(`Se publicó antes (filtro: ${pubTxt(st)})`); }
  if (st.onlyNew && !isNewFor(x)) { if (!why) return null; why.push('No es nuevo'); }
  if (st.onlyDrop && !x.dr) { if (!why) return null; why.push('No bajó de precio'); }
  if (st.onlyDeal && !isDeal(x)) { if (!why) return null; why.push('No es más barato que los parecidos'); }
  if (st.hideOdd && x._q.length) { if (!why) return null; why.push('Tiene datos para revisar'); }
  if (st.sold === 'hide' && x.ev) { if (!why) return null; why.push(`Figura como ${x.ev.toLowerCase()}`); }
  if (st.sold === 'only' && !x.ev) { if (!why) return null; why.push('No está reservado ni vendido'); }
  if (st.avoidFlood && isFlood(x)) { if (!why) return null; why.push('Está en una zona inundable'); }
  if (st.maxNoise && dayEq(x) >= st.maxNoise) { if (!why) return null; why.push(`Ruido de día: ${dayEq(x)} dBA (filtro: menos de ${st.maxNoise})`); }
  if (st.noBoliche && nearBoliche(x)) { if (!why) return null; why.push('Tiene un boliche cerca'); }
  if (st.maxCrime && x.dl && x.dl[1] >= st.maxCrime) {
    if (!why) return null;
    why.push(`Robos y hurtos (filtro: ${lower1(CRIME_OPTS.find(([v]) => v === st.maxCrime)?.[1] || 'menos')})`);
  }
  if (S.searchIds && !S.searchIds.has(x.id)) { if (!why) return null; why.push(`No dice “${st.q}”`); }
  if (ctx.bounds && (!hasSpot(x) || !ctx.bounds.contains([x.la, x.lo]))) { if (!why) return null; why.push('No se ve en el mapa'); }
  const mk = markFor(x);
  if (st.hideDiscarded && mk.discard && st.marks !== 'discard') { if (!why) return null; why.push('Lo descartaste'); }
  if (st.marks === 'visited' && !mk.visited) { if (!why) return null; why.push('No lo visitaste'); }
  if (st.marks === 'contacted' && !mk.contacted) { if (!why) return null; why.push('No lo contactaste'); }
  if (st.marks === 'note' && !mk.note) { if (!why) return null; why.push('No tiene nota'); }
  if (st.marks === 'discard' && !mk.discard) { if (!why) return null; why.push('No lo descartaste'); }

  let score = 0, max = 0;
  const met = [], miss = [];
  // Barrios, zonas y comunas marcados se suman entre sí (Palermo o Barrio Norte), no se cruzan
  const locReq = [], locDes = [], locWhy = why ? [] : null;
  for (const [dim, sel] of Object.entries(C.dims)) {
    const raw = DIMS[dim].get(x);
    const vals = Array.isArray(raw) ? raw : (raw == null ? [] : [raw]);
    const isLoc = DIMS[dim].group === 'barrios';
    if (sel.req.size) {
      const ok = vals.length ? vals.some(v => sel.req.has(v)) : null;
      if (isLoc) { locReq.push(ok); if (why && !ok) locWhy.push(dimWhy(dim, vals, sel)); }
      else if (dim === 'an' && antigOn) { if (!ok && !antigOk) { if (!why) return null; why.push(antigWhy(x, st)); } }
      else if (ok === null) { if (!st.unknown) { if (!why) return null; why.push(dimWhy(dim, vals, sel)); } }
      else if (!ok) { if (!why) return null; why.push(dimWhy(dim, vals, sel)); }
    }
    if (sel.exc.size && vals.length && (DIMS[dim].excAny ? vals.some(v => sel.exc.has(v)) : vals.every(v => sel.exc.has(v)))) {
      if (!why) return null;
      why.push(`${DIMS[dim].label}: ${listTxt(vals.filter(v => sel.exc.has(v)).map(v => dimShown(dim, v)))} (lo sacaste)`);
    }
    if (sel.des.size) {
      const ok = vals.some(v => sel.des.has(v));
      if (isLoc) locDes.push(ok);
      else { max++; if (ok) score++; }
    }
  }
  // Un lugar deseable no saca a nadie: si hay obligatorios, también se suman los suyos (Palermo obligatorio y Barrio
  // Norte deseable muestra los de los dos; los de Barrio Norte, más arriba)
  if (locReq.length && !locReq.includes(true) && !locDes.includes(true) && !(st.unknown && locReq.every(v => v === null))) {
    if (!why) return null;
    why.push(...locWhy);
  }
  if (locDes.length) { max++; if (locDes.includes(true)) score++; }
  for (const [key, s] of C.feats) {
    const v = x.f[key];
    const has = v === 1 || (st.useDesc && v === 2);
    if (s === 2 && !has) { if (!why) return null; why.push(`${v === -1 ? 'No tiene' : 'No dice que tenga'} ${lower1(featLabel(key))}`); }
    if (s === -1 && has) { if (!why) return null; why.push(`Tiene ${lower1(featLabel(key))} (lo sacaste)`); }
    if (s === 1) { max++; if (has) { score++; met.push(key); } else miss.push(key); }
  }
  return { score, max, met, miss };
}

function refresh(keepScroll = false) {
  const results = $('.results'), top = results.scrollTop, shown = S.shown;
  const C = compile();
  const ctx = {
    pubCut: S.state.pubFrom || (S.state.pub ? daysAgoISO(S.state.pub) : ''),
    // "Solo lo que se ve en el mapa" solo filtra si el mapa se ve (en pantallas angostas puede estar oculto)
    bounds: S.state.inBounds && mapShown() ? S.map.getBounds() : null,
  };
  const out = [];
  S.evals = new Map();
  for (const x of S.items) {
    if (S.simView) {  // los parecidos a uno (sin filtros, como los favoritos)
      if (!S.simView.ids.has(x.id)) continue;
      out.push(x); S.evals.set(x.id, evaluate(x, C, ctx) || { score: 0, max: 0, met: [], miss: [] });
      continue;
    }
    const ev = evaluate(x, C, ctx);
    if (S.favView) {  // solo favoritos, sin filtros: los que no cumplen los filtros igual aparecen (con por qué)
      if (!markFor(x).fav) continue;
      let why;
      out.push(x); S.evals.set(x.id, ev || { ...evaluate(x, C, ctx, (why = [])), off: true, why });
    } else if (ev) { out.push(x); S.evals.set(x.id, ev); }
  }
  if (S.favView) {
    for (const x of S.goneFavs || []) if (markFor(x).fav) { out.push(x); S.evals.set(x.id, { score: 0, max: 0, met: [], miss: [] }); }
  }
  if (S.simView) out.sort((a, b) => a.m2 - b.m2);
  else sortItems(out);
  S.filtered = out;
  $('#count').textContent = fmt(out.length);
  $('#countLabel').textContent = S.favView ? (out.length === 1 ? 'favorito' : 'favoritos') : out.length === 1 ? 'departamento' : 'departamentos';
  $('#quick').hidden = !!(S.favView || S.simView);
  document.body.classList.toggle('fav-view', !!S.favView);
  const onMap = out.reduce((n, x) => n + (hasSpot(x) ? 1 : 0), 0), off = out.length - onMap;
  $('#mapCount').textContent = `${fmt(onMap)} en el mapa${off ? ` · ${fmt(off)} sin ubicar` : ''}`;
  $('#mapCount').title = off ? `${fmt(off)} no traen ubicación o la que traen está mal (cae en el río o en otra ciudad); se ubican por la dirección cuando se puede` : '';
  renderActive();
  renderQuick();
  renderList(true);
  if (keepScroll) {  // recarga en segundo plano (búsqueda en curso): no mover la lista
    while (S.shown < Math.min(shown, S.filtered.length)) renderList(false);
    results.scrollTop = top;
  }
  renderMarkers();
  updateBadges();
  renderCompareBar();
}

// Orden de la lista. Se calcula la clave de cada aviso una sola vez y se compara con < y > (con funciones y
// localeCompare dentro del sort tardaba 4 a 6 veces más con 30.000 avisos). Con un segundo orden, los que
// empatan en el primero (por ejemplo, los que tienen 4 de 5 deseables) se ordenan por el segundo; los que
// siguen empatados, por los más nuevos y los más baratos.
const SORT_KEYS = {  // [valor, descendente]
  score: (x, e) => [[e && e.max ? e.score / e.max : 0, true]],
  new: x => [[x.pu || x.fs, true], [x.fs, true]],
  price_asc: x => [[totalPrice(x) ?? 1e12, false]],
  price_desc: x => [[totalPrice(x) ?? -1, true]],
  m2_asc: x => [[x.m2 ?? 1e12, false]],
  // si falta una superficie se usa la otra (la total incluye la cubierta)
  supt_desc: x => [[x.st || x.sc || -1, true]],
  supc_desc: x => [[x.sc || x.st || -1, true]],
  drop: x => [[x.dr ?? -1, true]],
  deal: x => [[x._c?.d ?? 1e6, false]],
  near: x => [[x._d ?? 1e12, false]],
};
// Órdenes que cambiaron de nombre: "Más grandes" era por superficie cubierta
const SORT_ALIAS = { sup_desc: 'supc_desc' };
const SORT_TIE = x => [[x.pu || x.fs, true], [totalPrice(x) ?? 1e12, false]];
const sortMode = k => (k === 'near' && !S.state.near ? null : SORT_KEYS[k] ? k : null);
function sortItems(arr) {
  const mode = sortMode(S.state.sort) || 'score', then = sortMode(S.state.sort2);
  const ev = S.evals;
  const keyOf = (x, e) => [...SORT_KEYS[mode](x, e), ...(then && then !== mode ? SORT_KEYS[then](x, e) : []), ...SORT_TIE(x)];
  const rows = arr.map(x => ({ x, k: keyOf(x, ev.get(x.id)) }));
  rows.sort((a, b) => {
    for (let i = 0; i < a.k.length; i++) {
      const [va, desc] = a.k[i], vb = b.k[i][0];
      if (va !== vb) return (va < vb) === desc ? 1 : -1;
    }
    return 0;
  });
  for (let i = 0; i < rows.length; i++) arr[i] = rows[i].x;
}

// Los filtros puestos, arriba de la lista. Con muchos, uno por grupo del panel ("Ubicación: Palermo, Belgrano y 14
// más"), que se abre para ver y quitar cada uno; con pocos, todos sueltos.
const ACTIVE_LOOSE = 6;  // hasta cuántos se muestran sueltos
function renderActive() {
  const st = S.state, parts = [];
  const add = (group, label, clear, short = label) => parts.push({ group, label, short, clear });
  const cap = t => t[0].toUpperCase() + t.slice(1);
  if (priceTxt(st)) add('precio', cap(priceTxt(st)), () => { st.price = { min: null, max: null }; });
  if (st.m2max) add('precio', `Hasta USD ${fmt(st.m2max)}/m²`, () => { st.m2max = null; });
  if (st.expmax) add('precio', `Expensas hasta $ ${fmt(st.expmax)}`, () => { st.expmax = null; });
  if (st.noPrice === 'hide') add('precio', 'Sin los que no dicen el precio', () => { st.noPrice = 'show'; });
  if (st.noPrice === 'only') add('precio', 'Solo los que no dicen el precio', () => { st.noPrice = 'show'; });
  if (st.near) add('barrios', `A menos de ${fmtDist(st.near.r)} de ${st.near.label}`, () => { st.near = null; renderNear(); });
  for (const [k, d] of Object.entries(RANGES)) {
    const r = st.rng[k];
    if (r.min == null && r.max == null) continue;
    const t = r.min != null && r.max != null ? (r.min === r.max ? `${r.min}` : `${r.min} a ${r.max}`) : r.min != null ? `${r.min} o más` : `hasta ${r.max}`;
    add('tamano', `${d.label}: ${t}`, () => { st.rng[k] = { min: null, max: null }; });
  }
  if (st.supc.min || st.supc.max) add('tamano', `Sup. cubierta: ${rangeTxt(st.supc.min || null, st.supc.max || null, ' m²')}`, () => { st.supc = { min: null, max: null }; });
  if (st.supt.min || st.supt.max) add('tamano', `Sup. total: ${rangeTxt(st.supt.min || null, st.supt.max || null, ' m²')}`, () => { st.supt = { min: null, max: null }; });
  if (st.antig.min != null || st.antig.max != null) {
    add('antig', `Antigüedad: ${rangeTxt(st.antig.min, st.antig.max, ' años')}`, () => { st.antig = { min: null, max: null }; });
  }
  if (st.avoidFlood) add('entorno', 'Sin zonas inundables', () => { st.avoidFlood = false; });
  if (st.maxNoise) add('entorno', `Ruido de día menor a ${st.maxNoise} dBA`, () => { st.maxNoise = null; });
  if (st.noBoliche) add('entorno', 'Sin boliches cerca', () => { st.noBoliche = false; });
  if (st.maxCrime) add('entorno', `Robos y hurtos: ${CRIME_OPTS.find(([v]) => v === st.maxCrime)?.[1].toLowerCase()}`, () => { st.maxCrime = null; });
  if (pubTxt(st)) add('pub', `Publicados: ${pubTxt(st)}`, () => { st.pubFrom = null; st.pub = 0; });
  if (st.onlyNew) add('pub', 'Solo nuevos', () => { st.onlyNew = false; });
  if (st.onlyDrop) add('pub', 'Solo bajas de precio', () => { st.onlyDrop = false; });
  if (st.onlyDeal) add('avanzado', 'Más baratos que parecidos', () => { st.onlyDeal = false; });
  if (st.sold === 'hide') add('avanzado', 'Sin reservados ni vendidos', () => { st.sold = 'show'; });
  if (st.sold === 'only') add('avanzado', 'Solo reservados o vendidos', () => { st.sold = 'show'; });
  if (st.hideOdd) add('avanzado', 'Sin datos para revisar', () => { st.hideOdd = false; });
  if (st.marks !== 'all') add('avanzado', `Mostrando: ${(MARK_OPTS.find(([v]) => v === st.marks)?.[1] || st.marks).toLowerCase()}`, () => { st.marks = 'all'; });
  if (st.inBounds) add('avanzado', mapShown() ? 'Solo lo que se ve en el mapa' : 'Solo lo que se ve en el mapa (no filtra: el mapa está oculto)', () => { st.inBounds = false; $('#inBounds').checked = false; });
  if (st.q) add('q', `Texto: “${st.q}”`, () => { st.q = ''; $('#q').value = ''; S.searchIds = null; });
  for (const [k, s] of Object.entries(st.tri)) {
    if (!s) continue;
    const [dim, ...rest] = k.split(':');
    const val = rest.join(':'), d = DIMS[dim];
    const short = dim === 'f' ? featLabel(val) : dim === 'cm' ? `Comuna ${val}` : d?.active ? d.active(val) : d?.fmt ? d.fmt(val) : val;
    const label = dim === 'f' || dim === 'cm' || d?.active ? short : dim === 'b' && isPartido(val) ? `Partido: ${val}` : `${d?.label}: ${short}`;
    parts.push({ group: dim === 'f' ? 'caract' : d?.group || 'caract', label, short, tri: k, s, clear: () => { delete st.tri[k]; } });
  }
  renderActive.parts = parts;
  if (S.simView) {
    const ref = S.byId.get(S.simView.of);
    const n = S.simView.ids.size - (S.simView.ids.has(S.simView.of) ? 1 : 0);
    $('#activeFilters').innerHTML = `<div class="fav-banner"><span>Estás viendo los ${fmt(n)} parecidos a ${esc(tidy(ref?.a || ref?.t || 'este departamento'))} (${esc(S.simView.label)}) y a ese, marcado: de más barato a más caro por m², sin tus filtros. <button class="link" data-simexit>Volver a la búsqueda</button></span></div>`;
  } else if (S.favView) {
    $('#activeFilters').innerHTML = `<div class="fav-banner"><span>Estás viendo solo tus favoritos, sin los filtros. <button class="link" data-favexit>Volver a la búsqueda</button></span>${zpFavLine()}
      <span class="fav-dl">Descargar para comparar: <button class="ghost small" data-export="xlsx" title="Una planilla con todos los datos, para ordenar y filtrar">Excel</button><button class="ghost small" data-export="pdf" title="Una tabla y una ficha con foto de cada uno, para imprimir o guardar como PDF">PDF</button></span></div>`;
  } else {
    const one = (p, i, text = p.label) => `<span class="chip${p.s ? ` s${p.s}` : ''}">${esc(text)}<button data-clear="${i}" aria-label="Quitar ${esc(p.label)}">×</button></span>`;
    let html;
    if (parts.length <= ACTIVE_LOOSE) {
      html = parts.map((p, i) => one(p, i)).join('');
      renderActive.open = null;
    } else {
      const names = Object.fromEntries([...FILTER_GROUPS, ['q', 'Texto']]);
      const groups = [...new Set(parts.map(p => p.group))].sort((a, b) => Object.keys(names).indexOf(a) - Object.keys(names).indexOf(b));
      const byGroup = g => parts.map((p, i) => (p.group === g ? i : -1)).filter(i => i >= 0);
      if (renderActive.open && byGroup(renderActive.open).length < 2) renderActive.open = null;
      const MARK = { 2: '✓', 1: '+', '-1': '×' };
      const row = i => {
        const p = parts[i];
        return `<li class="ag-row${p.s ? ` s${p.s}` : ''}"><span class="ag-mark" aria-hidden="true">${MARK[p.s] || ''}</span><span class="ag-lbl">${esc(p.short)}</span><button data-clear="${i}" aria-label="Quitar ${esc(p.label)}" title="Quitar">×</button></li>`;
      };
      html = groups.map(g => {
        const idx = byGroup(g);
        if (idx.length === 1) return one(parts[idx[0]], idx[0]);
        const shorts = idx.map(i => (parts[i].s === -1 ? `sin ${parts[i].short}` : parts[i].short));
        const sum = shorts.length > 3 ? `${shorts.slice(0, 2).join(', ')} y ${shorts.length - 2} más` : shorts.join(', ');
        const name = esc(names[g] || g), isOpen = renderActive.open === g;
        const menu = isOpen ? `<div class="ag-menu" id="agMenu" role="group" aria-label="Filtros de ${name}">
          <ul>${idx.map(row).join('')}</ul>
          <button class="link ag-all" data-aclear="${esc(g)}">Quitar los ${idx.length}</button></div>` : '';
        return `<span class="chip agroup${isOpen ? ' open' : ''}"><button class="ag-name" data-agroup="${esc(g)}" aria-expanded="${isOpen}"${isOpen ? ' aria-controls="agMenu"' : ''} title="${isOpen ? 'Cerrar' : 'Ver cada uno'}"><b>${name}</b> <span class="ag-sum">${esc(sum)}</span> <span class="ag-n">${idx.length}</span></button><button data-aclear="${esc(g)}" aria-label="Quitar los filtros de ${name}">×</button>${menu}</span>`;
      }).join('') + '<button class="link a-clear" data-aclear="*">Quitar todos</button>';
    }
    $('#activeFilters').innerHTML = html;
    const menu = $('#agMenu');
    // (que no se salga por la derecha)
    if (menu && menu.getBoundingClientRect().right > document.documentElement.clientWidth - 8) menu.classList.add('right');
  }
  if ($('#presetMenu')) renderPresetMenu();
}

// ----------------------------------------------------------------------------
// Lista
// ----------------------------------------------------------------------------
const PAGE = 40;

function renderList(reset) {
  const list = $('#list');
  list.removeAttribute('aria-busy');
  if (reset) {
    S.shown = 0;
    list.innerHTML = '';
    list.parentElement.scrollTop = 0;
  }
  if (!S.items.length) {
    list.innerHTML = S.running ? `<div class="empty"><h3>Buscando departamentos…</h3><p>En unos minutos empiezan a aparecer acá.</p></div>`
      : `<div class="empty"><h3>Todavía no hay avisos</h3>
      <p>La primera búsqueda tarda un rato porque revisa todos los portales. Los avisos van apareciendo a medida que avanza.</p>
      <button class="primary" id="emptyStart">Buscar departamentos</button></div>`;
    $('#more').textContent = '';
    return;
  }
  if (!S.filtered.length) {
    list.innerHTML = `<div class="empty"><h3>Ningún departamento cumple todos los filtros</h3>
      <p>Probá pasar alguna opción de obligatoria a deseable, o quitá algún filtro de arriba con la ×.</p>
      ${S.state.unknown ? '' : '<p class="hint">Los avisos que no informan un dato que marcaste como obligatorio no se muestran. Podés incluirlos en <b>Mis marcas y otras opciones</b>.</p>'}</div>`;
    $('#more').textContent = '';
    return;
  }
  const next = S.filtered.slice(S.shown, S.shown + PAGE);
  list.insertAdjacentHTML('beforeend', next.map(card).join(''));
  S.shown += next.length;
  $('#more').textContent = S.shown < S.filtered.length ? `Mostrando ${fmt(S.shown)} de ${fmt(S.filtered.length)}…` : '';
}

function placeHTML(x) {
  const b = x.b || 'Barrio sin dato', z = x.zo;
  // (en un partido, la zona es la localidad: "Olivos, Vicente López")
  if (!z || isPartido(b) || fold(z).startsWith(fold(b)) || fold(b).startsWith(fold(z))) return esc(placeName(x));
  return `${esc(b)} <small class="zo" title="El portal lo publicó como ${esc(z)}; según el mapa queda en ${esc(b)}">(el aviso dice ${esc(z)})</small>`;
}
const fold = s => String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();

const placeName = x => {
  const b = x.b || 'Barrio sin dato', z = x.zo;
  if (!z || z.toLowerCase() === b.toLowerCase()) return b;
  if (isPartido(b)) return `${z}, ${b}`;
  return z.toLowerCase().startsWith(b.toLowerCase()) ? z : `${b}, ${z}`;
};
// Nombre de cada portal donde está publicado; si un portal tiene el mismo departamento dos veces (avisos repetidos),
// "Zonaprop 1", "Zonaprop 2"
function srcNames(x) {
  const total = {}, seen = {};
  for (const s of x.s) total[s[0]] = (total[s[0]] || 0) + 1;
  return x.s.map(s => {
    const name = S.meta.sources[s[0]] || s[0];
    return total[s[0]] > 1 ? `${name} ${(seen[s[0]] = (seen[s[0]] || 0) + 1)}` : name;
  });
}
// Hasta dos etiquetas sobre la foto (lo que más se mira de un vistazo), si el portal lo dice
const PHOTO_TAGS = ['pileta', 'terraza', 'balcon', 'patio', 'cochera'];
function photoTags(x) {
  const tags = [];
  if (x.an === 0 && !enObra(x) && !pozoDudoso(x)) tags.push(['nuevo', 'A estrenar']);
  for (const k of PHOTO_TAGS) if (tags.length < 2 && x.f[k] === 1) tags.push([k, featLabel(k)]);
  return tags;
}
const SHOWCASE = ['apto_credito', 'balcon', 'terraza', 'patio', 'cochera', 'luminoso', 'lavadero', 'lavarropas', 'suite', 'pileta', 'parrilla', 'sum', 'gimnasio', 'aire', 'calefaccion', 'mascotas', 'apto_profesional'];
const featLabel = k => S.meta.features.find(f => f.key === k)?.label || k;

function specsHTML(x) {
  const s = [];
  // un monoambiente con dormitorio es un monoambiente dividido
  if (x.am != null) s.push(x.am === 1 ? `<b>Monoambiente</b>${x.do > 0 ? ' dividido' : ''}` : `<b>${x.am}</b> amb.`);
  if (x.do > 0 && x.am !== 1) s.push(`<b>${x.do}</b> dorm.`);
  if (x.ba != null) s.push(`<b>${x.ba}</b> baño${x.ba > 1 ? 's' : ''}${x.to ? ' + toilette' : ''}`);
  if (x.sc || x.st) s.push(`<b>${fmt(x.sc || x.st)}</b> m² ${x.sc ? 'cub.' : 'tot.'}${x.sc && x.st && x.st > x.sc + 1 ? ` <span class="dim">(${fmt(x.st)} tot.)</span>` : ''}`);
  if (enObra(x)) s.push(`<b>${esc(x.eo)}</b>`);
  else if (x.an != null) s.push(x.an === 0 ? `<b>A estrenar</b>${pozoDudoso(x) ? ` <em class="obra-q" title="La descripción dice: «${esc(x.ob)}»">¿en pozo?</em>` : ''}` : `<b>${x.an}</b> año${x.an === 1 ? '' : 's'}`);
  if (x.co >= 1 || x.f.cochera === 1) s.push(`<b>${x.co > 1 ? x.co + ' cocheras' : 'Cochera'}</b>`);
  if (x.di) s.push(esc(x.di));
  if (x.or) s.push(`Orient. ${esc(ORIENT[x.or] || x.or)}`);
  return s.map(t => `<span>${t}</span>`).join('');
}

function card(x) {
  const ev = S.evals.get(x.id) || { score: 0, max: 0, met: [], miss: [] };
  const mk = markFor(x);
  const ph = x.ph || [];
  const seen = isSeen(x);
  const cmp = S.state.compare.includes(x.id);
  const flags = [];
  if (S.simView?.of === x.id) flags.push('<span class="flag ref">El que estabas mirando</span>');
  if (isNewFor(x)) flags.push('<span class="flag new">Nuevo</span>');
  if (x.dr) flags.push(`<span class="flag drop">Bajó ${String(x.dr).replace('.', ',')}%</span>`);
  if (x._q.length) flags.push(`<span class="flag odd" title="${esc(x._q.join('\n'))}">Revisar datos</span>`);
  if (x.gn) flags.push(`<span class="flag gone" title="Dejó de aparecer en los portales${x.gn !== '?' ? ` el ${dmy(x.gn)}` : ''}: se vendió, se reservó o lo sacaron">Ya no está publicado</span>`);
  else if (ev.off) {
    const why = ev.why?.length ? `No cumple ${ev.why.length === 1 ? 'este filtro' : 'estos filtros'}:\n• ${ev.why.join('\n• ')}` : 'Está en tus favoritos pero no cumple los filtros que tenés puestos';
    flags.push(`<button class="flag off" data-why title="${esc(why)}" aria-label="Fuera de tus filtros. ${esc(why)}">Fuera de tus filtros</button>`);
  }
  let feats;
  if (ev.max) {
    feats = ev.met.map(k => `<span class="ok${x.f[k] === 2 ? ' desc' : ''}" title="${x.f[k] === 2 ? 'Mencionado en la descripción' : ''}">${esc(featLabel(k))}</span>`).join('')
      + ev.miss.map(k => `<span class="miss">${esc(featLabel(k))}</span>`).join('');
  } else {
    const onPhoto = new Set(photoTags(x).map(t => t[0]));
    feats = SHOWCASE.filter(k => !onPhoto.has(k) && (x.f[k] === 1 || (x.f[k] === 2 && S.state.useDesc))).slice(0, 5)
      .map(k => `<span class="${x.f[k] === 2 ? 'desc' : ''}" title="${x.f[k] === 2 ? 'Mencionado en la descripción' : ''}">${esc(featLabel(k))}</span>`).join('');
  }
  const meter = ev.max ? `<div class="match" title="Cuántas de las opciones que marcaste como deseables tiene"><span class="meter">${Array.from({ length: Math.min(ev.max, 14) }, (_, i) => `<i class="${i < Math.round(ev.score * Math.min(ev.max, 14) / ev.max) ? 'on' : ''}"></i>`).join('')}</span><span class="lbl">Tiene ${ev.score} de ${ev.max} deseables</span></div>` : '';
  const names = srcNames(x);
  const srcs = x.s.map((s, i) => `<a href="${esc(listingUrl(s[1]))}" target="_blank" rel="noopener noreferrer" data-stop title="Abrir el aviso en ${esc(S.meta.sources[s[0]] || s[0])}">${esc(names[i])}${x.s.length > 1 && s[2] && s[3] === 'USD' && s[2] !== x.p ? ` (USD ${fmt(s[2])})` : ''}</a>`).join('');
  return `<article class="card${S.selected === x.id ? ' sel' : ''}${S.simView?.of === x.id ? ' simref' : ''}${mk.discard ? ' discarded' : ''}${seen ? ' seen' : ''}${x.gn ? ' gone' : ''}" data-id="${esc(x.id)}">
    <div class="ph" data-i="0">
      ${ph.length ? `<img src="${esc(safeImg(ph[0]))}" alt="" loading="lazy" referrerpolicy="no-referrer">` : '<div class="noimg">Sin fotos</div>'}
      ${ph.length > 1 ? `<button class="nav prev" data-ph="-1" aria-label="Foto anterior">‹</button><button class="nav next" data-ph="1" aria-label="Foto siguiente">›</button><div class="dots">${ph.map((_, i) => `<i class="${i ? '' : 'on'}"></i>`).join('')}</div>` : ''}
      <div class="flags">${flags.join('')}</div>
      ${ph.length ? `<div class="ph-tags">${photoTags(x).map(t => `<span>${esc(t[1])}</span>`).join('')}</div>` : ''}
      ${saleBand(x)}
      <button class="heart${mk.fav ? ' on' : ''}" data-mark="fav" aria-pressed="${!!mk.fav}" aria-label="${mk.fav ? 'Quitar de favoritos' : 'Guardar en favoritos'}" title="${mk.fav ? 'Quitar de favoritos' : 'Guardar en favoritos'}">
        <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 20.5s-7.5-4.6-7.5-10.2A4.3 4.3 0 0 1 12 7.6a4.3 4.3 0 0 1 7.5 2.7c0 5.6-7.5 10.2-7.5 10.2z"/></svg>
      </button>
      ${seen ? '<button class="seen-tag" data-unseen title="Marcar como no visto">Ya lo viste <b aria-hidden="true">×</b></button>' : ''}
    </div>
    <div class="info">
      <div class="line1">
        <span class="price">${priceHTML(x)}</span>
        ${x.dr && x.pp ? `<span class="was">USD ${fmt(x.pp)}</span>` : ''}
        ${x.m2 ? `<span class="m2">USD ${fmt(x.m2)}/m²</span>` : ''}
      </div>
      ${priceNote(x)}
      ${isDeal(x) ? `<div class="deal" title="${esc(dealText(x))}">${dealLabel(x)}</div>` : ''}
      ${x.ex ? `<div class="exp">+ $ ${fmt(x.ex)} de expensas</div>` : ''}
      <div class="place">${placeHTML(x)}${x.a ? ` <span>${esc(tidy(x.a))}</span>` : ''}${S.state.near && x._d != null ? ` <em class="dist">a ${fmtDist(x._d)}</em>` : ''}${!hasSpot(x) ? ' <small class="nomap" title="El aviso no trae la ubicación (o la que trae está mal) y todavía no se pudo ubicar por la dirección. Se reintenta solo.">sin ubicación en el mapa</small>' : ''}</div>
      <div class="specs">${specsHTML(x)}</div>
      ${envChips(x)}
      <div class="title">${esc(tidy(x.t))}</div>
      ${meter}
      ${feats ? `<div class="fl">${feats}</div>` : ''}
      ${mk.note ? `<div class="note">${esc(mk.note)}</div>` : ''}
      <div class="foot">
        <div class="srcs">${srcs}</div>
        <div class="acts">
          <button class="act cmp${cmp ? ' on' : ''}" data-cmp aria-pressed="${cmp}" title="Agregar a la comparación (hasta 4)">${cmp ? '✓ Comparando' : 'Comparar'}</button>
          <button class="act dis${mk.discard ? ' on' : ''}" data-mark="discard" title="No me interesa: lo saca de la lista">${mk.discard ? 'Descartado' : 'Descartar'}</button>
        </div>
      </div>
    </div>
  </article>`;
}

function rerenderCard(id) {
  const x = S.byId.get(id);
  const el = $(`.card[data-id="${CSS.escape(id)}"]`);
  if (x && el) el.outerHTML = card(x);
}

async function setMark(x, key, value) {
  const main = markFor(x).uid || x.u[0];
  // Al desmarcar se limpia en todos los avisos del grupo (el mismo departamento en otros portales).
  const targets = key === 'note' || value ? [main] : x.u.filter(u => S.marks[u]?.[key]);
  for (const uid of targets) {
    S.marks[uid] = J().marcar(S.profile, uid, { [key]: value });
  }
  rerenderCard(x.id);
  redrawPoints();
  S.favN = null;
  renderQuick();
}

// La cuenta de Zonaprop de un perfil, como la publica la PC (meta.json, «zonaprop.cuentas»; antes había una sola,
// con el perfil al que iban sus favoritos)
function zpAccount(perfil = S.profile) {
  const z = S.meta?.zonaprop;
  if (!z) return null;
  return z.cuentas ? z.cuentas[perfil] || null : z.perfil === perfil ? z : null;
}

// Los favoritos de la cuenta de Zonaprop del perfil (los lee la PC de casa al empezar cada búsqueda, cada hora y al abrir; ver
// jacaranda/zonaprop.py): se marcan los que guardaste allá desde la última lectura y se desmarcan los que sacaste.
// Solo con una lectura completa (si la sesión venció o falló, no se toca nada). Lo que hagas en Jacarandá no cambia
// Zonaprop: si sacás de favoritos uno que sigue guardado allá, no vuelve.
function syncZonaprop() {
  const z = zpAccount();
  if (z?.estado === 'sin-sesion' && z.leidos) zpExpired(z);
  if (!z || z.estado !== 'ok' || !z.leidos || S.zp?.leidos === z.leidos) return;
  const now = new Set((z.favoritos || []).filter(f => f.tipo !== 'DEVELOPMENT').map(f => f.uid));
  const before = new Set(S.zp?.aplicados || []);
  let added = 0, removed = 0;
  for (const uid of now) {
    const x = S.byUid.get(uid);  // (si todavía no está en la lista, queda marcado para cuando llegue)
    if (before.has(uid) || (x ? markFor(x).fav : S.marks[uid]?.fav)) continue;
    S.marks[uid] = J().marcar(S.profile, uid, { fav: 1 });
    if (x) added++;
  }
  for (const uid of before) {
    if (now.has(uid)) continue;
    // como al tocar el ♡: se desmarca el departamento entero (el mismo aviso en otros portales)
    const x = S.byUid.get(uid), uids = (x ? x.u : [uid]).filter(u => S.marks[u]?.fav);
    for (const u of uids) S.marks[u] = J().marcar(S.profile, u, { fav: 0 });
    if (x && uids.length) removed++;
  }
  S.zp = { aplicados: [...now], leidos: z.leidos };
  J().guardarZonaprop(S.profile, S.zp);
  const parts = [added && (added === 1 ? '1 favorito nuevo' : `${added} favoritos nuevos`),
    removed && (removed === 1 ? 'se sacó 1 que sacaste allá' : `se sacaron ${removed} que sacaste allá`)].filter(Boolean);
  if (parts.length) setTimeout(() => toast(`Zonaprop: ${parts.join(' y ')}.`, 6000), 1500);
}

// Si la sesión de Zonaprop venció (y la PC no pudo volver a entrar), se avisa una vez por día
function zpExpired(z) {
  const today = new Date().toISOString().slice(0, 10), k = `zpVencida:${S.profile}`;
  try {
    if (localStorage.getItem(k) === today) return;
    localStorage.setItem(k, today);
  } catch (e) { /* sin almacenamiento: se avisa igual */ }
  const why = z.auto?.resultado === 'rechazada' ? 'Zonaprop no aceptó tu contraseña guardada (¿la cambiaste?)' : 'La sesión de Zonaprop venció';
  setTimeout(() => toast(`${why}: tus favoritos de allá no se están pasando. Para volver a conectar: Ajustes → Favoritos de Zonaprop.`, 9000), 2500);
}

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

// ----------------------------------------------------------------------------
// Detalle
// ----------------------------------------------------------------------------
async function openDetail(id) {
  const x = S.byId.get(id);
  if (!x) return;
  selectItem(id);
  markSeen(x);
  const body = $('#drawerBody');
  body.innerHTML = `${CLOSE_BTN}<div class="d-body"><p>Cargando…</p></div>`;
  $('#drawer').classList.add('open');
  $('#drawer').setAttribute('aria-hidden', 'false');
  $('#drawerBg').hidden = false;
  let det = [];
  try { det = await J().ficha(id); } catch (e) { /* se muestra lo que hay en la lista */ }
  if (S.selected !== id) return;
  body.innerHTML = detailHTML(x, det);
  initDetailMap(x);
  fillTrend(x);  // el m² del barrio en el tiempo (se baja una sola vez)
  if (S.map && hasSpot(x) && S.state.view !== 'list') S.map.panTo([x.la, x.lo]);
}

// Para Google Maps: el punto exacto o, si se ubicó por la dirección, la dirección (Google la ubica mejor)
const gmapsQuery = x => (x.ca && x.a && /\d/.test(x.a)
  ? encodeURIComponent(`${x.a}, ${isPartido(x.b) ? `${x.zo || x.b}, Buenos Aires` : 'CABA'}`)
  : `${Number(x.la)},${Number(x.lo)}`);

// Mapa chico de la zona dentro del detalle
function initDetailMap(x) {
  if (S.dmap) { S.dmap.remove(); S.dmap = null; }
  const el = $('#dMap');
  if (!el || !window.L) return;
  S.dmap = L.map(el, { scrollWheelZoom: false }).setView([x.la, x.lo], 16);
  const base = streetLayer().addTo(S.dmap);
  // si OpenStreetMap no responde (y el mapa grande todavía no se dio cuenta), el de Esri
  let ok = 0, bad = 0;
  base.on('tileload', () => { ok++; });
  base.on('tileerror', () => {
    if (++bad !== 3 || ok || !S.dmap) return;
    S.dmap.removeLayer(base);
    esriLayer('World_Street_Map').addTo(S.dmap);
  });
  // ubicado por la dirección: suele quedar a menos de 200 m del lugar real
  if (x.ca) L.circle([x.la, x.lo], { radius: 200, color: pal().hot, weight: 1.5, fillOpacity: 0.08, interactive: false }).addTo(S.dmap);
  L.circleMarker([x.la, x.lo], { radius: 8, color: pal().ring, weight: 2.5, fillColor: pal().hot, fillOpacity: 1 }).addTo(S.dmap);
  setTimeout(() => S.dmap && S.dmap.invalidateSize(), 260);  // el panel termina de abrirse
}

// El easter egg: los jacarandás de la Ciudad en el mapa (se prende y se apaga desde el detalle)
async function toggleJacarandas(id) {
  S.jacaLayer ||= L.layerGroup();
  if (S.map.hasLayer(S.jacaLayer)) { S.map.removeLayer(S.jacaLayer); toast('Listo, sin jacarandás.'); return; }
  if (!S.jacaLayer.getLayers().length) {
    try {
      const pts = await J().jacarandas();
      pts.forEach(([lo, la]) => L.circleMarker([la, lo], { pane: 'env', radius: 3, stroke: false, fillColor: '#8e5bd6', fillOpacity: 0.8, interactive: false }).addTo(S.jacaLayer));
    } catch (e) {
      toast(`No se pudieron cargar los jacarandás: ${e.message}`, 5000);
      return;
    }
  }
  S.jacaLayer.addTo(S.map);
  toast(`${fmt(S.jacaLayer.getLayers().length)} jacarandás en las veredas y plazas de la Ciudad (censo de arbolado 2017-2018). Para sacarlos, tocá de nuevo “Ver los jacarandás”.`, 7000);
  showOnMap(id);
}

// Cierra el detalle y muestra el departamento en el mapa grande
function showOnMap(id) {
  const x = S.byId.get(id);
  if (!x || !hasSpot(x) || !S.map) return;
  closeDetail();
  if (S.state.view === 'list') {
    S.state.view = innerWidth > 1200 ? 'split' : 'map';
    applyView();
    saveState();
  }
  setTimeout(() => {
    S.map.invalidateSize();
    S.map.setView([x.la, x.lo], 17);
    selectItem(id, true);
    openPointPopup(x);
  }, 120);
}
window.openDetail = openDetail;

const CLOSE_BTN = '<div class="drawer-top"><button class="ghost small drawer-close" id="drawerClose">Cerrar</button></div>';

// Deja de marcar en rojo el departamento que se estaba mirando
function clearSelection() {
  const prev = S.selected;
  S.selected = null;
  if (!prev) return;
  updateHot();
  $(`.card[data-id="${CSS.escape(prev)}"]`)?.classList.remove('sel');
}

const listY = (a, y = 'y') => (a.length > 1 ? `${a.slice(0, -1).join(', ')} ${y} ${a[a.length - 1]}` : a[0] || '');

function closeDetail() {
  clearSelection();
  if (S.dmap) { S.dmap.remove(); S.dmap = null; }
  $('#drawer').classList.remove('open');
  $('#drawer').setAttribute('aria-hidden', 'true');
  $('#drawerBg').hidden = true;
}

function histSVG(hist) {
  const pts = hist.filter(h => h.price);
  if (pts.length < 2) return '';
  const W = 600, H = 80, pad = 8;
  const ps = pts.map(p => p.price), lo = Math.min(...ps), hi = Math.max(...ps);
  const t0 = new Date(pts[0].day).getTime(), t1 = new Date(pts[pts.length - 1].day).getTime() || t0 + 1;
  const X = d => pad + (W - 2 * pad) * ((new Date(d).getTime() - t0) / Math.max(1, t1 - t0));
  const Y = p => (hi === lo ? H / 2 : pad + (H - 2 * pad) * (1 - (p - lo) / (hi - lo)));
  let path = '';
  pts.forEach((p, i) => { path += (i ? ` H${X(p.day).toFixed(1)} V${Y(p.price).toFixed(1)}` : `M${X(p.day).toFixed(1)} ${Y(p.price).toFixed(1)}`); });
  path += ` H${W - pad}`;
  return `<svg viewBox="0 0 ${W} ${H}" preserveAspectRatio="none"><path d="${path}" fill="none" stroke="#7656c8" stroke-width="2.5" vector-effect="non-scaling-stroke"/>
    ${pts.map(p => `<circle cx="${X(p.day).toFixed(1)}" cy="${Y(p.price).toFixed(1)}" r="3.5" fill="#7656c8" vector-effect="non-scaling-stroke"/>`).join('')}</svg>
    <div class="lab">${pts.map(p => `${dmy(p.day)}: ${p.currency === 'USD' ? 'USD' : '$'} ${fmt(p.price)}`).join(' · ')}</div>`;
}

// Las descripciones de cada portal, la más larga primero y sin repetir (sin los renglones vacíos de más)
function descriptions(det) {
  const out = [];
  for (const d of [...det].sort((a, b) => (b.description || '').length - (a.description || '').length)) {
    const text = String(d.description || '').replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim();
    const key = fold(text).replace(/[^a-z0-9]+/g, '');
    if (!key) continue;
    const same = out.find(o => o.key.includes(key) || key.includes(o.key));
    if (same) { if (!same.labels.includes(d.label)) same.labels.push(d.label); }
    // (de los avisos repetidos del mismo portal, una sola descripción: la más larga)
    else if (!out.some(o => o.labels.includes(d.label))) out.push({ key, text, labels: [d.label] });
  }
  return out;
}

// Los avisos repetidos (mismo portal, inmobiliaria, precio y estado) van en una sola fila: los demás, como enlaces
function sourceRows(det) {
  const rows = new Map();
  for (const d of det) {
    const key = [d.label, fold(d.publisher || ''), d.price, d.currency, d.active].join('|');
    if (rows.has(key)) rows.get(key).more.push(d);
    else rows.set(key, { d, more: [] });
  }
  return [...rows.values()];
}

function detailHTML(x, det) {
  const mk = markFor(x);
  const photos = [], keys = new Set();
  for (const p of [...det.flatMap(d => d.photos || []), ...(x.ph || [])]) {
    if (!safeImg(p) || keys.has(photoKey(p))) continue;
    keys.add(photoKey(p));
    photos.push(p);
  }
  detailHTML.photos = photos;
  const descs = descriptions(det);
  // Cada dato de la grilla; html: true cuando el valor ya viene armado
  const row = (k, v, html = false) => (v == null || v === '' ? '' : `<div><dt>${k}</dt><dd>${html ? v : esc(v)}</dd></div>`);
  const antig = enObra(x) ? esc(x.eo) : x.an == null ? '<span class="dim">Sin dato</span>'
    : x.an === 0 ? 'A estrenar' + (pozoDudoso(x) ? ' <em class="obra-q">¿en pozo?</em>' : '') : `${x.an} año${x.an === 1 ? '' : 's'}`;
  const sameZone = !x.zo || fold(x.zo) === fold(x.b);
  const groups = {};
  const multi = new Set(det.map(d => d.label)).size > 1;
  for (const f of S.meta.features) {
    const v = x.f[f.key];
    if (v == null) continue;
    // Qué dice cada portal (el mismo departamento puede estar en varios y no todos cargan lo mismo)
    const says = { 1: [], 2: [], '-1': [] };
    const featOf = d => (d.features || {})[f.key];
    // (sin repetir el portal: puede tener el mismo departamento en dos avisos)
    for (const d of det) { const fv = featOf(d); if (fv != null && says[fv] && !says[fv].includes(d.label)) says[fv].push(d.label); }
    const silent = [...new Set(det.filter(d => featOf(d) == null).map(d => d.label))].filter(l => !says[1].includes(l) && !says[2].includes(l));
    const parts = [];
    if (says[1].length) parts.push(`Lo dice ${listY(says[1])}`);
    if (says[2].length) parts.push(`Lo menciona la descripción en ${listY(says[2])}`);
    if (says['-1'].length) parts.push(`${listY(says['-1'])} dice que no`);
    if (multi && silent.length) parts.push(`${listY(silent)} no lo ${silent.length > 1 ? 'mencionan' : 'menciona'}`);
    const cls = v === 3 ? 'conf' : v === 1 ? 'ok' : v === 2 ? 'ok desc' : 'miss';
    const who = multi && v !== -1 && (silent.length || says['-1'].length) ? ` <small>${esc(v === 3 ? 'dudoso' : [...says[1], ...says[2]].join(', '))}</small>` : '';
    (groups[f.group] ||= []).push(`<span class="${cls}" title="${esc(parts.join('. ') + '.')}">${esc(f.label)}${who}</span>`);
  }
  const histMap = new Map();
  for (const d of det) {
    if ((d.history || []).length < 2) continue;
    const key = JSON.stringify(d.history.map(h => [h.day, h.price]));
    const same = histMap.get(key);
    if (!same) histMap.set(key, { label: d.label, h: d.history });
    else if (!same.label.split(', ').includes(d.label)) same.label += ', ' + d.label;
  }
  const hist = [...histMap.values()];
  const pubDate = det.map(d => d.published_at).filter(Boolean).sort()[0];
  // los datos sueltos de cada portal, sin repetir (avisos repetidos) ni vacíos
  const raw = [];
  for (const d of det) {
    const text = (d.raw_features || []).join(' · ');
    if (text && !raw.some(r => r.label === d.label && r.text === text)) raw.push({ label: d.label, text });
  }
  return `${CLOSE_BTN}
    ${photos.length ? `<div class="d-gallery n${Math.min(photos.length, 3)}">${photos.slice(0, 3).map((p, i) => `<img src="${esc(safeImg(p))}" alt="Foto ${i + 1}" data-lb="${i}" referrerpolicy="no-referrer">`).join('')}
      ${photos.length > 1 ? `<button class="d-allph" data-lb="0">Ver las ${photos.length} fotos</button>` : ''}</div>` : ''}
    <div class="d-body">
      <div class="d-head">
        ${x.ev ? `<div class="d-alert${x.ev === 'Vendido' ? ' sold' : ''}"><b>${x.ev === 'Vendido' ? 'Dice que está vendido' : 'Dice que está reservado'}</b>, aunque el aviso sigue publicado. Antes de ir, preguntá si sigue disponible.</div>` : ''}
        <div class="line1"><span class="price">${priceHTML(x)}</span>${x.m2 ? `<span class="m2">USD ${fmt(x.m2)}/m²</span>` : ''}${x.ex ? `<span class="exp">+ $ ${fmt(x.ex)} de expensas</span>` : ''}</div>
        ${priceNote(x)}
        ${priceScaleHTML(x)}
        ${totalPrice(x) ? `<div class="d-total">Con los gastos de compra necesitás alrededor de <b>USD ${fmt(x.p + calcGastos(x.p, gastosParams(), whereOf(x)).total)}</b>. <button class="link" data-calc="${x.p}|${whereOf(x)}">Ver el cálculo</button> · <button class="link" data-credito="${x.p}|${x.st || x.sc || ''}|${whereOf(x)}">Simular un crédito</button></div>` : ''}
        <h2>${esc(tidy(x.t))}</h2>
        <div class="place">${placeHTML(x)} <span>${esc(tidy(x.a))}</span></div>
      </div>
      ${detailActions(x)}
      ${pozoDudoso(x) ? `<div class="d-sec d-odd"><h3>¿Está terminado?</h3><p>El aviso dice “a estrenar”, pero la descripción dice: <b>«${esc(x.ob)}»</b>.
        Puede estar en pozo o en construcción: confirmalo con la inmobiliaria.</p></div>` : ''}
      ${x.gn ? `<div class="d-sec d-odd"><h3>Ya no está publicado</h3><p>Dejó de aparecer en los portales${x.gn !== '?' ? ` el ${dmy(x.gn)}` : ''}: se vendió, se reservó o lo sacaron. Queda acá porque es uno de tus favoritos.</p></div>` : ''}
      ${x._q.length ? `<div class="d-sec d-odd"><h3>Datos para revisar</h3><ul>${x._q.map(t => `<li>${esc(t)}</li>`).join('')}</ul>
        <p class="hint">Pueden ser errores de carga o cosas que el aviso no aclara. Confirmalos con la inmobiliaria antes de decidir.</p></div>` : ''}
      <div class="d-sec"><h3>Mis notas</h3><textarea id="noteBox" data-id="${esc(x.id)}" placeholder="Ej: llamar a la inmobiliaria, expensas incluyen agua, visitar el sábado…">${esc(mk.note || '')}</textarea></div>
      <dl class="d-grid">
        ${row('Ambientes', x.am === 1 ? (x.do > 0 ? 'Monoambiente dividido' : 'Monoambiente') : x.am)}${row('Dormitorios', x.am === 1 && !x.do ? null : x.do)}
        ${row('Baños', x.ba)}${row('Toilettes', x.to)}${row('Cocheras', x.co)}
        ${row('Sup. cubierta', x.sc ? fmt(x.sc) + ' m²' : null)}${row('Sup. total', x.st ? fmt(x.st) + ' m²' : null)}
        ${row('Antigüedad', antig, true)}${row('Posesión', x.po)}
        ${row('Tipo', x.su && !['Estándar', 'Monoambiente'].includes(x.su) ? x.su : null)}${row('Disposición', x.di)}${row('Orientación', x.or ? ORIENT[x.or] : null)}
        ${isPartido(x.b) ? row('Partido', x.b) + row('Localidad según el aviso', sameZone ? null : x.zo) : row('Barrio', x.b) + row('Comuna', x.cm) + row('Zona según el aviso', sameZone ? null : x.zo)}
        ${row('Publicado', pubDate ? dmy(pubDate) : null)}${row('Lo vimos por primera vez', dmy(x.fs))}
      </dl>
      ${envSection(x)}
      ${x._c ? `<div class="d-sec"><h3>Comparado con parecidos</h3>${isDeal(x) ? `<div class="deal">${dealLabel(x)}</div>` : ''}<p class="d-cmp">${esc(dealText(x))}</p>
        <div class="row-btns"><button class="ghost small" data-sim>Ver los ${fmt(x._c.n)} parecidos</button></div>
        <p class="hint">Se compara el precio por m² con los avisos que bajó Jacarandá (dentro del rango de precios de la búsqueda), sin contar los que tienen datos para revisar.</p></div>` : ''}
      <div class="d-sec" id="dTrend" hidden></div>
      <div class="d-sec"><h3>Ubicación</h3>
        ${hasSpot(x) ? `<div class="d-map" id="dMap" aria-label="Mapa de la zona"></div>
          <div class="row-btns d-map-btns"><button class="ghost small" data-onmap>Ver en el mapa grande</button>
          <a class="ghost small" href="https://www.google.com/maps/search/?api=1&amp;query=${gmapsQuery(x)}" target="_blank" rel="noopener noreferrer">Abrir en Google Maps</a></div>
          ${x.ca ? '<p class="hint">Ubicación aproximada: el aviso no trae el punto exacto y se ubicó por la dirección.</p>' : ''}`
        : `<p class="hint">Sin ubicación en el mapa: el aviso no la trae (o la que trae está mal)${x.a ? ' y todavía no se pudo ubicar por la dirección. Se reintenta solo' : ''}.</p>`}
      </div>
      <div class="d-sec"><h3>Dónde está publicado</h3><div class="d-src">
        ${sourceRows(det).map(({ d, more }) => `<a href="${esc(listingUrl(d.url))}" target="_blank" rel="noopener noreferrer"${d.active ? '' : ' class="gone" title="Este aviso ya no está publicado"'}><span>${esc(d.label)}${d.publisher ? ` · ${esc(tidy(d.publisher, true))}` : ''}${d.active ? '' : ' · ya no está'}</span><span class="p">${d.price ? `${d.currency === 'USD' ? 'USD' : '$'} ${fmt(d.price)}` : ''}</span></a>
          ${more.length ? `<div class="d-src-more">La inmobiliaria lo publicó ${more.length + 1} veces en ${esc(d.label)}: ${more.map((m, i) => `<a href="${esc(listingUrl(m.url))}" target="_blank" rel="noopener noreferrer">aviso ${i + 2}</a>`).join(' · ')}</div>` : ''}`).join('')
          || x.s.map((s, i) => `<a href="${esc(listingUrl(s[1]))}" target="_blank" rel="noopener noreferrer"><span>${esc(srcNames(x)[i])}</span><span class="p">${s[2] ? `${s[3] === 'USD' ? 'USD' : '$'} ${fmt(s[2])}` : ''}</span></a>`).join('')}
      </div></div>
      ${hist.length ? `<div class="d-sec hist"><h3>Historial de precio</h3>${hist.map(h => `<div class="lab">${esc(h.label)}</div>${histSVG(h.h)}`).join('')}</div>` : ''}
      ${Object.keys(groups).length ? `<div class="d-sec"><h3>Características</h3>${Object.entries(groups).map(([g, l]) => `<div class="featgroup-title">${esc(g)}</div><div class="fl">${l.join('')}</div>`).join('')}
        <p class="hint">Con borde punteado: mencionado solo en la descripción. Tachado: la descripción dice que no.${multi ? ' Si está en varios portales, al lado figura cuál lo dice (pasá el mouse para ver el detalle); “dudoso”: un portal dice que sí y otro que no.' : ''}</p></div>` : ''}
      <div class="d-sec"><h3>Descripción</h3>${descs.length > 1 ? `<p class="hint">Según ${esc(listY(descs[0].labels))}.</p>` : ''}<div class="d-desc">${esc(descs[0]?.text) || '<span class="dim">El aviso no tiene descripción.</span>'}</div>
        ${descs.slice(1).map(d => `<details class="d-more"><summary>Ver la descripción de ${esc(listY(d.labels))}</summary><div class="d-desc">${esc(d.text)}</div></details>`).join('')}</div>
      ${raw.length ? `<details class="d-sec"><summary>Datos tal como los publica cada portal</summary>${raw.map(r => `<p><b>${esc(r.label)}:</b> ${esc(r.text)}</p>`).join('')}</details>` : ''}
    </div>`;
}

function lightbox(i) {
  const photos = detailHTML.photos || [];
  if (!photos.length) return;
  let k = i;
  const el = document.createElement('div');
  el.className = 'lightbox';
  const many = photos.length > 1;
  const draw = () => {
    el.innerHTML = `<img src="${esc(safeImg(photos[k]))}" alt="Foto ${k + 1} de ${photos.length}" referrerpolicy="no-referrer">
      ${many ? `<button class="lb-prev" aria-label="Foto anterior">‹</button><button class="lb-next" aria-label="Foto siguiente">›</button><span class="lb-n">${k + 1} de ${photos.length}</span>` : ''}
      <button class="lb-close">Cerrar</button>`;
  };
  draw();
  el.addEventListener('click', e => {
    if (e.target.matches('.lb-prev')) { k = (k - 1 + photos.length) % photos.length; draw(); }
    else if (e.target.matches('.lb-next')) { k = (k + 1) % photos.length; draw(); }
    else if (!e.target.matches('img')) el.remove();
  });
  document.body.appendChild(el);
}

// ----------------------------------------------------------------------------
// Búsqueda por texto
// ----------------------------------------------------------------------------
async function runSearch(q) {
  if (!q.trim()) { S.searchIds = null; return; }
  try {
    S.searchIds = new Set(await J().buscar(q, fold));
  } catch (e) { S.searchIds = null; toast(`No se pudo buscar: ${e.message}`); }
}

// ----------------------------------------------------------------------------
// Estado de actualización
// ----------------------------------------------------------------------------
function whenText(iso) {
  if (!iso) return 'nunca';
  const d = new Date(iso);
  const hm = d.toLocaleTimeString('es-AR', { hour: '2-digit', minute: '2-digit' });
  const days = daysSince(iso.slice(0, 10));
  if (days <= 0) return `hoy ${hm}`;
  if (days === 1) return `ayer ${hm}`;
  return `${d.toLocaleDateString('es-AR')} ${hm}`;
}

function updateStatus() {
  const lo = S.meta.last_ok;
  const closing = S.running && Object.values(S.progress?.portals || {}).length
    && Object.values(S.progress.portals).every(x => ['listo', 'error', 'detenido'].includes(x.fase));
  $('#statusText').textContent = closing ? 'Terminando la búsqueda…' : S.running ? 'Buscando novedades…' : `${fmt(S.items.length)} departamentos · actualizado ${whenText(lo?.finished || lo?.started)}`;
  const b = $('#updateBtn');
  b.textContent = S.running ? (S.runHidden ? 'Ver progreso' : 'Ocultar progreso') : 'Buscar novedades';
  b.classList.toggle('running', S.running);
}

const FASE = { esperando: 'En espera', listados: 'Leyendo avisos', fichas: 'Bajando fichas', pausa: 'En pausa', verificacion: 'Pide verificación', listo: 'Listo', error: 'No se pudo', detenido: 'Detenido' };
const minsTxt = s => (s == null ? '' : s < 60 ? 'menos de un minuto' : `~${Math.round(s / 60)} min`);

function renderRun(p) {
  _renderRun(p);
  const box = $('#run');
  document.documentElement.style.setProperty('--run-h', box.hidden ? '0px' : box.offsetHeight + 'px');
  if (S.map) setTimeout(() => S.map.invalidateSize(), 50);
}

function _renderRun(p) {
  const box = $('#run');
  if (!p) { box.hidden = true; return; }
  const running = S.running;
  const seen = store('runSeen');
  if (!running && (p.state !== 'terminado' || String(p.run) === seen)) { box.hidden = true; return; }
  if (running && S.runHidden) { box.hidden = true; return; }
  box.hidden = false;
  const portals = Object.entries(p.portals || {});
  if (!running) {
    const ok = p.status === 'ok';
    const parts = [];
    if (p.nuevos) parts.push(`<b>${fmt(p.nuevos)}</b> ${p.nuevos === 1 ? 'departamento nuevo' : 'departamentos nuevos'}`);
    if (p.bajas_precio) parts.push(`<b>${fmt(p.bajas_precio)}</b> ${p.bajas_precio === 1 ? 'bajó' : 'bajaron'} de precio`);
    // Después de "Borrar todo" (o la primera vez) no hay con qué comparar: se bajó todo y nada es nuevo
    let sum = p.desde_cero
      ? `Se bajaron todos los avisos${p.sumados ? `: <b>${fmt(p.sumados)}</b> departamentos` : ''}. Desde la próxima búsqueda, los que aparezcan se marcan como nuevos.`
      : (parts.length ? parts.join(' y ') + '.' : 'No hay departamentos nuevos desde la búsqueda anterior.');
    if (!p.desde_cero && p.sumados) sum += ` Además se sumaron <b>${fmt(p.sumados)}</b> de barrios que se buscaron por primera vez (no se marcan como nuevos).`;
    box.className = 'run done' + (ok ? '' : ' warn');
    box.innerHTML = `<div class="run-head">
        <div class="run-title">${ok ? 'Listo' : esc(p.mensaje || 'Terminó')}${p.minutos ? ` <span class="run-eta">en ${String(p.minutos).replace('.', ',')} min</span>` : ''}</div>
        <div class="run-actions">${p.nuevos ? '<button class="primary small" id="runNew">Ver los nuevos</button>' : ''}<button class="ghost small" id="runClose">Cerrar</button></div>
      </div>
      <p class="run-sum">${sum}
      ${portals.filter(([, x]) => x.fase === 'error').map(([s, x]) => `<br><b>${esc(S.meta.sources[s] || s)}:</b> ${esc(x.mensaje)}`).join('')}
      ${p.error ? `<br>${esc(p.error)}` : ''}</p>`;
    return;
  }
  const etas = portals.map(([, x]) => x.eta).filter(e => e != null);
  const anyListing = portals.some(([, x]) => x.fase === 'listados' || x.fase === 'esperando');
  const maxEta = etas.length && !anyListing ? Math.max(...etas) : null;
  const fin = maxEta != null ? new Date(Date.now() + maxEta * 1000).toLocaleTimeString('es-AR', { hour: '2-digit', minute: '2-digit' }) : null;
  const help = portals.find(([, x]) => x.fase === 'verificacion');
  // Todos los portales listos: queda ordenar y ubicar en el mapa (se muestra qué está haciendo, no un "falta 0")
  const closing = portals.length && portals.every(([, x]) => ['listo', 'error', 'detenido'].includes(x.fase));
  box.className = 'run' + (help ? ' help' : '');
  box.innerHTML = `<div class="run-head">
      <div class="run-title">${closing ? `Terminando <span class="run-eta">${esc(p.mensaje || 'ordenando los avisos…')}</span>`
        : `Buscando novedades <span class="run-eta">${fin ? `termina aprox. a las ${fin}` : 'calculando cuánto falta…'}</span>`}</div>
      <div class="run-actions"><button class="ghost small" id="runStop">Detener</button><button class="ghost small" id="runHide">Ocultar</button></div>
    </div>
    ${help ? `<div class="run-help"><b>${esc(S.meta.sources[help[0]])} pide una verificación anti-robots.</b> Si alguien está en la PC de casa, puede tildar la casilla en la ventana de Chrome que apareció; si no, ese portal queda para la próxima búsqueda.</div>` : ''}
    <div class="run-rows">${portals.length ? portals.map(([s, x]) => {
      const pct = x.fase === 'listo' ? 100 : x.total ? Math.min(100, (x.hechas / x.total) * 100) : 0;
      const extra = x.fase === 'fichas' && x.eta != null && x.hechas < x.total ? ` · faltan ${minsTxt(x.eta)}` : '';
      return `<div class="run-row f-${esc(x.fase)}">
        <span class="run-name">${esc(S.meta.sources[s] || s)}</span>
        <span class="run-fase">${esc(FASE[x.fase] || x.fase)}</span>
        <div class="run-bar"><i style="width:${pct.toFixed(1)}%"></i></div>
        <span class="run-msg">${esc(x.mensaje || '')}${extra}</span>
      </div>`;
    }).join('') : `<div class="run-row solo"><span class="run-msg">${esc(p.mensaje || 'Abriendo el navegador…')}</span></div>`}</div>
    <p class="run-note">Busca la PC de casa: podés seguir usando la página o cerrarla. La lista se actualiza cuando termina.</p>`;
}

async function pollStatus() {
  let st;
  clearTimeout(pollStatus.t);
  try { st = await J().estado(); } catch (e) { pollStatus.t = setTimeout(pollStatus, 30000); return; }
  const wasRunning = S.running;
  S.running = st.running;
  if (!S.running) S.runHidden = false;
  S.progress = st.progress;
  renderRun(st.progress);
  try {
    if (st.version && st.version !== S.version && (!st.running || !S.items.length || Date.now() - (pollStatus.lastReload || 0) > 90000)) {
      pollStatus.lastReload = Date.now();
      S.meta = await J().meta();
      await loadData(true);
      if (wasRunning && !st.running) toast('Búsqueda terminada: la lista está actualizada');
    }
    updateStatus();
  } catch (e) { /* GitHub no respondió: se reintenta en el próximo turno */ }
  // Mientras busca, cada 10 segundos; si no, cada minuto (y al volver a la pestaña): así, cuando
  // cualquier persona busca novedades, la lista se actualiza sola en todas las páginas abiertas
  pollStatus.t = setTimeout(pollStatus, st.running ? 10000 : 60000);
}

async function startUpdate(full = false, borrar = 'nada') {
  try {
    const r = await J().buscarNovedades({ completa: full, borrar });
    S.running = true;
    S.runHidden = false;
    if (!r.ok) toast('Ya hay una búsqueda en curso.');
    // (sin el avance de la búsqueda anterior, que diría "Terminando la búsqueda…")
    S.progress = { state: 'corriendo', mensaje: 'Pidiéndole la búsqueda a la PC de casa…', portals: {} };
    renderRun(S.progress);
    updateStatus();
    clearTimeout(pollStatus.t);
    pollStatus.t = setTimeout(pollStatus, 8000);
    return true;
  } catch (e) { toast(`No se pudo iniciar la búsqueda: ${e.message}`, 6000); return false; }
}

// ----------------------------------------------------------------------------
// Vista
// ----------------------------------------------------------------------------
function applyView() {
  const v = S.state.view;
  $('#layout').dataset.view = v;
  $$('.seg button').forEach(b => b.classList.toggle('on', b.dataset.view === v));
  syncSort();
  $('#inBounds').checked = !!S.state.inBounds;
  if (S.map) setTimeout(() => S.map.invalidateSize(), 50);
}

// ----------------------------------------------------------------------------
// Paneles con ancho ajustable (se arrastran los bordes; doble clic vuelve al original)
// ----------------------------------------------------------------------------
function initGutters() {
  const layout = $('#layout');
  const KEYS = ['fw', 'mw'];  // ancho de filtros y de mapa
  const get = k => parseInt(layout.style.getPropertyValue('--' + k), 10) || null;
  const setVar = (k, px) => layout.style.setProperty('--' + k, px + 'px');
  const clamp = (k, v) => {
    const W = layout.clientWidth;
    if (k === 'fw') return Math.round(Math.min(Math.max(v, 220), Math.max(220, Math.min(520, W - 420))));
    return Math.round(Math.min(Math.max(v, 280), Math.max(280, W - $('.filters').offsetWidth - 14 - 340)));
  };
  const save = () => store('anchos', JSON.stringify(Object.fromEntries(KEYS.filter(get).map(k => [k, get(k)]))));
  let raf = 0;
  const refit = () => { cancelAnimationFrame(raf); raf = requestAnimationFrame(() => S.map && S.map.invalidateSize({ pan: false })); };
  try { const saved = JSON.parse(store('anchos') || '{}'); for (const k of KEYS) if (saved[k]) setVar(k, saved[k]); } catch (e) { /* valor viejo */ }

  for (const g of $$('.gutter')) {
    const k = g.dataset.gutter === 'filters' ? 'fw' : 'mw';
    const moveTo = x => {
      const r = layout.getBoundingClientRect();
      setVar(k, clamp(k, k === 'fw' ? x - r.left : r.right - x));
      refit();
    };
    g.addEventListener('pointerdown', e => {
      e.preventDefault();
      g.setPointerCapture(e.pointerId);
      g.classList.add('dragging');
      document.body.classList.add('resizing');
      const move = ev => moveTo(ev.clientX);
      const up = () => {
        g.removeEventListener('pointermove', move);
        g.removeEventListener('pointerup', up);
        g.removeEventListener('pointercancel', up);
        g.classList.remove('dragging');
        document.body.classList.remove('resizing');
        save();
        refit();
      };
      g.addEventListener('pointermove', move);
      g.addEventListener('pointerup', up);
      g.addEventListener('pointercancel', up);
    });
    g.addEventListener('dblclick', () => { layout.style.removeProperty('--' + k); save(); refit(); });
    g.addEventListener('keydown', e => {
      if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
      e.preventDefault();
      const cur = k === 'fw' ? $('.filters').offsetWidth : $('.mapwrap').offsetWidth;
      const step = (e.key === 'ArrowRight' ? 20 : -20) * (k === 'fw' ? 1 : -1);  // el mapa crece hacia la izquierda
      setVar(k, clamp(k, cur + step));
      save();
      refit();
    });
  }
  window.addEventListener('resize', debounce(() => { for (const k of KEYS) if (get(k)) setVar(k, clamp(k, get(k))); refit(); }, 200));
}

// ----------------------------------------------------------------------------
// Eventos
// ----------------------------------------------------------------------------
function wireUI() {
  // Fotos que el portal ya borró: en vez del ícono de imagen rota, "Foto no disponible" (los eventos de error y
  // carga de las imágenes no suben: se escuchan en la captura)
  document.addEventListener('error', e => { if (e.target instanceof HTMLImageElement) e.target.classList.add('broken'); }, true);
  document.addEventListener('load', e => { if (e.target instanceof HTMLImageElement) e.target.classList.remove('broken'); }, true);
  const changed = () => { saveState(); refresh(); };

  $('#filterBody').addEventListener('click', e => {
    if (e.target.closest('#nearGo')) { searchNear(); return; }
    const nb = e.target.closest('[data-near]');
    if (nb) { applyNear(S._nearRes[+nb.dataset.near], $('#nearQ').value.trim()); return; }
    if (e.target.closest('#nearClear')) { clearNear(); return; }
    const pr = e.target.closest('[data-near-r]');
    if (pr) { setNearRadius(Number(pr.dataset.nearR)); return; }
    const b = e.target.closest('[data-tri]');
    if (!b) return;
    const k = b.dataset.tri;
    const cur = S.state.tri[k] || 0;
    const next = cur === 0 ? 2 : cur === 2 ? 1 : cur === 1 ? -1 : 0;  // obligatoria → deseable → excluida → nada
    if (next) S.state.tri[k] = next; else delete S.state.tri[k];
    b.className = b.className.replace(/\bs-?\d\b/, 's' + next);
    b.setAttribute('aria-pressed', next !== 0);
    changed();
  });
  $('#filterBody').addEventListener('contextmenu', e => {
    const b = e.target.closest('[data-tri]');
    if (!b) return;
    e.preventDefault();
    delete S.state.tri[b.dataset.tri];
    b.className = b.className.replace(/\bs-?\d\b/, 's0');
    changed();
  });
  // Mientras se escribe. Si antes de los 350 ms se salió del casillero (y los filtros se redibujaron, por ejemplo al
  // dar vuelta mínimo y máximo), ese casillero ya no está y su valor viejo no se aplica.
  $('#filterBody').addEventListener('input', debounce(e => {
    const el = e.target;
    if (el.dataset.num && el.isConnected) { readNum(el); changed(); }
  }, 350));
  $('#filterBody').addEventListener('change', e => {
    const r = readFilterInput(e.target, $('#filterBody'));
    if (r === 'redraw') renderFilters();
    if (r) changed();
  });
  $('#filterBody').addEventListener('keydown', e => {
    if (e.target.id === 'nearQ' && e.key === 'Enter') { e.preventDefault(); searchNear(); }
    if (e.target.id === 'nearVal' && e.key === 'Enter') { e.preventDefault(); const r = nearRadius(); if (r) setNearRadius(r); }
  });
  $('#filterBody').addEventListener('toggle', e => {
    const d = e.target.closest('details[data-g]');
    if (d) { S.state.open[d.dataset.g] = d.open; saveState(); }
  }, true);

  $('#hideFilters').addEventListener('click', () => setFiltersHidden(true));
  $$('[data-showfilters]').forEach(b => b.addEventListener('click', () => { setFiltersHidden(false); $('#filters').scrollTop = 0; }));
  $('#resetFilters').addEventListener('click', () => {
    const keep = { view: S.state.view, sort: S.state.sort, sort2: S.state.sort2, open: S.state.open, compare: S.state.compare, mapLayers: S.state.mapLayers,
      presets: S.state.presets, wiz: S.state.wiz };  // "Limpiar todo" no borra los filtros guardados
    const pmax = S.state.price.max;
    S.state = Object.assign(defaultState(), keep);
    S.state.price.max = pmax;
    S.searchIds = null;
    $('#q').value = '';
    renderFilters();
    changed();
    toast(pmax ? `Filtros limpiados (se mantuvo el precio hasta USD ${fmt(pmax)})` : 'Filtros limpiados');
  });

  $('#activeFilters').addEventListener('click', e => {
    const ex = e.target.closest('[data-export]');
    if (ex) { (ex.dataset.export === 'xlsx' ? exportExcel : exportPdf)(); return; }
    const c = e.target.closest('[data-clear]'), g = e.target.closest('[data-agroup]'), all = e.target.closest('[data-aclear]');
    if (g) {  // abrir o cerrar el menú de un grupo
      const k = g.dataset.agroup;
      renderActive.open = renderActive.open === k ? null : k;
      renderActive();
      $(`#activeFilters [data-agroup="${CSS.escape(k)}"]`)?.focus();
      return;
    }
    const gone = c ? [renderActive.parts[+c.dataset.clear]]
      : all ? renderActive.parts.filter(p => all.dataset.aclear === '*' || p.group === all.dataset.aclear) : [];
    if (!gone.length) return;
    const inMenu = c?.closest('.ag-menu'), pos = inMenu ? [...inMenu.querySelectorAll('[data-clear]')].indexOf(c) : -1;
    for (const p of gone) p.clear();
    renderFilters();
    changed();
    if (inMenu) {  // que el foco siga en el menú (o vuelva al grupo)
      const rest = $$('#agMenu [data-clear]');
      (rest[Math.min(pos, rest.length - 1)] || $(`#activeFilters [data-agroup="${CSS.escape(gone[0].group)}"]`))?.focus();
    }
    if (all && gone.length > 1) toast(`Se quitaron ${gone.length} filtros`, 3000);
  });

  $('#q').addEventListener('input', debounce(async e => {
    S.state.q = e.target.value.trim();
    await runSearch(S.state.q);
    changed();
  }, 350));

  $('#sort').addEventListener('change', e => { S.state.sort = e.target.value; syncSort(); changed(); });
  $('#sort2').addEventListener('change', e => { S.state.sort2 = e.target.value; syncSort(); changed(); });
  $$('.seg button').forEach(b => b.addEventListener('click', () => { S.state.view = b.dataset.view; applyView(); saveState(); if (S.state.inBounds) refresh(); }));
  $('#inBounds').addEventListener('change', e => { S.state.inBounds = e.target.checked; changed(); });

  $('#list').addEventListener('click', e => {
    const cardEl = e.target.closest('.card');
    if (!cardEl) return;
    const x = S.byId.get(cardEl.dataset.id);
    if (e.target.closest('[data-stop]')) return;
    const nav = e.target.closest('[data-ph]');
    if (nav) {
      e.stopPropagation();
      const ph = cardEl.querySelector('.ph');
      const n = x.ph.length;
      const i = (Number(ph.dataset.i) + Number(nav.dataset.ph) + n) % n;
      ph.dataset.i = i;
      ph.querySelector('img').src = safeImg(x.ph[i]);
      ph.querySelectorAll('.dots i').forEach((d, k) => d.classList.toggle('on', k === i));
      return;
    }
    if (e.target.closest('[data-why]')) { toast(e.target.closest('[data-why]').title, 9000); return; }  // (en el celular no hay mouse)
    if (e.target.closest('[data-cmp]')) { toggleCompare(x.id); return; }
    if (e.target.closest('[data-unseen]')) { setSeen(x, false); toast('Marcado como no visto'); return; }
    const mb = e.target.closest('[data-mark]');
    if (mb) {
      const key = mb.dataset.mark;
      const mk = markFor(x);
      setMark(x, key, !mk[key]).then(() => {
        if (key === 'discard' && !mk.discard && S.state.hideDiscarded) { toast('Descartado. Lo encontrás en “Mis marcas y otras opciones → Mostrar: los descartados”.'); refresh(); }
      }).catch(() => toast('No se pudo guardar la marca'));
      return;
    }
    openDetail(x.id);
  });
  $('#list').addEventListener('mouseover', e => {
    const c = e.target.closest('.card');
    if (!c || (e.relatedTarget && c.contains(e.relatedTarget))) return;
    S.hoverId = c.dataset.id;
    updateHot();
  });
  $('#list').addEventListener('mouseout', e => {
    const c = e.target.closest('.card');
    if (!c || (e.relatedTarget && c.contains(e.relatedTarget))) return;
    if (S.hoverId === c.dataset.id) { S.hoverId = null; updateHot(); }
  });

  const results = $('.results');
  results.addEventListener('scroll', () => {
    if (S.shown < S.filtered.length && results.scrollTop + results.clientHeight > results.scrollHeight - 900) renderList(false);
  });
  window.addEventListener('scroll', () => {
    if (S.shown < S.filtered.length && window.innerHeight + window.scrollY > document.body.scrollHeight - 900) renderList(false);
  });

  document.addEventListener('click', e => { if (e.target.closest('#drawerClose')) closeDetail(); });
  document.addEventListener('click', e => {  // el menú de un grupo de filtros se cierra al tocar afuera
    if (renderActive.open && !e.target.closest('.agroup')) { renderActive.open = null; renderActive(); }
  });
  $('#drawerBg').addEventListener('click', closeDetail);
  document.addEventListener('keydown', e => {
    const lb = $('.lightbox');
    if (lb && (e.key === 'ArrowLeft' || e.key === 'ArrowRight')) { lb.querySelector(e.key === 'ArrowLeft' ? '.lb-prev' : '.lb-next')?.click(); return; }
    if (e.key !== 'Escape') return;
    if (renderActive.open) {
      const g = renderActive.open;
      renderActive.open = null;
      renderActive();
      $(`#activeFilters [data-agroup="${CSS.escape(g)}"]`)?.focus();
      return;
    }
    if (W_ACTIVE() && $('#modalBg').hidden) closeWizard(false);  // con la ayuda abierta encima, primero se cierra la ayuda
    else if (lb) lb.remove(); else if (!$('#modalBg').hidden) closeModal(); else closeDetail();
  });
  $('#drawerBody').addEventListener('click', e => {
    const img = e.target.closest('[data-lb]');
    if (img) { lightbox(Number(img.dataset.lb)); return; }
    if (e.target.closest('[data-onmap]')) { showOnMap(e.target.closest('[data-id]')?.dataset.id || S.selected); return; }
    if (e.target.closest('[data-sim]')) { showSimilar(S.selected); return; }
    if (e.target.closest('[data-jaca]')) { toggleJacarandas(e.target.closest('[data-id]')?.dataset.id || S.selected); return; }
    if (e.target.closest('[data-seentoggle]')) {
      const x = S.byId.get(S.selected);
      setSeen(x, !isSeen(x));
      $('#drawerBody').querySelector('.d-actions').outerHTML = detailActions(x);
      return;
    }
    const cb = e.target.closest('[data-cmp]');
    if (cb) {
      const x = S.byId.get(cb.closest('[data-id]').dataset.id);
      toggleCompare(x.id);
      $('#drawerBody').querySelector('.d-actions').outerHTML = detailActions(x);
      return;
    }
    const mb = e.target.closest('[data-mark]');
    if (mb) {
      const x = S.byId.get(mb.closest('[data-id]').dataset.id);
      const key = mb.dataset.mark;
      const mk = markFor(x);
      setMark(x, key, !mk[key]).then(() => { $('#drawerBody').querySelector('.d-actions').outerHTML = detailActions(x); })
        .catch(() => toast('No se pudo guardar la marca'));
    }
  });
  $('#drawerBody').addEventListener('input', debounce(e => {
    if (e.target.id !== 'noteBox') return;
    const x = S.byId.get(e.target.dataset.id);
    setMark(x, 'note', e.target.value).then(() => toast('Nota guardada', 1400)).catch(() => toast('No se pudo guardar la nota'));
  }, 900));

  $('#updateBtn').addEventListener('click', () => {
    if (S.running) { S.runHidden = !S.runHidden; renderRun(S.progress); updateStatus(); return; }
    startUpdate();
  });
  $('#run').addEventListener('click', async e => {
    if (e.target.closest('#runStop')) {
      if (!confirm('¿Detener la búsqueda? Lo que ya se bajó queda guardado y la próxima vez sigue desde ahí.')) return;
      try {
        await J().detener();
        toast('Deteniendo… guarda lo que bajó y para (tarda un minuto).', 5000);
      } catch (e) { toast(`No se pudo detener: ${e.message}`); }
    } else if (e.target.closest('#runHide')) {
      S.runHidden = true; renderRun(S.progress); updateStatus();
    } else if (e.target.closest('#runClose') || e.target.closest('#runNew')) {
      store('runSeen', String(S.progress?.run));
      if (e.target.closest('#runNew')) {
        Object.assign(S.state, { onlyNew: true, sort: 'new' });
        renderFilters(); applyView(); saveState(); refresh();
        toast('Mostrando solo los que aparecieron en la última búsqueda');
      }
      renderRun(S.progress);
    }
  });
  document.addEventListener('click', e => { if (e.target.closest('#emptyStart')) startUpdate(); });
}

function detailActions(x) {
  const mk = markFor(x);
  const cmp = S.state.compare.includes(x.id);
  return `<div class="d-actions" data-id="${esc(x.id)}">
    <button class="act fav${mk.fav ? ' on' : ''}" data-mark="fav">${mk.fav ? '♥ En favoritos' : '♡ Guardar en favoritos'}</button>
    <button class="act con${mk.contacted ? ' on' : ''}" data-mark="contacted">${mk.contacted ? '✓ Contacté' : 'Ya contacté'}</button>
    <button class="act vis${mk.visited ? ' on' : ''}" data-mark="visited">${mk.visited ? '✓ Lo visité' : 'Ya lo visité'}</button>
    <button class="act cmp${cmp ? ' on' : ''}" data-cmp>${cmp ? '✓ Comparando' : 'Comparar'}</button>
    ${hasSpot(x) ? '<button class="act" data-onmap>Ver en el mapa</button>' : ''}
    <button class="act dis${mk.discard ? ' on' : ''}" data-mark="discard">${mk.discard ? 'Descartado' : 'Descartar'}</button>
    <button class="act" data-seentoggle title="“Ya lo viste” se marca solo al abrir un departamento">${isSeen(x) ? 'Marcar como no visto' : 'Marcar como visto'}</button>
  </div>`;
}

// ----------------------------------------------------------------------------
// Cerca de una dirección
// ----------------------------------------------------------------------------
// El buscador está en el panel y en el paso "¿Dónde?" del asistente: con el asistente abierto, se usa el suyo
const nearEl = sel => (W_ACTIVE() && WZ.el.querySelector(sel)) || $(sel);

// Algo cambió en "cerca de": se redibuja el panel (y el asistente, si está abierto), el mapa y la lista
function nearChanged() {
  renderFilters();
  if (W_ACTIVE()) renderWizard(true);
  renderNear();
  saveState();
  refresh();
  if (W_ACTIVE()) wizCount();
}

function clearNear() {
  S.state.near = null;
  nearChanged();
}

function nearRadius() {
  const v = parseFloat(String(nearEl('#nearVal')?.value || '').replace(',', '.'));
  if (!v || v <= 0) return null;
  const m = nearEl('#nearUnit')?.value === 'km' ? v * 1000 : v;
  return Math.max(50, Math.min(30000, Math.round(m)));
}

function setNearRadius(r) {
  S.state.nearR = r;
  if (S.state.near) S.state.near.r = r;
  nearChanged();
}

async function searchNear() {
  const q = nearEl('#nearQ').value.trim();
  const box = nearEl('#nearResults');
  if (!q) { box.textContent = 'Escribí una dirección, una esquina o un lugar.'; return; }
  box.textContent = 'Buscando…';
  let res = [];
  try { res = await J().geocode(q); } catch (e) { /* sin conexión */ }
  if (!res.length) {
    box.textContent = 'No encontré esa dirección. Probá con calle y altura (Thames 1500) o con una esquina (Thames y Honduras).';
    return;
  }
  if (res.length === 1) { applyNear(res[0], q); return; }
  S._nearRes = res;
  box.innerHTML = '<div class="sub">¿Cuál de estas?</div><div class="chips">' + res.map((r, i) => `<button class="chip" data-near="${i}">${esc(r.label)}</button>`).join('') + '</div>';
}

function applyNear(r, q) {
  const radius = nearRadius() || S.state.nearR || 800;
  S.state.nearR = radius;
  S.state.near = { label: r.label, lat: r.lat, lng: r.lng, r: radius, q };
  nearChanged();
  toast(`Mostrando lo que está a menos de ${fmtDist(radius)} de ${r.label}`);
}

// ----------------------------------------------------------------------------
// Atajos sobre la lista
// ----------------------------------------------------------------------------
const QUICK = [
  { id: 'new', label: 'Nuevos', title: 'Aparecieron en los últimos 3 días y todavía no los abriste', on: st => st.onlyNew, set: (st, v) => { st.onlyNew = v; } },
  { id: 'drop', label: 'Bajaron de precio', on: st => st.onlyDrop, set: (st, v) => { st.onlyDrop = v; } },
  { id: 'deal', label: 'Más baratos que parecidos', title: `Piden al menos ${-DEAL} % menos por m² que departamentos parecidos del mismo barrio`, on: st => st.onlyDeal, set: (st, v) => { st.onlyDeal = v; } },
  { id: 'credito', label: 'Apto crédito', on: st => st.tri['f:apto_credito'] === 2, set: (st, v) => { if (v) st.tri['f:apto_credito'] = 2; else delete st.tri['f:apto_credito']; } },
  { id: 'balcon', label: 'Con balcón', on: st => st.tri['f:balcon'] === 2, set: (st, v) => { if (v) st.tri['f:balcon'] = 2; else delete st.tri['f:balcon']; } },
];

function renderQuick() {
  if (S.favN == null) S.favN = [...S.items, ...(S.goneFavs || [])].reduce((n, x) => n + (markFor(x).fav ? 1 : 0), 0);  // se recalcula al cambiar las marcas
  const favs = S.favN;
  const fb = $('#favBtn');
  fb.querySelector('.n').textContent = favs ? fmt(favs) : '';
  fb.classList.toggle('on', !!S.favView);
  fb.setAttribute('aria-pressed', String(!!S.favView));
  fb.title = S.favView ? 'Volver a la búsqueda con tus filtros' : 'Ver solo tus favoritos, sin filtros';
  $('#quick').innerHTML = QUICK.map(q => {
    const on = q.on(S.state);
    return `<button class="qchip${on ? ' on' : ''}" data-quick="${q.id}" aria-pressed="${on}"${q.title ? ` title="${esc(q.title)}"` : ''}>${on ? '✓ ' : ''}${esc(q.label)}</button>`;
  }).join('');
}

// ----------------------------------------------------------------------------
// Vistos (abiertos alguna vez en Jacarandá)
// ----------------------------------------------------------------------------
// Se guardan todos los avisos del departamento, no solo el identificador del grupo: ese cambia cuando el mismo
// departamento aparece en otro portal, y la marca se perdía.
const isSeen = x => S.seen.has(x.id) || x.u.some(u => S.seen.has(u));
const seenCount = () => S.items.reduce((n, x) => n + (isSeen(x) ? 1 : 0), 0);
function saveSeen() { store('vistos:' + S.profile, JSON.stringify([...S.seen].slice(-20000))); }

function setSeen(x, on) {
  if (on === isSeen(x)) return;
  for (const u of new Set([x.id, ...x.u])) { if (on) S.seen.add(u); else S.seen.delete(u); }
  saveSeen();
  rerenderCard(x.id);
  redrawPoints();
}

function markSeen(x) {  // al abrir el detalle (la tarjeta se actualiza un poco después, para no cambiarla bajo el mouse)
  if (isSeen(x)) return;
  for (const u of new Set([x.id, ...x.u])) S.seen.add(u);
  saveSeen();
  setTimeout(() => { rerenderCard(x.id); redrawPoints(); }, 400);
}

// ----------------------------------------------------------------------------
// Comparar
// ----------------------------------------------------------------------------
const MAX_CMP = 4;

function toggleCompare(id) {
  const c = S.state.compare;
  const i = c.indexOf(id);
  if (i >= 0) c.splice(i, 1);
  else if (c.length >= MAX_CMP) { toast(`Podés comparar hasta ${MAX_CMP} a la vez. Sacá alguno de abajo.`); return; }
  else c.push(id);
  saveState();
  rerenderCard(id);
  renderCompareBar();
}

function renderCompareBar() {
  const bar = $('#compareBar');
  S.state.compare = S.state.compare.filter(id => S.byId.has(id));
  const xs = S.state.compare.map(id => S.byId.get(id));
  bar.hidden = !xs.length;
  document.body.classList.toggle('has-compare', xs.length > 0);
  if (!xs.length) return;
  bar.innerHTML = `<div class="cmp-items">${xs.map(x => `<div class="cmp-item" title="${esc(tidy(x.t))}">
      ${x.ph?.[0] ? `<img src="${esc(safeImg(x.ph[0]))}" alt="" referrerpolicy="no-referrer">` : '<span class="cmp-noimg"></span>'}
      <span><b>${priceHTML(x)}</b><br>${esc(x.b || '')}</span>
      <button data-uncmp="${esc(x.id)}" aria-label="Sacar de la comparación">×</button></div>`).join('')}
      ${xs.length === 1 ? '<span class="cmp-hint">Agregá otro con “Comparar”</span>' : ''}</div>
    <div class="cmp-btns"><button class="link" id="cmpClear">Vaciar</button><button class="primary small" id="cmpOpen"${xs.length < 2 ? ' disabled' : ''}>Comparar (${xs.length})</button></div>`;
}

function compareHTML() {
  const xs = S.state.compare.map(id => S.byId.get(id)).filter(Boolean);
  const best = (vals, low) => {
    const nums = vals.filter(v => v != null);
    if (nums.length < 2 || nums.every(v => v === nums[0])) return null;  // si son todos iguales, no hay mejor
    return low ? Math.min(...nums) : Math.max(...nums);
  };
  const yes = v => (v === 1 || (v === 2 && S.state.useDesc) ? '<span class="yes">Sí</span>' : v === -1 ? '<span class="no">No</span>' : '<span class="dim">—</span>');
  const rows = [
    ['Precio', x => totalPrice(x), x => priceHTML(x), true],
    ['USD por m²', x => x.m2, x => (x.m2 ? 'USD ' + fmt(x.m2) : null), true],
    ['Vs. parecidos', x => x._c?.d, x => (x._c ? (x._c.d < 0 ? `${-x._c.d} % más barato` : x._c.d > 0 ? `${x._c.d} % más caro` : 'Igual') : null), true],
    ['Expensas', x => x.ex, x => (x.ex ? '$ ' + fmt(x.ex) : null), true],
    ['Barrio', null, x => placeHTML(x)],
    ['Dirección', null, x => esc(tidy(x.a))],
    ['Ambientes', x => x.am, x => x.am],
    ['Dormitorios', x => x.do, x => x.do],
    ['Baños', x => x.ba, x => (x.ba != null ? x.ba + (x.to ? ' + toilette' : '') : null)],
    ['Sup. cubierta', x => x.sc, x => (x.sc ? fmt(x.sc) + ' m²' : null)],
    ['Sup. total', x => x.st, x => (x.st ? fmt(x.st) + ' m²' : null)],
    ['Antigüedad', x => (x.an == null || enObra(x) ? null : -x.an), x => (enObra(x) ? esc(x.eo) : x.an == null ? null : x.an === 0 ? 'A estrenar' : `${x.an} año${x.an === 1 ? '' : 's'}`)],
    ['Disposición', null, x => esc(x.di)],
    ['Orientación', null, x => (x.or ? ORIENT[x.or] : null)],
    ['Cochera', null, x => (cocheras(x) ? 'Sí' : cocheras(x) === 0 ? 'No' : null)],
    ['Datos para revisar', null, x => (x._q.length ? `<span class="no" title="${esc(x._q.join('\n'))}">${x._q.length === 1 ? '1 dato' : x._q.length + ' datos'}</span>` : 'Ninguno')],
    ['Estado', null, x => (x.ev ? `<span class="no">${esc(x.ev)}</span>` : 'Disponible')],
    ['Subte o tren', x => nearRail(x)?.[1], x => { const t = nearRail(x); return t ? `${esc(lineName(station(t[0])))}, ${fmtDist(t[1])}` : hasSpot(x) && S.ent?.estaciones?.length ? 'Más de 1 km' : null; }, true],
    ['Plaza o parque', x => x.pv?.[1], x => (x.pv ? fmtDist(x.pv[1]) : hasSpot(x) && !isPartido(x.b) && S.ent?.verdes?.length ? 'Más de 1 km' : null), true],
    ['Escuela primaria', x => x.es?.p?.[1], x => (x.es?.p ? fmtDist(x.es.p[1]) : hasSpot(x) && S.ent?.escuelas?.length ? 'Más de 1 km' : null), true],
    ['Robos y hurtos', x => x.dl?.[1], x => (x.dl ? `${crimeWord(x.dl[1])} de la Ciudad` : null), true],
    ['Ruido de día', x => dayDb(x), x => (dayDb(x) ? noiseBand(dayDb(x)) : null), true],
    ['Ruido de noche', x => x.rn, x => (x.rn ? noiseBand(x.rn) : null), true],
    ['Inundación', null, x => (!hasSpot(x) ? null : isFlood(x) ? `<span class="no" title="${esc(floodText(x))}">Zona inundable</span>` : 'No')],
    ['Boliches a 300 m', x => (!hasSpot(x) ? null : x.bo ? x.bo[0] : 0), x => (!hasSpot(x) ? null : x.bo && x.bo[0] ? `${x.bo[0]} (a ${fmt(x.bo[1])} m)` : 'Ninguno'), true],
  ];
  const featRows = ['apto_credito', 'balcon', 'terraza', 'patio', 'luminoso', 'lavadero', 'lavarropas', 'aire', 'calefaccion', 'pileta', 'sum', 'gimnasio', 'mascotas', 'apto_profesional']
    .filter(k => S.meta.features.some(f => f.key === k) && xs.some(x => x.f[k] != null));
  return `<h2 class="m-title">Comparar</h2>
    <p class="m-lead">En verde, el mejor valor de cada fila.</p>
    <div class="cmp-wrap"><table class="cmp-table">
      <thead><tr><th></th>${xs.map(x => `<th>${x.ph?.[0] ? `<img src="${esc(safeImg(x.ph[0]))}" alt="" referrerpolicy="no-referrer">` : ''}<button class="link" data-open="${esc(x.id)}">Ver detalle</button></th>`).join('')}</tr></thead>
      <tbody>
      ${rows.map(([label, val, show, low]) => {
        const b = val ? best(xs.map(val), low) : null;
        return `<tr><th>${label}</th>${xs.map(x => { const v = show(x); const win = b != null && val(x) === b; return `<td class="${win ? 'win' : ''}">${v == null || v === '' ? '<span class="dim">Sin dato</span>' : v}</td>`; }).join('')}</tr>`;
      }).join('')}
      ${featRows.map(k => `<tr><th>${esc(featLabel(k))}</th>${xs.map(x => `<td>${yes(x.f[k])}</td>`).join('')}</tr>`).join('')}
      <tr><th>Publicado en</th>${xs.map(x => { const names = srcNames(x); return `<td>${x.s.map((s, i) => `<a href="${esc(listingUrl(s[1]))}" target="_blank" rel="noopener noreferrer">${esc(names[i])}</a>`).join(', ')}</td>`; }).join('')}</tr>
      <tr><th>Mi nota</th>${xs.map(x => `<td class="note-cell">${esc(markFor(x).note || '')}</td>`).join('')}</tr>
      </tbody></table></div>`;
}

// ----------------------------------------------------------------------------
// Ventanas: ayuda, ajustes, comparación
// ----------------------------------------------------------------------------
function openModal(html, cls = '') {
  $('#modal').className = 'modal ' + cls;
  $('#modalBody').innerHTML = html;
  $('#modalBg').hidden = false;
  $('#modalClose').focus();
}
function closeModal() { $('#modalBg').hidden = true; $('#modalBody').innerHTML = ''; }

// La búsqueda automática se consulta aparte (está en el flujo de GitHub Actions)
function schedHTML(sc) {
  if (!sc) return '<p class="hint">Consultando la búsqueda automática…</p>';
  if (!sc.supported) return '<p class="hint">No se pudo leer la búsqueda automática.</p>';
  return `<div class="sch-time">
      <label class="toggle"><input type="checkbox" id="schOn"${sc.enabled ? ' checked' : ''}> Buscar sola todos los días a las</label>
      <select id="schTime" aria-label="Hora de la búsqueda automática">${Array.from({ length: 24 }, (_, h) => {
        const v = `${String(h).padStart(2, '0')}:00`;
        return `<option value="${v}"${v === (sc.hora || '09:00').slice(0, 2) + ':00' ? ' selected' : ''}>${v}</option>`;
      }).join('')}</select>
    </div>
    <p class="hint">Busca la PC de casa: tiene que estar prendida (si a esa hora estaba apagada, busca apenas se prende). No hace falta tener esta página abierta. Empieza unos minutos después de esa hora.</p>`;
}

async function loadSched() {
  try { S.sched = await J().programa(); } catch (e) { S.sched = S.sched || { supported: false }; }
  const box = $('#schBox');
  if (box && !box.contains(document.activeElement)) box.innerHTML = schedHTML(S.sched);
}

function openSettings(seccion) {
  openModal(`<h2 class="m-title">Ajustes</h2><div class="settings" id="settingsBody">${settingsHTML()}</div>`);
  loadSched();
  zpPoll();
  window.Jacaranda.cuenta.mostrar($('#cuentaBox'));
  if (seccion === 'cuenta') $('#cuentaBox').scrollIntoView({ block: 'start' });
  if (seccion === 'zonaprop') $('#zpBox').scrollIntoView({ block: 'start' });
}

// "hoy", "ayer", "hace 3 días"
const daysText = iso => { const d = daysSince(iso.slice(0, 10)); return d <= 0 ? 'hoy' : d === 1 ? 'ayer' : `hace ${d} días`; };

function settingsHTML() {
  const full = S.meta.completa || {}, seen = seenCount();
  const where = `los 48 barrios de la Ciudad${S.meta.partidos?.length ? ` y en ${esc(partidosLabel())}` : ''}`;
  return `
    <section>
      <h3>Buscar novedades</h3>
      <div class="sub">Precio de los departamentos que busca</div>
      <div class="cap-range">
        <label>Desde (USD)<input type="text" inputmode="numeric" id="capMin" value="${S.meta.precio_min ? fmt(S.meta.precio_min) : ''}" placeholder="Sin mínimo" autocomplete="off"></label>
        <label>Hasta (USD)<input type="text" inputmode="numeric" id="capVal" value="${fmt(S.meta.precio_max || 115000)}" autocomplete="off"></label>
        <button class="primary small" id="capSave">Guardar</button>
      </div>
      <p class="hint">Busca en ${where}, solo en ese rango (el mínimo es opcional). Un rango más amplio trae más departamentos, pero cada búsqueda tarda más; los que entran por ampliarlo no se marcan como nuevos. Los que quedan afuera dejan de aparecer después de la próxima búsqueda completa, o enseguida con <b>Volver a bajar los datos → Borrar los que quedan fuera del rango</b>. Para ver menos en la lista sin cambiar lo que se busca, usá el filtro de precio. El rango es el mismo para todos los perfiles.</p>
      <div id="schBox">${schedHTML(S.sched)}</div>
      <p class="hint">En Zonaprop y Argenprop, la primera búsqueda de cada día es una <b>búsqueda completa</b>: lee los listados enteros, así saca los avisos que ya no están publicados y ve los cambios de precio de los viejos. Las demás de ese día son rápidas: leen solo hasta donde empiezan los avisos que ya conoce. ${full.ultima ? `La última fue ${daysText(full.ultima)}.` : 'La próxima búsqueda va a ser completa.'}</p>
      <button class="ghost small" id="fullSearch"${S.running ? ' disabled' : ''}>Hacer una búsqueda completa ahora</button>
      <details class="more-b">
        <summary>Volver a bajar los datos</summary>
        <div class="row-btns"><button class="ghost small" id="redoDetails"${S.running ? ' disabled' : ''}>Volver a bajar las fichas</button><button class="ghost small" id="dropRange"${S.running ? ' disabled' : ''}>Borrar los que quedan fuera del rango</button><button class="danger small" id="wipeAll"${S.running ? ' disabled' : ''}>Borrar todo y bajarlo de nuevo</button></div>
        <p class="hint">Los tres empiezan una búsqueda. <b>Volver a bajar las fichas</b> sirve si ves fotos o datos viejos: la lista sigue igual mientras las renueva (tarda más que de costumbre). <b>Borrar los que quedan fuera del rango</b> borra los departamentos que cuestan menos que el mínimo o más que el máximo de arriba (para borrar los de más de cierto monto, poné ese monto como máximo y guardalo). <b>Borrar todo</b> baja todo de nuevo (media hora o más) y esa vez nada se marca como nuevo. Siempre se mantienen los favoritos, los que tienen nota y los perfiles.</p>
      </details>
    </section>
    <section id="zpBox">${zpHTML()}</section>
    <section>
      <h3>Ya los viste</h3>
      <p class="hint">Los departamentos que abrís quedan marcados como “Ya lo viste” (se recuerda en este navegador): ${seen === 1 ? 'hay 1' : `hay ${fmt(seen)}`}.</p>
      <button class="ghost small" id="clearSeen"${seen ? '' : ' disabled'}>Marcar todos como no vistos</button>
    </section>
    <section id="cuentaBox"></section>
    <section>
      <h3>Apariencia</h3>
      <div class="radios">${THEMES.map(([v, l]) => `<label><input type="radio" name="tema" value="${v}"${themePref() === v ? ' checked' : ''}><span class="chip">${l}</span></label>`).join('')}</div>
      <p class="hint">También se cambia con el botón de la luna o el sol, arriba. Se recuerda en esta compu.</p>
    </section>
    <section>
      <h3>Si algo no anda</h3>
      <p class="hint">Copiá este resumen y mandáselo a quien te ayuda con Jacarandá: dice qué versión de la página y de los datos estás viendo y los últimos errores. No tiene contraseñas ni el token.</p>
      <div class="row-btns"><button class="ghost small" id="diagCopy">Copiar el diagnóstico</button></div>
    </section>
`;
}

// El resumen de "Si algo no anda": versiones, datos, marcas, búsqueda, Zonaprop y los últimos errores
function diagText() {
  const marks = Object.values(S.marks || {});
  const z = zpAccount(), r = S.zpRun;
  return JSON.stringify({
    pagina: { direccion: location.host, codigo: (checkCode.base || '').slice(0, 12) || null, navegador: navigator.userAgent, pantalla: `${innerWidth}x${innerHeight}`, tema: document.documentElement.dataset.theme || 'claro' },
    datos: { version: S.version || null, publicado: S.meta?.publicado || null, ultimaBusqueda: S.meta?.last_ok?.finished || null, departamentos: S.items?.length ?? null, buscando: !!S.running },
    perfil: { nombre: S.profile || null, favoritos: marks.filter(m => m.fav).length, notas: marks.filter(m => m.note).length, descartados: marks.filter(m => m.discard).length },
    zonaprop: z ? { estado: z.estado, leidos: z.leidos || null, favoritos: z.favoritos?.length || 0, guardada: !!z.guardada, auto: z.auto || null, intento: z.intento ? { ...z.intento } : null, aplicados: S.zp?.aplicados?.length ?? null, error: z.error || null, claveDeLaPC: !!S.meta?.zonaprop?.clave } : null,
    corrida: r ? { estado: r.estado, resultado: r.resultado, nombre: r.nombre, url: r.url || null } : null,
    errores: ERRS,
  }, null, 1);
}

async function copyDiag(btn) {
  const text = diagText();
  try {
    await navigator.clipboard.writeText(text);
    toast('Listo: el diagnóstico quedó copiado. Pegalo en un mensaje.', 5000);
  } catch (e) {
    // sin permiso para copiar: se muestra para copiarlo a mano
    const box = document.createElement('textarea');
    box.className = 'diag-text';
    box.readOnly = true;
    box.value = text;
    btn.closest('section').appendChild(box);
    box.select();
  }
}

// Ajustes → Favoritos de Zonaprop. Cada perfil conecta su cuenta: con su email y su contraseña (van cifrados para la
// PC de casa, que vuelve a entrar sola cuando vence la sesión) o entrando a mano en Chrome, en la PC.
const zpLink = uid => `https://www.zonaprop.com.ar/propiedades/-${encodeURIComponent(uid.slice(3))}.html`;
const zpWhen = iso => (iso ? esc(`${daysText(iso)} a las ${iso.slice(11, 16)}`) : '');
const zpWhy = f => (f.tipo === 'DEVELOPMENT' ? 'es un emprendimiento entero (en Zonaprop, guardá la unidad que te interesa)'
  : f.online === false ? 'ya no está publicado' : 'se suma en la próxima búsqueda');

// Cómo va lo que se le pidió a la PC: tres pasos (avisarle a la PC, lo de Zonaprop, publicar), con un reloj para
// que se vea que avanza. Los pasos salen de los de la corrida de GitHub (zonaprop.yml).
const ZP_ACT = {
  entrar: ['Avisarle a la PC de casa', 'Entrar a tu cuenta de Zonaprop', 'Pasar tus favoritos a la página'],
  guardar: ['Avisarle a la PC de casa', 'Entrar a tu cuenta de Zonaprop', 'Pasar tus favoritos a la página'],
  leer: ['Avisarle a la PC de casa', 'Leer tus favoritos', 'Pasarlos a la página'],
  salir: ['Avisarle a la PC de casa', 'Desconectar la cuenta', 'Avisarle a la página'],
  clave: ['Avisarle a la PC de casa', 'Preparar la clave', 'Avisarle a la página'],
};
// (por el nombre de la corrida, que dice qué se pidió: ver run-name en zonaprop.yml)
const zpAccion = r => (/desconectar|cerrar/i.test(r.nombre) ? 'salir' : /entrar a la cuenta/i.test(r.nombre) ? 'entrar'
  : /contraseña|guardar/i.test(r.nombre) ? 'guardar' : /clave/i.test(r.nombre) ? 'clave' : r.nombre ? 'leer' : S.zpWatchAccion || 'leer');
const clock = secs => `${Math.floor(secs / 60)}:${String(Math.floor(secs % 60)).padStart(2, '0')}`;
const since = iso => Math.max(0, (Date.now() - Date.parse(iso)) / 1000) || 0;

// Si después de tanto la PC no tomó el pedido (y no está buscando), está apagada o suspendida: tomarlo tarda 5 s
const ZP_ASLEEP = 45;
// Cuánto le falta a la búsqueda en curso (si se sabe): " (faltan ~12 min)"
function zpSearchEta() {
  const etas = Object.values(S.progress?.portals || {}).map(x => x.eta).filter(e => e != null);
  return etas.length ? ` (faltan ${minsTxt(Math.max(...etas))})` : '';
}

// En qué paso está (0, 1, 2; 3 = terminó), desde cuándo y, si falló, en cuál
function zpPhase(r) {
  const steps = r.pasos || [], find = re => steps.find(x => re.test(x.nombre));
  const zp = find(/^Zonaprop/), pub = find(/^Publicar/);
  const started = x => x && x.estado !== 'queued' && x.estado !== 'pending';
  if (r.estado === 'completed') {
    const bad = steps.find(x => x.resultado === 'failure');
    return { step: 3, ok: r.resultado === 'success', failed: !bad ? 0 : bad === zp ? 1 : bad === pub ? 2 : 0 };
  }
  if (started(pub)) return { step: 2, from: pub.inicio };
  if (started(zp)) return { step: 1, from: zp.inicio };
  return { step: 0, from: r.inicio || r.creada, waiting: r.estado !== 'in_progress' };
}

// Lo último que pasó al conectar con email y contraseña (si fue después de la última lectura buena)
function zpTried(z) {
  const t = z?.intento;
  if (!t || t.resultado === 'ok' || (z.leidos && t.fecha <= z.leidos)) return '';
  return t.resultado === 'rechazada'
    ? `Zonaprop no aceptó ese email y esa contraseña${t.error ? ` (“${esc(t.error)}”)` : ''}: revisalos y probá de nuevo.`
    : `No se pudo entrar a Zonaprop ${zpWhen(t.fecha)}${t.error ? ` (${esc(t.error)})` : ''}: probá de nuevo en un rato.`;
}

function zpRunHTML() {
  const r = S.zpRun;
  if (!r || (r.estado === 'completed' && r.id !== S.zpWatch)) return '<div id="zpRun"></div>';
  const act = zpAccion(r), labels = ZP_ACT[act], ph = zpPhase(r), t = since(ph.from);
  let detail;
  if (ph.step === 3) {
    detail = ph.ok ? { salir: 'Listo: se desconectó la cuenta y se borró lo guardado en la PC.', clave: 'Listo: la PC preparó su clave. Ya podés conectar tu cuenta.' }[act]
      || 'Listo: tus favoritos ya están en la página.'
      : r.resultado === 'cancelled' ? 'Se canceló.'
        : ph.failed === 1 && act === 'entrar' ? 'No se entró a la cuenta: se cerró la ventana o pasaron los 10 minutos. Probá de nuevo.'
          : ph.failed === 1 && act === 'guardar' ? (zpTried(zpAccount()) || 'No se pudo entrar con ese email y esa contraseña: revisalos y probá de nuevo.')
            : ph.failed === 2 ? 'Se leyeron, pero no se pudieron publicar: aparecen después de la próxima búsqueda.'
              : `No se pudo${r.url ? ` (<a href="${esc(r.url)}" target="_blank" rel="noopener">ver el detalle en GitHub</a>)` : ''}. Probá de nuevo.`;
  } else if (ph.step === 0) {
    detail = !ph.waiting ? `La PC se está preparando… <span class="zp-clock">${clock(t)}</span>`
      : S.running ? `La PC está buscando novedades: sigue cuando termine${zpSearchEta()}. Podés cerrar esta ventana.`
        : t > ZP_ASLEEP ? `La PC de casa no responde: debe estar apagada o suspendida. Se hace sola cuando se prenda; podés cerrar esta ventana. <span class="zp-clock">${clock(t)}</span>`
          : `Esperando a la PC de casa… <span class="zp-clock">${clock(t)}</span>`;
  } else if (ph.step === 1) {
    detail = act === 'entrar'
      ? `<b>Se abrió Chrome en la PC de casa:</b> entrá a tu cuenta de Zonaprop en esa ventana. Cuando entrás, se cierra sola. <span class="zp-clock">Quedan ${clock(Math.max(0, 600 - t))}</span>`
      : `${{ salir: 'Desconectando la cuenta', clave: 'Preparando la clave', guardar: 'Entrando a tu cuenta de Zonaprop' }[act] || 'Leyendo tus favoritos'}… <span class="zp-clock">${clock(t)}</span>`;
  } else {
    detail = `Publicando para la página… <span class="zp-clock">${clock(t)}</span>`;
  }
  const failedAt = ph.step === 3 && !ph.ok ? ph.failed : -1, upTo = failedAt >= 0 ? failedAt : ph.step;
  const items = labels.map((label, i) => {
    const cls = i === failedAt ? 'bad' : i < upTo ? 'done' : i === ph.step ? 'now' : '';
    return `<li class="${cls}">${esc(label)}</li>`;
  }).join('');
  const pct = failedAt >= 0 ? (failedAt + 1) * 100 / 3 : ph.step === 3 ? 100
    : (ph.step + Math.min(0.9, t / (ph.step === 1 && act === 'entrar' ? 600 : ph.step === 2 ? 15 : 60))) * 100 / 3;
  return `<div id="zpRun" class="zp-run${failedAt >= 0 ? ' bad' : ph.step === 3 ? ' ok' : ''}" role="status" aria-live="polite">
      <ol class="zp-steps">${items}</ol>
      <div class="run-bar${ph.step < 3 ? ' busy' : ''}"><i style="width:${pct.toFixed(1)}%"></i></div>
      <p>${detail}</p></div>`;
}

// El formulario para conectar con el email y la contraseña (o, sin la clave de la PC, cómo prepararla)
function zpFormHTML(busy, submit = 'Conectar') {
  const pc = `<p class="hint">¿Entrás a Zonaprop con Google o Facebook? <button class="link" data-zp="entrar"${busy ? ' disabled' : ''}>Conectá desde la PC de casa</button>: se abre Chrome en esa PC y entrás ahí. De esa forma, cuando la sesión vence hay que volver a entrar.</p>`;
  if (!S.meta?.zonaprop?.clave) {
    return `<p class="hint">Para conectar con tu email y tu contraseña, la PC de casa tiene que preparar una clave para recibirlos cifrados (se hace sola en la próxima búsqueda).</p>
      <div class="row-btns"><button class="primary small" data-zp="clave"${busy ? ' disabled' : ''}>Prepararla ahora</button></div>${pc}`;
  }
  return `<form class="zp-form" id="zpForm" autocomplete="off" novalidate>
      <div class="zp-fields">
        <label>Email de Zonaprop<input type="email" id="zpEmail" autocomplete="off" spellcheck="false" autocapitalize="off" maxlength="200"></label>
        <label>Contraseña de Zonaprop<input type="password" id="zpPass" autocomplete="new-password" maxlength="200"></label>
      </div>
      <p class="hint">Se cifran en este navegador con una clave que solo tiene la PC de casa, y la PC los guarda en el Administrador de credenciales de Windows: ni GitHub ni Jacarandá pueden leerlos. Así, cuando la sesión de Zonaprop vence, la PC vuelve a entrar sola.</p>
      <div class="row-btns"><button class="primary small" type="submit"${busy ? ' disabled' : ''}>${submit}</button></div>
    </form>${pc}`;
}

function zpHTML() {
  const z = zpAccount(), st = !z || z.estado === 'desconectada' ? 'off' : z.estado;
  const busy = S.zpRun && S.zpRun.estado !== 'completed';
  const btn = (accion, label, cls = 'ghost') => `<button class="${cls} small" data-zp="${accion}"${busy ? ' disabled' : ''}>${label}</button>`;
  const head = '<h3>Favoritos de Zonaprop</h3>';
  const tried = zpTried(z) ? `<p class="hint zp-warn">${zpTried(z)}</p>` : '';
  if (st === 'off') {
    return `${head}<p class="hint">Pasá a Jacarandá los departamentos que guardás en Zonaprop: se marcan con ♥ en tus favoritos y, si sacás uno allá, se saca acá. Cada perfil conecta su propia cuenta; después se leen solos cada hora, al empezar cada búsqueda y al abrir Jacarandá.</p>
      ${tried}${zpFormHTML(busy)}${zpRunHTML()}`;
  }
  const favs = z.favoritos || [], missing = favs.filter(f => !S.byUid?.get(f.uid));
  const last = z.leidos ? ` La última lectura fue ${zpWhen(z.leidos)}: ${favs.length === 1 ? '1 favorito' : `${fmt(favs.length)} favoritos`}.` : '';
  const price = f => (f.precio ? `${f.moneda === 'USD' ? 'USD' : '$'} ${fmt(f.precio)}` : '');
  const list = missing.length && st === 'ok' ? `<details class="more-b"><summary>${missing.length === 1 ? '1 no está' : `${missing.length} no están`} en la lista de Jacarandá</summary>
      <ul class="zp-list">${missing.map(f => `<li><a href="${zpLink(f.uid)}" target="_blank" rel="noopener">${esc(f.titulo || f.direccion || f.uid)}</a>
        <span>${[[price(f), esc(f.zona || '')].filter(Boolean).join(' · '), zpWhy(f)].filter(Boolean).join(': ')}</span></li>`).join('')}</ul></details>` : '';
  const who = z.email ? ` como <b>${esc(z.email)}</b>` : '';
  const auto = z.auto || {};
  let state, form;
  if (st === 'ok') {
    state = `<p class="hint">Conectado${who}: tus favoritos de allá pasan a los tuyos cada hora, al empezar cada búsqueda y al abrir Jacarandá.${z.guardada ? ' Si la sesión vence, la PC vuelve a entrar sola.' : ''}${last}</p>`;
    form = `<details class="more-b"${tried ? ' open' : ''}><summary>${z.guardada ? 'Cambiar el email o la contraseña' : 'Guardar el email y la contraseña, para que la PC vuelva a entrar sola'}</summary>${tried}${zpFormHTML(busy, 'Guardar')}</details>`;
  } else if (st === 'sin-sesion') {
    const why = z.guardada && auto.resultado === 'rechazada'
      ? `La sesión de Zonaprop venció y Zonaprop no aceptó tu contraseña guardada${auto.error ? ` (“${esc(auto.error)}”)` : ''}: ¿la cambiaste? Escribila de nuevo`
      : z.guardada && auto.resultado === 'error'
        ? `La sesión de Zonaprop venció y la PC no pudo volver a entrar ${zpWhen(auto.fecha)}${auto.error ? ` (${esc(auto.error)})` : ''}; probá con <b>Leer ahora</b> o esperá a la próxima lectura. Si no, conectá de nuevo`
        : `${z.leidos ? 'La sesión de Zonaprop en la PC de casa venció' : 'Todavía no se entró a tu cuenta de Zonaprop en la PC de casa'}: tus favoritos no se están pasando (no se cambió nada). Para conectar, escribí tu email y tu contraseña`;
    state = `<p class="hint zp-warn">${why}.</p>${tried}`;
    form = zpFormHTML(busy);
  } else {
    state = `<p class="hint zp-warn">No se pudieron leer tus favoritos ${zpWhen(z.fecha)} (no se cambió nada); se reintenta en la próxima lectura (cada hora).${last}</p>`;
    form = z.guardada ? '' : `<details class="more-b"><summary>Guardar el email y la contraseña</summary>${tried}${zpFormHTML(busy, 'Guardar')}</details>`;
  }
  const read = st === 'sin-sesion' ? '' : btn('leer', 'Leer ahora');
  return `${head}${state}${list}${form}<div class="row-btns">${read}${btn('salir', 'Desconectar')}</div>${zpRunHTML()}`;
}

function renderZp() {
  const box = $('#zpBox');
  if (!box) return;
  // (lo que se estaba escribiendo y los desplegables abiertos siguen igual)
  const open = [...box.querySelectorAll('details')].map(d => d.open);
  const email = $('#zpEmail')?.value, focus = document.activeElement?.id;
  box.innerHTML = zpHTML();
  box.querySelectorAll('details').forEach((d, i) => { if (open[i]) d.open = true; });
  if (email && $('#zpEmail')) $('#zpEmail').value = email;
  if (focus && box.querySelector(`#${focus}`)) $(`#${focus}`).focus();
}

// Se fija cómo va lo que se le pidió a la PC: cada 4 segundos mientras no termina (y el reloj, cada segundo)
async function zpPoll() {
  clearTimeout(zpPoll.t);
  let r;
  try { r = await J().corridaZonaprop({ pasos: true, perfil: S.profile }); } catch (e) { zpPoll.t = setTimeout(zpPoll, 15000); return; }
  const asked = S.zpAsked || 0;  // cuándo se pidió desde acá (la corrida tarda unos segundos en aparecer)
  const ours = r && (r.id === S.zpWatch || (asked && Date.parse(r.creada) >= asked - 10000));
  if (asked && !ours && Date.now() - asked < 120000) { zpPoll.t = setTimeout(zpPoll, 3000); return; }
  S.zpAsked = 0;
  if (r && (ours || r.estado !== 'completed')) S.zpWatch = r.id;  // también una lanzada desde otra pestaña
  const busy = x => !!x && x.estado !== 'completed';
  const changed = busy(S.zpRun) !== busy(r);
  S.zpRun = r;
  if (changed) { renderZp(); zpFavRefresh(); } else zpTick();  // (al cambiar, se habilitan o no los botones)
  clearInterval(zpPoll.tick);
  if (busy(r)) {
    zpPoll.tick = setInterval(zpTick, 1000);
    zpPoll.t = setTimeout(zpPoll, 4000);
  } else if (r && r.id === S.zpWatch && !zpPoll.done?.has(r.id)) {
    (zpPoll.done ||= new Set()).add(r.id);
    pollStatus();  // publicó para la página: se leen los datos nuevos (y se pasan los favoritos)
  }
}

function zpTick() {
  const el = $('#zpRun');
  if (el) el.outerHTML = zpRunHTML();
  zpFavRefresh();
}

// En la vista de favoritos: de cuándo son los de Zonaprop y, si se están leyendo, cómo va (con «Leer ahora»)
function zpFavLine() {
  const z = zpAccount();
  if (!z || z.estado === 'desconectada') return '';
  const r = S.zpRun;
  if (r && r.estado !== 'completed') {
    const ph = zpPhase(r);
    const txt = !ph.waiting || ph.step > 0 ? 'leyendo tus favoritos…'
      : S.running ? `se leen cuando la PC termine de buscar${zpSearchEta()}`
        : since(ph.from) > ZP_ASLEEP ? 'se leen cuando se prenda la PC de casa' : 'esperando a la PC de casa…';
    return `<span class="zp-line busy">Zonaprop: ${txt}</span>`;
  }
  if (z.estado === 'sin-sesion') return `<span class="zp-line warn">Zonaprop: la sesión venció y no se están pasando. <button class="link" data-zpset>Volver a conectar</button></span>`;
  const when = z.leidos ? `leídos ${zpWhen(z.leidos)}` : 'todavía no se leyeron';
  return `<span class="zp-line">Zonaprop: ${when}. <button class="link" data-zpread>Leer ahora</button></span>`;
}

function zpFavRefresh() {
  const el = $('.zp-line');
  if (el) el.outerHTML = zpFavLine() || '<span class="zp-line" hidden></span>';
}

// Al abrir Jacarandá: si tus favoritos de Zonaprop se leyeron hace más de media hora, se vuelven a leer solos (la
// PC de casa tarda unos 30 segundos); así lo que guardaste o sacaste allá aparece enseguida. No mientras busca
// (la búsqueda los lee al empezar) ni si ya se pidió hace poco (desde otra pestaña o la búsqueda automática).
const ZP_STALE_MIN = 30;
async function zpOnOpen() {
  const z = zpAccount();
  if (!z || z.estado === 'desconectada' || (z.estado === 'sin-sesion' && !z.guardada) || z.auto?.resultado === 'rechazada') return;
  if (S.running || S.searchAsked || Date.now() - Date.parse(z.fecha || 0) < ZP_STALE_MIN * 60000) return;
  let r;
  try { r = await J().corridaZonaprop({ perfil: S.profile }); } catch (e) { return; }
  if (r && r.estado !== 'completed') { S.zpWatch = r.id; zpPoll(); return; }  // ya hay uno pedido: se muestra cómo va
  if (r && Date.now() - Date.parse(r.creada) < 10 * 60000) return;
  try { zpWatch(await J().zonaprop('leer', S.profile), 'leer'); } catch (e) { /* sin conexión: queda para la próxima búsqueda */ }
}

// Se le pidió algo a la PC: se muestra cómo va
function zpWatch(id, accion) {
  S.zpWatch = id;
  S.zpAsked = Date.now();
  S.zpWatchAccion = accion;
  S.zpRun = { id, estado: 'queued', nombre: '', creada: new Date().toISOString() };
  renderZp();
  zpFavRefresh();
  clearInterval(zpPoll.tick);
  zpPoll.tick = setInterval(zpTick, 1000);
  clearTimeout(zpPoll.t);
  zpPoll.t = setTimeout(zpPoll, 3000);
}

async function zpAction(accion, btn) {
  if (accion === 'salir' && !confirm('¿Desconectar tu cuenta de Zonaprop? La PC de casa cierra la sesión, borra el email y la contraseña guardados y deja de leer tus favoritos. Los que ya se pasaron a Jacarandá quedan como están.')) return;
  btn.disabled = true;
  try {
    zpWatch(await J().zonaprop(accion, accion === 'clave' ? '' : S.profile), accion);
  } catch (e) {
    toast(`No se pudo: ${e.message}`, 6000);
    btn.disabled = false;
  }
}

// Conectar con el email y la contraseña: se cifran acá y van a la PC (la contraseña no queda en la página)
async function zpConnect(form) {
  const email = $('#zpEmail').value.trim(), pass = $('#zpPass').value, btn = form.querySelector('[type=submit]');
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) { toast('Revisá el email.', 4000); $('#zpEmail').focus(); return; }
  if (!pass) { toast('Falta la contraseña.', 4000); $('#zpPass').focus(); return; }
  btn.disabled = true;
  try {
    const id = await J().conectarZonaprop(S.profile, email, pass, S.meta.zonaprop.clave);
    $('#zpPass').value = '';
    zpWatch(id, 'guardar');
  } catch (e) {
    toast(`No se pudo: ${e.message}`, 6000);
    btn.disabled = false;
  }
}

// El rango de precios de "Buscar novedades" (el mínimo es opcional)
const capRange = (min, max) => (min ? `de USD ${fmt(min)} a USD ${fmt(max)}` : `de hasta USD ${fmt(max)}`);

async function saveCap() {
  const num = id => Number($(id).value.replace(/\D/g, '')) || 0;
  const cap = num('#capVal'), floor = num('#capMin');
  if (!(cap >= 20000 && cap <= 5000000)) { toast('El máximo tiene que estar entre USD 20.000 y USD 5.000.000', 5000); return; }
  if (floor >= cap) { toast('El mínimo tiene que ser menor que el máximo', 5000); return; }
  const j = await attempt(() => J().guardarRango(floor || null, cap));
  if (!j.ok) { toast(j.error || 'No se pudo guardar', 5000); return; }
  S.meta.precio_max = cap;
  S.meta.precio_min = floor || null;
  $('#capVal').value = fmt(cap);
  $('#capMin').value = floor ? fmt(floor) : '';
  toast(`Listo: “Buscar novedades” trae departamentos ${capRange(floor, cap)}${S.running ? ' (desde la próxima búsqueda; la de ahora sigue con el rango anterior)' : ''}`, 6000);
}

// Cuántos departamentos de la lista cuestan menos del mínimo o más del máximo (sin favoritos ni notas)
function outOfRange(min, max) {
  return S.items.filter(x => x.p && (x.p < (min || 0) || x.p > max) && !markFor(x).fav && !markFor(x).note).length;
}

async function clearData(mode, btn) {
  if (mode === 'precio') {
    const min = S.meta.precio_min || 0, max = S.meta.precio_max || 115000, n = outOfRange(min, max);
    if (!confirm(`¿Borrar los departamentos que cuestan ${min ? `menos de USD ${fmt(min)} o ` : ''}más de USD ${fmt(max)}? En la lista hay unos ${fmt(n)}. `
      + 'Empieza una búsqueda que los borra antes de buscar. Los favoritos y los que tienen nota se mantienen. Si después ampliás el rango, vuelven sin marcarse como nuevos.')) return;
  } else if (mode === 'todo') {
    const ok = prompt(`Esto borra los ${fmt(S.items.length)} departamentos y empieza una búsqueda que baja todo de nuevo (media hora o más). `
      + 'Hasta que termine, la lista sigue como está, y esta vez nada se marca como nuevo. Los favoritos, las notas y los perfiles se mantienen.\n\nPara confirmar, escribí BORRAR:');
    if ((ok || '').trim().toUpperCase() !== 'BORRAR') { if (ok != null) toast('No se borró nada'); return; }
  } else if (!confirm('¿Volver a bajar todas las fichas? Empieza una búsqueda que las renueva (tarda más que de costumbre); mientras tanto, la lista sigue como está. Los favoritos, las notas y los perfiles se mantienen.')) return;
  btn.disabled = true;
  if (!(await startUpdate(mode !== 'precio', mode))) { btn.disabled = false; return; }
  closeModal();
  toast({ todo: 'Listo: empezó la búsqueda que borra todo y lo baja de nuevo.', fichas: 'Listo: empezó la búsqueda que vuelve a bajar las fichas.',
    precio: 'Listo: empezó la búsqueda que borra los que quedan fuera del rango.' }[mode], 6000);
}

async function saveSchedule() {
  const enabled = $('#schOn').checked, hora = $('#schTime').value || '09:00';
  const j = await attempt(async () => ({ sched: await J().guardarPrograma(enabled, hora) }));
  if (j.ok) S.sched = j.sched;
  toast(j.ok ? (enabled ? `Listo: busca novedades sola todos los días a las ${hora}` : 'Listo: la búsqueda automática quedó apagada') : (j.error || 'No se pudo guardar'), 4500);
}

function setFavView(on) {
  S.favView = on;
  S.simView = null;
  refresh();
  if (on && !S.favN) toast('Todavía no tenés favoritos: tocá el ♡ de un departamento para guardarlo');
}

function wireExtras() {
  $('#favBtn').addEventListener('click', () => setFavView(!S.favView));
  $('#wizardBtn').addEventListener('click', () => openWizard(false));
  $('#themeBtn').addEventListener('click', () => setTheme(isDark() ? 'light' : 'dark'));
  applyTheme();
  $('#activeFilters').addEventListener('click', e => {
    if (e.target.closest('[data-simexit]')) { S.simView = null; refresh(); return; }
    if (e.target.closest('[data-favexit]')) setFavView(false);
    else if (e.target.closest('[data-zpread]')) zpAction('leer', e.target.closest('[data-zpread]'));
    else if (e.target.closest('[data-zpset]')) openSettings('zonaprop');
  });
  // Tocar un filtro mientras se ven los favoritos vuelve a la búsqueda (si no, el cambio no se vería)
  const leaveFav = e => { if ((S.favView || S.simView) && e.target.closest('button, input, select, label')) { S.favView = false; S.simView = null; } };
  $('#filters').addEventListener('click', leaveFav, true);
  $('#filters').addEventListener('input', leaveFav, true);
  const pm = $('#presetMenu');
  pm.addEventListener('toggle', () => { if (pm.open) renderPresetMenu(true); });
  pm.addEventListener('click', e => {
    const b = e.target.closest('[data-preset]');
    if (!b || b.disabled) return;
    const row = b.closest('[data-pid]'), id = row?.dataset.pid;
    if (b.dataset.preset === 'load') { pm.open = false; loadPreset(id); }
    else if (b.dataset.preset === 'rename') startRename(row);
    else if (b.dataset.preset === 'update') {
      const p = S.state.presets.find(x => x.id === id);
      if (p && confirm(`¿Guardar en “${p.name}” los filtros de ahora? Se pierden los que tenía.`)) savePreset(p.name);
    } else if (b.dataset.preset === 'del') deletePreset(id);
  });
  pm.addEventListener('submit', e => {
    e.preventDefault();
    const name = $('#presetName').value.trim(), old = S.state.presets.find(p => p.name.toLowerCase() === name.toLowerCase());
    if (old && !confirm(`Ya hay uno que se llama “${old.name}”. ¿Guardar ahí los filtros de ahora?`)) return;
    if (savePreset(name)) pm.open = false;
  });
  $('#quick').addEventListener('click', e => {
    const b = e.target.closest('[data-quick]');
    if (!b) return;
    const q = QUICK.find(k => k.id === b.dataset.quick);
    q.set(S.state, !q.on(S.state));
    renderFilters();
    saveState();
    refresh();
  });
  $('#compareBar').addEventListener('click', e => {
    const u = e.target.closest('[data-uncmp]');
    if (u) { toggleCompare(u.dataset.uncmp); return; }
    if (e.target.closest('#cmpClear')) { const ids = [...S.state.compare]; S.state.compare = []; saveState(); ids.forEach(rerenderCard); renderCompareBar(); return; }
    if (e.target.closest('#cmpOpen')) openModal(compareHTML(), 'wide');
  });
  $('#settingsBtn').addEventListener('click', () => openSettings());
  $('#whoBtn').addEventListener('click', () => openSettings('cuenta'));
  $('#modalClose').addEventListener('click', closeModal);
  $('#modalBg').addEventListener('click', e => { if (e.target.id === 'modalBg') closeModal(); });
  $('#modalBody').addEventListener('click', async e => {
    const o = e.target.closest('[data-open]');
    if (o) { closeModal(); openDetail(o.dataset.open); return; }
    if (e.target.closest('#capSave')) { saveCap(); return; }
    if (e.target.closest('#fullSearch')) { closeModal(); startUpdate(true); return; }
    if (e.target.closest('#clearSeen')) {
      const n = seenCount();
      if (!confirm(`¿Marcar ${n === 1 ? 'el departamento que abriste' : `los ${fmt(n)} departamentos que abriste`} como no vistos?`)) return;
      S.seen.clear();
      store('vistos:' + S.profile, '[]');
      closeModal();
      resetMarkers();
      refresh();
      toast('Listo: ningún departamento figura como visto');
      return;
    }
    const zb = e.target.closest('[data-zp]');
    if (zb) { zpAction(zb.dataset.zp, zb); return; }
    if (e.target.closest('#diagCopy')) { copyDiag(e.target.closest('#diagCopy')); return; }
    const del = e.target.closest('#redoDetails, #dropRange, #wipeAll');
    if (del) clearData({ wipeAll: 'todo', dropRange: 'precio', redoDetails: 'fichas' }[del.id], del);
  });
  $('#modalBody').addEventListener('submit', e => {
    if (e.target.id !== 'zpForm') return;
    e.preventDefault();
    zpConnect(e.target);
  });
  $('#modalBody').addEventListener('change', e => {
    if (e.target.id === 'schOn' || e.target.id === 'schTime') saveSchedule();
    if (e.target.name === 'tema') setTheme(e.target.value);
    else if (e.target.id === 'capVal' || e.target.id === 'capMin') { const d = e.target.value.replace(/\D/g, ''); e.target.value = d ? fmt(Number(d)) : ''; }
  });
  $('#modalBody').addEventListener('keydown', e => { if (e.key === 'Enter' && (e.target.id === 'capVal' || e.target.id === 'capMin')) saveCap(); });
  document.addEventListener('click', e => {
    // (un botón que se redibujó al tocarlo, o que dice data-keep, deja el menú abierto: renombrar, borrar en Mis filtros)
    if (e.target.isConnected) {
      for (const m of $$('details.menu[open]')) if (!m.contains(e.target) || e.target.closest('.menu-pop button:not([data-keep])')) m.open = false;
    }
  });
}

// Arranca después de entrar con usuario y contraseña (js/principal.js)
window.Jacaranda.listo.then(boot);
