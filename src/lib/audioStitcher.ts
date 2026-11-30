import type { BackgroundAudioConfig, DubbingSegment } from "@/types/dubbing";
import {
  getFreezePoints,
  getSpeedUpRanges,
  buildTimelineChunks,
  mapSourceStartToOutputTime,
  type TimelineChunk,
} from "@/lib/syncEngine";
import {
  audioBufferToStereoPCM,
  renderTimelineBackgroundTrack,
  renderTimelineOriginalTrack,
  resampleStereoPCM,
  type StereoPCM,
} from "@/lib/bgAudioProcessor";

function softLimitSample(v: number): number {
  const abs = Math.abs(v);
  if (abs <= 0.92) return v;
  return Math.sign(v) * (0.92 + 0.08 * Math.tanh((abs - 0.92) / 0.25));
}

export function encodeStereoPCMToWav(
  left: Float32Array,
  right: Float32Array,
  sampleRate = 44100
): ArrayBuffer {
  const numChannels = 2;
  const numFrames = left.length;
  const bytesPerSample = 2;
  const blockAlign = numChannels * bytesPerSample;
  const dataByteLength = numFrames * blockAlign;
  const buffer = new ArrayBuffer(44 + dataByteLength);
  const view = new DataView(buffer);

  const writeString = (offset: number, str: string) => {
    for (let i = 0; i < str.length; i++) {
      view.setUint8(offset + i, str.charCodeAt(i));
    }
  };

  writeString(0, "RIFF");
  view.setUint32(4, 36 + dataByteLength, true);
  writeString(8, "WAVE");
  writeString(12, "fmt ");
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true); // PCM
  view.setUint16(22, numChannels, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * blockAlign, true);
  view.setUint16(32, blockAlign, true);
  view.setUint16(34, 16, true);
  writeString(36, "data");
  view.setUint32(40, dataByteLength, true);

  let offset = 44;
  for (let i = 0; i < numFrames; i++) {
    const sL = Math.max(-1, Math.min(1, left[i]));
    view.setInt16(offset, sL < 0 ? sL * 0x8000 : sL * 0x7fff, true);
    offset += 2;

    const sR = Math.max(-1, Math.min(1, right[i]));
    view.setInt16(offset, sR < 0 ? sR * 0x8000 : sR * 0x7fff, true);
    offset += 2;
  }

  return buffer;
}

export interface StitchedClipInput {
  startAtSec: number;
  pcm: StereoPCM;
}

/**
 * Pure Float32Array timeline mixer + WAV encoder (runs identically inside Web Workers,
 * main thread, or Node.js without needing OfflineAudioContext).
 */
export function mixTimelinePCMToWav(params: {
  clips: StitchedClipInput[];
  segmentsMeta: DubbingSegment[];
  chunks: TimelineChunk[];
  sourceSpan: number;
  renderDuration: number;
  sampleRate: number;
  bgPCM?: StereoPCM;
  bgConfig?: BackgroundAudioConfig;
  origPCM?: StereoPCM;
  origVolume?: number;
}): ArrayBuffer {
  const {
    clips,
    segmentsMeta,
    chunks,
    sourceSpan,
    renderDuration,
    sampleRate,
    bgPCM,
    bgConfig,
    origPCM,
    origVolume = 0,
  } = params;

  const frameCount = Math.max(1, Math.ceil(renderDuration * sampleRate));
  const outL = new Float32Array(frameCount);
  const outR = new Float32Array(frameCount);

  // Mix synthesized speech clips at exact sample-accurate start positions
  for (const clip of clips) {
    const resampled = resampleStereoPCM(clip.pcm, sampleRate);
    const startIdx = Math.max(0, Math.round(clip.startAtSec * sampleRate));
    const maxCopy = Math.min(resampled.left.length, frameCount - startIdx);
    for (let i = 0; i < maxCopy; i++) {
      outL[startIdx + i] += resampled.left[i];
      outR[startIdx + i] += resampled.right[i];
    }
  }

  const timelineChunksForAudio =
    chunks.length > 0 ? chunks : buildTimelineChunks([], [], sourceSpan);

  if (origPCM && origVolume > 0.005) {
    const renderedOrig = renderTimelineOriginalTrack(
      origPCM,
      timelineChunksForAudio,
      renderDuration,
      origVolume,
      sampleRate
    );
    const mixLen = Math.min(outL.length, renderedOrig.left.length);
    for (let i = 0; i < mixLen; i++) {
      outL[i] += renderedOrig.left[i];
      outR[i] += renderedOrig.right[i];
    }
  }

  if (bgPCM && bgConfig?.enabled) {
    const renderedBg = renderTimelineBackgroundTrack(
      bgPCM,
      timelineChunksForAudio,
      renderDuration,
      segmentsMeta,
      bgConfig,
      sampleRate,
      origPCM
    );
    const mixLen = Math.min(outL.length, renderedBg.left.length);
    for (let i = 0; i < mixLen; i++) {
      outL[i] += renderedBg.left[i];
      outR[i] += renderedBg.right[i];
    }
  }

  for (let i = 0; i < outL.length; i++) {
    outL[i] = softLimitSample(outL[i]);
    outR[i] = softLimitSample(outR[i]);
  }

  return encodeStereoPCMToWav(outL, outR, sampleRate);
}

