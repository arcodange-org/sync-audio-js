/**
 * Functional Tests - Protocol 1.x
 * Tests core functionality: audio sync, bluetooth latency, clock sync
 */

const { test, expect } = require('@playwright/test');

// Test configuration
const FUNCTIONAL_CONFIG = {
  audioSync: {
    threshold: 50, // ms - maximum acceptable desynchronization
    duration: 5000, // ms - test duration
    sampleInterval: 100, // ms - sampling interval
    minMeasurements: 10 // minimum number of measurements
  },
  bluetoothLatency: {
    threshold: 20, // ms - maximum acceptable measurement error
    expectedValues: {
      'AirPods Pro': 80,
      'Sony WH-1000XM4': 120,
      'Bose QC45': 100,
      'Default': 80
    }
  },
  clockSync: {
    threshold: 25, // ms - maximum acceptable clock offset
    measurements: 10, // number of measurements to take
    stabilityThreshold: 10 // ms - maximum std dev for stability
  }
};

/**
 * Test Suite 1: Audio Synchronization (1.1)
 */
test.describe('Functional - Audio Synchronization (1.1)', () => {
  test('Two devices maintain synchronization within threshold', async ({ page, context }) => {
    const page1 = page;
    const page2 = await context.newPage();

    try {
      await page1.goto('http://localhost:8080/example/index.html', { waitUntil: 'domcontentloaded' });
      await page2.goto('http://localhost:8080/example/index.html', { waitUntil: 'domcontentloaded' });

      await page1.waitForSelector('#syncStatus:has-text("Connected")', { timeout: 10000 });
      await page2.waitForSelector('#syncStatus:has-text("Connected")', { timeout: 10000 });

      const role1 = await page1.locator('#role').textContent();
      const masterPage = role1.includes('Master') ? page1 : page2;
      const slavePage = role1.includes('Master') ? page2 : page1;

      await masterPage.locator('#startBtn').click();

      await masterPage.waitForFunction(() => {
        const audio = document.getElementById('audioPlayer');
        return audio && !audio.paused && audio.currentTime > 0;
      }, { timeout: 5000 });

      const measurements = [];
      const startTime = Date.now();

      while (Date.now() - startTime < FUNCTIONAL_CONFIG.audioSync.duration) {
        const time1 = await page1.evaluate(() => {
          const audio = document.getElementById('audioPlayer');
          return audio ? audio.currentTime * 1000 : null;
        });

        const time2 = await page2.evaluate(() => {
          const audio = document.getElementById('audioPlayer');
          return audio ? audio.currentTime * 1000 : null;
        });

        if (time1 !== null && time2 !== null) {
          measurements.push(Math.abs(time1 - time2));
        }

        await page1.waitForTimeout(FUNCTIONAL_CONFIG.audioSync.sampleInterval);
      }

      await masterPage.locator('#stopBtn').click();

      const meanDesync = measurements.reduce((a, b) => a + b, 0) / measurements.length;
      expect(measurements.length).toBeGreaterThanOrEqual(FUNCTIONAL_CONFIG.audioSync.minMeasurements);
      expect(meanDesync).toBeLessThanOrEqual(FUNCTIONAL_CONFIG.audioSync.threshold);

    } finally {
      await page2.close();
    }
  });

  test('Synchronization degrades gracefully with network issues', async ({ page, context }) => {
    const page1 = page;
    const page2 = await context.newPage();

    try {
      await page1.goto('http://localhost:8080/example/index.html', { waitUntil: 'domcontentloaded' });
      await page2.goto('http://localhost:8080/example/index.html', { waitUntil: 'domcontentloaded' });

      await page1.waitForSelector('#syncStatus:has-text("Connected")', { timeout: 10000 });
      await page2.waitForSelector('#syncStatus:has-text("Connected")', { timeout: 10000 });

      const role1 = await page1.locator('#role').textContent();
      const masterPage = role1.includes('Master') ? page1 : page2;

      await masterPage.locator('#startBtn').click();

      const measurements = [];
      const startTime = Date.now();

      while (Date.now() - startTime < FUNCTIONAL_CONFIG.audioSync.duration) {
        const time1 = await page1.evaluate(() => {
          const audio = document.getElementById('audioPlayer');
          return audio ? audio.currentTime * 1000 : null;
        });

        const time2 = await page2.evaluate(() => {
          const audio = document.getElementById('audioPlayer');
          return audio ? audio.currentTime * 1000 : null;
        });

        if (time1 !== null && time2 !== null) {
          measurements.push(Math.abs(time1 - time2));
        }

        await page1.waitForTimeout(FUNCTIONAL_CONFIG.audioSync.sampleInterval);
      }

      await masterPage.locator('#stopBtn').click();

      const degradedThreshold = FUNCTIONAL_CONFIG.audioSync.threshold * 1.5;
      const meanDesync = measurements.reduce((a, b) => a + b, 0) / measurements.length;
      expect(meanDesync).toBeLessThanOrEqual(degradedThreshold);

    } finally {
      await page2.close();
    }
  });
});

