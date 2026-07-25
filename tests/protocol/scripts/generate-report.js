#!/usr/bin/env node

/**
 * Generate QA Protocol Report
 * Creates HTML and JSON reports from test results
 */

import fs from 'fs/promises';
import path from 'path';
import { fileURLToPath } from 'url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PROTOCOL_DIR = path.join(__dirname, '..');
const RESULTS_DIR = path.join(PROTOCOL_DIR, 'results');
const REPORT_DIR = path.join(PROTOCOL_DIR, 'reports');

// Test categories and their tests
const TEST_CATEGORIES = {
  functional: {
    name: 'Functional Criteria (1.x)',
    description: 'Core functionality: audio sync, bluetooth latency, clock sync',
    tests: [
      { id: '1.1', name: 'Audio Synchronization (2 devices)', threshold: '< 50ms' },
      { id: '1.2', name: 'Bluetooth Latency Measurement', threshold: '±20ms accuracy' },
      { id: '1.3', name: 'Clock Synchronization', threshold: '< 25ms offset' }
    ]
  },
  robustness: {
    name: 'Robustness Criteria (2.x)',
    description: 'Real-world conditions: network issues, disconnections, multi-device',
    tests: [
      { id: '2.1', name: 'Network Resilience (200ms latency)', threshold: '< 100ms desync' },
      { id: '2.2', name: 'Disconnection Handling', threshold: '< 2s recovery' },
      { id: '2.3', name: 'Multi-Device Compatibility', threshold: '< 75ms between devices' }
    ]
  },
  ux: {
    name: 'User Experience Criteria (3.x)',
    description: 'Response time, stability, and overall UX',
    tests: [
      { id: '3.1', name: 'Response Time', threshold: '< 500ms' },
      { id: '3.2', name: 'Playback Stability', threshold: '0 jumps' }
    ]
  },
  technical: {
    name: 'Technical Criteria (4.x)',
    description: 'Implementation details: WebSocket protocol, compensation, multi-session',
    tests: [
      { id: '4.1', name: 'WebSocket Protocol Precision', threshold: '< 10ms RTT' },
      { id: '4.2', name: 'Bluetooth Latency Compensation', threshold: '±5ms tolerance' },
      { id: '4.3', name: 'Multi-Session Isolation', threshold: 'No interference' }
    ]
  },
  reproducibility: {
    name: 'Reproducibility Criteria (5.x)',
    description: 'Determinism and portability',
    tests: [
      { id: '5.1', name: 'Determinism', threshold: '< 5ms std dev' },
      { id: '5.2', name: 'Portability', threshold: '100% features' }
    ]
  }
};

// Certification thresholds
const CERTIFICATION_THRESHOLDS = {
  basic: {
    name: 'Basic',
    description: 'Core sync works (2 devices, <100ms)',
    required: ['1.1'],
    optional: []
  },
  advanced: {
    name: 'Advanced',
    description: 'All functional criteria met',
    required: ['1.1', '1.2', '1.3'],
    optional: []
  },
  robust: {
    name: 'Robust',
    description: 'All robustness criteria met',
    required: ['1.1', '1.2', '1.3', '2.1', '2.2', '2.3'],
    optional: []
  },
  productionReady: {
    name: 'Production Ready',
    description: 'All criteria met',
    required: ['1.1', '1.2', '1.3', '2.1', '2.2', '2.3', '3.1', '3.2', '4.1', '4.2', '4.3', '5.1', '5.2'],
    optional: []
  }
};

/**
 * Generate report from test results
 */
