import { describe, expect, it } from "vitest";
import {
  EXCHANGE_FORMAT,
  buildMyListExchangeFile,
  decodeMyListExchangeFile,
  exchangeFilename,
} from "../../../src/renderer/features/library/libraryExchangeDesktop";

describe("Desktop Library Exchange (.orion.json)", () => {
  it("exports Mobile-compatible orion-library-v4.1.0 recommendations with no private activity", () => {
    const { payload, text, count } = buildMyListExchangeFile([
      { id: 157336, media_type: "movie", title: "Interstellar", release_date: "2014-11-07", poster_path: "/poster.jpg" },
      { id: 1396, media_type: "tv", name: "Breaking Bad", first_air_date: "2008-01-20", backdrop_path: "/back.jpg" },
      // Duplicate skipped cleanly
      { id: 157336, media_type: "movie", title: "Interstellar Duplicate" },
    ]);
    expect(count).toBe(2);
    expect(payload.format).toBe(EXCHANGE_FORMAT);
    expect(payload.kind).toBe("my-list");
    expect(payload.watched).toEqual([]);
    expect(payload.history).toEqual([]);
    expect(payload.progress).toEqual([]);
    expect(payload.affinity).toEqual([]);

    const decoded = decodeMyListExchangeFile(text);
    expect(decoded.items).toHaveLength(2);
    expect(decoded.items[0]).toMatchObject({ id: 157336, media_type: "movie", title: "Interstellar", year: 2014, sharedFromOrion: true });
    expect(decoded.items[1]).toMatchObject({ id: 1396, media_type: "tv", title: "Breaking Bad", year: 2008, sharedFromOrion: true });
  });

  it("rejects malformed, wrong-format, duplicate, or unsafe Orion files", () => {
    expect(() => decodeMyListExchangeFile("{bad json")).toThrow();
    expect(() => decodeMyListExchangeFile(JSON.stringify({ format: "unknown", kind: "my-list", myList: [] }))).toThrow();
    expect(() =>
      decodeMyListExchangeFile(JSON.stringify({
        format: EXCHANGE_FORMAT,
        kind: "my-list",
        myList: [
          { mediaType: "movie", mediaId: 1, order: 0, title: "A", year: 2020, posterPath: null, backdropPath: null },
          { mediaType: "movie", mediaId: 1, order: 1, title: "B", year: 2020, posterPath: null, backdropPath: null },
        ],
      })),
    ).toThrow();
  });

  it("sanitizes unsafe poster paths on export and produces safe .orion.json filenames", () => {
    const { payload } = buildMyListExchangeFile([
      { id: 42, media_type: "movie", title: "Test: Movie?", poster_path: "https://evil.example/a.png" },
    ]);
    expect(payload.myList[0].posterPath).toBeNull();
    expect(exchangeFilename(1, "Test: Movie?")).toBe("Test Movie.orion.json");
  });
});
