#!/usr/bin/env python3
"""Ask the desktop for a screenshot through the xdg screenshot portal (works on Wayland).
interactive=True shows GNOME's own picker: region, window or screen; --full takes the whole screen without it
(for screen control, whose click points are measured on the whole monitor). Prints the saved file's path,
or nothing if the user cancelled. Exit 1 on errors."""
import secrets
import sys
from urllib.parse import unquote, urlparse

import gi

gi.require_version("Gio", "2.0")
from gi.repository import Gio, GLib  # noqa: E402

bus = Gio.bus_get_sync(Gio.BusType.SESSION)
token = "companion" + secrets.token_hex(4)
sender = bus.get_unique_name()[1:].replace(".", "_")
handle = f"/org/freedesktop/portal/desktop/request/{sender}/{token}"
loop = GLib.MainLoop()
result = {}


def on_response(_conn, _sender, _path, _iface, _signal, params):
    code, results = params.unpack()
    if code == 0:
        result["uri"] = results.get("uri", "")
    loop.quit()


# subscribe before the call so a fast answer is not missed
bus.signal_subscribe("org.freedesktop.portal.Desktop", "org.freedesktop.portal.Request", "Response",
                     handle, None, Gio.DBusSignalFlags.NO_MATCH_RULE, on_response)
bus.call_sync("org.freedesktop.portal.Desktop", "/org/freedesktop/portal/desktop",
              "org.freedesktop.portal.Screenshot", "Screenshot",
              GLib.Variant("(sa{sv})", ("", {"interactive": GLib.Variant("b", "--full" not in sys.argv),
                                              "handle_token": GLib.Variant("s", token)})),
              None, Gio.DBusCallFlags.NONE, -1, None)
GLib.timeout_add_seconds(120, loop.quit)  # nobody answered the picker
loop.run()
uri = result.get("uri", "")
if uri:
    print(unquote(urlparse(uri).path))
sys.exit(0)
