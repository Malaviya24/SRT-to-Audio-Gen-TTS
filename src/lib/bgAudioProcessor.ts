import type { BackgroundAudioConfig, DubbingSegment } from "@/types/dubbing";
import {
  mapSourceStartToOutputTime,
  type TimelineChunk,
} from "@/lib/syncEngine";

export interface StereoPCM {
  left: Float32Array;
  right: Float32Array;
  sampleRate: number;
}

export interface BgAlignmentResult {
  offsetSec: number;     // bgTime = sourceTime + offsetSec
  confidence: number;    // 0..1 peak normalized correlation
  energyScale: number;   // robust ratio origRMS / bgRMS for dual-stem subtraction
}

export function audioBufferToStereoPCM(buffer: AudioBuffer): StereoPCM {
  const sampleRate = buffer.sampleRate;
  const ch0 = buffer.getChannelData(0);
  const ch1 = buffer.numberOfChannels > 1 ? buffer.getChannelData(1) : ch0;
  return {
    left: ch0,
    right: ch1,
    sampleRate,
  };
}

/**
 * Resample stereo PCM linearly to targetRate when sample rates differ.
 */
export function resampleStereoPCM(pcm: StereoPCM, targetRate: number): StereoPCM {
  if (pcm.sampleRate === targetRate || pcm.left.length === 0) {
    return pcm;
  }
  const ratio = pcm.sampleRate / targetRate;
  const outLen = Math.max(1, Math.round(pcm.left.length / ratio));
  const outL = new Float32Array(outLen);
  const outR = new Float32Array(outLen);
  const maxIdx = pcm.left.length - 1;

  for (let i = 0; i < outLen; i++) {
    const pos = i * ratio;
    const idx = Math.floor(pos);
    const frac = pos - idx;
    const next = idx < maxIdx ? idx + 1 : maxIdx;
    outL[i] = pcm.left[idx] + (pcm.left[next] - pcm.left[idx]) * frac;
    outR[i] = pcm.right[idx] + (pcm.right[next] - pcm.right[idx]) * frac;
  }
  return { left: outL, right: outR, sampleRate: targetRate };
}

function mixToMono(pcm: StereoPCM): Float32Array {
  if (pcm.left === pcm.right) return pcm.left;
  const mono = new Float32Array(pcm.left.length);
  for (let i = 0; i < mono.length; i++) {
    mono[i] = 0.5 * (pcm.left[i] + pcm.right[i]);
  }
  return mono;
}

/**
 * Build an onset + sqrt-RMS acoustic envelope at a fixed hop duration.
 * Sqrt compression reduces vocal peak dominance so shared music & SFX patterns match cleanly.
 */
function buildCompressedEnvelope(
  mono: Float32Array,
  sampleRate: number,
  hopSec: number,
  winSec: number,
  maxDurationSec: number
): { env: Float32Array; onset: Float32Array; rawRms: Float32Array } {
  const hop = Math.max(1, Math.round(hopSec * sampleRate));
  const win = Math.max(hop, Math.round(winSec * sampleRate));
  const limitSamples = Math.min(
    mono.length,
    Math.floor(maxDurationSec * sampleRate)
  );
  const nFrames = Math.max(0, Math.floor((limitSamples - win) / hop) + 1);
  const env = new Float32Array(nFrames);
  const onset = new Float32Array(nFrames);
  const rawRms = new Float32Array(nFrames);

  let prev = 0;
  for (let f = 0; f < nFrames; f++) {
    const start = f * hop;
    const end = Math.min(limitSamples, start + win);
    let sumSq = 0;
    const count = Math.max(1, end - start);
    for (let i = start; i < end; i++) {
      const s = mono[i];
      sumSq += s * s;
    }
    const rms = Math.sqrt(sumSq / count);
    rawRms[f] = rms;
    const comp = Math.sqrt(rms);
    env[f] = comp;
    onset[f] = Math.max(0, comp - prev);
    prev = comp;
  }

  return { env, onset, rawRms };
}

function normalizedCorrelationAtLag(
  a: Float32Array,
  b: Float32Array,
  lagFrames: number
): { score: number; count: number } {
  const startA = Math.max(0, -lagFrames);
  const endA = Math.min(a.length, b.length - lagFrames);
  const count = endA - startA;
  if (count < 40) return { score: -1, count };

  let sumA = 0;
  let sumB = 0;
  for (let i = startA; i < endA; i++) {
    sumA += a[i];
    sumB += b[i + lagFrames];
  }
  const meanA = sumA / count;
  const meanB = sumB / count;

  let num = 0;
  let denA = 0;
  let denB = 0;
  for (let i = startA; i < endA; i++) {
    const da = a[i] - meanA;
    const db = b[i + lagFrames] - meanB;
    num += da * db;
    denA += da * da;
    denB += db * db;
  }
  const den = Math.sqrt(denA * denB);
  if (den < 1e-8) return { score: 0, count };
  return { score: num / den, count };
}

