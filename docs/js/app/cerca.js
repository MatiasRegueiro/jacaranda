'use strict';

// «Qué hay cerca» en la ficha: el mapa de la zona, con las mismas capas que el grande, y la lista por rubro con los
// metros en línea recta. Tocar un renglón lo marca en el mapa.
// El transporte, las escuelas y la plaza ya vienen con cada departamento (ver cerca.py). Los comercios y la salud salen
// de las teselas del mapa (OpenStreetMap): se leen acá, sin esperar a que el mapa las dibuje.

const CERCA_RADIO = 800;  // metros: unas 8 cuadras
const CERCA_CORTA = 8;    // renglones a la vista; el resto, plegado
// [capa, título, rubros de OpenStreetMap, cuántos se muestran], de lo que más importa a lo que menos
const CERCA_RUBROS = [
  ['compras', 'Supermercado', ['supermarket'], 2], ['salud', 'Farmacia', ['pharmacy'], 2], ['salud', 'Hospital o centro de salud', ['hospital', 'clinic'], 2],
  ['compras', 'Café', ['cafe'], 2], ['compras', 'Panadería', ['bakery'], 1], ['compras', 'Verdulería', ['greengrocer'], 1],
];

// ----------------------------------------------------------------------------
// Leer una tesela vectorial (formato MVT, en Protocol Buffers): solo los puntos de la capa "poi"
// ----------------------------------------------------------------------------
function leerPois(bytes) {
  const texto = new TextDecoder();
  let i = 0;
  const entero = () => { let r = 0, m = 1, b; do { b = bytes[i++]; r += (b & 127) * m; m *= 128; } while (b > 127); return r; };
  // Recorre los campos de un mensaje: fn(número, valor o [desde, hasta])
  const campos = (desde, hasta, fn) => {
    i = desde;
    while (i < hasta) {
      const clave = entero(), tipo = clave & 7;
      let v;
      if (tipo === 0) v = entero();
      else { const largo = tipo === 2 ? entero() : tipo === 5 ? 4 : 8; v = [i, i + largo]; i += largo; }
      const sigue = i;
      fn(clave >>> 3, v);
      i = sigue;
    }
  };
  const cadena = ([a, b]) => texto.decode(bytes.subarray(a, b));
  const enteros = ([a, b]) => { const out = []; for (i = a; i < b;) out.push(entero()); return out; };
  const zigzag = n => (n >>> 1) ^ -(n & 1);
  const pois = [];
  campos(0, bytes.length, (f, capa) => {
    if (f !== 3) return;
    let nombre = '', lado = 4096;
    const claves = [], valores = [], rasgos = [];
    campos(...capa, (g, v) => {
      if (g === 1) nombre = cadena(v);
      else if (g === 2) rasgos.push(v);
      else if (g === 3) claves.push(cadena(v));
      else if (g === 4) { let val = null; campos(...v, (h, w) => { if (h === 1) val = cadena(w); }); valores.push(val); }  // (solo interesan los textos)
      else if (g === 5) lado = v;
    });
    if (nombre !== 'poi') return;
    for (const r of rasgos) {
      let etiquetas = [], geo = [], tipo = 0;
      campos(...r, (h, w) => { if (h === 2) etiquetas = enteros(w); else if (h === 3) tipo = w; else if (h === 4) geo = enteros(w); });
      if (tipo !== 1) continue;
      const p = { x: zigzag(geo[1]) / lado, y: zigzag(geo[2]) / lado };
      for (let k = 0; k < etiquetas.length; k += 2) {
        const c = claves[etiquetas[k]];
        if (c === 'subclass') p.sub = valores[etiquetas[k + 1]];
        else if (c === 'name' || c === 'name:es') p.nombre = valores[etiquetas[k + 1]];
      }
      pois.push(p);
    }
  });
  return pois;
}

const Z_POI = 14;
const aTesela = (lo, la) => { const n = 2 ** Z_POI, r = la * Math.PI / 180; return [(lo + 180) / 360 * n, (1 - Math.asinh(Math.tan(r)) / Math.PI) / 2 * n]; };
const deTesela = (x, y) => { const n = 2 ** Z_POI; return [x / n * 360 - 180, Math.atan(Math.sinh(Math.PI * (1 - 2 * y / n))) * 180 / Math.PI]; };

