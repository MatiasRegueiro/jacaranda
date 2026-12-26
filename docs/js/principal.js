// La sesión de cada página, según su data-sesion (herramientas/paginas.mjs):
// - "portada" (/): entrar con usuario y contraseña (o la configuración inicial) y pasar al buscador; si ya entraste en
//   esta compu, va directo.
// - "pedida" (el buscador, Ajustes y Estado): sin sesión, vuelve a la portada; con sesión, arranca la página.
// - "opcional" (páginas abiertas que suman tus datos): con o sin sesión, arranca.
// Cada página espera a `Jacaranda.listo`, que da la sesión (o null).

import { mostrarAcceso, mostrarConfiguracion } from "./acceso.js";
import { usuariosDe } from "./cifrado.js";
import { Cuenta } from "./cuenta.js";
import { Datos } from "./datos.js";
import { ErrorDeToken, GitHub } from "./github.js";
import { cerrarSesion, guardarSesion, leerAccesoPublicado, leerAviso, leerSesion } from "./sesion.js";

const MODO = document.documentElement.dataset.sesion;
const RAIZ = new URL("../", import.meta.url);

// Adónde ir después de entrar: la dirección que se pidió antes (?volver=, solo de este sitio) o el buscador
function destino(url = location.href) {
  const volver = new URL(url).searchParams.get("volver");
  if (volver) {
    const u = new URL(volver, RAIZ);
    if (u.origin === RAIZ.origin && !u.pathname.startsWith("//")) return u.pathname + u.search + u.hash;
  }
  return new URL("buscar/", RAIZ).pathname;
}

let arrancar;
const Jacaranda = {
  listo: new Promise((resolver) => {
    arrancar = resolver;
  }),
};
window.Jacaranda = Jacaranda;

function entrar(sesion) {
  const github = new GitHub(sesion.token);
  const datos = new Datos({ github, repoDatos: sesion.repoDatos });
  Object.assign(Jacaranda, {
    sesion,
    datos,
    cuenta: new Cuenta({ sesion, github, datos }),
  });
  // Si quien administra cambia el token, se sigue con el nuevo sin volver a entrar.
  addEventListener("jacaranda:token", async (e) => {
    sesion.token = e.detail;
    await guardarSesion(sesion).catch(() => {});
    location.reload();
  });
  // Un error al guardar (por ejemplo, el token venció) se avisa una vez.
  addEventListener("jacaranda:error-guardado", (e) => {
    const error = e.detail;
    const texto =
      error instanceof ErrorDeToken
        ? "No se pudieron guardar los cambios: GitHub rechazó el token. Quien administra tiene que cargar uno nuevo."
        : `No se pudieron guardar los cambios: ${error?.message || "sin conexión"}. Se reintenta con el próximo cambio.`;
    globalThis.toast?.(texto, 8000);
  });
  if (MODO === "opcional") {
    arrancar(sesion);
    return;
  }
  if (document.documentElement.dataset.pagina === "buscador") {
    // lo que el buscador pide primero, sin esperar a que llegue el resto de su código (boot, en app/inicio.js)
    Jacaranda.adelantado = { lista: datos.lista(), perfil: datos.cargarPerfil(sesion.perfil, sesion.nombre), meta: datos.meta() };
    for (const pedido of Object.values(Jacaranda.adelantado)) pedido.catch(() => {}); // (si algo falla, lo dice quien lo usa)
  }
  interfazLista().then((lista) => {
    if (!lista) return;
    document.getElementById("app").hidden = false;
    arrancar(sesion);
  });
}

// Los scripts comunes de la página ya corrieron y están todos. Si el navegador mezcló archivos
// de dos versiones de la página (los guarda un rato), alguno no arranca: se vuelven a pedir todos, una sola vez.
// (los scripts comunes terminan de correr justo antes de DOMContentLoaded; "interactive" llega antes que eso)
const SCRIPTS_LISTOS = new Promise((r) => {
  if (document.readyState === "complete") return r();
  document.addEventListener("DOMContentLoaded", r, { once: true });
  addEventListener("load", r, { once: true });
});

