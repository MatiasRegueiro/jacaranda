// Las páginas del sitio: qué dirección, título, permisos (Content-Security-Policy) y scripts tiene cada una, y la
// plantilla común (el <head>, el encabezado, el menú y el pie). armar.mjs las escribe en docs/.
import { readFileSync } from "node:fs";

const plantilla = (nombre) => readFileSync(new URL(`plantillas/${nombre}.html`, import.meta.url), "utf8").trimEnd();
const SITIO = "https://jacaranda.dev.ar/";

// Los 48 barrios de la Ciudad: cada uno tiene su página de precios
const BARRIOS = JSON.parse(readFileSync(new URL("../docs/datos/barrios.json", import.meta.url), "utf8")).barrios.map((b) => b.nombre);
// "Villa del Parque" → "villa-del-parque" (igual que en docs/js/mapa-barrios.js)
export const direccionDe = (barrio) => barrio.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/ /g, "-");

const LEMA = "Departamentos en venta en la Ciudad de Buenos Aires y la zona norte, de todos los portales en un solo lugar.";
const GITHUB = "https://api.github.com";
const DOLAR = "https://dolarapi.com";
const UVA = ["https://api.bcra.gob.ar", "https://api.argentinadatos.com"];
// El mapa: las calles (OpenFreeMap), la foto satelital (Esri) y las imágenes de ruido y delitos (blob:)
const MAPA = ["https://tiles.openfreemap.org", "https://server.arcgisonline.com", "blob:"];
const DIRECCIONES = ["https://servicios.usig.buenosaires.gob.ar", "https://apis.datos.gob.ar", "https://nominatim.openstreetmap.org"];

const COMUNES = ["comun", "botones", "movimiento", "encabezado"];
// Los scripts comunes de una página, en orden: armar.mjs los junta en docs/juntos/<pagina>.js
export const scriptsDe = (p) => [...COMUNES, ...p.scripts];

// Las copias del buscador: la misma página, con la dirección de una ficha o de Favoritos (ver js/app/rutas.js)
const BUSCADOR = {
  pagina: "buscador",
  descripcion: LEMA,
  sesion: "pedida",
  conectar: [GITHUB, ...DIRECCIONES, ...MAPA],
  mapa: true,
  fotos: true,
  scripts: ["base", "progreso", "zonaprop", "calculadoras", "credito", "recorrido", "series", "mapa", "app/iconos", "app/inicio", "app/analisis",
    "app/carga", "app/guardados", "app/filtros", "asistente", "app/evaluar", "app/activos", "app/lista", "app/descarte", "app/fotos", "app/capas", "app/mapa", "app/calle", "app/zona", "app/cerca", "app/sombra", "app/detalle", "app/busqueda", "app/frases", "app/eventos", "app/ventanas", "app/rutas", "app/pestanias", "exportar", "pdf", "favoritos-pdf"],
};

const PRIVADA = { sesion: "pedida", conectar: [GITHUB] };

