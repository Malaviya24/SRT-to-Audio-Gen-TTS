import type { DubbingSegment } from "@/types/dubbing";
import {
  getFreezePoints,
  getSpeedUpRanges,
  buildTimelineChunks,
  mapSourceStartToOutputTime,
} from "@/lib/syncEngine";

function encodeWav16BitPCM(audioBuffer: AudioBuffer): ArrayBuffer {
  const numChannels = audioBuffer.numberOfChannels;
  const sampleRate = audioBuffer.sampleRate;
  const numFrames = audioBuffer.length;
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
  writeString(28, "");
  view.setUint32(28, sampleRate * blockAlign, true);
  view.setUint16(32, blockAlign, true);
  view.setUint16(34, 16, true);
  writeString(36, "data");
  view.setUint32(40, dataByteLength, true);

  const channels: Float32Array[] = [];
  for (let ch = 0; ch < numChannels; ch++) {
    channels.push(audioBuffer.getChannelData(ch));
  }

  let offset = 44;
  for (let i = 0; i < numFrames; i++) {
    for (let ch = 0; ch < numChannels; ch++) {
      const sample = Math.max(-1, Math.min(1, channels[ch][i]));
      view.setInt16(
        offset,
        sample < 0 ? sample * 0x8000 : sample * 0x7fff,
        true
      );
      offset += 2;
    }
  }

  return buffer;
}

/**
 * Stitch all segment AudioBuffers onto a frame-exact exported timeline as 16-bit PCM WAV.
 */
export async function stitchAudio(
  segments: DubbingSegment[],
  totalDuration: number,
  sampleRate = 44100
): Promise<ArrayBuffer> {
  const freezePoints = getFreezePoints(segments);
  const speedUpRanges = getSpeedUpRanges(segments);
  const maxSegBound = segments.reduce((m, s) => Math.max(m, s.endTime), 0);
  const sourceSpan = Math.max(totalDuration || 0, maxSegBound);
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
  const frameCount = Math.ceil(renderDuration * sampleRate);
  const offlineCtx = new OfflineAudioContext(2, frameCount, sampleRate);

  for (const seg of segments) {
    if (!seg.audioBuffer) continue;
    const source = offlineCtx.createBufferSource();
    source.buffer = seg.audioBuffer;
    source.connect(offlineCtx.destination);
    source.start(getStartAt(seg));
  }

  const rendered = await offlineCtx.startRendering();
  return encodeWav16BitPCM(rendered);
}
