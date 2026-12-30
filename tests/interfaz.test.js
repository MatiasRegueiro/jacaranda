// Pruebas de la interfaz (los scripts comunes de docs/js/): la lógica que no depende de la pantalla.
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import test from "node:test";
import { cargar, plano } from "./cargar.mjs";

// ---------------------------------------------------------------------------
// Textos
// ---------------------------------------------------------------------------

test("los textos en mayúsculas pasan a minúsculas con iniciales (y las siglas quedan)", () => {
  const { tidy } = cargar(["SIGLAS", "MENORES", "tidy"]);
  assert.equal(tidy("AV. SANTA FE AL 3200"), "Av. Santa Fe al 3200");
  assert.equal(tidy("PH EN PALERMO CON SUM"), "PH en Palermo con SUM");
  assert.equal(tidy("Ya está bien escrito"), "Ya está bien escrito");
  assert.equal(tidy("matias santoro", true), "Matias Santoro");
  const { direccion } = cargar(["SIGLAS", "MENORES", "tidy", "piso", "direccion"]);
  assert.equal(direccion({ a: "MELIAN AL 3200", un: "3° B" }), "Melian al 3200, 3° B");
  assert.equal(direccion({ a: "Melian al 3200", un: "3°" }), "Melian al 3200, piso 3");
  assert.equal(direccion({ a: "Defensa 300, Piso 2" }), "Defensa 300, Piso 2");
  assert.equal(direccion({}), "");
});

test("el escape de HTML cubre comillas y menores", () => {
  const { esc } = cargar(["esc"]);
  assert.equal(esc(`<a href="x" onclick='y'>&</a>`), "&lt;a href=&quot;x&quot; onclick=&#39;y&#39;&gt;&amp;&lt;/a&gt;");
  assert.equal(esc(null), "");
});

test("los enlaces de afuera solo pueden ser web (y a los portales que se leen)", () => {
  const { safeUrl, listingUrl, safeImg } = cargar(["safeUrl", "PORTALES", "listingUrl", "safeImg"]);
  assert.equal(safeUrl(["javascript", "alert(1)"].join(":")), "#");
  assert.equal(safeUrl("https://x.com/a"), "https://x.com/a");
  assert.equal(listingUrl("https://www.zonaprop.com.ar/propiedades/-1.html"), "https://www.zonaprop.com.ar/propiedades/-1.html");
  assert.equal(listingUrl("https://zonaprop.com.ar.malo.com/x"), "#");
  assert.equal(safeImg("http://img.com/a.jpg"), "https://img.com/a.jpg");
  assert.equal(safeImg("data:image/png;base64,xx"), "");
});

