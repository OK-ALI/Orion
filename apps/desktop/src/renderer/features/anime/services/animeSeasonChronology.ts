import type {AnimeCatalogEvidence} from '@orion/shared/api';
import {exactAnimeRoot} from './animeEpisodeProof';
import type {AnimeEntry} from './animePublicEvidence';
const date=(value:unknown):value is string=>typeof value==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(value)&&Number.isFinite(Date.parse(value));
/** Resolve missing summary dates using complete TMDb episode lists, never guessed offsets. */
export async function completeAnimeSeasonChronology(catalog:AnimeCatalogEvidence,detail:any,selected:any,entries:AnimeEntry[],fetchSeason:(path:string,options:{signal:AbortSignal})=>Promise<any>,signal:AbortSignal){
  const original={detail,selected,catalogEpisode:catalog.episode};
  const regular=(Array.isArray(detail.seasons)?detail.seasons:[]).filter((s:any)=>s.season_number>0).sort((a:any,b:any)=>a.season_number-b.season_number);
  const total=regular.reduce((sum:number,s:any)=>sum+(Number(s.episode_count)||0),0);
  if(!regular.length||regular.length>12||(!regular.some((s:any)=>!date(s.air_date))&&selected?.episodes?.[0]?.episode_number===1)||total!==detail.number_of_episodes
    ||!regular.every((s:any,index:number)=>s.season_number===index+1&&Number.isSafeInteger(s.episode_count)&&s.episode_count>0&&s.episode_count<=500)
    ||entries.filter(entry=>exactAnimeRoot(catalog,entry)&&entry.episodes===total).length!==1)return original;
  const seasons=await Promise.all(regular.map(async(summary:any,index:number)=>{
    const season=summary.season_number===catalog.season?selected:await fetchSeason('/tv/'+catalog.tmdbId+'/season/'+summary.season_number,{signal});
    const episodes=season?.episodes;
    const start=episodes?.[0]?.episode_number;
    const prefix=regular.slice(0,index).reduce((sum:number,s:any)=>sum+s.episode_count,0);
    if(signal.aborted||season?.season_number!==summary.season_number||!Array.isArray(episodes)||episodes.length!==summary.episode_count||![1,prefix+1].includes(start)
      ||!episodes.every((e:any,index:number)=>e.episode_number===index+start&&date(e.air_date)&&(index===0||Date.parse(e.air_date)>=Date.parse(episodes[index-1].air_date))))return null;
    const first=episodes[0].air_date,last=episodes.at(-1).air_date;
    if(date(summary.air_date)&&Math.abs(Date.parse(summary.air_date)-Date.parse(first))>86400000)return null;
    return {summary:{...summary,air_date:first},season:{...season,air_date:first,episodes:episodes.map((e:any,index:number)=>({...e,episode_number:index+1}))},last,start};
  }));
  if(signal.aborted||seasons.some((s,index)=>!s||index>0&&Date.parse(s.summary.air_date)<=Date.parse(seasons[index-1]!.last)))return original;
  const chosen=seasons.find(s=>s!.summary.season_number===catalog.season)!;
  return {detail:{...detail,seasons:seasons.map(s=>s!.summary)},selected:chosen.season,catalogEpisode:catalog.episode-chosen.start+1};
}