/**
 * Compute shared timeline chunks, sourceSpan, renderDuration, and per-segment start times.
 */
export function prepareExportTimelinePlan(
  segments: DubbingSegment[],
  totalDuration: number,
  bgDuration = 0,
  origDuration = 0
) {
  const freezePoints = getFreezePoints(segments);
  const speedUpRanges = getSpeedUpRanges(segments);
  const maxSegBound = segments.reduce((m, s) => Math.max(m, s.endTime), 0);
  const sourceSpan = Math.max(
    totalDuration || 0,
    maxSegBound,
    origDuration,
    bgDuration
  );
  const hasEdits = freezePoints.length > 0 || speedUpRanges.length > 0;
  const chunks = hasEdits
    ? buildTimelineChunks(freezePoints, speedUpRanges, sourceSpan)
    : [];

  const getStartAt = (seg: DubbingSegment) => {
    const base = hasEdits
      ? mapSourceStartToOutputTime(chunks, seg.startTime, seg.id)
      : seg.startTime;
    const delay = seg.waveformAnalysis?.dubStartOffset ?? 0;
    return Math.max(0, base + delay);
  };

  const timelineEnd =
    chunks.length > 0 ? chunks[chunks.length - 1].outputEnd : sourceSpan;

  const maxSegEnd = segments.reduce((max, seg) => {
    const start = getStartAt(seg);
    const segEnd = seg.audioBuffer
      ? start + seg.audioBuffer.duration
      : start + Math.max(0, seg.endTime - seg.startTime);
    return Math.max(max, segEnd);
  }, 0);

  const renderDuration = Math.max(timelineEnd, maxSegEnd, 1);
  return { chunks, sourceSpan, renderDuration, getStartAt };
}

/**
 * Stitch all segment AudioBuffers (plus optional pre-dubbed/original media stem
 * and timeline-synced UVR background track) onto a frame-exact exported timeline.
 */
export async function stitchAudio(
  segments: DubbingSegment[],
  totalDuration: number,
  sampleRate = 44100,
  bgAudio?: { buffer: AudioBuffer; config: BackgroundAudioConfig },
  originalAudio?: { buffer: AudioBuffer; volume: number }
): Promise<ArrayBuffer> {
  const { chunks, sourceSpan, renderDuration, getStartAt } =
    prepareExportTimelinePlan(
      segments,
      totalDuration,
      bgAudio?.buffer.duration ?? 0,
      originalAudio?.buffer.duration ?? 0
    );

  const clips: StitchedClipInput[] = [];
  for (const seg of segments) {
    if (!seg.audioBuffer) continue;
    clips.push({
      startAtSec: getStartAt(seg),
      pcm: audioBufferToStereoPCM(seg.audioBuffer),
    });
  }

  return mixTimelinePCMToWav({
    clips,
    segmentsMeta: segments,
    chunks,
    sourceSpan,
    renderDuration,
    sampleRate,
    bgPCM: bgAudio ? audioBufferToStereoPCM(bgAudio.buffer) : undefined,
    bgConfig: bgAudio?.config,
    origPCM: originalAudio ? audioBufferToStereoPCM(originalAudio.buffer) : undefined,
    origVolume: originalAudio?.volume ?? 0,
  });
}
