'use strict';

// Los filtros puestos, en palabras: de acá salen los números y los resúmenes de la ventana de filtros, el renglón de arriba
// de la lista y los nombres de Mis filtros.

// ----------------------------------------------------------------------------
// Rangos y listas en palabras
// ----------------------------------------------------------------------------
const rangeTxt = (min, max, unit = '', pre = '') => (min != null && max != null ? (min === max ? `${pre}${fmt(min)}${unit}` : `${pre}${fmt(min)} a ${fmt(max)}${unit}`)
  : min != null ? `${pre}${fmt(min)}${unit} o más` : max != null ? `hasta ${pre}${fmt(max)}${unit}` : '');
const entregaRango = ({ entrega: { min, max } }) => (min == null && max == null ? '' : max == null ? `desde ${mesAnio(min)}` : min == null ? `hasta ${mesAnio(max)}`
  : min === max ? mesAnio(min) : `${mesAnio(min)} a ${mesAnio(max)}`);
// La antigüedad elegida: "hasta 10 años o en construcción con entrega hasta 03/2027". Con una fecha, "en obra" son todos
// los que no están terminados
function antigTxt(st) {
  const si = v => st.tri[`an:${v}`] === 2, anios = rangeTxt(st.antig.min, st.antig.max, ' años'), entrega = entregaRango(st), [pozo, obra, parece] = ANT_OBRA;
  const partes = [anios, ...ANT_ANIOS.filter(si).map(v => v.toLowerCase())].filter(Boolean), juntos = si(pozo) && si(obra);
  const enObras = [...(juntos ? ['en obra'] : [pozo, obra].filter(si).map(lower1)), ...(si(parece) && !(juntos && entrega) ? ['parece pozo'] : [])].join(' o ');
  if (enObras) partes.push(enObras + (entrega ? ` con entrega ${entrega}` : ''));
  return partes.length > 1 ? `${partes.slice(0, -1).join(', ')} o ${partes.at(-1)}` : partes.join('');
}
const priceTxt = st => rangeTxt(st.price.min || null, st.price.max || null, '', 'USD ');
const pubTxt = st => (st.pubFrom ? `desde el ${dmy(st.pubFrom)}` : st.pub ? (PUB_OPTS.find(([v]) => v === st.pub)?.[1] || `últimos ${st.pub} días`).toLowerCase() : '');
const listTxt = (a, n = 3) => (a.length > n ? `${a.slice(0, n).join(', ')} y ${a.length - n} más` : listY(a));
const conMayuscula = t => t && t[0].toUpperCase() + t.slice(1);

// ----------------------------------------------------------------------------
// Uno por uno: { grupo, texto (suelto), corto (adentro de su sección), quitar } y, si es una opción de tres estados, s (2
// obligatoria, 1 deseable, -1 excluida). grupo: su sección de los filtros; atajos (los de arriba de la lista), mapa o texto
// ----------------------------------------------------------------------------
const UNIDAD = { am: ' amb.', do: ' dorm.', ba: ' baños', co: ' cocheras' };

