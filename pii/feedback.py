#!/usr/bin/env python3
"""List or show the saved feedback records (~/.local/share/claude-companion/feedback). Usage: feedback.py [list | show ID]"""
import glob, json, os, sys

DATA = os.environ.get("COMPANION_DATA_DIR", "")
DIR = (DATA + "/feedback") if DATA else os.path.expanduser("~/.local/share/claude-companion/feedback")


def main(argv):
    cmd = argv[0] if argv else "list"
    if cmd == "list":
        for path in sorted(glob.glob(DIR + "/*.json")):
            try:
                r = json.load(open(path))
            except (OSError, ValueError):
                continue
            a = r.get("analysis") or {}
            print(f"{r['id']}  {str(r.get('category') or '?'):10} {str(a.get('severity') or '-'):6} {str(a.get('component') or '-'):16} {a.get('summary') or r.get('text', '')[:70]}")
    elif cmd == "show" and len(argv) > 1 and argv[1].replace("-", "").isalnum():
        print(json.dumps(json.load(open(f"{DIR}/{argv[1]}.json")), indent=1))
    else:
        print(__doc__)


if __name__ == "__main__":
    main(sys.argv[1:])
