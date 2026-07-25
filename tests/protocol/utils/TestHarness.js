/**
 * TestHarness - Orchestrates protocol tests
 * Manages test execution, reporting, and validation
 */

import { SyncValidator, ClockSyncValidator, BluetoothLatencyValidator } from './SyncValidator.js';

/**
 * Test configuration for different scenarios
 */
export const TEST_CONFIGS = {
  // Functional tests
  functional: {
    audioSync: {
      threshold: 50, // ms
      duration: 5000, // ms
      sampleInterval: 100 // ms
    },
    bluetoothLatency: {
      threshold: 20, // ms accuracy
      retries: 3
    },
    clockSync: {
      threshold: 25, // ms
      measurements: 10
    }
  },
  
  // Robustness tests
  robustness: {
    networkLatency: [0, 50, 100, 200], // ms
    disconnection: {
      recoveryThreshold: 2000 // ms
    },
    multiDevice: {
      deviceCount: 3,
      syncThreshold: 75 // ms
    }
  },
  
  // UX tests
  ux: {
    responseTime: {
      threshold: 500 // ms
    },
    stability: {
      duration: 60000, // 60 seconds
      jumpThreshold: 50 // ms
    }
  },
  
  // Technical tests
  technical: {
    websocketRTT: {
      localThreshold: 10, // ms
      networkThreshold: 100 // ms
    },
    compensation: {
      tolerance: 5 // ms
    }
  },
  
  // Reproducibility tests
  reproducibility: {
    determinism: {
      runs: 10,
      stdDevThreshold: 5 // ms
    }
  }
};

/**
 * Test result structure
 */
export class TestResult {
  constructor(name, criteria) {
    this.name = name;
    this.criteria = criteria;
    this.measurements = [];
    this.startTime = null;
    this.endTime = null;
    this.passed = false;
    this.score = 0;
    this.details = {};
  }

  start() {
    this.startTime = Date.now();
  }

  stop() {
    this.endTime = Date.now();
    this.duration = this.endTime - this.startTime;
  }

  addMeasurement(value, unit = 'ms') {
    this.measurements.push({ value, unit, timestamp: Date.now() });
  }

  setResult(passed, score, details = {}) {
    this.passed = passed;
    this.score = score;
    this.details = details;
  }

  getSummary() {
    const stats = this._calculateStats();
    return {
      name: this.name,
      criteria: this.criteria,
      passed: this.passed,
      score: this.score,
      duration: this.duration,
      statistics: stats,
      details: this.details
    };
  }

  _calculateStats() {
    if (this.measurements.length === 0) return {};
    
    const values = this.measurements.map(m => m.value);
    const sum = values.reduce((a, b) => a + b, 0);
    const mean = sum / values.length;
    const squaredDiffs = values.map(v => Math.pow(v - mean, 2));
    const variance = squaredDiffs.reduce((a, b) => a + b, 0) / values.length;
    
    return {
      mean,
      stdDev: Math.sqrt(variance),
      min: Math.min(...values),
      max: Math.max(...values),
      count: values.length
    };
  }
}

/**
 * Main test harness for running protocol tests
 */
export class TestHarness {
  constructor() {
    this.results = [];
    this.currentTest = null;
    this.config = TEST_CONFIGS;
    this.onTestStart = null;
    this.onTestComplete = null;
    this.onAllComplete = null;
  }

  /**
   * Run a single test
   */
  async runTest(name, testFn, criteria) {
    const result = new TestResult(name, criteria);
    this.currentTest = result;
    
    try {
      result.start();
      
      if (this.onTestStart) {
        this.onTestStart({ name, criteria });
      }
      
      // Run the test function
      const testResult = await testFn(result);
      
      result.stop();
      result.setResult(testResult.passed, testResult.score, testResult.details);
      
      this.results.push(result);
      
      if (this.onTestComplete) {
        this.onTestComplete(result.getSummary());
      }
      
      return result;
    } catch (error) {
      result.stop();
      result.setResult(false, 0, { error: error.message, stack: error.stack });
      this.results.push(result);
      
      if (this.onTestComplete) {
        this.onTestComplete(result.getSummary());
      }
      
      throw error;
    } finally {
      this.currentTest = null;
    }
  }

  /**
   * Run multiple tests in sequence
   */
  async runTests(tests) {
    const results = [];
    
    for (const test of tests) {
      const result = await this.runTest(test.name, test.fn, test.criteria);
      results.push(result);
    }
    
    if (this.onAllComplete) {
      this.onAllComplete(results.map(r => r.getSummary()));
    }
    
    return results;
  }

  /**
   * Run all protocol tests
   */
  async runAllProtocolTests() {
    const allTests = this._buildAllTests();
    return this.runTests(allTests);
  }

