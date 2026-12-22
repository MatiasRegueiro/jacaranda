'use strict';
// La página /gastos/venta/

abrirPagina(async caja => {
  await diaPublico();
  dondeDelLink();
  caja.innerHTML = ventaHTML(numeroDe('precio') || 100000);
  updateVenta();
  wireVenta();
});
