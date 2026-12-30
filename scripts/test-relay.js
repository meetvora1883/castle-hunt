// Self-contained test for services/relayClient.js (and optional relay/relay_client.py) against a mock ludus-relay server.
const assert = require('assert');
const http = require('http');
const crypto = require('crypto');
const { WebSocketServer, WebSocket } = require('ws');
const { createRelayClient } = require('../services/relayClient');

async function main() {
  const secret = 'test-secret-123';
  const largeBuf = crypto.randomBytes(128 * 1024);

  // 1. Local mock backend HTTP server
  const backend = http.createServer((req, res) => {
    const chunks = [];
    req.on('data', (c) => chunks.push(c));
    req.on('end', () => {
      const body = Buffer.concat(chunks).toString('utf8');
      if (req.url === '/get') {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        return res.end(JSON.stringify({ ok: true, xff: req.headers['x-forwarded-for'] || null }));
      }
      if (req.url === '/post' && req.method === 'POST') {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        return res.end(JSON.stringify({ echoed: body }));
      }
      if (req.url === '/redirect') {
        res.writeHead(302, { Location: 'https://discord.com/oauth2/authorize' });
        return res.end();
      }
      if (req.url === '/cookies') {
        res.setHeader('Set-Cookie', ['a=1; Path=/', 'b=2; HttpOnly', 'c=3; SameSite=Lax']);
        res.writeHead(200, { 'Content-Type': 'text/plain' });
        return res.end('cookies-ok');
      }
      if (req.url === '/large') {
        res.writeHead(200, { 'Content-Type': 'application/octet-stream' });
        return res.end(largeBuf);
      }
      if (req.url.startsWith('/slow/')) {
        const id = req.url.split('/').pop();
        return setTimeout(() => {
          res.writeHead(200, { 'Content-Type': 'text/plain' });
          res.end(`done-${id}`);
        }, 80);
      }
      res.writeHead(404);
      res.end('not found');
    });
  });

  await new Promise((r) => backend.listen(0, '127.0.0.1', r));
  const backendPort = backend.address().port;

  // 2. Mock ludus-relay WebSocket server
  const pending = new Map();
  let activeWs = null;
  let connectCount = 0;
  let onConnectResolve = null;

  const relayServer = http.createServer();
  const wss = new WebSocketServer({ noServer: true });
  relayServer.on('upgrade', (req, socket, head) => {
    assert.strictEqual(req.url, '/_relay/connect');
    assert.strictEqual(req.headers['x-relay-secret'], secret);
    assert.strictEqual(req.headers['x-relay-mount'], '/castle');
    assert.strictEqual(req.headers['x-relay-name'], 'Castle Hunt');
    wss.handleUpgrade(req, socket, head, (ws) => {
      connectCount += 1;
      activeWs = ws;
      ws.on('message', (raw) => {
        const d = JSON.parse(raw.toString());
        const p = pending.get(d.id);
        if (!p) return;
        if (d.type === 'resp_start') {
          p.status = d.status;
          p.headers = d.headers || {};
        } else if (d.type === 'resp_chunk') {
          p.chunks.push(Buffer.from(d.b64, 'base64'));
        } else if (d.type === 'resp_end') {
          pending.delete(d.id);
          p.resolve({ status: p.status, headers: p.headers, body: Buffer.concat(p.chunks) });
        } else if (d.type === 'resp_err') {
          pending.delete(d.id);
          p.reject(new Error(d.error || 'resp_err'));
        }
      });
      if (onConnectResolve) {
        const fn = onConnectResolve;
        onConnectResolve = null;
        fn();
      }
    });
  });

  await new Promise((r) => relayServer.listen(0, '127.0.0.1', r));
  const relayPort = relayServer.address().port;

  function sendReq(method, path, bodyStr = '', extraHeaders = {}) {
    return new Promise((resolve, reject) => {
      const id = crypto.randomBytes(8).toString('hex');
      pending.set(id, { status: 0, headers: {}, chunks: [], resolve, reject });
      activeWs.send(JSON.stringify({
        type: 'req',
        id,
        method,
        path,
        query: '',
        headers: extraHeaders,
        body_b64: bodyStr ? Buffer.from(bodyStr, 'utf8').toString('base64') : '',
      }));
    });
  }

  const client = createRelayClient({
    WebSocket,
    relayUrl: `ws://127.0.0.1:${relayPort}`,
    relaySecret: secret,
    mount: '/castle',
    name: 'Castle Hunt',
    localUrl: `http://127.0.0.1:${backendPort}`,
  });

  try {
    await new Promise((resolve) => {
      onConnectResolve = resolve;
      client.start();
    });

    // GET + X-Forwarded-For
    const rGet = await sendReq('GET', '/get', '', { 'x-forwarded-for': '203.0.113.5' });
    assert.strictEqual(rGet.status, 200);
    assert.deepStrictEqual(JSON.parse(rGet.body.toString()), { ok: true, xff: '203.0.113.5' });

    // POST with body_b64
    const rPost = await sendReq('POST', '/post', '{"hello":"castle"}', { 'content-type': 'application/json' });
    assert.strictEqual(rPost.status, 200);
    assert.deepStrictEqual(JSON.parse(rPost.body.toString()), { echoed: '{"hello":"castle"}' });

    // 302 redirect (not followed)
    const rRedir = await sendReq('GET', '/redirect');
    assert.strictEqual(rRedir.status, 302);
    assert.strictEqual(rRedir.headers.location, 'https://discord.com/oauth2/authorize');

    // Three Set-Cookie headers preserved
    const rCookies = await sendReq('GET', '/cookies');
    assert.strictEqual(rCookies.status, 200);
    const sc = rCookies.headers['Set-Cookie'] || rCookies.headers['set-cookie'];
    assert.strictEqual(Array.isArray(sc), true);
    assert.strictEqual(sc.length, 3);

    // Large binary body
    const rLarge = await sendReq('GET', '/large');
    assert.strictEqual(rLarge.status, 200);
    assert.strictEqual(Buffer.compare(rLarge.body, largeBuf), 0);

    // Parallel requests
    const par = await Promise.all([
      sendReq('GET', '/slow/1'),
      sendReq('GET', '/slow/2'),
      sendReq('GET', '/slow/3'),
    ]);
    assert.deepStrictEqual(par.map((x) => x.body.toString()), ['done-1', 'done-2', 'done-3']);

    // Reconnect test
    await new Promise((resolve) => {
      onConnectResolve = resolve;
      activeWs.close();
    });
    assert.strictEqual(connectCount >= 2, true);

    console.log('ALL RELAY TESTS PASSED (GET, POST body_b64, 302 redirect, 3x Set-Cookie, 128KB binary, parallel, reconnect)');
  } finally {
    client.stop();
    wss.close();
    relayServer.close();
    backend.close();
  }
}

main().catch((err) => {
  console.error('TEST FAILED:', err);
  process.exit(1);
});
