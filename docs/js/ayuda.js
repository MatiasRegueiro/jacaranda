'use strict';
// La ayuda del buscador (una ventana con pestañas) y el recorrido de bienvenida. Las guías están en guias.js, las
// calculadoras en calculadoras.js y credito.js y el m² por barrio en precios.js (las usan también las páginas que se
// abren sin entrar). Usa las utilidades y el estado de app/*.js (S, openModal…), que se cargan después pero antes de
// usarse.

// ----------------------------------------------------------------------------
// Ayuda
// ----------------------------------------------------------------------------
function helpComunas() {
  const byC = {};
  for (const [b, c] of Object.entries(S.meta.comunas || {})) (byC[c] ||= []).push(b);
  return `
    <p>La Ciudad se divide en 15 comunas, y cada una agrupa varios barrios oficiales. Jacarandá busca en todos.</p>
    <table class="ref comunas"><tbody>${Object.keys(byC).sort((a, b) => a - b).map(c => `<tr><th>Comuna ${c}</th><td>${byC[c].sort((a, b) => a.localeCompare(b, 'es')).map(esc).join(', ')}</td></tr>`).join('')}</tbody></table>
    <ul class="steps">
      <li><b>Barrio Norte</b> no es un barrio oficial: es una zona conocida, casi toda dentro de Recoleta. Lo mismo pasa con Palermo Soho, Palermo Hollywood, Las Cañitas o Almagro Norte, que figuran en “Zona según el aviso”.</li>
      <li>Jacarandá ubica cada departamento en su barrio oficial según el punto del mapa, aunque el aviso diga otra cosa. Por eso un aviso que dice “Palermo” puede figurar en Colegiales o Villa Crespo.</li>
      <li>Si el aviso escribe el barrio de otra forma (“Boca”, “Pompeya”, “San Cristobal” sin tilde), cuenta como el barrio oficial. Una misma zona escrita de varias formas (con o sin tilde, “Palermo Las Cañitas” o “Las Cañitas”) aparece una sola vez.</li>
      <li>Cada comuna tiene su sede comunal, donde se hacen trámites del barrio.</li>
      ${S.meta.partidos?.length ? `<li>Jacarandá también busca en ${esc(listY(S.meta.partidos))}, partidos de la Provincia de Buenos Aires (en Filtros, “Gran Buenos Aires”). Ahí no hay comunas: cada departamento va en su partido, y la localidad (Olivos, Florida, Martínez, Béccar…) figura al lado del partido y, en Filtros, en “Zona según el aviso”.</li>` : ''}
    </ul>
    <p class="src">Fuente: <a href="https://buenosaires.gob.ar/gcaba_historico/gobierno/gestion-comunal/comunas" target="_blank" rel="noopener">Gobierno de la Ciudad, comunas</a>.</p>`;
}

// Fuentes de las capas del entorno (ver capas.py)
const ENV_SOURCES = [
  ['riesgo', 'Áreas de prevención de riesgo hídrico', 'Plano 7.2.8.3.1 del Código Urbanístico. Secretaría de Desarrollo Urbano.', 'https://data.buenosaires.gob.ar/dataset/riesgo-hidrico'],
  ['anegamiento', 'Sitios pasibles de anegamiento por precipitación (2019)', 'Ministerio de Justicia y Seguridad.', 'https://data.buenosaires.gob.ar/dataset/sitios-posibles-anegamiento'],
  ['arroyos', 'Arroyos', 'Trazado de los arroyos entubados. Secretaría de Desarrollo Urbano.', 'https://data.buenosaires.gob.ar/dataset/arroyos'],
  ['ruido_diurno', 'Mapa de Ruido 2025 (día y noche)', 'Agencia de Protección Ambiental.', 'https://data.buenosaires.gob.ar/dataset/mapa-ruido'],
  ['boliches', 'Boliches (locales bailables)', 'Registro Público de Lugares Bailables. Agencia Gubernamental de Control.', 'https://data.buenosaires.gob.ar/dataset/locales-bailables'],
  ['estaciones', 'Estaciones de subte, premetro, Metrobús y tren', 'SBASE y Secretaría de Transporte.', 'https://data.buenosaires.gob.ar/dataset/subte-estaciones'],
  ['escuelas', 'Padrón de establecimientos educativos', 'Ministerio de Educación de la Ciudad (los de Vicente López y San Isidro, de Datos Abiertos de la Provincia).', 'https://data.buenosaires.gob.ar/dataset/establecimientos-educativos'],
  ['verdes', 'Espacios verdes públicos', 'Secretaría de Desarrollo Urbano.', 'https://data.buenosaires.gob.ar/dataset/espacios-verdes'],
  ['delitos', 'Mapa del Delito', 'Ministerio de Seguridad.', 'https://data.buenosaires.gob.ar/dataset/delitos'],
  ['jacarandas', 'Arbolado público', 'Censo del arbolado de veredas y espacios verdes. Ministerio de Espacio Público.', 'https://data.buenosaires.gob.ar/dataset/arbolado-publico-lineal'],
];