/**
 * Automatically align externally UVR-separated No-Vocal background audio
 * against the original video's mixed audio track using two-stage envelope + onset NCC.
 *
 * Sign convention:
 *   bgTime = sourceTime + offsetSec
 */
export function alignBackgroundAudioPCM(
  orig: StereoPCM,
  bg: StereoPCM,
  maxLagSec = 2.5,
  analysisWindowSec = 180
): BgAlignmentResult {
  const origMono = mixToMono(orig);
  const bgMono = mixToMono(bg);

  if (origMono.length < orig.sampleRate * 0.5 || bgMono.length < bg.sampleRate * 0.5) {
    return { offsetSec: 0, confidence: 0, energyScale: 1.0 };
  }

  // Stage 1: Coarse scan at 10ms hop, 20ms window
  const coarseHop = 0.01;
  const coarseA = buildCompressedEnvelope(origMono, orig.sampleRate, coarseHop, 0.02, analysisWindowSec);
  const coarseB = buildCompressedEnvelope(bgMono, bg.sampleRate, coarseHop, 0.02, analysisWindowSec);

  const maxCoarseLag = Math.round(maxLagSec / coarseHop);
  let bestCoarseLag = 0;
  let bestCoarseScore = -Infinity;

  for (let lag = -maxCoarseLag; lag <= maxCoarseLag; lag++) {
    const envCorr = normalizedCorrelationAtLag(coarseA.env, coarseB.env, lag);
    if (envCorr.count < 80) continue;
    const onsetCorr = normalizedCorrelationAtLag(coarseA.onset, coarseB.onset, lag);
    const score = 0.55 * envCorr.score + 0.45 * onsetCorr.score;
    if (score > bestCoarseScore) {
      bestCoarseScore = score;
      bestCoarseLag = lag;
    }
  }

  // Stage 2: Fine scan at 2ms hop around +/- 40ms of coarse peak
  const fineHop = 0.002;
  const coarseOffset = bestCoarseLag * coarseHop;
  const fineCenterLag = Math.round(coarseOffset / fineHop);
  const fineRadius = Math.round(0.04 / fineHop);

  const fineWindowSec = Math.min(analysisWindowSec, 90);
  const fineA = buildCompressedEnvelope(origMono, orig.sampleRate, fineHop, 0.012, fineWindowSec);
  const fineB = buildCompressedEnvelope(bgMono, bg.sampleRate, fineHop, 0.012, fineWindowSec);

  let bestFineLag = fineCenterLag;
  let bestFineScore = -Infinity;
  let bestEnvScore = 0;

  for (let lag = fineCenterLag - fineRadius; lag <= fineCenterLag + fineRadius; lag++) {
    const envCorr = normalizedCorrelationAtLag(fineA.env, fineB.env, lag);
    if (envCorr.count < 150) continue;
    const onsetCorr = normalizedCorrelationAtLag(fineA.onset, fineB.onset, lag);
    const score = 0.5 * envCorr.score + 0.5 * onsetCorr.score;
    if (score > bestFineScore) {
      bestFineScore = score;
      bestFineLag = lag;
      bestEnvScore = envCorr.score;
    }
  }

  const finalOffset = Number((bestFineLag * fineHop).toFixed(4));

  // Estimate robust energy scale (origRMS / bgRMS) over quiet-vocal active BG frames
  // Using 25th percentile naturally rejects loud vocal segments where orig >> bg.
  const alignedCoarseLag = Math.round(finalOffset / coarseHop);
  const startA = Math.max(0, -alignedCoarseLag);
  const endA = Math.min(coarseA.rawRms.length, coarseB.rawRms.length - alignedCoarseLag);
  const ratios: number[] = [];
  for (let i = startA; i < endA; i++) {
    const bgR = coarseB.rawRms[i + alignedCoarseLag];
    const origR = coarseA.rawRms[i];
    if (bgR > 0.012 && origR > 0.005) {
      ratios.push(origR / bgR);
    }
  }
  let energyScale = 1.0;
  if (ratios.length >= 10) {
    ratios.sort((x, y) => x - y);
    const p25 = ratios[Math.floor(ratios.length * 0.25)];
    energyScale = Math.max(0.55, Math.min(1.85, Number(p25.toFixed(3))));
  }

  const confidence = Math.max(
    0,
    Math.min(1, Number((0.6 * Math.max(0, bestFineScore) + 0.4 * Math.max(0, bestEnvScore)).toFixed(3)))
  );

  return {
    offsetSec: Math.abs(finalOffset) < 0.004 ? 0 : finalOffset,
    confidence,
    energyScale,
  };
}

