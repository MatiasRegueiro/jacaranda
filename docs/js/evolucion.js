'use strict';
// Precio del m² en el tiempo: series trimestrales del Instituto de Estadística y Censos de la Ciudad
// (IDECBA) y una foto diaria de los avisos que junta Jacarandá.
// Usa las utilidades y el estado de app/*.js ($, esc, fmt, api, store, S…), que se cargan después pero antes de usarse.

const EV = { data: null, loading: null, seg: '2u', years: 10, sel: null, all: false, cand: [], at: -1 };
const EV_MAX = 4;  // barrios a la vez, además de toda la Ciudad (cada uno conserva su color)
const EV_AMB = [['1', '1 ambiente'], ['2', '2 ambientes'], ['3', '3 ambientes']];
const EV_EST = [['u', 'Usados'], ['e', 'A estrenar']];
const EV_YEARS = [[5, '5 años'], [10, '10 años'], [0, 'Todo']];
const EV_NOTES = [
  'Son precios <b>publicados</b>, no de venta: las operaciones se cierran, en general, algunos puntos por debajo.',
  'Cada valor es el promedio del precio por m² cubierto de los avisos de departamentos en venta del trimestre, en dólares de cada momento (sin ajustar por la inflación de Estados Unidos).',
  'Si un barrio tuvo pocos avisos en un trimestre, el instituto no da el valor y la línea se corta.',
  'Los avisos salieron de Buscainmueble hasta julio de 2011, de Adinco entre octubre de 2011 y abril de 2015, y de Argenprop desde julio de 2015: un salto en esas fechas puede deberse al cambio de fuente. Hasta 2014 el valor corresponde al primer mes del trimestre, y los datos anteriores a 2010 están en revisión.',
  'Los últimos trimestres pueden ser provisorios: el instituto los corrige en el informe siguiente.',
  'Los puntos huecos son el promedio de los avisos que juntó Jacarandá ese día, con la misma medida (precio dividido por la superficie cubierta), sin el 10 % más caro ni el 10 % más barato. Como tu búsqueda tiene un rango de precios, puede dar distinto que el del instituto (con un máximo, suele dar más bajo). Se guarda uno por cada día en que se buscan novedades, así que con el tiempo muestra hacia dónde va el precio entre un informe y el siguiente.',
];

// "usados de 1 ambiente", "a estrenar de 2 ambientes": siempre después de "departamentos"
const evSegName = seg => `${seg[1] === 'e' ? 'a estrenar' : 'usados'} de ${seg[0]} ${seg[0] === '1' ? 'ambiente' : 'ambientes'}`;
const qX = q => { const [y, n] = q.split('-').map(Number); return y + (n - 1) / 4 + 0.125; };  // mitad del trimestre
const qName = q => { const [y, n] = q.split('-'); return `${n}º trimestre de ${y}`; };
const qShort = q => { const [y, n] = q.split('-'); return `${n}º trim. ${y}`; };
function dayX(d) {
  const [y, m, dd] = d.split('-').map(Number);
  const t = Date.UTC(y, m - 1, dd), a = Date.UTC(y, 0, 1), b = Date.UTC(y + 1, 0, 1);
  return y + (t - a) / (b - a);
}
const evPct = (v, w) => (v == null || !w ? null : (v / w - 1) * 100);
const evPctTxt = p => (p == null ? '<span class="dim">—</span>' : `${p >= 0.5 ? '+' : p <= -0.5 ? '−' : ''}${Math.abs(Math.round(p))} %`);

async function loadEvol() {
  if (EV.data) return EV.data;
  EV.loading ||= window.Jacaranda.datos.evolucion().catch(() => ({ oficial: {}, propio: {} })).then(d => {
    EV.data = d;
    EV.loading = null;
    return d;
  });
  return EV.loading;
}

const evSeries = (seg = EV.seg) => EV.data?.oficial?.series?.[seg] || null;
const evOwn = (seg = EV.seg) => EV.data?.propio?.[seg] || {};

function evBarrios(seg = EV.seg) {
  const names = new Set([...Object.keys(evSeries(seg)?.barrios || {}), ...Object.keys(evOwn(seg))]);
  names.delete('Ciudad');
  return [...names].sort((a, b) => a.localeCompare(b, 'es'));
}

