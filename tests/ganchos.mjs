// Para las pruebas: los módulos de la página se importan entre sí con su versión ("./github.js?v=…", ver
// herramientas/versiones.mjs). Sin esto, Node cargaría dos copias del mismo archivo (con y sin versión) y los errores
// de una no serían "instanceof" de la otra.
import { register } from "node:module";

register("./sin-version.mjs", import.meta.url);
