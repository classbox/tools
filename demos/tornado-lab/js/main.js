import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { CSS2DRenderer } from 'three/addons/renderers/CSS2DRenderer.js';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';

import {
  ASSET_DEFS,
  ASSET_LIST,
  CAMERA_PRESETS,
  EF_DATA,
  PATH_MAX_M,
  PATH_MIN_M,
  SOFT_ASSET_CAP,
} from './constants.js';
import { TornadoAudio } from './audio.js';
import { TerrainSystem } from './terrain.js';
import { createGhostPreview, generateAssetThumbnails, setGhostValid } from './assets.js';
import { TownManager } from './town.js';
import { PathSystem } from './path.js';
import { TornadoSystem } from './tornado.js';
import { SimulationEngine } from './physics.js';
import { GamingCaveEasterEgg } from './easter-egg.js';

const $ = (s) => document.querySelector(s);
const $$ = (s) => document.querySelectorAll(s);

/* =====================================================================
   Renderer, Scene, Camera & Postprocessing
   ===================================================================== */
const stage = $('#stage');
const renderer = new THREE.WebGLRenderer({ antialias: false, powerPreference: 'high-performance' });
const PR = Math.min(window.devicePixelRatio || 1, 1.35);
renderer.setPixelRatio(PR);
renderer.setSize(innerWidth, innerHeight);
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.05;
stage.appendChild(renderer.domElement);

const labelRenderer = new CSS2DRenderer({ element: $('#labels') });
labelRenderer.setSize(innerWidth, innerHeight);

const scene = new THREE.Scene();

const baseFov = innerWidth / innerHeight < 1.35 ? 50 : 44;
const camera = new THREE.PerspectiveCamera(baseFov, innerWidth / innerHeight, 0.2, 420);
camera.position.set(...CAMERA_PRESETS[0].pos);

const controls = new OrbitControls(camera, renderer.domElement);
controls.target.set(...CAMERA_PRESETS[0].target);
controls.enableDamping = true;
controls.dampingFactor = 0.08;
controls.screenSpacePanning = true;
controls.minDistance = 8;
controls.maxDistance = 125;
controls.maxPolarAngle = Math.PI * 0.47;

const rt = new THREE.WebGLRenderTarget(
  Math.floor(innerWidth * PR),
  Math.floor(innerHeight * PR),
  { type: THREE.HalfFloatType }
);
const composer = new EffectComposer(renderer, rt);
composer.setPixelRatio(PR);
composer.setSize(innerWidth, innerHeight);
composer.addPass(new RenderPass(scene, camera));
const bloom = new UnrealBloomPass(
  new THREE.Vector2(Math.max(1, Math.floor(innerWidth * 0.5)), Math.max(1, Math.floor(innerHeight * 0.5))),
  0.35,
  0.55,
  0.92
);
composer.addPass(bloom);
composer.addPass(new OutputPass());

/* =====================================================================
   Subsystems
   ===================================================================== */
const audio = new TornadoAudio();
const terrain = new TerrainSystem(scene);
const town = new TownManager(scene, terrain);
const pathSys = new PathSystem(scene, terrain);
const tornado = new TornadoSystem(scene, terrain);

const sim = new SimulationEngine({
  terrain,
  town,
  path: pathSys,
  tornado,
  audio,
  onPhaseChange: updateLaunchButtonState,
});

const easterEgg = new GamingCaveEasterEgg({
  camera,
  controls,
  sim,
  audio,
  fadeEl: $('#cutsceneFade'),
});

// Delegated click handler on Safe Shelter 3D pill (5 quick clicks -> Gaming Cave easter egg)
$('#labels').addEventListener('click', (e) => {
  const safePill = e.target.closest('.lbl3d.safe');
  if (!safePill) return;
  e.stopPropagation();
  const shelterId = Number(safePill.dataset.shelterId);
  const shelter =
    town.assets.find((a) => a.type === 'storm_shelter' && a.id === shelterId) ||
    town.assets.find((a) => a.type === 'storm_shelter');
  if (shelter) {
    easterEgg.registerShelterClick(shelter);
  }
});

// Load initial Pre-built Small Town + Farm Outskirts
town.loadPresetTown();

// Generate real 3D inventory thumbnails
const assetThumbnails = generateAssetThumbnails(renderer);

/* =====================================================================
   Interaction State & Raycasting
   ===================================================================== */
