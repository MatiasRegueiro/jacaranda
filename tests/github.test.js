// El cliente de GitHub (docs/js/github.js) y lo que la página le pide (docs/js/datos.js), con un GitHub de mentira:
// qué se pide y con qué, qué archivos y flujos se dejan tocar, cómo se entienden los errores y qué se manda a la PC.
import { test } from "node:test";
import assert from "node:assert/strict";
import vm from "node:vm";
import { readFileSync } from "node:fs";

import { ErrorDeConflicto, ErrorDeGitHub, ErrorDeToken, GitHub, NoEncontrado } from "../docs/js/github.js";

// Lo que usa datos.js del navegador al crearse
globalThis.addEventListener ??= () => {};
globalThis.document ??= { addEventListener: () => {}, visibilityState: "visible" };
const { Datos } = await import("../docs/js/datos.js");

const REPO = "MatiasRegueiro/jacaranda-datos";
const b64 = (texto) => Buffer.from(texto, "utf8").toString("base64");

// fetch de mentira: responde con `responder(url, opciones)` y anota cada pedido
function falso(responder) {
  const pedidos = [];
  const fetch = async (url, opciones) => {
    pedidos.push({ url, ...opciones, cuerpo: opciones.body ? JSON.parse(opciones.body) : undefined });
    const r = await responder(url, opciones);
    if (r instanceof Error) throw r;
    const { estado = 200, datos = null, encabezados = {} } = r;
    return {
      ok: estado >= 200 && estado < 300, status: estado,
      headers: { get: (k) => encabezados[k.toLowerCase()] ?? null },
      json: async () => datos,
    };
  };
  return { gh: new GitHub("token-de-prueba", { fetch }), pedidos };
}

test("cada pedido lleva el token, sin cookies ni de dónde viene", async () => {
  const { gh, pedidos } = falso(() => ({ datos: { encoding: "base64", content: b64('{"a": 1}'), sha: "s1" }, encabezados: { etag: '"e1"' } }));
  const leido = await gh.leer(REPO, "datos/ajustes.json");
  assert.deepEqual(leido.contenido, { a: 1 });
  assert.equal(leido.etag, '"e1"');
  const [p] = pedidos;
  assert.equal(p.url, `https://api.github.com/repos/${REPO}/contents/datos/ajustes.json`);
  assert.equal(p.headers.Authorization, "Bearer token-de-prueba");
  assert.equal(p.credentials, "omit");
  assert.equal(p.referrerPolicy, "no-referrer");
  assert.equal(p.cache, "no-store");
});

test("solo los archivos y flujos de Jacarandá (y un repositorio con nombre válido)", async () => {
  const { gh, pedidos } = falso(() => ({ datos: {} }));
  for (const ruta of ["../secreto", ".github/workflows/buscar.yml", "datos/perfiles/../x.json", "docs/index.html"]) {
    await assert.rejects(gh.leer(REPO, ruta), ErrorDeGitHub, ruta);
  }
  await assert.rejects(gh.lanzar(REPO, {}, "otro.yml"), /Flujo no permitido/);
  await assert.rejects(gh.leer("no es un repo", "datos/ajustes.json"), /Repositorio inválido/);
  await assert.rejects(gh.leerTexto(REPO, "progreso.json", { rama: "../main" }), /Rama inválida/);
  assert.equal(pedidos.length, 0); // (ninguno llegó a GitHub)
});

test("guardar: en base64 (con tildes) y con el sha de lo que se leyó", async () => {
  const { gh, pedidos } = falso(() => ({ datos: { content: { sha: "nuevo" } } }));
  const sha = await gh.guardar(REPO, "datos/perfiles/matias.json", { nombre: "Matías" }, "viejo", "Cambios de Matías");
  assert.equal(sha, "nuevo");
  const { method, cuerpo } = pedidos[0];
  assert.equal(method, "PUT");
  assert.equal(cuerpo.sha, "viejo");
  assert.deepEqual(JSON.parse(Buffer.from(cuerpo.content, "base64").toString("utf8")), { nombre: "Matías" });
});

