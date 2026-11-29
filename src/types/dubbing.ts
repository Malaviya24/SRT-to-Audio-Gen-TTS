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

export interface SpeedZone {
  startTime: number;
  endTime: number;
  speedFactor: number;
  zone: "lead" | "speech" | "tail" | "uniform";
}

export interface AudioWaveformAnalysis {
  origSpeechStart?: number;        // timestamp where voice activity starts in segment
  origSpeechEnd?: number;          // timestamp where voice activity stops in segment
  origSpeechDuration?: number;     // origSpeechEnd - origSpeechStart (spoken span)
  origActiveSpeechDur?: number;    // voiced duration excluding internal pauses
  origLeadingSilence?: number;     // silent intro before voice starts
  origSilenceAfter?: number;       // trailing silence after voice ends
  origInternalPauses?: number[];   // internal silence midpoints suitable for distributed freezes
  origAvgRMS?: number;             // average vocal energy
  dubStartOffset?: number;         // offset within segment before dubbed speech starts (sec)
  autoDecision?: "fit" | "speedup" | "freeze";
  autoSpeedFactor?: number;
  autoFreezeDuration?: number;
  speedZones?: SpeedZone[];        // waveform-guided speed sub-ranges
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
  manualVideoSpeed?: number;       // manual per-segment video playback rate override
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
