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

describe('General providers retain playback when event telemetry is absent',()=>{
  it.each([['tv','vidsrc-ir'],['movie','vidsrc-ir'],['tv','vidlink']])('%s %s observes framed video without false startup recovery',async(type,source)=>{
    let time=0;
    window.electron.queryVideoProgress.mockImplementation(async()=>({currentTime:time+=5,duration:3500,paused:false}));
    const {value,useHook}=context(type,source);
    renderHook(()=>useHook(value));
    await advance(19000);
    expect(window.electron.queryVideoProgress).toHaveBeenCalledWith(42);
    expect(value.lastKnownTimeRef.current).toBeGreaterThan(10);
    expect(window.electron.recordCinemaSourceHealth).toHaveBeenCalledWith(expect.objectContaining({sourceId:source,state:'ready'}));
    expect(getNextHealthyNonAsyncSource).not.toHaveBeenCalled();
    expect(value.setPlayerSource).not.toHaveBeenCalled();
    expect(window.electron.controlVideo).not.toHaveBeenCalled();
  });
  it('keeps fresh sanitized provider events ahead of frame polling',async()=>{
    const {value,useHook}=context('tv');renderHook(()=>useHook(value));
    await advance(5000);event(value.webviewRef.current,5);
    await advance(1000);event(value.webviewRef.current,6);
    await advance(1000);event(value.webviewRef.current,7);
    await advance(7000);
    expect(window.electron.queryVideoProgress).not.toHaveBeenCalled();
    expect(value.setPlayerSource).not.toHaveBeenCalled();
  });
  it('still recovers at the existing deadline when neither events nor framed video exist',async()=>{
    const {value,useHook}=context('tv','vidlink');renderHook(()=>useHook(value));
    await advance(14999);expect(value.setPlayerSource).not.toHaveBeenCalled();
    await advance(1);expect(value.setPlayerSource).toHaveBeenCalledExactlyOnceWith('vixsrc');
    expect(value.playbackIntentRef.current.position).toBe(0);
  });
  it.each(['anilink','aniembed','allmanga','videasy','unknown-source'])('preserves the shared %s accessor outside Desktop General providers',source=>{
    expect(sourceProgressViaFrames(source)).toBe(sharedProgressViaFrames(source));
  });
});
