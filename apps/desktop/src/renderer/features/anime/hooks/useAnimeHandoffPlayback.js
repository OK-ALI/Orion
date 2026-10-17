import {useEffect} from 'react';
import {getReadyWebContentsId} from '../../player/services/webviewLifecycle';
import {isAniEmbedHandoff} from '../services/animeHandoff';
// A verified Anime handoff restores through the existing native controls once media is ready.
export function useAnimeHandoffPlayback({url,active,webviewRef,initialState,ownerId,cancelRef}){
  useEffect(()=>{
    if(!active||!isAniEmbedHandoff(url,initialState))return;
    let disposed=false,timer,tries=0;const epoch=cancelRef.current,started=Date.now(),view=webviewRef.current;
    const current=()=>!disposed&&cancelRef.current===epoch&&webviewRef.current===view&&view?.getAttribute('src')===url;
    const poll=async()=>{
      if(!current()||++tries>90)return;const id=getReadyWebContentsId(view);
      if(id)try{
        const state=await window.electron?.queryVideoProgress?.(id);if(!current())return;
        if(Number(state?.lastPlaybackGestureAt)>=started)return;
        if(state?.readyState>=1&&state.duration>0){
          const result=await window.electron?.setVideoState?.(id,{currentTime:initialState.currentTime,paused:Boolean(initialState.paused),muted:Boolean(initialState.muted),volume:initialState.volume??1});if(result?.ok!==false)return;
        }
      }catch{ /* Existing source health owns availability reporting. */ }
      if(current())timer=setTimeout(poll,1000);
    };
    poll();return()=>{disposed=true;clearTimeout(timer);};
  },[url,active,ownerId,webviewRef,cancelRef]);
}
