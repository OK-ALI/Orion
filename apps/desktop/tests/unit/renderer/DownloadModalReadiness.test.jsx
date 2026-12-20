import React from "react";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import DownloadModal from "../../../src/renderer/components/DownloadModal";
import { storage, STORAGE_KEYS } from "../../../src/renderer/services/settingsStore";

const candidate = { id:"candidate-1",sessionId:"session-1",sourceId:"vixsrc",kind:"hls",host:"vixsrc.to",score:100 };
function setup(preflightStream, sessionId="session-1") {
  window.electron={listStreamCandidates:vi.fn(async()=>[candidate]),getDownloaderStatus:vi.fn(async()=>({exists:true})),
    preflightStream,runDownload:vi.fn(async()=>({ok:true,id:"download-1"}))};
  storage.set(STORAGE_KEYS.DOWNLOAD_PATH,"C:\\OrionMedia");
  render(<DownloadModal onClose={vi.fn()} captureSessionId={sessionId} mediaName="Control Movie" mediaId={1} mediaType="movie"/>);
  return window.electron;
}
describe("Desktop Download readiness",()=>{
  it("opens immediately for a live player while verification is pending",async()=>{
    let complete;const pending=new Promise(resolve=>{complete=resolve;});
    setup(vi.fn(()=>pending));
    fireEvent.click(screen.getByRole("button",{name:"Continue"}));
    await screen.findByText("Preparing source");
    expect(screen.queryByRole("button",{name:"Start Download"})).not.toBeInTheDocument();
    complete({ok:true,verified:true,strategy:"hls-proxy"});
    await screen.findByText("Ready ✓");
  });
  it("never lists global candidates without the current session",async()=>{
    const bridge=setup(vi.fn(),null);
    fireEvent.click(screen.getByRole("button",{name:"Continue"}));
    await screen.findByText("Waiting for downloadable video");
    expect(bridge.listStreamCandidates).not.toHaveBeenCalled();
  });
  it("never paints green or starts a task when the first media byte fails",async()=>{
    const bridge=setup(vi.fn(async()=>({ok:false,code:"empty_media",error:"The source returned no media bytes."})));
    fireEvent.click(screen.getByRole("button",{name:"Continue"}));
    await screen.findByText("Not available");
    expect(screen.queryByText("Ready ✓")).not.toBeInTheDocument();
    expect(bridge.runDownload).not.toHaveBeenCalled();
  });
  it("opens the same transfer action only after verified media bytes",async()=>{
    const preflight=vi.fn(async()=>({ok:true,verified:true,strategy:"hls-proxy"}));const bridge=setup(preflight);
    fireEvent.click(screen.getByRole("button",{name:"Continue"}));
    await screen.findByText("Ready ✓");
    fireEvent.click(await screen.findByRole("button",{name:"Start Download"}));
    await waitFor(()=>expect(bridge.runDownload).toHaveBeenCalledOnce());
    expect(preflight).toHaveBeenCalledTimes(2);
  });
  it("removes green readiness if the final recheck expires before task creation",async()=>{
    const preflight=vi.fn().mockResolvedValueOnce({ok:true,verified:true}).mockResolvedValueOnce({ok:false,code:"expired",error:"This stream expired."});
    const bridge=setup(preflight);
    fireEvent.click(screen.getByRole("button",{name:"Continue"}));
    await screen.findByText("Ready ✓");
    fireEvent.click(await screen.findByRole("button",{name:"Start Download"}));
    await screen.findByText("Not available");
    expect(screen.queryByText("Ready ✓")).not.toBeInTheDocument();
    expect(screen.getByRole("button",{name:"Start Download"})).toBeDisabled();
    expect(bridge.runDownload).not.toHaveBeenCalled();
  });
});
