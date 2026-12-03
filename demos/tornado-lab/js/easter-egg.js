import * as THREE from 'three';
import { clamp, lerp, smoothstep } from './constants.js';

const CLICK_WINDOW_MS = 4500;
const REQUIRED_CLICKS = 5;

const ZOOM_IN_DUR = 1.35;
const CAVE_DUR = 7.85;
const FADE_OUT_DUR = 0.65;
const RESTORE_DUR = 0.55;

function easeInOutCubic(t) {
  return t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;
}

/**
 * Secret "Chakravuth's Gaming Cave" easter egg triggered by 5 quick clicks
 * on the 🛡️ Safe Shelter pill.
 */
export class GamingCaveEasterEgg {
  constructor({ camera, controls, sim, audio, fadeEl }) {
    this.camera = camera;
    this.controls = controls;
    this.sim = sim;
    this.audio = audio;
    this.fadeEl = fadeEl;

    this.clicks = [];
    this.lastShelterId = null;

    this.active = false;
    this.phase = 'idle'; // 'idle' | 'zoom_in' | 'cave' | 'fade_out' | 'restore'
    this.phaseTime = 0;
    this.caveElapsed = 0;

    this._savedCamPos = new THREE.Vector3();
    this._savedTarget = new THREE.Vector3();
    this._savedControlsEnabled = true;
    this._savedPaused = false;

    this._zoomStartPos = new THREE.Vector3();
    this._zoomStartTarget = new THREE.Vector3();
    this._zoomEndPos = new THREE.Vector3();
    this._zoomEndTarget = new THREE.Vector3();

    this.caveScene = null;
    this.caveCamera = null;
    this.animRefs = null;

    // Procedural 120 BPM synth music state
    this._musicGain = null;
    this._musicTimer = null;
    this._musicStep = 0;
  }

  isActive() {
    return this.active;
  }

  registerShelterClick(shelterAsset) {
    if (this.active || !shelterAsset) return;
    const now = performance.now();
    if (this.lastShelterId !== shelterAsset.id) {
      this.clicks = [];
      this.lastShelterId = shelterAsset.id;
    }
    this.clicks.push(now);
    this.clicks = this.clicks.filter((t) => now - t <= CLICK_WINDOW_MS);

    if (this.clicks.length >= REQUIRED_CLICKS) {
      this.clicks = [];
      this.start(shelterAsset);
    }
  }

  start(shelterAsset) {
    if (this.active) return;
    this.active = true;
    this.phase = 'zoom_in';
    this.phaseTime = 0;
    this.caveElapsed = 0;

    this._savedCamPos.copy(this.camera.position);
    this._savedTarget.copy(this.controls.target);
    this._savedControlsEnabled = this.controls.enabled;
    this._savedPaused = this.sim.paused;

    this.controls.enabled = false;
    this.sim.paused = true;
    if (this.audio) {
      this.audio.update(0, 1, 50, true);
    }

    this._zoomStartPos.copy(this.camera.position);
    this._zoomStartTarget.copy(this.controls.target);

    // Compute world-space entry point right at the shelter's front blast door
    const forward = new THREE.Vector3(0, 0, 1).applyQuaternion(shelterAsset.root.quaternion).normalize();
    const shelterPos = shelterAsset.root.position;
    this._zoomEndPos
      .copy(shelterPos)
      .addScaledVector(forward, 1.35)
      .add(new THREE.Vector3(0, 1.05, 0));
    this._zoomEndTarget
      .copy(shelterPos)
      .addScaledVector(forward, 0.15)
      .add(new THREE.Vector3(0, 0.85, 0));

    document.body.classList.add('cutscene-active');
    if (this.fadeEl) this.fadeEl.style.opacity = '0';

    this._ensureCaveScene();
  }

  requestExit() {
    if (!this.active) return;
    if (this.phase === 'cave') {
      this.phase = 'fade_out';
      this.phaseTime = 0;
    } else if (this.phase === 'zoom_in') {
      this._restoreMainScene();
      this.phase = 'restore';
      this.phaseTime = 0;
    }
  }

  resize(w, h) {
    if (!this.caveCamera) return;
    this.caveCamera.aspect = w / h;
    this.caveCamera.fov = w / h < 1.35 ? 54 : 46;
    this.caveCamera.updateProjectionMatrix();
  }

  /**
   * Advances the cutscene state machine.
   * Returns `true` when the caller should render the Gaming Cave scene instead of the town.
   */
  update(dt) {
    if (!this.active) return false;
    this.phaseTime += dt;

    if (this.phase === 'zoom_in') {
      const t = clamp(this.phaseTime / ZOOM_IN_DUR, 0, 1);
      const k = easeInOutCubic(t);
      this.camera.position.lerpVectors(this._zoomStartPos, this._zoomEndPos, k);
      this.controls.target.lerpVectors(this._zoomStartTarget, this._zoomEndTarget, k);
      this.camera.lookAt(this.controls.target);

      const fade = smoothstep(0.62, 1.0, t);
      if (this.fadeEl) this.fadeEl.style.opacity = String(fade);

      if (t >= 1) {
        this.phase = 'cave';
        this.phaseTime = 0;
        this.caveElapsed = 0;
        this._startMusic();
      }
      return false;
    }

    if (this.phase === 'cave') {
      this.caveElapsed += dt;
      const fade = 1 - smoothstep(0.0, 0.65, this.phaseTime);
      if (this.fadeEl) this.fadeEl.style.opacity = String(fade);

      this._updateCaveAnimation(this.caveElapsed, dt);

      if (this.phaseTime >= CAVE_DUR) {
        this.phase = 'fade_out';
        this.phaseTime = 0;
      }
      return true;
    }

    if (this.phase === 'fade_out') {
      this.caveElapsed += dt;
      const t = clamp(this.phaseTime / FADE_OUT_DUR, 0, 1);
      if (this.fadeEl) this.fadeEl.style.opacity = String(smoothstep(0, 1, t));

      if (this._musicGain && this.audio && this.audio.ctx) {
        this._musicGain.gain.setTargetAtTime(0.0001, this.audio.ctx.currentTime, 0.12);
      }

      this._updateCaveAnimation(this.caveElapsed, dt);

      if (t >= 1) {
        this._restoreMainScene();
        this.phase = 'restore';
        this.phaseTime = 0;
        return false;
      }
      return true;
    }

    if (this.phase === 'restore') {
      const t = clamp(this.phaseTime / RESTORE_DUR, 0, 1);
      if (this.fadeEl) this.fadeEl.style.opacity = String(1 - smoothstep(0, 1, t));
      if (t >= 1) {
        if (this.fadeEl) this.fadeEl.style.opacity = '0';
        this.active = false;
        this.phase = 'idle';
      }
      return false;
    }

    return false;
  }

