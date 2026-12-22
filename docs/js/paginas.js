'use strict';
// Lo que comparten las páginas que se abren sin entrar. Cada una arma lo suyo con abrirPagina: en js/paginas/ o, la
// ayuda, en guias.js.

const consulta = new URLSearchParams(location.search);

// Arma la página en #herramienta (armar recibe la caja); si algo falla, lo dice
async function abrirPagina(armar) {
  const caja = $('#herramienta');
  try {
    await armar(caja);
  } catch (e) {
    keepError(e.message, 'abrirPagina');
    caja.innerHTML = `<div class="empty"><h2>No se pudo armar la página</h2><p>${esc(e.message)}. Probá recargarla.</p></div>`;
  }
}
