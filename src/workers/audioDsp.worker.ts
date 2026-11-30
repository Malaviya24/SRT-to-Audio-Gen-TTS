/// <reference lib="webworker" />

import type {
  AudioWaveformAnalysis,
  BackgroundAudioConfig,
  DubbingSegment,
} from "@/types/dubbing";
import type { TimelineChunk } from "@/lib/syncEngine";
import {
  alignBackgroundAudioPCM,
  renderTimelineBackgroundTrack,
  type BgAlignmentResult,
  type StereoPCM,
} from "@/lib/bgAudioProcessor";
import { analyzeSegmentsWaveforms } from "@/lib/audioWaveformAnalyzer";
import {
  mixTimelinePCMToWav,
  type StitchedClipInput,
} from "@/lib/audioStitcher";

let cachedOrigPCM: StereoPCM | null = null;
let cachedBgPCM: StereoPCM | null = null;

function stereoPCMToBufferLike(pcm: StereoPCM): AudioBuffer {
  const duration = pcm.left.length / Math.max(1, pcm.sampleRate);
  const channels = pcm.left === pcm.right ? 1 : 2;
  return {
    sampleRate: pcm.sampleRate,
    duration,
    length: pcm.left.length,
    numberOfChannels: channels,
    getChannelData: (ch: number) => (ch === 0 ? pcm.left : pcm.right),
    copyFromChannel: () => {},
    copyToChannel: () => {},
  } as unknown as AudioBuffer;
}

type WorkerInMessage =
  | {
      id: number;
      type: "CACHE_MEDIA_PCM";
      payload: { left: ArrayBuffer; right: ArrayBuffer | null; sampleRate: number } | null;
    }
  | {
      id: number;
      type: "CACHE_BG_PCM";
      payload: { left: ArrayBuffer; right: ArrayBuffer | null; sampleRate: number } | null;
    }
  | {
      id: number;
      type: "ALIGN_BG";
    }
  | {
      id: number;
      type: "ANALYZE_WAVEFORMS";
      payload: {
        segments: DubbingSegment[];
        useDualStem: boolean;
        bgOffsetSec: number;
        energyScale: number;
      };
    }
  | {
      id: number;
      type: "RENDER_BG_TIMELINE";
      payload: {
        chunks: TimelineChunk[];
        renderDuration: number;
        segmentsMeta: Array<{
          id: number;
          startTime: number;
          endTime: number;
          audioDuration?: number;
          hasAudio: boolean;
          dubStartOffset?: number;
          freezeExtend?: boolean;
          shortSpeedUp?: boolean;
          manualVideoSpeed?: number;
          manualFreezes?: DubbingSegment["manualFreezes"];
          syncStatus: DubbingSegment["syncStatus"];
          waveformAnalysis?: AudioWaveformAnalysis;
        }>;
        config: BackgroundAudioConfig;
        sampleRate: number;
      };
    }
  | {
      id: number;
      type: "STITCH_WAV";
      payload: {
        clips: Array<{
          startAtSec: number;
          left: ArrayBuffer;
          right: ArrayBuffer | null;
          sampleRate: number;
        }>;
        segmentsMeta: Array<{
          id: number;
          startTime: number;
          endTime: number;
          audioDuration?: number;
          hasAudio: boolean;
          dubStartOffset?: number;
          freezeExtend?: boolean;
          shortSpeedUp?: boolean;
          manualVideoSpeed?: number;
          manualFreezes?: DubbingSegment["manualFreezes"];
          syncStatus: DubbingSegment["syncStatus"];
          waveformAnalysis?: AudioWaveformAnalysis;
        }>;
        chunks: TimelineChunk[];
        sourceSpan: number;
        renderDuration: number;
        sampleRate: number;
        bgConfig?: BackgroundAudioConfig;
        origVolume: number;
      };
    };

function reconstructLightweightSegments(
  metaList: Array<{
    id: number;
    startTime: number;
    endTime: number;
    audioDuration?: number;
    hasAudio: boolean;
    dubStartOffset?: number;
    freezeExtend?: boolean;
    shortSpeedUp?: boolean;
    manualVideoSpeed?: number;
    manualFreezes?: DubbingSegment["manualFreezes"];
    syncStatus: DubbingSegment["syncStatus"];
    waveformAnalysis?: AudioWaveformAnalysis;
  }>
): DubbingSegment[] {
  return metaList.map((m) => ({
    id: m.id,
    startTime: m.startTime,
    endTime: m.endTime,
    text: "",
    voice: "M2",
    speed: 1.0,
    steps: 5,
    syncStatus: m.syncStatus,
    audioDuration: m.audioDuration,
    audioBuffer: m.hasAudio
      ? ({ duration: m.audioDuration ?? 0 } as unknown as AudioBuffer)
      : undefined,
    freezeExtend: m.freezeExtend,
    shortSpeedUp: m.shortSpeedUp,
    manualVideoSpeed: m.manualVideoSpeed,
    manualFreezes: m.manualFreezes,
    waveformAnalysis:
      m.waveformAnalysis ??
      (m.dubStartOffset !== undefined ? { dubStartOffset: m.dubStartOffset } : undefined),
    selected: false,
  }));
}