  render(renderer) {
    if (!this.caveScene || !this.caveCamera) return;
    renderer.render(this.caveScene, this.caveCamera);
  }

  _restoreMainScene() {
    this._stopMusic();
    this.camera.position.copy(this._savedCamPos);
    this.controls.target.copy(this._savedTarget);
    this.camera.lookAt(this.controls.target);
    this.controls.enabled = this._savedControlsEnabled;
    this.controls.update();
    this.sim.paused = this._savedPaused;
    document.body.classList.remove('cutscene-active');
  }

  /* =====================================================================
     Procedural 120 BPM Upbeat Gaming Synth Beat
     ===================================================================== */
  _startMusic() {
    if (!this.audio || !this.audio.enabled) return;
    this.audio.unlock();
    const ctx = this.audio.ctx;
    if (!ctx) return;

    this._stopMusic();
    this._musicStep = 0;

    const gain = ctx.createGain();
    gain.gain.value = 0.001;
    gain.gain.setTargetAtTime(0.24, ctx.currentTime, 0.12);
    gain.connect(this.audio.master || ctx.destination);
    this._musicGain = gain;

    // 120 BPM 16th-note stepper = 125 ms per step
    const bassNotes = [130.81, 0, 130.81, 164.81, 146.83, 0, 196.0, 164.81];
    const leadNotes = [
      523.25, 659.25, 783.99, 659.25, 1046.5, 783.99, 659.25, 783.99,
      587.33, 698.46, 880.0, 698.46, 987.77, 880.0, 783.99, 659.25,
    ];

    const tick = () => {
      if (!this._musicGain || !this.audio.ctx || !this.audio.enabled) return;
      const now = ctx.currentTime;
      const step = this._musicStep++;

      // Kick on beats 0, 4, 8, 12
      if (step % 4 === 0) {
        const osc = ctx.createOscillator();
        const g = ctx.createGain();
        osc.type = 'sine';
        osc.frequency.setValueAtTime(145, now);
        osc.frequency.exponentialRampToValueAtTime(42, now + 0.11);
        g.gain.setValueAtTime(0.65, now);
        g.gain.exponentialRampToValueAtTime(0.001, now + 0.14);
        osc.connect(g);
        g.connect(gain);
        osc.start(now);
        osc.stop(now + 0.15);
      }

      // Crisp hi-hat on off-beats
      if (step % 2 === 1 && this.audio.noiseBuf) {
        const src = ctx.createBufferSource();
        src.buffer = this.audio.noiseBuf;
        const hp = ctx.createBiquadFilter();
        hp.type = 'highpass';
        hp.frequency.value = 6500;
        const g = ctx.createGain();
        g.gain.setValueAtTime(0.14, now);
        g.gain.exponentialRampToValueAtTime(0.001, now + 0.045);
        src.connect(hp);
        hp.connect(g);
        g.connect(gain);
        src.start(now);
        src.stop(now + 0.05);
      }

      // Bouncy synth bass on 8th notes
      if (step % 2 === 0) {
        const freq = bassNotes[(step >> 1) % bassNotes.length];
        if (freq > 0) {
          const osc = ctx.createOscillator();
          const lp = ctx.createBiquadFilter();
          const g = ctx.createGain();
          osc.type = 'sawtooth';
          osc.frequency.setValueAtTime(freq, now);
          lp.type = 'lowpass';
          lp.frequency.value = 620;
          g.gain.setValueAtTime(0.26, now);
          g.gain.exponentialRampToValueAtTime(0.001, now + 0.19);
          osc.connect(lp);
          lp.connect(g);
          g.connect(gain);
          osc.start(now);
          osc.stop(now + 0.2);
        }
      }

      // Cheerful chiptune arpeggio lead
      const leadFreq = leadNotes[step % leadNotes.length];
      const osc = ctx.createOscillator();
      const g = ctx.createGain();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(leadFreq, now);
      g.gain.setValueAtTime(0.16, now);
      g.gain.exponentialRampToValueAtTime(0.001, now + 0.11);
      osc.connect(g);
      g.connect(gain);
      osc.start(now);
      osc.stop(now + 0.12);
    };

    tick();
    this._musicTimer = window.setInterval(tick, 125);
  }

  _stopMusic() {
    if (this._musicTimer !== null) {
      clearInterval(this._musicTimer);
      this._musicTimer = null;
    }
    if (this._musicGain && this.audio && this.audio.ctx) {
      try {
        this._musicGain.disconnect();
      } catch (_) {}
    }
    this._musicGain = null;
  }

