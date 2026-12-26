"""Rutas, configuración y utilidades compartidas.

Jacarandá corre en GitHub Actions: las carpetas se pueden cambiar con
variables de entorno (JACARANDA_DATA para la base y los archivos de
trabajo; JACARANDA_REPO_DATOS para la copia del repositorio privado,
de donde se leen los ajustes y las marcas de cada perfil).
"""

import json
import os
import re
import shutil
import ssl
import time
import unicodedata
import urllib.parse
import urllib.request
from collections import deque
from datetime import datetime, timedelta, timezone
from functools import lru_cache
from pathlib import Path
from typing import ClassVar

PKG = Path(__file__).resolve().parent
ROOT = PKG.parent
CONFIG = PKG / "config.json"
DATA = Path(os.environ.get("JACARANDA_DATA") or ROOT / "data")
REPO_DATOS = Path(os.environ.get("JACARANDA_REPO_DATOS") or ROOT / "datos")
LOGS = DATA / "logs"
DB_PATH = DATA / "buscador.db"
PROGRESS = DATA / "progreso.json"
BROWSER_PROFILE = DATA / "perfil-navegador"

for d in (DATA, LOGS):
    d.mkdir(parents=True, exist_ok=True)

SOURCES = ("zonaprop", "argenprop", "cabaprop", "mercadolibre")
SOURCE_LABEL = {
    "zonaprop": "Zonaprop",
    "argenprop": "Argenprop",
    "cabaprop": "Cabaprop",
    "mercadolibre": "Mercado Libre",
}
# Búsqueda rápida: en estos portales se lee lo último que se publicó
# hasta donde empiezan los avisos conocidos (en Mercado Libre, lo de
# hoy). La primera búsqueda de cada día recorre todo, para ver bajas y
# cambios de precio.
QUICK_OK = {"zonaprop", "argenprop", "cabaprop", "mercadolibre"}
FULL_EVERY_DAYS = 1
# Tope de precio de "Buscar novedades" (se cambia en Ajustes)
PRICE_CAP_RANGE = (20_000, 5_000_000)


# Marcas de acento (lo que queda separado después de descomponer con
# NFD). Con una expresión regular es varias veces más rápido que
# recorrer letra por letra, y da exactamente lo mismo.
_MARKS = re.compile(
    "[\u0300-\u036f\u1ab0-\u1aff\u1dc0-\u1dff\u20d0-\u20ff\ufe00-\ufe0f\ufe20-\ufe2f]"
)


def _fold(s):
    if s.isascii():
        return s.lower()
    return _MARKS.sub("", unicodedata.normalize("NFD", s)).lower()


_fold_short = lru_cache(maxsize=20000)(_fold)  # rótulos que se repiten mucho ("Balcón", "Palermo")


def fold(s):
    """Pasa a minúsculas y saca los acentos."""
    if not s:
        return ""
    s = str(s)
    return _fold_short(s) if len(s) < 80 else _fold(s)


def slugify(name):
    """Texto en minúsculas, sin acentos y con guiones."""
    return re.sub(r"[^a-z0-9]+", "-", fold(name)).strip("-")


USER_AGENT = "Jacaranda/1.0 (buscador de departamentos, uso personal)"


def open_url(url, data=None, headers=None, timeout=30):
    """Abre una dirección web, solo https y verificando el certificado.

    Así ningún dato de afuera puede hacer que se lea un archivo local
    ("file:") u otro esquema raro. Devuelve la respuesta abierta (usar
    con "with").
    """
    if urllib.parse.urlsplit(url).scheme != "https":
        raise ValueError(f"Dirección no permitida: {url}")
    headers = {"User-Agent": USER_AGENT, **(headers or {})}
    # el esquema ya se verificó: los avisos de los analizadores sobran
    req = urllib.request.Request(url, data=data, headers=headers)  # noqa: S310  # nosec B310
    context = ssl.create_default_context()
    return urllib.request.urlopen(req, timeout=timeout, context=context)  # noqa: S310  # nosec


def read_url(url, data=None, headers=None, timeout=30, max_bytes=60_000_000):
    """Baja una dirección entera, con un tope de tamaño.

    El tope evita llenar la memoria si algo sale mal.
    """
    with open_url(url, data, headers, timeout) as r:
        body = r.read(max_bytes + 1)
    if len(body) > max_bytes:
        raise ValueError(f"Respuesta demasiado grande: {url}")
    return body


def read_json(path, default=None):
    """Lee un JSON; si no está o está dañado, devuelve default."""
    try:
        return json.loads(Path(path).read_text(encoding="utf-8"))
    except OSError, ValueError:
        return default


