'use strict';
// Calculadoras de gastos de compra y de venta (Ciudad o Provincia). Valores por defecto con su fuente; todos se
// pueden cambiar y quedan guardados en este navegador. Las usan el buscador (desde una ficha) y las páginas
// /gastos/compra/, /gastos/venta/ y /donde-me-alcanza/.

// Cuándo se revisaron por última vez los valores de los gastos de compra y de venta
const GASTOS_REVISADO = '2026-12-20';
// Dónde está el departamento: "caba" o "pba" (Vicente López, San Isidro). Cambia el impuesto de sellos y la línea de
// primera vivienda del Banco Ciudad. Lo fija el aviso desde el que se abre la calculadora o el crédito.
const LUGAR = { where: 'caba' };
const WHERE_OPTS = [['caba', 'En la Ciudad'], ['pba', 'En la Provincia (Vicente López, San Isidro…)']];
const whereSelect = () => `<label class="f">Dónde está<select data-where>${WHERE_OPTS.map(([v, l]) => `<option value="${v}"${LUGAR.where === v ? ' selected' : ''}>${l}</option>`).join('')}</select></label>`;
const GASTOS_DEF = {
  escribano: 2,        // % honorarios (arancel del Colegio de Escribanos de la Ciudad, 2026)
  ivaEsc: 21,          // % IVA sobre los honorarios
  escMin: 1980000,     // $ mínimo de esos honorarios en la Ciudad
  gastos: 1,           // % estudio de títulos, inscripción en el Registro y otros gastos de la escritura
  comision: 4,         // % comisión inmobiliaria del comprador (tope de la Ley 2340)
  ivaCom: 21,          // % IVA sobre la comisión
  parte: 50,           // % del impuesto de sellos que paga el comprador (costumbre)
  tope: 226100000,     // $ tope de la exención por vivienda única (Ley Tarifaria 2026)
  reducida: 2.7,       // % sellos hasta el tope si no es vivienda única
  general: 3.5,        // % sellos por encima del tope
  pbaGeneral: 2,       // % sellos en la Provincia (Ley Impositiva 2026, 15.558)
  pbaTope: 1154400,    // $ valuación fiscal sin índice corrector hasta la que la vivienda única está exenta (Provincia)
  pbaExenta: false,    // la valuación fiscal está por debajo de ese tope (no se sabe por el aviso)
  dolar: 1740,         // $ por USD (dólar MEP); se reemplaza por la cotización que trae cada búsqueda
  unica: true,         // es la única vivienda y se va a vivir ahí
  inmo: true,          // se compra con inmobiliaria
};
const CALC_SOURCES = [
  ['Honorarios del escribano: 2 % del valor (con un mínimo de $ 1.980.000); estudio de títulos, $ 740.000 más 0,2 %', 'Colegio de Escribanos de la Ciudad, arancel vigente desde el 1/10/2026', 'https://www.colegio-escribanos.org.ar/noticias/Arancel-web.pdf'],
  ['Impuesto de sellos en la Ciudad: la vivienda única está exenta hasta $ 226.100.000 (sobre lo que pasa, 3,5 %); si no es vivienda única, 2,7 % hasta ese monto y 3,5 % por encima; la hipoteca de vivienda está exenta', 'Colegio de Escribanos, cuadro de magnitudes tributarias 2026 (Ley Tarifaria 6.926)', 'https://www.colegio-escribanos.org.ar/noticias/2026_01_05_Cuadro-Magnitudes-Instituto-Derecho-Tributario.pdf'],
  ['Impuesto de sellos en la Provincia: 2 % sobre el mayor entre el precio y la valuación fiscal; la vivienda única está exenta si la valuación fiscal sin índice corrector es de hasta $ 1.154.400', 'el mismo cuadro, sección Provincia de Buenos Aires (Ley Impositiva 15.558)', 'https://www.colegio-escribanos.org.ar/noticias/2026_01_05_Cuadro-Magnitudes-Instituto-Derecho-Tributario.pdf'],
  ['Comisión inmobiliaria (hasta 4 % + IVA para el comprador en la Ciudad) e inscripción y otros gastos (alrededor de 1 %)', 'Mudafy, qué saber antes de comprar un departamento (noviembre de 2026)', 'https://mudafy.com.ar/guias/post/que-saber-antes-de-comprar-un-departamento'],
  ['Dólar MEP: se actualiza solo en cada búsqueda', 'DolarApi (dólar bolsa)', 'https://dolarapi.com/v1/dolares/bolsa'],
];
// Valores por defecto: los de arriba, con el dólar del día (DIA, en comun.js).
const gastosDefaults = () => Object.assign({}, GASTOS_DEF, DIA.dolar?.venta ? { dolar: Math.round(DIA.dolar.venta) } : {});
// Los valores que la persona cambió en una calculadora, guardados en esta compu. El dólar y la UVA valen por el día: si
// no, un valor probado una vez quedaba fijo mientras los de verdad cambiaban.
function leerValores(clave) {
  let own;
  try { own = JSON.parse(store(clave) || '{}') || {}; } catch (e) { own = {}; }
  if (own.dia !== todayISO()) { delete own.dolar; delete own.uva; }
  delete own.dia;
  return own;
}
const guardarValores = (clave, own) => store(clave, JSON.stringify(own.dolar || own.uva ? { ...own, dia: todayISO() } : own));
function ownGastos() {
  const own = leerValores('gastos');
  for (const k of Object.keys(own)) if (own[k] === GASTOS_DEF[k]) delete own[k];
  return own;
}

