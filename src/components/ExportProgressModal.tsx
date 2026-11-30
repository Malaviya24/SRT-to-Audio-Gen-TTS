"use client";

import React, { useEffect, useState } from "react";
import { Film, Music, Clock, Timer, Loader2 } from "lucide-react";
import type { ExportFormat } from "@/types/dubbing";

interface ExportProgressModalProps {
  isOpen: boolean;
  format: ExportFormat;
  progress: number; // 0-100
  stage: string;
  startedAtMs: number | null;
  onCancel?: () => void;
}

function formatSec(totalSec: number): string {
  const s = Math.max(0, Math.floor(totalSec));
  const m = Math.floor(s / 60);
  const rem = s % 60;
  return `${m}:${String(rem).padStart(2, "0")}`;
}

export default function ExportProgressModal({
  isOpen,
  format,
  progress,
  stage,
  startedAtMs,
  onCancel,
}: ExportProgressModalProps) {
  const [nowMs, setNowMs] = useState(() => Date.now());

  useEffect(() => {
    if (!isOpen) return;
    setNowMs(Date.now());
    const id = setInterval(() => setNowMs(Date.now()), 250);
    return () => clearInterval(id);
  }, [isOpen]);

  if (!isOpen) return null;

  const elapsedSec = startedAtMs ? Math.max(0, (nowMs - startedAtMs) / 1000) : 0;
  const clampedPct = Math.max(0, Math.min(100, Math.round(progress)));

  let remainingLabel = "Calculating...";
  if (clampedPct >= 100) {
    remainingLabel = "0:00";
  } else if (clampedPct >= 3 && elapsedSec > 0.5) {
    const totalEstimatedSec = elapsedSec / (clampedPct / 100);
    const remSec = Math.max(0, totalEstimatedSec - elapsedSec);
    remainingLabel = `~${formatSec(remSec)}`;
  }

  return (
    <div
      className="animate-apple-backdrop fixed inset-0 z-50 flex items-center justify-center p-4"
      style={{ background: "rgba(4, 5, 9, 0.72)", backdropFilter: "blur(14px)" }}
    >
      <div
        className="animate-apple-modal apple-modal w-full max-w-md rounded-2xl p-6 text-[#F5F5F7]"
      >
        <div className="flex items-center gap-3 mb-5">
          <div
            className="w-10 h-10 rounded-xl flex items-center justify-center shrink-0"
            style={{ background: "rgba(59, 89, 152, 0.2)", color: "#4A6EC3" }}
          >
            {format === "mp4" ? <Film size={20} /> : <Music size={20} />}
          </div>
          <div className="min-w-0 flex-1">
            <h2 className="text-base font-semibold text-[#E8EAF0]">
              Exporting {format === "mp4" ? "Dubbed Video (.mp4)" : "Synced Audio (.wav)"}
            </h2>
            <p className="text-xs text-[#8892A4] flex items-center gap-1.5 truncate">
              <Loader2 size={12} className="animate-spin text-[#4A6EC3] shrink-0" />
              {stage || "Processing..."}
            </p>
          </div>
          <span className="mono text-sm font-semibold text-[#E8EAF0] shrink-0">
            {clampedPct}%
          </span>
        </div>

        {/* Progress Bar */}
        <div
          className="w-full h-2.5 rounded-full overflow-hidden mb-4 bg-white/[0.06] border border-white/[0.08]"
        >
          <div
            className="relative h-full rounded-full transition-all duration-200 apple-shimmer"
            style={{
              width: `${Math.max(3, clampedPct)}%`,
              background: "linear-gradient(90deg, #0A84FF 0%, #5AC8FA 100%)",
            }}
          />
        </div>

        {/* Time Taken & Time Remaining */}
        <div
          className="grid grid-cols-2 gap-3 rounded-xl p-3"
          style={{ background: "#0B0C10", border: "1px solid #1E222D" }}
        >
          <div>
            <div className="text-[11px] text-[#8892A4] flex items-center gap-1 mb-0.5">
              <Clock size={11} className="text-[#4A6EC3]" />
              Time Taken
            </div>
            <div className="mono text-sm font-semibold text-[#E8EAF0]">
              {formatSec(elapsedSec)}
            </div>
          </div>
          <div>
            <div className="text-[11px] text-[#8892A4] flex items-center gap-1 mb-0.5">
              <Timer size={11} className="text-cyan-400" />
              Time Remaining
            </div>
            <div className="mono text-sm font-semibold text-cyan-300">
              {remainingLabel}
            </div>
          </div>
        </div>

        {onCancel && (
          <div className="mt-4 flex justify-end">
            <button
              type="button"
              onClick={onCancel}
              className="apple-btn px-3.5 py-1.5 rounded-lg text-xs font-medium bg-white/[0.06] hover:bg-red-500/20 text-[#9BA3B4] hover:text-red-300 border border-white/[0.09] hover:border-red-500/30 transition-all"
            >
              Cancel Export
            </button>
          </div>
        )}
      </div>
    </div>
  );
}