export const PAGINAS = [
  { ruta: "", pagina: "portada", titulo: "Jacarandá", descripcion: LEMA, sesion: "portada", conectar: [GITHUB], scripts: [] },
  { ruta: "buscar", vista: "buscar", titulo: "Buscador", ...BUSCADOR },
  { ruta: "depto", vista: "depto", titulo: "Departamento", ...BUSCADOR },
  { ruta: "favoritos", vista: "favoritos", titulo: "Favoritos", ...BUSCADOR },
  { ruta: "ajustes", pagina: "ajustes", titulo: "Ajustes", descripcion: LEMA, ...PRIVADA, scripts: ["base", "progreso", "zonaprop", "ajustes"] },
  { ruta: "estado", pagina: "estado", titulo: "Estado de la búsqueda", descripcion: LEMA, ...PRIVADA, scripts: ["base", "progreso", "corridas", "estado"] },
  {
    ruta: "creditos-hipotecarios", pagina: "credito", titulo: "Crédito hipotecario UVA",
    descripcion: "Cuánto te presta cada banco para comprar un departamento, cuánto pagarías por mes y cuánto ahorro necesitás.",
    conectar: [DOLAR, ...UVA], scripts: ["calculadoras", "credito", "paginas", "dia", "paginas/credito"],
  },
  {
    ruta: "gastos/compra", pagina: "compra", titulo: "Gastos de compra",
    descripcion: "Cuánta plata hace falta además del precio al comprar un departamento en la Ciudad o en la Provincia.",
    conectar: [DOLAR], scripts: ["calculadoras", "paginas", "dia", "paginas/compra"],
  },
  {
    ruta: "gastos/venta", pagina: "venta", titulo: "Gastos de venta",
    descripcion: "Cuánto te queda al vender un departamento en la Ciudad o en la Provincia, después de los gastos.",
    conectar: [DOLAR], scripts: ["calculadoras", "paginas", "dia", "paginas/venta"],
  },
  {
    ruta: "precios", pagina: "precios", titulo: "Precio del m² por barrio",
    descripcion: "Cuánto se pide por metro cuadrado en cada barrio de la Ciudad de Buenos Aires.",
    sesion: "opcional", conectar: [GITHUB], scripts: ["paginas", "mapa-barrios", "precios", "paginas/precios"],
  },
  ...BARRIOS.map((barrio) => ({
    ruta: `precios/${direccionDe(barrio)}`, pagina: "barrio", barrio, titulo: `Precio del m² en ${barrio}`,
    descripcion: `Cuánto se pide por metro cuadrado en ${barrio}, cómo cambió y cómo se compara con sus vecinos.`,
    sesion: "opcional", conectar: [GITHUB], scripts: ["paginas", "mapa-barrios", "precios", "series", "evolucion", "paginas/barrio"],
  })),
  {
    ruta: "donde-me-alcanza", pagina: "donde", titulo: "¿Dónde me alcanza?",
    descripcion: "Con tu presupuesto, en qué barrios de la Ciudad entra un departamento de los ambientes y metros que buscás.",
    sesion: "opcional", conectar: [GITHUB, DOLAR], scripts: ["calculadoras", "paginas", "dia", "mapa-barrios", "precios", "series", "paginas/donde"],
  },
  {
    ruta: "precios/evolucion", pagina: "evolucion", titulo: "El m² en el tiempo",
    descripcion: "Cómo cambió el precio del metro cuadrado en cada barrio de la Ciudad de Buenos Aires desde 2006.",
    sesion: "opcional", conectar: [GITHUB], scripts: ["paginas", "series", "evolucion", "paginas/evolucion"],
  },
  {
    ruta: "ayuda", pagina: "ayuda", titulo: "Ayuda y guías",
    descripcion: "Cómo se usa Jacarandá, qué revisar antes de comprar un departamento y las palabras de los avisos.",
    scripts: ["paginas", "guias"],
  },
  {
    archivo: "404.html", pagina: "perdida", titulo: "No existe esa página", descripcion: LEMA, scripts: ["redireccion"],
    cuerpo: () => plantilla("404"),
  },
];

// ----------------------------------------------------------------------------
// El menú: [grupo, [[dirección, texto, opciones]]]
// ----------------------------------------------------------------------------
// Las herramientas, en el orden del menú y de la barra de arriba (barra: el nombre corto; sin él, va solo en el menú)
const HERRAMIENTAS = [
  ["/donde-me-alcanza/", "¿Dónde me alcanza?", { barra: "¿Dónde me alcanza?" }],
  ["/precios/", "Precio del m²", { barra: "Precio del m²" }],
  ["/precios/evolucion/", "El m² en el tiempo"],
  ["/creditos-hipotecarios/", "Crédito hipotecario", { barra: "Crédito" }],
  ["/gastos/compra/", "Gastos de compra", { barra: "Gastos de compra" }],
  ["/gastos/venta/", "Gastos de venta", { barra: "Gastos de venta" }],
];

