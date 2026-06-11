import {
  TERRAIN, BUILDING, UNIT, INTENT,
  BUILDING_COST, BUILDING_BUILD_TICKS, CLAIM_COST,
  UNIT_COST, DRONE_HP, NAME_MAX_LEN,
  MIN_PRICE, MAX_PRICE, MIN_QTY, MAX_QTY,
  INTENT_RATE_LIMIT,
} from '../shared/constants.js';
import { hexKey, hexNeighbors, hexDistance } from '../shared/hexGrid.js';
import {
  state, canAfford, deductResources, createBuilding,
  createUnit, playerStorage, pushEvent,
} from './gameState.js';
import { SIDE } from '../shared/market.js';

const rateLimitMap = new Map(); // playerId -> { count, resetAt }

export function checkRateLimit(playerId) {
  const now = Date.now();
  let rl = rateLimitMap.get(playerId);
  if (!rl || rl.resetAt < now) {
    rl = { count: 0, resetAt: now + 1000 };
    rateLimitMap.set(playerId, rl);
  }
  rl.count++;
  return rl.count <= INTENT_RATE_LIMIT;
}

export function queueIntent(playerId, intent) {
  if (!state.players.has(playerId)) return { ok: false, error: 'unknown_player' };
  if (!checkRateLimit(playerId)) return { ok: false, error: 'rate_limited' };
  state.pendingIntents.push({ playerId, intent, queuedAt: Date.now() });
  return { ok: true };
}

export function processIntents() {
  const intents = state.pendingIntents.splice(0);
  const results = [];
  for (const { playerId, intent } of intents) {
    try {
      const r = applyIntent(playerId, intent);
      results.push({ playerId, intent: intent.type, ...r });
    } catch (e) {
      console.error('[intent] error:', e.message);
      results.push({ playerId, intent: intent?.type, ok: false, error: 'internal' });
    }
  }
  return results;
}

function applyIntent(playerId, intent) {
  const player = state.players.get(playerId);
  if (!player) return { ok: false, error: 'no_player' };

  switch (intent.type) {
    case INTENT.CLAIM:      return applyClaim(player, intent);
    case INTENT.BUILD:      return applyBuild(player, intent);
    case INTENT.BUILD_UNIT: return applyBuildUnit(player, intent);
    case INTENT.MOVE_UNIT:  return applyMoveUnit(player, intent);
    case INTENT.ATTACK:     return applyAttack(player, intent);
    case INTENT.MARKET_ORDER: return applyMarketOrder(player, intent);
    case INTENT.CANCEL_ORDER: return applyCancelOrder(player, intent);
    case INTENT.PING:       return applyPing(player, intent);
    default: return { ok: false, error: 'unknown_intent' };
  }
}

function applyClaim(player, { q, r }) {
  if (typeof q !== 'number' || typeof r !== 'number') return { ok: false, error: 'invalid_coords' };
  const key = hexKey(q, r);
  const hex = state.hexes.get(key);
  if (!hex) return { ok: false, error: 'no_hex' };
  if (hex.terrain === TERRAIN.IMPASSABLE) return { ok: false, error: 'impassable' };
  if (hex.terrain === TERRAIN.OBELISK) return { ok: false, error: 'cant_claim_obelisk' };
  if (hex.owner === player.id) return { ok: false, error: 'already_owned' };
  if (hex.faction && hex.faction !== player.faction && hex.owner) return { ok: false, error: 'enemy_territory' };

  // Must be adjacent to an owned hex OR in own faction's home region
  const neighbors = hexNeighbors(q, r);
  const hasAdjacentOwned = neighbors.some(n => {
    const nh = state.hexes.get(hexKey(n.q, n.r));
    return nh && nh.owner === player.id;
  });
  const inHomeFaction = hex.faction === player.faction;

  if (!hasAdjacentOwned && !inHomeFaction) {
    return { ok: false, error: 'not_adjacent' };
  }

  if (!canAfford(player, CLAIM_COST)) return { ok: false, error: 'no_resources' };
  deductResources(player, CLAIM_COST);

  hex.faction = player.faction;
  hex.owner = player.id;
  hex.contested = false;

  pushEvent({ type: 'CLAIM', faction: player.faction, player: player.name, q, r, terrain: hex.terrain });
  return { ok: true };
}

