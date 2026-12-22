'use strict';
// La página /donde-me-alcanza/: con un presupuesto, en qué barrios entra un departamento de tantos ambientes y metros.
// Los precios los elige cada uno: los de referencia (el promedio del instituto para ese tipo de departamento o, si no
// hay, la mediana del informe de mercado) o, si entró, los avisos que juntó Jacarandá.

// Lo que se eligió: del link, de la última vez o lo habitual. metros: los cubiertos que hacen falta
const METROS = { 1: 28, 2: 40, 3: 60 };
const D = { presupuesto: 100000, ambientes: 2, metros: METROS[2], estado: 'u', gastos: true, fuente: 'referencia' };
const D_LINK = { presupuesto: 'presupuesto', ambientes: 'ambientes', metros: 'metros', estado: 'estado', gastos: 'con-gastos', fuente: 'precios' };
const AMB_NOMBRE = { 1: 'un monoambiente', 2: 'un 2 ambientes', 3: 'un 3 ambientes' };
let AVISOS = null;  // los departamentos de tu búsqueda, si entraste

function leerPedido() {
  let guardado = {};
  try { guardado = JSON.parse(store('dondeMeAlcanza') || '{}'); } catch (e) { /* lo de una versión anterior */ }
  const v = k => consulta.get(D_LINK[k]) ?? guardado[k], n = (k, min, max) => { const x = Number(v(k)); return x >= min && x <= max ? Math.round(x) : D[k]; };
  D.presupuesto = n('presupuesto', 10000, 5e6);
  D.ambientes = n('ambientes', 1, 3);
  D.metros = v('metros') ? n('metros', 15, 300) : METROS[D.ambientes];
  if (['u', 'e'].includes(v('estado'))) D.estado = v('estado');
  if (v('gastos') != null) D.gastos = !['false', '0'].includes(String(v('gastos')));
  if (['referencia', 'avisos'].includes(v('fuente'))) D.fuente = v('fuente');
}

// Cuánto queda para el departamento: el presupuesto menos los gastos de compra (que dependen del precio)
function paraElDepto(total, conGastos) {
  if (!conGastos) return total;
  let lo = total * 0.7, hi = total;
  const P = gastosParams();
  for (let i = 0; i < 30; i++) { const p = (lo + hi) / 2; if (p + calcGastos(p, P, 'caba').total > total) hi = p; else lo = p; }
  return Math.floor(lo);
}

// USD por m² de ese tipo en el barrio: { m2, viene: 'instituto' o 'informe' }, o null
function precioDeReferencia(barrio) {
  const ser = evSeries(`${D.ambientes}${D.estado}`), st = evStats(ser?.barrios[barrio]);
  if (st && ser.trimestres.length - 1 - st.i <= 4) return { m2: st.v, viene: 'instituto' };
  const r = M2.ref.barrios.find(x => x.barrio === barrio);
  return r?.m2 ? { m2: r.m2, viene: 'informe' } : null;
}

// Los avisos de ese tipo que entran, por barrio
const sirve = (x, neto) => !x.gn && !x.alq && x.p && !(x.aq && !x.aq[1]) && x.p <= neto && (D.ambientes === 3 ? x.am === 3 : x.am === D.ambientes) && (x.sc || x.st || 0) >= D.metros && (D.estado === 'e' ? x.an === 0 : x.an !== 0);

// Cada barrio con su resultado: { nombre, clase, metros, m2, n }
function resultados(neto) {
  if (D.fuente === 'avisos') {
    const cuantos = new Map();
    for (const x of AVISOS) if (sirve(x, neto)) cuantos.set(x.b, (cuantos.get(x.b) || 0) + 1);
    return BARRIOS.lista.map(({ nombre }) => { const n = cuantos.get(nombre) || 0; return { nombre, n, clase: n >= 10 ? 'si' : n ? 'justo' : 'no' }; }).sort((a, b) => b.n - a.n || a.nombre.localeCompare(b.nombre, 'es'));
  }
  return BARRIOS.lista.map(({ nombre }) => {
    const r = precioDeReferencia(nombre);
    if (!r) return { nombre, clase: 'sin', metros: null };
    const metros = Math.floor(neto / r.m2);
    return { nombre, ...r, metros, clase: metros >= D.metros ? 'si' : metros >= D.metros * 0.9 ? 'justo' : 'no' };
  }).sort((a, b) => (b.metros ?? -1) - (a.metros ?? -1) || a.nombre.localeCompare(b.nombre, 'es'));
}

