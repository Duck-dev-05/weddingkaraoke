export type AudioDeviceCategory = "output" | "input";

export type AudioPermissionState =
  | "granted"
  | "prompt"
  | "denied"
  | "unsupported";

export interface DiscoveredAudioDevice {
  /** Internal OS/browser identifier. Never display directly to end users. */
  deviceId: string;
  groupId: string;
  /** Human-readable device name exposed by the OS (or honest fallback when labels are hidden). */
  label: string;
  category: AudioDeviceCategory;
  /** True when the OS currently designates this device as the system default. */
  isSystemDefault: boolean;
  /** Always true for devices returned by live OS enumeration. */
  available: true;
}

export interface AudioDevicesSnapshot {
  outputs: DiscoveredAudioDevice[];
  inputs: DiscoveredAudioDevice[];
  permission: AudioPermissionState;
  labelsAvailable: boolean;
  supportsOutputTestRouting: boolean;
  lastRefreshedAt: string;
  error: string | null;
}

export type SavedDeviceStatus =
  | { state: "default"; device: DiscoveredAudioDevice | null }
  | { state: "connected"; device: DiscoveredAudioDevice }
  | { state: "unavailable"; device: null };

interface AudioContextWithSink extends AudioContext {
  setSinkId?: (deviceId: string) => Promise<void>;
}

const DEFAULT_PREFIX_RE = /^(?:default|mặc định|communications|liên lạc)\s*[-–—:]\s*/i;

function stripDefaultPrefix(label: string): string {
  return label.replace(DEFAULT_PREFIX_RE, "").trim();
}

function normalizeLabelKey(label: string): string {
  return stripDefaultPrefix(label).toLowerCase().replace(/\s+/g, " ").trim();
}

export function supportsAudioContextSinkRouting(): boolean {
  if (typeof window === "undefined") return false;
  const Ctor = window.AudioContext as
    | (typeof AudioContext & { prototype?: AudioContextWithSink })
    | undefined;
  return Boolean(Ctor && typeof Ctor.prototype?.setSinkId === "function");
}

export async function queryMicrophonePermission(): Promise<AudioPermissionState> {
  if (typeof navigator === "undefined" || !navigator.mediaDevices) {
    return "unsupported";
  }
  if (!navigator.permissions?.query) {
    return "prompt";
  }
  try {
    const status = await navigator.permissions.query({
      name: "microphone" as PermissionName,
    });
    if (
      status.state === "granted" ||
      status.state === "prompt" ||
      status.state === "denied"
    ) {
      return status.state;
    }
    return "prompt";
  } catch {
    return "prompt";
  }
}

/**
 * Normalizes raw `MediaDeviceInfo[]` into deduplicated output and input device lists.
 *
 * Chromium/WebView2 exposes a virtual `deviceId === "default"` entry alongside the
 * physical device it points to. We match the virtual default entry to its physical
 * counterpart (by `groupId` or stripped label) so each physical device appears once
 * with an accurate `isSystemDefault` indicator.
 */
export function normalizeMediaDevices(
  rawDevices: readonly MediaDeviceInfo[],
  category: AudioDeviceCategory,
): DiscoveredAudioDevice[] {
  const kind: MediaDeviceKind =
    category === "output" ? "audiooutput" : "audioinput";
  const matching = rawDevices.filter((d) => d.kind === kind);
  if (matching.length === 0) return [];

  const defaultEntry = matching.find((d) => d.deviceId === "default");
  const defaultGroupId = defaultEntry?.groupId || "";
  const defaultCleanLabel = defaultEntry?.label
    ? normalizeLabelKey(defaultEntry.label)
    : "";

  // Filter out Chromium's virtual "default" and "communications" aliases when physical devices exist.
  const physical = matching.filter(
    (d) => d.deviceId !== "default" && d.deviceId !== "communications",
  );

  if (physical.length === 0) {
    // Only the virtual default entry was returned (e.g., before permission is granted).
    const fallback = defaultEntry ?? matching[0];
    const cleanLabel = fallback.label
      ? stripDefaultPrefix(fallback.label)
      : category === "output"
        ? "Loa mặc định của hệ thống"
        : "Micro mặc định của hệ thống";
    return [
      {
        deviceId: fallback.deviceId || "default",
        groupId: fallback.groupId || "",
        label: cleanLabel,
        category,
        isSystemDefault: true,
        available: true,
      },
    ];
  }

  let matchedDefaultIndex = -1;
  if (defaultEntry) {
    // Prefer matching by cleaned label first (most accurate when multiple endpoints share a groupId).
    if (defaultCleanLabel) {
      matchedDefaultIndex = physical.findIndex(
        (d) => normalizeLabelKey(d.label) === defaultCleanLabel,
      );
    }
    if (matchedDefaultIndex === -1 && defaultGroupId) {
      matchedDefaultIndex = physical.findIndex(
        (d) => d.groupId && d.groupId === defaultGroupId,
      );
    }
  }
  if (matchedDefaultIndex === -1 && physical.length === 1) {
    matchedDefaultIndex = 0;
  }

  const normalized: DiscoveredAudioDevice[] = physical.map((d, index) => {
    const cleanLabel = d.label ? stripDefaultPrefix(d.label) : "";
    const fallbackName =
      category === "output"
        ? `Thiết bị phát âm thanh ${index + 1}`
        : `Thiết bị thu âm ${index + 1}`;
    return {
      deviceId: d.deviceId,
      groupId: d.groupId || "",
      label: cleanLabel || fallbackName,
      category,
      isSystemDefault: index === matchedDefaultIndex,
      available: true,
    };
  });

  // Sort system default first, then alphabetically by label for stable UI rendering.
  normalized.sort((a, b) => {
    if (a.isSystemDefault !== b.isSystemDefault) {
      return a.isSystemDefault ? -1 : 1;
    }
    return a.label.localeCompare(b.label, "vi");
  });

  return normalized;
}

