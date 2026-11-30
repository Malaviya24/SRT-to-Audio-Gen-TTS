"use client";
import React, { useRef, useEffect, useCallback, useState } from "react";
import { ZoomIn, ZoomOut, Maximize2 } from "lucide-react";
import type { DubbingSegment } from "@/types/dubbing";

interface WaveformTimelineProps {
  mediaURL: string | null;
  waveformPeaks?: number[][] | null;
  waveformDuration?: number;
  waveformAudioUrl?: string | null;
  deferWebAudioLoad?: boolean;
  segments: DubbingSegment[];
  currentTime: number;
  onSeek: (time: number) => void;
  onSegmentClick: (segmentId: number) => void;
  onSegmentRegionUpdate: (segmentId: number, startTime: number, endTime: number) => void;
  onAudioBufferReady?: (buffer: AudioBuffer) => void;
}

function formatTime(seconds: number): string {
  const m = Math.floor(seconds / 60);
  const s = seconds % 60;
  return `${m}:${s.toFixed(1).padStart(4, "0")}`;
}

export default function WaveformTimeline({
  mediaURL,
  waveformPeaks = null,
  waveformDuration = 0,
  waveformAudioUrl = null,
  deferWebAudioLoad = false,
  segments,
  currentTime,
  onSeek,
  onSegmentClick,
  onSegmentRegionUpdate,
  onAudioBufferReady,
}: WaveformTimelineProps) {
  const waveformRef = useRef<HTMLDivElement>(null);
  const wavesurferRef = useRef<any>(null);
  const regionsPluginRef = useRef<any>(null);
  const [currentZoom, setCurrentZoom] = useState(50);
  const [duration, setDuration] = useState(0);
  const [isReady, setIsReady] = useState(false);

  // Seek externally driven currentTime changes
  useEffect(() => {
    const ws = wavesurferRef.current;
    if (!ws || !isReady || duration === 0) return;
    const pct = currentTime / duration;
    if (Math.abs(ws.getCurrentTime() - currentTime) > 0.1) {
      ws.seekTo(Math.min(1, Math.max(0, pct)));
    }
  }, [currentTime, duration, isReady]);

  useEffect(() => {
    if (!mediaURL || !waveformRef.current || deferWebAudioLoad) return;

    let destroyed = false;
    const usePrecomputedPeaks = Boolean(
      waveformPeaks && waveformPeaks.length > 0 && waveformDuration > 0
    );

    (async () => {
      const WaveSurfer = (await import("wavesurfer.js")).default;
      const RegionsPlugin = (
        await import("wavesurfer.js/dist/plugins/regions.esm.js")
      ).default;

      if (destroyed) return;

      const regionsPlugin = RegionsPlugin.create();
      regionsPluginRef.current = regionsPlugin;

      const ws = WaveSurfer.create({
        container: waveformRef.current!,
        waveColor: "#3B5998",
        progressColor: "#4A6EC3",
        cursorColor: "#E8EAF0",
        height: 80,
        barWidth: 2,
        barGap: 1,
        barRadius: 2,
        normalize: true,
        ...(usePrecomputedPeaks
          ? {
              backend: "MediaElement" as const,
              peaks: waveformPeaks!,
              duration: waveformDuration,
            }
          : {
              sampleRate: 44100,
              backend: "WebAudio" as const,
            }),
        plugins: [regionsPlugin],
      });

      wavesurferRef.current = ws;

      ws.on("ready", () => {
        if (destroyed) return;
        const dur = usePrecomputedPeaks && waveformDuration > 0 ? waveformDuration : ws.getDuration();
        setDuration(dur);
        setIsReady(true);

        if (!usePrecomputedPeaks) {
          try {
            const decoded = ws.getDecodedData?.();
            if (decoded && onAudioBufferReady) {
              onAudioBufferReady(decoded);
            }
          } catch (e) {
            console.warn("[WaveformTimeline] Could not extract decoded data:", e);
          }
        }

        // Add regions for each segment
        segments.forEach((seg, idx) => {
          const color = seg.freezeExtend
            ? "rgba(6,182,212,0.3)"
            : seg.shortSpeedUp
            ? "rgba(16,185,129,0.3)"
            : seg.syncStatus === "overrun"
            ? "rgba(239,68,68,0.25)"
            : "rgba(59,89,152,0.3)";
          regionsPlugin.addRegion({
            id: `seg-${seg.id}`,
            start: seg.startTime,
            end: seg.endTime,
            color,
            drag: true,
            resize: true,
            content: String(idx + 1),
          });
        });

        // Apply zoom
        ws.zoom(currentZoom);
      });

      ws.on("interaction", (newTime: number) => {
        onSeek(newTime);
      });

      // Region events
      regionsPlugin.on("region-clicked", (region: any, e: MouseEvent) => {
        e.stopPropagation();
        const segId = parseInt(region.id.replace("seg-", ""), 10);
        onSegmentClick(segId);
        onSeek(region.start);
        ws.setTime(region.start);
      });

      regionsPlugin.on("region-updated", (region: any) => {
        const segId = parseInt(region.id.replace("seg-", ""), 10);
        onSegmentRegionUpdate(segId, region.start, region.end);
      });

      if (usePrecomputedPeaks) {
        void ws.load(waveformAudioUrl || mediaURL, waveformPeaks!, waveformDuration);
      } else {
        void ws.load(mediaURL);
      }
    })();

    return () => {
      destroyed = true;
      setIsReady(false);
      setDuration(0);
      if (wavesurferRef.current) {
        wavesurferRef.current.destroy();
        wavesurferRef.current = null;
      }
      regionsPluginRef.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mediaURL, deferWebAudioLoad, waveformPeaks, waveformDuration, waveformAudioUrl]);

  // Sync regions when segments change (e.g. SRT loaded after media, or syncStatus updated)
  useEffect(() => {
    const rp = regionsPluginRef.current;
    if (!rp || !isReady) return;
    const regions: any[] = rp.getRegions();
    const existingById = new Map(regions.map((r) => [r.id, r]));

    const getSegColor = (seg: DubbingSegment) =>
      seg.freezeExtend
        ? "rgba(6,182,212,0.3)"
        : seg.shortSpeedUp
        ? "rgba(16,185,129,0.3)"
        : seg.syncStatus === "overrun"
        ? "rgba(239,68,68,0.25)"
        : "rgba(59,89,152,0.3)";

    if (regions.length !== segments.length) {
      rp.clearRegions();
      segments.forEach((seg, idx) => {
        rp.addRegion({
          id: `seg-${seg.id}`,
          start: seg.startTime,
          end: seg.endTime,
          color: getSegColor(seg),
          drag: true,
          resize: true,
          content: String(idx + 1),
        });
      });
      return;
    }

    segments.forEach((seg) => {
      const region = existingById.get(`seg-${seg.id}`);
      if (region) {
        region.setOptions({
          color: getSegColor(seg),
        });
      }
    });
  }, [segments, isReady]);

  const handleZoomIn = useCallback(() => {
    const newZoom = Math.min(currentZoom + 20, 300);
    setCurrentZoom(newZoom);
    wavesurferRef.current?.zoom(newZoom);
  }, [currentZoom]);

  const handleZoomOut = useCallback(() => {
    const newZoom = Math.max(currentZoom - 20, 10);
    setCurrentZoom(newZoom);
    wavesurferRef.current?.zoom(newZoom);
  }, [currentZoom]);

  const handleFitToScreen = useCallback(() => {
    setCurrentZoom(50);
    wavesurferRef.current?.zoom(50);
  }, []);

  return (
    <div
      className="apple-card w-full rounded-2xl relative overflow-hidden"
      style={{
        minHeight: "126px",
      }}
    >
      {/* Toolbar */}
      <div className="absolute top-2.5 right-2.5 z-10 flex items-center gap-0.5 p-0.5 rounded-full bg-white/[0.05] backdrop-blur-md border border-white/[0.09]">
        <button
          onClick={handleZoomIn}
          title="Zoom In"
          className="apple-btn p-1.5 rounded-full hover:bg-white/10 text-[#9BA3B4] hover:text-white"
        >
          <ZoomIn size={13} />
        </button>
        <button
          onClick={handleZoomOut}
          title="Zoom Out"
          className="apple-btn p-1.5 rounded-full hover:bg-white/10 text-[#9BA3B4] hover:text-white"
        >
          <ZoomOut size={13} />
        </button>
        <button
          onClick={handleFitToScreen}
          title="Fit to Screen"
          className="apple-btn p-1.5 rounded-full hover:bg-white/10 text-[#9BA3B4] hover:text-white"
        >
          <Maximize2 size={13} />
        </button>
      </div>

      {/* Waveform container */}
      <div className="px-3.5 pt-9 pb-6">
        <div ref={waveformRef} className="w-full" />
      </div>

      {/* Time labels */}
      <div className="absolute bottom-2 left-3.5 right-3.5 flex justify-between pointer-events-none">
        <span className="mono text-[10px] text-[#8E95A5]">
          0:00.0
        </span>
        <span className="mono text-[10px] text-[#8E95A5]">
          {duration > 0 ? formatTime(duration) : "--:--.--"}
        </span>
      </div>

      {/* No-media overlay */}
      {!mediaURL && (
        <div className="absolute inset-0 flex items-center justify-center rounded-2xl">
          <span className="text-sm text-[#8E95A5]">
            Upload media to view waveform
          </span>
        </div>
      )}
    </div>
  );
}
