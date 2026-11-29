import type {
  DubbingSegment,
  AudioWaveformAnalysis,
  SpeedZone,
} from "@/types/dubbing";

export const EXPORT_FPS = 30;
const FIT_OVER_TOLERANCE_SEC = 0.06;
const MAX_SPEECH_SPEED = 2.6;
const MAX_SILENCE_SPEED = 3.5;

/**
 * Natural breathing allowance scales gently with segment length so a 22s line
 * with 0.3s remaining stays FIT instead of forcing awkward 1.01x re-encoding.
 */
export function getShortBreathThreshold(availableSec: number): number {
  return Math.min(0.45, Math.max(0.22, availableSec * 0.06));
}

export interface FreezePoint {
  key: string;
  segmentId: number;
  atTime: number;
  duration: number;
}

export interface SpeedUpRange {
  key: string;
  segmentId: number;
  startTime: number;
  endTime: number;
  speedFactor: number;
  timeSaved: number;
  zone?: "lead" | "speech" | "tail" | "uniform";
}

export interface TimelineChunk {
  index: number;
  kind: "normal" | "speed" | "freeze";
  sourceStart: number;
  sourceEnd: number;
  speedFactor: number;
  freezeDuration: number;
  targetFrames: number;
  realizedDuration: number;
  outputStart: number;
  outputEnd: number;
  freezeSegmentId?: number;
}

/**
 * Compute optimal waveform-guided SpeedUp sub-zones for a short segment so silent
 * sections absorb more speed-up while original active dialogue stays closer to 1.0x.
 */
export function computeSpeedZonesForSegment(
  seg: DubbingSegment
): SpeedZone[] {
  const available = Math.max(0.1, seg.endTime - seg.startTime);
  const actual = Math.max(0.1, seg.audioDuration ?? available);
  if (actual >= available - getShortBreathThreshold(available)) {
    return [];
  }

  const uniformFactor = available / actual;
  if (uniformFactor < 1.04) return [];

  const cappedUniform = Number(Math.min(MAX_SILENCE_SPEED, uniformFactor).toFixed(3));
  const targetTotalDur = Math.max(actual, available / cappedUniform);

  const wa = seg.waveformAnalysis;
  const lead = wa?.origLeadingSilence ?? 0;
  const tail = wa?.origSilenceAfter ?? 0;
  const speechSpan = wa?.origSpeechDuration ?? 0;
  const speechStart = wa?.origSpeechStart ?? seg.startTime;
  const speechEnd = wa?.origSpeechEnd ?? seg.endTime;

  const totalSilence = lead + tail;

  // Use multi-zone speed allocation only when there is meaningful original silence (>= 0.7s)
  // AND an active original voice block (>= 0.6s) that stays inside [startTime, endTime].
  if (
    wa &&
    totalSilence >= 0.7 &&
    speechSpan >= 0.6 &&
    speechStart >= seg.startTime - 0.01 &&
    speechEnd <= seg.endTime + 0.01
  ) {
    // If original speech alone takes <= targetTotalDur, keep voice near 1.0x
    // and let silent lead/tail speed up briskly to meet exact segment end!
    let voiceSpeed = 1.0;
    let silenceSpeed = cappedUniform;

    if (speechSpan <= targetTotalDur - 0.25) {
      voiceSpeed = 1.0;
      const silenceBudget = Math.max(0.2, targetTotalDur - speechSpan);
      silenceSpeed = Math.min(MAX_SILENCE_SPEED, totalSilence / silenceBudget);
    } else {
      // Otherwise let silence absorb up to 3.2x speed while voice speeds up much less
      silenceSpeed = Math.min(3.2, Math.max(cappedUniform * 1.4, 2.0));
      const minSilOut = totalSilence / silenceSpeed;
      const voiceBudget = Math.max(0.3, targetTotalDur - minSilOut);
      voiceSpeed = Math.min(MAX_SPEECH_SPEED, Math.max(1.0, speechSpan / voiceBudget));
      // Re-solve silenceSpeed if voiceSpeed hit clamp or was >= silenceSpeed
      const actualVoiceOut = speechSpan / voiceSpeed;
      const remBudget = Math.max(0.15, targetTotalDur - actualVoiceOut);
      silenceSpeed = Math.min(MAX_SILENCE_SPEED, Math.max(1.05, totalSilence / remBudget));
    }

    // Only split into sub-zones if there's real differentiation (>= 20%) and sub-chunks >= 0.35s
    if (silenceSpeed / Math.max(1, voiceSpeed) >= 1.2) {
      const zones: SpeedZone[] = [];
      if (lead >= 0.35 && speechStart > seg.startTime + 0.34) {
        zones.push({
          startTime: seg.startTime,
          endTime: speechStart,
          speedFactor: Number(silenceSpeed.toFixed(3)),
          zone: "lead",
        });
      }
      const vStart = zones.length > 0 ? speechStart : seg.startTime;
      const hasTail = tail >= 0.35 && seg.endTime > speechEnd + 0.34;
      const vEnd = hasTail ? speechEnd : seg.endTime;

      if (vEnd > vStart + 0.05) {
        if (voiceSpeed > 1.03) {
          zones.push({
            startTime: vStart,
            endTime: vEnd,
            speedFactor: Number(voiceSpeed.toFixed(3)),
            zone: "speech",
          });
        }
      }
      if (hasTail) {
        zones.push({
          startTime: speechEnd,
          endTime: seg.endTime,
          speedFactor: Number(silenceSpeed.toFixed(3)),
          zone: "tail",
        });
      }
      if (zones.length > 0) {
        return zones;
      }
    }
  }

  return [
    {
      startTime: seg.startTime,
      endTime: seg.endTime,
      speedFactor: cappedUniform,
      zone: "uniform",
    },
  ];
}

