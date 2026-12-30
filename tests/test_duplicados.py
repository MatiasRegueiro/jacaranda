"""Qué avisos son del mismo departamento (jacaranda/dedup.py).

Entre portales, en el mismo portal, vueltos a publicar, y los que se
parecen pero son otros.
"""

import typing
import unittest
from datetime import datetime

from jacaranda import dedup, lista


def juntar(avisos):
    """Agrupa unos avisos: {uid: grupo}."""
    recs = [dict(a) for a in avisos]
    dedup.prepare(recs)
    return dedup.Grouper(enumerate(recs)).groups()


class DuplicadosTest(unittest.TestCase):
    """Cuándo dos avisos son el mismo departamento."""

    BASE: typing.ClassVar = {
        "price_usd": 68000,
        "ambientes": 1,
        "sup_cubierta": 35,
        "lat": -34.61904,
        "lng": -58.44167,
    }

    def test_vecinos_distintos(self):
        """A 30 m, mismo precio y tamaño, pero contradicen mucho."""
        ml = dict(self.BASE, uid="me:1", source="mercadolibre", address="Yerbal 600 - 900")
        ml.update(antiguedad=10, orientacion="N", expensas_ars=200000, dormitorios=1, banos=1)
        zp = dict(self.BASE, uid="zo:2", source="zonaprop", address="Rojas al 100", lng=-58.44200)
        zp.update(price_usd=69000, antiguedad=40, orientacion="O", expensas_ars=160000)
        self.assertEqual(len(set(juntar([ml, zp]).values())), 2)

    def test_repetido_en_el_mismo_portal(self):
        """El mismo aviso dos veces en un portal va junto."""
        base = dict(self.BASE, source="zonaprop", address="Quesada al 3200", publisher="Val-Jor")
        a, b = dict(base, uid="zo:1"), dict(base, uid="zo:2")
        self.assertEqual(len(set(juntar([a, b]).values())), 1)
        # otra unidad del edificio: una con patio, otra con terraza
        a["features"], b["features"] = {"patio": 1}, {"terraza": 1}
        self.assertEqual(len(set(juntar([a, b]).values())), 2)

    def test_aviso_vuelto_a_publicar(self):
        """El mismo aviso dos veces en un portal (uno, sin ficha)."""
        full = {"uid": "me:1", "source": "mercadolibre", "address": "Quito 4035"}
        full.update(price_usd=110000, ambientes=4, dormitorios=3, banos=2, sup_cubierta=65)
        full.update(sup_total=68, orientacion="N", disposicion="Contrafrente")
        full.update(lat=-34.61695, lng=-58.42621, publisher="LEBRIQUEPROPIEDADES")
        full["features"] = {"balcon": 2}
        poor = {"uid": "me:2", "source": "mercadolibre", "address": "Quito 4035"}
        poor.update(price_usd=110000, ambientes=4, banos=2, sup_cubierta=65, coord_aprox=True)
        poor.update(lat=-34.61683, lng=-58.42336, publisher="Le Brique Propiedades")
        poor["features"] = {"balcon": 1}
        zp = dict(poor, uid="zo:3", source="zonaprop", orientacion="NE", publisher="Le Brique")
        self.assertEqual(len(set(juntar([full, poor, zp]).values())), 1)
        # sin calle en la dirección: el mismo punto y la misma unidad
        a = {"uid": "me:4", "source": "mercadolibre", "address": "2 Ambientes - UF 705 - Frente"}
        a.update(price_usd=110000, ambientes=2, sup_cubierta=44, lat=-34.62, lng=-58.44)
        a["publisher"] = "NEMOVI"
        b = dict(a, uid="me:5")
        self.assertEqual(len(set(juntar([a, b]).values())), 1)
        b["address"] = "2 Ambientes - UF 706 - Frente"
        self.assertEqual(len(set(juntar([a, b]).values())), 2)

    def test_otro_piso(self):
        """La dirección dice otro piso: otra unidad."""
        base = dict(self.BASE, source="argenprop", publisher="R Crucitta")
        a = dict(base, uid="ar:1", address="Murguiondo 3800, Piso 2")
        b = dict(base, uid="ar:2", address="Murguiondo 3800, Piso 3")
        self.assertEqual(len(set(juntar([a, b]).values())), 2)

    def test_calles_paralelas(self):
        """Dos parejas en calles paralelas no se juntan entre sí."""
        zp = {"uid": "zo:1", "source": "zonaprop", "address": "Combate de Los Pozos 700"}
        zp.update(lat=-34.6171026, lng=-58.393056, price_usd=69900, ambientes=2, dormitorios=1)
        zp.update(
            banos=1, sup_cubierta=39, sup_total=49, disposicion="Interno", expensas_ars=176000
        )
        ml = {"uid": "me:2", "source": "mercadolibre", "address": "Combate De Los Pozos 700"}
        ml.update(lat=-34.616845, lng=-58.393142, coord_aprox=True, price_usd=69900, ambientes=2)
        ml.update(banos=1, sup_cubierta=39)
        ap = {"uid": "ar:3", "source": "argenprop", "address": "Avenida Entre Ríos 700, Piso 3"}
        ap.update(lat=-34.61746, lng=-58.39154, price_usd=68000, ambientes=2, dormitorios=1)
        ap.update(sup_cubierta=37, sup_total=37, disposicion="Lateral", expensas_ars=65000)
        cp = {"uid": "ca:4", "source": "cabaprop", "address": "ENTRE RIOS 700", "price_usd": 68000}
        cp.update(ambientes=2, dormitorios=1, sup_cubierta=37, sup_total=37, expensas_ars=65000)
        groups = juntar([zp, ml, ap, cp])
        self.assertEqual(groups["zo:1"], groups["me:2"])
        self.assertEqual(groups["ar:3"], groups["ca:4"])
        self.assertNotEqual(groups["zo:1"], groups["ar:3"])

    def test_hacen_falta_pruebas(self):
        """Cerca y a un precio parecido hay muchos: no alcanza."""

        def grupos(a, b):
            return len(set(juntar([dict(a), dict(b)]).values()))

        zp = dict(self.BASE, uid="zo:1", source="zonaprop", address="Güemes al 3900")
        zp.update(price_usd=66000, sup_cubierta=26, publisher="Four")
        ar = dict(zp, uid="ar:2", source="argenprop", address="Aráoz 2300", publisher="Ariel")
        ar.update(price_usd=69900, sup_cubierta=28)
        self.assertEqual(grupos(zp, ar), 2)
        # en otra calle, el mismo precio y los mismos metros: la esquina
        self.assertEqual(grupos(zp, dict(ar, price_usd=66000)), 2)
        self.assertEqual(grupos(zp, dict(ar, price_usd=66000, sup_cubierta=26)), 1)
        # o la misma inmobiliaria
        self.assertEqual(grupos(zp, dict(ar, publisher="Four Propiedades")), 1)
        # en la misma cuadra: otra unidad, o la misma según lo demás
        a = dict(zp, address="Gallo 1200", price_usd=112300, sup_cubierta=47)
        b = dict(ar, address="Gallo 1200", price_usd=114900, sup_cubierta=45)
        self.assertEqual(grupos(a, b), 2)
        igual = {"antiguedad": 30, "orientacion": "N", "expensas_ars": 120000}
        self.assertEqual(grupos(dict(a, **igual), dict(b, **igual, price_usd=112300)), 1)
        # el mismo precio, con metros distintos: en uno nuevo son dos
        b["price_usd"] = 112300
        self.assertEqual(grupos(dict(a, antiguedad=0), dict(b, antiguedad=0)), 2)
        self.assertEqual(grupos(dict(a, antiguedad=40), dict(b, antiguedad=50)), 1)

    def test_un_dato_mal_cargado_en_un_portal(self):
        """La misma inmobiliaria, lugar y precio: es el mismo."""
        zp = dict(self.BASE, uid="zo:1", source="zonaprop", address="Vidal 2882")
        zp.update(price_usd=116640, sup_cubierta=33, sup_total=40, publisher="Top Bait")
        zp["description"] = "En construcción, a pasos de la estación Coghlan. " * 3
        ml = dict(zp, uid="me:2", source="mercadolibre", ambientes=2, dormitorios=1)
        ml["description"] = "Unidad con balcón. Edificio con piscina y solárium. " * 3
        self.assertEqual(len(set(juntar([zp, ml]).values())), 1)
        # la cubierta, si uno puso la total en las dos
        copia = dict(zp, uid="ar:3", source="argenprop", sup_cubierta=40)
        self.assertEqual(len(set(juntar([zp, copia]).values())), 1)
        # con otra inmobiliaria, otro piso, metros o precio, no
        for otro in (
            {"publisher": "Otra"},
            {"unidad": "5° B"},
            {"sup_total": 48},
            {"price_usd": 119900},
        ):
            par = juntar([dict(zp, unidad="3°"), {**ml, **otro}])
            self.assertEqual(len(set(par.values())), 2, otro)

    def test_el_precio_sin_actualizar(self):
        """El mismo aviso, más barato en un portal que en otro."""
        texto = "Departamento de dos ambientes al contrafrente, con balcón corrido. " * 3
        zp = dict(self.BASE, uid="zo:1", source="zonaprop", address="Laprida 2400")
        zp.update(price_usd=69000, antiguedad=50, publisher="AR Negocios", description=texto)
        ar = dict(zp, uid="ar:2", source="argenprop", price_usd=76000)
        self.assertEqual(len(set(juntar([zp, ar]).values())), 1)
        for cambio in (
            {"price_usd": 95000},  # demasiado
            {"antiguedad": 0},  # en uno nuevo es otra unidad
            {"sup_cubierta": 45},
            {"unidad": "4° B"},
            {"publisher": "Otra"},
            {"description": "Otro texto, que cuenta otra cosa del departamento. " * 3},
        ):
            par = juntar([dict(zp, unidad="3°"), {**ar, **cambio}])
            self.assertEqual(len(set(par.values())), 2, cambio)

    def test_se_parecen_pero_son_otros(self):
        """El mismo precio, y se contradicen tanto como coinciden."""
        a = {"uid": "zo:1", "source": "zonaprop", "address": "Hipólito Yrigoyen al 2400"}
        a.update(lat=-34.6106, lng=-58.4013, price_usd=99000, ambientes=3, sup_total=66)
        a.update(antiguedad=50, expensas_ars=251701, publisher="Altgelt")
        b = dict(a, uid="ca:2", source="cabaprop", address="Hipólito Yrigoyen 2313")
        b.update(sup_total=70, antiguedad=25, expensas_ars=104000, publisher="Mutti")
        self.assertEqual(len(set(juntar([a, b]).values())), 2)
        # sin contradecirse, sí
        igual = {"antiguedad": 50, "expensas_ars": 251701}
        self.assertEqual(len(set(juntar([a, dict(b, **igual)]).values())), 1)
        # en uno nuevo, frente y contrafrente al mismo precio son dos
        f = dict(self.BASE, uid="zo:1", source="zonaprop", address="Finochietto 990")
        f.update(antiguedad=0, disposicion="Frente", orientacion="E")
        c = dict(f, uid="ar:2", source="argenprop", disposicion="Contrafrente", orientacion="N")
        self.assertEqual(len(set(juntar([f, c]).values())), 1)
        self.assertEqual(len(set(juntar([f, dict(c, orientacion="O")]).values())), 1)
        c.update(entrega_futura=True, orientacion="O")
        self.assertEqual(len(set(juntar([f, c]).values())), 2)

    def test_un_dormitorio_de_diferencia(self):
        """4 ambientes con 2 o con 3 dormitorios: un error de carga."""
        a = {"uid": "ar:1", "source": "argenprop", "address": "Ceretti 3100", "dormitorios": 2}
        a.update(price_usd=220000, ambientes=4, banos=2, sup_cubierta=68, sup_total=74)
        a.update(lat=-34.57185, lng=-58.4979, publisher="LEONIDES inmuebles")
        b = dict(a, uid="zo:2", source="zonaprop", address="Ceretti 3153", dormitorios=3)
        b.update(disposicion="Frente", orientacion="N", publisher="Leonidesinmuebles")
        self.assertEqual(len(set(juntar([a, b]).values())), 1)
        # dos de diferencia, u otros ambientes: no
        self.assertEqual(len(set(juntar([a, dict(b, dormitorios=4)]).values())), 2)
        self.assertEqual(len(set(juntar([a, dict(b, ambientes=5)]).values())), 2)
        # y si además se contradice en otro dato y el precio no es casi
        # el mismo, tampoco
        otro = dict(b, banos=1, price_usd=226000)
        self.assertEqual(len(set(juntar([a, otro]).values())), 2)
        # en el mismo portal hace falta que coincida todo
        self.assertEqual(len(set(juntar([a, dict(b, source="argenprop")]).values())), 2)

    def test_misma_unidad_por_dos_inmobiliarias(self):
        """Mismo portal, otro precio: los une una inmobiliaria."""
        base = {"address": "COMBATE DE LOS POZOS 731 2", "lat": -34.617, "lng": -58.393}
        base.update(ambientes=3, dormitorios=2, sup_cubierta=54, sup_total=54)
        base.update(disposicion="Contrafrente", features={"balcon": 1})
        sigma = dict(base, uid="ar:1", source="argenprop", price_usd=79000)
        sigma.update(publisher="SIGMA PROPIEDADES", banos=1)
        zp = dict(base, uid="zo:2", source="zonaprop", price_usd=75000, publisher="C21 Alvarez 2")
        ml = dict(base, uid="me:3", source="mercadolibre", price_usd=75000)
        ml["publisher"] = "CENTURY21ALVAREZ"
        # Century 21 en Argenprop, sin la altura
        c21 = dict(base, uid="ar:4", source="argenprop", price_usd=75000, publisher="C21 Alvarez")
        c21["address"] = "COMBATE DE LOS POZOS"
        groups = juntar([sigma, zp, ml, c21])
        self.assertEqual(len(set(groups.values())), 1)
        # si no son el mismo lugar, no
        lejos = dict(c21, lat=-34.62, lng=-58.40)
        self.assertEqual(len(set(juntar([sigma, zp, ml, lejos]).values())), 2)

    def test_en_obra_y_terminado(self):
        """Un monoambiente a estrenar y otro que se entrega en 2029."""
        zp = {"uid": "zo:1", "source": "zonaprop", "address": "José A. Cabrera 4056"}
        zp.update(lat=-34.5964695, lng=-58.4238259, price_usd=79000, ambientes=1, banos=1)
        zp.update(sup_cubierta=26, sup_total=26, disposicion="Contrafrente", orientacion="SO")
        zp.update(antiguedad=0, entrega_futura=False, publisher="Cerullo Propiedades")
        # Argenprop sin ficha: la dirección redondeada, ubicada por la
        # calle, y "Entrega 2029" en la descripción
        ap = {"uid": "ar:2", "source": "argenprop", "address": "Avenida Córdoba 4000"}
        ap.update(lat=-34.5972, lng=-58.4232, coord_aprox=True, price_usd=74900, ambientes=1)
        ap.update(sup_cubierta=25, disposicion="Contrafrente", entrega_futura=True)
        ap["publisher"] = "Gustavo de Simone"
        ml = {"uid": "me:3", "source": "mercadolibre", "lat": -34.5966, "lng": -58.4236}
        ml.update(coord_aprox=True, price_usd=74900, ambientes=1, sup_cubierta=25)
        ml["publisher"] = "GDS_SOLUCIONES_INMOBILIARIAS"
        groups = juntar([zp, ap, ml])
        self.assertEqual(groups["ar:2"], groups["me:3"])
        self.assertNotEqual(groups["zo:1"], groups["ar:2"])
        # sin lo de la obra, los juntaba
        groups = juntar([zp, dict(ap, entrega_futura=False), ml])
        self.assertEqual(len(set(groups.values())), 1)

    def test_mismo_con_datos_mal_cargados(self):
        """Misma calle y precio: lo demás son errores de carga."""
        a = dict(self.BASE, uid="me:1", source="mercadolibre", address="Pacheco 3000")
        a.update(antiguedad=30, orientacion="E", disposicion="Frente")
        b = dict(self.BASE, uid="zo:2", source="zonaprop", address="Pacheco 3038")
        b.update(antiguedad=15, orientacion="O", disposicion="Contrafrente")
        self.assertEqual(len(set(juntar([a, b]).values())), 1)

    def test_misma_calle(self):
        """Nombres de pila compartidos y errores de tipeo."""
        k = dedup.addr_key
        casos = [
            ("Remedios Escalada de San Martín al 900", "San Martin 900", False),
            ("General José De San Martin 2200", "Avenida San Martín 2087", True),
            ("Juan B. Justo 2300", "Juan Bautista Alberdi 2300", False),
            ("Carlos Pelegrini 900", "Carlos Pellegrini 900", True),
            ("Pasaje Carlos Cardel 3100", "Carlos Gardel al 3100", True),
            ("Lavalle 1500", "Lavalleja 1500", False),
            ("Avda. Santa Fe al 2500", "Santa Fe 2500", True),
            ("Honduras 900", "Hnoduras 900", True),  # (dos letras cambiadas de lugar)
            ("Honduras 900", "Hibduras 900", False),
            ("San Martín 900", "Pellegrini 900", False),
        ]
        for a, b, same in casos:
            self.assertEqual(dedup.same_street(k(a), k(b)), same, (a, b))

    def test_en_que_direccion_mira(self):
        """Pasos en la rosa de los vientos (dan la vuelta)."""
        for a, b, pasos in (("N", "NO", 1), ("N", "S", 4), ("NE", "O", 3), ("Interno", "N", 4)):
            self.assertEqual(dedup._orient_gap(a, b), pasos, (a, b))
            self.assertEqual(dedup._orient_gap(b, a), pasos, (b, a))
        self.assertEqual(dedup._orient_gap("Interno", "Interno"), 0)

    def test_dos_barrios_lejanos(self):
        """La misma dirección en dos lugares (Anchorena 1300)."""
        a = dict(self.BASE, uid="zo:1", source="zonaprop", address="Anchorena 1300")
        a.update(barrio="Recoleta", barrio_aviso="Recoleta")
        b = dict(a, uid="ar:2", source="argenprop", lat=-34.5000, lng=-58.4800)
        b.update(barrio="Vicente López", barrio_aviso="Vicente López")
        self.assertEqual(len(set(juntar([a, b]).values())), 2)
        # un punto mal puesto (no cae en el barrio que dice) no alcanza
        corrido = {**b, "barrio_aviso": "Recoleta"}
        self.assertEqual(len(set(juntar([a, corrido]).values())), 1)
        dedup.prepare([a, b, corrido])
        self.assertEqual(dedup.contradiction(a, b), "en dos barrios lejanos")
        self.assertNotEqual(dedup.contradiction(a, corrido), "en dos barrios lejanos")
        # sin el punto no se sabe
        self.assertIsNone(dedup.dist_m(a, {**b, "lat": None}))
        self.assertAlmostEqual(dedup.dist_m(a, {**a, "lat": a["lat"] + 0.001}), 111, delta=1)

    def test_edificios_vecinos(self):
        """Otra calle y solo el precio parecido: dos edificios."""
        cp = {"uid": "ca:1", "source": "cabaprop", "address": "Moldes 800", "price_usd": 102500}
        cp.update(lat=-34.5711, lng=-58.4480, sup_cubierta=30, sup_total=35)
        zp = {"uid": "zo:2", "source": "zonaprop", "address": "Amenábar 1001", "price_usd": 101900}
        zp.update(lat=-34.570768, lng=-58.448878, ambientes=3)
        self.assertEqual(len(set(juntar([cp, zp]).values())), 2)

    def test_misma_unidad_varias_inmobiliarias(self):
        """Tres inmobiliarias con la misma unidad en cuatro portales."""
        base = {"price_usd": 69000, "ambientes": 1, "banos": 1, "lat": -34.61491, "lng": -58.38289}
        avisos = [
            ("ca:1", "cabaprop", "SALTA al 500", "GOPOL PROPIEDADES", {"dormitorios": 0}),
            ("ar:2", "argenprop", "Salta 500", "Angelica Bravo", {"sup_cubierta": 36}),
            (
                "zo:3",
                "zonaprop",
                "SALTA 500. Entre Mexico",
                "Gopol Propiedades",
                {"sup_cubierta": 36},
            ),
            ("ar:4", "argenprop", "Salta 500", "Red Inmobiliaria", {"sup_cubierta": 36}),
            ("ca:5", "cabaprop", "Salta 500", "ANGELICA BRAVO", {"sup_cubierta": 36}),
            ("me:6", "mercadolibre", "Salta 500", "Red Inmobiliaria", {"sup_cubierta": 36}),
        ]
        recs = [
            dict(base, uid=u, source=s, address=a, publisher=p, **extra)
            for u, s, a, p, extra in avisos
        ]
        self.assertEqual(len(set(juntar(recs).values())), 1)
        # dos unidades de una inmobiliaria en un portal siguen aparte
        recs[3]["publisher"] = recs[1]["publisher"] = "Tovado"
        recs[3]["sup_cubierta"] = 33
        self.assertGreater(len(set(juntar(recs).values())), 1)

    def test_el_mismo_texto(self):
        """El mismo aviso con un dato mal cargado en un portal."""
        texto = "Departamento de cuatro ambientes al frente, reciclado, a dos cuadras del subte. "
        base = {"price_usd": 98000, "address": "San Luis 3100", "description": texto * 2}
        base.update(sup_cubierta=67, sup_total=67)
        ar = dict(base, uid="ar:1", source="argenprop", ambientes=1)
        zo = dict(base, uid="zo:2", source="zonaprop", ambientes=4)
        me = dict(base, uid="me:3", source="mercadolibre", ambientes=4)
        self.assertEqual(len(set(juntar([ar, zo, me]).values())), 1)
        # sin texto en uno, alcanza con la misma inmobiliaria
        me["description"], me["publisher"], ar["publisher"] = "", "KINASH PROPIEDADES", "Kinash"
        self.assertEqual(len(set(juntar([ar, me]).values())), 1)
        me["publisher"] = "Otra Inmobiliaria del Barrio"
        self.assertEqual(len(set(juntar([ar, me]).values())), 2)
        # otro texto, otra superficie u otro piso: son dos
        for cambio in (
            {"description": "Monoambiente a estrenar en el corazón de Balvanera. " * 3},
            {"sup_cubierta": 40, "sup_total": 44},
            {"address": "San Luis 3100 piso 2"},
        ):
            a, b = dict(ar, address="San Luis 3100 piso 5"), dict(zo, **cambio)
            self.assertEqual(len(set(juntar([a, b]).values())), 2, cambio)

    def test_piso_y_letra(self):
        """Melián 3200: 3° B, 4° B y el 3° B de otra inmobiliaria."""
        base = {"price_usd": 105550, "address": "Melián al 3200", "publisher": "Zipcode"}
        base.update(ambientes=2, sup_cubierta=37, sup_total=42, disposicion="Contrafrente")
        zo = dict(base, uid="zo:1", source="zonaprop", unidad="3° B")
        me = dict(base, uid="me:2", source="mercadolibre", unidad="4° B", price_usd=109500)

        def grupos(*recs):
            return len(set(juntar([dict(r) for r in recs]).values()))

        self.assertEqual(grupos(zo, me), 2)
        # el mismo, aunque Argenprop diga 1 ambiente y otra pida más
        ar = dict(base, uid="ar:3", source="argenprop", unidad="3° B", ambientes=1)
        otra = dict(zo, uid="zo:4", publisher="Rymberg", price_usd=111000, disposicion="Frente")
        self.assertEqual(grupos(zo, ar, otra), 1)
        # la planta baja no alcanza para separarlos, ni otra forma de
        # nombrar la unidad; otra letra, sí
        for unidad, n in (("PB", 1), ("3°", 1), ("3° 2", 1), ("3° C", 2)):
            self.assertEqual(grupos(zo, dict(ar, unidad=unidad, ambientes=2)), n, unidad)

    def test_piso_en_la_tarjeta(self):
        """El más completo, si coinciden y la dirección no lo dice."""

        def unidad(address, *dichas):
            return lista._unidad([(None, {"unidad": u}) for u in dichas], address)

        self.assertEqual(unidad("Melian al 3200", "3°", None, "3° B"), "3° B")
        self.assertEqual(unidad("Melian al 3200", "3° B", "3° 2"), "3°")
        self.assertIsNone(unidad("Melian al 3200", "3°", "4°"))
        self.assertIsNone(unidad("Defensa 300, Piso 2", "2°"))
        self.assertIsNone(unidad("Cittadini 2398 3A", "3° A"))
        self.assertIsNone(unidad("Melian al 3200", None))

    def test_ambientes_de_la_mayoria(self):
        """Si no coinciden, manda lo que dicen más portales."""
        fila = {"url": "https://x.com/a", "first_seen": "2026-12-01T10:00:00", "first_run": 1}

        def ambientes(*datos):
            recs = [
                (dict(fila, uid=f"{s}:1", source=s), {"ambientes": a, "dormitorios": d})
                for s, a, d in datos
            ]
            it = lista._item("x", ["x"], recs, {}, {}, set())
            return it.get("am"), it.get("do")

        ar, zo = ("argenprop", 1, 0), ("zonaprop", 4, 3)
        self.assertEqual(ambientes(ar, zo), (4, 3))
        self.assertEqual(ambientes(zo, ar, ("cabaprop", 1, None)), (1, 0))


