"use client";
import React, { useRef, useState } from "react";
import { Upload, Download, ChevronDown, Mic2, Volume2, Zap, Music2, X, FileText } from "lucide-react";
import { GlobalSettings, ExportFormat } from "@/types/dubbing";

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
  hasMedia: boolean;
  hasVideo: boolean;
  hasSegments?: boolean;
  isExporting: boolean;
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
  hasMedia,
  hasVideo,
  hasSegments = false,
  isExporting,
}: TopBarProps) {
  const mediaInputRef = useRef<HTMLInputElement>(null);
  const translatedSRTInputRef = useRef<HTMLInputElement>(null);
  const originalSRTInputRef = useRef<HTMLInputElement>(null);
  const bgAudioInputRef = useRef<HTMLInputElement>(null);
  const [exportOpen, setExportOpen] = useState(false);
  const exportDropdownRef = useRef<HTMLDivElement>(null);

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

  /* ── Export dropdown close on outside click ── */
  React.useEffect(() => {
    if (!exportOpen) return;
    const handler = (e: MouseEvent) => {
      if (exportDropdownRef.current && !exportDropdownRef.current.contains(e.target as Node)) {
        setExportOpen(false);
      }
    };
    document.addEventListener("mousedown", handler);
    return () => document.removeEventListener("mousedown", handler);
  }, [exportOpen]);

  const handleExport = (format: ExportFormat) => {
    setExportOpen(false);
    onExport(format);
  };

  /* ── Upload pill button ── */
  const UploadPill = ({
    label,
    onClick,
  }: {
    label: string;
    onClick: () => void;
    accept?: string;
  }) => (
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
              className="animate-apple-slide apple-modal absolute right-0 top-full mt-2 rounded-xl overflow-hidden z-50 min-w-[240px] p-1"
            >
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
                Download Dubbed Video (.mp4)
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
