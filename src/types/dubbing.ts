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
  usedUvrSubtraction?: boolean;    // true when isolated speech envelope subtracted UVR BG stem
}

export interface BackgroundAudioConfig {
  fileName: string;
  duration: number;
  volume: number;                  // 0..1.5 base gain for BGM/SFX during non-speech intervals
  duckVolume: number;              // 0..1.0 gain under spoken dubbed Hindi lines
  syncOffsetSec: number;           // bgTime = origTime + syncOffsetSec
  syncConfidence: number;          // 0..1 cross-correlation confidence
  enabled: boolean;
}

export interface DubbingSegment extends SRTSegment {
  voice: string;
  speed: number | "auto";
  steps: number;
  audioBuffer?: AudioBuffer;
  audioDuration?: number;
  synthesizedText?: string;        // exact script text synthesized for current audioBuffer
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

export type GpuComputeMode = "auto" | "high-performance" | "low-power" | "cpu";
export type VideoEncoderMode = "auto" | "h264_nvenc" | "h264_amf" | "h264_qsv" | "libx264";
export type ExportSpeedProfile = "fast" | "balanced" | "quality";

export interface GpuAdapterTelemetry {
  preference: "high-performance" | "low-power";
  name: string;
  vendor: string;
  architecture: string;
  supportsFp16: boolean;
  maxBufferSizeMB: number;
  maxWorkgroupInvocations: number;
  powerScore: number;
  isDiscreteLikely: boolean;
}

export interface ElectronGpuDeviceInfo {
  vendorId: number;
  deviceId: number;
  vendorName: string;
  description: string;
  active: boolean;
}

export interface SystemHardwareProfile {
  cpuCores: number;
  cpuModel?: string;
  ramGB?: number;
  freeRamGB?: number;
  hasSharedArrayBuffer: boolean;
  gpus: GpuAdapterTelemetry[];
  electronGpuDevices: ElectronGpuDeviceInfo[];
  recommendedMode: GpuComputeMode;
  activeBackendLabel: string;
  isDualGpu: boolean;
  requiresElectronRelaunch?: boolean;
  nativeFfmpegAvailable?: boolean;
  availableVideoEncoders?: VideoEncoderMode[];
  offlineModelBundled?: boolean;
  modelsFolderPath?: string;
}

export interface GlobalSettings {
  lang: string;
  voice: string;
  speed: number;
  steps: number;
  autoSyncEnabled?: boolean;
  gpuMode?: GpuComputeMode;
  cpuThreads?: number; // 0 or undefined = Auto (use all PC cores)
  videoEncoder?: VideoEncoderMode;
  exportQuality?: ExportSpeedProfile;
}

export type ExportFormat = "wav" | "mp4" | "srt";

export interface NativeExportProgress {
  percent: number;
  stage: string;
  encoder?: string;
}

export type ExportPlatformPreset =
  | "original"
  | "youtube"
  | "youtube_4k"
  | "yt_shorts"
  | "ig_reel"
  | "ig_feed";

export type VideoFitMode = "crop-fill" | "fit-blur" | "fit-black";

export type CropAspectLock =
  | "free"
  | "target"
  | "16:9"
  | "9:16"
  | "1:1"
  | "4:5"
  | "4:3";

export interface SourceCropRect {
  x: number; // 0..1 normalized left edge
  y: number; // 0..1 normalized top edge
  w: number; // 0.05..1 normalized width
  h: number; // 0.05..1 normalized height
}

export interface VideoFramingConfig {
  preset: ExportPlatformPreset;
  targetWidth: number;
  targetHeight: number;
  fitMode: VideoFitMode;
  zoom: number; // 1.0 to 4.0
  panX: number; // -1.0 to +1.0
  panY: number; // -1.0 to +1.0
  blurStrength?: number;
  sourceCrop?: SourceCropRect;
  cropAspectLock?: CropAspectLock;
}

export type TextBgMode = "none" | "pill" | "banner";
export type TextFontPreset = "modern" | "impact" | "hindi" | "serif" | "mono";

export interface PreviewTextOverlay {
  id: string;
  text: string;
  xPercent: number; // 0..100 center anchor
  yPercent: number; // 0..100 center anchor
  fontSizePx: number; // Relative to 1080p short edge
  fontFamily: string;
  fontPreset?: TextFontPreset;
  color: string;
  bgMode?: TextBgMode;
  backgroundColor: string;
  backgroundOpacity: number; // 0..1
  boxWidthPercent?: number; // 30..100 (% of frame width)
  borderRadiusScale?: number; // 0..1 (0 = sharp box/banner, 0.28 = soft, 1 = capsule)
  paddingXScale?: number; // 0.1..1.2
  paddingYScale?: number; // 0.05..0.8
  lineHeight?: number; // 1.0..1.6
  strokeColor: string;
  strokeWidth: number;
  shadow: boolean;
  fontWeight: "600" | "700" | "800";
  textAlign: "left" | "center" | "right";
  startTime: number;
  endTime: number | null; // null = entire video duration
  visible: boolean;
}

export interface RenderedOverlayAsset {
  id: string;
  pngBytes: Uint8Array;
  xPx: number;
  yPx: number;
  width: number;
  height: number;
  startTime: number;
  endTime: number;
}
