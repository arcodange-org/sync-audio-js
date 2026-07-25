/**
 * SyncValidator - Measures and validates audio synchronization
 * Core utility for the QA protocol
 */

class SyncMetrics {
  constructor() {
    this.timestamps = [];
    this.desyncMeasurements = [];
    this.startTime = null;
    this.endTime = null;
  }

  addMeasurement(timestamp, currentTime, clientId) {
    this.timestamps.push({
      timestamp,
      currentTime,
      clientId,
      absoluteTime: timestamp + (currentTime * 1000)
    });
  }

  addDesyncMeasurement(desyncMs) {
    this.desyncMeasurements.push(desyncMs);
  }

  start() {
    this.startTime = Date.now();
  }

  stop() {
    this.endTime = Date.now();
  }

  getDuration() {
    return this.endTime - this.startTime;
  }

  calculateStatistics() {
    if (this.desyncMeasurements.length === 0) {
      return {
        mean: 0,
        stdDev: 0,
        min: 0,
        max: 0,
        count: 0
      };
    }

    const sum = this.desyncMeasurements.reduce((a, b) => a + b, 0);
    const mean = sum / this.desyncMeasurements.length;
    const squaredDiffs = this.desyncMeasurements.map(m => Math.pow(m - mean, 2));
    const variance = squaredDiffs.reduce((a, b) => a + b, 0) / this.desyncMeasurements.length;
    const stdDev = Math.sqrt(variance);

    return {
      mean,
      stdDev,
      min: Math.min(...this.desyncMeasurements),
      max: Math.max(...this.desyncMeasurements),
      count: this.desyncMeasurements.length
    };
  }

  getSynchronizationScore(threshold = 50) {
    const stats = this.calculateStatistics();
    const passRate = this.desyncMeasurements.filter(m => Math.abs(m) <= threshold).length / this.desyncMeasurements.length;
    
    return {
      ...stats,
      threshold,
      passRate,
      passes: stats.mean <= threshold && stats.stdDev < threshold / 2
    };
  }
}

/**
 * Validates audio synchronization between multiple clients
 */
export class SyncValidator {
  constructor(options = {}) {
    this.clients = new Map();
    this.metrics = new SyncMetrics();
    this.threshold = options.threshold || 50; // ms
    this.sampleInterval = options.sampleInterval || 100; // ms
    this.duration = options.duration || 5000; // ms
    this.onProgress = options.onProgress || (() => {});
    this.onComplete = options.onComplete || (() => {});
  }

  /**
   * Register a client for synchronization tracking
   */
  registerClient(clientId, audioElement) {
    this.clients.set(clientId, {
      audio: audioElement,
      lastTime: 0,
      lastTimestamp: 0
    });
  }

  /**
   * Start synchronization validation
   */
  async startValidation() {
    this.metrics.start();
    this._validationInterval = setInterval(() => {
      this._sampleAllClients();
    }, this.sampleInterval);

    // Stop after duration
    setTimeout(() => {
      this.stopValidation();
    }, this.duration);
  }

  /**
   * Sample current time from all clients
   */
  _sampleAllClients() {
    const now = Date.now();
    const times = [];

    this.clients.forEach((client, clientId) => {
      try {
        const currentTime = client.audio.currentTime * 1000; // Convert to ms
        times.push({
          clientId,
          currentTime,
          timestamp: now
        });
        
        this.metrics.addMeasurement(now, currentTime, clientId);
      } catch (e) {
        console.warn(`Failed to sample client ${clientId}:`, e);
      }
    });

    // Calculate desync between all pairs
    if (times.length >= 2) {
      for (let i = 0; i < times.length; i++) {
        for (let j = i + 1; j < times.length; j++) {
          const desync = Math.abs(times[i].currentTime - times[j].currentTime);
          this.metrics.addDesyncMeasurement(desync);
        }
      }
    }

    // Report progress
    const stats = this.metrics.calculateStatistics();
    this.onProgress({
      elapsed: now - this.metrics.startTime,
      measurements: this.metrics.desyncMeasurements.length,
      currentMean: stats.mean,
      currentMax: stats.max
    });
  }

