import type {
  ElectronGpuDeviceInfo,
  GpuAdapterTelemetry,
  GpuComputeMode,
  SystemHardwareProfile,
} from "@/types/dubbing";

export interface RawAdapterDescriptor {
  preference: "high-performance" | "low-power";
  vendor?: string;
  architecture?: string;
  device?: string;
  description?: string;
  supportsFp16: boolean;
  maxBufferSize?: number;
  maxComputeInvocationsPerWorkgroup?: number;
  maxStorageBufferBindingSize?: number;
}

const DISCRETE_VENDOR_RE = /nvidia|geforce|rtx|gtx|quadro|radeon\s+rx|radeon\s+pro|arc\s+a/i;
const INTEGRATED_RE = /intel.*(uhd|iris|hd graphics)|radeon\(tm\)\s+graphics|vega|microsoft basic/i;

export function classifyVendorId(vendorId: number): string {
  switch (vendorId) {
    case 0x10de:
      return "NVIDIA";
    case 0x1002:
      return "AMD";
    case 0x8086:
      return "Intel";
    case 0x1414:
      return "Microsoft";
    default:
      return `0x${vendorId.toString(16)}`;
  }
}

/**
 * Compute an objective capability score comparing External/Discrete vs Integrated GPUs
 * so Auto mode picks whichever GPU executes ONNX + compositing workloads faster.
 */
export function scoreGpuAdapter(desc: RawAdapterDescriptor): {
  powerScore: number;
  isDiscreteLikely: boolean;
  name: string;
} {
  const combined = `${desc.description ?? ""} ${desc.device ?? ""} ${desc.vendor ?? ""} ${desc.architecture ?? ""}`.trim();
  const isDiscreteHint =
    DISCRETE_VENDOR_RE.test(combined) ||
    (!INTEGRATED_RE.test(combined) &&
      desc.preference === "high-performance" &&
      /nvidia/i.test(combined));
  const isIntegratedHint = INTEGRATED_RE.test(combined);
  const isDiscreteLikely = isDiscreteHint && !isIntegratedHint;

  let score = 0;

  // 1. Hardware class & preference weight
  if (isDiscreteLikely) score += 120;
  else if (/nvidia/i.test(combined)) score += 115;
  else if (/amd/i.test(combined) && !isIntegratedHint) score += 95;
  else if (desc.preference === "high-performance") score += 45;
  else score += 20;

  // 2. Native shader-f16 (halves tensor bandwidth & 2x Supertonic 3 ONNX throughput)
  if (desc.supportsFp16) score += 45;

  // 3. Memory buffer capacity
  const maxBufMB = Math.round((desc.maxBufferSize ?? 256 * 1024 * 1024) / (1024 * 1024));
  score += Math.min(40, Math.round(maxBufMB / 64));

  // 4. Compute workgroup parallelism
  const inv = desc.maxComputeInvocationsPerWorkgroup ?? 256;
  if (inv >= 1024) score += 25;
  else if (inv >= 512) score += 15;
  else if (inv >= 256) score += 8;

  const fallbackName =
    desc.preference === "high-performance"
      ? "External / High-Performance GPU"
      : "Integrated / Power-Saving GPU";
  const displayName =
    desc.description?.trim() ||
    [desc.vendor?.toUpperCase(), desc.architecture].filter(Boolean).join(" ").trim() ||
    fallbackName;

  return { powerScore: score, isDiscreteLikely, name: displayName };
}

/**
 * Pick best WebGPU preference ("high-performance" | "low-power") when in Auto mode.
 */
export function selectBestGpuPreference(
  gpus: GpuAdapterTelemetry[]
): "high-performance" | "low-power" | null {
  if (gpus.length === 0) return null;
  const sorted = [...gpus].sort((a, b) => b.powerScore - a.powerScore);
  return sorted[0].preference;
}

/**
 * Probe both WebGPU hardware adapters, CPU threads, and optional Electron DXGI GPU list.
 */
