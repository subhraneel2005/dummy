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
- **Previous chats**: the clock button in the panel's header lists them; click one to continue it, ★ to keep it
  forever, 🗑 (twice) to delete it.
- **Memory.** Chats are kept in `~/.local/share/claude-companion/chats/` (one file per chat, mode 600), in the
  redacted form the model saw: placeholders, not your details. Recent turns go with each question; when a chat gets
  long, its older part is summarised by the smallest model after the answer is shown (needs a Gemini key; with agy
  or Claude Code the session's own memory carries it). Opening the panel shows the current chat (or the newest one
  from the last 6 hours); **+** starts a new one.
- **Notes only when needed.** General questions go out with no notes and no vault map. Notes are added when the
  question is about you ("my…", "have I…", a note's name), or when the model answers `NEED_NOTES`. What you say in
  the chat comes first; notes are background.
- **Models.** With the Gemini API: Flash-Lite for everything (chat, summaries, voice, form and screen plans). Measured on an
  8-field form: Flash took 58-62 s per plan (past the 60 s limit, so filling failed), Flash-Lite 1.7 s. A model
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

## Control screen: fill forms and act on the screen

Turn it on with the panel's **Control** button, the tray or Super+Shift+X. GNOME asks once (turn on **Allow remote
interaction** and click **Share**); the session stays until you turn Control off or click "Stop sharing" in the top bar.
While it is on, whatever you type is done on your screen:

1. Clawd takes a screenshot and plans **every field it can see** that it has a value for (unknown ones are skipped
   and listed), plus a scroll if the form continues below.
2. One card shows the whole plan with the exact values: **Approve all**, **Step by step** or **Cancel**.
3. It clicks and types, scrolls, looks again and plans the next part, up to 8 times. After **Approve all** the later
   parts run without new cards. A step that may submit, send or pay still asks: a form's submit button (checked in
   the page, so a button called "Continue" counts), a click whose label says so, **Return/Enter**, and typed text
   that contains a newline.
4. The bubble lists what was filled ("Email: …") and what was skipped.

**Opening apps and several steps.** A request can need more than one screen: "open Spotify and play Diljit Dosanjh".
Clawd may plan a **launch** step: it names an app, `pii/brain.py` matches the name against your installed `.desktop`
files (one clear match, else the step is dropped) and the app is started with `gtk-launch` and that file's id only;
text from the model is never run as a command. A launch **always gets its own card**, in every permission mode. Because
the app's window is not there yet, the rest of that plan is dropped and Clawd looks again (new screenshot), then searches,
presses Return (its own card: it may submit) and clicks Play, up to 8 looks in all. Each look is told what was already
done so it does not repeat it. It works through what is visible, so an app that needs a login or a dialog stops there.

**Permission mode** (the selector under the chat input):
- *Ask for each step*: a card per step.
- *Approve the plan* (default): one overview card, then Approve all or step by step. Opening an app still asks.
- *Auto*: no overview and no cards for filling, clicking, scrolling, opening apps or "Next"/"Back". **Only a submission asks**:
  a submit button (checked in the page), a label such as Submit/Send/Pay/Confirm, a Return outside a search box, or typed text
  with a newline. Return in a field whose label says search/find just starts the search.
A request can run on over several pages or screens by itself ("fill the form and submit it"): each look plans what it can
and says whether more follows (up to 8 looks); the submit is planned last and is the one card you answer.

Put a full address in the request ("fill the form at https://…"; a bare "example.com" is not recognised) to use
**Clawd's browser** instead: a window of its
own (separate logins, no file or camera access) where fields are filled directly, not by clicking.

- Values come from your details file through `{{key}}` placeholders, filled on this computer. Screenshots go to the
  model as they are: anything already on screen (including values typed earlier) is visible to it.
