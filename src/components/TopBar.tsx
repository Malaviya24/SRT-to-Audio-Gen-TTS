"use client";
import React, { useRef, useState } from "react";
import { Upload, Download, ChevronDown, Mic2, Volume2, Zap, Music2, X, FileText, Cpu, RotateCw, FolderOpen, HardDrive, Film } from "lucide-react";
import {
  GlobalSettings,
  ExportFormat,
  ExportSpeedProfile,
  GpuComputeMode,
  SystemHardwareProfile,
  VideoEncoderMode,
} from "@/types/dubbing";

interface TopBarProps {
  onMediaUpload: (file: File) => void;
  onTranslatedSRTUpload: (content: string) => void;
  onOriginalSRTUpload: (content: string) => void;
  onBackgroundAudioUpload?: (file: File) => void;
  onClearBackgroundAudio?: () => void;
  bgAudioName?: string;
  settings: GlobalSettings;
  onSettingsChange: (s: Partial<GlobalSettings>) => void;
  onOpenVoiceSamples: () => void;
  onExport: (format: ExportFormat) => void;
  onOpenExportModal?: () => void;
  activePresetLabel?: string;
  hasMedia: boolean;
  hasVideo: boolean;
  hasSegments?: boolean;
  isExporting: boolean;
  hardwareProfile?: SystemHardwareProfile | null;
  activeTtsBackend?: string;
  isSwitchingGpu?: boolean;
  onGpuModeChange?: (mode: GpuComputeMode) => void;
  onPcSpecsChange?: (patch: { cpuThreads?: number; videoEncoder?: VideoEncoderMode; exportQuality?: ExportSpeedProfile }) => void;
  onOpenModelsFolder?: () => void;
  onRelaunchForGpu?: () => void;
}

const LANGUAGES = [
  { value: "hi", label: "Hindi" },
  { value: "en", label: "English" },
  { value: "ja", label: "Japanese" },
  { value: "ko", label: "Korean" },
  { value: "zh", label: "Chinese" },
];

const VOICES = [
  "M1", "M2", "M3", "M4", "M5",
  "F1", "F2", "F3", "F4", "F5",
];

const STEPS_OPTIONS = [5, 7, 10, 12];

const selectClass =
  "bg-white/[0.05] text-[#F5F5F7] border border-white/[0.09] rounded-lg px-2.5 py-1 text-xs focus:outline-none focus:border-[#0A84FF] cursor-pointer hover:bg-white/[0.08] hover:border-white/[0.16] transition-all";

