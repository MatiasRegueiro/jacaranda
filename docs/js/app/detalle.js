'use strict';

// La ficha de un departamento: una página entera encima de la lista (que queda como estaba), con su dirección
// (/depto/?id=…, ver rutas.js). En la compu, las fotos arriba y dos columnas: los datos y, fija al costado, el precio
// con los avisos y lo que se puede hacer. En el celular, una sola columna y los botones principales abajo.

// ----------------------------------------------------------------------------
// Abrir, pasar a otra y volver
// ----------------------------------------------------------------------------
const fichaAbierta = () => !$('#ficha').hidden;

const ESPERA_FICHA = 120;  // lo que se espera el detalle (en milisegundos) antes de mostrar lo que ya está en la lista

async function openDetail(id) {
  const x = S.byId.get(id), caja = $('#ficha');
  if (!x) return;
  const abierta = fichaAbierta(), foto = abierta ? null : fotoDeTarjeta(id), turno = ++openDetail.turno;
  const vale = () => turno === openDetail.turno;  // (no se cerró ni se pasó a otra)
  if (abierta) guardarNota($('#noteBox'));
  else openDetail.desde = id;  // la que se eligió en la lista (de ahí se puede pasar a otras)
  selectItem(id);
  markSeen(x);
  irA('depto', { id }, { reemplazar: rutaDe().vista === 'depto' });  // su dirección: /depto/?id=… (rutas.js)
  if (abierta) actualizarEste($('.d-barra', caja), barraHTML(id));  // la anterior y la siguiente ya son las de esta
  let det = null;  // lo que dice cada portal: si tarda, la ficha se abre con lo de la lista y se completa cuando llega
  const pedido = J().ficha(id).catch(() => []).then(d => { det = d; });
  await Promise.race([pedido, pausa(ESPERA_FICHA)]);
  if (!vale()) return;
  const entera = !!det;
  const mostrar = () => {
    if (!vale()) return;
    caja.innerHTML = detailHTML(x, det);
    caja.hidden = false;
    caja.scrollTop = 0;
    taparLista(true);
    caja.focus({ preventScroll: true });
    acomodarFicha(caja);
  };
  const { listo, fin } = abierta || !R.lista ? { listo: mostrar() } : pasarConFoto(foto, mostrar, () => $('.d-fotos img', caja));
  await listo;
  Promise.all([pedido, fin]).then(() => {  // (el mapa, cuando ya no se mueve nada)
    if (!vale()) return;
    if (!entera) { actualizarEste($('.d-pagina', caja), detailHTML(x, det)); acomodarFicha(caja); }
    initDetailMap(x);
    fillTrend(x);  // el m² del barrio en el tiempo (se baja una sola vez)
    if (hasSpot(x) && mapShown()) S.mapa.ir([x.lo, x.la]);
    adelantarFicha(S.filtered[S.filtered.findIndex(y => y.id === id) + 1]?.id);  // la de «Siguiente»
  });
}

openDetail.turno = 0;  // cambia al abrir otra y al cerrarla

// Deja bajada una ficha antes de que se la pida. Solo donde hay mouse y no se pidió ahorrar datos: son unos 700 KB
function adelantarFicha(id) {
  if (!id || !matchMedia('(hover: hover)').matches || navigator.connection?.saveData) return;
  J().adelantarFicha(id).catch(() => {});
}

// La foto de la tarjeta de un departamento, si se ve
const seVe = el => { const r = el.getBoundingClientRect(); return r.width > 0 && r.bottom > 0 && r.top < innerHeight && r.right > 0 && r.left < innerWidth; };
const fotoDeTarjeta = id => $$(`.card[data-id="${CSS.escape(id)}"] .ph img`).find(seVe);

// Cambia la pantalla y lleva la foto de un lado al otro: crece de la tarjeta a la ficha y, al volver, se achica. Las dos
// llevan el mismo nombre mientras dura. tapa: lo que se abre o se cierra tapa también el encabezado (en el celular, la ficha)
function pasarConFoto(foto, cambiar, buscarLaOtra, tapa = enCelular.matches) {
  const nombrar = img => {
    pasarConFoto.foto?.style.removeProperty('view-transition-name');
    pasarConFoto.foto = img;
    img?.style.setProperty('view-transition-name', 'foto');
  };
  const raiz = document.documentElement.classList;
  nombrar(foto);
  raiz.toggle('tapa-todo', tapa);
  const t = transicion(async () => {
    cambiar();
    const otra = foto && buscarLaOtra();
    nombrar(otra);
    if (!otra) return;
    // mientras baja la grande, abajo se ve la de la tarjeta
    if (!otra.complete && otra.closest('.d-fotos')) otra.parentElement.style.background = `center / cover url("${foto.src.replace(/["\\\n]/g, encodeURIComponent)}")`;
    await Promise.race([otra.decode().catch(() => {}), pausa(100)]);
  });
  pasarConFoto.ultimo = t;
  t.fin.then(() => {
    if (pasarConFoto.ultimo !== t) return;  // (ya empezó otro)
    nombrar(null);
    raiz.remove('tapa-todo');
  });
  return t;
}

