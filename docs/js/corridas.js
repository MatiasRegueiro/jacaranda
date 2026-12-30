'use strict';
// Los eventos de la página de Estado: todo lo que corrió en la PC (búsquedas y tareas de Zonaprop; hasta diciembre de 2026,
// también un control que se fijaba si tocaba buscar) y los cambios de ajustes o del programa, con su resultado de verdad. GitHub sabe si el programa terminó sin
// errores; si un portal quedó por la mitad lo anota la PC (ver jacaranda/eventos.py). Acá se juntan.

const TIPO = { 'buscar.yml': 'buscar', 'programa.yml': 'programa', 'zonaprop.yml': 'zonaprop' };
const RESULTADO = {
  success: ['Terminó bien', 'ok'], failure: ['Falló', 'mal'], cancelled: ['Cancelada', 'gris'], timed_out: ['Se pasó de tiempo', 'mal'],
  skipped: ['No hizo falta', 'gris'], startup_failure: ['No arrancó', 'mal'],
};
const EN_CURSO = { queued: 'Esperando a la PC', waiting: 'Esperando a la PC', pending: 'Esperando a la PC', requested: 'Pedida', in_progress: 'En curso' };
const PIDIO = { buscar: 'Pidió la búsqueda', zonaprop: 'Pidió leer los favoritos' };
const FILTROS = [['todo', 'Todo'], ['buscar', 'Búsquedas'], ['zonaprop', 'Zonaprop'], ['cambio', 'Cambios'], ['mal', 'Con problemas']];
const ms = iso => (iso ? Date.parse(iso) : NaN);
const MINUTO = 60000;
const DEL_DIA = 'Búsqueda del día';  // (el nombre que le pone buscar.yml a la que pide la página al abrirse)

/**
 * Una sola lista, de lo más nuevo a lo más viejo: [{ id, tipo, cuando, c, pc, pidio, x }]. c: la corrida en GitHub; pc: lo
 * que anotó la PC; pidio: lo que pidió un control automático; x: un cambio. enteras: ya no hay corridas más viejas.
 */
function unirEventos(corridas, registro = [], cambios = [], enteras = true) {
  const lista = corridas.map(c => {
    const tipo = TIPO[c.flujo] || 'otro', desde = ms(c.inicio), hasta = c.fin ? ms(c.fin) : Infinity;
    // (las búsquedas de antes de que se anotara el número de corrida se reconocen por la hora)
    const pc = registro.find(r => r.corrida && String(r.corrida) === String(c.id))
      || registro.find(r => !r.corrida && r.tipo === tipo && ms(r.inicio) >= desde && ms(r.inicio) <= hasta) || null;
    // lo que pide un control empieza enseguida; él pudo haber esperado horas a que se prendiera la PC
    const pedida = tipo === 'programa' && c.fin && corridas.find(x => x.sola && x.evento === 'workflow_dispatch' && ms(x.creada) >= Math.max(desde, hasta - 10 * MINUTO) && ms(x.creada) <= hasta + MINUTO);
    const pidio = pedida ? TIPO[pedida.flujo] : tipo === 'programa' ? { busqueda: 'buscar', zonaprop: 'zonaprop' }[pc?.resultado] : null;
    return { id: `c${c.id}`, tipo, cuando: c.inicio, c, pc, pidio: pidio || null };
  });
  const primera = enteras ? -Infinity : Math.min(...lista.map(e => ms(e.cuando)));
  for (const x of cambios) if (ms(x.fecha) >= primera) lista.push({ id: `x${x.sha}`, tipo: 'cambio', cuando: x.fecha, x });
  return lista.sort((a, b) => ms(b.cuando) - ms(a.cuando));
}

// Los portales que no se leyeron enteros, por su nombre
const incompletos = pc => Object.entries(pc?.portales || {}).filter(([, p]) => NO_ENTERO.has(p.fase)).map(([s]) => nombreDelPortal(s));