/**
 * Performs live OS audio device enumeration without touching active Karaoke playback.
 */
export async function enumerateAudioDevices(): Promise<AudioDevicesSnapshot> {
  const lastRefreshedAt = new Date().toISOString();
  const supportsOutputTestRouting = supportsAudioContextSinkRouting();

  if (
    typeof navigator === "undefined" ||
    !navigator.mediaDevices?.enumerateDevices
  ) {
    return {
      outputs: [],
      inputs: [],
      permission: "unsupported",
      labelsAvailable: false,
      supportsOutputTestRouting,
      lastRefreshedAt,
      error: "Môi trường hiện tại không hỗ trợ liệt kê thiết bị âm thanh.",
    };
  }

  try {
    const [rawDevices, permission] = await Promise.all([
      navigator.mediaDevices.enumerateDevices(),
      queryMicrophonePermission(),
    ]);

    const outputs = normalizeMediaDevices(rawDevices, "output");
    const inputs = normalizeMediaDevices(rawDevices, "input");
    const labelsAvailable = rawDevices.some(
      (d) =>
        (d.kind === "audiooutput" || d.kind === "audioinput") &&
        Boolean(d.label?.trim()),
    );

    const effectivePermission: AudioPermissionState =
      permission === "prompt" && labelsAvailable ? "granted" : permission;

    return {
      outputs,
      inputs,
      permission: effectivePermission,
      labelsAvailable,
      supportsOutputTestRouting,
      lastRefreshedAt,
      error: null,
    };
  } catch (err) {
    return {
      outputs: [],
      inputs: [],
      permission: await queryMicrophonePermission(),
      labelsAvailable: false,
      supportsOutputTestRouting,
      lastRefreshedAt,
      error:
        err instanceof Error
          ? err.message
          : "Không thể đọc danh sách thiết bị âm thanh từ hệ điều hành.",
    };
  }
}

/**
 * Requests microphone permission solely to reveal OS device labels and allow
 * safe microphone testing, immediately releasing all media tracks afterward.
 */
export async function requestMicrophonePermission(): Promise<{
  ok: boolean;
  permission: AudioPermissionState;
  error?: string;
}> {
  if (
    typeof navigator === "undefined" ||
    !navigator.mediaDevices?.getUserMedia
  ) {
    return {
      ok: false,
      permission: "unsupported",
      error: "Môi trường hiện tại không hỗ trợ truy cập micro.",
    };
  }

  try {
    const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    stream.getTracks().forEach((track) => track.stop());
    return { ok: true, permission: "granted" };
  } catch (err) {
    const isDenied =
      err instanceof DOMException &&
      (err.name === "NotAllowedError" || err.name === "PermissionDeniedError");
    const isNotFound =
      err instanceof DOMException &&
      (err.name === "NotFoundError" || err.name === "DevicesNotFoundError");
    return {
      ok: false,
      permission: isDenied ? "denied" : await queryMicrophonePermission(),
      error: isDenied
        ? "Quyền micro đã bị từ chối. Hãy cấp quyền micro cho ứng dụng trong cài đặt hệ thống."
        : isNotFound
          ? "Không tìm thấy micro nào đang kết nối với máy tính."
          : "Không thể truy cập micro lúc này.",
    };
  }
}

/**
 * Revalidates a persisted device ID against live OS enumeration.
 * Never claims an unavailable/disconnected saved device is connected.
 */
