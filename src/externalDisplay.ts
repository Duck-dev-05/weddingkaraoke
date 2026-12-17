/* ============================================================
   External TV display management (Tauri multi-monitor)

   Handles HDMI hot-plug robustly:
   - Monitors are compared by physical rect, never by array index.
   - The TV window is always placed with PHYSICAL coordinates, so mixed DPI
     setups (laptop 150% + TV 100%) don't land the window on the wrong screen.
   - Placement is verified and corrected when Windows rearranges screens.
   ============================================================ */

import { invoke } from "@tauri-apps/api/core";
import { PhysicalPosition, PhysicalSize } from "@tauri-apps/api/dpi";
import {
  availableMonitors,
  currentMonitor,
  primaryMonitor,
  type Monitor,
} from "@tauri-apps/api/window";
import { WebviewWindow } from "@tauri-apps/api/webviewWindow";

export const TV_WINDOW_LABEL = "tv-display";

/** Re-check the screens at these delays after a display-change event,
 *  because Windows reports monitors in intermediate states while settling. */
export const DISPLAY_SETTLE_DELAYS_MS = [0, 300, 900, 2000, 3500];

/** Fallback poll in case a WM_DISPLAYCHANGE message is missed. */
export const DISPLAY_POLL_INTERVAL_MS = 2000;

export type SecondaryDisplayRole =
  | "synchronized-video"
  | "gallery"
  | "mirror"
  | "disabled";

export interface TvDisplayConfig {
  /** Persisted schema version for display-role settings. */
  version: 2;
  /** Open the Main LED window automatically when its assigned screen is available. */
  autoOpen: boolean;
  /** Explicit Main LED target. Empty means unassigned; never auto-substitute. */
  mainMonitorId: string;
  /** Explicit Secondary LED target; its role is disabled by default. */
  secondaryMonitorId: string;
  secondaryRole: SecondaryDisplayRole;
}

export const DEFAULT_TV_DISPLAY_CONFIG: TvDisplayConfig = {
  version: 2,
  autoOpen: true,
  mainMonitorId: "",
  secondaryMonitorId: "",
  secondaryRole: "disabled",
};

const SECONDARY_ROLES = new Set<SecondaryDisplayRole>([
  "synchronized-video",
  "gallery",
  "mirror",
  "disabled",
]);

/** Migrate the prior single `monitorId` setting to the Main LED role. */
export function normalizeTvDisplayConfig(value: unknown): TvDisplayConfig {
  if (!value || typeof value !== "object") return DEFAULT_TV_DISPLAY_CONFIG;
  const stored = value as Partial<TvDisplayConfig> & { monitorId?: unknown };
  const mainMonitorId =
    typeof stored.mainMonitorId === "string"
      ? stored.mainMonitorId
      : typeof stored.monitorId === "string"
        ? stored.monitorId
        : "";
  const secondaryRole = SECONDARY_ROLES.has(stored.secondaryRole as SecondaryDisplayRole)
    ? (stored.secondaryRole as SecondaryDisplayRole)
    : "disabled";
  return {
    version: 2,
    autoOpen: typeof stored.autoOpen === "boolean" ? stored.autoOpen : true,
    mainMonitorId,
    secondaryMonitorId:
      typeof stored.secondaryMonitorId === "string" ? stored.secondaryMonitorId : "",
    secondaryRole,
  };
}

export type DisplayAssignmentStatus =
  | "unassigned"
  | "assigned"
  | "unavailable"
  | "ambiguous"
  | "operator-screen";

export interface DisplayAssignment {
  monitor: Monitor | null;
  status: DisplayAssignmentStatus;
}

/** Resolve an explicit monitor assignment without choosing a fallback candidate. */
export function resolveDisplayAssignment(
  monitors: Monitor[],
  assignedId: string,
  operatorMonitor: Monitor | null,
): DisplayAssignment {
  if (!assignedId) return { monitor: null, status: "unassigned" };
  const matches = monitors.filter(
    (monitor) => monitorId(monitor).toLowerCase() === assignedId.toLowerCase(),
  );
  if (matches.length === 0) return { monitor: null, status: "unavailable" };
  if (matches.length > 1) return { monitor: null, status: "ambiguous" };
  if (sameMonitor(matches[0], operatorMonitor)) {
    return { monitor: null, status: "operator-screen" };
  }
  return { monitor: matches[0], status: "assigned" };
}

export interface OsDisplayMetadata {
  deviceName: string;
  friendlyName: string | null;
  connectionType: string | null;
  isInternal: boolean;
  refreshRateHz: number | null;
}

