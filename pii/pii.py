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
    """The details store, cleaned: only text values (a number such as a pin code becomes text); other entries and
    blank ones are ignored, so one odd entry cannot break every question."""
    with open(STORE, encoding="utf-8") as f:
        raw = json.load(f)
    if not isinstance(raw, dict):
        raise ValueError("details file must be a JSON object of name: value")
    return {str(k): v if isinstance(v, str) else str(v) for k, v in raw.items()
            if isinstance(v, (str, int, float)) and not isinstance(v, bool) and str(v).strip()}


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
        digits = re.sub(r"\D", "", value)[-10:]
        if len(digits) >= 6:  # "N/A" has no digits: an empty pattern would match between every character
            yield r"(?<!\d)(?:\+?91[-\s]?)?" + r"[-\s]?".join(digits) + r"(?!\d)"
        return
    if key == "dob" and re.fullmatch(r"\d{4}-\d{2}-\d{2}", value):
        y, m, d = value.split("-")
        yield rf"(?<!\d)(?:{d}[-/. ]{m}|{m}[-/. ]{d})[-/. ]{y}(?!\d)|{value}"  # day-first and month-first (the formatter can write both)
        return
    words = value.split()
    if words:
        yield r"(?<![A-Za-z0-9])" + r"[\s,.-]*".join(map(re.escape, words)) + r"(?![A-Za-z0-9])"


CARD = r"(?<![\d])\d(?:[ -]?\d){12,}(?![\d])"  # the whole run: a card is never split across matches


EMAIL = r"(?<![\w.+-])[\w.+-]+@[\w-]+(?:\.[\w-]+)+"


def redact(text, store):
    """Hide the stored details (as {{placeholders}}), whole email addresses and the backstop patterns. Every replacement of
    the first two kinds is decided against the ORIGINAL text, then the text is rebuilt from the chosen spans, so one
    replacement can never alter another's match. A stored value that contains a whole address (a signature
    "Avery Quinn <avery@x.com>") or equals it wins; an address wins over a stored name that sits partly or wholly inside it."""
    found = []
    for key, value in store.items():
        if isinstance(value, (int, float)) and not isinstance(value, bool):
            value = str(value)  # a pin code written as a number
        if isinstance(value, str) and value.strip() and key not in PUBLIC and not key.startswith("file."):
            found += [(len(value), key, p) for p in _patterns(key, value)]
    found.sort(reverse=True)  # longest first: full name before first name
    spans = []  # (start, end, replacement), no two overlapping
    for _, key, pattern in found:
        for m in re.finditer(pattern, text, flags=re.I):
            a, b = m.span()
            if a < b and all(b <= x or a >= y for x, y, _ in spans):
                spans.append((a, b, "{{%s}}" % key))
    for m in re.finditer(EMAIL, text):
        a, b = m.span()
        if any(x <= a and b <= y for x, y, _ in spans):
            continue  # inside a stored value (or equal to one): that value's placeholder covers it
        spans = [sp for sp in spans if sp[1] <= a or sp[0] >= b] + [(a, b, "[removed]")]  # the address wins over what is inside it
    out, last = [], 0
    for a, b, rep in sorted(spans):
        out.append(text[last:a])
        out.append(rep)
        last = b
    text = "".join(out) + text[last:]
    # backstop for details that are not in the store
    # whole identifiers first (an address or IBAN with digits inside is removed complete), then cards, then the shorter
    # number patterns (else a spaced card is cut and its last digits stay)
    for pattern in (EMAIL, r"\b[A-Z]{2}\d{2}[A-Z0-9]{11,30}\b", CARD):
        text = re.sub(pattern, "[removed]" if pattern != CARD else _card_sub, text)
    for pattern in (r"(?<!\d)(?:\+91[-\s]?)?[6-9]\d{4}[-\s]?\d{5}(?!\d)",
                    r"\b\d{4}[ -]?\d{4}[ -]?\d{4}\b", r"linkedin\.com/in/[\w-]+", r"\b\d{3}-\d{2}-\d{4}\b"):  # phone, Aadhaar-like, LinkedIn, SSN
        text = re.sub(pattern, "[removed]", text)
    return re.sub(r"\b[A-Z]{5}\d{4}[A-Z]\b", "[removed]", text, flags=re.I)  # PAN, either case


