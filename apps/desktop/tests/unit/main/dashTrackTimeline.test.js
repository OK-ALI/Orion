const test=require('node:test'),assert=require('node:assert/strict');
const {audioFragmentEnd}=require('../../../src/main/downloader/dashTrackTiming');
const {normalizeDashTracks}=require('../../../src/main/downloader/dashTrackTimeline');
function box(type,...parts){const body=Buffer.concat(parts),head=Buffer.alloc(8);head.writeUInt32BE(body.length+8);head.write(type,4);return Buffer.concat([head,body]);}
function media(handler='soun',edit=null){
 const tkhd=Buffer.alloc(24);tkhd.writeUInt32BE(1,12);const mdhd=Buffer.alloc(24);mdhd.writeUInt32BE(48000,12);const hdlr=Buffer.alloc(12);hdlr.write(handler,8);
 const edits=[];if(edit){const elst=Buffer.alloc(20);elst.writeUInt32BE(edit.count||1,4);elst.writeInt32BE(edit.start,12);elst.writeUInt32BE(edit.rate??0x00010000,16);edits.push(box('edts',box('elst',elst)));}
 const init=box('moov',box('trak',box('tkhd',tkhd),...edits,box('mdia',box('mdhd',mdhd),box('hdlr',hdlr))));
 const tfhd=Buffer.alloc(12);tfhd.writeUInt32BE(8);tfhd.writeUInt32BE(1,4);tfhd.writeUInt32BE(480,8);
 const tfdt=Buffer.alloc(8);tfdt.writeUInt32BE(15*48000,4);const trun=Buffer.alloc(8);trun.writeUInt32BE(500,4);
 return {init,fragment:box('moof',box('traf',box('tfhd',tfhd),box('tfdt',tfdt),box('trun',trun)))};
}
const xml=(type='audio',duration='PT20.3S')=>`<MPD type="static" mediaPresentationDuration="${duration}"><Period><AdaptationSet contentType="${type}"><Representation id="1" bandwidth="100"><SegmentTemplate media="seg-$Number$.m4s" initialization="init.mp4" timescale="1000" duration="5000" startNumber="1"/></Representation></AdaptationSet></Period></MPD>`;
test('audio endpoint comes from actual bounded mdhd/tfdt/trun timing, not file length or MPD guesses',()=>{
 const value=media();assert.equal(audioFragmentEnd(value.init,value.fragment),20);
 assert.equal(audioFragmentEnd(media('vide').init,value.fragment),null);
 assert.equal(audioFragmentEnd(value.init,value.fragment.subarray(0,30)),null);
 const huge=Buffer.from(value.fragment);huge.writeUInt32BE(0xffffffff,huge.length-4);assert.equal(audioFragmentEnd(value.init,huge),null);
});
test('two audio-tail 404s plus actual decode end produce an explicit finite audio timeline',async()=>{
 const actual=media(),calls=[];const result=await normalizeDashTracks(xml(),'https://cdn.example/master.mpd',{},async url=>{calls.push(new URL(url).pathname);return url.endsWith('seg-5.m4s')?{statusCode:404,body:Buffer.alloc(0)}:{statusCode:200,body:url.endsWith('init.mp4')?actual.init:actual.fragment};});
 assert.equal(result.corrected,1);assert.match(result.text,/<SegmentTimeline><S t="0" d="5000" r="2"\/><S d="5000"\/><\/SegmentTimeline>/);
 assert.doesNotMatch(result.text,/<SegmentTemplate[^>]* duration=/);assert.deepEqual(calls,['/seg-5.m4s','/seg-5.m4s','/seg-4.m4s','/init.mp4']);
});
for(const control of [
 {name:'a video declaration with audio bytes',type:'video'}, {name:'a multi-second missing tail',duration:'PT23.3S'},
 {name:'HTTP authentication failure',status:403},{name:'HTTP transient failure',status:503},
 {name:'a present final segment',status:200},{name:'unknown fragment timing',bad:true},
 {name:'video bytes labeled as audio',video:true},
])test('never shortens '+control.name,async()=>{
 const actual=media(control.video?'vide':'soun');const result=await normalizeDashTracks(xml(control.type,control.duration),'https://cdn.example/master.mpd',{},async url=>url.endsWith('seg-5.m4s')?{statusCode:control.status||404,body:Buffer.alloc(0)}:{statusCode:200,body:control.bad?Buffer.from('unknown'):url.endsWith('init.mp4')?actual.init:actual.fragment});assert.equal(result.corrected,0);
});

test('video timeline correction requires real video timing, including composition offsets',async()=>{
 const actual=media('vide');const result=await normalizeDashTracks(xml('video'),'https://cdn.example/master.mpd',{},async url=>url.endsWith('seg-5.m4s')?{statusCode:404,body:Buffer.alloc(0)}:{statusCode:200,body:url.endsWith('init.mp4')?actual.init:actual.fragment});
 assert.equal(result.corrected,1);assert.equal(result.probes[0].kind,'video');assert.equal(result.probes[0].end,20);
});
test('video composition offsets affect the measured endpoint, and truncated timing is rejected',()=>{
 const actual=media('vide'),tfhd=Buffer.alloc(12);tfhd.writeUInt32BE(8);tfhd.writeUInt32BE(1,4);tfhd.writeUInt32BE(480,8);
 const tfdt=Buffer.alloc(8);tfdt.writeUInt32BE(48000,4);const run=Buffer.alloc(16);run.writeUInt32BE(0x01000800);run.writeUInt32BE(2,4);run.writeInt32BE(480,8);run.writeInt32BE(-480,12);
 const fragment=box('moof',box('traf',box('tfhd',tfhd),box('tfdt',tfdt),box('trun',run)));
 const {trackFragmentEnd}=require('../../../src/main/downloader/dashTrackTiming');assert.equal(trackFragmentEnd(actual.init,fragment,'vide'),1.02);
 assert.equal(trackFragmentEnd(actual.init,fragment.subarray(0,-1),'vide'),null);
});

test('single rate-one untimed MP4 edit maps presentation time; empty, multiple and non-unit edits remain unsupported',()=>{
 const {trackFragmentEnd}=require('../../../src/main/downloader/dashTrackTiming');
 const actual=media('vide',{start:1024});assert.equal(trackFragmentEnd(actual.init,actual.fragment,'vide'),20-1024/48000);
 for(const edit of [{start:-1},{start:1024,count:2},{start:1024,rate:0}]){const invalid=media('vide',edit);assert.equal(trackFragmentEnd(invalid.init,invalid.fragment,'vide'),null);}
});
