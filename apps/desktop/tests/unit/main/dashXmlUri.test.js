const test = require('node:test'), assert = require('node:assert/strict');
const { firstDashChild, firstHlsChild, probeFirstMedia } = require('../../../src/main/downloader/mediaDescendant');
const parent='https://cdn.test/sacdn/path/manifest.mpd?host=origin.test&sc=PRIVATE';
const uri='https://cdn.test/sacdn/path/init.m4s?host=origin.test&amp;sc=PRIVATE';
for(const [label,manifest] of [
 ['Initialization','<MPD><Initialization sourceURL="'+uri+'"/></MPD>'],
 ['SegmentURL','<MPD><SegmentURL media="'+uri+'"/></MPD>'],
 ['template initialization','<MPD><SegmentTemplate initialization="'+uri+'"/></MPD>'],
 ['template media','<MPD><SegmentTemplate media="'+uri+'"/></MPD>'],
]){
 test('DASH '+label+' interprets XML ampersands as URL separators',()=>{
  const child=firstDashChild(parent,manifest);
  assert.equal(child.url,uri.replace('&amp;','&'));
  assert.equal(new URL(child.url).searchParams.has('sc'),true);
  assert.equal(new URL(child.url).searchParams.has('amp;sc'),false);
 });
}
test('DASH BaseURL decodes XML entities before relative resolution',()=>{
 const child=firstDashChild(parent,'<MPD><BaseURL>https://cdn.test/path&amp;folder/</BaseURL><Initialization sourceURL="init.m4s"/></MPD>');
 assert.equal(child.url,'https://cdn.test/path&folder/init.m4s');
});
for(const [name,entity,decoded] of [['quot','&quot;','"'],['apos','&apos;',"'"],['lt','&lt;','<'],['gt','&gt;','>']]){
 test('DASH URI decodes predefined '+name+' without changing percent encoding',()=>{
  const url='https://cdn.test/init.m4s?label=A'+entity+'B&percent=A%26B';
  const child=firstDashChild(parent,'<MPD><Initialization sourceURL="'+url.replace('&percent=','&amp;percent=')+'"/></MPD>');
  assert.equal(child.url,new URL(url.replace(entity,decoded)).href);
  assert.equal(new URL(child.url).searchParams.get('percent'),'A&B');
 });
}
test('percent-encoded XML-looking text remains percent encoded',()=>{
 const child=firstDashChild(parent,'<MPD><Initialization sourceURL="init.m4s?token=A%26amp%3BB"/></MPD>');
 assert.equal(new URL(child.url).searchParams.get('token'),'A&amp;B');
});
test('XML entities decode once rather than recursively',()=>{
 const child=firstDashChild(parent,'<MPD><Initialization sourceURL="init.m4s?label=A&amp;amp;B"/></MPD>');
 assert.equal(child.url,'https://cdn.test/sacdn/path/init.m4s?label=A&amp;B');
});
test('unknown and external entity names stay literal with no resolver',()=>{
 const child=firstDashChild(parent,'<!DOCTYPE MPD [<!ENTITY private SYSTEM "file:///private">]><MPD><Initialization sourceURL="init.m4s?label=&private;"/></MPD>');
 assert.equal(child.url,'https://cdn.test/sacdn/path/init.m4s?label=&private;');
});
test('DASH non-HTTP destinations retain rejection',()=>{
 for(const url of ['file:///private','javascript:alert(1)','data:media;abc'])
  assert.equal(firstDashChild(parent,'<MPD><Initialization sourceURL="'+url+'"/></MPD>'),null);
});
test('HLS URI text and normal selection remain untouched',()=>{
 assert.deepEqual(firstHlsChild('https://cdn.test/root.m3u8','#EXTM3U\n#EXTINF:6,\nsegment.ts?x=A&amp;y=B'),
  {kind:'media',url:'https://cdn.test/segment.ts?x=A&amp;y=B'});
});
test('DASH bounded media check uses the XML-declared URL with its existing request options',async()=>{
 const body='<MPD><Initialization sourceURL="'+uri+'"/></MPD>';
 const candidate={kind:'dash',url:parent,sourceId:'vidlink'};
 const calls=[];
 const result=await probeFirstMedia(candidate,{statusCode:200,body:Buffer.from(body)},async(url,c,options)=>{
  calls.push({url,c,options});
  const missing=!new URL(url).searchParams.has('sc');
  return {statusCode:missing?400:200,headers:{'content-type':missing?'application/json':'application/octet-stream'},
   body:missing?Buffer.from('{"error":"Missing sc"}'):Buffer.from([0,0,0,24,...Buffer.from('ftyp'),0,0,0,0])};
 });
 assert.equal(result.ok,true);
 assert.equal(calls.length,1);
 assert.equal(calls[0].url,uri.replace('&amp;','&'));
 assert.equal(calls[0].c,candidate);
 assert.deepEqual(calls[0].options,{referer:parent,maxBytes:4096});
});
test('DASH unresolved template variables and missing child retain rejection',()=>{
 assert.equal(firstDashChild(parent,'<MPD><SegmentTemplate initialization="$Unsupported$"/></MPD>'),null);
 assert.equal(firstDashChild(parent,'<MPD/>'),null);
});
