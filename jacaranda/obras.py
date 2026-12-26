"""Los edificios en construcción de la Ciudad.

Del registro de obras iniciadas de la Agencia Gubernamental de Control
(Buenos Aires Data, se actualiza todos los meses): cada obra con su
lugar, sus metros y hasta qué inspección llegó. Las inspecciones (AVO)
son obligatorias y dicen por dónde va la obra (anexo de la resolución
198/26):

- AVO 1: está la losa sobre la planta baja;
- AVO 2: está la última losa;
- AVO 3: están las paredes, los revoques y los caños;
- AVO 4: la final, con el edificio terminado.

Quedan los edificios nuevos que se están haciendo, las demoliciones y
los terrenos donde ya se demolió y todavía no empezó nada. No están las
refacciones ni las ampliaciones.
"""

import csv
import io
import re

from .common import fold, now
from .geom import gkba_to_lnglat

# por dónde va, en el orden de la página (docs/js/app/capas.js)
LOTE, DEMOLICION, EMPIEZA, PISOS, PAREDES, FINAL = range(6)
# meses sin novedades después de los que ya no se la muestra: muchas
# obras terminadas nunca pidieron la última inspección
MESES = {LOTE: 24, DEMOLICION: 12, EMPIEZA: 24, PISOS: 24, PAREDES: 24, FINAL: 12}
MIN_OBRAS = 1000  # con menos, el archivo cambió
_MINUSCULAS = {"de", "del", "la", "las", "los", "y", "e"}


def calle(text):
    """El nombre como se dice: "PERON, JUAN DOMINGO, TTE. GENERAL".

    → "Tte. General Juan Domingo Peron"; "ALCORTA, AMANCIO AV." → "Av.
    Amancio Alcorta".
    """
    text = " ".join(str(text or "").split())
    m = re.search(r"(?:^| )AV\.?$", text, re.IGNORECASE)
    if m:
        text = text[: m.start()]
    parts = [p.strip() for p in text.split(",") if p.strip()]
    words = " ".join(reversed(parts)).split()
    out = [
        w.lower() if i and w.lower() in _MINUSCULAS else _titulo(w) for i, w in enumerate(words)
    ]
    return " ".join((["Av."] if m else []) + out)


def _titulo(word):
    """Con mayúscula inicial, también después del apóstrofo."""
    return re.sub(r"[^\W\d]+", lambda m: m[0].capitalize(), word)


def _fase(row):
    """Por dónde va, o None si ya terminó."""
    last, state = fold(row["ultimo_avo_solicitado"]).strip(), fold(row["estadotramite"]).strip()
    done = last.startswith("obra finalizada") or state.startswith("obra finalizada")
    if done or "avo 4" in last or "avo 4" in state:
        return None
    if "demolic" in last:
        return DEMOLICION
    m = re.search(r"avo ([123])", last)
    return {"1": PISOS, "2": PAREDES, "3": FINAL}[m[1]] if m else EMPIEZA


def _novedad(row, today):
    """La última fecha con alguna novedad (sin las del futuro)."""
    days = (row[k] for k in ("fecha_ultimo_avo", "fecha_estado_tramite", "fecha_inicio_obra"))
    return max((d for d in days if d and d <= today), default="")


def _metros(text):
    """El número de "2.672,00" (o None)."""
    try:
        return round(float(text.replace(".", "").replace(",", "."))) or None
    except ValueError:
        return None


def _una(rows, today):
    """La obra de una parcela: (fila, fase) o None si no hay nada."""
    rows = sorted(rows, key=lambda r: _novedad(r, today), reverse=True)
    news = [r for r in rows if "obra nueva" in fold(r["tipo_obra"])]
    if news:
        return next(((r, f) for r in news if (f := _fase(r)) is not None), None)
    demo = next(
        (r for r in rows if fold(r["tipo_obra"]).strip().startswith("demolicion total")), None
    )
    if demo is None:
        return None
    done = fold(demo["estadotramite"]).strip().startswith("obra finalizada")
    return demo, LOTE if done else DEMOLICION


def build(text, today=None):
    """Las obras que se muestran, una por terreno.

    Cada una, [lat, lng, fase, m², empezó, última novedad, dirección,
    parada]. Las fechas, "2026-08"; parada: 1 si está clausurada o
    paralizada.
    """
    today = today or f"{now():%Y-%m-%d}"
    year, month = int(today[:4]), int(today[5:7])
    lots = {}
    for row in csv.DictReader(io.StringIO(text)):
        key = tuple(fold(row[k]).strip() for k in ("seccion", "manzana", "parcela"))
        lots.setdefault(key, []).append(row)
    out = []
    for rows in lots.values():
        found = _una(rows, today)
        if not found:
            continue
        row, fase = found
        last = _novedad(row, today)
        if not last:
            continue
        age = (year - int(last[:4])) * 12 + month - int(last[5:7])
        try:
            lng, lat = gkba_to_lnglat(float(row["long"]), float(row["lat"]))
        except ValueError:
            continue
        if age > MESES[fase] or not (-34.71 < lat < -34.52 and -58.54 < lng < -58.33):
            continue
        state = fold(row["estado"]) + " " + fold(row["estadotramite"])
        stopped = fase != LOTE and "reinicio" not in state and re.search(r"paraliz|clausur", state)
        number = re.match(r"\d+", row["callenro"].strip())
        out.append(
            [
                round(lat, 5),
                round(lng, 5),
                fase,
                None if fase in (LOTE, DEMOLICION) else _metros(row["metrosaconstruir"]),
                row["fecha_inicio_obra"][:7],
                last[:7],
                f"{calle(row['calle'])} {number[0] if number else ''}".strip(),
                int(bool(stopped)),
            ]
        )
    if len(out) < MIN_OBRAS:
        raise ValueError(f"obras en construcción: solo {len(out)}")
    return sorted(out)
