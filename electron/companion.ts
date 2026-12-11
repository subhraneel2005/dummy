// Floating mascot + tray + setup. Talks only to pii/brain.py, which does the redaction and the sandboxing.
import { app, BrowserWindow, clipboard, dialog, ipcMain, Menu, nativeImage, screen, shell, Tray, type NativeImage } from "electron";
import { execFile, execFileSync, spawn, type ChildProcessWithoutNullStreams } from "node:child_process";
import { existsSync, mkdirSync, readdirSync, readFileSync, realpathSync, statSync, unlinkSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { isAbsolute, join, sep } from "node:path";
import { watchClaude } from "./claude-watch.js";
import { CACHE_DIR, CHATS_DIR, log as writeLog, newRid, recentEvents } from "./companion-log.js";
import { cleanNames, listenHooks, listenInstalled, listenState, resumeListening, startListening, stopListening, usableNames } from "./companion-listen.js";
import { effectiveActivity, onBattery } from "./companion-power.js";
import { shrinkImage } from "./companion-image.js";
import { describeLocal, parseLocal, runLocal } from "./companion-local.js";
import { abortAct, act, askApproval, registerAct, screenModeOn, setPermission, setScreenMode } from "./companion-act.js";
import {
  addKey, fetchModels, hasSecret, isFirstRun, listKeys, loadSettings, readKey, readSecret, removeKey, renameKey, saveSecret,
  saveSettings, updateKey, type Backend, type Settings,
} from "./companion-settings.js";

const assets = join(import.meta.dirname, "..", "mascot");
const brain = join(import.meta.dirname, "..", "..", "pii", "brain.py");
const screenshotScript = join(import.meta.dirname, "..", "scripts", "screenshot.py");
const CLOSED = { width: 132, height: 124 }; // first paint only: the page then sizes the window to what it draws
const BACKEND_NAMES: Record<Backend, string> = { agy: "agy", claude: "Claude Code", "gemini-api": "Gemini API" };

app.setName("desktop-companion");
// Measured idle: GPU process 84-105 wakeups/s and ~4% CPU; software compositing has none for this tiny
// window (total wakeups 154/s -> 42/s, CPU 9.5% -> 4.4%). Also the setting Electron documents for
// transparent windows on Linux.
app.commandLine.appendSwitch("disable-gpu");

let settings: Settings = loadSettings();
setPermission(settings.permission);
let win: BrowserWindow | null = null;
let setupWin: BrowserWindow | null = null;
let tray: Tray | null = null;
let on = true;
let quitting = false;
let busy = false;
let asleep = false; // the mascot's own sleep state, reported by the page
let stopWatch: (() => void) | null = null;
// files from the last answer; the page only ever sends an index into this list, never a path
let files: { path: string; icon: NativeImage }[] = [];
let shotMime = "image/png";
let shot: string | null = null; // the screenshot waiting to go with the next question (base64 PNG)
let lastAnswer = "";
let chatId: string | null = null; // the conversation the next question continues (brain.py keeps it on disk)
let resetAfterAnswer = false; // "Delete all chats" came while a question was running
let chatGen = 0; // bumped whenever the selected chat changes: a slower reply can then never undo a newer choice
const CHAT_ID = /^[0-9]{8}-[0-9]{6}-[0-9a-f]{6}$/;
function newChat() {
  chatGen++;
  chatId = null;
}
let speaker: ReturnType<typeof spawn> | null = null;

function vaultReal() {
  try {
    return realpathSync(settings.vault);
  } catch {
    return settings.vault;
  }
}

// ---------- windows ----------

// keep a rectangle inside the work area of the display it is (mostly) on
function clampToScreen(r: Electron.Rectangle): Electron.Rectangle {
  const wa = screen.getDisplayMatching(r).workArea;
  const width = Math.min(r.width, wa.width), height = Math.min(r.height, wa.height);
  return {
    width, height,
    x: Math.round(Math.min(Math.max(r.x, wa.x), wa.x + wa.width - width)),
    y: Math.round(Math.min(Math.max(r.y, wa.y), wa.y + wa.height - height)),
  };
}

function createWindow() {
  const { workArea } = screen.getPrimaryDisplay();
  const size = CLOSED;
  const start = clampToScreen(settings.pos
    ? { ...size, ...settings.pos }
    : { ...size, x: workArea.x + workArea.width - size.width - 16, y: workArea.y + workArea.height - size.height - 16 });
  panelOpen = false;
  win = new BrowserWindow({
    ...start,
    frame: false,
    transparent: true,
    resizable: true, // Linux refuses setBounds on fixed windows
    skipTaskbar: true,
    alwaysOnTop: true,
    show: false,
    webPreferences: { preload: join(assets, "preload.cjs"), contextIsolation: true, sandbox: true, spellcheck: false },
  });
  win.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
  win.webContents.on("will-navigate", (event) => event.preventDefault());
  win.loadFile(join(assets, "index.html"));
  win.once("ready-to-show", () => on && win?.showInactive());
  win.webContents.on("did-finish-load", () => {
    sendAnchor();
    sendPrefs();
  });
  win.on("move", onMoved);
  win.on("show", () => {
    win?.setVisibleOnAllWorkspaces(true); // else it stays on its first workspace; GNOME ignores it before the window is shown
    updatePolling();
  });
  win.on("hide", updatePolling);
  win.on("closed", () => {
    win = null;
    shot = null; // the new page starts without the attachment chip: a pending screenshot must not travel unseen
    stopWalk();
    stopDrag(); // the page can be gone mid-drag (Sleep, a crash): the next drag must start clean
    updatePolling();
  });
  asleep = false; // a new page starts awake
}

function openSetup() {
  if (setupWin) return setupWin.focus();
  setupWin = new BrowserWindow({
    width: 560,
    height: 720,
    title: "Companion setup",
    autoHideMenuBar: true,
    webPreferences: { preload: join(assets, "setup-preload.cjs"), contextIsolation: true, sandbox: true, spellcheck: false },
  });
  setupWin.webContents.setWindowOpenHandler(({ url }) => {
    if (url.startsWith("https://")) shell.openExternal(url); // help links open in the browser
    return { action: "deny" };
  });
  setupWin.webContents.on("will-navigate", (event) => event.preventDefault());
  setupWin.loadFile(join(assets, "setup.html"));
  setupWin.on("closed", () => {
    setupWin = null;
    // first run: the mascot appears once setup is closed (not when disconnected, and not while quitting:
    // Quit closes this window too, and restarting here used to cancel the quit)
    if (!win && on && !quitting) startCompanion();
  });
}

// ---------- size and place: a transparent window still swallows clicks, so it is never bigger than what is drawn ----------
// The page measures what it draws and asks for exactly that. The mascot's own corner stays put: the window grows away
// from the nearest screen edges (up and left from the bottom-right, down and right from the top-left, and so on).
let panelOpen = false; // anything besides the mascot on screen (input, reminder, approval card)
let anchor = { h: "right", v: "bottom" };

function computeAnchor() {
  if (!win) return;
  const b = win.getBounds();
  const wa = screen.getDisplayMatching(b).workArea;
  anchor = {
    h: b.x + b.width / 2 < wa.x + wa.width / 2 ? "left" : "right",
    v: b.y + b.height / 2 < wa.y + wa.height / 2 ? "top" : "bottom",
  };
}
function sendAnchor() {
  computeAnchor();
  // the work area's height too: the panel never grows taller than the screen (its text areas shrink first)
  const avail = win ? screen.getDisplayMatching(win.getBounds()).workArea.height : 0;
  win?.webContents.send("anchor", anchor.h, anchor.v, avail);
}
// what the page needs to know: how lively to be, whether control-screen mode is on
// ---------- battery: calmer while unplugged (checked once a minute) ----------
let unplugged = false;
const saving = () => settings.batterySaver && unplugged;
setInterval(() => {
  const now = onBattery();
  if (now === unplugged) return;
  unplugged = now;
  writeLog("main", "power", { battery: now, saver: settings.batterySaver });
  sendPrefs();
}, 60_000).unref();
unplugged = onBattery();

function sendPrefs() {
  win?.webContents.send("prefs", { activity: effectiveActivity(settings.activity, saving()), battery: saving(), climb: settings.roam, screen: screenModeOn(), permission: settings.permission,
    listening: listenState() === "listening" }); // the ear mark: only while the microphone is open for the name
}

function fit(width: number, height: number, open: boolean, form: boolean) {
  if (!win) return;
  if (open) stopWalk();
  if (!panelOpen && open) {
    sendAnchor(); // the side is chosen when the panel opens, never while it is open
    closedBounds = win.getBounds();
  }
  // closing: back exactly where the mascot was, even if the open panel had to be pushed in from a screen edge
  const b = !open && panelOpen && closedBounds ? closedBounds : win.getBounds();
  if (!open) closedBounds = null;
  const wasForm = formOpen;
  panelOpen = open;
  formOpen = form;
  if (form && !wasForm) send({ warm: true }); // start the model while the question is being typed
  const w = Math.ceil(width), h = Math.ceil(height);
  const cur = win.getBounds();
  const next = clampToScreen({
    width: w, height: h,
    x: anchor.h === "right" ? b.x + b.width - w : b.x,
    y: anchor.v === "bottom" ? b.y + b.height - h : b.y,
  });
  if (next.x === cur.x && next.y === cur.y && next.width === cur.width && next.height === cur.height) return;
  ownMoveUntil = Date.now() + 500;
  win.setBounds(next);
}
let closedBounds: Electron.Rectangle | null = null; // the mascot-only window, kept while the panel is open
let ownMoveUntil = 0; // moves before this come from setBounds, not from the user dragging
let formOpen = false;

// remember where the mascot was left; the side it faces follows it (only while closed: never flip an open panel)
let moveTimer: NodeJS.Timeout | null = null;
function onMoved() {
  if (panelOpen && Date.now() > ownMoveUntil) closedBounds = null; // dragged while open: close where it now is
  if (moveTimer) clearTimeout(moveTimer);
  moveTimer = setTimeout(() => {
    if (!win || panelOpen || walkTimer) return;
    sendAnchor();
    const { x, y } = win.getBounds();
    if (settings.pos?.x !== x || settings.pos?.y !== y) {
      settings = { ...settings, pos: { x, y } };
      saveSettings(settings);
    }
  }, 400);
}

// ---------- walking: the window slides along the screen while the page plays the walk ----------
let walkTimer: NodeJS.Timeout | null = null;
const WALK_SPEED = 70; // px per second: an easy stroll

let dragTimer: NodeJS.Timeout | null = null;
function stopDrag() {
  if (dragTimer) clearInterval(dragTimer);
  dragTimer = null;
}
let walkHome: { x: number; y: number } | null = null; // where a climb started: an interrupted climb goes back there
function stopWalk() {
  if (walkTimer) clearInterval(walkTimer);
  walkTimer = null;
  if (walkHome && win) win.setPosition(walkHome.x, walkHome.y);
  walkHome = null;
}

// a walk is a list of legs; each slides the window with ease-in-out, pauses included (dx = dy = 0)
function runWalk(start: { x: number; y: number }, legs: { dx: number; dy: number; ms: number }[]) {
  let i = 0, t0 = Date.now(), from = { ...start };
  walkTimer = setInterval(() => {
    if (!win) return stopWalk();
    const leg = legs[i]!;
    const t = Math.min(1, (Date.now() - t0) / leg.ms);
    const e = t < 0.5 ? 2 * t * t : 1 - (-2 * t + 2) ** 2 / 2; // no lurch at start or stop
    if (leg.dx || leg.dy) win.setPosition(Math.round(from.x + leg.dx * e), Math.round(from.y + leg.dy * e));
    if (t < 1) return;
    from = { x: from.x + leg.dx, y: from.y + leg.dy };
    t0 = Date.now();
    if (++i >= legs.length) {
      walkHome = null; // finished where it started
      stopWalk();
      onMoved();
    }
  }, 50); // 20 moves a second: smooth enough at walking pace, and each move costs XWayland a round trip
}

function stroll() {
  if (!win || walkTimer || !settings.roam) return null;
  const b = win.getBounds();
  if (panelOpen) return null; // the input or a card is open
  const wa = screen.getDisplayMatching(b).workArea;
  const minX = wa.x, maxX = wa.x + wa.width - b.width;
  // at a side edge: sometimes climb the wall, look around up there, and come back down
  const wall = b.x <= minX + 2 ? "left" : b.x >= maxX - 2 ? "right" : null;
  const room = b.y - wa.y - 20;
  if (wall && room > 120 && Math.random() < 0.75) {
    const rise = Math.round(120 + Math.random() * Math.min(room - 120, 280));
    const up = (rise / (WALK_SPEED * 0.85)) * 1000, hang = 1800; // climbing is a bit slower than walking
    runWalk(b, [{ dx: 0, dy: -rise, ms: up }, { dx: 0, dy: 0, ms: hang }, { dx: 0, dy: rise, ms: up }]);
    walkHome = { x: b.x, y: b.y };
    return { climb: wall, up, hang, down: up, ms: up * 2 + hang };
  }
  const edge = Math.random() < 0.55; // often off to a screen edge, to play or climb there
  const target = edge ? (Math.random() < 0.5 ? minX : maxX) : Math.round(minX + Math.random() * (maxX - minX));
  const dist = target - b.x;
  if (Math.abs(dist) < 40) return null;
  const ms = (Math.abs(dist) / WALK_SPEED) * 1000;
  runWalk(b, [{ dx: dist, dy: 0, ms }]);
  return { dir: dist < 0 ? "left" : "right", ms, edge };
}

// ---------- drink-water reminder ----------
const WATER_EVERY = 60 * 60 * 1000;
let waterTimer: NodeJS.Timeout | null = null;

function scheduleWater(ms = WATER_EVERY) {
  if (waterTimer) clearTimeout(waterTimer);
  waterTimer = settings.water && on
    ? setTimeout(() => {
        win?.webContents.send("remind", "water");
        scheduleWater(); // the next one comes an hour later even if this one is ignored
      }, ms)
    : null;
}

// ---------- eyes follow the cursor: polled only while the mascot is visible and awake ----------

let lastLook = "";
let poll: NodeJS.Timeout | null = null;
let lastCursor = "";
let still = 0; // checks in a row without the cursor moving
// returns whether the cursor moved at all
function followCursor(): boolean {
  if (!win) return false;
  const cursor = screen.getCursorScreenPoint();
  const moved = `${cursor.x},${cursor.y}` !== lastCursor;
  lastCursor = `${cursor.x},${cursor.y}`;
  const b = win.getBounds();
  // in steps of 8 px, so small mouse moves send nothing; the page turns it into an eye direction
  const dx = Math.round((cursor.x - b.x) / 8) * 8, dy = Math.round((cursor.y - b.y) / 8) * 8;
  const look = `${dx},${dy}`;
  if (look !== lastLook) win.webContents.send("look", dx, dy);
  lastLook = look;
  return moved;
}
// awake and the cursor moving: 8 checks a second for the eyes; a still cursor is checked less and less often (down to
// about once a second), which the eyes cannot show; asleep: one every 2 s, only to notice you are back
let pollEvery = 0;
function pollDelay() {
  if (asleep) return 2000;
  return saving() ? (still > 40 ? 1500 : still > 8 ? 800 : 300) : still > 40 ? 800 : still > 8 ? 300 : 125;
}
function pollTick() {
  poll = null;
  if (!pollEvery) return;
  still = followCursor() ? 0 : still + 1;
  poll = setTimeout(pollTick, pollDelay());
}
function updatePolling() {
  const every = !win?.isVisible() ? 0 : asleep ? 2000 : 125;
  if (every === pollEvery) return;
  if (poll) clearTimeout(poll);
  poll = null;
  pollEvery = every;
  still = 0;
  if (every) poll = setTimeout(pollTick, every);
}

// ---------- brain process ----------
// One brain process while the companion is on. It starts the model only when needed (input opened or a
// question) and stops it after 10 idle minutes. Messages are JSON lines on stdin, never argv.

let brainProc: ChildProcessWithoutNullStreams | null = null;
let pending: ((reply: unknown) => void) | null = null;

// ---------- usage dial: the brain counts requests per model and Pacific day in usage.json (no text in it) ----------
function nextPacificMidnight(now = Date.now()) {
  const p = Object.fromEntries(new Intl.DateTimeFormat("en-US", { timeZone: "America/Los_Angeles", hour12: false, hour: "numeric", minute: "numeric", second: "numeric" })
    .formatToParts(now).map((x) => [x.type, Number(x.value)])) as Record<string, number>;
  return now + (86400 - ((p.hour! % 24) * 3600 + p.minute! * 60 + p.second!)) * 1000; // only the hour can read 24 (midnight) // an hour off on the two days a year the clocks change
}

function readUsage() {
  type Counts = { n: number; in: number; out: number };
  let file: { counts?: Record<string, Counts>; limits?: Record<string, { day?: number; until?: number }>; reset_at?: number } = {};
  try { file = JSON.parse(readFileSync(join(CACHE_DIR, "usage.json"), "utf8")); } catch {}
  const now = Date.now();
  const fresh = typeof file.reset_at === "number" && file.reset_at * 1000 > now; // an old day's counts are not today's
  const counts = fresh ? file.counts ?? {} : {};
  const api = settings.backend === "gemini-api";
  const primary = api ? geminiChain()[0]?.model ?? "gemini-flash-lite-latest" : settings.backend;
  const lim = file.limits?.[primary];
  return {
    primary,
    used: counts[primary]?.n ?? 0,
    limit: lim?.day ?? (api ? settings.dailyLimit : 0), // what Google reported, else the figure set in Setup
    learned: Boolean(lim?.day),
    resetAt: fresh ? file.reset_at! * 1000 : nextPacificMidnight(now),
    blockedUntil: lim?.until && lim.until * 1000 > now ? lim.until * 1000 : 0,
    models: Object.entries(counts).map(([name, c]) => ({ name, n: c.n, tokens: c.in + c.out })).sort((a, b) => b.n - a.n).slice(0, 8),
    api,
  };
}

function geminiChain() {
  const keys = new Map<string, string>();
  return settings.models.flatMap((m) => {
    if (!keys.has(m.keyId)) keys.set(m.keyId, readKey(m.keyId));
    const key = keys.get(m.keyId)!;
    return key ? [{ key, model: m.model }] : [];
  });
}

function brainConfig() {
  return {
    backend: settings.backend,
    model: settings.model,
    vault: settings.vault,
    use_notes: settings.useNotes,
    key: settings.backend === "agy" ? "" : readSecret(settings.backend),
    gemini_key: hasSecret("gemini-api") ? readSecret("gemini-api") : "", // voice input, whatever the brain
    chain: geminiChain(), // the ordered models to try; empty = the brain's own default order
    chat_days: settings.chatDays,
  };
}

function send(msg: object) {
  brainProc?.stdin.write(JSON.stringify(msg) + "\n");
}

function startBrain() {
  const child = spawn("python3", ["-B", brain, "serve"]);
  brainProc = child;
  child.stderr.resume();
  child.stdin.on("error", () => {}); // a brain that already exited: no uncaught EPIPE ("exit" below reports it)
  let inbox = ""; // this child's own partial output: never mixed with a replacement process's
  child.stdout.on("data", (chunk) => {
    if (brainProc !== child) return; // a stopped brain that is still finishing must not answer the next question
    inbox += chunk;
    let end;
    while ((end = inbox.indexOf("\n")) >= 0) {
      const line = inbox.slice(0, end);
      inbox = inbox.slice(end + 1);
      let reply: unknown;
      try {
        reply = JSON.parse(line);
      } catch {
        reply = { error: "The brain sent something unreadable." };
      }
      pending?.(reply);
      pending = null;
    }
  });
  child.on("exit", () => {
    if (brainProc !== child) return;
    brainProc = null;
    pending?.({ error: "The brain stopped. Run: python3 pii/brain.py check" });
    pending = null;
    buildMenu();
  });
  child.on("error", () => {}); // "exit" above reports it
  send({ config: brainConfig() });
  buildMenu();
}

function stopBrain(now = false) {
  const child = brainProc;
  if (!child) return;
  brainProc = null; // the exit handler then ignores this child
  pending?.({ error: "Companion turned off." });
  pending = null;
  child.stdin.end(); // EOF: brain.py closes the model and the keyring proxy itself
  // on quit the app exits before a timer would fire, and the brain only sees EOF after its current question
  if (now) child.kill("SIGTERM");
  else setTimeout(() => child.exitCode === null && child.kill("SIGTERM"), 5000);
  buildMenu();
}

// The brain answers one request at a time, so requests wait in line here: two at once (the chat list and a
// question, say) can never share the one `pending` slot and swap answers.
let lifeGen = 0; // bumped by Sleep: a request queued before it must not start the brain afterwards
const REQUEST_TIMEOUT = 240_000; // above the brain's worst case: a 60 s turn, one retry, a follow-up and a note rebuild
let queue: Promise<unknown> = Promise.resolve();
function request(msg: object): Promise<unknown> {
  const life = lifeGen; // fixed when the request is made
  const run = () => new Promise<unknown>((resolve) => {
    if (life !== lifeGen) return resolve({ error: "Companion turned off." }); // Sleep came first: nothing is sent
    if (!brainProc) startBrain();
    // a wedged brain (a hung mount, a stalled model) must not leave the panel on its dots for ever
    const timer = setTimeout(() => {
      if (pending !== done) return;
      pending = null;
      resolve({ error: "The brain did not answer in time. It was restarted: try again." });
      stopBrain();
    }, REQUEST_TIMEOUT);
    const done = (reply: unknown) => {
      clearTimeout(timer);
      resolve(reply);
    };
    pending = done;
    send(msg);
  });
  const result = queue.then(run, run);
  queue = result.catch(() => {});
  return result;
}

// the pending screenshot goes with this one question; `used` tells the page whether it was consumed
// A short command Clawd can do itself (volume, pause, timer...): done here, no model, no screenshot. null = not one.
async function tryLocal(text: string): Promise<{ say: string; ai?: string; desc: string } | null> {
  const a = parseLocal(text);
  if (!a) return null;
  const desc = describeLocal(a), rid = newRid();
  if (settings.permission === "manual" && (await askApproval(win, desc)) === "no") return { say: "Cancelled.", desc };
  try {
    const r = await runLocal(a, { clipboard: () => clipboard.readText() });
    writeLog("main", "local", { kind: a.kind, ok: true }, rid);
    return { ...r, desc };
  } catch (e) {
    writeLog("main", "local", { kind: a.kind, ok: false, error: (e as Error).message }, rid);
    return null; // the tool is missing here: the model may still manage
  }
}

let appVersion = "";
try { appVersion = execFileSync("git", ["-C", join(import.meta.dirname, ".."), "rev-parse", "--short", "HEAD"], { timeout: 3000 }).toString().trim(); } catch {}
let lastRid = ""; // the newest request's id, for the feedback form
function ask(question: string): Promise<unknown> {
  const image = shot ? { mime: shotMime, data: shot } : undefined;
  shot = null;
  const rid = (lastRid = newRid());
  writeLog("main", "ask", { chars: question.length, image: Boolean(image), backend: settings.backend, chain: settings.models.length }, rid);
  return request({ question, image, chat: chatId, rid });
}

// GNOME's own picker via the screenshot portal. The mascot hides meanwhile so it is not in the picture;
// the file the portal saved is read and deleted, so no screenshot is left on disk.
let screenshotting = false; // one picker at a time
function takeScreenshot(): Promise<{ ok?: true; error?: string }> {
  if (screenshotting) return Promise.resolve({ error: "A screenshot is already being taken." });
  screenshotting = true;
  const origin = win; // the page this capture belongs to
  win?.hide();
  return new Promise((resolve) => {
    execFile("python3", ["-I", screenshotScript], { timeout: 130_000 }, (err, stdout) => {
      screenshotting = false;
      if (on) win?.showInactive();
      const path = stdout.trim();
      if (err) return resolve({ error: "Screenshot failed." }); // the helper's own message stays out of the page
      if (!path) return resolve({ error: "Screenshot cancelled." });
      try {
        if (statSync(path).size > 15_000_000) throw new Error("image too large");
        if (!origin || origin.isDestroyed() || win !== origin) return resolve({ error: "Screenshot cancelled." }); // its page is gone: nothing is attached unseen
        const small = shrinkImage(readFileSync(path));
        shot = small.data;
        shotMime = small.mime;
        resolve({ ok: true });
      } catch (e) {
        resolve({ error: "Could not read the screenshot." });
      } finally {
        try { unlinkSync(path); } catch {}
      }
    });
  });
}

function speak(text: string) {
  if (speaker) {
    speaker.kill();
    speaker = null;
    spawn("spd-say", ["-C"]).on("error", () => {});
    return false;
  }
  if (!text) return false;
  // text on stdin, never argv: an answer can hold filled-in personal details, and argv is visible to all
  const p = spawn("spd-say", ["-w", "-e"], { stdio: ["pipe", "ignore", "ignore"] });
  speaker = p;
  p.on("error", () => {});
  p.on("exit", () => {
    if (speaker === p) speaker = null;
    win?.webContents.send("speaking", false);
  });
  p.stdin?.end(text);
  return true;
}

/** The ordered model list from the page: only keys that exist, plain model names, no repeats, at most 12. */
function cleanModels(raw: unknown): Settings["models"] {
  if (!Array.isArray(raw)) return settings.models;
  const have = new Set(listKeys().map((k) => k.id)), seen = new Set<string>(), out: Settings["models"] = [];
  for (const m of raw as { keyId?: unknown; model?: unknown }[]) {
    if (typeof m?.keyId !== "string" || typeof m.model !== "string" || !have.has(m.keyId) || !/^[\w.\-]{1,80}$/.test(m.model)) continue;
    const id = m.keyId + "/" + m.model;
    if (!seen.has(id) && out.length < 12) { seen.add(id); out.push({ keyId: m.keyId, model: m.model }); }
  }
  return out;
}

// Chat retention "when Clawd quits or sleeps": the unstarred chats go (done here, not by the brain, which may be
// stopped before it can)
function forgetChats(cutoff = Date.now()) {
  if (settings.chatDays !== -1) return;
  try {
    for (const n of readdirSync(CHATS_DIR)) {
      if (!n.endsWith(".json")) continue;
      const path = join(CHATS_DIR, n);
      if (statSync(path).mtimeMs > cutoff) continue; // written after Sleep or Quit: the next session's chat
      let starred = false;
      try { starred = JSON.parse(readFileSync(path, "utf8")).starred === true; } catch {}
      if (!starred) unlinkSync(path);
    }
  } catch {}
}

// ---------- listening for the name: only while it is switched on, the companion is awake and the recogniser is installed ----------
let wakeTimer: NodeJS.Timeout | null = null;
function syncListener() {
  if (settings.wake && on && listenInstalled()) startListening(cleanNames(settings.wakeNames));
  else stopListening();
}
listenHooks(
  () => { // the name was heard
    if (!on || !win || busy) return resumeListening();
    win.show(); // focused: Escape (the 3 s cancel) must reach the page, not the app you were in
    win.focus();
    win.webContents.send("command", "wake");
    if (wakeTimer) clearTimeout(wakeTimer);
    wakeTimer = setTimeout(resumeListening, 120_000); // the page says when it is done; this is the backstop
  },
  () => { sendPrefs(); buildMenu(); },
);

function applySettings(next: Settings) {
  setPermission(next.permission);
  const waterWas = settings.water && Boolean(waterTimer);
  settings = next;
  if ((settings.water && on) !== waterWas) scheduleWater();
  saveSettings(settings);
  send({ config: brainConfig() });
  stopWatch?.();
  stopWatch = settings.reactClaude && on ? watchClaude((mood) => win?.webContents.send("claude-activity", mood)) : null;
  sendPrefs();
  buildMenu();
  syncListener();
}

// ---------- start at login: a standard XDG autostart entry, written or removed from the tray ----------
const autostartFile = join(homedir(), ".config", "autostart", "desktop-companion.desktop");
function setAutostart(enable: boolean) {
  try {
    if (!enable) return existsSync(autostartFile) && unlinkSync(autostartFile);
    mkdirSync(join(homedir(), ".config", "autostart"), { recursive: true });
    const script = join(import.meta.dirname, "..", "scripts", "companion.sh");
    writeFileSync(autostartFile, [
      "[Desktop Entry]", "Type=Application", "Name=Desktop Companion", "Comment=Clawd, the desktop companion",
      `Exec=sh "${script.replace(/(["`$\\])/g, "\\$1")}"`, "X-GNOME-Autostart-enabled=true", "X-GNOME-Autostart-Delay=5", "",
    ].join("\n"));
  } catch (e) {
    dialog.showErrorBox("Start at login", (e as Error).message);
  }
}

