"use client";

import React from "react";
import {
  Type,
  Plus,
  Trash2,
  Eye,
  EyeOff,
  Copy,
  AlignLeft,
  AlignCenter,
  AlignRight,
  Clock,
  Sparkles,
} from "lucide-react";
import type {
  PreviewTextOverlay,
  DubbingSegment,
  TextBgMode,
  TextFontPreset,
} from "@/types/dubbing";
import {
  TEXT_FONT_PRESETS,
  createDefaultTextOverlay,
  resolveTextBgMode,
} from "@/lib/textOverlayRenderer";

interface TextOverlayInspectorProps {
  overlays: PreviewTextOverlay[];
  selectedId: string | null;
  currentTime: number;
  duration: number;
  segments: DubbingSegment[];
  cleanPreview?: boolean;
  onToggleCleanPreview?: () => void;
  onSelect: (id: string | null) => void;
  onChange: (overlays: PreviewTextOverlay[]) => void;
  onClose?: () => void;
}

const COLOR_SWATCHES = [
  "#FFFFFF",
  "#FFE600",
  "#0A84FF",
  "#5AC8FA",
  "#30D158",
  "#FF453A",
  "#FF9F0A",
  "#000000",
];

const STYLE_PRESETS: Array<{
  id: string;
  label: string;
  patch: Partial<PreviewTextOverlay>;
}> = [
  {
    id: "floating",
    label: "Pure Transparent",
    patch: {
      bgMode: "none",
      backgroundOpacity: 0,
      color: "#FFFFFF",
      strokeColor: "#000000",
      strokeWidth: 4,
      shadow: true,
      boxWidthPercent: 94,
      fontPreset: "modern",
      lineHeight: 1.18,
    },
  },
  {
    id: "banner",
    label: "Full Reel Banner",
    patch: {
      bgMode: "banner",
      backgroundColor: "#000000",
      backgroundOpacity: 0.85,
      color: "#FFFFFF",
      strokeWidth: 0,
      shadow: false,
      boxWidthPercent: 100,
      borderRadiusScale: 0,
      paddingYScale: 0.3,
      lineHeight: 1.18,
    },
  },
  {
    id: "hook",
    label: "Yellow Hook Pill",
    patch: {
      bgMode: "pill",
      backgroundColor: "#FFE600",
      backgroundOpacity: 1,
      color: "#000000",
      strokeWidth: 0,
      shadow: false,
      boxWidthPercent: 92,
      borderRadiusScale: 0.24,
      paddingXScale: 0.52,
      paddingYScale: 0.22,
      lineHeight: 1.16,
    },
  },
  {
    id: "glass",
    label: "Dark Glass Sub",
    patch: {
      bgMode: "pill",
      backgroundColor: "#000000",
      backgroundOpacity: 0.58,
      color: "#FFFFFF",
      strokeWidth: 0,
      shadow: true,
      boxWidthPercent: 92,
      borderRadiusScale: 0.28,
      paddingXScale: 0.48,
      paddingYScale: 0.22,
      lineHeight: 1.18,
    },
  },
];

function fmtSec(sec: number): string {
  const m = Math.floor(sec / 60);
  const s = (sec % 60).toFixed(1).padStart(4, "0");
  return `${m}:${s}`;
}

