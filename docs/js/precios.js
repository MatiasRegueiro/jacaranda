'use strict';
// El precio del m² por barrio: el del mercado (datos/precios-m2.json) y, si entraste, lo que juntó Jacarandá en tu
// búsqueda. El mapa y la tabla de /precios/, y los datos para la página de cada barrio.

const M2 = { ref: null, scope: 'mine', sort: 'm2', dir: -1 };

async function loadM2Ref() {
  if (!M2.ref) M2.ref = mercadoAlDia(await fetch(SITIO + 'datos/precios-m2.json').then(r => r.json()).catch(() => ({ barrios: [] })), JSON.parse(store('m2Mercado') || 'null'));
  return M2.ref;
}

// Los valores que leyó la búsqueda (jacaranda/mercado.py) encima de los que trae la página, si son más nuevos. Quedan en
// esta compu (ver recordarMercado). Lo que el monitor no dice de cada barrio sigue siendo del informe («detalle»)
function mercadoAlDia(ref, hoy) {
  if (!hoy?.barrios || !(dataDate(hoy.fecha) > dataDate(ref.fecha))) return ref;
  const barrios = (ref.barrios || []).map(r => { const [m2, precio, avisos] = hoy.barrios[r.barrio] || []; return m2 ? { ...r, m2, precio, avisos } : r; });
  return { ...ref, fecha: hoy.fecha, caba: { ...ref.caba, ...hoy.caba }, por_ambientes: hoy.por_ambientes?.length ? hoy.por_ambientes : ref.por_ambientes, barrios };
}

function recordarMercado(meta) {
  if (!meta?.m2_mercado) return;
  store('m2Mercado', JSON.stringify(meta.m2_mercado));
  if (M2.ref) M2.ref = mercadoAlDia(M2.ref, meta.m2_mercado);
}

// De dónde salen los precios del mercado, con los links
const fuenteM2 = (R = M2.ref) => `<a href="${esc(safeUrl(R.url))}" target="_blank" rel="noopener">${esc(R.fuente)}, ${esc(R.titulo)}</a>${R.detalle ? ` (y el <a href="${esc(safeUrl(R.detalle.url))}" target="_blank" rel="noopener">${esc(R.detalle.titulo)}</a>)` : ''}`;

// busqueda (solo con la sesión): { mias: barrios y partidos de tu búsqueda, avisos: [{ b, m2 }], partidos }
function m2Rows(busqueda) {
  const mine = busqueda?.mias || new Set();
  const mineStats = {};
  for (const x of busqueda?.avisos || []) {
    if (!x.b) continue;
    const s = (mineStats[x.b] ||= { m2: [], n: 0 });
    s.n++;
    if (x.m2) s.m2.push(x.m2);
  }
  const scope = busqueda ? M2.scope : 'all';
  const rows = new Map();
  for (const r of M2.ref.barrios || []) rows.set(r.barrio, { ...r });
  for (const b of mine) if (!rows.has(b)) rows.set(b, { barrio: b });
  const out = [];
  for (const r of rows.values()) {
    const s = mineStats[r.barrio];
    r.jm2 = s ? median(s.m2) : null;
    r.jn = s ? s.n : 0;
    r.mine = mine.has(r.barrio);
    if (scope === 'mine' && !r.mine) continue;
    out.push(r);
  }
  const k = M2.sort, dir = M2.dir;
  out.sort((a, b) => {
    if (k === 'barrio') return a.barrio.localeCompare(b.barrio, 'es') * dir;
    const va = a[k] ?? null, vb = b[k] ?? null;
    if (va == null || vb == null) return (va == null) - (vb == null);  // sin dato, al final
    return (va - vb) * dir;
  });
  return out;
}

// El mapa de colores: en cinco grupos con la misma cantidad de barrios
function mapaM2HTML() {
  const de = new Map(M2.ref.barrios.map(r => [r.barrio, r])), quintos = enQuintos(M2.ref.barrios.map(r => r.m2 ?? null));
  const texto = r => (r?.m2 ? `USD ${fmt(r.m2)} por m²${r.precio ? `<br>Precio típico: USD ${fmt(r.precio)}` : ''}` : 'Sin dato');
  const ambientes = (M2.ref.por_ambientes || []).map(a => `<tr><th>${a.amb === 1 ? '1 (monoambiente)' : a.amb}</th><td class="num">${usd(a.precio)}</td><td class="num">${usd(a.m2)}</td></tr>`);
  return `<div class="mb-caja">${mapaBarriosHTML(n => ({ clase: quintos.clase(de.get(n)?.m2 ?? null), tip: texto(de.get(n)) }), { titulo: 'Precio del m² en cada barrio de la Ciudad' })}
      <div><p class="mb-t">USD por m²</p>${refsBarrios(quintos.refs(fmt))}<p class="hint">Cada color tiene la misma cantidad de barrios. Tocá uno para ver su página: cómo cambió, según el tamaño y el precio de sus vecinos.</p>
        <h2>Toda la Ciudad, según los ambientes</h2>
        <table class="ref"><thead><tr><th>Ambientes</th><th class="num">Precio típico</th><th class="num">m²</th></tr></thead><tbody>${ambientes.join('')}</tbody></table></div></div>
    <h2>Barrio por barrio</h2>`;
}