let currentMode = 'camera';     // 'camera' | 'place' | 'draw'
let placeSubTool = 'place';     // 'place' | 'erase'
let selectedAssetType = 'house';
let ghostRotY = 0;
let ghostPreview = null;
let lastGroundHit = null;
let followTwister = false;
let camTween = null;
let toastTimer = null;

const raycaster = new THREE.Raycaster();
const pointerNDC = new THREE.Vector2();

function showToast(msg, durationMs = 2400) {
  const el = $('#toast');
  el.textContent = msg;
  el.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.remove('show'), durationMs);
}

function updateAssetCounter() {
  $('#assetCountPill').textContent = `${town.assets.length} / ${SOFT_ASSET_CAP}`;
}

function updatePathHud() {
  const m = pathSys.getLengthMeters();
  const valid = pathSys.hasValidPath();
  $('#pathLengthLabel').innerHTML = valid
    ? `Path: <b>${m} m</b> (${PATH_MIN_M}–${PATH_MAX_M} m)`
    : `Path: <b style="color:#f87171">${m} m</b> (min ${PATH_MIN_M} m)`;
}

function updateEfUI(efVal) {
  const ef = EF_DATA[efVal];
  sim.setEfLevel(efVal);
  $('#efNum').textContent = `EF${ef.ef}`;
  $('#efKmh').textContent = `${ef.peakKmh} km/h`;
  $('#efBadge').style.background = ef.color;
  $('#efBadge').style.color = ef.badgeText;
  $('#efTitle').textContent = `EF${ef.ef} · ${ef.label} (${ef.speedRange})`;
  $('#efDesc').textContent = ef.desc;
}

function updateLaunchButtonState(activePhase) {
  const busy = activePhase >= 1 && activePhase <= 3;
  const launchBtn = $('#launchBtn');
  launchBtn.classList.toggle('busy', busy);
  launchBtn.textContent = busy ? '🔄 Relaunch!' : '🌪️ Launch Tornado!';
}

function rebuildGhostPreview() {
  if (ghostPreview) {
    scene.remove(ghostPreview);
    ghostPreview = null;
  }
  if (currentMode === 'place' && placeSubTool === 'place') {
    ghostPreview = createGhostPreview(selectedAssetType);
    ghostPreview.visible = false;
    scene.add(ghostPreview);
  }
}

function setMode(mode) {
  currentMode = mode;
  $$('#modeSwitch .modeBtn').forEach((b) => b.classList.toggle('on', b.dataset.mode === mode));
  $('#drawPathDeckBtn').classList.toggle('on', mode === 'draw');
  $('#pathBanner').classList.toggle('hidden', mode !== 'draw');
  stage.classList.toggle('draw-mode', mode === 'draw');
  // Allow camera orbit/pan/zoom in both Camera and Build modes; lock only while drawing path
  controls.enabled = mode !== 'draw';

  if (mode === 'place') {
    setDrawerOpen(true);
    pathSys.setCursor(0, 0, false);
    if (sim.phase === 4) {
      town.rebuild();
      sim.resetToCalm();
    }
  } else if (mode === 'draw') {
    setDrawerOpen(false);
    if (sim.phase === 4) {
      town.rebuild();
      sim.resetToCalm();
    }
  } else {
    setDrawerOpen(false);
    pathSys.setCursor(0, 0, false);
  }

  rebuildGhostPreview();
}

function setDrawerOpen(open) {
  $('#assetDrawer').classList.toggle('collapsed', !open);
  $('#drawerExpandTab').classList.toggle('hidden', open);
}

function setPlaceSubTool(sub) {
  placeSubTool = sub;
  $('#toolPlaceBtn').classList.toggle('on', sub === 'place');
  $('#toolEraseBtn').classList.toggle('on', sub === 'erase');
  $('#assetHintBar').textContent =
    sub === 'erase'
      ? 'Click item to remove · Esc / Done to exit'
      : ASSET_DEFS[selectedAssetType].hint;
  rebuildGhostPreview();
}