function filtrosPuestos(st = S.state) {
  const puestos = [], vacio = () => ({ min: null, max: null });
  const poner = (grupo, texto, corto, quitar) => puestos.push({ grupo, texto, corto, quitar });
  const precio = priceTxt(st), entrega = entregaRango(st), publicado = pubTxt(st), delitos = lower1(CRIME_OPTS.find(([v]) => v === st.maxCrime)?.[1] || '');
  if (precio) poner('precio', conMayuscula(precio), precio, () => { st.price = vacio(); });
  if (st.m2max) poner('precio', `Hasta USD ${fmt(st.m2max)}/m²`, `hasta USD ${fmt(st.m2max)}/m²`, () => { st.m2max = null; });
  if (st.expmax) poner('precio', `Expensas hasta $ ${fmt(st.expmax)}`, `expensas hasta $ ${fmt(st.expmax)}`, () => { st.expmax = null; });
  if (st.noPrice !== 'show') poner('precio', st.noPrice === 'hide' ? 'Sin los que no dicen el precio' : 'Solo los que no dicen el precio', st.noPrice === 'hide' ? 'sin “a consultar”' : 'solo “a consultar”', () => { st.noPrice = 'show'; });
  if (st.near) poner('barrios', `A menos de ${fmtDist(st.near.r)} de ${st.near.label}`, `a menos de ${fmtDist(st.near.r)} de ${st.near.label}`, () => { st.near = null; renderNear(); });
  if (st.zona) poner('barrios', 'En la zona que dibujaste', 'en la zona que dibujaste', () => { st.zona = null; dibujarZona(); });
  for (const [k, { label }] of Object.entries(RANGES)) {
    const { min, max } = st.rng[k];
    if (min != null || max != null) poner('tamano', `${label}: ${rangeTxt(min, max)}`, rangeTxt(min, max, max === 1 ? UNIDAD[k].replace(/s$/, '') : UNIDAD[k]), () => { st.rng[k] = vacio(); });
  }
  for (const [k, que, corta] of [['supc', 'cubierta', 'cub.'], ['supt', 'total', 'tot.']]) {
    const { min, max } = st[k];
    if (min || max) poner('tamano', `Superficie ${que}: ${rangeTxt(min || null, max || null, ' m²')}`, rangeTxt(min || null, max || null, ` m² ${corta}`), () => { st[k] = vacio(); });
  }
  if (st.antig.min != null || st.antig.max != null) {
    const anios = rangeTxt(st.antig.min, st.antig.max, ' años');
    poner('antig', `Antigüedad: ${anios}`, anios, () => { st.antig = vacio(); });
  }
  if (entrega) poner('antig', `Entrega: ${entrega}`, `entrega ${entrega}`, () => { st.entrega = vacio(); });
  if (st.maxNoise) poner('entorno', `Ruido de día: menos de ${st.maxNoise} dBA`, `ruido de día menor a ${st.maxNoise} dBA`, () => { st.maxNoise = null; });
  if (st.noBoliche) poner('entorno', 'Sin boliches cerca', 'sin boliches cerca', () => { st.noBoliche = false; });
  if (st.maxCrime) poner('entorno', `Robos y hurtos: ${delitos}`, `${delitos} robos`, () => { st.maxCrime = null; });
  if (st.avoidFlood) poner('entorno', 'Sin zonas inundables', 'sin zonas inundables', () => { st.avoidFlood = false; });
  if (publicado) poner('pub', `Publicados: ${publicado}`, publicado, () => { st.pubFrom = null; st.pub = 0; });
  if (st.sold !== 'show') { const t = st.sold === 'hide' ? 'sin reservados ni vendidos' : 'solo reservados o vendidos'; poner('pub', conMayuscula(t), t, () => { st.sold = 'show'; }); }
  if (st.marks !== 'all') { const t = lower1(MARK_OPTS.find(([v]) => v === st.marks)?.[1] || st.marks); poner('avanzado', `Mostrando: ${t}`, t, () => { st.marks = 'all'; }); }
  if (!st.hideDiscarded) poner('avanzado', 'Con los que descartaste', 'con los descartados', () => { st.hideDiscarded = true; });
  if (st.hideOdd) poner('avanzado', 'Sin los que tienen datos para revisar', 'sin datos para revisar', () => { st.hideOdd = false; });
  if (st.unknown) poner('avanzado', 'Con los que no informan un dato obligatorio', 'incluye los sin dato', () => { st.unknown = false; });
  if (!st.useDesc) poner('avanzado', 'Sin contar lo que solo dice la descripción', 'sin contar la descripción', () => { st.useDesc = true; });
  for (const q of QUICK) if (q.on(st)) poner('atajos', q.label, lower1(q.label), () => q.set(st, false));
  if (st.inBounds) { const t = `solo lo que se ve en el mapa${mapShown() ? '' : ' (no filtra: el mapa está oculto)'}`; poner('mapa', conMayuscula(t), t, () => { st.inBounds = false; $('#inBounds').checked = false; }); }
  if (st.q) poner('texto', `Dice “${st.q}”`, `dice “${st.q}”`, () => { st.q = ''; $('#q').value = ''; S.searchIds = null; });
  for (const [k, s] of Object.entries(st.tri)) {
    if (!s) continue;
    const i = k.indexOf(':'), dim = k.slice(0, i), v = k.slice(i + 1), d = DIMS[dim];
    const grupo = v === 'apto_credito' ? 'precio' : dim === 'f' ? 'caract' : d?.group || 'caract';
    const corto = dim === 'f' ? featLabel(v) : d?.fmt ? d.fmt(v) : v, texto = d?.active ? d.active(v) : dim === 'f' || dim === 'cm' ? corto : `${dim === 'b' && isPartido(v) ? 'Partido' : d?.label}: ${corto}`;
    puestos.push({ grupo, texto: `${{ 1: 'Deseable. ', '-1': 'Excluida. ' }[s] || ''}${texto}`, corto, s, quitar: () => { delete st.tri[k]; } });
  }
  return puestos;
}

