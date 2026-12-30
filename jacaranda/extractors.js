// Extractores que corren DENTRO de la página de cada portal (mismo origen,
// con las cookies del navegador). Devuelven datos ya ordenados para Python.
(() => {
  if (window.__BD && window.__BD.version === 14) return 'ok';
  const BD = { version: 14 };

  const clean = s => (s == null ? null : String(s).replace(/\s+/g, ' ').trim() || null);
  const num = s => {
    if (s == null) return null;
    if (typeof s === 'number') return isFinite(s) ? s : null;
    const m = String(s).match(/-?\d[\d.,]*/); // el primer número ("41 m2" -> 41)
    if (!m) return null;
    let t = m[0].replace(/[.,]$/, '');
    if (t.includes(',')) t = t.replace(/\./g, '').replace(',', '.');
    else if (/^-?\d{1,3}(\.\d{3})+$/.test(t)) t = t.replace(/\./g, '');
    const v = parseFloat(t);
    return isNaN(v) ? null : v;
  };
  // (202 y 405: la protección de Amazon, que usa Argenprop, pide una verificación; DESVIO: ver getText)
  const DESVIO = 'redirección';
  const isChallenge = (status, html) =>
    [202, 403, 405, 429, 503, DESVIO].includes(status) ||
    /<title>\s*(Just a moment|Un momento|Attention Required)|cf-browser-verification|challenge-platform\/h\/[a-z]\/orchestrate|cf_chl_opt/i.test(html || '');
  // Un pedido que no salió bien: si el portal frenó ("challenge") o el código que contestó
  const falla = (r, freno = isChallenge(r.status, r.text)) => ({ error: freno ? 'challenge' : 'http ' + r.status, status: r.status });
  const abs = u => { try { return new URL(u, location.origin).href; } catch (e) { return u; } };

  // Busca el final de un literal {...} o [...] respetando strings.
  function balancedEnd(t, j) {
    let depth = 0, inStr = null, esc = false;
    for (let k = j; k < t.length; k++) {
      const ch = t[k];
      if (inStr) {
        if (esc) { esc = false; continue; }
        if (ch === '\\') { esc = true; continue; }
        if (ch === inStr) inStr = null;
        continue;
      }
      if (ch === '"' || ch === "'" || ch === '`') { inStr = ch; continue; }
      if (ch === '{' || ch === '[') depth++;
      else if (ch === '}' || ch === ']') { depth--; if (depth === 0) return k; }
    }
    return -1;
  }

  async function getText(url, opts) {
    const ctl = new AbortController();
    const timer = setTimeout(() => ctl.abort(), 40000);
    try {
      const r = await fetch(url, Object.assign({ credentials: 'include', signal: ctl.signal }, opts || {}));
      const t = await r.text();
      return { status: r.status, text: t, url: r.url };
    } catch (e) {
      if (ctl.signal.aborted || !await desviado(url)) throw e;
      return { status: DESVIO, text: '', url };
    } finally {
      clearTimeout(timer);
    }
  }

  // Un pedido que falla no siempre es falta de internet: si el portal manda a otro sitio (Mercado Libre, a su página de
  // verificación), el navegador no deja seguirlo y da el mismo error. Se distingue pidiendo que no lo siga; una vez por
  // minuto, para no insistir.
  let prueba = { desde: -Infinity };
  function desviado(url) {
    if (performance.now() - prueba.desde > 60000) {
      const res = fetch(url, { credentials: 'include', redirect: 'manual' }).then(r => r.type === 'opaqueredirect', () => false);
      prueba = { desde: performance.now(), res };
    }
    return prueba.res;
  }

  // =====================================================================
  // ZONAPROP
  // =====================================================================
  const zp = {};
  BD.zp = zp;

  zp.featureMap = p => {
    const mf = {};
    for (const f of Object.values((p && p.mainFeatures) || {})) if (f && f.featureId) mf[f.featureId] = f;
    return mf;
  };
  zp.mainFields = mf => {
    const v = id => (mf[id] ? (mf[id].value != null ? mf[id].value : (mf[id].minValue != null ? mf[id].minValue : null)) : null);
    const lum = mf['1000027'] ? (mf['1000027'].value || mf['1000027'].label) : null;
    return {
      ambientes: num(v('CFT1')), dormitorios: num(v('CFT2')), banos: num(v('CFT3')),
      toilettes: num(v('CFT4')), cocheras: num(v('CFT7')),
      sup_total: num(v('CFT100')), sup_cubierta: num(v('CFT101')),
      antiguedad_raw: v('CFT5') != null ? String(v('CFT5')) : null,
      disposicion: v('1000019'), orientacion: v('1000029'), luminosidad: lum,
    };
  };
  zp.locChain = loc => { const out = []; let L = loc; while (L) { out.push(L.name); L = L.parent; } return out; };

  zp.norm = p => {
    if (!p || !p.postingId) return null;
    const price = (((p.priceOperationTypes || [])[0] || {}).prices || [])[0] || {};
    const loc = p.postingLocation || {};
    const geo = (loc.postingGeolocation && loc.postingGeolocation.geolocation) || {};
    const feats = [];
    for (const [grp, fs] of Object.entries(p.generalFeatures || {}))
      for (const f of Object.values(fs || {})) if (f && f.label) feats.push(grp + ' » ' + (f.value ? f.label + ': ' + f.value : f.label));
    for (const h of (p.highlightedFeatures || [])) if (h) feats.push('Destacado » ' + (typeof h === 'string' ? h : (h.label || h.name || '')));
    const flags = (p.flagsFeatures || []).filter(Boolean).map(f => f.label).filter(Boolean);
    const out = Object.assign({
      source: 'zonaprop', id: String(p.postingId), url: abs(p.url), kind: p.postingType || 'PROPERTY',
      title: clean(p.title),
      description: p.descriptionNormalized || null,
      price: price.amount != null ? price.amount : null, currency: price.currency || null,
      expensas: p.expenses && p.expenses.amount ? p.expenses.amount : null,
      expensas_currency: p.expenses ? (p.expenses.currency || null) : null,
      address: loc.address ? clean(loc.address.name) : null,
      loc_chain: zp.locChain(loc.location),
      lat: geo.latitude != null ? geo.latitude : null, lng: geo.longitude != null ? geo.longitude : null,
      features: feats, flags,
      photos: ((p.visiblePictures && p.visiblePictures.pictures) || []).slice(0, 12).map(x => x.url730x532 || x.url360x266).filter(Boolean),
      publisher: p.publisher ? p.publisher.name : null,
      reserved: !!p.reserved,
    }, zp.mainFields(zp.featureMap(p)));
    return out;
  };

  zp.list = async (o, page) => {
    const body = {
      q: null, direccion: null, moneda: 2, preciomin: o.priceMin ? String(o.priceMin) : null, preciomax: String(o.priceMax), services: '', general: '',
      searchbykeyword: '', amenidades: '', caracteristicasprop: null, comodidades: '', disposicion: null, roomType: '',
      outside: '', areaPrivativa: '', areaComun: '', multipleRets: '', tipoDePropiedad: '2', subtipoDePropiedad: null,
      tipoDeOperacion: '1', garages: null, antiguedad: null, expensasminimo: null, expensasmaximo: null,
      withoutguarantor: null, habitacionesminimo: 0, habitacionesmaximo: 0, ambientesminimo: 0, ambientesmaximo: 0,
      banos: null, superficieCubierta: 1, idunidaddemedida: 1, metroscuadradomin: null, metroscuadradomax: null,
      tipoAnunciante: 'ALL', grupoTipoDeMultimedia: '', publicacion: null, sort: 'more_recent', etapaDeDesarrollo: '',
      auctions: null, polygonApplied: null, idInmobiliaria: null, excludePostingContacted: '', banks: '', places: '',
      condominio: '', preTipoDeOperacion: '', pagina: page, city: o.cityIds || null, province: o.province || null, zone: null,
      valueZone: null, subZone: null, coordenates: null,
    };
    const r = await getText('/rplis-api/postings', {
      method: 'POST', headers: { 'content-type': 'application/json', accept: 'application/json' }, body: JSON.stringify(body),
    });
    if (r.status !== 200) return falla(r);
    let j; try { j = JSON.parse(r.text); } catch (e) { return { error: isChallenge(r.status, r.text) ? 'challenge' : 'json' }; }
    const pg = j.paging || {};
    return { total: pg.total, totalPages: pg.totalPages, page: pg.currentPage, items: (j.listPostings || []).map(zp.norm).filter(Boolean) };
  };

  const plainText = s => (s ? String(s).replace(/<br\s*\/?>/gi, '\n').replace(/<[^>]+>/g, '').trim() || null : null);
  const zpPics = list => (list || []).map(p => p.url730x532 || p.resizeUrl720x532 || p.url1200x1200 || p.resizeUrl1200x1200).filter(Boolean);

  // Una unidad de un emprendimiento. La página del emprendimiento trae todas, cada una con su precio, sus datos y sus
  // fotos: son los departamentos de verdad (el emprendimiento junta datos de todas: "1, 2 y 3 ambientes").
  zp.unit = (u, dev) => {
    const n = zp.norm(u);
    if (!n) return null;
    return Object.assign(n, {
      kind: 'UNIT', parent: dev.idAviso ? 'zo:' + dev.idAviso : null,
      description: plainText(u.description) || n.description,
      publisher: n.publisher || (dev.publisher && dev.publisher.name) || null,
      published_at: u.createdDate ? new Date(u.createdDate).toISOString().slice(0, 10) : null,
      photos: zpPics(u.pictures).slice(0, 20),
    });
  };

  // Un favorito de la cuenta de Zonaprop (/users-api/v1/users/me/favorites/), con los mismos datos que un aviso del
  // listado. No trae el link ni el punto del mapa: el link /propiedades/-ID.html lleva al aviso, y el punto sale de
  // la ficha (se baja en la misma búsqueda).
  const ENT = { quot: '"', amp: '&', lt: '<', gt: '>', apos: "'", nbsp: ' ' };
  const unent = t => (t == null ? t : String(t).replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (m, e) => {
    if (e[0] !== '#') return ENT[e.toLowerCase()] != null ? ENT[e.toLowerCase()] : m;
    const n = e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
    return n > 0 && n < 0x110000 ? String.fromCodePoint(n) : m;
  }));
  const ZP_FAV_FIELDS = { CFT1: 'ambientes', CFT2: 'dormitorios', CFT3: 'banos', CFT4: 'toilettes', CFT7: 'cocheras', CFT100: 'sup_total', CFT101: 'sup_cubierta' };
  zp.fav = c => {
    const p = (c && c.posting) || {};
    if (!p.id || !/^\d{1,12}$/.test(String(p.id))) return null;
    const fs = {}, feats = [];
    for (const f of p.features || []) {
      if (!f || !f.feature_id) continue;
      if (/^CFT\d+$/.test(f.feature_id)) fs[f.feature_id] = f.value;
      else if (f.name && (f.value == null || !/^\d{6,}$/.test(String(f.value)))) feats.push('Características » ' + (f.value != null && f.value !== '' ? f.name + ': ' + f.value : f.name));
    }
    const prices = p.prices || {}, price = prices.first_price || {}, exp = prices.expenses || {};
    const loc = p.location || {};
    const out = {
      source: 'zonaprop', id: String(p.id), url: 'https://www.zonaprop.com.ar/propiedades/-' + p.id + '.html',
      kind: p.posting_type || 'PROPERTY', online: p.online !== false,
      title: clean(unent(p.title)), description: unent(plainText(p.description)),
      price: price.value != null ? price.value : null, currency: price.currency || null,
      expensas: exp.value || num(fs.CFT6) || null, expensas_currency: exp.value ? (exp.currency || null) : (num(fs.CFT6) ? 'ARS' : null),
      address: clean(loc.address), loc_chain: [loc.location_level1, loc.location_level2].map(clean).filter(Boolean),
      lat: null, lng: null, features: feats, flags: [],
      photos: (p.pictures || []).map(x => x && (x['720x532'] || x['360x266'])).filter(Boolean).slice(0, 12),
      publisher: (p.publisher && clean(p.publisher.name)) || null,
      reserved: false,
      published_at: p.created_date ? String(p.created_date).slice(0, 10) : null,
      added_at: c.date ? String(c.date).slice(0, 10) : null,
      antiguedad_raw: fs.CFT5 != null ? String(fs.CFT5) : null, disposicion: null, orientacion: null, luminosidad: null,
    };
    for (const [k, name] of Object.entries(ZP_FAV_FIELDS)) out[name] = num(fs[k]);
    return out;
  };

  // Todos los favoritos de la cuenta con la que se entró en este navegador. { status: 'ok', total, items } o
  // { status: 'sin-sesion' } (no se entró o la sesión venció) o { status: 'error', error }.
  zp.favorites = async () => {
    const m = /(?:^|;\s*)sessionId=([^;]*)/.exec(document.cookie || '');
    const sid = m ? decodeURIComponent(m[1]) : '';
    if (!sid) return { status: 'sin-sesion' };
    const items = [];
    let total = null, seen = 0;
    for (let page = 0; page < 30; page++) {
      const r = await getText('/users-api/v1/users/me/favorites/?offset=' + seen + '&limit=100', {
        headers: { accept: 'application/json', 'x-panel-portal': 'ZPAR', sessionId: sid },
      });
      if (r.status === 401 || (r.status === 400 && /sessionId/i.test(r.text))) return { status: 'sin-sesion' };
      if (r.status !== 200) return { status: 'error', error: isChallenge(r.status, r.text) ? 'challenge' : 'http ' + r.status };
      let j; try { j = JSON.parse(r.text); } catch (e) { return { status: 'error', error: isChallenge(r.status, r.text) ? 'challenge' : 'json' }; }
      const content = j.content || [];
      total = (j.paging && j.paging.total) != null ? j.paging.total : total;
      seen += content.length;
      for (const c of content) { const f = zp.fav(c); if (f) items.push(f); }
      if (!content.length || total == null || seen >= total) break;
    }
    // una lista cortada no sirve: sacaría de Jacarandá los que faltan
    if (total == null || seen < total) return { status: 'error', error: 'incompleta' };
    return { status: 'ok', total, items };
  };

  // Los datos de la ficha vienen como código de la página de Zonaprop (avisoInfo = {...}, con variables): se evalúan en
  // esa misma página, donde ya corrieron.
  /* eslint-disable no-new-func */
  zp.evalObj = (html, src) => {
    const vars = {};
    const re = /\b(?:const|let|var)\s+(\w+)\s*=\s*("(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*'|-?\d+(?:\.\d+)?|true|false|null)\s*;?/g;
    for (const m of html.matchAll(re)) { try { vars[m[1]] = (new Function('return ' + m[2]))(); } catch (e) {} }
    const scope = new Proxy(vars, { has: () => true, get: (t, k) => (k === Symbol.unscopables ? undefined : (k in t ? t[k] : undefined)) });
    return (new Function('scope', 'with(scope){ return (' + src + '); }'))(scope);
  };
  /* eslint-enable no-new-func */

  zp.detail = async url => {
    let r;
    try { r = await getText(url); } catch (e) { return { error: 'fetch ' + e.message }; }
    if (r.status === 404 || r.status === 410) return { error: 'gone', gone: true };
    if (r.status !== 200) return falla(r);
    const html = r.text;
    const m = /\bavisoInfo\s*=\s*\{/.exec(html);
    if (!m) return { error: isChallenge(r.status, html) ? 'challenge' : 'noinfo', gone: /aviso (no est[aá] disponible|finalizado)|ya no est[aá] disponible/i.test(html) };
    const start = m.index + m[0].length - 1;
    const end = balancedEnd(html, start);
    if (end < 0) return { error: 'parse' };
    let o;
    try { o = zp.evalObj(html, html.slice(start, end + 1)); } catch (e) { return { error: 'eval ' + e.message }; }
    const feats = [];
    for (const [grp, fs] of Object.entries(o.generalFeatures || {}))
      for (const f of Object.values(fs || {})) if (f && f.label) feats.push(grp + ' » ' + (f.value ? f.label + ': ' + f.value : f.label));
    const dec = s => { try { const v = parseFloat(atob(s)); return isFinite(v) ? v : null; } catch (e) { return null; } };
    const pics = zpPics(o.pictures);
    const price = (((o.pricesData || [])[0] || {}).prices || [])[0] || {};
    // un emprendimiento: lo que sirve son sus unidades
    const dev = o.postingType === 'DEVELOPMENT'
      ? { kind: 'DEVELOPMENT', units: (o.units || []).map(u => zp.unit(u, o)).filter(Boolean) } : {};
    return Object.assign({
      ok: true,
      description: plainText(o.description),
      title: clean(o.postingTitle), features: feats,
      flags: (o.flagsFeatures || []).filter(Boolean).map(f => f.label).filter(Boolean),
      lat: dec(o.mapLat), lng: dec(o.mapLng),
      address: o.address ? clean(o.address.name) : null,
      loc_chain: zp.locChain(o.location),
      published_at: o.publicationDateFormatted || null,
      status: o.status || null, reserved: String(o.reserved) === 'true',
      price: price.amount != null ? price.amount : null, currency: price.isoCode || price.currency || null,
      photos: pics.slice(0, 20),
    }, zp.mainFields(zp.featureMap(o)), dev);
  };

  // =====================================================================
  // ARGENPROP
  // =====================================================================
  const ap = {};
  BD.ap = ap;

  ap.parseCard = item => {
    const a = item.querySelector('a.card') || item.querySelector('a[href]');
    if (!a) return null;
    const id = a.getAttribute('idaviso') || a.getAttribute('data-item-card') || item.id;
    if (!id) return null;
    const txt = sel => clean((item.querySelector(sel) || {}).textContent);
    const priceTxt = txt('.card__price');
    const idmon = a.getAttribute('idmoneda');
    let currency = idmon === '2' ? 'USD' : (idmon === '1' ? 'ARS' : null);
    if (!currency && priceTxt) currency = /USD|U\$S/i.test(priceTxt) ? 'USD' : (/\$/.test(priceTxt) ? 'ARS' : null);
    let price = num(a.getAttribute('montooperacion'));
    if (!price && priceTxt) price = num(priceTxt.replace(/USD|U\$S|\$/gi, ''));
    const expTxt = txt('.card__expenses');
    const mains = [...item.querySelectorAll('.card__main-features li')].map(li => clean(li.textContent)).filter(Boolean);
    const f = { ambientes: num(a.getAttribute('ambientes')), dormitorios: num(a.getAttribute('dormitorios')) };
    for (const t of mains) {
      const lt = t.toLowerCase();
      if (/m²|m2/.test(lt)) { if (/cub/.test(lt)) f.sup_cubierta = num(lt); else f.sup_total = num(lt); }
      else if (/estrenar/.test(lt)) f.antiguedad_raw = 'A estrenar';
      else if (/toilette/.test(lt)) f.toilettes = num(lt);
      else if (/baño/.test(lt)) f.banos = num(lt);
      else if (/años?\b/.test(lt)) f.antiguedad_raw = String(num(lt));
      else if (/dorm/.test(lt)) f.dormitorios = f.dormitorios || num(lt);
      else if (/monoam/.test(lt)) f.ambientes = 1;
      else if (/amb/.test(lt)) f.ambientes = f.ambientes || num(lt);
      else if (/cochera/.test(lt)) f.cocheras = num(lt) || 1;
    }
    const photos = [...item.querySelectorAll('img')].map(i => i.getAttribute('data-src') || i.getAttribute('src'))
      .filter(s => s && /static-content/.test(s) && !/static-content\/[^/]+_a\//.test(s))  // sin logos de inmobiliaria
      .map(s => s.replace(/_u_small\.|_small\./, '.'));
    return Object.assign({
      source: 'argenprop', id: String(id), url: abs(a.getAttribute('href')), kind: 'PROPERTY',
      title: txt('.card__title'), description: txt('.card__info') || null,
      price, currency,
      expensas: expTxt ? num(expTxt) : null, expensas_currency: expTxt && /USD/i.test(expTxt) ? 'USD' : 'ARS',
      address: txt('.card__address'),
      card_features: mains, photos: [...new Set(photos)].slice(0, 8),
      publisher: txt('.card__agent-name'),
    }, f);
  };

  ap.list = async (o, page) => {
    // (con ?orden-masnuevos contesta con una redirección a esta: dos pedidos por página)
    const url = o.basePath + '/orden-masnuevos' + (page > 1 ? '?pagina-' + page : '');
    let r;
    try { r = await getText(url); } catch (e) { return { error: 'fetch ' + e.message }; }
    // Un barrio que Argenprop no conoce da 404 o redirige a todo el país: no sirve
    const zone = o.basePath.split('/dolares')[0] + '/';
    if (r.status === 404 || (r.status === 200 && r.url && !new URL(r.url).pathname.startsWith(zone))) return { error: 'codigo' };
    if (r.status !== 200) return falla(r);
    const doc = new DOMParser().parseFromString(r.text, 'text/html');
    const h1 = clean((doc.querySelector('h1') || {}).textContent) || '';
    const total = num((h1.match(/^[\d.]+/) || [])[0]);
    // Con pocos resultados agrega "otros cerca": son de otros barrios, o fuera del rango de precios
    const items = [...doc.querySelectorAll('.listing__item')].filter(x => !x.closest('.listing__items--suggested')).map(ap.parseCard).filter(Boolean);
    if (!items.length && isChallenge(r.status, r.text)) return { error: 'challenge' };
    return { total, totalPages: total ? Math.ceil(total / 20) : null, page, items };
  };

  // Las fotos de una carpeta (la del aviso) que nombra un texto, en orden y sin repetir
  ap.fotos = (html, folder) => {
    const out = [];
    const re = new RegExp('static-content/' + folder.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '/([0-9a-f-]{36})[^"\')\\s]*?\\.(jpe?g|png|webp)', 'gi');
    for (const m of html.matchAll(re)) {
      const u = 'https://www.argenprop.com/static-content/' + folder + '/' + m[1] + '.' + m[2].toLowerCase();
      if (!out.includes(u)) out.push(u);
    }
    return out;
  };

  // slot: espera su turno (la galería es otro pedido); pocas: alcanza con las fotos que trae la página
  ap.detail = async (url, slot, pocas) => {
    let r;
    try { r = await getText(url); } catch (e) { return { error: 'fetch ' + e.message }; }
    if (r.status === 404 || r.status === 410) return { error: 'gone', gone: true };
    if (r.status !== 200) return falla(r);
    const h = r.text;
    const doc = new DOMParser().parseFromString(h, 'text/html');
    if (!doc.querySelector('.property-main-features, .property-features, #section-caracteristicas'))
      return { error: isChallenge(r.status, h) ? 'challenge' : 'noinfo', gone: /no se encuentra disponible|aviso finalizado/i.test(h) };
    const sections = {};
    doc.querySelectorAll('.property-features-title').forEach(t => {
      let ul = t.nextElementSibling;
      while (ul && !ul.matches('ul')) ul = ul.nextElementSibling;
      if (!ul) return;
      sections[clean(t.textContent)] = [...ul.querySelectorAll('li')].map(li => clean(li.textContent)).filter(Boolean);
    });
    const main = [...doc.querySelectorAll('.property-main-features li')].map(li => ({
      t: clean(li.textContent), title: li.getAttribute('title') || ((li.querySelector('[title]') || {}).getAttribute ? li.querySelector('[title]').getAttribute('title') : null),
    }));
    const latm = h.match(/data-latitude="([^"]+)"/), lngm = h.match(/data-longitude="([^"]+)"/);
    const crumbs = [...doc.querySelectorAll('.breadcrumb a, [class*="breadcrumb"] a, [class*="breadcrumb"] li')].map(a => clean(a.textContent)).filter(Boolean);
    const descEl = doc.querySelector('.section-description--content') || doc.querySelector('.section-description');
    let description = descEl ? descEl.innerText || descEl.textContent : null;
    if (description) description = description.replace(/^\s*Descripci[oó]n\s*/i, '').replace(/[ \t]+/g, ' ').replace(/\n\s*\n+/g, '\n').trim();
    const titleEl = doc.querySelector('.section-description--title, h2.section-description--title');
    const ld = [...doc.querySelectorAll('script[type="application/ld+json"]')].map(s => { try { return JSON.parse(s.textContent); } catch (e) { return null; } })
      .find(x => x && x.address);
    // Fotos del aviso: solo las de SU carpeta (la página también muestra avisos similares y el logo de la inmobiliaria)
    const ldImg = ld && ld.image ? String(Array.isArray(ld.image) ? ld.image[0] : ld.image) : '';
    const folder = (ldImg.match(/static-content\/([^/]+)\//) || [])[1];
    let gallery = folder && !/_a$/.test(folder) ? ap.fotos(h, folder) : [];
    // La página trae las primeras 5 y "Ver 16 fotos más": todas están en la galería, que se pide aparte
    let todas = true;
    const id = (url.match(/--(\d+)/) || [])[1];
    if (gallery.length && id && /Ver\s+\d+\s+fotos?\s+m[aá]s/i.test(h)) {
      todas = false;
      if (!pocas) try {
        if (slot) await slot();
        const g = await getText('/aviso/gallerypartial?idAviso=' + id + '&tipo=fotos');
        const fotos = g.status === 200 ? ap.fotos(g.text, folder) : [];
        if (fotos.length >= gallery.length) { gallery = fotos; todas = true; }
      } catch (e) { /* quedan las de la página; se vuelve a pedir otro día */ }
    }
    const addrEl = doc.querySelector('.titlebar__address, h2.titlebar__address, .location-container p');
    return {
      ok: true, sections, main, crumbs,
      etapa: clean((doc.querySelector('.emp-card .badge-etapa') || {}).textContent),  // la del emprendimiento: "En pozo | Enero 2029"
      lat: latm ? num(latm[1]) : null, lng: lngm ? num(lngm[1]) : null,
      description, title: titleEl ? clean(titleEl.textContent) : null,
      address: addrEl ? clean(addrEl.textContent) : (ld && ld.address ? clean(ld.address.streetAddress) : null),
      ld_region: ld && ld.address ? ld.address.addressRegion : null,
      gallery: gallery.slice(0, 20), fotos_v: todas ? 2 : 1,
    };
  };

  // =====================================================================
  // CABAPROP
  // =====================================================================
  const cp = {};
  BD.cp = cp;
  cp.CURRENCY = { 1: 'USD', 2: 'ARS' };

  cp.slug = s => (s || 'propiedad').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '')
    .replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 80) || 'propiedad';

  cp.norm = p => {
    if (!p || !p.id) return null;
    const ch = p.characteristics || {}, pr = p.price || {}, sf = p.surface || {}, loc = p.location || {};
    return {
      source: 'cabaprop', id: String(p.id), url: 'https://cabaprop.com.ar/propiedad/' + p.id + '/' + cp.slug(p.title),
      kind: 'PROPERTY', title: clean(p.title), description: p.description || null,
      price: pr.total || null, currency: cp.CURRENCY[pr.currency != null ? pr.currency : 1] || 'USD',
      expensas: pr.expenses || null, expensas_currency: pr.expenses ? (cp.CURRENCY[pr.expensesCurrency != null ? pr.expensesCurrency : 2] || 'ARS') : null,
      address: clean([loc.street, loc.number].filter(x => x != null && String(x).trim() !== '').join(' ')),
      cp_barrio_id: (loc.barrios || [])[0] != null ? (loc.barrios || [])[0] : null,
      ambientes: num(ch.ambience), dormitorios: num(ch.bedrooms), banos: num(ch.bathrooms),
      cocheras: ch.garages && ch.garages.active ? (num(ch.garages.quantity) || 1) : (ch.garages ? 0 : null),
      sup_total: num(sf.totalSurface), sup_cubierta: num(sf.coveredSurface),
      photos: (p.images || []).map(i => i.url).filter(Boolean).slice(0, 12),
      publisher: p.real_estate ? p.real_estate.name : null,
      published_at: p.created_at || null, status: p.status || null,
    };
  };

  cp.list = async (o, page) => {
    // Sin barrios trae toda la Ciudad, también los avisos que no dicen el barrio. Los parámetros, en orden alfabético
    const q = { operacion: 'venta', tipos: '1', precioMax: String(o.priceMax), limit: '24' };
    if (o.barrioIds) q.barrios = o.barrioIds.slice().sort((a, b) => a - b).join(',');
    if (o.priceMin) q.precioMin = String(o.priceMin);
    if (page > 1) q.pagina = String(page);
    const qs = new URLSearchParams(Object.entries(q).sort((a, b) => (a[0] < b[0] ? -1 : 1)));
    let r;
    try { r = await getText('/api/busqueda/propiedades?' + qs, { headers: { Accept: 'application/json' } }); } catch (e) { return { error: 'fetch ' + e.message }; }
    if (r.status !== 200) return falla(r);
    let j; try { j = JSON.parse(r.text); } catch (e) { return { error: 'json' }; }
    const total = j.allPropertiesLength;
    return { total, totalPages: total ? Math.ceil(total / 24) : null, page, items: (j.result || []).map(cp.norm).filter(Boolean) };
  };

  cp.val = (t, key) => {
    const k = '"' + key + '":';
    const i = t.indexOf(k);
    if (i < 0) return undefined;
    let j = i + k.length;
    while (j < t.length && /\s/.test(t[j])) j++;
    const ch = t[j];
    if (ch === '{' || ch === '[') {
      const end = balancedEnd(t, j);
      if (end < 0) return undefined;
      try { return JSON.parse(t.slice(j, end + 1)); } catch (e) { return undefined; }
    }
    if (ch === '"') {
      let k2 = j + 1, esc = false;
      for (; k2 < t.length; k2++) { const c = t[k2]; if (esc) { esc = false; continue; } if (c === '\\') { esc = true; continue; } if (c === '"') break; }
      try { const v = JSON.parse(t.slice(j, k2 + 1)); return v === '$undefined' ? undefined : v; } catch (e) { return undefined; }
    }
    const m = t.slice(j, j + 40).match(/^(-?\d+(?:\.\d+)?(?:e[+-]?\d+)?|true|false|null)/);
    return m ? JSON.parse(m[1]) : undefined;
  };

  cp.detail = async url => {
    let r;
    try { r = await getText(url); } catch (e) { return { error: 'fetch ' + e.message }; }
    if (r.status === 404 || r.status === 410) return { error: 'gone', gone: true };
    if (r.status !== 200) return falla(r);
    let t = '';
    for (const m of r.text.matchAll(/self\.__next_f\.push\(\[1,("(?:[^"\\]|\\.)*")\]\)/g)) { try { t += JSON.parse(m[1]); } catch (e) {} }
    const at = t.indexOf('"extraGroups"');
    if (at < 0) return { error: 'noinfo' };
    const seg = t.slice(Math.max(0, at - 8000), at + 8000);
    const undef = v => (v === '$undefined' ? undefined : v);
    const loc = cp.val(t, 'location') || {};
    return {
      ok: true,
      antiquity: undef(cp.val(seg, 'antiquity')), toilettes: undef(cp.val(seg, 'toilettes')),
      extras: undef(cp.val(seg, 'extras')) || [],
      extraGroups: undef(cp.val(seg, 'extraGroups')) || [],
      aptCredito: undef(cp.val(seg, 'aptCredito')), aptProfesional: undef(cp.val(seg, 'aptProfesional')),
      aptMascota: undef(cp.val(seg, 'aptMascota')), accessible: undef(cp.val(seg, 'accessible')),
      surfaces: undef(cp.val(seg, 'surfaces')) || null,
      lat: typeof loc.lat === 'number' ? loc.lat : null, lng: typeof loc.lng === 'number' ? loc.lng : null,
    };
  };

  // =====================================================================
  // MERCADOLIBRE (listados en inmuebles.mercadolibre.com.ar, fichas en departamento.mercadolibre.com.ar)
  // =====================================================================
  const ml = {};
  BD.ml = ml;
  ml.PAGE = 48;

  // El estado de la página viene en un script "_n.ctx.r={...}".
  ml.ctx = html => {
    const i = html.indexOf('_n.ctx.r=');
    if (i < 0) return null;
    const j = i + 9, end = balancedEnd(html, j);
    if (end < 0) return null;
    try { return JSON.parse(html.slice(j, end + 1)); } catch (e) { return null; }
  };
  ml.blocked = (status, html) => isChallenge(status, html) || /account-verification|suspicious-traffic|captcha/i.test((html || '').slice(0, 20000));
  // La pestaña quedó en la página de verificación (está en www; los avisos, en inmuebles. y departamento.)
  ml.afuera = () => location.host.startsWith('www.');
  ml.pic = id => (id ? `https://http2.mlstatic.com/D_NQ_NP_${id}-O.webp` : null);
  // "palermo" es un barrio de la Ciudad; "bsas-gba-norte/san-isidro", un partido con su zona; "", toda la Ciudad
  ml.path = slug => `/departamentos/venta/${!slug ? 'capital-federal' : slug.includes('/') ? slug : 'capital-federal/' + slug}/`;
  ml.url = o => {
    const lo = o.priceMin || 0, hi = o.priceMax;
    return ml.path(o.slug) + (o.page > 1 ? `_Desde_${(o.page - 1) * ml.PAGE + 1}` : '') +
      `_PriceRange_${lo}USD-${hi}USD${o.today ? '_PublishedToday_YES' : ''}_NoIndex_True`;
  };

  ml.card = (p, seo) => {
    const md = p.metadata || {};
    if (!md.id || /DEVELOPMENT/i.test(md.domain_id || '')) return null;  // emprendimientos: muchas unidades en un solo aviso
    const comp = {};
    for (const c of p.components || []) comp[c.type] = c[c.type] || c;
    const price = comp.price && comp.price.current_price ? comp.price.current_price : {};
    const attrs = (comp.attributes_list && comp.attributes_list.texts) || [];
    const find = re => { const t = attrs.find(a => re.test(a)); return t ? num(t) : null; };
    const loc = clean(comp.location && comp.location.text) || '';
    const parts = loc.split(',').map(s => s.trim()).filter(Boolean);
    const supTxt = attrs.find(a => /m²|m2/.test(a)) || '';
    return {
      source: 'mercadolibre', id: md.id, url: 'https://' + String(md.url || '').replace(/^https?:\/\//, ''),
      kind: 'PROPERTY', title: clean(comp.title && comp.title.text), description: null,
      price: price.value || null, currency: price.currency || null,
      address: parts.length > 2 ? parts[0] : null,
      ml_barrio: parts.length >= 2 ? parts[parts.length - 2] : null,
      ml_loc: parts,  // en el Gran Buenos Aires: calle, localidad, partido y zona (se lee al normalizar)
      ambientes: find(/amb/i), dormitorios: find(/dorm/i), banos: find(/baño/i),
      sup_cubierta: /cubiert/i.test(supTxt) ? num(supTxt) : null, sup_total: /total/i.test(supTxt) ? num(supTxt) : null,
      photos: ((p.pictures && p.pictures.pictures) || []).map(x => ml.pic(x.id)).filter(Boolean),
      publisher: (seo && seo.seller && seo.seller.name) || (p.seller_logo && p.seller_logo.alt_text) || null,
    };
  };

  ml.list = async (o, page) => {
    if (ml.afuera()) return falla({ status: DESVIO });
    let r;
    try { r = await getText(ml.url(Object.assign({}, o, { page }))); } catch (e) { return { error: 'fetch ' + e.message }; }
    if (r.status !== 200) return falla(r, ml.blocked(r.status, r.text));
    // Un barrio que Mercado Libre no conoce redirige a una búsqueda por palabra ("capital-federal-xxx"): no sirve
    if (r.url && !new URL(r.url).pathname.startsWith(ml.path(o.slug)) && !ml.blocked(r.status, r.text)) return { error: 'codigo' };
    const st = ((ml.ctx(r.text) || {}).appProps || {}).pageProps;
    const s = st && st.initialState;
    // Sin resultados (por ejemplo, ningún departamento de ese barrio por debajo del tope) Mercado Libre muestra otra
    // página, sin la lista: es una búsqueda vacía, no un error.
    if (!s && /"event_data",\{[^}]*"total":0[,}]/.test(r.text) && r.text.includes('ui-search-rescue')) {
      return { total: 0, totalPages: 0, page, items: [], skipped: 0, url: r.url };
    }
    if (!s) return { error: ml.blocked(r.status, r.text) ? 'challenge' : 'parse' };
    const seo = new Map(((s.seo && s.seo.schema && s.seo.schema.product_list) || []).map(x => [x.id, x]));
    const total = (s.melidata_track && s.melidata_track.event_data && s.melidata_track.event_data.total) || 0;
    const cards = (s.results || []).map(x => x.polycard).filter(Boolean);
    const items = cards.map(pc => ml.card(pc, seo.get((pc.metadata || {}).id))).filter(Boolean);
    // skipped: emprendimientos (un aviso con muchas unidades), cuentan como vistos para saber si se recorrió todo
    return { total, totalPages: total ? Math.ceil(total / ml.PAGE) : null, page, items, skipped: cards.length - items.length, url: r.url };
  };

  // "Publicado hace 4 meses" -> fecha aproximada
  ml.when = s => {
    const t = (s || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
    const m = t.match(/publicado (hoy|ayer|esta semana|este mes|hace (?:mas de )?(un|una|\d+) (dia|semana|mes|ano))/);
    if (!m) return null;
    let days = 0;
    if (m[1] === 'ayer') days = 1;
    else if (m[1] === 'esta semana') days = 3;
    else if (m[1] === 'este mes') days = 15;
    else if (m[2]) days = (/^\d+$/.test(m[2]) ? +m[2] : 1) * { dia: 1, semana: 7, mes: 30, ano: 365 }[m[3]];
    return new Date(Date.now() - days * 864e5 - 3 * 36e5).toISOString().slice(0, 10);  // (el día de Buenos Aires)
  };

  // Las fotos de la ficha: donde siempre estuvieron, en otro lugar de los datos de la galería o en el HTML
  ml.PIC = /^\d+-ML[A-Z]\d+_\d{6}$/;
  ml.gallery = (c, html) => {
    const ids = [];
    const suma = id => { if (typeof id === 'string' && ml.PIC.test(id) && !ids.includes(id)) ids.push(id); };
    const busca = (o, dentro, n) => {
      if (!o || typeof o !== 'object' || n > 10) return;
      if (dentro) suma(o.id);
      for (const [k, v] of Object.entries(o)) {
        if (dentro && typeof v === 'string') suma(v);
        else busca(v, dentro || /gallery/i.test(k), n + 1);
      }
    };
    busca(c, false, 0);
    if (!ids.length) {
      const doc = new DOMParser().parseFromString(html, 'text/html');
      for (const x of doc.querySelectorAll('[class*="ui-pdp-gallery"] img, img[class*="ui-pdp-gallery"]')) {
        for (const a of ['data-zoom', 'data-src', 'src']) suma((String(x.getAttribute(a) || '').match(/D_[A-Z0-9_]*?(\d+-ML[A-Z]\d+_\d{6})/) || [])[1]);
      }
    }
    return ids.map(ml.pic);
  };
  // Sin fotos: qué trae la página, para saber dónde buscarlas (queda en el registro de la búsqueda)
  ml.pista = (c, html) => {
    const forma = (o, n) => (Array.isArray(o) ? `[${o.length ? forma(o[0], n - 1) : ''}]` : o && typeof o === 'object'
      ? (n > 0 ? `{${Object.entries(o).slice(0, 25).map(([k, v]) => k + (v && typeof v === 'object' ? ':' + forma(v, n - 1) : '')).join(' ')}}` : '{…}') : '');
    const con = Object.keys(c).filter(k => /galler|pictur|photo|media|image/i.test(k));
    return (`partes: ${Object.keys(c).join(' ')} | ${con.map(k => k + '=' + forma(c[k], 3)).join(' ')} | fotos en el HTML: ` +
      new Set(html.match(/\d+-ML[A-Z]\d+_\d{6}/g) || []).size).slice(0, 1500);
  };

  ml.detail = async url => {
    if (ml.afuera()) return falla({ status: DESVIO });
    if (new URL(url, location.href).host !== location.host) return { error: 'host' };
    let r;
    try { r = await getText(url); } catch (e) { return { error: 'fetch ' + e.message }; }
    if (r.status === 404 || r.status === 410) return { error: 'gone', gone: true };
    if (r.status !== 200) return falla(r, ml.blocked(r.status, r.text));
    const pp = ((ml.ctx(r.text) || {}).appProps || {}).pageProps || {};
    const c = (pp.initialState && pp.initialState.components) || null;
    if (!c) return { error: ml.blocked(r.status, r.text) ? 'challenge' : 'noinfo', gone: /publicación (pausada|finalizada)|ya no está disponible/i.test(r.text) };
    const specs = {}, features = [];
    for (const comp of ((c.highlighted_specs_attrs || {}).components || [])) {
      for (const g of comp.specs || []) {
        for (const a of g.attributes || []) {
          if (!a || !a.id) continue;
          if (/^s[ií]$/i.test(a.text)) features.push(a.id);
          else if (!/^no$/i.test(a.text)) specs[a.id] = a.text;
        }
      }
    }
    const loc = ((c.location_and_points || {}).map_info || {}).location || {};
    const header = c.header || {};
    const gallery = ml.gallery(c, r.text).slice(0, 20);
    return {
      ok: true, specs, features,
      description: (c.description && c.description.content) || null,
      lat: parseFloat(loc.latitude) || null, lng: parseFloat(loc.longitude) || null,
      address: clean(header.link_label && header.link_label.label && header.link_label.label.text),
      published_at: ml.when(header.subtitle),
      gallery, fotos_v: 2, ...(gallery.length ? {} : { pista: ml.pista(c, r.text) }),
    };
  };

  // Turnos parejos: cada pedido arranca "gap" ms después del anterior (sin ráfagas, tampoco entre un lote y el que sigue),
  // con un tope de pedidos simultáneos.
  let next = 0;
  const spacer = gap => async () => {
    const now = performance.now(), t = Math.max(now, next);
    next = t + (gap || 0);
    if (t > now) await new Promise(r => setTimeout(r, t - now));
  };

  const pool = async (n, conc, gap, job) => {
    const out = new Array(n), slot = spacer(gap);
    let i = 0;
    const worker = async () => { while (i < n) { const k = i++; await slot(); out[k] = await job(k, slot); } };
    await Promise.all(Array.from({ length: Math.max(1, conc || 3) }, worker));
    return out;
  };

  // Páginas de listados, de una o de varias búsquedas: tasks = [[búsqueda (en opts), página], ...].
  BD.pages = (src, opts, tasks, conc, gap) => pool(tasks.length, conc, gap, async k => {
    try { return await BD[src].list(opts[tasks[k][0]], tasks[k][1]); } catch (e) { return { error: 'js ' + e.message }; }
  });

  // Varias fichas. pocas: de cuáles no hacen falta todas las fotos (ver ap.detail).
  BD.details = (src, urls, conc, gap, pocas) => pool(urls.length, conc, gap, async (k, slot) => {
    try { return await BD[src].detail(urls[k], slot, !!(pocas && pocas[k])); } catch (e) { return { error: 'js ' + e.message }; }
  });

  window.__BD = BD;
  return 'ok';
})();
