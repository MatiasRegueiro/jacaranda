'use strict';

// La caja de buscar entiende frases: «3 ambientes en Palermo hasta 120 mil con balcón» se convierte en filtros. Son
// reglas, sin mandar nada a ningún lado: cada una reconoce un pedazo, lo saca de la frase y dice qué filtro pone; lo que
// queda sin reconocer se sigue buscando como texto en los avisos.

const NUMEROS = { un: 1, uno: 1, una: 1, dos: 2, tres: 3, cuatro: 4, cinco: 5, seis: 6 };
const N = '(\\d{1,2}|un|uno|una|dos|tres|cuatro|cinco|seis)';
const PLATA = '(?:usd |u\\$s ?|us\\$ ?|\\$ ?)?(\\d{1,3}(?:[.,]\\d{3})+|\\d+(?:[.,]\\d+)?) ?(mil|k|lucas|millon(?:es)?|palos?)?(?: (?:de )?(?:usd|dolares|u\\$s|pesos))?';
const HASTA = '(?:hasta|menos de|no mas de|maximo|max|por menos de|debajo de|como mucho)', DESDE = '(?:desde|mas de|minimo|min|al menos|a partir de|arriba de|como minimo)';
const enNumero = t => NUMEROS[t] ?? Number(t);
// "120", "mil" → 120000. Un precio de "120" sin decir "mil" son 120 mil
function enPlata(t, unidad) {
  const n = /^\d{1,3}([.,]\d{3})+$/.test(t) ? Number(t.replace(/[.,]/g, '')) : Number(t.replace(',', '.'));
  const por = /^(millon|palo)/.test(unidad || '') ? 1e6 : unidad ? 1000 : 1;
  return Math.round(n * por * (por === 1 && n < 2000 ? 1000 : 1));
}

const rangoTxt = (a, b, que, uno = que) => (a != null && b != null ? (a === b ? `${fmt(a)} ${a === 1 ? uno : que}` : `${fmt(a)} a ${fmt(b)} ${que}`) : a != null ? `${fmt(a)} ${a === 1 ? uno : que} o más` : `hasta ${fmt(b)} ${b === 1 ? uno : que}`);
const precioFrase = (a, b) => (a != null && b != null ? `USD ${fmt(a)} a ${fmt(b)}` : a != null ? `desde USD ${fmt(a)}` : `hasta USD ${fmt(b)}`);
const marcar = (clave, txt, s = 2) => ({ txt: s === -1 ? `sin ${lower1(txt)}` : s === 1 ? `${lower1(txt)} (deseable)` : txt, hacer: st => { st.tri[clave] = s; } });
const poneRango = (k, a, b, que, uno) => ({ txt: rangoTxt(a, b, que, uno), hacer: st => { st.rng[k] = { min: a, max: b }; } });

// "2 o 3 ambientes", "3 ambientes o más", "hasta 2 dormitorios", "más de 2 baños"
const deCantidad = (k, palabras, que, uno) => [new RegExp(`(?:(${HASTA})|(${DESDE}))? ?${N}(?: ?(?:a|o|y|u|-) ?${N})? ?(?:${palabras})( o mas| para arriba| minimo)?`), m => {
  const a = enNumero(m[3]), b = m[4] ? enNumero(m[4]) : null;
  if (m[1]) return poneRango(k, null, /menos/.test(m[1]) ? a - 1 : a, que, uno);
  if (m[2]) return poneRango(k, m[2] === 'mas de' ? a + 1 : a, null, que, uno);
  return poneRango(k, Math.min(a, b ?? a), m[5] ? null : Math.max(a, b ?? a), que, uno);
}];