// Volver a la lista desde la ficha (con el botón, Escape o Atrás)
function volverDeLaFicha() {
  if (!fichaAbierta()) { closeDetail(); return null; }
  const id = S.selected;
  return pasarConFoto($$('.d-fotos img', $('#ficha')).find(seVe), closeDetail, () => fotoDeTarjeta(id)).listo;
}

// Mientras se ve la ficha, a lo de atrás no se llega con el teclado (en el celular tapa también el encabezado)
function taparLista(si) {
  $('#layout').inert = si;
  $('.top').inert = si && enCelular.matches;
}

// Deja de marcar en rojo el departamento que se estaba mirando
function clearSelection() {
  const prev = S.selected;
  S.selected = null;
  if (!prev) return;
  updateHot();
  $(`.card[data-id="${CSS.escape(prev)}"]`)?.classList.remove('sel');
}

function closeDetail() {
  openDetail.turno++;
  const id = S.selected, abierta = fichaAbierta(), conFoco = $('#ficha').contains(document.activeElement);
  if (abierta) guardarNota($('#noteBox'));
  clearSelection();
  cerrarMapaDeFicha();
  $('#ficha').hidden = true;
  taparLista(false);
  if (abierta) volverALaTarjeta(id, conFoco);
  salirDe('depto');
}

// La lista sigue donde estaba; si se pasó a otra ficha o se la abrió desde el mapa, se mueve hasta su tarjeta
function volverALaTarjeta(id, conFoco) {
  const tarjeta = traerTarjeta(id);
  if (!tarjeta) return;
  if (id !== openDetail.desde || !seVe(tarjeta)) tarjeta.scrollIntoView({ block: 'nearest' });
  if (conFoco) $('a.title', tarjeta).focus({ preventScroll: true });
}

// La descripción larga va cortada, con un botón para leerla toda; en el celular, las fotos se deslizan y se cuentan
function acomodarFicha(caja) {
  const desc = $('.d-desc.corta', caja), fotos = $('.d-fotos', caja), cuenta = $('.d-cuenta', caja);
  if (desc) {
    if (desc.scrollHeight > desc.clientHeight + 4) $('[data-leer]', caja).hidden = false;
    else desc.classList.remove('corta');
  }
  if (!cuenta) return;
  fotos.onscroll = () => { cuenta.textContent = `${Math.round(fotos.scrollLeft / fotos.clientWidth) + 1} de ${fotos.children.length}`; };
  if (fotos.scrollLeft) fotos.onscroll();  // (se pasaron antes de que la ficha se completara)
}

// La nota se guarda al dejar de escribir, al salir del casillero, al cerrar la ficha o al irse a otra página
function guardarNota(caja) {
  const x = caja?.id === 'noteBox' && S.byId.get(caja.dataset.id);
  if (!x || caja.value.trim() === (markFor(x).note || '')) return;
  setMark(x, 'note', caja.value).then(() => toast('Nota guardada', 1400)).catch(() => toast('No se pudo guardar la nota'));
}

// En Google Maps: el punto exacto o, si el aviso no lo trae, la dirección (Google la ubica mejor); null si no hay ninguno
function gmapsUrl(x) {
  const porDireccion = (x.ca || !hasSpot(x)) && x.a && /\d/.test(x.a);
  if (!porDireccion && !hasSpot(x)) return null;
  const que = porDireccion ? encodeURIComponent(`${x.a}, ${isPartido(x.b) ? `${x.zo || x.b}, Buenos Aires` : 'CABA'}`) : `${Number(x.la)},${Number(x.lo)}`;
  return `https://www.google.com/maps/search/?api=1&query=${que}`;
}

// ----------------------------------------------------------------------------
// Las partes de la ficha
// ----------------------------------------------------------------------------
// Arriba: volver, pasar a la anterior o a la siguiente de la lista y por cuál se va
function barraHTML(id) {
  const i = S.filtered.findIndex(x => x.id === id), adonde = S.favView ? 'Favoritos' : S.simView ? 'los parecidos' : 'la lista';
  const paso = (x, texto, dibujo) => `<button type="button" class="ghost d-paso" data-ir="${esc(x?.id)}" aria-label="${texto}"${x ? '' : ' disabled'}>${dibujo === 'atras' ? icono(dibujo) : ''}<span class="solo-grande">${texto}</span>${dibujo === 'sigue' ? icono(dibujo) : ''}</button>`;
  return `<nav class="d-barra" aria-label="Lista">
    <button type="button" class="d-volver" id="fichaVolver">${icono('atras')}<span>Volver a ${adonde}</span><span class="corto">${conMayuscula(adonde)}</span></button>
    ${i < 0 ? '' : `<span class="d-pasos">${paso(S.filtered[i - 1], 'Anterior', 'atras')}<span class="d-puesto">${fmt(i + 1)} de ${fmt(S.filtered.length)}</span>${paso(S.filtered[i + 1], 'Siguiente', 'sigue')}</span>`}
  </nav>`;
}

