import { AnimeLookupError, type lookupAnimeEntries } from '@orion/shared/api';
/** Reuse only network-fresh proof from this verification request, never a stale cache. */
export function currentRequestAnimeLookup(lookup: typeof lookupAnimeEntries): typeof lookupAnimeEntries {
  const fresh = new Map<string, Awaited<ReturnType<typeof lookupAnimeEntries>>>();
  return async (titles, signal, options = {}) => {
    if (signal?.aborted) throw new AnimeLookupError('lookup-cancelled');
    const key = JSON.stringify([titles, options.catalog ?? null]);
    if (options.forceRefresh && fresh.has(key)) return fresh.get(key)!;
    fresh.delete(key);
    let sawSearch = false, cached = false;
    const entries = await lookup(titles, signal, { ...options, diagnostic: event => {
      if (event.stage === 'lookup' && event.scope === 'search' && typeof event.cached === 'boolean') {
        sawSearch = true; cached ||= event.cached;
      }
      try { options.diagnostic?.(event); } catch {}
    } });
    if (signal?.aborted) throw new AnimeLookupError('lookup-cancelled');
    if (sawSearch && !cached) { if (fresh.size >= 4) fresh.delete(fresh.keys().next().value!); fresh.set(key, entries); }
    return entries;
  };
}
