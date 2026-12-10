#!/bin/sh
# Installs the local wake-word recogniser (Vosk) for "Listen for my name". Run it yourself, once:
#   sh electron/scripts/install-listener.sh
# It downloads (nothing is installed system-wide, no sudo): the vosk Python package (~7 MB + small dependencies,
# from pypi.org) into ~/.local/share/claude-companion/listen/libs, and the small English speech model
# vosk-model-small-en-us-0.15 (~41 MB, from alphacephei.com) next to it. Audio is only ever processed on this computer.
set -e
D="$HOME/.local/share/claude-companion/listen"
mkdir -p "$D/libs" "$D/dl"
python3 -m pip install --quiet --target "$D/libs" --no-warn-script-location vosk==0.3.45
if ! ls "$D"/vosk-model-* >/dev/null 2>&1; then
  curl -fsSL -o "$D/dl/model.zip" https://alphacephei.com/vosk/models/vosk-model-small-en-us-0.15.zip
  python3 -c "import sys, zipfile; zipfile.ZipFile(sys.argv[1]).extractall(sys.argv[2])" "$D/dl/model.zip" "$D"
  rm -f "$D/dl/model.zip"
fi
echo "Installed in $D. Turn on 'Listen for my name' in Settings."
