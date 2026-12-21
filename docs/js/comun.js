'use strict';
// Utilidades que comparten el buscador (index.html) y las páginas que se abren sin entrar (créditos, gastos,
// precios y ayuda). Es un script común: lo que declara lo usan los demás.

// La raíz del sitio (js/ está en la raíz): para pedir datos/… y enlazar las páginas desde cualquier carpeta
const SITIO = (() => {
  try { return new URL('..', document.currentScript.src).href; } catch (e) { return `${location.origin}/`; }
})();
// El dólar y la UVA del día: en el buscador, los de la última búsqueda; en las páginas abiertas, los que se piden al
// abrirlas (js/paginas.js). Si no hay, las calculadoras usan sus valores de referencia.
const DIA = { dolar: null, uva: null, fuente: '' };

const $ = (s, el = document) => el.querySelector(s);
const $$ = (s, el = document) => [...el.querySelectorAll(s)];
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
// Enlaces y fotos que vienen de afuera: solo direcciones web comunes (nunca "javascript:" u otros esquemas)
const safeUrl = u => (/^https?:\/\//i.test(u || '') ? u : '#');
const NUM = new Intl.NumberFormat('es-AR', { maximumFractionDigits: 0 });  // uno solo: crearlo en cada número es lento
const fmt = n => (n == null || isNaN(n) ? '' : NUM.format(Math.round(n)));
const dmy = iso => iso.slice(0, 10).split('-').reverse().join('/');
function store(k, v) { try { if (v === undefined) return localStorage.getItem(k); localStorage.setItem(k, v); } catch (e) { return null; } }
// Fechas de los datos que se cargan a mano: "noviembre de 2026", "1 de noviembre de 2026" o "2026-12-20"
const MESES = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre'];
function dataDate(text) {
  const t = String(text || '').trim().toLowerCase();
  let m = /^(\d{4})-(\d{2})-(\d{2})/.exec(t);
  if (m) return new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
  m = /^(?:(\d{1,2}) de )?([a-zá-ú]+) de (\d{4})$/.exec(t);
  const mes = m ? MESES.indexOf(m[2].replace('setiembre', 'septiembre')) : -1;
  // sin día: el último del mes (el dato vale para todo ese mes)
  return mes < 0 ? null : m[1] ? new Date(Number(m[3]), mes, Number(m[1])) : new Date(Number(m[3]), mes + 1, 0);
}
// Si un dato cargado a mano ya tiene más de tantos días, un aviso para revisarlo ('' si está al día)
function staleHTML(text, dias = 45, now = new Date()) {
  const d = dataDate(text);
  if (!d || (now - d) / 86400000 <= dias) return '';
  return ` <span class="stale">Tiene más de ${dias} días: puede haber cambiado.</span>`;
}
const median = arr => {
  const a = arr.filter(v => v != null && isFinite(v)).sort((x, y) => x - y);
  if (!a.length) return null;
  const m = a.length >> 1;
  return a.length % 2 ? a[m] : (a[m - 1] + a[m]) / 2;
};
const dec = v => String(v).replace('.', ',');
const listY = (a, y = 'y') => (a.length > 1 ? `${a.slice(0, -1).join(', ')} ${y} ${a[a.length - 1]}` : a[0] || '');
