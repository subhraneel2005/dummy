const { contextBridge, ipcRenderer } = require("electron");

contextBridge.exposeInMainWorld("companion", {
  ask: (question) => ipcRenderer.invoke("companion:ask", question),
  setOpen: (open) => ipcRenderer.send("companion:open", open),
  onToggle: (handler) => ipcRenderer.on("toggle-input", () => handler()),
  drag: (i) => ipcRenderer.send("companion:drag", i),
  showFile: (i) => ipcRenderer.send("companion:show-file", i),
  setAsleep: (asleep) => ipcRenderer.send("companion:asleep", asleep),
  onClaude: (handler) => ipcRenderer.on("claude-activity", (_event, mood) => handler(mood)),
  onLook: (handler) => ipcRenderer.on("look", (_event, dx, dy) => handler(dx, dy)),
});
