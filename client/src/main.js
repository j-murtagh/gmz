import { connect, bus, send, sendIntent } from './ws.js';
import { gs, applySnapshot, applyDiff, onChange } from './gameState.js';
import { Renderer } from './renderer.js';
import {
  updateTopBar, showHexInfo, initBottomSheet, addTickerEvent,
  showNotification, showOfflineReport, renderMarket, renderLeaderboard, renderPings,
} from './ui.js';
import { initAudio, setMute, isMuted, unlockAudio } from './audio.js';
import { SFX } from './audio.js';
import { claimRipple, arcProjectile, hexPulse, floatText } from './effects.js';
import { hexToWorld } from '@shared/hexGrid.js';

// ---- Screen management ----
function showScreen(id) {
  document.querySelectorAll('.screen').forEach(s => s.classList.remove('active'));
  document.getElementById(id)?.classList.add('active');
}

function setStatus(msg) {
  const el = document.getElementById('connect-status');
  if (el) el.textContent = msg;
}

// ---- Landing / registration ----
let renderer = null;
let gameStarted = false;

function initLanding() {
  const form = document.getElementById('join-form');
  if (!form) return;

  // Restore saved session
  const savedToken = localStorage.getItem('hexfall_token');
  const savedFaction = localStorage.getItem('hexfall_faction');
  const savedName = localStorage.getItem('hexfall_name');

  if (savedToken) {
    // Auto-reconnect
    showScreen('connecting');
    setStatus('Reconnecting...');
    startGame(savedToken, null, null);
    return;
  }

  // Pre-select first faction
  const firstFaction = form.querySelector('input[name="faction"]');
  if (firstFaction && !form.querySelector('input[name="faction"]:checked')) {
    firstFaction.checked = true;
  }

  form.addEventListener('submit', e => {
    e.preventDefault();
    const name = document.getElementById('player-name')?.value?.trim();
    const faction = form.querySelector('input[name="faction"]:checked')?.value;
    const errorEl = document.getElementById('join-error');

    if (!name || name.length < 2) {
      if (errorEl) { errorEl.textContent = 'Name must be 2-20 characters'; errorEl.classList.remove('hidden'); }
      return;
    }
    if (!faction) {
      if (errorEl) { errorEl.textContent = 'Please select a faction'; errorEl.classList.remove('hidden'); }
      return;
    }

    if (errorEl) errorEl.classList.add('hidden');
    showScreen('connecting');
    setStatus('Connecting to server...');
    startGame(null, name, faction);
  });
}

function startGame(token, name, faction) {
  const wsUrl = getWsUrl();
  connect(wsUrl);

  bus.on('connected', () => {
    setStatus('Authenticating...');
    if (token) {
      send({ type: 'AUTH', token });
    } else {
      send({ type: 'REGISTER', name, faction });
    }
  });

  bus.on('disconnected', () => {
    if (gameStarted) {
      setStatus('Server offline – reconnecting...');
      showNotification('Disconnected. Reconnecting...', 'ember', 3000);
    } else {
      setStatus('Connection lost. Retrying...');
    }
  });

  bus.on('AUTH_OK', (msg) => {
    if (msg.token) {
      localStorage.setItem('hexfall_token', msg.token);
      localStorage.setItem('hexfall_name', msg.player?.name || '');
      localStorage.setItem('hexfall_faction', msg.player?.faction || '');
    }
  });

  bus.on('AUTH_FAIL', () => {
    localStorage.removeItem('hexfall_token');
    localStorage.removeItem('hexfall_name');
    localStorage.removeItem('hexfall_faction');
    showScreen('landing');
    const errorEl = document.getElementById('join-error');
    if (errorEl) { errorEl.textContent = 'Session expired. Please re-register.'; errorEl.classList.remove('hidden'); }
  });

  bus.on('SNAPSHOT', (msg) => {
    applySnapshot(msg);
    if (!gameStarted) {
      gameStarted = true;
      initGameScreen();
    } else {
      // Reconnect: reload world
      renderer?.loadWorld();
      renderer?.refreshBuildings();
    }
    if (msg.offline) showOfflineReport(msg.offline);
    showScreen('game');
  });

  bus.on('TICK_DIFF', (msg) => {
    const prevHexMap = new Map(gs.hexes);
    applyDiff(msg);

    // Play event sounds and effects
    for (const evt of (msg.newEvents || [])) {
      handleEvent(evt, prevHexMap);
    }

    // Update UI
    updateTopBar(gs.player, gs.season);

    // Refresh 3D if buildings changed
    if (msg.buildings) renderer?.refreshBuildings();

    // Re-render selected hex info
    if (renderer?.selectedHex) {
      const { q, r } = renderer.selectedHex;
      const updatedHex = gs.hexes.get(`${q},${r}`);
      if (updatedHex) renderer.selectedHex = updatedHex;
      showHexInfo(renderer?.selectedHex);
    }

    // Update market if tab open
    const marketTab = document.getElementById('tab-market');
    if (marketTab?.classList.contains('active')) renderMarket();
  });

  bus.on('ERROR', (msg) => {
    console.warn('[server error]', msg.code);
  });
}

