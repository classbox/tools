import * as THREE from 'three';
import { WORLD_HALF, EF_DATA, clamp, lerp, smoothstep, mulberry32 } from './constants.js';

const C_GRASS = new THREE.Color(0x63a642);
const C_LUSH = new THREE.Color(0x4b8e36);
const C_PASTURE = new THREE.Color(0x8db24d);
const C_HILL = new THREE.Color(0x528238);

/**
 * Manages the 3D sculpted terrain diorama, roads, dynamic ground scour trail,
 * day-to-storm sky dome, lighting, rotating supercell wall cloud, and branching lightning.
 */
export class TerrainSystem {
  constructor(scene) {
    this.scene = scene;
    this.group = new THREE.Group();
    scene.add(this.group);

    this.lightningTimer = 0;
    this.lightningFlash = 0;
    this.lightningBolt = null;

    this._buildSkyAndLights();
    this._buildDioramaTerrain();
    this._buildVegetation();
    this._buildRoads();
    this._buildScourOverlay();
    this._buildWallCloud();
  }

  /**
   * Smooth analytic heightfield:
   * - Flat (0) along Main Street (z near 0), Cross-Road (x near -4), and central town lots
   * - Gently rolling perimeter hills and farm corner rise (0 .. 2.4 units)
   */
  getTerrainHeight(x, z) {
    const distEdge = Math.max(Math.abs(x), Math.abs(z));
    const outerRise = smoothstep(26, 48, distEdge);

    // Gentle hillocks on outer edges, kept flat near the two roads
    const roadFlatZ = smoothstep(5.5, 13.5, Math.abs(z));
    const roadFlatX = smoothstep(5.5, 13.5, Math.abs(x + 4));
    const roadMask = roadFlatZ * roadFlatX;

    const waves =
      Math.sin(x * 0.09 + 0.6) * Math.cos(z * 0.08 - 0.3) * 1.15 +
      Math.sin((x - z) * 0.07) * 0.75 +
      0.9;

    // Slight gentle knoll in the far northwest and northeast corners
    const nwKnoll = Math.exp(-((x + 36) ** 2 + (z + 36) ** 2) / 140) * 1.9;
    const neKnoll = Math.exp(-((x - 36) ** 2 + (z + 34) ** 2) / 160) * 1.5;

    return Math.max(0, (outerRise * waves + nwKnoll + neKnoll) * roadMask);
  }

  isOnRoad(x, z, pad = 0) {
    const onMain = Math.abs(z) <= 3.6 + pad && Math.abs(x) <= WORLD_HALF;
    const onCross = Math.abs(x + 4) <= 3.2 + pad && Math.abs(z) <= WORLD_HALF;
    return onMain || onCross;
  }

  _buildSkyAndLights() {
    this.sunDir = new THREE.Vector3(0.42, 0.62, 0.56).normalize();

    const skyGeo = new THREE.SphereGeometry(240, 36, 22);
    this.skyMat = new THREE.ShaderMaterial({
      side: THREE.BackSide,
      depthWrite: false,
      uniforms: {
        uTopDay: { value: new THREE.Color(0x1f6feb) },
        uMidDay: { value: new THREE.Color(0x7cc4fa) },
        uHorDay: { value: new THREE.Color(0xe6f4ff) },
        uTopStorm: { value: new THREE.Color(0x091213) },
        uMidStorm: { value: new THREE.Color(0x162e27) },
        uHorStorm: { value: new THREE.Color(0x2a473a) },
        uVoidDay: { value: new THREE.Color(0x9bc2e4) },
        uVoidStorm: { value: new THREE.Color(0x040809) },
        uStorm: { value: 0.0 },
        uEfNorm: { value: 0.5 },
        uGreen: { value: 0.0 },
        uFlash: { value: 0.0 },
        uSunDir: { value: this.sunDir },
      },
      vertexShader: /* glsl */`
        varying vec3 vDir;
        void main() {
          vDir = normalize(position);
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        }
      `,
      fragmentShader: /* glsl */`
        uniform vec3 uTopDay, uMidDay, uHorDay, uTopStorm, uMidStorm, uHorStorm, uVoidDay, uVoidStorm, uSunDir;
        uniform float uStorm, uEfNorm, uGreen, uFlash;
        varying vec3 vDir;
        void main() {
          vec3 d = normalize(vDir);
          float h = clamp(d.y + 0.06, 0.0, 1.0);
          float below = smoothstep(0.04, -0.35, d.y);

          vec3 dayCol = mix(uHorDay, uMidDay, smoothstep(0.0, 0.30, h));
          dayCol = mix(dayCol, uTopDay, smoothstep(0.25, 0.85, h));
          dayCol = mix(dayCol, uVoidDay, below);

          vec3 stormCol = mix(uHorStorm, uMidStorm, smoothstep(0.0, 0.28, h));
          stormCol = mix(stormCol, uTopStorm, smoothstep(0.24, 0.82, h));
          stormCol = mix(stormCol, uVoidStorm, below);

          // Eerie hail/supercell green-teal glow band near horizon
          stormCol += vec3(0.03, 0.16, 0.10) * uGreen * (1.0 - smoothstep(0.0, 0.45, h)) * (1.0 - below);

          // Scale overall storm darkness deeper with each EF tier (EF1 -> EF5)
          stormCol *= mix(0.85, 0.26, uEfNorm);

          vec3 col = mix(dayCol, stormCol, uStorm);

          // Sun halo fades out as storm deepens
          float sunAmt = max(dot(d, normalize(uSunDir)), 0.0);
          col += vec3(1.0, 0.90, 0.68) * pow(sunAmt, 14.0) * 0.4 * (1.0 - uStorm * 0.9);
          col += vec3(1.5, 1.35, 1.0) * smoothstep(0.996, 0.9994, sunAmt) * (1.0 - uStorm);

          // Lightning sky illumination
          col += vec3(0.55, 0.72, 0.95) * uFlash * (0.45 + 0.55 * (1.0 - h));
          gl_FragColor = vec4(col, 1.0);
        }
      `,
    });
    const skyMesh = new THREE.Mesh(skyGeo, this.skyMat);
    skyMesh.frustumCulled = false;
    this.scene.add(skyMesh);

    this.dayFogColor = new THREE.Color(0xcce7f8);
    this.stormFogColor = new THREE.Color(0x274038);
    this.ef5VoidFogColor = new THREE.Color(0x081011);
    this._curStormFog = new THREE.Color();
    this.scene.fog = new THREE.FogExp2(this.dayFogColor.getHex(), 0.0032);

    this.hemiLight = new THREE.HemisphereLight(0xdff2ff, 0x4f6834, 1.05);
    this.scene.add(this.hemiLight);

    this.sunLight = new THREE.DirectionalLight(0xfff4dd, 2.2);
    this.sunLight.position.set(42, 62, 54);
    this.sunLight.castShadow = true;
    this.sunLight.shadow.mapSize.set(1024, 1024);
    this.sunLight.shadow.camera.near = 10;
    this.sunLight.shadow.camera.far = 180;
    const s = 58;
    this.sunLight.shadow.camera.left = -s;
    this.sunLight.shadow.camera.right = s;
    this.sunLight.shadow.camera.top = s;
    this.sunLight.shadow.camera.bottom = -s;
    this.sunLight.shadow.bias = -0.0005;
    this.scene.add(this.sunLight);

    this.lightningLight = new THREE.PointLight(0xbbe1ff, 0, 140, 1.2);
    this.lightningLight.position.set(0, 32, 0);
    this.scene.add(this.lightningLight);
  }

