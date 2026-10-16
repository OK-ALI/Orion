const test = require('node:test'), assert = require('node:assert/strict');
const { crc32, transportDeclarations, videoOnlyMediaCapture } = require('../../../src/main/downloader/hlsAudioAdmission');
function sample(types, prefix = 0) {
  const table = Buffer.from([2,0xb0,0,0,1,0xc1,0,0,0xe1,0,0xf0,0,
    ...types.flatMap((type,index) => [type,0xe1,index,0xf0,0]),0,0,0,0]);
  const length = table.length - 3; table[1] |= length >> 8; table[2] = length & 255;
  table.writeUInt32BE(crc32(table.subarray(0,-4)), table.length - 4);
  const result = Buffer.alloc(prefix + 188 * 8, 0xff);
  for (let index=0;index<8;index++) {
    const at=prefix+index*188;
    result[at]=0x47;result[at+1]=index === 0 ? 0x41 : 0x01;result[at+2]=0;result[at+3]=0x10|index;
  }
  result[prefix+4]=0;table.copy(result,prefix+5);
  return result;
}
test('video-only complete PMT is detected before a media playlist can become Ready',()=>{
  const streams=transportDeclarations(sample([0x1b]));
  assert.deepEqual(streams,{hasVideo:true,hasAudio:false});
  assert.equal(videoOnlyMediaCapture({kind:'hls',isMaster:false},streams),true);
});
for (const audio of [0x03,0x0f,0x11,0x81,0x87]) test('muxed audio type '+audio+' preserves qualified admission',()=>{
  const streams=transportDeclarations(sample([0x1b,audio]));
  assert.deepEqual(streams,{hasVideo:true,hasAudio:true});
  assert.equal(videoOnlyMediaCapture({kind:'hls',isMaster:false},streams),false);
});
test('a master with separately carried audio is not rejected for its video child',()=>{
  assert.equal(videoOnlyMediaCapture({kind:'hls',isMaster:true},transportDeclarations(sample([0x1b]))),false);
});
test('truncated, damaged and unknown/private PMTs preserve the existing checks',()=>{
  const damaged=sample([0x1b]);damaged[18]^=1;
  for (const input of [undefined,null,damaged,sample([0x1b]).subarray(0,20),sample([0x1b,0x06]),Buffer.alloc(4096)]) {
    assert.equal(transportDeclarations(input),null);
    assert.equal(videoOnlyMediaCapture({kind:'hls',isMaster:false},transportDeclarations(input)),false);
  }
});
test('leading transport prefix and metadata do not hide a coherent video-only PMT',()=>{
  assert.deepEqual(transportDeclarations(sample([0x24,0x15],12)),{hasVideo:true,hasAudio:false});
});
test('non-HLS and unknown-root cases remain untouched',()=>{
  for(const root of [{kind:'direct',isMaster:false},{kind:'dash',isMaster:false},{kind:'hls'}])
    assert.equal(videoOnlyMediaCapture(root,{hasVideo:true,hasAudio:false}),false);
});