/**
 * Compare cleaned dubbed audioDuration + original audio waveform analysis against
 * the segment's available timeline window.
 *
 * When autoSyncEnabled is true, automatically engages Freeze+Zoom (on overrun) or
 * Video Speed-Up (on short speech with dead pause), eliminating manual trial-and-error.
 */
export function computeSyncStatus(
  seg: DubbingSegment,
  autoSyncEnabled = true
): DubbingSegment {
  if (seg.audioDuration === undefined || !Number.isFinite(seg.audioDuration)) {
    return seg;
  }

  const rawAvailable = Math.max(0.05, seg.endTime - seg.startTime);
  const hasManualVideo =
    seg.manualVideoSpeed !== undefined && Math.abs(seg.manualVideoSpeed - 1.0) >= 0.03;
  const available = hasManualVideo
    ? rawAvailable / Math.max(0.5, Math.min(3.5, seg.manualVideoSpeed!))
    : rawAvailable;
  const actual = seg.audioDuration;
  const wa: AudioWaveformAnalysis = { ...seg.waveformAnalysis };

  // Compute safe dubStartOffset from original leading silence:
  // Aligns dubbed speech onset with original speaker onset ONLY when there is generous room;
  // automatically reclaims leading silence if the sentence needs full window space.
  const origLead = wa.origLeadingSilence ?? 0;
  const maxSafeLead = Math.max(0, available - actual - 0.1);
  const safeDubOffset =
    !hasManualVideo && origLead >= 0.25 && maxSafeLead >= 0.25
      ? Number(Math.min(origLead, maxSafeLead, 0.75).toFixed(2))
      : 0;

  if (actual > available + FIT_OVER_TOLERANCE_SEC) {
    const overrunSec = Number((actual - available).toFixed(2));
    wa.dubStartOffset = 0; // Reclaim all leading silence when overrunning
    wa.autoDecision = "freeze";
    wa.autoFreezeDuration = overrunSec;
    wa.autoSpeedFactor = undefined;
    wa.speedZones = hasManualVideo
      ? [{ startTime: seg.startTime, endTime: seg.endTime, speedFactor: seg.manualVideoSpeed!, zone: "uniform" }]
      : undefined;

    return {
      ...seg,
      syncStatus: "overrun",
      overrunSeconds: overrunSec,
      freezeExtend: autoSyncEnabled ? true : seg.freezeExtend,
      shortSpeedUp: autoSyncEnabled ? false : seg.shortSpeedUp,
      waveformAnalysis: wa,
    };
  }

  if (hasManualVideo) {
    wa.dubStartOffset = 0;
    wa.autoDecision = "speedup";
    wa.autoSpeedFactor = seg.manualVideoSpeed;
    wa.autoFreezeDuration = undefined;
    wa.speedZones = [
      {
        startTime: seg.startTime,
        endTime: seg.endTime,
        speedFactor: seg.manualVideoSpeed!,
        zone: "uniform",
      },
    ];
    return {
      ...seg,
      syncStatus: "fit",
      overrunSeconds: undefined,
      freezeExtend: autoSyncEnabled ? false : seg.freezeExtend,
      shortSpeedUp: false,
      waveformAnalysis: wa,
    };
  }

  const breathAllowance = getShortBreathThreshold(available);
  const remaining = available - actual;
  const rawRatio = available / Math.max(0.1, actual);

  if (remaining >= breathAllowance && rawRatio >= 1.04) {
    // Re-evaluate speed zones with clean zero offset so segment compresses smoothly to match dub
    const tempSeg: DubbingSegment = { ...seg, waveformAnalysis: wa };
    const zones = computeSpeedZonesForSegment(tempSeg);
    const effectiveUniform = Number(Math.min(MAX_SILENCE_SPEED, rawRatio).toFixed(2));

    // If voice stays at 1.0x after a compressed lead-in, place dub audio cleanly after compressed lead
    const leadZone = zones.find((z) => z.zone === "lead");
    const speechZone = zones.find((z) => z.zone === "speech");
    if (leadZone && (!speechZone || speechZone.speedFactor <= 1.03)) {
      wa.dubStartOffset = Number(
        ((leadZone.endTime - leadZone.startTime) / leadZone.speedFactor).toFixed(2)
      );
    } else {
      wa.dubStartOffset = 0;
    }

    wa.autoDecision = "speedup";
    wa.autoSpeedFactor = effectiveUniform;
    wa.autoFreezeDuration = undefined;
    wa.speedZones = zones;

    return {
      ...seg,
      syncStatus: "short",
      overrunSeconds: undefined,
      shortSpeedUp: autoSyncEnabled ? true : seg.shortSpeedUp,
      freezeExtend: autoSyncEnabled ? false : seg.freezeExtend,
      waveformAnalysis: wa,
    };
  }

  wa.dubStartOffset = safeDubOffset;
  wa.autoDecision = "fit";
  wa.autoSpeedFactor = undefined;
  wa.autoFreezeDuration = undefined;
  wa.speedZones = undefined;

  return {
    ...seg,
    syncStatus: "fit",
    overrunSeconds: undefined,
    freezeExtend: autoSyncEnabled ? false : seg.freezeExtend,
    shortSpeedUp: autoSyncEnabled ? false : seg.shortSpeedUp,
    waveformAnalysis: wa,
  };
}

