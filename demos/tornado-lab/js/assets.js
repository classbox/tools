import * as THREE from 'three';
import { CSS2DObject } from 'three/addons/renderers/CSS2DRenderer.js';
import { ASSET_DEFS } from './constants.js';

let nextAssetId = 1;

// Shared material & geometry caches to minimize shader compilations & GPU buffer allocations
const MAT_CACHE = new Map();
function mat(key, factory) {
  if (!MAT_CACHE.has(key)) {
    MAT_CACHE.set(key, factory());
  }
  return MAT_CACHE.get(key);
}

const GEO_CACHE = new Map();
function geo(key, factory) {
  if (!GEO_CACHE.has(key)) {
    GEO_CACHE.set(key, factory());
  }
  return GEO_CACHE.get(key);
}

const boxGeo = (w, h, d) =>
  geo(`box_${w.toFixed(3)}_${h.toFixed(3)}_${d.toFixed(3)}`, () => new THREE.BoxGeometry(w, h, d));

const stdMat = (key, color, roughness = 0.78, metalness = 0.05, extra = {}) =>
  mat(key, () => new THREE.MeshStandardMaterial({ color, roughness, metalness, ...extra }));

function enableShadows(obj) {
  obj.traverse((c) => {
    if (c.isMesh) {
      c.castShadow = true;
      c.receiveShadow = true;
    }
  });
}

function makeBox(w, h, d, material, x = 0, y = 0, z = 0) {
  const m = new THREE.Mesh(boxGeo(w, h, d), material);
  m.position.set(x, y, z);
  return m;
}

/**
 * Builds one of the 12 staple assets with named destructible parts for EF1-EF5 multi-stage damage.
 */
