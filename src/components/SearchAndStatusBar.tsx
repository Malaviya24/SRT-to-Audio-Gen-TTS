"use client";
import React, { useState, useCallback, useMemo } from "react";
import { ChevronUp, ChevronDown, Replace, Mic, X, Zap, CheckCircle, AlertCircle, Search } from "lucide-react";
import type { DubbingSegment, SyncStatus } from "@/types/dubbing";

interface SearchAndStatusBarProps {
  segments: DubbingSegment[];
  onSearchMatch: (index: number) => void;
  onReplaceAll: (find: string, replace: string) => void;
  statusMessage: string;
  statusType: "info" | "warning" | "success" | "error";
  ctaLabel: string;
  onCtaClick: () => void;
  secondaryCtaLabel?: string;
  onSecondaryCtaClick?: () => void;
  secondaryCtaLabel2?: string;
  onSecondaryCtaClick2?: () => void;
  onFitAllOverrunsTTS?: () => void;
  onToggleAllFreezeOverruns?: () => void;
  onToggleAllSpeedUpShort?: () => void;
  onApplyAllVideoSpeed?: (speed: number | undefined) => void;
  isLoading: boolean;
  ttsProgress: number; // 0-100
  onDismissStatus: () => void;
}

const STATUS_STYLES: Record<
  string,
  { icon: React.ReactNode; color: string; border: string; bg: string }
> = {
  info: {
    icon: <Mic size={15} />,
    color: "#818CF8",
    border: "rgba(59,89,152,0.5)",
    bg: "rgba(59,89,152,0.15)",
  },
  warning: {
    icon: <Zap size={15} />,
    color: "#FBBF24",
    border: "rgba(251,191,36,0.4)",
    bg: "rgba(251,191,36,0.08)",
  },
  success: {
    icon: <CheckCircle size={15} />,
    color: "#34D399",
    border: "rgba(52,211,153,0.4)",
    bg: "rgba(52,211,153,0.08)",
  },
  error: {
    icon: <AlertCircle size={15} />,
    color: "#F87171",
    border: "rgba(248,113,113,0.4)",
    bg: "rgba(248,113,113,0.08)",
  },
};