export interface OsDisplayTopology {
  topology:
    | "pc-screen-only"
    | "duplicate"
    | "extend"
    | "second-screen-only"
    | "unavailable";
  rawTopologyId: "internal" | "clone" | "extend" | "external" | null;
  activePathCount: number;
  uniqueSourceCount: number;
  hasInternalDisplay: boolean;
  hasExternalDisplay: boolean;
}

export interface DisplayInfo {
  id: string;
  label: string;
  displayNumber: string;
  friendlyName: string | null;
  connectionType: string | null;
  isInternal: boolean;
  refreshRateHz: number | null;
  width: number;
  height: number;
  scaleFactor: number;
  isPrimary: boolean;
  isAppScreen: boolean;
  isAssignedTv: boolean;
  isAssignedSecondary: boolean;
}

export interface DisplayScan {
  monitors: Monitor[];
  displays: DisplayInfo[];
  /** Explicitly assigned Main LED screen, or null when unassigned/unavailable. */
  target: Monitor | null;
  assignmentStatus: DisplayAssignmentStatus;
  secondaryAssignment: DisplayAssignment;
  /** Native Windows display topology from QueryDisplayConfig, or null if unavailable. */
  topology: OsDisplayTopology | null;
}

function sameMonitor(a: Monitor | null, b: Monitor | null): boolean {
  if (!a || !b) return false;
  if (a.name && b.name) {
    return a.name.toLowerCase() === b.name.toLowerCase();
  }
  return (
    a.position.x === b.position.x &&
    a.position.y === b.position.y &&
    a.size.width === b.size.width &&
    a.size.height === b.size.height
  );
}

/** Stable-ish id: Windows device name (e.g. \\.\DISPLAY2) follows the port. */
export function monitorId(monitor: Monitor): string {
  return monitor.name ?? `${monitor.position.x}:${monitor.position.y}`;
}

function monitorNumber(monitor: Monitor, index: number): string {
  return monitor.name?.match(/DISPLAY(\d+)/i)?.[1] ?? String(index + 1);
}

function buildDisplayLabel(
  displayNumber: string,
  meta: OsDisplayMetadata | undefined,
): string {
  if (meta?.friendlyName) {
    return meta.friendlyName;
  }
  if (meta?.isInternal) {
    return `Màn hình laptop (Màn hình ${displayNumber})`;
  }
  if (meta?.connectionType) {
    return `Màn hình ${displayNumber} (${meta.connectionType})`;
  }
  return `Màn hình ${displayNumber}`;
}

export async function scanDisplays(
  assignedId: string,
  secondaryId = "",
): Promise<DisplayScan> {
  const [monitors, appMonitor, primary, osMetadata, osTopology] = await Promise.all([
    availableMonitors(),
    currentMonitor().catch(() => null),
    primaryMonitor().catch(() => null),
    invoke<OsDisplayMetadata[]>("get_display_metadata").catch(() => []),
    invoke<OsDisplayTopology | null>("get_display_topology").catch(() => null),
  ]);

  const metaByDevice = new Map<string, OsDisplayMetadata>();
  for (const item of osMetadata) {
    if (item.deviceName) {
      metaByDevice.set(item.deviceName.toLowerCase(), item);
    }
  }

  // If the main window is minimised/off-screen, assume it lives on the primary.
  const homeMonitor = appMonitor ?? primary;

  const roleCollision = Boolean(assignedId && secondaryId && assignedId.toLowerCase() === secondaryId.toLowerCase());
  const assignment = roleCollision
    ? { monitor: null, status: "ambiguous" as const }
    : resolveDisplayAssignment(monitors, assignedId, homeMonitor);
  const secondaryAssignment = roleCollision
    ? { monitor: null, status: "ambiguous" as const }
    : resolveDisplayAssignment(monitors, secondaryId, homeMonitor);
  const target = assignment.monitor;

  const displays: DisplayInfo[] = monitors.map((monitor, index) => {
    const id = monitorId(monitor);
    const num = monitorNumber(monitor, index);
    const meta = metaByDevice.get(id.toLowerCase());
    return {
      id,
      label: buildDisplayLabel(num, meta),
      displayNumber: num,
      friendlyName: meta?.friendlyName ?? null,
      connectionType: meta?.connectionType ?? null,
      isInternal: meta?.isInternal ?? false,
      refreshRateHz: meta?.refreshRateHz ?? null,
      width: monitor.size.width,
      height: monitor.size.height,
      scaleFactor: monitor.scaleFactor,
      isPrimary: sameMonitor(monitor, primary),
      isAppScreen: sameMonitor(monitor, homeMonitor),
      isAssignedTv: sameMonitor(monitor, target),
      isAssignedSecondary: sameMonitor(monitor, secondaryAssignment.monitor),
    };
  });

  return {
    monitors,
    displays,
    target,
    assignmentStatus: assignment.status,
    secondaryAssignment,
    topology: osTopology,
  };
}