function fotosDe(x, det) {
  const fotos = [], vistas = new Set();
  for (const p of [...det.flatMap(d => d.photos || []), ...(x.ph || [])]) {
    if (!safeImg(p) || vistas.has(photoKey(p))) continue;
    vistas.add(photoKey(p));
    fotos.push(p);
  }
  return lasQueAndan(fotos);  // (fotos.js)
}

function galeriaHTML(fotos) {
  const n = fotos.length;
  if (!n) return '';
  return `<div class="d-gallery n${Math.min(n, 5)}">
    <div class="d-fotos">${fotos.map((p, i) => `<button type="button" data-lb="${i}" aria-label="Agrandar la foto ${i + 1} de ${n}"><img ${srcGrande(p)} alt=""${i ? ' loading="lazy"' : ''}></button>`).join('')}</div>
    ${n > 1 ? `<span class="d-cuenta" aria-hidden="true">1 de ${n}</span><button type="button" class="ghost d-allph" data-lb="0">Ver las ${n} fotos</button>` : ''}
  </div>`;
}

// Lo principal, de un vistazo: [el dato, qué es]
function datosDe(x) {
  const varios = (n, uno, mas) => `${n} ${n === 1 ? uno : mas}`, d = [];
  if (x.am === 1) d.push(['ambientes', 'Monoambiente', x.do > 0 ? 'dividido' : '']);
  else if (x.am) d.push(['ambientes', `${x.am} ambientes`, x.do ? varios(x.do, 'dormitorio', 'dormitorios') : '']);
  if (x.sc) d.push(['cubierta', `${fmt(x.sc)} m²`, 'cubiertos']);
  if (x.st && x.st !== x.sc) d.push(['total', `${fmt(x.st)} m²`, 'en total']);
  if (x.ba) d.push(['banos', varios(x.ba, 'baño', 'baños'), x.to ? varios(x.to, 'toilette', 'toilettes') : '']);
  const entrega = entregaDe(x) ? `entrega: ${lower1(x.po)}` : '';
  if (enObra(x)) d.push(['obra', x.eo, entrega]);
  else if (x.an === 0) d.push(['antiguedad', 'A estrenar', entrega]);
  else d.push(['antiguedad', ...(x.an == null ? ['Antigüedad', 'sin dato'] : [varios(x.an, 'año', 'años'), 'de antigüedad'])]);
  if (x.co) d.push(['cochera', varios(x.co, 'cochera', 'cocheras'), '']);
  if (x.di) d.push(['disposicion', x.di, 'disposición']);
  if (x.or) d.push(['orientacion', ORIENT[x.or], 'orientación']);
  if (x.su && !['Estándar', 'Monoambiente'].includes(x.su)) d.push(['tipo', x.su, 'tipo']);
  return d;
}

// Lo que hay que saber antes de entusiasmarse: [título, texto]
function alertasDe(x) {
  const a = [];
  if (x.gn) a.push(['Ya no está publicado.', `Dejó de aparecer en los portales${x.gn !== '?' ? ` el ${dmy(x.gn)}` : ''}: se vendió, se reservó o lo sacaron. Queda acá porque es uno de tus favoritos.`]);
  if (x.ev) a.push([x.ev === 'Vendido' ? 'Dice que está vendido.' : 'Dice que está reservado.', 'El aviso sigue publicado: antes de ir, preguntá si está disponible.']);
  if (entregaVencida(x)) a.push(['La fecha de entrega ya pasó.', `El aviso dice que era en ${esc(lower1(x.po).replace(' ', ' de '))}: puede estar terminado o atrasado. Preguntalo.`]);
  if (pozoDudoso(x)) a.push(['Puede no estar terminado.', `La descripción dice «${esc(x.ob)}». Confirmalo con la inmobiliaria.`]);
  if (x._q.length) a.push(['Para revisar.', x._q.length === 1 ? esc(x._q[0]) : `<ul>${x._q.map(t => `<li>${esc(t)}</li>`).join('')}</ul>`]);
  return a;
}

// Las características que dice algún aviso; cuál dice cada una (el mismo departamento puede estar en varios portales y
// no todos cargan lo mismo) va aparte, plegado
function tieneHTML(x, det) {
  const con = S.meta.features.filter(f => x.f[f.key] > 0), sin = S.meta.features.filter(f => x.f[f.key] === -1);
  if (!con.length && !sin.length) return '';
  const portales = [...new Set(det.map(d => d.label))];
  const quien = f => {
    const dicen = v => [...new Set(det.filter(d => d.features?.[f.key] === v).map(d => d.label))], carga = dicen(1), menciona = dicen(2), niega = dicen(-1);
    const callan = portales.filter(p => ![...carga, ...menciona, ...niega].includes(p));
    return [carga.length && `lo dice ${listY(carga)}`, menciona.length && `está en la descripción de ${listY(menciona)}`, niega.length && `${listY(niega)} dice que no`,
      callan.length && `${listY(callan)} no lo ${callan.length > 1 ? 'mencionan' : 'menciona'}`].filter(Boolean).join('; ');
  };
  return `${con.length ? `<ul class="d-tiene">${con.map(f => `<li>${icono(f.key)}${esc(f.label)}${x.f[f.key] === 3 ? ' (dudoso)' : ''}</li>`).join('')}</ul>` : ''}
    ${sin.length ? `<p class="d-texto">El aviso dice que no tiene: ${esc(listY(sin.map(f => lower1(f.label))))}.</p>` : ''}
    ${det.length ? `<details class="more-b"><summary>Qué dice cada portal</summary><ul class="d-dice">${[...con, ...sin].map(f => `<li><b>${esc(f.label)}:</b> ${esc(quien(f))}.</li>`).join('')}</ul></details>` : ''}`;
}

