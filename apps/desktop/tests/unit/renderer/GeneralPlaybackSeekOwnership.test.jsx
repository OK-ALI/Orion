import { act, cleanup, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useTVWebview } from '../../../src/renderer/features/tv/hooks/useTVWebview';
import { useMovieWebview } from '../../../src/renderer/features/movies/hooks/useMovieWebview';
import { getNextHealthyNonAsyncSource, sourceProgressViaFrames } from '../../../src/renderer/services/tmdb';
import { sourceProgressViaFrames as sharedProgressViaFrames } from '@orion/shared/sources';

vi.mock('../../../src/renderer/services/tmdb', async importOriginal => ({
  ...await importOriginal(), getNextHealthyNonAsyncSource: vi.fn(() => 'vixsrc'),
}));

const ref = current => ({ current });
function context(type, source = 'vidsrc-ir') {
  const webview = document.createElement('webview');
  webview.getWebContentsId = () => 42;
  webview.executeJavaScript = vi.fn(async () => null);
  webview.insertCSS = vi.fn(async () => undefined);
  document.body.appendChild(webview);
  const value = {
    playing:true, playerSource:source, selectedSeason:1,
    selectedEp:{id:62090,episode_number:6,name:'Episode six'},
    item:{id:1396},d:{id:1396,name:'Breaking Bad'},downloadsByEpisodeKey:new Map(),
    isAnime:false,isAsync:false,downloadResolutionActive:false,introSkipMode:'off',
    progressViaFrames:sourceProgressViaFrames(source),progressKey:'movie_1396',
    watchedThreshold:90,dubMode:false,loading:false,isWatched:false,
    webviewLoading:false,voiceBoost:false,skipPrompt:null,skipTimings:null,
    webviewRef:ref(webview),playerWrapRef:ref(null),lastKnownTimeRef:ref(0),durationRef:ref(0),
    failoverTimeoutRef:ref(null),playbackIntentRef:ref(null),initialSeekDoneRef:ref(true),
    autoMarkedRef:ref(false),autoplayDoneRef:ref(false),localCountdownStartedRef:ref(false),
    pipWebContentsIdRef:ref(null),pipUrlRef:ref(null),seekBackCooldownRef:ref(0),
    resolvedPlayerUrlRef:ref(null),resolvingUrlRef:ref(false),switchingToMiniPlayerRef:ref(false),
    saveProgressRef:ref(vi.fn()),onMarkWatchedRef:ref(vi.fn()),resetAutoplayRef:ref(vi.fn()),
    setCountdownStartedRef:ref(vi.fn()),triggerAutoplayRef:ref(vi.fn()),onHistory:vi.fn(),
    onPlay:vi.fn(),saveProgress:vi.fn(),
  };
  for(const name of ['setWebviewLoading','setShowFailoverPrompt','setPlayerSource','setPlaying',
    'setResolveError','setResolvedPlayerUrl','setResolvingUrl','setSelectedEp','setShowResumePrompt',
    'setSkipPrompt','setSkipTimings','setInterceptedSubs','setM3u8Url','setPipOpen','setPlayerFullscreen','setResumeTime']) value[name]=vi.fn();
  const useHook=type==='tv'?useTVWebview:useMovieWebview;
  return {value,useHook};
}
const advance=ms=>act(async()=>{await vi.advanceTimersByTimeAsync(ms);});
function event(view,time){
  const message=new Event('ipc-message');
  Object.assign(message,{channel:'orion-player-event',args:[{event:'timeupdate',currentTime:time,duration:3500,paused:false,capturedAt:Date.now()}]});
  act(()=>view.dispatchEvent(message));
}
beforeEach(()=>{
  vi.useFakeTimers();vi.clearAllMocks();localStorage.clear();
  window.electron={recordCinemaSourceHealth:vi.fn(async()=>({})),listCinemaSourceHealth:vi.fn(async()=>[]),
    queryVideoProgress:vi.fn(async()=>null),controlVideo:vi.fn(async()=>({ok:true}))};
});
afterEach(()=>{cleanup();document.querySelectorAll('webview').forEach(view=>view.remove());vi.clearAllTimers();vi.useRealTimers();});


