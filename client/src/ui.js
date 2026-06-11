import { gs, onChange } from './gameState.js';
import { sendIntent } from './ws.js';
import { SFX, unlockAudio } from './audio.js';
import { BUILDING, BUILDING_COST, CLAIM_COST, UNIT_COST, TERRAIN } from '@shared/constants.js';
import { SIDE } from '@shared/market.js';

// ---- Escape user input to prevent XSS ----
function esc(str) {
  const d = document.createElement('div');
  d.textContent = String(str || '');
  return d.innerHTML;
}

// ---- Top bar ----
export function updateTopBar(player, season) {
  if (!player) return;
  const factionBadge = document.getElementById('my-faction-badge');
  if (factionBadge) factionBadge.className = `faction-badge ${player.faction}`;
  const nameDisplay = document.getElementById('player-name-display');
  if (nameDisplay) nameDisplay.textContent = player.name;

  for (const res of ['crystal', 'ore', 'biomass', 'flux']) {
    const el = document.getElementById(`res-${res}`);
    if (el) {
      const newVal = Math.floor(player.resources?.[res] || 0);
      const oldVal = parseInt(el.textContent) || 0;
      el.textContent = newVal;
      if (newVal > oldVal) el.style.color = '#55ee88';
      else if (newVal < oldVal) el.style.color = '#ff6655';
      else el.style.color = '';
    }
  }

  if (season) updateSeasonBar(season);
}

function updateSeasonBar(season) {
  const totalWin = season.winAt || 720;
  const factions = ['EMBER', 'TIDE', 'VERDANT'];
  for (const f of factions) {
    const el = document.getElementById(`season-${f.toLowerCase()}`);
    if (el) el.style.width = `${Math.min(100, ((season.obeliskTicks?.[f] || 0) / totalWin) * 100)}%`;
  }
  const holderEl = document.getElementById('season-holder');
  if (holderEl) {
    holderEl.textContent = season.obeliskHolder ? `${season.obeliskHolder} holds` : '– contested –';
  }

  if (season.winner) {
    showSeasonWinner(season.winner);
  }
}

function showSeasonWinner(faction) {
  const el = document.getElementById('season-winner');
  if (!el) return;
  const colors = { EMBER: '#ff5533', TIDE: '#33bbff', VERDANT: '#55ee88' };
  el.innerHTML = `
    <h1 style="color:${colors[faction] || '#ffd700'}">🏆 SEASON OVER</h1>
    <div class="winner-faction" style="color:${colors[faction]}">${esc(faction)} WINS!</div>
    <p style="color:#aaa;margin-top:0.5rem">New season starting soon...</p>
  `;
  el.classList.remove('hidden');
  SFX.capture();
}

// ---- Hex info panel ----
let selectedHex = null;