export function alignBackgroundAudioBuffers(
  origBuffer: AudioBuffer,
  bgBuffer: AudioBuffer
): BgAlignmentResult {
  return alignBackgroundAudioPCM(
    audioBufferToStereoPCM(origBuffer),
    audioBufferToStereoPCM(bgBuffer)
  );
}

/**
 * Compute continuous 10ms RMS energy values from aligned BG stem aligned to original timeline
 * (bgTime = origTime + offsetSec). Returns one value per 10ms frame in [0, durationSec].
 */
export function buildAlignedBgEnergyTrack(
  bg: StereoPCM,
  offsetSec: number,
  durationSec: number,
  hopSec = 0.01,
  winSec = 0.02
): Float32Array {
  const nFrames = Math.max(0, Math.ceil(durationSec / hopSec));
  const rmsTrack = new Float32Array(nFrames);
  const winSamples = Math.max(1, Math.round(winSec * bg.sampleRate));
  const halfWin = Math.floor(winSamples / 2);
  const len = bg.left.length;
  const same = bg.left === bg.right;

  for (let f = 0; f < nFrames; f++) {
    const srcT = f * hopSec + offsetSec;
    if (srcT < -winSec || srcT * bg.sampleRate >= len + halfWin) continue;
    const center = Math.round(srcT * bg.sampleRate);
    const s = Math.max(0, center - halfWin);
    const e = Math.min(len, center + halfWin);
    if (e <= s) continue;
    let sumSq = 0;
    for (let i = s; i < e; i++) {
      const m = same ? bg.left[i] : 0.5 * (bg.left[i] + bg.right[i]);
      sumSq += m * m;
    }
    rmsTrack[f] = Math.sqrt(sumSq / (e - s));
  }

  return rmsTrack;
}

/**
 * Pitch-preserving WSOLA time-stretcher using a 44ms periodic Hann window (50% COLA = 1.000)
 * and +/-11ms waveform similarity correlation search.
 */