  /* =====================================================================
     3D Gaming Cave Diorama Construction (Lazy)
     ===================================================================== */
  _ensureCaveScene() {
    if (this.caveScene) return;

    const scene = new THREE.Scene();
    scene.background = new THREE.Color(0x090b16);
    scene.fog = new THREE.Fog(0x090b16, 8, 22);

    const aspect = window.innerWidth / window.innerHeight;
    const cam = new THREE.PerspectiveCamera(aspect < 1.35 ? 54 : 46, aspect, 0.1, 60);

    // Lighting — warm key light so brown complexion & facial details pop cleanly
    const hemi = new THREE.HemisphereLight(0xbcd4ff, 0x261d33, 1.05);
    scene.add(hemi);

    const keyLight = new THREE.DirectionalLight(0xfff1dc, 1.25);
    keyLight.position.set(2.5, 4.2, 4.5);
    scene.add(keyLight);

    const cyanLight = new THREE.PointLight(0x22d3ee, 2.4, 9);
    cyanLight.position.set(-1.6, 2.2, -1.6);
    scene.add(cyanLight);

    const magentaLight = new THREE.PointLight(0xe879f9, 2.2, 9);
    magentaLight.position.set(2.1, 2.1, -1.2);
    scene.add(magentaLight);

    // Room Shell (8.6 W x 4.4 H x 7.4 D)
    const W = 8.6;
    const H = 4.4;
    const D = 7.4;

    const wallMat = new THREE.MeshStandardMaterial({ color: 0x1e2438, roughness: 0.85 });
    const floorMat = new THREE.MeshStandardMaterial({ color: 0x26202c, roughness: 0.78 });
    const ceilMat = new THREE.MeshStandardMaterial({ color: 0x151929, roughness: 0.9 });
    const beamMat = new THREE.MeshStandardMaterial({ color: 0x2d354d, roughness: 0.72, metalness: 0.25 });

    const floor = new THREE.Mesh(new THREE.BoxGeometry(W, 0.2, D), floorMat);
    floor.position.set(0, -0.1, 0);
    scene.add(floor);

    const ceiling = new THREE.Mesh(new THREE.BoxGeometry(W, 0.2, D), ceilMat);
    ceiling.position.set(0, H + 0.1, 0);
    scene.add(ceiling);

    const backWall = new THREE.Mesh(new THREE.BoxGeometry(W, H, 0.2), wallMat);
    backWall.position.set(0, H * 0.5, -D * 0.5 - 0.1);
    scene.add(backWall);

    const leftWall = new THREE.Mesh(new THREE.BoxGeometry(0.2, H, D), wallMat);
    leftWall.position.set(-W * 0.5 - 0.1, H * 0.5, 0);
    scene.add(leftWall);

    const rightWall = new THREE.Mesh(new THREE.BoxGeometry(0.2, H, D), wallMat);
    rightWall.position.set(W * 0.5 + 0.1, H * 0.5, 0);
    scene.add(rightWall);

    // Bunker ceiling beams & glowing RGB cove strips
    for (const bz of [-2.4, 0, 2.4]) {
      const beam = new THREE.Mesh(new THREE.BoxGeometry(W, 0.24, 0.35), beamMat);
      beam.position.set(0, H - 0.12, bz);
      scene.add(beam);
    }

    const coveMat = new THREE.MeshBasicMaterial({ color: 0x22d3ee });
    const backCove = new THREE.Mesh(new THREE.BoxGeometry(W - 0.4, 0.08, 0.08), coveMat);
    backCove.position.set(0, H - 0.18, -D * 0.5 + 0.05);
    scene.add(backCove);

    const leftCove = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.08, D - 0.4), coveMat);
    leftCove.position.set(-W * 0.5 + 0.05, H - 0.18, 0);
    scene.add(leftCove);

    // Gaming rug under desk & chair
    const rugBorder = new THREE.Mesh(
      new THREE.BoxGeometry(4.4, 0.03, 3.4),
      new THREE.MeshBasicMaterial({ color: 0x38bdf8 })
    );
    rugBorder.position.set(0.1, 0.015, -1.1);
    scene.add(rugBorder);

    const rugInner = new THREE.Mesh(
      new THREE.BoxGeometry(4.18, 0.035, 3.18),
      new THREE.MeshStandardMaterial({ color: 0x171a2e, roughness: 0.95 })
    );
    rugInner.position.set(0.1, 0.018, -1.1);
    scene.add(rugInner);

    // Bunker Blast Hatch Door on Left Wall (ties back to Safe Shelter exterior)
    const hatchGroup = new THREE.Group();
    hatchGroup.position.set(-W * 0.5 + 0.04, 1.35, 0.9);
    const hatchFrame = new THREE.Mesh(
      new THREE.BoxGeometry(0.14, 2.5, 1.55),
      new THREE.MeshStandardMaterial({ color: 0x475569, roughness: 0.45, metalness: 0.7 })
    );
    const hatchDoor = new THREE.Mesh(
      new THREE.BoxGeometry(0.18, 2.2, 1.25),
      new THREE.MeshStandardMaterial({ color: 0x334155, roughness: 0.4, metalness: 0.75 })
    );
    const hatchWheel = new THREE.Mesh(
      new THREE.CylinderGeometry(0.24, 0.24, 0.12, 12),
      new THREE.MeshStandardMaterial({ color: 0x22c55e, roughness: 0.35, metalness: 0.5 })
    );
    hatchWheel.rotation.z = Math.PI * 0.5;
    hatchWheel.position.set(0.1, 0, 0.28);
    hatchGroup.add(hatchFrame, hatchDoor, hatchWheel);
    scene.add(hatchGroup);

    // Back Wall Sign: "Chakravuth's Gaming Cave"
    const signTex = this._makeWallSignTexture();
    const signFrame = new THREE.Mesh(
      new THREE.BoxGeometry(5.1, 1.3, 0.1),
      new THREE.MeshStandardMaterial({ color: 0x0f172a, roughness: 0.4, metalness: 0.5 })
    );
    signFrame.position.set(0, 3.05, -D * 0.5 + 0.06);
    scene.add(signFrame);

    const signFace = new THREE.Mesh(
      new THREE.PlaneGeometry(4.92, 1.14),
      new THREE.MeshBasicMaterial({ map: signTex })
    );
    signFace.position.set(0, 3.05, -D * 0.5 + 0.12);
    scene.add(signFace);

    // Hexagonal RGB Wall Panels flanking the sign
    const hexGeo = new THREE.CylinderGeometry(0.28, 0.28, 0.07, 6);
    const hexPanels = [];
    const hexCoords = [
      [-3.25, 3.2], [-2.82, 2.9], [-3.25, 2.6],
      [3.25, 3.2], [2.82, 2.9], [3.25, 2.6],
    ];
    hexCoords.forEach(([hx, hy], idx) => {
      const m = new THREE.MeshBasicMaterial({ color: idx % 2 === 0 ? 0x38bdf8 : 0xe879f9 });
      const hex = new THREE.Mesh(hexGeo, m);
      hex.rotation.x = Math.PI * 0.5;
      hex.position.set(hx, hy, -D * 0.5 + 0.06);
      scene.add(hex);
      hexPanels.push({ mat: m, phase: idx * 0.9 });
    });

    // =====================================================================
    // Gaming Desk & Great Gaming Rig
    // =====================================================================
    const deskGroup = new THREE.Group();
    deskGroup.position.set(0.1, 0, -2.25);
    scene.add(deskGroup);

    const deskTopMat = new THREE.MeshStandardMaterial({ color: 0x181b28, roughness: 0.45, metalness: 0.2 });
    const legMat = new THREE.MeshStandardMaterial({ color: 0x0f172a, roughness: 0.5, metalness: 0.65 });

    const deskTop = new THREE.Mesh(new THREE.BoxGeometry(3.8, 0.1, 1.45), deskTopMat);
    deskTop.position.set(0, 0.92, 0);
    deskGroup.add(deskTop);

    for (const lx of [-1.72, 1.72]) {
      for (const lz of [-0.58, 0.58]) {
        const leg = new THREE.Mesh(new THREE.BoxGeometry(0.1, 0.88, 0.1), legMat);
        leg.position.set(lx, 0.44, lz);
        deskGroup.add(leg);
      }
    }

    // Glowing RGB desk mat
    const matBorder = new THREE.Mesh(
      new THREE.BoxGeometry(1.75, 0.015, 0.72),
      coveMat
    );
    matBorder.position.set(-0.22, 0.978, 0.2);
    const deskMat = new THREE.Mesh(
      new THREE.BoxGeometry(1.7, 0.02, 0.67),
      new THREE.MeshStandardMaterial({ color: 0x0f1322, roughness: 0.9 })
    );
    deskMat.position.set(-0.22, 0.98, 0.2);
    deskGroup.add(matBorder, deskMat);

    // Main Ultrawide Gaming Monitor (animated blocky game canvas)
    const mainScreenCanvas = document.createElement('canvas');
    mainScreenCanvas.width = 512;
    mainScreenCanvas.height = 256;
    const mainScreenCtx = mainScreenCanvas.getContext('2d');
    const mainScreenTex = new THREE.CanvasTexture(mainScreenCanvas);

    const monGroup = new THREE.Group();
    monGroup.position.set(-0.22, 1.46, -0.35);
    const bezelMat = new THREE.MeshStandardMaterial({ color: 0x0b0f19, roughness: 0.4, metalness: 0.5 });
    const monStand = new THREE.Mesh(new THREE.BoxGeometry(0.12, 0.42, 0.12), legMat);
    monStand.position.set(0, -0.28, -0.05);
    const monBase = new THREE.Mesh(new THREE.BoxGeometry(0.55, 0.03, 0.28), legMat);
    monBase.position.set(0, -0.48, 0.02);
    const monBody = new THREE.Mesh(new THREE.BoxGeometry(1.68, 0.84, 0.07), bezelMat);
    const monScreen = new THREE.Mesh(
      new THREE.PlaneGeometry(1.58, 0.74),
      new THREE.MeshBasicMaterial({ map: mainScreenTex })
    );
    monScreen.position.set(0, 0, 0.04);
    monGroup.add(monStand, monBase, monBody, monScreen);
    deskGroup.add(monGroup);

    // Secondary Side Monitor (Music Equalizer / Chat)
    const sideScreenCanvas = document.createElement('canvas');
    sideScreenCanvas.width = 256;
    sideScreenCanvas.height = 256;
    const sideScreenCtx = sideScreenCanvas.getContext('2d');
    const sideScreenTex = new THREE.CanvasTexture(sideScreenCanvas);

    const sideMon = new THREE.Group();
    sideMon.position.set(-1.38, 1.44, -0.14);
    sideMon.rotation.y = 0.45;
    const sideStand = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.38, 0.08), legMat);
    sideStand.position.set(0, -0.28, -0.04);
    const sideBody = new THREE.Mesh(new THREE.BoxGeometry(0.76, 0.78, 0.06), bezelMat);
    const sideScreen = new THREE.Mesh(
      new THREE.PlaneGeometry(0.68, 0.7),
      new THREE.MeshBasicMaterial({ map: sideScreenTex })
    );
    sideScreen.position.set(0, 0, 0.035);
    sideMon.add(sideStand, sideBody, sideScreen);
    deskGroup.add(sideMon);

    // RGB Gaming PC Tower on right of desk
    const pcGroup = new THREE.Group();
    pcGroup.position.set(1.32, 1.45, -0.12);
    const pcCase = new THREE.Mesh(
      new THREE.BoxGeometry(0.56, 0.96, 0.92),
      new THREE.MeshStandardMaterial({ color: 0x0f172a, roughness: 0.35, metalness: 0.65 })
    );
    const pcGlass = new THREE.Mesh(
      new THREE.PlaneGeometry(0.78, 0.82),
      new THREE.MeshStandardMaterial({
        color: 0x0ea5e9,
        transparent: true,
        opacity: 0.25,
        roughness: 0.1,
        metalness: 0.8,
      })
    );
    pcGlass.rotation.y = -Math.PI * 0.5;
    pcGlass.position.set(-0.285, 0, 0);

    const gpuBar = new THREE.Mesh(
      new THREE.BoxGeometry(0.18, 0.08, 0.48),
      new THREE.MeshBasicMaterial({ color: 0xe879f9 })
    );
    gpuBar.position.set(-0.08, -0.06, 0.02);

    const ramStrip = new THREE.Mesh(
      new THREE.BoxGeometry(0.06, 0.22, 0.08),
      new THREE.MeshBasicMaterial({ color: 0x38bdf8 })
    );
    ramStrip.position.set(-0.06, 0.18, -0.12);

    pcGroup.add(pcCase, pcGlass, gpuBar, ramStrip);

    // 3 Spinning RGB Front Fans on PC Tower
    const pcFans = [];
    for (let f = 0; f < 3; f++) {
      const fanGroup = new THREE.Group();
      fanGroup.position.set(0, 0.28 - f * 0.28, 0.47);
      const ring = new THREE.Mesh(
        new THREE.TorusGeometry(0.105, 0.018, 8, 18),
        new THREE.MeshBasicMaterial({ color: f === 1 ? 0xe879f9 : 0x22d3ee })
      );
      const blade1 = new THREE.Mesh(
        new THREE.BoxGeometry(0.17, 0.035, 0.015),
        new THREE.MeshBasicMaterial({ color: 0x94a3b8 })
      );
      const blade2 = blade1.clone();
      blade2.rotation.z = Math.PI * 0.5;
      fanGroup.add(ring, blade1, blade2);
      pcGroup.add(fanGroup);
      pcFans.push(fanGroup);
    }
    deskGroup.add(pcGroup);

    // RGB Mechanical Keyboard + Gaming Mouse + Streaming Mic + Drink Can
    const kbBody = new THREE.Mesh(
      new THREE.BoxGeometry(0.84, 0.04, 0.28),
      new THREE.MeshStandardMaterial({ color: 0x1e293b, roughness: 0.45 })
    );
    kbBody.position.set(-0.36, 1.01, 0.22);
    const kbKeys = new THREE.Mesh(
      new THREE.BoxGeometry(0.78, 0.02, 0.22),
      new THREE.MeshBasicMaterial({ color: 0x38bdf8 })
    );
    kbKeys.position.set(-0.36, 1.03, 0.22);
    deskGroup.add(kbBody, kbKeys);

    const mouse = new THREE.Mesh(
      new THREE.BoxGeometry(0.12, 0.05, 0.19),
      new THREE.MeshStandardMaterial({ color: 0x0f172a, roughness: 0.35 })
    );
    mouse.position.set(0.32, 1.015, 0.24);
    const mouseRgb = new THREE.Mesh(
      new THREE.BoxGeometry(0.08, 0.02, 0.14),
      new THREE.MeshBasicMaterial({ color: 0xe879f9 })
    );
    mouseRgb.position.set(0.32, 1.035, 0.24);
    deskGroup.add(mouse, mouseRgb);

    // Drink can on desk
    const can = new THREE.Mesh(
      new THREE.CylinderGeometry(0.06, 0.06, 0.19, 12),
      new THREE.MeshStandardMaterial({ color: 0x22c55e, roughness: 0.3, metalness: 0.6 })
    );
    can.position.set(0.78, 1.07, 0.28);
    deskGroup.add(can);

    // =====================================================================
    // Gaming Chair + Blocky Roblox/Minecraft Boy ("Chakravuth")
    // =====================================================================
    const chairRig = new THREE.Group();
    chairRig.position.set(-0.08, 0, -1.05);
    chairRig.rotation.y = Math.PI; // Facing desk (-Z)
    scene.add(chairRig);

    const chairBlack = new THREE.MeshStandardMaterial({ color: 0x111827, roughness: 0.55 });
    const chairAccent = new THREE.MeshStandardMaterial({ color: 0xef4444, roughness: 0.5 });

    // Chair base & stem
    const chairStem = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.07, 0.45, 10), legMat);
    chairStem.position.set(0, 0.26, 0);
    chairRig.add(chairStem);

    for (let s = 0; s < 5; s++) {
      const ang = (s / 5) * Math.PI * 2;
      const spoke = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.05, 0.42), legMat);
      spoke.position.set(Math.sin(ang) * 0.2, 0.06, Math.cos(ang) * 0.2);
      spoke.rotation.y = ang;
      chairRig.add(spoke);
    }

    // Swiveling upper chair + seated boy group
    const swivelGroup = new THREE.Group();
    chairRig.add(swivelGroup);

    const seatCushion = new THREE.Mesh(new THREE.BoxGeometry(0.86, 0.14, 0.82), chairBlack);
    seatCushion.position.set(0, 0.52, 0);
    const seatBack = new THREE.Mesh(new THREE.BoxGeometry(0.82, 1.18, 0.16), chairBlack);
    seatBack.position.set(0, 1.12, -0.34);
    const backStripe = new THREE.Mesh(new THREE.BoxGeometry(0.24, 1.06, 0.175), chairAccent);
    backStripe.position.set(0, 1.12, -0.34);
    const headPillow = new THREE.Mesh(new THREE.BoxGeometry(0.46, 0.2, 0.12), chairAccent);
    headPillow.position.set(0, 1.56, -0.23);

    for (const side of [-1, 1]) {
      const armPost = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.26, 0.08), legMat);
      armPost.position.set(side * 0.44, 0.68, 0.02);
      const armPad = new THREE.Mesh(new THREE.BoxGeometry(0.12, 0.06, 0.46), chairBlack);
      armPad.position.set(side * 0.44, 0.82, 0.06);
      swivelGroup.add(armPost, armPad);
    }
    swivelGroup.add(seatCushion, seatBack, backStripe, headPillow);

    // Blocky Boy (Roblox / Minecraft aesthetic, warm brown complexion)
    const boyRoot = new THREE.Group();
    boyRoot.position.set(0, 0.59, -0.02);
    swivelGroup.add(boyRoot);

    const skinMat = new THREE.MeshStandardMaterial({ color: 0x935b34, roughness: 0.72 });
    const hairMat = new THREE.MeshStandardMaterial({ color: 0x18181b, roughness: 0.82 });
    const hoodieMat = new THREE.MeshStandardMaterial({ color: 0x0284c7, roughness: 0.72 });
    const hoodieTrimMat = new THREE.MeshStandardMaterial({ color: 0x0f172a, roughness: 0.78 });
    const pantsMat = new THREE.MeshStandardMaterial({ color: 0x1e293b, roughness: 0.85 });
    const shoeMat = new THREE.MeshStandardMaterial({ color: 0xf8fafc, roughness: 0.65 });

    // Legs (bent forward sitting in chair)
    for (const side of [-1, 1]) {
      const thigh = new THREE.Mesh(new THREE.BoxGeometry(0.24, 0.22, 0.52), pantsMat);
      thigh.position.set(side * 0.16, 0.08, 0.22);
      const shin = new THREE.Mesh(new THREE.BoxGeometry(0.22, 0.46, 0.22), pantsMat);
      shin.position.set(side * 0.16, -0.14, 0.42);
      const shoe = new THREE.Mesh(new THREE.BoxGeometry(0.23, 0.13, 0.30), shoeMat);
      shoe.position.set(side * 0.16, -0.39, 0.47);
      boyRoot.add(thigh, shin, shoe);
    }

    // Torso pivot (grooves slightly to the music)
    const torsoGroup = new THREE.Group();
    torsoGroup.position.set(0, 0.14, -0.04);
    boyRoot.add(torsoGroup);

    const torso = new THREE.Mesh(new THREE.BoxGeometry(0.62, 0.68, 0.34), hoodieMat);
    torso.position.set(0, 0.34, 0);
    const hoodiePocket = new THREE.Mesh(new THREE.BoxGeometry(0.42, 0.18, 0.05), hoodieTrimMat);
    hoodiePocket.position.set(0, 0.16, 0.17);
    const hoodCollar = new THREE.Mesh(new THREE.BoxGeometry(0.56, 0.16, 0.26), hoodieTrimMat);
    hoodCollar.position.set(0, 0.64, -0.08);
    torsoGroup.add(torso, hoodiePocket, hoodCollar);

    // Blocky Arms reaching forward to keyboard & mouse
    const leftArm = new THREE.Group();
    leftArm.position.set(0.40, 0.58, 0.04);
    const lSleeve = new THREE.Mesh(new THREE.BoxGeometry(0.20, 0.20, 0.56), hoodieMat);
    lSleeve.position.set(0, -0.14, 0.24);
    lSleeve.rotation.x = 0.45;
    const lHand = new THREE.Mesh(new THREE.BoxGeometry(0.17, 0.16, 0.17), skinMat);
    lHand.position.set(0, -0.27, 0.52);
    leftArm.add(lSleeve, lHand);
    torsoGroup.add(leftArm);

    const rightArm = new THREE.Group();
    rightArm.position.set(-0.40, 0.58, 0.04);
    const rSleeve = new THREE.Mesh(new THREE.BoxGeometry(0.20, 0.20, 0.56), hoodieMat);
    rSleeve.position.set(0, -0.14, 0.24);
    rSleeve.rotation.x = 0.45;
    const rHand = new THREE.Mesh(new THREE.BoxGeometry(0.17, 0.16, 0.17), skinMat);
    rHand.position.set(0, -0.27, 0.52);
    rightArm.add(rSleeve, rHand);
    torsoGroup.add(rightArm);

    // Neck & Head Group (bops to the beat!)
    const neck = new THREE.Mesh(new THREE.BoxGeometry(0.18, 0.12, 0.18), skinMat);
    neck.position.set(0, 0.72, 0);
    torsoGroup.add(neck);

    const headGroup = new THREE.Group();
    headGroup.position.set(0, 0.78, 0.02);
    torsoGroup.add(headGroup);

    const faceTex = this._makeBoyFaceTexture();
    const headMats = [
      skinMat, // +X
      skinMat, // -X
      hairMat, // +Y
      skinMat, // -Y
      new THREE.MeshStandardMaterial({ map: faceTex, roughness: 0.7 }), // +Z (face)
      hairMat, // -Z (back hair)
    ];
    const headBox = new THREE.Mesh(new THREE.BoxGeometry(0.56, 0.56, 0.56), headMats);
    headBox.position.set(0, 0.28, 0);
    headGroup.add(headBox);

    // Blocky layered hair cap + fringe
    const hairTop = new THREE.Mesh(new THREE.BoxGeometry(0.60, 0.14, 0.60), hairMat);
    hairTop.position.set(0, 0.56, -0.01);
    const hairFringe = new THREE.Mesh(new THREE.BoxGeometry(0.58, 0.11, 0.12), hairMat);
    hairFringe.position.set(0, 0.48, 0.26);
    const hairBack = new THREE.Mesh(new THREE.BoxGeometry(0.59, 0.44, 0.12), hairMat);
    hairBack.position.set(0, 0.34, -0.26);
    headGroup.add(hairTop, hairFringe, hairBack);

    // Chunky Over-Ear RGB Gaming Headphones
    const hpBlack = new THREE.MeshStandardMaterial({ color: 0x0f172a, roughness: 0.35, metalness: 0.5 });
    const hpCushion = new THREE.MeshStandardMaterial({ color: 0x1e293b, roughness: 0.85 });
    const hpBandTop = new THREE.Mesh(new THREE.BoxGeometry(0.66, 0.08, 0.12), hpBlack);
    hpBandTop.position.set(0, 0.64, 0);
    headGroup.add(hpBandTop);

    const hpRings = [];
    for (const side of [-1, 1]) {
      const bandSide = new THREE.Mesh(new THREE.BoxGeometry(0.06, 0.34, 0.1), hpBlack);
      bandSide.position.set(side * 0.31, 0.46, 0);
      const cup = new THREE.Mesh(new THREE.CylinderGeometry(0.14, 0.14, 0.11, 14), hpCushion);
      cup.rotation.z = Math.PI * 0.5;
      cup.position.set(side * 0.32, 0.27, 0);
      const rgbRing = new THREE.Mesh(
        new THREE.TorusGeometry(0.11, 0.022, 8, 18),
        new THREE.MeshBasicMaterial({ color: 0x22d3ee })
      );
      rgbRing.rotation.y = Math.PI * 0.5;
      rgbRing.position.set(side * 0.38, 0.27, 0);
      headGroup.add(bandSide, cup, rgbRing);
      hpRings.push(rgbRing.material);
    }

    // Floating Pixel Music Notes around headphones
    const noteSprites = [];
    const noteGlyphs = ['♪', '♫', '♪', '♬'];
    const noteColors = ['#38bdf8', '#e879f9', '#4ade80', '#facc15'];
    for (let i = 0; i < 6; i++) {
      const mat = new THREE.SpriteMaterial({
        map: this._makeMusicNoteTexture(noteGlyphs[i % noteGlyphs.length], noteColors[i % noteColors.length]),
        transparent: true,
        opacity: 0,
      });
      const sp = new THREE.Sprite(mat);
      sp.scale.set(0.32, 0.32, 1);
      scene.add(sp);
      noteSprites.push({
        sprite: sp,
        phase: (i / 6) * 1.8,
        side: i % 2 === 0 ? 1 : -1,
        xOff: ((i % 3) - 1) * 0.25,
      });
    }

    this.caveScene = scene;
    this.caveCamera = cam;
    this.animRefs = {
      cyanLight,
      magentaLight,
      coveMat,
      hexPanels,
      pcFans,
      kbKeys,
      mouseRgb,
      swivelGroup,
      torsoGroup,
      headGroup,
      leftArm,
      rightArm,
      hpRings,
      noteSprites,
      mainScreenCanvas,
      mainScreenCtx,
      mainScreenTex,
      sideScreenCanvas,
      sideScreenCtx,
      sideScreenTex,
    };
  }

  _updateCaveAnimation(t, dt) {
    const r = this.animRefs;
    if (!r) return;

    // 120 BPM = 2 beats/sec
    const beatAngle = t * Math.PI * 4; // 2 cycles/sec -> 120 BPM
    const beatPulse = Math.pow(Math.max(0, Math.sin(beatAngle)), 2);

    // Smooth cinematic camera pan around the gaming room
    const p = clamp(t / CAVE_DUR, 0, 1);
    let camPos;
    let lookAt;

    if (p < 0.35) {
      const k = easeInOutCubic(p / 0.35);
      camPos = new THREE.Vector3().lerpVectors(
        new THREE.Vector3(-3.3, 2.55, 3.3),
        new THREE.Vector3(-0.3, 2.22, 3.55),
        k
      );
      lookAt = new THREE.Vector3().lerpVectors(
        new THREE.Vector3(0.0, 1.9, -1.6),
        new THREE.Vector3(0.0, 1.78, -1.55),
        k
      );
    } else if (p < 0.72) {
      const k = easeInOutCubic((p - 0.35) / 0.37);
      camPos = new THREE.Vector3().lerpVectors(
        new THREE.Vector3(-0.3, 2.22, 3.55),
        new THREE.Vector3(2.95, 2.02, 2.35),
        k
      );
      lookAt = new THREE.Vector3().lerpVectors(
        new THREE.Vector3(0.0, 1.78, -1.55),
        new THREE.Vector3(-0.05, 1.58, -1.35),
        k
      );
    } else {
      const k = easeInOutCubic((p - 0.72) / 0.28);
      camPos = new THREE.Vector3().lerpVectors(
        new THREE.Vector3(2.95, 2.02, 2.35),
        new THREE.Vector3(1.85, 2.38, 3.55),
        k
      );
      lookAt = new THREE.Vector3().lerpVectors(
        new THREE.Vector3(-0.05, 1.58, -1.35),
        new THREE.Vector3(0.0, 1.85, -1.7),
        k
      );
    }

    this.caveCamera.position.copy(camPos);
    this.caveCamera.lookAt(lookAt);

    // Chakravuth bopping enthusiastically to the music
    r.headGroup.rotation.x = 0.08 + Math.sin(beatAngle) * 0.16;
    r.headGroup.rotation.z = Math.sin(beatAngle * 0.5) * 0.10;
    r.headGroup.rotation.y = Math.sin(t * 1.9) * 0.07;

    r.torsoGroup.rotation.x = 0.04 + Math.sin(beatAngle) * 0.045;
    r.torsoGroup.rotation.z = Math.sin(beatAngle * 0.5) * 0.04;
    r.swivelGroup.rotation.y = Math.sin(t * 1.4) * 0.11;

    // Hands actively gaming (keyboard tapping + mouse movement)
    r.leftArm.rotation.x = Math.sin(t * 17) * 0.06;
    r.rightArm.rotation.y = Math.sin(t * 7.5) * 0.09;
    r.rightArm.rotation.x = Math.cos(t * 11) * 0.04;

    // Floating music notes rising from headphones
    for (const n of r.noteSprites) {
      const cycle = ((t + n.phase) % 1.8) / 1.8;
      n.sprite.position.set(
        -0.08 + n.side * (0.42 + cycle * 0.28) + n.xOff,
        1.72 + cycle * 1.05,
        -1.05 + Math.sin(cycle * 5 + n.phase) * 0.15
      );
      const fade = Math.sin(cycle * Math.PI);
      n.sprite.material.opacity = fade * 0.92;
      const sc = 0.26 + cycle * 0.14;
      n.sprite.scale.set(sc, sc, 1);
    }

    // RGB lighting & PC tower fans
    const hue = (t * 0.18) % 1;
    r.coveMat.color.setHSL(hue, 0.9, 0.58);
    r.kbKeys.material.color.setHSL((hue + 0.35) % 1, 0.95, 0.58);
    r.mouseRgb.material.color.setHSL((hue + 0.65) % 1, 0.95, 0.6);
    for (const hMat of r.hpRings) {
      hMat.color.setHSL((hue + 0.15) % 1, 0.95, 0.6);
    }
    for (const hp of r.hexPanels) {
      hp.mat.color.setHSL((hue + hp.phase * 0.15) % 1, 0.9, 0.55 + beatPulse * 0.12);
    }
    for (const fan of r.pcFans) {
      fan.rotation.z -= dt * 11;
    }
    r.cyanLight.intensity = 2.0 + beatPulse * 0.85;
    r.magentaLight.intensity = 1.9 + (1 - beatPulse) * 0.8;

    // Animated Monitor Screens
    this._drawMainGameScreen(r.mainScreenCtx, t, beatPulse);
    r.mainScreenTex.needsUpdate = true;

    this._drawSideEqualizerScreen(r.sideScreenCtx, t, beatPulse);
    r.sideScreenTex.needsUpdate = true;
  }

  _makeWallSignTexture() {
    const c = document.createElement('canvas');
    c.width = 1024;
    c.height = 256;
    const ctx = c.getContext('2d');

    // Dark neon plaque background
    const bg = ctx.createLinearGradient(0, 0, 1024, 256);
    bg.addColorStop(0, '#070b1a');
    bg.addColorStop(0.5, '#121936');
    bg.addColorStop(1, '#070b1a');
    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, 1024, 256);

    // Outer neon cyan + inner magenta border
    ctx.lineWidth = 10;
    ctx.strokeStyle = '#22d3ee';
    ctx.strokeRect(10, 10, 1004, 236);
    ctx.lineWidth = 4;
    ctx.strokeStyle = '#e879f9';
    ctx.strokeRect(24, 24, 976, 208);

    // Subtle pixel stars in corners
    ctx.fillStyle = '#fde047';
    for (const [sx, sy] of [[58, 58], [966, 58], [58, 198], [966, 198]]) {
      ctx.fillRect(sx - 6, sy - 6, 12, 12);
    }

    // Crisp sign text
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';

    ctx.font = '800 72px "Outfit", "Segoe UI", Arial, sans-serif';
    ctx.shadowColor = '#22d3ee';
    ctx.shadowBlur = 22;
    ctx.fillStyle = '#ffffff';
    ctx.fillText("Chakravuth's Gaming Cave", 512, 118);

    ctx.shadowBlur = 0;
    ctx.font = '700 28px "Inter", "Segoe UI", Arial, sans-serif';
    ctx.fillStyle = '#67e8f9';
    ctx.fillText('★  LEVEL UP ZONE  •  STORM-PROOF BUNKER  ★', 512, 192);

    return new THREE.CanvasTexture(c);
  }

  _makeBoyFaceTexture() {
    const c = document.createElement('canvas');
    c.width = 256;
    c.height = 256;
    const ctx = c.getContext('2d');

    // Warm brown complexion base
    ctx.fillStyle = '#935B34';
    ctx.fillRect(0, 0, 256, 256);

    // Subtle warm cheek blush
    ctx.fillStyle = 'rgba(217, 119, 87, 0.28)';
    ctx.fillRect(36, 148, 36, 20);
    ctx.fillRect(184, 148, 36, 20);

    // Eyebrows
    ctx.fillStyle = '#18181b';
    ctx.fillRect(46, 86, 52, 12);
    ctx.fillRect(158, 86, 52, 12);

    // Expressive Roblox/Minecraft blocky eyes
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(50, 108, 44, 34);
    ctx.fillRect(162, 108, 44, 34);

    ctx.fillStyle = '#1e1b18';
    ctx.fillRect(62, 112, 24, 28);
    ctx.fillRect(174, 112, 24, 28);

    // Eye catchlights
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(66, 115, 8, 8);
    ctx.fillRect(178, 115, 8, 8);

    // Nose shadow
    ctx.fillStyle = '#7a4826';
    ctx.fillRect(118, 142, 20, 14);

    // Happy gamer grin
    ctx.fillStyle = '#29150b';
    ctx.fillRect(88, 178, 80, 22);
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(96, 180, 64, 9);

    return new THREE.CanvasTexture(c);
  }

  _makeMusicNoteTexture(glyph, color) {
    const c = document.createElement('canvas');
    c.width = 64;
    c.height = 64;
    const ctx = c.getContext('2d');
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.font = 'bold 48px "Segoe UI Symbol", Arial, sans-serif';
    ctx.shadowColor = color;
    ctx.shadowBlur = 10;
    ctx.fillStyle = color;
    ctx.fillText(glyph, 32, 34);
    return new THREE.CanvasTexture(c);
  }

  _drawMainGameScreen(ctx, t, beatPulse) {
    // Blocky sky
    const sky = ctx.createLinearGradient(0, 0, 0, 256);
    sky.addColorStop(0, '#0ea5e9');
    sky.addColorStop(1, '#bae6fd');
    ctx.fillStyle = sky;
    ctx.fillRect(0, 0, 512, 256);

    // Scrolling blocky clouds
    ctx.fillStyle = '#ffffff';
    for (let i = 0; i < 4; i++) {
      const cx = ((512 + i * 140 - t * 48) % 580) - 60;
      ctx.fillRect(cx, 28 + (i % 2) * 20, 64, 18);
      ctx.fillRect(cx + 12, 18 + (i % 2) * 20, 36, 14);
    }

    // Scrolling blocky hills & trees
    ctx.fillStyle = '#15803d';
    for (let i = 0; i < 6; i++) {
      const tx = ((512 + i * 110 - t * 95) % 660) - 60;
      ctx.fillStyle = '#78350f';
      ctx.fillRect(tx + 14, 152, 14, 34);
      ctx.fillStyle = '#16a34a';
      ctx.fillRect(tx, 120, 42, 36);
    }

    // Blocky grass & dirt ground
    ctx.fillStyle = '#22c55e';
    ctx.fillRect(0, 184, 512, 18);
    ctx.fillStyle = '#713f12';
    ctx.fillRect(0, 202, 512, 54);

    // Jumping blocky hero character
    const jump = Math.abs(Math.sin(t * 4.5)) * 34;
    const py = 144 - jump;
    ctx.fillStyle = '#38bdf8';
    ctx.fillRect(108, py + 16, 22, 24);
    ctx.fillStyle = '#935b34';
    ctx.fillRect(110, py, 18, 16);

    // Glowing collectible pixel coins
    ctx.fillStyle = '#facc15';
    for (let i = 0; i < 3; i++) {
      const ox = ((512 + i * 185 - t * 145) % 560) - 30;
      ctx.fillRect(ox, 150 - Math.sin(t * 6 + i) * 10, 16, 16);
    }

    // HUD score bar
    ctx.fillStyle = 'rgba(15, 23, 42, 0.72)';
    ctx.fillRect(12, 10, 170, 28);
    ctx.fillStyle = '#4ade80';
    ctx.font = 'bold 16px monospace';
    const score = Math.floor(t * 140) + 1250;
    ctx.fillText(`SCORE ${score}`, 22, 29);

    // Subtle beat pulse border glow
    ctx.strokeStyle = `rgba(34, 211, 238, ${0.4 + beatPulse * 0.5})`;
    ctx.lineWidth = 6;
    ctx.strokeRect(3, 3, 506, 250);
  }

  _drawSideEqualizerScreen(ctx, t, beatPulse) {
    ctx.fillStyle = '#090d1c';
    ctx.fillRect(0, 0, 256, 256);

    ctx.fillStyle = '#67e8f9';
    ctx.font = 'bold 18px monospace';
    ctx.fillText('NOW PLAYING ♪', 20, 32);

    const bars = 12;
    const bw = 14;
    const gap = 5;
    for (let i = 0; i < bars; i++) {
      const h = 32 + Math.abs(Math.sin(t * 7 + i * 0.7)) * (115 + beatPulse * 48);
      const x = 16 + i * (bw + gap);
      const y = 236 - h;
      ctx.fillStyle = `hsl(${(180 + i * 14 + t * 60) % 360}, 92%, 60%)`;
      ctx.fillRect(x, y, bw, h);
    }
  }
}
