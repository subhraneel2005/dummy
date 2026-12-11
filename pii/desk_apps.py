"""Discover and resolve installed GNOME desktop applications."""

import os
import re
import sys
import tempfile
from pathlib import Path

def app_dirs():
    """The search directories in priority order: XDG_DATA_HOME, then XDG_DATA_DIRS (default /usr/local/share:/usr/share),
    then the snap and flatpak export folders, which a desktop session adds to XDG_DATA_DIRS but a launcher may not."""
    home = os.environ.get("XDG_DATA_HOME") or "~/.local/share"
    dirs = [home] + [d for d in (os.environ.get("XDG_DATA_DIRS") or "/usr/local/share:/usr/share").split(":") if d]
    dirs = [os.path.join(d, "applications") for d in dirs]
    dirs += ["/var/lib/snapd/desktop/applications", "/var/lib/flatpak/exports/share/applications",
             "~/.local/share/flatpak/exports/share/applications"]
    return tuple(dict.fromkeys(dirs))


APP_DIRS = app_dirs()
_MAX_FILE_SIZE = 64 * 1024


def _normalise(value):
    return "".join(ch.lower() for ch in value if ch.isalnum())


def _desktop_fields(path):
    """Read only the unlocalised fields from the Desktop Entry group."""
    try:
        with open(path, "rb") as stream:
            data = stream.read(_MAX_FILE_SIZE + 1)
        if len(data) > _MAX_FILE_SIZE:
            return None
        text = data.decode("utf-8", errors="replace")
    except (OSError, ValueError):
        return None

    fields = {}
    in_entry = False
    for line in text.splitlines():
        line = line.strip()
        if line.startswith("[") and line.endswith("]"):
            in_entry = line == "[Desktop Entry]"
            continue
        if not in_entry or not line or line.startswith("#") or "=" not in line:
            continue
        key, value = line.split("=", 1)
        if key in ("Type", "Name", "GenericName", "NoDisplay", "Hidden", "Terminal"):
            fields[key] = value
    return fields


def installed_apps(dirs=None):
    """Return visible application entries, with higher-priority dirs first."""
    roots = app_dirs() if dirs is None else dirs
    found, seen = {}, set()  # seen: an earlier directory's entry hides a later one with the same id, even a hidden one
    for root in roots:
        root = os.path.expanduser(os.fspath(root))
        try:
            paths = []
            for base, subdirs, files in os.walk(root):
                subdirs.sort()
                for filename in sorted(files):
                    if filename.endswith(".desktop"):
                        paths.append(os.path.join(base, filename))
        except OSError:
            continue
        for path in paths:
            try:
                relative = os.path.relpath(path, root)
            except ValueError:
                continue
            app_id = relative.replace(os.sep, "-").replace("/", "-")
            if app_id in seen:
                continue
            seen.add(app_id)
            fields = _desktop_fields(path)
            if not fields or fields.get("Type") != "Application":
                continue
            if fields.get("NoDisplay", "false").lower() == "true":
                continue
            if fields.get("Hidden", "false").lower() == "true":
                continue
            name = fields.get("Name", "")
            if not name:
                continue
            found[app_id] = {
                "id": app_id,
                "name": name,
                "generic": fields.get("GenericName", ""),
            }
    return sorted(found.values(), key=lambda app: (app["name"].casefold(), app["id"].casefold()))


def resolve(query, apps):
    """Resolve an unambiguous app by name, id, or whole-word name match."""
    query_norm = _normalise(str(query))
    if len(query_norm) < 2:
        return None

    exact = [app for app in apps if _normalise(app.get("name", "")) == query_norm]
    if exact:  # two entries with the same name (two Firefox) are ambiguous, not "the first one"
        return exact[0] if len(exact) == 1 else None
    for app in apps:
        app_id = app.get("id", "")
        if app_id.lower().endswith(".desktop"):
            app_id = app_id[:-8]
        if _normalise(app_id) == query_norm:
            return app

    matches = []
    for app in apps:
        name = app.get("name", "")
        # Match from a word boundary. Punctuation and whitespace delimit words;
        # allowing a partial final word makes this a useful prefix search.
        for match in re.finditer(r"[A-Za-z0-9]+", name):
            remainder = _normalise(name[match.start():])
            if remainder.startswith(query_norm):
                matches.append(app)
                break
    return matches[0] if len(matches) == 1 else None


