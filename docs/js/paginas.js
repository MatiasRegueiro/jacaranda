'use strict';
// Las páginas que se abren sin entrar: el crédito hipotecario, los gastos de compra y de venta, el precio del m² y la
// ayuda. No usan la sesión ni el token (no tocan nada privado): el dólar y la UVA del día los piden a dolarapi.com y
// al Banco Central; lo que cambia cada persona queda solo en este navegador. Usa comun.js y, según la página,
// calculadoras.js, credito.js, precios.js y guias.js (cada página carga los suyos).

const PAGINA = document.documentElement.dataset.pagina || '';
const consulta = new URLSearchParams(location.search);
const numeroDe = k => { const v = Number(consulta.get(k)); return Number.isFinite(v) && v > 0 ? v : null; };

// ----------------------------------------------------------------------------
// El dólar MEP y la UVA de hoy. Si no responden en unos segundos, las calculadoras usan sus valores de referencia (y
// se pueden cambiar a mano).
// ----------------------------------------------------------------------------
const pedirJSON = url => fetch(url, { credentials: 'omit', referrerPolicy: 'no-referrer', signal: AbortSignal.timeout(6000) })
  .then(r => (r.ok ? r.json() : Promise.reject(new Error(`${url}: ${r.status}`))));

const isoDe = d => d.toISOString().slice(0, 10);

async function uvaDeHoy() {
  const hoy = new Date(), desde = new Date(hoy - 12 * 86400000);
  try {
    const j = await pedirJSON(`https://api.bcra.gob.ar/estadisticas/v4.0/monetarias/31?desde=${isoDe(desde)}&hasta=${isoDe(hoy)}`);
    const d = j?.results?.[0]?.detalle?.[0];
    if (d?.valor > 0) return { valor: Number(d.valor), fecha: d.fecha };
  } catch (e) {
    // el Banco Central no respondió: la misma serie, de ArgentinaDatos
  }
  const serie = await pedirJSON('https://api.argentinadatos.com/v1/finanzas/indices/uva');
  const u = Array.isArray(serie) ? serie.filter(x => x?.fecha <= isoDe(hoy)).at(-1) : null;
  return u?.valor > 0 ? { valor: Number(u.valor), fecha: u.fecha } : null;
}

async function diaPublico({ uva = false } = {}) {
  const [dolar, u] = await Promise.allSettled([pedirJSON('https://dolarapi.com/v1/dolares/bolsa'), uva ? uvaDeHoy() : null]);
  const d = dolar.status === 'fulfilled' ? dolar.value : null;
  if (d?.venta > 0) {
    DIA.dolar = { venta: Number(d.venta), fecha: d.fechaActualizacion };
    DIA.fuente = `el MEP de hoy${d.fechaActualizacion ? ` (${dmy(d.fechaActualizacion)})` : ''}, según DolarApi`;
  }
  if (u.status === 'fulfilled' && u.value) DIA.uva = u.value;
}

// ----------------------------------------------------------------------------
// Los enlaces entre temas: a otra página abierta, a una guía o, si el tema necesita tus datos, al buscador
// ----------------------------------------------------------------------------
function urlDelTema(id) {
  if (PAGINAS_ABIERTAS[id]) return SITIO + PAGINAS_ABIERTAS[id];
  if (GUIAS[id]) return `${SITIO}ayuda/#${id}`;
  return `${SITIO}buscar/?ayuda=${encodeURIComponent(id)}`;
}

// «Simular un crédito» (credito.js y la calculadora de gastos): la página del crédito con ese precio
function irACredito(precio, m2, where) {
  const q = new URLSearchParams({ precio: Math.round(precio || 0) });
  if (m2) q.set('m2', m2);
  if (where) q.set('donde', where);
  location.href = `${SITIO}creditos-hipotecarios/?${q}`;
}