function descripcionHTML(det) {
  const [primera, ...otras] = descriptions(det);
  if (!primera) return '<p class="d-texto">El aviso no tiene descripción.</p>';
  return `<div class="d-desc corta">${esc(primera.text)}</div>
    <button type="button" class="link" data-leer hidden>Leer toda la descripción</button>
    ${otras.map(d => `<details class="more-b"><summary>La descripción de ${esc(listY(d.labels))}</summary><div class="d-desc">${esc(d.text)}</div></details>`).join('')}`;
}

function precioHTML(x, det) {
  const c = x._c, historia = historialDe(det), evol = evSegOf(x) && x.b && !isPartido(x.b);
  if (!x.p && !historia.length) return '';
  const comparado = !x.m2 ? '' : !c ? `<p class="d-texto">No hay con qué compararlo: ${x._q.length ? 'tiene datos para revisar' : `faltan parecidos en ${esc(x.b || 'su barrio')}`}.</p>`
    : `<p class="d-texto">Pide ${c.d ? `<b>${Math.abs(c.d)} % ${c.d < 0 ? 'menos' : 'más'} por m²</b> que` : 'por m² lo mismo que'} el del medio entre ${fmt(c.n)} ${grupoDe(c)} de ${esc(x.b)}.</p>${priceScaleHTML(x)}`;
  return `${comparado}<p class="d-texto" id="dTrend" hidden></p>
    ${historia.map(h => `<div class="hist"><h4>Cambios de precio en ${esc(h.label)}</h4>${histSVG(h.h)}</div>`).join('')}
    <div class="d-enlaces">
      ${c ? `<button type="button" class="link" data-sim>Ver los ${fmt(c.n)} parecidos</button>` : ''}
      ${evol ? `<a class="link" href="/precios/evolucion/?${new URLSearchParams({ barrio: x.b, serie: evSegOf(x) })}">El m² en ${esc(x.b)} con los años</a>` : ''}
      ${totalPrice(x) ? `<button type="button" class="link" data-credito="${x.p}|${x.st || x.sc || ''}|${whereOf(x)}">Simular un crédito</button>` : ''}
    </div>`;
}

// Los precios por los que pasó en cada portal, si cambió (los que cambiaron igual, juntos)
function historialDe(det) {
  const por = new Map();
  for (const d of det) {
    if ((d.history || []).length < 2) continue;
    const clave = JSON.stringify(d.history.map(h => [h.day, h.price])), igual = por.get(clave);
    if (!igual) por.set(clave, { labels: [d.label], h: d.history });
    else if (!igual.labels.includes(d.label)) igual.labels.push(d.label);
  }
  return [...por.values()].map(({ labels, h }) => ({ label: listY(labels), h }));
}

// Desde cuándo está publicado en cada portal que lo dice (el más viejo de sus avisos): [{ portal, dia, aprox }], primero
// Zonaprop y después del más viejo al más nuevo. Mercado Libre no da la fecha sino «hace 4 meses»; Argenprop no dice nada.
function publicadoEn(det) {
  const siguen = det.filter(d => d.active), por = new Map();
  for (const d of siguen.length ? siguen : det) {
    if (!d.published_at) continue;
    // (con la hora, viene en la de Greenwich: el día, el de Buenos Aires)
    const dia = d.published_at.length > 10 ? new Date(Date.parse(d.published_at) - 3 * 36e5).toISOString().slice(0, 10) : d.published_at;
    if (!(por.get(d.source)?.dia <= dia)) por.set(d.source, { portal: d.label, dia, aprox: d.source === 'mercadolibre' });
  }
  const zonaprop = por.get('zonaprop');
  por.delete('zonaprop');
  return [...(zonaprop ? [zonaprop] : []), ...[...por.values()].sort((a, b) => (a.dia < b.dia ? -1 : 1))];
}

// "hace 116 días", "hace 1.204 días (más de 3 años)", "hace unos 4 meses"
function hacePublicado({ dia, aprox }) {
  const d = daysSince(dia), anios = Math.floor(d / 365);
  if (d < 2 || (d < 14 && aprox)) return daysText(dia);
  if (aprox) return anios ? `hace más de ${plural(anios, 'año', 'años')}` : d < 60 ? `hace unas ${Math.round(d / 7)} semanas` : `hace unos ${Math.round(d / 30)} meses`;
  return `hace ${fmt(d)} días${anios ? ` (más de ${plural(anios, 'año', 'años')})` : ''}`;
}

