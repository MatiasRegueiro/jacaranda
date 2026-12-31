'use strict';

// Las opciones de los filtros y la ventana donde se eligen.

// ----------------------------------------------------------------------------
// Las opciones de los filtros
// ----------------------------------------------------------------------------
function chip(key, label, count, title, dibujo = '') {
  const s = S.state.tri[key] || 0;
  return `<button class="chip s${s}${count === 0 ? ' zero' : ''}" data-tri="${esc(key)}" aria-pressed="${s !== 0}"${title ? ` data-que="${esc(title)}"` : ''}>${dibujo}${esc(label)}${count != null ? ` <span class="n">${fmt(count)}</span>` : ''}</button>`;
}

// El botón, como quedó su opción
function pintarOpcion(b) {
  if (!b) return;
  const s = S.state.tri[b.dataset.tri] || 0;
  b.className = b.className.replace(/\bs-?\d\b/, `s${s}`);
  b.setAttribute('aria-pressed', s !== 0);
}

function dimChips(dim, values) {
  const d = DIMS[dim];
  return `<div class="chips">${(values || d.values).map(v => chip(`${dim}:${v}`, d.fmt ? d.fmt(v) : v, S.counts[dim]?.[v] || 0, dim === 'an' ? ANT_TITLE[v] : undefined)).join('')}</div>`;
}