export function timeStretchWSOLAChannels(
  srcL: Float32Array,
  srcR: Float32Array,
  srcStartSample: number,
  srcEndSample: number,
  targetSamples: number,
  sampleRate: number
): { left: Float32Array; right: Float32Array } {
  const outL = new Float32Array(targetSamples);
  const outR = new Float32Array(targetSamples);
  if (targetSamples <= 0 || srcL.length === 0) {
    return { left: outL, right: outR };
  }

  const rawStart = Math.round(srcStartSample);
  const rawEnd = Math.max(rawStart + 1, Math.round(srcEndSample));
  const srcLen = rawEnd - rawStart;

  // Identity bypass when stretch is negligible (< 1.2%)
  if (Math.abs(targetSamples - srcLen) <= Math.max(8, Math.round(0.012 * targetSamples))) {
    for (let i = 0; i < targetSamples; i++) {
      const idx = rawStart + i;
      if (idx >= 0 && idx < srcL.length) {
        outL[i] = srcL[idx];
        outR[i] = srcR[idx];
      }
    }
    return { left: outL, right: outR };
  }

  // Even window length ~44ms for exact 50% Hann COLA
  let winLen = Math.round(0.044 * sampleRate);
  if (winLen % 2 !== 0) winLen += 1;
  winLen = Math.max(64, Math.min(winLen, Math.max(64, targetSamples)));
  if (winLen % 2 !== 0) winLen -= 1;

  const hopOut = winLen >> 1;
  const searchRadius = Math.round(0.011 * sampleRate);
  const hann = new Float32Array(winLen);
  for (let i = 0; i < winLen; i++) {
    hann[i] = 0.5 * (1 - Math.cos((2 * Math.PI * i) / winLen));
  }

  const norm = new Float32Array(targetSamples);
  let natContinuation = rawStart;
  const speedRatio = srcLen / targetSamples;
  const sameCh = srcL === srcR;

  const sampleMono = (idx: number): number => {
    if (idx < 0 || idx >= srcL.length) return 0;
    return sameCh ? srcL[idx] : 0.5 * (srcL[idx] + srcR[idx]);
  };

  for (let outPos = 0; outPos < targetSamples; outPos += hopOut) {
    const nominalIn = Math.round(rawStart + outPos * speedRatio);
    let bestIn = nominalIn;

    if (outPos > 0 && srcL.length > winLen + 4) {
      const lo = nominalIn - searchRadius;
      const hi = nominalIn + searchRadius;

      let bestCorr = -Infinity;
      let coarseBest = bestIn;
      for (let cand = lo; cand <= hi; cand += 3) {
        let num = 0;
        let denA = 0;
        let denB = 0;
        for (let k = 0; k < winLen; k += 2) {
          const tVal = sampleMono(natContinuation + k);
          const cVal = sampleMono(cand + k);
          num += tVal * cVal;
          denA += tVal * tVal;
          denB += cVal * cVal;
        }
        const den = Math.sqrt(denA * denB) + 1e-9;
        const ncc = num / den;
        if (ncc > bestCorr) {
          bestCorr = ncc;
          coarseBest = cand;
        }
      }

      bestIn = coarseBest;
      const refineLo = Math.max(lo, coarseBest - 2);
      const refineHi = Math.min(hi, coarseBest + 2);
      for (let cand = refineLo; cand <= refineHi; cand++) {
        let num = 0;
        let denA = 0;
        let denB = 0;
        for (let k = 0; k < winLen; k += 2) {
          const tVal = sampleMono(natContinuation + k);
          const cVal = sampleMono(cand + k);
          num += tVal * cVal;
          denA += tVal * tVal;
          denB += cVal * cVal;
        }
        const den = Math.sqrt(denA * denB) + 1e-9;
        const ncc = num / den;
        if (ncc > bestCorr) {
          bestCorr = ncc;
          bestIn = cand;
        }
      }
    }

    const validOut = Math.min(winLen, targetSamples - outPos);
    for (let k = 0; k < validOut; k++) {
      const w = hann[k];
      const idx = bestIn + k;
      const sL = idx >= 0 && idx < srcL.length ? srcL[idx] : 0;
      const sR = idx >= 0 && idx < srcR.length ? srcR[idx] : 0;
      outL[outPos + k] += sL * w;
      outR[outPos + k] += sR * w;
      norm[outPos + k] += w;
    }

    natContinuation = bestIn + hopOut;
  }

  for (let i = 0; i < targetSamples; i++) {
    const n = norm[i];
    if (n > 1e-4 && Math.abs(n - 1) > 1e-3) {
      outL[i] /= n;
      outR[i] /= n;
    }
  }

  return { left: outL, right: outR };
}

/**
 * Sustain ambient background audio cleanly across a Freeze+Zoom hold window using
 * equal-power cosine crossfaded slices of the trailing ambient bed (~1.4s max)
 * so music/room tone continues breathing smoothly instead of cutting to silence.
 */
function buildFreezeChunkChannels(
  srcL: Float32Array,
  srcR: Float32Array,
  srcStartSample: number,
  srcEndSample: number,
  totalOutSamples: number,
  freezeAnchorSample: number,
  sampleRate: number
): { left: Float32Array; right: Float32Array } {
  const outL = new Float32Array(totalOutSamples);
  const outR = new Float32Array(totalOutSamples);
  if (totalOutSamples <= 0 || srcL.length === 0) {
    return { left: outL, right: outR };
  }

  const rawStart = Math.round(srcStartSample);
  const rawEnd = Math.max(rawStart, Math.round(srcEndSample));
  const preLen = Math.min(totalOutSamples, rawEnd - rawStart);

  for (let i = 0; i < preLen; i++) {
    const idx = rawStart + i;
    if (idx >= 0 && idx < srcL.length) {
      outL[i] = srcL[idx];
      outR[i] = srcR[idx];
    }
  }

  const freezeLen = totalOutSamples - preLen;
  if (freezeLen <= 0) {
    return { left: outL, right: outR };
  }

  const anchor = Math.max(0, Math.min(srcL.length, Math.round(freezeAnchorSample)));
  const desiredBed = Math.round(1.4 * sampleRate);
  const minBed = Math.round(0.25 * sampleRate);
  let bedEnd = anchor;
  let bedStart = Math.max(0, bedEnd - desiredBed);
  if (bedEnd - bedStart < minBed) {
    bedStart = 0;
    bedEnd = Math.min(srcL.length, minBed);
  }
  const bedLen = bedEnd - bedStart;
  if (bedLen <= 64) {
    return { left: outL, right: outR };
  }

  const xfade = Math.min(
    Math.round(0.14 * sampleRate),
    Math.floor(bedLen / 3),
    Math.floor(freezeLen / 2)
  );
  const step = Math.max(1, bedLen - xfade);

  const holdL = new Float32Array(freezeLen);
  const holdR = new Float32Array(freezeLen);
  const sustainGain = 0.82;

  let writePos = 0;
  let firstTile = true;
  while (writePos < freezeLen) {
    const avail = Math.min(bedLen, freezeLen - writePos);
    for (let k = 0; k < avail; k++) {
      const sIdx = bedStart + k;
      const vL = srcL[sIdx] * sustainGain;
      const vR = srcR[sIdx] * sustainGain;
      if (!firstTile && xfade > 0 && k < xfade) {
        const theta = (0.5 * Math.PI * k) / xfade;
        const fadeIn = Math.sin(theta);
        const fadeOut = Math.cos(theta);
        holdL[writePos + k] = holdL[writePos + k] * fadeOut + vL * fadeIn;
        holdR[writePos + k] = holdR[writePos + k] * fadeOut + vR * fadeIn;
      } else {
        holdL[writePos + k] = vL;
        holdR[writePos + k] = vR;
      }
    }
    firstTile = false;
    writePos += step;
  }

  const joinFade = Math.min(Math.round(0.03 * sampleRate), preLen, freezeLen);
  for (let i = 0; i < freezeLen; i++) {
    outL[preLen + i] = holdL[i];
    outR[preLen + i] = holdR[i];
  }
  if (joinFade > 0) {
    for (let k = 0; k < joinFade; k++) {
      const t = k / joinFade;
      const tailL = preLen > 0 ? outL[preLen - 1] : 0;
      const tailR = preLen > 0 ? outR[preLen - 1] : 0;
      outL[preLen + k] = tailL * (1 - t) + holdL[k] * t;
      outR[preLen + k] = tailR * (1 - t) + holdR[k] * t;
    }
  }

  return { left: outL, right: outR };
}

