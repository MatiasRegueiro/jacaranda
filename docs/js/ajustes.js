'use strict';
// La página de Ajustes (/ajustes/): qué busca y cuándo, los favoritos de Zonaprop, tu cuenta (js/cuenta.js), la
// apariencia y el diagnóstico. No arma la lista ni el mapa: la lista se lee después, para las cuentas que la necesitan.

// lista: ya se leyó la lista de departamentos; registro: lo que anotó la PC de cada corrida (para el diagnóstico)
const AJ = { lista: false, registro: null };

const SECCIONES = [['busqueda', 'Búsqueda'], ['zonaprop', 'Favoritos de Zonaprop'], ['vistos', 'Ya los viste'], ['cuenta', 'Tu cuenta'], ['apariencia', 'Apariencia'], ['pc', 'La PC que busca'], ['diag', 'Si algo no anda']];

const solaHTML = p => (p.supported ? `<label class="toggle big"><input type="checkbox" id="schOn"${p.enabled ? ' checked' : ''}> Buscar sola la primera vez que se abre Jacarandá en el día</label>
    <p class="hint">Las demás veces busca cuando tocás ${boton('Buscar novedades')}. Lo hace la PC de casa: si está apagada, la búsqueda espera hasta 24 horas y empieza apenas se prende. Mientras tanto podés cerrar la página.</p>` : '<p class="hint">No se pudo leer si busca sola.</p>');

function busquedaHTML() {
  const ultima = S.meta.completa?.ultima;
  return `<h2>Búsqueda</h2>
    <form class="cap-range" id="rango" novalidate>
      <label>Precio desde (USD)${enteroHTML('id="capMin"', S.meta.precio_min || null, 'Sin mínimo')}</label>
      <label>Hasta (USD)${enteroHTML('id="capVal"', S.meta.precio_max || 115000)}</label>
      <button class="primary" type="submit">Guardar</button>
    </form>
    <p class="hint">Los precios que se buscan en los portales, para todos los perfiles, en los 48 barrios de la Ciudad${S.meta.partidos?.length ? ` y en ${esc(listY(S.meta.partidos))}` : ''}. Un rango más amplio trae más departamentos y tarda más. Para ver menos en la lista no hace falta cambiarlo: alcanza con el precio de ${boton('Filtros')}.</p>
    <div id="schBox">${solaHTML(S.sched)}</div>
    <div class="row-btns"><button class="ghost" id="fullSearch">Hacer una búsqueda completa ahora</button></div>
    <p class="hint">La primera búsqueda de cada día es completa: lee los listados enteros, así ve los cambios de precio y saca los avisos que ya no están; al final, renueva las fichas más viejas. Las demás leen solo lo nuevo y tardan mucho menos. ${ultima ? `La última completa fue ${daysText(ultima)}.` : 'La próxima va a ser completa.'}</p>
    <details class="more-b">
      <summary>Volver a bajar los datos</summary>
      <dl class="aj-borrar">
        <div><dt><button class="ghost small" data-borrar="fichas">Volver a bajar las fichas</button></dt><dd>Si ves fotos o datos viejos. La lista sigue igual mientras las renueva.</dd></div>
        <div><dt><button class="ghost small" data-borrar="precio">Borrar los que quedan fuera del rango</button></dt><dd>Los que cuestan menos que el mínimo o más que el máximo de arriba.</dd></div>
        <div><dt><button class="danger small" data-borrar="todo">Borrar todo y bajarlo de nuevo</button></dt><dd>Tarda media hora o más, y esa vez nada se marca como nuevo.</dd></div>
      </dl>
      <p class="hint">Los tres empiezan una búsqueda. Siempre se mantienen los favoritos, los que tienen nota y los perfiles.</p>
    </details>`;
}

function vistosHTML() {
  const n = AJ.lista ? S.items.filter(isSeen).length : null;
  return `<h2>Ya los viste</h2>
    <p class="hint">Los departamentos que abrís quedan marcados como ${boton('Ya lo viste')}. Se recuerda en este navegador${n == null ? '.' : n ? `: ${n === 1 ? 'hay 1' : `hay ${fmt(n)}`}.` : '; todavía no abriste ninguno.'}</p>
    <div class="row-btns"><button class="ghost" id="clearSeen"${S.seen.size ? '' : ' disabled'}>Marcar todos como no vistos</button></div>`;
}

