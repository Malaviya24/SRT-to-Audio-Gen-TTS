const { contextBridge, ipcRenderer, webUtils } = require("electron");

contextBridge.exposeInMainWorld("ElectronAPI", {
  isElectron: true,
  getPathForFile: (file) => {
    try {
      return webUtils && typeof webUtils.getPathForFile === "function"
        ? webUtils.getPathForFile(file)
        : "";
    } catch {
      return "";
    }
  },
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
  setPcSpecs: async (specs) => {
    return await ipcRenderer.invoke("set-pc-specs", specs);
  },
  relaunchApp: () => {
    ipcRenderer.invoke("relaunch-app");
  },
  openModelsFolder: async () => {
    return await ipcRenderer.invoke("open-models-folder");
  },
  extractMediaAudio: async (options) => {
    return await ipcRenderer.invoke("extract-media-audio", options);
  },
  exportNativeMp4: async (options) => {
    return await ipcRenderer.invoke("export-native-mp4", options);
  },
  abortNativeExport: async () => {
    return await ipcRenderer.invoke("abort-native-export");
  },
  onNativeExportProgress: (callback) => {
    const handler = (_event, payload) => callback(payload);
    ipcRenderer.on("native-export-progress", handler);
    return () => ipcRenderer.removeListener("native-export-progress", handler);
  },
});