  getGroundColorAt(x, z, out = new THREE.Color()) {
    const y = this.getTerrainHeight(x, z);
    const pastureMix = smoothstep(4, 20, x) * smoothstep(4, 20, z);
    const hillMix = smoothstep(0.3, 2.2, y);
    const noise = 0.5 + 0.5 * Math.sin(x * 0.27 + z * 0.19) * Math.cos(x * 0.13 - z * 0.31);

    out.copy(C_GRASS).lerp(C_LUSH, noise * 0.55);
    out.lerp(C_PASTURE, pastureMix * 0.72);
    out.lerp(C_HILL, hillMix * 0.55);
    return out;
  }

  _buildDioramaTerrain() {
    const size = WORLD_HALF * 2;
    const segs = 96;
    const geo = new THREE.PlaneGeometry(size, size, segs, segs);
    geo.rotateX(-Math.PI / 2);

    const pos = geo.attributes.position;
    const colors = new Float32Array(pos.count * 3);
    const tmp = new THREE.Color();

    for (let i = 0; i < pos.count; i++) {
      const x = pos.getX(i);
      const z = pos.getZ(i);
      const y = this.getTerrainHeight(x, z);
      pos.setY(i, y);

      this.getGroundColorAt(x, z, tmp);
      colors[i * 3] = tmp.r;
      colors[i * 3 + 1] = tmp.g;
      colors[i * 3 + 2] = tmp.b;
    }
    geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
    geo.computeVertexNormals();

    // Fine multi-directional turf & soil micro-grain texture (512x512, no blotchy circles)
    const texCanvas = document.createElement('canvas');
    texCanvas.width = 512;
    texCanvas.height = 512;
    const g = texCanvas.getContext('2d');
    g.fillStyle = '#f4f6f0';
    g.fillRect(0, 0, 512, 512);
    const rng = mulberry32(4242);
    g.lineCap = 'round';
    for (let i = 0; i < 6500; i++) {
      const px = rng() * 512;
      const py = rng() * 512;
      const ang = (rng() - 0.5) * 1.4 - Math.PI * 0.5;
      const len = 3 + rng() * 7;
      g.strokeStyle = rng() > 0.48 ? 'rgba(255, 255, 255, 0.14)' : 'rgba(38, 62, 24, 0.12)';
      g.lineWidth = 1 + rng() * 1.1;
      g.beginPath();
      g.moveTo(px, py);
      g.lineTo(px + Math.cos(ang) * len, py + Math.sin(ang) * len);
      g.stroke();
    }
    for (let i = 0; i < 4500; i++) {
      const px = rng() * 512;
      const py = rng() * 512;
      g.fillStyle = rng() > 0.5 ? 'rgba(72, 108, 42, 0.08)' : 'rgba(130, 115, 72, 0.07)';
      g.fillRect(px, py, 2, 2);
    }
    const grassTex = new THREE.CanvasTexture(texCanvas);
    grassTex.wrapS = THREE.RepeatWrapping;
    grassTex.wrapT = THREE.RepeatWrapping;
    grassTex.repeat.set(18, 18);
    grassTex.colorSpace = THREE.SRGBColorSpace;

    const mat = new THREE.MeshStandardMaterial({
      vertexColors: true,
      map: grassTex,
      roughness: 0.95,
      metalness: 0.01,
    });

    this.groundMesh = new THREE.Mesh(geo, mat);
    this.groundMesh.receiveShadow = true;
    this.group.add(this.groundMesh);

    // Sculpted earth/bedrock cutaway skirt around the diorama edges
    this._buildDioramaSkirt(segs, size);
  }

