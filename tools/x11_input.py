#!/usr/bin/env python3
import argparse
import time
from Xlib import X, XK, display as xdisplay
from Xlib.ext import xtest

ALIASES = {
    "ctrl": "Control_L",
    "control": "Control_L",
    "shift": "Shift_L",
    "alt": "Alt_L",
    "enter": "Return",
    "return": "Return",
    "esc": "Escape",
    "escape": "Escape",
    "tab": "Tab",
    "home": "Home",
    "down": "Down",
    "up": "Up",
    "left": "Left",
    "right": "Right",
}

def find_chromium_window(d):
    root = d.screen().root
    stack = list(root.query_tree().children)
    best = None
    while stack:
        win = stack.pop()
        try:
            wm_class = win.get_wm_class() or ()
            name = win.get_wm_name() or ""
            geom = win.get_geometry()
            if any("chromium" in str(part).lower() for part in wm_class) or "chromium" in str(name).lower():
                area = geom.width * geom.height
                if best is None or area > best[0]:
                    best = (area, win)
            stack.extend(win.query_tree().children)
        except Exception:
            pass
    if best is None:
        raise RuntimeError("No Chromium X11 window found")
    return best[1]

def focus(d):
    win = find_chromium_window(d)
    try:
        win.configure(stack_mode=X.Above)
        win.set_input_focus(X.RevertToParent, X.CurrentTime)
        d.sync()
    except Exception:
        pass
    time.sleep(0.08)

def keycode_for_keysym(d, keysym):
    info = d.display.info
    first = info.min_keycode
    count = info.max_keycode - first + 1
    mapping = d.get_keyboard_mapping(first, count)
    for offset, syms in enumerate(mapping):
        for index, sym in enumerate(syms):
            if sym == keysym:
                return first + offset, (index % 2 == 1)
    code = d.keysym_to_keycode(keysym)
    if code:
        return code, False
    raise RuntimeError(f"No keycode for keysym {keysym}")

def name_to_keysym(name):
    lower = name.lower()
    canonical = ALIASES.get(lower, name)
    if lower.startswith("f") and lower[1:].isdigit():
        canonical = lower.upper()
    keysym = XK.string_to_keysym(canonical)
    if not keysym and len(canonical) == 1:
        keysym = ord(canonical)
    if not keysym:
        raise RuntimeError(f"Unknown key {name}")
    return keysym

def press(d, code):
    xtest.fake_input(d, X.KeyPress, code)
    d.sync()

def release(d, code):
    xtest.fake_input(d, X.KeyRelease, code)
    d.sync()

def tap_name(d, name):
    keysym = name_to_keysym(name)
    code, needs_shift = keycode_for_keysym(d, keysym)
    shift_code = keycode_for_keysym(d, name_to_keysym("shift"))[0]
    if needs_shift:
        press(d, shift_code)
    press(d, code)
    release(d, code)
    if needs_shift:
        release(d, shift_code)
    time.sleep(0.03)

def combo(d, names):
    codes = []
    for name in names:
        code, _ = keycode_for_keysym(d, name_to_keysym(name))
        codes.append(code)
    for code in codes[:-1]:
        press(d, code)
    press(d, codes[-1])
    release(d, codes[-1])
    for code in reversed(codes[:-1]):
        release(d, code)
    time.sleep(0.08)

def screenshot(d, path):
    from PIL import Image
    root = d.screen().root
    geom = root.get_geometry()
    raw = root.get_image(0, 0, geom.width, geom.height, X.ZPixmap, 0xffffffff)
    image = Image.frombytes("RGB", (geom.width, geom.height), raw.data, "raw", "BGRX")
    image.save(path)

def click(d, x, y, button=1):
    root = d.screen().root
    root.warp_pointer(x, y)
    d.sync()
    time.sleep(0.08)
    xtest.fake_input(d, X.ButtonPress, button)
    xtest.fake_input(d, X.ButtonRelease, button)
    d.sync()
    time.sleep(0.12)

def type_text(d, text):
    shift_code = keycode_for_keysym(d, name_to_keysym("shift"))[0]
    for char in text:
        keysym = XK.string_to_keysym(char)
        if not keysym:
            keysym = ord(char)
        code, needs_shift = keycode_for_keysym(d, keysym)
        if needs_shift:
            press(d, shift_code)
        press(d, code)
        release(d, code)
        if needs_shift:
            release(d, shift_code)
        time.sleep(0.008)

def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--display", required=True)
    sub = parser.add_subparsers(dest="cmd", required=True)
    p = sub.add_parser("combo"); p.add_argument("keys", nargs="+")
    p = sub.add_parser("key"); p.add_argument("key")
    p = sub.add_parser("type"); p.add_argument("text")
    p = sub.add_parser("click"); p.add_argument("x", type=int); p.add_argument("y", type=int); p.add_argument("--button", type=int, default=1)
    p = sub.add_parser("screenshot"); p.add_argument("path")
    args = parser.parse_args()
    d = xdisplay.Display(args.display)
    try:
        focus(d)
        if args.cmd == "combo": combo(d, args.keys)
        elif args.cmd == "key": tap_name(d, args.key)
        elif args.cmd == "click": click(d, args.x, args.y, args.button)
        elif args.cmd == "screenshot": screenshot(d, args.path)
        else: type_text(d, args.text)
    finally:
        d.close()

if __name__ == "__main__":
    main()