const linkAlBuscador = (barrio, neto) => `/buscar/?${new URLSearchParams({ barrio, precio: `-${neto}`, ambientes: `${D.ambientes}-${D.ambientes}`, cubierta: `${D.metros}-`, ...(D.estado === 'e' ? { anios: '0-0' } : {}) })}`;
const queBusca = () => `${AMB_NOMBRE[D.ambientes]} ${D.estado === 'e' ? 'a estrenar' : 'usado'} de ${fmt(D.metros)} m² cubiertos`;

function salidaHTML() {
  const neto = paraElDepto(D.presupuesto, D.gastos), rs = resultados(neto), avisos = D.fuente === 'avisos';
  const si = rs.filter(r => r.clase === 'si' || (avisos && r.n)).length, justo = avisos ? 0 : rs.filter(r => r.clase === 'justo').length;
  const total = avisos ? rs.reduce((s, r) => s + r.n, 0) : 0;
  const resumen = avisos ? (total ? `Hay <b>${total === 1 ? 'un aviso' : `${fmt(total)} avisos`}</b> de ${queBusca()} o más, en <b>${si === 1 ? 'un barrio' : `${si} barrios`}</b>.` : `En tu búsqueda no hay avisos de ${queBusca()} por ese precio.`)
    : si ? `Te alcanza para ${queBusca()} en <b>${si === 1 ? 'un barrio' : `${si} barrios`}</b>${justo ? ` y estás cerca en ${justo === 1 ? 'otro' : `otros ${justo}`}` : ''}.`
      : `Con los precios de hoy no alcanza para ${queBusca()} en ningún barrio${justo ? `, aunque en ${justo === 1 ? 'uno' : justo} estás cerca` : ''}. Probá con menos metros.`;
  const tip = r => (avisos ? (r.n ? `${fmt(r.n)} ${r.n === 1 ? 'aviso' : 'avisos'}` : 'Ningún aviso') : r.m2 ? `Te alcanza para ${fmt(r.metros)} m²<br>USD ${fmt(r.m2)} por m²` : 'Sin dato');
  const de = new Map(rs.map(r => [r.nombre, r])), conSesion = !!AVISOS;
  const filas = rs.filter(r => !avisos || r.n).map(r => `<tr><th>${linkBarrio(r.nombre)}${r.viene === 'informe' ? ' <small class="dim">*</small>' : ''}</th>
      ${avisos ? `<td class="num">${fmt(r.n)}</td>` : `<td class="num"><span class="alcanza ${r.clase}">${r.metros == null ? 'sin dato' : `${fmt(r.metros)} m²`}</span></td><td class="num">${r.m2 ? fmt(r.m2) : '—'}</td><td class="num">${r.m2 ? fmt(r.m2 * D.metros) : '—'}</td>`}
      ${conSesion ? `<td class="num"><a href="${linkAlBuscador(r.nombre, neto)}">Ver</a></td>` : ''}</tr>`).join('');
  const refs = avisos ? [['si', '10 avisos o más'], ['justo', 'De 1 a 9'], ['no', 'Ninguno']] : [['si', 'Te alcanza'], ['justo', `Cerca: hasta un 10 % menos de metros`], ['no', 'No alcanza'], ...(rs.some(r => r.clase === 'sin') ? [['sin', 'Sin dato']] : [])];
  return `<p class="alcanza-res">${resumen}</p>
    ${D.gastos ? `<p class="hint">De los USD ${fmt(D.presupuesto)}, unos USD ${fmt(D.presupuesto - neto)} se van en <a href="/gastos/compra/?precio=${neto}">gastos de compra</a>: quedan USD ${fmt(neto)} para el departamento.</p>` : ''}
    <div class="mb-caja">${mapaBarriosHTML(n => ({ clase: `a-${de.get(n).clase}`, tip: tip(de.get(n)) }), { titulo: 'En qué barrios te alcanza' })}
      <div>${refsBarrios(refs.map(([c, t]) => [`a-${c}`, t]))}
        <div class="alcanza-tabla"><table class="ref m2t"><thead><tr><th>Barrio</th>${avisos ? '<th class="num">Avisos</th>' : `<th class="num">Te alcanza para</th><th class="num">USD/m²</th><th class="num">${fmt(D.metros)} m² cuestan</th>`}${conSesion ? '<th class="num">Buscador</th>' : ''}</tr></thead><tbody>${filas}</tbody></table></div></div></div>
    <h2>De dónde salen los precios</h2>
    ${avisos ? `<p>De los avisos que juntó Jacarandá, con el precio, los ambientes y los metros que dice cada uno. Solo entran los del <a href="/ajustes/#busqueda">rango de precios</a> que se busca.</p>`
    : `<p>Del promedio publicado para ${D.ambientes === 1 ? 'los monoambientes' : `los de ${D.ambientes} ambientes`} ${D.estado === 'e' ? 'a estrenar' : 'usados'} de cada barrio, del Instituto de Estadística y Censos de la Ciudad (${qName(evSeries(`${D.ambientes}${D.estado}`).trimestres.at(-1))}). Los que tienen * no llegan a tener un promedio: ahí va la mediana de todos los departamentos del barrio, de ${esc(M2.ref.fuente)} (${esc(M2.ref.fecha)}).</p>
      <p>Son promedios: en cada barrio hay departamentos más baratos y más caros. Y son precios publicados: las ventas se cierran, en mediana, un ${dec(Math.abs(M2.ref.caba.cierre))} % por debajo.</p>`}
    ${conSesion ? '' : '<p class="hint">Si tenés cuenta, <a href="/">entrá</a> para calcularlo también con los avisos que junta Jacarandá.</p>'}`;
}

