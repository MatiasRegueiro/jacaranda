'use strict';
// La página /gastos/compra/

abrirPagina(async caja => {
  await diaPublico();
  dondeDelLink();
  caja.innerHTML = calcHTML(numeroDe('precio') || 100000);
  updateCalc();
  wireCalc();
  // «Simular un crédito», con el precio que está puesto
  caja.addEventListener('click', e => {
    const c = e.target.closest('[data-credito]');
    if (!c) return;
    const [precio, m2, where] = c.dataset.credito.split('|');
    irACredito(($('#calcPrice') && enteroDe($('#calcPrice'))) || Number(precio), Number(m2) || null, where);
  });
});
