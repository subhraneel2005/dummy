#!/usr/bin/env sh
# Start the companion, or with --toggle-talk tell the running one to open its input.
# x11 backend: GNOME Wayland ignores always-on-top and window position for native windows.
ELECTRON_DIR="$(CDPATH= cd -- "$(dirname -- "$0")/.." && pwd)"
exec "$ELECTRON_DIR/node_modules/electron/dist/electron" "$ELECTRON_DIR/dist/companion.js" --ozone-platform=x11 "$@"