// Cómo salió: { txt, cls, nota }
function resultadoDe({ tipo, c, pc, pidio }) {
  if (tipo === 'cambio') return { txt: 'Guardado', cls: 'gris' };
  if (c.estado !== 'completed') return { txt: EN_CURSO[c.estado] || c.estado, cls: 'curso' };
  const [txt, cls] = RESULTADO[c.resultado] || [c.resultado || 'Terminó', 'gris'];
  if (tipo === 'programa' && c.resultado === 'cancelled') return { txt: 'Lo reemplazó otro', cls: 'gris' };  // (esperaba a la PC)
  if (c.resultado !== 'success') return { txt, cls, nota: pc?.error };
  if (pc?.resultado === 'error') return { txt: 'Falló', cls: 'mal', nota: pc.error };
  if (tipo === 'programa') return pidio ? { txt: PIDIO[pidio], cls: 'ok' } : { txt: 'No hacía falta', cls: 'gris' };
  if (tipo !== 'buscar') return { txt, cls };
  if (!pc?.resultado) return { txt: 'Terminó', cls: 'gris', nota: 'sin datos de los portales' };
  if (pc.resultado === 'detenida') return { txt: 'Detenida', cls: 'gris' };
  if (pc.sin_publicar) return { txt: 'No se pudo publicar', cls: 'mal' };
  if (pc.resultado === 'parcial') return { txt: 'Quedó incompleta', cls: 'aviso', nota: listY(incompletos(pc)) || pc.error || 'faltó parte de algún portal' };
  return { txt, cls };
}

const conProblemas = e => ['mal', 'aviso'].includes(resultadoDe(e).cls) || !!e.pc?.avisos?.length;
const pasaFiltro = (e, filtro) => filtro === 'todo' || (filtro === 'mal' ? conProblemas(e) : e.tipo === filtro);

function duracion(min) {
  if (min < 1) return 'menos de 1 min';
  const h = Math.floor(Math.round(min) / 60), m = Math.round(min) % 60;
  return h ? `${h} h${m ? ` ${m} min` : ''}` : `${m} min`;
}

// Cuánto tardó, sin lo que esperó a que la PC la tomara (si la PC lo anotó): { tardo, espera }, en minutos
function tiempos({ tipo, c, pc }) {
  if (!c?.fin || (tipo === 'programa' && c.resultado === 'cancelled')) return {};
  const espera = pc ? Math.max(0, (ms(pc.inicio) - ms(c.inicio)) / MINUTO) : 0;
  const total = (ms(c.fin) - ms(c.inicio)) / MINUTO;
  if (espera > 3) return { tardo: total - espera, espera };
  // un control o una lectura tardan segundos: si no, estuvo esperando a que se prendiera la PC
  return !pc && tipo !== 'buscar' && total > 12 ? { espera: total } : { tardo: total };
}

function tardoHTML(e) {
  const { tardo, espera } = tiempos(e);
  return [tardo != null && duracion(tardo), espera && `<small>esperó a la PC ${duracion(espera)}</small>`].filter(Boolean).join(' ') || '—';
}

// Qué fue, y en una línea qué trajo o qué cambió
function queHTML({ tipo, c, pc, x }) {
  if (tipo === 'cambio') return `${x.tipo === 'programa' ? 'Cambio en el programa' : 'Cambio de ajustes'} <small>${esc(x.texto)}</small>`;
  if (tipo === 'programa') return 'Control automático';
  const trajo = tipo === 'buscar' && pc && (pc.desde_cero ? `${fmt(pc.sumados)} departamentos` : [pc.nuevos && `${fmt(pc.nuevos)} ${pc.nuevos === 1 ? 'nuevo' : 'nuevos'}`, pc.bajas_precio && `${fmt(pc.bajas_precio)} ${pc.bajas_precio === 1 ? 'bajó' : 'bajaron'} de precio`].filter(Boolean).join(', '));
  return `${esc(c.nombre || 'Búsqueda')}${trajo ? ` <small>${trajo}</small>` : ''}`;
}

