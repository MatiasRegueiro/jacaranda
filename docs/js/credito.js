'use strict';
// Simulador de crédito hipotecario UVA: compara los bancos con los datos de creditos-uva.json, la UVA del día
// (Banco Central) y el dólar (DIA, en comun.js). Usa comun.js y calcGastos de calculadoras.js; lo usan el
// buscador (desde una ficha) y la página /creditos-hipotecarios/.

const CR = { data: null, bank: '', precio: 100000, m2: null };
const CR_DEF = { pct: 70, plazo: 20, ingreso: 0, sueldo: '', unica: true, brecha: 0, gastosCred: 1 };
const CR_YEARS = [0, 1, 2, 3, 5, 10, 15, 20, 25];
const CR_BRECHA = [[5, 'suben 5 puntos más que la inflación'], [0, 'suben igual que la inflación'], [-5, 'suben 5 puntos menos'], [-10, 'suben 10 puntos menos'], [-20, 'suben 20 puntos menos']];

async function loadCreditos() {
  if (!CR.data) CR.data = await fetch(SITIO + 'datos/creditos-uva.json').then(r => r.json()).catch(() => ({ bancos: [], fuentes: [] }));
  return CR.data;
}

const pesos = v => `$\u00a0${fmt(v)}`;  // (con un espacio que no se corta)
const dec2 = v => Number(v).toLocaleString('es-AR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

// Lo que la persona cambió (el precio y la superficie vienen de cada aviso y no se guardan)
const crOwn = () => leerValores('credito');
function crAuto() {
  const u = DIA.uva || {}, ref = CR.data || {};
  return {
    dolar: Math.round(DIA.dolar?.venta || GASTOS_DEF.dolar),
    uva: u.valor || ref.uva_ref?.valor || 2261.23,
    uvaFecha: u.fecha || ref.uva_ref?.fecha,
    inflacion: u.inflacion ?? u.anual ?? ref.inflacion_ref?.valor ?? 30,
    inflacionDe: u.inflacion != null ? dmy(u.inflacion_fecha) : ref.inflacion_ref?.fecha,
  };
}
function crParams() { return Object.assign({}, CR_DEF, crAuto(), crOwn(), { precio: CR.precio, m2: CR.m2, where: LUGAR.where }); }

// Cuota de un préstamo francés: monto en UVA, tasa nominal anual (%) y meses
function cuotaFrances(monto, tna, n) {
  const i = tna / 100 / 12;
  return i ? monto * i / (1 - (1 + i) ** -n) : monto / n;
}
// Lo que se puede pedir para una cuota dada
const montoPara = (cuota, tna, n) => { const i = tna / 100 / 12; return i ? cuota * (1 - (1 + i) ** -n) / i : cuota * n; };
// Lo que se debe (en UVA) después de pagar m cuotas
const saldo = (monto, cuota, tna, m) => { const i = tna / 100 / 12; return i ? monto * (1 + i) ** m - cuota * ((1 + i) ** m - 1) / i : monto - cuota * m; };

const crBankKey = b => b.id.split('-')[0];  // "ciudad-pv" y "ciudad" son el mismo banco

// El CFT (efectivo anual, en UVA: la tasa más los seguros, el IVA y las comisiones) como tasa nominal, para calcular la cuota
const cftNominal = cft => ((1 + cft / 100) ** (1 / 12) - 1) * 1200;

// Por qué no le toca una de las tasas de un banco: [[qué, el motivo]]
function crMotivos(b, c, P, mine) {
  const m = [];
  if (c.sueldo && !mine) m.push(['sueldo', `no cobrás el sueldo en el ${b.banco}`]);
  if (c.unica && !P.unica) m.push(['unica', 'no es tu vivienda única']);
  if (c.max_valor_uva && P.precio * P.dolar / P.uva > c.max_valor_uva) m.push(['valor', `vale más de USD ${fmt(c.max_valor_uva * P.uva / P.dolar)} (${fmt(c.max_valor_uva)} UVA)`]);
  return m;
}

// Un banco con los datos de la persona: qué tasa le toca, cuánto presta, la cuota y si le dan el crédito. b.casos: sus
// tasas, de la mejor a la peor, y para quién es cada una (con el sueldo en el banco, para vivienda única, hasta qué valor).
// status: "ok" (entra), "cond" (entra con una condición), "no" (no entra) o "falta" (sin ingresos no se sabe).
function crBank(b, P) {
  const notes = [], blocks = [], conds = [], mine = P.sueldo === crBankKey(b);
  const casos = b.casos.map(c => ({ c, m: crMotivos(b, c, P, mine) }));
  // la primera que cumple; si no, la que solo pide pasar el sueldo
  const va = casos.find(x => !x.m.length), pasando = casos.find(x => x.m.every(([k]) => k === 'sueldo')), { c, m } = va || pasando || casos[0];
  if (!va && pasando) conds.push(`Hay que cobrar el sueldo en el ${b.banco}`);
  if (!va && !pasando) for (const [k, por] of m) if (k !== 'sueldo') blocks.push(k === 'unica' ? b.otra || 'Solo para vivienda única' : conMayuscula(por));
  if (va && c.tna > casos[0].c.tna) notes.push(`Te toca la tasa de ${dec(c.tna)} % porque ${listY(casos[0].m.map(x => x[1]))}; si no, sería ${dec(casos[0].c.tna)} %.`);
  if (va && c.pide && !mine) conds.push(c.pide);
  const tope = c.tope ?? b.tope, ingresoMin = c.ingreso_min ?? b.ingreso_min ?? 0, tna = c.tna;
  if (b.donde && b.donde !== P.where) blocks.push(b.donde === 'pba' ? 'Solo para departamentos en la Provincia' : 'Solo para departamentos en la Ciudad');
  if (b.max_m2 && P.m2 && P.m2 > b.max_m2) blocks.push(`Hasta ${b.max_m2} m² cubiertos (este tiene ${fmt(P.m2)})`);
  if (b.max_usd_m2 && P.m2 && P.precio / P.m2 > b.max_usd_m2) blocks.push(`Hasta USD ${fmt(b.max_usd_m2)} por m² (este pide ${fmt(P.precio / P.m2)})`);
  const maximo = c.plazo ?? b.plazo, plazo = Math.min(P.plazo, maximo), n = plazo * 12;
  if (P.plazo > maximo) notes.push(`Plazo máximo: ${maximo} años.`);
  const pct = Math.min(P.pct, c.financia);
  if (P.pct > c.financia) notes.push(`Financia hasta el ${c.financia} %: el resto lo tenés que poner vos.`);
  let ars = P.precio * pct / 100 * P.dolar;
  const hasta = Math.min(tope || Infinity, (c.tope_uva || Infinity) * P.uva);
  if (ars > hasta) {
    ars = hasta;
    notes.push(`Presta hasta ${c.tope_uva * P.uva === hasta ? `${fmt(c.tope_uva)} UVA` : pesos(tope)} (USD ${fmt(hasta / P.dolar)}): el resto lo tenés que poner vos.`);
  }
  if (b.minimo && ars < b.minimo) blocks.push(`Presta desde ${pesos(b.minimo)} (USD ${fmt(b.minimo / P.dolar)})`);
  const monto = ars / P.uva, cuota = cuotaFrances(monto, tna, n);
  const cuotaArs = cuota * P.uva, ingresoCuota = cuotaArs / (b.ratio / 100);
  const ingresoNec = Math.max(ingresoCuota, ingresoMin);  // lo que pide la cuota o el mínimo del banco
  if (P.ingreso) {
    if (P.ingreso < ingresoMin) blocks.push(`Pide ingresos de al menos ${pesos(ingresoMin)}`);
    if (cuotaArs > P.ingreso * b.ratio / 100 + 1) {
      const maxUsd = montoPara(P.ingreso * b.ratio / 100 / P.uva, tna, n) * P.uva / P.dolar;
      blocks.push(`La cuota pasa el ${b.ratio} % de tus ingresos: te prestaría hasta USD ${fmt(maxUsd)}`);
    }
  }
  if (b.nota) notes.push(b.nota);
  if (b.max_m2 && !P.m2) notes.push('Poné la superficie para saber si entra.');
  if (b.hasta) notes.push(b.hasta < todayISO() ? `Estas condiciones regían hasta el ${dmy(b.hasta)}: confirmá si siguen.` : `Condiciones vigentes hasta el ${dmy(b.hasta)}.`);
  const status = blocks.length ? 'no' : !P.ingreso ? 'falta' : conds.length ? 'cond' : 'ok';
  return { b, mine, tna, cft: c.cft || null, cuotaCargos: c.cft ? cuotaFrances(monto, cftNominal(c.cft), n) * P.uva : null, plazo, n, pct: ars / P.dolar / P.precio * 100, ars, usd: ars / P.dolar, monto, cuota, cuotaArs, ingresoCuota, ingresoNec, blocks, conds, notes, status };
}

// primero los que no piden nada más, después los que tienen una condición y al final los que no
const crRank = r => (r.blocks.length ? 2 : r.conds.length ? 1 : 0);
const CR_GRUPOS = ['Como estás hoy', 'Si cumplís algo más', 'No te lo darían'];
function crResults(P) {
  const rows = (CR.data.bancos || []).map(b => crBank(b, P));
  // dentro de cada grupo: la tasa más baja, el que presta más y el plazo más largo
  rows.sort((a, b) => (crRank(a) - crRank(b)) || (a.tna - b.tna) || (b.usd - a.usd) || (b.plazo - a.plazo));
  return rows;
}

function creditoHTML() {
  const P = crParams(), A = crAuto();
  const banks = [...new Map((CR.data.bancos || []).map(b => [crBankKey(b), b.banco])).entries()]
    .sort((a, b) => a[1].localeCompare(b[1], 'es'));
  const opt = (v, cur, l) => `<option value="${v}"${String(v) === String(cur) ? ' selected' : ''}>${l}</option>`;
  return `<div class="calc" id="cred">
    <p class="m-lead">Cuánto te prestaría cada banco, cuánto pagarías por mes y cuánto ahorro necesitás. Los créditos UVA se piden en pesos y se ajustan por inflación: la cuota sube todos los meses con la UVA.</p>
    <div class="calc-in">
      <label class="f">Precio del departamento (USD)${enteroHTML('data-cr="precio"', P.precio)}</label>
      <label class="f">Superficie (m²)${enteroHTML('data-cr="m2"', P.m2 || null, 'opcional')}</label>
      ${whereSelect()}
      <label class="f">Cuánto pedís (% del precio)<input type="number" min="5" max="100" step="5" data-cr="pct" value="${P.pct}"></label>
      <label class="f">Plazo<select data-cr="plazo">${[5, 10, 15, 20, 25, 30].map(y => opt(y, P.plazo, `${y} años`)).join('')}</select></label>
      <label class="f">Ingreso neto del hogar ($ por mes)${enteroHTML('data-cr="ingreso"', P.ingreso || null, 'opcional')}</label>
      <label class="f">Cobrás el sueldo en<select data-cr="sueldo">${opt('', P.sueldo, 'Ninguno de estos bancos')}${banks.map(([id, n]) => opt(id, P.sueldo, n)).join('')}</select></label>
      <div class="calc-opts"><label class="toggle"><input type="checkbox" data-cr="unica"${P.unica ? ' checked' : ''}> Va a ser mi única vivienda y voy a vivir ahí</label></div>
    </div>
    <details class="calc-sellos"><summary>Dólar, UVA y supuestos</summary>
      <div class="row-fields">
        <label>Dólar (pesos por USD)${enteroHTML('data-cr="dolar"', P.dolar)}</label>
        <label>UVA hoy ($)<input type="number" min="1" step="0.01" data-cr="uva" value="${P.uva}"></label>
        <label>Inflación por año que suponés (%)<input type="number" min="0" step="1" data-cr="inflacion" value="${P.inflacion}"></label>
        <label>Tus ingresos<select data-cr="brecha">${CR_BRECHA.map(([v, l]) => opt(v, P.brecha, l)).join('')}</select></label>
        <label>Tasación y gastos del banco (% del préstamo)<input type="number" min="0" step="0.1" data-cr="gastosCred" value="${P.gastosCred}"></label>
      </div>
      <p class="hint">UVA: $\u00a0${dec2(A.uva)}${A.uvaFecha ? ` al ${dmy(A.uvaFecha)}` : ''} según el Banco Central; se actualiza sola todos los días. Inflación de los últimos 12 meses: ${dec(A.inflacion)} %${A.inflacionDe ? ` (${esc(A.inflacionDe)})` : ''}. ${DIA.dolar?.venta ? `El dólar es ${esc(DIA.fuente || 'el de la última búsqueda')}.` : 'El dólar es uno de referencia: poné el de hoy.'}</p>
    </details>
    <p><button class="link" id="crReset">Volver a los valores por defecto</button></p>
    <div id="crOut"></div>
    <h2>De dónde salen los datos</h2>
    <ul class="steps">${(CR.data.fuentes || []).map(([what, who, url]) => `<li>${esc(what).replace(/ %/g, '\u00a0%')}: <a href="${esc(safeUrl(url))}" target="_blank" rel="noopener">${esc(who)}</a>.</li>`).join('')}</ul>
    <p class="hint">Es una simulación con las condiciones que informaban los bancos al ${esc(CR.data.fecha || 'fin de 2026')}.${staleHTML(CR.data.fecha || '2026-12-30')} La aprobación depende de cada uno. No es asesoramiento financiero: confirmá las condiciones con el banco antes de decidir.</p>
  </div>`;
}

function crOutHTML() {
  const P = crParams();
  if (!P.precio || !P.uva || !P.dolar) return '<p class="hint">Completá el precio para ver el cálculo.</p>';
  const rows = crResults(P);
  if (!rows.length) return '<p class="hint">No se pudieron leer los datos de los bancos.</p>';
  // el banco del detalle: el que tocaste; si no, el primero de la lista
  const sel = rows.find(r => r.b.id === CR.bank) || rows[0];
  const g = calcGastos(P.precio, { ...gastosParams(), unica: P.unica, dolar: P.dolar }, P.where), gCred = sel.usd * P.gastosCred / 100, anticipo = P.precio - sel.usd;
  const ahorro = anticipo + g.total + gCred;
  const status = r => ({
    ok: '<span class="cr-ok">✓ Entrás</span>',
    cond: `<span class="cr-cond">⚠︎ ${esc(r.conds[0])}</span>`,
    falta: r.conds.length ? `<span class="cr-cond">⚠︎ ${esc(r.conds[0])}</span>` : '',
    no: `<span class="cr-no">✗ ${esc(r.blocks[0])}</span>`,
  })[r.status];
  const more = r => [...(r.status === 'no' ? r.blocks.slice(1) : []), ...(r.status === 'no' ? r.conds : r.conds.slice(1))];
  const table = `<div class="cmp-wrap"><table class="ref cr-t">
      <thead><tr><th>Banco <small>(abre su página)</small></th><th class="num">Tasa<br><small>TNA, más UVA</small></th><th class="num">Plazo</th><th class="num">Te presta</th><th class="num">Primera cuota</th><th class="num">Ingreso necesario</th><th>${P.ingreso ? '¿Entrás?' : 'Condiciones'}</th><th><span class="sr">Ver el detalle</span></th></tr></thead>
      <tbody>${rows.map((r, k) => `${k && crRank(rows[k - 1]) === crRank(r) ? '' : `<tr class="cr-g"><th colspan="8">${CR_GRUPOS[crRank(r)]}</th></tr>`}<tr class="${r === sel ? 'on' : ''} st-${r.status}" data-crrow="${esc(r.b.id)}">
        <th><a href="${esc(safeUrl(r.b.url || ''))}" target="_blank" rel="noopener" title="Abrir la página del crédito del ${esc(r.b.banco)}">${esc(r.b.banco)}</a>${r.b.linea ? `<small>${esc(r.b.linea)}</small>` : ''}${r.mine ? '<small class="cr-mine">Cobrás el sueldo acá</small>' : ''}</th>
        <td class="num" data-t="Tasa">${dec(r.tna)} %${r.cft ? `<small>CFT ${dec(r.cft)} %</small>` : ''}</td><td class="num" data-t="Plazo">${r.plazo} años</td>
        <td class="num" data-t="Te presta">USD ${fmt(r.usd)}<small>${fmt(r.pct)} % del precio</small></td>
        <td class="num" data-t="Primera cuota">${pesos(r.cuotaArs)}</td><td class="num" data-t="Ingreso necesario">${pesos(r.ingresoNec)}<small>${r.ingresoNec > r.ingresoCuota + 1 ? 'mínimo del banco' : `cuota ≤ ${r.b.ratio} %`}</small></td>
        <td class="cr-entra">${status(r)}${more(r).length ? `<small>${more(r).map(esc).join('. ')}.</small>` : ''}</td>
        <td class="cr-ver"><button class="cr-pick" data-crbank="${esc(r.b.id)}" aria-pressed="${r === sel}">${r === sel ? 'En el detalle' : 'Ver detalle'}</button></td></tr>`).join('')}</tbody></table></div>
    <p class="hint">En cada grupo, primero la tasa más baja. El CFT suma los seguros, el IVA y las comisiones: es el que sirve para comparar. ${boton('Ver detalle')} muestra el cálculo abajo.${P.ingreso ? '' : ' <b>Poné tus ingresos</b> para saber en cuáles entrás.'}</p>`;
  // detalle del banco elegido
  const ratio0 = sel.cuotaArs / (P.ingreso || sel.ingresoCuota) * 100;
  const inf = P.inflacion / 100, gap = P.brecha / 100;
  const ing0 = P.ingreso || sel.ingresoCuota;
  const proj = CR_YEARS.filter(k => k < sel.plazo).map(k => {
    const u = P.uva * (1 + inf) ** k, debt = saldo(sel.monto, sel.cuota, sel.tna, 12 * k);
    const ing = ing0 * Math.max(0.1, 1 + inf + gap) ** k;
    return { k, cuota: sel.cuota * u, ing, pct: sel.cuota * u / ing * 100, debtUva: debt };
  });
  const at5 = gap ? null : (() => {  // si los ingresos siguen a la inflación, se muestra qué pasa si quedan 10 puntos atrás
    const k = Math.min(5, sel.plazo - 1);
    return { k, pct: ratio0 * ((1 + inf) / Math.max(0.1, 1 + inf - 0.1)) ** k };
  })();
  const total = sel.cuota * sel.n;
  return `${table}
    <h2 id="crDetail">Detalle: ${esc(sel.b.banco)}${sel.b.linea ? `, ${esc(sel.b.linea.toLowerCase())}` : ''}</h2>
    ${sel.blocks.length ? `<p class="cr-warn">✗ ${sel.blocks.map(esc).join('. ')}.</p>` : ''}
    ${sel.conds.length ? `<p class="cr-condp">⚠︎ ${sel.conds.map(esc).join('. ')}.</p>` : ''}
    ${sel.notes.length ? `<p class="hint">${sel.notes.map(esc).join(' ')}</p>` : ''}
    ${sel.b.url ? `<p><a href="${esc(safeUrl(sel.b.url))}" target="_blank" rel="noopener">Ver las condiciones en la página del ${esc(sel.b.banco)}</a></p>` : ''}
    <div class="facts">
      <div><b>USD ${fmt(sel.usd)}</b><span>te presta: ${pesos(sel.ars)}, que son ${fmt(sel.monto)} UVA</span></div>
      <div><b>${pesos(sel.cuotaArs)}</b><span>la primera cuota (${dec2(sel.cuota)} UVA por mes, durante ${sel.plazo} años)${sel.cuotaCargos ? `. Con seguros y otros cargos, cerca de ${pesos(sel.cuotaCargos)}` : ''}</span></div>
      <div><b>${pesos(sel.ingresoNec)}</b><span>de ingreso neto ${sel.ingresoNec > sel.ingresoCuota + 1 ? 'como mínimo, que es lo que pide el banco' : `para que la cuota no pase el ${sel.b.ratio} %`}${P.ingreso ? `; a vos la cuota te representa el ${fmt(ratio0)} %` : ''}</span></div>
      <div><b>USD ${fmt(ahorro)}</b><span>de ahorro que necesitás</span></div>
    </div>
    <table class="ref calc-t">
      <tbody>
        <tr><th>Lo que no financia el banco</th><td class="num">USD ${fmt(anticipo)}</td></tr>
        <tr><th>Gastos de compra<small>Escribano, sellos, certificados${gastosParams().inmo ? ' y comisión' : ''} (como en la calculadora de gastos).${P.where === 'pba' || !P.unica ? '' : ' La hipoteca de vivienda única no paga sellos.'}</small></th><td class="num">USD ${fmt(g.total)}</td></tr>
        <tr><th>Tasación y gastos del banco<small>${dec(P.gastosCred)} % del préstamo; cambialo en ${boton('Dólar, UVA y supuestos')}.</small></th><td class="num">USD ${fmt(gCred)}</td></tr>
      </tbody>
      <tfoot><tr class="grand"><th>Ahorro necesario</th><td class="num">USD ${fmt(ahorro)}</td></tr></tfoot>
    </table>
    <p class="hint">Falta sumar los honorarios del escribano por la hipoteca, que se firma junto con la escritura: pedíselos en el presupuesto.</p>
    <p>En total vas a pagar ${fmt(total)} UVA: <b>${dec((total / sel.monto).toFixed(2))} veces</b> lo que te prestan, más la inflación del período.</p>
    <h2>Cómo cambia la cuota con los años</h2>
    <p>La cuota está fija en UVA y la UVA sigue a la inflación: en pesos sube todos los meses, pero en plata de hoy es siempre la misma (${pesos(sel.cuotaArs)}). Lo que importa es si tus ingresos acompañan.
      Suponiendo una inflación del ${dec(P.inflacion)}\u00a0% por año y que tus ingresos ${CR_BRECHA.find(b => b[0] === Number(P.brecha))?.[1] || 'suben igual que la inflación'}:</p>
    <div class="cmp-wrap"><table class="ref cr-p">
      <thead><tr><th>Dentro de</th><th class="num">Cuota</th><th class="num cr-ing">${P.ingreso ? 'Tus ingresos' : 'Ingreso necesario'}</th><th class="num">Cuota sobre ingresos</th><th class="num">Lo que debés<br><small>en plata de hoy</small></th></tr></thead>
      <tbody>${proj.map(p => `<tr><th>${p.k ? `${p.k} ${p.k === 1 ? 'año' : 'años'}` : 'Hoy'}</th><td class="num">${pesos(p.cuota)}</td><td class="num cr-ing">${pesos(p.ing)}</td>
        <td class="num${p.pct > sel.b.ratio + 0.5 ? ' cr-hi' : ''}">${fmt(p.pct)} %${p.pct > sel.b.ratio + 0.5 ? ' ▲' : ''}</td><td class="num">${pesos(p.debtUva * P.uva)}<small>${fmt(p.debtUva)} UVA</small></td></tr>`).join('')}</tbody>
    </table></div>
    ${at5 ? `<p class="hint">Si tus ingresos suben 10 puntos menos que la inflación cada año, en ${at5.k} años la cuota pasaría del ${fmt(ratio0)} % al <b>${fmt(at5.pct)} %</b> de lo que ganás. Pasó en 2018 y 2019; por eso conviene no estirarse hasta el máximo que presta el banco.</p>` : ''}
    <h2>Qué preguntarle al banco</h2>
    <ul class="steps">
      <li><b>El CFT:</b> con qué seguros y comisiones se queda la cuota. Si no es tu vivienda única, los intereses pagan IVA y la diferencia es grande.</li>
      <li><b>Cuánto financia de verdad:</b> es un porcentaje del menor valor entre el precio y la tasación que hace el banco.</li>
      <li><b>Qué pasa si dejás de cobrar el sueldo ahí:</b> en varios la tasa sube (en el Hipotecario, 4 puntos).</li>
      <li><b>Si la cuota puede quedar atada a los salarios:</b> el Provincia lo incluye y el Nación lo da con un recargo. Desde mayo de 2024 los demás no están obligados a ofrecer nada si la cuota se aleja de los sueldos.</li>
      <li><b>Cancelar antes:</b> suelen cobrar hasta un 4 % más IVA de lo que adelantás, salvo que haya pasado un cuarto del plazo o 180 días, lo que sea más largo.</li>
      <li><b>La edad:</b> hay que terminar de pagarlo antes de cierta edad (65 años en el BBVA, 85 en el Nación).</li>
    </ul>`;
}

function updateCredito() {
  const out = $('#crOut');
  if (out) out.innerHTML = crOutHTML();
}

function wireCredito() {
  const onInput = e => {
    if (e.target.matches?.('[data-where]') && e.target.closest('#cred')) {  // la línea de la Ciudad entra o no
      LUGAR.where = e.target.value;
      updateCredito();
      return;
    }
    const el = e.target.closest?.('[data-cr]');
    if (!el || !el.closest('#cred')) return;
    const k = el.dataset.cr, v = k === 'sueldo' ? el.value : valorDe(el);
    if (k === 'precio') CR.precio = v;
    else if (k === 'm2') CR.m2 = v || null;
    else {
      const own = crOwn(), def = Object.assign({}, CR_DEF, crAuto());
      if (v === def[k] || (k === 'ingreso' && !v)) delete own[k]; else own[k] = v;
      guardarValores('credito', own);
    }
    if (k === 'sueldo') {  // el detalle pasa al banco donde cobrás (su mejor línea para vos)
      const best = v && crResults(crParams()).find(r => crBankKey(r.b) === v);
      CR.bank = best ? best.b.id : '';
    }
    updateCredito();
  };
  const pick = id => {
    CR.bank = id;
    updateCredito();
    $('#crDetail')?.scrollIntoView({ behavior: desplazar(), block: 'start' });
  };
  document.addEventListener('input', onInput);  // también llega de las casillas y las listas
  document.addEventListener('click', e => {
    const b = e.target.closest('[data-crbank]');
    if (b) { pick(b.dataset.crbank); return; }
    const row = e.target.closest('[data-crrow]');
    if (row && !e.target.closest('a')) { pick(row.dataset.crrow); return; }
    if (e.target.closest('#crReset')) {
      store('credito', '{}');
      CR.bank = '';
      const box = $('#cred');
      box.outerHTML = creditoHTML();
      updateCredito();
      return;
    }
    const c = e.target.closest('[data-credito]');
    if (!c) return;
    const [ps, ms, where] = c.dataset.credito.split('|');
    let p = Number(ps);
    const m = Number(ms) || null;
    if (c.closest('#calc')) p = enteroDe($('#calcPrice')) || p;  // el precio que quedó en la calculadora
    // en el buscador se abre en una ventana; en las páginas abiertas, la página del crédito
    irACredito(Math.round(p || CR.precio), m, where);
  });
}