async function interfazLista() {
  await SCRIPTS_LISTOS;
  const MARCA = "jacaranda-recarga-total";
  const recargada = (() => {
    try {
      return sessionStorage.getItem(MARCA);
    } catch {
      return "1"; // sin sessionStorage no se puede saber si ya se intentó: no se recarga sola
    }
  })();
  if (typeof window.boot === "function") {
    try {
      sessionStorage.removeItem(MARCA);
    } catch {
      // nada
    }
    return true;
  }
  if (recargada) {
    mostrarFalla("La página no terminó de cargar. Recargala con Ctrl+Shift+R (en el celular, cerrala y volvé a abrirla).");
    return false;
  }
  try {
    sessionStorage.setItem(MARCA, "1");
  } catch {
    // nada
  }
  await globalThis.caches?.delete("jacaranda-pagina-1").catch(() => {}); // (lo que guardó sw.js)
  const urls = [...document.querySelectorAll("script[src], link[rel=stylesheet]")].map((e) => e.src || e.href);
  await Promise.all(urls.map((u) => fetch(u, { cache: "reload" }).catch(() => {})));
  location.reload();
  return false;
}

function mostrarFalla(texto) {
  const puerta = document.getElementById("puerta");
  puerta.hidden = false;
  puerta.replaceChildren();
  const p = document.createElement("p");
  p.className = "puerta-panel puerta-error";
  p.textContent = texto;
  puerta.append(p);
}

// A la portada para entrar, y después de vuelta acá
function aLaPortada() {
  const portada = new URL(RAIZ);
  portada.searchParams.set("volver", location.pathname + location.search + location.hash);
  location.replace(portada.href);
}

// Desde la portada: se guarda la sesión y se pasa al buscador
async function entrarDesdeLaPortada(sesion) {
  await guardarSesion(sesion).catch(() => {});
  location.assign(destino());
}

// Con la sesión guardada, la página arranca sin esperar a acceso.json. Mientras, se revisa si la persona sigue en
// Jacarandá (a quien borraron se le cierra la sesión) y cuándo vence el token.
async function revisarAcceso(sesion) {
  let acceso;
  try {
    acceso = await leerAccesoPublicado();
  } catch {
    return; // sin conexión: lo avisa lo que la página no pueda leer
  }
  if (usuariosDe(acceso).some((u) => u.clave === sesion.clave)) {
    const vence = typeof acceso.token_vence === "string" ? acceso.token_vence : "";
    if (vence === sesion.tokenVence) return;
    sesion.tokenVence = vence;
    await guardarSesion(sesion).catch(() => {});
    return;
  }
  await SCRIPTS_LISTOS; // (usa encabezado.js)
  cerrarSesion("Tu usuario ya no está en Jacarandá.");
  if (MODO === "pedida") aLaPortada();
  else location.reload();
}

async function iniciar() {
  // No se deja usar dentro de otra página (así nadie la "disfraza").
  if (window.top !== window.self) {
    if (MODO === "opcional") arrancar(null);
    else mostrarFalla("Jacarandá no se puede abrir dentro de otra página.");
    return;
  }
  const sesion = await leerSesion();
  if (sesion && MODO === "portada" && !new URLSearchParams(location.search).has("inicio")) {
    location.replace(destino()); // ya entraste: directo al buscador
    return;
  }
  if (sesion) {
    revisarAcceso(sesion);
    if (MODO !== "portada") {
      entrar(sesion);
      return;
    }
    document.getElementById("portadaNombre").textContent = sesion.nombre;
    document.getElementById("puerta").hidden = false;
    document.getElementById("portadaSesion").hidden = false;
    return;
  }
  if (MODO === "opcional") {
    arrancar(null);
    return;
  }
  if (MODO === "pedida") {
    aLaPortada();
    return;
  }
  globalThis.caches?.delete("jacaranda-datos").catch(() => {}); // (sin sesión, no queda nada de lo que se bajó con ella)
  try {
    const acceso = await leerAccesoPublicado();
    if (usuariosDe(acceso).length) mostrarAcceso(acceso, entrarDesdeLaPortada, leerAviso());
    else mostrarConfiguracion(entrarDesdeLaPortada);
  } catch (error) {
    mostrarFalla(`No se pudo abrir Jacarandá: ${error.message} Probá recargar la página.`);
  }
}

iniciar();