const helpEntorno = () => {
  const f = S.envInfo?.fechas || {};
  const when = k => (f[k] ? `descargado el ${dmy(f[k])}` : 'todavía no se descargó');
  return `
    <p>Jacarandá cruza la ubicación de cada departamento con datos oficiales, que se descargan solos y se renuevan cada tanto.
      Los ves en el detalle de cada aviso (sección “Entorno”), como etiquetas en la lista, en <b>Filtros → Entorno</b> y como capas del mapa
      (botón <b>Capas</b>, arriba a la derecha del mapa). El tren y las escuelas cubren también Vicente López y San Isidro; lo demás son mapas
      de la Ciudad: esos departamentos no tienen esos datos y esos filtros no los sacan.</p>
    <p class="hint">Son una ayuda para preguntar mejor, no un veredicto: la ubicación de algunos avisos es aproximada y los mapas tienen límites.
      Confirmalo siempre en la visita.</p>

    <h3>Cerca: transporte, escuelas y plazas</h3>
    <ul class="steps">
      <li>En <b>Filtros → Entorno → Cerca</b> elegís la distancia (300, 500 u 800 m: unas 3, 5 u 8 cuadras) y marcás lo que querés tener cerca, con los toques de siempre (obligatoria, deseable, excluida).
        Subte y tren se suman entre sí (cualquiera de los dos); el transporte, la escuela y la plaza se combinan.</li>
      <li><span class="env tr demo"><i class="ln" style="background:${LINE_COLORS.D}"></i>Subte D · 300 m</span> la estación de subte, premetro o tren más cercana, si está a menos de 500 m (si no hay, la del Metrobús). Las distancias son en línea recta: caminando es un poco más.
        En el detalle está la más cercana de cada línea, hasta 1 km.</li>
      <li><b>Transporte:</b> estaciones de subte, premetro y Metrobús de la Ciudad, y de tren de todo el Gran Buenos Aires.</li>
      <li><b>Escuelas:</b> jardín, primaria y secundaria comunes (sin las de adultos ni las especiales), públicas y privadas. Que haya una cerca no asegura vacante.</li>
      <li><b>Plaza o parque:</b> plazas, parques y plazoletas de más de 1.000 m² (sin canteros). La distancia es hasta el borde.</li>
    </ul>

    <h3>Robos y hurtos</h3>
    <ul class="steps">
      <li>Salen del <b>Mapa del Delito</b> de la Ciudad: los robos (con violencia) y los hurtos (sin violencia) denunciados${S.meta.delitos_anio ? ` en ${S.meta.delitos_anio}` : ''}, con el lugar donde pasaron.
        Jacarandá cuenta los que ocurrieron a menos de 300 m de cada departamento y los compara con el resto de la Ciudad: “más que en el 80 %” quiere decir que 8 de cada 10 lugares tienen menos.</li>
      <li>Son solo los denunciados, y se juntan donde circula más gente: avenidas, estaciones y zonas comerciales tienen más aunque a dos cuadras se viva tranquilo. Sirve para comparar zonas, no cuadras.</li>
      <li>En el mapa, la capa <b>Robos y hurtos</b> pinta la Ciudad de claro (menos) a oscuro (más).</li>
    </ul>

    <h3>Inundación</h3>
    <ul class="steps">
      <li><span class="env flood demo">Zona inundable</span> el departamento cae en un <b>área de prevención de riesgo hídrico</b> del Código Urbanístico
        o en un <b>sitio pasible de anegamiento por lluvias</b> que relevó la Ciudad en 2019 (marcado como crítico o a monitorear).</li>
      <li>Si queda a menos de 200 m de un <b>arroyo entubado</b> (Maldonado, Vega, Medrano, White…), el detalle lo dice. Estar cerca de un arroyo no significa por sí solo que se inunde.</li>
      <li>Las obras del Plan Hidráulico bajaron el riesgo en algunas cuencas y los mapas pueden no reflejar las más nuevas.</li>
      <li>Qué preguntar: si el edificio tuvo agua en la cochera, el sótano o la planta baja; si tiene bombas de desagote. Es más importante en planta baja, cocheras y bauleras.</li>
    </ul>

    <h3>Ruido</h3>
    <ul class="steps">
      <li>Sale del <b>Mapa de Ruido 2025</b>: una estimación del ruido del <b>tránsito y los trenes</b>, de día (7 a 22 h) y de noche (22 a 7 h), en rangos de 5 decibeles (dBA).</li>
      <li>El mapa calcula el ruido <b>sobre la calle</b>, así que en Buenos Aires casi todo da alto: una calle con tránsito tiene 70 a 75 dBA de día y una avenida, 75 a 80.
        Adentro del departamento se escucha bastante menos, sobre todo en un contrafrente, un interno o un piso alto.</li>
      <li>Jacarandá toma la calle más cercana al punto del aviso; en una esquina, la más ruidosa de las dos. Sirve para comparar una cuadra con otra.</li>
      <li>No incluye bares, boliches, obras ni vecinos.</li>
      <li>El mapa de día que publicó la Ciudad está incompleto en la Comuna 1 (San Nicolás, Monserrat, Retiro, San Telmo…). Ahí Jacarandá usa el de noche más 5 dBA, que es la diferencia habitual entre los dos.</li>
      <li>Como referencia, la Organización Mundial de la Salud recomienda que el ruido del tránsito promedie menos de 53 dB, y menos de 45 dB de noche.
        Se miden distinto (promedios de todo el día, frente a la ventana), así que sirven solo para orientarse.</li>
    </ul>
    <table class="ref"><thead><tr><th>De día</th><th>De noche</th><th></th></tr></thead><tbody>
      <tr><td>menos de 70 dBA</td><td>menos de 65 dBA</td><td><span class="env quiet demo">Calle tranquila</span> para lo que es la Ciudad</td></tr>
      <tr><td>70 a 75 dBA</td><td>65 a 70 dBA</td><td>lo común en una calle con tránsito</td></tr>
      <tr><td>75 dBA o más</td><td>70 dBA o más</td><td><span class="env loud demo">Calle muy ruidosa</span> nivel de avenida</td></tr>
    </tbody></table>

    <h3>Boliches</h3>
    <ul class="steps">
      <li><span class="env bol demo">Boliche a 120 m</span> hay un local bailable a menos de 300 m. Se cuentan los que tienen la inscripción renovada este año o el anterior en el registro de la Ciudad.</li>
      <li>El registro solo tiene locales bailables: no incluye bares con música, peñas ni clubes. Además, una auditoría advirtió que el padrón no está del todo depurado.</li>
      <li>Los locales se ubican por su dirección, así que la distancia es aproximada. Lo mejor es pasar un viernes o sábado a la noche.</li>
    </ul>

    <h3>Fuentes</h3>
    <ul class="sources">
      ${ENV_SOURCES.map(([k, t, who, url]) => `<li><a href="${url}" target="_blank" rel="noopener">${t}</a>. ${who} Buenos Aires Data, licencia CC-BY 2.5 AR. <span class="dim">(${when(k)})</span></li>`).join('')}
      <li><a href="https://buenosaires.gob.ar/impacto-acustico/mapa-de-ruido" target="_blank" rel="noopener">Mapa de Ruido de la Ciudad: cómo se hizo</a>. Agencia de Protección Ambiental.</li>
      <li><a href="https://www.isglobal.org/en/-/isglobal-colabora-en-la-elaboracion-de-la-nuevas-guias-europeas-sobre-ruido-ambiental-de-la-oms" target="_blank" rel="noopener">Guías de ruido ambiental de la OMS (2018)</a>. ISGlobal.</li>
    </ul>
    ${Object.keys(S.envInfo?.errores || {}).length ? `<p class="hint">Algunas capas no se pudieron actualizar la última vez (se reintenta solo): ${Object.keys(S.envInfo.errores).map(k => esc(k)).join(', ')}.</p>` : ''}`;
};