// ---------- tray ----------

function setOn(next: boolean) {
  on = next;
  tray?.setImage(nativeImage.createFromPath(join(assets, on ? "tray-on.png" : "tray-off.png")));
  if (on) {
    if (!brainProc) startBrain();
    if (win) win.showInactive();
    else createWindow(); // shown on ready-to-show
  } else {
    // Sleep: only the tray stays. The mascot page is destroyed (frees its renderer process),
    // and the brain, model and keyring proxy end. A running plan stops, and control mode ends with it.
    lifeGen++; // queued mascot requests are dropped, not run on a restarted brain
    abortAct();
    void setScreenMode(false);
    win?.destroy();
    if (speaker) speak("");
    const old = brainProc, cutoff = Date.now();
    if (settings.chatDays === -1) send({ forget_at_exit: true }); // the brain removes the chats it saved, even an answer that finishes in its last seconds
    stopBrain();
    if (old && old.exitCode === null) old.once("exit", () => forgetChats(cutoff)); // after it can no longer write
    else forgetChats(cutoff);
  }
  applySettings(settings); // starts or stops the Claude Code watcher
}

const SHORTCUTS = "Super+Shift+C open · V speak · S screenshot · X control screen";

async function toggleScreenMode(want = !screenModeOn()) {
  const r = await setScreenMode(want, () => { sendPrefs(); buildMenu(); }); // GNOME asks when it turns on
  if (r.error) win?.webContents.send("notice", "Control screen was not allowed: " + r.error);
  sendPrefs();
  buildMenu();
}