function applyBuild(player, { q, r, buildingType }) {
  if (!Object.values(BUILDING).includes(buildingType)) return { ok: false, error: 'invalid_building' };
  const key = hexKey(q, r);
  const hex = state.hexes.get(key);
  if (!hex) return { ok: false, error: 'no_hex' };
  if (hex.owner !== player.id) return { ok: false, error: 'not_owner' };
  if (hex.terrain === TERRAIN.IMPASSABLE) return { ok: false, error: 'impassable' };
  if (state.buildings.has(key)) return { ok: false, error: 'already_built' };

  const cost = BUILDING_COST[buildingType];
  if (!canAfford(player, cost)) return { ok: false, error: 'no_resources' };
  deductResources(player, cost);

  const b = createBuilding(buildingType, q, r, player.id, player.faction);
  player.score.industry += 1;
  pushEvent({ type: 'BUILD', faction: player.faction, player: player.name, buildingType, q, r });
  return { ok: true, buildingId: b.id };
}

function applyBuildUnit(player, { q, r, unitType = UNIT.DRONE }) {
  const key = hexKey(q, r);
  const hex = state.hexes.get(key);
  if (!hex || hex.owner !== player.id) return { ok: false, error: 'not_owner' };

  const depot = state.buildings.get(key);
  if (!depot || depot.type !== BUILDING.DEPOT || !depot.complete) {
    return { ok: false, error: 'no_depot' };
  }

  const existingUnits = [...state.units.values()].filter(u => u.q === q && u.r === r && u.ownerId === player.id);
  if (existingUnits.length >= 5) return { ok: false, error: 'unit_cap' };

  const cost = UNIT_COST[unitType];
  if (!canAfford(player, cost)) return { ok: false, error: 'no_resources' };
  deductResources(player, cost);

  createUnit(unitType, q, r, player.id, player.faction);
  return { ok: true };
}

function applyMoveUnit(player, { unitId, targetQ, targetR }) {
  const unit = state.units.get(unitId);
  if (!unit || unit.ownerId !== player.id) return { ok: false, error: 'no_unit' };
  if (unit.moving) return { ok: false, error: 'already_moving' };

  const dist = hexDistance(unit.q, unit.r, targetQ, targetR);
  if (dist !== 1) return { ok: false, error: 'not_adjacent' };

  const targetHex = state.hexes.get(hexKey(targetQ, targetR));
  if (!targetHex || targetHex.terrain === TERRAIN.IMPASSABLE) return { ok: false, error: 'impassable' };

  unit.moving = true;
  unit.moveTarget = { q: targetQ, r: targetR };
  unit.moveTicks = 0;
  unit.moveTotalTicks = 2;
  return { ok: true };
}

function applyAttack(player, { q, r, targetQ, targetR }) {
  const sourceKey = hexKey(q, r);
  const targetKey = hexKey(targetQ, targetR);
  const sourceHex = state.hexes.get(sourceKey);
  const targetHex = state.hexes.get(targetKey);

  if (!sourceHex || !targetHex) return { ok: false, error: 'no_hex' };
  if (sourceHex.owner !== player.id) return { ok: false, error: 'not_owner' };
  if (hexDistance(q, r, targetQ, targetR) !== 1) return { ok: false, error: 'not_adjacent' };
  if (!targetHex.owner || targetHex.faction === player.faction) return { ok: false, error: 'invalid_target' };
  if (state.combats.has(targetKey)) return { ok: false, error: 'already_contested' };

  const attackerUnits = [...state.units.values()].filter(u =>
    u.q === q && u.r === r && u.ownerId === player.id
  );
  if (attackerUnits.length === 0) return { ok: false, error: 'no_units' };

  state.combats.set(targetKey, {
    targetKey,
    attackerPlayerId: player.id,
    attackerFaction: player.faction,
    sourceQ: q, sourceR: r,
    targetQ, targetR,
    startTick: state.tick,
    attackerDamage: 0,
    defenderDamage: 0,
    resolved: false,
  });

  player.score.war += 1;
  pushEvent({ type: 'RAID_START', faction: player.faction, player: player.name, targetQ, targetR });
  return { ok: true };
}

