"use client";

import React, { useState, useRef, useEffect, useCallback } from "react";
import {
  Crop,
  X,
  RotateCcw,
  Play,
  Pause,
  Check,
  Maximize,
} from "lucide-react";
import type { CropAspectLock, SourceCropRect } from "@/types/dubbing";
import {
  DEFAULT_SOURCE_CROP,
  clamp,
  normalizeSourceCrop,
  resolveSourceCropPixels,
} from "@/lib/videoFraming";

interface SourceCropModalProps {
  isOpen: boolean;
  mediaURL: string | null;
  sourceDims: { width: number; height: number } | null;
  targetDims: { width: number; height: number };
  initialCrop?: SourceCropRect;
  initialAspectLock?: CropAspectLock;
  initialTime?: number;
  onApply: (crop: SourceCropRect, lock: CropAspectLock) => void;
  onClose: () => void;
}

type DragHandle =
  | "move"
  | "nw"
  | "n"
  | "ne"
  | "e"
  | "se"
  | "s"
  | "sw"
  | "w";

const LOCK_OPTIONS: Array<{ id: CropAspectLock; label: string }> = [
  { id: "free", label: "Freeform" },
  { id: "target", label: "Export Target" },
  { id: "16:9", label: "16:9" },
  { id: "9:16", label: "9:16" },
  { id: "1:1", label: "1:1" },
  { id: "4:5", label: "4:5" },
  { id: "4:3", label: "4:3" },
];

function getLockPixelRatio(
  lock: CropAspectLock,
  targetDims: { width: number; height: number }
): number | null {
  switch (lock) {
    case "free":
      return null;
    case "target":
      return targetDims.height > 0 ? targetDims.width / targetDims.height : 16 / 9;
    case "16:9":
      return 16 / 9;
    case "9:16":
      return 9 / 16;
    case "1:1":
      return 1;
    case "4:5":
      return 4 / 5;
    case "4:3":
      return 4 / 3;
    default:
      return null;
  }
}

