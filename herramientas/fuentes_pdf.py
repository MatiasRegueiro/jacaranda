"""Prepara docs/fuentes/pdf.json: las letras del sitio, para el PDF.

El PDF de los favoritos (docs/js/pdf.js) lleva adentro las letras que
usa. Tienen que ser TrueType, y las del sitio están en WOFF2 (los
navegadores no saben pasarlas): acá se convierten, una sola vez, con lo
que hace falta para escribir (anchos y medidas). Solo se corre de nuevo
si cambian las letras del sitio (con fonttools, brotli y reportlab):

    python herramientas/fuentes_pdf.py
"""

import base64
import io
import json
from pathlib import Path

from fontTools import subset
from fontTools.pens.transformPen import TransformPen
from fontTools.pens.ttGlyphPen import TTGlyphPen
from fontTools.ttLib import TTFont
from reportlab.pdfbase import pdfmetrics

CARPETA = Path(__file__).resolve().parent.parent / "docs" / "fuentes"
FUENTES = {
    "normal": "instrument-sans-400",
    "fuerte": "instrument-sans-600",
    "titulo": "young-serif-400",
}
# WinAnsi: los 224 códigos que un PDF escribe con un byte por letra
LETRAS = [bytes([i]).decode("cp1252", "replace") for i in range(32, 256)]


def exponente(font, letra, base):
    """Agrega «²» o «³» si la letra no los trae (el 2 o el 3, chico)."""
    cmap = font.getBestCmap()
    if ord(letra) in cmap:
        return
    origen, glifos = cmap[ord(base)], font.getGlyphSet()
    alto = font["OS/2"].sCapHeight
    pen = TTGlyphPen(glifos)
    glifos[origen].draw(TransformPen(pen, (0.62, 0, 0, 0.62, 0, round(alto * 0.42))))
    nombre = {"²": "twosuperior", "³": "threesuperior"}[letra]
    font["glyf"][nombre] = pen.glyph()
    font["hmtx"][nombre] = (round(font["hmtx"][origen][0] * 0.62), 0)
    font["glyf"][nombre].recalcBounds(font["glyf"])
    for tabla in font["cmap"].tables:
        if tabla.isUnicode():
            tabla.cmap[ord(letra)] = nombre


def preparar(nombre):
    """Una fuente: el .ttf (en base64) y sus medidas, en milésimas."""
    font = TTFont(CARPETA / f"{nombre}.woff2")
    font.flavor = None
    if "GSUB" in font:
        del font["GSUB"]
    exponente(font, "²", "2")
    exponente(font, "³", "3")
    corta = subset.Subsetter(
        subset.Options(layout_features=[], hinting=False, name_IDs=[1, 2, 4, 6, 13, 14])
    )
    corta.populate(unicodes=[ord(c) for c in LETRAS if c != "\ufffd"])
    corta.subset(font)
    cmap, k = font.getBestCmap(), 1000 / font["head"].unitsPerEm
    out = io.BytesIO()
    font.save(out)
    head, os2 = font["head"], font["OS/2"]
    return {
        "nombre": font["name"].getDebugName(6),
        "anchos": [
            round(font["hmtx"][cmap[ord(c)]][0] * k) if ord(c) in cmap else 0 for c in LETRAS
        ],
        "caja": [round(v * k) for v in (head.xMin, head.yMin, head.xMax, head.yMax)],
        "sube": round(font["hhea"].ascent * k),
        "baja": round(font["hhea"].descent * k),
        "mayuscula": round(os2.sCapHeight * k),
        "ttf": base64.b64encode(out.getvalue()).decode(),
    }


def main():
    """Escribe pdf.json."""
    data = {k: preparar(f) for k, f in FUENTES.items()}
    # la de los casilleros para escribir: Helvetica, que todos los
    # lectores de PDF traen (con las letras que uno use)
    data["casillero"] = {
        "nombre": "Helvetica",
        "anchos": [round(pdfmetrics.stringWidth(c, "Helvetica", 1000)) for c in LETRAS],
    }
    (CARPETA / "pdf.json").write_text(json.dumps(data, separators=(",", ":")), "utf-8")
    print({k: len(v.get("ttf", "")) for k, v in data.items()})


if __name__ == "__main__":
    main()
