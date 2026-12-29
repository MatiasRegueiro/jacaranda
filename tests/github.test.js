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
const { Datos, grupoDeFicha } = await import("../docs/js/datos.js");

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
    [{ estado: 422, datos: { message: "Invalid request" } }, ErrorDeGitHub, /un error \(422\): Invalid request/],
    [{ estado: 502 }, ErrorDeGitHub, /tuvo un problema/],
    [{ estado: 503 }, ErrorDeGitHub, /tuvo un problema/],
    [new TypeError("Failed to fetch"), ErrorDeGitHub, /No hay conexión/],
    [new DOMException("signal timed out", "TimeoutError"), ErrorDeGitHub, /no respondió a tiempo/],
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

test("si la conexión se corta o se cuelga: lo que solo lee se pide una vez más", async () => {
  const bien = { datos: { encoding: "base64", content: b64('{"a": 1}'), sha: "s1" } };
  let n = 0;
  const { gh, pedidos } = falso(() => (n++ ? bien : new TypeError("Failed to fetch")));
  assert.deepEqual((await gh.leer(REPO, "datos/ajustes.json")).contenido, { a: 1 });
  assert.equal(pedidos.length, 2);
  // ningún pedido espera para siempre
  assert.ok(pedidos.every((p) => p.signal instanceof AbortSignal));
  // guardar no se repite: puede haber llegado
  n = 0;
  await assert.rejects(gh.guardar(REPO, "datos/ajustes.json", {}, "s1", "x"), /No hay conexión/);
  assert.equal(pedidos.length, 3);
  // tampoco si GitHub contestó con un error
  const { gh: otro, pedidos: suyos } = falso(() => ({ estado: 404 }));
  await assert.rejects(otro.leer(REPO, "datos/ajustes.json"), NoEncontrado);
  assert.equal(suyos.length, 1);
});

test("lanzar un flujo y ver cómo va", async () => {
  const run = { id: 7, status: "completed", conclusion: "failure", event: "workflow_dispatch", path: ".github/workflows/zonaprop.yml", created_at: "2026-12-20T10:00:00Z", updated_at: "2026-12-20T10:02:00Z", display_title: "Zonaprop: leer los favoritos (Matías)", html_url: "https://github.com/x" };
  const { gh, pedidos } = falso((url) => (url.endsWith("/dispatches") ? { datos: { workflow_run_id: 7 } } : url.includes("/jobs")
    ? { datos: { jobs: [{ steps: [{ name: "Zonaprop", status: "completed", conclusion: "failure", started_at: "2026-12-20T10:01:00Z", completed_at: "2026-12-20T10:01:30Z" }] }] } }
    : { datos: { workflow_runs: [run] } }));
  assert.equal(await gh.lanzar(REPO, { accion: "leer" }, "zonaprop.yml"), 7);
  assert.deepEqual(pedidos[0].cuerpo, { ref: "main", inputs: { accion: "leer" }, return_run_details: true });
  const [c] = await gh.corridas(REPO, 1, "zonaprop.yml");
  assert.deepEqual({ ...c }, { id: 7, flujo: "zonaprop.yml", estado: "completed", resultado: "failure", evento: "workflow_dispatch", sola: false, creada: run.created_at, inicio: run.created_at, fin: run.updated_at, url: run.html_url, nombre: run.display_title });
  assert.deepEqual(await gh.pasos(REPO, 7), [{ nombre: "Zonaprop", estado: "completed", resultado: "failure", inicio: "2026-12-20T10:01:00Z", fin: "2026-12-20T10:01:30Z" }]);
});

