#!/usr/bin/env python3
"""Screen control through the xdg RemoteDesktop portal (works on GNOME Wayland, needs no root and no daemon).

GNOME asks the user to allow it each time this starts (no restore token is kept) and shows a sharing indicator
in the top bar while it runs. The session ends when this process exits.

It does only what the companion's main process sends, one JSON line at a time; the main process sends a line
only after the user approved that exact action:
  {"click": [x, y]}   x, y from 0 to 1000 across the whole monitor (left/top = 0)
  {"type": "text"}    typed into whatever has focus
  {"key": "Tab"}      one key from KEYS
  {"cancel": true}    stop the command in progress before its next key or wheel step, and refuse later ones
  {"scroll": [x, y, n]}  n wheel steps down (negative: up) with the pointer at x, y (0-1000)
Replies one JSON line each: first {"ready": true, "size": [w, h]} or {"error": ...}, then {"ok": true} or {"error": ...}.

remote.py selftest   checks the pure parts (no portal)
"""
import json
import queue
import secrets
import sys
import threading
import time

KEYS = {"Tab": 0xFF09, "Return": 0xFF0D, "Enter": 0xFF0D, "Escape": 0xFF1B, "BackSpace": 0xFF08, "Delete": 0xFFFF,
        "Up": 0xFF52, "Down": 0xFF54, "Left": 0xFF51, "Right": 0xFF53, "Home": 0xFF50, "End": 0xFF57,
        "Page_Up": 0xFF55, "Page_Down": 0xFF56, "space": 0x20}
SHIFT = 0xFFE1
BTN_LEFT = 0x110  # linux/input-event-codes.h
# characters that need Shift on a US layout; the portal presses the key, not the character
SHIFTED = set('~!@#$%^&*()_+{}|:"<>?') | set("ABCDEFGHIJKLMNOPQRSTUVWXYZ")


def keysym(ch):
    if ch == "\n":
        return KEYS["Return"]
    if ch == "\t":
        return KEYS["Tab"]
    o = ord(ch)
    return o if 0x20 <= o <= 0x7E else 0x01000000 + o  # X11 keysyms: Latin-1 as is, other Unicode offset


def scale(n, size):
    """0..1000 -> pixels inside the stream, clamped to the screen."""
    return max(0.0, min(size - 1.0, float(n) * size / 1000.0))


def type_text(text, press, cancelled=lambda: False, pause=0.01):
    """Types one character at a time. Once cancelled it starts no further key (a key already down is released, and
    Shift is never left held). Returns how many characters were typed."""
    typed = 0
    for ch in text:
        if cancelled():
            break
        shift, sym, down = ch in SHIFTED, keysym(ch), False
        if shift:
            press(SHIFT, True)
        try:  # a failing notification must not leave Shift or the key held in the long-lived session
            press(sym, True)
            down = True
            press(sym, False)
            down = False
        finally:
            try:
                if down:
                    press(sym, False)
            finally:
                if shift:
                    press(SHIFT, False)
        typed += 1
        time.sleep(pause)
    return typed


def selftest():
    # typing stops between keys once cancelled, never with a key or Shift left down
    events = []
    def press(sym, down): events.append((sym, down))
    n = type_text("aBcDeF", press, lambda: sum(1 for e in events if e[1]) >= 3 + 1, pause=0)  # cancelled after 3 chars
    downs = [e for e in events if e[1]]
    assert n == 3 and len(downs) == 4 and sum(1 for e in events if e[1]) == sum(1 for e in events if not e[1]), (n, events)
    assert type_text("xyz", lambda *_: None, lambda: True, pause=0) == 0
    # a notification that raises still releases Shift (and a key that went down)
    ev = []
    def flaky(sym, down):
        if sym == 0x41 and down: raise OSError("portal")
        ev.append((sym, down))
    try: type_text("A", flaky, pause=0); raise AssertionError("must raise")
    except OSError: pass
    assert ev[-1] == (SHIFT, False), ev
    ev.clear()
    def flaky_up(sym, down):
        if sym == 0x61 and not down and "x" not in ev: ev.append("x"); raise OSError("portal")
        ev.append((sym, down))
    try: type_text("a", flaky_up, pause=0)
    except OSError: pass
    assert (0x61, False) in ev, ev
    assert keysym("a") == 0x61 and keysym("@") == 0x40 and keysym("\n") == 0xFF0D and keysym("é") == 0x10000E9
    assert scale(500, 1920) == 960 and scale(1000, 1080) == 1079 and scale(-5, 100) == 0
    assert "@" in SHIFTED and "a" not in SHIFTED
    print("selftest ok")


