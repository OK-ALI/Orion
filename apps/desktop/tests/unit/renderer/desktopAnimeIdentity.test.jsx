import { describe, it, expect, vi } from 'vitest';
import { resolveDesktopAnimeIdentity } from '../../../src/renderer/features/anime/services/animeIdentityRequest';
import { resolveCanonicalAnimeEpisode } from '../../../src/renderer/features/anime/services/animeCanonicalRepair';
import { desktopAnimePlaybackUrl, animeIdentityMatches } from '../../../src/renderer/features/anime/services/animePlayback';
import { DESKTOP_ANIME_SOURCES, PLAYER_SOURCES, getDesktopDownloadSources, normalizeSelectableSourceId } from '../../../src/renderer/features/player/sources/registry';
import { storage } from '../../../src/renderer/services/settingsStore';
import { rememberSourceAffinity } from '../../../src/renderer/features/player/services/sourceAffinity';
import { chooseAnimeSource, getAnimePreference, verifyAnimePreference } from '../../../src/renderer/features/anime/services/animePreferences';
const detail={id:7,name:'Example Anime',original_language:'ja',genres:[{id:16}],first_air_date:'2020-01-01'};
const episodes=(count,start='2020-01-01')=>Array.from({length:count},(_,i)=>({episode_number:i+1,air_date:new Date(Date.parse(start)+i*7*86400000).toISOString().slice(0,10)}));
const season={season_number:1,air_date:'2020-01-01',episodes:episodes(24)};
const entry={id:123,titles:['Example Anime'],format:'TV',year:2020,episodes:24,releaseDate:'2020-01-01',sequels:[]};
const input={id:'7',type:'tv',season:1,episode:3,detail,variant:'sub',signal:new AbortController().signal};
describe('Desktop canonical Anime boundary',()=>{
  it('keeps Anime out of every General and download candidate list',()=>{
    expect(DESKTOP_ANIME_SOURCES.map(s=>s.id)).toEqual(['aniembed','anilink']);
    expect(PLAYER_SOURCES.some(s=>s.animeOnly)).toBe(false);
    expect(getDesktopDownloadSources('tv').some(s=>s.animeOnly)).toBe(false);
    expect(normalizeSelectableSourceId('aniembed',{mediaType:'tv'})).toBe('vixsrc');
    expect(normalizeSelectableSourceId('aniembed',{mediaType:'movie',anime:true})).toBe('aniembed');
  });
  it('defaults fresh Anime to AniEmbed but preserves a verified General preference',()=>{
    expect(getAnimePreference('tv',7)).toEqual({sourceId:'aniembed',variant:'sub'});
    rememberSourceAffinity('tv_8_s1e1','vidlink');
    expect(getAnimePreference('tv',8).sourceId).toBe('vidlink');
    chooseAnimeSource('tv',7,'anilink','dub');verifyAnimePreference('tv',7,'anilink','dub',100);
    expect(storage.get('desktopAnimeSourcesV1').titles['tv:7']).toEqual({sourceId:'anilink',variant:'dub',verifiedAt:100});
    expect(getAnimePreference('movie',7).sourceId).toBe('aniembed');
    expect(verifyAnimePreference('tv',7,'aniembed','sub')).toBe(false);
  });
  it('rejects corrupt Anime choices and honors a newer verified General preference',()=>{
    storage.set('desktopAnimeSourcesV1',{schema:1,titles:{'tv:111':{sourceId:'unknown',variant:'sub',verifiedAt:1},'tv:112':{sourceId:'aniembed',variant:'dub',verifiedAt:1}}});
    expect(getAnimePreference('tv',111).sourceId).toBe('aniembed');
    rememberSourceAffinity('tv_112_s1e1','vidlink',2);expect(getAnimePreference('tv',112).sourceId).toBe('vidlink');
    expect(verifyAnimePreference('tv',113,'unknown','sub')).toBe(false);
  });
  it.each(['sub','dub'])('verifies canonical catalog coordinates for %s without replacing the TMDb ID',async variant=>{
    const result=await resolveDesktopAnimeIdentity({...input,variant},{fetchSeason:async()=>season,lookup:async()=>[entry]},()=>{});
    expect(result).toMatchObject({state:'verified',tmdbId:'7',anilistId:123,season:1,episode:3});
    expect(animeIdentityMatches(result,7,'tv',1,3)).toBe(true);
    expect(animeIdentityMatches(result,7,'tv',2,3)).toBe(false);
    expect(desktopAnimePlaybackUrl('aniembed',result,variant,120)).toContain('/e/123/3?');
    expect(new URL(desktopAnimePlaybackUrl('aniembed',result,variant,120)).searchParams.get('t')).toBe('120');
  });
  it('rejects metadata mismatch, unreleased episodes and missing coordinates before opening providers',async()=>{
    const lookup=vi.fn(async()=>[entry]);
    for(const bad of [{...input,detail:{...detail,id:8}},{...input,season:null},{...input,episode:25}]) {
      expect((await resolveDesktopAnimeIdentity(bad,{fetchSeason:async()=>season,lookup},()=>{})).state).toBe('blocked');
    }
    expect((await resolveDesktopAnimeIdentity(input,{fetchSeason:async()=>({...season,episodes:episodes(24,'2100-01-01')}),lookup},()=>{})).reason).toBe('episode-not-released');
    expect(lookup).not.toHaveBeenCalled();
  });
  it('proves split-cour boundaries rather than treating display episode 13 as source episode 13',async()=>{
    const root={...entry,episodes:12,sequels:[{...entry,id:456,titles:['Second Cour'],episodes:12,releaseDate:season.episodes[12].air_date}]};
    const catalog={tmdbId:'7',mediaType:'tv',titles:['Example Anime'],year:2020,season:1,episode:13,episodeCount:24,seasonYear:2020,seasonAirDate:'2020-01-01',seasonTitles:[]};
    const result=await resolveCanonicalAnimeEpisode(catalog,detail,season,[root],async()=>[root],input.signal,()=>{},async()=>({root,airings:[]}));
    expect(result).toMatchObject({state:'verified',tmdbId:'7',anilistId:456,episode:13,providerEpisode:1});
    expect(desktopAnimePlaybackUrl('aniembed',result,'sub')).toContain('/e/456/1?');
  });
  it('verifies a film as a film, without fabricating season/episode storage identity',async()=>{
    const result=await resolveDesktopAnimeIdentity({...input,type:'movie',season:null,episode:null,detail:{...detail,title:'Example Anime',release_date:'2020-01-01'}},
      {fetchSeason:()=>{throw Error('film season request');},lookup:async()=>[{...entry,format:'MOVIE'}]},()=>{});
    expect(result).toEqual({state:'verified',mediaType:'movie',tmdbId:'7',anilistId:123});
    expect(new URL(desktopAnimePlaybackUrl('anilink',result,'dub',60)).searchParams.get('src')).toContain('/watch/123/1?');
  });
});
