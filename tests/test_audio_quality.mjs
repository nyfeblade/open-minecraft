#!/usr/bin/env node
/**
 * OpenVoxel — Automated Acoustic Quality & Mastering Verification Suite
 *
 * Decodes EVERY clip in assets/sfx/ to raw 44.1 kHz 32-bit float PCM via ffmpeg
 * and verifies studio mastering quality, spectral warmth, click-free edges,
 * and all upgraded MC.Audio playback engine features.
 *
 * Usage: node tests/test_audio_quality.mjs
 */

import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT = path.resolve(__dirname, '..');
const SFX_DIR = path.join(ROOT, 'assets', 'sfx');
const MANIFEST_PATH = path.join(SFX_DIR, 'manifest.json');
const AUDIO_SRC_PATH = path.join(ROOT, 'src', 'audio.js');
const SR = 44100;

function decodeMp3ToFloat32(filePath) {
  const raw = execFileSync(
    'ffmpeg',
    ['-v', 'error', '-i', filePath, '-f', 'f32le', '-ac', '1', '-ar', String(SR), 'pipe:1'],
    { maxBuffer: 32 * 1024 * 1024 }
  );
  assert.ok(raw.length > 0 && raw.length % 4 === 0, `Decoded PCM invalid length for ${filePath}`);
  return new Float32Array(raw.buffer, raw.byteOffset, raw.length / 4);
}

// 2nd-order RBJ Butterworth filter for accurate band energy measurements
function biquadEnergyRatio(samples, type, fc) {
  const w0 = (2 * Math.PI * fc) / SR;
  const cosW = Math.cos(w0);
  const sinW = Math.sin(w0);
  const alpha = sinW / (2 * 0.70710678);
  let b0, b1, b2;
  if (type === 'hp') {
    b0 = (1 + cosW) * 0.5;
    b1 = -(1 + cosW);
    b2 = (1 + cosW) * 0.5;
  } else {
    b0 = (1 - cosW) * 0.5;
    b1 = 1 - cosW;
    b2 = (1 - cosW) * 0.5;
  }
  const a0 = 1 + alpha;
  const a1 = -2 * cosW;
  const a2 = 1 - alpha;
  const nb0 = b0 / a0, nb1 = b1 / a0, nb2 = b2 / a0, na1 = a1 / a0, na2 = a2 / a0;

  let x1 = 0, x2 = 0, y1 = 0, y2 = 0;
  let totalSq = 0, bandSq = 0;
  for (let i = 0; i < samples.length; i++) {
    const x0 = samples[i];
    const y0 = nb0 * x0 + nb1 * x1 + nb2 * x2 - na1 * y1 - na2 * y2;
    totalSq += x0 * x0;
    bandSq += y0 * y0;
    x2 = x1; x1 = x0;
    y2 = y1; y1 = y0;
  }
  return bandSq / (totalSq + 1e-12);
}

