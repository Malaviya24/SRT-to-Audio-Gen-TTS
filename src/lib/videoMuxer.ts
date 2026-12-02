import { FFmpeg } from "@ffmpeg/ffmpeg";
import { fetchFile, toBlobURL } from "@ffmpeg/util";
import {
  buildTimelineChunks,
  EXPORT_FPS,
  type FreezePoint,
  type SpeedUpRange,
  type TimelineChunk,
} from "@/lib/syncEngine";
import {
  buildFramingFilterGraph,
  computeFramingGeometry,
  DEFAULT_FRAMING_CONFIG,
  isFramingModified,
  PLATFORM_PRESETS,
} from "@/lib/videoFraming";
import type {
  ExportSpeedProfile,
  GpuComputeMode,
  NativeExportProgress,
  RenderedOverlayAsset,
  VideoEncoderMode,
  VideoFramingConfig,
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

/**
 * Build a complete FFmpeg filter_complex graph for a single timeline chunk,
 * supporting platform aspect reframing, crop/zoom, Freeze+Zoom, Speed-Up,
 * and overlapping PNG text overlays.
 */
export function buildChunkFilterComplex(
  ch: TimelineChunk,
  sourceDims: { width: number; height: number },
  framing: VideoFramingConfig,
  isFinalOpenTail: boolean,
  chunkOverlays: Array<{
    inputIndex: number;
    xPx: number;
    yPx: number;
    relStart: number;
    relEnd: number;
  }>
): { filterComplex: string; outLabel: string } {
  const spec = PLATFORM_PRESETS[framing.preset] ?? PLATFORM_PRESETS.original;
  const fps = spec.fps || EXPORT_FPS;
  const startStr = ch.sourceStart.toFixed(3);
  const endStr = ch.sourceEnd.toFixed(3);

  const geo = computeFramingGeometry(sourceDims, framing);
  const dstW = geo.dstW;
  const dstH = geo.dstH;

  let trimPart: string;
  if (ch.kind === "speed") {
    trimPart = `[0:v]fps=${fps},trim=start=${startStr}:end=${endStr},setpts=(PTS-STARTPTS)/${ch.speedFactor.toFixed(3)},fps=${fps}[v_tr]`;
  } else if (isFinalOpenTail) {
    trimPart = `[0:v]fps=${fps},trim=start=${startStr},setpts=PTS-STARTPTS[v_tr]`;
  } else {
    trimPart = `[0:v]fps=${fps},trim=start=${startStr}:end=${endStr},setpts=PTS-STARTPTS[v_tr]`;
  }

  const framePart = buildFramingFilterGraph("v_tr", "v_fr", sourceDims, framing);

  let holdPart: string;
  if (ch.kind === "freeze") {
    const srcSpan = Math.max(0.04, ch.sourceEnd - ch.sourceStart);
    const srcDurStr = srcSpan.toFixed(3);
    const freezeDurStr = ch.freezeDuration.toFixed(3);
    const padDurStr = (ch.freezeDuration + 0.15).toFixed(3);
    holdPart =
      `[v_fr]tpad=stop_mode=clone:stop_duration=${padDurStr},` +
      `crop=w='if(gte(t,${srcDurStr}),${dstW}/(1+0.08*min(1,(t-${srcDurStr})/${freezeDurStr})),${dstW})':` +
      `h='if(gte(t,${srcDurStr}),${dstH}/(1+0.08*min(1,(t-${srcDurStr})/${freezeDurStr})),${dstH})':` +
      `x='(iw-ow)/2':y='(ih-oh)/2',scale=${dstW}:${dstH}:flags=lanczos,setsar=1,trim=end_frame=${ch.targetFrames}[v_fz]`;
  } else if (isFinalOpenTail) {
    holdPart = `[v_fr]setsar=1[v_fz]`;
  } else {
    holdPart = `[v_fr]tpad=stop_mode=clone:stop_duration=0.15,trim=end_frame=${ch.targetFrames}[v_fz]`;
  }

  const parts = [trimPart, framePart, holdPart];
  let curLabel = "v_fz";

  chunkOverlays.forEach((ov, idx) => {
    const nextLabel = `v_ov_${idx}`;
    const s = Math.max(0, ov.relStart).toFixed(3);
    const e = Math.max(Number(s) + 0.05, ov.relEnd).toFixed(3);
    parts.push(
      `[${curLabel}][${ov.inputIndex}:v]overlay=x=${ov.xPx}:y=${ov.yPx}:eof_action=repeat:enable='between(t,${s},${e})'[${nextLabel}]`
    );
    curLabel = nextLabel;
  });

  return { filterComplex: parts.join(";"), outLabel: curLabel };
}

export interface ChunkRenderSpec {
  index: number;
  kind: TimelineChunk["kind"];
  sourceStart: number;
  sourceEnd: number;
  outputStart: number;
  outputEnd: number;
  speedFactor: number;
  realizedDuration: number;
  targetFrames: number;
  filterComplex: string;
  outLabel: string;
  overlayIndices: number[];
}

export function buildChunkRenderSpecs(
  freezePoints: FreezePoint[],
  speedUpRanges: SpeedUpRange[],
  sourceDimensions: { width: number; height: number },
  expectedDurationSec?: number,
  sourceDurationSec?: number,
  framing: VideoFramingConfig = DEFAULT_FRAMING_CONFIG,
  overlays: RenderedOverlayAsset[] = []
): ChunkRenderSpec[] {
  if (freezePoints.length === 0 && speedUpRanges.length === 0) {
    return [];
  }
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

    const overlappingIndices: number[] = [];
    const chunkOverlaySpecs: Array<{
      inputIndex: number;
      xPx: number;
      yPx: number;
      relStart: number;
      relEnd: number;
    }> = [];

    overlays.forEach((ov, ovIdx) => {
      if (ov.endTime <= ch.outputStart || ov.startTime >= ch.outputEnd + 0.05) {
        return;
      }
      const localInputIdx = 1 + overlappingIndices.length;
      overlappingIndices.push(ovIdx);
      chunkOverlaySpecs.push({
        inputIndex: localInputIdx,
        xPx: ov.xPx,
        yPx: ov.yPx,
        relStart: Math.max(0, ov.startTime - ch.outputStart),
        relEnd: Math.min(ch.realizedDuration + 0.2, ov.endTime - ch.outputStart),
      });
    });

    const { filterComplex, outLabel } = buildChunkFilterComplex(
      ch,
      sourceDimensions,
      framing,
      isFinalOpenTail,
      chunkOverlaySpecs
    );

    return {
      index: i,
      kind: ch.kind,
      sourceStart: ch.sourceStart,
      sourceEnd: ch.sourceEnd,
      outputStart: ch.outputStart,
      outputEnd: ch.outputEnd,
      speedFactor: ch.speedFactor,
      realizedDuration: ch.realizedDuration,
      targetFrames: ch.targetFrames,
      filterComplex,
      outLabel,
      overlayIndices: overlappingIndices,
    };
  });
}

