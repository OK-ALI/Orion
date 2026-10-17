const test = require('node:test'), assert = require('node:assert/strict'), Module = require('node:module');
const { EventEmitter } = require('node:events'), { Readable } = require('node:stream');
const root = 'https://cdn.example/movie/master.mpd';
const xml = '<MPD type="static"><Period><AdaptationSet><SegmentTemplate media="https://other.example/$RepresentationID$/$Number$.m4s" initialization="init-$RepresentationID$.mp4"/><Representation id="video" bandwidth="1000"/><Representation id="audio" bandwidth="100"/></AdaptationSet></Period></MPD>';
function fixture(body = xml) {
  const calls = [], checked = [], pending = new Set(), partition = {};
  const loader = Module._load;
  Module._load = function(name, parent, main) {
    if (name === 'electron') return { session: { fromPartition: id => { assert.equal(id, 'persist:player'); return partition; } }, net: { request(options) {
      const request = new EventEmitter(); request.headers = {}; request.setHeader = (k,v) => request.headers[k] = v;
      request.abort = () => { request.aborted = true; pending.delete(request); };
      request.end = () => { calls.push({ options, headers: request.headers }); pending.add(request);
        setImmediate(() => { const response = Readable.from([Buffer.from('verified-media')]); response.statusCode = request.headers.Range ? 206 : 200;
          response.headers = { 'content-type': ['video/mp4'], 'content-range': ['bytes 10-23/100'] }; request.emit('response', response); }); };
      return request;
    } } };
    if (parent?.filename.endsWith('dashProxy.js') && name === './publicMediaUrl') return { assertPublicMediaUrl: async url => { checked.push(url); if (new URL(url).hostname === '127.0.0.1') throw Error('private'); } };
    if (parent?.filename.endsWith('dashProxy.js') && name === './hlsProxy') return {
      fetchViaPlayerSession: async () => ({ statusCode: 200, body: Buffer.from(body) }),
      buildDownloadHeaders: scoped => Object.entries(scoped.requestHeaders || {}), getPlayerUserAgent: () => 'Agent',
      headerValue: (headers, name) => headers[name]?.[0],
    };
    return loader.call(this,name,parent,main);
  };
  const filename = require.resolve('../../../src/main/downloader/dashProxy'); delete require.cache[filename];
  let createDashProxy; try { ({createDashProxy} = require(filename)); } finally { Module._load = loader; }
  return { createDashProxy, calls, checked, pending, partition };
}
test('DASH session transport streams separate tracks, scopes credentials and forwards byte ranges', async () => {
  const f=fixture(), proxy=await f.createDashProxy(root,{url:root,requestHeaders:{Authorization:'test-only-secret','User-Agent':'Agent'}});
  try {
    const manifest=await (await fetch(proxy.url)).text();
    const media=manifest.match(/media="([^"]+)"/)[1].replace('$RepresentationID$','audio').replace('$Number$','2');
    const response=await fetch(media,{headers:{Range:'bytes=10-23'}});
    assert.equal(response.status,206); assert.equal(await response.text(),'verified-media');
    assert.equal(f.calls[0].options.session,f.partition); assert.equal(f.calls[0].options.useSessionCookies,true); assert.equal(f.calls[0].options.redirect,'error');
    assert.equal(f.calls[0].options.url,'https://other.example/audio/2.m4s'); assert.equal(f.calls[0].headers.Authorization,undefined); assert.equal(f.calls[0].headers.Range,'bytes=10-23');
    const init=manifest.match(/initialization="([^"]+)"/)[1].replace('$RepresentationID$','video');
    await (await fetch(init)).text(); assert.equal(f.calls[1].headers.Authorization,'test-only-secret');
    assert.equal((await fetch(proxy.url.replace('manifest.mpd','asset/999/media'))).status,403);
    assert.equal((await fetch(proxy.url+'?url=http://localhost')).status,404);
    assert.equal((await fetch(media,{method:'POST'})).status,405);
  } finally { proxy.close(); }
  assert.equal(f.pending.size,0); await assert.rejects(fetch(proxy.url));
});
test('DASH descendants cannot target private network or inject upstream URLs',async()=>{
  const f=fixture(xml.replace('https://other.example/','http://127.0.0.1/')), proxy=await f.createDashProxy(root,{url:root});
  try {
    const manifest=await (await fetch(proxy.url)).text(), media=manifest.match(/media="([^"]+)"/)[1].replace('$RepresentationID$','video').replace('$Number$','1');
    assert.equal((await fetch(media)).status,502); assert.equal(f.calls.length,0);
    assert.equal((await fetch(media.replace('/video/', '/arbitrary/'))).status,403);
  } finally {proxy.close();}
});
