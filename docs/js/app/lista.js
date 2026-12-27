'use strict';

// La lista de departamentos, los atajos sobre ella, los vistos y la comparación.

// ----------------------------------------------------------------------------
// Lista. Solo está dibujado un tramo, del puesto S.desde al S.shown: crece para abajo y, si no empieza en el primero (se
// llegó desde el mapa, por ejemplo), también para arriba
// ----------------------------------------------------------------------------
const PAGE = 40;
const PRIMERAS = 18;  // las que se dibujan de entrada: llenan cualquier pantalla. El resto, apenas se vieron esas
const BLOQUE = 60;  // un tramo empieza en 0, 60, 120…: entra justo con 1 a 6 tarjetas por renglón, y al sumar arriba ninguna cambia de columna
const enRenglon = i => i - i % BLOQUE;

function renderList(desde = 0) {
  const list = $('#list');
  list.removeAttribute('aria-busy');
  S.desde = S.shown = desde;
  list.innerHTML = '';
  list.parentElement.scrollTop = 0;
  $('#alPrincipio').hidden = true;
  if (!S.items.length) {
    list.innerHTML = S.running ? `<div class="empty"><h2>Buscando departamentos…</h2><p>En unos minutos empiezan a aparecer acá.</p></div>`
      : `<div class="empty"><h2>Todavía no hay avisos</h2>
      <p>La primera búsqueda tarda un rato porque revisa todos los portales. Los avisos van apareciendo a medida que avanza.</p>
      <button class="primary" id="emptyStart">Buscar departamentos</button></div>`;
    $('#more').textContent = '';
    return;
  }
  if (!S.filtered.length) {
    list.innerHTML = S.favView ? `<div class="empty"><h2>Todavía no tenés favoritos</h2>
      <p>Tocá el ♡ de un departamento y lo encontrás acá.${zpAccount() ? '' : ' Si guardás favoritos en Zonaprop, conectá tu cuenta en <a href="/ajustes/#zonaprop">Ajustes</a> y aparecen solos.'}</p></div>` : `<div class="empty"><h2>Ningún departamento cumple todos los filtros</h2>
      <p>Probá pasar alguna opción de obligatoria a deseable, o quitá algún filtro de arriba con la ×.</p>
      ${S.state.unknown ? '' : '<p class="hint">Los avisos que no informan un dato que marcaste como obligatorio no se muestran. Podés incluirlos en <b>Mis marcas y otras opciones</b>.</p>'}</div>`;
    $('#more').textContent = '';
    return;
  }
  sumarAbajo(PRIMERAS);
  requestAnimationFrame(() => setTimeout(alDesplazar));
}

const tarjetas = (a, b) => S.filtered.slice(a, b).map(x => card(x)).join('');

function sumarAbajo(cuantas = PAGE) {
  const hasta = Math.min(S.filtered.length, S.shown + cuantas);
  $('#list').insertAdjacentHTML('beforeend', tarjetas(S.shown, hasta));
  S.shown = hasta;
  cuantosSeVen();
}

// Las del bloque anterior, sin que se mueva lo que se está mirando
function sumarArriba() {
  const list = $('#list'), primera = list.firstElementChild, antes = primera.getBoundingClientRect().top, desde = Math.max(0, S.desde - BLOQUE);
  sinAnclar();
  list.insertAdjacentHTML('afterbegin', tarjetas(desde, S.desde));
  S.desde = desde;
  (listaPropia() ?? window).scrollBy({ top: primera.getBoundingClientRect().top - antes, behavior: 'instant' });
  cuantosSeVen();
}

// Al bajar o subir, se dibujan las que siguen un poco antes de llegar
function alDesplazar() {
  if (!S.filtered.length || !$('#list').offsetHeight) return;
  const { top, bottom } = $('#list').getBoundingClientRect();
  if (S.shown < S.filtered.length && bottom < innerHeight + 900) sumarAbajo();
  if (S.desde && top > -900) sumarArriba();
}

function cuantosSeVen() {
  const n = S.filtered.length;
  $('#more').textContent = S.shown >= n ? '' : S.desde ? `Del ${fmt(S.desde + 1)} al ${fmt(S.shown)} de ${fmt(n)}…` : `Mostrando ${fmt(S.shown)} de ${fmt(n)}…`;
  $('#alPrincipio').hidden = !S.desde;
}

// La tarjeta de un departamento, esté donde esté en la lista (null si no está en ella o la lista no se ve). Si queda lejos
// de lo dibujado, la lista se vuelve a dibujar desde ahí
function traerTarjeta(id) {
  const i = S.filtered.findIndex(x => x.id === id);
  if (i < 0 || !$('.results').offsetHeight) return null;
  if (i < S.desde || i >= S.shown + BLOQUE) renderList(enRenglon(i));
  while (S.shown <= i) sumarAbajo();
  return $(`.card[data-id="${CSS.escape(id)}"]`);
}

// Hasta dónde tapan el encabezado y la barra de la lista (en el celular, esa se va con la página)
const techoDeLaLista = () => Math.max(...['.top', '.results-bar'].map(s => $(s).getBoundingClientRect().bottom));

