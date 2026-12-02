const { app, BrowserWindow, ipcMain, dialog, session, shell } = require("electron");
const { execFile, spawn } = require("child_process");
const crypto = require("crypto");
const http = require("http");
const os = require("os");
const path = require("path");
const fs = require("fs");

const ALLOWED_GPU_MODES = new Set(["auto", "high-performance", "low-power", "cpu"]);
const ALLOWED_ENCODERS = new Set(["auto", "h264_nvenc", "h264_amf", "h264_qsv", "libx264"]);
const ALLOWED_QUALITIES = new Set(["fast", "balanced", "quality"]);

function getPcConfigPath() {
  return path.join(app.getPath("userData"), "gpu-config.json");
}

function appendLog(level, message) {
  try {
    const logDir = path.join(app.getPath("userData"), "logs");
    fs.mkdirSync(logDir, { recursive: true });
    const line = `[${new Date().toISOString()}] [${level}] ${message}\n`;
    fs.appendFileSync(path.join(logDir, "app.log"), line, "utf8");
  } catch {
    // Ignore logging failures safely
  }
}

function readSavedPcConfig() {
  const defaults = {
    gpuMode: "auto",
    cpuThreads: 0,
    videoEncoder: "auto",
    exportQuality: "fast",
  };
  try {
    const raw = fs.readFileSync(getPcConfigPath(), "utf8");
    const parsed = JSON.parse(raw);
    if (parsed && typeof parsed === "object") {
      return {
        gpuMode: ALLOWED_GPU_MODES.has(parsed.gpuMode) ? parsed.gpuMode : defaults.gpuMode,
        cpuThreads:
          typeof parsed.cpuThreads === "number" && parsed.cpuThreads >= 0 && parsed.cpuThreads <= 64
            ? Math.floor(parsed.cpuThreads)
            : defaults.cpuThreads,
        videoEncoder: ALLOWED_ENCODERS.has(parsed.videoEncoder)
          ? parsed.videoEncoder
          : defaults.videoEncoder,
        exportQuality: ALLOWED_QUALITIES.has(parsed.exportQuality)
          ? parsed.exportQuality
          : defaults.exportQuality,
      };
    }
  } catch {
    // First launch or missing config
  }
  return defaults;
}

function savePcConfig(patch) {
  const next = { ...readSavedPcConfig(), ...(patch || {}) };
  if (!ALLOWED_GPU_MODES.has(next.gpuMode)) next.gpuMode = "auto";
  if (!ALLOWED_ENCODERS.has(next.videoEncoder)) next.videoEncoder = "auto";
  if (!ALLOWED_QUALITIES.has(next.exportQuality)) next.exportQuality = "fast";
  next.cpuThreads =
    typeof next.cpuThreads === "number" && next.cpuThreads >= 0 && next.cpuThreads <= 64
      ? Math.floor(next.cpuThreads)
      : 0;
  try {
    fs.mkdirSync(path.dirname(getPcConfigPath()), { recursive: true });
    fs.writeFileSync(getPcConfigPath(), JSON.stringify(next, null, 2), "utf8");
  } catch {
    // Ignore read-only config errors gracefully
  }
  return next;
}

const startupConfig = readSavedPcConfig();
const startupGpuMode = startupConfig.gpuMode;

// Hardware GPU + WebGPU + SharedArrayBuffer acceleration switches
app.commandLine.appendSwitch("enable-features", "SharedArrayBuffer");
app.commandLine.appendSwitch("enable-webgpu");
app.commandLine.appendSwitch("ignore-gpu-blocklist");
app.commandLine.appendSwitch("enable-gpu-rasterization");
app.commandLine.appendSwitch("enable-zero-copy");

if (startupGpuMode === "low-power") {
  app.commandLine.appendSwitch("force_low_power_gpu");
} else if (startupGpuMode === "high-performance" || startupGpuMode === "auto") {
  // Prioritize discrete/external GPU (e.g. NVIDIA) on dual-GPU Windows systems
  app.commandLine.appendSwitch("force_high_performance_gpu");
}

// Global main-process resilience guards
process.on("uncaughtException", (err) => {
  appendLog("ERROR", `uncaughtException: ${err?.stack || err}`);
});
process.on("unhandledRejection", (reason) => {
  appendLog("ERROR", `unhandledRejection: ${reason}`);
});

const MIME_TYPES = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".wasm": "application/wasm",
  ".onnx": "application/octet-stream",
  ".bin": "application/octet-stream",
  ".wav": "audio/wav",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".ico": "image/x-icon",
  ".woff2": "font/woff2",
  ".txt": "text/plain; charset=utf-8",
};

let localServer = null;
let mainWindow = null;
let serverBaseUrl = null;
const tempAudioTokens = new Map(); // token -> { absPath }
let activeExportChild = null;
let exportAbortRequested = false;

