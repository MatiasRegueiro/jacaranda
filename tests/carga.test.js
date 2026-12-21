// Los scripts de la interfaz (los comunes de index.html: app/*.js, ayuda.js, …) comparten funciones y variables.
// Se revisan juntos, en el orden en que los carga index.html: que no falte ni sobre nada entre archivos y que al
// cargarse no usen algo que todavía no se declaró.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import vm from "node:vm";
import { Linter } from "eslint";
import globals from "globals";

const DOCS = new URL("../docs/", import.meta.url);
const html = readFileSync(new URL("index.html", DOCS), "utf8");
// los scripts comunes propios, en orden (sin los módulos ni lo de vendor/)
const SCRIPTS = [...html.matchAll(/<script(?![^>]*type="module")[^>]*src="(js\/[^"]+)"/g)].map((m) => m[1]);
const codigo = (ruta) => readFileSync(new URL(ruta, DOCS), "utf8");

test("index.html carga los scripts de la interfaz en orden", () => {
  assert.equal(SCRIPTS[0], "js/tema.js");
  assert.ok(SCRIPTS.includes("js/app/inicio.js") && SCRIPTS.at(-1) === "js/exportar.js", SCRIPTS.join());
  assert.ok(SCRIPTS.indexOf("js/app/inicio.js") < SCRIPTS.indexOf("js/app/ventanas.js"));
  assert.ok(!SCRIPTS.includes("js/app.js")); // queda solo para las páginas viejas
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

test("al cargarse no usan nada antes de que esté declarado", () => {
  // un navegador de mentira: cualquier cosa devuelve algo que se puede usar como cualquier cosa
  const algo = new Proxy(function () {}, {
    get: (_, k) => (k === Symbol.toPrimitive ? () => "" : k === Symbol.iterator ? function* () {} : algo),
    apply: () => algo,
    construct: () => algo,
    set: () => true,
  });
  const ctx = vm.createContext(new Proxy({ console, Math, JSON, Date, Object, Array, Set, Map, Promise, Intl, Number, String, RegExp, Symbol, Error, URL, URLSearchParams, structuredClone, setTimeout, clearTimeout }, {
    // solo lo que tiene un navegador: un nombre de otro script que todavía no se cargó tiene que fallar
    get: (o, k) => (k in o ? o[k] : NAVEGADOR.has(k) ? algo : undefined),
    has: (o, k) => k in o || NAVEGADOR.has(k),
  }));
  for (const ruta of SCRIPTS) {
    assert.doesNotThrow(() => vm.runInContext(codigo(ruta), ctx, { filename: ruta }), ruta);
  }
});
