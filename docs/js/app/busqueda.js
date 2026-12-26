'use strict';

// Búsqueda por texto, estado de la búsqueda en los portales y cerca de una dirección.

// ----------------------------------------------------------------------------
// Búsqueda por texto
// ----------------------------------------------------------------------------
async function runSearch(q) {
  if (!q.trim()) { S.searchIds = null; return; }
  try {
    S.searchIds = new Set(await J().buscar(q, fold));
  } catch (e) { S.searchIds = null; toast(`No se pudo buscar: ${e.message}`); }
}

// ----------------------------------------------------------------------------
// Estado de actualización
// ----------------------------------------------------------------------------
function updateStatus() {
  const lo = S.meta.last_ok;
  $('#statusText').textContent = S.running ? (S.progress?.lo_nuevo ? 'Lo nuevo ya está; renovando fichas viejas…' : cerrando(S.progress) ? 'Terminando la búsqueda…' : 'Buscando novedades…')
    : `${fmt(S.items.length)} departamentos · actualizado ${whenText(lo?.finished || lo?.started)}`;
  const texto = S.running ? (S.runHidden ? 'Ver progreso' : 'Ocultar progreso') : 'Buscar novedades';
  for (const b of $$('#updateBtn, #menuNovedades')) b.textContent = texto;
  $('#updateBtn').classList.toggle('running', S.running);
}

// El progreso (o el resumen de la última búsqueda, hasta que se cierra), arriba de la lista
function renderRun(p) {
  const box = $('#run'), antes = box.offsetHeight;
  const visto = String(p?.run) === store('runSeen');
  box.hidden = !p || (S.running ? !!S.runHidden : p.state !== 'terminado' || visto);
  if (!box.hidden) {
    const nuevos = p.nuevos && (!S.running || p.lo_nuevo) ? '<button class="primary small" id="runNew">Ver los nuevos</button>' : '';
    const { clase, html } = S.running
      ? avanceHTML(p, nuevos + '<button class="ghost small" id="runStop">Detener</button><button class="ghost small" id="runHide">Ocultar</button>')
      : resumenHTML(p, nuevos + '<button class="ghost small" id="runClose">Cerrar</button>');
    box.className = `run ${clase}`;
    actualizar(box, html);
  }
  const ahora = box.offsetHeight;
  document.documentElement.style.setProperty('--run-h', `${ahora}px`);
  if (!antes !== !ahora) correrLista(antes - ahora);
}

// Aparece o se va el progreso: la lista se corre de a poco (desde: cuántos píxeles más abajo estaba)
function correrLista(desde) {
  const raiz = document.documentElement.style;
  if (desde < 0) animar($('#run'), [{ transform: `translateY(${desde}px)` }, { transform: 'none' }]);
  else if (!enCelular.matches) raiz.overflow = 'clip';  // (que no aparezca la barra de desplazamiento)
  animar($('#layout'), [{ transform: `translateY(${desde}px)` }, { transform: 'none' }]).then(() => { raiz.overflow = ''; });
}

async function pollStatus() {
  let st;
  clearTimeout(pollStatus.t);
  try { st = await J().estado(); } catch (e) { pollStatus.t = setTimeout(pollStatus, 30000); return; }
  const wasRunning = S.running;
  S.running = st.running;
  if (!S.running) S.runHidden = false;
  S.progress = st.progress;
  renderRun(st.progress);
  try {
    if (st.version && st.version !== S.version && (!st.running || !S.items.length || Date.now() - (pollStatus.lastReload || 0) > 90000)) {
      pollStatus.lastReload = Date.now();
      S.meta = await J().meta();
      diaDeLaBusqueda();
      await loadData(true);
      if (wasRunning && !st.running) toast('Búsqueda terminada: la lista está actualizada');
      else if (st.running && st.progress?.lo_nuevo) toast('Lo nuevo ya está en la lista');
    }
    updateStatus();
  } catch (e) { /* GitHub no respondió: se reintenta en el próximo turno */ }
  // Mientras busca, cada 10 segundos; si no, cada minuto (y al volver a la pestaña): así, cuando
  // cualquier persona busca novedades, la lista se actualiza sola en todas las páginas abiertas
  pollStatus.t = setTimeout(pollStatus, st.running ? 10000 : 60000);
}

