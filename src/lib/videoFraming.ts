import type {
  ExportPlatformPreset,
  SourceCropRect,
  VideoFitMode,
  VideoFramingConfig,
} from "@/types/dubbing";

export interface PlatformPresetSpec {
  id: ExportPlatformPreset;
  label: string;
  shortLabel: string;
  aspectLabel: string;
  width: number;
  height: number;
  maxRateMbps: number;
  fps: number;
  description: string;
  isVertical: boolean;
  safeZoneHint?: "yt_shorts" | "ig_reel";
}

export const PLATFORM_PRESETS: Record<ExportPlatformPreset, PlatformPresetSpec> = {
  original: {
    id: "original",
    label: "Original Source",
    shortLabel: "Source",
    aspectLabel: "Original",
    width: 0,
    height: 0,
    maxRateMbps: 12,
    fps: 30,
    description: "Match uploaded video resolution (instant copy when unmodified)",
    isVertical: false,
  },
  youtube: {
    id: "youtube",
    label: "YouTube Video (1080p)",
    shortLabel: "YT 16:9",
    aspectLabel: "16:9",
    width: 1920,
    height: 1080,
    maxRateMbps: 16,
    fps: 30,
    description: "Full HD 1920×1080 · BT.709 · High Profile H.264",
    isVertical: false,
  },
  youtube_4k: {
    id: "youtube_4k",
    label: "YouTube 4K UHD",
    shortLabel: "YT 4K",
    aspectLabel: "16:9",
    width: 3840,
    height: 2160,
    maxRateMbps: 35,
    fps: 30,
    description: "Ultra HD 3840×2160 · Crisp YouTube Studio master",
    isVertical: false,
  },
  yt_shorts: {
    id: "yt_shorts",
    label: "YouTube Shorts",
    shortLabel: "Shorts",
    aspectLabel: "9:16",
    width: 1080,
    height: 1920,
    maxRateMbps: 14,
    fps: 30,
    description: "Vertical 1080×1920 with YouTube Shorts UI safe-zone guides",
    isVertical: true,
    safeZoneHint: "yt_shorts",
  },
  ig_reel: {
    id: "ig_reel",
    label: "Instagram Reels",
    shortLabel: "IG Reel",
    aspectLabel: "9:16",
    width: 1080,
    height: 1920,
    maxRateMbps: 10,
    fps: 30,
    description: "Instagram-safe 1080×1920 · 30fps CFR · AAC 48kHz stereo",
    isVertical: true,
    safeZoneHint: "ig_reel",
  },
  ig_feed: {
    id: "ig_feed",
    label: "Instagram Feed (4:5)",
    shortLabel: "IG 4:5",
    aspectLabel: "4:5",
    width: 1080,
    height: 1350,
    maxRateMbps: 10,
    fps: 30,
    description: "Vertical Portrait 1080×1350 for Instagram Feed",
    isVertical: true,
  },
};

export const DEFAULT_SOURCE_CROP: SourceCropRect = {
  x: 0,
  y: 0,
  w: 1,
  h: 1,
};

export const DEFAULT_FRAMING_CONFIG: VideoFramingConfig = {
  preset: "original",
  targetWidth: 1920,
  targetHeight: 1080,
  fitMode: "crop-fill",
  zoom: 1.0,
  panX: 0,
  panY: 0,
  blurStrength: 22,
  sourceCrop: { ...DEFAULT_SOURCE_CROP },
  cropAspectLock: "free",
};

export function toEven(n: number): number {
  return Math.max(2, Math.floor(Math.round(n) / 2) * 2);
}

export function clamp(val: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, val));
}

export function normalizeSourceCrop(crop?: SourceCropRect | null): SourceCropRect {
  if (!crop) return { ...DEFAULT_SOURCE_CROP };
  const w = clamp(Number.isFinite(crop.w) ? crop.w : 1, 0.05, 1);
  const h = clamp(Number.isFinite(crop.h) ? crop.h : 1, 0.05, 1);
  const x = clamp(Number.isFinite(crop.x) ? crop.x : 0, 0, 1 - w);
  const y = clamp(Number.isFinite(crop.y) ? crop.y : 0, 0, 1 - h);
  return { x, y, w, h };
}

export function resolveSourceCropPixels(
  rawSourceDims: { width: number; height: number } | null | undefined,
  sourceCrop?: SourceCropRect | null
): {
  rawSrcW: number;
  rawSrcH: number;
  scX: number;
  scY: number;
  scW: number;
  scH: number;
  rect: SourceCropRect;
  isSourceCropped: boolean;
} {
  const rawSrcW = toEven(rawSourceDims?.width || 1920);
  const rawSrcH = toEven(rawSourceDims?.height || 1080);
  const rect = normalizeSourceCrop(sourceCrop);
  const scW = toEven(clamp(rect.w * rawSrcW, Math.min(16, rawSrcW), rawSrcW));
  const scH = toEven(clamp(rect.h * rawSrcH, Math.min(16, rawSrcH), rawSrcH));
  const scX = Math.round(clamp(rect.x * rawSrcW, 0, rawSrcW - scW));
  const scY = Math.round(clamp(rect.y * rawSrcH, 0, rawSrcH - scH));
  const isSourceCropped =
    scX > 1 || scY > 1 || scW < rawSrcW - 2 || scH < rawSrcH - 2;
  return { rawSrcW, rawSrcH, scX, scY, scW, scH, rect, isSourceCropped };
}