  _buildVegetation() {
    const rng = mulberry32(8191);

    // 1. Slender, arched 5-blade grass tufts that blend seamlessly with terrain color & lighting
    const tuftCount = 2800;
    const positions = [];
    const heights = [];
    const normals = [];
    const blades = [
      { ang: 0.15, offX:  0.00, offZ:  0.00, w: 0.056, h: 0.26, lean: 0.08 },
      { ang: 1.4,  offX:  0.07, offZ:  0.04, w: 0.052, h: 0.21, lean: 0.10 },
      { ang: 2.6,  offX: -0.06, offZ:  0.06, w: 0.050, h: 0.24, lean: 0.09 },
      { ang: 3.9,  offX: -0.07, offZ: -0.05, w: 0.052, h: 0.19, lean: 0.11 },
      { ang: 5.1,  offX:  0.05, offZ: -0.07, w: 0.048, h: 0.23, lean: 0.09 },
    ];

    for (const b of blades) {
      const c = Math.cos(b.ang);
      const s = Math.sin(b.ang);
      const hw = b.w * 0.5;
      const midW = hw * 0.55;
      const tipW = hw * 0.12;
      const midH = b.h * 0.52;
      const leanX = Math.cos(b.ang + 1.57) * b.lean;
      const leanZ = Math.sin(b.ang + 1.57) * b.lean;
      const midLX = leanX * 0.35;
      const midLZ = leanZ * 0.35;

      // Lower segment (0 -> 0.52)
      positions.push(
        b.offX - hw * c, 0, b.offZ - hw * s,
        b.offX + hw * c, 0, b.offZ + hw * s,
        b.offX + midLX + midW * c, midH, b.offZ + midLZ + midW * s,

        b.offX - hw * c, 0, b.offZ - hw * s,
        b.offX + midLX + midW * c, midH, b.offZ + midLZ + midW * s,
        b.offX + midLX - midW * c, midH, b.offZ + midLZ - midW * s
      );
      heights.push(0, 0, 0.52, 0, 0.52, 0.52);

      // Upper arched segment (0.52 -> 1.0)
      positions.push(
        b.offX + midLX - midW * c, midH, b.offZ + midLZ - midW * s,
        b.offX + midLX + midW * c, midH, b.offZ + midLZ + midW * s,
        b.offX + leanX + tipW * c, b.h, b.offZ + leanZ + tipW * s,

        b.offX + midLX - midW * c, midH, b.offZ + midLZ - midW * s,
        b.offX + leanX + tipW * c, b.h, b.offZ + leanZ + tipW * s,
        b.offX + leanX - tipW * c, b.h, b.offZ + leanZ - tipW * s
      );
      heights.push(0.52, 0.52, 1.0, 0.52, 1.0, 1.0);

      for (let k = 0; k < 12; k++) normals.push(0, 1, 0);
    }

    const grassGeo = new THREE.BufferGeometry();
    grassGeo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
    grassGeo.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
    grassGeo.setAttribute('aHeight', new THREE.Float32BufferAttribute(heights, 1));

    this.grassMat = new THREE.ShaderMaterial({
      side: THREE.DoubleSide,
      uniforms: {
        uTime: { value: 0 },
        uStorm: { value: 0 },
        uSunDir: { value: this.sunDir },
        uFunnelPos: { value: new THREE.Vector3() },
        uFunnelActive: { value: 0 },
      },
      vertexShader: /* glsl */`
        attribute float aHeight;
        uniform float uTime, uStorm, uFunnelActive;
        uniform vec3 uFunnelPos;
        varying float vH;
        varying vec3 vColor;
        varying vec3 vWorldNormal;

        void main() {
          vH = aHeight;
          #ifdef USE_INSTANCING_COLOR
            vColor = instanceColor;
          #else
            vColor = vec3(0.24, 0.48, 0.16);
          #endif

          vec4 worldBase = instanceMatrix * vec4(0.0, 0.0, 0.0, 1.0);
          vec3 pos = position;

          float phase = worldBase.x * 0.42 + worldBase.z * 0.34;
          float breeze = sin(uTime * 2.0 + phase) * 0.045 + sin(uTime * 3.8 + phase * 1.6) * 0.018;
          float gust = breeze * (1.0 + uStorm * 2.6);

          pos.x += gust * aHeight * aHeight;
          pos.z += gust * 0.5 * aHeight * aHeight;

          if (uFunnelActive > 0.5) {
            vec2 toGrass = worldBase.xz - uFunnelPos.xz;
            float dist = length(toGrass);
            float pull = smoothstep(22.0, 4.0, dist);
            vec2 tang = vec2(toGrass.y, -toGrass.x) / max(0.5, dist);
            pos.xz += tang * pull * 0.24 * aHeight;
          }

          vWorldNormal = normalize(mat3(instanceMatrix) * vec3(0.0, 1.0, 0.0));
          vec4 wp = instanceMatrix * vec4(pos, 1.0);
          gl_Position = projectionMatrix * viewMatrix * wp;
        }
      `,
      fragmentShader: /* glsl */`
        uniform float uStorm;
        uniform vec3 uSunDir;
        varying float vH;
        varying vec3 vColor;
        varying vec3 vWorldNormal;

        void main() {
          float sunDot = max(dot(normalize(vWorldNormal), normalize(uSunDir)), 0.0);
          float sunFactor = mix(1.0, 0.26, uStorm);
          vec3 light = vec3(0.46) + vec3(0.68) * sunDot * sunFactor;

          vec3 rootCol = vColor * 0.84;
          vec3 tipCol = vColor * 1.08;
          vec3 col = mix(rootCol, tipCol, vH) * light;
          col = mix(col, col * vec3(0.62, 0.72, 0.68), uStorm * 0.48);

          gl_FragColor = vec4(col, 1.0);
          #include <tonemapping_fragment>
          #include <colorspace_fragment>
        }
      `,
    });

    const grassMesh = new THREE.InstancedMesh(grassGeo, this.grassMat, tuftCount);
    grassMesh.frustumCulled = false;

    const dummy = new THREE.Object3D();
    const col = new THREE.Color();
    const hsl = { h: 0, s: 0, l: 0 };
    let placed = 0;
    let attempts = 0;

    while (placed < tuftCount && attempts < tuftCount * 5) {
      attempts++;
      const x = (rng() * 2 - 1) * (WORLD_HALF - 1.2);
      const z = (rng() * 2 - 1) * (WORLD_HALF - 1.2);
      if (this.isOnRoad(x, z, 0.65)) continue;

      // Prefer natural meadow/edge/pasture clusters over uniform grid scatter
      const edgeDist = Math.max(Math.abs(x), Math.abs(z));
      const inPasture = x > 6 && x < 38 && z > 10 && z < 38;
      const nearRoadEdge =
        (Math.abs(z) > 3.6 && Math.abs(z) < 6.2) ||
        (Math.abs(x + 4) > 3.2 && Math.abs(x + 4) < 5.8);
      const densityPass = edgeDist > 22 || inPasture || nearRoadEdge || rng() < 0.42;
      if (!densityPass) continue;

      const y = this.getTerrainHeight(x, z);
      dummy.position.set(x, y - 0.015, z);
      dummy.rotation.set(0, rng() * Math.PI * 2, 0);
      const s = 0.8 + rng() * 0.55;
      dummy.scale.set(s, s * (0.78 + rng() * 0.44), s);
      dummy.updateMatrix();
      grassMesh.setMatrixAt(placed, dummy.matrix);

      // Exact terrain color match with subtle +/-4% natural blade variation
      this.getGroundColorAt(x, z, col);
      col.getHSL(hsl);
      col.setHSL(
        hsl.h + (rng() - 0.5) * 0.025,
        clamp(hsl.s + (rng() - 0.5) * 0.06, 0.15, 0.8),
        clamp(hsl.l + (rng() - 0.5) * 0.045, 0.14, 0.6)
      );
      grassMesh.setColorAt(placed, col);
      placed++;
    }
    grassMesh.count = placed;
    grassMesh.instanceMatrix.needsUpdate = true;
    if (grassMesh.instanceColor) grassMesh.instanceColor.needsUpdate = true;
    this.group.add(grassMesh);

    // 2. Compact multi-puff bushes in deep natural woodland green, uprootable by EF2+ winds
    const bushGeo = new THREE.IcosahedronGeometry(0.42, 1);
    const bushMat = new THREE.MeshStandardMaterial({ roughness: 0.94, metalness: 0.01 });
    const bushCount = 72;
    const bushMesh = new THREE.InstancedMesh(bushGeo, bushMat, bushCount * 3);
    bushMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    bushMesh.castShadow = false;
    bushMesh.receiveShadow = true;

    this.bushes = [];
    this._bushDummy = new THREE.Object3D();
    this._bushOffset = new THREE.Vector3();

    let bPlaced = 0;
    attempts = 0;
    while (bPlaced < bushCount && attempts < 600) {
      attempts++;
      const x = (rng() * 2 - 1) * (WORLD_HALF - 2.5);
      const z = (rng() * 2 - 1) * (WORLD_HALF - 2.5);
      if (this.isOnRoad(x, z, 3.2)) continue;
      if (Math.abs(x) < 28 && Math.abs(z) < 17) continue;

      const y = this.getTerrainHeight(x, z);
      const baseColorH = 0.34 + (rng() - 0.5) * 0.04;
      const baseColorS = 0.30 + rng() * 0.10;
      const baseColorL = 0.14 + rng() * 0.07;

      const bushState = {
        indices: [],
        puffs: [],
        basePos: new THREE.Vector3(x, y, z),
        pos: new THREE.Vector3(x, y, z),
        rot: new THREE.Euler(0, 0, 0),
        vel: new THREE.Vector3(),
        angVel: new THREE.Vector3(),
        ripped: false,
        settled: false,
        fade: 1,
        orbitAngle: rng() * Math.PI * 2,
        orbitR: 2.5 + rng() * 4.5,
        orbitH: 3.5 + rng() * 6.5,
        swayPhase: rng() * Math.PI * 2,
      };

      for (let p = 0; p < 3; p++) {
        const idx = bPlaced * 3 + p;
        const ox = p === 0 ? 0 : (rng() - 0.5) * 0.55;
        const oz = p === 0 ? 0 : (rng() - 0.5) * 0.55;
        const sc = p === 0 ? 1.05 : 0.72 + rng() * 0.25;
        const oy = 0.18 * sc;
        const rotY = rng() * Math.PI * 2;
        const sx = sc * 1.15;
        const sy = sc * 0.76;
        const sz = sc * 1.05;

        bushState.indices.push(idx);
        bushState.puffs.push({ ox, oy, oz, rotY, sx, sy, sz });

        dummy.position.set(x + ox, y + oy, z + oz);
        dummy.rotation.set(0, rotY, 0);
        dummy.scale.set(sx, sy, sz);
        dummy.updateMatrix();
        bushMesh.setMatrixAt(idx, dummy.matrix);

        col.setHSL(baseColorH, baseColorS, baseColorL + p * 0.012);
        bushMesh.setColorAt(idx, col);
      }
      this.bushes.push(bushState);
      bPlaced++;
    }
    bushMesh.count = bPlaced * 3;
    bushMesh.instanceMatrix.needsUpdate = true;
    if (bushMesh.instanceColor) bushMesh.instanceColor.needsUpdate = true;
    this.bushMesh = bushMesh;
    this.group.add(bushMesh);
  }

