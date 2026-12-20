const http = require('node:http');
const crypto = require('node:crypto');
const { net, session } = require('electron');
const { rewriteDash, MAX_MANIFEST_BYTES } = require('./dashManifest');
const { normalizeDashTracks } = require('./dashTrackTimeline');
const { assertPublicMediaUrl } = require('./publicMediaUrl');
const { requestContextForUrl } = require('./streamCandidates');
const { fetchViaPlayerSession, buildDownloadHeaders, getPlayerUserAgent, headerValue } = require('./hlsProxy');

// DASH has separate audio/video templates. Both must use the same captured
// Chromium session as admission; passing global cookies/headers to yt-dlp
// cannot safely reproduce that per-destination request ownership.
async function createDashProxy(rootUrl, context) {
  const manifest = await fetchViaPlayerSession(rootUrl, context, { maxBytes: MAX_MANIFEST_BYTES + 1 });
  if (manifest.statusCode !== 200 || manifest.truncated || manifest.body.length > MAX_MANIFEST_BYTES) {
    throw new Error('The DASH manifest could not be loaded in the playback session.');
  }
  const timing = await normalizeDashTracks(manifest.body.toString('utf8'), rootUrl, context, fetchViaPlayerSession);
  const secret = crypto.randomBytes(24).toString('hex'), requests = new Set(), sockets = new Set();
  let plan, closed = false;
  const server = http.createServer(async (req, res) => {
    let upstreamRequest;
    try {
      if (closed || !['GET', 'HEAD'].includes(req.method)) { res.writeHead(405).end(); return; }
      const url = new URL(req.url, 'http://127.0.0.1');
      if (req.headers.host !== `127.0.0.1:${server.address().port}` || url.search || !url.pathname.startsWith(`/${secret}/`)) {
        res.writeHead(404).end(); return;
      }
      const route = url.pathname.slice(secret.length + 1);
      if (route === '/manifest.mpd') {
        res.writeHead(200, { 'content-type': 'application/dash+xml', 'cache-control': 'no-store' });
        res.end(req.method === 'HEAD' ? undefined : plan.body); return;
      }
      const upstreamUrl = plan.resolve(route);
      if (!upstreamUrl) { res.writeHead(403).end(); return; }
      if (requests.size >= 16) { res.writeHead(503).end(); return; }
      await assertPublicMediaUrl(upstreamUrl);
      if (closed || res.destroyed) return;
      if (requests.size >= 16) { res.writeHead(503).end(); return; }
      const scoped = requestContextForUrl(context, upstreamUrl, rootUrl);
      upstreamRequest = net.request({ url: upstreamUrl, method: req.method,
        session: session.fromPartition('persist:player'), redirect: 'error', useSessionCookies: true });
      requests.add(upstreamRequest);
      for (const [name, value] of buildDownloadHeaders(scoped, getPlayerUserAgent())) {
        if (!['host', 'content-length', 'accept-encoding', 'cookie'].includes(name.toLowerCase())) {
          try { upstreamRequest.setHeader(name, value); } catch {}
        }
      }
      if (req.headers.range) {
        if (!/^bytes=\d+-\d*$/.test(req.headers.range)) { res.writeHead(416).end(); upstreamRequest.abort(); return; }
        upstreamRequest.setHeader('Range', req.headers.range);
      }
      const timeout = setTimeout(() => { upstreamRequest.abort(); res.destroy(); }, 60000);
      res.on('close', () => { clearTimeout(timeout); requests.delete(upstreamRequest); upstreamRequest.abort(); });
      upstreamRequest.on('response', upstream => {
        const headers = { 'cache-control': 'no-store' };
        for (const name of ['content-type', 'content-length', 'content-range', 'accept-ranges']) {
          const value = headerValue(upstream.headers, name); if (value) headers[name] = value;
        }
        res.writeHead(upstream.statusCode, headers);
        upstream.on('error', () => res.destroy()); upstream.pipe(res);
      });
      upstreamRequest.on('error', () => { if (!res.headersSent) res.writeHead(502); res.end(); });
      upstreamRequest.end();
    } catch {
      if (!res.headersSent) res.writeHead(502); res.end();
      try { upstreamRequest?.abort(); } catch {}
    }
  });
  server.on('connection', socket => { sockets.add(socket); socket.on('close', () => sockets.delete(socket)); });
  await new Promise((resolve, reject) => { server.once('error', reject); server.listen(0, '127.0.0.1', resolve); });
  try {
    const base = `http://127.0.0.1:${server.address().port}/${secret}`;
    plan = rewriteDash(timing.text, rootUrl, base);
    return { url: `${base}/manifest.mpd`, trackBoundaryCorrections: timing.corrected, trackTimingProof: timing.probes, close() {
      closed = true;
      for (const request of requests) request.abort();
      for (const socket of sockets) socket.destroy();
      server.close();
    } };
  } catch (error) { server.close(); throw error; }
}
module.exports = { createDashProxy };