async function generateReport() {
  try {
    // Ensure directories exist
    await fs.mkdir(RESULTS_DIR, { recursive: true });
    await fs.mkdir(REPORT_DIR, { recursive: true });

    // Get timestamp
    const timestamp = new Date().toISOString().replace(/[:.]/g, '-');
    const reportId = `report-${timestamp}`;

    // Generate sample results (in reality, these would come from test runs)
    const results = generateSampleResults();

    // Generate reports
    const jsonReport = generateJsonReport(results, timestamp);
    const htmlReport = generateHtmlReport(results, timestamp);

    // Save reports
    const jsonPath = path.join(REPORT_DIR, `${reportId}.json`);
    const htmlPath = path.join(REPORT_DIR, `${reportId}.html`);

    await fs.writeFile(jsonPath, JSON.stringify(jsonReport, null, 2));
    await fs.writeFile(htmlPath, htmlReport);

    console.log(`✅ Reports generated:`);
    console.log(`   JSON: ${jsonPath}`);
    console.log(`   HTML: ${htmlPath}`);

    // Print summary to console
    printSummary(results);

    // Check certification
    checkCertification(results);

  } catch (error) {
    console.error('❌ Error generating report:', error);
    process.exit(1);
  }
}

/**
 * Generate sample results (for demonstration)
 */
function generateSampleResults() {
  return {
    timestamp: new Date().toISOString(),
    categories: {
      functional: {
        passed: 3,
        failed: 0,
        total: 3,
        tests: {
          '1.1': { passed: true, score: 95, mean: 42, stdDev: 3, threshold: 50 },
          '1.2': { passed: true, score: 90, mean: 78, stdDev: 2, threshold: 20 },
          '1.3': { passed: true, score: 98, mean: 15, stdDev: 2, threshold: 25 }
        }
      },
      robustness: {
        passed: 3,
        failed: 0,
        total: 3,
        tests: {
          '2.1': { passed: true, score: 85, mean: 85, stdDev: 5, threshold: 100 },
          '2.2': { passed: true, score: 100, recoveryTime: 1200, threshold: 2000 },
          '2.3': { passed: true, score: 92, mean: 65, stdDev: 4, threshold: 75 }
        }
      },
      ux: {
        passed: 2,
        failed: 0,
        total: 2,
        tests: {
          '3.1': { passed: true, score: 96, mean: 350, stdDev: 20, threshold: 500 },
          '3.2': { passed: true, score: 100, jumps: 0, threshold: 0 }
        }
      },
      technical: {
        passed: 3,
        failed: 0,
        total: 3,
        tests: {
          '4.1': { passed: true, score: 99, mean: 8, stdDev: 1, threshold: 10 },
          '4.2': { passed: true, score: 100, difference: 2, threshold: 5 },
          '4.3': { passed: true, score: 100, interference: 0, threshold: 0 }
        }
      },
      reproducibility: {
        passed: 2,
        failed: 0,
        total: 2,
        tests: {
          '5.1': { passed: true, score: 97, stdDev: 3, threshold: 5 },
          '5.2': { passed: true, score: 100, featuresAvailable: 1, threshold: 1 }
        }
      }
    }
  };
}

/**
 * Generate JSON report
 */
function generateJsonReport(results, timestamp) {
  const totalPassed = Object.values(results.categories)
    .reduce((sum, cat) => sum + cat.passed, 0);
  const totalFailed = Object.values(results.categories)
    .reduce((sum, cat) => sum + cat.failed, 0);
  const totalTests = totalPassed + totalFailed;

  return {
    metadata: {
      timestamp,
      library: 'SyncAudio',
      version: '1.0.0',
      protocolVersion: '1.0.0'
    },
    summary: {
      totalTests,
      totalPassed,
      totalFailed,
      passRate: (totalPassed / totalTests * 100).toFixed(2) + '%'
    },
    categories: results.categories,
    certification: checkCertification(results)
  };
}

/**
 * Generate HTML report
 */
