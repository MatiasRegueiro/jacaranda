'use strict';
// El recorrido de bienvenida del buscador: señala cada parte y cuenta para qué sirve. Se ve la primera vez y se puede
// volver a ver desde Ayuda (/buscar/?recorrido).

const TOUR = [
  { title: 'Bienvenida a Jacarandá', text: 'En un minuto te muestro dónde está cada cosa. Podés salir cuando quieras con “Saltar” y volver a verlo desde Ayuda (en el menú).' },
  { sel: '.search', title: 'Escribí lo que buscás', text: 'Por ejemplo, “3 ambientes en Palermo hasta 120 mil con balcón”: se pasa solo a los filtros. También busca una palabra o una dirección en los avisos.' },
  { sel: '[data-showfilters]', title: 'Filtros', text: 'Acá elegís lo que buscás: precio, barrios, tamaño y lo que tiene que tener. Adentro, “Asistente” arma la búsqueda con unas pocas preguntas y “Mis filtros” los guarda con un nombre.' },
  { sel: '.filters-tools', title: 'Asistente y Mis filtros', text: '“Asistente” arma la búsqueda con unas pocas preguntas. “Mis filtros” guarda los filtros de ahora con un nombre (podés tener varios) para volver a ellos con un clic.' },
  { sel: '.fgroup[data-g=precio]', title: 'Precio y gastos', text: 'Hasta cuánto podés pagar, en dólares. También podés poner un tope de expensas o de precio por m².' },
  { sel: '.fgroup[data-g=barrios]', title: 'Ubicación', text: 'Tocá un barrio para marcarlo. Cada toque lo cambia: 1 = obligatoria (solo muestra ese), 2 = deseable (los que la tienen suben en la lista), 3 = excluida. Así funcionan todas las opciones de los filtros. Abajo están el resto de los barrios, las comunas y la búsqueda “cerca de una dirección”.' },
  { sel: '.fgroup[data-g=tamano]', title: 'Tamaño', text: 'Ambientes, dormitorios, baños y metros. Un 2 ambientes es living más un dormitorio.' },
  { sel: '.fgroup[data-g=caract]', title: 'Características', text: 'Las más buscadas están a la vista; el resto, en “Más características”. Marcá como deseable lo que te gustaría tener: los que tengan más aparecen primero.' },
  { sel: '#quick', title: 'Atajos', text: 'Lo más usado, a un toque: nuevos, bajaron de precio, más baratos que parecidos, apto crédito y con balcón.' },
  { sel: '.results-tools', title: 'Orden y vista', text: 'Elegí el orden de la lista y si querés ver la lista, el mapa o los dos. El signo de pregunta explica cómo se ordena.' },
  { sel: '.card', title: 'Cada departamento', text: 'El corazón lo guarda en favoritos y “Comparar” lo pone al lado de otros. Tocá la tarjeta para abrir su ficha: todas las fotos, cómo es la zona, si el precio es razonable y tus notas.' },
  { sel: '#favBtn', title: 'Favoritos', text: 'Muestra solo los que guardaste con el corazón, sin aplicar los filtros. Tocalo de nuevo para volver a la búsqueda.' },
  { sel: '.gutter[data-gutter=map]', alt: '.gutter[data-gutter=filters]', title: 'Paneles a tu medida', text: 'Arrastrá los bordes entre los filtros, la lista y el mapa para hacerlos más anchos o más angostos. La flecha junto a “Filtros” los oculta para ganar lugar.' },
  { sel: '#updateBtn', title: 'Buscar novedades', text: 'Revisa Zonaprop, Argenprop, Cabaprop y Mercado Libre y trae lo nuevo. En Ajustes podés dejarlo programado para todos los días y cambiar el rango de precios que busca.' },
  { sel: '.menu-btn', title: 'Menú', text: 'Acá está todo lo demás: la ayuda, los ajustes, el estado de la búsqueda, en qué barrios te alcanza, el precio del m² por barrio, el crédito hipotecario y los gastos de compra y de venta. También el modo oscuro.' },
];

const T = { i: 0, el: null, pasos: [], opened: [] };  // opened: secciones que abrió el recorrido (se vuelven a cerrar)
const visible = el => el && el.getClientRects().length > 0 && getComputedStyle(el).visibility !== 'hidden';

const tourTarget = step => [step.sel, step.alt].filter(Boolean).flatMap(sel => $$(sel)).find(visible);

function startTour(i = 0) {
  if (!T.el) {
    T.el = document.createElement('div');
    T.el.className = 'tour';
    T.el.setAttribute('role', 'dialog');
    T.el.setAttribute('aria-modal', 'true');
    T.el.innerHTML = '<div class="tour-hole"></div><div class="tour-pop" aria-live="polite"></div>';
    document.body.appendChild(T.el);
    T.el.addEventListener('click', e => {
      if (e.target.closest('[data-tnext]')) tourGo(T.i + 1);
      else if (e.target.closest('[data-tprev]')) tourGo(T.i - 1);
      else if (e.target.closest('[data-tend]')) endTour();
    });
    T.onKey = e => {
      if (!['Escape', 'ArrowRight', 'ArrowLeft'].includes(e.key)) return;
      e.stopPropagation();  // el Escape no cierra además la ficha o la ventana de atrás
      if (e.key === 'Escape') endTour();
      else tourGo(T.i + (e.key === 'ArrowRight' ? 1 : -1));
    };
    T.onResize = debounce(() => tourGo(T.i), 120);
    document.addEventListener('keydown', T.onKey, true);
    window.addEventListener('resize', T.onResize);
  }
  tourGo(i);
}

function tourGo(i) {
  // solo lo que está a la vista (en el celular no hay paneles, por ejemplo)
  T.pasos = TOUR.filter(step => !step.sel || tourTarget(step));
  if (i >= T.pasos.length) { endTour(); return; }
  i = Math.max(0, i);
  const step = T.pasos[i], target = step.sel ? tourTarget(step) : null;
  if (target?.tagName === 'DETAILS' && !target.open) { target.open = true; T.opened.push(target); }
  target?.scrollIntoView({ block: 'nearest' });
  T.i = i;
  const pop = $('.tour-pop', T.el), hole = $('.tour-hole', T.el);
  const last = i === T.pasos.length - 1;
  pop.innerHTML = `<h3>${esc(step.title)}</h3><p>${esc(step.text)}</p>
    <div class="tour-foot">
      <button class="link" data-tend>${last ? 'Cerrar' : 'Saltar'}</button>
      <span class="tour-step">${i + 1} de ${T.pasos.length}</span>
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