const aparienciaHTML = () => `<h2>Apariencia</h2>
    <h3>Colores</h3>
    <div class="radios" role="radiogroup" aria-label="Modo claro u oscuro">${THEMES.map(([v, l]) => `<label><input type="radio" name="tema" value="${v}"${themePref() === v ? ' checked' : ''}><span class="chip">${l}</span></label>`).join('')}</div>
    <p class="hint">También se cambia desde el ${boton('Menú')}.</p>
    <h3>Horas</h3>
    <div class="radios" role="radiogroup" aria-label="Formato de las horas">${[['24', 'De 24 horas'], ['12', 'Con a. m. y p. m.']].map(([v, l]) => `<label><input type="radio" name="horas" value="${v}"${(store('horas') || '24') === v ? ' checked' : ''}><span class="chip">${l} (${horaCorta(new Date(2000, 0, 1, 15, 30), v === '12')})</span></label>`).join('')}</div>
    <p class="hint">Las dos cosas se recuerdan en este navegador.</p>`;

// Para una PC nueva o recién formateada: el instalador (herramientas/armar.mjs lo arma con lo de instalar/) y los pasos
const pcHTML = () => `<h2>La PC que busca</h2>
    <p class="hint">Las búsquedas las hace la PC de casa. Si la formateás o la cambiás, se vuelve a instalar con esto; no hace falta guardar nada de su disco.</p>
    <div class="row-btns"><a class="ghost" href="/descargas/instalar-jacaranda.zip" download>Descargar el instalador</a></div>
    <p class="hint" id="pcCopia"></p>
    <details class="more-b">
      <summary>Cómo instalarlo en una PC nueva</summary>
      <ol class="steps">
        <li>Descargá el instalador en esa PC (Windows, con Chrome o Edge) y extraelo: clic derecho sobre el archivo, <b>Extraer todo</b>.</li>
        <li>En la carpeta que se crea, abrí <b>Instalar en esta PC</b> con doble clic. Si Windows dice que protegió tu PC, tocá <b>Más información</b> y <b>Ejecutar de todas formas</b>.</li>
        <li>Se abre una página de GitHub (hay que entrar con la cuenta dueña de los datos). En la línea que empieza con <b>./config.cmd</b>, copiá lo que sigue a <b>--token</b> y pegalo en la ventana negra.</li>
        <li>Opcional: <b>Agregar un segundo runner</b>, para que lo que pedís desde la página no espere a que termine una búsqueda. Pide otro código igual.</li>
        <li>En el buscador, tocá ${boton('Buscar novedades')}: la primera búsqueda trae la última copia de los datos y sigue desde ahí.</li>
        <li>Conectá de nuevo <a href="#zonaprop">cada cuenta de Zonaprop</a>: la contraseña estaba guardada solo en la otra PC.</li>
      </ol>
      <p class="hint">Favoritos, notas, filtros y personas no se pierden: están en GitHub.</p>
    </details>`;

// De cuándo es la copia de los datos que traería una PC nueva
async function verCopia() {
  const { ultima, pedida } = await J().copia();
  $('#pcCopia').innerHTML = `${ultima ? `La última copia de los datos es de ${daysText(isoDate(new Date(ultima.creada)))} (${fmt(ultima.bytes / 1e6)} MB). Se hace sola una vez por semana, al terminar una búsqueda.` : 'Todavía no hay ninguna copia de los datos: se hace al terminar la próxima búsqueda.'}
    ${pedida ? '<b>Se va a hacer otra al terminar la próxima búsqueda.</b>' : ultima && daysSince(isoDate(new Date(ultima.creada))) > 0 ? 'Si vas a formatear la PC, <button type="button" class="link" id="pedirCopia">pedí una copia al día</button> antes.' : ''}`;
}

async function pedirCopia(btn) {
  btn.disabled = true;
  const r = await attempt(async () => { await J().pedirCopia(); return {}; });
  toast(r.ok ? 'Listo: la copia se hace al terminar la próxima búsqueda. Buscá novedades y esperá a que termine antes de formatear.' : `No se pudo pedir: ${r.error}`, 8000);
  if (r.ok) await verCopia(); else btn.disabled = false;
}

