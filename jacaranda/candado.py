"""Candados entre procesos de la PC (con un archivo cada uno).

Con dos «runners» en la PC, una tarea de Zonaprop puede correr mientras
busca. Los candados evitan que las dos usen a la vez el Chrome de la
misma cuenta (Chrome no abre dos veces el mismo perfil) o publiquen al
mismo tiempo (la última borraría lo de la otra). La que llega segunda
espera. El sistema suelta el candado si el proceso termina, aunque sea
de golpe: no quedan trabados.
"""

import asyncio
import contextlib
import os
import time

from .common import DATA, slugify

try:  # Windows
    import msvcrt
except ImportError:  # Linux y macOS
    import fcntl

    msvcrt = None

LOCKS = DATA / "candados"


class BusyError(Exception):
    """El candado sigue tomado después de esperar."""


def _open(name):
    LOCKS.mkdir(parents=True, exist_ok=True)
    return os.open(LOCKS / f"{slugify(name) or 'candado'}.lock", os.O_RDWR | os.O_CREAT, 0o600)


def _take(fd):
    """Toma el candado si está libre (sin esperar)."""
    try:
        if msvcrt:
            os.lseek(fd, 0, os.SEEK_SET)
            msvcrt.locking(fd, msvcrt.LK_NBLCK, 1)
        else:
            fcntl.flock(fd, fcntl.LOCK_EX | fcntl.LOCK_NB)
    except OSError:
        return False
    return True


def _drop(fd):
    try:
        if msvcrt:
            os.lseek(fd, 0, os.SEEK_SET)
            msvcrt.locking(fd, msvcrt.LK_UNLCK, 1)
        else:
            fcntl.flock(fd, fcntl.LOCK_UN)
    finally:
        os.close(fd)


def _wait_msg(log, why):
    if log and why:
        log(f"Espero a que termine otra tarea de la PC ({why})…")


@contextlib.contextmanager
def lock(name, wait=600.0, log=None, why=""):
    """Toma el candado (espera `wait` segundos; si no, BusyError)."""
    fd, end, told = _open(name), time.monotonic() + wait, False
    while not _take(fd):
        if time.monotonic() >= end:
            os.close(fd)
            raise BusyError(name)
        if not told:
            _wait_msg(log, why)
            told = True
        time.sleep(0.5)
    try:
        yield
    finally:
        _drop(fd)


@contextlib.asynccontextmanager
async def alock(name, wait=600.0, log=None, why=""):
    """Como lock, sin frenar lo demás mientras espera."""
    fd, end, told = _open(name), time.monotonic() + wait, False
    while not _take(fd):
        if time.monotonic() >= end:
            os.close(fd)
            raise BusyError(name)
        if not told:
            _wait_msg(log, why)
            told = True
        await asyncio.sleep(0.5)
    try:
        yield
    finally:
        _drop(fd)
