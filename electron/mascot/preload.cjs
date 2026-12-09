const { contextBridge, ipcRenderer } = require("electron");

contextBridge.exposeInMainWorld("companion", {
  ask: (question) => ipcRenderer.invoke("companion:ask", question),
  setOpen: (open) => ipcRenderer.send("companion:open", open),
  onToggle: (handler) => ipcRenderer.on("toggle-input", () => handler()),
  drag: (i) => ipcRenderer.send("companion:drag", i),
  showFile: (i) => ipcRenderer.send("companion:show-file", i),
  setAsleep: (asleep) => ipcRenderer.send("companion:asleep", asleep),
  onClaude: (handler) => ipcRenderer.on("claude-activity", (_event, mood) => handler(mood)),
  screenshot: () => ipcRenderer.invoke("companion:screenshot"),
  clearShot: () => ipcRenderer.send("companion:clear-shot"),
  transcribe: (wav) => ipcRenderer.invoke("companion:transcribe", new Uint8Array(wav)),
  copy: () => ipcRenderer.send("companion:copy"),
  speak: () => ipcRenderer.invoke("companion:speak"),
  onSpeaking: (handler) => ipcRenderer.on("speaking", (_event, on) => handler(on)),
  stroll: () => ipcRenderer.invoke("companion:stroll"),
  expand: (open) => ipcRenderer.send("companion:expand", open),
  reminded: (later) => ipcRenderer.send("companion:reminded", later),
  onRemind: (handler) => ipcRenderer.on("remind", (_event, kind) => handler(kind)),
  onLook: (handler) => ipcRenderer.on("look", (_event, dx, dy) => handler(dx, dy)),
});
