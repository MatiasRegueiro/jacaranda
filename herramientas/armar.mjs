// Arma lo que se publica en docs/: las páginas (paginas.mjs), sus archivos de código y de estilos, y el instalador para la PC
// (instalar/).
//
// Los archivos de docs/js/ y docs/css/ son los que se editan. A las páginas llegan juntos y achicados (con esbuild), en
// docs/juntos/: uno con lo de cada página, uno con los módulos de la sesión y los estilos (los de todas y, en el buscador,
// los suyos). Así se bajan cuatro o cinco archivos en lugar de cincuenta.
//
// Cada archivo va con la huella de su contenido en la dirección: juntos/buscador.js?v=1a2b3c4d5e. GitHub Pages deja que el
// navegador guarde cada archivo 10 minutos, y al restaurar pestañas o ir atrás usa lo guardado aunque sea viejo: con la
// huella, cada página pide exactamente los archivos con los que se publicó (y el que los guarda, docs/sw.js, sabe cuáles).
//
//   npm run armar                             actualiza docs/ (después de cambiar un .js, un .css, paginas.mjs, plantillas/ o instalar/)
//   node herramientas/armar.mjs --revisar     no cambia nada: falla si algo quedó sin actualizar o si sobra un archivo
//   node herramientas/armar.mjs --donde buscador.js:12:345
//                                             qué archivo y renglón es ese lugar de un archivo achicado (lo que dice un error)
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { SourceMap } from "node:module";
import { dirname, join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { buildSync, transformSync } from "esbuild";
import { html, PAGINAS, scriptsDe } from "./paginas.mjs";
import { zip } from "./zip.mjs";

const RAIZ = join(dirname(fileURLToPath(import.meta.url)), "..");
const DOCS = join(RAIZ, "docs");
const huella = (contenido) => createHash("sha256").update(contenido).digest("hex").slice(0, 10);
// en el HTML: los .js y .css
const REF = /((?:src|href)=")\/((?:js|juntos)\/[\w./-]+\.(?:js|css))"/g;

function archivos(carpeta, filtro) {
  return existsSync(carpeta)
    ? readdirSync(carpeta, { recursive: true, withFileTypes: true })
        .filter((e) => e.isFile() && filtro(e.name))
        .map((e) => join(e.parentPath, e.name))
    : [];
}

// (con renglones cortos: un cambio chico no cambia todo el archivo, y un error dice un renglón que sirve)
const ACHICAR = { minify: true, charset: "utf8", legalComments: "none", lineLimit: 400 };
const VIEJO = ["chrome120", "firefox121", "safari17"]; // hasta qué navegadores tiene que andar

// Los scripts comunes de una página, uno atrás del otro: comparten funciones y variables, y por eso sus nombres no se tocan
const fuentesDe = (nombres) => nombres.map((n) => ({ nombre: `docs/js/${n}.js`, codigo: `${readFileSync(join(DOCS, "js", `${n}.js`), "utf8").trimEnd()}\n;\n` }));
const juntar = (nombres, mas = {}) => transformSync(fuentesDe(nombres).map((f) => f.codigo).join(""), { ...ACHICAR, target: VIEJO, ...mas });

// Lo que va en docs/juntos/: { nombre: texto }
function juntos() {
  const res = {};
  for (const p of PAGINAS) res[`${p.pagina}.js`] ??= juntar(scriptsDe(p)).code;
  // los módulos de la sesión, desde principal.js
  res["principal.js"] = buildSync({ ...ACHICAR, target: VIEJO, entryPoints: [join(DOCS, "js", "principal.js")], bundle: true, format: "esm", write: false }).outputFiles[0].text;
  for (const n of ["estilos.css", "buscador.css"]) res[n] = transformSync(readFileSync(join(DOCS, "css", n), "utf8"), { ...ACHICAR, loader: "css", target: "esnext" }).code;
  return Object.fromEntries(Object.entries(res).map(([n, t]) => [join(DOCS, "juntos", n), t]));
}

// El instalador del buscador para una PC nueva, que se baja de Ajustes
const INSTALADOR = join(DOCS, "descargas", "instalar-jacaranda.zip");
const DEL_INSTALADOR = ["Leeme.txt", "Instalar en esta PC.bat", "Agregar un segundo runner.bat", "instalar.ps1"];
const instalador = () => zip(DEL_INSTALADOR.map((n) => [n, readFileSync(join(RAIZ, "instalar", n))]));

const archivoDe = (p) => join(DOCS, p.archivo ?? join(p.ruta, "index.html"));

/** Lo que cambiaría: [{ ruta, antes, despues }], con despues: null si sobra (con escribir: true, además lo guarda). */
export function armar({ escribir = false } = {}) {
  const nuevo = juntos();
  const contenido = (ruta) => nuevo[ruta] ?? readFileSync(ruta, "utf8");
  for (const p of PAGINAS) {
    nuevo[archivoDe(p)] = html(p).replace(REF, (_, attr, archivo) => `${attr}/${archivo}?v=${huella(contenido(join(DOCS, archivo)))}"`);
  }
  // una página que ya no está en paginas.mjs sobra, y lo de juntos/ que ya no usa ninguna, también
  for (const ruta of [...archivos(DOCS, (n) => n.endsWith(".html")), ...archivos(join(DOCS, "juntos"), () => true)]) nuevo[ruta] ??= null;
  const cambios = [];
  nuevo[INSTALADOR] = instalador();
  for (const [ruta, despues] of Object.entries(nuevo)) {
    const antes = !existsSync(ruta) ? null : Buffer.isBuffer(despues) ? readFileSync(ruta) : readFileSync(ruta, "utf8");
    if (Buffer.isBuffer(antes) ? antes.equals(despues) : antes === despues) continue;
    cambios.push({ ruta: relative(RAIZ, ruta), antes, despues });
    if (!escribir) continue;
    if (despues === null) rmSync(ruta);
    else {
      mkdirSync(dirname(ruta), { recursive: true });
      writeFileSync(ruta, despues);
    }
  }
  return cambios;
}

/** Dónde está en docs/js/ un lugar de un archivo de juntos/ ("buscador.js:12:345"): "docs/js/app/lista.js:80", o "". */
export function donde(lugar) {
  const [, nombre, renglon, columna] = /([\w-]+)\.js:(\d+):(\d+)/.exec(lugar) ?? [];
  const p = PAGINAS.find((x) => x.pagina === nombre);
  if (!p) return "";
  const { map } = juntar(scriptsDe(p), { sourcemap: "external", sourcefile: "junto" });
  let linea = new SourceMap(JSON.parse(map)).findEntry(renglon - 1, columna - 1).originalLine;
  for (const { nombre: archivo, codigo } of fuentesDe(scriptsDe(p))) {
    const largo = codigo.split("\n").length - 1;
    if (linea < largo) return `${archivo}:${linea + 1}`;
    linea -= largo;
  }
  return "";
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const buscar = process.argv[process.argv.indexOf("--donde") + 1];
  if (process.argv.includes("--donde")) {
    console.log(donde(buscar) || "No lo encontré.");
  } else {
    const revisar = process.argv.includes("--revisar");
    const cambios = armar({ escribir: !revisar });
    for (const c of cambios) console.log(`${revisar ? "sin actualizar" : c.despues === null ? "borrado" : "actualizado"}: ${c.ruta}`);
    if (revisar && cambios.length) {
      console.error("docs/ no está al día: corré npm run armar.");
      process.exit(1);
    }
  }
}
