// Pruebas de la interfaz (los scripts comunes de docs/js/): la lógica que no depende de la pantalla.
import assert from "node:assert/strict";
import test from "node:test";
import { cargar, plano } from "./cargar.mjs";

// ---------------------------------------------------------------------------
// Favoritos de Zonaprop
// ---------------------------------------------------------------------------

// Un perfil con sus marcas, la lista (aviso → departamento) y lo leído de Zonaprop
function conZonaprop({ marcas = {}, aplicados = null, favoritos, estado = "ok", perfil = "Matías", leidos = "2026-12-20T09:00:00" }) {
  const deptos = [{ id: "zo:1", u: ["zo:1", "ar:1"] }, { id: "zo:2", u: ["zo:2"] }, { id: "me:3", u: ["me:3", "zo:3"] }];
  const S = {
    profile: "Matías",
    marks: structuredClone(marcas),
    zp: aplicados && { aplicados, leidos: "2026-12-19T09:00:00" },
    byUid: new Map(deptos.flatMap((x) => x.u.map((u) => [u, x]))),
    meta: { zonaprop: { clave: null, cuentas: { [perfil]: { estado, leidos, favoritos: favoritos.map((uid) => (typeof uid === "string" ? { uid, tipo: "PROPERTY" } : uid)) } } } },
  };
  const guardado = [], avisos = [];
  const J = () => ({
    marcar: (perfil, uid, cambios) => ({ ...S.marks[uid], ...cambios }),
    guardarZonaprop: (perfil, info) => guardado.push([perfil, info]),
  });
  const f = cargar(["syncZonaprop", "SIN_MARCAS", "markFor", "zpAccount"], {
    S, J, toast: (t) => avisos.push(t), setTimeout: (fn) => fn(), zpExpired: () => avisos.push("vencida"),
  });
  const favs = () => Object.entries(S.marks).filter(([, m]) => m.fav).map(([u]) => u).sort();
  return { S, f, guardado, avisos, favs };
}

test("la primera lectura marca todos los favoritos de Zonaprop", () => {
  const z = conZonaprop({ favoritos: ["zo:1", "zo:2", "zo:9", { uid: "zo:7", tipo: "DEVELOPMENT" }] });
  z.f.syncZonaprop();
  // zo:9 todavía no está en la lista: queda marcado para cuando llegue; el emprendimiento entero no
  assert.deepEqual(z.favs(), ["zo:1", "zo:2", "zo:9"]);
  assert.deepEqual(plano(z.guardado), [["Matías", { aplicados: ["zo:1", "zo:2", "zo:9"], leidos: "2026-12-20T09:00:00" }]]);
  assert.deepEqual(z.avisos, ["Zonaprop: 2 favoritos nuevos."]);
});

test("lo que se sacó en Zonaprop se saca del departamento entero", () => {
  const z = conZonaprop({
    marcas: { "zo:1": { fav: 1 }, "ar:1": { fav: 1 }, "zo:2": { fav: 1 } },
    aplicados: ["zo:1", "zo:2"],
    favoritos: ["zo:2", "zo:3"],
  });
  z.f.syncZonaprop();
  assert.deepEqual(z.favs(), ["zo:2", "zo:3"]);
  assert.deepEqual(z.avisos, ["Zonaprop: 1 favorito nuevo y se sacó 1 que sacaste allá."]);
});

test("lo que se desmarcó en Jacarandá no vuelve con la misma lista", () => {
  // zo:2 se pasó antes y la persona lo sacó de favoritos acá: sigue guardado en Zonaprop, pero no vuelve
  const z = conZonaprop({ aplicados: ["zo:2"], favoritos: ["zo:2"] });
  z.f.syncZonaprop();
  assert.deepEqual(z.favs(), []);
  assert.deepEqual(z.avisos, []);
});

test("un departamento que ya era favorito (por otro portal) no se cuenta como nuevo", () => {
  const z = conZonaprop({ marcas: { "me:3": { fav: 1 } }, favoritos: ["zo:3"] });
  z.f.syncZonaprop();
  assert.deepEqual(z.favs(), ["me:3"]);
  assert.deepEqual(z.avisos, []);
  assert.deepEqual(plano(z.guardado[0][1].aplicados), ["zo:3"]);
});

test("sin una lectura buena, de otro perfil o ya aplicada, no cambia nada", () => {
  for (const caso of [{ estado: "sin-sesion" }, { estado: "error" }, { perfil: "Camila" }, { leidos: null }]) {
    const z = conZonaprop({ marcas: { "zo:1": { fav: 1 } }, aplicados: ["zo:1"], favoritos: [], ...caso });
    z.f.syncZonaprop();
    assert.deepEqual(z.favs(), ["zo:1"], JSON.stringify(caso));
    assert.equal(z.guardado.length, 0);
  }
  const ya = conZonaprop({ aplicados: ["zo:1"], favoritos: [] });
  ya.S.zp.leidos = ya.S.meta.zonaprop.cuentas["Matías"].leidos;
  ya.f.syncZonaprop();
  assert.equal(ya.guardado.length, 0);
});

test("cada perfil, con su cuenta", () => {
  const { zpAccount } = cargar(["zpAccount"], {
    S: { profile: "Camila", meta: { zonaprop: { cuentas: { Matías: { estado: "ok" }, Camila: { estado: "sin-sesion" } } } } },
  });
  assert.equal(zpAccount().estado, "sin-sesion");
  assert.equal(zpAccount("Matías").estado, "ok");
  assert.equal(zpAccount("Ana"), null);
});

test("si la sesión venció, se avisa (a quien recibe los favoritos)", () => {
  const z = conZonaprop({ estado: "sin-sesion", favoritos: [] });
  z.f.syncZonaprop();
  assert.deepEqual(z.avisos, ["vencida"]);
  const otra = conZonaprop({ estado: "sin-sesion", perfil: "Camila", favoritos: [] });
  otra.f.syncZonaprop();
  assert.deepEqual(otra.avisos, []);
});

// El progreso de lo que se le pidió a la PC (zonaprop.yml), según los pasos de la corrida
function progreso(run, accion = "entrar", cuenta = null, extra = {}) {
  const S = { zpRun: run, zpWatch: run.id, zpWatchAccion: accion, running: false, profile: "Matías", meta: { zonaprop: { cuentas: { Matías: cuenta } } }, ...extra };
  const f = cargar(["esc", "ZP_ACT", "ZP_ASLEEP", "zpSearchEta", "minsTxt", "zpAccion", "clock", "since", "zpPhase", "zpRunHTML", "zpAccount", "zpTried", "zpWhen"], {
    S, daysText: () => "hoy",
  });
  const html = f.zpRunHTML();
  const pasos = [...html.matchAll(/<li class="([a-z]*)">/g)].map((m) => m[1] || "-");
  const texto = html.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();
  return { pasos, texto, html };
}
const hace = (s) => new Date(Date.now() - s * 1000).toISOString();
const PASOS = (zp, pub) => [
  { nombre: "Preparar Python", estado: "completed", resultado: "success" },
  { nombre: "Zonaprop", ...zp },
  { nombre: "Publicar para la página", ...pub },
];

