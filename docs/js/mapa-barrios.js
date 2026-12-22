'use strict';
// El mapa de colores de los barrios de la Ciudad (un dibujo SVG, sin mapa de calles): lo usan los precios por barrio, la
// página de cada uno y «¿Dónde me alcanza?». Cada barrio lleva a su página; los mismos valores están siempre en una
// tabla, que es la que leen los lectores de pantalla.

const BARRIOS = { ancho: 1, alto: 1, lista: [] };  // lista: [{ nombre, comuna, d, x, y, r, vecinos }] (datos/barrios.json)

async function cargarBarrios() {
  const { ancho, alto, barrios } = await (await fetch(`${SITIO}datos/barrios.json`)).json();
  Object.assign(BARRIOS, { ancho, alto, lista: barrios });
}

// "Villa del Parque" → "villa-del-parque" (igual que en herramientas/paginas.mjs)
const direccionDe = barrio => `/precios/${barrio.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/ /g, '-')}/`;
const linkBarrio = barrio => `<a href="${direccionDe(barrio)}">${esc(barrio)}</a>`;

// de(nombre) → { clase: 'q0' a 'q4', 'sin' o 'gris'; tip: lo que dice al pasar el mouse (ya escapado) }
function mapaBarriosHTML(de, { titulo, elegido = '' }) {
  const formas = BARRIOS.lista.map(b => {
    const { clase, tip } = de(b.nombre);
    return `<a href="${direccionDe(b.nombre)}" tabindex="-1"><path class="${clase}${b.nombre === elegido ? ' elegido' : ''}" d="${b.d}" data-tip="${esc(`<b>${esc(b.nombre)}</b>${tip ? `<br>${tip}` : ''}`)}"/></a>`;
  });
  // el nombre, en los que entra (en uno o dos renglones)
  const nombres = BARRIOS.lista.map(b => {
    const palabras = b.nombre.split(' '), corte = palabras.length > 2 ? palabras.length - 1 : 1;
    const lineas = b.nombre.length > 9 && palabras.length > 1 ? [palabras.slice(0, corte).join(' '), palabras.slice(corte).join(' ')] : [b.nombre];
    if (Math.max(...lineas.map(l => l.length)) * 11 > b.r * 2.9 || lineas.length * 12 > b.r) return '';
    return `<text class="${b.nombre === elegido ? 'q4' : de(b.nombre).clase}">${lineas.map((l, i) => `<tspan x="${b.x}" y="${b.y + 7 + (i - (lineas.length - 1) / 2) * 23}">${esc(l)}</tspan>`).join('')}</text>`;
  });
  const uno = BARRIOS.lista.find(b => b.nombre === elegido);
  return `<div class="mb"><svg viewBox="-6 -6 ${BARRIOS.ancho + 12} ${BARRIOS.alto + 12}" role="img" aria-label="${esc(titulo)}. Los valores están en la tabla.">
      <g>${formas.join('')}${uno ? `<path class="borde" d="${uno.d}"/>` : ''}</g><g class="mb-n" aria-hidden="true">${nombres.join('')}</g></svg><div class="mb-tip" hidden></div></div>`;
}

// Referencias: [[clase, texto], …]
const refsBarrios = refs => `<div class="mb-refs">${refs.map(([c, t]) => `<span><i class="${c}"></i>${t}</span>`).join('')}</div>`;

// Corta los valores en 5 grupos con la misma cantidad de barrios: devuelve { clase(v), refs(formato) }
function enQuintos(valores) {
  const v = valores.filter(x => x != null).sort((a, b) => a - b), cortes = [1, 2, 3, 4].map(i => v[Math.floor(v.length * i / 5)]);
  return {
    clase: x => (x == null ? 'sin' : `q${cortes.filter(c => x >= c).length}`),
    refs: f => [...[v[0], ...cortes].map((desde, i) => [`q${i}`, i === 4 ? `${f(desde)} o más` : `${f(desde)} a ${f(cortes[i] - 1)}`]), ...(valores.includes(null) ? [['sin', 'Sin dato']] : [])],
  };
}

// El cartelito que sigue al mouse (con el dedo no hace falta: al tocar se abre la página del barrio)
document.addEventListener('pointermove', e => {
  const caja = e.target.closest?.('.mb'), tip = $('.mb-tip:not([hidden])'), forma = e.target.closest?.('[data-tip]');
  if (tip && tip.parentElement !== caja) tip.hidden = true;
  if (!caja || e.pointerType === 'touch') return;
  const mio = $('.mb-tip', caja), r = caja.getBoundingClientRect();
  mio.hidden = !forma;
  if (!forma) return;
  if (mio.innerHTML !== forma.dataset.tip) mio.innerHTML = forma.dataset.tip;
  const x = e.clientX - r.left, y = e.clientY - r.top;
  mio.style.left = `${Math.min(x + 14, r.width - mio.offsetWidth)}px`;
  mio.style.top = `${y + 16 + mio.offsetHeight > r.height ? y - 10 - mio.offsetHeight : y + 16}px`;
});