def names_for_prompt(apps, limit=60):
    """Return sorted, unique display names, limited for prompt context."""
    try:
        limit = max(0, int(limit))
    except (TypeError, ValueError):
        limit = 60
    names = {app.get("name", "") for app in apps if app.get("name", "")}
    return sorted(names, key=lambda name: (name.casefold(), name))[:limit]


def selftest():
    old = dict(os.environ)
    try:
        os.environ["XDG_DATA_HOME"], os.environ["XDG_DATA_DIRS"] = "/h", "/opt/co/share:/usr/share"
        d = app_dirs()
        assert d[0] == "/h/applications" and d[1] == "/opt/co/share/applications" and "/usr/share/applications" in d and "/var/lib/snapd/desktop/applications" in d, d
    finally:
        os.environ.clear(); os.environ.update(old)
    twins = [{"id": "a.desktop", "name": "Firefox"}, {"id": "b.desktop", "name": "Firefox"}, {"id": "c.desktop", "name": "Files"}]
    assert resolve("firefox", twins) is None and resolve("files", twins)["id"] == "c.desktop"  # a duplicate name is ambiguous
    with tempfile.TemporaryDirectory() as temp:
        root = Path(temp)
        first = root / "first"
        second = root / "second"
        (first / "sub").mkdir(parents=True)
        second.mkdir()
        (first / "normal.desktop").write_text(
            "[Desktop Entry]\nType=Application\nName=Alpha Player\n"
            "GenericName=Music Player\nExec=must-not-be-returned\nIcon=secret\n",
            encoding="utf-8",
        )
        (first / "nodisplay.desktop").write_text(
            "[Desktop Entry]\nType=Application\nName=Hidden UI\nNoDisplay=true\n", encoding="utf-8")
        (first / "hidden.desktop").write_text(
            "[Desktop Entry]\nType=Application\nName=Hidden App\nHidden=true\n", encoding="utf-8")
        (first / "link.desktop").write_text(
            "[Desktop Entry]\nType=Link\nName=Web Link\n", encoding="utf-8")
        (first / "sub" / "app.desktop").write_text(
            "[Desktop Entry]\nType=Application\nName=Sub App\n"
            "[Desktop Action Open]\nName=Wrong Action Name\n", encoding="utf-8")
        (first / "localized.desktop").write_text(
            "[Desktop Entry]\nType=Application\nName=Base Name\nName[de]=Lokaler Name\n", encoding="utf-8")
        (first / "visual.desktop").write_text(
            "[Desktop Entry]\nType=Application\nName=Visual Studio Code\n", encoding="utf-8")
        (first / "other-code.desktop").write_text(
            "[Desktop Entry]\nType=Application\nName=Code Editor\n", encoding="utf-8")
        (first / "same.desktop").write_text(
            "[Desktop Entry]\nType=Application\nName=First Winner\n", encoding="utf-8")
        (second / "same.desktop").write_text(
            "[Desktop Entry]\nType=Application\nName=Second Loser\n", encoding="utf-8")

        apps = installed_apps([first, second])
        by_id = {app["id"]: app for app in apps}
        assert "normal.desktop" in by_id
        assert "nodisplay.desktop" not in by_id
        assert "hidden.desktop" not in by_id
        assert "link.desktop" not in by_id
        assert by_id["sub-app.desktop"]["name"] == "Sub App"
        assert by_id["sub-app.desktop"]["generic"] == ""
        assert "Wrong Action Name" not in names_for_prompt(apps)
        assert by_id["localized.desktop"]["name"] == "Base Name"
        assert "First Winner" in names_for_prompt(apps)
        assert "Second Loser" not in names_for_prompt(apps)
        assert "exec" not in {key.lower() for key in by_id["normal.desktop"]}
        assert "icon" not in {key.lower() for key in by_id["normal.desktop"]}
        assert resolve("alpha player", apps) == by_id["normal.desktop"]
        assert resolve("sub-app", apps) == by_id["sub-app.desktop"]
        assert resolve("visual studio code", apps) == by_id["visual.desktop"]
        assert resolve("code", apps) is None
        assert resolve("x", apps) is None
        assert names_for_prompt(apps, 2) == ["Alpha Player", "Base Name"]
    print("selftest ok")


if __name__ == "__main__" and len(sys.argv) == 2 and sys.argv[1] == "selftest":
    selftest()