export function resolveTargetDimensions(
  preset: ExportPlatformPreset,
  sourceDims?: { width: number; height: number } | null,
  sourceCrop?: SourceCropRect | null
): { width: number; height: number } {
  const spec = PLATFORM_PRESETS[preset] ?? PLATFORM_PRESETS.original;
  if (spec.id === "original" || spec.width <= 0 || spec.height <= 0) {
    const cropped = resolveSourceCropPixels(sourceDims, sourceCrop);
    return {
      width: cropped.scW,
      height: cropped.scH,
    };
  }
  return {
    width: toEven(spec.width),
    height: toEven(spec.height),
  };
}

export function isFramingModified(
  framing: VideoFramingConfig,
  sourceDims?: { width: number; height: number } | null
): boolean {
  const cropped = resolveSourceCropPixels(sourceDims, framing.sourceCrop);
  if (cropped.isSourceCropped) return true;
  if (framing.preset !== "original") {
    const srcW = toEven(sourceDims?.width || 1920);
    const srcH = toEven(sourceDims?.height || 1080);
    const dst = resolveTargetDimensions(framing.preset, sourceDims, framing.sourceCrop);
    if (dst.width !== srcW || dst.height !== srcH) return true;
    if (framing.preset === "ig_reel" || framing.preset === "yt_shorts" || framing.preset === "youtube_4k" || framing.preset === "ig_feed") {
      return true;
    }
  }
  if (Math.abs(framing.zoom - 1) > 0.005) return true;
  if (Math.abs(framing.panX) > 0.005 || Math.abs(framing.panY) > 0.005) return true;
  return false;
}

export interface ComputedFramingGeometry {
  rawSrcW: number;
  rawSrcH: number;
  scX: number;
  scY: number;
  scW: number;
  scH: number;
  isSourceCropped: boolean;
  sourceCropRect: SourceCropRect;
  srcW: number;
  srcH: number;
  dstW: number;
  dstH: number;
  fitMode: VideoFitMode;
  zoom: number;
  panX: number;
  panY: number;
  // Exact preview percentages relative to the target stage frame (0..100+)
  previewWidthPct: number;
  previewHeightPct: number;
  previewCenterLeftPct: number;
  previewCenterTopPct: number;
  // Exact FFmpeg crop-fill box in post-source-crop coordinates
  cropW: number;
  cropH: number;
  cropX: number;
  cropY: number;
  // Exact FFmpeg foreground placement inside target frame for fit-blur / fit-black
  fgScaledW: number;
  fgScaledH: number;
  fgOverlayX: number;
  fgOverlayY: number;
}

/**
 * Pure 2-stage geometry solver shared by CSS MediaPreview and FFmpeg export filters.
 * Stage 1: Apply Source Crop Frame (`scX, scY, scW, scH`) cleanly from raw source.
 * Stage 2: Fit/Crop/Zoom Stage 1 region into Target Social Canvas (`dstW × dstH`).
 */