function smoothDuckEnvelope(
  targetGain: Float32Array,
  hopSec: number
): Float32Array {
  const nFrames = targetGain.length;
  const attackCoeff = 1 - Math.exp(-hopSec / 0.032);
  const releaseCoeff = 1 - Math.exp(-hopSec / 0.115);
  const smoothed = new Float32Array(nFrames);
  let cur = targetGain[0];
  for (let f = 0; f < nFrames; f++) {
    const t = targetGain[f];
    const coeff = t < cur ? attackCoeff : releaseCoeff;
    cur += (t - cur) * coeff;
    smoothed[f] = cur;
  }
  return smoothed;
}

/**
 * Build a smooth per-10ms-frame auto-ducking gain envelope in the output timeline
 * dipping from `bgVolume` down to `duckVolume` during active dubbed Hindi speech.
 */
export function buildSpeechAutoDuckEnvelope(
  segments: DubbingSegment[],
  chunks: TimelineChunk[],
  totalOutputDuration: number,
  bgVolume: number,
  duckVolume: number,
  hopSec = 0.01
): Float32Array {
  const nFrames = Math.max(1, Math.ceil(totalOutputDuration / hopSec));
  const targetGain = new Float32Array(nFrames);
  targetGain.fill(bgVolume);

  const lookaheadSec = 0.06;
  const tailHoldSec = 0.14;

  for (const seg of segments) {
    if (!seg.audioBuffer || !seg.audioDuration || seg.audioDuration <= 0.02) continue;
    const base = mapSourceStartToOutputTime(chunks, seg.startTime, seg.id);
    const delay = seg.waveformAnalysis?.dubStartOffset ?? 0;
    const speechStart = Math.max(0, base + delay - lookaheadSec);
    const speechEnd = Math.min(totalOutputDuration, base + delay + seg.audioDuration + tailHoldSec);

    const fStart = Math.max(0, Math.floor(speechStart / hopSec));
    const fEnd = Math.min(nFrames, Math.ceil(speechEnd / hopSec));
    for (let f = fStart; f < fEnd; f++) {
      targetGain[f] = Math.min(targetGain[f], duckVolume);
    }
  }

  return smoothDuckEnvelope(targetGain, hopSec);
}

/**
 * When no TTS segments are present (e.g. mixing a pre-dubbed video with UVR BGM),
 * detect spoken dialogue regions directly from the media audio minus aligned UVR BGM
 * so the background track automatically ducks cleanly under speech.
 */
