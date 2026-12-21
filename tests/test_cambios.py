"""Pruebas de lista-cambios.json.gz y de las direcciones acortadas."""

import copy
import gzip
import json
import random
import unittest
from base64 import b64encode
from typing import ClassVar

from jacaranda import cambios, estado
from jacaranda.gh import GitHubError


def expandir(url, prefijos):
    """Lo mismo que hace la página (datos.js) con una dirección."""
    i, _, resto = url.partition("/")
    return prefijos[int(i)] + resto if i.isdigit() else url


def expandir_item(x, prefijos):
    """Un renglón con las direcciones enteras otra vez."""
    x = dict(x)
    if x.get("s"):
        x["s"] = [[s[0], expandir(s[1], prefijos) if s[1] else s[1], *s[2:]] for s in x["s"]]
    ph = x.get("ph")
    if ph:
        primero = expandir(ph[0], prefijos)
        if len(ph) > 1 and primero.endswith("/"):
            x["ph"] = [primero, *ph[1:]]
        else:
            x["ph"] = [expandir(p, prefijos) for p in ph]
    return x


def aplicar(base, ver_base, hubo):
    """Lo que hace la página con lista-cambios.json.gz."""
    pref = hubo.get("prefijos", [])
    por_id = {x["id"]: x for x in base}
    for v, i in hubo["quita"]:
        if v > ver_base:
            por_id.pop(i, None)
    for v, x in hubo["pone"]:
        if v > ver_base:
            por_id[x["id"]] = expandir_item(x, pref)
    return por_id


def aviso(n, precio=100000):
    """Un renglón de la lista, como los que arma lista.build."""
    return {
        "id": f"zo:{n}",
        "s": [
            [
                "zonaprop",
                f"https://www.zonaprop.com.ar/propiedades/clasificado/depto-{n}.html",
                precio,
                "USD",
            ],
            ["argenprop", f"https://www.argenprop.com/departamento-{n}", precio, "USD"],
        ],
        "p": precio,
        "ph": [f"https://imgar.zonapropcdn.com/avisos/1/00/{n}/720x532/", "1.jpg", "2.jpg"],
    }


class PrefijosTest(unittest.TestCase):
    """Las direcciones van acortadas y la página las arma igual."""

    def test_ida_y_vuelta(self):
        """Acortar y deshacer devuelve lo mismo."""
        items = [aviso(n) for n in range(300)]
        items.append({"id": "me:1", "s": [["mercadolibre", None, 5, "USD"]], "ph": ["x.jpg"]})
        items.append({"id": "ca:1", "s": [["cabaprop", "https://cabaprop.com.ar/a/1", 1, "USD"]]})
        prefijos = cambios.tabla_de_prefijos(items)
        self.assertIn("https://www.zonaprop.com.ar/propiedades/clasificado/", prefijos)
        self.assertIn("https://www.argenprop.com/", prefijos)
        self.assertNotIn("https://cabaprop.com.ar/a/", prefijos)  # aparece una sola vez
        indice = {c: i for i, c in enumerate(prefijos)}
        for x in items:
            corto = cambios.compactar(x, indice)
            self.assertEqual(expandir_item(corto, prefijos), x)
        self.assertLess(
            len(json.dumps([cambios.compactar(x, indice) for x in items])),
            len(json.dumps(items)) * 0.7,
        )

    def test_carpetas(self):
        """De la más larga a la del dominio."""
        self.assertEqual(
            cambios._carpetas("https://a.com/b/c/d.html"),
            ["https://a.com/b/c/", "https://a.com/b/", "https://a.com/"],
        )
        self.assertEqual(cambios._carpetas("sin-dominio"), [])