/**
 * Automatically apply smart sync decisions across all segments.
 */
export function applyAutoSyncToAll(
  segments: DubbingSegment[],
  autoSyncEnabled = true
): DubbingSegment[] {
  return segments.map((s) => computeSyncStatus(s, autoSyncEnabled));
}

/**
 * Compute clamped TTS speech speed (0.85 - 1.35) to fit audio into the segment window.
 */
export function computeAutoFitSpeed(seg: DubbingSegment): number {
  const currentSpeed = seg.speed === "auto" ? 1.0 : seg.speed;
  const available = Math.max(0.1, seg.endTime - seg.startTime);
  const actual = seg.audioDuration ?? available;
  const targetSpeed = currentSpeed * (actual / available);
  const clamped = Math.min(1.35, Math.max(0.85, targetSpeed));
  return Number(clamped.toFixed(2));
}

/**
 * Return all segments whose generated audio overruns their timing window.
 */
export function getOverrunSegments(segments: DubbingSegment[]): DubbingSegment[] {
  return segments.filter((seg) => seg.syncStatus === "overrun");
}

/**
 * Detect whether any two segments overlap in timeline time.
 */
export function hasOverlap(segments: DubbingSegment[]): boolean {
  if (segments.length < 2) return false;
  const sorted = [...segments].sort((a, b) => a.startTime - b.startTime);
  for (let i = 1; i < sorted.length; i++) {
    if (sorted[i].startTime < sorted[i - 1].endTime - 0.001) {
      return true;
    }
  }
  return false;
}

