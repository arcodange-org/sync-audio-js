/**
 * SyncAudio Server - Node.js Implementation
 * 
 * A minimal WebSocket server for audio synchronization across multiple devices.
 * This is the reference implementation that powers the SyncAudio library.
 * 
 * Usage:
 *   node server.js [port]
 * 
 * Example:
 *   node server.js 8080
 * 
 * Then open http://localhost:8080 in your browser.
 */

const WebSocket = require('ws');
const http = require('http');
const fs = require('fs');
const path = require('path');

const PORT = process.argv[2] || 8080;
const EXAMPLE_DIR = path.join(__dirname, '..', '..', 'example');

/**
 * Map a request URL to a file inside EXAMPLE_DIR.
 *
 * Returns null for anything escaping that directory. Joining an unsanitised
 * req.url onto a directory lets `GET /../../etc/passwd` read arbitrary files
 * off the host, so the resolved path is checked before any read happens.
 *
 * @param {string} requestUrl
 * @returns {string|null}
 */
function resolveStaticPath(requestUrl) {
  let pathname;
  try {
    // Strips the query string and resolves percent-encoding, so an encoded
    // `%2e%2e%2f` traversal is normalised before it is inspected.
    pathname = decodeURIComponent(new URL(requestUrl, 'http://localhost').pathname);
  } catch (e) {
    return null;
  }

  if (pathname === '/' || pathname.endsWith('/')) pathname += 'index.html';

  const candidate = path.resolve(EXAMPLE_DIR, '.' + path.normalize(pathname));
  return candidate.startsWith(EXAMPLE_DIR + path.sep) ? candidate : null;
}

// Create HTTP server to serve static files
const server = http.createServer((req, res) => {
  const filePath = resolveStaticPath(req.url);

  if (!filePath) {
    res.writeHead(403, { 'Content-Type': 'text/plain' });
    res.end('Forbidden');
    return;
  }

  fs.readFile(filePath, (err, content) => {
    if (err) {
      const status = err.code === 'ENOENT' || err.code === 'ENOTDIR' ? 404 : 500;
      res.writeHead(status, { 'Content-Type': 'text/plain' });
      res.end(status === 404 ? 'Not Found' : 'Server Error');
      return;
    }

    const ext = path.extname(filePath);
    let contentType = 'text/html; charset=utf-8';
    if (ext === '.css') contentType = 'text/css; charset=utf-8';
    else if (ext === '.js') contentType = 'application/javascript; charset=utf-8';
    else if (ext === '.json') contentType = 'application/json; charset=utf-8';
    else if (ext === '.mp3') contentType = 'audio/mpeg';
    else if (ext === '.wav') contentType = 'audio/wav';
    else if (ext === '.svg') contentType = 'image/svg+xml';
    else if (ext === '.png') contentType = 'image/png';

    res.writeHead(200, { 'Content-Type': contentType, 'X-Content-Type-Options': 'nosniff' });
    res.end(content);
  });
});

// WebSocket server
const wss = new WebSocket.Server({ server });

// Store connected clients: Map<WebSocket, {clientId, role, alias}>
const clients = new Map();
let master = null;

/**
 * Broadcast session list to all clients
 */
function broadcastSessionUpdate() {
  const sessions = Array.from(clients.values()).map((info) => ({
    clientId: info.clientId,
    role: info.role,
    alias: info.alias || 'Unknown'
  }));
  
  const message = JSON.stringify({
    type: 'session-update',
    sessions: sessions,
    timestamp: Date.now()
  });
  
  clients.forEach((info, ws) => {
    if (ws.readyState === WebSocket.OPEN) {
      ws.send(message);
    }
  });
}

/**
 * Send role assignment to a client
 */
function sendRole(ws, role, clientId) {
  const message = JSON.stringify({
    type: 'role',
    role: role,
    clientId: clientId
  });
  
  if (ws.readyState === WebSocket.OPEN) {
    ws.send(message);
  }
}

