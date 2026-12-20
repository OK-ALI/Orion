import {settlePlaybackStateWithin} from '../../player/services/playbackSession';
export const ANIME_HANDOFF_NOT_READY='This source is not ready to move to the mini-player. Try again when playback starts.';
import {getReadyWebContentsId} from '../../player/services/webviewLifecycle';
export function isAniEmbedHandoff(url,state){
  try{const u=new URL(url);return u.origin==='https://aniembed.se'&&/^\/e\/\d+\/\d+$/.test(u.pathname)&&Number(state?.currentTime)>0&&Number(state?.duration)>0;}catch{return false;}
}
export async function captureAnimeHandoff(url,view,electron){
  const id=getReadyWebContentsId(view);if(!id)return null;
  let state;try{state=await settlePlaybackStateWithin(electron?.queryVideoProgress?.(id),1500);}catch{return null;}
  if(!view.isConnected||!state||!Number.isFinite(state.duration)||!(state.duration>0)||getReadyWebContentsId(view)!==id||view.getAttribute('src')!==url)return null;
  let target;try{target=new URL(url);}catch{return null;}if(target.origin!=='https://aniembed.se'||!/^\/e\/\d+\/\d+$/.test(target.pathname))return null;
  const playbackState={currentTime:Math.max(0,Number(state.currentTime)||0),duration:state.duration,paused:Boolean(state.paused),muted:Boolean(state.muted),volume:Math.max(0,Math.min(1,Number(state.volume??1)))};
  target.searchParams.set('t',String(Math.floor(playbackState.currentTime)));
  target.searchParams.set('autoplay',playbackState.paused?'0':'1');
  return {url:target.href,playbackState};
}
