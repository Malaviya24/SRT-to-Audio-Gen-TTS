"use client";

import React, { useState, useEffect, useCallback, useRef } from "react";

// Components
import TopBar from "@/components/TopBar";
import MediaPreview, { type MediaPreviewHandle } from "@/components/MediaPreview";
import WaveformTimeline from "@/components/WaveformTimeline";
import SearchAndStatusBar from "@/components/SearchAndStatusBar";
import SegmentList from "@/components/SegmentList";
import ModelDownloadModal, { type ModelDownloadStats } from "@/components/ModelDownloadModal";
import VoiceSamplesModal, { DEFAULT_SAMPLE_TEXT, VOICE_PRESETS } from "@/components/VoiceSamplesModal";
import ExportProgressModal from "@/components/ExportProgressModal";
import ExportModal from "@/components/ExportModal";

// Lib
import {
  parseSRT,
  alignSRTSegments,
  exportSRT,
  validateSRTComparison,
} from "@/lib/srtParser";
import {
  computeSyncStatus,
  computeAutoFitSpeed,
  getOverrunSegments,
  getFreezePoints,
  getSpeedUpRanges,
  computeShortSpeedFactor,
  applyAutoSyncToAll,
  buildTimelineChunks,
} from "@/lib/syncEngine";
import {
  analyzeSegmentsWaveforms,
  analyzeAudioRange,
  type DualStemContext,
} from "@/lib/audioWaveformAnalyzer";
import {
  alignBackgroundAudioBuffers,
  audioBufferToStereoPCM,
  renderTimelineBackgroundTrack,
  stereoPCMToAudioBuffer,
} from "@/lib/bgAudioProcessor";
import { prepareExportTimelinePlan, stitchAudio } from "@/lib/audioStitcher";
import { audioDspWorker } from "@/lib/dspWorkerClient";
import { probeSystemHardware } from "@/lib/gpuProfiler";
import { muxAndExportVideo } from "@/lib/videoMuxer";
import {
  DEFAULT_FRAMING_CONFIG,
  PLATFORM_PRESETS,
  resolveTargetDimensions,
} from "@/lib/videoFraming";
import { renderAllOverlaysToPng } from "@/lib/textOverlayRenderer";

// Types
import type {
  DubbingSegment,
  GlobalSettings,
  ExportFormat,
  ExportSpeedProfile,
  BackgroundAudioConfig,
  GpuComputeMode,
  PreviewTextOverlay,
  SystemHardwareProfile,
  VideoEncoderMode,
  VideoFramingConfig,
} from "@/types/dubbing";

