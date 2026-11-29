import type { DubbingSegment, AudioWaveformAnalysis } from "@/types/dubbing";

const FIT_TOLERANCE_SEC = 0.05;
const SHORT_GAP_THRESHOLD_SEC = 0.12;

/**
 * Compare generated audioDuration against the segment's available window and original waveform.
 * - overrun: speech exceeds available window by more than 0.05s
 * - short: speech finishes earlier with noticeable silence (>= 0.12s remaining)
 * - fit: perfectly aligned within tolerance
 *
 * When autoSyncEnabled is true, automatically engages Freeze+Zoom or Short Video Speed-Up
 * so the user never has to manually click buttons per segment.
 */
export function computeSyncStatus(
  seg: DubbingSegment,
  autoSyncEnabled = true
): DubbingSegment {
  if (seg.audioDuration === undefined || !Number.isFinite(seg.audioDuration)) {
    return seg;
  }

  const available = Math.max(0.05, seg.endTime - seg.startTime);
  const actual = seg.audioDuration;
  const analysis: AudioWaveformAnalysis = { ...seg.waveformAnalysis };

  if (actual > available + FIT_TOLERANCE_SEC) {
    const overrunSec = Number((actual - available).toFixed(2));
    analysis.autoDecision = "freeze";
    analysis.autoFreezeDuration = overrunSec;

    return {
      ...seg,
      syncStatus: "overrun",
      overrunSeconds: overrunSec,
      freezeExtend: autoSyncEnabled ? true : seg.freezeExtend,
      shortSpeedUp: autoSyncEnabled ? false : seg.shortSpeedUp,
      waveformAnalysis: analysis,
    };
  }

  if (actual < available - SHORT_GAP_THRESHOLD_SEC) {
    const factor = Number(Math.min(3.5, Math.max(1.03, available / actual)).toFixed(2));
    analysis.autoDecision = "speedup";
    analysis.autoSpeedFactor = factor;

    return {
      ...seg,
      syncStatus: "short",
      overrunSeconds: undefined,
      shortSpeedUp: autoSyncEnabled ? true : seg.shortSpeedUp,
      freezeExtend: autoSyncEnabled ? false : seg.freezeExtend,
      waveformAnalysis: analysis,
    };
  }

  analysis.autoDecision = "fit";
  return {
    ...seg,
    syncStatus: "fit",
    overrunSeconds: undefined,
    freezeExtend: autoSyncEnabled ? false : seg.freezeExtend,
    shortSpeedUp: autoSyncEnabled ? false : seg.shortSpeedUp,
    waveformAnalysis: analysis,
  };
}

/**
 * Automatically apply smart sync decisions across all segments based on
 * generated audio durations and original audio waveform analysis.
 */
export function applyAutoSyncToAll(
  segments: DubbingSegment[],
  autoSyncEnabled = true
): DubbingSegment[] {
  return segments.map((s) => computeSyncStatus(s, autoSyncEnabled));
}

/**
 * Compute clamped speed (0.85 - 1.35) to fit audio into the segment window.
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

export interface FreezePoint {
  key: string;      // unique key per freeze point (supports multiple per segment)
  segmentId: number;
  atTime: number;   // video timestamp where video freezes
  duration: number; // seconds to freeze & zoom
}

/**
 * Compute how many seconds of video freeze+zoom a segment actually needs so its
 * dubbed audio finishes speaking without cutting off or overlapping into next scenes.
 */
export function computeNeededFreezeSeconds(
  seg: DubbingSegment,
  _nextSeg?: DubbingSegment
): number {
  if (seg.audioDuration === undefined || !Number.isFinite(seg.audioDuration)) {
    return 0;
  }
  const available = Math.max(0.05, seg.endTime - seg.startTime);
  const actual = seg.audioDuration;
  const overrun = actual - available;
  if (overrun <= 0.04) return 0;
  return Number(overrun.toFixed(2));
}

/**
 * Collect ordered freeze-and-zoom points from overrunning segments with freezeExtend enabled.
 * Manual freezes placed inside the segment reduce the remaining freeze needed at segment.endTime.
 */
export function getFreezePoints(segments: DubbingSegment[]): FreezePoint[] {
  const points: FreezePoint[] = [];
  const sorted = [...segments].sort((a, b) => a.startTime - b.startTime);

  for (let i = 0; i < sorted.length; i++) {
    const s = sorted[i];
    if (!s.freezeExtend) continue;

    const nextSeg = sorted[i + 1];
    const totalNeeded = computeNeededFreezeSeconds(s, nextSeg);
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
    if (remainingEnd > 0.05) {
      points.push({
        key: `${s.id}-end`,
        segmentId: s.id,
        atTime: s.endTime,
        duration: remainingEnd,
      });
    }
  }

  return points.sort((a, b) => a.atTime - b.atTime);
}

/**
 * Compute video playback speed factor (>1.0) for a SHORT segment so the video
 * window compresses to match the shorter dubbed audio duration exactly.
 * available / speedFactor == actual (zero dead pause remaining).
 */
export function computeShortSpeedFactor(seg: DubbingSegment): number {
  if (seg.audioDuration === undefined || !Number.isFinite(seg.audioDuration)) {
    return 1.0;
  }
  const available = Math.max(0.1, seg.endTime - seg.startTime);
  const actual = Math.max(0.1, seg.audioDuration);
  if (actual >= available - 0.08) return 1.0;

  // Exact speed factor so video segment duration equals audio duration
  const raw = available / actual;
  return Number(Math.min(3.5, Math.max(1.03, raw)).toFixed(2));
}

export interface SpeedUpRange {
  key: string;
  segmentId: number;
  startTime: number;
  endTime: number;
  speedFactor: number;
  timeSaved: number;
}

/**
 * Collect ordered video speed-up ranges for SHORT segments with shortSpeedUp enabled.
 */
export function getSpeedUpRanges(segments: DubbingSegment[]): SpeedUpRange[] {
  const ranges: SpeedUpRange[] = [];
  const sorted = [...segments].sort((a, b) => a.startTime - b.startTime);

  for (const s of sorted) {
    if (!s.shortSpeedUp) continue;
    const speedFactor = computeShortSpeedFactor(s);
    if (speedFactor <= 1.02) continue;
    const available = Math.max(0.1, s.endTime - s.startTime);
    const compressed = available / speedFactor;
    const timeSaved = Number(Math.max(0, available - compressed).toFixed(3));
    if (timeSaved <= 0.04) continue;

    ranges.push({
      key: `${s.id}-speedup`,
      segmentId: s.id,
      startTime: s.startTime,
      endTime: s.endTime,
      speedFactor,
      timeSaved,
    });
  }

  return ranges;
}

/**
 * Compute cumulative net timeline offset (freeze extensions minus short speed-up savings)
 * occurring before `segmentStartTime` from other segments.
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