  _writeBushMatrices(b, shakeX = 0, shakeZ = 0, scaleMul = 1) {
    const d = this._bushDummy;
    const off = this._bushOffset;
    for (let i = 0; i < b.indices.length; i++) {
      const p = b.puffs[i];
      off.set(p.ox, p.oy, p.oz).applyEuler(b.rot);
      d.position.set(b.pos.x + off.x + shakeX, b.pos.y + off.y, b.pos.z + off.z + shakeZ);
      d.rotation.set(b.rot.x, b.rot.y + p.rotY, b.rot.z);
      d.scale.set(p.sx * scaleMul, p.sy * scaleMul, p.sz * scaleMul);
      d.updateMatrix();
      this.bushMesh.setMatrixAt(b.indices[i], d.matrix);
    }
  }

  resetBushes() {
    if (!this.bushMesh || !this.bushes) return;
    for (const b of this.bushes) {
      b.pos.copy(b.basePos);
      b.rot.set(0, 0, 0);
      b.vel.set(0, 0, 0);
      b.angVel.set(0, 0, 0);
      b.ripped = false;
      b.settled = false;
      b.fade = 1;
      this._writeBushMatrices(b);
    }
    this.bushMesh.instanceMatrix.needsUpdate = true;
  }

  stepBushes(dt, tornado, efLevel) {
    if (!this.bushMesh || !this.bushes || dt <= 0) return;
    const funnelActive = tornado.visible && tornado.touchdown > 0.2;
    const ef = EF_DATA[efLevel] || EF_DATA[3];
    let dirty = false;

    for (const b of this.bushes) {
      if (!b.ripped) {
        if (!funnelActive) continue;
        const wind = tornado.getWindAt(b.basePos, efLevel);
        if (wind.norm <= 0.12) continue;

        if (efLevel >= 2 && wind.norm > 0.44) {
          b.ripped = true;
          b.settled = false;
          b.vel.copy(wind.vec).multiplyScalar(0.9);
          b.vel.y = 5.5 + efLevel * 1.4;
          b.angVel.set(
            (Math.random() - 0.5) * 7,
            (Math.random() - 0.5) * 8,
            (Math.random() - 0.5) * 7
          );
          b.orbitAngle = Math.atan2(
            b.pos.z - tornado.funnelPos.z,
            b.pos.x - tornado.funnelPos.x
          );
          b.orbitR = 2.2 + Math.random() * (ef.funnelBaseR * 1.2);
          tornado.emitBurst('leaf', b.basePos.clone().add(new THREE.Vector3(0, 0.4, 0)), 10, 0x264b22);
          dirty = true;
        } else {
          // Wind shake before uprooting
          const s = wind.norm * 0.12;
          b.swayPhase += dt * 18;
          this._writeBushMatrices(b, Math.sin(b.swayPhase) * s, Math.cos(b.swayPhase * 0.8) * s);
          dirty = true;
        }
      } else {
        const dist = Math.hypot(b.pos.x - tornado.funnelPos.x, b.pos.z - tornado.funnelPos.z);
        if (funnelActive && dist < ef.influenceR * 1.3) {
          b.orbitAngle -= dt * (2.8 + efLevel * 0.6);
          const tx = tornado.funnelPos.x + Math.cos(b.orbitAngle) * b.orbitR;
          const tz = tornado.funnelPos.z + Math.sin(b.orbitAngle) * b.orbitR;
          const ty = tornado.funnelPos.y + b.orbitH + Math.sin(b.orbitAngle * 2) * 1.0;

          b.pos.x = lerp(b.pos.x, tx, dt * 3.4);
          b.pos.z = lerp(b.pos.z, tz, dt * 3.4);
          b.pos.y = lerp(b.pos.y, ty, dt * 2.8);
          b.vel.set((tx - b.pos.x) * 2.0, 1.5, (tz - b.pos.z) * 2.0);
          b.rot.x += b.angVel.x * dt;
          b.rot.y += b.angVel.y * dt;
          b.rot.z += b.angVel.z * dt;
          this._writeBushMatrices(b);
          dirty = true;
        } else if (!b.settled || ((Math.abs(b.pos.x) > WORLD_HALF || Math.abs(b.pos.z) > WORLD_HALF) && b.fade > 0)) {
          b.settled = false;
          b.vel.y -= 20 * dt;
          b.pos.addScaledVector(b.vel, dt);
          b.rot.x += b.angVel.x * dt;
          b.rot.y += b.angVel.y * dt;
          b.rot.z += b.angVel.z * dt;

          const outOfBounds = Math.abs(b.pos.x) > WORLD_HALF || Math.abs(b.pos.z) > WORLD_HALF;
          if (outOfBounds) {
            b.fade = Math.max(0, b.fade - dt * 1.4);
            this._writeBushMatrices(b, 0, 0, b.fade);
            if (b.fade <= 0) {
              b.settled = true;
            }
          } else {
            const minY = this.getTerrainHeight(b.pos.x, b.pos.z) + 0.24;
            if (b.pos.y <= minY) {
              b.pos.y = minY;
              if (Math.abs(b.vel.y) > 4.0) {
                b.vel.y *= -0.25;
                b.vel.x *= 0.55;
                b.vel.z *= 0.55;
              } else {
                b.vel.set(0, 0, 0);
                b.angVel.set(0, 0, 0);
                b.settled = true;
              }
            }
            this._writeBushMatrices(b);
          }
          dirty = true;
        }
      }
    }

    if (dirty) {
      this.bushMesh.instanceMatrix.needsUpdate = true;
    }
  }