class CambiosTest(unittest.TestCase):
    """Desde cada lista anterior de la ventana se llega a la nueva."""

    def publicar(self, items, entorno, previo, sha):
        """Una publicación: huellas y cambios (direcciones cortas)."""
        huellas, hubo = cambios.calcular(items, entorno, previo, sha)
        huellas = json.loads(json.dumps(huellas))  # como queda en el archivo
        if hubo:
            prefijos = cambios.tabla_de_prefijos(items, minimo=2)
            indice = {c: i for i, c in enumerate(prefijos)}
            hubo["pone"] = [[v, cambios.compactar(x, indice)] for v, x in hubo["pone"]]
            hubo = json.loads(json.dumps({"prefijos": prefijos, **hubo}))
        return huellas, hubo

    def test_secuencia(self):
        """Altas, bajas, rebajas y vueltas, en 15 publicaciones."""
        rnd = random.Random(7)  # noqa: S311 (no es para claves)
        items = {n: aviso(n) for n in range(60)}
        entorno = {"est": ["Palermo"]}
        previo, versiones = None, []  # (ver, sha, lista)
        proximo = 60
        for paso in range(15):
            if paso:
                for n in rnd.sample(sorted(items), 4):
                    del items[n]
                for n in rnd.sample(sorted(items), 5):
                    items[n] = aviso(n, items[n]["p"] - 1000)
                for _ in range(3):
                    items[proximo] = aviso(proximo)
                    proximo += 1
                if paso == 6:
                    items[2] = aviso(2)  # vuelve uno que se había ido (o se repite)
                if paso == 9:
                    entorno = {"est": ["Palermo", "Belgrano"]}
            lista = [copy.deepcopy(items[n]) for n in sorted(items)]
            sha = versiones[-1][1] if versiones else None
            previo, hubo = self.publicar(lista, entorno, previo, sha)
            if paso == 0:
                self.assertIsNone(hubo)
            else:
                self.assertEqual(hubo["n"], len(lista))
                ventana = versiones[-cambios.CAMBIOS_VERSIONES :]
                self.assertEqual(set(hubo["bases"]), {s for _, s, _, _ in ventana})
                for ver, s, base, ent in ventana:
                    self.assertEqual(hubo["bases"][s], ver)
                    nuevo = aplicar(copy.deepcopy(base), ver, hubo)
                    self.assertEqual(nuevo, {x["id"]: x for x in lista}, f"desde la {ver}")
                    e = hubo.get("entorno")
                    self.assertEqual(e[1] if e and e[0] > ver else ent, entorno)
                # trae menos que la lista entera
                self.assertLess(len(hubo["pone"]), len(lista))
            versiones.append((previo["ver"], f"sha{paso}", lista, entorno))

    def test_huellas_raras(self):
        """Huellas dañadas o de otro formato: como la primera vez."""
        huellas, hubo = cambios.calcular([aviso(1)], {}, {"ver": "x"}, "abc")
        self.assertEqual(huellas["ver"], 1)
        self.assertIsNone(hubo)
        huellas, hubo = cambios.calcular([aviso(1)], {}, {"ver": 3, "h": {}}, None)
        self.assertEqual(huellas["ver"], 4)
        self.assertIsNone(hubo)  # sin el sha de la lista anterior no hay base


class GitHubConHuellas:
    """Responde el blob de las huellas (o falla)."""

    def __init__(self, contenido=None, falla=False):
        """contenido: los bytes del blob; falla: GitHub da error."""
        self.contenido, self.falla, self.pedidos = contenido, falla, []

    def call(self, method, path, body=None):  # noqa: ARG002
        """Solo el blob."""
        self.pedidos.append((method, path))
        if self.falla:
            raise GitHubError(500, "error")
        return {"content": b64encode(self.contenido).decode(), "encoding": "base64"}


class AnteriorTest(unittest.TestCase):
    """estado lee las huellas publicadas antes."""

    ARBOL: ClassVar = {
        "tree": [
            {"path": "lista.json.gz", "sha": "a" * 40, "type": "blob"},
            {"path": "lista-huellas.json.gz", "sha": "b" * 40, "type": "blob"},
        ]
    }

    def test_lee(self):
        """Las huellas y el sha de la lista."""
        gh = GitHubConHuellas(gzip.compress(b'{"ver": 4}'))
        previo, sha = estado._previous(gh, self.ARBOL, lambda *_: None)
        self.assertEqual((previo, sha), ({"ver": 4}, "a" * 40))
        self.assertEqual(gh.pedidos, [("GET", "/git/blobs/" + "b" * 40)])

    def test_sin_huellas_o_con_error(self):
        """Sin el archivo, dañado o con error de GitHub: sigue igual."""
        log = []
        self.assertEqual(estado._previous(GitHubConHuellas(), None, log.append), (None, None))
        malo = GitHubConHuellas(b"no es gzip")
        self.assertEqual(estado._previous(malo, self.ARBOL, log.append), (None, None))
        caido = GitHubConHuellas(falla=True)
        self.assertEqual(estado._previous(caido, self.ARBOL, log.append), (None, None))
        self.assertEqual(len(log), 2)


if __name__ == "__main__":
    unittest.main()