class RepublicadosTest(unittest.TestCase):
    """Un aviso borrado y vuelto a cargar con otro número."""

    def aviso(self, uid, desde, hasta=None, **mas):
        """Un aviso preparado para comparar."""
        n = {
            "uid": uid,
            "source": "zonaprop",
            "address": "Cabrera 3200",
            "publisher": "Norte",
            "price_usd": 90000,
            "sup_cubierta": 40,
            "ambientes": 2,
            "description": "Departamento muy luminoso con balcón al frente y cocina. " * 3,
            "_from": datetime.fromisoformat(desde),
            **mas,
        }
        if hasta:
            n["_gone"] = datetime.fromisoformat(hasta)
        dedup.prepare([n])
        return n

    def test_el_mismo(self):
        """El mismo texto, lugar y tamaño; el precio puede cambiar."""
        viejo = self.aviso("zo:1", "2026-11-01", "2026-12-01")
        nuevo = self.aviso("zo:2", "2026-12-02", price_usd=80000)
        self.assertEqual(dedup.relisted([viejo], [nuevo]), {"zo:2": "zo:1"})
        for otro in (
            {"publisher": "Sur"},
            {"address": "Cabrera 5200"},
            {"sup_cubierta": 50},
            {"ambientes": 3},
            {"price_usd": 150000},
            {"source": "argenprop"},
            {"description": "Otro texto, de un departamento distinto. " * 3},
            {"address": "Cabrera 3200, piso 3", "unidad": "3°"},
        ):
            viejo2 = self.aviso("zo:1", "2026-11-01", "2026-12-01", unidad="5°")
            n = self.aviso("zo:2", "2026-12-02", **otro)
            self.assertEqual(dedup.relisted([viejo2], [n]), {}, otro)
        # el que se dio de baja hace mucho, o seguía publicado
        for baja in ("2026-09-01", "2026-12-20"):
            viejo2 = self.aviso("zo:1", "2026-08-01", baja)
            self.assertEqual(dedup.relisted([viejo2], [nuevo]), {}, baja)

    def test_cada_uno_reemplaza_a_uno(self):
        """Dos unidades con el mismo texto: por el precio."""
        viejos = [
            self.aviso("zo:1", "2026-11-01", "2026-12-01"),
            self.aviso("zo:2", "2026-11-01", "2026-12-01", price_usd=95000),
        ]
        nuevos = [
            self.aviso("zo:3", "2026-12-01", price_usd=95000),
            self.aviso("zo:4", "2026-12-01"),
            self.aviso("zo:5", "2026-12-01"),
        ]
        self.assertEqual(dedup.relisted(viejos, nuevos), {"zo:3": "zo:2", "zo:4": "zo:1"})


if __name__ == "__main__":
    unittest.main()