export function createAssetInstance(type, variant = 0) {
  const def = ASSET_DEFS[type];
  if (!def) throw new Error(`Unknown asset type: ${type}`);

  const root = new THREE.Group();
  root.userData.assetType = type;
  const parts = {};
  let palette = null;
  const id = nextAssetId++;

  if (type === 'house') {
    const palettes = [
      { wall: 0xf4efe6, trim: 0xffffff, roof: 0x7c3f2c },
      { wall: 0xdbeafe, trim: 0xf8fafc, roof: 0x475569 },
      { wall: 0xfef3c7, trim: 0xffffff, roof: 0x854d0e },
      { wall: 0xdcfce7, trim: 0xf8fafc, roof: 0x3f4e4f },
    ];
    const p = palettes[variant % palettes.length];
    palette = { wall: p.wall, roof: p.roof };
    const mWall = stdMat(`h_wall_${variant % 4}`, p.wall, 0.85);
    const mTrim = stdMat('h_trim', p.trim, 0.65);
    const mRoof = stdMat(`h_roof_${variant % 4}`, p.roof, 0.82);
    const mSlab = stdMat('concrete', 0x9ca3af, 0.92);
    const mWin = stdMat('glass_win', 0x38bdf8, 0.2, 0.25, { emissive: 0x0c4a6e, emissiveIntensity: 0.25 });
    const mDoor = stdMat('door_wood', 0x7c2d12, 0.72);

    const foundation = makeBox(4.3, 0.24, 3.5, mSlab, 0, 0.12, 0);
    const lowerWalls = new THREE.Group();
    lowerWalls.add(makeBox(4.0, 1.35, 3.2, mWall, 0, 0.9, 0));
    lowerWalls.add(makeBox(0.65, 1.05, 0.1, mDoor, 0, 0.76, 1.62));
    // Windows
    for (const wx of [-1.25, 1.25]) {
      lowerWalls.add(makeBox(0.75, 0.65, 0.08, mWin, wx, 0.98, 1.61));
      lowerWalls.add(makeBox(0.75, 0.65, 0.08, mWin, wx, 0.98, -1.61));
    }

    const upperWalls = new THREE.Group();
    upperWalls.add(makeBox(3.95, 1.05, 3.15, mWall, 0, 2.08, 0));
    for (const wx of [-1.15, 0, 1.15]) {
      upperWalls.add(makeBox(0.65, 0.52, 0.08, mWin, wx, 2.08, 1.59));
    }

    const roof = new THREE.Group();
    roof.position.set(0, 2.6, 0);
    // Pitched roof built with two tilted slabs + gable end caps + chimney
    const slopeGeo = new THREE.BoxGeometry(4.5, 0.18, 2.18);
    const slopeF = new THREE.Mesh(slopeGeo, mRoof);
    slopeF.position.set(0, 0.56, 0.88);
    slopeF.rotation.x = Math.PI * 0.21;
    const slopeB = new THREE.Mesh(slopeGeo, mRoof);
    slopeB.position.set(0, 0.56, -0.88);
    slopeB.rotation.x = -Math.PI * 0.21;
    const ridge = makeBox(4.56, 0.18, 0.26, mTrim, 0, 1.06, 0);
    const chimney = makeBox(0.45, 0.95, 0.45, stdMat('brick', 0x991b1b, 0.9), 1.3, 0.85, -0.5);
    // Triangular gable prism approximation
    const gable = new THREE.Mesh(new THREE.CylinderGeometry(1.55, 1.55, 3.9, 3), mWall);
    gable.rotation.z = Math.PI / 2;
    gable.rotation.x = Math.PI / 6;
    gable.scale.set(0.65, 1.0, 1.05);
    gable.position.set(0, 0.34, 0);
    roof.add(slopeF, slopeB, ridge, chimney, gable);

    root.add(foundation, lowerWalls, upperWalls, roof);
    Object.assign(parts, { foundation, lowerWalls, upperWalls, roof });
  }

  else if (type === 'mobile_home') {
    const palettes = [
      { body: 0xf1f5f9, stripe: 0x0284c7 },
      { body: 0xfef9c3, stripe: 0xd97706 },
      { body: 0xe0f2fe, stripe: 0x0d9488 },
    ];
    const p = palettes[variant % palettes.length];
    palette = { wall: p.body, roof: 0xcbd5e1 };
    const mBody = stdMat(`mh_body_${variant % 3}`, p.body, 0.65, 0.12);
    const mStripe = stdMat(`mh_str_${variant % 3}`, p.stripe, 0.6);
    const mRoof = stdMat('mh_roof', 0xcbd5e1, 0.55, 0.2);
    const mPier = stdMat('concrete', 0x9ca3af, 0.92);
    const mWin = stdMat('glass_win', 0x38bdf8, 0.2, 0.25);

    const piers = new THREE.Group();
    for (const px of [-1.9, 0, 1.9]) {
      piers.add(makeBox(0.38, 0.3, 1.6, mPier, px, 0.15, 0));
    }

    const body = new THREE.Group();
    body.position.set(0, 0.3, 0);
    body.add(makeBox(4.8, 1.35, 1.95, mBody, 0, 0.68, 0));
    body.add(makeBox(4.84, 0.22, 1.98, mStripe, 0, 0.45, 0));
    body.add(makeBox(0.55, 0.95, 0.08, stdMat('door_white', 0xe2e8f0, 0.6), -1.3, 0.55, 0.98));
    for (const wx of [-0.2, 0.85, 1.75]) {
      body.add(makeBox(0.6, 0.48, 0.08, mWin, wx, 0.82, 0.98));
      body.add(makeBox(0.6, 0.48, 0.08, mWin, wx, 0.82, -0.98));
    }
    const roofCap = makeBox(4.95, 0.16, 2.08, mRoof, 0, 1.4, 0);
    body.add(roofCap);

    root.add(piers, body);
    Object.assign(parts, { piers, body, roofCap });
  }

  else if (type === 'barn') {
    const wallHex = variant % 2 === 0 ? 0xb91c1c : 0x9a3412;
    palette = { wall: wallHex, roof: 0x475569 };
    const mRed = stdMat(variant % 2 === 0 ? 'barn_red' : 'barn_rust', wallHex, 0.85);
    const mTrim = stdMat('h_trim', 0xf8fafc, 0.7);
    const mRoof = stdMat('barn_roof', 0x475569, 0.75, 0.18);
    const mSlab = stdMat('concrete', 0x9ca3af, 0.92);

    const foundation = makeBox(5.8, 0.22, 4.2, mSlab, 0, 0.11, 0);
    const lowerWalls = new THREE.Group();
    lowerWalls.add(makeBox(5.4, 1.9, 3.8, mRed, 0, 1.15, 0));
    // White barn double doors
    lowerWalls.add(makeBox(1.5, 1.55, 0.1, mTrim, 0, 0.98, 1.92));
    lowerWalls.add(makeBox(1.3, 1.35, 0.12, mRed, 0, 0.98, 1.93));
    lowerWalls.add(makeBox(1.4, 0.12, 0.14, mTrim, 0, 0.98, 1.94));
    lowerWalls.add(makeBox(0.12, 1.4, 0.14, mTrim, 0, 0.98, 1.94));

    const upperLoft = new THREE.Group();
    upperLoft.add(makeBox(5.3, 1.0, 3.7, mRed, 0, 2.55, 0));
    upperLoft.add(makeBox(0.85, 0.75, 0.1, mTrim, 0, 2.55, 1.88));

    const roof = new THREE.Group();
    roof.position.set(0, 3.05, 0);
    const sGeo = new THREE.BoxGeometry(5.8, 0.18, 2.45);
    const s1 = new THREE.Mesh(sGeo, mRoof);
    s1.position.set(0, 0.62, 0.98);
    s1.rotation.x = Math.PI * 0.23;
    const s2 = new THREE.Mesh(sGeo, mRoof);
    s2.position.set(0, 0.62, -0.98);
    s2.rotation.x = -Math.PI * 0.23;
    const cupola = new THREE.Group();
    cupola.position.set(0, 1.35, 0);
    cupola.add(makeBox(0.85, 0.6, 0.85, mRed, 0, 0, 0));
    const cupRoof = new THREE.Mesh(new THREE.ConeGeometry(0.7, 0.55, 4), mRoof);
    cupRoof.rotation.y = Math.PI / 4;
    cupRoof.position.y = 0.55;
    cupola.add(cupRoof);
    roof.add(s1, s2, cupola);

    root.add(foundation, lowerWalls, upperLoft, roof);
    Object.assign(parts, { foundation, lowerWalls, upperLoft, roof });
  }

  else if (type === 'storm_shelter') {
    const mConc = stdMat('shelter_conc', 0xcbd5e1, 0.88, 0.08);
    const mDarkConc = stdMat('shelter_dark', 0x64748b, 0.9);
    const mSteel = stdMat('shelter_steel', 0x334155, 0.45, 0.65);
    const mHazard = stdMat('shelter_safe', 0x22c55e, 0.35, 0.15, { emissive: 0x16a34a, emissiveIntensity: 0.95 });

    const pad = makeBox(2.8, 0.2, 2.4, mDarkConc, 0, 0.1, 0);
    // Thick reinforced concrete arch vault
    const vault = new THREE.Mesh(
      new THREE.CylinderGeometry(1.1, 1.15, 2.2, 16, 1, false, 0, Math.PI),
      mConc
    );
    vault.rotation.z = Math.PI / 2;
    vault.rotation.y = Math.PI / 2;
    vault.position.set(0, 0.2, 0);

    const sideBase = makeBox(2.2, 0.45, 2.15, mConc, 0, 0.42, 0);
    const frontBulkhead = makeBox(2.26, 1.1, 0.24, mDarkConc, 0, 0.72, 1.0);
    const blastDoor = makeBox(0.95, 0.92, 0.14, mSteel, 0, 0.66, 1.12);
    const ventPipe = new THREE.Mesh(new THREE.CylinderGeometry(0.11, 0.11, 0.65, 10), mSteel);
    ventPipe.position.set(0.55, 1.45, -0.35);

    const safeBeacon = new THREE.Mesh(new THREE.SphereGeometry(0.16, 12, 10), mHazard);
    safeBeacon.position.set(0, 1.56, 0.75);

    // 3D CSS2D Label ("Safe Shelter")
    const lblDiv = document.createElement('div');
    lblDiv.className = 'lbl3d safe';
    lblDiv.dataset.shelterId = String(id);
    lblDiv.style.pointerEvents = 'auto';
    lblDiv.textContent = '🛡️ Safe Shelter';
    const labelObj = new CSS2DObject(lblDiv);
    labelObj.position.set(0, 2.45, 0);
    root.add(labelObj);

    root.add(pad, sideBase, vault, frontBulkhead, blastDoor, ventPipe, safeBeacon);
    Object.assign(parts, { safeBeacon, labelObj });
  }

  else if (type === 'car') {
    const colors = [0xef4444, 0x3b82f6, 0xf59e0b, 0x10b981, 0xe2e8f0];
    const mBody = stdMat(`car_${variant % 5}`, colors[variant % colors.length], 0.35, 0.38);
    const mCabin = stdMat('car_glass', 0x1e293b, 0.18, 0.55);
    const mWheel = stdMat('tire', 0x111827, 0.9);
    const mLight = stdMat('headlight', 0xfef08a, 0.2, 0.1, { emissive: 0xfde047, emissiveIntensity: 0.4 });

    const chassis = new THREE.Group();
    chassis.add(makeBox(2.15, 0.48, 1.06, mBody, 0, 0.38, 0));
    chassis.add(makeBox(1.12, 0.42, 0.94, mCabin, -0.08, 0.78, 0));
    chassis.add(makeBox(0.06, 0.14, 0.22, mLight, 1.08, 0.42, 0.34));
    chassis.add(makeBox(0.06, 0.14, 0.22, mLight, 1.08, 0.42, -0.34));

    const wGeo = new THREE.CylinderGeometry(0.22, 0.22, 0.16, 12);
    wGeo.rotateX(Math.PI / 2);
    for (const wx of [-0.65, 0.65]) {
      for (const wz of [-0.52, 0.52]) {
        const w = new THREE.Mesh(wGeo, mWheel);
        w.position.set(wx, 0.22, wz);
        chassis.add(w);
      }
    }
    root.add(chassis);
    Object.assign(parts, { chassis });
  }

  else if (type === 'truck') {
    const cabColors = [0xdc2626, 0x2563eb, 0x059669];
    const mCab = stdMat(`truck_cab_${variant % 3}`, cabColors[variant % 3], 0.4, 0.35);
    const mTrailer = stdMat('trailer_white', 0xf1f5f9, 0.55, 0.15);
    const mChassis = stdMat('chassis_dark', 0x334155, 0.8, 0.3);
    const mWheel = stdMat('tire', 0x111827, 0.9);
    const mGlass = stdMat('car_glass', 0x1e293b, 0.18, 0.55);

    const cab = new THREE.Group();
    cab.add(makeBox(1.7, 1.25, 1.32, mCab, 2.05, 0.92, 0));
    cab.add(makeBox(0.72, 0.78, 1.26, mCab, 2.55, 0.68, 0));
    cab.add(makeBox(0.12, 0.48, 1.18, mGlass, 2.38, 1.18, 0));

    const trailer = new THREE.Group();
    trailer.add(makeBox(4.35, 1.72, 1.38, mTrailer, -0.88, 1.34, 0));
    trailer.add(makeBox(4.2, 0.18, 1.2, mChassis, -0.88, 0.42, 0));

    const wGeo = new THREE.CylinderGeometry(0.28, 0.28, 0.2, 12);
    wGeo.rotateX(Math.PI / 2);
    for (const wx of [-2.45, -1.75, 1.45, 2.55]) {
      for (const wz of [-0.66, 0.66]) {
        const w = new THREE.Mesh(wGeo, mWheel);
        w.position.set(wx, 0.28, wz);
        (wx > 0.5 ? cab : trailer).add(w);
      }
    }

    root.add(cab, trailer);
    Object.assign(parts, { cab, trailer });
  }

  else if (type === 'school_bus') {
    const mYellow = stdMat('bus_yellow', 0xfacc15, 0.42, 0.2);
    const mBlack = stdMat('bus_black', 0x1e293b, 0.7);
    const mGlass = stdMat('car_glass', 0x0f172a, 0.15, 0.55);
    const mWheel = stdMat('tire', 0x111827, 0.9);
    const mRoof = stdMat('bus_roof', 0xfef9c3, 0.5);

    const body = new THREE.Group();
    body.add(makeBox(4.3, 1.35, 1.26, mYellow, -0.2, 0.98, 0));
    body.add(makeBox(0.75, 0.85, 1.16, mYellow, 2.1, 0.72, 0));
    body.add(makeBox(4.34, 0.12, 1.28, mBlack, -0.2, 0.78, 0));
    body.add(makeBox(4.1, 0.14, 1.18, mRoof, -0.2, 1.7, 0));
    // Windows
    for (let i = 0; i < 6; i++) {
      const wx = -1.85 + i * 0.66;
      body.add(makeBox(0.46, 0.44, 1.28, mGlass, wx, 1.25, 0));
    }
    body.add(makeBox(0.08, 0.48, 1.06, mGlass, 1.94, 1.25, 0));

    const wGeo = new THREE.CylinderGeometry(0.28, 0.28, 0.18, 12);
    wGeo.rotateX(Math.PI / 2);
    for (const wx of [-1.45, 1.55]) {
      for (const wz of [-0.62, 0.62]) {
        const w = new THREE.Mesh(wGeo, mWheel);
        w.position.set(wx, 0.28, wz);
        body.add(w);
      }
    }
    root.add(body);
    Object.assign(parts, { body });
  }

  else if (type === 'cow') {
    const mWhite = stdMat('cow_white', 0xf8fafc, 0.85);
    const mSpot = stdMat('cow_spot', 0x1e293b, 0.85);
    const mSnout = stdMat('cow_snout', 0xfca5a5, 0.8);
    const mHorn = stdMat('cow_horn', 0xfef3c7, 0.6);

    const body = new THREE.Group();
    body.add(makeBox(1.05, 0.56, 0.54, variant % 2 === 0 ? mWhite : mSpot, 0, 0.6, 0));
    // Spots
    body.add(makeBox(0.36, 0.36, 0.56, variant % 2 === 0 ? mSpot : mWhite, -0.18, 0.66, 0));
    body.add(makeBox(0.28, 0.28, 0.56, variant % 2 === 0 ? mSpot : mWhite, 0.26, 0.58, 0));

    // Legs
    for (const lx of [-0.36, 0.36]) {
      for (const lz of [-0.17, 0.17]) {
        body.add(makeBox(0.12, 0.38, 0.12, mWhite, lx, 0.19, lz));
      }
    }

    const head = new THREE.Group();
    head.position.set(0.6, 0.72, 0);
    head.add(makeBox(0.38, 0.34, 0.34, mWhite, 0.12, 0, 0));
    head.add(makeBox(0.16, 0.2, 0.28, mSnout, 0.32, -0.06, 0));
    head.add(makeBox(0.08, 0.14, 0.08, mHorn, 0.06, 0.2, 0.14));
    head.add(makeBox(0.08, 0.14, 0.08, mHorn, 0.06, 0.2, -0.14));
    body.add(head);

    root.add(body);
    Object.assign(parts, { body, head });
  }

  else if (type === 'hay_bale') {
    const mStraw = stdMat('hay_gold', 0xeab308, 0.94);
    const mTwine = stdMat('hay_twine', 0x92400e, 0.9);
    const meshGroup = new THREE.Group();

    const cyl = new THREE.Mesh(new THREE.CylinderGeometry(0.48, 0.48, 0.92, 14), mStraw);
    cyl.rotation.z = Math.PI / 2;
    cyl.position.y = 0.48;
    const t1 = new THREE.Mesh(new THREE.CylinderGeometry(0.49, 0.49, 0.06, 14), mTwine);
    t1.rotation.z = Math.PI / 2;
    t1.position.set(-0.24, 0.48, 0);
    const t2 = t1.clone();
    t2.position.x = 0.24;
    meshGroup.add(cyl, t1, t2);
    root.add(meshGroup);
    Object.assign(parts, { body: meshGroup });
  }

  else if (type === 'oak_tree') {
    const leafColors = [0x2e7d32, 0x388e3c, 0x4d7c0f];
    const mBark = stdMat('bark', 0x5c3d28, 0.95);
    const mLeaf = stdMat(`oak_leaf_${variant % 3}`, leafColors[variant % 3], 0.88);

    const stump = new THREE.Mesh(new THREE.CylinderGeometry(0.24, 0.34, 0.85, 8), mBark);
    stump.position.y = 0.42;

    const upper = new THREE.Group();
    upper.position.set(0, 0.8, 0);

    const trunk = new THREE.Mesh(new THREE.CylinderGeometry(0.18, 0.24, 2.2, 8), mBark);
    trunk.position.y = 1.1;
    upper.add(trunk);

    const canopy = new THREE.Group();
    canopy.position.set(0, 2.55, 0);
    const puffGeo = new THREE.IcosahedronGeometry(1.05, 1);
    const puffs = [
      [0, 0.35, 0, 1.25],
      [-0.78, -0.05, 0.45, 0.92],
      [0.82, 0.05, -0.35, 0.95],
      [0.15, 0.0, 0.82, 0.88],
      [-0.2, 0.1, -0.82, 0.86],
    ];
    for (const [px, py, pz, s] of puffs) {
      const m = new THREE.Mesh(puffGeo, mLeaf);
      m.position.set(px, py, pz);
      m.scale.setScalar(s);
      canopy.add(m);
    }
    upper.add(canopy);
    root.add(stump, upper);
    Object.assign(parts, { stump, upper, canopy });
  }

  else if (type === 'pine_tree') {
    const pineColors = [0x14532d, 0x166534, 0x1b4332];
    const mBark = stdMat('bark', 0x5c3d28, 0.95);
    const mNeedle = stdMat(`pine_${variant % 3}`, pineColors[variant % 3], 0.88);

    const stump = new THREE.Mesh(new THREE.CylinderGeometry(0.18, 0.25, 0.75, 8), mBark);
    stump.position.y = 0.37;

    const upper = new THREE.Group();
    upper.position.set(0, 0.72, 0);

    const trunk = new THREE.Mesh(new THREE.CylinderGeometry(0.1, 0.18, 2.9, 8), mBark);
    trunk.position.y = 1.45;
    upper.add(trunk);

    const cones = new THREE.Group();
    const tiers = [
      { r: 1.12, h: 1.5, y: 1.35 },
      { r: 0.9,  h: 1.35, y: 2.15 },
      { r: 0.68, h: 1.15, y: 2.88 },
      { r: 0.42, h: 0.9,  y: 3.5 },
    ];
    for (const t of tiers) {
      const c = new THREE.Mesh(new THREE.ConeGeometry(t.r, t.h, 8), mNeedle);
      c.position.y = t.y;
      cones.add(c);
    }
    upper.add(cones);
    root.add(stump, upper);
    Object.assign(parts, { stump, upper, canopy: cones });
  }

  else if (type === 'power_pole') {
    const mWood = stdMat('pole_wood', 0x6b4c35, 0.9);
    const mMetal = stdMat('pole_metal', 0x64748b, 0.45, 0.6);
    const mCeramic = stdMat('insulator', 0x38bdf8, 0.3, 0.2);

    const stump = new THREE.Mesh(new THREE.CylinderGeometry(0.14, 0.16, 0.95, 8), mWood);
    stump.position.y = 0.47;

    const upper = new THREE.Group();
    upper.position.set(0, 0.92, 0);

    const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.11, 0.14, 4.3, 8), mWood);
    pole.position.y = 2.15;
    upper.add(pole);

    const crossArm = makeBox(0.14, 0.14, 1.7, mWood, 0, 4.0, 0);
    upper.add(crossArm);

    for (const iz of [-0.68, 0, 0.68]) {
      const ins = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.08, 0.16, 8), mCeramic);
      ins.position.set(0, 4.14, iz);
      upper.add(ins);
    }

    const transformer = new THREE.Mesh(new THREE.CylinderGeometry(0.22, 0.22, 0.52, 10), mMetal);
    transformer.position.set(0.24, 3.35, 0);
    upper.add(transformer);

    const wireAnchor = new THREE.Object3D();
    wireAnchor.position.set(0, 4.18, 0);
    upper.add(wireAnchor);

    root.add(stump, upper);
    Object.assign(parts, { stump, upper, wireAnchor });
  }

  enableShadows(root);

  // Compute local bounding box for zero-clipping terrain clearance during tumbles/spins
  root.updateMatrixWorld(true);
  const bbox = new THREE.Box3().setFromObject(root);
  const localCenter = new THREE.Vector3();
  const localHalf = new THREE.Vector3();
  if (!bbox.isEmpty()) {
    bbox.getCenter(localCenter);
    bbox.getSize(localHalf).multiplyScalar(0.5);
  }

  return {
    id,
    type,
    variant,
    root,
    parts,
    palette,
    footprint: { ...def.footprint },
    localCenter: { x: localCenter.x, y: localCenter.y, z: localCenter.z },
    localHalf: { x: localHalf.x, y: localHalf.y, z: localHalf.z },
    basePos: new THREE.Vector3(),
    baseRotY: 0,
    damageStage: 0,
    airborne: false,
    settled: false,
    vel: new THREE.Vector3(),
    angVel: new THREE.Vector3(),
    orbitAngle: Math.random() * Math.PI * 2,
    orbitR: 2 + Math.random() * 4,
    orbitH: 4 + Math.random() * 7,
    sparkTimer: 0,
  };
}

