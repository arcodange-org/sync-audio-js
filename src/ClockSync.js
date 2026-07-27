const DEFAULT_CONFIG = {
  pingInterval: 5000,
  timeout: 3000,
  // Reject a sample whose |offset| exceeds this (ms): almost certainly a
  // transport stall rather than a genuine clock difference.
  maxOffset: 500,
  retries: 3,
  correctionThreshold: 10,
  // Keep the N most recent samples and use their median, so a single
  // delayed round-trip cannot jerk the offset.
  sampleWindow: 5
};

class ClockSyncState {
  constructor() {
    this.offset = 0;
    this.lastSyncTime = 0;
    this.syncCount = 0;
    this.roundTripTime = 0;
    this.pendingRequests = new Map();
    this.samples = [];
  }
}

function median(values) {
  if (values.length === 0) return 0;
  const sorted = values.slice().sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 0 ? (sorted[mid - 1] + sorted[mid]) / 2 : sorted[mid];
}

export class ClockSync {
  constructor(websocket, options = {}) {
    this.websocket = websocket;
    this.config = { ...DEFAULT_CONFIG, ...options };
    this.state = new ClockSyncState();
    this.isMaster = false;
    this.listeners = [];
    this.periodicSyncInterval = null;
    this._setupWebSocket();
  }

  _setupWebSocket() {
    this._onMessage = (event) => {
      let data;
      try {
        data = JSON.parse(event.data);
      } catch (e) {
        // Not our concern: another consumer may send non-JSON frames.
        return;
      }
      if (data.type === 'sync-pong') this._handlePong(data);
      else if (data.type === 'role') this.isMaster = data.role === 'master';
    };
    this.websocket.addEventListener('message', this._onMessage);
  }

  _send(message) {
    // readyState 1 === OPEN. Sending on a closing socket throws.
    if (!this.websocket || this.websocket.readyState !== 1) return false;
    this.websocket.send(JSON.stringify(message));
    return true;
  }

  /**
   * NTP-style offset from the four timestamps of one round trip:
   *   T1 = client send, T2 = server receive, T3 = server send, T4 = client receive.
   *   offset = ((T2 - T1) + (T3 - T4)) / 2
   *   rtt    =  (T4 - T1) - (T3 - T2)
   * The reference servers stamp a single instant, so T2 === T3 === data.T4.
   */
  _handlePong(data) {
    const request = this.state.pendingRequests.get(data.requestId);
    if (!request) return;

    const T1 = request.T1;
    const T4 = Date.now();
    const serverReceive = data.T2 !== undefined ? data.T2 : data.T4;
    const serverSend = data.T3 !== undefined ? data.T3 : data.T4;

    const offset = ((serverReceive - T1) + (serverSend - T4)) / 2;
    const roundTripTime = (T4 - T1) - (serverSend - serverReceive);

    clearTimeout(request.timer);
    this.state.pendingRequests.delete(data.requestId);
    request.resolve({ offset, roundTripTime });
  }

  _notifyListeners() {
    this.listeners.slice().forEach(listener => {
      try { listener(this.state.offset, this.state.lastSyncTime); }
      catch (e) { console.error('Error in clock sync listener:', e); }
    });
  }

  _recordSample(offset, roundTripTime) {
    this.state.samples.push(offset);
    if (this.state.samples.length > this.config.sampleWindow) {
      this.state.samples.shift();
    }
    this.state.offset = median(this.state.samples);
    this.state.roundTripTime = roundTripTime;
    this.state.lastSyncTime = Date.now();
    this.state.syncCount++;
    this._notifyListeners();
  }

  /**
   * Perform one round trip against the server clock.
   * @returns {Promise<{offset: number, roundTripTime: number}>}
   */
  async measureClockOffset() {
    const requestId = `sync-${Date.now()}-${Math.random().toString(36).slice(2, 11)}`;
    const T1 = Date.now();

    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.state.pendingRequests.delete(requestId);
        reject(new Error('Sync timeout'));
      }, this.config.timeout);

      this.state.pendingRequests.set(requestId, { resolve, reject, timer, T1 });

      if (!this._send({ type: 'sync-ping', requestId, T1 })) {
        clearTimeout(timer);
        this.state.pendingRequests.delete(requestId);
        reject(new Error('WebSocket is not open'));
      }
    });
  }

  /**
   * Run one synchronisation round and keep the sample if it looks sane.
   * @returns {Promise<number|null>} The new offset, or null if rejected.
   */
  async sync() {
    const { offset, roundTripTime } = await this.measureClockOffset();
    if (Math.abs(offset) >= this.config.maxOffset) return null;
    this._recordSample(offset, roundTripTime);
    return this.state.offset;
  }

  startPeriodicSync() {
    this.stopPeriodicSync();
    const run = async () => {
      try {
        await this.sync();
      } catch (e) {
        console.warn('Clock sync failed:', e.message);
      }
    };
    // Measure immediately so the first playback is not scheduled on a raw clock.
    run();
    this.periodicSyncInterval = setInterval(run, this.config.pingInterval);
  }

  /** @deprecated Use startPeriodicSync(). Kept for backwards compatibility. */
  _startPeriodicSync() {
    this.startPeriodicSync();
  }

  stopPeriodicSync() {
    if (this.periodicSyncInterval) {
      clearInterval(this.periodicSyncInterval);
      this.periodicSyncInterval = null;
    }
  }

  getSyncedTime() {
    return Date.now() + this.state.offset;
  }

  getClockOffset() {
    return this.state.offset;
  }

  getRoundTripTime() {
    return this.state.roundTripTime;
  }

  addListener(listener) {
    this.listeners.push(listener);
  }

  removeListener(listener) {
    this.listeners = this.listeners.filter(l => l !== listener);
  }

  destroy() {
    this.stopPeriodicSync();
    if (this._onMessage && this.websocket) {
      this.websocket.removeEventListener('message', this._onMessage);
      this._onMessage = null;
    }
    this.state.pendingRequests.forEach(request => {
      clearTimeout(request.timer);
      request.reject(new Error('ClockSync destroyed'));
    });
    this.state.pendingRequests.clear();
    this.state.samples = [];
    this.listeners = [];
  }
}

export function createClockSync(websocket, options = {}) {
  return new ClockSync(websocket, options);
}

export default ClockSync;