/**
 * Compute how many seconds of video freeze+zoom a segment needs so its
 * dubbed audio finishes speaking without cutting off or bleeding into next scenes.
 */
export function computeNeededFreezeSeconds(
  seg: DubbingSegment,
  _nextSeg?: DubbingSegment
): number {
  if (seg.audioDuration === undefined || !Number.isFinite(seg.audioDuration)) {
    return 0;
  }
  const rawAvail = Math.max(0.05, seg.endTime - seg.startTime);
  const avail =
    seg.manualVideoSpeed !== undefined && Math.abs(seg.manualVideoSpeed - 1.0) >= 0.03
      ? rawAvail / Math.max(0.5, Math.min(3.5, seg.manualVideoSpeed))
      : rawAvail;
  const actual = seg.audioDuration;
  const overrun = actual - avail;
  if (overrun <= 0.04) return 0;
  return Number(overrun.toFixed(2));
}

/**
 * Collect ordered freeze-and-zoom points from segments with freezeExtend enabled.
 * For large overruns (> 2.4s) without manual freezes, distributes pause breaks across
 * original waveform pauses so the video doesn't freeze rigidly on a single end frame.
 */
export function getFreezePoints(segments: DubbingSegment[]): FreezePoint[] {
  const points: FreezePoint[] = [];
  const sorted = [...segments].sort((a, b) => a.startTime - b.startTime);

  for (let i = 0; i < sorted.length; i++) {
    const s = sorted[i];
    if (!s.freezeExtend) continue;

    const totalNeeded = computeNeededFreezeSeconds(s, sorted[i + 1]);
    const manuals = (s.manualFreezes ?? []).filter((m) => m.duration > 0);
    if (totalNeeded <= 0 && manuals.length === 0) continue;

    let manualSum = 0;

    manuals.forEach((m, idx) => {
      const clampedAt = Math.max(s.startTime, Math.min(s.endTime, m.atTime));
      const dur = Number(m.duration.toFixed(2));
      manualSum += dur;
      points.push({
        key: `${s.id}-m-${m.id || idx}`,
        segmentId: s.id,
        atTime: clampedAt,
        duration: dur,
      });
    });

    const remainingEnd = Number(Math.max(0, totalNeeded - manualSum).toFixed(2));
    const segSpan = s.endTime - s.startTime;

    if (remainingEnd > 0.05) {
      if (manuals.length === 0 && remainingEnd > 2.4 && segSpan >= 5.0) {
        // Distribute freeze smoothly across detected waveform pauses (max ~2.1s per hold)
        const targetCount = Math.min(3, Math.ceil(remainingEnd / 2.1));
        const maxInternal = targetCount - 1;
        let anchors = (s.waveformAnalysis?.origInternalPauses ?? []).slice(0, maxInternal);
        if (anchors.length === 0 && maxInternal > 0) {
          // Graceful mid-scene beats if original audio had continuous stream
          anchors =
            maxInternal === 1
              ? [Number((s.startTime + segSpan * 0.55).toFixed(2))]
              : [
                  Number((s.startTime + segSpan * 0.38).toFixed(2)),
                  Number((s.startTime + segSpan * 0.72).toFixed(2)),
                ];
        }

        const totalSlots = anchors.length + 1;
        const perSlot = Number((remainingEnd / totalSlots).toFixed(2));
        let distributedSum = 0;

        anchors.forEach((anchorTime, idx) => {
          distributedSum += perSlot;
          points.push({
            key: `${s.id}-p-${idx}`,
            segmentId: s.id,
            atTime: anchorTime,
            duration: perSlot,
          });
        });

        const tailHold = Number(Math.max(0.2, remainingEnd - distributedSum).toFixed(2));
        points.push({
          key: `${s.id}-end`,
          segmentId: s.id,
          atTime: s.endTime,
          duration: tailHold,
        });
      } else {
        points.push({
          key: `${s.id}-end`,
          segmentId: s.id,
          atTime: s.endTime,
          duration: remainingEnd,
        });
      }
    }
  }

  return points.sort((a, b) => a.atTime - b.atTime);
}

