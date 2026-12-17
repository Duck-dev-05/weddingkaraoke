import { beforeEach, describe, expect, it, vi } from "vitest";
import { invoke } from "@tauri-apps/api/core";
import {
  availableMonitors,
  currentMonitor,
  primaryMonitor,
  type Monitor,
} from "@tauri-apps/api/window";
import { classifyDisplayTopology } from "../classifyDisplayTopology";
import {
  normalizeTvDisplayConfig,
  resolveDisplayAssignment,
  scanDisplays,
} from "../externalDisplay";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));
vi.mock("@tauri-apps/api/window", () => ({
  availableMonitors: vi.fn(),
  currentMonitor: vi.fn(),
  primaryMonitor: vi.fn(),
}));

const mockedInvoke = vi.mocked(invoke);
const mockedAvailableMonitors = vi.mocked(availableMonitors);
const mockedCurrentMonitor = vi.mocked(currentMonitor);
const mockedPrimaryMonitor = vi.mocked(primaryMonitor);

function monitor(
  name: string,
  x: number,
  width = 1920,
  height = 1080,
): Monitor {
  return {
    name,
    position: { x, y: 0 },
    size: { width, height },
    scaleFactor: 1,
  } as Monitor;
}

const unavailableTopology = {
  topology: "unavailable",
  rawTopologyId: null,
  activePathCount: 0,
  uniqueSourceCount: 0,
  hasInternalDisplay: false,
  hasExternalDisplay: false,
} as const;

