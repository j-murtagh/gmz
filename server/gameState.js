import { randomUUID } from 'crypto';
import {
  FACTION, TERRAIN, BUILDING, UNIT, RESOURCE,
  BASE_STORAGE, DEPOT_STORAGE_BONUS, STARTING_RESOURCES,
  BUILDING_HP, DRONE_HP, SEASON_WIN_TICKS,
} from '../shared/constants.js';
import { hexKey, hexNeighbors, hexDistance } from '../shared/hexGrid.js';
import { generateWorld } from '../shared/worldGen.js';
import { createMarket, OrderBook } from '../shared/market.js';
import { loadLatestSnapshot, saveSnapshot, logEvent } from './db.js';

export let state = null;

export function initState(seed) {
  const snapshot = loadLatestSnapshot();
  if (snapshot) {
    console.log(`[state] Resuming from tick ${snapshot.tick}`);
    state = deserializeState(snapshot.state);
    return;
  }
  console.log(`[state] Generating fresh world with seed ${seed}`);
  const hexMap = generateWorld(seed);
  state = {
    tick: 0,
    seed,
    season: {
      tick: 0,
      obeliskHolder: null,
      obeliskTicks: { EMBER: 0, TIDE: 0, VERDANT: 0 },
      winner: null,
      winAt: parseInt(process.env.SEASON_WIN_TICKS || String(SEASON_WIN_TICKS)),
    },
    hexes: hexMap,
    buildings: new Map(),
    units: new Map(),
    players: new Map(),
    market: createMarket(),
    combats: new Map(),
    pendingIntents: [],
    recentEvents: [],
    pings: [],
  };
}

export function persistSnapshot() {
  if (!state) return;
  try {
    saveSnapshot(state.tick, serializeState(state));
  } catch (e) {
    console.error('[state] snapshot error:', e.message);
  }
}

// ---- Player management ----

export function getOrCreatePlayer(id, name, faction) {
  if (state.players.has(id)) {
    return state.players.get(id);
  }
  const player = {
    id,
    name,
    faction,
    resources: { ...STARTING_RESOURCES },
    score: { war: 0, industry: 0, trade: 0 },
    lastSeen: Date.now(),
    offlineData: null,
  };
  state.players.set(id, player);
  return player;
}

export function playerStorage(playerId) {
  let cap = BASE_STORAGE;
  for (const b of state.buildings.values()) {
    if (b.ownerId === playerId && b.type === BUILDING.DEPOT && b.hp > 0) {
      cap += DEPOT_STORAGE_BONUS;
    }
  }
  return cap;
}

export function canAfford(player, costs) {
  for (const [res, amt] of Object.entries(costs)) {
    if ((player.resources[res] || 0) < amt) return false;
  }
  return true;
}

export function deductResources(player, costs) {
  for (const [res, amt] of Object.entries(costs)) {
    player.resources[res] = (player.resources[res] || 0) - amt;
  }
}

export function addResources(player, gains, cap = null) {
  const storage = cap || playerStorage(player.id);
  for (const [res, amt] of Object.entries(gains)) {
    if (res === RESOURCE.FLUX) {
      player.resources[res] = (player.resources[res] || 0) + amt;
    } else {
      player.resources[res] = Math.min(storage, (player.resources[res] || 0) + amt);
    }
  }
}

// ---- Building management ----

export function createBuilding(type, q, r, ownerId, faction) {
  const id = hexKey(q, r); // one building per hex
  const buildTicks = { EXTRACTOR: 3, WALL: 5, DEPOT: 4 }[type];
  const b = {
    id, type, q, r, ownerId, faction,
    hp: BUILDING_HP[type],
    maxHp: BUILDING_HP[type],
    buildProgress: 0,
    buildTicks,
    complete: false,
    createdTick: state.tick,
  };
  state.buildings.set(id, b);
  return b;
}

export function removeBuilding(id) {
  state.buildings.delete(id);
}

// ---- Unit management ----

export function createUnit(type, q, r, ownerId, faction) {
  const id = randomUUID();
  const u = {
    id, type, q, r, ownerId, faction,
    hp: DRONE_HP, maxHp: DRONE_HP,
    moving: false,
    moveTarget: null,
    moveTicks: 0,
    moveTotalTicks: 2,
    attackTarget: null,
    createdTick: state.tick,
  };
  state.units.set(id, u);
  return u;
}

// ---- World snapshot for client ----

