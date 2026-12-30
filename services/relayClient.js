// Built-in Node.js client for meetvora1883/ludus-relay
const http = require('http');
const https = require('https');
const { URL } = require('url');

const HOP_BY_HOP = new Set([
  'connection',
  'keep-alive',
  'transfer-encoding',
  'upgrade',
  'content-length',
]);

function normalizeRelayUrl(raw) {
  let u = String(raw || '').trim();
  if (!u) return '';
  if (u.startsWith('http://')) u = 'ws://' + u.slice(7);
  else if (u.startsWith('https://')) u = 'wss://' + u.slice(8);
  else if (!u.includes('://')) u = 'ws://' + u;
  const parsed = new URL(u);
  if (!parsed.pathname || parsed.pathname === '/') {
    parsed.pathname = '/_relay/connect';
  }
  return parsed.toString();
}

function normalizeMount(raw) {
  const m = '/' + String(raw || '').trim().replace(/^\/+|\/+$/g, '');
  return m === '/' ? '/' : m;
}

function filterHeaders(headers, preserveSetCookie = false) {
  const out = {};
  for (const [k, v] of Object.entries(headers || {})) {
    const lk = k.toLowerCase();
    if (HOP_BY_HOP.has(lk)) continue;
    if (preserveSetCookie && lk === 'set-cookie') {
      out['Set-Cookie'] = Array.isArray(v) ? v : [String(v)];
      continue;
    }
    out[k] = v;
  }
  return out;
}

function createRelayClient(options = {}) {
  const WebSocket = options.WebSocket || require('ws');
  const relayUrl = normalizeRelayUrl(options.relayUrl || process.env.RELAY_URL || process.env.RELAY_WS_URL);
  const relaySecret = String(options.relaySecret ?? process.env.RELAY_SECRET ?? '').trim();
  const mount = normalizeMount(options.mount || process.env.RELAY_MOUNT_PATH || process.env.RELAY_MOUNT || '/');
  const name = String(options.name || process.env.RELAY_NAME || process.env.SERVER_NAME || 'Castle Hunt').trim();
  const localUrl = String(options.localUrl || process.env.LOCAL_URL || `http://127.0.0.1:${options.port || process.env.PORT || 6297}`).replace(/\/+$/, '');
  const localBase = new URL(localUrl);
  const transport = localBase.protocol === 'https:' ? https : http;

  if (!relayUrl) {
    return { start() {}, stop() {}, isConnected: () => false };
  }

  let ws = null;
  let stopped = false;
  let delayMs = 1000;
  let reconnectTimer = null;
  let pingTimer = null;

  function sendJson(obj) {
    if (ws && ws.readyState === WebSocket.OPEN) {
      ws.send(JSON.stringify(obj));
    }
  }

  function handleRequest(reqMsg) {
    const rid = String(reqMsg.id || '');
    if (!rid) return;

    const reqPath = (reqMsg.path && reqMsg.path.startsWith('/') ? reqMsg.path : '/' + (reqMsg.path || ''));
    const query = reqMsg.query ? `?${reqMsg.query}` : '';
    const basePath = localBase.pathname === '/' ? '' : localBase.pathname.replace(/\/+$/, '');
    const fullPath = `${basePath}${reqPath}${query}`;

    const reqHeaders = filterHeaders(reqMsg.headers, false);
    const bodyB64 = reqMsg.body_b64 || reqMsg.b64 || '';
    const bodyBuf = bodyB64 ? Buffer.from(bodyB64, 'base64') : null;
    if (bodyBuf) {
      reqHeaders['content-length'] = String(bodyBuf.length);
    }

    let ended = false;
    const proxyReq = transport.request(
      {
        protocol: localBase.protocol,
        hostname: localBase.hostname,
        port: localBase.port || (localBase.protocol === 'https:' ? 443 : 80),
        method: reqMsg.method || 'GET',
        path: fullPath,
        headers: reqHeaders,
      },
      (resp) => {
        const outHeaders = filterHeaders(resp.headers, true);
        sendJson({
          type: 'resp_start',
          id: rid,
          status: resp.statusCode || 200,
          headers: outHeaders,
        });

        resp.on('data', (chunk) => {
          sendJson({
            type: 'resp_chunk',
            id: rid,
            b64: Buffer.from(chunk).toString('base64'),
          });
        });

        resp.on('end', () => {
          if (!ended) {
            ended = true;
            sendJson({ type: 'resp_end', id: rid });
          }
        });

        resp.on('error', (err) => {
          if (!ended) {
            ended = true;
            sendJson({ type: 'resp_err', id: rid, error: err.message || 'Response stream error' });
          }
        });
      }
    );

    proxyReq.on('error', (err) => {
      if (!ended) {
        ended = true;
        sendJson({ type: 'resp_err', id: rid, error: err.message || 'Backend connection error' });
      }
    });

    if (bodyBuf && bodyBuf.length > 0) {
      proxyReq.write(bodyBuf);
    }
    proxyReq.end();
  }

  function scheduleReconnect() {
    if (stopped || reconnectTimer) return;
    const wait = delayMs;
    delayMs = Math.min(delayMs * 2, 60000);
    reconnectTimer = setTimeout(() => {
      reconnectTimer = null;
      connect();
    }, wait);
  }

  function connect() {
    if (stopped) return;
    try {
      const headers = {
        'X-Relay-Mount': mount,
        'X-Relay-Name': name,
      };
      if (relaySecret) headers['X-Relay-Secret'] = relaySecret;

      ws = new WebSocket(relayUrl, {
        headers,
        maxPayload: 32 * 1024 * 1024,
      });

      ws.on('open', () => {
        delayMs = 1000;
        console.log(`[Relay] Connected '${name}' to ${relayUrl} at mount '${mount}'`);
        clearInterval(pingTimer);
        pingTimer = setInterval(() => {
          if (ws && ws.readyState === WebSocket.OPEN) {
            ws.ping();
          }
        }, 25000);
      });

      ws.on('message', (raw) => {
        let msg;
        try {
          msg = JSON.parse(raw.toString());
        } catch {
          return;
        }
        if (msg && msg.type === 'req') {
          handleRequest(msg);
        }
      });

      ws.on('close', (code) => {
        clearInterval(pingTimer);
        pingTimer = null;
        if (!stopped) {
          console.warn(`[Relay] Disconnected (code ${code}), reconnecting in ${Math.round(delayMs / 1000)}s...`);
          scheduleReconnect();
        }
      });

      ws.on('error', (err) => {
        console.error('[Relay] WebSocket error:', err.message);
      });
    } catch (err) {
      console.error('[Relay] Failed to connect:', err.message);
      scheduleReconnect();
    }
  }

  return {
    start() {
      stopped = false;
      connect();
    },
    stop() {
      stopped = true;
      clearInterval(pingTimer);
      clearTimeout(reconnectTimer);
      pingTimer = null;
      reconnectTimer = null;
      if (ws) {
        try { ws.close(1000, 'Server shutting down'); } catch {}
        ws = null;
      }
    },
    isConnected() {
      return Boolean(ws && ws.readyState === WebSocket.OPEN);
    },
  };
}

function startRelayFromEnv(opts = {}) {
  const enabled = String(process.env.RELAY_ENABLED || '').trim().toLowerCase() === 'true';
  const url = (process.env.RELAY_URL || process.env.RELAY_WS_URL || '').trim();
  if (!enabled || !url) return null;
  const client = createRelayClient(opts);
  client.start();
  return client;
}

module.exports = {
  createRelayClient,
  startRelayFromEnv,
  normalizeRelayUrl,
  normalizeMount,
};
