"""Envía una tecla a la ventana enfocada mediante XTEST (Chrome gráfico en X11)."""

import ctypes as c
import os
import re
import subprocess
import sys
import time

x11 = c.CDLL("libX11.so.6")
xtest = c.CDLL("libXtst.so.6")
x11.XOpenDisplay.argtypes = [c.c_char_p]
x11.XOpenDisplay.restype = c.c_void_p
x11.XStringToKeysym.argtypes = [c.c_char_p]
x11.XStringToKeysym.restype = c.c_ulong
x11.XKeysymToKeycode.argtypes = [c.c_void_p, c.c_ulong]
x11.XKeysymToKeycode.restype = c.c_ubyte
x11.XSync.argtypes = [c.c_void_p, c.c_int]
x11.XCloseDisplay.argtypes = [c.c_void_p]
x11.XDefaultRootWindow.argtypes = [c.c_void_p]
x11.XDefaultRootWindow.restype = c.c_ulong
x11.XInternAtom.argtypes = [c.c_void_p, c.c_char_p, c.c_int]
x11.XInternAtom.restype = c.c_ulong
x11.XSendEvent.argtypes = [c.c_void_p, c.c_ulong, c.c_int, c.c_long, c.c_void_p]
xtest.XTestFakeKeyEvent.argtypes = [c.c_void_p, c.c_uint, c.c_int, c.c_ulong]


class ClientMessage(c.Structure):
    _fields_ = [
        ("type", c.c_int),
        ("serial", c.c_ulong),
        ("send_event", c.c_int),
        ("display", c.c_void_p),
        ("window", c.c_ulong),
        ("message_type", c.c_ulong),
        ("format", c.c_int),
        ("data", c.c_long * 5),
    ]


def windows(prop):
    result = subprocess.check_output(["xprop", "-root", prop], text=True)
    return [int(window, 16) for window in re.findall(r"0x[0-9a-f]+", result)]


def focus_chrome(display):
    pid = os.environ["WASM_CHROME_PID"]
    for window in windows("_NET_CLIENT_LIST"):
        owner = subprocess.check_output(["xprop", "-id", hex(window), "_NET_WM_PID"], text=True)
        if owner.strip().endswith("= " + pid):
            break
    else:
        sys.exit("No se encontró la ventana de Chrome del recorrido")
    if window in windows("_NET_ACTIVE_WINDOW"):
        return
    atom = x11.XInternAtom(display, b"_NET_ACTIVE_WINDOW", 0)
    event = ClientMessage(33, 0, 1, display, window, atom, 32, (c.c_long * 5)(2))
    mask = (1 << 20) | (1 << 19)  # SubstructureRedirectMask | SubstructureNotifyMask
    x11.XSendEvent(display, x11.XDefaultRootWindow(display), 0, mask, c.byref(event))
    x11.XSync(display, 0)
    for _ in range(20):
        time.sleep(.1)
        if window in windows("_NET_ACTIVE_WINDOW"):
            return
    sys.exit("Chrome de prueba no obtuvo el foco de X11")


display = x11.XOpenDisplay(None)
if not display:
    sys.exit("No se pudo abrir el escritorio X11")
try:
    focus_chrome(display)
    if len(sys.argv) == 1:
        sys.exit(0)
    keycode = x11.XKeysymToKeycode(display, x11.XStringToKeysym(sys.argv[1].encode()))
    if not keycode:
        sys.exit(f"Tecla X11 desconocida: {sys.argv[1]}")
    for pressed in (1, 0):
        if not xtest.XTestFakeKeyEvent(display, keycode, pressed, 0):
            sys.exit("XTEST no pudo enviar la tecla")
        x11.XSync(display, 0)
        time.sleep(0.12)
finally:
    x11.XCloseDisplay(display)
