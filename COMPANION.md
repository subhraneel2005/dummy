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
- While Clawd itself works on your request it sits at its laptop and types. Claude Code: confetti when a turn
  finishes, waving while it waits for you.
- Drag Clawd itself to move it (a click still opens the panel).
- While you use the laptop it plays (Normal: every 6-12 s): sports (dribble, jump rope, kick, push-ups, juggling)
  and time pass (sweep, conduct, read, stretch); it walks, often to a screen edge, and climbs the wall there. Asleep after 10 minutes without you; moving the mouse wakes it.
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

## Do it: fill forms and act on the screen (you see the whole plan first)

The plan comes first, on one card: every step with the exact value it will type. **Approve all** runs it; steps that
may submit, send or pay still ask once more. **Step by step** asks for each step; **Cancel** does nothing.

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

The tray icon is a small black Clawd (hollow while asleep).

- **Clawd · backend · state**: which brain answers and whether it is ready, working or asleep.
- **Open Clawd**: opens the panel (same as clicking the mascot or Super+Shift+C).
- **New chat**: starts a fresh conversation; the old one stays saved.
- **Speak**: opens the panel and starts the microphone (click Stop or press Super+Shift+V again).
- **Control screen mode**: GNOME asks once to allow remote control; while it is on, every request is acted out on
  your screen with a fresh screenshot (see "Do it"). Off ends the session; so does "Stop sharing" in the top bar.
- **Brain ›**
  - **Use my notes when a question is about me**: off = Clawd never looks at your vault.
  - **Free memory now**: stops the model process (it restarts on the next question).
  - **Restart brain**: if answers hang.
  - **Setup…**: backend (agy, Claude Code, Gemini API), keys, model and vault folder.
- **Mascot ›**
  - **Walk, play and climb walls**: off = it stays where you put it.
  - **Calm / Normal / Lively**: how often it plays while you use the laptop (about every minute / 6-12 s / 3-6 s).
    When you are away it slows down, and after 10 minutes it sleeps.
  - **React to Claude Code**: confetti when a Claude Code turn finishes, waving while Claude waits for you (a
    question or a permission prompt). Reads only tool names and turn ends from Claude Code's local logs.
  - **Drink-water reminder (hourly)**.
  - **Put back in the corner**: if it got lost on another screen.
- **Data ›** open the saved chats or the logs; **Delete all saved chats…**; **Clear cache…** (the redacted note
  copy, rebuilt on the next question, and the logs; sign-ins are kept). Both ask first.
- **Start at login**: writes or removes `~/.config/autostart/desktop-companion.desktop`.
- **Keyboard shortcuts ›** lists them; **Install them in GNOME** adds them (also: `sh electron/scripts/install-shortcuts.sh`).
- **Sleep / Wake up**: Sleep closes the mascot and stops the brain; only the icon stays.
- **Quit**.

## Keyboard shortcuts

Wayland gives apps no global keys, so these are GNOME custom shortcuts that run `companion.sh` with a flag
(Settings › Keyboard › Custom Shortcuts shows and changes them):

| Keys | Does | Flag |
|---|---|---|
| Super+Shift+C | open / close Clawd | `--toggle-talk` |
| Super+Shift+V | speak (again to stop) | `--speak` |
| Super+Shift+S | screenshot for the next question | `--screen` |
| Super+Shift+X | control screen mode on / off | `--control` |

In the panel: Enter sends, Shift+Enter adds a line, Esc closes.

## Data, cache and logs

| What | Where | Kept |
|---|---|---|
| Saved chats (redacted: placeholders, not your details) | `~/.local/share/claude-companion/chats/` | 30 days since last use, then deleted |
| Redacted copy of your notes | `~/.cache/claude-companion/vault/` | rebuilt when a note changes |
| Logs (timings and counts, never text) | `~/.cache/claude-companion/logs/` | about 1 MB each, one old file kept |
| agy / Claude Code sign-in homes | `~/.cache/claude-companion/agy-home`, `claude-home` | until you delete them (that signs you out) |
| Settings, encrypted keys, Electron's own cache | `~/.config/desktop-companion/` | |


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
