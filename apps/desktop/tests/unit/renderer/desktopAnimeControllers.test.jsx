import { act, fireEvent, renderHook, waitFor } from '@testing-library/react';
import { describe,it,expect,vi } from 'vitest';
import { useMovieController } from '../../../src/renderer/features/movies/hooks/useMovieController';
import { useTVController } from '../../../src/renderer/features/tv/hooks/useTVController';
import { rememberSourceAffinity } from '../../../src/renderer/features/player/services/sourceAffinity';
vi.mock('../../../src/renderer/services/tmdb',async original=>({...await original(),tmdbFetch:vi.fn(async path=>path.includes('/season/')?{season_number:1,episodes:[{episode_number:1,name:'One',air_date:'2020-01-01'}]}:
  {id:321,title:'Anime',name:'Anime',original_language:'ja',genres:[{id:16}],seasons:[{season_number:1,episode_count:1}],release_date:'2020-01-01',first_air_date:'2020-01-01'}),fetchAnilistData:vi.fn(async()=>null)}));
vi.mock('../../../src/renderer/shared/hooks/useTitleCredits',()=>({useTitleCredits:()=>({cast:[],keyCrew:[],loading:false})}));
vi.mock('../../../src/renderer/features/trailers/hooks/useDesktopTrailerDiscovery',()=>({useDesktopTrailerDiscovery:()=>({candidates:[],loading:false})}));
describe('Real Movie/TV controller Anime source initialization',()=>{
  for(const [type,hook] of [['movie',useMovieController],['tv',useTVController]]){
    it(type+' keeps fresh AniEmbed after all controller reset effects',async()=>{
      const props={item:{id:321,name:'Anime',title:'Anime',original_language:'ja',genre_ids:[16]},progress:{},watched:{},downloads:[]};
      const view=renderHook(()=>hook(props));
      await waitFor(()=>expect(view.result.current.isAnime).toBe(true));
      expect(view.result.current.playerSource).toBe('aniembed');
      expect(view.result.current.getPlaybackUrl('aniembed')).toBe('about:blank');view.unmount();
    });
    it(type+' keeps internal Anime-menu scrolling open and preserves General/page dismissal',async()=>{
      const view=renderHook(()=>hook({item:{id:321,name:'Anime',title:'Anime',original_language:'ja',genre_ids:[16]},progress:{},watched:{},downloads:[]}));
      const menu=document.createElement('div'),child=document.createElement('button');menu.className='source-dropdown source-dropdown--anime';menu.append(child);document.body.append(menu);
      try{
        act(()=>view.result.current.setShowSourceMenu(true));fireEvent.scroll(child);expect(view.result.current.showSourceMenu).toBe(true);
        fireEvent.scroll(window);expect(view.result.current.showSourceMenu).toBe(false);
        menu.className='source-dropdown';act(()=>view.result.current.setShowSourceMenu(true));fireEvent.scroll(child);expect(view.result.current.showSourceMenu).toBe(false);
        menu.className='source-dropdown source-dropdown--anime';act(()=>view.result.current.setShowSourceMenu(true));fireEvent.mouseDown(document.body);expect(view.result.current.showSourceMenu).toBe(false);
      }finally{view.unmount();menu.remove();}
    });
    it(type+' respects a verified General source for canonical Anime',async()=>{
      rememberSourceAffinity(type==='tv'?'tv_321_s1e1':'movie_321','vidlink');
      const view=renderHook(()=>hook({item:{id:321,name:'Anime',title:'Anime',original_language:'ja',genre_ids:[16]},progress:{},watched:{},downloads:[]}));
      await waitFor(()=>expect(view.result.current.isAnime).toBe(true));expect(view.result.current.playerSource).toBe('vidlink');view.unmount();
    });
  }
});
