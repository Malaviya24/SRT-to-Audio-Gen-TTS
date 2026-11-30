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
import { Play, Pause, Volume2, VolumeX, Upload, Maximize2, Minimize2, Music2, RefreshCw } from "lucide-react";
import { BackgroundAudioConfig, DubbingSegment } from "@/types/dubbing";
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
    }, [isVideo, onDurationChange]);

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
        {/* ── Video element ── */}
        {isVideo && (
          <div
            className={`relative w-full mx-auto rounded-xl bg-black overflow-hidden border border-white/[0.08] shadow-[0_12px_36px_rgba(0,0,0,0.6)] transition-all duration-300 ${largeVideo ? "max-w-4xl max-h-[460px]" : "max-w-xl max-h-56"
              }`}
          >
            <video
              ref={videoRef}
              src={mediaURL}
              onClick={togglePlay}
              className={`w-full object-contain cursor-pointer ${largeVideo ? "max-h-[460px]" : "max-h-56"
                }`}
              style={{
                aspectRatio: "16/9",
                transform: freezeZoomInfo ? "scale(1.08)" : "scale(1)",
                transition: freezeZoomInfo
                  ? `transform ${freezeZoomInfo.duration}s cubic-bezier(0.22, 1, 0.36, 1)`
                  : "transform 0.3s cubic-bezier(0.22, 1, 0.36, 1)",
              }}
              {...mediaEventProps}
            />
            <button
              onClick={() => setLargeVideo((v) => !v)}
              className="apple-btn absolute bottom-2.5 right-2.5 p-2 rounded-full bg-black/60 backdrop-blur-md hover:bg-black/80 text-[#E5E7EB] hover:text-white border border-white/15"
              title={largeVideo ? "Compact video size" : "Large video size"}
            >
              {largeVideo ? <Minimize2 size={14} /> : <Maximize2 size={14} />}
            </button>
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