// En el celular, cada sección se pliega (precio y tamaño arrancan abiertas; los 48 barrios, no) y plegada muestra lo
// elegido. En la compu, la ventana tiene lugar para todas: cada una es un recuadro, con lo que hace falta para sacar lo que
// tiene puesto.
const OPEN_BY_DEFAULT = { precio: true, tamano: true };
const GROUP_HINT = {
  precio: 'Precio, expensas, USD por m² y apto crédito', barrios: 'Barrios, comunas o cerca de un lugar', tamano: 'Ambientes, dormitorios, baños y m²',
  antig: 'A estrenar, años, en pozo o fecha de entrega', caract: 'Balcón, cochera, aire, horno…', entorno: 'Transporte, plazas, escuelas, ruido, delitos…',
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
    <summary><span class="fg-t"><span role="heading" aria-level="3">${esc(title)}</span><small data-sum="${id}">${esc(GROUP_HINT[id] || '')}</small></span><span class="badge" data-badge="${id}" hidden></span></summary>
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
const numRow = (key, label) => `<div class="rng"><span class="rng-l">${label}</span>${numInput(key + '.min', 'Desde')}<span class="rng-a">a</span>${numInput(key + '.max', 'Hasta')}</div>`;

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

// La primera es «sin filtro»: elegida, no va en violeta (neutras: ninguna filtra por sí sola)
const radios = (name, opts, current, neutras = false) => `<div class="radios">${opts.map(([v, l], i) =>
  `<label${neutras || !i ? ' class="neutra"' : ''}><input type="radio" name="${name}" value="${v}"${current === v ? ' checked' : ''}><span class="chip">${l}</span></label>`).join('')}</div>`;

// La entrega de los que están en obra: desde y hasta qué mes. Los años, del primero que falta al último que dice algún aviso
function entregaHTML() {
  const hoy = Math.floor(mesDeHoy() / 100), dichos = S.items.map(entregaDe).filter(Boolean).map(n => Math.floor(n / 100));
  const punta = (cual, nombre) => {
    const v = S.state.entrega[cual], anio = v && Math.floor(v / 100), ultimo = Math.max(hoy + 4, anio || 0, ...new Set(dichos.filter(a => a < hoy + 10)));
    const anios = Array.from({ length: ultimo - Math.min(hoy, anio || hoy) + 1 }, (_, i) => Math.min(hoy, anio || hoy) + i);
    const opcion = (valor, texto, sel) => `<option value="${valor}"${sel ? ' selected' : ''}>${texto}</option>`;
    return `<span class="rng-l">Entrega ${nombre.toLowerCase()}</span>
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
  marcarObra(S.state);
  for (const k of CLAVES_OBRA) pintarOpcion(root.querySelector(`[data-tri="${k}"]`));
}

// Se tocó una opción: pasa a s (0: nada)
function ponerOpcion(b, s) {
  const { tri } = S.state;
  if (s) tri[b.dataset.tri] = s; else delete tri[b.dataset.tri];
  pintarOpcion(b);
  if (soltarEntrega(S.state)) for (const el of $$('[data-entrega]', b.closest('.fbody, .wiz-step'))) el.value = '';
}
// Cada toque: obligatoria, deseable, excluida, nada
const tocarOpcion = b => ponerOpcion(b, { 0: 2, 2: 1, 1: -1, '-1': 0 }[S.state.tri[b.dataset.tri] || 0]);

// Las opciones que se tocan, en la ventana o en el asistente. listo: cambió un filtro
function conectarOpciones(caja, listo) {
  caja.addEventListener('click', e => {
    const en = sel => e.target.closest(sel), cual = en('[data-near]'), radio = en('[data-near-r]'), cant = en('[data-cant]'), opcion = en('[data-tri]');
    if (en('#nearGo')) searchNear();
    else if (cual) applyNear(S._nearRes[+cual.dataset.near], nearEl('#nearQ').value.trim());
    else if (en('#nearClear')) clearNear();
    else if (radio) setNearRadius(Number(radio.dataset.nearR));
    else if (cant) { tocarCantidad(cant); listo(); } else if (opcion) { tocarOpcion(opcion); listo(); }
  });
  caja.addEventListener('contextmenu', e => {  // clic derecho: la saca
    const b = e.target.closest('[data-tri]');
    if (!b) return;
    e.preventDefault();
    ponerOpcion(b, 0);
    listo();
  });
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

// Los barrios de la Ciudad, tengan o no avisos todavía. Solo los oficiales (tienen comuna): "Barrio Norte" es una zona y
// va en "Zona según el aviso". Los partidos del Gran Buenos Aires (Vicente López, San Isidro) van aparte.
const isPartido = b => (S.meta.partidos || []).includes(b);
const isOfficial = b => !!S.meta.comunas?.[b] || isPartido(b);
const barriosDeLaCiudad = () => [...new Set([...(S.meta.barrios || []).filter(isOfficial), ...(S.meta.barrios_resto || []), ...byCount('b')])].filter(b => !isPartido(b)).sort(abcName);
// Dónde está un aviso, para los gastos y el crédito: en la Ciudad o en la Provincia
const whereOf = x => (isPartido(x.b) ? 'pba' : 'caba');
const barrioKey = b => (isOfficial(b) ? 'b:' : 'zo:') + b;
const barrioCount = b => (isOfficial(b) ? S.counts.b?.[b] : S.counts.zo?.[b]) || 0;
const barrioChip = b => chip(barrioKey(b), b, barrioCount(b), isOfficial(b) ? undefined : 'Zona según el aviso (no es un barrio oficial)');

// Las características más buscadas van a la vista; el resto, en "Más características"
const TOP_FEATS = ['balcon', 'terraza', 'patio', 'cochera', 'ascensor', 'luminoso', 'lavadero', 'lavarropas', 'mascotas', 'aire', 'pileta', 'horno', 'solo_anafe'];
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
const comunaTitle = c => Object.entries(S.meta.comunas || {}).filter(([, n]) => String(n) === c).map(([b]) => b).join(', ');
const otherZones = () => byCount('zo').filter(z => !isOfficial(z)).sort(abcName);  // los barrios oficiales ya están arriba
const zonesHint = () => `Como la nombra el portal: Barrio Norte, Palermo Soho, Las Cañitas${(S.meta.partidos || []).length ? ', Olivos, Martínez' : ', Almagro Norte'}…`;
// Las características, en orden alfabético para encontrarlas fácil: las más buscadas a la vista y el resto aparte (apto
// crédito va con el precio)
function featLists() {
  const abc = list => list.slice().sort((a, b) => abcName(a.label, b.label));
  return { top: abc(TOP_FEATS.map(k => S.meta.features.find(f => f.key === k)).filter(Boolean)), rest: abc(S.meta.features.filter(f => f.key !== 'apto_credito' && !TOP_FEATS.includes(f.key))) };
}
const featChips = list => chipRow(list.map(f => chip('f:' + f.key, f.label, S.counts.f?.[f.key] || 0, '', icono(f.key))));

// Las secciones, en orden. El asistente pregunta por las mismas, en el mismo orden.
const FILTER_GROUPS = [['precio', 'Precio y gastos'], ['barrios', 'Ubicación'], ['tamano', 'Tamaño'], ['antig', 'Antigüedad'],
  ['caract', 'Características'], ['entorno', 'Entorno'], ['pub', 'Publicación y portales'], ['avanzado', 'Mis marcas y otras opciones']];
// En la compu, dos columnas independientes: si en una se despliega algo, en la otra no queda un hueco
const COLUMNAS = [['precio', 'tamano', 'antig', 'pub', 'avanzado'], ['barrios', 'caract', 'entorno']];

const GROUP_BODY = {
  precio: () => `
    ${sub('Precio (USD)', rangeInputs('price'))}
    <div class="row2">${sub('Expensas hasta ($)', numInput('expmax', 'Ej: 150.000'))}${sub('USD por m², hasta', numInput('m2max', 'Ej: 2.500'))}</div>
    ${sub('Crédito hipotecario', featChips(S.meta.features.filter(f => f.key === 'apto_credito')), 'Los avisos que dicen que se puede comprar con un crédito.')}
    ${sub('Avisos sin precio (“a consultar” o solo el anticipo)', radios('noPrice', SHOW_OPTS, S.state.noPrice))}`,

  barrios: () => {
    const st = S.state, gba = S.meta.partidos || [], comunas = DIMS.cm.values, zonas = otherZones();
    return `
    ${sub('Ciudad de Buenos Aires', chipRow(barriosDeLaCiudad().map(barrioChip)))}
    ${gba.length ? sub('Gran Buenos Aires', chipRow(gba.map(barrioChip))) : ''}
    ${moreBox(`Comunas (${comunas.length})`, triOn('cm'), chipRow(comunas.map(v => chip('cm:' + v, 'Comuna ' + v, S.counts.cm?.[v] || 0, comunaTitle(v)))))}
    ${zonas.length ? moreBox(`Zona según el aviso (${zonas.length})`, zonas.some(z => st.tri['zo:' + z]), chipRow(zonas.map(z => chip('zo:' + z, z, S.counts.zo[z]))), zonesHint()) : ''}
    <div class="fpar">${sub('Cerca de una dirección o lugar', nearHTML())}
      ${sub('Una zona del mapa', `<button class="ghost small" data-zona>${icono('lapiz')}${S.state.zona ? 'Borrar la zona que dibujaste' : 'Dibujar una zona'}</button>`)}</div>`;
  },

  tamano: () => `
    <div class="rngs">${Object.keys(RANGES).map(rangeRow).join('')}
      ${numRow('supc', 'Cubierta (m²)')}${numRow('supt', 'Total (m²)')}</div>`,

  antig: () => {
    const opciones = cuales => dimChips('an', nonZero('an').filter(v => cuales.includes(v)));
    return `
    ${sub('Terminados', opciones(ANT_ANIOS) + numRow('antig', 'O los años'))}
    ${sub('En obra', opciones(ANT_OBRA) + entregaHTML(), 'Al elegir una fecha de entrega quedan solo los que dicen para cuándo son. El que dice solo el año cuenta como diciembre.')}`;
  },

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
    const bloque = (dibujo, titulo, body) => `<div class="ent"><h4>${icono(dibujo)}${titulo}</h4>${body}</div>`;
    const evitar = (key, texto) => `<label><input type="checkbox" data-bool="${key}"${st[key] ? ' checked' : ''}><span class="chip">${texto}</span></label>`;
    return `
    ${S.ent?.estaciones?.length ? `<div class="ent-cerca">${sub('Que tenga cerca, a menos de', radios('cercaR', CERCA_OPTS, st.cercaR, true))}
      ${bloque('bus', 'Transporte', dimChips('tp'))}
      ${bloque('gorro', 'Escuelas', dimChips('es'))}
      ${bloque('arbol', 'Verde', dimChips('pv'))}</div>` : ''}
    ${bloque('parlante', 'Ruido en la calle, de día', `${radios('maxNoise', NOISE_OPTS, st.maxNoise || 0)}<div class="radios">${evitar('noBoliche', 'Sin boliches a menos de 300 m')}</div>`)}
    ${S.meta.delitos_anio ? bloque('escudo', 'Robos y hurtos', `<p class="hint">Los denunciados en ${S.meta.delitos_anio} a 300 m a la redonda, comparados con el resto de la Ciudad.</p>${radios('maxCrime', CRIME_OPTS, st.maxCrime || 0)}`) : ''}
    ${bloque('gota', 'Inundación', `<div class="radios">${evitar('avoidFlood', 'Evitar zonas inundables')}</div>`)}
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
