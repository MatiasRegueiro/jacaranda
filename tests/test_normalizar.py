"""Pruebas de cómo se interpreta lo que dice cada aviso.

Los textos son como los que escriben las inmobiliarias; cada caso cuida
una regla de jacaranda/normalizar/ que ya se equivocó alguna vez o que
es fácil de romper.
"""

import unittest
from datetime import datetime
from unittest import mock

from apoyo import AVISOS

from jacaranda import common
from jacaranda.common import fold
from jacaranda.normalizar import normalize, obra
from jacaranda.normalizar.caracteristicas import dice_cochera
from jacaranda.normalizar.disposicion import norm_disposicion, norm_orientacion
from jacaranda.normalizar.obra import detect_obra_desc
from jacaranda.normalizar.precio import anticipo_plan, detect_anticipo
from jacaranda.normalizar.texto import intval, num, plain_text


def leer(source="zonaprop", det=None, **lst):
    """Un aviso normalizado, con lo que haga falta del listado."""
    base = {"title": "Departamento en venta", "price": 90000, "currency": "USD"}
    return normalize(source, {**base, **lst}, det, 1500)


class NumerosTest(unittest.TestCase):
    """Números, medidas y fechas sueltas."""

    def test_numeros(self):
        """Puntos de miles, comas decimales y lo que no es número."""
        casos = {
            "41 m2": 41,
            "1.250": 1250,
            "12,5": 12.5,
            "1.234,5": 1234.5,
            "USD 98.000.": 98000,
            "-3": -3,
            "consultar": None,
            None: None,
            True: None,
            float("nan"): None,
        }
        for texto, n in casos.items():
            self.assertEqual(num(texto), n, texto)
        self.assertEqual(intval("2,6"), 3)
        self.assertIsNone(intval("sin dato"))
        self.assertEqual((common.to_float("1,5"), common.to_float("x")), (1.5, None))
        self.assertEqual((common.miles(1234567), common.miles(None)), ("1.234.567", "0"))

    def test_orientacion_y_disposicion(self):
        """Las distintas formas de decir lo mismo."""
        for texto, o in {
            "Nor-Este": "NE",
            "sud oeste": "SO",
            "noreste": "NE",
            "SO": "SO",
            "S.E.": "SE",
            "Orientación oeste": "O",
            "interna": None,
            "": None,
        }.items():
            self.assertEqual(norm_orientacion(texto), o, texto)
        for texto, d in {
            "Contrafrente": "Contrafrente",
            "Al frente": "Frente",
            "a la calle": "Frente",
            "Interno": "Interno",
            "lateral": "Lateral",
            "otra": None,
            None: None,
        }.items():
            self.assertEqual(norm_disposicion(texto), d, texto)

    def test_antiguedad(self):
        """Años, el año de construcción, a estrenar y en obra."""
        with mock.patch.object(obra, "now_local", return_value=datetime(2026, 12, 1)):
            for texto, sale in {
                "30 años": (30, None),
                "1986": (40, None),
                "A estrenar": (0, None),
                "En pozo": (0, "En pozo"),
                "En construcción": (0, "En construcción"),
                "9999": (None, None),
                "sin dato": (None, None),
                None: (None, None),
            }.items():
                self.assertEqual(obra.parse_antiguedad(texto), sale, texto)


