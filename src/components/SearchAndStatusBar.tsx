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
    </div>
  );
}