  _buildDioramaSkirt(segs, size) {
    const bottomY = -6.5;
    const skirtMat = new THREE.MeshStandardMaterial({
      vertexColors: true,
      roughness: 0.95,
      metalness: 0.0,
    });

    const positions = [];
    const colors = [];
    const cTopSoil = new THREE.Color(0x6b472b);
    const cClay = new THREE.Color(0x563926);
    const cRock = new THREE.Color(0x2d323b);

    const addQuad = (x1, y1, z1, x2, y2, z2) => {
      const mid1 = lerp(y1, bottomY, 0.35);
      const mid2 = lerp(y2, bottomY, 0.35);

      // Upper soil band
      positions.push(x1, y1, z1, x2, y2, z2, x1, mid1, z1);
      positions.push(x2, y2, z2, x2, mid2, z2, x1, mid1, z1);
      colors.push(
        cTopSoil.r, cTopSoil.g, cTopSoil.b, cTopSoil.r, cTopSoil.g, cTopSoil.b, cClay.r, cClay.g, cClay.b,
        cTopSoil.r, cTopSoil.g, cTopSoil.b, cClay.r, cClay.g, cClay.b, cClay.r, cClay.g, cClay.b
      );

      // Lower bedrock band
      positions.push(x1, mid1, z1, x2, mid2, z2, x1, bottomY, z1);
      positions.push(x2, mid2, z2, x2, bottomY, z2, x1, bottomY, z1);
      colors.push(
        cClay.r, cClay.g, cClay.b, cClay.r, cClay.g, cClay.b, cRock.r, cRock.g, cRock.b,
        cClay.r, cClay.g, cClay.b, cRock.r, cRock.g, cRock.b, cRock.r, cRock.g, cRock.b
      );
    };

    const h = WORLD_HALF;
    const step = size / segs;
    for (let i = 0; i < segs; i++) {
      const a = -h + i * step;
      const b = a + step;
      // Front (+Z)
      addQuad(a, this.getTerrainHeight(a, h), h, b, this.getTerrainHeight(b, h), h);
      // Back (-Z)
      addQuad(b, this.getTerrainHeight(b, -h), -h, a, this.getTerrainHeight(a, -h), -h);
      // Right (+X)
      addQuad(h, this.getTerrainHeight(h, b), b, h, this.getTerrainHeight(h, a), a);
      // Left (-X)
      addQuad(-h, this.getTerrainHeight(-h, a), a, -h, this.getTerrainHeight(-h, b), b);
    }

    const skirtGeo = new THREE.BufferGeometry();
    skirtGeo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
    skirtGeo.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
    skirtGeo.computeVertexNormals();

    const skirtMesh = new THREE.Mesh(skirtGeo, skirtMat);
    skirtMesh.receiveShadow = true;
    this.group.add(skirtMesh);

    // Dark underside base cap
    const baseCap = new THREE.Mesh(
      new THREE.PlaneGeometry(size, size),
      new THREE.MeshStandardMaterial({ color: 0x1e2229, roughness: 1 })
    );
    baseCap.rotation.x = Math.PI / 2;
    baseCap.position.y = bottomY;
    this.group.add(baseCap);
  }

