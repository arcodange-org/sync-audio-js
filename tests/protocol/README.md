# SyncAudio QA Protocol Tests

This directory contains the **QA Protocol** for proving that the SyncAudio library works correctly. The protocol defines what it means for the library to "prove itself" and provides comprehensive tests to validate all criteria.

## 🎯 Definition of Success

The SyncAudio library **proves itself** when it satisfies **ALL** of the following criteria in a **reproducible and measurable** way:

---

## 📁 Structure

```
tests/protocol/
├── PROTOCOL.md              # Protocol definition and criteria
├── README.md               # This file
├── package.json            # Package configuration
├── playwright.config.js    # Playwright test configuration
├── functional.spec.js      # 1.x Functional tests
├── robustness.spec.js     # 2.x Robustness tests
├── ux.spec.js              # 3.x User experience tests
├── technical.spec.js       # 4.x Technical tests
├── reproducibility.spec.js # 5.x Reproducibility tests
├── utils/
│   ├── SyncValidator.js    # Synchronization measurement utilities
│   └── TestHarness.js      # Test orchestration
└── scripts/
    └── generate-report.js  # Report generation script
```

---

## 🚀 Running Tests

### Prerequisites

1. Install dependencies:
   ```bash
   npm install
   ```

2. Start the test server:
   ```bash
   python tests/test_server.py --port 8080
   ```

3. Start the example server:
   ```bash
   npm run dev
   ```

### Run All Protocol Tests

```bash
# From the protocol directory
cd tests/protocol
npm install
npm test

# Or from the project root
npx playwright test tests/protocol/*.spec.js
```

### Run Specific Test Suites

```bash
# Functional tests (1.x)
npx playwright test tests/protocol/functional.spec.js

# Robustness tests (2.x)
npx playwright test tests/protocol/robustness.spec.js

# UX tests (3.x)
npx playwright test tests/protocol/ux.spec.js

# Technical tests (4.x)
npx playwright test tests/protocol/technical.spec.js

# Reproducibility tests (5.x)
npx playwright test tests/protocol/reproducibility.spec.js
```

### Run with UI Mode (Interactive)

```bash
npx playwright test tests/protocol/*.spec.js --ui
```

### Run with Headed Mode (Visible Browser)

```bash
npx playwright test tests/protocol/*.spec.js --headed
```

---

## 📊 Certification Levels

The library can achieve different certification levels based on which tests pass:

| Level | Name | Criteria | Status |
|-------|------|----------|--------|
| ✅ | Basic | Core sync works (2 devices, <100ms) | Pending |
| ✅✅ | Advanced | All functional criteria met | Pending |
| ✅✅✅ | Robust | All robustness criteria met | Pending |
| ✅✅✅✅ | Production Ready | All criteria met | Pending |

### Generate Report

After running tests, generate a comprehensive report:

```bash
node tests/protocol/scripts/generate-report.js
```

This creates:
- `tests/protocol/reports/report-{timestamp}.json` - JSON report
- `tests/protocol/reports/report-{timestamp}.html` - HTML report

---

## 📈 Test Criteria

### 1. Functional Criteria (1.x)

| ID | Test | Threshold | Description |
|----|------|-----------|-------------|
| 1.1 | Audio Synchronization | < 50ms | 2+ devices maintain sync |
| 1.2 | Bluetooth Latency Measurement | ±20ms | Accurate latency detection |
| 1.3 | Clock Synchronization | < 25ms | Clock offset between devices |

### 2. Robustness Criteria (2.x)

| ID | Test | Threshold | Description |
|----|------|-----------|-------------|
| 2.1 | Network Resilience | < 100ms at 200ms latency | Works with network delays |
| 2.2 | Disconnection Handling | < 2s recovery | Handles master disconnect |
| 2.3 | Multi-Device Compatibility | < 75ms | Sync across 3+ devices |

### 3. User Experience Criteria (3.x)

| ID | Test | Threshold | Description |
|----|------|-----------|-------------|
| 3.1 | Response Time | < 500ms | Time from click to sound |
| 3.2 | Playback Stability | 0 jumps | Smooth playback |

### 4. Technical Criteria (4.x)

| ID | Test | Threshold | Description |
|----|------|-----------|-------------|
| 4.1 | WebSocket Protocol Precision | < 10ms RTT | Message round-trip time |
| 4.2 | Bluetooth Latency Compensation | ±5ms | Latency compensation accuracy |
| 4.3 | Multi-Session Isolation | No interference | Sessions don't mix |

### 5. Reproducibility Criteria (5.x)

| ID | Test | Threshold | Description |
|----|------|-----------|-------------|
| 5.1 | Determinism | < 5ms std dev | Same config → same results |
| 5.2 | Portability | 100% features | Works across browsers |

---

## 🔄 Iteration Process

If any test fails:

1. **Identify root cause** (code, configuration, environment)
2. **Fix or adjust** (improve algorithm, relax threshold, fix bug)
3. **Re-run tests**
4. **Document changes** in CHANGELOG.md
5. **Repeat** until all pass

### Common Issues and Fixes

| Issue | Possible Cause | Solution |
|-------|---------------|----------|
| High desync | Network latency | Check network, adjust compensation |
| Bluetooth latency inaccurate | Device not in database | Add device to database.js |
| Clock sync unstable | High RTT | Improve clock sync algorithm |
| Tests timeout | Slow environment | Increase timeout in config |
| Browser compatibility | Missing API | Add polyfill or feature detection |

---

## 📦 Integration with CI/CD

### GitHub Actions Example

```yaml
name: SyncAudio QA Protocol

on: [push, pull_request]

jobs:
  test:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v3
      
      - name: Setup Node.js
        uses: actions/setup-node@v3
        with:
          node-version: 18
      
      - name: Install dependencies
        run: npm ci
      
      - name: Start test server
        run: python tests/test_server.py --port 8080 &
      
      - name: Run protocol tests
        run: npm run test:protocol
      
      - name: Generate report
        run: npm run protocol:report
      
      - name: Upload report
        uses: actions/upload-artifact@v3
        with:
          name: qa-report
          path: tests/protocol/reports/
```

---

## 🎯 Success Certification

When **ALL** tests pass with defined thresholds:

```
✅ SyncAudio Library - PROVEN WORKING

Functional Criteria:     ✅ PASS (3/3)
Robustness Criteria:     ✅ PASS (3/3)
UX Criteria:             ✅ PASS (2/2)
Technical Criteria:      ✅ PASS (3/3)
Reproducibility:        ✅ PASS (2/2)

Overall: 13/13 tests passed
Library Status: PRODUCTION READY
```

---

## 📚 Documentation

- [PROTOCOL.md](./PROTOCOL.md) - Complete protocol definition
- [TestHarness.js](./utils/TestHarness.js) - Test orchestration utilities
- [SyncValidator.js](./utils/SyncValidator.js) - Synchronization measurement
- [generate-report.js](./scripts/generate-report.js) - Report generation

---

## 🤝 Contributing

To add new tests or improve existing ones:

1. Fork the repository
2. Create a feature branch (`git checkout -b feature/qa-improvement`)
3. Add or modify tests in the appropriate `.spec.js` file
4. Update [PROTOCOL.md](./PROTOCOL.md) if adding new criteria
5. Run tests to verify: `npm test`
6. Commit your changes (`git commit -am 'Add new QA test'`)
7. Push to the branch (`git push origin feature/qa-improvement`)
8. Open a Pull Request

---

## 📄 License

MIT © Gabriel Radureau
