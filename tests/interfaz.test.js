// Pruebas de la interfaz (docs/js/app.js): la lógica que no depende de la pantalla.
// app.js es un script común (no un módulo): se leen de su código solo las funciones que se prueban y se corren
// aparte, con lo que usan (S, J, toast…) armado en cada prueba.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import vm from "node:vm";
import * as espree from "espree";

const APP = readFileSync(new URL("../docs/js/app.js", import.meta.url), "utf8");
const AST = espree.parse(APP, { ecmaVersion: 2024, range: true });

// Las declaraciones de nivel superior de app.js con esos nombres, corridas en un contexto con `globales`.
function cargar(nombres, globales = {}) {
  const partes = AST.body.filter((n) => {
    const nombre = n.type === "FunctionDeclaration" ? n.id.name : n.type === "VariableDeclaration" ? n.declarations[0].id.name : null;
    return nombres.includes(nombre);
  });
  assert.equal(partes.length, nombres.length, `no están todas en app.js: ${nombres}`);
  const ctx = vm.createContext({ ...globales });
  const codigo = partes.map((n) => APP.slice(...n.range)).join("\n");
  return vm.runInContext(`${codigo};({${nombres.join(",")}})`, ctx);
}

// (pasado a JSON: los objetos de otro contexto no se comparan bien con assert)
const plano = (x) => JSON.parse(JSON.stringify(x));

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
    meta: { zonaprop: { estado, perfil, leidos, favoritos: favoritos.map((uid) => (typeof uid === "string" ? { uid, tipo: "PROPERTY" } : uid)) } },
  };
  const guardado = [], avisos = [];
  const J = () => ({
    marcar: (perfil, uid, cambios) => ({ ...S.marks[uid], ...cambios }),
    guardarZonaprop: (perfil, info) => guardado.push([perfil, info]),
  });
  const f = cargar(["syncZonaprop", "markFor"], {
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
  ya.S.zp.leidos = ya.S.meta.zonaprop.leidos;
  ya.f.syncZonaprop();
  assert.equal(ya.guardado.length, 0);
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
function progreso(run, accion = "entrar") {
  const S = { zpRun: run, zpWatch: run.id, zpWatchAccion: accion, running: false };
  const f = cargar(["esc", "ZP_ACT", "zpAccion", "clock", "since", "zpPhase", "zpRunHTML"], { S });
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
  assert.match(p.texto, /Esperando a la PC de casa .* 0:0[5-6]/);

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

test("si falla, se marca el paso y se dice qué hacer", () => {
  let p = progreso({ id: 1, estado: "completed", resultado: "failure", nombre: "Zonaprop: entrar a la cuenta", pasos: PASOS({ estado: "completed", resultado: "failure" }, { estado: "completed", resultado: "success" }) });
  assert.deepEqual(p.pasos, ["done", "bad", "-"]);
  assert.match(p.texto, /No se entró a la cuenta: se cerró la ventana o pasaron los 10 minutos/);

  p = progreso({ id: 1, estado: "completed", resultado: "failure", nombre: "Zonaprop: leer los favoritos", pasos: PASOS({ estado: "completed", resultado: "success" }, { estado: "completed", resultado: "failure" }) }, "leer");
  assert.deepEqual(p.pasos, ["done", "done", "bad"]);
  assert.match(p.texto, /no se pudieron publicar/);

  p = progreso({ id: 1, estado: "completed", resultado: "failure", nombre: "Zonaprop: cerrar la sesión", url: "https://github.com/x/y/actions/runs/1", pasos: [] }, "salir");
  assert.deepEqual(p.pasos, ["bad", "-", "-"]);
  assert.match(p.html, /href="https:\/\/github.com\/x\/y\/actions\/runs\/1"/);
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
// Filtros guardados de versiones anteriores
// ---------------------------------------------------------------------------

test("los filtros guardados con una versión anterior se pasan a la de ahora", () => {
  const { normalizeState } = cargar(["defaultState", "SORT_ALIAS", "normalizeState"], {
    newPresetId: () => "p1",
    todayISO: () => "2026-12-20",
  });
  const st = plano(normalizeState({
    v: 1,
    tri: { "am:2": 2, "am:3 o más": 2, "eo:Terminado": 2, "b:Barrio Norte": 1, "b:Palermo": 2 },
    hideSold: true,
    sort: "sup_desc",
    marks: "fav",
    preset: { price: { max: 100000 } },
    presetAt: "2026-11-01",
  }));
  // ambientes como fichas → rango (y "3 o más" deja el máximo abierto)
  assert.deepEqual(st.rng.am, { min: 2, max: null });
  // "terminado" obligatorio → excluir los que están en obra
  assert.equal(st.tri["an:En pozo o en construcción"], -1);
  assert.equal(st.tri["zo:Barrio Norte"], 1);
  assert.equal(st.tri["b:Palermo"], 2);
  assert.equal(st.sold, "hide");
  assert.equal(st.sort, "supc_desc");
  assert.equal(st.marks, "all");
  // un solo "Mis filtros" → la lista de filtros con nombre
  assert.deepEqual(st.presets, [{ id: "p1", name: "Mis filtros", at: "2026-11-01", f: { price: { max: 100000 } } }]);
  assert.equal(st.preset, undefined);
  assert.equal(st.v, 2);
});

test("filtros guardados rotos no rompen la página", () => {
  const { normalizeState } = cargar(["defaultState", "SORT_ALIAS", "normalizeState"], { newPresetId: () => "p", todayISO: () => "" });
  const st = plano(normalizeState({ v: 2, presets: [null, { name: 3 }, { name: "ok", f: {} }], sold: "raro", compare: "x" }));
  assert.deepEqual(st.presets.map((p) => p.name), ["ok"]);
  assert.equal(st.sold, "show");
  assert.deepEqual(st.compare, []);
  assert.equal(plano(normalizeState(null)).sort, "score");
});
