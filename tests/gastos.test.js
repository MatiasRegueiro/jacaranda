// Pruebas de los gastos de compra y de venta, y del crédito (docs/js/calculadoras.js y credito.js).
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { cargar } from "./cargar.mjs";

const NUM_AR = new Intl.NumberFormat("es-AR");
function calculadoras({ dolar = 1500, gastos = {}, venta = {} } = {}) {
  const guardado = { gastos: JSON.stringify(gastos), gastosVenta: JSON.stringify(venta) };
  return cargar(["GASTOS_DEF", "VENTA_DEF", "LUGAR", "isoDate", "todayISO", "leerValores", "gastosDefaults", "ownGastos", "gastosParams", "pctOf", "sellosTodo", "calcGastos",
    "ownVenta", "ventaParams", "calcVenta", "dec"], {
    DIA: { dolar: { venta: dolar } }, store: (k) => guardado[k] ?? null, fmt: (n) => NUM_AR.format(Math.round(n)),
  });
}
const redondo = (r) => Object.fromEntries(Object.entries(r).map(([k, v]) => [k, typeof v === "number" ? Math.round(v * 100) / 100 : v]));

test("gastos de compra en la Ciudad: vivienda única exenta hasta el tope, si no 2,7 % o 3,5 %", () => {
  const f = calculadoras();  // USD 100.000 a $ 1.500 = $ 150.000.000, debajo del tope ($ 226.100.000)
  let r = redondo(f.calcGastos(100000, f.gastosParams(), "caba"));
  assert.deepEqual([r.esc, r.ivaEsc, r.gastos, r.sellos, r.com, r.ivaCom, r.total], [2000, 420, 1000, 0, 4000, 840, 8260]);
  assert.match(r.sellosNota, /Exento/);
  // USD 200.000 = $ 300.000.000: 3,5 % sobre lo que pasa el tope, la mitad cada uno
  r = f.calcGastos(200000, f.gastosParams(), "caba");
  assert.equal(Math.round(r.sellos), Math.round(((300000000 - 226100000) * 0.035) / 1500 / 2));
  // si no es vivienda única: 2,7 % de todo hasta el tope y 3,5 % por encima
  const otra = { ...f.gastosParams(), unica: false };
  assert.equal(f.calcGastos(100000, otra, "caba").sellos, (100000 * 0.027) / 2);
  assert.equal(Math.round(f.calcGastos(200000, otra, "caba").sellos), 3500);
  // sin inmobiliaria, sin comisión
  assert.equal(f.calcGastos(100000, { ...f.gastosParams(), inmo: false }, "caba").com, 0);
});

test("gastos de compra: el mínimo del escribano y el dólar que se probó otro día", () => {
  const f = calculadoras(), P = f.gastosParams();
  // USD 60.000 a $ 1.500: el 2 % son $ 1.800.000, menos que el mínimo ($ 1.980.000 = USD 1.320)
  const r = f.calcGastos(60000, P, "caba");
  assert.deepEqual([r.esc, r.escNota], [1320, "Es el mínimo del arancel: $ 1.980.000"]);
  assert.equal(f.calcGastos(100000, P, "caba").escNota, "");
  assert.equal(f.calcGastos(60000, P, "pba").esc, 1200);  // el arancel es de la Ciudad
  assert.equal(f.calcGastos(60000, { ...P, escribano: 1.5 }, "caba").esc, 900);  // lo que pasó el escribano
  assert.equal(f.calcGastos(0, P, "caba").total, 0);
  // el dólar cambiado a mano vale por el día; lo demás queda
  const dolar = (gastos) => { const p = calculadoras({ gastos }).gastosParams(); return [p.dolar, p.comision]; };
  assert.deepEqual(dolar({ dolar: 1300, comision: 3, dia: "2020-01-01" }), [1500, 3]);
  assert.deepEqual(dolar({ dolar: 1300, comision: 3, dia: f.todayISO() }), [1300, 3]);
  assert.deepEqual(dolar({ dolar: 0, dia: f.todayISO() }), [1500, 4]);
});