function selectCameraPreset(idx) {
  const preset = CAMERA_PRESETS[idx];
  if (!preset) return;
  followTwister = preset.id === 'follow';
  $$('#camBar .camBtn').forEach((b) => b.classList.toggle('on', Number(b.dataset.cam) === idx));

  const targetPos = new THREE.Vector3(...preset.pos);
  const targetLook = new THREE.Vector3(...preset.target);
  if (followTwister) {
    const focus = sim.phase >= 1 && sim.phase <= 3 ? tornado.funnelPos : pathSys.getPointAt(0.5);
    targetPos.set(focus.x + 14, 18, focus.z + 28);
    targetLook.set(focus.x, 5, focus.z);
  }

  camTween = {
    startPos: camera.position.clone(),
    startTarget: controls.target.clone(),
    endPos: targetPos,
    endTarget: targetLook,
    t: 0,
    dur: 0.65,
  };
}

/* =====================================================================
   Build Left Inventory Grid (Real 3D Rendered Asset Thumbnails)
   ===================================================================== */
function buildAssetDrawer() {
  const container = $('#assetList');
  container.innerHTML = '';

  const grid = document.createElement('div');
  grid.className = 'inventoryGrid';

  for (const def of ASSET_LIST) {
    const btn = document.createElement('button');
    btn.className = `assetItem${def.type === selectedAssetType ? ' on' : ''}`;
    btn.dataset.type = def.type;
    btn.title = `${def.name} — ${def.hint}`;

    const img = document.createElement('img');
    img.className = 'assetThumb';
    img.src = assetThumbnails[def.type];
    img.alt = def.name;
    img.draggable = false;

    const lbl = document.createElement('span');
    lbl.className = 'lbl';
    lbl.textContent = def.name;

    btn.append(img, lbl);
    btn.addEventListener('click', () => {
      selectedAssetType = def.type;
      $$('#assetList .assetItem').forEach((el) => el.classList.toggle('on', el === btn));
      setPlaceSubTool('place');
      if (currentMode !== 'place') setMode('place');
    });
    grid.appendChild(btn);
  }

  container.appendChild(grid);
}

/* =====================================================================
   Pointer Input Handling (Mouse + Touch Friendly)
   ===================================================================== */
function getGroundHit(clientX, clientY) {
  const rect = renderer.domElement.getBoundingClientRect();
  pointerNDC.x = ((clientX - rect.left) / rect.width) * 2 - 1;
  pointerNDC.y = -((clientY - rect.top) / rect.height) * 2 + 1;
  raycaster.setFromCamera(pointerNDC, camera);
  const hits = raycaster.intersectObject(terrain.groundMesh, false);
  return hits.length ? hits[0].point : null;
}

function updateGhostAt(clientX, clientY) {
  if (!ghostPreview || currentMode !== 'place' || placeSubTool !== 'place') return;
  const pt = getGroundHit(clientX, clientY);
  if (!pt) {
    ghostPreview.visible = false;
    lastGroundHit = null;
    return;
  }
  lastGroundHit = pt;
  ghostPreview.visible = true;
  ghostPreview.position.set(pt.x, terrain.getTerrainHeight(pt.x, pt.z), pt.z);
  ghostPreview.rotation.y = ghostRotY;
  const check = town.canPlace(selectedAssetType, pt.x, pt.z, ghostRotY);
  setGhostValid(ghostPreview, check.valid);
}

let activePointerId = null;
let pointerGesture = null;

renderer.domElement.addEventListener('contextmenu', (e) => {
  if (currentMode === 'place' || currentMode === 'draw') {
    e.preventDefault();
  }
});

renderer.domElement.addEventListener('pointerdown', (e) => {
  audio.unlock();

  if (currentMode === 'draw') {
    if (e.button !== 0 && e.pointerType === 'mouse') return;
    activePointerId = e.pointerId;
    renderer.domElement.setPointerCapture(e.pointerId);
    const pt = getGroundHit(e.clientX, e.clientY);
    if (pt) {
      pathSys.setCursor(pt.x, pt.z, true);
      pathSys.startDraw(pt.x, pt.z);
      updatePathHud();
    }
  } else if (currentMode === 'place') {
    pointerGesture = {
      id: e.pointerId,
      x: e.clientX,
      y: e.clientY,
      button: e.button,
      moved: false,
    };
  }
});

