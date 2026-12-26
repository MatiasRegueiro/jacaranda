// Pantallas para entrar y para la configuración inicial.

import {
  abrirAcceso,
  administrador,
  crearAcceso,
  esAdministrador,
  esCorta,
  nombreVisible,
  validarContrasenia,
  validarNombreUsuario,
  validarToken,
  validarVencimiento,
} from "./cifrado.js";
import { ErrorDeToken, GitHub, NoEncontrado, validarRepo } from "./github.js";
import { guardarPreferencia } from "./preferencias.js";
import { guardarAcceso } from "./sesion.js";
import { ErrorDeValidacion, claveDeArchivo, limpiar, sinTildes } from "./texto.js";

const USUARIO_GITHUB = /^[A-Za-z0-9](?:[A-Za-z0-9-]{0,38})$/;
const $ = (selector, raiz = document) => raiz.querySelector(selector);

function mostrarError(formulario, mensaje) {
  const caja = $(".puerta-error", formulario);
  caja.textContent = mensaje || "";
  caja.hidden = !mensaje;
}

function mostrarPantalla(formulario) {
  $("#puerta").hidden = false;
  for (const f of document.querySelectorAll("#puerta form")) f.hidden = f !== formulario;
}

function ocultarPuerta() {
  $("#puerta").hidden = true;
}

/** Datos de la sesión a partir de acceso.json y lo que devolvió abrirAcceso. */
function sesionDe(acceso, usuario, token) {
  return {
    nombre: usuario.nombre,
    clave: usuario.clave,
    perfil: usuario.perfil,
    token,
    repoDatos: validarRepo(acceso.repo_datos),
    repoSitio: validarRepo(acceso.repo_sitio),
    admin: esAdministrador(acceso, usuario.clave),
    adminNombre: nombreVisible(administrador(acceso)),
  };
}

/** Pantalla "Entrar". Llama a `alEntrar(sesion)` con usuario y contraseña correctos. */
export function mostrarAcceso(acceso, alEntrar, mensaje = "") {
  const formulario = $("#formAcceso");
  mostrarPantalla(formulario);
  mostrarError(formulario, mensaje);
  const nombre = $("#accesoUsuario");
  const contrasenia = $("#accesoClave");
  nombre.focus();
  formulario.addEventListener("submit", async (evento) => {
    evento.preventDefault();
    const boton = $('button[type="submit"]', formulario);
    boton.disabled = true;
    boton.textContent = "Entrando…";
    try {
      const { usuario, token } = await abrirAcceso(acceso, nombre.value, contrasenia.value);
      ocultarPuerta();
      guardarPreferencia("claveCorta", esCorta(contrasenia.value) || undefined); // (el buscador avisa que conviene cambiarla)
      alEntrar(sesionDe(acceso, usuario, token));
    } catch (error) {
      mostrarError(formulario, error.message);
      contrasenia.select();
    } finally {
      boton.disabled = false;
      boton.textContent = "Entrar";
    }
  });
}

/** Configuración inicial: comprueba el token, crea acceso.json y entra. */
export function mostrarConfiguracion(alEntrar) {
  const formulario = $("#formConfigurar");
  const progreso = $(".puerta-progreso", formulario);
  mostrarPantalla(formulario);
  $("#confGithub").focus();
  // Con el token bien escrito, se ofrecen los perfiles que ya existen.
  for (const id of ["#confGithub", "#confToken", "#confRepoDatos"]) {
    $(id).addEventListener("change", () => cargarPerfiles().catch(() => {}));
  }
  formulario.addEventListener("submit", async (evento) => {
    evento.preventDefault();
    const boton = $('button[type="submit"]', formulario);
    boton.disabled = true;
    mostrarError(formulario, "");
    try {
      const sesion = await configurar(leerConfiguracion(), (texto) => {
        progreso.textContent = texto;
      });
      ocultarPuerta();
      alEntrar(sesion);
    } catch (error) {
      mostrarError(formulario, error.message);
      formulario.scrollIntoView({ block: "start" });
    } finally {
      boton.disabled = false;
      progreso.textContent = "";
    }
  });
}

function repos() {
  const usuario = limpiar($("#confGithub").value);
  if (!USUARIO_GITHUB.test(usuario)) {
    throw new ErrorDeValidacion("Revisá tu usuario de GitHub (solo letras, números y guiones).");
  }
  const repoSitio = validarRepoEscrito(usuario, $("#confRepoSitio").value);
  const repoDatos = validarRepoEscrito(usuario, $("#confRepoDatos").value);
  if (repoSitio === repoDatos) {
    throw new ErrorDeValidacion("La página y los datos tienen que estar en repositorios distintos.");
  }
  return { repoSitio, repoDatos };
}

