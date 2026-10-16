import React from "react";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import DownloadModal from "../../../src/renderer/components/DownloadModal";
import { storage, STORAGE_KEYS } from "../../../src/renderer/services/settingsStore";

const initial = { id: "verified-dash", sessionId: "current", sourceId: "vidlink", kind: "dash", score: 55 };
function setup() {
  let candidates = [initial], listener;
  storage.set(STORAGE_KEYS.DOWNLOAD_PATH, "C:\\Orion Media");
  const native = window.electron = {
    listStreamCandidates: vi.fn(async () => candidates), getDownloaderStatus: vi.fn(async () => ({ exists: true })),
    preflightStream: vi.fn(async id => id === "later-hls" ? { ok: false, verified: false, code: "http_403" } : { ok: true, verified: true }),
    onM3u8Found: vi.fn(callback => { listener = callback; return callback; }), offM3u8Found: vi.fn(),
    beginStreamCapture: vi.fn(), endStreamCapture: vi.fn(), runDownload: vi.fn(async () => ({ ok: true, id: "job" })),
  };
  render(<DownloadModal captureSessionId="current" currentPlaybackSourceId="vidlink" mediaId={1396} mediaType="tv" season={1} episode={6} mediaName="Control" onClose={vi.fn()} />);
  fireEvent.click(screen.getByRole("button", { name: "Continue" }));
  return { native, emit: async next => {
    candidates = next;
    await act(async () => { await listener({ sessionId: "current" }); await Promise.resolve(); });
  } };
}
describe("live Auto preserves a verified captured stream", () => {
  it("keeps the verified DASH capture when a later unverified HLS capture ranks higher", async () => {
    const { native, emit } = setup();
    await screen.findByText("Ready ✓");
    const later = { ...initial, id: "later-hls", kind: "hls", score: 100 };
    await emit([initial, later]);
    expect(native.preflightStream).not.toHaveBeenCalledWith("later-hls");
    expect(screen.getByRole("status")).toHaveTextContent("Ready ✓");
    fireEvent.click(screen.getByRole("button", { name: "Back" }));
    fireEvent.click(screen.getByRole("button", { name: "Continue" }));
    fireEvent.click(await screen.findByRole("button", { name: "Start Download" }));
    await waitFor(() => expect(native.runDownload).toHaveBeenCalledOnce());
    expect(native.runDownload).toHaveBeenCalledWith(expect.objectContaining({ candidateId: initial.id }));
    expect(native.preflightStream).toHaveBeenCalledTimes(2);
    expect(native.beginStreamCapture).not.toHaveBeenCalled();
    expect(native.endStreamCapture).not.toHaveBeenCalled();
  });
  it("allows a manual capture choice to replace the automatic verified selection", async () => {
    const { native, emit } = setup();
    await screen.findByText("Ready ✓");
    const manual = { ...initial, id: "manual-direct", kind: "direct", score: 40 };
    await emit([initial, manual]);
    fireEvent.click(screen.getByRole("button", { name: /Choose captured source/ }));
    const select = screen.getAllByRole("combobox").find(element => element.value === initial.id);
    fireEvent.change(select, { target: { value: manual.id } });
    await waitFor(() => expect(native.preflightStream).toHaveBeenCalledWith(manual.id));
    await emit([initial, manual]);
    fireEvent.click(await screen.findByRole("button", { name: "Start Download" }));
    await waitFor(() => expect(native.runDownload).toHaveBeenCalledOnce());
    expect(native.runDownload).toHaveBeenCalledWith(expect.objectContaining({ candidateId: manual.id }));
  });
  it("verifies a replacement if the retained capture is no longer present", async () => {
    const { native, emit } = setup();
    await screen.findByText("Ready ✓");
    const replacement = { ...initial, id: "replacement-dash", score: 60 };
    await emit([replacement]);
    await waitFor(() => expect(native.preflightStream).toHaveBeenCalledWith(replacement.id));
    await screen.findByText("Ready ✓");
    expect(native.runDownload).not.toHaveBeenCalled();
    expect(native.beginStreamCapture).not.toHaveBeenCalled();
  });
});