/**
 * Renders each of the 12 real 3D asset meshes offscreen into crisp transparent
 * PNG thumbnails for the Build inventory grid.
 */
export function generateAssetThumbnails(renderer) {
  const size = 128;
  const rt = new THREE.WebGLRenderTarget(size, size, {
    format: THREE.RGBAFormat,
    type: THREE.UnsignedByteType,
    samples: 0,
    depthBuffer: true,
  });

  const thumbScene = new THREE.Scene();
  const hemi = new THREE.HemisphereLight(0xf0f9ff, 0x475569, 1.35);
  const dir = new THREE.DirectionalLight(0xfff7e6, 2.0);
  dir.position.set(8, 14, 10);
  const rim = new THREE.DirectionalLight(0x93c5fd, 0.7);
  rim.position.set(-8, 6, -8);
  thumbScene.add(hemi, dir, rim);

  const cam = new THREE.PerspectiveCamera(34, 1, 0.1, 100);
  const prevTarget = renderer.getRenderTarget();
  const prevAlpha = renderer.getClearAlpha();
  const prevColor = renderer.getClearColor(new THREE.Color());

  const pixels = new Uint8Array(size * size * 4);
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  const imgData = ctx.createImageData(size, size);

  const thumbnails = {};
  const box = new THREE.Box3();
  const center = new THREE.Vector3();
  const bSize = new THREE.Vector3();

  for (const type of Object.keys(ASSET_DEFS)) {
    const inst = createAssetInstance(type, 0);
    // Strip CSS2DObject labels before thumbnail render
    const toRemove = [];
    inst.root.traverse((c) => {
      if (c.isCSS2DObject) {
        if (c.element && c.element.parentNode) c.element.parentNode.removeChild(c.element);
        toRemove.push(c);
      }
    });
    toRemove.forEach((c) => c.parent && c.parent.remove(c));

    thumbScene.add(inst.root);
    inst.root.updateMatrixWorld(true);
    box.setFromObject(inst.root);
    box.getCenter(center);
    box.getSize(bSize);

    const radius = Math.max(0.55, bSize.length() * 0.5);
    const dist = (radius / Math.sin(THREE.MathUtils.degToRad(17))) * 0.94;
    cam.position.set(center.x + dist * 0.68, center.y + dist * 0.48, center.z + dist * 0.72);
    cam.lookAt(center);

    renderer.setRenderTarget(rt);
    renderer.setClearColor(0x000000, 0);
    renderer.clear(true, true, true);
    renderer.render(thumbScene, cam);
    renderer.readRenderTargetPixels(rt, 0, 0, size, size, pixels);

    // Flip vertically for 2D canvas
    const out = imgData.data;
    for (let y = 0; y < size; y++) {
      const srcRow = (size - 1 - y) * size * 4;
      const dstRow = y * size * 4;
      for (let x = 0; x < size * 4; x++) {
        out[dstRow + x] = pixels[srcRow + x];
      }
    }
    ctx.putImageData(imgData, 0, 0);
    thumbnails[type] = canvas.toDataURL('image/png');

    thumbScene.remove(inst.root);
  }

  renderer.setRenderTarget(prevTarget);
  renderer.setClearColor(prevColor, prevAlpha);
  rt.dispose();

  return thumbnails;
}

