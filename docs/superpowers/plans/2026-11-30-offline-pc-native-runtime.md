# 100% Offline Native PC Runtime & Crash-Free Architecture Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Eliminate renderer/export OOM & WebGPU crashes and make DubStudio Windows PC run 100% offline using bundled local Supertonic-3 ONNX weights, native multi-core / GPU-accelerated `ffmpeg.exe`, disk-streamed audio/video processing, and user-controllable PC spec tuning.

**Architecture:** Move large video reading, waveform extraction, and H.264 MP4 mux/encoding out of Chromium's memory-capped WASM heap into native `electron/main.js` child processes (`ffmpeg.exe` / `ffprobe.exe`) streaming directly from disk paths retrieved via Electron `webUtils.getPathForFile`. Bundle Supertonic-3 ONNX weights + voices and `ffmpeg.exe` outside `app.asar` in `extraResources` and serve models natively over Electron's Range-capable loopback HTTP server so AI synthesis starts offline immediately without Hugging Face or CDN calls.

**Tech Stack:** Electron 33, Next.js 15 static export, `@huggingface/transformers` (WebGPU + multi-thread WASM), native Windows `ffmpeg.exe` (`h264_nvenc` / `h264_amf` / `h264_qsv` / `libx264`), WaveSurfer v8 (`MediaElement` + precomputed peaks), Node.js test harness.

## Global Constraints
- Preserve 100% of existing dubbing, auto-sync, Freeze+Zoom, Speed-Up, UVR BGM alignment, dual-stem VAD, and `.wav`/`.mp4`/`.srt` export behavior.
- Never require internet access on PC launch or runtime when bundled models and native FFmpeg are packaged in `extraResources`.
- Keep `.gitignore` excluding staged binaries (`native-bin/`, `bundled-models/`) and keep total NSIS/portable package size safely under 2 GB.
- Run Electron syntax checks (`node --check`), `npx tsc --noEmit`, `ELECTRON_BUILD=1 npx next build`, and `verify_deep_sync.mjs` after implementation.

---

### Task 1: Expand Types & PC Hardware Config Contract
**Files:**
- Modify: `src/types/dubbing.ts`
- Modify: `src/lib/gpuProfiler.ts`

- [ ] Add `VideoEncoderMode`, `ExportSpeedProfile`, `NativeMediaAudioResult`, `NativeExportProgress`, and extend `GlobalSettings` (`gpuMode`, `cpuThreads`, `videoEncoder`, `exportQuality`) and `SystemHardwareProfile` (`totalRamGB`, `freeRamGB`, `nativeFfmpegAvailable`, `availableVideoEncoders`, `offlineModelBundled`).
- [ ] Export pure helpers in `src/lib/gpuProfiler.ts` for choosing default recommended `cpuThreads` and `videoEncoder` from `SystemHardwareProfile`.

### Task 2: Electron Native Process, Crash Guards, Offline Loopback Model Server & Native FFmpeg Engine
**Files:**
- Modify: `electron/main.js`
- Modify: `electron/preload.js`

- [ ] Add log writer (`userData/logs/app.log`), `uncaughtException` / `unhandledRejection`, `render-process-gone` auto-recovery dialog, and `child-process-gone` GPU fallback handling.
- [ ] Add Range-request support (`206 Partial Content`) to static/model/temp HTTP loopback server; serve `userData/models` -> `resources/models` -> `../bundled-models` at `/models/...`, and secure token-scoped extracted WAV files at `/local-temp/<token>.wav`.
- [ ] Probe bundled `ffmpeg.exe` + actual working hardware encoders (`h264_nvenc`, `h264_amf`, `h264_qsv`, `libx264`) and expose complete hardware + offline status via `get-system-hardware`.
- [ ] Implement `extract-media-audio` IPC (disk-streamed `ffmpeg.exe` extraction to compact WAV + fast peak computation) and `export-native-mp4` / `abort-native-export` IPC (disk-to-disk streaming, Freeze+Zoom & Speed-Up chunks matching `syncEngine.ts`, zero-reencode `-c:v copy` fast path, hardware GPU encoding with clean `libx264` fallback, real-time progress events).
- [ ] Expose `webUtils.getPathForFile(file)`, `extractMediaAudio`, `exportNativeMp4`, `abortNativeExport`, `onNativeExportProgress`, `openModelsFolder`, `setPcSpecs` in `electron/preload.js`.