class TextosTest(unittest.TestCase):
    """Lo que se saca del título y la descripción."""

    def test_lo_que_niega_el_aviso(self):
        """La negación le gana a la mención; el portal, a todo."""
        n = leer(description="Luminoso 2 ambientes. No apto crédito. Sin balcón, sin cochera.")
        f = n["features"]
        self.assertEqual((f["apto_credito"], f["balcon"], f["cochera"]), (-1, -1, -1))
        self.assertEqual(f["luminoso"], 2)
        n = leer(description="No apto crédito.", features=["Características » Apto crédito"])
        self.assertEqual(n["features"]["apto_credito"], 1)

    def test_palabras_que_enganan(self):
        """Balcón francés, pileta de lavar y horno de barro."""
        n = leer(
            description="Balcón francés, pileta de lavar y horno de barro en el quincho.",
            features=["General » Cocheras: 0"],
        )
        for k in ("balcon", "pileta", "horno", "cochera"):
            self.assertNotIn(k, n["features"], k)
        self.assertEqual(n["features"]["quincho"], 2)

    def test_lo_que_es_del_salon(self):
        """El horno del SUM no es del departamento."""
        for texto, no in (
            (
                "SUM equipado con heladera, horno eléctrico, microondas, vajilla y mesas.",
                ["horno"],
            ),
            ("SUM súper equipado: cuenta con heladera, horno eléctrico y TV.", ["horno"]),
            ("S.U.M. totalmente equipado, con aire acondicionado y cocina.", ["aire"]),
            ("Amenities: SUM con terraza y parrilla, laundry con lavarropas.", ["terraza"]),
            ("Salón de usos múltiples (SUM) con patio y toilette.", ["patio", "toilette"]),
            ("Gimnasio con sauna y toilette. Coworking con jardín.", ["toilette", "jardin"]),
            ("Piscina, gym, sauna, sanitarios, vestidores.", ["vestidor"]),
            ("Dos ambientes con balcón terraza al frente.", ["terraza"]),
            ("Cocina con anafe y horno de microondas.", ["horno"]),
        ):
            f = leer(description=texto)["features"]
            for k in no:
                self.assertNotIn(k, f, texto)
        # lo del departamento sigue contando, aun en la misma frase
        for texto, si in (
            ("SUM con parrilla y cocina equipada con anafe y horno eléctrico.", "horno"),
            ("Edificio con SUM con parrilla, pileta. Cocina con horno.", "horno"),
            ("SUM equipado con horno. La unidad tiene cocina con horno a gas.", "horno"),
            ("SUM con pileta - toilette - balcón con parrilla.", "toilette"),
            ("Terraza propia con parrilla. SUM con terraza.", "terraza"),
            ("Laundry con lavarropas. Conexión para lavarropas en la cocina.", "lavarropas"),
        ):
            self.assertEqual(leer(description=texto)["features"].get(si), 2, texto)
        # el del SUM tampoco tapa que el departamento tiene solo anafe
        f = leer(description="Cocina con anafe eléctrico. SUM con heladera y horno.")["features"]
        self.assertEqual((f.get("solo_anafe"), f.get("horno")), (2, None))

    def test_terraza_patio_y_jardin(self):
        """Cuentan los del departamento, no los de todo el edificio."""
        propia = {
            "terraza": (
                "2 ambientes con terraza propia y parrilla.",
                "Bajas expensas. Terraza común. Terraza de uso exclusivo de 13 m².",
                "Living comedor, dos baños y terraza.",
            ),
            "patio": (
                "Hermoso monoambiente con patio.",
                "Dormitorio, baño completo, patio y lavadero.",
                "Cocina con salida a un patio.",
                "Planta baja: 30 m² cubiertos y 8 m² de patio.",
                "Monoambiente en planta baja con patio y amenities.",
            ),
            "jardin": ("Departamento en planta baja con jardín.",),
        }
        ajena = {
            "terraza": (
                "Edificio con terraza y encargado.",
                "El edificio tiene 7 pisos y cuenta con terraza equipada.",
                "Amenities: solárium, terraza, laundry.",
                "Amplio balcón terraza al frente.",
                "SUM en el piso 12, con terraza al aire libre.",
                "La unidad no posee balcón ni terraza propia.",
                "Parrilla en la terraza.",
                "Terraza verde con jacuzzi.",
            ),
            "patio": (
                "Edificio con patio de juegos.",
                "Dormitorio con vista a un patio interno.",
                "A una cuadra del patio de comidas.",
                "Patio en común con los vecinos.",
            ),
            "jardin": (
                "Balcón con vista al jardín.",
                "Dormitorios, jardín de invierno y lavadero.",
                "A pasos del Jardín Botánico.",
                "Ideal para armar un jardín.",
                "Patio con jardín vertical.",
                "Salón de juegos con expansión a jardín de uso exclusivo.",
                "Coworking con salida al jardín.",
                "Monoambiente con cochera y jardín. El edificio tiene un jardín de uso común.",
            ),
        }
        for clave, textos in propia.items():
            for texto in textos:
                self.assertEqual(leer(description=texto)["features"].get(clave), 2, texto)
        for clave, textos in ajena.items():
            rotulo = {"terraza": "Terraza", "patio": "Patio", "jardin": "Jardín"}[clave]
            for texto in textos:
                self.assertNotIn(clave, leer(description=texto)["features"], texto)
                # el casillero del portal era por eso
                n = leer(description=texto, features=[f"Ambientes » {rotulo}"])
                if "vista a un patio" not in texto:  # (puede ser el suyo)
                    self.assertNotIn(clave, n["features"], texto)
        # si el texto no la nombra (o no se sabe), vale el casillero
        for texto in ("Luminoso 2 ambientes.", "Algunas unidades con terraza privada."):
            n = leer(description=texto, features=["Ambientes » Terraza"])
            self.assertEqual(n["features"]["terraza"], 1, texto)

    def test_otras_unidades_del_edificio(self):
        """Lo que solo tienen las unidades más grandes no es de este."""
        texto = "Anafe en todas. Hornos eléctricos en unidades de 2 y 3 ambientes."
        uno, dos = (leer(ambientes=n, description=texto)["features"] for n in (1, 2))
        self.assertEqual((uno.get("horno"), uno.get("solo_anafe")), (None, 2))
        self.assertEqual((dos.get("horno"), dos.get("solo_anafe")), (2, None))
        texto = "Las unidades de 1 a 3 ambientes tienen toilette."
        self.assertEqual(leer(ambientes=2, description=texto)["features"].get("toilette"), 2)

    def test_reciclado(self):
        """El departamento entero, no la cocina ni la piscina."""
        for texto, v in (
            ("Departamento reciclado a nuevo.", 2),
            ("2 ambientes con cocina separada, reciclado a nuevo.", 2),
            ("Totalmente refaccionado, listo para entrar.", 2),
            ("Cocina y baño a nuevo.", 2),
            ("Se remodeló hace cinco años.", 2),
            ("La cocina fue renovada.", None),
            ("Baño completo reciclado.", None),
            ("Piscina con deck renovado.", None),
            ("Alquilado, con contrato recientemente renovado.", None),
            ("Cerca del renovado Patio de los Lecheros.", None),
            ("Instalación eléctrica a nuevo.", None),
            ("3 ambientes a reciclar.", -1),
            ("Ideal para refaccionar a tu gusto.", -1),
        ):
            self.assertEqual(leer(description=texto)["features"].get("reciclado"), v, texto)

    def test_aire_o_preinstalacion(self):
        """El casillero del portal dice aire; la descripción aclara."""
        aire = ["Servicios » Aire acondicionado"]
        for descripcion, equipo, pre in [
            ("Luminoso 2 ambientes.", 1, None),
            ("Preinstalación de aire acondicionado en living y dormitorio.", None, 2),
            ("Pre-instalación A/C. Pisos de porcelanato.", None, 2),
            ("Conexiones para aire acondicionado tipo split.", None, 2),
            ("Preinstalación de aire frío/calor.", None, 2),
            ("Split en el living y preinstalación de aire acondicionado en el dormitorio.", 1, 2),
            ("Preparado para disfrutar del aire libre.", 1, None),
        ]:
            f = leer(description=descripcion, features=aire)["features"]
            self.assertEqual((f.get("aire"), f.get("aire_pre")), (equipo, pre), descripcion)

    def test_menciones(self):
        """Una mención negada, opcional o del barrio no cuenta."""
        casos = {
            "accesible": {
                "Edificio apto para personas con movilidad reducida.": 2,
                "El inmueble no es accesible para personas con movilidad reducida.": -1,
                (
                    "Por ser antiguo, el edificio puede no contar con rampa para personas con "
                    "movilidad reducida, y no ser accesible para personas con discapacidad."
                ): None,
                "Es accesible para personas con discapacidades físicas.": 2,
                "No accesible para discapacitados.": -1,
                "Consulte las condiciones de accesibilidad para movilidad reducida.": None,
                "Grupo electrógeno: no. Acceso para personas con movilidad reducida.": 2,
            },
            "aire": {
                "Dos aires acondicionados frío/calor.": 2,
                "Preinstalación de aire acondicionado en todos los ambientes.": None,
                "Preparado para instalación de split.": None,
                "Preinstalación para split en el living. Aire acondicionado en el dormitorio.": 2,
                "Preinstalación y equipos split frío/calor en estar y dormitorio.": 2,
                "Aire acondicionado frío/calor. Preinstalación para lavarropas.": 2,
                "Aire acondicionado: preinstalación.": None,
                "Opcionales: provisión e instalación de equipo de aire acondicionado.": None,
                "No se encuentran incluidos en el precio los equipos de aire acondicionado.": None,
                "No tiene aire acondicionado.": -1,
                "No se incluyen en el precio: muebles, aires acondicionados ni estufas.": None,
                "Circuito especial para aire acondicionado.": None,
                "Aire acondicionado: instalación prevista para equipo split.": None,
            },
            "encargado": {
                "Encargado permanente con vivienda.": 2,
                "Portero eléctrico con visor.": None,
                "Edificio sin encargado, bajas expensas.": -1,
                "No cuenta con servicio de encargado.": -1,
                "Sin encargado: el departamento que era del portero se alquila.": -1,
                "El edificio cuenta con portería y dos ascensores.": 2,
                "Portería inteligente.": None,
            },
            "apto_credito": {
                "Es apta para crédito.": 2,
                "Sin deudas, apto crédito.": 2,
                "La unidad no es apta crédito hipotecario.": -1,
                "Apto crédito: no.": -1,
                "Apto crédito particular, no bancario.": -1,
            },
            "apto_profesional": {
                "Ideal para inversión, apto profesional.": 2,
                "No cuenta con cochera ni apto profesional.": -1,
                "Apto profesional: no confirmado.": None,
                "Es apta para uso profesional.": 2,
                "Admite mascotas y es apto crédito y profesional.": 2,
                "Atención de profesionales matriculados.": None,
            },
            "ascensor": {
                "Segundo piso x escalera.": -1,
                "Ideal para quien quiere evitar escaleras y ascensores.": None,
            },
            "seguridad": {
                "Edificio con vigilancia las 24 horas.": 2,
                "La zona cuenta con comercios y seguridad 24 hs.": None,
            },
            "vista_abierta": {
                "Balcón con vistas abiertas.": 2,
                "Vista totalmente abierta.": 2,
                "Terraza de uso común con vista panorámica.": None,
            },
            "amoblado": {
                "Monoambiente amoblado.": 2,
                "Posibilidad de venderlo amueblado.": 2,
                "Cocina amoblada con alacenas.": None,
                "Amoblado digitalmente como sugerencia.": None,
                "Se entrega sin muebles.": -1,
                "Fotos con y sin muebles.": None,
            },
            "cocina_separada": {
                "La cocina está separada.": 2,
                "La cocina es independiente.": 2,
                "Cocina completa separada.": 2,
                "Cocina y lavadero independientes.": 2,
                "Cocina integrada y lavadero independiente.": None,
            },
            "toilette": {
                "Baño completo y toilette.": 2,
                "2 baños (1 completo, 1 toillete).": 2,
                "Terraza equipada con parrilla y toilette.": None,
                "Revestimiento en baños, toilettes y exteriores.": None,
            },
            "dependencia": {
                "3 ambientes con dependencia.": 2,
                "A metros de Av. Independencia.": None,
            },
            "escritorio": {
                "Dos dormitorios y escritorio.": 2,
                "Ambiente ideal como dormitorio, escritorio o vestidor.": None,
                "Con cama, escritorio y mesa con dos sillas.": None,
            },
            "parrilla": {
                "Balcón con parrilla propia.": 2,
                "SUM con parrillero.": 2,
                "Patio apto parrilla.": None,
                "A metros de la parrilla Don Julio.": None,
                "Cocina con cuatro hornallas, horno y parrilla.": None,
            },
            "bicicletero": {
                "Espacio asignado para bicicletas.": 2,
                "Guardado para 38 bicicletas.": 2,
                "Espacio para guardado de bicicletas.": 2,
                "Guarda bicis.": 2,
                "Estaciones de bicis de la ciudad.": None,
            },
            "agua_caliente_central": {
                "El agua caliente es central.": 2,
                "Agua caliente por caldera central.": 2,
                "Agua caliente por termotanque. Zona central.": None,
            },
            "termotanque": {
                "Termotanque eléctrico.": 2,
                "Agua caliente central por termotanque de alta recuperación.": None,
            },
            "calefaccion": {
                "Living con estufa a gas.": 2,
                "Las expensas incluyen la calefacción del agua.": None,
                "Cochera fija: no calefacción: aire caliente.": 2,
            },
            "gimnasio": {
                "Amenities: gimnasio y pileta.": 2,
                "Cerca de supermercados, gimnasios y escuelas.": None,
                "A dos cuadras de un gimnasio.": None,
                "Próximamente gimnasio.": None,
            },
            "cancha": {
                "Cancha de paddle.": 2,
                "Vista a la cancha de Boca.": None,
            },
            "baulera": {
                "Posee una baulera propia y la posibilidad de usar la terraza.": 2,
                "Incluye baulera, un espacio adicional de guardado.": 2,
                "Un espacio que puede usarse como baulera.": None,
                "Con baulera en el subsuelo.": 2,
                "Baulera opcional.": None,
                "Bauleras disponibles por USD 2.000.": None,
                "Cochera: no. Baulera: no.": -1,
                "Dormitorio con placard y baulera superior.": None,
                "Edificio con cocheras, bauleras y local comercial.": None,
            },
            "sum": {
                "El edificio no cuenta con amenities, laundry, SUM ni pileta.": -1,
                "Sin expensas altas y con SUM.": 2,
            },
            "terraza": {
                "Terraza propia de 20 m².": 2,
                "El edificio cuenta con terraza de uso común.": None,
            },
            "gas": {
                "Servicios: agua corriente, cloacas, electricidad, gas, pavimento.": 2,
                "Dueño directo, sin gastos de escribanía.": None,
                "Edificio sin gas.": -1,
                "Cocina a gas de 4 hornallas.": 2,
                "Edificio totalmente eléctrico.": -1,
            },
            "financiacion": {
                "Dueño financia el 50%.": 2,
                "No se financia.": -1,
                "Apto crédito, lo que facilita su financiación.": None,
                "Financiación hipotecaria a través de Lendar.": None,
            },
            "luminoso": {"Se divide sin perder luminosidad.": 2, "No es luminoso.": -1},
            "vestidor": {"Dormitorio con vestidor.": 2, "Ideal para vestidor.": None},
            "lavarropas": {
                "Conexión para lavarropas.": 2,
                "Laundry con lavarropas.": None,
                "Laundry, gimnasio, las unidades cuentan con conexión para lavarropas.": 2,
            },
            "mascotas": {
                "Mascotas: sí.": 2,
                "Con pet spa.": None,
                "Acepta mascota.": 2,
                "El edificio permite la tenencia de mascotas.": 2,
                "Es apta para mascotas.": 2,
                "Apto crédito y mascotas.": 2,
                "Patio ideal para plantas y mascotas.": None,
            },
        }
        for clave, textos in casos.items():
            for texto, v in textos.items():
                self.assertEqual(leer(description=texto)["features"].get(clave), v, texto)

    def test_rotulos(self):
        """Lo que carga el portal, sin confundir unas con otras."""
        for rotulo, si, no in (
            ("Living", None, "living_comedor"),
            ("Living comedor", "living_comedor", None),
            ("Desayunador", None, "comedor_diario"),
            ("Encargado / Vigilancia", "encargado", "seguridad"),
            ("Portero eléctrico", None, "encargado"),
            ("Vigilancia", "seguridad", "encargado"),
            ("Línea telefónica", "telefono", None),
        ):
            f = leer(features=[f"General » {rotulo}"])["features"]
            if si:
                self.assertEqual(f.get(si), 1, rotulo)
            self.assertNotIn(no, f, rotulo)

    def test_pileta(self):
        """La de la cocina y la de lavar no son la del edificio."""
        for texto in (
            "Las piletas serán de acero inoxidable, con grifería monocomando.",
            "Pileta en acero inoxidable marca Mi Pileta o similar.",
            "Lavadero con pileta y conexión para lavarropas.",
            "Balcón con pileta y descarga para lavarropas.",
            "Patio con piletas de lavado y espacio para tender.",
            "Anafe, pileta Johnson y horno.",
        ):
            if "horno" in texto:
                self.assertEqual(leer(description=texto)["features"].get("horno"), 2, texto)
            self.assertNotIn("pileta", leer(description=texto)["features"], texto)
        for texto in (
            "Amenities: pileta, lavadero y solárium.",
            "Terraza con pileta y espacio para asado.",
            "Pileta de 25 metros. Las piletas de la cocina son de acero inoxidable.",
        ):
            self.assertEqual(leer(description=texto)["features"].get("pileta"), 2, texto)

    def test_cochera(self):
        """La incluida cuenta; la que se vende aparte, no."""
        con = leer(description="2 ambientes con cochera fija en el edificio.")
        self.assertEqual((con["features"]["cochera"], con["cocheras"]), (2, None))
        aparte = leer(description="Impecable y cochera opcional por separado.")
        self.assertNotIn("cochera", aparte["features"])
        self.assertEqual(leer(cocheras=1)["features"]["cochera"], 1)
        # el portal dice 1, pero el aviso aclara que se paga aparte
        n = leer(cocheras=1, description="Cochera opcional: USD 20.000.")
        self.assertEqual((n["cocheras"], n["features"].get("cochera")), (None, None))
        # las 30 del edificio
        n = leer(cocheras=30, description="Edificio con pileta.")
        self.assertEqual((n["cocheras"], n["features"].get("cochera")), (None, None))
        for texto, v in (
            ("El valor incluye 1 cochera en el edificio.", 1),
            ("Se vende con cochera, un valor agregado.", 1),
            ("Cocheras no incluidas en el precio.", 0),
            ("Se vende con o sin cochera.", 0),
            ("Posibilidad de alquilar cochera en el edificio.", 0),
            ("No posee cochera, pero la zona ofrece opciones.", -1),
            ("Cámaras en palieres y cocheras.", None),
            ("El edificio cuenta con cochera de cortesía.", None),
            ("Cochera fija: no. Balcón terraza: sí.", -1),
            ("Opcional:\n- Cochera cubierta.", 0),
        ):
            self.assertEqual(dice_cochera(common.fold(texto)), v, texto)

    def test_reservado(self):
        """Si lo dice con todas las letras al empezar."""
        for texto, v in (
            ("Atención: esta oferta se encuentra reservada. 2 ambientes.", "Reservado"),
            ("--Propiedad vendida-- 2 ambientes con balcón", "Vendido"),
            ("Living con espacio reservado para el lavarropas.", None),
        ):
            self.assertEqual(leer(description=texto)["estado_venta"], v, texto)

    def test_piso_y_departamento(self):
        """Para distinguir los avisos de un mismo edificio."""
        for datos, v in (
            ({"description": 'A ESTRENAR\nPISO 3° "B" – FRENTE\n• Piso 3°\n• Depto "B"'}, "3° B"),
            ({"description": "Ubicado en un séptimo piso. Laundry en PB."}, "7°"),
            ({"address": 'Álvarez Thomas 800 "1°D"'}, "1° D"),
            ({"title": "Depto en PB al frente"}, "PB"),
            ({"description": "Edificio de 7º pisos."}, None),
            ({"description": "Piso 4 ambientes en Recoleta."}, None),
            ({"description": "Quedan el 4° y 5° piso."}, None),
            ({"description": "Piso 2 A y piso 3 C disponibles."}, None),
        ):
            self.assertEqual(leer(**datos)["unidad"], v, datos)

    def test_tipo(self):
        """Dúplex, loft, PH… del portal, el título o la descripción."""
        for datos, tipo in (
            ({"title": "Dúplex 3 ambientes"}, "Dúplex"),
            ({"title": "Loft en Palermo"}, "Loft"),
            ({"title": "Piso exclusivo"}, "Piso"),
            ({"title": "Depto en 5º piso"}, "Estándar"),
            ({"title": "Tipo casa PH"}, "PH"),
            ({"title": "Piso 12 con balcón"}, "Estándar"),
            ({"title": "Piso alto, luminoso"}, "Estándar"),
            ({"description": "Unidades de 1 y 2 ambientes y dúplex con terraza."}, "Estándar"),
            ({"description": "Hermoso semi piso de categoría"}, "Semipiso"),
            ({"ambientes": 1}, "Monoambiente"),
        ):
            self.assertEqual(leer(**datos)["subtipo"], tipo, datos)
        self.assertEqual(obra.detect_subtipo("Penthouse", "", "", 3), "Penthouse")

    def test_ambientes_del_texto(self):
        """El título primero; no cuenta una lista de unidades."""
        self.assertEqual(leer(title="Venta 3 amb. Caballito")["ambientes"], 3)
        self.assertEqual(leer(title="Monoambiente divisible")["ambientes"], 1)
        self.assertEqual(leer(description="Hermoso 4 ambientes al frente.")["ambientes"], 4)
        varias = "Edificio con departamentos de 1, 2 o 3 ambientes."
        self.assertIsNone(leer(description=varias)["ambientes"])
        self.assertIsNone(leer(ambientes=40)["ambientes"])

    def test_ambientes_mal_cargados(self):
        """El título manda, si la descripción no apoya al portal."""

        def dos(titulo, texto="", ambientes=1):
            return leer(title=titulo, description=texto, ambientes=ambientes)["ambientes"]

        self.assertEqual(dos("Departamento 2 ambientes con balcón"), 2)
        self.assertEqual(dos("Monoambiente divisible", ambientes=2), 1)
        self.assertEqual(dos("Venta en Palermo", "Hermoso tres ambientes al frente"), 3)
        # la descripción le da la razón al portal
        self.assertEqual(dos("Depto 3 amb", "Dos ambientes al frente", 2), 2)
        # no se sabe: queda el del portal
        self.assertEqual(dos("1 ambiente y medio", ambientes=2), 2)
        self.assertEqual(dos("Monoambientes, 2 y 3 ambientes en pozo", ambientes=2), 2)
        # un número que no puede ser
        self.assertIsNone(leer(ambientes=13, sup_cubierta=43)["ambientes"])

    def test_medidas_y_expensas_del_texto(self):
        """Lo que falta o se contradice, de la descripción."""
        x = leer(sup_cubierta=30, description="35 m2 totales, 30 m2 cubiertos")
        self.assertEqual((x["sup_cubierta"], x["sup_total"]), (30, 35))
        x = leer(sup_cubierta=35, sup_total=35, description="Total 35 m², cubierta: 30 m²")
        self.assertEqual((x["sup_cubierta"], x["sup_total"]), (30, 35))
        # dos medidas distintas: no se sabe de cuál habla
        x = leer(sup_cubierta=30, description="Unidades de 40 m2 totales y 52 m2 totales")
        self.assertIsNone(x["sup_total"])
        for texto, pesos in {
            "Expensas $ 98.500": 98500,
            "Expensas aproximadas: $120000 por mes": 120000,
            "Expensas $ 45.000, marzo 2023": None,
            "Expensas $ 4.000 por m2": None,
            "Expensas de cochera $ 35.000": None,
        }.items():
            self.assertEqual(leer(description=texto)["expensas_ars"], pesos, texto)

    def test_a_estrenar_que_no_es(self):
        """Los años en 0 que quedan si nadie los carga."""
        with mock.patch.object(obra, "now_local", return_value=datetime(2026, 12, 1)):
            for texto, anios in {
                "Excelente a estrenar, 30 años de garantía": 0,
                "Edificio de 40 años, muy luminoso": 40,
                "Construido en 1986": 40,
                "Reciclado a nuevo, vista abierta": None,
                "Muy luminoso, con balcón": 0,
                "Edificio con gimnasio renovado. Entrega en marzo": 0,
            }.items():
                x = leer(description=texto, antiguedad_raw="A estrenar")
                self.assertEqual(x["antiguedad"], anios, texto)

    def test_disposicion_y_orientacion_del_texto(self):
        """Si el portal no las trae, salen de la descripción."""
        n = leer(description="Al contrafrente, orientación: noreste. Muy silencioso.")
        self.assertEqual((n["disposicion"], n["disposicion_desc"]), ("Contrafrente", True))
        self.assertEqual(n["orientacion"], "NE")
        self.assertEqual(leer(description="Frente a la calle.")["disposicion"], "Frente")
        self.assertEqual(leer(description="Departamento interno.")["disposicion"], "Interno")
        for texto in (
            "Con salida a patio interno.",
            "Unidades al frente y contrafrente.",
            "Placares con frente integral.",
        ):
            self.assertIsNone(leer(description=texto)["disposicion"], texto)

    def test_el_texto_corrige_al_portal(self):
        """Dos unidades del mismo edificio, cargadas igual."""
        campos = {"disposicion": "Contrafrente", "orientacion": "Norte"}
        n = leer(description='PISO 3° "B" – FRENTE – ORIENTACIÓN NOROESTE', **campos)
        self.assertEqual((n["disposicion"], n["orientacion"]), ("Frente", "NO"))
        n = leer(description='PISO 4° "B" – CONTRAFRENTE – ORIENTACIÓN NORESTE', **campos)
        self.assertEqual((n["disposicion"], n["orientacion"]), ("Contrafrente", "NE"))
        # si el texto no es claro, queda lo del portal
        n = leer(description="Living al frente y dormitorio al contrafrente.", **campos)
        self.assertEqual((n["disposicion"], n["orientacion"]), ("Contrafrente", "N"))
        dos = "Orientación norte. Otra unidad: orientación sur."
        self.assertEqual(leer(description=dos, orientacion="Este")["orientacion"], "E")
        self.assertEqual(leer(description=dos)["orientacion"], "N")  # (sin nada, la primera)
        # "interno", pero también habla del frente y del contrafrente
        texto = "Living al frente y dormitorio al contrafrente. Departamento interno."
        self.assertIsNone(leer(description=texto)["disposicion"])

    def test_antiguedad_del_texto(self):
        """Años de antigüedad o "a estrenar"."""
        n = leer(description="Edificio de 35 años de antigüedad.")
        self.assertEqual((n["antiguedad"], n["antiguedad_desc"]), (35, True))
        self.assertEqual(leer(description="Antigüedad: 12 años.")["antiguedad"], 12)
        self.assertEqual(leer(title="2 amb a estrenar")["antiguedad"], 0)
        # "cocina a estrenar" no es el departamento
        self.assertIsNone(leer(description="Reciclado, cocina a estrenar.")["antiguedad"])

    def test_obra_y_posesion(self):
        """En pozo o en construcción, y para cuándo."""
        n = leer(description="Emprendimiento en pozo. Entrega diciembre 2028.")
        self.assertEqual((n["estado_obra"], n["posesion"]), ("En pozo", "Diciembre 2028"))
        self.assertTrue(n["entrega_futura"])
        n = leer(title="Edificio en construcción", flags=["Posesión marzo de 2027"])
        self.assertEqual((n["estado_obra"], n["posesion"]), ("En construcción", "Marzo 2027"))
        # una aclaración que algunas ponen en todos sus avisos
        legal = "En el caso de tratarse de un inmueble en construcción, consultar."
        self.assertEqual(leer(description=legal)["estado_obra"], "Terminado")
        self.assertEqual(
            leer(description="En construcción finalizada en 2020.")["estado_obra"], "Terminado"
        )

    def test_fecha_de_entrega(self):
        """Cómo dicen para cuándo es (de un período, el fin)."""
        for texto, cuando in {
            "Entrega aprox. marzo 2028": "Marzo 2028",
            "Entrega 07/2028": "Julio 2028",
            "Posesión 31/12/28.": "Diciembre 2028",
            "Finalización al día del 01/27": "Enero 2027",
            "Entrega estimada Marzo-Abril de 2027": "Abril 2027",
            "Entrega: 3º trimestre 2027": "Septiembre 2027",
            "Entrega 1er. semestre 2029": "Junio 2029",
            "Fin de obra mediados 2027": "Junio 2027",
            "Finalización prevista para fines de 2027": "Diciembre 2027",
            "Entrega dic. 2027, renta hasta 2029": "Diciembre 2027",
            "Entrega 2027. Fecha de posesión: marzo 2027": "Marzo 2027",
            "Entrega en 2029": "2029",
            "Entrega: 24/26 meses": None,
            "Inicio de obra: septiembre 2026": None,
            "30 % a la entrega y cuotas hasta marzo 2029": None,
        }.items():
            n = leer(title="Departamento en construcción", description=texto)
            self.assertEqual(n["posesion"], cuando, texto)
        # uno terminado no tiene; un "a estrenar" con una entrega, sí
        self.assertIsNone(leer(antiguedad_raw="10 años", description="Entrega 2030")["posesion"])
        anio = datetime.now().year + 2
        n = leer(title="2 amb a estrenar", description=f"Entrega estimada: marzo {anio}")
        self.assertEqual((n["estado_obra"], n["posesion"]), ("Terminado", f"Marzo {anio}"))

    def test_un_anio_que_no_se_entrego(self):
        """Con «1 año» o sin dato, avisa si da una entrega futura."""
        anio = datetime.now().year + 2
        entrega = f"Monoambientes con balcón.\nENTREGA: JULIO {anio}\nCalidad premium"
        for edad in ({"antiguedad_raw": "1 año"}, {}):
            n = leer(description=entrega, **edad)
            self.assertEqual(n["obra_desc"], f"Entrega: julio {anio}")
            self.assertTrue(n["entrega_futura"])
        # sin una fecha no alcanza: puede ser cómo se financia un usado
        n = leer(description="Saldo en cuotas ajustadas por CAC", antiguedad_raw="1 año")
        self.assertEqual((n["obra_desc"], n["entrega_futura"]), (None, False))
        self.assertIsNone(leer(description=entrega, antiguedad_raw="10 años")["obra_desc"])

    def test_no_es_un_departamento(self):
        """Oficinas y locales listados entre los departamentos."""
        for titulo, que in {
            "Venta oficina en Microcentro": "oficina",
            "Local a la calle": "local",
            "Consultorio 25 m2": "consultorio",
            "Departamento u oficina 2 ambientes": None,
            "Oficina o vivienda": None,
            "Departamento en venta, ideal consultorio": None,
        }.items():
            self.assertEqual(leer(title=titulo)["otra_cosa"], que, titulo)

    def test_vendido_y_reservado(self):
        """No cuentan el Senado ni «80 % vendido»."""
        for datos, estado in (
            ({"title": "VENDIDO 2 ambientes"}, "Vendido"),
            ({"title": "Señado - 3 amb"}, "Reservado"),
            ({"description": "RESERVADO!! Lindo depto"}, "Reservado"),
            ({"reserved": True}, "Reservado"),
            ({"title": "A metros del Senado"}, None),
            ({"title": "Edificio 80 % vendido"}, None),
        ):
            self.assertEqual(leer(**datos)["estado_venta"], estado, datos)
        self.assertTrue(leer(title="Se alquila 2 ambientes")["alquiler"])

    def test_entrega_futura(self):
        """Todavía no está terminado: lo dice la descripción."""
        aviso = {"source": "argenprop", "id": "1", "price": 74900, "currency": "USD"}
        aviso.update(title="Monoambiente en Palermo financiado", ambientes=1)
        aviso["description"] = "Nuevo desarrollo en Palermo. Entrega 2029. Smile Córdoba"
        self.assertTrue(normalize("argenprop", aviso, {})["entrega_futura"])
        aviso["description"] = "Monoambiente a estrenar con renta opcional. Muy luminoso."
        self.assertFalse(normalize("argenprop", aviso, {})["entrega_futura"])

    def test_estrenar_que_es_pozo(self):
        """Pozo, obra o entrega futura; no lo ya entregado."""
        ahora = datetime(2026, 12, 8)

        def obra(texto):
            return detect_obra_desc(texto, fold(texto), "", now=ahora)

        self.assertTrue(obra("Fecha de inicio de la obra mayo del 2027"))
        self.assertTrue(obra("Venta - monoambiente con balcón - pozo - Palermo"))
        self.assertTrue(obra("Saldo en 30 cuotas en pesos ajustables por índice CAC"))
        self.assertTrue(obra("Próximo a entregarse, junio 2027"))
        self.assertIsNone(obra("Entrega inmediata. Saldo en 12 cuotas ajustadas por CAC"))
        self.assertIsNone(obra("Edificio en obra con entrega en enero 2026"))
        self.assertIsNone(obra("Living luminoso con pozo de aire y luz"))
        # la aclaración legal que algunas inmobiliarias ponen en todos
        self.assertIsNone(
            obra("En el caso de tratarse de un inmueble en construcción, la fecha de entrega")
        )

    def test_descripcion_en_html(self):
        """Sin etiquetas, con los saltos y sin el botón "Ver datos"."""
        html = (
            "<p>URBA <b>ZAPIOLA</b></p><div>Estado: EN POZO<div>Entrega: 2028</div>"
            "<div><br></div></div><p>Expensas&nbsp; $<span class='descripcionDatos"
            "Anunciante'><button href='#'>Ver datos</button></span>aprox.</p>"
        )
        self.assertEqual(
            plain_text(html),
            "URBA ZAPIOLA\nEstado: EN POZO\nEntrega: 2028\n\nExpensas $[dato oculto] aprox.",
        )
        self.assertEqual(plain_text("Sup. < 50 m² y > 30"), "Sup. < 50 m² y > 30")
        self.assertEqual(plain_text("Oficina: Ver datos"), "Oficina: [dato oculto]")