test("desde cuándo está publicado: lo que dice Zonaprop o, si no está ahí, otro portal", () => {
  const HOY = "2026-12-27", daysSince = (d) => Math.round((Date.parse(HOY) - Date.parse(d)) / 864e5);
  const f = cargar(["publicadoEn", "hacePublicado", "publicadoHTML", "listY", "plural", "dmy"], {
    daysSince, daysText: (d) => ({ 0: "hoy", 1: "ayer" })[daysSince(d)] || `hace ${daysSince(d)} días`, fmt: (n) => n.toLocaleString("es-AR"), icono: () => "",
  });
  const PORTALES = { zonaprop: "Zonaprop", argenprop: "Argenprop", cabaprop: "Cabaprop", mercadolibre: "Mercado Libre" };
  const aviso = (source, published_at, active = 1) => ({ source, label: PORTALES[source], published_at, active });
  const dice = (det, x = {}) => f.publicadoHTML({ fs: "2026-12-20", ...x }, det).replace(/<[^>]+>/g, "");
  assert.equal(dice([aviso("argenprop", null), aviso("zonaprop", "2026-09-02T16:22:15Z")]), "Publicado hace 116 días en Zonaprop (02/09/2026).");
  // a las 22 de Buenos Aires ya es mañana en Greenwich
  assert.equal(dice([aviso("zonaprop", "2026-12-27T01:00:00Z")]), "Publicado ayer en Zonaprop (26/12/2026).");
  assert.equal(dice([aviso("zonaprop", "2026-12-27T14:00Z")]), "Publicado hoy en Zonaprop (27/12/2026).");
  assert.equal(dice([aviso("zonaprop", "2023-09-10")]), "Publicado hace 1.204 días (más de 3 años) en Zonaprop (10/09/2023).");
  // dos veces en el mismo portal: el más viejo de los que siguen
  assert.equal(dice([aviso("zonaprop", "2026-12-01"), aviso("zonaprop", "2026-11-17"), aviso("zonaprop", "2025-01-01", 0)]), "Publicado hace 40 días en Zonaprop (17/11/2026).");
  // en otro, desde bastante antes
  assert.equal(dice([aviso("mercadolibre", "2026-04-20"), aviso("cabaprop", "2026-11-20T12:00:00.000000Z"), aviso("zonaprop", "2026-12-01")]),
    "Publicado hace 26 días en Zonaprop (01/12/2026). En Mercado Libre está desde antes: hace unos 8 meses.");
  assert.equal(dice([aviso("cabaprop", "2026-11-20T12:00:00Z"), aviso("zonaprop", "2026-12-01")]), "Publicado hace 26 días en Zonaprop (01/12/2026).");
  // sin Zonaprop. Mercado Libre, sin la fecha: es aproximada
  assert.equal(dice([aviso("argenprop", null), aviso("mercadolibre", "2026-11-22")]), "Publicado hace unas 5 semanas en Mercado Libre.");
  assert.equal(dice([aviso("mercadolibre", "2025-06-01")]), "Publicado hace más de 1 año en Mercado Libre.");
  assert.equal(dice([aviso("cabaprop", "2026-12-23T03:23:45.594000Z")]), "Publicado hace 4 días en Cabaprop (23/12/2026).");
  // no se sabe, ya no está o no llegó la ficha
  assert.equal(dice([aviso("argenprop", null)]), "No se sabe desde cuándo está publicado: Argenprop no lo dice. Jacarandá lo vio por primera vez hace 7 días.");
  assert.equal(dice([aviso("argenprop", null), aviso("mercadolibre", null)]), "No se sabe desde cuándo está publicado: Argenprop y Mercado Libre no lo dicen. Jacarandá lo vio por primera vez hace 7 días.");
  assert.equal(dice([aviso("zonaprop", "2026-09-02", 0)], { gn: "2026-12-26" }), "Se publicó el 02/09/2026 en Zonaprop.");
  assert.equal(dice([], { pu: "2026-12-07" }), "Publicado hace 20 días.");
  assert.equal(dice([]), "");
});

test("por qué se descartó: una frase con los motivos comunes y lo que se escribió", () => {
  const f = cargar(["MOTIVOS", "partesDe", "comunesDe", "otroDe", "juntarMotivo", "fold", "lower1", "conMayuscula"]);
  const frase = "Caro, poca luz, no entra la mesa, SUM feo";
  assert.equal(f.juntarMotivo(["Caro", "Poca luz"], "no entra la mesa,SUM feo "), frase);
  assert.deepEqual(plano(f.comunesDe(frase)), ["Caro", "Poca luz"]);
  assert.equal(f.otroDe(frase), "no entra la mesa, SUM feo");
  assert.equal(f.juntarMotivo([], "no entra la mesa"), "No entra la mesa");
  assert.equal(f.juntarMotivo([], " , "), "");
  assert.deepEqual([plano(f.comunesDe(null)), f.otroDe(null)], [[], ""]);
  // escrito a mano es lo mismo; parecido, no
  assert.deepEqual(plano(f.comunesDe("UBICACION, carolina")), ["Ubicación"]);
});

test("la foto entera de cada portal, y la de siempre si no está", () => {
  const { fotoGrande: f, srcGrande } = cargar(["fotoGrande", "srcGrande", "safeImg", "esc"]);
  const zp = "https://imgar.zonapropcdn.com/avisos/1/00/60/72/21/37";
  assert.equal(f(`${zp}/720x532/2092755879.jpg?isFirstImage=true`), `${zp}/1200x1200/2092755879.jpg`);
  assert.equal(f("https://http2.mlstatic.com/D_NQ_NP_780422-MLA119003463664_112026-O.webp"), "https://http2.mlstatic.com/D_NQ_NP_780422-MLA119003463664_112026-F.webp");
  const otra = "https://www.argenprop.com/static-content/30633661/9ecab425.jpg";
  assert.equal(f(otra), otra);
  assert.equal(srcGrande(otra), `src="${otra}" referrerpolicy="no-referrer"`);
  assert.equal(srcGrande(`${zp}/720x532/1.jpg`), `src="${zp}/1200x1200/1.jpg" data-chica="${zp}/720x532/1.jpg" referrerpolicy="no-referrer"`);
});

