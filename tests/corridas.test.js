// Los eventos de la página de Estado (docs/js/corridas.js): que cada corrida diga cómo salió de verdad. GitHub da por
// buena cualquier búsqueda que no se haya caído, aunque un portal haya quedado por la mitad.
import test from "node:test";
import assert from "node:assert/strict";
import { cargar, plano } from "./cargar.mjs";

const esc = (s) => String(s ?? "").replace(/</g, "&lt;");
const S = { meta: { sources: { zonaprop: "Zonaprop", argenprop: "Argenprop", mercadolibre: "Mercado Libre" } } };
const E = cargar(
  ["TIPO", "RESULTADO", "EN_CURSO", "PIDIO", "FASE", "NO_ENTERO", "DE_GITHUB", "ms", "MINUTO", "DEL_DIA", "unirEventos", "incompletos", "resultadoDe", "conProblemas", "pasaFiltro", "duracion", "tiempos",
    "tardoHTML", "queHTML", "pasosHTML", "detalleHTML", "EVENTOS", "filaHTML", "tablaHTML", "portalesHTML", "nombreDelPortal", "novedadesHTML", "loQueTrajo", "BOTONES", "dibujito", "boton"],
  { S, esc, safeUrl: (u) => u, fmt: String, dec: (v) => String(v).replace(".", ","), whenText: (x) => `[${x}]`, listY: (l) => l.join(" y ") },
);

let id = 0;
const corrida = (flujo, inicio, fin, mas = {}) => ({
  id: ++id, flujo, estado: "completed", resultado: "success", evento: "workflow_dispatch", sola: false, creada: inicio, inicio, fin, url: "https://github.com/x", nombre: "Buscar novedades", ...mas,
});
const bien = { fase: "listo", mensaje: "Listo: 10 avisos" }, mal = { fase: "error", mensaje: "Mercado Libre dejó de contestar" };
const uno = (c, registro = [], otras = []) => E.unirEventos([c, ...otras], registro).find((e) => e.c?.id === c.id);
const como = (...a) => { const r = E.resultadoDe(uno(...a)); return [r.txt, r.cls, r.nota].filter(Boolean); };

test("una búsqueda dice lo que anotó la PC, no lo que dice GitHub", () => {
  const c = corrida("buscar.yml", "2026-12-23T17:47:52Z", "2026-12-23T18:43:36Z");
  const pc = (mas) => [{ corrida: String(c.id), tipo: "buscar", inicio: "2026-12-23T14:48:10-03:00", ...mas }];
  assert.deepEqual(como(c, pc({ resultado: "ok", portales: { zonaprop: bien } })), ["Terminó bien", "ok"]);
  assert.deepEqual(como(c, pc({ resultado: "parcial", portales: { zonaprop: bien, mercadolibre: mal } })), ["Quedó incompleta", "aviso", "Mercado Libre"]);
  assert.deepEqual(como(c, pc({ resultado: "parcial", portales: { argenprop: { fase: "incompleto" }, mercadolibre: mal } })), ["Quedó incompleta", "aviso", "Argenprop y Mercado Libre"]);
  assert.deepEqual(como(c, pc({ resultado: "detenida" })), ["Detenida", "gris"]);
  assert.deepEqual(como(c, pc({ resultado: "error", error: "KeyError" })), ["Falló", "mal", "KeyError"]);
  assert.deepEqual(como(c, pc({ resultado: "ok", sin_publicar: true })), ["No se pudo publicar", "mal"]);
  // sin nada de la PC no se da por buena
  assert.equal(como(c)[0], "Terminó");
  // y lo que GitHub sabe que falló, falló
  assert.deepEqual(como({ ...c, resultado: "failure" }, pc({ resultado: "error", error: "sin disco" })), ["Falló", "mal", "sin disco"]);
  assert.equal(como({ ...c, resultado: "timed_out" })[0], "Se pasó de tiempo");
  assert.deepEqual(como({ ...c, estado: "in_progress", resultado: null, fin: null }, pc({ resultado: null })), ["En curso", "curso"]);
  assert.equal(como({ ...c, estado: "queued", resultado: null, fin: null })[0], "Esperando a la PC");
});

test("las búsquedas de antes, sin número de corrida, se reconocen por la hora", () => {
  const vieja = corrida("buscar.yml", "2026-12-23T17:47:52Z", "2026-12-23T18:43:36Z"), otra = corrida("buscar.yml", "2026-12-23T18:59:02Z", "2026-12-23T19:11:44Z");
  const registro = [{ corrida: null, tipo: "buscar", inicio: "2026-12-23T14:48:17-03:00", resultado: "parcial" }];
  assert.equal(como(vieja, registro, [otra])[0], "Quedó incompleta");
  assert.equal(como(otra, registro, [vieja])[0], "Terminó");
  // una tarea de Zonaprop a la misma hora no se la queda
  assert.equal(uno(corrida("zonaprop.yml", "2026-12-23T17:48:00Z", "2026-12-23T18:00:00Z"), registro).pc, null);
});

