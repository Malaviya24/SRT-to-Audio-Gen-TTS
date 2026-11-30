import { FFmpeg } from "@ffmpeg/ffmpeg";
import { fetchFile, toBlobURL } from "@ffmpeg/util";
import {
  buildTimelineChunks,
  EXPORT_FPS,
  type FreezePoint,
  type SpeedUpRange,
  type TimelineChunk,
} from "@/lib/syncEngine";
import type {
  ExportSpeedProfile,
  GpuComputeMode,
  NativeExportProgress,
  VideoEncoderMode,
} from "@/types/dubbing";

let ffmpegInstance: FFmpeg | null = null;

/**
 * Resolve /ffmpeg local asset base safely across Vercel HTTP/HTTPS and Windows Electron desktop (file://).
 */
function resolveLocalFFmpegUrls(): Array<{ core: string; wasm: string }> {
  if (typeof window === "undefined") {
    return [{ core: "/ffmpeg/ffmpeg-core.js", wasm: "/ffmpeg/ffmpeg-core.wasm" }];
  }

  const urls: Array<{ core: string; wasm: string }> = [];
  try {
    const coreRel = new URL("ffmpeg/ffmpeg-core.js", window.location.href).href;
    const wasmRel = new URL("ffmpeg/ffmpeg-core.wasm", window.location.href).href;
    urls.push({ core: coreRel, wasm: wasmRel });
  } catch {
    // ignore invalid base URL
  }

  if (window.location.protocol !== "file:" && window.location.origin) {
    const absCore = `${window.location.origin}/ffmpeg/ffmpeg-core.js`;
    const absWasm = `${window.location.origin}/ffmpeg/ffmpeg-core.wasm`;
    if (!urls.some((u) => u.core === absCore)) {
      urls.push({ core: absCore, wasm: absWasm });
    }
  }

  return urls;
}

/**
 * Load FFmpeg.wasm safely with automatic multi-path local load + fresh-instance CDN fallback.
 */
export async function loadFFmpeg(): Promise<FFmpeg> {
  if (ffmpegInstance && ffmpegInstance.loaded) {
    return ffmpegInstance;
  }

  const candidates = resolveLocalFFmpegUrls();
  let lastErr: unknown = null;

  for (const cand of candidates) {
    const attempt = new FFmpeg();
    try {
      await attempt.load({
        coreURL: await toBlobURL(cand.core, "text/javascript"),
        wasmURL: await toBlobURL(cand.wasm, "application/wasm"),
      });
      ffmpegInstance = attempt;
      return attempt;
    } catch (err) {
      lastErr = err;
      try {
        attempt.terminate();
      } catch {}
    }
  }

  const isElectron =
    typeof window !== "undefined" &&
    Boolean((window as unknown as { ElectronAPI?: { isElectron?: boolean } }).ElectronAPI?.isElectron);
  if (isElectron) {
    throw new Error(
      "Offline desktop mode blocked remote CDN fallback; bundled FFmpeg runtime could not be loaded."
    );
  }

  console.warn("[FFmpeg] Local load failed, falling back to CDN:", lastErr);
  const cdnFFmpeg = new FFmpeg();
  const cdnCore = "https://unpkg.com/@ffmpeg/core@0.12.10/dist/umd";
  await cdnFFmpeg.load({
    coreURL: await toBlobURL(`${cdnCore}/ffmpeg-core.js`, "text/javascript"),
    wasmURL: await toBlobURL(`${cdnCore}/ffmpeg-core.wasm`, "application/wasm"),
  });

  ffmpegInstance = cdnFFmpeg;
  return cdnFFmpeg;
}

