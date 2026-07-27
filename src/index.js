import { AudioPlayer } from './AudioPlayer.js';
import { ClockSync } from './ClockSync.js';
import {
  getBluetoothLatency,
  preMeasureBluetoothLatency,
  measureBluetoothLatency
} from './BluetoothLatency.js';
import { AudioDeviceManager } from './AudioDeviceManager.js';
import { getLatencyFromDB, updateLatencyDB, DEFAULT_LATENCY } from './database.js';

const DEFAULT_CONFIG = {
  // Transport: 'websocket' (cross-device, via a server) or 'broadcast'
  // (same-browser tabs, via BroadcastChannel).
  mode: 'websocket',
  websocketUrl: 'ws://localhost:8080',
  broadcastChannel: 'sync-audio-demo',
  audioFile: null,
  autoStart: false,
  autoMeasureLatency: true,
  latencyCompensation: 0,
  clockSyncConfig: {},
  audioPlayerConfig: {},
  sessionAlias: null,
  // In broadcast mode, become master when no other peer claims the role.
  autoMaster: true,
  manageAudioDevices: true,
  // Abort connection attempts after this many ms so _init() cannot hang.
  connectTimeout: 10000,
  // A follower resynchronises only when it drifts past this many seconds.
  // Seeking on every timeupdate makes playback stutter continuously.
  driftThreshold: 0.15
};

/**
 * Clock source for broadcast mode. Tabs in one browser share a system clock,
 * so the offset is zero by construction and no round trips are needed.
 */
class SimpleClockSync {
  constructor() {
    this.offset = 0;
    this.listeners = [];
    this.lastSyncTime = Date.now();
  }

  addListener(callback) { this.listeners.push(callback); }
  removeListener(callback) { this.listeners = this.listeners.filter(l => l !== callback); }
  getClockOffset() { return this.offset; }
  getRoundTripTime() { return 0; }
  getSyncedTime() { return Date.now() + this.offset; }
  startPeriodicSync() {}
  stopPeriodicSync() {}
  destroy() { this.listeners = []; }
}

export class SyncAudio {
  constructor(options = {}) {
    this.config = { ...DEFAULT_CONFIG, ...options };
    this.audioPlayer = null;
    this.audioDeviceManager = null;
    this.clockSync = null;
    this.websocket = null;
    this.broadcastChannel = null;
    this.isMaster = false;
    this.bluetoothLatency = 0;
    this.clientId = null;
    this.sessions = new Map();
    this._listeners = {};
    this._isSeeking = false;
    this._isPlaying = false;
    this._destroyed = false;

    this.clientId = this._generateClientId();

    // _init() is async but the constructor cannot await it. Expose the
    // promise so callers can await readiness or catch setup failures instead
    // of them surfacing as an unhandled rejection.
    this.ready = this._init();
    // Route failures to the `error` event too, so listener-only consumers
    // are not left waiting for a `ready` that never comes.
    this.ready.catch(error => {
      this._emit('error', error);
    });
  }

  async _init() {
    if (this.config.manageAudioDevices) {
      this.audioDeviceManager = new AudioDeviceManager();
      this._setupDeviceManagerEvents();
      await this.audioDeviceManager.listDevices();
      this.audioDeviceManager.watchDeviceChanges();
    }

    if (this.config.mode === 'broadcast') {
      await this._initBroadcastMode();
    } else {
      await this._initWebSocketMode();
    }

    // Must run after transport setup: in websocket mode the clock needs the
    // live socket. Previously this was never called at all, leaving
    // this.clockSync null and startSync() throwing.
    this._initClockSync();

    if (this.config.audioFile) {
      this._initAudioPlayer();
    }

    if (this.config.autoMeasureLatency) {
      await this._measureBluetoothLatency();
    }

    this._emit('ready', {
      isMaster: this.isMaster,
      bluetoothLatency: this.bluetoothLatency,
      mode: this.config.mode,
      clientId: this.clientId,
      audioDevices: this.audioDeviceManager ? this.audioDeviceManager.getBluetoothDevices() : []
    });

    return this;
  }

