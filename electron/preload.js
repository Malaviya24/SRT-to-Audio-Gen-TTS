const { contextBridge, ipcRenderer } = require("electron");

contextBridge.exposeInMainWorld("ElectronAPI", {
  isElectron: true,
  saveFile: async (options) => {
    return await ipcRenderer.invoke("save-file", options);
  },
  showItemInFolder: (fullPath) => {
    ipcRenderer.invoke("show-item-in-folder", fullPath);
  },
});