renderer.domElement.addEventListener('pointermove', (e) => {
  if (currentMode === 'place') {
    if (pointerGesture && e.pointerId === pointerGesture.id) {
      if (Math.hypot(e.clientX - pointerGesture.x, e.clientY - pointerGesture.y) >= 6) {
        pointerGesture.moved = true;
        if (ghostPreview) ghostPreview.visible = false;
      }
      return;
    }
    if (e.buttons === 0) {
      updateGhostAt(e.clientX, e.clientY);
    }
  } else if (currentMode === 'draw') {
    const pt = getGroundHit(e.clientX, e.clientY);
    if (pt) {
      pathSys.setCursor(pt.x, pt.z, true);
      if (pathSys.isDrawing && e.pointerId === activePointerId) {
        const res = pathSys.extendDraw(pt.x, pt.z);
        updatePathHud();
        if (res.capped) {
          showToast(`Max path length (${PATH_MAX_M} m) reached!`, 1500);
        }
      }
    } else {
      pathSys.setCursor(0, 0, false);
    }
  }
});

renderer.domElement.addEventListener('pointerup', (e) => {
  if (currentMode === 'draw' && pathSys.isDrawing && e.pointerId === activePointerId) {
    activePointerId = null;
    const res = pathSys.endDraw();
    updatePathHud();
    if (!res.ok) {
      audio.playUiPop('error');
      showToast(`Path too short (${res.lengthM} m). Drag at least ${PATH_MIN_M} m!`);
    } else {
      audio.playUiPop('place');
    }
  } else if (currentMode === 'place' && pointerGesture && e.pointerId === pointerGesture.id) {
    const { moved, button } = pointerGesture;
    pointerGesture = null;

    if (!moved) {
      if (button === 2) {
        setMode('camera');
        return;
      }
      if (button === 0 || e.pointerType !== 'mouse') {
        if (placeSubTool === 'place') {
          const pt = getGroundHit(e.clientX, e.clientY);
          if (!pt) return;
          const check = town.canPlace(selectedAssetType, pt.x, pt.z, ghostRotY);
          if (!check.valid) {
            audio.playUiPop('error');
            if (check.reason === 'cap') {
              showToast(`Build cap reached (${SOFT_ASSET_CAP} max) — erase an item first.`);
            } else if (check.reason === 'bounds') {
              showToast('Too close to the diorama edge!');
            } else {
              showToast('Overlaps an existing building or object!');
            }
            return;
          }
          town.placeAsset(selectedAssetType, pt.x, pt.z, ghostRotY);
          audio.playUiPop('place');
          updateAssetCounter();
          updateGhostAt(e.clientX, e.clientY);
        } else if (placeSubTool === 'erase') {
          const rect = renderer.domElement.getBoundingClientRect();
          pointerNDC.x = ((e.clientX - rect.left) / rect.width) * 2 - 1;
          pointerNDC.y = -((e.clientY - rect.top) / rect.height) * 2 + 1;
          raycaster.setFromCamera(pointerNDC, camera);
          const hitAsset = town.raycastAsset(raycaster);
          if (hitAsset) {
            town.eraseAsset(hitAsset);
            audio.playUiPop('erase');
            updateAssetCounter();
          }
        }
      }
    } else {
      updateGhostAt(e.clientX, e.clientY);
    }
  }
});

/* =====================================================================
   UI Button Wiring & Keyboard Shortcuts
   ===================================================================== */
buildAssetDrawer();
updateAssetCounter();
updatePathHud();
updateEfUI(3);
updateLaunchButtonState(0);

$('#goBtn').addEventListener('click', () => {
  audio.unlock();
  $('#start').style.display = 'none';
});

$$('#modeSwitch .modeBtn').forEach((btn) => {
  btn.addEventListener('click', () => setMode(btn.dataset.mode));
});

$$('#camBar .camBtn').forEach((btn) => {
  btn.addEventListener('click', () => selectCameraPreset(Number(btn.dataset.cam)));
});

$('#drawerCollapseBtn').addEventListener('click', () => setMode('camera'));
$('#buildDoneBtn').addEventListener('click', () => setMode('camera'));
$('#drawerExpandTab').addEventListener('click', () => setMode('place'));

$('#toolPlaceBtn').addEventListener('click', () => {
  setPlaceSubTool('place');
  if (currentMode !== 'place') setMode('place');
});

$('#toolEraseBtn').addEventListener('click', () => {
  setPlaceSubTool('erase');
  if (currentMode !== 'place') setMode('place');
});

$('#drawPathDrawerBtn').addEventListener('click', () => setMode('draw'));
$('#drawPathDeckBtn').addEventListener('click', () => setMode(currentMode === 'draw' ? 'camera' : 'draw'));
$('#pathDoneBtn').addEventListener('click', () => setMode('camera'));