  _generateClientId() {
    // crypto.randomUUID avoids the collisions a 4-char random suffix allows
    // when several tabs open in the same millisecond.
    if (typeof crypto !== 'undefined' && crypto.randomUUID) {
      return `client-${crypto.randomUUID()}`;
    }
    return `client-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
  }

  _setupDeviceManagerEvents() {
    if (!this.audioDeviceManager) return;

    this.audioDeviceManager.on('devices-updated', ({ devices, bluetoothDevices }) => {
      this._emit('audio-devices-updated', { devices, bluetoothDevices });
    });

    this.audioDeviceManager.on('device-selected', ({ deviceId, device, latency, isBluetooth }) => {
      this._emit('audio-device-selected', { deviceId, device, latency, isBluetooth });

      if (isBluetooth) {
        this.bluetoothLatency = latency;
        this._emit('bluetooth-latency', { latency });
      }
    });

    this.audioDeviceManager.on('latency-updated', ({ deviceId, latency }) => {
      this._emit('device-latency-updated', { deviceId, latency });
      // Keep the compensation used for scheduling in step with the device
      // the user just recalibrated.
      if (deviceId === this.audioDeviceManager.getCurrentDeviceId()) {
        this.bluetoothLatency = latency;
        this._emit('bluetooth-latency', { latency });
      }
    });

    this.audioDeviceManager.on('error', ({ error }) => {
      this._emit('device-error', { error });
    });
  }

  async _initBroadcastMode() {
    if (typeof BroadcastChannel === 'undefined') {
      throw new Error('BroadcastChannel is not supported in this environment');
    }

    this.broadcastChannel = new BroadcastChannel(this.config.broadcastChannel);
    this.clockSync = new SimpleClockSync();
    this.isMaster = this.config.autoMaster;

    this.broadcastChannel.addEventListener('message', (event) => {
      this._handleBroadcastMessage(event.data);
    });

    this._broadcast({
      type: 'join',
      clientId: this.clientId,
      alias: this.config.sessionAlias || 'Unknown'
    });

    // Ask peers who is already present, so a late joiner learns of an
    // existing master instead of assuming the role itself.
    this._broadcast({ type: 'request-sessions', clientId: this.clientId });

    this._emit('session-update', { sessions: Array.from(this.sessions.values()) });
  }

  async _initWebSocketMode() {
    if (typeof WebSocket === 'undefined') {
      throw new Error('WebSocket is not supported in this environment');
    }

    return new Promise((resolve, reject) => {
      let settled = false;
      const finish = (fn, arg) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        fn(arg);
      };

      // Without this, an unreachable server leaves _init() pending forever
      // and `ready` never settles.
      const timer = setTimeout(() => {
        finish(reject, new Error(
          `WebSocket connection to ${this.config.websocketUrl} timed out after ${this.config.connectTimeout}ms`
        ));
      }, this.config.connectTimeout);

      try {
        this.websocket = new WebSocket(this.config.websocketUrl);
      } catch (error) {
        finish(reject, error);
        return;
      }

      this.websocket.addEventListener('open', () => {
        if (this.config.sessionAlias) {
          this._sendWs({ type: 'set-alias', alias: this.config.sessionAlias });
        }
        finish(resolve);
      });

      this.websocket.addEventListener('message', (event) => {
        let data;
        try {
          data = JSON.parse(event.data);
        } catch (e) {
          console.warn('Ignoring malformed WebSocket message');
          return;
        }
        this._handleWebSocketMessage(data);
      });

      this.websocket.addEventListener('error', (error) => {
        // After the connection is established, an error is not a setup
        // failure — surface it as an event rather than rejecting `ready`.
        if (settled) {
          this._emit('error', error);
          return;
        }
        finish(reject, new Error(`WebSocket connection to ${this.config.websocketUrl} failed`));
      });

      this.websocket.addEventListener('close', () => {
        this._emit('disconnect');
        if (!settled) {
          finish(reject, new Error('WebSocket closed before the connection was established'));
        }
      });
    });
  }

  _handleBroadcastMessage(data) {
    if (!data || typeof data.type !== 'string') return;
    // Every peer receives its own postMessage in some browsers; ignore.
    if (data.clientId === this.clientId) return;

    switch (data.type) {
    case 'join':
      this.sessions.set(data.clientId, {
        alias: data.alias,
        role: 'slave',
        clientId: data.clientId
      });
      // Tell the newcomer who we are so it can settle the master question.
      this._broadcast({
        type: 'session-info',
        clientId: this.clientId,
        alias: this.config.sessionAlias || 'Unknown',
        role: this.isMaster ? 'master' : 'slave'
      });
      this._emit('session-update', { sessions: Array.from(this.sessions.values()) });
      break;

    case 'request-sessions':
      this._broadcast({
        type: 'session-info',
        clientId: this.clientId,
        alias: this.config.sessionAlias || 'Unknown',
        role: this.isMaster ? 'master' : 'slave'
      });
      break;

    case 'session-info':
      this.sessions.set(data.clientId, {
        alias: data.alias,
        role: data.role,
        clientId: data.clientId
      });
      if (data.role === 'master' && this.isMaster) {
        // Two masters: the lowest clientId keeps the role. A deterministic
        // rule avoids both peers demoting themselves and leaving none.
        if (this.clientId > data.clientId) {
          this.isMaster = false;
          this._emit('role', { role: 'slave', clientId: this.clientId });
        }
      }
      this._emit('session-update', { sessions: Array.from(this.sessions.values()) });
      break;

    case 'leave':
      this.sessions.delete(data.clientId);
      this._emit('session-update', { sessions: Array.from(this.sessions.values()) });
      break;

    case 'track-change':
      this._emit('track-change', { track: data.track, clientId: data.clientId });
      if (!this.isMaster && this.audioPlayer) {
        this.config.audioFile = data.track;
        this.audioPlayer.setFile(data.track);
      }
      break;

    case 'set-alias': {
      const session = this.sessions.get(data.clientId);
      if (session) {
        session.alias = data.alias;
        this._emit('session-update', { sessions: Array.from(this.sessions.values()) });
      }
      break;
    }

    default:
      this._handleTransportMessage(data);
    }
  }

  _handleWebSocketMessage(data) {
    if (!data || typeof data.type !== 'string') return;

    switch (data.type) {
    case 'role':
      this.isMaster = data.role === 'master';
      this.clientId = data.clientId;
      this._emit('role', { role: data.role, clientId: data.clientId });
      break;

    case 'session-update':
      this.sessions = new Map((data.sessions || []).map(s => [s.clientId, s]));
      this._emit('session-update', { sessions: data.sessions || [] });
      break;

    case 'track-change':
      this._emit('track-change', { track: data.track, clientId: data.clientId });
      if (!this.isMaster && this.audioPlayer) {
        this.config.audioFile = data.track;
        this.audioPlayer.setFile(data.track);
      }
      break;

      // Handled by ClockSync, which listens on the same socket.
    case 'sync-pong':
    case 'set-alias':
      break;

    default:
      this._handleTransportMessage(data);
    }
  }

  /** Playback messages, identical on both transports. */
  _handleTransportMessage(data) {
    switch (data.type) {
    case 'start':
      this._emit('start', data);
      if (!this.isMaster) this._handleRemoteStart(data);
      break;

    case 'play':
      this._emit('play', data);
      if (!this.isMaster) this._handleRemotePlay();
      break;

    case 'pause':
      this._emit('pause', data);
      if (!this.isMaster) this._handleRemotePause();
      break;

    case 'stop':
      this._emit('stop', data);
      if (!this.isMaster) this._handleRemoteStop();
      break;

    case 'seek':
      this._emit('seek', { time: data.time, clientId: data.clientId });
      if (!this.isMaster && !this._isSeeking) this._handleRemoteSeek(data);
      break;

    case 'timeupdate':
      this._emit('timeupdate', { time: data.time, clientId: data.clientId });
      if (!this.isMaster && !this._isSeeking) this._handleRemoteTimeUpdate(data);
      break;

    case 'seeking':
      this._emit('seeking', { clientId: data.clientId });
      break;
    }
  }

  _handleRemoteStart(data) {
    if (!this.audioPlayer) return;
    const startTime = data.startTime || 0;
    const track = data.track || this.config.audioFile;
    this.audioPlayer.setFile(track);
    this.audioPlayer
      .playAt(startTime, this.bluetoothLatency, this.config.latencyCompensation)
      .catch(error => this._emit('error', error));
  }

  _handleRemotePlay() {
    if (this.audioPlayer && !this._isPlaying) {
      this.audioPlayer.play().catch(error => this._emit('error', error));
      this._isPlaying = true;
    }
  }

  _handleRemotePause() {
    if (this.audioPlayer && this._isPlaying) {
      this.audioPlayer.pause();
      this._isPlaying = false;
    }
  }

  _handleRemoteStop() {
    if (this.audioPlayer) {
      this.audioPlayer.stop();
      this._isPlaying = false;
    }
  }

  _handleRemoteSeek(data) {
    if (this.audioPlayer) this.audioPlayer.setTime(data.time);
  }

  /**
   * Correct drift against the master's position.
   *
   * Only acts past driftThreshold: assigning currentTime on every incoming
   * timeupdate (~4/s) restarts decoding each time and produces audible
   * stuttering rather than synchronisation.
   */
  _handleRemoteTimeUpdate(data) {
    if (!this.audioPlayer || typeof data.time !== 'number') return;
    const drift = Math.abs(this.audioPlayer.getCurrentTime() - data.time);
    if (drift > this.config.driftThreshold) {
      this.audioPlayer.setTime(data.time);
      this._emit('drift-corrected', { drift, time: data.time });
    }
  }

  _initClockSync() {
    if (this.config.mode === 'broadcast') {
      // SimpleClockSync was installed during transport setup.
      return;
    }

    if (!this.websocket) return;

    this.clockSync = new ClockSync(this.websocket, this.config.clockSyncConfig);
    this.clockSync.addListener((offset, lastSyncTime) => {
      this._emit('clock-sync', { offset, lastSyncTime });
    });
    this.clockSync.startPeriodicSync();
  }

  _initAudioPlayer() {
    this.audioPlayer = new AudioPlayer(this.config.audioFile, {
      // Schedule against the synchronised clock, not the raw local one:
      // otherwise the measured offset is never actually applied.
      now: () => this.getSyncedTime(),
      ...this.config.audioPlayerConfig
    });

    if (this.audioDeviceManager) {
      this.audioDeviceManager.setAudioElement(this.audioPlayer.getAudioElement());
    }

    this.audioPlayer.addEventListener('play', () => {
      this._isPlaying = true;
      this._emit('play');
    });
    this.audioPlayer.addEventListener('pause', () => {
      this._isPlaying = false;
      this._emit('pause');
    });
    this.audioPlayer.addEventListener('stop', () => {
      this._isPlaying = false;
      this._emit('stop');
    });
    this.audioPlayer.addEventListener('error', (error) => this._emit('error', error));

    this.audioPlayer.addEventListener('timeupdate', (time) => {
      this._emit('timeupdate', { time, clientId: this.clientId });
      if (this.isMaster && !this._isSeeking) {
        this._broadcastTimeUpdate(time);
      }
    });

    this.audioPlayer.addEventListener('seeking', () => {
      this._isSeeking = true;
      this._emit('seeking', { clientId: this.clientId });
      if (this.isMaster) this._send({ type: 'seeking', clientId: this.clientId });
    });

    this.audioPlayer.addEventListener('seeked', (time) => {
      this._isSeeking = false;
      this._emit('seeked', { time, clientId: this.clientId });
      if (this.isMaster) this._send({ type: 'seek', time, clientId: this.clientId });
    });
  }

  async _measureBluetoothLatency() {
    try {
      if (this.audioDeviceManager && this.audioDeviceManager.getCurrentDeviceId()) {
        this.bluetoothLatency = this.audioDeviceManager.getCurrentDeviceLatency();
      } else {
        this.bluetoothLatency = await getBluetoothLatency();
      }
      this._emit('bluetooth-latency', { latency: this.bluetoothLatency });
    } catch (error) {
      console.warn('Failed to measure Bluetooth latency:', error);
      this.bluetoothLatency = DEFAULT_LATENCY;
      this._emit('bluetooth-latency', { latency: this.bluetoothLatency, fallback: true });
    }
  }

  // ============================================
  // Transport
  // ============================================

  _sendWs(message) {
    // readyState 1 === OPEN. Sending on a closed socket throws.
    if (!this.websocket || this.websocket.readyState !== 1) return false;
    this.websocket.send(JSON.stringify(message));
    return true;
  }

  _broadcast(message) {
    if (!this.broadcastChannel) return false;
    this.broadcastChannel.postMessage(message);
    return true;
  }

  /** Send over whichever transport is active. */
  _send(message) {
    return this.config.mode === 'websocket'
      ? this._sendWs(message)
      : this._broadcast(message);
  }

  _broadcastTimeUpdate(time) {
    this._send({ type: 'timeupdate', time, clientId: this.clientId });
  }

  _emit(event, data) {
    if (!this._listeners[event]) return;
    this._listeners[event].slice().forEach(listener => {
      try { listener(data); } catch (e) { console.error(`Error in ${event} listener:`, e); }
    });
  }

  on(event, listener) {
    if (!this._listeners[event]) this._listeners[event] = [];
    this._listeners[event].push(listener);
    return this;
  }

  once(event, listener) {
    const wrapper = (data) => {
      this.off(event, wrapper);
      listener(data);
    };
    return this.on(event, wrapper);
  }

  off(event, listener) {
    if (this._listeners[event]) {
      this._listeners[event] = this._listeners[event].filter(l => l !== listener);
    }
    return this;
  }

  // ============================================
  // Public API
  // ============================================

  /**
   * Start synchronised playback across all peers. Master only.
   * @param {number} [startTime] - Absolute instant on the synced clock (ms).
   *   Defaults to one second ahead, leaving peers time to schedule.
   */
  async startSync(startTime) {
    if (!this.isMaster) {
      console.warn('Only master can start synchronization');
      return false;
    }
    if (!this.audioPlayer) {
      console.warn('No audio file configured');
      return false;
    }

    const actualStartTime = startTime || this.getSyncedTime() + 1000;

    this._send({
      type: 'start',
      startTime: actualStartTime,
      track: this.config.audioFile,
      clientId: this.clientId
    });

    await this.audioPlayer.playAt(
      actualStartTime, this.bluetoothLatency, this.config.latencyCompensation
    );
    this._isPlaying = true;
    return true;
  }

  /** Play or resume. */
  async play() {
    if (!this.audioPlayer) {
      console.warn('No audio file configured');
      return false;
    }
    this._send({ type: 'play', clientId: this.clientId });
    await this.audioPlayer.play();
    this._isPlaying = true;
    return true;
  }

  /** Pause playback. */
  async pause() {
    if (!this.audioPlayer) {
      console.warn('No audio file configured');
      return false;
    }
    this._send({ type: 'pause', clientId: this.clientId });
    this.audioPlayer.pause();
    this._isPlaying = false;
    return true;
  }

  /** Stop and rewind to the beginning. */
  async stop() {
    if (!this.audioPlayer) {
      console.warn('No audio file configured');
      return false;
    }
    this._send({ type: 'stop', clientId: this.clientId });
    this.audioPlayer.stop();
    this._isPlaying = false;
    return true;
  }

  /**
   * Seek to a position.
   * @param {number} time - Position in seconds
   */
  seek(time) {
    if (!this.audioPlayer) {
      console.warn('No audio file configured');
      return false;
    }
    this.audioPlayer.setTime(time);
    // The `seeked` handler broadcasts for the master, so no send here:
    // doing both emitted every seek twice.
    return true;
  }

  /**
   * Change the track.
   * @param {string} audioFile - URL of the audio file
   */
  setAudioFile(audioFile) {
    this.config.audioFile = audioFile;

    if (this.audioPlayer) {
      this.audioPlayer.setFile(audioFile);
    } else if (audioFile) {
      // No player existed because the instance was built without a file.
      this._initAudioPlayer();
    }

    if (this.isMaster) {
      this._send({ type: 'track-change', track: audioFile, clientId: this.clientId });
    }
    return true;
  }

  /**
   * Set this client's display name.
   * @param {string} alias
   */
  setSessionAlias(alias) {
    this.config.sessionAlias = alias;
    return this._send({ type: 'set-alias', alias, clientId: this.clientId });
  }

  /** Set playback volume, 0..1. */
  setVolume(volume) {
    if (!this.audioPlayer) return false;
    this.audioPlayer.setVolume(volume);
    return true;
  }

  getVolume() {
    return this.audioPlayer ? this.audioPlayer.getVolume() : 0;
  }

  // ============================================
  // Audio device management
  // ============================================

  /** @returns {Promise<Array>} Available output devices. */
  async listAudioDevices() {
    if (!this.audioDeviceManager) {
      console.warn('Audio device management not enabled');
      return [];
    }
    return this.audioDeviceManager.listDevices();
  }

  /**
   * @param {string} deviceId
   * @returns {Promise<boolean>}
   */
  async selectAudioDevice(deviceId) {
    if (!this.audioDeviceManager) {
      console.warn('Audio device management not enabled');
      return false;
    }
    return this.audioDeviceManager.selectDevice(deviceId);
  }

  /** @returns {MediaDeviceInfo|null} */
  getCurrentAudioDevice() {
    return this.audioDeviceManager ? this.audioDeviceManager.getCurrentDevice() : null;
  }

  /** @returns {Array<MediaDeviceInfo>} */
  getBluetoothDevices() {
    return this.audioDeviceManager ? this.audioDeviceManager.getBluetoothDevices() : [];
  }

  /**
   * Switch output device without interrupting playback.
   * @param {string} deviceId
   * @returns {Promise<boolean>}
   */
  async switchAudioDevice(deviceId) {
    if (!this.audioDeviceManager) {
      console.warn('Audio device management not enabled');
      return false;
    }
    return this.audioDeviceManager.switchDevice(deviceId);
  }

  /**
   * @param {string} deviceId
   * @returns {number} Latency in ms
   */
  getDeviceLatency(deviceId) {
    return this.audioDeviceManager ? this.audioDeviceManager.getDeviceLatency(deviceId) : 0;
  }

  /**
   * Pin a latency for a device, persisted across sessions.
   * @param {string} deviceId
   * @param {number} latency - Latency in ms
   */
  setDeviceLatency(deviceId, latency) {
    if (!this.audioDeviceManager) return false;
    return this.audioDeviceManager.setDeviceLatency(deviceId, latency);
  }

  /** @returns {boolean} */
  static isWebBluetoothSupported() {
    return AudioDeviceManager.isWebBluetoothSupported();
  }

  /** @returns {boolean} */
  static isSetSinkIdSupported() {
    return AudioDeviceManager.isSupported();
  }

  // ============================================
  // State
  // ============================================

  /** @returns {number} Current position in seconds. */
  getCurrentTime() {
    return this.audioPlayer ? this.audioPlayer.getCurrentTime() : 0;
  }

  /** @returns {number} Track duration in seconds. */
  getDuration() {
    return this.audioPlayer ? this.audioPlayer.getDuration() : 0;
  }

  isPlaying() { return this._isPlaying; }
  isSeeking() { return this._isSeeking; }
  getClientId() { return this.clientId; }
  getBluetoothLatency() { return this.bluetoothLatency; }

  /** @returns {number} Clock offset against the reference, in ms. */
  getClockOffset() {
    return this.clockSync ? this.clockSync.getClockOffset() : 0;
  }

  /** @returns {number} Current time on the shared clock, in ms. */
  getSyncedTime() {
    return this.clockSync ? this.clockSync.getSyncedTime() : Date.now();
  }

  /** @returns {Array} Connected peers. */
  getSessions() {
    return Array.from(this.sessions.values());
  }

  isMasterClient() { return this.isMaster; }

  /** Release every resource held by this instance. */
  destroy() {
    if (this._destroyed) return;
    this._destroyed = true;

    // Let peers drop us from their session list rather than waiting for a
    // timeout that broadcast mode has no way to detect.
    if (this.broadcastChannel) {
      this._broadcast({ type: 'leave', clientId: this.clientId });
    }

    if (this.audioPlayer) this.audioPlayer.destroy();
    if (this.clockSync) this.clockSync.destroy();
    if (this.websocket) this.websocket.close();
    if (this.broadcastChannel) this.broadcastChannel.close();
    if (this.audioDeviceManager) this.audioDeviceManager.destroy();

    this.audioPlayer = null;
    this.clockSync = null;
    this.websocket = null;
    this.broadcastChannel = null;
    this.audioDeviceManager = null;
    this.sessions.clear();
    this._listeners = {};
  }
}

export {
  AudioPlayer,
  ClockSync,
  AudioDeviceManager,
  getBluetoothLatency,
  preMeasureBluetoothLatency,
  measureBluetoothLatency,
  getLatencyFromDB,
  updateLatencyDB,
  DEFAULT_LATENCY
};

export default SyncAudio;
