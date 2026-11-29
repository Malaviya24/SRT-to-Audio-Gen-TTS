import { FFmpeg } from "@ffmpeg/ffmpeg";
import { fetchFile, toBlobURL } from "@ffmpeg/util";
import type { FreezePoint, SpeedUpRange } from "@/lib/syncEngine";

let ffmpegInstance: FFmpeg | null = null;

/**
 * Load FFmpeg.wasm from /public/ffmpeg/ using toBlobURL.
 */
export async function loadFFmpeg(): Promise<FFmpeg> {
  if (ffmpegInstance && ffmpegInstance.loaded) {
    return ffmpegInstance;
  }

  const ffmpeg = new FFmpeg();

  // Try local /ffmpeg first, then fallback to CDN for environments like Android WebView or Vercel
  try {
    const origin = typeof window !== "undefined" && window.location.origin ? window.location.origin : "";
    const localBase = `${origin}/ffmpeg`;
    await ffmpeg.load({
      coreURL: await toBlobURL(`${localBase}/ffmpeg-core.js`, "text/javascript"),
      wasmURL: await toBlobURL(`${localBase}/ffmpeg-core.wasm`, "application/wasm"),
      classWorkerURL: await toBlobURL(`${localBase}/ffmpeg-worker.js`, "text/javascript"),
    });
  } catch (localErr) {
    console.warn("[FFmpeg] Local load failed, falling back to CDN:", localErr);
    const cdnCore = "https://unpkg.com/@ffmpeg/core@0.12.10/dist/umd";
    const cdnWorker = "https://unpkg.com/@ffmpeg/ffmpeg@0.12.15/dist/umd/814.ffmpeg.js";
    await ffmpeg.load({
      coreURL: await toBlobURL(`${cdnCore}/ffmpeg-core.js`, "text/javascript"),
      wasmURL: await toBlobURL(`${cdnCore}/ffmpeg-core.wasm`, "application/wasm"),
      classWorkerURL: await toBlobURL(cdnWorker, "text/javascript"),
    });
  }

  ffmpegInstance = ffmpeg;
  return ffmpeg;
}

type TimelineAction =
  | { kind: "freeze"; atTime: number; duration: number }
  | { kind: "speedup"; startTime: number; endTime: number; speedFactor: number };

function buildFreezeZoomFilter(
  freezePoints: FreezePoint[],
  speedUpRanges: SpeedUpRange[],
  width: number,
  height: number
): {
  filterParts: string[];
  videoMap: string;
} {
  const w = Math.max(2, Math.floor(width / 2) * 2);
  const h = Math.max(2, Math.floor(height / 2) * 2);
  const fps = 30;
  const parts: string[] = [];
  const concatInputs: string[] = [];

  const actions: TimelineAction[] = [
    ...freezePoints.map((fp) => ({
      kind: "freeze" as const,
      atTime: fp.atTime,
      duration: fp.duration,
    })),
    ...speedUpRanges.map((sr) => ({
      kind: "speedup" as const,
      startTime: sr.startTime,
      endTime: sr.endTime,
      speedFactor: sr.speedFactor,
    })),
  ].sort((a, b) => {
    const ta = a.kind === "freeze" ? a.atTime : a.startTime;
    const tb = b.kind === "freeze" ? b.atTime : b.startTime;
    return ta - tb;
  });

  // Count how many trimmed chunks will be produced from [vbase]
  type ChunkSpec =
    | { kind: "normal"; start: number; end: number }
    | { kind: "freezeChunk"; start: number; end: number; freezeDur: number }
    | { kind: "speedChunk"; start: number; end: number; speedFactor: number };

  const chunks: ChunkSpec[] = [];
  let prevTime = 0;

  for (const act of actions) {
    if (act.kind === "freeze") {
      if (act.atTime > prevTime + 0.01) {
        chunks.push({
          kind: "freezeChunk",
          start: prevTime,
          end: act.atTime,
          freezeDur: act.duration,
        });
        prevTime = act.atTime;
      } else {
        // Zero-length preceding chunk: freeze starting at prevTime
        chunks.push({
          kind: "freezeChunk",
          start: Math.max(0, act.atTime - 0.04),
          end: Math.max(0.04, act.atTime),
          freezeDur: act.duration,
        });
        prevTime = Math.max(prevTime, act.atTime);
      }
    } else {
      const s = Math.max(prevTime, act.startTime);
      const e = Math.max(s + 0.05, act.endTime);
      if (s > prevTime + 0.02) {
        chunks.push({ kind: "normal", start: prevTime, end: s });
      }
      chunks.push({
        kind: "speedChunk",
        start: s,
        end: e,
        speedFactor: act.speedFactor,
      });
      prevTime = e;
    }
  }

  parts.push(`[0:v]fps=${fps},scale=${w}:${h},setsar=1[vbase]`);

  const splitCount = chunks.length + 1;
  const splitLabels = Array.from({ length: splitCount }, (_, idx) => `[vin${idx}]`).join("");
  parts.push(`[vbase]split=${splitCount}${splitLabels}`);

  chunks.forEach((ch, i) => {
    const outLabel = `vseg${i}`;
    const vin = `[vin${i}]`;
    if (ch.kind === "normal") {
      parts.push(
        `${vin}trim=start=${ch.start.toFixed(3)}:end=${ch.end.toFixed(3)},setpts=PTS-STARTPTS,setsar=1[${outLabel}]`
      );
    } else if (ch.kind === "speedChunk") {
      parts.push(
        `${vin}trim=start=${ch.start.toFixed(3)}:end=${ch.end.toFixed(3)},setpts=(PTS-STARTPTS)/${ch.speedFactor.toFixed(3)},fps=${fps},setsar=1[${outLabel}]`
      );
    } else {
      const segDur = Math.max(0.04, ch.end - ch.start);
      const segDurStr = segDur.toFixed(3);
      const freezeDurStr = ch.freezeDur.toFixed(3);
      parts.push(
        `${vin}trim=start=${ch.start.toFixed(3)}:end=${ch.end.toFixed(3)},setpts=PTS-STARTPTS,tpad=stop_mode=clone:stop_duration=${freezeDurStr},crop=w='if(gte(t\\,${segDurStr})\\,${w}/(1+0.08*min(1\\,(t-${segDurStr})/${freezeDurStr}))\\,${w})':h='if(gte(t\\,${segDurStr})\\,${h}/(1+0.08*min(1\\,(t-${segDurStr})/${freezeDurStr}))\\,${h})':x='(iw-ow)/2':y='(ih-oh)/2',scale=${w}:${h},setsar=1[${outLabel}]`
      );
    }
    concatInputs.push(`[${outLabel}]`);
  });

  const tailIn = `[vin${chunks.length}]`;
  parts.push(
    `${tailIn}trim=start=${prevTime.toFixed(3)},setpts=PTS-STARTPTS,setsar=1[vtail]`
  );
  concatInputs.push(`[vtail]`);

  parts.push(
    `${concatInputs.join("")}concat=n=${concatInputs.length}:v=1:a=0[vout]`
  );

  return { filterParts: parts, videoMap: "[vout]" };
}

