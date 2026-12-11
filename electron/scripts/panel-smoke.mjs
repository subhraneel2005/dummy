// The permission selector and usage dial in the chat panel, against a stand-in bridge. Run: electron scripts/panel-smoke.mjs
import { BrowserWindow, app, ipcMain } from "electron";
import { join } from "node:path";
const here = import.meta.dirname, failures = [];
const check = (name, ok, extra = "") => { console.log(ok ? "  ok  " : "  FAIL", name, ok ? "" : extra); if (!ok) failures.push(name); };
const sent = [];
ipcMain.on("companion:permission", (_e, m) => sent.push(m));
ipcMain.handle("companion:usage", () => ({ primary: "gemini-flash-lite-latest", used: 90, limit: 100, learned: true, resetAt: Date.now() + 3 * 3600e3, blockedUntil: 0, api: true, models: [{ name: "gemini-flash-lite-latest", n: 90, tokens: 1234 }] }));
const fbSeen = [];
ipcMain.handle("companion:feedback", (_e, p) => (fbSeen.push(p), p.text ? { id: "x", saved: true, analysis: { summary: "asked too often" } } : { error: "Write a few words first." }));
for (const c of ["companion:history", "companion:chats", "companion:stroll", "companion:ask"]) ipcMain.handle(c, () => ({ turns: [], chats: [] }));
app.whenReady().then(async () => {
  const w = new BrowserWindow({ show: false, webPreferences: { preload: join(here, "..", "mascot", "preload.cjs"), sandbox: true } });
  await w.loadFile(join(here, "..", "mascot", "index.html"));
  const js = (c) => w.webContents.executeJavaScript(c);
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  await js(`document.getElementById('form').hidden = false`); // the chat opens: the dial reads usage
  await wait(500);
  check("the dial shows used/limit and warns near the limit", (await js(`document.getElementById('usage-text').textContent`)) === "90/100" && (await js(`document.getElementById('usage').classList.contains('warn')`)));
  await js(`document.getElementById('usage').click()`);
  const pop = await js(`document.getElementById('usage-pop').textContent`);
  check("the details name the model, the limit's source and the reset", pop.includes("gemini-flash-lite-latest: 90 of 100") && pop.includes("reported by Google") && pop.includes("midnight Pacific"), pop);
  await js(`const s = document.getElementById('perm'); s.value = 'auto'; s.dispatchEvent(new Event('change'))`);
  await wait(200);
  check("choosing a permission mode tells the main process", sent.join() === "auto", sent.join());
  await js(`document.getElementById('fb').click()`);
  check("the feedback form opens", (await js(`!document.getElementById('fb-box').hidden`)) && (await js(`document.getElementById('fb').getAttribute('aria-expanded')`)) === "true");
  await js(`document.getElementById('fb-send').click()`);
  await wait(200);
  check("an empty feedback is refused with a message", (await js(`document.getElementById('fb-state').textContent`)).includes("few words"), await js(`document.getElementById('fb-state').textContent`));
  await js(`document.getElementById('fb-cat').value = 'permission'; document.getElementById('fb-text').value = 'it asked three times'; document.getElementById('fb-send').click()`);
  await wait(300);
  check("feedback goes out with its category and text, and the write-up is shown", fbSeen.at(-1)?.category === "permission" && fbSeen.at(-1)?.text === "it asked three times" && (await js(`document.getElementById('fb-state').textContent`)).includes("asked too often"), JSON.stringify(fbSeen));
  console.log(failures.length ? `${failures.length} FAILED` : "all ok");
  app.exit(failures.length ? 1 : 0);
});