// Debajo del título. La cuenta es la de Zonaprop (o, si no está ahí, la del portal que lo publicó antes); si en otro está desde
// bastante antes, también se dice
function publicadoHTML(x, det) {
  const [este, ...otros] = publicadoEn(det), linea = (html, otra) => `<p class="d-publicado">${icono('antiguedad')}<span>${html}${otra ? ` <small>${otra}</small>` : ''}</span></p>`;
  if (!det.length) return x.pu ? linea(`<b>Publicado ${hacePublicado({ dia: x.pu })}</b>.`) : '';  // (no llegó la ficha)
  if (!este) {
    const portales = [...new Set(det.map(d => d.label))];
    return linea(`No se sabe desde cuándo está publicado: ${portales.length > 1 ? `${listY(portales)} no lo dicen` : `${portales[0] || 'el portal'} no lo dice`}.`, `Jacarandá lo vio por primera vez ${daysText(x.fs)}.`);
  }
  if (x.gn) return linea(`Se publicó ${este.aprox ? hacePublicado(este) : `el ${dmy(este.dia)}`} en ${este.portal}.`);
  const antes = otros.find(o => daysSince(o.dia) - daysSince(este.dia) > 30);
  return linea(`<b>Publicado ${hacePublicado(este)}</b> en ${este.portal}${este.aprox ? '' : ` (${dmy(este.dia)})`}.`, antes && `En ${antes.portal} está desde antes: ${hacePublicado(antes)}.`);
}

// Lo que casi nunca hace falta, plegado al final
function masDatosHTML(x, det) {
  const filas = [...publicadoEn(det).map(p => [`Publicado en ${p.portal}`, p.aprox ? `Cerca del ${dmy(p.dia)}` : dmy(p.dia)]), ['Lo vimos por primera vez', dmy(x.fs)], ...(isPartido(x.b) ? [['Partido', x.b]] : [['Comuna', x.cm]])];
  const crudo = [];  // los datos sueltos de cada portal, sin repetir (avisos repetidos) ni vacíos
  for (const d of det) {
    const texto = (d.raw_features || []).join(' · ');
    if (texto && !crudo.some(c => c.label === d.label && c.texto === texto)) crudo.push({ label: d.label, texto });
  }
  return `<details class="d-sec d-mas"><summary>Más datos del aviso</summary>
    <dl>${filas.filter(([, v]) => v).map(([k, v]) => `<div><dt>${k}</dt><dd>${esc(v)}</dd></div>`).join('')}</dl>
    ${crudo.map(c => `<p class="d-texto"><b>${esc(c.label)}:</b> ${esc(c.texto)}</p>`).join('')}
    <p class="hint">El precio por m² se compara con los avisos que juntó Jacarandá, sin los que tienen datos para revisar.</p>
    <button type="button" class="link" data-seentoggle>${isSeen(x) ? 'Marcar como no visto' : 'Marcar como visto'}</button>
  </details>`;
}

// Dónde está publicado: [{ url, portal, inmobiliaria, precio, activo, otros: [url] }], primero los que siguen
function avisosDe(x, det) {
  const plata = (n, moneda) => (n ? `${moneda === 'USD' ? 'USD' : '$'} ${fmt(n)}` : '');
  if (!det.length) return x.s.map((s, i) => ({ url: listingUrl(s[1]), portal: srcNames(x)[i], inmobiliaria: '', precio: plata(s[2], s[3]), activo: !x.gn, otros: [] }));
  return sourceRows(det).map(({ d, more }) => ({
    url: listingUrl(d.url), portal: d.label, inmobiliaria: tidy(d.publisher, true), precio: plata(d.price, d.currency), activo: !!d.active, otros: more.map(m => listingUrl(m.url)),
  })).sort((a, b) => b.activo - a.activo);
}

const irAlAviso = (a, clase = 'ghost') => `<a class="${clase} d-aviso" href="${esc(a.url)}" target="_blank" rel="noopener noreferrer">${icono('afuera')}<span>${a.activo ? 'Ver en' : 'Ya no está en'} ${esc(a.portal)}</span></a>`;

