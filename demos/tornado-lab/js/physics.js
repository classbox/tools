import * as THREE from 'three';
import { WORLD_HALF, EF_DATA, clamp, lerp, smoothstep } from './constants.js';

/**
 * Orchestrates the Tornado lifecycle and physical EF1-EF5 destruction:
 * - Smooth hinged toppling driven by local wind direction + gravity acceleration
 * - Real 3D detached roofs, tree tops, and colored wall-slab shattering (no blinking out)
 * - Exact terrain clearance on all spinning/tumbling bodies
 */
export class SimulationEngine {
  constructor({ terrain, town, path, tornado, audio, onPhaseChange }) {
    this.terrain = terrain;
    this.town = town;
    this.path = path;
    this.tornado = tornado;
    this.audio = audio;
    this.onPhaseChange = onPhaseChange;

    this.phase = 0;
    this.phaseTime = 0;
    this.pathProgress = 0;
    this.pathDuration = 16;
    this.efLevel = 3;

    this.slowMo = false;
    this.paused = false;
    this.lightningEnabled = true;
    this.shakeEnabled = true;
    this.labelsEnabled = true;

    this.stormAmount = 0;
    this.cameraShake = 0;
    this.wallCloudPos = new THREE.Vector3(0, 32, 0);

    this.detachedGroup = new THREE.Group();
    this.terrain.scene.add(this.detachedGroup);
    this.detachedBodies = [];
    this.topples = [];
  }

  setEfLevel(ef) {
    this.efLevel = clamp(Math.round(ef), 1, 5);
  }

  _isOutOfBounds(pos) {
    return Math.abs(pos.x) > WORLD_HALF || Math.abs(pos.z) > WORLD_HALF;
  }

  _applyFade(obj, alpha) {
    if (!obj) return;
    if (!obj.userData._fadeMaterials) {
      const entries = [];
      const isOwned = Boolean(obj.userData.ownedSlab);
      obj.traverse((c) => {
        if (!c.isMesh || !c.material) return;
        c.castShadow = false;
        if (Array.isArray(c.material)) {
          const mats = isOwned ? c.material : c.material.map((m) => m.clone());
          if (!isOwned) c.material = mats;
          for (const m of mats) {
            entries.push({ mat: m, baseOpacity: m.opacity ?? 1 });
          }
        } else {
          const m = isOwned ? c.material : c.material.clone();
          if (!isOwned) c.material = m;
          entries.push({ mat: m, baseOpacity: m.opacity ?? 1 });
        }
      });
      obj.userData._fadeMaterials = entries;
      if (!isOwned) {
        obj.userData._ownsClonedFadeMats = true;
      }
    }

    const clamped = clamp(alpha, 0, 1);
    const depthWrite = clamped > 0.5;
    for (const entry of obj.userData._fadeMaterials) {
      entry.mat.transparent = true;
      entry.mat.opacity = entry.baseOpacity * clamped;
      entry.mat.depthWrite = depthWrite;
    }
  }

  _disposeFadeMaterials(obj) {
    if (!obj || !obj.userData._ownsClonedFadeMats || !obj.userData._fadeMaterials) return;
    for (const entry of obj.userData._fadeMaterials) {
      entry.mat.dispose();
    }
    obj.userData._fadeMaterials = null;
    obj.userData._ownsClonedFadeMats = false;
  }

  clearDetached() {
    while (this.detachedGroup.children.length > 0) {
      const ch = this.detachedGroup.children.pop();
      if (ch.userData.ownedSlab) {
        ch.traverse((c) => {
          if (c.geometry) c.geometry.dispose();
          if (c.material) {
            if (Array.isArray(c.material)) {
              for (const m of c.material) m.dispose();
            } else {
              c.material.dispose();
            }
          }
        });
      } else {
        this._disposeFadeMaterials(ch);
      }
    }
    this.detachedBodies = [];
    this.topples = [];
  }

  launch(efLevel) {
    if (!this.path.hasValidPath()) return false;
    this.setEfLevel(efLevel);
    this.clearDetached();
    this.town.rebuild();
    this.tornado.clearDebris();
    this.tornado.resetCallout();

    const startPt = this.path.getPointAt(0);
    this.wallCloudPos.copy(startPt);
    this.tornado.funnelPos.copy(startPt);
    this.tornado.touchdown = 0;
    this.tornado.visible = true;

    const lenM = this.path.getLengthMeters();
    this.pathDuration = clamp(lenM / 9.2, 11, 23);
    this.pathProgress = 0;
    this._setPhase(1);
    return true;
  }

  resetToCalm() {
    this.clearDetached();
    this.tornado.visible = false;
    this.tornado.touchdown = 0;
    this.tornado.clearDebris();
    this.tornado.resetCallout();
    this.stormAmount = 0;
    this.cameraShake = 0;
    this.pathProgress = 0;
    this._setPhase(0);
  }

  _setPhase(p) {
    this.phase = p;
    this.phaseTime = 0;
    if (this.onPhaseChange) this.onPhaseChange(p);
  }

