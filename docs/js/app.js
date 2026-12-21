'use strict';
// La interfaz ahora está en js/app/*.js. Este archivo queda unos días para las páginas que siguen abiertas con la
// versión anterior: al ver que cambió, ofrecen recargar. Si igual lo carga una página vieja (guardada en el
// navegador), se recarga una vez para leer la nueva.
try {
  if (!document.querySelector('script[src*="js/app/"]') && !sessionStorage.getItem('jacaranda-recarga')) {
    sessionStorage.setItem('jacaranda-recarga', '1');
    location.reload();
  }
} catch (e) {
  // sin sessionStorage: no se recarga sola (la página vieja ofrece recargar)
}
