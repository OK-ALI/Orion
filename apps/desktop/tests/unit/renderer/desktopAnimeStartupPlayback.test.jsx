import { act, renderHook } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { useAnimeStartupPlayback } from '../../../src/renderer/features/anime/hooks/useAnimeStartupPlayback';
afterEach(()=>vi.useRealTimers());
const make = (extra={}) => ({anime:{active:true,state:'verified',url:'https://aniembed.se/e/20/1?lang=dub&t=98'},sourceId:'aniembed',playing:true,webviewRef:{current:{isConnected:true,getWebContentsId:()=>42}},playbackIntentRef:{current:{type:'resume',position:98}},...extra});
describe('AniEmbed explicit Resume startup handoff (mocked native controls)',()=>{
  it('waits for real metadata and restored position, starts once and leaves later pauses alone',async()=>{
    vi.useFakeTimers();window.electron={queryVideoProgress:vi.fn().mockResolvedValueOnce(null).mockResolvedValueOnce({duration:1400,currentTime:0,paused:true,readyState:1}).mockResolvedValue({duration:1400,currentTime:98,paused:true,readyState:1}),controlVideo:vi.fn().mockResolvedValue({ok:true})};
    const view=renderHook(useAnimeStartupPlayback,{initialProps:make()});
    await act(async()=>vi.advanceTimersByTimeAsync(1000));expect(window.electron.controlVideo).not.toHaveBeenCalled();
    await act(async()=>vi.advanceTimersByTimeAsync(1000));expect(window.electron.controlVideo).toHaveBeenCalledExactlyOnceWith(42,'play');
    await act(async()=>vi.advanceTimersByTimeAsync(20000));expect(window.electron.controlVideo).toHaveBeenCalledTimes(1);view.unmount();
  });
  it.each(['vixsrc','anilink'])('does not query or control %s',sourceId=>{
    window.electron={queryVideoProgress:vi.fn(),controlVideo:vi.fn()};const view=renderHook(useAnimeStartupPlayback,{initialProps:make({sourceId})});expect(window.electron.queryVideoProgress).not.toHaveBeenCalled();view.unmount();
  });
  it('cancels an old frame after navigation and respects a playback gesture',async()=>{
    vi.useFakeTimers();vi.setSystemTime(new Date('2026-10-16T12:00:00Z'));
    let done;window.electron={queryVideoProgress:vi.fn(()=>new Promise(resolve=>{done=resolve;})),controlVideo:vi.fn()};const view=renderHook(useAnimeStartupPlayback,{initialProps:make()});view.unmount();
    await act(async()=>done({duration:1400,currentTime:98,paused:true,readyState:4}));expect(window.electron.controlVideo).not.toHaveBeenCalled();
    window.electron.queryVideoProgress.mockResolvedValue({duration:1400,currentTime:98,paused:true,readyState:4,lastPlaybackGestureAt:Date.now()+1});
    const next=renderHook(useAnimeStartupPlayback,{initialProps:make()});await act(async()=>{});expect(window.electron.controlVideo).not.toHaveBeenCalled();next.unmount();
  });
});