const MENU = [
  ["Buscar", [
    ["/buscar/", "Buscador", { sesion: true }],
    ["/favoritos/", 'Favoritos <span class="fav-n"></span>', { sesion: true, id: "menuFavoritos" }],
    ["/estado/", "Estado de la búsqueda", { sesion: true }],
    ["/", "Entrar", { sinSesion: true }],
  ]],
  ["Herramientas", HERRAMIENTAS],
  ["Guías", [
    ["/ayuda/", "Ayuda"],
    ["/ayuda/#visita", "Antes de comprar"],
  ]],
  ["Sitios oficiales", [
    ["https://ciudad3d.buenosaires.gob.ar/", "Ciudad 3D", { nota: "qué se puede construir en cada parcela" }],
    ["https://www.colegioinmobiliario.org.ar/servicios/guia-de-matriculados", "Corredores matriculados", { nota: "si la inmobiliaria está habilitada" }],
  ]],
];

const claseDe = (o) => (o.sesion ? ' class="con-sesion"' : o.sinSesion ? ' class="sin-sesion"' : "");

function linkDelMenu([url, texto, o = {}], actual) {
  const afuera = url.startsWith("https://");
  const marca = url === actual ? ' aria-current="page"' : "";
  const id = o.id ? ` id="${o.id}"` : "";
  return `<li${claseDe(o)}><a href="${url}"${id}${marca}${afuera ? ' target="_blank" rel="noopener"' : ""}>${texto}${o.nota ? `<small>${o.nota}</small>` : ""}</a></li>`;
}

function menu(actual, enElBuscador) {
  const grupo = (titulo, items) => `    <section><h2>${titulo}</h2><ul>
      ${items.join("\n      ")}
    </ul></section>`;
  const [buscar, ...resto] = MENU.map(([titulo, links]) => {
    const items = links.map((l) => linkDelMenu(l, actual));
    // en el celular, «Buscar novedades» no entra en el encabezado: va acá
    if (enElBuscador && titulo === "Buscar") items.push('<li class="solo-chico"><button type="button" id="menuNovedades">Buscar novedades</button></li>');
    return grupo(titulo, items);
  });
  const cuenta = grupo('<span class="con-sesion">Tu cuenta</span><span class="con-sesion" id="menuNombre"></span><span class="sin-sesion">Apariencia</span>', [
    linkDelMenu(["/ajustes/", "Ajustes", { sesion: true }], actual),
    '<li><button type="button" id="temaBtn">Modo oscuro</button></li>',
    '<li class="con-sesion"><button type="button" id="salirBtn">Salir</button></li>',
  ]);
  return `<nav class="menu-panel" id="menu" popover aria-label="Menú">
  <button class="menu-cerrar" type="button" popovertarget="menu" popovertargetaction="hide">Cerrar</button>
  <div class="menu-grupos">
${[buscar, cuenta, ...resto].join("\n")}
  </div>
</nav>`;
}

// ----------------------------------------------------------------------------
// El encabezado
// ----------------------------------------------------------------------------
const BARRA = [["/buscar/", "Buscador", { sesion: true }], ...HERRAMIENTAS.filter(([, , o]) => o?.barra).map(([url, , o]) => [url, o.barra]), ["/ayuda/", "Ayuda"]];

const navVisible = (actual) => `<nav class="pub-nav" aria-label="Herramientas">
    ${BARRA.map(([url, t, o = {}]) => `<a href="${url}"${claseDe(o)}${url === actual ? ' aria-current="page"' : ""}>${t}</a>`).join("\n    ")}
  </nav>`;

const CORAZON = '<span aria-hidden="true">♥</span> <span class="fav-t">Favoritos</span> <span class="fav-n"></span>';

