#!/usr/bin/env sh
# Adds GNOME custom keyboard shortcuts for the companion (Wayland lets apps grab no global keys themselves).
# Keeps any custom shortcuts you already have; running it again updates these four instead of duplicating them.
#   Super+Shift+C  open / close Clawd      Super+Shift+V  speak (again to stop)
#   Super+Shift+S  screenshot for the next question      Super+Shift+X  control-screen mode on / off
set -e
DIR="$(CDPATH= cd -- "$(dirname -- "$0")" && pwd)"
SCHEMA=org.gnome.settings-daemon.plugins.media-keys
BASE=/org/gnome/settings-daemon/plugins/media-keys/custom-keybindings
list="$(gsettings get $SCHEMA custom-keybindings)"
add() { # id name flag binding
  path="$BASE/clawd-$1/"
  gsettings set $SCHEMA.custom-keybinding:"$path" name "Clawd: $2"
  gsettings set $SCHEMA.custom-keybinding:"$path" command "sh \"$DIR/companion.sh\" $3"
  gsettings set $SCHEMA.custom-keybinding:"$path" binding "$4"
  case "$list" in *"$path"*) ;; *) list="$(printf '%s' "$list" | sed -e "s#@as \[\]#[]#" -e "s#\]\$#, '$path']#" -e "s#\[, #[#")" ;; esac
  echo "$4  $2"
}
add open "open / close" --toggle-talk "<Shift><Super>c"
add speak "speak" --speak "<Shift><Super>v"
add screen "screenshot for the next question" --screen "<Shift><Super>s"
add control "control screen mode" --control "<Shift><Super>x"
gsettings set $SCHEMA custom-keybindings "$list"