// Baja (o sube) la lista hasta esa tarjeta y la destaca un momento
function irALaTarjeta(id) {
  const estaba = $(`.card[data-id="${CSS.escape(id)}"]`), tarjeta = traerTarjeta(id);
  if (!tarjeta) return;
  const { top, bottom } = tarjeta.getBoundingClientRect(), cerca = tarjeta === estaba && top > -2 * innerHeight && bottom < 3 * innerHeight;
  if (!cerca || top < techoDeLaLista() || bottom > innerHeight) tarjeta.scrollIntoView({ block: 'center', behavior: cerca ? desplazar() : 'instant' });
  tarjeta.classList.remove('llego');
  void tarjeta.offsetWidth;  // (si ya se estaba destacando, empieza de nuevo)
  tarjeta.classList.add('llego');
}

// Por un momento, que el navegador no desplace la lista por su cuenta cuando cambia lo de arriba (en la compu se desplaza
// la lista; en el celular, la página)
function sinAnclar() {
  const anclar = v => { for (const el of [$('.results'), document.documentElement]) el.style.overflowAnchor = v; };
  anclar('none');
  clearTimeout(sinAnclar.t);
  sinAnclar.t = setTimeout(anclar, 300, '');
}

// La misma lista con otros departamentos (llegó una búsqueda, se descartó uno): las tarjetas que siguen no se rehacen y
// no se pierde el lugar
function acomodarLista() {
  const list = $('#list'), hay = new Map($$('.card[data-id]', list).map(el => [el.dataset.id, el]));
  if (!hay.size || !S.filtered.length) { renderList(); return; }
  const cuantas = S.shown - S.desde;
  if (S.desde) S.desde = enRenglon(Math.max(0, S.filtered.findIndex(x => hay.has(x.id))));  // (el tramo puede haber cambiado de puesto)
  S.shown = Math.min(S.filtered.length, S.desde + Math.max(cuantas, PAGE));
  let sigue = list.firstElementChild;  // hasta acá ya está en orden
  for (const x of S.filtered.slice(S.desde, S.shown)) {
    const suya = hay.get(x.id);
    if (!suya) { if (sigue) sigue.insertAdjacentHTML('beforebegin', card(x)); else list.insertAdjacentHTML('beforeend', card(x)); continue; }
    if (suya === sigue) sigue = sigue.nextElementSibling; else list.insertBefore(suya, sigue);
    redibujarTarjeta(suya, x);
  }
  while (sigue) { const sobra = sigue; sigue = sigue.nextElementSibling; sobra.remove(); }
  cuantosSeVen();
}

// Cambia la lista y muestra a dónde fue cada tarjeta: la que se va se apaga, las que siguen se corren hasta su lugar
// nuevo y la que llega aparece
function moverLista(cambiar) {
  const list = $('#list');
  sinAnclar();
  // las que se ven y las de un poco más arriba y más abajo
  const cerca = () => $$('.card[data-id]', list).map(el => ({ el, r: el.getBoundingClientRect() })).filter(({ r }) => r.bottom > -innerHeight && r.top < 2 * innerHeight);
  const antes = new Map(cerca().map(({ el, r }) => [el.dataset.id, { el, r, lugar: { left: `${el.offsetLeft}px`, top: `${el.offsetTop}px`, width: `${r.width}px`, height: `${r.height}px` } }]));
  cambiar();
  for (const { el, r } of cerca()) {
    const a = antes.get(el.dataset.id), dx = a && a.r.left - r.left, dy = a && a.r.top - r.top;
    if (!a) animar(el, [{ opacity: 0 }, { opacity: 1 }]);
    else if (dx || dy) animar(el, [{ transform: `translate(${dx}px, ${dy}px)` }, { transform: 'none' }]);
  }
  for (const { el, lugar } of antes.values()) {
    if (el.isConnected) continue;
    el.removeAttribute('data-id');
    el.inert = true;
    el.classList.add('se-va');
    Object.assign(el.style, lugar);
    list.append(el);
    animar(el, [{ opacity: 0.5, transform: 'none' }, { opacity: 0, transform: 'scale(.96)' }], 150).then(() => el.remove());
  }
}

// Descartar desde la lista: la tarjeta se va y la lista queda donde estaba, con «Deshacer» por si fue sin querer
async function descartar(x) {
  const tarjeta = $(`.card[data-id="${CSS.escape(x.id)}"]`), vecina = tarjeta.nextElementSibling || tarjeta.previousElementSibling, conFoco = tarjeta.contains(document.activeElement);
  await setMark(x, 'discard', true);
  if (!S.state.hideDiscarded) return;
  moverLista(() => refresh(true));
  if (conFoco && vecina?.isConnected) $('a.title', vecina)?.focus({ preventScroll: true });
  const deshacer = () => setMark(x, 'discard', false).then(() => moverLista(() => refresh(true))).catch(() => toast('No se pudo guardar la marca'));
  toast('Descartado. Lo encontrás en “Mis marcas y otras opciones → Mostrar: los descartados”.', 8000, { texto: 'Deshacer', hacer: deshacer });
}

// Si el aviso dice una zona que no es el barrio donde está (en un partido, la zona es la localidad: "Olivos, Vicente López")
const otraZona = x => !!(x.zo && x.b && !isPartido(x.b) && !fold(x.zo).startsWith(fold(x.b)) && !fold(x.b).startsWith(fold(x.zo)));