// Lo de tu búsqueda para la tabla del m² (precios.js): tus barrios y el m² de cada aviso
const m2DeLaBusqueda = () => ({ mias: new Set([...myBarrios(), ...(S.meta.partidos || [])]), avisos: S.items, partidos: S.meta.partidos || [] });

// Las guías (guias.js) y lo que usa tus datos o tiene su calculadora
const HELP = {
  ...GUIAS,
  m2: () => helpM2(m2DeLaBusqueda()), evol: () => helpEvol(), gastos: () => calcHTML(CR.precio || 100000), venta: () => ventaHTML(CR.precio || 100000),
  credito: () => creditoHTML(), comunas: helpComunas, entorno: helpEntorno,
};
const HELP_WIDE = ['m2', 'evol', 'gastos', 'venta', 'credito'];  // pestañas con tablas: usan todo el ancho

async function showHelpTab(id) {
  const body = $('#helpBody');
  if (!body) return;
  if (id === 'm2') await loadM2Ref();
  if (id === 'evol') await loadEvol();
  if (id === 'credito') await loadCreditos();
  if (id === 'entorno' && !S.envInfo) { try { S.envInfo = await envData(); } catch (e) { S.envInfo = null; } }
  if (!HELP[id]) id = 'uso';
  $$('.help-nav [data-help]').forEach(b => b.setAttribute('aria-selected', b.dataset.help === id));
  $(`.help-nav [data-help="${id}"]`)?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  body.classList.toggle('wide', HELP_WIDE.includes(id));
  body.innerHTML = paginaAbiertaHTML(id) + HELP[id]();
  body.dataset.tab = id;
  body.scrollTop = 0;
  if (id === 'gastos') updateCalc();
  if (id === 'venta') updateVenta();
  if (id === 'evol') evDraw();
  if (id === 'credito') updateCredito();
}

