import { beforeEach, describe, expect, it, vi } from "vitest";

const sources = [
  { id: "vixsrc", media: { movie: true, tv: true }, supportsDownloads: true, routingMode: "automatic" },
  { id: "vidlink", media: { movie: true, tv: true }, supportsDownloads: true, routingMode: "manual-only" },
  { id: "vidsrc", media: { movie: true, tv: true }, supportsDownloads: true, routingMode: "manual-only" },
  { id: "111movies", media: { movie: true, tv: true }, supportsDownloads: true, routingMode: "manual-only" },
  { id: "anime", animeOnly: true, media: { tv: true }, supportsDownloads: true, routingMode: "manual-only" },
  { id: "disabled", media: { movie: true, tv: true }, supportsDownloads: false, routingMode: "manual-only" },
];
const health = vi.hoisted(() => ({ cooling: new Set() }));
vi.mock("../../../src/renderer/features/player/sources/registry", () => ({
  getEffectivePlayerSources: () => sources,
  getCinemaSourceRuntimeHealth: (id) => health.cooling.has(id) ? { cooldownUntil: Date.now() + 60_000 } : null,
}));

import { initialDownloadSource, canPrepareDownload, nextDownloadRecoverySource, advanceDownloadSourceRecovery, resolveDownloadRecoveryConsent, MAX_DOWNLOAD_SOURCE_ATTEMPTS, DOWNLOAD_SOURCE_ATTEMPT_MS } from "../../../src/renderer/features/player/services/downloadSourceRecovery";

const state = () => ({ attempted: new Set(["vixsrc"]), refreshed: false, manualApproved: false, reload: false });

describe("download-only source recovery", () => {
  beforeEach(() => { health.cooling.clear(); window.confirm = vi.fn(() => true); });
  it("bounds attempts to selected source plus two eligible alternatives", () => {
    const recovery = state();
    expect(MAX_DOWNLOAD_SOURCE_ATTEMPTS).toBe(3);
    expect(DOWNLOAD_SOURCE_ATTEMPT_MS).toBe(30_000);
    expect(advanceDownloadSourceRecovery("movie", "vixsrc", { code: "empty_media" }, recovery)).toEqual({ action: "consent", kind: "manual", sourceId: "vidlink" });
    resolveDownloadRecoveryConsent(recovery, "manual", true);
    expect(advanceDownloadSourceRecovery("movie", "vixsrc", { code: "empty_media" }, recovery)).toEqual({ action: "switch", sourceId: "vidlink" });
    expect(advanceDownloadSourceRecovery("movie", "vidlink", { code: "http_500" }, recovery)).toEqual({ action: "consent", kind: "vidsrc", sourceId: "vidsrc" });
    resolveDownloadRecoveryConsent(recovery, "vidsrc", true);
    expect(advanceDownloadSourceRecovery("movie", "vidlink", { code: "http_500" }, recovery)).toEqual({ action: "switch", sourceId: "vidsrc" });
    expect(advanceDownloadSourceRecovery("movie", "vidsrc", { code: "not_media", error: "No bytes" }, recovery)).toEqual({ action: "fail", error: "No bytes" });
    expect([...recovery.attempted]).toEqual(["vixsrc", "vidlink", "vidsrc"]);
    expect(window.confirm).not.toHaveBeenCalled();
  });

  it("allows one expiry recapture, then switches source rather than retrying again", () => {
    const recovery = state();
    expect(advanceDownloadSourceRecovery("tv", "vixsrc", { code: "http_403" }, recovery)).toEqual({ action: "refresh" });
    expect(recovery.refreshed).toBe(true);
    expect(advanceDownloadSourceRecovery("tv", "vixsrc", { code: "http_403" }, recovery)).toEqual({ action: "consent", kind: "manual", sourceId: "vidlink" });
  });

  it("asks once and never opens a manual-only source after consent is denied", () => {
    const recovery = state();
    expect(advanceDownloadSourceRecovery("movie", "vixsrc", { code: "no_candidate" }, recovery)).toEqual({ action: "consent", kind: "manual", sourceId: "vidlink" });
    resolveDownloadRecoveryConsent(recovery, "manual", false);
    expect(advanceDownloadSourceRecovery("movie", "vixsrc", { code: "no_candidate" }, recovery).action).toBe("fail");
    expect(window.confirm).not.toHaveBeenCalled();
  });
});

describe("Detail download source eligibility", () => {
  it("recaptures an expired explicit source once without ever switching it", () => {
    const recovery = { ...state(), lockedSource: "vidlink" };
    expect(advanceDownloadSourceRecovery("tv", "vidlink", { code: "http_403" }, recovery)).toEqual({ action: "refresh" });
    expect(advanceDownloadSourceRecovery("tv", "vidlink", { code: "http_403" }, recovery).action).toBe("fail");
    expect(advanceDownloadSourceRecovery("tv", "vidlink", { code: "no_candidate" }, recovery).action).toBe("fail");
    expect(recovery.attempted).toEqual(new Set(["vixsrc"]));
  });
  it("honors an explicit eligible provider and never substitutes an unsupported explicit choice", () => {
    expect(initialDownloadSource("movie", "vidlink").id).toBe("vidlink");
    for (const id of ["disabled", "anime", "unknown"]) {
      expect(initialDownloadSource("tv", id)).toBe(null);
      expect(initialDownloadSource("tv", id, true).id).toBe("vixsrc");
    }
  });
  it("does not silently promote a manual provider when the automatic source is cooling down", () => {
    health.cooling.add("vixsrc");
    expect(initialDownloadSource("movie", "unknown", true)).toBe(null);
    expect(initialDownloadSource("movie", "111movies").id).toBe("111movies");
    expect(initialDownloadSource("movie", "vixsrc").id).toBe("vixsrc");
  });
  it("excludes Anime-only, unsupported and unqualified automatic recovery sources from recovery", () => {
    const movieOnly = { id: "movie-only", media: { movie: true, tv: false }, supportsDownloads: true };
    expect(canPrepareDownload(movieOnly, "movie")).toBe(true);
    expect(canPrepareDownload(movieOnly, "tv")).toBe(false);
    expect(canPrepareDownload(null, "movie")).toBe(false);
    expect(nextDownloadRecoverySource("tv", new Set(["vixsrc", "vidlink", "vidsrc"]))).toBe(null);
    health.cooling.add("vidlink");
    expect(nextDownloadRecoverySource("movie", new Set(["vixsrc"])).id).toBe("vidsrc");
  });
});
