import { useEffect, useState } from "react";
import {
  Clock,
  ListPlus,
  X,
} from "lucide-react";
import type {
  CoupleInfo,
  QueueEntry,
  Song,
  WelcomeMediaConfig,
} from "../types";
import type { TvQueueNotification, TvSeekRequest } from "../tvDisplay";
import { DEFAULT_COUPLE } from "../data";
import { formatTime, getCoupleDisplayNames, nowClock } from "../utils";
import { Brand } from "./Brand";
import { WelcomeVideoLayer } from "./WelcomeVideoLayer";
import { YouTubeStagePlayer } from "./YouTubeStagePlayer";
import { QrCodeDisplay } from "./QrCodeDisplay";
import { isSongEligibleForKaraoke } from "../youtube";

type TvMode = "welcome" | "karaoke";

interface TvOverlayProps {
  song: Song | null;
  playbackSessionId: number;
  time: number;
  isPlaying: boolean;
  volume?: number;
  muted?: boolean;
  seekRequest?: TvSeekRequest | null;
  queue: QueueEntry[];
  welcomeMedia?: WelcomeMediaConfig | null;
  welcomeMediaAvailable?: boolean;
  darkTheme?: boolean;
  queueNotification?: TvQueueNotification | null;
  couple?: CoupleInfo;
  /** LAN IP detected from the guest server for QR code display */
  qrLanIp?: string;
  /** QR guest server port */
  qrPort?: number;
  /** True when rendered inside the dedicated external TV window. */
  standalone?: boolean;
  /** Keeps the single audible owner on the external Main LED window while an operator preview is rendered. */
  playbackOwnerExternal?: boolean;
  onYouTubeTimeUpdate?: (time: number, duration: number, playbackSessionId: number) => void;
  onYouTubeEnded?: (playbackSessionId: number) => void;
  onYouTubeError?: (message: string, code?: number, videoId?: string, playbackSessionId?: number) => void;
  onWelcomeMediaError?: (source: string, reason: string) => void;
  onClose: () => void;
}

/**
 * Full-bleed vector golden silk ribbons, gossamer veil & warm bokeh lights.
 * Scales cleanly from 720p laptop previews up to 4K wedding LED walls.
 */