export function showHexInfo(hex) {
  selectedHex = hex;
  const container = document.getElementById('hex-info');
  if (!container) return;

  if (!hex) {
    container.innerHTML = `<p class="empty-state">Select a hex to view actions</p>`;
    return;
  }

  const player = gs.player;
  const isOwned = hex.owner === player?.id;
  const isFriendly = hex.faction === player?.faction;
  const building = gs.buildings.get(`${hex.q},${hex.r}`);
  const units = [...gs.units.values()].filter(u => u.q === hex.q && u.r === hex.r);
  const myUnits = units.filter(u => u.ownerId === player?.id);

  const terrainLabel = hex.terrain.replace(/_/g, ' ').toUpperCase();
  const ownerInfo = hex.owner
    ? (isOwned ? '<span style="color:var(--verdant)">YOU</span>'
      : `<span style="color:var(--ember)">${esc(gs.players.get(hex.owner)?.name || 'Enemy')}</span>`)
    : hex.faction ? `<span>${esc(hex.faction)}</span>` : 'Unclaimed';

  let buildingHTML = '';
  if (building) {
    const pct = building.complete ? 100 : Math.floor((building.buildProgress / building.buildTicks) * 100);
    buildingHTML = `
      <div class="hex-building">
        ${esc(building.type)} ${building.complete ? '' : `<span style="color:var(--text-dim)">(building ${pct}%)</span>`}
        ${building.hp < building.maxHp ? `<div style="font-size:0.75rem;color:#ff6655">HP: ${building.hp}/${building.maxHp}</div>` : ''}
      </div>`;
  }

  let actionsHTML = '<div class="action-grid">';

  // CLAIM action
  if (!isOwned && !building && hex.terrain !== TERRAIN.IMPASSABLE && hex.terrain !== TERRAIN.OBELISK) {
    const canClaim = isFriendly || !hex.owner;
    actionsHTML += `<button class="action-btn" onclick="window.__hexAction('CLAIM')" ${!canClaim ? 'disabled' : ''}>
      <span>Claim</span>
      <span class="action-cost">⛏ ${CLAIM_COST.ore}</span>
    </button>`;
  }

  // BUILD actions (if owned)
  if (isOwned && !building) {
    for (const [bType, cost] of Object.entries(BUILDING_COST)) {
      const costStr = Object.entries(cost).map(([r, n]) => `${n} ${r}`).join(' ');
      actionsHTML += `<button class="action-btn" onclick="window.__hexAction('BUILD','${bType}')">
        <span>${bType}</span>
        <span class="action-cost">${esc(costStr)}</span>
      </button>`;
    }
  }

  // BUILD UNIT (if depot)
  if (isOwned && building?.type === BUILDING.DEPOT && building.complete) {
    const unitCost = UNIT_COST.DRONE;
    const costStr = Object.entries(unitCost).map(([r, n]) => `${n} ${r}`).join(' ');
    actionsHTML += `<button class="action-btn" onclick="window.__hexAction('BUILD_UNIT')">
      <span>Train Drone</span>
      <span class="action-cost">${esc(costStr)}</span>
    </button>`;
  }

  // ATTACK (if my units here and target has enemy)
  if (myUnits.length > 0 && hex.owner && hex.owner !== player?.id) {
    actionsHTML += `<button class="action-btn" onclick="window.__hexAction('ATTACK')">
      <span>🗡 Raid</span>
      <span class="action-cost">${myUnits.length} drone${myUnits.length > 1 ? 's' : ''}</span>
    </button>`;
  }

  // PING
  actionsHTML += `<button class="action-btn" onclick="window.__hexAction('PING')">
    <span>📍 Ping</span>
    <span class="action-cost">Faction only</span>
  </button>`;

  actionsHTML += '</div>';

  container.innerHTML = `
    <div class="hex-info-header">
      <div class="hex-terrain-label">${esc(terrainLabel)}</div>
      <div class="hex-coords">(${hex.q}, ${hex.r})</div>
      <div class="hex-owner">Owner: ${ownerInfo}</div>
      ${hex.resource ? `<div style="font-size:0.8rem;color:var(--text-dim)">Resource: ${esc(hex.resource)}</div>` : ''}
    </div>
    ${buildingHTML}
    ${units.length > 0 ? `<div style="font-size:0.8rem;margin:0.4rem 0;color:var(--text-dim)">${units.length} unit${units.length>1?'s':''} here</div>` : ''}
    ${actionsHTML}
  `;

  // Expand bottom sheet
  expandSheet();
}

window.__hexAction = function(action, param) {
  if (!selectedHex || !gs.player) return;
  const { q, r } = selectedHex;
  try { unlockAudio(); } catch {}

  if (action === 'CLAIM') {
    sendIntent({ type: 'CLAIM', q, r });
    try { unlockAudio(); SFX.claim(); } catch {}
  } else if (action === 'BUILD') {
    sendIntent({ type: 'BUILD', q, r, buildingType: param });
    try { unlockAudio(); SFX.build(); } catch {}
  } else if (action === 'BUILD_UNIT') {
    sendIntent({ type: 'BUILD_UNIT', q, r, unitType: 'DRONE' });
    try { unlockAudio(); SFX.build(); } catch {}
  } else if (action === 'ATTACK') {
    // Find attacker hex (adjacent owned with units)
    const myUnits = [...gs.units.values()].filter(u => u.ownerId === gs.player.id);
    if (myUnits.length > 0) {
      const attacker = myUnits.find(u => {
        const dist = Math.max(Math.abs(u.q - q), Math.abs(u.r - r), Math.abs(u.q + u.r - q - r)) / 2;
        return dist <= 1;
      });
      if (attacker) {
        sendIntent({ type: 'ATTACK', q: attacker.q, r: attacker.r, targetQ: q, targetR: r });
        try { unlockAudio(); SFX.raidStart(); } catch {}
      }
    }
  } else if (action === 'PING') {
    sendIntent({ type: 'PING', q, r, message: 'Rally here!' });
  }
};

