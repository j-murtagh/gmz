// Bot script: spawn AI players for solo playtesting
// Run: node bots.js (starts a WS client per bot)
import { WebSocket } from 'ws';
import { randomUUID } from 'crypto';

const SERVER_URL = process.env.BOT_SERVER || 'ws://localhost:8080';
const BOT_COUNT = parseInt(process.env.BOT_COUNT || '30');
const FACTIONS = ['EMBER', 'TIDE', 'VERDANT'];
const BOT_NAMES = [
  'Alpha', 'Bravo', 'Charlie', 'Delta', 'Echo', 'Foxtrot', 'Golf', 'Hotel',
  'India', 'Juliet', 'Kilo', 'Lima', 'Mike', 'November', 'Oscar', 'Papa',
  'Quebec', 'Romeo', 'Sierra', 'Tango', 'Uniform', 'Victor', 'Whiskey',
  'Xray', 'Yankee', 'Zulu', 'Apex', 'Blaze', 'Crest', 'Drift',
];

class Bot {
  constructor(index) {
    this.index = index;
    this.name = `Bot_${BOT_NAMES[index % BOT_NAMES.length]}`;
    this.faction = FACTIONS[index % 3];
    this.ws = null;
    this.state = null; // world snapshot
    this.player = null;
    this.token = null;
    this.connected = false;
    this.tickInterval = null;
    this.retryDelay = 2000;
  }

  connect() {
    this.ws = new WebSocket(SERVER_URL);
    this.ws.on('open', () => {
      this.connected = true;
      this.retryDelay = 2000;
      console.log(`[bot:${this.name}] connected`);
      this.register();
    });
    this.ws.on('message', (raw) => {
      try { this.handleMessage(JSON.parse(raw.toString())); } catch { }
    });
    this.ws.on('close', () => {
      this.connected = false;
      if (this.tickInterval) clearInterval(this.tickInterval);
      setTimeout(() => this.connect(), this.retryDelay);
      this.retryDelay = Math.min(this.retryDelay * 2, 30000);
    });
    this.ws.on('error', () => { });
  }

  register() {
    if (this.token) {
      this.send({ type: 'AUTH', token: this.token });
    } else {
      this.send({ type: 'REGISTER', name: this.name, faction: this.faction });
    }
  }

  handleMessage(msg) {
    if (msg.type === 'AUTH_OK') {
      if (msg.token) this.token = msg.token;
      this.player = msg.player;
    }
    if (msg.type === 'SNAPSHOT') {
      this.state = msg.world;
      this.player = msg.player;
      if (!this.tickInterval) {
        // Bot thinks at a slower pace (3-7 seconds)
        const delay = 3000 + Math.random() * 4000;
        this.tickInterval = setInterval(() => this.think(), delay);
      }
    }
    if (msg.type === 'TICK_DIFF') {
      // Update local state incrementally
      if (this.state) {
        if (msg.buildings) this.state.buildings = msg.buildings;
        if (msg.units) this.state.units = msg.units;
        if (msg.season) this.state.season = msg.season;
      }
      if (msg.player) this.player = msg.player;
    }
  }

  think() {
    if (!this.state || !this.player) return;
    const actions = [
      () => this.tryClaimHex(),
      () => this.tryClaimHex(),
      () => this.tryBuildExtractor(),
      () => this.tryBuildDepot(),
      () => this.tryBuildWall(),
      () => this.tryBuildUnit(),
      () => this.tryAttack(),
      () => this.tryMarketOrder(),
    ];
    // Pick a random action weighted by need
    const action = actions[Math.floor(Math.random() * actions.length)];
    try { action(); } catch { }
  }

  getMyHexes() {
    if (!this.state?.hexes) return [];
    return this.state.hexes.filter(h => h.owner === this.player?.id);
  }

  getAdjacentUnowned() {
    const mine = this.getMyHexes();
    const myKeys = new Set(mine.map(h => `${h.q},${h.r}`));
    const candidates = new Set();
    for (const h of mine) {
      for (const [dq, dr] of [[1,0],[1,-1],[0,-1],[-1,0],[-1,1],[0,1]]) {
        const nq = h.q + dq, nr = h.r + dr;
        const nk = `${nq},${nr}`;
        if (!myKeys.has(nk)) {
          const nh = this.state.hexes.find(x => x.q === nq && x.r === nr);
          if (nh && nh.terrain !== 'impassable' && nh.terrain !== 'obelisk') {
            candidates.add(nk);
          }
        }
      }
    }
    return [...candidates].map(k => {
      const [q, r] = k.split(',').map(Number);
      return this.state.hexes.find(h => h.q === q && h.r === r);
    }).filter(Boolean);
  }

