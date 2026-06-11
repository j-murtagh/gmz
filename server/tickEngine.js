import {
  TERRAIN, BUILDING, UNIT, RESOURCE,
  DRONE_ATTACK, BUILDING_HP, WALL_BASE_HP,
  LOOT_DROP_RATE, TERRAIN_RESOURCE, TERRAIN_YIELD, EXTRACTOR_YIELD_BONUS,
} from '../shared/constants.js';
import { hexKey, hexNeighbors } from '../shared/hexGrid.js';
import {
  state, pushEvent, addResources, playerStorage,
  removeBuilding, serializeHex, fullPlayer,
} from './gameState.js';
import { processIntents, settleFill } from './intentHandler.js';

export function runTick() {
  state.tick++;

  // --- Process queued intents ---
  processIntents();

  // --- Progress construction ---
  for (const b of state.buildings.values()) {
    if (!b.complete) {
      b.buildProgress++;
      if (b.buildProgress >= b.buildTicks) {
        b.complete = true;
        const owner = state.players.get(b.ownerId);
        if (owner) {
          owner.score.industry += 2;
          pushEvent({ type: 'BUILD_COMPLETE', buildingType: b.type, q: b.q, r: b.r, faction: b.faction, player: owner.name });
        }
      }
    }
  }

  // --- Move units ---
  for (const u of state.units.values()) {
    if (u.moving && u.moveTarget) {
      u.moveTicks++;
      if (u.moveTicks >= u.moveTotalTicks) {
        u.q = u.moveTarget.q;
        u.r = u.moveTarget.r;
        u.moving = false;
        u.moveTarget = null;
        u.moveTicks = 0;
      }
    }
  }

  // --- Resolve combat ---
  for (const [key, combat] of state.combats.entries()) {
    if (combat.resolved) {
      state.combats.delete(key);
      continue;
    }
    resolveCombatTick(combat);
  }

  // --- Resource extraction ---
  for (const b of state.buildings.values()) {
    if (b.type !== BUILDING.EXTRACTOR || !b.complete || b.hp <= 0) continue;
    const hex = state.hexes.get(hexKey(b.q, b.r));
    if (!hex || !hex.resource) continue;
    const owner = state.players.get(b.ownerId);
    if (!owner) continue;
    const yield_ = (TERRAIN_YIELD[hex.terrain] || 2) + EXTRACTOR_YIELD_BONUS;
    const gain = { [hex.resource]: yield_ };
    addResources(owner, gain);
    // Emit floating resource event (lightweight)
    // Only push event every 10 ticks to avoid flooding
    if (state.tick % 10 === 0) {
      pushEvent({ type: 'EXTRACT', resource: hex.resource, amount: yield_, q: b.q, r: b.r, player: owner.name, faction: b.faction });
    }
  }

  // --- Market tick matching ---
  for (const ob of Object.values(state.market)) {
    // Record price history every 300 ticks (~10 min at 2s/tick)
    if (state.tick % 300 === 0) ob.recordPriceHistory();
    // Fills from this tick already processed in intents; just flush
    const fills = ob.flushFills();
    for (const fill of fills) {
      settleFill(fill, `${ob.base}_${ob.quote}`);
    }
  }

  // --- Obelisk control ---
  const obelisk = state.hexes.get('0,0');
  if (obelisk && !state.season.winner) {
    const holder = obelisk.faction;
    state.season.obeliskHolder = holder;
    if (holder) {
      state.season.obeliskTicks[holder] = (state.season.obeliskTicks[holder] || 0) + 1;
      if (state.season.obeliskTicks[holder] >= state.season.winAt) {
        state.season.winner = holder;
        pushEvent({ type: 'SEASON_WIN', faction: holder });
      }
    }
    state.season.tick = state.tick;
  }

  // --- Expire old pings (10 tick ttl) ---
  state.pings = state.pings.filter(p => state.tick - p.tick < 15);

  // --- Compute diff ---
  return computeDiff();
}