// ---- Bottom sheet ----
let sheetExpanded = false;
let sheetStartY = 0;

export function initBottomSheet() {
  const sheet = document.getElementById('bottom-sheet');
  const handle = document.getElementById('sheet-handle');
  if (!sheet || !handle) return;

  handle.addEventListener('click', () => toggleSheet());

  // Tab switching
  document.querySelectorAll('.tab-btn').forEach(btn => {
    btn.addEventListener('click', () => {
      const tab = btn.dataset.tab;
      document.querySelectorAll('.tab-btn').forEach(b => b.classList.remove('active'));
      document.querySelectorAll('.tab-content').forEach(t => t.classList.remove('active'));
      btn.classList.add('active');
      document.getElementById(`tab-${tab}`)?.classList.add('active');
      if (tab === 'market') renderMarket();
      if (tab === 'leaderboard') renderLeaderboard();
      expandSheet();
    });
  });

  // Touch drag
  let isDragging = false;
  let startTranslate = 0;
  handle.addEventListener('touchstart', e => {
    isDragging = true;
    sheetStartY = e.touches[0].clientY;
    startTranslate = sheetExpanded ? 0 : window.innerHeight * 0.5;
  }, { passive: true });
  document.addEventListener('touchmove', e => {
    if (!isDragging) return;
    const dy = e.touches[0].clientY - sheetStartY;
    if (dy < -50 && !sheetExpanded) expandSheet();
    else if (dy > 50 && sheetExpanded) collapseSheet();
  }, { passive: true });
  document.addEventListener('touchend', () => { isDragging = false; });
}

function toggleSheet() {
  sheetExpanded ? collapseSheet() : expandSheet();
}

export function expandSheet() {
  sheetExpanded = true;
  document.getElementById('bottom-sheet')?.classList.replace('collapsed', 'expanded');
}

export function collapseSheet() {
  sheetExpanded = false;
  document.getElementById('bottom-sheet')?.classList.replace('expanded', 'collapsed');
}

// ---- Market UI ----
let currentPair = 'crystal_flux';

export function renderMarket() {
  const container = document.getElementById('market-ui');
  if (!container) return;

  const marketData = gs.market[currentPair] || {};
  const depth = marketData;
  const bids = depth.bids || [];
  const asks = depth.asks || [];
  const lastPrice = depth.lastPrice;
  const spread = depth.spread;

  container.innerHTML = `
    <div class="market-pair-tabs">
      ${['crystal_flux', 'ore_flux', 'biomass_flux'].map(p =>
        `<button class="pair-tab ${p === currentPair ? 'active' : ''}" onclick="window.__setPair('${p}')">
          ${p.replace('_flux', '').toUpperCase()}/FLUX
        </button>`
      ).join('')}
    </div>
    <div class="last-price">${lastPrice ? `${lastPrice.toFixed(2)} FLUX` : '– No trades yet –'}</div>
    ${spread !== null ? `<div class="spread-info">Spread: ${spread?.toFixed(2) || '–'}</div>` : ''}
    <div class="sparkline" id="sparkline-canvas"></div>
    <div class="order-book">
      <div class="ob-side ob-ask">
        <div class="ob-header">ASKS (sell)</div>
        ${asks.slice(0, 5).reverse().map(a =>
          `<div class="ob-row"><span class="price-ask">${a.price.toFixed(2)}</span><span>${a.qty}</span></div>`
        ).join('') || '<div class="ob-row" style="color:var(--text-dim)">No asks</div>'}
      </div>
      <div class="ob-side ob-bid">
        <div class="ob-header">BIDS (buy)</div>
        ${bids.slice(0, 5).map(b =>
          `<div class="ob-row"><span class="price-bid">${b.price.toFixed(2)}</span><span>${b.qty}</span></div>`
        ).join('') || '<div class="ob-row" style="color:var(--text-dim)">No bids</div>'}
      </div>
    </div>
    <div class="market-form">
      <input id="market-price" type="number" placeholder="Price (FLUX)" min="0.01" step="0.1" value="${lastPrice?.toFixed(1) || '10'}" />
      <input id="market-qty" type="number" placeholder="Quantity" min="1" max="500" value="10" />
      <div class="market-btns">
        <button class="btn-bid" onclick="window.__marketOrder('bid')">BUY (BID)</button>
        <button class="btn-ask" onclick="window.__marketOrder('ask')">SELL (ASK)</button>
      </div>
    </div>
    <div id="market-status" style="text-align:center;font-size:0.8rem;color:var(--text-dim);margin-top:0.5rem"></div>
  `;

  renderSparkline();
}