// Los de una sección ('*': todos)
const puestosEn = grupo => filtrosPuestos().filter(p => grupo === '*' || p.grupo === grupo);

// Lo elegido en una sección, en pocas palabras: "Palermo, Belgrano y 2 más · suman: Recoleta · sin Retiro"
function groupSummary(id, puestos = filtrosPuestos()) {
  const suyos = puestos.filter(p => p.grupo === id), sueltos = suyos.filter(p => !p.s).map(p => p.corto), con = s => suyos.filter(p => p.s === s).map(p => p.corto);
  const si = con(2), suman = con(1), no = con(-1), partes = [];
  const opciones = [si.length && listTxt(si), suman.length && `suman: ${listTxt(suman, 2)}`, no.length && `sin ${listTxt(no, 2)}`].filter(Boolean);
  if (id === 'antig' && (sueltos.length || si.length)) partes.push(antigTxt(S.state), ...opciones.slice(si.length ? 1 : 0));
  else if (id === 'entorno' && opciones.length) partes.push(`a menos de ${fmtDist(S.state.cercaR)}: ${opciones.join(', ')}`, ...sueltos);
  else partes.push(...sueltos, ...opciones);
  return conMayuscula(partes.join(' · '));
}

// ----------------------------------------------------------------------------
// En la ventana de filtros: cuántos hay en cada sección, qué dicen y el total en el botón
// ----------------------------------------------------------------------------
function updateBadges() {
  const puestos = filtrosPuestos(), cuantos = g => puestos.filter(p => p.grupo === g).length;
  const numero = (el, n) => {
    el.hidden = !n;
    el.textContent = n;
    el.title = n === 1 ? '1 filtro puesto' : `${n} filtros puestos`;
  };
  for (const b of $$('[data-badge]')) numero(b, cuantos(b.dataset.badge));
  for (const el of $$('[data-sum]')) {
    const t = groupSummary(el.dataset.sum, puestos);
    el.textContent = t || GROUP_HINT[el.dataset.sum] || '';
    el.classList.toggle('on', !!t);
  }
  for (const b of $$('[data-quitar]')) b.hidden = !cuantos(b.dataset.quitar);
  const total = FILTER_GROUPS.reduce((n, [g]) => n + cuantos(g), 0);
  for (const b of $$('.filters-badge')) numero(b, total);
}