// ---------------------------------------------------------------------------
// Las tarjetas: escala de precio, parecidos, orden, etiquetas de la foto y datos viejos
// ---------------------------------------------------------------------------

test("la escala de precio: los cortes de los parecidos y dónde cae este", () => {
  const g = { sanos: [2100, 2000, 2200, 2300, 2400, 2500, 2600, 2700, 3000, 2800] };
  const f = cargar(["simStats", "priceScaleHTML", "DEAL", "esc", "fmt", "NUM"], { Intl });
  const st = f.simStats(g);
  assert.deepEqual(plano(st), { n: 10, p10: 2100, p25: 2200, p50: 2500, p75: 2700, p90: 2800 });
  assert.equal(f.simStats({ sanos: [] }), null);
  const x = { m2: 1900, _c: { g, n: 9, d: -24 } };
  const html = f.priceScaleHTML(x);
  assert.match(html, /class="pscale barato"/);
  assert.match(html, /aria-label="Precio por m² comparado con 9 parecidos: la mitad pide entre USD 2\.200 y USD 2\.700; este pide USD 1\.900, 24 % menos que el del medio\."/);
  assert.match(html, /class="ps-dot" style="left:5.5%"/);  // el más barato de todos, cerca de la punta
  assert.equal(f.priceScaleHTML({ m2: 2000 }), "");  // sin parecidos, sin escala
  assert.match(f.priceScaleHTML({ m2: 2500, _c: { g, n: 9, d: 0 } }), /pscale habitual.*igual que el del medio/s);
});

test("los parecidos: mismo grupo, comparables y sin datos para revisar", () => {
  const de2 = {}, de3 = {}, palermo = {};
  const y = (id, g, extra = {}) => ({ id, m2: 2000, b: "Palermo", _sk: [null, g, palermo], _q: [], ...extra });
  const items = [y("a", de2), y("b", de2), y("c", de3), y("d", de2, { _q: ["raro"] }), y("e", de2, { aq: [1, "e"] })];
  const f = cargar(["similarItems", "comparable"], { S: { items } });
  assert.deepEqual(f.similarItems({ _c: { lvl: 1, g: de2 } }).map((x) => x.id), ["a", "b"]);
  assert.deepEqual(plano(f.similarItems({})), []);
});

test("con quiénes se compara el precio de cada uno", () => {
  // en Palermo, 10 de dos ambientes usados y 3 a estrenar; en Boedo, 2
  const y = (id, b, an, m2, mas = {}) => ({ id, b, am: 2, an, m2, p: m2 * 40, sc: 40, t: "", ...mas });
  const items = [
    ...Array.from({ length: 10 }, (_, i) => y(`u${i}`, "Palermo", 30, 2000 + i * 10)),
    ...Array.from({ length: 3 }, (_, i) => y(`n${i}`, "Palermo", 0, 3000)),
    y("caro", "Palermo", 30, 9000), y("anticipo", "Palermo", 0, 800, { eo: "En pozo" }), y("pocos", "Boedo", 30, 2000), y("sin", "Boedo", 30, 2000), y("nada", undefined, 30, 2000),
  ];
  const S = { items };
  const f = cargar(["analyze", "grupo", "subgrupo", "gruposDe", "medio", "similar", "comparable", "oddData", "ambGroup", "antGroup", "grupoDe", "AMB_TXT", "ANT_TXT",
    "MIN_PARECIDOS", "median", "enObra", "pozoDudoso", "fmt", "NUM"], { S, Intl });
  f.analyze();
  const de = (id) => items.find((x) => x.id === id);
  // un usado, con los otros 9 de su grupo: el caro no cuenta (es un dato raro)
  assert.deepEqual([de("u0")._c.n, de("u0")._c.med, de("u0")._c.d, f.grupoDe(de("u0")._c)], [9, 2045, -2, "departamentos de 2 ambientes de 21 a 50 años"]);
  assert.match(de("caro")._q[0], /más del doble/);
  assert.equal(de("caro")._c, null);
  // de a estrenar hay pocos: con todos los de dos ambientes
  assert.deepEqual([de("n0")._c.n, f.grupoDe(de("n0")._c)], [12, "departamentos de 2 ambientes"]);
  assert.equal(de("anticipo")._ant, 2060);
  assert.match(de("anticipo")._q[0], /parece ser solo el anticipo/);
  assert.deepEqual([de("pocos")._c, de("nada")._c], [null, null]);
});