  update(rawDt, elapsed, cameraDist, cameraY = 20) {
    const dt = this.paused ? 0 : rawDt * (this.slowMo ? 0.32 : 1.0);
    this.phaseTime += dt;

    const ef = EF_DATA[this.efLevel];
    let audioIntensity = 0;

    if (this.phase === 0) {
      this.stormAmount = lerp(this.stormAmount, 0, rawDt * 3);
      this.tornado.visible = false;
      this.tornado.touchdown = 0;
      this.cameraShake = 0;
      this._animateCalmIdle(elapsed);
    } else if (this.phase === 1) {
      const t = clamp(this.phaseTime / 3.2, 0, 1);
      this.stormAmount = smoothstep(0, 1, t);
      const startPt = this.path.getPointAt(0);
      this.wallCloudPos.copy(startPt);
      this.tornado.funnelPos.copy(startPt);
      this.tornado.visible = true;
      this.tornado.touchdown = t > 0.65 ? smoothstep(0.65, 1.0, t) * 0.22 : 0;
      audioIntensity = t * 0.35;
      this.cameraShake = t * 0.04;
      if (t >= 1) this._setPhase(2);
    } else if (this.phase === 2) {
      const t = clamp(this.phaseTime / 2.5, 0, 1);
      this.stormAmount = 1;
      const startPt = this.path.getPointAt(0);
      this.wallCloudPos.copy(startPt);
      this.tornado.funnelPos.copy(startPt);
      this.tornado.visible = true;
      this.tornado.touchdown = lerp(0.22, 1.0, smoothstep(0, 1, t));
      audioIntensity = lerp(0.35, 0.92, t);
      this.cameraShake = t * (0.08 + this.efLevel * 0.05);

      if (this.efLevel >= 2 && t > 0.65) {
        this.terrain.paintScour(startPt.x, startPt.z, ef.funnelBaseR * 1.15, 0.08);
      }
      if (t >= 1) this._setPhase(3);
    } else if (this.phase === 3) {
      this.stormAmount = 1;
      this.pathProgress = clamp(this.phaseTime / this.pathDuration, 0, 1);
      const pt = this.path.getPointAt(this.pathProgress);
      this.tornado.funnelPos.copy(pt);
      this.wallCloudPos.copy(pt);
      this.tornado.visible = true;
      this.tornado.touchdown = 1.0;
      audioIntensity = 1.0;
      this.cameraShake = 0.09 + this.efLevel * 0.055;

      if (this.efLevel >= 2 && dt > 0) {
        this.terrain.paintScour(
          pt.x,
          pt.z,
          ef.funnelBaseR * (0.9 + this.efLevel * 0.14),
          0.07 + this.efLevel * 0.035
        );
      }
      if (this.pathProgress >= 1) this._setPhase(4);
    } else if (this.phase === 4) {
      const t = clamp(this.phaseTime / 3.2, 0, 1);
      this.tornado.touchdown = lerp(1.0, 0.0, smoothstep(0, 0.85, t));
      this.tornado.visible = t < 0.88;
      this.stormAmount = lerp(1.0, 0.0, smoothstep(0.1, 1.0, t));
      audioIntensity = (1 - t) * 0.65;
      this.cameraShake = (1 - t) * 0.08;
    }

    const lightningFlash = this.terrain.lightningFlash;
    const spawnedThunder = this.terrain.update(
      dt,
      elapsed,
      this.stormAmount,
      this.efLevel,
      this.wallCloudPos,
      1.0,
      this.lightningEnabled && this.phase >= 1 && this.phase <= 3,
      cameraY,
      this.tornado.funnelPos,
      this.tornado.visible && this.tornado.touchdown > 0.2
    );
    if (spawnedThunder) {
      this.audio.playThunder(0.55 + this.efLevel * 0.1);
    }

    this.tornado.update(dt, elapsed, this.phase, this.efLevel, this.labelsEnabled, lightningFlash);
    this.path.update(elapsed, this.phase >= 1 && this.phase <= 3);

    if (dt > 0 && this.phase >= 1) {
      this._stepTopples(dt);
      this._stepDetachedBodies(dt);
      this._stepAssetsAndFences(dt, elapsed);
      this.terrain.stepBushes(dt, this.tornado, this.efLevel);
    }

    this.audio.update(audioIntensity, this.efLevel, cameraDist, this.paused);
  }

  _animateCalmIdle(elapsed) {
    for (const a of this.town.assets) {
      if (a.type === 'cow' && a.parts.head) {
        a.parts.head.rotation.z = Math.sin(elapsed * 1.4 + a.id) * 0.14 - 0.1;
      } else if ((a.type === 'oak_tree' || a.type === 'pine_tree') && a.parts.upper) {
        a.parts.upper.rotation.z = Math.sin(elapsed * 1.1 + a.id * 0.7) * 0.025;
      } else if (a.type === 'storm_shelter' && a.parts.safeBeacon) {
        a.parts.safeBeacon.material.emissiveIntensity = 0.7 + 0.35 * Math.sin(elapsed * 2.5);
      }
    }
  }

  /* =====================================================================
     Smooth Hinged Toppling (trees, power poles, trailers, mobile homes)
     ===================================================================== */
  _startTopple(cfg) {
    if (this.topples.some((t) => t.obj === cfg.obj)) return;
    this.topples.push({
      obj: cfg.obj,
      axis: cfg.axis ? cfg.axis.clone().normalize() : null,
      eulerAxis: cfg.eulerAxis || null, // 'x' | 'z' if using direct Euler hinge
      dir: cfg.dir || 1,
      angle: cfg.initAngle || 0.05,
      maxAngle: cfg.maxAngle || 1.38,
      omega: cfg.omegaInit || 0.65,
      gravTorque: cfg.gravTorque || 9.2,
      windTorque: cfg.windTorque || 2.5,
      onStep: cfg.onStep || null,
      onImpact: cfg.onImpact || null,
      impacted: false,
      done: false,
    });
  }

