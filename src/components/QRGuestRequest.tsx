import { useCallback, useEffect, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { getGuestServerYouTubeCredentials } from "../youtube";

interface QRGuestRequestProps {
    onNotify: (message: string, kind?: "success" | "info" | "music" | "plus") => void;
    /** Reports the active guest server address, or empty string when stopped. */
    onServerChange?: (lanIp: string, port: number) => void;
}

// QR Server API configuration
const QR_SERVER_BASE = "https://api.qrserver.com/v1/create-qr-code/";
const QR_SIZE = "300x300";
const QR_ECC = "M"; // Medium error correction

interface GuestServerStatus {
  running: boolean;
  port: number;
}

export function QRGuestRequest({ onNotify, onServerChange }: QRGuestRequestProps) {
  const [lanIp, setLanIp] = useState<string>("");
  const [port, setPort] = useState<number>(14201);
  const [qrImageUrl, setQrImageUrl] = useState<string>("");
  const [qrLoading, setQrLoading] = useState<boolean>(false);
  const [qrError, setQrError] = useState<boolean>(false);
  const [connectionStatus, setConnectionStatus] = useState<
    "idle" | "starting" | "ready" | "error"
  >("idle");
  const [guestUrl, setGuestUrl] = useState<string>("");
  const [showQr, setShowQr] = useState<boolean>(true);

  const buildQrUrl = useCallback((data: string) => {
    const params = new URLSearchParams({
      size: QR_SIZE,
      data: data,
      ecc: QR_ECC,
    });
    return `${QR_SERVER_BASE}?${params.toString()}`;
  }, []);

  // Sync UI with the real Rust guest server state when this panel mounts or reopens.
  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const status = await invoke<GuestServerStatus>("get_guest_server_status_cmd");
        if (cancelled || !status.running) return;
        const currentIp = await invoke<string>("get_lan_ip");
        if (cancelled) return;
        const activePort = status.port || 14201;
        const url = `http://${currentIp}:${activePort}/`;
        setLanIp(currentIp);
        setPort(activePort);
        setGuestUrl(url);
        setConnectionStatus("ready");
        setQrError(false);
        setQrLoading(true);
        setQrImageUrl(buildQrUrl(url));
        onServerChange?.(currentIp, activePort);
      } catch (error) {
        // Not in Tauri runtime or status query failed: keep the idle state.
        console.error("Failed to read guest server status:", error);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [buildQrUrl, onServerChange]);

  const startServer = useCallback(async () => {
    setConnectionStatus("starting");
    setQrError(false);
    try {
      const lanIp = await invoke<string>("get_lan_ip");
      setLanIp(lanIp);
      // Send the same ordered credential strategy used by operator YouTube search.
      // Keys stay in the Tauri invoke payload and Rust memory, never in the guest page.
      const actualPort = await invoke<number>("start_guest_server_cmd", {
        port,
        credentials: getGuestServerYouTubeCredentials(),
      });
      const url = `http://${lanIp}:${actualPort}/`;
      setPort(actualPort);
      setGuestUrl(url);
      setConnectionStatus("ready");
      onServerChange?.(lanIp, actualPort);
      onNotify("Máy chủ QR đã khởi động", "success");

      // Generate QR code via QR Server API
      setQrLoading(true);
      const qrUrl = buildQrUrl(url);
      setQrImageUrl(qrUrl);
    } catch (error) {
      console.error("Failed to start guest server:", error);
      setConnectionStatus("error");
      onNotify("Không thể khởi động máy chủ QR", "info");
    }
  }, [port, onNotify, onServerChange, buildQrUrl]);

  const stopServer = useCallback(async () => {
    try {
      await invoke("stop_guest_server_cmd");
      setConnectionStatus("idle");
      setQrImageUrl("");
      setLanIp("");
      setGuestUrl("");
      setQrLoading(false);
      setQrError(false);
      onServerChange?.("", 0);
      onNotify("Máy chủ QR đã dừng", "info");
    } catch (error) {
      console.error("Failed to stop guest server:", error);
      onNotify("Không thể dừng máy chủ QR", "info");
    }
  }, [onNotify, onServerChange]);

  const toggleQr = useCallback(() => {
    setShowQr((prev) => !prev);
  }, []);

  const handleQrLoad = useCallback(() => {
    setQrLoading(false);
  }, []);

  const handleQrError = useCallback(() => {
    setQrLoading(false);
    setQrError(true);
  }, []);

  return (
    <div className="qr-guest-request">
      <div className="qr-header">
        <h3>QR Yêu cầu bài hát</h3>
        <button
          className="qr-toggle"
          onClick={toggleQr}
          title={showQr ? "Ẩn QR" : "Hiện QR"}
        >
          {showQr ? "Ẩn" : "Hiện"}
        </button>
      </div>

      {connectionStatus === "idle" && (
        <button className="qr-start-btn" onClick={startServer}>
          Khởi động máy chủ QR
        </button>
      )}

      {connectionStatus === "starting" && (
        <div className="qr-status connecting">Đang khởi động...</div>
      )}

      {connectionStatus === "error" && (
        <div className="qr-status error">Lỗi kết nối</div>
      )}

      {connectionStatus === "ready" && showQr && (
        <div className="qr-content">
          <div className="qr-code-container">
            {qrLoading && (
              <div className="qr-loading">Đang tải QR...</div>
            )}
            {qrError && (
              <div className="qr-error-fallback">
                <p>Không thể tải QR từ QR Server.</p>
                <p>Sử dụng URL bên dưới:</p>
              </div>
            )}
            {qrImageUrl && !qrError && (
              <img
                src={qrImageUrl}
                alt="QR Code"
                className="qr-code"
                onLoad={handleQrLoad}
                onError={handleQrError}
              />
            )}
          </div>
          <div className="qr-url">
            <span className="qr-url-label">Hoặc truy cập:</span>
            <a
              className="qr-url-value"
              href={guestUrl}
              target="_blank"
              rel="noopener noreferrer"
            >
              {guestUrl}
            </a>
          </div>
          <div className="qr-status ready">
            Máy chủ đang chạy trên {lanIp}:{port}
          </div>
          <button className="qr-stop-btn" onClick={stopServer}>
            Dừng máy chủ
          </button>
        </div>
      )}

      {connectionStatus === "ready" && !showQr && (
        <div className="qr-hidden">
          QR đã ẩn. Bấm "Hiện" để hiển thị lại.
        </div>
      )}
    </div>
  );
}