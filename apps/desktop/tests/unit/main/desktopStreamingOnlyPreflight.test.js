const test = require("node:test");
const assert = require("node:assert/strict");
const Module = require("node:module");
const { addCandidate, beginCaptureSession, bindWebContents, clearCandidates } = require("../../../src/main/downloader/streamCandidates");

function loadPreflight(fetchViaPlayerSession) {
  const original = Module._load;
  Module._load = function (request, parent, isMain) {
    if (request === "./hlsProxy" && parent?.filename?.endsWith("preflight.js")) return { fetchViaPlayerSession };
    return original.call(this, request, parent, isMain);
  };
  const target = require.resolve("../../../src/main/downloader/preflight");
  delete require.cache[target];
  try { return require(target).preflightCandidate; } finally { Module._load = original; }
}

function captured(sourceId, mediaType) {
  clearCandidates();
  const capture = beginCaptureSession({ sourceId, mediaIdentity: { mediaType, mediaId: 1,
    ...(mediaType === "tv" ? { season: 1, episode: 1 } : {}) } });
  bindWebContents(capture.id, 909);
  return addCandidate({ sessionId: capture.id, webContentsId: 909,
    url: "https://media.example/video.mp4?private-test=not-output",
    responseHeaders: { "content-type": "video/mp4" } });
}

for (const mediaType of ["movie", "tv"]) {
  for (const sourceId of ["aniembed", "anilink"]) {
    test(sourceId + " " + mediaType + " cannot become a prepared download even with playable captured bytes", async () => {
      const candidate = captured(sourceId, mediaType);
      let fetched = false;
      const preflight = loadPreflight(async () => { fetched = true; throw new Error("Must not fetch a streaming-only source"); });
      const result = await preflight(candidate.id);
      assert.equal(result.ok, false);
      assert.equal(result.verified, false);
      assert.equal(result.code, "downloads_disabled");
      assert.equal(fetched, false);
      assert.doesNotMatch(JSON.stringify(result), /private-test|not-output/);
    });
  }
  for (const sourceId of ["vixsrc", "vidsrc", "vidlink", "111movies", "vidnest", "vidsrc-ir", "cinesrc"]) {
    test(sourceId + " " + mediaType + " retains existing native verification", async () => {
      const candidate = captured(sourceId, mediaType);
      let fetched = 0;
      const preflight = loadPreflight(async () => { fetched++; return { statusCode: 200,
        headers: { "content-type": "video/mp4" }, body: Buffer.from("0000ftypisom00000000000000000000") }; });
      const originalInfo = console.info;
      console.info = () => {};
      let result;
      try { result = await preflight(candidate.id); } finally { console.info = originalInfo; }
      assert.equal(result.ok, true);
      assert.equal(result.verified, true);
      assert.equal(fetched, 1);
    });
  }
}