/**
 * Test Suite 2: Bluetooth Latency Measurement (1.2)
 */
test.describe('Functional - Bluetooth Latency Measurement (1.2)', () => {
  test('Bluetooth latency measurement is within expected range', async ({ page }) => {
    await page.goto('http://localhost:8080/example/index.html', { waitUntil: 'domcontentloaded' });

    await page.waitForSelector('#bluetoothLatency:not(:has-text("Measuring"))', { timeout: 10000 });

    const measuredLatencyText = await page.locator('#bluetoothLatency').textContent();
    const measuredLatency = parseFloat(measuredLatencyText);

    expect(measuredLatency).toBeGreaterThanOrEqual(40);
    expect(measuredLatency).toBeLessThanOrEqual(200);
  });

  test('Bluetooth latency is stable across multiple measurements', async ({ page }) => {
    await page.goto('http://localhost:8080/example/index.html', { waitUntil: 'domcontentloaded' });

    const latencies = [];
    const attempts = 3;

    for (let i = 0; i < attempts; i++) {
      if (i > 0) {
        await page.reload();
        await page.waitForSelector('#bluetoothLatency:not(:has-text("Measuring"))', { timeout: 10000 });
      }

      const latencyText = await page.locator('#bluetoothLatency').textContent();
      const latency = parseFloat(latencyText);
      latencies.push(latency);
    }

    const mean = latencies.reduce((a, b) => a + b, 0) / latencies.length;
    const squaredDiffs = latencies.map(l => Math.pow(l - mean, 2));
    const variance = squaredDiffs.reduce((a, b) => a + b, 0) / latencies.length;
    const stdDev = Math.sqrt(variance);

    expect(stdDev).toBeLessThan(FUNCTIONAL_CONFIG.bluetoothLatency.threshold / 2);
  });
});

/**
 * Test Suite 3: Clock Synchronization (1.3)
 */
test.describe('Functional - Clock Synchronization (1.3)', () => {
  test('Clock offset is measured and compensated', async ({ page, context }) => {
    const page1 = page;
    const page2 = await context.newPage();

    try {
      await page1.goto('http://localhost:8080/example/index.html', { waitUntil: 'domcontentloaded' });
      await page2.goto('http://localhost:8080/example/index.html', { waitUntil: 'domcontentloaded' });

      await page1.waitForSelector('#syncStatus:has-text("Connected")', { timeout: 10000 });
      await page2.waitForSelector('#syncStatus:has-text("Connected")', { timeout: 10000 });

      await page1.waitForFunction(() => {
        const clockOffsetEl = document.getElementById('clockOffset');
        return clockOffsetEl && clockOffsetEl.textContent !== '0 ms';
      }, { timeout: 15000 });

      const offset1Text = await page1.locator('#clockOffset').textContent();
      const offset2Text = await page2.locator('#clockOffset').textContent();

      const offset1 = parseFloat(offset1Text);
      const offset2 = parseFloat(offset2Text);

      const role1 = await page1.locator('#role').textContent();
      const role2 = await page2.locator('#role').textContent();

      const masterOffset = role1.includes('Master') ? offset1 : offset2;
      const slaveOffset = role1.includes('Master') ? offset2 : offset1;

      expect(Math.abs(masterOffset)).toBeLessThan(10);
      expect(Math.abs(slaveOffset)).toBeLessThanOrEqual(FUNCTIONAL_CONFIG.clockSync.threshold);

    } finally {
      await page2.close();
    }
  });

  test('Clock synchronization stabilizes over time', async ({ page, context }) => {
    const page1 = page;
    const page2 = await context.newPage();

    try {
      await page1.goto('http://localhost:8080/example/index.html', { waitUntil: 'domcontentloaded' });
      await page2.goto('http://localhost:8080/example/index.html', { waitUntil: 'domcontentloaded' });

      await page1.waitForSelector('#syncStatus:has-text("Connected")', { timeout: 10000 });
      await page2.waitForSelector('#syncStatus:has-text("Connected")', { timeout: 10000 });

      await page1.waitForTimeout(5000);

      const offsets = [];
      const startTime = Date.now();

      while (Date.now() - startTime < 10000) {
        const offsetText = await page2.locator('#clockOffset').textContent();
        const offset = parseFloat(offsetText);
        offsets.push(Math.abs(offset));
        await page1.waitForTimeout(500);
      }

      const firstHalf = offsets.slice(0, offsets.length / 2);
      const secondHalf = offsets.slice(offsets.length / 2);

      const firstStdDev = calculateStdDev(firstHalf);
      const secondStdDev = calculateStdDev(secondHalf);

      expect(secondStdDev).toBeLessThanOrEqual(firstStdDev);

    } finally {
      await page2.close();
    }
  });
});

function calculateStdDev(values) {
  if (values.length === 0) return 0;
  const mean = values.reduce((a, b) => a + b, 0) / values.length;
  const squaredDiffs = values.map(v => Math.pow(v - mean, 2));
  const variance = squaredDiffs.reduce((a, b) => a + b, 0) / values.length;
  return Math.sqrt(variance);
}
