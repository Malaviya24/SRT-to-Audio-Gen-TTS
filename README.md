# 🎙 DubStudio — Browser-Only AI Video & Audio Dubbing Studio

A **100% client-side** video & audio dubbing studio built with **Next.js 15 (App Router)**, **TypeScript**, **Tailwind CSS**, **Supertonic 3 ONNX** (`@huggingface/transformers`), **WaveSurfer.js**, and **FFmpeg.wasm** — deployable on **Vercel's free tier** with **zero backend server**.

## ✨ Key Features

- **100% Client-Side & Private:** Media files, `.srt` subtitles, TTS synthesis, and video/audio rendering all run locally inside your browser.
- **Supertonic 3 ONNX TTS with Browser Cache:**
  - Never auto-downloads on page load — prompts first with a **Download & Cache Model** screen showing live **Downloaded MB**, **Remaining MB**, **ETA**, and **Download Speed (`MB/s`)**.
  - Cached persistently in the browser's `CacheStorage` (`transformers-cache`) so repeat visits load offline/from cache.
  - Hardware-accelerated via **WebGPU (`fp16`)** with automatic **WASM (`fp32`)** CPU fallback.
- **Voice Samples Explorer:** Audition all 10 voices (`M1–M5`, `F1–F5`) using the exact same sample text in your chosen language, pick a header default voice, or override voice & speed per segment.
- **Dual `.srt` Support & Validation:**
  - Upload **Translated `.srt`** (UTF-8 / BOM / Devanagari & Hinglish safe) and optional **Original `.srt`**.
  - Automatic mismatch detection (empty/invalid files, segment count mismatch, timestamp drift warnings, and one-click **Snap** to original timestamps).
- **Interactive Waveform Timeline (`wavesurfer.js`):** Numbered subtitle regions, overrun highlighting, edge dragging to adjust start/end times, and zoom/fit controls.
- **Live Video & Single-Line Headphones Preview:**
  - Click **Headphones** on any row to synthesize & preview just that line synced with the video at its exact timestamps.
  - Click/drag the video progress bar to scrub frames, duck or stop/play original audio, and toggle Large/Compact video sizes.
- **Smart Sync — Auto-Fit Speed & Freeze+Zoom Video:**
  - **Auto-Fit Speed:** Adjusts speech speed (`0.85×–1.35×`) for overrunning segments.
  - **Freeze+Zoom Video:** Pauses the video frame with a smooth `1.0× → 1.08×` zoom-in so overrunning narration finishes cleanly before the next segment starts (accounting for silent gaps so no extra blank space is introduced).
  - Supports **Auto Freeze+Zoom All**, **Manual Freeze+Zoom** points inside any segment, and adding freeze points directly from the video preview playhead.
- **Dual Export Pipeline:**
  - **Synced Audio (`.wav`)** via `OfflineAudioContext` (44.1 kHz 16-bit PCM).
  - **Dubbed Video (`.mp4`)** via `FFmpeg.wasm` (`-c:v copy` when no freeze points are active, or `tpad` + zoom filter rendering when Freeze+Zoom points are enabled).

## 🚀 Local Development

```bash
# 1. Install dependencies (automatically copies @ffmpeg/core files to public/ffmpeg/)
npm install

# 2. Start the development server
npm run dev
```

Open [http://localhost:3000](http://localhost:3000) in Chrome/Edge (recommended for WebGPU + `SharedArrayBuffer`).

## ▲ Deploying to Vercel

This project includes both [`vercel.json`](./vercel.json) and [`next.config.ts`](./next.config.ts) preconfigured with Cross-Origin Isolation headers (`Cross-Origin-Opener-Policy: same-origin` and `Cross-Origin-Embedder-Policy: credentialless`), which are required for `SharedArrayBuffer` (`FFmpeg.wasm` & multi-threaded `onnxruntime-web`) while still allowing Hugging Face CDN model downloads.

1. Push this repository to GitHub.
2. Import the repo in [Vercel](https://vercel.com/new) (Framework Preset: **Next.js**).
3. Deploy — `postinstall` automatically populates `public/ffmpeg/ffmpeg-core.js` and `public/ffmpeg/ffmpeg-core.wasm` during build.

## 📱 Android APK (All Android Devices)

This project includes a native **Capacitor Android** app (`android/`) configured for Android 7.0+ (API 24+) with:
- Full offline-capable WebView bundle (`out/`), `COOP`/`COEP` headers for `SharedArrayBuffer`, `largeHeap="true"`, hardware acceleration, and native `Downloads/` saving for `.wav` and `.mp4` exports.
- Automated **GitHub Actions** APK builder ([`.github/workflows/build-apk.yml`](./.github/workflows/build-apk.yml)) — **no Android Studio required on your PC**.

### Download Ready-to-Install APK from GitHub
1. Open the **Actions** tab or **Releases (`latest-apk`)** in https://github.com/Malaviya24/SRT-to-Audio-Gen-TTS-.
2. Download **`DubStudio-debug.apk`** and install it on any Android phone/tablet.

### Build APK Locally (Optional)
```bash
npm install
npm run build:android
cd android && ./gradlew assembleDebug
# APK output: android/app/build/outputs/apk/debug/app-debug.apk
```

## 🧱 Tech Stack

- **Framework:** Next.js 15 (App Router), React 19, TypeScript, Tailwind CSS v4, `lucide-react`
- **TTS Engine:** `@huggingface/transformers` + `onnxruntime-web` (`open-world-group/Supertonic-3-ONNX`)
- **Waveform:** `wavesurfer.js` + Regions plugin
- **Audio / Video Export:** Web Audio API (`OfflineAudioContext`) + `@ffmpeg/ffmpeg` / `@ffmpeg/core`