function placeHTML(x) {
  if (!otraZona(x)) return esc(placeName(x));
  const b = x.b || 'Barrio sin dato', z = x.zo;
  return `${esc(b)} <small class="zo" title="El portal lo publicó como ${esc(z)}; según el mapa queda en ${esc(b)}">(el aviso dice ${esc(z)})</small>`;
}
const fold = s => String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();

const placeName = x => {
  const b = x.b || 'Barrio sin dato', z = x.zo;
  if (!z || z.toLowerCase() === b.toLowerCase()) return b;
  if (isPartido(b)) return `${z}, ${b}`;
  return z.toLowerCase().startsWith(b.toLowerCase()) ? z : `${b}, ${z}`;
};
// Nombre de cada portal donde está publicado; si un portal tiene el mismo departamento dos veces (avisos repetidos),
// "Zonaprop 1", "Zonaprop 2"
function srcNames(x) {
  const total = {}, seen = {};
  for (const s of x.s) total[s[0]] = (total[s[0]] || 0) + 1;
  return x.s.map(s => {
    const name = S.meta.sources[s[0]] || s[0];
    return total[s[0]] > 1 ? `${name} ${(seen[s[0]] = (seen[s[0]] || 0) + 1)}` : name;
  });
}
// Hasta dos etiquetas sobre la foto (lo que más se mira de un vistazo), si el portal lo dice
const PHOTO_TAGS = ['pileta', 'terraza', 'balcon', 'patio', 'cochera'];
function photoTags(x) {
  const tags = [];
  if (x.an === 0 && !enObra(x) && !pozoDudoso(x)) tags.push(['nuevo', 'A estrenar']);
  for (const k of PHOTO_TAGS) if (tags.length < 2 && x.f[k] === 1) tags.push([k, featLabel(k)]);
  return tags;
}
const SHOWCASE = ['apto_credito', 'balcon', 'terraza', 'patio', 'cochera', 'luminoso', 'lavadero', 'lavarropas', 'suite', 'pileta', 'parrilla', 'sum', 'gimnasio', 'aire', 'calefaccion', 'mascotas', 'apto_profesional'];
const featLabel = k => S.meta.features.find(f => f.key === k)?.label || k;

// Los datos con su dibujo, en dos renglones: el tamaño (lo que más pesa) y, más chico, el resto
function specsHTML(x) {
  const s = [], resto = [];  // [ícono, html, qué es, si el texto solo no lo dice]
  // un monoambiente con dormitorio es un monoambiente dividido
  if (x.am != null) s.push(['ambientes', x.am === 1 ? `<b>Monoambiente</b>${x.do > 0 ? ' dividido' : ''}` : `<b>${x.am}</b> amb.`]);
  if (x.do > 0 && x.am !== 1) s.push(['dormitorios', `<b>${x.do}</b> dorm.`]);
  if (x.ba != null) s.push(['banos', `<b>${x.ba}</b> baño${x.ba > 1 ? 's' : ''}${x.to ? ' + toilette' : ''}`]);
  if (x.sc || x.st) s.push([x.sc ? 'cubierta' : 'total', `<b>${fmt(x.sc || x.st)}</b> m² ${x.sc ? 'cub.' : 'tot.'}${x.sc && x.st && x.st > x.sc + 1 ? ` <span class="dim">(${fmt(x.st)} tot.)</span>` : ''}`]);
  if (enObra(x)) s.push(['obra', `<b>${esc(x.eo)}</b>${entregaDe(x) ? ` <span title="Entrega estimada">(${entregaTxt(x)})</span>` : ''}`]);
  else if (x.an != null) (pozoDudoso(x) ? s : resto).push(['antiguedad', x.an === 0 ? `<b>A estrenar</b>${pozoDudoso(x) ? ` <em class="obra-q" title="La descripción dice: «${esc(x.ob)}»">¿en pozo?</em>` : ''}` : `<b>${x.an}</b> año${x.an === 1 ? '' : 's'}`]);
  if (x.co >= 1 || x.f.cochera === 1) s.push(['cochera', `<b>${x.co > 1 ? x.co + ' cocheras' : 'Cochera'}</b>`]);
  if (x.di) resto.push(['disposicion', esc(x.di)]);
  if (x.or) resto.push(['orientacion', esc(ORIENT[x.or] || x.or), 'Orientación']);
  const renglon = (clase, datos) => (datos.length ? `<div class="${clase}">${datos.map(([k, t, que]) => `<span${que ? ` title="${que}"` : ''}>${icono(k)}${que ? `<span class="sr">${que}: </span>` : ''}${t}</span>`).join('')}</div>` : '');
  return renglon('specs', s) + renglon('specs menos', resto);
}

// Cuántas de las deseables tiene y, de las características, cuáles no (dice que no) o no se sabe (no lo dice)
function deseablesHTML(x, ev) {
  if (!ev.max) return '';
  const de = Math.min(ev.max, 14), llenas = Math.round(ev.score * de / ev.max), nombres = ks => listTxt(ks.map(k => featLabel(k).toLowerCase()), 2);
  const no = ev.miss.filter(k => x.f[k] === -1), duda = ev.miss.filter(k => x.f[k] !== -1);
  const falta = [no.length && `sin ${nombres(no)}`, duda.length && `no dice: ${nombres(duda)}`].filter(Boolean).join(' · ');
  const tiene = ev.met.map(k => featLabel(k) + (x.f[k] === 2 ? ' (lo dice la descripción)' : ''));
  return `<div class="match" title="${esc(tiene.length ? `Tiene:\n• ${tiene.join('\n• ')}` : 'Cuántas de las opciones que marcaste como deseables tiene')}"><span class="meter">${Array.from({ length: de }, (_, i) => `<i class="${i < llenas ? 'on' : ''}"></i>`).join('')}</span><span class="lbl">Tiene ${ev.score} de ${ev.max} deseables</span>${falta ? `<span class="falta" title="${esc(listY(ev.miss.map(featLabel)))}">${esc(conMayuscula(falta))}</span>` : ''}</div>`;
}