def write_file(path, data):
    """Guarda bytes de una vez (nunca quedan a medio escribir)."""
    path = Path(path)
    path.parent.mkdir(parents=True, exist_ok=True)
    tmp = path.with_suffix(path.suffix + ".tmp")
    tmp.write_bytes(data)
    tmp.replace(path)


def write_json(path, data):
    """Guarda un JSON de una vez."""
    write_file(path, json.dumps(data, ensure_ascii=False, separators=(",", ":")).encode())


# Registros: se guardan los de los últimos 90 días
LOG_DAYS = 90
# Los registros del runner de GitHub en la PC (su carpeta _diag): crecen
# unos 2 MB por día y el runner no los borra nunca
DIAG_DAYS = 30
# Lo que el navegador guarda de los portales para no volver a bajarlo
# (páginas, scripts, imágenes): se borra con "Borrar todo". Las cookies
# y lo demás del perfil quedan (sin ellas, los portales piden de nuevo
# confirmar que no es un robot).
BROWSER_CACHES = (
    "Default/Cache",
    "Default/Code Cache",
    "Default/GPUCache",
    "Default/DawnGraphiteCache",
    "Default/DawnWebGPUCache",
    "Default/Service Worker/CacheStorage",
    "Default/Service Worker/ScriptCache",
    "GrShaderCache",
    "GraphiteDawnCache",
    "ShaderCache",
)


def runner_diag():
    """La carpeta _diag del runner de GitHub que corre esto (o None).

    RUNNER_TEMP es <runner>/_work/_temp; fuera de GitHub no hay.
    """
    temp = os.environ.get("RUNNER_TEMP")
    if not temp:
        return None
    diag = Path(temp).resolve().parent.parent / "_diag"
    return diag if diag.is_dir() else None


def tidy(everything=False, log=print):
    """Ordena la carpeta de datos antes de una búsqueda.

    Borra archivos a medio escribir (*.tmp, de una búsqueda que se
    cortó), los registros de más de LOG_DAYS días, los del runner de
    GitHub de más de DIAG_DAYS y, con everything, lo que el navegador
    guardó de los portales (menos las cookies). No hay otra búsqueda
    corriendo (GitHub las pone en fila). Devuelve los MB liberados.
    """
    freed = 0

    def size(p):
        try:
            if p.is_dir():
                return sum(f.stat().st_size for f in p.rglob("*") if f.is_file())
            return p.stat().st_size
        except OSError:
            return 0

    def drop(p):
        nonlocal freed
        n = size(p)
        try:
            if p.is_dir():
                shutil.rmtree(p)
            else:
                p.unlink()
            freed += n
        except OSError:
            pass  # en uso o sin permiso: queda para la próxima

    for folder in (DATA, DATA / "geo"):
        for p in folder.glob("*.tmp"):
            drop(p)

    def old_logs(folder, days, pattern="*.log"):
        cutoff = time.time() - days * 86400
        for p in folder.glob(pattern):
            try:
                if p.stat().st_mtime < cutoff:
                    drop(p)
            except OSError:
                pass

    old_logs(LOGS, LOG_DAYS)
    diag = runner_diag()
    if diag:
        for pattern in ("Runner_*.log", "Worker_*.log"):
            old_logs(diag, DIAG_DAYS, pattern)
    if everything and BROWSER_PROFILE.is_dir():
        for prof in BROWSER_PROFILE.iterdir():
            for sub in BROWSER_CACHES:
                if (prof / sub).exists():
                    drop(prof / sub)
    if freed >= 1e6:
        log(f"  Carpeta de datos ordenada: {freed / 1e6:.0f} MB menos")
    return freed / 1e6


def settings():
    """Ajustes que se cambian desde la página (datos/ajustes.json)."""
    data = read_json(REPO_DATOS / "datos" / "ajustes.json", {})
    return data if isinstance(data, dict) else {}


def load_config():
    """config.json, con los ajustes de la página encima."""
    cfg = json.loads(CONFIG.read_text(encoding="utf-8"))
    extra = settings()
    cap = extra.get("precio_max_usd")
    lo, hi = PRICE_CAP_RANGE
    if isinstance(cap, int) and lo <= cap <= hi:
        cfg["precio_max_usd"] = cap
    # piso opcional: para buscar en un rango (de 55.000 a 115.000)
    floor = extra.get("precio_min_usd")
    ok = isinstance(floor, int) and 0 <= floor < cfg["precio_max_usd"]
    cfg["precio_min_usd"] = floor if ok else int(cfg.get("precio_min_usd") or 0)
    portals = extra.get("portales")
    if isinstance(portals, dict):
        cfg["portales"] = {s: bool(portals.get(s, True)) for s in SOURCES}
    return cfg