function GoldenSilkRibbons() {
  return (
    <svg
      className="tv-silk-svg"
      viewBox="0 0 1920 1080"
      preserveAspectRatio="none"
      aria-hidden="true"
    >
      <defs>
        <linearGradient id="tv-ribbon-gold" x1="0" y1="0.8" x2="1" y2="0.3">
          <stop offset="0%" stopColor="#6f4e27" stopOpacity="0.08" />
          <stop offset="28%" stopColor="#cfa05e" stopOpacity="0.36" />
          <stop offset="54%" stopColor="#fce0a6" stopOpacity="0.62" />
          <stop offset="78%" stopColor="#d19f59" stopOpacity="0.38" />
          <stop offset="100%" stopColor="#8d6534" stopOpacity="0.14" />
        </linearGradient>

        <linearGradient id="tv-ribbon-sheen" x1="0.1" y1="0.9" x2="0.95" y2="0.2">
          <stop offset="0%" stopColor="#b8894a" stopOpacity="0" />
          <stop offset="38%" stopColor="#ffe7b8" stopOpacity="0.78" />
          <stop offset="56%" stopColor="#ffffff" stopOpacity="0.92" />
          <stop offset="76%" stopColor="#f3ca85" stopOpacity="0.55" />
          <stop offset="100%" stopColor="#b8894a" stopOpacity="0" />
        </linearGradient>

        <linearGradient id="tv-upper-veil" x1="0" y1="0.2" x2="0.55" y2="0.7">
          <stop offset="0%" stopColor="#e8c896" stopOpacity="0.22" />
          <stop offset="55%" stopColor="#c79b5b" stopOpacity="0.08" />
          <stop offset="100%" stopColor="#8a6432" stopOpacity="0" />
        </linearGradient>

        <radialGradient id="tv-ribbon-flare" cx="50%" cy="50%" r="50%">
          <stop offset="0%" stopColor="#fff7df" stopOpacity="0.85" />
          <stop offset="35%" stopColor="#f6cc84" stopOpacity="0.38" />
          <stop offset="100%" stopColor="#d19d53" stopOpacity="0" />
        </radialGradient>
      </defs>

      {/* Upper-left translucent gossamer veil */}
      <path
        d="M-60 210 C110 270, 220 430, 470 485 C630 520, 740 505, 860 540 C690 545, 510 560, 320 495 C140 435, 30 340, -60 315 Z"
        fill="url(#tv-upper-veil)"
      />
      <path
        d="M-40 245 C140 315, 260 455, 535 505"
        stroke="#f3d5a3"
        strokeOpacity="0.24"
        strokeWidth="1.6"
        fill="none"
      />

      {/* Main lower sweeping golden silk ribbon */}
      <path
        d="M-80 995 C230 980, 490 885, 790 855 C1060 828, 1210 925, 1490 880 C1690 848, 1825 715, 1980 650 L1980 865 C1810 915, 1655 980, 1445 965 C1195 948, 1045 878, 795 918 C545 958, 285 1035, -80 1045 Z"
        fill="url(#tv-ribbon-gold)"
      />

      {/* Secondary overlapping silk fold */}
      <path
        d="M120 1060 C450 975, 755 770, 1095 795 C1355 814, 1545 955, 1960 760 L1960 930 C1595 1025, 1360 910, 1085 885 C785 858, 495 1015, 120 1080 Z"
        fill="url(#tv-ribbon-gold)"
        opacity="0.72"
      />

      {/* Luminous golden crest filaments */}
      <path
        d="M20 1020 C355 965, 675 790, 1040 802 C1315 812, 1525 935, 1950 715"
        stroke="url(#tv-ribbon-sheen)"
        strokeWidth="3.2"
        fill="none"
      />
      <path
        d="M190 1055 C515 965, 790 825, 1110 838 C1385 848, 1610 945, 1965 785"
        stroke="url(#tv-ribbon-sheen)"
        strokeWidth="1.8"
        opacity="0.75"
        fill="none"
      />
      <path
        d="M420 985 C725 875, 945 755, 1270 765"
        stroke="#ffe9be"
        strokeOpacity="0.34"
        strokeWidth="1.3"
        fill="none"
      />

      {/* Specular light flare along the golden wave crest */}
      <ellipse cx="905" cy="832" rx="145" ry="26" fill="url(#tv-ribbon-flare)" />
      <ellipse cx="1760" cy="778" rx="120" ry="24" fill="url(#tv-ribbon-flare)" opacity="0.65" />

      {/* Warm floating champagne bokeh dust */}
      <g fill="#fce3b2">
        <circle cx="148" cy="242" r="3.5" opacity="0.52" />
        <circle cx="212" cy="256" r="4.8" opacity="0.62" />
        <circle cx="96" cy="482" r="2.6" opacity="0.45" />
        <circle cx="315" cy="645" r="2.4" opacity="0.38" />
        <circle cx="875" cy="825" r="2.8" opacity="0.85" />
        <circle cx="940" cy="812" r="2" opacity="0.7" />
        <circle cx="1015" cy="795" r="2.2" opacity="0.55" />
        <circle cx="1210" cy="740" r="2.5" opacity="0.4" />
        <circle cx="1835" cy="470" r="3" opacity="0.35" />
      </g>
    </svg>
  );
}

/**
 * Romantic ivory & champagne rose bouquets anchored at the bottom-left
 * and bottom-right stage corners.
 */
