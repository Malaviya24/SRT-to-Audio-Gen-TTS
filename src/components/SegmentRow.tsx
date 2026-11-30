"use client";
import React, { useState, useRef, useCallback, useEffect } from "react";
import {
  Headphones,
  ChevronDown,
  ChevronUp,
  MoreHorizontal,
  Trash2,
  RefreshCw,
  Zap,
  AlignLeft,
  CheckSquare,
  Square,
  Loader2,
} from "lucide-react";
import type { DubbingSegment } from "@/types/dubbing";
import { computeShortSpeedFactor } from "@/lib/syncEngine";

// ─── helpers ────────────────────────────────────────────────────────────────

function fmtTime(seconds: number): string {
  const m = Math.floor(seconds / 60);
  const s = (seconds % 60).toFixed(1).padStart(4, "0");
  return `${m}:${s}`;
}

function truncate(text: string, maxLen = 80): string {
  if (!text) return "";
  return text.length > maxLen ? text.slice(0, maxLen) + "…" : text;
}

// ─── sync badge ─────────────────────────────────────────────────────────────

function SyncBadge({ segment }: { segment: DubbingSegment }) {
  if (segment.syncStatus === "pending" || segment.syncStatus === "generating")
    return null;

  if (segment.syncStatus === "fit")
    return (
      <span className="inline-flex items-center px-1.5 py-0.5 rounded text-[10px] font-semibold bg-emerald-900/60 text-emerald-400 border border-emerald-700/40">
        FIT
      </span>
    );

  if (segment.syncStatus === "overrun")
    return (
      <span className="inline-flex items-center px-1.5 py-0.5 rounded text-[10px] font-semibold bg-red-900/60 text-red-400 border border-red-700/40">
        OVERRUN +{segment.overrunSeconds?.toFixed(1)}s
      </span>
    );

  if (segment.syncStatus === "short")
    return (
      <span className="inline-flex items-center px-1.5 py-0.5 rounded text-[10px] font-semibold bg-slate-700/60 text-slate-400 border border-slate-600/40">
        SHORT
      </span>
    );

  if (segment.syncStatus === "error")
    return (
      <span className="inline-flex items-center px-1.5 py-0.5 rounded text-[10px] font-semibold bg-orange-900/60 text-orange-400 border border-orange-700/40">
        ERR
      </span>
    );

  return null;
}

// ─── dropdown menu ───────────────────────────────────────────────────────────

interface DropdownMenuProps {
  onRegenerate: () => void;
  onAutoFit: () => void;
  onSnapToOriginal: () => void;
  onDelete: () => void;
  onClose: () => void;
  hasOriginal: boolean;
}

function DropdownMenu({
  onRegenerate,
  onAutoFit,
  onSnapToOriginal,
  onDelete,
  onClose,
  hasOriginal,
}: DropdownMenuProps) {
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    function handleClick(e: MouseEvent) {
      if (ref.current && !ref.current.contains(e.target as Node)) {
        onClose();
      }
    }
    document.addEventListener("mousedown", handleClick);
    return () => document.removeEventListener("mousedown", handleClick);
  }, [onClose]);

  const item =
    "flex items-center gap-2 px-3 py-2 text-sm text-[#C8CDD8] hover:bg-[#1E222D] hover:text-[#E8EAF0] rounded cursor-pointer transition-colors";

  return (
    <div
      ref={ref}
      className="animate-apple-slide apple-modal absolute right-0 top-full mt-1.5 z-50 min-w-[205px] rounded-xl overflow-hidden p-1"
      onClick={(e) => e.stopPropagation()}
    >
      <button className={item} onClick={() => { onRegenerate(); onClose(); }}>
        <RefreshCw size={14} className="text-[#8892A4]" />
        Regenerate
      </button>
      <button className={item} onClick={() => { onAutoFit(); onClose(); }}>
        <Zap size={14} className="text-[#8892A4]" />
        Auto-Fit Speed
      </button>
      {hasOriginal && (
        <button className={item} onClick={() => { onSnapToOriginal(); onClose(); }}>
          <AlignLeft size={14} className="text-[#8892A4]" />
          Snap to Original Timing
        </button>
      )}
      <div className="border-t border-[#1E222D] my-1" />
      <button
        className="flex items-center gap-2 px-3 py-2 text-sm text-red-400 hover:bg-red-900/20 rounded cursor-pointer transition-colors w-full"
        onClick={() => { onDelete(); onClose(); }}
      >
        <Trash2 size={14} />
        Delete Segment
      </button>
    </div>
  );
}