function card(x, foto = 0) {
  const ev = S.evals.get(x.id) || SIN_PUNTAJE;
  const mk = markFor(x);
  const ph = x.ph || [];
  const seen = isSeen(x);
  const cmp = S.state.compare.includes(x.id);
  const flags = [];
  if (S.simView?.of === x.id) flags.push('<span class="flag ref">El que estabas mirando</span>');
  if (isNewFor(x)) flags.push('<span class="flag new">Nuevo</span>');
  if (x.dr) flags.push(`<span class="flag drop">Bajó ${String(x.dr).replace('.', ',')}%</span>`);
  if (x._q.length) flags.push(`<span class="flag odd" title="${esc(x._q.join('\n'))}">Revisar datos</span>`);
  if (x.gn) flags.push(`<span class="flag gone" title="Dejó de aparecer en los portales${x.gn !== '?' ? ` el ${dmy(x.gn)}` : ''}: se vendió, se reservó o lo sacaron">Ya no está publicado</span>`);
  else if (ev.off && !S.todosFuera) {
    const why = ev.why?.length ? `No cumple ${ev.why.length === 1 ? 'este filtro' : 'estos filtros'}:\n• ${ev.why.join('\n• ')}` : 'Está en tus favoritos pero no cumple los filtros que tenés puestos';
    flags.push(`<button class="flag off" data-why title="${esc(why)}" aria-label="Fuera de tus filtros. ${esc(why)}">Fuera de tus filtros</button>`);
  }
  // sin deseables marcadas, tres cosas de las que tiene (las de la foto no se repiten)
  const onPhoto = new Set(photoTags(x).map(t => t[0]));
  const feats = ev.max ? '' : SHOWCASE.filter(k => !onPhoto.has(k) && (x.f[k] === 1 || (x.f[k] === 2 && S.state.useDesc))).slice(0, 3)
    .map(k => `<span class="${x.f[k] === 2 ? 'desc' : ''}" title="${x.f[k] === 2 ? 'Mencionado en la descripción' : ''}">${esc(featLabel(k))}</span>`).join('');
  const names = srcNames(x);
  const srcs = x.s.map((s, i) => `<a href="${esc(listingUrl(s[1]))}" target="_blank" rel="noopener noreferrer" data-stop title="Abrir el aviso en ${esc(S.meta.sources[s[0]] || s[0])}">${esc(names[i])}${x.s.length > 1 && s[2] && s[3] === 'USD' && s[2] !== x.p ? ` (USD ${fmt(s[2])})` : ''}</a>`).join('');
  return `<article class="card${S.selected === x.id ? ' sel' : ''}${S.simView?.of === x.id ? ' simref' : ''}${mk.encanta ? ' encanta' : ''}${mk.discard ? ' discarded' : ''}${seen ? ' seen' : ''}${x.gn ? ' gone' : ''}" data-id="${esc(x.id)}">
    <div class="ph" data-i="${foto}">
      ${ph.length ? `<img src="${esc(safeImg(ph[foto]))}" alt="" loading="lazy" referrerpolicy="no-referrer">` : '<div class="noimg">Sin fotos</div>'}
      ${ph.length > 1 ? `<button class="nav prev" data-ph="-1" aria-label="Foto anterior">‹</button><button class="nav next" data-ph="1" aria-label="Foto siguiente">›</button><div class="dots">${ph.map((_, i) => `<i class="${i === foto ? 'on' : ''}"></i>`).join('')}</div>` : ''}
      <div class="flags">${flags.join('')}</div>
      ${saleBand(x)}
      <button class="heart${mk.encanta ? ' on encanta' : mk.fav ? ' on' : ''}" data-mark="fav" aria-pressed="${!!mk.fav}" aria-label="${corazonDice(mk)[0]}" data-que="${corazonDice(mk)[1]}">
        <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 20.5s-7.5-4.6-7.5-10.2A4.3 4.3 0 0 1 12 7.6a4.3 4.3 0 0 1 7.5 2.7c0 5.6-7.5 10.2-7.5 10.2z"/></svg>
      </button>
      <div class="ph-pie">${seen ? '<button class="seen-tag" data-unseen title="Marcar como no visto">Ya lo viste <b aria-hidden="true">×</b></button>' : ''}${ph.length ? `<div class="ph-tags">${photoTags(x).map(t => `<span>${esc(t[1])}</span>`).join('')}</div>` : ''}</div>
    </div>
    <div class="info">
      <div class="line1">
        <span class="price">${priceHTML(x)}</span>
        ${x.dr && x.pp ? `<span class="was">USD ${fmt(x.pp)}</span>` : ''}
        ${isDeal(x) ? `<span class="deal" title="${esc(dealText(x))}">${dealLabel(x)}</span>` : ''}
      </div>
      ${x.m2 || x.ex ? `<div class="gastos">${[x.m2 && `USD ${fmt(x.m2)}/m²`, x.ex && `+ $ ${fmt(x.ex)} de expensas`].filter(Boolean).map(t => `<span>${t}</span>`).join('')}</div>` : ''}
      ${priceNote(x)}
      <div class="place"><a class="title" href="${esc(urlDe('depto', { id: x.id }))}" title="${esc(tidy(x.t))}">${placeHTML(x)}${direccion(x) ? ` <span>${esc(direccion(x))}</span>` : ''}</a>${x.ja ? `&nbsp;<span class="jaca" title="${x.ja === 1 ? 'Un jacarandá' : `${x.ja} jacarandás`} en la cuadra">${JACA_ICON}</span>` : ''}${S.state.near && x._d != null ? ` <em class="dist">a ${fmtDist(x._d)}</em>` : ''}${!hasSpot(x) ? ' <small class="nomap" title="El aviso no trae la ubicación (o la que trae está mal) y todavía no se pudo ubicar por la dirección. Se reintenta solo.">sin ubicación en el mapa</small>' : ''}</div>
      ${specsHTML(x)}
      ${envChips(x)}
      ${deseablesHTML(x, ev)}
      ${feats ? `<div class="fl">${feats}</div>` : ''}
      ${mk.contacted || mk.visited ? `<div class="hechos">${[mk.contacted && 'Contactado', mk.visited && 'Visitado'].filter(Boolean).map(t => `<span>${icono('tilde')}${t}</span>`).join('')}</div>` : ''}
      ${mk.note ? `<div class="note">${esc(mk.note)}</div>` : ''}
      <div class="foot">
        <div class="srcs">${srcs}</div>
        <div class="acts">
          ${hasSpot(x) ? `<button class="act" data-vermapa title="Verlo en el mapa">Mapa</button>` : ''}
          <button class="act cmp${cmp ? ' on' : ''}" data-cmp aria-pressed="${cmp}" title="Agregar a la comparación (hasta 4)">${cmp ? '✓ Comparando' : 'Comparar'}</button>
          <button class="act dis${mk.discard ? ' on' : ''}" data-mark="discard" title="No me interesa: lo saca de la lista">${mk.discard ? 'Descartado' : 'Descartar'}</button>
        </div>
      </div>
    </div>
  </article>`;
}