test("el progreso: esperando, entrando a la cuenta (con lo que queda), publicando, listo", () => {
  let p = progreso({ id: 1, estado: "queued", nombre: "Zonaprop: entrar a la cuenta", creada: hace(5) });
  assert.deepEqual(p.pasos, ["now", "-", "-"]);
  assert.match(p.texto, /Esperando a la PC de casa… 0:0[5-6]/);

  p = progreso({ id: 1, estado: "in_progress", nombre: "Zonaprop: entrar a la cuenta", pasos: PASOS({ estado: "in_progress", inicio: hace(90) }, { estado: "queued" }) });
  assert.deepEqual(p.pasos, ["done", "now", "-"]);
  assert.match(p.texto, /entrá a tu cuenta de Zonaprop .* Quedan 8:(29|30)/);

  p = progreso({ id: 1, estado: "in_progress", nombre: "Zonaprop: leer los favoritos", pasos: PASOS({ estado: "completed", resultado: "success" }, { estado: "in_progress", inicio: hace(20) }) }, "leer");
  assert.deepEqual(p.pasos, ["done", "done", "now"]);
  assert.match(p.texto, /Publicando para la página… 0:2[01]/);
  assert.match(p.html, /<li class="done">Leer tus favoritos<\/li>/);

  p = progreso({ id: 1, estado: "completed", resultado: "success", nombre: "Zonaprop: entrar a la cuenta", pasos: [] });
  assert.deepEqual(p.pasos, ["done", "done", "done"]);
  assert.equal(p.texto, "Avisarle a la PC de casa Entrar a tu cuenta de Zonaprop Pasar tus favoritos a la página Listo: tus favoritos ya están en la página.");
});

test("esperando a la PC: si está buscando, cuánto le falta; si no responde, que está apagada o suspendida", () => {
  const cola = (segundos) => ({ id: 1, estado: "queued", nombre: "Zonaprop: leer los favoritos (Matías)", creada: hace(segundos) });
  let p = progreso(cola(20), "leer");
  assert.match(p.texto, /Esperando a la PC de casa… 0:2[01]/);
  p = progreso(cola(120), "leer");
  assert.match(p.texto, /La PC de casa no responde: debe estar apagada o suspendida\. Se hace sola cuando se prenda/);
  p = progreso(cola(120), "leer", null, { running: true, progress: { portals: { zonaprop: { eta: 700 }, argenprop: { eta: 300 } } } });
  assert.match(p.texto, /La PC está buscando novedades: sigue cuando termine \(faltan ~12 min\)\. Podés cerrar esta página\./);
  p = progreso(cola(120), "leer", null, { running: true, progress: { portals: {} } });
  assert.match(p.texto, /sigue cuando termine\. Podés/);
});

// La línea de Zonaprop en la vista de favoritos
function lineaFavs(cuenta, extra = {}) {
  const S = { profile: "Matías", running: false, meta: { zonaprop: { cuentas: { Matías: cuenta } } }, ...extra };
  const f = cargar(["esc", "ZP_ASLEEP", "zpSearchEta", "minsTxt", "since", "zpPhase", "zpAccount", "zpWhen", "zpFaltan", "listY", "zpFavLine"], {
    S: { byUid: new Map([["zo:1", {}]]), ...S }, daysText: () => "hoy", tidy: (t) => t,
  });
  return f.zpFavLine().replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();
}

test("favoritos: de cuándo son los de Zonaprop, si se están leyendo o si venció la sesión", () => {
  assert.equal(lineaFavs(null), "");
  assert.equal(lineaFavs({ estado: "desconectada" }), "");
  assert.equal(lineaFavs({ estado: "ok", leidos: "2026-12-21T12:25:43" }), "Zonaprop: leídos hoy a las 12:25. Leer ahora");
  assert.match(lineaFavs({ estado: "sin-sesion" }), /la sesión venció .* Volver a conectar/);
  // los que están en la cuenta y no en Jacarandá, y por qué
  const ok = (...favoritos) => lineaFavs({ estado: "ok", leidos: "2026-12-21T12:25:43", favoritos }).split("Leer ahora ")[1];
  assert.equal(ok({ uid: "zo:1", tipo: "PROPERTY", online: true }), undefined);
  assert.equal(ok({ uid: "zo:2", tipo: "DEVELOPMENT", online: true, direccion: "Bulnes 900" }),
    "«Bulnes 900» no está acá: es un edificio entero (guardá allá la unidad que te interesa).");
  assert.equal(ok({ uid: "zo:3", online: false, titulo: "Depto" }, { uid: "zo:4", online: true, direccion: "Thames 1" }, { uid: "zo:5", online: true }),
    "«Depto» ya no está publicado. «Thames 1» y «un aviso» se suman en la próxima búsqueda.");
  const leyendo = { id: 1, estado: "in_progress", pasos: [{ nombre: "Zonaprop", estado: "in_progress", inicio: hace(3) }] };
  assert.equal(lineaFavs({ estado: "ok" }, { zpRun: leyendo }), "Zonaprop: leyendo tus favoritos…");
  const cola = { id: 1, estado: "queued", creada: hace(90) };
  assert.match(lineaFavs({ estado: "ok" }, { zpRun: cola, running: true, progress: { portals: { zonaprop: { eta: 120 } } } }), /cuando la PC termine de buscar \(faltan ~2 min\)/);
  assert.equal(lineaFavs({ estado: "ok" }, { zpRun: cola }), "Zonaprop: se leen cuando se prenda la PC de casa");
});

// Al abrir: se vuelven a leer si hace rato que no se leen (y no hay nada pedido ni una búsqueda andando)
async function alAbrir(cuenta, { corrida = null, running = false } = {}) {
  const pedidos = [], vistos = [];
  const S = { profile: "Matías", running, meta: { zonaprop: { cuentas: { Matías: cuenta } } } };
  const J = () => ({
    corridaZonaprop: async () => corrida,
    zonaprop: async (accion, perfil) => { pedidos.push([accion, perfil]); return 77; },
  });
  const f = cargar(["ZP_STALE_MIN", "zpAccount", "zpOnOpen"], {
    S, J, Date, zpWatch: (id, accion) => vistos.push(["ver", id, accion]), zpPoll: () => vistos.push(["seguir", S.zpWatch]),
  });
  await f.zpOnOpen();
  return { pedidos, vistos };
}
const local = (minutos) => {  // la hora de la PC, sin zona (como la guarda zonaprop.py)
  const d = new Date(Date.now() - minutos * 60000);
  return new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 19);
};