function resolveNativeBinPaths() {
  const candidates = [
    process.resourcesPath ? path.join(process.resourcesPath, "bin") : "",
    path.resolve(__dirname, "../native-bin/win32-x64"),
  ].filter(Boolean);

  for (const dir of candidates) {
    const ffmpegExe = path.join(dir, process.platform === "win32" ? "ffmpeg.exe" : "ffmpeg");
    const ffprobeExe = path.join(dir, process.platform === "win32" ? "ffprobe.exe" : "ffprobe");
    if (fs.existsSync(ffmpegExe)) {
      return {
        ffmpegPath: ffmpegExe,
        ffprobePath: fs.existsSync(ffprobeExe) ? ffprobeExe : null,
        binDir: dir,
        available: true,
      };
    }
  }
  return { ffmpegPath: null, ffprobePath: null, binDir: null, available: false };
}

function getUserModelsRoot() {
  return path.join(app.getPath("userData"), "models");
}

function resolveModelRoots() {
  return [
    getUserModelsRoot(),
    process.resourcesPath ? path.join(process.resourcesPath, "models") : "",
    path.resolve(__dirname, "../bundled-models"),
  ].filter(Boolean);
}

function findBundledSupertonicRoot() {
  for (const root of resolveModelRoots()) {
    const repoDir = path.join(root, "open-world-group", "Supertonic-3-ONNX");
    const manifest = path.join(repoDir, "manifest.json");
    const onnxDir = path.join(repoDir, "onnx");
    if (
      fs.existsSync(manifest) &&
      (fs.existsSync(path.join(onnxDir, "voice_decoder.onnx")) ||
        fs.existsSync(path.join(onnxDir, "voice_decoder_fp16.onnx")))
    ) {
      return root;
    }
  }
  return null;
}

function resolveModelAsset(relAfterModels) {
  for (const root of resolveModelRoots()) {
    const resolvedRoot = path.resolve(root);
    const candidate = path.resolve(resolvedRoot, relAfterModels);
    if (candidate !== resolvedRoot && candidate.startsWith(resolvedRoot + path.sep)) {
      if (fs.existsSync(candidate) && fs.statSync(candidate).isFile()) {
        return candidate;
      }
    }
  }
  return null;
}

function serveFileStreaming(req, res, targetPath) {
  fs.stat(targetPath, (statErr, stat) => {
    if (statErr || !stat.isFile()) {
      res.writeHead(404);
      res.end("Not found");
      return;
    }

    const totalSize = stat.size;
    const ext = path.extname(targetPath).toLowerCase();
    const isModelOrVoice = targetPath.includes("models") || targetPath.includes("Supertonic");
    const baseHeaders = {
      "Content-Type": MIME_TYPES[ext] || "application/octet-stream",
      "Accept-Ranges": "bytes",
      "Cross-Origin-Opener-Policy": "same-origin",
      "Cross-Origin-Embedder-Policy": "credentialless",
      "Cross-Origin-Resource-Policy": "same-origin",
      "Cache-Control": isModelOrVoice
        ? "public, max-age=31536000, immutable"
        : "no-cache, no-store, must-revalidate",
    };

    if (req.method === "HEAD") {
      res.writeHead(200, { ...baseHeaders, "Content-Length": totalSize });
      res.end();
      return;
    }

    const rangeHeader = req.headers.range;
    if (rangeHeader && typeof rangeHeader === "string") {
      const match = rangeHeader.match(/bytes=(\d*)-(\d*)/);
      if (match) {
        let start = match[1] ? parseInt(match[1], 10) : 0;
        let end = match[2] ? parseInt(match[2], 10) : totalSize - 1;
        if (Number.isNaN(start)) start = 0;
        if (Number.isNaN(end) || end >= totalSize) end = totalSize - 1;
        if (start > end || start >= totalSize) {
          res.writeHead(416, { ...baseHeaders, "Content-Range": `bytes */${totalSize}` });
          res.end();
          return;
        }
        res.writeHead(206, {
          ...baseHeaders,
          "Content-Range": `bytes ${start}-${end}/${totalSize}`,
          "Content-Length": end - start + 1,
        });
        fs.createReadStream(targetPath, { start, end }).pipe(res);
        return;
      }
    }

    res.writeHead(200, { ...baseHeaders, "Content-Length": totalSize });
    fs.createReadStream(targetPath).pipe(res);
  });
}

function startStaticOutServer(outDir) {
  return new Promise((resolve, reject) => {
    const server = http.createServer((req, res) => {
      try {
        const cleanUrl = (req.url || "/").split("?")[0].split("#")[0];
        let relPath = decodeURIComponent(cleanUrl).replace(/^\/+/, "");
        if (!relPath) relPath = "index.html";

        // 1. Offline bundled models & voices route (streamed with Byte-Range support)
        if (relPath.startsWith("models/")) {
          const modelRel = relPath.slice("models/".length);
          const modelFile = resolveModelAsset(modelRel);
          if (!modelFile) {
            res.writeHead(404);
            res.end("Model asset not found");
            return;
          }
          serveFileStreaming(req, res, modelFile);
          return;
        }

        // 2. Token-scoped extracted audio WAV preview route (avoids huge IPC binary copies)
        if (relPath.startsWith("local-temp/")) {
          const token = path.basename(relPath, ".wav");
          const entry = tempAudioTokens.get(token);
          if (!entry || !fs.existsSync(entry.absPath)) {
            res.writeHead(404);
            res.end("Temp audio expired");
            return;
          }
          serveFileStreaming(req, res, entry.absPath);
          return;
        }

        // 3. Static Next.js app bundle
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

        serveFileStreaming(req, res, targetPath);
      } catch (err) {
        appendLog("WARN", `HTTP route error: ${err?.message || err}`);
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
        const url = `http://127.0.0.1:${addr.port}`;
        serverBaseUrl = url;
        resolve(url);
      });
    };

    listenOnPort(47832);
    localServer = server;
  });
}