function UploadPill({
  label,
  onClick,
}: {
  label: string;
  onClick: () => void;
  accept?: string;
}) {
  return (
    <button
      onClick={onClick}
      className="apple-btn flex items-center gap-1.5 px-3 py-1.5 rounded-full text-xs font-medium
                 text-[#B0B7C6] border border-white/[0.1]
                 bg-white/[0.04] hover:bg-white/[0.09] hover:border-[#0A84FF]/60 hover:text-white
                 shadow-[inset_0_1px_0_rgba(255,255,255,0.06)] whitespace-nowrap"
      title={`Upload ${label}`}
    >
      <Upload size={12} className="text-[#0A84FF]" />
      {label}
    </button>
  );
}

export default function TopBar({
  onMediaUpload,
  onTranslatedSRTUpload,
  onOriginalSRTUpload,
  onBackgroundAudioUpload,
  onClearBackgroundAudio,
  bgAudioName,
  settings,
  onSettingsChange,
  onOpenVoiceSamples,
  onExport,
  onOpenExportModal,
  activePresetLabel,
  hasMedia,
  hasVideo,
  hasSegments = false,
  isExporting,
  hardwareProfile,
  activeTtsBackend,
  isSwitchingGpu = false,
  onGpuModeChange,
  onPcSpecsChange,
  onOpenModelsFolder,
  onRelaunchForGpu,
}: TopBarProps) {
  const mediaInputRef = useRef<HTMLInputElement>(null);
  const translatedSRTInputRef = useRef<HTMLInputElement>(null);
  const originalSRTInputRef = useRef<HTMLInputElement>(null);
  const bgAudioInputRef = useRef<HTMLInputElement>(null);
  const [exportOpen, setExportOpen] = useState(false);
  const exportDropdownRef = useRef<HTMLDivElement>(null);
  const [gpuOpen, setGpuOpen] = useState(false);
  const gpuDropdownRef = useRef<HTMLDivElement>(null);

  /* ── File handlers ── */
  const handleMediaChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (file) onMediaUpload(file);
    e.target.value = "";
  };

  const handleBgAudioChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (file && onBackgroundAudioUpload) onBackgroundAudioUpload(file);
    e.target.value = "";
  };

  const readSRT = (file: File, cb: (content: string) => void) => {
    const reader = new FileReader();
    reader.onload = (ev) => cb(ev.target?.result as string);
    reader.readAsText(file, "utf-8");
  };

  const handleTranslatedSRTChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (file) readSRT(file, onTranslatedSRTUpload);
    e.target.value = "";
  };

  const handleOriginalSRTChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (file) readSRT(file, onOriginalSRTUpload);
    e.target.value = "";
  };

  /* ── Export & GPU dropdown close on outside click ── */
  React.useEffect(() => {
    if (!exportOpen && !gpuOpen) return;
    const handler = (e: MouseEvent) => {
      if (exportOpen && exportDropdownRef.current && !exportDropdownRef.current.contains(e.target as Node)) {
        setExportOpen(false);
      }
      if (gpuOpen && gpuDropdownRef.current && !gpuDropdownRef.current.contains(e.target as Node)) {
        setGpuOpen(false);
      }
    };
    document.addEventListener("mousedown", handler);
    return () => document.removeEventListener("mousedown", handler);
  }, [exportOpen, gpuOpen]);

  const handleExport = (format: ExportFormat) => {
    setExportOpen(false);
    onExport(format);
  };

  return (
    <header
      className="apple-glass sticky top-0 z-50 flex flex-wrap items-center justify-between gap-2 sm:gap-3 px-3 sm:px-5 py-2.5 border-b border-white/[0.08] shadow-[0_8px_32px_rgba(0,0,0,0.4)]"
    >
      {/* ── Left: logo + uploads ── */}
      <div className="flex flex-wrap items-center gap-2 sm:gap-2.5 min-w-0">
        {/* Logo */}
        <div className="flex items-center gap-2 mr-1.5">
          <div className="w-7 h-7 rounded-lg bg-gradient-to-br from-[#0A84FF] to-[#5E5CE6] flex items-center justify-center shadow-[0_2px_12px_rgba(10,132,255,0.35)]">
            <Mic2 size={14} className="text-white" />
          </div>
          <span className="font-semibold text-sm text-[#F5F5F7] tracking-tight">DubStudio</span>
        </div>

        {/* Hidden file inputs */}
        <input
          ref={mediaInputRef}
          type="file"
          accept="video/*,audio/*"
          className="hidden"
          onChange={handleMediaChange}
        />
        <input
          ref={translatedSRTInputRef}
          type="file"
          accept=".srt,text/plain"
          className="hidden"
          onChange={handleTranslatedSRTChange}
        />
        <input
          ref={originalSRTInputRef}
          type="file"
          accept=".srt,text/plain"
          className="hidden"
          onChange={handleOriginalSRTChange}
        />
        <input
          ref={bgAudioInputRef}
          type="file"
          accept="audio/*,.wav,.mp3,.flac,.m4a,.aac,.ogg"
          className="hidden"
          onChange={handleBgAudioChange}
        />

        <UploadPill label="Media" onClick={() => mediaInputRef.current?.click()} />
        <UploadPill label="Translated .srt" onClick={() => translatedSRTInputRef.current?.click()} />
        <UploadPill label="Original .srt" onClick={() => originalSRTInputRef.current?.click()} />
        {onBackgroundAudioUpload && (
          bgAudioName ? (
            <div
              className="flex items-center gap-1.5 px-2.5 py-1 rounded-full text-xs font-medium bg-[#5E5CE6]/20 text-[#BFDBFE] border border-[#5E5CE6]/50 whitespace-nowrap"
              title={`UVR No-Vocal Background: ${bgAudioName}`}
            >
              <Music2 size={12} className="text-[#818CF8] shrink-0" />
              <button
                type="button"
                onClick={() => bgAudioInputRef.current?.click()}
                className="max-w-[115px] truncate hover:text-white transition-colors"
                title="Replace UVR Background Audio"
              >
                {bgAudioName}
              </button>
              {onClearBackgroundAudio && (
                <button
                  type="button"
                  onClick={onClearBackgroundAudio}
                  className="text-white/60 hover:text-white ml-0.5"
                  title="Remove Background Audio"
                >
                  <X size={11} />
                </button>
              )}
            </div>
          ) : (
            <button
              type="button"
              onClick={() => bgAudioInputRef.current?.click()}
              className="apple-btn flex items-center gap-1.5 px-3 py-1.5 rounded-full text-xs font-medium
                         text-[#C4B5FD] border border-[#5E5CE6]/35
                         bg-[#5E5CE6]/10 hover:bg-[#5E5CE6]/20 hover:border-[#818CF8]/70 hover:text-white
                         whitespace-nowrap"
              title="Upload UVR No-Vocal Background Audio (BGM + SFX without vocals)"
            >
              <Music2 size={12} className="text-[#818CF8]" />
              BG Audio (UVR)
            </button>
          )
        )}
      </div>

      {/* ── Right: settings + export ── */}
      <div className="flex flex-wrap items-center gap-2 min-w-0">
        {/* Language */}
        <label className="flex items-center gap-1 text-xs text-[#8892A4]">
          <Mic2 size={12} />
          <select
            value={settings.lang}
            onChange={(e) => onSettingsChange({ lang: e.target.value })}
            className={selectClass}
          >
            {LANGUAGES.map((l) => (
              <option key={l.value} value={l.value}>{l.label}</option>
            ))}
          </select>
        </label>

        {/* Default Voice + Samples */}
        <div className="flex items-center gap-1">
          <select
            value={settings.voice}
            onChange={(e) => onSettingsChange({ voice: e.target.value })}
            className={selectClass}
            title="Default Voice for segments"
          >
            {VOICES.map((v) => (
              <option key={v} value={v}>Default: {v}</option>
            ))}
          </select>
          <button
            onClick={onOpenVoiceSamples}
            className="apple-btn flex items-center gap-1 px-2.5 py-1 rounded-lg text-xs font-medium text-[#E5E7EB] bg-white/[0.05] border border-white/[0.09] hover:border-[#0A84FF]/60 hover:bg-white/[0.1] whitespace-nowrap"
            title="Listen to sample voices"
          >
            <Volume2 size={12} className="text-[#0A84FF]" />
            Samples
          </button>
        </div>

        {/* Steps */}
        <label className="flex items-center gap-1 text-xs text-[#8892A4]">
          <span>Steps</span>
          <select
            value={settings.steps}
            onChange={(e) => onSettingsChange({ steps: Number(e.target.value) })}
            className={selectClass}
          >
            {STEPS_OPTIONS.map((s) => (
              <option key={s} value={s}>{s}</option>
            ))}
          </select>
        </label>

        {/* Speed */}
        <label className="flex items-center gap-1 text-xs text-[#8892A4]">
          <span>Speed</span>
          <input
            type="number"
            min={0.7}
            max={2.0}
            step={0.05}
            value={settings.speed}
            onChange={(e) => onSettingsChange({ speed: Number(e.target.value) })}
            className={`${selectClass} w-16 text-center`}
          />
        </label>

        {/* Auto Smart-Sync Engine Toggle */}
        <button
          onClick={() =>
            onSettingsChange({
              autoSyncEnabled: settings.autoSyncEnabled !== false ? false : true,
            })
          }
          className={`apple-btn flex items-center gap-1.5 px-3 py-1.5 rounded-full text-xs font-semibold border transition-all ${
            settings.autoSyncEnabled !== false
              ? "bg-emerald-950/70 text-emerald-300 border-emerald-500/50 shadow-[0_0_12px_rgba(16,185,129,0.25)]"
              : "bg-white/[0.04] text-[#8E95A5] border-white/[0.1] hover:text-white"
          }`}
          title="Auto Smart-Sync: Automatically analyzes speech waveform and applies Freeze+Zoom or Video Speed-Up without manual clicking"
        >
          <Zap
            size={12}
            className={
              settings.autoSyncEnabled !== false
                ? "text-emerald-400 fill-emerald-400 animate-pulse"
                : "text-[#8E95A5]"
            }
          />
          <span>Auto-Sync: {settings.autoSyncEnabled !== false ? "ON" : "OFF"}</span>
        </button>

        {/* GPU / CPU Performance Engine Switcher */}
        {onGpuModeChange && (
          <div className="relative" ref={gpuDropdownRef}>
            {(() => {
              const curMode: GpuComputeMode = settings.gpuMode ?? "auto";
              const modeShort =
                curMode === "auto"
                  ? "Auto"
                  : curMode === "high-performance"
                  ? "External GPU"
                  : curMode === "low-power"
                  ? "Integrated GPU"
                  : "CPU";
              return (
                <button
                  type="button"
                  onClick={() => setGpuOpen((o) => !o)}
                  className={`apple-btn flex items-center gap-1.5 px-2.5 py-1.5 rounded-full text-xs font-medium border transition-all whitespace-nowrap ${
                    curMode === "cpu"
                      ? "bg-amber-950/50 text-amber-200 border-amber-500/40"
                      : "bg-[#5E5CE6]/15 text-[#C4B5FD] border-[#5E5CE6]/45 hover:bg-[#5E5CE6]/25 hover:text-white"
                  }`}
                  title={`Compute Engine: ${activeTtsBackend || hardwareProfile?.activeBackendLabel || modeShort}`}
                >
                  <Cpu size={12} className={isSwitchingGpu ? "animate-spin text-[#5AC8FA]" : "text-[#818CF8]"} />
                  <span>{isSwitchingGpu ? "Switching GPU..." : `GPU: ${modeShort}`}</span>
                  <ChevronDown size={11} className={`transition-transform duration-150 ${gpuOpen ? "rotate-180" : ""}`} />
                </button>
              );
            })()}

            {gpuOpen && (
              <div className="animate-apple-slide apple-modal absolute right-0 top-full mt-2 rounded-2xl z-50 w-[356px] max-h-[82vh] overflow-y-auto p-3 space-y-2.5 text-xs">
                <div className="flex items-center justify-between border-b border-white/[0.08] pb-2">
                  <div className="min-w-0">
                    <div className="font-semibold text-[#F5F5F7] flex items-center gap-1.5">
                      <Cpu size={13} className="text-[#818CF8]" />
                      PC Specs &amp; Compute Engine
                    </div>
                    <div className="text-[10px] text-[#8E95A5] truncate" title={hardwareProfile?.cpuModel}>
                      {hardwareProfile?.cpuModel || `${hardwareProfile?.cpuCores ?? "Multi"} CPU Threads`}
                      {hardwareProfile?.ramGB ? ` · ${hardwareProfile.freeRamGB ?? hardwareProfile.ramGB}/${hardwareProfile.ramGB} GB RAM` : ""}
                    </div>
                  </div>
                  {onOpenModelsFolder && (
                    <button
                      type="button"
                      onClick={onOpenModelsFolder}
                      className="shrink-0 flex items-center gap-1 px-2 py-1 rounded-lg bg-white/[0.06] hover:bg-white/[0.12] text-[10px] text-[#B0B7C6] hover:text-white border border-white/[0.08]"
                      title="Open local offline AI models folder"
                    >
                      <FolderOpen size={11} />
                      Models
                    </button>
                  )}
                </div>

                {/* Active Runtime Summary */}
                <div className="rounded-xl bg-white/[0.04] border border-white/[0.07] px-2.5 py-2 space-y-1 text-[11px]">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[#8E95A5]">TTS Neural Model:</span>
                    <span className="text-emerald-300 font-medium truncate max-w-[195px]" title={activeTtsBackend || hardwareProfile?.activeBackendLabel}>
                      {activeTtsBackend || hardwareProfile?.activeBackendLabel || "Initializing..."}
                    </span>
                  </div>
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[#8E95A5] flex items-center gap-1"><HardDrive size={10} />Offline Mode:</span>
                    <span className={hardwareProfile?.offlineModelBundled ? "text-emerald-300 font-medium" : "text-cyan-300"}>
                      {hardwareProfile?.offlineModelBundled ? "Bundled Offline Ready" : "Local Browser Cache"}
                    </span>
                  </div>
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[#8E95A5] flex items-center gap-1"><Film size={10} />Video Engine:</span>
                    <span className={hardwareProfile?.nativeFfmpegAvailable ? "text-emerald-300 font-medium" : "text-[#C4B5FD]"}>
                      {hardwareProfile?.nativeFfmpegAvailable ? "Native FFmpeg (Disk Stream)" : "FFmpeg WASM Worker"}
                    </span>
                  </div>
                </div>

                {/* Detected GPU Power Comparison */}
                {hardwareProfile && (hardwareProfile.gpus.length > 0 || hardwareProfile.electronGpuDevices.length > 0) && (
                  <div className="space-y-1">
                    <div className="text-[10px] font-medium uppercase tracking-wider text-[#8E95A5]">
                      Detected GPUs (Power Comparison)
                    </div>
                    <div className="space-y-1 max-h-28 overflow-y-auto">
                      {hardwareProfile.gpus.map((g, idx) => (
                        <div
                          key={`${g.preference}-${idx}`}
                          className={`rounded-lg px-2.5 py-1.5 border text-[11px] flex items-center justify-between gap-2 ${
                            hardwareProfile.recommendedMode === g.preference
                              ? "bg-emerald-950/35 border-emerald-500/40"
                              : "bg-white/[0.03] border-white/[0.06]"
                          }`}
                        >
                          <div className="min-w-0">
                            <div className="text-[#F5F5F7] font-medium truncate">{g.name}</div>
                            <div className="text-[10px] text-[#8E95A5]">
                              {g.preference === "high-performance" ? "External / High-Perf" : "Integrated"} ·{" "}
                              {g.supportsFp16 ? "FP16 Fast" : "FP32"} · {g.maxBufferSizeMB}MB
                            </div>
                          </div>
                          <div className="shrink-0 text-right">
                            <div className="mono text-[10px] font-semibold text-cyan-300">
                              Score {g.powerScore}
                            </div>
                            {hardwareProfile.recommendedMode === g.preference && (
                              <span className="text-[9px] text-emerald-400 font-semibold">BEST AUTO</span>
                            )}
                          </div>
                        </div>
                      ))}

                      {hardwareProfile.gpus.length === 0 &&
                        hardwareProfile.electronGpuDevices
                          .filter((d) => d.vendorId !== 0x1414)
                          .map((d, i) => (
                            <div
                              key={`${d.vendorId}-${d.deviceId}-${i}`}
                              className="rounded-lg px-2.5 py-1.5 border border-white/[0.06] bg-white/[0.03] text-[11px]"
                            >
                              <div className="text-[#F5F5F7] truncate">{d.description}</div>
                              <div className="text-[10px] text-[#8E95A5]">
                                {d.vendorName} {d.active ? "· Active Display" : ""}
                              </div>
                            </div>
                          ))}
                    </div>
                  </div>
                )}

                {/* Manual / Auto GPU Selector */}
                <div className="space-y-1">
                  <div className="text-[10px] font-medium uppercase tracking-wider text-[#8E95A5]">
                    AI TTS GPU Execution Mode
                  </div>
                  <div className="grid grid-cols-2 gap-1.5">
                    {(
                      [
                        { id: "auto", label: "Auto (Best Power)" },
                        { id: "high-performance", label: "External GPU" },
                        { id: "low-power", label: "Integrated GPU" },
                        { id: "cpu", label: "CPU Threads" },
                      ] as const
                    ).map((opt) => {
                      const active = (settings.gpuMode ?? "auto") === opt.id;
                      return (
                        <button
                          key={opt.id}
                          type="button"
                          disabled={isSwitchingGpu}
                          onClick={() => {
                            onGpuModeChange(opt.id);
                          }}
                          className={`apple-btn px-2 py-1.5 rounded-lg text-[11px] font-medium border text-left transition-all disabled:opacity-50 ${
                            active
                              ? "bg-[#0A84FF]/25 border-[#0A84FF] text-white"
                              : "bg-white/[0.04] border-white/[0.08] text-[#B0B7C6] hover:bg-white/[0.09] hover:text-white"
                          }`}
                        >
                          {opt.label}
                        </button>
                      );
                    })}
                  </div>
                </div>

                {/* CPU Threads Spec Selector */}
                {onPcSpecsChange && (
                  <div className="space-y-1">
                    <div className="flex items-center justify-between text-[10px] font-medium uppercase tracking-wider text-[#8E95A5]">
                      <span>CPU Thread Allocation</span>
                      <span className="mono text-[#5AC8FA]">
                        {(settings.cpuThreads ?? 0) > 0
                          ? `${settings.cpuThreads} / ${hardwareProfile?.cpuCores ?? "?"}`
                          : `Auto (${hardwareProfile?.cpuCores ?? "Max"})`}
                      </span>
                    </div>
                    <div className="flex flex-wrap gap-1">
                      {Array.from(
                        new Set([
                          0,
                          2,
                          4,
                          8,
                          12,
                          hardwareProfile?.cpuCores ?? 8,
                        ])
                      )
                        .filter((t) => t === 0 || t <= (hardwareProfile?.cpuCores ?? 16))
                        .sort((a, b) => a - b)
                        .map((t) => {
                          const active = (settings.cpuThreads ?? 0) === t;
                          return (
                            <button
                              key={t}
                              type="button"
                              onClick={() => onPcSpecsChange({ cpuThreads: t })}
                              className={`apple-btn px-2 py-1 rounded-md text-[10px] font-medium border transition-all ${
                                active
                                  ? "bg-[#0A84FF]/25 border-[#0A84FF] text-white"
                                  : "bg-white/[0.04] border-white/[0.08] text-[#B0B7C6] hover:bg-white/[0.09]"
                              }`}
                            >
                              {t === 0 ? "Auto" : t === hardwareProfile?.cpuCores ? `All (${t})` : `${t}T`}
                            </button>
                          );
                        })}
                    </div>
                  </div>
                )}

                {/* Native Hardware Video Encoder + Quality Profile */}
                {onPcSpecsChange && hardwareProfile?.nativeFfmpegAvailable && (
                  <div className="space-y-1.5 border-t border-white/[0.07] pt-2">
                    <div className="text-[10px] font-medium uppercase tracking-wider text-[#8E95A5]">
                      Native Video Export Encoder &amp; Speed
                    </div>
                    <div className="grid grid-cols-2 gap-1">
                      {(
                        [
                          { id: "auto", label: "Auto Best GPU" },
                          { id: "h264_nvenc", label: "NVIDIA NVENC" },
                          { id: "h264_qsv", label: "Intel QSV" },
                          { id: "h264_amf", label: "AMD AMF" },
                          { id: "libx264", label: "CPU x264" },
                        ] as const
                      ).map((enc) => {
                        const avail =
                          enc.id === "auto" ||
                          (hardwareProfile.availableVideoEncoders ?? ["libx264"]).includes(enc.id);
                        const active = (settings.videoEncoder ?? "auto") === enc.id;
                        return (
                          <button
                            key={enc.id}
                            type="button"
                            disabled={!avail}
                            onClick={() => onPcSpecsChange({ videoEncoder: enc.id })}
                            className={`apple-btn px-2 py-1 rounded-md text-[10px] font-medium border text-left transition-all ${
                              !avail
                                ? "opacity-30 cursor-not-allowed bg-white/[0.02] border-white/[0.04] text-[#8E95A5]"
                                : active
                                ? "bg-emerald-600/25 border-emerald-500 text-emerald-200"
                                : "bg-white/[0.04] border-white/[0.08] text-[#B0B7C6] hover:bg-white/[0.09]"
                            }`}
                          >
                            {enc.label}
                          </button>
                        );
                      })}
                    </div>
                    <div className="grid grid-cols-3 gap-1">
                      {(
                        [
                          { id: "fast", label: "Fast" },
                          { id: "balanced", label: "Balanced" },
                          { id: "quality", label: "Quality" },
                        ] as const
                      ).map((q) => {
                        const active = (settings.exportQuality ?? "fast") === q.id;
                        return (
                          <button
                            key={q.id}
                            type="button"
                            onClick={() => onPcSpecsChange({ exportQuality: q.id })}
                            className={`apple-btn px-2 py-1 rounded-md text-[10px] font-medium border text-center transition-all ${
                              active
                                ? "bg-[#5E5CE6]/30 border-[#5E5CE6] text-white"
                                : "bg-white/[0.04] border-white/[0.08] text-[#B0B7C6] hover:bg-white/[0.09]"
                            }`}
                          >
                            {q.label}
                          </button>
                        );
                      })}
                    </div>
                  </div>
                )}

                {hardwareProfile?.requiresElectronRelaunch && onRelaunchForGpu && (
                  <button
                    type="button"
                    onClick={onRelaunchForGpu}
                    className="w-full flex items-center justify-center gap-1.5 px-2.5 py-1.5 rounded-lg text-[11px] font-semibold bg-amber-600/80 hover:bg-amber-500 text-white transition-colors"
                  >
                    <RotateCw size={11} />
                    Restart PC App to Switch UI/Video GPU
                  </button>
                )}
              </div>
            )}
          </div>
        )}

        {/* Export dropdown */}
        <div className="relative" ref={exportDropdownRef}>
          <button
            onClick={() => setExportOpen((o) => !o)}
            disabled={(!hasMedia && !hasSegments && !bgAudioName) || isExporting}
            className="apple-btn flex items-center gap-1.5 px-3.5 py-1.5 rounded-full text-xs font-semibold
                       bg-gradient-to-b from-[#2E94FF] to-[#0A84FF] text-white
                       shadow-[0_2px_12px_rgba(10,132,255,0.35),inset_0_1px_0_rgba(255,255,255,0.25)]
                       hover:brightness-110 disabled:opacity-40
                       disabled:cursor-not-allowed"
          >
            {isExporting ? (
              <span className="animate-pulse">Exporting…</span>
            ) : (
              <>
                <Download size={12} />
                Export
                <ChevronDown size={12} className={`transition-transform duration-200 ${exportOpen ? "rotate-180" : ""}`} />
              </>
            )}
          </button>

          {exportOpen && (
            <div
              className="animate-apple-slide apple-modal absolute right-0 top-full mt-2 rounded-xl overflow-hidden z-50 min-w-[270px] p-1"
            >
              {onOpenExportModal && (
                <>
                  <button
                    onClick={() => {
                      setExportOpen(false);
                      onOpenExportModal();
                    }}
                    className="apple-btn w-full text-left px-3 py-2 rounded-lg text-xs font-semibold text-white
                               bg-[#0A84FF]/20 hover:bg-[#0A84FF]/35 border border-[#0A84FF]/30 flex items-center justify-between gap-2"
                  >
                    <span className="flex items-center gap-2">
                      <Film size={13} className="text-[#5AC8FA]" />
                      YouTube / Shorts / IG Reels…
                    </span>
                    {activePresetLabel && (
                      <span className="text-[10px] text-[#5AC8FA] mono">{activePresetLabel}</span>
                    )}
                  </button>
                  <div className="my-1 border-t border-white/[0.08]" />
                </>
              )}
              <button
                onClick={() => (hasMedia || hasSegments || Boolean(bgAudioName)) && handleExport("wav")}
                disabled={!hasMedia && !hasSegments && !bgAudioName}
                className="apple-btn w-full text-left px-3 py-2 rounded-lg text-xs text-[#F5F5F7]
                           hover:bg-[#0A84FF]/20 flex items-center gap-2
                           disabled:opacity-40 disabled:cursor-not-allowed"
              >
                <Download size={12} className="text-[#0A84FF]" />
                Download Synced Audio (.wav)
              </button>
              <div className="my-1 border-t border-white/[0.08]" />
              <button
                onClick={() => hasVideo && handleExport("mp4")}
                disabled={!hasVideo}
                className="apple-btn w-full text-left px-3 py-2 rounded-lg text-xs text-[#F5F5F7]
                           hover:bg-[#0A84FF]/20 flex items-center gap-2
                           disabled:opacity-40 disabled:cursor-not-allowed"
              >
                <Download size={12} className="text-[#0A84FF]" />
                Quick Export MP4 ({activePresetLabel || "Current"})
                {!hasVideo && (
                  <span className="ml-auto text-[10px] text-[#8E95A5]">(video only)</span>
                )}
              </button>
              <div className="my-1 border-t border-white/[0.08]" />
              <button
                onClick={() => hasSegments && handleExport("srt")}
                disabled={!hasSegments}
                className="apple-btn w-full text-left px-3 py-2 rounded-lg text-xs text-[#F5F5F7]
                           hover:bg-[#0A84FF]/20 flex items-center gap-2
                           disabled:opacity-40 disabled:cursor-not-allowed"
              >
                <FileText size={12} className="text-[#30D158]" />
                Export Edited Script (.srt)
              </button>
            </div>
          )}
        </div>
      </div>
    </header>
  );
}
