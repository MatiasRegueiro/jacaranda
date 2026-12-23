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
        self.contesta = None  # cuántas fichas, antes de cortarse

    def listado(self, src, o, pagina):
        """Una página de un listado, ordenado por más nuevos."""
        barrio = self.barrio(src, o)
        self.pedidos.append((src, "listado", pagina))
        if self.errores:
            error = self.errores.pop(0)
            return {"error": error, "status": 403 if error == "challenge" else 0}
        lo, hi = o.get("priceMin") or 0, o["priceMax"]
        hay = [
            a
            for (portal, b), avisos in self.avisos.items()
            for a in avisos
            if portal == src and barrio in (None, b) and lo <= a["price"] <= hi
        ]
        if barrio is None:
            hay.sort(key=lambda a: -int(a["id"]))  # (el número más alto, el más nuevo)
        n = scrape.PAGE_SIZE[src]
        items = [{"source": src, **a} for a in hay[(pagina - 1) * n : pagina * n]]
        return {"total": len(hay), "page": pagina, "items": items}

    @staticmethod
    def barrio(src, o):
        """El barrio de una búsqueda (None: toda la Ciudad)."""
        if src == "cabaprop":
            return {47: "Palermo", 6: "Balvanera"}[o["barrioIds"][0]] if "barrioIds" in o else None
        code = o.get("cityIds")
        return {"1": "Palermo", "2": "Balvanera"}.get(code, code)

    def ficha(self, url):
        """La ficha de un aviso."""
        if self.contesta is not None:
            if not self.contesta:
                return {"error": "fetch Failed to fetch"}
            self.contesta -= 1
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
        src = codigos[arg["s"]]
        return [self.listado(src, arg["o"][i], pagina) for i, pagina in arg["t"]]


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

    def buscar(self, horas=1, completa=False, **mas):
        """Una corrida, tantas horas después de la anterior.

        Devuelve cómo terminó y lo que se registró.
        """
        self.hora += timedelta(hours=horas)
        args = argparse.Namespace(
            portal=None, solo_listados=False, max_fichas=0, completa=completa
        )
        salida = io.StringIO()
        with contextlib.redirect_stdout(salida):
            fin = asyncio.run(scrape.amain(args, **mas))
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
        with mock.patch.dict(scrape.DEFAULTS["zonaprop"], simultaneos=6):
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
        self.portales.errores = ["challenge"] * 8
        fin, registro = self.buscar()
        self.assertEqual(fin, "ok", registro)
        self.assertIn("frenó las consultas (código 403)", registro)
        techos = self.consulta("SELECT substr(k, 7), v FROM meta WHERE k LIKE 'techo_%'")
        maximos = {src: scrape.DEFAULTS[src]["ritmo_max"] for src, _ in techos}
        self.assertTrue(any(float(v) < maximos[src] for src, v in techos), techos)
        # un pedido suelto que falla no alcanza para parar
        self.portales.errores = ["challenge"]
        fin, registro = self.buscar(completa=True)
        self.assertEqual(fin, "ok", registro)
        self.assertIn("rechazó 1 de 2 pedidos (código 403); pruebo de nuevo", registro)
        self.assertNotIn("frenó las consultas", registro)
        # siempre frenado: se corta y no se da de baja nada (y el ritmo
        # baja una vez, no en cada pausa)
        self.portales.errores = ["challenge"] * 100
        techo = "SELECT MIN(CAST(v AS REAL)) FROM meta WHERE k='techo_zonaprop'"
        antes = self.consulta(techo)[0][0]
        fin, registro = self.buscar(completa=True)
        self.assertEqual(fin, "parcial", registro)
        self.assertGreater(self.consulta(techo)[0][0], antes * 0.6)
        self.assertIn("sigue frenando las consultas", registro)
        self.assertEqual(len(self.activos()), 5)

    def test_se_corta_internet(self):
        """Espera y sigue donde estaba; si no vuelve, queda a medias."""
        self.portales.avisos["zonaprop", "Palermo"] = [aviso(i) for i in range(1, 41)]
        self.portales.errores = ["fetch Failed to fetch"] * 9
        fin, registro = self.buscar()
        self.assertEqual(fin, "ok", registro)
        self.assertIn("no contesta (fetch Failed to fetch); sigo probando", registro)
        self.assertEqual(len(self.activos()), 40)
        self.portales.errores = ["fetch Failed to fetch"] * 200
        fin, registro = self.buscar(completa=True)
        self.assertEqual(fin, "parcial", registro)
        self.assertIn("dejó de contestar; lo que falta queda para la próxima", registro)
        self.assertEqual(len(self.activos()), 40)

    def test_se_corta_bajando_fichas(self):
        """Dice cuántas faltan, y siguen en la próxima."""
        self.portales.avisos["zonaprop", "Palermo"] = [aviso(i) for i in range(1, 41)]
        self.portales.contesta = 10
        fin, registro = self.buscar()
        self.assertEqual(fin, "parcial", registro)
        dice = "Zonaprop dejó de contestar; 30 fichas quedan para la próxima búsqueda"
        self.assertIn(dice, registro)
        datos = json.loads(self.progreso.read_text(encoding="utf-8"))
        self.assertEqual(datos["portals"]["zonaprop"]["mensaje"], dice)
        self.portales.contesta = None
        fin, registro = self.buscar()
        self.assertEqual(fin, "ok", registro)
        self.assertEqual(self.consulta("SELECT COUNT(detail_at) FROM listings"), [(40,)])

    def test_lo_ultimo_de_toda_la_ciudad(self):
        """La rápida no va barrio por barrio."""
        otros = [b for b in geo.COMUNA_DE if b not in ("Palermo", "Balvanera")]
        ciudad = [*BARRIOS, *({"nombre": b, "zonaprop": b} for b in otros)]
        partido = {"nombre": "San Isidro", "partido": True, "zonaprop": "9"}
        av = self.portales.avisos
        av["zonaprop", "Palermo"] = [aviso(i) for i in range(1, 901)]
        av["zonaprop", "9"] = [aviso(5000)]
        # en Cabaprop, uno que no dice el barrio
        av["cabaprop", "Palermo"] = [aviso(i, 50000 + 1000 * i) for i in range(1, 41)]
        av["cabaprop", "sin barrio"] = [aviso(50, 72000)]
        with mock.patch.dict(CFG, barrios=[*ciudad, partido]):
            fin, registro = self.buscar()
            self.assertEqual(fin, "ok", registro)
            self.assertEqual(len(self.activos()), 942)
            tramos = "SELECT DISTINCT seg FROM listings WHERE source='cabaprop' ORDER BY 1"
            self.assertEqual(self.consulta(tramos)[0], ("Ciudad · desde USD 50.000",))
            # aparecen tres
            av["zonaprop", "Palermo"].append(aviso(901))
            av["zonaprop", "9"].append(aviso(5001))
            av["cabaprop", "sin barrio"].append(aviso(51, 72000))
            self.portales.pedidos.clear()
            fin, registro = self.buscar()
            self.assertEqual(fin, "ok", registro)
            self.assertIn("Departamentos: 3 nuevos", registro)
            zp = [
                n for src, que, n in self.portales.pedidos if (src, que) == ("zonaprop", "listado")
            ]
            # las primeras páginas siempre; si no traen nada, basta
            self.assertEqual(
                sorted(zp), sorted([1, *range(1, scrape.QUICK_PAGES["zonaprop"] + 1)])
            )
            nuevo = "SELECT seg, first_run>0 FROM listings WHERE uid='zo:901'"
            self.assertEqual(self.consulta(nuevo), [(None, 1)])
            # al otro día ya no está: se nota aunque nunca se haya visto
            # en su barrio
            av["zonaprop", "Palermo"].pop()
            self.portales.terminados = {"901"}
            fin, registro = self.buscar(horas=24)
            self.assertEqual(fin, "ok", registro)
            self.assertNotIn("zo:901", self.activos())

    def test_publica_lo_nuevo_antes_de_renovar(self):
        """En la completa; lo que no apura va después."""
        av = self.portales.avisos
        av["zonaprop", "Palermo"] = [aviso(i) for i in range(1, 6)]
        av["cabaprop", "Palermo"] = [aviso(20)]
        self.buscar()
        av["zonaprop", "Palermo"].insert(0, aviso(6))
        paso = []

        def publicar():
            datos = json.loads(self.progreso.read_text(encoding="utf-8"))
            paso.append((datos["state"], [p for p in self.portales.pedidos if p[1] == "fichas"]))

        self.portales.pedidos.clear()
        # a los 8 días hay que renovar las seis viejas
        fin, registro = self.buscar(horas=24 * 8, on_news=publicar)
        self.assertEqual(fin, "ok", registro)
        self.assertEqual((len(paso), paso[0][0]), (1, "corriendo"))
        self.assertEqual(paso[0][1][0], ("zonaprop", "fichas", 1))  # primero la nueva
        fichas = [n for _, que, n in self.portales.pedidos if que == "fichas"]
        self.assertEqual(sum(fichas), 7)
        self.assertIn("Lo nuevo ya está publicado", registro)
        datos = json.loads(self.progreso.read_text(encoding="utf-8"))
        self.assertEqual((datos["state"], datos["nuevos"]), ("terminado", 1))
        self.assertIn("lo_nuevo", datos)
        # en la rápida no hay nada para después: se publica una vez
        fin, registro = self.buscar(on_news=publicar)
        self.assertEqual((fin, len(paso)), ("ok", 1), registro)

    def test_vuelto_a_publicar(self):
        """El mismo aviso con otro número no es nuevo (y si bajó…)."""
        texto = {
            "description": "Departamento al frente con balcón corrido, muy luminoso, a metros "
            "del subte y de la avenida, en un edificio con ascensor. " * 2,
            "publisher": "Inmobiliaria de Prueba",
        }
        av = self.portales.avisos
        av["cabaprop", "Palermo"] = [aviso(i, address=f"Calle {i} 100") for i in range(1, 9)]
        av["cabaprop", "Palermo"].append(aviso(10, 90000, **texto))
        self.buscar()
        av["cabaprop", "Palermo"][-1] = {**aviso(10, 85000, **texto), "id": "11"}
        self.portales.pedidos.clear()
        fin, registro = self.buscar(horas=24)
        self.assertEqual(fin, "ok", registro)
        self.assertIn("Vueltos a publicar con otro número: 1", registro)
        self.assertIn("Departamentos: 0 nuevos, 1 bajó de precio", registro)
        self.assertEqual(
            self.consulta("SELECT prev FROM listings WHERE uid='ca:11'"), [("ca:10",)]
        )
        precios = "SELECT price FROM prices WHERE uid='ca:11' ORDER BY day"
        self.assertEqual(self.consulta(precios), [(90000,), (85000,)])
        # hereda la ficha: no hace falta bajarla
        self.assertFalse([p for p in self.portales.pedidos if p[1] == "fichas"])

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
        self.assertIn("leo Palermo (hasta USD 57.500) y Palermo (USD 57.501", registro)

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

    def comando(self, borrar="", publica=None, marcas=None):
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
            mock.patch.object(comandos.perfiles, "marks_by_profile", return_value=marcas or {}),
            mock.patch.object(comandos, "update_dolar", return_value={}),
            mock.patch.object(comandos.indices, "update", **nada),
            mock.patch.object(comandos.historia, "ensure", **nada),
            mock.patch.object(comandos.capas, "ensure", **nada),
            mock.patch.object(comandos.cm, "progress_hook", None),
            mock.patch.object(comandos.scrape.signal, "signal"),
            mock.patch.object(
                comandos.estado,
                "publish",
                side_effect=publica or (lambda *_, whole=False: paso.append(f"datos {whole}")),
            ),
            contextlib.redirect_stdout(io.StringIO()),
        ):
            sale = comandos.main(["buscar", "--borrar", borrar] if borrar else ["buscar"])
        self.ultimo = aviso_a_la_pagina.call_args.args[0]
        return sale, paso

    def test_avisa_que_termino_cuando_los_datos_ya_estan(self):
        """La página se actualiza al ver "terminado": va al final."""
        self.portales.avisos["zonaprop", "Palermo"] = [aviso(1), aviso(2, 60000)]
        self.portales.avisos["cabaprop", "Palermo"] = [aviso(3)]
        sale, paso = self.comando()
        self.assertEqual(sale, 0)
        self.assertEqual(paso[-2:], ["datos True", "terminado"])
        self.assertNotIn("terminado", paso[:-1])
        self.assertIn("datos False", paso)  # (antes, lo nuevo)
        # en la rápida, una sola vez y solo lo que cambió
        sale, paso = self.comando()
        self.assertEqual([p for p in paso if "datos" in p], ["datos False"])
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

    def test_borrar_todo_con_un_favorito(self):
        """El favorito queda, pero no hay con qué comparar lo demás."""
        av = self.portales.avisos
        av["zonaprop", "Palermo"] = [aviso(1), aviso(2), aviso(3, kind="DEVELOPMENT")]
        self.comando()
        self.assertTrue(self.ultimo["desde_cero"])
        self.assertEqual(self.ultimo["sumados"], 2)  # (el emprendimiento no es uno más)
        av["zonaprop", "Palermo"].insert(0, aviso(4))
        self.hora += timedelta(hours=1)
        self.comando()
        self.assertFalse(self.ultimo["desde_cero"])
        self.assertEqual((self.ultimo["nuevos"], self.ultimo["sumados"]), (1, 0))
        self.hora += timedelta(hours=1)
        self.comando(borrar="todo", marcas={"matias": {"zo:1": {"fav": 1}}})
        self.assertTrue(self.ultimo["desde_cero"])
        self.assertEqual((self.ultimo["nuevos"], self.ultimo["sumados"]), (0, 3))

    def test_al_final_se_comprime(self):
        """También la primera vez, que al empezar no hay nada."""
        self.portales.avisos["zonaprop", "Palermo"] = [aviso(i) for i in range(1, 301)]
        tipos = "SELECT DISTINCT typeof(list_json) FROM listings"
        with (
            mock.patch.object(dbm, "DICT_MIN", 200),
            mock.patch.object(dbm, "DICT_SIZE", 4000),
        ):
            self.comando()
            self.assertEqual(self.consulta(tipos), [("blob",)])


if __name__ == "__main__":
    unittest.main()