test("los errores de GitHub, en palabras", async () => {
  const casos = [
    [{ estado: 401 }, ErrorDeToken, /venció o lo borraron/],
    [{ estado: 403 }, ErrorDeToken, /no tiene permiso/],
    [{ estado: 403, encabezados: { "x-ratelimit-remaining": "0" } }, ErrorDeGitHub, /esperar un rato/],
    [{ estado: 404 }, NoEncontrado, /No se encontró/],
    [{ estado: 409 }, ErrorDeConflicto, /cambió mientras se guardaba/],
    [{ estado: 422, datos: { message: "sha wasn't supplied" } }, ErrorDeConflicto, /cambió/],
    [{ estado: 503 }, ErrorDeGitHub, /tuvo un problema/],
    [new TypeError("Failed to fetch"), ErrorDeGitHub, /No hay conexión/],
  ];
  for (const [respuesta, clase, texto] of casos) {
    const { gh } = falso(() => respuesta);
    await assert.rejects(gh.leer(REPO, "datos/ajustes.json"), (e) => e instanceof clase && texto.test(e.message), JSON.stringify(respuesta));
  }
  // una carpeta que no existe es una lista vacía; una rama que no existe, null
  const { gh } = falso(() => ({ estado: 404 }));
  assert.deepEqual(await gh.listar(REPO, "datos/perfiles"), []);
  assert.equal(await gh.ultimoCommit(REPO, "publicado"), null);
});

test("lanzar un flujo y ver cómo va", async () => {
  const run = { id: 7, status: "completed", conclusion: "failure", event: "workflow_dispatch", created_at: "2026-12-20T10:00:00Z", display_title: "Zonaprop: leer los favoritos (Matías)", html_url: "https://github.com/x" };
  const { gh, pedidos } = falso((url) => (url.endsWith("/dispatches") ? { datos: { workflow_run_id: 7 } } : url.includes("/jobs")
    ? { datos: { jobs: [{ steps: [{ name: "Zonaprop", status: "completed", conclusion: "failure", started_at: "2026-12-20T10:01:00Z" }] }] } }
    : { datos: { workflow_runs: [run] } }));
  assert.equal(await gh.lanzar(REPO, { accion: "leer" }, "zonaprop.yml"), 7);
  assert.deepEqual(pedidos[0].cuerpo, { ref: "main", inputs: { accion: "leer" }, return_run_details: true });
  const [c] = await gh.corridas(REPO, 1, "zonaprop.yml");
  assert.deepEqual({ ...c }, { id: 7, estado: "completed", resultado: "failure", evento: "workflow_dispatch", creada: run.created_at, inicio: run.created_at, fin: "", url: run.html_url, nombre: run.display_title });
  assert.deepEqual((await gh.pasos(REPO, 7)).map((p) => p.resultado), ["failure"]);
});

// ---------------------------------------------------------------------------
// Lo que pide la página (datos.js) para la cuenta de Zonaprop
// ---------------------------------------------------------------------------
function datosFalsos(corridas = []) {
  const lanzados = [];
  const github = {
    lanzar: async (repo, inputs, flujo) => { lanzados.push({ repo, inputs, flujo }); return 11; },
    corridas: async () => corridas,
    pasos: async () => [{ nombre: "Zonaprop" }],
  };
  return { d: new Datos({ github, repoDatos: REPO }), lanzados };
}

test("zonaprop: cada perfil lo suyo (y solo las acciones conocidas)", async () => {
  const { d, lanzados } = datosFalsos();
  assert.equal(await d.zonaprop("leer", "Camila"), 11);
  await d.zonaprop("clave");
  assert.deepEqual(lanzados.map((x) => x.inputs), [{ accion: "leer", perfil: "Camila" }, { accion: "clave", perfil: "" }]);
  assert.ok(lanzados.every((x) => x.flujo === "zonaprop.yml"));
  // "guardar" solo con el email y la contraseña cifrados (conectarZonaprop)
  await assert.rejects(d.zonaprop("guardar", "Camila"), /Acción desconocida/);
});