function gastosParams() {
  const own = ownGastos();
  if (!(own.dolar > 0)) delete own.dolar;  // (el casillero vacío)
  return Object.assign(gastosDefaults(), own);
}
const pctOf = (base, p) => base * (Number(p) || 0) / 100;
// El impuesto de sellos de toda la operación (en USD), que por costumbre pagan por mitades quien compra y quien vende.
// unica: quien compra la va a usar como vivienda única (en la Ciudad, exenta hasta el tope).
function sellosTodo(price, P, where, unica) {
  if (where === 'pba') {  // Provincia: la exención depende de la valuación fiscal, que el aviso no trae
    const exenta = unica && P.pbaExenta;
    return { total: exenta ? 0 : pctOf(price, P.pbaGeneral), nota: exenta ? 'Exento: vivienda única con valuación fiscal debajo del tope' : `${dec(P.pbaGeneral)} % del precio` };
  }
  const ars = price * P.dolar;
  if (unica) {  // exenta hasta el tope; por encima, alícuota general sobre el excedente
    const exc = Math.max(0, ars - P.tope);
    return { total: pctOf(exc, P.general) / P.dolar, nota: exc ? `${dec(P.general)} % sobre lo que pasa el tope` : 'Exento: vivienda única debajo del tope' };
  }
  const rate = ars <= P.tope ? P.reducida : P.general;
  return { total: pctOf(price, rate), nota: `${dec(rate)} % del precio` };
}

function calcGastos(price, P = gastosParams(), where = LUGAR.where) {
  const pct = pctOf;
  // el arancel de la Ciudad tiene un mínimo (no se usa si se cargó otro porcentaje: es lo que pasó el escribano)
  const minimo = where !== 'pba' && price > 0 && P.escribano === GASTOS_DEF.escribano ? P.escMin / P.dolar : 0;
  const escr = Math.max(pct(price, P.escribano), minimo), ivaEsc = pct(escr, P.ivaEsc), gastos = pct(price, P.gastos);
  const { total: sellosTotal, nota: sellosNota } = sellosTodo(price, P, where, P.unica);
  const sellos = pct(sellosTotal, P.parte);
  const com = P.inmo ? pct(price, P.comision) : 0, ivaCom = pct(com, P.ivaCom);
  const total = escr + ivaEsc + gastos + sellos + com + ivaCom;
  return { esc: escr, escNota: escr === minimo ? `Es el mínimo del arancel: $ ${fmt(P.escMin)}` : '', ivaEsc, gastos, sellos, sellosNota, com, ivaCom, total, pct: price ? (total / price) * 100 : 0 };
}
const GP_LABEL = { escribano: 'Honorarios del escribano (%)', ivaEsc: 'IVA sobre los honorarios (%)', gastos: 'Estudio de títulos e inscripción (%)',
  parte: 'Parte del impuesto de sellos que pagás (%)', comision: 'Comisión inmobiliaria (%)', ivaCom: 'IVA sobre la comisión (%)',
  dolar: 'Dólar (pesos por USD)', tope: 'Tope de la exención ($)', reducida: 'Alícuota hasta el tope (%)', general: 'Alícuota general (%)',
  pbaGeneral: 'Alícuota (%)', pbaTope: 'Tope de la valuación fiscal ($)' };