// Los temas que también tienen su página (se abre sin entrar): su link, para compartirlo
function paginaAbiertaHTML(id) {
  const ruta = PAGINAS_ABIERTAS[id] || (['visita', 'luz', 'glosario'].includes(id) ? `ayuda/#${id}` : '');
  if (!ruta) return '';
  const url = SITIO + ruta;
  return `<p class="hint abierta">También está en <a href="${esc(url)}" target="_blank" rel="noopener">${esc(url.replace(/^https?:\/\//, ''))}</a>: se abre sin entrar, para compartirla.</p>`;
}

function openHelp(tab = 'uso') {
  const nav = HELP_GROUPS.map(([g, tabs]) => `<div class="help-group" role="group" aria-label="${g}"><span class="help-gt">${g}</span>${tabs.map(([id, t]) => `<button role="tab" data-help="${id}">${t}</button>`).join('')}</div>`).join('');
  openModal(`<h2 class="m-title">Ayuda</h2>
    <div class="help">
      <nav class="help-nav" role="tablist" aria-label="Temas de la ayuda">${nav}</nav>
      <div class="help-body" id="helpBody" tabindex="-1"></div>
    </div>`, 'wide help-modal');
  showHelpTab(tab);
}

function wireHelp() {
  document.addEventListener('click', e => {
    const h = e.target.closest('[data-helpopen]');
    if (h) { openHelp(h.dataset.helpopen); return; }
    if (e.target.closest('[data-tour]')) { closeModal(); startTour(); return; }
    const gl = e.target.closest('[data-gl]');
    if (gl) { $(`#gl-${gl.dataset.gl}`)?.scrollIntoView({ block: 'start', behavior: 'smooth' }); return; }
    const t = e.target.closest('[data-help]');
    if (t) showHelpTab(t.dataset.help);
  });
  wirePrecios(() => showHelpTab('m2'));
  document.addEventListener('click', e => {
    const c = e.target.closest('[data-calc]');
    if (!c) return;
    const [p, where] = c.dataset.calc.split('|');
    openCalc(Number(p), where);
  });
  $('#helpBtn').addEventListener('click', () => openHelp());
  wireCalc();
  wireVenta();
  wireEvol();
  wireCredito();
}

// El crédito en una ventana (desde el detalle o la calculadora; está en credito.js)
async function openCredito(precio, m2, where) {
  await loadCreditos();
  CR.precio = Math.round(precio || CR.precio);
  CR.m2 = m2 || null;
  if (where) LUGAR.where = where;
  CR.bank = '';
  openModal(`<h2 class="m-title">Crédito hipotecario UVA</h2>${creditoHTML()}`, 'wide');
  updateCredito();
}

