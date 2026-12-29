'use strict';

// Qué departamentos cumplen los filtros, con qué puntaje y en qué orden.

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
const antigWhy = (x, st) => (hayEntrega(st) && entregaDe(x) != null ? `Entrega: ${entregaTxt(x)}` : enObra(x) ? `Está ${lower1(x.eo)}` : x.an == null ? unkWhy('la antigüedad')
  : x.an === 0 ? 'Es a estrenar' : `Antigüedad: ${fmt(x.an)} ${x.an === 1 ? 'año' : 'años'}`) + ` (filtro: ${antigTxt(st)})`;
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
  // La antigüedad se cumple con una opción obligatoria o con los años elegidos (solo terminados; 0 = a estrenar). La
  // fecha de entrega achica las opciones de los que están en obra.
  const antigOn = st.antig.min != null || st.antig.max != null, opciones = C.dims.an?.req;
  if (antigOn || opciones?.size) {
    const cual = antBucket(x), entrega = entregaDe(x), enFecha = () => inRange(entrega, st.entrega, st.unknown);
    const porOpcion = opciones?.has(cual) && (!ANT_OBRA.includes(cual) || enFecha());
    const porAnios = antigOn && !enObra(x) && inRange(x.an, st.antig, st.unknown) && (entrega == null || enFecha());
    if (!porOpcion && !porAnios && !(cual == null && st.unknown)) { if (!why) return null; why.push(antigWhy(x, st)); }
  }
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
  const mk = ctx.marcados && !ctx.marcados.has(x) ? SIN_MARCAS : markFor(x);
  if (st.hideDiscarded && mk.discard && st.marks !== 'discard') { if (!why) return null; why.push(`Lo descartaste${mk.motivo ? ` (${lower1(mk.motivo)})` : ''}`); }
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
    if (sel.req.size && dim !== 'an') {  // (la antigüedad, arriba)
      const ok = vals.length ? vals.some(v => sel.req.has(v)) : null;
      if (isLoc) { locReq.push(ok); if (why && !ok) locWhy.push(dimWhy(dim, vals, sel)); }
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
  return max ? { score, max, met, miss } : SIN_PUNTAJE;
}
// (sin deseables, a todos les toca el mismo: son miles)
const SIN_PUNTAJE = Object.freeze({ score: 0, max: 0, met: [], miss: [] });

function refresh(keepScroll = false) {
  const C = compile();
  const ctx = {
    marcados: conMarcas(),
    pubCut: S.state.pubFrom || (S.state.pub ? daysAgoISO(S.state.pub) : ''),
    // "Solo lo que se ve en el mapa" solo filtra si el mapa se ve (en pantallas angostas puede estar oculto)
    bounds: S.state.inBounds && mapShown() ? S.mapa.map.getBounds().toArray().flat() : null,  // [oeste, sur, este, norte]
  };
  const out = [];
  S.evals = new Map();
  const poner = (x, ev) => { out.push(x); S.evals.set(x.id, ev || SIN_PUNTAJE); };
  if (S.simView) {  // los parecidos a uno (sin filtros, como los favoritos)
    for (const x of S.items) if (S.simView.ids.has(x.id)) poner(x, evaluate(x, C, ctx));
  } else if (S.favView) {  // solo favoritos, sin filtros: los que no los cumplen igual aparecen (con por qué)
    const va = x => markFor(x)[S.soloEncantan ? 'encanta' : 'fav'];
    if (S.soloEncantan && ![...S.items, ...(S.goneFavs || [])].some(va)) S.soloEncantan = false;  // (ya no queda ninguno)
    for (const x of S.items) {
      if (!va(x)) continue;
      const ev = evaluate(x, C, ctx), why = [];
      poner(x, ev || { ...evaluate(x, C, ctx, why), off: true, why });
    }
    for (const x of S.goneFavs || []) if (va(x)) poner(x);
  } else {
    for (const x of S.items) { const ev = evaluate(x, C, ctx); if (ev) poner(x, ev); }
  }
  if (S.simView) out.sort((a, b) => a.m2 - b.m2);
  else sortItems(out);
  if (S.favView) encantanPrimero(out);
  S.filtered = out;
  // (si ninguno los cumple, se dice una vez arriba y no en cada tarjeta)
  S.todosFuera = !!S.favView && out.length > 1 && out.every(x => x.gn || S.evals.get(x.id).off);
  contar($('#count'), out.length);
  $('#verLista').textContent = !out.length ? 'Ninguno cumple todo' : out.length === 1 ? 'Ver 1 departamento' : `Ver ${fmt(out.length)} departamentos`;
  $('#countLabel').textContent = S.favView && S.soloEncantan ? (out.length === 1 ? 'que te encanta' : 'que te encantan') : S.favView ? (out.length === 1 ? 'favorito' : 'favoritos') : out.length === 1 ? 'departamento' : 'departamentos';
  $('#quick').hidden = !!(S.favView || S.simView);
  $$('[data-showfilters]').forEach(b => { b.hidden = !!(S.favView || S.simView); });  // (ahí los filtros no se aplican)
  const onMap = out.reduce((n, x) => n + (hasSpot(x) ? 1 : 0), 0), off = out.length - onMap;
  $('#mapCount').innerHTML = [`${fmt(onMap)} en el mapa`, off && `${fmt(off)} sin ubicar`].filter(Boolean).map(t => `<span>${t}</span>`).join(' · ');
  $('#mapCount').title = off ? `${fmt(off)} no traen ubicación o la que traen está mal (cae en el río o en otra ciudad); se ubican por la dirección cuando se puede` : '';
  renderActive();
  renderQuick();
  if (keepScroll) acomodarLista(); else renderList();  // (keepScroll: una recarga en segundo plano o un descarte)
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
