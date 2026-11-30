import type {
  AudioWaveformAnalysis,
  BackgroundAudioConfig,
  DubbingSegment,
} from "@/types/dubbing";
import type { TimelineChunk } from "@/lib/syncEngine";
import type { BgAlignmentResult } from "@/lib/bgAudioProcessor";

interface PendingRequest {
  resolve: (value: unknown) => void;
  reject: (err: Error) => void;
}

class AudioDspWorkerClient {
  private worker: Worker | null = null;
  private reqId = 0;
  private pending = new Map<number, PendingRequest>();

  private ensureWorker(): Worker | null {
    if (typeof window === "undefined" || typeof Worker === "undefined") {
      return null;
    }
    if (!this.worker) {
      this.worker = new Worker(
        new URL("../workers/audioDsp.worker.ts", import.meta.url),
        { type: "module" }
      );
      this.worker.onmessage = (ev: MessageEvent<{ id: number; ok: boolean; result?: unknown; error?: string }>) => {
        const { id, ok, result, error } = ev.data ?? {};
        const entry = this.pending.get(id);
        if (!entry) return;
        this.pending.delete(id);
        if (ok) entry.resolve(result);
        else entry.reject(new Error(error || "Audio DSP worker failed"));
      };
      this.worker.onerror = (err) => {
        for (const [id, entry] of this.pending.entries()) {
          this.pending.delete(id);
          entry.reject(new Error(err.message || "Audio DSP worker error"));
        }
      };
    }
    return this.worker;
  }

  private callWorker<T>(
    type: string,
    payload?: unknown,
    transfer: Transferable[] = []
  ): Promise<T> {
    const w = this.ensureWorker();
    if (!w) {
      return Promise.reject(new Error("Web Worker unavailable"));
    }
    const id = ++this.reqId;
    return new Promise<T>((resolve, reject) => {
      this.pending.set(id, {
        resolve: resolve as (v: unknown) => void,
        reject,
      });
      w.postMessage({ id, type, payload }, transfer);
    });
  }

  private audioBufferToTransferable(buf: AudioBuffer): {
    payload: { left: ArrayBuffer; right: ArrayBuffer | null; sampleRate: number };
    transfer: Transferable[];
  } {
    const ch0Copy = new Float32Array(buf.getChannelData(0)).buffer;
    const ch1Copy =
      buf.numberOfChannels > 1 ? new Float32Array(buf.getChannelData(1)).buffer : null;
    const transfer: Transferable[] = ch1Copy ? [ch0Copy, ch1Copy] : [ch0Copy];
    return {
      payload: { left: ch0Copy, right: ch1Copy, sampleRate: buf.sampleRate },
      transfer,
    };
  }

  private toSegmentsMeta(segments: DubbingSegment[]) {
    return segments.map((s) => ({
      id: s.id,
      startTime: s.startTime,
      endTime: s.endTime,
      audioDuration: s.audioDuration,
      hasAudio: Boolean(s.audioBuffer),
      dubStartOffset: s.waveformAnalysis?.dubStartOffset,
      freezeExtend: s.freezeExtend,
      shortSpeedUp: s.shortSpeedUp,
      manualVideoSpeed: s.manualVideoSpeed,
      manualFreezes: s.manualFreezes,
      syncStatus: s.syncStatus,
      waveformAnalysis: s.waveformAnalysis,
    }));
  }

  async cacheMediaAudio(buffer: AudioBuffer | null): Promise<void> {
    if (!buffer) {
      await this.callWorker("CACHE_MEDIA_PCM", null);
      return;
    }
    const { payload, transfer } = this.audioBufferToTransferable(buffer);
    await this.callWorker("CACHE_MEDIA_PCM", payload, transfer);
  }

  async cacheBgAudio(buffer: AudioBuffer | null): Promise<void> {
    if (!buffer) {
      await this.callWorker("CACHE_BG_PCM", null);
      return;
    }
    const { payload, transfer } = this.audioBufferToTransferable(buffer);
    await this.callWorker("CACHE_BG_PCM", payload, transfer);
  }

  async alignBackground(): Promise<BgAlignmentResult> {
    return this.callWorker<BgAlignmentResult>("ALIGN_BG");
  }

  async analyzeWaveforms(
    segments: DubbingSegment[],
    useDualStem: boolean,
    bgOffsetSec: number,
    energyScale: number
  ): Promise<Map<number, AudioWaveformAnalysis>> {
    const lightweightSegs = this.toSegmentsMeta(segments);
    const entries = await this.callWorker<Array<[number, AudioWaveformAnalysis]>>(
      "ANALYZE_WAVEFORMS",
      {
        segments: lightweightSegs,
        useDualStem,
        bgOffsetSec,
        energyScale,
      }
    );
    return new Map(entries);
  }

  async renderBgTimeline(
    chunks: TimelineChunk[],
    renderDuration: number,
    segments: DubbingSegment[],
    config: BackgroundAudioConfig,
    sampleRate: number,
    ctx: BaseAudioContext
  ): Promise<AudioBuffer | null> {
    const res = await this.callWorker<{
      left: ArrayBuffer;
      right: ArrayBuffer;
      sampleRate: number;
    } | null>("RENDER_BG_TIMELINE", {
      chunks,
      renderDuration,
      segmentsMeta: this.toSegmentsMeta(segments),
      config,
      sampleRate,
    });
    if (!res) return null;
    const left = new Float32Array(res.left);
    const right = new Float32Array(res.right);
    const buf = ctx.createBuffer(2, left.length, res.sampleRate);
    buf.getChannelData(0).set(left);
    buf.getChannelData(1).set(right);
    return buf;
  }

  async stitchWav(params: {
    segments: DubbingSegment[];
    getStartAt: (seg: DubbingSegment) => number;
    chunks: TimelineChunk[];
    sourceSpan: number;
    renderDuration: number;
    sampleRate: number;
    bgConfig?: BackgroundAudioConfig;
    origVolume: number;
  }): Promise<ArrayBuffer> {
    const transfer: Transferable[] = [];
    const clips = params.segments
      .filter((s) => Boolean(s.audioBuffer))
      .map((s) => {
        const buf = s.audioBuffer!;
        const left = new Float32Array(buf.getChannelData(0)).buffer;
        const right =
          buf.numberOfChannels > 1 ? new Float32Array(buf.getChannelData(1)).buffer : null;
        transfer.push(left);
        if (right) transfer.push(right);
        return {
          startAtSec: params.getStartAt(s),
          left,
          right,
          sampleRate: buf.sampleRate,
        };
      });

    return this.callWorker<ArrayBuffer>(
      "STITCH_WAV",
      {
        clips,
        segmentsMeta: this.toSegmentsMeta(params.segments),
        chunks: params.chunks,
        sourceSpan: params.sourceSpan,
        renderDuration: params.renderDuration,
        sampleRate: params.sampleRate,
        bgConfig: params.bgConfig,
        origVolume: params.origVolume,
      },
      transfer
    );
  }

  dispose() {
    if (this.worker) {
      this.worker.terminate();
      this.worker = null;
    }
    this.pending.clear();
  }
}

export const audioDspWorker = new AudioDspWorkerClient();