export function buildChunkVideoFilter(
  ch: TimelineChunk,
  w: number,
  h: number,
  isFinalOpenTail: boolean
): string {
  const fps = EXPORT_FPS;
  const startStr = ch.sourceStart.toFixed(3);
  const endStr = ch.sourceEnd.toFixed(3);

  if (ch.kind === "freeze") {
    const srcSpan = Math.max(0.04, ch.sourceEnd - ch.sourceStart);
    const srcDurStr = srcSpan.toFixed(3);
    const freezeDurStr = ch.freezeDuration.toFixed(3);
    const padDurStr = (ch.freezeDuration + 0.15).toFixed(3);
    return (
      `fps=${fps},trim=start=${startStr}:end=${endStr},setpts=PTS-STARTPTS,` +
      `scale=${w}:${h}:flags=lanczos,setsar=1,tpad=stop_mode=clone:stop_duration=${padDurStr},` +
      `crop=w='if(gte(t,${srcDurStr}),${w}/(1+0.08*min(1,(t-${srcDurStr})/${freezeDurStr})),${w})':` +
      `h='if(gte(t,${srcDurStr}),${h}/(1+0.08*min(1,(t-${srcDurStr})/${freezeDurStr})),${h})':` +
      `x='(iw-ow)/2':y='(ih-oh)/2',scale=${w}:${h}:flags=lanczos,setsar=1,trim=end_frame=${ch.targetFrames}`
    );
  }

  if (ch.kind === "speed") {
    return (
      `fps=${fps},trim=start=${startStr}:end=${endStr},` +
      `setpts=(PTS-STARTPTS)/${ch.speedFactor.toFixed(3)},fps=${fps},` +
      `scale=${w}:${h}:flags=lanczos,setsar=1,tpad=stop_mode=clone:stop_duration=0.15,trim=end_frame=${ch.targetFrames}`
    );
  }

  if (isFinalOpenTail) {
    return `fps=${fps},trim=start=${startStr},setpts=PTS-STARTPTS,scale=${w}:${h}:flags=lanczos,setsar=1`;
  }

  return (
    `fps=${fps},trim=start=${startStr}:end=${endStr},setpts=PTS-STARTPTS,` +
    `scale=${w}:${h}:flags=lanczos,setsar=1,tpad=stop_mode=clone:stop_duration=0.15,trim=end_frame=${ch.targetFrames}`
  );
}

/**
 * Mux original video with dubbed WAV audio (-c:v copy -c:a aac),
 * optionally freezing+zooming overrun points and speeding up short segments
 * using a memory-safe chunked pipeline (zero OOM on long videos).
 */