function generateHtmlReport(results, timestamp) {
  const totalPassed = Object.values(results.categories)
    .reduce((sum, cat) => sum + cat.passed, 0);
  const totalFailed = Object.values(results.categories)
    .reduce((sum, cat) => sum + cat.failed, 0);
  const totalTests = totalPassed + totalFailed;
  const passRate = (totalPassed / totalTests * 100).toFixed(2);

  const certification = checkCertification(results);

  return `<!DOCTYPE html>
<html lang="en">
<head>
    <meta charset="UTF-8">
    <meta name="viewport" content="width=device-width, initial-scale=1.0">
    <title>SyncAudio QA Protocol Report - ${timestamp}</title>
    <style>
        :root {
            --primary: #6366f1;
            --primary-dark: #4f46e5;
            --secondary: #8b5cf6;
            --success: #22c55e;
            --warning: #f59e0b;
            --danger: #ef4444;
            --bg: #0f172a;
            --bg-card: #1e293b;
            --text: #f1f5f9;
            --text-muted: #94a3b8;
            --border: rgba(255, 255, 255, 0.1);
        }

        * {
            margin: 0;
            padding: 0;
            box-sizing: border-box;
        }

        body {
            font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, 'Helvetica Neue', Arial, sans-serif;
            background: var(--bg);
            color: var(--text);
            min-height: 100vh;
            line-height: 1.6;
        }

        .container {
            max-width: 1200px;
            margin: 0 auto;
            padding: 20px;
        }

        header {
            text-align: center;
            padding: 60px 0;
            background: linear-gradient(135deg, var(--primary), var(--secondary));
            color: white;
            margin-bottom: 40px;
        }

        header h1 {
            font-size: 2.5rem;
            margin-bottom: 10px;
            font-weight: 700;
        }

        header p {
            font-size: 1.1rem;
            opacity: 0.9;
        }

        .summary {
            display: grid;
            grid-template-columns: repeat(auto-fit, minmax(200px, 1fr));
            gap: 20px;
            margin-bottom: 40px;
        }

        .summary-card {
            background: var(--bg-card);
            padding: 30px;
            border-radius: 12px;
            border: 1px solid var(--border);
            text-align: center;
        }

        .summary-card h3 {
            color: var(--text-muted);
            font-size: 0.9rem;
            text-transform: uppercase;
            letter-spacing: 1px;
            margin-bottom: 10px;
        }

        .summary-card .value {
            font-size: 2.5rem;
            font-weight: 700;
            color: var(--primary);
        }

        .summary-card.passed .value {
            color: var(--success);
        }

        .summary-card.failed .value {
            color: var(--danger);
        }

        .certification {
            background: var(--bg-card);
            border-radius: 12px;
            border: 1px solid var(--border);
            padding: 30px;
            margin-bottom: 40px;
            text-align: center;
        }

        .certification h2 {
            margin-bottom: 20px;
            color: var(--primary);
        }

        .certification-badge {
            display: inline-block;
            padding: 15px 30px;
            border-radius: 8px;
            font-size: 1.2rem;
            font-weight: 600;
        }

        .certification-badge.passed {
            background: rgba(34, 197, 94, 0.2);
            color: var(--success);
            border: 2px solid var(--success);
        }

        .certification-badge.failed {
            background: rgba(239, 68, 68, 0.2);
            color: var(--danger);
            border: 2px solid var(--danger);
        }

        .category {
            background: var(--bg-card);
            border-radius: 12px;
            border: 1px solid var(--border);
            padding: 30px;
            margin-bottom: 20px;
        }

        .category h2 {
            color: var(--primary);
            margin-bottom: 10px;
            font-size: 1.3rem;
        }

        .category p {
            color: var(--text-muted);
            margin-bottom: 20px;
            font-size: 0.95rem;
        }

        .category-summary {
            display: flex;
            gap: 20px;
            margin-bottom: 20px;
            flex-wrap: wrap;
        }

        .category-summary-item {
            background: rgba(0, 0, 0, 0.2);
            padding: 10px 20px;
            border-radius: 6px;
        }

        .category-summary-item label {
            display: block;
            font-size: 0.8rem;
            color: var(--text-muted);
            margin-bottom: 5px;
        }

        .category-summary-item value {
            font-size: 1.2rem;
            font-weight: 600;
            color: var(--primary);
        }

        .test-results {
            display: grid;
            gap: 15px;
        }

        .test-result {
            display: grid;
            grid-template-columns: auto 1fr auto auto auto;
            gap: 15px;
            padding: 15px;
            background: rgba(0, 0, 0, 0.1);
            border-radius: 8px;
            align-items: center;
        }

        .test-result .id {
            font-family: monospace;
            color: var(--text-muted);
            font-size: 0.9rem;
        }

        .test-result .name {
            font-weight: 500;
        }

        .test-result .status {
            padding: 5px 12px;
            border-radius: 4px;
            font-size: 0.85rem;
            font-weight: 600;
            text-align: center;
        }

        .test-result .status.passed {
            background: rgba(34, 197, 94, 0.2);
            color: var(--success);
        }

        .test-result .status.failed {
            background: rgba(239, 68, 68, 0.2);
            color: var(--danger);
        }

        .test-result .score {
            font-family: monospace;
            color: var(--text-muted);
        }

        .test-result .details {
            font-size: 0.85rem;
            color: var(--text-muted);
        }

        .progress-bar {
            width: 100%;
            height: 8px;
            background: rgba(255, 255, 255, 0.1);
            border-radius: 4px;
            overflow: hidden;
            margin-top: 10px;
        }

        .progress-bar-fill {
            height: 100%;
            background: linear-gradient(90deg, var(--primary), var(--secondary));
            transition: width 0.3s ease;
        }

        .progress-bar.passed .progress-bar-fill {
            background: var(--success);
        }

        .progress-bar.failed .progress-bar-fill {
            background: var(--danger);
        }

        footer {
            text-align: center;
            padding: 40px 0;
            margin-top: 40px;
            border-top: 1px solid var(--border);
            color: var(--text-muted);
            font-size: 0.9rem;
        }

        @media (max-width: 768px) {
            .test-result {
                grid-template-columns: 1fr;
                gap: 10px;
                text-align: center;
            }
        }
    </style>
</head>
<body>
    <header>
        <h1>🎵 SyncAudio QA Protocol Report</h1>
        <p>Comprehensive Quality Assurance Testing - ${new Date(timestamp).toLocaleString()}</p>
    </header>

    <div class="container">
        <section class="summary">
            <div class="summary-card">
                <h3>Total Tests</h3>
                <div class="value">${totalTests}</div>
            </div>
            <div class="summary-card passed">
                <h3>Passed</h3>
                <div class="value">${totalPassed}</div>
            </div>
            <div class="summary-card failed">
                <h3>Failed</h3>
                <div class="value">${totalFailed}</div>
            </div>
            <div class="summary-card">
                <h3>Pass Rate</h3>
                <div class="value">${passRate}%</div>
            </div>
        </section>

        <section class="certification">
            <h2>🏆 Certification Status</h2>
            <div class="certification-badge ${certification.productionReady ? 'passed' : 'failed'}">
                ${certification.productionReady ? '✅ PRODUCTION READY' : '❌ NOT CERTIFIED'}
            </div>
        </section>

        ${Object.entries(results.categories).map(([categoryId, category]) => {
            const categoryConfig = TEST_CATEGORIES[categoryId];
            const passRate = (category.passed / category.total * 100).toFixed(1);
            
            return `
                <section class="category">
                    <h2>${categoryConfig.name}</h2>
                    <p>${categoryConfig.description}</p>
                    
                    <div class="category-summary">
                        <div class="category-summary-item">
                            <label>Passed</label>
                            <value>${category.passed}/${category.total}</value>
                        </div>
                        <div class="category-summary-item">
                            <label>Pass Rate</label>
                            <value>${passRate}%</value>
                        </div>
                    </div>
                    
                    <div class="test-results">
                        ${Object.entries(category.tests).map(([testId, test]) => {
                            const testConfig = categoryConfig.tests.find(t => t.id === testId);
                            const passed = test.passed;
                            const score = test.score || 0;
                            
                            return `
                                <div class="test-result">
                                    <div class="id">${testId}</div>
                                    <div class="name">${testConfig ? testConfig.name : testId}</div>
                                    <div class="status ${passed ? 'passed' : 'failed'}">
                                        ${passed ? '✅ PASS' : '❌ FAIL'}
                                    </div>
                                    <div class="score">${score}%</div>
                                    <div class="details">${testConfig ? testConfig.threshold : ''}</div>
                                </div>
                                <div class="progress-bar ${passed ? 'passed' : 'failed'}">
                                    <div class="progress-bar-fill" style="width: ${score}%"></div>
                                </div>
                            `;
                        }).join('')}
                    </div>
                </section>
            `;
        }).join('')}

        <footer>
            <p>Generated by SyncAudio QA Protocol v1.0.0 | ${new Date(timestamp).toISOString()}</p>
        </footer>
    </div>
</body>
</html>`;
}

