const $ = (id) => document.getElementById(id);
const result = $("result");
let saved = {};

function backend() {
  return document.querySelector('input[name="backend"]:checked')?.value ?? "agy";
}

function badge(id, text, ok) {
  const el = $(id);
  el.textContent = text;
  el.className = ok ? "ok" : "bad";
}

function showKeyBox() {
  const b = backend();
  $("key-box").hidden = b === "agy";
  $("key-label").textContent = b === "claude" ? "Claude Code token" : "Gemini API key";
  $("key-state").textContent = saved[b] ? "A key is saved (encrypted with your system keyring). Paste a new one to replace it." : "Nothing saved yet.";
  $("key").value = "";
}

function say(text, bad) {
  result.textContent = text; // textContent: errors and answers are shown as text only
  result.className = bad ? "bad" : "";
}

function collect() {
  return {
    backend: backend(),
    model: $("model").value,
    vault: $("vault").value,
    useNotes: $("useNotes").checked,
    reactClaude: $("reactClaude").checked,
    roam: $("roam").checked,
    water: $("water").checked,
    activity: document.querySelector('input[name="activity"]:checked')?.value ?? "normal",
    chatDays: Number($("chatDays").value),
    autostart: $("autostart").checked,
  };
}

async function save() {
  const r = await window.setup.save(collect(), $("key").value);
  if (r?.error) return say(r.error, true), false;
  const b = backend();
  if ($("key").value.trim()) saved[b] = true;
  showKeyBox();
  return true;
}

// everything is off until the stored settings have loaded: saving the page's initial values would overwrite them
const setBusy = (off) => document.querySelectorAll("input, select, button").forEach((el) => (el.disabled = off));

async function load() {
  setBusy(true);
  const data = await window.setup.get().catch(() => null);
  if (!data) { // stay disabled: saving now would overwrite the stored settings with the page's defaults
    say("Could not load the settings. Close this window and open Settings again.", true);
    return false;
  }
  const { settings, status } = data;
  saved = data.saved;
  if (data.firstRun) $("intro").textContent = "Welcome. Choose what answers your questions and what it may use, then Save. You can change this later from the tray icon (Setup…).";
  document.querySelector(`input[name="backend"][value="${settings.backend}"]`).checked = true;
  $("model").value = settings.model;
  $("vault").value = settings.vault;
  $("useNotes").checked = settings.useNotes;
  $("reactClaude").checked = settings.reactClaude;
  $("roam").checked = settings.roam;
  $("water").checked = settings.water;
  $("autostart").checked = !!data.autostart;
  $("chatDays").value = String(settings.chatDays);
  const act = document.querySelector(`input[name="activity"][value="${settings.activity}"]`) ?? document.querySelector('input[name="activity"][value="normal"]');
  act.checked = true;
  $("path-chats").textContent = data.paths?.chats ?? "";
  $("path-logs").textContent = data.paths?.logs ?? "";
  if (status.error) say("Could not check the backends: " + status.error, true);
  else {
    badge("st-agy", !status.agy.installed ? "not installed" : status.agy.signed_in ? "ready" : "not signed in: run agy once", status.agy.installed && status.agy.signed_in);
    badge("st-claude", status.claude.installed ? (saved.claude ? "token saved" : "needs a token") : "not installed", status.claude.installed && saved.claude);
    badge("st-gemini-api", saved["gemini-api"] ? "key saved" : "needs a key", saved["gemini-api"]);
    $("vault-state").textContent = !status.vault_exists ? "This folder does not exist." :
      status.details_file ? "Found your details file in Confidential/Severity1/ (used only on this computer, to hide and fill in details)." :
      "No details file found: with notes on, nothing can be hidden, so nothing will be sent.";
  }
  showKeyBox();
}

document.querySelectorAll('input[name="backend"]').forEach((r) => r.addEventListener("change", showKeyBox));
$("browse").addEventListener("click", async () => {
  const dir = await window.setup.browse();
  if (dir) $("vault").value = dir;
});
$("save").addEventListener("click", async () => {
  if (await save()) say("Saved. You can close this window.");
});
$("test").addEventListener("click", async () => {
  if (!(await save())) return;
  say("Testing… (the first answer may take ~10-20 s while the model starts)");
  const r = await window.setup.test();
  if (!r || r.error) return say("Test failed: " + (r?.error ?? "no reply"), true);
  say(`Works: answered in ${r.seconds.toFixed(1)} s.`);
});
document.querySelectorAll("button[data-action]").forEach((btn) => btn.addEventListener("click", async () => {
  const r = await window.setup.action(btn.dataset.action);
  if (!r || r.error) return say(r?.error ?? "No reply.", true);
  say(r.message ?? "Done.");
}));
load().then((ok) => ok !== false && setBusy(false));
