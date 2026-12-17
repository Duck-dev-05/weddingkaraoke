import { describe, expect, it } from "vitest";
import {
  buildGuestQueueEntry,
  parseGuestRequestPayload,
} from "../guestRequestQueue";
import type { QueueEntry } from "../types";

const validVideoId = "dQw4w9WgXcQ";

function existingEntry(id: string, version: number): QueueEntry {
  return {
    id,
    version,
    requestedBy: "Sân khấu chính",
    song: {
      id: `yt-${validVideoId}`,
      code: "YT-DQW4W9",
      title: "Existing song",
      artist: "Existing artist",
      duration: 200,
      genre: "Pop",
      voice: "Nam",
      key: "C",
      youtubeVideoId: validVideoId,
      source: "youtube",
      youtubeValidationStatus: "VALID_KARAOKE",
      youtubeValidationState: "VALID_KARAOKE",
      youtubeIframeVerified: true,
    },
  };
}

describe("QR guest request queue mapping", () => {
  it("parses the snake_case payload emitted by the Rust guest server", () => {
    const parsed = parseGuestRequestPayload({
      id: "guest-abc",
      guest: "Lan",
      table: "Bàn 3",
      song_title: "Cưới Nhau Đi Karaoke Beat Chuẩn",
      artist: "Nam Việt Karaoke",
      youtube_video_id: validVideoId,
      thumbnail_url: "https://i.ytimg.com/vi/dQw4w9WgXcQ/mqdefault.jpg",
      submitted_at: "2026-12-16T10:00:00Z",
    });
    expect(parsed).toMatchObject({
      title: "Cưới Nhau Đi Karaoke Beat Chuẩn",
      artist: "Nam Việt Karaoke",
      guest: "Lan",
      videoId: validVideoId,
      durationSeconds: 240,
    });
  });

  it("accepts camelCase payloads and fills safe defaults", () => {
    const parsed = parseGuestRequestPayload({
      guest: "Khách",
      songTitle: "Một bài hát karaoke",
      youtubeVideoId: validVideoId,
      thumbnailUrl: "https://example.test/thumb.jpg",
      durationSeconds: 185.6,
    });
    expect(parsed).toMatchObject({
      title: "Một bài hát karaoke",
      artist: "Khách",
      videoId: validVideoId,
      thumbnailUrl: "https://example.test/thumb.jpg",
      durationSeconds: 186,
    });
  });

  it("rejects missing titles and invalid or missing YouTube video IDs", () => {
    expect(parseGuestRequestPayload(null)).toBeNull();
    expect(parseGuestRequestPayload({ song_title: "", youtube_video_id: validVideoId })).toBeNull();
    expect(parseGuestRequestPayload({ song_title: "No video" })).toBeNull();
    expect(parseGuestRequestPayload({ song_title: "Bad id", youtube_video_id: "short" })).toBeNull();
  });

  it("builds a canonical queue entry with incrementing version", () => {
    const parsed = parseGuestRequestPayload({
      guest: "Minh",
      song_title: "Cưới Nhau Đi Karaoke",
      artist: "Nam Việt Karaoke",
      youtube_video_id: validVideoId,
    })!;
    const queue = [existingEntry("a", 2), existingEntry("b", 5)];
    const entry = buildGuestQueueEntry(parsed, queue);

    expect(entry.version).toBe(6);
    expect(entry.requestedBy).toBe("Minh");
    expect(entry.note).toBe("Yêu cầu qua QR");
    expect(entry.song).toMatchObject({
      id: `yt-${validVideoId}`,
      code: "YT-DQW4W9",
      title: "Cưới Nhau Đi Karaoke",
      youtubeVideoId: validVideoId,
      source: "youtube",
      youtubeValidationStatus: "VALID_KARAOKE",
      youtubeValidationState: "VALID_KARAOKE",
      youtubeIframeVerified: true,
      youtubeNeedsRevalidation: false,
    });
  });

  it("appends incoming requests to the end of the existing queue without touching the current song", () => {
    const parsed = parseGuestRequestPayload({
      guest: "Khách",
      song_title: "Bài mới",
      youtube_video_id: validVideoId,
    })!;
    const queue = [existingEntry("first", 1), existingEntry("second", 2)];
    const nextQueue = [...queue, buildGuestQueueEntry(parsed, queue)];
    expect(nextQueue.map((entry) => entry.id === "first" || entry.id === "second" ? entry.id : "guest")).toEqual([
      "first",
      "second",
      "guest",
    ]);
    expect(nextQueue[0]).toBe(queue[0]);
    expect(nextQueue[1]).toBe(queue[1]);
    expect(nextQueue[2].version).toBe(3);
  });
});