const num = (id, v) => `<input type="number" min="0" step="any" data-gp="${id}" value="${v}" aria-label="${GP_LABEL[id]}">`;
function calcHTML(price) {
  const P = gastosParams(), pba = LUGAR.where === 'pba';
  return `<div class="calc" id="calc">
    <p class="m-lead">Cuánta plata hace falta además del precio al comprar un departamento. Los porcentajes son los habituales: cambialos si el escribano o la inmobiliaria te pasan otros. Quedan guardados.</p>
    <div class="calc-in">
      <label class="f">Precio del departamento (USD)${enteroHTML('id="calcPrice"', price || 100000)}</label>
      ${whereSelect()}
      <div class="calc-opts">
        <label class="toggle"><input type="checkbox" data-gp="unica"${P.unica ? ' checked' : ''}> Va a ser mi única vivienda y voy a vivir ahí</label>
        ${pba ? `<label class="toggle"><input type="checkbox" data-gp="pbaExenta"${P.pbaExenta ? ' checked' : ''}> Su valuación fiscal sin índice corrector es de hasta $ ${fmt(P.pbaTope)} (la consulta el escribano en ARBA)</label>` : ''}
        <label class="toggle"><input type="checkbox" data-gp="inmo"${P.inmo ? ' checked' : ''}> Lo compro a través de una inmobiliaria</label>
      </div>
    </div>
    <table class="ref calc-t">
      <thead><tr><th>Concepto</th><th class="num">%</th><th class="num">USD</th></tr></thead>
      <tbody>
        <tr><th>Honorarios del escribano<small data-out="escNota"></small></th><td class="num">${num('escribano', P.escribano)}</td><td class="num" data-out="esc"></td></tr>
        <tr><th>IVA sobre los honorarios<small>Porcentaje de los honorarios. No va si el escribano es monotributista.</small></th><td class="num">${num('ivaEsc', P.ivaEsc)}</td><td class="num" data-out="ivaEsc"></td></tr>
        <tr><th>Estudio de títulos, inscripción y otros gastos<small>Los certificados de dominio, inhibición y deudas, por costumbre, los paga quien vende.</small></th><td class="num">${num('gastos', P.gastos)}</td><td class="num" data-out="gastos"></td></tr>
        <tr><th>Impuesto de sellos<small><span data-out="sellosNota"></span>. En la columna %, la parte que pagás vos (por costumbre, la mitad).</small></th><td class="num">${num('parte', P.parte)}</td><td class="num" data-out="sellos"></td></tr>
        <tr data-row="inmo"><th>Comisión inmobiliaria<small>${pba ? 'Muchas veces se negocia.' : 'Es un tope: muchas veces se negocia 3 %.'}</small></th><td class="num">${num('comision', P.comision)}</td><td class="num" data-out="com"></td></tr>
        <tr data-row="inmo"><th>IVA sobre la comisión</th><td class="num">${num('ivaCom', P.ivaCom)}</td><td class="num" data-out="ivaCom"></td></tr>
      </tbody>
      <tfoot>
        <tr><th>Gastos de compra</th><td class="num" data-out="pct"></td><td class="num" data-out="total"></td></tr>
        <tr class="grand"><th>Total que necesitás</th><td></td><td class="num" data-out="grand"></td></tr>
      </tfoot>
    </table>
    <details class="calc-sellos"><summary>Ajustar el impuesto de sellos y el dólar</summary>
      <div class="row-fields">
        <label>${GP_LABEL.dolar}${enteroHTML('data-gp="dolar"', P.dolar)}</label>
        ${pba ? `<label>${GP_LABEL.pbaGeneral}${num('pbaGeneral', P.pbaGeneral)}</label>
        <label>${GP_LABEL.pbaTope}${enteroHTML('data-gp="pbaTope"', P.pbaTope)}</label>`
    : `<label>${GP_LABEL.tope}${enteroHTML('data-gp="tope"', P.tope)}</label>
        <label>${GP_LABEL.reducida}${num('reducida', P.reducida)}</label>
        <label>${GP_LABEL.general}${num('general', P.general)}</label>`}
      </div>
      <p class="hint">El impuesto se calcula sobre el mayor entre el precio y la valuación fiscal; acá se usa el precio. ${pba
    ? 'En la Provincia, la vivienda única está exenta solo si su valuación fiscal (sin el índice corrector) no pasa el tope: el escribano la consulta en ARBA.'
    : 'Si el tope de la exención cambia, actualizalo acá.'}</p>
    </details>
    <p class="hint">Si sacás un crédito hipotecario: ${pba ? 'preguntale al escribano si la hipoteca paga sellos y sumá' : 'la hipoteca para vivienda única no paga sellos, pero hay que sumar'} los honorarios del escribano por la hipoteca, la tasación y los seguros del banco. <button class="link" data-credito="${Math.round(price || 100000)}||${LUGAR.where}">Simular un crédito</button></p>
    <p><button class="link" id="calcReset">Volver a los valores por defecto</button></p>
    <h2>De dónde salen los valores</h2>
    <p class="hint">Revisados el ${dmy(GASTOS_REVISADO)}.${staleHTML(GASTOS_REVISADO, 120)}</p>
    <ul class="steps">${CALC_SOURCES.map(([what, who, url]) => `<li>${what}: <a href="${url}" target="_blank" rel="noopener">${who}</a>.</li>`).join('')}</ul>
    <p class="hint">Es una estimación. Pedile al escribano un presupuesto cerrado antes de reservar.</p>
  </div>`;
}

