import { clamp } from './constants.js';

const AUDIO_FILES = {
  tornado: encodeURI('./new assets/tornado.mp3'),
  demolition: encodeURI('./new assets/demolition.mp3'),
  collapse: encodeURI('./new assets/collapse.mp3'),
  sparks: encodeURI('./new assets/sparks.mp3'),
};

/**
 * Web Audio manager for Tornado Lab:
 * - Preloads & decodes soundscape MP3s from ./new assets/:
 *   - tornado.mp3: continuous looped tornado roar with EF-scaled filter & gain
 *   - demolition.mp3: random 0.75–1.55s snippets with smooth fade-in/out
 *   - collapse.mp3: heavy building collapse
 *   - sparks.mp3: power-line electric spark bursts
 * - Retains lightweight procedural fallback while buffers finish decoding.
 */
export class TornadoAudio {
  constructor() {
    this.ctx = null;
    this.enabled = true;
    this.master = null;
    this.noiseBuf = null;

    this.rawBuffers = {};
    this.buffers = {
      tornado: null,
      demolition: null,
      collapse: null,
      sparks: null,
    };
    this._fetchStarted = false;
    this._decoding = false;

    this.tornadoSrc = null;
    this.tornadoFilter = null;
    this.tornadoGain = null;

    // Procedural fallback while MP3 decodes
    this.rumbleGain = null;
    this.rumbleFilter = null;
    this.windGain = null;
    this.windFilter = null;

    this.cooldowns = new Map();
    this.currentIntensity = 0;

    this._preloadRaw();
  }

  _preloadRaw() {
    if (this._fetchStarted || typeof fetch !== 'function') return;
    this._fetchStarted = true;
    for (const [key, url] of Object.entries(AUDIO_FILES)) {
      fetch(url)
        .then((res) => (res.ok ? res.arrayBuffer() : null))
        .then((buf) => {
          if (!buf) return;
          this.rawBuffers[key] = buf;
          if (this.ctx) this._decodeKey(key);
        })
        .catch(() => {});
    }
  }

  _decodeKey(key) {
    if (!this.ctx || !this.rawBuffers[key] || this.buffers[key]) return;
    const copy = this.rawBuffers[key].slice(0);
    this.ctx.decodeAudioData(
      copy,
      (decoded) => {
        this.buffers[key] = decoded;
        if (key === 'tornado') this._startTornadoLoop();
      },
      () => {}
    );
  }

  _startTornadoLoop() {
    if (!this.ctx || !this.buffers.tornado || this.tornadoSrc) return;
    const src = this.ctx.createBufferSource();
    src.buffer = this.buffers.tornado;
    src.loop = true;

    this.tornadoFilter = this.ctx.createBiquadFilter();
    this.tornadoFilter.type = 'lowpass';
    this.tornadoFilter.frequency.value = 320;
    this.tornadoFilter.Q.value = 0.8;

    this.tornadoGain = this.ctx.createGain();
    this.tornadoGain.gain.value = 0.0;

    src.connect(this.tornadoFilter);
    this.tornadoFilter.connect(this.tornadoGain);
    this.tornadoGain.connect(this.master);
    src.start();
    this.tornadoSrc = src;

    // Silence procedural fallback once real tornado loop is active
    if (this.rumbleGain) this.rumbleGain.gain.setTargetAtTime(0, this.ctx.currentTime, 0.08);
    if (this.windGain) this.windGain.gain.setTargetAtTime(0, this.ctx.currentTime, 0.08);
  }

  setEnabled(on) {
    this.enabled = Boolean(on);
    if (this.master && this.ctx) {
      const target = this.enabled ? 0.85 : 0.0;
      this.master.gain.setTargetAtTime(target, this.ctx.currentTime, 0.06);
    }
  }

