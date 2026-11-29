const { app, BrowserWindow, ipcMain, dialog, session, shell } = require("electron");
const path = require("path");
const fs = require("fs");

app.commandLine.appendSwitch("enable-features", "SharedArrayBuffer");
app.commandLine.appendSwitch("enable-webgpu");

function createWindow() {
  const win = new BrowserWindow({
    width: 1400,
    height: 900,
    minWidth: 1024,
    minHeight: 700,
    title: "DubStudio - AI Dubbing Studio",
    backgroundColor: "#0B0C10",
    webPreferences: {
      preload: path.join(__dirname, "preload.js"),
      contextIsolation: true,
      nodeIntegration: false,
      webSecurity: true,
    },
  });

  // Enable COOP & COEP for SharedArrayBuffer & WebAssembly
  session.defaultSession.webRequest.onHeadersReceived((details, callback) => {
    callback({
      responseHeaders: {
        ...details.responseHeaders,
        "Cross-Origin-Opener-Policy": ["same-origin"],
        "Cross-Origin-Embedder-Policy": ["credentialless"],
      },
    });
  });

  win.removeMenu();

  const isDev = process.env.NODE_ENV === "development";
  if (isDev) {
    win.loadURL("http://localhost:3000");
  } else {
    const indexPath = path.join(__dirname, "../out/index.html");
    win.loadFile(indexPath);
  }

  // Open external links safely in system default browser
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (url.startsWith("https:") || url.startsWith("http:")) {
      shell.openExternal(url);
    }
    return { action: "deny" };
  });
}

// Native Windows file save handler
ipcMain.handle("save-file", async (event, { filename, mimeType, base64Data }) => {
  const win = BrowserWindow.getFocusedWindow();
  const ext = path.extname(filename).slice(1) || (mimeType.includes("wav") ? "wav" : "mp4");
  const { canceled, filePath } = await dialog.showSaveDialog(win, {
    title: "Save Dubbed Export",
    defaultPath: filename,
    filters: [
      { name: ext.toUpperCase() + " Files", extensions: [ext] },
      { name: "All Files", extensions: ["*"] },
    ],
  });

  if (canceled || !filePath) return false;

  const buffer = Buffer.from(base64Data, "base64");
  await fs.promises.writeFile(filePath, buffer);
  return true;
});

ipcMain.handle("show-item-in-folder", (event, fullPath) => {
  shell.showItemInFolder(fullPath);
});

app.whenReady().then(() => {
  createWindow();

  app.on("activate", () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

app.on("window-all-closed", () => {
  if (process.platform !== "darwin") app.quit();
});