export default function SearchAndStatusBar({
  segments,
  onSearchMatch,
  onReplaceAll,
  statusMessage,
  statusType,
  ctaLabel,
  onCtaClick,
  secondaryCtaLabel,
  onSecondaryCtaClick,
  secondaryCtaLabel2,
  onSecondaryCtaClick2,
  onFitAllOverrunsTTS,
  onToggleAllFreezeOverruns,
  onToggleAllSpeedUpShort,
  onApplyAllVideoSpeed,
  isLoading,
  ttsProgress,
  onDismissStatus,
}: SearchAndStatusBarProps) {
  const [query, setQuery] = useState("");
  const [replaceText, setReplaceText] = useState("");
  const [showReplace, setShowReplace] = useState(false);
  const [matchIndex, setMatchIndex] = useState(0);

  // Compute matched segment indices
  const matchedIndices = useMemo(() => {
    if (!query.trim()) return [];
    const q = query.toLowerCase();
    return segments
      .map((seg, idx) => (seg.text.toLowerCase().includes(q) ? idx : -1))
      .filter((i) => i !== -1);
  }, [query, segments]);

  const totalMatches = matchedIndices.length;

  const goToMatch = useCallback(
    (idx: number) => {
      if (totalMatches === 0) return;
      const clamped = ((idx % totalMatches) + totalMatches) % totalMatches;
      setMatchIndex(clamped);
      onSearchMatch(matchedIndices[clamped]);
    },
    [totalMatches, matchedIndices, onSearchMatch]
  );

  const handlePrev = useCallback(() => goToMatch(matchIndex - 1), [goToMatch, matchIndex]);
  const handleNext = useCallback(() => goToMatch(matchIndex + 1), [goToMatch, matchIndex]);

  const handleKeyDown = useCallback(
    (e: React.KeyboardEvent<HTMLInputElement>) => {
      if (e.key === "Enter") {
        e.shiftKey ? handlePrev() : handleNext();
      }
    },
    [handlePrev, handleNext]
  );

  const handleReplaceAll = useCallback(() => {
    if (!query.trim()) return;
    onReplaceAll(query, replaceText);
  }, [query, replaceText, onReplaceAll]);

  const style = STATUS_STYLES[statusType] ?? STATUS_STYLES.info;

  const syncStats = useMemo(() => {
    const synthesized = segments.filter((s) => s.audioDuration !== undefined);
    const overruns = segments.filter((s) => s.syncStatus === "overrun");
    const freezeActive = segments.filter((s) => s.freezeExtend);
    const shorts = segments.filter((s) => s.syncStatus === "short");
    const speedActive = segments.filter((s) => s.shortSpeedUp);
    const fits = segments.filter((s) => s.syncStatus === "fit");
    return {
      hasSynthesized: synthesized.length > 0,
      overrunCount: overruns.length,
      freezeActiveCount: freezeActive.length,
      shortCount: shorts.length,
      speedActiveCount: speedActive.length,
      fitCount: fits.length,
    };
  }, [segments]);

  return (
    <div className="w-full flex flex-col gap-2">
      {/* ── Search Row ── */}
      <div
        className="flex items-center gap-2 px-3.5 py-2 rounded-xl border border-white/[0.08] bg-white/[0.04] backdrop-blur-md focus-within:border-[#0A84FF]/60 focus-within:ring-2 focus-within:ring-[#0A84FF]/20 transition-all"
      >
        <Search size={14} className="text-[#8E95A5] shrink-0" />
        {/* Query input */}
        <input
          type="text"
          value={query}
          onChange={(e) => {
            setQuery(e.target.value);
            setMatchIndex(0);
          }}
          onKeyDown={handleKeyDown}
          placeholder="Search text..."
          className="flex-1 bg-transparent text-sm text-[#F5F5F7] placeholder-[#8E95A5] outline-none"
        />

        {/* Match count */}
        {query.trim() && (
          <span className="mono text-xs text-[#8E95A5] whitespace-nowrap">
            {totalMatches === 0
              ? "No matches"
              : `${matchIndex + 1} / ${totalMatches}`}
          </span>
        )}

        {/* Prev / Next */}
        <button
          onClick={handlePrev}
          disabled={totalMatches === 0}
          title="Previous match (Shift+Enter)"
          className="apple-btn p-1 rounded-lg hover:bg-white/10 text-[#8E95A5] hover:text-white disabled:opacity-30"
        >
          <ChevronUp size={15} />
        </button>
        <button
          onClick={handleNext}
          disabled={totalMatches === 0}
          title="Next match (Enter)"
          className="apple-btn p-1 rounded-lg hover:bg-white/10 text-[#8E95A5] hover:text-white disabled:opacity-30"
        >
          <ChevronDown size={15} />
        </button>

        {/* Find & Replace toggle */}
        <button
          onClick={() => setShowReplace((v) => !v)}
          title="Toggle Find & Replace"
          className={`apple-btn p-1.5 rounded-lg ${
            showReplace
              ? "bg-[#0A84FF]/25 text-[#409CFF]"
              : "hover:bg-white/10 text-[#8E95A5] hover:text-white"
          }`}
        >
          <Replace size={14} />
        </button>
      </div>

      {/* ── Find & Replace Panel (collapsible) ── */}
      {showReplace && (
        <div
          className="animate-apple-slide apple-card flex flex-wrap items-center gap-2 px-3.5 py-2.5 rounded-xl"
        >
          <input
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Find..."
            className="flex-1 min-w-[140px] bg-white/[0.04] border border-white/[0.09] rounded-lg px-2.5 py-1.5 text-sm text-[#F5F5F7] placeholder-[#8E95A5] outline-none focus:border-[#0A84FF]"
          />
          <input
            type="text"
            value={replaceText}
            onChange={(e) => setReplaceText(e.target.value)}
            placeholder="Replace with..."
            className="flex-1 min-w-[140px] bg-white/[0.04] border border-white/[0.09] rounded-lg px-2.5 py-1.5 text-sm text-[#F5F5F7] placeholder-[#8E95A5] outline-none focus:border-[#0A84FF]"
          />
          <button
            onClick={handleReplaceAll}
            disabled={!query.trim()}
            className="apple-btn px-3.5 py-1.5 rounded-lg text-xs font-semibold bg-[#0A84FF] hover:bg-[#409CFF] text-white disabled:opacity-40 whitespace-nowrap"
          >
            Replace All
          </button>
        </div>
      )}

      {/* ── Status Banner ── */}
      {statusMessage && (
        <div
          className="flex flex-wrap items-center gap-2 sm:gap-3 px-3.5 sm:px-4 py-2.5 rounded-xl backdrop-blur-md transition-all duration-300"
          style={{
            background: style.bg,
            borderStyle: "solid",
            borderTopWidth: "1px",
            borderRightWidth: "1px",
            borderBottomWidth: "1px",
            borderLeftWidth: "3px",
            borderTopColor: style.border,
            borderRightColor: style.border,
            borderBottomColor: style.border,
            borderLeftColor: style.color,
          }}
        >
          {/* Icon */}
          <span style={{ color: style.color }} className="shrink-0">
            {style.icon}
          </span>

          {/* Message */}
          <span className="flex-1 min-w-[180px] text-xs sm:text-sm text-[#F5F5F7] break-words">
            {statusMessage}
          </span>

          {/* Inline progress bar */}
          {ttsProgress > 0 && ttsProgress < 100 && (
            <div
              className="w-32 h-1.5 rounded-full overflow-hidden shrink-0 bg-white/10"
            >
              <div
                className="relative h-full rounded-full transition-all duration-300 apple-shimmer"
                style={{
                  width: `${ttsProgress}%`,
                  background: "linear-gradient(to right, #0A84FF, #5AC8FA)",
                }}
              />
            </div>
          )}

          {/* Secondary CTA button (e.g. Auto Freeze+Zoom All) */}
          {secondaryCtaLabel && onSecondaryCtaClick && (
            <button
              onClick={onSecondaryCtaClick}
              disabled={isLoading}
              className="apple-btn px-3 py-1.5 rounded-full text-xs font-semibold bg-[#5AC8FA]/15 hover:bg-[#5AC8FA]/25 text-[#5AC8FA] border border-[#5AC8FA]/35 shrink-0 disabled:opacity-50"
            >
              {secondaryCtaLabel}
            </button>
          )}

          {/* Secondary CTA button 2 (e.g. ⚡ Auto Speed-Up All Short) */}
          {secondaryCtaLabel2 && onSecondaryCtaClick2 && (
            <button
              onClick={onSecondaryCtaClick2}
              disabled={isLoading}
              className="apple-btn px-3 py-1.5 rounded-full text-xs font-semibold bg-emerald-500/15 hover:bg-emerald-500/25 text-emerald-400 border border-emerald-500/35 shrink-0 disabled:opacity-50"
            >
              {secondaryCtaLabel2}
            </button>
          )}

          {/* CTA button */}
          {ctaLabel && (
            <button
              onClick={onCtaClick}
              disabled={isLoading}
              className="apple-btn px-3.5 py-1.5 rounded-full text-xs font-semibold bg-gradient-to-b from-[#2E94FF] to-[#0A84FF] text-white shadow-[0_2px_10px_rgba(10,132,255,0.3)] hover:brightness-110 shrink-0 disabled:opacity-50"
            >
              {isLoading ? "Working…" : ctaLabel}
            </button>
          )}

          {/* Dismiss */}
          <button
            onClick={onDismissStatus}
            className="apple-btn p-1 rounded-full hover:bg-white/10 text-[#8E95A5] hover:text-white shrink-0"
            title="Dismiss"
          >
            <X size={14} />
          </button>
        </div>
      )}

      {/* ── Always-Visible Quick Sync & Video Speed Control Bar ── */}
      {syncStats.hasSynthesized && (
        <div className="flex flex-wrap items-center gap-2 px-3.5 py-2 rounded-xl border border-white/[0.07] bg-white/[0.025] backdrop-blur-md text-xs">
          <span className="text-[11px] font-medium text-[#8E95A5] mr-1">
            Sync Controls:
          </span>

          {/* Overrun TTS Speed Fit Button */}
          {onFitAllOverrunsTTS && (
            <button
              onClick={onFitAllOverrunsTTS}
              disabled={isLoading || syncStats.overrunCount === 0}
              className={`apple-btn flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[11px] font-semibold border transition-all ${
                syncStats.overrunCount > 0
                  ? "bg-amber-500/15 hover:bg-amber-500/25 text-amber-300 border-amber-500/40"
                  : "bg-white/[0.03] text-[#8E95A5]/50 border-white/[0.06] cursor-not-allowed"
              }`}
              title="Increase dubbed TTS speech speed (up to 1.35×) on all overrunning lines to cut down or eliminate freezes"
            >
              🎯 Fit Overrun TTS Speed ({syncStats.overrunCount})
            </button>
          )}

          {/* Freeze+Zoom Overrun Toggle Button */}
          {onToggleAllFreezeOverruns && (
            <button
              onClick={onToggleAllFreezeOverruns}
              disabled={isLoading || (syncStats.overrunCount === 0 && syncStats.freezeActiveCount === 0)}
              className={`apple-btn flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[11px] font-semibold border transition-all ${
                syncStats.freezeActiveCount > 0
                  ? "bg-cyan-500/20 hover:bg-cyan-500/30 text-cyan-300 border-cyan-500/50"
                  : syncStats.overrunCount > 0
                  ? "bg-white/[0.05] hover:bg-cyan-500/15 text-[#C8CDD8] hover:text-cyan-300 border-white/[0.12]"
                  : "bg-white/[0.03] text-[#8E95A5]/50 border-white/[0.06] cursor-not-allowed"
              }`}
              title="Toggle Freeze+Zoom video pause/zoom across all overrun segments"
            >
              {syncStats.freezeActiveCount > 0
                ? `⏸ Freeze+Zoom ON (${syncStats.freezeActiveCount} · Click to Clear)`
                : `⏸ Freeze+Zoom Overruns (${syncStats.overrunCount})`}
            </button>
          )}

          {/* Video Speed-Up Short Toggle Button */}
          {onToggleAllSpeedUpShort && (
            <button
              onClick={onToggleAllSpeedUpShort}
              disabled={isLoading || (syncStats.shortCount === 0 && syncStats.speedActiveCount === 0)}
              className={`apple-btn flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[11px] font-semibold border transition-all ${
                syncStats.speedActiveCount > 0
                  ? "bg-emerald-500/20 hover:bg-emerald-500/30 text-emerald-300 border-emerald-500/50"
                  : syncStats.shortCount > 0
                  ? "bg-white/[0.05] hover:bg-emerald-500/15 text-[#C8CDD8] hover:text-emerald-300 border-white/[0.12]"
                  : "bg-white/[0.03] text-[#8E95A5]/50 border-white/[0.06] cursor-not-allowed"
              }`}
              title="Speed up video automatically on short segments where dubbed voice finishes early"
            >
              {syncStats.speedActiveCount > 0
                ? `⚡ Video Speed-Up ON (${syncStats.speedActiveCount} · Click to Clear)`
                : `⚡ Video Speed-Up Short (${syncStats.shortCount})`}
            </button>
          )}

          {/* Global Video Playback Speed Override */}
          {onApplyAllVideoSpeed && (
            <label className="flex items-center gap-1.5 ml-auto text-[11px] text-[#8E95A5]">
              <span>All Video Speed:</span>
              <select
                defaultValue="auto"
                onChange={(e) => {
                  const val = e.target.value;
                  onApplyAllVideoSpeed(val === "auto" ? undefined : Number(val));
                  e.target.value = "auto";
                }}
                disabled={isLoading}
                className="bg-white/[0.05] text-[#F5F5F7] border border-white/[0.1] rounded-lg px-2 py-1 text-[11px] outline-none focus:border-[#0A84FF] cursor-pointer"
                title="Set manual video playback speed multiplier across all segments"
              >
                <option value="auto">Smart Auto</option>
                <option value="1">1.00× (Reset Normal)</option>
                <option value="0.85">0.85× (Slow Motion Stretch)</option>
                <option value="1.15">1.15× (Slightly Faster)</option>
                <option value="1.25">1.25× (Faster Video)</option>
                <option value="1.5">1.50× (Fast Video)</option>
              </select>
            </label>
          )}
        </div>
      )}
    </div>
  );
}
