#!/usr/bin/env node
'use strict';

const WebSocket = require('ws');
const http = require('http');
const fs = require('fs');
const fsp = require('fs/promises');
const path = require('path');

const PORT = Number(process.env.PORT) || 8080;
const HOST = process.env.HOST || '0.0.0.0';
const ROOT_DIR = __dirname;

// Directories served over HTTP, relative to the repository root.
const STATIC_DIRS = ['example', 'dist', 'src', 'docs'];
const DEFAULT_DIR = 'example';

// Reject oversized frames rather than buffering them.
const MAX_PAYLOAD_BYTES = 256 * 1024;

const CONTENT_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.map': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.ico': 'image/x-icon',
  '.webp': 'image/webp',
  '.mp3': 'audio/mpeg',
  '.wav': 'audio/wav',
  '.ogg': 'audio/ogg',
  '.m4a': 'audio/mp4',
  '.txt': 'text/plain; charset=utf-8',
  '.md': 'text/markdown; charset=utf-8',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2'
};

/**
 * Map a request URL to a path inside the served tree.
 *
 * Returns null for anything escaping the root. Joining an unsanitised
 * req.url straight onto a directory lets `GET /../../etc/passwd` read
 * arbitrary files off the host, so the resolved path is checked against the
 * root before any read happens.
 *
 * @param {string} requestUrl
 * @returns {string|null} Absolute path, or null if the request is not allowed.
 */
function resolveStaticPath(requestUrl) {
  let pathname;
  try {
    // Strips the query string and resolves percent-encoding (so an encoded
    // `%2e%2e%2f` traversal is normalised before it is inspected).
    pathname = decodeURIComponent(new URL(requestUrl, 'http://localhost').pathname);
  } catch (e) {
    return null;
  }

  if (pathname === '/' || pathname === '') {
    pathname = `/${DEFAULT_DIR}/index.html`;
  } else if (!STATIC_DIRS.some(dir => pathname === `/${dir}` || pathname.startsWith(`/${dir}/`))) {
    // Bare paths such as /simple.html resolve inside the default directory.
    pathname = `/${DEFAULT_DIR}${pathname}`;
  }

  if (pathname.endsWith('/')) pathname += 'index.html';

  // path.normalize collapses `..`; path.join alone does not make it safe.
  const candidate = path.resolve(ROOT_DIR, '.' + path.normalize(pathname));

  const allowed = STATIC_DIRS.some(dir => {
    const base = path.resolve(ROOT_DIR, dir);
    return candidate === base || candidate.startsWith(base + path.sep);
  });

  return allowed ? candidate : null;
}

/**
 * Build a SyncAudio server: static files plus the WebSocket sync endpoint.
 *
 * A factory rather than module-level singletons, so the session state
 * (`clients`, `master`) is per instance and the module can be imported
 * without binding a port — importing it used to start listening on 8080 as
 * a side effect, which made it impossible to test or embed.
 *
 * @returns {{server: import('http').Server, wss: object, clients: Map}}
 */