const diagHTML = () => `<h2>Si algo no anda</h2>
    <p class="hint">Copiá el diagnóstico y mandáselo a quien te ayuda con Jacarandá: dice qué versión de la página y de los datos estás viendo, los últimos errores, cómo salieron las últimas búsquedas y cómo está la PC. No lleva contraseñas ni el token. Cada búsqueda, con su resultado, está en <a href="/estado/#eventos">Estado de la búsqueda</a>.</p>
    <div class="row-btns"><button class="ghost" id="diagCopy">Copiar el diagnóstico</button></div>
    ${erroresHTML(leerErrores())}`;

// Los últimos errores de la página en este navegador, a la vista
const erroresHTML = errores => (errores.length ? `<details class="more-b"><summary>${errores.length === 1 ? 'El último error' : `Los últimos ${errores.length} errores`} de la página en este navegador</summary>
      <ul class="legend-list">${errores.toReversed().map(e => `<li>${esc(whenText(`${e.at}Z`))}, en ${esc(e.en)}: ${esc(e.msg)}${e.where ? ` <span class="src">(${esc(e.where)})</span>` : ''}</li>`).join('')}</ul></details>` : '<p class="hint">La página no tuvo errores en este navegador.</p>');

function ajustesHTML() {
  const html = { busqueda: busquedaHTML(), zonaprop: zpHTML(), vistos: vistosHTML(), cuenta: '', apariencia: aparienciaHTML(), pc: pcHTML(), diag: diagHTML() };
  return `<div class="ajustes">
      <nav class="aj-nav" aria-label="Secciones">${SECCIONES.map(([id, t]) => `<a href="#${id}">${t}</a>`).join('')}</nav>
      <div class="settings">${SECCIONES.map(([id]) => `<section id="${id}">${html[id]}</section>`).join('')}</div>
    </div>`;
}

// El resumen de "Si algo no anda": versiones, datos, marcas, búsqueda, Zonaprop y los últimos errores
function diagText() {
  const marcas = Object.values(S.marks), z = zpAccount(), r = S.zpRun;
  const codigo = Object.fromEntries([...document.scripts].map(s => s.src.split('/').pop().split('?v=')));
  return JSON.stringify({
    pagina: { direccion: location.host, codigo, navegador: navigator.userAgent, pantalla: `${innerWidth}x${innerHeight}`, tema: document.documentElement.dataset.theme,
      apertura: guardado('apertura'), nucleos: navigator.hardwareConcurrency || null, memoria: navigator.deviceMemory || null },
    datos: { version: S.meta.version || null, publicado: S.meta.publicado || null, ultimaBusqueda: S.meta.last_ok?.finished || null, departamentos: AJ.lista ? S.items.length : null, buscando: S.running },
    perfil: { nombre: S.profile, favoritos: marcas.filter(m => m.fav).length, encantan: marcas.filter(m => m.encanta).length, notas: marcas.filter(m => m.note).length, descartados: marcas.filter(m => m.discard).length },
    zonaprop: z ? { estado: z.estado, leidos: z.leidos || null, favoritos: z.favoritos?.length || 0, guardada: !!z.guardada, auto: z.auto || null, intento: z.intento || null, aplicados: S.zp?.aplicados?.length ?? null, error: z.error || null, claveDeLaPC: !!S.meta.zonaprop?.clave } : null,
    corrida: r ? { estado: r.estado, resultado: r.resultado, nombre: r.nombre, url: r.url || null } : null,
    errores: leerErrores(),
    pc: AJ.registro && { diagnostico: AJ.registro.diagnostico, corridas: AJ.registro.eventos.slice(0, 15).map(({ registro, ...e }) => (e.resultado === 'error' ? { ...e, registro } : e)) },
  }, null, 1);
}

// El rango de precios de la búsqueda (el mínimo es opcional)
async function guardarRango() {
  const max = enteroDe($('#capVal')), min = enteroDe($('#capMin'));
  if (!(max >= 20000 && max <= 5000000)) { toast('El máximo tiene que estar entre USD 20.000 y USD 5.000.000.', 5000); $('#capVal').focus(); return; }
  if (min >= max) { toast('El mínimo tiene que ser menor que el máximo.', 5000); $('#capMin').focus(); return; }
  const r = await attempt(() => J().guardarRango(min || null, max));
  if (!r.ok) { toast(`No se pudo guardar: ${r.error}`, 6000); return; }
  Object.assign(S.meta, { precio_max: max, precio_min: min || null });
  toast(`Listo: busca departamentos ${capRange(min, max)}, desde la próxima búsqueda.`, 6000);
}

