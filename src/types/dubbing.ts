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
}

export type ExportFormat = "wav" | "mp4";