class PreciosTest(unittest.TestCase):
    """Precios en pesos, dudosos, expensas y superficies."""

    def test_moneda(self):
        """Pesos de verdad, dólares mal cargados y sin precio."""
        pesos = leer(price=150_000_000, currency="ARS")
        self.assertEqual((pesos["price_usd"], pesos["moneda"]), (100000, "pesos"))
        dudoso = leer(price=95000, currency="$")
        self.assertEqual((dudoso["price_usd"], dudoso["moneda"]), (95000, "dudosa"))
        self.assertIsNone(leer(price=1)["price_usd"])  # "consultar precio"

    def test_expensas_y_superficies(self):
        """Los rellenos no valen; total y cubierta, en su orden."""
        self.assertIsNone(leer(expensas=1)["expensas_ars"])
        self.assertEqual(leer(expensas=85000, expensas_currency="$")["expensas_ars"], 85000)
        self.assertIsNone(leer(expensas=100, expensas_currency="USD")["expensas_ars"])
        n = leer(sup_total=40, sup_cubierta=50)
        self.assertEqual((n["sup_total"], n["sup_cubierta"]), (50, 40))
        self.assertIsNone(leer(sup_total=3)["sup_total"])
        # 10 m² justos es un dato de relleno, no la superficie cubierta
        n = leer(sup_total=10, sup_cubierta=36)
        self.assertEqual((n["sup_total"], n["sup_cubierta"]), (None, 36))

    def test_anticipo_con_valor_total(self):
        """Toma el total, no el "valor final" de otro renglón."""
        texto = fold(
            "Valor total con cochera descubierta es de U$S 163.000\n"
            "Gastos de escrituración 7 % del valor final\n"
            "FINANCIACION; ANTICIPO 55.000 U$S +CUOTAS AJUSTABLES AL CAC"
        )
        self.assertEqual(detect_anticipo(55000, texto), (163000, False))
        # el precio publicado es el total
        self.assertIsNone(detect_anticipo(163000, texto))
        ingreso = fold(
            "Ingreso con 15.000 dólares y el saldo en hasta 150 cuotas de 1.000 dólares"
        )
        self.assertEqual(detect_anticipo(15000, ingreso), (165000, True))
        valor = fold("Empezá a pagar en 2027. Valor de la unidad: USD 95.946. Reserva: USD 10.000")
        self.assertIsNone(detect_anticipo(95946, valor))
        # el precio publicado es el anticipo y no dice el total
        cuotas = fold("--VALOR DE ANTICIPO PUBLICADO + 84 CUOTAS FIJAS EN DOLARES--")
        self.assertEqual(detect_anticipo(95000, cuotas)[0], 0)

    def test_que_monto_es_el_anticipo(self):
        """El que está pegado a la palabra (y no el saldo)."""
        casos = [
            ("Anticipo de USD 30.000 y saldo en cuotas", 30000, (0, False)),
            ("Anticipo 30%: USD 30.000 a la firma", 30000, (100000, True)),
            ("Se toma USD 30.000 de anticipo", 30000, (0, False)),
            ("USD 30.000 como adelanto, resto a convenir", 30000, (0, False)),
            # el precio publicado es el saldo o el total, no el anticipo
            ("Anticipo a convenir y saldo de USD 30.000", 30000, None),
            ("Anticipo USD 10.000. Total USD 30.000", 30000, None),
            ("Anticipo USD 10.000", 30000, None),
        ]
        for texto, precio, espera in casos:
            self.assertEqual(detect_anticipo(precio, fold(texto)), espera, texto)

    def test_anticipo_mas_cuotas(self):
        """El precio + N cuotas: es el anticipo, aunque no lo diga."""
        # Ceretti 3153 (Argenprop y Mercado Libre; Zonaprop lista además
        # otras dos unidades más grandes)
        texto = fold(
            "CERETTI 3153 UF 7 - A ESTRENAR\n"
            "* 1° UF 7 - u$s 220.000 - 4 amb - 74 m² con 2 baños, balcón aterrazado\n"
            "* 2° UF 9 - u$s 260.000 - 3 amb - 147 m² con terraza propia\n"
            "FINANCIACION:\n"
            "Opc. 1 u$s 110.000 + 24 cuotas de u$s 5.400 o 36 cuotas de u$s 3.800\n"
            "Opc. 2 u$s 140.000 + 24 cuotas de u$s 4.100 o 36 cuotas de u$s 3.300"
        )
        # el precio de la unidad, en el renglón con su superficie
        self.assertEqual(detect_anticipo(110000, texto, (74, 68)), (220000, False))
        # sin la superficie, la opción más barata de las cuotas de ese
        # renglón (no las de la opción 2)
        self.assertEqual(detect_anticipo(110000, texto), (239600, True))
        self.assertEqual(anticipo_plan(110000, texto), "24 cuotas de USD 5.400")
        precio = fold("Precio: USD 110.000 + 24 cuotas de USD 5.400")
        self.assertEqual(detect_anticipo(110000, precio), (239600, True))
        # el precio publicado es el de contado
        contado = fold("Contado USD 110.000 o financiado USD 60.000 + 24 cuotas de USD 2.500")
        self.assertIsNone(detect_anticipo(110000, contado))
        self.assertIsNone(detect_anticipo(110000, fold("Precio USD 110.000 + expensas")))

    def test_anticipo_cuotas_que_suman_mucho(self):
        """Las cuotas suman más del doble: lo publicado es anticipo."""
        # Libertad 3300, Florida: publica USD 70.000
        texto = fold(
            "FECHA DE ENTREGA Y PÓSESION MARZO DEL 2026\n"
            "FORMA DE PAGO: 160 CUOTAS DE 1650 DOLAES( LAS QUE SEAN ANTES DE LA POSESION "
            "SERAN CUOTAS PURAS DE 1350 DOLARES)\n"
            "GASTOS DE ESCRITURA ; 16.000 DOLARES QUE SE PAGAN LA MITAD A LA POSESION"
        )
        self.assertEqual(detect_anticipo(70000, texto), (334000, True))
        self.assertEqual(anticipo_plan(70000, texto), "160 cuotas de USD 1.650")
        # financiado al lado del contado (no llega al doble): precio
        alt = fold("Contado USD 70.000. También en 60 cuotas de USD 1.500")
        self.assertIsNone(detect_anticipo(70000, alt))


