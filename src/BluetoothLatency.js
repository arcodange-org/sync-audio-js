import { lookupLatency, DEFAULT_LATENCY } from './database.js';

const DEFAULT_CONFIG = {
  chirpDuration: 0.2,
  startFrequency: 18000,
  endFrequency: 20000,
  volume: 0.7,
  timeout: 2000,
  retries: 3,
  // Magnitude (dBFS) above which a frequency bin counts as the chirp.
  detectionThreshold: -40,
  // Ignore detections later than this (ms); beyond it we are almost certainly
  // locking onto ambient noise rather than our own chirp.
  maxPlausibleLatency: 1000
};

const STORAGE_MODEL_KEY = 'syncAudio:bluetoothModel';
const STORAGE_LATENCY_KEY = 'syncAudio:bluetoothLatency';

/** localStorage throws in private mode and is absent outside browsers. */
function safeStorage() {
  try {
    if (typeof localStorage === 'undefined') return null;
    return localStorage;
  } catch (e) {
    return null;
  }
}

/**
 * Build a linear frequency sweep from startFreq to endFreq.
 *
 * The instantaneous phase of a linear chirp is the *integral* of the
 * instantaneous frequency:
 *   f(t) = f0 + k·t              with k = (f1 - f0) / T
 *   φ(t) = 2π·(f0·t + k·t²/2)
 * Using 2π·f(t)·t instead sweeps at twice the intended rate and overshoots
 * the target band, which is why the emitted tone must be built this way.
 */
export function generateChirpBuffer(audioContext, duration, startFreq, endFreq) {
  const sampleRate = audioContext.sampleRate;
  const bufferSize = Math.max(1, Math.floor(sampleRate * duration));
  const buffer = audioContext.createBuffer(1, bufferSize, sampleRate);
  const data = buffer.getChannelData(0);
  const k = (endFreq - startFreq) / duration;
  // Short raised-cosine fade to avoid the click a hard edge produces.
  const fadeSamples = Math.min(Math.floor(sampleRate * 0.005), Math.floor(bufferSize / 2));

  for (let i = 0; i < bufferSize; i++) {
    const t = i / sampleRate;
    const phase = 2 * Math.PI * (startFreq * t + 0.5 * k * t * t);
    let envelope = 1;
    if (fadeSamples > 0) {
      if (i < fadeSamples) {
        envelope = 0.5 * (1 - Math.cos(Math.PI * i / fadeSamples));
      } else if (i >= bufferSize - fadeSamples) {
        envelope = 0.5 * (1 - Math.cos(Math.PI * (bufferSize - 1 - i) / fadeSamples));
      }
    }
    data[i] = Math.sin(phase) * envelope;
  }
  return buffer;
}

function createChirpSource(audioContext, config) {
  const buffer = generateChirpBuffer(
    audioContext, config.chirpDuration, config.startFrequency, config.endFrequency
  );
  const source = audioContext.createBufferSource();
  source.buffer = buffer;
  const gainNode = audioContext.createGain();
  gainNode.gain.value = config.volume;
  source.connect(gainNode);
  // Without this the graph is never routed to the speakers and nothing is
  // emitted, so the microphone has no chirp to detect.
  gainNode.connect(audioContext.destination);
  return { source, gainNode };
}

/**
 * Resolve with the delay (seconds) between chirp emission and the first
 * microphone frame containing it, or null if it is never heard.
 */
function detectChirp(analyser, audioContext, emitTime, config) {
  return new Promise((resolve) => {
    const sampleRate = audioContext.sampleRate;
    const binCount = analyser.frequencyBinCount;
    const dataArray = new Float32Array(binCount);
    // The sweep occupies a band, so scan its whole width rather than a bin
    // predicted from elapsed time (which assumes the latency we are measuring).
    const loBin = Math.max(0, Math.floor(config.startFrequency * analyser.fftSize / sampleRate));
    const hiBin = Math.min(binCount - 1, Math.ceil(config.endFrequency * analyser.fftSize / sampleRate));
    const deadline = config.timeout / 1000;

    const raf = typeof requestAnimationFrame === 'function'
      ? requestAnimationFrame
      : (cb) => setTimeout(() => cb(), 16);

    function check() {
      const elapsed = audioContext.currentTime - emitTime;
      analyser.getFloatFrequencyData(dataArray);

      for (let bin = loBin; bin <= hiBin; bin++) {
        if (dataArray[bin] > config.detectionThreshold) {
          resolve(elapsed);
          return;
        }
      }

      if (elapsed > deadline) {
        resolve(null);
        return;
      }
      raf(check);
    }
    check();
  });
}

