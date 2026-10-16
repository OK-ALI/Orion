import { act, renderHook, waitFor } from '@testing-library/react';
import { useState, useRef } from 'react';
import { describe, it, expect, vi } from 'vitest';
const resolve=vi.hoisted(()=>vi.fn());
vi.mock('../../../src/renderer/features/anime/services/animeIdentityRequest',()=>({resolveDesktopAnimeIdentity:resolve}));
import { useDesktopAnime } from '../../../src/renderer/features/anime/hooks/useDesktopAnime';
const detail={id:543,name:'Anime'};
function Harness(props){
  const [sourceId,setSourceId]=useState('vixsrc'),[variant,setVariant]=useState('sub');
  const affinitySourceRef=useRef(sourceId),playbackIntentRef=useRef({type:'resume',position:60}),lastKnownTimeRef=useRef(90),initialSeekDoneRef=useRef(false);
  const anime=useDesktopAnime({item:{id:543},detail,type:'tv',isAnime:true,sourceId,setSourceId,variant,setVariant,season:1,playing:true,apiKey:'fixture',
    episode:props.episode,affinitySourceRef,playbackIntentRef,lastKnownTimeRef,initialSeekDoneRef});
  return {anime,sourceId,variant,selectSource:id=>{anime.choose(id);setSourceId(id);}};
}
describe('Desktop Anime asynchronous ownership (mocked lookup)',()=>{
  it('reuses verified catalog proof across Anime sources, renews the frame owner and rechecks after a General escape',async()=>{
    resolve.mockClear().mockResolvedValue({state:'verified',tmdbId:'543',anilistId:123,season:1,episode:1});
    const view=renderHook(Harness,{initialProps:{episode:1}});await waitFor(()=>expect(view.result.current.anime.state).toBe('verified'));
    expect(resolve).toHaveBeenCalledTimes(1);const initialSignal=resolve.mock.calls[0][0].signal;
    act(()=>view.result.current.selectSource('anilink'));await waitFor(()=>expect(view.result.current.sourceId).toBe('anilink'));
    const first=new URL(view.result.current.anime.url);expect(first.protocol).toBe('orion-media:');expect(first.searchParams.get('src')).toContain('/watch/123/1?');
    expect(resolve).toHaveBeenCalledTimes(1);expect(initialSignal.aborted).toBe(false);
    act(()=>view.result.current.selectSource('aniembed'));expect(view.result.current.anime.url).toContain('/e/123/1?');
    act(()=>view.result.current.selectSource('anilink'));const second=new URL(view.result.current.anime.url);expect(second.searchParams.get('session')).not.toBe(first.searchParams.get('session'));expect(resolve).toHaveBeenCalledTimes(1);
    act(()=>view.result.current.selectSource('vixsrc'));expect(view.result.current.anime.active).toBe(false);expect(initialSignal.aborted).toBe(true);
    act(()=>view.result.current.selectSource('aniembed'));await waitFor(()=>expect(resolve).toHaveBeenCalledTimes(2));view.unmount();
  });

  it('holds playback pending, cancels stale mappings and owns the Sub/Dub reload',async()=>{
    const calls=[];resolve.mockImplementation(input=>new Promise(done=>calls.push({input,done})));
    const view=renderHook(Harness,{initialProps:{episode:1}});
    await waitFor(()=>expect(calls.length).toBe(1));
    expect(view.result.current.sourceId).toBe('aniembed');expect(view.result.current.anime.url).toBe('about:blank');
    view.rerender({episode:2});await waitFor(()=>expect(calls.length).toBe(2));
    expect(calls[0].input.signal.aborted).toBe(true);
    await act(async()=>calls[0].done({state:'verified',tmdbId:'543',anilistId:123,season:1,episode:1}));
    expect(view.result.current.anime.url).toBe('about:blank');
    await act(async()=>calls[1].done({state:'verified',tmdbId:'543',anilistId:123,season:1,episode:2}));
    expect(view.result.current.anime.url).toContain('/e/123/2?');
    act(()=>view.result.current.anime.changeVariant('dub'));await waitFor(()=>expect(calls.length).toBe(3));
    expect(view.result.current.anime.url).toBe('about:blank');
    await act(async()=>calls[2].done({state:'verified',tmdbId:'543',anilistId:123,season:1,episode:2}));
    expect(new URL(view.result.current.anime.url).searchParams.get('lang')).toBe('dub');
    expect(new URL(view.result.current.anime.url).searchParams.get('t')).toBe('90');
    view.unmount();expect(calls[2].input.signal.aborted).toBe(true);
  });
});
