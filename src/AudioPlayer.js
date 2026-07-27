const DEFAULT_CONFIG = {
  preload: 'auto',
  volume: 1.0,
  maxRetries: 3,
  latencyCompensation: 0,
  // Timeout (ms) waiting for the media element to buffer enough data.
  readyTimeout: 5000,
  // Clock source used by playAt(). Overridden by SyncAudio with the
  // clock-synchronised time so scheduling accounts for the peer offset.
  now: () => Date.now()
};

const EVENTS = ['play', 'pause', 'stop', 'error', 'timeupdate', 'seeking', 'seeked', 'ended'];

/** Human-readable text for each HTMLMediaElement MediaError code. */
const MEDIA_ERROR_MESSAGES = {
  1: 'Playback aborted',
  2: 'Network error while loading audio',
  3: 'Audio decoding failed',
  4: 'Audio source not supported or unreachable'
};

/** Error raised for an HTMLMediaElement failure, with the media details kept. */
export class MediaPlaybackError extends Error {
  /**
   * @param {string} message
   * @param {number|undefined} code - MediaError code, when the element gave one
   * @param {Event|undefined} originalEvent - the DOM event that triggered this
   */
  constructor(message, code, originalEvent) {
    super(message);
    this.name = 'MediaPlaybackError';
    this.code = code;
    this.originalEvent = originalEvent;
  }
}

/**
 * Turn a media `error` event into an Error carrying a usable message.
 *
 * The element dispatches a bare Event whose `message` is undefined, so
 * forwarding it as-is left consumers reporting "unknown error" for every
 * media failure. The original event stays available on `.originalEvent`.
 *
 * @param {Event} event
 * @param {HTMLMediaElement} audio
 * @returns {MediaPlaybackError}
 */
function toMediaError(event, audio) {
  const mediaError = audio && audio.error;
  const code = mediaError ? mediaError.code : undefined;
  const detail = (mediaError && mediaError.message) || MEDIA_ERROR_MESSAGES[code];
  return new MediaPlaybackError(detail || 'Audio playback error', code, event);
}

function emptyListeners() {
  return EVENTS.reduce((acc, event) => {
    acc[event] = [];
    return acc;
  }, {});
}

export class AudioPlayer {
  constructor(audio, options = {}) {
    this.config = { ...DEFAULT_CONFIG, ...options };
    // Listeners must exist before _setupAudio() wires DOM handlers, otherwise
    // an event firing during construction throws on an undefined bucket.
    this._listeners = emptyListeners();
    this._isPlaying = false;
    this._destroyed = false;
    this._stopping = false;
    this._pendingPlayAt = null;
    this.audio = typeof audio === 'string' ? new Audio(audio) : audio;
    this._domHandlers = {};
    this._setupAudio();
  }

  _setupAudio() {
    this.audio.preload = this.config.preload;
    this.audio.volume = this.config.volume;

    this._domHandlers = {
      play: () => { this._isPlaying = true; this._notifyListeners('play'); },
      // During stop() the element also fires `pause`; suppress it so consumers
      // see a single `stop` rather than `pause` immediately followed by `stop`.
      pause: () => { this._isPlaying = false; if (!this._stopping) this._notifyListeners('pause'); },
      ended: () => { this._isPlaying = false; this._notifyListeners('ended'); this._notifyListeners('stop'); },
      error: (e) => this._notifyListeners('error', toMediaError(e, this.audio)),
      timeupdate: () => this._notifyListeners('timeupdate', this.audio.currentTime),
      seeking: () => this._notifyListeners('seeking', this.audio.currentTime),
      seeked: () => this._notifyListeners('seeked', this.audio.currentTime)
    };

    Object.entries(this._domHandlers).forEach(([event, handler]) => {
      this.audio.addEventListener(event, handler);
    });
  }

  _notifyListeners(event, data) {
    const listeners = this._listeners[event];
    if (!listeners) return;
    // Copy first: a listener may unsubscribe itself during dispatch.
    listeners.slice().forEach(listener => {
      try { listener(data); } catch (e) { console.error(`Error in ${event} listener:`, e); }
    });
  }

  addEventListener(event, listener) {
    if (!this._listeners[event]) this._listeners[event] = [];
    this._listeners[event].push(listener);
  }

  removeEventListener(event, listener) {
    if (this._listeners[event]) {
      this._listeners[event] = this._listeners[event].filter(l => l !== listener);
    }
  }