// Barrios elegidos: [[nombre, color]]. Al sacar uno, los demás conservan su color.
function evSel() {
  if (EV.sel) return EV.sel;
  let saved;
  try { saved = JSON.parse(store('evol') || 'null'); } catch (e) { saved = null; }
  if (saved && Array.isArray(saved.sel)) {
    EV.sel = saved.sel.filter(s => Array.isArray(s) && typeof s[0] === 'string' && s[1] >= 0 && s[1] < EV_MAX).slice(0, EV_MAX);
    if (/^[123][ue]$/.test(saved.seg)) EV.seg = saved.seg;
    if ([0, 5, 10].includes(saved.years)) EV.years = saved.years;
  } else {
    const have = new Set(evBarrios('2u'));
    const mine = (S.meta.barrios || []).filter(b => have.has(b)).slice(0, 3);
    EV.sel = (mine.length ? mine : ['Palermo', 'Caballito']).map((b, i) => [b, i]);
  }
  return EV.sel;
}

function evSave() { store('evol', JSON.stringify({ sel: EV.sel, seg: EV.seg, years: EV.years })); }

function evAdd(name) {
  const sel = evSel();
  if (!name || sel.some(s => s[0] === name)) return true;
  if (sel.length >= EV_MAX) { toast(`Se pueden comparar hasta ${EV_MAX} barrios: sacá uno para sumar otro.`); return false; }
  const used = new Set(sel.map(s => s[1]));
  let slot = 0;
  while (used.has(slot)) slot++;
  sel.push([name, slot]);
  evSave();
  return true;
}

function evDel(name) {
  EV.sel = evSel().filter(s => s[0] !== name);
  evSave();
}

// Último valor de una serie y los cambios a 1, 5 y 10 años (sobre el mismo trimestre).
function evStats(vals) {
  if (!vals) return null;
  let i = vals.length - 1;
  while (i >= 0 && vals[i] == null) i--;
  if (i < 0) return null;
  const back = k => evPct(vals[i], vals[i - k]);
  return { i, v: vals[i], y1: back(4), y5: back(20), y10: back(40) };
}

function evOwnLast(name, seg = EV.seg) {
  const pts = evOwn(seg)[name];
  return pts && pts.length ? pts[pts.length - 1] : null;  // [día, promedio, avisos]
}

function helpEvol() {
  return `<div id="evWrap">${evInner()}</div>`;
}

