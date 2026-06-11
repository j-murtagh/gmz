import * as THREE from 'three';
import { FACTION_COLOR_HEX, TERRAIN } from '@shared/constants.js';
import { hexToWorld } from '@shared/hexGrid.js';
import { gs } from './gameState.js';
import { tween, Easing } from './tween.js';

const TERRAIN_COLOR = {
  plains:        0x8a8870,
  hills:         0x7a7060,
  crystal_fields:0x6080a0,
  ore_ridges:    0x706050,
  biomass_marsh: 0x4a6040,
  impassable:    0x2a2830,
  obelisk:       0xffd700,
};

const TERRAIN_HEIGHT = {
  plains:         0.25,
  hills:          0.45,
  crystal_fields: 0.35,
  ore_ridges:     0.40,
  biomass_marsh:  0.20,
  impassable:     0.60,
  obelisk:        0.55,
};

const HEX_RADIUS = 0.95;
const FACTION_COLORS = {
  EMBER:   new THREE.Color(FACTION_COLOR_HEX.EMBER),
  TIDE:    new THREE.Color(FACTION_COLOR_HEX.TIDE),
  VERDANT: new THREE.Color(FACTION_COLOR_HEX.VERDANT),
};

export class HexGrid3D {
  constructor(scene) {
    this.scene = scene;
    this.hexMesh = null;
    this.borderMesh = null;
    this.obeliskMesh = null;
    this.hexIndex = new Map(); // hexKey -> instanceIndex
    this.hexKeys = [];         // instanceIndex -> hexKey
    this.instanceCount = 0;
    this.scaleOffsets = [];    // per-instance Y scale animation
    this.initialized = false;
  }

  buildFromSnapshot(hexes) {
    this.dispose();

    const hexArr = [...hexes.values()].filter(h => h.terrain !== TERRAIN.IMPASSABLE);
    const passable = hexArr;
    const impassable = [...hexes.values()].filter(h => h.terrain === TERRAIN.IMPASSABLE);
    const allHexes = [...passable, ...impassable];
    this.instanceCount = allHexes.length;

    // Hex prism geometry (flat-top, 6 sides)
    const hexGeo = new THREE.CylinderGeometry(HEX_RADIUS, HEX_RADIUS, 1, 6, 1, false);
    hexGeo.rotateY(Math.PI / 6); // flat-top

    const mat = new THREE.MeshStandardMaterial({
      flatShading: true,
      roughness: 0.85,
      metalness: 0.05,
      vertexColors: true,
    });

    this.hexMesh = new THREE.InstancedMesh(hexGeo, mat, this.instanceCount);
    this.hexMesh.castShadow = true;
    this.hexMesh.receiveShadow = true;
    this.hexMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);

    const dummy = new THREE.Object3D();
    this.scaleOffsets = new Array(this.instanceCount).fill(0);

    for (let i = 0; i < allHexes.length; i++) {
      const h = allHexes[i];
      const key = `${h.q},${h.r}`;
      this.hexIndex.set(key, i);
      this.hexKeys[i] = key;

      const { x, z } = hexToWorld(h.q, h.r);
      const height = (TERRAIN_HEIGHT[h.terrain] || 0.25) + (h.heightVariance || 0);
      dummy.position.set(x, height / 2, z);
      dummy.scale.set(1, height, 1);
      dummy.rotation.y = (h.heightVariance || 0) * 0.3;
      dummy.updateMatrix();
      this.hexMesh.setMatrixAt(i, dummy.matrix);

      // Color
      this.setHexColor(i, h);
    }

    this.hexMesh.instanceMatrix.needsUpdate = true;
    this.hexMesh.instanceColor.needsUpdate = true;
    this.scene.add(this.hexMesh);

    // Border glow mesh (for faction ownership)
    this.buildBorderMesh(hexes);

    // Obelisk marker
    this.buildObelisk();

