import { useEffect, useState } from "react";

// QR Server API configuration (same as QRGuestRequest)
const QR_SERVER_BASE = "https://api.qrserver.com/v1/create-qr-code/";
const QR_ECC = "M"; // Medium error correction

interface QrCodeDisplayProps {
    /** LAN IP detected from the guest server (e.g. "192.168.1.42") */
    lanIp?: string;
    /** Guest server port (default 14201) */
    port?: number;
    /** QR code image size in pixels (width=height) */
    size?: number;
    /** Optional callback for QR loading status messages */
    onNotify?: (message: string, kind?: "success" | "info" | "plus") => void;
}

/**
 * Builds the QR Server API URL for the given guest URL data.
 */
const buildQrUrl = (data: string) => {
    const params = new URLSearchParams({
        size: "300x300",
        data: data,
        ecc: QR_ECC,
    });
    return `${QR_SERVER_BASE}?${params.toString()}`;
};

export function QrCodeDisplay({
    lanIp,
    port = 14201,
    size = 300,
    onNotify,
}: QrCodeDisplayProps) {
    const [qrImageUrl, setQrImageUrl] = useState<string>("");
    const [qrLoading, setQrLoading] = useState<boolean>(true);
    const [qrError, setQrError] = useState<boolean>(false);
    const [guestUrl, setGuestUrl] = useState<string>("");

    useEffect(() => {
        if (!lanIp) {
            setQrImageUrl("");
            setQrLoading(false);
            return;
        }

        const url = `http://${lanIp}:${port}/`;
        setGuestUrl(url);

        setQrLoading(true);
        setQrError(false);
        const qrUrl = buildQrUrl(url);
        setQrImageUrl(qrUrl);
    }, [lanIp, port]);

    const handleQrLoad = () => {
        setQrLoading(false);
    };

    const handleQrError = () => {
        setQrLoading(false);
        setQrError(true);
        onNotify?.("Không thể tải QR từ QR Server", "info");
    };

    if (!lanIp) {
        return (
            <div className="qr-code-display">
                <p className="qr-fallback-text">Máy chủ QR chưa khởi động</p>
            </div>
        );
    }

    return (
        <div className="qr-code-display">
            {qrLoading && (
                <div className="qr-loading">Đang tải QR...</div>
            )}

            {qrError && (
                <div className="qr-error-fallback">
                    <p>Không thể tải QR từ QR Server.</p>
                    <p>Sử dụng URL bên dưới:</p>
                    <a
                        className="qr-url-value"
                        href={guestUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                    >
                        {guestUrl}
                    </a>
                </div>
            )}

            {qrImageUrl && !qrError && (
                <img
                    src={qrImageUrl}
                    alt="QR Code"
                    className="qr-code-image"
                    width={size}
                    height={size}
                    onLoad={handleQrLoad}
                    onError={handleQrError}
                />
            )}

            {!qrImageUrl && !qrError && !qrLoading && (
                <p className="qr-fallback-text">QR code sẽ hiển thị sau khi máy chủ khởi động</p>
            )}
        </div>
    );
}