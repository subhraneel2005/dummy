// Floating mascot + tray. Talks only to pii/brain.py, which does the redaction and the sandboxing.
import { app, BrowserWindow, ipcMain, Menu, nativeImage, screen, Tray } from "electron";
import { spawn, type ChildProcessWithoutNullStreams } from "node:child_process";
import { join } from "node:path";

const assets = join(import.meta.dirname, "..", "mascot");
const brain = join(import.meta.dirname, "..", "..", "pii", "brain.py");
let win: BrowserWindow | null = null;
let tray: Tray | null = null;
let busy = false;
const CLOSED = { width: 130, height: 120 };
const OPEN = { width: 360, height: 460 };

app.setName("desktop-companion");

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
    webPreferences: { preload: join(assets, "preload.cjs"), contextIsolation: true, sandbox: true },
  });
  win.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
  win.webContents.on("will-navigate", (event) => event.preventDefault());
  win.loadFile(join(assets, "index.html"));
  win.once("ready-to-show", () => win?.showInactive());
  win.on("closed", () => (win = null));
}

// A transparent window still swallows clicks, so keep it no bigger than what is drawn.
function resize(open: boolean) {
  if (!win) return;
  const now = win.getBounds();
  const size = open ? OPEN : CLOSED;
  win.setBounds({ ...size, x: now.x + now.width - size.width, y: now.y + now.height - size.height });
}

// eyes follow the cursor: 10 polls a second, sent only when the direction changes
let lastLook = "";
function followCursor() {
  if (!win?.isVisible()) return;
  const cursor = screen.getCursorScreenPoint();
  const b = win.getBounds();
  const clamp = (v: number) => Math.max(-1, Math.min(1, v));
  const dx = clamp((cursor.x - (b.x + b.width - 56)) / 400); // mascot centre: 56 px in from the corner
  const dy = clamp((cursor.y - (b.y + b.height - 56)) / 400);
  const look = `${dx.toFixed(2)},${dy.toFixed(2)}`;
  if (look !== lastLook) win.webContents.send("look", dx, dy);
  lastLook = look;
}

function openInput() {
  if (!win) return;
  win.show();
  win.focus();
  win.webContents.send("toggle-input");
}

function setOn(on: boolean) {
  tray?.setImage(nativeImage.createFromPath(join(assets, on ? "tray-on.png" : "tray-off.png")));
  if (on) win?.showInactive();
  else win?.hide();
  buildMenu(on);
}

function buildMenu(on: boolean) {
  tray?.setContextMenu(
    Menu.buildFromTemplate([
      { label: "Companion on", type: "checkbox", checked: on, click: () => setOn(!on) },
      { label: "Ask…", enabled: on, click: openInput },
      { type: "separator" },
      { label: "Quit", click: () => app.quit() },
    ]),
  );
}

// One brain process for the app's whole life: it keeps the model warm, so answers take ~3 s instead of ~18 s.
// Questions go over stdin (never the process list), one JSON line each; the busy guard keeps them one at a time.
let brainProc: ChildProcessWithoutNullStreams | null = null;
let pending: ((reply: unknown) => void) | null = null;
let buffered = "";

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
  });
  child.on("error", () => {}); // "exit" above reports it
}

function ask(question: string): Promise<unknown> {
  if (!brainProc) startBrain(); // it died: the next question restarts it (cold, ~18 s)
  return new Promise((resolve) => {
    pending = resolve;
    brainProc!.stdin.write(JSON.stringify({ question }) + "\n");
  });
}

if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on("second-instance", (_event, argv) => {
    if (argv.includes("--toggle-talk")) openInput();
    else win?.showInactive();
  });
  ipcMain.on("companion:open", (_event, open: unknown) => resize(open === true));
  ipcMain.handle("companion:ask", async (_event, question: unknown) => {
    if (typeof question !== "string" || !question.trim() || question.length > 4000) return { error: "Empty or too long." };
    if (busy) return { error: "Still thinking about the last one." };
    busy = true;
    try {
      return await ask(question);
    } finally {
      busy = false;
    }
  });
  app.on("will-quit", () => brainProc?.stdin.end()); // EOF: the brain closes agy and the keyring proxy
  app.whenReady().then(() => {
    startBrain();
    createWindow();
    setInterval(followCursor, 100);
    // the shortcut may be what starts the app
    if (process.argv.includes("--toggle-talk")) win?.webContents.once("did-finish-load", openInput);
    tray = new Tray(nativeImage.createFromPath(join(assets, "tray-on.png")));
    tray.setToolTip("Desktop companion");
    buildMenu(true);
  });
}