function evInner() {
  const ser = evSeries(), sel = evSel();
  const radio = (name, list, cur) => `<div class="radios" role="radiogroup">${list.map(([v, l]) => `<label><input type="radio" name="${name}" value="${v}"${String(cur) === String(v) ? ' checked' : ''}><span class="chip">${l}</span></label>`).join('')}</div>`;
  const city = ser ? evStats(ser.barrios.Ciudad) : null;
  const ownAny = Object.keys(evOwn()).length > 0;
  const avail = evBarrios().filter(b => !sel.some(s => s[0] === b));
  const legend = `<div class="ev-legend" role="list">
      <span class="ev-key" role="listitem"><i class="sw s0"></i>Toda la Ciudad</span>
      ${sel.map(([b, s]) => `<span class="ev-key" role="listitem"><i class="sw s${s + 1}"></i>${esc(b)}<button class="ev-x" data-evdel="${esc(b)}" aria-label="Sacar ${esc(b)} del gráfico">×</button></span>`).join('')}
      ${sel.length < EV_MAX ? `<select id="evAdd" aria-label="Agregar un barrio al gráfico"><option value="">+ Agregar barrio</option>${avail.map(b => `<option>${esc(b)}</option>`).join('')}</select>` : '<span class="hint">Hasta 4 barrios a la vez.</span>'}
    </div>
    <div class="ev-marks hint"><span><i class="mk line"></i>Promedio del trimestre (instituto)</span>${ownAny ? '<span><i class="mk dot"></i>Avisos de Jacarandá (uno por día de búsqueda)</span>' : ''}</div>`;
  const facts = city ? `<div class="facts">
      <div><b>USD ${fmt(city.v)}</b><span>el m² en toda la Ciudad, ${qName(ser.trimestres[city.i])}${ser.provisorios?.includes(ser.trimestres[city.i]) ? ' (provisorio)' : ''}</span></div>
      <div><b>${evPctTxt(city.y1)}</b><span>en un año</span></div>
      <div><b>${evPctTxt(city.y5)}</b><span>en cinco años</span></div>
      <div><b>${evPctTxt(city.y10)}</b><span>en diez años</span></div>
    </div>` : '';
  const empty = !ser ? `<div class="ev-empty"><p><b>Todavía no se bajaron las series del Instituto de Estadística.</b> Se bajan solas cuando Jacarandá tiene internet (son unos segundos); volvé a abrir esta pestaña en un rato.</p></div>` : '';
  return `
    <p>Cómo cambió el precio publicado del m² de los departamentos en venta, barrio por barrio, desde 2006. Los datos son del Instituto de Estadística y Censos de la Ciudad y se actualizan solos cuando sale un informe nuevo.</p>
    <div class="ev-tools">
      ${radio('evamb', EV_AMB, EV.seg[0])}
      ${radio('evest', EV_EST, EV.seg[1])}
      ${radio('evyears', EV_YEARS, EV.years)}
    </div>
    ${facts}
    ${empty}
    ${ser || ownAny ? `${legend}
    <div class="ev-chart" id="evChart" tabindex="0" role="img" aria-label="Gráfico del precio del m² de departamentos ${esc(evSegName(EV.seg))} por trimestre. Los valores están en la tabla de abajo."></div>` : ''}
    ${evTable()}
    <h3>Cómo leer el gráfico</h3>
    <ul class="steps">${EV_NOTES.map(n => `<li>${n}</li>`).join('')}</ul>
    ${ser ? `<p class="src">Fuente: Instituto de Estadística y Censos de la Ciudad de Buenos Aires, <a href="${esc(safeUrl(ser.pagina))}" target="_blank" rel="noopener">precio promedio de publicación del m² de departamentos ${esc(evSegName(EV.seg))} en venta, por barrio</a>${EV.data.oficial.fecha ? ` (consultado el ${dmy(EV.data.oficial.fecha)})` : ''}.</p>` : ''}`;
}

function evTable() {
  const ser = evSeries(), sel = evSel();
  if (!ser && !Object.keys(evOwn()).length) return '';
  const slotOf = new Map(sel.map(([b, s]) => [b, s]));
  const names = ['Ciudad', ...(EV.all ? evBarrios() : sel.map(s => s[0]))];
  const lastQ = ser ? ser.trimestres[ser.trimestres.length - 1] : null;
  const rows = names.map(b => {
    const st = ser ? evStats(ser.barrios[b]) : null;
    const own = evOwnLast(b);
    const late = st && ser.trimestres[st.i] !== lastQ ? ` <small class="dim">(${qShort(ser.trimestres[st.i])})</small>` : '';
    const sw = b === 'Ciudad' ? '<i class="sw s0"></i>' : slotOf.has(b) ? `<i class="sw s${slotOf.get(b) + 1}"></i>` : '<i class="sw none"></i>';
    const label = b === 'Ciudad' ? 'Toda la Ciudad' : esc(b);
    const name = EV.all && b !== 'Ciudad' && !slotOf.has(b) ? `<button class="link" data-evadd="${esc(b)}" title="Sumar al gráfico">${label}</button>` : label;
    return `<tr><th>${sw}${name}</th>
      <td class="num">${st ? `USD ${fmt(st.v)}${late}` : '<span class="dim">sin dato</span>'}</td>
      <td class="num">${st ? evPctTxt(st.y1) : ''}</td><td class="num">${st ? evPctTxt(st.y5) : ''}</td><td class="num">${st ? evPctTxt(st.y10) : ''}</td>
      <td class="num">${own ? `USD ${fmt(own[1])} <small class="dim">${fmt(own[2])} avisos</small>` : '<span class="dim">—</span>'}</td></tr>`;
  }).join('');
  return `<div class="cmp-wrap"><table class="ref ev-t">
      <thead><tr><th>Barrio</th><th class="num">m²${lastQ ? `<br><small>${qShort(lastQ)}</small>` : ''}</th><th class="num">En 1 año</th><th class="num">En 5 años</th><th class="num">En 10 años</th><th class="num">Jacarandá hoy<br><small>tu búsqueda</small></th></tr></thead>
      <tbody>${rows}</tbody></table></div>
    <p><button class="link" data-evall>${EV.all ? 'Mostrar solo los barrios del gráfico' : 'Ver todos los barrios'}</button></p>`;
}

