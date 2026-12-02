# 🎙️ DubStudio — 100% Offline AI Video & Audio Dubbing Studio
### *100% Local, Private, Hardware-Accelerated AI Dubbing for Windows PC & Web*

[![Next.js 15](https://img.shields.io/badge/Next.js-15.5-black?style=for-the-badge&logo=next.js)](https://nextjs.org/)
[![React 19](https://img.shields.io/badge/React-19.3-blue?style=for-the-badge&logo=react)](https://react.dev/)
[![TypeScript](https://img.shields.io/badge/TypeScript-5.9-3178C6?style=for-the-badge&logo=typescript)](https://www.typescriptlang.org/)
[![WebGPU](https://img.shields.io/badge/Hardware_Accel-WebGPU-green?style=for-the-badge)](https://developer.mozilla.org/en-US/docs/Web/API/WebGPU_API)
[![Windows](https://img.shields.io/badge/Platform-Windows_PC-0078D4?style=for-the-badge&logo=windows)](https://github.com/Malaviya24/SRT-to-Audio-Gen-TTS-/releases/tag/latest-windows)
[![Open Source](https://img.shields.io/badge/License-MIT-purple?style=for-the-badge)](./LICENSE)

---

## 🌟 Overview

**DubStudio** is an open-source, 100% local AI Dubbing Studio that synthesizes, synchronizes, edits, and muxes localized voice tracks and UVR background stems onto video and audio files directly on your PC.

Unlike cloud-based dubbing services that upload your videos and charge recurring fees, **DubStudio Desktop runs completely offline** with **bundled Supertonic 3 ONNX weights**, **dual-GPU WebGPU / multi-core CPU inference**, isolated background audio DSP workers, and **native Windows `ffmpeg.exe` hardware export (`NVENC` / `QSV` / `AMF` / `x264`)**.

---

## 💡 Why DubStudio

| Challenge in Traditional Dubbing | How DubStudio Solves It |
|---|---|
| **High Subscription Costs** (Cloud dubbing costs \$20–\$150+/mo) | **100% Free & Open Source**: Unlimited offline dubbing with zero subscriptions or API keys. |
| **Internet & Privacy Limits** | **100% Offline PC App**: Install once (~915 MB) with AI voice models & native FFmpeg bundled inside — works offline with zero downloads inside the app. |
| **Dual-GPU & CPU Underutilization / UI Lag** | **Dedicated Worker Isolation & Hardware Controls**: Separate AI GPU/CPU worker, Audio DSP worker, and Native FFmpeg child process + automatic & manual dual-GPU power switching and CPU thread limits. |
| **Large Video Crashes (OOM)** | **Disk-Streamed Extraction & Native Export**: Streams audio/waveform peaks and H.264/AAC MP4 exports directly from disk via native `ffmpeg.exe`, bypassing Chromium's 2 GB WASM memory ceiling. |
| **Timing & Background Music Mismatches** | **Auto-Sync & UVR BGM Engine**: Auto-fits TTS speaking speed, compresses short video scenes (WSOLA pitch-preserved), freezes+zooms overrun pauses, and cross-correlation aligns UVR stems with auto-ducking. |

---

## ⚡ Key Features

### 🧠 1. 100% Offline Neural Supertonic 3 ONNX TTS Engine
- **Zero Internet Required on PC**: The Windows installer bundles `open-world-group/Supertonic-3-ONNX` (`FP16`, `FP32`, tokenizer/configs, and all 10 voices `M1–M5`, `F1–F5`) locally inside `resources/models/` (plus persistent overrides in `%APPDATA%\DubStudio\models`).
- **Automatic Power-Compared Dual-GPU + Manual Selection**: Probes integrated (e.g., Intel UHD) and discrete/external (e.g., NVIDIA RTX/GTX) WebGPU adapters by capability (`shader-f16`, buffer limits, workgroup parallelism) — runs on your strongest GPU automatically or lets you manually switch between **Auto**, **External GPU**, **Integrated GPU**, and **CPU Multi-Thread** with automatic WebGPU-to-CPU crash recovery.
- **Voice Samples & Per-Line Control**: Audition all 10 voices (`M1–M5`, `F1–F5`) and customize speaking speed and inference steps per line.

### 🖥️ 2. PC Hardware & Spec Control Center
- **CPU Thread Allocation**: Configure thread counts (`Auto / 2..All Cores`) shared cleanly between ONNX CPU workers and native `ffmpeg.exe`.
- **Native Hardware Video Encoders**: Detects working PC video encoders (`NVIDIA NVENC h264_nvenc`, `Intel QSV h264_qsv`, `AMD AMF h264_amf`, or `CPU libx264`) and lets you pick your encoder and speed profile (`Fast`, `Balanced`, `Quality`).
- **Crash Resilience**: Electron process recovery (`render-process-gone` / `child-process-gone` logging), React `AppErrorBoundary`, and cancelable exports.

### 🎵 3. UVR Background Audio (Music & SFX) Timeline Sync
- **Automatic Acoustic Matching**: Upload your externally UVR-separated no-vocal stem via **`BG Audio (UVR)`**; aligns cleanly via normalized cross-correlation + `5 ms` fine offset nudging.
- **WSOLA Time-Stretch + Ambient Freeze Bridge**: Keeps music at original pitch during Speed-Ups, smoothly loops ambient beds across Freeze+Zoom holds, subtracts loud BGM during speech detection, and auto-ducks under spoken TTS or pre-dubbed dialogue.

### ⏱️ 4. Smart Auto-Sync & Cross-Segment Script Editor
- **Frame-Locked Sync**: Automatically fits overrunning lines or distributes freezes cleanly on detected vocal pauses with zero frame drift (`30 fps` exact chunk lock).
- **Live Script Rebalancing**: Modify Hindi/translated lines inline, push/pull sentences across adjacent segments, adjust per-segment video speed (`0.50x–3.50x`), and export edited subtitles.

### 📦 5. Multi-Format Export (`.wav`, `.mp4`, `.srt`)
- **Synced Audio (`.wav`)**: Pure `Float32Array` stereo WAV mix rendered in a background Audio DSP Web Worker (`44.1 / 48 kHz`) with soft peak limiting.
- **Native Desktop Video (`.mp4`)**: Streams video directly from disk via bundled `ffmpeg.exe` using GPU hardware encoding (`NVENC`/`QSV`/`AMF`) or multi-core `libx264` (`FFmpeg.wasm` retained only for browser fallback).
- **Edited Script (`.srt`)**: Export your tuned localized subtitles cleanly.

---

## 🚀 Platforms & Download

### 💻 1. Windows PC Desktop App (Recommended — 100% Offline)
- **Download Latest Installer**: [DubStudio Windows PC (Latest Release)](https://github.com/Malaviya24/SRT-to-Audio-Gen-TTS-/releases/latest)
  - **`DubStudio.Setup.<version>.exe` (Recommended)**: Full Windows installer (~915 MB) with AI voice weights + native FFmpeg pre-bundled offline and fast `<1s` launch.
  - **`DubStudio.<version>.exe` (Portable)**: Standalone executable (~915 MB, unpacks to temp on startup).

### 🌐 2. Web Application (Browser)
- **Live URL**: [https://ai-dubbing-six.vercel.app/](https://ai-dubbing-six.vercel.app/) *(caches model in browser `CacheStorage` and uses WebGPU/WASM).*

---

## 🛠️ Step-by-Step Workflow Guide

```mermaid
flowchart LR
    A[Launch DubStudio Offline] --> B[Upload Video / Audio + Translated .srt]
    B --> C[Optional: Add UVR BG Stem & Pick GPU/CPU Specs]
    C --> D[Generate & Auto-Sync TTS]
    D --> E[Live Preview, Rebalance Script & Tune Mix]
    E --> F[Export Native .MP4 / .WAV / .SRT]
```

1. **Launch Studio**: On Windows PC, Supertonic 3 loads automatically from disk in ~1 second with zero internet needed.
2. **Upload Media**: Load your `.mp4`, `.mkv`, `.mov`, `.webm`, or audio track via **Media** (Electron extracts compact waveform peaks directly from disk).
3. **Optional UVR Stem & Hardware Tuning**: Load **`BG Audio (UVR)`** if needed, and optionally customize your GPU, CPU threads, or NVENC/QSV/AMF encoder in the top-bar **GPU / Compute** menu.
4. **Generate & Auto-Sync**: Upload **Translated `.srt`**, click **Generate All TTS →**, and fine-tune Freeze+Zoom, Speed-Up, or Hindi script text.
5. **Export**: Click **Export** to save `.mp4`, `.wav`, or `.srt` natively to disk.

---

## 💻 Local Development & Building Windows Installer

### Prerequisites
- [Node.js](https://nodejs.org/) v20+ or v22+
- [Git](https://git-scm.com/)

### 1. Clone & Install
```bash
git clone https://github.com/Malaviya24/SRT-to-Audio-Gen-TTS-.git
cd SRT-to-Audio-Gen-TTS-
npm install --legacy-peer-deps
```

### 2. Run Development Server (Web)
```bash
npm run dev
```

### 3. Build 100% Offline Windows PC Installer (`.exe`)
```bash
npm run build:windows
# Downloads/caches Windows FFmpeg + Supertonic-3-ONNX into native-bin/ and bundled-models/,
# builds static Next.js export (ELECTRON_BUILD=1), and packages NSIS + Portable binaries into dist-electron/.
```
*(Set `SKIP_OFFLINE_STAGE=1` to skip asset downloads during local UI-only packaging tests.)*

---

## 🏗️ Technical Architecture

- **Frontend**: [Next.js 15](https://nextjs.org/) Static Export, [React 19](https://react.dev/), [TypeScript](https://www.typescriptlang.org/), [Tailwind CSS v4](https://tailwindcss.com/)
- **Offline AI TTS**: [`@huggingface/transformers`](https://huggingface.co/docs/transformers.js) + `onnxruntime-web` (`WebGPU FP16/FP32` + multi-threaded `WASM` in `src/workers/tts.worker.ts`)
- **Off-Thread Audio DSP**: Pure `Float32Array` WSOLA time-stretching, normalized UVR cross-correlation, dual-stem VAD, and stereo WAV encoder in `src/workers/audioDsp.worker.ts` + [WaveSurfer.js](https://wavesurfer.xyz/) v8 (`MediaElement` peaks mode on PC)
- **Native Desktop Engine**: [Electron](https://www.electronjs.org/) v33 (`electron/main.js`, Range-capable static/model server, `webUtils.getPathForFile`, bundled `ffmpeg.exe` / `ffprobe.exe` supporting `h264_nvenc`, `h264_qsv`, `h264_amf`, `libx264`)
- **Browser Fallback Muxing**: [`@ffmpeg/ffmpeg`](https://ffmpegwasm.netlify.app/) v0.12 (Web builds only)

---

## 🔍 SEO & Discovery Keywords

`ai video dubbing` · `offline windows ai dubbing software` · `open source video dubbing studio` · `supertonic 3 onnx tts` · `free offline ai voice generator` · `nvenc video dubbing export` · `dual gpu webgpu tts` · `srt to audio converter` · `uvr background music sync` · `freeze zoom video sync` · `electron video dubbing app` · `elevenlabs open source alternative`

---

## 📄 License

This project is licensed under the **MIT License**. You are free to use, modify, and distribute this software for personal and commercial projects.

---

<p align="center">
  <b>Built with ❤️ by <a href="https://github.com/Malaviya24">Dhruv Malaviya</a></b><br>
  <i>Empowering creators worldwide with private, offline, hardware-accelerated AI media localization.</i>
</p>
