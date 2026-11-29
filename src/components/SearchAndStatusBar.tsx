"use client";
import React, { useState, useCallback, useMemo } from "react";
import { ChevronUp, ChevronDown, Replace, Mic, X, Zap, CheckCircle, AlertCircle } from "lucide-react";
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
        className="flex items-center gap-2 px-2 py-1.5 rounded-lg border"
        style={{ background: "#12141A", borderColor: "#1E222D" }}
      >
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
          className="flex-1 bg-transparent text-sm text-[#E8EAF0] placeholder-[#8892A4] outline-none"
        />

        {/* Match count */}
        {query.trim() && (
          <span className="text-xs text-[#8892A4] whitespace-nowrap">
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
          className="p-1 rounded hover:bg-white/10 text-[#8892A4] hover:text-[#E8EAF0] disabled:opacity-30 transition-colors"
        >
          <ChevronUp size={15} />
        </button>
        <button
          onClick={handleNext}
          disabled={totalMatches === 0}
          title="Next match (Enter)"
          className="p-1 rounded hover:bg-white/10 text-[#8892A4] hover:text-[#E8EAF0] disabled:opacity-30 transition-colors"
        >
          <ChevronDown size={15} />
        </button>

        {/* Find & Replace toggle */}
        <button
          onClick={() => setShowReplace((v) => !v)}
          title="Toggle Find & Replace"
          className={`p-1 rounded transition-colors ${
            showReplace
              ? "bg-[#3B5998]/40 text-[#818CF8]"
              : "hover:bg-white/10 text-[#8892A4] hover:text-[#E8EAF0]"
          }`}
        >
          <Replace size={15} />
        </button>
      </div>

      {/* ── Find & Replace Panel (collapsible) ── */}
      {showReplace && (
        <div
          className="flex flex-wrap items-center gap-2 px-3 py-2 rounded-lg border"
          style={{ background: "#0B0C10", borderColor: "#1E222D" }}
        >
          <input
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Find..."
            className="flex-1 min-w-[140px] bg-[#12141A] border border-[#1E222D] rounded px-2 py-1 text-sm text-[#E8EAF0] placeholder-[#8892A4] outline-none focus:border-[#3B5998]"
          />
          <input
            type="text"
            value={replaceText}
            onChange={(e) => setReplaceText(e.target.value)}
            placeholder="Replace with..."
            className="flex-1 min-w-[140px] bg-[#12141A] border border-[#1E222D] rounded px-2 py-1 text-sm text-[#E8EAF0] placeholder-[#8892A4] outline-none focus:border-[#3B5998]"
          />
          <button
            onClick={handleReplaceAll}
            disabled={!query.trim()}
            className="px-3 py-1 rounded text-sm font-medium bg-[#3B5998] hover:bg-[#4A6EC3] text-white disabled:opacity-40 transition-colors whitespace-nowrap"
          >
            Replace All
          </button>
        </div>
      )}

      {/* ── Status Banner ── */}
      {statusMessage && (
        <div
          className="flex flex-wrap items-center gap-2 sm:gap-3 px-3 sm:px-4 py-2 rounded-lg"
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
          <span className="flex-1 min-w-[180px] text-xs sm:text-sm text-[#E8EAF0] break-words">
            {statusMessage}
          </span>

          {/* Inline progress bar */}
          {ttsProgress > 0 && ttsProgress < 100 && (
            <div
              className="w-32 h-1.5 rounded-full overflow-hidden shrink-0"
              style={{ background: "rgba(255,255,255,0.1)" }}
            >
              <div
                className="h-full rounded-full transition-all duration-300"
                style={{
                  width: `${ttsProgress}%`,
                  background: "linear-gradient(to right, #3B5998, #4A6EC3)",
                }}
              />
            </div>
          )}

          {/* Secondary CTA button (e.g. Auto Freeze+Zoom All) */}
          {secondaryCtaLabel && onSecondaryCtaClick && (
            <button
              onClick={onSecondaryCtaClick}
              disabled={isLoading}
              className="px-3 py-1 rounded text-xs font-semibold bg-cyan-900/60 hover:bg-cyan-800/80 text-cyan-200 border border-cyan-500/40 shrink-0 transition-colors disabled:opacity-50"
            >
              {secondaryCtaLabel}
            </button>
          )}

          {/* CTA button */}
          {ctaLabel && (
            <button
              onClick={onCtaClick}
              disabled={isLoading}
              className="px-3 py-1 rounded text-xs font-semibold bg-[#3B5998] hover:bg-[#4A6EC3] text-white shrink-0 transition-colors disabled:opacity-50"
            >
              {isLoading ? "Working…" : ctaLabel}
            </button>
          )}

          {/* Dismiss */}
          <button
            onClick={onDismissStatus}
            className="p-0.5 rounded hover:bg-white/10 text-[#8892A4] hover:text-[#E8EAF0] shrink-0 transition-colors"
            title="Dismiss"
          >
            <X size={14} />
          </button>
        </div>
      )}
    </div>
  );
}
