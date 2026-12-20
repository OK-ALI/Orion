import { storage } from '../../../services/settingsStore';
import { getSavedSourcePreference } from '../../player/services/sourceAffinity';
import {getEffectivePlayerSources} from '../../player/sources/registry';
const KEY = 'desktopAnimeSourcesV1';
const flow = new Map();
export const isDesktopAnimeSource = id => id === 'aniembed' || id === 'anilink';
const keyOf = (type, id) => ['movie', 'tv'].includes(type) && Number.isSafeInteger(Number(id)) && /^[1-9]\d*$/.test(String(id)) ? type + ':' + id : null;
function read() {
  const value = storage.get(KEY);
  return value?.schema === 1 && value.titles && typeof value.titles === 'object' ? value.titles : {};
}
const validSource=(sourceId,type)=>isDesktopAnimeSource(sourceId)||getEffectivePlayerSources().some(source=>source.id===sourceId&&source.media?.[type]);
export function getAnimePreference(type, id) {
  const key = keyOf(type, id), session = flow.get(key), value = session || read()[key];
  const general = getSavedSourcePreference(type, id);
  if (!session && general && (!value || general.verifiedAt > (value.verifiedAt || 0))) return {sourceId:general.sourceId,variant:'sub'};
  if (value && validSource(value.sourceId,type) && ['sub','dub'].includes(value.variant)) return value;
  return { sourceId: general?.sourceId || 'aniembed', variant: 'sub' };
}
export function chooseAnimeSource(type, id, sourceId, variant = 'sub') {
  const key = keyOf(type, id);
  if (!key || !validSource(sourceId,type) || !['sub','dub'].includes(variant)) return;
  flow.delete(key); flow.set(key, { sourceId, variant });
  if (flow.size > 100) flow.delete(flow.keys().next().value);
}
// Durable affinity is written by the existing advancing-playback evidence owner.
export function verifyAnimePreference(type, id, sourceId, variant, now = Date.now()) {
  const key = keyOf(type, id);
  if (!key || !validSource(sourceId,type) || !['sub','dub'].includes(variant)) return false;
  const chosen = flow.get(key);
  if (chosen && (chosen.sourceId !== sourceId || chosen.variant !== variant)) return false;
  const titles = { ...read(), [key]: { sourceId, variant, verifiedAt: now } };
  storage.set(KEY, { schema: 1, titles: Object.fromEntries(Object.entries(titles)
    .filter(([k,v]) => /^(movie|tv):[1-9]\d*$/.test(k) && Number.isFinite(v?.verifiedAt))
    .sort(([,a],[,b]) => b.verifiedAt-a.verifiedAt).slice(0,300)) });
  return true;
}