describe("Windows display detection", () => {
  it("migrates the legacy single-monitor setting to Main LED and defaults Secondary off", () => {
    expect(normalizeTvDisplayConfig({ autoOpen: false, monitorId: "\\\\.\\DISPLAY2" })).toEqual({
      version: 2,
      autoOpen: false,
      mainMonitorId: "\\\\.\\DISPLAY2",
      secondaryMonitorId: "",
      secondaryRole: "disabled",
    });
  });

  it("resolves assigned targets fail-closed when missing, duplicated, or the operator screen", () => {
    const operator = monitor("\\\\.\\DISPLAY1", 0);
    const main = monitor("\\\\.\\DISPLAY2", 1920);
    expect(resolveDisplayAssignment([operator, main], "", operator)).toEqual({
      monitor: null,
      status: "unassigned",
    });
    expect(resolveDisplayAssignment([operator, main], "\\\\.\\DISPLAY3", operator)).toEqual({
      monitor: null,
      status: "unavailable",
    });
    expect(resolveDisplayAssignment([operator, main, { ...main }], "\\\\.\\DISPLAY2", operator)).toEqual({
      monitor: null,
      status: "ambiguous",
    });
    expect(resolveDisplayAssignment([operator, main], "\\\\.\\DISPLAY1", operator)).toEqual({
      monitor: null,
      status: "operator-screen",
    });
    expect(resolveDisplayAssignment([operator, main], "\\\\.\\DISPLAY2", operator)).toEqual({
      monitor: main,
      status: "assigned",
    });
  });

  beforeEach(() => {
    vi.resetAllMocks();
    mockedInvoke.mockImplementation(async (command) => {
      if (command === "get_display_metadata") return [] as never;
      if (command === "get_display_topology") return unavailableTopology as never;
      throw new Error(`Unexpected command: ${command}`);
    });
    mockedCurrentMonitor.mockResolvedValue(monitor("\\\\.\\DISPLAY1", 0));
    mockedPrimaryMonitor.mockResolvedValue(monitor("\\\\.\\DISPLAY1", 0));
  });

  it("enumerates all three logical displays and uses monitor names instead of enumeration order", async () => {
    const display1 = monitor("\\\\.\\DISPLAY1", 0);
    const display2 = monitor("\\\\.\\DISPLAY2", 1920);
    const display3 = monitor("\\\\.\\DISPLAY3", 3840);
    mockedAvailableMonitors.mockResolvedValue([display1, display2, display3]);
    mockedCurrentMonitor.mockResolvedValue(display1);
    mockedPrimaryMonitor.mockResolvedValue(display1);

    const firstScan = await scanDisplays("\\\\.\\DISPLAY3");
    expect(firstScan.displays).toHaveLength(3);
    expect(firstScan.displays.map((display) => display.id)).toEqual([
      "\\\\.\\DISPLAY1",
      "\\\\.\\DISPLAY2",
      "\\\\.\\DISPLAY3",
    ]);
    expect(firstScan.displays.find((display) => display.isPrimary)?.id).toBe(
      "\\\\.\\DISPLAY1",
    );
    expect(firstScan.displays.find((display) => display.isAppScreen)?.id).toBe(
      "\\\\.\\DISPLAY1",
    );
    expect(firstScan.target?.name).toBe("\\\\.\\DISPLAY3");

    // Windows may return active monitors in another order after topology changes.
    mockedAvailableMonitors.mockResolvedValue([display3, display1, display2]);
    const reorderedScan = await scanDisplays("\\\\.\\DISPLAY3");
    expect(reorderedScan.displays).toHaveLength(3);
    expect(reorderedScan.target?.name).toBe("\\\\.\\DISPLAY3");
    expect(reorderedScan.displays.find((display) => display.isAppScreen)?.id).toBe(
      "\\\\.\\DISPLAY1",
    );
  });

  it("uses device name identity when same-sized monitors have identical bounds", async () => {
    const app = monitor("\\\\.\\DISPLAY1", 0);
    const external = monitor("\\\\.\\DISPLAY2", 0);
    mockedAvailableMonitors.mockResolvedValue([app, external]);
    mockedCurrentMonitor.mockResolvedValue(app);
    mockedPrimaryMonitor.mockResolvedValue(app);
    mockedInvoke.mockImplementation(async (command) => {
      if (command === "get_display_metadata") return [] as never;
      if (command === "get_display_topology") {
        return {
          topology: "extend",
          rawTopologyId: "extend",
          activePathCount: 2,
          uniqueSourceCount: 2,
          hasInternalDisplay: true,
          hasExternalDisplay: true,
        } as never;
      }
      throw new Error(`Unexpected command: ${command}`);
    });

    const scan = await scanDisplays("\\\\.\\DISPLAY2");
    expect(scan.displays.find((display) => display.id === "\\\\.\\DISPLAY2")?.isAppScreen).toBe(
      false,
    );
    expect(scan.displays.find((display) => display.id === "\\\\.\\DISPLAY2")?.isAssignedTv).toBe(
      true,
    );
    expect(scan.target?.name).toBe("\\\\.\\DISPLAY2");
  });

  it("classifies duplicated and single-screen topologies without assuming LED hardware count", async () => {
    const display1 = monitor("\\\\.\\DISPLAY1", 0);
    const display2 = monitor("\\\\.\\DISPLAY2", 0);

    mockedAvailableMonitors.mockResolvedValue([display1, display2]);
    mockedCurrentMonitor.mockResolvedValue(display1);
    mockedPrimaryMonitor.mockResolvedValue(display1);
    mockedInvoke.mockImplementation(async (command) => {
      if (command === "get_display_metadata") return [] as never;
      if (command === "get_display_topology") {
        return {
          topology: "duplicate",
          rawTopologyId: "clone",
          activePathCount: 2,
          uniqueSourceCount: 1,
          hasInternalDisplay: true,
          hasExternalDisplay: true,
        } as never;
      }
      throw new Error(`Unexpected command: ${command}`);
    });
    expect(classifyDisplayTopology(await scanDisplays("\\\\.\\DISPLAY2"))).toBe("duplicate");

    mockedAvailableMonitors.mockResolvedValue([display1]);
    mockedInvoke.mockImplementation(async (command) => {
      if (command === "get_display_metadata") return [] as never;
      if (command === "get_display_topology") {
        return {
          ...unavailableTopology,
          topology: "pc-screen-only",
          activePathCount: 1,
          uniqueSourceCount: 1,
          hasInternalDisplay: true,
        } as never;
      }
      throw new Error(`Unexpected command: ${command}`);
    });
    expect(classifyDisplayTopology(await scanDisplays("\\\\.\\DISPLAY1"))).toBe("pc-screen-only");
  });
});