const opciones = (name, lista) => `<div class="radios" role="radiogroup">${lista.map(([v, l]) => `<label><input type="radio" name="${name}" value="${v}"${String(D[name]) === String(v) ? ' checked' : ''}><span class="chip">${l}</span></label>`).join('')}</div>`;
const formHTML = () => `<form class="alcanza-form" id="alcanza">
    <label class="f">Tu presupuesto (USD)<input type="text" inputmode="numeric" name="presupuesto" value="${fmt(D.presupuesto)}" autocomplete="off"></label>
    <div class="f"><span>Ambientes</span>${opciones('ambientes', [[1, '1'], [2, '2'], [3, '3']])}</div>
    <label class="f">Metros cubiertos, desde<input type="text" inputmode="numeric" name="metros" value="${D.metros}" autocomplete="off"></label>
    <div class="f"><span>Estado</span>${opciones('estado', [['u', 'Usado'], ['e', 'A estrenar']])}</div>
    ${AVISOS ? `<div class="f"><span>Con los precios de</span>${opciones('fuente', [['referencia', 'Referencia'], ['avisos', 'Avisos de Jacarandá']])}</div>` : ''}
    <label class="toggle"><input type="checkbox" name="gastos"${D.gastos ? ' checked' : ''}> El presupuesto incluye los gastos de compra</label>
  </form>`;

function cambio(e) {
  const { name, value, checked } = e.target, n = Number(value.replace(/\D/g, ''));
  if (name === 'presupuesto') { if (!(n >= 10000)) return; D.presupuesto = Math.min(n, 5e6); }
  else if (name === 'metros') { if (!(n >= 15)) return; D.metros = Math.min(n, 300); }
  else if (name === 'ambientes') { D.ambientes = n; D.metros = METROS[n]; $('[name=metros]').value = METROS[n]; }
  else if (name === 'gastos') D.gastos = checked;
  else D[name] = value;
  store('dondeMeAlcanza', JSON.stringify(D));
  const q = new URLSearchParams(Object.entries(D).map(([k, v]) => [D_LINK[k], k === 'gastos' ? Number(v) : v]));
  history.replaceState(null, '', `?${q}`);
  $('#alcanzaRes').innerHTML = salidaHTML();
}

abrirPagina(async caja => {
  await Promise.all([loadM2Ref(), loadEvol(), cargarBarrios(), diaPublico()]);
  leerPedido();
  const pedia = D.fuente;
  D.fuente = 'referencia';
  const dibujar = () => { caja.innerHTML = `<div class="help-body wide">${formHTML()}<div id="alcanzaRes" aria-live="polite">${salidaHTML()}</div></div>`; };
  dibujar();
  caja.addEventListener('input', debounce(e => cambio(e), 250));
  caja.addEventListener('change', e => { if (e.target.name === 'presupuesto') e.target.value = fmt(D.presupuesto); });
  caja.addEventListener('submit', e => e.preventDefault());
  if (!(await window.Jacaranda.listo)) return;
  AVISOS = (await window.Jacaranda.datos.lista()).items;
  D.fuente = pedia;
  dibujar();
});