function renderSparkline() {
  const container = document.getElementById('sparkline-canvas');
  if (!container) return;
  const market = gs.market[currentPair];
  const history = market?.priceHistory || [];
  if (history.length < 2) { container.innerHTML = '<div style="color:var(--text-dim);text-align:center;font-size:0.75rem">No price history yet</div>'; return; }

  const canvas = document.createElement('canvas');
  canvas.width = container.offsetWidth || 300;
  canvas.height = 40;
  const ctx = canvas.getContext('2d');
  const prices = history.map(h => h.p);
  const min = Math.min(...prices), max = Math.max(...prices);
  const range = max - min || 1;
  ctx.strokeStyle = '#33bbff';
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  prices.forEach((p, i) => {
    const x = (i / (prices.length - 1)) * canvas.width;
    const y = canvas.height - ((p - min) / range) * canvas.height * 0.9 - 2;
    i === 0 ? ctx.moveTo(x, y) : ctx.lineTo(x, y);
  });
  ctx.stroke();
  container.innerHTML = '';
  container.appendChild(canvas);
}

window.__setPair = function(pair) {
  currentPair = pair;
  renderMarket();
};

window.__marketOrder = function(side) {
  const price = parseFloat(document.getElementById('market-price')?.value);
  const qty = parseInt(document.getElementById('market-qty')?.value);
  if (!price || !qty || price <= 0 || qty <= 0) return;
  sendIntent({ type: 'MARKET_ORDER', pair: currentPair, side, price, qty });
  SFX.marketFillFull?.();
  const statusEl = document.getElementById('market-status');
  if (statusEl) { statusEl.textContent = `Order placed: ${side.toUpperCase()} ${qty} @ ${price}`; }
};

// ---- Leaderboard ----
export function renderLeaderboard() {
  const container = document.getElementById('leaderboard-ui');
  if (!container) return;

  const players = [...gs.players.values()].filter(p => p.score);
  const byWar = [...players].sort((a, b) => (b.score.war || 0) - (a.score.war || 0));
  const byIndustry = [...players].sort((a, b) => (b.score.industry || 0) - (a.score.industry || 0));
  const byTrade = [...players].sort((a, b) => (b.score.trade || 0) - (a.score.trade || 0));

  const renderSection = (title, list, scoreProp) => `
    <div class="lb-section">
      <div class="lb-section-title">${esc(title)}</div>
      ${list.slice(0, 5).map((p, i) => `
        <div class="lb-row ${p.id === gs.player?.id ? 'style="font-weight:700"' : ''}">
          <span class="lb-rank">#${i+1}</span>
          <span class="lb-name" style="color:var(--${p.faction?.toLowerCase() || 'text'})">${esc(p.name)}</span>
          <span class="lb-score">${p.score?.[scoreProp] || 0}</span>
        </div>
      `).join('')}
    </div>`;

  container.innerHTML = `
    ${renderSection('⚔ WAR', byWar, 'war')}
    ${renderSection('🏭 INDUSTRY', byIndustry, 'industry')}
    ${renderSection('📈 TRADE', byTrade, 'trade')}
  `;
}