// Los comercios y demás a menos de `radio` metros: [{ sub, nombre, lo, la, d }], del más cercano al más lejano
async function poisCerca(lo, la, radio = CERCA_RADIO) {
  poisCerca.plantilla ||= fetch(`${TESELAS}/planet`).then(r => r.json()).then(j => j.tiles[0]);
  poisCerca.plantilla.catch(() => { poisCerca.plantilla = null; });
  const plantilla = await poisCerca.plantilla, [o, s, e, n] = cajaDe(circulo(lo, la, radio).geometry.coordinates);
  const [x0, y0] = aTesela(o, n).map(Math.floor), [x1, y1] = aTesela(e, s).map(Math.floor), pedidos = [];
  for (let x = x0; x <= x1; x++) for (let y = y0; y <= y1; y++) {
    pedidos.push(fetch(plantilla.replace('{z}', Z_POI).replace('{x}', x).replace('{y}', y)).then(r => (r.ok ? r.arrayBuffer() : new ArrayBuffer(0)))
      .then(b => leerPois(new Uint8Array(b)).map(p => { const [plo, pla] = deTesela(x + p.x, y + p.y); return { ...p, lo: plo, la: pla, d: distM(la, lo, pla, plo) }; })));
  }
  const vistos = new Set();  // (en los bordes, un comercio está en las dos teselas)
  return (await Promise.all(pedidos)).flat().filter(p => p.d <= radio).sort((a, b) => a.d - b.d)
    .filter(p => { const k = `${p.sub}|${p.nombre}|${p.lo.toFixed(4)}|${p.la.toFixed(4)}`; return !vistos.has(k) && vistos.add(k); });
}

// ----------------------------------------------------------------------------
// La lista. Cada cosa cercana es [texto ya escapado, metros, [lo, la]]; sin lugar, es solo texto
// ----------------------------------------------------------------------------
const renglon = ([texto, d, lugar]) => {
  const dentro = `<span>${texto}</span>${d == null ? '' : `<b>${fmtDist(d)}</b>`}`;
  return `<li>${lugar ? `<button type="button" data-lugar="${lugar[0]},${lugar[1]}">${dentro}</button>` : `<div>${dentro}</div>`}</li>`;
};
// "Farmacia" + "Farmacity" → el rubro y el nombre; "Farmacia" + "Farmacia Charité" → solo el nombre
const conRubro = (rubro, nombre, extra = '') => {
  const n = String(nombre || ''), repite = fold(n).startsWith(fold(rubro));
  return repite ? `${esc(n)}${extra && ` <small>${extra}</small>`}` : `${rubro}${n || extra ? ` <small>${[esc(n), extra].filter(Boolean).join(' ')}</small>` : ''}`;
};

function transporteCerca(x, lineas, paradas) {
  const out = (x.tp || []).slice(0, 4).map(([i, d]) => { const e = station(i); return e && [`${lineDot(e)}${esc(lineName(e))} <small>${esc(e[2])}</small>`, d, [e[4], e[3]]]; }).filter(Boolean);
  if (S.ent?.estaciones?.length && !out.length) out.push(['Ni subte, ni tren, ni Metrobús a menos de 1 km']);
  // las líneas que paran a menos de 400 m, con la parada más cercana (solo la Ciudad informa las líneas)
  const cerca = lineas.map(([la, lo, ls]) => ({ la, lo, ls, d: distM(x.la, x.lo, la, lo) })).filter(p => p.d <= 400).sort((a, b) => a.d - b.d);
  const todas = [...new Set(cerca.flatMap(p => p.ls))].sort((a, b) => a - b);
  if (todas.length) out.push([`Colectivos <small>${todas.join(', ')}</small>`, cerca[0].d, [cerca[0].lo, cerca[0].la]]);
  else if (paradas[0]) out.push([`Parada de colectivo <small>${esc(paradas[0].nombre || '')}</small>`, paradas[0].d, [paradas[0].lo, paradas[0].la]]);
  return out;
}

// La más cercana de cada nivel; si es la misma, en un solo renglón ("Jardín, primaria y secundaria")
function escuelasCerca(x) {
  const niveles = new Map();
  for (const k of Object.keys(NIVEL)) if (x.es?.[k]) niveles.set(x.es[k][0], [...(niveles.get(x.es[k][0]) || []), k]);
  const out = [...niveles].map(([i, ks]) => {
    const e = S.ent?.escuelas?.[i], cuales = listY(ks.map(k => NIVEL[k])).toLowerCase();
    return e && [conRubro(cuales[0].toUpperCase() + cuales.slice(1), e[0], `(${e[2] === 'E' ? 'pública' : 'privada'})`), x.es[ks[0]][1], [e[4], e[3]]];
  }).filter(Boolean);
  return out.length || !S.ent?.escuelas?.length ? out : [['Ninguna escuela a menos de 1 km']];
}