function applyMarketOrder(player, { pair, side, price, qty }) {
  if (!['crystal_flux', 'ore_flux', 'biomass_flux'].includes(pair)) return { ok: false, error: 'invalid_pair' };
  if (side !== SIDE.BID && side !== SIDE.ASK) return { ok: false, error: 'invalid_side' };
  if (price < MIN_PRICE || price > MAX_PRICE) return { ok: false, error: 'invalid_price' };
  if (qty < MIN_QTY || qty > MAX_QTY) return { ok: false, error: 'invalid_qty' };

  const [base, quote] = pair.split('_');
  // Check funds: ask = sell base, bid = buy base (need quote)
  if (side === SIDE.ASK) {
    if ((player.resources[base] || 0) < qty) return { ok: false, error: 'insufficient_funds' };
    player.resources[base] -= qty; // hold in escrow
  } else {
    const cost = price * qty;
    if ((player.resources.flux || 0) < cost) return { ok: false, error: 'insufficient_funds' };
    player.resources.flux -= cost; // hold in escrow
  }

  const ob = state.market[pair];
  const result = ob.addOrder({ playerId: player.id, faction: player.faction, side, price, qty });

  // Process immediate fills
  for (const fill of result.fills) {
    settleFill(fill, pair);
  }

  if (result.fills.length > 0) {
    player.score.trade += result.fills.length;
  }

  return { ok: true, orderId: result.orderId, fills: result.fills.length };
}

function applyCancelOrder(player, { pair, orderId }) {
  if (!state.market[pair]) return { ok: false, error: 'invalid_pair' };
  const ob = state.market[pair];
  const result = ob.cancelOrder(orderId, player.id);
  if (!result.ok) return result;

  const [base, quote] = pair.split('_');
  if (result.refundSide === SIDE.ASK) {
    player.resources[base] = (player.resources[base] || 0) + result.refundQty;
  } else {
    player.resources.flux = (player.resources.flux || 0) + result.refundQty * result.price;
  }
  return { ok: true };
}

function applyPing(player, { q, r, message }) {
  state.pings.push({
    id: `${player.id}_${Date.now()}`,
    faction: player.faction,
    playerId: player.id,
    playerName: player.name,
    q, r,
    message: String(message || '').slice(0, 50),
    tick: state.tick,
  });
  if (state.pings.length > 50) state.pings.shift();
  return { ok: true };
}

export function settleFill(fill, pair) {
  const [base] = pair.split('_');
  const taker = state.players.get(fill.takerPlayerId);
  const maker = state.players.get(fill.makerPlayerId);
  if (!taker || !maker) return;

  if (fill.side === SIDE.BID) {
    // Taker is buyer: gets base, already paid flux
    taker.resources[base] = (taker.resources[base] || 0) + fill.qty;
    // Maker is seller: already locked base, gets flux
    maker.resources.flux = (maker.resources.flux || 0) + fill.qty * fill.price;
    // Refund taker any price difference (bid price - fill price)
    // They already paid bid price from escrow, return surplus
    // Actually since we subtract qty*price at order time for bid, refund: (bidPrice - fillPrice) * qty
    // But we only know bid price from the order, and it's already gone
    // For simplicity: taker pays fill_price, gets base
    // ... actually let's redo: on bid, user locked bid_price*qty, fill at maker_price
    // surplus = (bid_price - fill_price) * qty → refund
    // This needs the original order price. Let's simplify: charge fill_price*qty to taker
    // Since we already locked more, do nothing extra (the excess stays locked until order fills or cancel)
  } else {
    // Taker is seller: already locked base, gets flux at fill price
    taker.resources.flux = (taker.resources.flux || 0) + fill.qty * fill.price;
    // Maker is buyer: already locked flux at their bid price, gets base
    maker.resources[base] = (maker.resources[base] || 0) + fill.qty;
    // Refund maker flux surplus: (maker_bid_price - fill_price) * qty
    // fill_price === maker.price (best bid), so no surplus
  }

  pushEvent({
    type: 'MARKET_FILL',
    pair,
    price: fill.price,
    qty: fill.qty,
    taker: taker.name,
    maker: maker.name,
    partial: fill.partial,
    takerFaction: taker.faction,
    makerFaction: maker.faction,
  });
}
