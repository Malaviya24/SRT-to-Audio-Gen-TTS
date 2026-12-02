"use client";
import React, {
  useRef,
  useEffect,
  useCallback,
  useState,
  useMemo,
  useImperativeHandle,
  forwardRef,
} from "react";
import {
  Play,
  Pause,
  Volume2,
  VolumeX,
  Upload,
  Maximize2,
  Minimize2,
  Music2,
  RefreshCw,
  Crop,
  Type,
  Shield,
  RotateCcw,
  ZoomIn,
} from "lucide-react";
import {
  BackgroundAudioConfig,
  DubbingSegment,
  PreviewTextOverlay,
  VideoFitMode,
  VideoFramingConfig,
} from "@/types/dubbing";
import {
  DEFAULT_FRAMING_CONFIG,
  PLATFORM_PRESETS,
  clamp,
  computeFramingGeometry,
  resolveTargetDimensions,
} from "@/lib/videoFraming";
import {
  createDefaultTextOverlay,
  getOverlayScaleFactor,
  hexToRgba,
  resolveFontFamily,
  resolveTextBgMode,
} from "@/lib/textOverlayRenderer";
import TextOverlayInspector from "@/components/TextOverlayInspector";
import SourceCropModal from "@/components/SourceCropModal";
import {
  getFreezePoints,
  getSpeedUpRanges,
  buildTimelineChunks,
  mapSourceStartToOutputTime,
  type FreezePoint,
  type SpeedUpRange,
} from "@/lib/syncEngine";

interface MediaPreviewProps {
  mediaFile: File | null;
  mediaURL: string | null;
  isVideo: boolean;
  segments: DubbingSegment[];
  currentTime: number;
  onTimeUpdate: (time: number) => void;
  onDurationChange: (duration: number) => void;
  originalVolume: number;
  onOriginalVolumeChange: (vol: number) => void;
  onAddFreezeAtTime?: (atTime: number, duration: number) => void;
  bgAudioConfig?: BackgroundAudioConfig | null;
  bgTimelineBuffer?: AudioBuffer | null;
  onBgConfigChange?: (patch: Partial<BackgroundAudioConfig>) => void;
  onBgAutoAlign?: () => void;
  framing?: VideoFramingConfig;
  onFramingChange?: (patch: Partial<VideoFramingConfig>) => void;
  textOverlays?: PreviewTextOverlay[];
  onTextOverlaysChange?: (overlays: PreviewTextOverlay[]) => void;
}

export interface MediaPreviewHandle {
  play: () => void;
  pause: () => void;
  getCurrentTime: () => number;
  previewSegment: (seg: DubbingSegment, overrideBuffer?: AudioBuffer) => void;
  getVideoDimensions: () => { width: number; height: number } | null;
}

const formatTime = (seconds: number): string => {
  if (!isFinite(seconds)) return "0:00";
  const m = Math.floor(seconds / 60);
  const s = Math.floor(seconds % 60);
  return `${m}:${s.toString().padStart(2, "0")}`;
};