export default function TextOverlayInspector({
  overlays,
  selectedId,
  currentTime,
  duration,
  segments,
  cleanPreview = false,
  onToggleCleanPreview,
  onSelect,
  onChange,
  onClose,
}: TextOverlayInspectorProps) {
  const selected = overlays.find((o) => o.id === selectedId) ?? null;

  const updateSelected = (patch: Partial<PreviewTextOverlay>) => {
    if (!selected) return;
    onChange(
      overlays.map((o) => (o.id === selected.id ? { ...o, ...patch } : o))
    );
  };

  const handleAdd = () => {
    const newItem = createDefaultTextOverlay({
      text: overlays.length === 0 ? "Subscribe / Follow!" : `Text ${overlays.length + 1}`,
      yPercent: overlays.length === 0 ? 18 : Math.min(82, 22 + overlays.length * 10),
    });
    onChange([...overlays, newItem]);
    onSelect(newItem.id);
  };

  const handleDuplicate = (item: PreviewTextOverlay) => {
    const copy = createDefaultTextOverlay({
      ...item,
      id: undefined,
      yPercent: Math.min(90, item.yPercent + 8),
    });
    onChange([...overlays, copy]);
    onSelect(copy.id);
  };

  const handleDelete = (id: string) => {
    const next = overlays.filter((o) => o.id !== id);
    onChange(next);
    if (selectedId === id) {
      onSelect(next[0]?.id ?? null);
    }
  };

  const handleImportFromSrt = () => {
    if (!segments || segments.length === 0) return;
    const imported = segments.map((seg) =>
      createDefaultTextOverlay({
        text: seg.text,
        xPercent: 50,
        yPercent: 78,
        fontSizePx: 42,
        bgMode: "none",
        backgroundOpacity: 0,
        strokeWidth: 4,
        boxWidthPercent: 94,
        startTime: seg.startTime,
        endTime: seg.endTime,
      })
    );
    onChange([...overlays, ...imported]);
    if (imported[0]) onSelect(imported[0].id);
  };

  const activeBgMode: TextBgMode = selected ? resolveTextBgMode(selected) : "none";

  return (
    <div className="rounded-xl bg-[#0F1117]/95 border border-white/[0.08] p-3 space-y-2.5 text-xs">
      {/* Header row */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-white/[0.07] pb-2">
        <div className="flex items-center gap-2">
          <Type size={14} className="text-[#5AC8FA]" />
          <span className="font-semibold text-[#F5F5F7]">
            Preview Text Studio ({overlays.length})
          </span>
          <span className="text-[10px] text-[#8E95A5] hidden sm:inline">
            Drag to move · Edge grips resize width · Corner dot scales size
          </span>
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          {onToggleCleanPreview && (
            <button
              type="button"
              onClick={onToggleCleanPreview}
              className={`apple-btn inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border text-[11px] font-medium ${
                cleanPreview
                  ? "bg-emerald-500/20 border-emerald-400/50 text-emerald-200"
                  : "bg-white/[0.05] border-white/[0.08] text-[#B0B7C6] hover:text-white"
              }`}
              title="Hide dashed selection box & handles to inspect exact exported look"
            >
              {cleanPreview ? <Eye size={11} /> : <EyeOff size={11} />}
              {cleanPreview ? "Clean View ON" : "Clean View"}
            </button>
          )}
          {segments.length > 0 && (
            <button
              type="button"
              onClick={handleImportFromSrt}
              className="apple-btn inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-[#5E5CE6]/20 hover:bg-[#5E5CE6]/35 text-[#C4B5FD] border border-[#5E5CE6]/40 text-[11px] font-medium"
              title="Add timed caption overlays from your dubbed SRT segments"
            >
              <Sparkles size={11} />
              Import SRT Captions
            </button>
          )}
          <button
            type="button"
            onClick={handleAdd}
            className="apple-btn inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-[#0A84FF] hover:brightness-110 text-white text-[11px] font-semibold"
          >
            <Plus size={12} />
            Add Text
          </button>
          {onClose && (
            <button
              type="button"
              onClick={onClose}
              className="px-2 py-1 rounded-lg bg-white/[0.06] hover:bg-white/[0.12] text-[#9BA3B4] hover:text-white text-[11px]"
            >
              Done
            </button>
          )}
        </div>
      </div>

      {/* Layer selector chips */}
      {overlays.length === 0 ? (
        <div className="py-3 text-center text-[#8E95A5] text-[11px]">
          No text overlays yet. Click <strong>+ Add Text</strong> to place titles or captions cleanly without forced borders or boxes.
        </div>
      ) : (
        <div className="flex flex-wrap gap-1.5 max-h-24 overflow-y-auto py-0.5">
          {overlays.map((ov, idx) => {
            const isSel = ov.id === selected?.id;
            return (
              <div
                key={ov.id}
                onClick={() => onSelect(ov.id)}
                className={`group flex items-center gap-1.5 px-2.5 py-1 rounded-lg border cursor-pointer transition-all max-w-[220px] ${
                  isSel
                    ? "bg-[#0A84FF]/20 border-[#0A84FF] text-white"
                    : "bg-white/[0.04] border-white/[0.08] text-[#C8CDD8] hover:bg-white/[0.08]"
                }`}
              >
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    onChange(
                      overlays.map((x) =>
                        x.id === ov.id ? { ...x, visible: !x.visible } : x
                      )
                    );
                  }}
                  className="text-[#8E95A5] hover:text-white shrink-0"
                  title={ov.visible ? "Hide layer" : "Show layer"}
                >
                  {ov.visible ? <Eye size={11} /> : <EyeOff size={11} />}
                </button>
                <span className="truncate text-[11px] font-medium">
                  #{idx + 1} {ov.text.trim() || "(Empty)"}
                </span>
                <span className="mono text-[9px] text-[#8E95A5] shrink-0">
                  {ov.endTime === null
                    ? "All"
                    : `${fmtSec(ov.startTime)}-${fmtSec(ov.endTime)}`}
                </span>
              </div>
            );
          })}
        </div>
      )}

      {/* Selected Overlay Editor */}
      {selected && (
        <div className="rounded-xl bg-black/35 border border-white/[0.07] p-2.5 space-y-2.5">
          {/* 1-Click Pro Style Presets */}
          <div className="flex flex-wrap items-center gap-1.5 pb-1 border-b border-white/[0.06]">
            <span className="text-[10px] font-medium text-[#8E95A5] mr-1">
              Pro Styles:
            </span>
            {STYLE_PRESETS.map((preset) => (
              <button
                key={preset.id}
                type="button"
                onClick={() => updateSelected(preset.patch)}
                className="apple-btn px-2 py-0.5 rounded-md bg-white/[0.05] hover:bg-[#0A84FF]/25 border border-white/[0.09] hover:border-[#0A84FF]/60 text-[10px] text-[#E5E7EB] transition-all"
              >
                {preset.label}
              </button>
            ))}
          </div>

          {/* Text Input & Layer Quick Actions */}
          <div className="flex flex-col sm:flex-row gap-2">
            <textarea
              rows={2}
              value={selected.text}
              onChange={(e) => updateSelected({ text: e.target.value })}
              placeholder="Enter text overlay (Hindi / English / Emoji supported)..."
              className="flex-1 bg-white/[0.05] border border-white/[0.12] rounded-lg px-2.5 py-1.5 text-xs text-white placeholder-[#8E95A5]/60 outline-none focus:border-[#0A84FF] resize-y"
            />
            <div className="flex flex-col gap-1.5 shrink-0 min-w-[140px]">
              <select
                value={selected.fontPreset ?? "modern"}
                onChange={(e) => {
                  const fp = e.target.value as TextFontPreset;
                  updateSelected({
                    fontPreset: fp,
                    fontFamily: TEXT_FONT_PRESETS[fp]?.css || selected.fontFamily,
                  });
                }}
                className="bg-white/[0.06] text-white border border-white/[0.12] rounded-lg px-2 py-1 text-[11px] outline-none focus:border-[#0A84FF]"
                title="Font Family"
              >
                {(Object.keys(TEXT_FONT_PRESETS) as TextFontPreset[]).map((k) => (
                  <option key={k} value={k} className="bg-[#0F1117]">
                    {TEXT_FONT_PRESETS[k].label}
                  </option>
                ))}
              </select>

              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => handleDuplicate(selected)}
                  className="flex-1 apple-btn inline-flex items-center justify-center gap-1 px-2 py-1 rounded-lg bg-white/[0.06] hover:bg-white/[0.12] text-[#C8CDD8] border border-white/[0.08] text-[11px]"
                  title="Duplicate text layer"
                >
                  <Copy size={11} />
                  Copy
                </button>
                <button
                  type="button"
                  onClick={() => handleDelete(selected.id)}
                  className="flex-1 apple-btn inline-flex items-center justify-center gap-1 px-2 py-1 rounded-lg bg-red-500/15 hover:bg-red-500/30 text-red-300 border border-red-500/30 text-[11px]"
                  title="Delete text layer"
                >
                  <Trash2 size={11} />
                  Del
                </button>
              </div>
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-3 gap-2.5">
            {/* Column 1: Box Width (Span Reel), Font Size, Line Height, Outline */}
            <div className="space-y-1.5 bg-white/[0.02] rounded-lg p-2 border border-white/[0.05]">
              <div className="flex items-center justify-between text-[10px] text-[#9BA3B4]">
                <span>Box Width (Span Reel)</span>
                <span className="mono text-[#5AC8FA]">
                  {Math.round(selected.boxWidthPercent ?? 94)}%
                </span>
              </div>
              <input
                type="range"
                min={30}
                max={100}
                step={1}
                value={selected.boxWidthPercent ?? 94}
                onChange={(e) =>
                  updateSelected({ boxWidthPercent: Number(e.target.value) })
                }
                className="w-full h-1 accent-[#5AC8FA] cursor-pointer"
              />

              <div className="flex items-center justify-between text-[10px] text-[#9BA3B4]">
                <span>Font Size</span>
                <span className="mono text-[#5AC8FA]">{selected.fontSizePx}px</span>
              </div>
              <input
                type="range"
                min={16}
                max={150}
                step={2}
                value={selected.fontSizePx}
                onChange={(e) =>
                  updateSelected({ fontSizePx: Number(e.target.value) })
                }
                className="w-full h-1 accent-[#0A84FF] cursor-pointer"
              />

              <div className="flex items-center justify-between text-[10px] text-[#9BA3B4]">
                <span>Line Spacing</span>
                <span className="mono text-[#5AC8FA]">
                  {(selected.lineHeight ?? 1.18).toFixed(2)}×
                </span>
              </div>
              <input
                type="range"
                min={1.0}
                max={1.6}
                step={0.02}
                value={selected.lineHeight ?? 1.18}
                onChange={(e) =>
                  updateSelected({ lineHeight: Number(e.target.value) })
                }
                className="w-full h-1 accent-[#0A84FF] cursor-pointer"
              />
            </div>

            {/* Column 2: Background Mode (None | Pill | Banner), Text Color, Outline, Shadow */}
            <div className="space-y-1.5 bg-white/[0.02] rounded-lg p-2 border border-white/[0.05]">
              <div className="flex items-center justify-between gap-1">
                <span className="text-[10px] text-[#9BA3B4]">Background</span>
                <div className="flex items-center rounded-md bg-white/[0.05] border border-white/[0.08] p-0.5">
                  {(
                    [
                      { id: "none", label: "None" },
                      { id: "pill", label: "Pill" },
                      { id: "banner", label: "Banner" },
                    ] as Array<{ id: TextBgMode; label: string }>
                  ).map((m) => (
                    <button
                      key={m.id}
                      type="button"
                      onClick={() => {
                        if (m.id === "none") {
                          updateSelected({ bgMode: "none", backgroundOpacity: 0 });
                        } else if (m.id === "banner") {
                          updateSelected({
                            bgMode: "banner",
                            backgroundOpacity:
                              selected.backgroundOpacity > 0.05
                                ? selected.backgroundOpacity
                                : 0.82,
                            boxWidthPercent: 100,
                            borderRadiusScale: 0,
                          });
                        } else {
                          updateSelected({
                            bgMode: "pill",
                            backgroundOpacity:
                              selected.backgroundOpacity > 0.05
                                ? selected.backgroundOpacity
                                : 0.72,
                            borderRadiusScale: selected.borderRadiusScale || 0.28,
                          });
                        }
                      }}
                      className={`px-2 py-0.5 rounded text-[10px] font-medium transition-all ${
                        activeBgMode === m.id
                          ? "bg-[#5E5CE6]/60 text-white"
                          : "text-[#9BA3B4] hover:text-white"
                      }`}
                    >
                      {m.label}
                    </button>
                  ))}
                </div>
              </div>

              {activeBgMode !== "none" && (
                <div className="space-y-1 pt-0.5">
                  <div className="flex items-center justify-between gap-2 text-[10px] text-[#9BA3B4]">
                    <span>BG Alpha / Radius</span>
                    <input
                      type="range"
                      min={0.1}
                      max={1}
                      step={0.05}
                      value={Math.max(0.1, selected.backgroundOpacity)}
                      onChange={(e) =>
                        updateSelected({
                          backgroundOpacity: Number(e.target.value),
                        })
                      }
                      className="w-16 h-1 accent-[#5E5CE6] cursor-pointer"
                      title="Background Opacity"
                    />
                    <input
                      type="range"
                      min={0}
                      max={1}
                      step={0.05}
                      value={selected.borderRadiusScale ?? (activeBgMode === "banner" ? 0 : 0.28)}
                      onChange={(e) =>
                        updateSelected({
                          borderRadiusScale: Number(e.target.value),
                        })
                      }
                      className="w-16 h-1 accent-[#5AC8FA] cursor-pointer"
                      title="Corner Radius (0 = Sharp Box, 1 = Full Capsule)"
                    />
                    <input
                      type="color"
                      value={selected.backgroundColor}
                      onChange={(e) =>
                        updateSelected({ backgroundColor: e.target.value })
                      }
                      className="w-4 h-4 bg-transparent border-0 p-0 cursor-pointer shrink-0"
                      title="Background Color"
                    />
                  </div>
                </div>
              )}

              {/* Text Color + Outline + Shadow */}
              <div className="flex items-center justify-between text-[10px] text-[#9BA3B4] pt-0.5">
                <span>Text Color</span>
                <div className="flex items-center gap-1">
                  {COLOR_SWATCHES.slice(0, 6).map((c) => (
                    <button
                      key={c}
                      type="button"
                      onClick={() => updateSelected({ color: c })}
                      className={`w-3.5 h-3.5 rounded-full border ${
                        selected.color.toUpperCase() === c
                          ? "border-white scale-110"
                          : "border-white/25"
                      }`}
                      style={{ backgroundColor: c }}
                    />
                  ))}
                  <input
                    type="color"
                    value={selected.color}
                    onChange={(e) => updateSelected({ color: e.target.value })}
                    className="w-4 h-4 bg-transparent border-0 p-0 cursor-pointer"
                    title="Custom text color"
                  />
                </div>
              </div>

              <div className="flex items-center justify-between gap-2 text-[10px] text-[#9BA3B4]">
                <span>Outline {selected.strokeWidth}px</span>
                <input
                  type="range"
                  min={0}
                  max={12}
                  step={1}
                  value={selected.strokeWidth}
                  onChange={(e) =>
                    updateSelected({ strokeWidth: Number(e.target.value) })
                  }
                  className="flex-1 h-1 accent-[#0A84FF] cursor-pointer"
                />
                <button
                  type="button"
                  onClick={() => updateSelected({ shadow: !selected.shadow })}
                  className={`px-1.5 py-0.5 rounded border text-[9px] font-semibold ${
                    selected.shadow
                      ? "bg-[#0A84FF]/25 border-[#0A84FF] text-white"
                      : "bg-white/[0.04] border-white/[0.08] text-[#8E95A5]"
                  }`}
                >
                  Shadow
                </button>
              </div>
            </div>

            {/* Column 3: Align, Center Pos, Timing Window */}
            <div className="space-y-1.5 bg-white/[0.02] rounded-lg p-2 border border-white/[0.05]">
              <div className="flex items-center justify-between gap-1">
                <div className="flex items-center gap-1">
                  {(
                    [
                      { k: "left", Icon: AlignLeft },
                      { k: "center", Icon: AlignCenter },
                      { k: "right", Icon: AlignRight },
                    ] as const
                  ).map(({ k, Icon }) => (
                    <button
                      key={k}
                      type="button"
                      onClick={() => updateSelected({ textAlign: k })}
                      className={`p-1 rounded border ${
                        selected.textAlign === k
                          ? "bg-[#0A84FF]/25 border-[#0A84FF] text-white"
                          : "bg-white/[0.04] border-white/[0.08] text-[#8E95A5]"
                      }`}
                    >
                      <Icon size={11} />
                    </button>
                  ))}
                </div>
                <button
                  type="button"
                  onClick={() =>
                    updateSelected({ xPercent: 50, yPercent: 50 })
                  }
                  className="px-2 py-0.5 rounded bg-white/[0.06] hover:bg-white/[0.12] text-[10px] text-[#B0B7C6]"
                >
                  Center Pos
                </button>
              </div>

              <div className="flex items-center justify-between text-[10px] text-[#9BA3B4] pt-0.5">
                <span className="flex items-center gap-1">
                  <Clock size={10} /> Timing
                </span>
                <label className="inline-flex items-center gap-1 cursor-pointer text-[#5AC8FA]">
                  <input
                    type="checkbox"
                    checked={selected.endTime === null}
                    onChange={(e) =>
                      updateSelected({
                        startTime: e.target.checked
                          ? 0
                          : Math.floor(currentTime * 10) / 10,
                        endTime: e.target.checked
                          ? null
                          : Math.min(
                              Math.max(duration || 30, currentTime + 5),
                              Math.round((currentTime + 4) * 10) / 10
                            ),
                      })
                    }
                    className="accent-[#0A84FF]"
                  />
                  Full Video
                </label>
              </div>

              {selected.endTime !== null ? (
                <div className="grid grid-cols-2 gap-1.5">
                  <div>
                    <div className="flex items-center justify-between text-[9px] text-[#8E95A5]">
                      <span>Start (s)</span>
                      <button
                        type="button"
                        onClick={() =>
                          updateSelected({
                            startTime: Math.round(currentTime * 10) / 10,
                          })
                        }
                        className="text-[#5AC8FA] hover:underline"
                      >
                        Now
                      </button>
                    </div>
                    <input
                      type="number"
                      min={0}
                      step={0.1}
                      value={selected.startTime}
                      onChange={(e) =>
                        updateSelected({
                          startTime: Math.max(0, Number(e.target.value) || 0),
                        })
                      }
                      className="w-full bg-black/40 border border-white/[0.12] rounded px-1.5 py-0.5 mono text-[11px] text-white"
                    />
                  </div>
                  <div>
                    <div className="flex items-center justify-between text-[9px] text-[#8E95A5]">
                      <span>End (s)</span>
                      <button
                        type="button"
                        onClick={() =>
                          updateSelected({
                            endTime: Math.max(
                              selected.startTime + 0.5,
                              Math.round(currentTime * 10) / 10
                            ),
                          })
                        }
                        className="text-[#5AC8FA] hover:underline"
                      >
                        Now
                      </button>
                    </div>
                    <input
                      type="number"
                      min={0.5}
                      step={0.1}
                      value={selected.endTime}
                      onChange={(e) =>
                        updateSelected({
                          endTime: Math.max(
                            selected.startTime + 0.2,
                            Number(e.target.value) || selected.startTime + 2
                          ),
                        })
                      }
                      className="w-full bg-black/40 border border-white/[0.12] rounded px-1.5 py-0.5 mono text-[11px] text-white"
                    />
                  </div>
                </div>
              ) : (
                <div className="text-[10px] text-[#8E95A5]">
                  Visible across full video. Uncheck for custom range.
                </div>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
