import { act, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { rememberSourceAffinity } from "../../../src/renderer/features/player/services/sourceAffinity";
import { storage, STORAGE_KEYS } from "../../../src/renderer/services/settingsStore";
import { useMovieController } from "../../../src/renderer/features/movies/hooks/useMovieController";
import { useTVController } from "../../../src/renderer/features/tv/hooks/useTVController";

vi.mock("../../../src/renderer/services/tmdb", async (importOriginal) => ({
  ...await importOriginal(),
  tmdbFetch: vi.fn(async (path) => path.includes("/season/")
    ? { episodes: [{ episode_number: 1, name: "Episode one", runtime: 24 }] }
    : { id: 42, title: "Control Movie", name: "Control Series", seasons: [{ season_number: 1, episode_count: 1 }] }),
}));
vi.mock("../../../src/renderer/shared/utils/ageRating", async (importOriginal) => ({
  ...await importOriginal(),
  fetchMovieRating: vi.fn(async () => ({ cert: null, minAge: null })),
  fetchTVRating: vi.fn(async () => ({ cert: null, minAge: null })),
}));
vi.mock("../../../src/renderer/shared/hooks/useTitleCredits", () => ({
  useTitleCredits: () => ({ cast: [], keyCrew: [], loading: false }),
}));
vi.mock("../../../src/renderer/features/trailers/hooks/useDesktopTrailerDiscovery", () => ({
  useDesktopTrailerDiscovery: () => ({ candidates: [], loading: false }),
}));

async function flush() {
  await act(async () => { for (let step = 0; step < 8; step++) await Promise.resolve(); });
}
function mount(kind = "movie", source = "vixsrc") {
  storage.set(STORAGE_KEYS.PLAYER_SOURCE, source);
  rememberSourceAffinity(kind === "movie" ? "movie_42" : "tv_42_s1e1", source);
  const props = { item: { id: 42, title: "Control Movie", name: "Control Series", season: 1 },
    progress: {}, watched: {}, downloads: [], onHistory: vi.fn(), onPlay: vi.fn(), saveProgress: vi.fn() };
  const hook = kind === "movie" ? useMovieController : useTVController;
  return { props, ...renderHook(() => hook(props)) };
}
function verifiedCandidate(sessionId, sourceId, id = "ready") {
  return { id, sessionId, sourceId, contextRevision: 1 };
}

beforeEach(() => {
  vi.useFakeTimers();
  let sequence = 0;
  window.electron = {
    beginStreamCapture: vi.fn(async () => ({ id: "capture-" + ++sequence })),
    endStreamCapture: vi.fn(async () => {}),
    listStreamCandidates: vi.fn(async () => []),
    preflightStream: vi.fn(async () => ({ ok: true, verified: true })),
    onM3u8Found: vi.fn((callback) => callback), offM3u8Found: vi.fn(),
    onSubtitleFound: vi.fn((callback) => callback), offSubtitleFound: vi.fn(),
  };
});
afterEach(() => vi.useRealTimers());

describe("Desktop download entrypoint lifecycle integration", () => {
  it.each(["movie", "tv"])("does not switch an explicitly selected %s source after failed capture", async kind => {
    const view = mount(kind, "vixsrc"); await flush();
    if (kind === "tv") { act(() => view.result.current.startEpisodeDownload({episode_number: 1})); await flush(); }
    const before = window.electron.beginStreamCapture.mock.calls.length;
    act(() => kind === "movie" ? view.result.current.openDownload("vidlink") : view.result.current.prepareDownloadSource("vidlink")); await flush();
    expect(view.result.current.playerSource).toBe("vidlink");
    await act(async () => { await vi.advanceTimersByTimeAsync(30_000); });
    expect(view.result.current.downloadConsent).toBe(null);
    expect(view.result.current.downloadResolutionActive).toBe(false);
    expect(window.electron.beginStreamCapture.mock.calls.slice(before).map(([args]) => args.sourceId)).toEqual(["vidlink", "vixsrc"]);
    expect(view.result.current.playing).toBe(false);
    expect(storage.get(STORAGE_KEYS.PLAYER_SOURCE)).toBe("vixsrc");
  });
  it.each(["movie","tv"])("reopens %s with its remembered source after transient automatic fallback",async kind=>{
    const view=mount(kind,"vidlink");await flush();
    const open=()=>kind==="movie"?view.result.current.startMoviePlayback(167):view.result.current.startPlayingEp({episode_number:1,name:"Episode one"},167);
    act(open);await flush();
    act(()=>view.result.current.setPlayerSource("vixsrc"));await flush();
    act(()=>kind==="movie"?view.result.current.openDownload():view.result.current.startEpisodeDownload({episode_number:1,name:"Episode one"}));await flush();
    act(()=>view.result.current.closeDownload());await flush();
    expect(view.result.current.playing).toBe(false);
    act(open);await flush();
    expect(view.result.current.playerSource).toBe("vidlink");
    expect(storage.get(kind==="movie"?"dlTime_movie_42":"dlTime_tv_42_s1e1")).toBe(167);
    expect(view.props.onHistory).toHaveBeenCalledTimes(2);
  });
  it.each([false,true])("tries the remembered series source for a new episode, later season=%s",async laterSeason=>{
    const view=mount("tv","vidlink");await flush();
    act(()=>view.result.current.startPlayingEp({episode_number:1,name:"Episode one"},167));await flush();
    act(()=>{view.result.current.setPlayerSource("vixsrc");if(laterSeason)view.result.current.setSelectedSeason(2);});await flush();
    act(()=>view.result.current.startPlayingEp({episode_number:laterSeason?1:2,name:"New episode"},0));await flush();
    expect(view.result.current.playerSource).toBe("vidlink");
    expect(storage.get("dlTime_tv_42_s1e1")).toBe(167);
    expect(storage.get(laterSeason?"dlTime_tv_42_s2e1":"dlTime_tv_42_s1e2")).toBe(0);
    expect(view.props.onHistory).toHaveBeenLastCalledWith(expect.objectContaining({season:laterSeason?2:1,episode:laterSeason?1:2}));
  });
  it("keeps a current manual Movie source when using Start Over inside active Player",async()=>{
    const view=mount("movie","vidlink");await flush();act(()=>view.result.current.startMoviePlayback(167));await flush();
    act(()=>view.result.current.selectPlayerSource("cinesrc"));await flush();
    act(()=>view.result.current.startMoviePlayback(0));await flush();
    expect(view.result.current.playerSource).toBe("cinesrc");expect(storage.get("dlTime_movie_42")).toBe(0);
  });

  it("starts fresh Detail preparation even while a Movie is already playing", async () => {
    const view = mount();
    await flush();
    act(() => view.result.current.startMoviePlayback(120));
    await flush();
    const oldSession = view.result.current.captureSessionId;
    expect(view.result.current.playing).toBe(true);
    window.electron.listStreamCandidates.mockImplementation(async ({ sessionId }) =>
      [verifiedCandidate(sessionId, "vixsrc")]);
    act(() => view.result.current.openDownload());
    await flush();
    expect(window.electron.endStreamCapture).toHaveBeenCalledWith(oldSession);
    expect(view.result.current.captureSessionId).not.toBe(oldSession);
    expect(view.result.current.verifiedDownloadCandidateId).toBe("ready");
    expect(view.result.current.showDownload).toBe(true);
    expect(view.result.current.playing).toBe(false);
    expect(view.props.onHistory).toHaveBeenCalledTimes(1);
    expect(view.props.onPlay).toHaveBeenCalledTimes(1);
    expect(storage.get("dlTime_movie_42")).toBe(120);
  });

  it.each(["movie", "tv"])("keeps %s Player Download on its live source, session and progress", async (kind) => {
    const view = mount(kind, "vidlink");
    await flush();
    act(() => kind === "movie"
      ? view.result.current.startMoviePlayback(167)
      : view.result.current.startPlayingEp({ episode_number: 1, name: "Episode one" }, 167));
    await flush();
    const session = view.result.current.captureSessionId;
    const captureCount = window.electron.beginStreamCapture.mock.calls.length;
    act(() => view.result.current.openDownloadFromPlayer());
    await flush();
    expect(view.result.current.playing).toBe(true);
    expect(view.result.current.playerSource).toBe("vidlink");
    expect(view.result.current.captureSessionId).toBe(session);
    expect(window.electron.beginStreamCapture).toHaveBeenCalledTimes(captureCount);
    expect(window.electron.preflightStream).not.toHaveBeenCalled();
    expect(view.result.current.downloadTarget).toBe(null);
    act(() => view.result.current.closeDownload());
    await flush();
    expect(view.result.current.playing).toBe(true);
    expect(view.result.current.captureSessionId).toBe(session);
  });

  it("requires consent before recovery and restores the user's playback source after preparation", async () => {
    const view = mount();
    await flush();
    act(() => view.result.current.openDownload());
    await flush();
    const originalSession = view.result.current.captureSessionId;
    await act(async () => { await vi.advanceTimersByTimeAsync(30_000); });
    expect(view.result.current.downloadConsent?.kind).toBe("manual");
    expect(view.result.current.playing).toBe(false);
    expect(view.result.current.playerSource).toBe("vixsrc");
    window.electron.listStreamCandidates.mockImplementation(async ({ sessionId }) =>
      [verifiedCandidate(sessionId, "vidlink")]);
    act(() => view.result.current.answerDownloadConsent(true));
    await flush();
    expect(window.electron.endStreamCapture).toHaveBeenCalledWith(originalSession);
    expect(view.result.current.playerSource).toBe("vidlink");
    expect(view.result.current.showDownload).toBe(true);
    expect(storage.get(STORAGE_KEYS.PLAYER_SOURCE)).toBe("vixsrc");
    act(() => view.result.current.closeDownload());
    await flush();
    expect(view.result.current.playerSource).toBe("vixsrc");
    expect(storage.get(STORAGE_KEYS.PLAYER_SOURCE)).toBe("vixsrc");
    expect(view.result.current.downloadTarget).toBe(null);
    expect(view.props.onHistory).not.toHaveBeenCalled();
    expect(view.props.onPlay).not.toHaveBeenCalled();
    expect(view.props.saveProgress).not.toHaveBeenCalled();
  });

  it("closes bounded preparation without opening a manual source when consent is declined", async () => {
    const view = mount();
    await flush();
    act(() => view.result.current.openDownload());
    await flush();
    await act(async () => { await vi.advanceTimersByTimeAsync(30_000); });
    act(() => view.result.current.answerDownloadConsent(false));
    await flush();
    expect(view.result.current.downloadResolutionActive).toBe(false);
    expect(view.result.current.downloadResolutionError).toMatch(/downloadable media/);
    expect(view.result.current.showDownload).toBe(false);
    expect(view.result.current.playerSource).toBe("vixsrc");
    expect(window.electron.beginStreamCapture.mock.calls.every(([args]) => args.sourceId === "vixsrc")).toBe(true);
  });

  it("captures the selected display episode while retaining separate mapped provider identity", async () => {
    const view = mount("tv");
    await flush();
    const ep = { episode_number: 3, name: "Mapped episode", _tmdbSeason: 2, _tmdbAbsolute: 17, runtime: 24 };
    act(() => view.result.current.startEpisodeDownload(ep));
    await flush();
    expect(view.result.current.downloadTarget).toMatchObject({
      mediaId: 42, season: 1, episode: 3, providerSeason: 2, providerEpisode: 17, sourceId: "vixsrc",
    });
    expect(window.electron.beginStreamCapture).toHaveBeenLastCalledWith({
      mediaIdentity: { mediaType: "tv", mediaId: 42, season: 1, episode: 3 },
      sourceId: "vixsrc", webContentsId: null,
    });
    expect(view.result.current.playing).toBe(true);
    expect(view.props.onHistory).not.toHaveBeenCalled();
    expect(view.props.saveProgress).not.toHaveBeenCalled();
  });

  it("reports capture-start rejection without leaving Detail preparation spinning", async () => {
    const view = mount();
    await flush();
    window.electron.beginStreamCapture.mockRejectedValue(new Error("https://private.invalid/?token=secret"));
    act(() => view.result.current.openDownload());
    await flush();
    expect(view.result.current.downloadResolutionActive).toBe(false);
    expect(view.result.current.playing).toBe(false);
    expect(view.result.current.showDownload).toBe(false);
    expect(view.result.current.downloadResolutionError).toMatch(/could not start download capture/);
    expect(view.result.current.downloadResolutionError).not.toMatch(/secret|private/);
  });

  it("keeps an explicitly selected General source throughout preparation and restores on close", async () => {
    const view = mount("movie", "111movies");
    await flush();
    act(() => view.result.current.openDownload("111movies"));
    await flush();
    expect(view.result.current.playerSource).toBe("111movies");
    expect(view.result.current.downloadTarget.sourceId).toBe("111movies");
    expect(storage.get(STORAGE_KEYS.PLAYER_SOURCE)).toBe("111movies");
    act(() => view.result.current.closeDownload());
    await flush();
    expect(view.result.current.playerSource).toBe("111movies");
    expect(view.result.current.playing).toBe(false);
  });
});