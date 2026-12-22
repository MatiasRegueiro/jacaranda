'use strict';
// Página que no existe (404.html, la sirve GitHub Pages para cualquier dirección sin archivo): si es una dirección
// vieja o parecida a una que existe, lleva a esa; si no, muestra los links.

const DESTINOS = [
  [/^\/(buscador|app|inicio|index)\/?$/i, '/buscar/'],
  [/^\/(credito|creditos|credito-hipotecario|hipotecario|hipoteca)s?\/?$/i, '/creditos-hipotecarios/'],
  [/^\/(gastos|gastos-de-compra|compra|escritura)\/?$/i, '/gastos/compra/'],
  [/^\/(gastos-de-venta|venta|vender)\/?$/i, '/gastos/venta/'],
  [/^\/(precio|m2|precio-m2|precios-m2|precio-del-m2)\/?$/i, '/precios/'],
  [/^\/(donde|alcanza|presupuesto|cuanto-me-alcanza)\/?$/i, '/donde-me-alcanza/'],
  [/^\/(guias|guia|glosario)\/?$/i, '/ayuda/'],
  [/^\/(favorito|favs)\/?$/i, '/favoritos/'],
  [/^\/(ajuste|configuracion|cuenta)\/?$/i, '/ajustes/'],
];

// /depto/zo:123 o /ficha/zo:123 → /depto/?id=zo:123
function destinoDe(ruta, consulta) {
  const ficha = /^\/(depto|ficha|departamento)\/([^/]+)\/?$/i.exec(ruta);
  if (ficha) return `/depto/?id=${encodeURIComponent(decodeURIComponent(ficha[2]))}`;
  for (const [re, a] of DESTINOS) if (re.test(ruta)) return a + consulta;
  return null;
}

const a = destinoDe(location.pathname, location.search);
if (a) location.replace(a + location.hash);
else document.getElementById('perdida').hidden = false;
