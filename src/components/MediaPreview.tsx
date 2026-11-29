"use client";
import React, {
  useRef,
  useEffect,
  useCallback,
  useState,
  useImperativeHandle,
  forwardRef,
} from "react";
import { Play, Pause, Volume2, VolumeX, Upload, Maximize2, Minimize2 } from "lucide-react";
import { DubbingSegment } from "@/types/dubbing";
import {
  getFreezePoints,
  getSpeedUpRanges,
  computeShortSpeedFactor,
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
}

export interface MediaPreviewHandle {
  play: () => void;
  pause: () => void;
  getCurrentTime: () => number;
  previewSegment: (seg: DubbingSegment, overrideBuffer?: AudioBuffer) => void;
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
    },
    ref
  ) => {
    const videoRef = useRef<HTMLVideoElement>(null);
    const audioRef = useRef<HTMLAudioElement>(null);
    const audioCtxRef = useRef<AudioContext | null>(null);
    const scheduledSourcesRef = useRef<AudioBufferSourceNode[]>([]);
    const [isPlaying, setIsPlaying] = useState(false);
    const [displayTime, setDisplayTime] = useState(0);
    const [duration, setDuration] = useState(0);
    const [isMuted, setIsMuted] = useState(false);
    const [largeVideo, setLargeVideo] = useState(true);
    const [timelineFreezeSec, setTimelineFreezeSec] = useState("2.0");
    const isScrubbingRef = useRef(false);
    const lastEmittedTimeRef = useRef<number>(0);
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

    /* ── Stop all scheduled dubbed AudioBufferSourceNodes ── */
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
    }, []);

    /* ── Just-in-time dubbed segment playback locked to mediaTime ── */
    const checkAndPlaySegmentAtTime = useCallback(
      (mediaTime: number) => {
        if (isSinglePreviewRef.current || isFreezeHoldRef.current) return;

        const ctx = audioCtxRef.current ?? new AudioContext();
        audioCtxRef.current = ctx;
        if (ctx.state === "suspended") {
          void ctx.resume();
        }

        const sorted = [...segments].sort((a, b) => a.startTime - b.startTime);
        for (let i = 0; i < sorted.length; i++) {
          const seg = sorted[i];
          if (!seg.audioBuffer) continue;
          if (playedSegIdsRef.current.has(seg.id)) continue;

          const segDur = seg.audioDuration ?? seg.audioBuffer.duration;
          const activeEnd = Math.max(seg.endTime, seg.startTime + segDur);
          const nextSeg = sorted[i + 1];
          // Don't start nextSeg while an earlier segment is still speaking its audio
          const prevStillSpeaking = sorted
            .slice(0, i)
            .some((prev) => (activeSegAudioEndRef.current.get(prev.id) ?? 0) > ctx.currentTime + 0.02);
          if (prevStillSpeaking) continue;

          if (mediaTime >= seg.startTime - 0.03 && mediaTime < activeEnd) {
            // Also don't trigger a segment if there is an un-triggered freeze right at/before mediaTime
            const hasPendingFreezeBefore = getFreezePoints(segments).some(
              (fp) =>
                !triggeredFreezeIdsRef.current.has(fp.key) &&
                fp.atTime <= mediaTime + 0.02 &&
                fp.atTime >= seg.startTime - 0.1 &&
                fp.segmentId !== seg.id
            );
            if (hasPendingFreezeBefore) continue;

            playedSegIdsRef.current.add(seg.id);
            const offsetInBuffer = Math.max(0, mediaTime - seg.startTime);
            if (offsetInBuffer >= seg.audioBuffer.duration - 0.05) continue;

            const remainingPlaySec = seg.audioBuffer.duration - offsetInBuffer;
            const source = ctx.createBufferSource();
            source.buffer = seg.audioBuffer;
            source.connect(ctx.destination);
            source.start(ctx.currentTime, offsetInBuffer);
            activeSegAudioEndRef.current.set(seg.id, ctx.currentTime + remainingPlaySec);
            source.onended = () => {
              activeSegAudioEndRef.current.delete(seg.id);
            };
            scheduledSourcesRef.current.push(source);
            void nextSeg;
          }
        }
      },
      [segments]
    );

    const scheduleDubbedAudio = useCallback(
      (mediaTime: number) => {
        stopScheduledAudio();
        playedSegIdsRef.current.clear();
        checkAndPlaySegmentAtTime(mediaTime);
      },
      [stopScheduledAudio, checkAndPlaySegmentAtTime]
    );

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

        if (el) {
          ignoreSeekResetRef.current = true;
          el.currentTime = seg.startTime;
          const previewSpeed =
            seg.shortSpeedUp && seg.syncStatus === "short"
              ? computeShortSpeedFactor(seg)
              : 1.0;
          el.playbackRate = previewSpeed;
          setDisplayTime(seg.startTime);
          onTimeUpdate(seg.startTime);
        }

        if (buf) {
          const source = ctx.createBufferSource();
          source.buffer = buf;
          source.connect(ctx.destination);
          source.start(ctx.currentTime);
          activeSegAudioEndRef.current.set(seg.id, ctx.currentTime + buf.duration);
          source.onended = () => {
            activeSegAudioEndRef.current.delete(seg.id);
          };
          scheduledSourcesRef.current.push(source);
        }

        if (!el) return;

        void el.play();

        if (!hasEndFreeze) {
          const segDur = Math.max(0.2, seg.endTime - seg.startTime);
          const previewSpeed =
            seg.shortSpeedUp && seg.syncStatus === "short"
              ? computeShortSpeedFactor(seg)
              : 1.0;
          const compressedSegDur = segDur / previewSpeed;
          const bufDur = buf?.duration ?? compressedSegDur;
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
      setDisplayTime(el.currentTime);
      onTimeUpdate(el.currentTime);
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
    const freezePoints = getFreezePoints(segments);
    const speedUpRanges = getSpeedUpRanges(segments);
    const totalFreezeSeconds = freezePoints.reduce((acc, fp) => acc + fp.duration, 0);
    const totalSavedSeconds = speedUpRanges.reduce((acc, sr) => acc + sr.timeSaved, 0);
    const exportedDuration = Math.max(0.5, duration + totalFreezeSeconds - totalSavedSeconds);
    const passedFreezeSeconds = freezePoints
      .filter((fp) => fp.atTime < displayTime - 0.05)
      .reduce((acc, fp) => acc + fp.duration, 0);
    const passedSavedSeconds = speedUpRanges.reduce((acc, sr) => {
      if (displayTime >= sr.endTime) return acc + sr.timeSaved;
      if (displayTime > sr.startTime) {
        const frac = (displayTime - sr.startTime) / Math.max(0.1, sr.endTime - sr.startTime);
        return acc + sr.timeSaved * frac;
      }
      return acc;
    }, 0);
    const currentExportTime = Math.max(0, displayTime + passedFreezeSeconds - passedSavedSeconds);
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
        const el = isVideo ? videoRef.current : audioRef.current;
        if (el && el.playbackRate !== 1.0) el.playbackRate = 1.0;
        return;
      }

      const tick = () => {
        const el = isVideo ? videoRef.current : audioRef.current;
        if (!el) return;

        const nowTime = el.currentTime;
        lastEmittedTimeRef.current = nowTime;
        setDisplayTime(nowTime);

        if (isVideo && !isFreezeHoldRef.current && !el.paused) {
          const speedRanges = getSpeedUpRanges(segmentsRef.current);
          const activeSpeed = speedRanges.find(
            (sr) => nowTime >= sr.startTime && nowTime < sr.endTime - 0.03
          );
          const targetRate = activeSpeed ? activeSpeed.speedFactor : 1.0;
          if (Math.abs(el.playbackRate - targetRate) > 0.02) {
            el.playbackRate = targetRate;
          }

          const freezePoints = getFreezePoints(segmentsRef.current);
          let frozeThisTick = false;

          for (const fp of freezePoints) {
            if (triggeredFreezeIdsRef.current.has(fp.key)) continue;
            if (nowTime >= fp.atTime - 0.025 && nowTime <= fp.atTime + 0.5) {
              triggeredFreezeIdsRef.current.add(fp.key);
              isFreezeHoldRef.current = true;
              frozeThisTick = true;

              // Snap video cleanly onto the exact freeze frame without resetting audio
              if (Math.abs(el.currentTime - fp.atTime) > 0.03) {
                ignoreSeekResetRef.current = true;
                el.currentTime = fp.atTime;
              }
              el.pause();
              setFreezeZoomInfo({ duration: fp.duration });

              const isFinalSingleEnd =
                isSinglePreviewRef.current &&
                singlePreviewHasEndFreezeRef.current &&
                fp.key === `${singlePreviewSegIdRef.current}-end`;

              // Wait at least fp.duration, and if this is an end freeze right before
              // the next segment, wait until that segment's audio finishes (max +0.5s grace)
              const startWait = () => {
                const segAudioEnd = activeSegAudioEndRef.current.get(fp.segmentId);
                const ctxNow = audioCtxRef.current?.currentTime ?? 0;
                const extraMs =
                  fp.key.endsWith("-end") && segAudioEnd && segAudioEnd > ctxNow
                    ? Math.min(500, Math.ceil((segAudioEnd - ctxNow) * 1000))
                    : 0;

                if (extraMs > 20) {
                  freezeTimerRef.current = setTimeout(finishHold, extraMs);
                } else {
                  finishHold();
                }
              };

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

              freezeTimerRef.current = setTimeout(startWait, fp.duration * 1000);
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
            className={`relative w-full mx-auto rounded-xl bg-black overflow-hidden border border-white/[0.08] shadow-[0_12px_36px_rgba(0,0,0,0.6)] transition-all duration-300 ${
              largeVideo ? "max-w-4xl max-h-[460px]" : "max-w-xl max-h-56"
            }`}
          >
            <video
              ref={videoRef}
              src={mediaURL}
              onClick={togglePlay}
              className={`w-full object-contain cursor-pointer ${
                largeVideo ? "max-h-[460px]" : "max-h-56"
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
              className="absolute left-0 top-0 h-full rounded-full transition-none pointer-events-none"
              style={{
                width: `${progressPercent}%`,
                background: "linear-gradient(90deg, #0A84FF, #5AC8FA)",
              }}
            />
            <div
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
        <div className="flex flex-wrap sm:flex-nowrap items-center gap-2 pt-0.5">
          <span className="text-[11px] text-[#8E95A5] shrink-0 sm:w-24">Original Audio</span>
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
      </div>
    );
  }
);

MediaPreview.displayName = "MediaPreview";
export default MediaPreview;
