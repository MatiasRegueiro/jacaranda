'use strict';

// Mis filtros: juegos de filtros guardados con nombre, para volver a ellos con un clic. Cada perfil tiene los suyos.

const PRESET_SKIP = ['view', 'open', 'compare', 'mapa', 'presets', 'v', 'q', 'inBounds', 'wiz'];
const PRESET_MAX = 20;
const presetOf = st => Object.fromEntries(Object.entries(st).filter(([k]) => !PRESET_SKIP.includes(k))
  .map(([k, v]) => [k, JSON.parse(JSON.stringify(v ?? null))]));
// Comparación que no depende del orden de las claves ni de vacíos (null, 0, false): "sin filtro" de varias formas
const stableStr = v => (v && typeof v === 'object' ? (Array.isArray(v) ? `[${v.map(stableStr)}]`
  : `{${Object.keys(v).sort().filter(k => ![null, undefined, 0, false, ''].includes(v[k])).map(k => `${k}:${stableStr(v[k])}`)}}`) : JSON.stringify(v ?? null));
const presetKey = f => stableStr(presetOf(Object.assign(defaultState(), f)));
// El guardado que coincide con los filtros de ahora (o undefined)
function currentPreset() {
  const now = stableStr(presetOf(S.state));
  return S.state.presets.find(p => presetKey(p.f) === now);
}
const newPresetId = () => 'p' + Date.now().toString(36) + Math.random().toString(36).slice(2, 5);
// Un nombre para los filtros de ahora: dónde, tamaño y precio ("Palermo, Belgrano · 2 a 3 amb. · hasta USD 115.000")
function suggestPresetName() {
  const parts = ['barrios', 'tamano', 'precio'].map(g => groupSummary(g)).filter(Boolean);
  let name = parts.join(' · ');
  if (name.length > 60) name = name.slice(0, 59).replace(/[\s·,]+\S*$/, '') + '…';
  if (name && !S.state.presets.some(p => p.name === name)) return name;
  let n = S.state.presets.length + 1;
  while (S.state.presets.some(p => p.name === `Mis filtros ${n}`)) n++;
  return S.state.presets.length ? `Mis filtros ${n}` : 'Mis filtros';
}

// Guarda los filtros de ahora con un nombre (si ya hay uno con ese nombre, lo reemplaza)
function savePreset(name) {
  name = String(name || '').trim().slice(0, 80) || suggestPresetName();
  const list = S.state.presets, old = list.find(p => p.name.toLowerCase() === name.toLowerCase());
  if (!old && list.length >= PRESET_MAX) { toast(`Ya tenés ${PRESET_MAX} guardados: borrá alguno antes de guardar otro`, 5000); return false; }
  const p = { id: old?.id || newPresetId(), name, at: todayISO(), f: presetOf(S.state) };
  if (old) list[list.indexOf(old)] = p; else list.push(p);
  saveState();
  renderPresetMenu(true);
  toast(old ? `Listo: “${name}” quedó con los filtros que tenés puestos` : `Listo: guardado como “${name}”. Para volver: “Mis filtros”`, 5000);
  return true;
}

function loadPreset(id) {
  const p = S.state.presets.find(x => x.id === id);
  if (!p) return;
  const antes = presetOf(S.state), buscado = S.state.q, deshacer = async () => {
    ponerFiltros(antes);
    if (!buscado) return;
    $('#q').value = S.state.q = buscado;
    await runSearch(buscado);
    refresh();
  };
  ponerFiltros(p.f);
  renderPresetMenu(true);
  toast(`Volviste a “${p.name}”`, 7000, { texto: 'Deshacer', hacer: deshacer });
}

// Cambia todos los filtros por esos (los de uno guardado); lo que no es un filtro queda como está
function ponerFiltros(f) {
  const st = S.state;
  const keep = Object.fromEntries(PRESET_SKIP.filter(k => k in st && k !== 'q' && k !== 'inBounds').map(k => [k, st[k]]));
  S.state = normalizeState(Object.assign({}, JSON.parse(JSON.stringify(f)), keep, { v: st.v }));
  S.searchIds = null;
  $('#q').value = '';
  if ($('#inBounds')) $('#inBounds').checked = false;
  S.favView = false;
  syncSort();
  renderFilters();
  renderNear();
  dibujarZona();
  saveState();
  refresh();
}