let cachedEncodersPromise = null;

function testEncoderAvailable(ffmpegPath, binDir, encoder) {
  return new Promise((resolve) => {
    execFile(
      ffmpegPath,
      [
        "-hide_banner",
        "-loglevel",
        "error",
        "-f",
        "lavfi",
        "-i",
        "color=c=black:s=256x256:d=0.05",
        "-frames:v",
        "1",
        "-pix_fmt",
        "yuv420p",
        "-c:v",
        encoder,
        "-f",
        "null",
        "-",
      ],
      { cwd: binDir || undefined, timeout: 6000, windowsHide: true },
      (err) => resolve(!err)
    );
  });
}

function getWorkingVideoEncoders() {
  if (cachedEncodersPromise) return cachedEncodersPromise;
  const { ffmpegPath, binDir, available } = resolveNativeBinPaths();
  if (!available || !ffmpegPath) {
    cachedEncodersPromise = Promise.resolve([]);
    return cachedEncodersPromise;
  }

  cachedEncodersPromise = (async () => {
    const hwCandidates = ["h264_nvenc", "h264_qsv", "h264_amf"];
    const checks = await Promise.all(
      hwCandidates.map(async (enc) => ({
        enc,
        ok: await testEncoderAvailable(ffmpegPath, binDir, enc),
      }))
    );
    const working = checks.filter((c) => c.ok).map((c) => c.enc);
    working.push("libx264");
    appendLog("INFO", `Detected native video encoders: ${working.join(", ")}`);
    return working;
  })();

  return cachedEncodersPromise;
}

/**
 * Parse a 16-bit PCM WAV file on disk into downsampled WaveSurfer peaks and exact duration.
 */
function parseWavPeaksAndDuration(wavPath, maxBins = 4000) {
  const buf = fs.readFileSync(wavPath);
  if (buf.length < 44) throw new Error("Extracted WAV is empty");

  let offset = 12;
  let numChannels = 2;
  let sampleRate = 22050;
  let dataOffset = 44;
  let dataSize = buf.length - 44;

  while (offset + 8 <= buf.length) {
    const id = buf.toString("ascii", offset, offset + 4);
    const chunkSize = buf.readUInt32LE(offset + 4);
    const bodyStart = offset + 8;
    if (id === "fmt " && chunkSize >= 16 && bodyStart + 16 <= buf.length) {
      numChannels = buf.readUInt16LE(bodyStart + 2);
      sampleRate = buf.readUInt32LE(bodyStart + 4);
    } else if (id === "data") {
      dataOffset = bodyStart;
      dataSize = Math.min(chunkSize, buf.length - bodyStart);
      break;
    }
    offset = bodyStart + chunkSize + (chunkSize % 2);
  }

  const bytesPerSample = 2 * Math.max(1, numChannels);
  const totalFrames = Math.max(1, Math.floor(dataSize / bytesPerSample));
  const duration = totalFrames / Math.max(8000, sampleRate);
  const bins = Math.min(maxBins, totalFrames);
  const step = Math.max(1, Math.floor(totalFrames / bins));
  const monoPeaks = new Array(bins);

  for (let b = 0; b < bins; b++) {
    const fStart = b * step;
    const fEnd = Math.min(totalFrames, fStart + step);
    let maxVal = 0;
    const sampleStride = Math.max(1, Math.floor((fEnd - fStart) / 32));
    for (let f = fStart; f < fEnd; f += sampleStride) {
      const bytePos = dataOffset + f * bytesPerSample;
      if (bytePos + 1 >= buf.length) break;
      const val = Math.abs(buf.readInt16LE(bytePos)) / 32768;
      if (val > maxVal) maxVal = val;
    }
    monoPeaks[b] = Number(maxVal.toFixed(4));
  }

  return { duration, sampleRate, peaks: [monoPeaks] };
}

