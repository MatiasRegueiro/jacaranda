// Arranque: entrar con usuario y contraseña y, recién entonces, abrir
// Jacarandá (app/ventanas.js espera a `Jacaranda.listo`).

import { mostrarAcceso, mostrarConfiguracion } from "./acceso.js?v=aa41391cd0";
import { usuariosDe } from "./cifrado.js?v=61645e67ed";
import { Cuenta } from "./cuenta.js?v=4592c822a5";
import { Datos } from "./datos.js?v=14a0e64a3d";
import { ErrorDeToken, GitHub } from "./github.js?v=e4e717abc0";
import { cerrarSesion, guardarSesion, leerAccesoPublicado, leerAviso, leerSesion } from "./sesion.js?v=eefdd1d82a";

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
  interfazLista().then((lista) => {
    if (!lista) return;
    document.getElementById("app").hidden = false;
    arrancar();
  });
}

// Los scripts de la interfaz (los comunes de index.html) ya corrieron y están todos. Si el navegador mezcló archivos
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

async function iniciar() {
  // No se deja usar dentro de otra página (así nadie la "disfraza").
  if (window.top !== window.self) {
    mostrarFalla("Jacarandá no se puede abrir dentro de otra página.");
    return;
  }
  let acceso;
  try {
    acceso = await leerAccesoPublicado();
  } catch (error) {
    mostrarFalla(`No se pudo abrir Jacarandá: ${error.message} Probá recargar la página.`);
    return;
  }
  if (!usuariosDe(acceso).length) {
    mostrarConfiguracion(entrar);
    return;
  }
  const sesion = await leerSesion();
  if (sesion) {
    // Si a la persona la borraron, se le cierra la sesión.
    if (usuariosDe(acceso).some((u) => u.clave === sesion.clave)) {
      entrar(sesion);
      return;
    }
    cerrarSesion("Tu usuario ya no está en Jacarandá.");
  }
  mostrarAcceso(acceso, entrar, leerAviso());
}

iniciar();