export function computeFramingGeometry(
  sourceDims: { width: number; height: number } | null | undefined,
  framing: VideoFramingConfig
): ComputedFramingGeometry {
  const sc = resolveSourceCropPixels(sourceDims, framing.sourceCrop);
  const srcW = sc.scW;
  const srcH = sc.scH;
  const dst = resolveTargetDimensions(framing.preset, sourceDims, framing.sourceCrop);
  const dstW = dst.width;
  const dstH = dst.height;

  const zoom = clamp(framing.zoom || 1, 1.0, 4.0);
  const panX = clamp(framing.panX || 0, -1, 1);
  const panY = clamp(framing.panY || 0, -1, 1);
  const fitMode = framing.fitMode || "crop-fill";

  const baseScale =
    fitMode === "crop-fill"
      ? Math.max(dstW / srcW, dstH / srcH)
      : Math.min(dstW / srcW, dstH / srcH);
  const totalScale = baseScale * zoom;

  const dispW = srcW * totalScale;
  const dispH = srcH * totalScale;

  const previewWidthPct = (dispW / dstW) * 100;
  const previewHeightPct = (dispH / dstH) * 100;

  const shiftContainerPctX = (Math.abs(previewWidthPct - 100) / 2) * panX;
  const shiftContainerPctY = (Math.abs(previewHeightPct - 100) / 2) * panY;

  const previewCenterLeftPct = 50 + shiftContainerPctX;
  const previewCenterTopPct = 50 + shiftContainerPctY;

  // Post-source-crop box for crop-fill
  let cropW = toEven(Math.min(srcW, dstW / totalScale));
  let cropH = toEven(Math.min(srcH, dstH / totalScale));
  cropW = clamp(cropW, 2, srcW);
  cropH = clamp(cropH, 2, srcH);

  const availSrcX = Math.max(0, srcW - cropW);
  const availSrcY = Math.max(0, srcH - cropH);
  const cropX = Math.round(clamp((availSrcX * (1 - panX)) / 2, 0, availSrcX));
  const cropY = Math.round(clamp((availSrcY * (1 - panY)) / 2, 0, availSrcY));

  // Target-space overlay dims for fit-black / fit-blur
  const fgScaledW = toEven(Math.max(2, dispW));
  const fgScaledH = toEven(Math.max(2, dispH));
  const fgOverlayX = Math.round(
    (dstW - fgScaledW) / 2 + (Math.abs(dstW - fgScaledW) / 2) * panX
  );
  const fgOverlayY = Math.round(
    (dstH - fgScaledH) / 2 + (Math.abs(dstH - fgScaledH) / 2) * panY
  );

  return {
    rawSrcW: sc.rawSrcW,
    rawSrcH: sc.rawSrcH,
    scX: sc.scX,
    scY: sc.scY,
    scW: sc.scW,
    scH: sc.scH,
    isSourceCropped: sc.isSourceCropped,
    sourceCropRect: sc.rect,
    srcW,
    srcH,
    dstW,
    dstH,
    fitMode,
    zoom,
    panX,
    panY,
    previewWidthPct,
    previewHeightPct,
    previewCenterLeftPct,
    previewCenterTopPct,
    cropW,
    cropH,
    cropX,
    cropY,
    fgScaledW,
    fgScaledH,
    fgOverlayX,
    fgOverlayY,
  };
}

/**
 * Builds an FFmpeg video filter graph fragment converting an input video pad `[inLabel]`
 * to `[outLabel]` at exact target dimensions using Lanczos resampling.
 */
export function buildFramingFilterGraph(
  inLabel: string,
  outLabel: string,
  sourceDims: { width: number; height: number } | null | undefined,
  framing: VideoFramingConfig
): string {
  const g = computeFramingGeometry(sourceDims, framing);
  const prefix = g.isSourceCropped
    ? `[${inLabel}]crop=${g.scW}:${g.scH}:${g.scX}:${g.scY}[_sc];`
    : "";
  const curIn = g.isSourceCropped ? "_sc" : inLabel;

  if (g.fitMode === "crop-fill") {
    const needsCrop =
      g.cropW < g.srcW || g.cropH < g.srcH || g.cropX !== 0 || g.cropY !== 0;
    const cropPart = needsCrop
      ? `crop=${g.cropW}:${g.cropH}:${g.cropX}:${g.cropY},`
      : "";
    return `${prefix}[${curIn}]${cropPart}scale=${g.dstW}:${g.dstH}:flags=lanczos,setsar=1[${outLabel}]`;
  }

  if (g.fitMode === "fit-blur") {
    const blurRadius = clamp(Math.round(framing.blurStrength ?? 22), 6, 45);
    return (
      `${prefix}[${curIn}]split=2[_bg0][_fg0];` +
      `[_bg0]scale=${g.dstW}:${g.dstH}:force_original_aspect_ratio=increase:flags=bilinear,` +
      `crop=${g.dstW}:${g.dstH}:(iw-${g.dstW})/2:(ih-${g.dstH})/2,` +
      `boxblur=luma_radius=${blurRadius}:luma_power=2:chroma_radius=${Math.max(4, Math.floor(blurRadius / 2))}:chroma_power=2,` +
      `drawbox=x=0:y=0:w=iw:h=ih:color=black@0.26:t=fill[_bg];` +
      `[_fg0]scale=${g.fgScaledW}:${g.fgScaledH}:flags=lanczos[_fg];` +
      `[_bg][_fg]overlay=x=${g.fgOverlayX}:y=${g.fgOverlayY},setsar=1[${outLabel}]`
    );
  }

  // fit-black
  return (
    `${prefix}[${curIn}]split=2[_bg0][_fg0];` +
    `[_bg0]scale=${g.dstW}:${g.dstH}:flags=bilinear,drawbox=x=0:y=0:w=iw:h=ih:color=black@1:t=fill[_bg];` +
    `[_fg0]scale=${g.fgScaledW}:${g.fgScaledH}:flags=lanczos[_fg];` +
    `[_bg][_fg]overlay=x=${g.fgOverlayX}:y=${g.fgOverlayY},setsar=1[${outLabel}]`
  );
}
