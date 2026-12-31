'use strict';
// Utilidades que comparten todas las páginas: el buscador, Ajustes, Estado y las que se abren sin entrar. Es un script
// común (no un módulo): lo que declara lo usan los demás.

// La raíz del sitio (js/ está en la raíz): para pedir datos/… y enlazar las páginas desde cualquier carpeta
const SITIO = (() => {
  try { return new URL('..', document.currentScript.src).href; } catch (e) { return `${location.origin}/`; }
})();
// El dólar y la UVA del día: en el buscador, los de la última búsqueda; en las páginas abiertas, los que se piden al
// abrirlas (js/dia.js). Si no hay, las calculadoras usan sus valores de referencia.
const DIA = { dolar: null, uva: null, fuente: '' };

// La página queda guardada en el aparato y abre sin esperar a la red (sw.js). Si ya había una más nueva, se avisa
addEventListener('load', () => { navigator.serviceWorker?.register(`${SITIO}sw.js`).catch(() => {}); });
navigator.serviceWorker?.addEventListener('message', e => { if (e.data === 'version-nueva') ofrecerVersionNueva(); });

function ofrecerVersionNueva() {
  if ($('.version-nueva')) return;
  $('.update-bar')?.remove();  // (otro aviso, en el mismo lugar: vuelve a salir después de recargar)
  const bar = document.createElement('div');
  bar.className = 'update-bar version-nueva';
  bar.setAttribute('role', 'status');
  bar.innerHTML = 'Hay una versión nueva de Jacarandá. <button class="primary small">Recargar</button><button class="link" aria-label="Más tarde">Más tarde</button>';
  $('.primary', bar).addEventListener('click', async () => {
    // (si no, se usaría la guardada: la de sw.js o la del navegador)
    await caches.open('jacaranda-pagina-1').then(c => c.delete(location.pathname)).catch(() => {});
    await fetch(location.href, { cache: 'reload' }).catch(() => {});
    location.reload();
  });
  $('.link', bar).addEventListener('click', () => bar.remove());
  document.body.appendChild(bar);
}

