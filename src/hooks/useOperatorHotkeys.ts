import { useEffect, useRef } from "react";

export interface OperatorHotkeyHandlers {
  enabled?: boolean;
  onTogglePlay: () => void;
  onNext: () => void;
  onRestart: () => void;
  onToggleMute: () => void;
  onVolumeDelta: (delta: number) => void;
  onPitchDelta: (delta: number) => void;
  onToggleTv: () => void;
}

function isEditableTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  const tag = target.tagName;
  if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") {
    return true;
  }
  return target.isContentEditable;
}

export function useOperatorHotkeys(handlers: OperatorHotkeyHandlers) {
  const ref = useRef(handlers);
  ref.current = handlers;

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      const h = ref.current;
      if (h.enabled === false) return;

      const editable = isEditableTarget(event.target);

      // Ctrl/Cmd + Shift + T: Toggle TV display
      if (
        (event.ctrlKey || event.metaKey) &&
        event.shiftKey &&
        event.key.toLowerCase() === "t"
      ) {
        event.preventDefault();
        h.onToggleTv();
        return;
      }

      // Ctrl/Cmd + Right: Next song
      if ((event.ctrlKey || event.metaKey) && event.key === "ArrowRight") {
        event.preventDefault();
        h.onNext();
        return;
      }

      // Ctrl/Cmd + R: Restart current song (prevent accidental page reload)
      if (
        (event.ctrlKey || event.metaKey) &&
        !event.shiftKey &&
        event.key.toLowerCase() === "r"
      ) {
        event.preventDefault();
        h.onRestart();
        return;
      }

      // Single-key shortcuts are ignored when typing in inputs or holding modifiers
      if (editable || event.ctrlKey || event.metaKey || event.altKey) return;

      if (event.code === "Space") {
        // Don't hijack Space when a button/switch has focus
        if (
          event.target instanceof HTMLElement &&
          (event.target.tagName === "BUTTON" ||
            event.target.getAttribute("role") === "switch")
        ) {
          return;
        }
        event.preventDefault();
        h.onTogglePlay();
        return;
      }

      if (event.key.toLowerCase() === "m") {
        event.preventDefault();
        h.onToggleMute();
        return;
      }

      if (event.key === "ArrowUp") {
        event.preventDefault();
        if (event.shiftKey) h.onPitchDelta(1);
        else h.onVolumeDelta(5);
        return;
      }

      if (event.key === "ArrowDown") {
        event.preventDefault();
        if (event.shiftKey) h.onPitchDelta(-1);
        else h.onVolumeDelta(-5);
      }
    };

    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);
}
