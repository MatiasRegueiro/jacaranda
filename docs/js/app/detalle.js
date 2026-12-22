'use strict';

// El detalle de un departamento.

// ----------------------------------------------------------------------------
// Detalle
// ----------------------------------------------------------------------------
async function openDetail(id) {
  const x = S.byId.get(id);
  if (!x) return;
  selectItem(id);
  markSeen(x);
  const body = $('#drawerBody');
  body.innerHTML = `${CLOSE_BTN}<div class="d-body"><p>Cargando…</p></div>`;
  $('#drawer').classList.add('open');
  $('#drawer').setAttribute('aria-hidden', 'false');
  $('#drawerBg').hidden = false;
  irA('depto', { id }, { reemplazar: rutaDe().vista === 'depto' });  // su dirección: /depto/?id=… (rutas.js)
  let det = [];
  try { det = await J().ficha(id); } catch (e) { /* se muestra lo que hay en la lista */ }
  if (S.selected !== id) return;
  body.innerHTML = detailHTML(x, det);
  initDetailMap(x);
  fillTrend(x);  // el m² del barrio en el tiempo (se baja una sola vez)
  if (S.map && hasSpot(x) && S.state.view !== 'list') S.map.panTo([x.la, x.lo]);
}

// Para Google Maps: el punto exacto o, si se ubicó por la dirección, la dirección (Google la ubica mejor)
const gmapsQuery = x => (x.ca && x.a && /\d/.test(x.a)
  ? encodeURIComponent(`${x.a}, ${isPartido(x.b) ? `${x.zo || x.b}, Buenos Aires` : 'CABA'}`)
  : `${Number(x.la)},${Number(x.lo)}`);

// Mapa chico de la zona dentro del detalle
function initDetailMap(x) {
  if (S.dmap) { S.dmap.remove(); S.dmap = null; }
  const el = $('#dMap');
  if (!el || !window.L) return;
  S.dmap = L.map(el, { scrollWheelZoom: false }).setView([x.la, x.lo], 16);
  const base = streetLayer().addTo(S.dmap);
  // si OpenStreetMap no responde (y el mapa grande todavía no se dio cuenta), el de Esri
  let ok = 0, bad = 0;
  base.on('tileload', () => { ok++; });
  base.on('tileerror', () => {
    if (++bad !== 3 || ok || !S.dmap) return;
    S.dmap.removeLayer(base);
    esriLayer('World_Street_Map').addTo(S.dmap);
  });
  // ubicado por la dirección: suele quedar a menos de 200 m del lugar real
  if (x.ca) L.circle([x.la, x.lo], { radius: 200, color: pal().hot, weight: 1.5, fillOpacity: 0.08, interactive: false }).addTo(S.dmap);
  L.circleMarker([x.la, x.lo], { radius: 8, color: pal().ring, weight: 2.5, fillColor: pal().hot, fillOpacity: 1 }).addTo(S.dmap);
  setTimeout(() => S.dmap && S.dmap.invalidateSize(), 260);  // el panel termina de abrirse
}

// El easter egg: los jacarandás de la Ciudad en el mapa (se prende y se apaga desde el detalle)
async function toggleJacarandas(id) {
  S.jacaLayer ||= L.layerGroup();
  if (S.map.hasLayer(S.jacaLayer)) { S.map.removeLayer(S.jacaLayer); toast('Listo, sin jacarandás.'); return; }
  if (!S.jacaLayer.getLayers().length) {
    try {
      const pts = await J().jacarandas();
      pts.forEach(([lo, la]) => L.circleMarker([la, lo], { pane: 'env', radius: 3, stroke: false, fillColor: '#8e5bd6', fillOpacity: 0.8, interactive: false }).addTo(S.jacaLayer));
    } catch (e) {
      toast(`No se pudieron cargar los jacarandás: ${e.message}`, 5000);
      return;
    }
  }
  S.jacaLayer.addTo(S.map);
  toast(`${fmt(S.jacaLayer.getLayers().length)} jacarandás en las veredas y plazas de la Ciudad (censo de arbolado 2017-2018). Para sacarlos, tocá de nuevo “Ver los jacarandás”.`, 7000);
  showOnMap(id);
}

// Cierra el detalle y muestra el departamento en el mapa grande
function showOnMap(id) {
  const x = S.byId.get(id);
  if (!x || !hasSpot(x) || !S.map) return;
  closeDetail();
  if (S.state.view === 'list') {
    S.state.view = innerWidth > 1200 ? 'split' : 'map';
    applyView();
    saveState();
  }
  setTimeout(() => {
    S.map.invalidateSize();
    S.map.setView([x.la, x.lo], 17);
    selectItem(id, true);
    openPointPopup(x);
  }, 120);
}
window.openDetail = openDetail;