function runProcessWithProgress(exePath, args, cwd, onStderrLine) {
  return new Promise((resolve, reject) => {
    const child = spawn(exePath, args, {
      cwd: cwd || undefined,
      windowsHide: true,
    });
    activeExportChild = child;

    const tailLines = [];
    let buffer = "";

    child.stderr.on("data", (chunk) => {
      buffer += chunk.toString("utf8");
      const parts = buffer.split(/[\r\n]+/);
      buffer = parts.pop() || "";
      for (const line of parts) {
        const trimmed = line.trim();
        if (!trimmed) continue;
        tailLines.push(trimmed);
        if (tailLines.length > 35) tailLines.shift();
        onStderrLine?.(trimmed);
      }
    });

    child.on("error", (err) => {
      if (activeExportChild === child) activeExportChild = null;
      reject(err);
    });

    child.on("close", (code) => {
      if (activeExportChild === child) activeExportChild = null;
      if (buffer.trim()) tailLines.push(buffer.trim());
      if (exportAbortRequested) {
        reject(new Error("Export cancelled by user"));
        return;
      }
      if (code === 0) {
        resolve();
      } else {
        reject(new Error(`FFmpeg exited (${code}): ${tailLines.slice(-4).join(" | ")}`));
      }
    });
  });
}

function parseFfmpegTimeSec(line) {
  const m = line.match(/time=(\d+):(\d+):(\d+(?:\.\d+)?)/);
  if (!m) return null;
  return parseInt(m[1], 10) * 3600 + parseInt(m[2], 10) * 60 + parseFloat(m[3]);
}

function buildEncoderArgs(encoder, quality, cpuThreads, presetMaxRateMbps) {
  const q = ALLOWED_QUALITIES.has(quality) ? quality : "fast";

  // Respect social preset ceiling (e.g., 10M IG Reel, 16M YouTube, 35M 4K) while preventing file bloat
  const baseCap =
    q === "quality" ? 16 : q === "fast" ? 8 : 12;
  const effectiveMaxMbps =
    typeof presetMaxRateMbps === "number" && presetMaxRateMbps > 0
      ? Math.max(6, Math.min(40, q === "fast" ? Math.min(baseCap + 2, presetMaxRateMbps) : Math.max(baseCap, presetMaxRateMbps)))
      : baseCap;
  const rateLimit = ["-maxrate", `${effectiveMaxMbps}M`, "-bufsize", `${effectiveMaxMbps * 2}M`];

  if (encoder === "h264_nvenc") {
    const preset = q === "quality" ? "p6" : q === "fast" ? "p4" : "p5";
    const cq = q === "quality" ? "19" : q === "fast" ? "23" : "21";
    return [
      "-c:v", "h264_nvenc",
      "-preset", preset,
      "-profile:v", "high",
      "-rc:v", "vbr",
      "-cq:v", cq,
      "-b:v", "0",
      ...rateLimit,
      "-spatial-aq", "1",
      "-temporal-aq", "1",
    ];
  }
  if (encoder === "h264_qsv") {
    const preset = q === "quality" ? "medium" : q === "fast" ? "faster" : "medium";
    const gq = q === "quality" ? "19" : q === "fast" ? "23" : "21";
    return [
      "-c:v", "h264_qsv",
      "-preset", preset,
      "-profile:v", "high",
      "-global_quality", gq,
      "-b:v", "0",
      ...rateLimit,
    ];
  }
  if (encoder === "h264_amf") {
    const amfQ = q === "quality" ? "quality" : "balanced";
    const qp = q === "quality" ? "19" : q === "fast" ? "23" : "21";
    return [
      "-c:v", "h264_amf",
      "-quality", amfQ,
      "-profile:v", "high",
      "-rc", "vbr_peak",
      "-qp_i", qp,
      "-qp_p", String(Number(qp) + 2),
      ...rateLimit,
    ];
  }

  // libx264 (CPU):
  // Use "faster" / "fast" / "medium" with CABAC, deblocking and B-frames enabled.
  // Avoids the 5x file bloat and pixelated block artifacts of "ultrafast".
  const x264Preset = q === "quality" ? "medium" : q === "fast" ? "faster" : "fast";
  const crf = q === "quality" ? "18" : q === "fast" ? "22" : "20";
  const args = [
    "-c:v", "libx264",
    "-preset", x264Preset,
    "-profile:v", "high",
    "-crf", crf,
    ...rateLimit,
  ];
  if (typeof cpuThreads === "number" && cpuThreads > 0) {
    args.push("-threads", String(cpuThreads));
  }
  return args;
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
  mainWindow = win;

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

  // Crash resilience: offer clean recovery if renderer crashes or hits memory pressure
  win.webContents.on("render-process-gone", async (_event, details) => {
    appendLog("ERROR", `Renderer process gone: reason=${details.reason} exitCode=${details.exitCode}`);
    if (details.reason === "clean-exit") return;
    try {
      const { response } = await dialog.showMessageBox(win, {
        type: "warning",
        buttons: ["Reload Studio", "Close App"],
        defaultId: 0,
        title: "DubStudio Recovery",
        message: "DubStudio recovered from a renderer interruption.",
        detail: `Reason: ${details.reason}. Heavy video export now runs safely via native FFmpeg, so reloading restores your workspace cleanly.`,
      });
      if (response === 0 && !win.isDestroyed()) {
        win.reload();
      } else if (!win.isDestroyed()) {
        win.close();
      }
    } catch {
      if (!win.isDestroyed()) win.reload();
    }
  });

  const isDev = process.env.NODE_ENV === "development";
  if (isDev) {
    await win.loadURL("http://localhost:3000");
  } else {
    const outDir = path.resolve(__dirname, "../out");
    const appUrl = await startStaticOutServer(outDir);
    // Clear stale bundle cache on app launch to guarantee latest scripts are executed
    try {
      await win.webContents.session.clearCache();
    } catch {
      // Ignore cache clear error
    }
    await win.loadURL(appUrl);
  }

  // Allow F12 or Ctrl+Shift+I to toggle DevTools for diagnosis
  win.webContents.on("before-input-event", (event, input) => {
    if (
      input.key === "F12" ||
      (input.control && input.shift && input.key.toLowerCase() === "i")
    ) {
      win.webContents.toggleDevTools();
    }
  });

  // Open external links safely in system default browser
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (url.startsWith("https:") || url.startsWith("http:")) {
      shell.openExternal(url);
    }
    return { action: "deny" };
  });
}