export async function probeSystemHardware(
  currentMode: GpuComputeMode = "auto"
): Promise<SystemHardwareProfile> {
  const cpuCores = typeof navigator !== "undefined" ? navigator.hardwareConcurrency || 4 : 4;
  const hasSharedArrayBuffer = typeof SharedArrayBuffer !== "undefined";

  let electronGpuDevices: ElectronGpuDeviceInfo[] = [];
  let cpuModel: string | undefined;
  let ramGB: number | undefined;

  try {
    const win = window as unknown as {
      ElectronAPI?: {
        getSystemHardware?: () => Promise<{
          cpuCores?: number;
          cpuModel?: string;
          ramGB?: number;
          gpuDevices?: ElectronGpuDeviceInfo[];
        }>;
      };
    };
    if (win.ElectronAPI?.getSystemHardware) {
      const info = await win.ElectronAPI.getSystemHardware();
      cpuModel = info?.cpuModel;
      ramGB = info?.ramGB;
      if (Array.isArray(info?.gpuDevices)) {
        electronGpuDevices = info.gpuDevices;
      }
    }
  } catch {
    // Web browser environment cleanly skips Electron IPC
  }

  const gpus: GpuAdapterTelemetry[] = [];
  const nav = typeof navigator !== "undefined"
    ? (navigator as Navigator & {
        gpu?: {
          requestAdapter(opts?: { powerPreference?: "high-performance" | "low-power" }): Promise<{
            features?: { has(feature: string): boolean };
            limits?: {
              maxBufferSize?: number;
              maxComputeInvocationsPerWorkgroup?: number;
              maxStorageBufferBindingSize?: number;
            };
            info?: {
              vendor?: string;
              architecture?: string;
              device?: string;
              description?: string;
            };
          } | null>;
        };
      })
    : null;

  if (nav?.gpu) {
    for (const pref of ["high-performance", "low-power"] as const) {
      try {
        const adapter = await nav.gpu.requestAdapter({ powerPreference: pref });
        if (!adapter) continue;
        const info = adapter.info ?? {};
        const limits = adapter.limits ?? {};
        const supportsFp16 = Boolean(adapter.features?.has?.("shader-f16"));

        // Enrich masked browser GPU description with Electron hardware DXGI name when matched
        let matchedDesc = info.description || info.device || "";
        if (!matchedDesc && electronGpuDevices.length > 0) {
          const matchingElec =
            pref === "high-performance"
              ? electronGpuDevices.find((d) => d.vendorId === 0x10de || /nvidia|radeon\s+rx/i.test(d.description)) ??
                electronGpuDevices[0]
              : electronGpuDevices.find((d) => d.vendorId === 0x8086 || INTEGRATED_RE.test(d.description)) ??
                electronGpuDevices[electronGpuDevices.length - 1];
          if (matchingElec) {
            matchedDesc = matchingElec.description || `${matchingElec.vendorName} GPU`;
          }
        }

        const scored = scoreGpuAdapter({
          preference: pref,
          vendor: info.vendor,
          architecture: info.architecture,
          device: info.device,
          description: matchedDesc,
          supportsFp16,
          maxBufferSize: limits.maxBufferSize,
          maxComputeInvocationsPerWorkgroup: limits.maxComputeInvocationsPerWorkgroup,
          maxStorageBufferBindingSize: limits.maxStorageBufferBindingSize,
        });

        gpus.push({
          preference: pref,
          name: scored.name,
          vendor: info.vendor || (scored.isDiscreteLikely ? "External" : "Integrated"),
          architecture: info.architecture || "",
          supportsFp16,
          maxBufferSizeMB: Math.round((limits.maxBufferSize ?? 256 * 1024 * 1024) / (1024 * 1024)),
          maxWorkgroupInvocations: limits.maxComputeInvocationsPerWorkgroup ?? 256,
          powerScore: scored.powerScore,
          isDiscreteLikely: scored.isDiscreteLikely,
        });
      } catch {
        // Adapter preference unavailable on this device
      }
    }
  }

  // Deduplicate if system only exposes one physical GPU returned for both preferences
  let uniqueGpus = gpus;
  if (
    gpus.length === 2 &&
    gpus[0].name === gpus[1].name &&
    gpus[0].vendor === gpus[1].vendor &&
    gpus[0].supportsFp16 === gpus[1].supportsFp16 &&
    gpus[0].maxBufferSizeMB === gpus[1].maxBufferSizeMB
  ) {
    uniqueGpus = [gpus[0]];
  }

  const isDualGpu =
    uniqueGpus.length >= 2 ||
    electronGpuDevices.filter((d) => d.vendorId !== 0x1414).length >= 2;

  const bestPref = selectBestGpuPreference(uniqueGpus);
  const recommendedMode: GpuComputeMode = bestPref ?? "cpu";

  let activeBackendLabel = `CPU (${cpuCores} Threads · WASM)`;
  if (currentMode !== "cpu" && uniqueGpus.length > 0) {
    const chosen =
      currentMode === "auto"
        ? uniqueGpus.find((g) => g.preference === bestPref) ?? uniqueGpus[0]
        : uniqueGpus.find((g) => g.preference === currentMode) ?? uniqueGpus[0];
    const dtype = chosen.supportsFp16 ? "FP16" : "FP32";
    activeBackendLabel = `${chosen.name} (${dtype})`;
  }

  return {
    cpuCores,
    cpuModel,
    ramGB,
    hasSharedArrayBuffer,
    gpus: uniqueGpus,
    electronGpuDevices,
    recommendedMode,
    activeBackendLabel,
    isDualGpu,
  };
}
