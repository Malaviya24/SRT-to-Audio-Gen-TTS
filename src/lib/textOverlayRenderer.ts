import type { PreviewTextOverlay, RenderedOverlayAsset } from "@/types/dubbing";

export const DEFAULT_TEXT_OVERLAY_FONT =
  '"Segoe UI", "Noto Sans Devanagari", "Noto Sans", system-ui, -apple-system, sans-serif';

export function createDefaultTextOverlay(
  partial?: Partial<PreviewTextOverlay>
): PreviewTextOverlay {
  return {
    id: `txt_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
    text: "Your Title Here",
    xPercent: 50,
    yPercent: 20,
    fontSizePx: 54,
    fontFamily: DEFAULT_TEXT_OVERLAY_FONT,
    color: "#FFFFFF",
    backgroundColor: "#000000",
    backgroundOpacity: 0.65,
    strokeColor: "#000000",
    strokeWidth: 4,
    shadow: true,
    fontWeight: "800",
    textAlign: "center",
    startTime: 0,
    endTime: null,
    visible: true,
    ...partial,
  };
}

function hexToRgba(hex: string, alpha: number): string {
  const clean = hex.replace("#", "").trim();
  const full =
    clean.length === 3
      ? clean
          .split("")
          .map((c) => c + c)
          .join("")
      : clean.padEnd(6, "0").slice(0, 6);
  const r = parseInt(full.slice(0, 2), 16) || 0;
  const g = parseInt(full.slice(2, 4), 16) || 0;
  const b = parseInt(full.slice(4, 6), 16) || 0;
  return `rgba(${r}, ${g}, ${b}, ${Math.max(0, Math.min(1, alpha))})`;
}

/**
 * Computes consistent scaling factor between target output resolution and
 * 1080p short-edge reference so text size matches identically across 16:9, 9:16, 4:5 & 4K.
 */
export function getOverlayScaleFactor(
  frameWidth: number,
  frameHeight: number
): number {
  const shortEdge = Math.max(120, Math.min(frameWidth, frameHeight));
  return shortEdge / 1080;
}

/**
 * Renders a single PreviewTextOverlay to a tight transparent RGBA PNG
 * for Unicode/Hindi/Devanagari/Emoji-safe burning via FFmpeg `overlay`.
 */
export async function renderTextOverlayToPng(
  overlay: PreviewTextOverlay,
  targetWidth: number,
  targetHeight: number,
  totalDurationSec: number
): Promise<RenderedOverlayAsset | null> {
  if (!overlay.visible || !overlay.text.trim()) return null;
  if (typeof document === "undefined") return null;

  const scale = getOverlayScaleFactor(targetWidth, targetHeight);
  const fontSize = Math.max(12, Math.round(overlay.fontSizePx * scale));
  const lineHeight = Math.round(fontSize * 1.24);
  const strokePx = Math.max(0, overlay.strokeWidth * scale);
  const padX = Math.round(fontSize * 0.48);
  const padY = Math.round(fontSize * 0.28);
  const borderRadius = Math.round(fontSize * 0.3);
  const margin = Math.ceil(strokePx * 2 + (overlay.shadow ? fontSize * 0.35 : 0) + 12);

  const lines = overlay.text.replace(/\r\n/g, "\n").split("\n");

  const measureCanvas = document.createElement("canvas");
  const mCtx = measureCanvas.getContext("2d");
  if (!mCtx) return null;

  const fontSpec = `${overlay.fontWeight} ${fontSize}px ${overlay.fontFamily || DEFAULT_TEXT_OVERLAY_FONT}`;
  mCtx.font = fontSpec;

  const maxAllowedTextWidth = Math.max(100, Math.round(targetWidth * 0.9 - padX * 2 - margin * 2));
  const wrappedLines: string[] = [];

  for (const rawLine of lines) {
    if (!rawLine) {
      wrappedLines.push("");
      continue;
    }
    const words = rawLine.split(/(\s+)/);
    let current = "";
    for (const part of words) {
      const candidate = current + part;
      if (current && mCtx.measureText(candidate).width > maxAllowedTextWidth) {
        wrappedLines.push(current.trimEnd());
        current = part.trimStart();
      } else {
        current = candidate;
      }
    }
    if (current) wrappedLines.push(current);
  }

  if (wrappedLines.length === 0) return null;

  let maxLineW = 0;
  for (const line of wrappedLines) {
    const w = mCtx.measureText(line).width;
    if (w > maxLineW) maxLineW = w;
  }

  const contentW = Math.ceil(maxLineW) + padX * 2;
  const contentH = wrappedLines.length * lineHeight + padY * 2;
  const boxW = Math.max(2, Math.min(targetWidth * 2, contentW + margin * 2));
  const boxH = Math.max(2, Math.min(targetHeight * 2, contentH + margin * 2));

  const canvas = document.createElement("canvas");
  canvas.width = boxW;
  canvas.height = boxH;
  const ctx = canvas.getContext("2d");
  if (!ctx) return null;

  ctx.clearRect(0, 0, boxW, boxH);

  // Optional rounded pill background behind text
  if (overlay.backgroundOpacity > 0.01) {
    ctx.save();
    ctx.fillStyle = hexToRgba(overlay.backgroundColor, overlay.backgroundOpacity);
    const rx = margin;
    const ry = margin;
    const rw = contentW;
    const rh = contentH;
    const r = Math.min(borderRadius, rw / 2, rh / 2);
    ctx.beginPath();
    ctx.moveTo(rx + r, ry);
    ctx.arcTo(rx + rw, ry, rx + rw, ry + rh, r);
    ctx.arcTo(rx + rw, ry + rh, rx, ry + rh, r);
    ctx.arcTo(rx, ry + rh, rx, ry, r);
    ctx.arcTo(rx, ry, rx + rw, ry, r);
    ctx.closePath();
    ctx.fill();
    ctx.restore();
  }

  ctx.font = fontSpec;
  ctx.textBaseline = "middle";

  if (overlay.shadow) {
    ctx.shadowColor = "rgba(0, 0, 0, 0.75)";
    ctx.shadowBlur = Math.max(2, Math.round(fontSize * 0.16));
    ctx.shadowOffsetX = 0;
    ctx.shadowOffsetY = Math.max(1, Math.round(fontSize * 0.06));
  }

  ctx.lineJoin = "round";
  ctx.lineCap = "round";

  for (let i = 0; i < wrappedLines.length; i++) {
    const line = wrappedLines[i];
    const yCenter = margin + padY + lineHeight * i + lineHeight / 2;

    let xDraw = boxW / 2;
    if (overlay.textAlign === "left") {
      ctx.textAlign = "left";
      xDraw = margin + padX;
    } else if (overlay.textAlign === "right") {
      ctx.textAlign = "right";
      xDraw = margin + contentW - padX;
    } else {
      ctx.textAlign = "center";
      xDraw = boxW / 2;
    }

    if (strokePx > 0) {
      ctx.strokeStyle = overlay.strokeColor || "#000000";
      ctx.lineWidth = strokePx * 2;
      ctx.strokeText(line, xDraw, yCenter);
    }

    ctx.fillStyle = overlay.color || "#FFFFFF";
    ctx.fillText(line, xDraw, yCenter);
  }

  const blob = await new Promise<Blob | null>((resolve) =>
    canvas.toBlob((b) => resolve(b), "image/png")
  );
  if (!blob) return null;

  const pngBytes = new Uint8Array(await blob.arrayBuffer());
  const centerX = (overlay.xPercent / 100) * targetWidth;
  const centerY = (overlay.yPercent / 100) * targetHeight;

  const startTime = Math.max(0, overlay.startTime || 0);
  const rawEnd =
    overlay.endTime !== null && overlay.endTime > startTime
      ? overlay.endTime
      : Math.max(totalDurationSec, startTime + 1);

  return {
    id: overlay.id,
    pngBytes,
    xPx: Math.round(centerX - boxW / 2),
    yPx: Math.round(centerY - boxH / 2),
    width: boxW,
    height: boxH,
    startTime,
    endTime: rawEnd,
  };
}

export async function renderAllOverlaysToPng(
  overlays: PreviewTextOverlay[],
  targetWidth: number,
  targetHeight: number,
  totalDurationSec: number
): Promise<RenderedOverlayAsset[]> {
  const results: RenderedOverlayAsset[] = [];
  for (const ov of overlays) {
    const asset = await renderTextOverlayToPng(
      ov,
      targetWidth,
      targetHeight,
      totalDurationSec
    );
    if (asset) results.push(asset);
  }
  return results;
}