export async function muxVideoWithAudio(
  videoFile: File,
  audioWav: ArrayBuffer,
  mixOriginal: boolean,
  originalVolume = 0.12,
  freezePoints: FreezePoint[] = [],
  videoDimensions: { width: number; height: number } = { width: 1280, height: 720 },
  onProgress?: (percent: number, stage?: string) => void,
  expectedDurationSec?: number,
  speedUpRanges: SpeedUpRange[] = [],
  sourceDurationSec?: number
): Promise<Blob> {
  onProgress?.(8, "Loading FFmpeg.wasm...");
  const ffmpeg = await loadFFmpeg();

  const ext = videoFile.name.split(".").pop()?.toLowerCase() || "mp4";
  const inputVideoName = `input.${ext}`;
  const inputAudioName = "dubbed.wav";
  const outputName = "output.mp4";
  const listName = "concat_list.txt";
  const createdTempFiles: string[] = [];

  onProgress?.(16, "Loading video & dubbed audio into FFmpeg...");
  await ffmpeg.writeFile(inputVideoName, await fetchFile(videoFile));
  await ffmpeg.writeFile(inputAudioName, new Uint8Array(audioWav));

  const logs: string[] = [];
  const logHandler = ({ message }: { message: string }) => {
    logs.push(message);
    if (logs.length > 40) logs.shift();
  };

  let currentPhaseStartPct = 20;
  let currentPhaseSpanPct = 75;
  let currentPhaseExpectedDur = expectedDurationSec || 10;
  let currentPhaseLabel = "Encoding MP4...";

  const progressHandler = ({
    progress,
    time,
  }: {
    progress: number;
    time: number;
  }) => {
    let ratio = 0;
    if (Number.isFinite(progress) && progress > 0 && progress <= 1.2) {
      ratio = Math.min(1, progress);
    } else if (currentPhaseExpectedDur > 0 && time > 0) {
      const sec = time / 1_000_000;
      ratio = Math.min(1, sec / currentPhaseExpectedDur);
    }
    if (ratio > 0) {
      const pct = Math.min(
        98,
        Math.round(currentPhaseStartPct + ratio * currentPhaseSpanPct)
      );
      onProgress?.(pct, `${currentPhaseLabel} (${pct}%)`);
    }
  };

  ffmpeg.on("log", logHandler);
  ffmpeg.on("progress", progressHandler);

  const hasTimelineEdits = freezePoints.length > 0 || speedUpRanges.length > 0;

  try {
    let exitCode = 0;

    if (hasTimelineEdits) {
      const w = Math.max(2, Math.floor(videoDimensions.width / 2) * 2);
      const h = Math.max(2, Math.floor(videoDimensions.height / 2) * 2);

      const fallbackSpan = Math.max(
        sourceDurationSec || 0,
        expectedDurationSec || 0,
        ...freezePoints.map((fp) => fp.atTime + 0.5),
        ...speedUpRanges.map((sr) => sr.endTime + 0.5),
        1
      );

      const chunks = buildTimelineChunks(freezePoints, speedUpRanges, fallbackSpan);
      const hasOpenTail = !sourceDurationSec || sourceDurationSec <= 0;
      const chunkNames: string[] = [];

      // Render each chunk independently -> flat ~60MB WASM RAM regardless of video length
      for (let i = 0; i < chunks.length; i++) {
        const ch = chunks[i];
        const chunkFile = `chunk_${i}.mp4`;
        createdTempFiles.push(chunkFile);
        chunkNames.push(chunkFile);

        const isLast = i === chunks.length - 1;
        const isFinalOpenTail = isLast && ch.kind === "normal" && hasOpenTail;
        const vf = buildChunkVideoFilter(ch, w, h, isFinalOpenTail);

        const pctPerChunk = 68 / Math.max(1, chunks.length);
        currentPhaseStartPct = Math.round(20 + i * pctPerChunk);
        currentPhaseSpanPct = Math.max(2, Math.round(pctPerChunk));
        currentPhaseExpectedDur = Math.max(0.2, ch.realizedDuration);

        const modeDesc =
          ch.kind === "freeze"
            ? "Freeze+Zoom"
            : ch.kind === "speed"
            ? `Speed-Up ${ch.speedFactor.toFixed(2)}x`
            : "Segment";
        currentPhaseLabel = `Rendering ${modeDesc} (${i + 1}/${chunks.length})`;
        onProgress?.(currentPhaseStartPct, `${currentPhaseLabel}...`);

        const args: string[] = [];
        // Fast keyframe pre-seek when chunk starts deep in a long video
        const preSeek = Math.max(0, ch.sourceStart - 2.0);
        if (preSeek > 0.5) {
          args.push("-copyts", "-start_at_zero", "-ss", preSeek.toFixed(3));
        }

        args.push(
          "-i",
          inputVideoName,
          "-vf",
          vf,
          "-c:v",
          "libx264",
          "-preset",
          "faster",
          "-profile:v",
          "high",
          "-crf",
          "21",
          "-maxrate",
          "10M",
          "-bufsize",
          "20M",
          "-pix_fmt",
          "yuv420p",
          "-video_track_timescale",
          "90000",
          "-an",
          chunkFile
        );

        exitCode = await ffmpeg.exec(args);
        if (exitCode !== 0) {
          throw new Error(
            `FFmpeg chunk ${i} exited with code ${exitCode}: ${logs.slice(-5).join(" | ")}`
          );
        }
      }

      // Stitch rendered video chunks + dubbed audio in one lossless video concat pass
      currentPhaseStartPct = 90;
      currentPhaseSpanPct = 8;
      currentPhaseLabel = "Finalizing MP4 concat & audio mux";
      onProgress?.(90, "Muxing synchronized MP4...");

      const listContent = chunkNames.map((n) => `file '${n}'`).join("\n") + "\n";
      await ffmpeg.writeFile(listName, new TextEncoder().encode(listContent));
      createdTempFiles.push(listName);

      if (mixOriginal) {
        const vol = Math.max(0, Math.min(1, originalVolume)).toFixed(2);
        exitCode = await ffmpeg.exec([
          "-f",
          "concat",
          "-safe",
          "0",
          "-i",
          listName,
          "-i",
          inputAudioName,
          "-i",
          inputVideoName,
          "-filter_complex",
          `[2:a]volume=${vol}[orig];[orig][1:a]amix=inputs=2:duration=longest:normalize=0[aout]`,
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
          "-shortest",
          outputName,
        ]);
      } else {
        exitCode = await ffmpeg.exec([
          "-f",
          "concat",
          "-safe",
          "0",
          "-i",
          listName,
          "-i",
          inputAudioName,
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
          "-shortest",
          outputName,
        ]);
      }
    } else if (mixOriginal) {
      currentPhaseLabel = "Mixing audio & muxing MP4";
      onProgress?.(25, "Mixing original & dubbed audio (-c:v copy)...");
      const vol = Math.max(0, Math.min(1, originalVolume)).toFixed(2);
      exitCode = await ffmpeg.exec([
        "-i",
        inputVideoName,
        "-i",
        inputAudioName,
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
        outputName,
      ]);
    } else {
      currentPhaseLabel = "Muxing video & audio";
      onProgress?.(25, "Muxing video & audio (-c:v copy)...");
      exitCode = await ffmpeg.exec([
        "-i",
        inputVideoName,
        "-i",
        inputAudioName,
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
        "-shortest",
        outputName,
      ]);
    }

    if (exitCode !== 0) {
      throw new Error(
        `FFmpeg exited with code ${exitCode}: ${logs.slice(-5).join(" | ")}`
      );
    }

    const data = await ffmpeg.readFile(outputName);
    onProgress?.(100, "Finalizing MP4 download...");
    const bytes =
      data instanceof Uint8Array ? data : new TextEncoder().encode(String(data));
    return new Blob([new Uint8Array(bytes)], { type: "video/mp4" });
  } finally {
    ffmpeg.off("log", logHandler);
    ffmpeg.off("progress", progressHandler);
    try {
      await ffmpeg.deleteFile(inputVideoName);
    } catch {}
    try {
      await ffmpeg.deleteFile(inputAudioName);
    } catch {}
    try {
      await ffmpeg.deleteFile(outputName);
    } catch {}
    for (const tmp of createdTempFiles) {
      try {
        await ffmpeg.deleteFile(tmp);
      } catch {}
    }
  }
}

