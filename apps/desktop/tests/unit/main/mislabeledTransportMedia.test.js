const test=require('node:test'),assert=require('node:assert/strict'),path=require('node:path'),Module=require('node:module');
const native=path.resolve(__dirname,'../../../src/main/downloader');
const {inspectMediaProbe:inspect,inspectDirectProbe:direct}=require(path.join(native,'candidateValidation'));
const streams=require(path.join(native,'streamCandidates')),{crc32}=require(path.join(native,'hlsAudioAdmission'));
let fixtureFetch=null,preflight;
const file=require.resolve(path.join(native,'preflight')),originalLoad=Module._load;
Module._load=function(request,parent,isMain){
 if(request==='./hlsProxy'&&parent?.filename===file)return {fetchViaPlayerSession:(...args)=>fixtureFetch(...args)};
 return originalLoad.call(this,request,parent,isMain);
};
delete require.cache[file];
try{preflight=require(file).preflightCandidate;}finally{Module._load=originalLoad;}
function ts(types=[0x1b,0x0f]){
 const table=Buffer.from([2,0xb0,0,0,1,0xc1,0,0,0xe1,0,0xf0,0,...types.flatMap((type,index)=>[type,0xe1,index,0xf0,0]),0,0,0,0]);
 table[2]=table.length-3;table.writeUInt32BE(crc32(table.subarray(0,-4)),table.length-4);
 const body=Buffer.alloc(188*8,0xff);for(let i=0;i<8;i++){const at=i*188;body[at]=0x47;body[at+1]=i?1:0x41;body[at+2]=0;body[at+3]=0x10|i;}
 body[4]=0;table.copy(body,5);return body;
}
const response=(body,contentType='text/html',statusCode=200)=>({body,statusCode,headers:{'content-type':contentType}});
for(const contentType of ['text/html','TEXT/HTML','text/html; charset=utf-8'])test('accepts positively recognized muxed media despite '+contentType,()=>assert.equal(inspect(response(ts(),contentType)).verified,true));
for(const prefix of ['<!doctype html><html>','<html>','<?xml version="1"?>','{"error":"denied"}','WEBVTT\n'])test('keeps document prefix rejected '+prefix.slice(0,7),()=>assert.equal(inspect(response(Buffer.concat([Buffer.from(prefix),ts()]))).code,'not_media'));
for(const [name,body] of [['unknown binary',Buffer.alloc(4096)],['video only',ts([0x1b])],['audio only',ts([0x0f])],['private stream',ts([0x1b,0x06])],['truncated declaration',ts().subarray(0,20)]])test('does not exempt '+name,()=>assert.equal(inspect(response(body)).code,'not_media'));
test('requires a valid CRC and a declaration inside the existing 4096-byte bound',()=>{
 const damaged=ts();damaged[18]^=1;
 for(const body of [damaged,Buffer.concat([Buffer.alloc(4096),ts()])])assert.equal(inspect(response(body)).code,'not_media');
});
test('does not exempt other document MIME types or non-200 responses',()=>{
 for(const type of ['text/plain','application/json','application/xml','text/vtt','text/htmlx'])assert.equal(inspect(response(ts(),type)).code,'not_media');
 for(const status of [0,206,302,400,403,429,500])assert.equal(inspect(response(ts(),'text/html',status)).ok,false);
});
test('retains direct-file rejection and normal media admission',()=>{
 assert.equal(direct(response(ts()),{url:'https://media.example/movie.mp4'}).code,'not_video');
 assert.equal(inspect(response(ts(),'video/mp2t')).verified,true);
 assert.equal(inspect(response(Buffer.alloc(0))).code,'empty_media');
});
test('full native preflight reaches Ready using the same bounded requests and existing audio admission',async()=>{
 streams.clearCandidates();const capture=streams.beginCaptureSession({sourceId:'vidsrc-ir',mediaIdentity:{mediaType:'tv',mediaId:1396,season:1,episode:6}});
 const root='https://media.example/playlist.m3u8',candidate=streams.addCandidate({sessionId:capture.id,url:root,responseHeaders:{'content-type':'application/vnd.apple.mpegurl'}}),calls=[];
 fixtureFetch=async(url,context,options)=>{calls.push({url,context,options});return url===root?response(Buffer.from('#EXTM3U\n#EXTINF:5,\nsegment.ts\n'),'application/vnd.apple.mpegurl'):response(ts());};
 const info=console.info;console.info=()=>{};
 try{const result=await preflight(candidate.id);assert.equal(result.verified,true);assert.equal(result.strategy,'hls-proxy');assert.equal(result.isMaster,false);assert.deepEqual(calls.map(call=>call.options.maxBytes),[1048576,4096]);assert.equal(calls[1].options.referer,root);}
 finally{console.info=info;streams.clearCandidates();fixtureFetch=null;}
});