// ─── main component ──────────────────────────────────────────────────────────

interface SegmentRowProps {
  segment: DubbingSegment;
  index: number;
  freezeOffsetSeconds?: number;
  neededFreezeSeconds?: number;
  activePlaybackTime?: number;
  isActive: boolean;
  showOriginal: boolean;
  globalVoice: string;
  globalSteps: number;
  onTextChange: (id: number, text: string) => void;
  onVoiceChange: (id: number, voice: string) => void;
  onSpeedChange: (id: number, speed: number | "auto") => void;
  onStepsChange: (id: number, steps: number) => void;
  onSelect: (id: number, selected: boolean) => void;
  onPreview: (id: number) => void;
  onRegenerate: (id: number) => void;
  onAutoFit: (id: number) => void;
  onToggleFreezeExtend: (id: number) => void;
  onToggleShortSpeedUp: (id: number) => void;
  onManualVideoSpeedChange?: (id: number, speed: number | undefined) => void;
  onAddManualFreeze: (id: number, atTime: number, duration: number) => void;
  onRemoveManualFreeze: (id: number, freezeId: string) => void;
  onSnapToOriginal: (id: number) => void;
  onDelete: (id: number) => void;
  onToggleShowOriginal: (id: number) => void;
  hasNext?: boolean;
  onPushLastSentenceNext?: (id: number) => void;
  onPullFirstSentenceNext?: (id: number) => void;
}

