// Read only bounded ISO-BMFF timing metadata; never decode or rewrite media.
function boxes(data, start = 0, end = data.length) {
  const result = [];
  for (let at = start; at + 8 <= end;) {
    let size = data.readUInt32BE(at), header = 8;
    if (size === 1) {
      if (at + 16 > end) break;
      const big = data.readBigUInt64BE(at + 8); if (big > BigInt(Number.MAX_SAFE_INTEGER)) break;
      size = Number(big); header = 16;
    }
    if (!size) size = end - at;
    if (size < header || at + size > end) break;
    result.push({ type: data.toString('ascii', at + 4, at + 8), start: at + header, end: at + size });
    at += size;
  }
  return result;
}
const children = (data, box) => box ? boxes(data, box.start, box.end) : [];
const find = (nodes, type) => nodes.find(n => n.type === type);
function integer(data, box, offset, bytes = 4) {
  if (!box || box.start + offset + bytes > box.end) throw Error('Incomplete timing metadata');
  const at = box.start + offset;
  if (bytes === 8) { const value = data.readBigUInt64BE(at); if (value > BigInt(Number.MAX_SAFE_INTEGER)) throw Error('Timing out of bounds'); return Number(value); }
  return data.readUInt32BE(at);
}
function editStart(data, nodes) {
  const edit = find(nodes, 'edts'); if (!edit) return 0;
  const list = find(children(data, edit), 'elst');
  if (integer(data, list, 4) !== 1) throw Error('Unsupported edit list');
  const version = data[list.start], wide = version === 1;
  if (version > 1 || integer(data, list, 8, wide ? 8 : 4) !== 0) throw Error('Unsupported timed edit');
  const time = integer(data, list, wide ? 16 : 12, wide ? 8 : 4);
  if ((!wide && time > 0x7fffffff) || integer(data, list, wide ? 24 : 16) !== 0x00010000) throw Error('Unsupported edit rate');
  return time;
}
function trackClock(initialization, handlerType) {
  const data = Buffer.from(initialization), moov = find(boxes(data), 'moov');
  const tracks = children(data, moov).filter(n => n.type === 'trak');
  const audio = [];
  for (const track of tracks) {
    const nodes = children(data, track);
    const mdia = find(nodes, 'mdia'), media = children(data, mdia);
    const handler = find(media, 'hdlr'), mdhd = find(media, 'mdhd'), tkhd = find(nodes, 'tkhd');
    if (!handler || handler.start + 12 > handler.end || data.toString('ascii', handler.start + 8, handler.start + 12) !== handlerType) continue;
    const timescale = integer(data, mdhd, data[mdhd.start] === 1 ? 20 : 12);
    const trackId = integer(data, tkhd, data[tkhd.start] === 1 ? 20 : 12);
    if (!timescale || timescale > 10000000 || !trackId) throw Error('Invalid audio clock');
    audio.push({ timescale, trackId, editStart: editStart(data, nodes) });
  }
  return audio.length === 1 ? audio[0] : null;
}
function trackFragmentEnd(initialization, fragment, handlerType = 'soun') {
  try {
    const clock = trackClock(initialization, handlerType); if (!clock) return null;
    const data = Buffer.from(fragment), moof = find(boxes(data), 'moof');
    const matching = children(data, moof).filter(n => n.type === 'traf').filter(traf => {
      const tfhd = find(children(data, traf), 'tfhd'); return integer(data, tfhd, 4) === clock.trackId;
    });
    if (matching.length !== 1) return null;
    const nodes = children(data, matching[0]), tfhd = find(nodes, 'tfhd'), tfdt = find(nodes, 'tfdt');
    const flags = integer(data, tfhd, 0) & 0xffffff;
    const durationOffset = 8 + (flags & 1 ? 8 : 0) + (flags & 2 ? 4 : 0);
    const defaultDuration = flags & 8 ? integer(data, tfhd, durationOffset) : 0;
    const start = integer(data, tfdt, 4, data[tfdt.start] === 1 ? 8 : 4);
    let duration = 0, totalSamples = 0, presentationEnd = 0;
    for (const run of nodes.filter(n => n.type === 'trun')) {
      const bits = integer(data, run, 0) & 0xffffff, count = integer(data, run, 4);
      totalSamples += count; if (!count || totalSamples > 20000) return null;
      let at = 8 + (bits & 1 ? 4 : 0) + (bits & 4 ? 4 : 0);
      for (let i = 0; i < count; i++) {
        const sampleDuration = bits & 0x100 ? integer(data, run, at) : defaultDuration;
        if (!sampleDuration) return null;
        let composition = 0;
        if (bits & 0x800) {
          const offset = at + (bits & 0x100 ? 4 : 0) + (bits & 0x200 ? 4 : 0) + (bits & 0x400 ? 4 : 0);
          composition = integer(data, run, offset);
          if (data[run.start] === 1 && composition > 0x7fffffff) composition -= 0x100000000;
        }
        presentationEnd = Math.max(presentationEnd, start + duration + composition + sampleDuration);
        duration += sampleDuration;
        at += (bits & 0x100 ? 4 : 0) + (bits & 0x200 ? 4 : 0) + (bits & 0x400 ? 4 : 0) + (bits & 0x800 ? 4 : 0);
        if (at > run.end - run.start) return null;
      }
    }
    return totalSamples && Number.isSafeInteger(start + duration) ? (presentationEnd - clock.editStart) / clock.timescale : null;
  } catch { return null; }
}
const audioFragmentEnd = (initialization, fragment) => trackFragmentEnd(initialization, fragment, 'soun');
module.exports = { audioFragmentEnd, trackFragmentEnd };
