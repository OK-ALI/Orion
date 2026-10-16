import React from "react";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import DownloadModal from "../../../src/renderer/components/DownloadModal";
import MovieOverlays from "../../../src/renderer/features/movies/components/MovieOverlays";
import TVOverlays from "../../../src/renderer/features/tv/components/TVOverlays";
import { storage, STORAGE_KEYS } from "../../../src/renderer/services/settingsStore";

const candidate={id:"candidate",sessionId:"session",sourceId:"vixsrc",kind:"hls",score:100};
function bridge(streams=[candidate]) {
  storage.set(STORAGE_KEYS.DOWNLOAD_PATH,"C:\\Orion Media");
  return window.electron={
    listStreamCandidates:vi.fn(async()=>streams),getDownloaderStatus:vi.fn(async()=>({exists:true})),
    preflightStream:vi.fn(async()=>({ok:true,verified:true,strategy:"hls-proxy"})),
    runDownload:vi.fn(async()=>({ok:true,id:"job"})),beginStreamCapture:vi.fn(),endStreamCapture:vi.fn(),
  };
}
const props={captureSessionId:"session",mediaId:42,mediaName:"Control",mediaType:"movie",onClose:vi.fn()};
async function flush(){await act(async()=>{await Promise.resolve();await Promise.resolve();});}
describe("Mobile-referenced Desktop download product flow",()=>{
  it.each(["movie","tv"])("shows Options → Prepare → Ready for %s without recapture/recheck on navigation",async mediaType=>{
    const native=bridge();render(<DownloadModal {...props} mediaType={mediaType} season={1} episode={1}/>);
    expect(screen.getByLabelText("Download steps")).toHaveTextContent("1OPTIONS2PREPARE3READY");
    expect(screen.getByRole("combobox",{name:"Provider"})).toHaveValue("");
    expect(screen.getByRole("combobox",{name:"Subtitles"})).toHaveValue("auto");
    await flush();
    await waitFor(()=>expect(native.preflightStream).toHaveBeenCalledOnce());
    fireEvent.click(screen.getByRole("button",{name:"Continue"}));
    await screen.findByText("Ready ✓");
    fireEvent.click(screen.getByRole("button",{name:"Back"}));
    fireEvent.change(screen.getByRole("combobox",{name:"Quality"}),{target:{value:"720"}});
    fireEvent.click(screen.getByRole("button",{name:"Continue"}));
    await screen.findByText("Ready ✓");
    expect(native.preflightStream).toHaveBeenCalledOnce();
    expect(native.beginStreamCapture).not.toHaveBeenCalled();
    expect(native.endStreamCapture).not.toHaveBeenCalled();
    expect(native.runDownload).not.toHaveBeenCalled();
    fireEvent.click(await screen.findByRole("button",{name:"Start Download"}));
    await waitFor(()=>expect(native.runDownload).toHaveBeenCalledOnce());
    expect(native.runDownload).toHaveBeenCalledWith(expect.objectContaining({candidateId:"candidate",qualityPreset:"720"}));
    expect(native.preflightStream).toHaveBeenCalledTimes(2);
  });
  it.each([MovieOverlays,TVOverlays])("opens the same modal inside Detail preparation and preserves the mounted flow",async Overlays=>{
    const native=bridge();const prepareDownloadSource=vi.fn();
    const model={item:{id:42},d:{},selectedSeason:1,selectedEp:{episode_number:1},downloadTarget:{season:1,episode:1,sourceId:"vixsrc"},
      showDownload:false,downloadResolutionActive:true,captureSessionId:"session",mediaName:"Control",prepareDownloadSource,closeDownload:vi.fn()};
    const view=render(<Overlays model={model}/>);
    expect(screen.getByRole("dialog")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button",{name:"Continue"}));
    await screen.findByText("Preparing source");
    await flush();expect(native.preflightStream).not.toHaveBeenCalled();
    view.rerender(<Overlays model={{...model,showDownload:true,downloadResolutionActive:false,verifiedDownloadCandidateId:"candidate"}}/>);
    await screen.findByText("Ready ✓");
    expect(prepareDownloadSource).not.toHaveBeenCalled();
    expect(native.beginStreamCapture).not.toHaveBeenCalled();
  });
  it.each([MovieOverlays,TVOverlays])("keeps recovery consent above the mounted flow and retains options after answering",async Overlays=>{
    const native=bridge();const answer=vi.fn();
    const model={item:{id:42},d:{},selectedSeason:1,selectedEp:{episode_number:1},downloadTarget:{season:1,episode:1,sourceId:"vixsrc"},
      showDownload:false,downloadResolutionActive:true,captureSessionId:"session",mediaName:"Control",closeDownload:vi.fn(),
      downloadConsent:{kind:"manual-sources"},answerDownloadConsent:answer};
    const view=render(<Overlays model={model}/>);
    fireEvent.change(screen.getByRole("combobox",{name:"Quality"}),{target:{value:"720"}});
    const dialog=screen.getByRole("dialog"),consent=screen.getByRole("alertdialog");
    expect(dialog.compareDocumentPosition(consent)&Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    fireEvent.click(screen.getByRole("button",{name:"Allow for this download"}));
    expect(answer).toHaveBeenCalledWith(true);
    view.rerender(<Overlays model={{...model,downloadConsent:null}}/>);
    expect(screen.getByRole("dialog")).toBe(dialog);
    expect(screen.getByRole("combobox",{name:"Quality"})).toHaveValue("720");
    expect(native.beginStreamCapture).not.toHaveBeenCalled();expect(native.endStreamCapture).not.toHaveBeenCalled();
    expect(native.runDownload).not.toHaveBeenCalled();
  });
  it("keeps the live Player capture untouched when another provider has no prepared candidate",async()=>{
    const native=bridge();render(<DownloadModal {...props}/>);
    fireEvent.change(screen.getByRole("combobox",{name:"Provider"}),{target:{value:"cinesrc"}});
    fireEvent.click(screen.getByRole("button",{name:"Continue"}));
    await screen.findByText(/Choose a playback source in Player/);
    expect(screen.getByRole("button",{name:"Prepare"})).toBeDisabled();
    expect(native.beginStreamCapture).not.toHaveBeenCalled();expect(native.endStreamCapture).not.toHaveBeenCalled();
    expect(native.runDownload).not.toHaveBeenCalled();
  });
  it.each(["movie","tv"])("truthfully waits for the selected live provider in %s and excludes other providers' captures",async mediaType=>{
    const native=bridge(Array.from({length:4},(_,index)=>({...candidate,id:"vix-"+index})));
    render(<DownloadModal {...props} mediaType={mediaType} season={1} episode={2}/>);
    fireEvent.change(screen.getByRole("combobox",{name:"Provider"}),{target:{value:"vidsrc-ir"}});
    await flush();
    fireEvent.click(screen.getByRole("button",{name:"Continue"}));
    await screen.findByText("Waiting for downloadable video");
    expect(screen.getByRole("status")).toHaveTextContent("Orion has not captured a downloadable video from VidSrc.ir yet.");
    expect(screen.queryByRole("button",{name:/captured source/})).not.toBeInTheDocument();
    expect(screen.getByRole("button",{name:"Prepare"})).toBeDisabled();
    expect(native.preflightStream).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button",{name:"Try again"}));
    await flush();
    expect(native.beginStreamCapture).not.toHaveBeenCalled();expect(native.endStreamCapture).not.toHaveBeenCalled();
    expect(native.runDownload).not.toHaveBeenCalled();
    // A later capture from the selected provider follows the unchanged admission path.
    native.listStreamCandidates.mockResolvedValue([{...candidate,id:"ir",sourceId:"vidsrc-ir"}]);
    fireEvent.click(screen.getByRole("button",{name:"Try again"}));
    await screen.findByRole("button",{name:"Start Download"});
    expect(native.preflightStream).toHaveBeenCalledExactlyOnceWith("ir");
    expect(screen.getByRole("status")).toHaveTextContent("VidSrc.ir");
    expect(native.runDownload).not.toHaveBeenCalled();
  });
  it.each(["movie","tv"])("retains the later verified Detail candidate for %s through capture refresh and manual selection",async mediaType=>{
    const ranked={...candidate,id:"ranked-video-only",score:100,capturedAt:3};
    const verified={...candidate,id:"verified",score:95,capturedAt:2};
    const manual={...candidate,id:"manual",score:90,capturedAt:1};
    const native=bridge([ranked,verified,manual]);let captureListener;
    native.onM3u8Found=vi.fn(handler=>{captureListener=handler;return handler;});native.offM3u8Found=vi.fn();
    native.preflightStream.mockImplementation(async id=>id===ranked.id?{ok:false,verified:false,code:"no_audio"}:{ok:true,verified:true});
    const initial={...props,mediaType,season:1,episode:3,preparing:true,onPrepareSource:vi.fn()};
    const view=render(<DownloadModal {...initial}/>);
    fireEvent.click(screen.getByRole("button",{name:"Continue"}));await flush();
    expect(native.preflightStream).not.toHaveBeenCalled();
    view.rerender(<DownloadModal {...initial} preparing={false} preferredCandidateId="verified"/>);
    await screen.findByRole("button",{name:"Start Download"});
    for(let i=0;i<3;i++){await act(async()=>captureListener({sessionId:"session"}));await flush();}
    expect(native.preflightStream).not.toHaveBeenCalledWith("ranked-video-only");
    expect(screen.getByRole("status")).toHaveTextContent("Ready ✓");
    fireEvent.click(screen.getByRole("button",{name:/Choose captured source/}));
    const select=screen.getAllByRole("combobox").find(element=>element.value==="verified");
    expect(select).toBeTruthy();
    fireEvent.change(select,{target:{value:"manual"}});await flush();
    await act(async()=>captureListener({sessionId:"session"}));await flush();
    expect(select).toHaveValue("manual");
    fireEvent.click(screen.getByRole("button",{name:"Back"}));fireEvent.click(screen.getByRole("button",{name:"Continue"}));
    fireEvent.click(await screen.findByRole("button",{name:"Start Download"}));
    await waitFor(()=>expect(native.runDownload).toHaveBeenCalledOnce());
    expect(native.runDownload).toHaveBeenCalledWith(expect.objectContaining({candidateId:"manual"}));
    expect(native.beginStreamCapture).not.toHaveBeenCalled();expect(native.endStreamCapture).not.toHaveBeenCalled();
    expect(native.onM3u8Found).toHaveBeenCalledOnce();
  });
  it("allows an explicit Detail provider request, never from Back/Continue alone",async()=>{
    bridge([]);const prepare=vi.fn();render(<DownloadModal {...props} onPrepareSource={prepare}/>);
    fireEvent.change(screen.getByRole("combobox",{name:"Provider"}),{target:{value:"vidlink"}});
    fireEvent.click(screen.getByRole("button",{name:"Continue"}));
    expect(prepare).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button",{name:"Prepare"}));
    expect(prepare).toHaveBeenCalledWith("vidlink");
    fireEvent.click(screen.getByRole("button",{name:"Back"}));
    fireEvent.click(screen.getByRole("button",{name:"Continue"}));
    expect(prepare).toHaveBeenCalledOnce();
  });
  it.each(["movie","tv"])("reflects the existing Detail recovery provider for %s without restarting preparation",async mediaType=>{
    const native=bridge([]),prepare=vi.fn();
    const initial={...props,mediaType,season:1,episode:1,onPrepareSource:prepare,preparationSourceId:"vixsrc"};
    const view=render(<DownloadModal {...initial}/>);
    fireEvent.change(screen.getByRole("combobox",{name:"Provider"}),{target:{value:"vidlink"}});
    fireEvent.click(screen.getByRole("button",{name:"Continue"}));
    fireEvent.click(screen.getByRole("button",{name:"Prepare"}));
    expect(prepare).toHaveBeenCalledWith("vidlink");
    view.rerender(<DownloadModal {...initial} preparing preparationSourceId="vidlink" captureSessionId="vidlink-session"/>);
    await flush();
    view.rerender(<DownloadModal {...initial} preparing preparationSourceId="vixsrc" captureSessionId="recovered-session"/>);
    await flush();
    expect(native.preflightStream).not.toHaveBeenCalled();
    native.listStreamCandidates.mockResolvedValue([{...candidate,id:"recovered",sessionId:"recovered-session"}]);
    view.rerender(<DownloadModal {...initial} preparationSourceId="vixsrc" captureSessionId="recovered-session" preferredCandidateId="recovered"/>);
    await screen.findByRole("button",{name:"Start Download"});
    expect(screen.getByRole("status")).toHaveTextContent("VidLink could not be prepared. Orion recovered with VixSrc.");
    expect(native.preflightStream).toHaveBeenCalledExactlyOnceWith("recovered");
    fireEvent.click(screen.getByRole("button",{name:"Back"}));
    fireEvent.click(screen.getByRole("button",{name:"Continue"}));
    await screen.findByRole("button",{name:"Start Download"});
    expect(prepare).toHaveBeenCalledOnce();
    expect(native.beginStreamCapture).not.toHaveBeenCalled();
    expect(native.runDownload).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button",{name:"Start Download"}));
    await waitFor(()=>expect(native.runDownload).toHaveBeenCalledOnce());
    expect(native.runDownload).toHaveBeenCalledWith(expect.objectContaining({candidateId:"recovered"}));
  });
  it("does not mistake an initial prepared provider for recovery from a new explicit choice",async()=>{
    const native=bridge(),prepare=vi.fn();
    render(<DownloadModal {...props} preparationSourceId="vixsrc" onPrepareSource={prepare}/>);
    await flush();
    fireEvent.change(screen.getByRole("combobox",{name:"Provider"}),{target:{value:"vidlink"}});
    fireEvent.click(screen.getByRole("button",{name:"Continue"}));
    expect(screen.queryByRole("button",{name:"Start Download"})).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button",{name:"Prepare"}));
    await flush();
    expect(prepare).toHaveBeenCalledWith("vidlink");
    expect(screen.queryByText(/Orion recovered/)).not.toBeInTheDocument();
    expect(native.runDownload).not.toHaveBeenCalled();
  });
  it("blocks final task creation until exact native verified=true and valid episode/destination",async()=>{
    const native=bridge();native.preflightStream.mockResolvedValue({ok:true,verified:false});
    render(<DownloadModal {...props}/>);fireEvent.click(screen.getByRole("button",{name:"Continue"}));
    await screen.findByText("Not available");expect(native.runDownload).not.toHaveBeenCalled();
    expect(screen.queryByRole("button",{name:"Start Download"})).not.toBeInTheDocument();
  });
  it("cancels at Options without creating a task",async()=>{
    const native=bridge();const close=vi.fn();render(<DownloadModal {...props} onClose={close}/>);
    fireEvent.click(screen.getByRole("button",{name:"Cancel"}));
    expect(close).toHaveBeenCalledOnce();expect(native.runDownload).not.toHaveBeenCalled();
  });
  it("deduplicates rapid final confirmation and recovers safely from bridge rejection",async()=>{
    const native=bridge();let reject;native.runDownload.mockImplementation(()=>new Promise((_,r)=>{reject=r;}));
    render(<DownloadModal {...props}/>);fireEvent.click(screen.getByRole("button",{name:"Continue"}));
    const button=await screen.findByRole("button",{name:"Start Download"});
    fireEvent.click(button);fireEvent.click(button);
    await waitFor(()=>expect(native.runDownload).toHaveBeenCalledOnce());
    await act(async()=>reject(Error("private request material")));
    await screen.findByText("Orion could not start this download. Try again.");
    expect(screen.queryByText(/private request material/)).not.toBeInTheDocument();
    expect(screen.getByRole("button",{name:"Start Download"})).toBeEnabled();
  });
  it("uses registry download choices and rejects unknown candidate source IDs",async()=>{
    const native=bridge([{...candidate,sourceId:"unknown"}]);render(<DownloadModal {...props}/>);
    const provider=screen.getByRole("combobox",{name:"Provider"});
    expect(provider).not.toHaveTextContent("111Movie");expect(provider).not.toHaveTextContent("VidNest");
    expect(provider).toHaveTextContent("VidLink");expect(provider).toHaveTextContent("CineSrc");
    await flush();expect(native.preflightStream).not.toHaveBeenCalled();
  });

  it.each(["movie", "tv"])("prefers the verified master from the same live %s capture without recapture or repeated navigation checks", async mediaType => {
    const video = {...candidate,id:"video-child",capturedAt:3};
    const audio = {...candidate,id:"audio-child",capturedAt:2};
    const master = {...candidate,id:"verified-master",capturedAt:1};
    const foreign = {...candidate,id:"other-provider",sourceId:"cinesrc",capturedAt:0};
    const native = bridge([video,audio,master,foreign]);let listener;
    native.onM3u8Found = vi.fn(handler => {listener=handler;return handler;});
    native.preflightStream.mockImplementation(async id => id===video.id ? {ok:false,verified:false,code:"no_audio"}
      : {ok:true,verified:true,isMaster:id===master.id});
    render(<DownloadModal {...props} mediaType={mediaType} season={1} episode={4}/>);
    fireEvent.click(screen.getByRole("button",{name:"Continue"}));
    await screen.findByRole("button",{name:"Start Download"});
    expect(native.preflightStream.mock.calls.map(([id])=>id)).toEqual([video.id,audio.id,master.id]);
    for(let i=0;i<3;i++) { await act(async()=>listener({sessionId:"session"})); await flush(); }
    fireEvent.click(screen.getByRole("button",{name:"Back"}));
    fireEvent.click(screen.getByRole("button",{name:"Continue"}));
    await screen.findByRole("button",{name:"Start Download"});
    expect(native.preflightStream).toHaveBeenCalledTimes(3);
    fireEvent.click(screen.getByRole("button",{name:"Start Download"}));await flush();
    expect(native.runDownload).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({candidateId:master.id,captureSessionId:"session"}));
    expect(native.beginStreamCapture).not.toHaveBeenCalled();expect(native.endStreamCapture).not.toHaveBeenCalled();
  });
  it("preserves a manual live capture instead of replacing it with a verified master", async()=>{
    const first={...candidate,id:"first",capturedAt:3},manual={...candidate,id:"manual",capturedAt:2},master={...candidate,id:"master",capturedAt:1};
    const native=bridge([first,manual,master]);let resolveFirst;
    native.preflightStream.mockImplementation(id=>id===first.id?new Promise(resolve=>{resolveFirst=resolve;}):Promise.resolve({ok:true,verified:true,isMaster:false}));
    render(<DownloadModal {...props}/>);await flush();
    fireEvent.click(screen.getByRole("button",{name:"Continue"}));
    fireEvent.click(screen.getByRole("button",{name:/Choose captured source/}));
    const captured=screen.getAllByRole("combobox").find(select=>[...select.options].some(option=>option.value===manual.id));
    fireEvent.change(captured,{target:{value:manual.id}});
    await act(async()=>resolveFirst({ok:false,verified:false,code:"no_audio"}));
    await screen.findByRole("button",{name:"Start Download"});
    fireEvent.click(screen.getByRole("button",{name:"Start Download"}));await flush();
    expect(native.runDownload).toHaveBeenCalledWith(expect.objectContaining({candidateId:manual.id}));
    expect(native.preflightStream).not.toHaveBeenCalledWith(master.id);
  });
  it("bounds live master lookup and leaves a fully rejected capture unavailable", async()=>{
    const captures=Array.from({length:8},(_,index)=>({...candidate,id:"video-"+index,capturedAt:8-index}));
    const native=bridge(captures);native.preflightStream.mockResolvedValue({ok:false,verified:false,code:"no_audio"});
    render(<DownloadModal {...props}/>);fireEvent.click(screen.getByRole("button",{name:"Continue"}));
    await screen.findByText("Not available");
    expect(native.preflightStream).toHaveBeenCalledTimes(5);
    expect(native.runDownload).not.toHaveBeenCalled();expect(native.beginStreamCapture).not.toHaveBeenCalled();
  });
});
