import {describe,expect,it} from "vitest";
import {PLAYER_SOURCES,getDesktopDownloadSources,getSourceUrl,getSourceResumeParams,getNextHealthyDesktopSource,
  getSource,getCinemaSourceRuntimeHealth,updateCinemaSourceHealth} from "../../../src/renderer/features/player/sources/registry";

const rows=[
  ["vixsrc","https://vixsrc.to/movie/tt0944947","https://vixsrc.to/tv/tt0944947/1/2","url-param",true,"automatic"],
  ["vidsrc","https://vsembed.su/embed/movie/tt0944947","https://vsembed.su/embed/tv/tt0944947/1/2","verified-seek",true,"manual-only"],
  ["vidlink","https://vidlink.pro/movie/1399","https://vidlink.pro/tv/1399/1/2","verified-seek",true,"manual-only"],
  ["111movies","https://111movies.net/movie/tt0944947","https://111movies.net/tv/tt0944947/1/2","verified-seek",false,"manual-only"],
  ["vidnest","https://vidnest.fun/movie/1399","https://vidnest.fun/tv/1399/1/2","url-param",false,"manual-only"],
  ["vidsrc-ir","https://vidsrc.ir/embed/movie/tt0944947","https://vidsrc.ir/embed/tv/tt0944947/1/2","url-param",true,"manual-only"],
  ["cinesrc","https://cinesrc.st/embed/movie/1399","https://cinesrc.st/embed/tv/1399","url-param",true,"manual-only"],
];
describe("Every current Desktop General provider contract",()=>{
  it.each(rows)("%s keeps its real Movie and episode route, ID policy, continuity and eligibility",(id,movie,tv,resume,downloads,routing)=>{
    const source=getSource(id);expect(source.id).toBe(id);expect(PLAYER_SOURCES).toContainEqual(source);
    expect(source.resumeStrategy).toBe(resume);expect(source.supportsResume).toBe(true);
    expect(source.supportsDownloads).toBe(downloads);expect(source.routingMode).toBe(routing);
    const ids={tmdbId:1399,imdbId:"tt0944947"};
    const movieUrl=new URL(getSourceUrl(id,"movie",ids));const tvUrl=new URL(getSourceUrl(id,"tv",ids,1,2));
    expect(movieUrl.origin+movieUrl.pathname).toBe(movie);expect(tvUrl.origin+tvUrl.pathname).toBe(tv);
    if(id==="cinesrc") {expect(tvUrl.searchParams.get("s")).toBe("1");expect(tvUrl.searchParams.get("e")).toBe("2");}
    expect(source.allowedNavigationOrigins).toContain(movieUrl.origin);
    expect(source.requiredRequestOrigins).toContain(movieUrl.origin);
    for(const type of ["movie","tv"]) expect(getDesktopDownloadSources(type).some(s=>s.id===id)).toBe(downloads);
    for(const type of ["movie","tv"]) expect(getSourceResumeParams(id,92,type)).toEqual(resume==="verified-seek"?{}:
      {[id==="cinesrc"?"t":id==="vidnest"&&type==="tv"?"progress":"startAt"]:92});
  });
  it.each(rows.slice(1))("%s never enters the automatic fallback pool",id=>{
    updateCinemaSourceHealth([]);
    expect(getNextHealthyDesktopSource("vixsrc",{attempted:[],mediaType:"movie"})).toBeNull();
  });
  it("exposes runtime failure/cooldown independently from signed capability state",()=>{
    updateCinemaSourceHealth([{sourceId:"vidlink",mediaType:"movie",state:"failed",cooldownUntil:99999,updatedAt:1}]);
    expect(getCinemaSourceRuntimeHealth("vidlink","movie").state).toBe("failed");
    expect(getSource("vidlink").routingMode).toBe("manual-only");
    updateCinemaSourceHealth([]);
  });
});
