const test=require('node:test'),assert=require('node:assert/strict'),Module=require('node:module'),path=require('node:path');
const {createCipheriv}=require('node:crypto');
const native=path.resolve(__dirname,'../../../src/main/downloader');
const streams=require(path.join(native,'streamCandidates'));
const {crc32}=require('../../../src/main/downloader/hlsAudioAdmission');
function sample(audio) {
  const types=audio?[0x1b,0x0f]:[0x1b];
  const table=Buffer.from([2,0xb0,0,0,1,0xc1,0,0,0xe1,0,0xf0,0,...types.flatMap((type,index)=>[type,0xe1,index,0xf0,0]),0,0,0,0]);
  table[2]=table.length-3;table.writeUInt32BE(crc32(table.subarray(0,-4)),table.length-4);
  const bytes=Buffer.alloc(188*8,0xff);
  for(let index=0;index<8;index++){const at=index*188;bytes[at]=0x47;bytes[at+1]=index?1:0x41;bytes[at+2]=0;bytes[at+3]=0x10|index;}
  bytes[4]=0;table.copy(bytes,5);return bytes;
}
async function run(audio,master=false) {
  streams.clearCandidates();
  const capture=streams.beginCaptureSession({sourceId:'vixsrc',mediaIdentity:{mediaType:'tv',mediaId:1396,season:1,episode:2}});
  const root='https://root.example/'+(master?'master':'playlist')+'?token=private';
  const candidate=streams.addCandidate({sessionId:capture.id,url:root,responseHeaders:{'content-type':'application/vnd.apple.mpegurl'}});
  const key=Buffer.from('0123456789abcdef'),cipher=createCipheriv('aes-128-cbc',key,Buffer.alloc(16));
  const data=Buffer.concat([cipher.update(sample(audio)),cipher.final()]);
  const playlist='#EXTM3U\n#EXT-X-KEY:METHOD=AES-128,URI="key"\n#EXTINF:4,\nfirst.ts';
  const calls=[];
  const fetch=async(url,_context,options)=>{
    calls.push({url,limit:options.maxBytes});
    const body=url===root && master?'#EXTM3U\n#EXT-X-MEDIA:TYPE=AUDIO,GROUP-ID="audio",URI="audio.m3u8"\n#EXT-X-STREAM-INF:BANDWIDTH=1000000,AUDIO="audio"\nvideo.m3u8'
      :url===root||url.endsWith('video.m3u8')?playlist:url.endsWith('/key')?key:data;
    return{statusCode:200,headers:{'content-type':'text/html'},body:Buffer.from(body)};
  };
  const original=Module._load;
  Module._load=function(request,parent,isMain){
    if(request==='./hlsProxy'&&parent?.filename===path.join(native,'preflight.js'))return{fetchViaPlayerSession:fetch};
    return original.call(this,request,parent,isMain);
  };
  const file=require.resolve('../../../src/main/downloader/preflight');delete require.cache[file];
  let preflight;try{preflight=require(file).preflightCandidate;}finally{Module._load=original;}
  const info=console.info;console.info=()=>{};
  try{return{result:await preflight(candidate.id),calls};}finally{console.info=info;streams.clearCandidates();}
}
test('encrypted video-only media capture is rejected by the native admission before Ready',async()=>{
  const {result,calls}=await run(false);
  assert.equal(result.ok,false);assert.equal(result.verified,false);assert.equal(result.code,'no_audio');
  assert.equal(result.diagnostic.stage,'first_media');assert.doesNotMatch(JSON.stringify(result),/token=private/);
  assert.deepEqual(calls.map(call=>call.limit),[1048576,4096,17]);
});
test('qualified muxed audio/video keeps the exact bounded native request path',async()=>{
  const {result,calls}=await run(true);assert.equal(result.verified,true);assert.equal(result.isMaster,false);
  assert.deepEqual(calls.map(call=>call.limit),[1048576,4096,17]);
});
test('master with separate audio remains available for existing full-root transfer',async()=>{
  const {result,calls}=await run(false,true);assert.equal(result.verified,true);assert.equal(result.isMaster,true);
  assert.deepEqual(calls.map(call=>call.limit),[1048576,1048576,4096,17]);
});