/**
 * Mux original video with dubbed WAV audio (-c:v copy when unmodified, or full
 * High Profile H.264 re-encode when Freeze+Zoom, Speed-Up, Crop/Zoom, Social Aspect, or Text Overlays are active).
 */
export async function muxVideoWithAudio(
  videoFile: File,
  audioWav: ArrayBuffer,
  mixOriginal: boolean,
  originalVolume = 0.12,
  freezePoints: FreezePoint[] = [],
  videoDimensions: { width: number; height: number } = { width: 1920, height: 1080 },
  onProgress?: (percent: number, stage?: string) => void,
  expectedDurationSec?: number,
  speedUpRanges: SpeedUpRange[] = [],
  sourceDurationSec?: number,
  framing: VideoFramingConfig = DEFAULT_FRAMING_CONFIG,
  renderedOverlays: RenderedOverlayAsset[] = []
): Promise<Blob> {
  onProgress?.(8, "Loading FFmpeg.wasm...");
  const ffmpeg = await loadFFmpeg();

  const ext = videoFile.name.split(".").pop()?.toLowerCase() || "mp4";
  const inputVideoName = `input.${ext}`;
  const inputAudioName = "dubbed.wav";
  const outputName = "output.mp4";
  const listName = "concat_list.txt";
  const createdTempFiles: string[] = [];

  onProgress?.(16, "Loading video & overlays into FFmpeg...");
  await ffmpeg.writeFile(inputVideoName, await fetchFile(videoFile));
  await ffmpeg.writeFile(inputAudioName, new Uint8Array(audioWav));

  const overlayFileNames: string[] = [];
  for (let i = 0; i < renderedOverlays.length; i++) {
    const ovName = `overlay_${i}.png`;
    await ffmpeg.writeFile(ovName, new Uint8Array(renderedOverlays[i].pngBytes));
    createdTempFiles.push(ovName);
    overlayFileNames.push(ovName);
  }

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
  const framingChanged = isFramingModified(framing, videoDimensions);
  const needsFilterPass = framingChanged || renderedOverlays.length > 0;
  const spec = PLATFORM_PRESETS[framing.preset] ?? PLATFORM_PRESETS.original;
  const maxRateStr = `${spec.maxRateMbps || 12}M`;
  const bufSizeStr = `${(spec.maxRateMbps || 12) * 2}M`;

  try {
    let exitCode = 0;

    if (hasTimelineEdits) {
      const chunkSpecs = buildChunkRenderSpecs(
        freezePoints,
        speedUpRanges,
        videoDimensions,
        expectedDurationSec,
        sourceDurationSec,
        framing,
        renderedOverlays
      );
      const chunkNames: string[] = [];

      for (let i = 0; i < chunkSpecs.length; i++) {
        const ch = chunkSpecs[i];
        const chunkFile = `chunk_${i}.mp4`;
        createdTempFiles.push(chunkFile);
        chunkNames.push(chunkFile);

        const pctPerChunk = 68 / Math.max(1, chunkSpecs.length);
        currentPhaseStartPct = Math.round(20 + i * pctPerChunk);
        currentPhaseSpanPct = Math.max(2, Math.round(pctPerChunk));
        currentPhaseExpectedDur = Math.max(0.2, ch.realizedDuration);

        const modeDesc =
          ch.kind === "freeze"
            ? "Freeze+Zoom"
            : ch.kind === "speed"
            ? `Speed-Up ${ch.speedFactor.toFixed(2)}x`
            : "Segment";
        currentPhaseLabel = `Rendering ${modeDesc} (${i + 1}/${chunkSpecs.length})`;
        onProgress?.(currentPhaseStartPct, `${currentPhaseLabel}...`);

        const args: string[] = [];
        const preSeek = Math.max(0, ch.sourceStart - 2.0);
        if (preSeek > 0.5) {
          args.push("-copyts", "-start_at_zero", "-ss", preSeek.toFixed(3));
        }

        args.push("-i", inputVideoName);
        for (const ovIdx of ch.overlayIndices) {
          args.push("-i", overlayFileNames[ovIdx]);
        }

        args.push(
          "-filter_complex",
          ch.filterComplex,
          "-map",
          `[${ch.outLabel}]`,
          "-c:v",
          "libx264",
          "-preset",
          "faster",
          "-profile:v",
          "high",
          "-crf",
          "21",
          "-maxrate",
          maxRateStr,
          "-bufsize",
          bufSizeStr,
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
          chunkFile
        );

        exitCode = await ffmpeg.exec(args);
        if (exitCode !== 0) {
          throw new Error(
            `FFmpeg chunk ${i} exited with code ${exitCode}: ${logs.slice(-5).join(" | ")}`
          );
        }
      }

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
          "-ar",
          "48000",
          "-ac",
          "2",
          "-shortest",
          "-movflags",
          "+faststart",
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
          "-ar",
          "48000",
          "-ac",
          "2",
          "-shortest",
          "-movflags",
          "+faststart",
          outputName,
        ]);
      }
    } else if (needsFilterPass) {
      currentPhaseLabel = `Encoding ${spec.label}`;
      onProgress?.(22, `Rendering ${spec.label} (${renderedOverlays.length} text layers)...`);

      const filterParts: string[] = [
        `[0:v]fps=${spec.fps || EXPORT_FPS}[v_fps]`,
        buildFramingFilterGraph("v_fps", "v_fr", videoDimensions, framing),
      ];
      let curV = "v_fr";
      for (let i = 0; i < renderedOverlays.length; i++) {
        const ov = renderedOverlays[i];
        const nextV = `v_ov_${i}`;
        const inputIdx = 2 + i;
        filterParts.push(
          `[${curV}][${inputIdx}:v]overlay=x=${ov.xPx}:y=${ov.yPx}:eof_action=repeat:enable='between(t,${ov.startTime.toFixed(3)},${ov.endTime.toFixed(3)})'[${nextV}]`
        );
        curV = nextV;
      }

      if (mixOriginal) {
        const vol = Math.max(0, Math.min(1, originalVolume)).toFixed(2);
        filterParts.push(
          `[0:a]volume=${vol}[orig];[orig][1:a]amix=inputs=2:duration=longest:normalize=0[aout]`
        );
      }

      const args: string[] = ["-i", inputVideoName, "-i", inputAudioName];
      for (const ovName of overlayFileNames) {
        args.push("-i", ovName);
      }
      args.push(
        "-filter_complex",
        filterParts.join(";"),
        "-map",
        `[${curV}]`,
        "-map",
        mixOriginal ? "[aout]" : "1:a:0",
        "-c:v",
        "libx264",
        "-preset",
        "faster",
        "-profile:v",
        "high",
        "-crf",
        "21",
        "-maxrate",
        maxRateStr,
        "-bufsize",
        bufSizeStr,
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
        outputName
      );

      exitCode = await ffmpeg.exec(args);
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
        "-ar",
        "48000",
        "-ac",
        "2",
        "-movflags",
        "+faststart",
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
        "-ar",
        "48000",
        "-ac",
        "2",
        "-shortest",
        "-movflags",
        "+faststart",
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

export interface DesktopExportConfig {
  inputPath?: string;
  videoEncoder?: VideoEncoderMode;
  gpuMode?: GpuComputeMode;
  exportQuality?: ExportSpeedProfile;
  cpuThreads?: number;
  nativeFfmpegAvailable?: boolean;
  defaultFilename?: string;
  framing?: VideoFramingConfig;
  renderedOverlays?: RenderedOverlayAsset[];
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
  videoDimensions: { width: number; height: number } = { width: 1920, height: 1080 },
  onProgress?: (percent: number, stage?: string) => void,
  expectedDurationSec?: number,
  speedUpRanges: SpeedUpRange[] = [],
  sourceDurationSec?: number,
  desktopConfig?: DesktopExportConfig
): Promise<VideoExportOutcome> {
  const framing = desktopConfig?.framing ?? DEFAULT_FRAMING_CONFIG;
  const renderedOverlays = desktopConfig?.renderedOverlays ?? [];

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
      sourceDurationSec,
      framing,
      renderedOverlays
    );

    const framingChanged = isFramingModified(framing, videoDimensions);
    const spec = PLATFORM_PRESETS[framing.preset] ?? PLATFORM_PRESETS.original;
    let singlePassFilterComplex = "";
    if (chunkSpecs.length === 0 && (framingChanged || renderedOverlays.length > 0)) {
      const filterParts: string[] = [
        `[0:v]fps=${spec.fps || EXPORT_FPS}[v_fps]`,
        buildFramingFilterGraph("v_fps", "v_fr", videoDimensions, framing),
      ];
      let curV = "v_fr";
      for (let i = 0; i < renderedOverlays.length; i++) {
        const ov = renderedOverlays[i];
        const nextV = `v_ov_${i}`;
        const inputIdx = 2 + i;
        filterParts.push(
          `[${curV}][${inputIdx}:v]overlay=x=${ov.xPx}:y=${ov.yPx}:eof_action=repeat:enable='between(t,${ov.startTime.toFixed(3)},${ov.endTime.toFixed(3)})'[${nextV}]`
        );
        curV = nextV;
      }
      singlePassFilterComplex = filterParts.join(";");
    }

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
        singlePassFilterComplex,
        singlePassOutLabel:
          renderedOverlays.length > 0
            ? `v_ov_${renderedOverlays.length - 1}`
            : "v_fr",
        presetMaxRateMbps: spec.maxRateMbps || 14,
        presetLabel: spec.label,
        overlayAssets: renderedOverlays.map((ov) => ({
          id: ov.id,
          pngBytes: ov.pngBytes,
          xPx: ov.xPx,
          yPx: ov.yPx,
          startTime: ov.startTime,
          endTime: ov.endTime,
        })),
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
    sourceDurationSec,
    framing,
    renderedOverlays
  );
  return { canceled: false, savedToDisk: false, blob };
}
