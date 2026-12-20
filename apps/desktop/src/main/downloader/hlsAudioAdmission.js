// Inspect only complete, recognized, CRC-valid PMT declarations from the existing bounded sample.
const VIDEO = new Set([0x01, 0x02, 0x10, 0x1b, 0x24]);
const AUDIO = new Set([0x03, 0x04, 0x0f, 0x11, 0x81, 0x87]);
const METADATA = new Set([0x05, 0x15, 0x86]);
function crc32(bytes) {
  let crc = 0xffffffff;
  for (const byte of bytes) {
    crc ^= byte << 24;
    for (let bit = 0; bit < 8; bit++) crc = (crc << 1) ^ ((crc & 0x80000000) ? 0x04c11db7 : 0);
  }
  return crc >>> 0;
}
function transportDeclarations(input) {
  const bytes = Buffer.isBuffer(input) ? input.subarray(0, 4096) : Buffer.from(input || []).subarray(0, 4096);
  for (let offset = 0; offset < Math.min(188, bytes.length); offset++) {
    if (![0,1,2,3].every(index => bytes[offset + index * 188] === 0x47)) continue;
    for (let at = offset; at + 188 <= bytes.length; at += 188) {
      if (!(bytes[at + 1] & 0x40) || (bytes[at + 1] & 0x80) || (bytes[at + 3] & 0xc0)) continue;
      const adaptation = (bytes[at + 3] >> 4) & 3;
      if (!(adaptation & 1)) continue;
      let payload = at + 4 + (adaptation & 2 ? 1 + bytes[at + 4] : 0);
      if (payload >= at + 188) continue;
      payload += 1 + bytes[payload];
      if (payload + 12 > at + 188 || bytes[payload] !== 2 || !(bytes[payload + 1] & 0x80)) continue;
      const length = ((bytes[payload + 1] & 15) << 8) | bytes[payload + 2];
      const end = payload + 3 + length;
      if (length < 13 || end > at + 188 || !(bytes[payload + 5] & 1)
        || bytes[payload + 6] !== 0 || bytes[payload + 7] !== 0 || crc32(bytes.subarray(payload, end)) !== 0) continue;
      let stream = payload + 12 + (((bytes[payload + 10] & 15) << 8) | bytes[payload + 11]);
      const types = [];
      while (stream + 5 <= end - 4) {
        types.push(bytes[stream]);
        const descriptorLength = ((bytes[stream + 3] & 15) << 8) | bytes[stream + 4];
        stream += 5 + descriptorLength;
      }
      if (!types.length || stream !== end - 4 || types.some(type => !VIDEO.has(type) && !AUDIO.has(type) && !METADATA.has(type))) return null;
      return { hasVideo: types.some(type => VIDEO.has(type)), hasAudio: types.some(type => AUDIO.has(type)) };
    }
    return null;
  }
  return null;
}
function videoOnlyMediaCapture(root, declarations) {
  // A master may reference separate audio. Unknown/partial/private declarations keep the existing path.
  return root?.kind === 'hls' && root.isMaster === false
    && declarations?.hasVideo === true && declarations.hasAudio === false;
}
module.exports = { crc32, transportDeclarations, videoOnlyMediaCapture };
