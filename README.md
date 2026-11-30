# 🎙️ DubStudio — Professional AI Video & Audio Dubbing Studio
### *100% Client-Side, Private, Offline-Capable AI Dubbing for Web & Windows PC*

[![Next.js 15](https://img.shields.io/badge/Next.js-15.5-black?style=for-the-badge&logo=next.js)](https://nextjs.org/)
[![React 19](https://img.shields.io/badge/React-19.3-blue?style=for-the-badge&logo=react)](https://react.dev/)
[![TypeScript](https://img.shields.io/badge/TypeScript-5.9-3178C6?style=for-the-badge&logo=typescript)](https://www.typescriptlang.org/)
[![WebGPU](https://img.shields.io/badge/Hardware_Accel-WebGPU-green?style=for-the-badge)](https://developer.mozilla.org/en-US/docs/Web/API/WebGPU_API)
[![Windows](https://img.shields.io/badge/Platform-Windows_PC-0078D4?style=for-the-badge&logo=windows)](https://github.com/Malaviya24/SRT-to-Audio-Gen-TTS-/releases/tag/latest-windows)
[![Open Source](https://img.shields.io/badge/License-MIT-purple?style=for-the-badge)](./LICENSE)

---

## 🌟 Overview

**DubStudio** is an open-source, full-featured AI Dubbing Studio that synthesizes, synchronizes, edits, and muxes localized voice tracks and background audio directly onto video and audio files.

Unlike cloud-based dubbing services that upload your media to third-party servers and charge steep subscription fees, **DubStudio runs 100% locally on your device** using **Supertonic 3 ONNX** via WebGPU / WASM, **WaveSurfer.js**, custom DSP audio synchronization, and client-side **FFmpeg.wasm**.

Whether you are a **content creator, YouTuber, educational translator, filmmaker, or software developer**, DubStudio gives you studio-grade localization with **zero server costs, zero subscriptions, zero API keys, and absolute privacy**.

---

## 💡 Why We Need This (The Problem DubStudio Solves)

| Challenge in Traditional Dubbing | How DubStudio Solves It |
|---|---|
| **High Subscription Costs** (ElevenLabs, HeyGen, Rask cost \$20–\$150+/mo) | **100% Free & Open Source**: Unlimited dubbing with zero subscription or per-minute fees. |
| **Privacy & Data Leaks** (Videos uploaded to cloud servers) | **100% Client-Side**: Your media, transcripts, and audio never leave your device. |
| **Audio/Video Timing Mismatches** (Translated sentences are longer or shorter than original scenes) | **Smart Auto-Sync Engine**: Auto-fits TTS speaking speed, compresses short video scenes (WSOLA), or freezes+zooms overrun pauses cleanly. |
| **Background Music Lost or Desynced** (Adding Freeze+Zoom or Speed-Up breaks raw BGM tracks) | **UVR Background Audio Sync Engine**: Auto-matches your UVR no-vocal stem via cross-correlation, WSOLA pitch-stretches it through speed-ups, sustains ambient beds during freezes, and auto-ducks under voice. |
| **Desktop & Web Flexibility** | **Web + Native Windows PC**: Run directly in Chrome/Edge or install the native Electron Windows Desktop App (`.exe`). |

---

## ⚡ Key Features

### 🧠 1. Neural Supertonic 3 ONNX TTS Engine
- **Direct Hardware Acceleration**: Runs on your GPU via **WebGPU (`fp16`)** with multi-threaded **WASM (`fp32`)** CPU fallback.
- **Persistent Offline Cache**: Stores model weights inside local `CacheStorage` for instant launches without re-downloading.
- **Voice Samples & Fine Controls**: Audition all 10 expressive voices (`M1–M5`, `F1–F5`) and tweak speaking steps and speed per line.

### 🎵 2. UVR Background Audio (Music & SFX) Timeline Sync
- **Automatic Acoustic Matching**: Upload your externally UVR-separated no-vocal stem via **`BG Audio (UVR)`**; DubStudio aligns it cleanly to your media via normalized cross-correlation + `5 ms` fine offset nudging.
- **WSOLA Time-Stretch + Ambient Freeze Bridge**: Keeps music at original pitch during video Speed-Ups and seamlessly crossfades ambient room/music beds through Freeze+Zoom holds.
- **Dual-Stem Subtraction & Auto-Ducking**: Isolates speech clarity over loud soundtracks and automatically ducks background music under spoken TTS or pre-dubbed dialogue.

### ⏱️ 3. Smart Auto-Sync & Cross-Segment Script Editor
- **Auto TTS Fit & Frame-Locked Muxing**: Automatically tightens overrun lines or splits freezes on detected vocal pauses with zero frame drift.
- **Live Script Rebalancing**: Modify Hindi/translated lines inline (`Script Modified` + `↻ Regenerate Line`), push/pull sentences across adjacent segments (`↓ Push Last → Next` / `↑ Pull Next First ←`), and export `edited_hindi_dubbing.srt`.

### 📦 4. High-Fidelity Multi-Format Export
- **Synced Audio (`.wav`)**: Native sample rate (`44.1 / 48 kHz`) mix combining voice + timeline-synced UVR background with soft peak limiting.
- **Rendered Video (`.mp4`)**: Chunked OOM-safe `FFmpeg.wasm` video muxing with freeze-zoom and speed-up filters.
- **Edited Script (`.srt`)**: Export your tuned localized subtitles cleanly.

---

## 🚀 Platforms & Download

DubStudio runs on Web and Windows PC Desktop:

### 🌐 1. Web Application (Browser)
Access the live web studio on any WebGPU-capable browser (Chrome, Edge, Brave, Opera):
- **Live URL**: [https://ai-dubbing-six.vercel.app/](https://ai-dubbing-six.vercel.app/)

### 💻 2. Windows PC Desktop Application (.exe)
Native Windows desktop application built with Electron:
- **Download Link**: [DubStudio Windows App (Latest Release)](https://github.com/Malaviya24/SRT-to-Audio-Gen-TTS-/releases/tag/latest-windows)
  - **`DubStudio.Setup.*.exe`**: Full Windows Installer with Desktop and Start Menu shortcuts.
  - **`DubStudio.*.exe (Portable)`**: Standalone portable executable — runs directly without installation.
- **Features**: Native Windows "Save As..." dialogs, local loopback COOP/COEP WebGPU & FFmpeg.wasm support, offline AI dubbing studio.

---

## 🛠️ Step-by-Step Workflow Guide

```mermaid
flowchart LR
    A[Upload Video / Audio] --> B[Upload Translated .srt + Optional UVR BG]
    B --> C[Download Supertonic 3]
    C --> D[Generate & Auto-Sync TTS]
    D --> E[Live Preview, Rebalance Script & Tune Mix]
    E --> F[Export .WAV / .MP4 / .SRT]
```

1. **Upload Media**: Load your `.mp4`, `.mkv`, `.mov`, `.webm`, or audio file via **Media**.
2. **Optional UVR Stem**: Click **`BG Audio (UVR)`** to load your vocal-free music & SFX track (works either with translated `.srt` dubbing OR directly on already-dubbed videos).
3. **Import Subtitles & Generate Voice**: Upload **Translated `.srt`**, download **Supertonic 3**, and click **Generate All TTS →**.
4. **Auto-Sync & Edit Script**: Use Auto-Sync (Overrun Freeze+Zoom / Short Speed-Up), rebalance lines between segments, or manually set per-segment video speeds.
5. **Export**: Choose **Export → Download Synced Audio (.wav)**, **Download Dubbed Video (.mp4)**, or **Export Edited Script (.srt)**.

---

## 💻 Local Development Setup

### Prerequisites
- [Node.js](https://nodejs.org/) v20+ or v22+
- [Git](https://git-scm.com/)

### 1. Clone & Install
```bash
git clone https://github.com/Malaviya24/SRT-to-Audio-Gen-TTS-.git
cd SRT-to-Audio-Gen-TTS-
npm install --legacy-peer-deps
```
*(The `postinstall` script automatically sets up `@ffmpeg/core` binaries inside `public/ffmpeg/`).*

### 2. Run Web Development Server
```bash
npm run dev
```
Open [http://localhost:3000](http://localhost:3000) in Chrome or Edge.

### 3. Build for Production (Web)
```bash
npm run build
npm run start
```

### 4. Build for Windows PC (.exe)
```bash
npm run build:windows
# Output: dist-electron/DubStudio Setup *.exe and portable .exe
```

---

## 🏗️ Technical Architecture

- **Frontend & App Framework**: [Next.js 15](https://nextjs.org/) (App Router), [React 19](https://react.dev/), [TypeScript](https://www.typescriptlang.org/), [Tailwind CSS v4](https://tailwindcss.com/)
- **AI Neural Voice Synthesis**: [`@huggingface/transformers`](https://huggingface.co/docs/transformers.js) + [`onnxruntime-web`](https://onnxruntime.ai/) (`open-world-group/Supertonic-3-ONNX`)
- **Audio Analysis & DSP Engine**: Web Audio API (`OfflineAudioContext`), WSOLA pitch-preserving stretch, normalized cross-correlation UVR aligner, [WaveSurfer.js](https://wavesurfer.xyz/) v8
- **Video Manipulation**: [`@ffmpeg/ffmpeg`](https://ffmpegwasm.netlify.app/) v0.12 + `@ffmpeg/core` (Client-side WebAssembly)
- **Desktop Container**: [Electron](https://www.electronjs.org/) v33 + `electron-builder`

---

## 🔍 SEO & Discovery Keywords

`ai video dubbing` · `open source video dubbing studio` · `supertonic 3 onnx tts` · `free ai dubbing` · `client side ai dubbing` · `offline ai voice generator` · `srt to audio converter` · `uvr background music sync` · `video speed up subtitle sync` · `freeze zoom video sync` · `ffmpeg wasm video muxer` · `nextjs 15 dubbing studio` · `windows ai dubbing software` · `webgpu neural tts` · `elevenlabs open source alternative`

---

## 📄 License

This project is licensed under the **MIT License**. You are free to use, modify, and distribute this software for personal and commercial projects.

---

<p align="center">
  <b>Built with ❤️ by <a href="https://github.com/Malaviya24">Dhruv Malaviya</a></b><br>
  <i>Empowering creators worldwide with private, free, and accessible AI media localization.</i>
</p>