function rerenderCard(id) {
  const x = S.byId.get(id);
  const el = $(`.card[data-id="${CSS.escape(id)}"]`);
  if (x && el) redibujarTarjeta(el, x);
}

// La tarjeta como quedó, en la foto que se estaba mirando
function redibujarTarjeta(el, x) {
  const foto = Number($('.ph', el)?.dataset.i) || 0;
  actualizarEste(el, card(x, x.ph?.[foto] ? foto : 0));
}

// El corazón: un clic lo guarda en favoritos o lo saca; con doble clic, le encanta (queda dorado) o vuelve a ser uno más.
// [cómo se llama, qué hace]
const corazonDice = mk => (mk.encanta ? ['Te encanta. Quitar de favoritos', 'Te encanta. Con doble clic vuelve a ser un favorito más; con uno, lo sacás.']
  : mk.fav ? ['Quitar de favoritos', 'Está en tus favoritos. ¿Te encanta? Doble clic. Con uno, lo sacás.']
    : ['Guardar en favoritos', 'Guardar en favoritos. Si te encanta, doble clic.']);

// Sacarlo espera un momento, por si viene el segundo clic
const DOBLE_CLIC = 400;
let toque = {};
function tocarCorazon(x, boton, alMarcar = () => {}) {
  const ahora = performance.now(), seguido = toque.id === x.id && ahora - toque.cuando < DOBLE_CLIC;
  if (seguido && toque.doble) return;  // (un tercer clic)
  if (seguido) clearTimeout(toque.espera);
  toque = { id: x.id, cuando: ahora, doble: seguido };
  const { fav, encanta } = markFor(x), svg = $('svg', boton);
  const marcar = (k, v) => setMark(x, k, v).then(alMarcar).catch(() => toast('No se pudo guardar la marca'));
  if (seguido) {
    marcar('encanta', !encanta).then(() => (encanta ? latir(svg) : festejar(boton)));
    guardar('sabeEncanta', 3);
  } else if (!fav) {
    marcar('fav', true).then(() => latir(svg));
    const veces = Number(guardado('sabeEncanta')) || 0;  // (con el dedo no hay cartelito que lo cuente: se dice las primeras veces)
    if (esDedo.matches && veces < 3) { guardar('sabeEncanta', veces + 1); toast('Guardado. Si te encanta, tocá el corazón dos veces seguidas.', 4500); }
  } else {
    animar(svg, [{ transform: 'none' }, { transform: 'scale(.75)' }], DOBLE_CLIC);
    toque.espera = setTimeout(() => {
      marcar('fav', false);
      if (encanta) toast('Ya no está en tus favoritos.', 6000, { texto: 'Deshacer', hacer: () => marcar('encanta', true) });
    }, DOBLE_CLIC);
  }
}
const latir = svg => animar(svg, [{ transform: 'none' }, { transform: 'scale(1.35)', offset: 0.4 }, { transform: 'none' }], 250);

