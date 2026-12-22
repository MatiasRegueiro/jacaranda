'use strict';
// La página /precios/evolucion/

abrirPagina(async caja => {
  // con la sesión, además, los avisos que junta Jacarandá y los barrios de tu búsqueda
  if (await window.Jacaranda.listo) EV.mios = (await window.Jacaranda.datos.meta().catch(() => ({}))).barrios || [];
  await loadEvol();
  evElegir(consulta.get('barrio'), consulta.get('serie'));
  caja.innerHTML = `<div class="help-body wide" id="evWrap">${evInner()}</div>`;
  evDraw();
  wireEvol();
});