function rotatePreview() {
  ghostRotY = (ghostRotY + Math.PI / 4) % (Math.PI * 2);
  if (ghostPreview && lastGroundHit) {
    ghostPreview.rotation.y = ghostRotY;
    const check = town.canPlace(selectedAssetType, lastGroundHit.x, lastGroundHit.z, ghostRotY);
    setGhostValid(ghostPreview, check.valid);
  }
  audio.playUiPop('place');
}

$('#rotateAssetBtn').addEventListener('click', rotatePreview);

$('#undoAssetBtn').addEventListener('click', () => {
  if (town.undo()) {
    audio.playUiPop('erase');
    updateAssetCounter();
  } else {
    showToast('Nothing left to undo.');
  }
});

let pathVariant = 0;
$('#defaultPathBtn').addEventListener('click', () => {
  pathVariant = (pathVariant + 1) % 2;
  pathSys.setDefaultPath(pathVariant);
  updatePathHud();
  audio.playUiPop('place');
});

$('#clearPathBtn').addEventListener('click', () => {
  pathSys.clearPath();
  updatePathHud();
  setMode('draw');
  showToast(`Drag on the ground to draw a new storm path (${PATH_MIN_M}–${PATH_MAX_M} m).`);
});

$('#efSlider').addEventListener('input', (e) => {
  updateEfUI(Number(e.target.value));
});

function launchTornado() {
  audio.unlock();
  if (!pathSys.hasValidPath()) {
    audio.playUiPop('error');
    showToast(`Draw a storm path first (at least ${PATH_MIN_M} m)!`);
    setMode('draw');
    return;
  }
  sim.paused = false;
  $('#pauseBtn').classList.remove('on');
  $('#pauseBtn').textContent = '⏸️ Pause';
  setMode('camera');
  setDrawerOpen(false);
  sim.launch(Number($('#efSlider').value));
}

$('#launchBtn').addEventListener('click', launchTornado);

$('#slowBtn').addEventListener('click', () => {
  sim.slowMo = !sim.slowMo;
  $('#slowBtn').classList.toggle('on', sim.slowMo);
});

$('#pauseBtn').addEventListener('click', () => {
  sim.paused = !sim.paused;
  $('#pauseBtn').classList.toggle('on', sim.paused);
  $('#pauseBtn').textContent = sim.paused ? '▶ Resume' : '⏸️ Pause';
});

$('#rebuildBtn').addEventListener('click', () => {
  town.rebuild();
  sim.resetToCalm();
  updateAssetCounter();
  audio.playUiPop('place');
  showToast('Town repaired — exact layout restored!');
});

$('#newTownBtn').addEventListener('click', () => {
  town.generateNewTown();
  sim.resetToCalm();
  updateAssetCounter();
  audio.playUiPop('place');
  showToast('Generated a brand new town & farm layout!');
});

$('#blankMapBtn').addEventListener('click', () => {
  town.loadBlankMap();
  sim.resetToCalm();
  updateAssetCounter();
  setMode('place');
  setPlaceSubTool('place');
  audio.playUiPop('erase');
  showToast('Blank map ready — build your own town!');
});

// Teacher Controls Panel
$('#gearBtn').addEventListener('click', () => $('#panel').classList.toggle('open'));

$('#tLabels').addEventListener('change', (e) => {
  sim.labelsEnabled = e.target.checked;
  $('#labels').classList.toggle('labels-hidden', !sim.labelsEnabled);
});

$('#tSound').addEventListener('change', (e) => {
  audio.setEnabled(e.target.checked);
});

$('#tShake').addEventListener('change', (e) => {
  sim.shakeEnabled = e.target.checked;
});

$('#tLightning').addEventListener('change', (e) => {
  sim.lightningEnabled = e.target.checked;
});

$('#fsBtn').addEventListener('click', () => {
  if (!document.fullscreenElement) {
    document.documentElement.requestFullscreen?.().catch(() => {});
  } else {
    document.exitFullscreen?.().catch(() => {});
  }
});

function toggleCleanView(forceState = null) {
  const next = forceState !== null ? forceState : !document.body.classList.contains('clean');
  document.body.classList.toggle('clean', next);
  if (next) $('#panel').classList.remove('open');
}

$('#hideBtn').addEventListener('click', () => toggleCleanView(true));
$('#exitCleanBtn').addEventListener('click', () => toggleCleanView(false));