const $ = (s, el = document) => el.querySelector(s);
const $$ = (s, el = document) => [...el.querySelectorAll(s)];
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
// Enlaces y fotos que vienen de afuera: solo direcciones web comunes (nunca "javascript:" u otros esquemas)
const safeUrl = u => (/^https?:\/\//i.test(u || '') ? u : '#');
const NUM = new Intl.NumberFormat('es-AR', { maximumFractionDigits: 0 });  // uno solo: crearlo en cada número es lento
const fmt = n => (n == null || isNaN(n) ? '' : NUM.format(Math.round(n)));

// Los casilleros de números enteros (plata, metros) llevan puntos de miles, que se acomodan mientras se escribe
const enteroHTML = (atributos, v, ph = '') => `<input type="text" inputmode="numeric" autocomplete="off" ${atributos} value="${fmt(v)}"${ph ? ` placeholder="${esc(ph)}"` : ''}>`;
const enteroDe = el => { const d = el.value.replace(/\D/g, '').slice(0, 12); return d === '' ? null : Number(d); };
// Lo que dice un campo de una calculadora: una casilla, un entero con puntos o un número con decimales
const valorDe = el => (el.type === 'checkbox' ? el.checked : (el.inputMode === 'numeric' ? enteroDe(el) : Number(el.value)) || 0);
document.addEventListener('input', e => {
  const el = e.target;
  if (el.inputMode !== 'numeric' || !el.setSelectionRange) return;
  let faltan = el.value.slice(el.selectionEnd).replace(/\D/g, '').length;  // los números que quedan a la derecha del cursor
  el.value = fmt(enteroDe(el));
  let i = el.value.length;
  while (i && (faltan || el.value[i - 1] === '.')) if (/\d/.test(el.value[--i])) faltan--;
  el.setSelectionRange(i, i);
}, true);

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
const conMayuscula = t => t && t[0].toUpperCase() + t.slice(1);
const listY = (a, y = 'y') => (a.length > 1 ? `${a.slice(0, -1).join(', ')} ${y} ${a[a.length - 1]}` : a[0] || '');
const debounce = (fn, ms) => { let t; return (...a) => { clearTimeout(t); t = setTimeout(() => fn(...a), ms); }; };

// Fechas "AAAA-MM-DD" en la hora de acá (toISOString da la de Greenwich: después de las 21 h ya era mañana)
const isoDate = d => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const todayISO = () => isoDate(new Date());
const daysAgoISO = n => { const d = new Date(); d.setDate(d.getDate() - n); return isoDate(d); };
// Días de calendario entre una fecha "AAAA-MM-DD" y hoy (ayer = 1, aunque hayan pasado menos de 24 horas)
const daysSince = iso => {
  if (!iso) return 9999;
  const [y, m, d] = iso.slice(0, 10).split('-').map(Number), t = new Date();
  return Math.round((new Date(t.getFullYear(), t.getMonth(), t.getDate()) - new Date(y, m - 1, d)) / 86400000);
};
// "hoy", "ayer", "hace 3 días"
const daysText = iso => { const d = daysSince(iso); return d <= 0 ? 'hoy' : d === 1 ? 'ayer' : `hace ${d} días`; };

// Un aviso corto, abajo. boton: { texto, hacer }, por ejemplo para deshacer
function toast(msg, ms = 3200, boton = null) {
  let t = $('#toast');
  if (!t) {
    t = Object.assign(document.createElement('div'), { id: 'toast', className: 'toast' });
    t.setAttribute('role', 'status');
    document.body.append(t);
  }
  t.innerHTML = conBotones(esc(msg));
  const cerrar = () => { t.classList.remove('show'); $('button', t)?.remove(); };  // (escondido, que no se llegue con el teclado)
  if (boton) {
    const b = Object.assign(document.createElement('button'), { type: 'button', textContent: boton.texto });
    b.addEventListener('click', () => { cerrar(); boton.hacer(); });
    t.append(b);
  }
  t.classList.add('show');
  clearTimeout(toast._t);
  toast._t = setTimeout(cerrar, ms);
}

// Una pregunta antes de algo que no se puede deshacer: devuelve true si se acepta. escribir: la palabra que hay que
// escribir para confirmar (para lo que borra todo).
function preguntar(texto, { si = 'Aceptar', peligro = false, escribir = '' } = {}) {
  const d = document.createElement('dialog');
  d.className = 'pregunta';
  d.innerHTML = `<form method="dialog">
      <p></p>
      ${escribir ? `<label>Para confirmar, escribí ${escribir}<input type="text" autocomplete="off" autocapitalize="characters" spellcheck="false"></label>` : ''}
      <div class="row-btns"><button class="ghost" value="no" formnovalidate>Cancelar</button><button class="${peligro ? 'danger lleno' : 'primary'}" value="si"${escribir ? ' disabled' : ''}></button></div>
    </form>`;
  $('p', d).textContent = texto;
  const ok = $('[value=si]', d), campo = $('input', d);
  ok.textContent = si;
  campo?.addEventListener('input', () => { ok.disabled = campo.value.trim().toUpperCase() !== escribir; });
  // (Enter en el campo elige el primer botón: sin la palabra bien escrita, no hace nada)
  campo?.addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); if (!ok.disabled) d.close('si'); } });
  d.addEventListener('click', e => { if (e.target === d) d.close('no'); });
  document.body.append(d);
  d.showModal();
  (campo || (peligro ? $('[value=no]', d) : ok)).focus();
  return new Promise(resolver => d.addEventListener('close', () => { setTimeout(() => d.remove(), 200); resolver(d.returnValue === 'si'); }, { once: true }));  // (después de apagarse)
}

// Los últimos errores de cualquier página, para el diagnóstico de Ajustes ("Si algo no anda")
const ERRORES = 'jacaranda:errores';
const leerErrores = () => { try { return JSON.parse(store(ERRORES) || '[]'); } catch (e) { return []; } };
function keepError(msg, where = '') {
  const e = { at: new Date().toISOString().slice(0, 19), en: location.pathname, msg: String(msg).slice(0, 300), where };
  store(ERRORES, JSON.stringify([...leerErrores(), e].slice(-10)));
}
// (el código va junto y achicado: qué archivo y renglón es, lo dice «node herramientas/armar.mjs --donde»)
addEventListener('error', e => { if (e.message) keepError(e.message, `${(e.filename || '').split('/').pop().split('?')[0]}:${e.lineno || ''}:${e.colno || ''}`); });
// (si el fundido entre dos páginas no llega a hacerse, Chrome lo avisa como error: no lo es)
addEventListener('unhandledrejection', e => { const msg = e.reason?.message || e.reason || 'promesa rechazada'; if (!/\btransition\b/i.test(msg)) keepError(msg); });
