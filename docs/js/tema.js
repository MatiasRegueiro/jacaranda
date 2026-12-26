/* Lo que se decide antes de pintar, para que nada parpadee: el modo claro u oscuro y si hay una sesión abierta (qué
   muestra el encabezado). Va aparte de lo demás (docs/juntos/): la página lo espera, y no permite código suelto en el HTML. */
try {
  const t = localStorage.getItem('tema') || 'auto';
  document.documentElement.dataset.theme = t === 'dark' || (t === 'auto' && matchMedia('(prefers-color-scheme: dark)').matches) ? 'dark' : 'light';
  if (localStorage.getItem('jacaranda:sesion')) document.documentElement.dataset.conSesion = '';
} catch (e) { /* sin almacenamiento: modo claro y sin sesión */ }
