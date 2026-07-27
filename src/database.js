/**
 * Reference Bluetooth audio latencies, in milliseconds.
 *
 * Figures are typical end-to-end A2DP latencies for the codec each model
 * negotiates by default. They are estimates: the same headset varies with
 * codec (SBC/AAC/aptX/LDAC), host stack and radio conditions, so treat an
 * entry as a starting point that a live measurement should refine.
 */
const BLUETOOTH_LATENCY_DB = {
  // Apple
  'AirPods (1st Generation)': 100,
  'AirPods (2nd Generation)': 60,
  'AirPods (3rd Generation)': 50,
  'AirPods Pro (1st Generation)': 50,
  'AirPods Pro (2nd Generation)': 40,
  'AirPods Max': 40,
  'Powerbeats Pro': 55,
  'Beats Solo Pro': 65,
  'Beats Studio Pro': 50,
  'Beats Fit Pro': 55,
  // Sony
  'Sony WH-1000XM5': 80,
  'Sony WH-1000XM4': 85,
  'Sony WH-1000XM3': 90,
  'Sony WF-1000XM5': 70,
  'Sony WF-1000XM4': 75,
  'Sony WH-CH720N': 90,
  'Sony LinkBuds S': 85,
  // Bose
  'Bose QuietComfort 45': 75,
  'Bose QuietComfort Ultra': 70,
  'Bose QuietComfort Earbuds II': 65,
  'Bose SoundLink': 110,
  // Samsung / Google
  'Samsung Galaxy Buds Pro': 65,
  'Samsung Galaxy Buds2 Pro': 60,
  'Samsung Galaxy Buds Live': 130,
  'Google Pixel Buds Pro': 85,
  'Google Pixel Buds A-Series': 95,
  // Others
  'JBL Live 660NC': 90,
  'JBL Tune 760NC': 100,
  'Jabra Elite 85t': 85,
  'Jabra Elite 7 Pro': 80,
  'Sennheiser Momentum 4': 75,
  'Anker Soundcore Liberty 4': 90,
  'Anker Soundcore Life Q30': 105,
  'Nothing Ear (2)': 90,
  'Bang & Olufsen Beoplay EQ': 95
};

/** Fallback when the model is unknown: a mid-range A2DP latency. */
export const DEFAULT_LATENCY = 80;

/** Below this length a query is too generic to match on substrings. */
const MIN_SUBSTRING_LENGTH = 4;

function normalize(value) {
  return String(value).toLowerCase().replace(/\s+/g, ' ').trim();
}

/**
 * @typedef {object} LatencyLookup
 * @property {number} latency - Latency in ms (DEFAULT_LATENCY when unmatched)
 * @property {boolean} matched - Whether an entry actually matched
 * @property {string|null} model - Canonical model name of the matched entry
 */

/**
 * Look up a headphone model, reporting whether it was actually found.
 *
 * Matching is exact first, then substring — but only for queries of at least
 * MIN_SUBSTRING_LENGTH characters, and the most specific match wins. A naive
 * substring scan lets a two-letter query match an arbitrary entry and returns
 * whichever one happens to come first in insertion order.
 *
 * Callers need `matched` to tell a genuine hit from the default: a miss is
 * worth less than a live measurement, and returning only a number makes the
 * two indistinguishable.
 *
 * @param {string} model - Device name as reported by the OS or browser
 * @returns {LatencyLookup}
 */
export function lookupLatency(model) {
  const miss = { latency: DEFAULT_LATENCY, matched: false, model: null };

  if (!model || typeof model !== 'string') return miss;
  const query = normalize(model);
  if (!query) return miss;

  const entries = Object.entries(BLUETOOTH_LATENCY_DB);

  for (const [key, latency] of entries) {
    if (normalize(key) === query) return { latency, matched: true, model: key };
  }

  if (query.length < MIN_SUBSTRING_LENGTH) return miss;

  let best = null;
  for (const [key, latency] of entries) {
    const normalizedKey = normalize(key);
    if (!normalizedKey.includes(query) && !query.includes(normalizedKey)) continue;
    // Prefer the most specific entry: "Sony WH-1000XM5" over "Sony".
    const score = Math.min(normalizedKey.length, query.length);
    if (!best || score > best.score) {
      best = { latency, matched: true, model: key, score };
    }
  }

  if (!best) return miss;
  return { latency: best.latency, matched: true, model: best.model };
}

/**
 * Reference latency for a model, falling back to DEFAULT_LATENCY.
 * @param {string} model - Device name as reported by the OS or browser
 * @returns {number} Latency in ms
 */
export function getLatencyFromDB(model) {
  return lookupLatency(model).latency;
}

/**
 * Register or override a model's latency for the lifetime of the page.
 * Not persisted; use AudioDeviceManager.setDeviceLatency for durable values.
 */
export function updateLatencyDB(model, latency) {
  if (!model || typeof model !== 'string') return false;
  if (typeof latency !== 'number' || !Number.isFinite(latency) || latency < 0) return false;
  BLUETOOTH_LATENCY_DB[model] = latency;
  return true;
}

/** @returns {string[]} Every known model name. */
export function listKnownModels() {
  return Object.keys(BLUETOOTH_LATENCY_DB);
}

export { BLUETOOTH_LATENCY_DB };
export default BLUETOOTH_LATENCY_DB;