export function buildAcousticDuckEnvelope(
  origInput: StereoPCM,
  bgAlignedRef: StereoPCM | undefined,
  bgOffsetSec: number,
  totalOutputDuration: number,
  bgVolume: number,
  duckVolume: number,
  hopSec = 0.01
): Float32Array {
  const nFrames = Math.max(1, Math.ceil(totalOutputDuration / hopSec));
  const targetGain = new Float32Array(nFrames);
  targetGain.fill(bgVolume);

  if (origInput.left.length < origInput.sampleRate * 0.25) {
    return smoothDuckEnvelope(targetGain, hopSec);
  }

  const origSr = origInput.sampleRate;
  const winSamples = Math.max(32, Math.round(0.02 * origSr));
  const sameOrig = origInput.left === origInput.right;
  const bgSr = bgAlignedRef?.sampleRate ?? origSr;
  const bgLen = bgAlignedRef?.left.length ?? 0;
  const sameBg = bgAlignedRef ? bgAlignedRef.left === bgAlignedRef.right : true;

  const isoEnergy = new Float32Array(nFrames);
  const sortedVals: number[] = [];

  for (let f = 0; f < nFrames; f++) {
    const tSec = f * hopSec;
    const oStart = Math.floor(tSec * origSr);
    const oEnd = Math.min(origInput.left.length, oStart + winSamples);
    if (oEnd - oStart <= 1) continue;

    let oSum = 0;
    let prevO = sameOrig ? origInput.left[oStart] : 0.5 * (origInput.left[oStart] + origInput.right[oStart]);
    for (let i = oStart; i < oEnd; i++) {
      const m = sameOrig ? origInput.left[i] : 0.5 * (origInput.left[i] + origInput.right[i]);
      const e = m - 0.9 * prevO;
      oSum += e * e;
      prevO = m;
    }
    const oRms = Math.sqrt(oSum / (oEnd - oStart));

    let bgRms = 0;
    if (bgAlignedRef && bgLen > 4) {
      const bStart = Math.floor((tSec + bgOffsetSec) * bgSr);
      const bWin = Math.max(32, Math.round(0.02 * bgSr));
      if (bStart >= 0 && bStart + 2 < bgLen) {
        const bEnd = Math.min(bgLen, bStart + bWin);
        let bSum = 0;
        let prevB = sameBg ? bgAlignedRef.left[bStart] : 0.5 * (bgAlignedRef.left[bStart] + bgAlignedRef.right[bStart]);
        for (let i = bStart; i < bEnd; i++) {
          const m = sameBg ? bgAlignedRef.left[i] : 0.5 * (bgAlignedRef.left[i] + bgAlignedRef.right[i]);
          const e = m - 0.9 * prevB;
          bSum += e * e;
          prevB = m;
        }
        bgRms = Math.sqrt(bSum / (bEnd - bStart));
      }
    }

    const iso = Math.max(0, oRms - 0.75 * bgRms);
    isoEnergy[f] = iso;
    if (f % 4 === 0) sortedVals.push(iso);
  }

  if (sortedVals.length < 5) {
    return smoothDuckEnvelope(targetGain, hopSec);
  }

  sortedVals.sort((a, b) => a - b);
  const floor = Math.min(sortedVals[Math.floor(sortedVals.length * 0.15)] ?? 0, (sortedVals[Math.floor(sortedVals.length * 0.85)] ?? 0) * 0.35);
  const high = sortedVals[Math.floor(sortedVals.length * 0.85)] ?? 0;
  const thresh = Math.max(0.008, floor + (high - floor) * 0.24);
  const lookFrames = Math.ceil(0.06 / hopSec);
  const holdFrames = Math.ceil(0.18 / hopSec);

  let hold = 0;
  for (let f = 0; f < nFrames; f++) {
    if (isoEnergy[f] >= thresh) {
      hold = holdFrames;
      const startLook = Math.max(0, f - lookFrames);
      for (let k = startLook; k <= f; k++) {
        targetGain[k] = Math.min(targetGain[k], duckVolume);
      }
    } else if (hold > 0) {
      hold--;
      targetGain[f] = Math.min(targetGain[f], duckVolume);
    }
  }

  return smoothDuckEnvelope(targetGain, hopSec);
}

