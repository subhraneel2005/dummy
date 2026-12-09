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

Needs Linux, `bwrap`, `xdg-dbus-proxy`, Python 3, Node 22, and one of: a signed-in `agy`, Claude Code, or a Gemini API key.

Put your details in `~/Obsidian/Main/Confidential/Severity1/details.json` (flat JSON, for example
`{"name.full": "…", "email.primary": "…", "phone.primary": "…", "dob": "YYYY-MM-DD"}`).

```bash
python3 pii/brain.py check        # private paths hidden, copy is clean
cd electron && npm install && npm run companion
```

On Ubuntu 24.04 and later, run this once first: `sudo sh electron/scripts/allow-sandbox.sh`.
It adds an AppArmor rule that lets Electron's sandbox run (Ubuntu blocks it by default), so the app keeps its sandbox on.

The first start opens **Setup**:
- **Brain.** Choose one:
  - `agy`: your Google sign-in, about 3-7 s per answer.
  - Claude Code: run `claude setup-token` and paste the token.
  - A Gemini API key: one direct request, about 1 s.

  Tokens and keys are encrypted with the system keyring (Electron `safeStorage`). They are never shown again and reach `brain.py` only over stdin.
- **Vault folder.** **Use my notes** turns personal answers on or off.
- **React to my Claude Code sessions.** Optional. It reads only tool names from Claude Code's local logs.

Bind a desktop keyboard shortcut to `electron/scripts/companion.sh --toggle-talk` to open the input.
`companion.sh --setup` opens Setup again.

## In the input card

- **🎤 Speak**: click, talk, click Stop (at most a minute). The recording goes to Gemini to be written down
  (needs a Gemini key in Setup, whichever brain answers), then it is asked like a typed question.
- **📷 Screen**: GNOME's own picker (region, window or screen) through the desktop screenshot portal. The image goes
  with your next question only, and the file the portal saved is deleted right away. **A screenshot is sent as it is:
  personal details on screen are not hidden.** Works with the Gemini API and Claude Code brains; agy is text only.
- Under an answer: **Copy**, and **Read aloud** (local `spd-say`; the text goes over stdin, nothing leaves the laptop).

## Idle life and reminders

- When nobody is using it, every 20-40 s Clawd either strolls along the bottom of the screen (the window slides at
  ~70 px/s; sometimes all the way to an edge, where it juggles a ball, stretches, celebrates or looks around) or
  fidgets in place (look around, sway, hop, juggle, stretch, wave). After 10 minutes without use it falls asleep:
  no walking, no eye-follow. Tray: **Walk around and play**.
- **Drink-water reminder**, hourly (tray toggle): Clawd waves to call you and shows a card. **Done** → it drinks,
  then confetti; **In 10 min** snoozes.
- Opening the input stops a walk at once. While a walk is under way, Claude Code reactions wait for it to finish.
- The walk, wave, juggle, stretch and drink moves are in the local Clawd art; the public Sprout art ignores them.

## Tray menu

- A status line: the backend, and whether it is ready, answering or off.
- **Sleep** / **Wake up**: Sleep closes the mascot window and stops the brain, the model and the keyring proxy; only the tray icon stays. Running `companion.sh` again also wakes it.
- **Ask…** and **Use my notes**.
- **React to Claude Code**, **Walk around and play**, **Drink-water reminder (hourly)**.
- **Free memory now**: stops the model process.
- **Restart brain**, **Setup…** and **Quit**.

## Resource use

The model is not started at launch. It starts when you open the input, while you type, and stops after 10 idle minutes; `agy` alone holds about 250 MB.

Other measures:
- GPU off (software compositing).
- The GSAP ticker sleeps when nothing moves.
- The cursor is polled only while the mascot is visible and awake.
- Claude Code is watched with inotify, not polling.

Measured idle on one laptop:

| | Before | After | Switched off |
|---|---|---|---|
| CPU | ~9.5% | ~5.5% | ~0.1% |
| Wakeups/s | ~150 | ~57 | 0 |
| Memory | ~886 MB RSS, agy warm (RSS counts shared pages twice) | ~270 MB PSS, model stopped | |

`~/.cache/claude-companion/timings.log` records seconds per answer (no text) for diagnosing slow answers.

## Limits

- Redaction only catches what is in your details file, plus email, phone and ID-number patterns.
- Note picking is word matching, not meaning: a question worded differently from the note can miss it.
- `agy` signs in through the system keyring. The sandbox may read that one entry only; `check` verifies others are refused.
- City, state and the GitHub handle are not replaced.
- The sandbox shares the network.
- Text input only. No speech, screenshots or browser actions yet.
- Claude Code reactions cannot tell when Claude is waiting for your input; the logs do not show it reliably.
- Codex is not offered as a brain yet: it would need its login copied into the sandbox.