  _stepTopples(dt) {
    for (let i = this.topples.length - 1; i >= 0; i--) {
      const t = this.topples[i];
      if (!t.obj || !t.obj.parent || t.done) {
        this.topples.splice(i, 1);
        continue;
      }

      // Gravity + wind torque accelerates the fall naturally
      const accel = t.gravTorque * Math.sin(Math.max(0.08, t.angle)) + (t.angle < 0.5 ? t.windTorque : 0);
      t.omega += accel * dt;
      t.angle += t.omega * dt;

      if (t.angle >= t.maxAngle) {
        t.angle = t.maxAngle;
        if (!t.impacted) {
          t.impacted = true;
          if (t.onImpact) t.onImpact();
        }
        t.omega = -t.omega * 0.24;
        if (Math.abs(t.omega) < 0.28) {
          t.omega = 0;
          t.done = true;
        }
      }

      if (t.axis) {
        t.obj.quaternion.setFromAxisAngle(t.axis, t.angle * t.dir);
      } else if (t.eulerAxis === 'x') {
        t.obj.rotation.x = t.angle * t.dir;
      } else if (t.eulerAxis === 'z') {
        t.obj.rotation.z = t.angle * t.dir;
      }

      if (t.onStep) t.onStep(t.angle);
    }
  }

  _localHorizontalFallAxis(asset, wind) {
    // Convert world horizontal wind vector into asset's local XZ space + slight natural variance
    const cosR = Math.cos(-asset.baseRotY);
    const sinR = Math.sin(-asset.baseRotY);
    let lx = wind.vec.x * cosR - wind.vec.z * sinR;
    let lz = wind.vec.x * sinR + wind.vec.z * cosR;
    const len = Math.hypot(lx, lz);
    if (len < 0.01) {
      const a = Math.random() * Math.PI * 2;
      lx = Math.cos(a);
      lz = Math.sin(a);
    } else {
      const jitter = (Math.random() - 0.5) * 0.44;
      const cj = Math.cos(jitter);
      const sj = Math.sin(jitter);
      const nx = (lx * cj - lz * sj) / len;
      const nz = (lx * sj + lz * cj) / len;
      lx = nx;
      lz = nz;
    }
    // Axis perpendicular to horizontal fall direction (lx, 0, lz): cross((0,1,0), (lx,0,lz)) = (lz, 0, -lx)
    return new THREE.Vector3(lz, 0, -lx).normalize();
  }

  /* =====================================================================
     Real 3D Detached Parts & Wall-Slab Shattering
     ===================================================================== */
  _detachPartIntoPhysics(part, wind, efLevel, isOwnedSlab = false) {
    if (!part || !part.parent) return;
    // Cancel any active topple on this part before launching it
    this.topples = this.topples.filter((t) => t.obj !== part);

    this.detachedGroup.attach(part);
    part.visible = true;
    part.userData.ownedSlab = isOwnedSlab;

    part.updateMatrixWorld(true);
    const box = new THREE.Box3().setFromObject(part);
    const size = new THREE.Vector3();
    box.getSize(size);
    const clearR = clamp(Math.max(size.x, size.y, size.z) * 0.35, 0.3, 1.35);

    const ef = EF_DATA[efLevel] || EF_DATA[3];
    const vel = wind.vec.clone().multiplyScalar(0.95);
    vel.y = Math.max(vel.y, 7.0 + efLevel * 1.8) + Math.random() * 3.5;

    this.detachedBodies.push({
      mesh: part,
      vel,
      angVel: new THREE.Vector3(
        (Math.random() - 0.5) * 6.5,
        (Math.random() - 0.5) * 7.5,
        (Math.random() - 0.5) * 6.5
      ),
      orbitAngle: Math.atan2(
        part.position.z - this.tornado.funnelPos.z,
        part.position.x - this.tornado.funnelPos.x
      ),
      orbitR: 2.5 + Math.random() * (ef.funnelBaseR * 1.25),
      orbitH: 4.5 + Math.random() * 8.5,
      clearR,
      settled: false,
    });
  }

  _shatterStoryIntoWallSlabs(worldOrigin, width, height, depth, colorHex, wind, count = 6) {
    const wallMat = new THREE.MeshStandardMaterial({ color: colorHex, roughness: 0.85 });
    const trimMat = new THREE.MeshStandardMaterial({ color: 0x926239, roughness: 0.9 });

    for (let i = 0; i < count; i++) {
      const isBeam = i % 3 === 2;
      const sx = isBeam ? 0.25 : 0.7 + Math.random() * (width * 0.32);
      const sy = isBeam ? 0.22 : 0.55 + Math.random() * (height * 0.45);
      const sz = isBeam ? 1.4 + Math.random() * 1.2 : 0.22;

      const geo = new THREE.BoxGeometry(sx, sy, sz);
      const slab = new THREE.Mesh(geo, isBeam ? trimMat.clone() : wallMat.clone());
      slab.castShadow = true;
      slab.receiveShadow = true;
      slab.position.set(
        worldOrigin.x + (Math.random() - 0.5) * width * 0.75,
        worldOrigin.y + Math.random() * height * 0.7,
        worldOrigin.z + (Math.random() - 0.5) * depth * 0.75
      );
      slab.rotation.set(Math.random() * 0.5, Math.random() * Math.PI, Math.random() * 0.5);
      this.detachedGroup.add(slab);

      const radial = new THREE.Vector3(
        slab.position.x - worldOrigin.x,
        0.5,
        slab.position.z - worldOrigin.z
      ).normalize();
      const localWind = {
        ...wind,
        vec: wind.vec.clone().addScaledVector(radial, 3.5),
      };
      this._detachPartIntoPhysics(slab, localWind, this.efLevel, true);
    }

    wallMat.dispose();
    trimMat.dispose();
  }

