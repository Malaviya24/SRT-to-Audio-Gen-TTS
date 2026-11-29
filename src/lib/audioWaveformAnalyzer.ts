import type { DubbingSegment, AudioWaveformAnalysis } from "@/types/dubbing";

/**
 * Deep Audio Waveform Analyzer
 * Analyzes original audio waveforms to extract voice activity, speech durations,
 * leading/trailing silences, and energy envelopes using fast client-side VAD.
 */

export interface SegmentWaveformMetrics {
  segmentId: number;
  origSpeechStart: number;
  origSpeechEnd: number;
  origSpeechDuration: number;
  origSilenceBefore: number;
  origSilenceAfter: number;
  origAvgRMS: number;
  hasVoiceActivity: boolean;
}

/**
 * Analyze an AudioBuffer within a given time range [startTime, endTime].
 * Uses short-time RMS energy with an adaptive noise floor to detect
 * actual speech boundaries and silence intervals.
 */
export function analyzeAudioRange(
  audioBuffer: AudioBuffer,
  startTime: number,
  endTime: number
): {
  speechStart: number;
  speechEnd: number;
  speechDuration: number;
  silenceBefore: number;
  silenceAfter: number;
  avgRMS: number;
  hasVoice: boolean;
} {
  const sampleRate = audioBuffer.sampleRate;
  const totalDuration = audioBuffer.duration;

  const clampedStart = Math.max(0, Math.min(totalDuration, startTime));
  const clampedEnd = Math.max(clampedStart + 0.05, Math.min(totalDuration, endTime));
  const windowDuration = clampedEnd - clampedStart;

  const startSample = Math.floor(clampedStart * sampleRate);
  const endSample = Math.min(audioBuffer.length, Math.floor(clampedEnd * sampleRate));
  const numSamples = endSample - startSample;

  if (numSamples <= 0) {
    return {
      speechStart: clampedStart,
      speechEnd: clampedEnd,
      speechDuration: windowDuration,
      silenceBefore: 0,
      silenceAfter: 0,
      avgRMS: 0,
      hasVoice: false,
    };
  }

  // Get first audio channel (or mixdown of stereo)
  const channelData0 = audioBuffer.getChannelData(0);
  const channelData1 = audioBuffer.numberOfChannels > 1 ? audioBuffer.getChannelData(1) : null;

  // Frame size: 25ms, hop: 10ms
  const frameSize = Math.max(64, Math.floor(sampleRate * 0.025));
  const hopSize = Math.max(32, Math.floor(sampleRate * 0.01));
  const numFrames = Math.max(1, Math.floor((numSamples - frameSize) / hopSize) + 1);

  const frameRMS = new Float32Array(numFrames);
  let totalRMS = 0;

  for (let f = 0; f < numFrames; f++) {
    const offset = startSample + f * hopSize;
    let sumSq = 0;
    const limit = Math.min(frameSize, audioBuffer.length - offset);

    if (channelData1) {
      for (let i = 0; i < limit; i++) {
        const val = 0.5 * (channelData0[offset + i] + channelData1[offset + i]);
        sumSq += val * val;
      }
    } else {
      for (let i = 0; i < limit; i++) {
        const val = channelData0[offset + i];
        sumSq += val * val;
      }
    }

    const rms = Math.sqrt(sumSq / Math.max(1, limit));
    frameRMS[f] = rms;
    totalRMS += rms;
  }

  const avgRMS = totalRMS / numFrames;

  // Dynamic noise threshold: 15th percentile energy + fixed floor
  const sortedRMS = Array.from(frameRMS).sort((a, b) => a - b);
  const p15 = sortedRMS[Math.floor(sortedRMS.length * 0.15)] || 0;
  const p85 = sortedRMS[Math.floor(sortedRMS.length * 0.85)] || 0;

  // Adaptive threshold: dynamic speech gate based on signal contrast
  const threshold = Math.max(0.008, p15 + (p85 - p15) * 0.22);

  // Identify voice activity frames with hangover smoothing (120ms smoothing)
  const hangoverFrames = Math.max(2, Math.floor(0.12 / 0.01));
  const isVoiceFrame = new Uint8Array(numFrames);

  let hangover = 0;
  for (let f = 0; f < numFrames; f++) {
    if (frameRMS[f] >= threshold) {
      isVoiceFrame[f] = 1;
      hangover = hangoverFrames;
    } else if (hangover > 0) {
      isVoiceFrame[f] = 1;
      hangover--;
    }
  }

  // Find first and last voice frame
  let firstVoice = -1;
  let lastVoice = -1;
  let totalVoiceFrames = 0;

  for (let f = 0; f < numFrames; f++) {
    if (isVoiceFrame[f]) {
      if (firstVoice === -1) firstVoice = f;
      lastVoice = f;
      totalVoiceFrames++;
    }
  }

  if (firstVoice === -1 || totalVoiceFrames < 3) {
    // No significant voice activity detected (pure silence or ambient noise)
    return {
      speechStart: clampedStart,
      speechEnd: clampedEnd,
      speechDuration: 0,
      silenceBefore: 0,
      silenceAfter: windowDuration,
      avgRMS,
      hasVoice: false,
    };
  }

  const speechStart = clampedStart + (firstVoice * hopSize) / sampleRate;
  const speechEnd = Math.min(
    clampedEnd,
    clampedStart + ((lastVoice * hopSize + frameSize) / sampleRate)
  );
  const speechDuration = Math.max(0.05, speechEnd - speechStart);
  const silenceBefore = Math.max(0, speechStart - clampedStart);
  const silenceAfter = Math.max(0, clampedEnd - speechEnd);

  return {
    speechStart: Number(speechStart.toFixed(2)),
    speechEnd: Number(speechEnd.toFixed(2)),
    speechDuration: Number(speechDuration.toFixed(2)),
    silenceBefore: Number(silenceBefore.toFixed(2)),
    silenceAfter: Number(silenceAfter.toFixed(2)),
    avgRMS: Number(avgRMS.toFixed(4)),
    hasVoice: true,
  };
}

/**
 * Deeply analyze all segments across the decoded AudioBuffer.
 * Returns a map of segmentId -> AudioWaveformAnalysis.
 */
export function analyzeSegmentsWaveforms(
  audioBuffer: AudioBuffer,
  segments: DubbingSegment[]
): Map<number, AudioWaveformAnalysis> {
  const resultMap = new Map<number, AudioWaveformAnalysis>();

  for (const seg of segments) {
    const metrics = analyzeAudioRange(audioBuffer, seg.startTime, seg.endTime);

    resultMap.set(seg.id, {
      origSpeechDuration: metrics.speechDuration,
      origSpeechStart: metrics.speechStart,
      origSpeechEnd: metrics.speechEnd,
      origSilenceAfter: metrics.silenceAfter,
      origAvgRMS: metrics.avgRMS,
    });
  }

  return resultMap;
}
