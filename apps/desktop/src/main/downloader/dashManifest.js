// Rewrite a finite DASH document into opaque, task-local media routes.
const { DOMParser, XMLSerializer } = require('@xmldom/xmldom');
const MAX_MANIFEST_BYTES = 1024 * 1024;
const ELEMENTS = new Set(['MPD', 'Period', 'AdaptationSet', 'Representation']);
const URI_ATTRIBUTES = { SegmentTemplate: ['initialization', 'media', 'index'],
  SegmentURL: ['media', 'index'], Initialization: ['sourceURL'], RepresentationIndex: ['sourceURL'] };
function invalid(code = 'dash_invalid') { const error = new Error('Unsupported or invalid DASH manifest'); error.code = code; throw error; }
function publicShape(raw, base) {
  const url = new URL(raw, base);
  if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password || url.hash) invalid();
  return url.href;
}
function parseDash(text) {
  if (Buffer.byteLength(text) > MAX_MANIFEST_BYTES || /<!DOCTYPE|<!ENTITY|<\?/i.test(text.replace(/^\s*<\?xml[^?]*\?>/, ''))) invalid();
  const doc = new DOMParser({ onError: () => invalid() }).parseFromString(text, 'application/xml');
  if (doc.documentElement?.localName !== 'MPD') invalid();
  const nodes = [...Array.from(doc.getElementsByTagName('*'))];
  if (nodes.length > 30000 || doc.documentElement.getAttribute('type') === 'dynamic') invalid();
  let repeatedSegments = 0;
  for (const node of nodes) {
    if (node.localName === 'S' && node.parentNode?.localName === 'SegmentTimeline') {
      const repeat = Number(node.getAttribute('r') || 0);
      if (!Number.isSafeInteger(repeat) || repeat < 0 || (repeatedSegments += repeat + 1) > 200000) invalid('dash_expansion_limit');
    }
    if (['ContentProtection', 'Location', 'PatchLocation', 'UTCTiming'].includes(node.localName)) invalid();
    for (const attr of Array.from(node.attributes || [])) {
      if (attr.name === 'xml:base' || attr.name.startsWith('xlink:')) invalid();
    }
  }
  return doc;
}
// Make inherited segment declarations explicit before removing BaseURL nodes.
// A Representation may override its base while inheriting the adaptation template.
function materializeSegments(doc) {
  let budget = 30000;
  const declarations = new Set(['SegmentTemplate', 'SegmentList', 'SegmentBase']);
  function walk(node, inherited, depth) {
    if (depth > 32) invalid();
    const children = Array.from(node.childNodes || []).filter(n => n.nodeType === 1);
    const own = children.find(n => declarations.has(n.localName));
    let declaration = own || inherited;
    if (own && inherited && own.localName === inherited.localName) {
      budget -= inherited.getElementsByTagName('*').length + own.getElementsByTagName('*').length + 2;
      if (budget < 0) invalid('dash_expansion_limit');
      declaration = inherited.cloneNode(true);
      for (const attr of Array.from(own.attributes)) declaration.setAttribute(attr.name, attr.value);
      for (const child of Array.from(own.childNodes).filter(n => n.nodeType === 1)) {
        for (const previous of Array.from(declaration.childNodes).filter(n => n.nodeType === 1 && n.localName === child.localName)) declaration.removeChild(previous);
        declaration.appendChild(child.cloneNode(true));
      }
    }
    if (node.localName === 'Representation' && declaration) {
      const size = declaration.getElementsByTagName('*').length + 1;
      budget -= size; if (budget < 0) invalid('dash_expansion_limit');
      if (own) node.removeChild(own);
      node.appendChild(declaration.cloneNode(true));
    }
    for (const child of children) if (ELEMENTS.has(child.localName)) walk(child, declaration, depth + 1);
  }
  walk(doc.documentElement, null, 0);
}
function rewriteDash(text, rootUrl, proxyBase) {
  const doc = parseDash(text), routes = new Map();
  materializeSegments(doc);
  const representationIds = new Set(), bandwidths = new Set();
  for (const node of Array.from(doc.getElementsByTagName('*'))) {
    if (node.localName !== 'Representation') continue;
    representationIds.add(node.getAttribute('id'));
    bandwidths.add(node.getAttribute('bandwidth'));
  }
  function register(raw, base) {
    if (routes.size >= 30000 || raw.length > 8192) invalid('dash_uri_limit');
    const parts = [], slots = [];
    let cursor = 0;
    for (const match of raw.matchAll(/\$\$|\$(RepresentationID|Bandwidth|Number|Time)(%0\d{1,2}d)?\$/g)) {
      parts.push(raw.slice(cursor, match.index));
      if (match[0] === '$$') parts[parts.length - 1] += '$';
      else { slots.push({ name: match[1], token: match[0] }); parts.push(null); }
      cursor = match.index + match[0].length;
    }
    const tail = raw.slice(cursor);
    if (parts.filter(v => v !== null).some(v => v.includes('$')) || tail.includes('$') || slots.length > 8) invalid('dash_template');
    parts.push(tail);
    const token = String(routes.size), local = `${proxyBase}/asset/${token}`;
    routes.set(token, { parts, slots, base });
    return local + slots.map(slot => '/' + slot.token).join('') + '/media';
  }
  function visit(node, inherited, depth) {
    if (depth > 32) invalid();
    const children = Array.from(node.childNodes || []).filter(n => n.nodeType === 1);
    const bases = children.filter(n => n.localName === 'BaseURL');
    // Multiple alternatives require a deterministic representation choice. Keep
    // the first declared alternative, without broadening its destination scope.
    const base = bases.length ? publicShape(bases[0].textContent.trim(), inherited) : inherited;
    for (const child of bases) node.removeChild(child);
    if (ELEMENTS.has(node.localName)) {
      const declaration = children.some(n => ['SegmentTemplate', 'SegmentList', 'SegmentBase'].includes(n.localName));
      if (node.localName === 'Representation' && base !== rootUrl && !new URL(base).pathname.endsWith('/') &&
        (!declaration || children.some(n => n.localName === 'SegmentBase'))) {
        const replacement = doc.createElementNS(node.namespaceURI, 'BaseURL');
        replacement.textContent = register(base, inherited); node.insertBefore(replacement, node.firstChild);
      }
    }
    for (const attr of URI_ATTRIBUTES[node.localName] || []) {
      if (node.hasAttribute(attr)) node.setAttribute(attr, register(node.getAttribute(attr), base));
    }
    for (const child of children) if (child.localName !== 'BaseURL') visit(child, base, depth + 1);
  }
  visit(doc.documentElement, rootUrl, 0);
  if (!routes.size) invalid('dash_no_routes');
  return {
    body: new XMLSerializer().serializeToString(doc.documentElement, { requireWellFormed: true }),
    resolve(pathname) {
      const match = pathname.match(/^\/asset\/(\d+)((?:\/[^/]+)*)\/media$/);
      const route = match && routes.get(match[1]);
      if (!route) return null;
      const values = match[2] ? match[2].slice(1).split('/').map(v => decodeURIComponent(v)) : [];
      if (values.length !== route.slots.length) return null;
      for (let i = 0; i < values.length; i++) {
        const { name } = route.slots[i], value = values[i];
        if (name === 'RepresentationID' ? !representationIds.has(value)
          : name === 'Bandwidth' ? !bandwidths.has(value) : !/^\d{1,20}$/.test(value)) return null;
      }
      let i = 0;
      return publicShape(route.parts.map(p => p === null ? values[i++] : p).join(''), route.base);
    },
  };
}
module.exports = { MAX_MANIFEST_BYTES, parseDash, rewriteDash, materializeSegments };