  unlock() {
    if (this.ctx) {
      if (this.ctx.state === 'suspended') {
        this.ctx.resume().catch(() => {});
      }
      for (const key of Object.keys(AUDIO_FILES)) this._decodeKey(key);
      return;
    }
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return;

    const ctx = new AC();
    this.ctx = ctx;

    this.master = ctx.createGain();
    this.master.gain.value = this.enabled ? 0.85 : 0.0;
    this.master.connect(ctx.destination);

    // Fallback noise buffer for thunder + pre-decode fallback
    const len = Math.floor(ctx.sampleRate * 2.5);
    const buf = ctx.createBuffer(1, len, ctx.sampleRate);
    const data = buf.getChannelData(0);
    let lastOut = 0;
    for (let i = 0; i < len; i++) {
      const white = Math.random() * 2 - 1;
      lastOut = (lastOut + 0.04 * white) / 1.04;
      data[i] = white * 0.65 + lastOut * 1.4;
    }
    this.noiseBuf = buf;

    // Fallback Rumble & Wind
    const rumbleSrc = ctx.createBufferSource();
    rumbleSrc.buffer = buf;
    rumbleSrc.loop = true;
    this.rumbleFilter = ctx.createBiquadFilter();
    this.rumbleFilter.type = 'lowpass';
    this.rumbleFilter.frequency.value = 90;
    this.rumbleGain = ctx.createGain();
    this.rumbleGain.gain.value = 0.0;
    rumbleSrc.connect(this.rumbleFilter);
    this.rumbleFilter.connect(this.rumbleGain);
    this.rumbleGain.connect(this.master);
    rumbleSrc.start();

    const windSrc = ctx.createBufferSource();
    windSrc.buffer = buf;
    windSrc.loop = true;
    this.windFilter = ctx.createBiquadFilter();
    this.windFilter.type = 'bandpass';
    this.windFilter.frequency.value = 380;
    this.windFilter.Q.value = 2.4;
    this.windGain = ctx.createGain();
    this.windGain.gain.value = 0.0;
    windSrc.connect(this.windFilter);
    this.windFilter.connect(this.windGain);
    this.windGain.connect(this.master);
    windSrc.start();

    for (const key of Object.keys(AUDIO_FILES)) {
      this._decodeKey(key);
    }
  }

  _canPlay(key, minIntervalMs) {
    if (!this.enabled || !this.ctx || this.ctx.state !== 'running') return false;
    const now = performance.now();
    const last = this.cooldowns.get(key) || 0;
    if (now - last < minIntervalMs) return false;
    this.cooldowns.set(key, now);
    return true;
  }

  update(intensity, efLevel, camDist, paused) {
    if (!this.ctx) return;
    const t = this.ctx.currentTime;
    const active = this.enabled && !paused ? clamp(intensity, 0, 1) : 0;
    this.currentIntensity = active;

    const distAtten = clamp(1.18 - (camDist - 22) * 0.0085, 0.32, 1.15);
    const efFactor = 0.45 + (efLevel - 1) * 0.16;

    if (this.tornadoGain && this.tornadoFilter) {
      const targetGain = active * efFactor * distAtten * 0.72;
      const targetFreq = 260 + efLevel * 320 + active * 780;
      this.tornadoGain.gain.setTargetAtTime(targetGain, t, 0.1);
      this.tornadoFilter.frequency.setTargetAtTime(targetFreq, t, 0.14);
    } else if (this.rumbleGain && this.windGain) {
      this.rumbleGain.gain.setTargetAtTime(active * efFactor * distAtten * 0.44, t, 0.1);
      this.rumbleFilter.frequency.setTargetAtTime(65 + efLevel * 26 + active * 60, t, 0.15);
      this.windGain.gain.setTargetAtTime(active * (0.35 + efLevel * 0.11) * distAtten * 0.22, t, 0.1);
      this.windFilter.frequency.setTargetAtTime(280 + efLevel * 125 + active * 220, t, 0.15);
    }
  }

  playThunder(intensity = 0.8) {
    if (!this._canPlay('thunder', 950) || !this.noiseBuf) return;
    const ctx = this.ctx;
    const now = ctx.currentTime;

    const src = ctx.createBufferSource();
    src.buffer = this.noiseBuf;

    const filter = ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.setValueAtTime(520, now);
    filter.frequency.exponentialRampToValueAtTime(62, now + 1.7);

    const g = ctx.createGain();
    const vol = clamp(0.22 + intensity * 0.22, 0.14, 0.45);
    g.gain.setValueAtTime(0.001, now);
    g.gain.linearRampToValueAtTime(vol, now + 0.04);
    g.gain.exponentialRampToValueAtTime(0.001, now + 2.1);

    src.connect(filter);
    filter.connect(g);
    g.connect(this.master);
    src.start(now);
    src.stop(now + 2.2);
  }

  /**
   * Plays a random 0.75–1.55 s slice from the 1-minute demolition.mp3 buffer
   * with smooth fade-in and fade-out envelope.
   */
  playDemolitionSnippet(intensity = 1.0) {
    if (!this._canPlay('demolition', 240)) return;
    const ctx = this.ctx;
    const now = ctx.currentTime;
    const buf = this.buffers.demolition;

    if (buf && buf.duration > 3.0) {
      const snipDur = 0.75 + Math.random() * 0.8;
      const minStart = 1.0;
      const maxStart = Math.max(minStart + 0.2, buf.duration - snipDur - 0.5);
      const offset = minStart + Math.random() * (maxStart - minStart);

      const src = ctx.createBufferSource();
      src.buffer = buf;
      src.playbackRate.value = 0.94 + Math.random() * 0.14;

      const g = ctx.createGain();
      const peak = clamp(0.42 * intensity, 0.22, 0.65);
      g.gain.setValueAtTime(0.001, now);
      g.gain.linearRampToValueAtTime(peak, now + 0.03);
      g.gain.setValueAtTime(peak, now + Math.max(0.05, snipDur - 0.18));
      g.gain.exponentialRampToValueAtTime(0.001, now + snipDur);

      src.connect(g);
      g.connect(this.master);
      src.start(now, offset, snipDur + 0.02);
      return;
    }

    // Fallback snap if demolition.mp3 isn't decoded yet
    this._playFallbackCrack();
  }