const SegmentRow = React.memo(function SegmentRow({
  segment,
  index,
  freezeOffsetSeconds = 0,
  neededFreezeSeconds,
  activePlaybackTime,
  isActive,
  showOriginal,
  globalVoice,
  globalSteps,
  onTextChange,
  onVoiceChange,
  onSpeedChange,
  onStepsChange,
  onSelect,
  onPreview,
  onRegenerate,
  onAutoFit,
  onToggleFreezeExtend,
  onToggleShortSpeedUp,
  onManualVideoSpeedChange,
  onAddManualFreeze,
  onRemoveManualFreeze,
  onSnapToOriginal,
  onDelete,
  onToggleShowOriginal,
  hasNext = false,
  onPushLastSentenceNext,
  onPullFirstSentenceNext,
}: SegmentRowProps) {
  const [expanded, setExpanded] = useState(true);
  const [menuOpen, setMenuOpen] = useState(false);
  const [manualFreezeSec, setManualFreezeSec] = useState("2.0");
  const [manualAtOffset, setManualAtOffset] = useState("");
  const textareaRef = useRef<HTMLTextAreaElement>(null);

  const isGenerating = segment.syncStatus === "generating";
  const isScriptModified =
    segment.synthesizedText !== undefined &&
    segment.text.trim() !== segment.synthesizedText.trim();
  const duration = segment.endTime - segment.startTime;

  // voice/speed label
  const voiceLabel =
    segment.voice && segment.voice !== globalVoice
      ? segment.voice
      : "Speaker 1";
  const speedLabel =
    segment.speed === "auto" ? "Auto" : `${segment.speed}×`;

  const handleTextChange = useCallback(
    (e: React.ChangeEvent<HTMLTextAreaElement>) => {
      onTextChange(segment.id, e.target.value);
      // auto-resize
      const el = e.target;
      el.style.height = "auto";
      el.style.height = el.scrollHeight + "px";
    },
    [onTextChange, segment.id]
  );

  // auto-resize on mount/text change
  useEffect(() => {
    if (textareaRef.current) {
      textareaRef.current.style.height = "auto";
      textareaRef.current.style.height =
        textareaRef.current.scrollHeight + "px";
    }
  }, [segment.text]);

  const hasOriginal =
    !!segment.originalText ||
    segment.originalStartTime !== undefined ||
    segment.originalEndTime !== undefined;

  return (
    <div
      className={[
        "segment-row relative w-full border-b border-white/[0.06] py-3.5 px-4 transition-all duration-200",
        isActive
          ? "bg-[#0A84FF]/[0.08] border-l-[3px] border-l-[#0A84FF]"
          : "border-l-[3px] border-l-transparent hover:bg-white/[0.025]",
        isGenerating ? "opacity-80" : "",
      ]
        .filter(Boolean)
        .join(" ")}
    >
      {/* ── top metadata row ──────────────────────────────────────── */}
      <div className="flex flex-wrap items-center gap-2 select-none">
        {/* checkbox */}
        <button
          className="flex-shrink-0 text-[#8892A4] hover:text-[#E8EAF0] transition-colors"
          onClick={() => onSelect(segment.id, !segment.selected)}
          aria-label={segment.selected ? "Deselect" : "Select"}
        >
          {segment.selected ? (
            <CheckSquare size={15} className="text-indigo-400" />
          ) : (
            <Square size={15} />
          )}
        </button>

        {/* timestamp (+ shifted export timestamp when earlier Freeze+Zoom or Speed-Up is active) */}
        <span className="font-mono text-[11px] text-[#8892A4] tabular-nums flex-shrink-0">
          {fmtTime(segment.startTime)}
          {Math.abs(freezeOffsetSeconds) > 0.05 && (
            <span
              className={`ml-1 text-[10px] ${
                freezeOffsetSeconds > 0 ? "text-cyan-400" : "text-emerald-400"
              }`}
              title="Shifted export timestamp after earlier Freeze+Zoom / Speed-Up edits"
            >
              → {fmtTime(Math.max(0, segment.startTime + freezeOffsetSeconds))}
            </span>
          )}
        </span>

        {/* duration pill */}
        <span className="text-[10px] text-[#8892A4]/60 flex-shrink-0 font-mono tabular-nums">
          {duration.toFixed(1)}s
        </span>

        {/* Deep waveform analysis metrics */}
        {segment.waveformAnalysis?.origSpeechDuration !== undefined &&
          segment.waveformAnalysis.origSpeechDuration > 0 && (
            <span
              className="text-[10px] px-1.5 py-0.5 rounded bg-blue-500/10 text-blue-300/90 border border-blue-500/25 font-mono tabular-nums flex-shrink-0"
              title={`Original speech waveform: ${segment.waveformAnalysis.origSpeechDuration.toFixed(1)}s voice, ${(segment.waveformAnalysis.origSilenceAfter ?? 0).toFixed(1)}s trailing pause`}
            >
              Orig: {segment.waveformAnalysis.origSpeechDuration.toFixed(1)}s
            </span>
          )}

        {segment.audioDuration !== undefined && segment.audioDuration > 0 && (
          <span
            className="text-[10px] px-1.5 py-0.5 rounded bg-purple-500/10 text-purple-300/90 border border-purple-500/25 font-mono tabular-nums flex-shrink-0"
            title={`Generated dubbed TTS audio: ${segment.audioDuration.toFixed(1)}s`}
          >
            Dub: {segment.audioDuration.toFixed(1)}s
          </span>
        )}

        {/* sync badge */}
        <SyncBadge segment={segment} />

        {/* Speed-Up Video button on SHORT segments */}
        {(segment.syncStatus === "short" || (segment.shortSpeedUp && computeShortSpeedFactor(segment) > 1.03)) && (() => {
          const factor = computeShortSpeedFactor(segment);
          if (factor <= 1.03) return null;
          const avail = Math.max(0.1, segment.endTime - segment.startTime);
          const zones = segment.waveformAnalysis?.speedZones;
          const saved =
            zones && zones.length > 0
              ? zones.reduce((sum, z) => sum + ((z.endTime - z.startTime) - (z.endTime - z.startTime) / z.speedFactor), 0)
              : avail - avail / factor;
          const zoneTip =
            zones && zones.length > 1
              ? `Waveform-guided speed-up: ${zones.map((z) => `${z.zone} ${z.speedFactor.toFixed(2)}×`).join(", ")}`
              : "Automatically speeds up video to match dubbed voice with zero dead silence";
          return (
            <button
              onClick={() => onToggleShortSpeedUp(segment.id)}
              className={`apple-btn text-[10px] font-medium px-2 py-0.5 rounded-full border flex-shrink-0 ${
                segment.shortSpeedUp
                  ? "bg-emerald-950/70 text-emerald-300 border-emerald-500/50"
                  : "bg-white/[0.04] text-[#8E95A5] border-white/[0.1] hover:text-emerald-300 hover:border-emerald-500/40"
              }`}
              title={zoneTip}
            >
              {segment.shortSpeedUp
                ? zones && zones.length > 1
                  ? `⚡ Smart Speed-Up (-${saved.toFixed(1)}s)`
                  : `⚡ Auto Speed-Up (${factor.toFixed(2)}× · -${saved.toFixed(1)}s)`
                : `⚡ Speed-Up (${factor.toFixed(2)}×)`}
            </button>
          );
        })()}

        {/* 1-click Fit TTS speed button on OVERRUN lines */}
        {segment.syncStatus === "overrun" && !isGenerating && (
          <button
            onClick={() => onAutoFit(segment.id)}
            className="apple-btn text-[10px] font-semibold px-2 py-0.5 rounded-full border bg-amber-500/15 hover:bg-amber-500/25 text-amber-300 border-amber-500/40 flex-shrink-0"
            title="Auto-fit TTS voice speed (up to 1.35×) to shrink or remove this overrun"
          >
            🎯 Fit TTS
          </button>
        )}

        {/* Freeze & Zoom Video button (available on every segment) */}
        {(() => {
          const manualSum = (segment.manualFreezes ?? []).reduce(
            (acc, m) => acc + m.duration,
            0
          );
          const autoNeeded =
            segment.syncStatus === "overrun"
              ? neededFreezeSeconds ?? (segment.overrunSeconds ?? 0) + 0.05
              : 0;
          const totalFreeze = Math.max(autoNeeded, manualSum);
          return (
            <button
              onClick={() => onToggleFreezeExtend(segment.id)}
              className={`text-[10px] font-medium px-2 py-0.5 rounded border transition-colors flex-shrink-0 ${
                segment.freezeExtend
                  ? "bg-cyan-950/70 text-cyan-300 border-cyan-600/50"
                  : segment.syncStatus === "overrun"
                  ? "bg-[#0B0C10] text-amber-300/90 border-amber-500/35 hover:text-cyan-300 hover:border-cyan-600/40"
                  : "bg-[#0B0C10] text-[#8892A4] border-[#1E222D] hover:text-cyan-300 hover:border-cyan-600/40"
              }`}
              title="Pause & smoothly zoom the video during this segment (auto-extends overrun or add manual freeze points)"
            >
              {segment.freezeExtend
                ? totalFreeze > 0
                  ? `⏸ Auto Freeze+Zoom (+${totalFreeze.toFixed(1)}s)`
                  : "⏸ Auto Freeze+Zoom"
                : "⏸ Freeze+Zoom"}
            </button>
          );
        })()}

        {/* interactive per-segment voice & speed selectors */}
        <div className="flex items-center gap-1.5 flex-1 min-w-0">
          <select
            value={segment.voice || globalVoice}
            onChange={(e) => onVoiceChange(segment.id, e.target.value)}
            className="bg-[#0B0C10] text-[#A8B2C4] border border-[#1E222D] rounded px-1.5 py-0.5 text-[11px] focus:outline-none focus:border-[#3B5998] cursor-pointer hover:text-[#E8EAF0]"
            title="Voice for this segment"
          >
            {["M1", "M2", "M3", "M4", "M5", "F1", "F2", "F3", "F4", "F5"].map(
              (v) => (
                <option key={v} value={v}>
                  {v === globalVoice ? `${v} (Default)` : v}
                </option>
              )
            )}
          </select>

          <select
            value={segment.speed === "auto" ? "auto" : String(segment.speed)}
            onChange={(e) => {
              const val = e.target.value;
              onSpeedChange(segment.id, val === "auto" ? "auto" : Number(val));
            }}
            className="bg-[#0B0C10] text-[#A8B2C4] border border-[#1E222D] rounded px-1.5 py-0.5 text-[11px] focus:outline-none focus:border-[#3B5998] cursor-pointer hover:text-[#E8EAF0]"
            title="TTS voice speed for this segment"
          >
            <option value="auto">TTS: Auto</option>
            <option value="0.85">TTS: 0.85×</option>
            <option value="0.95">TTS: 0.95×</option>
            <option value="1">TTS: 1.0×</option>
            <option value="1.1">TTS: 1.1×</option>
            <option value="1.2">TTS: 1.2×</option>
            <option value="1.35">TTS: 1.35×</option>
          </select>

          {onManualVideoSpeedChange && (
            <select
              value={segment.manualVideoSpeed === undefined ? "auto" : String(segment.manualVideoSpeed)}
              onChange={(e) => {
                const val = e.target.value;
                onManualVideoSpeedChange(segment.id, val === "auto" ? undefined : Number(val));
              }}
              className={`bg-[#0B0C10] border rounded px-1.5 py-0.5 text-[11px] focus:outline-none focus:border-[#3B5998] cursor-pointer ${
                segment.manualVideoSpeed !== undefined && Math.abs(segment.manualVideoSpeed - 1.0) >= 0.03
                  ? "text-emerald-300 border-emerald-500/40"
                  : "text-[#A8B2C4] border-[#1E222D] hover:text-[#E8EAF0]"
              }`}
              title="Manual video speed override for this segment (increase speed or stretch slow-mo)"
            >
              <option value="auto">Vid: Auto</option>
              <option value="0.75">Vid: 0.75×</option>
              <option value="0.85">Vid: 0.85×</option>
              <option value="1">Vid: 1.0×</option>
              <option value="1.15">Vid: 1.15×</option>
              <option value="1.25">Vid: 1.25×</option>
              <option value="1.5">Vid: 1.5×</option>
              <option value="2">Vid: 2.0×</option>
            </select>
          )}
        </div>

        {/* right side controls */}
        <div className="flex items-center gap-1 flex-shrink-0">
          {/* generating spinner */}
          {isGenerating && (
            <Loader2
              size={14}
              className="text-indigo-400 animate-spin mr-1"
            />
          )}

          {/* preview headphones */}
          <button
            className={`p-1 rounded hover:bg-white/5 transition-colors disabled:opacity-30 ${
              segment.audioBuffer
                ? "text-[#4A6EC3] hover:text-[#E8EAF0]"
                : "text-[#8892A4] hover:text-[#E8EAF0]"
            }`}
            onClick={() => onPreview(segment.id)}
            disabled={isGenerating}
            title={
              segment.audioBuffer
                ? "Play generated TTS audio"
                : "Generate & preview TTS for this line"
            }
          >
            <Headphones size={14} />
          </button>

          {/* more actions */}
          <div className="relative">
            <button
              className="p-1 rounded text-[#8892A4] hover:text-[#E8EAF0] hover:bg-white/5 transition-colors"
              onClick={() => setMenuOpen((v) => !v)}
              title="More actions"
            >
              <MoreHorizontal size={14} />
            </button>
            {menuOpen && (
              <DropdownMenu
                onRegenerate={() => onRegenerate(segment.id)}
                onAutoFit={() => onAutoFit(segment.id)}
                onSnapToOriginal={() => onSnapToOriginal(segment.id)}
                onDelete={() => onDelete(segment.id)}
                onClose={() => setMenuOpen(false)}
                hasOriginal={hasOriginal}
              />
            )}
          </div>

          {/* delete shortcut */}
          <button
            className="p-1 rounded text-[#8892A4] hover:text-red-400 hover:bg-red-900/10 transition-colors"
            onClick={() => onDelete(segment.id)}
            title="Delete segment"
          >
            <Trash2 size={14} />
          </button>

          {/* expand/collapse */}
          <button
            className="p-1 rounded text-[#8892A4] hover:text-[#E8EAF0] hover:bg-white/5 transition-colors"
            onClick={() => setExpanded((v) => !v)}
            title={expanded ? "Collapse" : "Expand"}
          >
            {expanded ? <ChevronUp size={14} /> : <ChevronDown size={14} />}
          </button>
        </div>
      </div>

      {/* ── Manual Freeze & Zoom Planner (when Freeze+Zoom is ON) ─── */}
      {segment.freezeExtend && (() => {
          const totalNeeded =
            segment.syncStatus === "overrun"
              ? Number(
                  (neededFreezeSeconds ?? (segment.overrunSeconds ?? 0) + 0.05).toFixed(2)
                )
              : 0;
          const manuals = segment.manualFreezes ?? [];
          const manualSum = Number(
            manuals.reduce((acc, m) => acc + m.duration, 0).toFixed(2)
          );
          const remainingAtEnd = Number(Math.max(0, totalNeeded - manualSum).toFixed(2));
          const playheadInSegment =
            activePlaybackTime !== undefined &&
            activePlaybackTime >= segment.startTime &&
            activePlaybackTime <= segment.endTime
              ? activePlaybackTime
              : (segment.startTime + segment.endTime) / 2;
          const targetAtTime =
            manualAtOffset.trim() !== "" && Number.isFinite(Number(manualAtOffset))
              ? Math.max(
                  segment.startTime,
                  Math.min(segment.endTime, segment.startTime + Number(manualAtOffset))
                )
              : playheadInSegment;

          return (
            <div className="animate-apple-slide mt-2.5 ml-2 sm:ml-6 rounded-xl px-3.5 py-2.5 text-[11px] bg-[#5AC8FA]/[0.07] border border-[#5AC8FA]/25 space-y-2">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-2 text-cyan-200 font-mono">
                  <span>Needed: {totalNeeded.toFixed(1)}s</span>
                  <span className="text-[#8892A4]">·</span>
                  <span>Manual: {manualSum.toFixed(1)}s</span>
                  <span className="text-[#8892A4]">·</span>
                  <span className={remainingAtEnd > 0 ? "text-amber-300" : "text-emerald-300"}>
                    {manuals.length === 0 && remainingAtEnd > 2.4 && duration >= 5.0
                      ? `Smart split: ${Math.min(3, Math.ceil(remainingAtEnd / 2.1))} holds (~${(remainingAtEnd / Math.min(3, Math.ceil(remainingAtEnd / 2.1))).toFixed(1)}s ea)`
                      : `Auto at end: ${remainingAtEnd.toFixed(1)}s`}
                  </span>
                </div>

                <div className="flex items-center gap-1.5">
                  <label className="flex items-center gap-1 text-[#8892A4]">
                    <span>@+s</span>
                    <input
                      type="number"
                      min={0}
                      max={Number(duration.toFixed(1))}
                      step={0.1}
                      placeholder={(playheadInSegment - segment.startTime).toFixed(1)}
                      value={manualAtOffset}
                      onChange={(e) => setManualAtOffset(e.target.value)}
                      className="w-14 bg-[#0B0C10] border border-[#1E222D] rounded px-1.5 py-0.5 text-[#E8EAF0] font-mono text-[11px] outline-none focus:border-cyan-500"
                      title="Seconds into this segment (leave blank to use video playhead)"
                    />
                  </label>
                  <label className="flex items-center gap-1 text-[#8892A4]">
                    <span>Hold</span>
                    <input
                      type="number"
                      min={0.2}
                      max={30}
                      step={0.5}
                      value={manualFreezeSec}
                      onChange={(e) => setManualFreezeSec(e.target.value)}
                      className="w-14 bg-[#0B0C10] border border-[#1E222D] rounded px-1.5 py-0.5 text-[#E8EAF0] font-mono text-[11px] outline-none focus:border-cyan-500"
                      title="Freeze duration in seconds"
                    />
                  </label>
                  <button
                    onClick={() => {
                      const dur = Math.max(0.2, Number(manualFreezeSec) || 1);
                      onAddManualFreeze(segment.id, targetAtTime, dur);
                    }}
                    className="px-2 py-0.5 rounded bg-cyan-700/60 hover:bg-cyan-600/80 text-white font-medium transition-colors"
                    title="Add manual freeze & zoom point inside this segment"
                  >
                    + Add Freeze ({fmtTime(targetAtTime)})
                  </button>
                </div>
              </div>

              {manuals.length > 0 && (
                <div className="flex flex-wrap items-center gap-1.5">
                  {manuals.map((m) => (
                    <span
                      key={m.id}
                      className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded bg-[#0B0C10] border border-cyan-500/30 text-cyan-300 font-mono text-[10px]"
                    >
                      ⏸ {fmtTime(m.atTime)} · {m.duration.toFixed(1)}s
                      <button
                        onClick={() => onRemoveManualFreeze(segment.id, m.id)}
                        className="text-[#8892A4] hover:text-red-400 font-bold"
                        title="Remove manual freeze"
                      >
                        ×
                      </button>
                    </span>
                  ))}
                </div>
              )}
            </div>
          );
        })()}

      {/* ── body (collapsible) ────────────────────────────────────── */}
      {expanded && (
        <div className="mt-2">
          {/* dual-SRT original reference */}
          {showOriginal && hasOriginal && (
            <div className="flex items-start gap-2 mb-1.5 pl-7">
              <p className="text-[11px] text-[#8892A4]/70 italic flex-1 leading-relaxed">
                <span className="not-italic text-[#8892A4]/50 mr-1">Orig:</span>
                {segment.originalStartTime !== undefined &&
                  segment.originalEndTime !== undefined && (
                    <span className="font-mono mr-1 text-[#8892A4]/50">
                      {fmtTime(segment.originalStartTime)} →{" "}
                      {fmtTime(segment.originalEndTime)} ·{" "}
                    </span>
                  )}
                {truncate(segment.originalText ?? "", 80)}
              </p>
              {(segment.originalStartTime !== undefined) && (
                <button
                  className="flex-shrink-0 text-[10px] px-2 py-0.5 rounded bg-indigo-900/50 text-indigo-400 border border-indigo-700/40 hover:bg-indigo-800/60 transition-colors"
                  onClick={() => onSnapToOriginal(segment.id)}
                  title="Snap timing to original"
                >
                  Snap
                </button>
              )}
            </div>
          )}

          {/* editable text area */}
          <div
            className={[
              "rounded-lg transition-colors",
              isScriptModified
                ? "border border-amber-500/45 bg-amber-950/15 py-1.5 px-2 ml-1 sm:ml-6"
                : "",
            ]
              .filter(Boolean)
              .join(" ")}
          >
            <textarea
              ref={textareaRef}
              className={[
                "w-full bg-transparent border-none outline-none resize-none",
                "text-[#E8EAF0] text-[13px] leading-relaxed pr-2",
                isScriptModified ? "pl-1" : "pl-2 sm:pl-7",
                "placeholder-[#8892A4]/40 min-h-[44px]",
                isGenerating ? "opacity-50 cursor-not-allowed" : "",
              ]
                .filter(Boolean)
                .join(" ")}
              value={segment.text}
              onChange={handleTextChange}
              disabled={isGenerating}
              placeholder="Enter translated Hindi/script text…"
              rows={1}
              spellCheck={false}
            />

            {(isScriptModified || (hasNext && (onPushLastSentenceNext || onPullFirstSentenceNext))) && (
              <div
                className={[
                  "flex flex-wrap items-center gap-1.5 mt-1 pt-1 border-t border-white/[0.05]",
                  isScriptModified ? "px-1" : "pl-2 sm:pl-7 pr-2",
                ].join(" ")}
              >
                {isScriptModified && (
                  <>
                    <span className="inline-flex items-center px-1.5 py-0.5 rounded text-[10px] font-semibold bg-amber-900/50 text-amber-300 border border-amber-600/40">
                      Script Modified
                    </span>
                    <button
                      type="button"
                      disabled={isGenerating}
                      onClick={() => onRegenerate(segment.id)}
                      className="inline-flex items-center gap-1 px-2 py-0.5 rounded text-[10px] font-semibold bg-amber-600/80 hover:bg-amber-500 text-white transition-colors disabled:opacity-40"
                      title="Regenerate TTS voice for this edited Hindi line"
                    >
                      <RefreshCw size={10} />
                      Regenerate Line
                    </button>
                  </>
                )}

                {hasNext && onPushLastSentenceNext && segment.text.trim().length > 0 && (
                  <button
                    type="button"
                    disabled={isGenerating}
                    onClick={() => onPushLastSentenceNext(segment.id)}
                    className="inline-flex items-center gap-1 px-2 py-0.5 rounded text-[10px] text-[#8E95A5] hover:text-white bg-white/[0.04] hover:bg-white/[0.09] border border-white/[0.07] transition-colors disabled:opacity-40"
                    title="Move last Hindi sentence/clause down to Next segment (reduces overrun here)"
                  >
                    ↓ Push Last → Next
                  </button>
                )}

                {hasNext && onPullFirstSentenceNext && (
                  <button
                    type="button"
                    disabled={isGenerating}
                    onClick={() => onPullFirstSentenceNext(segment.id)}
                    className="inline-flex items-center gap-1 px-2 py-0.5 rounded text-[10px] text-[#8E95A5] hover:text-white bg-white/[0.04] hover:bg-white/[0.09] border border-white/[0.07] transition-colors disabled:opacity-40"
                    title="Pull first Hindi sentence/clause up from Next segment (fills short line)"
                  >
                    ↑ Pull Next First ←
                  </button>
                )}
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
});

export default SegmentRow;