def main():
    import gi
    gi.require_version("Gio", "2.0")
    from gi.repository import Gio, GLib

    bus = Gio.bus_get_sync(Gio.BusType.SESSION)
    sender = bus.get_unique_name()[1:].replace(".", "_")
    desktop, path = "org.freedesktop.portal.Desktop", "/org/freedesktop/portal/desktop"
    RD, SC = "org.freedesktop.portal.RemoteDesktop", "org.freedesktop.portal.ScreenCast"

    def reply(obj):
        print(json.dumps(obj), flush=True)

    def request(iface, method, fmt, args, options, timeout=120):
        """Portal calls answer later with a Response signal on a request object we name ourselves."""
        token = "companion" + secrets.token_hex(4)
        handle = f"/org/freedesktop/portal/desktop/request/{sender}/{token}"
        loop, out = GLib.MainLoop(), {}

        def on_response(_c, _s, _p, _i, _sig, params):
            out["code"], out["results"] = params.unpack()
            loop.quit()

        sub = bus.signal_subscribe(desktop, "org.freedesktop.portal.Request", "Response", handle, None,
                                   Gio.DBusSignalFlags.NO_MATCH_RULE, on_response)
        options = {**options, "handle_token": GLib.Variant("s", token)}
        bus.call_sync(desktop, path, iface, method, GLib.Variant(fmt, (*args, options)), None,
                      Gio.DBusCallFlags.NONE, -1, None)
        GLib.timeout_add_seconds(timeout, loop.quit)
        loop.run()
        bus.signal_unsubscribe(sub)
        if out.get("code") != 0:
            raise RuntimeError(f"{method}: {'not allowed' if out else 'no answer'}")
        return out["results"]

    def notify(method, fmt, *args):
        bus.call_sync(desktop, path, RD, method, GLib.Variant(fmt, (session, {}, *args)), None,
                      Gio.DBusCallFlags.NONE, -1, None)

    def press(sym, down):
        notify("NotifyKeyboardKeysym", "(oa{sv}iu)", sym, 1 if down else 0)

    try:
        session = request(RD, "CreateSession", "(a{sv})", (),
                          {"session_handle_token": GLib.Variant("s", "companion" + secrets.token_hex(4))})["session_handle"]
        # absolute clicks need a screen-cast stream: its node id names the screen the coordinates are on
        request(SC, "SelectSources", "(oa{sv})", (session,), {"types": GLib.Variant("u", 1),  # one monitor
                                                              "multiple": GLib.Variant("b", False)})
        request(RD, "SelectDevices", "(oa{sv})", (session,), {"types": GLib.Variant("u", 3)})  # keyboard + pointer
        started = request(RD, "Start", "(osa{sv})", (session, ""), {}, timeout=180)  # GNOME's allow dialog
        if started.get("devices", 0) & 3 != 3:  # GNOME's dialog has its own "allow remote interaction" switch
            raise RuntimeError("keyboard and mouse were not allowed (turn on remote interaction in GNOME's dialog)")
        node, props = started["streams"][0]
        width, height = props["size"]
    except Exception as e:
        return reply({"error": f"Screen control not started: {e}"})
    reply({"ready": True, "size": [width, height]})

    # Commands are read by a thread, so a {"cancel": true} (or the companion closing stdin) reaches a command that is
    # still running, not only the next one. After a cancel every later command is refused.
    cancelled, lines = threading.Event(), queue.Queue()

    def reader():
        for line in sys.stdin:
            try:
                msg = json.loads(line)
            except ValueError:
                msg = None
            if isinstance(msg, dict) and msg.get("cancel"):
                cancelled.set()
                continue
            lines.put(line)
        cancelled.set()  # EOF: the companion closed us; the session ends with this connection
        lines.put(None)

    threading.Thread(target=reader, daemon=True).start()
    while True:
        line = lines.get()
        if line is None:
            break
        try:
            if cancelled.is_set():
                raise RuntimeError("cancelled")
            msg = json.loads(line)
            if "click" in msg:
                x, y = msg["click"]
                notify("NotifyPointerMotionAbsolute", "(oa{sv}udd)", node, scale(x, width), scale(y, height))
                time.sleep(0.05)
                if cancelled.is_set():  # after the move, before the press
                    raise RuntimeError("cancelled")
                notify("NotifyPointerButton", "(oa{sv}iu)", BTN_LEFT, 1)
                notify("NotifyPointerButton", "(oa{sv}iu)", BTN_LEFT, 0)
            elif "type" in msg:
                text = str(msg["type"])
                if type_text(text, press, cancelled.is_set) < len(text):
                    raise RuntimeError("cancelled")
            elif "scroll" in msg:
                x, y, n = msg["scroll"]
                notify("NotifyPointerMotionAbsolute", "(oa{sv}udd)", node, scale(x, width), scale(y, height))
                time.sleep(0.05)
                for _ in range(min(15, abs(int(n)))):  # one detent at a time: pages scroll smoothly and reliably
                    if cancelled.is_set():
                        raise RuntimeError("cancelled")
                    notify("NotifyPointerAxisDiscrete", "(oa{sv}ui)", 0, 1 if n > 0 else -1)
                    time.sleep(0.03)
            elif "key" in msg:
                if msg["key"] not in KEYS:
                    raise ValueError(f"unknown key {msg['key']!r}")
                press(KEYS[msg["key"]], True)
                press(KEYS[msg["key"]], False)
            reply({"ok": True})
        except Exception as e:
            reply({"error": f"{type(e).__name__}: {e}"})


if __name__ == "__main__":
    selftest() if sys.argv[1:] == ["selftest"] else main()
