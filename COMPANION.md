# Desktop companion (Linux)

A small mascot that floats on the desktop and answers questions from your Obsidian vault.
The model reads a copy of the notes outside `Confidential/`, with the values from your details file replaced by placeholders.

## How it works

1. `pii/brain.py` copies every note outside `Confidential/` into a cache, replacing your personal details with `{{key}}` names.
2. For each question it picks the few notes that share the question's rarer words and puts them, plus a list of all note names, in the prompt.
3. The Antigravity CLI (`agy`) runs inside `bwrap` and stays running between questions. It sees no files of yours at all, only the prompt.
4. The reply comes back with `{{key}}` names; local code fills in the values for display. If the reply names a note it was not given, that note is sent and the question asked once more.

Speed: about 3-4 s per answer (8 s when the follow-up runs). The first question after start-up waits for `agy` to warm up (~10 s). A fresh `agy` session starts every 6 questions so prompts stay small.

## The mascot

If `electron/mascot/claude/claude-art.js` exists (a local GSAP version of Claude's pixel mascot, kept out of git because the character is Anthropic's), it replaces Sprout; otherwise the page logs one missing-file error and uses Sprout.

Sprout, an original character (`electron/mascot/art.js`, `art.css`). Open `electron/mascot/sheet.html` in a browser to see every mood.

- Idle: still. It blinks at uneven gaps, its eyes follow the cursor, and every 25-45 s it looks around, sways its leaf or hops.
- Listening (input open), thinking (leaf twirls), talking (mouth moves while the answer types out), a happy hop when the answer is done, sad on an error.
- Asleep after 3 minutes unused, woken by hovering over it.
- Endless motion only while thinking or talking: in a transparent window it cost ~35% CPU, idle is now ~4%.
- Double-click to pet it: a happy jump; three pets within 3 s make it annoyed (idea and timings from malzinger/clawd-pet, MIT).
- `prefers-reduced-motion` turns all motion off.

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
- Note picking is word matching, not meaning: a question worded differently from the note can miss it.
- `agy` signs in through the system keyring. The sandbox may read that one entry only; `check` verifies others are refused.
- City, state and the GitHub handle are not replaced.
- The sandbox shares the network.
- Text input only. No speech, screenshots, browser actions or hand-off to Claude Code yet.
