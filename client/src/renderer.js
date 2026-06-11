import * as THREE from 'three';
import { tickTweens } from './tween.js';
import { HexGrid3D } from './hexMesh.js';
import { BuildingLayer } from './buildingMesh.js';
import { initEffects } from './effects.js';
import { HexCamera } from './camera.js';
import { gs } from './gameState.js';
import { hexToWorld } from '@shared/hexGrid.js';

const DAY_CYCLE_S = 300; // 5 min

export class Renderer {
  constructor(canvas) {
    this.canvas = canvas;
    this._initRenderer();
    this._initScene();
    this.hexGrid = new HexGrid3D(this.scene);
    this.buildingLayer = new BuildingLayer(this.scene);
    this.camera = new HexCamera(canvas);
    initEffects(this.scene);
    this.raycaster = new THREE.Raycaster();
    this.mouse = new THREE.Vector2();
    this.selectedHex = null;
    this.pickListeners = [];
    this._bindPick();
    this._running = false;
    this._clock = new THREE.Clock();
    this.totalTime = 0;
  }

  _initRenderer() {
    this.renderer = new THREE.WebGLRenderer({
      canvas: this.canvas,
      antialias: window.devicePixelRatio <= 1,
      powerPreference: 'high-performance',
    });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.renderer.setSize(window.innerWidth, window.innerHeight);
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.1;
  }

  _initScene() {
    this.scene = new THREE.Scene();
    this.scene.fog = new THREE.FogExp2(0x1a1a2e, 0.012);

    // Sky sphere
    const skyGeo = new THREE.SphereGeometry(200, 16, 8);
    const skyMat = new THREE.MeshBasicMaterial({ side: THREE.BackSide });
    this.skyMesh = new THREE.Mesh(skyGeo, skyMat);
    this.scene.add(this.skyMesh);

    // Hemisphere light
    this.hemiLight = new THREE.HemisphereLight(0x8899cc, 0x443322, 0.8);
    this.scene.add(this.hemiLight);

    // Directional light (sun)
    this.sunLight = new THREE.DirectionalLight(0xfff0e0, 1.5);
    this.sunLight.position.set(30, 50, 20);
    this.sunLight.castShadow = true;
    this.sunLight.shadow.mapSize.set(1024, 1024);
    this.sunLight.shadow.camera.near = 1;
    this.sunLight.shadow.camera.far = 200;
    this.sunLight.shadow.camera.left = -60;
    this.sunLight.shadow.camera.right = 60;
    this.sunLight.shadow.camera.top = 60;
    this.sunLight.shadow.camera.bottom = -60;
    this.scene.add(this.sunLight);

    // Ground plane
    const groundGeo = new THREE.PlaneGeometry(200, 200);
    const groundMat = new THREE.MeshStandardMaterial({ color: 0x0d0d14, roughness: 1 });
    const ground = new THREE.Mesh(groundGeo, groundMat);
    ground.rotation.x = -Math.PI / 2;
    ground.position.y = -0.1;
    ground.receiveShadow = true;
    this.scene.add(ground);
  }