// ---------------------------------------------------------------------------
// Gráfico (SVG dibujado al ancho real del recuadro, para que el texto no se deforme)
// ---------------------------------------------------------------------------
function evTicks(lo, hi, n) {
  const span = hi - lo || 1, mag = 10 ** Math.floor(Math.log10(span / n));
  const step = [1, 2, 2.5, 5, 10].map(m => m * mag).find(s => span / s <= n) || 10 * mag;
  const out = [];
  for (let v = Math.floor(lo / step) * step; v <= hi + step * 0.001; v += step) out.push(Math.round(v));
  if (out[out.length - 1] < hi) out.push(out[out.length - 1] + step);
  return out;
}

function evDraw() {
  const box = $('#evChart');
  if (!box) return;
  const ser = evSeries(), own = evOwn(), sel = evSel();
  const W = Math.max(300, Math.round(box.clientWidth)), H = W < 560 ? 250 : 320, narrow = W < 560;
  const lines = [['Ciudad', -1], ...sel];
  const qs = ser ? ser.trimestres : [];
  const ownDays = [...new Set(lines.flatMap(([b]) => (own[b] || []).map(p => p[0])))].sort();
  const xEnd = Math.max(qs.length ? qX(qs[qs.length - 1]) : 0, ownDays.length ? dayX(ownDays[ownDays.length - 1]) : 0);
  const xFirst = Math.min(qs.length ? qX(qs[0]) : Infinity, ownDays.length ? dayX(ownDays[0]) : Infinity);
  const x0 = EV.years ? Math.max(xFirst, xEnd - EV.years) : xFirst;
  const x1 = xEnd + Math.max(0.15, (xEnd - x0) * 0.015);
  // datos visibles de cada línea
  const data = lines.map(([name, slot]) => ({
    name, slot,
    pts: qs.map((q, i) => ({ x: qX(q), v: ser.barrios[name]?.[i] ?? null, i })).filter(p => p.x >= x0),
    own: (own[name] || []).map(([d, v, n]) => ({ x: dayX(d), v, d, n })).filter(p => p.x >= x0),
  }));
  const vals = data.flatMap(l => [...l.pts.map(p => p.v), ...l.own.map(p => p.v)]).filter(v => v != null);
  if (!vals.length) { box.innerHTML = '<p class="hint ev-none">No hay datos de estos barrios para este tipo de departamento en el período elegido.</p>'; return; }
  const lo = Math.min(...vals), hi = Math.max(...vals), pad = (hi - lo) * 0.08 || 100;
  const ticks = evTicks(Math.max(0, lo - pad), hi + pad, narrow ? 5 : 7);
  const labelW = narrow ? 8 : Math.min(140, 16 + 7 * Math.max(...data.map(l => (l.name === 'Ciudad' ? 6 : l.name.length))));
  const M = { l: 50, r: labelW, t: 24, b: 26 };
  const X = x => M.l + (W - M.l - M.r) * (x - x0) / (x1 - x0);
  const Y = v => M.t + (H - M.t - M.b) * (1 - (v - ticks[0]) / (ticks[ticks.length - 1] - ticks[0]));
  const color = slot => `var(--ev${slot + 1})`;
  // ejes y grilla
  const span = x1 - x0, ystep = span <= 6 ? 1 : span <= 12 ? 2 : 4;
  let svg = `<svg width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" aria-hidden="true">`;
  svg += ticks.map(t => `<line class="ev-grid" x1="${M.l}" x2="${W - M.r}" y1="${Y(t).toFixed(1)}" y2="${Y(t).toFixed(1)}"/><text class="ev-ax" x="${M.l - 8}" y="${(Y(t) + 4).toFixed(1)}" text-anchor="end">${fmt(t)}</text>`).join('');
  svg += `<text class="ev-ax" x="${M.l - 8}" y="12" text-anchor="end">USD/m²</text>`;
  svg += `<line class="ev-base" x1="${M.l}" x2="${W - M.r}" y1="${H - M.b}" y2="${H - M.b}"/>`;
  for (let y = Math.ceil(x0); y <= x1; y++) {
    if (y % ystep) continue;
    svg += `<line class="ev-base" x1="${X(y).toFixed(1)}" x2="${X(y).toFixed(1)}" y1="${H - M.b}" y2="${H - M.b + 4}"/><text class="ev-ax" x="${X(y).toFixed(1)}" y="${H - 8}" text-anchor="middle">${y}</text>`;
  }
  // líneas (la Ciudad primero, debajo)
  const ends = [];
  for (const l of data) {
    let d = '', pen = false, single = '';
    l.pts.forEach((p, k) => {
      if (p.v == null) { pen = false; return; }
      d += `${pen ? 'L' : 'M'}${X(p.x).toFixed(1)} ${Y(p.v).toFixed(1)}`;
      if (!pen && (l.pts[k + 1]?.v == null)) single += `<circle cx="${X(p.x).toFixed(1)}" cy="${Y(p.v).toFixed(1)}" r="2.5" fill="${color(l.slot)}"/>`;
      pen = true;
    });
    svg += `<path d="${d}" fill="none" stroke="${color(l.slot)}" stroke-width="2" stroke-linejoin="round" stroke-linecap="round"/>${single}`;
    const last = [...l.pts].reverse().find(p => p.v != null);
    if (l.own.length > 1) svg += `<path d="${l.own.map((p, k) => `${k ? 'L' : 'M'}${X(p.x).toFixed(1)} ${Y(p.v).toFixed(1)}`).join('')}" fill="none" stroke="${color(l.slot)}" stroke-width="2" stroke-dasharray="3 4"/>`;
    if (last) svg += `<circle cx="${X(last.x).toFixed(1)}" cy="${Y(last.v).toFixed(1)}" r="4" fill="${color(l.slot)}" stroke="var(--surface)" stroke-width="2"/>`;
    for (const p of l.own) svg += `<circle cx="${X(p.x).toFixed(1)}" cy="${Y(p.v).toFixed(1)}" r="4" fill="var(--surface)" stroke="${color(l.slot)}" stroke-width="2"/>`;
    const endPt = last || l.own[l.own.length - 1];  // el nombre va al final de la línea del instituto
    if (endPt) ends.push({ y: Y(endPt.v), name: l.name });
  }
  // nombres al final de cada línea, sin que se pisen
  if (!narrow) {
    ends.sort((a, b) => a.y - b.y);
    for (let k = 1; k < ends.length; k++) ends[k].y = Math.max(ends[k].y, ends[k - 1].y + 14);
    const over = ends.length ? ends[ends.length - 1].y - (H - M.b) : 0;
    if (over > 0) for (const e of ends) e.y -= over;
    svg += ends.map(e => `<text class="ev-lab" x="${(W - M.r + 8).toFixed(1)}" y="${(e.y + 4).toFixed(1)}">${esc(e.name)}</text>`).join('');
  }
  svg += `<g class="ev-hover" id="evHover"></g><rect class="ev-hit" x="${M.l}" y="${M.t}" width="${W - M.l - M.r}" height="${H - M.t - M.b}"/></svg>`;
  box.innerHTML = svg + '<div class="ev-tip" id="evTip" hidden></div>';
  // posiciones a las que salta la línea vertical: los trimestres y los días con fotos de Jacarandá
  const cand = qs.map((q, i) => ({ x: qX(q), q, i })).filter(c => c.x >= x0);
  for (const d of ownDays) if (dayX(d) >= x0) cand.push({ x: dayX(d), d });
  cand.sort((a, b) => a.x - b.x);
  EV.cand = cand;
  EV.geo = { X, Y, data, W, H, M, color };
  if (EV.at >= cand.length) EV.at = -1;
}