/**
 * Ghost placement preview with green/red validity glow and footprint indicator.
 */
export function createGhostPreview(type) {
  const def = ASSET_DEFS[type];
  const sample = createAssetInstance(type, 0);

  // Remove any CSS2DObject (e.g. Safe Shelter label) from ghost preview
  const toRemove = [];
  sample.root.traverse((c) => {
    if (c.isCSS2DObject) {
      if (c.element && c.element.parentNode) c.element.parentNode.removeChild(c.element);
      toRemove.push(c);
    }
  });
  toRemove.forEach((c) => c.parent && c.parent.remove(c));

  const ghostMat = new THREE.MeshStandardMaterial({
    color: 0x22c55e,
    emissive: 0x16a34a,
    emissiveIntensity: 0.55,
    transparent: true,
    opacity: 0.62,
    roughness: 0.4,
    depthWrite: false,
  });

  sample.root.traverse((c) => {
    if (c.isMesh) {
      c.material = ghostMat;
      c.castShadow = false;
      c.receiveShadow = false;
    }
  });

  // Footprint outline rectangle on the ground
  const hw = def.footprint.w / 2;
  const hd = def.footprint.d / 2;
  const pts = [
    new THREE.Vector3(-hw, 0.08, -hd),
    new THREE.Vector3(hw, 0.08, -hd),
    new THREE.Vector3(hw, 0.08, hd),
    new THREE.Vector3(-hw, 0.08, hd),
    new THREE.Vector3(-hw, 0.08, -hd),
  ];
  const ringGeo = new THREE.BufferGeometry().setFromPoints(pts);
  const ringMat = new THREE.LineBasicMaterial({ color: 0x4ade80 });
  const ring = new THREE.Line(ringGeo, ringMat);
  sample.root.add(ring);

  // Forward facing arrow
  const arrowPts = [
    new THREE.Vector3(0, 0.1, 0),
    new THREE.Vector3(hw + 0.55, 0.1, 0),
  ];
  const arrow = new THREE.Line(new THREE.BufferGeometry().setFromPoints(arrowPts), ringMat);
  sample.root.add(arrow);

  sample.root.userData.ghostMat = ghostMat;
  sample.root.userData.ringMat = ringMat;
  return sample.root;
}