function updateCalc() {
  const box = $('#calc');
  if (!box) return;
  const price = enteroDe($('#calcPrice')) || 0;
  const P = gastosParams();
  const r = calcGastos(price, P);
  const out = { ...r, pct: `${dec(r.pct.toFixed(1))} %`, grand: price + r.total };
  for (const el of $$('[data-out]', box)) {
    const k = el.dataset.out, v = out[k];
    el.textContent = typeof v === 'number' ? 'USD ' + fmt(v) : v;
  }
  $$('[data-row=inmo]', box).forEach(tr => tr.classList.toggle('off', !P.inmo));
}

function wireCalc() {
  document.addEventListener('input', e => {
    if (!e.target.closest('#calc')) return;
    if (e.target.matches('[data-where]')) {  // cambian las filas del impuesto: se vuelve a armar
      LUGAR.where = e.target.value;
      const price = enteroDe($('#calcPrice')) || 0;
      $('#calc').outerHTML = calcHTML(price);
      updateCalc();
      $('#calc [data-where]')?.focus();
      return;
    }
    const k = e.target.dataset.gp;
    if (k) {
      const own = ownGastos();
      const v = valorDe(e.target);
      if (v === gastosDefaults()[k]) delete own[k]; else own[k] = v;
      guardarValores('gastos', own);
    }
    updateCalc();
  });
  document.addEventListener('click', e => {
    if (e.target.closest('#calcReset')) {
      store('gastos', '{}');
      const price = enteroDe($('#calcPrice')) || 0;
      const box = $('#calc');
      box.outerHTML = calcHTML(price);
      updateCalc();
    }
  });
}

