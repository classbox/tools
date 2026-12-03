import * as THREE from 'three';
import {
  ASSET_DEFS,
  PLAY_BOUND,
  SOFT_ASSET_CAP,
  mulberry32,
} from './constants.js';
import {
  createAssetInstance,
  buildPowerLines,
  createFenceSegments,
} from './assets.js';

/**
 * Manages placed town/farm assets, OBB spatial collision checking,
 * Pre-built Small Town + Farm Outskirts, New Town procedural layout,
 * Blank Map, Rebuild (exact layout restore), and Undo/Erase.
 */
export class TownManager {
  constructor(scene, terrain) {
    this.scene = scene;
    this.terrain = terrain;

    this.assetGroup = new THREE.Group();
    this.lineGroup = new THREE.Group();
    this.fenceGroup = new THREE.Group();
    scene.add(this.assetGroup);
    scene.add(this.lineGroup);
    scene.add(this.fenceGroup);

    this.assets = [];
    this.powerConnections = [];
    this.fences = [];
    this.fenceConfig = null;
    this.layoutSnapshot = [];
    this.undoStack = [];
    this.seedCounter = 101;
  }

  /**
   * Checks whether placing an asset of `type` at (x, z) with rotation `rotY`
   * fits inside diorama bounds, respects SOFT_ASSET_CAP, and does not overlap existing assets.
   */
  canPlace(type, x, z, rotY, ignoreAsset = null) {
    if (this.assets.length >= SOFT_ASSET_CAP && !ignoreAsset) {
      return { valid: false, reason: 'cap' };
    }
    const def = ASSET_DEFS[type];
    if (!def) return { valid: false, reason: 'invalid' };

    const hw = def.footprint.w * 0.5;
    const hd = def.footprint.d * 0.5;
    const c = Math.abs(Math.cos(rotY));
    const s = Math.abs(Math.sin(rotY));
    const extX = hw * c + hd * s;
    const extZ = hw * s + hd * c;

    if (
      x - extX < -PLAY_BOUND ||
      x + extX > PLAY_BOUND ||
      z - extZ < -PLAY_BOUND ||
      z + extZ > PLAY_BOUND
    ) {
      return { valid: false, reason: 'bounds' };
    }

    const boxA = { x, z, hw: hw + 0.18, hd: hd + 0.18, rotY };
    for (const other of this.assets) {
      if (other === ignoreAsset) continue;
      const boxB = {
        x: other.basePos.x,
        z: other.basePos.z,
        hw: other.footprint.w * 0.5 + 0.18,
        hd: other.footprint.d * 0.5 + 0.18,
        rotY: other.baseRotY,
      };
      if (this._obbOverlap2D(boxA, boxB)) {
        return { valid: false, reason: 'overlap' };
      }
    }

    return { valid: true };
  }

  _obbOverlap2D(a, b) {
    const dx = b.x - a.x;
    const dz = b.z - a.z;

    const axes = [
      [Math.cos(a.rotY), -Math.sin(a.rotY)],
      [Math.sin(a.rotY), Math.cos(a.rotY)],
      [Math.cos(b.rotY), -Math.sin(b.rotY)],
      [Math.sin(b.rotY), Math.cos(b.rotY)],
    ];

    const aU = [Math.cos(a.rotY), -Math.sin(a.rotY)];
    const aV = [Math.sin(a.rotY), Math.cos(a.rotY)];
    const bU = [Math.cos(b.rotY), -Math.sin(b.rotY)];
    const bV = [Math.sin(b.rotY), Math.cos(b.rotY)];

    for (const ax of axes) {
      const dist = Math.abs(dx * ax[0] + dz * ax[1]);
      const rA =
        a.hw * Math.abs(aU[0] * ax[0] + aU[1] * ax[1]) +
        a.hd * Math.abs(aV[0] * ax[0] + aV[1] * ax[1]);
      const rB =
        b.hw * Math.abs(bU[0] * ax[0] + bU[1] * ax[1]) +
        b.hd * Math.abs(bV[0] * ax[0] + bV[1] * ax[1]);
      if (dist >= rA + rB) return false;
    }
    return true;
  }

