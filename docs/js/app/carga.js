'use strict';

// La lista de departamentos: se pide, se expande y se cuenta cuántos hay de cada cosa.

// La lista llega compacta (ver lista.py): sin datos vacíos, las características por número y
// sin "u" ni "fs" cuando se deducen. Se completa una sola vez al cargar. Todos quedan con los mismos campos, en el mismo
// orden (los que faltan, en undefined): así el navegador recorre los 30.000 en la mitad de tiempo.
const CAMPOS = ['id', 'u', 's', 't', 'p', 'pc', 'ex', 'b', 'zo', 'cm', 'a', 'un', 'la', 'lo', 'am', 'do', 'ba', 'to', 'co', 'sc', 'st', 'an', 'di', 'or', 'su',
  'eo', 'po', 'ob', 'f', 'ph', 'pu', 'ft', 'nw', 'm2', 'aq', 'mo', 'ars', 'ev', 'alq', 'ot', 'dr', 'pp', 'ca', 'gn', 'tp', 'es', 'pv', 'ja', 'dl', 'rh', 'sa',
  'rd', 'rn', 'ar', 'bo', 'fs', '_sk', '_ant', '_q', '_c', '_d', '_k'];
const SIN_DATOS = Object.fromEntries(CAMPOS.map(k => [k, undefined]));
function expandItems(items) {
  const keys = S.meta.features.map(f => f.key);
  return items.map(dado => {
    const x = Object.assign({ ...SIN_DATOS }, dado);
    x.u ||= [x.id];
    x.fs = x.ft.slice(0, 10);
    const ph = x.ph || [];  // fotos: si el primero termina en "/", es la parte común de las demás
    x.ph = ph.length > 1 && ph[0].endsWith('/') ? ph.slice(1).map(p => ph[0] + p) : ph;
    const f = x.f;
    x.f = {};
    if (f) for (const i in f) x.f[keys[i] ?? i] = f[i];
    return x;
  });
}

async function loadData(keepScroll = false) {
  if (!keepScroll) $('#statusText').textContent = 'Cargando avisos…';
  const ahead = listingsAhead;
  listingsAhead = null;
  const data = (ahead && await ahead) || await J().lista();
  S.version = data.version;
  S.ent = data.entorno || {};
  const all = expandItems(data.items || []);
  S.items = all.filter(x => !x.gn);
  S.goneFavs = all.filter(x => x.gn);  // favoritos que ya no están publicados: solo en la vista de favoritos
  for (const x of S.goneFavs) { x._q = []; x._sk = []; }
  S.byId = new Map(all.map(x => [x.id, x]));
  S.byUid = new Map(all.flatMap(x => x.u.map(u => [u, x])));  // aviso de un portal → departamento
  syncZonaprop();
  S.favN = null;
  S.envData = null;  // las capas del entorno pueden haberse actualizado
  analyze();
  computeCounts();
  renderFilters();
  applyView();
  refresh(keepScroll);
}

function computeCounts() {
  const c = { f: {} }, desc = S.state.useDesc;
  const dims = Object.entries(DIMS).map(([k, d]) => [(c[k] = {}), d]);
  const inc = (o, v) => { if (v != null) o[v] = (o[v] || 0) + 1; };
  for (const x of S.items) {
    for (const [cuenta, d] of dims) {
      const v = d.get(x);
      if (Array.isArray(v)) for (const vv of v) inc(cuenta, vv); else inc(cuenta, v);
    }
    for (const k in x.f) { const v = x.f[k]; if (v === 1 || (v === 2 && desc)) inc(c.f, k); }
  }
  S.counts = c;
  computeCounts.con = comoSeCuenta();
}
// De qué opciones dependen los números (si se cargan otros filtros, pueden cambiar)
const comoSeCuenta = () => `${S.state.useDesc} ${S.state.cercaR}`;
