#!/usr/bin/env python3
"""Live test of remote.py (needs a person: GNOME asks to allow remote control; turn on remote interaction).

Opens a full-screen test window with one text box, then through the portal: clicks the middle of the screen,
types a fake string and presses Return. It types only if the click really focused the test box, so nothing can
land in another window. Prints "remote ok" when the box received exactly the string.
"""
import json, os, subprocess, sys, threading, time

import gi
gi.require_version("Gtk", "4.0")
from gi.repository import GLib, Gtk  # noqa: E402

TEXT = "Ab@+1/x"
app = Gtk.Application(application_id="local.companion.remotetest")
result = {}


def drive(entry, win):
    def on_main(fn):
        done, box = threading.Event(), {}
        GLib.idle_add(lambda: (box.update(v=fn()), done.set(), False)[-1])
        done.wait(5)
        return box.get("v")

    p = subprocess.Popen([sys.executable, "-I", os.path.join(os.path.dirname(__file__), "remote.py")],
                         stdin=subprocess.PIPE, stdout=subprocess.PIPE, text=True)

    def send(msg):
        p.stdin.write(json.dumps(msg) + "\n")
        p.stdin.flush()
        return json.loads(p.stdout.readline())

    try:
        ready = json.loads(p.stdout.readline())
        if not ready.get("ready"):
            result["error"] = ready.get("error")
            return
        time.sleep(1)
        on_main(lambda: win.present())
        time.sleep(0.5)
        result["click"] = send({"click": [500, 500]})
        time.sleep(0.5)
        if not on_main(lambda: entry.has_focus() or bool(entry.get_focus_child())):
            result["error"] = "the click did not focus the test box; nothing typed"
            return
        result["type"] = send({"type": TEXT})
        result["key"] = send({"key": "Return"})
        time.sleep(0.5)
    finally:
        p.stdin.close()
        p.wait(5)
        GLib.idle_add(app.quit)


def activate(app):
    win = Gtk.ApplicationWindow(application=app, title="Clawd screen-control test")
    entry = Gtk.Entry(hexpand=True, vexpand=True, placeholder_text="Clawd types here")
    entry.connect("activate", lambda e: result.update(got=e.get_text()))
    start = Gtk.Button(label="focus starts here, so only a real click can move it to the box below")
    box = Gtk.Box(orientation=Gtk.Orientation.VERTICAL)
    box.append(start)
    box.append(entry)
    win.set_child(box)
    win.fullscreen()
    win.present()
    win.set_focus(start)
    GLib.timeout_add(240_000, app.quit)
    threading.Thread(target=drive, args=(entry, win), daemon=True).start()


app.connect("activate", activate)
app.run([])
print(json.dumps(result))
print("remote ok" if result.get("got") == TEXT else "remote FAILED")
sys.exit(0 if result.get("got") == TEXT else 1)