// Le encanta: el corazón salta y suelta unas chispas doradas
function festejar(boton) {
  if (MENOS_MOVIMIENTO.matches || !boton.isConnected) return;
  animar($('svg', boton), [{ transform: 'none' }, { transform: 'scale(.7) rotate(-8deg)', offset: 0.18 }, { transform: 'scale(1.55) rotate(6deg)', offset: 0.45 }, { transform: 'scale(.92)', offset: 0.72 }, { transform: 'none' }], 600);
  const r = $('svg', boton).getBoundingClientRect(), caja = Object.assign(document.createElement('div'), { className: 'chispas', innerHTML: '<i></i>'.repeat(10) });
  Object.assign(caja.style, { left: `${r.left + r.width / 2}px`, top: `${r.top + r.height / 2}px` });
  document.body.append(caja);
  Promise.all($$('i', caja).map((chispa, i) => {
    const giro = i * Math.PI / 5 - Math.PI / 2, lejos = i % 2 ? 24 : 34, en = (k, escala) => `translate(${Math.cos(giro) * lejos * k}px, ${Math.sin(giro) * lejos * k}px) scale(${escala})`;
    return animar(chispa, [{ transform: en(0.25, 0), opacity: 1 }, { transform: en(0.85, 1.2), opacity: 1, offset: 0.5 }, { transform: en(1, 0), opacity: 0 }], 700);
  })).then(() => caja.remove());
}

// Los que le encantan van primero, y después los demás, cada grupo en el orden que tenía
const encantanPrimero = xs => xs.sort((a, b) => markFor(b).encanta - markFor(a).encanta);

async function setMark(x, key, value) {
  const main = markFor(x).uid || x.u[0];
  // Al desmarcar se limpia en todos los avisos del grupo (el mismo departamento en otros portales).
  const targets = key === 'note' || value ? [main] : x.u.filter(u => S.marks[u]?.[key]);
  for (const uid of targets) {
    S.marks[uid] = J().marcar(S.profile, uid, { [key]: value });
  }
  avisar({ marcas: Object.fromEntries(targets.map(uid => [uid, S.marks[uid]])) });
  rerenderCard(x.id);
  redrawPoints();
  S.favN = null;
  renderQuick();
  if (S.favView) renderActive();  // (cuántos le encantan)
}

// Los favoritos de la cuenta de Zonaprop del perfil (los lee la PC de casa al empezar cada búsqueda y al abrir; ver
// jacaranda/zonaprop.py): se marcan los que guardaste allá desde la última lectura y se desmarcan los que sacaste.
// Solo con una lectura completa (si la sesión venció o falló, no se toca nada). Lo que hagas en Jacarandá no cambia
// Zonaprop: si sacás de favoritos uno que sigue guardado allá, no vuelve.
function syncZonaprop() {
  const z = zpAccount();
  if (z?.estado === 'sin-sesion' && z.leidos) zpExpired(z);
  if (!z || z.estado !== 'ok' || !z.leidos || S.zp?.leidos === z.leidos) return;
  const now = new Set((z.favoritos || []).filter(f => f.tipo !== 'DEVELOPMENT').map(f => f.uid));
  const before = new Set(S.zp?.aplicados || []);
  let added = 0, removed = 0;
  for (const uid of now) {
    const x = S.byUid.get(uid);  // (si todavía no está en la lista, queda marcado para cuando llegue)
    if (before.has(uid) || (x ? markFor(x).fav : S.marks[uid]?.fav)) continue;
    S.marks[uid] = J().marcar(S.profile, uid, { fav: 1 });
    if (x) added++;
  }
  for (const uid of before) {
    if (now.has(uid)) continue;
    // como al tocar el ♡: se desmarca el departamento entero (el mismo aviso en otros portales)
    const x = S.byUid.get(uid), uids = (x ? x.u : [uid]).filter(u => S.marks[u]?.fav);
    for (const u of uids) S.marks[u] = J().marcar(S.profile, u, { fav: 0 });
    if (x && uids.length) removed++;
  }
  S.zp = { aplicados: [...now], leidos: z.leidos };
  J().guardarZonaprop(S.profile, S.zp);
  const parts = [added && (added === 1 ? '1 favorito nuevo' : `${added} favoritos nuevos`),
    removed && (removed === 1 ? 'se sacó 1 que sacaste allá' : `se sacaron ${removed} que sacaste allá`)].filter(Boolean);
  if (parts.length) setTimeout(() => toast(`Zonaprop: ${parts.join(' y ')}.`, 6000), 1500);
}

// Si la sesión de Zonaprop venció (y la PC no pudo volver a entrar), se avisa una vez por día
function zpExpired(z) {
  const k = `zpVencida:${S.profile}`;
  if (store(k) === todayISO()) return;
  store(k, todayISO());
  const why = z.auto?.resultado === 'rechazada' ? 'Zonaprop no aceptó tu contraseña guardada (¿la cambiaste?)' : 'La sesión de Zonaprop venció';
  setTimeout(() => toast(`${why}: tus favoritos de allá no se están pasando. Para volver a conectar: Ajustes → Favoritos de Zonaprop.`, 9000), 2500);
}

