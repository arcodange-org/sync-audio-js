# SyncAudio WebSocket Protocol

This document describes the WebSocket protocol used by SyncAudio for multi-device audio synchronization.

## Connection

- **URL**: `ws://[host]:[port]` (default: `ws://localhost:8080`)
- **Protocol**: WebSocket (RFC 6455)
- **Message Format**: JSON

## Message Types

### Server → Client Messages

#### 1. Role Assignment
Sent when a client connects to assign its role (master or slave).

```json
{
  "type": "role",
  "role": "master" | "slave",
  "clientId": "unique-client-identifier"
}
```

**Fields:**
- `type`: Always `"role"`
- `role`: The role assigned to this client (`"master"` or `"slave"`)
- `clientId`: Unique identifier for this client

**Notes:**
- The first client to connect becomes the master
- When master disconnects, the next client becomes master
- Only the master can send control commands

---

#### 2. Session Update
Broadcast to all clients when session list changes.

```json
{
  "type": "session-update",
  "sessions": [
    {
      "clientId": "client-1",
      "role": "master",
      "alias": "Happy Blue Lion"
    },
    {
      "clientId": "client-2",
      "role": "slave",
      "alias": "Sad Red Tiger"
    }
  ],
  "timestamp": 1234567890123
}
```

**Fields:**
- `type`: Always `"session-update"`
- `sessions`: Array of session objects
- `timestamp`: Unix timestamp in milliseconds

**Session Object:**
- `clientId`: Unique client identifier
- `role`: Client role (`"master"` or `"slave"`)
- `alias`: Human-readable alias (from localStorage)

---

### Client → Server Messages

#### 1. Set Alias
Sent by client to set its display alias.

```json
{
  "type": "set-alias",
  "alias": "Happy Blue Lion"
}
```

**Fields:**
- `type`: Always `"set-alias"`
- `alias`: The alias to display for this client

**Notes:**
- Aliases are typically generated client-side and stored in localStorage
- Format: `{Adjective} {Color} {Animal}` (e.g., "Happy Blue Lion")

---

#### 2. Start Synchronization
Sent by master to start synchronized playback.

```json
{
  "type": "start",
  "startTime": 1234567890123
}
```

**Fields:**
- `type`: Always `"start"`
- `startTime`: Unix timestamp in milliseconds when playback should start

**Notes:**
- Only the master can send this message
- Server broadcasts to all slaves
- Clients use clock synchronization to adjust for network latency

---

#### 3. Stop Synchronization
Sent by master to stop playback.

```json
{
  "type": "stop"
}
```

**Fields:**
- `type`: Always `"stop"`

**Notes:**
- Only the master can send this message
- Server broadcasts to all slaves

---

#### 4. Pause Synchronization
Sent by master to pause playback.

```json
{
  "type": "pause"
}
```

**Fields:**
- `type`: Always `"pause"`

**Notes:**
- Only the master can send this message
- Server broadcasts to all slaves

---

#### 5. Playback Control

Beyond `start`/`stop`/`pause`, the client emits four more control messages.
They were absent from earlier revisions of this document, so reference
servers did not relay them and `play()`, seeking and drift correction had no
effect across devices.

```json
{ "type": "play",         "clientId": "client-1" }
{ "type": "seek",         "time": 42.5, "clientId": "client-1" }
{ "type": "seeking",      "clientId": "client-1" }
{ "type": "timeupdate",   "time": 42.5, "clientId": "client-1" }
{ "type": "track-change", "track": "song.mp3", "clientId": "client-1" }
```

**Fields:**
- `time`: playback position in **seconds** (fractional) — note that
  `start.startTime` is an absolute instant in **milliseconds** on the shared
  clock, a different unit and meaning
- `track`: URL of the new audio file
- `clientId`: sender, so a client can ignore its own echo

**Notes:**
- Only the master may send these; the server drops them from anyone else
- The server relays them verbatim to every other client
- `timeupdate` arrives roughly four times a second while playing. A follower
  must only correct when its drift exceeds a threshold (~150 ms): seeking on
  every message restarts decoding continuously and stutters audibly
- `seeking` lets followers suppress drift correction while the master scrubs

---

#### 6. Clock Synchronization Ping
Sent by any client to measure network latency.

```json
{
  "type": "sync-ping",
  "requestId": "unique-request-id",
  "T1": 1234567890123
}
```

**Fields:**
- `type`: Always `"sync-ping"`
- `requestId`: Unique identifier for this ping request
- `T1`: Client's timestamp when ping was sent (Unix ms)

**Notes:**
- Used for clock synchronization against the server clock
- The server responds with `sync-pong`
- Sent by **every** client, master included: the server is the shared time
  reference, so the master needs an offset too

---

### Server → Client Messages (Continued)

#### 3. Clock Synchronization Pong
Response to `sync-ping` message.

```json
{
  "type": "sync-pong",
  "requestId": "unique-request-id",
  "T1": 1234567890123,
  "T2": 1234567890200,
  "T3": 1234567890200,
  "T4": 1234567890200
}
```

