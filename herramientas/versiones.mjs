// Pone la versión de cada archivo en su dirección: js/comun.js?v=1a2b3c4d5e (la huella de su contenido).
//
// GitHub Pages deja que el navegador guarde cada archivo 10 minutos, y al restaurar pestañas o ir atrás usa lo
// guardado aunque sea viejo. Sin versión, una página nueva puede cargar un archivo nuevo junto a uno viejo que
// declara lo mismo, y la interfaz no arranca. Con la huella en la dirección, cada página pide exactamente los
// archivos con los que se publicó.
//
//   npm run versiones          actualiza docs/ (después de cambiar cualquier .js o .css de la página o buscar/index.html)
//   node herramientas/versiones.mjs --revisar   no cambia nada: falla si algo quedó sin actualizar
//
// Los módulos (import … from "./x.js") también llevan la versión de lo que importan, así que la huella de un módulo
// cambia si cambia cualquiera de los que usa.
//
// También arma las copias de buscar/index.html para las otras direcciones del buscador (/depto/, /favoritos/,
// /ajustes/ y /estado/, ver js/app/rutas.js): la misma página, con su vista y su título.
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import { fileURLToPath } from "node:url";

const DOCS = join(dirname(fileURLToPath(import.meta.url)), "..", "docs");
const huella = (texto) => createHash("sha256").update(texto).digest("hex").slice(0, 10);
const IMPORT = /(\bfrom\s+|\bimport\s*\(?\s*)"(\.\/[\w-]+\.js)(?:\?v=[0-9a-f]+)?"/g;
// en el HTML: los .js y .css propios y de vendor/ (con / adelante en las páginas de carpetas)
const REF = /((?:src|href)=")(\/?)((?:js|css|vendor)\/[\w./-]+\.(?:js|css))(?:\?v=[0-9a-f]+)?"/g;

function archivos(carpeta, filtro) {
  const out = [];
  for (const e of readdirSync(carpeta, { withFileTypes: true })) {
    const ruta = join(carpeta, e.name);
    if (e.isDirectory()) out.push(...archivos(ruta, filtro));
    else if (filtro(e.name)) out.push(ruta);
  }
  return out;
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

// Las copias del buscador: { ruta: texto }
export const COPIAS = { depto: "Departamento", favoritos: "Favoritos", ajustes: "Ajustes", estado: "Estado de la búsqueda" };
function copias() {
  const base = readFileSync(join(DOCS, "buscar", "index.html"), "utf8");
  if (!base.includes('data-vista="buscar"')) throw new Error("buscar/index.html tiene que decir data-vista=\"buscar\"");
  return Object.fromEntries(
    Object.entries(COPIAS).map(([vista, titulo]) => [
      join(DOCS, vista, "index.html"),
      base
        .replace("<!doctype html>\n", "<!doctype html>\n<!-- Copia de buscar/index.html: la arma npm run versiones (no la cambies acá) -->\n")
        .replace('data-vista="buscar"', `data-vista="${vista}"`)
        .replace(/<title>[^<]*<\/title>/, `<title>${titulo} · Jacarandá</title>`),
    ]),
  );
}

/** Lo que cambiaría: [{ ruta, antes, despues }] (con escribir: true, además lo guarda). */
export function versionar({ escribir = false } = {}) {
  const cambios = [];
  const nuevo = { ...modulos(), ...copias() };
  const contenido = (ruta) => nuevo[ruta] ?? readFileSync(ruta, "utf8");
  const paginas = new Set([...archivos(DOCS, (n) => n.endsWith(".html")), ...Object.keys(copias())]);
  for (const ruta of paginas) {
    nuevo[ruta] = contenido(ruta).replace(REF, (_, attr, barra, archivo) => `${attr}${barra}${archivo}?v=${huella(contenido(join(DOCS, archivo)))}"`);
  }
  for (const [ruta, despues] of Object.entries(nuevo)) {
    const antes = existsSync(ruta) ? readFileSync(ruta, "utf8") : "";
    if (antes === despues) continue;
    cambios.push({ ruta: relative(join(DOCS, ".."), ruta), antes, despues });
    if (escribir) {
      mkdirSync(dirname(ruta), { recursive: true });
      writeFileSync(ruta, despues);
    }
  }
  return cambios;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const revisar = process.argv.includes("--revisar");
  const cambios = versionar({ escribir: !revisar });
  for (const c of cambios) console.log(`${revisar ? "sin actualizar" : "actualizado"}: ${c.ruta}`);
  if (revisar && cambios.length) {
    console.error("Faltan las versiones nuevas: corré npm run versiones.");
    process.exit(1);
  }
}
