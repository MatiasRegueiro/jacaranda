import { readdirSync, readFileSync } from "node:fs";
import js from "@eslint/js";
import globals from "globals";

// Los archivos de la página son de dos tipos:
// - módulos (acceso, cifrado, cuenta, datos, github, principal, sesion…), con import/export;
// - los de la interfaz (app/*, comun, encabezado, paginas…), que comparten funciones y variables globales entre sí: se
//   cargan en el orden que dice herramientas/paginas.mjs, y tests/carga.test.js revisa juntos los de cada página (lo que
//   falta y lo que sobra).
const esModulo = (f) => /^\s*(import|export)\s/m.test(readFileSync(new URL(`docs/js/${f}`, import.meta.url), "utf8"));
const INTERFAZ = readdirSync(new URL("docs/js/", import.meta.url), { recursive: true })
  .filter((f) => f.endsWith(".js") && !esModulo(f))
  .map((f) => `docs/js/${f}`);

export default [
  js.configs.recommended,
  {
    files: ["docs/js/**/*.js"],
    languageOptions: { ecmaVersion: 2024, sourceType: "module", globals: globals.browser },
  },
  {
    files: INTERFAZ,
    languageOptions: { sourceType: "script", globals: globals.browser },
    rules: {
      // Se usan entre archivos: lo que no se usa en uno puede usarse en otro.
      "no-undef": "off",
      "no-unused-vars": ["error", { vars: "local", args: "none", caughtErrors: "none" }],
    },
  },
  {
    // lo que guarda la página en el aparato (service worker)
    files: ["docs/sw.js"],
    languageOptions: { ecmaVersion: 2024, sourceType: "script", globals: globals.serviceworker },
  },
  {
    // lo que corre en Chrome, en la PC de la búsqueda (lo cargan jacaranda/*.py)
    files: ["jacaranda/*.js"],
    languageOptions: { ecmaVersion: 2024, sourceType: "script", globals: globals.browser },
    rules: {
      "no-unused-vars": ["error", { args: "none", caughtErrors: "none" }],
      "no-empty": ["error", { allowEmptyCatch: true }],
    },
  },
  {
    files: ["tests/**/*.js", "tests/**/*.mjs", "herramientas/**/*.mjs", "eslint.config.js"],
    languageOptions: { ecmaVersion: 2024, sourceType: "module", globals: globals.node },
  },
  {
    rules: {
      eqeqeq: ["error", "smart"],
      "no-implied-eval": "error",
      "no-new-func": "error",
      "no-script-url": "error",
      "prefer-const": "error",
      "no-var": "error",
      "no-restricted-globals": ["error", "eval"],
    },
  },
];
