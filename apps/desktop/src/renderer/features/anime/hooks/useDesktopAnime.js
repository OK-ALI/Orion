import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { lookupAnimeEntries } from '@orion/shared/api';
import { tmdbFetch } from '../../../services/tmdb';
import { resolveDesktopAnimeIdentity } from '../services/animeIdentityRequest';
import { animeIdentityMatches, desktopAnimePlaybackUrl } from '../services/animePlayback';
import { chooseAnimeSource, getAnimePreference, isDesktopAnimeSource, verifyAnimePreference } from '../services/animePreferences';

/** Platform boundary: catalog identity stays TMDb; only verified requests use AniList. */
export function useDesktopAnime({ item, detail, type, isAnime, sourceId, setSourceId, variant, setVariant,
  season = null, episode = null, playing, apiKey, affinitySourceRef, playbackIntentRef, lastKnownTimeRef, initialSeekDoneRef }) {
  const [request, setRequest] = useState(null);
  const [attempt, setAttempt] = useState(0);
  const initialized = useRef(null);
  const diagnostics = useRef([]);
  const animeSource = isAnime && isDesktopAnimeSource(sourceId);
  // Public catalog verification is shared by the two Anime adapters. Provider changes
  // renew only the playback owner, avoiding duplicate relation lookups for this episode.
  const key = [item.id,type,season,episode,animeSource ? 'anime' : sourceId,variant,attempt,playing].join(':');
  const ownerKey = key + ':' + sourceId;
  const session = useRef(null);
  if (session.current?.key !== ownerKey) session.current = { key: ownerKey, id: crypto.randomUUID() };
  const current = useRef(key); current.current = key;
  useLayoutEffect(() => {
    if (!isAnime || initialized.current === type + ':' + item.id) return;
    initialized.current = type + ':' + item.id;
    const preferred = getAnimePreference(type, item.id);
    affinitySourceRef.current = preferred.sourceId;
    setSourceId(preferred.sourceId); setVariant(preferred.variant);
  }, [isAnime,item.id,type,setSourceId,setVariant,affinitySourceRef]);
  useEffect(() => {
    if (!playing || !animeSource || !detail || (type === 'tv' && (!season || !episode))) return;
    const controller = new AbortController();
    diagnostics.current = [];
    setRequest({ key, state: 'pending' });
    resolveDesktopAnimeIdentity({ id:String(item.id),type,season,episode,detail,variant,signal:controller.signal },
      { fetchSeason:(path,options) => tmdbFetch(path,apiKey,options), lookup:lookupAnimeEntries }, event => {
        if (controller.signal.aborted || current.current !== key) return;
        const {query,...safe} = event; diagnostics.current = [...diagnostics.current,safe].slice(-60);
      })
      .then(result => { if (!controller.signal.aborted && current.current === key) setRequest({ key,...result }); })
      .catch(() => { if (!controller.signal.aborted && current.current === key) setRequest({ key,state:'blocked',reason:'lookup-network-failed' }); });
    return () => controller.abort();
  }, [playing,animeSource,detail,item.id,type,season,episode,variant,key,apiKey]);
  const identity = request?.key === key && request.state === 'verified'
    && animeIdentityMatches(request, item.id, type, season, episode) ? request : null;
  const state = !animeSource ? 'inactive' : identity ? 'verified'
    : request?.key === key && request.state === 'blocked' ? 'blocked' : 'pending';
  const url = identity ? desktopAnimePlaybackUrl(sourceId,identity,variant,playbackIntentRef.current?.position || 0, session.current.id) : 'about:blank';
  const retry = useCallback(() => setAttempt(v => v+1), []);
  const choose = useCallback(id => chooseAnimeSource(type,item.id,id,variant), [type,item.id,variant]);
  const changeVariant = useCallback(next => {
    if (!['sub','dub'].includes(next)) return;
    const position = Math.max(0, Number(lastKnownTimeRef.current) || 0);
    playbackIntentRef.current = { type: position > 0 ? 'resume' : 'fresh', position };
    initialSeekDoneRef.current = false;
    chooseAnimeSource(type,item.id,sourceId,next); setVariant(next);
  }, [type,item.id,sourceId,setVariant,lastKnownTimeRef,playbackIntentRef,initialSeekDoneRef]);
  const verified = useCallback(() => {
    if (isAnime && affinitySourceRef.current === sourceId && (!animeSource || identity))
      verifyAnimePreference(type,item.id,sourceId,variant);
  }, [isAnime,animeSource,identity,type,item.id,sourceId,variant,affinitySourceRef]);
  return { diagnostics, eligible:isAnime, active:animeSource,state,url,retry,choose,changeVariant,verified,variant,
    reason:request?.key === key ? request.reason : null,
    message:state === 'blocked' ? 'Orion could not verify this Anime '+(type==='movie'?'film':'episode')+'. Retry or choose a General source.' : 'Matching this Anime with its source…' };
}
