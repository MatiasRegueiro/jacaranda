"""Una búsqueda entera, de punta a punta, con portales de mentira.

Corre lo mismo que la PC (jacaranda/scrape.py, amain) con una base nueva
y, en lugar de Chrome, pestañas que contestan como los portales: así se
prueba lo que pasa entre una búsqueda y la siguiente (qué es nuevo, qué
bajó de precio, qué se dio de baja, cuándo se frena).
"""

import argparse
import asyncio
import contextlib
import io
import json
import tempfile
import unittest
from datetime import datetime, timedelta
from pathlib import Path
from unittest import mock

from jacaranda import __main__ as comandos
from jacaranda import candado, common, geo, historia, scrape
from jacaranda import db as dbm

BARRIOS = [
    {"nombre": "Palermo", "zonaprop": "1", "cabaprop": [47]},
    {"nombre": "Balvanera", "zonaprop": "2", "cabaprop": [6]},
]
CFG = {
    "precio_max_usd": 115000,
    "precio_min_usd": 0,
    "portales": {"argenprop": False, "mercadolibre": False},
    "barrios": BARRIOS,
}


def aviso(i, precio=90000, **mas):
    """Un aviso de un listado (cada uno en su cuadra)."""
    return {
        "id": str(i),
        "url": f"https://portal.test/{i}",
        "kind": "PROPERTY",
        "title": f"Departamento 2 ambientes n.º {i}",
        "price": precio,
        "currency": "USD",
        "address": f"Calle Inventada {100 * i + 50}",
        "ambientes": 2,
        "sup_total": 40 + i % 20,
        "photos": [],
        **mas,
    }


class Portales:
    """Lo que publica cada portal: {(portal, barrio): [avisos]}."""

    def __init__(self):
        """Sin avisos."""
        self.avisos = {}
        self.terminados = set()  # sus fichas dicen que se finalizaron
        self.errores = []  # lo que contestan los próximos listados
        self.pedidos = []  # (portal, qué, cuántos)

    def listado(self, src, barrio, o, pagina):
        """Una página de un listado, ordenado por más nuevos."""
        self.pedidos.append((src, "listado", pagina))
        if self.errores:
            return {"error": self.errores.pop(0)}
        lo, hi = o.get("priceMin") or 0, o["priceMax"]
        hay = [a for a in self.avisos.get((src, barrio), []) if lo <= a["price"] <= hi]
        n = scrape.PAGE_SIZE[src]
        items = [{"source": src, **a} for a in hay[(pagina - 1) * n : pagina * n]]
        return {"total": len(hay), "page": pagina, "items": items}

    def ficha(self, url):
        """La ficha de un aviso."""
        if url.rsplit("/", 1)[1] in self.terminados:
            return {"error": "gone", "gone": True}
        return {"ok": True, "description": "Luminoso, con balcón.", "features": []}

    def contestar(self, expr, arg):
        """Lo que contesta la pestaña a cada código de extractors.js."""
        if arg is None:
            return True  # (READY_JS: la página abrió)
        accion = expr.rsplit("window.__BD.", 1)[1]
        codigos = {v: k for k, v in scrape.CODES.items()}
        if accion.startswith("details("):
            src = codigos[arg["s"]]
            self.pedidos.append((src, "fichas", len(arg["u"])))
            return [self.ficha(u) for u in arg["u"]]
        src = codigos[arg["s"] if accion.startswith("lists(") else accion[:2]]
        o, paginas = arg["o"], arg["p"] if isinstance(arg["p"], list) else [arg["p"]]
        de = {"1": "Palermo", "2": "Balvanera", "47": "Palermo", "6": "Balvanera"}
        barrio = de[str(o.get("cityIds") or o["barrioIds"][0])]
        out = [{"page": p, **self.listado(src, barrio, o, p)} for p in paginas]
        return out if accion.startswith("lists(") else out[0]


class Pestana:
    """Una pestaña del navegador."""

    def __init__(self, portales):
        """portales: quién contesta."""
        self.portales = portales

    def is_closed(self):
        """Siempre abierta."""
        return False

    async def goto(self, *_a, **_k):
        """Abre una página."""

    async def evaluate(self, expr, arg=None):
        """Corre código en la página."""
        return self.portales.contestar(expr, arg)


