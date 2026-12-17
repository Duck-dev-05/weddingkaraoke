import { useCallback, useEffect, useRef, useState } from "react";
import {
  AlertTriangle,
  CheckCircle2,
  Info,
  Mic,
  MicOff,
  RefreshCw,
  ShieldAlert,
  ShieldCheck,
  Speaker,
  Square,
  Volume2,
  VolumeX,
} from "lucide-react";
import {
  enumerateAudioDevices,
  getSystemAudioVolume,
  playSpeakerTestTone,
  requestMicrophonePermission,
  resolveSavedDeviceSelection,
  setSystemAudioMute,
  setSystemAudioVolume,
  startMicrophoneTest,
  subscribeAudioDeviceChanges,
  type ActiveMicrophoneTest,
  type AudioDevicesSnapshot,
  type AudioPermissionState,
  type SystemAudioVolumeState,
} from "../services/audioDeviceService";
import type { AppSettings, ToastKind } from "../types";

interface AudioSettingsPanelProps {
  settings: AppSettings;
  onSettingsChange: (patch: Partial<AppSettings>) => void;
  notify: (message: string, kind?: ToastKind) => void;
}

function Toggle({
  checked,
  onChange,
  label,
}: {
  checked: boolean;
  onChange: (value: boolean) => void;
  label: string;
}) {
  return (
    <button
      type="button"
      className={`switch${checked ? " on" : ""}`}
      role="switch"
      aria-checked={checked}
      aria-label={label}
      onClick={() => onChange(!checked)}
    >
      <span />
    </button>
  );
}

function formatRefreshClock(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "—";
  return date.toLocaleTimeString("vi-VN", {
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hour12: false,
  });
}

function PermissionBadge({ permission }: { permission: AudioPermissionState }) {
  if (permission === "granted") {
    return (
      <span className="welcome-media-badge is-active">
        <ShieldCheck size={13} />
        <span>Đã cấp quyền micro</span>
      </span>
    );
  }
  if (permission === "denied") {
    return (
      <span className="welcome-media-badge is-error">
        <ShieldAlert size={13} />
        <span>Quyền micro bị chặn</span>
      </span>
    );
  }
  if (permission === "unsupported") {
    return (
      <span className="welcome-media-badge is-default">
        <MicOff size={13} />
        <span>Không hỗ trợ</span>
      </span>
    );
  }
  return (
    <span className="welcome-media-badge is-draft">
      <Mic size={13} />
      <span>Chưa cấp quyền</span>
    </span>
  );
}

