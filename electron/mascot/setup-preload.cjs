const { contextBridge, ipcRenderer } = require("electron");

// The setup page can read settings and save them; a key goes in and is never read back.
contextBridge.exposeInMainWorld("setup", {
  get: () => ipcRenderer.invoke("setup:get"),
  browse: () => ipcRenderer.invoke("setup:browse"),
  save: (settings, secret) => ipcRenderer.invoke("setup:save", settings, secret),
  test: () => ipcRenderer.invoke("setup:test"),
  action: (name) => ipcRenderer.invoke("setup:action", name),
  // named Gemini keys: ops "add" (name, key), "rename" (id, name), "update" (id, key), "remove" (id), "models" (id)
  keys: (op, a, b) => ipcRenderer.invoke("setup:keys", op, a, b),
});