function vendorNameFromId(vendorId) {
  switch (vendorId) {
    case 0x10de:
      return "NVIDIA";
    case 0x1002:
      return "AMD";
    case 0x8086:
      return "Intel";
    case 0x1414:
      return "Microsoft";
    default:
      return `0x${Number(vendorId || 0).toString(16)}`;
  }
}

ipcMain.handle("get-system-hardware", async () => {
  const cpus = os.cpus() || [];
  let gpuDevices = [];
  try {
    const gpuInfo = await app.getGPUInfo("complete");
    const rawList = Array.isArray(gpuInfo?.gpuDevice) ? gpuInfo.gpuDevice : [];
    gpuDevices = rawList.map((d) => ({
      vendorId: Number(d.vendorId || 0),
      deviceId: Number(d.deviceId || 0),
      vendorName: d.driverVendor || vendorNameFromId(Number(d.vendorId || 0)),
      description:
        d.deviceString ||
        `${vendorNameFromId(Number(d.vendorId || 0))} Graphics (0x${Number(d.deviceId || 0).toString(16)})`,
      active: Boolean(d.active),
    }));
  } catch {
    gpuDevices = [];
  }

  const binInfo = resolveNativeBinPaths();
  const availableVideoEncoders = await getWorkingVideoEncoders();
  const cfg = readSavedPcConfig();

  return {
    cpuCores: cpus.length || 4,
    cpuModel: cpus[0]?.model?.trim() || undefined,
    ramGB: Math.round(os.totalmem() / (1024 * 1024 * 1024)),
    freeRamGB: Number((os.freemem() / (1024 * 1024 * 1024)).toFixed(1)),
    gpuDevices,
    savedGpuMode: cfg.gpuMode,
    savedPcConfig: cfg,
    nativeFfmpegAvailable: binInfo.available,
    availableVideoEncoders,
    offlineModelBundled: Boolean(findBundledSupertonicRoot()),
    modelsFolderPath: getUserModelsRoot(),
  };
});

ipcMain.handle("set-gpu-preference", async (_event, mode) => {
  const updated = savePcConfig({ gpuMode: mode });
  const saved = updated.gpuMode;
  const needsRelaunch =
    (saved === "low-power" && startupGpuMode !== "low-power") ||
    ((saved === "high-performance" || saved === "auto") && startupGpuMode === "low-power");
  return { savedMode: saved, needsRelaunch };
});

ipcMain.handle("set-pc-specs", async (_event, specs) => {
  return savePcConfig(specs);
});

ipcMain.handle("relaunch-app", () => {
  app.relaunch();
  app.exit(0);
});

ipcMain.handle("open-models-folder", async () => {
  const dir = getUserModelsRoot();
  fs.mkdirSync(dir, { recursive: true });
  await shell.openPath(dir);
  return dir;
});

ipcMain.handle("extract-media-audio", async (_event, { inputPath, sampleRate = 22050 }) => {
  const { ffmpegPath, binDir, available } = resolveNativeBinPaths();
  if (!available || !ffmpegPath || !inputPath || !fs.existsSync(inputPath)) {
    return { ok: false, reason: "Native FFmpeg or source file path unavailable" };
  }

  try {
    const tempDir = path.join(app.getPath("temp"), "dubstudio-audio-cache");
    fs.mkdirSync(tempDir, { recursive: true });

    // Clean stale cache tokens to keep disk usage tiny
    for (const [oldToken, entry] of tempAudioTokens.entries()) {
      tempAudioTokens.delete(oldToken);
      try {
        if (fs.existsSync(entry.absPath)) fs.unlinkSync(entry.absPath);
      } catch { }
    }

    const token = crypto.randomBytes(8).toString("hex");
    const wavPath = path.join(tempDir, `preview_${token}.wav`);
    const targetSr = Math.max(16000, Math.min(44100, Number(sampleRate) || 22050));

    await new Promise((resolve, reject) => {
      execFile(
        ffmpegPath,
        [
          "-y",
          "-hide_banner",
          "-loglevel",
          "error",
          "-i",
          inputPath,
          "-vn",
          "-ac",
          "2",
          "-ar",
          String(targetSr),
          "-c:a",
          "pcm_s16le",
          wavPath,
        ],
        { cwd: binDir || undefined, timeout: 120000, windowsHide: true },
        (err, _stdout, stderr) => {
          if (err) reject(new Error(stderr || err.message));
          else resolve();
        }
      );
    });

    const parsed = parseWavPeaksAndDuration(wavPath, 4000);
    tempAudioTokens.set(token, { absPath: wavPath });

    return {
      ok: true,
      wavUrl: `${serverBaseUrl}/local-temp/${token}.wav`,
      duration: parsed.duration,
      sampleRate: parsed.sampleRate,
      peaks: parsed.peaks,
    };
  } catch (err) {
    appendLog("ERROR", `extract-media-audio failed: ${err?.message || err}`);
    return { ok: false, reason: err?.message || String(err) };
  }
});

