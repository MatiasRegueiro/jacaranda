'use strict';
// El asistente que arma la búsqueda en pasos. Se abre solo la primera vez de cada perfil y después con el botón
// "✦ Asistente" de los filtros. Cambia los filtros de verdad (la lista de atrás se actualiza y se ve cuántos quedan);
// "Salir sin cambios" vuelve a como estaban. Usa las mismas piezas que la ventana de filtros (app/filtros.js).

// Un paso por sección de los filtros (FILTER_GROUPS), en el mismo orden y con las mismas piezas que la ventana
const WIZ_TEXTOS = {
  precio: ['¿Cuánto querés gastar?', 'En dólares. Si no tenés un mínimo, dejalo vacío.'],
  barrios: ['¿Dónde?', 'Tocá los barrios que te interesan; si no marcás ninguno, se muestran todos. También podés buscar cerca de un lugar o dibujar una zona en el mapa.'],
  tamano: ['¿De qué tamaño?', 'Un 2 ambientes es living más un dormitorio. Podés marcar varios seguidos: el 2 y el 4 es de 2 a 4. Lo que no te importe, dejalo sin marcar.'],
  antig: ['¿Nuevo o usado?', '“A estrenar” es que nadie vivió antes. Podés marcar varias opciones: se suman. Si no marcás ninguna, se muestran todos.'],
  caract: ['¿Qué tiene que tener?', 'Con un toque, <b>lo necesitás</b>. Con dos, <b>te gustaría</b>: no saca a nadie, pero suben en la lista. Con tres, <b>no lo querés</b>.'],
  entorno: ['¿Y el entorno?', 'Lo que querés tener cerca y lo que preferís evitar, con mapas oficiales.'],
  pub: ['¿Desde cuándo y en qué portales?', 'Para ver solo lo más nuevo o dejar afuera algún portal. Si no te importa, seguí.'],
  avanzado: ['¿Algo más?', 'Tus marcas (visitados, contactados, descartados) y otras opciones. La primera vez, dejalo como está.'],
};
const WIZ_STEPS = [
  ...FILTER_GROUPS.map(([id]) => {
    const [title, lead] = WIZ_TEXTOS[id];
    return { id, title, lead, body: () => GROUP_BODY[id]() + (id !== 'precio' ? '' : `
      <p class="hint">Jacarandá trae avisos ${capRange(S.meta.precio_min, S.meta.precio_max || 115000)}. Ese rango se cambia en Ajustes.</p>`) };
  }),
  {
    id: 'fin', title: 'Listo', lead: '',
    body: () => {
      const rows = FILTER_GROUPS.map(([g, l]) => `<tr><th>${esc(l)}</th><td>${esc(groupSummary(g) || 'Sin filtro')}</td></tr>`).join('');
      return `<table class="wiz-sum"><tbody>${rows}</tbody></table>
        <label class="toggle big"><input type="checkbox" id="wizSave"${S.state.presets.length ? '' : ' checked'}> <span>Guardarlos en <b>Mis filtros</b>, para volver a ellos con un clic</span></label>
        <label class="wiz-name">Con el nombre <input type="text" id="wizSaveName" maxlength="80" value="${esc(suggestPresetName())}" autocomplete="off"></label>
        <p class="hint">Todo se puede ajustar después con el botón <b>Filtros</b>. Ahí también está <b>✦ Asistente</b>, para volver a empezar.</p>`;
    },
  },
];

const WZ = { i: 0, snap: null, first: false, el: null };  // estado del asistente abierto
const W_ACTIVE = () => !!WZ.el;

function openWizard(first = false) {
  if (WZ.el) return;
  WZ.i = 0;
  WZ.first = first;
  WZ.snap = JSON.stringify(S.state);
  if (S.favView) { S.favView = false; refresh(); }
  const el = document.createElement('div');
  el.className = 'wiz-bg';
  el.innerHTML = `<div class="wiz" role="dialog" aria-modal="true" aria-labelledby="wizTitle">
      <div class="wiz-head"><ol class="wiz-dots" aria-label="Pasos"></ol>
        <button class="wiz-x" data-wiz="cancel" title="Salir sin cambios" aria-label="Salir sin cambios">×</button></div>
      <div class="wiz-body" id="wizBody"></div>
      <div class="wiz-foot"><span class="wiz-count" aria-live="polite"></span>
        <button class="ghost wiz-back" data-wiz="back">Atrás</button><button class="primary wiz-next" data-wiz="next">Siguiente</button></div>
    </div>`;
  document.body.appendChild(el);
  WZ.el = el;
  WZ.antes = null;
  wireWizard(el);
  renderWizard();
}

