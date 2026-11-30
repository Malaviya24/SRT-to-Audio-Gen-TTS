import { execFileSync } from "child_process";
import fs from "fs";
import path from "path";

const FFMPEG_URLS = [
  "https://github.com/FFmpeg-Builds/FFmpeg-Builds/releases/download/latest/ffmpeg-n8.1-latest-win64-gpl-shared-8.1.zip",
  "https://github.com/FFmpeg-Builds/FFmpeg-Builds/releases/download/latest/ffmpeg-master-latest-win64-gpl-shared.zip",
];

const MODEL_ID = "open-world-group/Supertonic-3-ONNX";
const MODEL_FILES = [
  { file: "config.json", minBytes: 100 },
  { file: "manifest.json", minBytes: 500 },
  { file: "tokenizer.json", minBytes: 50_000 },
  { file: "tokenizer_config.json", minBytes: 50 },
  { file: "onnx/text_encoder.onnx", minBytes: 30_000_000 },
  { file: "onnx/text_encoder_fp16.onnx", minBytes: 15_000_000 },
  { file: "onnx/voice_decoder.onnx", minBytes: 80_000_000 },
  { file: "onnx/voice_decoder_fp16.onnx", minBytes: 40_000_000 },
  { file: "onnx/latent_denoiser.onnx", minBytes: 200_000_000 },
  { file: "onnx/latent_denoiser_fp16.onnx", minBytes: 100_000_000 },
  ...["F1", "F2", "F3", "F4", "F5", "M1", "M2", "M3", "M4", "M5"].map((v) => ({
    file: `voices/${v}.bin`,
    minBytes: 40_000,
  })),
];

async function downloadToFile(url, destPath, label) {
  fs.mkdirSync(path.dirname(destPath), { recursive: true });
  const tmpPath = `${destPath}.part`;

  const res = await fetch(url, { redirect: "follow" });
  if (!res.ok || !res.body) {
    throw new Error(`HTTP ${res.status} downloading ${url}`);
  }

  const totalBytes = Number(res.headers.get("content-length") || 0);
  const fileStream = fs.createWriteStream(tmpPath);
  const reader = res.body.getReader();

  let received = 0;
  let lastLogPct = -10;

  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (value && value.byteLength > 0) {
        if (!fileStream.write(value)) {
          await new Promise((resolve) => fileStream.once("drain", resolve));
        }
        received += value.byteLength;
        if (totalBytes > 0) {
          const pct = Math.floor((received / totalBytes) * 100);
          if (pct >= lastLogPct + 25) {
            lastLogPct = pct;
            console.log(`  [${label}] ${pct}% (${(received / 1048576).toFixed(1)} MB)`);
          }
        }
      }
    }
    await new Promise((resolve, reject) => {
      fileStream.end((err) => (err ? reject(err) : resolve()));
    });
    fs.renameSync(tmpPath, destPath);
  } catch (err) {
    fileStream.destroy();
    try {
      if (fs.existsSync(tmpPath)) fs.unlinkSync(tmpPath);
    } catch {}
    throw err;
  }
}

async function stageNativeFfmpeg() {
  const binDir = path.resolve("native-bin/win32-x64");
  const ffmpegExe = path.join(binDir, "ffmpeg.exe");
  const ffprobeExe = path.join(binDir, "ffprobe.exe");

  if (fs.existsSync(ffmpegExe) && fs.existsSync(ffprobeExe)) {
    console.log("✓ Native Windows FFmpeg already staged at native-bin/win32-x64/");
    return;
  }

  console.log("Staging native Windows x64 FFmpeg (with NVENC / QSV / AMF / libx264)...");
  const tempRoot = path.resolve("native-bin/_tmp_ffmpeg");
  fs.mkdirSync(tempRoot, { recursive: true });
  const zipPath = path.join(tempRoot, "ffmpeg.zip");

  let downloaded = false;
  let lastErr = null;
  for (const url of FFMPEG_URLS) {
    try {
      await downloadToFile(url, zipPath, "FFmpeg");
      downloaded = true;
      break;
    } catch (err) {
      lastErr = err;
    }
  }
  if (!downloaded) {
    throw lastErr || new Error("Failed downloading native Windows FFmpeg");
  }

  const extractDir = path.join(tempRoot, "extracted");
  fs.mkdirSync(extractDir, { recursive: true });
  if (process.platform === "win32") {
    try {
      execFileSync("tar", ["-xf", zipPath, "-C", extractDir], { stdio: "inherit" });
    } catch {
      const psScript = `Add-Type -AssemblyName System.IO.Compression.FileSystem; [System.IO.Compression.ZipFile]::ExtractToDirectory('${zipPath.replace(/'/g, "''")}', '${extractDir.replace(/'/g, "''")}')`;
      execFileSync("powershell", ["-NoProfile", "-Command", psScript], { stdio: "inherit" });
    }
  } else {
    execFileSync("unzip", ["-o", zipPath, "-d", extractDir], { stdio: "inherit" });
  }

  // Locate inner bin/ directory
  const walkFindBin = (dir) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        if (entry.name.toLowerCase() === "bin" && fs.existsSync(path.join(full, "ffmpeg.exe"))) {
          return full;
        }
        const nested = walkFindBin(full);
        if (nested) return nested;
      }
    }
    return null;
  };

  const innerBin = walkFindBin(extractDir);
  if (!innerBin) {
    throw new Error("Extracted FFmpeg archive did not contain bin/ffmpeg.exe");
  }

  fs.mkdirSync(binDir, { recursive: true });
  for (const entry of fs.readdirSync(innerBin)) {
    if (entry.toLowerCase() === "ffplay.exe") continue; // Skip ffplay to save space
    fs.copyFileSync(path.join(innerBin, entry), path.join(binDir, entry));
  }

  fs.rmSync(tempRoot, { recursive: true, force: true });
  console.log("✓ Staged native Windows FFmpeg in native-bin/win32-x64/");
}

async function stageOfflineModel() {
  const modelRoot = path.resolve("bundled-models", MODEL_ID);
  fs.mkdirSync(modelRoot, { recursive: true });

  console.log(`Staging 100% offline Supertonic 3 ONNX weights & voices (${MODEL_FILES.length} files)...`);
  for (let i = 0; i < MODEL_FILES.length; i++) {
    const { file, minBytes } = MODEL_FILES[i];
    const dest = path.join(modelRoot, file);
    if (fs.existsSync(dest) && fs.statSync(dest).size >= minBytes) {
      continue;
    }
    const url = `https://huggingface.co/${MODEL_ID}/resolve/main/${file}`;
    await downloadToFile(url, dest, `${i + 1}/${MODEL_FILES.length} ${file}`);
    const actualSize = fs.statSync(dest).size;
    if (actualSize < minBytes) {
      fs.unlinkSync(dest);
      throw new Error(`Downloaded ${file} looked truncated (${actualSize} bytes < ${minBytes})`);
    }
  }
  console.log("✓ Staged full offline Supertonic 3 model in bundled-models/");
}

async function main() {
  if (process.env.SKIP_OFFLINE_STAGE === "1") {
    console.log("SKIP_OFFLINE_STAGE=1 set; skipping offline asset download.");
    return;
  }
  await stageNativeFfmpeg();
  await stageOfflineModel();
}

main().catch((err) => {
  console.error("Offline runtime staging failed:", err);
  process.exit(1);
});
