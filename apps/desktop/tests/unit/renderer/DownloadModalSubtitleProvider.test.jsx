import React from "react";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import DownloadModal from "../../../src/renderer/components/DownloadModal";
import { storage, secureStorage, STORAGE_KEYS } from "../../../src/renderer/services/settingsStore";

const candidate = { id: "video", sessionId: "session", sourceId: "vixsrc", kind: "hls" };
const subdl = { file_id: "subdl-fixture", release: "SubDL match", language: "en", via_subdl: true };
const wyzie = { file_id: "wyzie_fixture", release: "Wyzie match", language: "en", via_wyzie: true };
const noSubtitles = [];
function setup(search) {
  storage.set(STORAGE_KEYS.DOWNLOAD_PATH, "C:\\Orion Media");
  storage.set(STORAGE_KEYS.SUBTITLE_ENABLED, 1);
  vi.spyOn(secureStorage, "get").mockResolvedValue("fixture-key");
  const bridge = window.electron = {
    listStreamCandidates: vi.fn(async () => [candidate]),
    getDownloaderStatus: vi.fn(async () => ({ exists: true })),
    preflightStream: vi.fn(async () => ({ ok: true, verified: true })),
    searchSubtitles: vi.fn(search || (async args => ({ ok: true, results: [args.provider === "wyzie" ? wyzie : subdl] }))),
    runDownload: vi.fn(async () => ({ ok: true, id: "one-job" })),
  };
  render(<DownloadModal captureSessionId="session" mediaId={42} tmdbId={42} mediaName="Control" mediaType="movie"
    subtitles={noSubtitles} onClose={vi.fn()} />);
  return bridge;
}
async function ready(provider) {
  fireEvent.change(screen.getByRole("combobox", { name: "Subtitles" }), { target: { value: provider } });
  fireEvent.click(screen.getByRole("button", { name: "Continue" }));
  return screen.findByRole("button", { name: "Start Download" });
}
describe("explicit subtitle-provider choice in the same three-step dialog", () => {
  it("queries Wyzie instead of filtering a successful Automatic SubDL reply", async () => {
    const bridge = setup();
    await waitFor(() => expect(bridge.searchSubtitles).toHaveBeenCalledOnce());
    const button = await ready("wyzie");
    await screen.findByText("Wyzie match");
    expect(bridge.searchSubtitles).toHaveBeenLastCalledWith(expect.objectContaining({ provider: "wyzie", tmdbId: 42 }));
    expect(screen.getByRole("checkbox")).toBeChecked();
    expect(screen.queryByText("SubDL match")).not.toBeInTheDocument();
    fireEvent.click(button);
    await waitFor(() => expect(bridge.runDownload).toHaveBeenCalledOnce());
    expect(bridge.runDownload.mock.calls[0][0].subtitles).toEqual([wyzie]);
  });
  it("retains provider, selected track and verified video across Back/Continue without new work", async () => {
    const bridge = setup();
    await ready("wyzie"); await screen.findByText("Wyzie match");
    const searches = bridge.searchSubtitles.mock.calls.length;
    fireEvent.click(screen.getByRole("button", { name: "Back" }));
    expect(screen.getByRole("combobox", { name: "Subtitles" })).toHaveValue("wyzie");
    fireEvent.click(screen.getByRole("button", { name: "Continue" }));
    await screen.findByRole("button", { name: "Start Download" });
    expect(bridge.searchSubtitles).toHaveBeenCalledTimes(searches);
    expect(bridge.preflightStream).toHaveBeenCalledOnce();
    expect(screen.getByRole("checkbox")).toBeChecked();
    expect(bridge.runDownload).not.toHaveBeenCalled();
  });
  it("reports no Wyzie match honestly while ready video remains downloadable", async () => {
    const bridge = setup(async args => args.provider === "wyzie" ? { ok: false, error: "No results" } : { ok: true, results: [subdl] });
    const button = await ready("wyzie");
    await screen.findByText("No Wyzie subtitles found for this title.");
    expect(screen.queryByText(/preferred match is selected/)).not.toBeInTheDocument();
    expect(screen.queryByRole("checkbox")).not.toBeInTheDocument();
    fireEvent.click(button);
    await waitFor(() => expect(bridge.runDownload).toHaveBeenCalledOnce());
    expect(bridge.runDownload.mock.calls[0][0].subtitles).toEqual([]);
  });
  it("ignores a stale search after the user changes provider", async () => {
    let resolveWyzie;
    const bridge = setup(args => args.provider === "wyzie" ? new Promise(resolve => { resolveWyzie = resolve; }) : Promise.resolve({ ok: true, results: [subdl] }));
    fireEvent.change(screen.getByRole("combobox", { name: "Subtitles" }), { target: { value: "wyzie" } });
    await waitFor(() => expect(resolveWyzie).toBeTypeOf("function"));
    fireEvent.change(screen.getByRole("combobox", { name: "Subtitles" }), { target: { value: "subdl" } });
    fireEvent.click(screen.getByRole("button", { name: "Continue" }));
    await screen.findByText("SubDL match");
    await act(async () => resolveWyzie({ ok: true, results: [wyzie] }));
    expect(screen.queryByText("Wyzie match")).not.toBeInTheDocument();
    expect(bridge.searchSubtitles).toHaveBeenLastCalledWith(expect.objectContaining({ provider: "subdl" }));
  });
  it("None cancels pending subtitle selection without affecting video preparation", async () => {
    const bridge = setup(async () => new Promise(() => {}));
    const button = await ready("none");
    expect(button).toBeEnabled();
    fireEvent.click(button);
    await waitFor(() => expect(bridge.runDownload).toHaveBeenCalledOnce());
    expect(bridge.runDownload.mock.calls[0][0].subtitles).toEqual([]);
  });
});