/** Llena las listas de perfiles con los que ya hay en el repositorio de datos. */
async function cargarPerfiles() {
  const { repoDatos } = repos();
  const github = new GitHub(validarToken($("#confToken").value));
  const archivos = await github.listar(repoDatos, "datos/perfiles");
  const perfiles = [];
  for (const { nombre } of archivos) {
    if (!nombre.endsWith(".json")) continue;
    const clave = nombre.slice(0, -5);
    try {
      const { contenido } = await github.leer(repoDatos, `datos/perfiles/${clave}.json`);
      perfiles.push({ clave, nombre: String(contenido?.nombre || clave), orden: Number(contenido?.orden) || 0 });
    } catch {
      // Un perfil dañado no se ofrece.
    }
  }
  perfiles.sort((a, b) => a.orden - b.orden);
  for (const n of [1, 2]) {
    const lista = $(`#confPerfil${n}`);
    const nombre = sinTildes($(`#confNombre${n}`).value);
    lista.replaceChildren(new Option("Uno nuevo, con su nombre", ""));
    for (const p of perfiles) lista.add(new Option(`${p.nombre} (ya existe)`, p.clave));
    const igual = perfiles.find((p) => sinTildes(p.nombre) === nombre);
    lista.value = (igual || perfiles[n - 1])?.clave ?? "";
  }
}

function leerConfiguracion() {
  const { repoSitio, repoDatos } = repos();
  const token = validarToken($("#confToken").value);
  const tokenVence = validarVencimiento($("#confTokenVence").value);
  const usuarios = [];
  for (const n of [1, 2]) {
    const nombre = $(`#confNombre${n}`).value;
    const clave = $(`#confClave${n}`).value;
    const repetida = $(`#confRepetir${n}`).value;
    if (n === 2 && !nombre.trim() && !clave && !repetida) continue;
    const limpio = validarNombreUsuario(nombre);
    usuarios.push({
      nombre: limpio,
      contrasenia: validarContrasenia(clave, repetida),
      perfil: $(`#confPerfil${n}`).value || claveDeArchivo(limpio),
    });
  }
  if (usuarios.length === 2 && usuarios[0].perfil === usuarios[1].perfil) {
    throw new ErrorDeValidacion("Cada persona tiene que tener su propio perfil.");
  }
  return { token, tokenVence, repoSitio, repoDatos, usuarios };
}

function validarRepoEscrito(usuario, nombre) {
  try {
    return validarRepo(`${usuario}/${limpiar(nombre)}`);
  } catch {
    throw new ErrorDeValidacion(`El nombre de repositorio «${limpiar(nombre)}» no es válido.`);
  }
}

async function configurar({ token, tokenVence, repoSitio, repoDatos, usuarios }, avisar) {
  const github = new GitHub(token);

  avisar("Probando el token…");
  let datos;
  try {
    datos = await github.comprobarRepo(repoDatos);
  } catch (error) {
    throw traducir(error, `No encontré el repositorio ${repoDatos}, o el token no tiene acceso a él.`);
  }
  if (!datos.privado) {
    throw new ErrorDeValidacion(`El repositorio ${repoDatos} tiene que ser privado: ahí están tus datos.`);
  }
  try {
    await github.comprobarRepo(repoSitio);
  } catch (error) {
    throw traducir(error, `No encontré el repositorio ${repoSitio}, o el token no tiene acceso a él.`);
  }
  let shaAcceso = null;
  try {
    shaAcceso = (await github.leer(repoSitio, "docs/acceso.json")).sha;
  } catch (error) {
    if (!(error instanceof NoEncontrado)) throw error; // Si no existe, se crea.
  }

  avisar("Preparando los perfiles…");
  const { Datos } = await import("./datos.js");
  const perfiles = new Datos({ github, repoDatos });
  for (const [i, u] of usuarios.entries()) {
    try {
      await perfiles.crearPerfil(u.nombre, i, u.perfil);
    } catch (error) {
      throw traducir(error, `El token no puede guardar en ${repoDatos}: necesita «Contents: Read and write».`);
    }
  }

  avisar("Cifrando el token con las contraseñas…");
  const acceso = await crearAcceso({ token, tokenVence, repoDatos, repoSitio, usuarios });

  avisar("Guardando…");
  try {
    await guardarAcceso(github, repoSitio, acceso, shaAcceso, "Configuración inicial de Jacarandá");
  } catch (error) {
    throw traducir(error, `El token no puede guardar en ${repoSitio}: necesita «Contents: Read and write» en los dos repositorios.`);
  }
  const [primera] = acceso.usuarios;
  return sesionDe(acceso, primera, token);
}

function traducir(error, mensaje) {
  return error instanceof NoEncontrado || error instanceof ErrorDeToken ? new ErrorDeValidacion(mensaje) : error;
}