const CERCANIAS = { subte: 'tp:s', tren: 'tp:t', metrobus: 'tp:m', premetro: 'tp:p', plaza: 'pv:pv', parque: 'pv:pv', jardin: 'es:i', primaria: 'es:p', secundaria: 'es:s', escuela: 'es:p', colegio: 'es:p' };
const LUGARES_CERCA = Object.keys(CERCANIAS).join('|');
// Cerca de algo; con una distancia, la opción de los filtros que la abarca
const cerca = (que, m) => {
  const r = m && (CERCA_OPTS.find(([v]) => v >= m) || CERCA_OPTS.at(-1))[0], [dim, v] = CERCANIAS[que].split(':');
  return { txt: `${r ? `a ${r} m o menos` : 'cerca'}: ${DIMS[dim].fmt(v).toLowerCase()}`, hacer: st => { st.tri[CERCANIAS[que]] = 2; if (r) st.cercaR = r; } };
};
const publicados = (dias, txt) => ({ txt, hacer: st => { st.pub = dias; st.pubFrom = null; } });
const RUMBOS = { norte: 'N', noreste: 'NE', este: 'E', sudeste: 'SE', sur: 'S', sudoeste: 'SO', oeste: 'O', noroeste: 'NO' };
const TIPOS = { duplex: 'Dúplex', triplex: 'Tríplex', loft: 'Loft', penthouse: 'Penthouse', ph: 'PH', semipiso: 'Semipiso' };
const metros = (a, b, total) => ({ txt: `${rangoTxt(a, b, 'm²')}${total ? ' en total' : ''}`, hacer: st => { st[total ? 'supt' : 'supc'] = { min: a, max: b }; } });
const EN_M2 = '(?:m2|mt2|mts2|mts|metros(?: cuadrados)?)( (?:totales|en total|total))?(?: cubiertos)?';

