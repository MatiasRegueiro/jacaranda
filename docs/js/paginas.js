'use strict';
// Lo que comparten las páginas que se abren sin entrar. Cada una arma lo suyo con abrirPagina: las calculadoras en
// js/paginas/, y los precios, la evolución y la ayuda en su archivo.

const consulta = new URLSearchParams(location.search);

// Arma la página en #herramienta (armar recibe la caja); si algo falla, lo dice
async function abrirPagina(armar) {
  const caja = $('#herramienta');
  try {
    await armar(caja);
  } catch (e) {
    keepError(e.message, 'abrirPagina');
    caja.innerHTML = `<div class="empty"><h3>No se pudo armar la página</h3><p>${esc(e.message)}. Probá recargarla.</p></div>`;
  }
}
