// Hands-free flow in the page: the name is heard (a "wake" command), the recording stops by itself, the request is
// shown for 3 s, then asked, and the listener is told to resume. Chromium's fake microphone, a stub transcription.
// Run: electron scripts/voice-smoke.mjs   (takes ~20 s: the fake microphone beeps, so the quiet-stop cap applies)
import { BrowserWindow, app, ipcMain } from "electron";
import { join } from "node:path";
app.commandLine.appendSwitch("use-fake-device-for-media-stream");
app.commandLine.appendSwitch("use-fake-ui-for-media-stream");
const here = import.meta.dirname, failures = [];
const check = (name, ok, extra = "") => { console.log(ok ? "  ok  " : "  FAIL", name, ok ? "" : extra); if (!ok) failures.push(name); };
const log = [];
ipcMain.on("companion:listen-resume", () => log.push(["resume", Date.now()]));
ipcMain.handle("companion:transcribe", () => (log.push(["transcribe", Date.now()]), { text: "what time is it" }));
let finishAnswer = () => {};
ipcMain.handle("companion:ask", (_e, q) => new Promise((resolve) => { // the answer stays pending until the test lets it finish
  log.push(["ask", Date.now(), q]);
  finishAnswer = () => resolve({ answer: "Noon.", filled: [], files: [] });
}));
for (const c of ["companion:history", "companion:chats", "companion:usage"]) ipcMain.handle(c, () => ({ turns: [], chats: [] }));
app.whenReady().then(async () => {
  const w = new BrowserWindow({ show: false, webPreferences: { preload: join(here, "..", "mascot", "preload.cjs"), sandbox: true } });
  await w.loadFile(join(here, "..", "mascot", "index.html"));
  const t0 = Date.now();
  w.webContents.send("command", "wake");
  const wait = async (what, ms) => { const end = Date.now() + ms; while (Date.now() < end && !log.some((l) => l[0] === what)) await new Promise((r) => setTimeout(r, 200)); };
  await wait("transcribe", 25000);
  const tr = log.find((l) => l[0] === "transcribe");
  check("the recording stopped by itself and was written down", Boolean(tr) && tr[1] - t0 < 22000, JSON.stringify(log));
  await new Promise((r) => setTimeout(r, 1500));
  check("nothing is asked during the 3 s cancel window", !log.some((l) => l[0] === "ask"));
  await wait("ask", 6000);
  const ask = log.find((l) => l[0] === "ask");
  check("then it is asked, after about 3 s", Boolean(ask) && ask[2] === "what time is it" && ask[1] - tr[1] >= 2800, JSON.stringify(log));
  await new Promise((r) => setTimeout(r, 1500));
  check("the listener stays paused while the answer is pending", !log.some((l) => l[0] === "resume"), JSON.stringify(log));
  finishAnswer();
  await wait("resume", 6000);
  check("...and is told to resume once the answer is done", log.some((l) => l[0] === "resume"), JSON.stringify(log));
  console.log(failures.length ? `${failures.length} FAILED` : "all ok");
  app.exit(failures.length ? 1 : 0);
});