function CornerFloralBouquets() {
  return (
    <>
      {/* Bottom-Left Large Ivory Rose Bouquet */}
      <svg
        className="tv-floral-corner is-left"
        viewBox="0 0 420 420"
        fill="none"
        aria-hidden="true"
      >
        {/* Deep warm foliage */}
        <g opacity="0.78">
          <path
            d="M-20 310 C40 265, 105 260, 152 280 C105 312, 42 330, -20 310 Z"
            fill="#4d4233"
          />
          <path
            d="M65 420 C88 352, 152 315, 224 320 C182 368, 128 408, 65 420 Z"
            fill="#3d3428"
          />
          <path
            d="M10 235 C28 178, 72 145, 118 140 C102 192, 62 224, 10 235 Z"
            fill="#5a4d3c"
          />
          <path
            d="M135 375 C178 340, 236 332, 286 348 C242 378, 188 392, 135 375 Z"
            fill="#483e2f"
          />
        </g>

        {/* Baby's breath & golden sprigs */}
        <g stroke="#cbb698" strokeWidth="1.4" opacity="0.62">
          <path d="M28 240 C42 182, 72 130, 104 94" />
          <path d="M58 192 C85 174, 112 162, 138 152" />
          <path d="M138 335 C185 312, 232 298, 275 298" />
          <path d="M182 368 C226 355, 268 352, 306 360" />
        </g>

        <g fill="#f7efe2" opacity="0.86">
          <circle cx="104" cy="92" r="4.6" />
          <circle cx="90" cy="106" r="3.6" />
          <circle cx="116" cy="108" r="3.5" />
          <circle cx="76" cy="126" r="4" />
          <circle cx="139" cy="151" r="4.4" />
          <circle cx="126" cy="166" r="3.4" />
          <circle cx="34" cy="138" r="4.2" />
          <circle cx="18" cy="154" r="4.8" />
          <circle cx="242" cy="304" r="4.2" />
          <circle cx="260" cy="294" r="3.6" />
          <circle cx="276" cy="302" r="4" />
          <circle cx="225" cy="320" r="3.5" />
          <circle cx="294" cy="356" r="3.8" />
          <circle cx="310" cy="364" r="3.2" />
        </g>

        {/* Upper ivory rose */}
        <g transform="translate(22, 224)">
          <circle cx="0" cy="0" r="40" fill="#cbb79d" />
          <circle cx="2" cy="-2" r="32" fill="#e6d7c3" />
          <path
            d="M-20 -8 C-9 -25, 19 -22, 23 -3 C25 15, 5 25, -13 18 Z"
            fill="#f7eee1"
          />
          <circle cx="0" cy="-2" r="10" fill="#dfc9ae" />
        </g>

        {/* Hero center champagne-ivory rose */}
        <g transform="translate(86, 286)">
          <circle cx="0" cy="0" r="56" fill="#d3bfa4" />
          <circle cx="-3" cy="-3" r="46" fill="#ebdDC9" />
          <path
            d="M-32 -12 C-16 -40, 28 -36, 36 -6 C40 24, 8 40, -20 30 C-40 20, -42 2, -32 -12 Z"
            fill="#fbf3e6"
          />
          <path
            d="M-18 -8 C-8 -24, 18 -22, 22 -4 C24 14, 4 24, -12 18 C-24 12, -24 0, -18 -8 Z"
            fill="#e5cfb3"
          />
          <path
            d="M-8 -4 C-2 -12, 10 -10, 12 0 C12 8, 2 12, -6 8 Z"
            fill="#fff9f0"
          />
        </g>

        {/* Lower-right rose bloom */}
        <g transform="translate(168, 356)">
          <circle cx="0" cy="0" r="42" fill="#cfb99e" />
          <circle cx="-2" cy="-3" r="34" fill="#eadbc7" />
          <path
            d="M-22 -8 C-10 -28, 20 -24, 24 -4 C26 16, 4 26, -14 20 Z"
            fill="#faf1e4"
          />
          <circle cx="0" cy="-2" r="10" fill="#e0c8aa" />
        </g>

        {/* Lower-left rose bloom */}
        <g transform="translate(36, 372)">
          <circle cx="0" cy="0" r="44" fill="#c7b297" />
          <circle cx="2" cy="-2" r="35" fill="#e5d6c1" />
          <path
            d="M-22 -8 C-10 -27, 19 -24, 24 -4 C26 15, 5 25, -14 19 Z"
            fill="#f6ede0"
          />
        </g>
      </svg>

      {/* Bottom-Right Ivory Rose Accent */}
      <svg
        className="tv-floral-corner is-right"
        viewBox="0 0 320 340"
        fill="none"
        aria-hidden="true"
      >
        <g opacity="0.72">
          <path
            d="M330 225 C280 198, 232 202, 196 222 C236 246, 284 252, 330 225 Z"
            fill="#4b4031"
          />
          <path
            d="M275 340 C252 288, 204 262, 152 268 C186 306, 228 332, 275 340 Z"
            fill="#3b3226"
          />
        </g>

        <g fill="#f6eee1" opacity="0.82">
          <circle cx="268" cy="126" r="4" />
          <circle cx="282" cy="140" r="3.4" />
          <circle cx="254" cy="145" r="3.2" />
          <circle cx="176" cy="285" r="3.8" />
          <circle cx="160" cy="296" r="3.2" />
          <circle cx="192" cy="298" r="3.4" />
        </g>

        <g transform="translate(264, 252)">
          <circle cx="0" cy="0" r="46" fill="#d1bca1" />
          <circle cx="-2" cy="-2" r="37" fill="#ecdecb" />
          <path
            d="M-24 -9 C-12 -30, 22 -27, 27 -4 C30 18, 6 30, -15 22 Z"
            fill="#fbf3e7"
          />
          <circle cx="0" cy="-2" r="11" fill="#e1caaC" />
        </g>

        <g transform="translate(216, 314)">
          <circle cx="0" cy="0" r="32" fill="#cab499" />
          <circle cx="1" cy="-2" r="25" fill="#e9dac6" />
          <circle cx="0" cy="-2" r="9" fill="#fbf2e5" />
        </g>
      </svg>
    </>
  );
}