// ----------------------------------------------------------------------------
// Arriba de la lista, al lado de los atajos: un solo renglón, con lo elegido en cada sección. Tocarlo abre esa sección; la × la limpia. (Los atajos
// ya se ven prendidos ahí mismo)
// ----------------------------------------------------------------------------
function renderActive() {
  const caja = $('#activeFilters');
  caja.classList.toggle('en-renglon', !S.simView && !S.favView);
  if (S.simView) {
    const ref = S.byId.get(S.simView.of);
    const n = S.simView.ids.size - (S.simView.ids.has(S.simView.of) ? 1 : 0);
    caja.innerHTML = `<div class="fav-banner"><span>Estás viendo los ${fmt(n)} parecidos a ${esc(tidy(ref?.a || ref?.t || 'este departamento'))} (${esc(S.simView.label)}) y a ese, marcado: de más barato a más caro por m², sin tus filtros. <button class="link" data-simexit>Volver a la búsqueda</button></span></div>`;
  } else if (S.favView) {
    const encantan = S.filtered.filter(x => markFor(x).encanta).length;
    caja.innerHTML = `<div class="fav-banner"><span>Estás viendo solo tus favoritos, sin los filtros${S.todosFuera ? ' (hoy ninguno los cumple)' : ''}. <button class="link" data-favexit>Volver a la búsqueda</button></span>${zpFavLine()}
      ${encantan || S.soloEncantan ? `<button class="qchip encantan${S.soloEncantan ? ' on' : ''}" data-encantan aria-pressed="${!!S.soloEncantan}">${icono('corazon')}Solo los que me encantan${S.soloEncantan ? '' : ` (${encantan})`}</button>` : ''}
      ${S.filtered.length ? '<span class="fav-dl">Descargar para comparar: <button class="ghost small" data-export="xlsx" title="Una planilla con todos los datos, para ordenar y filtrar">Excel</button><button class="ghost small" data-export="pdf" title="Una hoja por departamento, con seis fotos, los mismos datos y un casillero para tus notas">PDF</button></span>' : ''}</div>`;
  } else {
    const puestos = filtrosPuestos(), secciones = Object.fromEntries(FILTER_GROUPS);
    const grupos = [...Object.keys(secciones), 'mapa', 'texto'].filter(g => puestos.some(p => p.grupo === g));
    const uno = g => {
      const detalle = puestos.filter(p => p.grupo === g).map(p => p.texto).join('\n'), resumen = esc(groupSummary(g, puestos)), titulo = esc(`${secciones[g] ? `${secciones[g]}:\n` : ''}${detalle}`);
      return `<span class="chip puesto">${secciones[g] ? `<button type="button" class="p-ver" data-acambiar="${g}" title="${titulo}">${resumen}</button>` : `<span class="p-ver" title="${titulo}">${resumen}</span>`}<button type="button" class="p-x" data-aclear="${g}" aria-label="Quitar: ${resumen}" title="Quitar">×</button></span>`;
    };
    actualizar(caja, !grupos.length ? '' : `${grupos.map(uno).join('')}<button type="button" class="link p-mas" data-acambiar hidden></button>${puestos.length > 1 ? '<button type="button" class="link p-todos" data-aclear="*">Quitar todos</button>' : ''}`);
    requestAnimationFrame(acomodarActivos);  // (justo antes de que se vea: así la página se mide una sola vez)
  }
  renderPresetMenu();
}

// Los que no entran en el renglón van en «y 3 más», que abre los filtros
// (también cuando cambia el ancho)
function acomodarActivos() {
  const caja = $('#activeFilters'), mas = $('.p-mas', caja), chips = $$('.puesto', caja);
  if (!mas || !caja.offsetWidth) return;
  mas.hidden = true;
  if (enCelular.matches) { for (const c of chips) c.hidden = false; return; }  // (el renglón se desliza)
  caja.classList.remove('queda-uno');
  for (const c of chips) c.hidden = false;
  for (let quedan = chips.length; quedan > 1 && caja.scrollWidth > caja.clientWidth;) {
    chips[--quedan].hidden = true;
    mas.hidden = false;
    mas.textContent = `y ${chips.length - quedan} más`;
    if (quedan === 1) caja.classList.add('queda-uno');  // (se achica hasta entrar)
  }
}
