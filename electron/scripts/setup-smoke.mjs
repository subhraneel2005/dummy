// The setup page's key list and model order, against a stand-in bridge. Run: electron scripts/setup-smoke.mjs
import { BrowserWindow, app } from "electron";
import { join } from "node:path";
const here = import.meta.dirname, failures = [];
const check = (name, ok, extra = "") => { console.log(ok ? "  ok  " : "  FAIL", name, ok ? "" : extra); if (!ok) failures.push(name); };
app.whenReady().then(async () => {
  const w = new BrowserWindow({ show: false, webPreferences: { preload: join(here, "setup-smoke-preload.cjs"), sandbox: true } });
  await w.loadFile(join(here, "..", "mascot", "setup.html"));
  const js = (code) => w.webContents.executeJavaScript(code);
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  await wait(400);
  const names = () => js(`[...document.querySelectorAll('.key-name')].map(e => e.textContent)`);
  const orderText = () => js(`[...document.querySelectorAll('#model-order-list .order-model')].map(e => e.textContent)`);
  check("the saved key is listed with its last 4", JSON.stringify(await names()) === '["Default"]' && (await js(`document.querySelector('.key-last4').textContent`)).endsWith("wxyz"));
  await js(`document.getElementById('new-key-name').value = 'Work'; document.getElementById('new-key-value').value = 'AIza-secret-1234'; document.getElementById('add-key').click()`);
  await wait(200);
  check("a new key is added, named, and the input is cleared", JSON.stringify(await names()) === '["Default","Work"]' && (await js(`document.getElementById('new-key-value').value`)) === "" && !(await js(`document.body.innerText`)).includes("AIza-secret"));
  await js(`document.querySelectorAll('.key-head button')[3].click()`); // Load models on the first key
  await wait(200);
  check("models load into the picker", (await js(`document.getElementById('model-select').options.length`)) === 2 && !(await js(`document.getElementById('add-model').disabled`)));
  await js(`document.getElementById('model-select').value = 'gemini-flash-latest'; document.getElementById('add-model').click()`);
  await js(`document.getElementById('model-select').value = 'gemini-flash-lite-latest'; document.getElementById('add-model').click()`);
  await js(`document.getElementById('add-model').click()`); // the same again: refused
  check("models are added once each, in the order added", JSON.stringify(await orderText()) === '["gemini-flash-latest","gemini-flash-lite-latest"]', JSON.stringify(await orderText()));
  await js(`document.querySelectorAll('#model-order-list button[data-dir="down"]')[0].click()`);
  check("Down moves a model below the next", JSON.stringify(await orderText()) === '["gemini-flash-lite-latest","gemini-flash-latest"]', JSON.stringify(await orderText()));
  await js(`document.getElementById('dailyLimit').value = '250'; document.getElementById('wake').checked = true; document.getElementById('wakeNames').value = 'hey, claude'; document.getElementById('save').click()`);
  await wait(200);
  const save = await js(`window.__calls().find(c => c[0] === 'save')`);
  check("Save sends the order and the limit, and no key text", save && JSON.stringify(save[1]) === '[{"keyId":"k1","model":"gemini-flash-lite-latest"},{"keyId":"k1","model":"gemini-flash-latest"}]' && save[2] === 250 && save[3] === "" && save[4] === true && save[5] === "hey, claude", JSON.stringify(save));
  console.log(failures.length ? `${failures.length} FAILED` : "all ok");
  app.exit(failures.length ? 1 : 0);
});
