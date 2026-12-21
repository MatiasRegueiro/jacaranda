import js from "@eslint/js";
import globals from "globals";

// Los archivos de la página son de dos tipos:
// - módulos (acceso, cifrado, cuenta, datos, github, principal, sesion…), con import/export;
// - los de la interfaz (app/*, comun, ayuda, calculadoras, credito…, y paginas.js en las páginas abiertas), que comparten
//   funciones y variables globales entre sí (se cargan en orden desde index.html; tests/carga.test.js
//   los revisa juntos, con lo que falta y lo que sobra).
const INTERFAZ = ["app/*", "app", "comun", "guias", "calculadoras", "precios", "paginas", "ayuda", "asistente", "evolucion", "credito", "tema", "exportar"].map((n) => `docs/js/${n}.js`);

export default [
  js.configs.recommended,
  {
    files: ["docs/js/**/*.js"],
    languageOptions: { ecmaVersion: 2024, sourceType: "module", globals: globals.browser },
  },
  {
    files: INTERFAZ,
    languageOptions: { sourceType: "script", globals: { ...globals.browser, L: "readonly" } },
    rules: {
      // Se usan entre archivos: lo que no se usa en uno puede usarse en otro.
      "no-undef": "off",
      "no-unused-vars": ["error", { vars: "local", args: "none", caughtErrors: "none" }],
    },
  },
  {
    // lo que corre en Chrome, en la PC de la búsqueda (lo carga jacaranda/*.py)
    files: ["jacaranda/cuenta.js"],
    languageOptions: { ecmaVersion: 2024, sourceType: "script", globals: globals.browser },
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
