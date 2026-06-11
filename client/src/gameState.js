// Client-side game state — mirrors server, applies diffs
import { bus } from './ws.js';

export const gs = {
  tick: 0,
  seed: null,
  hexes: new Map(),     // key -> hex
  buildings: new Map(), // id -> building
  units: new Map(),     // id -> unit
  players: new Map(),   // id -> player (public info)
  market: {},
  season: null,
  combats: new Map(),
  player: null,         // full player (me)
  recentEvents: [],
  pings: [],
  connected: false,
  serverOffline: false,
};

const changeListeners = {};

export function onChange(event, fn) {
  (changeListeners[event] = changeListeners[event] || []).push(fn);
}

function emit(event, data) {
  for (const fn of (changeListeners[event] || [])) {
    try { fn(data); } catch(e){ console.error(e); }
  }
}

export function applySnapshot(data) {
  const { world, player, offline } = data;
  gs.tick = data.tick;
  gs.seed = world.seed || data.seed;

  // Populate hexes
  gs.hexes.clear();
  for (const h of (world.hexes || [])) {
    gs.hexes.set(`${h.q},${h.r}`, h);
  }

  // Buildings
  gs.buildings.clear();
  for (const b of (world.buildings || [])) {
    gs.buildings.set(b.id, b);
  }

  // Units
  gs.units.clear();
  for (const u of (world.units || [])) {
    gs.units.set(u.id, u);
  }

  // Players
  gs.players.clear();
  for (const p of (world.players || [])) {
    gs.players.set(p.id, p);
  }

  gs.market = world.market || {};
  gs.season = world.season || null;
  gs.combats.clear();
  for (const c of (world.combats || [])) {
    gs.combats.set(c.targetKey, c);
  }
  gs.recentEvents = world.recentEvents || [];
  gs.pings = world.pings || [];
  gs.player = player;

  emit('snapshot', { offline });
  emit('hexes_changed', null);
  emit('buildings_changed', null);
  emit('units_changed', null);
  emit('player_changed', gs.player);
  emit('season_changed', gs.season);
  emit('market_changed', gs.market);
}

export function applyDiff(diff) {
  gs.tick = diff.tick;

  let hexesChanged = false;
  let buildingsChanged = false;
  let unitsChanged = false;

  if (diff.hexChanges) {
    for (const h of diff.hexChanges) {
      const key = `${h.q},${h.r}`;
      const existing = gs.hexes.get(key);
      gs.hexes.set(key, { ...existing, ...h });
    }
    hexesChanged = true;
  }

  if (diff.buildings) {
    gs.buildings.clear();
    for (const b of diff.buildings) gs.buildings.set(b.id, b);
    buildingsChanged = true;
  }

  if (diff.units) {
    gs.units.clear();
    for (const u of diff.units) gs.units.set(u.id, u);
    unitsChanged = true;
  }

  if (diff.season) {
    gs.season = diff.season;
    emit('season_changed', gs.season);
  }

  if (diff.combats) {
    gs.combats.clear();
    for (const c of diff.combats) gs.combats.set(c.targetKey, c);
  }

  if (diff.newEvents?.length) {
    gs.recentEvents.push(...diff.newEvents);
    if (gs.recentEvents.length > 100) gs.recentEvents.splice(0, gs.recentEvents.length - 100);
    emit('new_events', diff.newEvents);
  }

  if (diff.pings?.length) {
    gs.pings.push(...diff.pings);
    if (gs.pings.length > 30) gs.pings.splice(0, gs.pings.length - 30);
    emit('pings', diff.pings);
  }

  if (diff.player) {
    gs.player = diff.player;
    emit('player_changed', gs.player);
  }

  if (diff.marketDepth) {
    // Merge depth into market
    for (const [k, v] of Object.entries(diff.marketDepth)) {
      gs.market[k] = { ...(gs.market[k] || {}), ...v };
    }
    emit('market_changed', gs.market);
  }

  if (hexesChanged) emit('hexes_changed', null);
  if (buildingsChanged) emit('buildings_changed', null);
  if (unitsChanged) emit('units_changed', null);

  emit('tick', gs.tick);
}

export function getHex(q, r) {
  return gs.hexes.get(`${q},${r}`);
}

export function getBuilding(q, r) {
  return gs.buildings.get(`${q},${r}`);
}

export function getUnitsAt(q, r) {
  return [...gs.units.values()].filter(u => u.q === q && u.r === r);
}

export function getMyHexes() {
  if (!gs.player) return [];
  return [...gs.hexes.values()].filter(h => h.owner === gs.player.id);
}

export function isMyHex(q, r) {
  const h = gs.hexes.get(`${q},${r}`);
  return h?.owner === gs.player?.id;
}