  _buildRoads() {
    const roadGroup = new THREE.Group();
    this.group.add(roadGroup);

    // Main Street (E-W at z = 0) texture with sidewalks & yellow dashes
    const makeRoadTexture = (lengthUnits, widthUnits) => {
      const c = document.createElement('canvas');
      c.width = 512;
      c.height = 128;
      const g = c.getContext('2d');

      // Sidewalks along top & bottom edges
      g.fillStyle = '#c5c9ce';
      g.fillRect(0, 0, 512, 16);
      g.fillRect(0, 112, 512, 16);

      // Asphalt
      g.fillStyle = '#333a45';
      g.fillRect(0, 16, 512, 96);

      // Subtle asphalt speckle
      for (let i = 0; i < 900; i++) {
        g.fillStyle = Math.random() > 0.5 ? 'rgba(255,255,255,0.035)' : 'rgba(0,0,0,0.06)';
        g.fillRect(Math.random() * 512, 16 + Math.random() * 96, 2, 2);
      }

      // White shoulder lines
      g.fillStyle = 'rgba(255,255,255,0.55)';
      g.fillRect(0, 20, 512, 2);
      g.fillRect(0, 106, 512, 2);

      // Yellow dashed centerline
      g.fillStyle = '#facc15';
      for (let x = 8; x < 512; x += 36) {
        g.fillRect(x, 62, 20, 4);
      }

      const tex = new THREE.CanvasTexture(c);
      tex.wrapS = THREE.RepeatWrapping;
      tex.repeat.set(lengthUnits / (widthUnits * 2.5), 1);
      tex.colorSpace = THREE.SRGBColorSpace;
      return tex;
    };

    const mainRoadMat = new THREE.MeshStandardMaterial({
      map: makeRoadTexture(WORLD_HALF * 2, 7.2),
      roughness: 0.85,
      metalness: 0.05,
    });
    const mainRoad = new THREE.Mesh(new THREE.PlaneGeometry(WORLD_HALF * 2, 7.2), mainRoadMat);
    mainRoad.rotation.x = -Math.PI / 2;
    mainRoad.position.set(0, 0.035, 0);
    mainRoad.receiveShadow = true;
    roadGroup.add(mainRoad);

    const crossRoadMat = new THREE.MeshStandardMaterial({
      map: makeRoadTexture(WORLD_HALF * 2, 6.4),
      roughness: 0.85,
      metalness: 0.05,
    });
    const crossRoad = new THREE.Mesh(new THREE.PlaneGeometry(WORLD_HALF * 2, 6.4), crossRoadMat);
    crossRoad.rotation.x = -Math.PI / 2;
    crossRoad.rotation.z = Math.PI / 2;
    crossRoad.position.set(-4, 0.03, 0);
    crossRoad.receiveShadow = true;
    roadGroup.add(crossRoad);

    // Clean asphalt intersection patch + white crosswalk stripes
    const interCanvas = document.createElement('canvas');
    interCanvas.width = 128;
    interCanvas.height = 128;
    const ig = interCanvas.getContext('2d');
    ig.fillStyle = '#333a45';
    ig.fillRect(0, 0, 128, 128);
    ig.fillStyle = 'rgba(248, 250, 252, 0.78)';
    for (let i = 18; i < 110; i += 16) {
      ig.fillRect(i, 6, 9, 14);
      ig.fillRect(i, 108, 9, 14);
      ig.fillRect(6, i, 14, 9);
      ig.fillRect(108, i, 14, 9);
    }
    const interTex = new THREE.CanvasTexture(interCanvas);
    interTex.colorSpace = THREE.SRGBColorSpace;
    const interMesh = new THREE.Mesh(
      new THREE.PlaneGeometry(6.6, 7.4),
      new THREE.MeshStandardMaterial({ map: interTex, roughness: 0.85 })
    );
    interMesh.rotation.x = -Math.PI / 2;
    interMesh.position.set(-4, 0.042, 0);
    interMesh.receiveShadow = true;
    roadGroup.add(interMesh);
  }

  _buildScourOverlay() {
    this.scourCanvas = document.createElement('canvas');
    this.scourCanvas.width = 256;
    this.scourCanvas.height = 256;
    this.scourCtx = this.scourCanvas.getContext('2d');
    this.scourTex = new THREE.CanvasTexture(this.scourCanvas);
    this.scourTex.colorSpace = THREE.SRGBColorSpace;
    this._lastScourX = 1e9;
    this._lastScourZ = 1e9;

    const geo = new THREE.PlaneGeometry(WORLD_HALF * 2, WORLD_HALF * 2, 64, 64);
    geo.rotateX(-Math.PI / 2);
    const pos = geo.attributes.position;
    for (let i = 0; i < pos.count; i++) {
      pos.setY(i, this.getTerrainHeight(pos.getX(i), pos.getZ(i)) + 0.055);
    }
    geo.computeVertexNormals();

    const mat = new THREE.MeshBasicMaterial({
      map: this.scourTex,
      transparent: true,
      depthWrite: false,
      opacity: 0.85,
    });
    const scourMesh = new THREE.Mesh(geo, mat);
    this.group.add(scourMesh);
  }

