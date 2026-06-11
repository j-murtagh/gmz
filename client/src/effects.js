import * as THREE from 'three';
import { tween, Easing } from './tween.js';

let scene = null;
const activeEffects = [];

export function initEffects(_scene) {
  scene = _scene;
}

// ---- Floating text sprite (+N resource) ----
export function floatText(text, worldX, worldY, worldZ, color = '#ffffff') {
  if (!scene) return;
  const canvas = document.createElement('canvas');
  canvas.width = 128; canvas.height = 64;
  const ctx = canvas.getContext('2d');
  ctx.font = 'bold 28px Rajdhani, sans-serif';
  ctx.fillStyle = color;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(text, 64, 32);

  const tex = new THREE.CanvasTexture(canvas);
  const mat = new THREE.SpriteMaterial({ map: tex, transparent: true, depthTest: false });
  const sprite = new THREE.Sprite(mat);
  sprite.position.set(worldX, worldY + 0.5, worldZ);
  sprite.scale.set(1.5, 0.75, 1);
  scene.add(sprite);

  const startY = sprite.position.y;
  tween(0, 1, 1200, (t, e) => {
    sprite.position.y = startY + e * 2;
    mat.opacity = t < 0.7 ? 1 : 1 - (t - 0.7) / 0.3;
  }, Easing.easeOut, () => {
    scene.remove(sprite);
    mat.dispose(); tex.dispose();
  });
}

// ---- Build bounce scale animation ----
export function buildBounce(mesh, instanceId, getMatrix, setMatrix) {
  tween(0, 1, 600, (t) => {
    const mat = getMatrix(instanceId);
    const scaleY = 1 + Math.sin(t * Math.PI) * 0.4;
    mat.elements[5] = scaleY;
    setMatrix(instanceId, mat);
  }, Easing.bounce);
}

// ---- Faction ripple on claim ----
export function claimRipple(worldX, worldZ, factionColor, radius = 3) {
  if (!scene) return;
  const geo = new THREE.RingGeometry(0.1, 0.3, 6);
  const mat = new THREE.MeshBasicMaterial({ color: factionColor, transparent: true, side: THREE.DoubleSide });
  const mesh = new THREE.Mesh(geo, mat);
  mesh.rotation.x = -Math.PI / 2;
  mesh.position.set(worldX, 0.1, worldZ);
  scene.add(mesh);

  tween(0, 1, 800, (t) => {
    const s = 1 + t * radius;
    mesh.scale.set(s, s, s);
    mat.opacity = 1 - t;
  }, Easing.easeOut, () => {
    scene.remove(mesh);
    geo.dispose(); mat.dispose();
  });
}

// ---- Arcing projectile (raid) ----
export function arcProjectile(fromX, fromZ, toX, toZ, color = 0xff4422) {
  if (!scene) return;
  const geo = new THREE.SphereGeometry(0.15, 6, 6);
  const mat = new THREE.MeshBasicMaterial({ color });
  const sphere = new THREE.Mesh(geo, mat);
  scene.add(sphere);

  const duration = 600;
  tween(0, 1, duration, (t) => {
    const x = fromX + (toX - fromX) * t;
    const z = fromZ + (toZ - fromZ) * t;
    const y = Math.sin(t * Math.PI) * 3 + 0.5;
    sphere.position.set(x, y, z);
  }, Easing.linear, () => {
    // Impact
    impactBurst(toX, toZ, color);
    scene.remove(sphere);
    geo.dispose(); mat.dispose();
  });

  // Trailing particles
  const intervalId = setInterval(() => {
    if (!scene) { clearInterval(intervalId); return; }
    const pGeo = new THREE.SphereGeometry(0.07, 4, 4);
    const pMat = new THREE.MeshBasicMaterial({ color, transparent: true });
    const p = new THREE.Mesh(pGeo, pMat);
    p.position.copy(sphere.position);
    scene.add(p);
    tween(1, 0, 300, (t) => { pMat.opacity = t; }, Easing.linear, () => {
      scene.remove(p); pGeo.dispose(); pMat.dispose();
    });
  }, 50);
  setTimeout(() => clearInterval(intervalId), duration);
}

// ---- Impact burst particles ----
export function impactBurst(worldX, worldZ, color = 0xff4422) {
  if (!scene) return;
  const count = 8;
  for (let i = 0; i < count; i++) {
    const angle = (i / count) * Math.PI * 2 + Math.random() * 0.5;
    const speed = 0.5 + Math.random() * 1.5;
    const geo = new THREE.SphereGeometry(0.08 + Math.random() * 0.1, 4, 4);
    const mat = new THREE.MeshBasicMaterial({ color, transparent: true });
    const p = new THREE.Mesh(geo, mat);
    p.position.set(worldX, 0.3, worldZ);
    scene.add(p);

    const dx = Math.cos(angle) * speed;
    const dz = Math.sin(angle) * speed;
    tween(0, 1, 500 + Math.random() * 300, (t) => {
      p.position.x = worldX + dx * t;
      p.position.z = worldZ + dz * t;
      p.position.y = 0.3 + Math.sin(t * Math.PI) * 1.5;
      mat.opacity = 1 - t;
    }, Easing.easeOut, () => {
      scene.remove(p); geo.dispose(); mat.dispose();
    });
  }
}

// ---- Hex pulse (notification: hex under attack) ----
export function hexPulse(worldX, worldZ, color = 0xff0000) {
  if (!scene) return;
  let count = 0;
  const interval = setInterval(() => {
    claimRipple(worldX, worldZ, color, 1.5);
    if (++count >= 3) clearInterval(interval);
  }, 300);
}

// ---- Extractor bob (handled in hexMesh via instanced update loop) ----

// ---- Wall crack decal ----
export function wallCrack(worldX, worldY, worldZ) {
  if (!scene) return;
  const canvas = document.createElement('canvas');
  canvas.width = 64; canvas.height = 64;
  const ctx = canvas.getContext('2d');
  ctx.strokeStyle = '#888';
  ctx.lineWidth = 2;
  // Draw cracks
  ctx.beginPath();
  ctx.moveTo(32, 0); ctx.lineTo(20, 32); ctx.lineTo(40, 64);
  ctx.moveTo(32, 0); ctx.lineTo(50, 20); ctx.lineTo(32, 40);
  ctx.stroke();
  const tex = new THREE.CanvasTexture(canvas);
  const mat = new THREE.SpriteMaterial({ map: tex, transparent: true, opacity: 0.7 });
  const sprite = new THREE.Sprite(mat);
  sprite.position.set(worldX, worldY, worldZ);
  sprite.scale.set(0.8, 0.8, 1);
  scene.add(sprite);
  setTimeout(() => {
    scene.remove(sprite);
    mat.dispose(); tex.dispose();
  }, 3000);
}