function handleEvent(evt, prevHexMap) {
  const myId = gs.player?.id;
  const myFaction = gs.player?.faction;

  switch (evt.type) {
    case 'CAPTURE': {
      const { x, z } = hexToWorld(evt.q, evt.r);
      // Play capture or loss sound
      const prevHex = prevHexMap?.get(`${evt.q},${evt.r}`);
      if (prevHex?.owner === myId) {
        SFX.hexLost();
        hexPulse(x, z, 0xff0000);
        showNotification(`⚠ Your hex (${evt.q},${evt.r}) was captured by ${evt.faction}!`, 'ember');
      } else if (evt.faction === myFaction) {
        SFX.capture();
        claimRipple(x, z, evt.faction === 'EMBER' ? 0xff5533 : evt.faction === 'TIDE' ? 0x33bbff : 0x55ee88);
      }
      addTickerEvent(evt);
      if (renderer?.hexGrid) renderer.hexGrid.animateClaim(evt.q, evt.r);
      break;
    }
    case 'CLAIM': {
      const { x, z } = hexToWorld(evt.q, evt.r);
      const color = evt.faction === 'EMBER' ? 0xff5533 : evt.faction === 'TIDE' ? 0x33bbff : 0x55ee88;
      claimRipple(x, z, color);
      if (renderer?.hexGrid) renderer.hexGrid.animateClaim(evt.q, evt.r);
      break;
    }
    case 'BUILD_COMPLETE': {
      const { x, z } = hexToWorld(evt.q, evt.r);
      floatText(evt.buildingType, x, 0.5, z, '#fff');
      if (renderer?.hexGrid) renderer.hexGrid.animateBuild(evt.q, evt.r);
      SFX.build();
      addTickerEvent(evt);
      break;
    }
    case 'RAID_START': {
      SFX.raidStart();
      addTickerEvent(evt);
      break;
    }
    case 'MARKET_FILL': {
      evt.partial ? SFX.marketFillPartial() : SFX.marketFillFull();
      if (evt.takerPlayerId === myId || evt.makerPlayerId === myId) {
        showNotification(`Market fill: ${evt.qty} ${evt.pair?.split('_')[0]} @ ${evt.price?.toFixed(2)} FLUX`, 'gold', 3000);
      }
      addTickerEvent(evt);
      break;
    }
    case 'PLAYER_JOIN':
      addTickerEvent(evt);
      break;
    case 'SEASON_WIN':
      addTickerEvent(evt);
      SFX.capture();
      break;
    case 'EXTRACT': {
      const { x, z } = hexToWorld(evt.q, evt.r);
      const colors = { crystal: '#66aaff', ore: '#cc9966', biomass: '#66dd88', flux: '#ffee44' };
      floatText(`+${evt.amount}`, x, 0.5, z, colors[evt.resource] || '#fff');
      break;
    }
  }
}

// ---- Game screen init ----
function initGameScreen() {
  const canvas = document.getElementById('game-canvas');
  if (!canvas) return;

  renderer = new Renderer(canvas);
  renderer.loadWorld();
  renderer.start();

  // Hex pick handler
  renderer.onPick((hex) => {
    showHexInfo(hex);
  });

  // UI bindings
  initBottomSheet();
  updateTopBar(gs.player, gs.season);

  // Seed ticker with recent events
  for (const evt of gs.recentEvents.slice(-8)) addTickerEvent(evt);

  // Mute button
  const muteBtn = document.getElementById('mute-btn');
  if (muteBtn) {
    muteBtn.textContent = isMuted() ? '🔇' : '🔊';
    muteBtn.addEventListener('click', () => {
      const newMuted = !isMuted();
      setMute(newMuted);
      muteBtn.textContent = newMuted ? '🔇' : '🔊';
    });
  }

  // Leaderboard button
  document.getElementById('leaderboard-btn')?.addEventListener('click', () => {
    document.querySelectorAll('.tab-btn').forEach(b => b.classList.remove('active'));
    document.querySelector('.tab-btn[data-tab="leaderboard"]')?.classList.add('active');
    document.querySelectorAll('.tab-content').forEach(t => t.classList.remove('active'));
    document.getElementById('tab-leaderboard')?.classList.add('active');
    renderLeaderboard();
    if (document.getElementById('bottom-sheet')?.classList.contains('collapsed')) {
      document.getElementById('bottom-sheet')?.classList.replace('collapsed', 'expanded');
    }
  });

  // Window resize
  window.addEventListener('resize', () => renderer?.resize());

  // Listen for state changes
  onChange('hexes_changed', () => {
    if (renderer?.hexGrid?.initialized) {
      // Update all hex colors
      for (const h of gs.hexes.values()) renderer.hexGrid.updateHex(h);
      if (renderer.hexGrid.hexMesh) {
        renderer.hexGrid.hexMesh.instanceColor.needsUpdate = true;
      }
    }
  });

  onChange('pings', (pings) => renderPings(pings));

  // Unlock audio on first interaction
  canvas.addEventListener('click', unlockAudio, { once: true });

  // Periodic leaderboard refresh
  setInterval(() => {
    const lb = document.getElementById('tab-leaderboard');
    if (lb?.classList.contains('active')) renderLeaderboard();
  }, 5000);
}

function getWsUrl() {
  const proto = location.protocol === 'https:' ? 'wss:' : 'ws:';
  const host = location.host;
  // In dev, Vite proxies /ws to the server
  if (location.port === '3000') return `${proto}//${location.hostname}:8080`;
  return `${proto}//${host}`;
}

// ---- Init ----
initAudio();
initLanding();