// ----------------------------------------------------------------------------
// Atajos sobre la lista
// ----------------------------------------------------------------------------
const QUICK = [
  { id: 'new', label: 'Nuevos', que: 'Aparecieron en los últimos 3 días y todavía no los abriste.', on: st => st.onlyNew, set: (st, v) => { st.onlyNew = v; } },
  { id: 'drop', label: 'Bajaron', que: 'Bajaron de precio desde que Jacarandá los sigue.', on: st => st.onlyDrop, set: (st, v) => { st.onlyDrop = v; } },
  { id: 'deal', label: 'Buen precio', que: `Piden al menos ${-DEAL} % menos por m² que otros parecidos del mismo barrio.`, on: st => st.onlyDeal, set: (st, v) => { st.onlyDeal = v; } },
];

function renderQuick() {
  if (S.favN == null) S.favN = [...conMarcas()].filter(x => markFor(x).fav).length;  // se recalcula al cambiar las marcas
  guardar('favoritos', S.favN);
  mostrarFavoritos();
  const fb = $('#favBtn');
  fb.classList.toggle('on', !!S.favView);
  fb.setAttribute('aria-pressed', String(!!S.favView));
  fb.title = S.favView ? 'Volver a la búsqueda con tus filtros' : 'Ver solo tus favoritos, sin filtros';
  $('#quick').innerHTML = QUICK.map(q => {
    const on = q.on(S.state);
    return `<button class="qchip${on ? ' on' : ''}" data-quick="${q.id}" aria-pressed="${on}" data-que="${esc(q.que)}">${on ? '✓ ' : ''}${esc(q.label)}</button>`;
  }).join('');
}

// ----------------------------------------------------------------------------
// Vistos (abiertos alguna vez en Jacarandá)
// ----------------------------------------------------------------------------
function saveSeen() { store('vistos:' + S.profile, JSON.stringify([...S.seen].slice(-20000))); }

function setSeen(x, on) {
  if (on === isSeen(x)) return;
  const todos = [...new Set([x.id, ...x.u])];
  for (const u of todos) { if (on) S.seen.add(u); else S.seen.delete(u); }
  saveSeen();
  avisar({ vistos: todos, visto: on });
  rerenderCard(x.id);
  redrawPoints();
}

function markSeen(x) {  // al abrir la ficha (la tarjeta se actualiza un poco después, para no cambiarla bajo el mouse)
  if (isSeen(x)) return;
  const todos = [...new Set([x.id, ...x.u])];
  for (const u of todos) S.seen.add(u);
  saveSeen();
  avisar({ vistos: todos, visto: true });
  setTimeout(() => { rerenderCard(x.id); redrawPoints(); }, 400);
}

// ----------------------------------------------------------------------------
// Comparar
// ----------------------------------------------------------------------------
const MAX_CMP = 4;

function toggleCompare(id) {
  const c = S.state.compare;
  const i = c.indexOf(id);
  if (i >= 0) c.splice(i, 1);
  else if (c.length >= MAX_CMP) { toast(`Podés comparar hasta ${MAX_CMP} a la vez. Sacá alguno de abajo.`); return; }
  else c.push(id);
  saveState();
  rerenderCard(id);
  renderCompareBar();
}

function renderCompareBar() {
  const bar = $('#compareBar');
  S.state.compare = S.state.compare.filter(id => S.byId.has(id));
  const xs = S.state.compare.map(id => S.byId.get(id));
  bar.hidden = !xs.length;
  document.body.classList.toggle('has-compare', xs.length > 0);
  if (!xs.length) return;
  bar.innerHTML = `<div class="cmp-items">${xs.map(x => `<div class="cmp-item" title="${esc(tidy(x.t))}">
      ${x.ph?.[0] ? `<img src="${esc(safeImg(x.ph[0]))}" data-de="${esc(x.id)}" alt="" referrerpolicy="no-referrer">` : '<span class="cmp-noimg"></span>'}
      <span><b>${priceHTML(x)}</b><br>${esc(x.b || '')}</span>
      <button data-uncmp="${esc(x.id)}" aria-label="Sacar de la comparación">×</button></div>`).join('')}
      ${xs.length === 1 ? '<span class="cmp-hint">Agregá otro con “Comparar”</span>' : ''}</div>
    <div class="cmp-btns"><button class="link" id="cmpClear">Vaciar</button><button class="primary small" id="cmpOpen"${xs.length < 2 ? ' disabled' : ''}>Comparar (${xs.length})</button></div>`;
}