function buildMenu() {
  if (!tray) return;
  const state = !on ? "asleep" : !brainProc ? "brain stopped" : busy ? "working…" : "ready";
  tray.setToolTip(`Clawd: ${BACKEND_NAMES[settings.backend]}, ${state}`);
  tray.setContextMenu(Menu.buildFromTemplate([
    { label: `Clawd · ${BACKEND_NAMES[settings.backend]} · ${state}`, enabled: false },
    { label: "Open Clawd", enabled: on, click: openInput },
    { label: "New chat", enabled: on && !busy, click: () => { newChat(); win?.webContents.send("new-chat"); } },
    { label: "Speak", enabled: on, click: () => sendCommand("speak") },
    { label: "Control screen", type: "checkbox", checked: screenModeOn(), enabled: on, click: (i) => toggleScreenMode(i.checked) },
    { label: `Listen for “${cleanNames(settings.wakeNames)[0] ?? "…"}”`, type: "checkbox", checked: settings.wake && listenState() !== "off" && listenState() !== "missing",
      enabled: on && listenInstalled(), click: (i) => applySettings({ ...settings, wake: i.checked }) },
    { type: "separator" },
    { label: on ? "Sleep (keep only this icon)" : "Wake up", click: () => setOn(!on) },
    { label: "Settings…", click: openSetup },
    { label: "Quit", click: () => app.quit() },
  ]));
}