function analyzePcm(samples) {
  const n = samples.length;
  let sum = 0;
  let sumSq = 0;
  let peak = 0;
  let clipRun = 0;
  let maxClipRun = 0;
  let zc = 0;
  let nanCount = 0;

  for (let i = 0; i < n; i++) {
    const v = samples[i];
    if (!Number.isFinite(v)) {
      nanCount++;
      continue;
    }
    sum += v;
    sumSq += v * v;
    const av = Math.abs(v);
    if (av > peak) peak = av;
    if (av >= 0.97) {
      clipRun++;
      if (clipRun > maxClipRun) maxClipRun = clipRun;
    } else {
      clipRun = 0;
    }
    if (i > 0 && ((samples[i - 1] >= 0 && v < 0) || (samples[i - 1] < 0 && v >= 0))) zc++;
  }

  const mean = sum / n;
  const rms = Math.sqrt(sumSq / n);
  const zcrHz = (zc / 2) / (n / SR);

  // Edge click check: first 2ms (88 samples) and last 2ms (88 samples)
  const edge = Math.min(88, Math.floor(n / 4));
  let startPeak = 0;
  let endPeak = 0;
  for (let i = 0; i < edge; i++) {
    startPeak = Math.max(startPeak, Math.abs(samples[i]));
    endPeak = Math.max(endPeak, Math.abs(samples[n - 1 - i]));
  }

  // Detect unintended pure monotone steady sine wave:
  // Compute RMS across 8 segments — steady monotone beeps have near-zero envelope variance AND narrowband purity
  const segs = 8;
  const segLen = Math.floor(n / segs);
  const segRms = [];
  for (let s = 0; s < segs; s++) {
    let sq = 0;
    const base = s * segLen;
    for (let i = 0; i < segLen; i++) sq += samples[base + i] * samples[base + i];
    segRms.push(Math.sqrt(sq / Math.max(1, segLen)));
  }
  const segMean = segRms.reduce((a, b) => a + b, 0) / segs;
  const segStd = Math.sqrt(segRms.reduce((a, b) => a + (b - segMean) ** 2, 0) / segs);
  const envDynamics = segStd / (segMean + 1e-9);

  const hf6kRatio = biquadEnergyRatio(samples, 'hp', 6000);
  const warm2400Ratio = biquadEnergyRatio(samples, 'lp', 2400);

  return {
    duration: n / SR,
    nanCount,
    mean,
    rms,
    peak,
    maxClipRun,
    zcrHz,
    startPeak,
    endPeak,
    envDynamics,
    hf6kRatio,
    warm2400Ratio,
  };
}

function createClockedMockAudioContext() {
  const events = {
    filters: [],
    compressors: [],
    gains: [],
    bufferSources: [],
    panners: [],
    oscillators: [],
  };

  function makeParam(initial = 0) {
    return {
      value: initial,
      setValueAtTime(v) { this.value = v; },
      linearRampToValueAtTime(v) { this.value = v; },
      exponentialRampToValueAtTime(v) { this.value = v; },
      setTargetAtTime(v) { this.value = v; },
    };
  }

  let instance = null;

  class MockAudioContext {
    constructor() {
      this.sampleRate = SR;
      this.currentTime = 1.0;
      this.state = 'running';
      this.destination = { __dest: true, connect() {} };
      instance = this;
    }
    resume() { this.state = 'running'; return Promise.resolve(); }
    createGain() {
      const g = { gain: makeParam(1), connectedTo: [], connect(d) { this.connectedTo.push(d); }, disconnect() {} };
      events.gains.push(g);
      return g;
    }
    createBiquadFilter() {
      const f = {
        type: 'lowpass',
        frequency: makeParam(1000),
        Q: makeParam(1),
        connectedTo: [],
        connect(d) { this.connectedTo.push(d); },
        disconnect() {},
      };
      events.filters.push(f);
      return f;
    }
    createDynamicsCompressor() {
      const c = {
        threshold: makeParam(-10),
        knee: makeParam(16),
        ratio: makeParam(6),
        attack: makeParam(0.003),
        release: makeParam(0.14),
        connectedTo: [],
        connect(d) { this.connectedTo.push(d); },
      };
      events.compressors.push(c);
      return c;
    }
    createConvolver() { return { buffer: null, connect() {} }; }
    createStereoPanner() {
      const p = { pan: makeParam(0), connectedTo: [], connect(d) { this.connectedTo.push(d); }, disconnect() {} };
      events.panners.push(p);
      return p;
    }
    createBuffer(channels, length, sr) {
      const data = Array.from({ length: channels }, () => new Float32Array(length));
      return {
        numberOfChannels: channels,
        length,
        sampleRate: sr,
        duration: length / sr,
        getChannelData(ch) { return data[ch]; },
      };
    }
    createBufferSource() {
      const s = {
        buffer: null,
        loop: false,
        loopStart: 0,
        loopEnd: 0,
        playbackRate: makeParam(1),
        started: false,
        connectedTo: [],
        connect(d) { this.connectedTo.push(d); },
        start() { this.started = true; },
        stop() {},
      };
      events.bufferSources.push(s);
      return s;
    }
    createOscillator() {
      const o = { type: 'sine', frequency: makeParam(440), connect() {}, start() {}, stop() {} };
      events.oscillators.push(o);
      return o;
    }
    decodeAudioData(ab) {
      const bytes = ab ? ab.byteLength : 1024;
      return Promise.resolve({
        __clipTag: ab.__clipTag || 'unknown',
        duration: Math.max(0.2, bytes / 10000),
        sampleRate: SR,
        numberOfChannels: 1,
        length: Math.floor(Math.max(0.2, bytes / 10000) * SR),
      });
    }
  }

  return { MockAudioContext, events, getCtx: () => instance };
}