/**
 * Glowing calligraphic heart-loop flourish beneath the couple names.
 */
function CoupleHeartFlourish() {
  return (
    <svg
      className="tv-heart-flourish"
      viewBox="0 0 680 86"
      fill="none"
      aria-hidden="true"
    >
      <defs>
        <linearGradient id="tv-heart-line" x1="0" y1="0.5" x2="1" y2="0.5">
          <stop offset="0%" stopColor="#c89a58" stopOpacity="0" />
          <stop offset="18%" stopColor="#dfb371" stopOpacity="0.72" />
          <stop offset="50%" stopColor="#fff0cc" stopOpacity="1" />
          <stop offset="76%" stopColor="#f3cb88" stopOpacity="0.9" />
          <stop offset="100%" stopColor="#c89a58" stopOpacity="0" />
        </linearGradient>
        <radialGradient id="tv-heart-spark" cx="50%" cy="50%" r="50%">
          <stop offset="0%" stopColor="#ffffff" stopOpacity="0.95" />
          <stop offset="35%" stopColor="#fbd38d" stopOpacity="0.48" />
          <stop offset="100%" stopColor="#d6a35c" stopOpacity="0" />
        </radialGradient>
      </defs>

      <path
        d="M18 68 C118 82, 198 38, 304 54 C326 57, 346 54, 353 41 C360 28, 355 13, 344 13 C336 13, 332 21, 339 28 C346 21, 342 13, 334 13 C323 13, 318 28, 325 41 C333 55, 358 60, 392 54 C486 38, 566 42, 662 32"
        stroke="url(#tv-heart-line)"
        strokeWidth="2.4"
        strokeLinecap="round"
        strokeLinejoin="round"
      />

      {/* Center calligraphic heart loop */}
      <path
        d="M340 46 C324 33, 319 15, 330 11 C336 9, 340 14, 340 19 C340 14, 344 9, 350 11 C361 15, 356 33, 340 46 Z"
        stroke="#fae1b2"
        strokeWidth="2.3"
        fill="rgba(246, 204, 132, 0.06)"
      />

      {/* Warm light flare on right wave */}
      <ellipse cx="458" cy="46" rx="52" ry="10" fill="url(#tv-heart-spark)" />
      <ellipse cx="222" cy="54" rx="34" ry="7" fill="url(#tv-heart-spark)" opacity="0.65" />
    </svg>
  );
}

/**
 * Bottom-right golden handwritten "Thank You! ♡" signature.
 */
function ThankYouSignature() {
  return (
    <div className="tv-thankyou" aria-hidden="true">
      <span className="tv-thankyou-text">Thank You!</span>
      <svg className="tv-thankyou-swirl" viewBox="0 0 180 34" fill="none">
        <path
          d="M6 26 C58 19, 112 16, 154 20 C161 21, 166 17, 164 12 C162 8, 157 9, 157 14 C157 9, 152 8, 150 12 C148 17, 154 22, 160 24 C166 22, 172 23, 176 22"
          stroke="currentColor"
          strokeWidth="1.5"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      </svg>
    </div>
  );
}