// ---- Ticker feed ----
const MAX_TICKERS = 6;
const tickerContainer = () => document.getElementById('ticker-feed');

export function addTickerEvent(evt) {
  const container = tickerContainer();
  if (!container) return;
  const item = document.createElement('div');
  item.className = 'ticker-item';
  item.innerHTML = formatEvent(evt);
  container.insertBefore(item, container.firstChild);
  while (container.children.length > MAX_TICKERS) {
    container.removeChild(container.lastChild);
  }
}

function formatEvent(evt) {
  const factionColor = { EMBER: '#ff5533', TIDE: '#33bbff', VERDANT: '#55ee88' };
  const fc = factionColor[evt.faction] || '#aaa';
  switch (evt.type) {
    case 'CAPTURE':
      return `<span class="highlight" style="color:${fc}">${esc(evt.faction)}</span> captured hex (${evt.q},${evt.r}) from <span class="highlight">${esc(evt.fromFaction||'?')}</span>`;
    case 'RAID_START':
      return `<span class="highlight" style="color:${fc}">${esc(evt.player)}</span> launches raid on (${evt.targetQ},${evt.targetR})`;
    case 'RAID_FAIL':
      return `Raid by <span class="highlight" style="color:${fc}">${esc(evt.faction)}</span> repelled at (${evt.targetQ},${evt.targetR})`;
    case 'MARKET_FILL':
      return `Market fill: <span class="highlight">${esc(evt.taker)}</span> ${evt.qty} ${esc(evt.pair?.split('_')[0]||'')} @ ${evt.price?.toFixed(2)} FLUX`;
    case 'BUILD_COMPLETE':
      return `<span class="highlight" style="color:${fc}">${esc(evt.player)}</span> built ${esc(evt.buildingType)} at (${evt.q},${evt.r})`;
    case 'PLAYER_JOIN':
      return `<span class="highlight" style="color:${fc}">${esc(evt.player)}</span> joined as ${esc(evt.faction)}`;
    case 'SEASON_WIN':
      return `🏆 <span class="highlight" style="color:${fc}">${esc(evt.faction)}</span> wins the season!`;
    default:
      return `Event: ${esc(evt.type)}`;
  }
}

// ---- Notifications ----
export function showNotification(message, type = 'ember', duration = 4000) {
  const container = document.getElementById('notifications');
  if (!container) return;
  const el = document.createElement('div');
  el.className = `notification ${type}`;
  el.textContent = message;
  container.appendChild(el);
  SFX.notify();
  setTimeout(() => {
    el.style.transition = 'opacity 0.4s';
    el.style.opacity = '0';
    setTimeout(() => el.remove(), 400);
  }, duration);
}

// ---- Offline report ----
export function showOfflineReport(offline) {
  if (!offline) return;
  const modal = document.getElementById('offline-report');
  const summary = document.getElementById('offline-summary');
  if (!modal || !summary) return;

  const items = [];
  if (offline.hexesLost?.length) items.push(`Lost ${offline.hexesLost.length} hex(es) while offline`);
  if (offline.hexesGained?.length) items.push(`Gained ${offline.hexesGained.length} hex(es) via raid`);
  if (offline.marketFills?.length) items.push(`${offline.marketFills.length} market order(s) filled`);
  if (offline.resourcesEarned) {
    const earned = Object.entries(offline.resourcesEarned)
      .filter(([, v]) => v > 0)
      .map(([r, v]) => `+${v} ${r}`)
      .join(', ');
    if (earned) items.push(`Resources earned: ${esc(earned)}`);
  }

  if (items.length === 0) return;

  summary.innerHTML = items.map(i => `<div class="offline-item">${esc(i)}</div>`).join('');
  modal.classList.remove('hidden');
  SFX.notify();
}

// ---- Pings ----
export function renderPings(pings) {
  // Rendered on-map in renderer as world-space icons — handled via effects
  // For now, show as ticker events
  if (!pings?.length) return;
  for (const p of pings) {
    if (p.faction === gs.player?.faction) {
      addTickerEvent({ type: 'PING', player: p.playerName, q: p.q, r: p.r, faction: p.faction });
    }
  }
}
