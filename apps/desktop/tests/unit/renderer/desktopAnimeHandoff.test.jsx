import React,{useRef} from 'react';
import {act,fireEvent,render,renderHook} from '@testing-library/react';
import {afterEach,describe,it,expect,vi} from 'vitest';
import {captureAnimeHandoff,isAniEmbedHandoff} from '../../../src/renderer/features/anime/services/animeHandoff';
import MiniPlayer from '../../../src/renderer/components/MiniPlayer';
const url='https://aniembed.se/e/20/1?lang=dub&autoplay=1&t=0',snapshot={currentTime:65.5,duration:1400,paused:false,muted:false,volume:.8};
afterEach(()=>vi.useRealTimers());
describe('Verified AniEmbed handoff',()=>{
 it.each([false,true])('captures actual owned media state, identity, variant and paused=%s without unwanted autoplay',async paused=>{const v=document.createElement('webview');v.setAttribute('src',url);v.getWebContentsId=()=>42;document.body.append(v);try{const value=await captureAnimeHandoff(url,v,{queryVideoProgress:async()=>({...snapshot,paused})});expect(value.playbackState).toEqual({...snapshot,paused});const u=new URL(value.url);expect(u.pathname).toBe('/e/20/1');expect(u.searchParams.get('lang')).toBe('dub');expect(u.searchParams.get('t')).toBe('65');expect(u.searchParams.get('autoplay')).toBe(paused?'0':'1');}finally{v.remove();}});
 it('rejects stale or detached execution owners instead of moving the wrong title',async()=>{const v=document.createElement('webview');v.setAttribute('src',url);v.getWebContentsId=()=>42;document.body.append(v);let done;const pending=captureAnimeHandoff(url,v,{queryVideoProgress:()=>new Promise(r=>done=r)});v.setAttribute('src','about:blank');done(snapshot);expect(await pending).toBeNull();v.setAttribute('src',url);v.remove();expect(await captureAnimeHandoff(url,v,{queryVideoProgress:async()=>snapshot})).toBeNull();});
 for(const mode of ['playing','paused','command','gesture','replacement'])it('waits for actual metadata and protects '+mode+' intent',async()=>{
  vi.useFakeTimers();window.matchMedia=vi.fn(()=>({matches:false}));let state=null;window.electron={queryVideoProgress:vi.fn(async()=>state),setVideoState:vi.fn(async()=>({ok:true})),controlVideo:vi.fn(async()=>({ok:true}))};const onReady=vi.fn();const initial={...snapshot,paused:mode==='paused'};
  const props={url,initialState:initial,remoteOwnerId:'owner',onReady};const view=render(<MiniPlayer {...props}/>);const webview=view.container.querySelector('webview');webview.getWebContentsId=()=>42;webview.insertCSS=vi.fn(async()=>null);fireEvent(webview,new Event('dom-ready'));
  await act(async()=>{await vi.advanceTimersByTimeAsync(2500);});expect(window.electron.setVideoState).not.toHaveBeenCalled();
  if(mode==='command')await act(async()=>onReady.mock.calls.at(-1)[0].controlPlayback('pause'));
  if(mode==='replacement')view.rerender(<MiniPlayer {...props} url="https://player.test/embed"/>);
  state={currentTime:65,duration:1400,readyState:4,paused:true,lastPlaybackGestureAt:mode==='gesture'?Date.now()+1:0};
  await act(async()=>{await vi.advanceTimersByTimeAsync(1500);});
  if(['command','gesture','replacement'].includes(mode))expect(window.electron.setVideoState).not.toHaveBeenCalled();else{expect(window.electron.setVideoState).toHaveBeenCalledTimes(1);expect(window.electron.setVideoState).toHaveBeenCalledWith(42,expect.objectContaining({currentTime:65.5,paused:mode==='paused'}));}
  view.unmount();
 });
 it('never opts General or local media into the Anime readiness repair',()=>{for(const u of ['https://player.test/embed','orion-media://file/movie','https://aniembed.se.evil/e/20/1'])expect(isAniEmbedHandoff(u,snapshot)).toBe(false);expect(isAniEmbedHandoff(url,{...snapshot,currentTime:0})).toBe(false);});
});