// Cómo volver a encontrar un control después de redibujar
const wizKey = e => (!e || !WZ.el?.contains(e) ? null : e.id ? '#' + e.id
  : ['num', 'cant', 'bool', 'tri', 'entrega'].map(k => e.dataset?.[k] != null && `[data-${k}="${CSS.escape(e.dataset[k])}"]`).find(Boolean)
  || (e.name ? `input[name="${e.name}"][value="${CSS.escape(e.value)}"]` : null));

// keep: se redibuja el mismo paso (cambiaron los números o "cerca de"), sin cerrar lo desplegado ni perder el foco
function renderWizard(keep = false) {
  const step = WIZ_STEPS[WZ.i], last = WZ.i === WIZ_STEPS.length - 1;
  const opened = keep ? [...WZ.el.querySelectorAll('.wiz-step details[open] > summary')].map(s => s.textContent) : [];
  const focused = keep && wizKey(document.activeElement);
  const ventana = WZ.el.querySelector('.wiz'), alto = ventana.offsetHeight;
  actualizar(WZ.el.querySelector('.wiz-dots'), WIZ_STEPS.map((s, i) =>
    `<li class="${i === WZ.i ? 'on' : i < WZ.i ? 'done' : ''}"><button data-wiz-go="${i}" title="${esc(s.title)}" aria-label="Paso ${i + 1}: ${esc(s.title)}"${i === WZ.i ? ' aria-current="step"' : ''}></button></li>`).join(''));
  const hello = WZ.first && WZ.i === 0
    ? `<p class="wiz-hello">Te hago unas preguntas para armar tu búsqueda. Podés saltear las que quieras${Object.keys(S.state.tri).length || S.state.price.max ? '; arrancan con tus filtros de ahora' : ''}.</p>` : '';
  $('#wizBody').innerHTML = `${hello}<p class="wiz-n">Paso ${WZ.i + 1} de ${WIZ_STEPS.length}</p>
    <h2 class="m-title" id="wizTitle">${esc(step.title)}</h2>${step.lead ? `<p class="m-lead">${step.lead}</p>` : ''}
    <div class="wiz-step">${step.body()}</div>`;
  // (en Características ya lo explica el texto)
  if (step.id !== 'caract' && $('#wizBody [data-tri]')) $('#wizBody .wiz-step').insertAdjacentHTML('beforebegin', $('.filters-head .legend').outerHTML);
  for (const a of $$('#wizBody a')) a.target = '_blank';  // (la ayuda, aparte: sin perder lo que se está armando)
  WZ.el.querySelectorAll('.wiz-step details > summary').forEach(s => { if (opened.includes(s.textContent)) s.parentElement.open = true; });
  const back = WZ.el.querySelector('.wiz-back'), next = WZ.el.querySelector('.wiz-next');
  back.textContent = WZ.i ? 'Atrás' : 'Salir sin cambios';
  back.dataset.wiz = WZ.i ? 'back' : 'cancel';
  next.textContent = last ? 'Ver los departamentos' : 'Siguiente';
  wizCount();
  if (!keep && WZ.antes != null && WZ.antes !== WZ.i) {  // el paso entra del lado hacia donde se va
    animar($('#wizBody'), [{ opacity: 0, transform: `translateX(${WZ.i > WZ.antes ? 24 : -24}px)` }, { opacity: 1, transform: 'none' }]);
    animar(ventana, [{ height: `${alto}px` }, { height: `${ventana.offsetHeight}px` }]);  // (cada paso tiene su alto)
  }
  WZ.antes = WZ.i;
  if (keep) { if (focused) WZ.el.querySelector(focused)?.focus({ preventScroll: true }); }
  else (WZ.el.querySelector('.wiz-step input, .wiz-step button') || next).focus({ preventScroll: true });
}