class PortalesTest(unittest.TestCase):
    """Lo propio de cada portal."""

    def test_argenprop(self):
        """Los datos de la ficha, con sus nombres, y el partido."""
        det = {
            "sections": {
                "Características": ["Orientación: Norte", "Cant. Baños: 2", "Expensas: $90.000"],
                "Servicios": ["Gas natural"],
                "Superficie": ["Sup. cubierta: 55 m²", "Tipo de unidad: Dúplex"],
            },
            "main": [
                {"t": "20 años", "title": "Antigüedad"},
                {"t": "Frente", "title": "Disposición"},
                {"t": "1", "title": "Cocheras"},
                {"t": "", "title": "Balcón"},
            ],
            "crumbs": ["Inicio", "Buenos Aires", "Partido de San Isidro", "Martínez", "Título"],
            "lat": -34.49,
            "lng": -58.5,
        }
        n = leer("argenprop", det, address="Alvear 200, Martínez, San Isidro")
        self.assertEqual((n["barrio"], n["zona"]), ("San Isidro", "Martínez"))
        # en la tarjeta del listado, la que no trae la ficha
        tarjeta = {"card_features": ["Contrafrente", "2 dorm."]}
        self.assertEqual(leer("argenprop", {}, **tarjeta)["disposicion"], "Contrafrente")
        self.assertEqual((n["orientacion"], n["disposicion"]), ("N", "Frente"))
        self.assertEqual((n["banos"], n["cocheras"], n["antiguedad"]), (2, 1, 20))
        self.assertEqual((n["expensas_ars"], n["sup_cubierta"]), (90000, 55))
        self.assertEqual((n["subtipo"], n["address"]), ("Dúplex", "Alvear 200"))
        self.assertEqual((n["features"]["balcon"], n["features"]["gas"]), (1, 1))

    def test_argenprop_en_pozo(self):
        """En pozo, aunque la misma ficha diga "A estrenar"."""

        def obra(antiguedad="A estrenar", arriba="En pozo", etapa=None, **tarjeta):
            det = {
                "sections": {"Datos básicos": [f"Antiguedad: {antiguedad}", "Estado: Excelente"]},
                "main": [{"t": arriba, "title": "Antiguedad"}],
                "etapa": etapa,
            }
            n = leer("argenprop", det, **tarjeta)
            return n["antiguedad"], n["estado_obra"], n["posesion"], n["entrega_futura"]

        pozo = {"card_features": ["52 m² cubie.", "En pozo"]}
        self.assertEqual(
            obra(etapa="En pozo | Enero 2029", **pozo), (0, "En pozo", "Enero 2029", True)
        )
        self.assertEqual(obra("-2", **pozo), (0, "En pozo", None, True))
        self.assertEqual(obra("1", "En construcción")[:2], (0, "En construcción"))
        # la tarjeta es más nueva que la ficha: ya se terminó
        self.assertEqual(
            obra(etapa="En pozo | Marzo 2026", antiguedad_raw="A estrenar"),
            (0, "Terminado", None, False),
        )
        self.assertEqual(obra("12", "12 años")[:2], (12, "Terminado"))

    def test_cabaprop(self):
        """La ficha completa; un 0 en antigüedad es sin cargar."""
        det = {
            "antiquity": 0,
            "toilettes": 1,
            "surfaces": {"total": 60, "covered": 52},
            "extras": ["Parrilla"],
            "extraGroups": [{"title": "Vista", "items": ["Contrafrente"]}],
            "aptCredito": True,
            "aptProfesional": True,
            "aptMascota": True,
            "accessible": True,
        }
        n = leer("cabaprop", det, cp_barrio_id=47)
        self.assertEqual((n["barrio"], n["disposicion"]), ("Palermo", "Contrafrente"))
        self.assertEqual((n["sup_total"], n["sup_cubierta"]), (60, 52))
        self.assertIsNone(n["antiguedad"])
        for k in ("apto_credito", "apto_profesional", "mascotas", "accesible", "parrilla"):
            self.assertEqual(n["features"][k], 1, k)
        nuevo = leer("cabaprop", {"antiquity": 0}, title="2 ambientes a estrenar")
        self.assertEqual(nuevo["antiguedad"], 0)

    def test_mercadolibre(self):
        """La Ciudad y el Gran Buenos Aires, con los de la ficha."""
        det = {
            "features": ["Pileta"],
            "specs": {
                "Expensas": "120000 ARS",
                "Antigüedad": "15 años",
                "Disposición": "Contrafrente",
                "Cocheras": "0",
                "Superficie total": "50 m²",
            },
            "address": "Maipú 200, Florida, Vicente López",
        }
        zona = ["Maipú 200", "Florida", "Vicente López", "Bs.As. G.B.A. Norte"]
        n = leer("mercadolibre", det, ml_loc=zona, ambientes=2, dormitorios=0)
        self.assertEqual((n["barrio"], n["zona"]), ("Vicente López", "Florida"))
        self.assertEqual((n["address"], n["cocheras"]), ("Maipú 200", None))
        self.assertEqual((n["expensas_ars"], n["antiguedad"]), (120000, 15))
        self.assertEqual((n["sup_total"], n["dormitorios"]), (50, None))
        self.assertEqual(n["features"]["pileta"], 1)
        # en el lugar de la localidad, cualquier otra cosa
        zona[1] = "Entre Yrigoyen e Italia"
        n = leer("mercadolibre", det, ml_loc=zona)
        self.assertEqual((n["barrio"], n["zona"]), ("Vicente López", "Vicente López"))
        # la Ciudad
        n = leer(
            "mercadolibre",
            {"address": "Gorriti  4000, Capital Federal"},
            ml_loc=["Gorriti 4000", "Palermo", "Capital Federal"],
            ml_barrio="Palermo",
        )
        self.assertEqual((n["barrio"], n["address"]), ("Palermo", "Gorriti 4000"))