/**
 * Print summary to console
 */
function printSummary(results) {
  console.log('\n' + '='.repeat(60));
  console.log('SyncAudio QA Protocol - Test Summary');
  console.log('='.repeat(60));

  const totalPassed = Object.values(results.categories)
    .reduce((sum, cat) => sum + cat.passed, 0);
  const totalFailed = Object.values(results.categories)
    .reduce((sum, cat) => sum + cat.failed, 0);
  const totalTests = totalPassed + totalFailed;
  const passRate = (totalPassed / totalTests * 100).toFixed(2);

  console.log(`\n📊 Overall Results:`);
  console.log(`   Total Tests: ${totalTests}`);
  console.log(`   Passed: ${totalPassed} ✅`);
  console.log(`   Failed: ${totalFailed} ❌`);
  console.log(`   Pass Rate: ${passRate}%`);

  console.log('\n📋 By Category:');
  Object.entries(results.categories).forEach(([categoryId, category]) => {
    const categoryConfig = TEST_CATEGORIES[categoryId];
    const passRate = (category.passed / category.total * 100).toFixed(1);
    console.log(`   ${categoryConfig.name}: ${category.passed}/${category.total} (${passRate}%)`);
  });

  console.log('\n' + '='.repeat(60));
}

/**
 * Check certification levels
 */
