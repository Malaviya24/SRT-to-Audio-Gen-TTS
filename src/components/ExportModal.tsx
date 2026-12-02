"use client";

import React from "react";
import {
  X,
  Film,
  Smartphone,
  Video,
  Clapperboard,
  Download,
  Music,
  FileText,
  Sparkles,
  CheckCircle2,
  Sliders,
} from "lucide-react";
import type {
  ExportFormat,
  ExportPlatformPreset,
  PreviewTextOverlay,
  SystemHardwareProfile,
  VideoFitMode,
  VideoFramingConfig,
} from "@/types/dubbing";
import {
  PLATFORM_PRESETS,
  isFramingModified,
  resolveSourceCropPixels,
  resolveTargetDimensions,
} from "@/lib/videoFraming";

interface ExportModalProps {
  isOpen: boolean;
  onClose: () => void;
  onExport: (format: ExportFormat) => void;
  hasMedia: boolean;
  hasVideo: boolean;
  hasSegments: boolean;
  hasBgAudio: boolean;
  isExporting: boolean;
  framing: VideoFramingConfig;
  onFramingChange: (patch: Partial<VideoFramingConfig>) => void;
  sourceDims: { width: number; height: number } | null;
  textOverlays: PreviewTextOverlay[];
  freezeCount: number;
  speedUpCount: number;
  hardwareProfile: SystemHardwareProfile | null;
}

const PRESET_ORDER: ExportPlatformPreset[] = [
  "youtube",
  "yt_shorts",
  "ig_reel",
  "ig_feed",
  "youtube_4k",
  "original",
];

function PresetIcon({ id }: { id: ExportPlatformPreset }) {
  if (id === "youtube" || id === "youtube_4k") {
    return <Video size={16} className="text-red-400" />;
  }
  if (id === "yt_shorts") {
    return <Smartphone size={16} className="text-red-400" />;
  }
  if (id === "ig_reel" || id === "ig_feed") {
    return <Clapperboard size={16} className="text-pink-400" />;
  }
  return <Film size={16} className="text-[#5AC8FA]" />;
}