  _disposeClonedFadeMaterials(obj) {
    if (!obj || !obj.userData._ownsClonedFadeMats || !obj.userData._fadeMaterials) return;
    for (const entry of obj.userData._fadeMaterials) {
      entry.mat.dispose();
    }
    obj.userData._fadeMaterials = null;
    obj.userData._ownsClonedFadeMats = false;
  }

  _clearSceneAssets() {
    this.terrain.resetBushes();
    for (const a of this.assets) {
      if (a.parts.labelObj && a.parts.labelObj.element) {
        a.parts.labelObj.element.remove();
      }
      this._disposeClonedFadeMaterials(a.root);
      this.assetGroup.remove(a.root);
    }
    this.assets = [];
    this.powerConnections = [];
    while (this.lineGroup.children.length > 0) {
      const ch = this.lineGroup.children.pop();
      if (ch.geometry) ch.geometry.dispose();
    }
    while (this.fenceGroup.children.length > 0) {
      const ch = this.fenceGroup.children.pop();
      this._disposeClonedFadeMaterials(ch);
      ch.traverse((c) => {
        if (c.geometry) c.geometry.dispose();
      });
    }
    this.fences = [];
  }

  _spawnItem(item) {
    const inst = createAssetInstance(item.type, item.variant || 0);
    const y = this.terrain.getTerrainHeight(item.x, item.z);
    inst.basePos.set(item.x, y, item.z);
    inst.baseRotY = item.rotY || 0;
    inst.root.position.copy(inst.basePos);
    inst.root.rotation.set(0, inst.baseRotY, 0);
    inst.root.userData.assetId = inst.id;
    this.assetGroup.add(inst.root);
    this.assets.push(inst);
    return inst;
  }

  _refreshPowerLines() {
    this.powerConnections = buildPowerLines(this.assets, this.lineGroup);
  }

  _snapshotCurrentLayout() {
    this.layoutSnapshot = this.assets.map((a) => ({
      type: a.type,
      x: a.basePos.x,
      z: a.basePos.z,
      rotY: a.baseRotY,
      variant: a.variant,
    }));
  }

  /**
   * Places a user-chosen asset and records it in both layoutSnapshot and undoStack.
   */
  placeAsset(type, x, z, rotY = 0, variant = null) {
    const check = this.canPlace(type, x, z, rotY);
    if (!check.valid) return null;

    const def = ASSET_DEFS[type];
    const v = variant !== null ? variant : Math.floor(Math.random() * def.variants);
    const item = { type, x, z, rotY, variant: v };
    const inst = this._spawnItem(item);
    this.undoStack.push({ action: 'place', assetId: inst.id, item });
    this._snapshotCurrentLayout();
    if (type === 'power_pole') this._refreshPowerLines();
    return inst;
  }

  eraseAsset(asset) {
    const idx = this.assets.indexOf(asset);
    if (idx === -1) return false;

    if (asset.parts.labelObj && asset.parts.labelObj.element) {
      asset.parts.labelObj.element.remove();
    }
    this.assetGroup.remove(asset.root);
    this.assets.splice(idx, 1);

    const item = {
      type: asset.type,
      x: asset.basePos.x,
      z: asset.basePos.z,
      rotY: asset.baseRotY,
      variant: asset.variant,
    };
    this.undoStack.push({ action: 'erase', item });
    this._snapshotCurrentLayout();
    if (asset.type === 'power_pole') this._refreshPowerLines();
    return true;
  }

  undo() {
    const entry = this.undoStack.pop();
    if (!entry) return false;
    if (entry.action === 'place') {
      const target = this.assets.find((a) => a.id === entry.assetId);
      if (target) {
        if (target.parts.labelObj && target.parts.labelObj.element) {
          target.parts.labelObj.element.remove();
        }
        this.assetGroup.remove(target.root);
        this.assets = this.assets.filter((a) => a !== target);
        this._snapshotCurrentLayout();
        if (target.type === 'power_pole') this._refreshPowerLines();
        return true;
      }
    } else if (entry.action === 'erase') {
      const check = this.canPlace(entry.item.type, entry.item.x, entry.item.z, entry.item.rotY);
      if (check.valid) {
        this._spawnItem(entry.item);
        this._snapshotCurrentLayout();
        if (entry.item.type === 'power_pole') this._refreshPowerLines();
        return true;
      }
    }
    return false;
  }

