const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),vm=require('node:vm'),http=require('node:http');
const {createRequire}=require('node:module'),{EventEmitter}=require('node:events'),{PassThrough}=require('node:stream');
const moduleRoot=process.env.ORION_PROXY_MODULE_ROOT||path.resolve(__dirname,'../../../src/main/downloader');
const moduleFile=process.env.ORION_PROXY_REVIEW_FILE||path.join(moduleRoot,'hlsProxy.js');
function fixture({errorAfterHeaders=false,errorBeforeHeaders=false}={}){
  const calls=[],req=createRequire(path.join(moduleRoot,'hlsProxy.js')),module={exports:{}};
  const electron={session:{fromPartition:()=>({getUserAgent:()=> 'range-continuation-fixture'})},net:{request:options=>{
    const request=new EventEmitter(),call={options,headers:{}};calls.push(call);
    request.setHeader=(name,value)=>{call.headers[name.toLowerCase()]=value;};
    request.end=()=>process.nextTick(()=>{
      if(errorBeforeHeaders){request.emit('error',new Error('fixture transport failure'));return;}
      const response=new PassThrough();response.statusCode=200;response.headers={'content-type':'video/mp2t',...(errorAfterHeaders?{'content-length':'1000'}:{})};
      request.emit('response',response);
      if(errorAfterHeaders)process.nextTick(()=>request.emit('error',new Error('net::ERR_CONTENT_DECODING_FAILED')));
      else response.end(Buffer.from('fixture-media-bytes'));
    });return request;
  }}};
  vm.runInNewContext('(function(require,module,exports){'+fs.readFileSync(moduleFile,'utf8')+'\n})',{Buffer,URL,console,setTimeout,clearTimeout},{filename:moduleFile})(name=>name==='electron'?electron:name==='./publicMediaUrl'?{assertPublicMediaUrl:async()=>{}}:req(name),module,module.exports);
  return{...module.exports,calls};
}
function get(url,headers={}){return new Promise(resolve=>{
  const chunks=[];let done=false,status;
  const finish=error=>{if(done)return;done=true;resolve({body:Buffer.concat(chunks).toString(),status,error});};
  const req=http.get(url,{headers},res=>{status=res.statusCode;res.on('data',c=>chunks.push(c));res.on('end',()=>finish(null));res.on('aborted',()=>finish('aborted'));res.on('error',()=>finish('response_error'));});
  req.on('error',()=>finish('request_error'));req.setTimeout(2000,()=>{req.destroy();finish('timeout');});
});}
async function run(t,options={},headers={}){
  const fixtureApi=fixture(options),source='https://media.example/segment.ts';
  const proxy=await fixtureApi.createHlsProxy(source,{url:source,referrer:'https://media.example/player',requestHeaders:{Authorization:'fixture-only-authority',Accept:'video/mp2t','Accept-Language':'en'}});
  t.after(()=>proxy.close());const result=await get(proxy.url,headers);return{...fixtureApi,result,proxy};
}
test('partial-fragment Range bypasses compressed cache and preserves exact offset',async t=>{
  const {calls,result}=await run(t,{}, {Range:'bytes=523264-'});
  assert.equal(result.error,null);assert.equal(calls[0].headers.range,'bytes=523264-');assert.equal(calls[0].headers['cache-control'],'no-cache');
  assert.equal(calls[0].headers.authorization,'fixture-only-authority');assert.equal(calls[0].headers.referer,'https://media.example/player');assert.equal(calls[0].options.redirect,'error');assert.equal(calls[0].options.useSessionCookies,true);
});
test('bounded Range keeps its end offset while requesting fresh continuation bytes',async t=>{
  const {calls}=await run(t,{}, {Range:'bytes=64-4095'});assert.equal(calls[0].headers.range,'bytes=64-4095');assert.equal(calls[0].headers['cache-control'],'no-cache');
});
test('ordinary full responses retain their cache and request-context behavior',async t=>{
  const {calls,result}=await run(t);assert.equal(calls[0].headers['cache-control'],undefined);assert.equal(calls[0].headers.range,undefined);assert.equal(result.body,'fixture-media-bytes');assert.equal(result.error,null);
});
test('request error after media headers aborts without appending error text to media bytes',async t=>{
  const {result}=await run(t,{errorAfterHeaders:true});assert.ok(result.error);assert.equal(result.body,'');assert.ok(!result.body.includes('ERR_CONTENT_DECODING_FAILED'));
});
test('request error before headers retains existing HTTP 502 failure behavior',async t=>{
  const {result}=await run(t,{errorBeforeHeaders:true});assert.equal(result.status,502);assert.equal(result.body,'fixture transport failure');assert.equal(result.error,null);
});
test('an unregistered descendant is rejected before any native network request',async t=>{
  const {proxy,calls}=await run(t);const base=proxy.url.replace(/master\.m3u8$/,'');
  const result=await get(base+'proxy?url='+encodeURIComponent('https://foreign.example/segment.ts'));
  assert.equal(result.status,403);assert.equal(calls.length,1);
});
test('a request outside the per-task secret is rejected before native network access',async t=>{
  const {proxy,calls}=await run(t);const url=new URL(proxy.url);url.pathname='/outside/master.m3u8';const result=await get(url.href);assert.equal(result.status,404);assert.equal(calls.length,1);
});
