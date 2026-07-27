/**
 * Minimal HTMLAudioElement stand-in for unit tests.
 *
 * Covers the surface AudioPlayer touches: src/preload/volume/currentTime,
 * play/pause, readyState, and DOM-style event dispatch. Assigning
 * `currentTime` fires `seeking` then `seeked`, and `play()` fires `play`,
 * mirroring how a real element behaves.
 */
export class FakeAudioElement {
  constructor({ readyState = 4 } = {}) {
    this.src = '';
    this.currentSrc = '';
    this.preload = 'none';
    this.volume = 1;
    this.duration = 120;
    this.paused = true;
    this.readyState = readyState;
    this.error = null;
    this.loadCount = 0;
    this.playCount = 0;
    this._currentTime = 0;
    this._listeners = new Map();
  }

  get currentTime() { return this._currentTime; }

  set currentTime(value) {
    this._currentTime = value;
    this.dispatch('seeking');
    this.dispatch('seeked');
  }

  addEventListener(type, listener) {
    if (!this._listeners.has(type)) this._listeners.set(type, []);
    this._listeners.get(type).push(listener);
  }

  removeEventListener(type, listener) {
    const listeners = this._listeners.get(type);
    if (!listeners) return;
    this._listeners.set(type, listeners.filter(l => l !== listener));
  }

  listenerCount(type) {
    return (this._listeners.get(type) || []).length;
  }

  dispatch(type, payload) {
    (this._listeners.get(type) || []).slice().forEach(listener => listener(payload));
  }

  load() {
    this.loadCount++;
    this.currentSrc = this.src;
  }

  async play() {
    this.playCount++;
    this.paused = false;
    this.dispatch('play');
  }

  pause() {
    this.paused = true;
    this.dispatch('pause');
  }
}
