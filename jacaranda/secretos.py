"""Contraseñas y claves guardadas en la PC de la búsqueda.

En Windows van al Administrador de credenciales (Panel de control →
Administrador de credenciales → Credenciales de Windows, las que
empiezan con «Jacarandá/»): Windows las guarda cifradas con la cuenta
de la persona, y solo esa cuenta, en esta PC, las puede leer. En otros
sistemas (para probar el programa) van a un archivo de la carpeta de
datos que solo puede leer su dueño.

    save("Zonaprop/Matías", "matias@ejemplo.com", "la contraseña")
    load("Zonaprop/Matías")  # → ("matias@ejemplo.com", "la contraseña")
    delete("Zonaprop/Matías")
"""

import base64
import ctypes
import json
import os
import sys

from .common import DATA

PREFIX = "Jacarandá/"
# lo más que entra en una credencial de Windows (en bytes)
MAX_BYTES = 5 * 512
FILE = DATA / "secretos.json"


class SecretError(Exception):
    """No se pudo guardar o leer un secreto."""


if sys.platform == "win32":
    from ctypes import wintypes

    class _FileTime(ctypes.Structure):
        _fields_ = (("dwLowDateTime", wintypes.DWORD), ("dwHighDateTime", wintypes.DWORD))

    class _Credential(ctypes.Structure):
        _fields_ = (
            ("Flags", wintypes.DWORD),
            ("Type", wintypes.DWORD),
            ("TargetName", wintypes.LPWSTR),
            ("Comment", wintypes.LPWSTR),
            ("LastWritten", _FileTime),
            ("CredentialBlobSize", wintypes.DWORD),
            ("CredentialBlob", ctypes.POINTER(ctypes.c_ubyte)),
            ("Persist", wintypes.DWORD),
            ("AttributeCount", wintypes.DWORD),
            ("Attributes", ctypes.c_void_p),
            ("TargetAlias", wintypes.LPWSTR),
            ("UserName", wintypes.LPWSTR),
        )

    _PCRED = ctypes.POINTER(_Credential)
    _adv = ctypes.WinDLL("advapi32", use_last_error=True)
    _adv.CredWriteW.argtypes = (_PCRED, wintypes.DWORD)
    _adv.CredWriteW.restype = wintypes.BOOL
    _adv.CredReadW.argtypes = (
        wintypes.LPCWSTR,
        wintypes.DWORD,
        wintypes.DWORD,
        ctypes.POINTER(_PCRED),
    )
    _adv.CredReadW.restype = wintypes.BOOL
    _adv.CredDeleteW.argtypes = (wintypes.LPCWSTR, wintypes.DWORD, wintypes.DWORD)
    _adv.CredDeleteW.restype = wintypes.BOOL
    _adv.CredFree.argtypes = (ctypes.c_void_p,)
    _adv.CredFree.restype = None

    GENERIC = 1  # CRED_TYPE_GENERIC
    LOCAL_MACHINE = 2  # CRED_PERSIST_LOCAL_MACHINE: esta PC, esta cuenta de Windows
    NOT_FOUND = 1168  # ERROR_NOT_FOUND

    def _write(target, user, data):
        blob = (ctypes.c_ubyte * len(data)).from_buffer_copy(data)
        cred = _Credential(
            Type=GENERIC,
            TargetName=target,
            UserName=user,
            CredentialBlobSize=len(data),
            CredentialBlob=ctypes.cast(blob, ctypes.POINTER(ctypes.c_ubyte)),
            Persist=LOCAL_MACHINE,
        )
        if not _adv.CredWriteW(ctypes.byref(cred), 0):
            raise SecretError(f"Windows no la guardó ({ctypes.get_last_error()})")

    def _read(target):
        p = _PCRED()
        if not _adv.CredReadW(target, GENERIC, 0, ctypes.byref(p)):
            err = ctypes.get_last_error()
            if err == NOT_FOUND:
                return None
            raise SecretError(f"Windows no la dejó leer ({err})")
        try:
            c = p.contents
            return c.UserName or "", ctypes.string_at(c.CredentialBlob, c.CredentialBlobSize)
        finally:
            _adv.CredFree(p)

    def _remove(target):
        if not _adv.CredDeleteW(target, GENERIC, 0) and ctypes.get_last_error() != NOT_FOUND:
            raise SecretError(f"Windows no la dejó borrar ({ctypes.get_last_error()})")

else:

    def _all():
        try:
            return json.loads(FILE.read_text("utf-8"))
        except FileNotFoundError:
            return {}

    def _put(data):
        tmp = FILE.with_suffix(".tmp")
        fd = os.open(tmp, os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600)
        with os.fdopen(fd, "w", encoding="utf-8") as f:
            json.dump(data, f)
        tmp.replace(FILE)

    def _write(target, user, data):
        _put({**_all(), target: [user, base64.b64encode(data).decode()]})

    def _read(target):
        item = _all().get(target)
        return (item[0], base64.b64decode(item[1])) if item else None

    def _remove(target):
        data = _all()
        if data.pop(target, None) is not None:
            _put(data)


def save(name, user, secret):
    """Guarda un secreto (texto) con su usuario (reemplaza otro)."""
    data = secret.encode("utf-8")
    if not data or len(data) > MAX_BYTES:
        raise SecretError("vacío o demasiado largo")
    _write(PREFIX + name, user, data)


def load(name):
    """(usuario, secreto) o None si no está guardado."""
    item = _read(PREFIX + name)
    return (item[0], item[1].decode("utf-8")) if item else None


def delete(name):
    """Lo borra (si no estaba, no pasa nada)."""
    _remove(PREFIX + name)
