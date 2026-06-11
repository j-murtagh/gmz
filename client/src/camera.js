import * as THREE from 'three';
import { Spring } from './tween.js';

export class HexCamera {
  constructor(canvas) {
    this.canvas = canvas;
    this.camera = new THREE.PerspectiveCamera(50, 1, 0.1, 500);
    this.camera.position.set(0, 40, 30);
    this.camera.lookAt(0, 0, 0);

    this.target = new THREE.Vector3(0, 0, 0);
    this.spherical = new THREE.Spherical().setFromVector3(
      this.camera.position.clone().sub(this.target)
    );

    this.MIN_POLAR = Math.PI * 0.12;
    this.MAX_POLAR = Math.PI * 0.45;
    this.MIN_RADIUS = 8;
    this.MAX_RADIUS = 90;

    this.velTheta = 0;
    this.velPhi = 0;
    this.velRadius = 0;
    this.velPan = new THREE.Vector2();
    this.DAMPING = 0.88;

    this._dragging = false;
    this._lastPos = { x: 0, y: 0 };
    this._pinchDist = 0;
    this._touches = [];

    this.bindEvents();
  }

  bindEvents() {
    const c = this.canvas;
    c.addEventListener('mousedown', e => this._onDown(e.clientX, e.clientY));
    c.addEventListener('mousemove', e => this._onMove(e.clientX, e.clientY));
    c.addEventListener('mouseup', () => this._onUp());
    c.addEventListener('wheel', e => this._onWheel(e), { passive: false });
    c.addEventListener('touchstart', e => this._onTouchStart(e), { passive: false });
    c.addEventListener('touchmove', e => this._onTouchMove(e), { passive: false });
    c.addEventListener('touchend', e => this._onTouchEnd(e));
    c.addEventListener('dblclick', e => this._onDblClick(e));
  }

  _onDown(x, y) {
    this._dragging = true;
    this._lastPos = { x, y };
  }

  _onMove(x, y) {
    if (!this._dragging) return;
    const dx = x - this._lastPos.x;
    const dy = y - this._lastPos.y;
    this._lastPos = { x, y };
    this.velTheta -= dx * 0.005;
    this.velPhi -= dy * 0.005;
  }

  _onUp() { this._dragging = false; }

  _onWheel(e) {
    e.preventDefault();
    this.velRadius += e.deltaY * 0.04;
  }

  _onTouchStart(e) {
    e.preventDefault();
    this._touches = [...e.touches];
    if (e.touches.length === 1) {
      this._dragging = true;
      this._lastPos = { x: e.touches[0].clientX, y: e.touches[0].clientY };
    }
    if (e.touches.length === 2) {
      this._dragging = false;
      this._pinchDist = this._getTouchDist(e);
    }
  }

  _onTouchMove(e) {
    e.preventDefault();
    if (e.touches.length === 1 && this._dragging) {
      const dx = e.touches[0].clientX - this._lastPos.x;
      const dy = e.touches[0].clientY - this._lastPos.y;
      this._lastPos = { x: e.touches[0].clientX, y: e.touches[0].clientY };
      this.velTheta -= dx * 0.005;
      this.velPhi -= dy * 0.005;
    }
    if (e.touches.length === 2) {
      const newDist = this._getTouchDist(e);
      const delta = this._pinchDist - newDist;
      this.velRadius += delta * 0.1;
      this._pinchDist = newDist;
    }
  }

  _onTouchEnd(e) {
    this._touches = [...e.touches];
    if (e.touches.length === 0) this._dragging = false;
  }

  _getTouchDist(e) {
    const dx = e.touches[0].clientX - e.touches[1].clientX;
    const dy = e.touches[0].clientY - e.touches[1].clientY;
    return Math.sqrt(dx*dx + dy*dy);
  }

  _onDblClick(e) {
    // Focus on clicked point in world
    // This is handled externally via focusOnHex
  }

  focusOnHex(x, z, durationMs = 800) {
    // Tween target to hex position
    const startTarget = this.target.clone();
    const endTarget = new THREE.Vector3(x, 0, z);
    const start = performance.now();
    const animate = () => {
      const t = Math.min((performance.now() - start) / durationMs, 1);
      const e = 1 - Math.pow(1 - t, 3);
      this.target.lerpVectors(startTarget, endTarget, e);
      if (t < 1) requestAnimationFrame(animate);
    };
    animate();
  }

  update() {
    // Apply inertia
    this.spherical.theta += this.velTheta;
    this.spherical.phi += this.velPhi;
    this.spherical.radius += this.velRadius;

    // Clamp
    this.spherical.phi = Math.max(this.MIN_POLAR, Math.min(this.MAX_POLAR, this.spherical.phi));
    this.spherical.radius = Math.max(this.MIN_RADIUS, Math.min(this.MAX_RADIUS, this.spherical.radius));
    this.spherical.makeSafe();

    // Dampen
    this.velTheta *= this.DAMPING;
    this.velPhi *= this.DAMPING;
    this.velRadius *= this.DAMPING;

    // Clamp target to world bounds
    const bound = 36;
    this.target.x = Math.max(-bound, Math.min(bound, this.target.x));
    this.target.z = Math.max(-bound, Math.min(bound, this.target.z));
    this.target.y = 0;

    // Reposition camera
    const pos = new THREE.Vector3().setFromSpherical(this.spherical);
    this.camera.position.copy(this.target).add(pos);
    this.camera.lookAt(this.target);
  }

  resize(w, h) {
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
  }
}
