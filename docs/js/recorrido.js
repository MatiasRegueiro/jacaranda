'use strict';
// El recorrido de bienvenida del buscador: señala cada parte y cuenta para qué sirve. Se ve la primera vez y se puede
// volver a ver desde Ayuda (/buscar/?recorrido).

const TOUR = [
  { title: 'Bienvenida a Jacarandá', text: 'En un minuto te muestro dónde está cada cosa. Podés salir cuando quieras con “Saltar” y volver a verlo desde Ayuda (en el menú).' },
  { sel: '.search', title: 'Escribí lo que buscás', text: 'Por ejemplo, “3 ambientes en Palermo hasta 120 mil con balcón”: se pasa solo a los filtros. También busca una palabra o una dirección en los avisos.' },
  { sel: '[data-showfilters]', title: 'Filtros', text: 'Acá elegís lo que buscás: precio, barrios, tamaño y lo que tiene que tener. Se abren en una ventana; te muestro lo principal.' },
  { filtros: true, sel: '.filters-tools', title: 'Asistente y Mis filtros', text: '“Asistente” arma la búsqueda con unas pocas preguntas. “Mis filtros” guarda los filtros de ahora con un nombre (podés tener varios) para volver a ellos con un clic.' },
  { filtros: true, sel: '.fgroup[data-g=precio]', title: 'Precio y gastos', text: 'Hasta cuánto podés pagar, en dólares. También podés poner un tope de expensas o de precio por m², o pedir que sea apto crédito.' },
  { filtros: true, sel: '.fgroup[data-g=barrios]', title: 'Ubicación', text: 'Cada toque en un barrio lo cambia. Con uno es obligatorio: solo ves los de ese barrio. Con dos, deseable: suben en la lista. Con tres queda excluido y con cuatro vuelve a como estaba. Así funcionan todas las opciones de los filtros. Abajo están las comunas y la búsqueda “cerca de una dirección”.' },
  { filtros: true, sel: '.fgroup[data-g=tamano]', title: 'Tamaño', text: 'Ambientes, dormitorios, baños y metros. Podés marcar varios seguidos: el 2 y el 4 es de 2 a 4. Un 2 ambientes es living más un dormitorio.' },
  { filtros: true, sel: '.fgroup[data-g=caract]', title: 'Características', text: 'Las más buscadas están a la vista; el resto, en “Más características”. Marcá como deseable lo que te gustaría tener: los que tengan más aparecen primero.' },
  { filtros: true, sel: '#verLista', title: 'Ver los departamentos', text: 'Cada cambio se aplica en el momento. Acá ves cuántos quedan; tocalo para volver a la lista.' },
  { sel: '#quick', title: 'Atajos', text: 'Lo más usado, a un toque: los nuevos, los que bajaron de precio y los de buen precio (más baratos que parecidos). Al pasar por encima dice qué es cada uno. Al lado queda lo que elijas en los filtros.' },
  { sel: '.results-tools', title: 'Orden y vista', text: 'Elegí el orden de la lista y si querés ver la lista, el mapa o los dos.' },
  { sel: '.card', title: 'Cada departamento', text: 'El corazón lo guarda en favoritos y “Comparar” lo pone al lado de otros. Tocá la tarjeta para abrir su ficha: todas las fotos, cómo es la zona, si el precio es razonable y tus notas.' },
  { sel: '#favBtn', title: 'Favoritos', text: 'Muestra solo los que guardaste con el corazón, sin aplicar los filtros. Con otro clic, el corazón queda dorado: son los que te encantan, y van primero. Tocalo de nuevo para volver a la búsqueda.' },
  { sel: '.gutter', title: 'La lista y el mapa, a tu medida', text: 'Arrastrá este borde para darle más lugar a uno o al otro. Con doble clic vuelve a como estaba.' },
  { sel: '#updateBtn', title: 'Buscar novedades', text: 'Revisa Zonaprop, Argenprop, Cabaprop y Mercado Libre y trae lo nuevo. También busca sola la primera vez que abrís Jacarandá en el día. El rango de precios se cambia en Ajustes.' },
  { sel: '.menu-btn', title: 'Menú', text: 'Acá está todo lo demás: la ayuda, los ajustes, el estado de la búsqueda, en qué barrios te alcanza, el precio del m² por barrio, el crédito hipotecario y los gastos de compra y de venta. También el modo oscuro.' },
];

const T = { i: 0, el: null, pasos: [], opened: [] };  // opened: secciones que abrió el recorrido (se vuelven a cerrar)
const visible = el => el && el.getClientRects().length > 0 && getComputedStyle(el).visibility !== 'hidden';

const tourTarget = step => $$(step.sel).find(visible);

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
  // solo lo que está a la vista (en el celular no hay borde para arrastrar, por ejemplo) o adentro de los filtros
  T.pasos = TOUR.filter(step => !step.sel || step.filtros || tourTarget(step));
  if (i >= T.pasos.length) { endTour(); return; }
  i = Math.max(0, i);
  const step = T.pasos[i];
  if (step.filtros) abrirFiltros(); else cerrarFiltros();
  const target = step.sel ? tourTarget(step) : null;
  if (target?.tagName === 'DETAILS' && !target.open) { target.open = true; T.opened.push(target); }
  target?.scrollIntoView({ block: 'nearest' });
  T.i = i;
  const pop = $('.tour-pop', T.el), hole = $('.tour-hole', T.el);
  const last = i === T.pasos.length - 1;
  pop.innerHTML = `<h3>${esc(step.title)}</h3><p>${conBotones(esc(step.text))}</p>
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
  irse(T.el);
  T.el = null;
  cerrarFiltros();
  T.opened.forEach(d => { d.open = false; });
  T.opened = [];
  store('recorridoVisto', '1');
}

function maybeStartTour() {
  if (!store('recorridoVisto') && S.items.length) setTimeout(() => startTour(), 500);
}
