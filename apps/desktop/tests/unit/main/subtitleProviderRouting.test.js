const test = require("node:test");
const assert = require("node:assert/strict");
const Module = require("node:module");

function searchHarness({ subdlWorks = true, localSubdl = true } = {}) {
  const handlers = new Map(), calls = [];
  const target = require.resolve("../../../src/main/subtitles/ipc");
  const original = Module._load;
  Module._load = function(request, parent, isMain) {
    if (parent?.filename === target && request === "electron") return {
      ipcMain: { handle: (name, handler) => handlers.set(name, handler) }, shell: {},
    };
    if (parent?.filename === target && request === "./service") return {
      getLocalProviderKey: name => name === "ORION_SUBDL_API_KEY" && localSubdl ? "fixture-subdl" : "",
      fetchWithTimeout: async raw => {
        const url = new URL(raw);
        calls.push({ host: url.hostname, season: url.searchParams.get("season"), episode: url.searchParams.get("episode") });
        if (url.hostname === "api.subdl.com") return {
          ok: subdlWorks, status: subdlWorks ? 200 : 503, text: async () => "",
          json: async () => ({ status: true, subtitles: [{ sd_id: 1, url: "/fixture.zip", name: "SubDL match", lang: "en" }] }),
        };
        return { ok: true, json: async () => [{ url: "https://subtitles.example/fixture.srt", name: "Wyzie match", language: "en" }] };
      },
    };
    return original.call(this, request, parent, isMain);
  };
  delete require.cache[target];
  try { require(target).register({ getDownloads: () => [], saveDownloads: () => {} }); }
  finally { Module._load = original; delete require.cache[target]; }
  return { calls, search: args => handlers.get("search-subtitles")({}, { tmdbId: 42, mediaType: "movie", languages: "en", ...args }) };
}

test("explicit Wyzie bypasses a successful locally configured SubDL search", async () => {
  const control = searchHarness();
  const result = await control.search({ provider: "wyzie", wyzieApiKey: "fixture-wyzie" });
  assert.equal(result.ok, true); assert.equal(result.results[0].via_wyzie, true);
  assert.deepEqual(control.calls.map(c => c.host), ["sub.wyzie.io"]);
});
test("explicit SubDL cannot silently substitute Wyzie after its failure", async () => {
  const control = searchHarness({ subdlWorks: false });
  const result = await control.search({ provider: "subdl" });
  assert.equal(result.ok, false);
  assert.deepEqual(control.calls.map(c => c.host), ["api.subdl.com"]);
});
test("Automatic preserves successful SubDL first and its existing Wyzie fallback", async () => {
  const success = searchHarness();
  assert.equal((await success.search({})).results[0].via_subdl, true);
  assert.deepEqual(success.calls.map(c => c.host), ["api.subdl.com"]);
  const fallback = searchHarness({ subdlWorks: false });
  assert.equal((await fallback.search({ provider: "auto" })).results[0].via_wyzie, true);
  assert.deepEqual(fallback.calls.map(c => c.host), ["api.subdl.com", "subs.wyzie.ru"]);
});
test("explicit unconfigured SubDL returns without querying another service", async () => {
  const control = searchHarness({ localSubdl: false });
  assert.equal((await control.search({ provider: "subdl" })).ok, false);
  assert.equal(control.calls.length, 0);
});
test("explicit Wyzie retains the existing exact TV season and episode request", async () => {
  const control = searchHarness();
  const result = await control.search({ provider: "wyzie", mediaType: "tv", season: 2, episode: 3 });
  assert.equal(result.ok, true);
  assert.deepEqual(control.calls, [{ host: "subs.wyzie.ru", season: "2", episode: "3" }]);
});
test("invalid provider selection fails closed before network", async () => {
  const control = searchHarness();
  assert.equal((await control.search({ provider: "unknown" })).ok, false);
  assert.equal(control.calls.length, 0);
});
