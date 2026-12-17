import { describe, expect, it } from "vitest";
import {
  normalizeMediaDevices,
  resolveSavedDeviceSelection,
} from "../services/audioDeviceService";
import { shouldHandlePlaybackEnded } from "../playbackSession";
import { parseWeddingBackupJson } from "../utils/keepsakeExport";
import { runYouTubeComplianceTests } from "../youtubeCompliance.tests";

function makeMediaDevice(
  kind: MediaDeviceKind,
  deviceId: string,
  label: string,
  groupId = "grp-1",
): MediaDeviceInfo {
  return {
    deviceId,
    groupId,
    kind,
    label,
    toJSON() {
      return { deviceId, groupId, kind, label };
    },
  };
}

describe("YouTube Karaoke Compliance, Regression & Performance Suite", () => {
  it("passes the active compliance, P0 regression, and Section 10 performance tests", async () => {
    const summary = await runYouTubeComplianceTests();
    const failures = summary.results
      .filter((r) => !r.passed)
      .map((r) => `${r.name}: ${r.error ?? "failed"}`);
    expect(failures, failures.join("\n")).toEqual([]);
    expect(summary.failed).toBe(0);
    expect(summary.passed).toBeGreaterThanOrEqual(25);
  });
});

describe("Audio Device Discovery & Saved Device Revalidation", () => {
  it("deduplicates virtual default/communications entries and flags the real system default", () => {
    const raw: MediaDeviceInfo[] = [
      makeMediaDevice("audiooutput", "default", "Default - LG TV (NVIDIA HDMI)", "g-hdmi"),
      makeMediaDevice("audiooutput", "communications", "Communications - Speakers (Realtek)", "g-int"),
      makeMediaDevice("audiooutput", "id-realtek", "Speakers (Realtek High Definition Audio)", "g-int"),
      makeMediaDevice("audiooutput", "id-hdmi", "LG TV (NVIDIA HDMI)", "g-hdmi"),
    ];

    const outputs = normalizeMediaDevices(raw, "output");
    expect(outputs).toHaveLength(2);
    expect(outputs[0].deviceId).toBe("id-hdmi");
    expect(outputs[0].isSystemDefault).toBe(true);
    expect(outputs[1].deviceId).toBe("id-realtek");
    expect(outputs[1].isSystemDefault).toBe(false);
  });

  it("reports unavailable when a saved device ID is no longer connected", () => {
    const live = normalizeMediaDevices(
      [makeMediaDevice("audioinput", "mic-1", "Built-in Mic", "g-mic")],
      "input",
    );

    const disconnected = resolveSavedDeviceSelection("old-usb-mic-99", live);
    expect(disconnected.state).toBe("unavailable");
    expect(disconnected.device).toBeNull();

    const connected = resolveSavedDeviceSelection("mic-1", live);
    expect(connected.state).toBe("connected");
    expect(connected.device?.label).toBe("Built-in Mic");
  });
});

describe("Playback Session End Events", () => {
  it("accepts one end event for the current session and ignores stale or duplicate events", () => {
    expect(shouldHandlePlaybackEnded(12, 12, null)).toBe(true);
    expect(shouldHandlePlaybackEnded(12, 12, 12)).toBe(false);
    expect(shouldHandlePlaybackEnded(11, 12, null)).toBe(false);
    expect(shouldHandlePlaybackEnded(0, 0, null)).toBe(false);
  });
});

describe("Wedding Backup JSON Parser", () => {
  it("rejects malformed backup JSON and invalid persisted record shapes", () => {
    expect(parseWeddingBackupJson("not-json")).toBeNull();
    expect(parseWeddingBackupJson("{}")).toBeNull();
    expect(parseWeddingBackupJson(" ".repeat(10 * 1024 * 1024 + 1))).toBeNull();

    const validBackup = {
      version: 1,
      couple: {
        groom: "Minh",
        bride: "Lan",
        date: "2025-06-01",
        venue: "",
        hall: "",
        room: "",
      },
      settings: {
        autoNext: true,
        showLyrics: true,
        lyricSize: 100,
        keepPitch: false,
        outputDevice: "default",
        inputDevice: "default",
        bgVolume: 80,
        micVolume: 75,
        vocalOffByDefault: true,
        crossfade: true,
        youtubeKaraokeOnly: true,
        welcomeMedia: null,
      },
      queue: [],
      history: [],
    };
    expect(parseWeddingBackupJson(JSON.stringify(validBackup))).not.toBeNull();
    expect(
      parseWeddingBackupJson(
        JSON.stringify({ couple: { groom: "Minh", bride: "Lan" }, settings: {} }),
      ),
    ).toMatchObject({ queue: [], history: [] });
    expect(
      parseWeddingBackupJson(
        JSON.stringify({ ...validBackup, settings: { ...validBackup.settings, bgVolume: "loud" } }),
      ),
    ).toBeNull();
    expect(
      parseWeddingBackupJson(
        JSON.stringify({ ...validBackup, queue: [{ id: "bad", song: null }] }),
      ),
    ).toBeNull();
  });
});