// «Simular un crédito»: dentro de la ayuda pasa a su pestaña con ese precio; si no, se abre en una ventana
function irACredito(precio, m2, where, desde) {
  if (desde.closest('#helpBody')) {
    CR.precio = precio;
    CR.bank = '';
    if (where) LUGAR.where = where;
    showHelpTab('credito');
  } else openCredito(precio, m2, where);
}

// La calculadora de gastos de compra en una ventana (desde el detalle de un departamento; está en calculadoras.js)
function openCalc(price, where) {
  if (where) LUGAR.where = where;
  openModal(`<h2 class="m-title">Gastos de compra</h2>${calcHTML(price)}`, '');
  updateCalc();
}

// ----------------------------------------------------------------------------
// Recorrido de bienvenida
// ----------------------------------------------------------------------------
const TOUR = [
  { title: 'Bienvenida a Jacarandá', text: 'En un minuto te muestro dónde está cada cosa. Podés salir cuando quieras con “Saltar” y volver a verlo desde Ayuda.' },
  { sel: '.filters-tools', title: 'Asistente y Mis filtros', text: '“Asistente” arma la búsqueda con unas pocas preguntas. “Mis filtros” guarda los filtros de ahora con un nombre (podés tener varios) para volver a ellos con un clic.' },
  { sel: '.fgroup[data-g=precio]', title: 'Precio y gastos', text: 'Hasta cuánto podés pagar, en dólares. También podés poner un tope de expensas o de precio por m².' },
  { sel: '.fgroup[data-g=barrios]', title: 'Ubicación', text: 'Tocá un barrio para marcarlo. Cada toque lo cambia: 1 = obligatoria (solo muestra ese), 2 = deseable (los que la tienen suben en la lista), 3 = excluida. Así funcionan todas las opciones de los filtros. Abajo están el resto de los barrios, las comunas y la búsqueda “cerca de una dirección”.' },
  { sel: '.fgroup[data-g=tamano]', title: 'Tamaño', text: 'Ambientes, dormitorios, baños y metros. Un 2 ambientes es living más un dormitorio.' },
  { sel: '.fgroup[data-g=caract]', title: 'Características', text: 'Las más buscadas están a la vista; el resto, en “Más características”. Marcá como deseable lo que te gustaría tener: los que tengan más aparecen primero.' },
  { sel: '#quick', title: 'Atajos', text: 'Lo más usado, a un toque: nuevos, bajaron de precio, más baratos que parecidos, apto crédito y con balcón.' },
  { sel: '.results-tools', title: 'Orden y vista', text: 'Elegí el orden de la lista y si querés ver la lista, el mapa o los dos. El signo de pregunta explica cómo se ordena.' },
  { sel: '.card', title: 'Cada departamento', text: 'El corazón lo guarda en favoritos y “Comparar” lo pone al lado de otros. Tocá la tarjeta para ver todas las fotos, anotar cosas y ver el historial de precio.' },
  { sel: '#favBtn', title: 'Favoritos', text: 'Muestra solo los que guardaste con el corazón, sin aplicar los filtros. Tocalo de nuevo para volver a la búsqueda.' },
  { sel: '.gutter[data-gutter=map]', alt: '.gutter[data-gutter=filters]', title: 'Paneles a tu medida', text: 'Arrastrá los bordes entre los filtros, la lista y el mapa para hacerlos más anchos o más angostos. La flecha junto a “Filtros” los oculta para ganar lugar.' },
  { sel: '#updateBtn', title: 'Buscar novedades', text: 'Revisa Zonaprop, Argenprop, Cabaprop y Mercado Libre y trae lo nuevo. En Ajustes podés dejarlo programado para todos los días y cambiar el rango de precios que busca.' },
  { sel: '#helpBtn', title: 'Ayuda', text: 'Acá está todo esto y más: precio del m² por barrio, las calculadoras de gastos de compra y de venta, orientación y luz, y qué revisar antes de comprar. La luna de al lado pasa a modo oscuro.' },
];

const T = { i: 0, el: null, opened: [] };  // opened: secciones que abrió el recorrido (se vuelven a cerrar)
const visible = el => el && el.getClientRects().length > 0 && getComputedStyle(el).visibility !== 'hidden';

function tourTarget(step) {
  for (const sel of [step.sel, step.alt].filter(Boolean)) {
    const el = $(sel);
    if (visible(el)) return el;
  }
  return null;
}