test("al abrir, se leen solos si hace más de media hora que no se leen", async () => {
  let r = await alAbrir({ estado: "ok", fecha: local(90) });
  assert.deepEqual(r.pedidos, [["leer", "Matías"]]);
  assert.deepEqual(r.vistos, [["ver", 77, "leer"]]);
  r = await alAbrir({ estado: "ok", fecha: local(10) });  // recién leídos
  assert.deepEqual(r.pedidos, []);
  r = await alAbrir({ estado: "ok", fecha: local(90) }, { running: true });  // la búsqueda los lee al empezar
  assert.deepEqual(r.pedidos, []);
  r = await alAbrir({ estado: "sin-sesion", fecha: local(90) });  // sin contraseña guardada no hay cómo
  assert.deepEqual(r.pedidos, []);
  r = await alAbrir({ estado: "sin-sesion", guardada: true, fecha: local(90) });  // la PC vuelve a entrar sola
  assert.deepEqual(r.pedidos, [["leer", "Matías"]]);
  r = await alAbrir({ estado: "ok", guardada: true, fecha: local(90), auto: { resultado: "rechazada" } });
  assert.deepEqual(r.pedidos, []);
  r = await alAbrir({ estado: "desconectada", fecha: local(90) });
  assert.deepEqual(r.pedidos, []);
  // ya hay uno pedido (otra pestaña, la búsqueda automática): se muestra cómo va
  r = await alAbrir({ estado: "ok", fecha: local(90) }, { corrida: { id: 5, estado: "queued", creada: new Date().toISOString() } });
  assert.deepEqual(r.pedidos, []);
  assert.deepEqual(r.vistos, [["seguir", 5]]);
  // uno que terminó hace menos de 10 minutos (y falló, si no la fecha sería nueva): no se repite enseguida
  r = await alAbrir({ estado: "ok", fecha: local(90) }, { corrida: { id: 5, estado: "completed", creada: new Date(Date.now() - 4 * 60000).toISOString() } });
  assert.deepEqual(r.pedidos, []);
});

test("si falla, se marca el paso y se dice qué hacer", () => {
  let p = progreso({ id: 1, estado: "completed", resultado: "failure", nombre: "Zonaprop: entrar a la cuenta", pasos: PASOS({ estado: "completed", resultado: "failure" }, { estado: "completed", resultado: "success" }) });
  assert.deepEqual(p.pasos, ["done", "bad", "-"]);
  assert.match(p.texto, /No se entró a la cuenta: se cerró la ventana o pasaron los 10 minutos/);

  p = progreso({ id: 1, estado: "completed", resultado: "failure", nombre: "Zonaprop: leer los favoritos", pasos: PASOS({ estado: "completed", resultado: "success" }, { estado: "completed", resultado: "failure" }) }, "leer");
  assert.deepEqual(p.pasos, ["done", "done", "bad"]);
  assert.match(p.texto, /no se pudieron publicar/);

  p = progreso({ id: 1, estado: "completed", resultado: "failure", nombre: "Zonaprop: desconectar la cuenta (Matías)", url: "https://github.com/x/y/actions/runs/1", pasos: [] }, "salir");
  assert.deepEqual(p.pasos, ["bad", "-", "-"]);
  assert.match(p.html, /href="https:\/\/github.com\/x\/y\/actions\/runs\/1"/);

  // con email y contraseña: lo que dijo Zonaprop (de la cuenta, ya publicada) o qué revisar
  const fallo = { id: 1, estado: "completed", resultado: "failure", nombre: "Zonaprop: conectar con email y contraseña (Matías)", pasos: PASOS({ estado: "completed", resultado: "failure" }, { estado: "completed", resultado: "success" }) };
  p = progreso(fallo, "leer", { estado: "desconectada", intento: { fecha: "2026-12-20T10:00:00", resultado: "rechazada", error: "Datos incorrectos" } });
  assert.deepEqual(p.pasos, ["done", "bad", "-"]);
  assert.match(p.texto, /Zonaprop no aceptó ese email y esa contraseña \(“Datos incorrectos”\)/);
  p = progreso(fallo, "leer");
  assert.match(p.texto, /No se pudo entrar con ese email y esa contraseña: revisalos/);
});

test("de cuándo es una búsqueda, en la hora de acá y con 24 horas", (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: new Date(2026, 11, 22, 9, 30) });
  const { whenText } = cargar(["whenText", "horaCorta", "daysSince", "isoDate"], { Date, store: () => null });
  assert.equal(whenText("2026-12-22T09:06:00"), "hoy 09:06");
  assert.equal(whenText("2026-12-21T19:51:07"), "ayer 19:51");
  // GitHub la da en la hora de Greenwich: anoche a las 23:25 de acá ya era el día siguiente
  assert.equal(whenText(new Date(2026, 11, 21, 23, 25).toISOString()), "ayer 23:25");
  assert.equal(whenText("2026-12-20T19:05:00"), "20/12/2026 19:05");
  // o con a. m. y p. m., si se elige en Ajustes
  const { horaCorta } = cargar(["horaCorta"], { Date, store: () => "12" });
  assert.equal(horaCorta(new Date(2026, 11, 20, 19, 5)).replaceAll(/\s/g, " "), "7:05 p. m.");
  assert.equal(whenText(null), "nunca");
});

test("qué se pidió, por el nombre de la corrida", () => {
  const { zpAccion } = cargar(["zpAccion"], { S: {} });
  const de = (nombre) => zpAccion({ nombre });
  assert.equal(de("Zonaprop: entrar a la cuenta (Matías)"), "entrar");
  assert.equal(de("Zonaprop: conectar con email y contraseña (Camila)"), "guardar");
  assert.equal(de("Zonaprop: desconectar la cuenta (Matías)"), "salir");
  assert.equal(de("Zonaprop: cerrar la sesión"), "salir");  // (como se llamaba antes)
  assert.equal(de("Zonaprop: preparar la clave"), "clave");
  assert.equal(de("Zonaprop: leer los favoritos (Matías)"), "leer");
  assert.equal(zpAccion({ nombre: "" }), "leer");
});

test("una corrida terminada que no se pidió desde acá no se muestra", () => {
  const S = { zpRun: { id: 5, estado: "completed", resultado: "failure", nombre: "x" }, zpWatch: 9 };
  const f = cargar(["esc", "ZP_ACT", "zpAccion", "clock", "since", "zpPhase", "zpRunHTML"], { S });
  assert.equal(f.zpRunHTML(), '<div id="zpRun"></div>');
});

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

// ---------------------------------------------------------------------------
// Filtros guardados
// ---------------------------------------------------------------------------

test("de los filtros guardados queda solo lo que se usa", () => {
  const { normalizeState } = cargar(["defaultState", "mapaNuevo", "normalizeState"]);
  const st = plano(normalizeState({ tri: { "b:Palermo": 2 }, wiz: 1, yaNoExiste: { a: 1 }, mapa: { base: "Satélite" } }));
  assert.deepEqual([st.tri, st.wiz, "yaNoExiste" in st], [{ "b:Palermo": 2 }, 1, false]);
  assert.deepEqual([st.mapa.base, st.mapa.capas], ["Satélite", []]);
});