function evShow(k) {
  const g = $('#evHover'), tip = $('#evTip');
  if (!g || !tip || !EV.geo) return;
  const c = EV.cand[k];
  EV.at = c ? k : -1;
  if (!c) { g.innerHTML = ''; tip.hidden = true; return; }
  const { X, Y, data, W, H, M, color } = EV.geo, ser = evSeries();
  const x = X(c.x);
  const rows = [];
  let marks = `<line class="ev-cross" x1="${x.toFixed(1)}" x2="${x.toFixed(1)}" y1="${M.t}" y2="${H - M.b}"/>`;
  for (const l of data) {
    let v = null, extra = '';
    if (c.q) {
      v = ser.barrios[l.name]?.[c.i] ?? null;
      const prev = ser.barrios[l.name]?.[c.i - 4];
      if (v != null && prev) extra = `${evPctTxt(evPct(v, prev))} en un año`;
    } else {
      const p = l.own.find(o => o.d === c.d);
      if (p) { v = p.v; extra = `${fmt(p.n)} avisos`; }
    }
    if (v == null) continue;
    marks += c.q ? `<circle cx="${x.toFixed(1)}" cy="${Y(v).toFixed(1)}" r="4" fill="${color(l.slot)}" stroke="var(--surface)" stroke-width="2"/>`
      : `<circle cx="${x.toFixed(1)}" cy="${Y(v).toFixed(1)}" r="5" fill="var(--surface)" stroke="${color(l.slot)}" stroke-width="2.5"/>`;
    rows.push({ v, html: `<div class="r"><i class="sw s${l.slot + 1}"></i><span>${l.name === 'Ciudad' ? 'Toda la Ciudad' : esc(l.name)}</span><b>USD ${fmt(v)}</b>${extra ? `<small>${extra}</small>` : ''}</div>` });
  }
  g.innerHTML = marks;
  rows.sort((a, b) => b.v - a.v);
  const title = c.q ? `${qName(c.q)}${ser.provisorios?.includes(c.q) ? ' <small>(provisorio)</small>' : ''}` : `Avisos de Jacarandá, ${dmy(c.d)}`;
  tip.innerHTML = `<div class="t">${title}</div>${rows.map(r => r.html).join('') || '<div class="dim">Sin datos</div>'}`;
  tip.hidden = false;
  const tw = tip.offsetWidth;
  tip.style.left = `${Math.round(x + 14 + tw > W ? x - 14 - tw : x + 14)}px`;
  tip.style.top = `${M.t}px`;
}

