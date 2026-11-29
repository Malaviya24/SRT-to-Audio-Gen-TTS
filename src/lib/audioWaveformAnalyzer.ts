import type { DubbingSegment, AudioWaveformAnalysis } from "@/types/dubbing";

/**
 * Two-Pass Global-Calibrated Deep Acoustic Waveform Analyzer
 *
 * Pass 1: Calibrates background noise / BGM floor across the entire media AudioBuffer
 * using high-pass vocal pre-emphasis (so bass BGM / continuous-speech segments don't
 * corrupt the local noise threshold).
 *
 * Pass 2: Runs 10ms hysteresis Voice Activity Detection (VAD) on each segment window
 * to pinpoint exact voice onset, offset, active spoken duration, leading intro pause,
 * and trailing visual pause.
 */

export interface GlobalAudioProfile {
  noiseFloorRMS: number;
  speechFloorRMS: number;
  voiceThreshold: number;
}

export interface DualStemContext {
  bgBuffer: AudioBuffer;
  bgOffsetSec: number;
  energyScale?: number;
}

export interface SegmentWaveformMetrics {
  speechStart: number;
  speechEnd: number;
  speechDuration: number;
  activeSpeechDur: number;
  leadingSilence: number;
  silenceAfter: number;
  internalPauses: number[];
  avgRMS: number;
  hasVoice: boolean;
}

/**
 * Mix stereo -> mono sample helper with optional 1st-order vocal pre-emphasis.
 */
function computeFrameVocalRMS(
  ch0: Float32Array,
  ch1: Float32Array | null,
  startIdx: number,
  frameSize: number,
  bufLen: number
): { rawRMS: number; vocalRMS: number } {
  const limit = Math.min(frameSize, bufLen - startIdx);
  if (limit <= 1 || startIdx < 0) return { rawRMS: 0, vocalRMS: 0 };

  let sumSq = 0;
  let vocalSumSq = 0;
  let prevSample =
    ch1 !== null
      ? 0.5 * (ch0[startIdx] + ch1[startIdx])
      : ch0[startIdx];

  for (let i = 0; i < limit; i++) {
    const idx = startIdx + i;
    const sample = ch1 !== null ? 0.5 * (ch0[idx] + ch1[idx]) : ch0[idx];
    sumSq += sample * sample;
    // Pre-emphasis filter suppresses low-frequency rumble/music & highlights vocal formants
    const emph = sample - 0.92 * prevSample;
    vocalSumSq += emph * emph;
    prevSample = sample;
  }

  return {
    rawRMS: Math.sqrt(sumSq / limit),
    vocalRMS: Math.sqrt(vocalSumSq / limit),
  };
}

function getAlignedBgEnergyAtTime(
  dualStem: DualStemContext | undefined,
  sourceTimeSec: number,
  windowSec: number
): number {
  if (!dualStem) return 0;
  const bg = dualStem.bgBuffer;
  const bgSr = bg.sampleRate;
  const bgTime = sourceTimeSec + dualStem.bgOffsetSec;
  if (bgTime < 0 || bgTime >= bg.duration) return 0;

  const startIdx = Math.max(0, Math.floor(bgTime * bgSr));
  const frameSize = Math.max(64, Math.floor(bgSr * windowSec));
  if (startIdx + 2 >= bg.length) return 0;

  const ch0 = bg.getChannelData(0);
  const ch1 = bg.numberOfChannels > 1 ? bg.getChannelData(1) : null;
  const { rawRMS, vocalRMS } = computeFrameVocalRMS(
    ch0,
    ch1,
    startIdx,
    frameSize,
    bg.length
  );
  const scale = dualStem.energyScale ?? 1.0;
  return (0.45 * rawRMS + 0.55 * vocalRMS) * scale;
}

/**
 * Pass 1: Sample windows across the entire track to calibrate noise floor & speech gate.
 */