/**
 * Measure output+input round-trip latency with an ultrasonic chirp.
 *
 * Caveat: this measures the *loopback* delay (output path + air + capture
 * path). The capture path is not part of the playback latency we want to
 * compensate, so treat the result as an upper bound, not an exact figure.
 *
 * @returns {Promise<number>} Latency in ms, or 0 if nothing could be measured.
 */
export async function measureBluetoothLatency(options = {}) {
  const config = { ...DEFAULT_CONFIG, ...options };
  if (typeof navigator === 'undefined' || !navigator.mediaDevices) return 0;
  // Older Safari only exposes the prefixed constructor.
  const Ctx = typeof AudioContext !== 'undefined'
    ? AudioContext
    : (typeof globalThis !== 'undefined' ? globalThis.webkitAudioContext : undefined);
  if (!Ctx) return 0;

  const measurements = [];

  for (let attempt = 0; attempt < config.retries; attempt++) {
    let audioContext = null;
    let stream = null;
    try {
      audioContext = new Ctx();
      // Autoplay policies leave a fresh context suspended until resumed.
      if (audioContext.state === 'suspended') await audioContext.resume();

      stream = await navigator.mediaDevices.getUserMedia({
        audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false }
      });
      const sourceMic = audioContext.createMediaStreamSource(stream);
      const analyser = audioContext.createAnalyser();
      analyser.fftSize = 2048;
      analyser.smoothingTimeConstant = 0;
      sourceMic.connect(analyser);

      // Wire the microphone before emitting, otherwise the start of the
      // chirp is missed and every measurement reads long.
      const { source } = createChirpSource(audioContext, config);
      const emitTime = audioContext.currentTime;
      source.start(emitTime);

      const detected = await detectChirp(analyser, audioContext, emitTime, config);
      if (detected !== null) {
        const latencyMs = detected * 1000;
        if (latencyMs > 0 && latencyMs <= config.maxPlausibleLatency) {
          measurements.push(latencyMs);
        }
      }
    } catch (error) {
      console.warn(`Measurement attempt ${attempt + 1} failed:`, error);
    } finally {
      if (stream) stream.getTracks().forEach(track => track.stop());
      // Each attempt allocated an AudioContext; browsers cap how many may
      // exist at once, so release it rather than leaking one per retry.
      if (audioContext && audioContext.state !== 'closed') {
        try { await audioContext.close(); } catch (e) { /* already closing */ }
      }
    }
  }

  if (measurements.length === 0) return 0;
  // Median is robust to a single attempt latching onto ambient noise.
  const sorted = measurements.slice().sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 0 ? (sorted[mid - 1] + sorted[mid]) / 2 : sorted[mid];
}

export async function detectBluetoothHeadphoneModel() {
  if (typeof navigator !== 'undefined' && navigator.bluetooth && navigator.bluetooth.getDevices) {
    try {
      const devices = await navigator.bluetooth.getDevices();
      const audioDevices = devices.filter(device =>
        device.name && /headphone|buds?|ear|audio|sound/i.test(device.name)
      );
      if (audioDevices.length > 0) return audioDevices[0].name;
    } catch (e) {
      // getDevices() rejects without a prior user grant; fall through to storage.
    }
  }
  const storage = safeStorage();
  return storage ? storage.getItem(STORAGE_MODEL_KEY) : null;
}

/**
 * Best available latency estimate: known model first, live measurement
 * second, conservative default last.
 * @returns {Promise<number>} Latency in ms
 */
export async function getBluetoothLatency(options = {}) {
  const model = await detectBluetoothHeadphoneModel();
  if (model) {
    const entry = lookupLatency(model);
    // Only trust the database on an actual hit; a miss returns the default,
    // which is worth less than a live measurement.
    if (entry.matched) return entry.latency;
  }

  const measuredLatency = await measureBluetoothLatency(options);
  if (measuredLatency > 0) return measuredLatency;

  return DEFAULT_LATENCY;
}

export async function preMeasureBluetoothLatency(options = {}) {
  const latency = await getBluetoothLatency(options);
  const model = await detectBluetoothHeadphoneModel();
  const storage = safeStorage();
  if (model && storage) {
    try {
      storage.setItem(STORAGE_MODEL_KEY, model);
      storage.setItem(STORAGE_LATENCY_KEY, latency.toString());
    } catch (e) {
      console.warn('Failed to persist Bluetooth latency:', e);
    }
  }
  return latency;
}