    this.initialized = true;
  }

  setHexColor(i, hex) {
    let color;
    if (hex.terrain === TERRAIN.OBELISK) {
      color = new THREE.Color(0xffd700);
    } else if (hex.owner) {
      const factionColor = FACTION_COLORS[hex.faction];
      if (factionColor) {
        const base = new THREE.Color(TERRAIN_COLOR[hex.terrain] || 0x888888);
        color = base.clone().lerp(factionColor, 0.35);
      } else {
        color = new THREE.Color(TERRAIN_COLOR[hex.terrain] || 0x888888);
      }
    } else if (hex.faction) {
      const factionColor = FACTION_COLORS[hex.faction];
      if (factionColor) {
        const base = new THREE.Color(TERRAIN_COLOR[hex.terrain] || 0x888888);
        color = base.clone().lerp(factionColor, 0.15);
      } else {
        color = new THREE.Color(TERRAIN_COLOR[hex.terrain] || 0x888888);
      }
    } else {
      color = new THREE.Color(TERRAIN_COLOR[hex.terrain] || 0x888888);
    }
    this.hexMesh.setColorAt(i, color);
  }

  updateHex(hex) {
    if (!this.hexMesh) return;
    const key = `${hex.q},${hex.r}`;
    const i = this.hexIndex.get(key);
    if (i === undefined) return;
    this.setHexColor(i, hex);
    this.hexMesh.instanceColor.needsUpdate = true;
  }

  animateClaim(q, r) {
    const key = `${q},${r}`;
    const i = this.hexIndex.get(key);
    if (i === undefined || !this.hexMesh) return;

    const dummy = new THREE.Object3D();
    this.hexMesh.getMatrixAt(i, dummy.matrix);
    dummy.matrix.decompose(dummy.position, dummy.quaternion, dummy.scale);
    const origScaleY = dummy.scale.y;

    tween(0, 1, 500, (t) => {
      this.hexMesh.getMatrixAt(i, dummy.matrix);
      dummy.matrix.decompose(dummy.position, dummy.quaternion, dummy.scale);
      dummy.scale.y = origScaleY * (1 + Math.sin(t * Math.PI) * 0.3);
      dummy.updateMatrix();
      this.hexMesh.setMatrixAt(i, dummy.matrix);
      this.hexMesh.instanceMatrix.needsUpdate = true;
    }, Easing.bounce);
  }

  animateBuild(q, r) {
    const key = `${q},${r}`;
    const i = this.hexIndex.get(key);
    if (i === undefined || !this.hexMesh) return;

    const dummy = new THREE.Object3D();
    this.hexMesh.getMatrixAt(i, dummy.matrix);
    dummy.matrix.decompose(dummy.position, dummy.quaternion, dummy.scale);
    const origScaleY = dummy.scale.y;

    // Scale up from 0
    tween(0, 1, 600, (t) => {
      this.hexMesh.getMatrixAt(i, dummy.matrix);
      dummy.matrix.decompose(dummy.position, dummy.quaternion, dummy.scale);
      dummy.scale.y = origScaleY * (1 + Math.sin(t * Math.PI) * 0.5);
      dummy.updateMatrix();
      this.hexMesh.setMatrixAt(i, dummy.matrix);
      this.hexMesh.instanceMatrix.needsUpdate = true;
    }, Easing.bounce);
  }

  buildBorderMesh(hexes) {
    // A thin ring around owned hexes showing faction color
    if (this.borderMesh) { this.scene.remove(this.borderMesh); this.borderMesh.dispose?.(); }
    // Implemented as a separate ring geometry per owned hex using merge — skip for now
    // (handled via vertex colors blend in main hex)
  }

  buildObelisk() {
    const { x, z } = hexToWorld(0, 0);
    const obeliskGeo = new THREE.CylinderGeometry(0.1, 0.4, 3, 4);
    const obeliskMat = new THREE.MeshStandardMaterial({ color: 0xffd700, emissive: 0xffaa00, emissiveIntensity: 0.4 });
    this.obeliskMesh = new THREE.Mesh(obeliskGeo, obeliskMat);
    this.obeliskMesh.position.set(x, 2, z);
    this.obeliskMesh.castShadow = true;
    this.scene.add(this.obeliskMesh);
  }

  // Call every frame to animate obelisk pulsing + extractor bob
  updateFrame(tick, time) {
    if (this.obeliskMesh) {
      this.obeliskMesh.rotation.y = time * 0.5;
      this.obeliskMesh.position.y = 2 + Math.sin(time * 1.5) * 0.1;
    }
  }

  getHexAtIndex(i) {
    const key = this.hexKeys[i];
    if (!key) return null;
    const [q, r] = key.split(',').map(Number);
    return gs.hexes.get(key);
  }

  // Highlight a selected hex
  highlightHex(q, r, prevQ, prevR) {
    if (prevQ !== undefined && prevR !== undefined) {
      const prevKey = `${prevQ},${prevR}`;
      const prevHex = gs.hexes.get(prevKey);
      if (prevHex) this.updateHex(prevHex);
    }
    if (q === null) return;
    const key = `${q},${r}`;
    const i = this.hexIndex.get(key);
    if (i === undefined || !this.hexMesh) return;
    const brightColor = new THREE.Color(0xffffff);
    const hex = gs.hexes.get(key);
    if (hex) {
      const base = new THREE.Color(TERRAIN_COLOR[hex.terrain] || 0x888888);
      this.hexMesh.setColorAt(i, base.lerp(brightColor, 0.4));
      this.hexMesh.instanceColor.needsUpdate = true;
    }
  }

  dispose() {
    if (this.hexMesh) { this.scene.remove(this.hexMesh); this.hexMesh.geometry.dispose(); }
    if (this.obeliskMesh) { this.scene.remove(this.obeliskMesh); }
    this.hexIndex.clear();
    this.hexKeys = [];
    this.initialized = false;
  }
}