ipcMain.handle("abort-native-export", async () => {
  exportAbortRequested = true;
  if (activeExportChild) {
    try {
      activeExportChild.kill("SIGKILL");
    } catch { }
    activeExportChild = null;
  }
  return true;
});

ipcMain.handle("export-native-mp4", async (_event, payload) => {
  const { ffmpegPath, binDir, available } = resolveNativeBinPaths();
  if (!available || !ffmpegPath) {
    throw new Error("Native FFmpeg binary missing");
  }

  const {
    inputPath,
    dubbedWavBytes,
    chunkSpecs = [],
    singlePassFilterComplex = "",
    singlePassOutLabel = "v_fr",
    presetMaxRateMbps = 14,
    presetLabel = "Video",
    overlayAssets = [],
    mixOriginal = false,
    originalVolume = 0.12,
    videoEncoder = "auto",
    gpuMode = "auto",
    exportQuality = "fast",
    cpuThreads = 0,
    expectedDurationSec = 10,
    defaultFilename = "dubbed_video.mp4",
  } = payload || {};

  if (!inputPath || !fs.existsSync(inputPath)) {
    throw new Error("Original video disk path unavailable");
  }

  const win = BrowserWindow.getFocusedWindow() || mainWindow;
  const { canceled, filePath: outputSavePath } = await dialog.showSaveDialog(win, {
    title: "Save Dubbed Video (.mp4)",
    defaultPath: defaultFilename,
    filters: [
      { name: "MP4 Video", extensions: ["mp4"] },
      { name: "All Files", extensions: ["*"] },
    ],
  });

  if (canceled || !outputSavePath) {
    return { ok: true, canceled: true };
  }

  exportAbortRequested = false;
  const workingEncoders = await getWorkingVideoEncoders();
  let chosenEncoder = "libx264";
  if (videoEncoder !== "auto" && workingEncoders.includes(videoEncoder)) {
    chosenEncoder = videoEncoder;
  } else if (gpuMode !== "cpu") {
    const order =
      gpuMode === "low-power"
        ? ["h264_qsv", "h264_amf", "h264_nvenc", "libx264"]
        : ["h264_nvenc", "h264_qsv", "h264_amf", "libx264"];
    chosenEncoder = order.find((e) => workingEncoders.includes(e)) || "libx264";
  }

  const sendProgress = (percent, stage) => {
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.webContents.send("native-export-progress", {
        percent,
        stage,
        encoder: chosenEncoder,
      });
    }
  };

  const workDir = path.join(
    app.getPath("temp"),
    `dubstudio-export-${Date.now()}-${crypto.randomBytes(3).toString("hex")}`
  );
  fs.mkdirSync(workDir, { recursive: true });

  const dubbedWavPath = path.join(workDir, "dubbed.wav");
  fs.writeFileSync(dubbedWavPath, Buffer.from(dubbedWavBytes));

  // Write rasterized transparent PNG text overlay assets to temp dir
  const overlayPaths = [];
  if (Array.isArray(overlayAssets)) {
    for (let i = 0; i < overlayAssets.length; i++) {
      const ov = overlayAssets[i];
      if (ov && ov.pngBytes) {
        const ovPath = path.join(workDir, `overlay_${i}.png`);
        fs.writeFileSync(ovPath, Buffer.from(ov.pngBytes));
        overlayPaths.push(ovPath);
      } else {
        overlayPaths.push(null);
      }
    }
  }

  try {
    const hasTimelineEdits = Array.isArray(chunkSpecs) && chunkSpecs.length > 0;
    const threadArgs =
      typeof cpuThreads === "number" && cpuThreads > 0 ? ["-threads", String(cpuThreads)] : [];

    if (hasTimelineEdits) {
      const listLines = [];

      for (let i = 0; i < chunkSpecs.length; i++) {
        if (exportAbortRequested) throw new Error("Export cancelled by user");
        const ch = chunkSpecs[i];
        const chunkOut = path.join(workDir, `chunk_${i}.mp4`);
        listLines.push(`file 'chunk_${i}.mp4'`);

        const pctPerChunk = 76 / Math.max(1, chunkSpecs.length);
        const startPct = Math.round(12 + i * pctPerChunk);
        const label =
          ch.kind === "freeze"
            ? "Freeze+Zoom"
            : ch.kind === "speed"
              ? `Speed-Up ${Number(ch.speedFactor || 1).toFixed(2)}x`
              : "Segment";
        sendProgress(startPct, `Native GPU/CPU (${chosenEncoder}) · ${label} (${i + 1}/${chunkSpecs.length})...`);

        const buildArgs = (enc) => {
          const a = ["-y", "-hide_banner", "-loglevel", "info", ...threadArgs];
          const preSeek = Math.max(0, Number(ch.sourceStart || 0) - 2.0);
          if (preSeek > 0.5) {
            a.push("-copyts", "-start_at_zero", "-ss", preSeek.toFixed(3));
          }
          a.push("-i", inputPath);
          if (Array.isArray(ch.overlayIndices)) {
            for (const ovIdx of ch.overlayIndices) {
              if (overlayPaths[ovIdx]) {
                a.push("-i", overlayPaths[ovIdx]);
              }
            }
          }
          if (ch.filterComplex) {
            a.push("-filter_complex", ch.filterComplex, "-map", `[${ch.outLabel || "v_fz"}]`);
          } else if (ch.vf) {
            a.push("-vf", ch.vf);
          }
          a.push(
            ...buildEncoderArgs(enc, exportQuality, cpuThreads, presetMaxRateMbps),
            "-pix_fmt",
            "yuv420p",
            "-color_primaries",
            "bt709",
            "-color_trc",
            "bt709",
            "-colorspace",
            "bt709",
            "-video_track_timescale",
            "90000",
            "-an",
            chunkOut
          );
          return a;
        };

        const runChunk = async (enc) => {
          await runProcessWithProgress(ffmpegPath, buildArgs(enc), binDir, (line) => {
            const tSec = parseFfmpegTimeSec(line);
            if (tSec !== null && ch.realizedDuration > 0) {
              const frac = Math.min(1, tSec / ch.realizedDuration);
              const pct = Math.min(90, Math.round(startPct + frac * pctPerChunk));
              sendProgress(pct, `${enc} · ${label} (${i + 1}/${chunkSpecs.length})`);
            }
          });
        };

        try {
          await runChunk(chosenEncoder);
        } catch (err) {
          if (!exportAbortRequested && chosenEncoder !== "libx264") {
            appendLog("WARN", `Encoder ${chosenEncoder} failed chunk ${i}, falling back to libx264: ${err.message}`);
            chosenEncoder = "libx264";
            await runChunk("libx264");
          } else {
            throw err;
          }
        }
      }

      const concatListPath = path.join(workDir, "concat_list.txt");
      fs.writeFileSync(concatListPath, listLines.join("\n") + "\n", "utf8");
      sendProgress(92, "Finalizing lossless video concat + AAC audio mux...");

      const muxArgs = mixOriginal
        ? [
          "-y",
          "-hide_banner",
          "-f",
          "concat",
          "-safe",
          "0",
          "-i",
          concatListPath,
          "-i",
          dubbedWavPath,
          "-i",
          inputPath,
          "-filter_complex",
          `[2:a]volume=${Math.max(0, Math.min(1, originalVolume)).toFixed(2)}[orig];[orig][1:a]amix=inputs=2:duration=longest:normalize=0[aout]`,
          "-map",
          "0:v:0",
          "-map",
          "[aout]",
          "-c:v",
          "copy",
          "-c:a",
          "aac",
          "-b:a",
          "192k",
          "-ar",
          "48000",
          "-ac",
          "2",
          "-shortest",
          "-movflags",
          "+faststart",
          outputSavePath,
        ]
        : [
          "-y",
          "-hide_banner",
          "-f",
          "concat",
          "-safe",
          "0",
          "-i",
          concatListPath,
          "-i",
          dubbedWavPath,
          "-map",
          "0:v:0",
          "-map",
          "1:a:0",
          "-c:v",
          "copy",
          "-c:a",
          "aac",
          "-b:a",
          "192k",
          "-ar",
          "48000",
          "-ac",
          "2",
          "-shortest",
          "-movflags",
          "+faststart",
          outputSavePath,
        ];

      await runProcessWithProgress(ffmpegPath, muxArgs, binDir);
    } else if (singlePassFilterComplex) {
      // Re-encode single pass with social framing, crop/zoom, and/or PNG text overlays
      sendProgress(18, `Native ${chosenEncoder} · ${presetLabel} (${overlayPaths.length} text layers)...`);
      const vol = Math.max(0, Math.min(1, originalVolume)).toFixed(2);
      const fullFilterComplex = mixOriginal
        ? `${singlePassFilterComplex};[0:a]volume=${vol}[orig];[orig][1:a]amix=inputs=2:duration=longest:normalize=0[aout]`
        : singlePassFilterComplex;

      const buildSinglePassArgs = (enc) => {
        const a = [
          "-y",
          "-hide_banner",
          "-loglevel",
          "info",
          ...threadArgs,
          "-i",
          inputPath,
          "-i",
          dubbedWavPath,
        ];
        for (const ovPath of overlayPaths) {
          if (ovPath) a.push("-i", ovPath);
        }
        a.push(
          "-filter_complex",
          fullFilterComplex,
          "-map",
          `[${singlePassOutLabel}]`,
          "-map",
          mixOriginal ? "[aout]" : "1:a:0",
          ...buildEncoderArgs(enc, exportQuality, cpuThreads, presetMaxRateMbps),
          "-pix_fmt",
          "yuv420p",
          "-color_primaries",
          "bt709",
          "-color_trc",
          "bt709",
          "-colorspace",
          "bt709",
          "-c:a",
          "aac",
          "-b:a",
          "192k",
          "-ar",
          "48000",
          "-ac",
          "2",
          "-shortest",
          "-movflags",
          "+faststart",
          outputSavePath
        );
        return a;
      };

      const runSinglePass = async (enc) => {
        await runProcessWithProgress(ffmpegPath, buildSinglePassArgs(enc), binDir, (line) => {
          const tSec = parseFfmpegTimeSec(line);
          if (tSec !== null && expectedDurationSec > 0) {
            const pct = Math.min(98, Math.max(18, Math.round(18 + (tSec / expectedDurationSec) * 80)));
            sendProgress(pct, `${enc} · ${presetLabel} (${pct}%)`);
          }
        });
      };

      try {
        await runSinglePass(chosenEncoder);
      } catch (err) {
        if (!exportAbortRequested && chosenEncoder !== "libx264") {
          appendLog("WARN", `Encoder ${chosenEncoder} failed single pass, falling back to libx264: ${err.message}`);
          chosenEncoder = "libx264";
          await runSinglePass("libx264");
        } else {
          throw err;
        }
      }
    } else {
      sendProgress(20, "Native direct stream copy (-c:v copy) + AAC audio mux...");
      const vol = Math.max(0, Math.min(1, originalVolume)).toFixed(2);
      const directArgs = mixOriginal
        ? [
          "-y",
          "-hide_banner",
          ...threadArgs,
          "-i",
          inputPath,
          "-i",
          dubbedWavPath,
          "-filter_complex",
          `[0:a]volume=${vol}[orig];[orig][1:a]amix=inputs=2:duration=longest:normalize=0[aout]`,
          "-map",
          "0:v:0",
          "-map",
          "[aout]",
          "-c:v",
          "copy",
          "-c:a",
          "aac",
          "-b:a",
          "192k",
          "-ar",
          "48000",
          "-ac",
          "2",
          "-shortest",
          "-movflags",
          "+faststart",
          outputSavePath,
        ]
        : [
          "-y",
          "-hide_banner",
          ...threadArgs,
          "-i",
          inputPath,
          "-i",
          dubbedWavPath,
          "-map",
          "0:v:0",
          "-map",
          "1:a:0",
          "-c:v",
          "copy",
          "-c:a",
          "aac",
          "-b:a",
          "192k",
          "-ar",
          "48000",
          "-ac",
          "2",
          "-shortest",
          "-movflags",
          "+faststart",
          outputSavePath,
        ];

      await runProcessWithProgress(ffmpegPath, directArgs, binDir, (line) => {
        const tSec = parseFfmpegTimeSec(line);
        if (tSec !== null && expectedDurationSec > 0) {
          const pct = Math.min(98, Math.max(20, Math.round(20 + (tSec / expectedDurationSec) * 78)));
          sendProgress(pct, `Native fast stream copy (${pct}%)...`);
        }
      });
    }

    sendProgress(100, "Export saved directly to disk!");
    return { ok: true, canceled: false, filePath: outputSavePath, encoder: chosenEncoder };
  } finally {
    try {
      fs.rmSync(workDir, { recursive: true, force: true });
    } catch { }
  }
});