function verdeCerca(x) {
  if (isPartido(x.b) || !S.ent?.verdes?.length) return [];
  const v = x.pv && S.ent.verdes[x.pv[0]];
  if (!v) return [['Ninguna plaza a menos de 1 km']];
  const nombre = v[0] && !v[0].toLowerCase().startsWith(v[1].toLowerCase()) ? `${v[1]} ${v[0]}` : v[0] || v[1];
  return [[esc(nombre) + (x.pv[1] ? '' : ' <small>enfrente o al lado</small>'), x.pv[1] || null]];
}

// Los edificios en construcción de alrededor (solo la Ciudad los informa)
const OBRA_CERCA = 150, OBRA_AL_LADO = 100;  // metros: hasta dónde se cuentan y cuándo va con lo más importante
function obrasCerca(x, obras) {
  if (isPartido(x.b) || !obras.length) return [];
  const hay = obras.map(o => ({ o, d: distM(x.la, x.lo, o[0], o[1]) })).filter(p => p.d <= OBRA_CERCA).sort((a, b) => a.d - b.d);
  return hay.length ? hay.map(({ o, d }) => [`${queObra(o)} <small>${esc(o[6])}${o[2] < 2 ? '' : `: ${o[7] ? 'parada' : OBRA_FASE[o[2]].toLowerCase()}`}</small>`, d, [o[1], o[0]]]) : [[`Ninguna obra a menos de ${OBRA_CERCA} m`]];
}

// Primero, lo más cercano de cada cosa (si no entran todas, las que más importan); todo lo demás, plegado y por rubro
async function llenarCerca(x) {
  const [pois, lineas, enObra] = await Promise.all([poisCerca(x.lo, x.la).catch(() => null), J().colectivos().catch(() => []), J().obras().catch(() => [])]);
  const caja = $('#cercaLista');
  if (!caja || S.selected !== x.id) return;
  const rubros = CERCA_RUBROS.map(([capa, titulo, subs, n]) => ({ capa, hay: (pois || []).filter(p => subs.includes(p.sub)).slice(0, n).map(p => [conRubro(titulo, p.nombre), p.d, [p.lo, p.la]]) }));
  const transporte = transporteCerca(x, lineas, (pois || []).filter(p => p.sub === 'bus_stop')), escuelas = escuelasCerca(x), verde = verdeCerca(x), obras = obrasCerca(x, enObra);
  const grupos = [['transporte', transporte], ['escuelas', escuelas], ['verde', verde], ...['compras', 'salud'].map(c => [c, rubros.filter(r => r.capa === c).flatMap(r => r.hay)]), ['obras', obras]].filter(([, r]) => r.length);
  // (del transporte, la estación más cercana y los colectivos, que van al final)
  const cortos = [...new Set([transporte[0], transporte.at(-1)]), obras[0]?.[1] <= OBRA_AL_LADO && obras[0], escuelas[0], verde[0], ...rubros.map(r => r.hay[0])].filter(Boolean).slice(0, CERCA_CORTA)
    .sort((a, b) => (a[1] ?? Infinity) - (b[1] ?? Infinity));
  const hay = grupos.reduce((n, [, r]) => n + r.length, 0);
  caja.innerHTML = `<ul>${cortos.map(renglon).join('')}</ul>
    ${pois ? '' : '<p class="hint">No se pudieron leer los comercios: probá más tarde.</p>'}
    ${hay > cortos.length ? `<details class="more-b"><summary>Ver todo lo que hay cerca</summary>${grupos.map(([capa, r]) => `<h4>${icono(CAPAS[capa].icono)}${CAPAS[capa].nombre}</h4><ul>${r.map(renglon).join('')}</ul>`).join('')}</details>` : ''}`;
}