// Cada regla: [lo que reconoce (sin tildes ni mayúsculas), qué filtro pone]. En orden: lo más específico, antes.
const REGLAS_FRASE = [
  [new RegExp(`(?:con )?expensas (?:de |bajas )?(?:${HASTA}(?: a)? |(?:menores|inferiores|maximas) (?:a|de) )?${PLATA}`), m => gastoExpensas(m)],
  [new RegExp(`(?:${HASTA} )?${PLATA} de expensas`), m => gastoExpensas(m)],
  [/mono ?ambientes?(?: divididos?)?|monos?/, () => ({ txt: 'monoambiente', hacer: st => { st.rng.am = { min: 1, max: 1 }; } })],
  deCantidad('am', 'ambientes?|ambs?\\b\\.?', 'ambientes', 'ambiente'),
  deCantidad('do', 'dormitorios?|dorms?\\b\\.?|habitacion(?:es)?|cuartos?', 'dormitorios', 'dormitorio'),
  deCantidad('ba', 'banos?', 'baños', 'baño'),
  deCantidad('co', 'cocheras', 'cocheras', 'cochera'),
  // "a 300 metros del subte", "a dos cuadras de una plaza": no son metros cuadrados
  [new RegExp(`(?:a )?(?:${HASTA} )?(?:(\\d{2,4}) ?(?:m|mts|metros)|${N} cuadras?)(?: o menos)? (?:del?|a|al)(?: la| las| los| un| una)? (${LUGARES_CERCA})s?`), m => cerca(m[3], m[1] ? Number(m[1]) : enNumero(m[2]) * 100)],
  // "mínimo 45 m2, máximo 60"
  [new RegExp(`(?:de |entre )?(?:${DESDE} )?(\\d{2,3}) ?${EN_M2}(?: o mas)?,? (?:y |pero )?(?:(?:maximo|max|no mas de|como mucho) (\\d{2,3})(?: ?${EN_M2})?(?! (?:mil|k|lucas|usd|dolares) )|(?:hasta|a|y) (\\d{2,3}) ?${EN_M2})`), m => metros(Number(m[1]), Number(m[3] || m[5]), m[2] || m[4] || m[6])],
  [new RegExp(`(?:de|entre)? ?(\\d{2,3}) ?(?:a|y|-) ?(\\d{2,3}) ?${EN_M2}`), m => metros(Number(m[1]), Number(m[2]), m[3])],
  [new RegExp(`${HASTA} (\\d{2,3}) ?${EN_M2}`), m => metros(null, Number(m[1]), m[2])],
  [new RegExp(`(?:de )?(?:${DESDE} )?(\\d{2,3}) ?${EN_M2}(?: o mas)?`), m => metros(Number(m[1]), null, m[2])],
  [new RegExp(`(?:de )?${HASTA} (\\d{1,3}) anos(?: de antiguedad)?`), m => ({ txt: `hasta ${m[1]} años`, hacer: st => { st.antig = { min: null, max: Number(m[1]) }; } })],
  // "entrega hasta marzo de 2027", "que se entregue en 03/2027", "posesión 2027"
  [new RegExp(`(?:que )?(?:se )?(?:con )?(?:fecha de )?(?:entregas?|entreguen?|posesion)(?: estimada)?(?: (?:en|para))? ?(?:(${HASTA}|antes de|para antes de)|(${DESDE}|despues de))? ?(?:(${MESES.join('|')})|(\\d{1,2}) ?/)? ?(?:del? )?(20[2-4]\\d)`), m => entregaFrase(m)],
  [/(?:que no (?:sean?|esten?) (?:en|de) |sin |no en )(?:pozo|construccion)/, () => ({ txt: 'sin los de pozo', hacer: st => { for (const k of CLAVES_OBRA) st.tri[k] = -1; } })],
  [/(?:en|de|desde) (?:el )?pozo|(?:en )?pre ?-?venta/, () => marcar('an:En pozo', 'en pozo')],
  [/(?:en|de) (?:plena )?construccion/, () => marcar('an:En construcción', 'en construcción')],
  [/en obra/, () => ({ txt: 'en obra', hacer: st => { st.tri['an:En pozo'] = st.tri['an:En construcción'] = 2; } })],
  [/a estrenar/, () => marcar('an:A estrenar', 'a estrenar')],
  [/\busados?/, () => ({ txt: 'usado', hacer: st => { for (const k of [...CLAVES_OBRA, 'an:A estrenar']) st.tri[k] = -1; } })],
  [new RegExp(`(?:entre|de|desde) ${PLATA} (?:y|a|hasta) ${PLATA}`), m => { const b = enPlata(m[3], m[4]), a = enPlata(m[1], m[2] || (Number(m[1]) < 2000 ? m[4] : '')); return precio(a, b); }],
  [new RegExp(`${PLATA} ?(?:a|-) ?${PLATA}`), m => { const b = enPlata(m[3], m[4]); return m[4] || Number(m[3].replace(/[.,]/g, '')) >= 10000 ? precio(enPlata(m[1], m[2] || (Number(m[1]) < 2000 ? m[4] : '')), b) : null; }],
  [new RegExp(`${HASTA}(?: los)? ${PLATA}`), m => precio(null, enPlata(m[1], m[2]))],
  [new RegExp(`${DESDE}(?: los)? ${PLATA}`), m => precio(enPlata(m[1], m[2]), null)],
  [new RegExp(`(?:por |de )?${PLATA}`), m => (m[2] || /usd|dolar|u\$s|us\$/.test(m[0]) || enPlata(m[1]) === Number(m[1].replace(/[.,]/g, '')) ? precio(null, enPlata(m[1], m[2])) : null)],
  [new RegExp(`(?:cerca|al lado|proximo|a pasos) (?:del?|a|al)(?: la| las| los| un| una)? (${LUGARES_CERCA})s?`), m => cerca(m[1])],
  [/(?:en )?(?:calles? |zonas? )?(?:tranquil[oa]s?|silencios[oa]s?)|sin ruidos?/, () => ({ txt: 'calle tranquila', hacer: st => { st.maxNoise = 70; } })],
  [/(?:que )?no (?:se inunden?|sea inundable|inundable)|sin inundacion(?:es)?/, () => ({ txt: 'fuera de zonas inundables', hacer: st => { st.avoidFlood = true; } })],
  [/(?:en )?(?:zonas?|barrios?) segur[oa]s?/, () => ({ txt: 'sin las zonas con más robos', hacer: st => { st.maxCrime = 75; } })],
  [/(?:publicad[oa]s? )?(?:en |de )?(?:esta semana|la ultima semana|los ultimos 7 dias)/, () => publicados(7, 'de la última semana')],
  [/(?:publicad[oa]s? )?(?:en |de )?(?:este mes|el ultimo mes|los ultimos 30 dias)/, () => publicados(30, 'del último mes')],
  [/(?:publicad[oa]s?|nuev[oa]s?) (?:de )?(?:hoy|ayer)(?: o ayer)?/, () => publicados(1, 'de hoy o ayer')],
  [/(?:que )?(?:bajaron?|bajo|con baja) de precio|rebajad[oa]s?|retasad[oa]s?/, () => ({ txt: 'bajaron de precio', hacer: st => { st.onlyDrop = true; } })],
  [/oportunidad(?:es)?|gangas?|mas baratos? que (?:los |sus )?parecidos/, () => ({ txt: 'más baratos que parecidos', hacer: st => { st.onlyDeal = true; } })],
  [/(?:al |de )?contrafrente/, () => marcar('di:Contrafrente', 'contrafrente')],
  [/(?:al |de )frente/, () => marcar('di:Frente', 'al frente')],
  [/(?:con )?(?:orientacion|orientad[oa]s?|que mire|mirando|vista)(?: al?)? (norte|noreste|este|sudeste|sudoeste|sur|noroeste|oeste)/, m => marcar(`or:${RUMBOS[m[1]]}`, `orientación ${m[1]}`)],
  [/\b(duplex|triplex|loft|penthouse|ph|semipiso)s?/, m => marcar(`su:${TIPOS[m[1]]}`, TIPOS[m[1]])],
];
function entregaFrase(m) {
  const mes = m[3] ? MESES.indexOf(m[3]) + 1 : Number(m[4]) || null, dia = n => Number(m[5]) * 100 + n;
  if (mes > 12) return null;
  const r = m[1] ? { min: null, max: dia(mes || 12) } : m[2] ? { min: dia(mes || 1), max: null } : { min: dia(mes || 1), max: dia(mes || 12) };
  return { txt: `entrega ${entregaRango({ entrega: r })}`, hacer: st => { st.entrega = r; } };
}
function gastoExpensas(m) { const v = enPlata(m[1], m[2]); return { txt: `expensas hasta $ ${fmt(v)}`, hacer: st => { st.expmax = v; } }; }
const precio = (a, b) => ((a ?? b) < 10000 || (b ?? a) > 2e7 ? null : { txt: precioFrase(a, b), hacer: st => { st.price = { min: a, max: b }; } });

