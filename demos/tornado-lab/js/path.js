import * as THREE from 'three';
import {
  PLAY_BOUND,
  METERS_PER_UNIT,
  PATH_MIN_M,
  PATH_MAX_M,
  clamp,
} from './constants.js';

/**
 * Interactive ground spline path with glowing red tube, animated direction chevrons,
 * start/end markers, and min/max meter constraints.
 */
export class PathSystem {
  constructor(scene, terrain) {
    this.scene = scene;
    this.terrain = terrain;

    this.group = new THREE.Group();
    scene.add(this.group);

    this.controlPoints = [];
    this.savedPoints = [];
    this.curve = null;
    this.lengthUnits = 0;
    this.isDrawing = false;

    this.tubeMesh = null;
    this.chevronGroup = new THREE.Group();
    this.group.add(this.chevronGroup);
    this.chevrons = [];

    this._buildMarkers();
    this.setDefaultPath();
  }

  _buildMarkers() {
    const ringGeo = new THREE.RingGeometry(0.95, 1.45, 24);
    ringGeo.rotateX(-Math.PI / 2);

    this.startMarker = new THREE.Mesh(
      ringGeo,
      new THREE.MeshBasicMaterial({ color: 0xff5252, side: THREE.DoubleSide })
    );
    this.endMarker = new THREE.Mesh(
      ringGeo,
      new THREE.MeshBasicMaterial({ color: 0xfef08a, side: THREE.DoubleSide })
    );
    this.startMarker.visible = false;
    this.endMarker.visible = false;
    this.group.add(this.startMarker, this.endMarker);

    // Prebuild pool of glowing direction chevrons
    const chevShape = new THREE.Shape();
    chevShape.moveTo(0.85, 0);
    chevShape.lineTo(-0.55, 0.72);
    chevShape.lineTo(-0.22, 0);
    chevShape.lineTo(-0.55, -0.72);
    chevShape.closePath();

    const chevGeo = new THREE.ShapeGeometry(chevShape);
    chevGeo.rotateX(-Math.PI / 2);
    const chevMat = new THREE.MeshBasicMaterial({
      color: 0xffd1d1,
      side: THREE.DoubleSide,
      transparent: true,
      opacity: 0.95,
    });

    for (let i = 0; i < 14; i++) {
      const m = new THREE.Mesh(chevGeo, chevMat);
      m.visible = false;
      this.chevronGroup.add(m);
      this.chevrons.push(m);
    }

    // Glowing brush reticle for intuitive Draw Path mode
    const brushGeo = new THREE.RingGeometry(1.15, 1.7, 28);
    brushGeo.rotateX(-Math.PI / 2);
    this.cursorRing = new THREE.Mesh(
      brushGeo,
      new THREE.MeshBasicMaterial({
        color: 0xff5252,
        side: THREE.DoubleSide,
        transparent: true,
        opacity: 0.9,
      })
    );
    const dotGeo = new THREE.CircleGeometry(0.45, 16);
    dotGeo.rotateX(-Math.PI / 2);
    this.cursorDot = new THREE.Mesh(
      dotGeo,
      new THREE.MeshBasicMaterial({ color: 0xfef08a, side: THREE.DoubleSide })
    );
    this.cursorRing.add(this.cursorDot);
    this.cursorRing.visible = false;
    this.group.add(this.cursorRing);
  }

  setCursor(x, z, visible) {
    if (!this.cursorRing) return;
    if (!visible) {
      this.cursorRing.visible = false;
      return;
    }
    const cx = clamp(x, -PLAY_BOUND, PLAY_BOUND);
    const cz = clamp(z, -PLAY_BOUND, PLAY_BOUND);
    const y = this.terrain.getTerrainHeight(cx, cz) + 0.26;
    this.cursorRing.position.set(cx, y, cz);
    this.cursorRing.visible = true;
  }

  setDefaultPath(variant = 0) {
    const presets = [
      [
        new THREE.Vector3(-34, 0, 22),
        new THREE.Vector3(-18, 0, 12),
        new THREE.Vector3(-2, 0, 2),
        new THREE.Vector3(14, 0, -6),
        new THREE.Vector3(32, 0, -14),
      ],
      [
        new THREE.Vector3(-32, 0, -18),
        new THREE.Vector3(-14, 0, -8),
        new THREE.Vector3(4, 0, 3),
        new THREE.Vector3(20, 0, 16),
        new THREE.Vector3(34, 0, 26),
      ],
    ];
    this.controlPoints = presets[variant % presets.length].map((p) =>
      new THREE.Vector3(p.x, this.terrain.getTerrainHeight(p.x, p.z) + 0.24, p.z)
    );
    this._rebuildGeometry();
  }

  clearPath() {
    this.controlPoints = [];
    this.curve = null;
    this.lengthUnits = 0;
    if (this.tubeMesh) {
      this.group.remove(this.tubeMesh);
      this.tubeMesh.geometry.dispose();
      this.tubeMesh = null;
    }
    this.startMarker.visible = false;
    this.endMarker.visible = false;
    for (const c of this.chevrons) c.visible = false;
  }

  startDraw(x, z) {
    this.savedPoints = this.controlPoints.map((p) => p.clone());
    this.isDrawing = true;
    const cx = clamp(x, -PLAY_BOUND, PLAY_BOUND);
    const cz = clamp(z, -PLAY_BOUND, PLAY_BOUND);
    const y = this.terrain.getTerrainHeight(cx, cz) + 0.24;
    this.controlPoints = [new THREE.Vector3(cx, y, cz)];
    this._rebuildGeometry();
  }

