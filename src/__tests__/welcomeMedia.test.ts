import { describe, expect, it } from "vitest";
import {
  MAX_WELCOME_VIDEO_BYTES,
  detectVideoContainerFromBytes,
  expectedContainerForExtension,
  isInspectionValid,
  parseWelcomeMediaConfig,
  type WelcomeMediaInspection,
} from "../welcomeMedia";

function bytes(...values: number[]): Uint8Array {
  return new Uint8Array(values);
}

function ascii(text: string): Uint8Array {
  return new Uint8Array([...text].map((ch) => ch.charCodeAt(0)));
}

function inspection(
  patch: Partial<WelcomeMediaInspection>,
): WelcomeMediaInspection {
  return {
    path: "test.mp4",
    fileName: "test.mp4",
    extension: "mp4",
    mimeType: "video/mp4",
    sizeBytes: 1024,
    exists: true,
    readable: true,
    supported: true,
    errorCode: null,
    errorMessage: null,
    ...patch,
  };
}

describe("Welcome video validation helpers (A.2)", () => {
  it("accepts only known real video container signatures", () => {
    expect(
      detectVideoContainerFromBytes(
        bytes(0, 0, 0, 0x18, ...ascii("ftyp"), ...ascii("mp42")),
      ),
    ).toBe("mp4");
    expect(detectVideoContainerFromBytes(bytes(0x1a, 0x45, 0xdf, 0xa3, 1))).toBe(
      "webm",
    );
    expect(detectVideoContainerFromBytes(ascii("OggS\u0000\u0002"))).toBe("ogg");
    expect(detectVideoContainerFromBytes(ascii("not a real video file"))).toBeNull();
    expect(detectVideoContainerFromBytes(new Uint8Array(0))).toBeNull();
  });

  it("maps extensions to their expected container", () => {
    expect(expectedContainerForExtension("MP4")).toBe("mp4");
    expect(expectedContainerForExtension("m4v")).toBe("mp4");
    expect(expectedContainerForExtension("mov")).toBe("mp4");
    expect(expectedContainerForExtension("webm")).toBe("webm");
    expect(expectedContainerForExtension("ogv")).toBe("ogg");
    expect(expectedContainerForExtension("mkv")).toBeNull();
    expect(expectedContainerForExtension("txt")).toBeNull();
  });

  it("rejects any inspection with an error code and rejects empty files", () => {
    expect(isInspectionValid(inspection({}))).toBe(true);
    expect(isInspectionValid(inspection({ errorCode: "FILE_TOO_LARGE" }))).toBe(
      false,
    );
    expect(
      isInspectionValid(inspection({ errorCode: "INVALID_CONTAINER" })),
    ).toBe(false);
    expect(
      isInspectionValid(inspection({ errorCode: "DECODE_FAILED" })),
    ).toBe(false);
    expect(isInspectionValid(inspection({ sizeBytes: 0 }))).toBe(false);
  });

  it("uses a 1 GB maximum size limit per video", () => {
    expect(MAX_WELCOME_VIDEO_BYTES).toBe(1024 * 1024 * 1024);
  });

  it("does not persist temporary blob URLs as welcome media config", () => {
    expect(
      parseWelcomeMediaConfig({
        storage: "local-path",
        source: "blob:http://localhost/123",
        fileName: "welcome.mp4",
      }),
    ).toBeNull();
    expect(
      parseWelcomeMediaConfig({
        storage: "local-path",
        source: "C:/Videos/welcome.mp4",
        fileName: "welcome.mp4",
      }),
    ).toMatchObject({ storage: "local-path", fileName: "welcome.mp4" });
  });
});