function clock() {
  let anchor = Date.now();
  window.electron.queryVideoProgress.mockImplementation(async () => ({
    currentTime:(Date.now()-anchor)/1000,duration:3500,paused:false,recentUserSeek:false,lastUserSeekTo:null,lastPlaybackGestureAt:0,
  }));
  window.electron.controlVideo.mockImplementation(async (_id,action) => {
    anchor=Date.now()-Number(action.split(':')[1])*1000;
    return {ok:true};
  });
  return seconds => {anchor=Date.now()-seconds*1000;};
}
function seekContext(type) {
  const result=context(type);result.value.playbackIntentRef.current={type:'start-from-zero',position:0};
  result.value.initialSeekDoneRef.current=false;return result;
}
describe('General playback seek operation ownership',()=>{
  it('TV starts only one intent operation while its twelve-second stabilization is pending',async()=>{
    clock();const {value,useHook}=seekContext('tv');renderHook(()=>useHook(value));
    await advance(19000);
    expect(window.electron.controlVideo).toHaveBeenCalledExactlyOnceWith(42,'intentSeek:0');
    await advance(3000);expect(value.initialSeekDoneRef.current).toBe(true);
  });
  it('TV leaves a subsequent manual seek in place after that single intent completes',async()=>{
    const seek=clock(),{value,useHook}=seekContext('tv');renderHook(()=>useHook(value));
    await advance(22000);const before=window.electron.controlVideo.mock.calls.length;
    seek(120);await advance(6000);
    expect(window.electron.controlVideo).toHaveBeenCalledTimes(before);
    expect(value.lastKnownTimeRef.current).toBeGreaterThan(120);
  });
  it.each(['tv','movie'])('%s cancels old intent work after a provider switch',async type=>{
    const seek=clock(),{value,useHook}=seekContext(type);
    if(type==='movie')seek(10);
    const hook=renderHook(props=>useHook(props),{initialProps:value});
    if(type==='movie')act(()=>value.webviewRef.current.dispatchEvent(new Event('did-finish-load')));
    await advance(type==='tv'?9000:400);
    expect(window.electron.controlVideo).toHaveBeenCalledTimes(1);
    value.playbackIntentRef.current={type:'fresh',position:0};value.initialSeekDoneRef.current=false;
    hook.rerender({...value,playerSource:'vidlink'});seek(900);
    await advance(800);
    expect(window.electron.controlVideo).toHaveBeenCalledTimes(1);
    expect(value.initialSeekDoneRef.current).toBe(false);
  });
  it('a cancelled intent cannot seek after its pending progress query resolves',async()=>{
    const {seekWebviewToPosition}=await import('../../../src/renderer/features/player/services/webviewLifecycle');
    const {value}=seekContext('movie');let current=true,resolve;
    window.electron.queryVideoProgress.mockImplementation(()=>new Promise(done=>{resolve=done;}));
    const pending=seekWebviewToPosition(value.webviewRef.current,0,{attempts:1,isCurrent:()=>current});
    current=false;resolve({currentTime:900,duration:3500,paused:false});
    await expect(pending).resolves.toBe(false);
    expect(window.electron.controlVideo).not.toHaveBeenCalled();
  });
  it('TV discards a progress response received after its source effect was replaced',async()=>{
    const {value,useHook}=context('tv');value.playbackIntentRef.current={type:'fresh',position:0};let resolve;
    window.electron.queryVideoProgress.mockImplementation(()=>new Promise(done=>{resolve=done;}));
    const hook=renderHook(props=>useHook(props),{initialProps:value});await advance(8000);
    hook.rerender({...value,playerSource:'vidlink'});
    await act(async()=>{resolve({currentTime:90,duration:3500,paused:false});});
    expect(value.saveProgressRef.current).not.toHaveBeenCalled();
    expect(value.lastKnownTimeRef.current).toBe(0);
  });
  it('normal explicit Start Over still corrects a provider-restored position',async()=>{
    const {seekWebviewToPosition}=await import('../../../src/renderer/features/player/services/webviewLifecycle');
    const seek=clock(),{value}=seekContext('movie');seek(900);
    const pending=seekWebviewToPosition(value.webviewRef.current,0);
    await advance(12500);await expect(pending).resolves.toBe(true);
    expect(window.electron.controlVideo).toHaveBeenCalledExactlyOnceWith(42,'intentSeek:0');
  });
});
