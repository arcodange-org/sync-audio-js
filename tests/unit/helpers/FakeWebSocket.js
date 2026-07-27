/**
 * Minimal in-memory WebSocket stand-in for unit tests.
 *
 * Implements only what ClockSync touches: addEventListener/removeEventListener
 * for 'message', send(), and readyState. A test drives it by calling
 * `respondWith` or `receive` to push a frame back at the client.
 */
export class FakeWebSocket {
  static OPEN = 1;
  static CLOSED = 3;

  constructor({ readyState = 1 } = {}) {
    this.readyState = readyState;
    this.sent = [];
    this._listeners = new Map();
    /** Called with each parsed outbound message; set by the test. */
    this.onSend = null;
  }

  addEventListener(type, listener) {
    if (!this._listeners.has(type)) this._listeners.set(type, []);
    this._listeners.get(type).push(listener);
  }

  removeEventListener(type, listener) {
    const listeners = this._listeners.get(type);
    if (!listeners) return;
    this._listeners.set(type, listeners.filter(l => l !== listener));
  }

  listenerCount(type) {
    return (this._listeners.get(type) || []).length;
  }

  send(raw) {
    if (this.readyState !== 1) throw new Error('WebSocket is not open');
    const parsed = JSON.parse(raw);
    this.sent.push(parsed);
    if (this.onSend) this.onSend(parsed);
  }

  /** Deliver a frame to the client as if it arrived from the server. */
  receive(payload) {
    const data = typeof payload === 'string' ? payload : JSON.stringify(payload);
    (this._listeners.get('message') || []).forEach(listener => listener({ data }));
  }

  close() {
    this.readyState = 3;
  }
}