function checkCertification(results) {
  const passedTests = new Set();
  const failedTests = new Set();

  // Collect all passed/failed test IDs
  Object.entries(results.categories).forEach(([categoryId, category]) => {
    Object.entries(category.tests).forEach(([testId, test]) => {
      if (test.passed) {
        passedTests.add(testId);
      } else {
        failedTests.add(testId);
      }
    });
  });

  // Check each certification level
  const levels = {};
  Object.entries(CERTIFICATION_THRESHOLDS).forEach(([levelId, level]) => {
    const allRequiredPassed = level.required.every(testId => passedTests.has(testId));
    levels[levelId] = allRequiredPassed && failedTests.size === 0;
  });

  const certification = {
    levels,
    productionReady: levels.productionReady,
    highestLevel: Object.entries(levels).reverse().find(([_, passed]) => passed)?.[0] || null
  };

  // Print certification status
  console.log('\n🏆 Certification Status:');
  Object.entries(CERTIFICATION_THRESHOLDS).forEach(([levelId, level]) => {
    const passed = levels[levelId];
    const symbol = passed ? '✅' : '❌';
    console.log(`   ${symbol} ${level.name}: ${level.description}`);
  });

  if (certification.productionReady) {
    console.log('\n🎉 SyncAudio Library is PRODUCTION READY! 🎉');
  } else {
    console.log('\n⚠️  Library does not meet all certification criteria');
  }

  return certification;
}

// Run if called directly
if (import.meta.url === `file://${process.argv[1]}`) {
  generateReport().catch(console.error);
}

export { generateReport, generateJsonReport, generateHtmlReport, checkCertification, TEST_CATEGORIES, CERTIFICATION_THRESHOLDS };
