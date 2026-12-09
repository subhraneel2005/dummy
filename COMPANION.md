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
- Pet it: double-click, or stroke it (move the pointer back and forth over it). Pixel hearts float up and it does a
  happy double-jump; three pets within 3 s make it annoyed (after malzinger/clawd-pet, MIT).
- While Claude Code works it sits at a laptop and types along; reading → it reads a book or looks around.
- While you use the laptop it does something every 10-20 s (sweep, conduct, read, juggle, stretch, wave…), walks, and
  at a screen edge sometimes climbs the wall. Asleep after 10 minutes without you; moving the mouse wakes it.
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

## The panel

Click the mascot to open it; Esc or ✕ closes it. The window is always exactly as big as what is drawn, so the empty
corners never block clicks on the desktop. It grows away from the nearest screen edges (drag the mascot by the dots,
or the panel by its header) and remembers where you left it.

- Answers are shown as Markdown (headings, lists, code, links; https links open in your browser), built as page
  elements, never as HTML. Earlier questions and answers stay above while the panel is open; closing it or **+**
  clears them from the screen.
- Enter sends, Shift+Enter adds a line.
- **Memory.** Chats are kept in `~/.local/share/claude-companion/chats/` (one file per chat, mode 600), in the
  redacted form the model saw: placeholders, not your details. Recent turns go with each question; when a chat gets
  long, its older part is summarised by the smallest model after the answer is shown (needs a Gemini key; with agy
  or Claude Code the session's own memory carries it). Opening the panel shows the current chat (or the newest one
  from the last 6 hours); **+** starts a new one.
- **Notes only when needed.** General questions go out with no notes and no vault map. Notes are added when the
  question is about you ("my…", "have I…", a note's name), or when the model answers `NEED_NOTES`. What you say in
  the chat comes first; notes are background.
- **Models.** With the Gemini API: Flash-Lite for everything (chat, summaries, voice, "Do it" plans). Measured on an
  8-field form: Flash took 58-62 s per plan (past the 60 s limit, so "Do it" failed), Flash-Lite 1.7 s. A model
  chosen in Setup is used for everything; `COMPANION_PLAN_MODEL` overrides the plan model.
- **Logs** (timings and counts only, never text): `~/.cache/claude-companion/logs/brain.log` (route, model, seconds,
  tokens) and `act.log` (page snapshot, screenshot, plan, each step, and how long the cards waited for you).

## In the input card

- **🎤 Speak**: click, talk, click Stop (at most a minute). The recording goes to Gemini to be written down
  (needs a Gemini key in Setup, whichever brain answers), then it is asked like a typed question.
- **📷 Screen**: GNOME's own picker (region, window or screen) through the desktop screenshot portal. The image goes
  with your next question only, and the file the portal saved is deleted right away. **A screenshot is sent as it is:
  personal details on screen are not hidden.** Works with the Gemini API and Claude Code brains; agy is text only.
- Under an answer: **Copy**, and **Read aloud** (local `spd-say`; the text goes over stdin, nothing leaves the laptop).

## Do it: fill forms and act on the screen (each step needs your Approve, or "Approve all")

Type what you want in the input, then click **🖱 Do it** instead of pressing Enter.

- **A form on a web page**: put the address in the request ("fill the sign-up form at https://… with my details").
  The page opens in **Clawd's browser**, a window of its own (dummy's embedded browser: separate logins, no
  file or camera access). Sign in there yourself if the site needs it. Later requests act on the page that is open.
  The model gets the page's field names (redacted) and replies with `{{key}}` placeholders; `brain.py` fills the
  values on this computer. Dropdowns are matched by option text, dates and checkboxes are set in code.
  Only pages in Clawd's browser: your own Firefox or Chrome cannot be filled this way (use the screen instead).
- **Anything else on the screen** (an app's form, a button): no address in the request and no page open in Clawd's
  browser. A screenshot of the whole screen goes to the model, which plans clicks, typing and keys. The first step of
  each plan opens GNOME's remote-control dialog: turn on **Allow remote interaction** and click **Share**. GNOME
  shows the sharing icon in the top bar until the plan ends. Needs the Gemini API or Claude Code brain (agy is text only).
- **Every step is its own card**: "Clawd wants to: Fill “Email” with “…”", **Approve** or **Deny (stop)**.
  The card shows the real value (it stays on this computer). Deny, or 2 minutes without an answer, stops the plan.
  Clicks on buttons such as Submit, Send or Pay are flagged "⚠ This may submit or send".
- **Approve all (N)** on a card approves that step and the remaining safe ones. Clicks that may submit or send,
  and any click on the screen, still get their own card.
- Never typed, whatever the plan says: password fields, card numbers, CVV, bank details, PINs, one-time codes.
  Missing details are skipped and listed ("fill it in your details file").
- On the screen, typing is allowed only after one of Clawd's own clicks in the same plan, and the mascot hides
  before each step so the keys go to the app you clicked, not to Clawd.
- Afterwards the bubble lists what was done and skipped. Nothing about the result is sent back to the model.

How the screen is controlled: the xdg **RemoteDesktop portal** (`electron/scripts/remote.py`), which GNOME
provides on Wayland. No root, no daemon, nothing installed, and GNOME asks each time (no saved permission).
Rejected: `xdotool` (does not reach Wayland windows) and `ydotool` (needs `/dev/uinput` opened to your user or a
root daemon, which lets any program type anywhere).

Tests:
```bash
cd electron && npm run test:act          # form filling on a local test page, guards, plan checks (no real details)
npm run test:remote-live                 # live: full-screen test window, needs you to allow GNOME's dialog
```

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
- **Start at login**: writes or removes `~/.config/autostart/desktop-companion.desktop`.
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
- Screenshots (📷 and screen “Do it”) and voice recordings go to the model as they are; they cannot be redacted.
- Screen “Do it” assumes one monitor: click points are measured on a screenshot of the whole screen.
- Clawd cannot check where a screen click landed before it types; the card says what it aims at, you approve it.
- Claude Code reactions cannot tell when Claude is waiting for your input; the logs do not show it reliably.
- Codex is not offered as a brain yet: it would need its login copied into the sandbox.