test("el control automático dice qué pidió, aunque la PC todavía no lo haya publicado", () => {
  const c = corrida("programa.yml", "2026-12-24T00:56:12Z", "2026-12-24T00:56:38Z", { evento: "schedule", sola: true });
  const lee = corrida("zonaprop.yml", "2026-12-24T00:56:32Z", "2026-12-24T00:57:05Z", { sola: true });
  assert.deepEqual(como(c, [], [lee]), ["Pidió leer los favoritos", "ok"]);
  assert.deepEqual(como(c, [], [{ ...lee, flujo: "buscar.yml" }]), ["Pidió la búsqueda", "ok"]);
  assert.deepEqual(como(c, [], [{ ...lee, sola: false }]), ["No hacía falta", "gris"]); // la pidió una persona
  assert.deepEqual(como(c, [], [{ ...lee, creada: "2026-12-24T01:30:00Z" }]), ["No hacía falta", "gris"]); // más tarde
  assert.deepEqual(como(c, [{ corrida: c.id, tipo: "programa", inicio: c.inicio, resultado: "busqueda" }]), ["Pidió la búsqueda", "ok"]);
  assert.deepEqual(como({ ...c, resultado: "cancelled" }), ["Lo reemplazó otro", "gris"]);
  // si esperó horas a la PC, lo que se pidió mientras tanto no es suyo
  const largo = { ...c, inicio: "2026-12-23T07:22:31Z", fin: "2026-12-23T13:01:37Z" };
  assert.equal(como(largo, [], [{ ...lee, creada: "2026-12-23T09:00:00Z" }])[0], "No hacía falta");
  assert.equal(como(largo, [], [{ ...lee, flujo: "buscar.yml", creada: "2026-12-23T13:01:31Z" }])[0], "Pidió la búsqueda");
});

test("lo que esperó a que se prendiera la PC no cuenta como lo que tardó", () => {
  const c = corrida("zonaprop.yml", "2026-12-23T12:13:08Z", "2026-12-23T13:01:45Z");
  assert.deepEqual(plano(E.tiempos(uno(c))).tardo, undefined);
  assert.match(E.tardoHTML(uno(c)), /esperó a la PC 49 min/);
  const pc = [{ corrida: c.id, tipo: "zonaprop", inicio: "2026-12-23T10:01:20-03:00", resultado: "ok" }];
  assert.match(E.tardoHTML(uno(c, pc)), /^menos de 1 min <small>esperó a la PC 48 min/);
  const larga = corrida("buscar.yml", "2026-12-23T17:47:52Z", "2026-12-23T18:43:36Z");
  assert.equal(E.tardoHTML(uno(larga)), "56 min");
  assert.equal(E.tardoHTML(uno({ ...larga, estado: "queued", fin: null })), "—");
  assert.deepEqual([0.4, 1, 59.6, 60, 339].map(E.duracion), ["menos de 1 min", "1 min", "1 h", "1 h", "5 h 39 min"]);
});

test("en orden, con los cambios, y sin repetir ni perder ninguno", () => {
  const lista = ["2026-12-20T10:00:00Z", "2026-12-22T10:00:00Z", "2026-12-21T10:00:00Z"].map((t, i) => corrida(["buscar.yml", "programa.yml", "otro.yml"][i], t, t));
  const cambios = [{ sha: "a", tipo: "ajustes", fecha: "2026-12-21T12:00:00Z", texto: "Rango de precios" }, { sha: "b", tipo: "programa", fecha: "2026-12-01T12:00:00Z", texto: "Versión nueva" }];
  assert.deepEqual(plano(E.unirEventos(lista, [], cambios).map((e) => e.tipo)), ["programa", "cambio", "otro", "buscar", "cambio"]);
  // con corridas más viejas sin leer, los cambios de antes esperan
  assert.deepEqual(plano(E.unirEventos(lista, [], cambios, false).map((e) => e.tipo)), ["programa", "cambio", "otro", "buscar"]);
  assert.deepEqual(plano(E.unirEventos([], [], [])), []);
});

