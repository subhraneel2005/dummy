// test-only stand-in for the setup bridge: keys live in memory, every call is recorded in window.__calls
const { contextBridge } = require("electron");
let keys = [{ id: "k1", name: "Default", last4: "wxyz" }], order = [], saved = null;
const calls = [];
contextBridge.exposeInMainWorld("__calls", () => calls);
contextBridge.exposeInMainWorld("setup", {
  get: async () => ({ settings: { backend: "gemini-api", model: "", vault: "/v", useNotes: true, reactClaude: false, roam: true, water: true, activity: "normal", chatDays: 30, models: order, dailyLimit: 0, wake: false, wakeNames: "claude" }, listen: { installed: true, state: "off" },
    saved: { "gemini-api": true }, keys, status: { agy: { installed: true, signed_in: true }, claude: { installed: false }, vault_exists: true }, firstRun: false, autostart: false, paths: {} }),
  browse: async () => null, test: async () => ({ seconds: 1 }), action: async () => ({ ok: true }),
  save: async (s, secret) => { calls.push(["save", s.models, s.dailyLimit, secret, s.wake, s.wakeNames]); return { ok: true }; },
  keys: async (op, a, b) => {
    calls.push([op, a, op === "add" || op === "update" ? "<secret>" : b]);
    if (op === "add") keys = [...keys, { id: "k" + (keys.length + 1), name: a, last4: String(b).slice(-4) }];
    if (op === "rename") keys = keys.map((k) => (k.id === a ? { ...k, name: b } : k));
    if (op === "remove") keys = keys.filter((k) => k.id !== a);
    return { ok: true, keys, order, models: op === "models" ? [{ name: "gemini-flash-lite-latest", label: "Flash-Lite" }, { name: "gemini-flash-latest", label: "Flash" }] : undefined };
  },
});
