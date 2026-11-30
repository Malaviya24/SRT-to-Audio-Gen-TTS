"use client";
import React, { useRef, useEffect, useCallback, useMemo } from "react";
import { FileText } from "lucide-react";
import {
  getFreezePoints,
  getSpeedUpRanges,
  buildTimelineChunks,
  mapSourceStartToOutputTime,
  computeNeededFreezeSeconds,
} from "@/lib/syncEngine";
import SegmentRow from "./SegmentRow";
import type { DubbingSegment, GlobalSettings } from "@/types/dubbing";

interface SegmentListProps {
  segments: DubbingSegment[];
  currentTime?: number;
  activeSegmentId: number | null;
  showOriginal: boolean;
  settings: GlobalSettings;
  onTextChange: (id: number, text: string) => void;
  onVoiceChange: (id: number, voice: string) => void;
  onSpeedChange: (id: number, speed: number | "auto") => void;
  onStepsChange: (id: number, steps: number) => void;
  onSelect: (id: number, selected: boolean) => void;
  onPreviewSegment: (id: number) => void;
  onRegenerateSegment: (id: number) => void;
  onAutoFitSegment: (id: number) => void;
  onToggleFreezeExtend: (id: number) => void;
  onToggleShortSpeedUp: (id: number) => void;
  onManualVideoSpeedChange?: (id: number, speed: number | undefined) => void;
  onAddManualFreeze: (id: number, atTime: number, duration: number) => void;
  onRemoveManualFreeze: (id: number, freezeId: string) => void;
  onSnapToOriginal: (id: number) => void;
  onDeleteSegment: (id: number) => void;
  onToggleShowOriginalForSegment: (id: number) => void;
  onPushLastSentenceNext?: (id: number) => void;
  onPullFirstSentenceNext?: (id: number) => void;
  searchHighlightId: number | null;
}

export default function SegmentList({
  segments,
  currentTime = 0,
  activeSegmentId,
  showOriginal,
  settings,
  onTextChange,
  onVoiceChange,
  onSpeedChange,
  onStepsChange,
  onSelect,
  onPreviewSegment,
  onRegenerateSegment,
  onAutoFitSegment,
  onToggleFreezeExtend,
  onToggleShortSpeedUp,
  onManualVideoSpeedChange,
  onAddManualFreeze,
  onRemoveManualFreeze,
  onSnapToOriginal,
  onDeleteSegment,
  onToggleShowOriginalForSegment,
  onPushLastSentenceNext,
  onPullFirstSentenceNext,
  searchHighlightId,
}: SegmentListProps) {
  // Keep a ref per segment id → DOM element
  const rowRefs = useRef<Map<number, HTMLDivElement>>(new Map());

  const setRowRef = useCallback(
    (id: number) => (el: HTMLDivElement | null) => {
      if (el) {
        rowRefs.current.set(id, el);
      } else {
        rowRefs.current.delete(id);
      }
    },
    []
  );

  // Scroll active segment into view
  useEffect(() => {
    if (activeSegmentId === null) return;
    const el = rowRefs.current.get(activeSegmentId);
    el?.scrollIntoView({ behavior: "smooth", block: "nearest" });
  }, [activeSegmentId]);

  // Scroll search highlight into view
  useEffect(() => {
    if (searchHighlightId === null) return;
    const el = rowRefs.current.get(searchHighlightId);
    el?.scrollIntoView({ behavior: "smooth", block: "center" });
  }, [searchHighlightId]);

  // Always invoke hooks before any conditional returns
  const { freezePoints, speedUpRanges, hasEdits, chunks } = useMemo(() => {
    if (!segments || segments.length === 0) {
      return {
        freezePoints: [],
        speedUpRanges: [],
        hasEdits: false,
        chunks: [],
      };
    }
    const fps = getFreezePoints(segments);
    const srs = getSpeedUpRanges(segments);
    const edits = fps.length > 0 || srs.length > 0;
    const maxSegEnd = segments.reduce((m, s) => Math.max(m, s.endTime), 0);
    return {
      freezePoints: fps,
      speedUpRanges: srs,
      hasEdits: edits,
      chunks: edits ? buildTimelineChunks(fps, srs, maxSegEnd) : [],
    };
  }, [segments]);

  // ── empty state ──────────────────────────────────────────────────────────
  if (segments.length === 0) {
    return (
      <div className="flex flex-col items-center justify-center flex-1 h-full gap-3 text-[#8892A4] select-none py-16">
        <div className="w-12 h-12 rounded-xl bg-[#12141A] border border-[#1E222D] flex items-center justify-center">
          <FileText size={22} className="text-[#8892A4]/50" />
        </div>
        <p className="text-sm text-center max-w-xs leading-relaxed">
          Upload a translated <span className="text-[#E8EAF0]/60">.srt</span>{" "}
          file to start editing
        </p>
      </div>
    );
  }

  // ── segment list ─────────────────────────────────────────────────────────
  return (
    <div className="w-full">
      {segments.map((segment, index) => {
        const mappedStart = hasEdits
          ? mapSourceStartToOutputTime(chunks, segment.startTime, segment.id)
          : segment.startTime;
        const freezeOffset = Number((mappedStart - segment.startTime).toFixed(2));
        const neededFreezeSeconds = computeNeededFreezeSeconds(
          segment,
          segments[index + 1]
        );
        const isPlayingThisRow =
          segment.freezeExtend &&
          currentTime >= segment.startTime &&
          currentTime <= segment.endTime;
        return (
          <div key={segment.id} ref={setRowRef(segment.id)}>
            <SegmentRow
              segment={segment}
              index={index}
              freezeOffsetSeconds={freezeOffset}
              neededFreezeSeconds={neededFreezeSeconds}
              activePlaybackTime={
                isPlayingThisRow ? Number(currentTime.toFixed(1)) : undefined
              }
              isActive={
                segment.id === activeSegmentId ||
                segment.id === searchHighlightId
              }
              showOriginal={showOriginal}
              globalVoice={settings.voice}
              globalSteps={settings.steps}
              onTextChange={onTextChange}
              onVoiceChange={onVoiceChange}
              onSpeedChange={onSpeedChange}
              onStepsChange={onStepsChange}
              onSelect={onSelect}
              onPreview={onPreviewSegment}
              onRegenerate={onRegenerateSegment}
              onAutoFit={onAutoFitSegment}
              onToggleFreezeExtend={onToggleFreezeExtend}
              onToggleShortSpeedUp={onToggleShortSpeedUp}
              onManualVideoSpeedChange={onManualVideoSpeedChange}
              onAddManualFreeze={onAddManualFreeze}
              onRemoveManualFreeze={onRemoveManualFreeze}
              onSnapToOriginal={onSnapToOriginal}
              onDelete={onDeleteSegment}
              onToggleShowOriginal={onToggleShowOriginalForSegment}
              hasNext={index < segments.length - 1}
              onPushLastSentenceNext={onPushLastSentenceNext}
              onPullFirstSentenceNext={onPullFirstSentenceNext}
            />
          </div>
        );
      })}
    </div>
  );
}