function evNearest(px) {
  const { X } = EV.geo || {};
  if (!X) return -1;
  let best = -1, dist = Infinity;
  EV.cand.forEach((c, k) => { const d = Math.abs(X(c.x) - px); if (d < dist) { dist = d; best = k; } });
  return best;
}

function evRefresh() {
  const w = $('#evWrap');
  if (!w) return;
  w.innerHTML = evInner();
  evDraw();
}

// Abre el gráfico con un barrio y un tipo de departamento (desde el detalle de un aviso)
async function openEvol(barrio, seg) {
  await loadEvol();
  evSel();
  if (/^[123][ue]$/.test(seg)) EV.seg = seg;
  if (barrio && !EV.sel.some(s => s[0] === barrio)) {
    if (EV.sel.length >= EV_MAX) EV.sel.shift();  // lleno: deja lugar sacando el que se agregó primero
    evAdd(barrio);
  }
  evSave();
  openHelp('evol');
}

function wireEvol() {
  document.addEventListener('change', e => {
    const t = e.target;
    if (t.name === 'evamb') EV.seg = t.value + EV.seg[1];
    else if (t.name === 'evest') EV.seg = EV.seg[0] + t.value;
    else if (t.name === 'evyears') EV.years = Number(t.value);
    else if (t.id === 'evAdd') { if (!evAdd(t.value)) t.value = ''; } else return;
    evSave();
    evRefresh();
  });
  document.addEventListener('click', e => {
    const del = e.target.closest('[data-evdel]');
    if (del) { evDel(del.dataset.evdel); evRefresh(); return; }
    const add = e.target.closest('[data-evadd]');
    if (add) { if (evAdd(add.dataset.evadd)) evRefresh(); return; }
    if (e.target.closest('[data-evall]')) { EV.all = !EV.all; evRefresh(); return; }
    const open = e.target.closest('[data-evopen]');
    if (open) { const [b, seg] = open.dataset.evopen.split('|'); openEvol(b, seg); }
  });
  document.addEventListener('pointermove', e => {
    const hit = e.target.closest?.('.ev-hit');
    if (!hit) return;
    const r = $('#evChart').getBoundingClientRect();
    const k = evNearest(e.clientX - r.left);
    if (k !== EV.at) evShow(k);
  });
  document.addEventListener('pointerout', e => {
    if (e.target.closest?.('.ev-hit') && !e.relatedTarget?.closest?.('.ev-hover')) evShow(-1);
  });
  // en la fase de captura: Escape primero esconde el recuadro y recién la segunda vez cierra la ayuda
  addEventListener('keydown', e => {
    if (e.target.id !== 'evChart' || !EV.cand.length) return;
    if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
      e.preventDefault();
      const k = EV.at < 0 ? EV.cand.length - 1 : EV.at + (e.key === 'ArrowLeft' ? -1 : 1);
      evShow(Math.max(0, Math.min(EV.cand.length - 1, k)));
    } else if (e.key === 'Escape' && EV.at >= 0) { e.stopPropagation(); evShow(-1); }
  }, true);
  document.addEventListener('focusout', e => { if (e.target.id === 'evChart') evShow(-1); });
  let t = null;
  addEventListener('resize', () => { clearTimeout(t); t = setTimeout(() => { if ($('#evChart')) evDraw(); }, 150); });
}