  raycastAsset(raycaster) {
    const hits = raycaster.intersectObjects(this.assetGroup.children, true);
    if (!hits.length) return null;
    let obj = hits[0].object;
    while (obj && !obj.userData.assetId) {
      obj = obj.parent;
    }
    if (!obj) return null;
    return this.assets.find((a) => a.id === obj.userData.assetId) || null;
  }

  /**
   * Rebuilds the exact saved layoutSnapshot (repairs all damage & resets scour)
   * so students can compare EF1 vs EF5 on the exact same town.
   */
  rebuild() {
    const saved = [...this.layoutSnapshot];
    this._clearSceneAssets();
    this.terrain.clearScour();

    for (const item of saved) {
      this._spawnItem(item);
    }
    this._refreshPowerLines();
    if (this.fenceConfig) {
      const f = this.fenceConfig;
      this.fences = createFenceSegments(
        f.cx,
        f.cz,
        f.hw,
        f.hd,
        (x, z) => this.terrain.getTerrainHeight(x, z),
        this.fenceGroup
      );
    }
  }

  loadBlankMap() {
    this._clearSceneAssets();
    this.terrain.clearScour();
    this.fenceConfig = null;
    this.layoutSnapshot = [];
    this.undoStack = [];
  }

  /**
   * Curated Pre-built Small Town + Farm Outskirts:
   * - Main street & cross-road residential yards
   * - Mobile home corner, reinforced Storm Shelter
   * - Power line run along Main Street
   * - Tree-lined northern/western edge
   * - Fenced SE farm pasture & barn corner with cows & hay bales
   */
  loadPresetTown() {
    this._clearSceneAssets();
    this.terrain.clearScour();
    this.undoStack = [];

    const items = [
      // Residential houses north of Main Street
      { type: 'house', x: -24, z: -9.5, rotY: 0, variant: 0 },
      { type: 'house', x: -13, z: -9.5, rotY: 0, variant: 1 },
      { type: 'house', x: 7,   z: -9.5, rotY: 0, variant: 2 },
      { type: 'house', x: 18,  z: -9.5, rotY: 0, variant: 3 },
      { type: 'house', x: 29,  z: -9.5, rotY: 0, variant: 0 },

      // Residential houses & mobile homes south-west of Main Street
      { type: 'house',       x: -24, z: 9.5, rotY: Math.PI, variant: 1 },
      { type: 'house',       x: -13, z: 9.5, rotY: Math.PI, variant: 2 },
      { type: 'mobile_home', x: -25, z: 20,  rotY: 0,       variant: 0 },
      { type: 'mobile_home', x: -15, z: 20,  rotY: 0.08,    variant: 1 },

      // Town Storm Shelter (central yard near cross-road)
      { type: 'storm_shelter', x: 3.5, z: 8.5, rotY: 0, variant: 0 },

      // Vehicles on roads & driveways
      { type: 'car',        x: -18, z: -1.6, rotY: 0,           variant: 0 },
      { type: 'car',        x: 11,  z: 1.6,  rotY: Math.PI,     variant: 1 },
      { type: 'car',        x: -10, z: -5.8, rotY: Math.PI / 2, variant: 2 },
      { type: 'school_bus', x: -1.6, z: -14, rotY: -Math.PI / 2, variant: 0 },
      { type: 'truck',      x: 24,  z: -1.6, rotY: Math.PI,     variant: 0 },

      // Power line run along north edge of Main Street
      { type: 'power_pole', x: -34, z: -4.4, rotY: 0, variant: 0 },
      { type: 'power_pole', x: -16, z: -4.4, rotY: 0, variant: 0 },
      { type: 'power_pole', x: 2,   z: -4.4, rotY: 0, variant: 0 },
      { type: 'power_pole', x: 20,  z: -4.4, rotY: 0, variant: 0 },
      { type: 'power_pole', x: 38,  z: -4.4, rotY: 0, variant: 0 },

      // Fenced SE Farm Pasture + Barn corner
      { type: 'barn',     x: 24, z: 14.5, rotY: Math.PI, variant: 0 },
      { type: 'cow',      x: 16, z: 24,   rotY: 0.5,     variant: 0 },
      { type: 'cow',      x: 22, z: 27,   rotY: -0.9,    variant: 1 },
      { type: 'cow',      x: 29, z: 23,   rotY: 2.3,     variant: 0 },
      { type: 'cow',      x: 19, z: 32,   rotY: 0.2,     variant: 1 },
      { type: 'hay_bale', x: 14, z: 16,   rotY: 0.2,     variant: 0 },
      { type: 'hay_bale', x: 15.8, z: 17.5, rotY: 0.9,   variant: 0 },
      { type: 'hay_bale', x: 31, z: 17,   rotY: -0.4,    variant: 0 },
      { type: 'hay_bale', x: 32.5, z: 29, rotY: 0.5,     variant: 0 },

      // Tree-lined northern & western edges + yard trees
      { type: 'oak_tree',  x: -36, z: -18, rotY: 0.4, variant: 0 },
      { type: 'pine_tree', x: -31, z: -24, rotY: 0.1, variant: 0 },
      { type: 'oak_tree',  x: -22, z: -24, rotY: 1.2, variant: 1 },
      { type: 'pine_tree', x: -14, z: -27, rotY: 0.8, variant: 1 },
      { type: 'oak_tree',  x: 11,  z: -24, rotY: 2.0, variant: 2 },
      { type: 'pine_tree', x: 20,  z: -26, rotY: 0.3, variant: 2 },
      { type: 'oak_tree',  x: 31,  z: -24, rotY: 1.5, variant: 0 },
      { type: 'pine_tree', x: 38,  z: -19, rotY: 2.4, variant: 0 },
      { type: 'oak_tree',  x: -37, z: 10,  rotY: 0.7, variant: 1 },
      { type: 'pine_tree', x: -36, z: 22,  rotY: 1.9, variant: 1 },
      { type: 'oak_tree',  x: -31, z: 31,  rotY: 2.6, variant: 2 },
      { type: 'pine_tree', x: -18, z: 33,  rotY: 0.5, variant: 2 },
    ];

    for (const item of items) {
      if (this.canPlace(item.type, item.x, item.z, item.rotY).valid) {
        this._spawnItem(item);
      }
    }

    this.fenceConfig = { cx: 23, cz: 25.5, hw: 13.5, hd: 11.5 };
    this.fences = createFenceSegments(
      this.fenceConfig.cx,
      this.fenceConfig.cz,
      this.fenceConfig.hw,
      this.fenceConfig.hd,
      (x, z) => this.terrain.getTerrainHeight(x, z),
      this.fenceGroup
    );

    this._refreshPowerLines();
    this._snapshotCurrentLayout();
  }