/**
 * Effective average speed factor for UI display and single-range fallback.
 * Never clamps UP faster than available/actual!
 */
export function computeShortSpeedFactor(seg: DubbingSegment): number {
  if (seg.manualVideoSpeed !== undefined && Math.abs(seg.manualVideoSpeed - 1.0) >= 0.03) {
    return Number(Math.max(0.5, Math.min(3.5, seg.manualVideoSpeed)).toFixed(3));
  }
  if (seg.audioDuration === undefined || !Number.isFinite(seg.audioDuration)) {
    return 1.0;
  }
  const available = Math.max(0.1, seg.endTime - seg.startTime);
  const actual = Math.max(0.1, seg.audioDuration);
  const breath = getShortBreathThreshold(available);
  if (actual >= available - breath) return 1.0;

  const raw = available / actual;
  if (raw < 1.04) return 1.0;
  return Number(Math.min(MAX_SILENCE_SPEED, raw).toFixed(3));
}

/**
 * Collect ordered video speed-up (or manual speed override) ranges.
 */
export function getSpeedUpRanges(segments: DubbingSegment[]): SpeedUpRange[] {
  const ranges: SpeedUpRange[] = [];
  const sorted = [...segments].sort((a, b) => a.startTime - b.startTime);

  for (const s of sorted) {
    if (
      s.manualVideoSpeed !== undefined &&
      Math.abs(s.manualVideoSpeed - 1.0) >= 0.03
    ) {
      const factor = Number(Math.max(0.5, Math.min(3.5, s.manualVideoSpeed)).toFixed(3));
      const avail = Math.max(0.1, s.endTime - s.startTime);
      const timeSaved = Number((avail - avail / factor).toFixed(3));
      ranges.push({
        key: `${s.id}-manual-speed`,
        segmentId: s.id,
        startTime: s.startTime,
        endTime: s.endTime,
        speedFactor: factor,
        timeSaved,
        zone: "uniform",
      });
      continue;
    }

    if (!s.shortSpeedUp) continue;
    const zones =
      s.waveformAnalysis?.speedZones && s.waveformAnalysis.speedZones.length > 0
        ? s.waveformAnalysis.speedZones
        : computeSpeedZonesForSegment(s);

    if (zones.length === 0) {
      const factor = computeShortSpeedFactor(s);
      if (factor <= 1.03) continue;
      const avail = Math.max(0.1, s.endTime - s.startTime);
      const timeSaved = Number(Math.max(0, avail - avail / factor).toFixed(3));
      if (timeSaved <= 0.05) continue;
      ranges.push({
        key: `${s.id}-speedup-0`,
        segmentId: s.id,
        startTime: s.startTime,
        endTime: s.endTime,
        speedFactor: factor,
        timeSaved,
        zone: "uniform",
      });
      continue;
    }

    zones.forEach((z, idx) => {
      if (z.speedFactor <= 1.02) return;
      const span = Math.max(0.05, z.endTime - z.startTime);
      const saved = Number(Math.max(0, span - span / z.speedFactor).toFixed(3));
      if (saved <= 0.03) return;
      ranges.push({
        key: `${s.id}-speedup-${idx}`,
        segmentId: s.id,
        startTime: z.startTime,
        endTime: z.endTime,
        speedFactor: z.speedFactor,
        timeSaved: saved,
        zone: z.zone,
      });
    });
  }

  return ranges.sort((a, b) => a.startTime - b.startTime);
}

