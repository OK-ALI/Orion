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
afterEach(()=>{cleanup();document.querySelectorAll('webview').forEach(view=>view.remove());vi.useRealTimers();});


describe('General provider startup budget',()=>{
  it.each(['tv','movie'])('%s permits VidSrc.ir progress arriving after twenty seconds',async(type)=>{
    const began=Date.now();let time=0;
    window.electron.queryVideoProgress.mockImplementation(async()=>Date.now()-began<20000?null:{currentTime:time+=5,duration:3500,paused:false});
    const {value,useHook}=context(type,'vidsrc-ir');renderHook(()=>useHook(value));
    await advance(19000);expect(value.setPlayerSource).not.toHaveBeenCalled();
    await advance(15000);
    expect(window.electron.recordCinemaSourceHealth).toHaveBeenCalledWith(expect.objectContaining({sourceId:'vidsrc-ir',state:'ready'}));
    expect(value.setPlayerSource).not.toHaveBeenCalled();expect(window.electron.controlVideo).not.toHaveBeenCalled();
  });
  it.each(['tv','movie'])('%s still recovers from a silent VidSrc.ir at thirty seconds',async(type)=>{
    const {value,useHook}=context(type,'vidsrc-ir');renderHook(()=>useHook(value));
    await advance(29999);expect(value.setPlayerSource).not.toHaveBeenCalled();
    await advance(1);expect(value.setPlayerSource).toHaveBeenCalledExactlyOnceWith('vixsrc');
    expect(value.playbackIntentRef.current.position).toBe(0);
  });
  it.each([['tv',15000],['movie',16000]])('%s preserves the default VidLink recovery deadline',async(type,deadline)=>{
    const {value,useHook}=context(type,'vidlink');renderHook(()=>useHook(value));
    await advance(deadline-1);expect(value.setPlayerSource).not.toHaveBeenCalled();
    await advance(1);expect(value.setPlayerSource).toHaveBeenCalledExactlyOnceWith('vixsrc');
  });
});