const EN_EL_BUSCADOR = `<div class="search">
    <svg viewBox="0 0 20 20" aria-hidden="true"><circle cx="8.5" cy="8.5" r="5.5"/><path d="M13 13l4 4"/></svg>
    <input id="q" type="search" aria-label="Buscar: una frase, una palabra o una dirección" placeholder="Ej: 3 ambientes en Palermo hasta 120 mil con balcón" autocomplete="off">
    <div class="frase" id="frase" role="status" hidden></div>
  </div>
  <a class="status-txt" id="statusText" href="/estado/" title="Estado de la búsqueda: las últimas búsquedas y su resultado">Cargando…</a>
  <button class="hdr-btn fav-btn" id="favBtn" type="button" aria-pressed="false" title="Ver solo tus favoritos, sin filtros">${CORAZON}</button>
  <button class="primary small" id="updateBtn" type="button">Buscar novedades</button>`;

const EN_LAS_DEMAS = (actual) => `${navVisible(actual)}
  <a class="hdr-btn fav-btn con-sesion" href="/favoritos/">${CORAZON}</a>
  <a class="hdr-btn hdr-entrar sin-sesion" href="/buscar/">Entrar</a>`;

function encabezado(p, actual) {
  const buscador = p.pagina === "buscador";
  // en el buscador, el nombre es el título de la página; en las demás, el título es el de cada una
  const marca = buscador ? '<h1 class="marca">Jacarandá</h1>' : '<span class="marca">Jacarandá</span>';
  return `<header class="top">
  <button class="menu-btn" type="button" popovertarget="menu" aria-label="Menú"><svg viewBox="0 0 20 20" aria-hidden="true"><path d="M3 5.5h14M3 10h14M3 14.5h14"/></svg><span aria-hidden="true">Menú</span></button>
  <a class="brand" href="/?inicio" title="Inicio"><img class="brand-icon" src="/icon.svg" alt="" width="30" height="30">${marca}</a>
  ${buscador ? EN_EL_BUSCADOR : p.pagina === "portada" ? navVisible(actual) : EN_LAS_DEMAS(actual)}
</header>
${menu(actual, buscador)}`;
}

// ----------------------------------------------------------------------------
// La página entera
// ----------------------------------------------------------------------------
const PIE = `<footer class="pub-pie">
  <p>Jacarandá junta los departamentos en venta de la Ciudad de Buenos Aires y la zona norte. Estas herramientas se usan sin cuenta: lo que cambiás queda solo en este navegador. Son estimaciones, no asesoramiento: confirmá los números con el banco, el escribano o la inmobiliaria.</p>
</footer>`;
const PIE_PORTADA = `<footer class="pub-pie">
  <p>Jacarandá es un buscador privado: para ver los departamentos hay que entrar con usuario y contraseña. Las herramientas de arriba se usan sin cuenta.</p>
</footer>`;

// Mientras carga lo que depende de la sesión: recuadros grises con la forma final (como las tarjetas de la lista)
const grises = (n) => "<i></i>".repeat(n);
const ESQUELETO = {
  ajustes: `<p class="sr">Cargando…</p><div class="ajustes sk" aria-hidden="true"><div class="aj-nav">${grises(7)}</div><div class="settings">${[5, 4, 3].map((n) => `<section>${grises(n)}</section>`).join("")}</div></div>`,
  estado: `<p class="sr">Cargando…</p><div class="estado sk" aria-hidden="true"><div>${grises(1)}</div><section>${grises(9)}</section></div>`,
};

function cuerpo(p) {
  if (p.cuerpo) return p.cuerpo();
  if (p.pagina === "buscador") return plantilla("buscar");
  if (p.pagina === "portada") return `${plantilla("portada")}\n${PIE_PORTADA}`;
  const main = `<main class="pub-main" id="contenido" tabindex="-1">
  <h1>${p.titulo}</h1>
  <div id="herramienta" aria-live="polite">${ESQUELETO[p.pagina] ?? '<p class="hint">Cargando…</p>'}</div>
  <noscript><p>Esta página necesita JavaScript.</p></noscript>
</main>`;
  return p.sesion === "pedida" ? main : `${main}\n${PIE}`;
}

