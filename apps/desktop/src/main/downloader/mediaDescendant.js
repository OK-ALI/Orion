// Select one real media request without exposing manifest URLs to the renderer.
const { transportDeclarations } = require("./hlsAudioAdmission");
const { inspectHlsProbe, inspectMediaProbe } = require("./candidateValidation");
const { inspectEncryptedHlsProbe } = require("./encryptedHlsProbe");
const { hasObservedRequestContext } = require("./streamCandidates");
const { boundedMediaProbeMetadata, boundedFailureMetadata, boundedSelectionMetadata } = require("./probeFailureDiagnostics");
const MANIFEST_PROBE_BYTES = 1024 * 1024;
const MEDIA_PROBE_BYTES = 4096;
function resolveChild(parent, raw) {
  try {
    const url = new URL(raw, parent);
    return ["http:", "https:"].includes(url.protocol) ? url.href : null;
  } catch {
    return null;
  }
}

function firstHlsChild(parent, body, isObserved = () => false) {
  const lines = String(body || "").split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
  const master = lines.some((line) => line.startsWith("#EXT-X-STREAM-INF:"));
  if (master) {
    const variants = lines.flatMap((line, index) => {
      if (!line.startsWith("#EXT-X-STREAM-INF:")) return [];
      const next = lines.slice(index + 1).find((entry) => !entry.startsWith("#"));
      return next ? [resolveChild(parent, next)] : [];
    }).filter(Boolean);
    const url = variants.find(isObserved) || variants[0];
    return url ? { kind: "playlist", url } : null;
  }
  const initialization = lines.find((line) => line.startsWith("#EXT-X-MAP:"))?.match(/URI="([^"]+)"/i)?.[1];
  const segments = [initialization, ...lines.filter((line) => !line.startsWith("#"))]
    .filter(Boolean).map((line) => resolveChild(parent, line)).filter(Boolean);
  const url = segments.find(isObserved) || segments[0];
  return url ? { kind: "media", url } : null;
}

// Decode only XML's five predefined entities, once, in DASH URI text.
// Percent-encoded URLs and undeclared/external entities stay unchanged.
function dashUriText(value) {
  if (typeof value !== "string") return value;
  const entities = { amp: "&", quot: '"', apos: "'", lt: "<", gt: ">" };
  return value.replace(/&(amp|quot|apos|lt|gt);/g, (_, name) => entities[name]);
}

function firstDashChild(parent, body) {
  const manifest = String(body || "");
  const base = manifest.match(/<BaseURL[^>]*>([^<]+)<\/BaseURL>/i)?.[1]?.trim();
  const baseUrl = base ? resolveChild(parent, dashUriText(base)) : parent;
  if (!baseUrl) return null;
  const initialization = manifest.match(/<Initialization\b[^>]*\bsourceURL="([^"]+)"/i)?.[1];
  const segment = manifest.match(/<SegmentURL\b[^>]*\bmedia="([^"]+)"/i)?.[1];
  const representation = manifest.match(/<Representation\b[^>]*\bid="([^"]+)"/i)?.[1] || "";
  const templateTag = manifest.match(/<SegmentTemplate\b[^>]*>/i)?.[0] || "";
  const template = templateTag.match(/\binitialization="([^"]+)"/i)?.[1]
    || templateTag.match(/\bmedia="([^"]+)"/i)?.[1];
  const raw = dashUriText(initialization || segment || template);
  if (!raw) return null;
  const resolved = raw.replace(/\$RepresentationID\$/g, representation)
    .replace(/\$Number(?:%0\dd)?\$/g, "1")
    .replace(/\$Time\$/g, "0");
  if (/\$[^$]+\$/.test(resolved)) return null;
  const url = resolveChild(baseUrl, resolved);
  return url ? { kind: "media", url } : null;
}

function probeDiagnostic(candidate, child, response, parent, manifest) {
  const destination = new URL(child.url);
  const root = new URL(candidate.url);
  const headers = response?.headers || {};
  const value = (name) => {
    const key = Object.keys(headers).find((entry) => entry.toLowerCase() === name);
    return key ? String(headers[key] || "") : "";
  };
  return {
    stage: child.kind === "playlist" ? "media_playlist" : "first_media",
    host: destination.host,
    crossOrigin: destination.origin !== root.origin,
    observedInPlayer: hasObservedRequestContext(candidate, child.url),
    statusCode: response?.statusCode || null,
    contentType: value("content-type").split(";")[0],
    contentLength: Number(value("content-length")) || null,
    bytesRead: Buffer.from(response?.body || []).length,
    ...boundedFailureMetadata(response, { parentUrl: candidate.url, mediaUrl: child.url }),
    ...boundedSelectionMetadata(response, { parentUrl: parent || candidate.url, mediaUrl: child.url, manifest }),
    requestHeaderNames: response?.requestDiagnostic?.headerNames || [],
    authorizationPresent: response?.requestDiagnostic?.authorizationPresent || false,
    cookiePresent: response?.requestDiagnostic?.cookiePresent || false,
  };
}

async function probeFirstMedia(candidate, response, fetcher) {
  let parent = candidate.url;
  let manifest = Buffer.from(response.body || []).toString("utf8");
  for (let depth = 0; depth < 3; depth += 1) {
    const child = candidate.kind === "hls"
      ? firstHlsChild(parent, manifest, (url) => hasObservedRequestContext(candidate, url))
      : firstDashChild(parent, manifest);
    if (!child) return { ok: false, code: "media_child_missing",
      error: "This source did not expose a downloadable media request.",
      diagnostic: { stage: "manifest_child", host: new URL(parent).host, bytesRead: 0 } };
    let media;
    try {
      media = await fetcher(child.url, candidate, {
        referer: parent,
        // A bounded full GET matches HLS/DASH playback. Some media CDNs close
        // ranged segment requests without returning an HTTP response.
        maxBytes: child.kind === "media" ? MEDIA_PROBE_BYTES : MANIFEST_PROBE_BYTES,
      });
    } catch (error) {
      error.downloadDiagnostic = probeDiagnostic(candidate, child, {
        requestDiagnostic: error.requestDiagnostic,
      });
      throw error;
    }
    const diagnostic = probeDiagnostic(candidate, child, media, parent, manifest);
    if (child.kind === "media") {
      const encrypted = candidate.kind === "hls"
        ? await inspectEncryptedHlsProbe(parent, manifest, child, media, async (url) => {
          try {
            const key = await fetcher(url, candidate, { referer: parent, maxBytes: 17 });
            return { ...key, diagnostic: { ...probeDiagnostic(candidate, { kind: "key", url }, key), stage: "hls_key" } };
          } catch (error) {
            error.downloadDiagnostic = { ...probeDiagnostic(candidate, { kind: "key", url }, {
              requestDiagnostic: error.requestDiagnostic,
            }), stage: "hls_key" };
            throw error;
          }
        }) : null;
      const inspected = encrypted || inspectMediaProbe(media);
      return { ...inspected, diagnostic: { ...(encrypted?.diagnostic || diagnostic),
        ...(!encrypted ? boundedMediaProbeMetadata(media, inspected) : {}) },
        declaredStreams: encrypted ? encrypted.declaredStreams : transportDeclarations(media.body) };
    }
    const checked = inspectHlsProbe(media);
    if (!checked.ok) return { ...checked, diagnostic };
    parent = child.url;
    manifest = Buffer.from(media.body || []).toString("utf8");
  }
  return { ok: false, code: "media_child_missing", error: "The media playlist chain was too deep to verify." };
}

module.exports = { firstHlsChild, firstDashChild, probeFirstMedia, resolveChild };
