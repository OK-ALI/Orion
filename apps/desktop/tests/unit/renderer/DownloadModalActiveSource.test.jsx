import React from "react";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import MovieOverlays from "../../../src/renderer/features/movies/components/MovieOverlays";
import TVOverlays from "../../../src/renderer/features/tv/components/TVOverlays";
import { storage, STORAGE_KEYS } from "../../../src/renderer/services/settingsStore";

describe("live download provider context after Player recovery",()=>{
  it.each([MovieOverlays,TVOverlays])("explains a different provider choice using current Player state without switching or recapturing",async Overlays=>{
    storage.set(STORAGE_KEYS.DOWNLOAD_PATH,"C:\\Orion Media");
    const candidate={id:"vix",sessionId:"first",sourceId:"vixsrc",kind:"hls",score:100};
    const recovered={...candidate,id:"link",sessionId:"next",sourceId:"vidlink"};
    const native=window.electron={
      listStreamCandidates:vi.fn(async({sessionId})=>sessionId==="next"?[recovered]:[candidate]),
      getDownloaderStatus:vi.fn(async()=>({exists:true})),
      preflightStream:vi.fn(async()=>({ok:true,verified:true})),
      beginStreamCapture:vi.fn(),endStreamCapture:vi.fn(),runDownload:vi.fn(),
    };
    const model={item:{id:42},d:{},selectedSeason:1,selectedEp:{episode_number:1},
      showDownload:true,playerSource:"vixsrc",captureSessionId:"first",mediaName:"Control",closeDownload:vi.fn()};
    const view=render(<Overlays model={model}/>),dialog=screen.getByRole("dialog");
    expect(screen.getByLabelText("Current playback source")).toHaveTextContent("Playing on VixSrc");
    fireEvent.change(screen.getByRole("combobox",{name:"Provider"}),{target:{value:"vidsrc-ir"}});
    fireEvent.click(screen.getByRole("button",{name:"Continue"}));
    await screen.findByText("Playing on VixSrc. Choose VidSrc.ir in Player first, then reopen Download.");
    expect(screen.getByRole("button",{name:"Prepare"})).toBeDisabled();
    view.rerender(<Overlays model={{...model,playerSource:"vidlink",captureSessionId:"next"}}/>);
    await screen.findByText("Playing on VidLink. Choose VidSrc.ir in Player first, then reopen Download.");
    expect(screen.getByRole("dialog")).toBe(dialog);
    expect(native.preflightStream).not.toHaveBeenCalled();
    expect(native.beginStreamCapture).not.toHaveBeenCalled();
    expect(native.endStreamCapture).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button",{name:"Back"}));
    fireEvent.change(screen.getByRole("combobox",{name:"Provider"}),{target:{value:""}});
    fireEvent.click(screen.getByRole("button",{name:"Continue"}));
    await screen.findByRole("button",{name:"Start Download"});
    expect(screen.getByRole("status")).toHaveTextContent("VidLink");
    expect(native.preflightStream).toHaveBeenCalledExactlyOnceWith("link");
    expect(native.runDownload).not.toHaveBeenCalled();
  });
});
