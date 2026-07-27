/**
 * AudioDeviceManager - audio output device management.
 *
 * Responsibilities:
 * - enumerate available audio output devices
 * - select a specific output device (setSinkId)
 * - flag likely Bluetooth devices
 * - track per-device latency, persisted across sessions
 * - switch device during playback without losing position
 */

import { lookupLatency, BLUETOOTH_LATENCY_DB, DEFAULT_LATENCY } from './database.js';

/**
 * Substrings that suggest a wireless output. Deliberately limited to terms
 * that imply the transport itself — brand names are not included because a
 * wired Sony or Bose headset would be misclassified as Bluetooth and get a
 * latency compensation it does not need.
 */
const BLUETOOTH_KEYWORDS = [
  'bluetooth', 'wireless', 'airpod', 'air pods', 'galaxy bud', 'pixel bud',
  'freebud', 'earbud', 'earbuds', 'a2dp', 'hands-free', 'headset'
];

const STORAGE_KEY = 'syncAudio:deviceLatencies';

/** localStorage throws in private mode and is absent outside browsers. */
function safeStorage() {
  try {
    if (typeof localStorage === 'undefined') return null;
    return localStorage;
  } catch (e) {
    return null;
  }
}

export class AudioDeviceManager {
  constructor(audioElement = null) {
    this.audioElement = audioElement;
    this.devices = [];
    this.bluetoothDevices = [];
    // Initialised here too: getOtherDevices() is reachable before listDevices().
    this.otherDevices = [];
    this.currentDeviceId = null;
    this.deviceLatencies = new Map();
    this._listeners = {};
    this._onDeviceChange = null;

    this._loadSavedLatencies();
  }

  _loadSavedLatencies() {
    const storage = safeStorage();
    if (!storage) return;
    try {
      const saved = storage.getItem(STORAGE_KEY);
      if (!saved) return;
      const parsed = JSON.parse(saved);
      Object.entries(parsed).forEach(([deviceId, latency]) => {
        if (typeof latency === 'number' && Number.isFinite(latency)) {
          this.deviceLatencies.set(deviceId, latency);
        }
      });
    } catch (e) {
      console.warn('Failed to load saved latencies:', e);
    }
  }

  _saveLatencies() {
    const storage = safeStorage();
    if (!storage) return;
    try {
      const obj = {};
      this.deviceLatencies.forEach((latency, deviceId) => {
        obj[deviceId] = latency;
      });
      storage.setItem(STORAGE_KEY, JSON.stringify(obj));
    } catch (e) {
      console.warn('Failed to save latencies:', e);
    }
  }

  /** @returns {boolean} Whether the browser supports HTMLAudioElement.setSinkId. */
  static isSupported() {
    return typeof HTMLAudioElement !== 'undefined' && 'setSinkId' in HTMLAudioElement.prototype;
  }

  /** @returns {boolean} Whether the Web Bluetooth API is exposed. */
  static isWebBluetoothSupported() {
    return typeof navigator !== 'undefined' && 'bluetooth' in navigator;
  }

  /**
   * Enumerate audio output devices and classify them.
   *
   * Note: browsers return empty labels until the page holds a microphone
   * permission, so Bluetooth detection only works after getUserMedia has
   * been granted at least once.
   *
   * @returns {Promise<Array<MediaDeviceInfo>>}
   */
  async listDevices() {
    if (typeof navigator === 'undefined' || !navigator.mediaDevices) {
      this._emit('error', { error: 'mediaDevices API unavailable' });
      return [];
    }
    try {
      const devices = await navigator.mediaDevices.enumerateDevices();
      this.devices = devices.filter(d => d.kind === 'audiooutput');

      this.bluetoothDevices = [];
      this.otherDevices = [];

      this.devices.forEach(device => {
        if (this._isBluetoothDevice(device)) {
          this.bluetoothDevices.push(device);
        } else {
          this.otherDevices.push(device);
        }
      });

      this._emit('devices-updated', {
        devices: this.devices,
        bluetoothDevices: this.bluetoothDevices,
        otherDevices: this.otherDevices
      });

      return this.devices;
    } catch (error) {
      console.error('Failed to enumerate devices:', error);
      this._emit('error', { error: error.message });
      return [];
    }
  }

  /**
   * Emit `devices-updated` when the OS device list changes (headset connected
   * or removed).
   */
  watchDeviceChanges() {
    if (typeof navigator === 'undefined' || !navigator.mediaDevices) return;
    if (this._onDeviceChange) return;
    this._onDeviceChange = () => { this.listDevices(); };
    navigator.mediaDevices.addEventListener('devicechange', this._onDeviceChange);
  }

  stopWatchingDeviceChanges() {
    if (!this._onDeviceChange) return;
    navigator.mediaDevices.removeEventListener('devicechange', this._onDeviceChange);
    this._onDeviceChange = null;
  }