- Never typed, whatever the plan says: password fields, card numbers, CVV, bank details, PINs, one-time codes. On
  the screen this is checked on the label of the field Clawd clicks ("Password", "One-time code", "OTP", "Card
  expiry"…): after such a click nothing is typed until a click on another field, even a literal like 123456 that
  carries no placeholder name.
- **Sleep** (or Quit) stops a running plan at once, even after Approve all, and ends control mode. It also stops a
  text that is being typed (the helper checks between keys), drops requests still waiting for the brain, and forgets a
  pending screenshot.
- Typing on the screen only goes into a field Clawd itself just clicked, and Clawd hides while it acts so the keys
  reach the app underneath. It assumes one monitor.
- How the screen is controlled: the xdg RemoteDesktop portal (`electron/scripts/remote.py`), which GNOME provides on
  Wayland: no root, no daemon, nothing installed.

Tests: `npm run test:act` (form filling on a local test page, Approve all, permission modes, opening an app over three
looks, and a two-part screen run with stand-ins for GNOME's portals; no real details), `npm run test:setup` (the key
list and model order in the Setup page) and `npm run test:panel` (the permission selector and usage dial).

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

Only what you use often; everything else is in **Settings…**.

- **Clawd · backend · state**: which brain answers and whether it is ready, working or asleep.
- **Open Clawd · New chat · Speak · Control screen**: the same as the shortcuts and the panel's buttons.
- **Listen for “name”**: the hands-free switch (below); only offered once the local listener is installed.
- **Sleep / Wake up**: Sleep closes the mascot, stops the brain and any running plan, and ends control mode; only
  the icon stays.
- **Settings…**: the Setup window (below). **Quit**.

## Quick commands (no AI, nothing leaves the computer)

Short, exact commands are done by Clawd itself with a system tool, before any model is asked: **pause / play / next /
previous / what's playing** (any MPRIS player, e.g. Spotify, through D-Bus), **volume 30 / up / down / mute / unmute**
(`wpctl`, never above 100%), **dark mode / light mode** (`gsettings`), **timer 10 min** and **remind me in 20 minutes to
stretch** (a one-shot systemd user timer and a desktop notification: it fires even if Clawd is closed), **open
https://… / open my downloads folder** (`gio open`, only web addresses and your own folders, never a program),
**battery / disk space / am I online**, and **summarize / explain / translate / proofread my clipboard** (the copied text
goes to the model like a question). Anything that is not exactly one of these goes to the model as before ("play some
Diljit" is for the model, "pause" is not). In "Ask for each step" mode they get a card too. A tool that is missing here
(for example no music player running) is reported or left to the model. The code is `electron/companion-local.ts`.

## Permissions: what asks and why

Each card says why it appears, and the reason is logged too. A step needs its own card when it **may submit or send**:
- **Web page:** a submit button asks, naming the method and host ("submits a form (POST to example.com)"). A **GET search form**
  (role=search or a search box, no password field, nothing from your details typed, not a Buy/Send/Pay label) is only
  navigation and does not ask. A submit that appears while the plan runs still gets caught.
- **On the screen:** **Return** asks unless there is local evidence that it searches or navigates: your own request says so
  (search, find, play, open, go to…), the field is not a message box (message, reply, comment, email, post…), nothing
  personal was typed, and the request does not name a chat or mail app (Slack, Discord, WhatsApp, Gmail…) or a sending verb.
  A new line in typed text presses Return, so it asks too.
- Opening an app asks except in Auto; "Next" and "Back" never ask in Auto. Page text and the model can only make a step
  stricter, never skip a card.

## Logs and feedback

**One event log**: `~/.cache/claude-companion/logs/events.jsonl` (rotated at 2 MB, three files). One JSON line per event with a time,
the source (`main`, `brain`, `act`), the request id (`rid`, shared by everything one request did) and small facts: timings,
counts, model names and fallbacks, plan steps by kind, every approval card with its reason code and your decision, local
commands, power changes. Never a question, an answer, page text, a field label or a key.

**Feedback**: the *Feedback* button under the chat opens a short form (what it is about + a few words). Sending it saves
a record in `~/.local/share/claude-companion/feedback/` **first** (mode 0600), with your note (personal details hidden),
the last turns of the chat, the app's recent events, the settings (no keys) and the version; only then does the AI write
up what happened (summary, component, severity, evidence, suspected cause, suggested fix) into the same record. If the
model fails the record is kept anyway. Read them with `npm run feedback` (list) or `npm run feedback -- show ID`.

## Battery and AI use

- On battery power ("Be calmer on battery power" in Settings, on by default) activity drops a step, eye-following slows
  and the animation frame rate falls (checked once a minute from `/sys/class/power_supply`; Electron's own power events do not fire on Linux).
- Screenshots go to the model at most 1366 px wide as JPEG (about a third of the image tokens of a full-HD capture);
  clicks are on a 0-1000 scale so their accuracy does not depend on it. The installed-app list is sent only when the
  request could open something.
- Real footprint at rest is about 190 MB (PSS: shared memory counted once) and about 2.5% of one core; the long-lived
  Python brain stops after 10 idle minutes.

## Hands-free: call Clawd by a name

Switch on **Listen for my name** (Settings → Hands-free, or the tray) and choose the name(s) Clawd answers to (default
"claude"; letters only, up to five). Say the name, wait for the ear, then speak your request; Clawd stops recording when
you stop talking, shows what it heard for 3 seconds (**Escape cancels**), then asks it, or does it on the screen if
Control is on (so in Auto a misheard request would act: that is why the 3-second pause is there).

- **Private by design.** The name is spotted by a small speech model (Vosk) running here: `pii/listen.py` reads the
  microphone with `arecord`, skips silence with a loudness check (a quiet room costs about 0.005% of one core;
  loud music keeps it busy, about 5%), and only the recogniser's "was the name said" ever leaves it. Nothing is
  recorded to disk, nothing the recogniser hears is logged, and no audio is sent anywhere until the name is heard and you
  speak a request (that recording goes to Gemini like the Speak button). The mascot shows an **ear mark** while the
  microphone is open for the name, and GNOME's microphone indicator stays on. It stops on Sleep, Quit or the switch.
- **Install once** (about 48 MB: the vosk package from pypi.org and the small English model from alphacephei.com,
  into `~/.local/share/claude-companion/listen`, nothing system-wide): `sh electron/scripts/install-listener.sh`.
- The name must be a word the model knows ("claude" is; "clawd" is not: Setup says so and offers other spellings;
  "claude, clawed" is a good pair). Short names mishear more. Needs a Gemini key for the spoken request itself.
- Tests: `npm run test:voice` (the whole flow with a fake microphone), the listener selftest in `npm run test:act`.

## Accessibility

Reduced motion (`prefers-reduced-motion`) stops walking, climbing, confetti and the idle play; the panel and cards
have screen-reader roles and labels (answers are announced, an approval card is an alert dialog and takes focus when
its 0.6 s guard ends), icon-only buttons are labelled, focus is always visible, **Escape** closes the panel (or Denies
a waiting card), and the panel's text scales with the system font size.

## Privacy summary

Redacted before leaving: your details in prompts, notes and saved chats. Not redacted: a screenshot (Control and the
Screen button) and a voice recording. Stored: chats (redacted, 0600; choose how long, or **when Clawd quits or sleeps**),
usage counts, timings. Logged: timings, counts and model names only. API errors shown to you carry Google's short
reason, never the raw reply. **Clear cache** also removes the usage counts.

## Settings (Setup window)

- **Brain**: agy, Claude Code or Gemini API keys; **Use my notes** (off = the vault is never read); vault folder.
- **Gemini keys**: add as many as you like, each with a **name**; rename, replace (Update key) or remove one at any time.
  A key is encrypted with the system keyring and never shown again: the page only gets the name and the last four
  characters. An older single key became "Default". **Load models** asks Google which chat models that key can use.
- **Model order**: the models to try, top first. When one is busy (503), out of quota (429), retired (404), slow or
  unreachable, the next one answers; a bad request (400) is not retried, and a rejected key (401/403) skips its other
  models. A model that just failed is skipped for 3 minutes, and one request spends at most 75 s across all of them.
  With no order set, Flash-Lite then Flash is used. Each answer's model is logged (timings only).
- **Usage dial** (under the chat input): requests today against a limit. Google offers no call that reports the
  remaining quota, so Clawd **counts on this computer** per model and per day (midnight Pacific is when Gemini's daily
  quotas restart) and shows the limit Google named the last time it refused a request, else the "Requests per day" you set
  in Setup. Use of the same key elsewhere is not seen. Tokens are counted too. Only counts are stored
  (`~/.cache/claude-companion/usage.json`), never text.
- **Mascot**: walk, play and climb walls; liveliness Calm / Normal / Lively (about once a minute / every 6-12 s /
  every 3-6 s while you use the laptop); react to Claude Code (confetti when a turn ends, waving while Claude waits
  for you); hourly drink-water reminder; put Clawd back in the corner.
- **Chats and data**: delete chats not opened for 7 / 30 / 90 / 365 days or never (starred chats are never deleted);
  open the chats or logs folder; delete all chats; clear the cache (redacted note copy and logs; sign-ins are kept).
- **System**: start at login; install the keyboard shortcuts in GNOME; free memory now; restart brain.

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
| Saved chats (redacted: placeholders, not your details) | `~/.local/share/claude-companion/chats/` | deleted after 30 days unused (Settings: 7/30/90/365/never); starred chats are kept |
| Redacted copy of your notes | `~/.cache/claude-companion/vault/` | rebuilt when a note changes |
| Logs (timings and counts, never text) | `~/.cache/claude-companion/logs/` | about 1 MB each, one old file kept |
| agy / Claude Code sign-in homes | `~/.cache/claude-companion/agy-home`, `claude-home` | until you delete them (that signs you out) |
| Settings, encrypted keys, Electron's own cache | `~/.config/desktop-companion/` | |


## Resource use

The model is not started at launch. The cursor is checked 8 times a second only while it moves, then less and less often (about once a second when still); the listener skips silence. It starts when you open the input, while you type, and stops after 10 idle minutes; `agy` alone holds about 250 MB.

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

- Answers never fill in a password, card or other secret key from your details file, and a link whose address holds
  a placeholder is shown as plain text (one click could otherwise carry the real value out).
- A malformed entry in the details file (a date not written YYYY-MM-DD, a phone number with no digits) is skipped
  instead of breaking every question. The notes folder must be an absolute folder that is not inside a
  `Confidential` folder, and a link into one is refused as well (the path is resolved first); otherwise the folder in use is kept.
- Redaction only catches what is in your details file, plus patterns for email, phone, Aadhaar, PAN, SSN, IBAN and
  card numbers (Luhn-checked).
- Note picking is word matching, not meaning: a question worded differently from the note can miss it.
- `agy` signs in through the system keyring. The sandbox may read that one entry only; `check` verifies others are refused.
- City, state and the GitHub handle are not replaced.
- The sandbox shares the network.
- Screenshots (📷 Screen and Control screen) and voice recordings go to the model as they are; they cannot be redacted.
- Control screen works with one monitor: with several it stops with a message, because the screenshot would show all
  of them while remote control targets one (clicks would land in the wrong place).
- Clawd cannot check where a screen click landed before it types; the card says what it aims at, you approve it.
- Claude Code reactions cannot tell when Claude is waiting for your input; the logs do not show it reliably.
- Codex is not offered as a brain yet: it would need its login copied into the sandbox.