test("el crédito: la cuota, lo que se debe y con qué ingresos entra", () => {
  const f = cargar(["cuotaFrances", "montoPara", "saldo", "crBankKey", "cftNominal", "crMotivos", "crBank", "pesos", "fmt", "NUM", "dec", "listY", "conMayuscula", "dmy"], { Intl, todayISO: () => "2026-12-30" });
  // mes a mes, como lo calcula el banco: interés sobre lo que se debe y el resto baja la deuda
  const cuota = f.cuotaFrances(50000, 7.5, 240);
  let debe = 50000;
  for (let m = 1; m <= 240; m++) {
    debe = debe * (1 + 0.075 / 12) - cuota;
    if (m === 60) assert.ok(Math.abs(debe - f.saldo(50000, cuota, 7.5, 60)) < 0.01);
  }
  assert.ok(Math.abs(debe) < 0.01);  // con la última cuota no se debe nada
  assert.equal(Math.round(f.montoPara(cuota, 7.5, 240)), 50000);
  assert.equal(f.cuotaFrances(1200, 0, 12), 100);
  const banco = { id: "x", banco: "X", plazo: 20, ratio: 25, casos: [{ tna: 7.5, financia: 70 }] };
  const P = { precio: 100000, dolar: 1500, uva: 2000, pct: 70, plazo: 20, ingreso: 0, sueldo: "", unica: true };
  const r = f.crBank(banco, P);
  assert.deepEqual([r.usd, r.monto, r.status], [70000, 52500, "falta"]);
  assert.equal(Math.round(r.ingresoNec), Math.round(r.cuotaArs * 4));
  assert.equal(f.crBank(banco, { ...P, ingreso: r.ingresoNec + 10 }).status, "ok");
  assert.equal(f.crBank(banco, { ...P, ingreso: r.ingresoNec * 0.5 }).status, "no");
  assert.match(f.crBank(banco, { ...P, ingreso: r.ingresoNec * 0.5 }).blocks[0], /hasta USD 35\.00[01]/);
  assert.equal(f.crBank({ ...banco, tope: 75000000 }, P).usd, 50000);  // el tope en pesos
  // qué tasa le toca: con el sueldo en el banco, para vivienda única y hasta qué valor
  const varias = { ...banco, minimo: 15000000, casos: [
    { unica: true, sueldo: true, max_valor_uva: 90000, tope_uva: 60000, tna: 6, financia: 75 },
    { unica: true, tna: 9, cft: 10, financia: 70, pide: "Hay que ser cliente" }, { sueldo: true, tna: 12, financia: 50, plazo: 10 }] };
  const da = (x) => { const y = f.crBank(varias, { ...P, ingreso: 1e9, ...x }); return [y.tna, y.usd, y.plazo, y.status]; };
  assert.deepEqual(da({ sueldo: "x" }), [6, 70000, 20, "ok"]);
  assert.deepEqual(da({ sueldo: "x", pct: 90, precio: 110000 }), [6, 80000, 20, "ok"]);  // 60.000 UVA
  assert.deepEqual(da({ sueldo: "x", precio: 200000 }), [9, 140000, 20, "ok"]);  // vale más de 90.000 UVA
  assert.deepEqual(da({}), [9, 70000, 20, "cond"]);
  assert.deepEqual(da({ unica: false }), [12, 50000, 10, "cond"]);
  assert.deepEqual(da({ unica: false, sueldo: "x" }), [12, 50000, 10, "ok"]);
  assert.deepEqual(da({ precio: 10000 }), [9, 7000, 20, "no"]);  // presta desde USD 10.000
  assert.match(f.crBank(varias, P).notes[0], /9 % porque no cobrás el sueldo en el X; si no, sería 6 %/);
  assert.match(f.crBank({ ...varias, casos: [varias.casos[0]] }, { ...P, unica: false }).blocks[0], /Solo para vivienda única/);
  assert.match(f.crBank({ ...varias, donde: "pba" }, { ...P, where: "caba" }).blocks[0], /en la Provincia/);
  assert.match(f.crBank({ ...varias, hasta: "2026-12-23" }, P).notes.at(-1), /regían hasta el 23\/12\/2026/);
  // el CFT, efectivo anual: 7,76 % es la tasa nominal de 7,5 % sin ningún cargo
  assert.equal(f.cftNominal(7.7633).toFixed(2), "7.50");
  assert.ok(f.crBank(varias, P).cuotaCargos > f.crBank(varias, P).cuotaArs);
});

