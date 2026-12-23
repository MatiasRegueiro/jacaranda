"""El índice para buscar por texto en la página.

De cada palabra que aparece en los avisos, qué departamentos la dicen.
Pesa menos de la mitad que las palabras de cada departamento, y para
buscar no hay que recorrerlos todos. Es buscar.bin.gz:

- 4 bytes: cuánto mide lo que sigue (de menor a mayor peso).
- Un JSON: {"ids": [departamento, ...], "palabras": "a balcon ..."},
  las palabras en orden alfabético.
- De cada palabra, en ese orden, los números de sus departamentos (su
  lugar en ids, desde 1): cada uno, como la diferencia con el anterior,
  de a 7 bits (el octavo dice si sigue). Un 0 cierra la lista.

Lo lee docs/js/indice.js.
"""

import json
import re

from .normalize import fold

_PALABRA = re.compile(r"[a-z0-9]+(?:[.,]\d+)*")


def words(text):
    """Las palabras distintas de un texto, sin mayúsculas ni tildes.

    La página busca las que empiezan con lo que se escribe («balc»
    encuentra «balcón», y «sum» no encuentra «consumo»), así que alcanza
    con cada una una vez.
    """
    return set(_PALABRA.findall(fold(text)))


def _varint(n):
    out = bytearray()
    while n > 127:
        out.append(n & 127 | 128)
        n >>= 7
    out.append(n)
    return bytes(out)


def index(texts):
    """El índice de {departamento: texto}."""
    where = {}
    for i, text in enumerate(texts.values(), 1):
        for w in words(text):
            where.setdefault(w, []).append(i)
    vocab = sorted(where)
    head = {"ids": list(texts), "palabras": " ".join(vocab)}
    head = json.dumps(head, ensure_ascii=False, separators=(",", ":")).encode()
    known = [_varint(n) for n in range(len(texts) + 1)]
    parts = [len(head).to_bytes(4, "little"), head]
    for w in vocab:
        before = 0
        for i in where[w]:
            parts.append(known[i - before])
            before = i
        parts.append(b"\0")
    return b"".join(parts)
