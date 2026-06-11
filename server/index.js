import { createServer } from 'http';
import { WebSocketServer, WebSocket } from 'ws';
import { randomUUID } from 'crypto';

import { openDb } from './db.js';
import { initState, state, getOrCreatePlayer, fullSnapshot, persistSnapshot, pushEvent, serializeHex } from './gameState.js';
import { runTick, buildPlayerDiff } from './tickEngine.js';
import { queueIntent } from './intentHandler.js';
import { issueToken, verifyToken, sanitizeName } from './auth.js';

const PORT = parseInt(process.env.PORT || '8080');
const WORLD_SEED = parseInt(process.env.WORLD_SEED || '42069');
const SNAPSHOT_EVERY = parseInt(process.env.SNAPSHOT_EVERY || '30');

// --- HTTP + WS server ---

const httpServer = createServer((req, res) => {
  if (req.url === '/health') {
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ ok: true, tick: state?.tick }));
    return;
  }
  res.writeHead(404); res.end();
});

const wss = new WebSocketServer({ server: httpServer });

// clients: Map<ws, { playerId, authed }>
const clients = new Map();

wss.on('connection', (ws, req) => {
  const cid = randomUUID();
  clients.set(ws, { cid, playerId: null, authed: false, muted: false });

  ws.on('message', raw => {
    let msg;
    try { msg = JSON.parse(raw.toString()); }
    catch { return ws.close(1008, 'bad json'); }
    handleMessage(ws, msg).catch(e => console.error('[ws] error:', e.message));
  });

  ws.on('close', () => {
    const meta = clients.get(ws);
    if (meta?.playerId && state) {
      const player = state.players.get(meta.playerId);
      if (player) {
        player.ws = null;
        player.lastSeen = Date.now();
      }
      pushEvent({ type: 'PLAYER_OFFLINE', player: player?.name, faction: player?.faction });
    }
    clients.delete(ws);
  });

  ws.on('error', e => {
    console.error('[ws] client error:', e.message);
  });

  // Send version handshake
  send(ws, { type: 'HELLO', version: 1 });
});

async function handleMessage(ws, msg) {
  const meta = clients.get(ws);
  if (!meta) return;

  if (msg.type === 'AUTH') {
    const playerId = verifyToken(msg.token);
    if (playerId && state.players.has(playerId)) {
      meta.playerId = playerId;
      meta.authed = true;
      const player = state.players.get(playerId);
      player.ws = ws;
      player.lastSeen = Date.now();
      send(ws, { type: 'AUTH_OK', player: { id: player.id, name: player.name, faction: player.faction } });
      // Send full snapshot
      send(ws, { type: 'SNAPSHOT', ...fullSnapshot(playerId) });
      pushEvent({ type: 'PLAYER_ONLINE', player: player.name, faction: player.faction });
    } else {
      send(ws, { type: 'AUTH_FAIL' });
    }
    return;
  }

  if (msg.type === 'REGISTER') {
    const name = sanitizeName(msg.name);
    const faction = msg.faction;
    if (!name) return send(ws, { type: 'ERROR', code: 'invalid_name' });
    if (!['EMBER', 'TIDE', 'VERDANT'].includes(faction)) return send(ws, { type: 'ERROR', code: 'invalid_faction' });

    // Check name uniqueness
    for (const p of state.players.values()) {
      if (p.name.toLowerCase() === name.toLowerCase()) {
        return send(ws, { type: 'ERROR', code: 'name_taken' });
      }
    }

    const playerId = randomUUID();
    const token = issueToken(playerId);
    const player = getOrCreatePlayer(playerId, name, faction);
    player.ws = ws;
    player.lastSeen = Date.now();
    meta.playerId = playerId;
    meta.authed = true;

    send(ws, { type: 'AUTH_OK', token, player: { id: player.id, name: player.name, faction: player.faction } });
    send(ws, { type: 'SNAPSHOT', ...fullSnapshot(playerId) });
    pushEvent({ type: 'PLAYER_JOIN', player: name, faction });
    return;
  }

  if (!meta.authed || !meta.playerId) {
    return send(ws, { type: 'ERROR', code: 'not_authed' });
  }

  if (msg.type === 'INTENT') {
    if (meta.muted) return send(ws, { type: 'ERROR', code: 'rate_muted' });
    const result = queueIntent(meta.playerId, msg.intent);
    if (!result.ok && result.error === 'rate_limited') {
      meta.muted = true;
      setTimeout(() => { meta.muted = false; }, 5000);
    }
    return;
  }
}

function send(ws, data) {
  if (ws.readyState === WebSocket.OPEN) {
    try { ws.send(JSON.stringify(data)); }
    catch { /* ignore */ }
  }
}

function broadcast(data) {
  const json = JSON.stringify(data);
  for (const [ws] of clients) {
    if (ws.readyState === WebSocket.OPEN) {
      try { ws.send(json); } catch { /* ignore */ }
    }
  }
}

function broadcastPlayerUpdates(diff) {
  // Send tick diff to all connected players
  for (const [ws, meta] of clients) {
    if (!meta.authed || !meta.playerId || ws.readyState !== WebSocket.OPEN) continue;
    const playerData = buildPlayerDiff(meta.playerId);
    const payload = {
      type: 'TICK_DIFF',
      ...diff,
      player: playerData,
      marketDepth: {
        crystal_flux: state.market.crystal_flux.getDepth(),
        ore_flux:     state.market.ore_flux.getDepth(),
        biomass_flux: state.market.biomass_flux.getDepth(),
      },
    };
    try { ws.send(JSON.stringify(payload)); } catch { /* ignore */ }
  }
}

// ---- Tick loop ----
let tickInterval = null;

function startTick() {
  const TICK_MS = parseInt(process.env.TICK_MS || '2000');
  tickInterval = setInterval(() => {
    try {
      const diff = runTick();
      broadcastPlayerUpdates(diff);

      if (state.tick % SNAPSHOT_EVERY === 0) {
        persistSnapshot();
      }
    } catch (e) {
      console.error('[tick] error:', e.message, e.stack);
    }
  }, TICK_MS);
}

// ---- Graceful shutdown ----
function shutdown() {
  console.log('[server] Shutting down...');
  if (tickInterval) clearInterval(tickInterval);
  persistSnapshot();
  process.exit(0);
}
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);

// ---- Main startup ----
openDb();
initState(WORLD_SEED);
startTick();

httpServer.listen(PORT, () => {
  console.log(`[server] HEXFALL running on ws://localhost:${PORT}`);
  console.log(`[server] World seed: ${WORLD_SEED}, tick: ${state.tick}`);
});
