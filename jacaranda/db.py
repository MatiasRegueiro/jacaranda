"""Base de datos SQLite de Jacarandá.

Avisos, historial de precios y corridas. Las marcas de cada perfil se
copian acá desde el repositorio de datos al empezar cada corrida (las
escribe la página).

Lo que se baja de cada aviso (list_json y detail_json) y lo normalizado
(norm_json) va comprimido: ver pack() y compress().
"""

import json
import sqlite3
import zlib
from compression import zstd
from contextlib import contextmanager
from datetime import datetime, timedelta

from .common import DB_PATH, miles, now, now_iso

SCHEMA = """
CREATE TABLE IF NOT EXISTS listings(
  uid TEXT PRIMARY KEY,
  source TEXT NOT NULL,
  source_id TEXT NOT NULL,
  url TEXT,
  list_json TEXT,
  detail_json TEXT,
  detail_at TEXT,
  detail_error TEXT,
  detail_tries INTEGER DEFAULT 0,
  first_seen TEXT,
  last_seen TEXT,
  first_run INTEGER,
  last_run INTEGER,
  active INTEGER DEFAULT 1,
  gone_at TEXT,
  norm_json TEXT,
  cluster TEXT,
  -- cambió desde la última normalización (se recalcula solo lo que cambió)
  dirty INTEGER DEFAULT 1,
  -- búsqueda (barrio o zona del portal) en la que apareció por última vez
  seg TEXT,
  -- una unidad de un emprendimiento: el aviso del emprendimiento
  parent TEXT,
  -- el aviso dado de baja que se volvió a publicar con este número
  prev TEXT,
  -- el aviso de un emprendimiento (junta varias unidades)
  dev INTEGER DEFAULT 0,
  -- qué tan completa es su ficha (ver detail_level)
  det INTEGER DEFAULT 0,
  -- cambió en el listado después de bajar su ficha (ver same_ad)
  stale INTEGER DEFAULT 0
);
CREATE INDEX IF NOT EXISTS ix_listings_source ON listings(source, active);
CREATE INDEX IF NOT EXISTS ix_listings_cluster ON listings(cluster);
CREATE TABLE IF NOT EXISTS geocache(  -- dirección → coordenadas (o NULL si no se encontró)
  q TEXT PRIMARY KEY,
  lat REAL,
  lng REAL,
  at TEXT
);
CREATE TABLE IF NOT EXISTS prices(
  uid TEXT NOT NULL,
  day TEXT NOT NULL,
  price REAL,
  currency TEXT,
  PRIMARY KEY(uid, day)
);
CREATE TABLE IF NOT EXISTS runs(
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  started TEXT,
  finished TEXT,
  status TEXT,
  stats TEXT
);
CREATE TABLE IF NOT EXISTS events(
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  run TEXT,
  kind TEXT,
  started TEXT,
  finished TEXT,
  result TEXT,
  data TEXT
);
CREATE TABLE IF NOT EXISTS source_runs(
  run INTEGER,
  source TEXT,
  complete INTEGER,
  seen INTEGER,
  total INTEGER,
  new INTEGER,
  PRIMARY KEY(run, source)
);
CREATE TABLE IF NOT EXISTS marks(
  profile TEXT NOT NULL,
  uid TEXT NOT NULL,
  fav INTEGER DEFAULT 0,
  discard INTEGER DEFAULT 0,
  visited INTEGER DEFAULT 0,
  contacted INTEGER DEFAULT 0,
  note TEXT,
  updated TEXT,
  PRIMARY KEY(profile, uid)
);
CREATE TABLE IF NOT EXISTS meta(
  k TEXT PRIMARY KEY,
  v TEXT
);
-- con qué se comprime cada columna de cada portal (ver compress)
CREATE TABLE IF NOT EXISTS dicts(
  id INTEGER PRIMARY KEY,
  col TEXT NOT NULL,
  src TEXT NOT NULL,
  data BLOB NOT NULL
);
-- m² promedio en dólares de los avisos de cada día, por barrio y segmento
-- (seg: "2u" = 2 ambientes usados, "1e" = 1 ambiente a estrenar…)
CREATE TABLE IF NOT EXISTS m2_hist(
  day TEXT NOT NULL,
  barrio TEXT NOT NULL,
  seg TEXT NOT NULL,
  n INTEGER,
  prom REAL,
  PRIMARY KEY(day, barrio, seg)
);
"""


