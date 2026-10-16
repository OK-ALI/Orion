import { act, renderHook } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { useDownloadSourceRecovery } from "../../../src/renderer/features/player/hooks/useDownloadSourceRecovery";
import { beginDownloadSourceScope } from "../../../src/renderer/features/player/services/downloadSourceScope";
import { DOWNLOAD_SOURCE_ATTEMPT_MS } from "../../../src/renderer/features/player/services/downloadSourceRecovery";

function harness(overrides = {}) {
  const callbacks = Object.fromEntries(["fail", "setConsent", "setCandidateContext", "setCandidateUrl",
    "setVerifiedCandidateId", "setCaptureSessionId", "setCaptureNonce", "setTarget", "setPlayerSource", "setPlaying"]
    .map((name) => [name, vi.fn()]));
  const props = { mediaType: "movie", sourceId: "vixsrc", captureSessionId: "current", active: true,
    recoveryRef: { current: beginDownloadSourceScope("vixsrc", null, false) }, consent: null, ...callbacks, ...overrides };
  return { ...callbacks, props, ...renderHook((args) => useDownloadSourceRecovery(args), { initialProps: props }) };
}
afterEach(() => vi.useRealTimers());

describe("download preparation recovery lifecycle", () => {
  it("recovers the same-source attempt at its existing bounded deadline", async () => {
    vi.useFakeTimers();
    const view = harness();
    await act(async () => { await vi.advanceTimersByTimeAsync(DOWNLOAD_SOURCE_ATTEMPT_MS); });
    expect(view.setConsent).toHaveBeenCalledWith(expect.objectContaining({ kind: "manual", sessionId: "current" }));
    expect(view.setPlaying).toHaveBeenCalledWith(false);
    expect(view.setPlayerSource).not.toHaveBeenCalled();
  });

  it("keeps the deadline stable across unrelated renders and pauses it for consent", async () => {
    vi.useFakeTimers();
    const view = harness();
    await act(async () => { await vi.advanceTimersByTimeAsync(20_000); });
    view.rerender({ ...view.props, fail: vi.fn() });
    await act(async () => { await vi.advanceTimersByTimeAsync(10_000); });
    expect(view.setConsent).toHaveBeenCalledTimes(1);
    view.rerender({ ...view.props, consent: { sessionId: "current", kind: "manual" } });
    await act(async () => { await vi.advanceTimersByTimeAsync(60_000); });
    expect(view.setConsent).toHaveBeenCalledTimes(1);
  });

  it("recaptures an expired session once with a fresh playback lifecycle", () => {
    const view = harness();
    act(() => view.result.current.recover("current", { code: "http_403" }));
    expect(view.setPlaying).toHaveBeenCalledWith(false);
    expect(view.setCaptureSessionId).toHaveBeenCalledWith(null);
    expect(view.setCaptureNonce).toHaveBeenCalled();
    expect(view.setPlayerSource).not.toHaveBeenCalled();
  });

  it("requires consent before opening a manual alternative", () => {
    const view = harness();
    act(() => view.result.current.recover("current", { code: "no_candidate" }));
    const consent = view.setConsent.mock.calls[0][0];
    expect(view.setPlayerSource).not.toHaveBeenCalled();
    view.rerender({ ...view.props, consent });
    act(() => view.result.current.answerConsent(true));
    expect(view.setTarget).toHaveBeenCalled();
    expect(view.setPlayerSource).toHaveBeenCalledWith("vidlink");
    expect(view.setPlaying).toHaveBeenCalledWith(false);
  });

  it("rejects stale recovery callbacks, old consent and updates after close", () => {
    const view = harness();
    const oldRecover = view.result.current.recover;
    view.rerender({ ...view.props, captureSessionId: "new", consent: { sessionId: "old", kind: "manual" } });
    act(() => { oldRecover("current", { code: "no_candidate" }); view.result.current.answerConsent(true); });
    expect(view.setPlayerSource).not.toHaveBeenCalled();
    expect(view.fail).not.toHaveBeenCalled();
    view.rerender({ ...view.props, active: false });
    act(() => view.result.current.recover("current", { code: "no_candidate" }));
    expect(view.setCaptureNonce).not.toHaveBeenCalled();
    expect(view.setConsent.mock.calls.every(([value]) => value === null)).toBe(true);
  });
});