test("los datos de los bancos: completos y con cada tasa en su lugar", () => {
  const { bancos, fuentes } = JSON.parse(readFileSync(new URL("../docs/datos/creditos-uva.json", import.meta.url)));
  assert.ok(bancos.length > 12 && fuentes.every(([que, quien, url]) => que && quien && url.startsWith("https://")));
  for (const b of bancos) {
    assert.ok(b.plazo && b.ratio && b.casos.length && b.url.startsWith("https://"), b.id);
    for (const [i, c] of b.casos.entries()) {
      assert.ok(c.tna > 0 && c.financia > 0 && c.financia <= 100, b.id);
      // el CFT nunca es menor que la tasa sola
      if (c.cft) assert.ok(c.cft >= ((1 + c.tna / 1200) ** 12 - 1) * 100 - 0.02, `${b.id}: ${c.tna}`);
      // se elige la primera que cumple: las que piden más van antes que las que piden menos, y tienen la mejor tasa
      for (const d of b.casos.slice(i + 1)) if ((!d.unica || c.unica) && (!d.sueldo || c.sueldo)) assert.ok(c.tna <= d.tna, `${b.id}: ${c.tna} y ${d.tna}`);
    }
  }
});

test("gastos de compra en la Provincia: 2 %, salvo vivienda única con valuación fiscal baja", () => {
  const f = calculadoras();
  assert.equal(f.calcGastos(100000, f.gastosParams(), "pba").sellos, 1000);
  assert.equal(f.calcGastos(100000, { ...f.gastosParams(), pbaExenta: true }, "pba").sellos, 0);
  assert.equal(f.calcGastos(100000, { ...f.gastosParams(), pbaExenta: true, unica: false }, "pba").sellos, 1000);
});

test("gastos de venta: comisión, mitad de sellos, certificados y la hipoteca (con sus topes)", () => {
  const f = calculadoras();
  let r = redondo(f.calcVenta(100000, f.ventaParams(), f.gastosParams(), "caba"));
  // certificados: $ 275.000 (USD 183,33) más 0,2 % (USD 200), más IVA
  assert.deepEqual([r.com, r.ivaCom, r.sellos, r.cert, r.canc], [3000, 630, 0, 383.33, 0]);
  assert.equal(r.ivaEsc, Math.round(383.333 * 0.21 * 100) / 100);
  assert.equal(Math.round(r.neto + r.total), 100000);
  // con hipoteca, quien compra no la usa como vivienda única y un precio alto: el tope de los honorarios
  const V = { ...f.ventaParams(), hipoteca: true, unica: false };
  r = f.calcVenta(2000000, V, f.gastosParams(), "caba");
  assert.equal(r.cert, 4125000 / 1500);  // tope de los certificados
  assert.equal(r.canc, 6875000 / 1500);  // tope de la cancelación
  assert.equal(Math.round(r.sellos), 35000);
  // lo que la persona cambió queda (y lo que no, sigue con los valores por defecto)
  const g = calculadoras({ venta: { comision: 4, inmo: true } });
  assert.deepEqual({ ...g.ownVenta() }, { comision: 4 });
  assert.equal(g.calcVenta(100000, g.ventaParams(), g.gastosParams(), "caba").com, 4000);
});
