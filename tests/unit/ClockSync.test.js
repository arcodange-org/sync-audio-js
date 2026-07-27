import test from 'node:test';
import assert from 'node:assert/strict';

import { ClockSync } from '../../src/ClockSync.js';
import { FakeWebSocket } from './helpers/FakeWebSocket.js';

/**
 * Answer a sync-ping as a server whose clock leads the client by `offsetMs`,
 * behind a symmetric network path of `rttMs` total.
 *
 * The delay is really slept rather than merely stamped: the client reads its
 * own Date.now() for T4, so a synchronous reply would report a round trip of
 * ~0 no matter what the timestamps claim, and the resulting offset would be
 * wrong by rtt/2 — an artefact of the harness, not of the formula.
 *
 * @param {FakeWebSocket} ws
 * @param {{offsetMs: number, rttMs: number}} link
 * @returns {() => void} Clears any in-flight timers.
 */
function serverRespondingWith(ws, { offsetMs, rttMs }) {
  const timers = new Set();
  const later = (fn, delay) => {
    const timer = setTimeout(() => { timers.delete(timer); fn(); }, delay);
    timers.add(timer);
  };

  ws.onSend = (message) => {
    if (message.type !== 'sync-ping') return;
    later(() => {
      // Stamped on arrival, on the server's clock.
      const serverInstant = Date.now() + offsetMs;
      later(() => {
        ws.receive({
          type: 'sync-pong',
          requestId: message.requestId,
          T1: message.T1,
          T2: serverInstant,
          T3: serverInstant,
          T4: serverInstant
        });
      }, rttMs / 2);
    }, rttMs / 2);
  };

  return () => { timers.forEach(clearTimeout); timers.clear(); };
}

test('recovers a positive server offset from one round trip', async () => {
  const ws = new FakeWebSocket();
  serverRespondingWith(ws, { offsetMs: 120, rttMs: 40 });

  const clock = new ClockSync(ws);
  const { offset, roundTripTime } = await clock.measureClockOffset();

  // The measurement is taken against a live Date.now(), so allow a few ms
  // of scheduling slack rather than demanding an exact figure.
  assert.ok(Math.abs(offset - 120) < 15, `offset was ${offset}, expected ~120`);
  assert.ok(Math.abs(roundTripTime - 40) < 15, `rtt was ${roundTripTime}, expected ~40`);

  clock.destroy();
});

test('a server that lags produces a negative offset', async () => {
  const ws = new FakeWebSocket();
  serverRespondingWith(ws, { offsetMs: -200, rttMs: 30 });

  const clock = new ClockSync(ws);
  const { offset } = await clock.measureClockOffset();

  // Sign matters: an inverted formula still yields a plausible magnitude
  // while scheduling every peer on the wrong side of the reference.
  assert.ok(offset < 0, `expected a negative offset, got ${offset}`);
  assert.ok(Math.abs(offset + 200) < 15, `offset was ${offset}, expected ~-200`);

  clock.destroy();
});

test('round-trip delay alone does not register as clock offset', async () => {
  const ws = new FakeWebSocket();
  // Clocks agree; only the network is slow.
  serverRespondingWith(ws, { offsetMs: 0, rttMs: 300 });

  const clock = new ClockSync(ws);
  const { offset, roundTripTime } = await clock.measureClockOffset();

  assert.ok(Math.abs(offset) < 20, `latency leaked into the offset: ${offset}`);
  assert.ok(roundTripTime > 250, `rtt was ${roundTripTime}, expected ~300`);

  clock.destroy();
});

test('getSyncedTime applies the accepted offset', async () => {
  const ws = new FakeWebSocket();
  serverRespondingWith(ws, { offsetMs: 250, rttMs: 20 });

  const clock = new ClockSync(ws);
  assert.equal(clock.getClockOffset(), 0);

  await clock.sync();

  assert.ok(Math.abs(clock.getClockOffset() - 250) < 15);
  const delta = clock.getSyncedTime() - Date.now();
  assert.ok(Math.abs(delta - 250) < 20, `synced time drifted by ${delta}`);

  clock.destroy();
});

test('an implausible offset is rejected instead of applied', async () => {
  const ws = new FakeWebSocket();
  serverRespondingWith(ws, { offsetMs: 10000, rttMs: 20 });

  const clock = new ClockSync(ws, { maxOffset: 500 });
  const accepted = await clock.sync();

  assert.equal(accepted, null);
  assert.equal(clock.getClockOffset(), 0, 'a rejected sample must not move the clock');

  clock.destroy();
});