export function resolveSavedDeviceSelection(
  savedDeviceId: string | null | undefined,
  liveDevices: readonly DiscoveredAudioDevice[],
): SavedDeviceStatus {
  const defaultDevice =
    liveDevices.find((d) => d.isSystemDefault) ?? liveDevices[0] ?? null;

  const cleanId = (savedDeviceId ?? "").trim();
  if (!cleanId || cleanId === "default") {
    return { state: "default", device: defaultDevice };
  }

  const exact = liveDevices.find((d) => d.deviceId === cleanId);
  if (exact) {
    return { state: "connected", device: exact };
  }

  return { state: "unavailable", device: null };
}

/**
 * Subscribes to OS-level audio device connect/disconnect/default changes and
 * microphone permission changes, invoking `onChange` with a short debounce.
 */
export function subscribeAudioDeviceChanges(onChange: () => void): () => void {
  if (typeof navigator === "undefined") return () => undefined;

  let debounceTimer: number | null = null;
  const trigger = () => {
    if (debounceTimer !== null) {
      window.clearTimeout(debounceTimer);
    }
    debounceTimer = window.setTimeout(() => {
      debounceTimer = null;
      onChange();
    }, 220);
  };

  navigator.mediaDevices?.addEventListener?.("devicechange", trigger);

  let permStatus: PermissionStatus | null = null;
  let cancelled = false;
  if (navigator.permissions?.query) {
    void navigator.permissions
      .query({ name: "microphone" as PermissionName })
      .then((status) => {
        if (cancelled) return;
        permStatus = status;
        status.addEventListener("change", trigger);
      })
      .catch(() => undefined);
  }

  return () => {
    cancelled = true;
    if (debounceTimer !== null) {
      window.clearTimeout(debounceTimer);
    }
    navigator.mediaDevices?.removeEventListener?.("devicechange", trigger);
    permStatus?.removeEventListener("change", trigger);
  };
}

/**
 * Plays a short, safe two-tone chime on the chosen output device (or Windows default)
 * without interrupting any active YouTube Karaoke playback.
 */
export async function playSpeakerTestTone(
  outputDeviceId: string | null | undefined,
): Promise<{ ok: boolean; routedToSelected: boolean; error?: string }> {
  if (typeof window === "undefined" || !window.AudioContext) {
    return {
      ok: false,
      routedToSelected: false,
      error: "Môi trường hiện tại không hỗ trợ phát âm thanh thử.",
    };
  }

  const context = new window.AudioContext() as AudioContextWithSink;
  let routedToSelected = false;
  try {
    const cleanId = (outputDeviceId ?? "").trim();
    if (cleanId && cleanId !== "default") {
      if (typeof context.setSinkId === "function") {
        await context.setSinkId(cleanId);
        routedToSelected = true;
      } else {
        await context.close();
        return {
          ok: false,
          routedToSelected: false,
          error:
            "Trình duyệt không hỗ trợ chọn loa riêng. Đang dùng loa mặc định của Windows.",
        };
      }
    }

    const startAt = context.currentTime + 0.02;
    const oscillator = context.createOscillator();
    const gain = context.createGain();
    oscillator.type = "sine";
    oscillator.frequency.setValueAtTime(523.25, startAt);
    oscillator.frequency.setValueAtTime(659.25, startAt + 0.14);
    gain.gain.setValueAtTime(0.001, startAt);
    gain.gain.exponentialRampToValueAtTime(0.14, startAt + 0.04);
    gain.gain.exponentialRampToValueAtTime(0.001, startAt + 0.34);
    oscillator.connect(gain);
    gain.connect(context.destination);
    oscillator.onended = () => void context.close();
    oscillator.start(startAt);
    oscillator.stop(startAt + 0.36);

    return { ok: true, routedToSelected };
  } catch {
    await context.close().catch(() => undefined);
    return {
      ok: false,
      routedToSelected: false,
      error: "Không thể phát tiếng thử trên loa đã chọn. Thiết bị có thể vừa ngắt kết nối.",
    };
  }
}

export interface ActiveMicrophoneTest {
  stop: () => void;
  deviceLabel: string;
}

export interface SystemAudioVolumeState {
  supported: boolean;
  volumePercent: number;
  muted: boolean;
}

export async function getSystemAudioVolume(): Promise<SystemAudioVolumeState> {
  if (typeof window === "undefined" || !("__TAURI_INTERNALS__" in window)) {
    return { supported: false, volumePercent: 0, muted: false };
  }
  try {
    const { invoke } = await import("@tauri-apps/api/core");
    return await invoke<SystemAudioVolumeState>("get_system_audio_volume");
  } catch {
    return { supported: false, volumePercent: 0, muted: false };
  }
}