// ----------------------------------------------------------------------------
// La zona: el mapa de la ficha (con sus capas, plegadas), lo que hay cerca y cómo es
// ----------------------------------------------------------------------------
function zonaHTML(x) {
  if (!hasSpot(x)) return `<p class="d-texto">Sin ubicación en el mapa: el aviso no la trae (o la que trae está mal)${x.a ? ' y todavía no se pudo ubicar por la dirección. Se reintenta solo' : ''}.</p>`;
  return `<div class="d-zona">
      <div>
        <div class="d-map" id="dMap" role="region" aria-label="Mapa de la zona"></div>
        <div class="d-enlaces"><button type="button" class="link" data-onmap>Ver en el mapa grande</button>
          ${linkCalle(x)}
          <a class="link" href="${esc(gmapsUrl(x))}" target="_blank" rel="noopener noreferrer">Google Maps</a></div>
        <details class="more-b"><summary>${isPartido(x.b) ? 'Capas del mapa' : 'Capas del mapa, sol y sombra'}</summary>
          <div class="mapa-barra" id="fichaBar" role="toolbar" aria-label="Capas del mapa"></div>
          <p class="capa-lejos" id="fichaLejos" role="status" hidden></p>
          <div class="mapa-refs" id="fichaRefs"></div>
          ${isPartido(x.b) ? '' : '<div id="sombraCaja" hidden></div>'}
        </details>
      </div>
      <div class="cerca-lista" id="cercaLista"><p class="hint">Buscando qué hay cerca…</p></div>
    </div>
    ${x.ca ? '<p class="d-texto">La ubicación es aproximada: el aviso no trae el punto exacto y se ubicó por la dirección.</p>' : ''}
    ${entornoHTML(x)}
    <p class="hint">Distancias en línea recta. De dónde sale cada dato y qué límites tiene, en <a href="/ayuda/#entorno">Ayuda</a>.</p>`;
}

const CAPAS_FICHA = ['transporte', 'escuelas', 'verde', 'compras', 'salud', 'agua', 'ruido', 'seguridad', 'obras'];

async function initDetailMap(x) {
  cerrarMapaDeFicha();
  if (!$('#dMap')) return;
  llenarCerca(x);
  try { await cargarML(); } catch (e) { $('#dMap').innerHTML = '<p class="hint mapa-sin">No se pudo mostrar el mapa.</p>'; return; }
  if (S.selected !== x.id || !$('#dMap')) return;
  try {
    S.fichaMapa = new Mapa($('#dMap'), { centro: [x.lo, x.la], zoom: 15.6, base: S.state.mapa.base, cooperativo: true, piso: 'depto' });
  } catch (e) { keepError(e.message, 'mapa de la ficha'); $('#dMap').innerHTML = '<p class="hint mapa-sin">Este navegador no puede mostrar el mapa.</p>'; return; }
  const mapa = S.fichaMapa;
  await mapa.listo;
  if (S.fichaMapa !== mapa) return;
  mapa.poner({ depto: geojson([punto(x.lo, x.la)]), marca: geojson([]), ...(x.ca ? { aprox: geojson([circulo(x.lo, x.la, 200)]) } : {}) }, [
    // ubicado por la dirección: suele quedar a menos de 200 m del lugar real
    ...(x.ca ? [{ id: 'aprox', source: 'aprox', type: 'fill', debajo: true, paint: { 'fill-color': pal().hot, 'fill-opacity': 0.1, 'fill-outline-color': pal().hot } }] : []),
    { id: 'depto', source: 'depto', type: 'circle', paint: { 'circle-radius': 9, 'circle-color': pal().hot, 'circle-stroke-color': '#fff', 'circle-stroke-width': 3 } },
    { id: 'marca', source: 'marca', type: 'circle', paint: { 'circle-radius': 13, 'circle-color': 'transparent', 'circle-stroke-color': '#7656c8', 'circle-stroke-width': 4 } },
  ]);
  S.fichaCapas = new Capas(mapa, { barra: $('#fichaBar'), leyenda: $('#fichaRefs'), aviso: $('#fichaLejos'), destino: () => [x.lo, x.la], memoria: S.state.mapa.ficha, cual: CAPAS_FICHA });
  if (!isPartido(x.b)) iniciarSombra(x, mapa);
}

function cerrarMapaDeFicha() {
  S.fichaMapa?.borrar();
  S.fichaMapa = S.fichaCapas = null;
}

// Un renglón de la lista: lo marca en el mapa (y entran los dos, el departamento y ese lugar)
function marcarLugar(boton) {
  const x = S.byId.get(S.selected), [lo, la] = boton.dataset.lugar.split(',').map(Number);
  for (const b of $$('#cercaLista [aria-current]')) b.removeAttribute('aria-current');
  boton.setAttribute('aria-current', 'true');
  if (!S.fichaMapa || !x) return;
  S.fichaMapa.datos('marca', [punto(lo, la)]);
  S.fichaMapa.encuadrar(cajaDe([[lo, la], [x.lo, x.la]]), 60);
  $('#dMap').scrollIntoView({ block: 'nearest', behavior: desplazar() });
}