async function guardarSola() {
  const activa = $('#schOn').checked;
  const r = await attempt(async () => ({ sched: await J().guardarPrograma(activa) }));
  if (r.ok) S.sched = r.sched; else $('#schOn').checked = !activa;
  toast(!r.ok ? `No se pudo guardar: ${r.error}` : activa ? 'Listo: busca la primera vez que se abre Jacarandá en el día.' : 'Listo: solo busca cuando tocás “Buscar novedades”.', 4500);
}

// Cuántos departamentos de la lista cuestan menos del mínimo o más del máximo (sin favoritos ni notas)
const fueraDelRango = (min, max) => S.items.filter(x => x.p && (x.p < min || x.p > max) && !markFor(x).fav && !markFor(x).note).length;

const CUIDA = 'Los favoritos, las notas y los perfiles se mantienen.';
function preguntarBorrado(modo) {
  const min = S.meta.precio_min || 0, max = S.meta.precio_max || 115000;
  if (modo === 'fichas') {
    return preguntar(`¿Volver a bajar todas las fichas? Empieza una búsqueda que las renueva (tarda más que de costumbre). Mientras tanto, la lista sigue como está. ${CUIDA}`, { si: 'Volver a bajarlas' });
  }
  if (modo === 'precio') {
    return preguntar(`¿Borrar los departamentos que cuestan ${min ? `menos de USD ${fmt(min)} o ` : ''}más de USD ${fmt(max)}?${AJ.lista ? ` En la lista hay ${fmt(fueraDelRango(min, max))}.` : ''} Empieza una búsqueda que los borra antes de buscar. ${CUIDA}`, { si: 'Borrarlos', peligro: true });
  }
  return preguntar(`Esto borra ${AJ.lista ? `los ${fmt(S.items.length)}` : 'todos los'} departamentos y empieza una búsqueda que baja todo de nuevo (media hora o más). Hasta que termine, la lista sigue como está, y esa vez nada se marca como nuevo. ${CUIDA}`,
    { si: 'Borrar todo', peligro: true, escribir: 'BORRAR' });
}

// Lanza una búsqueda y pasa a Estado, donde se ve cómo va
async function buscarAhora(btn, { completa = true, borrar = 'nada' } = {}) {
  btn.disabled = true;
  const r = await attempt(async () => ({ lanzada: await J().buscarNovedades({ completa, borrar }) }));
  if (r.ok && r.lanzada.ok) { location.href = '/estado/'; return; }
  toast(r.ok ? 'Ya hay una búsqueda en curso: probá cuando termine.' : `No se pudo iniciar la búsqueda: ${r.error}`, 6000);
  btn.disabled = false;
}

function wireAjustes(caja) {
  caja.addEventListener('click', async e => {
    const b = e.target.closest('button');
    if (!b) return;
    if (b.dataset.zp) zpAction(b.dataset.zp, b);
    else if (b.dataset.borrar) { if (await preguntarBorrado(b.dataset.borrar)) buscarAhora(b, { completa: b.dataset.borrar !== 'precio', borrar: b.dataset.borrar }); }
    else if (b.id === 'fullSearch') buscarAhora(b);
    else if (b.id === 'pedirCopia') pedirCopia(b);
    else if (b.id === 'diagCopy') copiarTexto(diagText(), b, 'Listo: el diagnóstico quedó copiado. Pegalo en un mensaje.');
    else if (b.id === 'clearSeen' && await preguntar('¿Marcar todos los departamentos que abriste como no vistos?', { si: 'Marcarlos' })) {
      S.seen.clear();
      store(`vistos:${S.profile}`, '[]');
      $('#vistos').innerHTML = vistosHTML();
      toast('Listo: ningún departamento figura como visto.');
    }
  });
  caja.addEventListener('submit', e => {
    if (e.target.id === 'zpForm') { e.preventDefault(); zpConnect(e.target); }
    if (e.target.id === 'rango') { e.preventDefault(); guardarRango(); }
  });
  caja.addEventListener('change', e => {
    if (e.target.id === 'schOn') guardarSola();
    else if (e.target.name === 'tema') setTheme(e.target.value);
    else if (e.target.name === 'horas') store('horas', e.target.value);
  });
  marcarSecciones();
}

