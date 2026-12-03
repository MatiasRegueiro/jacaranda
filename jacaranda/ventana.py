"""Oculta la ventana del navegador que usa la búsqueda (solo Windows).

Chrome o Edge tienen que correr con ventana (sin ventana, algunos
portales lo detectan como robot y no muestran los avisos). Para que no
moleste, Jacarandá la saca de la pantalla y de la barra de tareas
mientras busca, y la vuelve a mostrar solo si un portal pide confirmar
que no sos un robot.

Se ocultan únicamente las ventanas de los navegadores que abrió la
búsqueda (los que dependen de este proceso): el Chrome que estés usando
no se toca.
"""

import ctypes
import os
import sys

WINDOWS = sys.platform == "win32"
BROWSERS = ("chrome.exe", "msedge.exe", "chromium.exe")
SW_HIDE, SW_SHOWNORMAL = 0, 1
GW_OWNER = 4
TH32CS_SNAPPROCESS = 0x2

if WINDOWS:  # pragma: no cover (solo se usa en Windows)
    from ctypes import wintypes

    class _Entry(ctypes.Structure):
        _fields_ = [  # noqa: RUF012 (estructura de Windows)
            ("dwSize", wintypes.DWORD),
            ("cntUsage", wintypes.DWORD),
            ("th32ProcessID", wintypes.DWORD),
            ("th32DefaultHeapID", ctypes.c_size_t),
            ("th32ModuleID", wintypes.DWORD),
            ("cntThreads", wintypes.DWORD),
            ("th32ParentProcessID", wintypes.DWORD),
            ("pcPriClassBase", ctypes.c_long),
            ("dwFlags", wintypes.DWORD),
            ("szExeFile", ctypes.c_wchar * 260),
        ]

    _ENUM = ctypes.WINFUNCTYPE(wintypes.BOOL, wintypes.HWND, wintypes.LPARAM)


def _processes():
    """{pid: (pid del padre, nombre del programa en minúsculas)}."""
    k32 = ctypes.windll.kernel32
    k32.CreateToolhelp32Snapshot.restype = wintypes.HANDLE
    snap = k32.CreateToolhelp32Snapshot(TH32CS_SNAPPROCESS, 0)
    if not snap or snap == wintypes.HANDLE(-1).value:
        return {}
    out = {}
    try:
        e = _Entry()
        e.dwSize = ctypes.sizeof(_Entry)
        ok = k32.Process32FirstW(snap, ctypes.byref(e))
        while ok:
            out[e.th32ProcessID] = (e.th32ParentProcessID, e.szExeFile.lower())
            ok = k32.Process32NextW(snap, ctypes.byref(e))
    finally:
        k32.CloseHandle(snap)
    return out


def browser_pids(root=None):
    """Procesos de Chrome o Edge que abrió este proceso (o un hijo)."""
    procs = _processes()
    kids = {}
    for pid, (ppid, _) in procs.items():
        if pid != ppid:
            kids.setdefault(ppid, []).append(pid)
    out, seen, stack = set(), set(), [root or os.getpid()]
    while stack:
        for c in kids.get(stack.pop(), []):
            if c in seen:  # Windows reutiliza números de proceso
                continue
            seen.add(c)
            stack.append(c)
            if procs[c][1] in BROWSERS:
                out.add(c)
    return out


def _windows(pids):
    """Ventanas principales (con título) de esos procesos."""
    user32 = ctypes.windll.user32
    found = []

    def cb(hwnd, _):
        pid = wintypes.DWORD()
        user32.GetWindowThreadProcessId(hwnd, ctypes.byref(pid))
        if pid.value in pids and not user32.GetWindow(hwnd, GW_OWNER):
            cls = ctypes.create_unicode_buffer(64)
            user32.GetClassNameW(hwnd, cls, 64)
            if cls.value.startswith("Chrome_WidgetWin") and user32.GetWindowTextLengthW(hwnd):
                found.append(hwnd)
        return True

    user32.EnumWindows(_ENUM(cb), 0)
    return found


class Hider:
    """Mantiene ocultas las ventanas del navegador de la búsqueda."""

    def __init__(self):
        """Arranca sin ventanas ocultas."""
        self.hidden = set()
        self.showing = 0  # portales esperando que tildes la verificación
        self.pids = set()
        self.ok = WINDOWS

    def tick(self, refresh_pids=False):
        """Oculta las ventanas nuevas (si no hay que mostrarlas)."""
        if not self.ok or self.showing:
            return 0
        try:
            if refresh_pids or not self.pids:
                self.pids = browser_pids()
            user32 = ctypes.windll.user32
            n = 0
            for hwnd in _windows(self.pids):
                if user32.IsWindowVisible(hwnd):
                    user32.ShowWindow(hwnd, SW_HIDE)
                    self.hidden.add(hwnd)
                    n += 1
            return n
        except Exception:  # sin acceso a las ventanas: queda minimizada, como antes
            self.ok = False
            return 0

    def show(self):
        """Muestra las ventanas ocultas (para tildar una casilla)."""
        self.showing += 1
        if not WINDOWS:
            return
        try:
            user32 = ctypes.windll.user32
            for hwnd in list(self.hidden):
                if user32.IsWindow(hwnd):
                    user32.ShowWindow(hwnd, SW_SHOWNORMAL)
                    user32.SetForegroundWindow(hwnd)
        except Exception:  # noqa: S110 (si no se puede, el navegador la muestra igual)
            pass

    def done(self):
        """Ya se superó la verificación: se vuelve a ocultar."""
        self.showing = max(0, self.showing - 1)