// asks, then has the brain delete (in its queue, so after any running question) and reports only what really happened
async function clearData(what: "chats" | "cache"): Promise<{ ok?: true; message?: string; error?: string }> {
  const opts: Electron.MessageBoxSyncOptions = { type: "question", buttons: ["Cancel", "Delete"], defaultId: 0, cancelId: 0,
    message: what === "chats" ? "Delete all saved chats? This cannot be undone." : "Clear the cache?",
    detail: what === "chats" ? CHATS_DIR + "\nStarred chats are deleted too." : "The redacted copy of your notes (rebuilt on the next question) and the logs. Sign-ins are kept." };
  const r = setupWin ? dialog.showMessageBoxSync(setupWin, opts) : dialog.showMessageBoxSync(opts);
  const noun = what === "chats" ? "chats" : "cache";
  if (r !== 1) return { ok: true, message: what === "chats" ? "Nothing deleted." : "Nothing cleared." };
  const res = (await request({ clear: what })) as { failed?: string[]; error?: string };
  // after a deletion that may have removed some chat files, the selected chat must not outlive them (also when it failed half-way)
  const resetChat = () => {
    chatGen++; // a reply still on its way can no longer bring the deleted chat back
    chatId = null;
    if (busy) resetAfterAnswer = true; // the page cannot take a new chat while it waits: it gets it when the answer is in
    else win?.webContents.send("new-chat");
  };
  if (res.error || res.failed?.length) {
    if (what === "chats") resetChat();
    return { error: `Could not ${what === "chats" ? "delete" : "clear"} the ${noun}${res.failed?.length ? " (" + res.failed.join(", ") + ")" : ""}: ${res.error ?? "check the folder's permissions"}.` };
  }
  if (what === "chats") resetChat();
  return { ok: true, message: what === "chats" ? "All saved chats deleted." : "Cache cleared." };
}

