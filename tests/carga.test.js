// Los scripts de la interfaz (los comunes de buscar/index.html: app/*.js, ayuda.js, …) comparten funciones y variables.
// Se revisan juntos, en el orden en que los carga el buscador: que no falte ni sobre nada entre archivos y que al
// cargarse no usen algo que todavía no se declaró.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import vm from "node:vm";
import { Linter } from "eslint";
import { versionar } from "../herramientas/versiones.mjs";
import globals from "globals";

const DOCS = new URL("../docs/", import.meta.url);
const html = readFileSync(new URL("buscar/index.html", DOCS), "utf8");
// los scripts comunes propios, en orden (sin los módulos ni lo de vendor/)
const SCRIPTS = [...html.matchAll(/<script(?![^>]*type="module")[^>]*src="\/(js\/[^"?]+)(?:\?v=[0-9a-f]+)?"/g)].map((m) => m[1]);
const codigo = (ruta) => readFileSync(new URL(ruta, DOCS), "utf8");

test("el buscador carga los scripts de la interfaz en orden", () => {
  assert.equal(SCRIPTS[0], "js/tema.js");
  assert.ok(SCRIPTS.includes("js/app/inicio.js") && SCRIPTS.at(-1) === "js/exportar.js", SCRIPTS.join());
  assert.ok(SCRIPTS.indexOf("js/app/inicio.js") < SCRIPTS.indexOf("js/app/ventanas.js"));
  assert.ok(SCRIPTS.indexOf("js/app/ventanas.js") < SCRIPTS.indexOf("js/app/rutas.js"));
});

test("juntos no les falta ni les sobra nada", () => {
  const todo = SCRIPTS.map(codigo).join("\n;\n");
  const errores = new Linter().verify(todo, [{
    languageOptions: { ecmaVersion: 2024, sourceType: "script", globals: { ...globals.browser, L: "readonly" } },
    rules: { "no-undef": "error", "no-unused-vars": ["error", { vars: "all", args: "none", caughtErrors: "none" }], "no-redeclare": "error" },
  }]);
  assert.deepEqual(errores.map((e) => `${e.ruleId}: ${e.message}`), []);
});

const NAVEGADOR = new Set([...Object.keys(globals.browser), "L"]);

// Un navegador de mentira: cualquier cosa devuelve algo que se puede usar como cualquier cosa
const algo = new Proxy(function () {}, {
  get: (_, k) => (k === Symbol.toPrimitive ? () => "" : k === Symbol.iterator ? function* () {} : algo),
  apply: () => algo,
  construct: () => algo,
  set: () => true,
});
const contexto = () => new Proxy({ console, Math, JSON, Date, Object, Array, Set, Map, Promise, Intl, Number, String, RegExp, Symbol, Error, URL, URLSearchParams, structuredClone, setTimeout, clearTimeout }, {
  // solo lo que tiene un navegador: un nombre de otro script que todavía no se cargó tiene que fallar
  get: (o, k) => (k in o ? o[k] : NAVEGADOR.has(k) ? algo : undefined),
  has: (o, k) => k in o || NAVEGADOR.has(k),
});

test("al cargarse no usan nada antes de que esté declarado", () => {
  const ctx = vm.createContext(contexto());
  for (const ruta of SCRIPTS) {
    assert.doesNotThrow(() => vm.runInContext(codigo(ruta), ctx, { filename: ruta }), ruta);
  }
});

// ---------------------------------------------------------------------------
// Las páginas que se abren sin entrar (créditos, gastos, precios, ayuda)
// ---------------------------------------------------------------------------
const ABIERTAS = ["creditos-hipotecarios", "gastos/compra", "gastos/venta", "precios", "ayuda"].map((ruta) => {
  const pagina = readFileSync(new URL(`${ruta}/index.html`, DOCS), "utf8");
  const scripts = [...pagina.matchAll(/<script[^>]*src="\/(js\/[^"?]+)(?:\?v=[0-9a-f]+)?"/g)].map((m) => m[1]);
  return { ruta, pagina, scripts };
});

