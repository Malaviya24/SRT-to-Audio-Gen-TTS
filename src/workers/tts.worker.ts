/// <reference lib="webworker" />

import { pipeline, env } from "@huggingface/transformers";

const MODEL_ID = "open-world-group/Supertonic-3-ONNX";
const VOICES_BASE = `https://huggingface.co/${MODEL_ID}/resolve/main/voices`;

interface InitMessage {
  type: "INIT";
}

interface SynthesizePayload {
  segmentId: number;
  text: string;
  lang: string;
  voice: string;
  speed: number;
  steps: number;
}

interface SynthesizeMessage {
  type: "SYNTHESIZE";
  payload: SynthesizePayload;
}

type WorkerInMessage = InitMessage | SynthesizeMessage;

interface ProgressInfo {
  status?: string;
  file?: string;
  loaded?: number;
  total?: number;
  progress?: number;
}

type TtsPipeline = (
  text: string,
  options?: {
    speaker_embeddings?: string;
    num_inference_steps?: number;
    speed?: number;
  }
) => Promise<{
  audio: Float32Array;
  sampling_rate: number;
}>;

let ttsPipeline: TtsPipeline | null = null;
let isInitializing = false;

function float32ToWavArrayBuffer(
  samples: Float32Array,
  sampleRate = 44100
): ArrayBuffer {
  const numFrames = samples.length;
  const dataByteLength = numFrames * 2;
  const buffer = new ArrayBuffer(44 + dataByteLength);
  const view = new DataView(buffer);

  const writeStr = (offset: number, str: string) => {
    for (let i = 0; i < str.length; i++) {
      view.setUint8(offset + i, str.charCodeAt(i));
    }
  };

  writeStr(0, "RIFF");
  view.setUint32(4, 36 + dataByteLength, true);
  writeStr(8, "WAVE");
  writeStr(12, "fmt ");
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  writeStr(36, "data");
  view.setUint32(40, dataByteLength, true);

  let offset = 44;
  for (let i = 0; i < numFrames; i++) {
    const s = Math.max(-1, Math.min(1, samples[i]));
    view.setInt16(offset, s < 0 ? s * 0x8000 : s * 0x7fff, true);
    offset += 2;
  }

  return buffer;
}

async function detectWebGPU(): Promise<boolean> {
  try {
    const nav = self.navigator as Navigator & {
      gpu?: { requestAdapter(): Promise<unknown | null> };
    };
    if (!nav?.gpu) return false;
    const adapter = await nav.gpu.requestAdapter();
    return adapter !== null;
  } catch {
    return false;
  }
}