export default function Home() {
  // ─── State ───────────────────────────────────────────────────────────────
  const [mediaFile, setMediaFile] = useState<File | null>(null);
  const [mediaURL, setMediaURL] = useState<string | null>(null);
  const [isVideo, setIsVideo] = useState(false);
  const [segments, setSegments] = useState<DubbingSegment[]>([]);
  const [originalSegments, setOriginalSegments] = useState<DubbingSegment[]>([]);
  const [currentTime, setCurrentTime] = useState(0);
  const [duration, setDuration] = useState(0);
  const [activeSegmentId, setActiveSegmentId] = useState<number | null>(null);
  const [showOriginal, setShowOriginal] = useState(false);
  const [searchHighlightId, setSearchHighlightId] = useState<number | null>(null);
  const [statusMessage, setStatusMessage] = useState("Supertonic 3 model not downloaded · Click Download Model to start");
  const [statusType, setStatusType] = useState<"info" | "warning" | "success" | "error">("info");
  const [ctaLabel, setCtaLabel] = useState("Download Model ↓");
  const [ttsProgress, setTtsProgress] = useState(0);
  const [srtError, setSrtError] = useState<string | null>(null);
  const [modelReady, setModelReady] = useState(false);
  const [isModelCached, setIsModelCached] = useState(false);
  const [isDownloadingModel, setIsDownloadingModel] = useState(false);
  const [showDownloadModal, setShowDownloadModal] = useState(false);
  const [modelError, setModelError] = useState<string | null>(null);
  const [downloadStats, setDownloadStats] = useState<ModelDownloadStats>({
    progress: 0,
    downloadedBytes: 0,
    totalBytes: 0,
    remainingBytes: 0,
    speedBytesPerSec: 0,
    currentFile: "",
  });
  const [showVoiceSamples, setShowVoiceSamples] = useState(false);
  const [sampleText, setSampleText] = useState(DEFAULT_SAMPLE_TEXT.hi);
  const [loadingSampleVoice, setLoadingSampleVoice] = useState<string | null>(null);
  const [playingSampleVoice, setPlayingSampleVoice] = useState<string | null>(null);
  const [cachedSampleVoices, setCachedSampleVoices] = useState<Set<string>>(new Set());
  const [isExporting, setIsExporting] = useState(false);
  const [exportFormatState, setExportFormatState] = useState<ExportFormat>("mp4");
  const [exportProgress, setExportProgress] = useState(0);
  const [exportStage, setExportStage] = useState("");
  const [exportStartedAtMs, setExportStartedAtMs] = useState<number | null>(null);
  const [originalVolume, setOriginalVolume] = useState(0.12);
  const [origDecodeSeq, setOrigDecodeSeq] = useState(0);
  const [bgAudioConfig, setBgAudioConfig] = useState<BackgroundAudioConfig | null>(null);
  const [bgTimelineBuffer, setBgTimelineBuffer] = useState<AudioBuffer | null>(null);
  const [hardwareProfile, setHardwareProfile] = useState<SystemHardwareProfile | null>(null);
  const [activeTtsBackend, setActiveTtsBackend] = useState<string>("");
  const [isSwitchingGpu, setIsSwitchingGpu] = useState(false);
  const [waveformPeaks, setWaveformPeaks] = useState<number[][] | null>(null);
  const [waveformDuration, setWaveformDuration] = useState<number>(0);
  const [waveformAudioUrl, setWaveformAudioUrl] = useState<string | null>(null);
  const [isExtractingAudio, setIsExtractingAudio] = useState<boolean>(false);
  const [showExportModal, setShowExportModal] = useState(false);
  const [videoFraming, setVideoFraming] = useState<VideoFramingConfig>(DEFAULT_FRAMING_CONFIG);
  const [textOverlays, setTextOverlays] = useState<PreviewTextOverlay[]>([]);
  const [settings, setSettings] = useState<GlobalSettings>({
    lang: "hi",
    voice: "M2",
    speed: 1.0,
    steps: 5,
    autoSyncEnabled: true,
    gpuMode: "auto",
    cpuThreads: 0,
    videoEncoder: "auto",
    exportQuality: "fast",
  });

  // ─── Refs ─────────────────────────────────────────────────────────────────
  const ttsWorkerRef = useRef<Worker | null>(null);
  const mediaDiskPathRef = useRef<string>("");
  const extractSeqRef = useRef<number>(0);
  const audioContextRef = useRef<AudioContext | null>(null);
  const scheduledSourcesRef = useRef<AudioBufferSourceNode[]>([]);
  const previewSourceRef = useRef<AudioBufferSourceNode | null>(null);
  const pendingPreviewIdRef = useRef<number | null>(null);
  const sampleAudioCacheRef = useRef<Map<string, AudioBuffer>>(new Map());
  const pendingSampleMapRef = useRef<Map<number, { voice: string; cacheKey: string }>>(new Map());
  const sampleCounterRef = useRef(-1000);
  const mediaPreviewRef = useRef<MediaPreviewHandle | null>(null);
  const segmentsRef = useRef<DubbingSegment[]>([]);
  segmentsRef.current = segments;
  const videoFramingRef = useRef<VideoFramingConfig>(videoFraming);
  videoFramingRef.current = videoFraming;
  const textOverlaysRef = useRef<PreviewTextOverlay[]>(textOverlays);
  textOverlaysRef.current = textOverlays;

  const handleFramingChange = useCallback((patch: Partial<VideoFramingConfig>) => {
    setVideoFraming((prev) => ({ ...prev, ...patch }));
  }, []);
  const originalAudioBufferRef = useRef<AudioBuffer | null>(null);
  const bgAudioBufferRef = useRef<AudioBuffer | null>(null);
  const bgEnergyScaleRef = useRef<number>(1.0);
  const bgAudioConfigRef = useRef<BackgroundAudioConfig | null>(bgAudioConfig);
  bgAudioConfigRef.current = bgAudioConfig;
  const bgRenderSeqRef = useRef(0);
  const analysisSeqRef = useRef(0);
  const settingsRef = useRef<GlobalSettings>(settings);
  settingsRef.current = settings;
  const ttsQueueRef = useRef<Array<{ id: number; speedOverride?: number }>>([]);
  const isProcessingQueueRef = useRef(false);
  const autoFitAttemptedRef = useRef<Set<number>>(new Set());
  const pumpTtsQueueRef = useRef<() => void>(() => {});

  const getDualStemContext = useCallback((): DualStemContext | undefined => {
    const bgBuf = bgAudioBufferRef.current;
    const cfg = bgAudioConfigRef.current;
    if (!bgBuf || !cfg || !cfg.enabled) return undefined;
    return {
      bgBuffer: bgBuf,
      bgOffsetSec: cfg.syncOffsetSec,
      energyScale: bgEnergyScaleRef.current,
    };
  }, []);

  const playAudioBuffer = useCallback((buffer: AudioBuffer, onEndedCb?: () => void) => {
    const ctx = audioContextRef.current ?? new AudioContext();
    audioContextRef.current = ctx;
    if (ctx.state === "suspended") {
      void ctx.resume();
    }
    if (previewSourceRef.current) {
      try {
        previewSourceRef.current.stop();
        previewSourceRef.current.disconnect();
      } catch {
        // already stopped
      }
      previewSourceRef.current = null;
    }
    const source = ctx.createBufferSource();
    source.buffer = buffer;
    source.connect(ctx.destination);
    source.onended = () => {
      if (previewSourceRef.current === source) {
        previewSourceRef.current = null;
      }
      onEndedCb?.();
    };
    previewSourceRef.current = source;
    source.start();
  }, []);

  // Probe multi-GPU + CPU hardware & restore saved PC specs on startup
  useEffect(() => {
    let savedMode: GpuComputeMode = "auto";
    let savedThreads = 0;
    let savedEncoder: VideoEncoderMode = "auto";
    let savedQuality: ExportSpeedProfile = "fast";
    try {
      const storedMode = window.localStorage.getItem("dubstudio_gpu_mode");
      if (storedMode === "auto" || storedMode === "high-performance" || storedMode === "low-power" || storedMode === "cpu") {
        savedMode = storedMode;
      }
      const storedThreads = Number(window.localStorage.getItem("dubstudio_cpu_threads") || "0");
      if (Number.isFinite(storedThreads) && storedThreads >= 0 && storedThreads <= 64) {
        savedThreads = Math.floor(storedThreads);
      }
      const storedEnc = window.localStorage.getItem("dubstudio_video_encoder");
      if (storedEnc === "auto" || storedEnc === "h264_nvenc" || storedEnc === "h264_amf" || storedEnc === "h264_qsv" || storedEnc === "libx264") {
        savedEncoder = storedEnc;
      }
      const storedQual = window.localStorage.getItem("dubstudio_export_quality");
      if (storedQual === "fast" || storedQual === "balanced" || storedQual === "quality") {
        savedQuality = storedQual;
      }
    } catch {
      // Ignore storage access errors
    }
    setSettings((prev) => ({
      ...prev,
      gpuMode: savedMode,
      cpuThreads: savedThreads,
      videoEncoder: savedEncoder,
      exportQuality: savedQuality,
    }));
    void probeSystemHardware(savedMode).then(setHardwareProfile);
  }, []);

  const runDeepWaveformAnalysis = useCallback(
    (buffer: AudioBuffer, skipAutoAlign = false) => {
      originalAudioBufferRef.current = buffer;
      setOrigDecodeSeq((c) => c + 1);
      const runSeq = ++analysisSeqRef.current;

      void (async () => {
        let activeOffset = bgAudioConfigRef.current?.syncOffsetSec ?? 0;
        let useDual = Boolean(bgAudioBufferRef.current && bgAudioConfigRef.current?.enabled);

        try {
          await audioDspWorker.cacheMediaAudio(buffer);

          // If UVR background was uploaded BEFORE media, auto-align off-thread now
          if (!skipAutoAlign && bgAudioBufferRef.current && bgAudioConfigRef.current) {
            const align = await audioDspWorker.alignBackground();
            if (analysisSeqRef.current !== runSeq) return;
            bgEnergyScaleRef.current = align.energyScale;
            activeOffset = align.offsetSec;
            const updatedCfg: BackgroundAudioConfig = {
              ...bgAudioConfigRef.current,
              syncOffsetSec: align.offsetSec,
              syncConfidence: align.confidence,
            };
            bgAudioConfigRef.current = updatedCfg;
            setBgAudioConfig(updatedCfg);
            if (segmentsRef.current.length === 0) {
              setOriginalVolume(1.0);
            }
            useDual = updatedCfg.enabled;
          }

          if (segmentsRef.current.length === 0) return;
          const analysisMap = await audioDspWorker.analyzeWaveforms(
            segmentsRef.current,
            useDual,
            activeOffset,
            bgEnergyScaleRef.current
          );
          if (analysisSeqRef.current !== runSeq) return;

          setSegments((prev) => {
            if (prev.length === 0) return prev;
            const isAuto = settingsRef.current?.autoSyncEnabled !== false;
            return prev.map((s) => {
              const analysis = analysisMap.get(s.id);
              const merged: DubbingSegment = {
                ...s,
                waveformAnalysis: analysis
                  ? { ...s.waveformAnalysis, ...analysis }
                  : s.waveformAnalysis,
              };
              return computeSyncStatus(merged, isAuto);
            });
          });
        } catch {
          // Graceful main-thread fallback if DSP worker unavailable
          let activeDualStem = getDualStemContext();
          if (!skipAutoAlign && bgAudioBufferRef.current && bgAudioConfigRef.current) {
            const align = alignBackgroundAudioBuffers(buffer, bgAudioBufferRef.current);
            bgEnergyScaleRef.current = align.energyScale;
            const updatedCfg: BackgroundAudioConfig = {
              ...bgAudioConfigRef.current,
              syncOffsetSec: align.offsetSec,
              syncConfidence: align.confidence,
            };
            bgAudioConfigRef.current = updatedCfg;
            setBgAudioConfig(updatedCfg);
            if (updatedCfg.enabled) {
              activeDualStem = {
                bgBuffer: bgAudioBufferRef.current,
                bgOffsetSec: updatedCfg.syncOffsetSec,
                energyScale: align.energyScale,
              };
            }
          }
          setSegments((prev) => {
            if (prev.length === 0) return prev;
            const analysisMap = analyzeSegmentsWaveforms(buffer, prev, activeDualStem);
            const isAuto = settingsRef.current?.autoSyncEnabled !== false;
            return prev.map((s) => {
              const analysis = analysisMap.get(s.id);
              const merged: DubbingSegment = {
                ...s,
                waveformAnalysis: analysis
                  ? { ...s.waveformAnalysis, ...analysis }
                  : s.waveformAnalysis,
              };
              return computeSyncStatus(merged, isAuto);
            });
          });
        }
      })();
    },
    [getDualStemContext]
  );

  // Off-thread synced live preview UVR Background AudioBuffer rebuild (zero UI freeze on sliders)
  useEffect(() => {
    const bgBuf = bgAudioBufferRef.current;
    if (!bgBuf || !bgAudioConfig || !bgAudioConfig.enabled) {
      setBgTimelineBuffer(null);
      return;
    }

    const reqSeq = ++bgRenderSeqRef.current;
    const timer = setTimeout(() => {
      void (async () => {
        try {
          const ctx = audioContextRef.current ?? new AudioContext();
          audioContextRef.current = ctx;

          const freezePoints = getFreezePoints(segments);
          const speedUpRanges = getSpeedUpRanges(segments);
          const maxSegBound = segments.reduce((m, s) => Math.max(m, s.endTime), 0);
          const sourceSpan = Math.max(
            duration || 0,
            maxSegBound,
            originalAudioBufferRef.current?.duration ?? 0,
            bgBuf.duration,
            1
          );
          const chunks = buildTimelineChunks(freezePoints, speedUpRanges, sourceSpan);
          const timelineEnd =
            chunks.length > 0 ? chunks[chunks.length - 1].outputEnd : sourceSpan;

          const renderedBuf = await audioDspWorker.renderBgTimeline(
            chunks,
            Math.max(timelineEnd, 1),
            segments,
            bgAudioConfig,
            ctx.sampleRate,
            ctx
          );
          if (bgRenderSeqRef.current === reqSeq) {
            setBgTimelineBuffer(renderedBuf);
          }
        } catch {
          try {
            const ctx = audioContextRef.current ?? new AudioContext();
            audioContextRef.current = ctx;
            const freezePoints = getFreezePoints(segments);
            const speedUpRanges = getSpeedUpRanges(segments);
            const maxSegBound = segments.reduce((m, s) => Math.max(m, s.endTime), 0);
            const sourceSpan = Math.max(
              duration || 0,
              maxSegBound,
              originalAudioBufferRef.current?.duration ?? 0,
              bgBuf.duration,
              1
            );
            const chunks = buildTimelineChunks(freezePoints, speedUpRanges, sourceSpan);
            const timelineEnd =
              chunks.length > 0 ? chunks[chunks.length - 1].outputEnd : sourceSpan;
            const origPCMForDuck = originalAudioBufferRef.current
              ? audioBufferToStereoPCM(originalAudioBufferRef.current)
              : undefined;
            const pcm = renderTimelineBackgroundTrack(
              audioBufferToStereoPCM(bgBuf),
              chunks,
              Math.max(timelineEnd, 1),
              segments,
              bgAudioConfig,
              ctx.sampleRate,
              origPCMForDuck
            );
            if (bgRenderSeqRef.current === reqSeq) {
              setBgTimelineBuffer(stereoPCMToAudioBuffer(pcm, ctx));
            }
          } catch {
            if (bgRenderSeqRef.current === reqSeq) setBgTimelineBuffer(null);
          }
        }
      })();
    }, 80);

    return () => clearTimeout(timer);
  }, [bgAudioConfig, segments, duration, origDecodeSeq]);

  // ─── TTS Worker Setup ─────────────────────────────────────────────────────
  useEffect(() => {
    const worker = new Worker(
      new URL("../workers/tts.worker.ts", import.meta.url),
      { type: "module" }
    );
    ttsWorkerRef.current = worker;

    worker.onmessage = (e) => {
      const { type, payload } = e.data;

      if (type === "INIT_DONE") {
        setModelReady(true);
        setIsModelCached(true);
        setIsDownloadingModel(false);
        setIsSwitchingGpu(false);
        setShowDownloadModal(false);
        setModelError(null);
        setTtsProgress(0);
        const backendDesc = payload?.adapterName
          ? `${payload.adapterName} · ${(payload.dtype || "fp32").toUpperCase()}`
          : "Cached in Browser";
        if (payload?.adapterName) {
          setActiveTtsBackend(backendDesc);
        }
        setStatusMessage(`Supertonic 3 Ready (${backendDesc})`);
        setStatusType("success");
        setCtaLabel("Generate All TTS →");
      }

      if (type === "DOWNLOAD_PROGRESS") {
        setDownloadStats(payload);
        setTtsProgress(payload.progress);
        setStatusMessage(payload.message);
      }

      if (type === "PROGRESS") {
        setTtsProgress(payload.progress);
        setStatusMessage(payload.message);
      }

      if (type === "INIT_ERROR") {
        setIsDownloadingModel(false);
        setIsSwitchingGpu(false);
        setTtsProgress(0);
        setModelError(payload.error);
        setStatusMessage("⚠ TTS model failed to load: " + payload.error);
        setStatusType("error");
      }

      if (type === "SYNTHESIZE_DONE") {
        const { segmentId, audioBuffer: rawBuffer, duration: audioDur } = payload;
        const ctx = audioContextRef.current ?? new AudioContext();
        audioContextRef.current = ctx;
        ctx.decodeAudioData(rawBuffer).then((decoded) => {
          const sampleMeta = pendingSampleMapRef.current.get(segmentId);
          if (sampleMeta) {
            pendingSampleMapRef.current.delete(segmentId);
            sampleAudioCacheRef.current.set(sampleMeta.cacheKey, decoded);
            setCachedSampleVoices((prev) => new Set(prev).add(sampleMeta.voice));
            setLoadingSampleVoice(null);
            setPlayingSampleVoice(sampleMeta.voice);
            playAudioBuffer(decoded, () => setPlayingSampleVoice(null));
            return;
          }

          const isAuto = settingsRef.current?.autoSyncEnabled !== false;
          const existingSeg = segmentsRef.current.find((s) => s.id === segmentId);
          const baseTtsSpeed = settingsRef.current?.speed || 1.0;

          // Auto-Fit TTS speech speed ONCE when seg.speed === "auto" and speech overruns window (> +0.25s)
          if (
            isAuto &&
            existingSeg &&
            existingSeg.speed === "auto" &&
            !autoFitAttemptedRef.current.has(segmentId)
          ) {
            const avail = Math.max(0.1, existingSeg.endTime - existingSeg.startTime);
            if (audioDur > avail + 0.25) {
              const fitSpeed = computeAutoFitSpeed({
                ...existingSeg,
                speed: baseTtsSpeed,
                audioDuration: audioDur,
              });
              if (fitSpeed > baseTtsSpeed + 0.04) {
                autoFitAttemptedRef.current.add(segmentId);
                setSegments((prev) =>
                  prev.map((s) =>
                    s.id === segmentId
                      ? { ...s, speed: fitSpeed, syncStatus: "generating" }
                      : s
                  )
                );
                if (isProcessingQueueRef.current) {
                  ttsQueueRef.current.unshift({ id: segmentId, speedOverride: fitSpeed });
                  pumpTtsQueueRef.current();
                } else {
                  const curSet = settingsRef.current;
                  worker.postMessage({
                    type: "SYNTHESIZE",
                    payload: {
                      segmentId: existingSeg.id,
                      text: existingSeg.text,
                      lang: curSet.lang,
                      voice: existingSeg.voice ?? curSet.voice,
                      speed: fitSpeed,
                      steps: existingSeg.steps ?? curSet.steps,
                    },
                  });
                }
                return;
              }
            }
          }

          setSegments((prev) =>
            prev.map((s) => {
              if (s.id !== segmentId) return s;
              const updated: DubbingSegment = {
                ...s,
                audioBuffer: decoded,
                audioDuration: audioDur,
                synthesizedText: s.text,
              };
              return computeSyncStatus(updated, isAuto);
            })
          );
          if (pendingPreviewIdRef.current === segmentId) {
            pendingPreviewIdRef.current = null;
            const segForPreview = segmentsRef.current.find((s) => s.id === segmentId);
            if (segForPreview && mediaPreviewRef.current) {
              const updatedSeg = computeSyncStatus({
                ...segForPreview,
                audioBuffer: decoded,
                audioDuration: audioDur,
              }, isAuto);
              mediaPreviewRef.current.previewSegment(updatedSeg, decoded);
            } else {
              playAudioBuffer(decoded);
            }
          }
          if (isProcessingQueueRef.current) {
            pumpTtsQueueRef.current();
          }
        });
      }

      if (type === "SYNTHESIZE_ERROR") {
        if (pendingSampleMapRef.current.has(payload.segmentId)) {
          pendingSampleMapRef.current.delete(payload.segmentId);
          setLoadingSampleVoice(null);
          setStatusMessage("⚠ Voice sample failed: " + payload.error);
          setStatusType("error");
          return;
        }
        if (pendingPreviewIdRef.current === payload.segmentId) {
          pendingPreviewIdRef.current = null;
        }
        setSegments((prev) =>
          prev.map((s) =>
            s.id === payload.segmentId ? { ...s, syncStatus: "error" } : s
          )
        );
        if (isProcessingQueueRef.current) {
          pumpTtsQueueRef.current();
        }
      }
    };

    // Auto-load Supertonic 3 immediately if bundled locally offline OR cached in browser
    const checkCacheAndMaybeLoad = async () => {
      try {
        const localManifestRes = await fetch("/models/open-world-group/Supertonic-3-ONNX/manifest.json", {
          method: "HEAD",
          cache: "no-store",
        });
        if (localManifestRes.ok) {
          setIsModelCached(true);
          setStatusMessage("Loading offline Supertonic 3 from PC disk...");
          worker.postMessage({
            type: "INIT",
            payload: {
              gpuMode: settingsRef.current?.gpuMode ?? "auto",
              cpuThreads: settingsRef.current?.cpuThreads ?? 0,
            },
          });
          return;
        }
      } catch {
        // Bundled local model not present; check browser cache next
      }

      try {
        if ("caches" in window) {
          const cache = await caches.open("transformers-cache");
          const keys = await cache.keys();
          const hasCachedModel = keys.some((req) =>
            req.url.includes("Supertonic-3-ONNX")
          );
          if (hasCachedModel) {
            setIsModelCached(true);
            setStatusMessage("Loading cached Supertonic 3 from browser...");
            worker.postMessage({
              type: "INIT",
              payload: {
                gpuMode: settingsRef.current?.gpuMode ?? "auto",
                cpuThreads: settingsRef.current?.cpuThreads ?? 0,
              },
            });
            return;
          }
        }
      } catch {
        // Ignore cache inspection errors and ask user before downloading
      }
      setModelReady(false);
      setIsModelCached(false);
      setCtaLabel("Download Model ↓");
    };

    void checkCacheAndMaybeLoad();

    return () => worker.terminate();
  }, []);

  // ─── Status Updates ───────────────────────────────────────────────────────
  useEffect(() => {
    if (!modelReady || srtError) return;
    const generatingCount = segments.filter(
      (s) => s.syncStatus === "generating"
    ).length;
    if (generatingCount > 0) {
      const total = segments.length;
      const done = total - generatingCount;
      const pct = total > 0 ? Math.max(1, Math.round((done / total) * 100)) : 1;
      setTtsProgress(pct);
      setStatusMessage(`Generating TTS (${done} / ${total}) · Please wait...`);
      setStatusType("info");
      setCtaLabel("Generating TTS...");
      return;
    }

    setTtsProgress(0);
    const hasPending = segments.some((s) => s.syncStatus === "pending");
    if (hasPending) {
      setStatusMessage(`${segments.length} segments loaded · Supertonic 3 Ready`);
      setStatusType("info");
      setCtaLabel("Generate All TTS →");
      return;
    }

    const overruns = getOverrunSegments(segments).filter((s) => !s.freezeExtend);
    if (overruns.length > 0) {
      setStatusMessage(
        `${overruns.length} segment${overruns.length > 1 ? "s" : ""} overrun timing`
      );
      setStatusType("warning");
      setCtaLabel("Auto-Sync Overruns →");
    } else if (segments.length > 0) {
      const allDone = segments.every(
        (s) => s.syncStatus !== "pending" && s.syncStatus !== "generating"
      );
      if (allDone) {
        const speedCnt = segments.filter((s) => s.shortSpeedUp).length;
        const freezeCnt = segments.filter((s) => s.freezeExtend).length;
        const details =
          speedCnt > 0 || freezeCnt > 0
            ? ` (⚡ ${speedCnt} Speed-Up · ⏸ ${freezeCnt} Freeze+Zoom auto-synced)`
            : "";
        setStatusMessage(`${segments.length} segments ready${details} · Export available`);
        setStatusType("success");
        setCtaLabel("Download Synced Audio →");
      } else {
        setStatusMessage(`${segments.length} segments loaded · Supertonic 3 Ready`);
        setStatusType("info");
        setCtaLabel("Generate All TTS →");
      }
    }
  }, [segments, modelReady, srtError]);

  const handlePlayVoiceSample = useCallback(
    (voice: string) => {
      if (!modelReady) {
        setShowVoiceSamples(false);
        setShowDownloadModal(true);
        return;
      }
      const trimmed = sampleText.trim();
      if (!trimmed || !ttsWorkerRef.current) return;

      const cacheKey = `${settings.lang}:${voice}:${trimmed}`;
      const cached = sampleAudioCacheRef.current.get(cacheKey);
      if (cached) {
        setPlayingSampleVoice(voice);
        playAudioBuffer(cached, () => setPlayingSampleVoice(null));
        return;
      }

      const sampleId = --sampleCounterRef.current;
      pendingSampleMapRef.current.set(sampleId, { voice, cacheKey });
      setLoadingSampleVoice(voice);
      ttsWorkerRef.current.postMessage({
        type: "SYNTHESIZE",
        payload: {
          segmentId: sampleId,
          text: trimmed,
          lang: settings.lang,
          voice,
          speed: settings.speed,
          steps: settings.steps,
        },
      });
    },
    [modelReady, sampleText, settings.lang, settings.speed, settings.steps, playAudioBuffer]
  );

  const handleSettingsChange = useCallback(
    (patch: Partial<GlobalSettings>) => {
      const prev = settingsRef.current;
      setSettings((cur) => ({ ...cur, ...patch }));

      if (patch.lang && patch.lang !== prev.lang) {
        const isUsingDefaultSample = Object.values(DEFAULT_SAMPLE_TEXT).includes(sampleText);
        if (isUsingDefaultSample) {
          setSampleText(DEFAULT_SAMPLE_TEXT[patch.lang] ?? DEFAULT_SAMPLE_TEXT.en);
        }
        setCachedSampleVoices(new Set());
      }
      if (patch.voice && patch.voice !== prev.voice) {
        setSegments((segs) =>
          segs.map((s) =>
            s.voice === prev.voice && s.syncStatus === "pending"
              ? { ...s, voice: patch.voice! }
              : s
          )
        );
      }
      if (
        patch.autoSyncEnabled !== undefined &&
        patch.autoSyncEnabled !== prev.autoSyncEnabled
      ) {
        const enabled = patch.autoSyncEnabled;
        setSegments((cur) => applyAutoSyncToAll(cur, enabled));
        setStatusMessage(
          enabled
            ? "⚡ Auto Smart-Sync Enabled: Freeze+Zoom & Speed-Up automated"
            : "Auto Smart-Sync Disabled: Manual sync mode"
        );
        setStatusType("info");
      }
    },
    [sampleText]
  );

  const handleStartModelDownload = useCallback(() => {
    if (!ttsWorkerRef.current) return;
    setModelError(null);
    setIsDownloadingModel(true);
    setShowDownloadModal(true);
    setDownloadStats({
      progress: 0,
      downloadedBytes: 0,
      totalBytes: 0,
      remainingBytes: 0,
      speedBytesPerSec: 0,
      currentFile: "Connecting to Hugging Face...",
    });
    ttsWorkerRef.current.postMessage({
      type: "INIT",
      payload: {
        gpuMode: settingsRef.current?.gpuMode ?? "auto",
        cpuThreads: settingsRef.current?.cpuThreads ?? 0,
      },
    });
  }, []);

  const handleGpuModeChange = useCallback(async (mode: GpuComputeMode) => {
    try {
      window.localStorage.setItem("dubstudio_gpu_mode", mode);
    } catch {
      // ignore storage errors
    }
    setSettings((prev) => ({ ...prev, gpuMode: mode }));

    let needsRelaunch = false;
    try {
      const win = window as unknown as {
        ElectronAPI?: {
          setGpuPreference?: (m: GpuComputeMode) => Promise<{ needsRelaunch?: boolean }>;
        };
      };
      if (win.ElectronAPI?.setGpuPreference) {
        const res = await win.ElectronAPI.setGpuPreference(mode);
        needsRelaunch = Boolean(res?.needsRelaunch);
      }
    } catch {
      // ignore Electron IPC errors in browser mode
    }

    const updatedProf = await probeSystemHardware(mode);
    setHardwareProfile({ ...updatedProf, requiresElectronRelaunch: needsRelaunch });

    if (modelReady && ttsWorkerRef.current && !isProcessingQueueRef.current) {
      setIsSwitchingGpu(true);
      setStatusMessage(`Switching Supertonic 3 compute engine to ${mode.toUpperCase()}...`);
      setStatusType("info");
      ttsWorkerRef.current.postMessage({
        type: "INIT",
        payload: {
          gpuMode: mode,
          cpuThreads: settingsRef.current?.cpuThreads ?? 0,
          forceReload: true,
        },
      });
    } else {
      setStatusMessage(
        `GPU compute preference set to ${
          mode === "auto"
            ? "Auto (Compare Power)"
            : mode === "high-performance"
            ? "External / High-Perf GPU"
            : mode === "low-power"
            ? "Integrated GPU"
            : "CPU Multi-Thread"
        }`
      );
      setStatusType("info");
    }
  }, [modelReady]);

  const handlePcSpecsChange = useCallback(
    async (patch: {
      cpuThreads?: number;
      videoEncoder?: VideoEncoderMode;
      exportQuality?: ExportSpeedProfile;
    }) => {
      setSettings((prev) => ({ ...prev, ...patch }));
      try {
        if (patch.cpuThreads !== undefined) {
          window.localStorage.setItem("dubstudio_cpu_threads", String(patch.cpuThreads));
        }
        if (patch.videoEncoder !== undefined) {
          window.localStorage.setItem("dubstudio_video_encoder", patch.videoEncoder);
        }
        if (patch.exportQuality !== undefined) {
          window.localStorage.setItem("dubstudio_export_quality", patch.exportQuality);
        }
        const win = window as unknown as {
          ElectronAPI?: { setPcSpecs?: (p: Record<string, unknown>) => Promise<unknown> };
        };
        await win.ElectronAPI?.setPcSpecs?.(patch);
      } catch {
        // Ignore storage errors
      }

      if (
        patch.cpuThreads !== undefined &&
        modelReady &&
        ttsWorkerRef.current &&
        !isProcessingQueueRef.current &&
        (settingsRef.current?.gpuMode ?? "auto") === "cpu"
      ) {
        ttsWorkerRef.current.postMessage({
          type: "INIT",
          payload: {
            gpuMode: "cpu",
            cpuThreads: patch.cpuThreads,
            forceReload: true,
          },
        });
      }
      setStatusMessage("Updated PC compute & video hardware preferences.");
      setStatusType("info");
    },
    [modelReady]
  );

  const handleOpenModelsFolder = useCallback(() => {
    const win = window as unknown as {
      ElectronAPI?: { openModelsFolder?: () => Promise<string> };
    };
    void win.ElectronAPI?.openModelsFolder?.();
  }, []);

  const handleCancelExport = useCallback(() => {
    const win = window as unknown as {
      ElectronAPI?: { abortNativeExport?: () => Promise<boolean> };
    };
    void win.ElectronAPI?.abortNativeExport?.();
  }, []);

  const handleRelaunchForGpu = useCallback(() => {
    const win = window as unknown as {
      ElectronAPI?: { relaunchApp?: () => void };
    };
    win.ElectronAPI?.relaunchApp?.();
  }, []);

  // ─── Handlers ─────────────────────────────────────────────────────────────
  const handleMediaUpload = useCallback(
    (file: File) => {
      if (mediaURL) URL.revokeObjectURL(mediaURL);
      originalAudioBufferRef.current = null;
      setWaveformPeaks(null);
      setWaveformDuration(0);
      setWaveformAudioUrl(null);
      void audioDspWorker.cacheMediaAudio(null).catch(() => {});

      const url = URL.createObjectURL(file);
      const isVid =
        file.type.startsWith("video/") ||
        /\.(mp4|m4v|mov|mkv|webm|avi|wmv|flv|mpeg|mpg)$/i.test(file.name);

      const win = window as unknown as {
        ElectronAPI?: {
          getPathForFile?: (f: File) => string;
          extractMediaAudio?: (opts: { inputPath: string; sampleRate?: number }) => Promise<{
            ok: boolean;
            wavUrl?: string;
            duration?: number;
            peaks?: number[][];
          }>;
        };
      };
      const diskPath = win.ElectronAPI?.getPathForFile?.(file) || "";
      mediaDiskPathRef.current = diskPath;

      setMediaFile(file);
      setMediaURL(url);
      setIsVideo(isVid);

      const seq = ++extractSeqRef.current;
      if (diskPath && win.ElectronAPI?.extractMediaAudio) {
        setIsExtractingAudio(true);
        setStatusMessage(`Media loaded: ${file.name} · Streaming native audio via FFmpeg...`);
        setStatusType("info");

        const targetSr = file.size <= 350 * 1024 * 1024 ? 44100 : 22050;
        void (async () => {
          try {
            const res = await win.ElectronAPI!.extractMediaAudio!({
              inputPath: diskPath,
              sampleRate: targetSr,
            });
            if (extractSeqRef.current !== seq) return;
            if (res?.ok && res.wavUrl && res.peaks && res.duration) {
              setWaveformAudioUrl(res.wavUrl);
              setWaveformPeaks(res.peaks);
              setWaveformDuration(res.duration);
              setDuration(res.duration);
              setIsExtractingAudio(false);

              const wavRes = await fetch(res.wavUrl);
              if (wavRes.ok && extractSeqRef.current === seq) {
                const wavArr = await wavRes.arrayBuffer();
                const ctx = audioContextRef.current ?? new AudioContext();
                audioContextRef.current = ctx;
                const decoded = await ctx.decodeAudioData(wavArr);
                if (extractSeqRef.current === seq) {
                  runDeepWaveformAnalysis(decoded);
                  setStatusMessage(`Ready: ${file.name} (${res.duration.toFixed(1)}s · Native Disk Stream)`);
                }
              }
              return;
            }
          } catch {
            // Fall back smoothly to standard WaveSurfer decode
          }
          if (extractSeqRef.current === seq) {
            setIsExtractingAudio(false);
          }
        })();
      } else {
        setIsExtractingAudio(false);
        setStatusMessage(`Media loaded: ${file.name} · Analyzing audio waveform...`);
        setStatusType("info");
      }
    },
    [mediaURL, runDeepWaveformAnalysis]
  );

  const handleBackgroundAudioUpload = useCallback(
    async (file: File) => {
      try {
        setStatusMessage(`Decoding UVR background track: ${file.name}...`);
        setStatusType("info");
        const arr = await file.arrayBuffer();
        const ctx = audioContextRef.current ?? new AudioContext();
        audioContextRef.current = ctx;
        const decoded = await ctx.decodeAudioData(arr);
        bgAudioBufferRef.current = decoded;

        let offsetSec = 0;
        let confidence = 0;
        try {
          await audioDspWorker.cacheBgAudio(decoded);
          if (originalAudioBufferRef.current) {
            const align = await audioDspWorker.alignBackground();
            offsetSec = align.offsetSec;
            confidence = align.confidence;
            bgEnergyScaleRef.current = align.energyScale;
          }
        } catch {
          if (originalAudioBufferRef.current) {
            const align = alignBackgroundAudioBuffers(
              originalAudioBufferRef.current,
              decoded
            );
            offsetSec = align.offsetSec;
            confidence = align.confidence;
            bgEnergyScaleRef.current = align.energyScale;
          }
        }

        const nextConfig: BackgroundAudioConfig = {
          fileName: file.name,
          duration: decoded.duration,
          volume: 0.72,
          duckVolume: 0.25,
          syncOffsetSec: offsetSec,
          syncConfidence: confidence,
          enabled: true,
        };
        bgAudioConfigRef.current = nextConfig;
        setBgAudioConfig(nextConfig);

        const hasSrtSegments = segmentsRef.current.length > 0;
        if (hasSrtSegments) {
          setOriginalVolume(0);
        } else {
          setOriginalVolume(1.0);
        }

        if (originalAudioBufferRef.current) {
          runDeepWaveformAnalysis(originalAudioBufferRef.current, true);
          setStatusMessage(
            hasSrtSegments
              ? `UVR Background synced (${offsetSec >= 0 ? "+" : ""}${Math.round(
                  offsetSec * 1000
                )}ms · ${Math.round(confidence * 100)}% match) · Original vocals muted`
              : `UVR Background synced (${offsetSec >= 0 ? "+" : ""}${Math.round(
                  offsetSec * 1000
                )}ms · ${Math.round(confidence * 100)}% match) · Media voice at 100% + auto-ducking enabled`
          );
          setStatusType("success");
        } else {
          setStatusMessage(
            `UVR Background loaded (${file.name}) · Upload Media to auto-match offset`
          );
          setStatusType("info");
        }
      } catch (err) {
        setStatusMessage(
          `Failed to decode UVR audio: ${
            err instanceof Error ? err.message : "Unsupported format"
          }`
        );
        setStatusType("error");
      }
    },
    [runDeepWaveformAnalysis]
  );

  const handleClearBackgroundAudio = useCallback(() => {
    bgAudioBufferRef.current = null;
    bgAudioConfigRef.current = null;
    bgEnergyScaleRef.current = 1.0;
    void audioDspWorker.cacheBgAudio(null).catch(() => {});
    setBgAudioConfig(null);
    setBgTimelineBuffer(null);
    setOriginalVolume(0.12);
    if (originalAudioBufferRef.current) {
      runDeepWaveformAnalysis(originalAudioBufferRef.current, true);
    }
    setStatusMessage("UVR background track removed");
    setStatusType("info");
  }, [runDeepWaveformAnalysis]);

  const handleBgConfigChange = useCallback(
    (patch: Partial<BackgroundAudioConfig>) => {
      if (!bgAudioConfigRef.current) return;
      const next = { ...bgAudioConfigRef.current, ...patch };
      bgAudioConfigRef.current = next;
      setBgAudioConfig(next);
      if (
        (patch.syncOffsetSec !== undefined || patch.enabled !== undefined) &&
        originalAudioBufferRef.current
      ) {
        runDeepWaveformAnalysis(originalAudioBufferRef.current, true);
      }
    },
    [runDeepWaveformAnalysis]
  );

  const handleBgAutoAlign = useCallback(() => {
    if (!originalAudioBufferRef.current || !bgAudioBufferRef.current) return;
    void (async () => {
      let align;
      try {
        align = await audioDspWorker.alignBackground();
      } catch {
        align = alignBackgroundAudioBuffers(
          originalAudioBufferRef.current!,
          bgAudioBufferRef.current!
        );
      }
      bgEnergyScaleRef.current = align.energyScale;
      setBgAudioConfig((prev) => {
        if (!prev) return null;
        const next = {
          ...prev,
          syncOffsetSec: align.offsetSec,
          syncConfidence: align.confidence,
        };
        bgAudioConfigRef.current = next;
        return next;
      });
      if (originalAudioBufferRef.current) {
        runDeepWaveformAnalysis(originalAudioBufferRef.current, true);
      }
      setStatusMessage(
        `Re-matched UVR Background: ${
          align.offsetSec >= 0 ? "+" : ""
        }${Math.round(align.offsetSec * 1000)}ms (${Math.round(
          align.confidence * 100
        )}% match)`
      );
      setStatusType("success");
    })();
  }, [runDeepWaveformAnalysis]);

  const splitTextUnits = (raw: string): string[] => {
    const trimmed = raw.trim();
    if (!trimmed) return [];
    // Split cleanly preserving Hindi Poorna Viram (।), ., !, ? delimiters
    const sentenceMatches = trimmed.match(/[^।.!?]+[।.!?]+|[^।.!?]+$/g);
    const sentences = (sentenceMatches ?? [])
      .map((s) => s.trim())
      .filter(Boolean);
    if (sentences.length > 1) return sentences;

    // Fallback to clause delimiter (comma / em-dash)
    const clauseMatches = trimmed.match(/[^,，—;]+[,，—;]+|[^,，—;]+$/g);
    const clauses = (clauseMatches ?? []).map((s) => s.trim()).filter(Boolean);
    if (clauses.length > 1) return clauses;

    // Final fallback: split balanced words in half
    const words = trimmed.split(/\s+/).filter(Boolean);
    if (words.length >= 2) {
      const mid = Math.ceil(words.length / 2);
      return [words.slice(0, mid).join(" "), words.slice(mid).join(" ")];
    }
    return [trimmed];
  };

  const handlePushLastSentenceNext = useCallback((segId: number) => {
    const curList = segmentsRef.current;
    const curIdx = curList.findIndex((s) => s.id === segId);
    if (curIdx !== -1 && curIdx < curList.length - 1) {
      autoFitAttemptedRef.current.delete(curList[curIdx].id);
      autoFitAttemptedRef.current.delete(curList[curIdx + 1].id);
    }
    setSegments((prev) => {
      const idx = prev.findIndex((s) => s.id === segId);
      if (idx === -1 || idx >= prev.length - 1) return prev;
      const cur = prev[idx];
      const next = prev[idx + 1];
      const units = splitTextUnits(cur.text);
      if (units.length === 0) return prev;

      const moved = units.pop()!;
      const newCurText = units.join(" ").trim();
      const newNextText = `${moved} ${next.text.trim()}`.trim();

      return prev.map((s, i) => {
        if (i === idx) {
          return {
            ...s,
            text: newCurText,
            audioBuffer: undefined,
            audioDuration: undefined,
            freezeExtend: false,
            shortSpeedUp: false,
            syncStatus: "pending",
          };
        }
        if (i === idx + 1) {
          return {
            ...s,
            text: newNextText,
            audioBuffer: undefined,
            audioDuration: undefined,
            freezeExtend: false,
            shortSpeedUp: false,
            syncStatus: "pending",
          };
        }
        return s;
      });
    });
  }, []);

  const handlePullFirstSentenceNext = useCallback((segId: number) => {
    const curList = segmentsRef.current;
    const curIdx = curList.findIndex((s) => s.id === segId);
    if (curIdx !== -1 && curIdx < curList.length - 1) {
      autoFitAttemptedRef.current.delete(curList[curIdx].id);
      autoFitAttemptedRef.current.delete(curList[curIdx + 1].id);
    }
    setSegments((prev) => {
      const idx = prev.findIndex((s) => s.id === segId);
      if (idx === -1 || idx >= prev.length - 1) return prev;
      const cur = prev[idx];
      const next = prev[idx + 1];
      const nextUnits = splitTextUnits(next.text);
      if (nextUnits.length === 0) return prev;

      const pulled = nextUnits.shift()!;
      const newCurText = `${cur.text.trim()} ${pulled}`.trim();
      const newNextText = nextUnits.join(" ").trim();

      return prev.map((s, i) => {
        if (i === idx) {
          return {
            ...s,
            text: newCurText,
            audioBuffer: undefined,
            audioDuration: undefined,
            freezeExtend: false,
            shortSpeedUp: false,
            syncStatus: "pending",
          };
        }
        if (i === idx + 1) {
          return {
            ...s,
            text: newNextText,
            audioBuffer: undefined,
            audioDuration: undefined,
            freezeExtend: false,
            shortSpeedUp: false,
            syncStatus: "pending",
          };
        }
        return s;
      });
    });
  }, []);

  const handleTranslatedSRT = useCallback(
    (content: string) => {
      const parsed = parseSRT(content).map((s) => ({
        ...s,
        voice: settings.voice,
      }));
      if (parsed.length === 0) {
        setSrtError("⚠ Invalid or empty Translated .srt file — no subtitle blocks found.");
        setStatusMessage("⚠ Invalid or empty Translated .srt file — no subtitle blocks found.");
        setStatusType("error");
        return;
      }

      const aligned = originalSegments.length
        ? alignSRTSegments(originalSegments, parsed)
        : parsed;

      if (originalAudioBufferRef.current) {
        const analysisMap = analyzeSegmentsWaveforms(
          originalAudioBufferRef.current,
          aligned,
          getDualStemContext()
        );
        const isAuto = settingsRef.current?.autoSyncEnabled !== false;
        const enriched = aligned.map((s) => {
          const analysis = analysisMap.get(s.id);
          const merged = { ...s, waveformAnalysis: analysis };
          return computeSyncStatus(merged, isAuto);
        });
        setSegments(enriched);
      } else {
        setSegments(aligned);
      }

      if (bgAudioConfigRef.current?.enabled) {
        setOriginalVolume(0);
      }

      if (originalSegments.length > 0) {
        const validation = validateSRTComparison(originalSegments, parsed);
        if (!validation.isMatch || validation.severity === "error") {
          setSrtError(validation.message);
          setStatusMessage(validation.message);
          setStatusType("error");
          setCtaLabel(modelReady ? "Generate All TTS →" : "Download Model ↓");
          return;
        }
        if (validation.severity === "warning") {
          setSrtError(validation.message);
          setStatusMessage(validation.message);
          setStatusType("warning");
          setCtaLabel(modelReady ? "Generate All TTS →" : "Download Model ↓");
          return;
        }
      }

      setSrtError(null);
      const count = parsed.length;
      setStatusMessage(
        modelReady
          ? `${count} segments loaded · Supertonic 3 Ready`
          : `${count} segments loaded · Download Supertonic 3 to synthesize`
      );
      setStatusType("info");
      setCtaLabel(modelReady ? "Generate All TTS →" : "Download Model ↓");
    },
    [originalSegments, modelReady, settings.voice, getDualStemContext]
  );

  const handleOriginalSRT = useCallback(
    (content: string) => {
      const parsed = parseSRT(content).map((s) => ({
        ...s,
        voice: settings.voice,
      }));
      if (parsed.length === 0) {
        setSrtError("⚠ Invalid or empty Original .srt file — no subtitle blocks found.");
        setStatusMessage("⚠ Invalid or empty Original .srt file — no subtitle blocks found.");
        setStatusType("error");
        return;
      }

      setOriginalSegments(parsed);
      setShowOriginal(true);

      if (segments.length > 0) {
        setSegments((prev) => alignSRTSegments(parsed, prev));
        const validation = validateSRTComparison(parsed, segments);
        if (!validation.isMatch || validation.severity === "error") {
          setSrtError(validation.message);
          setStatusMessage(validation.message);
          setStatusType("error");
          return;
        }
        if (validation.severity === "warning") {
          setSrtError(validation.message);
          setStatusMessage(validation.message);
          setStatusType("warning");
          return;
        }
        setSrtError(null);
        setStatusMessage(validation.message);
        setStatusType("success");
      } else {
        setSrtError(null);
        setStatusMessage(`Original .srt loaded (${parsed.length} segments) · Now upload Translated .srt`);
        setStatusType("info");
      }
    },
    [segments]
  );

  const postSynthesizeForSegment = useCallback(
    (seg: DubbingSegment, speedOverride?: number) => {
      if (!ttsWorkerRef.current) return;
      const curSettings = settingsRef.current;
      const effectiveSpeed =
        speedOverride ?? (seg.speed === "auto" ? curSettings.speed : seg.speed);
      ttsWorkerRef.current.postMessage({
        type: "SYNTHESIZE",
        payload: {
          segmentId: seg.id,
          text: seg.text,
          lang: curSettings.lang,
          voice: seg.voice ?? curSettings.voice,
          speed: effectiveSpeed,
          steps: seg.steps ?? curSettings.steps,
        },
      });
    },
    []
  );

  const pumpTtsQueue = useCallback(() => {
    if (ttsQueueRef.current.length === 0) {
      isProcessingQueueRef.current = false;
      return;
    }
    const nextItem = ttsQueueRef.current.shift()!;
    const seg = segmentsRef.current.find((s) => s.id === nextItem.id);
    if (!seg) {
      pumpTtsQueue();
      return;
    }
    isProcessingQueueRef.current = true;
    postSynthesizeForSegment(seg, nextItem.speedOverride);
  }, [postSynthesizeForSegment]);
  pumpTtsQueueRef.current = pumpTtsQueue;

  const generateTTS = useCallback(
    (segId: number, speedOverride?: number) => {
      if (!modelReady) {
        setShowDownloadModal(true);
        return;
      }
      const seg = segmentsRef.current.find((s) => s.id === segId);
      if (!seg || !ttsWorkerRef.current) return;
      if (speedOverride !== undefined) {
        autoFitAttemptedRef.current.add(segId);
      } else {
        autoFitAttemptedRef.current.delete(segId);
      }
      setSegments((prev) =>
        prev.map((s) =>
          s.id === segId ? { ...s, syncStatus: "generating" } : s
        )
      );
      postSynthesizeForSegment(seg, speedOverride);
    },
    [modelReady, postSynthesizeForSegment]
  );

  const generateAllTTS = useCallback(() => {
    if (!modelReady) {
      setShowDownloadModal(true);
      return;
    }
    const current = segmentsRef.current;
    if (current.length === 0) return;
    if (current.some((s) => s.syncStatus === "generating")) return;
    autoFitAttemptedRef.current.clear();
    setSegments((prev) =>
      prev.map((s) => ({ ...s, syncStatus: "generating" }))
    );
    ttsQueueRef.current = current.map((s) => ({ id: s.id }));
    setStatusMessage(`Generating TTS (0 / ${current.length}) · Please wait...`);
    setTtsProgress(1);
    if (!isProcessingQueueRef.current) {
      pumpTtsQueue();
    }
  }, [modelReady, pumpTtsQueue]);

  const handleAutoFreezeZoomAll = useCallback(() => {
    const current = segmentsRef.current;
    if (current.some((s) => s.syncStatus === "generating")) return;
    const overruns = getOverrunSegments(current);
    if (overruns.length === 0) return;
    setSegments((prev) =>
      prev.map((s) =>
        s.syncStatus === "overrun"
          ? { ...s, freezeExtend: true, shortSpeedUp: false }
          : s
      )
    );
    setStatusMessage(
      `Enabled Freeze+Zoom on ${overruns.length} overrunning segment(s)`
    );
    setStatusType("success");
  }, []);

  const handleToggleAllFreezeOverruns = useCallback(() => {
    const current = segmentsRef.current;
    if (current.some((s) => s.syncStatus === "generating")) return;
    const hasActive = current.some((s) => s.freezeExtend);
    const hasUnfrozenOverruns = current.some(
      (s) => s.syncStatus === "overrun" && !s.freezeExtend
    );
    if (hasActive && !hasUnfrozenOverruns) {
      setSegments((prev) => prev.map((s) => ({ ...s, freezeExtend: false })));
      setStatusMessage("Cleared Freeze+Zoom across all segments");
      setStatusType("info");
    } else {
      handleAutoFreezeZoomAll();
    }
  }, [handleAutoFreezeZoomAll]);

  const handleAutoSpeedUpAllShort = useCallback(() => {
    const current = segmentsRef.current;
    if (current.some((s) => s.syncStatus === "generating")) return;
    const shorts = current.filter(
      (s) => s.syncStatus === "short" && computeShortSpeedFactor(s) > 1.03
    );
    if (shorts.length === 0) return;
    setSegments((prev) =>
      prev.map((s) =>
        s.syncStatus === "short" && computeShortSpeedFactor(s) > 1.03
          ? { ...s, shortSpeedUp: true, freezeExtend: false }
          : s
      )
    );
    setStatusMessage(
      `Enabled Auto Speed-Up on ${shorts.length} short segment(s)`
    );
    setStatusType("success");
  }, []);

  const handleToggleAllSpeedUpShort = useCallback(() => {
    const current = segmentsRef.current;
    if (current.some((s) => s.syncStatus === "generating")) return;
    const hasActive = current.some((s) => s.shortSpeedUp);
    const hasUnspedShort = current.some(
      (s) => s.syncStatus === "short" && !s.shortSpeedUp && computeShortSpeedFactor(s) > 1.03
    );
    if (hasActive && !hasUnspedShort) {
      setSegments((prev) => prev.map((s) => ({ ...s, shortSpeedUp: false })));
      setStatusMessage("Cleared Short Video Speed-Up across all segments");
      setStatusType("info");
    } else {
      handleAutoSpeedUpAllShort();
    }
  }, [handleAutoSpeedUpAllShort]);

  const handleManualVideoSpeedChange = useCallback(
    (id: number, videoSpeed: number | undefined) => {
      const isAuto = settingsRef.current?.autoSyncEnabled !== false;
      setSegments((prev) =>
        prev.map((s) => {
          if (s.id !== id) return s;
          return computeSyncStatus(
            { ...s, manualVideoSpeed: videoSpeed },
            isAuto
          );
        })
      );
    },
    []
  );

  const handleApplyAllVideoSpeed = useCallback(
    (videoSpeed: number | undefined) => {
      const isAuto = settingsRef.current?.autoSyncEnabled !== false;
      setSegments((prev) =>
        prev.map((s) =>
          computeSyncStatus({ ...s, manualVideoSpeed: videoSpeed }, isAuto)
        )
      );
      setStatusMessage(
        videoSpeed === undefined
          ? "Reset all segments to Smart Auto video speed"
          : `Set video playback speed to ${videoSpeed.toFixed(2)}× across all segments`
      );
      setStatusType("info");
    },
    []
  );

  const handleAutoFitSegment = useCallback(
    (segId: number) => {
      const seg = segmentsRef.current.find((s) => s.id === segId);
      if (!seg || seg.syncStatus === "generating") return;
      const newSpeed = computeAutoFitSpeed(seg);
      autoFitAttemptedRef.current.add(segId);
      setSegments((prev) =>
        prev.map((s) => (s.id === segId ? { ...s, speed: newSpeed } : s))
      );
      generateTTS(segId, newSpeed);
    },
    [generateTTS]
  );

  const handleFitAllOverrunsTTS = useCallback(() => {
    const current = segmentsRef.current;
    if (current.some((s) => s.syncStatus === "generating")) return;
    const overruns = current.filter((s) => s.syncStatus === "overrun");
    if (overruns.length === 0) return;

    const speedMap = new Map<number, number>();
    for (const s of overruns) {
      autoFitAttemptedRef.current.add(s.id);
      speedMap.set(s.id, computeAutoFitSpeed(s));
    }

    setSegments((prev) =>
      prev.map((s) => {
        const nextSpeed = speedMap.get(s.id);
        return nextSpeed !== undefined
          ? { ...s, speed: nextSpeed, syncStatus: "generating" }
          : s;
      })
    );

    ttsQueueRef.current = overruns.map((s) => ({
      id: s.id,
      speedOverride: speedMap.get(s.id),
    }));
    setStatusMessage(`Fitting TTS speed on ${overruns.length} overrunning segment(s)...`);
    setTtsProgress(1);
    if (!isProcessingQueueRef.current) {
      pumpTtsQueue();
    }
  }, [pumpTtsQueue]);

  const handleAutoSyncAllOverruns = useCallback(() => {
    handleFitAllOverrunsTTS();
  }, [handleFitAllOverrunsTTS]);

  const handleExport = useCallback(
    async (format: ExportFormat) => {
      const downloadBlob = async (blob: Blob, filename: string, mimeType: string) => {
        const win = window as unknown as {
          ElectronAPI?: {
            saveFile: (opts: {
              filename: string;
              mimeType: string;
              base64Data?: string;
              binaryData?: Uint8Array;
            }) => Promise<boolean>;
          };
        };

        // Native Windows PC desktop save dialog (zero-copy binary transfer)
        if (win.ElectronAPI?.saveFile) {
          const binaryData = new Uint8Array(await blob.arrayBuffer());
          await win.ElectronAPI.saveFile({ filename, mimeType, binaryData });
          return;
        }

        // Standard browser download
        const url = URL.createObjectURL(blob);
        const a = document.createElement("a");
        a.href = url;
        a.download = filename;
        document.body.appendChild(a);
        a.click();
        a.remove();
        setTimeout(() => URL.revokeObjectURL(url), 15000);
      };

      if (format === "srt") {
        if (segments.length === 0) {
          setStatusMessage("No subtitle segments loaded to export as .srt");
          setStatusType("warning");
          return;
        }
        const srtContent = exportSRT(segments);
        const blob = new Blob([srtContent], {
          type: "text/plain;charset=utf-8",
        });
        await downloadBlob(blob, "edited_hindi_dubbing.srt", "text/plain;charset=utf-8");
        setStatusMessage("Exported edited script (.srt) successfully!");
        setStatusType("success");
        return;
      }

      if (
        segments.length === 0 &&
        !mediaFile &&
        !bgAudioBufferRef.current
      ) {
        setStatusMessage("Upload media, segments, or UVR background audio before exporting.");
        setStatusType("warning");
        return;
      }

      setIsExporting(true);
      setExportFormatState(format);
      setExportProgress(5);
      setExportStage("Preparing audio & timeline tracks...");
      setExportStartedAtMs(Date.now());
      setStatusMessage("Exporting...");
      try {

        // Ensure original media audio is decoded if needed (e.g. pre-dubbed video + UVR BG mode)
        let origBuf = originalAudioBufferRef.current;
        const effectiveOrigVol =
          segments.length === 0 && originalVolume <= 0.01 && mediaFile
            ? 1.0
            : originalVolume;
        let fallbackFfmpegOrigMix = false;

        const hasAnyTimelineEdits =
          getFreezePoints(segments).length > 0 || getSpeedUpRanges(segments).length > 0;
        if ((!origBuf || origBuf.sampleRate < 44100) && mediaFile && effectiveOrigVol > 0.005) {
          const useNativeStreamMix =
            format === "mp4" &&
            !hasAnyTimelineEdits &&
            Boolean(mediaDiskPathRef.current) &&
            Boolean(hardwareProfile?.nativeFfmpegAvailable) &&
            mediaFile.size > 350 * 1024 * 1024;
          if (useNativeStreamMix) {
            // Avoid loading multi-GB MP4 into Chromium RAM; native FFmpeg mixes full-bandwidth [0:a] directly on disk
            fallbackFfmpegOrigMix = true;
          } else if (!origBuf || (!mediaDiskPathRef.current && origBuf.sampleRate < 44100)) {
            try {
              setExportStage("Decoding full-bandwidth media audio...");
              const ctx = audioContextRef.current ?? new AudioContext();
              audioContextRef.current = ctx;
              const mediaArr = await mediaFile.arrayBuffer();
              origBuf = await ctx.decodeAudioData(mediaArr);
              originalAudioBufferRef.current = origBuf;
            } catch {
              // If browser AudioContext cannot decode container audio codec directly, let FFmpeg mix [0:a]
              fallbackFfmpegOrigMix = format === "mp4";
            }
          }
        }

        const effectiveDuration = Math.max(
          duration || 0,
          origBuf?.duration ?? 0,
          bgAudioBufferRef.current?.duration ?? 0
        );

        const bgArg =
          bgAudioBufferRef.current && bgAudioConfig?.enabled
            ? { buffer: bgAudioBufferRef.current, config: bgAudioConfig }
            : undefined;
        const origArg =
          !fallbackFfmpegOrigMix && origBuf && effectiveOrigVol > 0.005
            ? { buffer: origBuf, volume: effectiveOrigVol }
            : undefined;

        const preferredRate =
          origBuf && origBuf.sampleRate >= 44100
            ? Math.min(48000, origBuf.sampleRate)
            : bgAudioBufferRef.current && bgAudioBufferRef.current.sampleRate >= 44100
            ? Math.min(48000, bgAudioBufferRef.current.sampleRate)
            : 44100;

        setExportStage("Stitching dubbed audio & UVR background (Background Worker)...");
        let wav: ArrayBuffer;
        try {
          if (origBuf) await audioDspWorker.cacheMediaAudio(origBuf);
          if (bgAudioBufferRef.current) await audioDspWorker.cacheBgAudio(bgAudioBufferRef.current);
          const plan = prepareExportTimelinePlan(
            segments,
            effectiveDuration,
            bgAudioBufferRef.current?.duration ?? 0,
            origBuf?.duration ?? 0
          );
          wav = await audioDspWorker.stitchWav({
            segments,
            getStartAt: plan.getStartAt,
            chunks: plan.chunks,
            sourceSpan: plan.sourceSpan,
            renderDuration: plan.renderDuration,
            sampleRate: preferredRate,
            bgConfig: bgArg?.config,
            origVolume: origArg?.volume ?? 0,
          });
        } catch {
          wav = await stitchAudio(
            segments,
            effectiveDuration,
            preferredRate,
            bgArg,
            origArg
          );
        }

        if (format === "wav") {
          setExportProgress(100);
          setExportStage("Preparing WAV download...");
          const blob = new Blob([wav], { type: "audio/wav" });
          await downloadBlob(blob, "dubbed_audio.wav", "audio/wav");
        } else if (format === "mp4" && mediaFile) {
          setExportProgress(12);
          const diskPath = mediaDiskPathRef.current;
          const isNativeDesktopExport = Boolean(
            diskPath && hardwareProfile?.nativeFfmpegAvailable
          );
          setExportStage(
            isNativeDesktopExport
              ? "Preparing native GPU/multi-core FFmpeg export..."
              : "Initializing FFmpeg.wasm..."
          );
          const freezePoints = getFreezePoints(segments);
          const speedUpRanges = getSpeedUpRanges(segments);
          const maxSegEnd = segments.reduce((m, s) => Math.max(m, s.endTime), 0);
          const sourceSpan = Math.max(effectiveDuration, maxSegEnd);
          const timelineChunks =
            freezePoints.length > 0 || speedUpRanges.length > 0
              ? buildTimelineChunks(freezePoints, speedUpRanges, sourceSpan)
              : [];
          const expectedOutDur =
            timelineChunks.length > 0
              ? timelineChunks[timelineChunks.length - 1].outputEnd
              : Math.max(1, effectiveDuration);

          const activeDims = mediaPreviewRef.current?.getVideoDimensions?.();
          let dims = activeDims || { width: 1920, height: 1080 };
          if (!activeDims && mediaURL) {
            dims = await new Promise<{ width: number; height: number }>((resolve) => {
              const v = document.createElement("video");
              v.src = mediaURL;
              v.onloadedmetadata = () =>
                resolve({
                  width: v.videoWidth || 1920,
                  height: v.videoHeight || 1080,
                });
              v.onerror = () => resolve({ width: 1920, height: 1080 });
            });
          }

          const activeFraming = videoFramingRef.current;
          const activeOverlays = textOverlaysRef.current;
          const targetDims = resolveTargetDimensions(
            activeFraming.preset,
            dims,
            activeFraming.sourceCrop
          );
          const renderedOverlays =
            activeOverlays.length > 0
              ? await renderAllOverlaysToPng(
                  activeOverlays,
                  targetDims.width,
                  targetDims.height,
                  expectedOutDur
                )
              : [];

          const presetSuffix =
            activeFraming.preset === "original" ? "video" : activeFraming.preset;
          const outFilename = `dubbed_${presetSuffix}.mp4`;

          if (freezePoints.length > 0 || speedUpRanges.length > 0) {
            setStatusMessage(
              `Rendering MP4 (${freezePoints.length} freeze, ${speedUpRanges.length} speed-up across ${timelineChunks.length} chunks)...`
            );
          }

          const outcome = await muxAndExportVideo(
            mediaFile,
            wav,
            fallbackFfmpegOrigMix,
            effectiveOrigVol,
            freezePoints,
            dims,
            (pct, stage) => {
              setExportProgress(pct);
              if (stage) setExportStage(stage);
            },
            expectedOutDur,
            speedUpRanges,
            effectiveDuration > 0 ? effectiveDuration : undefined,
            {
              inputPath: diskPath || undefined,
              videoEncoder: settingsRef.current?.videoEncoder ?? "auto",
              gpuMode: settingsRef.current?.gpuMode ?? "auto",
              exportQuality: settingsRef.current?.exportQuality ?? "fast",
              cpuThreads: settingsRef.current?.cpuThreads ?? 0,
              nativeFfmpegAvailable: Boolean(hardwareProfile?.nativeFfmpegAvailable),
              defaultFilename: outFilename,
              framing: activeFraming,
              renderedOverlays,
            }
          );
          if (outcome.canceled) {
            setStatusMessage("Export cancelled.");
            setStatusType("info");
            return;
          }
          if (outcome.blob && !outcome.savedToDisk) {
            await downloadBlob(outcome.blob, outFilename, "video/mp4");
          } else if (outcome.savedToDisk) {
            setStatusMessage(
              `Export saved natively via ${outcome.encoder || "FFmpeg"}!`
            );
            setStatusType("success");
            return;
          }
        }
        setStatusMessage("Export complete!");
        setStatusType("success");
      } catch (err: unknown) {
        const msg =
          err instanceof Error
            ? err.message
            : typeof (err as any)?.message === "string"
            ? (err as any).message
            : typeof err === "string"
            ? err
            : JSON.stringify(err) || "Unknown export error";
        setStatusMessage("Export failed: " + msg);
        setStatusType("error");
      } finally {
        setIsExporting(false);
        setExportProgress(0);
        setExportStage("");
        setExportStartedAtMs(null);
      }
    },
    [segments, duration, mediaFile, mediaURL, originalVolume, bgAudioConfig, hardwareProfile]
  );

  const handlePreviewSegment = useCallback(
    (segId: number) => {
      const seg = segments.find((s) => s.id === segId);
      if (!seg) return;
      if (seg.audioBuffer) {
        setActiveSegmentId(seg.id);
        if (mediaFile && mediaPreviewRef.current) {
          mediaPreviewRef.current.previewSegment(seg);
        } else {
          playAudioBuffer(seg.audioBuffer);
        }
        return;
      }
      setActiveSegmentId(seg.id);
      pendingPreviewIdRef.current = segId;
      generateTTS(segId);
    },
    [segments, mediaFile, playAudioBuffer, generateTTS]
  );

  const handleSearchMatch = useCallback(
    (index: number) => {
      if (segments[index]) setSearchHighlightId(segments[index].id);
    },
    [segments]
  );

  const handleReplaceAll = useCallback((find: string, replace: string) => {
    if (!find) return;
    const escaped = find.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const regex = new RegExp(escaped, "gi");
    setSegments((prev) =>
      prev.map((s) => ({
        ...s,
        text: s.text.replace(regex, replace),
      }))
    );
  }, []);

  const handleOpenVoiceSamples = useCallback(() => setShowVoiceSamples(true), []);

  const handleTextChange = useCallback((id: number, text: string) => {
    autoFitAttemptedRef.current.delete(id);
    setSegments((prev) =>
      prev.map((s) =>
        s.id === id
          ? {
              ...s,
              text,
              audioBuffer: undefined,
              audioDuration: undefined,
              freezeExtend: false,
              shortSpeedUp: false,
              syncStatus: "pending",
            }
          : s
      )
    );
  }, []);

  const handleVoiceChange = useCallback((id: number, voice: string) => {
    autoFitAttemptedRef.current.delete(id);
    setSegments((prev) =>
      prev.map((s) =>
        s.id === id
          ? {
              ...s,
              voice,
              audioBuffer: undefined,
              audioDuration: undefined,
              freezeExtend: false,
              shortSpeedUp: false,
              syncStatus: "pending",
            }
          : s
      )
    );
  }, []);

  const handleSpeedChange = useCallback((id: number, speed: number | "auto") => {
    autoFitAttemptedRef.current.delete(id);
    setSegments((prev) =>
      prev.map((s) =>
        s.id === id
          ? {
              ...s,
              speed,
              audioBuffer: undefined,
              audioDuration: undefined,
              freezeExtend: false,
              shortSpeedUp: false,
              syncStatus: "pending",
            }
          : s
      )
    );
  }, []);

  const handleStepsChange = useCallback((id: number, steps: number) => {
    setSegments((prev) =>
      prev.map((s) => (s.id === id ? { ...s, steps } : s))
    );
  }, []);

  const handleSelectSegment = useCallback((id: number, selected: boolean) => {
    setSegments((prev) =>
      prev.map((s) => (s.id === id ? { ...s, selected } : s))
    );
  }, []);

  const handleToggleFreezeExtend = useCallback((id: number) => {
    setSegments((prev) =>
      prev.map((s) =>
        s.id === id
          ? { ...s, freezeExtend: !s.freezeExtend, shortSpeedUp: false }
          : s
      )
    );
  }, []);

  const handleToggleShortSpeedUp = useCallback((id: number) => {
    setSegments((prev) =>
      prev.map((s) =>
        s.id === id
          ? { ...s, shortSpeedUp: !s.shortSpeedUp, freezeExtend: false }
          : s
      )
    );
  }, []);

  const handleAddManualFreeze = useCallback((id: number, atTime: number, dur: number) => {
    setSegments((prev) =>
      prev.map((s) => {
        if (s.id !== id) return s;
        const existing = s.manualFreezes ?? [];
        return {
          ...s,
          manualFreezes: [
            ...existing,
            {
              id: `${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
              atTime,
              duration: dur,
            },
          ],
        };
      })
    );
  }, []);

  const handleRemoveManualFreeze = useCallback((id: number, freezeId: string) => {
    setSegments((prev) =>
      prev.map((s) =>
        s.id === id
          ? {
              ...s,
              manualFreezes: (s.manualFreezes ?? []).filter((m) => m.id !== freezeId),
            }
          : s
      )
    );
  }, []);

  const handleSnapToOriginal = useCallback(
    (id: number) => {
      const dualStem = getDualStemContext();
      setSegments((prev) =>
        prev.map((s) => {
          if (s.id !== id || s.originalStartTime === undefined) return s;
          const newStart = s.originalStartTime;
          const newEnd = s.originalEndTime ?? s.endTime;
          const buf = originalAudioBufferRef.current;
          let wa = s.waveformAnalysis;
          if (buf) {
            const m = analyzeAudioRange(buf, newStart, newEnd, undefined, dualStem);
            wa = {
              ...wa,
              origSpeechStart: m.speechStart,
              origSpeechEnd: m.speechEnd,
              origSpeechDuration: m.speechDuration,
              origActiveSpeechDur: m.activeSpeechDur,
              origLeadingSilence: m.leadingSilence,
              origSilenceAfter: m.silenceAfter,
              origInternalPauses: m.internalPauses,
              origAvgRMS: m.avgRMS,
              usedUvrSubtraction: Boolean(dualStem),
            };
          }
          return computeSyncStatus(
            {
              ...s,
              startTime: newStart,
              endTime: newEnd,
              waveformAnalysis: wa,
            },
            settingsRef.current?.autoSyncEnabled !== false
          );
        })
      );
    },
    [getDualStemContext]
  );

  const handleDeleteSegment = useCallback((id: number) => {
    setSegments((prev) => prev.filter((s) => s.id !== id));
  }, []);

  const handleToggleShowOriginal = useCallback(() => setShowOriginal((p) => !p), []);

  const handleSegmentRegionUpdate = useCallback(
    (id: number, start: number, end: number) => {
      const dualStem = getDualStemContext();
      setSegments((prev) =>
        prev.map((s) => {
          if (s.id !== id) return s;
          const buf = originalAudioBufferRef.current;
          let wa = s.waveformAnalysis;
          if (buf) {
            const m = analyzeAudioRange(buf, start, end, undefined, dualStem);
            wa = {
              ...wa,
              origSpeechStart: m.speechStart,
              origSpeechEnd: m.speechEnd,
              origSpeechDuration: m.speechDuration,
              origActiveSpeechDur: m.activeSpeechDur,
              origLeadingSilence: m.leadingSilence,
              origSilenceAfter: m.silenceAfter,
              origInternalPauses: m.internalPauses,
              origAvgRMS: m.avgRMS,
              usedUvrSubtraction: Boolean(dualStem),
            };
          }
          const updatedSeg: DubbingSegment = {
            ...s,
            startTime: start,
            endTime: end,
            waveformAnalysis: wa,
          };
          return computeSyncStatus(
            updatedSeg,
            settingsRef.current?.autoSyncEnabled !== false
          );
        })
      );
    },
    [getDualStemContext]
  );

  const handleAddFreezeAtTime = useCallback((atTime: number, freezeDur: number) => {
    const curSegs = segmentsRef.current;
    if (curSegs.length === 0) return;
    const targetSeg =
      curSegs.find((s) => atTime >= s.startTime && atTime <= s.endTime) ??
      curSegs.reduce((best, cur) =>
        Math.abs((cur.startTime + cur.endTime) / 2 - atTime) <
        Math.abs((best.startTime + best.endTime) / 2 - atTime)
          ? cur
          : best
      );
    const clampedAt = Math.max(
      targetSeg.startTime,
      Math.min(targetSeg.endTime, atTime)
    );
    setSegments((prev) =>
      prev.map((s) => {
        if (s.id !== targetSeg.id) return s;
        return {
          ...s,
          freezeExtend: true,
          manualFreezes: [
            ...(s.manualFreezes ?? []),
            {
              id: `${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
              atTime: clampedAt,
              duration: freezeDur,
            },
          ],
        };
      })
    );
    setActiveSegmentId(targetSeg.id);
    setStatusMessage(
      `Added ${freezeDur.toFixed(1)}s Freeze+Zoom at ${atTime.toFixed(1)}s (Segment #${targetSeg.id})`
    );
  }, []);

  // ─── Render ───────────────────────────────────────────────────────────────
  return (
    <div
      className="flex flex-col min-h-screen text-[#F5F5F7]"
    >
      <TopBar
        onMediaUpload={handleMediaUpload}
        onTranslatedSRTUpload={handleTranslatedSRT}
        onOriginalSRTUpload={handleOriginalSRT}
        onBackgroundAudioUpload={handleBackgroundAudioUpload}
        onClearBackgroundAudio={handleClearBackgroundAudio}
        bgAudioName={bgAudioConfig?.fileName}
        settings={settings}
        onSettingsChange={handleSettingsChange}
        onOpenVoiceSamples={handleOpenVoiceSamples}
        onExport={handleExport}
        onOpenExportModal={() => setShowExportModal(true)}
        activePresetLabel={PLATFORM_PRESETS[videoFraming.preset]?.shortLabel}
        hasMedia={!!mediaFile}
        hasVideo={isVideo}
        hasSegments={segments.length > 0}
        isExporting={isExporting}
        hardwareProfile={hardwareProfile}
        activeTtsBackend={activeTtsBackend}
        isSwitchingGpu={isSwitchingGpu}
        onGpuModeChange={handleGpuModeChange}
        onPcSpecsChange={handlePcSpecsChange}
        onOpenModelsFolder={handleOpenModelsFolder}
        onRelaunchForGpu={handleRelaunchForGpu}
      />

      <div
        style={{
          flex: 1,
          display: "flex",
          flexDirection: "column",
        }}
      >
        {/* Media Preview (collapsible) */}
        <div className="px-3 sm:px-4 pt-3">
          <MediaPreview
          ref={mediaPreviewRef}
          mediaFile={mediaFile}
          mediaURL={mediaURL}
          isVideo={isVideo}
          segments={segments}
          currentTime={currentTime}
          onTimeUpdate={setCurrentTime}
          onDurationChange={setDuration}
          originalVolume={originalVolume}
          onOriginalVolumeChange={setOriginalVolume}
          bgAudioConfig={bgAudioConfig}
          bgTimelineBuffer={bgTimelineBuffer}
          onBgConfigChange={handleBgConfigChange}
          onBgAutoAlign={handleBgAutoAlign}
          onAddFreezeAtTime={handleAddFreezeAtTime}
          framing={videoFraming}
          onFramingChange={handleFramingChange}
          textOverlays={textOverlays}
          onTextOverlaysChange={setTextOverlays}
          />
        </div>

        {/* Waveform Timeline */}
        <div className="px-3 sm:px-4 pt-3">
          <WaveformTimeline
            mediaURL={mediaURL}
            waveformPeaks={waveformPeaks}
            waveformDuration={waveformDuration}
            waveformAudioUrl={waveformAudioUrl}
            deferWebAudioLoad={isExtractingAudio}
            segments={segments}
            currentTime={currentTime}
            onSeek={setCurrentTime}
            onSegmentClick={setActiveSegmentId}
            onSegmentRegionUpdate={handleSegmentRegionUpdate}
            onAudioBufferReady={runDeepWaveformAnalysis}
          />
        </div>

        {/* Search + Status Bar */}
        <div className="px-3 sm:px-4 pt-2">
          <SearchAndStatusBar
            segments={segments}
            onSearchMatch={handleSearchMatch}
            onReplaceAll={handleReplaceAll}
            statusMessage={statusMessage}
            statusType={statusType}
            ctaLabel={ctaLabel}
            onCtaClick={() => {
              if (ctaLabel.includes("Download Model")) setShowDownloadModal(true);
              else if (ctaLabel.includes("Generate")) generateAllTTS();
              else if (ctaLabel.includes("Auto-Sync")) handleAutoSyncAllOverruns();
              else if (ctaLabel.includes("Download")) handleExport("wav");
            }}
            secondaryCtaLabel={(() => {
              const hasUnfinished = segments.some(
                (s) => s.syncStatus === "pending" || s.syncStatus === "generating"
              );
              if (hasUnfinished) return undefined;
              if (getOverrunSegments(segments).some((s) => !s.freezeExtend)) {
                return "⏸ Auto Freeze+Zoom All";
              }
              return undefined;
            })()}
            onSecondaryCtaClick={handleAutoFreezeZoomAll}
            secondaryCtaLabel2={(() => {
              const hasUnfinished = segments.some(
                (s) => s.syncStatus === "pending" || s.syncStatus === "generating"
              );
              if (hasUnfinished) return undefined;
              if (
                segments.some(
                  (s) =>
                    s.syncStatus === "short" &&
                    !s.shortSpeedUp &&
                    computeShortSpeedFactor(s) > 1.03
                )
              ) {
                return "⚡ Auto Speed-Up All Short";
              }
              return undefined;
            })()}
            onSecondaryCtaClick2={handleAutoSpeedUpAllShort}
            onFitAllOverrunsTTS={handleFitAllOverrunsTTS}
            onToggleAllFreezeOverruns={handleToggleAllFreezeOverruns}
            onToggleAllSpeedUpShort={handleToggleAllSpeedUpShort}
            onApplyAllVideoSpeed={handleApplyAllVideoSpeed}
            isLoading={
              isDownloadingModel ||
              segments.some((s) => s.syncStatus === "generating") ||
              (ttsProgress > 0 && ttsProgress < 100)
            }
            ttsProgress={ttsProgress}
            onDismissStatus={() => setStatusType("info")}
          />
        </div>

        {/* Segment List */}
        <div className="flex flex-col px-3 sm:px-4 pt-3 pb-10">
          <div className="apple-card rounded-2xl overflow-hidden">
            <SegmentList
            segments={segments}
            currentTime={currentTime}
            activeSegmentId={activeSegmentId}
            showOriginal={showOriginal}
            settings={settings}
            onTextChange={handleTextChange}
            onVoiceChange={handleVoiceChange}
            onSpeedChange={handleSpeedChange}
            onStepsChange={handleStepsChange}
            onSelect={handleSelectSegment}
            onPreviewSegment={handlePreviewSegment}
            onRegenerateSegment={generateTTS}
            onAutoFitSegment={handleAutoFitSegment}
            onToggleFreezeExtend={handleToggleFreezeExtend}
            onToggleShortSpeedUp={handleToggleShortSpeedUp}
            onManualVideoSpeedChange={handleManualVideoSpeedChange}
            onAddManualFreeze={handleAddManualFreeze}
            onRemoveManualFreeze={handleRemoveManualFreeze}
            onSnapToOriginal={handleSnapToOriginal}
            onDeleteSegment={handleDeleteSegment}
            onToggleShowOriginalForSegment={handleToggleShowOriginal}
            onPushLastSentenceNext={handlePushLastSentenceNext}
            onPullFirstSentenceNext={handlePullFirstSentenceNext}
            searchHighlightId={searchHighlightId}
          />
          </div>
        </div>
      </div>

      <ModelDownloadModal
        isOpen={showDownloadModal}
        isDownloading={isDownloadingModel}
        isCached={isModelCached}
        error={modelError}
        stats={downloadStats}
        onStartDownload={handleStartModelDownload}
        onClose={() => setShowDownloadModal(false)}
      />

      <VoiceSamplesModal
        isOpen={showVoiceSamples}
        lang={settings.lang}
        defaultVoice={settings.voice}
        modelReady={modelReady}
        sampleText={sampleText}
        onSampleTextChange={(txt) => {
          setSampleText(txt);
          setCachedSampleVoices(new Set());
        }}
        loadingVoice={loadingSampleVoice}
        playingVoice={playingSampleVoice}
        cachedVoices={cachedSampleVoices}
        onPlaySample={handlePlayVoiceSample}
        onSelectDefaultVoice={(voice) => handleSettingsChange({ voice })}
        onOpenDownloadModel={() => setShowDownloadModal(true)}
        onClose={() => setShowVoiceSamples(false)}
      />

      <ExportProgressModal
        isOpen={isExporting}
        format={exportFormatState}
        progress={exportProgress}
        stage={exportStage}
        startedAtMs={exportStartedAtMs}
        onCancel={
          hardwareProfile?.nativeFfmpegAvailable && mediaDiskPathRef.current
            ? handleCancelExport
            : undefined
        }
      />

      <ExportModal
        isOpen={showExportModal}
        onClose={() => setShowExportModal(false)}
        onExport={handleExport}
        hasMedia={!!mediaFile}
        hasVideo={isVideo}
        hasSegments={segments.length > 0}
        hasBgAudio={Boolean(bgAudioConfig)}
        isExporting={isExporting}
        framing={videoFraming}
        onFramingChange={handleFramingChange}
        sourceDims={mediaPreviewRef.current?.getVideoDimensions?.() ?? null}
        textOverlays={textOverlays}
        freezeCount={getFreezePoints(segments).length}
        speedUpCount={getSpeedUpRanges(segments).length}
        hardwareProfile={hardwareProfile}
      />
    </div>
  );
}
