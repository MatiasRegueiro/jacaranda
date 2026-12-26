'use strict';

// Mis filtros (guardados con nombre), la ventana de filtros y el filtrado con puntaje.

// ----------------------------------------------------------------------------
// Mis filtros: juegos de filtros guardados con nombre, para volver a ellos con un clic. Cada perfil tiene los suyos.
// ----------------------------------------------------------------------------
const PRESET_SKIP = ['view', 'open', 'compare', 'mapa', 'presets', 'v', 'q', 'inBounds', 'wiz'];
const PRESET_MAX = 20;
const presetOf = st => Object.fromEntries(Object.entries(st).filter(([k]) => !PRESET_SKIP.includes(k))
  .map(([k, v]) => [k, JSON.parse(JSON.stringify(v ?? null))]));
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
  dibujarZona();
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

async function deletePreset(id) {
  const p = S.state.presets.find(x => x.id === id);
  if (!p || !(await preguntar(`¿Borrar “${p.name}”? Los filtros de ahora no cambian.`, { si: 'Borrarlo', peligro: true }))) return;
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
    <form class="pm-save">
      <label for="presetName">${cur ? 'Guardar una copia como' : 'Guardar los filtros de ahora como'}</label>
      <div><input type="text" id="presetName" maxlength="80" value="${esc(suggestPresetName())}" autocomplete="off"><button class="primary small" type="submit" data-keep>Guardar</button></div>
    </form>
    <p class="hint">Cada perfil guarda los suyos. “Limpiar filtros” no los borra.</p>`;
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

// La lista llega compacta (ver lista.py): sin datos vacíos, las características por número y
// sin "u" ni "fs" cuando se deducen. Se completa una sola vez al cargar. Todos quedan con los mismos campos, en el mismo
// orden (los que faltan, en undefined): así el navegador recorre los 30.000 en la mitad de tiempo.
const CAMPOS = ['id', 'u', 's', 't', 'p', 'pc', 'ex', 'b', 'zo', 'cm', 'a', 'un', 'la', 'lo', 'am', 'do', 'ba', 'to', 'co', 'sc', 'st', 'an', 'di', 'or', 'su',
  'eo', 'po', 'ob', 'f', 'ph', 'pu', 'ft', 'nw', 'm2', 'aq', 'mo', 'ars', 'ev', 'alq', 'ot', 'dr', 'pp', 'ca', 'gn', 'tp', 'es', 'pv', 'ja', 'dl', 'rh', 'sa',
  'rd', 'rn', 'ar', 'bo', 'fs', '_sk', '_ant', '_q', '_c', '_d'];
const SIN_DATOS = Object.fromEntries(CAMPOS.map(k => [k, undefined]));
function expandItems(items) {
  const keys = S.meta.features.map(f => f.key);
  return items.map(dado => {
    const x = Object.assign({ ...SIN_DATOS }, dado);
    x.u ||= [x.id];
    x.fs = x.ft.slice(0, 10);
    const ph = x.ph || [];  // fotos: si el primero termina en "/", es la parte común de las demás
    x.ph = ph.length > 1 && ph[0].endsWith('/') ? ph.slice(1).map(p => ph[0] + p) : ph;
    const f = x.f;
    x.f = {};
    if (f) for (const i in f) x.f[keys[i] ?? i] = f[i];
    return x;
  });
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
  S.favN = null;
  S.envData = null;  // las capas del entorno pueden haberse actualizado
  analyze();
  computeCounts();
  renderFilters();
  applyView();
  refresh(keepScroll);
}

function computeCounts() {
  const c = { f: {} }, desc = S.state.useDesc;
  const dims = Object.entries(DIMS).map(([k, d]) => [(c[k] = {}), d]);
  const inc = (o, v) => { if (v != null) o[v] = (o[v] || 0) + 1; };
  for (const x of S.items) {
    for (const [cuenta, d] of dims) {
      const v = d.get(x);
      if (Array.isArray(v)) for (const vv of v) inc(cuenta, vv); else inc(cuenta, v);
    }
    for (const k in x.f) { const v = x.f[k]; if (v === 1 || (v === 2 && desc)) inc(c.f, k); }
  }
  S.counts = c;
  computeCounts.con = comoSeCuenta();
}
// De qué opciones dependen los números (si se cargan otros filtros, pueden cambiar)
const comoSeCuenta = () => `${S.state.useDesc} ${S.state.cercaR}`;

// ----------------------------------------------------------------------------
// Las opciones de los filtros
// ----------------------------------------------------------------------------
function chip(key, label, count, title, dibujo = '') {
  const s = S.state.tri[key] || 0;
  return `<button class="chip s${s}${count === 0 ? ' zero' : ''}" data-tri="${esc(key)}" aria-pressed="${s !== 0}"${title ? ` title="${esc(title)}"` : ''}>${dibujo}${esc(label)}${count != null ? ` <span class="n">${fmt(count)}</span>` : ''}</button>`;
}

function dimChips(dim, values) {
  const d = DIMS[dim];
  return `<div class="chips">${(values || d.values).map(v => chip(`${dim}:${v}`, d.fmt ? d.fmt(v) : v, S.counts[dim]?.[v] || 0, dim === 'an' ? ANT_TITLE[v] : undefined)).join('')}</div>`;
}

// En el celular, cada sección se pliega (las esenciales arrancan abiertas) y plegada muestra lo elegido. En la compu, la
// ventana tiene lugar para todas: cada una es un recuadro, con lo que hace falta para sacar lo que tiene puesto.
const OPEN_BY_DEFAULT = { precio: true, barrios: true, tamano: true };
const GROUP_HINT = {
  precio: 'Precio, expensas y USD por m²', barrios: 'Barrios, comunas o cerca de un lugar', tamano: 'Ambientes, dormitorios, baños y m²',
  antig: 'A estrenar, años, en pozo o fecha de entrega', caract: 'Balcón, cochera, apto crédito, horno…', entorno: 'Transporte, plazas, escuelas, ruido, delitos…',
  pub: 'Fecha de publicación y portales', avanzado: 'Visitados, descartados, reservados…',
};
const isOpen = id => S.state.open[id] ?? !!OPEN_BY_DEFAULT[id];

function group(id, title, body) {
  if (!enCelular.matches) {
    return `<section class="fgroup" data-g="${id}" aria-labelledby="fg-${id}">
      <header><h3 id="fg-${id}">${esc(title)}</h3><span class="badge" data-badge="${id}" hidden></span><button type="button" class="link" data-quitar="${id}" aria-label="Quitar lo elegido en ${esc(title)}" hidden>Quitar</button></header>
      <div class="fbody">${body}</div></section>`;
  }
  return `<details class="fgroup" data-g="${id}"${isOpen(id) ? ' open' : ''}>
    <summary><span class="fg-t">${esc(title)}<small data-sum="${id}">${esc(GROUP_HINT[id] || '')}</small></span><span class="badge" data-badge="${id}" hidden></span></summary>
    <div class="fbody">${body}</div></details>`;
}

const sub = (title, body, hint) => `<div><div class="sub">${esc(title)}</div>${hint ? `<p class="hint">${hint}</p>` : ''}${body}</div>`;

function numInput(path, ph) {
  const v = path.split('.').reduce((o, k) => (o ? o[k] : null), S.state);
  return enteroHTML(`data-num="${path}"`, v, ph);
}
// Si el mínimo quedó más grande que el máximo, se dan vuelta (devuelve true si cambió algo)
function fixRange(r) {
  if (!r || r.min == null || r.max == null || r.min === '' || r.max === '' || Number(r.min) <= Number(r.max)) return false;
  [r.min, r.max] = [r.max, r.min];
  return true;
}
const rangeOf = path => { const [a, b] = path.split('.'); return b && (a === 'rng' ? null : S.state[a]); };

function readNum(el) {
  const v = enteroDe(el), path = el.dataset.num.split('.');
  if (path.length === 1) S.state[path[0]] = v; else S.state[path[0]][path[1]] = v;
}

const rangeInputs = key => `<div class="range">${numInput(key + '.min', 'Desde')}<span>a</span>${numInput(key + '.max', 'Hasta')}</div>`;
const numRow = (key, label) => `<div class="rng"><span class="rng-l">${label}</span>${numInput(key + '.min', 'Mín.')}<span class="rng-a">a</span>${numInput(key + '.max', 'Máx.')}</div>`;

// Ambientes, dormitorios, baños y cocheras: un botón por cantidad; el último es "o más". Se elige una o varias seguidas
// (tocar el 2 y el 4 es de 2 a 4). [desde, hasta] son los lugares de los botones elegidos, o null
function tramoDe(key) {
  const { opts } = RANGES[key], r = S.state.rng[key], fin = opts.length - 1;
  if (r.min == null && r.max == null) return null;
  const lugar = (v, si) => (v == null ? si : Math.min(fin, Math.max(0, opts.indexOf(v) < 0 ? (v > opts[fin] ? fin : 0) : opts.indexOf(v))));
  return [lugar(r.min, 0), lugar(r.max, fin)];
}
const elegido = (tramo, i) => !!tramo && i >= tramo[0] && i <= tramo[1];

function rangeRow(key) {
  const { label, opts, nombre } = RANGES[key], tramo = tramoDe(key);
  return `<div class="rng cant" role="group" aria-label="${label}"><span class="rng-l">${label}</span><span class="cants">${opts.map((v, i) => {
    const mas = i === opts.length - 1, que = mas ? `${v} o más` : nombre?.[v] || String(v);
    return `<button type="button" data-cant="${key}.${i}" aria-pressed="${elegido(tramo, i)}" aria-label="${que}"${nombre?.[v] || mas ? ` title="${que}"` : ''}>${v}${mas ? '+' : ''}</button>`;
  }).join('')}</span></div>`;
}

// Se tocó una cantidad: afuera de lo elegido, llega hasta ahí; en una punta, la saca; en el medio, queda esa sola
function tocarCantidad(boton) {
  const [key, n] = boton.dataset.cant.split('.'), i = Number(n), { opts } = RANGES[key], fin = opts.length - 1;
  let t = tramoDe(key);
  if (!t) t = [i, i];
  else if (i < t[0] || i > t[1]) t = [Math.min(i, t[0]), Math.max(i, t[1])];
  else if (t[0] === t[1]) t = null;
  else if (i === t[0]) t = [i + 1, t[1]];
  else if (i === t[1]) t = [t[0], i - 1];
  else t = [i, i];
  if (t && t[0] === 0 && t[1] === fin) t = null;  // todas es lo mismo que ninguna
  S.state.rng[key] = { min: t && (t[0] || t[0] === t[1]) ? opts[t[0]] : null, max: t && t[1] < fin ? opts[t[1]] : null };
  for (const b of boton.parentElement.children) b.setAttribute('aria-pressed', elegido(t, Number(b.dataset.cant.split('.')[1])));
}

const radios = (name, opts, current) => `<div class="radios">${opts.map(([v, l]) =>
  `<label><input type="radio" name="${name}" value="${v}"${current === v ? ' checked' : ''}><span class="chip">${l}</span></label>`).join('')}</div>`;

// La entrega de los que están en obra: desde y hasta qué mes. Los años, del primero que falta al último que dice algún aviso
function entregaHTML() {
  const hoy = Math.floor(mesDeHoy() / 100), dichos = S.items.map(entregaDe).filter(Boolean).map(n => Math.floor(n / 100));
  const punta = (cual, nombre) => {
    const v = S.state.entrega[cual], anio = v && Math.floor(v / 100), ultimo = Math.max(hoy + 4, anio || 0, ...new Set(dichos.filter(a => a < hoy + 10)));
    const anios = Array.from({ length: ultimo - Math.min(hoy, anio || hoy) + 1 }, (_, i) => Math.min(hoy, anio || hoy) + i);
    const opcion = (valor, texto, sel) => `<option value="${valor}"${sel ? ' selected' : ''}>${texto}</option>`;
    return `<span>${nombre}</span>
      <select data-entrega="${cual}.mes" aria-label="Entrega ${nombre.toLowerCase()}: mes">${opcion('', 'Mes', !v)}${MESES.map((m, i) => opcion(i + 1, `${String(i + 1).padStart(2, '0')} ${m}`, v && v % 100 === i + 1)).join('')}</select>
      <select data-entrega="${cual}.anio" aria-label="Entrega ${nombre.toLowerCase()}: año">${opcion('', 'Año', !v)}${anios.map(a => opcion(a, a, a === anio)).join('')}</select>`;
  };
  return `<div class="entregas">${punta('min', 'Desde')}${punta('max', 'Hasta')}</div>`;
}

// Se eligió un mes o un año de la entrega. Con uno solo se completa el otro: el próximo de ese mes, o el año entero
function leerEntrega(el, root) {
  const [cual, parte] = el.dataset.entrega.split('.'), [mes, anio] = ['mes', 'anio'].map(p => root.querySelector(`[data-entrega="${cual}.${p}"]`));
  if (parte === 'anio' && !anio.value) mes.value = '';
  else if (anio.value && !mes.value) mes.value = cual === 'min' ? 1 : 12;
  else if (mes.value && !anio.value) { const hoy = mesDeHoy(); anio.value = Math.floor(hoy / 100) + (Number(mes.value) < hoy % 100 ? 1 : 0); }
  S.state.entrega[cual] = anio.value ? Number(anio.value) * 100 + Number(mes.value) : null;
}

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

// Los barrios principales de la búsqueda, tengan o no avisos todavía. Solo los oficiales (los de la Ciudad
// tienen comuna): "Barrio Norte" es una zona y va en "Zona según el aviso". Los partidos del Gran Buenos Aires
// (Vicente López, San Isidro) van aparte.
const isPartido = b => (S.meta.partidos || []).includes(b);
const isOfficial = b => !!S.meta.comunas?.[b] || isPartido(b);
const myBarrios = () => (S.meta.barrios || []).filter(isOfficial);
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
const featChips = list => chipRow(list.map(f => chip('f:' + f.key, f.label, S.counts.f?.[f.key] || 0, '', icono(f.key))));

// Las secciones, en orden. El asistente pregunta por las mismas, en el mismo orden.
const FILTER_GROUPS = [['precio', 'Precio y gastos'], ['barrios', 'Ubicación'], ['tamano', 'Tamaño'], ['antig', 'Antigüedad'],
  ['caract', 'Características'], ['entorno', 'Entorno'], ['pub', 'Publicación y portales'], ['avanzado', 'Mis marcas y otras opciones']];
// En la compu: a la izquierda los números, a la derecha lo que se elige de una lista, y abajo el resto
const COLUMNAS = [['precio', 'tamano', 'antig'], ['barrios', 'caract'], ['entorno'], ['pub'], ['avanzado']];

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
    <div class="fpar">${sub('Cerca de una dirección o lugar', nearHTML())}
      ${sub('Una zona del mapa', `<button class="ghost small" data-zona>${icono('lapiz')}${S.state.zona ? 'Borrar la zona que dibujaste' : 'Dibujar una zona'}</button>`)}</div>`;
  },

  tamano: () => `
    <div class="rngs">${Object.keys(RANGES).map(rangeRow).join('')}
      ${numRow('supc', 'Cubierta (m²)')}${numRow('supt', 'Total (m²)')}</div>`,

  antig: () => `
    ${dimChips('an', nonZero('an'))}
    ${sub('O elegí los años', `<div class="range antig">${numInput('antig.min', 'Desde')}<span>a</span>${numInput('antig.max', 'Hasta')}<span>años</span></div>`,
      '0 es a estrenar. Los que están en obra van aparte: para sumarlos, marcá también su opción o elegí la entrega.')}
    ${sub('Entrega estimada (en pozo o en construcción)', entregaHTML(), 'Si además elegiste años, se suman: para ver solo los que están en obra, dejá los años vacíos. El que dice solo el año cuenta como diciembre.')}`,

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
    ${S.ent?.estaciones?.length ? sub('Que tenga cerca, a menos de', `${radios('cercaR', CERCA_OPTS, st.cercaR)}
      <div class="near-k"><span>Transporte</span>${dimChips('tp')}</div>
      <div class="near-k"><span>Escuela</span>${dimChips('es')}</div>
      <div class="near-k"><span>Verde</span>${dimChips('pv')}</div>`) : ''}
    ${sub('Ruido de día en la calle', radios('maxNoise', NOISE_OPTS, st.maxNoise || 0))}
    ${S.meta.delitos_anio ? sub(`Robos y hurtos denunciados (${S.meta.delitos_anio})`, radios('maxCrime', CRIME_OPTS, st.maxCrime || 0),
      'Cuenta los de 300 m a la redonda y compara con el resto de la Ciudad.') : ''}
    <div class="ftoggles">${boolToggle('avoidFlood', 'Evitar zonas inundables')}${boolToggle('noBoliche', 'Sin boliches a menos de 300 m')}</div>
    <p class="hint">El tren y las escuelas cubren todo; las plazas, la inundación, el ruido, los boliches y los delitos son mapas de la Ciudad${gba.length ? ` (${esc(listY(gba))} no se filtran por esto)` : ''}. <a href="/ayuda/#entorno">Qué miden</a>${S.envReady ? '' : ' Todavía se están descargando: aparecen solos en unos minutos.'}</p>`;
  },

  pub: () => {
    const st = S.state;
    return `
    ${sub('Publicados', `${radios('pub', PUB_OPTS, st.pubFrom ? null : st.pub)}
      <label class="date-from">o desde el <input type="date" id="pubFrom" value="${esc(st.pubFrom || '')}" max="${todayISO()}"></label>`)}
    ${sub('Reservados o vendidos', radios('sold', SHOW_OPTS, st.sold),
      'Los que dicen “reservado” o “vendido” en el título o la descripción pero siguen publicados.')}
    ${sub('Portales', dimChips('src'), 'Excluir uno saca los que están solo ahí.')}`;
  },

  avanzado: () => `
    ${sub('Mostrar', radios('marks', MARK_OPTS, S.state.marks))}
    ${boolToggle('hideDiscarded', 'Ocultar los que descarté')}
    ${boolToggle('hideOdd', 'Ocultar los que tienen datos para revisar (precio o superficie raros, precio en pesos o solo el anticipo)')}
    ${boolToggle('unknown', 'Si un aviso no informa un dato que marqué como obligatorio, mostrarlo igual')}
    ${boolToggle('useDesc', 'Contar las características que solo aparecen en la descripción')}`,
};

function renderFilters() {
  if (computeCounts.con !== comoSeCuenta()) computeCounts();
  const titulos = Object.fromEntries(FILTER_GROUPS), una = id => group(id, titulos[id], GROUP_BODY[id]());
  $('#filterBody').innerHTML = enCelular.matches ? Object.keys(titulos).map(una).join('')
    : COLUMNAS.map(ids => `<div class="fcol">${ids.map(una).join('')}</div>`).join('');
  updateBadges();
}

// Un cambio en un casillero de los filtros (de la ventana o del asistente, que se pasa como root). Actualiza S.state y
// devuelve 'redraw' si hay que redibujar (cambiaron los números o se dio vuelta un rango), 'filter' si alcanza con
// volver a filtrar y '' si no hace falta nada más (o no era un filtro).
const FLIPPED = 'Estaban al revés: los di vuelta';
function readFilterInput(el, root) {
  const st = S.state;
  if (el.dataset.num) {  // (mientras se escribe ya se aplicó)
    readNum(el);
    if (!fixRange(rangeOf(el.dataset.num))) return '';
    toast(FLIPPED);
    return 'redraw';
  }
  if (el.dataset.entrega) {
    leerEntrega(el, root);
    if (!fixRange(st.entrega)) return 'filter';
    toast(FLIPPED);
    return 'redraw';
  }
  if (el.dataset.bool) {
    st[el.dataset.bool] = el.checked;
    if (el.dataset.bool !== 'useDesc') return 'filter';
    computeCounts();  // cambian los números de las características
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
const entregaRango = ({ entrega: { min, max } }) => (min == null && max == null ? '' : max == null ? `desde ${mesAnio(min)}` : min == null ? `hasta ${mesAnio(max)}`
  : min === max ? mesAnio(min) : `${mesAnio(min)} a ${mesAnio(max)}`);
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
    if (st.zona) out.push('en la zona dibujada');
  } else if (id === 'tamano') {
    const a = rangeTxt(r('am').min, r('am').max, ' amb.'), d = rangeTxt(r('do').min, r('do').max, ' dorm.'), b = rangeTxt(r('ba').min, r('ba').max, ' baños');
    const c = rangeTxt(st.supc.min, st.supc.max, ' m² cub.'), t = rangeTxt(st.supt.min, st.supt.max, ' m² tot.');
    out.push(...[a, d, b, c, t].filter(Boolean));
    if (r('co').min != null || r('co').max != null) out.push(rangeTxt(r('co').min, r('co').max, ' cocheras'));
  } else if (id === 'antig') {
    const y = [rangeTxt(st.antig.min, st.antig.max, ' años'), entregaRango(st) && `entrega ${entregaRango(st)}`].filter(Boolean).join(' o '), t = triTxt(['an']);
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
  add('barrios', (st.near ? 1 : 0) + (st.zona ? 1 : 0));
  add('tamano', rngN('am') + rngN('do') + rngN('ba') + rngN('co') + [st.supc.min, st.supc.max, st.supt.min, st.supt.max].filter(set).length);
  add('antig', [st.antig.min, st.antig.max, st.entrega.min, st.entrega.max].filter(set).length);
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
  $$('[data-quitar]').forEach(b => { b.hidden = !partesDe(b.dataset.quitar).length; });
  const total = Object.values(per).reduce((a, b) => a + b, 0);
  $$('.filters-badge').forEach(b => { b.hidden = !total; b.textContent = total; });
}

// ----------------------------------------------------------------------------
// La ventana de los filtros: encima de la lista (en el celular, toda la pantalla). Cada cambio se aplica en el momento y el
// botón de abajo dice cuántos quedan.
// ----------------------------------------------------------------------------
const enCelular = matchMedia('(max-width: 820px)');
const filtrosAbiertos = () => !$('#filters').hidden;

// seccion: con cuál a la vista
function abrirFiltros(seccion) {
  if (filtrosAbiertos()) return;
  $('#filters').hidden = false;
  detrasDeLosFiltros(true);
  const cuerpo = $('#filterBody'), una = seccion && $(`[data-g="${CSS.escape(seccion)}"]`, cuerpo);
  cuerpo.scrollTop = 0;
  if (una) { if (una.tagName === 'DETAILS') una.open = true; una.scrollIntoView({ block: 'start' }); }
  $('.filters-caja').focus({ preventScroll: true });
  // el gesto de volver del celular la cierra, como a cualquier ventana (donde el navegador lo permite)
  if (!('CloseWatcher' in window)) return;
  abrirFiltros.volver = new CloseWatcher();
  abrirFiltros.volver.onclose = cerrarFiltros;
}

function cerrarFiltros() {
  if (!filtrosAbiertos()) return;
  abrirFiltros.volver?.destroy();
  abrirFiltros.volver = null;
  $('#presetMenu').open = false;
  $('#filters').hidden = true;
  detrasDeLosFiltros(false);
  $$('[data-showfilters]').find(seVe)?.focus({ preventScroll: true });
}

// A lo de atrás no se llega con el teclado
const detrasDeLosFiltros = si => { for (const el of $$('.top, #run, #layout, #compareBar')) el.inert = si; };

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
const antigWhy = (x, st) => (entregaDe(x) != null ? `Entrega: ${entregaTxt(x)}` : enObra(x) ? 'Está en obra' : x.an == null ? unkWhy('la antigüedad') : x.an === 0 ? 'Es a estrenar' : `Antigüedad: ${fmt(x.an)} años`)
  + ` (filtro: ${[rangeTxt(st.antig.min, st.antig.max, ' años'), entregaRango(st) && `entrega ${entregaRango(st)}`].filter(Boolean).join(' o ')})`;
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
  // si falta la cubierta, no puede ser más que la total; y si falta la total, es la cubierta o más
  const cub = x.sc ?? (x.st < st.supc.min ? x.st : null), tot = x.st ?? (st.supt.min && !st.supt.max && x.sc >= st.supt.min ? x.sc : null);
  if (!inRange(cub, st.supc, st.unknown)) {
    if (!why) return null;
    why.push(cub == null ? unkWhy('la superficie cubierta') : `Superficie ${x.sc == null ? 'total' : 'cubierta'}: ${fmt(cub)} m² (filtro: ${rangeTxt(st.supc.min || null, st.supc.max || null, ' m²')} cubiertos)`);
  }
  if (!inRange(tot, st.supt, st.unknown)) {
    if (!why) return null;
    why.push(x.st == null ? unkWhy('la superficie total') : `Superficie total: ${fmt(x.st)} m² (filtro: ${rangeTxt(st.supt.min || null, st.supt.max || null, ' m²')})`);
  }
  // La antigüedad se cumple de cualquiera de estas formas: los años elegidos (solo terminados; 0 = a estrenar), la fecha
  // de entrega (solo los que están en obra) o una opción obligatoria. Con una fecha elegida, todos los que están en obra
  // tienen que cumplirla.
  const antigOn = st.antig.min != null || st.antig.max != null, entregaOn = st.entrega.min != null || st.entrega.max != null;
  const porEntrega = entregaOn && (enObra(x) || entregaDe(x) != null);
  const antigOk = porEntrega ? inRange(entregaDe(x), st.entrega, st.unknown) : antigOn ? !enObra(x) && inRange(x.an, st.antig, st.unknown) : !entregaOn;
  if (!antigOk && (porEntrega || !C.dims.an?.req.size)) { if (!why) return null; why.push(antigWhy(x, st)); }
  for (const [k, d] of Object.entries(RANGES)) {
    const r = st.rng[k];
    if (!r || (r.min == null && r.max == null)) continue;
    const v = d.get(x);
    if (v == null) { if (!st.unknown) { if (!why) return null; why.push(unkWhy(`los ${lower1(d.label)}`)); } continue; }
    if ((r.min != null && v < r.min) || (r.max != null && v > r.max)) { if (!why) return null; why.push(`${d.label}: ${v} (filtro: ${rangeTxt(r.min, r.max)})`); }
  }
  if (st.zona && (!hasSpot(x) || !enPoligono(x.lo, x.la, st.zona))) { if (!why) return null; why.push('Queda afuera de la zona que dibujaste'); }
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
  if (ctx.bounds && (!hasSpot(x) || !enCaja(x.lo, x.la, ctx.bounds))) { if (!why) return null; why.push('No se ve en el mapa'); }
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
      else if (dim === 'an' && (antigOn || entregaOn)) { if (!ok && !antigOk && !porEntrega) { if (!why) return null; why.push(antigWhy(x, st)); } }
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
  const C = compile();
  const ctx = {
    pubCut: S.state.pubFrom || (S.state.pub ? daysAgoISO(S.state.pub) : ''),
    // "Solo lo que se ve en el mapa" solo filtra si el mapa se ve (en pantallas angostas puede estar oculto)
    bounds: S.state.inBounds && mapShown() ? S.mapa.map.getBounds().toArray().flat() : null,  // [oeste, sur, este, norte]
  };
  const out = [];
  S.evals = new Map();
  const poner = (x, ev) => { out.push(x); S.evals.set(x.id, ev || { score: 0, max: 0, met: [], miss: [] }); };
  if (S.simView) {  // los parecidos a uno (sin filtros, como los favoritos)
    for (const x of S.items) if (S.simView.ids.has(x.id)) poner(x, evaluate(x, C, ctx));
  } else if (S.favView) {  // solo favoritos, sin filtros: los que no los cumplen igual aparecen (con por qué)
    for (const x of S.items) {
      if (!markFor(x).fav) continue;
      const ev = evaluate(x, C, ctx), why = [];
      poner(x, ev || { ...evaluate(x, C, ctx, why), off: true, why });
    }
    for (const x of S.goneFavs || []) if (markFor(x).fav) poner(x);
  } else {
    for (const x of S.items) { const ev = evaluate(x, C, ctx); if (ev) poner(x, ev); }
  }
  if (S.simView) out.sort((a, b) => a.m2 - b.m2);
  else sortItems(out);
  S.filtered = out;
  // (si ninguno los cumple, se dice una vez arriba y no en cada tarjeta)
  S.todosFuera = !!S.favView && out.length > 1 && out.every(x => x.gn || S.evals.get(x.id).off);
  $('#count').textContent = fmt(out.length);
  $('#verLista').textContent = !out.length ? 'Ninguno cumple todo' : out.length === 1 ? 'Ver 1 departamento' : `Ver ${fmt(out.length)} departamentos`;
  $('#countLabel').textContent = S.favView ? (out.length === 1 ? 'favorito' : 'favoritos') : out.length === 1 ? 'departamento' : 'departamentos';
  $('#quick').hidden = !!(S.favView || S.simView);
  $$('[data-showfilters]').forEach(b => { b.hidden = !!(S.favView || S.simView); });  // (ahí los filtros no se aplican)
  const onMap = out.reduce((n, x) => n + (hasSpot(x) ? 1 : 0), 0), off = out.length - onMap;
  $('#mapCount').innerHTML = [`${fmt(onMap)} en el mapa`, off && `${fmt(off)} sin ubicar`].filter(Boolean).map(t => `<span>${t}</span>`).join(' · ');
  $('#mapCount').title = off ? `${fmt(off)} no traen ubicación o la que traen está mal (cae en el río o en otra ciudad); se ubican por la dirección cuando se puede` : '';
  renderActive();
  renderQuick();
  if (keepScroll) acomodarLista(); else renderList(true);  // (keepScroll: una recarga en segundo plano o un descarte)
  renderMarkers();
  updateBadges();
  renderCompareBar();
  actualizarDireccion();  // los filtros, en la dirección (rutas.js)
}

// Orden de la lista. Se calculan las claves de cada aviso una sola vez, en columnas de números, y se ordenan los lugares
// (comparando fechas como texto y listas de claves tardaba 4 veces más con 30.000 avisos). Con un segundo orden, los que
// empatan en el primero (por ejemplo, los que tienen 4 de 5 deseables) se ordenan por el segundo; los que
// siguen empatados, por los más nuevos y los más baratos.
const dia = f => (f ? +(f.slice(0, 4) + f.slice(5, 7) + f.slice(8, 10)) : 0);  // "2026-12-23" → 20261223
const SORT_KEYS = {  // [valor (un número), descendente]
  score: [[(x, e) => (e && e.max ? e.score / e.max : 0), true]],
  new: [[x => dia(x.pu || x.fs), true], [x => dia(x.fs), true]],
  price_asc: [[x => totalPrice(x) ?? 1e12, false]],
  price_desc: [[x => totalPrice(x) ?? -1, true]],
  m2_asc: [[x => x.m2 ?? 1e12, false]],
  // si falta una superficie se usa la otra (la total incluye la cubierta)
  supt_desc: [[x => x.st || x.sc || -1, true]],
  supc_desc: [[x => x.sc || x.st || -1, true]],
  drop: [[x => x.dr ?? -1, true]],
  deal: [[x => x._c?.d ?? 1e6, false]],
  near: [[x => x._d ?? 1e12, false]],
};
const SORT_TIE = [[x => dia(x.pu || x.fs), true], [x => totalPrice(x) ?? 1e12, false]];
const sortMode = k => (k === 'near' && !S.state.near ? null : SORT_KEYS[k] ? k : null);
function sortItems(arr) {
  const mode = sortMode(S.state.sort) || 'score', then = sortMode(S.state.sort2), n = arr.length;
  const evals = mode === 'score' || then === 'score' ? arr.map(x => S.evals.get(x.id)) : [];
  const claves = [];
  for (const [valor, desc] of [...SORT_KEYS[mode], ...(then && then !== mode ? SORT_KEYS[then] : []), ...SORT_TIE]) {
    const c = new Float64Array(n);
    for (let i = 0; i < n; i++) c[i] = desc ? -valor(arr[i], evals[i]) : valor(arr[i], evals[i]);
    if (c.some(v => v !== c[0])) claves.push(c);  // (si es igual en todos, no ordena nada)
  }
  const orden = Uint32Array.from(arr, (_, i) => i).sort((a, b) => {
    for (const c of claves) if (c[a] !== c[b]) return c[a] - c[b];
    return a - b;
  });
  const antes = arr.slice();
  for (let i = 0; i < n; i++) arr[i] = antes[orden[i]];
}

// Los filtros puestos, arriba de la lista. Con muchos, uno por sección ("Ubicación: Palermo, Belgrano y 14
// más"), que se abre para ver y quitar cada uno; con pocos, todos sueltos.
const ACTIVE_LOOSE = 6;  // hasta cuántos se muestran sueltos
const partesDe = grupo => (renderActive.parts || []).filter(p => grupo === '*' || p.group === grupo);
function renderActive() {
  const st = S.state, parts = [];
  const add = (group, label, clear, short = label) => parts.push({ group, label, short, clear });
  const cap = t => t[0].toUpperCase() + t.slice(1);
  if (priceTxt(st)) add('precio', cap(priceTxt(st)), () => { st.price = { min: null, max: null }; });
  if (st.m2max) add('precio', `Hasta USD ${fmt(st.m2max)}/m²`, () => { st.m2max = null; });
  if (st.expmax) add('precio', `Expensas hasta $ ${fmt(st.expmax)}`, () => { st.expmax = null; });
  if (st.noPrice === 'hide') add('precio', 'Sin los que no dicen el precio', () => { st.noPrice = 'show'; });
  if (st.noPrice === 'only') add('precio', 'Solo los que no dicen el precio', () => { st.noPrice = 'show'; });
  if (st.zona) add('barrios', 'En la zona que dibujaste', () => { st.zona = null; dibujarZona(); });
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
  if (entregaRango(st)) add('antig', `Entrega: ${entregaRango(st)}`, () => { st.entrega = { min: null, max: null }; });
  if (st.avoidFlood) add('entorno', 'Sin zonas inundables', () => { st.avoidFlood = false; });
  if (st.maxNoise) add('entorno', `Ruido de día menor a ${st.maxNoise} dBA`, () => { st.maxNoise = null; });
  if (st.noBoliche) add('entorno', 'Sin boliches cerca', () => { st.noBoliche = false; });
  if (st.maxCrime) add('entorno', `Robos y hurtos: ${CRIME_OPTS.find(([v]) => v === st.maxCrime)?.[1].toLowerCase()}`, () => { st.maxCrime = null; });
  if (pubTxt(st)) add('pub', `Publicados: ${pubTxt(st)}`, () => { st.pubFrom = null; st.pub = 0; });
  if (st.onlyNew) add('pub', 'Solo nuevos', () => { st.onlyNew = false; });
  if (st.onlyDrop) add('pub', 'Solo bajas de precio', () => { st.onlyDrop = false; });
  if (st.onlyDeal) add('avanzado', 'Más baratos que parecidos', () => { st.onlyDeal = false; });
  if (st.sold === 'hide') add('pub', 'Sin reservados ni vendidos', () => { st.sold = 'show'; });
  if (st.sold === 'only') add('pub', 'Solo reservados o vendidos', () => { st.sold = 'show'; });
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
    $('#activeFilters').innerHTML = `<div class="fav-banner"><span>Estás viendo solo tus favoritos, sin los filtros${S.todosFuera ? ' (hoy ninguno los cumple)' : ''}. <button class="link" data-favexit>Volver a la búsqueda</button></span>${zpFavLine()}
      ${S.filtered.length ? '<span class="fav-dl">Descargar para comparar: <button class="ghost small" data-export="xlsx" title="Una planilla con todos los datos, para ordenar y filtrar">Excel</button><button class="ghost small" data-export="pdf" title="Una hoja por departamento, con seis fotos, los mismos datos y un casillero para tus notas">PDF</button></span>' : ''}</div>`;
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
          <div class="ag-pie">${g === 'q' ? '' : `<button class="link" data-acambiar="${esc(g)}">Cambiar</button>`}<button class="link" data-aclear="${esc(g)}">Quitar los ${idx.length}</button></div></div>` : '';
        return `<span class="chip agroup${isOpen ? ' open' : ''}"><button class="ag-name" data-agroup="${esc(g)}" aria-expanded="${isOpen}"${isOpen ? ' aria-controls="agMenu"' : ''} title="${isOpen ? 'Cerrar' : 'Ver cada uno'}"><b>${name}</b> <span class="ag-sum">${esc(sum)}</span> <span class="ag-n">${idx.length}</span></button><button data-aclear="${esc(g)}" aria-label="Quitar los filtros de ${name}">×</button>${menu}</span>`;
      }).join('') + '<button class="link a-clear" data-aclear="*">Quitar todos</button>';
    }
    actualizar($('#activeFilters'), html);
    const menu = $('#agMenu');
    // (que no se salga por la derecha)
    if (menu && menu.getBoundingClientRect().right > document.documentElement.clientWidth - 8) menu.classList.add('right');
  }
  if ($('#presetMenu')) renderPresetMenu();
}