test('the median of several samples ignores a single outlier', async () => {
  const ws = new FakeWebSocket();
  const offsets = [100, 100, 400, 100, 100];
  let call = 0;
  ws.onSend = (message) => {
    if (message.type !== 'sync-ping') return;
    const offsetMs = offsets[call++];
    setTimeout(() => {
      const serverInstant = Date.now() + offsetMs;
      setTimeout(() => {
        ws.receive({
          type: 'sync-pong',
          requestId: message.requestId,
          T1: message.T1,
          T2: serverInstant,
          T3: serverInstant,
          T4: serverInstant
        });
      }, 5);
    }, 5);
  };

  const clock = new ClockSync(ws, { sampleWindow: 5 });
  for (let i = 0; i < offsets.length; i++) await clock.sync();

  assert.ok(
    Math.abs(clock.getClockOffset() - 100) < 20,
    `outlier moved the offset to ${clock.getClockOffset()}`
  );

  clock.destroy();
});

test('a request that is never answered rejects rather than hanging', async () => {
  const ws = new FakeWebSocket();
  const clock = new ClockSync(ws, { timeout: 50 });

  await assert.rejects(() => clock.measureClockOffset(), /Sync timeout/);
  assert.equal(clock.state.pendingRequests.size, 0, 'the pending request must be cleared');

  clock.destroy();
});

test('sending on a closed socket rejects instead of throwing', async () => {
  const ws = new FakeWebSocket({ readyState: 3 });
  const clock = new ClockSync(ws);

  await assert.rejects(() => clock.measureClockOffset(), /not open/);

  clock.destroy();
});

test('a stale pong for an unknown request is ignored', () => {
  const ws = new FakeWebSocket();
  const clock = new ClockSync(ws);

  ws.receive({ type: 'sync-pong', requestId: 'never-sent', T1: 0, T2: 0, T3: 0, T4: 0 });

  assert.equal(clock.getClockOffset(), 0);
  clock.destroy();
});

test('malformed frames do not break the message handler', () => {
  const ws = new FakeWebSocket();
  const clock = new ClockSync(ws);

  assert.doesNotThrow(() => ws.receive('not json at all'));
  clock.destroy();
});

test('destroy detaches the socket listener and stops the timer', async () => {
  const ws = new FakeWebSocket();
  const clock = new ClockSync(ws, { pingInterval: 10 });
  serverRespondingWith(ws, { offsetMs: 0, rttMs: 5 });

  assert.equal(ws.listenerCount('message'), 1);
  clock.startPeriodicSync();
  clock.destroy();

  assert.equal(ws.listenerCount('message'), 0);
  assert.equal(clock.periodicSyncInterval, null);

  const sentAfterDestroy = ws.sent.length;
  await new Promise(resolve => setTimeout(resolve, 40));
  assert.equal(ws.sent.length, sentAfterDestroy, 'periodic sync kept running after destroy');
});

test('the documented failure modes of the old formula are what the fix removes', async (t) => {
  // These numbers appear in AUDIT.md, CHANGELOG.md and PROTOCOL.md. Pinned
  // here so the documentation cannot drift away from the behaviour.
  //
  // The original code used the client's receive instant in place of the
  // server's T2, giving `3R/4 - offset/2` for a round trip R.
  const oldFormula = (T1, serverStamp, T4) => ((T4 - T1) + (T4 - serverStamp)) / 2;

  const cases = [
    { theta: 0, rtt: 300, oldResult: 225 },
    { theta: 120, rtt: 40, oldResult: -30 },
    { theta: -200, rtt: 30, oldResult: 122.5 }
  ];

  for (const { theta, rtt, oldResult } of cases) {
    const T1 = 0;
    const serverStamp = T1 + rtt / 2 + theta;
    const T4 = T1 + rtt;
    assert.equal(
      oldFormula(T1, serverStamp, T4), oldResult,
      `documented old-formula result for theta=${theta}, rtt=${rtt} is wrong`
    );
  }

  // And the shipped implementation recovers each offset for real.
  for (const { theta, rtt } of cases) {
    const ws = new FakeWebSocket();
    serverRespondingWith(ws, { offsetMs: theta, rttMs: rtt });
    const clock = new ClockSync(ws);
    const { offset } = await clock.measureClockOffset();
    assert.ok(
      Math.abs(offset - theta) < 20,
      `expected ~${theta}, got ${offset} (rtt ${rtt})`
    );
    clock.destroy();
  }
});
