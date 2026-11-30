"use client";

import React from "react";
import { AlertTriangle, RotateCw } from "lucide-react";

interface ErrorBoundaryState {
  hasError: boolean;
  message: string;
}

export default class AppErrorBoundary extends React.Component<
  { children: React.ReactNode },
  ErrorBoundaryState
> {
  constructor(props: { children: React.ReactNode }) {
    super(props);
    this.state = { hasError: false, message: "" };
  }

  static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    return {
      hasError: true,
      message: error?.message || "An unexpected UI error occurred.",
    };
  }

  componentDidCatch(error: Error, info: React.ErrorInfo) {
    console.error("[DubStudio] Recovered workspace exception:", error, info);
  }

  render() {
    if (this.state.hasError) {
      return (
        <div className="min-h-screen bg-[#06070A] text-[#F5F5F7] flex items-center justify-center p-6">
          <div className="max-w-md w-full rounded-2xl border border-white/[0.1] bg-[#0F1117] p-6 space-y-4 shadow-2xl">
            <div className="flex items-center gap-3 text-amber-300">
              <AlertTriangle size={22} />
              <h2 className="text-base font-semibold text-white">
                Studio Recovery Mode
              </h2>
            </div>
            <p className="text-xs text-[#9BA3B4] leading-relaxed">
              DubStudio caught an unexpected error to prevent the desktop app from closing:
            </p>
            <div className="rounded-xl bg-black/40 border border-white/[0.08] p-3 text-xs text-red-300 font-mono break-words">
              {this.state.message}
            </div>
            <div className="flex items-center gap-2 pt-1">
              <button
                type="button"
                onClick={() => this.setState({ hasError: false, message: "" })}
                className="flex-1 inline-flex items-center justify-center gap-1.5 rounded-xl bg-[#0A84FF] hover:brightness-110 px-4 py-2 text-xs font-semibold text-white transition"
              >
                <RotateCw size={13} />
                Restore Workspace
              </button>
              <button
                type="button"
                onClick={async () => {
                  try {
                    if (typeof window !== "undefined" && "caches" in window) {
                      const keys = await window.caches.keys();
                      await Promise.all(keys.map((k) => window.caches.delete(k)));
                    }
                  } catch {
                    // Ignore cache cleanup failure
                  }
                  window.location.reload();
                }}
                className="inline-flex items-center justify-center rounded-xl bg-white/[0.08] hover:bg-white/[0.14] px-3 py-2 text-xs font-medium text-[#E8EAF0] transition"
              >
                Reload App
              </button>
            </div>
          </div>
        </div>
      );
    }

    return this.props.children;
  }
}