  /**
   * @param {MediaDeviceInfo|string|null|undefined} deviceOrId
   * @returns {boolean}
   * @private
   */
  _isBluetoothDevice(deviceOrId) {
    if (!deviceOrId) return false;

    // Callers pass a bare deviceId in places. A deviceId is an opaque hash
    // carrying no model information, so resolve it to the enumerated device
    // rather than substring-matching the hash (which yields false positives).
    const device = typeof deviceOrId === 'string'
      ? this.devices.find(d => d.deviceId === deviceOrId)
      : deviceOrId;
    if (!device) return false;

    const label = (device.label || '').toLowerCase();
    if (!label) return false;
    return BLUETOOTH_KEYWORDS.some(keyword => label.includes(keyword));
  }

  /**
   * Best-effort model name for a device, matched against the reference
   * database when possible.
   * @param {MediaDeviceInfo} device
   * @returns {string}
   */
  getDeviceModel(device) {
    if (!device || !device.label) return 'Unknown';
    const label = device.label;

    // Match on the normalised label. Stripping spaces from the database key
    // only (as a previous version did) meant "AirPods Pro" could never match
    // a label reading "AirPods Pro", because the label kept its space.
    const match = lookupLatency(label);
    if (match.matched) return match.model;

    return label.length > 30 ? label.substring(0, 30) + '...' : label;
  }

  /**
   * Latency to compensate for a device, in ms.
   * Priority: user-set value > reference database > Bluetooth default > 0.
   * @param {MediaDeviceInfo|string} deviceOrId
   * @returns {number}
   */
  getDeviceLatency(deviceOrId) {
    if (!deviceOrId) return 0;
    const deviceId = typeof deviceOrId === 'string' ? deviceOrId : deviceOrId.deviceId;

    if (deviceId && this.deviceLatencies.has(deviceId)) {
      return this.deviceLatencies.get(deviceId);
    }

    const device = typeof deviceOrId === 'string'
      ? this.devices.find(d => d.deviceId === deviceOrId)
      : deviceOrId;

    if (device && device.label) {
      const match = lookupLatency(device.label);
      if (match.matched) return match.latency;
    }

    if (this._isBluetoothDevice(deviceOrId)) return DEFAULT_LATENCY;

    return 0;
  }

  /**
   * Pin a measured or user-chosen latency for a device. Persisted.
   * @param {string} deviceId
   * @param {number} latency - Latency in ms
   */
  setDeviceLatency(deviceId, latency) {
    if (!deviceId) return false;
    if (typeof latency !== 'number' || !Number.isFinite(latency) || latency < 0) {
      console.warn('Ignoring invalid latency for', deviceId, latency);
      return false;
    }
    this.deviceLatencies.set(deviceId, latency);
    this._saveLatencies();
    this._emit('latency-updated', { deviceId, latency });
    return true;
  }

  /**
   * Route playback to a specific output device.
   * @param {string} deviceId
   * @returns {Promise<boolean>}
   */
  async selectDevice(deviceId) {
    if (!AudioDeviceManager.isSupported()) {
      console.error('setSinkId not supported in this browser');
      this._emit('error', { error: 'setSinkId not supported' });
      return false;
    }

    if (!this.audioElement) {
      console.error('No audio element provided');
      this._emit('error', { error: 'No audio element' });
      return false;
    }

    try {
      await this.audioElement.setSinkId(deviceId);
      this.currentDeviceId = deviceId;

      const device = this.devices.find(d => d.deviceId === deviceId) || null;
      const latency = this.getDeviceLatency(deviceId);

      this._emit('device-selected', {
        deviceId,
        device,
        latency,
        // device may be null when the id is not in the enumerated list;
        // _isBluetoothDevice handles that instead of dereferencing it.
        isBluetooth: this._isBluetoothDevice(device || deviceId)
      });

      return true;
    } catch (error) {
      console.error('Failed to set audio device:', error);
      this._emit('error', { error: error.message });
      return false;
    }
  }

  /** @returns {MediaDeviceInfo|null} */
  getCurrentDevice() {
    if (!this.currentDeviceId) return null;
    return this.devices.find(d => d.deviceId === this.currentDeviceId) || null;
  }

  /** @returns {string|null} */
  getCurrentDeviceId() {
    return this.currentDeviceId;
  }

  /** @returns {number} Latency of the active device, in ms. */
  getCurrentDeviceLatency() {
    if (!this.currentDeviceId) return 0;
    return this.getDeviceLatency(this.currentDeviceId);
  }