export function fullSnapshot(playerId) {
  const player = state.players.get(playerId);
  const hexArr = [];
  for (const h of state.hexes.values()) {
    hexArr.push(serializeHex(h));
  }
  const buildArr = [];
  for (const b of state.buildings.values()) {
    buildArr.push({ ...b });
  }
  const unitArr = [];
  for (const u of state.units.values()) {
    unitArr.push({ ...u });
  }
  const playerArr = [];
  for (const p of state.players.values()) {
    playerArr.push(publicPlayer(p));
  }
  const marketData = serializeMarket(state.market);

  const offline = player?.offlineData || null;
  if (player) player.offlineData = null;

  return {
    tick: state.tick,
    seed: state.seed,
    world: {
      hexes: hexArr,
      buildings: buildArr,
      units: unitArr,
      players: playerArr,
      market: marketData,
      season: { ...state.season },
      combats: [...state.combats.values()],
      recentEvents: state.recentEvents.slice(-50),
      pings: state.pings.filter(p => p.faction === player?.faction || true).slice(-20),
    },
    player: player ? fullPlayer(player) : null,
    offline,
  };
}

export function serializeHex(h) {
  return {
    q: h.q, r: h.r,
    terrain: h.terrain,
    resource: h.resource,
    faction: h.faction,
    owner: h.owner,
    contested: h.contested,
    hp: h.hp,
    heightVariance: h.heightVariance,
  };
}

export function publicPlayer(p) {
  return {
    id: p.id,
    name: p.name,
    faction: p.faction,
    score: p.score,
    online: p.ws != null,
  };
}

export function fullPlayer(p) {
  return {
    id: p.id,
    name: p.name,
    faction: p.faction,
    resources: { ...p.resources },
    storage: playerStorage(p.id),
    score: { ...p.score },
  };
}

function serializeMarket(market) {
  const out = {};
  for (const [key, ob] of Object.entries(market)) {
    out[key] = ob.serialize();
  }
  return out;
}

export function pushEvent(evt) {
  state.recentEvents.push({ ...evt, tick: state.tick, ts: Date.now() });
  if (state.recentEvents.length > 100) state.recentEvents.shift();
  logEvent(state.tick, evt.type, evt);
}

// ---- Serialization for persistence ----

function serializeState(s) {
  const hexArr = [];
  for (const [k, h] of s.hexes) hexArr.push([k, h]);
  const buildArr = [];
  for (const [k, b] of s.buildings) buildArr.push([k, b]);
  const unitArr = [];
  for (const [k, u] of s.units) unitArr.push([k, u]);
  const playerArr = [];
  for (const [k, p] of s.players) {
    const { ws, ...rest } = p;
    playerArr.push([k, rest]);
  }
  const combatArr = [];
  for (const [k, c] of s.combats) combatArr.push([k, c]);
  const marketData = {};
  for (const [k, ob] of Object.entries(s.market)) {
    marketData[k] = ob.serialize();
  }
  return {
    tick: s.tick,
    seed: s.seed,
    season: s.season,
    hexes: hexArr,
    buildings: buildArr,
    units: unitArr,
    players: playerArr,
    market: marketData,
    combats: combatArr,
    recentEvents: s.recentEvents,
  };
}

function deserializeState(data) {
  const hexes = new Map(data.hexes.map(([k, h]) => [k, h]));
  const buildings = new Map(data.buildings.map(([k, b]) => [k, b]));
  const units = new Map(data.units.map(([k, u]) => [k, u]));
  const players = new Map(data.players.map(([k, p]) => [k, p]));
  const combats = new Map((data.combats || []).map(([k, c]) => [k, c]));
  const market = {};
  for (const [k, ob] of Object.entries(data.market || {})) {
    market[k] = OrderBook.deserialize(ob);
  }
  // Fill any missing market books
  const defaultMarket = createMarket();
  for (const [k, v] of Object.entries(defaultMarket)) {
    if (!market[k]) market[k] = v;
  }
  return {
    tick: data.tick || 0,
    seed: data.seed,
    season: data.season || {
      tick: 0, obeliskHolder: null,
      obeliskTicks: { EMBER: 0, TIDE: 0, VERDANT: 0 },
      winner: null, winAt: parseInt(process.env.SEASON_WIN_TICKS || '720'),
    },
    hexes,
    buildings,
    units,
    players,
    market,
    combats,
    pendingIntents: [],
    recentEvents: data.recentEvents || [],
    pings: [],
  };
}