// Otras formas de decir cada característica (además de su nombre)
const OTRAS_PALABRAS = {
  apto_credito: ['credito hipotecario', 'credito'], cochera: ['garage', 'garaje', 'estacionamiento'], mascotas: ['mascotas', 'perros?', 'gatos?'], aire: ['aire', 'split'], aire_pre: ['pre ?-?instalacion(?: (?:de|para))?(?: aire(?: acondicionado)?| split)?'], pileta: ['piscina'],
  luminoso: ['luminos[oa]s?', 'mucha luz', 'buena luz'], gimnasio: ['gym'], seguridad: ['vigilancia', 'seguridad'], amoblado: ['amueblad[oa]', 'muebles'], encargado: ['portero'], suite: ['en suite', 'suite'],
  dependencia: ['dependencia'], lavarropas: ['lavarropas'], cancha: ['cancha'], cowork: ['coworking'], reciclado: ['reciclad[oa]', 'renovad[oa]'], cocina_separada: ['cocina independiente'], calefaccion: ['calefaccion'],
  spa: ['sauna', 'spa', 'hidromasaje'], vista_abierta: ['buena vista'], bicicletero: ['bicis'], solo_anafe: ['anafe'],
};
// Palabras que no dicen nada por sí solas
const RELLENO = new Set(('a al algo alguno alquilar amplio aprox apto barato barrio barrios busco buscar buscando cerca ciudad como con cualquier de del departamento departamentos depto deptos dpto dolares donde el en entre era es esta este estos etc favor '
  + 'gustaria hay la las lindo lo los mas me mi necesito ni no o para pero por preferentemente propiedad que quiero quisiera se sea ser si sobre su acepta acepte acepten admita admite permita permite tenga tener tengan tenga todo todos u un una unidad unos usd venta ver y zona zonas caba capital').split(' '));

const escRe = s => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

// Los lugares que se pueden nombrar: { texto sin tildes → clave del filtro }. "Urquiza" también es Villa Urquiza.
function lugaresDeFrase() {
  const out = new Map(), barrios = [...(S.meta.barrios || []), ...(S.meta.barrios_resto || []), ...(S.meta.partidos || [])];
  for (const b of barrios) if (/^(Villa|Nueva) (?!del )\S{5,}/.test(b)) out.set(fold(b.replace(/^\S+ /, '')), [`b:${b}`, b]);
  for (const z of Object.keys(S.counts?.zo || {})) if (z.length > 3) out.set(fold(z), [`zo:${z}`, z]);
  for (const b of barrios) out.set(fold(b), [`b:${b}`, b]);
  return out;
}

