import { CheckCircle2, Info, Music2, Plus } from "lucide-react";
import type { Toast } from "../types";

const ICONS = {
  success: CheckCircle2,
  info: Info,
  music: Music2,
  plus: Plus,
} as const;

export function Toasts({ toasts }: { toasts: Toast[] }) {
  return (
    <div className="toasts" aria-live="polite" aria-atomic="false">
      {toasts.map((toast) => {
        const Icon = ICONS[toast.kind];
        return (
          <div className={`toast toast-${toast.kind}`} key={toast.id}>
            <Icon size={15} strokeWidth={1.9} />
            <span>{toast.message}</span>
          </div>
        );
      })}
    </div>
  );
}