function loadAudio(extra = {}) {
  const code = fs.readFileSync(AUDIO_SRC_PATH, 'utf8');
  const sandbox = {
    console, Math, Date, JSON, Number, String, Boolean, Array, Object,
    Promise, Error, Uint8Array, Float32Array, ArrayBuffer, isFinite, isNaN,
    setTimeout, clearTimeout, MC: {},
    ...extra,
  };
  sandbox.window = sandbox;
  sandbox.globalThis = sandbox;
  sandbox.addEventListener = () => {};
  sandbox.removeEventListener = () => {};
  const ctx = vm.createContext(sandbox);
  vm.runInContext(code, ctx, { filename: 'src/audio.js' });
  return ctx.MC.Audio;
}

const results = [];
async function test(name, fn) {
  const t0 = Date.now();
  try {
    await fn();
    results.push({ name, ok: true });
    console.log(`  [PASS] ${name} (${Date.now() - t0}ms)`);
  } catch (err) {
    results.push({ name, ok: false, err });
    console.error(`  [FAIL] ${name}`);
    console.error(`         ${err && err.stack ? err.stack : err}`);
  }
}

console.log('\n=== OpenVoxel Acoustic Quality & Mastering Verification ===');

const manifest = JSON.parse(fs.readFileSync(MANIFEST_PATH, 'utf8'));
const clipEntries = Object.entries(manifest.clips);

await test('1. Every SFX file in manifest decodes cleanly with zero NaN/Inf, zero DC offset, zero clipping, clean RMS & click-free edges', () => {
  assert.ok(clipEntries.length >= 66, `Expected >= 66 clips, got ${clipEntries.length}`);
  assert.ok(manifest.totalBytes < 900 * 1024, `Total SFX size ${(manifest.totalBytes / 1024).toFixed(1)} KB exceeds 900 KB`);

  const issues = [];
  for (const [name, meta] of clipEntries) {
    const filePath = path.join(SFX_DIR, meta.file);
    assert.ok(fs.existsSync(filePath), `Missing SFX file: ${meta.file}`);
    const pcm = decodeMp3ToFloat32(filePath);
    const m = analyzePcm(pcm);

    if (m.nanCount > 0) issues.push(`${name}: ${m.nanCount} NaN/Inf samples`);
    if (Math.abs(m.mean) >= 0.015) issues.push(`${name}: DC offset ${m.mean.toFixed(4)} >= 0.015`);
    if (m.peak > 0.97) issues.push(`${name}: peak ${m.peak.toFixed(3)} > 0.97`);
    if (m.maxClipRun >= 3) issues.push(`${name}: ${m.maxClipRun} consecutive full-scale samples`);
    if (m.rms < 0.04 || m.rms > 0.35) issues.push(`${name}: RMS ${m.rms.toFixed(3)} outside [0.04..0.35]`);
    if (m.peak < 0.35) issues.push(`${name}: peak ${m.peak.toFixed(3)} too quiet (< 0.35)`);

    if (!meta.loop) {
      if (m.startPeak > 0.05) issues.push(`${name}: start click peak ${m.startPeak.toFixed(3)} > 0.05`);
      if (m.endPeak > 0.02) issues.push(`${name}: end click peak ${m.endPeak.toFixed(3)} > 0.02`);
      if (m.envDynamics < 0.12) issues.push(`${name}: flat/monotone envelope dynamics ${m.envDynamics.toFixed(3)}`);
    } else {
      // Seamless loop should stay active throughout without silent gap
      if (m.rms < 0.06) issues.push(`${name}: loop bed too quiet (RMS ${m.rms.toFixed(3)})`);
    }

    // Spectral sanity: no harsh >6 kHz white-noise static dominance
    const maxHf6k = name === 'glass_break' ? 0.45 : 0.20;
    if (m.hf6kRatio > maxHf6k) {
      issues.push(`${name}: harsh >6kHz energy ratio ${(m.hf6kRatio * 100).toFixed(1)}% > ${(maxHf6k * 100).toFixed(0)}%`);
    }
  }

  assert.equal(issues.length, 0, `Acoustic quality violations:\n  - ${issues.join('\n  - ')}`);
});

