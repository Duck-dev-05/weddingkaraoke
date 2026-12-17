import { useEffect, useState } from "react";
import {
  AlertTriangle,
  Clock,
  History,
  Music2,
  RotateCcw,
  Trash2,
  X,
} from "lucide-react";
import type { HistoryEntry } from "../types";

interface HistoryModalProps {
  open: boolean;
  history: HistoryEntry[];
  onClose: () => void;
  onReplay: (entry: HistoryEntry) => void;
  onClearHistory: () => void;
}

export function HistoryModal({
  open,
  history,
  onClose,
  onReplay,
  onClearHistory,
}: HistoryModalProps) {
  const [confirmClearHistory, setConfirmClearHistory] = useState(false);

  useEffect(() => {
    if (!open) setConfirmClearHistory(false);
  }, [open]);

  if (!open) return null;

  return (
    <div
      className="history-modal-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label="Lịch sử bài hát đã biểu diễn"
      onClick={onClose}
    >
      <section
        className="history-modal-card"
        onClick={(event) => event.stopPropagation()}
      >
        <header className="history-modal-head">
          <div className="history-modal-title">
            <span className="settings-head-icon">
              <History size={18} strokeWidth={1.85} />
            </span>
            <div>
              <h2>Lịch sử đã hát</h2>
              <p>{history.length} bài hát đã biểu diễn trong buổi tiệc</p>
            </div>
          </div>

          <button
            type="button"
            className="icon-btn"
            onClick={onClose}
            aria-label="Đóng lịch sử"
          >
            <X size={16} />
          </button>
        </header>

        <div className="history-modal-body">
          {history.length === 0 ? (
            <div className="empty-box" style={{ padding: "36px 18px" }}>
              <Music2 size={24} strokeWidth={1.5} />
              <strong>Chưa có bài hát nào trong lịch sử</strong>
              <p>
                Các bài hát đã biểu diễn sẽ tự động được ghi lại tại đây.
              </p>
            </div>
          ) : (
            <div className="history-list">
              {history.map((entry, index) => (
                <article className="history-row" key={entry.id}>
                  <span className="history-index">{history.length - index}</span>
                  <div className="history-info">
                    <strong>{entry.title}</strong>
                    <span>
                      {entry.singer} · {entry.artist}
                    </span>
                  </div>
                  <div className="history-meta">
                    <span className="history-key-pill">Tone {entry.songKey}</span>
                    <span className="history-time">
                      <Clock size={12} />
                      {entry.sungAt}
                    </span>
                  </div>
                  <button
                    type="button"
                    className="btn btn-sm"
                    onClick={() => onReplay(entry)}
                    title={`Hát lại ${entry.title}`}
                  >
                    <RotateCcw size={13} />
                    <span>Hát lại</span>
                  </button>
                </article>
              ))}
            </div>
          )}
        </div>

        <footer className="history-modal-foot">
          {history.length > 0 && !confirmClearHistory && (
            <button
              type="button"
              className="btn btn-sm btn-rose"
              onClick={() => setConfirmClearHistory(true)}
            >
              <Trash2 size={13} />
              <span>Xoá lịch sử</span>
            </button>
          )}
          {history.length > 0 && confirmClearHistory && (
            <div className="settings-reset-confirm" role="alert">
              <span className="settings-reset-warn">
                <AlertTriangle size={14} />
                Xoá toàn bộ {history.length} tiết mục khỏi lịch sử?
              </span>
              <div className="settings-export-btns">
                <button
                  type="button"
                  className="btn btn-sm"
                  onClick={() => setConfirmClearHistory(false)}
                >
                  Huỷ
                </button>
                <button
                  type="button"
                  className="btn btn-sm btn-rose"
                  onClick={() => {
                    setConfirmClearHistory(false);
                    onClearHistory();
                  }}
                >
                  Xác nhận xoá
                </button>
              </div>
            </div>
          )}
        </footer>
      </section>
    </div>
  );
}