  /**
   * Generates a fresh procedural town + farm layout with zero overlaps.
   */
  generateNewTown() {
    this._clearSceneAssets();
    this.terrain.clearScour();
    this.undoStack = [];

    const rng = mulberry32(Date.now() ^ (this.seedCounter++ * 7919));
    const pick = (arr) => arr[Math.floor(rng() * arr.length)];
    const tryAdd = (type, x, z, rotY = 0, variant = 0) => {
      if (this.canPlace(type, x, z, rotY).valid) {
        this._spawnItem({ type, x, z, rotY, variant });
        return true;
      }
      return false;
    };

    // Choose farm quadrant among SE or SW or NE
    const farmQuad = pick([
      { cx: 23, cz: 24, barnX: 24, barnZ: 13.5, rot: Math.PI },
      { cx: -24, cz: 24, barnX: -24, barnZ: 13.5, rot: Math.PI },
      { cx: 23, cz: -23, barnX: 23, barnZ: -13.5, rot: 0 },
    ]);

    tryAdd('barn', farmQuad.barnX, farmQuad.barnZ, farmQuad.rot, Math.floor(rng() * 2));
    this.fenceConfig = { cx: farmQuad.cx, cz: farmQuad.cz, hw: 12.5, hd: 10.5 };
    this.fences = createFenceSegments(
      this.fenceConfig.cx,
      this.fenceConfig.cz,
      this.fenceConfig.hw,
      this.fenceConfig.hd,
      (x, z) => this.terrain.getTerrainHeight(x, z),
      this.fenceGroup
    );

    // Cows & hay bales inside pasture
    for (let i = 0; i < 4; i++) {
      const cx = farmQuad.cx + (rng() - 0.5) * 18;
      const cz = farmQuad.cz + (rng() - 0.5) * 14;
      tryAdd('cow', cx, cz, rng() * Math.PI * 2, i % 2);
    }
    for (let i = 0; i < 4; i++) {
      const hx = farmQuad.cx + (rng() - 0.5) * 20;
      const hz = farmQuad.cz + (rng() - 0.5) * 16;
      tryAdd('hay_bale', hx, hz, rng() * Math.PI, 0);
    }

    // Power line run along either Main Street or Cross-Road
    if (rng() > 0.35) {
      for (const px of [-34, -17, 1, 19, 37]) {
        tryAdd('power_pole', px, -4.4, 0, 0);
      }
    } else {
      for (const pz of [-34, -17, 17, 34]) {
        tryAdd('power_pole', 0.4, pz, Math.PI / 2, 0);
      }
    }

    // Storm shelter near town center
    const shelterSpots = [
      [3.5, 8.5],
      [-11.5, -8.5],
      [3.5, -8.5],
    ];
    const [sx, sz] = pick(shelterSpots);
    tryAdd('storm_shelter', sx, sz, rng() > 0.5 ? 0 : Math.PI, 0);

    // Houses along residential strips
    const xSlots = [-30, -20, -11, 8, 18, 29];
    for (const hx of xSlots) {
      for (const side of [-1, 1]) {
        const hz = side * (9 + rng() * 2.2);
        // Skip inside farm pasture
        if (Math.abs(hx - farmQuad.cx) < 15 && Math.abs(hz - farmQuad.cz) < 13) continue;
        if (rng() < 0.72) {
          tryAdd('house', hx + (rng() - 0.5) * 2, hz, side < 0 ? 0 : Math.PI, Math.floor(rng() * 4));
        } else if (rng() < 0.55) {
          tryAdd('mobile_home', hx, hz + side * 2, (rng() - 0.5) * 0.25, Math.floor(rng() * 3));
        }
      }
    }

    // Extra mobile homes in an outskirts cluster
    for (let i = 0; i < 2; i++) {
      const mx = -28 + rng() * 18;
      const mz = (rng() > 0.5 ? 1 : -1) * (19 + rng() * 5);
      if (Math.abs(mx - farmQuad.cx) > 15 || Math.abs(mz - farmQuad.cz) > 14) {
        tryAdd('mobile_home', mx, mz, (rng() - 0.5) * 0.4, i % 3);
      }
    }

    // Vehicles on roads
    tryAdd('school_bus', -1.5, rng() > 0.5 ? -16 : 16, -Math.PI / 2, 0);
    tryAdd('truck', 16 + rng() * 14, -1.6, Math.PI, Math.floor(rng() * 3));
    for (let i = 0; i < 3; i++) {
      const cx = -30 + rng() * 60;
      const lane = rng() > 0.5 ? 1.6 : -1.6;
      tryAdd('car', cx, lane, lane > 0 ? Math.PI : 0, Math.floor(rng() * 5));
    }

    // Perimeter & yard trees
    for (let i = 0; i < 22; i++) {
      const angle = (i / 22) * Math.PI * 2 + rng() * 0.2;
      const rad = 26 + rng() * 15;
      const tx = Math.cos(angle) * rad;
      const tz = Math.sin(angle) * rad;
      if (this.terrain.isOnRoad(tx, tz, 3.2)) continue;
      if (Math.abs(tx - farmQuad.cx) < 14 && Math.abs(tz - farmQuad.cz) < 12) continue;
      const tType = rng() > 0.45 ? 'oak_tree' : 'pine_tree';
      tryAdd(tType, tx, tz, rng() * Math.PI * 2, Math.floor(rng() * 3));
    }

    this._refreshPowerLines();
    this._snapshotCurrentLayout();
  }
}