// WebSocket connection handler
wss.on('connection', (ws) => {
  const clientId = `client-${Date.now()}-${Math.random().toString(36).substring(2, 6)}`;
  const clientInfo = { clientId, role: null, alias: null };
  clients.set(ws, clientInfo);
  
  console.log(`[${new Date().toISOString()}] Client connected: ${clientId} (Total: ${clients.size})`);
  
  // Assign role
  if (master === null) {
    master = ws;
    clientInfo.role = 'master';
    sendRole(ws, 'master', clientId);
    console.log(`[${new Date().toISOString()}] Master assigned: ${clientId}`);
  } else {
    clientInfo.role = 'slave';
    sendRole(ws, 'slave', clientId);
    console.log(`[${new Date().toISOString()}] Slave assigned: ${clientId}`);
  }
  
  // Send initial session list
  const sessions = Array.from(clients.values()).map((info) => ({
    clientId: info.clientId,
    role: info.role,
    alias: info.alias || 'Unknown'
  }));
  
  if (ws.readyState === WebSocket.OPEN) {
    ws.send(JSON.stringify({
      type: 'session-update',
      sessions: sessions,
      timestamp: Date.now()
    }));
  }
  
  // Broadcast updated session list
  broadcastSessionUpdate();
  
  // Message handler
  ws.on('message', (message) => {
    try {
      const data = JSON.parse(message);
      
      switch (data.type) {
      case 'sync-ping': {
        // The server is the time reference for every client, master
        // included, so it always answers. T2/T3 are the receive and send
        // instants an NTP-style offset needs; they coincide here.
        const now = Date.now();
        ws.send(JSON.stringify({
          type: 'sync-pong',
          requestId: data.requestId,
          T1: data.T1,
          T2: now,
          T3: now,
          T4: now
        }));
        break;
      }

      case 'start':
      case 'play':
      case 'stop':
      case 'pause':
      case 'seek':
      case 'seeking':
      case 'timeupdate':
      case 'track-change':
        // Forward control messages from master to all slaves
        if (ws === master) {
          clients.forEach((info, client) => {
            if (client !== ws && client.readyState === WebSocket.OPEN) {
              client.send(JSON.stringify(data));
            }
          });
        }
        break;
          
      case 'set-alias':
        // Update client alias
        clientInfo.alias = data.alias;
        broadcastSessionUpdate();
        console.log(`[${new Date().toISOString()}] Client ${clientId} set alias: ${data.alias}`);
        break;
          
      default:
        console.log(`[${new Date().toISOString()}] Unknown message type: ${data.type}`);
      }
      
    } catch (e) {
      console.error(`[${new Date().toISOString()}] Error processing message from ${clientId}:`, e);
    }
  });
  
  // Close handler
  ws.on('close', () => {
    clients.delete(ws);
    
    if (ws === master) {
      master = null;
      if (clients.size > 0) {
        // Assign new master
        master = clients.keys().next().value;
        const masterInfo = clients.get(master);
        if (masterInfo) {
          masterInfo.role = 'master';
          sendRole(master, 'master', masterInfo.clientId);
          console.log(`[${new Date().toISOString()}] New master assigned: ${masterInfo.clientId}`);
        }
      }
    }
    
    console.log(`[${new Date().toISOString()}] Client disconnected: ${clientId} (Remaining: ${clients.size})`);
    broadcastSessionUpdate();
  });
  
  // Error handler
  ws.on('error', (error) => {
    console.error(`[${new Date().toISOString()}] WebSocket error for ${clientId}:`, error);
  });
});

// Start server
server.listen(PORT, () => {
  console.log('========================================');
  console.log('  SyncAudio Server Running');
  console.log(`  HTTP:  http://localhost:${PORT}`);
  console.log(`  WS:    ws://localhost:${PORT}`);
  console.log(`  Example: http://localhost:${PORT}/index.html`);
  console.log('========================================');
});

// Graceful shutdown
process.on('SIGINT', () => {
  console.log('\nShutting down server...');
  wss.clients.forEach((ws) => {
    if (ws.readyState === WebSocket.OPEN) {
      ws.close(1001, 'Server shutting down');
    }
  });
  server.close(() => {
    console.log('Server stopped.');
    process.exit(0);
  });
});

module.exports = { wss, clients, master, broadcastSessionUpdate };