  _stepDetachedBodies(dt) {
    const funnelActive = this.tornado.visible && this.tornado.touchdown > 0.25;
    const ef = EF_DATA[this.efLevel] || EF_DATA[3];
    const maxR = ef.influenceR * 1.35;

    for (let i = this.detachedBodies.length - 1; i >= 0; i--) {
      const b = this.detachedBodies[i];
      const dist = Math.hypot(
        b.mesh.position.x - this.tornado.funnelPos.x,
        b.mesh.position.z - this.tornado.funnelPos.z
      );

      if (funnelActive && dist < maxR) {
        b.settled = false;
        b.orbitAngle -= dt * (2.5 + this.efLevel * 0.6);
        const tx = this.tornado.funnelPos.x + Math.cos(b.orbitAngle) * b.orbitR;
        const tz = this.tornado.funnelPos.z + Math.sin(b.orbitAngle) * b.orbitR;
        const ty = this.tornado.funnelPos.y + b.orbitH + Math.sin(b.orbitAngle * 2) * 1.1;

        b.mesh.position.x = lerp(b.mesh.position.x, tx, dt * 3.1);
        b.mesh.position.z = lerp(b.mesh.position.z, tz, dt * 3.1);
        b.mesh.position.y = lerp(b.mesh.position.y, ty, dt * 2.6);
        b.vel.set((tx - b.mesh.position.x) * 2.1, 1.5, (tz - b.mesh.position.z) * 2.1);

        b.mesh.rotation.x += b.angVel.x * dt;
        b.mesh.rotation.y += b.angVel.y * dt;
        b.mesh.rotation.z += b.angVel.z * dt;
      } else {
        const outOfBounds = this._isOutOfBounds(b.mesh.position);
        if (!b.settled || outOfBounds) {
          b.settled = false;
          b.vel.y -= 21 * dt;
          b.mesh.position.addScaledVector(b.vel, dt);
          b.mesh.rotation.x += b.angVel.x * dt;
          b.mesh.rotation.y += b.angVel.y * dt;
          b.mesh.rotation.z += b.angVel.z * dt;

          if (outOfBounds) {
            b.fade = (b.fade ?? 1) - dt * 1.35;
            this._applyFade(b.mesh, b.fade);
            if (b.fade <= 0) {
              b.mesh.visible = false;
              this.detachedGroup.remove(b.mesh);
              if (b.mesh.userData.ownedSlab) {
                b.mesh.traverse((c) => {
                  if (c.geometry) c.geometry.dispose();
                  if (c.material) {
                    if (Array.isArray(c.material)) {
                      for (const m of c.material) m.dispose();
                    } else {
                      c.material.dispose();
                    }
                  }
                });
              } else {
                this._disposeFadeMaterials(b.mesh);
              }
              this.detachedBodies.splice(i, 1);
            }
          } else {
            const minY = this.terrain.getTerrainHeight(b.mesh.position.x, b.mesh.position.z) + b.clearR;
            if (b.mesh.position.y <= minY) {
              b.mesh.position.y = minY;
              if (Math.abs(b.vel.y) > 4.2) {
                b.vel.y *= -0.26;
                b.vel.x *= 0.55;
                b.vel.z *= 0.55;
              } else {
                b.vel.set(0, 0, 0);
                b.angVel.set(0, 0, 0);
                b.settled = true;
              }
            }
          }
        }
      }
    }
  }

  _stepAssetsAndFences(dt, elapsed) {
    const ef = this.efLevel;
    const funnelActive = this.tornado.visible && this.tornado.touchdown > 0.2;

    for (const seg of this.town.fences) {
      if (seg.fadedOut) continue;
      if (seg.broken) {
        this._stepDynamicObject(seg.root, seg, dt, 14);
        continue;
      }
      if (!funnelActive) continue;
      const wind = this.tornado.getWindAt(seg.basePos, ef);
      if (ef >= 2 && wind.norm > 0.42) {
        seg.broken = true;
        seg.vel.copy(wind.vec).multiplyScalar(1.35);
        seg.vel.y += 3 + Math.random() * 4;
        seg.angVel.set((Math.random() - 0.5) * 9, (Math.random() - 0.5) * 9, (Math.random() - 0.5) * 9);
        this.tornado.emitBurst('plank', seg.basePos, 5, 0x926239);
        this.audio.playDemolitionSnippet(0.75);
      }
    }

    for (const a of this.town.assets) {
      if (a.fadedOut) continue;
      if (a.airborne) {
        this._stepAirborneAsset(a, dt);
        continue;
      }

      if (!funnelActive) {
        if ((a.type === 'oak_tree' || a.type === 'pine_tree') && a.parts.upper && a.damageStage < 2) {
          a.parts.upper.rotation.z = this.stormAmount * 0.12 * Math.sin(elapsed * 5 + a.id);
        }
        continue;
      }

      const wind = this.tornado.getWindAt(a.root.position, ef);
      if (wind.norm <= 0.05) continue;

      switch (a.type) {
        case 'storm_shelter':
          if (a.parts.safeBeacon) {
            a.parts.safeBeacon.material.emissiveIntensity = 1.2 + 0.6 * Math.sin(elapsed * 6);
          }
          break;
        case 'house':
          this._damageHouse(a, ef, wind);
          break;
        case 'mobile_home':
          this._damageMobileHome(a, ef, wind, dt);
          break;
        case 'barn':
          this._damageBarn(a, ef, wind);
          break;
        case 'car':
          this._damageCar(a, ef, wind, dt);
          break;
        case 'truck':
          this._damageTruck(a, ef, wind, dt);
          break;
        case 'school_bus':
          this._damageBus(a, ef, wind, dt);
          break;
        case 'cow':
          this._damageCow(a, ef, wind, dt);
          break;
        case 'hay_bale':
          this._damageHayBale(a, ef, wind, dt);
          break;
        case 'oak_tree':
        case 'pine_tree':
          this._damageTree(a, ef, wind, dt);
          break;
        case 'power_pole':
          this._damagePowerPole(a, ef, wind, dt);
          break;
      }
    }

    for (const conn of this.town.powerConnections) {
      if (conn.broken) continue;
      if (conn.a.damageStage >= 2 || conn.b.damageStage >= 2) {
        conn.broken = true;
        for (const m of conn.meshes) m.visible = false;
        const mid = conn.a.basePos.clone().lerp(conn.b.basePos, 0.5).add(new THREE.Vector3(0, 3.8, 0));
        this.tornado.emitElectricArc(mid, 1.1);
        this.audio.playPowerZap();
      }
    }
  }