  paintScour(x, z, radius, strength = 0.25) {
    const dx = x - this._lastScourX;
    const dz = z - this._lastScourZ;
    if (dx * dx + dz * dz < 0.64) return;
    this._lastScourX = x;
    this._lastScourZ = z;

    const size = this.scourCanvas.width;
    const u = ((x + WORLD_HALF) / (WORLD_HALF * 2)) * size;
    const v = ((z + WORLD_HALF) / (WORLD_HALF * 2)) * size;
    const r = Math.max(3, (radius / (WORLD_HALF * 2)) * size);

    const ctx = this.scourCtx;
    const grad = ctx.createRadialGradient(u, v, r * 0.15, u, v, r);
    const a = clamp(strength, 0.04, 0.42);
    grad.addColorStop(0, `rgba(42, 29, 17, ${a})`);
    grad.addColorStop(0.55, `rgba(62, 43, 25, ${a * 0.65})`);
    grad.addColorStop(1, 'rgba(62, 43, 25, 0)');
    ctx.fillStyle = grad;
    ctx.beginPath();
    ctx.arc(u, v, r, 0, Math.PI * 2);
    ctx.fill();
    this.scourTex.needsUpdate = true;
  }

  clearScour() {
    this._lastScourX = 1e9;
    this._lastScourZ = 1e9;
    this.scourCtx.clearRect(0, 0, this.scourCanvas.width, this.scourCanvas.height);
    this.scourTex.needsUpdate = true;
  }