test("conectar: el email y la contraseña van cifrados para la PC (y solo ella los abre)", async () => {
  const { d, lanzados } = datosFalsos();
  const par = await crypto.subtle.generateKey({ name: "RSA-OAEP", modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: "SHA-256" }, true, ["encrypt", "decrypt"]);
  const publica = await crypto.subtle.exportKey("jwk", par.publicKey);
  await d.conectarZonaprop("Matías", " matias@ejemplo.com ", "clave ñ", publica);
  const { inputs } = lanzados[0];
  assert.deepEqual(Object.keys(inputs), ["accion", "perfil", "cuenta"]);
  assert.equal(inputs.accion, "guardar");
  assert.doesNotMatch(JSON.stringify(inputs), /matias@|clave ñ/);
  // la PC lo abre con su clave privada (jacaranda/cuenta.js)
  const ctx = vm.createContext({ crypto, atob, btoa, TextEncoder, TextDecoder });
  vm.runInContext(readFileSync(new URL("../jacaranda/cuenta.js", import.meta.url), "utf8"), ctx);
  const privada = Buffer.from(await crypto.subtle.exportKey("pkcs8", par.privateKey)).toString("base64");
  const abierto = await ctx.__JZ.abrir(privada, inputs.cuenta);
  assert.deepEqual([abierto.perfil, abierto.email, abierto.password], ["Matías", "matias@ejemplo.com", "clave ñ"]);
  // sin la clave de la PC, o con datos que no sirven, no se manda nada
  await assert.rejects(d.conectarZonaprop("Matías", "matias@ejemplo.com", "x", null), /todavía no preparó su clave/);
  await assert.rejects(d.conectarZonaprop("Matías", "matias", "x", publica), /email/);
  assert.equal(lanzados.length, 1);
});

test("la corrida de Zonaprop que se muestra es la del perfil (o la de todos)", async () => {
  const corrida = (id, nombre, evento = "workflow_dispatch") => ({ id, nombre, evento });
  const { d } = datosFalsos([
    corrida(5, "Zonaprop: leer los favoritos (Camila)"),
    corrida(4, "Zonaprop: conectar con email y contraseña (Matías)"),
    corrida(3, "Zonaprop: preparar la clave"),
  ]);
  assert.equal((await d.corridaZonaprop({ perfil: "Matías" })).id, 4);
  assert.equal((await d.corridaZonaprop({ perfil: "Ana" })).id, 3);
  assert.equal((await d.corridaZonaprop({ perfil: "Camila", pasos: true })).pasos.length, 1);
  assert.equal((await datosFalsos([corrida(9, "x", "schedule")]).d.corridaZonaprop()), null);
});

