import { useEffect, useState } from "react";

export function usePersistentState<T>(
  key: string,
  initialValue: T | (() => T),
  normalizeInitial?: (value: T) => T,
  onPersist?: (saved: boolean) => void,
) {
  const [value, setValue] = useState<T>(() => {
    try {
      const raw = window.localStorage.getItem(key);
      if (raw !== null) {
        const stored = JSON.parse(raw) as T;
        return normalizeInitial ? normalizeInitial(stored) : stored;
      }
    } catch {
      // Ignore corrupted storage and fall back to the initial value.
    }
    const fallback = typeof initialValue === "function"
      ? (initialValue as () => T)()
      : initialValue;
    return normalizeInitial ? normalizeInitial(fallback) : fallback;
  });

  useEffect(() => {
    try {
      window.localStorage.setItem(key, JSON.stringify(value));
      onPersist?.(true);
    } catch {
      // Storage may be unavailable; the app still works for this session.
      onPersist?.(false);
    }
  }, [key, value, onPersist]);

  return [value, setValue] as const;
}
