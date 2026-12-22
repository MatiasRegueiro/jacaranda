// Los scripts de la interfaz (los que no son módulos) comparten funciones y variables. Se revisan juntos, página por
// página, en el orden en que los carga cada una: que no falte ni sobre nada entre archivos y que al cargarse no usen algo
// que todavía no se declaró.
import assert from "node:assert/strict";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import test from "node:test";
import vm from "node:vm";
import { Linter } from "eslint";
import globals from "globals";
import { armar } from "../herramientas/armar.mjs";
import { PAGINAS } from "../herramientas/paginas.mjs";

const DOCS = new URL("../docs/", import.meta.url);
const codigo = (ruta) => readFileSync(new URL(ruta, DOCS), "utf8");
const enlace = (p) => p.archivo ?? `${p.ruta ? `${p.ruta}/` : ""}index.html`;

// Cada página con su HTML y sus scripts comunes propios, en orden (sin los módulos ni lo de vendor/)
const SITIO = PAGINAS.map((p) => {
  const html = codigo(enlace(p));
  const scripts = [...html.matchAll(/<script(?![^>]*type="module")[^>]*src="\/(js\/[^"?]+)\?v=[0-9a-f]{10}"/g)].map((m) => m[1]);
  return { ...p, nombre: enlace(p), html, scripts };
});
const pagina = (ruta) => SITIO.find((p) => p.ruta === ruta);
// una de cada juego de scripts (las copias del buscador y las páginas de barrio cargan lo mismo)
const DISTINTAS = [...new Map(SITIO.map((p) => [p.scripts.join(), p])).values()];

test("docs/ está al día (npm run armar) y no sobra ninguna página", () => {
  // si no, el navegador puede mezclar un archivo nuevo con uno viejo que guardó, y la página no arranca
  assert.deepEqual(armar().map((c) => c.ruta), []);
});

test("todas las páginas arrancan igual: tema, comunes y encabezado", () => {
  for (const { nombre, scripts } of SITIO) assert.deepEqual(scripts.slice(0, 3), ["js/tema.js", "js/comun.js", "js/encabezado.js"], nombre);
});

const NAVEGADOR = new Set([...Object.keys(globals.browser), ...VENDOR()]);
// lo que declara lo de vendor/
function VENDOR() {
  return ["L"];
}

test("a ninguna página le falta una función o variable", () => {
  for (const { nombre, scripts } of DISTINTAS) {
    const errores = new Linter().verify(scripts.map(codigo).join("\n;\n"), [{
      languageOptions: { ecmaVersion: 2024, sourceType: "script", globals: Object.fromEntries([...NAVEGADOR].map((k) => [k, "readonly"])) },
      rules: { "no-undef": "error", "no-redeclare": "error" },
    }]);
    assert.deepEqual(errores.map((e) => `${e.ruleId}: ${e.message}`), [], nombre);
  }
});

test("no sobra nada: todo lo que se declara lo usa alguna página", () => {
  // lo que no se usa en una puede usarse en otra: sobra lo que no usa ninguna
  const sinUso = DISTINTAS.map(({ scripts }) => {
    const textos = scripts.map(codigo);
    const mensajes = new Linter().verify(textos.join("\n;\n"), [{
      languageOptions: { ecmaVersion: 2024, sourceType: "script" },
      rules: { "no-unused-vars": ["error", { vars: "all", args: "none", caughtErrors: "none" }] },
    }]);
    const declaradas = new Set(textos.flatMap((t) => [...t.matchAll(/^(?:async )?(?:function|const|let)\s+(\w+)/gm)].map((m) => m[1])));
    return { declaradas, sinUsar: new Set(mensajes.map((e) => /'(\w+)'/.exec(e.message)[1])) };
  });
  const usadas = new Set(sinUso.flatMap(({ declaradas, sinUsar }) => [...declaradas].filter((n) => !sinUsar.has(n))));
  // (las usan los módulos, por window: principal.js, cuenta.js y sesion.js)
  for (const n of ["boot", "olvidar", "salir", "toast", "preguntar"]) usadas.add(n);
  const sobran = [...new Set(sinUso.flatMap(({ declaradas }) => [...declaradas]))].filter((n) => !usadas.has(n));
  assert.deepEqual(sobran, []);
});