// Los pasos en GitHub, sin los que agrega él (preparar, limpiar), salvo que hayan fallado
const DE_GITHUB = /^(Set up job|Complete job|Post )/;
function pasosHTML(pasos) {
  const filas = pasos.filter(p => p.resultado !== 'skipped' && (p.resultado === 'failure' || !DE_GITHUB.test(p.nombre))).map(p => {
    const seg = p.inicio && p.fin ? Math.round((ms(p.fin) - ms(p.inicio)) / 1000) : null;
    const estado = p.resultado === 'success' ? '' : ` <span class="corrida ${p.resultado === 'failure' ? 'mal' : 'curso'}">${esc(p.resultado === 'failure' ? 'Falló acá' : p.resultado === 'cancelled' ? 'Se cortó acá' : 'En curso')}</span>`;
    return `<li>${esc(p.nombre)}${seg == null ? '' : `: ${seg < 60 ? `${seg} s` : duracion(seg / 60)}`}${estado}</li>`;
  }).join('');
  return filas ? `<ol>${filas}</ol>` : '<p class="hint">Todavía no empezó.</p>';
}

// Todo lo que se sabe de un evento. pasos: los de GitHub, null si todavía no llegaron o un texto si no se pudieron leer
function detalleHTML(e, pasos) {
  const { tipo, c, pc } = e, { espera } = tiempos(e), partes = [];
  const bloque = (titulo, html) => partes.push(`<section><h3>${titulo}</h3>${html}</section>`);
  const lineas = l => `<pre>${esc(l.join('\n'))}</pre>`;
  if (pc?.error) bloque('El error', `<pre>${esc(pc.error)}</pre>`);
  if (tipo === 'buscar' && pc?.portales) {
    const filas = Object.entries(pc.portales).map(([s, p]) => `<li${NO_ENTERO.has(p.fase) ? ' class="no"' : ''}><b>${esc(nombreDelPortal(s))}:</b> ${esc(p.fase === 'listo' ? String(p.mensaje).replace(/^Listo: /, '') : `${FASE[p.fase] || p.fase}. ${p.mensaje}`)}</li>`).join('');
    bloque('Cada portal', `<p>${loQueTrajo(pc)}</p><ul>${filas}</ul>`);
  }
  if (pc?.publicado?.length) {
    bloque('Publicación', `<ul>${pc.publicado.map(p => `<li>${fmt(p.archivos)} ${p.archivos === 1 ? 'archivo' : 'archivos'}, ${dec(p.mb)} MB, en ${p.segundos} s${p.repetidos ? ` <span class="stale">(hubo que repetir ${p.repetidos === 1 ? 'un pedido' : `${p.repetidos} pedidos`})</span>` : ''}</li>`).join('')}</ul>`);
  }
  if (pc?.avisos?.length) bloque('Lo que salió mal, según el registro', lineas(pc.avisos));
  if (pc?.registro?.length) bloque('Registro de la PC', lineas(pc.registro));
  bloque('Pasos', typeof pasos === 'string' ? `<p class="hint">${esc(pasos)}</p>` : pasos ? pasosHTML(pasos) : '<p class="hint">Cargando…</p>');
  const datos = [
    ['Lo pidió', c.nombre === DEL_DIA ? 'la página, al abrirla por primera vez en el día' : c.sola ? 'la PC o GitHub, sin que nadie tocara nada' : 'una persona, desde la página'],
    espera && ['Esperó a la PC', duracion(espera)],
    pc?.pc && ['En la PC', pc.pc],
    pc?.version && ['Versión del programa', pc.version],
    ['Corrida', c.id],
  ].filter(Boolean).map(([k, v]) => `${k}: ${esc(v)}`).join(' · ');
  const falta = !pc && c.estado === 'completed' ? '<p class="hint">La PC todavía no publicó lo que anotó de esto: llega con la próxima búsqueda o lectura de favoritos. De las corridas viejas solo está lo que dice GitHub.</p>' : '';
  return `<div class="ev-caja">${partes.join('')}${falta}<p class="hint">${datos}</p>
    <div class="row-btns"><button type="button" class="ghost small" data-copiar="${esc(e.id)}">Copiar el detalle</button><a class="ghost small" href="${esc(safeUrl(c.url))}" target="_blank" rel="noopener">Ver en GitHub</a></div></div>`;
}

