'use strict';
// Los botones que nombran los textos (la ayuda, los ajustes, los avisos): se dibujan como son de verdad, sin que se
// puedan tocar, para reconocerlos en la página. boton('Capas') da uno; conBotones cambia los “Capas” de un texto.

const dibujito = d => `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="${d}"/></svg>`;

// Nombre: [cómo se ve (ver .bt en estilos.css), lo que lleva adelante, lo que lleva atrás]
const BOTONES = {
  // el encabezado
  'Buscar novedades': ['lleno'],
  Favoritos: ['oscuro', '<i>♥</i>'],
  Menú: ['oscuro', dibujito('M4 7h16M4 12h16M4 17h16')],
  // los filtros
  Filtros: ['pastilla fuerte', dibujito('M4 8h7M17 8h3M4 16h3M13 16h7M11.6 8a2.4 2.4 0 1 0 4.8 0a2.4 2.4 0 1 0-4.8 0M7.6 16a2.4 2.4 0 1 0 4.8 0a2.4 2.4 0 1 0-4.8 0')],
  Asistente: ['borde', '<i>✦</i>'],
  'Mis filtros': ['borde violeta'],
  'Limpiar filtros': ['enlace'],
  Aplicar: ['lleno'],
  // la lista
  Nuevos: ['pastilla fina'],
  Bajaron: ['pastilla fina'],
  'Buen precio': ['pastilla fina'],
  Comparar: ['borde'],
  Descartar: ['borde'],
  'solo la lista': ['borde', dibujito('M9 6h11.5M9 12h11.5M9 18h11.5M4 6h.01M4 12h.01M4 18h.01')],
  'las dos cosas': ['borde', dibujito('M3 4.5h18v15H3zM10.5 4.5v15M5.5 9h2.5M5.5 12h2.5M5.5 15h2.5')],
  'solo el mapa': ['borde', dibujito('M12 21s-6-6-6-10.8a6 6 0 0 1 12 0c0 4.8-6 10.8-6 10.8zM9.8 10.2a2.2 2.2 0 1 0 4.4 0a2.2 2.2 0 1 0-4.4 0')],
  'Ya lo viste': ['foto', '', '<b>×</b>'],
  // el mapa
  Capas: ['pastilla', dibujito('M12 4l8.5 4.5L12 13 3.5 8.5zM4 12.4l8 4.3 8-4.3M4 16.2l8 4.3 8-4.3')],
  Referencias: ['borde', '<small>▸</small>'],
  'Dibujar una zona': ['pastilla', dibujito('M5 19l1-4L16 5l3 3L9 18zM14 7l3 3')],
  'Solo lo que se ve': ['pastilla', '<i class="casilla"></i>'],
  Acercar: ['enlace'],
  'Sol y sombra': ['pastilla', dibujito('M12 8a4 4 0 1 0 0 8 4 4 0 0 0 0-8zM12 3v2M12 19v2M3 12h2M19 12h2M5.6 5.6 7 7M17 17l1.4 1.4M18.4 5.6 17 7M7 17l-1.4 1.4')],
  'Robos y hurtos': ['pastilla', dibujito('M12 4l7 2.5V12c0 4-3 6.7-7 8-4-1.3-7-4-7-8V6.5z')],
  Obras: ['pastilla', dibujito('M7 20V4M7 4h12M7 4l-3 4h3M5 20h4M7 8l5-4M16 4v5M14.5 9h3v3h-3z')],
  // la ficha
  'Volver a la lista': ['enlace', dibujito('M14.5 5.5 8 12l6.5 6.5')],
  Anterior: ['borde', dibujito('M14.5 5.5 8 12l6.5 6.5')],
  Siguiente: ['borde', '', dibujito('M9.5 5.5 16 12l-6.5 6.5')],
  'Marcar como no visto': ['enlace'],
  // los favoritos
  Excel: ['borde'],
  PDF: ['borde'],
  // las herramientas y el recorrido
  'Ver detalle': ['pastilla fina'],
  Saltar: ['enlace'],
  'Leer ahora': ['borde'],
  'Ver más viejos': ['borde'],
  'Ver los jacarandás en el mapa': ['enlace'],
  // lo que se despliega
  'Más características': ['abre', '›'],
  'Dólar, UVA y supuestos': ['abre', '<i>▸</i>'],
  'Más datos del aviso': ['abre tinta', '<i>▸</i>'],
};

function boton(nombre) {
  const [clase, antes = '', despues = ''] = BOTONES[nombre];
  return `<span class="bt ${clase}">${antes && `${antes}&nbsp;`}${nombre}${despues && `&nbsp;${despues}`}</span>`;
}

// En un texto ya escapado, los que van entre comillas: “Buscar novedades”
const conBotones = html => html.replace(/“([^”<]+)”/g, (igual, nombre) => (Object.hasOwn(BOTONES, nombre) ? boton(nombre) : igual));

// Una opción de los filtros, con el color de cómo quedó: 2 obligatoria, 1 deseable, -1 excluida, 0 sin marcar
const opcion = (texto, estado = 0) => `<span class="chip demo${estado ? ` s${estado}` : ''}">${texto}</span>`;
// Dónde está algo en los filtros: enFiltros('Antigüedad')
const enFiltros = grupo => `${boton('Filtros')} → <b>${grupo}</b>`;