_schema_ok = False
WAL_LIMIT = 32 * 1024 * 1024
# Avisos que alguien marcó como favorito o con nota: no se borran (si
# ya no están publicados, son lo único que queda de ellos)
MARKED = "SELECT uid FROM marks WHERE fav=1 OR COALESCE(note, '') <> ''"
# Cada cuántos días se renueva la ficha de esos: en la búsqueda completa
# de cada día (un poco menos, porque no es siempre a la misma hora)
FAV_DAYS = 0.5
# la "búsqueda" de los favoritos de Zonaprop que la búsqueda no trae
# (de otro barrio, fuera del rango de precios): ver zonaprop.py
FAV_SEG = "favoritos-zonaprop"
USD = ("USD", "U$S", "US$", "U$D")

# -- comprimir ---------------------------------------------------------
# De cada aviso se guarda lo que dijo el listado, su ficha y lo
# normalizado: la descripción va tres veces. Comprimido ocupa la sexta
# parte. Como cada texto es corto, se comprime con un "diccionario": lo
# que se repite de un aviso al otro. Hay uno por columna y portal, en la
# tabla dicts.
PACKED = ("list_json", "detail_json", "norm_json")
DICT_SIZE = 110_000
DICT_SAMPLE = 3000  # con cuántos avisos se arma
# con menos no vale la pena: queda como texto
DICT_MIN = 1000
LEVEL = 9
_dicts = {}  # número → diccionario
_best = {}  # (columna, portal) → el que se usa para comprimir


def _load_dicts(con):
    _dicts.clear()
    _best.clear()
    for num, col, src, data in con.execute("SELECT id, col, src, data FROM dicts ORDER BY rowid"):
        _dicts[num] = _best[col, src] = zstd.ZstdDict(data)


def pack(col, uid, data):
    """Lo que se guarda en esa columna: el JSON (o su texto) comprimido.

    Queda como texto si ese portal todavía no tiene diccionario (la
    primera búsqueda).
    """
    text = data if isinstance(data, str) else json.dumps(data, ensure_ascii=False)
    d = _best.get((col, uid[:2]))
    return zstd.compress(text.encode(), LEVEL, zstd_dict=d.as_digested_dict) if d else text


def unpack(value):
    """El texto de una de esas columnas (o None)."""
    if not isinstance(value, bytes):
        return value
    num = zstd.get_frame_info(value).dictionary_id
    if num not in _dicts:  # se armó en otro proceso, después de abrir la base
        con = sqlite3.connect(DB_PATH, timeout=30)
        try:
            _load_dicts(con)
        finally:
            con.close()
    return zstd.decompress(value, zstd_dict=_dicts[num]).decode()


def load(value):
    """Lo que dice una de esas columnas (None si está vacía)."""
    text = unpack(value)
    return json.loads(text) if text else None


