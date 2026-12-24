"""Oculta la ventana del navegador que usa la búsqueda (solo Windows).

Chrome o Edge tienen que correr con ventana (sin ventana, algunos
portales lo detectan como robot y no muestran los avisos). Para que no
moleste, Jacarandá la saca de la pantalla y de la barra de tareas
mientras busca.

Chrome vuelve a mostrar la ventana cada vez que abre una pestaña. Por
eso no alcanza con mirar cada tanto: se le pide a Windows que avise
cuando se crea o se muestra una, y se la deja transparente antes de que
llegue a dibujarse.

Se ocultan únicamente las ventanas de los navegadores que abrió la
búsqueda (los que dependen de este proceso): el Chrome que estés usando
no se toca.
"""

import ctypes
import os
import sys
import threading

WINDOWS = sys.platform == "win32"
BROWSERS = ("chrome.exe", "msedge.exe", "chromium.exe")
SW_HIDE = 0
GW_OWNER = 4
TH32CS_SNAPPROCESS = 0x2
GWL_EXSTYLE, WS_EX_LAYERED, LWA_ALPHA = -20, 0x80000, 0x2
EVENT_CREATE, EVENT_SHOW = 0x8000, 0x8002
WM_QUIT = 0x12
# Dónde abre el navegador: fuera de la pantalla, por el instante que
# tarda en avisar Windows. Ya oculta, va a un lugar común (la página del
# portal puede preguntar dónde está la ventana).
AWAY, HOME = -32000, 10
# sin cambiar el tamaño ni el orden, ni activarla; con el borde de nuevo
SWP_FLAGS = 0x1 | 0x4 | 0x10 | 0x20

if WINDOWS:  # pragma: no cover (solo se usa en Windows)
    from ctypes import wintypes

    class _Entry(ctypes.Structure):
        _fields_ = [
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
    _EVENT = ctypes.WINFUNCTYPE(
        None,
        wintypes.HANDLE,
        wintypes.DWORD,
        wintypes.HWND,
        wintypes.LONG,
        wintypes.LONG,
        wintypes.DWORD,
        wintypes.DWORD,
    )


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


def _pid(hwnd):
    pid = wintypes.DWORD()
    ctypes.windll.user32.GetWindowThreadProcessId(hwnd, ctypes.byref(pid))
    return pid.value


def _is_main(hwnd):
    """Si es una ventana principal de Chrome o Edge (no un menú)."""
    user32 = ctypes.windll.user32
    name = ctypes.create_unicode_buffer(64)
    user32.GetClassNameW(hwnd, name, 64)
    return name.value.startswith("Chrome_WidgetWin") and not user32.GetWindow(hwnd, GW_OWNER)


def _transparent(hwnd):
    user32 = ctypes.windll.user32
    style = user32.GetWindowLongW(hwnd, GWL_EXSTYLE)
    user32.SetWindowLongW(hwnd, GWL_EXSTYLE, style | WS_EX_LAYERED)
    user32.SetLayeredWindowAttributes(hwnd, 0, 0, LWA_ALPHA)


def _hide(hwnd):
    user32 = ctypes.windll.user32
    _transparent(hwnd)
    user32.ShowWindow(hwnd, SW_HIDE)
    place = wintypes.RECT()
    user32.GetWindowRect(hwnd, ctypes.byref(place))
    if place.left < AWAY // 2:
        user32.SetWindowPos(hwnd, None, HOME, HOME, 0, 0, SWP_FLAGS)


def _windows(pids):
    """Ventanas principales (con título) de esos procesos."""
    user32 = ctypes.windll.user32
    found = []

    def cb(hwnd, _):
        if _pid(hwnd) in pids and _is_main(hwnd) and user32.GetWindowTextLengthW(hwnd):
            found.append(hwnd)
        return True

    user32.EnumWindows(_ENUM(cb), 0)
    return found


class Hider:
    """Mantiene ocultas las ventanas del navegador de la búsqueda."""

    def __init__(self):
        """Arranca sin ventanas ocultas."""
        self.hidden = set()
        self.pids = set()
        self.others = set()  # navegadores que no abrió la búsqueda
        self.ok = WINDOWS
        self._thread = None
        self._ready = threading.Event()

    def start(self):
        """Empieza a mirar (antes de abrir el navegador)."""
        if self.ok and not self._thread:
            self._thread = threading.Thread(target=self._watch, daemon=True)
            self._thread.start()
            self._ready.wait(2)

    def stop(self):
        """Deja de mirar."""
        if self._thread:
            ctypes.windll.user32.PostThreadMessageW(self._thread.native_id, WM_QUIT, 0, 0)
            self._thread.join(2)
            self._thread = None

    def _watch(self):
        user32 = ctypes.windll.user32
        user32.SetWinEventHook.restype = wintypes.HANDLE

        def on_event(_hook, event, hwnd, obj, *_):
            # (obj 0: la ventana misma, y no algo de adentro)
            if obj or event not in (EVENT_CREATE, EVENT_SHOW):
                return
            if _is_main(hwnd) and self._mine(_pid(hwnd)):
                if event == EVENT_SHOW:
                    _hide(hwnd)
                    self.hidden.add(hwnd)
                else:
                    _transparent(hwnd)

        callback = _EVENT(on_event)
        hook = user32.SetWinEventHook(EVENT_CREATE, EVENT_SHOW, None, callback, 0, 0, 0)
        msg = wintypes.MSG()
        user32.PeekMessageW(ctypes.byref(msg), None, 0, 0, 0)  # (arma la cola de mensajes)
        self._ready.set()
        while user32.GetMessageW(ctypes.byref(msg), None, 0, 0) > 0:
            user32.DispatchMessageW(ctypes.byref(msg))
        user32.UnhookWinEvent(wintypes.HANDLE(hook))

    def _mine(self, pid):
        """Si ese navegador lo abrió la búsqueda."""
        if pid not in self.pids and pid not in self.others:
            self.pids = browser_pids()
            if pid not in self.pids:
                self.others.add(pid)
        return pid in self.pids

    def tick(self, refresh_pids=False):
        """Oculta las que hayan quedado a la vista. Cuántas maneja."""
        if not self.ok:
            return 0
        try:
            if refresh_pids or not self.pids:
                self.pids = browser_pids()
                self.others.clear()  # (Windows reutiliza los números)
            user32 = ctypes.windll.user32
            n = 0
            for hwnd in _windows(self.pids):
                if user32.IsWindowVisible(hwnd):
                    _hide(hwnd)
                    self.hidden.add(hwnd)
                n += hwnd in self.hidden
            return n
        except Exception:  # sin acceso a las ventanas: queda fuera de la pantalla
            self.ok = False
            return 0
