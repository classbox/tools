import * as THREE from 'three';
import { CSS2DObject } from 'three/addons/renderers/CSS2DRenderer.js';
import { WORLD_HALF, EF_DATA, clamp, lerp, smoothstep } from './constants.js';

const MAX_DEBRIS = 850;
const MAX_SPARKS = 180;

/**
 * Multi-shell GLSL Tornado Funnel, swirling dust collar, Rankine vortex wind field,
 * instanced debris/leaves/shingles/sparks particle system, and 3D CSS2D labels.
 */
export class TornadoSystem {
  constructor(scene, terrain) {
    this.scene = scene;
    this.terrain = terrain;

    this.group = new THREE.Group();
    scene.add(this.group);

    this.funnelPos = new THREE.Vector3(0, 0, 0);
    this.touchdown = 0;       // 0 = retracted in cloud, 1 = full ground contact
    this.visible = false;
    this.efLevel = 3;
    this.currentKmh = 0;

    // Brief touchdown EF pill timer (shows ~2.6s at touchdown then fades away)
    this.calloutShown = false;
    this.calloutTimer = 0;
    this.calloutDuration = 2.8;

    this._buildFunnelMeshes();
    this._buildDebrisPool();
    this._buildElectricVfx();
    this._buildLabels();

    this._windResult = { vec: new THREE.Vector3(), dist: 0, kmh: 0, norm: 0 };
    this._dustOrigin = new THREE.Vector3();
  }