test("el orden de la lista: por dos claves, y los empatados por fecha y precio", () => {
  const items = [
    { id: "a", p: 90000, m2: 2000, pu: "2026-12-01", fs: "2026-12-02" }, { id: "b", p: 80000, m2: 2000, fs: "2026-12-20" },
    { id: "c", p: 70000, m2: 1500, pu: "2026-12-20", fs: "2026-12-21" }, { id: "d", pu: "2026-11-30", fs: "2026-12-21" },
    { id: "e", p: 10000, aq: [10000, ""], pu: "2026-12-10", fs: "2026-12-21" },
  ];
  const S = { state: { sort: "score", sort2: "" }, evals: new Map([["d", { score: 1, max: 2 }]]) };
  const f = cargar(["sortItems", "SORT_KEYS", "SORT_TIE", "sortMode", "dia", "totalPrice"], { S });
  const orden = (sort, sort2 = "") => {
    Object.assign(S.state, { sort, sort2 });
    const arr = items.slice();
    f.sortItems(arr);
    return arr.map((x) => x.id).join("");
  };
  assert.equal(orden("score"), "dcbea");  // el que cumple más; después, los más nuevos y, el mismo día, el más barato
  assert.equal(orden("price_asc"), "cbaed");  // sin precio total (o solo el anticipo), al final
  assert.equal(orden("m2_asc", "price_asc"), "cbaed");
  assert.equal(orden("m2_asc", "new"), "cbaed");
  assert.equal(orden("new"), "cbead");
  assert.equal(orden("near"), "dcbea");  // sin un lugar elegido, el de siempre
});

test("etiquetas sobre la foto: a estrenar primero y hasta dos", () => {
  const f = cargar(["photoTags", "PHOTO_TAGS"], {
    enObra: (x) => x.eo === "En construcción", pozoDudoso: () => false, featLabel: (k) => k.toUpperCase(),
  });
  const tags = (x) => plano(f.photoTags({ f: {}, ...x })).map((t) => t[1]);
  assert.deepEqual(tags({ an: 0, f: { pileta: 1, balcon: 1, terraza: 1 } }), ["A estrenar", "PILETA"]);
  assert.deepEqual(tags({ an: 5, f: { balcon: 1, cochera: 1, terraza: 2 } }), ["BALCON", "COCHERA"]);  // (2: lo dice la descripción)
  assert.deepEqual(tags({ an: 0, eo: "En construcción" }), []);
});

test("los datos que se cargan a mano avisan cuando quedan viejos", () => {
  const { dataDate, staleHTML } = cargar(["MESES", "dataDate", "staleHTML"]);
  const ymd = (d) => [d.getFullYear(), d.getMonth() + 1, d.getDate()];
  assert.deepEqual(ymd(dataDate("noviembre de 2026")), [2026, 11, 30]);  // sin día: todo el mes
  assert.deepEqual(ymd(dataDate("1 de noviembre de 2026")), [2026, 11, 1]);
  assert.deepEqual(ymd(dataDate("2026-12-20")), [2026, 12, 20]);
  assert.equal(dataDate("hace poco"), null);
  const hoy = new Date(2026, 11, 21);
  assert.equal(staleHTML("noviembre de 2026", 45, hoy), "");
  assert.match(staleHTML("1 de noviembre de 2026", 45, hoy), /Tiene más de 45 días/);
  assert.equal(staleHTML("algo raro", 45, hoy), "");
});

// ---------------------------------------------------------------------------
// La ficha y las búsquedas
// ---------------------------------------------------------------------------
test("el token: aviso dos semanas antes de que venza, y después", () => {
  const { textoVencimiento } = cargar(["textoVencimiento", "dmy", "todayISO", "isoDate"]);
  assert.equal(textoVencimiento("2027-03-01", "2027-02-01"), "");  // falta un mes
  for (const v of ["", "nunca"]) assert.equal(textoVencimiento(v, "2027-02-01"), "", v);
  assert.match(textoVencimiento("2027-03-01", "2027-02-20", { admin: true }), /vence el 01\/03\/2027 \(en 9 días\).*Ajustes → Token/);
  assert.match(textoVencimiento("2027-03-01", "2027-02-28", { adminNombre: "Matías" }), /mañana.*Avisale a Matías/);
  assert.match(textoVencimiento("2027-03-01", "2027-03-05"), /venció el 01\/03\/2027/);
});