function renamePreset(id, name) {
  const list = S.state.presets, p = list.find(x => x.id === id);
  name = String(name || '').trim().slice(0, 80);
  if (!p || !name || name === p.name) return;
  if (list.some(x => x !== p && x.name.toLowerCase() === name.toLowerCase())) { toast(`Ya hay uno que se llama “${name}”`, 4000); return; }
  p.name = name;
  saveState();
}

async function deletePreset(id) {
  const p = S.state.presets.find(x => x.id === id);
  if (!p || !(await preguntar(`¿Borrar “${p.name}”? Los filtros de ahora no cambian.`, { si: 'Borrarlo', peligro: true }))) return;
  S.state.presets = S.state.presets.filter(x => x !== p);
  saveState();
  renderPresetMenu(true);
  toast(`“${p.name}” borrado`);
}

// El menú: los guardados (tocar uno vuelve a él) y un casillero para guardar los de ahora. Se arma de nuevo al
// abrirlo; mientras está abierto, no (se perdería lo que se está escribiendo), salvo después de un cambio en él.
function renderPresetMenu(force = false) {
  const menu = $('#presetMenu'), cur = currentPreset();
  const sum = menu.querySelector('summary');
  sum.textContent = cur ? cur.name : 'Mis filtros';
  sum.title = cur ? `Estás usando “${cur.name}”` : 'Guardar tus filtros o volver a ellos';
  sum.classList.toggle('on', !!cur);
  if (menu.open && !force) return;
  const list = S.state.presets;
  const rows = list.map(p => `<li class="pm-row${p === cur ? ' on' : ''}" data-pid="${esc(p.id)}">
      <button class="pm-name" data-preset="load" title="${p === cur ? 'Estás usando estos filtros' : `Volver a estos filtros (guardados el ${dmy(p.at).slice(0, 5)})`}"${p === cur ? ' aria-current="true"' : ''}>${p === cur ? '<span aria-hidden="true">✓ </span>' : ''}${esc(p.name)}</button>
      <button class="icon pm-act" data-keep data-preset="rename" aria-label="Cambiar el nombre de “${esc(p.name)}”" title="Cambiar el nombre">✎</button>
      <button class="icon pm-act" data-keep data-preset="update" aria-label="Guardar en “${esc(p.name)}” los filtros de ahora" title="Guardar acá los filtros de ahora"${p === cur ? ' disabled' : ''}>↻</button>
      <button class="icon pm-act" data-keep data-preset="del" aria-label="Borrar “${esc(p.name)}”" title="Borrar">×</button>
    </li>`).join('');
  menu.querySelector('.menu-pop').innerHTML = `
    ${list.length ? `<ul class="pm-list">${rows}</ul>` : '<p class="hint">Todavía no guardaste ninguno.</p>'}
    <form class="pm-save">
      <label for="presetName">${cur ? 'Guardar una copia como' : 'Guardar los filtros de ahora como'}</label>
      <div><input type="text" id="presetName" maxlength="80" value="${esc(suggestPresetName())}" autocomplete="off"><button class="primary small" type="submit" data-keep>Guardar</button></div>
    </form>
    <p class="hint">Cada perfil guarda los suyos. ${boton('Limpiar filtros')} no los borra.</p>`;
}

// Cambiar el nombre en el lugar: el botón se vuelve un casillero (Enter o salir de él guarda; Escape, no)
function startRename(row) {
  const p = S.state.presets.find(x => x.id === row.dataset.pid);
  if (!p) return;
  const btn = row.querySelector('.pm-name'), inp = document.createElement('input');
  Object.assign(inp, { type: 'text', value: p.name, maxLength: 80, className: 'pm-edit' });
  inp.setAttribute('aria-label', 'Nombre');
  let done = false;
  const finish = ok => {
    if (done) return;
    done = true;
    if (ok) renamePreset(p.id, inp.value);
    renderPresetMenu(true);
    $('#presetMenu').querySelector(`[data-pid="${CSS.escape(p.id)}"] .pm-name`)?.focus();
  };
  inp.addEventListener('keydown', e => {
    if (e.key === 'Enter') { e.preventDefault(); finish(true); }
    else if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); finish(false); }
  });
  inp.addEventListener('blur', () => finish(true));
  btn.replaceWith(inp);
  inp.focus();
  inp.select();
}
