import test from 'node:test';
import assert from 'node:assert/strict';

import {
  lookupLatency,
  getLatencyFromDB,
  updateLatencyDB,
  listKnownModels,
  DEFAULT_LATENCY
} from '../../src/database.js';

test('exact model name returns its reference latency', () => {
  assert.equal(getLatencyFromDB('AirPods Pro (2nd Generation)'), 40);
  assert.equal(getLatencyFromDB('Sony WH-1000XM5'), 80);
});

test('matching ignores case and surrounding whitespace', () => {
  assert.equal(getLatencyFromDB('  sony wh-1000xm5  '), 80);
});

test('an OS label containing the model still matches', () => {
  const result = lookupLatency('Headphones (Sony WH-1000XM4 Stereo)');
  assert.equal(result.matched, true);
  assert.equal(result.model, 'Sony WH-1000XM4');
  assert.equal(result.latency, 85);
});

test('a miss is reported as such rather than disguised as a hit', () => {
  const result = lookupLatency('Totally Unknown Headset 9000');
  assert.equal(result.matched, false);
  assert.equal(result.model, null);
  // The caller needs `matched` to tell this apart from a genuine 80 ms entry.
  assert.equal(result.latency, DEFAULT_LATENCY);
});

test('short queries do not match by substring', () => {
  // "ea" appears inside "Beats"; a naive substring scan would return a
  // latency for it and silently mis-compensate the output.
  for (const query of ['a', 'ea', 'pro']) {
    assert.equal(lookupLatency(query).matched, false, `"${query}" should not match`);
  }
});

test('the most specific entry wins over a shorter one', () => {
  const result = lookupLatency('Sony WF-1000XM5');
  assert.equal(result.model, 'Sony WF-1000XM5');
  assert.equal(result.latency, 70);
});

test('invalid input falls back to the default without throwing', () => {
  for (const input of [null, undefined, '', 42, {}, []]) {
    const result = lookupLatency(input);
    assert.equal(result.matched, false);
    assert.equal(result.latency, DEFAULT_LATENCY);
  }
});

test('updateLatencyDB registers a model and rejects bad values', () => {
  assert.equal(updateLatencyDB('Test Headset Alpha', 123), true);
  assert.equal(getLatencyFromDB('Test Headset Alpha'), 123);

  assert.equal(updateLatencyDB('Test Headset Beta', -5), false);
  assert.equal(updateLatencyDB('Test Headset Beta', NaN), false);
  assert.equal(updateLatencyDB('Test Headset Beta', 'fast'), false);
  assert.equal(updateLatencyDB('', 50), false);
});

test('every catalogued latency is a plausible positive duration', () => {
  const models = listKnownModels();
  assert.ok(models.length >= 30, `expected a populated catalogue, got ${models.length}`);
  for (const model of models) {
    const latency = getLatencyFromDB(model);
    assert.ok(
      Number.isFinite(latency) && latency > 0 && latency < 500,
      `${model} has an implausible latency: ${latency}`
    );
  }
});