test("las páginas abiertas no tocan nada privado y no aparecen en los buscadores", () => {
  for (const { ruta, pagina, scripts } of ABIERTAS) {
    const csp = /http-equiv="Content-Security-Policy" content="([^"]+)"/.exec(pagina)?.[1] ?? "";
    assert.match(csp, /default-src 'none'; script-src 'self';/, ruta);
    assert.doesNotMatch(csp, /github/, ruta); // sin GitHub: ni la sesión ni el token
    assert.match(pagina, /<meta name="robots" content="noindex, nofollow">/, ruta);
    // nada de lo que usa la sesión
    for (const s of ["js/principal.js", "js/datos.js", "js/sesion.js", "js/github.js"]) assert.ok(!scripts.includes(s), `${ruta}: ${s}`);
    assert.deepEqual([scripts[0], scripts[1], scripts.at(-1)], ["js/tema.js", "js/comun.js", "js/paginas.js"], ruta);
  }
});

test("las páginas abiertas tienen el mismo encabezado (con la suya marcada)", () => {
  const encabezado = (p) => /<header[\s\S]*?<\/header>/.exec(p)[0].replace(' aria-current="page"', "");
  const primero = encabezado(ABIERTAS[0].pagina);
  for (const { ruta, pagina } of ABIERTAS) {
    assert.equal(encabezado(pagina), primero, ruta);
    assert.equal((pagina.match(/aria-current="page"/g) || []).length, 1, ruta);
  }
});

test("los scripts de las páginas abiertas: nada sin declarar y se cargan sin errores", () => {
  const todos = [...new Set(ABIERTAS.flatMap((p) => p.scripts))];
  const errores = new Linter().verify(todos.map(codigo).join("\n;\n"), [{
    languageOptions: { ecmaVersion: 2024, sourceType: "script", globals: { ...globals.browser } },
    rules: { "no-undef": "error", "no-redeclare": "error" },
  }]);
  assert.deepEqual(errores.map((e) => `${e.ruleId}: ${e.message}`), []);
  for (const { ruta, scripts } of ABIERTAS) {
    const ctx = vm.createContext(contexto());
    for (const s of scripts) assert.doesNotThrow(() => vm.runInContext(codigo(s), ctx, { filename: s }), `${ruta}: ${s}`);
  }
});

test("cada archivo de la página se pide con la versión que tiene (npm run versiones)", () => {
  // si no, el navegador puede mezclar un archivo nuevo con uno viejo que guardó, y la página no arranca
  assert.deepEqual(versionar().map((c) => c.ruta), []);
  assert.match(html, /src="\/js\/comun\.js\?v=[0-9a-f]{10}"/);
  assert.match(html, /href="\/css\/estilos\.css\?v=[0-9a-f]{10}"/);
});

test("las direcciones del buscador son copias de buscar/index.html, cada una con su vista", () => {
  for (const vista of ["depto", "favoritos", "ajustes", "estado"]) {
    const copia = readFileSync(new URL(`${vista}/index.html`, DOCS), "utf8");
    assert.match(copia, new RegExp(`data-pagina="buscador" data-vista="${vista}"`));
    const sinVista = (t) => t.replace(/<!-- Copia[^>]*-->\n/, "").replace(/data-vista="\w+"/, "").replace(/<title>[^<]*<\/title>/, "");
    assert.equal(sinVista(copia), sinVista(html), vista);
  }
});

test("la portada: entrar y las herramientas, sin los scripts del buscador", () => {
  const portada = readFileSync(new URL("index.html", DOCS), "utf8");
  assert.match(portada, /data-pagina="portada"/);
  assert.match(portada, /id="formAcceso"/);
  assert.match(portada, /id="formConfigurar"/);
  assert.match(portada, /<meta name="robots" content="noindex, nofollow">/);
  const scripts = [...portada.matchAll(/<script[^>]*src="\/(js\/[^"?]+)/g)].map((m) => m[1]);
  assert.deepEqual(scripts, ["js/tema.js", "js/principal.js"]);
  for (const ruta of ["creditos-hipotecarios", "gastos/compra", "gastos/venta", "precios", "ayuda"]) assert.match(portada, new RegExp(`href="/${ruta}/"`));
});