function createSyncServer() {
  const server = http.createServer(async (req, res) => {
    if (req.method !== 'GET' && req.method !== 'HEAD') {
      res.writeHead(405, { 'Content-Type': 'text/plain', 'Allow': 'GET, HEAD' });
      res.end('Method Not Allowed');
      return;
    }

    const filePath = resolveStaticPath(req.url);
    if (!filePath) {
      res.writeHead(403, { 'Content-Type': 'text/plain' });
      res.end('Forbidden');
      return;
    }

    try {
      // Single stat+read instead of exists()+read: the old pair left a window
      // where the file could vanish between the two calls.
      const stat = await fsp.stat(filePath);
      if (!stat.isFile()) {
        res.writeHead(404, { 'Content-Type': 'text/plain' });
        res.end('Not Found');
        return;
      }

      const contentType = CONTENT_TYPES[path.extname(filePath).toLowerCase()]
        || 'application/octet-stream';

      res.writeHead(200, {
        'Content-Type': contentType,
        'Content-Length': stat.size,
        'Cache-Control': 'no-cache',
        'X-Content-Type-Options': 'nosniff'
      });

      if (req.method === 'HEAD') {
        res.end();
        return;
      }

      // Stream rather than buffer: audio files can be large.
      const stream = fs.createReadStream(filePath);
      stream.on('error', () => { res.destroy(); });
      stream.pipe(res);
    } catch (error) {
      if (error.code === 'ENOENT' || error.code === 'ENOTDIR') {
        res.writeHead(404, { 'Content-Type': 'text/plain' });
        res.end('Not Found');
      } else {
        console.error('Static file error:', error.message);
        res.writeHead(500, { 'Content-Type': 'text/plain' });
        res.end('Server Error');
      }
    }
  });

  const wss = new WebSocket.Server({ server, maxPayload: MAX_PAYLOAD_BYTES });
  const clients = new Map(); // WebSocket -> { clientId, role, alias }
  let master = null;

  // Messages the master may relay to every follower. `play` was missing, so
  // SyncAudio.play() reached the server and went no further.
  const RELAYED_TYPES = new Set(['start', 'play', 'pause', 'stop', 'seek', 'seeking', 'timeupdate', 'track-change']);

  function sessionList() {
    return Array.from(clients.values()).map(info => ({
      clientId: info.clientId,
      role: info.role,
      alias: info.alias || 'Unknown'
    }));
  }

  function send(ws, payload) {
    if (ws.readyState === WebSocket.OPEN) {
      ws.send(JSON.stringify(payload));
    }
  }

  function broadcastSessionUpdate() {
    const message = { type: 'session-update', sessions: sessionList(), timestamp: Date.now() };
    clients.forEach((info, ws) => send(ws, message));
  }

  function relayFromMaster(sender, data) {
    clients.forEach((info, client) => {
      if (client !== sender) send(client, data);
    });
  }

  function promoteNewMaster() {
    master = null;
    for (const [ws, info] of clients.entries()) {
      if (ws.readyState !== WebSocket.OPEN) continue;
      master = ws;
      info.role = 'master';
      send(ws, { type: 'role', role: 'master', clientId: info.clientId });
      console.log(`Master reassigned: ${info.clientId}`);
      return;
    }
  }

  wss.on('connection', (ws) => {
    const clientId = `${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
    const clientInfo = { clientId, role: null, alias: null };
    clients.set(ws, clientInfo);
    console.log(`Client connected: ${clientId} (Total: ${clients.size})`);

    if (master === null) {
      master = ws;
      clientInfo.role = 'master';
    } else {
      clientInfo.role = 'slave';
    }
    send(ws, { type: 'role', role: clientInfo.role, clientId });
    console.log(`${clientInfo.role} assigned: ${clientId}`);

    broadcastSessionUpdate();

    ws.on('message', (message) => {
      let data;
      try {
        data = JSON.parse(message);
      } catch (e) {
        console.warn(`Malformed message from ${clientId}`);
        return;
      }
      if (!data || typeof data.type !== 'string') return;

      try {
        if (data.type === 'sync-ping') {
          // The server is the time reference for every client, including the
          // master, so it answers directly rather than forwarding to a peer.
          const now = Date.now();
          send(ws, { type: 'sync-pong', requestId: data.requestId, T1: data.T1, T2: now, T3: now, T4: now });
          return;
        }

        if (data.type === 'set-alias') {
          const info = clients.get(ws);
          if (info) {
            info.alias = typeof data.alias === 'string' ? data.alias.slice(0, 64) : null;
            broadcastSessionUpdate();
          }
          return;
        }

        if (RELAYED_TYPES.has(data.type)) {
          // Only the master drives playback; ignoring the rest stops a
          // follower from hijacking the session.
          if (ws !== master) return;
          relayFromMaster(ws, data);
        }
      } catch (e) {
        console.error(`Error handling message from ${clientId}:`, e.message);
      }
    });

    ws.on('error', (error) => {
      console.error(`Socket error for ${clientId}:`, error.message);
    });

    ws.on('close', () => {
      const wasMaster = ws === master;
      clients.delete(ws);
      if (wasMaster) promoteNewMaster();
      console.log(`Client disconnected: ${clientId} (Remaining: ${clients.size})`);
      broadcastSessionUpdate();
    });
  });

  return { server, wss, clients };
}

const { server, wss, clients } = createSyncServer();

function shutdown(signal) {
  console.log(`\n${signal} received, shutting down...`);
  clients.forEach((info, ws) => ws.close(1001, 'Server shutting down'));
  wss.close(() => {
    server.close(() => process.exit(0));
  });
  // Do not hang forever on a socket that refuses to close.
  setTimeout(() => process.exit(0), 5000).unref();
}

// Only bind a port when run directly. Importing this module (from a test, or
// to embed the server in a larger app) must not start listening.
if (require.main === module) {
  server.listen(PORT, HOST, () => {
    console.log(`SyncAudio Server running on http://localhost:${PORT}`);
  });

  process.on('SIGINT', () => shutdown('SIGINT'));
  process.on('SIGTERM', () => shutdown('SIGTERM'));
}

module.exports = { createSyncServer, server, wss, resolveStaticPath };