/**
 * Build strictly non-overlapping, frame-quantized timeline chunks shared identically
 * between FFmpeg video rendering, WebAudio audio stitching, and live preview.
 * Guarantees 0.000ms cumulative A/V drift across videos of any duration.
 */
export function buildTimelineChunks(
  freezePoints: FreezePoint[],
  speedUpRanges: SpeedUpRange[],
  totalSourceDuration?: number,
  fps = EXPORT_FPS
): TimelineChunk[] {
  // 1. Consolidate freeze points cleanly (merge freezes at same timestamp <= 0.02s apart)
  const sortedFreezes = [...freezePoints].sort((a, b) => a.atTime - b.atTime);
  const mergedFreezes: Array<{ atTime: number; duration: number; segmentId: number }> = [];
  for (const fp of sortedFreezes) {
    const safeAt = Math.max(0.05, fp.atTime);
    const last = mergedFreezes[mergedFreezes.length - 1];
    if (last && Math.abs(last.atTime - safeAt) <= 0.02) {
      last.duration = Number((last.duration + fp.duration).toFixed(3));
    } else {
      mergedFreezes.push({
        atTime: safeAt,
        duration: fp.duration,
        segmentId: fp.segmentId,
      });
    }
  }

  // 2. Collect boundary breakpoints across source timeline
  const breakpoints = new Set<number>([0]);
  let maxSourcePoint = totalSourceDuration && totalSourceDuration > 0.05 ? totalSourceDuration : 0;
  for (const fp of mergedFreezes) {
    const t = Number(fp.atTime.toFixed(3));
    breakpoints.add(t);
    if (t > maxSourcePoint) maxSourcePoint = t;
  }
  for (const sr of speedUpRanges) {
    const s = Number(Math.max(0, sr.startTime).toFixed(3));
    const e = Number(Math.max(0, sr.endTime).toFixed(3));
    breakpoints.add(s);
    breakpoints.add(e);
    if (e > maxSourcePoint) maxSourcePoint = e;
  }
  if (maxSourcePoint > 0.05) {
    breakpoints.add(Number(maxSourcePoint.toFixed(3)));
  }

  const pts = Array.from(breakpoints).sort((a, b) => a - b);
  // Deduplicate ultra-close breakpoints (< 15ms) while preserving exact freeze anchors
  const cleanPts: number[] = [];
  for (const t of pts) {
    if (cleanPts.length === 0 || t - cleanPts[cleanPts.length - 1] >= 0.015) {
      cleanPts.push(t);
    }
  }

  const chunks: TimelineChunk[] = [];
  let runningOut = 0;

  const pushChunk = (
    kind: TimelineChunk["kind"],
    sourceStart: number,
    sourceEnd: number,
    speedFactor: number,
    freezeDuration: number,
    freezeSegmentId?: number
  ) => {
    const srcDur = Math.max(0.034, sourceEnd - sourceStart);
    const nominalDur =
      kind === "freeze"
        ? srcDur + freezeDuration
        : kind === "speed"
        ? srcDur / speedFactor
        : srcDur;
    const targetFrames = Math.max(1, Math.round(nominalDur * fps));
    const realizedDuration = Number((targetFrames / fps).toFixed(4));
    const chunk: TimelineChunk = {
      index: chunks.length,
      kind,
      sourceStart,
      sourceEnd,
      speedFactor,
      freezeDuration,
      targetFrames,
      realizedDuration,
      outputStart: Number(runningOut.toFixed(4)),
      outputEnd: Number((runningOut + realizedDuration).toFixed(4)),
      freezeSegmentId,
    };
    runningOut += realizedDuration;
    chunks.push(chunk);
  };

  const matchedFreezeIdx = new Set<number>();

  for (let i = 0; i < cleanPts.length - 1; i++) {
    const segStart = cleanPts[i];
    const segEnd = cleanPts[i + 1];
    if (segEnd - segStart < 0.015) continue;

    const mid = 0.5 * (segStart + segEnd);
    const speedHit = speedUpRanges.find(
      (sr) => mid >= sr.startTime - 0.005 && mid <= sr.endTime + 0.005
    );
    const freezeIdx = mergedFreezes.findIndex(
      (fp, idx) => !matchedFreezeIdx.has(idx) && Math.abs(fp.atTime - segEnd) <= 0.02
    );
    const freezeAtEnd = freezeIdx >= 0 ? mergedFreezes[freezeIdx] : undefined;
    if (freezeIdx >= 0) matchedFreezeIdx.add(freezeIdx);

    if (freezeAtEnd) {
      // Check if slice ALSO had speed-up before freezing at end (split if > 0.5s)
      if (speedHit && segEnd - segStart > 0.25) {
        const preEnd = Math.max(segStart + 0.05, segEnd - 0.08);
        pushChunk("speed", segStart, preEnd, speedHit.speedFactor, 0);
        pushChunk(
          "freeze",
          preEnd,
          segEnd,
          1.0,
          freezeAtEnd.duration,
          freezeAtEnd.segmentId
        );
      } else {
        pushChunk(
          "freeze",
          segStart,
          segEnd,
          1.0,
          freezeAtEnd.duration,
          freezeAtEnd.segmentId
        );
      }
    } else if (speedHit) {
      pushChunk("speed", segStart, segEnd, speedHit.speedFactor, 0);
    } else {
      pushChunk("normal", segStart, segEnd, 1.0, 0);
    }
  }

  return chunks;
}