  tryClaimHex() {
    const candidates = this.getAdjacentUnowned().filter(h => !h.owner || h.faction === this.faction);
    if (candidates.length === 0) return;
    const target = candidates[Math.floor(Math.random() * Math.min(candidates.length, 3))];
    this.sendIntent({ type: 'CLAIM', q: target.q, r: target.r });
  }

  tryBuildExtractor() {
    const mine = this.getMyHexes().filter(h => {
      const key = `${h.q},${h.r}`;
      return h.resource && !this.state.buildings?.some(b => b.q === h.q && b.r === h.r);
    });
    if (mine.length === 0) return;
    const h = mine[Math.floor(Math.random() * mine.length)];
    this.sendIntent({ type: 'BUILD', q: h.q, r: h.r, buildingType: 'EXTRACTOR' });
  }

  tryBuildDepot() {
    if (Math.random() > 0.3) return;
    const mine = this.getMyHexes().filter(h => {
      return !this.state.buildings?.some(b => b.q === h.q && b.r === h.r);
    });
    if (mine.length === 0) return;
    const h = mine[Math.floor(Math.random() * mine.length)];
    this.sendIntent({ type: 'BUILD', q: h.q, r: h.r, buildingType: 'DEPOT' });
  }

  tryBuildWall() {
    if (Math.random() > 0.2) return;
    const mine = this.getMyHexes().filter(h => {
      if (this.state.buildings?.some(b => b.q === h.q && b.r === h.r)) return false;
      // Edge hexes (adjacent to enemy)
      for (const [dq, dr] of [[1,0],[1,-1],[0,-1],[-1,0],[-1,1],[0,1]]) {
        const nh = this.state.hexes?.find(x => x.q === h.q + dq && x.r === h.r + dr);
        if (nh && nh.faction && nh.faction !== this.faction) return true;
      }
      return false;
    });
    if (mine.length === 0) return;
    const h = mine[Math.floor(Math.random() * mine.length)];
    this.sendIntent({ type: 'BUILD', q: h.q, r: h.r, buildingType: 'WALL' });
  }

  tryBuildUnit() {
    if (Math.random() > 0.25) return;
    const depots = this.state.buildings?.filter(b =>
      b.type === 'DEPOT' && b.ownerId === this.player?.id && b.complete
    ) || [];
    if (depots.length === 0) return;
    const depot = depots[Math.floor(Math.random() * depots.length)];
    this.sendIntent({ type: 'BUILD_UNIT', q: depot.q, r: depot.r, unitType: 'DRONE' });
  }

  tryAttack() {
    if (Math.random() > 0.15) return;
    const unitsOnMyHexes = (this.state.units || []).filter(u => u.ownerId === this.player?.id);
    if (unitsOnMyHexes.length === 0) return;
    const attackerUnit = unitsOnMyHexes[Math.floor(Math.random() * unitsOnMyHexes.length)];
    // Find adjacent enemy hex
    for (const [dq, dr] of [[1,0],[1,-1],[0,-1],[-1,0],[-1,1],[0,1]]) {
      const nq = attackerUnit.q + dq, nr = attackerUnit.r + dr;
      const nh = this.state.hexes?.find(h => h.q === nq && h.r === nr);
      if (nh && nh.owner && nh.faction !== this.faction) {
        this.sendIntent({ type: 'ATTACK', q: attackerUnit.q, r: attackerUnit.r, targetQ: nq, targetR: nr });
        return;
      }
    }
  }

  tryMarketOrder() {
    if (Math.random() > 0.3 || !this.player) return;
    const res = ['crystal', 'ore', 'biomass'][Math.floor(Math.random() * 3)];
    const pair = `${res}_flux`;
    const side = Math.random() > 0.5 ? 'ask' : 'bid';
    const price = 5 + Math.random() * 20;
    const qty = Math.floor(1 + Math.random() * 20);
    this.sendIntent({ type: 'MARKET_ORDER', pair, side, price: Math.round(price * 10) / 10, qty });
  }

  sendIntent(intent) {
    this.send({ type: 'INTENT', intent });
  }

  send(msg) {
    if (this.ws?.readyState === WebSocket.OPEN) {
      try { this.ws.send(JSON.stringify(msg)); } catch { }
    }
  }
}

// Spawn bots with staggered connection
console.log(`[bots] Spawning ${BOT_COUNT} bots...`);
for (let i = 0; i < BOT_COUNT; i++) {
  const bot = new Bot(i);
  setTimeout(() => bot.connect(), i * 200);
}

console.log(`[bots] All bots started. Ctrl+C to stop.`);