function helpM2(busqueda = null) {
  const R = M2.ref, c = R.caba || {};
  const cols = [['barrio', 'Barrio'], ['m2', 'm²', 'USD, mercado'], ['precio', 'Precio típico', 'USD, mercado'], ['p25', 'La mitad entre', 'USD, mercado'],
    ['avisos', 'Avisos', 'mercado'], ['anios2', 'Años de alquiler', '2 amb., mercado'], ...(busqueda ? [['jm2', 'm²', 'USD, tu búsqueda'], ['jn', 'Avisos', 'tu búsqueda']] : [])];
  const n = v => (v == null ? '<span class="dim">—</span>' : fmt(v));
  const th = ([k, t, s]) => `<th${M2.sort === k ? ` aria-sort="${M2.dir < 0 ? 'descending' : 'ascending'}"` : ''}${k === 'barrio' ? '' : ' class="num"'}><button data-m2sort="${k}">${t}</button>${s ? `<br><small>${s}</small>` : ''}</th>`;
  const rows = m2Rows(busqueda).map(r => `<tr class="${busqueda && r.mine && M2.scope === 'all' ? 'mine' : ''}">
      <th>${r.avisos == null ? esc(r.barrio) : linkBarrio(r.barrio)}${r.avisos != null && r.avisos < 100 ? ' <small class="dim" title="Menos de 100 avisos: el valor es menos representativo">(pocos datos)</small>' : ''}</th>
      <td class="num">${r.m2 ? fmt(r.m2) : '<span class="dim">no informado</span>'}</td>
      <td class="num">${n(r.precio)}</td>
      <td class="num">${r.p25 ? `${fmt(r.p25)} – ${fmt(r.p75)}` : '<span class="dim">—</span>'}</td>
      <td class="num dim">${n(r.avisos)}</td>
      <td class="num">${r.anios2 ? dec(r.anios2) : '<span class="dim">—</span>'}</td>
      ${busqueda ? `<td class="num">${n(r.jm2)}</td>
      <td class="num dim">${r.jn ? fmt(r.jn) : '—'}</td>` : ''}</tr>`).join('');
  return `
    <p>Cuánto se pide por metro cuadrado en cada barrio, según el monitor de ${esc(R.fuente)}, que mira todo el mercado, con datos al ${esc(R.fecha)}${busqueda ? ', junto con lo que juntó Jacarandá en tu búsqueda' : ''}.${staleHTML(R.fecha)} Para ver cómo cambió con los años, mirá <a href="/precios/evolucion/">El m² en el tiempo</a>.</p>
    <div class="facts">
      <div><b>USD ${fmt(c.m2)}</b><span>el m² en toda la Ciudad (mediana de ${fmt(c.avisos)} avisos)</span></div>
      <div><b>USD ${fmt(R.por_ambientes?.find(a => a.amb === 2)?.precio ?? c.venta2)}</b><span>precio típico de un 2 ambientes</span></div>
      <div><b>${dec(c.anios2)} años</b><span>de alquiler para pagar un 2 ambientes (rinde ${dec(c.renta2)} % por año)</span></div>
      <div><b>${dec(Math.abs(c.cierre))} %</b><span>menos que el precio publicado: lo típico al cerrar la venta</span></div>
    </div>
    ${mapaM2HTML()}
    <div class="m2-tools">
      ${busqueda ? `<div class="radios">${[['mine', 'Tus barrios'], ['all', 'Toda la Ciudad']].map(([v, l]) => `<label><input type="radio" name="m2scope" value="${v}"${M2.scope === v ? ' checked' : ''}><span class="chip">${l}</span></label>`).join('')}</div>` : ''}
      <span class="hint">Tocá el título de una columna para ordenar.</span>
    </div>
    <div class="cmp-wrap"><table class="ref m2t">
      <thead><tr>${cols.map(th).join('')}</tr></thead>
      <tbody>${rows}</tbody>
    </table></div>
    <h2>Cómo leer la tabla</h2>
    <ul class="steps">
      <li><b>Mediana:</b> el valor del medio. La mitad de los avisos está por encima y la mitad por debajo; no se distorsiona con avisos muy caros o muy baratos.</li>
      <li><b>La mitad entre:</b> la mitad de los departamentos del barrio se publica entre esos dos precios (en dólares).${R.detalle ? ` Esto y los años de alquiler son del informe del ${esc(R.detalle.fecha)}.` : ''}</li>
      <li><b>Años de alquiler:</b> cuántos años de alquiler de un 2 ambientes hacen falta para pagar lo que cuesta comprarlo. Menos años quiere decir que comprar para alquilar rinde más.</li>
      ${busqueda ? '<li><b>m² en Jacarandá:</b> puede dar distinto que el del mercado porque tu búsqueda tiene un rango de precios. Con un máximo suele dar más bajo: entran más departamentos chicos, usados o en zonas más baratas del barrio.</li>' : ''}
      <li>Son precios <b>publicados</b>: las ventas se cierran, en mediana, alrededor de un ${dec(Math.abs(c.cierre))} % por debajo.</li>
      ${busqueda?.partidos?.length ? `<li>Esos precios son de la Ciudad: de ${esc(listY(busqueda.partidos))} solo está lo de tu búsqueda.</li>` : ''}
      <li>Si un departamento está muy por debajo del m² de su barrio, vale la pena preguntar por qué: estado, piso, ruido, contrafrente interno, deudas o algún problema legal.</li>
    </ul>
    <p class="src">Fuente: ${fuenteM2()}.</p>`;
}

const usd = v => (v == null ? '<span class="dim">—</span>' : 'USD ' + fmt(v));

// Ordenar la tabla y elegir qué barrios se ven
function wirePrecios(redibujar) {
  document.addEventListener('click', e => {
    const s = e.target.closest('[data-m2sort]');
    if (!s) return;
    const k = s.dataset.m2sort;
    M2.dir = M2.sort === k ? -M2.dir : (k === 'barrio' ? 1 : -1);
    M2.sort = k;
    redibujar();
  });
  document.addEventListener('change', e => {
    if (e.target.name === 'm2scope') { M2.scope = e.target.value; redibujar(); }
  });
}
