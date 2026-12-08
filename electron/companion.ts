// Floating mascot + tray. Talks only to pii/brain.py, which does the redaction and the sandboxing.
import { app, BrowserWindow, ipcMain, Menu, nativeImage, screen, Tray } from "electron";
import { spawn } from "node:child_process";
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

function ask(question: string): Promise<unknown> {
  return new Promise((resolve) => {
    // the question goes over stdin so it never shows up in the process list
    const child = spawn("python3", ["-B", brain, "ask"], { stdio: ["pipe", "pipe", "ignore"] });
    let out = "";
    child.stdout.on("data", (chunk) => (out += chunk));
    child.on("error", (error) => resolve({ error: error.message }));
    child.on("close", () => {
      try {
        resolve(JSON.parse(out));
      } catch {
        resolve({ error: "The brain returned nothing. Run: python3 pii/brain.py check" });
      }
    });
    child.stdin.end(question);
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
  app.whenReady().then(() => {
    createWindow();
    // the shortcut may be what starts the app
    if (process.argv.includes("--toggle-talk")) win?.webContents.once("did-finish-load", openInput);
    tray = new Tray(nativeImage.createFromPath(join(assets, "tray-on.png")));
    tray.setToolTip("Desktop companion");
    buildMenu(true);
  });
}
