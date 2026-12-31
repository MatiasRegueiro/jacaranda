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
// El piso y el departamento que dice el aviso ("3° B", "piso 3"), si la dirección no los trae
const piso = x => (/^\d+°$/.test(x.un || '') ? `piso ${x.un.slice(0, -1)}` : x.un || '');
const direccion = x => [tidy(x.a), piso(x)].filter(Boolean).join(', ');
// El dólar y la UVA que usan las calculadoras: los que trajo la última búsqueda
function diaDeLaBusqueda() {
  Object.assign(DIA, { dolar: S.meta?.dolar || null, uva: S.meta?.uva || null, fuente: 'el de la última búsqueda' });
}

// ----------------------------------------------------------------------------
// Versión nueva de la página. Al abrir, sw.js muestra la que quedó guardada y avisa si ya hay otra. Como suele quedar abierta
// días enteros, además se fija cada tanto. Cada archivo lleva la huella de su contenido en la dirección
// (herramientas/armar.mjs): hay una nueva si la página publicada pide alguno que esta no cargó.
// ----------------------------------------------------------------------------
const codigoDe = doc => [...doc.querySelectorAll('script[src], link[rel=stylesheet]')].map(e => e.getAttribute('src') || e.getAttribute('href')).filter(u => /^\/(js|juntos)\//.test(u));
const codigoPublicado = () => fetch(location.pathname, { cache: 'no-cache' }).then(async r => (r.ok ? codigoDe(new DOMParser().parseFromString(await r.text(), 'text/html')) : [])).catch(() => []);

async function checkCode() {
  if (document.hidden || $('.update-bar') || Date.now() - (checkCode.at || 0) < 10 * 60000) return;
  checkCode.at = Date.now();
  const cargado = new Set(codigoDe(document));
  if (!(await codigoPublicado()).every(u => cargado.has(u))) ofrecerVersionNueva();
}
navigator.serviceWorker?.addEventListener('message', e => { if (e.data === 'version-nueva') ofrecerVersionNueva(); });

function ofrecerVersionNueva() {
  if ($('.update-bar')) return;
  const bar = document.createElement('div');
  bar.className = 'update-bar';
  bar.setAttribute('role', 'status');
  bar.innerHTML = 'Hay una versión nueva de Jacarandá. <button class="primary small">Recargar</button><button class="link" aria-label="Más tarde">Más tarde</button>';
  bar.querySelector('.primary').addEventListener('click', async () => {
    // (si no, se usaría la guardada: la de sw.js o la del navegador)
    await caches.open('jacaranda-pagina-1').then(c => c.delete(location.pathname)).catch(() => {});
    await fetch(location.href, { cache: 'reload' }).catch(() => {});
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
    supc: { min: null, max: null }, supt: { min: null, max: null }, antig: { min: null, max: null }, entrega: { min: null, max: null },
    tri: {}, pub: 0, onlyNew: false, onlyDrop: false, marks: 'all', hideDiscarded: true,
    unknown: false, useDesc: true, sort: 'score', sort2: '', view: 'split', q: '', inBounds: false,
    rng: { am: { min: null, max: null }, do: { min: null, max: null }, ba: { min: null, max: null }, co: { min: null, max: null } },
    noPrice: 'show', near: null, nearR: 800, zona: null, pubFrom: null, compare: [], v: 2,
    onlyDeal: false, hideOdd: false, sold: 'show', avoidFlood: false, maxNoise: null, noBoliche: false, maxCrime: null, cercaR: 500,
    open: {}, presets: [], wiz: 0, mapa: mapaNuevo(),
  };
}
// Cómo se ve el mapa: calles o satélite, las capas prendidas (las del grande y las de la ficha) y cuál de cada variante
const mapaNuevo = () => ({ base: 'Calles', capas: [], ruido: 'ruido_diurno', limites: 'barrios', ficha: { capas: ['transporte', 'compras'], ruido: 'ruido_diurno' } });

const ORIENT = { N: 'Norte', NE: 'Noreste', E: 'Este', SE: 'Sudeste', S: 'Sur', SO: 'Sudoeste', O: 'Oeste', NO: 'Noroeste' };
// La antigüedad: los terminados, por años, y los que están en obra (a estos les toca la fecha de entrega)
const ANT_ANIOS = ['A estrenar', '1 a 5 años', '6 a 10 años', '11 a 20 años', '21 a 50 años', 'Más de 50 años'];
const ANT_OBRA = ['En pozo', 'En construcción', 'A estrenar, pero parece pozo'], CLAVES_OBRA = ANT_OBRA.map(v => `an:${v}`);
const ANT_TITLE = {
  'En pozo': 'El aviso dice que está en pozo: se vende antes de que empiece la obra, o cuando recién empieza (preventa)',
  'En construcción': 'El aviso dice que el edificio ya se está construyendo',
  'A estrenar, pero parece pozo': 'El aviso dice “a estrenar”, pero la descripción habla de pozo, preventa, construcción o una fecha de entrega futura',
};
const enObra = x => x.eo === 'En pozo' || x.eo === 'En construcción';
const pozoDudoso = x => !!x.ob && !enObra(x) && x.an === 0;  // x.ob: lo que dice la descripción
// Para cuándo se entrega: x.po es "Marzo 2027" o, si no dice el mes, "2027" (cuenta como diciembre). En un número, para
// comparar y para los filtros: 202703. null si está terminado o no lo dice
function entregaDe(x) {
  if (!x.po || !(enObra(x) || pozoDudoso(x))) return null;
  const [mes, anio] = x.po.includes(' ') ? x.po.toLowerCase().split(' ') : ['diciembre', x.po];
  return Number(anio) * 100 + MESES.indexOf(mes) + 1;
}
const mesAnio = n => `${String(n % 100).padStart(2, '0')}/${Math.floor(n / 100)}`;  // 202703: "03/2027"
const entregaTxt = x => (x.po.includes(' ') ? mesAnio(entregaDe(x)) : x.po);
const mesDeHoy = () => { const [a, m] = todayISO().split('-'); return Number(a) * 100 + Number(m); };
const entregaVencida = x => enObra(x) && entregaDe(x) != null && entregaDe(x) < mesDeHoy();
const antBucket = x => (enObra(x) ? x.eo : x.an == null ? null : x.an === 0 ? (x.ob ? ANT_OBRA[2] : ANT_ANIOS[0])
  : ANT_ANIOS[x.an <= 5 ? 1 : x.an <= 10 ? 2 : x.an <= 20 ? 3 : x.an <= 50 ? 4 : 5]);

// La fecha de entrega es de los que están en obra: con una elegida, alguna de esas opciones está marcada (si no hay
// ninguna, se marcan todas las que no estén excluidas); sin ninguna marcada, no hay fecha
const hayEntrega = st => st.entrega.min != null || st.entrega.max != null;
function marcarObra(st) {
  if (!hayEntrega(st) || CLAVES_OBRA.some(k => st.tri[k] === 2)) return;
  const van = CLAVES_OBRA.filter(k => st.tri[k] !== -1);
  for (const k of van.length ? van : CLAVES_OBRA) st.tri[k] = 2;
}
function soltarEntrega(st) {  // devuelve true si había una fecha y ya no va
  if (!hayEntrega(st) || CLAVES_OBRA.some(k => st.tri[k] === 2)) return false;
  st.entrega = { min: null, max: null };
  return true;
}
// Los filtros guardados cuando «En pozo o en construcción» era una sola opción
function separarPozo(tri) {
  const { 'an:En pozo o en construcción': juntos, ...otros } = tri || {};
  return juntos ? { ...otros, 'an:En pozo': juntos, 'an:En construcción': juntos } : otros;
}

const DIMS = {
  cm: { label: 'Comuna', group: 'barrios', values: Array.from({ length: 15 }, (_, i) => String(i + 1)), get: x => (x.cm ? String(x.cm) : null), fmt: v => 'Comuna ' + v },
  b: { label: 'Barrio', group: 'barrios', get: x => x.b },
  zo: { label: 'Zona', group: 'barrios', get: x => x.zo },
  su: { label: 'Tipo de departamento', group: 'caract', values: ['Estándar', 'Monoambiente', 'Semipiso', 'Piso', 'Dúplex', 'Tríplex', 'Loft', 'Penthouse', 'PH', 'Apartaestudio'], get: x => x.su },
  an: { label: 'Antigüedad', group: 'antig', values: [...ANT_ANIOS, ...ANT_OBRA], get: antBucket },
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
  am: { label: 'Ambientes', opts: [1, 2, 3, 4, 5, 6], nombre: { 1: '1 (monoambiente)' }, get: x => x.am },
  do: { label: 'Dormitorios', opts: [0, 1, 2, 3, 4, 5], nombre: { 0: '0 (monoambiente)' }, get: x => x.do },
  ba: { label: 'Baños', opts: [1, 2, 3, 4], get: x => x.ba },
  co: { label: 'Cocheras', opts: [0, 1, 2, 3], nombre: { 0: '0 (sin cochera)' }, get: cocheras },
};
const distM = (a, b, c, d) => { const r = Math.PI / 180, x = (d - b) * r * Math.cos((a + c) / 2 * r), y = (c - a) * r; return Math.hypot(x, y) * 6371000; };
const fmtDist = m => (m >= 1000 ? `${String(+(m / 1000).toFixed(1)).replace('.', ',')} km` : `${Math.round(m)} m`);

// ----------------------------------------------------------------------------
// Carga de datos
// ----------------------------------------------------------------------------
let listingsAhead = null;  // la lista pedida de antemano, mientras se prepara el resto

// Sin internet, o si GitHub no contesta: se prueba de nuevo con un toque o, si vuelve internet, sola
function sinLista(titulo, detalle) {
  const probar = () => { if (!S.items.length) location.reload(); };
  $('#countLabel').textContent = '';
  $('#list').innerHTML = `<div class="empty"><h2>${titulo}</h2><p>${esc(detalle)}</p><button class="primary">Probar de nuevo</button></div>`;
  $('#list button').addEventListener('click', probar);
  addEventListener('online', probar, { once: true });
}

async function boot() {
  // La lista, el perfil y los datos generales ya se pidieron mientras llegaba este código (js/principal.js)
  const { sesion: yo, adelantado } = window.Jacaranda, profileAhead = adelantado.perfil;
  listingsAhead = adelantado.lista.catch(() => null);
  try {
    S.meta = await adelantado.meta;
    diaDeLaBusqueda();
  } catch (e) {
    sinLista('No se pudieron leer los datos', e.message);
    return;
  }
  // Cada persona tiene su perfil: sus filtros, favoritos y notas
  if (!(await loadProfile(yo.perfil, yo.nombre, profileAhead))) return;
  enCelular.addEventListener('change', renderFilters);  // (en la compu, recuadros; en el celular, se pliegan)
  initGutter();
  initQueEs();
  wireUI();
  wireExtras();
  initPestanias();
  addEventListener('jacaranda:tema', restyleMap);
  // Al volver a la pestaña se fija si hay novedades (y si hay una versión nueva de la página)
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') { pollStatus(); checkCode(); busquedaDelDia(); } });
  setTimeout(checkCode, 5000);
  setInterval(checkCode, 15 * 60000);
  try {
    await loadData();
    // cuánto tardó en este aparato, desde que se tocó el link (va en Ajustes → Si algo no anda)
    if (document.visibilityState === 'visible') requestAnimationFrame(() => guardar('apertura', { fecha: new Date().toISOString(), segundos: Number((performance.now() / 1000).toFixed(1)), conexion: navigator.connection?.effectiveType || null }));
  } catch (e) {
    sinLista('No se pudo cargar la lista', 'Se reintenta sola en unos segundos.');
  }
  updateStatus();
  pollStatus();
  busquedaDelDia();
  // Lo que pide la dirección: una ficha, Favoritos o los filtros de un link (rutas.js). ?recorrido (desde Ayuda) lo
  // muestra; si no, la primera vez, el asistente o el recorrido.
  const recorrido = new URLSearchParams(location.search).has('recorrido');
  await rutaInicial();
  if (S.avisoLink) toast(S.avisoLink, 7000);
  avisosDeLaCuenta();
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
    sinLista('No se pudo leer tu perfil', e.message);
    return false;
  }
  S.profile = perfil.nombre;
  const st = filtrosDeLaDireccion(normalizeState(perfil.estado));  // un link con filtros manda (rutas.js)
  S.state = st;
  if (S.filtrosDelLink) saveState(); else recordarEstado();
  try { S.seen = new Set(JSON.parse(store('vistos:' + S.profile) || '[]')); } catch (e) { S.seen = new Set(); }
  S.marks = perfil.marcas;
  S.zp = perfil.zonaprop;  // qué favoritos de Zonaprop ya se pasaron a este perfil
  $('#q').value = st.q || '';
  if (st.q) await runSearch(st.q);
  return true;
}

function normalizeState(saved) {
  const base = defaultState(), st = { ...base, ...saved };
  st.price = Object.assign({ min: null, max: null }, saved?.price || {});
  st.supc = Object.assign({ min: null, max: null }, saved?.supc || {});
  st.supt = Object.assign({ min: null, max: null }, saved?.supt || {});
  st.antig = Object.assign({ min: null, max: null }, saved?.antig || {});
  st.entrega = Object.assign({ min: null, max: null }, saved?.entrega || {});
  st.tri = separarPozo(saved?.tri);
  marcarObra(st);
  st.open = saved?.open || {};
  st.rng = Object.assign(base.rng, saved?.rng || {});
  st.compare = Array.isArray(saved?.compare) ? saved.compare : [];
  if (!['show', 'hide', 'only'].includes(st.sold)) st.sold = 'show';
  st.mapa = { ...mapaNuevo(), ...st.mapa };
  for (const k of Object.keys(st)) if (!(k in base)) delete st[k];  // (algo que ya no se usa)
  st.presets = (Array.isArray(st.presets) ? st.presets : []).filter(p => p && p.f && typeof p.name === 'string').map(p => {
    const f = { ...p.f, tri: separarPozo(p.f.tri), entrega: p.f.entrega || {} };
    marcarObra(f);
    return { ...p, f };
  });
  return st;
}

// Los dos selectores del orden: en el segundo no se ofrece el mismo que en el primero
function syncSort() {
  const s1 = $('#sort'), s2 = $('#sort2');
  s1.value = S.state.sort;
  if (S.state.sort2 === S.state.sort) S.state.sort2 = '';
  for (const o of s2.options) o.hidden = !!o.value && o.value === S.state.sort;
  s2.value = S.state.sort2 || '';
  const dice = s => s.selectedOptions[0].textContent.replace('superficie ', '');
  $('#ordenTxt').textContent = [dice(s1), S.state.sort2 && dice(s2).toLowerCase()].filter(Boolean).join(', ');
}