function politica(p) {
  const conectar = ["'self'", ...(p.conectar ?? [])].join(" ");
  const fotos = p.fotos ? "'self' https: data: blob:" : "'self' data:";
  return `default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; font-src 'self'; img-src ${fotos}; connect-src ${conectar}; worker-src 'self'; manifest-src 'self'; form-action 'none'; base-uri 'none'; object-src 'none'; upgrade-insecure-requests`;
}

// Qué toca cada página, para quien lea el código
const PRIVACIDAD = {
  pedida: "Se usa después de entrar: solo corre el código de este sitio y solo se conecta con los que dice abajo.",
  portada: "Portada: entrar (o la configuración inicial) y las herramientas que se usan sin entrar.",
  opcional: "Página abierta: se usa sin entrar. Si entraste en esta compu, suma tus datos.",
  no: "Página abierta: se usa sin entrar y no toca nada privado (ni la sesión ni el token).",
};

export function html(p) {
  const actual = p.archivo ? null : p.ruta ? `/${p.ruta}/` : "/";
  const titulo = p.titulo === "Jacarandá" ? "Jacarandá" : `${p.titulo} · Jacarandá`;
  const conSesion = p.sesion !== undefined;
  const atributos = [`data-pagina="${p.pagina}"`, ...(p.vista ? [`data-vista="${p.vista}"`] : []), ...(p.barrio ? [`data-barrio="${p.barrio}"`] : []), ...(conSesion ? [`data-sesion="${p.sesion}"`] : [])].join(" ");
  return `<!doctype html>
<!-- La arma npm run armar (herramientas/paginas.mjs): no la cambies acá -->
<html lang="es-AR" ${atributos}>
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<!-- ${PRIVACIDAD[p.sesion ?? "no"]} -->
<meta http-equiv="Content-Security-Policy" content="${politica(p)}">
<meta name="referrer" content="strict-origin-when-cross-origin">
<meta name="robots" content="noindex, nofollow">
<meta name="color-scheme" content="light dark">
<title>${titulo}</title>
<meta name="description" content="${p.descripcion}">
<meta property="og:type" content="website">
<meta property="og:title" content="${titulo}">
<meta property="og:description" content="${p.descripcion}">
<meta property="og:image" content="${SITIO}og.png">
<meta property="og:image:width" content="1200">
<meta property="og:image:height" content="630">
<meta name="twitter:card" content="summary_large_image">
${["instrument-sans-400", "instrument-sans-600", "young-serif-400"].map((f) => `<link rel="preload" href="/fuentes/${f}.woff2" as="font" type="font/woff2" crossorigin>`).join("\n")}
<link rel="stylesheet" href="/juntos/estilos.css">
${p.pagina === "buscador" ? '<link rel="stylesheet" href="/juntos/buscador.css">\n' : ""}<link rel="icon" href="/icon.svg" type="image/svg+xml">
<link rel="apple-touch-icon" href="/icon-180.png">
<link rel="manifest" href="/manifest.webmanifest">
<script src="/js/tema.js"></script>
${conSesion ? '<script type="module" src="/juntos/principal.js"></script>\n' : ""}<script defer src="/juntos/${p.pagina}.js"></script>
</head>
<body${p.pagina === "buscador" ? "" : ` class="pub${p.pagina === "portada" ? " portada" : ""}"`}>
${p.sesion === "pedida" ? '<!-- Si algo impide arrancar (por ejemplo, la página quedó a medias), el aviso va acá -->\n<div class="puerta" id="puerta" role="alert" hidden></div>\n<div id="app" hidden>\n' : '<a class="pub-saltar" href="#contenido">Ir al contenido</a>\n'}${encabezado(p, actual)}
${cuerpo(p)}
${p.sesion === "pedida" ? "</div>\n" : ""}<div class="toast" id="toast" role="status" aria-live="polite"></div>
</body>
</html>
`;
}