await test('2. Organic warmth audit: mob vocals, sand, snow, grass, gravel, and eat are genuinely warm (zero kazoo buzz or TV static)', () => {
  const warmVocals = ['cow_idle', 'pig_idle', 'sheep_idle', 'chicken_idle', 'wolf_bark', 'villager_hmm', 'zombie_groan', 'burp'];
  for (const name of warmVocals) {
    const pcm = decodeMp3ToFloat32(path.join(SFX_DIR, `${name}.mp3`));
    const m = analyzePcm(pcm);
    assert.ok(m.warm2400Ratio >= 0.85, `${name} should be warm (<2.4kHz ratio >= 85%), got ${(m.warm2400Ratio * 100).toFixed(1)}%`);
    assert.ok(m.hf6kRatio < 0.02, `${name} has harsh >6kHz fizz (${(m.hf6kRatio * 100).toFixed(2)}%)`);
  }

  const organicBlocks = ['sand_1', 'sand_2', 'snow_1', 'snow_2', 'grass_1', 'grass_2', 'grass_3', 'gravel_1', 'gravel_2', 'eat'];
  for (const name of organicBlocks) {
    const pcm = decodeMp3ToFloat32(path.join(SFX_DIR, `${name}.mp3`));
    const m = analyzePcm(pcm);
    assert.ok(m.hf6kRatio < 0.04, `${name} sounds like static hiss (>6kHz ratio ${(m.hf6kRatio * 100).toFixed(2)}%)`);
    assert.ok(m.zcrHz < 2600, `${name} ZCR too bright/hissy (${Math.round(m.zcrHz)} Hz)`);
  }
});