// EVENTOS.abiertos: los que muestran su detalle; EVENTOS.pasos: los de cada corrida que ya se pidieron
const EVENTOS = { corridas: new Map(), registro: [], cambios: [], pagina: 1, mas: true, filtro: 'todo', abiertos: new Set(), pasos: new Map(), leido: 0, html: '' };
const POR_PAGINA = 40;
const losEventos = () => unirEventos([...EVENTOS.corridas.values()], EVENTOS.registro, EVENTOS.cambios, !EVENTOS.mas);

function filaHTML(e) {
  const { txt, cls, nota } = resultadoDe(e), n = e.pc?.avisos?.length || 0, abierto = EVENTOS.abiertos.has(e.id);
  const ver = e.c ? `<button type="button" class="link" data-ver="${esc(e.id)}" aria-expanded="${abierto}">${abierto ? 'Cerrar' : 'Detalle'}</button>`
    : `<a href="${esc(safeUrl(e.x.url))}" target="_blank" rel="noopener">GitHub</a>`;
  const sub = nota || (n && cls === 'ok' ? `con ${n} ${n === 1 ? 'aviso' : 'avisos'} en el registro` : '');
  return `<tr><td>${esc(whenText(e.cuando))}</td><td>${queHTML(e)}</td><td>${e.c ? tardoHTML(e) : ''}</td>
      <td><span class="corrida ${cls}">${esc(txt)}</span>${sub ? ` <small>${esc(sub)}</small>` : ''}</td><td>${ver}</td></tr>${abierto ? `<tr class="ev-det"><td colspan="5">${detalleHTML(e, EVENTOS.pasos.get(e.c.id) ?? null)}</td></tr>` : ''}`;
}

function tablaHTML(lista, { filtro = 'todo', mas = false } = {}) {
  const filas = lista.filter(e => pasaFiltro(e, filtro)).map(filaHTML).join('');
  const vacio = !lista.length ? 'Todavía no hay ninguno.' : mas ? `Ninguno entre los últimos: probá con ${boton('Ver más viejos')}.` : 'Ninguno.';
  return `${filas ? `<table class="ref estado-t"><thead><tr><th>Empezó</th><th>Qué</th><th>Tardó</th><th>Resultado</th><th><span class="sr">Detalle</span></th></tr></thead><tbody>${filas}</tbody></table>` : `<p class="hint">${vacio}</p>`}
    ${mas ? '<button type="button" class="ghost small" id="evMas">Ver más viejos</button>' : ''}`;
}

// Cómo viene cada portal: si la última búsqueda lo leyó bien y, si no, desde cuándo
function portalesHTML(registro) {
  const busquedas = registro.filter(r => r.tipo === 'buscar' && r.portales);
  return Object.keys(S.meta?.sources || {}).map(s => {
    const suyas = busquedas.filter(r => r.portales[s] && r.portales[s].fase !== 'detenido');
    if (!suyas.length) return '';
    const bien = suyas.findIndex(r => !NO_ENTERO.has(r.portales[s].fase)), malas = bien < 0 ? suyas.length : bien;
    const cuando = r => esc(whenText(r.fin || r.inicio));
    const dice = !malas ? `Leído bien ${cuando(suyas[0])}`
      : `<span class="stale">Incompleto en ${malas === 1 ? 'la última búsqueda' : `las últimas ${malas} búsquedas`}.</span> ${esc(suyas[0].portales[s].mensaje)}. ${bien < 0 ? '' : `La última vez que se leyó bien fue ${cuando(suyas[bien])}.`}`;
    return `<div><dt>${esc(nombreDelPortal(s))}</dt><dd>${dice}</dd></div>`;
  }).join('');
}