function startTour(i = 0) {
  if (!T.el) {
    T.el = document.createElement('div');
    T.el.className = 'tour';
    T.el.setAttribute('role', 'dialog');
    T.el.setAttribute('aria-modal', 'true');
    T.el.innerHTML = '<div class="tour-hole"></div><div class="tour-pop" aria-live="polite"></div>';
    document.body.appendChild(T.el);
    T.el.addEventListener('click', e => {
      if (e.target.closest('[data-tnext]')) tourGo(T.i + 1, 1);
      else if (e.target.closest('[data-tprev]')) tourGo(T.i - 1, -1);
      else if (e.target.closest('[data-tend]')) endTour();
    });
    T.onKey = e => {
      if (!['Escape', 'ArrowRight', 'ArrowLeft'].includes(e.key)) return;
      e.stopPropagation();  // el Escape no cierra además el detalle o la ventana de atrás
      if (e.key === 'Escape') endTour();
      else tourGo(T.i + (e.key === 'ArrowRight' ? 1 : -1), e.key === 'ArrowRight' ? 1 : -1);
    };
    T.onResize = debounce(() => tourGo(T.i, 1), 120);
    document.addEventListener('keydown', T.onKey, true);
    window.addEventListener('resize', T.onResize);
  }
  tourGo(i, 1);
}

function tourGo(i, dir) {
  if (i >= TOUR.length) { endTour(); return; }
  if (i < 0) i = 0;
  const step = TOUR[i];
  let target = null;
  if (step.sel) {
    const d = $(step.sel);
    if (d && d.tagName === 'DETAILS' && !d.open) { d.open = true; T.opened.push(d); }
    target = tourTarget(step);
    if (!target) { tourGo(i + dir, dir); return; }  // no está a la vista (por ejemplo, el mapa en pantallas chicas)
    target.scrollIntoView({ block: 'nearest' });
  }
  T.i = i;
  const pop = $('.tour-pop', T.el), hole = $('.tour-hole', T.el);
  const last = i === TOUR.length - 1;
  pop.innerHTML = `<h3>${esc(step.title)}</h3><p>${esc(step.text)}</p>
    <div class="tour-foot">
      <button class="link" data-tend>${last ? 'Cerrar' : 'Saltar'}</button>
      <span class="tour-step">${i + 1} de ${TOUR.length}</span>
      <span class="tour-btns">${i ? '<button class="ghost small" data-tprev>Anterior</button>' : ''}<button class="primary small" data-tnext>${last ? 'Terminar' : i ? 'Siguiente' : 'Empezar'}</button></span>
    </div>`;
  requestAnimationFrame(() => {
    const W = innerWidth, H = innerHeight, pw = pop.offsetWidth, ph = pop.offsetHeight, gap = 14;
    if (!target) {
      hole.className = 'tour-hole none';
      Object.assign(hole.style, { top: '50%', left: '50%', width: '0px', height: '0px' });
      Object.assign(pop.style, { top: `${(H - ph) / 2}px`, left: `${(W - pw) / 2}px` });
    } else {
      const r = target.getBoundingClientRect(), pad = 6;
      const top = Math.max(4, r.top - pad), left = Math.max(4, r.left - pad);
      const bottom = Math.min(H - 4, r.bottom + pad), right = Math.min(W - 4, r.right + pad);
      hole.className = 'tour-hole';
      Object.assign(hole.style, { top: `${top}px`, left: `${left}px`, width: `${right - left}px`, height: `${bottom - top}px` });
      let x, y;
      if (right + gap + pw < W) { x = right + gap; y = top; }
      else if (left - gap - pw > 0) { x = left - gap - pw; y = top; }
      else if (bottom + gap + ph < H) { x = left; y = bottom + gap; }
      else { x = left; y = top - gap - ph; }
      x = Math.min(Math.max(12, x), W - pw - 12);
      y = Math.min(Math.max(12, y), H - ph - 12);
      Object.assign(pop.style, { top: `${y}px`, left: `${x}px` });
    }
    $('[data-tnext]', pop)?.focus();
  });
}

function endTour() {
  if (!T.el) return;
  document.removeEventListener('keydown', T.onKey, true);
  window.removeEventListener('resize', T.onResize);
  T.el.remove();
  T.el = null;
  T.opened.forEach(d => { d.open = false; });
  T.opened = [];
  store('recorridoVisto', '1');
}

function maybeStartTour() {
  if (!store('recorridoVisto') && S.items.length) setTimeout(() => startTour(), 500);
}