test("no sobra ningún archivo de js/ ni de css/", () => {
  const usados = new Set(SITIO.flatMap((p) => [...p.html.matchAll(/(?:src|href)="\/((?:js|css)\/[^"?]+)/g)].map((m) => m[1])));
  const todos = ["js", "css"].flatMap((c) => readdirSync(new URL(`${c}/`, DOCS), { recursive: true }).filter((f) => /\.(js|css)$/.test(f)).map((f) => `${c}/${f}`));
  // los que carga otro archivo (módulos y trabajadores): los nombra el que los usa
  const nombrados = todos.map(codigo).join("\n");
  assert.deepEqual(todos.filter((f) => !usados.has(f) && !nombrados.includes(f.split("/").pop())), []);
});

// Un navegador de mentira: cualquier cosa devuelve algo que se puede usar como cualquier cosa
const algo = new Proxy(function () {}, {
  get: (_, k) => (k === Symbol.toPrimitive ? () => "" : k === Symbol.iterator ? function* () {} : algo),
  apply: () => algo,
  construct: () => algo,
  set: () => true,
  has: () => true,
});
const contexto = () => new Proxy({ console, Math, JSON, Date, Object, Array, Set, Map, Promise, Intl, Number, String, RegExp, Symbol, Error, URL, URLSearchParams, structuredClone, setTimeout, clearTimeout }, {
  // solo lo que tiene un navegador: un nombre de otro script que todavía no se cargó tiene que fallar
  get: (o, k) => (k in o ? o[k] : NAVEGADOR.has(k) ? algo : undefined),
  has: (o, k) => k in o || NAVEGADOR.has(k),
});

test("al cargarse no usan nada antes de que esté declarado", () => {
  for (const { nombre, scripts } of DISTINTAS) {
    const ctx = vm.createContext(contexto());
    for (const s of scripts) assert.doesNotThrow(() => vm.runInContext(codigo(s), ctx, { filename: s }), `${nombre}: ${s}`);
  }
});

test("la política de seguridad de cada página: solo código propio y solo se conecta con lo suyo", () => {
  for (const { nombre, html, sesion } of SITIO) {
    const csp = /http-equiv="Content-Security-Policy" content="([^"]+)"/.exec(html)[1];
    assert.match(csp, /^default-src 'none'; script-src 'self'; /, nombre);
    assert.match(html, /<meta name="robots" content="noindex, nofollow">/, nombre);
    // GitHub (la sesión y el token), solo en las que la usan
    assert.equal(csp.includes("api.github.com"), sesion !== undefined, nombre);
    assert.equal(html.includes("js/principal.js"), sesion !== undefined, nombre);
  }
});

test("el encabezado y el menú son los mismos en todas, con la página abierta marcada", () => {
  const menu = (p) => /<nav class="menu-panel"[\s\S]*?<\/nav>/.exec(p.html)[0].replaceAll(' aria-current="page"', "").replace(/\s*<li class="solo-chico">.*?<\/li>/, "");
  for (const p of SITIO) {
    assert.equal(menu(p), menu(SITIO[0]), p.nombre);
    assert.match(p.html, /<button class="menu-btn" type="button" popovertarget="menu"/, p.nombre);
  }
  for (const ruta of ["ayuda", "ajustes", "estado", "precios", "favoritos"]) {
    assert.match(pagina(ruta).html, new RegExp(`<a href="/${ruta}/"[^>]* aria-current="page"`), ruta);
  }
});

test("todos los links internos llevan a una página que existe", () => {
  const existe = (ruta) => existsSync(new URL(`.${ruta}${ruta.endsWith("/") ? "index.html" : ""}`, DOCS));
  const textos = [...SITIO.map((p) => [p.nombre, p.html]), ...readdirSync(new URL("js/", DOCS), { recursive: true }).filter((f) => f.endsWith(".js")).map((f) => [f, codigo(`js/${f}`)])];
  for (const [nombre, texto] of textos) {
    for (const [, ruta] of texto.matchAll(/(?:href=|location\.(?:href|assign|replace) ?[=(] ?|')["'`]?(\/[a-z0-9/-]+\/)(?=[#?"'`])/g)) assert.ok(existe(ruta), `${nombre}: ${ruta}`);
  }
});

test("la portada: entrar y las herramientas, sin los scripts del buscador", () => {
  const { html, scripts } = pagina("");
  assert.match(html, /data-pagina="portada" data-sesion="portada"/);
  assert.match(html, /id="formAcceso"/);
  assert.match(html, /id="formConfigurar"/);
  assert.deepEqual(scripts, ["js/tema.js", "js/comun.js", "js/encabezado.js"]);
});