function resolveCombatTick(combat) {
  const targetHex = state.hexes.get(combat.targetKey);
  if (!targetHex) {
    combat.resolved = true;
    return;
  }

  const attackerUnits = [...state.units.values()].filter(u =>
    u.q === combat.sourceQ && u.r === combat.sourceR && u.ownerId === combat.attackerPlayerId
  );
  const defenderUnits = [...state.units.values()].filter(u =>
    u.q === combat.targetQ && u.r === combat.targetR &&
    (targetHex.owner ? u.ownerId === targetHex.owner : u.faction !== combat.attackerFaction)
  );

  const wall = state.buildings.get(combat.targetKey);
  const wallDefense = (wall?.type === BUILDING.WALL && wall.complete && wall.hp > 0) ? wall.hp : 0;

  // Attacker power vs defender total HP
  const attackPower = attackerUnits.length * DRONE_ATTACK;
  const defenseHP = wallDefense + defenderUnits.reduce((s, u) => s + u.hp, 0);

  combat.attackerDamage += attackPower;
  combat.defenderDamage += defenderUnits.length * DRONE_ATTACK; // defenders shoot back

  // Apply damage to wall first
  if (wall && wall.type === BUILDING.WALL && wall.complete) {
    wall.hp = Math.max(0, wall.hp - attackPower);
  }

  // Damage attacker units
  const damagePerUnit = defenderUnits.length * DRONE_ATTACK / Math.max(1, attackerUnits.length);
  for (const u of attackerUnits) {
    u.hp -= damagePerUnit;
    if (u.hp <= 0) state.units.delete(u.id);
  }

  // Check resolution: if no attackers remain or attacker HP totally depleted
  const remainingAttackers = [...state.units.values()].filter(u =>
    u.q === combat.sourceQ && u.r === combat.sourceR && u.ownerId === combat.attackerPlayerId
  );

  if (remainingAttackers.length === 0) {
    // Defenders win
    combat.resolved = true;
    pushEvent({ type: 'RAID_FAIL', faction: combat.attackerFaction, targetQ: combat.targetQ, targetR: combat.targetR });
    return;
  }

  // Check if defenders are all dead and wall is down
  const allDefendersDead = defenderUnits.every(u => !state.units.has(u.id));
  const wallDestroyed = !wall || wall.hp <= 0 || wall.type !== BUILDING.WALL;

  if (allDefendersDead && wallDestroyed && combat.attackerDamage > defenseHP * 0.5) {
    // Attackers win - capture the hex
    const prevOwner = targetHex.owner;
    const prevFaction = targetHex.faction;
    const attacker = state.players.get(combat.attackerPlayerId);

    // Drop loot from buildings
    if (wall) {
      // Drop a portion of resources
      if (state.buildings.has(combat.targetKey)) {
        const b = state.buildings.get(combat.targetKey);
        if (b.ownerId !== combat.attackerPlayerId) {
          removeBuilding(combat.targetKey);
          pushEvent({ type: 'BUILDING_DESTROYED', q: combat.targetQ, r: combat.targetR, buildingType: b.type });
        }
      }
    }

    if (prevOwner) {
      const prevPlayer = state.players.get(prevOwner);
      if (prevPlayer) {
        // Calculate loot
        const loot = {};
        for (const [res, amt] of Object.entries(prevPlayer.resources)) {
          if (amt > 0 && res !== 'flux') {
            const stolen = Math.floor(amt * LOOT_DROP_RATE * 0.3);
            loot[res] = stolen;
            prevPlayer.resources[res] -= stolen;
          }
        }
        if (attacker) addResources(attacker, loot);
        if (prevPlayer) prevPlayer.score.war = Math.max(0, prevPlayer.score.war - 1);
        // Offline report
        if (!prevPlayer.offlineData) prevPlayer.offlineData = { hexesLost: [], hexesGained: [], resourcesEarned: {}, marketFills: [] };
        prevPlayer.offlineData.hexesLost.push({ q: combat.targetQ, r: combat.targetR, tick: state.tick });
      }
    }

    targetHex.faction = combat.attackerFaction;
    targetHex.owner = combat.attackerPlayerId;
    targetHex.contested = false;

    if (attacker) {
      attacker.score.war += 3;
      if (!attacker.offlineData) attacker.offlineData = { hexesLost: [], hexesGained: [], resourcesEarned: {}, marketFills: [] };
      attacker.offlineData.hexesGained.push({ q: combat.targetQ, r: combat.targetR, tick: state.tick });
    }

    combat.resolved = true;
    pushEvent({
      type: 'CAPTURE',
      faction: combat.attackerFaction,
      player: attacker?.name,
      q: combat.targetQ, r: combat.targetR,
      fromFaction: prevFaction,
    });
  }
}

// Compute what changed this tick for client diffing
function computeDiff() {
  // For Phase 1: just return everything changed; proper diff tracking is phase 2 optimization
  // We'll return "changedHexes" by checking dirty flags in a future opt.
  // For now, broadcast the full set of lightweight entities.
  const diff = {
    tick: state.tick,
    season: { ...state.season },
    combats: [...state.combats.values()],
    newEvents: state.recentEvents.slice(-10),
    pings: state.pings.slice(-5),
    // Full syncs (small enough)
    buildings: [...state.buildings.values()].map(b => ({ ...b })),
    units: [...state.units.values()].map(u => ({ ...u })),
  };
  return diff;
}

export function buildPlayerDiff(playerId) {
  const p = state.players.get(playerId);
  if (!p) return null;
  return fullPlayer(p);
}