export interface ChunkRenderSpec {
  index: number;
  kind: TimelineChunk["kind"];
  sourceStart: number;
  sourceEnd: number;
  speedFactor: number;
  realizedDuration: number;
  targetFrames: number;
  vf: string;
}

export function buildChunkRenderSpecs(
  freezePoints: FreezePoint[],
  speedUpRanges: SpeedUpRange[],
  videoDimensions: { width: number; height: number },
  expectedDurationSec?: number,
  sourceDurationSec?: number
): ChunkRenderSpec[] {
  if (freezePoints.length === 0 && speedUpRanges.length === 0) {
    return [];
  }
  const w = Math.max(2, Math.floor((videoDimensions.width || 1280) / 2) * 2);
  const h = Math.max(2, Math.floor((videoDimensions.height || 720) / 2) * 2);
  const fallbackSpan = Math.max(
    sourceDurationSec || 0,
    expectedDurationSec || 0,
    ...freezePoints.map((fp) => fp.atTime + 0.5),
    ...speedUpRanges.map((sr) => sr.endTime + 0.5),
    1
  );
  const chunks = buildTimelineChunks(freezePoints, speedUpRanges, fallbackSpan);
  const hasOpenTail = !sourceDurationSec || sourceDurationSec <= 0;

  return chunks.map((ch, i) => {
    const isLast = i === chunks.length - 1;
    const isFinalOpenTail = isLast && ch.kind === "normal" && hasOpenTail;
    return {
      index: i,
      kind: ch.kind,
      sourceStart: ch.sourceStart,
      sourceEnd: ch.sourceEnd,
      speedFactor: ch.speedFactor,
      realizedDuration: ch.realizedDuration,
      targetFrames: ch.targetFrames,
      vf: buildChunkVideoFilter(ch, w, h, isFinalOpenTail),
    };
  });
}

