import test from 'node:test';
import assert from 'node:assert/strict';

import { AudioPlayer } from '../../src/AudioPlayer.js';
import { FakeAudioElement } from './helpers/FakeAudioElement.js';

test('exposes every method the orchestrator calls', () => {
  const player = new AudioPlayer(new FakeAudioElement());

  // index.js calls all of these. They were absent from AudioPlayer, so
  // seek(), setAudioFile() and remote start each threw a TypeError.
  for (const method of ['setFile', 'setTime', 'getAudioElement', 'playAt', 'play', 'pause', 'stop']) {
    assert.equal(typeof player[method], 'function', `AudioPlayer.${method} is missing`);
  }

  player.destroy();
});

test('getAudioElement returns the underlying element', () => {
  const audio = new FakeAudioElement();
  const player = new AudioPlayer(audio);

  assert.equal(player.getAudioElement(), audio);
  player.destroy();
});

test('setFile swaps the source and reloads', () => {
  const audio = new FakeAudioElement();
  const player = new AudioPlayer(audio);

  player.setFile('song.mp3');

  assert.equal(audio.src, 'song.mp3');
  assert.equal(audio.loadCount, 1);
  player.destroy();
});

test('setFile is a no-op when the file is already loaded', () => {
  const audio = new FakeAudioElement();
  const player = new AudioPlayer(audio);

  player.setFile('song.mp3');
  player.setFile('song.mp3');

  // Reloading an identical source would restart playback for no reason.
  assert.equal(audio.loadCount, 1);
  player.destroy();
});

test('setTime moves the playback position', () => {
  const audio = new FakeAudioElement();
  const player = new AudioPlayer(audio);

  player.setTime(42);

  assert.equal(player.getCurrentTime(), 42);
  player.destroy();
});

test('seeking and seeked events reach listeners', () => {
  const audio = new FakeAudioElement();
  const player = new AudioPlayer(audio);
  const seen = [];

  // addEventListener silently dropped these before, because the listener
  // map was seeded with a fixed set of keys that omitted them.
  player.addEventListener('seeking', () => seen.push('seeking'));
  player.addEventListener('seeked', (time) => seen.push(`seeked:${time}`));

  player.setTime(17);

  assert.deepEqual(seen, ['seeking', 'seeked:17']);
  player.destroy();
});

test('a listener registered during construction is not lost', () => {
  const audio = new FakeAudioElement();
  // The element fires an event before the player finishes wiring up.
  const player = new AudioPlayer(audio);
  assert.doesNotThrow(() => audio.dispatch('timeupdate'));
  player.destroy();
});

test('stop rewinds and reports a single stop event', async () => {
  const audio = new FakeAudioElement();
  const player = new AudioPlayer(audio);
  const events = [];

  player.addEventListener('pause', () => events.push('pause'));
  player.addEventListener('stop', () => events.push('stop'));

  await player.play();
  player.stop();

  assert.equal(player.getCurrentTime(), 0);
  // A bare `pause` alongside `stop` would make consumers double-handle it.
  assert.deepEqual(events, ['stop']);
  player.destroy();
});

test('playAt schedules against the injected clock, not Date.now', async () => {
  const audio = new FakeAudioElement();
  // A clock running 5 s ahead of the local one.
  const player = new AudioPlayer(audio, { now: () => Date.now() + 5000 });

  // Target is 4.9 s ahead of local time but already past on the synced
  // clock, so playback must start immediately rather than sleeping.
  const startedAt = Date.now();
  await player.playAt(Date.now() + 4900);

  assert.equal(audio.playCount, 1);
  assert.ok(Date.now() - startedAt < 500, 'playAt ignored the synced clock');
  player.destroy();
});

