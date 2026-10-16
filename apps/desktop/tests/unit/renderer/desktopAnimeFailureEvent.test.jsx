
import { act, renderHook } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { useCinemaPlaybackEvidence } from '../../../src/renderer/features/player/hooks/useCinemaPlaybackEvidence';
afterEach(()=>vi.restoreAllMocks());
function setup(sourceId='anilink') {
  const frame=new EventTarget();frame.getAttribute=()=> 'orion-media://player/anilink?session=current';
  window.electron={recordCinemaSourceHealth:vi.fn().mockResolvedValue({}),listCinemaSourceHealth:vi.fn().mockResolvedValue([])};
  const props={playing:true,sourceId,mediaType:'anime',resetKey:'episode-1',webviewRef:{current:frame},lastKnownTimeRef:{current:98},setWebviewLoading:vi.fn(),setShowFailoverPrompt:vi.fn()};
  const view=renderHook(useCinemaPlaybackEvidence,{initialProps:props});
  const send=(extra={})=>act(()=>{const e=new Event('ipc-message');e.channel='orion-player-event';e.args=[{event:'error',errorCode:'provider-unavailable',ownerUrl:frame.getAttribute('src'),...extra}];frame.dispatchEvent(e);});
  return {props,view,send};
}
it('shows current AniLink failure promptly, rejects stale owners, and preserves saved Resume',()=>{
  const {props,view,send}=setup();send({ownerUrl:'orion-media://player/anilink?session=old'});
  expect(props.setShowFailoverPrompt).not.toHaveBeenCalled();send();
  expect(props.setWebviewLoading).toHaveBeenCalledWith(false);expect(props.setShowFailoverPrompt).toHaveBeenCalledWith(true);
  expect(window.electron.recordCinemaSourceHealth).toHaveBeenLastCalledWith(expect.objectContaining({sourceId:'anilink',state:'failed',reasonCode:'provider-unavailable'}));
  expect(view.result.current.healthEvidenceRef.current.failed).toBe(true);expect(view.result.current.healthEvidenceRef.current.ready).toBe(false);
  expect(view.result.current.playerEventProgressRef.current).toBeNull();expect(props.lastKnownTimeRef.current).toBe(98);
  for (const time of [99,100,101]) send({event:'progress',currentTime:time,duration:1400,paused:false,capturedAt:Date.now()});
  expect(view.result.current.healthEvidenceRef.current.ready).toBe(true);expect(view.result.current.healthEvidenceRef.current.failed).toBe(false);
  expect(props.setShowFailoverPrompt).toHaveBeenLastCalledWith(false);view.unmount();
});
it('does not introduce AniLink error handling into General source events',()=>{
  const {props,view,send}=setup('vixsrc');send();expect(props.setShowFailoverPrompt).not.toHaveBeenCalled();
  expect(view.result.current.healthEvidenceRef.current.failed).toBeUndefined();expect(props.lastKnownTimeRef.current).toBe(98);view.unmount();
});
