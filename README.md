# 🎙️ DubStudio — Professional AI Video & Audio Dubbing Studio
### *100% Client-Side, Private, Offline-Capable AI Dubbing for Web, Android & Windows PC*

[![Next.js 15](https://img.shields.io/badge/Next.js-15.5-black?style=for-the-badge&logo=next.js)](https://nextjs.org/)
[![React 19](https://img.shields.io/badge/React-19.3-blue?style=for-the-badge&logo=react)](https://react.dev/)
[![TypeScript](https://img.shields.io/badge/TypeScript-5.9-3178C6?style=for-the-badge&logo=typescript)](https://www.typescriptlang.org/)
[![WebGPU](https://img.shields.io/badge/Hardware_Accel-WebGPU-green?style=for-the-badge)](https://developer.mozilla.org/en-US/docs/Web/API/WebGPU_API)
[![Android](https://img.shields.io/badge/Platform-Android_APK-3DDC84?style=for-the-badge&logo=android)](https://github.com/Malaviya24/SRT-to-Audio-Gen-TTS-/releases/tag/latest-apk)
[![Windows](https://img.shields.io/badge/Platform-Windows_PC-0078D4?style=for-the-badge&logo=windows)](https://github.com/Malaviya24/SRT-to-Audio-Gen-TTS-/releases/tag/latest-windows)
[![Open Source](https://img.shields.io/badge/License-MIT-purple?style=for-the-badge)](./LICENSE)

---

## 🌟 Overview

**DubStudio** is an open-source, full-featured AI Dubbing Studio that synthesizes, synchronizes, edits, and muxes localized voice tracks directly onto video and audio files. 

Unlike traditional cloud-based dubbing services that upload your media to third-party servers and charge steep subscription fees, **DubStudio runs 100% locally on your device** using **Supertonic 3 ONNX** via WebGPU / WASM, **WaveSurfer.js**, and in-browser **FFmpeg.wasm**.

Whether you are a **content creator, YouTuber, educational translator, filmmaker, or software developer**, DubStudio gives you studio-grade localization with **zero server costs, zero subscriptions, zero API keys, and absolute privacy**.

---

## 💡 Why We Need This (The Problem DubStudio Solves)

| Challenge in Traditional Dubbing | How DubStudio Solves It |
|---|---|
| **High Subscription Costs** (ElevenLabs, HeyGen, Rask cost \$20–\$150+/mo) | **100% Free & Open Source**: Unlimited dubbing with zero subscription or per-minute fees. |
| **Privacy & Data Leaks** (Videos uploaded to cloud servers) | **100% Client-Side**: Your media, transcripts, and audio never leave your device. Safe for NDAs and sensitive media. |
| **Audio/Video Timing Mismatches** (Translated sentences are longer or shorter than original video cuts) | **Dual Dynamic Sync Engines**: Automatically speeds up video on short segments, or freezes+zooms on overrun lines. |
| **Complex Desktop Workflows** (Exporting audio to Audacity, then re-importing to Premiere) | **All-in-One Studio**: Import SRT, generate neural speech, preview in real-time, adjust sync, and export final `.mp4` video in one place. |
| **Platform Lock-In** (Web-only or desktop-only tools) | **True Cross-Platform**: Run on the **Web** (Vercel), **Android APK**, or **Windows PC Desktop App**. |

---

## ⚡ Key Features

### 🧠 1. Neural Supertonic 3 ONNX TTS Engine
- **Direct Hardware Acceleration**: Runs at lightning speed on your GPU using **WebGPU (`fp16`)** with automatic multi-threaded **WASM (`fp32`)** CPU fallback.
- **Smart Model Download & Storage**: Only downloads upon user confirmation; displays real-time download speed (`MB/s`), progress percentage, and ETA.
- **Persistent Offline Cache**: Stores model weights inside the browser's `CacheStorage` (`transformers-cache`), allowing instant repeat launches without re-downloading.
- **Voice Samples Explorer**: Preview and test all 10 expressive natural voices (`M1–M5`, `F1–F5`) across multiple languages with single-click auditioning.

### ⏱️ 2. Dual Dynamic Timeline Sync Engines
- **⚡ Short-Segment Video Speed-Up**: When dubbed sentences are shorter than the video scene, DubStudio automatically compresses the video segment by the exact factor ($\text{available} / \text{actual}$), completely eliminating awkward dead silence.
- **⏸ Overrun Freeze+Zoom Hold**: When translated speech is longer than the visual window, DubStudio freezes on the speaker's final frame with a cinematic zoom (`1.0× → 1.08×`) until speech finishes, ensuring clean scene transitions.
- **Interactive Waveform Timeline**: Visual waveform rendered via `WaveSurfer.js` with draggable subtitle region boundaries, timing badges, and snap-to-original sync.

### 🎬 3. Live Studio Video Preview & Scrubbing
- **Real-Time 60 FPS Sync**: Live video playback dynamically adjusts playback speed during short segments and holds frame freezes during overrun segments.
- **Single-Line Headphones Preview**: Synthesize and audition any individual segment in isolation synced with video playback.
- **Original Audio Mixer**: Duck, mute, or blend original background video sound with your generated voice track.

### 📦 4. Dual Export Pipeline
- **Synced Audio (`.wav`)**: Stitches clean 44.1 kHz 16-bit PCM WAV tracks with sample-accurate cumulative offsets using `OfflineAudioContext`.
- **Rendered Video (`.mp4`)**: Automatically generates complex FFmpeg filtergraphs with video trimming, speed manipulation, and frame freeze-padding using `FFmpeg.wasm`.

---

## 🚀 Platforms & Download

DubStudio is available in three deployment modes:

### 🌐 1. Web Application (Browser)
Access the live web version on any WebGPU-capable browser (Google Chrome, Microsoft Edge, Brave, Opera):
- **Live URL**: [https://ai-dubbing-six.vercel.app/](https://ai-dubbing-six.vercel.app/)

### 📱 2. Android APK (Phones & Tablets)
Native Android application built with Capacitor for Android 7.0+ (API 24+):
- **Download Link**: [DubStudio-debug.apk (Latest Release)](https://github.com/Malaviya24/SRT-to-Audio-Gen-TTS-/releases/download/latest-apk/DubStudio-debug.apk)
- **Features**: Offline model execution, native `Downloads/` directory export, zero external permissions.

### 💻 3. Windows PC Desktop Application (.exe)
Native Windows desktop application built with Electron:
- **Download Link**: [DubStudio Windows App (Latest Release)](https://github.com/Malaviya24/SRT-to-Audio-Gen-TTS-/releases/tag/latest-windows)
  - **`DubStudio-Setup-*.exe`**: Full Windows Installer with desktop and start menu shortcuts.
  - **`DubStudio-*.exe (Portable)`**: Single standalone executable — runs directly without installation.
- **Features**: Native Windows "Save As..." dialog, DirectX 12 WebGPU acceleration, sandbox isolation.

---

## 🛠️ Step-by-Step Workflow Guide

```mermaid
flowchart LR
    A[Upload Video / Audio] --> B[Upload Translated .srt]
    B --> C[Download Supertonic 3]
    C --> D[Generate All TTS]
    D --> E{Check Timing}
    E -- Audio is Short --> F[⚡ Auto Speed-Up Video]
    E -- Audio Overruns --> G[⏸ Auto Freeze+Zoom]
    F --> H[Live Preview & Tweak]
    G --> H
    H --> I[Export .WAV / .MP4]
```

1. **Upload Media**: Drag and drop your original `.mp4`, `.mkv`, `.webm`, or `.wav` file into the top bar.
2. **Import Subtitles**: Upload your **Translated `.srt`** (and optionally the **Original `.srt`** for timestamp drift validation).
3. **Download Model**: Click **Download Model ↓** once to initialize Supertonic 3 in your browser cache.
4. **Generate Voice**: Click **Generate All TTS →** to batch-synthesize all dialogue lines with natural voice modulation.
5. **Auto-Sync Timeline**:
   - Click **⚡ Auto Speed-Up All Short** to compress video scenes where speech finishes early.
   - Click **⏸ Auto Freeze+Zoom All** to freeze frames on lines that need extra voice time.
6. **Export**: Choose **Export → Download Video (.mp4)** or **Download Synced Audio (.wav)**.

---

## 💻 Local Development Setup

### Prerequisites
- [Node.js](https://nodejs.org/) v18+ or v20+
- [Git](https://git-scm.com/)

### 1. Clone the Repository
```bash
git clone https://github.com/Malaviya24/SRT-to-Audio-Gen-TTS-.git
cd SRT-to-Audio-Gen-TTS-
```

### 2. Install Dependencies
```bash
npm install --legacy-peer-deps
```
*(The `postinstall` script automatically sets up `@ffmpeg/core` binaries inside `public/ffmpeg/`).*

### 3. Run Development Server
```bash
npm run dev
```
Open [http://localhost:3000](http://localhost:3000) in Chrome or Edge.

### 4. Build for Production (Web)
```bash
npm run build
npm run start
```

### 5. Build for Android APK
```bash
npm run build:android
cd android && ./gradlew assembleDebug
# Output APK: android/app/build/outputs/apk/debug/app-debug.apk
```

### 6. Build for Windows PC (.exe)
```bash
npm run build:windows
# Output: dist-electron/DubStudio-Setup-*.exe and portable .exe
```

---

## 🏗️ Technical Architecture

- **Frontend & App Framework**: [Next.js 15](https://nextjs.org/) (App Router), [React 19](https://react.dev/), [TypeScript](https://www.typescriptlang.org/), [Tailwind CSS v4](https://tailwindcss.com/)
- **AI Neural Voice Synthesis**: [`@huggingface/transformers`](https://huggingface.co/docs/transformers.js) + [`onnxruntime-web`](https://onnxruntime.ai/) (`open-world-group/Supertonic-3-ONNX`)
- **Audio Analysis & Stitching**: Web Audio API (`OfflineAudioContext`), [WaveSurfer.js](https://wavesurfer.xyz/) v8
- **Video Manipulation**: [`@ffmpeg/ffmpeg`](https://ffmpegwasm.netlify.app/) v0.12 + `@ffmpeg/core` (Client-side WebAssembly)
- **Mobile Container**: [Capacitor](https://capacitorjs.com/) v8 (Android WebView + native Java bridge)
- **Desktop Container**: [Electron](https://www.electronjs.org/) v33 + `electron-builder`

---

## 🔍 SEO & Discovery Keywords

`ai video dubbing` · `open source video dubbing studio` · `supertonic 3 onnx tts` · `free ai dubbing` · `client side ai dubbing` · `offline ai voice generator` · `srt to audio converter` · `browser video translation` · `video speed up subtitle sync` · `freeze zoom video sync` · `ffmpeg wasm video muxer` · `nextjs 15 dubbing studio` · `android ai dubbing apk` · `windows ai dubbing software` · `webgpu neural tts` · `elevenlabs open source alternative`

---

## 📄 License

This project is licensed under the **MIT License**. You are free to use, modify, and distribute this software for personal and commercial projects.

---

<p align="center">
  <b>Built with ❤️ by <a href="https://github.com/Malaviya24">Dhruv Malaviya</a></b><br>
  <i>Empowering creators worldwide with private, free, and accessible AI media localization.</i>
</p>