function wireEnlaces() {
  document.addEventListener('click', e => {
    const h = e.target.closest('[data-help]');
    if (h && !h.closest('.help-nav')) {
      e.preventDefault();
      location.href = urlDelTema(h.dataset.help);
      return;
    }
    if (e.target.closest('[data-tour]')) { location.href = `${SITIO}buscar/`; return; }
    const gl = e.target.closest('[data-gl]');  // las letras del glosario
    if (gl) { $(`#gl-${gl.dataset.gl}`)?.scrollIntoView({ block: 'start', behavior: 'smooth' }); return; }
    const c = e.target.closest('[data-credito]');
    if (c && PAGINA !== 'credito') {
      const [, m2, where] = c.dataset.credito.split('|');
      irACredito(Number($('#calcPrice')?.value) || Number(c.dataset.credito.split('|')[0]), Number(m2) || null, where);
    }
  });
}

// ----------------------------------------------------------------------------
// Cada página
// ----------------------------------------------------------------------------
const donde = () => { const d = consulta.get('donde'); if (d === 'caba' || d === 'pba') LUGAR.where = d; };

const PAGINAS = {
  async credito(caja) {
    await Promise.all([loadCreditos(), diaPublico({ uva: true })]);
    donde();
    CR.precio = numeroDe('precio') || CR.precio;
    CR.m2 = numeroDe('m2');
    caja.innerHTML = creditoHTML();
    updateCredito();
    wireCredito();
  },
  async compra(caja) {
    await diaPublico();
    donde();
    caja.innerHTML = calcHTML(numeroDe('precio') || 100000);
    updateCalc();
    wireCalc();
  },
  async venta(caja) {
    await diaPublico();
    donde();
    caja.innerHTML = ventaHTML(numeroDe('precio') || 100000);
    updateVenta();
    wireVenta();
  },
  async precios(caja) {
    await loadM2Ref();
    const dibujar = () => { caja.innerHTML = `<div class="help-body wide">${helpM2(null)}</div>`; };
    dibujar();
    wirePrecios(dibujar);
  },
  async ayuda(caja) {
    // los temas de la ayuda: las guías se leen acá; los demás tienen su página o están en el buscador
    const grupos = HELP_GROUPS.map(([g, temas]) => `<div class="help-group" role="group" aria-label="${esc(g)}"><span class="help-gt">${esc(g)}</span>${temas.map(([id, t]) => (GUIAS[id]
      ? `<a role="tab" href="#${id}" data-guia="${id}">${esc(t)}</a>`
      : `<a href="${esc(urlDelTema(id))}">${esc(t)}${PAGINAS_ABIERTAS[id] ? '' : ' <small>(en el buscador)</small>'}</a>`)).join('')}</div>`).join('');
    caja.innerHTML = `<div class="help pub-help">
      <nav class="help-nav" role="tablist" aria-label="Temas de la ayuda">${grupos}</nav>
      <div class="help-body" id="helpBody" tabindex="-1"></div>
    </div>`;
    const mostrar = () => {
      const id = GUIAS[location.hash.slice(1)] ? location.hash.slice(1) : 'visita';
      $$('.help-nav [data-guia]').forEach(a => a.setAttribute('aria-selected', a.dataset.guia === id));
      const titulo = HELP_GROUPS.flatMap(([, t]) => t).find(([k]) => k === id)?.[1] || 'Ayuda';
      document.title = `${titulo} · Ayuda · Jacarandá`;
      $('#helpBody').innerHTML = `<h2 class="pub-tema">${esc(titulo)}</h2>${GUIAS[id]()}`;
    };
    addEventListener('hashchange', () => { mostrar(); $('#helpBody').focus({ preventScroll: true }); });
    mostrar();
  },
};

async function abrirPagina() {
  const caja = $('#herramienta');
  wireEnlaces();
  try {
    await PAGINAS[PAGINA](caja);
  } catch (e) {
    caja.innerHTML = `<div class="empty"><h3>No se pudo armar la página</h3><p>${esc(e.message)}. Probá recargarla.</p></div>`;
  }
}

abrirPagina();