function renderPCMChunksToOutput(
  input: StereoPCM,
  chunks: TimelineChunk[],
  totalOutputDuration: number,
  offsetSec: number,
  sustainFreezeBed: boolean,
  targetSampleRate: number
): StereoPCM {
  const totalSamples = Math.max(1, Math.ceil(totalOutputDuration * targetSampleRate));
  const outL = new Float32Array(totalSamples);
  const outR = new Float32Array(totalSamples);
  if (input.left.length === 0) {
    return { left: outL, right: outR, sampleRate: targetSampleRate };
  }

  const resampled = resampleStereoPCM(input, targetSampleRate);
  const srcL = resampled.left;
  const srcR = resampled.right;
  const sr = targetSampleRate;
  const offsetSamples = Math.round(offsetSec * sr);
  const overlapBase = Math.round(0.01 * sr);
  let activePrevTail = 0;

  const activeChunks =
    chunks.length > 0
      ? chunks
      : [
          {
            index: 0,
            kind: "normal" as const,
            sourceStart: 0,
            sourceEnd: totalOutputDuration,
            speedFactor: 1.0,
            freezeDuration: 0,
            targetFrames: Math.round(totalOutputDuration * 30),
            realizedDuration: totalOutputDuration,
            outputStart: 0,
            outputEnd: totalOutputDuration,
          },
        ];

  for (let cIdx = 0; cIdx < activeChunks.length; cIdx++) {
    const ch = activeChunks[cIdx];
    const outStart = Math.max(0, Math.round(ch.outputStart * sr));
    const outEnd = Math.min(totalSamples, Math.round(ch.outputEnd * sr));
    const chunkOutSamples = outEnd - outStart;
    if (chunkOutSamples <= 0) {
      activePrevTail = 0;
      continue;
    }

    const nextCh = cIdx < activeChunks.length - 1 ? activeChunks[cIdx + 1] : undefined;
    const nextChunkLen = nextCh
      ? Math.max(0, Math.min(totalSamples, Math.round(nextCh.outputEnd * sr)) - Math.round(nextCh.outputStart * sr))
      : 0;
    const outTail =
      nextCh && nextChunkLen >= overlapBase * 4 && chunkOutSamples >= overlapBase * 4
        ? Math.min(overlapBase, totalSamples - outEnd)
        : 0;

    const srcStartSample = Math.round(ch.sourceStart * sr) + offsetSamples;
    const srcEndSample = Math.round(ch.sourceEnd * sr) + offsetSamples;
    const renderSamples = chunkOutSamples + outTail;

    let rendered: { left: Float32Array; right: Float32Array };
    if (ch.kind === "freeze") {
      if (sustainFreezeBed) {
        rendered = buildFreezeChunkChannels(
          srcL,
          srcR,
          srcStartSample,
          srcEndSample,
          renderSamples,
          srcEndSample,
          sr
        );
      } else {
        // Non-BG (original vocal stem): copy only pre-freeze segment cleanly, silence during hold
        rendered = buildFreezeChunkChannels(
          srcL,
          srcR,
          srcStartSample,
          srcEndSample,
          Math.max(1, srcEndSample - srcStartSample),
          srcEndSample,
          sr
        );
        const trimL = new Float32Array(renderSamples);
        const trimR = new Float32Array(renderSamples);
        const copyLen = Math.min(renderSamples, rendered.left.length);
        trimL.set(rendered.left.subarray(0, copyLen));
        trimR.set(rendered.right.subarray(0, copyLen));
        rendered = { left: trimL, right: trimR };
      }
    } else if (ch.kind === "speed" && Math.abs(ch.speedFactor - 1.0) > 0.02) {
      const rate = Math.max(0.25, ch.speedFactor);
      const tailSrc = Math.round(outTail * rate);
      rendered = timeStretchWSOLAChannels(
        srcL,
        srcR,
        srcStartSample,
        srcEndSample + tailSrc,
        renderSamples,
        sr
      );
    } else {
      // Normal 1.0x chunk: strict bit-exact copy (never run granular WSOLA on normal dialogue)
      const directL = new Float32Array(renderSamples);
      const directR = new Float32Array(renderSamples);
      for (let i = 0; i < renderSamples; i++) {
        const idx = srcStartSample + i;
        if (idx >= 0 && idx < srcL.length) {
          directL[i] = srcL[idx];
          directR[i] = srcR[idx];
        }
      }
      rendered = { left: directL, right: directR };
    }

    const fadeInLen = Math.min(activePrevTail, chunkOutSamples);
    for (let i = 0; i < chunkOutSamples; i++) {
      const g = fadeInLen > 0 && i < fadeInLen ? i / fadeInLen : 1.0;
      outL[outStart + i] += rendered.left[i] * g;
      outR[outStart + i] += rendered.right[i] * g;
    }
    if (outTail > 0) {
      for (let k = 0; k < outTail; k++) {
        const g = 1 - k / outTail;
        outL[outEnd + k] += rendered.left[chunkOutSamples + k] * g;
        outR[outEnd + k] += rendered.right[chunkOutSamples + k] * g;
      }
    }
    activePrevTail = outTail;
  }

  // Trailing samples after last chunk up to totalSamples
  const lastChunkEndSample =
    activeChunks.length > 0
      ? Math.round(activeChunks[activeChunks.length - 1].outputEnd * sr)
      : 0;
  if (lastChunkEndSample < totalSamples) {
    const lastSrcEnd =
      activeChunks.length > 0
        ? Math.round(activeChunks[activeChunks.length - 1].sourceEnd * sr) + offsetSamples
        : offsetSamples;
    const rem = totalSamples - lastChunkEndSample;
    for (let i = 0; i < rem; i++) {
      const idx = lastSrcEnd + i;
      if (idx >= 0 && idx < srcL.length) {
        outL[lastChunkEndSample + i] = srcL[idx];
        outR[lastChunkEndSample + i] = srcR[idx];
      }
    }
  }

  return { left: outL, right: outR, sampleRate: sr };
}