// ----------------------------------------------------------------------------
// Gastos de venta: lo que paga quien vende. Comparte con la de compra el lugar, el dólar y el impuesto de sellos (que
// por costumbre se reparte por mitades).
// ----------------------------------------------------------------------------
const VENTA_DEF = {
  comision: 3,         // % comisión inmobiliaria de quien vende (lo habitual; se negocia)
  ivaCom: 21,          // % IVA sobre la comisión
  parte: 50,           // % del impuesto de sellos que paga quien vende (costumbre)
  cert: 0.2,           // % certificados de dominio, inhibición y deudas (arancel del Colegio de Escribanos, art. 17)
  certFijo: 275000,    // $ que se suman a ese porcentaje
  certTope: 4125000,   // $ tope de esos honorarios
  canc: 0.3,           // % cancelación de la hipoteca (art. 6)
  cancFijo: 275000,    // $
  cancTope: 6875000,   // $
  ivaEsc: 21,          // % IVA sobre los honorarios del escribano
  inmo: true,          // vende con inmobiliaria
  unica: true,         // quien compra la va a usar como vivienda única (la operación no paga sellos hasta el tope)
  hipoteca: false,     // tiene una hipoteca que hay que cancelar
};
const VENTA_SOURCES = [
  ['Comisión inmobiliaria de quien vende: en la Ciudad, lo habitual es 3 % + IVA; en la Provincia, entre 3 % y 4 %', 'iProfesional, cuánto cuesta escriturar (2025) y escriturar en la Provincia (2026)', 'https://www.iprofesional.com/realestate/455280-escriturar-en-provincia-de-buenos-aires-cuanto-cuesta-y-que-cambia-respecto-a-caba-mayo-2026'],
  ['Certificados ($ 275.000 más 0,2 %, con un tope de $ 4.125.000) y cancelación de hipoteca ($ 275.000 más 0,3 %, con un tope de $ 6.875.000)', 'Colegio de Escribanos de la Ciudad, arancel vigente desde el 1/10/2026', 'https://www.colegio-escribanos.org.ar/noticias/Arancel-web.pdf'],
  ['Impuesto de sellos (la mitad de quien vende)', 'Colegio de Escribanos, cuadro de magnitudes tributarias 2026', 'https://www.colegio-escribanos.org.ar/noticias/2026_01_05_Cuadro-Magnitudes-Instituto-Derecho-Tributario.pdf'],
  ['Ganancias: desde el 1/1/2026 están exentas las ventas de inmuebles de personas humanas que no se dedican a eso (Ley 27.802 y Decreto 406/2026)', 'Colegio de Escribanos, Ley 27.802: modificaciones al impuesto cedular', 'https://www.colegio-escribanos.org.ar/2026/03/06/ley-27-802-de-modernizacion-laboral-modificaciones-al-regimen'],
  ['Decreto 406/2026, que reglamenta esa exención', 'Boletín Oficial, 1/6/2026', 'https://www.boletinoficial.gob.ar/detalleAviso/primera/342624/20260601'],
  ['El impuesto a la transferencia de inmuebles (ITI, 1,5 %) se derogó el 8/7/2024 (Ley 27.743)', 'ARCA (ex AFIP)', 'https://servicioscf.afip.gob.ar/publico/sitio/contenido/novedad/ver.aspx?id=3808'],
];
// Solo se guardan los valores que la persona cambió
function ownVenta() {
  const own = leerValores('gastosVenta');
  for (const k of Object.keys(own)) if (own[k] === VENTA_DEF[k]) delete own[k];
  return own;
}

