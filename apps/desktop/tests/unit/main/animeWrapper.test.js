const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const path = require('node:path');
const {validateAniLinkTarget,animeWrapperResponse} = require('../../../src/main/player/animeWrapper');
const target='https://anilink.cc/watch/123/7?variant=sub&autoplay=true&autonext=false&start=30';
const session='f06e9b1a-c917-437c-b7d9-a5038c1852e9';
const wrapper=()=>new URL('orion-media://player/anilink?src='+encodeURIComponent(target)+'&session='+session);
test('AniLink wrapper accepts only its exact public contract and a load owner',async()=>{
  assert.equal(validateAniLinkTarget(target),target);
  const response=animeWrapperResponse(wrapper());assert.equal(response.status,200);
  const body=await response.text();assert.match(body,/frame-src https:\/\/anilink.cc/);assert.match(body,/orion-anime-frame/);assert.ok(!body.includes('<script'));
  const invalid=wrapper();invalid.searchParams.delete('session');assert.equal(animeWrapperResponse(invalid).status,403);
  for(const bad of [target.replace('https:','http:'),target.replace('anilink.cc','evil.test'),target+'&variant=dub',target+'&redirect=https://evil.test',target.replace('autonext=false','autonext=true'),target.replace('/123/7','/0/7'),target.replace('start=30','start=-1'),target+'#other']) assert.equal(validateAniLinkTarget(bad),null,bad);
});
test('AniLink relay rejects foreign frames, stale ownership and mismatched episodes/variants',()=>{
  const listeners={},sent=[];
  const contentWindow={},frame={isConnected:true,src:target,contentWindow};
  const location=wrapper();
  const scope={require:id=>id==='electron'?{ipcRenderer:{sendToHost:(channel,payload)=>sent.push({channel,payload})}}:null,
    location,URL,document:{getElementById:()=>frame,querySelectorAll:()=>[frame]},addEventListener:(name,fn)=>(listeners[name]??=[]).push(fn)};
  vm.runInNewContext(fs.readFileSync(path.join(__dirname,'../../../src/preload/playerWebviewPreload.js'),'utf8'),scope);
  const valid={origin:'https://anilink.cc',source:contentWindow,data:{type:'anilink-player:progress',payload:{anilistId:123,episodeNumber:7,variant:'sub',position:40,duration:1400}}};
  const fire=e=>listeners.message.forEach(fn=>fn(e));
  for(const bad of [{...valid,origin:'https://evil.test'},{...valid,source:{}},{...valid,data:{...valid.data,payload:{...valid.data.payload,episodeNumber:8}}},{...valid,data:{...valid.data,payload:{...valid.data.payload,variant:'dub'}}}])fire(bad);
  assert.equal(sent.length,0);fire(valid);assert.equal(sent.length,1);assert.equal(sent[0].payload.currentTime,40);assert.equal(sent[0].payload.ownerUrl,location.href);
  frame.src=target.replace('/7?','/8?');fire(valid);assert.equal(sent.length,1);
});

test('AniLink failures retain exact frame ownership and never relay raw provider payloads',()=>{
  const listeners={},sent=[],contentWindow={},frame={isConnected:true,src:target,contentWindow},location=wrapper();
  const scope={require:id=>id==='electron'?{ipcRenderer:{sendToHost:(channel,payload)=>sent.push({channel,payload})}}:null,
    location,URL,document:{getElementById:()=>frame,querySelectorAll:()=>[frame]},addEventListener:(name,fn)=>(listeners[name]??=[]).push(fn)};
  vm.runInNewContext(fs.readFileSync(path.join(__dirname,'../../../src/preload/playerWebviewPreload.js'),'utf8'),scope);
  const fire=e=>listeners.message.forEach(fn=>fn(e));
  const event={origin:'https://anilink.cc',source:contentWindow,data:{type:'anilink-player:error',payload:{message:'untrusted-private-text',url:'https://private.invalid/token'}}};
  for(const bad of [{...event,source:{}},{...event,origin:'https://evil.test'},{...event,data:{...event.data,payload:{episodeNumber:8}}},{...event,data:{...event.data,payload:{variant:'dub'}}}])fire(bad);
  assert.equal(sent.length,0);fire(event);assert.equal(sent.length,1);
  assert.deepEqual(Object.keys(sent[0].payload).sort(),['capturedAt','errorCode','event','ownerUrl']);
  assert.equal(sent[0].payload.errorCode,'provider-unavailable');assert.equal(sent[0].payload.ownerUrl,location.href);
  assert.ok(!JSON.stringify(sent).includes('private'));frame.src=target.replace('/7?','/8?');fire(event);assert.equal(sent.length,1);
});