MESES = (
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
)


def to_float(v):
    """Un número escrito con punto o con coma decimal, o None."""
    try:
        return float(str(v).replace(",", "."))
    except TypeError, ValueError:
        return None


def miles(n):
    """1234567 → "1.234.567" (None, "0")."""
    return f"{n or 0:,.0f}".replace(",", ".")


def dec(v):
    """'4,5': un decimal, con coma."""
    return f"{v:.1f}".replace(".", ",")


# Hora de Buenos Aires (sin horario de verano desde 2009): así las
# fechas son las mismas corra donde corra la búsqueda.
BUENOS_AIRES = timezone(timedelta(hours=-3), "ART")


def now():
    """Fecha y hora de Buenos Aires (sin zona, como en la base)."""
    return datetime.now(BUENOS_AIRES).replace(tzinfo=None)


def now_iso():
    """Fecha y hora de ahora, en hora de Buenos Aires."""
    return now().replace(microsecond=0).isoformat()


def today():
    """Fecha de hoy (AAAA-MM-DD), en hora de Buenos Aires."""
    return now().strftime("%Y-%m-%d")


# Los renglones del registro que cuentan algo que salió mal
ISSUE = re.compile(
    r"(?<!daba )(?<!daban )\berror\b|\bno pude\b|¡ojo!|no contesta|dejó de contestar|"
    r"sigue frenando|anti-robots|no hay conexión|no aceptó|no hay sesión|no se guardaron|"
    r"quedó incompleto|sin fotos\.|fallaron",
    re.IGNORECASE,
)


def _short(msg, most=900):
    """Un mensaje largo (un error de Python): la punta y el final."""
    lines = msg.strip().splitlines()
    if len(lines) > 8:
        lines = [lines[0], "…", *lines[-6:]]
    return "\n".join(lines)[:most]


class Log:
    """Registro de una corrida, en pantalla y en archivo.

    Escribe en pantalla y en data/logs/AAAA-MM-DD-<nombre>.log. Lo
    último que se escribió y lo que salió mal quedan además a mano, para
    la página de Estado (ver eventos.py).
    """

    recent: ClassVar = deque(maxlen=20)
    issues: ClassVar = []
    MAX_ISSUES = 40

    def __init__(self, name="actualizacion"):
        """Abre el registro con ese nombre."""
        self.path = LOGS / f"{today()}-{name}.log"

    def __call__(self, *parts):
        """Escribe una línea con la hora."""
        msg = " ".join(str(p) for p in parts)
        hour = now().strftime("%H:%M:%S")
        line = f"[{hour}] {msg}"
        print(line, flush=True)
        self.recent.append(f"{hour} {_short(msg)}")
        if ISSUE.search(msg) and len(self.issues) < self.MAX_ISSUES:
            self.issues.append(self.recent[-1])
        try:
            with self.path.open("a", encoding="utf-8") as f:
                f.write(line + "\n")
        except OSError:
            pass  # el registro en pantalla alcanza


# Quién publica el progreso para la página (lo fija __main__; sin él,
# el progreso queda solo en data/progreso.json).
progress_hook = None


def write_progress(d=None, **kw):
    """Guarda el estado de la búsqueda para la página."""
    d = dict(d or {}, **kw)
    d["ts"] = now_iso()
    try:
        write_json(PROGRESS, d)
    except OSError:
        pass  # el progreso es solo informativo
    if progress_hook:
        progress_hook(d)


class Progress:
    """Estado de la búsqueda que muestra la página.

    Un bloque por portal.
    """

    def __init__(self, run_id, sources):
        """Arranca el estado de una corrida."""
        self.d = {
            "state": "corriendo",
            "run": run_id,
            "started": now_iso(),
            "mensaje": "Abriendo el navegador…",
            "portals": {
                s: {
                    "fase": "esperando",
                    "mensaje": "En espera",
                    "hechas": 0,
                    "total": 0,
                    "avisos": 0,
                    "nuevos": 0,
                    "bajas": 0,
                    "eta": None,
                }
                for s in sources
            },
        }
        self._last = 0.0
        self.flush(force=True)

    def portal(self, src, **kw):
        """Actualiza el bloque de un portal."""
        self.d["portals"][src].update(kw)
        self.flush(
            kw.get("fase") in ("verificacion", "pausa", "listo", "incompleto", "error", "detenido")
        )

    def set(self, **kw):
        """Actualiza datos generales de la corrida."""
        self.d.update(kw)
        self.flush(force=True)

    def flush(self, force=False):
        """Guarda el estado (como mucho una vez por segundo)."""
        if force or time.time() - self._last > 0.8:
            self._last = time.time()
            write_progress(self.d)