export function AudioSettingsPanel({
  settings,
  onSettingsChange,
  notify,
}: AudioSettingsPanelProps) {
  const [snapshot, setSnapshot] = useState<AudioDevicesSnapshot | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const [requestingPermission, setRequestingPermission] = useState(false);
  const [testingSpeaker, setTestingSpeaker] = useState(false);
  const [systemVolume, setSystemVolume] = useState<SystemAudioVolumeState>({
    supported: false,
    volumePercent: 0,
    muted: false,
  });

  const [micTestActive, setMicTestActive] = useState(false);
  const [micTestLabel, setMicTestLabel] = useState<string | null>(null);
  const [micLevel, setMicLevel] = useState(0);
  const [micError, setMicError] = useState<string | null>(null);
  const micSessionRef = useRef<ActiveMicrophoneTest | null>(null);

  const stopMicTest = useCallback(() => {
    if (micSessionRef.current) {
      micSessionRef.current.stop();
      micSessionRef.current = null;
    }
    setMicTestActive(false);
    setMicTestLabel(null);
    setMicLevel(0);
  }, []);

  const refreshDevices = useCallback(async (showToast = false) => {
    setRefreshing(true);
    try {
      const [next, sysVol] = await Promise.all([
        enumerateAudioDevices(),
        getSystemAudioVolume(),
      ]);
      setSnapshot(next);
      setSystemVolume(sysVol);
      if (showToast) {
        notify(
          `Đã cập nhật thiết bị: ${next.outputs.length} loa · ${next.inputs.length} micro`,
        );
      }
    } finally {
      setRefreshing(false);
    }
  }, [notify]);

  // Initial live discovery + live OS devicechange / permission listener
  useEffect(() => {
    void refreshDevices(false);
    const unsubscribe = subscribeAudioDeviceChanges(() => {
      void refreshDevices(false);
    });
    return () => {
      unsubscribe();
      stopMicTest();
    };
  }, [refreshDevices, stopMicTest]);

  const outputs = snapshot?.outputs ?? [];
  const inputs = snapshot?.inputs ?? [];
  const permission: AudioPermissionState = snapshot?.permission ?? "prompt";

  const outputResolution = resolveSavedDeviceSelection(
    settings.outputDevice,
    outputs,
  );
  const inputResolution = resolveSavedDeviceSelection(
    settings.inputDevice,
    inputs,
  );

  // Stop active microphone test cleanly if the selected microphone disappears
  useEffect(() => {
    if (micTestActive && inputResolution.state === "unavailable") {
      stopMicTest();
      setMicError("Micro đang kiểm tra đã bị ngắt kết nối.");
    }
  }, [micTestActive, inputResolution.state, stopMicTest]);

  async function handleRequestPermission() {
    setRequestingPermission(true);
    setMicError(null);
    try {
      const res = await requestMicrophonePermission();
      await refreshDevices(false);
      if (res.ok) {
        notify("Đã cấp quyền micro và cập nhật tên đầy đủ của thiết bị");
      } else if (res.error) {
        setMicError(res.error);
        notify(res.error, "info");
      }
    } finally {
      setRequestingPermission(false);
    }
  }

  async function handleTestSpeaker() {
    setTestingSpeaker(true);
    const targetId =
      outputResolution.state === "connected"
        ? outputResolution.device.deviceId
        : "default";
    const targetLabel =
      outputResolution.device?.label ?? "loa mặc định của hệ thống";
    try {
      const res = await playSpeakerTestTone(targetId);
      if (res.ok) {
        notify(`Đang phát tiếng chuông thử trên ${targetLabel}`);
      } else if (res.error) {
        notify(res.error, "info");
        void refreshDevices(false);
      }
    } finally {
      window.setTimeout(() => setTestingSpeaker(false), 450);
    }
  }

  async function handleToggleMicTest() {
    if (micTestActive) {
      stopMicTest();
      return;
    }

    setMicError(null);
    const targetId =
      inputResolution.state === "connected"
        ? inputResolution.device.deviceId
        : "default";

    const res = await startMicrophoneTest({
      deviceId: targetId,
      onLevel: (level) => setMicLevel(level),
      onEnded: (reason) => {
        micSessionRef.current = null;
        setMicTestActive(false);
        setMicTestLabel(null);
        setMicLevel(0);
        setMicError(reason);
        void refreshDevices(false);
      },
    });

    if (!res.ok) {
      setMicError(res.error);
      await refreshDevices(false);
      notify(res.error, "info");
      return;
    }

    micSessionRef.current = res.session;
    setMicTestActive(true);
    setMicTestLabel(res.session.deviceLabel);
    await refreshDevices(false);
  }

  function handleSelectInputDevice(deviceId: string) {
    if (micTestActive) {
      stopMicTest();
    }
    setMicError(null);
    onSettingsChange({ inputDevice: deviceId });
  }

  return (
    <div className="audio-settings-layout">
      {/* Device Status & Live Refresh Header */}
      <section className="audio-status-strip" aria-label="Trạng thái thiết bị âm thanh">
        <div className="audio-status-summary">
          <span className="audio-status-dot" aria-hidden="true" />
          <div className="audio-status-copy">
            <strong>
              {snapshot
                ? `Đã phát hiện ${outputs.length} loa · ${inputs.length} micro đang kết nối`
                : "Đang quét thiết bị âm thanh từ hệ điều hành…"}
            </strong>
            <span>
              {snapshot
                ? `Cập nhật lần cuối lúc ${formatRefreshClock(snapshot.lastRefreshedAt)} · Tự động cập nhật khi cắm/rút thiết bị (không gián đoạn nhạc đang phát).`
                : "Đang kiểm tra loa và micro hiện có."}
            </span>
          </div>
        </div>

        <div className="audio-status-actions">
          {snapshot && !snapshot.labelsAvailable && permission !== "denied" && (
            <button
              type="button"
              className="btn btn-sm"
              onClick={() => void handleRequestPermission()}
              disabled={requestingPermission}
            >
              <Mic size={14} />
              <span>
                {requestingPermission ? "Đang xin quyền…" : "Hiện tên đầy đủ"}
              </span>
            </button>
          )}
          <button
            type="button"
            className="btn btn-sm"
            onClick={() => void refreshDevices(true)}
            disabled={refreshing}
          >
            <RefreshCw size={14} className={refreshing ? "yt-spin" : undefined} />
            <span>{refreshing ? "Đang làm mới…" : "Làm mới thiết bị"}</span>
          </button>
        </div>
      </section>

      {snapshot?.error && (
        <div className="welcome-media-alert is-error" role="alert">
          <AlertTriangle size={16} />
          <div className="welcome-media-alert-copy">
            <strong>Không thể đọc danh sách thiết bị âm thanh</strong>
            <span>{snapshot.error}</span>
          </div>
        </div>
      )}

      <div className="settings-two-cols">
        {/* Section 1: Speakers & Output */}
        <section className="settings-panel-card">
          <div className="settings-card-head">
            <span className="settings-head-icon">
              <Speaker size={18} strokeWidth={1.85} />
            </span>
            <div className="welcome-media-head-copy">
              <div className="welcome-media-head-row">
                <h2>Loa &amp; thiết bị phát âm thanh</h2>
                <span className="welcome-media-badge is-active">
                  <span>{outputs.length} đang kết nối</span>
                </span>
              </div>
              <p>
                Danh sách loa, tai nghe, cổng HDMI, USB và Bluetooth đang khả dụng trên máy.
              </p>
              <div className="settings-scope-row">
                <span className="settings-scope-tag">Màn hình TV ngoài</span>
                <span className="settings-scope-tag">Bảng điều khiển</span>
                <span className="settings-behavior-note">
                  Tự động lưu · Áp dụng ngay
                </span>
              </div>
            </div>
          </div>

          {outputResolution.state === "unavailable" && (
            <div className="welcome-media-alert is-error" role="alert">
              <AlertTriangle size={16} />
              <div className="welcome-media-alert-copy">
                <strong>Loa đã lưu trước đó hiện không còn kết nối</strong>
                <span>
                  Thiết bị cũ đã ngắt kết nối hoặc không còn khả dụng. Hệ thống đang tạm dùng loa mặc định của Windows.
                </span>
              </div>
              <button
                type="button"
                className="btn btn-sm"
                onClick={() => onSettingsChange({ outputDevice: "default" })}
              >
                Dùng mặc định
              </button>
            </div>
          )}

          {/* Output Device List */}
          <div className="audio-device-list" role="radiogroup" aria-label="Danh sách loa">
            {outputs.length === 0 ? (
              <div className="audio-device-empty">
                <AlertTriangle size={16} />
                <span>Không tìm thấy thiết bị phát âm thanh nào đang kết nối.</span>
              </div>
            ) : (
              outputs.map((device) => {
                const isSelected =
                  (outputResolution.state === "connected" &&
                    outputResolution.device.deviceId === device.deviceId) ||
                  (outputResolution.state === "default" && device.isSystemDefault);
                const canSelect = Boolean(snapshot?.supportsOutputTestRouting);
                return (
                  <button
                    key={device.deviceId}
                    type="button"
                    role="radio"
                    aria-checked={isSelected}
                    className={`audio-device-row${isSelected ? " is-selected" : ""}`}
                    disabled={!canSelect}
                    onClick={() => {
                      if (!canSelect) return;
                      onSettingsChange({
                        outputDevice: device.isSystemDefault
                          ? "default"
                          : device.deviceId,
                      });
                    }}
                  >
                    <span className="audio-device-icon" aria-hidden="true">
                      <Speaker size={15} />
                    </span>
                    <div className="audio-device-info">
                      <strong>{device.label}</strong>
                      <div className="audio-device-tags">
                        <span className="audio-tag is-live">
                          <CheckCircle2 size={11} />
                          Đang kết nối
                        </span>
                        <span className="audio-tag">Loa / Đầu ra</span>
                        {device.isSystemDefault && (
                          <span className="audio-tag is-default">
                            Mặc định hệ thống
                          </span>
                        )}
                        {isSelected && canSelect && (
                          <span className="audio-tag is-selected">
                            Đang chọn thử loa
                          </span>
                        )}
                      </div>
                    </div>
                  </button>
                );
              })
            )}
          </div>

          {/* Application Output Volume (Real YouTubeStagePlayer & WelcomeVideoLayer control) */}
          <div className="settings-pref-list">
            <div className="settings-slider-item">
              <div className="settings-slider-head">
                <div className="settings-pref-copy">
                  <strong>Âm lượng nhạc nền trong ViKara</strong>
                  <span>
                    Âm lượng ứng dụng (riêng biệt với âm lượng tổng của Windows) · Áp dụng ngay cho sân khấu và TV.
                  </span>
                </div>
                <span className="settings-slider-pct">{settings.bgVolume}%</span>
              </div>
              <input
                type="range"
                className="range-bronze"
                min={0}
                max={100}
                step={1}
                value={settings.bgVolume}
                onChange={(event) =>
                  onSettingsChange({ bgVolume: Number(event.target.value) })
                }
                style={{ "--p": `${settings.bgVolume}%` } as React.CSSProperties}
                aria-label="Âm lượng nhạc nền trong ViKara"
              />
            </div>

            {systemVolume.supported && (
              <div className="settings-slider-item">
                <div className="settings-slider-head">
                  <div className="settings-pref-copy">
                    <strong>Âm lượng tổng của Windows (Loa mặc định)</strong>
                    <span>
                      Điều chỉnh trực tiếp âm lượng hệ thống Windows (WASAPI) cho loa đang phát.
                    </span>
                  </div>
                  <div className="settings-export-btns">
                    <button
                      type="button"
                      className="btn btn-sm"
                      onClick={() => {
                        const nextMuted = !systemVolume.muted;
                        setSystemVolume((prev) => ({ ...prev, muted: nextMuted }));
                        void setSystemAudioMute(nextMuted).then((res) => {
                          if (res) setSystemVolume(res);
                        });
                      }}
                      title={systemVolume.muted ? "Bật tiếng Windows" : "Tắt tiếng Windows"}
                    >
                      {systemVolume.muted ? <VolumeX size={13} /> : <Volume2 size={13} />}
                      <span>{systemVolume.muted ? "Đang tắt tiếng" : `${systemVolume.volumePercent}%`}</span>
                    </button>
                  </div>
                </div>
                <input
                  type="range"
                  className="range-bronze"
                  min={0}
                  max={100}
                  step={1}
                  value={systemVolume.muted ? 0 : systemVolume.volumePercent}
                  onChange={(event) => {
                    const nextVal = Number(event.target.value);
                    setSystemVolume((prev) => ({
                      ...prev,
                      volumePercent: nextVal,
                      muted: nextVal === 0 ? prev.muted : false,
                    }));
                    void setSystemAudioVolume(nextVal).then((res) => {
                      if (res) setSystemVolume(res);
                    });
                  }}
                  style={
                    {
                      "--p": `${systemVolume.muted ? 0 : systemVolume.volumePercent}%`,
                    } as React.CSSProperties
                  }
                  aria-label="Âm lượng tổng của Windows"
                />
              </div>
            )}
          </div>

          <div className="audio-card-actions">
            <button
              type="button"
              className="btn btn-primary"
              onClick={() => void handleTestSpeaker()}
              disabled={testingSpeaker || outputs.length === 0}
            >
              <Volume2 size={15} />
              <span>
                {testingSpeaker ? "Đang phát tiếng thử…" : "Phát thử loa đang chọn"}
              </span>
            </button>
          </div>

          <div className="settings-info-note">
            <Info size={15} />
            <span>
              Nhạc Karaoke YouTube luôn phát ra <strong>loa mặc định của Windows</strong>. Để chuyển đầu ra nhạc chính (VD: sang TV HDMI hoặc loa Bluetooth) hoặc chỉnh âm lượng tổng của loa, hãy chọn trong biểu tượng loa của Windows.
            </span>
          </div>
        </section>

        {/* Section 2: Microphones & Input */}
        <section className="settings-panel-card">
          <div className="settings-card-head">
            <span className="settings-head-icon">
              <Mic size={18} strokeWidth={1.85} />
            </span>
            <div className="welcome-media-head-copy">
              <div className="welcome-media-head-row">
                <h2>Micro &amp; thiết bị thu âm</h2>
                <PermissionBadge permission={permission} />
              </div>
              <p>
                Theo dõi các micro đang kết nối và kiểm tra tín hiệu đầu vào thực tế.
              </p>
              <div className="settings-scope-row">
                <span className="settings-scope-tag">Bảng điều khiển</span>
                <span className="settings-behavior-note">
                  Kiểm tra an toàn · Không phát ra loa
                </span>
              </div>
            </div>
          </div>

          {permission === "denied" && (
            <div className="welcome-media-alert is-error" role="alert">
              <ShieldAlert size={16} />
              <div className="welcome-media-alert-copy">
                <strong>Quyền truy cập micro đang bị chặn</strong>
                <span>
                  Mở Windows Settings → Privacy &amp; security → Microphone và bật quyền cho ứng dụng, sau đó bấm Làm mới thiết bị.
                </span>
              </div>
            </div>
          )}

          {inputResolution.state === "unavailable" && (
            <div className="welcome-media-alert is-error" role="alert">
              <AlertTriangle size={16} />
              <div className="welcome-media-alert-copy">
                <strong>Micro đã lưu trước đó hiện không còn kết nối</strong>
                <span>
                  Thiết bị cũ đã ngắt kết nối hoặc không còn khả dụng. Hãy chọn lại micro đang kết nối bên dưới.
                </span>
              </div>
              <button
                type="button"
                className="btn btn-sm"
                onClick={() => handleSelectInputDevice("default")}
              >
                Dùng mặc định
              </button>
            </div>
          )}

          {micError && (
            <div className="welcome-media-alert is-error" role="alert">
              <AlertTriangle size={16} />
              <span>{micError}</span>
            </div>
          )}

          {/* Input Device List */}
          <div className="audio-device-list" role="radiogroup" aria-label="Danh sách micro">
            {inputs.length === 0 ? (
              <div className="audio-device-empty">
                <MicOff size={16} />
                <span>Không phát hiện micro nào đang kết nối với máy tính.</span>
              </div>
            ) : (
              inputs.map((device) => {
                const isSelected =
                  (inputResolution.state === "connected" &&
                    inputResolution.device.deviceId === device.deviceId) ||
                  (inputResolution.state === "default" && device.isSystemDefault);
                return (
                  <button
                    key={device.deviceId}
                    type="button"
                    role="radio"
                    aria-checked={isSelected}
                    className={`audio-device-row${isSelected ? " is-selected" : ""}`}
                    onClick={() =>
                      handleSelectInputDevice(
                        device.isSystemDefault ? "default" : device.deviceId,
                      )
                    }
                  >
                    <span className="audio-device-icon" aria-hidden="true">
                      <Mic size={15} />
                    </span>
                    <div className="audio-device-info">
                      <strong>{device.label}</strong>
                      <div className="audio-device-tags">
                        <span className="audio-tag is-live">
                          <CheckCircle2 size={11} />
                          Đang kết nối
                        </span>
                        <span className="audio-tag">Micro / Đầu vào</span>
                        {device.isSystemDefault && (
                          <span className="audio-tag is-default">
                            Mặc định hệ thống
                          </span>
                        )}
                        {isSelected && (
                          <span className="audio-tag is-selected">
                            Đang chọn kiểm tra
                          </span>
                        )}
                      </div>
                    </div>
                  </button>
                );
              })
            )}
          </div>

          {/* Safe Real-Time Microphone Test & Input Meter */}
          <div className="mic-test-box">
            <div className="mic-test-head">
              <div className="settings-pref-copy">
                <strong>Kiểm tra tín hiệu micro</strong>
                <span>
                  {micTestActive
                    ? `Đang đo mức âm thanh thực tế từ: ${micTestLabel ?? "micro đã chọn"}`
                    : "Bấm kiểm tra và nói thử để xác nhận micro đang thu tín hiệu (không phát ra loa nên không gây hú)."}
                </span>
              </div>

              {permission === "prompt" && !snapshot?.labelsAvailable ? (
                <button
                  type="button"
                  className="btn btn-primary"
                  onClick={() => void handleToggleMicTest()}
                  disabled={inputs.length === 0}
                >
                  <Mic size={15} />
                  <span>Cấp quyền &amp; kiểm tra</span>
                </button>
              ) : (
                <button
                  type="button"
                  className={`btn${micTestActive ? " btn-rose" : " btn-primary"}`}
                  onClick={() => void handleToggleMicTest()}
                  disabled={
                    inputs.length === 0 ||
                    permission === "denied" ||
                    permission === "unsupported"
                  }
                >
                  {micTestActive ? <Square size={14} /> : <Mic size={15} />}
                  <span>
                    {micTestActive ? "Dừng kiểm tra" : "Kiểm tra micro"}
                  </span>
                </button>
              )}
            </div>

            {micTestActive && (
              <div
                className="mic-meter-wrap"
                role="meter"
                aria-label="Mức tín hiệu micro thực tế"
                aria-valuemin={0}
                aria-valuemax={100}
                aria-valuenow={micLevel}
              >
                <div className="mic-meter-track">
                  <div
                    className="mic-meter-fill"
                    style={{ width: `${micLevel}%` }}
                  />
                </div>
                <span className="mic-meter-pct">{micLevel}%</span>
              </div>
            )}
          </div>

          <div className="settings-info-note">
            <Info size={15} />
            <span>
              ViKara chỉ kiểm tra tín hiệu micro và không xử lý âm lượng micro trực tiếp khi hát. Hãy chỉnh âm lượng micro, vang (echo) và tông giọng trên bàn mixer hoặc amply sân khấu.
            </span>
          </div>
        </section>
      </div>

      {/* Section 3: Karaoke Playback Behavior */}
      <section className="settings-panel-card">
        <div className="settings-card-head">
          <span className="settings-head-icon">
            <Volume2 size={18} strokeWidth={1.85} />
          </span>
          <div className="welcome-media-head-copy">
            <h2>Chế độ phát &amp; tìm kiếm Karaoke</h2>
            <p>Tuỳ chỉnh tự động qua bài và cách tìm phiên bản Karaoke.</p>
            <div className="settings-scope-row">
              <span className="settings-scope-tag">Bảng điều khiển</span>
              <span className="settings-scope-tag">Màn hình TV ngoài</span>
              <span className="settings-behavior-note">
                Tự động lưu · Áp dụng ngay
              </span>
            </div>
          </div>
        </div>

        <div className="settings-pref-list">
          <div className="settings-pref-item">
            <div className="settings-pref-copy">
              <strong>Tự động phát bài kế tiếp</strong>
              <span>
                Khi bài đang hát kết thúc, hệ thống tự chuyển sang bài tiếp theo trong Hàng chờ.
              </span>
            </div>
            <Toggle
              checked={settings.autoNext}
              onChange={(value) => onSettingsChange({ autoNext: value })}
              label="Tự động phát bài kế tiếp"
            />
          </div>

          <div className="settings-pref-item">
            <div className="settings-pref-copy">
              <strong>Tự động thêm từ khoá “karaoke” khi tìm kiếm</strong>
              <span>
                Giúp kết quả tìm kiếm trong Kho bài hát tập trung vào bản Karaoke. Áp dụng cho lượt tìm kiếm tiếp theo.
              </span>
            </div>
            <Toggle
              checked={settings.youtubeKaraokeOnly}
              onChange={(value) =>
                onSettingsChange({ youtubeKaraokeOnly: value })
              }
              label="Tự động thêm từ khoá karaoke khi tìm kiếm"
            />
          </div>
        </div>
      </section>
    </div>
  );
}