  _buildWallCloud() {
    this.wallCloudGroup = new THREE.Group();
    this.wallCloudGroup.position.set(0, 32, 0);
    this.wallCloudGroup.visible = false;
    this.scene.add(this.wallCloudGroup);

    // Dark rotating supercell cloud deck made of overlapping stylized puffs
    this.cloudMat = new THREE.MeshStandardMaterial({
      color: 0x1f2b2e,
      emissive: 0x091614,
      emissiveIntensity: 0.4,
      roughness: 0.96,
      metalness: 0.02,
      transparent: true,
      opacity: 0.0,
    });

    const puffGeo = new THREE.IcosahedronGeometry(1, 2);
    // Compact mesocyclone wall cloud collar + shelf puffs
    for (let i = 0; i < 18; i++) {
      const ang = (i / 18) * Math.PI * 2;
      const ring = i < 8 ? 6.2 + (i % 2) * 1.8 : 11.2 + (i % 3) * 2.2;
      const mesh = new THREE.Mesh(puffGeo, this.cloudMat);
      mesh.position.set(
        Math.cos(ang) * ring,
        (i < 8 ? 1.2 : 3.2) + Math.sin(i * 1.9) * 0.9,
        Math.sin(ang) * ring
      );
      const sx = i < 8 ? 4.8 : 6.4;
      mesh.scale.set(sx, 2.8 + (i % 3) * 0.7, sx * 0.85);
      mesh.rotation.y = ang;
      this.wallCloudGroup.add(mesh);
    }

    // Center cap
    const topCap = new THREE.Mesh(puffGeo, this.cloudMat);
    topCap.position.set(0, 3.8, 0);
    topCap.scale.set(11.5, 2.8, 11.5);
    this.wallCloudGroup.add(topCap);

    // Swirling mesocyclone underside shader disc
    this.mesoMat = new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      side: THREE.DoubleSide,
      uniforms: {
        uTime: { value: 0 },
        uOpacity: { value: 0 },
        uFlash: { value: 0 },
        uGreen: { value: 0.4 },
      },
      vertexShader: /* glsl */`
        varying vec2 vUv;
        void main() {
          vUv = uv * 2.0 - 1.0;
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        }
      `,
      fragmentShader: /* glsl */`
        uniform float uTime, uOpacity, uFlash, uGreen;
        varying vec2 vUv;
        void main() {
          float r = length(vUv);
          if (r > 1.0) discard;
          float a = atan(vUv.y, vUv.x);
          float spiral = sin(a * 4.0 + r * 11.0 - uTime * 3.4) * 0.5 + 0.5;
          float spiral2 = sin(a * 7.0 - r * 16.0 - uTime * 2.1) * 0.5 + 0.5;
          float band = mix(spiral, spiral2, 0.45);
          vec3 dark = vec3(0.08, 0.14, 0.14);
          vec3 green = vec3(0.16, 0.34, 0.28);
          vec3 col = mix(dark, green, band * (0.4 + uGreen * 0.6));
          col += vec3(0.6, 0.8, 1.0) * uFlash * 0.65;
          float alpha = (1.0 - smoothstep(0.45, 1.0, r)) * uOpacity * (0.72 + band * 0.28);
          gl_FragColor = vec4(col, alpha);
        }
      `,
    });
    const mesoDisc = new THREE.Mesh(new THREE.PlaneGeometry(20, 20), this.mesoMat);
    mesoDisc.rotation.x = Math.PI / 2;
    mesoDisc.position.y = -0.3;
    this.wallCloudGroup.add(mesoDisc);
  }

  triggerLightning(efLevel) {
    this.lightningFlash = 1.0;
    this._spawnLightningBolt(efLevel);
  }

  _spawnLightningBolt(efLevel) {
    if (this.lightningBolt) {
      this.scene.remove(this.lightningBolt);
      this.lightningBolt.geometry.dispose();
      this.lightningBolt = null;
    }

    const origin = this.wallCloudGroup.position;
    const offsetAngle = Math.random() * Math.PI * 2;
    const offsetR = 6 + Math.random() * 14;
    const startX = origin.x + Math.cos(offsetAngle) * offsetR;
    const startZ = origin.z + Math.sin(offsetAngle) * offsetR;
    const startY = origin.y - 1.0;
    const endY = Math.max(0, this.getTerrainHeight(startX, startZ));

    const pts = [];
    const steps = 9;
    let cx = startX;
    let cz = startZ;
    for (let i = 0; i <= steps; i++) {
      const f = i / steps;
      const y = lerp(startY, endY, f);
      if (i > 0 && i < steps) {
        cx += (Math.random() - 0.5) * 3.4;
        cz += (Math.random() - 0.5) * 3.4;
      }
      pts.push(new THREE.Vector3(cx, y, cz));
    }

    // Main jagged bolt + 1 branch
    const verts = [];
    for (let i = 0; i < pts.length - 1; i++) {
      verts.push(pts[i].x, pts[i].y, pts[i].z, pts[i + 1].x, pts[i + 1].y, pts[i + 1].z);
      if (i === 3 || i === 5) {
        const b = pts[i].clone().add(new THREE.Vector3((Math.random() - 0.5) * 6, -4.5, (Math.random() - 0.5) * 6));
        verts.push(pts[i].x, pts[i].y, pts[i].z, b.x, b.y, b.z);
      }
    }

    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(verts, 3));
    const mat = new THREE.LineBasicMaterial({
      color: efLevel >= 4 ? 0xe0f2fe : 0xf0f9ff,
      transparent: true,
      opacity: 0.95,
    });
    this.lightningBolt = new THREE.LineSegments(geo, mat);
    this.scene.add(this.lightningBolt);
    this.lightningLight.position.set(startX, startY - 4, startZ);
  }

  update(
    dt,
    elapsed,
    stormAmount,
    efLevel,
    wallCloudPos,
    wallCloudScale = 1,
    lightningEnabled = true,
    cameraY = 20,
    funnelPos = null,
    funnelActive = false
  ) {
    const ef = EF_DATA[efLevel] || EF_DATA[3];
    const storm = clamp(stormAmount, 0, 1);

    if (this.grassMat) {
      this.grassMat.uniforms.uTime.value = elapsed;
      this.grassMat.uniforms.uStorm.value = storm;
      this.grassMat.uniforms.uFunnelActive.value = funnelActive ? 1.0 : 0.0;
      if (funnelPos) this.grassMat.uniforms.uFunnelPos.value.copy(funnelPos);
    }

    // Decay lightning flash
    this.lightningFlash = Math.max(0, this.lightningFlash - dt * 4.8);
    if (this.lightningBolt) {
      this.lightningBolt.material.opacity = clamp(this.lightningFlash * 1.4, 0, 1);
      if (this.lightningFlash <= 0.02) {
        this.scene.remove(this.lightningBolt);
        this.lightningBolt.geometry.dispose();
        this.lightningBolt = null;
      }
    }

    // Periodic automatic lightning during storm
    let spawnedThunder = false;
    if (lightningEnabled && storm > 0.35) {
      this.lightningTimer -= dt;
      if (this.lightningTimer <= 0) {
        this.triggerLightning(efLevel);
        spawnedThunder = true;
        const freq = lerp(5.2, 1.4, (efLevel - 1) / 4);
        this.lightningTimer = freq * (0.6 + Math.random() * 0.9);
      }
    } else {
      this.lightningTimer = 1.2;
    }

    // Sky, void, lighting, and fog transitions (darker with each EF tier)
    const efNorm = (efLevel - 1) / 4;
    const darken = storm * ef.skyDarken;
    const green = storm * ef.greenTint;
    this.skyMat.uniforms.uStorm.value = darken;
    this.skyMat.uniforms.uEfNorm.value = efNorm;
    this.skyMat.uniforms.uGreen.value = green;
    this.skyMat.uniforms.uFlash.value = this.lightningFlash;

    this._curStormFog.copy(this.stormFogColor).lerp(this.ef5VoidFogColor, efNorm * 0.85);
    this.scene.fog.color.copy(this.dayFogColor).lerp(this._curStormFog, darken);
    this.scene.fog.density = lerp(0.0032, 0.0068, darken);

    this.sunLight.intensity = lerp(2.2, 0.55, darken) + this.lightningFlash * 1.1;
    this.hemiLight.intensity = lerp(1.05, 0.62, darken) + this.lightningFlash * 0.55;
    this.lightningLight.intensity = this.lightningFlash * 55;

    // Wall cloud presence, position, and rotation
    this.wallCloudGroup.visible = storm > 0.02;
    if (this.wallCloudGroup.visible) {
      this.wallCloudGroup.position.set(
        wallCloudPos.x,
        lerp(39, 26.5, smoothstep(0.0, 0.75, storm)),
        wallCloudPos.z
      );
      const s = lerp(0.65, 0.95 + (efLevel - 1) * 0.11, storm) * wallCloudScale;
      this.wallCloudGroup.scale.set(s, lerp(0.7, 1.0, storm), s);
      this.wallCloudGroup.rotation.y += dt * (0.28 + efLevel * 0.11);

      // Become gently translucent when viewed from high Bird's-Eye camera so town & funnel stay clearly visible
      const topDownFade = 1.0 - smoothstep(32, 54, cameraY) * 0.62;
      this.cloudMat.opacity = clamp(storm * 0.92 * topDownFade, 0, 0.9);
      this.cloudMat.emissive.setRGB(
        0.04 + this.lightningFlash * 0.3,
        0.09 + green * 0.06 + this.lightningFlash * 0.38,
        0.09 + this.lightningFlash * 0.45
      );

      this.mesoMat.uniforms.uTime.value = elapsed;
      this.mesoMat.uniforms.uOpacity.value = clamp(storm * 1.2, 0, 0.92);
      this.mesoMat.uniforms.uFlash.value = this.lightningFlash;
      this.mesoMat.uniforms.uGreen.value = ef.greenTint;
    }

    return spawnedThunder;
  }
}
