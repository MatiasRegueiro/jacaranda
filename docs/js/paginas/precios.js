'use strict';
// La página /precios/

abrirPagina(async caja => {
  await Promise.all([loadM2Ref(), cargarBarrios()]);
  let busqueda = null;
  const dibujar = () => { caja.innerHTML = `<div class="help-body wide">${helpM2(busqueda)}</div>`; };
  dibujar();
  wirePrecios(dibujar);
  // con la sesión, además, lo que juntó Jacarandá en tu búsqueda (la lista tarda un poco más)
  if (!(await window.Jacaranda.listo)) return;
  try {
    const { datos } = window.Jacaranda, [meta, { items }] = await Promise.all([datos.meta(), datos.lista()]);
    recordarMercado(meta);
    busqueda = { mias: new Set([...meta.barrios, ...meta.partidos]), avisos: items.filter(x => !x.gn), partidos: meta.partidos };
    dibujar();
  } catch (e) {
    toast(`No se pudo leer tu búsqueda: ${e.message}`);
  }
});
