'use strict';
// Para las calculadoras fuera del buscador: el dólar y la UVA del día, y lo que pide el link (?precio=, ?m2=, ?donde=).

const numeroDe = k => { const v = Number(consulta.get(k)); return Number.isFinite(v) && v > 0 ? v : null; };
const dondeDelLink = () => { const d = consulta.get('donde'); if (d === 'caba' || d === 'pba') LUGAR.where = d; };

// ----------------------------------------------------------------------------
// El dólar MEP y la UVA de hoy. Si no responden en unos segundos, las calculadoras usan sus valores de referencia (y
// se pueden cambiar a mano).
// ----------------------------------------------------------------------------
const pedirJSON = url => fetch(url, { credentials: 'omit', referrerPolicy: 'no-referrer', signal: AbortSignal.timeout(3000) })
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

// «Simular un crédito» (credito.js y la calculadora de gastos): la página del crédito con ese precio
function irACredito(precio, m2, where) {
  const q = new URLSearchParams({ precio: Math.round(precio || 0) });
  if (m2) q.set('m2', m2);
  if (where) q.set('donde', where);
  location.href = `/creditos-hipotecarios/?${q}`;
}
