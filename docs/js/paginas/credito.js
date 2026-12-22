'use strict';
// La página /creditos-hipotecarios/

abrirPagina(async caja => {
  await Promise.all([loadCreditos(), diaPublico({ uva: true })]);
  dondeDelLink();
  CR.precio = numeroDe('precio') || CR.precio;
  CR.m2 = numeroDe('m2');
  caja.innerHTML = creditoHTML();
  updateCredito();
  wireCredito();
});
