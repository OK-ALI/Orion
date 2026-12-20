import { act, renderHook } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { useStreamCapture, CAPTURE_START_TIMEOUT_MS } from "../../../src/renderer/features/player/hooks/useStreamCapture";

const deferred = () => {
  let resolve;
  const promise = new Promise((done) => { resolve = done; });
  return { promise, resolve };
};
function harness(beginStreamCapture, overrides = {}) {
  const callbacks = { onSession: vi.fn(), setCandidateUrl: vi.fn(), setCandidateContext: vi.fn(), onFailure: vi.fn() };
  window.electron = { beginStreamCapture, endStreamCapture: vi.fn().mockResolvedValue({ ok: true }) };
  const props = { mediaIdentity: { mediaType: "tv", mediaId: 42, season: 2, episode: 3 },
    sourceId: "vixsrc", captureKey: "tv:42:2:3:vixsrc", webviewRef: { current: null }, ...callbacks, ...overrides };
  return { ...callbacks, ...renderHook((args) => useStreamCapture(args), { initialProps: props }), props };
}
afterEach(() => { vi.useRealTimers(); });

describe("Desktop capture startup and ownership", () => {
  it("starts the exact episode capture and publishes only its ready session", async () => {
    const view = harness(vi.fn().mockResolvedValue({ id: "session-one" }));
    await act(async () => {});
    expect(window.electron.beginStreamCapture).toHaveBeenCalledWith({
      mediaIdentity: { mediaType: "tv", mediaId: 42, season: 2, episode: 3 }, sourceId: "vixsrc", webContentsId: null,
    });
    expect(view.onSession).toHaveBeenLastCalledWith("session-one");
    view.unmount();
    expect(window.electron.endStreamCapture).toHaveBeenCalledWith("session-one");
  });

  it.each([undefined, {}, { id: "" }])("fails an invalid capture result instead of waiting forever: %j", async (result) => {
    const view = harness(vi.fn().mockResolvedValue(result));
    await act(async () => {});
    expect(view.onFailure).toHaveBeenCalledWith(expect.objectContaining({ code: "capture_failed", stage: "capture_start" }));
    expect(view.onSession).not.toHaveBeenCalledWith(expect.any(String));
  });

  it("redacts a rejected capture and does not expose request material", async () => {
    const view = harness(vi.fn().mockRejectedValue(new Error("https://private.invalid/path?token=secret")));
    await act(async () => {});
    expect(view.onFailure).toHaveBeenCalledWith(expect.objectContaining({ code: "capture_failed" }));
    expect(JSON.stringify(view.onFailure.mock.calls)).not.toMatch(/secret|private/);
  });

  it("bounds pending startup and releases a session arriving after the deadline", async () => {
    vi.useFakeTimers();
    const pending = deferred();
    const view = harness(vi.fn(() => pending.promise));
    await act(async () => { await vi.advanceTimersByTimeAsync(CAPTURE_START_TIMEOUT_MS); });
    expect(view.onFailure).toHaveBeenCalledWith(expect.objectContaining({ code: "capture_start_timeout" }));
    await act(async () => { pending.resolve({ id: "too-late" }); });
    expect(window.electron.endStreamCapture).toHaveBeenCalledWith("too-late");
    expect(view.onSession).not.toHaveBeenCalledWith("too-late");
  });

  it("releases stale startup on source change without replacing the current session", async () => {
    const old = deferred();
    const view = harness(vi.fn().mockReturnValueOnce(old.promise).mockResolvedValue({ id: "current" }));
    await act(async () => {});
    view.rerender({ ...view.props, sourceId: "vidlink", captureKey: "tv:42:2:3:vidlink" });
    await act(async () => { old.resolve({ id: "stale" }); });
    expect(view.onSession).toHaveBeenLastCalledWith("current");
    expect(view.onSession).not.toHaveBeenCalledWith("stale");
    expect(window.electron.endStreamCapture).toHaveBeenCalledWith("stale");
  });

  it("does not restart capture on unrelated rerenders, but recapture nonce does", async () => {
    const view = harness(vi.fn().mockResolvedValue({ id: "ready" }));
    await act(async () => {});
    view.rerender({ ...view.props, onFailure: vi.fn() });
    expect(window.electron.beginStreamCapture).toHaveBeenCalledTimes(1);
    view.rerender({ ...view.props, captureNonce: 1 });
    await act(async () => {});
    expect(window.electron.beginStreamCapture).toHaveBeenCalledTimes(2);
    expect(window.electron.endStreamCapture).toHaveBeenCalledWith("ready");
  });
});