export function setGhostValid(ghostRoot, isValid) {
  if (!ghostRoot) return;
  const gm = ghostRoot.userData.ghostMat;
  const rm = ghostRoot.userData.ringMat;
  if (isValid) {
    gm.color.setHex(0x22c55e);
    gm.emissive.setHex(0x16a34a);
    rm.color.setHex(0x4ade80);
  } else {
    gm.color.setHex(0xef4444);
    gm.emissive.setHex(0xdc2626);
    rm.color.setHex(0xf87171);
  }
}

/**
 * Rebuilds catenary power lines connecting nearby intact power poles.
 */
export function buildPowerLines(assets, lineGroup) {
  while (lineGroup.children.length > 0) {
    const ch = lineGroup.children.pop();
    if (ch.geometry) ch.geometry.dispose();
  }

  const poles = assets.filter((a) => a.type === 'power_pole');
  const lineMat = stdMat('power_wire', 0x1e293b, 0.6, 0.4);
  const connections = [];
  const connected = new Set();

  for (let i = 0; i < poles.length; i++) {
    for (let j = i + 1; j < poles.length; j++) {
      const a = poles[i];
      const b = poles[j];
      const dist = a.basePos.distanceTo(b.basePos);
      if (dist < 26) {
        const key = `${a.id}_${b.id}`;
        if (connected.has(key)) continue;
        connected.add(key);

        const meshes = [];
        for (const zOff of [-0.65, 0, 0.65]) {
          const pA = new THREE.Vector3(0, 4.18, zOff).applyAxisAngle(new THREE.Vector3(0, 1, 0), a.baseRotY).add(a.basePos);
          const pB = new THREE.Vector3(0, 4.18, zOff).applyAxisAngle(new THREE.Vector3(0, 1, 0), b.baseRotY).add(b.basePos);
          const mid = pA.clone().lerp(pB, 0.5);
          mid.y -= Math.min(0.95, dist * 0.045);

          const curve = new THREE.QuadraticBezierCurve3(pA, mid, pB);
          const tubeGeo = new THREE.TubeGeometry(curve, 10, 0.028, 4, false);
          const wire = new THREE.Mesh(tubeGeo, lineMat);
          lineGroup.add(wire);
          meshes.push(wire);
        }
        connections.push({ a, b, meshes, broken: false });
      }
    }
  }
  return connections;
}

