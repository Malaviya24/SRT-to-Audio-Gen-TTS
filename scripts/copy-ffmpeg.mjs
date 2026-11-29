import fs from "node:fs";
import path from "node:path";

const root = process.cwd();
const destDir = path.join(root, "public", "ffmpeg");

const candidates = [
  path.join(root, "node_modules", "@ffmpeg", "core", "dist", "umd"),
  path.join(root, "node_modules", "@ffmpeg", "core", "dist", "esm"),
];

const sourceDir = candidates.find((dir) => fs.existsSync(dir));

if (!sourceDir) {
  console.warn("[copy-ffmpeg] @ffmpeg/core dist directory not found; skipping copy.");
  process.exit(0);
}

fs.mkdirSync(destDir, { recursive: true });

for (const file of ["ffmpeg-core.js", "ffmpeg-core.wasm", "ffmpeg-core.worker.js"]) {
  const src = path.join(sourceDir, file);
  const dst = path.join(destDir, file);
  if (fs.existsSync(src)) {
    fs.copyFileSync(src, dst);
    console.log(`[copy-ffmpeg] Copied ${file} -> public/ffmpeg/${file}`);
  }
}