  _damageHouse(a, ef, wind) {
    // EF1: roof shingle loss
    if (a.damageStage < 1 && wind.norm > 0.35) {
      a.damageStage = 1;
      this.tornado.emitBurst('shingle', a.basePos.clone().add(new THREE.Vector3(0, 3.2, 0)), 14);
      this.audio.playDemolitionSnippet(0.65);
    }
    // EF2+: actual pitched roof + chimney detaches and flies spinning into vortex
    if (ef >= 2 && a.damageStage < 2 && wind.norm > 0.45) {
      a.damageStage = 2;
      if (a.parts.roof) {
        this._detachPartIntoPhysics(a.parts.roof, wind, ef);
      }
      this.tornado.emitBurst('shingle', a.basePos.clone().add(new THREE.Vector3(0, 3.2, 0)), 18);
      this.tornado.emitBurst('plank', a.basePos.clone().add(new THREE.Vector3(0, 3.0, 0)), 12);
      this.audio.playDemolitionSnippet(0.85);
    }
    // EF3+: upper walls shatter into colored 3D wall/window slabs
    if (ef >= 3 && a.damageStage < 3 && wind.norm > 0.55) {
      a.damageStage = 3;
      if (a.parts.upperWalls && a.parts.upperWalls.parent) {
        a.parts.upperWalls.parent.remove(a.parts.upperWalls);
      }
      const wallHex = a.palette ? a.palette.wall : 0xf4efe6;
      this._shatterStoryIntoWallSlabs(
        a.basePos.clone().add(new THREE.Vector3(0, 1.8, 0)),
        3.9,
        1.05,
        3.1,
        wallHex,
        wind,
        6
      );
      this.tornado.emitBurst('plank', a.basePos.clone().add(new THREE.Vector3(0, 2.2, 0)), 18);
      this.audio.playDemolitionSnippet(1.0);
    }
    // EF4–5: lower walls shatter into 3D wall slabs + rubble leaving concrete slab
    if (ef >= 4 && a.damageStage < 4 && wind.norm > 0.62) {
      a.damageStage = 4;
      if (a.parts.lowerWalls && a.parts.lowerWalls.parent) {
        a.parts.lowerWalls.parent.remove(a.parts.lowerWalls);
      }
      const wallHex = a.palette ? a.palette.wall : 0xf4efe6;
      this._shatterStoryIntoWallSlabs(
        a.basePos.clone().add(new THREE.Vector3(0, 0.7, 0)),
        4.0,
        1.35,
        3.2,
        wallHex,
        wind,
        8
      );
      this.tornado.emitBurst('plank', a.basePos.clone().add(new THREE.Vector3(0, 1.2, 0)), 24);
      this.tornado.emitBurst('dust', a.basePos, 18);
      this.audio.playCollapse();
    }
  }

  _damageMobileHome(a, ef, wind, dt) {
    // EF1: shifts & twists smoothly on piers
    if (a.damageStage === 0 && wind.norm > 0.25) {
      a.damageStage = 1;
      a._mhDir = wind.vec.z >= 0 ? 1 : -1;
      this.audio.playDemolitionSnippet(0.65);
    }
    if (a.damageStage === 1 && a.parts.body) {
      a.parts.body.position.x = clamp(a.parts.body.position.x + wind.vec.x * dt * 0.22, -0.85, 0.85);
      a.parts.body.rotation.y += dt * 0.55 * (a._mhDir || 1);
    }

    // EF2+: smoothly topples onto side/roof (no instant snap!)
    if (ef >= 2 && a.damageStage < 2 && wind.norm > 0.42 && a.parts.body) {
      a.damageStage = 2;
      const rollDir = a._mhDir || (Math.random() > 0.5 ? 1 : -1);
      this._startTopple({
        obj: a.parts.body,
        eulerAxis: 'x',
        dir: rollDir,
        initAngle: 0.08,
        maxAngle: Math.PI * 0.72,
        omegaInit: 1.3,
        gravTorque: 10.5,
        windTorque: 3.5,
        onStep: (ang) => {
          a.parts.body.position.y = 0.3 + Math.sin(Math.min(ang, Math.PI * 0.5)) * 0.45;
        },
        onImpact: () => {
          this.tornado.emitBurst('dust', a.basePos, 12);
          this.tornado.emitBurst('plank', a.basePos.clone().add(new THREE.Vector3(0, 0.8, 0)), 14, 0xe2e8f0);
          this.audio.playCollapse();
        },
      });
    }

    // EF3+: actual roof cap rips off into flight
    if (ef >= 3 && a.damageStage < 3 && wind.norm > 0.54) {
      a.damageStage = 3;
      if (a.parts.roofCap) {
        this._detachPartIntoPhysics(a.parts.roofCap, wind, ef);
      }
      this.tornado.emitBurst('plank', a.basePos.clone().add(new THREE.Vector3(0, 1.2, 0)), 18, 0xe2e8f0);
      this.audio.playDemolitionSnippet(0.95);
    }

    // EF4+: entire trailer body tears off piers & tumbles airborne
    if (ef >= 4 && a.damageStage < 4 && wind.norm > 0.62) {
      a.damageStage = 4;
      if (a.parts.body) {
        this._detachPartIntoPhysics(a.parts.body, wind, ef);
      }
      this.tornado.emitBurst('plank', a.basePos.clone().add(new THREE.Vector3(0, 1.4, 0)), 22, 0xcbd5e1);
      this.audio.playCollapse();
    }
  }