export async function getTvWindow(): Promise<WebviewWindow | null> {
  return WebviewWindow.getByLabel(TV_WINDOW_LABEL);
}

/** True when the TV window is not centred on `monitor` or has the wrong size
 *  (e.g. Windows moved it to the laptop after an unplug, or the TV resolution changed). */
export async function needsPlacement(
  win: WebviewWindow,
  monitor: Monitor,
): Promise<boolean> {
  const [position, size, visible, minimized] = await Promise.all([
    win.outerPosition(),
    win.outerSize(),
    win.isVisible(),
    win.isMinimized().catch(() => false),
  ]);
  if (!visible || minimized) return true;

  const centerX = position.x + size.width / 2;
  const centerY = position.y + size.height / 2;
  const inside =
    centerX >= monitor.position.x &&
    centerX < monitor.position.x + monitor.size.width &&
    centerY >= monitor.position.y &&
    centerY < monitor.position.y + monitor.size.height;

  // Only treat a clearly smaller window as wrong (e.g. TV resolution went up),
  // so tiny rounding differences never cause a re-placement flicker loop.
  const sizeOff =
    size.width < monitor.size.width * 0.9 ||
    size.height < monitor.size.height * 0.9;

  return !inside || sizeOff;
}

export async function placeOnMonitor(
  win: WebviewWindow,
  monitor: Monitor,
  fullscreen = true,
): Promise<void> {
  // Restore from minimized state first so Windows applies move/fullscreen properly.
  await win.unminimize().catch(() => undefined);
  // Leave fullscreen first: Windows ignores moves of a fullscreen window.
  await win.setFullscreen(false).catch(() => undefined);
  await win.setPosition(
    new PhysicalPosition(monitor.position.x, monitor.position.y),
  );
  await win.setSize(new PhysicalSize(monitor.size.width, monitor.size.height));
  if (fullscreen) {
    await win.setFullscreen(true);
  }
  await win.show();
}

export async function getTvWindowFullscreen(): Promise<boolean> {
  const win = await getTvWindow();
  if (!win) return false;
  return win.isFullscreen().catch(() => false);
}

export async function setTvWindowFullscreen(
  fullscreen: boolean,
): Promise<boolean> {
  const win = await getTvWindow();
  if (!win) return false;
  await win.unminimize().catch(() => undefined);
  await win.setFullscreen(fullscreen).catch(() => undefined);
  await win.show().catch(() => undefined);
  return win.isFullscreen().catch(() => fullscreen);
}

export async function reopenTvWindow(
  monitor: Monitor,
  fullscreen = true,
): Promise<WebviewWindow> {
  await closeTvWindow();
  const win = await openTvWindow(monitor);
  if (!fullscreen) {
    await setTvWindowFullscreen(false);
  }
  return win;
}

let openInFlight: Promise<WebviewWindow> | null = null;

/** Open (or move) the TV window onto `monitor`. Safe to call concurrently. */
export function openTvWindow(monitor: Monitor): Promise<WebviewWindow> {
  if (openInFlight) return openInFlight;

  openInFlight = (async () => {
    const existing = await getTvWindow();
    if (existing) {
      await placeOnMonitor(existing, monitor);
      return existing;
    }

    const logical = monitor.position.toLogical(monitor.scaleFactor);
    await invoke("create_tv_window", {
      x: logical.x,
      y: logical.y,
    });

    const win = await getTvWindow();
    if (!win) {
      throw new Error("Could not initialize external TV window");
    }

    await placeOnMonitor(win, monitor);
    return win;
  })().finally(() => {
    openInFlight = null;
  });

  return openInFlight;
}

/** Hide the TV window while retaining its player and playback session. */
export async function hideTvWindow(): Promise<boolean> {
  const win = await getTvWindow();
  if (!win) return false;
  await win.hide().catch(() => undefined);
  return true;
}

/** Destroy the TV window (does not depend on the TV webview responding). */
export async function closeTvWindow(): Promise<boolean> {
  const win = await getTvWindow();
  if (!win) return false;
  await win.destroy().catch(() => undefined);
  return true;
}