// Native Windows file save handler (zero-overhead Uint8Array binary OR base64 fallback)
ipcMain.handle("save-file", async (_event, { filename, mimeType, base64Data, binaryData }) => {
  const win = BrowserWindow.getFocusedWindow() || mainWindow;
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

  const buffer = binaryData
    ? Buffer.from(binaryData)
    : Buffer.from(base64Data, "base64");
  await fs.promises.writeFile(filePath, buffer);
  return true;
});

ipcMain.handle("show-item-in-folder", (_event, fullPath) => {
  shell.showItemInFolder(fullPath);
});

app.on("child-process-gone", (_event, details) => {
  appendLog("WARN", `Child process gone: type=${details.type} reason=${details.reason}`);
});

app.whenReady().then(() => {
  void createWindow();

  app.on("activate", () => {
    if (BrowserWindow.getAllWindows().length === 0) void createWindow();
  });
});

app.on("will-quit", () => {
  if (activeExportChild) {
    try {
      activeExportChild.kill("SIGKILL");
    } catch { }
    activeExportChild = null;
  }
  for (const [, entry] of tempAudioTokens.entries()) {
    try {
      if (fs.existsSync(entry.absPath)) fs.unlinkSync(entry.absPath);
    } catch { }
  }
  tempAudioTokens.clear();
  if (localServer) {
    localServer.close();
    localServer = null;
  }
});

app.on("window-all-closed", () => {
  if (process.platform !== "darwin") app.quit();
});
