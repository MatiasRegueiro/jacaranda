"""Avisa si un portal deja de traer un dato.

Los portales cambian sus páginas sin avisar y la búsqueda sigue andando
igual: las fotos de Mercado Libre faltaron durante semanas sin que nada
lo dijera. Al final de cada búsqueda se cuenta, en las fichas que se
bajaron, cuántas traen cada dato; si son muchas menos que las de
siempre, queda en el registro y en la página de Estado.
"""

import json

from . import db as dbm
from .common import SOURCE_LABEL

# dato → (cómo se lo nombra, si está)
FIELDS = {
    "fotos": ("las fotos", lambda n: len(n.get("photos") or ()) > 1),
    "punto": ("el punto en el mapa", lambda n: n.get("lat") is not None),
    "descripcion": ("la descripción", lambda n: bool(n.get("description"))),
    "precio": ("el precio", lambda n: bool(n.get("price"))),
    "superficie": (
        "la superficie",
        lambda n: bool(n.get("sup_cubierta") or n.get("sup_total")),
    ),
    "ambientes": ("los ambientes", lambda n: bool(n.get("ambientes"))),
    "direccion": ("la dirección", lambda n: bool(n.get("address"))),
    "inmobiliaria": ("la inmobiliaria", lambda n: bool(n.get("publisher"))),
}
MIN_ADS = 30  # con menos fichas no se puede decir nada
# Todos estos datos los traen casi todas las fichas (en diciembre de
# 2026, el 97 % o más): con menos de este porcentaje algo anda mal,
# aunque haya sido siempre así
AT_LEAST = 50


def check(con, run_id, log=print):
    """Lo que falta: [{portal, dato, antes, ahora, fichas}].

    Guarda en la base (meta «control») lo normal de cada portal, para
    comparar la próxima vez.
    """
    started = con.execute("SELECT started FROM runs WHERE id=?", (run_id,)).fetchone()[0]
    usual = dbm.meta_get(con, "control") or {}
    totals, found = {}, {}
    for r in con.execute(
        "SELECT source, norm_json FROM listings WHERE active=1 AND parent IS NULL "
        "AND norm_json IS NOT NULL AND detail_at>=?",
        (started,),
    ):
        src, n = r["source"], json.loads(r["norm_json"])
        totals[src] = totals.get(src, 0) + 1
        for k, (_, has) in FIELDS.items():
            found[src, k] = found.get((src, k), 0) + bool(has(n))
    out = []
    for src, total in totals.items():
        if total < MIN_ADS:
            continue
        for k, (name, _) in FIELDS.items():
            now = round(100 * found[src, k] / total)
            before = usual.get(src, {}).get(k)
            if now < AT_LEAST or (before and now < before - 30):
                out.append(
                    {"portal": src, "dato": k, "antes": before, "ahora": now, "fichas": total}
                )
                verb = "llegan" if name.startswith(("las", "los")) else "llega"
                log(
                    f"  ¡Ojo! {SOURCE_LABEL[src]}: casi no {verb} {name} ({now} % de {total} "
                    f"fichas{f'; antes, {before} %' if before else ''}). ¿Cambió su página?"
                )
            else:
                usual.setdefault(src, {})[k] = round(0.7 * before + 0.3 * now) if before else now
    dbm.meta_set(con, "control", usual)
    return out