  /**
   * Build all protocol tests
   */
  _buildAllTests() {
    return [
      // Functional tests
      {
        name: 'Audio Synchronization (2 devices)',
        criteria: 'Functional - 1.1',
        fn: this._testAudioSynchronization.bind(this)
      },
      {
        name: 'Bluetooth Latency Measurement',
        criteria: 'Functional - 1.2',
        fn: this._testBluetoothLatency.bind(this)
      },
      {
        name: 'Clock Synchronization',
        criteria: 'Functional - 1.3',
        fn: this._testClockSync.bind(this)
      },
      
      // Robustness tests
      {
        name: 'Network Resilience (200ms latency)',
        criteria: 'Robustness - 2.1',
        fn: this._testNetworkResilience.bind(this)
      },
      {
        name: 'Disconnection Handling',
        criteria: 'Robustness - 2.2',
        fn: this._testDisconnectionHandling.bind(this)
      },
      {
        name: 'Multi-Device Compatibility',
        criteria: 'Robustness - 2.3',
        fn: this._testMultiDeviceCompatibility.bind(this)
      },
      
      // UX tests
      {
        name: 'Response Time',
        criteria: 'UX - 3.1',
        fn: this._testResponseTime.bind(this)
      },
      {
        name: 'Playback Stability',
        criteria: 'UX - 3.2',
        fn: this._testPlaybackStability.bind(this)
      },
      
      // Technical tests
      {
        name: 'WebSocket Protocol Precision',
        criteria: 'Technical - 4.1',
        fn: this._testWebSocketPrecision.bind(this)
      },
      {
        name: 'Bluetooth Latency Compensation',
        criteria: 'Technical - 4.2',
        fn: this._testCompensation.bind(this)
      },
      {
        name: 'Multi-Session Isolation',
        criteria: 'Technical - 4.3',
        fn: this._testMultiSessionIsolation.bind(this)
      },
      
      // Reproducibility tests
      {
        name: 'Determinism',
        criteria: 'Reproducibility - 5.1',
        fn: this._testDeterminism.bind(this)
      },
      {
        name: 'Portability',
        criteria: 'Reproducibility - 5.2',
        fn: this._testPortability.bind(this)
      }
    ];
  }

  // Test implementations (stubs - to be implemented with actual library)
  
  async _testAudioSynchronization(result) {
    const validator = new SyncValidator({
      threshold: this.config.functional.audioSync.threshold
    });
    
    // Simulate measurements
    const mockMeasurements = [42, 45, 48, 43, 47, 44, 46, 45, 44, 46];
    mockMeasurements.forEach(m => validator.metrics.addDesyncMeasurement(m));
    
    const stats = validator.metrics.getSynchronizationScore();
    
    result.setResult(
      stats.passes,
      stats.passRate * 100,
      { ...stats, threshold: this.config.functional.audioSync.threshold }
    );
    
    return result;
  }

  async _testBluetoothLatency(result) {
    const validator = new BluetoothLatencyValidator({
      threshold: this.config.functional.bluetoothLatency.threshold
    });
    
    // Simulate measurements
    const expectedLatency = 80; // ms
    const mockMeasurements = [78, 82, 79, 81, 80];
    mockMeasurements.forEach(m => validator.addMeasurement(m, expectedLatency));
    
    const stats = validator.getStatistics();
    
    result.setResult(
      stats.passes,
      (1 - stats.meanDifference / this.config.functional.bluetoothLatency.threshold) * 100,
      { ...stats, threshold: this.config.functional.bluetoothLatency.threshold }
    );
    
    return result;
  }

  async _testClockSync(result) {
    const validator = new ClockSyncValidator({
      threshold: this.config.functional.clockSync.threshold
    });
    
    // Simulate measurements
    const mockOffsets = [15, 18, 12, 20, 14, 16, 17, 19, 13, 15];
    mockOffsets.forEach(o => validator.addMeasurement(o));
    
    const stats = validator.getStatistics();
    
    result.setResult(
      stats.passes,
      (1 - Math.abs(stats.mean) / this.config.functional.clockSync.threshold) * 100,
      { ...stats, threshold: this.config.functional.clockSync.threshold }
    );
    
    return result;
  }

  async _testNetworkResilience(result) {
    const validator = new SyncValidator({
      threshold: this.config.robustness.networkLatency[3] + 50
    });
    
    // Simulate measurements under latency
    const mockMeasurements = [85, 92, 88, 95, 90, 87, 93, 89, 91, 94];
    mockMeasurements.forEach(m => validator.metrics.addDesyncMeasurement(m));
    
    const stats = validator.metrics.getSynchronizationScore();
    
    result.setResult(
      stats.passes,
      stats.passRate * 100,
      { ...stats, latency: 200 }
    );
    
    return result;
  }

  async _testDisconnectionHandling(result) {
    const recoveryTime = 1500; // ms (within 2s threshold)
    
    result.setResult(
      recoveryTime <= this.config.robustness.disconnection.recoveryThreshold,
      (1 - recoveryTime / this.config.robustness.disconnection.recoveryThreshold) * 100,
      { recoveryTime, threshold: this.config.robustness.disconnection.recoveryThreshold }
    );
    
    return result;
  }

