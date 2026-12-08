# Desktop companion (Linux)

A small mascot that floats on the desktop and answers questions from your Obsidian vault.
The model reads a copy of the notes outside `Confidential/`, with the values from your details file replaced by placeholders.

## How it works

1. `pii/brain.py` copies every note outside `Confidential/` into a cache, replacing your personal details with `{{key}}` names.
2. The Antigravity CLI (`agy`) runs inside `bwrap`. It can see that copy and its own empty home, nothing else of yours.
3. The reply comes back with `{{key}}` names; local code fills in the values for display.

## Set up

Needs Linux, `bwrap`, `xdg-dbus-proxy`, Python 3, Node 22, and a signed-in `agy`.

Put your details in `~/Obsidian/Main/Confidential/Severity1/details.json` (flat JSON, for example
`{"name.full": "…", "email.primary": "…", "phone.primary": "…", "dob": "YYYY-MM-DD"}`).
`COMPANION_VAULT` and `PII_STORE` override the paths.

```bash
python3 pii/brain.py check        # private paths hidden, copy is clean
cd electron && npm install && npm run companion
```

Bind a desktop keyboard shortcut to `electron/scripts/companion.sh --toggle-talk` to open the input.

## Limits

- Redaction only catches what is in your details file, plus email, phone and ID-number patterns.
- `agy` signs in through the system keyring. The sandbox may read that one entry only; `check` verifies others are refused.
- City, state and the GitHub handle are not replaced.
- The sandbox shares the network.
- Text input only. No speech, screenshots, browser actions or hand-off to Claude Code yet.