// GNOME custom shortcuts (Wayland lets apps grab no global keys): each runs companion.sh with a flag
function installShortcuts(): Promise<{ ok?: true; message?: string; error?: string }> {
  return new Promise((resolve) => execFile("sh", [join(import.meta.dirname, "..", "scripts", "install-shortcuts.sh")],
    (err, out) => resolve(err ? { error: err.message } : { ok: true, message: "Installed:\n" + out.trim() })));
}

// a command from a shortcut, the tray or a second launch, carried out by the page
function sendCommand(cmd: "toggle" | "speak" | "screenshot" | "wake") {
  if (!win) return;
  win.showInactive();
  win.webContents.send("command", cmd);
}

function openInput() {
  if (!win) return;
  win.show();
  win.focus();
  win.webContents.send("command", "toggle");
}

function startCompanion() {
  if (!tray) tray = new Tray(nativeImage.createFromPath(join(assets, "tray-on.png")));
  setOn(true);
  win?.webContents.once("did-finish-load", () => runFlagsAtStart(process.argv));
}
let runFlagsAtStart = (_argv: string[]) => {}; // set once the flag handler exists (below)

// ---------- setup page API ----------

function brainStatus(): Promise<unknown> {
  return new Promise((resolve) =>
    execFile("python3", ["-B", brain, "status"], { timeout: 20000, env: { ...process.env, COMPANION_VAULT: settings.vault } },
      (err, out) => {
        try {
          resolve(JSON.parse(out));
        } catch {
          resolve({ error: err?.message ?? "status failed" });
        }
      }));
}

