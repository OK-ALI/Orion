import { act, renderHook } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { getPreferredSource, rememberSourceAffinity } from "../../../src/renderer/features/player/services/sourceAffinity";
import { storage, STORAGE_KEYS } from "../../../src/renderer/services/settingsStore";
import { useCinemaPlaybackEvidence } from "../../../src/renderer/features/player/hooks/useCinemaPlaybackEvidence";

describe("Desktop title and series source affinity", () => {
  it("never inherits the app-global last selection for unrelated titles", () => {
    storage.set(STORAGE_KEYS.PLAYER_SOURCE, "vidlink");
    expect(getPreferredSource("movie", 42)).toBe("vixsrc");
    expect(getPreferredSource("tv", 42)).toBe("vixsrc");
  });
  it("keeps series preference across episodes and seasons with independent Movie scope", () => {
    rememberSourceAffinity("tv_42_s1e1", "vidlink");
    expect(getPreferredSource("tv", 42)).toBe("vidlink");
    expect(getPreferredSource("movie", 42)).toBe("vixsrc");
    expect(getPreferredSource("tv", 43)).toBe("vixsrc");
    rememberSourceAffinity("tv_42_s4e2", "cinesrc");
    expect(getPreferredSource("tv", 42)).toBe("cinesrc");
    expect(storage.get("dlTime_tv_42_s1e1")).toBeNull();
  });
  it.each(["allmanga", "videasy", "autoembed", "unknown", "aniembed"])("rejects unavailable/retired/non-General %s preferences", sourceId => {
    expect(rememberSourceAffinity("movie_42", sourceId)).toBe(false);
    expect(getPreferredSource("movie", 42)).toBe("vixsrc");
  });
  it("bounds stored titles and ignores malformed stored data", () => {
    storage.set("titleSourceAffinity", []);
    expect(getPreferredSource("movie", 42)).toBe("vixsrc");
    for(let id=1;id<=310;id++) rememberSourceAffinity(`movie_${id}`, "vidlink", id);
    expect(Object.keys(storage.get("titleSourceAffinity"))).toHaveLength(300);
    expect(getPreferredSource("movie", 1)).toBe("vixsrc");
    expect(getPreferredSource("movie", 310)).toBe("vidlink");
  });
  it.each([false,true])("writes only natural verified playback; diagnostic preparation=%s", preparing => {
    window.electron = { recordCinemaSourceHealth: vi.fn(async()=>{}), listCinemaSourceHealth: vi.fn(async()=>[]) };
    const onVerified=vi.fn();
    const view = renderHook(() => useCinemaPlaybackEvidence({
      onVerified, playing:true, sourceId:"vidlink", mediaType:"tv", resetKey:"tv_42_s2e1", viewingKey:"tv_42_s2e1",
      affinitySourceRef:{current:"vidlink"}, recordAffinity:!preparing, webviewRef:{current:null},
      lastKnownTimeRef:{current:0},setWebviewLoading:vi.fn(),setShowFailoverPrompt:vi.fn(),
    }));
    act(()=>view.result.current.observePlaybackProgress({currentTime:10,duration:100,paused:true}));
    act(()=>view.result.current.observePlaybackProgress({currentTime:11,duration:100,buffering:true}));
    expect(getPreferredSource("tv",42)).toBe("vixsrc");
    act(()=>view.result.current.observePlaybackProgress({currentTime:12,duration:100}));
    act(()=>view.result.current.observePlaybackProgress({currentTime:13,duration:100}));
    expect(getPreferredSource("tv",42)).toBe(preparing?"vixsrc":"vidlink");
    expect(onVerified).toHaveBeenCalledTimes(preparing ? 0 : 1);
  });
  it("transient failures and healthy automatic fallback retain the remembered manual provider", () => {
    rememberSourceAffinity("tv_42_s1e1","vidlink");
    window.electron = { recordCinemaSourceHealth:vi.fn(async()=>{}),listCinemaSourceHealth:vi.fn(async()=>[]) };
    const preference={current:"vidlink"};
    const view=renderHook(()=>useCinemaPlaybackEvidence({playing:true,sourceId:"vixsrc",mediaType:"tv",resetKey:"tv_42_s2e1",
      viewingKey:"tv_42_s2e1",affinitySourceRef:preference,webviewRef:{current:null},lastKnownTimeRef:{current:0},
      setWebviewLoading:vi.fn(),setShowFailoverPrompt:vi.fn()}));
    act(()=>view.result.current.reportSourceHealth("failed"));
    for(const currentTime of [1,2,3]) act(()=>view.result.current.observePlaybackProgress({currentTime,duration:100}));
    expect(getPreferredSource("tv",42)).toBe("vidlink");
    expect(window.electron.recordCinemaSourceHealth).toHaveBeenCalledWith(expect.objectContaining({state:"ready"}));
  });
});
