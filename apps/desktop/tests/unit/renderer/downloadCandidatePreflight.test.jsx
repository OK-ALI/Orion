import { act, renderHook, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { useDownloadCandidatePreflight } from "../../../src/renderer/features/player/hooks/useDownloadCandidatePreflight";

function harness(candidates, preflightStream) {
  const preflightRef = { current: new Set() };
  const recoveryRef = { current: { handledSession: null, lastFailure: null } };
  const onVerified = vi.fn();
  const setActive = vi.fn();
  const setPlaying = vi.fn();
  const setShowDownload = vi.fn();
  window.electron = {
    listStreamCandidates: vi.fn(async () => candidates),
    preflightStream,
  };
  const view = renderHook(() => useDownloadCandidatePreflight({
    active: true, target: { sourceId: "vixsrc" }, playing: true,
    captureSessionId: "bound-session", preflightRef, recoveryRef,
    onVerified, setActive, setPlaying, setShowDownload,
  }));
  return { ...view, onVerified, setActive, setPlaying, setShowDownload, recoveryRef };
}

describe("same-session Download candidate preparation", () => {
  it("tries another captured candidate before abandoning a source", async () => {
    const candidates = [
      { id: "unplayable-master", sessionId: "bound-session", sourceId: "vixsrc" },
      { id: "playable-child", sessionId: "bound-session", sourceId: "vixsrc" },
      { id: "other-source", sessionId: "bound-session", sourceId: "vidlink" },
    ];
    const preflightStream = vi.fn(async (id) => id === "playable-child"
      ? { ok: true, verified: true }
      : { ok: false, code: "empty_media", error: "No media bytes" });
    const state = harness(candidates, preflightStream);
    await waitFor(() => expect(state.onVerified).toHaveBeenCalledWith("playable-child"));
    expect(preflightStream.mock.calls.map(([id]) => id)).toEqual(["unplayable-master", "playable-child"]);
    expect(state.setActive).toHaveBeenCalledWith(false);
    expect(state.setPlaying).toHaveBeenCalledWith(false);
    expect(state.setShowDownload).toHaveBeenCalledWith(true);
  });

  it("keeps playback bounded by the controller deadline after all candidates fail", async () => {
    const state = harness(
      [{ id: "bad", sessionId: "bound-session", sourceId: "vixsrc" }],
      vi.fn(async () => ({ ok: false, code: "http_403", error: "Rejected" })),
    );
    await waitFor(() => expect(state.recoveryRef.current.lastFailure?.code).toBe("http_403"));
    expect(state.setShowDownload).not.toHaveBeenCalled();
    expect(state.setPlaying).not.toHaveBeenCalled();
  });

  it("rechecks a failed candidate only when the same session observes new request context", async () => {
    const candidate = { id: "active-master", sessionId: "bound-session", sourceId: "vixsrc", contextRevision: 1 };
    const preflightStream = vi.fn()
      .mockResolvedValueOnce({ ok: false, code: "http_403", error: "Child request rejected" })
      .mockResolvedValueOnce({ ok: true, verified: true });
    const state = harness([candidate], preflightStream);
    await waitFor(() => expect(preflightStream).toHaveBeenCalledTimes(1));
    candidate.contextRevision = 2;
    await waitFor(() => expect(state.onVerified).toHaveBeenCalledWith("active-master"), { timeout: 2500 });
    expect(preflightStream).toHaveBeenCalledTimes(2);
    expect(state.setShowDownload).toHaveBeenCalledWith(true);
  });
});


describe("responsive and bounded candidate preparation", () => {
  it("prepares a verified candidate without waiting for a slower higher-ranked probe", async () => {
    let finishSlow;
    const slow = new Promise((resolve) => { finishSlow = resolve; });
    const preflight = vi.fn((id) => id === "slow" ? slow : Promise.resolve({ ok: true, verified: true }));
    const state = harness([
      { id: "slow", sessionId: "bound-session", sourceId: "vixsrc" },
      { id: "ready", sessionId: "bound-session", sourceId: "vixsrc" },
    ], preflight);
    try {
      await waitFor(() => expect(state.onVerified).toHaveBeenCalledWith("ready"));
    } finally {
      await act(async () => { finishSlow({ ok: true, verified: true }); });
      state.unmount();
    }
    expect(state.onVerified).toHaveBeenCalledTimes(1);
  });

  it("records a sanitized listing-stage failure rather than an unhandled rejection", async () => {
    const state = harness([], vi.fn());
    window.electron.listStreamCandidates.mockRejectedValue(new Error("https://private.invalid/?token=secret"));
    await waitFor(() => expect(state.recoveryRef.current.lastFailure?.code).toBe("candidate_listing_failed"), { timeout: 2500 });
    expect(state.recoveryRef.current.lastFailure.stage).toBe("candidate_listing");
    expect(JSON.stringify(state.recoveryRef.current.lastFailure)).not.toMatch(/secret|private/);
    expect(state.onVerified).not.toHaveBeenCalled();
    state.unmount();
  });

  it("does not accept cross-source, stale-session or unverified candidates", async () => {
    const preflight = vi.fn().mockResolvedValue({ ok: true, verified: false });
    const state = harness([
      { id: "other-source", sessionId: "bound-session", sourceId: "vidlink" },
      { id: "old", sessionId: "old-session", sourceId: "vixsrc" },
      { id: "unverified", sessionId: "bound-session", sourceId: "vixsrc" },
    ], preflight);
    await waitFor(() => expect(preflight).toHaveBeenCalledWith("unverified"));
    expect(preflight).toHaveBeenCalledTimes(1);
    expect(state.onVerified).not.toHaveBeenCalled();
    state.unmount();
  });

  it("ignores a successful probe after preparation has been closed", async () => {
    let finish;
    const state = harness([{ id: "pending", sessionId: "bound-session", sourceId: "vixsrc" }],
      vi.fn(() => new Promise((resolve) => { finish = resolve; })));
    await waitFor(() => expect(window.electron.preflightStream).toHaveBeenCalled());
    state.unmount();
    await act(async () => { finish({ ok: true, verified: true }); });
    expect(state.onVerified).not.toHaveBeenCalled();
    expect(state.setShowDownload).not.toHaveBeenCalled();
  });
});

describe("candidate probe concurrency and retry bounds", () => {
  it("keeps two probes maximum and admits newly observed candidates when a slot opens", async () => {
    vi.useFakeTimers();
    const finish = {};
    const candidates = ["one", "two", "three"].map((id) =>
      ({ id, sessionId: "bound-session", sourceId: "vixsrc" }));
    const preflight = vi.fn((id) => new Promise((resolve) => { finish[id] = resolve; }));
    const state = harness(candidates, preflight);
    try {
      await act(async () => { await Promise.resolve(); });
      expect(preflight.mock.calls.map(([id]) => id)).toEqual(["one", "two"]);
      await act(async () => { await vi.advanceTimersByTimeAsync(5000); });
      expect(preflight).toHaveBeenCalledTimes(2);
      await act(async () => { finish.one({ ok: false, code: "network" }); });
      await act(async () => { await vi.advanceTimersByTimeAsync(1000); });
      expect(preflight.mock.calls.map(([id]) => id)).toEqual(["one", "two", "three"]);
      await act(async () => { finish.three({ ok: true, verified: true }); finish.two({ ok: true, verified: true }); });
      expect(state.onVerified).toHaveBeenCalledTimes(1);
    } finally {
      state.unmount();
      vi.useRealTimers();
    }
  });

  it("retries changed request context at most three times for one candidate", async () => {
    vi.useFakeTimers();
    const candidate = { id: "changing", sessionId: "bound-session", sourceId: "vixsrc", contextRevision: 1 };
    const preflight = vi.fn(async () => ({ ok: false, code: "http_403" }));
    const state = harness([candidate], preflight);
    try {
      await act(async () => { await Promise.resolve(); });
      for (let revision = 2; revision <= 6; revision++) {
        candidate.contextRevision = revision;
        await act(async () => { await vi.advanceTimersByTimeAsync(1000); });
      }
      expect(preflight).toHaveBeenCalledTimes(3);
      expect(state.setShowDownload).not.toHaveBeenCalled();
    } finally {
      state.unmount();
      vi.useRealTimers();
    }
  });

  it("responds to captured-media events and removes its listener on cleanup", async () => {
    let notify;
    window.electron = {
      listStreamCandidates: vi.fn(async () => []),
      preflightStream: vi.fn(async () => ({ ok: true, verified: true })),
      onM3u8Found: vi.fn((callback) => { notify = callback; return callback; }),
      offM3u8Found: vi.fn(),
    };
    const recoveryRef = { current: { handledSession: null } };
    const onVerified = vi.fn();
    const view = renderHook(() => useDownloadCandidatePreflight({
      active: true, target: { sourceId: "vixsrc" }, playing: true, captureSessionId: "bound-session",
      preflightRef: { current: new Set() }, recoveryRef, onVerified,
      setActive: vi.fn(), setPlaying: vi.fn(), setShowDownload: vi.fn(),
    }));
    await act(async () => { await Promise.resolve(); });
    window.electron.listStreamCandidates.mockResolvedValue([{ id: "new", sessionId: "bound-session", sourceId: "vixsrc" }]);
    await act(async () => notify());
    expect(onVerified).toHaveBeenCalledWith("new");
    view.unmount();
    expect(window.electron.offM3u8Found).toHaveBeenCalledWith(notify);
  });
});
