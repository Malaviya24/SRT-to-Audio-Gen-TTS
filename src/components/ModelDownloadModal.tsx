"use client";

import React from "react";
import { Download, HardDrive, X, Cpu, Gauge, CheckCircle2 } from "lucide-react";

export interface ModelDownloadStats {
  progress: number;
  downloadedBytes: number;
  totalBytes: number;
  remainingBytes: number;
  speedBytesPerSec: number;
  currentFile: string;
}

interface ModelDownloadModalProps {
  isOpen: boolean;
  isDownloading: boolean;
  isCached: boolean;
  error: string | null;
  stats: ModelDownloadStats;
  onStartDownload: () => void;
  onClose: () => void;
}

function formatBytes(bytes: number): string {
  if (!bytes || bytes <= 0) return "0 MB";
  const mb = bytes / (1024 * 1024);
  if (mb >= 1024) return `${(mb / 1024).toFixed(2)} GB`;
  return `${mb.toFixed(1)} MB`;
}

function formatSpeed(bytesPerSec: number): string {
  if (!bytesPerSec || bytesPerSec <= 0) return "—";
  const mbps = bytesPerSec / (1024 * 1024);
  if (mbps >= 1) return `${mbps.toFixed(2)} MB/s`;
  return `${(bytesPerSec / 1024).toFixed(0)} KB/s`;
}

function formatEta(remainingBytes: number, speedBytesPerSec: number): string {
  if (!remainingBytes || !speedBytesPerSec || speedBytesPerSec <= 0) return "Calculating...";
  const secs = Math.ceil(remainingBytes / speedBytesPerSec);
  if (secs < 60) return `${secs}s left`;
  const mins = Math.floor(secs / 60);
  const remSecs = secs % 60;
  return `${mins}m ${remSecs}s left`;
}

export default function ModelDownloadModal({
  isOpen,
  isDownloading,
  isCached,
  error,
  stats,
  onStartDownload,
  onClose,
}: ModelDownloadModalProps) {
  if (!isOpen) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4"
      style={{ background: "rgba(5, 6, 10, 0.78)", backdropFilter: "blur(6px)" }}
    >
      <div
        className="w-full max-w-md rounded-2xl p-6 shadow-2xl"
        style={{
          background: "#12141A",
          border: "1px solid #1E222D",
          color: "#E8EAF0",
        }}
      >
        <div className="flex items-start justify-between gap-3 mb-4">
          <div className="flex items-center gap-3">
            <div
              className="w-10 h-10 rounded-xl flex items-center justify-center shrink-0"
              style={{ background: "rgba(59, 89, 152, 0.2)", color: "#4A6EC3" }}
            >
              {isCached ? <CheckCircle2 size={20} /> : <Cpu size={20} />}
            </div>
            <div>
              <h2 className="text-base font-semibold text-[#E8EAF0]">
                Supertonic 3 AI Voice Model
              </h2>
              <p className="text-xs text-[#8892A4]">
                Runs 100% locally in your browser · Cached for offline reuse
              </p>
            </div>
          </div>
          {!isDownloading && (
            <button
              onClick={onClose}
              className="p-1.5 rounded-lg text-[#8892A4] hover:text-[#E8EAF0] hover:bg-[#1E222D] transition-colors"
              aria-label="Close"
            >
              <X size={16} />
            </button>
          )}
        </div>

        {!isDownloading ? (
          <>
            <div
              className="rounded-xl p-3.5 mb-4 text-xs space-y-2"
              style={{ background: "#0B0C10", border: "1px solid #1E222D" }}
            >
              <div className="flex items-center justify-between text-[#A8B2C4]">
                <span className="flex items-center gap-1.5">
                  <HardDrive size={14} className="text-[#4A6EC3]" />
                  Download Size
                </span>
                <span className="mono text-[#E8EAF0]">~200 MB (WebGPU) / ~398 MB (CPU)</span>
              </div>
              <div className="flex items-center justify-between text-[#A8B2C4]">
                <span>Browser Cache</span>
                <span className="text-[#E8EAF0]">Saved automatically in Cache Storage</span>
              </div>
            </div>

            {error && (
              <div
                className="rounded-lg p-3 mb-4 text-xs text-red-300"
                style={{ background: "rgba(239,68,68,0.12)", border: "1px solid rgba(239,68,68,0.3)" }}
              >
                {error}
              </div>
            )}

            <p className="text-xs text-[#8892A4] mb-5 leading-relaxed">
              The model will only download when you click below. Once downloaded, it stays cached in your browser so future visits load instantly without re-downloading.
            </p>

            <div className="flex items-center justify-end gap-2.5">
              <button
                onClick={onClose}
                className="px-4 py-2 rounded-lg text-xs font-medium text-[#8892A4] hover:text-[#E8EAF0] hover:bg-[#1E222D] transition-colors"
              >
                Later
              </button>
              <button
                onClick={onStartDownload}
                className="flex items-center gap-2 px-4 py-2 rounded-lg text-xs font-medium text-white bg-[#3B5998] hover:bg-[#4A6EC3] transition-colors"
              >
                <Download size={14} />
                {error ? "Retry Download" : "Download & Cache Model"}
              </button>
            </div>
          </>
        ) : (
          <div className="space-y-4">
            {/* Progress Bar */}
            <div>
              <div className="flex items-center justify-between text-xs mb-1.5">
                <span className="text-[#A8B2C4] truncate max-w-[70%]">
                  {stats.currentFile || "Downloading model weights..."}
                </span>
                <span className="mono font-semibold text-[#E8EAF0]">
                  {stats.progress}%
                </span>
              </div>
              <div
                className="w-full h-2.5 rounded-full overflow-hidden"
                style={{ background: "#0B0C10", border: "1px solid #1E222D" }}
              >
                <div
                  className="h-full rounded-full transition-all duration-200"
                  style={{
                    width: `${Math.max(2, stats.progress)}%`,
                    background: "linear-gradient(90deg, #3B5998 0%, #4A6EC3 100%)",
                  }}
                />
              </div>
            </div>

            {/* Detailed Stats Grid */}
            <div
              className="grid grid-cols-3 gap-2 rounded-xl p-3"
              style={{ background: "#0B0C10", border: "1px solid #1E222D" }}
            >
              <div>
                <div className="text-[11px] text-[#8892A4] mb-0.5">Downloaded</div>
                <div className="mono text-xs text-[#E8EAF0] font-medium">
                  {formatBytes(stats.downloadedBytes)}
                  {stats.totalBytes > 0 ? ` / ${formatBytes(stats.totalBytes)}` : ""}
                </div>
              </div>
              <div>
                <div className="text-[11px] text-[#8892A4] mb-0.5">Remaining</div>
                <div className="mono text-xs text-[#E8EAF0] font-medium">
                  {stats.totalBytes > 0 ? formatBytes(stats.remainingBytes) : "Calculating..."}
                </div>
              </div>
              <div>
                <div className="text-[11px] text-[#8892A4] mb-0.5 flex items-center gap-1">
                  <Gauge size={11} className="text-[#4A6EC3]" /> Speed
                </div>
                <div className="mono text-xs text-[#4A6EC3] font-semibold">
                  {formatSpeed(stats.speedBytesPerSec)}
                </div>
              </div>
            </div>

            <div className="flex items-center justify-between text-[11px] text-[#8892A4]">
              <span>Saving to browser Cache Storage...</span>
              <span className="mono">
                {formatEta(stats.remainingBytes, stats.speedBytesPerSec)}
              </span>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
