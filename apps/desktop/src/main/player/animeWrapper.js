const allowedKeys = new Set(['autoplay','autonext','variant','start']);
function validateAniLinkTarget(raw) {
  if (typeof raw !== 'string' || raw.length > 4096) return null;
  let url; try { url = new URL(raw); } catch { return null; }
  const match = /^\/watch\/([1-9]\d*)\/([1-9]\d*)$/.exec(url.pathname);
  if (url.origin !== 'https://anilink.cc' || url.username || url.password || url.hash || !match
    || !match.slice(1).every(v => Number.isSafeInteger(Number(v)))
    || [...url.searchParams.keys()].some(k => !allowedKeys.has(k) || url.searchParams.getAll(k).length !== 1)
    || !['sub','dub'].includes(url.searchParams.get('variant'))
    || url.searchParams.get('autonext') !== 'false' || url.searchParams.get('autoplay') !== 'true'
    || !/^\d+$/.test(url.searchParams.get('start') || '0') || Number(url.searchParams.get('start') || 0) > 604800) return null;
  return url.href;
}
function animeWrapperResponse(url) {
  if (url.hostname !== 'player' || url.pathname !== '/anilink') return null;
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(url.searchParams.get('session') || '')
    || [...url.searchParams.keys()].some(key => !['src','session'].includes(key) || url.searchParams.getAll(key).length !== 1)) return new Response('Invalid player session', {status:403});
  const target = validateAniLinkTarget(url.searchParams.get('src'));
  if (!target) return new Response('Invalid Anime player target', {status:403});
  const escaped = target.replace(/&/g,'&amp;').replace(/"/g,'&quot;').replace(/</g,'&lt;');
  const html = '<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta http-equiv="Content-Security-Policy" content="default-src \'none\'; style-src \'unsafe-inline\'; frame-src https://anilink.cc"><style>html,body,iframe{width:100%;height:100%;margin:0;border:0;background:#000;overflow:hidden}</style></head><body><iframe id="orion-anime-frame" src="'+escaped+'" allow="autoplay; fullscreen; encrypted-media; picture-in-picture" allowfullscreen referrerpolicy="origin"></iframe></body></html>';
  return new Response(html,{headers:{'content-type':'text/html; charset=utf-8','cache-control':'no-store'}});
}
module.exports = { validateAniLinkTarget, animeWrapperResponse };