test("filtros guardados rotos no rompen la página", () => {
  const { normalizeState } = cargar(["defaultState", "mapaNuevo", "normalizeState"]);
  const st = plano(normalizeState({ v: 2, presets: [null, { name: 3 }, { name: "ok", f: {} }], sold: "raro", compare: "x" }));
  assert.deepEqual(st.presets.map((p) => p.name), ["ok"]);
  assert.equal(st.sold, "show");
  assert.deepEqual(st.compare, []);
  assert.equal(plano(normalizeState(null)).sort, "score");
});

// ---------------------------------------------------------------------------
// Descargar los favoritos (exportar.js)
// ---------------------------------------------------------------------------

// Lee un .zip sin comprimir: { nombre: texto }, comprobando el CRC de cada archivo
function leerZip(bytes, crc32) {
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength), out = {};
  let at = 0;
  while (dv.getUint32(at, true) === 0x04034b50) {
    const crc = dv.getUint32(at + 14, true), size = dv.getUint32(at + 18, true), largo = dv.getUint16(at + 26, true);
    const nombre = new TextDecoder().decode(bytes.subarray(at + 30, at + 30 + largo));
    const cuerpo = bytes.subarray(at + 30 + largo, at + 30 + largo + size);
    assert.equal(crc32(cuerpo), crc, `CRC de ${nombre}`);
    out[nombre] = new TextDecoder().decode(cuerpo);
    at += 30 + largo + size;
  }
  assert.equal(dv.getUint32(bytes.length - 22, true), 0x06054b50, "falta el final del .zip");
  assert.equal(dv.getUint16(bytes.length - 22 + 8, true), Object.keys(out).length);
  return out;
}

const EXPORTAR = ["CRC_TABLE", "crc32", "zipStore", "xmlEsc", "colName", "sheetName", "sheetRef", "xlsxStyles", "xlsxSheet", "xlsxBook", "wrapLines",
  "referencesSheet", "favoritesXlsx", "exportTable", "EXPORT_GROUPS", "plural", "yesF", "yesNo", "featNames", "AMENITIES",
  "exportAntig", "EXPORT_FMT", "exportFmt", "exportText", "exportRail", "exportPay", "exportOutdoor", "exportWasher", "exportAir", "TONOS", "tonoPrecio", "tonoRuido", "exportHeat", "exportWater",
  "exportKitchen", "exportStatus"];

