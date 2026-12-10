#!/usr/bin/env python3
"""Severity 1 details: models see {{key}} names only, this code puts the values in. No AI, stdlib only.

pii.py keys                key names and whether each is filled (safe to show a model)
pii.py get KEY[|FORMAT]    one value, for a local program
pii.py fill   < in > out   replace {{key|format}} placeholders
pii.py redact < in > out   replace stored values with placeholders (before text goes to a model)
pii.py selftest
"""
import datetime, json, os, re, sys

STORE = os.environ.get("PII_STORE", os.path.expanduser("~/Obsidian/Main/Confidential/Severity1/details.json"))
HOLE = re.compile(r"\{\{\s*([a-z0-9_.]+)\s*(?:\|\s*([a-z/-]+)\s*)?\}\}")
# never redacted: public handle, and city/state, which are ordinary words in education lines
PUBLIC = {"link.github", "address.city", "address.state"}
FORMATS = {
    "upper": str.upper,
    "digits": lambda v: re.sub(r"\D", "", v),
    "local": lambda v: re.sub(r"\D", "", v)[-10:],
    "intl": lambda v: "+91" + re.sub(r"\D", "", v)[-10:],
    "dd-mm-yyyy": lambda v: datetime.date.fromisoformat(v).strftime("%d-%m-%Y"),
    "dd/mm/yyyy": lambda v: datetime.date.fromisoformat(v).strftime("%d/%m/%Y"),
    "mm/dd/yyyy": lambda v: datetime.date.fromisoformat(v).strftime("%m/%d/%Y"),
}


def load():
    with open(STORE, encoding="utf-8") as f:
        return json.load(f)


def get(store, key, fmt=None):
    value = store.get(key)
    if not value:  # unknown or not filled: never type an empty string into a form
        raise KeyError(f"no value for '{key}'")
    if not fmt:
        return value
    try:
        return FORMATS[fmt](value)
    except (KeyError, ValueError):  # a date format on a non-date value, or an unknown format name
        raise KeyError(f"cannot format '{key}' as '{fmt}'")


def fill(obj, store):
    """Fill a string, or every string inside a model's JSON reply (so quotes cannot break the JSON)."""
    if isinstance(obj, str):
        return HOLE.sub(lambda m: get(store, m[1], m[2]), obj)
    if isinstance(obj, list):
        return [fill(x, store) for x in obj]
    if isinstance(obj, dict):
        return {k: fill(v, store) for k, v in obj.items()}
    return obj


def _patterns(key, value):
    if key.startswith("phone."):
        yield r"(?<!\d)(?:\+?91[-\s]?)?" + r"[-\s]?".join(re.sub(r"\D", "", value)[-10:]) + r"(?!\d)"
        return
    if key == "dob":
        y, m, d = value.split("-")
        yield rf"(?<!\d){d}[-/. ]{m}[-/. ]{y}(?!\d)|{value}"
        return
    words = value.split()
    yield r"(?<![A-Za-z0-9])" + r"[\s,.-]*".join(map(re.escape, words)) + r"(?![A-Za-z0-9])"


def redact(text, store):
    found = []
    for key, value in store.items():
        if value and key not in PUBLIC and not key.startswith("file."):
            found += [(len(value), key, p) for p in _patterns(key, value)]
    for _, key, pattern in sorted(found, reverse=True):  # longest first: full name before first name
        text = re.sub(pattern, "{{%s}}" % key, text, flags=re.I)
    # backstop for details that are not in the store
    # the email pattern starts only at the beginning of a word run (else a long run of letters costs quadratic time)
    for pattern in (r"(?<![\w.+-])[\w.+-]+@[\w-]+(?:\.[\w-]+)+", r"(?<!\d)(?:\+91[-\s]?)?[6-9]\d{4}[-\s]?\d{5}(?!\d)",
                    r"\b[A-Z]{5}\d{4}[A-Z]\b", r"\b\d{4}[ -]?\d{4}[ -]?\d{4}\b", r"linkedin\.com/in/[\w-]+"):
        text = re.sub(pattern, "[removed]", text)
    return text


def selftest():
    s = {"name.full": "Test Person", "name.first": "Test", "phone.primary": "9000012345",
         "email.primary": "t.p@example.com", "dob": "2001-02-03", "address.line1": "", "address.city": "Pune", "link.github": "github.com/tp"}
    assert redact("Pune board", s) == "Pune board"
    assert fill("{{name.full|upper}} {{phone.primary|intl}} {{dob|dd/mm/yyyy}}", s) == "TEST PERSON +919000012345 03/02/2001"
    assert fill({"a": [{"v": "{{ email.primary }}"}], "n": 1}, s) == {"a": [{"v": "t.p@example.com"}], "n": 1}
    for bad in ("{{address.line1}}", "{{nope}}"):
        try:
            fill(bad, s)
            raise AssertionError("missing value must fail")
        except KeyError:
            pass
    out = redact("TEST  PERSON, +91 90000-12345, T.P@Example.com, born 03-02-2001, other@x.org github.com/tp", s)
    assert out == "{{name.full}}, {{phone.primary}}, {{email.primary}}, born {{dob}}, [removed] github.com/tp", out
    print("selftest ok")


if __name__ == "__main__":
    cmd = sys.argv[1] if len(sys.argv) > 1 else ""
    try:
        if cmd == "selftest":
            selftest()
        elif cmd == "keys":
            for k, v in load().items():
                print(k, "filled" if v else "EMPTY")
        elif cmd == "get":
            key, _, fmt = sys.argv[2].partition("|")
            print(get(load(), key, fmt or None))
        elif cmd in ("fill", "redact"):
            sys.stdout.write((fill if cmd == "fill" else redact)(sys.stdin.read(), load()))
        else:
            sys.exit(__doc__)
    except KeyError as e:
        sys.exit(f"error: {e.args[0]}")