function wizCount() {
  const n = S.filtered.length;
  WZ.el.querySelector('.wiz-count').innerHTML = `<b>${fmt(n)}</b> ${n === 1 ? 'departamento' : 'departamentos'} con lo elegido`;
  if (WZ.i === WIZ_STEPS.length - 1) {
    const lead = $('#wizBody .m-lead') || $('#wizTitle');
    if (lead && !$('#wizBody .wiz-total')) lead.insertAdjacentHTML('afterend', '<p class="wiz-total"></p>');
    const t = $('#wizBody .wiz-total');
    if (t) t.innerHTML = n ? `Con lo que elegiste hay <b>${fmt(n)}</b> ${n === 1 ? 'departamento' : 'departamentos'}.`
      : 'Con todo esto no queda ningún departamento. Volvé atrás y aflojá algún filtro.';
  }
}

const wizRefresh = debounce(() => { refresh(); if (WZ.el) wizCount(); }, 150);

function closeWizard(keep) {
  if (!WZ.el) return;
  if (keep) {
    S.state.wiz = 1;
    if ($('#wizSave')?.checked) savePreset($('#wizSaveName')?.value); else saveState();
  } else {
    S.state = JSON.parse(WZ.snap);
    S.state.wiz = 1;  // ya lo vio: no vuelve a abrirse solo
    saveState();
  }
  irse(WZ.el);
  WZ.el = null;
  renderFilters();
  renderNear(false);
  dibujarZona(false);
  refresh();
  if (keep) toast('Listo. Podés ajustar todo con el botón “Filtros”.');
  maybeStartTour();
}

// La zona se dibuja en el mapa de atrás: el asistente se corre y vuelve al terminar
function wizZona() {
  const volver = () => { if (!WZ.el) return; WZ.el.hidden = false; renderWizard(true); };
  if (S.state.zona) { botonDeZona(); volver(); return; }
  WZ.el.hidden = true;
  empezarZona(volver);
}

function wireWizard(el) {
  el.addEventListener('click', e => {
    if (e.target === el) return;  // un clic afuera no cierra: se perdería lo elegido
    const go = e.target.closest('[data-wiz-go]');
    if (go) { WZ.i = Number(go.dataset.wizGo); renderWizard(); return; }
    const a = e.target.closest('[data-wiz]')?.dataset.wiz;
    if (a === 'cancel') { closeWizard(false); return; }
    if (a === 'back') { WZ.i = Math.max(0, WZ.i - 1); renderWizard(); return; }
    if (a === 'next') { if (WZ.i === WIZ_STEPS.length - 1) closeWizard(true); else { WZ.i++; renderWizard(); } return; }
    if (e.target.closest('[data-zona]')) wizZona();
  });
  conectarOpciones(el, wizRefresh);
  el.addEventListener('input', e => {
    if (e.target.dataset.num) { readNum(e.target); wizRefresh(); }
    else if (e.target.id === 'wizSaveName') $('#wizSave').checked = true;  // escribir un nombre es querer guardarlos
  });
  el.addEventListener('change', e => {
    const r = readFilterInput(e.target, el);
    if (r === 'redraw') setTimeout(() => { if (WZ.el) renderWizard(true); });  // después de que el foco pasó al siguiente
    if (r) wizRefresh();
  });
  el.addEventListener('keydown', e => {
    if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); closeWizard(false); }  // sin cerrar también la ficha de atrás
    if (e.key !== 'Enter' || e.target.tagName !== 'INPUT') return;
    if (e.target.id === 'nearQ') { e.preventDefault(); searchNear(); }
    else if (e.target.id === 'nearVal') { e.preventDefault(); const r = nearRadius(); if (r) setNearRadius(r); }
    else if (e.target.type === 'text') { e.preventDefault(); WZ.el.querySelector('.wiz-next').click(); }
  });
}

// La primera vez de cada perfil (con avisos ya cargados) se abre solo
function maybeStartWizard() {
  if (S.state.wiz || !S.items.length || WZ.el) return false;
  setTimeout(() => openWizard(true), 400);
  return true;
}