// (solo si algo cambió, y sin sacarle el foco al botón que se tocó)
function dibujarEventos() {
  const html = tablaHTML(losEventos(), EVENTOS), foco = document.activeElement?.dataset?.ver;
  if (html !== EVENTOS.html) {
    actualizar($('#evTabla'), EVENTOS.html = html);
    if (foco) $(`[data-ver="${foco}"]`)?.focus({ preventScroll: true });
  }
  const portales = portalesHTML(EVENTOS.registro);
  $('#estPortales').hidden = !portales;
  $('#estPortales dl').innerHTML = portales;
}

async function leerEventos() {
  EVENTOS.leido = Date.now();
  try {
    const [corridas, registro, cambios] = await Promise.all([J().corridas(1), J().registro().catch(() => null), J().cambios().catch(() => null)]);
    for (const c of corridas) EVENTOS.corridas.set(c.id, c);
    if (EVENTOS.pagina === 1) EVENTOS.mas = corridas.length >= POR_PAGINA;
    if (registro) EVENTOS.registro = registro.eventos;
    if (cambios) EVENTOS.cambios = cambios;
    dibujarEventos();
  } catch (e) {
    if (!EVENTOS.corridas.size) $('#evTabla').innerHTML = `<p class="hint">No se pudo leer de GitHub: ${esc(e.message)}</p>`;
  }
}

async function verMasEventos(btn) {
  btn.disabled = true;
  const r = await attempt(async () => ({ corridas: await J().corridas(EVENTOS.pagina + 1) }));
  if (!r.ok) { toast(`No se pudo leer de GitHub: ${r.error}`, 5000); btn.disabled = false; return; }
  EVENTOS.pagina++;
  EVENTOS.mas = r.corridas.length >= POR_PAGINA;
  for (const c of r.corridas) if (!EVENTOS.corridas.has(c.id)) EVENTOS.corridas.set(c.id, c);
  dibujarEventos();
}

// Muestra o esconde el detalle; los pasos se piden la primera vez (y otra vez si todavía estaba corriendo)
async function verDetalle(id) {
  if (EVENTOS.abiertos.has(id)) { EVENTOS.abiertos.delete(id); dibujarEventos(); return; }
  EVENTOS.abiertos.add(id);
  dibujarEventos();
  const c = EVENTOS.corridas.get(Number(id.slice(1)));
  if (typeof EVENTOS.pasos.get(c.id) === 'object' && c.estado === 'completed') return;
  EVENTOS.pasos.set(c.id, await J().pasos(c.id).catch(e => `No se pudieron leer: ${e.message}`));
  dibujarEventos();
}

// Para mandárselo a quien ayuda: lo mismo que se ve, en texto
function copiarDetalle(id, btn) {
  const { c, pc } = losEventos().find(e => e.id === id);
  return copiarTexto(JSON.stringify({ corrida: c, pc, pasos: EVENTOS.pasos.get(c.id) ?? null }, null, 1), btn, 'Listo: el detalle quedó copiado. Pegalo en un mensaje.');
}

function cablearEventos(caja) {
  caja.addEventListener('click', e => {
    const b = e.target.closest('button');
    if (b?.dataset.ver) verDetalle(b.dataset.ver);
    else if (b?.dataset.copiar) copiarDetalle(b.dataset.copiar, b);
    else if (b?.id === 'evMas') verMasEventos(b);
  });
  caja.addEventListener('change', e => { if (e.target.name === 'evTipo') { EVENTOS.filtro = e.target.value; dibujarEventos(); } });
}

const eventosHTML = () => `<section id="eventos"><h2>Eventos</h2>
      <div class="radios" role="radiogroup" aria-label="Qué eventos mostrar">${FILTROS.map(([v, t]) => `<label><input type="radio" name="evTipo" value="${v}"${v === EVENTOS.filtro ? ' checked' : ''}><span class="chip">${t}</span></label>`).join('')}</div>
      <div class="cmp-wrap" id="evTabla"><p class="hint">Cargando…</p></div>
      <p class="hint">La primera vez que se abre Jacarandá en el día empieza una búsqueda; los favoritos de Zonaprop se leen con cada una y al abrir la página. Si la PC de casa está apagada, lo pedido queda «Esperando a la PC» hasta 24 horas.</p></section>`;