function avisosHTML(x, avisos) {
  // cada inmobiliaria, una vez: sin la matrícula, la marca ni el país, "C21 Gisi LM SA CUCICBA 9906" es la misma que
  // "C21GISILM", y "ONE BROKERS Argentina" que "Onebrokers" (como al unir los avisos: same_publisher, en dedup.py)
  const sinMatricula = t => t.replace(/[\s,|(–-]*\b(cucicba|cmcp\w*|cpi|matr[ií]cula|mat\.?)\b.*$/i, '') || t, base = priceHTML(x);
  const clave = t => { const k = fold(t).replace(/[^a-z0-9]/g, ''); return k.replace(/^(c21|century21|remax)|(sa|srl|sas|propiedades|inmobiliaria|argentina)$/g, '') || k; };
  const esLaMisma = (a, b) => a === b || (Math.min(a.length, b.length) >= 5 && (a.includes(b) || b.includes(a)));
  const inmos = avisos.filter(a => a.inmobiliaria).map(a => sinMatricula(a.inmobiliaria)).filter((t, i, todas) => todas.findIndex(o => esLaMisma(clave(o), clave(t))) === i);
  return `<div class="d-avisos">
    ${avisos.map((a, i) => `${irAlAviso(a, i || !a.activo ? 'ghost' : 'primary')}
      ${a.precio && a.precio !== base ? `<small>${esc(a.portal)} pide ${a.precio}</small>` : ''}
      ${a.otros.length ? `<small>Está ${a.otros.length + 1} veces en ${esc(a.portal)}: ${a.otros.map((u, k) => `<a href="${esc(u)}" target="_blank" rel="noopener noreferrer">aviso ${k + 2}</a>`).join(', ')}</small>` : ''}`).join('')}
    ${inmos.length ? `<small>${inmos.length > 1 ? 'Publican' : 'Publica'}: ${esc(listY(inmos))}</small>` : ''}
  </div>`;
}

function costadoHTML(x, avisos) {
  const c = x._c, cuanto = !c ? '' : c.d ? `${Math.abs(c.d)} % ${c.d < 0 ? 'menos' : 'más'} que parecidos` : 'Igual que los parecidos', donde = whereOf(x);
  return `<aside class="d-lat" aria-label="Precio, avisos y seguimiento">
    <div class="d-precio">
      <span class="price">${priceHTML(x)}</span>
      ${x.dr ? `<span class="d-bajo">Bajó ${String(x.dr).replace('.', ',')} %${x.pp ? ` (antes USD ${fmt(x.pp)})` : ''}</span>` : ''}
      ${x.m2 ? `<span>USD ${fmt(x.m2)} por m²</span>` : ''}
      <span>${x.ex ? `$ ${fmt(x.ex)} de expensas` : 'Expensas: el aviso no las dice'}</span>
      ${priceNote(x)}
      ${cuanto ? `<b class="d-vs${c.d < 0 ? ' menos' : c.d >= -DEAL ? ' mas' : ''}">${cuanto}</b>` : ''}
      ${totalPrice(x) ? `<span>Con los gastos de compra: <button type="button" class="link" data-calc="${x.p}|${donde}" title="Ver el cálculo">USD ${fmt(x.p + calcGastos(x.p, gastosParams(), donde).total)}</button></span>` : ''}
    </div>
    <div class="d-seg">
      ${avisosHTML(x, avisos)}
      ${accionesHTML(x)}
      <label class="d-nota"><span class="sr">Mi nota</span><textarea id="noteBox" data-id="${esc(x.id)}" rows="1" placeholder="Agregar una nota">${esc(markFor(x).note || '')}</textarea></label>
    </div>
  </aside>`;
}

const guardarHTML = mk => `<button type="button" class="d-accion fav${mk.encanta ? ' on encanta' : mk.fav ? ' on' : ''}" data-mark="fav" aria-pressed="${!!mk.fav}" data-que="${corazonDice(mk)[1]}">${icono('corazon')}${mk.encanta ? 'Me encanta' : mk.fav ? 'Guardado' : 'Guardar'}</button>`;

function accionesHTML(x) {
  const mk = markFor(x), cmp = S.state.compare.includes(x.id);
  const casilla = (k, texto) => `<label><input type="checkbox" data-mark="${k}"${mk[k] ? ' checked' : ''}> ${texto}</label>`;
  return `<div class="d-acciones">
    <div class="d-botones">${guardarHTML(mk)}
      <button type="button" class="d-accion${cmp ? ' on' : ''}" data-cmp aria-pressed="${cmp}">${icono('columnas')}${cmp ? 'Comparando' : 'Comparar'}</button>
      <button type="button" class="d-accion dis${mk.discard ? ' on' : ''}" data-mark="discard" aria-pressed="${!!mk.discard}">${icono('sacar')}${mk.discard ? 'Descartado' : 'Descartar'}</button></div>
    ${motivoHTML(x)}
    <div class="d-casillas">${casilla('contacted', 'Contacté')}${casilla('visited', 'Visité')}</div>
  </div>`;
}

// En el celular, siempre a mano
const pieHTML = (x, aviso) => `<div class="d-pie">${guardarHTML(markFor(x))}${irAlAviso(aviso, 'primary')}</div>`;

// Después de marcar algo (acá o en otra pestaña): los botones como quedaron
function pintarAcciones(x) {
  const caja = $('#ficha');
  if (!$('.d-acciones', caja) || $('#noteBox', caja).dataset.id !== x.id) return;  // (ya se pasó a otra)
  const motivo = $('.motivo input', caja), escribiendo = motivo === document.activeElement;
  actualizarEste($('.d-acciones', caja), accionesHTML(x));
  if (!escribiendo) motivo.value = otroDe(markFor(x).motivo);  // (lo escrito a mano no sigue al atributo)
  actualizarEste($('.d-pie .fav', caja), guardarHTML(markFor(x)));
}

// llegado: lo que dice cada portal, o null si todavía no llegó
function detailHTML(x, llegado) {
  const det = llegado || [], fotos = fotosDe(x, det), avisos = avisosDe(x, det), lugar = isPartido(x.b) ? placeName(x) : x.b || 'Barrio sin dato';
  const seccion = (titulo, html) => (html ? `<section class="d-sec"><h3>${titulo}</h3>${html}</section>` : '');
  detailHTML.photos = fotos;
  return `<article class="d-pagina">
    ${barraHTML(x.id)}
    ${galeriaHTML(fotos)}
    <div class="d-cuerpo">
      <div class="d-main">
        <header class="d-cab"><h2>${esc([direccion(x), lugar].filter(Boolean).join(', '))}</h2><p>${esc(tidy(x.t))}</p>${otraZona(x) && hasSpot(x) ? `<p class="hint">El aviso dice ${esc(x.zo)}; según el mapa queda en ${esc(x.b)}.</p>` : ''}${llegado ? publicadoHTML(x, det) : '<p class="d-publicado">&nbsp;</p>'}</header>
        <ul class="d-datos">${datosDe(x).map(([k, dato, que]) => `<li>${icono(k)}<b>${esc(dato)}</b>${que ? `<span>${esc(que)}</span>` : ''}</li>`).join('')}</ul>
        ${alertasDe(x).map(([titulo, texto]) => `<div class="d-alerta"><b>${titulo}</b> ${texto}</div>`).join('')}
        ${seccion('Qué tiene', tieneHTML(x, det))}
        ${seccion('Descripción', llegado ? descripcionHTML(det) : '<p class="hint">Cargando lo que dice el aviso…</p>')}
        ${seccion('El precio', precioHTML(x, det))}
        ${seccion('La zona', zonaHTML(x))}
        ${masDatosHTML(x, det)}
      </div>
      ${costadoHTML(x, avisos)}
    </div>
    ${pieHTML(x, avisos[0])}
  </article>`;
}

function histSVG(hist) {
  const pts = hist.filter(h => h.price);
  if (pts.length < 2) return '';
  const W = 600, H = 80, pad = 8;
  const ps = pts.map(p => p.price), lo = Math.min(...ps), hi = Math.max(...ps);
  const t0 = new Date(pts[0].day).getTime(), t1 = new Date(pts[pts.length - 1].day).getTime() || t0 + 1;
  const X = d => pad + (W - 2 * pad) * ((new Date(d).getTime() - t0) / Math.max(1, t1 - t0));
  const Y = p => (hi === lo ? H / 2 : pad + (H - 2 * pad) * (1 - (p - lo) / (hi - lo)));
  let path = '';
  pts.forEach((p, i) => { path += (i ? ` H${X(p.day).toFixed(1)} V${Y(p.price).toFixed(1)}` : `M${X(p.day).toFixed(1)} ${Y(p.price).toFixed(1)}`); });
  path += ` H${W - pad}`;
  return `<svg viewBox="0 0 ${W} ${H}" preserveAspectRatio="none"><path d="${path}" fill="none" stroke="#7656c8" stroke-width="2.5" vector-effect="non-scaling-stroke"/>
    ${pts.map(p => `<circle cx="${X(p.day).toFixed(1)}" cy="${Y(p.price).toFixed(1)}" r="3.5" fill="#7656c8" vector-effect="non-scaling-stroke"/>`).join('')}</svg>
    <div class="lab">${pts.map(p => `${dmy(p.day)}: ${p.currency === 'USD' ? 'USD' : '$'} ${fmt(p.price)}`).join(' · ')}</div>`;
}

// Las descripciones de cada portal, la más larga primero y sin repetir (sin los renglones vacíos de más)
function descriptions(det) {
  const out = [];
  for (const d of [...det].sort((a, b) => (b.description || '').length - (a.description || '').length)) {
    const text = String(d.description || '').replace(/\*\*(.+?)\*\*/g, '$1').replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim();
    const key = fold(text).replace(/[^a-z0-9]+/g, '');
    if (!key) continue;
    const same = out.find(o => o.key.includes(key) || key.includes(o.key));
    if (same) { if (!same.labels.includes(d.label)) same.labels.push(d.label); }
    // (de los avisos repetidos del mismo portal, una sola descripción: la más larga)
    else if (!out.some(o => o.labels.includes(d.label))) out.push({ key, text, labels: [d.label] });
  }
  return out;
}

// Los avisos repetidos (mismo portal, inmobiliaria, precio y estado) van en una sola fila: los demás, como enlaces
function sourceRows(det) {
  const rows = new Map();
  for (const d of det) {
    const key = [d.label, fold(d.publisher || ''), d.price, d.currency, d.active].join('|');
    if (rows.has(key)) rows.get(key).more.push(d);
    else rows.set(key, { d, more: [] });
  }
  return [...rows.values()];
}

// Las fotos en grande: una tira que se desliza con el dedo, con las flechas o con los botones. Se abre desde la foto que se
// tocó y, al cerrar, vuelve a la que se estaba mirando.
function lightbox(i) {
  const fotos = detailHTML.photos || [], n = fotos.length;
  if (!n) return;
  let k = i, yendo = 0;  // la que se ve o, si se está yendo con un botón (hasta cuándo se le espera), a cuál
  const el = document.createElement('dialog');
  el.className = 'lightbox';
  el.setAttribute('aria-label', 'Fotos');
  el.innerHTML = `<div class="lb-tira">${fotos.map((p, f) => `<div class="lb-foto"><img ${srcGrande(p)} alt="Foto ${f + 1} de ${n}"${Math.abs(f - i) > 1 ? ' loading="lazy"' : ''}></div>`).join('')}</div>
    ${n > 1 ? '<button class="lb-prev" aria-label="Foto anterior">‹</button><button class="lb-next" aria-label="Foto siguiente">›</button><span class="lb-n" role="status"></span>' : ''}
    <button class="lb-close" autofocus>Cerrar</button>`;
  const tira = $('.lb-tira', el), contar = () => { if (n > 1) $('.lb-n', el).textContent = `${k + 1} de ${n}`; };
  const ir = (a, behavior = desplazar()) => {
    k = a;
    yendo = performance.now() + 700;
    contar();
    tira.scrollTo({ left: a * tira.clientWidth, behavior });
  };
  const pasar = d => { const a = (k + d + n) % n; ir(a, Math.abs(a - k) === 1 ? undefined : 'instant'); };  // (de la última a la primera, de una vez)
  const chica = f => $(`.d-fotos [data-lb="${f}"] img`), aLaVista = img => (img && seVe(img) ? img : null);
  const cerrar = () => {
    if (!el.open) return;
    pasarConFoto($$('.lb-foto img', el)[k], () => {
      el.close();
      const tiraChica = $('.d-fotos');  // en el celular, la galería queda en la misma foto
      if (tiraChica && enCelular.matches) tiraChica.scrollLeft = k * tiraChica.clientWidth;
    }, () => aLaVista(chica(k)), true);
  };
  // cuando se queda quieta: cuál quedó
  const mirar = debounce(() => {
    const aca = tira.scrollLeft / tira.clientWidth;
    if (!el.open) return;
    if (performance.now() < yendo && Math.abs(aca - k) > 0.05) { mirar(); return; }  // (todavía no llegó)
    k = Math.round(aca);
    contar();
    if (yendo) tira.scrollTo({ left: k * tira.clientWidth, behavior: 'instant' });  // (varios toques seguidos la dejaban corrida)
    yendo = 0;
  }, 120);
  for (const ev of ['pointerdown', 'wheel']) tira.addEventListener(ev, () => { yendo = 0; }, { passive: true });
  tira.addEventListener('scroll', mirar);
  el.addEventListener('click', e => {
    if (e.target.matches('.lb-prev')) pasar(-1);
    else if (e.target.matches('.lb-next')) pasar(1);
    else if (!e.target.matches('img')) cerrar();
  });
  el.addEventListener('cancel', e => { e.preventDefault(); cerrar(); });  // Escape, o Atrás en el celular
  el.addEventListener('close', () => { el.remove(); arreglarGaleria(); });
  pasarConFoto(aLaVista(chica(i)), () => { document.body.append(el); el.showModal(); ir(i, 'instant'); }, () => $$('.lb-foto img', el)[i], true);
}

// ----------------------------------------------------------------------------
// Cómo viene el m² de su barrio (series.js)
// ----------------------------------------------------------------------------
function evSegOf(x) {
  if (!x.am) return null;
  const amb = Math.min(3, x.am);
  return `${amb}${x.an === 0 || enObra(x) ? 'e' : 'u'}`;
}

// "En Palermo, el m² de los departamentos usados de 2 ambientes subió 2 % en un año y 3 % en cinco (USD 3.118 en el…)"
function evTrendHTML(x) {
  const seg = evSegOf(x), ser = evSeries(seg || ''), st = ser && x.b ? evStats(ser.barrios[x.b]) : null;
  // (sin datos en los últimos dos años no se compara con un promedio viejo)
  if (!st || ser.trimestres.length - 1 - st.i >= 8) return '';
  const dir = p => (p == null ? null : Math.abs(p) < 0.5 ? 0 : Math.sign(p));  // mismo redondeo que la tabla
  const verb = p => (dir(p) ? `${p > 0 ? 'subió' : 'bajó'} ${Math.abs(Math.round(p))} %` : 'casi no cambió');
  const cambios = [];
  if (st.y1 != null) cambios.push(`${verb(st.y1)} en un año`);
  if (st.y5 != null) {
    const igual = st.y1 != null && dir(st.y1) && dir(st.y1) === dir(st.y5);
    cambios.push(igual ? `${Math.abs(Math.round(st.y5))} % en cinco` : `${verb(st.y5)} en cinco años`);
  }
  if (!cambios.length) return '';
  return `En ${esc(x.b)}, el m² de los departamentos ${esc(evSegName(seg))}${x.am > 3 ? ' (la serie más parecida)' : ''} ${cambios.join(' y ')}.`;
}

async function fillTrend(x) {
  await loadEvol();
  const el = $('#dTrend');
  if (!el || S.selected !== x.id) return;
  el.innerHTML = evTrendHTML(x);
  el.hidden = !el.innerHTML;
}