// the notes folder: an absolute existing folder, never a Confidential one (or inside one); else the one in use
function vaultChoice(raw: unknown): string {
  const v = typeof raw === "string" ? raw.trim() : "";
  if (!v) return settings.vault;
  try {
    // resolved first: a link that points into Confidential has no such part in its own path
    const real = realpathSync(v);
    const inConfidential = (p: string) => p.split(sep).some((part) => part.toLowerCase() === "confidential");
    if (!isAbsolute(v) || !statSync(real).isDirectory() || inConfidential(v) || inConfidential(real)) return settings.vault;
  } catch {
    return settings.vault;
  }
  return v;
}

function registerIpc() {
  // every companion channel answers only the mascot page; the setup page has its own checks (setup:*)
  const fromMascot = (e: Electron.IpcMainEvent | Electron.IpcMainInvokeEvent) => Boolean(win && e.sender === win.webContents);
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const handleMascot = (channel: string, fn: (e: Electron.IpcMainInvokeEvent, ...a: any[]) => unknown) =>
    ipcMain.handle(channel, (e, ...a) => (fromMascot(e) ? fn(e, ...a) : null));
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const onMascot = (channel: string, fn: (e: Electron.IpcMainEvent, ...a: any[]) => void) =>
    ipcMain.on(channel, (e, ...a) => { if (fromMascot(e)) fn(e, ...a); });
  onMascot("companion:fit", (event, w: unknown, h: unknown, open: unknown, form: unknown) => {
    if (!win || event.sender !== win.webContents || typeof w !== "number" || typeof h !== "number") return;
    if (!(w > 0 && w < 2000 && h > 0 && h < 2000)) return;
    fit(w, h, open === true, form === true);
  });
  // links in answers: https only, opened in the default browser (the page itself never navigates)
  onMascot("companion:open-link", (_event, url: unknown) => {
    if (typeof url !== "string" || url.length > 2000) return;
    try {
      if (new URL(url).protocol === "https:") shell.openExternal(url);
    } catch {}
  });
  onMascot("companion:asleep", (_event, value: unknown) => {
    asleep = value === true;
    updatePolling();
  });
  onMascot("companion:drag", (event, i: unknown) => {
    const f = typeof i === "number" ? files[i] : undefined;
    if (f) event.sender.startDrag({ file: f.path, icon: f.icon });
  });
  onMascot("companion:show-file", (_event, i: unknown) => {
    const f = typeof i === "number" ? files[i] : undefined;
    if (f) shell.openPath(f.path);
  });
  // one question to the model, tracking the chat it belongs to (used by a typed question and by a local "summarize the clipboard")
  const askTracked = async (asked: string) => {
    const hadShot = Boolean(shot);
    const gen = ++chatGen; // any older chat-history reply still on its way is now stale
    const reply = (await ask(asked)) as { files?: { name: string; path: string }[]; error?: string; answer?: string; chat?: string };
    files = [];
    const vault = vaultReal();
    for (const f of reply.files ?? []) {
      // brain.py checked these; check again here, since this side hands them to the desktop
      try {
        const real = realpathSync(f.path);
        if (!real.startsWith(vault + sep) || /(^|\/)confidential(\/|$)/i.test(real.slice(vault.length))) continue;
        files.push({ path: real, icon: await app.getFileIcon(real, { size: "normal" }) });
      } catch {} // moved or deleted since the answer: no icon for it
    }
    lastAnswer = reply.answer ?? "";
    if (gen === chatGen) chatId = reply.chat ?? chatId; // not if the user chose another chat meanwhile
    return { ...reply, files: files.map((f) => f.path.split(sep).pop()), shotUsed: hadShot };
  };
  // busy is held from the first moment (a local command may wait for its approval card) and released in every case
  const release = () => {
    busy = false;
    buildMenu();
    if (resetAfterAnswer) { resetAfterAnswer = false; win?.webContents.send("new-chat"); } // a Delete All that came meanwhile
  };
  handleMascot("companion:ask", async (_event, question: unknown) => {
    if (typeof question !== "string" || !question.trim() || question.length > 4000) return { error: "Empty or too long." };
    if (busy) return { error: "Still thinking about the last one.", shotUsed: false }; // the screenshot stays pending
    busy = true;
    buildMenu();
    try {
      const local = await tryLocal(question);
      if (local && !local.ai) { lastAnswer = local.say; return { answer: local.say, filled: [], files: [], shotUsed: false }; }
      return await askTracked(local?.ai ?? question); // "summarize my clipboard": the copied text goes to the model as the request
    } finally {
      release();
    }
  });

  // "Do it": fill a form in Clawd's browser or act on the screen, each step approved on a card (companion-act.ts)
  registerAct(() => win);
  handleMascot("companion:act", async (_event, text: unknown) => {
    if (typeof text !== "string" || !text.trim() || text.length > 4000) return { error: "Empty or too long." };
    if (busy) return { error: "Still busy with the last one." };
    busy = true;
    buildMenu();
    try {
      const local = await tryLocal(text);
      if (local && !local.ai) return { say: local.say, done: [local.desc], skipped: [] };
      if (local?.ai) {
        const r = await askTracked(local.ai);
        return r.error ? { error: r.error } : { say: r.answer ?? "", done: [], skipped: [] };
      }
      return await act(text, { request, mascot: () => win });
    } catch (e) {
      return { error: (e as Error).message };
    } finally {
      release();
    }
  });

  handleMascot("companion:screenshot", async () => (busy ? { error: "Still thinking." } : takeScreenshot()));
  onMascot("companion:clear-shot", () => (shot = null));
  handleMascot("companion:transcribe", async (_event, wav: unknown) => {
    if (!(wav instanceof Uint8Array) || wav.length < 1000 || wav.length > 10_000_000) return { error: "No usable recording." };
    if (busy) return { error: "Still thinking about the last one." };
    busy = true;
    buildMenu();
    try {
      return await request({ transcribe: Buffer.from(wav).toString("base64") });
    } finally {
      busy = false;
      buildMenu();
    }
  });
  handleMascot("companion:stroll", () => stroll());
  // the conversation to show when the panel opens: the current one, or the newest recent one on disk
  handleMascot("companion:history", async () => {
    const gen = chatGen;
    const r = (await request({ history: chatId })) as { chat?: string | null; turns?: unknown[] };
    if (gen !== chatGen) return { turns: [], stale: true }; // New chat, another chat or a question came first
    chatId = r.chat ?? null;
    return r;
  });
  onMascot("companion:new-chat", () => newChat());
  // previous chats: list, open one, star (kept forever), delete. All wait in line behind other brain requests.
  handleMascot("companion:chats", () => request({ chats: true }));
  handleMascot("companion:open-chat", async (_event, id: unknown) => {
    if (busy || typeof id !== "string" || !CHAT_ID.test(id)) return { turns: [] };
    const gen = ++chatGen;
    chatId = id;
    const r = (await request({ history: id })) as { missing?: boolean };
    if (gen !== chatGen) return { turns: [], stale: true };
    if (r.missing) chatId = null; // gone since the list was drawn: never continue (or show) another chat instead
    return r;
  });
  onMascot("companion:star-chat", (_event, id: unknown, starred: unknown) => {
    if (typeof id !== "string") return;
    if (!brainProc) startBrain();
    send({ star: id, on: starred === true });
  });
  handleMascot("companion:delete-chat", async (_event, id: unknown) => {
    if (typeof id !== "string" || !CHAT_ID.test(id)) return { ok: false };
    const r = (await request({ delete_chat: id })) as { deleted?: boolean };
    if (r.deleted && id === chatId) newChat();
    return { ok: r.deleted === true };
  });
  // dragging the mascot itself: once the page says a drag started, the window follows the real cursor (read
  // here, so it cannot drift the way page coordinates do while the window moves under them) until the release
  onMascot("companion:drag-start", (event) => {
    if (!win || event.sender !== win.webContents || dragTimer) return;
    stopWalk();
    const b = win.getBounds(), c = screen.getCursorScreenPoint();
    const off = { x: c.x - b.x, y: c.y - b.y };
    const until = Date.now() + 120_000; // a drag never lasts this long: a lost release cannot leave it running
    dragTimer = setInterval(() => {
      if (!win || Date.now() > until) return stopDrag();
      const p = screen.getCursorScreenPoint();
      win.setPosition(p.x - off.x, p.y - off.y);
    }, 16);
  });
  onMascot("companion:drag-end", () => {
    stopDrag();
    if (win) win.setBounds(clampToScreen(win.getBounds()));
    onMoved(); // saves the place and picks the side to open towards
  });
  handleMascot("companion:screen-mode", async (_event, want: unknown) => {
    await toggleScreenMode(want === true);
    return screenModeOn();
  });
  onMascot("companion:reminded", (_event, later: unknown) => scheduleWater(later === true ? 10 * 60 * 1000 : WATER_EVERY));
  onMascot("companion:copy", () => lastAnswer && clipboard.writeText(lastAnswer));
  handleMascot("companion:speak", () => speak(lastAnswer));
  // permission mode (under the chat) and the usage dial; both read or set only plain values
  // feedback: what you typed, the chat so far (redacted by the brain) and the app's own recent events go to the brain,
  // which saves the raw record first and then has the model write up what happened (pii/brain.py, Brain.feedback)
  handleMascot("companion:feedback", async (_event, raw: unknown) => {
    const r = (raw ?? {}) as { category?: unknown; text?: unknown };
    const text = typeof r.text === "string" ? r.text.trim() : "";
    if (!text) return { error: "Write a few words first." };
    if (text.length > 1500) return { error: "Too long: 1500 characters at most." };
    const category = ["answer", "action", "permission", "speed", "voice", "other"].includes(String(r.category)) ? String(r.category) : "other";
    writeLog("main", "feedback-request", { category, chars: text.length }, lastRid || undefined);
    const settingsView = { backend: settings.backend, permission: settings.permission, activity: settings.activity, chatDays: settings.chatDays,
      useNotes: settings.useNotes, wake: settings.wake, models: settings.models.length, roam: settings.roam };
    return request({ feedback: { category, text, chat: chatId, rid: lastRid, events: recentEvents(100), settings: settingsView, version: appVersion } });
  });
  onMascot("companion:listen-resume", () => {
    if (wakeTimer) clearTimeout(wakeTimer);
    resumeListening();
  });
  onMascot("companion:permission", (_event, mode: unknown) => {
    if (mode !== "manual" && mode !== "plan" && mode !== "auto") return;
    settings = { ...settings, permission: mode };
    saveSettings(settings);
    setPermission(mode);
    sendPrefs();
  });
  handleMascot("companion:usage", () => readUsage());

  // setup page: only these calls, and only from the setup window
  const fromSetup = (event: Electron.IpcMainInvokeEvent) => setupWin && event.sender === setupWin.webContents;
  ipcMain.handle("setup:get", async (event) => {
    if (!fromSetup(event)) return null;
    return {
      settings,
      saved: { claude: hasSecret("claude"), "gemini-api": hasSecret("gemini-api") }, // never the values
      keys: listKeys(), // names and the last four characters only
      listen: { installed: listenInstalled(), state: listenState() },
      status: await brainStatus(),
      firstRun: isFirstRun(),
      autostart: existsSync(autostartFile),
      paths: { chats: CHATS_DIR, logs: join(CACHE_DIR, "logs"), cache: CACHE_DIR },
    };
  });
  ipcMain.handle("setup:action", async (event, name: unknown) => {
    if (!fromSetup(event)) return null;
    switch (name) {
      case "install-shortcuts": return installShortcuts();
      case "open-chats": mkdirSync(CHATS_DIR, { recursive: true, mode: 0o700 }); return shell.openPath(CHATS_DIR).then((e) => (e ? { error: e } : { ok: true }));
      case "open-logs": mkdirSync(join(CACHE_DIR, "logs"), { recursive: true, mode: 0o700 }); return shell.openPath(join(CACHE_DIR, "logs")).then((e) => (e ? { error: e } : { ok: true }));
      case "delete-chats": return clearData("chats");
      case "clear-cache": return clearData("cache");
      case "free-memory": send({ sleep: true }); return { ok: true, message: "Model stopped; it starts again on the next question." };
      case "restart-brain": stopBrain(); startBrain(); return { ok: true, message: "Brain restarted." };
      case "corner":
        settings = { ...settings, pos: null };
        saveSettings(settings);
        if (on) { win?.destroy(); createWindow(); }
        return { ok: true, message: "Clawd is back in the bottom-right corner." };
      default: return { error: "Unknown action." };
    }
  });
  // named Gemini keys: the page sends names and ids, a new key goes in once and is never read back
  ipcMain.handle("setup:keys", async (event, op: unknown, a: unknown, b: unknown) => {
    if (!fromSetup(event)) return null;
    let error: string | null = null;
    let models: unknown;
    switch (op) {
      case "add": { const r = addKey(a, b); if ("error" in r) error = r.error; break; }
      case "rename": error = renameKey(a, b); break;
      case "update": error = updateKey(a, b); break;
      case "remove":
        if (!removeKey(a)) error = "No such key.";
        else applySettings({ ...settings, models: settings.models.filter((m) => m.keyId !== a) }); // its models leave the order
        break;
      case "models": {
        if (typeof a !== "string") return { error: "No such key." };
        const r = await fetchModels(a);
        if ("error" in r) error = r.error; else models = r.models;
        break;
      }
      default: error = "Unknown request.";
    }
    if (!error && (op === "add" || op === "update")) send({ config: brainConfig() }); // the running brain uses the new key now
    return error ? { error } : { ok: true, keys: listKeys(), models, order: settings.models };
  });
  ipcMain.handle("setup:browse", async (event) => {
    if (!fromSetup(event)) return null;
    const r = await dialog.showOpenDialog(setupWin!, { properties: ["openDirectory"], defaultPath: settings.vault });
    return r.canceled ? null : r.filePaths[0];
  });
  ipcMain.handle("setup:save", async (event, raw: unknown, secret: unknown) => {
    if (!fromSetup(event) || typeof raw !== "object" || !raw) return { error: "Bad request." };
    const r = raw as Partial<Settings>;
    const backend: Backend = r.backend === "claude" || r.backend === "gemini-api" ? r.backend : "agy";
    if (typeof secret === "string" && secret.trim()) {
      if (secret.length > 4096) return { error: "That key is too long." };
      const err = saveSecret(backend, secret);
      if (err) return { error: err };
    }
    if (backend !== "agy" && !hasSecret(backend)) {
      return { error: backend === "claude" ? "Paste the token from `claude setup-token` first." : "Paste your Gemini API key first." };
    }
    // the name must be a word the local recogniser knows, else it could never be heard
    let wakeOk = false, wakeNames = settings.wakeNames, note = "";
    if (r.wake === true && listenInstalled()) {
      const asked = cleanNames(r.wakeNames), usable = await usableNames(asked);
      if (!usable.length) return { error: `“${asked.join(", ") || "(nothing)"}” is not a word the speech model knows, so it could never be heard. Try another spelling (for example: claude, clawed).` };
      wakeOk = true;
      wakeNames = usable.join(", ");
      if (usable.length < asked.length) note = `Not heard by the model, so left out: ${asked.filter((n) => !usable.includes(n)).join(", ")}.`;
    } else if (r.wake === true) return { error: "The local listener is not installed yet: run electron/scripts/install-listener.sh first." };
    else wakeNames = cleanNames(r.wakeNames).join(", ") || settings.wakeNames;
    applySettings({
      backend,
      model: typeof r.model === "string" ? r.model.trim().slice(0, 100) : "",
      vault: vaultChoice(r.vault),
      useNotes: r.useNotes !== false,
      reactClaude: r.reactClaude === true,
      roam: r.roam !== false,
      water: r.water !== false,
      pos: settings.pos,
      activity: r.activity === "calm" || r.activity === "lively" ? r.activity : "normal",
      chatDays: [-1, 0, 7, 30, 90, 365].includes(Number(r.chatDays)) ? Number(r.chatDays) : 30,
      models: cleanModels(r.models),
      batterySaver: r.batterySaver !== false,
      wake: wakeOk,
      wakeNames: wakeNames,
      permission: settings.permission,
      dailyLimit: Math.max(0, Math.min(1_000_000, Math.floor(Number(r.dailyLimit)) || 0)),
    });
    const auto = (raw as { autostart?: unknown }).autostart;
    if (typeof auto === "boolean" && auto !== existsSync(autostartFile)) setAutostart(auto);
    return { ok: true, note };
  });
  ipcMain.handle("setup:test", async (event) => {
    if (!fromSetup(event)) return null;
    if (busy) return { error: "Busy with a question; try again in a moment." };
    const t = Date.now();
    busy = true;
    try {
      // a one-off: no screenshot, no chat in or out (the pending screenshot stays for the next real question)
      const reply = (await request({ question: "Reply with exactly: ready", ephemeral: true })) as { answer?: string; error?: string };
      return { ...reply, seconds: (Date.now() - t) / 1000 };
    } finally {
      busy = false;
      buildMenu();
    }
  });
}