// Dos favoritos con lo que usa la planilla (las funciones de app/*.js, simplificadas)
function planilla() {
  const xs = [
    { id: "zo:1", u: ["zo:1"], s: [["zonaprop", "https://www.zonaprop.com.ar/propiedades/-1.html"]], a: "THAMES 1174", b: "Palermo",
      p: 85000, ex: 95000, m2: 2742, sc: 28, st: 31, am: 1, do: 0, ba: 1, an: 0, di: "Contrafrente", or: "NO", _c: { d: -3 }, f: { balcon: 1, aire: -1, pileta: 1, sum: 2 } },
    { id: "ar:2", u: ["ar:2"], s: [["argenprop", ["javascript", "alert(1)"].join(":")]], a: "Conde 2700 & <Otra>", b: "Coghlan", p: null, f: {}, gn: "2026-12-01" },
  ];
  const marks = { "zo:1": { fav: 1, note: "Llamar el sábado" } };
  const globales = {
    S: { profile: "Matías", state: { useDesc: true } },
    fmt: (n) => n.toLocaleString("es-AR"), tidy: (t) => t, direccion: (x) => x.a, placeName: (x) => x.b, srcNames: (x) => x.s.map((s) => s[0]),
    markFor: (x) => marks[x.id] || {}, featLabel: (k) => ({ balcon: "Balcón", pileta: "Pileta", sum: "SUM" })[k] || k,
    listingUrl: (u) => (/^https:\/\//.test(u || "") ? u : "#"), totalPrice: (x) => x.p, enObra: () => false, ORIENT: { NO: "Noroeste" },
    cocheras: () => null, nearRail: () => null, station: () => null, lineName: () => "", fmtDist: (m) => `${m} m`,
    dayDb: () => null, noiseBand: () => "", hasSpot: () => false, isPartido: () => false, isFlood: () => false,
    gmapsUrl: (x) => (x.a ? `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(x.a)}` : null),
    dmy: () => "20/12/2026", todayISO: () => "2026-12-20",
  };
  return { xs, f: cargar(EXPORTAR, globales) };
}

test("el CRC de los .zip es el estándar", () => {
  const { crc32 } = cargar(["CRC_TABLE", "crc32"]);
  assert.equal(crc32(new TextEncoder().encode("123456789")), 0xcbf43926);
});

test("las columnas sin ningún dato no van a la planilla", () => {
  const { xs, f } = planilla();
  const cols = f.exportTable(xs).flatMap((g) => g.cols.map((c) => c.h));
  assert.ok(cols.includes("Mi nota") && cols.includes("Amenities") && cols.includes("Balcón o terraza"));
  for (const h of ["Subte o tren", "Cochera", "Bajó de precio", "Forma de pago"]) assert.ok(!cols.includes(h), h);
  // las de siempre van aunque estén vacías, y las de las notas, para completarlas
  assert.deepEqual(plano(cols.slice(0, 3)), ["Aviso", "Dirección", "Precio (USD)"]);
  assert.deepEqual(plano(cols.slice(-3)), ["Visitado", "Contactado", "Mi nota"]);
});

test("la planilla de favoritos: un .xlsx con grupos, enlaces, filtro y encabezado fijo", () => {
  const { xs, f } = planilla();
  const zip = leerZip(f.favoritesXlsx(xs), cargar(["CRC_TABLE", "crc32"]).crc32);
  assert.deepEqual(Object.keys(zip).sort(), [
    "[Content_Types].xml", "_rels/.rels", "docProps/app.xml", "docProps/core.xml", "xl/_rels/workbook.xml.rels",
    "xl/styles.xml", "xl/workbook.xml", "xl/worksheets/_rels/sheet1.xml.rels", "xl/worksheets/sheet1.xml", "xl/worksheets/sheet2.xml",
  ]);
  const hoja = zip["xl/worksheets/sheet1.xml"];
  assert.match(zip["xl/workbook.xml"], /<sheet name="Matías" sheetId="1"/);
  assert.match(zip["xl/workbook.xml"], /_xlnm\._FilterDatabase" localSheetId="0" hidden="1">'Matías'!\$A\$2:\$[A-Z]+\$4</);
  assert.match(hoja, /<pane xSplit="2" ySplit="2" topLeftCell="C3"/);
  assert.match(hoja, /<autoFilter ref="A2:[A-Z]+4"\/>/);
  assert.match(hoja, /<mergeCell ref="A1:B1"\/>/);  // IDENTIFICACIÓN sobre Aviso y Dirección
  assert.match(hoja, /<t xml:space="preserve">IDENTIFICACIÓN<\/t>/);
  // el precio es un número (con su formato), el texto se escapa, sin dato va "—"
  assert.match(hoja, /<c r="C3" s="\d+"><v>85000<\/v><\/c>/);
  assert.match(hoja, /Conde 2700 &amp; &lt;Otra&gt;/);
  assert.match(hoja, /<c r="C4" s="\d+" t="inlineStr"><is><t xml:space="preserve">—<\/t>/);
  assert.match(hoja, /Ya no está publicado/);
  assert.match(hoja, /Llamar el sábado/);
  // solo el aviso con un enlace web lleva enlace; la dirección va a Google Maps
  assert.deepEqual([...hoja.matchAll(/<hyperlink ref="(\w+)"/g)].map((m) => m[1]), ["A3", "B3", "B4"]);
  assert.match(zip["xl/worksheets/_rels/sheet1.xml.rels"], /Id="rId3"[^>]*query=Conde%202700%20%26%20%3COtra%3E"/);
  assert.match(zip["xl/worksheets/_rels/sheet1.xml.rels"], /Target="https:\/\/www\.zonaprop\.com\.ar\/propiedades\/-1\.html" TargetMode="External"/);
  assert.match(zip["xl/styles.xml"], /formatCode="&quot;USD &quot;#,##0"/);
  assert.match(zip["xl/worksheets/sheet2.xml"], /Favoritos de Matías/);
  // cada fila con su alto (Excel no lo calcula si viene puesto), y el título y las páginas al imprimir
  assert.match(hoja, /<row r="3" ht="\d+" customHeight="1">/);
  assert.match(hoja, /<oddHeader>&amp;L&amp;&quot;Calibri,Bold&quot;&amp;11Favoritos de Matías/);
  assert.match(hoja, /<oddFooter>&amp;C&amp;&quot;Calibri&quot;&amp;9Página &amp;P de &amp;N<\/oddFooter>/);
});

test("los números de la planilla van como números, sin restos de la cuenta, y con su formato", () => {
  const { xs, f } = planilla();
  Object.assign(xs[0], { sc: 41.87, st: 47 });
  const zip = leerZip(f.favoritesXlsx(xs), cargar(["CRC_TABLE", "crc32"]).crc32), hoja = zip["xl/worksheets/sheet1.xml"];
  const titulos = plano(f.exportTable(xs).flatMap((g) => g.cols.map((c) => c.h)));
  const formatos = Object.fromEntries([...zip["xl/styles.xml"].matchAll(/<numFmt numFmtId="(\d+)" formatCode="([^"]*)"/g)].map((m) => [m[1], m[2].replaceAll("&quot;", '"')]));
  const estilos = [...zip["xl/styles.xml"].split("<cellXfs")[1].matchAll(/<xf numFmtId="(\d+)"/g)].map((m) => formatos[m[1]] || "");
  const celda = (h, fila) => {
    const col = cargar(["colName"]).colName(titulos.indexOf(h));
    const [, s, v] = hoja.match(new RegExp(`<c r="${col}${fila}" s="(\\d+)"(?:/>|><v>([^<]*)</v>)`)) || [];
    return [v, estilos[+s]];
  };
  assert.deepEqual(celda("Descubierta (m²)", 3), ["5.13", "#,##0.##"]);  // 47 − 41,87 = 5,130000000000003
  assert.deepEqual(celda("Total (m²)", 3), ["47", "#,##0"]);
  assert.deepEqual(celda("Vs. parecidos", 3), ["-3", '0" % más caro";0" % más barato";"Igual que parecidos"']);
  assert.deepEqual(celda("Antigüedad", 3), ["0", '[=0]"A estrenar";[=1]0" año";0" años"']);
  assert.deepEqual(celda("Visitado", 3), [undefined, ""]);  // en blanco, para completar
  // impresa: tres hojas de ancho, y cada una repite la dirección
  assert.match(hoja, /orientation="landscape" fitToWidth="3" fitToHeight="0"/);
  assert.match(zip["xl/workbook.xml"], /Print_Titles" localSheetId="0">'Matías'!\$A:\$B,'Matías'!\$1:\$2</);
  // y en palabras, para el PDF
  const texto = [[119000, "usd"], [250000, "ars"], [41.87, "m2"], [45, "m2"], [600, "dist"], [-3, "vs"], [5, "vs"], [0, "vs"], [0, "anios"], [1, "anios"], [5, "anios"], ["En pozo", "anios"], [2]];
  assert.deepEqual(plano(texto.map(([v, k]) => f.exportText(v, k))), ["USD 119.000", "$ 250.000", "41,87", "45", "600 m", "3 % más barato", "5 % más caro",
    "Igual que parecidos", "A estrenar", "1 año", "5 años", "En pozo", "2"]);
});

test("los colores: el precio contra los parecidos, el ruido y la inundación", () => {
  const { xs, f } = planilla();
  const tonos = Object.fromEntries(Object.entries(f.TONOS).map(([k, c]) => [c, k]));
  const de = (h, x, extra = {}) => {
    const g = cargar(EXPORTAR, { S: { state: { useDesc: true } }, markFor: () => ({}), dayDb: (y) => y.rd, isFlood: (y) => y.rh, hasSpot: () => true, isPartido: () => false, noiseBand: String, fmt: String,
      srcNames: () => [], totalPrice: () => null, direccion: () => "", gmapsUrl: () => null, listingUrl: () => "#", nearRail: () => null, enObra: () => false, cocheras: () => null, placeName: () => "", featLabel: String, ...extra });
    const col = g.exportTable([{ s: [], f: {}, ...x }]).flatMap((k) => k.cols).find((c) => c.h === h);
    return tonos[col?.tonos[0]] || null;
  };
  assert.deepEqual([-5, 5, 0].map((d) => de("USD por m²", { m2: 2500, _c: { d } })), ["bien", "mal", null]);
  assert.equal(de("USD por m²", { m2: 2500 }), null);  // sin parecidos no se sabe
  assert.deepEqual([60, 65, 70, 75, 80].map((rd) => de("Ruido de día", { rd })), ["bien", "bien", "medio", "mal", "mal"]);
  assert.deepEqual([1, 0].map((rh) => de("Inundación", { rh })), ["mal", "bien"]);
  assert.deepEqual([{ ev: "Reservado" }, {}].map((x) => de("Estado", x)), ["mal", null]);
  // en la planilla, con ese color de letra
  const zip = leerZip(f.favoritesXlsx(xs), cargar(["CRC_TABLE", "crc32"]).crc32);
  assert.ok(zip["xl/styles.xml"].includes(`<b/><sz val="11"/><color rgb="FF${f.TONOS.bien}"/>`));
});

test("el aire: el equipo instalado o solo la preinstalación", () => {
  const { exportAir } = cargar(["yesF", "yesNo", "exportAir"], { S: { state: { useDesc: true } } });
  assert.deepEqual([{ aire: 1 }, { aire: 2, aire_pre: 2 }, { aire_pre: 2 }, { aire: -1 }, {}].map((f) => exportAir({ f })), ["Sí", "Sí, y preinstalación", "Preinstalación", "No", null]);
});

test("Google Maps: el punto, o la dirección si el aviso no lo trae", () => {
  const { gmapsUrl } = cargar(["gmapsUrl"], { hasSpot: (x) => x.la != null, isPartido: (b) => b === "Vicente López" });
  const que = (x) => gmapsUrl(x) && decodeURIComponent(gmapsUrl(x).split("query=")[1]);
  assert.equal(que({ la: -34.6, lo: -58.4, a: "Thames 1174" }), "-34.6,-58.4");
  assert.equal(que({ la: -34.6, lo: -58.4, ca: 1, a: "Thames 1174" }), "Thames 1174, CABA");
  assert.equal(que({ a: "Borges 2700", b: "Vicente López", zo: "Olivos" }), "Borges 2700, Olivos, Buenos Aires");
  assert.equal(que({ a: "Palermo" }), null);
});

test("la planilla: todo centrado, y cada columna tan ancha como su texto", () => {
  const { xs, f } = planilla();
  xs[0].a = "La Rioja 167/69 9°A, entre Alsina e Hipólito Yrigoyen";
  const zip = leerZip(f.favoritesXlsx(xs), cargar(["CRC_TABLE", "crc32"]).crc32);
  const hoja = zip["xl/worksheets/sheet1.xml"];
  const anchos = [...hoja.matchAll(/<col min="(\d+)" max="\d+" width="(\d+)"/g)].map((m) => +m[2]);
  assert.equal(anchos[0], 9);  // Aviso
  assert.ok(anchos[1] > 26 && anchos[1] <= 52, `Dirección: ${anchos[1]}`);
  // en la primera hoja no hay nada alineado a la izquierda (la segunda sí, con sangría)
  const estilos = [...zip["xl/styles.xml"].matchAll(/<xf numFmtId[^>]*>(<alignment[^>]*\/>)<\/xf>/g)].map((m) => m[1]);
  const usados = new Set([...hoja.matchAll(/ s="(\d+)"/g)].map((m) => +m[1]));
  for (const i of usados) assert.match(estilos[i], /horizontal="center"/);
  assert.ok(estilos.some((e) => /horizontal="left" vertical="center" indent="1"/.test(e)));
});

test("cuántas líneas ocupa un texto en una columna", () => {
  const { wrapLines } = cargar(["wrapLines"]);
  assert.equal(wrapLines("Palermo", 22), 1);
  // (mejor de más que de menos: una línea que no entra en el alto no se ve)
  assert.equal(wrapLines("Pileta, Parrilla, SUM, Gimnasio, Solárium, Quincho, Sauna, spa o hidromasaje", 36), 3);
  assert.equal(wrapLines("una\ndos", 40), 2);
  assert.equal(wrapLines("Supercalifragilísticoespialidoso", 10), 4);  // una palabra larga se corta
  assert.equal(wrapLines("", 10), 1);
});

test("nombres de hoja y de columnas como los pide Excel", () => {
  const { colName, sheetName, sheetRef, xmlEsc } = cargar(["colName", "sheetName", "sheetRef", "xmlEsc"]);
  assert.deepEqual([0, 25, 26, 27, 701, 702].map(colName), ["A", "Z", "AA", "AB", "ZZ", "AAA"]);
  assert.equal(sheetName("Ana/Juan [casa]: 2026 y algo más largo que treinta y un"), "Ana Juan casa 2026 y algo más l");
  assert.equal(sheetRef("O'Brien"), "'O''Brien'");
  assert.equal(xmlEsc("a\u0001b<c>\"d\""), "ab&lt;c&gt;&quot;d&quot;");
});

// ---------------------------------------------------------------------------
// Gastos de compra y de venta
// ---------------------------------------------------------------------------
const NUM_AR = new Intl.NumberFormat("es-AR");
function calculadoras({ dolar = 1500, gastos = {}, venta = {} } = {}) {
  const guardado = { gastos: JSON.stringify(gastos), gastosVenta: JSON.stringify(venta) };
  return cargar(["GASTOS_DEF", "VENTA_DEF", "LUGAR", "isoDate", "todayISO", "leerValores", "gastosDefaults", "ownGastos", "gastosParams", "pctOf", "sellosTodo", "calcGastos",
    "ownVenta", "ventaParams", "calcVenta", "dec"], {
    DIA: { dolar: { venta: dolar } }, store: (k) => guardado[k] ?? null, fmt: (n) => NUM_AR.format(Math.round(n)),
  });
}
const redondo = (r) => Object.fromEntries(Object.entries(r).map(([k, v]) => [k, typeof v === "number" ? Math.round(v * 100) / 100 : v]));

test("gastos de compra en la Ciudad: vivienda única exenta hasta el tope, si no 2,7 % o 3,5 %", () => {
  const f = calculadoras();  // USD 100.000 a $ 1.500 = $ 150.000.000, debajo del tope ($ 226.100.000)
  let r = redondo(f.calcGastos(100000, f.gastosParams(), "caba"));
  assert.deepEqual([r.esc, r.ivaEsc, r.gastos, r.sellos, r.com, r.ivaCom, r.total], [2000, 420, 1000, 0, 4000, 840, 8260]);
  assert.match(r.sellosNota, /Exento/);
  // USD 200.000 = $ 300.000.000: 3,5 % sobre lo que pasa el tope, la mitad cada uno
  r = f.calcGastos(200000, f.gastosParams(), "caba");
  assert.equal(Math.round(r.sellos), Math.round(((300000000 - 226100000) * 0.035) / 1500 / 2));
  // si no es vivienda única: 2,7 % de todo hasta el tope y 3,5 % por encima
  const otra = { ...f.gastosParams(), unica: false };
  assert.equal(f.calcGastos(100000, otra, "caba").sellos, (100000 * 0.027) / 2);
  assert.equal(Math.round(f.calcGastos(200000, otra, "caba").sellos), 3500);
  // sin inmobiliaria, sin comisión
  assert.equal(f.calcGastos(100000, { ...f.gastosParams(), inmo: false }, "caba").com, 0);
});

test("gastos de compra: el mínimo del escribano y el dólar que se probó otro día", () => {
  const f = calculadoras(), P = f.gastosParams();
  // USD 60.000 a $ 1.500: el 2 % son $ 1.800.000, menos que el mínimo ($ 1.980.000 = USD 1.320)
  const r = f.calcGastos(60000, P, "caba");
  assert.deepEqual([r.esc, r.escNota], [1320, "Es el mínimo del arancel: $ 1.980.000"]);
  assert.equal(f.calcGastos(100000, P, "caba").escNota, "");
  assert.equal(f.calcGastos(60000, P, "pba").esc, 1200);  // el arancel es de la Ciudad
  assert.equal(f.calcGastos(60000, { ...P, escribano: 1.5 }, "caba").esc, 900);  // lo que pasó el escribano
  assert.equal(f.calcGastos(0, P, "caba").total, 0);
  // el dólar cambiado a mano vale por el día; lo demás queda
  const dolar = (gastos) => { const p = calculadoras({ gastos }).gastosParams(); return [p.dolar, p.comision]; };
  assert.deepEqual(dolar({ dolar: 1300, comision: 3, dia: "2020-01-01" }), [1500, 3]);
  assert.deepEqual(dolar({ dolar: 1300, comision: 3, dia: f.todayISO() }), [1300, 3]);
  assert.deepEqual(dolar({ dolar: 0, dia: f.todayISO() }), [1500, 4]);
});

test("el crédito: la cuota, lo que se debe y con qué ingresos entra", () => {
  const f = cargar(["cuotaFrances", "montoPara", "saldo", "crBankKey", "crBank", "pesos", "fmt", "NUM", "dec", "listY"], { Intl });
  // mes a mes, como lo calcula el banco: interés sobre lo que se debe y el resto baja la deuda
  const cuota = f.cuotaFrances(50000, 7.5, 240);
  let debe = 50000;
  for (let m = 1; m <= 240; m++) {
    debe = debe * (1 + 0.075 / 12) - cuota;
    if (m === 60) assert.ok(Math.abs(debe - f.saldo(50000, cuota, 7.5, 60)) < 0.01);
  }
  assert.ok(Math.abs(debe) < 0.01);  // con la última cuota no se debe nada
  assert.equal(Math.round(f.montoPara(cuota, 7.5, 240)), 50000);
  assert.equal(f.cuotaFrances(1200, 0, 12), 100);
  const banco = { id: "x", banco: "X", tna: 7.5, plazo: 20, ratio: 25, financia: 70, abierta: true };
  const P = { precio: 100000, dolar: 1500, uva: 2000, pct: 70, plazo: 20, ingreso: 0, sueldo: "", unica: true };
  const r = f.crBank(banco, P);
  assert.deepEqual([r.usd, r.monto, r.status], [70000, 52500, "falta"]);
  assert.equal(Math.round(r.ingresoNec), Math.round(r.cuotaArs * 4));
  assert.equal(f.crBank(banco, { ...P, ingreso: r.ingresoNec + 10 }).status, "ok");
  assert.equal(f.crBank(banco, { ...P, ingreso: r.ingresoNec * 0.5 }).status, "no");
  assert.match(f.crBank(banco, { ...P, ingreso: r.ingresoNec * 0.5 }).blocks[0], /hasta USD 35\.00[01]/);
  assert.equal(f.crBank({ ...banco, tope: 75000000 }, P).usd, 50000);  // el tope en pesos
});

test("gastos de compra en la Provincia: 2 %, salvo vivienda única con valuación fiscal baja", () => {
  const f = calculadoras();
  assert.equal(f.calcGastos(100000, f.gastosParams(), "pba").sellos, 1000);
  assert.equal(f.calcGastos(100000, { ...f.gastosParams(), pbaExenta: true }, "pba").sellos, 0);
  assert.equal(f.calcGastos(100000, { ...f.gastosParams(), pbaExenta: true, unica: false }, "pba").sellos, 1000);
});

test("gastos de venta: comisión, mitad de sellos, certificados y la hipoteca (con sus topes)", () => {
  const f = calculadoras();
  let r = redondo(f.calcVenta(100000, f.ventaParams(), f.gastosParams(), "caba"));
  // certificados: $ 275.000 (USD 183,33) más 0,2 % (USD 200), más IVA
  assert.deepEqual([r.com, r.ivaCom, r.sellos, r.cert, r.canc], [3000, 630, 0, 383.33, 0]);
  assert.equal(r.ivaEsc, Math.round(383.333 * 0.21 * 100) / 100);
  assert.equal(Math.round(r.neto + r.total), 100000);
  // con hipoteca, quien compra no la usa como vivienda única y un precio alto: el tope de los honorarios
  const V = { ...f.ventaParams(), hipoteca: true, unica: false };
  r = f.calcVenta(2000000, V, f.gastosParams(), "caba");
  assert.equal(r.cert, 4125000 / 1500);  // tope de los certificados
  assert.equal(r.canc, 6875000 / 1500);  // tope de la cancelación
  assert.equal(Math.round(r.sellos), 35000);
  // lo que la persona cambió queda (y lo que no, sigue con los valores por defecto)
  const g = calculadoras({ venta: { comision: 4, inmo: true } });
  assert.deepEqual({ ...g.ownVenta() }, { comision: 4 });
  assert.equal(g.calcVenta(100000, g.ventaParams(), g.gastosParams(), "caba").com, 4000);
});

// ---------------------------------------------------------------------------
// Por qué un favorito queda fuera de los filtros
// ---------------------------------------------------------------------------
const ENTREGA = ["entregaDe", "entregaTxt", "entregaRango", "mesAnio", "MESES", "enObra", "pozoDudoso"];

test("la entrega: solo los que están en obra, y se suma a los años", () => {
  const S = { state: { price: {}, noPrice: "show", unknown: false, supc: {}, supt: {}, antig: {}, entrega: {}, useDesc: true, rng: {}, tri: {}, marks: "all", hideDiscarded: true }, marks: {} };
  const f = cargar(["evaluate", "SIN_PUNTAJE", "compile", "SIN_MARCAS", "markFor", "totalPrice", "inRange", "fmt", "NUM", "rangeTxt", "priceTxt", "lower1", "unkWhy", "antigWhy", ...ENTREGA, "dimShown", "dimWhy",
    "listTxt", "listY", "RANGES", "cocheras", "DIMS", "ANT", "antBucket"], { S, ORIENT: {}, MODO: {}, NIVEL: {} });
  const obra = (po) => ({ u: ["a"], f: {}, eo: "En construcción", an: 0, po });
  const x = {
    marzo: obra("Marzo 2027"), junio: obra("Junio 2027"), anio: obra("2027"), sinFecha: obra(null), usado: { u: ["a"], f: {}, eo: "Terminado", an: 8 },
    nuevo: { u: ["a"], f: {}, eo: "Terminado", an: 0 }, parece: { u: ["a"], f: {}, eo: "Terminado", an: 0, ob: "Entrega marzo 2027", po: "Marzo 2027" },
  };
  const quedan = (cambios) => {
    Object.assign(S.state, { antig: {}, entrega: {}, tri: {}, unknown: false }, cambios);
    const C = f.compile();
    return Object.keys(x).filter((k) => f.evaluate(x[k], C, {})).join(" ");
  };
  const POZO = "an:En pozo o en construcción";
  assert.equal(quedan({}), "marzo junio anio sinFecha usado nuevo parece");
  assert.equal(quedan({ entrega: { max: 202703 } }), "marzo parece");
  assert.equal(quedan({ entrega: { min: 202704, max: 202712 } }), "junio anio");  // (el que dice solo el año, diciembre)
  assert.equal(quedan({ entrega: { min: 202703, max: 202703 } }), "marzo parece");
  assert.equal(quedan({ entrega: { max: 202703 }, unknown: true }), "marzo sinFecha parece");
  // con los años o con otra opción, se suman; con "en pozo o en construcción", manda la fecha
  assert.equal(quedan({ entrega: { max: 202703 }, antig: { max: 10 } }), "marzo usado nuevo parece");
  assert.equal(quedan({ entrega: { max: 202703 }, tri: { "an:A estrenar": 2 } }), "marzo nuevo parece");
  assert.equal(quedan({ entrega: { max: 202703 }, tri: { [POZO]: 2 } }), "marzo parece");
  assert.equal(quedan({ entrega: { max: 202703 }, tri: { "an:A estrenar, pero parece pozo": -1 } }), "marzo");
  // sin fecha elegida, como siempre
  assert.equal(quedan({ antig: { max: 10 } }), "usado nuevo parece");
  assert.equal(quedan({ antig: { max: 10 }, tri: { [POZO]: 2 } }), "marzo junio anio sinFecha usado nuevo parece");
  // por qué queda afuera
  Object.assign(S.state, { antig: { max: 5 }, entrega: { max: 202703 }, tri: {} });
  const why = [];
  f.evaluate(x.junio, f.compile(), {}, why);
  f.evaluate(x.sinFecha, f.compile(), {}, why);
  f.evaluate(x.usado, f.compile(), {}, why);
  assert.deepEqual([...why], ["Entrega: 06/2027 (filtro: hasta 5 años o entrega hasta 03/2027)", "Está en obra (filtro: hasta 5 años o entrega hasta 03/2027)", "Antigüedad: 8 años (filtro: hasta 5 años o entrega hasta 03/2027)"]);
});

test("fuera de tus filtros: cada filtro que no cumple, con su valor", () => {
  const S = {
    state: {
      price: { min: 95000, max: 115000 }, noPrice: "show", unknown: false, supc: {}, supt: {}, antig: {}, entrega: {}, useDesc: true,
      rng: { am: { min: 2, max: null }, do: {}, ba: {}, co: {} }, tri: {}, marks: "all", hideDiscarded: true,
    },
    marks: {}, meta: { features: [{ key: "balcon", label: "Balcón" }, { key: "sum", label: "SUM" }, { key: "lavadero", label: "Lavadero" }] },
  };
  const f = cargar(["evaluate", "SIN_PUNTAJE", "compile", "SIN_MARCAS", "markFor", "totalPrice", "inRange", "fmt", "NUM", "rangeTxt", "priceTxt", "lower1", "unkWhy",
    "antigWhy", ...ENTREGA, "dimShown", "dimWhy", "listTxt", "listY", "featLabel", "RANGES", "cocheras", "DIMS", "ANT", "antBucket"], {
    S, ORIENT: {}, MODO: {}, NIVEL: {},
  });
  S.state.tri = { "b:Palermo": 2, "b:Belgrano": 2, "f:balcon": 2, "f:sum": 2, "f:lavadero": -1 };
  const x = { u: ["zo:1"], p: 130000, am: 1, b: "Coghlan", f: { balcon: -1, lavadero: 1 } };
  const C = f.compile();
  assert.equal(f.evaluate(x, C, {}), null);  // (sin why: no la cumple y listo)
  const why = [];
  f.evaluate(x, C, {}, why);
  assert.deepEqual([...why], [
    "Precio: USD 130.000 (filtro: USD 95.000 a 115.000)",
    "Ambientes: 1 (filtro: 2 o más)",
    "Barrio: Coghlan (filtro: Palermo y Belgrano)",
    "No tiene balcón",
    "No dice que tenga SUM",  // (las siglas no pasan a minúsculas)
    "Tiene lavadero (lo sacaste)",
  ]);
  // uno que cumple todo no tiene por qué
  const bien = { u: ["zo:2"], p: 100000, am: 2, b: "Palermo", f: { balcon: 1, sum: 1 } };
  const ok = [];
  assert.ok(f.evaluate(bien, C, {}, ok));
  assert.deepEqual([...ok], []);
});

// ---------------------------------------------------------------------------
// Etapa 0: escala de precio, parecidos, etiquetas de la foto y datos viejos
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
// Los filtros en la dirección (rutas.js)
// ---------------------------------------------------------------------------
function rutas() {
  return cargar(["filtrosAParams", "filtrosDeParams", "zonaATexto", "zonaDeTexto", "ZONA_MAX", "defaultState", "mapaNuevo", "normalizeState", "PRESET_SKIP", "DIM_PARAM", "PARAM_DIM",
    "nombreDe", "FILTROS_URL", "leer", "poner", "numero", "PARAMS_DE_FILTROS", "soloFiltros"], { URLSearchParams });
}

test("los filtros van a la dirección y vuelven iguales", () => {
  const f = rutas();
  const st = f.defaultState();
  st.price = { min: null, max: 120000 };
  st.rng.am = { min: 2, max: 3 };
  st.entrega = { min: 202701, max: 202703 };
  st.tri = { "b:Palermo": 2, "b:Belgrano": 1, "f:balcon": 2, "f:cochera": -1, "an:A estrenar, pero parece pozo": -1 };
  st.useDesc = false;
  st.sort = "price";
  st.near = { lat: -34.58, lng: -58.43, label: "Plaza Serrano", q: "Plaza Serrano", r: 800 };
  st.zona = [[-58.43, -34.58], [-58.42, -34.58], [-58.42, -34.5912]];
  st.presets = [{ id: "p1", name: "Mío", f: {} }];
  const p = f.filtrosAParams(st);
  assert.equal(p.get("precio"), "-120000");
  assert.equal(p.get("ambientes"), "2-3");
  assert.equal(p.get("entrega"), "202701-202703");
  assert.deepEqual([p.getAll("barrio"), p.getAll("barrio-deseable")], [["Palermo"], ["Belgrano"]]);
  assert.deepEqual([p.getAll("con"), p.getAll("sin"), p.getAll("antiguedad-excluida")], [["balcon"], ["cochera"], ["A estrenar, pero parece pozo"]]);
  assert.doesNotMatch(p.toString(), /%7E/);  // nada que se lea raro
  assert.equal(p.get("usar-descripcion"), "0");
  assert.ok(!p.has("vista") && !p.has("presets"));
  // de texto y de vuelta: lo mismo (y lo que no es filtro sale de la base)
  const vuelta = f.filtrosDeParams(new URLSearchParams(p.toString()), { ...f.defaultState(), presets: st.presets, view: "map" });
  for (const k of ["price", "rng", "entrega", "tri", "useDesc", "sort", "presets"]) assert.deepEqual(plano(vuelta[k]), plano(st[k]), k);
  assert.equal(vuelta.view, "map");
  assert.deepEqual(plano(vuelta.near), plano(st.near));
  assert.deepEqual(plano(vuelta.zona), plano(st.zona));
  for (const rota of ["x", "1_2*3_4", "1_2*3_4*5"]) assert.equal(f.filtrosDeParams(new URLSearchParams({ dibujo: rota })).zona, null, rota);
  // sin filtros en la dirección: nada que aplicar
  assert.equal(f.filtrosDeParams(new URLSearchParams("ayuda=uso")), null);
  assert.equal(f.filtrosAParams(f.defaultState()).toString(), "");
});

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