export function calibrateGlobalAudioProfile(
  audioBuffer: AudioBuffer,
  dualStem?: DualStemContext
): GlobalAudioProfile {
  const sampleRate = audioBuffer.sampleRate;
  const ch0 = audioBuffer.getChannelData(0);
  const ch1 = audioBuffer.numberOfChannels > 1 ? audioBuffer.getChannelData(1) : null;

  const winSec = 0.02;
  const frameSize = Math.max(64, Math.floor(sampleRate * winSec)); // 20ms
  const strideSamples = Math.max(frameSize, Math.floor(sampleRate * 0.05)); // step every 50ms
  const values: number[] = [];

  for (let pos = 0; pos + frameSize <= audioBuffer.length; pos += strideSamples) {
    const { vocalRMS, rawRMS } = computeFrameVocalRMS(
      ch0,
      ch1,
      pos,
      frameSize,
      audioBuffer.length
    );
    const origEnergy = 0.45 * rawRMS + 0.55 * vocalRMS;
    if (dualStem) {
      const bgEnergy = getAlignedBgEnergyAtTime(dualStem, pos / sampleRate, winSec);
      values.push(Math.max(0, origEnergy - 0.92 * bgEnergy));
    } else {
      values.push(origEnergy);
    }
  }

  if (values.length === 0) {
    return { noiseFloorRMS: 0.004, speechFloorRMS: 0.03, voiceThreshold: 0.01 };
  }

  values.sort((a, b) => a - b);
  const p12 = values[Math.floor(values.length * 0.12)] ?? 0;
  const p85 = values[Math.floor(values.length * 0.85)] ?? 0;

  // If track has continuous sound everywhere (p12 ~ p85), guard noise floor below p85 * 0.35
  const effectiveNoise = Math.min(p12, p85 * 0.35);
  const spread = Math.max(0.005, p85 - effectiveNoise);
  const voiceThreshold = Math.max(0.005, effectiveNoise + spread * 0.18);

  return {
    noiseFloorRMS: Number(effectiveNoise.toFixed(5)),
    speechFloorRMS: Number(p85.toFixed(5)),
    voiceThreshold: Number(voiceThreshold.toFixed(5)),
  };
}

/**
 * Pass 2: Analyze an AudioBuffer slice [startTime, endTime] using global calibration + hysteresis VAD.
 */
