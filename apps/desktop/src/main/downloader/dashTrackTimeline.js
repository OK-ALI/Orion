const { XMLSerializer } = require('@xmldom/xmldom');
const { parseDash, materializeSegments } = require('./dashManifest');
const { trackFragmentEnd } = require('./dashTrackTiming');
function seconds(value) {
  const match = /^PT(?:(\d+)H)?(?:(\d+)M)?(?:(\d+(?:\.\d+)?)S)?$/.exec(value || '');
  return match ? Number(match[1] || 0) * 3600 + Number(match[2] || 0) * 60 + Number(match[3] || 0) : 0;
}
function baseFor(node, root) {
  const chain = []; for (let n = node; n?.nodeType === 1; n = n.parentNode) chain.unshift(n);
  let base = root;
  for (const parent of chain) {
    const child = Array.from(parent.childNodes).find(n => n.nodeType === 1 && n.localName === 'BaseURL');
    if (child) base = new URL(child.textContent.trim(), base).href;
  }
  return base;
}
function render(template, node, number, base) {
  const raw = template.replace(/\$(RepresentationID|Bandwidth|Number)(?:%0(\d{1,2})d)?\$/g, (_, name, width) => {
    const value = name === 'Number' ? String(number) : node.getAttribute(name === 'RepresentationID' ? 'id' : 'bandwidth');
    return width ? value.padStart(Number(width), '0') : value;
  });
  if (raw.includes('$')) throw Error('Unsupported audio template');
  return new URL(raw, base).href;
}
// A static MPD can use the combined A/V duration for slightly shorter tracks.
// Declare a finite track timeline only after two terminal 404s and a measured
// presentation endpoint from its real init/previous fragment. Interior gaps,
// unknown/edit-list timing, missing tracks and authentication errors stay fatal.
async function normalizeDashTracks(text, root, context, fetcher) {
  const doc = parseDash(text); materializeSegments(doc);
  const periods = Array.from(doc.getElementsByTagName('*')).filter(n => n.localName === 'Period');
  if (periods.length !== 1) return { text, corrected: 0 };
  const period = periods[0], total = seconds(period.getAttribute('duration') || doc.documentElement.getAttribute('mediaPresentationDuration'));
  if (!(total > 0 && total < 86400) || seconds(period.getAttribute('start')) !== 0) return { text, corrected: 0 };
  let checked = 0, corrected = 0; const probes = [];
  for (const node of Array.from(period.getElementsByTagName('*')).filter(n => n.localName === 'Representation')) {
    const parent = node.parentNode, mime = node.getAttribute('mimeType') || parent.getAttribute('mimeType') || '';
    const kind = mime.startsWith('audio/') ? 'audio' : mime.startsWith('video/') ? 'video' : node.getAttribute('contentType') || parent.getAttribute('contentType');
    if (!['audio','video'].includes(kind)) continue;
    const template = Array.from(node.childNodes).find(n => n.nodeType === 1 && n.localName === 'SegmentTemplate');
    if (!template || template.getElementsByTagName('*').length || template.hasAttribute('endNumber') || Number(template.getAttribute('presentationTimeOffset') || 0)) continue;
    const duration = Number(template.getAttribute('duration')), scale = Number(template.getAttribute('timescale') || 1), first = Number(template.getAttribute('startNumber') || 1);
    if (![duration, scale, first].every(v => Number.isSafeInteger(v) && v > 0)) continue;
    const step = duration / scale, count = Math.floor(total / step), remainder = total - count * step;
    if (!count || count > 100000 || step > 20 || remainder < 0.001 || remainder > 0.5 || ++checked > 4) continue;
    const base = baseFor(node, root), media = template.getAttribute('media'), initialization = template.getAttribute('initialization');
    if (!media || !initialization || !/\$Number(?:%0\d{1,2}d)?\$/.test(media)) continue;
    const fetch = url => fetcher(url, context, { referer: root, maxBytes: 64 * 1024 });
    const missing = render(media, node, first + count, base);
    const proof = { kind, total, step }; probes.push(proof);
    const tail = await fetch(missing); proof.tail = tail.statusCode; if (tail.statusCode !== 404) continue;
    const again = await fetch(missing); proof.again = again.statusCode; if (again.statusCode !== 404) continue;
    const previous = await fetch(render(media, node, first + count - 1, base));
    const init = await fetch(render(initialization, node, first, base));
    proof.previous = previous.statusCode; proof.initialization = init.statusCode;
    if (![200,206].includes(previous.statusCode) || ![200,206].includes(init.statusCode)) continue;
    const end = trackFragmentEnd(init.body, previous.body, kind === 'audio' ? 'soun' : 'vide'); proof.end = end;
    if (!Number.isFinite(end) || end <= (count - 1) * step || Math.abs(total - end) > 0.5) continue;
    const last = Math.round(end * scale - (count - 1) * duration);
    if (!(last > 0 && last <= duration + scale / 2)) continue;
    template.removeAttribute('duration');
    const timeline = doc.createElementNS(template.namespaceURI, 'SegmentTimeline');
    if (count > 1) { const repeated = doc.createElementNS(template.namespaceURI, 'S'); repeated.setAttribute('t', '0'); repeated.setAttribute('d', String(duration)); repeated.setAttribute('r', String(count - 2)); timeline.appendChild(repeated); }
    const final = doc.createElementNS(template.namespaceURI, 'S'); final.setAttribute('d', String(last)); timeline.appendChild(final); template.appendChild(timeline); corrected++;
  }
  return { text: corrected ? new XMLSerializer().serializeToString(doc.documentElement, { requireWellFormed: true }) : text, corrected, probes };
}
module.exports = { normalizeDashTracks };