if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  // companion.sh flags (the GNOME shortcuts run these): --toggle-talk, --speak, --screen, --control, --setup
  runFlagsAtStart = (argv) => argv.some((a) => /^--(toggle-talk|speak|screen|control)$/.test(a)) && runFlags(argv);
  const runFlags = (argv: string[]) => {
    if (argv.includes("--control")) toggleScreenMode();
    else if (argv.includes("--speak")) sendCommand("speak");
    else if (argv.includes("--screen")) sendCommand("screenshot");
    else if (argv.includes("--toggle-talk")) openInput();
    else win?.showInactive();
  };
  app.on("second-instance", (_event, argv) => {
    if (argv.includes("--setup")) return openSetup();
    if (on) return runFlags(argv);
    setOn(true); // starting it again while asleep wakes it
    win?.webContents.once("did-finish-load", () => runFlags(argv));
  });
  app.on("window-all-closed", () => {}); // the tray keeps the app alive
  app.on("before-quit", () => (quitting = true));
  app.on("will-quit", () => {
    if (settings.chatDays === -1) send({ forget_at_exit: true });
    forgetChats();
    stopListening();
    abortAct();
    void setScreenMode(false);
    stopWatch?.();
    if (speaker) speak("");
    stopBrain(true);
  });
  for (const sig of ["SIGTERM", "SIGINT", "SIGHUP"] as const) process.on(sig, () => app.quit());
  registerIpc();
  app.whenReady().then(() => {
    if (isFirstRun() || process.argv.includes("--setup")) {
      if (!tray) {
        tray = new Tray(nativeImage.createFromPath(join(assets, "tray-on.png")));
        buildMenu();
      }
      openSetup(); // the mascot starts when setup closes
    } else {
      startCompanion();
    }
  });
}