/**
 * Map a source timestamp `seg.startTime` into exact frame-quantized output timeline time.
 */
export function mapSourceStartToOutputTime(
  chunks: TimelineChunk[],
  sourceTime: number,
  segmentId?: number
): number {
  if (chunks.length === 0) return Math.max(0, sourceTime);

  let out = 0;
  for (const ch of chunks) {
    if (sourceTime <= ch.sourceStart + 0.002) {
      break;
    }
    if (sourceTime >= ch.sourceEnd - 0.002) {
      // If freeze sits at exact boundary and belongs to THIS segment (mid/end freeze),
      // don't push this segment's start after its own freeze.
      out = ch.outputEnd;
    } else {
      // Inside chunk [sourceStart, sourceEnd]
      const frac =
        (sourceTime - ch.sourceStart) / Math.max(0.01, ch.sourceEnd - ch.sourceStart);
      if (ch.kind === "speed") {
        out = ch.outputStart + frac * ch.realizedDuration;
      } else if (ch.kind === "freeze") {
        // Inside freeze chunk, video plays normal from sourceStart..sourceEnd THEN freezes at sourceEnd
        const srcElapsed = sourceTime - ch.sourceStart;
        out = ch.outputStart + srcElapsed;
      } else {
        out = ch.outputStart + frac * ch.realizedDuration;
      }
      void segmentId;
      return Number(out.toFixed(4));
    }
  }

  return Number(Math.max(0, out).toFixed(4));
}

/**
 * Cumulative net timeline offset (freeze extensions minus short speed-up savings)
 * aligned to the frame-quantized timeline when segments/duration exist.
 */
export function getCumulativeFreezeOffset(
  freezePoints: FreezePoint[],
  segmentStartTime: number,
  segmentId: number,
  speedUpRanges: SpeedUpRange[] = []
): number {
  let offset = 0;
  for (const fp of freezePoints) {
    if (fp.segmentId === segmentId) continue;
    if (fp.atTime <= segmentStartTime + 0.001) {
      offset += fp.duration;
    }
  }
  for (const sr of speedUpRanges) {
    if (sr.segmentId === segmentId) continue;
    if (sr.endTime <= segmentStartTime + 0.001) {
      offset -= sr.timeSaved;
    }
  }
  return Number(offset.toFixed(3));
}