test("los filtros: por tipo, y los que tuvieron algún problema", () => {
  const c = corrida("buscar.yml", "2026-12-23T17:47:52Z", "2026-12-23T18:43:36Z"), pc = { corrida: c.id, tipo: "buscar", inicio: c.inicio, resultado: "ok" };
  assert.equal(E.pasaFiltro(uno(c, [pc]), "mal"), false);
  assert.equal(E.pasaFiltro(uno(c, [{ ...pc, avisos: ["10:00 no pude…"] }]), "mal"), true);
  assert.equal(E.pasaFiltro(uno(c, [{ ...pc, resultado: "parcial" }]), "mal"), true);
  assert.equal(E.pasaFiltro(uno({ ...c, resultado: "cancelled" }), "mal"), false);
  assert.deepEqual(["todo", "buscar", "zonaprop"].map((f) => E.pasaFiltro(uno(c), f)), [true, true, false]);
  assert.match(E.tablaHTML([], {}), /Todavía no hay ninguno/);
  assert.match(E.tablaHTML([uno(c)], { filtro: "zonaprop", mas: true }), /Ver más viejos/);
});

test("el detalle: cada portal, lo que salió mal, los pasos y quién lo pidió", () => {
  const c = corrida("buscar.yml", "2026-12-23T17:47:52Z", "2026-12-23T18:43:36Z", { nombre: "Bajar <todo>" });
  const pc = { corrida: c.id, tipo: "buscar", inicio: "2026-12-23T14:48:10-03:00", resultado: "parcial", nuevos: 25, bajas_precio: 1, portales: { zonaprop: bien, mercadolibre: mal }, avisos: ["16:10 <b>sigue frenando"], version: "909885d", pc: "LA-PC",
    publicado: [{ archivos: 268, mb: 45.3, segundos: 70, repetidos: 2, favoritos: false }, { archivos: 1, mb: 0, segundos: 4, repetidos: 0, favoritos: true }] };
  const pasos = [
    { nombre: "Set up job", estado: "completed", resultado: "success" }, { nombre: "Buscar", estado: "completed", resultado: "failure", inicio: "2026-12-23T18:00:00Z", fin: "2026-12-23T18:30:00Z" },
    { nombre: "Publicar", estado: "completed", resultado: "skipped" }, { nombre: "Diagnóstico", estado: "completed", resultado: "success", inicio: "2026-12-23T18:30:00Z", fin: "2026-12-23T18:30:04Z" },
  ];
  const html = E.detalleHTML(uno(c, [pc]), pasos);
  assert.match(html, /<li><b>Zonaprop:<\/b> 10 avisos<\/li><li class="no"><b>Mercado Libre:<\/b> No se pudo\. Mercado Libre dejó de contestar/);
  assert.match(html, /16:10 &lt;b>sigue frenando/); // (todo lo que viene de afuera, escapado)
  assert.match(html, /<li>Buscar: 30 min <span class="corrida mal">Falló acá<\/span><\/li><li>Diagnóstico: 4 s<\/li>/);
  assert.doesNotMatch(html, /Set up job|Publicar/);
  assert.match(html, /<li>268 archivos, 45,3 MB, en 70 s <span class="stale">\(hubo que repetir 2 pedidos\)<\/span><\/li><li>1 archivo, 0 MB, en 4 s<\/li>/);
  assert.match(html, /una persona, desde la página · En la PC: LA-PC · Versión del programa: 909885d/);
  assert.match(E.detalleHTML(uno({ ...c, nombre: "Búsqueda del día" }), []), /la página, al abrirla por primera vez en el día/);
  assert.match(E.detalleHTML(uno(c), null), /todavía no publicó.*Cargando|Cargando.*todavía no publicó/s);
  assert.match(E.detalleHTML(uno(c), "No se pudieron leer: 404"), /No se pudieron leer: 404/);
  assert.match(E.filaHTML(uno(c, [pc])), /Bajar &lt;todo> <small>25 nuevos, 1 bajó de precio<\/small>/);
  assert.match(E.queHTML({ tipo: "buscar", c, pc: { desde_cero: true, sumados: 32008 } }), /32008 departamentos/);
});

test("cómo viene cada portal: desde cuándo está incompleto", () => {
  const b = (fin, portales) => ({ tipo: "buscar", fin, portales });
  const html = E.portalesHTML([
    b("4", { zonaprop: bien, mercadolibre: mal }), { tipo: "programa", fin: "3" }, b("3", { zonaprop: mal, mercadolibre: { fase: "detenido" } }), b("2", { zonaprop: bien, mercadolibre: mal }), b("1", { zonaprop: bien, mercadolibre: bien }),
  ]);
  assert.match(html, /Zonaprop<\/dt><dd>Leído bien \[4\]/);
  assert.match(html, /Mercado Libre<\/dt><dd><span class="stale">Incompleto en las últimas 2 búsquedas\.<\/span> Mercado Libre dejó de contestar\. La última vez que se leyó bien fue \[1\]/);
  assert.doesNotMatch(html, /Argenprop/); // (no se busca ahí)
  assert.equal(E.portalesHTML([]), "");
  assert.match(E.portalesHTML([b("1", { zonaprop: mal })]), /Incompleto en la última búsqueda/);
});
