"""Avisa cuando los datos que se cargan a mano ya están viejos.

Son tres: las condiciones de los créditos de cada banco
(docs/datos/creditos-uva.json), el m² de referencia por barrio
(docs/datos/precios-m2.json) y los valores de los gastos de compra y de
venta (GASTOS_REVISADO en docs/js/calculadoras.js; los topes del
impuesto de sellos cambian en enero). La página ya marca cada uno en
amarillo; esto lo corre GitHub dos veces por mes (recordatorio.yml) y,
si hay algo para revisar, abre un aviso (issue) en el repositorio.

python -m jacaranda.recordatorio escribe el texto del aviso (nada si
todo está al día).
"""

import json
import re
import sys
from datetime import date, timedelta
from pathlib import Path

RAIZ = Path(__file__).resolve().parent.parent
MESES = [
    "enero",
    "febrero",
    "marzo",
    "abril",
    "mayo",
    "junio",
    "julio",
    "agosto",
    "septiembre",
    "octubre",
    "noviembre",
    "diciembre",
]


def fecha_del_dato(texto):
    """Fecha de un dato: «noviembre de 2026», «1 de noviembre…» o ISO.

    Sin día, el último del mes (como dataDate en docs/js/comun.js).
    None si no se entiende.
    """
    t = str(texto or "").strip().lower()
    m = re.match(r"(\d{4})-(\d{2})-(\d{2})", t)
    if m:
        return date(*map(int, m.groups()))
    m = re.fullmatch(r"(?:(\d{1,2}) de )?([a-zá-ú]+) de (\d{4})", t)
    mes = m.group(2).replace("setiembre", "septiembre") if m else ""
    if mes not in MESES:
        return None
    n, anio = MESES.index(mes) + 1, int(m.group(3))
    if m.group(1):
        return date(anio, n, int(m.group(1)))
    siguiente = date(anio + n // 12, n % 12 + 1, 1)
    return siguiente - timedelta(days=1)


def _json(ruta):
    return json.loads((RAIZ / ruta).read_text("utf-8"))


def _gastos_revisado():
    js = (RAIZ / "docs/js/calculadoras.js").read_text("utf-8")
    m = re.search(r"GASTOS_REVISADO = '([\d-]+)'", js)
    return m.group(1) if m else None


def vencidos(hoy=None):
    """Lo que hay que revisar: [(qué, desde cuándo, dónde, cómo)]."""
    hoy = hoy or date.today()
    out = []
    datos = [
        (
            "Las condiciones de los créditos hipotecarios de cada banco",
            _json("docs/datos/creditos-uva.json").get("fecha"),
            45,
            "docs/datos/creditos-uva.json",
            (
                "Revisar la tasa, el plazo y el porcentaje que presta cada línea en la página de"
                " cada banco (están en «fuentes») y actualizar «fecha»."
            ),
        ),
        (
            "El precio del m² de referencia por barrio",
            _json("docs/datos/precios-m2.json").get("fecha"),
            45,
            "docs/datos/precios-m2.json",
            "Pasar los valores del último informe de mercado de Mudafy (link en «url»).",
        ),
    ]
    for que, cuando, dias, donde, como in datos:
        f = fecha_del_dato(cuando)
        if f is None or (hoy - f).days > dias:
            out.append((que, cuando or "sin fecha", donde, como))
    revisado = _gastos_revisado()
    f = fecha_del_dato(revisado)
    # los topes de sellos y el arancel de los escribanos cambian
    # con el año
    nuevo_anio = f is not None and f.year < hoy.year
    if f is None or (hoy - f).days > 120 or nuevo_anio:
        out.append(
            (
                "Los valores de los gastos de compra y de venta"
                + (
                    " (empezó otro año: cambian los topes del impuesto de sellos)"
                    if nuevo_anio
                    else ""
                ),
                revisado or "sin fecha",
                "docs/js/calculadoras.js",
                (
                    "Revisar GASTOS_DEF, VENTA_DEF y sus fuentes (CALC_SOURCES y VENTA_SOURCES) y"
                    " actualizar GASTOS_REVISADO."
                ),
            )
        )
    return out


def texto(items):
    """El cuerpo del aviso, en Markdown ('' si no hay nada)."""
    if not items:
        return ""
    filas = [
        f"- **{que}** (al {cuando}), en `{donde}`. {como}" for que, cuando, donde, como in items
    ]
    return (
        "Hay datos de Jacarandá que se cargan a mano y ya pueden haber cambiado. La página"
        " los marca en amarillo hasta que se actualicen.\n\n" + "\n".join(filas) + "\n"
    )


if __name__ == "__main__":
    sys.stdout.write(texto(vencidos()))