// ---------------------------------------------------------------------------
// El perfil: lo que no llegó a subirse al salir de una página
// ---------------------------------------------------------------------------
test("lo que se marca justo antes de irse a otra página no se pierde", async (t) => {
  const escuchan = {}, guardado = new Map();
  t.mock.method(globalThis, "addEventListener", (que, f) => { escuchan[que] = f; });
  globalThis.localStorage = {
    getItem: (k) => guardado.get(k) ?? null, setItem: (k, v) => guardado.set(k, v), removeItem: (k) => guardado.delete(k),
  };
  t.after(() => { delete globalThis.localStorage; });
  let remoto = { nombre: "Ana", estado: { sort: "price" }, marcas: { "zo:9": { fav: 1, updated: "2026-01-01T00:00:00" } }, actualizado: "2026-01-01T00:00:00" };
  let anda = false;
  const github = {
    leer: async () => ({ contenido: structuredClone(remoto), sha: "a1" }),
    guardar: async (repo, ruta, contenido) => {
      if (!anda) throw new ErrorDeGitHub("se cerró la página");
      remoto = structuredClone(contenido);
      return "a2";
    },
  };
  const pagina = async () => {
    const d = new Datos({ github, repoDatos: REPO });
    return { d, perfil: await d.cargarPerfil("ana", "Ana") };
  };
  // se marca un favorito y se cambia un filtro; al irse, la subida se corta
  const una = await pagina();
  una.d.marcar("Ana", "zo:1", { fav: 1 });
  una.d.guardarEstado("Ana", { sort: "m2" });
  globalThis.dispatchEvent ??= () => {};
  escuchan.pagehide();
  await una.d.guardarPendientes();
  assert.equal(remoto.marcas["zo:1"], undefined);
  // la página siguiente lo tiene igual, y lo sube
  anda = true;
  const otra = await pagina();
  assert.deepEqual(Object.keys(otra.perfil.marcas).sort(), ["zo:1", "zo:9"]);
  assert.equal(otra.perfil.estado.sort, "m2");
  await otra.d.guardarPendientes();
  assert.equal(remoto.marcas["zo:1"].fav, 1);
  assert.equal(guardado.size, 0);
  // si mientras tanto se guardó desde otra compu, sus filtros valen y las marcas se suman
  anda = false;
  otra.d.marcar("Ana", "zo:2", { note: "ver" });
  escuchan.pagehide();
  await otra.d.guardarPendientes();
  remoto = { ...remoto, estado: { sort: "new" }, actualizado: "2099-01-01T00:00:00" };
  anda = true;
  const ultima = await pagina();
  assert.equal(ultima.perfil.estado.sort, "new");
  assert.equal(ultima.perfil.marcas["zo:2"].note, "ver");
  await ultima.d.guardarPendientes();
  assert.equal(guardado.size, 0);
});

// ---------------------------------------------------------------------------
// Ajustes y búsquedas (con un GitHub de mentira que guarda los ajustes)
// ---------------------------------------------------------------------------
function conAjustes(ajustes = { precio_max_usd: 115000, precio_min_usd: 55000 }, { corridas = [], progreso = null } = {}) {
  const guardados = [], lanzados = [];
  const github = {
    leer: async (repo, ruta) => {
      if (ruta === "datos/ajustes.json") return { contenido: structuredClone(ajustes), sha: "a1" };
      if (ruta === "progreso.json" && progreso) return { contenido: structuredClone(progreso) };
      throw new NoEncontrado("no está");
    },
    guardar: async (repo, ruta, contenido, sha, mensaje) => { guardados.push({ ruta, contenido, sha, mensaje }); return "a2"; },
    lanzar: async (repo, inputs) => { lanzados.push(inputs); return 1; },
    corridas: async () => corridas,
    ultimoCommit: async () => "c".repeat(40),
  };
  return { d: new Datos({ github, repoDatos: REPO }), guardados, lanzados };
}

test("el rango de precios y la búsqueda automática se guardan en los ajustes", async () => {
  let { d, guardados } = conAjustes();
  await d.guardarRango(null, 120000);
  assert.deepEqual(guardados[0].contenido, { precio_max_usd: 120000 }); // (sin mínimo)
  assert.equal(guardados[0].sha, "a1");
  ({ d, guardados } = conAjustes());
  await d.guardarRango(60000, 120000);
  assert.deepEqual(guardados[0].contenido, { precio_max_usd: 120000, precio_min_usd: 60000 });
  assert.deepEqual({ ...(await d.guardarPrograma(false, "21:30")) }, { supported: true, enabled: false, hora: "21:30" });
  await assert.rejects(d.guardarPrograma(true, "25:00"), /09:00/);
});

