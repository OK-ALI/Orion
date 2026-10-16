const assert = require("node:assert/strict");
const test = require("node:test");
const Module = require("node:module");
const { EventEmitter } = require("node:events");
const { Readable } = require("node:stream");
const http = require("node:http");

function loadProxy(requests, body, contentType = "video/mp2t") {
  const playerSession = {
    getUserAgent: () => "Orion test",
    cookies: { get: async () => [{ name: "destination-cookie" }] },
  };
  const originalLoad = Module._load;
  Module._load = function mockDependencies(request, parent, isMain) {
    if (request === "electron") return {
      session: { fromPartition: () => playerSession },
      net: { request: (options) => {
        const upstream = new EventEmitter();
        upstream.headers = {};
        upstream.setHeader = (name, value) => { upstream.headers[name.toLowerCase()] = value; };
        upstream.abort = () => { upstream.aborted = true; };
        upstream.end = () => {
          requests.push({ options, headers: upstream.headers });
          process.nextTick(() => {
            const response = Readable.from([Buffer.from(body)]);
            response.statusCode = 200;
            response.headers = { "content-type": contentType };
            upstream.emit("response", response);
          });
        };
        return upstream;
      } },
    };
    if (request === "./publicMediaUrl" && parent?.filename?.endsWith("hlsProxy.js")) {
      return { assertPublicMediaUrl: async () => {} };
    }
    return originalLoad.call(this, request, parent, isMain);
  };
  try {
    const path = require.resolve("../../../src/main/downloader/hlsProxy");
    delete require.cache[path];
    return require(path);
  } finally {
    Module._load = originalLoad;
  }
}

test("cross-origin media preflight uses destination-scoped session cookies without forwarding root secrets", async () => {
  const requests = [];
  const { fetchViaPlayerSession } = loadProxy(requests, "real-media-bytes");
  const candidate = {
    url: "https://root.example/master.m3u8",
    requestHeaders: { Authorization: "Bearer root-secret", Cookie: "root-cookie" },
  };
  const response = await fetchViaPlayerSession("https://child.example/segment.ts", candidate, { maxBytes: 16 });
  assert.equal(response.body.toString(), "real-media-bytes");
  assert.equal(requests.length, 1);
  assert.equal(requests[0].options.useSessionCookies, true);
  assert.equal(requests[0].options.redirect, "error");
  assert.equal(requests[0].headers.authorization, undefined);
  assert.equal(requests[0].headers.cookie, undefined);
});

test("HLS transfer proxy also uses destination-scoped player cookies", async () => {
  const requests = [];
  const { createHlsProxy } = loadProxy(requests, "#EXTM3U\n#EXTINF:10,\nsegment.ts", "application/vnd.apple.mpegurl");
  const proxy = await createHlsProxy("https://root.example/master.m3u8", {
    url: "https://root.example/master.m3u8",
    requestHeaders: { Cookie: "root-cookie" },
  });
  try {
    const text = await new Promise((resolve, reject) => {
      http.get(proxy.url, (response) => {
        const chunks = [];
        response.on("data", (chunk) => chunks.push(chunk));
        response.on("end", () => resolve(Buffer.concat(chunks).toString()));
        response.on("error", reject);
      }).on("error", reject);
    });
    assert.match(text, /#EXTM3U/);
    assert.equal(requests[0].options.useSessionCookies, true);
    assert.equal(requests[0].headers.cookie, undefined);
  } finally {
    proxy.close();
  }
});

test("native preflight preserves request authority while omitting frame-owned fetch metadata", async () => {
  const requests = [];
  const { fetchViaPlayerSession } = loadProxy(requests, "real-media-bytes");
  const context = { url: "https://media.example/video.mp4", requestHeaders: {
    Origin: "https://player.example", Referer: "https://player.example/watch", Authorization: "exact-fixture",
    "Sec-Fetch-Dest": "empty", "Sec-Fetch-Mode": "cors", "Sec-Fetch-Site": "cross-site",
    "Sec-CH-UA": '"Chromium";v="137"', "Accept-Language": "en-US",
  } };
  await fetchViaPlayerSession(context.url, context, { maxBytes: 16 });
  const { headers, options } = requests[0];
  assert.deepEqual(Object.keys(headers).filter((name) => name.startsWith("sec-fetch-")), []);
  assert.equal(headers.origin, context.requestHeaders.Origin);
  assert.equal(headers.referer, context.requestHeaders.Referer);
  assert.equal(headers.authorization, "exact-fixture");
  assert.equal(headers["sec-ch-ua"], context.requestHeaders["Sec-CH-UA"]);
  assert.equal(headers["accept-language"], "en-US");
  assert.equal(options.url, context.url);
  assert.equal(options.redirect, "error");
  assert.equal(options.useSessionCookies, true);
});

test("HLS transfer proxy uses the same native fetch-metadata boundary", async () => {
  const requests = [];
  const { createHlsProxy } = loadProxy(requests, "#EXTM3U\n#EXTINF:10,\nsegment.ts", "application/vnd.apple.mpegurl");
  const context = { url: "https://root.example/master.m3u8", requestHeaders: {
    Origin: "https://player.example", Referer: "https://player.example/watch",
    "Sec-Fetch-Dest": "empty", "Sec-Fetch-Mode": "cors", "Sec-Fetch-Site": "cross-site",
  } };
  const proxy = await createHlsProxy(context.url, context);
  try {
    await new Promise((resolve, reject) => {
      http.get(proxy.url, (response) => {
        response.resume();
        response.on("end", resolve);
        response.on("error", reject);
      }).on("error", reject);
    });
    assert.equal(requests.length, 1);
    assert.deepEqual(Object.keys(requests[0].headers).filter((name) => name.startsWith("sec-fetch-")), []);
    assert.equal(requests[0].headers.origin, "https://player.example");
    assert.equal(requests[0].headers.referer, "https://player.example/watch");
    assert.equal(requests[0].options.redirect, "error");
    assert.equal(requests[0].options.useSessionCookies, true);
  } finally { proxy.close(); }
});
