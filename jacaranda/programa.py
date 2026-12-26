"""Búsqueda automática: decide si toca buscar y, si toca, la pide.

Corre en la PC cada 15 minutos, cuando GitHub la lanza (flujo
programa.yml del repositorio de datos; GitHub lanza las tareas
programadas con atraso o se las saltea, y si la PC está apagada quedan
en espera). Si igual no se hizo, la pide la página al abrirse.
Lee la hora elegida en la página (datos/ajustes.json, "programa") y,
si desde esa hora no hubo ninguna búsqueda, lanza una (buscar.yml). Así,
si a esa hora la PC estaba apagada, busca apenas se prende.

La hora se guarda en los datos y no en el flujo a propósito: así el
token de la página no necesita permiso para cambiar flujos (que corren
en la PC).

Si no toca buscar, se fija también en los favoritos de Zonaprop: si
hace más de una hora que no se leen, pide leerlos (zonaprop.yml). Así
lo que se guarda o se saca en Zonaprop llega a Jacarandá en una hora,
sin esperar a la próxima búsqueda.
"""

import re
from datetime import datetime, timedelta

from . import db as dbm
from . import zonaprop as cuenta
from .common import BUENOS_AIRES, DB_PATH, now
from .gh import GitHubError

DEFAULT = {"activo": True, "hora": "09:00"}
HORA = re.compile(r"^([01]\d|2[0-3]):([0-5]\d)$")
FLUJO = "buscar.yml"
ZP_FLUJO = "zonaprop.yml"
# cada cuántos minutos se leen solos los favoritos de Zonaprop (además
# de al empezar cada búsqueda)
ZP_EVERY_MIN = 60


def schedule(ajustes):
    """(activo, hora, minuto) de la búsqueda automática."""
    prog = ajustes.get("programa") if isinstance(ajustes.get("programa"), dict) else DEFAULT
    m = HORA.match(str(prog.get("hora", DEFAULT["hora"])))
    hh, mm = (int(m.group(1)), int(m.group(2))) if m else (9, 0)
    return bool(prog.get("activo", True)), hh, mm


def last_slot(moment, hh, mm):
    """Última hora programada hasta moment (hora de Buenos Aires)."""
    slot = moment.replace(hour=hh, minute=mm, second=0, microsecond=0)
    return slot if slot <= moment else slot - timedelta(days=1)


def _local(iso):
    """Fecha de GitHub (UTC, "…Z") en hora de Buenos Aires, sin zona."""
    return datetime.fromisoformat(iso).astimezone(BUENOS_AIRES).replace(tzinfo=None)


def run(gh, ajustes, log=print):
    """Lanza la búsqueda si toca. Devuelve True si la lanzó."""
    activo, hh, mm = schedule(ajustes)
    if not activo:
        log("La búsqueda automática está apagada.")
        return False
    slot = last_slot(now(), hh, mm)
    runs = gh.call("GET", f"/actions/workflows/{FLUJO}/runs?per_page=5")["workflow_runs"]
    recent = [r for r in runs if _local(r["created_at"]) >= slot]
    if recent:
        log(f"Ya hubo una búsqueda desde las {slot:%H:%M} del {slot:%d/%m}: no hace falta otra.")
        return False
    try:
        gh.call(
            "POST",
            f"/actions/workflows/{FLUJO}/dispatches",
            {"ref": "main", "inputs": {"completa": "false", "borrar": "nada"}},
            waits=(),  # (un reintento podría lanzar dos)
        )
    except GitHubError as e:
        log(f"No pude lanzar la búsqueda: {e}")
        raise
    log(f"Lancé la búsqueda de las {slot:%H:%M}.")
    return True


def zonaprop_due(cuentas, moment):
    """Los perfiles cuya cuenta de Zonaprop conviene volver a leer.

    cuentas: {perfil: lo guardado de su cuenta}, solo las conectadas.
    Toca si el último intento fue hace más de ZP_EVERY_MIN minutos y la
    lectura puede andar: con la sesión abierta o con la contraseña
    guardada (y que Zonaprop no la haya rechazado).
    """
    due = []
    for perfil, data in cuentas.items():
        if data.get("estado") == "sin-sesion" and not data.get("guardada"):
            continue  # hay que volver a conectarla desde la página
        if (data.get("auto") or {}).get("resultado") == "rechazada":
            continue
        try:
            last = datetime.fromisoformat(data.get("fecha") or "")
        except ValueError:
            last = None
        if last is None or moment - last >= timedelta(minutes=ZP_EVERY_MIN):
            due.append(perfil)
    return due


def zonaprop(gh, log=print):
    """Pide leer los favoritos de Zonaprop si hace rato que no se leen.

    No si hay una búsqueda andando (los lee al empezar) ni si ya hay una
    tarea de Zonaprop pedida. Devuelve True si la pidió.
    """
    if not DB_PATH.exists():
        return False
    con = dbm.connect()
    try:
        cuentas = {p: cuenta._cuentas(con).get(p) or {} for p in cuenta.accounts(con)}
    finally:
        con.close()
    due = zonaprop_due(cuentas, now())
    if not due:
        return False
    for flujo in (FLUJO, ZP_FLUJO):
        runs = gh.call("GET", f"/actions/workflows/{flujo}/runs?per_page=3")["workflow_runs"]
        if any(r.get("status") != "completed" for r in runs):
            log("Los favoritos de Zonaprop se leen después (la PC está ocupada).")
            return False
    gh.call(
        "POST",
        f"/actions/workflows/{ZP_FLUJO}/dispatches",
        {"ref": "main", "inputs": {"accion": "leer", "perfil": "", "cuenta": ""}},
        waits=(),
    )
    log(f"Pedí leer los favoritos de Zonaprop ({', '.join(due)}).")
    return True
