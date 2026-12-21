'use strict';

// Datos para revisar, comparación con departamentos parecidos y entorno de cada uno.

// ----------------------------------------------------------------------------
// Datos para revisar y comparación con departamentos parecidos
// ----------------------------------------------------------------------------
// median() está en comun.js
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