// En el índice, la sección que se está leyendo. La línea de lectura baja con la página: arriba de todo es el borde de
// arriba y al final, el de abajo; así también les toca a las últimas, que son cortas y nunca llegan arriba. La que se
// elige en el índice queda marcada hasta que se vuelve a mover la página.
function marcarSecciones() {
  const nav = $('.aj-nav'), secciones = $$('.settings > section');
  // la que se tocó, o la del link, y cuándo se movió la página por eso o porque creció (ese movimiento no cuenta)
  let elegida = SECCIONES.some(([k]) => location.hash === `#${k}`) ? location.hash.slice(1) : '', salto = performance.now();
  const marcar = () => {
    const alto = document.documentElement.scrollHeight - innerHeight;
    const linea = innerHeight * (alto > 0 ? Math.min(1, scrollY / alto) : 0);
    const id = elegida || (secciones.findLast(s => s.getBoundingClientRect().top <= linea) || secciones[0]).id;
    for (const a of $$('a', nav)) a.setAttribute('aria-current', String(a.hash === `#${id}`));
  };
  addEventListener('scroll', () => { if (performance.now() - salto > 500) elegida = ''; marcar(); }, { passive: true });
  nav.addEventListener('click', e => {
    const a = e.target.closest('a');
    if (!a) return;
    elegida = a.hash.slice(1);
    salto = performance.now();
    marcar();
  });
  new ResizeObserver(() => { salto = performance.now(); marcar(); }).observe($('.settings'));  // (crece mientras llegan los datos)
}

function irALaSeccion() {
  const id = location.hash.slice(1);
  if (SECCIONES.some(([k]) => k === id)) document.getElementById(id).scrollIntoView({ block: 'start' });
}

// Lo que necesita la lista entera: cuántos viste y qué favoritos de Zonaprop no están (tarda un poco: va después)
async function leerLista() {
  const { items } = await J().lista();
  for (const x of items) x.u ||= [x.id];  // (la lista llega compacta, ver expandItems)
  S.items = items.filter(x => !x.gn);
  S.byUid = new Map(items.flatMap(x => x.u.map(u => [u, x])));
  AJ.lista = true;
  $('#vistos').innerHTML = vistosHTML();
  renderZp();
}

async function boot() {
  const yo = window.Jacaranda.sesion, caja = $('#herramienta');
  try {
    const [meta, perfil, programa] = await Promise.all([J().meta(), J().cargarPerfil(yo.perfil, yo.nombre), J().programa().catch(() => ({ supported: false }))]);
    Object.assign(S, { meta, profile: perfil.nombre, marks: perfil.marcas, zp: perfil.zonaprop, sched: programa });
  } catch (e) {
    caja.innerHTML = `<div class="empty"><h2>No se pudieron leer los ajustes</h2><p>${esc(e.message)}</p></div>`;
    return;
  }
  try { S.seen = new Set(JSON.parse(store(`vistos:${S.profile}`) || '[]')); } catch (e) { S.seen = new Set(); }
  caja.removeAttribute('aria-live');
  caja.innerHTML = ajustesHTML();
  window.Jacaranda.cuenta.mostrar($('#cuenta'));
  wireAjustes(caja);
  irALaSeccion();
  ZP.alTerminar = async () => { S.meta = await J().meta(); renderZp(); };
  zpPoll();
  // (lo de la PC, después de ver si hay algo más nuevo que lo guardado en esta compu; sin eso, el diagnóstico va sin ello)
  J().estado().then(st => { S.running = st.running; S.progress = st.progress; }).catch(() => {})
    .then(() => J().registro()).then(r => { AJ.registro = r; }).catch(() => {});
  verCopia().catch(() => {});  // (sin eso, solo no dice de cuándo es)
  leerLista().catch(() => {});  // (sin la lista, esas dos cuentas no se muestran)
}

window.Jacaranda.listo.then(boot);
