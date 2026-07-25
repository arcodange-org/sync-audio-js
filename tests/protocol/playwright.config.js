/**
 * Playwright configuration for SyncAudio Protocol Tests
 */

const { devices } = require('@playwright/test');

module.exports = {
  // Test directory
  testDir: '.',
  
  // Timeout settings
  timeout: 60000, // 60 seconds
  expect: {
    timeout: 10000 // 10 seconds
  },
  
  // Fully parallel execution
  fullyParallel: true,
  
  // Fail the build on CI if you accidentally left test.only in the source code
  forbidOnly: !!process.env.CI,
  
  // Retry on CI only
  retries: process.env.CI ? 2 : 0,
  
  // Opt out of parallel tests on CI
  workers: process.env.CI ? 1 : undefined,
  
  // Reporter to use
  reporter: [
    ['list'],
    ['json', { outputFile: 'results/test-results.json' }],
    ['html', { outputFolder: 'results/html-report' }]
  ],
  
  // Global setup/teardown
  globalSetup: '../global-setup.js',
  globalTeardown: '../global-teardown.js',
  
  // Use base URL for tests
  use: {
    // Base URL for all tests
    baseURL: process.env.TEST_BASE_URL || 'http://localhost:8080',
    
    // Trace on first retry
    trace: 'on-first-retry',
    
    // Screenshot on failure
    screenshot: 'only-on-failure',
    
    // Video recording
    video: 'retain-on-failure',
    
    // Launch options
    launchOptions: {
      slowMo: process.env.SLOW_MO ? parseInt(process.env.SLOW_MO) : 0
    }
  },
  
  // Projects for cross-browser testing
  projects: [
    {
      name: 'chromium',
      use: { ...devices['Desktop Chrome'] }
    },
    {
      name: 'firefox',
      use: { ...devices['Desktop Firefox'] }
    },
    {
      name: 'webkit',
      use: { ...devices['Desktop Safari'] }
    }
  ]
};