  playCollapse() {
    if (!this._canPlay('collapse', 450)) return;
    const ctx = this.ctx;
    const now = ctx.currentTime;
    const buf = this.buffers.collapse;

    if (buf) {
      const src = ctx.createBufferSource();
      src.buffer = buf;
      src.playbackRate.value = 0.95 + Math.random() * 0.1;

      const dur = Math.min(buf.duration, 2.2);
      const g = ctx.createGain();
      g.gain.setValueAtTime(0.001, now);
      g.gain.linearRampToValueAtTime(0.65, now + 0.025);
      g.gain.setValueAtTime(0.62, now + Math.max(0.1, dur - 0.25));
      g.gain.exponentialRampToValueAtTime(0.001, now + dur);

      src.connect(g);
      g.connect(this.master);
      src.start(now, 0, dur + 0.02);
      return;
    }

    this._playFallbackCrack();
  }

  playPowerZap() {
    if (!this._canPlay('zap', 280)) return;
    const ctx = this.ctx;
    const now = ctx.currentTime;
    const buf = this.buffers.sparks;

    if (buf) {
      const dur = Math.min(buf.duration, 1.1);
      const src = ctx.createBufferSource();
      src.buffer = buf;
      src.playbackRate.value = 0.95 + Math.random() * 0.12;

      const g = ctx.createGain();
      g.gain.setValueAtTime(0.001, now);
      g.gain.linearRampToValueAtTime(0.55, now + 0.015);
      g.gain.setValueAtTime(0.5, now + Math.max(0.05, dur - 0.16));
      g.gain.exponentialRampToValueAtTime(0.001, now + dur);

      src.connect(g);
      g.connect(this.master);
      src.start(now, 0, dur + 0.02);
      return;
    }

    if (!this.noiseBuf) return;
    const osc = ctx.createOscillator();
    osc.type = 'sawtooth';
    osc.frequency.setValueAtTime(120, now);
    osc.frequency.linearRampToValueAtTime(165, now + 0.14);
    const bp = ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.frequency.value = 1350;
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.18, now);
    g.gain.exponentialRampToValueAtTime(0.001, now + 0.34);
    osc.connect(bp);
    bp.connect(g);
    g.connect(this.master);
    osc.start(now);
    osc.stop(now + 0.36);
  }

  _playFallbackCrack() {
    if (!this.noiseBuf) return;
    const ctx = this.ctx;
    const now = ctx.currentTime;
    const src = ctx.createBufferSource();
    src.buffer = this.noiseBuf;
    const bp = ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.frequency.setValueAtTime(920 + Math.random() * 520, now);
    bp.Q.value = 3.0;
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.22, now);
    g.gain.exponentialRampToValueAtTime(0.001, now + 0.22);
    src.connect(bp);
    bp.connect(g);
    g.connect(this.master);
    src.start(now, Math.random() * 1.2, 0.25);
  }

  playUiPop(kind = 'place') {
    if (!this.enabled) return;
    this.unlock();
    if (!this.ctx || this.ctx.state !== 'running') return;
    const ctx = this.ctx;
    const now = ctx.currentTime;

    const osc = ctx.createOscillator();
    osc.type = kind === 'error' ? 'square' : 'sine';
    if (kind === 'place') {
      osc.frequency.setValueAtTime(360, now);
      osc.frequency.exponentialRampToValueAtTime(560, now + 0.08);
    } else if (kind === 'erase') {
      osc.frequency.setValueAtTime(420, now);
      osc.frequency.exponentialRampToValueAtTime(210, now + 0.1);
    } else if (kind === 'error') {
      osc.frequency.setValueAtTime(190, now);
      osc.frequency.linearRampToValueAtTime(140, now + 0.12);
    } else {
      osc.frequency.setValueAtTime(460, now);
      osc.frequency.exponentialRampToValueAtTime(680, now + 0.12);
    }

    const g = ctx.createGain();
    g.gain.setValueAtTime(0.09, now);
    g.gain.exponentialRampToValueAtTime(0.001, now + 0.13);

    osc.connect(g);
    g.connect(this.master);
    osc.start(now);
    osc.stop(now + 0.14);
  }
}