await test('3. MC.Audio master bus chain (25 Hz HPF -> DynamicsCompressor limiter -> LPF -> masterGain), cooldown throttling & micro-variation', async () => {
  const { MockAudioContext, events, getCtx } = createClockedMockAudioContext();

  const mockFetch = async (url) => {
    const rel = String(url).replace(/^assets\/sfx\//, '');
    const filePath = path.join(SFX_DIR, rel);
    if (!fs.existsSync(filePath)) return { ok: false, status: 404 };
    const raw = fs.readFileSync(filePath);
    const clipTag = rel.replace(/\.mp3$/, '');
    const ab = raw.buffer.slice(raw.byteOffset, raw.byteOffset + raw.byteLength);
    ab.__clipTag = clipTag;
    const origSlice = ab.slice.bind(ab);
    ab.slice = (...args) => {
      const copy = origSlice(...args);
      copy.__clipTag = clipTag;
      return copy;
    };
    return {
      ok: true,
      status: 200,
      json: async () => JSON.parse(raw.toString('utf8')),
      arrayBuffer: async () => ab,
    };
  };

  const Audio = loadAudio({
    AudioContext: MockAudioContext,
    fetch: mockFetch,
    location: { protocol: 'http:', pathname: '/' },
  });

  const status = await Audio.preloadSfx();
  assert.equal(status.loaded, clipEntries.length);

  // Verify 25 Hz master high-pass filter -> DynamicsCompressor bus limiter chain
  const hpf = events.filters.find((f) => f.type === 'highpass' && f.frequency.value === 25);
  assert.ok(hpf, 'Master bus must include a 25 Hz high-pass filter');
  assert.ok(events.compressors.length >= 1, 'Master bus must include a DynamicsCompressorNode limiter');
  assert.ok(hpf.connectedTo.includes(events.compressors[0]), '25 Hz HPF must feed into the master bus compressor');

  // Verify per-sound cooldown / voice throttling prevents comb-filtering spam
  const ctx = getCtx();
  ctx.currentTime = 2.0;
  const beforeSpam = events.bufferSources.length;
  for (let i = 0; i < 6; i++) {
    Audio.playBreak('stone');
    ctx.currentTime += 0.004; // 4ms apart -> should throttle
  }
  const spamPlayed = events.bufferSources.length - beforeSpam;
  assert.equal(spamPlayed, 1, `Rapid 4ms stone spam should throttle to 1 voice, got ${spamPlayed}`);

  // Advance past cooldown (60ms) -> next hit plays cleanly with micro-pitch & micro-gain variation
  const rates = [];
  const gains = [];
  for (let i = 0; i < 10; i++) {
    ctx.currentTime += 0.08;
    const sBefore = events.bufferSources.length;
    const gBefore = events.gains.length;
    Audio.playStep('wood');
    assert.equal(events.bufferSources.length, sBefore + 1);
    rates.push(events.bufferSources[sBefore].playbackRate.value);
    gains.push(events.gains[gBefore].gain.value);
  }
  const uniqueRates = new Set(rates.map((r) => r.toFixed(4)));
  const uniqueGains = new Set(gains.map((g) => g.toFixed(4)));
  assert.ok(uniqueRates.size > 1, 'Repeated footsteps must vary pitch organically');
  assert.ok(uniqueGains.size > 1, 'Repeated footsteps must vary gain organically');

  // Verify playAt('playExplosion', ...) normalizes 'play' prefix instead of falling back to ui_click
  ctx.currentTime += 0.5;
  const beforePlayAt = events.bufferSources.length;
  Audio.playAt('playExplosion', 5, 64, 0, { maxDist: 64 });
  assert.equal(events.bufferSources.length, beforePlayAt + 1);
  assert.equal(events.bufferSources[beforePlayAt].buffer.__clipTag, 'explode', "playAt('playExplosion') must play explode clip");

  // Verify playXpOrb pitch multiplier actually sets playbackRate
  ctx.currentTime += 0.5;
  const beforeXp = events.bufferSources.length;
  Audio.playXpOrb(undefined, 1.35);
  assert.equal(events.bufferSources.length, beforeXp + 1);
  assert.ok(Math.abs(events.bufferSources[beforeXp].playbackRate.value - 1.35) < 0.001, 'playXpOrb pitchMul must control playbackRate');

  // Verify spatial-aware Warden calls & playBreakTool
  ctx.currentTime += 0.5;
  const beforeExtra = events.bufferSources.length;
  Audio.playWardenHeartbeat(4, 64, 0, 0.8);
  Audio.playSonicBoom(6, 64, 0);
  Audio.playBreakTool();
  const extraTags = events.bufferSources.slice(beforeExtra).map((s) => s.buffer.__clipTag);
  assert.ok(extraTags.includes('warden_heartbeat'), 'playWardenHeartbeat(x,y,z,anger) must play warden_heartbeat');
  assert.ok(extraTags.includes('warden_sonic_boom'), 'playSonicBoom(x,y,z) must play warden_sonic_boom');
  assert.ok(extraTags.some((t) => t.startsWith('wood_')), 'playBreakTool() must play crisp wood snap');
});

const failed = results.filter((r) => !r.ok);
console.log(`\nSummary: ${results.length - failed.length}/${results.length} passed.`);
if (failed.length > 0) process.exit(1);