export default function ExportModal({
  isOpen,
  onClose,
  onExport,
  hasMedia,
  hasVideo,
  hasSegments,
  hasBgAudio,
  isExporting,
  framing,
  onFramingChange,
  sourceDims,
  textOverlays,
  freezeCount,
  speedUpCount,
  hardwareProfile,
}: ExportModalProps) {
  if (!isOpen) return null;

  const activeSpec = PLATFORM_PRESETS[framing.preset] ?? PLATFORM_PRESETS.original;
  const srcCropInfo = resolveSourceCropPixels(sourceDims, framing.sourceCrop);
  const targetDims = resolveTargetDimensions(
    framing.preset,
    sourceDims,
    framing.sourceCrop
  );
  const visibleOverlays = textOverlays.filter(
    (o) => o.visible && o.text.trim().length > 0
  );
  const framingChanged = isFramingModified(framing, sourceDims);
  const willReencode =
    framingChanged ||
    visibleOverlays.length > 0 ||
    freezeCount > 0 ||
    speedUpCount > 0;

  return (
    <div
      className="animate-apple-backdrop fixed inset-0 z-50 flex items-center justify-center p-4"
      style={{ background: "rgba(4, 5, 9, 0.74)", backdropFilter: "blur(14px)" }}
      onClick={onClose}
    >
      <div
        className="animate-apple-modal apple-modal w-full max-w-2xl rounded-2xl p-5 sm:p-6 text-[#F5F5F7] max-h-[90vh] overflow-y-auto space-y-4"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="flex items-start justify-between gap-3 border-b border-white/[0.08] pb-3">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-xl bg-[#0A84FF]/20 border border-[#0A84FF]/40 flex items-center justify-center text-[#5AC8FA]">
              <Download size={19} />
            </div>
            <div>
              <h2 className="text-base font-semibold text-white">
                Social Export Studio
              </h2>
              <p className="text-xs text-[#8E95A5]">
                Export optimized for YouTube, YouTube Shorts, Instagram Reels, or audio/SRT
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-lg text-[#8E95A5] hover:text-white hover:bg-white/[0.08]"
          >
            <X size={16} />
          </button>
        </div>

        {/* Platform Preset Grid */}
        <div className="space-y-2">
          <div className="text-[11px] font-semibold uppercase tracking-wider text-[#9BA3B4]">
            1. Choose Video Platform Preset
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 gap-2">
            {PRESET_ORDER.map((id) => {
              const spec = PLATFORM_PRESETS[id];
              const selected = framing.preset === id;
              const dims = resolveTargetDimensions(id, sourceDims, framing.sourceCrop);
              return (
                <button
                  key={id}
                  type="button"
                  onClick={() =>
                    onFramingChange({
                      preset: id,
                      targetWidth: dims.width,
                      targetHeight: dims.height,
                    })
                  }
                  className={`apple-btn text-left rounded-xl p-2.5 border transition-all flex flex-col gap-1 ${
                    selected
                      ? "bg-[#0A84FF]/20 border-[#0A84FF] shadow-[0_0_16px_rgba(10,132,255,0.22)]"
                      : "bg-white/[0.03] border-white/[0.08] hover:bg-white/[0.07]"
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-1.5 font-semibold text-xs text-white">
                      <PresetIcon id={id} />
                      <span>{spec.label}</span>
                    </div>
                    {selected && <CheckCircle2 size={13} className="text-[#5AC8FA] shrink-0" />}
                  </div>
                  <div className="mono text-[10px] text-[#5AC8FA]">
                    {spec.aspectLabel} · {dims.width}×{dims.height} · {spec.fps}fps
                  </div>
                  <div className="text-[10px] text-[#8E95A5] leading-snug">
                    {spec.description}
                  </div>
                </button>
              );
            })}
          </div>
        </div>

        {/* Fit Mode Selector (relevant whenever framing / aspect changes) */}
        <div className="space-y-2">
          <div className="flex items-center justify-between">
            <span className="text-[11px] font-semibold uppercase tracking-wider text-[#9BA3B4] flex items-center gap-1.5">
              <Sliders size={12} />
              2. Framing &amp; Aspect Fit Mode
            </span>
            <span className="mono text-[10px] text-[#8E95A5]">
              {srcCropInfo.isSourceCropped
                ? `Source Crop: ${srcCropInfo.scW}×${srcCropInfo.scH} · `
                : ""}
              Zoom: {framing.zoom.toFixed(2)}× · Pan: ({framing.panX.toFixed(2)}, {framing.panY.toFixed(2)})
            </span>
          </div>

          <div className="grid grid-cols-3 gap-2">
            {(
              [
                {
                  id: "crop-fill",
                  label: "Crop & Fill",
                  desc: "Fills entire screen cleanly (no bars)",
                },
                {
                  id: "fit-blur",
                  label: "Fit + Blur BG",
                  desc: "Full video + blurred background (Reels)",
                },
                {
                  id: "fit-black",
                  label: "Fit + Black Bars",
                  desc: "Letterbox / pillarbox full view",
                },
              ] as Array<{ id: VideoFitMode; label: string; desc: string }>
            ).map((m) => (
              <button
                key={m.id}
                type="button"
                onClick={() => onFramingChange({ fitMode: m.id })}
                className={`apple-btn rounded-xl px-2.5 py-2 border text-left transition-all ${
                  framing.fitMode === m.id
                    ? "bg-[#5E5CE6]/25 border-[#818CF8] text-white"
                    : "bg-white/[0.03] border-white/[0.08] text-[#B0B7C6] hover:bg-white/[0.07]"
                }`}
              >
                <div className="text-xs font-semibold">{m.label}</div>
                <div className="text-[10px] text-[#8E95A5]">{m.desc}</div>
              </button>
            ))}
          </div>
        </div>

        {/* Live Render Pipeline Summary */}
        <div className="rounded-xl bg-white/[0.04] border border-white/[0.08] p-3 grid grid-cols-2 sm:grid-cols-4 gap-2 text-[11px]">
          <div>
            <div className="text-[10px] text-[#8E95A5]">Output Canvas</div>
            <div className="mono font-semibold text-white">
              {targetDims.width}×{targetDims.height} ({activeSpec.aspectLabel})
            </div>
          </div>
          <div>
            <div className="text-[10px] text-[#8E95A5]">Text Overlays</div>
            <div className="font-semibold text-[#5AC8FA]">
              {visibleOverlays.length > 0
                ? `${visibleOverlays.length} Active Layer${visibleOverlays.length > 1 ? "s" : ""}`
                : "None"}
            </div>
          </div>
          <div>
            <div className="text-[10px] text-[#8E95A5]">Timeline Edits</div>
            <div className="font-semibold text-emerald-300">
              {freezeCount + speedUpCount > 0
                ? `${freezeCount} Freeze · ${speedUpCount} Speed`
                : "Original Timing"}
            </div>
          </div>
          <div>
            <div className="text-[10px] text-[#8E95A5]">Render Mode</div>
            <div className="font-semibold text-[#C4B5FD]">
              {willReencode
                ? hardwareProfile?.nativeFfmpegAvailable
                  ? "Native GPU/High-H264"
                  : "High Profile H.264"
                : "Instant Lossless Copy"}
            </div>
          </div>
        </div>

        {/* Primary Action Buttons */}
        <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              disabled={(!hasMedia && !hasSegments && !hasBgAudio) || isExporting}
              onClick={() => {
                onClose();
                onExport("wav");
              }}
              className="apple-btn inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-white/[0.06] hover:bg-white/[0.12] text-xs font-medium text-[#E5E7EB] border border-white/[0.09] disabled:opacity-40"
            >
              <Music size={13} className="text-[#5AC8FA]" />
              Audio (.wav)
            </button>
            <button
              type="button"
              disabled={!hasSegments || isExporting}
              onClick={() => {
                onClose();
                onExport("srt");
              }}
              className="apple-btn inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-white/[0.06] hover:bg-white/[0.12] text-xs font-medium text-[#E5E7EB] border border-white/[0.09] disabled:opacity-40"
            >
              <FileText size={13} className="text-[#30D158]" />
              Script (.srt)
            </button>
          </div>

          <button
            type="button"
            disabled={!hasVideo || isExporting}
            onClick={() => {
              onClose();
              onExport("mp4");
            }}
            className="apple-btn inline-flex items-center gap-2 px-5 py-2.5 rounded-xl bg-gradient-to-b from-[#2E94FF] to-[#0A84FF] hover:brightness-110 text-xs font-semibold text-white shadow-[0_4px_18px_rgba(10,132,255,0.4)] disabled:opacity-40 disabled:cursor-not-allowed"
          >
            <Sparkles size={14} />
            Export {activeSpec.shortLabel} MP4 ({targetDims.width}×{targetDims.height})
          </button>
        </div>
      </div>
    </div>
  );
}