const MediaPreview = forwardRef<MediaPreviewHandle, MediaPreviewProps>(
  (
    {
      mediaFile,
      mediaURL,
      isVideo,
      segments,
      currentTime,
      onTimeUpdate,
      onDurationChange,
      originalVolume,
      onOriginalVolumeChange,
      onAddFreezeAtTime,
      bgAudioConfig,
      bgTimelineBuffer,
      onBgConfigChange,
      onBgAutoAlign,
      framing,
      onFramingChange,
      textOverlays = [],
      onTextOverlaysChange,
    },
    ref
  ) => {
    const videoRef = useRef<HTMLVideoElement>(null);
    const audioRef = useRef<HTMLAudioElement>(null);
    const audioCtxRef = useRef<AudioContext | null>(null);
    const scheduledSourcesRef = useRef<AudioBufferSourceNode[]>([]);
    const bgSourceRef = useRef<AudioBufferSourceNode | null>(null);
    const bgGainRef = useRef<GainNode | null>(null);
    const [isPlaying, setIsPlaying] = useState(false);
    const [displayTime, setDisplayTime] = useState(0);
    const [duration, setDuration] = useState(0);
    const durationRef = useRef(duration);
    durationRef.current = duration;
    const progressFillRef = useRef<HTMLDivElement>(null);
    const progressThumbRef = useRef<HTMLDivElement>(null);
    const lastUiDisplaySyncMsRef = useRef(0);
    const lastParentTimeSyncMsRef = useRef(0);
    const [isMuted, setIsMuted] = useState(false);
    const isMutedRef = useRef(isMuted);
    isMutedRef.current = isMuted;
    const bgAudioConfigRef = useRef(bgAudioConfig);
    bgAudioConfigRef.current = bgAudioConfig;
    const bgTimelineBufferRef = useRef(bgTimelineBuffer);
    bgTimelineBufferRef.current = bgTimelineBuffer;
    const [largeVideo, setLargeVideo] = useState(true);
    const [timelineFreezeSec, setTimelineFreezeSec] = useState("2.0");
    const isScrubbingRef = useRef(false);
    const lastEmittedTimeRef = useRef<number>(0);
    const prevTickTimeRef = useRef<number>(-1);
    const playedSegIdsRef = useRef<Set<number>>(new Set());
    const activeSegAudioEndRef = useRef<Map<number, number>>(new Map()); // segId -> ctx.currentTime when audio ends
    const rafIdRef = useRef<number | null>(null);
    const ignoreSeekResetRef = useRef(false);
    const segmentsRef = useRef<DubbingSegment[]>(segments);
    segmentsRef.current = segments;
    const [freezeZoomInfo, setFreezeZoomInfo] = useState<{ duration: number } | null>(null);
    const isFreezeHoldRef = useRef(false);
    const resumingFromFreezeRef = useRef(false);
    const freezeTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
    const triggeredFreezeIdsRef = useRef<Set<string>>(new Set());
    const previewStopTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
    const isSinglePreviewRef = useRef(false);
    const singlePreviewSegIdRef = useRef<number | null>(null);
    const singlePreviewHasEndFreezeRef = useRef(false);

    // ── Social Framing, Crop/Zoom & Text Overlay Studio State ────────────────
    const [cropMode, setCropMode] = useState(false);
    const [showSourceCropModal, setShowSourceCropModal] = useState(false);
    const [showTextEditor, setShowTextEditor] = useState(false);
    const [cleanPreview, setCleanPreview] = useState(false);
    const [selectedOverlayId, setSelectedOverlayId] = useState<string | null>(null);
    const [showSafeZones, setShowSafeZones] = useState(false);
    const [sourceDims, setSourceDims] = useState<{ width: number; height: number } | null>(null);
    const [stageSize, setStageSize] = useState<{ width: number; height: number }>({
      width: 640,
      height: 360,
    });
    const [snapLines, setSnapLines] = useState<{ xCenter: boolean; yCenter: boolean }>({
      xCenter: false,
      yCenter: false,
    });
    const stageRef = useRef<HTMLDivElement>(null);
    const blurCanvasRef = useRef<HTMLCanvasElement>(null);
    const dragStateRef = useRef<
      | { kind: "crop"; startX: number; startY: number; startPanX: number; startPanY: number; moved: boolean }
      | { kind: "text"; id: string; startX: number; startY: number; startXPct: number; startYPct: number }
      | { kind: "text-width"; id: string; edge: "left" | "right"; startX: number; startWidthPct: number }
      | { kind: "text-scale"; id: string; startY: number; startFontPx: number }
      | null
    >(null);

    const activeFraming = framing ?? DEFAULT_FRAMING_CONFIG;
    const framingGeo = useMemo(
      () => computeFramingGeometry(sourceDims, activeFraming),
      [sourceDims, activeFraming]
    );
    const overlayScale = useMemo(
      () => getOverlayScaleFactor(stageSize.width || 640, stageSize.height || 360),
      [stageSize.width, stageSize.height]
    );

    const drawBlurBgFrame = useCallback(() => {
      if (activeFraming.fitMode !== "fit-blur") return;
      const vid = videoRef.current;
      const cvs = blurCanvasRef.current;
      if (!vid || !cvs || vid.readyState < 2) return;
      const ctx = cvs.getContext("2d");
      if (!ctx) return;
      ctx.drawImage(
        vid,
        framingGeo.scX,
        framingGeo.scY,
        framingGeo.scW,
        framingGeo.scH,
        0,
        0,
        cvs.width,
        cvs.height
      );
    }, [
      activeFraming.fitMode,
      framingGeo.scX,
      framingGeo.scY,
      framingGeo.scW,
      framingGeo.scH,
    ]);

    useEffect(() => {
      setSourceDims(null);
    }, [mediaURL]);

    useEffect(() => {
      if (activeFraming.fitMode === "fit-blur") {
        drawBlurBgFrame();
      }
    }, [activeFraming.fitMode, drawBlurBgFrame, displayTime]);

    useEffect(() => {
      const el = stageRef.current;
      if (!el || typeof ResizeObserver === "undefined") return;
      const update = () => {
        const rect = el.getBoundingClientRect();
        if (rect.width > 0 && rect.height > 0) {
          setStageSize({ width: rect.width, height: rect.height });
        }
      };
      update();
      const ro = new ResizeObserver(update);
      ro.observe(el);
      return () => ro.disconnect();
    }, [mediaURL, isVideo, activeFraming.preset, largeVideo]);

    // Precompute sorted structures & timeline chunks outside 60fps loop
    const sortedSegments = useMemo(
      () => [...segments].sort((a, b) => a.startTime - b.startTime),
      [segments]
    );
    const freezePoints = useMemo(() => getFreezePoints(segments), [segments]);
    const speedUpRanges = useMemo(() => getSpeedUpRanges(segments), [segments]);
    const timelineChunks = useMemo(() => {
      const hasEdits = freezePoints.length > 0 || speedUpRanges.length > 0;
      if (!hasEdits) return [];
      const maxSegEnd = segments.reduce((m, s) => Math.max(m, s.endTime), 0);
      return buildTimelineChunks(freezePoints, speedUpRanges, Math.max(duration || 0, maxSegEnd));
    }, [freezePoints, speedUpRanges, segments, duration]);

    const sortedSegmentsRef = useRef(sortedSegments);
    sortedSegmentsRef.current = sortedSegments;
    const freezePointsRef = useRef<FreezePoint[]>(freezePoints);
    freezePointsRef.current = freezePoints;
    const speedUpRangesRef = useRef<SpeedUpRange[]>(speedUpRanges);
    speedUpRangesRef.current = speedUpRanges;
    const timelineChunksRef = useRef(timelineChunks);
    timelineChunksRef.current = timelineChunks;

    /**
     * Compute wall-clock seconds elapsed between sourceTimeA and sourceTimeB,
     * integrating any active speedUpRanges in between.
     */
    const getRealElapsedBetween = useCallback(
      (startSrc: number, curSrc: number, segRanges: SpeedUpRange[]) => {
        if (curSrc <= startSrc) return 0;
        let t = startSrc;
        let real = 0;
        const hits = segRanges
          .filter((r) => r.endTime > startSrc && r.startTime < curSrc)
          .sort((a, b) => a.startTime - b.startTime);
        for (const r of hits) {
          const rs = Math.max(startSrc, r.startTime);
          const re = Math.min(curSrc, r.endTime);
          if (rs > t) real += rs - t;
          if (re > rs) real += (re - rs) / r.speedFactor;
          t = Math.max(t, re);
        }
        if (curSrc > t) real += curSrc - t;
        return real;
      },
      []
    );

    /* ── Stop all scheduled dubbed AudioBufferSourceNodes & UVR BG stream ── */
    const stopBgAudio = useCallback(() => {
      if (bgSourceRef.current) {
        try {
          bgSourceRef.current.stop();
          bgSourceRef.current.disconnect();
        } catch {
          // Ignore if already stopped
        }
        bgSourceRef.current = null;
      }
    }, []);

    const stopScheduledAudio = useCallback(() => {
      for (const src of scheduledSourcesRef.current) {
        try {
          src.stop();
          src.disconnect();
        } catch {
          // Ignore if already stopped
        }
      }
      scheduledSourcesRef.current = [];
      activeSegAudioEndRef.current.clear();
      stopBgAudio();
    }, [stopBgAudio]);

    const startBgTrackAtSourceTime = useCallback(
      (sourceTime: number) => {
        stopBgAudio();
        const bgBuf = bgTimelineBufferRef.current;
        const cfg = bgAudioConfigRef.current;
        if (!bgBuf || !cfg || !cfg.enabled) return;

        const ctx = audioCtxRef.current ?? new AudioContext();
        audioCtxRef.current = ctx;
        if (ctx.state === "suspended") {
          void ctx.resume();
        }

        const chunks = timelineChunksRef.current;
        const outOffset =
          chunks.length > 0
            ? mapSourceStartToOutputTime(chunks, sourceTime)
            : sourceTime;
        const clampedOffset = Math.max(0, outOffset);
        if (clampedOffset >= bgBuf.duration - 0.05) return;

        const gainNode = bgGainRef.current ?? ctx.createGain();
        if (!bgGainRef.current) {
          gainNode.connect(ctx.destination);
          bgGainRef.current = gainNode;
        }
        gainNode.gain.value = isMutedRef.current ? 0 : 1;

        const bgSrc = ctx.createBufferSource();
        bgSrc.buffer = bgBuf;
        bgSrc.connect(gainNode);
        bgSrc.start(ctx.currentTime, clampedOffset);
        bgSourceRef.current = bgSrc;
      },
      [stopBgAudio]
    );

    /* ── Just-in-time dubbed segment playback locked to mediaTime ── */
    const checkAndPlaySegmentAtTime = useCallback(
      (mediaTime: number) => {
        if (isSinglePreviewRef.current || isFreezeHoldRef.current) return;

        const ctx = audioCtxRef.current ?? new AudioContext();
        audioCtxRef.current = ctx;
        if (ctx.state === "suspended") {
          void ctx.resume();
        }

        const sorted = sortedSegmentsRef.current;
        const freezes = freezePointsRef.current;
        const speedRanges = speedUpRangesRef.current;

        for (let i = 0; i < sorted.length; i++) {
          const seg = sorted[i];
          if (!seg.audioBuffer) continue;
          if (playedSegIdsRef.current.has(seg.id)) continue;

          const segDur = seg.audioDuration ?? seg.audioBuffer.duration;
          const dubOffset = seg.waveformAnalysis?.dubStartOffset ?? 0;
          const dubSourceStart = seg.startTime + dubOffset;
          const activeEnd = Math.max(seg.endTime, dubSourceStart + segDur);

          // Don't overlap if an earlier segment is still speaking
          const prevStillSpeaking = sorted
            .slice(0, i)
            .some(
              (prev) =>
                (activeSegAudioEndRef.current.get(prev.id) ?? 0) >
                ctx.currentTime + 0.02
            );
          if (prevStillSpeaking) continue;

          if (mediaTime >= dubSourceStart - 0.03 && mediaTime < activeEnd) {
            // Wait if an earlier segment still has an un-triggered freeze at/before mediaTime
            const hasPendingFreezeBefore = freezes.some(
              (fp) =>
                !triggeredFreezeIdsRef.current.has(fp.key) &&
                fp.atTime <= mediaTime + 0.025 &&
                fp.atTime >= seg.startTime - 0.1 &&
                fp.segmentId !== seg.id
            );
            if (hasPendingFreezeBefore) continue;

            playedSegIdsRef.current.add(seg.id);
            const rawSrcElapsed = mediaTime - dubSourceStart;
            // Only seek inside audioBuffer if user seeked > 0.25s into the speech (avoid chopping start after tiny wait)
            const offsetInBuffer =
              rawSrcElapsed > 0.25
                ? getRealElapsedBetween(dubSourceStart, mediaTime, speedRanges)
                : 0;

            if (offsetInBuffer >= seg.audioBuffer.duration - 0.05) continue;

            const remainingPlaySec = seg.audioBuffer.duration - offsetInBuffer;
            const source = ctx.createBufferSource();
            source.buffer = seg.audioBuffer;
            source.connect(ctx.destination);
            source.start(ctx.currentTime, offsetInBuffer);
            activeSegAudioEndRef.current.set(
              seg.id,
              ctx.currentTime + remainingPlaySec
            );
            source.onended = () => {
              activeSegAudioEndRef.current.delete(seg.id);
            };
            scheduledSourcesRef.current.push(source);
          }
        }
      },
      [getRealElapsedBetween]
    );

    const scheduleDubbedAudio = useCallback(
      (mediaTime: number) => {
        stopScheduledAudio();
        playedSegIdsRef.current.clear();
        prevTickTimeRef.current = mediaTime;
        startBgTrackAtSourceTime(mediaTime);
        checkAndPlaySegmentAtTime(mediaTime);
      },
      [stopScheduledAudio, startBgTrackAtSourceTime, checkAndPlaySegmentAtTime]
    );

    useEffect(() => {
      if (bgGainRef.current) {
        bgGainRef.current.gain.value = isMuted ? 0 : 1;
      }
    }, [isMuted]);

    useEffect(() => {
      if (!isPlaying || isSinglePreviewRef.current || isFreezeHoldRef.current) return;
      const el = isVideo ? videoRef.current : audioRef.current;
      if (!el || el.paused) return;
      if (bgTimelineBuffer && bgAudioConfig?.enabled) {
        startBgTrackAtSourceTime(el.currentTime);
      } else {
        stopBgAudio();
      }
    }, [bgTimelineBuffer, bgAudioConfig?.enabled, isPlaying, isVideo, startBgTrackAtSourceTime, stopBgAudio]);

    /* ── Cleanup Web Audio & freeze timer on unmount ── */
    useEffect(() => {
      return () => {
        if (freezeTimerRef.current) clearTimeout(freezeTimerRef.current);
        if (previewStopTimerRef.current) clearTimeout(previewStopTimerRef.current);
        stopScheduledAudio();
        if (audioCtxRef.current) {
          void audioCtxRef.current.close();
          audioCtxRef.current = null;
        }
      };
    }, [stopScheduledAudio]);

    /* ── Expose imperative handle ── */
    useImperativeHandle(ref, () => ({
      play: () => {
        const el = isVideo ? videoRef.current : audioRef.current;
        el?.play();
      },
      pause: () => {
        const el = isVideo ? videoRef.current : audioRef.current;
        el?.pause();
      },
      getCurrentTime: () => {
        const el = isVideo ? videoRef.current : audioRef.current;
        return el?.currentTime ?? 0;
      },
      getVideoDimensions: () => {
        if (isVideo && videoRef.current && videoRef.current.videoWidth > 0) {
          return {
            width: videoRef.current.videoWidth,
            height: videoRef.current.videoHeight,
          };
        }
        return null;
      },
      previewSegment: (seg: DubbingSegment, overrideBuffer?: AudioBuffer) => {
        const buf = overrideBuffer ?? seg.audioBuffer;
        const el = isVideo ? videoRef.current : audioRef.current;

        if (freezeTimerRef.current) {
          clearTimeout(freezeTimerRef.current);
          freezeTimerRef.current = null;
        }
        if (previewStopTimerRef.current) {
          clearTimeout(previewStopTimerRef.current);
          previewStopTimerRef.current = null;
        }
        stopScheduledAudio();
        triggeredFreezeIdsRef.current.clear();
        isFreezeHoldRef.current = false;
        setFreezeZoomInfo(null);

        const ctx = audioCtxRef.current ?? new AudioContext();
        audioCtxRef.current = ctx;
        if (ctx.state === "suspended") {
          void ctx.resume();
        }

        isSinglePreviewRef.current = true;
        singlePreviewSegIdRef.current = seg.id;
        const segFreezePoints = getFreezePoints(segments.length ? segments : [seg]).filter(
          (fp) => fp.segmentId === seg.id
        );
        const hasEndFreeze = segFreezePoints.some((fp) => fp.key === `${seg.id}-end`);
        const totalSegFreeze = segFreezePoints.reduce((acc, fp) => acc + fp.duration, 0);
        singlePreviewHasEndFreezeRef.current = hasEndFreeze;

        const segRanges = getSpeedUpRanges([seg]);
        const initialSpeed =
          segRanges.find((r) => seg.startTime >= r.startTime && seg.startTime < r.endTime)
            ?.speedFactor ?? 1.0;

        if (el) {
          ignoreSeekResetRef.current = true;
          el.currentTime = seg.startTime;
          prevTickTimeRef.current = seg.startTime;
          el.playbackRate = initialSpeed;
          setDisplayTime(seg.startTime);
          onTimeUpdate(seg.startTime);
        }

        const dubDelay = seg.waveformAnalysis?.dubStartOffset ?? 0;
        if (buf) {
          const source = ctx.createBufferSource();
          source.buffer = buf;
          source.connect(ctx.destination);
          source.start(ctx.currentTime + dubDelay);
          activeSegAudioEndRef.current.set(seg.id, ctx.currentTime + dubDelay + buf.duration);
          source.onended = () => {
            activeSegAudioEndRef.current.delete(seg.id);
          };
          scheduledSourcesRef.current.push(source);
        }

        startBgTrackAtSourceTime(seg.startTime);

        if (!el) return;

        void el.play();

        if (!hasEndFreeze) {
          const compressedSegDur =
            segRanges.length > 0
              ? getRealElapsedBetween(seg.startTime, seg.endTime, segRanges)
              : Math.max(0.2, seg.endTime - seg.startTime);
          const bufDur = (buf?.duration ?? compressedSegDur) + dubDelay;
          const totalMs = Math.max(compressedSegDur + totalSegFreeze, bufDur) * 1000;
          previewStopTimerRef.current = setTimeout(() => {
            isSinglePreviewRef.current = false;
            singlePreviewSegIdRef.current = null;
            el.playbackRate = 1.0;
            el.pause();
            stopScheduledAudio();
          }, totalMs);
        }
      },
    }));

    /* ── Sync external currentTime → media element (ignore self-emitted updates) ── */
    useEffect(() => {
      const el = isVideo ? videoRef.current : audioRef.current;
      if (!el) return;
      if (Math.abs(currentTime - lastEmittedTimeRef.current) < 0.05) return;
      if (Math.abs(el.currentTime - currentTime) > 0.25) {
        el.currentTime = currentTime;
      }
    }, [currentTime, isVideo]);

    /* ── Volume sync ── */
    useEffect(() => {
      const el = isVideo ? videoRef.current : audioRef.current;
      if (!el) return;
      el.volume = isMuted ? 0 : originalVolume;
    }, [originalVolume, isMuted, isVideo]);

    /* ── Media event handlers ── */
    const handleTimeUpdate = useCallback(() => {
      const el = isVideo ? videoRef.current : audioRef.current;
      if (!el) return;
      lastEmittedTimeRef.current = el.currentTime;
      const nowMs = performance.now();
      if (nowMs - lastUiDisplaySyncMsRef.current >= 90 || el.paused || el.ended) {
        lastUiDisplaySyncMsRef.current = nowMs;
        setDisplayTime(el.currentTime);
      }
      if (nowMs - lastParentTimeSyncMsRef.current >= 180 || el.paused || el.ended) {
        lastParentTimeSyncMsRef.current = nowMs;
        onTimeUpdate(el.currentTime);
      }
    }, [isVideo, onTimeUpdate]);

    const handleDurationChange = useCallback(() => {
      const el = isVideo ? videoRef.current : audioRef.current;
      if (!el) return;
      setDuration(el.duration);
      onDurationChange(el.duration);
      if (isVideo && videoRef.current && videoRef.current.videoWidth > 0) {
        const vw = videoRef.current.videoWidth;
        const vh = videoRef.current.videoHeight;
        setSourceDims((prev) =>
          prev && prev.width === vw && prev.height === vh
            ? prev
            : { width: vw, height: vh }
        );
        drawBlurBgFrame();
      }
    }, [isVideo, onDurationChange, drawBlurBgFrame]);

    const handlePlay = useCallback(() => {
      setIsPlaying(true);
      if (resumingFromFreezeRef.current) {
        resumingFromFreezeRef.current = false;
        return;
      }
      if (isFreezeHoldRef.current) return;
      if (isSinglePreviewRef.current) return;
      const el = isVideo ? videoRef.current : audioRef.current;
      scheduleDubbedAudio(el?.currentTime ?? 0);
    }, [isVideo, scheduleDubbedAudio]);

    const handlePause = useCallback(() => {
      if (isFreezeHoldRef.current) return;
      if (previewStopTimerRef.current) {
        clearTimeout(previewStopTimerRef.current);
        previewStopTimerRef.current = null;
      }
      isSinglePreviewRef.current = false;
      singlePreviewSegIdRef.current = null;
      singlePreviewHasEndFreezeRef.current = false;
      setIsPlaying(false);
      stopScheduledAudio();
    }, [stopScheduledAudio]);

    const handleEnded = useCallback(() => {
      if (freezeTimerRef.current) {
        clearTimeout(freezeTimerRef.current);
        freezeTimerRef.current = null;
      }
      if (previewStopTimerRef.current) {
        clearTimeout(previewStopTimerRef.current);
        previewStopTimerRef.current = null;
      }
      isFreezeHoldRef.current = false;
      resumingFromFreezeRef.current = false;
      isSinglePreviewRef.current = false;
      singlePreviewSegIdRef.current = null;
      singlePreviewHasEndFreezeRef.current = false;
      setFreezeZoomInfo(null);
      triggeredFreezeIdsRef.current.clear();
      setIsPlaying(false);
      stopScheduledAudio();
    }, [stopScheduledAudio]);

    const handleSeeking = useCallback(() => {
      if (isFreezeHoldRef.current || ignoreSeekResetRef.current) {
        ignoreSeekResetRef.current = false;
        return;
      }
      if (freezeTimerRef.current) {
        clearTimeout(freezeTimerRef.current);
        freezeTimerRef.current = null;
      }
      if (previewStopTimerRef.current) {
        clearTimeout(previewStopTimerRef.current);
        previewStopTimerRef.current = null;
      }
      isFreezeHoldRef.current = false;
      resumingFromFreezeRef.current = false;
      isSinglePreviewRef.current = false;
      singlePreviewSegIdRef.current = null;
      singlePreviewHasEndFreezeRef.current = false;
      setFreezeZoomInfo(null);
      triggeredFreezeIdsRef.current.clear();
      stopScheduledAudio();
    }, [stopScheduledAudio]);

    const handleSeeked = useCallback(() => {
      ignoreSeekResetRef.current = false;
      drawBlurBgFrame();
      if (isSinglePreviewRef.current || isFreezeHoldRef.current) return;
      const el = isVideo ? videoRef.current : audioRef.current;
      if (el && !el.paused) {
        scheduleDubbedAudio(el.currentTime);
      }
    }, [isVideo, scheduleDubbedAudio]);

    /* ── Play/pause toggle (also cleanly stops freeze+zoom holds) ── */
    const togglePlay = useCallback(() => {
      const el = isVideo ? videoRef.current : audioRef.current;
      if (!el) return;
      if (isPlaying || isFreezeHoldRef.current || !el.paused) {
        if (freezeTimerRef.current) {
          clearTimeout(freezeTimerRef.current);
          freezeTimerRef.current = null;
        }
        if (previewStopTimerRef.current) {
          clearTimeout(previewStopTimerRef.current);
          previewStopTimerRef.current = null;
        }
        isFreezeHoldRef.current = false;
        isSinglePreviewRef.current = false;
        singlePreviewSegIdRef.current = null;
        singlePreviewHasEndFreezeRef.current = false;
        setFreezeZoomInfo(null);
        setIsPlaying(false);
        stopScheduledAudio();
        el.pause();
      } else {
        isSinglePreviewRef.current = false;
        singlePreviewSegIdRef.current = null;
        singlePreviewHasEndFreezeRef.current = false;
        resumingFromFreezeRef.current = false;
        const ctx = audioCtxRef.current ?? new AudioContext();
        audioCtxRef.current = ctx;
        if (ctx.state === "suspended") {
          void ctx.resume();
        }
        void el.play();
      }
    }, [isVideo, isPlaying, stopScheduledAudio]);

    /* ── Progress bar click & drag scrub ── */
    const seekFromPointer = useCallback(
      (clientX: number, target: HTMLDivElement) => {
        const el = isVideo ? videoRef.current : audioRef.current;
        if (!el || !duration) return;
        const rect = target.getBoundingClientRect();
        const ratio = Math.max(0, Math.min(1, (clientX - rect.left) / rect.width));
        const newTime = ratio * duration;
        el.currentTime = newTime;
        setDisplayTime(newTime);
        onTimeUpdate(newTime);
      },
      [duration, isVideo, onTimeUpdate]
    );

    const handleProgressPointerDown = useCallback(
      (e: React.PointerEvent<HTMLDivElement>) => {
        isScrubbingRef.current = true;
        e.currentTarget.setPointerCapture(e.pointerId);
        seekFromPointer(e.clientX, e.currentTarget);
      },
      [seekFromPointer]
    );

    const handleProgressPointerMove = useCallback(
      (e: React.PointerEvent<HTMLDivElement>) => {
        if (!isScrubbingRef.current) return;
        seekFromPointer(e.clientX, e.currentTarget);
      },
      [seekFromPointer]
    );

    const handleProgressPointerUp = useCallback(
      (e: React.PointerEvent<HTMLDivElement>) => {
        if (!isScrubbingRef.current) return;
        isScrubbingRef.current = false;
        if (e.currentTarget.hasPointerCapture(e.pointerId)) {
          e.currentTarget.releasePointerCapture(e.pointerId);
        }
      },
      []
    );

    /* ── Mute toggle ── */
    const toggleMute = () => {
      setIsMuted((m) => !m);
    };

    const progressPercent = duration > 0 ? (displayTime / duration) * 100 : 0;
    const totalFreezeSeconds = freezePoints.reduce((acc, fp) => acc + fp.duration, 0);
    const totalSavedSeconds = speedUpRanges.reduce((acc, sr) => acc + sr.timeSaved, 0);
    const exportedDuration =
      timelineChunks.length > 0
        ? timelineChunks[timelineChunks.length - 1].outputEnd
        : Math.max(0.5, duration + totalFreezeSeconds - totalSavedSeconds);
    const currentExportTime =
      timelineChunks.length > 0
        ? mapSourceStartToOutputTime(timelineChunks, displayTime)
        : displayTime;
    const hasTimelineTimeDiff = totalFreezeSeconds > 0 || totalSavedSeconds > 0;

    /* ── Shared media event props ── */
    const mediaEventProps = {
      onTimeUpdate: handleTimeUpdate,
      onDurationChange: handleDurationChange,
      onPlay: handlePlay,
      onPause: handlePause,
      onEnded: handleEnded,
      onSeeking: handleSeeking,
      onSeeked: handleSeeked,
      onLoadedMetadata: handleDurationChange,
    };

    /* ── 60fps Sync Loop: check freeze+zoom BEFORE starting next segment & apply SHORT video speed-up ── */
    useEffect(() => {
      if (!isPlaying) {
        if (rafIdRef.current !== null) {
          cancelAnimationFrame(rafIdRef.current);
          rafIdRef.current = null;
        }
        prevTickTimeRef.current = -1;
        const el = isVideo ? videoRef.current : audioRef.current;
        if (el && el.playbackRate !== 1.0) el.playbackRate = 1.0;
        return;
      }

      const tick = () => {
        const el = isVideo ? videoRef.current : audioRef.current;
        if (!el) return;

        drawBlurBgFrame();
        const nowTime = el.currentTime;
        const prevTime = prevTickTimeRef.current;
        prevTickTimeRef.current = nowTime;
        lastEmittedTimeRef.current = nowTime;

        const durNow = durationRef.current;
        const pct = durNow > 0 ? Math.min(100, Math.max(0, (nowTime / durNow) * 100)) : 0;
        if (progressFillRef.current) {
          progressFillRef.current.style.width = `${pct}%`;
        }
        if (progressThumbRef.current) {
          progressThumbRef.current.style.left = `${pct}%`;
        }

        const nowMs = performance.now();
        if (nowMs - lastUiDisplaySyncMsRef.current >= 90) {
          lastUiDisplaySyncMsRef.current = nowMs;
          setDisplayTime(nowTime);
        }

        if (isVideo && !isFreezeHoldRef.current && !el.paused) {
          const speedRanges = speedUpRangesRef.current;
          const activeSpeed = speedRanges.find(
            (sr) => nowTime >= sr.startTime && nowTime < sr.endTime
          );
          const targetRate = activeSpeed ? activeSpeed.speedFactor : 1.0;
          if (Math.abs(el.playbackRate - targetRate) > 0.02) {
            el.playbackRate = targetRate;
          }

          const freezes = freezePointsRef.current;
          let frozeThisTick = false;

          for (const fp of freezes) {
            if (triggeredFreezeIdsRef.current.has(fp.key)) continue;
            const crossedBetweenFrames =
              prevTime >= 0 && prevTime < fp.atTime && nowTime >= fp.atTime - 0.025;
            const insideTriggerWindow =
              nowTime >= fp.atTime - 0.025 && nowTime <= fp.atTime + 0.35;

            if (crossedBetweenFrames || insideTriggerWindow) {
              triggeredFreezeIdsRef.current.add(fp.key);
              isFreezeHoldRef.current = true;
              frozeThisTick = true;

              // Snap video cleanly onto the exact freeze frame without resetting audio
              if (Math.abs(el.currentTime - fp.atTime) > 0.03) {
                ignoreSeekResetRef.current = true;
                el.currentTime = fp.atTime;
                prevTickTimeRef.current = fp.atTime;
              }
              el.pause();

              // Lock hold duration dynamically to remaining speech if this is an end overrun freeze
              let effectiveHoldSec = fp.duration;
              const segAudioEnd = activeSegAudioEndRef.current.get(fp.segmentId);
              const ctxNow = audioCtxRef.current?.currentTime ?? 0;
              if (fp.key.endsWith("-end") && segAudioEnd && segAudioEnd > ctxNow) {
                const audioRem = segAudioEnd - ctxNow + 0.04;
                effectiveHoldSec = Math.max(
                  Math.min(fp.duration, audioRem),
                  Math.min(fp.duration + 0.5, audioRem)
                );
              }
              effectiveHoldSec = Math.max(0.25, effectiveHoldSec);
              setFreezeZoomInfo({ duration: effectiveHoldSec });

              const isFinalSingleEnd =
                isSinglePreviewRef.current &&
                singlePreviewHasEndFreezeRef.current &&
                fp.key === `${singlePreviewSegIdRef.current}-end`;

              const finishHold = () => {
                isFreezeHoldRef.current = false;
                setFreezeZoomInfo(null);
                freezeTimerRef.current = null;
                if (isFinalSingleEnd) {
                  singlePreviewHasEndFreezeRef.current = false;
                  singlePreviewSegIdRef.current = null;
                  isSinglePreviewRef.current = false;
                  setIsPlaying(false);
                  stopScheduledAudio();
                  return;
                }
                resumingFromFreezeRef.current = true;
                void (el as HTMLVideoElement).play().then(() => {
                  checkAndPlaySegmentAtTime(el.currentTime);
                });
              };

              freezeTimerRef.current = setTimeout(
                finishHold,
                effectiveHoldSec * 1000
              );
              break;
            }
          }

          if (!frozeThisTick) {
            checkAndPlaySegmentAtTime(nowTime);
          }
        } else if (!isFreezeHoldRef.current && !el.paused) {
          checkAndPlaySegmentAtTime(nowTime);
        }

        rafIdRef.current = requestAnimationFrame(tick);
      };

      rafIdRef.current = requestAnimationFrame(tick);
      return () => {
        if (rafIdRef.current !== null) {
          cancelAnimationFrame(rafIdRef.current);
          rafIdRef.current = null;
        }
      };
    }, [isPlaying, isVideo, checkAndPlaySegmentAtTime, stopScheduledAudio]);

    /* ── Stage Crop/Pan & Text Drag Handlers (unconditionally declared before early return) ── */
    const handleStagePointerDown = useCallback(
      (e: React.PointerEvent<HTMLDivElement>) => {
        if (!cropMode || !onFramingChange) return;
        e.preventDefault();
        e.currentTarget.setPointerCapture(e.pointerId);
        dragStateRef.current = {
          kind: "crop",
          startX: e.clientX,
          startY: e.clientY,
          startPanX: activeFraming.panX,
          startPanY: activeFraming.panY,
          moved: false,
        };
      },
      [cropMode, onFramingChange, activeFraming.panX, activeFraming.panY]
    );

    const handleOverlayPointerDown = useCallback(
      (e: React.PointerEvent<HTMLDivElement>, ov: PreviewTextOverlay) => {
        if (!onTextOverlaysChange) return;
        e.stopPropagation();
        e.preventDefault();
        setSelectedOverlayId(ov.id);
        setShowTextEditor(true);
        stageRef.current?.setPointerCapture?.(e.pointerId);
        dragStateRef.current = {
          kind: "text",
          id: ov.id,
          startX: e.clientX,
          startY: e.clientY,
          startXPct: ov.xPercent,
          startYPct: ov.yPercent,
        };
      },
      [onTextOverlaysChange]
    );

    const handleOverlayWidthPointerDown = useCallback(
      (e: React.PointerEvent<HTMLDivElement>, ov: PreviewTextOverlay, edge: "left" | "right") => {
        if (!onTextOverlaysChange) return;
        e.stopPropagation();
        e.preventDefault();
        stageRef.current?.setPointerCapture?.(e.pointerId);
        dragStateRef.current = {
          kind: "text-width",
          id: ov.id,
          edge,
          startX: e.clientX,
          startWidthPct: ov.boxWidthPercent ?? 94,
        };
      },
      [onTextOverlaysChange]
    );

    const handleOverlayScalePointerDown = useCallback(
      (e: React.PointerEvent<HTMLDivElement>, ov: PreviewTextOverlay) => {
        if (!onTextOverlaysChange) return;
        e.stopPropagation();
        e.preventDefault();
        stageRef.current?.setPointerCapture?.(e.pointerId);
        dragStateRef.current = {
          kind: "text-scale",
          id: ov.id,
          startY: e.clientY,
          startFontPx: ov.fontSizePx,
        };
      },
      [onTextOverlaysChange]
    );

    const handleStagePointerMove = useCallback(
      (e: React.PointerEvent<HTMLDivElement>) => {
        const drag = dragStateRef.current;
        if (!drag || !stageRef.current) return;
        const rect = stageRef.current.getBoundingClientRect();
        if (rect.width <= 0 || rect.height <= 0) return;

        if (drag.kind === "crop" && onFramingChange) {
          const dx = e.clientX - drag.startX;
          const dy = e.clientY - drag.startY;
          if (Math.abs(dx) > 2 || Math.abs(dy) > 2) drag.moved = true;

          const slackX = Math.abs(framingGeo.previewWidthPct - 100) / 2;
          const slackY = Math.abs(framingGeo.previewHeightPct - 100) / 2;

          let nextPanX = drag.startPanX;
          let nextPanY = drag.startPanY;

          if (slackX > 0.25) {
            const deltaPctX = (dx / rect.width) * 100;
            nextPanX = clamp(drag.startPanX + deltaPctX / slackX, -1, 1);
            if (Math.abs(nextPanX) < 0.04) nextPanX = 0;
          }
          if (slackY > 0.25) {
            const deltaPctY = (dy / rect.height) * 100;
            nextPanY = clamp(drag.startPanY + deltaPctY / slackY, -1, 1);
            if (Math.abs(nextPanY) < 0.04) nextPanY = 0;
          }

          onFramingChange({
            panX: Number(nextPanX.toFixed(3)),
            panY: Number(nextPanY.toFixed(3)),
          });
        } else if (drag.kind === "text" && onTextOverlaysChange) {
          const dxPct = ((e.clientX - drag.startX) / rect.width) * 100;
          const dyPct = ((e.clientY - drag.startY) / rect.height) * 100;
          let nx = clamp(drag.startXPct + dxPct, 4, 96);
          let ny = clamp(drag.startYPct + dyPct, 4, 96);
          const snapX = Math.abs(nx - 50) < 1.8;
          const snapY = Math.abs(ny - 50) < 1.8;
          if (snapX) nx = 50;
          if (snapY) ny = 50;
          setSnapLines({ xCenter: snapX, yCenter: snapY });
          onTextOverlaysChange(
            textOverlays.map((o) =>
              o.id === drag.id
                ? { ...o, xPercent: Number(nx.toFixed(2)), yPercent: Number(ny.toFixed(2)) }
                : o
            )
          );
        } else if (drag.kind === "text-width" && onTextOverlaysChange) {
          const sign = drag.edge === "right" ? 1 : -1;
          const dxPct = ((e.clientX - drag.startX) / rect.width) * 100 * 2 * sign;
          const nextW = clamp(Math.round(drag.startWidthPct + dxPct), 30, 100);
          onTextOverlaysChange(
            textOverlays.map((o) =>
              o.id === drag.id ? { ...o, boxWidthPercent: nextW } : o
            )
          );
        } else if (drag.kind === "text-scale" && onTextOverlaysChange) {
          const dy = e.clientY - drag.startY;
          const nextFont = clamp(Math.round(drag.startFontPx + dy * 0.45), 16, 150);
          onTextOverlaysChange(
            textOverlays.map((o) =>
              o.id === drag.id ? { ...o, fontSizePx: nextFont } : o
            )
          );
        }
      },
      [
        onFramingChange,
        onTextOverlaysChange,
        textOverlays,
        framingGeo.previewWidthPct,
        framingGeo.previewHeightPct,
      ]
    );

    const handleStagePointerUp = useCallback(
      (e: React.PointerEvent<HTMLDivElement>) => {
        const drag = dragStateRef.current;
        if (!drag) return;
        dragStateRef.current = null;
        setSnapLines({ xCenter: false, yCenter: false });
        if (stageRef.current?.hasPointerCapture?.(e.pointerId)) {
          stageRef.current.releasePointerCapture(e.pointerId);
        }
      },
      []
    );

    const handleStageWheel = useCallback(
      (e: React.WheelEvent<HTMLDivElement>) => {
        if (!cropMode || !onFramingChange) return;
        e.preventDefault();
        const delta = e.deltaY < 0 ? 0.1 : -0.1;
        const nextZoom = clamp(Number((activeFraming.zoom + delta).toFixed(2)), 1, 4);
        onFramingChange({ zoom: nextZoom });
      },
      [cropMode, onFramingChange, activeFraming.zoom]
    );

    /* ── No media placeholder ── */
    if (!mediaURL) {
      return (
        <div
          className="apple-card flex flex-col items-center justify-center gap-3 rounded-2xl p-8 min-h-[120px] transition-all"
        >
          <div className="w-11 h-11 rounded-2xl bg-white/[0.04] border border-white/[0.08] flex items-center justify-center shadow-[inset_0_1px_0_rgba(255,255,255,0.06)]">
            <Upload size={20} className="text-[#0A84FF]/80" />
          </div>
          <p className="text-sm text-[#8E95A5]">Upload a video or audio file to begin</p>
        </div>
      );
    }

    return (
      <div
        className="apple-card rounded-2xl p-3.5 sm:p-4 flex flex-col gap-3"
      >
        {/* ── Video Stage + Crop/Zoom/Aspect/Text Studio ── */}
        {isVideo && (
          <div className="flex flex-col gap-2.5">
            {/* Quick Studio Framing Toolbar */}
            <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
              {/* Aspect / Platform Preset Pills */}
              <div className="flex flex-wrap items-center gap-1">
                {(
                  ["original", "youtube", "yt_shorts", "ig_reel", "ig_feed"] as const
                ).map((pid) => {
                  const spec = PLATFORM_PRESETS[pid];
                  const active = activeFraming.preset === pid;
                  return (
                    <button
                      key={pid}
                      type="button"
                      onClick={() => {
                        if (!onFramingChange) return;
                        const dims = resolveTargetDimensions(pid, sourceDims, activeFraming.sourceCrop);
                        onFramingChange({
                          preset: pid,
                          targetWidth: dims.width,
                          targetHeight: dims.height,
                        });
                      }}
                      className={`apple-btn px-2 py-1 rounded-lg border text-[11px] font-medium transition-all ${
                        active
                          ? "bg-[#0A84FF]/25 border-[#0A84FF] text-white"
                          : "bg-white/[0.04] border-white/[0.08] text-[#9BA3B4] hover:text-white hover:bg-white/[0.08]"
                      }`}
                      title={spec.description}
                    >
                      {spec.shortLabel}
                    </button>
                  );
                })}
              </div>

              {/* Fit Mode + Crop + Safe Zones + Text Controls */}
              <div className="flex flex-wrap items-center gap-1.5">
                <div className="flex items-center rounded-lg bg-white/[0.04] border border-white/[0.08] p-0.5">
                  {(
                    [
                      { id: "crop-fill", label: "Fill" },
                      { id: "fit-blur", label: "Blur BG" },
                      { id: "fit-black", label: "Black" },
                    ] as Array<{ id: VideoFitMode; label: string }>
                  ).map((fm) => (
                    <button
                      key={fm.id}
                      type="button"
                      onClick={() => onFramingChange?.({ fitMode: fm.id })}
                      className={`px-2 py-0.5 rounded-md text-[10px] font-medium transition-all ${
                        activeFraming.fitMode === fm.id
                          ? "bg-[#5E5CE6]/40 text-white"
                          : "text-[#8E95A5] hover:text-white"
                      }`}
                    >
                      {fm.label}
                    </button>
                  ))}
                </div>

                {/* Zoom Slider */}
                <div className="flex items-center gap-1.5 px-2 py-1 rounded-lg bg-white/[0.04] border border-white/[0.08]">
                  <ZoomIn size={11} className="text-[#5AC8FA]" />
                  <input
                    type="range"
                    min={1}
                    max={4}
                    step={0.05}
                    value={activeFraming.zoom}
                    onChange={(e) =>
                      onFramingChange?.({ zoom: Number(e.target.value) })
                    }
                    className="w-16 sm:w-20 h-1 accent-[#0A84FF] cursor-pointer"
                    title={`Video Zoom (${activeFraming.zoom.toFixed(2)}×)`}
                  />
                  <span className="mono text-[10px] text-[#5AC8FA] w-8">
                    {activeFraming.zoom.toFixed(1)}×
                  </span>
                </div>

                <button
                  type="button"
                  onClick={() => {
                    const el = videoRef.current;
                    if (el && !el.paused) el.pause();
                    setShowSourceCropModal(true);
                  }}
                  className={`apple-btn inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border text-[11px] font-medium transition-all ${
                    framingGeo.isSourceCropped
                      ? "bg-amber-500/25 border-amber-400 text-amber-200"
                      : "bg-white/[0.04] border-white/[0.08] text-[#B0B7C6] hover:text-white"
                  }`}
                  title="Open 8-handle Source Crop Frame editor (cut black bars, watermarks, or custom aspect)"
                >
                  <Crop size={11} />
                  {framingGeo.isSourceCropped
                    ? `Cropped (${framingGeo.scW}×${framingGeo.scH})`
                    : "Crop Source"}
                </button>

                <button
                  type="button"
                  onClick={() => setCropMode((c) => !c)}
                  className={`apple-btn inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border text-[11px] font-medium transition-all ${
                    cropMode
                      ? "bg-[#5AC8FA]/25 border-[#5AC8FA] text-[#5AC8FA]"
                      : "bg-white/[0.04] border-white/[0.08] text-[#B0B7C6] hover:text-white"
                  }`}
                  title="Enable drag-to-pan & scroll-to-zoom directly inside output frame"
                >
                  <ZoomIn size={11} />
                  {cropMode ? "Pan Active" : "Pan Stage"}
                </button>

                {(activeFraming.zoom > 1.01 ||
                  Math.abs(activeFraming.panX) > 0.01 ||
                  Math.abs(activeFraming.panY) > 0.01) && (
                  <button
                    type="button"
                    onClick={() =>
                      onFramingChange?.({ zoom: 1, panX: 0, panY: 0 })
                    }
                    className="apple-btn p-1.5 rounded-lg bg-white/[0.04] border border-white/[0.08] text-[#9BA3B4] hover:text-white"
                    title="Reset Zoom & Pan"
                  >
                    <RotateCcw size={11} />
                  </button>
                )}

                <button
                  type="button"
                  onClick={() => setShowSafeZones((s) => !s)}
                  className={`apple-btn inline-flex items-center gap-1 px-2 py-1 rounded-lg border text-[11px] font-medium transition-all ${
                    showSafeZones
                      ? "bg-emerald-500/20 border-emerald-400/60 text-emerald-200"
                      : "bg-white/[0.04] border-white/[0.08] text-[#8E95A5] hover:text-white"
                  }`}
                  title="Show YouTube Shorts / Instagram Reels UI safe zones"
                >
                  <Shield size={11} />
                  Safe Zone
                </button>

                <button
                  type="button"
                  onClick={() => {
                    const next = !showTextEditor;
                    setShowTextEditor(next);
                    if (next && textOverlays.length === 0 && onTextOverlaysChange) {
                      const starter = createDefaultTextOverlay({
                        text: "Your Title Here",
                        yPercent: 20,
                      });
                      onTextOverlaysChange([starter]);
                      setSelectedOverlayId(starter.id);
                    } else if (next && !selectedOverlayId && textOverlays[0]) {
                      setSelectedOverlayId(textOverlays[0].id);
                    }
                  }}
                  className={`apple-btn inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border text-[11px] font-semibold transition-all ${
                    showTextEditor || textOverlays.length > 0
                      ? "bg-[#5E5CE6]/25 border-[#818CF8] text-white"
                      : "bg-white/[0.04] border-white/[0.08] text-[#B0B7C6] hover:text-white"
                  }`}
                  title="Add & edit burned-in text overlays on preview"
                >
                  <Type size={11} />
                  Text{textOverlays.length > 0 ? ` (${textOverlays.length})` : ""}
                </button>
              </div>
            </div>

            {/* Stage Outer Backdrop */}
            <div className="relative w-full rounded-xl bg-[#050608] border border-white/[0.06] py-2 px-2 flex items-center justify-center">
              <div
                ref={stageRef}
                onPointerDown={handleStagePointerDown}
                onPointerMove={handleStagePointerMove}
                onPointerUp={handleStagePointerUp}
                onPointerCancel={handleStagePointerUp}
                onWheel={handleStageWheel}
                onDoubleClick={() => {
                  if (cropMode && onFramingChange) {
                    onFramingChange({ zoom: 1, panX: 0, panY: 0 });
                  }
                }}
                onClick={() => {
                  if (dragStateRef.current) return;
                  if (!cropMode) togglePlay();
                }}
                className={`relative bg-black overflow-hidden rounded-lg border border-white/[0.12] shadow-[0_12px_36px_rgba(0,0,0,0.75)] select-none ${
                  cropMode ? "cursor-grab active:cursor-grabbing ring-1 ring-amber-400/60" : "cursor-pointer"
                }`}
                style={
                  framingGeo.dstH > framingGeo.dstW
                    ? {
                        aspectRatio: `${framingGeo.dstW} / ${framingGeo.dstH}`,
                        height: largeVideo ? "440px" : "260px",
                        width: "auto",
                        maxWidth: "100%",
                      }
                    : {
                        aspectRatio: `${framingGeo.dstW} / ${framingGeo.dstH}`,
                        width: "100%",
                        maxWidth: largeVideo ? "780px" : "460px",
                      }
                }
              >
                {/* Fit-Blur Canvas Background */}
                {activeFraming.fitMode === "fit-blur" && (
                  <canvas
                    ref={blurCanvasRef}
                    width={160}
                    height={90}
                    className="absolute inset-0 w-full h-full object-cover blur-xl brightness-75 scale-110 pointer-events-none"
                  />
                )}

                {/* Positioned & Scaled Video Layer */}
                <div
                  className="absolute pointer-events-none"
                  style={{
                    left: `${framingGeo.previewCenterLeftPct}%`,
                    top: `${framingGeo.previewCenterTopPct}%`,
                    width: `${framingGeo.previewWidthPct}%`,
                    height: `${framingGeo.previewHeightPct}%`,
                    transform: `translate(-50%, -50%) scale(${freezeZoomInfo ? 1.08 : 1})`,
                    transition: freezeZoomInfo
                      ? `transform ${freezeZoomInfo.duration}s cubic-bezier(0.22, 1, 0.36, 1)`
                      : "transform 0.25s cubic-bezier(0.22, 1, 0.36, 1)",
                  }}
                >
                  <div className="relative w-full h-full overflow-hidden">
                    <video
                      ref={videoRef}
                      src={mediaURL}
                      className={
                        framingGeo.isSourceCropped
                          ? "block"
                          : "w-full h-full object-fill block"
                      }
                      style={
                        framingGeo.isSourceCropped
                          ? {
                              position: "absolute",
                              width: `${(1 / framingGeo.sourceCropRect.w) * 100}%`,
                              height: `${(1 / framingGeo.sourceCropRect.h) * 100}%`,
                              left: `${-(framingGeo.sourceCropRect.x / framingGeo.sourceCropRect.w) * 100}%`,
                              top: `${-(framingGeo.sourceCropRect.y / framingGeo.sourceCropRect.h) * 100}%`,
                              maxWidth: "none",
                              objectFit: "fill",
                            }
                          : undefined
                      }
                      {...mediaEventProps}
                    />
                  </div>
                </div>

                {/* Live Interactive Text Overlays */}
                {textOverlays.map((ov) => {
                  if (!ov.visible || !ov.text.trim()) return null;
                  const activeClock = hasTimelineTimeDiff
                    ? currentExportTime
                    : displayTime;
                  const inTimeWindow =
                    ov.endTime === null ||
                    (activeClock >= ov.startTime && activeClock <= ov.endTime);
                  const isSel = selectedOverlayId === ov.id && showTextEditor;
                  if (!inTimeWindow && !isSel) return null;

                  const showEditChrome = isSel && !cleanPreview && !isPlaying;
                  const scaledFont = Math.max(8, ov.fontSizePx * overlayScale);
                  const bgMode = resolveTextBgMode(ov);
                  const padX =
                    bgMode === "none"
                      ? scaledFont * 0.14
                      : scaledFont * (ov.paddingXScale ?? 0.48);
                  const padY =
                    bgMode === "none"
                      ? scaledFont * 0.08
                      : scaledFont * (ov.paddingYScale ?? 0.24);
                  const radiusScale =
                    ov.borderRadiusScale ?? (bgMode === "banner" ? 0 : 0.28);
                  const radiusPx =
                    radiusScale >= 0.95 ? 9999 : scaledFont * radiusScale * 1.6;
                  const boxWidthPct = Math.max(
                    25,
                    Math.min(100, ov.boxWidthPercent ?? 94)
                  );
                  const strokeScaled = Math.max(0, ov.strokeWidth * overlayScale);
                  const effectiveAlpha =
                    bgMode === "none" ? 0 : Math.max(0.05, ov.backgroundOpacity);

                  return (
                    <div
                      key={ov.id}
                      onPointerDown={(e) => handleOverlayPointerDown(e, ov)}
                      onClick={(e) => {
                        e.stopPropagation();
                        setSelectedOverlayId(ov.id);
                        setShowTextEditor(true);
                      }}
                      className={`group absolute z-20 cursor-move whitespace-pre-wrap break-words ${
                        showEditChrome
                          ? "outline outline-1 outline-dashed outline-white/75"
                          : ""
                      } ${!inTimeWindow && isSel ? "opacity-55" : ""}`}
                      style={{
                        left: `${ov.xPercent}%`,
                        top: `${ov.yPercent}%`,
                        transform: "translate(-50%, -50%)",
                        width: bgMode === "banner" ? `${boxWidthPct}%` : "max-content",
                        maxWidth: `${boxWidthPct}%`,
                        fontSize: `${scaledFont}px`,
                        lineHeight: ov.lineHeight ?? 1.18,
                        fontFamily: resolveFontFamily(ov),
                        fontWeight: ov.fontWeight,
                        textAlign: ov.textAlign,
                        color: ov.color,
                        padding: `${padY}px ${padX}px`,
                        borderRadius: `${radiusPx}px`,
                        backgroundColor:
                          effectiveAlpha > 0.01
                            ? hexToRgba(ov.backgroundColor, effectiveAlpha)
                            : "transparent",
                        WebkitTextStroke:
                          strokeScaled > 0
                            ? `${strokeScaled * 1.6}px ${ov.strokeColor}`
                            : undefined,
                        paintOrder: "stroke fill",
                        textShadow: ov.shadow
                          ? `0px ${Math.max(1, scaledFont * 0.06)}px ${Math.max(2, scaledFont * 0.18)}px rgba(0,0,0,0.8)`
                          : undefined,
                      }}
                      title="Drag to move · Click to edit"
                    >
                      {ov.text}

                      {/* Minimal Editorial Resize Handles (Hidden during playback & Clean View) */}
                      {showEditChrome && (
                        <>
                          <div
                            onPointerDown={(e) =>
                              handleOverlayWidthPointerDown(e, ov, "left")
                            }
                            className="absolute -left-1.5 top-1/2 -translate-y-1/2 w-1.5 h-5 rounded-full bg-white shadow border border-black/40 cursor-ew-resize"
                            title="Drag to resize box width"
                          />
                          <div
                            onPointerDown={(e) =>
                              handleOverlayWidthPointerDown(e, ov, "right")
                            }
                            className="absolute -right-1.5 top-1/2 -translate-y-1/2 w-1.5 h-5 rounded-full bg-white shadow border border-black/40 cursor-ew-resize"
                            title="Drag to resize box width"
                          />
                          <div
                            onPointerDown={(e) => handleOverlayScalePointerDown(e, ov)}
                            className="absolute -bottom-1.5 -right-1.5 w-3 h-3 rounded-full bg-white shadow border border-[#0A84FF] cursor-nwse-resize"
                            title="Drag to scale text size"
                          />
                        </>
                      )}
                    </div>
                  );
                })}

                {/* Drag Center Snap Crosshairs */}
                {snapLines.xCenter && (
                  <div className="absolute inset-y-0 left-1/2 w-px bg-[#5AC8FA]/90 pointer-events-none z-30" />
                )}
                {snapLines.yCenter && (
                  <div className="absolute inset-x-0 top-1/2 h-px bg-[#5AC8FA]/90 pointer-events-none z-30" />
                )}

                {/* Safe-Zone Guide Overlay (Non-Exported Visual Aid) */}
                {showSafeZones && (
                  <div className="absolute inset-0 pointer-events-none z-25">
                    {framingGeo.dstH > framingGeo.dstW ? (
                      <>
                        {/* Top status/title header bar */}
                        <div className="absolute inset-x-0 top-0 h-[12%] bg-red-500/15 border-b border-dashed border-red-400/50 flex items-center justify-center text-[9px] text-red-200/80 font-medium">
                          UI Top Bar Zone
                        </div>
                        {/* Right-side action buttons (Like / Comment / Share) */}
                        <div className="absolute right-0 bottom-[18%] w-[16%] h-[42%] bg-red-500/15 border-l border-t border-b border-dashed border-red-400/50 flex items-center justify-center text-[8px] text-red-200/80 text-center px-0.5">
                          Like / Share
                        </div>
                        {/* Bottom caption & channel bar */}
                        <div className="absolute inset-x-0 bottom-0 h-[18%] bg-red-500/15 border-t border-dashed border-red-400/50 flex items-center justify-center text-[9px] text-red-200/80 font-medium">
                          Caption &amp; Channel Info Safe Margin
                        </div>
                      </>
                    ) : (
                      <div className="absolute inset-[5%] border border-dashed border-emerald-400/55 rounded flex items-end justify-center pb-1">
                        <span className="text-[9px] text-emerald-200/80 bg-black/50 px-1.5 rounded">
                          YouTube 16:9 Action/Title Safe Area (90%)
                        </span>
                      </div>
                    )}
                  </div>
                )}

                {/* Crop Mode Hint Pill */}
                {cropMode && (
                  <div className="absolute top-2 left-2 z-30 px-2 py-0.5 rounded-full bg-amber-500/85 text-black text-[10px] font-semibold pointer-events-none">
                    Drag to Pan · Scroll to Zoom · Double-Click Reset
                  </div>
                )}

                {/* Target Resolution Badge */}
                <div className="absolute bottom-2 left-2 z-30 px-2 py-0.5 rounded-md bg-black/65 backdrop-blur-md text-[10px] mono text-[#C8CDD8] border border-white/10 pointer-events-none">
                  {framingGeo.dstW}×{framingGeo.dstH}
                </div>

                {/* Expand/Compact Video Toggle */}
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    setLargeVideo((v) => !v);
                  }}
                  className="apple-btn absolute bottom-2 right-2 z-30 p-2 rounded-full bg-black/60 backdrop-blur-md hover:bg-black/80 text-[#E5E7EB] hover:text-white border border-white/15"
                  title={largeVideo ? "Compact preview" : "Large preview"}
                >
                  {largeVideo ? <Minimize2 size={14} /> : <Maximize2 size={14} />}
                </button>
              </div>
            </div>

            {/* Expandable Text Overlay Inspector */}
            {showTextEditor && onTextOverlaysChange && (
              <TextOverlayInspector
                overlays={textOverlays}
                selectedId={selectedOverlayId}
                currentTime={hasTimelineTimeDiff ? currentExportTime : displayTime}
                duration={hasTimelineTimeDiff ? exportedDuration : duration}
                segments={segments}
                cleanPreview={cleanPreview}
                onToggleCleanPreview={() => setCleanPreview((c) => !c)}
                onSelect={setSelectedOverlayId}
                onChange={onTextOverlaysChange}
                onClose={() => setShowTextEditor(false)}
              />
            )}

            <SourceCropModal
              isOpen={showSourceCropModal}
              mediaURL={mediaURL}
              sourceDims={sourceDims}
              targetDims={{ width: framingGeo.dstW, height: framingGeo.dstH }}
              initialCrop={activeFraming.sourceCrop}
              initialAspectLock={activeFraming.cropAspectLock}
              initialTime={displayTime}
              onApply={(nextCrop, nextLock) => {
                const dims = resolveTargetDimensions(
                  activeFraming.preset,
                  sourceDims,
                  nextCrop
                );
                onFramingChange?.({
                  sourceCrop: nextCrop,
                  cropAspectLock: nextLock,
                  targetWidth: dims.width,
                  targetHeight: dims.height,
                });
              }}
              onClose={() => setShowSourceCropModal(false)}
            />
          </div>
        )}

        {/* ── Hidden audio element (always rendered when audio) ── */}
        {!isVideo && (
          <audio
            ref={audioRef}
            src={mediaURL}
            className="hidden"
            {...mediaEventProps}
          />
        )}

        {/* ── Audio controls bar (shown for audio, and also for video) ── */}
        <div className="flex flex-wrap items-center gap-2.5">
          {/* Play/Pause */}
          <button
            onClick={togglePlay}
            className="apple-btn flex-shrink-0 w-8 h-8 rounded-full flex items-center justify-center
                       bg-gradient-to-b from-[#2E94FF] to-[#0A84FF] text-white
                       shadow-[0_2px_10px_rgba(10,132,255,0.4),inset_0_1px_0_rgba(255,255,255,0.25)]
                       hover:brightness-110"
          >
            {isPlaying ? <Pause size={13} /> : <Play size={13} className="ml-0.5" />}
          </button>

          {/* Time (shows both raw and Freeze+Zoom / Speed-Up exported duration) */}
          <span className="mono text-[11px] text-[#9BA3B4] shrink-0">
            {hasTimelineTimeDiff ? (
              <>
                {formatTime(currentExportTime)} /{" "}
                <span className="text-[#5AC8FA] font-medium">
                  {formatTime(exportedDuration)}
                </span>{" "}
                <span className="text-[#5AC8FA]/80 text-[10px]">
                  ({totalFreezeSeconds > 0 ? `+${totalFreezeSeconds.toFixed(1)}s` : ""}
                  {totalFreezeSeconds > 0 && totalSavedSeconds > 0 ? " " : ""}
                  {totalSavedSeconds > 0 ? `-${totalSavedSeconds.toFixed(1)}s` : ""})
                </span>
              </>
            ) : (
              <>
                {formatTime(displayTime)} / {formatTime(duration)}
              </>
            )}
          </span>

          {/* Progress bar (click or drag to scrub) */}
          <div
            className="group flex-1 min-w-[140px] h-2.5 rounded-full cursor-pointer relative flex items-center select-none touch-none bg-white/[0.08]"
            onPointerDown={handleProgressPointerDown}
            onPointerMove={handleProgressPointerMove}
            onPointerUp={handleProgressPointerUp}
            onPointerCancel={handleProgressPointerUp}
          >
            <div
              ref={progressFillRef}
              className="absolute left-0 top-0 h-full rounded-full transition-none pointer-events-none"
              style={{
                width: `${progressPercent}%`,
                background: "linear-gradient(90deg, #0A84FF, #5AC8FA)",
              }}
            />
            <div
              ref={progressThumbRef}
              className="absolute w-3.5 h-3.5 group-hover:scale-125 rounded-full bg-white shadow-[0_1px_6px_rgba(0,0,0,0.6)] pointer-events-none -translate-x-1/2 transition-transform duration-150"
              style={{ left: `${progressPercent}%` }}
            />
          </div>

          {/* Add Freeze+Zoom at current video preview timestamp */}
          {isVideo && onAddFreezeAtTime && segments.length > 0 && (
            <div className="flex items-center gap-1 shrink-0">
              <input
                type="number"
                min={0.2}
                max={30}
                step={0.5}
                value={timelineFreezeSec}
                onChange={(e) => setTimelineFreezeSec(e.target.value)}
                className="w-12 bg-white/[0.05] border border-white/[0.1] rounded-lg px-1.5 py-1 text-[11px] mono text-[#F5F5F7] outline-none focus:border-[#0A84FF]"
                title="Freeze duration (seconds)"
              />
              <button
                onClick={() => {
                  const dur = Math.max(0.2, Number(timelineFreezeSec) || 2);
                  onAddFreezeAtTime(displayTime, dur);
                }}
                className="apple-btn px-2.5 py-1 rounded-full text-[11px] font-medium bg-[#5AC8FA]/15 hover:bg-[#5AC8FA]/25 text-[#5AC8FA] border border-[#5AC8FA]/30 whitespace-nowrap"
                title={`Add Freeze+Zoom at ${formatTime(displayTime)}`}
              >
                ⏸ +Freeze ({formatTime(displayTime)})
              </button>
            </div>
          )}

          {/* Mute */}
          <button
            onClick={toggleMute}
            className="apple-btn p-1.5 rounded-lg text-[#8E95A5] hover:text-white hover:bg-white/[0.06]"
            title={isMuted ? "Unmute" : "Mute"}
          >
            {isMuted ? <VolumeX size={14} /> : <Volume2 size={14} />}
          </button>
        </div>

        {/* ── Volume mixer ── */}
        <div className="flex flex-col gap-2 pt-0.5">
          <div className="flex flex-wrap sm:flex-nowrap items-center gap-2">
            <span className="text-[11px] text-[#8E95A5] shrink-0 sm:w-28">
              Original Audio
              {bgAudioConfig?.enabled && (
                <span className="ml-1 text-[9px] text-amber-400/90">(Keep 0% w/ UVR)</span>
              )}
            </span>
            <input
              type="range"
              min={0}
              max={1}
              step={0.01}
              value={originalVolume}
              onChange={(e) => onOriginalVolumeChange(Number(e.target.value))}
              className="flex-1 h-1 accent-[#0A84FF] cursor-pointer"
            />
            <span className="mono text-[11px] text-[#8E95A5] w-9 text-right">
              {Math.round(originalVolume * 100)}%
            </span>
          </div>

          {bgAudioConfig && onBgConfigChange && (
            <div className="rounded-xl bg-[#5E5CE6]/[0.08] border border-[#5E5CE6]/30 px-3 py-2 flex flex-col gap-2">
              <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
                <div className="flex items-center gap-2 min-w-0">
                  <button
                    type="button"
                    onClick={() => onBgConfigChange({ enabled: !bgAudioConfig.enabled })}
                    className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-semibold border transition-all ${bgAudioConfig.enabled
                      ? "bg-[#5E5CE6]/30 text-[#C4B5FD] border-[#818CF8]/60"
                      : "bg-white/[0.04] text-[#8E95A5] border-white/[0.1]"
                      }`}
                  >
                    <Music2 size={10} />
                    UVR BG: {bgAudioConfig.enabled ? "ON" : "OFF"}
                  </button>
                  <span className="text-[#C4B5FD] truncate max-w-[160px]" title={bgAudioConfig.fileName}>
                    {bgAudioConfig.fileName}
                  </span>
                  <span
                    className={`px-1.5 py-0.5 rounded text-[10px] font-mono ${bgAudioConfig.syncConfidence >= 0.55
                      ? "bg-emerald-950/70 text-emerald-300 border border-emerald-600/40"
                      : "bg-amber-950/70 text-amber-300 border border-amber-600/40"
                      }`}
                    title="Acoustic cross-correlation match confidence between UVR background & original media"
                  >
                    Match {Math.round(bgAudioConfig.syncConfidence * 100)}% ·{" "}
                    {bgAudioConfig.syncOffsetSec >= 0 ? "+" : ""}
                    {Math.round(bgAudioConfig.syncOffsetSec * 1000)}ms
                  </span>
                </div>

                <div className="flex items-center gap-1.5 shrink-0">
                  <label className="text-[10px] text-[#8E95A5] flex items-center gap-1">
                    Offset (s)
                    <input
                      type="number"
                      step={0.005}
                      min={-5}
                      max={5}
                      value={bgAudioConfig.syncOffsetSec}
                      onChange={(e) =>
                        onBgConfigChange({
                          syncOffsetSec: Number(e.target.value) || 0,
                        })
                      }
                      className="w-16 bg-black/30 border border-white/[0.12] rounded px-1.5 py-0.5 text-[10px] mono text-[#F5F5F7] outline-none focus:border-[#818CF8]"
                    />
                  </label>
                  {onBgAutoAlign && (
                    <button
                      type="button"
                      onClick={onBgAutoAlign}
                      className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-[#5E5CE6]/25 hover:bg-[#5E5CE6]/40 text-[#E0E7FF] border border-[#818CF8]/40 text-[10px] font-medium transition-colors"
                      title="Re-run acoustic waveform alignment against original track"
                    >
                      <RefreshCw size={10} />
                      Re-Match
                    </button>
                  )}
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                <div className="flex items-center gap-2">
                  <span className="text-[10px] text-[#B0B7C6] w-24 shrink-0">Music &amp; SFX</span>
                  <input
                    type="range"
                    min={0}
                    max={1.4}
                    step={0.02}
                    value={bgAudioConfig.volume}
                    onChange={(e) => onBgConfigChange({ volume: Number(e.target.value) })}
                    className="flex-1 h-1 accent-[#818CF8] cursor-pointer"
                  />
                  <span className="mono text-[10px] text-[#C4B5FD] w-8 text-right">
                    {Math.round(bgAudioConfig.volume * 100)}%
                  </span>
                </div>

                <div className="flex items-center gap-2">
                  <span className="text-[10px] text-[#B0B7C6] w-24 shrink-0" title="Automatic volume dip while Hindi narration speaks">
                    Under Voice
                  </span>
                  <input
                    type="range"
                    min={0}
                    max={1.0}
                    step={0.02}
                    value={bgAudioConfig.duckVolume}
                    onChange={(e) => onBgConfigChange({ duckVolume: Number(e.target.value) })}
                    className="flex-1 h-1 accent-[#30D158] cursor-pointer"
                  />
                  <span className="mono text-[10px] text-emerald-300 w-8 text-right">
                    {Math.round(bgAudioConfig.duckVolume * 100)}%
                  </span>
                </div>
              </div>
            </div>
          )}
        </div>
      </div>
    );
  }
);

MediaPreview.displayName = "MediaPreview";
export default MediaPreview;