class NavegadorFalso:
    """En lugar de scrape.Browser."""

    hider = None

    def __init__(self, portales):
        """Un Chrome que abre pestañas falsas."""
        self.ctx = mock.Mock()
        self.ctx.new_page = mock.AsyncMock(side_effect=lambda: Pestana(portales))

    def __call__(self, *_a, **_k):
        """Como Browser(cfg, log)."""
        return self

    async def __aenter__(self):
        """Abre el navegador."""
        return self

    async def __aexit__(self, *_):
        """Lo cierra."""


class CorridaTest(unittest.TestCase):
    """Varias búsquedas seguidas, como en la PC."""

    def setUp(self):
        """Una base nueva y sin esperas ni internet."""
        tmp = self.enterContext(tempfile.TemporaryDirectory())
        carpeta = Path(tmp)
        (carpeta / "geo").mkdir()
        self.portales = Portales()
        self.hora = datetime(2026, 12, 9, 9)  # (sin zona, como common.now)
        patches = [
            mock.patch.object(dbm, "DB_PATH", carpeta / "buscador.db"),
            mock.patch.object(dbm, "_schema_ok", False),
            mock.patch.object(common, "now", side_effect=lambda: self.hora),
            mock.patch.object(dbm, "now", side_effect=lambda: self.hora),
            mock.patch.object(common, "LOGS", carpeta),
            mock.patch.object(common, "PROGRESS", carpeta / "progreso.json"),
            mock.patch.object(geo, "GEO_DIR", carpeta / "geo"),
            mock.patch.object(geo, "ensure", return_value=True),
            mock.patch.object(geo, "fill_geocache", return_value=0),
            mock.patch.object(historia, "FILE", carpeta / "geo" / "m2.json"),
            mock.patch.object(common, "load_config", side_effect=lambda: CFG),
            mock.patch.object(scrape, "load_config", side_effect=lambda: CFG),
            mock.patch.object(common, "DATA", carpeta),
            mock.patch.object(common, "BROWSER_PROFILE", carpeta / "chrome"),
            mock.patch.object(candado, "LOCKS", carpeta / "candados"),
            mock.patch.object(scrape, "Browser", NavegadorFalso(self.portales)),
            mock.patch.object(scrape, "dolar_due", return_value=False),
            mock.patch.object(scrape.cuenta, "sync", mock.AsyncMock()),
            mock.patch.object(scrape, "sleep_stoppable", mock.AsyncMock()),
            mock.patch.object(scrape.asyncio, "sleep", mock.AsyncMock()),
        ]
        for p in patches:
            self.enterContext(p)
        self.progreso = carpeta / "progreso.json"
        self.addCleanup(scrape.STOP.clear)

    def buscar(self, horas=1, completa=False):
        """Una corrida, tantas horas después de la anterior.

        Devuelve cómo terminó y lo que se registró.
        """
        self.hora += timedelta(hours=horas)
        args = argparse.Namespace(
            portal=None, solo_listados=False, max_fichas=0, completa=completa
        )
        salida = io.StringIO()
        with contextlib.redirect_stdout(salida):
            fin = asyncio.run(scrape.amain(args))
        return fin, salida.getvalue()

    def consulta(self, sql, *datos):
        """Una consulta a la base."""
        con = dbm.connect()
        try:
            return [tuple(r) for r in con.execute(sql, datos)]
        finally:
            con.close()

    def activos(self):
        """Los avisos publicados."""
        return sorted(r[0] for r in self.consulta("SELECT uid FROM listings WHERE active=1"))

    def test_de_un_dia_para_el_otro(self):
        """La primera, la completa del día siguiente y una rápida."""
        av = self.portales.avisos
        av["zonaprop", "Palermo"] = [aviso(i) for i in range(1, 501)]  # 17 páginas
        av["zonaprop", "Balvanera"] = [aviso(i) for i in range(601, 611)]
        av["cabaprop", "Palermo"] = [aviso(i) for i in range(701, 706)]
        # la primera: se baja todo y nada se marca como nuevo
        fin, registro = self.buscar()
        self.assertEqual(fin, "ok", registro)
        self.assertEqual(len(self.activos()), 515)
        self.assertIn("Se bajó todo de nuevo: 515 departamentos", registro)
        fichas = "SELECT COUNT(detail_at), SUM(first_run>0) FROM listings"
        self.assertEqual(self.consulta(fichas), [(515, 0)])
        corridas = "SELECT source, complete, seen, total FROM source_runs ORDER BY source"
        self.assertEqual(
            self.consulta(corridas), [("cabaprop", 1, 5, 5), ("zonaprop", 1, 510, 510)]
        )
        # al otro día, completa: dos dejaron de aparecer
        del av["zonaprop", "Balvanera"][0:2]
        fin, registro = self.buscar(horas=24)
        self.assertEqual(fin, "ok", registro)
        self.assertNotIn("rápida", registro)
        self.assertIn("2 dados de baja", registro)
        self.assertEqual(len(self.activos()), 513)
        self.assertNotIn("zo:601", self.activos())
        # más tarde, rápida: dos nuevos y uno que bajó de precio, sin
        # leer el listado entero ni bajar de nuevo las fichas
        av["zonaprop", "Palermo"][:0] = [aviso(801), aviso(802)]
        av["zonaprop", "Palermo"][2] = aviso(1, 80000)
        self.portales.pedidos.clear()
        fin, registro = self.buscar()
        self.assertEqual(fin, "ok", registro)
        self.assertIn("Búsqueda rápida en Zonaprop", registro)
        self.assertIn("Departamentos: 2 nuevos, 1 bajó de precio", registro)
        zp = [(que, n) for src, que, n in self.portales.pedidos if src == "zonaprop"]
        self.assertEqual([n for que, n in zp if que == "fichas"], [2])
        self.assertLess(max(n for que, n in zp if que == "listado"), 17)
        datos = json.loads(self.progreso.read_text(encoding="utf-8"))
        resumen = [datos[k] for k in ("state", "status", "nuevos", "bajas_precio")]
        self.assertEqual(resumen, ["terminado", "ok", 2, 1])

    def test_un_portal_frena(self):
        """Baja el ritmo y lo recuerda; si sigue, queda para después."""
        av = self.portales.avisos
        av["cabaprop", "Palermo"] = [aviso(i) for i in range(1, 6)]
        self.portales.errores = ["challenge"]
        fin, registro = self.buscar()
        self.assertEqual(fin, "ok", registro)
        self.assertIn("frenó las consultas", registro)
        techos = self.consulta("SELECT substr(k, 7), v FROM meta WHERE k LIKE 'techo_%'")
        maximos = {src: scrape.DEFAULTS[src]["ritmo_max"] for src, _ in techos}
        self.assertTrue(any(float(v) < maximos[src] for src, v in techos), techos)
        # siempre frenado: se corta y no se da de baja nada
        self.portales.errores = ["challenge"] * 100
        fin, registro = self.buscar(completa=True)
        self.assertEqual(fin, "parcial", registro)
        self.assertIn("sigue frenando las consultas", registro)
        self.assertEqual(len(self.activos()), 5)

    def test_errores_y_codigos_que_no_van(self):
        """Un listado que no se puede leer no da de baja sus avisos."""
        av = self.portales.avisos
        av["cabaprop", "Palermo"] = [aviso(i) for i in range(1, 6)]
        av["cabaprop", "Balvanera"] = [aviso(i) for i in range(11, 14)]
        self.assertEqual(self.buscar()[0], "ok")
        del av["cabaprop", "Palermo"][0]
        del av["cabaprop", "Balvanera"][0]
        self.portales.errores = ["codigo"]
        with mock.patch.dict(CFG, portales={s: s == "cabaprop" for s in common.SOURCES}):
            fin, registro = self.buscar(completa=True)
        self.assertEqual(fin, "ok", registro)
        self.assertIn("no reconoce “Palermo”", registro)
        self.assertIn("ca:1", self.activos())  # (no se leyó: sigue)
        self.assertNotIn("ca:11", self.activos())  # (este sí)

    def test_rangos_de_precio_cuando_hay_demasiados(self):
        """Un barrio con más avisos de los que deja ver se parte."""
        self.portales.avisos["zonaprop", "Palermo"] = [
            aviso(i, 20000 + 1000 * i) for i in range(1, 91)
        ]
        with mock.patch.dict(scrape.CAP, zonaprop=50):
            fin, registro = self.buscar()
        self.assertEqual(fin, "ok", registro)
        self.assertEqual(len(self.activos()), 90)
        self.assertIn("(hasta USD 57.500)", registro)

    def test_el_aviso_que_su_ficha_da_por_finalizado(self):
        """Se da de baja aunque el listado todavía lo muestre."""
        self.portales.avisos["zonaprop", "Palermo"] = [aviso(1), aviso(2)]
        self.portales.terminados = {"2"}
        fin, registro = self.buscar()
        self.assertEqual(fin, "ok", registro)
        self.assertEqual(self.activos(), ["zo:1"])
        self.assertIn("1 aviso ya no está publicado", registro)

    def test_detenida(self):
        """Lo bajado hasta ahí queda guardado."""
        self.portales.avisos["zonaprop", "Palermo"] = [aviso(1)]
        self.buscar()
        scrape.STOP.set()
        fin, registro = self.buscar()
        self.assertEqual(fin, "detenida", registro)
        self.assertEqual(self.activos(), ["zo:1"])
        datos = json.loads(self.progreso.read_text(encoding="utf-8"))
        self.assertEqual(datos["status"], "detenida")

    def comando(self, borrar="", publica=None):
        """El comando entero (python -m jacaranda buscar).

        Devuelve cómo salió y lo que fue pasando, en orden: cada estado
        que vio la página y "datos" cuando se publicaron.
        """
        paso = []
        aviso_a_la_pagina = mock.Mock(side_effect=lambda d: paso.append(d["state"]))
        nada = {"return_value": False}
        with (
            mock.patch.object(comandos.gh, "from_env", return_value=mock.Mock()),
            mock.patch.object(comandos.progreso, "Publisher", return_value=aviso_a_la_pagina),
            mock.patch.object(comandos.perfiles, "marks_by_profile", return_value={}),
            mock.patch.object(comandos, "update_dolar", return_value={}),
            mock.patch.object(comandos.indices, "update", **nada),
            mock.patch.object(comandos.historia, "ensure", **nada),
            mock.patch.object(comandos.capas, "ensure", **nada),
            mock.patch.object(comandos.cm, "progress_hook", None),
            mock.patch.object(comandos.scrape.signal, "signal"),
            mock.patch.object(
                comandos.estado,
                "publish",
                side_effect=publica or (lambda *_: paso.append("datos")),
            ),
            contextlib.redirect_stdout(io.StringIO()),
        ):
            sale = comandos.main(["buscar", "--borrar", borrar] if borrar else ["buscar"])
        self.ultimo = aviso_a_la_pagina.call_args.args[0]
        return sale, paso

    def test_avisa_que_termino_cuando_los_datos_ya_estan(self):
        """La página se actualiza al ver "terminado": va al final."""
        self.portales.avisos["zonaprop", "Palermo"] = [aviso(1), aviso(2, 60000)]
        sale, paso = self.comando()
        self.assertEqual(sale, 0)
        self.assertEqual(paso[-2:], ["datos", "terminado"])
        self.assertNotIn("terminado", paso[:-1])
        # si no se pudieron publicar, se avisa igual, con el error
        sale, paso = self.comando(publica=OSError("sin internet"))
        self.assertEqual((sale, paso[-1]), (0, "terminado"))
        self.assertIn("No se pudieron publicar", self.ultimo["error"])

    def test_borrar_antes_de_buscar(self):
        """Todo de nuevo, o solo lo que quedó fuera del rango."""
        self.portales.avisos["zonaprop", "Palermo"] = [aviso(1), aviso(2, 60000)]
        self.comando()
        self.portales.avisos.clear()
        with mock.patch.dict(CFG, precio_max_usd=70000):
            self.comando(borrar="precio")
        self.assertEqual(self.consulta("SELECT uid FROM listings"), [("zo:2",)])
        self.comando(borrar="todo")
        self.assertEqual(self.consulta("SELECT uid FROM listings"), [])


if __name__ == "__main__":
    unittest.main()