export function TvOverlay({
  song,
  playbackSessionId,
  time,
  isPlaying,
  volume = 80,
  muted = false,
  seekRequest = null,
  queue,
  welcomeMedia = null,
  welcomeMediaAvailable = false,
  darkTheme = true,
  queueNotification = null,
  couple,
  qrLanIp,
  qrPort = 14201,
  standalone = false,
  playbackOwnerExternal = false,
  onYouTubeTimeUpdate,
  onYouTubeEnded,
  onYouTubeError,
  onWelcomeMediaError,
  onClose,
}: TvOverlayProps) {
  const [clock, setClock] = useState(nowClock());
  const [backdropFailed, setBackdropFailed] = useState(false);
  const [failedMediaKey, setFailedMediaKey] = useState<string | null>(null);

  const welcomeMediaKey = welcomeMedia
    ? `${welcomeMedia.storage}:${welcomeMedia.source}:${welcomeMedia.updatedAt}`
    : null;

  useEffect(() => {
    // Clear the local fallback guard when the media changes or when validity is
    // restored (for example after a manual re-check in Settings).
    setFailedMediaKey(null);
  }, [welcomeMediaKey, welcomeMediaAvailable]);

  useEffect(() => {
    const timer = window.setInterval(() => setClock(nowClock()), 15_000);
    function onKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") onClose();
    }
    window.addEventListener("keydown", onKeyDown);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [onClose]);

  const eligibleSong = song && isSongEligibleForKaraoke(song) ? song : null;
  const mode: TvMode = eligibleSong ? "karaoke" : "welcome";
  const isYouTubeKaraoke = Boolean(eligibleSong?.youtubeVideoId);
  const isVideoWelcome =
    mode === "welcome" &&
    Boolean(welcomeMedia) &&
    Boolean(welcomeMediaAvailable) &&
    failedMediaKey !== welcomeMediaKey;

  const progress =
    song && song.duration > 0
      ? Math.min(100, Math.max(0, (time / song.duration) * 100))
      : 0;
  const nextEntry = queue[0];
  const coupleNames = getCoupleDisplayNames(couple ?? DEFAULT_COUPLE);

  const statusLabel =
    mode === "karaoke"
      ? isPlaying
        ? "Đang biểu diễn"
        : "Tạm dừng"
      : "TV đã kết nối";

  return (
    <div
      className={`tv-overlay tv-mode-${mode}${
        standalone ? " is-standalone" : " is-preview"
      }${isYouTubeKaraoke ? " is-youtube-video" : ""}${
        isVideoWelcome ? " is-welcome-video" : ""
      }${!darkTheme ? " tv-theme-light" : ""}`}
      role="dialog"
      aria-modal="true"
      aria-label="Màn hình sân khấu ViKara Wedding"
    >
      {isYouTubeKaraoke && song?.youtubeVideoId ? (
        <>
          {/* Full-bleed 100% edge-to-edge YouTube Karaoke Cinema Canvas */}
          <YouTubeStagePlayer
            key={`${song.youtubeVideoId}:${playbackSessionId}`}
            videoId={song.youtubeVideoId}
            playbackSessionId={playbackSessionId}
            isPlaying={isPlaying}
            volume={volume}
            muted={muted || (!standalone && playbackOwnerExternal)}
            isMaster={standalone || !playbackOwnerExternal}
            initialTime={time}
            seekRequest={seekRequest}
            className="tv-youtube-layer"
            onTimeUpdate={onYouTubeTimeUpdate}
            onEnded={onYouTubeEnded}
            onError={(message, code, videoId) =>
              onYouTubeError?.(message, code, videoId, playbackSessionId)
            }
          />

          {/* Ultra-minimal floating top-center pill — never touches TONE, channel logo, or bottom lyrics */}
          {(nextEntry || !isPlaying) && (
            <div className="tv-ktv-hud" aria-label="Thông tin sân khấu">
              <div className="tv-ktv-pill">
                <span
                  className={`tv-ktv-dot${isPlaying ? "" : " is-paused"}`}
                  aria-hidden="true"
                />
                {nextEntry && (
                  <span className="tv-ktv-next">
                    Tiếp theo: <strong>{nextEntry.song.title}</strong>
                  </span>
                )}
                {nextEntry && !isPlaying && (
                  <span className="tv-ktv-sep" aria-hidden="true" />
                )}
                {!isPlaying && <span className="tv-ktv-paused">Tạm dừng</span>}
              </div>
            </div>
          )}

          {qrLanIp && (
            <div className="tv-qr-display tv-qr-display--karaoke" aria-label="Mã QR yêu cầu bài hát">
              <QrCodeDisplay lanIp={qrLanIp} port={qrPort} size={200} />
            </div>
          )}

          {!standalone && (
            <button
              type="button"
              className="tv-preview-close tv-ktv-close"
              onClick={onClose}
              title="Đóng xem trước TV (Esc)"
            >
              <X size={14} />
              <span>Đóng</span>
            </button>
          )}
        </>
      ) : (
        <>
          {/* Background Stage Layers */}
          {isVideoWelcome && welcomeMedia ? (
            <WelcomeVideoLayer
              key={welcomeMediaKey ?? welcomeMedia.source}
              config={welcomeMedia}
              volume={volume}
              muted={muted || (!standalone && playbackOwnerExternal)}
              onPlaybackError={(source, reason) => {
                setFailedMediaKey(welcomeMediaKey);
                onWelcomeMediaError?.(source, reason);
              }}
            />
          ) : (
            <>
              {!backdropFailed && (
                <img
                  className="tv-backdrop-img"
                  src="/stage.jpg"
                  alt=""
                  aria-hidden="true"
                  onError={() => setBackdropFailed(true)}
                />
              )}
              <div className="tv-atmosphere" aria-hidden="true" />
              <GoldenSilkRibbons />
              <CornerFloralBouquets />
            </>
          )}
          <div className="tv-vignette" aria-hidden="true" />

          {/* Top Stage Header */}
          <header className="tv-top">
            <div className="tv-brand-wrap">
              <Brand logoUrl={couple?.logoUrl?.trim() || undefined} />
            </div>

            <span className="tv-top-hairline" aria-hidden="true" />

            <div className="tv-top-right">
              <span className="tv-status-pill">
                <span className="tv-green-dot" aria-hidden="true" />
                <span>{statusLabel}</span>
              </span>

              <span className="tv-top-sep" aria-hidden="true" />

              <span className="tv-clock-wrap">
                <Clock className="tv-clock-icon" strokeWidth={1.85} />
                <span className="tv-clock">{clock}</span>
              </span>

              {qrLanIp && (
                <div className="tv-qr-display" aria-label="Mã QR yêu cầu bài hát">
                  <QrCodeDisplay lanIp={qrLanIp} port={qrPort} size={200} />
                </div>
              )}

              {!standalone && (
                <button
                  type="button"
                  className="tv-preview-close"
                  onClick={onClose}
                  title="Đóng xem trước TV (Esc)"
                >
                  <X size={14} />
                  <span>Đóng</span>
                </button>
              )}
            </div>
          </header>

      {/* Main Presentation Canvas */}
      <main className="tv-stage">
        {mode === "welcome" && !isVideoWelcome && (
          <section
            className="tv-welcome"
            aria-label="Chào mừng quý khách"
          >
            <div className="tv-welcome-hero">
              <div className="tv-couple-script">
                <span className="tv-script-name">{coupleNames.bride}</span>
                <span className="tv-script-amp" aria-hidden="true">
                  &amp;
                </span>
                <span className="tv-script-name">{coupleNames.groom}</span>
              </div>

              <CoupleHeartFlourish />

              <p className="tv-welcome-greeting">
                Thật vui vì hôm nay có mọi người ở đây!
              </p>

              <p className="tv-welcome-support">
                Mong rằng chúng ta sẽ cùng có một ngày thật nhiều niềm vui và những kỷ niệm đẹp.
              </p>
            </div>

          </section>
        )}

      </main>

      {/* Bottom Stage Strip */}
      <footer className="tv-bottom">
        {mode === "karaoke" && song ? (
          <div className="tv-karaoke-bar">
            <span className="tv-time">
              {formatTime(time)} / {formatTime(song.duration)}
            </span>

            <div className="tv-progress" aria-hidden="true">
              <span style={{ width: `${progress}%` }} />
            </div>

            <div className="tv-upnext-inline">
              <span className="tv-upnext-label">Tiếp theo</span>
              <strong className="tv-upnext-value">
                {nextEntry
                  ? `${nextEntry.song.title} · ${nextEntry.requestedBy}`
                  : "Chưa có bài trong hàng chờ"}
              </strong>
            </div>
          </div>
        ) : (
          <div className="tv-welcome-footer">
            {!isVideoWelcome && <ThankYouSignature />}
          </div>
        )}
      </footer>

        </>
      )}

      {queueNotification && (
        <div
          key={queueNotification.id}
          className="tv-queue-toast"
          role="status"
          aria-live="polite"
        >
          <span className="tv-queue-toast-icon" aria-hidden="true">
            <ListPlus size={18} strokeWidth={2} />
          </span>
          <div className="tv-queue-toast-copy">
            <span className="tv-queue-toast-eyebrow">
              Đã thêm vào hàng chờ · #{queueNotification.position}
            </span>
            <strong className="tv-queue-toast-title">
              {queueNotification.title}
            </strong>
            {queueNotification.requestedBy &&
              queueNotification.requestedBy !== "Sân khấu chính" && (
                <span className="tv-queue-toast-by">
                  Người đăng ký: {queueNotification.requestedBy}
                </span>
              )}
          </div>
        </div>
      )}
    </div>
  );
}