window.addEventListener('keydown', (e) => {
  if (easterEgg.isActive()) {
    if (e.key === 'Escape') easterEgg.requestExit();
    return;
  }
  if (e.target.tagName === 'INPUT' && e.target.type !== 'range') return;

  if (e.code === 'Space') {
    e.preventDefault();
    if (sim.phase === 0 || sim.phase === 4) launchTornado();
    else $('#pauseBtn').click();
  } else if (e.key >= '1' && e.key <= '5') {
    $('#efSlider').value = e.key;
    updateEfUI(Number(e.key));
  } else if (e.key === 'r' || e.key === 'R') {
    if (currentMode === 'place') rotatePreview();
  } else if (e.key === 'h' || e.key === 'H') {
    toggleCleanView();
  } else if (e.key === 'Escape') {
    if (document.body.classList.contains('clean')) toggleCleanView(false);
    else if (currentMode === 'draw' || currentMode === 'place') setMode('camera');
    else $('#panel').classList.remove('open');
  } else if (e.key === 'l' || e.key === 'L') {
    $('#tLabels').checked = !$('#tLabels').checked;
    $('#tLabels').dispatchEvent(new Event('change'));
  } else if (e.key === 't' || e.key === 'T') {
    $('#panel').classList.toggle('open');
  } else if (e.key === '0') {
    $('#rebuildBtn').click();
  }
});

/* =====================================================================
   Resize & Render Loop
   ===================================================================== */
window.addEventListener('resize', () => {
  camera.aspect = innerWidth / innerHeight;
  camera.fov = innerWidth / innerHeight < 1.35 ? 50 : 44;
  camera.updateProjectionMatrix();
  renderer.setSize(innerWidth, innerHeight);
  labelRenderer.setSize(innerWidth, innerHeight);
  composer.setSize(innerWidth, innerHeight);
  bloom.setSize(Math.max(1, Math.floor(innerWidth * 0.5)), Math.max(1, Math.floor(innerHeight * 0.5)));
  easterEgg.resize(innerWidth, innerHeight);
});

let lastTime = performance.now();
let elapsed = 0;
const shakeOffset = new THREE.Vector3();
const _followTarget = new THREE.Vector3();
const _followDelta = new THREE.Vector3();

function animate(now) {
  requestAnimationFrame(animate);
  if (document.hidden) {
    lastTime = now;
    return;
  }
  const rawDt = Math.max(0, Math.min(0.05, (now - lastTime) / 1000));
  lastTime = now;
  elapsed += rawDt;

  if (easterEgg.isActive()) {
    const renderCave = easterEgg.update(rawDt);
    if (renderCave) {
      easterEgg.render(renderer);
    } else {
      camera.updateMatrixWorld();
      composer.render();
      labelRenderer.render(scene, camera);
    }
    return;
  }

  if (camTween) {
    camTween.t = Math.min(1, camTween.t + rawDt / camTween.dur);
    const k = 1 - Math.pow(1 - camTween.t, 3);
    camera.position.lerpVectors(camTween.startPos, camTween.endPos, k);
    controls.target.lerpVectors(camTween.startTarget, camTween.endTarget, k);
    if (camTween.t >= 1) camTween = null;
  } else if (followTwister && sim.phase >= 1 && sim.phase <= 3) {
    const focus = tornado.funnelPos;
    _followTarget.set(focus.x, 5.5, focus.z);
    _followDelta.copy(_followTarget).sub(controls.target);
    const f = Math.min(1, rawDt * 4.5);
    controls.target.addScaledVector(_followDelta, f);
    camera.position.addScaledVector(_followDelta, f);
  }

  controls.update();

  const camDist = camera.position.distanceTo(controls.target);
  sim.update(rawDt, elapsed, camDist, camera.position.y);

  shakeOffset.set(0, 0, 0);
  if (sim.shakeEnabled && sim.cameraShake > 0.002 && !sim.paused) {
    const s = sim.cameraShake * (1 - Math.min(0.7, (camDist - 25) * 0.01));
    shakeOffset.set(
      (Math.random() - 0.5) * s,
      (Math.random() - 0.5) * s * 0.8,
      (Math.random() - 0.5) * s
    );
    camera.position.add(shakeOffset);
  }

  composer.render();
  labelRenderer.render(scene, camera);

  if (shakeOffset.lengthSq() > 0) {
    camera.position.sub(shakeOffset);
  }
}

requestAnimationFrame(animate);
