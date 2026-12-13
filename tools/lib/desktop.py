"""Run only a dedicated Chromium on a new, non-interactive Windows desktop.
Never switch the user's desktop or inject global keyboard/mouse events.
"""
import ctypes as C
from ctypes import wintypes as W
import json
import subprocess
import sys
import threading
import time
import uuid

user = C.WinDLL("user32", use_last_error=True)
kernel = C.WinDLL("kernel32", use_last_error=True)
user.CreateDesktopW.restype = W.HANDLE
user.SetThreadDesktop.argtypes = [W.HANDLE]
user.GetWindowThreadProcessId.argtypes = [W.HWND, C.POINTER(W.DWORD)]
kernel.WaitForSingleObject.argtypes = [W.HANDLE, W.DWORD]
kernel.TerminateProcess.argtypes = [W.HANDLE, W.UINT]
user.SetFocus.argtypes = [W.HWND]
user.SetActiveWindow.argtypes = [W.HWND]
user.PostMessageW.argtypes = [W.HWND, W.UINT, W.WPARAM, W.LPARAM]
user.GetClassNameW.argtypes = [W.HWND, W.LPWSTR, C.c_int]
user.GetWindowTextW.argtypes = [W.HWND, W.LPWSTR, C.c_int]
user.IsWindowVisible.argtypes = [W.HWND]

class Start(C.Structure):
    _fields_ = ([("cb", W.DWORD), ("reserved", W.LPWSTR), ("desktop", W.LPWSTR),
                 ("title", W.LPWSTR), ("params", W.DWORD*8),
                 ("show", W.WORD), ("size", W.WORD), ("data", W.LPVOID),
                 ("handles", W.HANDLE*3)])

class Process(C.Structure):
    _fields_ = [("process", W.HANDLE), ("thread", W.HANDLE),
                ("pid", W.DWORD), ("tid", W.DWORD)]

def require(ok):
    if not ok:
        raise C.WinError(C.get_last_error())

name = "BrowserVFSTest-" + uuid.uuid4().hex
desk = user.CreateDesktopW(name, None, None, 0, 0x01ff, None)
require(desk)
require(user.SetThreadDesktop(desk))
if not any(a.startswith("--user-data-dir=") and "profile-" in a for a in sys.argv):
    raise ValueError("Dedicated test profile required")
si, pi = Start(), Process()
si.cb = C.sizeof(si)
si.desktop = name
args = C.create_unicode_buffer(subprocess.list2cmdline(sys.argv[1:]))
require(kernel.CreateProcessW(sys.argv[1], args, None, None, False, 0, None, None,
                              C.byref(si), C.byref(pi)))

def inventory():
    windows = []
    @C.WINFUNCTYPE(W.BOOL, W.HWND, W.LPARAM)
    def collect(hwnd, _):
        pid = W.DWORD()
        tid = user.GetWindowThreadProcessId(hwnd, C.byref(pid))
        title, cls = C.create_unicode_buffer(256), C.create_unicode_buffer(80)
        user.GetClassNameW(hwnd, cls, 80)
        if pid.value == pi.pid and user.IsWindowVisible(hwnd) and cls.value.startswith("Chrome_WidgetWin"):
            user.GetWindowTextW(hwnd, title, 256)
            rect = W.RECT()
            user.GetClientRect(W.HWND(hwnd), C.byref(rect))
            windows.append((hwnd, tid, title.value, cls.value, rect.right, rect.bottom))
        return True
    require(user.EnumDesktopWindows(W.HANDLE(desk), collect, 0))
    return windows

def capture(hwnd):
    # Capture just the verified test window. The active desktop is never sampled.
    from PIL import Image
    from pathlib import Path
    g = C.WinDLL("gdi32")
    g.CreateCompatibleDC.restype = g.CreateCompatibleBitmap.restype = g.SelectObject.restype = W.HANDLE
    user.GetDC.restype = W.HANDLE
    rect = W.RECT()
    h = W.HWND(hwnd)
    require(user.GetClientRect(h, C.byref(rect)))
    width, height = rect.right, rect.bottom
    dc = W.HANDLE(user.GetDC(h))
    mem = W.HANDLE(g.CreateCompatibleDC(dc))
    bitmap = W.HANDLE(g.CreateCompatibleBitmap(dc,width,height))
    old = W.HANDLE(g.SelectObject(mem,bitmap))
    try:
        require(user.PrintWindow(h,mem,3))
        header = (C.c_int*10)(40,width,-height,(32<<16)+1)
        pixels = C.create_string_buffer(width*height*4)
        require(g.GetDIBits(mem,bitmap,0,height,pixels,C.byref(header),0))
        Image.frombytes("RGB",(width,height),pixels.raw,"raw","BGRX").save(Path(".agent/runtime/window.png"))
    finally:
        g.SelectObject(mem,old)
        g.DeleteObject(bitmap)
        g.DeleteDC(mem)
        user.ReleaseDC(h,dc)

def dispatch(message):
    windows = inventory()
    if message[0] == "list":
        return windows
    hwnd, tid, *_ = next(w for w in windows if w[0] == message[1])
    if message[0]=="capture":
        capture(hwnd)
        return True
    current = kernel.GetCurrentThreadId()
    require(user.AttachThreadInput(current, tid, True))
    keys = (C.c_ubyte*256)()
    try:
        user.SetActiveWindow(hwnd)
        user.SetFocus(hwnd)
        if message[0] == "key":
            vk = message[2]
            for mod in message[3:]:
                keys[mod] = 128
            require(user.SetKeyboardState(keys))
            scan = user.MapVirtualKeyW(vk, 0) << 16
            alt = 18 in message[3:]
            down = 0x104 if alt else 0x100
            flags = scan | 1 | ((1<<29) if alt else 0)
            require(user.PostMessageW(hwnd, down, vk, flags))
            time.sleep(.06)
            if not (alt and vk == 115 and not user.IsWindow(hwnd)):
                require(user.PostMessageW(hwnd, down+1, vk, flags | 0xc0000000))
        elif message[0] == "text":
            for char in message[2]:
                require(user.PostMessageW(hwnd, 0x102, ord(char), 1))
        elif message[0] == "resize":
            require(user.MoveWindow(W.HWND(hwnd), *message[2:], True))
        elif message[0] == "click":
            xy = message[2] | (message[3] << 16)
            for msg, flags in [(0x200,0),(0x201,1),(0x202,0)]:
                require(user.PostMessageW(hwnd,msg,flags,xy))
                time.sleep(.04)
        time.sleep(.1)
    finally:
        user.SetKeyboardState((C.c_ubyte*256)())
        user.AttachThreadInput(current,tid,False)
    return True

def commands():
    require(user.SetThreadDesktop(desk))
    for line in sys.stdin:
        try:
            print(json.dumps({"result":dispatch(json.loads(line))}), flush=True)
        except Exception as e:
            print(json.dumps({"error":repr(e)}), flush=True)
    if kernel.WaitForSingleObject(pi.process, 1000):
        kernel.TerminateProcess(pi.process, 1)

threading.Thread(target=commands, daemon=True).start()
if kernel.WaitForSingleObject(pi.process, 180000):
    kernel.TerminateProcess(pi.process, 1)
    raise TimeoutError("Isolated desktop deadline")
