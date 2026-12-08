const { contextBridge, ipcRenderer } = require("electron");

contextBridge.exposeInMainWorld("companion", {
  ask: (question) => ipcRenderer.invoke("companion:ask", question),
  setOpen: (open) => ipcRenderer.send("companion:open", open),
  onToggle: (handler) => ipcRenderer.on("toggle-input", () => handler()),
});
