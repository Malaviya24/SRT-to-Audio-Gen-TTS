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
import type { PreviewTextOverlay, DubbingSegment } from "@/types/dubbing";
import { createDefaultTextOverlay } from "@/lib/textOverlayRenderer";

interface TextOverlayInspectorProps {
  overlays: PreviewTextOverlay[];
  selectedId: string | null;
  currentTime: number;
  duration: number;
  segments: DubbingSegment[];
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
        backgroundOpacity: 0.72,
        strokeWidth: 3,
        startTime: seg.startTime,
        endTime: seg.endTime,
      })
    );
    onChange([...overlays, ...imported]);
    if (imported[0]) onSelect(imported[0].id);
  };

  return (
    <div className="rounded-xl bg-[#0F1117]/90 border border-white/[0.08] p-3 space-y-2.5 text-xs">
      {/* Header row */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-white/[0.07] pb-2">
        <div className="flex items-center gap-2">
          <Type size={14} className="text-[#5AC8FA]" />
          <span className="font-semibold text-[#F5F5F7]">
            Preview Text Layers ({overlays.length})
          </span>
          <span className="text-[10px] text-[#8E95A5] hidden sm:inline">
            Drag text directly on video · Supports Hindi / English / Emoji
          </span>
        </div>

        <div className="flex items-center gap-1.5">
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
          No text overlays yet. Click <strong>+ Add Text</strong> to place titles or captions that burn cleanly into your exported MP4.
        </div>
      ) : (
        <div className="flex flex-wrap gap-1.5 max-h-24 overflow-y-auto py-0.5">
          {overlays.map((ov, idx) => {
            const isSel = ov.id === selected?.id;
            return (
              <div
                key={ov.id}
                onClick={() => onSelect(ov.id)}
                className={`group flex items-center gap-1.5 px-2.5 py-1 rounded-lg border cursor-pointer transition-all max-w-[210px] ${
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
          <div className="flex flex-col sm:flex-row gap-2">
            <textarea
              rows={2}
              value={selected.text}
              onChange={(e) => updateSelected({ text: e.target.value })}
              placeholder="Enter text overlay (multiline supported)..."
              className="flex-1 bg-white/[0.05] border border-white/[0.12] rounded-lg px-2.5 py-1.5 text-xs text-white placeholder-[#8E95A5]/60 outline-none focus:border-[#0A84FF] resize-y"
            />
            <div className="flex sm:flex-col gap-1.5 shrink-0">
              <button
                type="button"
                onClick={() => handleDuplicate(selected)}
                className="apple-btn inline-flex items-center justify-center gap-1 px-2.5 py-1 rounded-lg bg-white/[0.06] hover:bg-white/[0.12] text-[#C8CDD8] border border-white/[0.08] text-[11px]"
                title="Duplicate text layer"
              >
                <Copy size={11} />
                Copy
              </button>
              <button
                type="button"
                onClick={() => handleDelete(selected.id)}
                className="apple-btn inline-flex items-center justify-center gap-1 px-2.5 py-1 rounded-lg bg-red-500/15 hover:bg-red-500/30 text-red-300 border border-red-500/30 text-[11px]"
                title="Delete text layer"
              >
                <Trash2 size={11} />
                Delete
              </button>
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-3 gap-2.5">
            {/* Size & Stroke */}
            <div className="space-y-1.5 bg-white/[0.02] rounded-lg p-2 border border-white/[0.05]">
              <div className="flex items-center justify-between text-[10px] text-[#9BA3B4]">
                <span>Font Size</span>
                <span className="mono text-[#5AC8FA]">{selected.fontSizePx}px</span>
              </div>
              <input
                type="range"
                min={20}
                max={130}
                step={2}
                value={selected.fontSizePx}
                onChange={(e) =>
                  updateSelected({ fontSizePx: Number(e.target.value) })
                }
                className="w-full h-1 accent-[#0A84FF] cursor-pointer"
              />
              <div className="flex items-center justify-between text-[10px] text-[#9BA3B4]">
                <span>Outline Width</span>
                <span className="mono text-[#5AC8FA]">{selected.strokeWidth}px</span>
              </div>
              <input
                type="range"
                min={0}
                max={12}
                step={1}
                value={selected.strokeWidth}
                onChange={(e) =>
                  updateSelected({ strokeWidth: Number(e.target.value) })
                }
                className="w-full h-1 accent-[#0A84FF] cursor-pointer"
              />
            </div>

            {/* Colors & Pill Background */}
            <div className="space-y-1.5 bg-white/[0.02] rounded-lg p-2 border border-white/[0.05]">
              <div className="flex items-center justify-between text-[10px] text-[#9BA3B4]">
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
                <span>BG Pill</span>
                <input
                  type="range"
                  min={0}
                  max={1}
                  step={0.05}
                  value={selected.backgroundOpacity}
                  onChange={(e) =>
                    updateSelected({
                      backgroundOpacity: Number(e.target.value),
                    })
                  }
                  className="flex-1 h-1 accent-[#5E5CE6] cursor-pointer"
                />
                <input
                  type="color"
                  value={selected.backgroundColor}
                  onChange={(e) =>
                    updateSelected({ backgroundColor: e.target.value })
                  }
                  className="w-4 h-4 bg-transparent border-0 p-0 cursor-pointer"
                  title="Pill background color"
                />
              </div>

              <div className="flex items-center justify-between gap-1 pt-0.5">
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
            </div>

            {/* Timing Range */}
            <div className="space-y-1.5 bg-white/[0.02] rounded-lg p-2 border border-white/[0.05]">
              <div className="flex items-center justify-between text-[10px] text-[#9BA3B4]">
                <span className="flex items-center gap-1">
                  <Clock size={10} /> Timing Window
                </span>
                <label className="inline-flex items-center gap-1 cursor-pointer text-[#5AC8FA]">
                  <input
                    type="checkbox"
                    checked={selected.endTime === null}
                    onChange={(e) =>
                      updateSelected({
                        startTime: e.target.checked ? 0 : Math.floor(currentTime * 10) / 10,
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
                <div className="text-[10px] text-[#8E95A5] pt-1">
                  Visible across the entire video. Uncheck <strong>Full Video</strong> to set a custom start/end timer.
                </div>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