  /**
   * Revert to the system default output.
   * @returns {Promise<boolean>}
   */
  async selectDefaultDevice() {
    try {
      if (this.audioElement && AudioDeviceManager.isSupported()) {
        await this.audioElement.setSinkId('');
      }
      this.currentDeviceId = null;
      this._emit('device-selected', {
        deviceId: null, device: null, latency: 0, isBluetooth: false
      });
      return true;
    } catch (error) {
      console.error('Failed to reset audio device:', error);
      this._emit('error', { error: error.message });
      return false;
    }
  }

  /** @returns {Array<MediaDeviceInfo>} */
  getBluetoothDevices() {
    return this.bluetoothDevices;
  }

  /** @returns {Array<MediaDeviceInfo>} */
  getOtherDevices() {
    return this.otherDevices;
  }

  /** @returns {boolean} */
  isCurrentDeviceBluetooth() {
    if (!this.currentDeviceId) return false;
    return this._isBluetoothDevice(this.currentDeviceId);
  }

  /**
   * List paired Bluetooth devices already granted to this origin.
   *
   * Web Bluetooth exposes GATT peripherals, not audio sinks: a classic A2DP
   * headset generally does not appear here. Use listDevices() for routing;
   * this is only a hint for naming.
   *
   * @returns {Promise<Array>}
   */
  async detectBluetoothDevices() {
    if (!AudioDeviceManager.isWebBluetoothSupported() || !navigator.bluetooth.getDevices) {
      console.warn('Web Bluetooth API not supported');
      return [];
    }

    try {
      const devices = await navigator.bluetooth.getDevices();
      return devices.filter(device =>
        device.name && /headphone|buds?|ear|audio|sound/i.test(device.name)
      );
    } catch (error) {
      console.warn('Failed to detect Bluetooth devices:', error);
      return [];
    }
  }

  /**
   * Estimate a device's latency from the reference database.
   *
   * This is a lookup, not an acoustic measurement: Web Audio cannot route a
   * capture stream through an arbitrary output sink, so a per-device chirp
   * measurement is not possible from the browser. Use
   * measureBluetoothLatency() on the active device, then setDeviceLatency().
   *
   * @param {string} deviceId
   * @returns {number} Latency in ms
   */
  estimateDeviceLatency(deviceId) {
    return this.getDeviceLatency(deviceId);
  }

  /**
   * @deprecated Renamed to estimateDeviceLatency(). The old name promised an
   * acoustic measurement it never performed.
   * @param {string} deviceId
   * @returns {Promise<number>}
   */
  async measureDeviceLatency(deviceId) {
    return this.estimateDeviceLatency(deviceId);
  }

  /**
   * Switch output device mid-playback, preserving position and play state.
   * @param {string} newDeviceId
   * @returns {Promise<boolean>}
   */
  async switchDevice(newDeviceId) {
    if (!this.audioElement) {
      console.error('No audio element provided');
      this._emit('error', { error: 'No audio element' });
      return false;
    }

    const wasPlaying = !this.audioElement.paused;
    const currentTime = this.audioElement.currentTime;

    if (wasPlaying) this.audioElement.pause();

    const success = await this.selectDevice(newDeviceId);

    if (success) {
      this.audioElement.currentTime = currentTime;
      if (wasPlaying) {
        await this.audioElement.play().catch(e => {
          console.warn('Autoplay blocked after device switch:', e);
        });
      }
    } else if (wasPlaying) {
      // Selection failed: do not leave the caller silently paused.
      await this.audioElement.play().catch(() => {});
    }

    return success;
  }

  /**
   * @param {HTMLAudioElement} audioElement
   */
  setAudioElement(audioElement) {
    this.audioElement = audioElement;
  }

  /** @private */
  _emit(event, data) {
    if (!this._listeners[event]) return;
    this._listeners[event].slice().forEach(listener => {
      try { listener(data); } catch (e) { console.error(`Error in ${event} listener:`, e); }
    });
  }

  on(event, listener) {
    if (!this._listeners[event]) this._listeners[event] = [];
    this._listeners[event].push(listener);
  }

  off(event, listener) {
    if (this._listeners[event]) {
      this._listeners[event] = this._listeners[event].filter(l => l !== listener);
    }
  }

  destroy() {
    this.stopWatchingDeviceChanges();
    this._listeners = {};
    this.devices = [];
    this.bluetoothDevices = [];
    this.otherDevices = [];
    this.deviceLatencies.clear();
    this.currentDeviceId = null;
    this.audioElement = null;
  }
}

/**
 * @deprecated Use BLUETOOTH_LATENCY_DB from database.js. Exposed as an alias
 * so the two tables cannot drift apart again — they previously disagreed
 * (AirPods Pro was 50 ms in one and 80 ms in the other).
 */
const KNOWN_LATENCIES = BLUETOOTH_LATENCY_DB;

export { KNOWN_LATENCIES, BLUETOOTH_KEYWORDS };
export default AudioDeviceManager;