def _card_sub(m):
    """Remove a card number from a run of digits groups ("4111 1111 1111 1111 12"): candidates are consecutive whole
    groups, 13-19 digits in all, that pass the Luhn check. A valid card next to another number is still caught, and
    an ordinary long number (which fails the check) is left alone. Every valid candidate goes."""
    run = m[0]
    groups = [(g.start(), g.end()) for g in re.finditer(r"\d+", run)]
    spans = []
    for i in range(len(groups)):
        digits = ""
        for j in range(i, len(groups)):
            digits += run[groups[j][0]:groups[j][1]]
            if len(digits) > 19:
                break
            if len(digits) >= 13 and _luhn(digits):
                spans.append((groups[i][0], groups[j][1]))
    if not spans:
        return run
    merged = [list(spans[0])]
    for a, b in sorted(spans)[1:]:
        if a <= merged[-1][1]:
            merged[-1][1] = max(merged[-1][1], b)
        else:
            merged.append([a, b])
    out, last = [], 0
    for a, b in merged:
        out += [run[last:a], "[removed]"]
        last = b
    return "".join(out) + run[last:]


def _luhn(digits):
    d = [int(c) for c in re.sub(r"\D", "", digits)]
    if not 13 <= len(d) <= 19:
        return False
    total = sum(x if i % 2 == 0 else (x * 2 - 9 if x * 2 > 9 else x * 2) for i, x in enumerate(reversed(d)))
    return total % 10 == 0


def selftest_extra():
    sig = {"contact.signature": "Avery Quinn <avery@x.com>", "name.first": "Avery"}
    assert redact("from Avery Quinn <avery@x.com> and bob@y.org", sig) == "from {{contact.signature}} and [removed]", redact("from Avery Quinn <avery@x.com> and bob@y.org", sig)
    # overlapping matches are settled in the original text: a longer stored value that eats part of an address does not
    # leave the rest of it behind, and a number-like stored value cannot alter another address's replacement
    assert redact("a@x.com b@y.com", {"address.line1": "1"}) == "[removed] [removed]", redact("a@x.com b@y.com", {"address.line1": "1"})
    own = redact("Please contact Ann <ann@x.co>", {"contact.signature": "Ann <ann@x.co>", "note": "Please contact Ann <ann"})
    assert "ann@x" not in own and "x.co" not in own, own
    s0 = {"name.first": "Example", "email.primary": "me@x.com", "dob": "2001-02-13"}
    assert redact("alice@Example.test and me@x.com", s0) == "[removed] and {{email.primary}}", redact("alice@Example.test and me@x.com", s0)
    assert redact("born 02/13/2001 or 13/02/2001 or 2001-02-13", s0) == "born {{dob}} or {{dob}} or {{dob}}", redact("born 02/13/2001 or 13/02/2001 or 2001-02-13", s0)
    s = {"name.full": "Test Person", "dob": "03-02-2001", "phone.x": "N/A", "zip": 411001, "bad": None, "blank": "  "}
    assert redact("call N/A about 411001", s) == "call N/A about {{zip}}"  # no crash, no empty match
    assert redact("card 4111111111111111 and 4111 1111 1111 1111", {}).count("[removed]") == 2
    for text in ("4111111111111111 12", "12 4111111111111111", "ref 4111 1111 1111 1111 99 x", "4111111111111111 41111111 11111111"):
        assert "4111" not in redact(text, {}) and "[removed]" in redact(text, {}), redact(text, {})
    assert redact("order 1234567890123456", {}) == "order 1234567890123456"  # fails the Luhn check: left alone
    # a card-like run inside an address or IBAN: the whole identifier goes, not just the digits
    assert redact("alice4111111111111111@private.example", {}) == "[removed]", redact("alice4111111111111111@private.example", {})
    assert redact("GB67WEST10000000000008", {}) == "[removed]" and redact("4111 1111 1111 1111", {}) == "[removed]"
    assert "[removed]" in redact("abcde1234f", {}) and "[removed]" in redact("123-45-6789", {}) and "[removed]" in redact("GB82WEST12345698765432", {})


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
    selftest_extra()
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
