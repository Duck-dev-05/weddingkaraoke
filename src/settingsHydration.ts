import type { AppSettings } from "./types";

export function mergePersistedSettingsWithPendingChanges(
  persisted: AppSettings,
  pendingChanges: Partial<AppSettings>,
): AppSettings {
  return { ...persisted, ...pendingChanges };
}
