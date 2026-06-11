import { HEX_SIZE } from './constants.js';

// Axial coordinates: q (column), r (row)
// Cube: x=q, y=-q-r, z=r

export const HEX_DIRECTIONS = [
  [1, 0], [1, -1], [0, -1],
  [-1, 0], [-1, 1], [0, 1],
];

export function hexKey(q, r) {
  return `${q},${r}`;
}

export function hexFromKey(key) {
  const [q, r] = key.split(',').map(Number);
  return { q, r };
}

export function hexDistance(q1, r1, q2, r2) {
  return (Math.abs(q1 - q2) + Math.abs(q1 + r1 - q2 - r2) + Math.abs(r1 - r2)) / 2;
}

export function hexNeighbors(q, r) {
  return HEX_DIRECTIONS.map(([dq, dr]) => ({ q: q + dq, r: r + dr }));
}

export function hexInDisc(q, r, radius) {
  return hexDistance(0, 0, q, r) <= radius;
}

export function hexesInRadius(cq, cr, radius) {
  const out = [];
  for (let dq = -radius; dq <= radius; dq++) {
    for (let dr = Math.max(-radius, -dq - radius); dr <= Math.min(radius, -dq + radius); dr++) {
      out.push({ q: cq + dq, r: cr + dr });
    }
  }
  return out;
}

export function allHexesInDisc(radius) {
  return hexesInRadius(0, 0, radius);
}

// Flat-top hex: x = size*1.5*q, z = size*sqrt3*(r + q/2)
const SQRT3 = Math.sqrt(3);

export function hexToWorld(q, r, size = HEX_SIZE) {
  return {
    x: size * 1.5 * q,
    z: size * SQRT3 * (r + q / 2),
  };
}

// Returns the axial hex at a given world (x, z)
export function worldToHex(x, z, size = HEX_SIZE) {
  const q = (2 / 3) * x / size;
  const r = (-1 / 3) * x / size + (SQRT3 / 3) * z / size;
  return axialRound(q, r);
}

function axialRound(q, r) {
  const s = -q - r;
  let rq = Math.round(q);
  let rr = Math.round(r);
  let rs = Math.round(s);
  const dq = Math.abs(rq - q);
  const dr = Math.abs(rr - r);
  const ds = Math.abs(rs - s);
  if (dq > dr && dq > ds) rq = -rr - rs;
  else if (dr > ds) rr = -rq - rs;
  return { q: rq, r: rr };
}

export function hexRing(cq, cr, radius) {
  if (radius === 0) return [{ q: cq, r: cr }];
  const results = [];
  let q = cq + HEX_DIRECTIONS[4][0] * radius;
  let r = cr + HEX_DIRECTIONS[4][1] * radius;
  for (let i = 0; i < 6; i++) {
    for (let j = 0; j < radius; j++) {
      results.push({ q, r });
      q += HEX_DIRECTIONS[i][0];
      r += HEX_DIRECTIONS[i][1];
    }
  }
  return results;
}

export function hexLineDraw(q1, r1, q2, r2) {
  const N = hexDistance(q1, r1, q2, r2);
  if (N === 0) return [{ q: q1, r: r1 }];
  const results = [];
  for (let i = 0; i <= N; i++) {
    const t = i / N;
    const fq = q1 + (q2 - q1) * t;
    const fr = r1 + (r2 - r1) * t;
    const { q, r } = axialRound(fq, fr);
    results.push({ q, r });
  }
  return results;
}

// Deterministic PRNG (mulberry32)
export function mulberry32(seed) {
  let s = seed >>> 0;
  return function () {
    s += 0x6D2B79F5;
    let t = Math.imul(s ^ (s >>> 15), s | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
