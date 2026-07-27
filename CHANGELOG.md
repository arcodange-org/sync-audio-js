# Changelog

## [Unreleased]

Audit of the codebase and the fixes it produced. Full write-up in
[AUDIT.md](AUDIT.md).

### Fixed

- **`AudioPlayer` was missing methods the library calls.** `setFile()`,
  `setTime()` and `getAudioElement()` were invoked by `index.js` but never
  defined, so `seek()`, `setAudioFile()` and remote start all threw a
  `TypeError`. `seeking`/`seeked` events are now wired and dispatched.
- **Clock synchronization was never started.** `_initClockSync()` was never
  called, leaving `clockSync` null in WebSocket mode and making `startSync()`
  throw.
- **The NTP offset formula was wrong.** It used the client receive instant
  twice, yielding `3R/4 - offset/2` for a round trip `R` — round-trip delay
  mixed with a halved, sign-inverted offset. With clocks in agreement and a
  300 ms round trip it reported 225 ms of offset that did not exist, and a
  real +120 ms offset came back as -30 ms. Now uses the standard
  `((T2 - T1) + (T3 - T4)) / 2`, with round-trip time reported separately and
  a median over recent samples.
- **The master broadcast a zero offset** every cycle, resetting every peer's
  measured offset. Removed; the server is the reference clock.
- **The measurement chirp was never audible.** Its gain node was not connected
  to the audio destination, so nothing was emitted and latency measurement
  always fell back to the 80 ms default. The chirp phase formula was also
  wrong (swept at twice the intended rate), and latency was averaged over all
  detections instead of taken from the first.
- **The UMD global was a namespace object, not the class.** `src/index.js`
  mixes a default export with named ones, which Rollup resolves to
  `exports: 'named'` — so `new SyncAudio(config)` and
  `SyncAudio.isSetSinkIdSupported()`, which the README and every page in
  `example/` call, both failed. Verified against the deployed bundle: the
  demo page errored immediately and sat on "Loading…", so it had never
  worked. A dedicated UMD entry now attaches the named exports to the class
  and exports it alone, making the global the constructor.
- **The site's landing page did not use the library at all.**
  `docs/index.html` shipped its own inline `DemoSyncAudio` reimplementation
  and pointed it at a hardcoded third-party WebSocket host, with a dead
  `||` fallback and errors that only reached `console.error`. When that host
  stopped answering, the page sat there silently. It now runs the real
  library in `broadcast` mode — two `SyncAudio` instances over a
  BroadcastChannel, no server required — with deterministic roles and
  visible error reporting.
- **Media errors were reported as "unknown error".** `AudioPlayer` forwarded
  the raw DOM `error` event, whose `message` is undefined. It now emits a
  `MediaPlaybackError` carrying a readable message, the `MediaError` code and
  the original event.
- **`play` was relayed by no server.** Along with `seek`, `seeking`,
  `timeupdate` and `track-change` — sent by the client, unspecified in the
  protocol, dropped by all four reference servers.
- **Directory traversal in both static file servers.** `GET
  /../../../../etc/passwd` resolved to `/etc/passwd`. Paths are now decoded,
  normalized and verified to be inside a served directory.
- **The measured clock offset was never applied to playback.** `playAt()`
  scheduled against `Date.now()` rather than the synchronized clock.
- **Followers re-seeked on every `timeupdate`** (~4/s), restarting decoding
  continuously and stuttering. Correction now happens past a drift threshold.
- **Two contradictory latency databases** (AirPods Pro listed at both 50 ms and
  80 ms). Unified, with matching that no longer fails on spacing or matches on
  two-character substrings.
- **Wired headsets were classified as Bluetooth** because brand names were
  treated as transport keywords, applying a latency compensation they did not
  need.
- **Setup errors were silent.** The constructor started async work with no
  error path; failures surfaced as unhandled rejections. Now exposed via a
  `ready` promise and the `error` event, with a connection timeout.
- **Resource leaks** — DOM and WebSocket listeners left attached on `destroy()`,
  `AudioContext` instances never closed, sync timeouts never cleared.
- **Crashes on absent values** in `AudioDeviceManager` when a device id was not
  in the enumerated list.
- **The Rust reference server was wire-incompatible**, emitting snake_case
  field names where the protocol uses `clientId`, `requestId`, `T1`.
- **`\Z` used as a regex anchor** in the demo scripts; it matches a literal
  `Z` in JavaScript.

### Changed

- `AudioPlayer` accepts an injectable clock source, so scheduling honours the
  synchronized time.
- `server.js` exposes `createSyncServer()` and only binds a port when run
  directly, instead of listening on import.
- Examples load the library from a relative path, so `npm start` exercises the
  local build rather than the deployed CDN copy.
- The latency database grew from 20 to 35 models and is the single source of
  truth; `AudioDeviceManager` re-exports it.
- `lookupLatency()` reports whether a model actually matched, distinguishing a
  genuine 80 ms entry from the fallback.
- `dist/` is no longer tracked by git — it was committed while also listed in
  `.gitignore`.

### Added

- 53 unit tests (`node:test`, no new dependencies) covering clock
  synchronization, playback control, the latency database, path traversal and
  the server protocol.
- TypeScript declarations generated from JSDoc. `package.json` advertised
  `dist/index.d.ts` while no build step produced it.
- `npm run check` — lint, typecheck and unit tests.
- `once()` for one-shot event handlers, `setVolume()`/`getVolume()`,
  `setDeviceLatency()`, and a `drift-corrected` event.
- Device hot-plug detection via `devicechange`.
- An "Accuracy caveats" section in the README stating the real limits of the
  latency measurement and clock synchronization.

### CI

Every quality gate was configured so it could not fail: the lint script passed
`--no-eslintrc` (ignoring the project's rules), the typecheck matched no files
at all, the job named "Test and Lint" only ran a build, and the QA and release
workflows suffixed their commands with `|| true` / `|| echo`. All of these now
fail the build on error.

## [1.0.0] - 2026-07-18

### Added
- Initial release of SyncAudio library
- Bluetooth latency measurement using ultrasonic chirp signals
- Clock synchronization via WebSocket
- Reference latency database for common Bluetooth headphones
- AudioPlayer class for precise playback control
- ClockSync class for network time synchronization

[1.0.0]: https://github.com/arcodange-org/sync-audio-js/releases/tag/v1.0.0
