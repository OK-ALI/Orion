import {describe,it,expect,vi} from 'vitest';
import {completeAnimeSeasonChronology} from '../../../src/renderer/features/anime/services/animeSeasonChronology';
import {resolveDesktopAnimeIdentity} from '../../../src/renderer/features/anime/services/animeIdentityRequest';
import {proveProviderEpisode} from '../../../src/renderer/features/anime/services/animeEpisodeProof';
const episodes=(start,count=12)=>Array.from({length:count},(_,i)=>({episode_number:i+1,air_date:new Date(Date.parse(start)+i*7*86400000).toISOString().slice(0,10)}));
const first={season_number:1,air_date:'2020-01-01',episodes:episodes('2020-01-01')};
const second={season_number:2,air_date:null,episodes:episodes('2020-04-01')};
const detail={id:7,name:'Example Anime',first_air_date:'2020-01-01',number_of_episodes:24,seasons:[{season_number:1,episode_count:12,air_date:'2020-01-01'},{season_number:2,episode_count:12,air_date:null}]};
const root={id:123,titles:['Example Anime'],format:'TV',year:2020,episodes:24,releaseDate:'2020-01-01',sequels:[]};
const catalog={tmdbId:'7',mediaType:'tv',titles:['Example Anime'],year:2020,season:2,episode:3,episodeCount:12,seasonYear:2020,seasonAirDate:'2020-04-01'};
describe('Desktop incomplete season-summary chronology',()=>{
  it('fills missing dates only from complete ordered catalog episode lists',async()=>{
    const fetchSeason=vi.fn(async()=>first);const result=await completeAnimeSeasonChronology(catalog,detail,second,[root],fetchSeason,new AbortController().signal);
    expect(fetchSeason).toHaveBeenCalledWith('/tv/7/season/1',expect.anything());expect(detail.seasons[1].air_date).toBeNull();
    expect(proveProviderEpisode(catalog,result.detail,result.selected,root,[])).toEqual({anilistId:123,providerEpisode:15,proof:'whole-series-count'});
  });
  it('accepts complete absolute TMDb season numbering without double-offsetting or replacing stored coordinates',async()=>{
    const absolute={...second,episodes:second.episodes.map((e,index)=>({...e,episode_number:13+index}))};
    const result=await resolveDesktopAnimeIdentity({id:'7',type:'tv',season:2,episode:15,detail:{...detail,original_language:'ja',genres:[{id:16}]},variant:'sub',signal:new AbortController().signal},
      {fetchSeason:async path=>path.endsWith('/1')?first:absolute,lookup:async()=>[root],evidence:async()=>({root:{...root,status:'FINISHED'},airings:[]})},()=>{});
    expect(result).toMatchObject({state:'verified',tmdbId:'7',season:2,episode:15,anilistId:123,providerEpisode:15});
  });
  it('rejects incomplete counts, overlaps, missing episode dates, and ambiguous roots',async()=>{
    for(const season of [{...first,episodes:first.episodes.slice(1)},{...first,episodes:episodes('2020-04-01')},{...first,episodes:first.episodes.map(e=>({...e,air_date:null}))}]){
      const result=await completeAnimeSeasonChronology(catalog,detail,second,[root],async()=>season,new AbortController().signal);expect(result.detail).toBe(detail);
    }
    const fetchSeason=vi.fn();expect((await completeAnimeSeasonChronology(catalog,detail,second,[root,{...root,id:456}],fetchSeason,new AbortController().signal)).detail).toBe(detail);expect(fetchSeason).not.toHaveBeenCalled();
  });
});
