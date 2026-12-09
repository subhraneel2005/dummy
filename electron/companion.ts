// Floating mascot + tray + setup. Talks only to pii/brain.py, which does the redaction and the sandboxing.
import { app, BrowserWindow, clipboard, dialog, ipcMain, Menu, nativeImage, screen, shell, Tray, type NativeImage } from "electron";
import { execFile, spawn, type ChildProcessWithoutNullStreams } from "node:child_process";
import { readFileSync, realpathSync, statSync, unlinkSync } from "node:fs";
import { join, sep } from "node:path";
import { watchClaude } from "./claude-watch.js";
import { act, registerAct } from "./companion-act.js";
import {
  hasSecret, isFirstRun, loadSettings, readSecret, saveSecret, saveSettings, type Backend, type Settings,
} from "./companion-settings.js";

const assets = join(import.meta.dirname, "..", "mascot");
const brain = join(import.meta.dirname, "..", "..", "pii", "brain.py");
const screenshotScript = join(import.meta.dirname, "..", "scripts", "screenshot.py");
const CLOSED = { width: 130, height: 120 };
const OPEN = { width: 360, height: 460 };
const BACKEND_NAMES: Record<Backend, string> = { agy: "agy", claude: "Claude Code", "gemini-api": "Gemini API" };

app.setName("desktop-companion");
// Measured idle: GPU process 84-105 wakeups/s and ~4% CPU; software compositing has none for this tiny
// window (total wakeups 154/s -> 42/s, CPU 9.5% -> 4.4%). Also the setting Electron documents for
// transparent windows on Linux.
app.commandLine.appendSwitch("disable-gpu");

let settings: Settings = loadSettings();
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
let shot: string | null = null; // the screenshot waiting to go with the next question (base64 PNG)
let lastAnswer = "";
let speaker: ReturnType<typeof spawn> | null = null;

function vaultReal() {
  try {
    return realpathSync(settings.vault);
  } catch {
    return settings.vault;
  }
}

// ---------- windows ----------

