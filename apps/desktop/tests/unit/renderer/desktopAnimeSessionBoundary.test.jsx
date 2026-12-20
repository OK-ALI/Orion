import {describe,it,expect} from 'vitest';
import {holdAnimeSession} from '../../../src/renderer/features/anime/services/animeSessionBoundary';
describe('Unresolved Anime cannot hand a stale embedded session to Mini or Connect',()=>{
  const current={mode:'embedded',mediaType:'tv',mediaId:7,sourceId:'vidlink',episode:1};
  const hold={animeIdentityPending:true,sourceId:'aniembed',mediaType:'tv',mediaId:7};
  it('clears only the embedded owner of the same catalog title',()=>{expect(holdAnimeSession(current,hold)).toBeNull();
    expect(holdAnimeSession(current,{...hold,mediaId:8})).toBe(current);expect(holdAnimeSession(current,{...hold,mediaType:'movie'})).toBe(current);});
  it('retains detached owners and every ordinary General session transition',()=>{
    for(const mode of ['mini','popout']){const detached={...current,mode};expect(holdAnimeSession(detached,hold)).toBe(detached);}
    expect(holdAnimeSession(current,{...hold,sourceId:'vixsrc'})).toBe(current);expect(holdAnimeSession(current,{...hold,animeIdentityPending:false})).toBe(current);
  });
});
