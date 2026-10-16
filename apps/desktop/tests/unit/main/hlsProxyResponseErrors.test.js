const assert = require('node:assert/strict');
const test = require('node:test');
const Module = require('node:module');
const {EventEmitter} = require('node:events');
const {PassThrough} = require('node:stream');
const http = require('node:http');

function loadProxy(statusCode, contentType, escaped) {
  const originalLoad = Module._load;
  Module._load = function(request, parent, isMain) {
    if (request === 'electron') return {
      session: {fromPartition: () => ({getUserAgent: () => 'Orion response-error fixture'})},
      net: {request: () => {
        const req = new EventEmitter();
        req.setHeader = () => {};
        req.end = () => process.nextTick(() => {
          const response = new PassThrough();
          response.statusCode = statusCode;
          response.headers = {'content-type': contentType};
          req.emit('response', response);
          // A fragment can fail after Chromium has delivered response headers.
          // Catch only in this fixture so the original missing-handler bug is
          // observable without crashing the test process or leaking a server.
          response.write(Buffer.from('partial-body'));
          process.nextTick(() => {
            try {response.emit('error', new Error('net::ERR_CONTENT_DECODING_FAILED'));}
            catch(error) {escaped.push(error.message);}
            response.end();
          });
        });
        return req;
      }},
    };
    if (request === './publicMediaUrl' && parent?.filename?.endsWith('hlsProxy.js')) return {assertPublicMediaUrl: async () => {}};
    return originalLoad.call(this, request, parent, isMain);
  };
  try {
    const file = require.resolve('../../../src/main/downloader/hlsProxy');
    delete require.cache[file];
    return require(file);
  } finally {Module._load = originalLoad;}
}

for (const [name, statusCode, contentType, root] of [
  ['segment response', 200, 'video/mp2t', 'https://media.example/segment.ts'],
  ['HTTP error response', 503, 'text/plain', 'https://media.example/segment.ts'],
  ['playlist response', 200, 'application/vnd.apple.mpegurl', 'https://media.example/master.m3u8'],
]) test('HLS proxy contains decoding failures in ' + name, async () => {
  const escaped = [];
  const {createHlsProxy} = loadProxy(statusCode, contentType, escaped);
  const proxy = await createHlsProxy(root, {url: root});
  try {
    const result = await new Promise(resolve => {
      const request = http.get(proxy.url, response => {
        response.resume();
        response.on('end', () => resolve({completed: true}));
        response.on('aborted', () => resolve({completed: false}));
        response.on('error', () => resolve({completed: false}));
      });
      request.on('error', () => resolve({completed: false}));
    });
    assert.deepEqual(escaped, [], 'response errors must not escape into Electron uncaughtException');
    assert.equal(result.completed, false, 'a partial undecodable response must not be presented as complete');
  } finally {proxy.close();}
});
