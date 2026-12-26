// Pruebas de los favoritos de Zonaprop: qué se marca con lo leído y qué se dice mientras se leen.
import assert from "node:assert/strict";
import test from "node:test";
import { cargar, plano } from "./cargar.mjs";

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
