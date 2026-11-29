"use client";

import React from "react";
import { X, Play, Loader2, Check, Volume2 } from "lucide-react";

export const VOICE_PRESETS = [
  { id: "M1", gender: "Male", label: "M1 · Deep & Calm" },
  { id: "M2", gender: "Male", label: "M2 · Balanced Narrator" },
  { id: "M3", gender: "Male", label: "M3 · Crisp & Energetic" },
  { id: "M4", gender: "Male", label: "M4 · Warm Storytelling" },
  { id: "M5", gender: "Male", label: "M5 · Authoritative" },
  { id: "F1", gender: "Female", label: "F1 · Clear & Bright" },
  { id: "F2", gender: "Female", label: "F2 · Soft & Natural" },
  { id: "F3", gender: "Female", label: "F3 · Expressive" },
  { id: "F4", gender: "Female", label: "F4 · Warm Narrator" },
  { id: "F5", gender: "Female", label: "F5 · Confident" },
] as const;

export const DEFAULT_SAMPLE_TEXT: Record<string, string> = {
  hi: "नमस्ते, मैं सुपरटोनिक एआई आवाज़ हूँ। आज की कहानी बहुत ही रोचक होने वाली है।",
  en: "Hello, I am a Supertonic AI voice. Today's story is going to be very interesting.",
  ja: "こんにちは、私はスーパートニックAIボイスです。今日の物語はとても面白くなります。",
  ko: "안녕하세요, 저는 슈퍼토닉 AI 보이스입니다. 오늘의 이야기는 정말 흥미로울 거예요.",
  zh: "你好，我是 Supertonic AI 语音。今天的故事将会非常精彩。",
};

interface VoiceSamplesModalProps {
  isOpen: boolean;
  lang: string;
  defaultVoice: string;
  modelReady: boolean;
  sampleText: string;
  onSampleTextChange: (text: string) => void;
  loadingVoice: string | null;
  playingVoice: string | null;
  cachedVoices: Set<string>;
  onPlaySample: (voice: string) => void;
  onSelectDefaultVoice: (voice: string) => void;
  onOpenDownloadModel: () => void;
  onClose: () => void;
}

export default function VoiceSamplesModal({
  isOpen,
  lang,
  defaultVoice,
  modelReady,
  sampleText,
  onSampleTextChange,
  loadingVoice,
  playingVoice,
  cachedVoices,
  onPlaySample,
  onSelectDefaultVoice,
  onOpenDownloadModel,
  onClose,
}: VoiceSamplesModalProps) {
  if (!isOpen) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4"
      style={{ background: "rgba(5, 6, 10, 0.78)", backdropFilter: "blur(6px)" }}
    >
      <div
        className="w-full max-w-2xl rounded-2xl p-6 shadow-2xl max-h-[85vh] flex flex-col"
        style={{
          background: "#12141A",
          border: "1px solid #1E222D",
          color: "#E8EAF0",
        }}
      >
        {/* Header */}
        <div className="flex items-start justify-between gap-3 mb-4">
          <div className="flex items-center gap-3">
            <div
              className="w-10 h-10 rounded-xl flex items-center justify-center shrink-0"
              style={{ background: "rgba(59, 89, 152, 0.2)", color: "#4A6EC3" }}
            >
              <Volume2 size={20} />
            </div>
            <div>
              <h2 className="text-base font-semibold text-[#E8EAF0]">
                Voice Samples ({lang.toUpperCase()})
              </h2>
              <p className="text-xs text-[#8892A4]">
                Compare all 10 voices using the same text, then pick your default voice
              </p>
            </div>
          </div>
          <button
            onClick={onClose}
            className="p-1.5 rounded-lg text-[#8892A4] hover:text-[#E8EAF0] hover:bg-[#1E222D] transition-colors"
            aria-label="Close"
          >
            <X size={16} />
          </button>
        </div>

        {/* Shared Sample Text */}
        <div className="mb-4">
          <label className="block text-[11px] text-[#8892A4] mb-1.5">
            Shared Sample Text (used for every voice below)
          </label>
          <input
            type="text"
            value={sampleText}
            onChange={(e) => onSampleTextChange(e.target.value)}
            className="w-full rounded-lg px-3 py-2 text-sm text-[#E8EAF0] outline-none focus:border-[#3B5998]"
            style={{ background: "#0B0C10", border: "1px solid #1E222D" }}
            placeholder="Enter sample text to compare voices..."
          />
        </div>

        {!modelReady && (
          <div
            className="flex items-center justify-between gap-3 rounded-xl px-4 py-3 mb-4 text-xs"
            style={{
              background: "rgba(245, 158, 11, 0.1)",
              border: "1px solid rgba(245, 158, 11, 0.3)",
              color: "#FCD34D",
            }}
          >
            <span>Download Supertonic 3 first to listen to voice samples.</span>
            <button
              onClick={() => {
                onClose();
                onOpenDownloadModel();
              }}
              className="px-3 py-1.5 rounded-md font-medium bg-[#3B5998] hover:bg-[#4A6EC3] text-white shrink-0"
            >
              Download Model ↓
            </button>
          </div>
        )}

        {/* Voice Grid */}
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 overflow-y-auto pr-1">
          {VOICE_PRESETS.map((v) => {
            const isDefault = defaultVoice === v.id;
            const isLoading = loadingVoice === v.id;
            const isPlaying = playingVoice === v.id;
            const isReady = cachedVoices.has(v.id);

            return (
              <div
                key={v.id}
                className="flex items-center justify-between gap-2 rounded-xl px-3.5 py-2.5 transition-colors"
                style={{
                  background: isDefault ? "rgba(59, 89, 152, 0.14)" : "#0B0C10",
                  border: isDefault
                    ? "1px solid rgba(74, 110, 195, 0.55)"
                    : "1px solid #1E222D",
                }}
              >
                <div className="min-w-0">
                  <div className="flex items-center gap-2">
                    <span className="text-xs font-semibold text-[#E8EAF0]">
                      {v.label}
                    </span>
                    {isReady && (
                      <span className="text-[10px] text-emerald-400">●</span>
                    )}
                  </div>
                  <div className="text-[11px] text-[#8892A4]">{v.gender}</div>
                </div>

                <div className="flex items-center gap-1.5 shrink-0">
                  <button
                    onClick={() => onPlaySample(v.id)}
                    disabled={isLoading || !sampleText.trim()}
                    className="flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-xs font-medium bg-[#12141A] hover:bg-[#1E222D] text-[#E8EAF0] border border-[#1E222D] disabled:opacity-40 transition-colors"
                    title={`Listen to ${v.id}`}
                  >
                    {isLoading ? (
                      <Loader2 size={12} className="animate-spin text-[#4A6EC3]" />
                    ) : (
                      <Play
                        size={12}
                        className={isPlaying ? "text-emerald-400" : "text-[#4A6EC3]"}
                      />
                    )}
                    {isLoading ? "Gen..." : isPlaying ? "Playing" : "Sample"}
                  </button>

                  <button
                    onClick={() => onSelectDefaultVoice(v.id)}
                    className={`flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-xs font-medium transition-colors ${
                      isDefault
                        ? "bg-[#3B5998] text-white"
                        : "bg-[#12141A] hover:bg-[#1E222D] text-[#8892A4] hover:text-[#E8EAF0] border border-[#1E222D]"
                    }`}
                  >
                    {isDefault && <Check size={12} />}
                    {isDefault ? "Default" : "Use"}
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}
