# SyncAudio

[![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg)](https://opensource.org/licenses/MIT)

**SyncAudio** is a JavaScript library for synchronizing audio playback across multiple devices, with **Bluetooth latency compensation**. Built for silent discos, group workouts, or anything where several people need to hear the same audio at the same moment.

## Features

- ⏱️ **Clock synchronization** between devices over WebSocket (NTP-style offset estimation)
- 🔊 **Latency compensation** for the output device and the network
- 🎧 **Bluetooth latency estimation** from a reference database, with an optional ultrasonic-chirp measurement
- 🎛️ **Output device selection** via `setSinkId`, with per-device latency stored across sessions
- 📱 **Two transports**: WebSocket for cross-device, BroadcastChannel for tabs in one browser
- 📊 **Reference latency database** covering 35 common Bluetooth headphone models

## Demo

Try it live: [https://arcodange-org.github.io/sync-audio-js/](https://arcodange-org.github.io/sync-audio-js/)

## Installation

```bash
npm install sync-audio
```

Or via CDN:

```html
<script src="https://unpkg.com/sync-audio@1.0.0/dist/index.js"></script>
```

## Usage

The class is `SyncAudio`. Construction kicks off asynchronous setup — connecting the transport, enumerating devices, estimating latency — so wait for it before driving playback. Either `await` the `ready` promise or listen for the `ready` event.

### With npm

```javascript
import SyncAudio from 'sync-audio';

const audioSync = new SyncAudio({
  websocketUrl: 'ws://localhost:8080',
  audioFile: 'your-song.mp3'
});

// `ready` rejects if the transport cannot be reached, so handle it.
try {
  await audioSync.ready;
  if (audioSync.isMasterClient()) {
    await audioSync.startSync();
  }
} catch (error) {
  console.error('SyncAudio could not start:', error);
}
```

Event-driven style works equally well:

```javascript
audioSync.on('ready', ({ isMaster }) => {
  if (isMaster) audioSync.startSync();
});

audioSync.on('error', (error) => {
  console.error('SyncAudio error:', error);
});
```

### Via CDN

The UMD build exposes the class as the `SyncAudio` global, with the other
exports hung off it (`SyncAudio.AudioPlayer`, `SyncAudio.ClockSync`, …).

```html
<script src="https://unpkg.com/sync-audio@1.0.0/dist/index.js"></script>
<script>
  const audioSync = new SyncAudio({
    websocketUrl: 'ws://localhost:8080',
    audioFile: 'your-song.mp3'
  });

  audioSync.on('ready', ({ isMaster }) => {
    if (isMaster) audioSync.startSync();
  });
</script>
```

### Local mode (no server)

To synchronize tabs within one browser, skip the WebSocket server entirely:

```javascript
const audioSync = new SyncAudio({
  mode: 'broadcast',
  audioFile: 'your-song.mp3'
});
```

## API

### Construction

`new SyncAudio(options)` — the useful options:

| Option | Default | Description |
| --- | --- | --- |
| `mode` | `'websocket'` | `'websocket'` (cross-device) or `'broadcast'` (tabs in one browser) |
| `websocketUrl` | `'ws://localhost:8080'` | Sync server address |
| `audioFile` | `null` | URL of the track to play |
| `latencyCompensation` | `0` | Extra manual compensation, in ms |
| `autoMeasureLatency` | `true` | Estimate output latency at startup |
| `manageAudioDevices` | `true` | Enumerate and allow selecting output devices |
| `connectTimeout` | `10000` | Abort connection after this many ms |
| `driftThreshold` | `0.15` | Resynchronize a follower past this drift, in seconds |
| `sessionAlias` | `null` | Display name for this client |

### Playback

- `ready` — promise resolving once setup completes, rejecting on failure
- `startSync(startTime?)` — start synchronized playback (master only)
- `play()` / `pause()` / `stop()`
- `seek(time)` — seek to a position in seconds
- `setAudioFile(url)` — change track
- `setVolume(level)` / `getVolume()`

### State

- `isPlaying()`, `isSeeking()`, `isMasterClient()`
- `getCurrentTime()`, `getDuration()`
- `getClockOffset()` — offset against the reference clock, in ms
- `getSyncedTime()` — current time on the shared clock, in ms
- `getSessions()`, `getClientId()`, `getBluetoothLatency()`

### Audio devices

- `listAudioDevices()`, `getBluetoothDevices()`, `getCurrentAudioDevice()`
- `selectAudioDevice(id)`, `switchAudioDevice(id)`
- `getDeviceLatency(id)`, `setDeviceLatency(id, ms)`
- `SyncAudio.isSetSinkIdSupported()`, `SyncAudio.isWebBluetoothSupported()`

### Events

`on(event, handler)`, `once(event, handler)`, `off(event, handler)`.

`ready`, `role`, `session-update`, `play`, `pause`, `stop`, `seek`, `seeking`, `seeked`, `timeupdate`, `drift-corrected`, `clock-sync`, `bluetooth-latency`, `track-change`, `audio-devices-updated`, `audio-device-selected`, `device-latency-updated`, `disconnect`, `error`.

Call `destroy()` to release the transport, timers and device listeners.

## Running a server

```bash
npm start          # examples on http://localhost:8080, WebSocket on the same port
```

Reference server implementations in Node, Python, Go and Rust live in [`servers/`](servers/). The wire protocol is specified in [`servers/PROTOCOL.md`](servers/PROTOCOL.md).

## Development

```bash
npm install
npm run check      # lint + typecheck + unit tests
npm run build      # bundle to dist/
npm start          # dev server on :8080
```

`npm run test:e2e` runs the Playwright suite, which needs browsers (`npx playwright install`).

## Accuracy caveats

Honest limits, so you can judge whether this fits your use case:

- **Latency figures are estimates.** Reference database values vary with codec (SBC/AAC/aptX/LDAC), host stack and radio conditions. Measure and pin a value with `setDeviceLatency()` when precision matters.
- **Chirp measurement is a loopback.** It measures output path + air + capture path, so it reads high relative to output latency alone. Treat it as an upper bound.
- **Bluetooth device detection is label-based.** Browsers only expose device labels once a microphone permission has been granted, and a label is a heuristic, not a transport indicator.
- **Clock sync assumes a symmetric path.** As with NTP, an asymmetric route biases the offset by roughly half the asymmetry.

## License

MIT © Gabriel Radureau
