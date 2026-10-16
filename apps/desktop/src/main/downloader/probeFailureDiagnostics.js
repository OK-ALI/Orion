const { looksLikeTextPayload, isKnownVideoMagic } = require("./candidateValidation");
const { transportDeclarations } = require("./hlsAudioAdmission");
const MAX_ERROR_BYTES = 512;
const FAILURE_CLASSES = Object.freeze([
  "invalid_url", "expired_token", "invalid_token", "missing_parameter",
  "access_denied", "rate_limited", "other_http_error",
]);
const PARAMETER_CLASSES = Object.freeze(["none", "empty", "http", "https", "encoded", "relative", "invalid"]);

function mediaUrlParameterKind(input) {
  try {
    const parent = new URL(input);
    if (!parent.searchParams.has("url")) return "none";
    const value = parent.searchParams.get("url");
    if (!value) return "empty";
    if (/^https?%3a%2f%2f/i.test(value)) return "encoded";
    const parsed = new URL(value, "https://diagnostic.invalid/");
    if (!/^https?:\/\//i.test(value)) return parsed.origin === "https://diagnostic.invalid" ? "relative" : "invalid";
    return ["http:", "https:"].includes(parsed.protocol) ? parsed.protocol.slice(0, -1) : "invalid";
  } catch { return "invalid"; }
}

function errorClass(response) {
  const body = Buffer.from(response?.body || []);
  if (!body.length || body.length > MAX_ERROR_BYTES || response?.truncated === true) return "other_http_error";
  let payload;
  try { payload = JSON.parse(body.toString("utf8")); } catch { return "other_http_error"; }
  if (!payload || typeof payload !== "object" || Array.isArray(payload)) return "other_http_error";
  const message = [payload.error, payload.code, payload.message].filter(value => typeof value === "string").join(" ").slice(0, MAX_ERROR_BYTES);
  if (/\b(?:invalid|malformed|bad)\s+(?:media\s+)?url\b/i.test(message)) return "invalid_url";
  if (/\b(?:expired\s+token|token\s+(?:has\s+)?expired)\b/i.test(message)) return "expired_token";
  if (/\b(?:invalid\s+token|token\s+(?:is\s+)?invalid)\b/i.test(message)) return "invalid_token";
  if (/\bmissing\s+(?:required\s+)?(?:parameter|argument|url|token)\b/i.test(message)) return "missing_parameter";
  if (/\b(?:access\s+denied|forbidden|unauthorized)\b/i.test(message)) return "access_denied";
  if (/\b(?:rate\s+limit(?:ed|ing)?|too\s+many\s+requests)\b/i.test(message)) return "rate_limited";
  return "other_http_error";
}

function boundedFailureMetadata(response, { parentUrl, mediaUrl } = {}) {
  if (!(Number(response?.statusCode) >= 400)) return {};
  return {
    failureClass: errorClass(response),
    parentMediaUrlParameter: mediaUrlParameterKind(parentUrl),
    targetMediaUrlParameter: mediaUrlParameterKind(mediaUrl),
  };
}


const MAX_MANIFEST_PREFIX_BYTES = 512;
const REFERENCE_KINDS = Object.freeze(['absolute', 'protocol_relative', 'root_relative', 'path_relative', 'query_relative', 'not_in_prefix']);
const PREFIX_KINDS = Object.freeze(['master', 'media', 'unknown']);
const TARGET_PATH_KINDS = Object.freeze(['plain', 'encoded', 'variable', 'unknown']);
const SELECTION_FLAGS = Object.freeze(['manifestPrefixTruncated', 'manifestPrefixHasMap', 'manifestPrefixHasByteRange', 'manifestPrefixHasVariables', 'manifestPrefixHasKey']);

function boundedSelectionMetadata(response, context = {}) {
  if (!(Number(response?.statusCode) >= 400)) return {};
  const manifest = typeof context.manifest === 'string' ? context.manifest : '';
  const encodedPrefix = Buffer.from(manifest.slice(0, MAX_MANIFEST_PREFIX_BYTES));
  const prefix = encodedPrefix.subarray(0, MAX_MANIFEST_PREFIX_BYTES);
  const text = prefix.toString('utf8');
  const references = text.split(/\r?\n/).flatMap(line => {
    const value = line.trim();
    return value.startsWith('#') ? [...value.matchAll(/\bURI="([^"]+)"/g)].map(match => match[1]) : value ? [value] : [];
  });
  let selectedReferenceKind = 'not_in_prefix', targetPathKind = 'unknown';
  try {
    const target = new URL(context.mediaUrl);
    targetPathKind = /\{\$|%7b(?:\$|%24)/i.test(target.pathname) ? 'variable'
      : /%[a-f\d]{2}/i.test(target.pathname) ? 'encoded' : 'plain';
    const reference = references.find(raw => { try { return new URL(raw, context.parentUrl).href === target.href; } catch { return false; } });
    if (reference) selectedReferenceKind = /^https?:\/\//i.test(reference) ? 'absolute'
      : reference.startsWith('//') ? 'protocol_relative' : reference.startsWith('/') ? 'root_relative'
      : reference.startsWith('?') ? 'query_relative' : 'path_relative';
  } catch {}
  return {
    manifestPrefixBytes: prefix.length,
    manifestPrefixTruncated: manifest.length > MAX_MANIFEST_PREFIX_BYTES || encodedPrefix.length > MAX_MANIFEST_PREFIX_BYTES,
    manifestPrefixKind: /#EXT-X-STREAM-INF:/.test(text) ? 'master' : /#EXTINF:|#EXT-X-MAP:/.test(text) ? 'media' : 'unknown',
    manifestPrefixHasMap: /#EXT-X-MAP:/.test(text),
    manifestPrefixHasByteRange: /#EXT-X-BYTERANGE:|#EXT-X-MAP:[^\r\n]*\bBYTERANGE=/.test(text),
    manifestPrefixHasVariables: /#EXT-X-DEFINE:|\{\$/.test(text),
    manifestPrefixHasKey: /#EXT-X-KEY:/.test(text),
    selectedReferenceKind, targetPathKind,
  };
}

function safeSelectionMetadata(diagnostic) {
  const result = {};
  if (Number.isInteger(diagnostic?.manifestPrefixBytes) && diagnostic.manifestPrefixBytes >= 0 && diagnostic.manifestPrefixBytes <= MAX_MANIFEST_PREFIX_BYTES)
    result.manifestPrefixBytes = diagnostic.manifestPrefixBytes;
  for (const flag of SELECTION_FLAGS) if (typeof diagnostic?.[flag] === 'boolean') result[flag] = diagnostic[flag];
  for (const [key, values] of [['manifestPrefixKind', PREFIX_KINDS], ['selectedReferenceKind', REFERENCE_KINDS], ['targetPathKind', TARGET_PATH_KINDS]])
    if (values.includes(diagnostic?.[key])) result[key] = diagnostic[key];
  return result;
}

const MEDIA_PROBE_KINDS = Object.freeze(["muxed_av", "video_only", "audio_only", "unknown"]);
function boundedMediaProbeMetadata(response, result) {
  if (result?.code !== "not_media") return {};
  const body = Buffer.from(response?.body || []).subarray(0, 4096);
  const streams = transportDeclarations(body);
  return {
    mediaProbeSampleBytes: body.length,
    mediaProbeTextPayload: looksLikeTextPayload(body),
    mediaProbeVideoMagic: isKnownVideoMagic(body),
    mediaProbeTransportKind: streams?.hasVideo ? streams.hasAudio ? "muxed_av" : "video_only"
      : streams?.hasAudio ? "audio_only" : "unknown",
  };
}
function safeMediaProbeMetadata(diagnostic) {
  const result = {};
  const count = diagnostic?.mediaProbeSampleBytes;
  if (Number.isInteger(count) && count >= 0 && count <= 4096) result.mediaProbeSampleBytes = count;
  for (const key of ["mediaProbeTextPayload", "mediaProbeVideoMagic"])
    if (typeof diagnostic?.[key] === "boolean") result[key] = diagnostic[key];
  if (MEDIA_PROBE_KINDS.includes(diagnostic?.mediaProbeTransportKind)) result.mediaProbeTransportKind = diagnostic.mediaProbeTransportKind;
  return result;
}

module.exports = { boundedMediaProbeMetadata, safeMediaProbeMetadata, boundedFailureMetadata, FAILURE_CLASSES, PARAMETER_CLASSES, boundedSelectionMetadata, safeSelectionMetadata };