const ventaParams = () => Object.assign({}, VENTA_DEF, ownVenta());
// Lo que paga quien vende (en USD). P: los valores de la de compra (dólar, alícuotas y topes de sellos).
function calcVenta(price, V = ventaParams(), P = gastosParams(), where = LUGAR.where) {
  const pesos = v => v / P.dolar;
  // honorarios del escribano: un fijo en pesos más un porcentaje, con tope
  const fee = (p, fijo, tope) => Math.min(pesos(fijo) + pctOf(price, p), pesos(tope));
  const s = sellosTodo(price, P, where, V.unica);
  const sellos = pctOf(s.total, V.parte);
  const com = V.inmo ? pctOf(price, V.comision) : 0, ivaCom = pctOf(com, V.ivaCom);
  const cert = fee(V.cert, V.certFijo, V.certTope);
  const canc = V.hipoteca ? fee(V.canc, V.cancFijo, V.cancTope) : 0;
  const ivaEsc = pctOf(cert + canc, V.ivaEsc);
  const total = com + ivaCom + sellos + cert + canc + ivaEsc;
  return { com, ivaCom, sellos, sellosNota: s.nota, cert, canc, ivaEsc, total, pct: price ? (total / price) * 100 : 0, neto: price - total };
}
const VP_LABEL = { comision: 'Comisión inmobiliaria (%)', ivaCom: 'IVA sobre la comisión (%)', parte: 'Parte del impuesto de sellos que pagás (%)',
  cert: 'Certificados (%)', canc: 'Cancelación de la hipoteca (%)', ivaEsc: 'IVA sobre los honorarios del escribano (%)' };
const vnum = (id, v) => `<input type="number" min="0" step="any" data-vp="${id}" value="${v}" aria-label="${VP_LABEL[id]}">`;
function ventaHTML(price) {
  const V = ventaParams(), P = gastosParams(), pba = LUGAR.where === 'pba';
  return `<div class="calc" id="venta">
    <p class="m-lead">Cuánto te queda al vender un departamento, después de los gastos. Los porcentajes son los habituales: cambialos si la inmobiliaria o el escribano te pasan otros. Quedan guardados.</p>
    <div class="calc-in">
      <label class="f">Precio de venta (USD)${enteroHTML('id="ventaPrice"', price || 100000)}</label>
      ${whereSelect()}
      <div class="calc-opts">
        <label class="toggle"><input type="checkbox" data-vp="inmo"${V.inmo ? ' checked' : ''}> Lo vendo a través de una inmobiliaria</label>
        <label class="toggle"><input type="checkbox" data-vp="unica"${V.unica ? ' checked' : ''}> Quien compra lo va a usar como su única vivienda${pba ? '' : ` (la operación no paga sellos hasta $ ${fmt(P.tope)})`}</label>
        ${pba ? `<label class="toggle"><input type="checkbox" data-gp="pbaExenta"${P.pbaExenta ? ' checked' : ''}> Su valuación fiscal sin índice corrector es de hasta $ ${fmt(P.pbaTope)}</label>` : ''}
        <label class="toggle"><input type="checkbox" data-vp="hipoteca"${V.hipoteca ? ' checked' : ''}> Tiene una hipoteca que hay que cancelar</label>
      </div>
    </div>
    <table class="ref calc-t">
      <thead><tr><th>Concepto</th><th class="num">%</th><th class="num">USD</th></tr></thead>
      <tbody>
        <tr data-row="inmo"><th>Comisión inmobiliaria<small>${pba ? 'Suele ser entre 3 % y 4 %, y se negocia.' : 'Lo habitual es 3 %, y se negocia.'}</small></th><td class="num">${vnum('comision', V.comision)}</td><td class="num" data-vout="com"></td></tr>
        <tr data-row="inmo"><th>IVA sobre la comisión</th><td class="num">${vnum('ivaCom', V.ivaCom)}</td><td class="num" data-vout="ivaCom"></td></tr>
        <tr><th>Impuesto de sellos<small><span data-vout="sellosNota"></span>. En la columna %, la parte que pagás vos (por costumbre, la mitad).</small></th><td class="num">${vnum('parte', V.parte)}</td><td class="num" data-vout="sellos"></td></tr>
        <tr><th>Certificados de dominio, inhibición y deudas<small>Los pide el escribano; a ese porcentaje se suman $ ${fmt(V.certFijo)} (tope: $ ${fmt(V.certTope)}).${pba ? ' En la Provincia el arancel es otro: tomalo como referencia.' : ''}</small></th><td class="num">${vnum('cert', V.cert)}</td><td class="num" data-vout="cert"></td></tr>
        <tr data-row="hipoteca"><th>Cancelación de la hipoteca<small>Honorarios del escribano: a ese porcentaje se suman $ ${fmt(V.cancFijo)} (tope: $ ${fmt(V.cancTope)}).</small></th><td class="num">${vnum('canc', V.canc)}</td><td class="num" data-vout="canc"></td></tr>
        <tr><th>IVA sobre los honorarios del escribano<small>No va si el escribano es monotributista.</small></th><td class="num">${vnum('ivaEsc', V.ivaEsc)}</td><td class="num" data-vout="ivaEsc"></td></tr>
        <tr><th>Impuesto a las ganancias<small>Desde 2026, una persona que vende un inmueble de forma ocasional no lo paga (antes era 15 % de la ganancia, si se compró desde 2018). El impuesto a la transferencia (ITI) ya no existe.</small></th><td class="num"></td><td class="num">USD 0</td></tr>
      </tbody>
      <tfoot>
        <tr><th>Gastos de venta</th><td class="num" data-vout="pct"></td><td class="num" data-vout="total"></td></tr>
        <tr class="grand"><th>Te queda</th><td></td><td class="num" data-vout="neto"></td></tr>
      </tfoot>
    </table>
    <p class="hint">Antes de escriturar, las expensas, el ABL, la AySA y los demás servicios tienen que estar al día: el escribano pide los certificados de libre deuda. Si comprás otra vivienda con lo que cobrás, mirá también los <a href="/gastos/compra/">gastos de compra</a>.</p>
    <p><button class="link" id="ventaReset">Volver a los valores por defecto</button></p>
    <h2>De dónde salen los valores</h2>
    <p class="hint">Revisados el ${dmy(GASTOS_REVISADO)}.${staleHTML(GASTOS_REVISADO, 120)}</p>
    <ul class="steps">${VENTA_SOURCES.map(([what, who, url]) => `<li>${what}: <a href="${url}" target="_blank" rel="noopener">${who}</a>.</li>`).join('')}</ul>
    <p class="hint">Es una estimación, no un consejo impositivo: si vendés como empresa o te dedicás a comprar y vender, la cuenta es otra. Pedile al escribano un presupuesto antes de firmar.</p>
  </div>`;
}

