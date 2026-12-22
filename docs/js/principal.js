// La sesión de cada página, según su data-sesion (herramientas/paginas.mjs):
// - "portada" (/): entrar con usuario y contraseña (o la configuración inicial) y pasar al buscador; si ya entraste en
//   esta compu, va directo.
// - "pedida" (el buscador, Ajustes y Estado): sin sesión, vuelve a la portada; con sesión, arranca la página.
// - "opcional" (páginas abiertas que suman tus datos): con o sin sesión, arranca.
// Cada página espera a `Jacaranda.listo`, que da la sesión (o null).

import { mostrarAcceso, mostrarConfiguracion } from "./acceso.js?v=e468a13c63";
import { usuariosDe } from "./cifrado.js?v=e2a5310c55";
import { Cuenta } from "./cuenta.js?v=8aa869b0a0";
import { Datos } from "./datos.js?v=b44d7884ac";
import { ErrorDeToken, GitHub } from "./github.js?v=b7950d81bb";
import { cerrarSesion, guardarSesion, leerAccesoPublicado, leerAviso, leerSesion } from "./sesion.js?v=7a8ccdb327";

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
  guardarSesion(sesion).catch(() => {}); // (si no se puede guardar, se vuelve a entrar la próxima vez)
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
  const urls = [...document.querySelectorAll("script[src], link[rel=stylesheet], link[rel=modulepreload]")].map((e) => e.src || e.href);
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

async function iniciar() {
  // No se deja usar dentro de otra página (así nadie la "disfraza").
  if (window.top !== window.self) {
    if (MODO === "opcional") arrancar(null);
    else mostrarFalla("Jacarandá no se puede abrir dentro de otra página.");
    return;
  }
  let sesion = await leerSesion();
  if (!sesion && MODO !== "portada") {
    if (MODO === "opcional") arrancar(null);
    else aLaPortada();
    return;
  }
  let acceso;
  try {
    acceso = await leerAccesoPublicado();
  } catch (error) {
    if (MODO === "opcional") arrancar(null);
    else mostrarFalla(`No se pudo abrir Jacarandá: ${error.message} Probá recargar la página.`);
    return;
  }
  const usuarios = usuariosDe(acceso);
  // A quien borraron de Jacarandá se le cierra la sesión.
  if (sesion && !usuarios.some((u) => u.clave === sesion.clave)) {
    await SCRIPTS_LISTOS; // (usa encabezado.js)
    cerrarSesion("Tu usuario ya no está en Jacarandá.");
    sesion = null;
  }
  if (MODO !== "portada") {
    if (sesion) entrar({ ...sesion, tokenVence: typeof acceso.token_vence === "string" ? acceso.token_vence : "" });
    else if (MODO === "opcional") arrancar(null);
    else aLaPortada();
  } else if (!usuarios.length) {
    mostrarConfiguracion(entrarDesdeLaPortada);
  } else if (sesion && !new URLSearchParams(location.search).has("inicio")) {
    location.replace(destino()); // ya entraste: directo al buscador
  } else if (sesion) {
    document.getElementById("portadaNombre").textContent = sesion.nombre;
    document.getElementById("puerta").hidden = false;
    document.getElementById("portadaSesion").hidden = false;
  } else {
    mostrarAcceso(acceso, entrarDesdeLaPortada, leerAviso());
  }
}

iniciar();
