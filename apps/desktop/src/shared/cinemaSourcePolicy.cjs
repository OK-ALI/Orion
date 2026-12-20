// Desktop product overrides only; adapters, routing and playback remain shared.
const presentation = Object.freeze({
  vixsrc: Object.freeze({ description: "Reliable default" }),
  vidlink: Object.freeze({ description: "Fast alternative" }),
  vidnest: Object.freeze({ description: "Flexible source", supportsDownloads: true }),
  "vidsrc-ir": Object.freeze({ description: "Slow start, solid" }),
  cinesrc: Object.freeze({ description: "Smooth resume" }),
  "111movies": Object.freeze({ label: "111Movie", description: "Manual source" }),
});
const streamingOnly = Object.freeze(["aniembed", "anilink"]);

function isDesktopStreamingOnlySource(sourceId) {
  return streamingOnly.includes(sourceId);
}

function withDesktopSourcePolicy(source) {
  return Object.freeze({ ...source, ...presentation[source.id],
    ...(isDesktopStreamingOnlySource(source.id) ? { supportsDownloads: false } : {}) });
}

function getDesktopSourceDescription(source) {
  if (source.availability === "ready") return source.description || "Ready";
  if (source.routingMode === "manual-only") return "Try anyway";
  return source.availability === "temporarily-unavailable" ? "Temporarily unavailable" : "Having trouble";
}

module.exports = Object.freeze({
  isDesktopStreamingOnlySource, withDesktopSourcePolicy, getDesktopSourceDescription,
});