export function analyzeAudioRange(
  audioBuffer: AudioBuffer,
  startTime: number,
  endTime: number,
  globalProfile?: GlobalAudioProfile,
  dualStem?: DualStemContext
): SegmentWaveformMetrics {
  const profile = globalProfile ?? calibrateGlobalAudioProfile(audioBuffer, dualStem);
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
      activeSpeechDur: windowDuration,
      leadingSilence: 0,
      silenceAfter: 0,
      internalPauses: [],
      avgRMS: 0,
      hasVoice: false,
    };
  }

  const ch0 = audioBuffer.getChannelData(0);
  const ch1 = audioBuffer.numberOfChannels > 1 ? audioBuffer.getChannelData(1) : null;

  const winSec = 0.02;
  const frameSize = Math.max(64, Math.floor(sampleRate * winSec)); // 20ms window
  const hopSize = Math.max(32, Math.floor(sampleRate * 0.01)); // 10ms hop
  const numFrames = Math.max(1, Math.floor((numSamples - frameSize) / hopSize) + 1);

  const combinedRMS = new Float32Array(numFrames);
  const bgRMS = new Float32Array(numFrames);
  let totalRMS = 0;

  for (let f = 0; f < numFrames; f++) {
    const offset = startSample + f * hopSize;
    const { rawRMS, vocalRMS } = computeFrameVocalRMS(
      ch0,
      ch1,
      offset,
      frameSize,
      audioBuffer.length
    );
    const origEnergy = 0.45 * rawRMS + 0.55 * vocalRMS;
    if (dualStem) {
      const bgVal = getAlignedBgEnergyAtTime(dualStem, offset / sampleRate, winSec);
      bgRMS[f] = bgVal;
      const isolated = Math.max(0, origEnergy - 0.92 * bgVal);
      combinedRMS[f] = isolated;
      totalRMS += isolated;
    } else {
      combinedRMS[f] = origEnergy;
      totalRMS += origEnergy;
    }
  }

  const avgRMS = totalRMS / numFrames;

  // Also check local peak in case segment speaks softer than rest of track
  let localMax = 0;
  for (let f = 0; f < numFrames; f++) {
    if (combinedRMS[f] > localMax) localMax = combinedRMS[f];
  }

  const baseThresh = Math.min(
    profile.voiceThreshold,
    Math.max(0.005, profile.noiseFloorRMS + (localMax - profile.noiseFloorRMS) * 0.25)
  );
  const onsetThresh = baseThresh * 1.15;
  const sustainThresh = baseThresh * 0.78;
  const hangoverFrames = Math.max(2, Math.floor(0.14 / 0.01)); // 140ms consonant hold

  const isVoice = new Uint8Array(numFrames);
  let active = false;
  let hangover = 0;

  for (let f = 0; f < numFrames; f++) {
    const e = combinedRMS[f];
    if (!active) {
      if (e >= onsetThresh) {
        active = true;
        hangover = hangoverFrames;
        isVoice[f] = 1;
      }
    } else {
      if (e >= sustainThresh) {
        hangover = hangoverFrames;
        isVoice[f] = 1;
      } else if (hangover > 0) {
        hangover--;
        isVoice[f] = 1;
      } else {
        active = false;
      }
    }
  }

  // Rewind final tail frames where energy was strictly hangover padding (not actual sound)
  let firstVoice = -1;
  let lastVoice = -1;
  let voicedCount = 0;
  for (let f = 0; f < numFrames; f++) {
    if (isVoice[f]) {
      if (firstVoice === -1) firstVoice = f;
      if (combinedRMS[f] >= sustainThresh) {
        lastVoice = f;
      }
      voicedCount++;
    }
  }

  if (firstVoice === -1 || lastVoice === -1 || voicedCount < 4) {
    return {
      speechStart: clampedStart,
      speechEnd: clampedEnd,
      speechDuration: 0,
      activeSpeechDur: 0,
      leadingSilence: 0,
      silenceAfter: Number(windowDuration.toFixed(2)),
      internalPauses: [],
      avgRMS: Number(avgRMS.toFixed(4)),
      hasVoice: false,
    };
  }

  // Detect internal silent/breath pauses (>= 220ms) between firstVoice and lastVoice
  // so long overruns can place smooth Freeze+Zoom breaks on real pauses instead of dumping all at end
  const pauseCandidates: Array<{ mid: number; score: number }> = [];
  let silenceRunStart = -1;
  for (let f = firstVoice; f <= lastVoice; f++) {
    if (!isVoice[f]) {
      if (silenceRunStart === -1) silenceRunStart = f;
    } else {
      if (silenceRunStart !== -1) {
        const lenFrames = f - silenceRunStart;
        const durSec = (lenFrames * hopSize) / sampleRate;
        if (durSec >= 0.22) {
          const midFrame = silenceRunStart + lenFrames * 0.5;
          const midSec = clampedStart + (midFrame * hopSize) / sampleRate;
          if (midSec > clampedStart + 1.2 && midSec < clampedEnd - 1.2) {
            let bgAtMid = 0;
            if (dualStem) {
              const f0 = Math.max(0, Math.floor(midFrame) - 10);
              const f1 = Math.min(numFrames - 1, Math.floor(midFrame) + 10);
              for (let bf = f0; bf <= f1; bf++) {
                if (bgRMS[bf] > bgAtMid) bgAtMid = bgRMS[bf];
              }
            }
            // Prefer quieter BGM/SFX regions over loud explosions or drum hits when placing freeze anchors
            const score = durSec / (1 + bgAtMid * 8);
            pauseCandidates.push({ mid: Number(midSec.toFixed(2)), score });
          }
        }
        silenceRunStart = -1;
      }
    }
  }

  // Pick top up to 3 highest-scoring well-spaced internal pauses (>= 2.2s apart)
  const internalPauses: number[] = [];
  for (const cand of pauseCandidates.sort((a, b) => b.score - a.score)) {
    if (internalPauses.every((t) => Math.abs(t - cand.mid) >= 2.2)) {
      internalPauses.push(cand.mid);
    }
    if (internalPauses.length >= 3) break;
  }
  internalPauses.sort((a, b) => a - b);

  const speechStart = clampedStart + (firstVoice * hopSize) / sampleRate;
  const speechEnd = Math.min(
    clampedEnd,
    clampedStart + ((lastVoice * hopSize + frameSize) / sampleRate)
  );
  const speechDuration = Math.max(0.05, speechEnd - speechStart);
  const activeSpeechDur = Math.min(
    speechDuration,
    (voicedCount * hopSize) / sampleRate
  );
  const leadingSilence = Math.max(0, speechStart - clampedStart);
  const silenceAfter = Math.max(0, clampedEnd - speechEnd);

  return {
    speechStart: Number(speechStart.toFixed(2)),
    speechEnd: Number(speechEnd.toFixed(2)),
    speechDuration: Number(speechDuration.toFixed(2)),
    activeSpeechDur: Number(activeSpeechDur.toFixed(2)),
    leadingSilence: Number(leadingSilence.toFixed(2)),
    silenceAfter: Number(silenceAfter.toFixed(2)),
    internalPauses,
    avgRMS: Number(avgRMS.toFixed(4)),
    hasVoice: true,
  };
}

/**
 * Deeply analyze all segments across the decoded AudioBuffer using calibrated global profile.
 */
export function analyzeSegmentsWaveforms(
  audioBuffer: AudioBuffer,
  segments: DubbingSegment[],
  dualStem?: DualStemContext
): Map<number, AudioWaveformAnalysis> {
  const resultMap = new Map<number, AudioWaveformAnalysis>();
  const globalProfile = calibrateGlobalAudioProfile(audioBuffer, dualStem);

  for (const seg of segments) {
    const metrics = analyzeAudioRange(
      audioBuffer,
      seg.startTime,
      seg.endTime,
      globalProfile,
      dualStem
    );

    resultMap.set(seg.id, {
      origSpeechStart: metrics.speechStart,
      origSpeechEnd: metrics.speechEnd,
      origSpeechDuration: metrics.speechDuration,
      origActiveSpeechDur: metrics.activeSpeechDur,
      origLeadingSilence: metrics.leadingSilence,
      origSilenceAfter: metrics.silenceAfter,
      origInternalPauses: metrics.internalPauses,
      origAvgRMS: metrics.avgRMS,
      usedUvrSubtraction: Boolean(dualStem),
    });
  }

  return resultMap;
}
