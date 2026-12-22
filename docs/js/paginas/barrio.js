'use strict';
// La página de cada barrio (/precios/palermo/): su precio del m² comparado con la Ciudad, cómo cambió, según el tipo de
// departamento y el de sus vecinos. El barrio va en data-barrio (herramientas/paginas.mjs).

const BARRIO = document.documentElement.dataset.barrio;
const contra = (v, c) => { const p = Math.round((v / c - 1) * 100); return p ? `${Math.abs(p)} % ${p > 0 ? 'más' : 'menos'} que` : 'lo mismo que'; };

const linkEvol = `<a href="/precios/evolucion/?${new URLSearchParams({ barrio: BARRIO })}">Compararlo con otros</a>.`;

// El último valor del instituto para cada tipo: 1, 2 y 3 ambientes, usados y a estrenar
function tiposHTML() {
  const filas = EV_AMB.map(([a, titulo]) => {
    const celdas = EV_EST.map(([e]) => {
      const st = evStats(evSeries(a + e)?.barrios[BARRIO]), viejo = st && evSeries(a + e).trimestres.length - 1 - st.i > 4;
      return !st || viejo ? '<td class="num dim">sin dato</td>' : `<td class="num">${fmt(st.v)}${st.y1 == null ? '' : `<br><small class="dim">${evPctTxt(st.y1)} en un año</small>`}</td>`;
    });
    return `<tr><th>${titulo}</th>${celdas.join('')}</tr>`;
  }).join('');
  return `<table class="ref"><thead><tr><th>USD por m², promedio</th><th class="num">Usados</th><th class="num">A estrenar</th></tr></thead><tbody>${filas}</tbody></table>`;
}

function vecinosHTML(yo, de) {
  const filas = [BARRIO, ...yo.vecinos].map(n => ({ n, ...de.get(n) })).sort((a, b) => (b.m2 || 0) - (a.m2 || 0))
    .map(r => `<tr class="${r.n === BARRIO ? 'mine' : ''}"><th>${r.n === BARRIO ? esc(r.n) : linkBarrio(r.n)}</th><td class="num">${r.m2 ? `USD ${fmt(r.m2)}` : 'sin dato'}</td><td class="num">${r.precio ? `USD ${fmt(r.precio)}` : '—'}</td></tr>`);
  return `<table class="ref m2t"><thead><tr><th>Barrio</th><th class="num">m²</th><th class="num">Precio típico</th></tr></thead><tbody>${filas.join('')}</tbody></table>`;
}

// Con la sesión: lo que hay ahora en tu búsqueda
async function enTuBusqueda(caja) {
  if (!(await window.Jacaranda.listo)) return;
  const { items } = await window.Jacaranda.datos.lista(), aca = items.filter(x => !x.gn && x.b === BARRIO), m2 = median(aca.map(x => x.m2));
  caja.innerHTML = aca.length ? `En tu búsqueda hay <a href="/buscar/?${new URLSearchParams({ barrio: BARRIO })}">${aca.length === 1 ? 'un departamento' : `${fmt(aca.length)} departamentos`} en ${esc(BARRIO)}</a>${m2 ? `, con una mediana de USD ${fmt(m2)} por m²` : ''}.`
    : `En tu búsqueda no hay departamentos en ${esc(BARRIO)}.`;
  caja.hidden = false;
}

abrirPagina(async caja => {
  await Promise.all([loadM2Ref(), loadEvol(), cargarBarrios()]);
  const yo = BARRIOS.lista.find(b => b.nombre === BARRIO), de = new Map(M2.ref.barrios.map(r => [r.barrio, r])), r = de.get(BARRIO), c = M2.ref.caba;
  const orden = M2.ref.barrios.filter(x => x.m2).sort((a, b) => b.m2 - a.m2), puesto = orden.findIndex(x => x.barrio === BARRIO) + 1;
  EV.sel = [[BARRIO, 0]];
  const hay = !!evStats(evSeries()?.barrios[BARRIO]);
  caja.innerHTML = `<div class="help-body wide barrio">
      <div class="barrio-cab">
        <div>
          <p class="barrio-m2">${r.m2 ? `<b>USD ${fmt(r.m2)}</b> por m²` : '<b>Sin dato</b> del m²'}</p>
          <p>${r.m2 ? `Es la mediana de los departamentos publicados en ${esc(BARRIO)}: ${contra(r.m2, c.m2)} la de toda la Ciudad (USD ${fmt(c.m2)}), el ${puesto}º más caro de ${orden.length} barrios.${r.avisos < 100 ? ' Hay menos de 100 avisos, así que el valor es menos representativo.' : ''}` : `El informe no tiene datos suficientes de ${esc(BARRIO)}.`}</p>
          <div class="facts">
            ${r.precio ? `<div><b>USD ${fmt(r.precio)}</b><span>precio típico; la mitad pide entre ${fmt(r.p25)} y ${fmt(r.p75)}</span></div>` : ''}
            ${r.venta2 ? `<div><b>USD ${fmt(r.venta2)}</b><span>un 2 ambientes típico</span></div>` : ''}
            ${r.anios2 ? `<div><b>${dec(r.anios2)} años</b><span>de alquiler para pagar un 2 ambientes</span></div>` : ''}
          </div>
          <p id="tuBusqueda" hidden></p>
          <p class="row-btns"><a class="ghost small" href="/donde-me-alcanza/">¿Dónde me alcanza?</a><a class="ghost small" href="/precios/">Todos los barrios</a></p>
        </div>
        ${mapaBarriosHTML(n => ({ clase: 'gris', tip: de.get(n)?.m2 ? `USD ${fmt(de.get(n).m2)} por m²` : '' }), { titulo: `Dónde queda ${BARRIO}`, elegido: BARRIO })}
      </div>
      <h2>Cómo cambió</h2>
      ${hay ? `<p>El m² de los 2 ambientes usados en ${esc(BARRIO)} y en toda la Ciudad, en los últimos diez años. ${linkEvol}</p>
      <div class="ev-legend"><span class="ev-key"><i class="sw s0"></i>Toda la Ciudad</span><span class="ev-key"><i class="sw s1"></i>${esc(BARRIO)}</span></div>
      <div class="ev-chart" id="evChart" tabindex="0" role="img" aria-label="Gráfico del precio del m² en ${esc(BARRIO)} y en la Ciudad, por trimestre"></div>`
    : `<p>El instituto no tiene datos de los 2 ambientes usados en ${esc(BARRIO)}. ${linkEvol}</p>`}
      <h2>Según el tamaño</h2>
      ${tiposHTML()}
      <h2>${esc(BARRIO)} y sus vecinos</h2>
      ${vecinosHTML(yo, de)}
      <p class="hint">Son precios <b>publicados</b>: las ventas se cierran, en mediana, un ${dec(Math.abs(c.cierre))} % por debajo.</p>
      <p class="src">Fuentes: <a href="${esc(safeUrl(M2.ref.url))}" target="_blank" rel="noopener">${esc(M2.ref.fuente)}, ${esc(M2.ref.titulo)}</a> (mediana, precio típico y alquiler) e Instituto de Estadística y Censos de la Ciudad (promedio por tamaño y evolución).${staleHTML(M2.ref.fecha)}</p>
    </div>`;
  evDraw();
  wireEvol();
  enTuBusqueda($('#tuBusqueda')).catch(() => {});  // (sin la lista, esa línea no se muestra)
});
