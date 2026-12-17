/***
  Display topology classifier for ViKara Wedding.

  Determines the active Windows display configuration (including Win + P
  changes) and maps it to the appropriate ViKara presentation mode:

    PC screen only                → Desktop Mode
    Duplicate                     → Desktop Mode
    Extend with valid external    → External / TV Mode
    Second screen only            → Desktop Mode
    External display disconnected → Desktop Mode
    External display unavailable  → Desktop Mode
    Valid Extend restored         → External / TV Mode
***/

import type { DisplayScan } from "./externalDisplay";

/** The six possible ViKara display modes after classification. */
export type DisplayMode =
  | "pc-screen-only"
  | "duplicate"
  | "extend"
  | "second-screen-only"
  | "disconnected"
  | "unavailable";

/** Maps a detected DisplayMode to the corresponding ViKara presentation mode. */
export function viKaraModeFromDisplayMode(
  mode: DisplayMode
): "Desktop" | "ExternalTV" {
  return mode === "extend" ? "ExternalTV" : "Desktop";
}

/** Rectangle geometry for overlap verification. */
interface Rect {
  x: number;
  y: number;
  width: number;
  height: number;
}

function isSignificantlyOverlapping(a: Rect, b: Rect): boolean {
  const overlapLeft = Math.max(a.x, b.x);
  const overlapRight = Math.min(a.x + a.width, b.x + b.width);
  const overlapTop = Math.max(a.y, b.y);
  const overlapBottom = Math.min(a.y + a.height, b.y + b.height);
  const overlapWidth = Math.max(0, overlapRight - overlapLeft);
  const overlapHeight = Math.max(0, overlapBottom - overlapTop);
  const overlapArea = overlapWidth * overlapHeight;
  const smallerArea = Math.min(a.width * a.height, b.width * b.height);
  if (smallerArea <= 0) return false;
  return overlapArea > 0 && overlapArea / smallerArea > 0.5;
}

/**
 * Classify the active Windows display topology from a DisplayScan result.
 * Uses the native Windows QueryDisplayConfig topology when available,
 * cross-checked with actual monitor geometry to ensure a valid independent
 * external display exists before activating External / TV Mode.
 */
export function classifyDisplayTopology(scan: DisplayScan): DisplayMode {
  const { monitors, displays, target, topology } = scan;

  // 1. Authoritative Windows CCD topology from QueryDisplayConfig
  if (topology) {
    if (topology.topology === "duplicate") {
      return "duplicate";
    }
    if (topology.topology === "second-screen-only") {
      return "second-screen-only";
    }
    if (topology.topology === "pc-screen-only") {
      return "pc-screen-only";
    }
    if (topology.topology === "unavailable") {
      return "unavailable";
    }
    // topology.topology === "extend":
    // Confirm a valid independent external monitor target actually exists
    // (guards against transient states while Windows is still settling).
    if (
      topology.uniqueSourceCount < 2 ||
      monitors.length < 2 ||
      !target
    ) {
      return "unavailable";
    }
  }

  // 2. Fallback / geometry verification
  if (monitors.length <= 1) {
    const only = displays[0];
    if (only && !only.isInternal && only.connectionType) {
      return "second-screen-only";
    }
    return "pc-screen-only";
  }

  const appIndex = displays.findIndex((d) => d.isAppScreen);
  const homeMonitor = appIndex >= 0 ? monitors[appIndex] : monitors[0];

  const targetDisplayIndex = displays.findIndex((d) => d.isAssignedTv);
  const targetMonitor =
    target ?? (targetDisplayIndex >= 0 ? monitors[targetDisplayIndex] : null);

  if (!homeMonitor || !targetMonitor) {
    return "unavailable";
  }

  const homeRect: Rect = {
    x: homeMonitor.position.x,
    y: homeMonitor.position.y,
    width: homeMonitor.size.width,
    height: homeMonitor.size.height,
  };
  const targetRect: Rect = {
    x: targetMonitor.position.x,
    y: targetMonitor.position.y,
    width: targetMonitor.size.width,
    height: targetMonitor.size.height,
  };

  if (isSignificantlyOverlapping(homeRect, targetRect)) {
    return "duplicate";
  }

  return "extend";
}
