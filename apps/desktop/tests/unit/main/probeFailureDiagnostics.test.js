const test = require("node:test");
const assert = require("node:assert/strict");
const path = require("node:path");
const root = path.resolve(__dirname, "../../../src/main/downloader");
const { boundedFailureMetadata, FAILURE_CLASSES, PARAMETER_CLASSES } = require("../../../src/main/downloader/probeFailureDiagnostics");
const response = error => ({ statusCode: 400, body: Buffer.from(JSON.stringify({error})) });
for (const [message, expected] of [['Invalid URL','invalid_url'],['Token expired','expired_token'],['Invalid token','invalid_token'],['Missing required parameter','missing_parameter'],['Access denied','access_denied'],['Too many requests','rate_limited']]) {
  test('bounded classification: '+expected, () => assert.equal(boundedFailureMetadata(response(message)).failureClass, expected));
}
test('successful response stays byte-for-byte diagnostic compatible and cheap', () => {
  const success = { statusCode: 200, get body() { throw new Error('must not inspect success body'); } };
  assert.deepEqual(boundedFailureMetadata(success), {});
});
test('oversized, truncated, non-JSON and unexpected JSON errors are generic', () => {
  for (const body of [Buffer.alloc(513, 65), Buffer.from('html'), Buffer.from('null'), Buffer.from('[]')]) {
    assert.equal(boundedFailureMetadata({statusCode:400,body}).failureClass, 'other_http_error');
  }
  assert.equal(boundedFailureMetadata({...response('Invalid URL'),truncated:true}).failureClass,'other_http_error');
});
test('diagnostics contain only allowlisted categories and no response/URL/header material', () => {
  const result = boundedFailureMetadata(response('Invalid URL https://private.test/path?token=secret'), {
    parentUrl:'https://media.test/proxy?url=https%3A%2F%2Fprivate.test%2Fmaster.m3u8%3Ftoken%3Dsecret',
    mediaUrl:'https://media.test/proxy?url=%2Fsegment.ts%3Ftoken%3Dsecret',
  });
  assert.deepEqual(result,{failureClass:'invalid_url',parentMediaUrlParameter:'https',targetMediaUrlParameter:'relative'});
  assert.ok(!/secret|private|media\.test|segment|master/.test(JSON.stringify(result)));
  assert.ok(FAILURE_CLASSES.includes(result.failureClass));
  assert.ok(PARAMETER_CLASSES.includes(result.parentMediaUrlParameter));
});
test('nested URL shape categories do not decode or alter a target', () => {
  for (const [url,expected] of [['https://a.test/x','none'],['https://a.test/x?url=','empty'],['https://a.test/x?url=http%3A%2F%2Fb.test%2Fx','http'],['https://a.test/x?url=https%253A%252F%252Fb.test%252Fx','encoded'],['invalid','invalid']]) {
    assert.equal(boundedFailureMetadata(response('unknown'),{parentUrl:url}).parentMediaUrlParameter,expected);
  }
});

test('media verification retains one bounded request, target/options and rejection', async () => {
  const { probeFirstMedia }=require('../../../src/main/downloader/mediaDescendant');
  const candidate={url:'https://media.test/playlist.m3u8',kind:'hls'};
  const manifest={body:Buffer.from('#EXTM3U\n#EXTINF:5,\nsegment.ts\n')};
  const requests=[];
  const result=await probeFirstMedia(candidate,manifest,async(url,context,options)=>{
    requests.push({url,context,options});return response('Invalid URL');
  });
  assert.deepEqual(requests,[{url:'https://media.test/segment.ts',context:candidate,options:{referer:candidate.url,maxBytes:4096}}]);
  assert.equal(result.ok,false);assert.equal(result.code,'http_400');
  assert.equal(result.error,'The stream returned HTTP 400.');
  assert.equal(result.diagnostic.stage,'first_media');
  assert.equal(result.diagnostic.failureClass,'invalid_url');
  assert.equal(result.diagnostic.parentMediaUrlParameter,'none');
  assert.equal(result.diagnostic.targetMediaUrlParameter,'none');
});
test('safeRecord preserves success fields and strictly filters additional categories', () => {
  const {safeRecord}=require('../../../src/main/downloader/preflightDiagnostics');
  const record=safeRecord(null,null,{ok:true,verified:true,diagnostic:{statusCode:200}});
  const {at,...fields}=record;
  assert.match(at,/^\d{4}-\d{2}-\d{2}T/);
  assert.deepEqual(fields,{sourceId:'',candidateId:'',outcome:'ready',code:'',stage:'',host:'',crossOrigin:false,observedInPlayer:false,statusCode:200,contentType:'',contentLength:null,bytesRead:0,transportError:'',requestHeaderNames:[],authorizationPresent:false,cookiePresent:false});
  const safe=safeRecord(null,null,{diagnostic:{failureClass:'invalid_url',parentMediaUrlParameter:'https',targetMediaUrlParameter:'relative'}});
  assert.equal(safe.failureClass,'invalid_url');assert.equal(safe.targetMediaUrlParameter,'relative');
  const rejected=safeRecord(null,null,{diagnostic:{failureClass:'https://secret',parentMediaUrlParameter:'SECRET',targetMediaUrlParameter:'https://secret'}});
  assert.ok(!('failureClass' in rejected));assert.ok(!('parentMediaUrlParameter' in rejected));assert.ok(!('targetMediaUrlParameter' in rejected));
});