/**
 * Render the complete timeline-synchronized UVR background audio track matching every
 * Normal, Speed-Up (WSOLA pitch-preserved), and Freeze+Zoom (ambient bed sustained) chunk
 * in output timeline coordinates, with automatic ducking under dubbed TTS OR pre-dubbed dialogue.
 */
export function renderTimelineBackgroundTrack(
  bgInput: StereoPCM,
  chunks: TimelineChunk[],
  totalOutputDuration: number,
  segments: DubbingSegment[],
  config: BackgroundAudioConfig,
  targetSampleRate = 44100,
  origAudioForAutoDuck?: StereoPCM
): StereoPCM {
  const totalSamples = Math.max(1, Math.ceil(totalOutputDuration * targetSampleRate));
  if (!config.enabled || bgInput.left.length === 0) {
    return {
      left: new Float32Array(totalSamples),
      right: new Float32Array(totalSamples),
      sampleRate: targetSampleRate,
    };
  }

  const out = renderPCMChunksToOutput(
    bgInput,
    chunks,
    totalOutputDuration,
    config.syncOffsetSec,
    true,
    targetSampleRate
  );

  const hopSec = 0.01;
  const hopSamples = Math.round(hopSec * targetSampleRate);
  const hasTtsAudio = segments.some((s) => Boolean(s.audioBuffer));

  const env = hasTtsAudio
    ? buildSpeechAutoDuckEnvelope(
        segments,
        chunks,
        totalOutputDuration,
        config.volume,
        config.duckVolume,
        hopSec
      )
    : origAudioForAutoDuck
    ? buildAcousticDuckEnvelope(
        origAudioForAutoDuck,
        bgInput,
        config.syncOffsetSec,
        totalOutputDuration,
        config.volume,
        config.duckVolume,
        hopSec
      )
    : new Float32Array(Math.max(1, Math.ceil(totalOutputDuration / hopSec))).fill(
        config.volume
      );

  for (let i = 0; i < out.left.length; i++) {
    const fPos = i / hopSamples;
    const f0 = Math.min(env.length - 1, Math.floor(fPos));
    const f1 = Math.min(env.length - 1, f0 + 1);
    const frac = fPos - f0;
    const gain = env[f0] + (env[f1] - env[f0]) * frac;
    out.left[i] *= gain;
    out.right[i] *= gain;
  }

  return out;
}

/**
 * Render the uploaded media's own audio track onto the output timeline (used when mixing
 * pre-dubbed videos with UVR BG or keeping partial original room ambience).
 */
export function renderTimelineOriginalTrack(
  origInput: StereoPCM,
  chunks: TimelineChunk[],
  totalOutputDuration: number,
  volume: number,
  targetSampleRate = 44100
): StereoPCM {
  const totalSamples = Math.max(1, Math.ceil(totalOutputDuration * targetSampleRate));
  if (volume <= 0.005 || origInput.left.length === 0) {
    return {
      left: new Float32Array(totalSamples),
      right: new Float32Array(totalSamples),
      sampleRate: targetSampleRate,
    };
  }
  const out = renderPCMChunksToOutput(
    origInput,
    chunks,
    totalOutputDuration,
    0,
    false,
    targetSampleRate
  );
  for (let i = 0; i < out.left.length; i++) {
    out.left[i] *= volume;
    out.right[i] *= volume;
  }
  return out;
}

/**
 * Convert rendered stereo Float32Arrays to a WebAudio AudioBuffer for live preview playback.
 */
export function stereoPCMToAudioBuffer(
  pcm: StereoPCM,
  ctx: BaseAudioContext
): AudioBuffer {
  const buf = ctx.createBuffer(2, pcm.left.length, pcm.sampleRate);
  buf.getChannelData(0).set(pcm.left);
  buf.getChannelData(1).set(pcm.right);
  return buf;
}
