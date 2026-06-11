import * as THREE from 'three';
import { BUILDING, FACTION_COLOR_HEX } from '@shared/constants.js';
import { hexToWorld } from '@shared/hexGrid.js';
import { tween, Easing } from './tween.js';

// InstancedMesh per building type for performance

const BUILDING_GEOM = {
  EXTRACTOR: () => new THREE.CylinderGeometry(0.25, 0.3, 0.6, 8),
  WALL: () => {
    const geo = new THREE.BoxGeometry(0.8, 0.4, 0.8);
    return geo;
  },
  DEPOT: () => new THREE.BoxGeometry(0.6, 0.5, 0.6),
};

const BUILDING_COLOR = {
  EXTRACTOR: 0x88aacc,
  WALL: 0x998877,
  DEPOT: 0xaabb88,
};

export class BuildingLayer {
  constructor(scene) {
    this.scene = scene;
    this.meshes = {};  // type -> InstancedMesh
    this.instances = {}; // type -> [{ id, q, r, ownerId }]
    this.buildingIndex = new Map(); // buildingId -> { type, instanceIdx }
  }

  rebuild(buildings) {
    this.dispose();
    const byType = { EXTRACTOR: [], WALL: [], DEPOT: [] };
    for (const b of buildings.values()) {
      if (byType[b.type]) byType[b.type].push(b);
    }

    for (const [type, list] of Object.entries(byType)) {
      if (list.length === 0) continue;
      const geo = BUILDING_GEOM[type]?.();
      if (!geo) continue;
      const mat = new THREE.MeshStandardMaterial({
        color: BUILDING_COLOR[type] || 0xffffff,
        flatShading: true,
        roughness: 0.7,
        metalness: 0.1,
      });
      const mesh = new THREE.InstancedMesh(geo, mat, list.length);
      mesh.castShadow = true;
      mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);

      const dummy = new THREE.Object3D();
      for (let i = 0; i < list.length; i++) {
        const b = list[i];
        const { x, z } = hexToWorld(b.q, b.r);
        const hexHeight = 0.3;
        const yOff = type === 'WALL' ? hexHeight + 0.2 : hexHeight + 0.3;
        dummy.position.set(x, yOff, z);
        dummy.scale.set(b.complete ? 1 : b.buildProgress / b.buildTicks, 1, b.complete ? 1 : b.buildProgress / b.buildTicks);
        dummy.rotation.y = Math.random() * 0.2;
        dummy.updateMatrix();
        mesh.setMatrixAt(i, dummy.matrix);
        this.buildingIndex.set(b.id, { type, idx: i });
      }
      mesh.instanceMatrix.needsUpdate = true;
      this.meshes[type] = mesh;
      this.instances[type] = list;
      this.scene.add(mesh);
    }
  }

  animateBuildComplete(buildingId) {
    const info = this.buildingIndex.get(buildingId);
    if (!info || !this.meshes[info.type]) return;
    const mesh = this.meshes[info.type];
    const dummy = new THREE.Object3D();
    mesh.getMatrixAt(info.idx, dummy.matrix);
    dummy.matrix.decompose(dummy.position, dummy.quaternion, dummy.scale);
    const origScale = dummy.scale.clone();

    tween(0, 1, 500, (t) => {
      mesh.getMatrixAt(info.idx, dummy.matrix);
      dummy.matrix.decompose(dummy.position, dummy.quaternion, dummy.scale);
      const bounce = 1 + Math.sin(t * Math.PI) * 0.5;
      dummy.scale.set(origScale.x * bounce, origScale.y * bounce, origScale.z * bounce);
      dummy.updateMatrix();
      mesh.setMatrixAt(info.idx, dummy.matrix);
      mesh.instanceMatrix.needsUpdate = true;
    }, Easing.bounce);
  }

  updateFrame(time) {
    // Extractor pulse bob
    if (this.meshes.EXTRACTOR && this.instances.EXTRACTOR) {
      const mesh = this.meshes.EXTRACTOR;
      const dummy = new THREE.Object3D();
      let changed = false;
      for (let i = 0; i < this.instances.EXTRACTOR.length; i++) {
        const b = this.instances.EXTRACTOR[i];
        if (!b.complete) continue;
        const { x, z } = hexToWorld(b.q, b.r);
        mesh.getMatrixAt(i, dummy.matrix);
        dummy.matrix.decompose(dummy.position, dummy.quaternion, dummy.scale);
        dummy.position.y = 0.6 + Math.sin(time * 2 + i * 1.3) * 0.08;
        dummy.updateMatrix();
        mesh.setMatrixAt(i, dummy.matrix);
        changed = true;
      }
      if (changed) mesh.instanceMatrix.needsUpdate = true;
    }
  }

  dispose() {
    for (const [, mesh] of Object.entries(this.meshes)) {
      this.scene.remove(mesh);
      mesh.geometry.dispose();
      mesh.material.dispose();
    }
    this.meshes = {};
    this.instances = {};
    this.buildingIndex.clear();
  }
}
