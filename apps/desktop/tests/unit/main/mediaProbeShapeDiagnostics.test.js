const test=require('node:test'),assert=require('node:assert/strict');
const {boundedMediaProbeMetadata:metadata,safeMediaProbeMetadata:safe}=require('../../../src/main/downloader/probeFailureDiagnostics');
const {safeRecord}=require('../../../src/main/downloader/preflightDiagnostics'),{probeFirstMedia}=require('../../../src/main/downloader/mediaDescendant');
const {crc32}=require('../../../src/main/downloader/hlsAudioAdmission');
const failure={ok:false,code:'not_media'},response=body=>({statusCode:200,headers:{'content-type':'text/html'},body});
function ts(types){
  const table=Buffer.from([2,0xb0,0,0,1,0xc1,0,0,0xe1,0,0xf0,0,...types.flatMap((type,index)=>[type,0xe1,index,0xf0,0]),0,0,0,0]);
  const length=table.length-3;table[1]|=length>>8;table[2]=length&255;table.writeUInt32BE(crc32(table.subarray(0,-4)),table.length-4);
  const body=Buffer.alloc(188*8,0xff);for(let i=0;i<8;i++){const at=i*188;body[at]=0x47;body[at+1]=i?1:0x41;body[at+2]=0;body[at+3]=0x10|i;}
  body[4]=0;table.copy(body,5);return body;
}
test('success does not inspect response bytes',()=>{const response=new Proxy({}, {get(){throw Error('Unexpected inspection')}});assert.deepEqual(JSON.parse(JSON.stringify(metadata(response,{ok:true,verified:true}))),{});});
test('HTTP and encrypted rejection paths are not reclassified',()=>{for(const code of ['http_403','invalid_hls_key','drm'])assert.deepEqual(JSON.parse(JSON.stringify(metadata(response(Buffer.from('SECRET')),{code}))),{});});
for(const prefix of ['<!doctype html><html>PRIVATE TOKEN','<?xml version="1"?>PRIVATE','{"secret":"PRIVATE"}','WEBVTT\nPRIVATE'])test('classifies document prefix without recording it: '+prefix.slice(0,8),()=>{
 const result=metadata(response(Buffer.from(prefix)),failure);assert.equal(result.mediaProbeTextPayload,true);assert.equal(result.mediaProbeVideoMagic,false);assert.equal(result.mediaProbeTransportKind,'unknown');assert.doesNotMatch(JSON.stringify(result),/PRIVATE|TOKEN|secret|doctype/);
});
for(const [types,kind] of [[[0x1b,0x0f],'muxed_av'],[[0x1b],'video_only'],[[0x0f],'audio_only']])test('records only CRC-valid transport declaration class '+kind,()=>{const result=metadata(response(ts(types)),failure);assert.equal(result.mediaProbeTextPayload,false);assert.equal(result.mediaProbeTransportKind,kind);});
test('damaged and unrecognized declarations remain unknown',()=>{const damaged=ts([0x1b,0x0f]);damaged[18]^=1;for(const body of [damaged,ts([0x1b,0x06]),Buffer.alloc(4096)])assert.equal(metadata(response(body),failure).mediaProbeTransportKind,'unknown');});
test('sample classification is limited to 4096 already received bytes',()=>{const body=Buffer.concat([Buffer.alloc(4096),ts([0x1b,0x0f])]);const result=metadata(response(body),failure);assert.equal(result.mediaProbeSampleBytes,4096);assert.equal(result.mediaProbeTransportKind,'unknown');});
test('known MP4 magic is a boolean, not body contents',()=>{const body=Buffer.alloc(32);body.write('ftyp',4);const result=metadata(response(body),failure);assert.equal(result.mediaProbeVideoMagic,true);assert.doesNotMatch(JSON.stringify(result),/ftyp/);});
test('safe logging rejects arbitrary flags, counts and strings',()=>{assert.deepEqual(JSON.parse(JSON.stringify(safe({mediaProbeSampleBytes:4097,mediaProbeTextPayload:'SECRET',mediaProbeVideoMagic:[],mediaProbeTransportKind:'https://SECRET'}))),{});});
test('safeRecord publishes shape only for not_media failure',()=>{const diagnostic=metadata(response(ts([0x1b,0x0f])),failure);const bad=safeRecord(null,null,{...failure,diagnostic});assert.equal(bad.mediaProbeTransportKind,'muxed_av');for(const result of [{ok:true,verified:true,diagnostic},{code:'http_403',diagnostic}])assert.equal('mediaProbeSampleBytes' in safeRecord(null,null,result),false);});
test('first-media wiring preserves request options, count and rejection',async()=>{
  const candidate={url:'https://media.test/master.m3u8',kind:'hls'},root={body:Buffer.from('#EXTM3U\n#EXTINF:5,\nsegment.ts\n')},requests=[];
  const result=await probeFirstMedia(candidate,root,async(url,context,options)=>{requests.push({url,context,options});return response(ts([0x1b]));});
  assert.equal(result.ok,false);assert.equal(result.code,'not_media');assert.equal(result.diagnostic.mediaProbeTransportKind,'video_only');
  assert.equal(requests.length,1);assert.equal(requests[0].context,candidate);assert.equal(requests[0].url,'https://media.test/segment.ts');assert.equal(requests[0].options.maxBytes,4096);assert.equal(requests[0].options.referer,candidate.url);
});

test('encrypted media success and rejection retain their existing paths without byte-shape logging',async()=>{
  const {createCipheriv}=require('node:crypto');
  const candidate={url:'https://media.test/master.m3u8',kind:'hls'};
  const root={body:Buffer.from('#EXTM3U\n#EXT-X-KEY:METHOD=AES-128,URI="key",IV=0x01\n#EXTINF:5,\nsegment.ts\n')};
  const key=Buffer.alloc(16,7),iv=Buffer.alloc(16);iv[15]=1;
  for(const plaintext of [ts([0x1b,0x0f]),Buffer.alloc(1504)]){
    const cipher=createCipheriv('aes-128-cbc',key,iv);cipher.setAutoPadding(false);
    const ciphertext=Buffer.concat([cipher.update(plaintext),cipher.final()]),requests=[];
    const result=await probeFirstMedia(candidate,root,async(url,context,options)=>{
      requests.push({url,context,options});
      return url.endsWith('/key')?{statusCode:200,headers:{},body:key}:response(ciphertext);
    });
    assert.equal(result.ok,plaintext[0]===0x47);
    if(!result.ok)assert.equal(result.code,'not_media');
    assert.equal(Object.keys(result.diagnostic).some(name=>name.startsWith('mediaProbe')),false);
    assert.equal(requests.length,2);assert.equal(requests[0].options.maxBytes,4096);
    assert.equal(requests[1].options.maxBytes,17);assert.equal(requests[1].context,candidate);
  }
});
