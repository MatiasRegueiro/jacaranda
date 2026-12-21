'use strict';
// Simulador de crédito hipotecario UVA: compara los bancos con los datos de creditos-uva.json, la UVA del día
// (Banco Central) y el dólar de la última búsqueda. Usa las utilidades de app/*.js y calcGastos de ayuda.js.

const CR = { data: null, bank: '', precio: 100000, m2: null };
const CR_DEF = { pct: 70, plazo: 20, ingreso: 0, sueldo: '', unica: true, brecha: 0, gastosCred: 1 };
const CR_YEARS = [0, 1, 2, 3, 5, 10, 15, 20, 25];
const CR_BRECHA = [[5, 'suben 5 puntos más que la inflación'], [0, 'suben igual que la inflación'], [-5, 'suben 5 puntos menos'], [-10, 'suben 10 puntos menos'], [-20, 'suben 20 puntos menos']];

async function loadCreditos() {
  if (!CR.data) CR.data = await fetch('datos/creditos-uva.json').then(r => r.json()).catch(() => ({ bancos: [], fuentes: [] }));
  return CR.data;
}

const pesos = v => `$ ${fmt(v)}`;
const dec2 = v => Number(v).toLocaleString('es-AR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

// Lo que la persona cambió (el precio y la superficie vienen de cada aviso y no se guardan)
function crOwn() {
  let own;
  try { own = JSON.parse(store('credito') || '{}') || {}; } catch (e) { own = {}; }
  return own;
}
function crAuto() {
  const u = S.meta?.uva || {}, ref = CR.data || {};
  return {
    dolar: Math.round(S.meta?.dolar?.venta || GASTOS_DEF.dolar),
    uva: u.valor || ref.uva_ref?.valor || 2218.01,
    uvaFecha: u.fecha || ref.uva_ref?.fecha,
    inflacion: u.inflacion ?? u.anual ?? ref.inflacion_ref?.valor ?? 30,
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

// Un banco con los datos de la persona: tasa que le toca, cuánto presta, cuota y si le dan el crédito.
// status: "ok" (entrás), "cond" (entrás con una condición), "no" (no entrás) o "falta" (sin ingresos no se sabe).
function crBank(b, P) {
  const req = b.req || {}, notes = [], blocks = [], conds = [];
  const mine = P.sueldo === crBankKey(b);
  let tna = b.tna;
  // la tasa más baja suele ser para quien cobra el sueldo en el banco
  if (b.tna_sin_sueldo) {
    const why = [];
    if (!mine) why.push(`no cobrás el sueldo en el ${b.banco}`);
    if (req.unica && !P.unica) why.push('no es tu vivienda única');
    if (req.max_valor_uva && P.precio * P.dolar / P.uva > req.max_valor_uva) why.push(`vale más de ${fmt(req.max_valor_uva)} UVA ($ ${fmt(req.max_valor_uva * P.uva)})`);
    if (why.length) {
      tna = b.tna_sin_sueldo;
      notes.push(`Tasa de ${dec(tna)} % porque ${listY(why)}; con el sueldo ahí${req.unica ? ' y para vivienda única' : ''}, ${dec(b.tna)} %.`);
    }
  } else if (!mine && b.solo_sueldo) {
    conds.push(`Hay que cobrar el sueldo en el ${b.banco}`);
  } else if (!mine && b.tasa_con_sueldo) {
    conds.push(`La tasa de ${dec(b.tna)} % es para quien cobra el sueldo ahí; si no, es más alta`);
  } else {
    if (req.unica && !P.unica) blocks.push('Solo para vivienda única');
  }
  if (req.caba && P.where === 'pba') blocks.push('Solo para departamentos en la Ciudad');
  if (req.max_m2 && P.m2 && P.m2 > req.max_m2) blocks.push(`Hasta ${req.max_m2} m² (este tiene ${fmt(P.m2)})`);
  if (req.max_usd_m2 && P.m2 && P.precio / P.m2 > req.max_usd_m2) blocks.push(`Hasta USD ${fmt(req.max_usd_m2)} por m² (este pide ${fmt(P.precio / P.m2)})`);
  if (req.max_m2 && !P.m2) notes.push(`Pide que tenga hasta ${req.max_m2} m² y cueste hasta USD ${fmt(req.max_usd_m2)} por m²: poné la superficie para saber si entra.`);
  const plazo = Math.min(P.plazo, b.plazo), n = plazo * 12;
  if (P.plazo > b.plazo) notes.push(`Plazo máximo: ${b.plazo} años.`);
  const pct = Math.min(P.pct, b.financia);
  if (P.pct > b.financia) notes.push(`Financia hasta el ${b.financia} %: el resto lo tenés que poner vos.`);
  let ars = P.precio * pct / 100 * P.dolar;
  if (b.tope && ars > b.tope) { ars = b.tope; notes.push(`Presta hasta $ ${fmt(b.tope)}: el resto lo tenés que poner vos.`); }
  const monto = ars / P.uva, cuota = cuotaFrances(monto, tna, n);
  const cuotaArs = cuota * P.uva, ingresoCuota = cuotaArs / (b.ratio / 100);
  const ingresoNec = Math.max(ingresoCuota, b.ingreso_min || 0);  // lo que pide la cuota o el mínimo del banco
  if (P.ingreso) {
    if (b.ingreso_min && P.ingreso < b.ingreso_min) blocks.push(`Pide ingresos de al menos ${pesos(b.ingreso_min)}`);
    if (cuotaArs > P.ingreso * b.ratio / 100 + 1) {
      const maxUsd = montoPara(P.ingreso * b.ratio / 100 / P.uva, tna, n) * P.uva / P.dolar;
      blocks.push(`La cuota pasa el ${b.ratio} % de tus ingresos: te prestaría hasta USD ${fmt(maxUsd)}`);
    }
  }
  if (b.nota) notes.push(b.nota);
  const status = blocks.length ? 'no' : !P.ingreso ? 'falta' : conds.length ? 'cond' : 'ok';
  return { b, mine, tna, plazo, n, pct: ars / P.dolar / P.precio * 100, ars, usd: ars / P.dolar, monto, cuota, cuotaArs, ingresoCuota, ingresoNec, blocks, conds, notes, status };
}

// primero los que no piden nada más, después los que tienen una condición y al final los que no
const crRank = r => (r.blocks.length ? 2 : r.conds.length ? 1 : 0);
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
  return `<div class="calc cred" id="cred">
    <p class="m-lead">Cuánto te prestaría cada banco, cuánto pagarías por mes y cuánto ahorro necesitás. Los créditos UVA se piden en pesos y se ajustan por inflación: la cuota sube todos los meses con la UVA.</p>
    <div class="calc-in">
      <label class="f">Precio del departamento (USD)<input type="number" min="0" step="1000" data-cr="precio" value="${Math.round(P.precio)}"></label>
      <label class="f">Superficie (m²)<input type="number" min="0" step="1" data-cr="m2" value="${P.m2 || ''}" placeholder="opcional"></label>
      ${whereSelect()}
      <label class="f">Cuánto pedís (% del precio)<input type="number" min="5" max="100" step="5" data-cr="pct" value="${P.pct}"></label>
      <label class="f">Plazo<select data-cr="plazo">${[5, 10, 15, 20, 25, 30].map(y => opt(y, P.plazo, `${y} años`)).join('')}</select></label>
      <label class="f">Ingreso neto del hogar ($ por mes)<input type="number" min="0" step="10000" data-cr="ingreso" value="${P.ingreso || ''}" placeholder="opcional"></label>
      <label class="f">Cobrás el sueldo en<select data-cr="sueldo">${opt('', P.sueldo, 'Ninguno de estos bancos')}${banks.map(([id, n]) => opt(id, P.sueldo, n)).join('')}</select></label>
      <div class="calc-opts"><label class="toggle"><input type="checkbox" data-cr="unica"${P.unica ? ' checked' : ''}> Va a ser mi única vivienda y voy a vivir ahí</label></div>
    </div>
    <details class="calc-sellos"><summary>Dólar, UVA y supuestos</summary>
      <div class="row-fields">
        <label>Dólar (pesos por USD)<input type="number" min="1" step="1" data-cr="dolar" value="${P.dolar}"></label>
        <label>UVA hoy ($)<input type="number" min="1" step="0.01" data-cr="uva" value="${P.uva}"></label>
        <label>Inflación por año que suponés (%)<input type="number" min="0" step="1" data-cr="inflacion" value="${P.inflacion}"></label>
        <label>Tus ingresos<select data-cr="brecha">${CR_BRECHA.map(([v, l]) => opt(v, P.brecha, l)).join('')}</select></label>
        <label>Tasación y gastos del banco (% del préstamo)<input type="number" min="0" step="0.1" data-cr="gastosCred" value="${P.gastosCred}"></label>
      </div>
      <p class="hint">UVA: ${pesos(A.uva)}${A.uvaFecha ? ` al ${dmy(A.uvaFecha)}` : ''} según el Banco Central; se actualiza sola todos los días. ${S.meta?.uva?.inflacion != null ? `Inflación de los últimos 12 meses: ${dec(S.meta.uva.inflacion)} %${S.meta.uva.inflacion_fecha ? ` (${dmy(S.meta.uva.inflacion_fecha)})` : ''}.` : ''} El dólar es el de la última búsqueda.</p>
    </details>
    <p><button class="link" id="crReset">Volver a los valores por defecto</button></p>
    <div id="crOut"></div>
    <h3>De dónde salen los datos</h3>
    <ul class="steps src-list">${(CR.data.fuentes || []).map(([what, who, url]) => `<li>${esc(what)}: <a href="${esc(safeUrl(url))}" target="_blank" rel="noopener">${esc(who)}</a>.</li>`).join('')}</ul>
    <p class="hint">Es una simulación con las condiciones que publicaba cada banco en ${esc(CR.data.fecha || 'noviembre de 2026')}.${staleHTML(CR.data.fecha || 'noviembre de 2026')} No incluye los seguros de vida e incendio (suelen sumar entre 0,1 % y 0,2 % del saldo por año), el IVA ni otros cargos del costo financiero total (CFT), y la aprobación depende de cada banco. No es asesoramiento financiero: confirmá las condiciones con el banco antes de decidir.</p>
  </div>`;
}

function crOutHTML() {
  const P = crParams();
  if (!P.precio || !P.uva || !P.dolar) return '<p class="hint">Completá el precio para ver el cálculo.</p>';
  const rows = crResults(P);
  if (!rows.length) return '<p class="hint">No se pudieron leer los datos de los bancos.</p>';
  // el banco del detalle: el que tocaste; si no, el primero de la lista
  const sel = rows.find(r => r.b.id === CR.bank) || rows[0];
  const g = calcGastos(P.precio, gastosParams(), P.where), gCred = sel.usd * P.gastosCred / 100, anticipo = P.precio - sel.usd;
  const ahorro = anticipo + g.total + gCred;
  const status = r => ({
    ok: '<span class="cr-ok">✓ Entrás</span>',
    cond: `<span class="cr-cond">⚠︎ ${esc(r.conds[0])}</span>`,
    falta: '<span class="cr-falta">Poné tus ingresos para saberlo</span>',
    no: `<span class="cr-no">✗ ${esc(r.blocks[0])}</span>`,
  })[r.status];
  const more = r => [...(r.status === 'no' ? r.blocks.slice(1) : []), ...(r.status === 'no' || r.status === 'falta' ? r.conds : r.conds.slice(1))];
  const table = `<div class="cmp-wrap"><table class="ref cr-t">
      <thead><tr><th>Banco <small>(abre su página)</small></th><th class="num">Tasa<br><small>TNA + UVA</small></th><th class="num">Plazo</th><th class="num">Te presta</th><th class="num">Primera cuota</th><th class="num">Ingreso necesario</th><th>¿Entrás?</th><th><span class="sr">Ver el detalle</span></th></tr></thead>
      <tbody>${rows.map(r => `<tr class="${r === sel ? 'on' : ''} st-${r.status}" data-crrow="${esc(r.b.id)}">
        <th><a href="${esc(safeUrl(r.b.url || ''))}" target="_blank" rel="noopener" title="Abrir la página del crédito del ${esc(r.b.banco)}">${esc(r.b.banco)}</a>${r.b.linea ? `<small>${esc(r.b.linea)}</small>` : ''}${r.mine ? '<small class="cr-mine">Cobrás el sueldo acá</small>' : ''}</th>
        <td class="num">${dec(r.tna)} %</td><td class="num">${r.plazo} años</td>
        <td class="num">USD ${fmt(r.usd)}<small>${fmt(r.pct)} %</small></td>
        <td class="num">${pesos(r.cuotaArs)}</td><td class="num">${pesos(r.ingresoNec)}<small>${r.ingresoNec > r.ingresoCuota + 1 ? 'mínimo del banco' : `cuota ≤ ${r.b.ratio} %`}</small></td>
        <td>${status(r)}${more(r).length ? `<small>${more(r).map(esc).join('. ')}.</small>` : ''}</td>
        <td><button class="cr-pick" data-crbank="${esc(r.b.id)}" aria-pressed="${r === sel}">${r === sel ? 'En el detalle' : 'Ver detalle'}</button></td></tr>`).join('')}</tbody></table></div>
    <p class="hint">Primero los que te darían el crédito y, entre ellos, la tasa más baja. El nombre del banco abre su página; “Ver detalle” muestra el cálculo abajo.${P.ingreso ? '' : ' <b>Poné tus ingresos</b> para saber en cuáles entrás.'}</p>`;
  // detalle del banco elegido
  const ratio0 = sel.cuotaArs / (P.ingreso || sel.ingresoCuota) * 100;
  const inf = P.inflacion / 100, gap = P.brecha / 100;
  const ing0 = P.ingreso || sel.ingresoCuota;
  const proj = CR_YEARS.filter(k => k < sel.plazo).map(k => {
    const u = P.uva * (1 + inf) ** k, debt = saldo(sel.monto, sel.cuota, sel.tna, 12 * k);
    const ing = ing0 * Math.max(0.1, 1 + inf + gap) ** k;
    return { k, cuota: sel.cuota * u, ing, pct: sel.cuota * u / ing * 100, debt: debt * u, debtUva: debt };
  });
  const at5 = gap ? null : (() => {  // si los ingresos siguen a la inflación, se muestra qué pasa si quedan 10 puntos atrás
    const k = Math.min(5, sel.plazo - 1);
    return { k, pct: ratio0 * ((1 + inf) / Math.max(0.1, 1 + inf - 0.1)) ** k };
  })();
  const total = sel.cuota * sel.n;
  return `${table}
    <h3 id="crDetail">Detalle: ${esc(sel.b.banco)}${sel.b.linea ? `, ${esc(sel.b.linea.toLowerCase())}` : ''}</h3>
    ${sel.blocks.length ? `<p class="cr-warn">✗ ${sel.blocks.map(esc).join('. ')}.</p>` : ''}
    ${sel.conds.length ? `<p class="cr-condp">⚠︎ ${sel.conds.map(esc).join('. ')}.</p>` : ''}
    ${sel.notes.length ? `<p class="hint">${sel.notes.map(esc).join(' ')}</p>` : ''}
    ${sel.b.url ? `<p><a href="${esc(safeUrl(sel.b.url))}" target="_blank" rel="noopener">Ver las condiciones en la página del ${esc(sel.b.banco)}</a></p>` : ''}
    <div class="facts">
      <div><b>USD ${fmt(sel.usd)}</b><span>te presta: ${pesos(sel.ars)}, que son ${fmt(sel.monto)} UVA</span></div>
      <div><b>${pesos(sel.cuotaArs)}</b><span>la primera cuota (${dec2(sel.cuota)} UVA por mes, durante ${sel.plazo} años)</span></div>
      <div><b>${pesos(sel.ingresoNec)}</b><span>de ingreso neto ${sel.ingresoNec > sel.ingresoCuota + 1 ? 'como mínimo, que es lo que pide el banco' : `para que la cuota no pase el ${sel.b.ratio} %`}${P.ingreso ? `; a vos la cuota te representa el ${fmt(ratio0)} %` : ''}</span></div>
      <div><b>USD ${fmt(ahorro)}</b><span>de ahorro que necesitás</span></div>
    </div>
    <table class="ref narrow calc-t">
      <tbody>
        <tr><th>Lo que no financia el banco</th><td class="num">USD ${fmt(anticipo)}</td></tr>
        <tr><th>Gastos de compra<small>Escribano, sellos, certificados${gastosParams().inmo ? ' y comisión' : ''} (como en la calculadora de gastos).${P.where === 'pba' ? '' : ' La hipoteca de vivienda única no paga sellos.'}</small></th><td class="num">USD ${fmt(g.total)}</td></tr>
        <tr><th>Tasación y gastos del banco<small>${dec(P.gastosCred)} % del préstamo; cambialo en “Dólar, UVA y supuestos”.</small></th><td class="num">USD ${fmt(gCred)}</td></tr>
      </tbody>
      <tfoot><tr class="grand"><th>Ahorro necesario</th><td class="num">USD ${fmt(ahorro)}</td></tr></tfoot>
    </table>
    <p>En total vas a pagar ${fmt(total)} UVA: <b>${dec((total / sel.monto).toFixed(2))} veces</b> lo que te prestan, más la inflación del período.</p>
    <h3>Cómo cambia la cuota con los años</h3>
    <p>La cuota está fija en UVA y la UVA sigue a la inflación: en pesos sube todos los meses, pero mide siempre lo mismo en poder de compra. Lo que importa es si tus ingresos acompañan.
      Suponiendo una inflación del ${dec(P.inflacion)} % por año y que tus ingresos ${CR_BRECHA.find(b => b[0] === Number(P.brecha))?.[1] || 'suben igual que la inflación'}:</p>
    <div class="cmp-wrap"><table class="ref cr-p">
      <thead><tr><th>Dentro de</th><th class="num">Cuota</th><th class="num">${P.ingreso ? 'Tus ingresos' : 'Ingreso justo'}</th><th class="num">Cuota sobre ingresos</th><th class="num">Lo que debés</th></tr></thead>
      <tbody>${proj.map(p => `<tr><th>${p.k ? `${p.k} ${p.k === 1 ? 'año' : 'años'}` : 'Hoy'}</th><td class="num">${pesos(p.cuota)}</td><td class="num">${pesos(p.ing)}</td>
        <td class="num${p.pct > sel.b.ratio + 0.5 ? ' cr-hi' : ''}">${fmt(p.pct)} %${p.pct > sel.b.ratio + 0.5 ? ' ▲' : ''}</td><td class="num">${pesos(p.debt)}<small>${fmt(p.debtUva)} UVA</small></td></tr>`).join('')}</tbody>
    </table></div>
    ${at5 ? `<p class="hint">Si tus ingresos suben 10 puntos menos que la inflación cada año, en ${at5.k} años la cuota pasaría del ${fmt(ratio0)} % al <b>${fmt(at5.pct)} %</b> de lo que ganás. Pasó en 2018 y 2019; por eso conviene no estirarse hasta el máximo que presta el banco.</p>` : ''}
    <p class="hint">Hasta mayo de 2024, el Banco Central obligaba a los bancos a ofrecer alargar el plazo hasta un 25 % si la cuota pasaba en más de 10 % a la que habría resultado de ajustarla por salarios. Para los créditos nuevos esa obligación ya no existe: preguntale al banco si la ofrece igual.</p>`;
}

function updateCredito() {
  const out = $('#crOut');
  if (out) out.innerHTML = crOutHTML();
}

async function openCredito(precio, m2, where) {
  await loadCreditos();
  CR.precio = Math.round(precio || CR.precio);
  CR.m2 = m2 || null;
  if (where) LUGAR.where = where;
  CR.bank = '';
  openModal(`<h2 class="m-title">Crédito hipotecario UVA</h2>${creditoHTML()}`, 'wide');
  updateCredito();
}

function wireCredito() {
  const read = el => (el.type === 'checkbox' ? el.checked : el.tagName === 'SELECT' && el.dataset.cr === 'sueldo' ? el.value : Number(el.value) || 0);
  const onInput = e => {
    if (e.target.matches?.('[data-where]') && e.target.closest('#cred')) {  // la línea de la Ciudad entra o no
      LUGAR.where = e.target.value;
      updateCredito();
      return;
    }
    const el = e.target.closest?.('[data-cr]');
    if (!el || !el.closest('#cred')) return;
    const k = el.dataset.cr, v = read(el);
    if (k === 'precio') CR.precio = v;
    else if (k === 'm2') CR.m2 = v || null;
    else {
      const own = crOwn(), def = Object.assign({}, CR_DEF, crAuto());
      if (v === def[k] || (k === 'ingreso' && !v)) delete own[k]; else own[k] = v;
      store('credito', JSON.stringify(own));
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
    $('#crDetail')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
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
    if (c.closest('#calc')) p = Number($('#calcPrice')?.value) || p;  // el precio que quedó en la calculadora
    if (c.closest('#helpBody')) {  // dentro de la ayuda: pasa a la pestaña del crédito con ese precio
      CR.precio = Math.round(p || CR.precio);
      CR.bank = '';
      if (where) LUGAR.where = where;
      showHelpTab('credito');
    } else openCredito(p, m, where);
  });
}