// La búsqueda del día se pide sola la primera vez que se abre la página (o que se vuelve a ella, si quedó abierta desde ayer)
async function busquedaDelDia() {
  const hoy = todayISO();
  if (busquedaDelDia.vista === hoy || Date.now() - (Number(store('busquedaPedida')) || 0) < 10 * 60000) return;  // (o la pidió recién otra pestaña)
  busquedaDelDia.vista = hoy;
  try {
    if (!(await J().buscarSiFalta())) return;
  } catch (e) { busquedaDelDia.vista = ''; return; }  // (sin conexión: al volver a la página se prueba de nuevo)
  store('busquedaPedida', String(Date.now()));
  S.searchAsked = true;  // (la búsqueda lee los favoritos de Zonaprop al empezar: no hace falta pedirlos aparte)
  toast('Empezó la búsqueda de hoy.');
  pollStatus();
}

async function startUpdate() {
  try {
    const r = await J().buscarNovedades();
    S.running = true;
    S.runHidden = false;
    if (!r.ok) toast('Ya hay una búsqueda en curso.');
    // (sin el avance de la búsqueda anterior, que diría "Terminando la búsqueda…")
    S.progress = { state: 'corriendo', mensaje: 'Pidiéndole la búsqueda a la PC de casa…', portals: {} };
    renderRun(S.progress);
    updateStatus();
    clearTimeout(pollStatus.t);
    pollStatus.t = setTimeout(pollStatus, 8000);
  } catch (e) { toast(`No se pudo iniciar la búsqueda: ${e.message}`, 6000); }
}

// ----------------------------------------------------------------------------
// Cerca de una dirección
// ----------------------------------------------------------------------------
// El buscador está en los filtros y en el paso "¿Dónde?" del asistente: con el asistente abierto, se usa el suyo
const nearEl = sel => (W_ACTIVE() && WZ.el.querySelector(sel)) || $(sel);

// Algo cambió en "cerca de": se redibujan los filtros (y el asistente, si está abierto), el mapa y la lista
function nearChanged() {
  renderFilters();
  if (W_ACTIVE()) renderWizard(true);
  renderNear();
  saveState();
  refresh();
  if (W_ACTIVE()) wizCount();
}

function clearNear() {
  S.state.near = null;
  nearChanged();
}

function nearRadius() {
  const v = parseFloat(String(nearEl('#nearVal')?.value || '').replace(',', '.'));
  if (!v || v <= 0) return null;
  const m = nearEl('#nearUnit')?.value === 'km' ? v * 1000 : v;
  return Math.max(50, Math.min(30000, Math.round(m)));
}

function setNearRadius(r) {
  S.state.nearR = r;
  if (S.state.near) S.state.near.r = r;
  nearChanged();
}

async function searchNear() {
  const q = nearEl('#nearQ').value.trim();
  const box = nearEl('#nearResults');
  if (!q) { box.textContent = 'Escribí una dirección, una esquina o un lugar.'; return; }
  box.textContent = 'Buscando…';
  let res = [];
  try { res = await J().geocode(q); } catch (e) { /* sin conexión */ }
  if (!res.length) {
    box.textContent = 'No encontré esa dirección. Probá con calle y altura (Thames 1500) o con una esquina (Thames y Honduras).';
    return;
  }
  if (res.length === 1) { applyNear(res[0], q); return; }
  S._nearRes = res;
  box.innerHTML = '<div class="sub">¿Cuál de estas?</div><div class="chips">' + res.map((r, i) => `<button class="chip" data-near="${i}">${esc(r.label)}</button>`).join('') + '</div>';
}

function applyNear(r, q) {
  const radius = nearRadius() || S.state.nearR || 800;
  S.state.nearR = radius;
  S.state.near = { label: r.label, lat: r.lat, lng: r.lng, r: radius, q };
  nearChanged();
  toast(`Mostrando lo que está a menos de ${fmtDist(radius)} de ${r.label}`);
}