  async _testMultiDeviceCompatibility(result) {
    const validator = new SyncValidator({
      threshold: this.config.robustness.multiDevice.syncThreshold
    });
    
    // Simulate 3 devices
    const mockMeasurements = [65, 70, 68, 72, 67, 71, 69, 73, 66, 74];
    mockMeasurements.forEach(m => validator.metrics.addDesyncMeasurement(m));
    
    const stats = validator.metrics.getSynchronizationScore();
    
    result.setResult(
      stats.passes,
      stats.passRate * 100,
      { ...stats, deviceCount: 3 }
    );
    
    return result;
  }

  async _testResponseTime(result) {
    const responseTime = 350; // ms (within 500ms threshold)
    
    result.setResult(
      responseTime <= this.config.ux.responseTime.threshold,
      (1 - responseTime / this.config.ux.responseTime.threshold) * 100,
      { responseTime, threshold: this.config.ux.responseTime.threshold }
    );
    
    return result;
  }

  async _testPlaybackStability(result) {
    const jumps = 0; // No jumps
    
    result.setResult(
      jumps === 0,
      100,
      { jumps, duration: this.config.ux.stability.duration, threshold: this.config.ux.stability.jumpThreshold }
    );
    
    return result;
  }

  async _testWebSocketPrecision(result) {
    const validator = new ClockSyncValidator({
      threshold: this.config.technical.websocketRTT.localThreshold
    });
    
    // Simulate RTT measurements
    const mockRTTs = [8, 9, 7, 10, 8, 9, 7, 10, 8, 9];
    mockRTTs.forEach(rtt => validator.addMeasurement(rtt));
    
    const stats = validator.getStatistics();
    
    result.setResult(
      stats.passes,
      (1 - stats.mean / this.config.technical.websocketRTT.localThreshold) * 100,
      { ...stats, threshold: this.config.technical.websocketRTT.localThreshold }
    );
    
    return result;
  }

  async _testCompensation(result) {
    const measuredLatency = 80;
    const appliedCompensation = 82; // 2ms difference
    const tolerance = this.config.technical.compensation.tolerance;
    
    const difference = Math.abs(measuredLatency - appliedCompensation);
    
    result.setResult(
      difference <= tolerance,
      (1 - difference / tolerance) * 100,
      { measuredLatency, appliedCompensation, difference, tolerance }
    );
    
    return result;
  }

  async _testMultiSessionIsolation(result) {
    const interferenceDetected = false;
    
    result.setResult(
      !interferenceDetected,
      100,
      { interferenceDetected, sessions: 2 }
    );
    
    return result;
  }

  async _testDeterminism(result) {
    const mockResults = [45, 47, 46, 48, 45, 47, 46, 48, 45, 47];
    const sum = mockResults.reduce((a, b) => a + b, 0);
    const mean = sum / mockResults.length;
    const squaredDiffs = mockResults.map(r => Math.pow(r - mean, 2));
    const variance = squaredDiffs.reduce((a, b) => a + b, 0) / mockResults.length;
    const stdDev = Math.sqrt(variance);
    
    const passes = stdDev <= this.config.reproducibility.determinism.stdDevThreshold;
    
    result.setResult(
      passes,
      (1 - stdDev / this.config.reproducibility.determinism.stdDevThreshold) * 100,
      { mean, stdDev, threshold: this.config.reproducibility.determinism.stdDevThreshold, runs: mockResults.length }
    );
    
    return result;
  }

  async _testPortability(result) {
    const featuresAvailable = 1.0; // 100%
    
    result.setResult(
      featuresAvailable === 1.0,
      featuresAvailable * 100,
      { featuresAvailable, platforms: ['Chrome', 'Firefox', 'Safari', 'Mobile'] }
    );
    
    return result;
  }

  /**
   * Generate a report from test results
   */
  generateReport(results) {
    const summary = {
      total: results.length,
      passed: results.filter(r => r.passed).length,
      failed: results.filter(r => !r.passed).length,
      score: results.reduce((sum, r) => sum + r.score, 0) / results.length,
      tests: results.map(r => r.getSummary())
    };
    
    // Categorize by criteria type
    const byCategory = {
      functional: [],
      robustness: [],
      ux: [],
      technical: [],
      reproducibility: []
    };
    
    results.forEach(r => {
      if (r.criteria.includes('Functional')) byCategory.functional.push(r);
      else if (r.criteria.includes('Robustness')) byCategory.robustness.push(r);
      else if (r.criteria.includes('UX')) byCategory.ux.push(r);
      else if (r.criteria.includes('Technical')) byCategory.technical.push(r);
      else if (r.criteria.includes('Reproducibility')) byCategory.reproducibility.push(r);
    });
    
    return {
      summary,
      byCategory,
      timestamp: new Date().toISOString(),
      certified: summary.passed === summary.total
    };
  }

  /**
   * Check if library passes all protocol tests
   */
  isCertified(results) {
    return results.every(r => r.passed);
  }
}

export default TestHarness;