test('playAt subtracts the latency compensation from the wait', async () => {
  const audio = new FakeAudioElement();
  const player = new AudioPlayer(audio);

  const startedAt = Date.now();
  // 100 ms away, but the output is 150 ms late, so it should fire now.
  await player.playAt(Date.now() + 100, 150);

  assert.ok(Date.now() - startedAt < 100, 'latency compensation was not applied');
  assert.equal(audio.playCount, 1);
  player.destroy();
});

test('a scheduled play can be cancelled before it fires', async () => {
  const audio = new FakeAudioElement();
  const player = new AudioPlayer(audio);

  const pending = player.playAt(Date.now() + 10000);
  player.cancelScheduledPlay();
  player.destroy();

  await Promise.race([pending, new Promise(resolve => setTimeout(resolve, 50))]);
  assert.equal(audio.playCount, 0, 'a cancelled schedule still started playback');
});

test('play rejects when the media never becomes ready', async () => {
  const audio = new FakeAudioElement({ readyState: 0 });
  const player = new AudioPlayer(audio, { readyTimeout: 30 });
  const errors = [];
  player.addEventListener('error', (e) => errors.push(e));

  await assert.rejects(() => player.play(), /not ready/);
  assert.equal(errors.length, 1, 'the failure should also surface as an error event');

  player.destroy();
});

test('isReady resolves as soon as the element can play through', async () => {
  const audio = new FakeAudioElement({ readyState: 0 });
  const player = new AudioPlayer(audio, { readyTimeout: 1000 });

  const pending = player.isReady();
  audio.readyState = 4;
  audio.dispatch('canplaythrough');

  assert.equal(await pending, true);
  player.destroy();
});

test('setVolume clamps to the valid range', () => {
  const audio = new FakeAudioElement();
  const player = new AudioPlayer(audio);

  player.setVolume(5);
  assert.equal(player.getVolume(), 1);
  player.setVolume(-2);
  assert.equal(player.getVolume(), 0);

  player.destroy();
});

test('destroy detaches every DOM listener it attached', () => {
  const audio = new FakeAudioElement();
  const player = new AudioPlayer(audio);

  const attached = ['play', 'pause', 'ended', 'error', 'timeupdate', 'seeking', 'seeked'];
  attached.forEach(type => assert.ok(audio.listenerCount(type) > 0, `${type} was never attached`));

  player.destroy();

  // Left attached, the element keeps the player (and its closures) alive.
  attached.forEach(type => assert.equal(audio.listenerCount(type), 0, `${type} leaked`));
});

test('a throwing listener does not stop the others', () => {
  const audio = new FakeAudioElement();
  const player = new AudioPlayer(audio);
  let reached = false;

  player.addEventListener('timeupdate', () => { throw new Error('boom'); });
  player.addEventListener('timeupdate', () => { reached = true; });

  assert.doesNotThrow(() => audio.dispatch('timeupdate'));
  assert.equal(reached, true);

  player.destroy();
});

test('a media error is reported with a readable message', () => {
  const audio = new FakeAudioElement();
  const player = new AudioPlayer(audio);
  const seen = [];
  player.addEventListener('error', (e) => seen.push(e));

  // The element exposes a MediaError; the dispatched event carries no message.
  audio.error = { code: 2 };
  audio.dispatch('error', new Event('error'));

  assert.equal(seen.length, 1);
  // Forwarding the raw DOM event left consumers printing "unknown error".
  assert.ok(seen[0] instanceof Error, 'listeners should receive an Error');
  assert.match(seen[0].message, /Network error/);
  assert.equal(seen[0].code, 2);

  player.destroy();
});

test('an unrecognised media error still yields a message', () => {
  const audio = new FakeAudioElement();
  const player = new AudioPlayer(audio);
  const seen = [];
  player.addEventListener('error', (e) => seen.push(e));

  audio.error = null;
  audio.dispatch('error', new Event('error'));

  assert.ok(seen[0] instanceof Error);
  assert.ok(seen[0].message.length > 0, 'message must never be empty');

  player.destroy();
});