test("en la ficha, cada inmobiliaria se nombra una sola vez", () => {
  const { avisosHTML } = cargar(["avisosHTML", "irAlAviso", "priceHTML", "fold", "esc", "listY", "icono", "ICONOS", "fmt", "NUM"], { Intl });
  const publica = (...nombres) => /Publican?: ([^<]*)</.exec(avisosHTML({ p: 1, pc: "USD" }, nombres.map((inmobiliaria) => ({ url: "#", portal: "Zonaprop", inmobiliaria, precio: "", activo: true, otros: [] }))))[1];
  assert.equal(publica("ONE BROKERS Argentina", "Onebrokers"), "ONE BROKERS Argentina");
  assert.equal(publica("C21 Gisi LM SA CUCICBA 9906", "C21GISILM", "Toribio Achával"), "C21 Gisi LM SA y Toribio Achával");
  assert.equal(publica("Le Brique Propiedades", "LEBRIQUEPROPIEDADES"), "Le Brique Propiedades");
  assert.equal(publica("Lis", "Lisandro Olmos"), "Lis y Lisandro Olmos");
});

test("qué trajo una búsqueda", () => {
  const f = cargar(["loQueTrajo", "novedadesHTML", "fmt", "NUM"], { Intl });
  const dice = (p) => f.loQueTrajo(p).replaceAll(/<\/?b>/g, "");
  assert.equal(dice({ nuevos: 0, bajas_precio: 0 }), "No hay departamentos nuevos desde la búsqueda anterior.");
  assert.equal(dice({ nuevos: 12, bajas_precio: 1 }), "12 departamentos nuevos y 1 bajó de precio.");
  // después de borrar todo no hay con qué comparar
  assert.equal(dice({ desde_cero: true, nuevos: 0, sumados: 31328 }),
    "Se bajó todo de nuevo: 31.328 departamentos. Desde la próxima búsqueda, los que aparezcan se marcan como nuevos.");
  // con un barrio agregado a la búsqueda
  assert.equal(dice({ nuevos: 0, sumados: 850 }),
    "En los barrios de siempre no hay departamentos nuevos. De los barrios que se buscaron por primera vez se sumaron 850 departamentos, que no se marcan como nuevos.");
  assert.equal(dice({ nuevos: 1, sumados: 1 }), "1 departamento nuevo. De los barrios que se buscaron por primera vez se sumó 1 departamento, que no se marca como nuevo.");
});

test("cómo va una búsqueda: cada portal, cuánto falta y cuándo termina", (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: new Date("2026-12-24T12:00:00Z") });
  const f = cargar(["avanceHTML", "resumenHTML", "cerrando", "TERMINADA", "NO_ENTERO", "FASE", "minsTxt", "horaCorta", "nombreDelPortal", "loQueTrajo", "novedadesHTML", "fmt", "NUM"],
    { Intl, Date, store: () => null, S: { meta: { sources: { zonaprop: "Zonaprop", mercadolibre: "Mercado Libre" } } }, esc: String, dec: String });
  const zp = { fase: "fichas", hechas: 50, total: 200, eta: 600, mensaje: "Fichas: 50 de 200" }, ml = { fase: "fichas", hechas: 10, total: 40, eta: 60 };
  const avance = (portals, mas = {}) => f.avanceHTML({ portals, ...mas }).html;
  const hora = f.horaCorta(new Date(Date.now() + 600000));
  let html = avance({ zonaprop: zp, mercadolibre: ml });
  assert.ok(html.includes(`termina aprox. a las ${hora}`), html); // (el que más tarda)
  assert.match(html, /width:25\.0%[\s\S]*Fichas: 50 de 200 · faltan ~10 min/);
  // mientras alguno lee los listados no se sabe
  for (const fase of ["listados", "esperando"]) assert.match(avance({ zonaprop: zp, mercadolibre: { fase } }), /calculando cuánto falta/);
  // los que terminaron, llenos; todos, ordenando
  html = avance({ zonaprop: { ...zp, fase: "listo", eta: 0 }, mercadolibre: { fase: "incompleto", mensaje: "Quedó incompleto: Palermo" } }, { mensaje: "Ordenando…" });
  assert.equal(html.match(/width:100\.0%/g).length, 2);
  assert.match(html, /Terminando <span class="run-eta">Ordenando…/);
  assert.match(avance({ zonaprop: zp }, { lo_nuevo: "x", nuevos: 3 }), /Lo nuevo ya está en la lista[\s\S]*<b>3<\/b> departamentos nuevos/);
  assert.match(avance({}, { mensaje: "Esperando a la PC" }), /Esperando a la PC/);
  // al terminar: qué portal quedó por la mitad, y por qué
  const fin = f.resumenHTML({ status: "parcial", mensaje: "Terminó, pero Mercado Libre quedó incompleto", nuevos: 1, portals: { zonaprop: { fase: "listo" }, mercadolibre: { fase: "incompleto", mensaje: "faltan avisos" } } });
  assert.equal(fin.clase, "done warn");
  assert.match(fin.html, /<b>Mercado Libre:<\/b> faltan avisos/);
  assert.equal(f.resumenHTML({ status: "ok", portals: {} }).clase, "done");
});

