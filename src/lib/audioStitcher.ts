import type { DubbingSegment } from "@/types/dubbing";
import {
  getFreezePoints,
  getSpeedUpRanges,
  getCumulativeFreezeOffset,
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
 * Stitch all segment AudioBuffers onto a timeline and export as 16-bit PCM WAV.
 */
export async function stitchAudio(
  segments: DubbingSegment[],
  totalDuration: number,
  sampleRate = 44100
): Promise<ArrayBuffer> {
  const freezePoints = getFreezePoints(segments);
  const speedUpRanges = getSpeedUpRanges(segments);
  const totalFreeze = freezePoints.reduce((acc, fp) => acc + fp.duration, 0);
  const totalSaved = speedUpRanges.reduce((acc, sr) => acc + sr.timeSaved, 0);

  const maxSegEnd = segments.reduce((max, seg) => {
    const offset = getCumulativeFreezeOffset(
      freezePoints,
      seg.startTime,
      seg.id,
      speedUpRanges
    );
    const start = Math.max(0, seg.startTime + offset);
    const segEnd = seg.audioBuffer
      ? start + seg.audioBuffer.duration
      : seg.endTime + offset;
    return Math.max(max, segEnd);
  }, 0);

  const renderDuration = Math.max(totalDuration + totalFreeze - totalSaved, maxSegEnd, 1);
  const frameCount = Math.ceil(renderDuration * sampleRate);
  const offlineCtx = new OfflineAudioContext(2, frameCount, sampleRate);

  for (const seg of segments) {
    if (!seg.audioBuffer) continue;
    const offset = getCumulativeFreezeOffset(
      freezePoints,
      seg.startTime,
      seg.id,
      speedUpRanges
    );
    const source = offlineCtx.createBufferSource();
    source.buffer = seg.audioBuffer;
    source.connect(offlineCtx.destination);
    source.start(Math.max(0, seg.startTime + offset));
  }

  const rendered = await offlineCtx.startRendering();
  return encodeWav16BitPCM(rendered);
}