/**
 * Mux original video with dubbed WAV audio (-c:v copy -c:a aac),
 * optionally freezing+zooming overrun points or speeding up short segments.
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
  speedUpRanges: SpeedUpRange[] = []
): Promise<Blob> {
  onProgress?.(10, "Loading FFmpeg.wasm...");
  const ffmpeg = await loadFFmpeg();

  const ext = videoFile.name.split(".").pop()?.toLowerCase() || "mp4";
  const inputVideoName = `input.${ext}`;
  const inputAudioName = "dubbed.wav";
  const outputName = "output.mp4";

  onProgress?.(20, "Loading video & dubbed audio into FFmpeg...");
  await ffmpeg.writeFile(inputVideoName, await fetchFile(videoFile));
  await ffmpeg.writeFile(inputAudioName, new Uint8Array(audioWav));

  const logs: string[] = [];
  const logHandler = ({ message }: { message: string }) => {
    logs.push(message);
    if (logs.length > 30) logs.shift();
  };
  const progressHandler = ({
    progress,
    time,
  }: {
    progress: number;
    time: number;
  }) => {
    let pct = 0;
    if (Number.isFinite(progress) && progress > 0 && progress <= 1.2) {
      pct = Math.min(99, Math.round(25 + Math.min(1, progress) * 73));
    } else if (expectedDurationSec && expectedDurationSec > 0 && time > 0) {
      // time from FFmpeg.wasm is in microseconds
      const sec = time / 1_000_000;
      const ratio = Math.min(1, sec / expectedDurationSec);
      pct = Math.min(99, Math.round(25 + ratio * 73));
    }
    if (pct > 0) {
      onProgress?.(
        pct,
        freezePoints.length > 0 || speedUpRanges.length > 0
          ? `Rendering timeline edits & muxing MP4 (${pct}%)...`
          : `Muxing MP4 (${pct}%)...`
      );
    }
  };

  ffmpeg.on("log", logHandler);
  ffmpeg.on("progress", progressHandler);

  const hasTimelineEdits = freezePoints.length > 0 || speedUpRanges.length > 0;

  try {
    onProgress?.(
      25,
      hasTimelineEdits
        ? "Rendering Freeze+Zoom / Speed-Up frames & encoding MP4..."
        : "Muxing video & audio (-c:v copy)..."
    );
    let exitCode = 0;

    if (hasTimelineEdits) {
      const { filterParts, videoMap } = buildFreezeZoomFilter(
        freezePoints,
        speedUpRanges,
        videoDimensions.width,
        videoDimensions.height
      );
      let audioMap = "1:a:0";
      if (mixOriginal) {
        const vol = Math.max(0, Math.min(1, originalVolume)).toFixed(2);
        filterParts.push(
          `[0:a]volume=${vol}[orig];[orig][1:a]amix=inputs=2:duration=longest:normalize=0[aout]`
        );
        audioMap = "[aout]";
      }

      exitCode = await ffmpeg.exec([
        "-i",
        inputVideoName,
        "-i",
        inputAudioName,
        "-filter_complex",
        filterParts.join(";"),
        "-map",
        videoMap,
        "-map",
        audioMap,
        "-c:v",
        "libx264",
        "-preset",
        "ultrafast",
        "-pix_fmt",
        "yuv420p",
        "-c:a",
        "aac",
        "-b:a",
        "192k",
        "-shortest",
        outputName,
      ]);
    } else if (mixOriginal) {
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
    const bytes = data instanceof Uint8Array ? data : new TextEncoder().encode(String(data));
    return new Blob([new Uint8Array(bytes)], { type: "video/mp4" });
  } finally {
    ffmpeg.off("log", logHandler);
    ffmpeg.off("progress", progressHandler);
    try { await ffmpeg.deleteFile(inputVideoName); } catch {}
    try { await ffmpeg.deleteFile(inputAudioName); } catch {}
    try { await ffmpeg.deleteFile(outputName); } catch {}
  }
}
