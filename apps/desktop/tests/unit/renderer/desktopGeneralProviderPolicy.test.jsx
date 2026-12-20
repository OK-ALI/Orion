import React from "react";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  PLAYER_SOURCES, AUTOMATIC_PLAYER_SOURCES, getSource, getRegisteredSource,
  getEffectivePlayerSources, getNextHealthyDesktopSource, getSourceUrl,
} from "../../../src/renderer/features/player/sources/registry";
import MoviePlayer from "../../../src/renderer/features/movies/components/MoviePlayer";
import TVPlayerCore from "../../../src/renderer/features/tv/components/TVPlayerCore";
import DownloadModal from "../../../src/renderer/components/DownloadModal";
import { storage, STORAGE_KEYS } from "../../../src/renderer/services/settingsStore";
import { initialDownloadSource, nextDownloadRecoverySource } from "../../../src/renderer/features/player/services/downloadSourceRecovery";

vi.mock("../../../src/renderer/features/player/services/remotePointerSurfaces", () => ({
  registerRemotePointerSurface: () => () => {},
}));
afterEach(cleanup);

function model(sourceId, job = null) {
  return {
    playing: true, item: { id: 1, title: "Policy Movie", name: "Policy Show", imdb_id: "tt1234567" },
    d: { imdb_id: "tt1234567" }, playerSource: sourceId, playerEp: { season: 1, episode: 1 },
    selectedEp: { episode_number: 1, name: "Episode one" }, selectedSeason: 1, playerSubLang: "en",
    playerControlsVisible: true, movieDownload: job, currentEpDownload: job,
    webviewRef: { current: null }, playerWrapRef: { current: null }, sourceRef: { current: null },
    pipUrlRef: { current: null }, switchingToMiniPlayerRef: { current: false },
    resolvedPlayerUrlRef: { current: null }, resolvingUrlRef: { current: false },
    openDownloadFromPlayer: vi.fn(), onGoToDownloads: vi.fn(), setShowSourceMenu: vi.fn(),
    showSourceMenu: true, menuPos: { top: 0, left: 0 },
  };
}