export default function SourceCropModal({
  isOpen,
  mediaURL,
  sourceDims,
  targetDims,
  initialCrop,
  initialAspectLock = "free",
  initialTime = 0,
  onApply,
  onClose,
}: SourceCropModalProps) {
  // Always declare all hooks unconditionally before any early return
  const [draftCrop, setDraftCrop] = useState<SourceCropRect>(() =>
    normalizeSourceCrop(initialCrop)
  );
  const [aspectLock, setAspectLock] = useState<CropAspectLock>(initialAspectLock);
  const [isPlaying, setIsPlaying] = useState(false);
  const [scrubTime, setScrubTime] = useState(initialTime || 0);
  const [vidDuration, setVidDuration] = useState(0);
  const [isDragging, setIsDragging] = useState(false);

  const stageRef = useRef<HTMLDivElement>(null);
  const videoRef = useRef<HTMLVideoElement>(null);
  const dragRef = useRef<{
    handle: DragHandle;
    startX: number;
    startY: number;
    startRect: SourceCropRect;
  } | null>(null);

  const rawW = sourceDims?.width || 1920;
  const rawH = sourceDims?.height || 1080;

  useEffect(() => {
    if (!isOpen) return;
    setDraftCrop(normalizeSourceCrop(initialCrop));
    setAspectLock(initialAspectLock || "free");
    setIsPlaying(false);
    setScrubTime(initialTime || 0);
  }, [isOpen, initialCrop, initialAspectLock, initialTime]);

  useEffect(() => {
    if (!isOpen || !videoRef.current) return;
    const vid = videoRef.current;
    if (Number.isFinite(initialTime) && initialTime > 0) {
      try {
        vid.currentTime = initialTime;
      } catch {
        // Ignore seek before metadata
      }
    }
  }, [isOpen, initialTime]);

  const applyAspectLockToRect = useCallback(
    (lock: CropAspectLock, cur: SourceCropRect): SourceCropRect => {
      const ratio = getLockPixelRatio(lock, targetDims);
      if (!ratio) return normalizeSourceCrop(cur);

      // Compute normalized ratio in [0..1] coordinate space: (w*rawW)/(h*rawH) = ratio
      // => w / h = ratio * (rawH / rawW)
      const normRatio = ratio * (rawH / rawW);
      const centerX = cur.x + cur.w / 2;
      const centerY = cur.y + cur.h / 2;

      let nextW = cur.w;
      let nextH = nextW / normRatio;
      if (nextH > 1) {
        nextH = 1;
        nextW = nextH * normRatio;
      }
      if (nextW > 1) {
        nextW = 1;
        nextH = nextW / normRatio;
      }
      nextW = clamp(nextW, 0.08, 1);
      nextH = clamp(nextH, 0.08, 1);

      const x = clamp(centerX - nextW / 2, 0, 1 - nextW);
      const y = clamp(centerY - nextH / 2, 0, 1 - nextH);
      return normalizeSourceCrop({ x, y, w: nextW, h: nextH });
    },
    [rawW, rawH, targetDims]
  );

  const handleSelectLock = useCallback(
    (lock: CropAspectLock) => {
      setAspectLock(lock);
      if (lock !== "free") {
        setDraftCrop((prev) => applyAspectLockToRect(lock, prev));
      }
    },
    [applyAspectLockToRect]
  );

  const startHandleDrag = useCallback(
    (e: React.PointerEvent, handle: DragHandle) => {
      e.stopPropagation();
      e.preventDefault();
      stageRef.current?.setPointerCapture?.(e.pointerId);
      dragRef.current = {
        handle,
        startX: e.clientX,
        startY: e.clientY,
        startRect: { ...draftCrop },
      };
      setIsDragging(true);
    },
    [draftCrop]
  );

  const handleStagePointerMove = useCallback(
    (e: React.PointerEvent<HTMLDivElement>) => {
      const drag = dragRef.current;
      const stage = stageRef.current;
      if (!drag || !stage) return;
      const box = stage.getBoundingClientRect();
      if (box.width <= 0 || box.height <= 0) return;

      const dx = (e.clientX - drag.startX) / box.width;
      const dy = (e.clientY - drag.startY) / box.height;
      const sr = drag.startRect;
      const minSize = 0.08;

      if (drag.handle === "move") {
        const nx = clamp(sr.x + dx, 0, 1 - sr.w);
        const ny = clamp(sr.y + dy, 0, 1 - sr.h);
        setDraftCrop({ x: nx, y: ny, w: sr.w, h: sr.h });
        return;
      }

      const ratio = getLockPixelRatio(aspectLock, targetDims);
      const normRatio = ratio ? ratio * (rawH / rawW) : null;

      let left = sr.x;
      let right = sr.x + sr.w;
      let top = sr.y;
      let bottom = sr.y + sr.h;

      if (drag.handle.includes("w")) {
        left = clamp(sr.x + dx, 0, right - minSize);
      }
      if (drag.handle.includes("e")) {
        right = clamp(sr.x + sr.w + dx, left + minSize, 1);
      }
      if (drag.handle.includes("n")) {
        top = clamp(sr.y + dy, 0, bottom - minSize);
      }
      if (drag.handle.includes("s")) {
        bottom = clamp(sr.y + sr.h + dy, top + minSize, 1);
      }

      let w = right - left;
      let h = bottom - top;

      if (normRatio) {
        if (drag.handle === "n" || drag.handle === "s") {
          w = h * normRatio;
          const cx = sr.x + sr.w / 2;
          left = clamp(cx - w / 2, 0, 1 - w);
          if (w > 1) {
            w = 1;
            left = 0;
            h = w / normRatio;
            if (drag.handle === "n") top = bottom - h;
            else bottom = top + h;
          }
        } else if (drag.handle === "w" || drag.handle === "e") {
          h = w / normRatio;
          const cy = sr.y + sr.h / 2;
          top = clamp(cy - h / 2, 0, 1 - h);
          if (h > 1) {
            h = 1;
            top = 0;
            w = h * normRatio;
            if (drag.handle === "w") left = right - w;
            else right = left + w;
          }
        } else {
          // Corner handle with locked aspect
          const candidateH = w / normRatio;
          if (drag.handle.includes("n")) {
            if (bottom - candidateH >= 0) {
              h = candidateH;
              top = bottom - h;
            } else {
              h = bottom;
              w = h * normRatio;
              top = 0;
              if (drag.handle.includes("w")) left = right - w;
            }
          } else {
            if (top + candidateH <= 1) {
              h = candidateH;
            } else {
              h = 1 - top;
              w = h * normRatio;
              if (drag.handle.includes("w")) left = right - w;
            }
          }
        }
      }

      setDraftCrop(normalizeSourceCrop({ x: left, y: top, w, h }));
    },
    [aspectLock, targetDims, rawW, rawH]
  );

  const handleStagePointerUp = useCallback((e: React.PointerEvent<HTMLDivElement>) => {
    if (!dragRef.current) return;
    dragRef.current = null;
    setIsDragging(false);
    if (stageRef.current?.hasPointerCapture?.(e.pointerId)) {
      stageRef.current.releasePointerCapture(e.pointerId);
    }
  }, []);

  if (!isOpen || !mediaURL) return null;

  const pxInfo = resolveSourceCropPixels({ width: rawW, height: rawH }, draftCrop);
  const leftPct = draftCrop.x * 100;
  const topPct = draftCrop.y * 100;
  const rightCutPct = Math.max(0, (1 - (draftCrop.x + draftCrop.w)) * 100);
  const bottomCutPct = Math.max(0, (1 - (draftCrop.y + draftCrop.h)) * 100);
  const widthPct = draftCrop.w * 100;
  const heightPct = draftCrop.h * 100;

  return (
    <div
      className="animate-apple-backdrop fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-5"
      style={{ background: "rgba(4, 5, 9, 0.82)", backdropFilter: "blur(16px)" }}
      onClick={onClose}
    >
      <div
        className="animate-apple-modal apple-modal w-full max-w-4xl rounded-2xl p-4 sm:p-5 text-[#F5F5F7] max-h-[94vh] overflow-y-auto flex flex-col gap-3.5"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-white/[0.08] pb-2.5">
          <div className="flex items-center gap-2.5">
            <div className="w-9 h-9 rounded-xl bg-amber-500/20 border border-amber-400/40 flex items-center justify-center text-amber-300">
              <Crop size={18} />
            </div>
            <div>
              <h2 className="text-sm sm:text-base font-semibold text-white">
                Source Video Crop Frame
              </h2>
              <p className="text-[11px] text-[#8E95A5]">
                Drag corner or edge handles to trim black bars, watermarks, or isolate any region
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

        {/* Crop Type / Aspect Ratio Selector */}
        <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
          <div className="flex flex-wrap items-center gap-1">
            <span className="text-[#8E95A5] mr-1 font-medium">Crop Type:</span>
            {LOCK_OPTIONS.map((opt) => (
              <button
                key={opt.id}
                type="button"
                onClick={() => handleSelectLock(opt.id)}
                className={`apple-btn px-2.5 py-1 rounded-lg border font-medium transition-all ${
                  aspectLock === opt.id
                    ? "bg-[#0A84FF]/25 border-[#0A84FF] text-white"
                    : "bg-white/[0.04] border-white/[0.08] text-[#9BA3B4] hover:text-white hover:bg-white/[0.08]"
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>

          <div className="flex flex-wrap items-center gap-1">
            <button
              type="button"
              onClick={() => {
                setAspectLock("free");
                setDraftCrop({ x: 0, y: 0.125, w: 1, h: 0.75 });
              }}
              className="px-2 py-1 rounded-lg bg-white/[0.04] hover:bg-white/[0.09] border border-white/[0.08] text-[10px] text-[#C8CDD8]"
              title="Trim top & bottom cinema bars (12.5% each)"
            >
              Trim Bars
            </button>
            <button
              type="button"
              onClick={() => {
                setAspectLock("free");
                setDraftCrop({ x: 0, y: 0, w: 0.5, h: 1 });
              }}
              className="px-2 py-1 rounded-lg bg-white/[0.04] hover:bg-white/[0.09] border border-white/[0.08] text-[10px] text-[#C8CDD8]"
            >
              Left Half
            </button>
            <button
              type="button"
              onClick={() => {
                setAspectLock("free");
                setDraftCrop({ x: 0.5, y: 0, w: 0.5, h: 1 });
              }}
              className="px-2 py-1 rounded-lg bg-white/[0.04] hover:bg-white/[0.09] border border-white/[0.08] text-[10px] text-[#C8CDD8]"
            >
              Right Half
            </button>
            <button
              type="button"
              onClick={() => {
                setAspectLock("free");
                setDraftCrop({ ...DEFAULT_SOURCE_CROP });
              }}
              className="inline-flex items-center gap-1 px-2 py-1 rounded-lg bg-white/[0.04] hover:bg-white/[0.09] border border-white/[0.08] text-[10px] text-amber-300"
            >
              <RotateCcw size={10} />
              Reset
            </button>
          </div>
        </div>

        {/* Visual Full-Source Canvas with 8-Handle Crop Box */}
        <div className="w-full rounded-xl bg-[#050608] border border-white/[0.08] p-3 flex items-center justify-center">
          <div
            ref={stageRef}
            onPointerMove={handleStagePointerMove}
            onPointerUp={handleStagePointerUp}
            onPointerCancel={handleStagePointerUp}
            className="relative bg-black overflow-hidden select-none touch-none shadow-2xl"
            style={{
              aspectRatio: `${rawW} / ${rawH}`,
              maxHeight: "420px",
              width: rawW >= rawH ? "100%" : "auto",
              maxWidth: rawW >= rawH ? "740px" : "100%",
            }}
          >
            <video
              ref={videoRef}
              src={mediaURL}
              muted
              onLoadedMetadata={() => {
                if (videoRef.current) {
                  setVidDuration(videoRef.current.duration || 0);
                  if (initialTime > 0) {
                    videoRef.current.currentTime = initialTime;
                  }
                }
              }}
              onTimeUpdate={() => {
                if (videoRef.current) setScrubTime(videoRef.current.currentTime);
              }}
              onEnded={() => setIsPlaying(false)}
              className="w-full h-full object-fill pointer-events-none block"
            />

            {/* 4-sided Dark Mask Outside Crop Box */}
            <div
              className="absolute inset-x-0 top-0 bg-black/65 pointer-events-none"
              style={{ height: `${topPct}%` }}
            />
            <div
              className="absolute inset-x-0 bottom-0 bg-black/65 pointer-events-none"
              style={{ height: `${bottomCutPct}%` }}
            />
            <div
              className="absolute left-0 bg-black/65 pointer-events-none"
              style={{
                top: `${topPct}%`,
                height: `${heightPct}%`,
                width: `${leftPct}%`,
              }}
            />
            <div
              className="absolute right-0 bg-black/65 pointer-events-none"
              style={{
                top: `${topPct}%`,
                height: `${heightPct}%`,
                width: `${rightCutPct}%`,
              }}
            />

            {/* Interactive Crop Bounding Frame */}
            <div
              onPointerDown={(e) => startHandleDrag(e, "move")}
              className="absolute border-2 border-[#5AC8FA] shadow-[0_0_0_1px_rgba(0,0,0,0.6)] cursor-move"
              style={{
                left: `${leftPct}%`,
                top: `${topPct}%`,
                width: `${widthPct}%`,
                height: `${heightPct}%`,
              }}
            >
              {/* Rule-of-Thirds 3x3 Grid */}
              <div
                className={`absolute inset-0 pointer-events-none transition-opacity ${
                  isDragging ? "opacity-85" : "opacity-40"
                }`}
              >
                <div className="absolute inset-y-0 left-1/3 w-px bg-white/60" />
                <div className="absolute inset-y-0 left-2/3 w-px bg-white/60" />
                <div className="absolute inset-x-0 top-1/3 h-px bg-white/60" />
                <div className="absolute inset-x-0 top-2/3 h-px bg-white/60" />
              </div>

              {/* 4 Corner Handles */}
              <div
                onPointerDown={(e) => startHandleDrag(e, "nw")}
                className="absolute -top-1.5 -left-1.5 w-3.5 h-3.5 bg-white border-2 border-[#0A84FF] rounded-sm cursor-nwse-resize"
              />
              <div
                onPointerDown={(e) => startHandleDrag(e, "ne")}
                className="absolute -top-1.5 -right-1.5 w-3.5 h-3.5 bg-white border-2 border-[#0A84FF] rounded-sm cursor-nesw-resize"
              />
              <div
                onPointerDown={(e) => startHandleDrag(e, "sw")}
                className="absolute -bottom-1.5 -left-1.5 w-3.5 h-3.5 bg-white border-2 border-[#0A84FF] rounded-sm cursor-nesw-resize"
              />
              <div
                onPointerDown={(e) => startHandleDrag(e, "se")}
                className="absolute -bottom-1.5 -right-1.5 w-3.5 h-3.5 bg-white border-2 border-[#0A84FF] rounded-sm cursor-nwse-resize"
              />

              {/* 4 Edge Handles */}
              <div
                onPointerDown={(e) => startHandleDrag(e, "n")}
                className="absolute -top-1.5 left-1/2 -translate-x-1/2 w-8 h-2.5 bg-white border border-[#0A84FF] rounded-full cursor-ns-resize"
              />
              <div
                onPointerDown={(e) => startHandleDrag(e, "s")}
                className="absolute -bottom-1.5 left-1/2 -translate-x-1/2 w-8 h-2.5 bg-white border border-[#0A84FF] rounded-full cursor-ns-resize"
              />
              <div
                onPointerDown={(e) => startHandleDrag(e, "w")}
                className="absolute -left-1.5 top-1/2 -translate-y-1/2 w-2.5 h-8 bg-white border border-[#0A84FF] rounded-full cursor-ew-resize"
              />
              <div
                onPointerDown={(e) => startHandleDrag(e, "e")}
                className="absolute -right-1.5 top-1/2 -translate-y-1/2 w-2.5 h-8 bg-white border border-[#0A84FF] rounded-full cursor-ew-resize"
              />
            </div>
          </div>
        </div>

        {/* Playback Scrubber + Live Dimension Readout */}
        <div className="flex flex-wrap items-center gap-3 text-xs">
          <button
            type="button"
            onClick={() => {
              const v = videoRef.current;
              if (!v) return;
              if (v.paused) {
                void v.play();
                setIsPlaying(true);
              } else {
                v.pause();
                setIsPlaying(false);
              }
            }}
            className="w-7 h-7 rounded-full bg-[#0A84FF] text-white flex items-center justify-center hover:brightness-110 shrink-0"
          >
            {isPlaying ? <Pause size={12} /> : <Play size={12} className="ml-0.5" />}
          </button>

          <input
            type="range"
            min={0}
            max={Math.max(0.1, vidDuration)}
            step={0.05}
            value={scrubTime}
            onChange={(e) => {
              const t = Number(e.target.value);
              setScrubTime(t);
              if (videoRef.current) videoRef.current.currentTime = t;
            }}
            className="flex-1 h-1 accent-[#0A84FF] cursor-pointer"
          />

          <div className="mono text-[11px] bg-white/[0.05] border border-white/[0.08] rounded-lg px-2.5 py-1 text-[#5AC8FA] shrink-0">
            Crop: {pxInfo.scW}×{pxInfo.scH}px (X:{pxInfo.scX}, Y:{pxInfo.scY})
          </div>
        </div>

        {/* Fine Numeric Edge Trim Controls */}
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-[11px] bg-white/[0.03] border border-white/[0.07] rounded-xl p-2.5">
          <div>
            <div className="flex justify-between text-[#8E95A5] mb-1">
              <span>Trim Left</span>
              <span className="mono text-white">{leftPct.toFixed(1)}%</span>
            </div>
            <input
              type="range"
              min={0}
              max={85}
              step={0.5}
              value={leftPct}
              onChange={(e) => {
                const nl = clamp(Number(e.target.value) / 100, 0, draftCrop.x + draftCrop.w - 0.08);
                const nw = draftCrop.x + draftCrop.w - nl;
                setAspectLock("free");
                setDraftCrop(normalizeSourceCrop({ ...draftCrop, x: nl, w: nw }));
              }}
              className="w-full h-1 accent-[#5AC8FA] cursor-pointer"
            />
          </div>
          <div>
            <div className="flex justify-between text-[#8E95A5] mb-1">
              <span>Trim Right</span>
              <span className="mono text-white">{rightCutPct.toFixed(1)}%</span>
            </div>
            <input
              type="range"
              min={0}
              max={85}
              step={0.5}
              value={rightCutPct}
              onChange={(e) => {
                const nr = clamp(Number(e.target.value) / 100, 0, 1 - draftCrop.x - 0.08);
                const nw = 1 - nr - draftCrop.x;
                setAspectLock("free");
                setDraftCrop(normalizeSourceCrop({ ...draftCrop, w: nw }));
              }}
              className="w-full h-1 accent-[#5AC8FA] cursor-pointer"
            />
          </div>
          <div>
            <div className="flex justify-between text-[#8E95A5] mb-1">
              <span>Trim Top</span>
              <span className="mono text-white">{topPct.toFixed(1)}%</span>
            </div>
            <input
              type="range"
              min={0}
              max={85}
              step={0.5}
              value={topPct}
              onChange={(e) => {
                const nt = clamp(Number(e.target.value) / 100, 0, draftCrop.y + draftCrop.h - 0.08);
                const nh = draftCrop.y + draftCrop.h - nt;
                setAspectLock("free");
                setDraftCrop(normalizeSourceCrop({ ...draftCrop, y: nt, h: nh }));
              }}
              className="w-full h-1 accent-[#5AC8FA] cursor-pointer"
            />
          </div>
          <div>
            <div className="flex justify-between text-[#8E95A5] mb-1">
              <span>Trim Bottom</span>
              <span className="mono text-white">{bottomCutPct.toFixed(1)}%</span>
            </div>
            <input
              type="range"
              min={0}
              max={85}
              step={0.5}
              value={bottomCutPct}
              onChange={(e) => {
                const nb = clamp(Number(e.target.value) / 100, 0, 1 - draftCrop.y - 0.08);
                const nh = 1 - nb - draftCrop.y;
                setAspectLock("free");
                setDraftCrop(normalizeSourceCrop({ ...draftCrop, h: nh }));
              }}
              className="w-full h-1 accent-[#5AC8FA] cursor-pointer"
            />
          </div>
        </div>

        {/* Footer Actions */}
        <div className="flex items-center justify-between gap-2 pt-1">
          <span className="text-[11px] text-[#8E95A5] flex items-center gap-1.5">
            <Maximize size={12} className="text-[#5AC8FA]" />
            Original Video: {rawW}×{rawH}px
          </span>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onClose}
              className="px-3.5 py-2 rounded-xl bg-white/[0.06] hover:bg-white/[0.12] text-xs font-medium text-[#C8CDD8]"
            >
              Cancel
            </button>
            <button
              type="button"
              onClick={() => {
                onApply(draftCrop, aspectLock);
                onClose();
              }}
              className="apple-btn inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-gradient-to-b from-[#2E94FF] to-[#0A84FF] hover:brightness-110 text-xs font-semibold text-white shadow-[0_2px_12px_rgba(10,132,255,0.4)]"
            >
              <Check size={13} />
              Apply Crop Frame
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