def compress(con, log=print):
    """Comprime lo que está como texto. Devuelve si había algo.

    Pasa una sola vez por portal, cuando ya hay avisos suficientes para
    armar el diccionario (o después de traer una copia de GitHub, que va
    sin comprimir).
    """
    todo = [
        (col, src)
        for (src,) in con.execute("SELECT DISTINCT substr(uid, 1, 2) FROM listings").fetchall()
        for col in PACKED
        if (col, src) not in _best
    ]
    done = 0
    for col, src in todo:
        # (col sale de PACKED; los datos van aparte)
        rows = con.execute(
            f"SELECT uid, {col} FROM listings WHERE uid >= ? AND uid < ? "  # nosec B608
            f"AND typeof({col}) = 'text'",
            (src + ":", src + ";"),
        ).fetchall()
        if len(rows) < DICT_MIN:
            continue
        step = max(1, len(rows) // DICT_SAMPLE)
        d = zstd.train_dict([r[1].encode() for r in rows[::step]], DICT_SIZE)
        digest = d.as_digested_dict
        with tx(con):
            con.execute(
                "INSERT INTO dicts(id, col, src, data) VALUES(?,?,?,?)",
                (d.dict_id, col, src, d.dict_content),
            )
            con.executemany(
                f"UPDATE listings SET {col}=? WHERE uid=?",  # nosec B608
                ((zstd.compress(r[1].encode(), LEVEL, zstd_dict=digest), r[0]) for r in rows),
            )
        _dicts[d.dict_id] = _best[col, src] = d
        con.execute("PRAGMA wal_checkpoint(TRUNCATE)")
        done += len(rows)
    if done:
        log(f"  Base comprimida: {miles(done)} textos de avisos")
    return bool(done)


def copy_to(con, path):
    """Copia la base a otro archivo, para guardarla en GitHub.

    Sin comprimir: el archivo se comprime después entero, y ocupa menos
    de la mitad. Sin lo que se puede calcular de nuevo (norm_json, salvo
    en los dados de baja de los que no quedó otra cosa).
    """
    con.create_function("texto", 1, unpack, deterministic=True)
    con.execute("ATTACH ? AS copia", (str(path),))
    try:
        with tx(con):
            con.execute("BEGIN")
            for name, sql in con.execute(
                "SELECT name, sql FROM sqlite_master WHERE type='table' "
                "AND name NOT LIKE 'sqlite_%' AND name <> 'dicts'"
            ).fetchall():
                con.execute(sql.replace("CREATE TABLE ", "CREATE TABLE copia.", 1))
                cols = [r[1] for r in con.execute(f"PRAGMA table_info({name})")]
                values = {c: f"texto({c})" for c in PACKED}
                values["norm_json"] = "CASE WHEN list_json IS NULL THEN texto(norm_json) END"
                con.execute(
                    f"INSERT INTO copia.{name}({', '.join(cols)}) "  # nosec B608
                    f"SELECT {', '.join(values.get(c, c) for c in cols)} FROM main.{name}"
                )
            # al traerla hay que normalizar todo de nuevo
            con.execute("DELETE FROM copia.meta WHERE k='norm_version'")
    finally:
        con.execute("DETACH copia")


def detail_level(det):
    """Qué tan completa es una ficha, para saber si bajarla de nuevo.

    El formato de sus fotos (ver PHOTOS_FORMAT) o, en la de un
    emprendimiento, 1 si ya trae sus unidades.
    """
    return int(det.get("fotos_v") or bool(det.get("kind")))


def connect():
    """Abre la base (y la actualiza la primera vez)."""
    global _schema_ok
    con = sqlite3.connect(DB_PATH, timeout=30)
    con.row_factory = sqlite3.Row
    con.execute("PRAGMA journal_mode=WAL")
    con.execute("PRAGMA synchronous=NORMAL")
    # el archivo -wal se achica después de cada checkpoint (si no, queda
    # del tamaño más grande que tuvo, a veces cientos de MB)
    con.execute(f"PRAGMA journal_size_limit={WAL_LIMIT}")
    if not _schema_ok:  # una vez por proceso alcanza
        tables = {r[0] for r in con.execute("SELECT name FROM sqlite_master WHERE type='table'")}
        con.executescript(SCHEMA)
        if "runs" in tables and "events" not in tables:
            # las búsquedas de antes de que se anotaran los eventos
            con.execute(
                "INSERT INTO events(kind, started, finished, result) "
                "SELECT 'buscar', started, finished, status FROM runs"
            )
            con.commit()
        cols = {r[1] for r in con.execute("PRAGMA table_info(listings)")}
        # bases de versiones anteriores
        for col, kind in (
            ("dirty", "INTEGER DEFAULT 1"),
            ("seg", "TEXT"),
            ("parent", "TEXT"),
            ("prev", "TEXT"),
            ("dev", "INTEGER DEFAULT 0"),
            ("det", "INTEGER DEFAULT 0"),
            ("stale", "INTEGER DEFAULT 0"),
        ):
            if col not in cols:
                con.execute(f"ALTER TABLE listings ADD COLUMN {col} {kind}")
        if "det" not in cols:  # (en esas bases, todo está sin comprimir)
            con.execute(
                "UPDATE listings SET dev=j.dev, det=j.det FROM (SELECT uid, "
                "COALESCE(json_extract(list_json, '$.kind') = 'DEVELOPMENT', 0) AS dev, "
                "COALESCE(json_extract(detail_json, '$.fotos_v'), "
                "json_extract(detail_json, '$.kind') IS NOT NULL) AS det FROM listings) j "
                "WHERE listings.uid=j.uid AND (j.dev OR j.det)"
            )
        con.execute("CREATE INDEX IF NOT EXISTS ix_listings_seg ON listings(source, seg, active)")
        con.execute(
            "CREATE INDEX IF NOT EXISTS ix_listings_parent ON listings(parent) "
            "WHERE parent IS NOT NULL"
        )
        # lo que hace falta de cada aviso para saber qué reagrupar, sin
        # leer su ficha (cientos de MB)
        con.execute(
            "CREATE INDEX IF NOT EXISTS ix_listings_light "
            "ON listings(uid, source, active, dirty, cluster, first_seen, gone_at, prev)"
        )
        con.commit()
        _load_dicts(con)
        _schema_ok = True
    return con


@contextmanager
def tx(con):
    """Transacción: se guarda todo junto o nada."""
    try:
        yield con
        con.commit()
    except Exception:
        con.rollback()
        raise


def meta_get(con, k, default=None):
    """Lee un valor guardado en la tabla meta."""
    r = con.execute("SELECT v FROM meta WHERE k=?", (k,)).fetchone()
    return json.loads(r["v"]) if r else default


def meta_set(con, k, v):
    """Guarda un valor en la tabla meta."""
    con.execute(
        "INSERT INTO meta(k,v) VALUES(?,?) ON CONFLICT(k) DO UPDATE SET v=excluded.v",
        (k, json.dumps(v, ensure_ascii=False)),
    )


def start_run(con):
    """Registra el comienzo de una corrida."""
    cur = con.execute("INSERT INTO runs(started,status) VALUES(?,?)", (now_iso(), "corriendo"))
    con.commit()
    return cur.lastrowid


def finish_run(con, run_id, status, stats):
    """Registra el final de una corrida."""
    con.execute(
        "UPDATE runs SET finished=?, status=?, stats=? WHERE id=?",
        (now_iso(), status, json.dumps(stats, ensure_ascii=False), run_id),
    )
    meta_set(con, "data_version", now_iso())
    con.commit()


# Un aviso cuya ficha dijo que se finalizó (410) pero que el portal
# sigue mostrando en sus listados (Zonaprop lo hace): no vuelve hasta
# que pasen estos días, y entonces se vuelve a abrir su ficha
RECHECK_GONE_DAYS = 7


# El precio sale siempre del listado: si cambia, la ficha no dice más
_ONLY_LIST = {"price", "currency"}


def same_ad(old, new):
    """Si el listado dice lo mismo que antes de un aviso.

    Para saber si vale la pena volver a bajar su ficha: el precio no
    cuenta, ni los datos que una versión anterior no guardaba (o que
    esta ya no guarda), ni lo que va después del «?» en la dirección de
    una foto (en Cabaprop es cuándo vence, y cambia todos los días).
    """

    def clean(v):
        return [str(p).split("?")[0] for p in v] if isinstance(v, list) else v

    return all(
        clean(old[k]) == clean(new[k]) for k in old.keys() & new.keys() if k not in _ONLY_LIST
    )


def upsert_list_item(con, run_id, item, baseline=False, seg=None):
    """Guarda un aviso visto en un listado.

    Devuelve 'nuevo', 'base', 'baja', 'precio', 'revisar' (volvió a
    aparecer un aviso que su ficha daba por finalizado: hay que abrirla
    de nuevo) o None.

    baseline=True: es la primera vez que se recorre ese barrio; no se lo
    marca como "nuevo". seg: la búsqueda (barrio o zona) donde apareció;
    sirve para saber qué avisos dejaron de estar.
    """
    src, sid = item["source"], item["id"]
    uid = f"{src[:2]}:{sid}"
    row = con.execute(
        "SELECT uid, list_json, active, detail_error, gone_at FROM listings WHERE uid=?", (uid,)
    ).fetchone()
    if row and not row["active"] and row["detail_error"] == "baja":
        if days_since(row["gone_at"]) < RECHECK_GONE_DAYS:
            return None  # el listado lo muestra, pero su ficha dice que se finalizó
        con.execute("UPDATE listings SET detail_error=NULL WHERE uid=?", (uid,))
    dev = int(item.get("kind") == "DEVELOPMENT")
    day = now_iso()  # fecha y hora: dos corridas el mismo día no se pisan
    result = None
    if row is None:
        con.execute(
            "INSERT INTO listings(uid, source, source_id, url, list_json, first_seen, last_seen, "
            "first_run, last_run, active, seg, parent, dev) VALUES(?,?,?,?,?,?,?,?,?,1,?,?,?)",
            (
                uid,
                src,
                sid,
                item.get("url"),
                pack("list_json", uid, item),
                day,
                day,
                0 if baseline else run_id,
                run_id,
                seg,
                item.get("parent"),
                dev,
            ),
        )
        result = "base" if baseline else "nuevo"
    else:
        old = load(row["list_json"])
        if old != item or not row["active"]:
            stale = int(not same_ad(old or {}, item))
            con.execute(
                "UPDATE listings SET list_json=?, dev=?, dirty=dirty+1, stale=MAX(stale, ?) "
                "WHERE uid=?",
                (pack("list_json", uid, item), dev, stale, uid),
            )
        con.execute(
            "UPDATE listings SET url=?, last_seen=?, last_run=?, active=1, gone_at=NULL, "
            "seg=COALESCE(?, seg), parent=COALESCE(?, parent) WHERE uid=?",
            (item.get("url"), day, run_id, seg, item.get("parent"), uid),
        )
        if not row["active"] and row["detail_error"] == "baja":
            result = "revisar"
    price = item.get("price")
    if price:
        last = con.execute(
            "SELECT price, currency FROM prices WHERE uid=? ORDER BY day DESC LIMIT 1", (uid,)
        ).fetchone()
        if (
            last is None
            or last["price"] != price
            or (last["currency"] or "") != (item.get("currency") or "")
        ):
            con.execute(
                "INSERT OR REPLACE INTO prices(uid,day,price,currency) VALUES(?,?,?,?)",
                (uid, day, price, item.get("currency")),
            )
            if last is not None and result is None:
                result = "baja" if price < (last["price"] or 0) else "precio"
    return result


# A lo sumo a los cuántos días se vuelve a bajar una ficha que no cambió
# en el listado (ver details_plan). Así se renuevan los datos que
# solo están ahí y se ven los avisos finalizados que el portal todavía
# muestra en sus listados (la ficha responde 410).
REFRESH_DAYS = 30


def _due(uid, days):
    """A los cuántos días se renueva una ficha: entre days / 2 y days.

    Siempre los mismos para cada aviso. Si no, las que se bajaron juntas
    (todas, después de "Borrar todo") vencerían el mismo día.
    """
    return days / 2 + zlib.crc32(uid.encode()) % 1000 / 1000 * days / 2


def details_plan(con, source, run_id=0, only_with_price=False, refresh_days=120):
    """Fichas para bajar: (nuevas, recién, renovar, faltan).

    Cada una, [(uid, url)], en orden:

    - nuevas: no tienen ficha y su departamento tampoco en otro portal
      (los avisos únicos antes que los que también están en otro, que
      quizás la baje mientras tanto);
    - recién: los que aparecieron en esta búsqueda (run_id) y no tienen
      ficha, aunque otro portal sí;
    - renovar: las que conviene bajar de nuevo. Los avisos marcados
      (favoritos o con nota), una vez por día, con los demás avisos de
      ese departamento; las que tienen las fotos incompletas de un
      departamento que está solo en ese portal; las que cambiaron en el
      listado; y las viejas (ver _due), salvo que otro portal tenga una
      reciente. De estas, primero los emprendimientos: de ellos salen
      sus unidades, que no tienen ficha aparte;
    - faltan: no tienen ficha pero otro portal sí. No apura: sin la
      propia, el aviso tiene menos datos y se junta un poco peor.

    Los emprendimientos van con las nuevas mientras no se hayan leído
    sus unidades. only_with_price: sin los "consultar precio".
    """
    old_from = (now() - timedelta(days=refresh_days)).isoformat(timespec="seconds")
    photos = PHOTOS_FORMAT.get(source, 0)
    rows = con.execute(
        f"""WITH kept AS (SELECT uid, cluster, parent FROM listings WHERE uid IN ({MARKED}))
           SELECT l.uid, l.url, l.first_run, l.detail_at, l.detail_at IS NOT NULL AS has,
                  l.dev, l.det > 0 AS read, l.det < ? AS few, l.stale,
                  l.uid IN (SELECT uid FROM kept) OR l.uid IN (SELECT parent FROM kept)
                    OR l.cluster IN (SELECT cluster FROM kept) AS kept,
                  EXISTS(SELECT 1 FROM listings o WHERE o.cluster = l.cluster
                         AND o.source <> l.source AND o.active = 1) AS dup,
                  EXISTS(SELECT 1 FROM listings o WHERE o.cluster = l.cluster
                         AND o.source <> l.source AND o.active = 1
                         AND o.detail_at IS NOT NULL) AS covered,
                  EXISTS(SELECT 1 FROM listings o WHERE o.cluster = l.cluster
                         AND o.source <> l.source AND o.active = 1
                         AND o.detail_at >= ?) AS fresh
           FROM listings l
           WHERE l.source=? AND l.active=1 AND l.detail_tries < ? AND l.parent IS NULL
           ORDER BY l.first_seen DESC""",  # nosec B608 (MARKED es fijo)
        (photos, old_from, source, MAX_TRIES),
    ).fetchall()

    def unread(r):
        return not r["has"] or (r["dev"] and not r["read"])

    def why(r):
        """Por qué conviene renovar una ficha (menos: antes), o None."""
        days = days_since(r["detail_at"])
        if r["kept"] and days >= FAV_DAYS:
            return 0
        if r["few"] and not r["dup"]:
            return 1
        if r["stale"]:
            return 2
        if days >= _due(r["uid"], refresh_days) and not r["fresh"]:
            return 3 if r["dev"] else 4
        return None

    new = [r for r in rows if unread(r) and not r["covered"]]
    new.sort(key=lambda r: r["dup"])
    fill = [r for r in rows if unread(r) and r["covered"]]
    just = [r for r in fill if run_id and r["first_run"] == run_id]
    fill = [r for r in fill if not (run_id and r["first_run"] == run_id)]
    again = [(why(r), r["detail_at"], r["uid"], r) for r in rows if not unread(r)]
    renew = [x[-1] for x in sorted((x for x in again if x[0] is not None), key=lambda x: x[:3])]

    def priced(r):
        item = con.execute("SELECT list_json FROM listings WHERE uid=?", (r["uid"],)).fetchone()
        return list_price(load(item[0]) or {}) is not None

    return tuple(
        [(r["uid"], r["url"]) for r in part if not only_with_price or priced(r)]
        for part in (new, just, renew, fill)
    )


def list_price(item):
    """El precio que dice el listado, o None ("consultar", o 1)."""
    try:
        price = float(item.get("price") or 0)
    except TypeError, ValueError:
        return None
    return price if price >= 1000 else None


def price_usd(item, dolar=None):
    """El precio en dólares (los pesos, al dólar dado), o None."""
    price, cur = list_price(item), str(item.get("currency") or "").upper().strip()
    if price is None:
        return None
    if cur in USD:
        return price
    return price / dolar if dolar and cur in ("$", "ARS") else None


def save_units(con, run_id, dev_uid, units, low=0, high=None, dolar=None):
    """Guarda las unidades de un emprendimiento como avisos propios.

    El aviso de un emprendimiento junta datos de todas sus unidades ("1,
    2 y 3 ambientes", el precio más bajo); cada unidad es un
    departamento. Se guardan las que están en el rango de precios de la
    búsqueda, con su ficha (la página del emprendimiento trae todo). Las
    que el emprendimiento ya no trae, o que quedaron fuera del rango, se
    dan de baja. Devuelve cuántas hubo de cada cosa ("nuevo", "base",
    "baja", "precio", "gone").
    """
    dev = con.execute("SELECT seg, first_run FROM listings WHERE uid=?", (dev_uid,)).fetchone()
    if dev is None:
        return {}
    known = {r[0] for r in con.execute("SELECT uid FROM listings WHERE parent=?", (dev_uid,))}
    # la primera vez que se leen las unidades de un emprendimiento que
    # ya se conocía, ya estaban publicadas: no son "nuevas"
    baseline = not known and dev["first_run"] != run_id
    stats, keep = {}, set()
    for unit in units:
        usd = price_usd(unit, dolar)
        if usd is None or usd < (low or 0) or (high and usd > high):
            continue
        u = {**unit, "parent": dev_uid}
        uid = f"{u['source'][:2]}:{u['id']}"
        r = upsert_list_item(con, run_id, u, baseline, dev["seg"])
        if r:
            stats[r] = stats.get(r, 0) + 1
        save_detail(con, uid, {**u, "ok": True})
        keep.add(uid)
    # una unidad que quedó fuera del rango pero sigue publicada, si es
    # un favorito (o tiene nota, o está en tus favoritos de Zonaprop),
    # sigue; si el emprendimiento ya no la trae, se da de baja igual
    listed = {f"{u['source'][:2]}:{u['id']}" for u in units}
    held = {r[0] for r in con.execute(MARKED)}
    held |= {r[0] for r in con.execute("SELECT uid FROM listings WHERE seg=?", (FAV_SEG,))}
    gone = sorted(u for u in known - keep if u not in listed or u not in held)
    if gone:
        q = ",".join("?" * len(gone))  # solo signos "?": los datos van aparte
        stats["gone"] = con.execute(
            f"UPDATE listings SET active=0, gone_at=? WHERE active=1 AND uid IN ({q})",  # nosec B608
            (now_iso(), *gone),
        ).rowcount
    return stats


def touch_units(con, run_id, dev_uids):
    """Las unidades de estos emprendimientos siguen publicadas.

    Aparecieron en el listado (las unidades no aparecen solas).
    """
    for i in range(0, len(dev_uids), 500):
        part = dev_uids[i : i + 500]
        q = ",".join("?" * len(part))  # solo signos "?": los datos van aparte
        con.execute(
            f"UPDATE listings SET last_run=?, last_seen=? WHERE active=1 AND parent IN ({q})",  # nosec B608
            (run_id, now_iso(), *part),
        )


# Con qué número marca el extractor las fichas que traen todas las fotos
# (fotos_v): las que tienen menos se renuevan antes
PHOTOS_FORMAT = {"argenprop": 2, "mercadolibre": 2}
# Veces seguidas que se prueba una ficha que da error. Una vez por
# semana se empieza de nuevo: el portal pudo arreglarla
MAX_TRIES = 3


def retry_failed(con, days=7):
    """Vuelve a probar las fichas que ya habían fallado demasiado."""
    last = meta_get(con, "reintentos")
    if last and days_since(last) < days:
        return 0
    with tx(con):
        meta_set(con, "reintentos", now_iso())
        return con.execute(
            "UPDATE listings SET detail_tries=0 WHERE active=1 AND detail_tries>=?", (MAX_TRIES,)
        ).rowcount


def covered_elsewhere(con, uids):
    """Avisos cuyo departamento ya tiene ficha en otro portal."""
    if not uids:
        return set()
    q = ",".join("?" * len(uids))  # solo signos "?": los datos van aparte
    return {
        r[0]
        for r in con.execute(
            f"""SELECT l.uid FROM listings l
                WHERE l.uid IN ({q}) AND l.detail_at IS NULL AND EXISTS(
                  SELECT 1 FROM listings o WHERE o.cluster = l.cluster
                  AND o.source <> l.source AND o.active = 1 AND o.detail_at IS NOT NULL)""",  # nosec B608
            uids,
        )
    }


def photos_elsewhere(con, uids):
    """Avisos cuyo departamento tiene ficha y fotos en otro portal.

    De esos no hace falta pedir las que faltan (ver PHOTOS_FORMAT).
    """
    q = ",".join("?" * len(uids))  # solo signos "?": los datos van aparte
    formats = [x for pair in PHOTOS_FORMAT.items() for x in pair]
    few = " OR ".join(["(o.source=? AND o.det < ?)"] * len(PHOTOS_FORMAT))
    return {
        r[0]
        for r in con.execute(
            f"""SELECT l.uid FROM listings l
                WHERE l.uid IN ({q}) AND EXISTS(
                  SELECT 1 FROM listings o WHERE o.cluster = l.cluster
                  AND o.source <> l.source AND o.active = 1 AND o.detail_at IS NOT NULL
                  AND NOT ({few}))""",  # nosec B608
            [*uids, *formats],
        )
    }


# De una ficha vieja que se olvida queda solo dónde está: sin eso, el
# aviso deja de juntarse con el mismo departamento en otro portal
_KEEP_LOCATION = ("lat", "lng", "address", "crumbs", "ld_region", "loc_chain")


def drop_stale_details(con, uids):
    """Olvida las fichas viejas de avisos que se saltearon.

    Después de "Volver a bajar las fichas", un aviso cuyo departamento
    ya tiene ficha nueva en otro portal no se baja de nuevo: de su ficha
    vieja queda solo la ubicación, para que no mezcle fotos o datos
    viejos pero se siga juntando con el mismo departamento.
    """
    for i in range(0, len(uids), 500):
        part = uids[i : i + 500]
        q = ",".join("?" * len(part))  # solo signos "?": los datos van aparte
        rows = con.execute(
            f"SELECT uid, detail_json FROM listings WHERE uid IN ({q}) "  # nosec B608
            "AND detail_at IS NULL AND detail_json IS NOT NULL",
            part,
        ).fetchall()
        for uid, raw in rows:
            old = load(raw)
            keep = {k: old[k] for k in _KEEP_LOCATION if old.get(k)}
            if keep == old:
                continue  # ya era solo la ubicación
            con.execute(
                "UPDATE listings SET detail_json=?, det=0, dirty=dirty+1 WHERE uid=?",
                (pack("detail_json", uid, keep) if keep else None, uid),
            )


def days_since(iso, calendar=False):
    """Días que pasaron desde una fecha.

    Con calendar=True cuenta días del calendario (ayer a cualquier hora
    es 1), si no, la fracción exacta.
    """
    try:
        then = datetime.fromisoformat(str(iso)[:19])
    except ValueError:
        return 9999
    if calendar:
        return (now().date() - then.date()).days
    return (now() - then).total_seconds() / 86400


def save_detail(con, uid, det):
    """Guarda la ficha de un aviso (o el error al bajarla).

    Mercado Libre no dice la fecha de publicación sino "hace 4 meses":
    es la fecha más tardía posible, así que entre dos lecturas vale la
    más vieja (si no, el aviso rejuvenece cada vez que se lo lee).
    """
    if det and det.get("ok"):
        row = con.execute("SELECT detail_json FROM listings WHERE uid=?", (uid,)).fetchone()
        old = load(row[0]) if row else None
        if uid.startswith("me:") and det.get("published_at"):
            before = (old or {}).get("published_at")
            if before and before < det["published_at"]:
                det = {**det, "published_at": before}
        if old != det:  # (si dice lo mismo, no hay nada que recalcular)
            con.execute(
                "UPDATE listings SET detail_json=?, det=?, dirty=dirty+1 WHERE uid=?",
                (pack("detail_json", uid, det), detail_level(det), uid),
            )
        con.execute(
            "UPDATE listings SET detail_at=?, detail_error=NULL, detail_tries=0, stale=0 "
            "WHERE uid=?",
            (now_iso(), uid),
        )
    elif det and det.get("gone"):
        # un emprendimiento que se finalizó: también sus unidades
        con.execute(
            "UPDATE listings SET active=0, gone_at=?, detail_error='baja' WHERE uid=? "
            "OR (parent=? AND active=1)",
            (now_iso(), uid, uid),
        )
    else:
        err = (det or {}).get("error", "sin respuesta")
        con.execute(
            "UPDATE listings SET detail_error=?, detail_tries=detail_tries+1 WHERE uid=?",
            (err, uid),
        )


def sync_marks(con, profiles):
    """Copia las marcas de los perfiles (las guarda la página).

    profiles: {nombre: {uid: {fav, discard, visited, contacted, note,
    updated}}}. Sirven para no perder de vista los avisos marcados
    aunque dejen de publicarse.
    """
    rows = [
        (
            name,
            str(uid),
            1 if m.get("fav") else 0,
            1 if m.get("discard") else 0,
            1 if m.get("visited") else 0,
            1 if m.get("contacted") else 0,
            (m.get("note") or None) if isinstance(m.get("note"), str) else None,
            str(m.get("updated") or ""),
        )
        for name, marks in profiles.items()
        for uid, m in (marks or {}).items()
        if isinstance(m, dict)
    ]
    with tx(con):
        con.execute("DELETE FROM marks")
        con.executemany("INSERT OR REPLACE INTO marks VALUES(?,?,?,?,?,?,?,?)", rows)


def clear_downloads(con, everything=False):
    """Borra lo bajado de los portales.

    everything=False: las fichas se vuelven a bajar en la próxima
    búsqueda; mientras tanto se sigue usando la que había, así la lista
    no pierde fotos ni datos.
    everything=True: avisos, fichas, precios y lo que la búsqueda
    recuerda de cada barrio; la próxima búsqueda empieza de cero sin
    marcar todo como "nuevo". Quedan los avisos con favorito o nota
    (su ficha se vuelve a bajar), las marcas y los perfiles.
    """
    with tx(con):
        if everything:
            con.execute(f"DELETE FROM listings WHERE uid NOT IN ({MARKED})")  # nosec B608
            con.execute("DELETE FROM prices WHERE uid NOT IN (SELECT uid FROM listings)")
            con.execute("DELETE FROM source_runs")
            # la próxima búsqueda es completa y nada se marca como
            # "nuevo"
            con.execute(
                "DELETE FROM meta WHERE k LIKE 'barrios_%' OR k LIKE 'baseline_%' OR k LIKE "
                "'completa_%' OR k LIKE 'tope_%' OR k LIKE 'piso_%' OR k LIKE 'segok_%'"
            )
            con.execute("UPDATE listings SET dirty=1")
        con.execute("UPDATE listings SET detail_at=NULL, detail_error=NULL, detail_tries=0")
        meta_set(con, "data_version", now_iso())
    if everything:
        compact(con)


def list_price_usd(list_json):
    """El precio en dólares que muestra el listado del portal (o None).

    Es el que usa el portal para buscar por precio (en un aviso de pozo,
    el anticipo). Los avisos en pesos o sin precio dan None.
    """
    try:
        return price_usd(load(list_json) or {})
    except TypeError, ValueError, AttributeError:
        return None


def clear_by_price(con, low=0, high=None, sources=()):
    """Borra los avisos con precio en dólares fuera de [low, high].

    Los que no tienen precio en dólares, y los que tienen favorito o
    nota, quedan. Como después de esto en la base no hay nada fuera del
    rango, para cada portal se recuerda ese rango como el de la última
    búsqueda completa: si después se lo vuelve a ampliar, lo que entra
    no se marca como "nuevo". Devuelve cuántos avisos se borraron.
    """
    keep = {r[0] for r in con.execute(MARKED)}
    # los emprendimientos no: el precio es el de la unidad más barata, y
    # cada unidad se mira aparte
    gone = [
        r["uid"]
        for r in con.execute("SELECT uid, list_json FROM listings WHERE dev=0")
        if r["uid"] not in keep
        and (p := list_price_usd(r["list_json"])) is not None
        and (p < (low or 0) or (high and p > high))
    ]
    with tx(con):
        con.executemany("DELETE FROM listings WHERE uid=?", [(u,) for u in gone])
        con.executemany("DELETE FROM prices WHERE uid=?", [(u,) for u in gone])
        for src in sources:
            cap, floor = meta_get(con, f"tope_{src}"), meta_get(con, f"piso_{src}")
            if high and cap is not None:
                meta_set(con, f"tope_{src}", min(int(cap), int(high)))
            if low and floor is not None:
                meta_set(con, f"piso_{src}", max(int(floor), int(low)))
        if gone:
            meta_set(con, "data_version", now_iso())
    if gone:
        compact(con)
    return len(gone)


def compact(con):
    """Achica la base después de borrar mucho (y vacía el -wal)."""
    con.execute("VACUUM")
    con.execute("PRAGMA wal_checkpoint(TRUNCATE)")


def compact_if_loose(con):
    """Achica la base si quedó mucho lugar sin usar (un cuarto)."""
    free = con.execute("PRAGMA freelist_count").fetchone()[0]
    if free > con.execute("PRAGMA page_count").fetchone()[0] / 4:
        compact(con)
