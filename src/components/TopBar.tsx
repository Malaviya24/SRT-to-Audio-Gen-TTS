"use client";
import React, { useRef, useState } from "react";
import { Upload, Download, ChevronDown, Mic2, Volume2 } from "lucide-react";
import { GlobalSettings, ExportFormat } from "@/types/dubbing";

interface TopBarProps {
  onMediaUpload: (file: File) => void;
  onTranslatedSRTUpload: (content: string) => void;
  onOriginalSRTUpload: (content: string) => void;
  settings: GlobalSettings;
  onSettingsChange: (s: Partial<GlobalSettings>) => void;
  onOpenVoiceSamples: () => void;
  onExport: (format: ExportFormat) => void;
  hasMedia: boolean;
  hasVideo: boolean;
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
  "bg-[#0B0C10] text-[#E8EAF0] border border-[#1E222D] rounded-md px-2 py-1 text-xs focus:outline-none focus:border-[#3B5998] cursor-pointer hover:border-[#3B5998] transition-colors";

export default function TopBar({
  onMediaUpload,
  onTranslatedSRTUpload,
  onOriginalSRTUpload,
  settings,
  onSettingsChange,
  onOpenVoiceSamples,
  onExport,
  hasMedia,
  hasVideo,
  isExporting,
}: TopBarProps) {
  const mediaInputRef = useRef<HTMLInputElement>(null);
  const translatedSRTInputRef = useRef<HTMLInputElement>(null);
  const originalSRTInputRef = useRef<HTMLInputElement>(null);
  const [exportOpen, setExportOpen] = useState(false);
  const exportDropdownRef = useRef<HTMLDivElement>(null);

  /* ── File handlers ── */
  const handleMediaChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (file) onMediaUpload(file);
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
    accept,
  }: {
    label: string;
    onClick: () => void;
    accept?: string;
  }) => (
    <button
      onClick={onClick}
      className="flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-medium
                 text-[#8892A4] border border-dashed border-[#1E222D]
                 bg-[#0B0C10] hover:border-[#3B5998] hover:text-[#E8EAF0]
                 transition-colors whitespace-nowrap"
      title={`Upload ${label}`}
    >
      <Upload size={12} />
      {label}
    </button>
  );

  return (
    <header
      className="sticky top-0 z-50 flex flex-wrap items-center justify-between gap-2 sm:gap-3 px-3 sm:px-4 py-2"
      style={{ background: "#12141A", borderBottom: "1px solid #1E222D" }}
    >
      {/* ── Left: logo + uploads ── */}
      <div className="flex flex-wrap items-center gap-2 sm:gap-3 min-w-0">
        {/* Logo */}
        <div className="flex items-center gap-1.5 mr-1">
          <span className="text-lg leading-none">🎙</span>
          <span className="font-bold text-sm text-[#E8EAF0] tracking-wide">DubStudio</span>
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

        <UploadPill label="Media" onClick={() => mediaInputRef.current?.click()} />
        <UploadPill label="Translated .srt" onClick={() => translatedSRTInputRef.current?.click()} />
        <UploadPill label="Original .srt" onClick={() => originalSRTInputRef.current?.click()} />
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
            className="flex items-center gap-1 px-2 py-1 rounded-md text-xs text-[#A8B2C4] bg-[#0B0C10] border border-[#1E222D] hover:border-[#3B5998] hover:text-[#E8EAF0] transition-colors whitespace-nowrap"
            title="Listen to sample voices"
          >
            <Volume2 size={12} className="text-[#4A6EC3]" />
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

        {/* Export dropdown */}
        <div className="relative" ref={exportDropdownRef}>
          <button
            onClick={() => setExportOpen((o) => !o)}
            disabled={!hasMedia || isExporting}
            className="flex items-center gap-1.5 px-3 py-1.5 rounded-md text-xs font-semibold
                       bg-[#3B5998] text-white hover:bg-[#4a6cb5] disabled:opacity-40
                       disabled:cursor-not-allowed transition-colors"
          >
            {isExporting ? (
              <span className="animate-pulse">Exporting…</span>
            ) : (
              <>
                <Download size={12} />
                Export
                <ChevronDown size={12} className={`transition-transform ${exportOpen ? "rotate-180" : ""}`} />
              </>
            )}
          </button>

          {exportOpen && (
            <div
              className="absolute right-0 top-full mt-1 rounded-lg overflow-hidden shadow-xl z-50 min-w-[220px]"
              style={{ background: "#12141A", border: "1px solid #1E222D" }}
            >
              <button
                onClick={() => handleExport("wav")}
                className="w-full text-left px-4 py-2.5 text-xs text-[#E8EAF0]
                           hover:bg-[#1E222D] transition-colors flex items-center gap-2"
              >
                <Download size={12} className="text-[#3B5998]" />
                Download Synced Audio (.wav)
              </button>
              <div style={{ borderTop: "1px solid #1E222D" }} />
              <button
                onClick={() => hasVideo && handleExport("mp4")}
                disabled={!hasVideo}
                className="w-full text-left px-4 py-2.5 text-xs text-[#E8EAF0]
                           hover:bg-[#1E222D] transition-colors flex items-center gap-2
                           disabled:opacity-40 disabled:cursor-not-allowed"
              >
                <Download size={12} className="text-[#3B5998]" />
                Download Dubbed Video (.mp4)
                {!hasVideo && (
                  <span className="ml-auto text-[10px] text-[#8892A4]">(video only)</span>
                )}
              </button>
            </div>
          )}
        </div>
      </div>
    </header>
  );
}