/**
 * Creates wooden pasture fence segments around a rectangular farm corral.
 */
export function createFenceSegments(centerX, centerZ, halfW, halfD, getTerrainHeight, fenceGroup) {
  while (fenceGroup.children.length > 0) {
    const ch = fenceGroup.children.pop();
    ch.traverse((c) => {
      if (c.geometry) c.geometry.dispose();
    });
  }

  const mFence = stdMat('fence_wood', 0x926239, 0.9);
  const segments = [];

  const addRun = (x1, z1, x2, z2, skipMiddleGap = false) => {
    const totalLen = Math.hypot(x2 - x1, z2 - z1);
    const count = Math.max(1, Math.round(totalLen / 3.2));
    const dx = (x2 - x1) / count;
    const dz = (z2 - z1) / count;
    const rotY = Math.atan2(-(z2 - z1), x2 - x1);

    for (let i = 0; i < count; i++) {
      if (skipMiddleGap && i === Math.floor(count / 2)) continue; // Gate opening
      const sx = x1 + (i + 0.5) * dx;
      const sz = z1 + (i + 0.5) * dz;
      const segLen = Math.hypot(dx, dz);
      const sy = getTerrainHeight(sx, sz);

      const seg = new THREE.Group();
      seg.position.set(sx, sy, sz);
      seg.rotation.y = rotY;
      seg.add(makeBox(0.14, 0.95, 0.14, mFence, -segLen * 0.45, 0.47, 0));
      seg.add(makeBox(0.14, 0.95, 0.14, mFence, segLen * 0.45, 0.47, 0));
      seg.add(makeBox(segLen, 0.1, 0.08, mFence, 0, 0.78, 0));
      seg.add(makeBox(segLen, 0.1, 0.08, mFence, 0, 0.42, 0));
      enableShadows(seg);
      fenceGroup.add(seg);

      segments.push({
        root: seg,
        basePos: new THREE.Vector3(sx, sy, sz),
        baseRotY: rotY,
        broken: false,
        vel: new THREE.Vector3(),
        angVel: new THREE.Vector3(),
      });
    }
  };

  addRun(centerX - halfW, centerZ - halfD, centerX + halfW, centerZ - halfD, true);
  addRun(centerX + halfW, centerZ - halfD, centerX + halfW, centerZ + halfD, false);
  addRun(centerX + halfW, centerZ + halfD, centerX - halfW, centerZ + halfD, false);
  addRun(centerX - halfW, centerZ + halfD, centerX - halfW, centerZ - halfD, false);

  return segments;
}