  _damageBarn(a, ef, wind) {
    if (a.damageStage < 1 && wind.norm > 0.32) {
      a.damageStage = 1;
      this.tornado.emitBurst('shingle', a.basePos.clone().add(new THREE.Vector3(0, 3.6, 0)), 14);
    }
    // EF2+: actual gambrel roof + cupola detaches into flight
    if (ef >= 2 && a.damageStage < 2 && wind.norm > 0.45) {
      a.damageStage = 2;
      if (a.parts.roof) {
        this._detachPartIntoPhysics(a.parts.roof, wind, ef);
      }
      this.tornado.emitBurst('plank', a.basePos.clone().add(new THREE.Vector3(0, 3.2, 0)), 18, 0xb91c1c);
      this.audio.playDemolitionSnippet(0.9);
    }
    // EF3+: upper loft shatters into red 3D loft slabs
    if (ef >= 3 && a.damageStage < 3 && wind.norm > 0.54) {
      a.damageStage = 3;
      if (a.parts.upperLoft && a.parts.upperLoft.parent) {
        a.parts.upperLoft.parent.remove(a.parts.upperLoft);
      }
      const wallHex = a.palette ? a.palette.wall : 0xb91c1c;
      this._shatterStoryIntoWallSlabs(
        a.basePos.clone().add(new THREE.Vector3(0, 2.3, 0)),
        5.3,
        1.0,
        3.7,
        wallHex,
        wind,
        5
      );
      this.tornado.emitBurst('plank', a.basePos.clone().add(new THREE.Vector3(0, 2.5, 0)), 18, wallHex);
      this.audio.playDemolitionSnippet(0.95);
    }
    // EF4+: lower barn walls shatter into red slabs + rubble
    if (ef >= 4 && a.damageStage < 4 && wind.norm > 0.62) {
      a.damageStage = 4;
      if (a.parts.lowerWalls && a.parts.lowerWalls.parent) {
        a.parts.lowerWalls.parent.remove(a.parts.lowerWalls);
      }
      const wallHex = a.palette ? a.palette.wall : 0xb91c1c;
      this._shatterStoryIntoWallSlabs(
        a.basePos.clone().add(new THREE.Vector3(0, 0.9, 0)),
        5.4,
        1.9,
        3.8,
        wallHex,
        wind,
        8
      );
      this.tornado.emitBurst('plank', a.basePos.clone().add(new THREE.Vector3(0, 1.6, 0)), 26, wallHex);
      this.tornado.emitBurst('dust', a.basePos, 20);
      this.audio.playCollapse();
    }
  }

  _transitionOffEdge(a, wind) {
    a.airborne = true;
    a.settled = false;
    a.vel.set(wind.vec.x * 0.5, 0, wind.vec.z * 0.5);
    a.angVel.set(
      (Math.random() - 0.5) * 4,
      (Math.random() - 0.5) * 4,
      (Math.random() - 0.5) * 4
    );
  }

  _damageCar(a, ef, wind, dt) {
    if (ef >= 2 && wind.norm > 0.38) {
      if (a.damageStage === 0) {
        a.damageStage = 1;
        this.audio.playDemolitionSnippet(0.75);
      }
      if (ef === 2 || wind.norm < 0.62) {
        a.root.position.x += wind.vec.x * dt * 0.55;
        a.root.position.z += wind.vec.z * dt * 0.55;
        a.root.rotation.y += dt * 3.5;
        if (this._isOutOfBounds(a.root.position)) {
          this._transitionOffEdge(a, wind);
          return;
        }
        this.enforceTerrainClearance(a);
      }
    }
    if (ef >= 3 && wind.norm > 0.6) {
      a.damageStage = 2;
      this._launchIntoOrbit(a, wind);
      this.audio.playDemolitionSnippet(0.95);
    }
  }

  _damageTruck(a, ef, wind) {
    // EF2+: high-profile trailer tips smoothly onto its side driven by crosswind direction
    if (ef >= 2 && a.damageStage < 1 && wind.norm > 0.38 && a.parts.trailer) {
      a.damageStage = 1;
      const sinR = Math.sin(a.baseRotY);
      const cosR = Math.cos(a.baseRotY);
      const localWz = wind.vec.x * sinR + wind.vec.z * cosR;
      const tipDir = localWz >= 0 ? -1 : 1;

      this._startTopple({
        obj: a.parts.trailer,
        eulerAxis: 'x',
        dir: tipDir,
        initAngle: 0.06,
        maxAngle: Math.PI * 0.48,
        omegaInit: 1.1,
        gravTorque: 10.0,
        windTorque: 3.4,
        onStep: (ang) => {
          a.parts.trailer.position.y = Math.sin(ang) * 0.68;
        },
        onImpact: () => {
          this.tornado.emitBurst('dust', a.basePos, 10);
          this.audio.playDemolitionSnippet(0.85);
        },
      });
    }
    // EF4+: trailer detaches tumbling & whole semi tumbles/lifts
    if (ef >= 4 && a.damageStage < 2 && wind.norm > 0.58) {
      a.damageStage = 2;
      if (a.parts.trailer) {
        this._detachPartIntoPhysics(a.parts.trailer, wind, ef);
      }
      this._launchIntoOrbit(a, wind);
      this.audio.playDemolitionSnippet(1.0);
    }
  }

  _damageBus(a, ef, wind, dt) {
    if (ef >= 3 && wind.norm > 0.44) {
      if (a.damageStage === 0) {
        a.damageStage = 1;
        this.audio.playDemolitionSnippet(0.9);
      }
      if (ef < 5) {
        a.root.position.x += wind.vec.x * dt * 0.42;
        a.root.position.z += wind.vec.z * dt * 0.42;
        a.root.rotation.x += dt * 4.2;
        a.root.rotation.y += dt * 1.8;
        if (this._isOutOfBounds(a.root.position)) {
          this._transitionOffEdge(a, wind);
          return;
        }
        this.enforceTerrainClearance(a);
      }
    }
    if (ef >= 5 && wind.norm > 0.62) {
      a.damageStage = 2;
      this._launchIntoOrbit(a, wind);
      this.audio.playDemolitionSnippet(1.05);
    }
  }