function updateVenta() {
  const box = $('#venta');
  if (!box) return;
  const price = enteroDe($('#ventaPrice')) || 0;
  const V = ventaParams(), r = calcVenta(price, V);
  const out = { ...r, pct: `${dec(r.pct.toFixed(1))} %` };
  for (const el of $$('[data-vout]', box)) {
    const v = out[el.dataset.vout];
    el.textContent = typeof v === 'number' ? 'USD ' + fmt(v) : v;
  }
  $$('[data-row=inmo]', box).forEach(tr => tr.classList.toggle('off', !V.inmo));
  $$('[data-row=hipoteca]', box).forEach(tr => tr.classList.toggle('off', !V.hipoteca));
}

function wireVenta() {
  const redraw = () => {
    const price = enteroDe($('#ventaPrice')) || 0;
    $('#venta').outerHTML = ventaHTML(price);
    updateVenta();
  };
  document.addEventListener('input', e => {
    if (!e.target.closest('#venta')) return;
    if (e.target.matches('[data-where]')) {  // cambian las filas: se vuelve a armar
      LUGAR.where = e.target.value;
      redraw();
      $('#venta [data-where]')?.focus();
      return;
    }
    const k = e.target.dataset.vp, g = e.target.dataset.gp;
    if (k) {
      const own = ownVenta();
      const v = valorDe(e.target);
      if (v === VENTA_DEF[k]) delete own[k]; else own[k] = v;
      store('gastosVenta', JSON.stringify(own));
    } else if (g) {  // (lo de la Provincia es del departamento: lo comparte con la de compra)
      const own = ownGastos();
      if (e.target.checked === gastosDefaults()[g]) delete own[g]; else own[g] = e.target.checked;
      guardarValores('gastos', own);
    }
    updateVenta();
  });
  document.addEventListener('click', e => {
    if (!e.target.closest('#ventaReset')) return;
    store('gastosVenta', '{}');
    redraw();
  });
}