test("si la búsqueda de todos los días no se hizo, se pide (una vez)", async () => {
  const ahora = Date.UTC(2026, 11, 20, 15); // 12:00 en Buenos Aires: las 09:00 ya pasaron hace 3 horas
  const vieja = { id: 1, estado: "completed", creada: "2026-12-19T12:05:00Z" };
  let { d, lanzados } = conAjustes({ programa: { activo: true, hora: "09:00" } }, { corridas: [vieja] });
  assert.equal(await d.buscarSiFalta(ahora), true);
  assert.deepEqual(lanzados, [{ completa: "false", borrar: "nada" }]);
  // ya se hizo hoy, o hay una en curso, o está apagada: no
  const hoy = { id: 2, estado: "completed", creada: "2026-12-20T12:10:00Z" };
  for (const [ajustes, corridas] of [[{}, [hoy]], [{}, [{ ...vieja, estado: "queued" }]], [{ programa: { activo: false } }, [vieja]]]) {
    ({ d, lanzados } = conAjustes(ajustes, { corridas }));
    assert.equal(await d.buscarSiFalta(ahora), false);
    assert.equal(lanzados.length, 0);
  }
});

test("el estado de la búsqueda: en cola, preparándose, avanzando o con error", async () => {
  const corrida = (estado, resultado = null) => [{ id: 9, estado, resultado }];
  let { d } = conAjustes({}, { corridas: corrida("queued") });
  let e = await d.estado();
  assert.equal(e.running, true);
  assert.match(e.progress.mensaje, /Esperando a la PC de casa/);
  ({ d } = conAjustes({}, { corridas: corrida("in_progress") }));
  assert.match((await d.estado()).progress.mensaje, /preparando la búsqueda/);
  // el avance de otra corrida no cuenta; el de esta, sí
  ({ d } = conAjustes({}, { corridas: corrida("in_progress"), progreso: { corrida: 8, state: "corriendo", mensaje: "otra" } }));
  assert.match((await d.estado()).progress.mensaje, /preparando/);
  ({ d } = conAjustes({}, { corridas: corrida("in_progress"), progreso: { corrida: 9, state: "corriendo", mensaje: "Buscando…" } }));
  assert.equal((await d.estado()).progress.mensaje, "Buscando…");
  // terminó sin avisar: con error o detenida
  ({ d } = conAjustes({}, { corridas: corrida("completed", "failure") }));
  e = await d.estado();
  assert.deepEqual([e.running, e.progress.status], [false, "error"]);
  ({ d } = conAjustes({}, { corridas: corrida("completed", "cancelled") }));
  assert.equal((await d.estado()).progress.status, "detenida");
  ({ d } = conAjustes({}, { corridas: corrida("completed", "success") }));
  assert.equal((await d.estado()).progress, null);
  // y no se lanza otra si hay una en curso
  const enCurso = conAjustes({}, { corridas: corrida("in_progress") });
  assert.deepEqual(await enCurso.d.buscarNovedades(), { ok: false, running: true });
  assert.equal(enCurso.lanzados.length, 0);
  const libre = conAjustes({}, { corridas: corrida("completed", "success") });
  await libre.d.buscarNovedades({ completa: true, borrar: "precio" });
  assert.deepEqual(libre.lanzados, [{ completa: "true", borrar: "precio" }]);
});

// ---------------------------------------------------------------------------
// La lista: con lo guardado en esta compu y lista-cambios.json.gz, sin bajarla entera
// ---------------------------------------------------------------------------
const { gzipSync, gunzipSync } = await import("node:zlib");
const gunzip = (b) => gunzipSync(b).toString("utf8");
const gz = (x) => new Uint8Array(gzipSync(JSON.stringify(x)));
const sha = (c) => c.repeat(40);
const PREF = ["https://www.zonaprop.com.ar/propiedades/clasificado/", "https://imgar.zonapropcdn.com/avisos/"];
const corto = (n, p = 100) => ({ id: `zo:${n}`, p, s: [["zonaprop", `0/d-${n}.html`, p, "USD"]], ph: [`1/${n}/`, "1.jpg", "2.jpg"] });
const largo = (n, p = 100) => ({ id: `zo:${n}`, p, s: [["zonaprop", `${PREF[0]}d-${n}.html`, p, "USD"]], ph: [`${PREF[1]}${n}/`, "1.jpg", "2.jpg"] });