  _damageCow(a, ef, wind, dt) {
    if (ef <= 2 && wind.norm > 0.3) {
      a.root.rotation.y += dt * 1.8;
    }
    if (ef >= 3 && wind.norm > 0.45) {
      a.damageStage = 1;
      this._launchIntoOrbit(a, wind);
    }
  }

  _damageHayBale(a, ef, wind, dt) {
    if (wind.norm > 0.22) {
      a.damageStage = 1;
      a.root.position.x += wind.vec.x * dt * 1.45;
      a.root.position.z += wind.vec.z * dt * 1.45;
      a.root.rotation.z -= dt * 6.5;
      a.root.rotation.y += dt * 2.5;
      if (this._isOutOfBounds(a.root.position)) {
        this._transitionOffEdge(a, wind);
        return;
      }
      this.enforceTerrainClearance(a);
      if (ef >= 2 && wind.norm > 0.5) {
        this._launchIntoOrbit(a, wind);
      }
    }
  }

  _damageTree(a, ef, wind, dt) {
    // EF1: organic bending into local wind direction + leaf shedding
    if (a.damageStage === 0 && a.parts.upper) {
      const axis = this._localHorizontalFallAxis(a, wind);
      const bend = clamp(wind.norm * 0.45, 0, 0.42);
      a.parts.upper.quaternion.setFromAxisAngle(axis, bend);
      if (a.type === 'oak_tree' && Math.random() < wind.norm * dt * 7) {
        this.tornado.emitBurst('leaf', a.basePos.clone().add(new THREE.Vector3(0, 3.0, 0)), 3);
      }
    }
    // EF2–3: smooth hinged snap & gravity fall in varied local wind direction
    if (ef >= 2 && a.damageStage < 2 && wind.norm > 0.44 && a.parts.upper) {
      a.damageStage = 2;
      const axis = this._localHorizontalFallAxis(a, wind);
      this._startTopple({
        obj: a.parts.upper,
        axis,
        dir: 1,
        initAngle: 0.22,
        maxAngle: 1.36,
        omegaInit: 0.95 + Math.random() * 0.5,
        gravTorque: 10.5,
        windTorque: 3.0,
        onImpact: () => {
          this.tornado.emitBurst('leaf', a.basePos.clone().add(new THREE.Vector3(0, 1.2, 0)), 14);
          this.tornado.emitBurst('dust', a.basePos, 6);
        },
      });
      this.tornado.emitBurst('leaf', a.basePos.clone().add(new THREE.Vector3(0, 2.8, 0)), 10);
      this.tornado.emitBurst('plank', a.basePos.clone().add(new THREE.Vector3(0, 1.2, 0)), 5, 0x5c3d28);
      this.audio.playDemolitionSnippet(0.7);
    }
    // EF4+: upper trunk & canopy wrench free into tornado orbit!
    if (ef >= 4 && a.damageStage < 3 && wind.norm > 0.6) {
      a.damageStage = 3;
      if (a.parts.upper) {
        this._detachPartIntoPhysics(a.parts.upper, wind, ef);
      }
      this.tornado.emitBurst('leaf', a.basePos.clone().add(new THREE.Vector3(0, 2.5, 0)), 16);
      this.audio.playDemolitionSnippet(0.95);
    }
  }

  _damagePowerPole(a, ef, wind, dt) {
    // EF2+: leans smoothly into local wind while emitting blue electric arcs
    if (ef >= 2 && a.damageStage < 1 && wind.norm > 0.35 && a.parts.upper) {
      a.damageStage = 1;
      a._poleAxis = this._localHorizontalFallAxis(a, wind);
      a._poleLean = 0.05;
      this.tornado.emitElectricArc(a.basePos.clone().add(new THREE.Vector3(0, 4.2, 0)), 0.95);
      this.audio.playPowerZap();
    }
    if (a.damageStage === 1 && ef >= 2 && wind.norm > 0.35) {
      if (a.parts.upper && a._poleAxis) {
        a._poleLean = lerp(a._poleLean || 0.05, 0.36, dt * 4.5);
        a.parts.upper.quaternion.setFromAxisAngle(a._poleAxis, a._poleLean);
      }
      a.sparkTimer -= dt;
      if (a.sparkTimer <= 0) {
        a.sparkTimer = 0.28;
        this.tornado.emitElectricArc(a.basePos.clone().add(new THREE.Vector3(0, 4.1, 0)), 0.75);
      }
    }
    // EF3+ (or direct core hit at EF2): smooth hinged snap & gravity fall with intense blue arcs
    if (((ef >= 3 && wind.norm > 0.45) || (ef === 2 && wind.norm > 0.72)) && a.damageStage < 2 && a.parts.upper) {
      a.damageStage = 2;
      const axis = a._poleAxis || this._localHorizontalFallAxis(a, wind);
      this._startTopple({
        obj: a.parts.upper,
        axis,
        dir: 1,
        initAngle: a._poleLean || 0.2,
        maxAngle: 1.40,
        omegaInit: 1.15,
        gravTorque: 11.2,
        windTorque: 3.2,
        onImpact: () => {
          this.tornado.emitElectricArc(a.basePos.clone().add(new THREE.Vector3(0, 0.8, 0)), 1.0);
        },
      });
      this.tornado.emitElectricArc(a.basePos.clone().add(new THREE.Vector3(0, 4.0, 0)), 1.35);
      this.audio.playPowerZap();
      this.audio.playDemolitionSnippet(0.75);
    }
  }