self.onmessage = (e: MessageEvent<WorkerInMessage>) => {
  const msg = e.data;
  if (!msg) return;

  try {
    if (msg.type === "CACHE_MEDIA_PCM") {
      if (!msg.payload) {
        cachedOrigPCM = null;
      } else {
        const left = new Float32Array(msg.payload.left);
        const right = msg.payload.right ? new Float32Array(msg.payload.right) : left;
        cachedOrigPCM = { left, right, sampleRate: msg.payload.sampleRate };
      }
      self.postMessage({ id: msg.id, ok: true, result: true });
      return;
    }

    if (msg.type === "CACHE_BG_PCM") {
      if (!msg.payload) {
        cachedBgPCM = null;
      } else {
        const left = new Float32Array(msg.payload.left);
        const right = msg.payload.right ? new Float32Array(msg.payload.right) : left;
        cachedBgPCM = { left, right, sampleRate: msg.payload.sampleRate };
      }
      self.postMessage({ id: msg.id, ok: true, result: true });
      return;
    }

    if (msg.type === "ALIGN_BG") {
      const res: BgAlignmentResult =
        cachedOrigPCM && cachedBgPCM
          ? alignBackgroundAudioPCM(cachedOrigPCM, cachedBgPCM)
          : { offsetSec: 0, confidence: 0, energyScale: 1.0 };
      self.postMessage({ id: msg.id, ok: true, result: res });
      return;
    }

    if (msg.type === "ANALYZE_WAVEFORMS") {
      if (!cachedOrigPCM) {
        self.postMessage({ id: msg.id, ok: true, result: [] });
        return;
      }
      const origBufLike = stereoPCMToBufferLike(cachedOrigPCM);
      const dualStem =
        msg.payload.useDualStem && cachedBgPCM
          ? {
              bgBuffer: stereoPCMToBufferLike(cachedBgPCM),
              bgOffsetSec: msg.payload.bgOffsetSec,
              energyScale: msg.payload.energyScale,
            }
          : undefined;

      const map = analyzeSegmentsWaveforms(origBufLike, msg.payload.segments, dualStem);
      self.postMessage({
        id: msg.id,
        ok: true,
        result: Array.from(map.entries()),
      });
      return;
    }

    if (msg.type === "RENDER_BG_TIMELINE") {
      if (!cachedBgPCM || !msg.payload.config.enabled) {
        self.postMessage({ id: msg.id, ok: true, result: null });
        return;
      }
      const lightSegs = reconstructLightweightSegments(msg.payload.segmentsMeta);
      const rendered = renderTimelineBackgroundTrack(
        cachedBgPCM,
        msg.payload.chunks,
        msg.payload.renderDuration,
        lightSegs,
        msg.payload.config,
        msg.payload.sampleRate,
        cachedOrigPCM ?? undefined
      );
      const leftBuf = rendered.left.buffer as ArrayBuffer;
      const rightBuf = rendered.right.buffer as ArrayBuffer;
      const transfer: Transferable[] =
        leftBuf === rightBuf ? [leftBuf] : [leftBuf, rightBuf];

      self.postMessage(
        {
          id: msg.id,
          ok: true,
          result: {
            left: leftBuf,
            right: rightBuf,
            sampleRate: rendered.sampleRate,
          },
        },
        transfer
      );
      return;
    }

    if (msg.type === "STITCH_WAV") {
      const clips: StitchedClipInput[] = msg.payload.clips.map((c) => {
        const left = new Float32Array(c.left);
        const right = c.right ? new Float32Array(c.right) : left;
        return {
          startAtSec: c.startAtSec,
          pcm: { left, right, sampleRate: c.sampleRate },
        };
      });
      const lightSegs = reconstructLightweightSegments(msg.payload.segmentsMeta);
      const wavBuffer = mixTimelinePCMToWav({
        clips,
        segmentsMeta: lightSegs,
        chunks: msg.payload.chunks,
        sourceSpan: msg.payload.sourceSpan,
        renderDuration: msg.payload.renderDuration,
        sampleRate: msg.payload.sampleRate,
        bgPCM: cachedBgPCM ?? undefined,
        bgConfig: msg.payload.bgConfig,
        origPCM: cachedOrigPCM ?? undefined,
        origVolume: msg.payload.origVolume,
      });

      self.postMessage({ id: msg.id, ok: true, result: wavBuffer }, [wavBuffer]);
      return;
    }
  } catch (err) {
    self.postMessage({
      id: msg.id,
      ok: false,
      error: err instanceof Error ? err.message : String(err),
    });
  }
};