  /**
   * Swap the media source. No-op when the file is already loaded, so callers
   * can invoke it defensively without restarting playback.
   * @param {string} file - URL of the audio file
   */
  setFile(file) {
    if (!file) return;
    // audio.src is resolved to an absolute URL by the browser, compare both.
    if (this.audio.src === file || this.audio.currentSrc === file) return;
    const wasPlaying = this._isPlaying;
    this.audio.src = file;
    this.audio.load();
    if (wasPlaying) {
      this.audio.play().catch(e => this._notifyListeners('error', e));
    }
  }

  /**
   * @returns {HTMLAudioElement} The underlying media element.
   */
  getAudioElement() {
    return this.audio;
  }

  async isReady() {
    if (this.audio.readyState >= 4 /* HAVE_ENOUGH_DATA */) return true;
    if (this.audio.error) return false;
    return new Promise((resolve) => {
      let settled = false;
      const finish = (value) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        this.audio.removeEventListener('canplaythrough', onReady);
        this.audio.removeEventListener('error', onError);
        resolve(value);
      };
      const onReady = () => finish(true);
      const onError = () => finish(false);
      const timer = setTimeout(() => finish(false), this.config.readyTimeout);
      this.audio.addEventListener('canplaythrough', onReady);
      this.audio.addEventListener('error', onError);
    });
  }

  getCurrentTime() { return this.audio.currentTime; }
  setCurrentTime(time) { this.audio.currentTime = time; }
  /** Alias of setCurrentTime, kept because it is the name used across the API. */
  setTime(time) { this.setCurrentTime(time); }
  getDuration() { return this.audio.duration; }
  getBuffered() { return this.audio.buffered; }
  isPlaying() { return this._isPlaying; }

  /**
   * Start playback at an absolute instant on the synchronised clock.
   * @param {number} syncedStartTime - Target instant, in synced-clock ms
   * @param {number} bluetoothLatency - Output device latency in ms
   * @param {number} additionalLatency - Extra user compensation in ms
   */
  async playAt(syncedStartTime, bluetoothLatency = 0, additionalLatency = 0) {
    const totalLatencyCompensation =
      bluetoothLatency + additionalLatency + this.config.latencyCompensation;
    // config.now() is on the same timebase as syncedStartTime.
    const delay = syncedStartTime - this.config.now() - totalLatencyCompensation;

    this.cancelScheduledPlay();

    if (delay <= 0) {
      await this._playImmediately();
      return;
    }

    // Pre-buffer while waiting so the scheduled instant is not spent loading.
    const readyPromise = this.isReady();
    await new Promise(resolve => {
      this._pendingPlayAt = setTimeout(() => {
        this._pendingPlayAt = null;
        resolve();
      }, delay);
    });
    await readyPromise;
    if (this._destroyed) return;
    await this._playImmediately();
  }

  /** Cancel a playback scheduled by playAt() that has not fired yet. */
  cancelScheduledPlay() {
    if (this._pendingPlayAt !== null) {
      clearTimeout(this._pendingPlayAt);
      this._pendingPlayAt = null;
    }
  }

  async _playImmediately() {
    const ready = await this.isReady();
    if (!ready) {
      const error = new Error('Audio not ready to play');
      this._notifyListeners('error', error);
      throw error;
    }
    await this.audio.play();
    this._isPlaying = true;
  }

  async play() { await this._playImmediately(); }
  pause() { this.cancelScheduledPlay(); this.audio.pause(); }
  stop() {
    this.cancelScheduledPlay();
    this._stopping = true;
    try {
      this.audio.pause();
      this.audio.currentTime = 0;
    } finally {
      this._stopping = false;
    }
    this._isPlaying = false;
    this._notifyListeners('stop');
  }
  setVolume(volume) { this.audio.volume = Math.min(Math.max(volume, 0), 1); }
  getVolume() { return this.audio.volume; }

  destroy() {
    this._destroyed = true;
    this.cancelScheduledPlay();
    this.audio.pause();
    // Detach DOM handlers, otherwise the element keeps this instance alive.
    Object.entries(this._domHandlers).forEach(([event, handler]) => {
      this.audio.removeEventListener(event, handler);
    });
    this._domHandlers = {};
    this._listeners = emptyListeners();
  }
}

export function createAudioPlayer(audio, options = {}) {
  return new AudioPlayer(audio, options);
}

export default AudioPlayer;