  enforceTerrainClearance(a) {
    if (this._isOutOfBounds(a.root.position)) return;
    const c = a.localCenter;
    const h = a.localHalf;
    if (!c || !h) return;
    a.root.updateMatrix();
    const m = a.root.matrix.elements;
    const worldCenterY = m[1] * c.x + m[5] * c.y + m[9] * c.z + m[13];
    const worldHalfY = Math.abs(m[1]) * h.x + Math.abs(m[5]) * h.y + Math.abs(m[9]) * h.z;
    const lowestY = worldCenterY - worldHalfY;
    const groundY = this.terrain.getTerrainHeight(a.root.position.x, a.root.position.z) + 0.04;
    if (lowestY < groundY) {
      a.root.position.y += groundY - lowestY;
    }
  }

  _launchIntoOrbit(a, wind) {
    if (a.airborne) return;
    a.airborne = true;
    a.settled = false;
    a.vel.copy(wind.vec).multiplyScalar(0.85);
    a.vel.y = 7.5 + this.efLevel * 1.9;
    a.angVel.set(
      (Math.random() - 0.5) * 5,
      (Math.random() - 0.5) * 6,
      (Math.random() - 0.5) * 5
    );
    const h = a.localHalf;
    const clearR = h ? Math.hypot(h.x, h.y, h.z) : 1.5;
    a.orbitR = 2.6 + Math.random() * (EF_DATA[this.efLevel].funnelBaseR * 1.25);
    a.orbitH = Math.max(clearR + 3.8, 4.5 + Math.random() * 8.5);
    a.orbitAngle = Math.atan2(
      a.root.position.z - this.tornado.funnelPos.z,
      a.root.position.x - this.tornado.funnelPos.x
    );
    a.root.position.y += 1.2;
  }

  _stepAirborneAsset(a, dt) {
    if (a.fadedOut) return;
    const funnelActive = this.tornado.visible && this.tornado.touchdown > 0.3;
    const dist = Math.hypot(
      a.root.position.x - this.tornado.funnelPos.x,
      a.root.position.z - this.tornado.funnelPos.z
    );
    const maxR = EF_DATA[this.efLevel].influenceR * 1.35;

    if (funnelActive && dist < maxR) {
      a.orbitAngle -= dt * (2.6 + this.efLevel * 0.65);
      const targetX = this.tornado.funnelPos.x + Math.cos(a.orbitAngle) * a.orbitR;
      const targetZ = this.tornado.funnelPos.z + Math.sin(a.orbitAngle) * a.orbitR;
      const targetY = this.tornado.funnelPos.y + a.orbitH + Math.sin(a.orbitAngle * 2) * 1.2;

      a.root.position.x = lerp(a.root.position.x, targetX, dt * 3.2);
      a.root.position.z = lerp(a.root.position.z, targetZ, dt * 3.2);
      a.root.position.y = lerp(a.root.position.y, targetY, dt * 2.8);

      a.vel.set(
        (targetX - a.root.position.x) * 2.2,
        1.5,
        (targetZ - a.root.position.z) * 2.2
      );
      a.root.rotation.x += a.angVel.x * dt;
      a.root.rotation.y += a.angVel.y * dt;
      a.root.rotation.z += a.angVel.z * dt;
      this.enforceTerrainClearance(a);
    } else {
      const outOfBounds = this._isOutOfBounds(a.root.position);
      if (!a.settled || outOfBounds) {
        a.settled = false;
        a.vel.y -= 20 * dt;
        a.root.position.addScaledVector(a.vel, dt);
        a.root.rotation.x += a.angVel.x * dt;
        a.root.rotation.y += a.angVel.y * dt;
        a.root.rotation.z += a.angVel.z * dt;

        if (outOfBounds) {
          a.fade = (a.fade ?? 1) - dt * 1.35;
          this._applyFade(a.root, a.fade);
          if (a.fade <= 0) {
            a.root.visible = false;
            a.fadedOut = true;
            a.settled = true;
            this._disposeFadeMaterials(a.root);
          }
        } else {
          const prevY = a.root.position.y;
          this.enforceTerrainClearance(a);
          if (a.root.position.y > prevY + 0.001) {
            if (Math.abs(a.vel.y) > 4.5) {
              a.vel.y *= -0.25;
              a.vel.x *= 0.55;
              a.vel.z *= 0.55;
            } else {
              a.vel.set(0, 0, 0);
              a.angVel.set(0, 0, 0);
              a.settled = true;
            }
          }
        }
      }
    }
  }

  _stepDynamicObject(obj, state, dt, grav = 16) {
    if (state.fadedOut) return;
    const outOfBounds = this._isOutOfBounds(obj.position);
    if (!outOfBounds) {
      const minY = this.terrain.getTerrainHeight(obj.position.x, obj.position.z) + 0.42;
      if (obj.position.y <= minY && state.vel.y <= 0) {
        return;
      }
    }
    state.vel.y -= grav * dt;
    obj.position.addScaledVector(state.vel, dt);
    obj.rotation.x += state.angVel.x * dt;
    obj.rotation.y += state.angVel.y * dt;
    obj.rotation.z += state.angVel.z * dt;

    if (outOfBounds) {
      state.fade = (state.fade ?? 1) - dt * 1.35;
      this._applyFade(obj, state.fade);
      if (state.fade <= 0) {
        obj.visible = false;
        state.fadedOut = true;
        this._disposeFadeMaterials(obj);
      }
    } else {
      const gy = this.terrain.getTerrainHeight(obj.position.x, obj.position.z) + 0.42;
      if (obj.position.y < gy) {
        obj.position.y = gy;
        state.vel.set(0, 0, 0);
        state.angVel.set(0, 0, 0);
      }
    }
  }
}