export async function setSystemAudioVolume(
  volumePercent: number,
): Promise<SystemAudioVolumeState | null> {
  if (typeof window === "undefined" || !("__TAURI_INTERNALS__" in window)) {
    return null;
  }
  try {
    const { invoke } = await import("@tauri-apps/api/core");
    return await invoke<SystemAudioVolumeState>("set_system_audio_volume", {
      volumePercent: Math.max(0, Math.min(100, Math.round(volumePercent))),
    });
  } catch {
    return null;
  }
}

export async function setSystemAudioMute(
  muted: boolean,
): Promise<SystemAudioVolumeState | null> {
  if (typeof window === "undefined" || !("__TAURI_INTERNALS__" in window)) {
    return null;
  }
  try {
    const { invoke } = await import("@tauri-apps/api/core");
    return await invoke<SystemAudioVolumeState>("set_system_audio_mute", {
      muted,
    });
  } catch {
    return null;
  }
}

/**
 * Starts a safe microphone input-level monitor using Web Audio `AnalyserNode`.
 * Audio is NEVER routed to speakers (zero feedback), and real PCM RMS levels (0–100)
 * are reported only while the live microphone stream is active.
 */
export async function startMicrophoneTest(params: {
  deviceId?: string | null;
  onLevel: (levelPercent: number) => void;
  onEnded?: (reason: string) => void;
}): Promise<
  | { ok: true; session: ActiveMicrophoneTest }
  | { ok: false; permission: AudioPermissionState; error: string }
> {
  if (
    typeof navigator === "undefined" ||
    !navigator.mediaDevices?.getUserMedia ||
    typeof window === "undefined" ||
    !window.AudioContext
  ) {
    return {
      ok: false,
      permission: "unsupported",
      error: "Môi trường hiện tại không hỗ trợ kiểm tra micro.",
    };
  }

  const cleanId = (params.deviceId ?? "").trim();
  const audioConstraints: MediaTrackConstraints | boolean =
    cleanId && cleanId !== "default"
      ? {
          deviceId: { exact: cleanId },
          echoCancellation: false,
          noiseSuppression: false,
          autoGainControl: false,
        }
      : {
          echoCancellation: false,
          noiseSuppression: false,
          autoGainControl: false,
        };

  let stream: MediaStream;
  try {
    stream = await navigator.mediaDevices.getUserMedia({
      audio: audioConstraints,
    });
  } catch (err) {
    const isDenied =
      err instanceof DOMException &&
      (err.name === "NotAllowedError" || err.name === "PermissionDeniedError");
    const isUnavailable =
      err instanceof DOMException &&
      (err.name === "OverconstrainedError" ||
        err.name === "NotFoundError" ||
        err.name === "DevicesNotFoundError");
    return {
      ok: false,
      permission: isDenied ? "denied" : await queryMicrophonePermission(),
      error: isDenied
        ? "Quyền micro đang bị chặn. Hãy cấp quyền micro trong cài đặt hệ thống rồi thử lại."
        : isUnavailable
          ? "Micro đã chọn hiện không khả dụng hoặc đã ngắt kết nối."
          : "Không thể mở micro để kiểm tra lúc này.",
    };
  }

  const context = new window.AudioContext();
  const source = context.createMediaStreamSource(stream);
  const analyser = context.createAnalyser();
  analyser.fftSize = 512;
  analyser.smoothingTimeConstant = 0.72;
  // Connect ONLY to analyser (never to context.destination) to prevent acoustic feedback.
  source.connect(analyser);

  const samples = new Uint8Array(analyser.fftSize);
  let stopped = false;
  let rafId = 0;

  const stop = () => {
    if (stopped) return;
    stopped = true;
    window.cancelAnimationFrame(rafId);
    try {
      source.disconnect();
      analyser.disconnect();
    } catch {
      // Ignore disconnect errors
    }
    stream.getTracks().forEach((track) => {
      track.onended = null;
      track.stop();
    });
    void context.close().catch(() => undefined);
    params.onLevel(0);
  };

  const track = stream.getAudioTracks()[0];
  if (track) {
    track.onended = () => {
      if (stopped) return;
      stop();
      params.onEnded?.("Micro đang kiểm tra vừa bị ngắt kết nối.");
    };
  }

  const tick = () => {
    if (stopped) return;
    analyser.getByteTimeDomainData(samples);
    let sumSq = 0;
    for (let i = 0; i < samples.length; i += 1) {
      const centered = (samples[i] - 128) / 128;
      sumSq += centered * centered;
    }
    const rms = Math.sqrt(sumSq / samples.length);
    const level = Math.min(100, Math.round(rms * 260));
    params.onLevel(level);
    rafId = window.requestAnimationFrame(tick);
  };
  rafId = window.requestAnimationFrame(tick);

  return {
    ok: true,
    session: {
      stop,
      deviceLabel: track?.label
        ? stripDefaultPrefix(track.label)
        : "Micro đang kết nối",
    },
  };
}
