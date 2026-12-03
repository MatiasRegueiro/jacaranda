/* Modo claro u oscuro antes de pintar, para que no parpadee (archivo aparte: la página no permite código suelto en el HTML) */
try {
  const t = localStorage.getItem('tema') || 'auto';
  document.documentElement.dataset.theme = t === 'dark' || (t === 'auto' && matchMedia('(prefers-color-scheme: dark)').matches) ? 'dark' : 'light';
} catch (e) { /* sin almacenamiento: queda el modo claro */ }
