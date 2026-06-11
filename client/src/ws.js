// WebSocket client with exponential backoff reconnect

class EventBus {
  constructor() { this._handlers = {}; }
  on(evt, fn) { (this._handlers[evt] = this._handlers[evt] || []).push(fn); return this; }
  off(evt, fn) { this._handlers[evt] = (this._handlers[evt] || []).filter(f => f !== fn); }
  emit(evt, ...args) { for (const fn of (this._handlers[evt] || [])) { try { fn(...args); } catch(e){ console.error(e); } } }
}

export const bus = new EventBus();

let ws = null;
let retryDelay = 1000;
let retryTimer = null;
let connected = false;
let intentQueue = [];

export function connect(url) {
  if (ws) { ws.onclose = null; ws.close(); }
  ws = new WebSocket(url);

  ws.onopen = () => {
    connected = true;
    retryDelay = 1000;
    bus.emit('connected');
    // Drain queued intents
    while (intentQueue.length) {
      const msg = intentQueue.shift();
      _send(msg);
    }
    // Re-auth
    const token = localStorage.getItem('hexfall_token');
    if (token) _send({ type: 'AUTH', token });
  };

  ws.onmessage = (evt) => {
    let msg;
    try { msg = JSON.parse(evt.data); } catch { return; }
    bus.emit('message', msg);
    bus.emit(msg.type, msg);
  };

  ws.onerror = (e) => {
    console.warn('[ws] error');
  };

  ws.onclose = () => {
    connected = false;
    bus.emit('disconnected');
    if (retryTimer) clearTimeout(retryTimer);
    retryTimer = setTimeout(() => connect(url), retryDelay);
    retryDelay = Math.min(retryDelay * 2, 30000);
  };
}

function _send(msg) {
  if (ws && ws.readyState === WebSocket.OPEN) {
    ws.send(JSON.stringify(msg));
  }
}

export function send(msg) {
  if (connected) {
    _send(msg);
  } else {
    // Queue critical messages
    if (msg.type !== 'INTENT') intentQueue.push(msg);
  }
}

export function sendIntent(intent) {
  send({ type: 'INTENT', intent });
}

export function isConnected() { return connected; }

export function disconnect() {
  if (retryTimer) clearTimeout(retryTimer);
  if (ws) { ws.onclose = null; ws.close(); ws = null; }
  connected = false;
}