// Lee la frase: { partes: [{ txt, hacer(st), lugar }], resto: [palabras sin reconocer] }
function leerFrase(texto) {
  let s = ` ${fold(texto).replace(/m²/g, 'm2').replace(/[¿?¡!;:"“”«»()]/g, ' ').replace(/,(?!\d)|\.(?!\d)/g, ' ').replace(/\s+/g, ' ')} `;
  const partes = [];
  // saca lo reconocido (deja un espacio, para no pegar palabras); el orden de las partes es el de la frase
  const probar = (re, hacer) => {
    for (let vuelta = 0; vuelta < 8; vuelta++) {
      const m = new RegExp(`(?<= )(?:${re.source})(?= )`).exec(s), parte = m && hacer(m);
      if (!parte) return;
      partes.push({ ...parte, en: m.index });
      s = `${s.slice(0, m.index)}${' '.repeat(m[0].length)}${s.slice(m.index + m[0].length)}`;
    }
  };
  // Los lugares, primero: "Parque Chas" no es un parque, ni "Villa del Parque" una plaza
  const lugares = lugaresDeFrase(), nombres = [...lugares.keys()].sort((a, b) => b.length - a.length).map(escRe).join('|');
  if (nombres) probar(new RegExp(`(sin |menos |salvo |excepto |fuera de |(?:que )?no (?:sean? |este |esten |quede )?(?:en )?)?(?:(?:en |por |de )?(?:el barrio |la zona |zona )?(?:de )?)(${nombres})`), m => ({ ...marcar(...lugares.get(m[2]), m[1] ? -1 : 2), lugar: true }));
  for (const [re, hacer] of REGLAS_FRASE) probar(re, hacer);
  const caract = new Map();
  for (const f of S.meta.features || []) for (const p of [escRe(fold(f.label)), ...(OTRAS_PALABRAS[f.key] || [])]) caract.set(p, f);
  const formas = [...caract.keys()].sort((a, b) => b.length - a.length);
  for (const p of formas) {
    probar(new RegExp(`(?:(sin |ni |que no tenga )|(?:con |que tenga |tenga |y |e )?)(?:una? |buen |lindo )?(?:${p})( si se puede| si es posible| de ser posible| ojala| preferentemente)?`),
      m => marcar(`f:${caract.get(p).key}`, caract.get(p).label, m[1] ? -1 : m[2] ? 1 : 2));
  }
  partes.sort((a, b) => a.en - b.en);
  return { partes, resto: s.split(/\s+/).filter(w => w && !RELLENO.has(w) && !/^\W+$/.test(w)) };
}

// ¿Se toma como filtros (con Enter)? Si dice al menos dos cosas, o una y no sobra nada
const esFrase = f => f.partes.length > 1 || (f.partes.length === 1 && !f.resto.length);
// Mientras se escribe, ¿se busca además como texto? Una palabra sí ("terraza"); una frase o un número ("hasta 120 mil") no
const tambienTexto = (f, texto) => !(esFrase(f) && (f.partes.length > 1 || /\d/.test(texto)));

// Debajo de la caja: qué filtros salen de lo que se está escribiendo
function mostrarFrase(texto) {
  const f = texto.length > 2 ? leerFrase(texto) : { partes: [], resto: [] }, caja = $('#frase');
  mostrarFrase.leida = f;
  caja.hidden = !f.partes.length;
  if (!f.partes.length) return f;
  caja.innerHTML = `<button type="button" id="fraseUsar"><span>Filtrar por</span> ${f.partes.map(p => `<b>${esc(p.txt)}</b>`).join(' ')}<i class="primary small">Aplicar</i></button>
    ${f.resto.length ? `<p class="hint">y buscar «${esc(f.resto.join(' '))}» en el texto de los avisos</p>` : ''}`;
  return f;
}

// Pone los filtros de la frase sobre los que ya hay (los barrios nombrados reemplazan a los anteriores)
async function usarFrase() {
  const f = mostrarFrase.leida;
  if (!f?.partes.length) return;
  const st = S.state;
  if (f.partes.some(p => p.lugar)) for (const k of Object.keys(st.tri)) if (/^(b|zo|cm):/.test(k)) delete st.tri[k];
  for (const p of f.partes) p.hacer(st);
  marcarObra(st);
  st.q = f.resto.join(' ');
  $('#q').value = st.q;
  $('#frase').hidden = true;
  await runSearch(st.q);
  S.favView = S.simView = null;
  renderFilters();
  saveState();
  refresh();
  toast(`Listo: ${f.partes.map(p => p.txt).join(', ')}. Los filtros están arriba de la lista.`, 5000);
}
