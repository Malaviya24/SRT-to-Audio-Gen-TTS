const { contextBridge, ipcRenderer } = require("electron");

contextBridge.exposeInMainWorld("ElectronAPI", {
  isElectron: true,
  saveFile: async (options) => {
    return await ipcRenderer.invoke("save-file", options);
  },
  showItemInFolder: (fullPath) => {
    ipcRenderer.invoke("show-item-in-folder", fullPath);
  },
  getSystemHardware: async () => {
    return await ipcRenderer.invoke("get-system-hardware");
  },
  setGpuPreference: async (mode) => {
    return await ipcRenderer.invoke("set-gpu-preference", mode);
  },
  relaunchApp: () => {
    ipcRenderer.invoke("relaunch-app");
  },
});