function compareHTML() {
  const xs = S.state.compare.map(id => S.byId.get(id)).filter(Boolean);
  const best = (vals, low) => {
    const nums = vals.filter(v => v != null);
    if (nums.length < 2 || nums.every(v => v === nums[0])) return null;  // si son todos iguales, no hay mejor
    return low ? Math.min(...nums) : Math.max(...nums);
  };
  const yes = v => (v === 1 || (v === 2 && S.state.useDesc) ? '<span class="yes">Sí</span>' : v === -1 ? '<span class="no">No</span>' : '<span class="dim">—</span>');
  const rows = [
    ['Precio', x => totalPrice(x), x => priceHTML(x), true],
    ['USD por m²', x => x.m2, x => (x.m2 ? 'USD ' + fmt(x.m2) : null), true],
    ['Vs. parecidos', x => x._c?.d, x => (x._c ? (x._c.d < 0 ? `${-x._c.d} % más barato` : x._c.d > 0 ? `${x._c.d} % más caro` : 'Igual') : null), true],
    ['Expensas', x => x.ex, x => (x.ex ? '$ ' + fmt(x.ex) : null), true],
    ['Barrio', null, x => placeHTML(x)],
    ['Dirección', null, x => esc(direccion(x))],
    ['Ambientes', x => x.am, x => x.am],
    ['Dormitorios', x => x.do, x => x.do],
    ['Baños', x => x.ba, x => (x.ba != null ? x.ba + (x.to ? ' + toilette' : '') : null)],
    ['Sup. cubierta', x => x.sc, x => (x.sc ? fmt(x.sc) + ' m²' : null)],
    ['Sup. total', x => x.st, x => (x.st ? fmt(x.st) + ' m²' : null)],
    ['Antigüedad', x => (x.an == null || enObra(x) ? null : -x.an), x => (enObra(x) ? esc(x.eo) : x.an == null ? null : x.an === 0 ? 'A estrenar' : `${x.an} año${x.an === 1 ? '' : 's'}`)],
    ['Disposición', null, x => esc(x.di)],
    ['Orientación', null, x => (x.or ? ORIENT[x.or] : null)],
    ['Cochera', null, x => (cocheras(x) ? 'Sí' : cocheras(x) === 0 ? 'No' : null)],
    ['Datos para revisar', null, x => (x._q.length ? `<span class="no" title="${esc(x._q.join('\n'))}">${x._q.length === 1 ? '1 dato' : x._q.length + ' datos'}</span>` : 'Ninguno')],
    ['Estado', null, x => (x.ev ? `<span class="no">${esc(x.ev)}</span>` : 'Disponible')],
    ['Subte o tren', x => nearRail(x)?.[1], x => { const t = nearRail(x); return t ? `${esc(lineName(station(t[0])))}, ${fmtDist(t[1])}` : hasSpot(x) && S.ent?.estaciones?.length ? 'Más de 1 km' : null; }, true],
    ['Plaza o parque', x => x.pv?.[1], x => (x.pv ? fmtDist(x.pv[1]) : hasSpot(x) && !isPartido(x.b) && S.ent?.verdes?.length ? 'Más de 1 km' : null), true],
    ['Escuela primaria', x => x.es?.p?.[1], x => (x.es?.p ? fmtDist(x.es.p[1]) : hasSpot(x) && S.ent?.escuelas?.length ? 'Más de 1 km' : null), true],
    ['Robos y hurtos', x => x.dl?.[1], x => (x.dl ? `${crimeWord(x.dl[1])} de la Ciudad` : null), true],
    ['Ruido de día', x => dayDb(x), x => (dayDb(x) ? noiseBand(dayDb(x)) : null), true],
    ['Ruido de noche', x => x.rn, x => (x.rn ? noiseBand(x.rn) : null), true],
    ['Inundación', null, x => (!hasSpot(x) ? null : isFlood(x) ? `<span class="no" title="${esc(floodText(x))}">Zona inundable</span>` : 'No')],
    ['Boliches a 300 m', x => (!hasSpot(x) ? null : x.bo ? x.bo[0] : 0), x => (!hasSpot(x) ? null : x.bo && x.bo[0] ? `${x.bo[0]} (a ${fmt(x.bo[1])} m)` : 'Ninguno'), true],
  ];
  const featRows = ['apto_credito', 'balcon', 'terraza', 'patio', 'luminoso', 'lavadero', 'lavarropas', 'aire', 'aire_pre', 'calefaccion', 'pileta', 'sum', 'gimnasio', 'mascotas', 'apto_profesional']
    .filter(k => S.meta.features.some(f => f.key === k) && xs.some(x => x.f[k] != null));
  return `<h2 class="m-title">Comparar</h2>
    <p class="m-lead">En verde, el mejor valor de cada fila.</p>
    <div class="cmp-wrap"><table class="cmp-table">
      <thead><tr><th></th>${xs.map(x => `<th>${x.ph?.[0] ? `<img src="${esc(safeImg(x.ph[0]))}" data-de="${esc(x.id)}" alt="" referrerpolicy="no-referrer">` : ''}<button class="link" data-open="${esc(x.id)}">Ver la ficha</button></th>`).join('')}</tr></thead>
      <tbody>
      ${rows.map(([label, val, show, low]) => {
        const b = val ? best(xs.map(val), low) : null;
        return `<tr><th>${label}</th>${xs.map(x => { const v = show(x); const win = b != null && val(x) === b; return `<td class="${win ? 'win' : ''}">${v == null || v === '' ? '<span class="dim">Sin dato</span>' : v}</td>`; }).join('')}</tr>`;
      }).join('')}
      ${featRows.map(k => `<tr><th>${esc(featLabel(k))}</th>${xs.map(x => `<td>${yes(x.f[k])}</td>`).join('')}</tr>`).join('')}
      <tr><th>Publicado en</th>${xs.map(x => { const names = srcNames(x); return `<td>${x.s.map((s, i) => `<a href="${esc(listingUrl(s[1]))}" target="_blank" rel="noopener noreferrer">${esc(names[i])}</a>`).join(', ')}</td>`; }).join('')}</tr>
      <tr><th>Mi nota</th>${xs.map(x => `<td class="note-cell">${esc(markFor(x).note || '')}</td>`).join('')}</tr>
      </tbody></table></div>`;
}