export interface DesktopExportConfig {
  inputPath?: string;
  videoEncoder?: VideoEncoderMode;
  gpuMode?: GpuComputeMode;
  exportQuality?: ExportSpeedProfile;
  cpuThreads?: number;
  nativeFfmpegAvailable?: boolean;
  defaultFilename?: string;
}

export interface VideoExportOutcome {
  canceled: boolean;
  savedToDisk: boolean;
  filePath?: string;
  encoder?: string;
  blob?: Blob;
}

/**
 * Primary unified exporter: uses native disk-streamed GPU/multi-core ffmpeg.exe on
 * Windows PC Electron (zero 2GB WASM crash limit) and falls back to FFmpeg.wasm in browsers.
 */
export async function muxAndExportVideo(
  videoFile: File,
  audioWav: ArrayBuffer,
  mixOriginal: boolean,
  originalVolume = 0.12,
  freezePoints: FreezePoint[] = [],
  videoDimensions: { width: number; height: number } = { width: 1280, height: 720 },
  onProgress?: (percent: number, stage?: string) => void,
  expectedDurationSec?: number,
  speedUpRanges: SpeedUpRange[] = [],
  sourceDurationSec?: number,
  desktopConfig?: DesktopExportConfig
): Promise<VideoExportOutcome> {
  const win =
    typeof window !== "undefined"
      ? (window as unknown as {
          ElectronAPI?: {
            exportNativeMp4?: (payload: Record<string, unknown>) => Promise<{
              ok: boolean;
              canceled?: boolean;
              filePath?: string;
              encoder?: string;
            }>;
            onNativeExportProgress?: (cb: (p: NativeExportProgress) => void) => () => void;
          };
        })
      : null;

  if (
    desktopConfig?.nativeFfmpegAvailable &&
    desktopConfig?.inputPath &&
    win?.ElectronAPI?.exportNativeMp4
  ) {
    const chunkSpecs = buildChunkRenderSpecs(
      freezePoints,
      speedUpRanges,
      videoDimensions,
      expectedDurationSec,
      sourceDurationSec
    );

    const unsubscribe =
      win.ElectronAPI.onNativeExportProgress?.((p) => {
        onProgress?.(p.percent, p.stage);
      }) ?? null;

    try {
      onProgress?.(10, "Preparing native desktop FFmpeg export...");
      const res = await win.ElectronAPI.exportNativeMp4({
        inputPath: desktopConfig.inputPath,
        dubbedWavBytes: new Uint8Array(audioWav),
        chunkSpecs,
        mixOriginal,
        originalVolume,
        videoEncoder: desktopConfig.videoEncoder ?? "auto",
        gpuMode: desktopConfig.gpuMode ?? "auto",
        exportQuality: desktopConfig.exportQuality ?? "fast",
        cpuThreads: desktopConfig.cpuThreads ?? 0,
        expectedDurationSec: expectedDurationSec || 10,
        defaultFilename: desktopConfig.defaultFilename ?? "dubbed_video.mp4",
      });
      if (res?.canceled) {
        return { canceled: true, savedToDisk: false };
      }
      return {
        canceled: false,
        savedToDisk: true,
        filePath: res?.filePath,
        encoder: res?.encoder,
      };
    } finally {
      unsubscribe?.();
    }
  }

  const blob = await muxVideoWithAudio(
    videoFile,
    audioWav,
    mixOriginal,
    originalVolume,
    freezePoints,
    videoDimensions,
    onProgress,
    expectedDurationSec,
    speedUpRanges,
    sourceDurationSec
  );
  return { canceled: false, savedToDisk: false, blob };
}