  /**
   * Stop validation and return results
   */
  stopValidation() {
    if (this._validationInterval) {
      clearInterval(this._validationInterval);
      this._validationInterval = null;
    }
    
    this.metrics.stop();
    const result = this.metrics.getSynchronizationScore(this.threshold);
    
    this.onComplete(result);
    return result;
  }

  /**
   * Validate synchronization with custom check
   */
  async validateWithCustomCheck(checkFn, duration = 5000) {
    return new Promise((resolve) => {
      const results = [];
      const startTime = Date.now();

      const checkInterval = setInterval(() => {
        const result = checkFn();
        results.push(result);
        
        if (Date.now() - startTime >= duration) {
          clearInterval(checkInterval);
          
          const stats = this._calculateCustomStats(results);
          resolve(stats);
        }
      }, this.sampleInterval);
    });
  }

  _calculateCustomStats(results) {
    const sum = results.reduce((a, b) => a + b, 0);
    const mean = sum / results.length;
    const squaredDiffs = results.map(r => Math.pow(r - mean, 2));
    const variance = squaredDiffs.reduce((a, b) => a + b, 0) / results.length;
    
    return {
      mean,
      stdDev: Math.sqrt(variance),
      min: Math.min(...results),
      max: Math.max(...results),
      count: results.length,
      passes: mean <= this.threshold
    };
  }

  /**
   * Reset all metrics
   */
  reset() {
    this.metrics = new SyncMetrics();
  }
}

/**
 * Helper to measure clock synchronization
 */
export class ClockSyncValidator {
  constructor(options = {}) {
    this.threshold = options.threshold || 25; // ms
    this.measurements = [];
  }

  addMeasurement(offsetMs) {
    this.measurements.push(offsetMs);
  }

  getStatistics() {
    if (this.measurements.length === 0) {
      return { mean: 0, stdDev: 0, min: 0, max: 0, count: 0, passes: false };
    }

    const sum = this.measurements.reduce((a, b) => a + b, 0);
    const mean = sum / this.measurements.length;
    const squaredDiffs = this.measurements.map(m => Math.pow(m - mean, 2));
    const variance = squaredDiffs.reduce((a, b) => a + b, 0) / this.measurements.length;
    
    return {
      mean,
      stdDev: Math.sqrt(variance),
      min: Math.min(...this.measurements),
      max: Math.max(...this.measurements),
      count: this.measurements.length,
      passes: Math.abs(mean) <= this.threshold && Math.sqrt(variance) < this.threshold / 2
    };
  }

  reset() {
    this.measurements = [];
  }
}

/**
 * Helper to validate Bluetooth latency measurement
 */
export class BluetoothLatencyValidator {
  constructor(options = {}) {
    this.threshold = options.threshold || 20; // ms
    this.expectedLatency = options.expectedLatency || 80; // ms (default)
    this.measurements = [];
  }

  addMeasurement(measuredLatency, expectedLatency = null) {
    const expected = expectedLatency !== null ? expectedLatency : this.expectedLatency;
    const difference = Math.abs(measuredLatency - expected);
    this.measurements.push({
      measured: measuredLatency,
      expected,
      difference
    });
  }

  getStatistics() {
    if (this.measurements.length === 0) {
      return { mean: 0, stdDev: 0, accuracy: 0, count: 0, passes: false };
    }

    const differences = this.measurements.map(m => m.difference);
    const sum = differences.reduce((a, b) => a + b, 0);
    const mean = sum / differences.length;
    const squaredDiffs = differences.map(d => Math.pow(d - mean, 2));
    const variance = squaredDiffs.reduce((a, b) => a + b, 0) / differences.length;
    
    return {
      meanDifference: mean,
      stdDev: Math.sqrt(variance),
      minDifference: Math.min(...differences),
      maxDifference: Math.max(...differences),
      count: differences.length,
      passes: mean <= this.threshold && Math.sqrt(variance) < this.threshold
    };
  }

  reset() {
    this.measurements = [];
  }
}

export default SyncValidator;