function createWindow() {
  const { workArea } = screen.getPrimaryDisplay();
  const size = CLOSED;
  win = new BrowserWindow({
    ...size,
    x: workArea.x + workArea.width - size.width - 16,
    y: workArea.y + workArea.height - size.height - 16,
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
  win.on("show", () => {
    win?.setVisibleOnAllWorkspaces(true); // else it stays on its first workspace; GNOME ignores it before the window is shown
    updatePolling();
  });
  win.on("hide", updatePolling);
  win.on("closed", () => {
    win = null;
    stopWalk();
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

// A transparent window still swallows clicks, so keep it no bigger than what is drawn.
function resize(open: boolean, warm = true) {
  if (!win) return;
  stopWalk();
  const now = win.getBounds();
  const size = open ? OPEN : CLOSED;
  win.setBounds({ ...size, x: now.x + now.width - size.width, y: now.y + now.height - size.height });
  if (open && warm) send({ warm: true }); // start the model while the question is being typed
}

// ---------- walking: the window slides along the screen while the page plays the walk ----------
let walkTimer: NodeJS.Timeout | null = null;
const WALK_SPEED = 70; // px per second: an easy stroll

function stopWalk() {
  if (walkTimer) clearInterval(walkTimer);
  walkTimer = null;
}

function stroll() {
  if (!win || walkTimer || !settings.roam) return null;
  const b = win.getBounds();
  if (b.width !== CLOSED.width) return null; // the input or a reminder is open
  const wa = screen.getDisplayMatching(b).workArea;
  const minX = wa.x, maxX = wa.x + wa.width - b.width;
  const edge = Math.random() < 0.4; // sometimes off to a screen edge to play there
  const target = edge ? (Math.random() < 0.5 ? minX : maxX) : Math.round(minX + Math.random() * (maxX - minX));
  const dist = target - b.x;
  if (Math.abs(dist) < 40) return null;
  const ms = (Math.abs(dist) / WALK_SPEED) * 1000;
  const start = Date.now();
  walkTimer = setInterval(() => {
    if (!win) return stopWalk();
    const t = Math.min(1, (Date.now() - start) / ms);
    win.setPosition(Math.round(b.x + dist * t), win.getBounds().y);
    if (t >= 1) stopWalk();
  }, 33);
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
function followCursor() {
  if (!win) return;
  const cursor = screen.getCursorScreenPoint();
  const b = win.getBounds();
  // rounded to steps of 0.2 (half a pixel of eye travel), so small mouse moves send nothing
  const clamp = (v: number) => Math.round(Math.max(-1, Math.min(1, v)) * 5) / 5;
  const dx = clamp((cursor.x - (b.x + b.width - 56)) / 400); // mascot centre: 56 px in from the corner
  const dy = clamp((cursor.y - (b.y + b.height - 56)) / 400);
  const look = `${dx.toFixed(2)},${dy.toFixed(2)}`;
  if (look !== lastLook) win.webContents.send("look", dx, dy);
  lastLook = look;
}
function updatePolling() {
  const want = Boolean(win?.isVisible()) && !asleep;
  if (want && !poll) poll = setInterval(followCursor, 125);
  if (!want && poll) {
    clearInterval(poll);
    poll = null;
  }
}

// ---------- brain process ----------
// One brain process while the companion is on. It starts the model only when needed (input opened or a
// question) and stops it after 10 idle minutes. Messages are JSON lines on stdin, never argv.

let brainProc: ChildProcessWithoutNullStreams | null = null;
let pending: ((reply: unknown) => void) | null = null;
let buffered = "";

function brainConfig() {
  return {
    backend: settings.backend,
    model: settings.model,
    vault: settings.vault,
    use_notes: settings.useNotes,
    key: settings.backend === "agy" ? "" : readSecret(settings.backend),
    gemini_key: hasSecret("gemini-api") ? readSecret("gemini-api") : "", // voice input, whatever the brain
  };
}

function send(msg: object) {
  brainProc?.stdin.write(JSON.stringify(msg) + "\n");
}

function startBrain() {
  const child = spawn("python3", ["-B", brain, "serve"]);
  brainProc = child;
  child.stderr.resume();
  child.stdout.on("data", (chunk) => {
    buffered += chunk;
    let end;
    while ((end = buffered.indexOf("\n")) >= 0) {
      const line = buffered.slice(0, end);
      buffered = buffered.slice(end + 1);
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
    buffered = "";
    pending?.({ error: "The brain stopped. Run: python3 pii/brain.py check" });
    pending = null;
    buildMenu();
  });
  child.on("error", () => {}); // "exit" above reports it
  send({ config: brainConfig() });
  buildMenu();
}

function stopBrain() {
  const child = brainProc;
  if (!child) return;
  brainProc = null; // the exit handler then ignores this child
  pending?.({ error: "Companion turned off." });
  pending = null;
  buffered = "";
  child.stdin.end(); // EOF: brain.py closes the model and the keyring proxy itself
  setTimeout(() => child.exitCode === null && child.kill("SIGTERM"), 5000);
  buildMenu();
}

// one request at a time (callers hold `busy`); the next reply line answers it
function request(msg: object): Promise<unknown> {
  if (!brainProc) startBrain();
  return new Promise((resolve) => {
    pending = resolve;
    send(msg);
  });
}

function ask(question: string): Promise<unknown> {
  const image = shot ? { mime: "image/png", data: shot } : undefined;
  shot = null; // a screenshot goes with one question only
  return request({ question, image });
}

// GNOME's own picker via the screenshot portal. The mascot hides meanwhile so it is not in the picture;
// the file the portal saved is read and deleted, so no screenshot is left on disk.
function takeScreenshot(): Promise<{ ok?: true; error?: string }> {
  win?.hide();
  return new Promise((resolve) => {
    execFile("python3", ["-I", screenshotScript], { timeout: 130_000 }, (err, stdout) => {
      if (on) win?.showInactive();
      const path = stdout.trim();
      if (err) return resolve({ error: "Screenshot failed: " + (err.message.split("\n")[0] ?? "") });
      if (!path) return resolve({ error: "Screenshot cancelled." });
      try {
        if (statSync(path).size > 15_000_000) throw new Error("image too large");
        shot = readFileSync(path).toString("base64");
        resolve({ ok: true });
      } catch (e) {
        resolve({ error: "Could not read the screenshot: " + (e as Error).message });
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

function applySettings(next: Settings) {
  const waterWas = settings.water && Boolean(waterTimer);
  settings = next;
  if ((settings.water && on) !== waterWas) scheduleWater();
  saveSettings(settings);
  send({ config: brainConfig() });
  stopWatch?.();
  stopWatch = settings.reactClaude && on ? watchClaude((mood) => win?.webContents.send("claude-activity", mood)) : null;
  buildMenu();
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
    // and the brain, model and keyring proxy end.
    win?.destroy();
    if (speaker) speak("");
    stopBrain();
  }
  applySettings(settings); // starts or stops the Claude Code watcher
}

function buildMenu() {
  if (!tray) return;
  const state = !on ? "off" : !brainProc ? "stopped" : busy ? "answering…" : "ready";
  tray.setToolTip(`Companion: ${BACKEND_NAMES[settings.backend]}, ${state}`);
  tray.setContextMenu(
    Menu.buildFromTemplate([
      { label: `${BACKEND_NAMES[settings.backend]}: ${state}`, enabled: false },
      { label: on ? "Sleep (keep only this icon)" : "Wake up", click: () => setOn(!on) },
      { label: "Ask…", enabled: on, click: openInput },
      { type: "separator" },
      { label: "Use my notes (personal answers)", type: "checkbox", checked: settings.useNotes,
        click: () => applySettings({ ...settings, useNotes: !settings.useNotes }) },
      { label: "React to Claude Code", type: "checkbox", checked: settings.reactClaude,
        click: () => applySettings({ ...settings, reactClaude: !settings.reactClaude }) },
      { label: "Walk around and play", type: "checkbox", checked: settings.roam,
        click: () => applySettings({ ...settings, roam: !settings.roam }) },
      { label: "Drink-water reminder (hourly)", type: "checkbox", checked: settings.water,
        click: () => applySettings({ ...settings, water: !settings.water }) },
      { label: "Free memory now (stop the model)", enabled: on && Boolean(brainProc), click: () => send({ sleep: true }) },
      { label: "Restart brain", enabled: on, click: () => { stopBrain(); startBrain(); } },
      { label: "Setup…", click: openSetup },
      { type: "separator" },
      { label: "Quit", click: () => app.quit() },
    ]),
  );
}

function openInput() {
  if (!win) return;
  win.show();
  win.focus();
  win.webContents.send("toggle-input");
}

function startCompanion() {
  if (!tray) tray = new Tray(nativeImage.createFromPath(join(assets, "tray-on.png")));
  setOn(true);
  if (process.argv.includes("--toggle-talk")) win?.webContents.once("did-finish-load", openInput);
}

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

function registerIpc() {
  ipcMain.on("companion:open", (_event, open: unknown) => resize(open === true));
  ipcMain.on("companion:asleep", (_event, value: unknown) => {
    asleep = value === true;
    updatePolling();
  });
  ipcMain.on("companion:drag", (event, i: unknown) => {
    const f = typeof i === "number" ? files[i] : undefined;
    if (f) event.sender.startDrag({ file: f.path, icon: f.icon });
  });
  ipcMain.on("companion:show-file", (_event, i: unknown) => {
    const f = typeof i === "number" ? files[i] : undefined;
    if (f) shell.openPath(f.path);
  });
  ipcMain.handle("companion:ask", async (_event, question: unknown) => {
    if (typeof question !== "string" || !question.trim() || question.length > 4000) return { error: "Empty or too long." };
    if (busy) return { error: "Still thinking about the last one." };
    busy = true;
    buildMenu();
    try {
      const reply = (await ask(question)) as { files?: { name: string; path: string }[] };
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
      lastAnswer = (reply as { answer?: string }).answer ?? "";
      return { ...reply, files: files.map((f) => f.path.split(sep).pop()) };
    } finally {
      busy = false;
      buildMenu();
    }
  });

  // "Do it": fill a form in Clawd's browser or act on the screen, each step approved on a card (companion-act.ts)
  registerAct(() => win);
  ipcMain.handle("companion:act", async (_event, text: unknown) => {
    if (typeof text !== "string" || !text.trim() || text.length > 4000) return { error: "Empty or too long." };
    if (busy) return { error: "Still busy with the last one." };
    busy = true;
    buildMenu();
    try {
      return await act(text, { request, mascot: () => win });
    } catch (e) {
      return { error: (e as Error).message };
    } finally {
      busy = false;
      buildMenu();
    }
  });

  ipcMain.handle("companion:screenshot", async () => (busy ? { error: "Still thinking." } : takeScreenshot()));
  ipcMain.on("companion:clear-shot", () => (shot = null));
  ipcMain.handle("companion:transcribe", async (_event, wav: unknown) => {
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
  ipcMain.handle("companion:stroll", () => stroll());
  ipcMain.on("companion:expand", (_event, open: unknown) => resize(open === true, false)); // reminder card, no model
  ipcMain.on("companion:reminded", (_event, later: unknown) => scheduleWater(later === true ? 10 * 60 * 1000 : WATER_EVERY));
  ipcMain.on("companion:copy", () => lastAnswer && clipboard.writeText(lastAnswer));
  ipcMain.handle("companion:speak", () => speak(lastAnswer));

  // setup page: only these calls, and only from the setup window
  const fromSetup = (event: Electron.IpcMainInvokeEvent) => setupWin && event.sender === setupWin.webContents;
  ipcMain.handle("setup:get", async (event) => {
    if (!fromSetup(event)) return null;
    return {
      settings,
      saved: { claude: hasSecret("claude"), "gemini-api": hasSecret("gemini-api") }, // never the values
      status: await brainStatus(),
      firstRun: isFirstRun(),
    };
  });
  ipcMain.handle("setup:browse", async (event) => {
    if (!fromSetup(event)) return null;
    const r = await dialog.showOpenDialog(setupWin!, { properties: ["openDirectory"], defaultPath: settings.vault });
    return r.canceled ? null : r.filePaths[0];
  });
  ipcMain.handle("setup:save", (event, raw: unknown, secret: unknown) => {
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
    applySettings({
      backend,
      model: typeof r.model === "string" ? r.model.trim().slice(0, 100) : "",
      vault: typeof r.vault === "string" && r.vault.trim() ? r.vault.trim() : settings.vault,
      useNotes: r.useNotes !== false,
      reactClaude: r.reactClaude === true,
      roam: settings.roam, // tray-only settings stay as they are
      water: settings.water,
    });
    return { ok: true };
  });
  ipcMain.handle("setup:test", async (event) => {
    if (!fromSetup(event)) return null;
    if (busy) return { error: "Busy with a question; try again in a moment." };
    const t = Date.now();
    busy = true;
    try {
      const reply = (await ask("Reply with exactly: ready")) as { answer?: string; error?: string };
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
  app.on("second-instance", (_event, argv) => {
    if (argv.includes("--setup")) openSetup();
    else if (on) argv.includes("--toggle-talk") ? openInput() : win?.showInactive();
    else {
      setOn(true); // starting it again while disconnected reconnects
      if (argv.includes("--toggle-talk")) win?.webContents.once("did-finish-load", openInput);
    }
  });
  app.on("window-all-closed", () => {}); // the tray keeps the app alive
  app.on("before-quit", () => (quitting = true));
  app.on("will-quit", () => {
    stopWatch?.();
    if (speaker) speak("");
    stopBrain();
  });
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