test("la zona: lo que la Ciudad no publicó se dice, en vez de callarlo", () => {
  const { entornoHTML } = cargar(
    ["entornoHTML", "dayDb", "noiseBand", "noiseWord", "NOISE_DAY", "NOISE_NIGHT", "isFlood", "floodText", "crimeText", "crimeWord"],
    { S: { meta: { delitos_anio: 2025 } }, esc: String, fmt: String, isPartido: (b) => b === "Vicente López", JACA_ICON: "" },
  );
  const dice = (x) => entornoHTML({ b: "San Nicolás", ...x }).replace(/<[^>]+>/g, "|").replace(/\|+/g, "|");
  assert.match(dice({ rd: 70, rn: 65 }), /Ruido\|Día y noche, lo común en una calle con tránsito \(70–75 dBA y 65–70 dBA\)\|/);
  // la Comuna 1 no está en el mapa de día; y si el de día da menos que el de noche, está mal
  for (const x of [{ rn: 60 }, { rd: 55, rn: 60 }]) assert.match(dice(x), /De noche, calle tranquila para la Ciudad \(60–65 dBA\)\. De día, la Ciudad no publicó el dato/);
  assert.match(dice({}), /Ruido\|La Ciudad no tiene el dato de esta cuadra/);
  assert.match(dice({ rn: 60 }), /Inundación\|Fuera de las zonas/);
  assert.match(dice({ rn: 60, sa: "c" }), /marcó como crítico/);
  assert.match(dice({ rn: 60, dl: [206, 80] }), /206 denunciados en 2025 a menos de 300 m: más que en el 80 % de la Ciudad/);
  assert.match(dice({ rn: 60, dl: [40, 12] }), /menos que en el 88 % de la Ciudad/);
  assert.match(dice({ rn: 60 }), /Boliches\|Ninguno a menos de 500 m/);
  assert.match(dice({ rn: 60, bo: [1, 120, "Uno"] }), /Uno a menos de 300 m; el más cercano, Uno, a 120 m/);
  assert.match(dice({ b: "Vicente López" }), /no cubren Vicente López/);
});

test("los botones que nombra un texto se ven como botones", () => {
  const { conBotones, boton, enFiltros } = cargar(["BOTONES", "dibujito", "boton", "conBotones", "enFiltros"]);
  const texto = "Tocá “Buscar novedades” o “otra cosa”.";
  assert.equal(conBotones(texto), "Tocá <span class=\"bt lleno\">Buscar novedades</span> o “otra cosa”.");
  // (un filtro guardado con ese nombre no rompe nada)
  assert.equal(conBotones("“constructor”"), "“constructor”");
  assert.match(boton("Asistente"), /<i>✦<\/i>&nbsp;Asistente/);
  assert.match(enFiltros("Entorno"), /Filtros<\/span> → <b>Entorno<\/b>$/);
  // en ningún texto quedó un botón en negrita, ni entre comillas donde no se cambian solas (un aviso, el recorrido)
  const js = new URL("../docs/js/", import.meta.url), { BOTONES } = cargar(["BOTONES", "dibujito"]);
  const nombres = Object.keys(BOTONES).join("|"), suelto = new RegExp(`<b>[^\\p{L}<]*(${nombres})</b>`, "u"), entreComillas = new RegExp(`“[^\\p{L}”]*(${nombres})”`, "u");
  for (const archivo of readdirSync(js, { recursive: true }).filter(a => a.endsWith(".js") && a !== "botones.js")) {
    for (const linea of readFileSync(new URL(archivo.replaceAll("\\", "/"), js), "utf8").split("\n")) {
      const texto = linea.replace(/(^|\s)\/\/ .*/, "");
      assert.doesNotMatch(texto, suelto, archivo);
      if (archivo !== "recorrido.js" && !/toast\(|conBotones\(/.test(texto)) assert.doesNotMatch(texto, entreComillas, archivo);
    }
  }
});