async function handleInit() {
  if (ttsPipeline) {
    self.postMessage({ type: "INIT_DONE", payload: { cached: true } });
    return;
  }
  if (isInitializing) return;
  isInitializing = true;

  try {
    env.allowLocalModels = false;
    env.useBrowserCache = true;

    const hasWebGPU = await detectWebGPU();
    const device = hasWebGPU ? "webgpu" : "wasm";
    const dtype = hasWebGPU ? "fp16" : "fp32";

    if (!hasWebGPU && typeof SharedArrayBuffer === "undefined") {
      const onnxBackend = (env.backends as unknown as { onnx?: { wasm?: { numThreads?: number } } })?.onnx;
      if (onnxBackend?.wasm) {
        onnxBackend.wasm.numThreads = 1;
      }
    }

    self.postMessage({
      type: "DOWNLOAD_PROGRESS",
      payload: {
        progress: 0,
        downloadedBytes: 0,
        totalBytes: 0,
        remainingBytes: 0,
        speedBytesPerSec: 0,
        currentFile: "Preparing Supertonic 3...",
        message: `Initializing Supertonic 3 (${device.toUpperCase()} · ${dtype})...`,
      },
    });

    const fileStats = new Map<string, { loaded: number; total: number }>();
    let lastTickTime = performance.now();
    let lastTickBytes = 0;
    let smoothedSpeed = 0;

    const progressCallback = (info: ProgressInfo) => {
      const file = info.file ?? "model";
      if (typeof info.loaded === "number" || typeof info.total === "number") {
        const prev = fileStats.get(file) ?? { loaded: 0, total: 0 };
        fileStats.set(file, {
          loaded: info.loaded ?? prev.loaded,
          total: info.total ?? prev.total,
        });
      }

      if (info.status === "done") {
        const prev = fileStats.get(file);
        if (prev && prev.total > 0) {
          fileStats.set(file, { loaded: prev.total, total: prev.total });
        }
      }

      let downloadedBytes = 0;
      let totalBytes = 0;
      for (const stat of fileStats.values()) {
        downloadedBytes += stat.loaded;
        totalBytes += stat.total;
      }

      const now = performance.now();
      const dtSec = (now - lastTickTime) / 1000;
      if (dtSec >= 0.25) {
        const deltaBytes = Math.max(0, downloadedBytes - lastTickBytes);
        const instantSpeed = deltaBytes / dtSec;
        smoothedSpeed =
          smoothedSpeed > 0
            ? smoothedSpeed * 0.65 + instantSpeed * 0.35
            : instantSpeed;
        lastTickTime = now;
        lastTickBytes = downloadedBytes;
      }

      const remainingBytes = Math.max(0, totalBytes - downloadedBytes);
      const progress =
        totalBytes > 0
          ? Math.min(100, Math.round((downloadedBytes / totalBytes) * 100))
          : Math.round(info.progress ?? 0);

      self.postMessage({
        type: "DOWNLOAD_PROGRESS",
        payload: {
          progress,
          downloadedBytes,
          totalBytes,
          remainingBytes,
          speedBytesPerSec: smoothedSpeed,
          currentFile: file,
          message: `Downloading ${file} (${progress}%)...`,
        },
      });
    };

    const pipe = await (pipeline as unknown as (
      task: string,
      model: string,
      opts: Record<string, unknown>
    ) => Promise<TtsPipeline>)("text-to-speech", MODEL_ID, {
      dtype,
      device,
      progress_callback: progressCallback,
    });

    ttsPipeline = pipe;
    isInitializing = false;
    self.postMessage({
      type: "INIT_DONE",
      payload: { device, dtype },
    });
  } catch (err: unknown) {
    isInitializing = false;
    const message = err instanceof Error ? err.message : String(err);
    self.postMessage({
      type: "INIT_ERROR",
      payload: { error: message },
    });
  }
}

async function handleSynthesize(payload: SynthesizePayload) {
  const { segmentId, text, lang, voice, speed, steps } = payload;

  try {
    if (!ttsPipeline) {
      throw new Error("Supertonic 3 model is not downloaded/loaded yet");
    }

    const cleanText = text.trim();
    if (!cleanText) {
      throw new Error("Segment text is empty");
    }

    const taggedText = `<${lang}>${cleanText}</${lang}>`;
    const speakerUrl = `${VOICES_BASE}/${voice}.bin`;

    const result = await ttsPipeline(taggedText, {
      speaker_embeddings: speakerUrl,
      num_inference_steps: steps,
      speed,
    });

    const sr = result.sampling_rate || 44100;
    const wavBuffer = float32ToWavArrayBuffer(result.audio, sr);
    const duration = result.audio.length / sr;

    self.postMessage(
      {
        type: "SYNTHESIZE_DONE",
        payload: {
          segmentId,
          audioBuffer: wavBuffer,
          duration,
        },
      },
      [wavBuffer]
    );
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : String(err);
    self.postMessage({
      type: "SYNTHESIZE_ERROR",
      payload: { segmentId, error: message },
    });
  }
}

self.onmessage = (event: MessageEvent<WorkerInMessage>) => {
  const data = event.data;
  if (!data) return;

  if (data.type === "INIT") {
    void handleInit();
  } else if (data.type === "SYNTHESIZE") {
    void handleSynthesize(data.payload);
  }
};