**Fields:**
- `type`: Always `"sync-pong"`
- `requestId`: The request ID from the original ping
- `T1`: Echo of `T1` from the ping
- `T2`: Server timestamp when the ping was received (Unix ms)
- `T3`: Server timestamp when the pong was sent (Unix ms)
- `T4`: Deprecated alias of `T3`, kept for older clients

**Notes:**
- A server that stamps a single instant sets `T2 === T3 === T4`
- The server answers **every** client, master included: it is the shared
  time reference, so the master needs an offset like anyone else
- Clients that only understand `T4` still work, since `T4` carries the
  same instant

---

## Clock Synchronization Algorithm

The SyncAudio library uses a modified version of the Network Time Protocol (NTP) for clock synchronization:

SyncAudio uses the standard NTP four-timestamp exchange. Each client
measures its own offset against the server, which is the single reference
clock for the session.

```
Client                                   Server
   |--- sync-ping  (stamps T1) ------------->|  receives at T2
   |                                         |  sends at T3
   |<-- sync-pong  (carries T1, T2, T3) -----|
   |  receives at T4                         |
```

**Timestamps:**
- `T1`: client sends the ping (client clock)
- `T2`: server receives the ping (server clock)
- `T3`: server sends the pong (server clock)
- `T4`: client receives the pong (client clock)

**Clock offset and round-trip time:**
```javascript
const offset       = ((T2 - T1) + (T3 - T4)) / 2;
const roundTripTime = (T4 - T1) - (T3 - T2);
```

`offset` is how far the server clock leads the client clock. A client
converts to shared time with `Date.now() + offset`.

Both terms are required, and both server timestamps must come from the
server. Substituting the client's receive instant for `T2` yields
`3·rtt/4 - offset/2`, which mixes round-trip delay with a halved and
sign-inverted offset: with clocks in perfect agreement and a 300 ms round
trip it reports 225 ms of offset that does not exist, and a real +120 ms
offset comes back as -30 ms.

**Robustness:**
- Reject a sample whose `|offset|` exceeds a sane bound (500 ms by default);
  it indicates a transport stall, not a real clock difference
- Keep a small window of recent samples and use their **median**, so one
  delayed round trip cannot jerk playback
- The derivation assumes a symmetric path; an asymmetric route biases the
  offset by about half the asymmetry

---

## Error Handling

### Connection Errors
- Server should close connection on invalid messages
- Clients should reconnect on connection loss
- Master reassignment should be automatic

### Message Validation
- All messages must be valid JSON
- Required fields must be present
- Message types must be recognized

---

## Implementation Notes

### Server Requirements
1. Maintain list of connected clients
2. Track which client is master
3. Relay these master-only messages verbatim to all other clients:
   `start`, `play`, `pause`, `stop`, `seek`, `seeking`, `timeupdate`,
   `track-change`
4. Handle client disconnections gracefully
5. Reassign master when current master disconnects
6. Support clock synchronization (ping/pong)

### Client Requirements
1. Connect to WebSocket server
2. Handle role assignment
3. Send alias on connection
4. Forward control messages to audio player
5. Participate in clock synchronization
6. Handle disconnections and reconnects

---

## Example Session Flow

```
1. Client A connects
   Server: {"type": "role", "role": "master", "clientId": "client-1"}
   Server: {"type": "session-update", "sessions": [{"clientId": "client-1", "role": "master", "alias": "..."}]}

2. Client B connects
   Server: {"type": "role", "role": "slave", "clientId": "client-2"}
   Server: {"type": "session-update", "sessions": [...]}

3. Client A sets alias
   Client A: {"type": "set-alias", "alias": "Happy Blue Lion"}
   Server: {"type": "session-update", "sessions": [...]}

4. Client A starts sync
   Client A: {"type": "start", "startTime": 1234567890123}
   Server: (broadcasts to Client B)
   Client B: Receives start command, begins playback

5. Clock synchronization
   Client B: {"type": "sync-ping", "requestId": "abc123", "T1": 1234567890000}
   Server: {"type": "sync-pong", "requestId": "abc123", "T1": 1234567890000, "T4": 1234567890100}
   Client B: Calculates clock offset
```

---

## Security Considerations

1. **Authentication**: Not implemented in base protocol (add as needed)
2. **Rate Limiting**: Server should limit message rate per client
3. **Message Size**: Limit maximum message size
4. **CORS**: Configure appropriately for your deployment
5. **HTTPS**: Use wss:// for production deployments

---

## Extensions

The protocol can be extended with additional message types:

### Proposed Extensions
- `"volume"`: Set volume level
- `"latency-report"`: Report measured latency
- `"ping"`: Keepalive message

(`seek` and `track-change` were listed here previously; they are part of the
protocol proper and are specified under Playback Control above.)

Example:
```json
{
  "type": "volume",
  "volume": 0.75
}
```
