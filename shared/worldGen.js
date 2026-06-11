import {
  TERRAIN, FACTION, FACTION_HOME, FACTION_HOME_RADIUS,
  WORLD_RADIUS, TERRAIN_RESOURCE,
} from './constants.js';
import { allHexesInDisc, hexDistance, hexKey, mulberry32 } from './hexGrid.js';

function noise(rng, q, r) {
  // Multi-octave hash noise
  let v = 0;
  let amp = 1, freq = 1, max = 0;
  for (let oct = 0; oct < 4; oct++) {
    const fq = q * freq * 0.15;
    const fr = r * freq * 0.15;
    const xi = Math.floor(fq), yi = Math.floor(fr);
    const xf = fq - xi, yf = fr - yi;
    const h00 = hashNorm(xi, yi, rng);
    const h10 = hashNorm(xi + 1, yi, rng);
    const h01 = hashNorm(xi, yi + 1, rng);
    const h11 = hashNorm(xi + 1, yi + 1, rng);
    const u = smooth(xf), w = smooth(yf);
    v += amp * (h00 * (1 - u) * (1 - w) + h10 * u * (1 - w) + h01 * (1 - u) * w + h11 * u * w);
    max += amp;
    amp *= 0.5;
    freq *= 2;
  }
  return v / max;
}

function hashNorm(xi, yi, rng) {
  const n = ((xi * 1619 + yi * 31337) ^ 0x45678) >>> 0;
  const saved = rng._state;
  // Stateless hash without disturbing rng
  let h = (n ^ (n >>> 16)) >>> 0;
  h = Math.imul(h, 0x45d9f3b) >>> 0;
  h ^= h >>> 16;
  return (h >>> 0) / 0xffffffff;
}

function smooth(t) {
  return t * t * (3 - 2 * t);
}

function terrainFromNoise(n, dist, radius, rng, isHome, q = 0, r = 0) {
  if (isHome) {
    // Home regions: safe buildable terrain
    if (n > 0.7) return TERRAIN.ORE_RIDGES;
    if (n > 0.5) return TERRAIN.HILLS;
    return TERRAIN.PLAINS;
  }

  // Edge zones: slightly more impassable
  const edgeFactor = dist / radius;

  if (edgeFactor > 0.92 && n < 0.4) return TERRAIN.IMPASSABLE;
  if (n < 0.10) return TERRAIN.IMPASSABLE;

  if (n < 0.22) return TERRAIN.BIOMASS_MARSH;
  if (n < 0.42) return TERRAIN.PLAINS;
  if (n < 0.60) return TERRAIN.HILLS;
  if (n < 0.74) return TERRAIN.ORE_RIDGES;
  if (n < 0.88) return TERRAIN.CRYSTAL_FIELDS;
  return TERRAIN.PLAINS;
}

export function generateWorld(seed) {
  const rng = mulberry32(seed);
  const hexes = new Map();
  const allHexes = allHexesInDisc(WORLD_RADIUS);

  // Pre-compute home zones
  const homeZones = {};
  for (const [fac, center] of Object.entries(FACTION_HOME)) {
    homeZones[fac] = center;
  }

  function isInHomeZone(q, r) {
    for (const [fac, center] of Object.entries(homeZones)) {
      if (hexDistance(q, r, center.q, center.r) <= FACTION_HOME_RADIUS) {
        return fac;
      }
    }
    return null;
  }

  for (const { q, r } of allHexes) {
    const key = hexKey(q, r);
    const dist = hexDistance(0, 0, q, r);

    // Center = obelisk
    if (q === 0 && r === 0) {
      hexes.set(key, {
        q, r,
        terrain: TERRAIN.OBELISK,
        resource: null,
        faction: null,
        owner: null,
        contested: false,
        hp: 0,
        heightVariance: 0.3,
      });
      continue;
    }

    const homeFaction = isInHomeZone(q, r);
    const n = noise(rng, q, r);
    const terrain = terrainFromNoise(n, dist, WORLD_RADIUS, rng, !!homeFaction, q, r);

    hexes.set(key, {
      q, r,
      terrain,
      resource: TERRAIN_RESOURCE[terrain] || null,
      faction: homeFaction || null,
      owner: null,
      contested: false,
      hp: 0,
      heightVariance: (rng() - 0.5) * 0.2,
    });
  }

  return hexes;
}
