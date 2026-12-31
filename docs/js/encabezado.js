'use strict';
// El encabezado y el menú, iguales en todas las páginas (el HTML lo arma herramientas/armar.mjs): el modo claro u
// oscuro, la cantidad de favoritos, qué página está abierta y Salir. Abrir y cerrar el menú (con un clic, el teclado,
// Esc o tocando afuera) lo hace el navegador, con popover.

// ----------------------------------------------------------------------------
// Modo claro / oscuro: "auto" sigue a la compu. Se guarda en este navegador (tema.js lo aplica antes de pintar).
// ----------------------------------------------------------------------------
const THEMES = [['auto', 'Automático (como el equipo)'], ['light', 'Claro'], ['dark', 'Oscuro']];
const darkMQ = matchMedia('(prefers-color-scheme: dark)');
const themePref = () => store('tema') || 'auto';
const isDark = () => document.documentElement.dataset.theme === 'dark';

function applyTheme(pref = themePref()) {
  const dark = pref === 'dark' || (pref === 'auto' && darkMQ.matches), cambia = dark !== isDark();
  document.documentElement.dataset.theme = dark ? 'dark' : 'light';
  $('#temaBtn').textContent = dark ? 'Modo claro' : 'Modo oscuro';
  if (cambia) dispatchEvent(new CustomEvent('jacaranda:tema'));  // (el mapa toma los colores nuevos)
}
function setTheme(pref) { store('tema', pref); applyTheme(pref); }

// ----------------------------------------------------------------------------
// Menú
// ----------------------------------------------------------------------------
// Marca en el menú la página abierta (el buscador, además, al pasar a Favoritos)
function marcarMenu(ruta = location.pathname) {
  for (const a of $$('#menu a, .pub-nav a')) {
    const aca = a.origin === location.origin && !a.hash;
    if (aca && a.pathname === ruta) a.setAttribute('aria-current', 'page');
    else if (aca && a.closest('.pub-nav') && ruta.startsWith(a.pathname)) a.setAttribute('aria-current', 'true');  // un barrio, en «Precio del m²»
    else a.removeAttribute('aria-current');
  }
  $('.pub-nav [aria-current]')?.scrollIntoView({ block: 'nearest', inline: 'center' });  // (en el celular, la barra se desliza)
}

// La cantidad de favoritos: la cuenta y la guarda el buscador; las demás páginas muestran esa
function mostrarFavoritos() {
  const n = Number(guardado('favoritos'));
  for (const el of $$('.fav-n')) el.textContent = n ? fmt(n) : '';
}

// Lo que va con la sesión, en este navegador, empieza con "jacaranda:" (como en preferencias.js)
const guardado = k => { try { return JSON.parse(store(`jacaranda:${k}`)); } catch (e) { return null; } };
const guardar = (k, v) => store(`jacaranda:${k}`, JSON.stringify(v));

// Borra de este navegador la sesión, los datos que se bajaron con ella y todo lo personal: qué departamentos se abrieron, los
// gastos, el ingreso de Créditos. Queda solo cómo se ve la página y qué ya se mostró
const DE_ESTA_COMPU = new Set(['tema', 'horas', 'anchoMapa', 'filtrosOcultos', 'recorridoVisto']);
function olvidar() {
  try {
    for (const k of Object.keys(localStorage)) if (!DE_ESTA_COMPU.has(k)) localStorage.removeItem(k);
    sessionStorage.clear();
  } catch (e) { /* sin almacenamiento: no hay nada que borrar */ }
  delete document.documentElement.dataset.conSesion;  // (el menú vuelve a mostrar «Entrar»)
  return globalThis.caches?.delete('jacaranda-datos').catch(() => {});
}

// Cierra la sesión y vuelve a la portada (antes guarda lo que falte guardar)
async function salir() {
  await window.Jacaranda?.datos?.guardarPendientes().catch(() => {});
  await olvidar();
  location.assign('/');
}

function initEncabezado() {
  applyTheme();
  darkMQ.addEventListener('change', () => { if (themePref() === 'auto') applyTheme(); });
  marcarMenu();
  mostrarFavoritos();
  $('#menuNombre').textContent = guardado('nombre') || '';
  $('#temaBtn').addEventListener('click', () => transicion(() => setTheme(isDark() ? 'light' : 'dark')));
  $('#salirBtn').addEventListener('click', salir);
  const menu = $('#menu');
  // al elegir un link se cierra (si no, seguiría abierto al volver con Atrás)
  menu.addEventListener('click', e => { if (e.target.closest('a')) menu.hidePopover(); });
  // Si en otra pestaña se cambia el modo o se cierra la sesión, acá también
  addEventListener('storage', e => {
    if (e.key === 'tema') applyTheme();
    else if (e.key === 'jacaranda:sesion' && !e.newValue) location.reload();
  });
  // Con Atrás el navegador puede mostrar la página como había quedado: si mientras tanto se cerró la sesión, no
  addEventListener('pageshow', e => {
    if (!e.persisted) return;
    const hay = !!store('jacaranda:sesion');
    if (hay !== ('conSesion' in document.documentElement.dataset)) location.reload();
    else applyTheme();
  });
}
initEncabezado();
