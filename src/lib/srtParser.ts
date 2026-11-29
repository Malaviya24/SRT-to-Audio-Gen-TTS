import type { DubbingSegment } from "@/types/dubbing";

function parseTimestamp(ts: string): number {
  const cleaned = ts.trim().replace(",", ".");
  const match = cleaned.match(/^(\d{1,2}):(\d{2}):(\d{2})\.(\d{1,3})$/);
  if (!match) return 0;
  const hours = Number(match[1]);
  const minutes = Number(match[2]);
  const seconds = Number(match[3]);
  const millis = Number(match[4].padEnd(3, "0"));
  return hours * 3600 + minutes * 60 + seconds + millis / 1000;
}

function formatTimestamp(totalSeconds: number): string {
  const clamped = Math.max(0, totalSeconds);
  const hours = Math.floor(clamped / 3600);
  const minutes = Math.floor((clamped % 3600) / 60);
  const seconds = Math.floor(clamped % 60);
  const millis = Math.round((clamped - Math.floor(clamped)) * 1000);

  const hh = String(hours).padStart(2, "0");
  const mm = String(minutes).padStart(2, "0");
  const ss = String(seconds).padStart(2, "0");
  const mmm = String(Math.min(999, millis)).padStart(3, "0");
  return `${hh}:${mm}:${ss},${mmm}`;
}

/**
 * Parse an SRT string (UTF-8 / BOM / Devanagari safe) into DubbingSegment[].
 */
export function parseSRT(content: string): DubbingSegment[] {
  const normalized = content
    .replace(/^\uFEFF/, "")
    .replace(/\r\n/g, "\n")
    .replace(/\r/g, "\n")
    .trim();

  if (!normalized) return [];

  const blocks = normalized.split(/\n{2,}/);
  const segments: DubbingSegment[] = [];

  for (const block of blocks) {
    const lines = block.split("\n").map((line) => line.trimEnd());
    if (lines.length < 2) continue;

    let timeLineIdx = lines.findIndex((l) => l.includes("-->"));
    if (timeLineIdx === -1) continue;

    const indexCandidate = Number(lines[0].trim());
    const id =
      timeLineIdx > 0 && Number.isFinite(indexCandidate) && indexCandidate > 0
        ? indexCandidate
        : segments.length + 1;

    const [startRaw, endRaw] = lines[timeLineIdx].split("-->");
    if (!startRaw || !endRaw) continue;

    const startTime = parseTimestamp(startRaw);
    const endTime = parseTimestamp(endRaw.trim().split(/\s+/)[0]);
    const text = lines
      .slice(timeLineIdx + 1)
      .join("\n")
      .trim();

    segments.push({
      id,
      startTime,
      endTime,
      text,
      voice: "M2",
      speed: "auto",
      steps: 5,
      syncStatus: "pending",
      selected: false,
    });
  }

  return segments;
}

export interface SRTValidationResult {
  isMatch: boolean;
  severity: "ok" | "warning" | "error";
  message: string;
  countMismatch: number;
  mismatchedIds: number[];
  maxDriftSeconds: number;
}

/**
 * Compare original and translated SRT segments to detect count mismatches or timestamp drift.
 */
export function validateSRTComparison(
  original: DubbingSegment[],
  translated: DubbingSegment[],
  driftThresholdSec = 2.0
): SRTValidationResult {
  if (original.length === 0 || translated.length === 0) {
    return {
      isMatch: false,
      severity: "error",
      message: "One or both .srt files contain 0 valid subtitle blocks.",
      countMismatch: translated.length - original.length,
      mismatchedIds: [],
      maxDriftSeconds: 0,
    };
  }

  const countMismatch = translated.length - original.length;
  const minLen = Math.min(original.length, translated.length);
  const mismatchedIds: number[] = [];
  let maxDriftSeconds = 0;

  for (let i = 0; i < minLen; i++) {
    const orig = original[i];
    const trans = translated[i];
    const startDiff = Math.abs(orig.startTime - trans.startTime);
    const endDiff = Math.abs(orig.endTime - trans.endTime);
    const drift = Math.max(startDiff, endDiff);
    if (drift > maxDriftSeconds) maxDriftSeconds = drift;
    if (drift > driftThresholdSec) {
      mismatchedIds.push(trans.id);
    }
  }

  const mismatchRatio = mismatchedIds.length / minLen;

  if (countMismatch !== 0 && mismatchRatio > 0.5) {
    return {
      isMatch: false,
      severity: "error",
      message: `⚠ SRT files do not match: Original has ${original.length} segments, Translated has ${translated.length} segments, and ${mismatchedIds.length} timestamps differ by >${driftThresholdSec}s.`,
      countMismatch,
      mismatchedIds,
      maxDriftSeconds,
    };
  }

  if (countMismatch !== 0) {
    return {
      isMatch: false,
      severity: "error",
      message: `⚠ SRT count mismatch: Original has ${original.length} segments vs Translated has ${translated.length} segments.`,
      countMismatch,
      mismatchedIds,
      maxDriftSeconds,
    };
  }

  if (mismatchRatio > 0.5) {
    return {
      isMatch: false,
      severity: "error",
      message: `⚠ SRT timestamps do not match: ${mismatchedIds.length}/${minLen} segments drift by >${driftThresholdSec}s (max ${maxDriftSeconds.toFixed(1)}s).`,
      countMismatch,
      mismatchedIds,
      maxDriftSeconds,
    };
  }

  if (mismatchedIds.length > 0) {
    return {
      isMatch: true,
      severity: "warning",
      message: `⚠ ${mismatchedIds.length} segment(s) have >${driftThresholdSec}s timestamp drift vs Original .srt (use Snap to align).`,
      countMismatch,
      mismatchedIds,
      maxDriftSeconds,
    };
  }

  return {
    isMatch: true,
    severity: "ok",
    message: `Both .srt files matched (${translated.length} segments).`,
    countMismatch: 0,
    mismatchedIds: [],
    maxDriftSeconds,
  };
}

/**
 * Align original SRT segments onto translated segments by index.
 */
export function alignSRTSegments(
  original: DubbingSegment[],
  translated: DubbingSegment[]
): DubbingSegment[] {
  return translated.map((seg, idx) => {
    const orig = original[idx];
    if (!orig) return seg;
    return {
      ...seg,
      originalText: orig.text,
      originalStartTime: orig.startTime,
      originalEndTime: orig.endTime,
    };
  });
}

/**
 * Export DubbingSegment[] back to standard .srt format.
 */
export function exportSRT(segments: DubbingSegment[]): string {
  return segments
    .map((seg, idx) => {
      const index = idx + 1;
      const start = formatTimestamp(seg.startTime);
      const end = formatTimestamp(seg.endTime);
      return `${index}\n${start} --> ${end}\n${seg.text.trim()}`;
    })
    .join("\n\n")
    .concat("\n");
}