describe("Desktop General provider policy", () => {
  it.each([
    ["vixsrc", "Reliable default"], ["vidlink", "Fast alternative"],
    ["vidnest", "Flexible source"], ["vidsrc-ir", "Slow start, solid"],
    ["cinesrc", "Smooth resume"], ["111movies", "Manual source"],
  ])("declares %s short product copy", (id, description) => {
    expect(getSource(id).description).toBe(description);
    expect(PLAYER_SOURCES.find(source => source.id === id).description).toBe(description);
  });

  it("allows all visible General download sources without changing shared adapters", () => {
    expect(getSource("111movies")).toMatchObject({ label: "111Movie", supportsDownloads: true, routingMode: "manual-only" });
    expect(getRegisteredSource("111movies")).toMatchObject({ label: "111Movies", supportsDownloads: true });
    expect(getSource("vidnest").supportsDownloads).toBe(true);
    expect(getEffectivePlayerSources().filter(source => source.supportsDownloads).map(source => source.id))
      .toEqual(["vixsrc", "vidsrc", "vidlink", "111movies", "vidnest", "vidsrc-ir", "cinesrc"]);
    expect(initialDownloadSource("movie", "111movies").id).toBe("111movies");
    expect(nextDownloadRecoverySource("tv", new Set(["vixsrc", "vidsrc", "vidlink", "vidsrc-ir", "cinesrc"]))).toBeNull();
  });

  it("preserves General source order, manual restrictions and Auto", () => {
    expect(PLAYER_SOURCES.map(source => source.id)).toEqual(["vixsrc", "vidsrc", "vidlink", "111movies", "vidnest", "vidsrc-ir", "cinesrc"]);
    expect(AUTOMATIC_PLAYER_SOURCES.map(source => source.id)).toEqual(["vixsrc"]);
    expect(getNextHealthyDesktopSource("vixsrc", { mediaType: "tv" })).toBeNull();
    expect(PLAYER_SOURCES.filter(source => source.id !== "vixsrc").every(source => source.routingMode === "manual-only")).toBe(true);
  });

  it.each(PLAYER_SOURCES.map(source => [source.id]))("preserves %s URL, identity, origin and resume owners", id => {
    const source = getSource(id), original = getRegisteredSource(id);
    for (const field of ["buildMovieUrl", "buildEpisodeUrl", "idPolicy", "expectedOrigins", "allowedNavigationOrigins",
      "requiredRequestOrigins", "progressStrategy", "resumeStrategy", "params", "media"]) {
      expect(source[field]).toBe(original[field]);
    }
    expect(getSourceUrl(id, "movie", { tmdbId: 1396, imdbId: "tt0903747" })).toMatch(/^https:\/\//);
  });
});

for (const [label, Player] of [["Movie", MoviePlayer], ["TV", TVPlayerCore]]) {
  describe(label + " existing Player source controls", () => {
    it('keeps the original General slow-source message and gives AniLink a truthful failure prompt', () => {
      const state = model('vixsrc');state.showFailoverPrompt=true;
      const view=render(<Player model={state} />);expect(screen.getByText('Source taking too long to load.')).toBeInTheDocument();
      view.rerender(<Player model={{...state,playerSource:'anilink'}} />);
      expect(screen.getByText('This source could not play the video.')).toBeInTheDocument();
      expect(screen.queryByText('Source taking too long to load.')).not.toBeInTheDocument();
    });

    it("uses short healthy-source copy and retains trouble and runtime-health presentation", () => {
      render(<Player model={model("vixsrc")} />);
      expect(screen.getByText("Reliable default")).toBeInTheDocument();
      expect(screen.getByText("Flexible source")).toBeInTheDocument();
      expect(screen.getByText("Smooth resume")).toBeInTheDocument();
      expect(screen.getByText("111Movie")).toBeInTheDocument();
      expect(screen.getAllByText("Try anyway").length).toBeGreaterThan(0);
      expect(screen.getAllByText("Not tested")).toHaveLength(7);
    });

    it.each(["111movies", "vidnest"])("opens a %s download without changing the player source", sourceId => {
      const state = model(sourceId);
      const { container } = render(<Player model={state} />);
      const surface = container.querySelector("webview");
      const source = surface.getAttribute("src");
      const download = screen.getByTitle("Download");
      expect(download).toBeEnabled();
      fireEvent.click(download);
      expect(state.openDownloadFromPlayer).toHaveBeenCalledOnce();
      expect(container.querySelector("webview")).toBe(surface);
      expect(surface.getAttribute("src")).toBe(source);
    });

    it("keeps navigation to an existing saved job available on a streaming-only source", () => {
      const state = model("111movies", { id: "saved-job", status: "completed" });
      render(<Player model={state} />);
      const download = screen.getByTitle("Already downloaded - view in Downloads");
      expect(download).toBeEnabled();
      fireEvent.click(download);
      expect(state.onGoToDownloads).toHaveBeenCalledWith("saved-job");
      expect(state.openDownloadFromPlayer).not.toHaveBeenCalled();
    });

    it("keeps eligible live-player Download on its existing action", () => {
      const state = model("vixsrc");
      render(<Player model={state} />);
      fireEvent.click(screen.getByTitle("Download"));
      expect(state.openDownloadFromPlayer).toHaveBeenCalledOnce();
    });
  });
}

describe("Existing Download Modal Anime capability boundary", () => {
  function setup(sourceIds) {
    const candidates = sourceIds.map((sourceId, index) => ({
      id: "candidate-" + index, sessionId: "current-session",
      sourceId, kind: "hls", host: "media.example", score: 100 - index, rankReason: "Master playlist",
    }));
    window.electron = {
      listStreamCandidates: vi.fn(async () => candidates),
      getDownloaderStatus: vi.fn(async () => ({ exists: true })),
      preflightStream: vi.fn(async () => ({ ok: true, verified: true, strategy: "hls-proxy" })),
      runDownload: vi.fn(async () => ({ ok: true, id: "new-job" })),
    };
    storage.set(STORAGE_KEYS.DOWNLOAD_PATH, "C:\\Orion Media");
    render(<DownloadModal captureSessionId="current-session" mediaName="Policy control" mediaId={1}
      mediaType="movie" onClose={vi.fn()} />);
    return window.electron;
  }

  it.each(["aniembed", "anilink"])("never verifies or starts a reported-ready %s candidate", async sourceId => {
    const bridge = setup([sourceId]);
    await act(async () => { await Promise.resolve(); });
    await waitFor(() => expect(bridge.listStreamCandidates).toHaveBeenCalled());
    expect(screen.queryByText(/HLS source ready/)).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", {name:"Continue"}));
    expect(screen.queryByRole("button", { name: "Start Download" })).not.toBeInTheDocument();
    expect(bridge.preflightStream).not.toHaveBeenCalled();
    expect(bridge.runDownload).not.toHaveBeenCalled();
  });

  it("filters streaming-only choices while retaining the verified eligible candidate", async () => {
    const bridge = setup(["aniembed", "anilink", "vixsrc"]);
    fireEvent.click(screen.getByRole("button", {name:"Continue"}));
    await screen.findByText("Ready ✓");
    expect(screen.queryByText(/Choose captured source/)).not.toBeInTheDocument();
    expect(bridge.preflightStream).toHaveBeenCalledWith("candidate-2");
    fireEvent.click(await screen.findByRole("button", { name: "Start Download" }));
    await waitFor(() => expect(bridge.runDownload).toHaveBeenCalledOnce());
    expect(bridge.runDownload.mock.calls[0][0].candidateId).toBe("candidate-2");
  });
});