### Task 3: Crash-Resilient Offline AI Worker & Native Audio/Video Bridge
**Files:**
- Modify: `src/workers/tts.worker.ts`
- Modify: `src/lib/syncEngine.ts` (shared filter helper if needed)
- Modify: `src/lib/videoMuxer.ts`

- [ ] Configure `tts.worker.ts` to auto-detect bundled `/models/open-world-group/Supertonic-3-ONNX/manifest.json` -> enable `env.allowLocalModels = true`, `env.allowRemoteModels = false`, local `/models/.../voices`, and custom `cpuThreads`.
- [ ] Add WebGPU device-lost / OOM mid-batch automatic fallback recovery in `handleSynthesize`.
- [ ] Add `buildChunkVideoFilter` export in `src/lib/syncEngine.ts` or `src/lib/videoMuxer.ts` so both Electron native FFmpeg and web FFmpeg.wasm share identical chunk filters; update `videoMuxer.ts` with `exportVideoDesktopOrWeb(...)` routing Electron native exports cleanly when `inputPath` + `ElectronAPI.exportNativeMp4` exist (zero WASM OOM) and falling back cleanly on browser web.

### Task 4: Zero-OOM Media Loading, Error Boundary, PC Spec UI Controls & Cancellation
**Files:**
- Create: `src/components/AppErrorBoundary.tsx`
- Modify: `src/app/layout.tsx`
- Modify: `src/components/WaveformTimeline.tsx`
- Modify: `src/components/ExportProgressModal.tsx`
- Modify: `src/components/TopBar.tsx`
- Modify: `src/app/page.tsx`

- [ ] Wrap app in `AppErrorBoundary` so UI exceptions never leave a blank screen.
- [ ] Update `WaveformTimeline.tsx` to use `backend: "MediaElement"` + precomputed `peaks` & `duration` when provided (skipping full multi-GB MP4 WebAudio decode!).
- [ ] Update `page.tsx` to resolve `ElectronAPI.getPathForFile(file)` on media upload, extract compact PCM WAV + peaks cleanly via native `ffmpeg.exe`, reuse a single shared `AudioContext`, auto-load bundled offline Supertonic 3 immediately at launch without download prompts, wire custom `cpuThreads` / `videoEncoder` / `exportQuality`, and wire export cancellation.
- [ ] Upgrade `TopBar.tsx` hardware popover to allow full PC spec control: CPU Threads slider/selector, GPU Compute Mode, Native Hardware Video Encoder (`Auto / NVENC / AMF / QSV / x264`), Export Quality profile, RAM/Offline telemetry, and `Open Models Folder`.

### Task 5: Offline Asset Packager, CI Workflow & Verification Suite
**Files:**
- Create: `scripts/prepare-pc-runtime.mjs`
- Modify: `scripts/build-windows.mjs`
- Modify: `electron-builder.json`
- Modify: `.gitignore`
- Modify: `.github/workflows/build-windows.yml`
- Modify: `C:\Users\malav\.gemini\antigravity\brain\4a60e80c-5f63-4765-9e08-fd6485cbdd20\scratch\verify_deep_sync.mjs`

- [ ] Ignore `/native-bin/` and `/bundled-models/` in `.gitignore`.
- [ ] Implement `scripts/prepare-pc-runtime.mjs` to stage `ffmpeg.exe` + `ffprobe.exe` + DLLs (`native-bin/win32-x64/`) and `Supertonic-3-ONNX` FP16 + FP32 + voices (`bundled-models/open-world-group/Supertonic-3-ONNX/`).
- [ ] Configure `extraResources` in `electron-builder.json` and wire `prepare-pc-runtime.mjs` into `scripts/build-windows.mjs` and `.github/workflows/build-windows.yml`.
- [ ] Extend `verify_deep_sync.mjs` to verify chunk filter generation, encoder selection fallback, and CPU thread clamping; run `node --check`, `npx tsc --noEmit`, `ELECTRON_BUILD=1 npx next build`, and `verify_deep_sync.mjs`; push to `main` and confirm Windows release artifacts succeed on GitHub Actions.