// ---------------------------------------------------------------------------
// En el detalle de un aviso: cómo viene el m² de su barrio
// ---------------------------------------------------------------------------
function evSegOf(x) {
  if (!x.am) return null;
  const amb = Math.min(3, x.am);
  return `${amb}${x.an === 0 || enObra(x) ? 'e' : 'u'}`;
}

function evTrendHTML(x) {
  const seg = evSegOf(x), ser = evSeries(seg || '');
  if (!seg || !ser || !x.b) return '';
  const st = evStats(ser.barrios[x.b]);
  if (!st) return '';
  const q = ser.trimestres[st.i];
  const src = `<p><button class="link" data-evopen="${esc(x.b)}|${seg}">Ver la evolución en un gráfico</button></p>
    <p class="hint">Fuente: Instituto de Estadística y Censos de la Ciudad (promedio de los precios publicados).</p>`;
  // Sin datos en los últimos dos años (pocos avisos): no se compara con un promedio viejo
  if (ser.trimestres.length - 1 - st.i >= 8) {
    return `<h3>El m² del barrio en el tiempo</h3>
      <p>El instituto no tiene datos recientes del m² de los departamentos ${esc(evSegName(seg))} en ${esc(x.b)}: el último es del ${qName(q)} (USD ${fmt(st.v)}) y después hubo pocos avisos para calcularlo.</p>${src}`;
  }
  const dir = p => (p == null ? null : Math.abs(p) < 0.5 ? 0 : Math.sign(p));  // mismo redondeo que la tabla
  const verb = p => (dir(p) ? `${p > 0 ? 'subió' : 'bajó'} ${Math.abs(Math.round(p))} %` : 'casi no cambió');
  const changes = [];
  if (st.y1 != null) changes.push(`${verb(st.y1)} en un año`);
  if (st.y5 != null) {
    const same = st.y1 != null && dir(st.y1) && dir(st.y1) === dir(st.y5);  // "subió 2 % en un año y 3 % en cinco"
    changes.push(same ? `${Math.abs(Math.round(st.y5))} % en cinco` : `${verb(st.y5)} en cinco años`);
  }
  const own = totalPrice(x) && x.sc ? totalPrice(x) / x.sc : null;
  const diff = own ? evPct(own, st.v) : null;
  return `<h3>El m² del barrio en el tiempo</h3>
    <p>En ${esc(x.b)}, el m² de los departamentos ${esc(evSegName(seg))}${x.am > 3 ? ' (la serie más parecida)' : ''} se publicaba a <b>USD ${fmt(st.v)}</b> en el ${qName(q)}${ser.provisorios?.includes(q) ? ' (dato provisorio)' : ''}${changes.length ? `: ${changes.join(' y ')}` : ''}.
      ${diff != null ? `Este departamento pide USD ${fmt(own)} por m² cubierto, ${Math.abs(diff) < 3 ? 'parecido al promedio' : `un ${Math.abs(Math.round(diff))} % ${diff > 0 ? 'más' : 'menos'} que el promedio`}.` : ''}</p>
    ${src}`;
}

async function fillTrend(x) {
  await loadEvol();
  const el = $('#dTrend');
  if (!el || S.selected !== x.id) return;
  const html = evTrendHTML(x);
  if (html) { el.innerHTML = html; el.hidden = false; }
}
