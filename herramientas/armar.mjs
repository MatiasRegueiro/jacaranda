// Arma las páginas de docs/ (paginas.mjs) y el instalador para la PC (instalar/), y pone la versión de cada archivo en su dirección: js/comun.js?v=1a2b3c4d5e
// (la huella de su contenido).
//
// GitHub Pages deja que el navegador guarde cada archivo 10 minutos, y al restaurar pestañas o ir atrás usa lo
// guardado aunque sea viejo. Sin versión, una página nueva puede cargar un archivo nuevo junto a uno viejo que
// declara lo mismo, y la interfaz no arranca. Con la huella en la dirección, cada página pide exactamente los
// archivos con los que se publicó.
//
//   npm run armar                             actualiza docs/ (después de cambiar un .js, un .css, paginas.mjs, plantillas/ o instalar/)
//   node herramientas/armar.mjs --revisar     no cambia nada: falla si algo quedó sin actualizar o si sobra un archivo
//
// Los módulos (import … from "./x.js") también llevan la versión de lo que importan, así que la huella de un módulo
// cambia si cambia cualquiera de los que usa.
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { html, PAGINAS } from "./paginas.mjs";
import { zip } from "./zip.mjs";

const RAIZ = join(dirname(fileURLToPath(import.meta.url)), "..");
const DOCS = join(RAIZ, "docs");
const huella = (texto) => createHash("sha256").update(texto).digest("hex").slice(0, 10);
const IMPORT = /(\bfrom\s+|\bimport\s*\(?\s*)"(\.\/[\w-]+\.js)(?:\?v=[0-9a-f]+)?"/g;
// en el HTML: los .js y .css
const REF = /((?:src|href)=")\/((?:js|css)\/[\w./-]+\.(?:js|css))"/g;

function archivos(carpeta, filtro) {
  return readdirSync(carpeta, { recursive: true, withFileTypes: true })
    .filter((e) => e.isFile() && filtro(e.name))
    .map((e) => join(e.parentPath, e.name));
}

// Los módulos (js/*.js con import o export), con sus import ya versionados: { ruta: texto }
function modulos() {
  const js = join(DOCS, "js");
  const textos = {};
  for (const f of readdirSync(js)) {
    if (!f.endsWith(".js")) continue;
    const t = readFileSync(join(js, f), "utf8");
    if (/^\s*(import|export)\s/m.test(t)) textos[f] = t;
  }
  const hechos = {};
  const visitando = new Set();
  const armar = (f) => {
    if (hechos[f]) return hechos[f];
    if (visitando.has(f)) throw new Error(`import circular en ${f}`);
    visitando.add(f);
    const t = textos[f].replace(IMPORT, (_, antes, dep) => {
      const nombre = dep.slice(2);
      if (!textos[nombre]) throw new Error(`${f} importa ${dep}, que no es un módulo de js/`);
      return `${antes}"${dep}?v=${huella(armar(nombre))}"`;
    });
    visitando.delete(f);
    hechos[f] = t;
    return t;
  };
  for (const f of Object.keys(textos)) armar(f);
  return Object.fromEntries(Object.entries(hechos).map(([f, t]) => [join(js, f), t]));
}

// El instalador del buscador para una PC nueva, que se baja de Ajustes
const INSTALADOR = join(DOCS, "descargas", "instalar-jacaranda.zip");
const DEL_INSTALADOR = ["Leeme.txt", "Instalar en esta PC.bat", "Agregar un segundo runner.bat", "instalar.ps1"];
const instalador = () => zip(DEL_INSTALADOR.map((n) => [n, readFileSync(join(RAIZ, "instalar", n))]));

const archivoDe = (p) => join(DOCS, p.archivo ?? join(p.ruta, "index.html"));

/** Lo que cambiaría: [{ ruta, antes, despues }], con despues: null si sobra (con escribir: true, además lo guarda). */
export function armar({ escribir = false } = {}) {
  const nuevo = modulos();
  const contenido = (ruta) => nuevo[ruta] ?? readFileSync(ruta, "utf8");
  for (const p of PAGINAS) {
    nuevo[archivoDe(p)] = html(p).replace(REF, (_, attr, archivo) => `${attr}/${archivo}?v=${huella(contenido(join(DOCS, archivo)))}"`);
  }
  // una página que ya no está en paginas.mjs sobra
  for (const ruta of archivos(DOCS, (n) => n.endsWith(".html"))) nuevo[ruta] ??= null;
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

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const revisar = process.argv.includes("--revisar");
  const cambios = armar({ escribir: !revisar });
  for (const c of cambios) console.log(`${revisar ? "sin actualizar" : c.despues === null ? "borrado" : "actualizado"}: ${c.ruta}`);
  if (revisar && cambios.length) {
    console.error("docs/ no está al día: corré npm run armar.");
    process.exit(1);
  }
}
