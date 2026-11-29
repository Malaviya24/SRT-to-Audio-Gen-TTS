export interface SRTSegment {
  id: number;
  startTime: number;
  endTime: number;
  text: string;
  originalText?: string;
  originalStartTime?: number;
  originalEndTime?: number;
}

export type SyncStatus =
  | "pending"
  | "generating"
  | "fit"
  | "overrun"
  | "short"
  | "error";

export interface ManualFreeze {
  id: string;
  atTime: number;   // video timestamp inside [startTime, endTime]
  duration: number; // seconds to freeze & zoom
}

export interface AudioWaveformAnalysis {
  origSpeechDuration?: number;   // active spoken duration in original audio (seconds)
  origSpeechStart?: number;      // timestamp when voice activity starts in segment
  origSpeechEnd?: number;        // timestamp when voice activity stops in segment
  origSilenceAfter?: number;     // trailing silence / pause after speech in segment
  origAvgRMS?: number;           // average vocal energy
  autoDecision?: "fit" | "speedup" | "freeze";
  autoSpeedFactor?: number;
  autoFreezeDuration?: number;
}

export interface DubbingSegment extends SRTSegment {
  voice: string;
  speed: number | "auto";
  steps: number;
  audioBuffer?: AudioBuffer;
  audioDuration?: number;
  syncStatus: SyncStatus;
  overrunSeconds?: number;
  freezeExtend?: boolean;
  shortSpeedUp?: boolean;
  manualFreezes?: ManualFreeze[];
  waveformAnalysis?: AudioWaveformAnalysis;
  selected: boolean;
}

export interface TTSRequest {
  segmentId: number;
  text: string;
  lang: string;
  voice: string;
  speed: number;
  steps: number;
}

export interface TTSResponse {
  segmentId: number;
  audioBuffer: ArrayBuffer;
  duration: number;
  error?: string;
}

export interface GlobalSettings {
  lang: string;
  voice: string;
  speed: number;
  steps: number;
  autoSyncEnabled?: boolean;
}

export type ExportFormat = "wav" | "mp4";