  _buildFunnelMeshes() {
    this.funnelRoot = new THREE.Group();
    this.funnelRoot.visible = false;
    this.group.add(this.funnelRoot);

    // Tapered normalized cylinder (y = 0 at ground -> y = 1 at cloud base)
    const makeFunnelShader = (isInner) =>
      new THREE.ShaderMaterial({
        transparent: true,
        depthWrite: false,
        side: THREE.DoubleSide,
        uniforms: {
          uTime: { value: 0 },
          uBaseR: { value: 3.2 },
          uTopR: { value: 11.0 },
          uHeight: { value: 27.5 },
          uTouchdown: { value: 0 },
          uSwayAmp: { value: 0.7 },
          uEfNorm: { value: 0.5 },
          uFlash: { value: 0 },
          uInner: { value: isInner ? 1.0 : 0.0 },
        },
        vertexShader: /* glsl */`
          uniform float uTime, uBaseR, uTopR, uHeight, uTouchdown, uSwayAmp;
          varying vec2 vUv;
          varying vec3 vNormalW;
          varying vec3 vViewDir;

          void main() {
            vUv = uv;
            float h = clamp(position.y, 0.0, 1.0);

            // Funnel descends downward from y = uHeight as uTouchdown goes 0 -> 1
            float topY = uHeight;
            float bottomY = mix(uHeight * 0.88, 0.0, uTouchdown);
            float worldY = mix(bottomY, topY, h);

            // Classic trumpet flare near cloud top + tight suction column below
            float flare = pow(h, 2.3);
            float r = mix(uBaseR, uTopR, flare);
            if (h < 0.08) {
              r *= mix(1.22, 1.0, h / 0.08);
            }
            // Pinch tip when descending/retracting
            if (uTouchdown < 0.96) {
              float tip = smoothstep(0.0, 0.25, h);
              r *= mix(0.18 + uTouchdown * 0.82, 1.0, tip);
            }

            // S-curve organic rope/wedge sway
            float swayPhase = uTime * 2.1 - h * 5.2;
            float swayEnv = sin(h * 3.14159) * uSwayAmp * (1.15 - uTouchdown * 0.2);
            vec2 sway = vec2(cos(swayPhase), sin(swayPhase * 0.83)) * swayEnv;

            vec3 pos = vec3(
              position.x * r + sway.x,
              worldY,
              position.z * r + sway.y
            );

            // Spiral surface ripple
            float ang = atan(position.z, position.x);
            float ripple = sin(ang * 4.0 + h * 12.0 - uTime * 11.0) * 0.14 * mix(0.25, 0.7, h);
            pos.x += normalize(vec2(position.x, position.z) + 1e-4).x * ripple;
            pos.z += normalize(vec2(position.x, position.z) + 1e-4).y * ripple;

            vec4 worldPos = modelMatrix * vec4(pos, 1.0);
            vNormalW = normalize(mat3(modelMatrix) * normal);
            vViewDir = normalize(cameraPosition - worldPos.xyz);
            gl_Position = projectionMatrix * viewMatrix * worldPos;
          }
        `,
        fragmentShader: /* glsl */`
          uniform float uTime, uTouchdown, uEfNorm, uFlash, uInner;
          varying vec2 vUv;
          varying vec3 vNormalW;
          varying vec3 vViewDir;

          float hash(vec2 p) {
            return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453123);
          }

          float noise(vec2 p) {
            vec2 i = floor(p);
            vec2 f = fract(p);
            vec2 u = f * f * (3.0 - 2.0 * f);
            return mix(
              mix(hash(i), hash(i + vec2(1.0, 0.0)), u.x),
              mix(hash(i + vec2(0.0, 1.0)), hash(i + vec2(1.0, 1.0)), u.x),
              u.y
            );
          }

          void main() {
            float h = vUv.y;
            float spinSpeed = mix(2.2, 4.4, uEfNorm);
            vec2 suv = vec2(vUv.x * 6.0 + h * 2.6 - uTime * spinSpeed, h * 7.0 - uTime * 1.4);
            float n = noise(suv) * 0.6 + noise(suv * 2.3 + vec2(uTime * 1.5, 0.0)) * 0.4;

            vec3 darkCore = vec3(0.14, 0.17, 0.19);
            vec3 vaporCol = vec3(0.56, 0.64, 0.67);
            vec3 stormGreen = vec3(0.26, 0.37, 0.34);

            vec3 col = mix(darkCore, mix(vaporCol, stormGreen, 0.45), n * 0.78 + (1.0 - uInner) * 0.25);
            col += vec3(0.55, 0.75, 0.95) * uFlash * 0.55;

            float ndv = abs(dot(normalize(vNormalW), normalize(vViewDir)));
            float edgeFade = smoothstep(0.06, 0.48, ndv);
            float endsFade = smoothstep(0.0, 0.07, h) * (1.0 - smoothstep(0.9, 1.0, h));

            float alphaBase = mix(0.46, 0.84, uInner) * (0.65 + n * 0.35);
            float alpha = alphaBase * edgeFade * endsFade * smoothstep(0.02, 0.22, uTouchdown);
            gl_FragColor = vec4(col, clamp(alpha, 0.0, 0.92));
          }
        `,
      });

    // Unit cylinder from y = 0..1, radius = 1
    const cylGeo = new THREE.CylinderGeometry(1, 1, 1, 32, 32, true);
    cylGeo.translate(0, 0.5, 0);

    this.innerMat = makeFunnelShader(true);
    this.outerMat = makeFunnelShader(false);

    this.innerMesh = new THREE.Mesh(cylGeo, this.innerMat);
    this.outerMesh = new THREE.Mesh(cylGeo, this.outerMat);
    this.outerMesh.scale.set(1.22, 1.0, 1.22);
    this.funnelRoot.add(this.innerMesh, this.outerMesh);

    // Swirling ground dust collar
    this.collarMat = new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      side: THREE.DoubleSide,
      uniforms: {
        uTime: { value: 0 },
        uOpacity: { value: 0 },
      },
      vertexShader: /* glsl */`
        varying vec2 vUv;
        void main() {
          vUv = uv;
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        }
      `,
      fragmentShader: /* glsl */`
        uniform float uTime, uOpacity;
        varying vec2 vUv;
        void main() {
          float angle = vUv.x * 6.28318;
          float swirl = sin(angle * 5.0 - uTime * 9.0 + vUv.y * 5.0) * 0.5 + 0.5;
          float band = smoothstep(0.0, 0.25, vUv.y) * (1.0 - smoothstep(0.45, 1.0, vUv.y));
          vec3 col = mix(vec3(0.32, 0.24, 0.16), vec3(0.54, 0.45, 0.34), swirl);
          float alpha = band * (0.45 + 0.55 * swirl) * uOpacity;
          gl_FragColor = vec4(col, alpha);
        }
      `,
    });
    const collarGeo = new THREE.CylinderGeometry(1.75, 0.95, 1.0, 28, 1, true);
    collarGeo.translate(0, 0.5, 0);
    this.collarMesh = new THREE.Mesh(collarGeo, this.collarMat);
    this.funnelRoot.add(this.collarMesh);
  }

  _buildDebrisPool() {
    const geo = new THREE.BoxGeometry(0.42, 0.14, 0.28);
    const mat = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      roughness: 0.72,
      metalness: 0.08,
    });
    this.debrisMesh = new THREE.InstancedMesh(geo, mat, MAX_DEBRIS);
    this.debrisMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.debrisMesh.frustumCulled = false;
    this.scene.add(this.debrisMesh);

    this.particles = [];
    this.nextParticle = 0;
    this._dummy = new THREE.Object3D();
    this._color = new THREE.Color();

    for (let i = 0; i < MAX_DEBRIS; i++) {
      this.particles.push({
        active: false,
        kind: 'dust',
        pos: new THREE.Vector3(),
        vel: new THREE.Vector3(),
        rot: new THREE.Euler(),
        rotVel: new THREE.Vector3(),
        scale: new THREE.Vector3(1, 1, 1),
        life: 0,
        maxLife: 1,
        color: 0xffffff,
      });
      this._dummy.scale.set(0, 0, 0);
      this._dummy.updateMatrix();
      this.debrisMesh.setMatrixAt(i, this._dummy.matrix);
      this.debrisMesh.setColorAt(i, this._color.setHex(0xffffff));
    }
    this.debrisMesh.instanceMatrix.needsUpdate = true;
    if (this.debrisMesh.instanceColor) this.debrisMesh.instanceColor.needsUpdate = true;
  }

  _buildElectricVfx() {
    // Dedicated HDR neon blue-white spark streak pool (triggers UnrealBloom glow!)
    const sparkGeo = new THREE.BoxGeometry(0.08, 0.08, 0.72);
    const sparkMat = new THREE.MeshBasicMaterial({
      color: 0xffffff,
      toneMapped: false,
    });
    this.sparkMesh = new THREE.InstancedMesh(sparkGeo, sparkMat, MAX_SPARKS);
    this.sparkMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.sparkMesh.frustumCulled = false;
    this.scene.add(this.sparkMesh);

    this.sparks = [];
    this.nextSpark = 0;
    this._sparkDummy = new THREE.Object3D();
    this._sparkCol = new THREE.Color();
    this._sparkTarget = new THREE.Vector3();

    for (let i = 0; i < MAX_SPARKS; i++) {
      this.sparks.push({
        active: false,
        pos: new THREE.Vector3(),
        vel: new THREE.Vector3(),
        life: 0,
        maxLife: 0.5,
        hdr: [1.6, 3.4, 5.8],
      });
      this._sparkDummy.scale.set(0, 0, 0);
      this._sparkDummy.updateMatrix();
      this.sparkMesh.setMatrixAt(i, this._sparkDummy.matrix);
      this.sparkMesh.setColorAt(i, this._sparkCol.setRGB(1.6, 3.4, 5.8));
    }
    this.sparkMesh.instanceMatrix.needsUpdate = true;
    if (this.sparkMesh.instanceColor) this.sparkMesh.instanceColor.needsUpdate = true;

    // Electric blue flash light at pole/wire failure location
    this.electricLight = new THREE.PointLight(0x38bdf8, 0, 36, 1.4);
    this.scene.add(this.electricLight);
    this.electricFlashTimer = 0;
    this.electricFlashPeak = 0;

    // Jagged 3D blue electric arc bolts pool
    this.arcBolts = [];
    this.arcMat = new THREE.LineBasicMaterial({
      color: new THREE.Color(1.4, 3.4, 6.0),
      toneMapped: false,
      transparent: true,
      opacity: 1.0,
    });
  }

  /**
   * Emits vivid glowing blue sparks, jagged electric arcs, and a bright cyan-blue flash light.
   */
  emitElectricArc(origin, intensity = 1.0) {
    const count = Math.round(18 + intensity * 14);
    for (let i = 0; i < count; i++) {
      const s = this.sparks[this.nextSpark];
      this.nextSpark = (this.nextSpark + 1) % MAX_SPARKS;

      s.active = true;
      s.pos.set(
        origin.x + (Math.random() - 0.5) * 0.8,
        origin.y + (Math.random() - 0.5) * 0.6,
        origin.z + (Math.random() - 0.5) * 0.8
      );
      const ang = Math.random() * Math.PI * 2;
      const spd = 6 + Math.random() * 14;
      s.vel.set(Math.cos(ang) * spd, 2 + Math.random() * 9, Math.sin(ang) * spd);
      s.maxLife = 0.32 + Math.random() * 0.48;
      s.life = s.maxLife;
      // Mix electric cyan-blue and hot white-blue core sparks
      s.hdr = Math.random() > 0.35 ? [1.6, 3.4, 6.0] : [3.2, 4.5, 6.2];
    }

    // Spike cyan-blue point light flash
    this.electricLight.position.copy(origin);
    this.electricFlashPeak = Math.max(this.electricFlashPeak, 52 * intensity);
    this.electricFlashTimer = Math.max(this.electricFlashTimer, 0.42);

    // Spawn 2 jagged branching blue arc bolts
    for (let b = 0; b < 2; b++) {
      const verts = [];
      let cx = origin.x;
      let cy = origin.y;
      let cz = origin.z;
      const dirX = (Math.random() - 0.5) * 1.4;
      const dirY = -0.3 + (Math.random() - 0.5) * 0.9;
      const dirZ = (Math.random() - 0.5) * 1.4;

      for (let seg = 0; seg < 6; seg++) {
        const nx = cx + dirX + (Math.random() - 0.5) * 1.1;
        const ny = cy + dirY + (Math.random() - 0.5) * 0.9;
        const nz = cz + dirZ + (Math.random() - 0.5) * 1.1;
        verts.push(cx, cy, cz, nx, ny, nz);
        if (seg === 2) {
          verts.push(nx, ny, nz, nx + (Math.random() - 0.5) * 1.8, ny - 0.9, nz + (Math.random() - 0.5) * 1.8);
        }
        cx = nx;
        cy = ny;
        cz = nz;
      }

      const geo = new THREE.BufferGeometry();
      geo.setAttribute('position', new THREE.Float32BufferAttribute(verts, 3));
      const mat = this.arcMat.clone();
      const line = new THREE.LineSegments(geo, mat);
      this.scene.add(line);
      this.arcBolts.push({ line, life: 0.28 + Math.random() * 0.16, maxLife: 0.44 });
    }
  }

  _buildLabels() {
    const makeLbl = (text, cls = '') => {
      const div = document.createElement('div');
      div.className = `lbl3d ${cls}`;
      div.textContent = text;
      const obj = new CSS2DObject(div);
      obj.visible = false;
      return obj;
    };

    this.funnelLabel = makeLbl('EF3 · 245 km/h', 'ef-callout ef-3');
    this.funnelLabel.position.set(0, 12.5, 0);
    this.funnelRoot.add(this.funnelLabel);
  }

  resetCallout() {
    this.calloutShown = false;
    this.calloutTimer = 0;
    this.funnelLabel.visible = false;
    this.funnelLabel.element.style.opacity = '0';
  }

  clearDebris() {
    for (let i = 0; i < MAX_DEBRIS; i++) {
      this.particles[i].active = false;
      this._dummy.scale.set(0, 0, 0);
      this._dummy.updateMatrix();
      this.debrisMesh.setMatrixAt(i, this._dummy.matrix);
    }
    this.debrisMesh.instanceMatrix.needsUpdate = true;

    if (this.sparkMesh) {
      for (let i = 0; i < MAX_SPARKS; i++) {
        this.sparks[i].active = false;
        this._sparkDummy.scale.set(0, 0, 0);
        this._sparkDummy.updateMatrix();
        this.sparkMesh.setMatrixAt(i, this._sparkDummy.matrix);
      }
      this.sparkMesh.instanceMatrix.needsUpdate = true;
    }
    if (this.electricLight) {
      this.electricLight.intensity = 0;
      this.electricFlashTimer = 0;
      this.electricFlashPeak = 0;
    }
    if (this.arcBolts) {
      for (const ab of this.arcBolts) {
        this.scene.remove(ab.line);
        ab.line.geometry.dispose();
        ab.line.material.dispose();
      }
      this.arcBolts = [];
    }
  }

  /**
   * Spawns a burst of instanced debris particles (leaf, plank, shingle, dust, or spark).
   */
  emitBurst(kind, origin, count = 16, customColor = null) {
    for (let i = 0; i < count; i++) {
      const p = this.particles[this.nextParticle];
      this.nextParticle = (this.nextParticle + 1) % MAX_DEBRIS;

      p.active = true;
      p.kind = kind;
      p.pos.set(
        origin.x + (Math.random() - 0.5) * 1.8,
        origin.y + Math.random() * 1.4,
        origin.z + (Math.random() - 0.5) * 1.8
      );
      p.rot.set(Math.random() * 6, Math.random() * 6, Math.random() * 6);
      p.rotVel.set(
        (Math.random() - 0.5) * 12,
        (Math.random() - 0.5) * 12,
        (Math.random() - 0.5) * 12
      );

      if (kind === 'leaf') {
        p.color = customColor ?? (Math.random() > 0.4 ? 0x3b8c3a : 0x65a30d);
        p.scale.set(0.55, 0.25, 0.55);
        p.maxLife = 2.6 + Math.random() * 2.2;
        p.vel.set((Math.random() - 0.5) * 5, 2 + Math.random() * 4, (Math.random() - 0.5) * 5);
      } else if (kind === 'shingle') {
        p.color = customColor ?? 0x475569;
        p.scale.set(0.95, 0.35, 0.95);
        p.maxLife = 3.0 + Math.random() * 2.4;
        p.vel.set((Math.random() - 0.5) * 8, 3 + Math.random() * 6, (Math.random() - 0.5) * 8);
      } else if (kind === 'plank') {
        p.color = customColor ?? (Math.random() > 0.35 ? 0xb47b48 : 0xe2e8f0);
        p.scale.set(2.3, 0.55, 0.72);
        p.maxLife = 3.4 + Math.random() * 2.6;
        p.vel.set((Math.random() - 0.5) * 10, 4 + Math.random() * 7, (Math.random() - 0.5) * 10);
      } else if (kind === 'spark') {
        p.color = Math.random() > 0.4 ? 0x7dd3fc : 0xfef08a;
        p.scale.set(0.55, 0.55, 0.55);
        p.maxLife = 0.45 + Math.random() * 0.45;
        p.vel.set((Math.random() - 0.5) * 14, 2 + Math.random() * 8, (Math.random() - 0.5) * 14);
      } else {
        // Dust
        p.color = Math.random() > 0.5 ? 0x6b533b : 0x4a3b2a;
        p.scale.set(1.2, 1.8, 1.2);
        p.maxLife = 1.6 + Math.random() * 1.4;
        p.vel.set((Math.random() - 0.5) * 5, 1.5 + Math.random() * 4, (Math.random() - 0.5) * 5);
      }
      p.life = p.maxLife;
      this.debrisMesh.setColorAt(this.nextParticle === 0 ? MAX_DEBRIS - 1 : this.nextParticle - 1, this._color.setHex(p.color));
    }
    if (this.debrisMesh.instanceColor) {
      this.debrisMesh.instanceColor.needsUpdate = true;
    }
  }

  /**
   * Computes Rankine vortex tangential + radial inflow + updraft wind vector at `worldPos`,
   * plus local wind speed in km/h. Reuses a pre-allocated result object (zero GC pressure).
   */
  getWindAt(worldPos, efLevel) {
    const ef = EF_DATA[efLevel] || EF_DATA[3];
    const res = this._windResult;
    if (!this.visible || this.touchdown <= 0.15) {
      res.vec.set(0, 0, 0);
      res.dist = 999;
      res.kmh = 0;
      res.norm = 0;
      return res;
    }

    const dx = worldPos.x - this.funnelPos.x;
    const dz = worldPos.z - this.funnelPos.z;
    const r = Math.hypot(dx, dz);
    const coreR = Math.max(1.4, ef.funnelBaseR * 1.05);
    const maxR = ef.influenceR;

    if (r > maxR) {
      res.vec.set(0, 0, 0);
      res.dist = r;
      res.kmh = 0;
      res.norm = 0;
      return res;
    }

    let profile;
    if (r <= coreR) {
      profile = 0.45 + 0.55 * (r / coreR);
    } else {
      profile = Math.pow(coreR / r, 0.92) * (1 - smoothstep(maxR * 0.65, maxR, r));
    }

    const strength = profile * this.touchdown;
    const invR = 1 / Math.max(0.25, r);
    const radX = -dx * invR;
    const radZ = -dz * invR;
    const tanX = dz * invR;
    const tanZ = -dx * invR;

    const tangWeight = 1.0 * ef.windScale * strength;
    const inflowWeight = 0.42 * ef.windScale * strength;
    const upWeight = (r < coreR * 1.4 ? 1.15 : 0.35) * ef.windScale * strength;

    res.vec.set(
      tanX * tangWeight + radX * inflowWeight,
      upWeight,
      tanZ * tangWeight + radZ * inflowWeight
    );
    res.dist = r;
    res.kmh = Math.round(ef.peakKmh * clamp(profile * this.touchdown, 0, 1));
    res.norm = clamp(strength, 0, 1);
    return res;
  }

  update(dt, elapsed, phase, efLevel, labelsEnabled, lightningFlash) {
    const ef = EF_DATA[efLevel] || EF_DATA[3];
    this.efLevel = efLevel;

    this.funnelRoot.visible = this.visible;
    this.funnelRoot.position.copy(this.funnelPos);

    if (this.visible && this.touchdown > 0.02) {
      const h = 26.8;
      this.innerMat.uniforms.uTime.value = elapsed;
      this.innerMat.uniforms.uBaseR.value = ef.funnelBaseR * 0.78;
      this.innerMat.uniforms.uTopR.value = ef.funnelTopR * 0.85;
      this.innerMat.uniforms.uHeight.value = h;
      this.innerMat.uniforms.uTouchdown.value = this.touchdown;
      this.innerMat.uniforms.uSwayAmp.value = ef.swayAmp;
      this.innerMat.uniforms.uEfNorm.value = (efLevel - 1) / 4;
      this.innerMat.uniforms.uFlash.value = lightningFlash;

      this.outerMat.uniforms.uTime.value = elapsed * 1.07;
      this.outerMat.uniforms.uBaseR.value = ef.funnelBaseR;
      this.outerMat.uniforms.uTopR.value = ef.funnelTopR;
      this.outerMat.uniforms.uHeight.value = h;
      this.outerMat.uniforms.uTouchdown.value = this.touchdown;
      this.outerMat.uniforms.uSwayAmp.value = ef.swayAmp;
      this.outerMat.uniforms.uEfNorm.value = (efLevel - 1) / 4;
      this.outerMat.uniforms.uFlash.value = lightningFlash;

      // Ground dust collar on touchdown
      const collarActive = smoothstep(0.55, 1.0, this.touchdown);
      this.collarMesh.visible = collarActive > 0.02;
      const collarR = ef.funnelBaseR * 1.45;
      this.collarMesh.scale.set(collarR, 2.4 + efLevel * 0.65, collarR);
      this.collarMat.uniforms.uTime.value = elapsed;
      this.collarMat.uniforms.uOpacity.value = collarActive * 0.78;

      // Ambient continuous dust collar particle emission
      if (collarActive > 0.35 && Math.random() < 0.75) {
        const ang = Math.random() * Math.PI * 2;
        const rad = ef.funnelBaseR * (0.7 + Math.random() * 0.9);
        this._dustOrigin.set(
          this.funnelPos.x + Math.cos(ang) * rad,
          this.funnelPos.y + 0.3,
          this.funnelPos.z + Math.sin(ang) * rad
        );
        this.emitBurst('dust', this._dustOrigin, 1 + Math.floor(efLevel * 0.7));
      }

      // Brief EF-proportional touchdown pill (pops up at touchdown, fades out after ~2.8s)
      const showLbl = Boolean(labelsEnabled) && this.visible;

      if (this.touchdown >= 0.82 && !this.calloutShown && phase >= 2 && phase <= 3) {
        this.calloutShown = true;
        this.calloutTimer = 0;
      }

      if (this.calloutShown && this.calloutTimer < this.calloutDuration && showLbl) {
        this.calloutTimer += dt;
        const fadeOut = 1.0 - smoothstep(this.calloutDuration - 0.65, this.calloutDuration, this.calloutTimer);
        this.funnelLabel.visible = fadeOut > 0.02;
        this.funnelLabel.element.className = `lbl3d ef-callout ef-${efLevel}`;
        this.funnelLabel.element.textContent = `🌪️ EF${efLevel} · ${ef.peakKmh} km/h`;
        this.funnelLabel.element.style.opacity = String(fadeOut);
      } else {
        this.funnelLabel.visible = false;
      }
      this.currentKmh = Math.round(ef.peakKmh * clamp(this.touchdown, 0.2, 1));
    } else {
      this.funnelLabel.visible = false;
      this.collarMesh.visible = false;
      this.currentKmh = 0;
    }

    // Integrate instanced debris particles
    let anyChanged = false;
    const dummy = this._dummy;
    const coreR = ef.funnelBaseR * 1.15;

    for (let i = 0; i < MAX_DEBRIS; i++) {
      const p = this.particles[i];
      if (!p.active) continue;
      anyChanged = true;

      p.life -= dt;
      if (p.life <= 0) {
        p.active = false;
        dummy.scale.set(0, 0, 0);
        dummy.updateMatrix();
        this.debrisMesh.setMatrixAt(i, dummy.matrix);
        continue;
      }

      // Vortex swirl if funnel active
      if (this.visible && this.touchdown > 0.25 && p.kind !== 'spark') {
        const dx = p.pos.x - this.funnelPos.x;
        const dz = p.pos.z - this.funnelPos.z;
        const r = Math.hypot(dx, dz);
        if (r < ef.influenceR * 1.25) {
          const invR = 1 / Math.max(0.35, r);
          const tanX = dz * invR;
          const tanZ = -dx * invR;
          const targetR = coreR * (1.05 + (i % 7) * 0.24);
          const radialPull = (targetR - r) * 1.4;
          const orbitSpeed = (9 + efLevel * 3.8) * this.touchdown;
          p.vel.x = lerp(p.vel.x, tanX * orbitSpeed + (dx * invR) * radialPull, dt * 4.5);
          p.vel.z = lerp(p.vel.z, tanZ * orbitSpeed + (dz * invR) * radialPull, dt * 4.5);
          p.vel.y = lerp(p.vel.y, 4.2 + efLevel * 1.4 - (p.pos.y - this.funnelPos.y) * 0.25, dt * 2.8);
        } else {
          p.vel.y -= 14 * dt;
        }
      } else {
        p.vel.y -= (p.kind === 'spark' ? 18 : 15) * dt;
      }

      p.pos.addScaledVector(p.vel, dt);
      const outOfBounds = Math.abs(p.pos.x) > WORLD_HALF || Math.abs(p.pos.z) > WORLD_HALF;
      if (outOfBounds) {
        p.life -= dt * 2.5;
        if (p.life <= 0) {
          p.active = false;
          dummy.scale.set(0, 0, 0);
          dummy.updateMatrix();
          this.debrisMesh.setMatrixAt(i, dummy.matrix);
          continue;
        }
      } else {
        const floorY = this.terrain.getTerrainHeight(p.pos.x, p.pos.z) + 0.12;
        if (p.pos.y < floorY) {
          p.pos.y = floorY;
          p.vel.y *= -0.25;
          p.vel.x *= 0.72;
          p.vel.z *= 0.72;
        }
      }

      p.rot.x += p.rotVel.x * dt;
      p.rot.y += p.rotVel.y * dt;
      p.rot.z += p.rotVel.z * dt;

      const fade = smoothstep(0, 0.35, p.life / p.maxLife);
      dummy.position.copy(p.pos);
      dummy.rotation.copy(p.rot);
      dummy.scale.copy(p.scale).multiplyScalar(fade);
      dummy.updateMatrix();
      this.debrisMesh.setMatrixAt(i, dummy.matrix);
    }

    if (anyChanged) {
      this.debrisMesh.instanceMatrix.needsUpdate = true;
    }

    // Update HDR blue electric sparks, flicker light, and jagged arcs
    if (this.electricFlashTimer > 0) {
      this.electricFlashTimer = Math.max(0, this.electricFlashTimer - dt);
      const flicker = 0.55 + 0.45 * Math.sin(elapsed * 65);
      this.electricLight.intensity = (this.electricFlashTimer / 0.42) * this.electricFlashPeak * flicker;
      if (this.electricFlashTimer <= 0) this.electricFlashPeak = 0;
    } else if (this.electricLight) {
      this.electricLight.intensity = 0;
    }

    for (let i = this.arcBolts.length - 1; i >= 0; i--) {
      const ab = this.arcBolts[i];
      ab.life -= dt;
      if (ab.life <= 0) {
        this.scene.remove(ab.line);
        ab.line.geometry.dispose();
        ab.line.material.dispose();
        this.arcBolts.splice(i, 1);
      } else {
        ab.line.material.opacity = clamp((ab.life / ab.maxLife) * 1.4, 0, 1);
      }
    }

    let sparksChanged = false;
    const sd = this._sparkDummy;
    const sc = this._sparkCol;
    const st = this._sparkTarget;
    for (let i = 0; i < MAX_SPARKS; i++) {
      const s = this.sparks[i];
      if (!s.active) continue;
      sparksChanged = true;

      s.life -= dt;
      if (s.life <= 0) {
        s.active = false;
        sd.scale.set(0, 0, 0);
        sd.updateMatrix();
        this.sparkMesh.setMatrixAt(i, sd.matrix);
        continue;
      }

      s.vel.y -= 22 * dt;
      s.pos.addScaledVector(s.vel, dt);
      const floorY = this.terrain.getTerrainHeight(s.pos.x, s.pos.z) + 0.08;
      if (s.pos.y < floorY) {
        s.pos.y = floorY;
        s.vel.y = Math.abs(s.vel.y) * 0.45;
        s.vel.x *= 0.72;
        s.vel.z *= 0.72;
      }

      const f = clamp(s.life / s.maxLife, 0, 1);
      sd.position.copy(s.pos);
      st.copy(s.pos).add(s.vel);
      sd.lookAt(st);
      sd.scale.set(0.8 + f * 0.5, 0.8 + f * 0.5, 0.6 + f * 1.1);
      sd.updateMatrix();
      this.sparkMesh.setMatrixAt(i, sd.matrix);
      sc.setRGB(s.hdr[0] * f, s.hdr[1] * f, s.hdr[2] * f);
      this.sparkMesh.setColorAt(i, sc);
    }
    if (sparksChanged) {
      this.sparkMesh.instanceMatrix.needsUpdate = true;
      if (this.sparkMesh.instanceColor) this.sparkMesh.instanceColor.needsUpdate = true;
    }
  }
}