const CLOSE_BTN = '<div class="drawer-top"><button class="ghost small drawer-close" id="drawerClose">Cerrar</button></div>';

// Deja de marcar en rojo el departamento que se estaba mirando
function clearSelection() {
  const prev = S.selected;
  S.selected = null;
  if (!prev) return;
  updateHot();
  $(`.card[data-id="${CSS.escape(prev)}"]`)?.classList.remove('sel');
}

function closeDetail() {
  clearSelection();
  if (S.dmap) { S.dmap.remove(); S.dmap = null; }
  $('#drawer').classList.remove('open');
  $('#drawer').setAttribute('aria-hidden', 'true');
  $('#drawerBg').hidden = true;
  salirDe('depto');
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
    const text = String(d.description || '').replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim();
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

function detailHTML(x, det) {
  const mk = markFor(x);
  const photos = [], keys = new Set();
  for (const p of [...det.flatMap(d => d.photos || []), ...(x.ph || [])]) {
    if (!safeImg(p) || keys.has(photoKey(p))) continue;
    keys.add(photoKey(p));
    photos.push(p);
  }
  detailHTML.photos = photos;
  const descs = descriptions(det);
  // Cada dato de la grilla; html: true cuando el valor ya viene armado
  const row = (k, v, html = false) => (v == null || v === '' ? '' : `<div><dt>${k}</dt><dd>${html ? v : esc(v)}</dd></div>`);
  const antig = enObra(x) ? esc(x.eo) : x.an == null ? '<span class="dim">Sin dato</span>'
    : x.an === 0 ? 'A estrenar' + (pozoDudoso(x) ? ' <em class="obra-q">¿en pozo?</em>' : '') : `${x.an} año${x.an === 1 ? '' : 's'}`;
  const sameZone = !x.zo || fold(x.zo) === fold(x.b);
  const groups = {};
  const multi = new Set(det.map(d => d.label)).size > 1;
  for (const f of S.meta.features) {
    const v = x.f[f.key];
    if (v == null) continue;
    // Qué dice cada portal (el mismo departamento puede estar en varios y no todos cargan lo mismo)
    const says = { 1: [], 2: [], '-1': [] };
    const featOf = d => (d.features || {})[f.key];
    // (sin repetir el portal: puede tener el mismo departamento en dos avisos)
    for (const d of det) { const fv = featOf(d); if (fv != null && says[fv] && !says[fv].includes(d.label)) says[fv].push(d.label); }
    const silent = [...new Set(det.filter(d => featOf(d) == null).map(d => d.label))].filter(l => !says[1].includes(l) && !says[2].includes(l));
    const parts = [];
    if (says[1].length) parts.push(`Lo dice ${listY(says[1])}`);
    if (says[2].length) parts.push(`Lo menciona la descripción en ${listY(says[2])}`);
    if (says['-1'].length) parts.push(`${listY(says['-1'])} dice que no`);
    if (multi && silent.length) parts.push(`${listY(silent)} no lo ${silent.length > 1 ? 'mencionan' : 'menciona'}`);
    const cls = v === 3 ? 'conf' : v === 1 ? 'ok' : v === 2 ? 'ok desc' : 'miss';
    const who = multi && v !== -1 && (silent.length || says['-1'].length) ? ` <small>${esc(v === 3 ? 'dudoso' : [...says[1], ...says[2]].join(', '))}</small>` : '';
    (groups[f.group] ||= []).push(`<span class="${cls}" title="${esc(parts.join('. ') + '.')}">${esc(f.label)}${who}</span>`);
  }
  const histMap = new Map();
  for (const d of det) {
    if ((d.history || []).length < 2) continue;
    const key = JSON.stringify(d.history.map(h => [h.day, h.price]));
    const same = histMap.get(key);
    if (!same) histMap.set(key, { label: d.label, h: d.history });
    else if (!same.label.split(', ').includes(d.label)) same.label += ', ' + d.label;
  }
  const hist = [...histMap.values()];
  const pubDate = det.map(d => d.published_at).filter(Boolean).sort()[0];
  // los datos sueltos de cada portal, sin repetir (avisos repetidos) ni vacíos
  const raw = [];
  for (const d of det) {
    const text = (d.raw_features || []).join(' · ');
    if (text && !raw.some(r => r.label === d.label && r.text === text)) raw.push({ label: d.label, text });
  }
  return `${CLOSE_BTN}
    ${photos.length ? `<div class="d-gallery n${Math.min(photos.length, 3)}">${photos.slice(0, 3).map((p, i) => `<img src="${esc(safeImg(p))}" alt="Foto ${i + 1}" data-lb="${i}" referrerpolicy="no-referrer">`).join('')}
      ${photos.length > 1 ? `<button class="d-allph" data-lb="0">Ver las ${photos.length} fotos</button>` : ''}</div>` : ''}
    <div class="d-body">
      <div class="d-head">
        ${x.ev ? `<div class="d-alert${x.ev === 'Vendido' ? ' sold' : ''}"><b>${x.ev === 'Vendido' ? 'Dice que está vendido' : 'Dice que está reservado'}</b>, aunque el aviso sigue publicado. Antes de ir, preguntá si sigue disponible.</div>` : ''}
        <div class="line1"><span class="price">${priceHTML(x)}</span>${x.m2 ? `<span class="m2">USD ${fmt(x.m2)}/m²</span>` : ''}${x.ex ? `<span class="exp">+ $ ${fmt(x.ex)} de expensas</span>` : ''}</div>
        ${priceNote(x)}
        ${priceScaleHTML(x)}
        ${totalPrice(x) ? `<div class="d-total">Con los gastos de compra necesitás alrededor de <b>USD ${fmt(x.p + calcGastos(x.p, gastosParams(), whereOf(x)).total)}</b>. <button class="link" data-calc="${x.p}|${whereOf(x)}">Ver el cálculo</button> · <button class="link" data-credito="${x.p}|${x.st || x.sc || ''}|${whereOf(x)}">Simular un crédito</button></div>` : ''}
        <h2>${esc(tidy(x.t))}</h2>
        <div class="place">${placeHTML(x)} <span>${esc(tidy(x.a))}</span></div>
      </div>
      ${detailActions(x)}
      ${pozoDudoso(x) ? `<div class="d-sec d-odd"><h3>¿Está terminado?</h3><p>El aviso dice “a estrenar”, pero la descripción dice: <b>«${esc(x.ob)}»</b>.
        Puede estar en pozo o en construcción: confirmalo con la inmobiliaria.</p></div>` : ''}
      ${x.gn ? `<div class="d-sec d-odd"><h3>Ya no está publicado</h3><p>Dejó de aparecer en los portales${x.gn !== '?' ? ` el ${dmy(x.gn)}` : ''}: se vendió, se reservó o lo sacaron. Queda acá porque es uno de tus favoritos.</p></div>` : ''}
      ${x._q.length ? `<div class="d-sec d-odd"><h3>Datos para revisar</h3><ul>${x._q.map(t => `<li>${esc(t)}</li>`).join('')}</ul>
        <p class="hint">Pueden ser errores de carga o cosas que el aviso no aclara. Confirmalos con la inmobiliaria antes de decidir.</p></div>` : ''}
      <div class="d-sec"><h3>Mis notas</h3><textarea id="noteBox" data-id="${esc(x.id)}" placeholder="Ej: llamar a la inmobiliaria, expensas incluyen agua, visitar el sábado…">${esc(mk.note || '')}</textarea></div>
      <dl class="d-grid">
        ${row('Ambientes', x.am === 1 ? (x.do > 0 ? 'Monoambiente dividido' : 'Monoambiente') : x.am)}${row('Dormitorios', x.am === 1 && !x.do ? null : x.do)}
        ${row('Baños', x.ba)}${row('Toilettes', x.to)}${row('Cocheras', x.co)}
        ${row('Sup. cubierta', x.sc ? fmt(x.sc) + ' m²' : null)}${row('Sup. total', x.st ? fmt(x.st) + ' m²' : null)}
        ${row('Antigüedad', antig, true)}${row('Posesión', x.po)}
        ${row('Tipo', x.su && !['Estándar', 'Monoambiente'].includes(x.su) ? x.su : null)}${row('Disposición', x.di)}${row('Orientación', x.or ? ORIENT[x.or] : null)}
        ${isPartido(x.b) ? row('Partido', x.b) + row('Localidad según el aviso', sameZone ? null : x.zo) : row('Barrio', x.b) + row('Comuna', x.cm) + row('Zona según el aviso', sameZone ? null : x.zo)}
        ${row('Publicado', pubDate ? dmy(pubDate) : null)}${row('Lo vimos por primera vez', dmy(x.fs))}
      </dl>
      ${envSection(x)}
      ${x._c ? `<div class="d-sec"><h3>Comparado con parecidos</h3>${isDeal(x) ? `<div class="deal">${dealLabel(x)}</div>` : ''}<p class="d-cmp">${esc(dealText(x))}</p>
        <div class="row-btns"><button class="ghost small" data-sim>Ver los ${fmt(x._c.n)} parecidos</button></div>
        <p class="hint">Se compara el precio por m² con los avisos que bajó Jacarandá (dentro del rango de precios de la búsqueda), sin contar los que tienen datos para revisar.</p></div>` : ''}
      <div class="d-sec" id="dTrend" hidden></div>
      <div class="d-sec"><h3>Ubicación</h3>
        ${hasSpot(x) ? `<div class="d-map" id="dMap" aria-label="Mapa de la zona"></div>
          <div class="row-btns d-map-btns"><button class="ghost small" data-onmap>Ver en el mapa grande</button>
          <a class="ghost small" href="https://www.google.com/maps/search/?api=1&amp;query=${gmapsQuery(x)}" target="_blank" rel="noopener noreferrer">Abrir en Google Maps</a></div>
          ${x.ca ? '<p class="hint">Ubicación aproximada: el aviso no trae el punto exacto y se ubicó por la dirección.</p>' : ''}`
        : `<p class="hint">Sin ubicación en el mapa: el aviso no la trae (o la que trae está mal)${x.a ? ' y todavía no se pudo ubicar por la dirección. Se reintenta solo' : ''}.</p>`}
      </div>
      <div class="d-sec"><h3>Dónde está publicado</h3><div class="d-src">
        ${sourceRows(det).map(({ d, more }) => `<a href="${esc(listingUrl(d.url))}" target="_blank" rel="noopener noreferrer"${d.active ? '' : ' class="gone" title="Este aviso ya no está publicado"'}><span>${esc(d.label)}${d.publisher ? ` · ${esc(tidy(d.publisher, true))}` : ''}${d.active ? '' : ' · ya no está'}</span><span class="p">${d.price ? `${d.currency === 'USD' ? 'USD' : '$'} ${fmt(d.price)}` : ''}</span></a>
          ${more.length ? `<div class="d-src-more">La inmobiliaria lo publicó ${more.length + 1} veces en ${esc(d.label)}: ${more.map((m, i) => `<a href="${esc(listingUrl(m.url))}" target="_blank" rel="noopener noreferrer">aviso ${i + 2}</a>`).join(' · ')}</div>` : ''}`).join('')
          || x.s.map((s, i) => `<a href="${esc(listingUrl(s[1]))}" target="_blank" rel="noopener noreferrer"><span>${esc(srcNames(x)[i])}</span><span class="p">${s[2] ? `${s[3] === 'USD' ? 'USD' : '$'} ${fmt(s[2])}` : ''}</span></a>`).join('')}
      </div></div>
      ${hist.length ? `<div class="d-sec hist"><h3>Historial de precio</h3>${hist.map(h => `<div class="lab">${esc(h.label)}</div>${histSVG(h.h)}`).join('')}</div>` : ''}
      ${Object.keys(groups).length ? `<div class="d-sec"><h3>Características</h3>${Object.entries(groups).map(([g, l]) => `<div class="featgroup-title">${esc(g)}</div><div class="fl">${l.join('')}</div>`).join('')}
        <p class="hint">Con borde punteado: mencionado solo en la descripción. Tachado: la descripción dice que no.${multi ? ' Si está en varios portales, al lado figura cuál lo dice (pasá el mouse para ver el detalle); “dudoso”: un portal dice que sí y otro que no.' : ''}</p></div>` : ''}
      <div class="d-sec"><h3>Descripción</h3>${descs.length > 1 ? `<p class="hint">Según ${esc(listY(descs[0].labels))}.</p>` : ''}<div class="d-desc">${esc(descs[0]?.text) || '<span class="dim">El aviso no tiene descripción.</span>'}</div>
        ${descs.slice(1).map(d => `<details class="d-more"><summary>Ver la descripción de ${esc(listY(d.labels))}</summary><div class="d-desc">${esc(d.text)}</div></details>`).join('')}</div>
      ${raw.length ? `<details class="d-sec"><summary>Datos tal como los publica cada portal</summary>${raw.map(r => `<p><b>${esc(r.label)}:</b> ${esc(r.text)}</p>`).join('')}</details>` : ''}
    </div>`;
}

function lightbox(i) {
  const photos = detailHTML.photos || [];
  if (!photos.length) return;
  let k = i;
  const el = document.createElement('div');
  el.className = 'lightbox';
  const many = photos.length > 1;
  const draw = () => {
    el.innerHTML = `<img src="${esc(safeImg(photos[k]))}" alt="Foto ${k + 1} de ${photos.length}" referrerpolicy="no-referrer">
      ${many ? `<button class="lb-prev" aria-label="Foto anterior">‹</button><button class="lb-next" aria-label="Foto siguiente">›</button><span class="lb-n">${k + 1} de ${photos.length}</span>` : ''}
      <button class="lb-close">Cerrar</button>`;
  };
  draw();
  el.addEventListener('click', e => {
    if (e.target.matches('.lb-prev')) { k = (k - 1 + photos.length) % photos.length; draw(); }
    else if (e.target.matches('.lb-next')) { k = (k + 1) % photos.length; draw(); }
    else if (!e.target.matches('img')) el.remove();
  });
  document.body.appendChild(el);
}

// ----------------------------------------------------------------------------
// Cómo viene el m² de su barrio (series.js)
// ----------------------------------------------------------------------------
function evSegOf(x) {
  if (!x.am) return null;
  const amb = Math.min(3, x.am);
  return `${amb}${x.an === 0 || enObra(x) ? 'e' : 'u'}`;
}

function evTrendHTML(x) {
  const seg = evSegOf(x), ser = evSeries(seg || '');
  if (!seg || !ser || !x.b) return '';
  const st = evStats(ser.barrios[x.b]);
  if (!st) return '';
  const q = ser.trimestres[st.i];
  const src = `<p><a href="/precios/evolucion/?${new URLSearchParams({ barrio: x.b, serie: seg })}">Ver la evolución en un gráfico</a></p>
    <p class="hint">Fuente: Instituto de Estadística y Censos de la Ciudad (promedio de los precios publicados).</p>`;
  // Sin datos en los últimos dos años (pocos avisos): no se compara con un promedio viejo
  if (ser.trimestres.length - 1 - st.i >= 8) {
    return `<h3>El m² del barrio en el tiempo</h3>
      <p>El instituto no tiene datos recientes del m² de los departamentos ${esc(evSegName(seg))} en ${esc(x.b)}: el último es del ${qName(q)} (USD ${fmt(st.v)}) y después hubo pocos avisos para calcularlo.</p>${src}`;
  }
  const dir = p => (p == null ? null : Math.abs(p) < 0.5 ? 0 : Math.sign(p));  // mismo redondeo que la tabla
  const verb = p => (dir(p) ? `${p > 0 ? 'subió' : 'bajó'} ${Math.abs(Math.round(p))} %` : 'casi no cambió');
  const changes = [];
  if (st.y1 != null) changes.push(`${verb(st.y1)} en un año`);
  if (st.y5 != null) {
    const same = st.y1 != null && dir(st.y1) && dir(st.y1) === dir(st.y5);  // "subió 2 % en un año y 3 % en cinco"
    changes.push(same ? `${Math.abs(Math.round(st.y5))} % en cinco` : `${verb(st.y5)} en cinco años`);
  }
  const own = totalPrice(x) && x.sc ? totalPrice(x) / x.sc : null;
  const diff = own ? evPct(own, st.v) : null;
  return `<h3>El m² del barrio en el tiempo</h3>
    <p>En ${esc(x.b)}, el m² de los departamentos ${esc(evSegName(seg))}${x.am > 3 ? ' (la serie más parecida)' : ''} se publicaba a <b>USD ${fmt(st.v)}</b> en el ${qName(q)}${ser.provisorios?.includes(q) ? ' (dato provisorio)' : ''}${changes.length ? `: ${changes.join(' y ')}` : ''}.
      ${diff != null ? `Este departamento pide USD ${fmt(own)} por m² cubierto, ${Math.abs(diff) < 3 ? 'parecido al promedio' : `un ${Math.abs(Math.round(diff))} % ${diff > 0 ? 'más' : 'menos'} que el promedio`}.` : ''}</p>
    ${src}`;
}

async function fillTrend(x) {
  await loadEvol();
  const el = $('#dTrend');
  if (!el || S.selected !== x.id) return;
  const html = evTrendHTML(x);
  if (html) { el.innerHTML = html; el.hidden = false; }
}