  _updateDayNight(time) {
    const t = (time % DAY_CYCLE_S) / DAY_CYCLE_S;
    const angle = t * Math.PI * 2;
    const isDaytime = t < 0.5;
    const phase = isDaytime ? t * 2 : (t - 0.5) * 2;

    // Sun position arc
    this.sunLight.position.set(
      Math.cos(angle) * 50,
      Math.abs(Math.sin(angle)) * 60 + 5,
      Math.sin(angle) * 30
    );

    // Color transitions
    const dayColor = new THREE.Color(0xfff0e0);
    const dawnColor = new THREE.Color(0xff8844);
    const nightColor = new THREE.Color(0x1a1a3a);
    const moonColor = new THREE.Color(0x334466);

    if (t < 0.1 || t > 0.9) {
      // Dawn/dusk
      const p = t < 0.1 ? t / 0.1 : (1 - t) / 0.1;
      this.sunLight.color.lerpColors(nightColor, dawnColor, p);
      this.sunLight.intensity = 0.3 + p * 1.2;
      this.hemiLight.color.lerpColors(nightColor, new THREE.Color(0x8899cc), p);
      this.scene.fog.color.lerpColors(new THREE.Color(0x0a0a1a), new THREE.Color(0x1a1a2e), p);
    } else if (t < 0.5) {
      this.sunLight.color.lerpColors(dawnColor, dayColor, (t - 0.1) / 0.4);
      this.sunLight.intensity = 1.5;
      this.hemiLight.color.set(0x8899cc);
      this.scene.fog.color.set(0x1a1a2e);
    } else if (t < 0.9) {
      const p = (t - 0.5) / 0.4;
      this.sunLight.color.lerpColors(dayColor, dawnColor, p);
      this.sunLight.intensity = 1.5 - p * 1.2;
      this.scene.fog.color.lerpColors(new THREE.Color(0x1a1a2e), new THREE.Color(0x0a0a1a), p);
    } else {
      this.sunLight.color.set(moonColor);
      this.sunLight.intensity = 0.3;
      this.hemiLight.color.set(nightColor);
      this.scene.fog.color.set(0x0a0a1a);
    }

    // Sky gradient
    const skyTop = new THREE.Color().lerpColors(new THREE.Color(0x050510), new THREE.Color(0x112244), Math.min(this.sunLight.intensity / 1.5, 1));
    const skyBottom = new THREE.Color().lerpColors(new THREE.Color(0x0a0a18), new THREE.Color(0x223355), Math.min(this.sunLight.intensity / 1.5, 1));
    if (this.skyMesh) this.skyMesh.material.color = skyTop;
  }

  loadWorld() {
    this.hexGrid.buildFromSnapshot(gs.hexes);
    this.buildingLayer.rebuild(gs.buildings);
  }

  refreshBuildings() {
    this.buildingLayer.rebuild(gs.buildings);
  }

  refreshHex(q, r) {
    const hex = gs.hexes.get(`${q},${r}`);
    if (hex) this.hexGrid.updateHex(hex);
  }

  start() {
    this._running = true;
    document.addEventListener('visibilitychange', () => {
      if (document.hidden) this._running = false;
      else { this._running = true; this._loop(); }
    });
    this._loop();
  }

  stop() { this._running = false; }

  _loop() {
    if (!this._running) return;
    requestAnimationFrame(() => this._loop());

    const dt = Math.min(this._clock.getDelta(), 0.05);
    this.totalTime += dt;

    // Update systems
    tickTweens(performance.now());
    this.camera.update();
    this.hexGrid.updateFrame(gs.tick, this.totalTime);
    this.buildingLayer.updateFrame(this.totalTime);
    this._updateDayNight(this.totalTime);

    this.renderer.render(this.scene, this.camera.camera);
  }

  _bindPick() {
    this.canvas.addEventListener('click', e => {
      const rect = this.canvas.getBoundingClientRect();
      this.mouse.set(
        ((e.clientX - rect.left) / rect.width) * 2 - 1,
        -((e.clientY - rect.top) / rect.height) * 2 + 1
      );
      this.raycaster.setFromCamera(this.mouse, this.camera.camera);

      if (this.hexGrid.hexMesh) {
        const hits = this.raycaster.intersectObject(this.hexGrid.hexMesh);
        if (hits.length > 0) {
          const instanceId = hits[0].instanceId;
          const hex = this.hexGrid.getHexAtIndex(instanceId);
          if (hex) {
            const prev = this.selectedHex;
            this.hexGrid.highlightHex(hex.q, hex.r, prev?.q, prev?.r);
            this.selectedHex = hex;
            for (const fn of this.pickListeners) fn(hex, e);
          }
          return;
        }
      }
      // Click on empty space: deselect
      if (this.selectedHex) {
        this.hexGrid.highlightHex(null, null, this.selectedHex.q, this.selectedHex.r);
        this.selectedHex = null;
        for (const fn of this.pickListeners) fn(null, e);
      }
    });

    // Double-tap to focus
    let lastTap = 0;
    this.canvas.addEventListener('touchend', e => {
      const now = Date.now();
      if (now - lastTap < 300 && this.selectedHex) {
        const { x, z } = hexToWorld(this.selectedHex.q, this.selectedHex.r);
        this.camera.focusOnHex(x, z);
      }
      lastTap = now;
    });
  }

  onPick(fn) { this.pickListeners.push(fn); }

  resize() {
    const w = window.innerWidth, h = window.innerHeight;
    this.renderer.setSize(w, h);
    this.camera.resize(w, h);
  }
}
