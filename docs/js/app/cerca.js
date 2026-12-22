'use strict';

// «Qué hay cerca» en la ficha: el mapa de la zona, con las mismas capas que el grande, y la lista por rubro con los
// metros en línea recta. Tocar un renglón lo marca en el mapa.
// El transporte, las escuelas y la plaza ya vienen con cada departamento (ver cerca.py). Los comercios y la salud salen
// de las teselas del mapa (OpenStreetMap): se leen acá, sin esperar a que el mapa las dibuje.

const CERCA_RADIO = 800;  // metros: unas 8 cuadras
// [capa, título, rubros de OpenStreetMap, cuántos se muestran]
const CERCA_RUBROS = [
  ['compras', 'Supermercado', ['supermarket'], 2], ['compras', 'Verdulería', ['greengrocer'], 1], ['compras', 'Panadería', ['bakery'], 1],
  ['compras', 'Café', ['cafe'], 2], ['salud', 'Farmacia', ['pharmacy'], 2], ['salud', 'Hospital o centro de salud', ['hospital', 'clinic'], 2],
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
// La lista
// ----------------------------------------------------------------------------
// Un renglón: que se puede tocar (con lugar) o solo texto. texto, ya escapado
const renglon = (texto, d, lugar) => {
  const dentro = `<span>${texto}</span>${d == null ? '' : `<b>${fmtDist(d)}</b>`}`;
  return `<li>${lugar ? `<button type="button" data-lugar="${lugar[0]},${lugar[1]}">${dentro}</button>` : `<div>${dentro}</div>`}</li>`;
};
// "Farmacia" + "Farmacity" → el rubro y el nombre; "Farmacia" + "Farmacia Charité" → solo el nombre
const conRubro = (rubro, nombre, extra = '') => {
  const n = String(nombre || ''), repite = fold(n).startsWith(fold(rubro));
  return repite ? `${esc(n)}${extra && ` <small>${extra}</small>`}` : `${rubro}${n || extra ? ` <small>${[esc(n), extra].filter(Boolean).join(' ')}</small>` : ''}`;
};
const grupoCerca = (capa, renglones) => `<section><h4>${icono(CAPAS[capa].icono)}${CAPAS[capa].nombre}</h4><ul>${renglones.join('')}</ul></section>`;

function transporteCerca(x, lineas, paradas) {
  const out = (x.tp || []).slice(0, 4).map(([i, d]) => { const e = station(i); return e && renglon(`${lineDot(e)}${esc(lineName(e))} <small>${esc(e[2])}</small>`, d, [e[4], e[3]]); }).filter(Boolean);
  if (S.ent?.estaciones?.length && !out.length) out.push(renglon('Ni subte, ni tren, ni Metrobús a menos de 1 km'));
  // las líneas que paran a menos de 400 m, con la parada más cercana (solo la Ciudad informa las líneas)
  const cerca = lineas.map(([la, lo, ls]) => ({ la, lo, ls, d: distM(x.la, x.lo, la, lo) })).filter(p => p.d <= 400).sort((a, b) => a.d - b.d);
  const todas = [...new Set(cerca.flatMap(p => p.ls))].sort((a, b) => a - b);
  if (todas.length) out.push(renglon(`Colectivos <small>${todas.join(', ')}</small>`, cerca[0].d, [cerca[0].lo, cerca[0].la]));
  else if (paradas[0]) out.push(renglon(`Parada de colectivo <small>${esc(paradas[0].nombre || '')}</small>`, paradas[0].d, [paradas[0].lo, paradas[0].la]));
  return out;
}

function escuelasCerca(x) {
  const out = Object.keys(NIVEL).filter(k => x.es?.[k]).map(k => {
    const [i, d] = x.es[k], e = S.ent?.escuelas?.[i];
    return e && renglon(conRubro(NIVEL[k], e[0], `(${e[2] === 'E' ? 'pública' : 'privada'})`), d, [e[4], e[3]]);
  }).filter(Boolean);
  return out.length || !S.ent?.escuelas?.length ? out : [renglon('Ninguna a menos de 1 km')];
}

function verdeCerca(x) {
  if (isPartido(x.b) || !S.ent?.verdes?.length) return [];
  const v = x.pv && S.ent.verdes[x.pv[0]];
  if (!v) return [renglon('Ninguna plaza a menos de 1 km')];
  const nombre = v[0] && !v[0].toLowerCase().startsWith(v[1].toLowerCase()) ? `${v[1]} ${v[0]}` : v[0] || v[1];
  return [renglon(esc(nombre) + (x.pv[1] ? '' : ' <small>enfrente o al lado</small>'), x.pv[1] || null)];
}

async function llenarCerca(x) {
  const [pois, lineas] = await Promise.all([poisCerca(x.lo, x.la).catch(() => null), J().colectivos().catch(() => [])]);
  const caja = $('#cercaLista');
  if (!caja || S.selected !== x.id) return;
  const de = capa => CERCA_RUBROS.filter(r => r[0] === capa).flatMap(([, titulo, subs, n]) => {
    const hay = (pois || []).filter(p => subs.includes(p.sub));
    return hay.slice(0, n).map(p => renglon(conRubro(titulo, p.nombre), p.d, [p.lo, p.la]));
  });
  const grupos = [
    ['transporte', transporteCerca(x, lineas, (pois || []).filter(p => p.sub === 'bus_stop'))], ['escuelas', escuelasCerca(x)], ['verde', verdeCerca(x)],
    ['compras', de('compras')], ['salud', de('salud')],
  ];
  caja.innerHTML = grupos.filter(([, r]) => r.length).map(g => grupoCerca(...g)).join('') + (pois ? '' : '<p class="hint">No se pudieron leer los comercios: probá más tarde.</p>');
}

// ----------------------------------------------------------------------------
// El mapa de la ficha
// ----------------------------------------------------------------------------
const cercaHTML = x => `<div class="d-sec d-cerca"><h3>Qué hay cerca</h3>
    <div class="mapa-barra" id="fichaBar" role="toolbar" aria-label="Capas del mapa"></div>
    <div class="d-map" id="dMap" role="region" aria-label="Mapa de la zona"></div>
    <details class="more-b"><summary>Qué es cada color</summary><div class="mapa-refs" id="fichaRefs"></div></details>
    ${isPartido(x.b) ? '' : '<div id="sombraCaja" hidden></div>'}
    <div class="row-btns d-map-btns"><button class="ghost small" data-onmap>Ver en el mapa grande</button>
      <a class="ghost small" href="https://www.google.com/maps/search/?api=1&amp;query=${gmapsQuery(x)}" target="_blank" rel="noopener noreferrer">Abrir en Google Maps</a></div>
    <div class="cerca-lista" id="cercaLista"><p class="hint">Buscando qué hay cerca…</p></div>
    <p class="hint">Distancias en línea recta.${x.ca ? ' La ubicación es aproximada: el aviso no trae el punto exacto y se ubicó por la dirección.' : ''} Los comercios y la salud son de OpenStreetMap, que cargan voluntarios: puede faltar alguno o figurar uno cerrado.</p></div>`;

const CAPAS_FICHA = ['transporte', 'escuelas', 'verde', 'compras', 'salud', 'agua', 'ruido', 'seguridad'];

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
  S.fichaCapas = new Capas(mapa, { barra: $('#fichaBar'), leyenda: $('#fichaRefs'), memoria: S.state.mapa.ficha, cual: CAPAS_FICHA });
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
  $('#dMap').scrollIntoView({ block: 'nearest', behavior: 'smooth' });
}