test("todas las corridas, de a una página, y los cambios de un archivo", async () => {
  const run = { id: 8, status: "in_progress", conclusion: null, event: "schedule", path: ".github/workflows/programa.yml", created_at: "2026-12-20T10:00:00Z", run_started_at: "2026-12-20T10:00:05Z", updated_at: "2026-12-20T10:00:09Z" };
  const cambio = { sha: "a".repeat(40), commit: { message: "Rango de precios\n\nMás texto", committer: { date: "2026-12-13T18:34:05Z" } }, html_url: "https://github.com/x/commit/a" };
  const { gh, pedidos } = falso((url) => ({ datos: url.includes("/commits") ? [cambio] : { workflow_runs: [run, { ...run, event: "workflow_dispatch", triggering_actor: { login: "github-actions[bot]" } }, { ...run, event: "workflow_dispatch", triggering_actor: { login: "ana" } }] } }));
  const lista = await gh.todas(REPO, 2);
  assert.ok(pedidos[0].url.endsWith("/actions/runs?per_page=40&page=2"), pedidos[0].url);
  assert.deepEqual(lista.map((c) => c.sola), [true, true, false]);
  assert.deepEqual([lista[0].flujo, lista[0].inicio, lista[0].fin], ["programa.yml", run.run_started_at, null]); // (en curso: sin hora final)
  assert.deepEqual(await gh.cambios(REPO, "datos/ajustes.json"), [{ sha: cambio.sha, fecha: "2026-12-13T18:34:05Z", texto: "Rango de precios", url: cambio.html_url }]);
  assert.ok(pedidos[1].url.includes("/commits?path=datos%2Fajustes.json&"), pedidos[1].url);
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
  // lo que encanta queda en favoritos, y al sacarlo de ahí deja de estar
  const { updated, ...m } = otra.d.marcar("Ana", "zo:3", { encanta: 1 });
  assert.deepEqual([m, !!updated], [{ fav: 1, encanta: 1 }, true]);
  assert.deepEqual(Object.keys(otra.d.marcar("Ana", "zo:3", { encanta: 0 })), ["fav", "updated"]);
  otra.d.marcar("Ana", "zo:3", { encanta: 1 });
  assert.deepEqual(Object.keys(otra.d.marcar("Ana", "zo:3", { fav: 0 })), ["updated"]);
  // por qué se descartó: queda con el descarte
  assert.equal(otra.d.marcar("Ana", "zo:4", { discard: 1 }).motivo, undefined);
  assert.equal(otra.d.marcar("Ana", "zo:4", { motivo: " Caro, poca luz " }).motivo, "Caro, poca luz");
  assert.deepEqual(Object.keys(otra.d.marcar("Ana", "zo:4", { motivo: "" })), ["discard", "updated"]);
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

test("si otra compu guardó el mismo perfil, se suman las marcas y se reintenta (hasta 4 veces)", async (t) => {
  t.mock.method(globalThis, "addEventListener", () => {});
  t.mock.method(globalThis, "setTimeout", (f) => { queueMicrotask(f); return 0; }); // (sin esperas)
  const avisos = [], subidos = [];
  globalThis.dispatchEvent = (e) => avisos.push(e.detail.message);
  let choques = 2;
  const deLaOtra = { nombre: "Ana", marcas: { "zo:5": { fav: 1, updated: "2026-01-01T00:00:00" } } };
  const github = {
    leer: async () => ({ contenido: structuredClone(deLaOtra), sha: `s${choques}` }),
    guardar: async (repo, ruta, contenido, sha) => {
      if (choques-- > 0) throw new ErrorDeConflicto("cambió");
      subidos.push({ contenido, sha });
      return "nuevo";
    },
  };
  const d = new Datos({ github, repoDatos: REPO });
  await d.cargarPerfil("ana", "Ana");
  d.marcar("Ana", "zo:1", { fav: 1 });
  await d.guardarPendientes();
  assert.equal(subidos.length, 1);
  assert.deepEqual(Object.keys(subidos[0].contenido.marcas).sort(), ["zo:1", "zo:5"]);
  assert.equal(subidos[0].sha, "s0"); // (el de la última vez que se leyó)
  // si choca siempre, no queda dando vueltas: se avisa
  choques = Infinity;
  d.marcar("Ana", "zo:2", { fav: 1 });
  await d.guardarPendientes();
  assert.match(avisos.at(-1), /cambió varias veces seguidas/);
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
  assert.deepEqual({ ...(await d.guardarPrograma(false)) }, { supported: true, enabled: false });
  assert.deepEqual(guardados.at(-1).contenido.programa, { activo: false });
});

test("la búsqueda del día se pide la primera vez que se abre la página, y otra vez solo si falló", async () => {
  const ahora = Date.UTC(2026, 11, 20, 3, 30); // 00:30 en Buenos Aires: recién empezó el 20
  const corrida = (creada, resultado = "success", estado = "completed") => ({ id: 1, creada, resultado, estado });
  const ayer = corrida("2026-12-20T02:50:00Z"), hoy = (resultado) => corrida("2026-12-20T03:10:00Z", resultado);
  const casos = [
    [{}, [ayer], true],
    [{ programa: { activo: true, hora: "09:00" } }, [], true], // (la hora ya no cuenta)
    [{}, [hoy("success"), ayer], false],
    [{}, [hoy("failure"), ayer], true],
    [{}, [hoy("failure"), hoy("cancelled")], false], // alguien la detuvo
    [{}, [hoy("failure"), hoy("timed_out"), hoy("failure")], false], // ya se probó bastante
    [{}, [corrida("2026-12-19T12:00:00Z", null, "queued")], false], // esperando a que se prenda la PC
    [{ programa: { activo: false } }, [ayer], false],
  ];
  for (const [i, [ajustes, corridas, pide]] of casos.entries()) {
    const { d, lanzados } = conAjustes(ajustes, { corridas });
    assert.equal(await d.buscarSiFalta(ahora), pide, `caso ${i}`);
    assert.deepEqual(lanzados, pide ? [{ completa: "false", borrar: "nada", sola: "true" }] : [], `caso ${i}`);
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
// Lo publicado: entero una vez por día, y lo que cambió desde entonces en archivos aparte
// ---------------------------------------------------------------------------
const { gzipSync, gunzipSync } = await import("node:zlib");
const gunzip = (b) => gunzipSync(b).toString("utf8");
const gz = (x) => new Uint8Array(gzipSync(x instanceof Uint8Array ? x : JSON.stringify(x)));
const sha = (c) => c.repeat(40);
const PREF = ["https://www.zonaprop.com.ar/propiedades/clasificado/", "https://imgar.zonapropcdn.com/avisos/"];
const corto = (n, p = 100) => ({ id: `zo:${n}`, p, s: [["zonaprop", `0/d-${n}.html`, p, "USD"]], ph: [`1/${n}/`, "1.jpg", "2.jpg"] });
const largo = (n, p = 100) => ({ id: `zo:${n}`, p, s: [["zonaprop", `${PREF[0]}d-${n}.html`, p, "USD"]], ph: [`${PREF[1]}${n}/`, "1.jpg", "2.jpg"] });

// archivos: { ruta: [sha, contenido] }; otros: { sha: contenido } (listas de días anteriores); guardadas: { sha: contenido }
// lo que ya está en esta compu
function publicado({ archivos, otros = {}, guardadas = {} }) {
  const bajados = [], cache = new Map(Object.entries(guardadas).map(([s, x]) => [s, gz(x)]));
  const blobs = new Map([...Object.values(archivos), ...Object.entries(otros)].map(([s, x]) => [s, gz(x)]));
  const github = {
    ultimoCommit: async () => sha("f"),
    arbol: async () => Object.fromEntries(Object.entries(archivos).map(([ruta, [s]]) => [ruta, s])),
    guardados: async () => new Set(cache.keys()),
    blob: async (repo, s) => {
      if (!cache.has(s)) {
        bajados.push(s);
        cache.set(s, blobs.get(s));
      }
      return cache.get(s);
    },
    guardarComo: async (s, bytes) => cache.set(s, bytes),
    olvidar: async (s) => cache.delete(s),
    limpiarCache: async () => {},
  };
  return { d: new Datos({ github, repoDatos: `${REPO}-${Math.random()}` }), bajados, cache };
}

const DE_HOY = { ver: 2, items: [corto(1), corto(2), corto(3)], entorno: { e: 1 }, prefijos: PREF };
const CAMBIOS = {
  ver: 4, n: 3, version: "v4", prefijos: PREF, fichas: ["zo:3", "zo:4"],
  bases: { [sha("1")]: 1, [sha("2")]: 2 },
  quita: [[3, "zo:2"]],
  pone: [[2, corto(1)], [3, corto(3, 90)], [4, corto(4)]],
  entorno: [4, { e: 2 }],
};
const ARCHIVOS = { "lista.json.gz": [sha("2"), DE_HOY], "lista-cambios.json.gz": [sha("c"), CAMBIOS] };
const AHORA = [largo(1), largo(3, 90), largo(4)];

test("lista: la entera de hoy con los cambios encima; la próxima vez, solo los cambios", async () => {
  const primera = publicado({ archivos: ARCHIVOS });
  const { items, entorno } = await primera.d.lista();
  assert.deepEqual(items, AHORA);
  assert.deepEqual(entorno, { e: 2 });
  assert.deepEqual(primera.bajados.toSorted(), [sha("2"), sha("c")]);
  const segunda = publicado({ archivos: ARCHIVOS, guardadas: { [sha("2")]: DE_HOY } });
  assert.deepEqual((await segunda.d.lista()).items, AHORA);
  assert.deepEqual(segunda.bajados, [sha("c")]);
});

test("lista: con la de ayer y los cambios no se baja la de hoy (y la armada queda guardada)", async () => {
  const ayer = { items: [corto(1, 120), corto(2), corto(3)], entorno: { e: 1 }, prefijos: PREF }; // (sin su número: lo dicen los cambios)
  const { d, bajados, cache } = publicado({ archivos: ARCHIVOS, guardadas: { [sha("1")]: ayer } });
  assert.deepEqual((await d.lista()).items, AHORA);
  assert.deepEqual(bajados, [sha("c")]);
  await new Promise((r) => setTimeout(r, 50));
  const armada = JSON.parse(gunzip(cache.get(sha("2"))));
  assert.equal(armada.ver, 4);
  assert.deepEqual(armada.items, AHORA);
  // y con esa, los cambios siguientes: solo los posteriores
  const despues = { ...CAMBIOS, ver: 5, n: 2, quita: [[3, "zo:2"], [5, "zo:1"]] };
  const otra = publicado({ archivos: { ...ARCHIVOS, "lista-cambios.json.gz": [sha("d"), despues] }, guardadas: { [sha("2")]: armada } });
  assert.deepEqual((await otra.d.lista()).items, [largo(3, 90), largo(4)]);
});

test("lista: si la guardada no cierra con los cambios, se baja de nuevo", async () => {
  const rota = { ...DE_HOY, items: [corto(1), corto(9)] };
  const { d, bajados } = publicado({ archivos: ARCHIVOS, guardadas: { [sha("2")]: rota } });
  assert.deepEqual((await d.lista()).items, AHORA);
  assert.deepEqual(bajados, [sha("c"), sha("2")]);
});

test("lista: publicada entera (o por una versión anterior), sin cambios que sumar", async () => {
  const entera = { ...DE_HOY, ver: 4, items: [corto(1), corto(3, 90), corto(4)] };
  const recien = { ...CAMBIOS, quita: [], pone: [], bases: { [sha("2")]: 4 } };
  // antes la lista no decía su número, y los cambios no la nombraban
  const anterior = { ...entera };
  delete anterior.ver;
  const viejos = { ...recien, bases: { [sha("1")]: 3 } };
  for (const [lista, cambios] of [[entera, recien], [anterior, viejos]]) {
    const { d, bajados } = publicado({ archivos: { "lista.json.gz": [sha("2"), lista], "lista-cambios.json.gz": [sha("c"), cambios] } });
    assert.deepEqual((await d.lista()).items, AHORA);
    assert.deepEqual(bajados.toSorted(), [sha("2"), sha("c")]);
  }
  const nada = publicado({ archivos: {} });
  assert.deepEqual((await nada.d.lista()).items, []);
});

test("las fichas y las palabras que cambiaron salen de los archivos de cambios", async () => {
  const [g3, g1] = [grupoDeFicha("zo:3"), grupoDeFicha("zo:1")];
  const { d, bajados } = publicado({
    archivos: {
      ...ARCHIVOS,
      [`fichas/${g1}.json.gz`]: [sha("a"), { "zo:1": ["la de siempre"], "zo:3": ["vieja"] }],
      [`fichas/${g3}.json.gz`]: [sha("b"), { "zo:3": ["vieja"] }],
      [`fichas-cambios/${g3[1]}.json.gz`]: [sha("e"), { "zo:3": ["nueva"] }],
      "buscar.bin.gz": [sha("8"), readFileSync(new URL("datos/buscar.bin", import.meta.url))],
      "buscar-cambios.json.gz": [sha("9"), { palabras: { "zo:3": "balcon", "zo:4": "balcon" } }],
    },
  });
  assert.deepEqual(await d.ficha("zo:3"), ["nueva"]);
  assert.ok(!bajados.includes(sha("b"))); // no hace falta la entera
  assert.deepEqual(await d.ficha("zo:1"), ["la de siempre"]);
  assert.deepEqual(await d.ficha("zo:99"), []);
  assert.deepEqual((await d.buscar("balcon", (x) => x)).toSorted(), ["zo:1", "zo:3", "zo:300", "zo:4"]);
  assert.deepEqual(await d.buscar("numero3 -balcon -aviso", (x) => x), []); // "zo:3" ya no dice lo que decía
});

test("si lo publicado es de la versión anterior del buscador, también se busca", async () => {
  const { d } = publicado({ archivos: { ...ARCHIVOS, "buscar.json.gz": [sha("8"), { palabras: { "zo:1": "balcon", "zo:3": "patio" } }] } });
  assert.deepEqual(await d.buscar("balc", (x) => x), ["zo:1"]);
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