DOLAR = 1450


def de_prueba(uid, ficha=True, **cambios):
    """El aviso normalizado, con cambios en el listado."""
    a = AVISOS[uid]
    return normalize(a["source"], {**a["list"], **cambios}, ficha and a["detail"], DOLAR)


class AvisosDePruebaTest(unittest.TestCase):
    """Un aviso entero de cada portal (tests/datos/avisos.json)."""

    def test_zonaprop(self):
        """Ficha completa: ubicación exacta, orientación y expensas."""
        n = de_prueba("zo:59428722")
        self.assertEqual(n["address"], "Combate de Los Pozos 700")
        self.assertEqual((n["barrio"], n["zona"]), ("Balvanera", "Congreso"))
        self.assertEqual((n["price_usd"], n["expensas_ars"]), (69900, 176000))
        self.assertEqual((n["ambientes"], n["dormitorios"], n["banos"]), (2, 1, 1))
        self.assertEqual((n["sup_cubierta"], n["sup_total"]), (39, 49))
        self.assertEqual((n["disposicion"], n["orientacion"]), ("Interno", "E"))
        self.assertIsNotNone(n["lat"])
        self.assertTrue(n["features"]["lavadero"])

    def test_argenprop(self):
        """La dirección con el piso, y el punto de la ficha."""
        n = de_prueba("ar:20436126")
        self.assertEqual(n["address"], "Avenida Entre Ríos 700, Piso 3")
        self.assertEqual(
            (n["barrio"], n["price_usd"], n["expensas_ars"]), ("Balvanera", 68000, 65000)
        )
        self.assertEqual((n["ambientes"], n["dormitorios"], n["sup_cubierta"]), (2, 1, 37))
        self.assertIsNotNone(n["lat"])

    def test_cabaprop(self):
        """Solo listado (sin ficha): 0 baños es un dato sin cargar."""
        n = de_prueba("ca:6aa315a33e6a16a1804ba38d")
        self.assertEqual((n["address"], n["barrio"]), ("ENTRE RIOS 700", "Balvanera"))
        self.assertEqual((n["price_usd"], n["ambientes"], n["dormitorios"]), (68000, 2, 1))
        self.assertIsNone(n["banos"])
        self.assertIsNone(n["lat"])

    def test_mercadolibre(self):
        """Solo listado: barrio y zona del portal."""
        n = de_prueba("me:MLA1847954027")
        self.assertEqual((n["barrio"], n["zona"]), ("Balvanera", "Congreso"))
        self.assertEqual((n["price_usd"], n["ambientes"], n["sup_cubierta"]), (69900, 2, 39))

    def test_fotos(self):
        """Las de la ficha primero y las del listado después.

        En los cuatro portales, sin repetir: si falta alguna, la
        página muestra menos fotos y nada más lo dice.
        """
        for uid, cuantas in (
            ("zo:59428722", 2),
            ("ar:20436126", 5),
            ("ca:6aa315a33e6a16a1804ba38d", 2),
            ("me:MLA1847954027", 1),
        ):
            self.assertEqual(len(de_prueba(uid)["photos"]), cuantas, uid)
        a = AVISOS["zo:59428722"]
        lista, ficha = {**a["list"], "photos": ["b", "a", None]}, {**a["detail"]}
        ficha["photos"] = ficha["gallery"] = ["c", "a"]
        self.assertEqual(normalize("zonaprop", lista, ficha, DOLAR)["photos"], ["c", "a", "b"])

    def test_precio_en_pesos(self):
        """Un precio en pesos se pasa a dólares con el dólar del día."""
        n = de_prueba("ar:20436126", price=98_600_000, currency="ARS")
        self.assertEqual(n["price_usd"], 68000)

    def test_datos_sin_cargar(self):
        """Un 0 que es un dato sin cargar (baños, ambientes…)."""
        n = de_prueba("ca:6aa315a33e6a16a1804ba38d", ambientes=2, dormitorios=0, banos=0)
        self.assertEqual((n["ambientes"], n["dormitorios"], n["banos"]), (2, None, None))
        mono = de_prueba("me:MLA1847954027", ambientes=1, dormitorios=0, title="Monoambiente")
        self.assertEqual(mono["dormitorios"], 0)
        # título armado por el portal con los datos vacíos
        n = de_prueba("zo:59428722", False, ambientes=0, title="Departamento 0 Ambientes 1 Dorm.")
        self.assertEqual(n["ambientes"], 2)  # sale de la descripción

    def test_reservado(self):
        """Lo que dice el título sobre la venta."""
        n = de_prueba("me:MLA1847954027", title="RESERVADO - 2 ambientes en Congreso")
        self.assertEqual(n["estado_venta"], "Reservado")


if __name__ == "__main__":
    unittest.main()
