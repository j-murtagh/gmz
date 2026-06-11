# HEXFALL Server

Authoritative Node.js WebSocket game server for HEXFALL.

## Quick Start (Local)

```bash
# From repo root
npm install               # install all workspaces

# Copy env file
cp server/.env.example server/.env
# Edit server/.env — set TOKEN_SECRET to a long random string

# Start server
cd server && npm start
# or with auto-reload:
npm run dev --workspace=server

# Start client (separate terminal)
npm run dev --workspace=client
# Open http://localhost:3000
```

## Environment Variables

| Variable | Default | Description |
|---|---|---|
| PORT | 8080 | WebSocket server port |
| TOKEN_SECRET | dev-secret-change-me | HMAC signing secret. **CHANGE IN PRODUCTION** |
| WORLD_SEED | 42069 | Deterministic world generation seed |
| DB_PATH | ./hexfall.db | SQLite database path |
| SEASON_WIN_TICKS | 720 | Ticks faction must hold Obelisk to win (~24min at 2s/tick) |
| BOT_COUNT | 30 | Number of AI bots (bots.js only) |
| TICK_MS | 2000 | Tick interval in milliseconds |

## Running Bots (Solo Playtesting)

```bash
# Start the server first, then:
cd server && node bots.js
# Spawns 30 AI players across all 3 factions
```

## Deploy to VPS with PM2

```bash
# On your VPS (Ubuntu/Debian):
sudo apt update && sudo apt install nodejs npm

# Install PM2 globally
npm install -g pm2

# Clone repo, install deps
git clone <your-repo> hexfall && cd hexfall
npm install

# Set production env
cat > server/.env << 'EOF'
PORT=8080
TOKEN_SECRET=$(openssl rand -hex 32)
WORLD_SEED=12345
DB_PATH=/var/data/hexfall.db
SEASON_WIN_TICKS=43200
EOF

# Build client
npm run build --workspace=client

# Start server with PM2
pm2 start server/index.js --name hexfall-server --env production

# Save PM2 config to survive reboots
pm2 save && pm2 startup

# Optional: nginx reverse proxy for TLS
# proxy_pass http://localhost:8080;
# for WebSocket: upgrade support in nginx config
```

## WebSocket Protocol

**Server → Client:**
```
HELLO         { version: 1 }
AUTH_OK       { token, player }
AUTH_FAIL
SNAPSHOT      { tick, world, player, offline }
TICK_DIFF     { tick, buildings, units, season, combats, newEvents, player, marketDepth }
ERROR         { code }
```

**Client → Server:**
```
AUTH          { token }
REGISTER      { name, faction }
INTENT        { intent: { type, ...params } }
```

**Intent types:**
- `CLAIM` — `{ q, r }` — claim an adjacent hex
- `BUILD` — `{ q, r, buildingType }` — start construction  
- `BUILD_UNIT` — `{ q, r }` — train Drone at Depot
- `MOVE_UNIT` — `{ unitId, targetQ, targetR }` — move unit
- `ATTACK` — `{ q, r, targetQ, targetR }` — raid adjacent enemy hex
- `MARKET_ORDER` — `{ pair, side, price, qty }` — place limit order
- `CANCEL_ORDER` — `{ pair, orderId }` — cancel active order
- `PING` — `{ q, r, message }` — faction map ping

## Architecture

```
server/
  index.js        — HTTP + WebSocket server, tick loop
  db.js           — SQLite via better-sqlite3 (sync API)
  auth.js         — HMAC-SHA256 token issue/verify
  gameState.js    — In-memory world state, serialization
  tickEngine.js   — 2-second tick: movement, combat, extraction, market
  intentHandler.js — Validate + apply player intents
  bots.js         — 30 AI players for solo testing

shared/
  constants.js    — All game constants (shared client/server)
  hexGrid.js      — Axial hex math, PRNG
  worldGen.js     — Deterministic procedural world generation
  market.js       — Order book (price-time priority, partial fills)
```

## Database

Single SQLite file. Schema:
- `snapshots` — full world state JSON every 30 ticks
- `players` — player metadata
- `events_log` — world event history

On server restart, the latest snapshot is loaded automatically. No data loss on clean shutdown (SIGTERM/SIGINT triggers final snapshot).
