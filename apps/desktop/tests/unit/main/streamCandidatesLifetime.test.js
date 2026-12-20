const test = require("node:test");
const assert = require("node:assert/strict");

function withClock(fn) {
  const original = Date.now;
  let time = 1_700_000_000_000;
  const modulePath = require.resolve("../../../src/main/downloader/streamCandidates");
  Date.now = () => time;
  try {
    delete require.cache[modulePath];
    return fn(require(modulePath), minutes => { time += minutes * 60 * 1000; });
  } finally {
    Date.now = original;
    delete require.cache[modulePath];
  }
}
const identity={mediaType:'tv',mediaId:1396,season:1,episode:4};
function open(api,guest=100,source='vixsrc',kind='hls',suffix='master'){
 const capture=api.beginCaptureSession({mediaIdentity:identity,sourceId:source,webContentsId:guest});
 const url='https://cdn.test/'+suffix+(kind==='dash'?'.mpd':'.m3u8');
 const candidate=api.addCandidate({url,webContentsId:guest,responseHeaders:{'content-type':kind==='dash'?'application/dash+xml':'application/vnd.apple.mpegurl'}});
 return {capture,candidate,url};
}
for(const kind of ['hls','dash'])test(kind+' live capture keeps its same manifest after 16 minutes of owned activity',()=>withClock((api,advance)=>{
 const {capture,candidate,url}=open(api,100,'vixsrc',kind);advance(16);
 api.recordObservedRequest({url:'https://cdn.test/segment-2.m4s',webContentsId:100,requestHeaders:{Accept:'video/*'}});
 const list=api.listCandidates({sessionId:capture.id});assert.equal(list.length,1);assert.equal(list[0].id,candidate.id);
 assert.equal(api.resolveCandidate(candidate.id).url,url);assert.equal(list[0].sourceId,'vixsrc');
}));
test('owned activity preserves the same capture binding past 31 minutes',()=>withClock((api,advance)=>{
 const {capture,candidate}=open(api);
 for(const minutes of [10,10,11]){advance(minutes);api.recordObservedRequest({url:'https://cdn.test/segment-'+minutes+'.m4s',webContentsId:100});api.listCandidates({sessionId:capture.id});}
 assert.equal(api.captureSessionIdForWebContents(100),capture.id);assert.equal(api.resolveCaptureSession(capture.id).mediaIdentity,identity);
 assert.equal(api.resolveCandidate(candidate.id).sessionId,capture.id);
}));
test('inactive manifest still expires after 15 minutes',()=>withClock((api,advance)=>{
 const {capture}=open(api);advance(16);assert.equal(api.listCandidates({sessionId:capture.id}).length,0);
}));
test('inactive session still expires after 30 minutes and releases its binding',()=>withClock((api,advance)=>{
 const {capture}=open(api);advance(31);api.listCandidates({sessionId:capture.id});assert.equal(api.resolveCaptureSession(capture.id),null);assert.equal(api.captureSessionIdForWebContents(100),null);
}));
test('unbound guest requests cannot extend another capture',()=>withClock((api,advance)=>{
 const {capture}=open(api);advance(16);api.recordObservedRequest({url:'https://cdn.test/segment-2.m4s',webContentsId:999});assert.equal(api.listCandidates({sessionId:capture.id}).length,0);
}));
test('explicitly ended capture cannot remain active or refresh from late requests',()=>withClock((api,advance)=>{
 const {capture}=open(api);advance(16);api.recordObservedRequest({url:'https://cdn.test/segment-2.m4s',webContentsId:100});api.endCaptureSession(capture.id);
 api.recordObservedRequest({url:'https://cdn.test/segment-3.m4s',webContentsId:100});assert.equal(api.listCandidates({sessionId:capture.id}).length,0);assert.equal(api.captureSessionIdForWebContents(100),null);
}));
test('source replacement keeps old and new candidate ownership separate',()=>withClock((api,advance)=>{
 const old=open(api);advance(16);api.recordObservedRequest({url:'https://cdn.test/segment-2.m4s',webContentsId:100});api.endCaptureSession(old.capture.id);
 const next=open(api,100,'vidlink','dash','next');api.recordObservedRequest({url:'https://cdn.test/segment-3.m4s',webContentsId:100});
 assert.equal(api.listCandidates({sessionId:old.capture.id}).length,0);assert.equal(api.listCandidates({sessionId:next.capture.id}).length,1);assert.equal(api.captureSessionIdForWebContents(100),next.capture.id);
}));
test('activity in a different owned guest does not retain an inactive capture',()=>withClock((api,advance)=>{
 const old=open(api);advance(16);const next=open(api,101,'vidlink','dash','other');api.recordObservedRequest({url:'https://cdn.test/segment-2.m4s',webContentsId:101});
 assert.equal(api.listCandidates({sessionId:old.capture.id}).length,0);assert.equal(api.listCandidates({sessionId:next.capture.id}).length,1);
}));
test('active candidates remain capped at 60',()=>withClock((api,advance)=>{
 const {capture}=open(api);for(let i=0;i<70;i++)api.addCandidate({url:'https://cdn.test/video-'+i+'.mp4',webContentsId:100,responseHeaders:{'content-type':'video/mp4'}});
 advance(16);api.recordObservedRequest({url:'https://cdn.test/segment-2.m4s',webContentsId:100});assert.equal(api.listCandidates({sessionId:capture.id}).length,60);
}));
test('observed request context remains capped at 256 entries',()=>withClock(api=>{
 const {candidate}=open(api);for(let i=0;i<300;i++)api.recordObservedRequest({url:'https://cdn.test/segment-'+i+'.m4s',webContentsId:100});
 const stored=api.resolveCandidate(candidate.id);assert.equal(api.hasObservedRequestContext(stored,'https://cdn.test/segment-0.m4s'),false);assert.equal(api.hasObservedRequestContext(stored,'https://cdn.test/segment-299.m4s'),true);
}));
test('retained capture still rejects another episode and ended transfers',()=>withClock((api,advance)=>{
 const {capture,candidate}=open(api);advance(16);api.recordObservedRequest({url:'https://cdn.test/segment-2.m4s',webContentsId:100});
 const stored=api.resolveCandidate(candidate.id),owner=api.resolveCaptureSession(capture.id),details={captureSessionId:capture.id,...identity};
 assert.equal(api.candidateOwnedByTransfer(stored,owner,details),true);assert.equal(api.candidateOwnedByTransfer(stored,owner,{...details,episode:5}),false);
 api.endCaptureSession(capture.id);assert.equal(api.candidateOwnedByTransfer(stored,owner,details),false);
}));
test('owned request headers and cross-origin redaction keep their existing paths',()=>withClock(api=>{
 const {candidate}=open(api);api.recordObservedRequest({url:'https://cdn.test/segment-2.m4s',webContentsId:100,requestHeaders:{Accept:'video/*',Authorization:'fixture-only'},referrer:'https://provider.test/'});
 const stored=api.resolveCandidate(candidate.id);assert.deepEqual(api.requestContextForUrl(stored,'https://cdn.test/segment-2.m4s'),{requestHeaders:{Accept:'video/*',Authorization:'fixture-only'},referrer:'https://provider.test/'});
 const external=api.requestContextForUrl(stored,'https://other.test/unobserved.m4s');assert.equal(external.requestHeaders.Authorization,undefined);
}));
