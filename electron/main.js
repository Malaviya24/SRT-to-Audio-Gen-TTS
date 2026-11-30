const { app, BrowserWindow, ipcMain, dialog, session, shell } = require("electron");
const http = require("http");
const path = require("path");
const fs = require("fs");

app.commandLine.appendSwitch("enable-features", "SharedArrayBuffer");
app.commandLine.appendSwitch("enable-webgpu");

const MIME_TYPES = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".wasm": "application/wasm",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".ico": "image/x-icon",
  ".woff2": "font/woff2",
  ".txt": "text/plain; charset=utf-8",
};

let localServer = null;

function startStaticOutServer(outDir) {
  return new Promise((resolve, reject) => {
    const server = http.createServer(async (req, res) => {
      try {
        const cleanUrl = (req.url || "/").split("?")[0].split("#")[0];
        let relPath = decodeURIComponent(cleanUrl).replace(/^\/+/, "");
        if (!relPath) relPath = "index.html";

        let targetPath = path.resolve(outDir, relPath);
        const isInsideOut =
          targetPath === outDir || targetPath.startsWith(outDir + path.sep);
        if (!isInsideOut) {
          res.writeHead(403);
          res.end("Forbidden");
          return;
        }

        if (!fs.existsSync(targetPath) || fs.statSync(targetPath).isDirectory()) {
          const withHtml = `${targetPath}.html`;
          if (fs.existsSync(withHtml) && fs.statSync(withHtml).isFile()) {
            targetPath = withHtml;
          } else {
            targetPath = path.join(outDir, "index.html");
          }
        }

        const data = await fs.promises.readFile(targetPath);
        const ext = path.extname(targetPath).toLowerCase();
        res.writeHead(200, {
          "Content-Type": MIME_TYPES[ext] || "application/octet-stream",
          "Cross-Origin-Opener-Policy": "same-origin",
          "Cross-Origin-Embedder-Policy": "credentialless",
          "Cross-Origin-Resource-Policy": "same-origin",
        });
        res.end(data);
      } catch {
        res.writeHead(404);
        res.end("Not found");
      }
    });

    const listenOnPort = (port) => {
      server.once("error", (err) => {
        if (err && err.code === "EADDRINUSE" && port !== 0) {
          listenOnPort(0);
        } else {
          reject(err);
        }
      });
      server.listen(port, "127.0.0.1", () => {
        const addr = server.address();
        resolve(`http://127.0.0.1:${addr.port}`);
      });
    };

    listenOnPort(47832);
    localServer = server;
  });
}

async function createWindow() {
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

  // Ensure SharedArrayBuffer / WebAssembly headers remain intact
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
    await win.loadURL("http://localhost:3000");
  } else {
    const outDir = path.resolve(__dirname, "../out");
    const appUrl = await startStaticOutServer(outDir);
    await win.loadURL(appUrl);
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
  const ext = path.extname(filename).slice(1) || (mimeType.includes("wav") ? "wav" : mimeType.includes("text") ? "srt" : "mp4");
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
  void createWindow();

  app.on("activate", () => {
    if (BrowserWindow.getAllWindows().length === 0) void createWindow();
  });
});

app.on("will-quit", () => {
  if (localServer) {
    localServer.close();
    localServer = null;
  }
});

app.on("window-all-closed", () => {
  if (process.platform !== "darwin") app.quit();
});
