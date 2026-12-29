'use strict';

// Descartar un departamento y, si se quiere, anotar por qué: al volver a verlo se sabe qué tenía. El motivo es un texto
// corto; los más comunes se ponen y se sacan con un toque. Se cambia cuando sea, desde la ficha.
const MOTIVOS = ['Caro', 'Expensas altas', 'Ubicación', 'Chico', 'Distribución', 'Poca luz', 'Mal estado', 'Ruido'];

const partesDe = texto => String(texto || '').split(',').map(t => t.trim()).filter(Boolean);
// Lo que se guarda es una frase: "Caro, poca luz, no entra la mesa". En pantalla, los comunes son botones y el resto se escribe
const comunesDe = texto => MOTIVOS.filter(m => partesDe(texto).some(p => fold(p) === fold(m)));
const otroDe = texto => partesDe(texto).filter(p => !MOTIVOS.some(m => fold(p) === fold(m))).join(', ');
const juntarMotivo = (comunes, otro) => conMayuscula([...comunes.map(lower1), ...partesDe(otro)].join(', '));

function motivoHTML(x) {
  const mk = markFor(x), puestos = comunesDe(mk.motivo);
  return `<div class="motivo" role="group" aria-label="Por qué lo descartaste" data-id="${esc(x.id)}"${mk.discard ? '' : ' hidden'}>
    <b>¿Por qué lo descartaste?</b>
    <div class="chips">${MOTIVOS.map(m => `<button type="button" class="qchip${puestos.includes(m) ? ' on' : ''}" data-motivo="${m}" aria-pressed="${puestos.includes(m)}">${m}</button>`).join('')}</div>
    <input type="text" maxlength="120" autocomplete="off" placeholder="Otro motivo" aria-label="Otro motivo" value="${esc(otroDe(mk.motivo))}">
  </div>`;
}

function guardarMotivo(caja) {
  const x = caja && S.byId.get(caja.dataset.id), texto = x && juntarMotivo($$('[aria-pressed=true]', caja).map(b => b.dataset.motivo), $('input', caja).value);
  if (!x || !markFor(x).discard || texto === (markFor(x).motivo || '')) return;
  setMark(x, 'motivo', texto).catch(() => toast('No se pudo guardar el motivo'));
}

// Descartar desde la lista: la tarjeta se va, la lista queda donde estaba y abajo se puede deshacer o decir por qué
async function descartar(x) {
  const tarjeta = $(`.card[data-id="${CSS.escape(x.id)}"]`), vecina = tarjeta.nextElementSibling || tarjeta.previousElementSibling, conFoco = tarjeta.contains(document.activeElement);
  await setMark(x, 'discard', true);
  preguntarMotivo(x);
  if (!S.state.hideDiscarded) return;
  moverLista(() => refresh(true));
  if (conFoco && vecina?.isConnected) $('a.title', vecina)?.focus({ preventScroll: true });
}

const deshacerDescarte = x => setMark(x, 'discard', false).then(() => { if (S.state.hideDiscarded) moverLista(() => refresh(true)); }).catch(() => toast('No se pudo guardar la marca'));

// Lo de abajo se va solo, salvo que se lo esté usando
const ESPERA_MOTIVO = 9000;
let espera = 0;
function esperarMotivo() {
  clearTimeout(espera);
  espera = setTimeout(() => {
    const caja = $('#descarte'), usando = document.activeElement === $('input', caja) || (!esDedo.matches && caja.matches(':hover'));
    if (usando) esperarMotivo(); else cerrarMotivo();
  }, ESPERA_MOTIVO);
}

function cerrarMotivo() {
  const caja = $('#descarte');
  clearTimeout(espera);
  guardarMotivo($('.motivo', caja));
  caja.classList.remove('show');
  caja.inert = true;
}

function preguntarMotivo(x) {
  const caja = $('#descarte');
  guardarMotivo($('.motivo', caja));  // (lo que se estaba escribiendo del anterior)
  $('.de-que', caja).innerHTML = motivoHTML(x);
  caja.inert = false;
  caja.classList.add('show');
  $('.toast')?.classList.remove('show');
  // (se dice en voz alta al cambiar el texto)
  $('b', caja).textContent = '';
  $('b', caja).textContent = 'Descartado. ¿Por qué?';
  esperarMotivo();
}

function wireMotivos() {
  const caja = Object.assign(document.createElement('div'), { id: 'descarte', className: 'descarte', inert: true });
  caja.innerHTML = `<div class="de-cab"><b role="status"></b><button type="button" class="link" data-deshacer>Deshacer</button><button type="button" class="de-cerrar" data-cerrar aria-label="Cerrar">×</button></div>
    <div class="de-que"></div>
    <small>Es opcional. Los descartados se ven desde Filtros.</small>`;
  document.body.append(caja);
  caja.addEventListener('click', e => {
    if (e.target.closest('[data-cerrar]')) { cerrarMotivo(); return; }
    if (e.target.closest('[data-deshacer]')) { const x = S.byId.get($('.motivo', caja).dataset.id); cerrarMotivo(); deshacerDescarte(x); return; }
    esperarMotivo();
  });
  // los botones y el casillero son iguales acá y en la ficha
  const guardar = debounce(guardarMotivo, 900);
  document.addEventListener('click', e => {
    const b = e.target.closest?.('[data-motivo]'), donde = b?.closest('.motivo');
    if (!donde) return;
    b.setAttribute('aria-pressed', b.classList.toggle('on'));
    guardarMotivo(donde);
  });
  document.addEventListener('input', e => {
    const donde = e.target.closest?.('.motivo');
    if (!donde) return;
    guardar(donde);
    if (caja.contains(donde)) esperarMotivo();
  });
  document.addEventListener('change', e => guardarMotivo(e.target.closest?.('.motivo')));
  document.addEventListener('keydown', e => {
    if (e.key !== 'Enter' || !e.target.matches?.('.motivo input')) return;
    guardarMotivo(e.target.closest('.motivo'));
    if (caja.contains(e.target)) cerrarMotivo(); else e.target.blur();
  });
  addEventListener('pagehide', () => $$('.motivo').forEach(guardarMotivo), { capture: true });  // (antes que datos.js, que sube los cambios)
}
