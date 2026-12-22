"""La altura de los edificios de la Ciudad, para la sombra en el mapa.

Sale de «Tejido Urbano» (Buenos Aires Data): el contorno de cada volumen
construido y su altura en metros, con datos hasta 2021 (ya no se
actualiza, así que se baja una sola vez). Se pasa a una grilla de 2 m
por lado, con la altura en metros de cada celda (un byte; 0 = sin
edificio), cortada en cuadrados de LADO x LADO. La página baja solo los
que rodean al departamento y calcula la sombra (docs/js/app/sombra.js).
"""

import gzip
import json
import shutil

from .geom import gkba_to_lnglat

# La misma zona que las demás grillas (capas.py); cada celda, unos 2 m
LON0, LON1, LAT0, LAT1 = -58.535, -58.330, -34.708, -34.525
DLON, DLAT = 0.0000218, 0.000018
W, H = round((LON1 - LON0) / DLON), round((LAT1 - LAT0) / DLAT)
LADO = 512
MIN_EDIFICIOS = 10_000  # con menos, el archivo vino mal


def rasgos(archivo, bloque=1 << 20):
    """Recorre los features de un GeoJSON enorme, de a uno.

    Lee el archivo de a pedazos: nunca está entero en memoria.
    """
    dec = json.JSONDecoder()
    with archivo.open(encoding="utf-8") as f:
        texto = f.read(bloque)
        i = texto.index("[", texto.index('"features"')) + 1
        while True:
            while i < len(texto) and texto[i] in " \t\r\n,":
                i += 1
            if texto[i : i + 1] == "]":
                return
            try:
                obj, i = dec.raw_decode(texto, i)
            except json.JSONDecodeError:  # quedó cortado: falta leer más
                mas = f.read(bloque)
                if not mas:
                    return
                texto, i = texto[i:] + mas, 0
                continue
            yield obj


def _altura(props):
    """La altura en metros enteros (1 a 255), o 0 si no la dice."""
    try:
        v = float(str(props.get("altura") or 0).replace(",", "."))
    except ValueError:
        return 0
    return min(255, max(1, round(v))) if v > 0 else 0


def _poligonos(geom):
    """Los polígonos de una geometría, en [longitud, latitud]."""
    coords = geom.get("coordinates") or []
    polys = [coords] if geom.get("type") == "Polygon" else coords
    if geom.get("type") not in ("Polygon", "MultiPolygon") or not polys or not polys[0]:
        return []
    if abs(polys[0][0][0][0]) < 180:
        return polys
    # en metros (Gauss-Krüger Buenos Aires), como otros de la Ciudad
    return [[[gkba_to_lnglat(p[0], p[1]) for p in ring] for ring in poly] for poly in polys]


def grilla(features, tramos):
    """(grilla, cuántos edificios): la altura de cada celda.

    tramos: capas.tramos, que dice qué celdas cubre cada polígono. Donde
    se enciman dos volúmenes queda el más alto.
    """
    grid, n = bytearray(W * H), 0
    for f in features:
        alto = _altura(f.get("properties") or {})
        polys = _poligonos(f.get("geometry") or {}) if alto else []
        if not polys:
            continue
        n += 1
        for r, c0, c1 in tramos(polys, W, H, DLON, DLAT):
            a, b = r * W + c0, r * W + c1 + 1
            antes = grid[a:b]
            nuevo = bytes([alto]) * (b - a)
            grid[a:b] = bytes(map(max, antes, nuevo)) if any(antes) else nuevo
    return grid, n


def guardar(grid, carpeta):
    """Escribe los cuadrados que tienen algo; devuelve sus nombres."""
    nueva = carpeta.with_name(carpeta.name + ".tmp")
    shutil.rmtree(nueva, ignore_errors=True)
    nueva.mkdir(parents=True)
    celdas = []
    for cy in range(0, H, LADO):
        for cx in range(0, W, LADO):
            filas = [
                bytes(grid[r * W + cx : r * W + min(cx + LADO, W)]).ljust(LADO, b"\0")
                for r in range(cy, min(cy + LADO, H))
            ]
            datos = b"".join(filas).ljust(LADO * LADO, b"\0")
            if any(datos):
                nombre = f"{cx // LADO}_{cy // LADO}"
                (nueva / f"{nombre}.bin.gz").write_bytes(gzip.compress(datos, 9, mtime=0))
                celdas.append(nombre)
    shutil.rmtree(carpeta, ignore_errors=True)
    nueva.rename(carpeta)
    return celdas


def armar(archivo, carpeta, tramos):
    """De tejido.geojson a los cuadrados; lo que necesita la página."""
    grid, n = grilla(rasgos(archivo), tramos)
    if n < MIN_EDIFICIOS:
        raise ValueError(f"tejido urbano: solo {n} edificios con altura")
    return {
        "lado": LADO,
        "lon0": LON0,
        "lat1": LAT1,
        "dlon": DLON,
        "dlat": DLAT,
        "celdas": guardar(grid, carpeta),
    }