  extendDraw(x, z) {
    if (!this.isDrawing || this.controlPoints.length === 0) return { capped: false };
    const cx = clamp(x, -PLAY_BOUND, PLAY_BOUND);
    const cz = clamp(z, -PLAY_BOUND, PLAY_BOUND);
    const prev = this.controlPoints[this.controlPoints.length - 1];
    const dist = Math.hypot(cx - prev.x, cz - prev.z);

    if (dist < 2.2) return { capped: false };

    const maxUnits = PATH_MAX_M / METERS_PER_UNIT;
    const currentUnits = this._computePolylineLength();
    if (currentUnits >= maxUnits) {
      return { capped: true };
    }

    const remain = maxUnits - currentUnits;
    let nx = cx;
    let nz = cz;
    if (dist > remain) {
      const f = remain / dist;
      nx = prev.x + (cx - prev.x) * f;
      nz = prev.z + (cz - prev.z) * f;
    }

    const ny = this.terrain.getTerrainHeight(nx, nz) + 0.24;
    this.controlPoints.push(new THREE.Vector3(nx, ny, nz));
    this._rebuildGeometry();
    return { capped: currentUnits + Math.min(dist, remain) >= maxUnits - 0.5 };
  }

  endDraw() {
    this.isDrawing = false;
    const lenM = this.getLengthMeters();
    if (this.controlPoints.length < 2 || lenM < PATH_MIN_M) {
      // Restore previous valid path if drag was too short
      this.controlPoints = this.savedPoints.map((p) => p.clone());
      this._rebuildGeometry();
      return { ok: false, reason: 'short', lengthM: lenM };
    }
    this._rebuildGeometry();
    return { ok: true, lengthM: lenM };
  }

  _computePolylineLength() {
    let total = 0;
    for (let i = 1; i < this.controlPoints.length; i++) {
      total += this.controlPoints[i].distanceTo(this.controlPoints[i - 1]);
    }
    return total;
  }

  _rebuildGeometry() {
    if (this.tubeMesh) {
      this.group.remove(this.tubeMesh);
      this.tubeMesh.geometry.dispose();
      this.tubeMesh = null;
    }

    if (this.controlPoints.length < 2) {
      this.curve = null;
      this.lengthUnits = 0;
      if (this.controlPoints.length === 1) {
        this.startMarker.position.copy(this.controlPoints[0]);
        this.startMarker.position.y += 0.04;
        this.startMarker.visible = true;
      } else {
        this.startMarker.visible = false;
      }
      this.endMarker.visible = false;
      for (const c of this.chevrons) c.visible = false;
      return;
    }

    this.curve = new THREE.CatmullRomCurve3(this.controlPoints, false, 'catmullrom', 0.45);
    this.lengthUnits = this.curve.getLength();

    const segs = Math.max(24, Math.min(120, Math.round(this.lengthUnits * 1.4)));
    const tubeGeo = new THREE.TubeGeometry(this.curve, segs, 0.34, 8, false);
    const tubeMat = new THREE.MeshStandardMaterial({
      color: 0xff2e2e,
      emissive: 0xff3b3b,
      emissiveIntensity: 1.45,
      roughness: 0.35,
      transparent: true,
      opacity: 0.88,
    });
    this.tubeMesh = new THREE.Mesh(tubeGeo, tubeMat);
    this.group.add(this.tubeMesh);

    const p0 = this.curve.getPointAt(0);
    const p1 = this.curve.getPointAt(1);
    this.startMarker.position.set(p0.x, p0.y + 0.05, p0.z);
    this.endMarker.position.set(p1.x, p1.y + 0.05, p1.z);
    this.startMarker.visible = true;
    this.endMarker.visible = true;
  }

  hasValidPath() {
    return Boolean(this.curve) && this.getLengthMeters() >= PATH_MIN_M;
  }

  getLengthMeters() {
    return Math.round(this.lengthUnits * METERS_PER_UNIT);
  }

  getPointAt(t) {
    if (!this.curve) return new THREE.Vector3(0, 0, 0);
    const p = this.curve.getPointAt(clamp(t, 0, 1));
    p.y = this.terrain.getTerrainHeight(p.x, p.z);
    return p;
  }

  getTangentAt(t) {
    if (!this.curve) return new THREE.Vector3(1, 0, 0);
    return this.curve.getTangentAt(clamp(t, 0, 1)).setY(0).normalize();
  }

  update(elapsed, activeDuringStorm = false) {
    if (!this.curve) return;
    const chevCount = Math.min(this.chevrons.length, Math.max(3, Math.floor(this.lengthUnits / 8)));
    const speed = 0.22;

    if (this.tubeMesh) {
      this.tubeMesh.material.opacity = activeDuringStorm ? 0.38 : 0.88;
    }

    for (let i = 0; i < this.chevrons.length; i++) {
      const m = this.chevrons[i];
      if (i >= chevCount) {
        m.visible = false;
        continue;
      }
      m.visible = true;
      const u = (((i / chevCount) + elapsed * speed) % 1 + 1) % 1;
      const pos = this.curve.getPointAt(u);
      const tan = this.curve.getTangentAt(u);
      m.position.set(pos.x, this.terrain.getTerrainHeight(pos.x, pos.z) + 0.62, pos.z);
      m.rotation.y = Math.atan2(-tan.z, tan.x);
    }
  }
}
