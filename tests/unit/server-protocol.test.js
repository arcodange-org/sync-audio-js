import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const WebSocket = require('ws');
const { createSyncServer } = require('../../server.js');

/**
 * Start a fresh server on an ephemeral port.
 *
 * Per test, not per file: master election is stateful, so a shared instance
 * would make each test depend on which clients the previous one left behind.
 */
async function startServer(t) {
  const { server, wss, clients } = createSyncServer();
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(() => {
    clients.forEach((info, ws) => ws.terminate());
    wss.close();
    server.close();
  });
  return server.address().port;
}

function connect(port) {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(`ws://127.0.0.1:${port}`);
    ws.messages = [];
    ws.on('message', raw => ws.messages.push(JSON.parse(raw)));
    ws.on('open', () => resolve(ws));
    ws.on('error', reject);
  });
}

/** Wait for a message of `type`, or fail after `timeout` ms. */
function waitFor(ws, type, timeout = 2000) {
  return new Promise((resolve, reject) => {
    const existing = ws.messages.find(m => m.type === type);
    if (existing) return resolve(existing);

    const timer = setTimeout(() => {
      ws.off('message', onMessage);
      reject(new Error(`timed out waiting for "${type}"`));
    }, timeout);

    function onMessage(raw) {
      const message = JSON.parse(raw);
      if (message.type !== type) return;
      clearTimeout(timer);
      ws.off('message', onMessage);
      resolve(message);
    }
    ws.on('message', onMessage);
  });
}

test('the first client becomes master, the second a follower', async (t) => {
  const port = await startServer(t);
  const first = await connect(port);
  assert.equal((await waitFor(first, 'role')).role, 'master');

  const second = await connect(port);
  assert.equal((await waitFor(second, 'role')).role, 'slave');

  first.close();
  second.close();
});

test('sync-ping is answered with the four NTP timestamps', async (t) => {
  const port = await startServer(t);
  const client = await connect(port);
  await waitFor(client, 'role');

  const T1 = Date.now();
  client.send(JSON.stringify({ type: 'sync-ping', requestId: 'req-1', T1 }));
  const pong = await waitFor(client, 'sync-pong');

  assert.equal(pong.requestId, 'req-1');
  assert.equal(pong.T1, T1);
  // T2/T3 are what the offset formula needs; a server sending only T4
  // leaves the client unable to compute one correctly.
  assert.equal(typeof pong.T2, 'number');
  assert.equal(typeof pong.T3, 'number');
  assert.ok(pong.T2 >= T1, 'the server stamped a receive time before the send');

  client.close();
});

test('the master is answered too, not just followers', async (t) => {
  const port = await startServer(t);
  const master = await connect(port);
  assert.equal((await waitFor(master, 'role')).role, 'master');

  master.send(JSON.stringify({ type: 'sync-ping', requestId: 'req-m', T1: Date.now() }));
  const pong = await waitFor(master, 'sync-pong');

  // The server is the shared reference clock, so the master needs an
  // offset against it exactly like anyone else.
  assert.equal(pong.requestId, 'req-m');
  master.close();
});

test('every playback message from the master reaches followers', async (t) => {
  const port = await startServer(t);
  const master = await connect(port);
  await waitFor(master, 'role');
  const follower = await connect(port);
  await waitFor(follower, 'role');

  // `play` was missing from the relay list, so SyncAudio.play() reached the
  // server and stopped there.
  const relayed = [
    { type: 'start', startTime: Date.now() + 1000 },
    { type: 'play' },
    { type: 'pause' },
    { type: 'stop' },
    { type: 'seek', time: 42.5 },
    { type: 'seeking' },
    { type: 'timeupdate', time: 43 },
    { type: 'track-change', track: 'other.mp3' }
  ];

  for (const message of relayed) {
    master.send(JSON.stringify(message));
    const received = await waitFor(follower, message.type);
    assert.equal(received.type, message.type, `${message.type} was not relayed`);
  }

  master.close();
  follower.close();
});

test('a follower cannot drive playback', async (t) => {
  const port = await startServer(t);
  const master = await connect(port);
  await waitFor(master, 'role');
  const follower = await connect(port);
  await waitFor(follower, 'role');

  follower.send(JSON.stringify({ type: 'stop' }));

  await assert.rejects(
    () => waitFor(master, 'stop', 300),
    /timed out/,
    'a follower managed to stop the session'
  );

  master.close();
  follower.close();
});

test('malformed frames do not bring the server down', async (t) => {
  const port = await startServer(t);
  const client = await connect(port);
  await waitFor(client, 'role');

  client.send('this is not json');
  client.send(JSON.stringify({ noTypeField: true }));

  // The connection must survive; a ping still gets an answer.
  client.send(JSON.stringify({ type: 'sync-ping', requestId: 'req-2', T1: Date.now() }));
  const pong = await waitFor(client, 'sync-pong');
  assert.equal(pong.requestId, 'req-2');

  client.close();
});

test('an alias update is broadcast to everyone', async (t) => {
  const port = await startServer(t);
  const master = await connect(port);
  await waitFor(master, 'role');
  const follower = await connect(port);
  await waitFor(follower, 'role');

  follower.messages.length = 0;
  master.send(JSON.stringify({ type: 'set-alias', alias: 'Happy Blue Lion' }));

  const update = await waitFor(follower, 'session-update');
  assert.ok(
    update.sessions.some(s => s.alias === 'Happy Blue Lion'),
    'the alias never reached the other client'
  );

  master.close();
  follower.close();
});

test('a new master is promoted when the current one leaves', async (t) => {
  const port = await startServer(t);
  const first = await connect(port);
  await waitFor(first, 'role');
  const second = await connect(port);
  assert.equal((await waitFor(second, 'role')).role, 'slave');

  second.messages.length = 0;
  first.close();

  const promotion = await waitFor(second, 'role');
  assert.equal(promotion.role, 'master', 'the session was left without a master');

  second.close();
});