function conLista({ guardadas = [], cambios, completa }) {
  const bajados = [], comoGuardados = [];
  const blobs = { [sha("1")]: gz({ items: [corto(1), corto(2), corto(3)], entorno: { e: 1 }, prefijos: PREF }), [sha("c")]: gz(cambios), [sha("2")]: gz(completa) };
  const github = {
    ultimoCommit: async () => sha("f"),
    arbol: async () => ({ "lista.json.gz": sha("2"), "lista-cambios.json.gz": sha("c") }),
    guardados: async () => new Set(guardadas),
    blob: async (repo, s) => { if (!guardadas.includes(s)) bajados.push(s); return blobs[s]; },
    guardarComo: async (s, bytes) => comoGuardados.push(s, bytes),
    limpiarCache: async () => {},
  };
  return { d: new Datos({ github, repoDatos: `${REPO}-${Math.random()}` }), bajados, comoGuardados };
}

const CAMBIOS = {
  ver: 3, n: 3, version: "v3", prefijos: PREF,
  bases: { [sha("1")]: 1, [sha("9")]: 2 },
  quita: [[2, "zo:2"]],
  pone: [[2, corto(3, 90)], [3, corto(4)], [1, corto(1)]],
  entorno: [3, { e: 2 }],
};
const COMPLETA = { items: [corto(1), corto(3, 90), corto(4)], entorno: { e: 2 }, prefijos: PREF };

test("lista: con la guardada y los cambios no se baja la entera (y queda guardada)", async () => {
  const { d, bajados, comoGuardados } = conLista({ guardadas: [sha("1")], cambios: CAMBIOS, completa: COMPLETA });
  const { items, entorno } = await d.lista();
  assert.deepEqual(items, [largo(1), largo(3, 90), largo(4)]);
  assert.deepEqual(entorno, { e: 2 });
  assert.deepEqual(bajados, [sha("c")]);
  await new Promise((r) => setTimeout(r, 50));
  assert.equal(comoGuardados[0], sha("2"));
  const guardada = JSON.parse(gunzip(comoGuardados[1]));
  assert.deepEqual(guardada.items, [largo(1), largo(3, 90), largo(4)]);
});

test("lista: la primera vez, o si no cierra la cuenta, se baja entera", async () => {
  for (const caso of [{ guardadas: [] }, { guardadas: [sha("5")] }, { guardadas: [sha("1")], cambios: { ...CAMBIOS, n: 4 } }]) {
    const { d, bajados } = conLista({ cambios: CAMBIOS, completa: COMPLETA, ...caso });
    const { items } = await d.lista();
    assert.deepEqual(items, [largo(1), largo(3, 90), largo(4)]);
    assert.ok(bajados.includes(sha("2")), JSON.stringify(caso.guardadas));
  }
});

test("la copia de la base: de cuándo es y pedir otra", async () => {
  const guardado = [];
  const repositorio = { ajustes: { precio_max_usd: 120000 }, copias: [{ creada: "2026-12-17T19:06:33Z", bytes: 179264817 }] };
  const gh = {
    copias: async () => repositorio.copias, leer: async () => ({ contenido: repositorio.ajustes, sha: "s" }),
    guardar: async (...args) => { guardado.push(args); repositorio.ajustes = args[2]; },
  };
  const d = new Datos({ github: gh, repoDatos: "x/y" });
  assert.deepEqual(await d.copia(), { ultima: repositorio.copias[0], pedida: false });
  await d.pedirCopia();
  assert.equal(guardado[0][2].precio_max_usd, 120000); // lo demás queda
  assert.equal((await d.copia()).pedida, true);
  repositorio.copias = [{ creada: new Date(Date.now() + 1000).toISOString(), bytes: 1 }]; // ya se hizo
  assert.equal((await d.copia()).pedida, false);
  repositorio.copias = [];
  repositorio.ajustes = {};
  assert.deepEqual(await d.copia(), { ultima: null, pedida: false });
});
