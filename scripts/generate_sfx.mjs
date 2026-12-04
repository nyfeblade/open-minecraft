#!/usr/bin/env node
/**
 * OpenVoxel — Physical-Modeling Foley & Studio-Mastered SFX Generator
 *
 * Deterministically synthesizes all 66 OpenVoxel sound effects at 44.1 kHz
 * using physical modeling (modal resonators, Minnaert bubble physics,
 * staggered organic micro-grains, smooth Rosenberg glottal formant synthesis),
 * applies studio mastering (DC blocker, warm soft-saturation limiter,
 * click-free raised-cosine edges, balanced loudness), encodes crisp MP3s via
 * ffmpeg/libmp3lame, and writes assets/sfx/manifest.json.
 *
 * Usage: node scripts/generate_sfx.mjs
 */

import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT = path.resolve(__dirname, '..');
const SFX_DIR = path.join(ROOT, 'assets', 'sfx');
const MANIFEST_PATH = path.join(SFX_DIR, 'manifest.json');

const SR = 44100;
const TWO_PI = Math.PI * 2;

// ===========================================================================
// Deterministic PRNG (Mulberry32 seeded by clip name)
// ===========================================================================
function hashSeed(str) {
  let h = 2166136261 >>> 0;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

function createRng(seedStr) {
  let a = hashSeed(seedStr) || 1;
  return {
    next() {
      a |= 0;
      a = (a + 0x6d2b79f5) | 0;
      let t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    },
    range(lo, hi) {
      return lo + (hi - lo) * this.next();
    },
    signed() {
      return this.next() * 2 - 1;
    },
    pick(arr) {
      return arr[(this.next() * arr.length) | 0];
    },
  };
}

function clamp(v, lo, hi) {
  return v < lo ? lo : v > hi ? hi : v;
}

// ===========================================================================
// Noise Generators (White, Pink [Paul Kellet], Brown)
// ===========================================================================
function makeWhiteNoise(len, rng) {
  const out = new Float64Array(len);
  for (let i = 0; i < len; i++) out[i] = rng.signed();
  return out;
}

function makePinkNoise(len, rng) {
  const out = new Float64Array(len);
  let b0 = 0, b1 = 0, b2 = 0, b3 = 0, b4 = 0, b5 = 0, b6 = 0;
  for (let i = 0; i < len; i++) {
    const w = rng.signed();
    b0 = 0.99886 * b0 + w * 0.0555179;
    b1 = 0.99332 * b1 + w * 0.0750759;
    b2 = 0.96900 * b2 + w * 0.1538520;
    b3 = 0.86650 * b3 + w * 0.3104856;
    b4 = 0.55000 * b4 + w * 0.5329522;
    b5 = -0.7616 * b5 - w * 0.0168980;
    out[i] = (b0 + b1 + b2 + b3 + b4 + b5 + b6 + w * 0.5362) * 0.11;
    b6 = w * 0.115926;
  }
  return out;
}

function makeBrownNoise(len, rng) {
  const out = new Float64Array(len);
  let last = 0;
  for (let i = 0; i < len; i++) {
    last = (last + 0.025 * rng.signed()) / 1.025;
    out[i] = last * 3.8;
  }
  return out;
}

// ===========================================================================
// Audio-Grade RBJ Biquad Filters (Static & Smoothly Swept)
// ===========================================================================
function biquadCoeffs(type, fc, q, gainDb = 0) {
  const f = clamp(fc, 15, SR * 0.46);
  const Q = Math.max(0.15, q);
  const w0 = (TWO_PI * f) / SR;
  const cosW = Math.cos(w0);
  const sinW = Math.sin(w0);
  const alpha = sinW / (2 * Q);
  const A = Math.pow(10, gainDb / 40);

  let b0, b1, b2, a0, a1, a2;
  switch (type) {
    case 'lp':
      b0 = (1 - cosW) * 0.5;
      b1 = 1 - cosW;
      b2 = (1 - cosW) * 0.5;
      a0 = 1 + alpha;
      a1 = -2 * cosW;
      a2 = 1 - alpha;
      break;
    case 'hp':
      b0 = (1 + cosW) * 0.5;
      b1 = -(1 + cosW);
      b2 = (1 + cosW) * 0.5;
      a0 = 1 + alpha;
      a1 = -2 * cosW;
      a2 = 1 - alpha;
      break;
    case 'bp':
      b0 = alpha;
      b1 = 0;
      b2 = -alpha;
      a0 = 1 + alpha;
      a1 = -2 * cosW;
      a2 = 1 - alpha;
      break;
    case 'peak':
      b0 = 1 + alpha * A;
      b1 = -2 * cosW;
      b2 = 1 - alpha * A;
      a0 = 1 + alpha / A;
      a1 = -2 * cosW;
      a2 = 1 - alpha / A;
      break;
    case 'ls': {
      const sq = 2 * Math.sqrt(A) * alpha;
      b0 = A * ((A + 1) - (A - 1) * cosW + sq);
      b1 = 2 * A * ((A - 1) - (A + 1) * cosW);
      b2 = A * ((A + 1) - (A - 1) * cosW - sq);
      a0 = (A + 1) + (A - 1) * cosW + sq;
      a1 = -2 * ((A - 1) + (A + 1) * cosW);
      a2 = (A + 1) + (A - 1) * cosW - sq;
      break;
    }
    case 'hs': {
      const sq = 2 * Math.sqrt(A) * alpha;
      b0 = A * ((A + 1) + (A - 1) * cosW + sq);
      b1 = -2 * A * ((A - 1) + (A + 1) * cosW);
      b2 = A * ((A + 1) + (A - 1) * cosW - sq);
      a0 = (A + 1) - (A - 1) * cosW + sq;
      a1 = 2 * ((A - 1) - (A + 1) * cosW);
      a2 = (A + 1) - (A - 1) * cosW - sq;
      break;
    }
    default:
      return [1, 0, 0, 0, 0];
  }
  return [b0 / a0, b1 / a0, b2 / a0, a1 / a0, a2 / a0];
}

function applyBiquad(buf, type, fc, q = 0.707, gainDb = 0) {
  const [b0, b1, b2, a1, a2] = biquadCoeffs(type, fc, q, gainDb);
  const out = new Float64Array(buf.length);
  let x1 = 0, x2 = 0, y1 = 0, y2 = 0;
  for (let i = 0; i < buf.length; i++) {
    const x0 = buf[i];
    const y0 = b0 * x0 + b1 * x1 + b2 * x2 - a1 * y1 - a2 * y2;
    out[i] = y0;
    x2 = x1; x1 = x0;
    y2 = y1; y1 = y0;
  }
  return out;
}

function applyBiquadSweep(buf, type, fcFn, qFn = () => 1.0) {
  const out = new Float64Array(buf.length);
  let x1 = 0, x2 = 0, y1 = 0, y2 = 0;
  let b0 = 1, b1 = 0, b2 = 0, a1 = 0, a2 = 0;
  const n = buf.length;
  for (let i = 0; i < n; i++) {
    if ((i & 7) === 0) {
      const frac = i / Math.max(1, n - 1);
      [b0, b1, b2, a1, a2] = biquadCoeffs(type, fcFn(frac), qFn(frac));
    }
    const x0 = buf[i];
    const y0 = b0 * x0 + b1 * x1 + b2 * x2 - a1 * y1 - a2 * y2;
    out[i] = y0;
    x2 = x1; x1 = x0;
    y2 = y1; y1 = y0;
  }
  return out;
}

function dcBlock(buf) {
  const out = new Float64Array(buf.length);
  let x1 = 0, y1 = 0;
  for (let i = 0; i < buf.length; i++) {
    const x0 = buf[i];
    const y0 = x0 - x1 + 0.996 * y1;
    out[i] = y0;
    x1 = x0;
    y1 = y0;
  }
  return out;
}

function mixInto(dst, src, startSec = 0, gain = 1.0) {
  const off = Math.max(0, Math.round(startSec * SR));
  const end = Math.min(dst.length, off + src.length);
  for (let i = off; i < end; i++) {
    dst[i] += src[i - off] * gain;
  }
}

// Smooth envelope: raised-cosine attack + exponential decay
function envAttackDecay(t, atk, dec) {
  if (t < 0) return 0;
  const a = atk > 0 ? Math.min(1, 0.5 - 0.5 * Math.cos(Math.PI * Math.min(1, t / atk))) : 1;
  const d = dec > 0 ? Math.exp(-Math.max(0, t - atk * 0.5) / dec) : 1;
  return a * d;
}

// ===========================================================================
// Physical Modeling Primitives
// ===========================================================================

// 1. Damped Membrane / Thud Impulse (drums, earth thump, punch, footsteps)
function addMembraneThump(dst, startSec, fStart, fEnd, durSec, amp, atkSec = 0.0025) {
  const n = Math.max(8, Math.round(durSec * SR));
  const off = Math.round(startSec * SR);
  const tau = durSec * 0.34;
  let phase = 0;
  for (let i = 0; i < n && off + i < dst.length; i++) {
    const t = i / SR;
    const f = fEnd + (fStart - fEnd) * Math.exp(-t / Math.max(0.006, durSec * 0.22));
    phase += (TWO_PI * f) / SR;
    const env = envAttackDecay(t, atkSec, tau) * (1 - Math.pow(i / n, 4));
    dst[off + i] += Math.sin(phase) * env * amp;
  }
}

// 2. Modal Resonator Impact (wood thock, stone clack, metal/anvil, glass shards, bells, bones)
// modes: Array of { f, fEnd?, amp, dec, qPhase? }
function addModalImpact(dst, startSec, modes, malletGain = 0, malletFc = 1200, rng = null) {
  const off = Math.round(startSec * SR);
  for (const m of modes) {
    const dur = Math.min(2.5, m.dec * 5.2 + 0.02);
    const n = Math.round(dur * SR);
    const atk = m.atk !== undefined ? m.atk : 0.0018;
    const f0 = m.f;
    const f1 = m.fEnd !== undefined ? m.fEnd : m.f;
    let phase = m.phase || 0;
    for (let i = 0; i < n && off + i < dst.length; i++) {
      const t = i / SR;
      const f = f1 + (f0 - f1) * Math.exp(-t / Math.max(0.008, m.dec * 0.5));
      phase += (TWO_PI * f) / SR;
      const env = envAttackDecay(t, atk, m.dec);
      dst[off + i] += Math.sin(phase) * env * m.amp;
    }
  }
  if (malletGain > 0 && rng) {
    const mLen = Math.round(0.022 * SR);
    let burst = makePinkNoise(mLen, rng);
    burst = applyBiquad(burst, 'bp', malletFc, 1.4);
    let bSq = 0;
    for (let i = 0; i < mLen; i++) bSq += burst[i] * burst[i];
    const bNorm = bSq > 1e-10 ? 0.30 / Math.sqrt(bSq / mLen) : 1;
    for (let i = 0; i < mLen; i++) {
      const t = i / SR;
      burst[i] *= bNorm * envAttackDecay(t, 0.0015, 0.0045);
    }
    mixInto(dst, burst, startSec, malletGain);
  }
}

// 3. Organic Filtered Noise Grain (soil rustle, sand, gravel, snow, crunch, hiss)
// Auto-normalizes the post-filter texture RMS so `amp` is always physically accurate & predictable!
function addNoiseGrain(dst, startSec, durSec, {
  type = 'pink',
  filter = 'bp',
  fStart = 900,
  fEnd = null,
  q = 1.6,
  lpCap = 0,
  atk = 0.003,
  amp = 0.3,
  rng,
}) {
  const n = Math.max(16, Math.round(durSec * SR));
  let src = type === 'brown' ? makeBrownNoise(n, rng) : type === 'white' ? makeWhiteNoise(n, rng) : makePinkNoise(n, rng);
  if (fEnd !== null && fEnd !== fStart) {
    src = applyBiquadSweep(src, filter, (u) => fStart * Math.pow(fEnd / fStart, u), () => q);
  } else {
    src = applyBiquad(src, filter, fStart, q);
  }
  if (lpCap > 0) {
    src = applyBiquad(src, 'lp', lpCap, 0.707);
  }
  let sq = 0;
  for (let i = 0; i < n; i++) sq += src[i] * src[i];
  const rms = Math.sqrt(sq / n);
  const norm = rms > 1e-6 ? 0.32 / rms : 1.0;

  const tau = durSec * 0.38;
  for (let i = 0; i < n; i++) {
    const t = i / SR;
    const u = i / (n - 1);
    const fadeOut = u > 0.75 ? 0.5 + 0.5 * Math.cos(Math.PI * ((u - 0.75) / 0.25)) : 1;
    src[i] *= norm * envAttackDecay(t, atk, tau) * fadeOut;
  }
  mixInto(dst, src, startSec, amp);
}

// 4. Real Minnaert Water Bubble (gently rising resonant cavity — never a laser chirp!)
function addBubble(dst, startSec, f0, riseRatio, durSec, amp) {
  const n = Math.max(16, Math.round(durSec * SR));
  const off = Math.round(startSec * SR);
  let phase = 0;
  const tau = durSec * 0.42;
  for (let i = 0; i < n && off + i < dst.length; i++) {
    const t = i / SR;
    const u = t / durSec;
    // Gentle real Minnaert pitch rise (typically 1.18x to 1.42x)
    const f = f0 * (1 + (riseRatio - 1) * (1 - Math.exp(-u * 2.8)));
    phase += (TWO_PI * f) / SR;
    const env = envAttackDecay(t, 0.003, tau) * (1 - Math.pow(u, 4));
    dst[off + i] += Math.sin(phase) * env * amp;
  }
}

// 5. Warm Organic Glottal Formant Synthesizer (Rosenberg soft glottal pulse + breath)
// Produces genuinely warm, mellow, natural animal/creature calls — ZERO kazoo sawtooth buzz!
function synthOrganicVocal(durSec, {
  f0Fn,
  ampFn,
  formants,         // [{ f, fEnd?, q, gain }]
  breathAmount = 0.26,
  lpWarmth = 1650,
  chestBoostHz = 220,
  chestBoostDb = 2.5,
  jitterAmt = 0.008,
  rng,
}) {
  const n = Math.round(durSec * SR);
  const glottal = new Float64Array(n);
  const breath = makePinkNoise(n, rng);

  let phase = 0;
  let jitterLP = 0;
  // Soft Rosenberg open-quotient pulse (rounded half-sine open phase, smooth return -> -12dB/oct warmth)
  const OQ = 0.62;
  const Tp = 0.42;

  for (let i = 0; i < n; i++) {
    const u = i / Math.max(1, n - 1);
    jitterLP = jitterLP * 0.96 + rng.signed() * 0.04;
    const f0 = Math.max(35, f0Fn(u) * (1 + jitterLP * jitterAmt));
    phase += f0 / SR;
    if (phase >= 1) phase -= Math.floor(phase);

    let g = 0;
    if (phase < Tp) {
      g = 0.5 * (1 - Math.cos((Math.PI * phase) / Tp));
    } else if (phase < OQ) {
      g = Math.cos((Math.PI * (phase - Tp)) / (2 * (OQ - Tp)));
    } else {
      g = 0;
    }
    // Derivative-like smooth pulse centered near 0, gently softened
    const env = ampFn(u);
    glottal[i] = (g - 0.34) * env;
    breath[i] *= env * breathAmount;
  }

  // Soften glottal excitation slightly before vocal tract
  let source = applyBiquad(glottal, 'lp', Math.min(lpWarmth * 1.4, 2800), 0.707);
  const breathFiltered = applyBiquad(breath, 'bp', Math.min(lpWarmth * 0.75, 1300), 0.9);
  let gSq = 0, brSq = 0;
  for (let i = 0; i < n; i++) {
    gSq += source[i] * source[i];
    brSq += breathFiltered[i] * breathFiltered[i];
  }
  const brScale = (gSq > 1e-10 && brSq > 1e-10)
    ? (Math.sqrt(gSq / n) / Math.sqrt(brSq / n)) * breathAmount
    : 1.0;
  for (let i = 0; i < n; i++) {
    source[i] += breathFiltered[i] * brScale;
  }

  // Parallel vocal tract formant resonators
  const tract = new Float64Array(n);
  for (const fm of formants) {
    const fEnd = fm.fEnd !== undefined ? fm.fEnd : fm.f;
    const band = fEnd !== fm.f
      ? applyBiquadSweep(source, 'bp', (u) => fm.f + (fEnd - fm.f) * u, () => fm.q)
      : applyBiquad(source, 'bp', fm.f, fm.q);
    for (let i = 0; i < n; i++) {
      tract[i] += band[i] * fm.gain;
    }
  }

  // Strict warm low-pass rolloff (2-stage cascaded -> 24dB/oct warmth, kills any harsh fizz!)
  let out = applyBiquad(tract, 'lp', lpWarmth, 0.707);
  out = applyBiquad(out, 'lp', lpWarmth * 1.18, 0.707);
  if (chestBoostDb !== 0) {
    out = applyBiquad(out, 'peak', chestBoostHz, 1.1, chestBoostDb);
  }
  return out;
}

// 6. Subtle natural early room reflections (makes foley sit in real air)
function addEarlyReflections(buf, wet = 0.14) {
  if (wet <= 0) return buf;
  const out = new Float64Array(buf);
  const taps = [
    [0.0083, 0.42],
    [0.0157, 0.30],
    [0.0241, 0.20],
    [0.0365, 0.12],
  ];
  const damped = applyBiquad(buf, 'lp', 2800, 0.707);
  for (const [sec, g] of taps) {
    const off = Math.round(sec * SR);
    for (let i = off; i < out.length; i++) {
      out[i] += damped[i - off] * g * wet;
    }
  }
  return out;
}

// 7. Musical Celesta / C418 Bell Note
function addCelestaNote(dst, startSec, freq, durSec, amp, shimmer = 0.22) {
  const off = Math.round(startSec * SR);
  const n = Math.round(durSec * SR);
  const tau1 = durSec * 0.34;
  const tau2 = durSec * 0.18;
  const tau3 = durSec * 0.10;
  for (let i = 0; i < n && off + i < dst.length; i++) {
    const t = i / SR;
    const atk = envAttackDecay(t, 0.005, 999);
    const tail = 1 - Math.pow(i / n, 4);
    const s1 = Math.sin(TWO_PI * freq * t) * Math.exp(-t / tau1);
    const s2 = Math.sin(TWO_PI * freq * 2.0008 * t) * Math.exp(-t / tau2) * shimmer;
    const s3 = Math.sin(TWO_PI * freq * 2.756 * t) * Math.exp(-t / tau3) * (shimmer * 0.36);
    dst[off + i] += (s1 + s2 + s3) * atk * tail * amp;
  }
}

// ===========================================================================
// Studio Mastering Pipeline
// ===========================================================================
function masterClip(raw, {
  hpHz = 32,
  lpHz = 0,
  targetPeak = 0.80,
  targetRms = 0,
  fadeInMs = 3.0,
  fadeOutMs = 24.0,
  roomWet = 0.10,
  loop = false,
} = {}) {
  let buf = new Float64Array(raw);

  if (roomWet > 0 && !loop) {
    buf = addEarlyReflections(buf, roomWet);
  }

  // High-pass sub-rumble filter + DC block
  if (hpHz > 0) {
    buf = applyBiquad(buf, 'hp', hpHz, 0.707);
  }
  if (lpHz > 0) {
    buf = applyBiquad(buf, 'lp', lpHz, 0.707);
  }
  buf = dcBlock(buf);

  // Measure peak & RMS
  let peak = 0;
  let sumSq = 0;
  for (let i = 0; i < buf.length; i++) {
    const a = Math.abs(buf[i]);
    if (a > peak) peak = a;
    sumSq += buf[i] * buf[i];
  }
  const rms = Math.sqrt(sumSq / Math.max(1, buf.length));

  // Normalize cleanly toward targetPeak (with optional RMS floor boost into soft limiter)
  let scale = peak > 1e-6 ? targetPeak / peak : 1.0;
  if (targetRms > 0 && rms > 1e-6) {
    const rmsScale = targetRms / rms;
    // Allow gentle upward punch up to 1.65x into warm analog soft-knee limiter
    scale = Math.min(scale * 1.65, Math.max(scale, rmsScale));
  }

  // Warm soft-knee tanh saturation ceiling so peak NEVER exceeds targetPeak + 0.04 and <= 0.92
  const ceiling = Math.min(0.91, targetPeak + 0.03);
  const knee = ceiling * 0.80;
  for (let i = 0; i < buf.length; i++) {
    let v = buf[i] * scale;
    const av = Math.abs(v);
    if (av > knee) {
      const over = (av - knee) / (ceiling - knee);
      const shaped = knee + (ceiling - knee) * Math.tanh(over);
      v = v >= 0 ? shaped : -shaped;
    }
    buf[i] = clamp(v, -0.92, 0.92);
  }

  if (!loop) {
    // Click-free raised-cosine fade-in & fade-out + 2ms clean zero guard
    const fi = Math.min(Math.round((fadeInMs / 1000) * SR), Math.floor(buf.length * 0.25));
    const fo = Math.min(Math.round((fadeOutMs / 1000) * SR), Math.floor(buf.length * 0.40));
    const pad = Math.min(Math.round(0.0015 * SR), Math.floor(buf.length * 0.08));
    for (let i = 0; i < pad; i++) buf[i] = 0;
    for (let i = 0; i < fi && pad + i < buf.length; i++) {
      const w = 0.5 - 0.5 * Math.cos((Math.PI * i) / Math.max(1, fi));
      buf[pad + i] *= w;
    }
    const endStart = Math.max(0, buf.length - fo - pad);
    for (let i = 0; i < fo && endStart + i < buf.length; i++) {
      const w = 0.5 + 0.5 * Math.cos((Math.PI * i) / Math.max(1, fo));
      buf[endStart + i] *= w;
    }
    for (let i = Math.max(0, buf.length - pad); i < buf.length; i++) buf[i] = 0;
  }

  // Remove any tiny residual DC mean
  let mean = 0;
  for (let i = 0; i < buf.length; i++) mean += buf[i];
  mean /= Math.max(1, buf.length);
  if (Math.abs(mean) > 1e-5) {
    for (let i = 0; i < buf.length; i++) buf[i] -= mean;
    if (!loop) {
      buf[0] = 0;
      buf[buf.length - 1] = 0;
    }
  }

  return buf;
}

// ===========================================================================
// All 66 High-Craft Sound Recipes
// ===========================================================================
const RECIPES = {
  // --- 1. BLOCKS & SURFACES ---
  grass_1: (rng) => makeGrass(rng, 0),
  grass_2: (rng) => makeGrass(rng, 1),
  grass_3: (rng) => makeGrass(rng, 2),

  stone_1: (rng) => makeStone(rng, 0),
  stone_2: (rng) => makeStone(rng, 1),
  stone_3: (rng) => makeStone(rng, 2),

  wood_1: (rng) => makeWood(rng, 0),
  wood_2: (rng) => makeWood(rng, 1),
  wood_3: (rng) => makeWood(rng, 2),

  sand_1: (rng) => makeSand(rng, 0),
  sand_2: (rng) => makeSand(rng, 1),

  gravel_1: (rng) => makeGravel(rng, 0),
  gravel_2: (rng) => makeGravel(rng, 1),

  snow_1: (rng) => makeSnow(rng, 0),
  snow_2: (rng) => makeSnow(rng, 1),

  glass_break: (rng) => {
    const dur = 0.56;
    const out = new Float64Array(Math.round(dur * SR));
    // Crisp initial brittle snap (zero harsh static)
    addNoiseGrain(out, 0.004, 0.032, { type: 'pink', filter: 'bp', fStart: 3200, fEnd: 1900, q: 1.6, lpCap: 6800, atk: 0.0015, amp: 0.42, rng });
    // 10 staggered high-Q inharmonic crystalline glass shard pings (2.3k - 6.4k Hz)
    const freqs = [2420, 3180, 3890, 4620, 5340, 2860, 4190, 5880, 3510, 4950];
    for (let i = 0; i < freqs.length; i++) {
      const t = 0.004 + i * rng.range(0.014, 0.032) + (i > 5 ? rng.range(0.04, 0.14) : 0);
      if (t > dur - 0.08) continue;
      const f = freqs[i] * rng.range(0.95, 1.06);
      addModalImpact(out, t, [
        { f, amp: rng.range(0.18, 0.34), dec: rng.range(0.035, 0.095), atk: 0.0012 },
        { f: f * 1.47, amp: rng.range(0.06, 0.12), dec: rng.range(0.02, 0.05), atk: 0.0012 },
      ]);
    }
    return masterClip(out, { hpHz: 280, lpHz: 7600, targetPeak: 0.80, fadeInMs: 2.5, fadeOutMs: 45, roomWet: 0.14 });
  },

  amethyst_chime: (rng) => {
    const dur = 1.12;
    const out = new Float64Array(Math.round(dur * SR));
    // Soft crystal tap
    addModalImpact(out, 0.005, [
      { f: 2349.3, amp: 0.18, dec: 0.045, atk: 0.002 },
    ]);
    // Shimmering D6 - F#6 - A6 harmonic crystal bells with gentle beating pairs
    const notes = [1174.66, 1479.98, 1760.0, 2349.32];
    for (let i = 0; i < notes.length; i++) {
      const t = 0.006 + i * 0.048;
      const f = notes[i];
      const amp = i === 3 ? 0.12 : 0.24 - i * 0.03;
      addCelestaNote(out, t, f, 0.85 - i * 0.08, amp, 0.16);
      addCelestaNote(out, t + 0.008, f * 1.0024, 0.78 - i * 0.08, amp * 0.45, 0.08);
    }
    return masterClip(out, { hpHz: 180, lpHz: 7500, targetPeak: 0.74, fadeInMs: 4, fadeOutMs: 90, roomWet: 0.18 });
  },

  sculk_step: (rng) => {
    const dur = 0.28;
    const out = new Float64Array(Math.round(dur * SR));
    addMembraneThump(out, 0.005, 118, 56, 0.12, 0.55, 0.005);
    addNoiseGrain(out, 0.008, 0.11, { type: 'brown', filter: 'bp', fStart: 380, fEnd: 210, q: 1.8, lpCap: 1200, atk: 0.008, amp: 0.35, rng });
    addBubble(out, 0.024, 340, 1.32, 0.055, 0.26);
    addBubble(out, 0.068, 490, 1.24, 0.048, 0.18);
    return masterClip(out, { hpHz: 35, lpHz: 2600, targetPeak: 0.72, fadeInMs: 4, fadeOutMs: 30, roomWet: 0.14 });
  },

  sculk_sensor: (rng) => {
    const dur = 0.62;
    const out = new Float64Array(Math.round(dur * SR));
    // Tendril rhythmic organic clicks ascending gently + eerie deep pulse
    addMembraneThump(out, 0.008, 128, 58, 0.26, 0.34, 0.010);
    const baseFreqs = [520, 640, 780, 920, 1080];
    for (let i = 0; i < baseFreqs.length; i++) {
      const t = 0.012 + i * 0.058 + rng.range(-0.005, 0.005);
      const f = baseFreqs[i];
      addModalImpact(out, t, [
        { f, fEnd: f * 0.88, amp: 0.26 * (1 - i * 0.1), dec: 0.032, atk: 0.002 },
        { f: f * 1.92, amp: 0.10, dec: 0.018, atk: 0.002 },
      ]);
      addBubble(out, t + 0.015, f * 0.75, 1.25, 0.045, 0.12);
    }
    return masterClip(out, { hpHz: 40, lpHz: 3600, targetPeak: 0.76, fadeInMs: 4, fadeOutMs: 55, roomWet: 0.18 });
  },

  sculk_shriek: (rng) => {
    const dur = 1.55;
    const out = new Float64Array(Math.round(dur * SR));
    // Atmospheric eerie Deep Dark haunting wail (warm, spooky, never piercing)
    const wail = synthOrganicVocal(dur, {
      f0Fn: (u) => (310 - 135 * Math.pow(u, 0.85)) * (1 + 0.025 * Math.sin(u * 24)),
      ampFn: (u) => {
        const a = Math.min(1, u / 0.12);
        const r = Math.pow(1 - u, 1.25);
        return a * r;
      },
      formants: [
        { f: 520, fEnd: 320, q: 4.5, gain: 0.9 },
        { f: 1120, fEnd: 680, q: 5.0, gain: 0.65 },
        { f: 1750, fEnd: 1100, q: 4.0, gain: 0.32 },
      ],
      breathAmount: 0.42,
      lpWarmth: 2200,
      chestBoostHz: 240,
      chestBoostDb: 2.0,
      jitterAmt: 0.012,
      rng,
    });
    mixInto(out, wail, 0, 0.95);
    addMembraneThump(out, 0.02, 92, 36, 0.85, 0.42, 0.04);
    addNoiseGrain(out, 0.05, 1.35, { type: 'brown', filter: 'bp', fStart: 420, fEnd: 180, q: 1.5, lpCap: 1400, atk: 0.12, amp: 0.28, rng });
    return masterClip(out, { hpHz: 30, lpHz: 3200, targetPeak: 0.82, targetRms: 0.15, fadeInMs: 12, fadeOutMs: 120, roomWet: 0.22 });
  },

  water_splash: (rng) => {
    const dur = 0.52;
    const out = new Float64Array(Math.round(dur * SR));
    // Initial soft plunge cavity thump
    addMembraneThump(out, 0.006, 195, 78, 0.11, 0.44, 0.005);
    // Smooth low-passed turbulent splash wash
    addNoiseGrain(out, 0.008, 0.34, { type: 'pink', filter: 'bp', fStart: 520, fEnd: 1320, q: 1.1, lpCap: 2900, atk: 0.012, amp: 0.52, rng });
    addNoiseGrain(out, 0.055, 0.38, { type: 'pink', filter: 'bp', fStart: 1250, fEnd: 460, q: 1.2, lpCap: 2600, atk: 0.022, amp: 0.38, rng });
    // Real Minnaert rising bubble cluster (gentle 1.22x-1.38x rises)
    const bubbles = [
      [0.018, 320, 1.32, 0.042, 0.24],
      [0.042, 480, 1.28, 0.036, 0.22],
      [0.068, 390, 1.35, 0.040, 0.20],
      [0.095, 620, 1.26, 0.032, 0.19],
      [0.128, 510, 1.30, 0.038, 0.17],
      [0.162, 740, 1.24, 0.028, 0.15],
      [0.205, 440, 1.28, 0.036, 0.13],
      [0.252, 680, 1.22, 0.030, 0.10],
    ];
    for (const [t, f, r, d, a] of bubbles) {
      addBubble(out, t, f * rng.range(0.94, 1.06), r, d, a);
    }
    return masterClip(out, { hpHz: 45, lpHz: 3400, targetPeak: 0.78, fadeInMs: 4, fadeOutMs: 55, roomWet: 0.12 });
  },

  swim: (rng) => {
    const dur = 0.34;
    const out = new Float64Array(Math.round(dur * SR));
    addNoiseGrain(out, 0.008, 0.26, { type: 'pink', filter: 'bp', fStart: 320, fEnd: 820, q: 1.4, lpCap: 2100, atk: 0.028, amp: 0.56, rng });
    addNoiseGrain(out, 0.08, 0.22, { type: 'brown', filter: 'lp', fStart: 480, q: 0.8, atk: 0.03, amp: 0.34, rng });
    addBubble(out, 0.045, 290, 1.28, 0.042, 0.22);
    addBubble(out, 0.105, 430, 1.24, 0.036, 0.18);
    addBubble(out, 0.165, 360, 1.26, 0.034, 0.14);
    return masterClip(out, { hpHz: 45, lpHz: 2500, targetPeak: 0.68, fadeInMs: 8, fadeOutMs: 45, roomWet: 0.10 });
  },

  // --- 2. TOOLS & COMBAT ---
  swing: (rng) => {
    const dur = 0.18;
    const out = new Float64Array(Math.round(dur * SR));
    addNoiseGrain(out, 0.006, 0.14, { type: 'pink', filter: 'bp', fStart: 360, fEnd: 1380, q: 1.5, lpCap: 2800, atk: 0.018, amp: 0.58, rng });
    addNoiseGrain(out, 0.035, 0.11, { type: 'pink', filter: 'bp', fStart: 1200, fEnd: 520, q: 1.3, lpCap: 2400, atk: 0.015, amp: 0.36, rng });
    return masterClip(out, { hpHz: 80, lpHz: 3200, targetPeak: 0.66, fadeInMs: 6, fadeOutMs: 30, roomWet: 0.06 });
  },

  hit_flesh: (rng) => {
    const dur = 0.21;
    const out = new Float64Array(Math.round(dur * SR));
    // Solid punchy chest/body impact thud + crisp muted leather slap
    addMembraneThump(out, 0.003, 185, 62, 0.12, 0.72, 0.0022);
    addNoiseGrain(out, 0.003, 0.075, { type: 'pink', filter: 'bp', fStart: 1150, fEnd: 460, q: 1.3, lpCap: 2600, atk: 0.002, amp: 0.52, rng });
    addModalImpact(out, 0.003, [
      { f: 290, fEnd: 160, amp: 0.24, dec: 0.025, atk: 0.0018 },
    ]);
    return masterClip(out, { hpHz: 35, lpHz: 3200, targetPeak: 0.84, targetRms: 0.16, fadeInMs: 2.2, fadeOutMs: 28, roomWet: 0.08 });
  },

  hit_crit: (rng) => {
    const dur = 0.28;
    const out = new Float64Array(Math.round(dur * SR));
    // Deep heavy impact + crisp organic crunch + warm subtle bright hit accent
    addMembraneThump(out, 0.003, 220, 56, 0.15, 0.78, 0.002);
    addNoiseGrain(out, 0.003, 0.085, { type: 'pink', filter: 'bp', fStart: 1650, fEnd: 580, q: 1.4, lpCap: 3600, atk: 0.002, amp: 0.56, rng });
    // Dry organic crunch crack
    for (let i = 0; i < 3; i++) {
      addNoiseGrain(out, 0.006 + i * 0.015, 0.028, { type: 'pink', filter: 'bp', fStart: 1400 + i * 320, q: 2.2, lpCap: 3800, atk: 0.0015, amp: 0.30, rng });
    }
    // Warm short critical chime sparkle (musical, never arcade beep)
    addModalImpact(out, 0.005, [
      { f: 1174.66, amp: 0.18, dec: 0.048, atk: 0.002 },
      { f: 1760.0, amp: 0.11, dec: 0.036, atk: 0.002 },
    ]);
    return masterClip(out, { hpHz: 32, lpHz: 4200, targetPeak: 0.86, targetRms: 0.17, fadeInMs: 2.2, fadeOutMs: 36, roomWet: 0.10 });
  },

  shield_block: (rng) => {
    const dur = 0.38;
    const out = new Float64Array(Math.round(dur * SR));
    // Heavy solid oak shield body + iron boss clank
    addMembraneThump(out, 0.003, 152, 66, 0.17, 0.68, 0.0025);
    addModalImpact(out, 0.003, [
      { f: 192, fEnd: 178, amp: 0.34, dec: 0.055, atk: 0.002 },
      { f: 385, amp: 0.24, dec: 0.042, atk: 0.002 },
      { f: 690, amp: 0.26, dec: 0.11, atk: 0.002 },
      { f: 690 * 2.756, amp: 0.11, dec: 0.058, atk: 0.002 },
    ], 0.38, 1250, rng);
    addNoiseGrain(out, 0.004, 0.09, { type: 'pink', filter: 'bp', fStart: 880, fEnd: 340, q: 1.5, lpCap: 2800, atk: 0.002, amp: 0.34, rng });
    return masterClip(out, { hpHz: 35, lpHz: 3800, targetPeak: 0.84, targetRms: 0.16, fadeInMs: 2.5, fadeOutMs: 42, roomWet: 0.12 });
  },

  bow_shoot: (rng) => {
    const dur = 0.26;
    const out = new Float64Array(Math.round(dur * SR));
    // Warm plucked bowstring twang + wood limb snap + airy arrow fletching whoosh
    addModalImpact(out, 0.004, [
      { f: 215, fEnd: 132, amp: 0.48, dec: 0.068, atk: 0.002 },
      { f: 430, fEnd: 270, amp: 0.22, dec: 0.044, atk: 0.002 },
      { f: 645, fEnd: 410, amp: 0.10, dec: 0.028, atk: 0.002 },
    ], 0.28, 920, rng);
    addNoiseGrain(out, 0.010, 0.16, { type: 'pink', filter: 'bp', fStart: 1950, fEnd: 780, q: 1.4, lpCap: 3600, atk: 0.006, amp: 0.44, rng });
    return masterClip(out, { hpHz: 55, lpHz: 4000, targetPeak: 0.78, fadeInMs: 2.5, fadeOutMs: 36, roomWet: 0.08 });
  },

  arrow_hit: (rng) => {
    const dur = 0.22;
    const out = new Float64Array(Math.round(dur * SR));
    // Firm wooden "thwack" + short shaft twang
    addMembraneThump(out, 0.003, 210, 88, 0.085, 0.62, 0.002);
    addModalImpact(out, 0.003, [
      { f: 265, fEnd: 215, amp: 0.36, dec: 0.045, atk: 0.0018 },
      { f: 540, fEnd: 460, amp: 0.22, dec: 0.028, atk: 0.0018 },
      { f: 1120, amp: 0.12, dec: 0.015, atk: 0.0015 },
    ], 0.36, 1400, rng);
    return masterClip(out, { hpHz: 45, lpHz: 3400, targetPeak: 0.80, fadeInMs: 2.2, fadeOutMs: 28, roomWet: 0.08 });
  },

  hurt: (rng) => {
    const dur = 0.21;
    const out = new Float64Array(Math.round(dur * SR));
    // Classic dry Java crunch-thud damage impact (zero harsh sawtooth)
    addMembraneThump(out, 0.003, 148, 56, 0.12, 0.72, 0.0025);
    addNoiseGrain(out, 0.003, 0.095, { type: 'pink', filter: 'bp', fStart: 920, fEnd: 340, q: 1.4, lpCap: 2200, atk: 0.0025, amp: 0.48, rng });
    for (let i = 0; i < 3; i++) {
      addNoiseGrain(out, 0.006 + i * 0.016, 0.026, { type: 'pink', filter: 'bp', fStart: 1200 + i * 210, q: 2.1, lpCap: 2600, atk: 0.0018, amp: 0.24, rng });
    }
    return masterClip(out, { hpHz: 35, lpHz: 2800, targetPeak: 0.82, targetRms: 0.16, fadeInMs: 2.5, fadeOutMs: 28, roomWet: 0.08 });
  },

  explode: (rng) => {
    const dur = 1.55;
    const out = new Float64Array(Math.round(dur * SR));
    // Layer 1: Deep visceral sub-bass chest thump (78 -> 28 Hz)
    addMembraneThump(out, 0.004, 86, 28, 0.65, 0.92, 0.004);
    addMembraneThump(out, 0.010, 56, 24, 0.85, 0.62, 0.010);
    // Layer 2: Initial punchy crack (band-limited, never static)
    addNoiseGrain(out, 0.004, 0.16, { type: 'pink', filter: 'bp', fStart: 1250, fEnd: 260, q: 0.85, lpCap: 2800, atk: 0.003, amp: 0.74, rng });
    // Layer 3: Warm roaring pressure shockwave
    addNoiseGrain(out, 0.008, 1.38, { type: 'brown', filter: 'lp', fStart: 1100, fEnd: 95, q: 0.8, atk: 0.010, amp: 0.95, rng });
    addNoiseGrain(out, 0.025, 1.15, { type: 'pink', filter: 'lp', fStart: 620, fEnd: 115, q: 0.75, atk: 0.018, amp: 0.56, rng });
    // Layer 4: Scattered dirt/stone debris rumble tail
    for (let i = 0; i < 10; i++) {
      const t = 0.09 + i * rng.range(0.055, 0.11);
      if (t > dur - 0.16) break;
      const a = 0.22 * (1 - i / 11);
      addMembraneThump(out, t, rng.range(110, 210), rng.range(48, 82), 0.075, a, 0.004);
      addNoiseGrain(out, t, rng.range(0.06, 0.13), { type: 'pink', filter: 'bp', fStart: rng.range(380, 950), q: 1.5, lpCap: 1800, atk: 0.005, amp: a * 0.8, rng });
    }
    return masterClip(out, { hpHz: 24, lpHz: 3200, targetPeak: 0.89, targetRms: 0.24, fadeInMs: 3.5, fadeOutMs: 120, roomWet: 0.14 });
  },

  creeper_fuse: (rng) => {
    const dur = 0.92;
    const n = Math.round(dur * SR);
    const out = new Float64Array(n);
    // Warm realistic powder-fuse sizzle (pink noise through dual warm bands, LP 5.2 kHz)
    const rawPink = makePinkNoise(n, rng);
    const b1 = applyBiquadSweep(rawPink, 'bp', (u) => 1550 + u * 1150, () => 1.5);
    const b2 = applyBiquadSweep(rawPink, 'bp', (u) => 2850 + u * 1350, () => 1.8);
    for (let i = 0; i < n; i++) {
      const u = i / (n - 1);
      const swell = (0.45 + 0.55 * Math.pow(u, 0.75)) * Math.min(1, u / 0.06);
      const flutter = 0.88 + 0.12 * Math.sin(u * 95 + Math.sin(u * 29));
      out[i] += (b1[i] * 0.65 + b2[i] * 0.45) * swell * flutter;
    }
    // 16 subtle dry spark pops along the burning fuse
    for (let i = 0; i < 16; i++) {
      const t = 0.03 + (i / 16) * 0.80 + rng.range(-0.015, 0.015);
      addNoiseGrain(out, t, rng.range(0.014, 0.026), {
        type: 'pink', filter: 'bp', fStart: rng.range(2200, 3900), q: 2.4, lpCap: 5000, atk: 0.0015, amp: rng.range(0.10, 0.22), rng,
      });
    }
    return masterClip(out, { hpHz: 260, lpHz: 5200, targetPeak: 0.74, targetRms: 0.14, fadeInMs: 14, fadeOutMs: 65, roomWet: 0.08 });
  },

  firework_launch: (rng) => {
    const dur = 0.62;
    const out = new Float64Array(Math.round(dur * SR));
    // Soft ignition pop + warm rising jet rush + subtle breathy air whistle
    addMembraneThump(out, 0.005, 165, 68, 0.06, 0.36, 0.003);
    addNoiseGrain(out, 0.008, 0.54, { type: 'pink', filter: 'bp', fStart: 680, fEnd: 2350, q: 1.2, lpCap: 4600, atk: 0.022, amp: 0.62, rng });
    // Gentle airy whistle core
    const wLen = Math.round(0.46 * SR);
    const wOff = Math.round(0.015 * SR);
    let ph = 0;
    for (let i = 0; i < wLen && wOff + i < out.length; i++) {
      const u = i / wLen;
      const f = 540 * Math.pow(2.4, u);
      ph += (TWO_PI * f) / SR;
      const env = Math.sin(Math.PI * Math.pow(u, 0.7)) * 0.12;
      out[wOff + i] += Math.sin(ph) * env;
    }
    return masterClip(out, { hpHz: 80, lpHz: 4800, targetPeak: 0.76, fadeInMs: 6, fadeOutMs: 65, roomWet: 0.10 });
  },

  firework_blast: (rng) => {
    const dur = 0.96;
    const out = new Float64Array(Math.round(dur * SR));
    // Punchy sky burst + scattered warm crackles
    addMembraneThump(out, 0.004, 175, 42, 0.26, 0.78, 0.003);
    addNoiseGrain(out, 0.004, 0.28, { type: 'pink', filter: 'bp', fStart: 1350, fEnd: 340, q: 0.95, lpCap: 3800, atk: 0.003, amp: 0.68, rng });
    addNoiseGrain(out, 0.015, 0.55, { type: 'brown', filter: 'lp', fStart: 560, fEnd: 110, q: 0.8, atk: 0.010, amp: 0.45, rng });
    // 14 staggered warm sparkle crackles
    for (let i = 0; i < 14; i++) {
      const t = 0.08 + i * rng.range(0.032, 0.062);
      if (t > dur - 0.10) break;
      const amp = rng.range(0.16, 0.34) * (1 - i / 18);
      addNoiseGrain(out, t, rng.range(0.018, 0.034), { type: 'pink', filter: 'bp', fStart: rng.range(1800, 3800), q: 2.2, lpCap: 5000, atk: 0.0015, amp, rng });
    }
    return masterClip(out, { hpHz: 30, lpHz: 5200, targetPeak: 0.85, fadeInMs: 3, fadeOutMs: 85, roomWet: 0.14 });
  },

  // --- 3. ITEMS, UI & MECHANISMS ---
  eat: (rng) => {
    const dur = 0.34;
    const out = new Float64Array(Math.round(dur * SR));
    // 3 warm muffled dry crunch bites (LP 2.3 kHz — cozy and crunchy, never hissy!)
    const bites = [0.008, 0.112, 0.215];
    for (let b = 0; b < bites.length; b++) {
      const bt = bites[b];
      addMembraneThump(out, bt, 145 * rng.range(0.92, 1.08), 72, 0.050, 0.22, 0.003);
      for (let g = 0; g < 5; g++) {
        const gt = bt + g * rng.range(0.008, 0.015);
        addNoiseGrain(out, gt, rng.range(0.022, 0.042), {
          type: 'pink', filter: 'bp',
          fStart: rng.range(620, 1450), fEnd: rng.range(420, 980), q: 1.8, lpCap: 2250, atk: 0.002, amp: rng.range(0.26, 0.42), rng,
        });
      }
    }
    return masterClip(out, { hpHz: 55, lpHz: 2400, targetPeak: 0.72, fadeInMs: 4, fadeOutMs: 32, roomWet: 0.06 });
  },

  drink: (rng) => {
    const dur = 0.38;
    const out = new Float64Array(Math.round(dur * SR));
    // 3 warm gentle liquid glug swallows
    const sips = [0.012, 0.130, 0.248];
    for (let i = 0; i < sips.length; i++) {
      const t = sips[i];
      const f = (210 + i * 22) * rng.range(0.95, 1.05);
      addBubble(out, t, f, 1.48, 0.058, 0.42);
      addBubble(out, t + 0.036, f * 1.18, 0.76, 0.048, 0.28);
      addNoiseGrain(out, t + 0.005, 0.075, { type: 'pink', filter: 'bp', fStart: 540, fEnd: 880, q: 2.2, lpCap: 1650, atk: 0.010, amp: 0.24, rng });
    }
    return masterClip(out, { hpHz: 60, lpHz: 1900, targetPeak: 0.70, fadeInMs: 6, fadeOutMs: 38, roomWet: 0.06 });
  },

  burp: (rng) => {
    const dur = 0.38;
    const out = new Float64Array(Math.round(dur * SR));
    const v = synthOrganicVocal(dur, {
      f0Fn: (u) => 104 - 34 * Math.pow(u, 0.9) + 5 * Math.sin(u * 42),
      ampFn: (u) => Math.min(1, u / 0.14) * Math.pow(1 - u, 1.15),
      formants: [
        { f: 310, fEnd: 240, q: 3.4, gain: 1.0 },
        { f: 680, fEnd: 520, q: 4.0, gain: 0.55 },
      ],
      breathAmount: 0.34,
      lpWarmth: 1250,
      chestBoostHz: 160,
      chestBoostDb: 3.5,
      jitterAmt: 0.022,
      rng,
    });
    mixInto(out, v, 0, 0.95);
    return masterClip(out, { hpHz: 45, lpHz: 1500, targetPeak: 0.72, fadeInMs: 10, fadeOutMs: 45, roomWet: 0.08 });
  },

  pickup: () => {
    const dur = 0.11;
    const out = new Float64Array(Math.round(dur * SR));
    // Classic Java Edition warm soft bubble "pop" (~30ms resonant cavity)
    const n = Math.round(0.044 * SR);
    const off = Math.round(0.004 * SR);
    let phase = 0;
    for (let i = 0; i < n && off + i < out.length; i++) {
      const t = i / SR;
      const u = t / 0.044;
      const f = 360 * Math.pow(2.15, 1 - Math.exp(-u * 4.2));
      phase += (TWO_PI * f) / SR;
      const env = envAttackDecay(t, 0.0028, 0.0115) * (1 - Math.pow(u, 3));
      out[off + i] += Math.sin(phase) * env * 0.85;
    }
    return masterClip(out, { hpHz: 120, lpHz: 3200, targetPeak: 0.70, fadeInMs: 2.5, fadeOutMs: 18, roomWet: 0.05 });
  },

  xp_orb: () => {
    const dur = 0.30;
    const out = new Float64Array(Math.round(dur * SR));
    // Warm crystalline C418-style celesta bell chime (A5 + soft octave bloom)
    addCelestaNote(out, 0.005, 880.0, 0.27, 0.62, 0.24);
    addCelestaNote(out, 0.012, 1318.51, 0.22, 0.22, 0.14);
    return masterClip(out, { hpHz: 160, lpHz: 6200, targetPeak: 0.70, fadeInMs: 4, fadeOutMs: 45, roomWet: 0.14 });
  },

  level_up: () => {
    const dur = 1.02;
    const out = new Float64Array(Math.round(dur * SR));
    // Joyful C418-style warm celesta pentatonic bloom (C5-E5-G5-C6-E6)
    const notes = [
      [0.006, 523.25, 0.42, 0.38],
      [0.072, 659.25, 0.44, 0.40],
      [0.140, 783.99, 0.48, 0.44],
      [0.212, 1046.50, 0.72, 0.50],
      [0.268, 1318.51, 0.68, 0.30],
    ];
    for (const [t, f, d, a] of notes) {
      addCelestaNote(out, t, f, d, a, 0.22);
      // Warm soft sub-octave felt foundation
      addCelestaNote(out, t, f * 0.5, d * 1.1, a * 0.26, 0.06);
    }
    return masterClip(out, { hpHz: 90, lpHz: 6000, targetPeak: 0.76, fadeInMs: 5, fadeOutMs: 95, roomWet: 0.18 });
  },

  ui_click: (rng) => {
    const dur = 0.055;
    const out = new Float64Array(Math.round(dur * SR));
    // Authentic Java Edition UI click: ultra-short (~18ms) crisp muted stone/wood tap, zero buzz
    addMembraneThump(out, 0.0025, 220, 110, 0.022, 0.42, 0.0018);
    addModalImpact(out, 0.0025, [
      { f: 840, fEnd: 680, amp: 0.36, dec: 0.0065, atk: 0.0015 },
      { f: 1520, fEnd: 1220, amp: 0.22, dec: 0.0045, atk: 0.0015 },
    ], 0.24, 1600, rng);
    return masterClip(out, { hpHz: 90, lpHz: 3200, targetPeak: 0.56, fadeInMs: 2.0, fadeOutMs: 14, roomWet: 0 });
  },

  chest_open: (rng) => {
    const dur = 0.42;
    const out = new Float64Array(Math.round(dur * SR));
    // Warm latch release + gentle rising wooden lid hinge creak + hollow oak knock
    addModalImpact(out, 0.006, [
      { f: 920, amp: 0.20, dec: 0.012, atk: 0.002 },
      { f: 182, amp: 0.42, dec: 0.044, atk: 0.0025 },
      { f: 356, amp: 0.24, dec: 0.032, atk: 0.0025 },
    ], 0.24, 980, rng);
    // Warm wooden hinge creak (smooth organic friction rising gently, LP 1.5 kHz)
    const creak = synthOrganicVocal(0.28, {
      f0Fn: (u) => 175 + 105 * u + 12 * Math.sin(u * 26),
      ampFn: (u) => Math.sin(Math.PI * u) * (0.7 + 0.3 * Math.sin(u * 38)),
      formants: [
        { f: 440, fEnd: 620, q: 5.5, gain: 0.85 },
        { f: 920, fEnd: 1180, q: 5.0, gain: 0.45 },
      ],
      breathAmount: 0.28,
      lpWarmth: 1450,
      chestBoostHz: 260,
      chestBoostDb: 1.5,
      jitterAmt: 0.015,
      rng,
    });
    mixInto(out, creak, 0.042, 0.52);
    // Soft hollow wooden stop
    addModalImpact(out, 0.29, [
      { f: 165, amp: 0.24, dec: 0.038, atk: 0.003 },
      { f: 330, amp: 0.14, dec: 0.026, atk: 0.003 },
    ]);
    return masterClip(out, { hpHz: 45, lpHz: 2800, targetPeak: 0.74, fadeInMs: 4, fadeOutMs: 45, roomWet: 0.10 });
  },

  chest_close: (rng) => {
    const dur = 0.36;
    const out = new Float64Array(Math.round(dur * SR));
    // Gentle descending lid creak -> solid hollow oak latch thud
    const creak = synthOrganicVocal(0.18, {
      f0Fn: (u) => 245 - 88 * u,
      ampFn: (u) => Math.sin(Math.PI * u),
      formants: [
        { f: 560, fEnd: 380, q: 5.2, gain: 0.80 },
        { f: 1020, fEnd: 740, q: 4.5, gain: 0.38 },
      ],
      breathAmount: 0.24,
      lpWarmth: 1400,
      chestBoostHz: 240,
      chestBoostDb: 1.5,
      jitterAmt: 0.012,
      rng,
    });
    mixInto(out, creak, 0.008, 0.42);
    // Firm hollow oak lid close + iron clasp click
    addMembraneThump(out, 0.155, 165, 76, 0.11, 0.62, 0.0025);
    addModalImpact(out, 0.155, [
      { f: 168, fEnd: 156, amp: 0.48, dec: 0.048, atk: 0.002 },
      { f: 332, amp: 0.30, dec: 0.034, atk: 0.002 },
      { f: 585, amp: 0.16, dec: 0.022, atk: 0.002 },
      { f: 1180, amp: 0.18, dec: 0.014, atk: 0.0018 },
    ], 0.34, 920, rng);
    return masterClip(out, { hpHz: 42, lpHz: 2800, targetPeak: 0.78, fadeInMs: 5, fadeOutMs: 40, roomWet: 0.10 });
  },

  door_open: (rng) => {
    const dur = 0.30;
    const out = new Float64Array(Math.round(dur * SR));
    // Crisp wooden latch click + hollow timber knock
    addModalImpact(out, 0.005, [
      { f: 860, fEnd: 620, amp: 0.28, dec: 0.012, atk: 0.0018 },
      { f: 1520, amp: 0.16, dec: 0.008, atk: 0.0018 },
    ], 0.22, 1400, rng);
    addMembraneThump(out, 0.032, 168, 82, 0.12, 0.56, 0.003);
    addModalImpact(out, 0.032, [
      { f: 174, fEnd: 162, amp: 0.44, dec: 0.052, atk: 0.0025 },
      { f: 342, amp: 0.28, dec: 0.036, atk: 0.0025 },
      { f: 615, amp: 0.16, dec: 0.022, atk: 0.0025 },
    ], 0.30, 780, rng);
    addNoiseGrain(out, 0.036, 0.14, { type: 'pink', filter: 'bp', fStart: 520, fEnd: 290, q: 1.6, lpCap: 1600, atk: 0.012, amp: 0.22, rng });
    return masterClip(out, { hpHz: 42, lpHz: 2800, targetPeak: 0.76, fadeInMs: 3, fadeOutMs: 36, roomWet: 0.10 });
  },

  anvil_use: (rng) => {
    const dur = 0.98;
    const out = new Float64Array(Math.round(dur * SR));
    // Heavy blacksmith hammer impact + authentic inharmonic metallic bar ring (1.0, 2.756, 5.404)
    addMembraneThump(out, 0.003, 152, 62, 0.15, 0.62, 0.0022);
    const f0 = 587.33;
    addModalImpact(out, 0.003, [
      { f: f0, amp: 0.44, dec: 0.26, atk: 0.002 },
      { f: f0 * 1.003, amp: 0.20, dec: 0.22, atk: 0.002 },
      { f: f0 * 2.756, amp: 0.26, dec: 0.16, atk: 0.002 },
      { f: f0 * 5.404, amp: 0.10, dec: 0.075, atk: 0.0018 },
      { f: f0 * 0.5, amp: 0.20, dec: 0.14, atk: 0.0025 },
    ], 0.44, 2100, rng);
    return masterClip(out, { hpHz: 40, lpHz: 4400, targetPeak: 0.82, fadeInMs: 2.5, fadeOutMs: 85, roomWet: 0.14 });
  },

  brew_bubble: (rng) => {
    const dur = 0.70;
    const out = new Float64Array(Math.round(dur * SR));
    // Cozy bubbling potion cauldron + gentle warm completion chime
    const bubs = [
      [0.015, 270, 1.38, 0.048, 0.34],
      [0.075, 360, 1.34, 0.044, 0.32],
      [0.135, 310, 1.40, 0.046, 0.30],
      [0.195, 450, 1.32, 0.040, 0.32],
      [0.258, 390, 1.35, 0.042, 0.28],
      [0.320, 520, 1.30, 0.038, 0.28],
    ];
    for (const [t, f, r, d, a] of bubs) {
      addBubble(out, t, f * rng.range(0.95, 1.05), r, d, a);
    }
    addNoiseGrain(out, 0.02, 0.40, { type: 'pink', filter: 'bp', fStart: 620, fEnd: 1150, q: 1.6, lpCap: 2200, atk: 0.04, amp: 0.22, rng });
    addCelestaNote(out, 0.31, 1046.50, 0.35, 0.24, 0.18);
    addCelestaNote(out, 0.37, 1318.51, 0.31, 0.20, 0.16);
    return masterClip(out, { hpHz: 60, lpHz: 4200, targetPeak: 0.74, fadeInMs: 6, fadeOutMs: 65, roomWet: 0.12 });
  },

  bell_ring: (rng) => {
    const dur = 1.75;
    const out = new Float64Array(Math.round(dur * SR));
    // Warm village bronze bell: soft wooden striker + authentic bell partial series
    addMembraneThump(out, 0.004, 180, 95, 0.045, 0.30, 0.0025);
    const f = 587.33;
    const partials = [
      [0.500, 0.26, 0.56],
      [1.000, 0.44, 0.48],
      [1.0025, 0.18, 0.45],
      [1.183, 0.28, 0.36],
      [1.506, 0.20, 0.28],
      [2.000, 0.22, 0.22],
      [2.514, 0.11, 0.14],
    ];
    addModalImpact(out, 0.004, partials.map(([r, a, d]) => ({ f: f * r, amp: a, dec: d, atk: 0.003 })), 0.24, 1650, rng);
    return masterClip(out, { hpHz: 80, lpHz: 4800, targetPeak: 0.80, fadeInMs: 3.5, fadeOutMs: 140, roomWet: 0.18 });
  },

  elytra_whoosh: (rng) => {
    const dur = 0.60;
    const out = new Float64Array(Math.round(dur * SR));
    // Smooth warm gliding wind rush (zero harsh whistle)
    addNoiseGrain(out, 0.010, 0.54, { type: 'pink', filter: 'bp', fStart: 280, fEnd: 720, q: 1.2, lpCap: 2100, atk: 0.09, amp: 0.64, rng });
    addNoiseGrain(out, 0.040, 0.50, { type: 'brown', filter: 'lp', fStart: 420, fEnd: 240, q: 0.8, atk: 0.10, amp: 0.44, rng });
    return masterClip(out, { hpHz: 45, lpHz: 2400, targetPeak: 0.68, fadeInMs: 28, fadeOutMs: 95, roomWet: 0.06 });
  },

  portal_travel: (rng) => {
    const dur = 1.75;
    const n = Math.round(dur * SR);
    const out = new Float64Array(n);
    // Ethereal warm harmonic Nether portal hum + dreamy shimmer swirl (zero harsh buzzing!)
    const droneFreqs = [110.0, 164.81, 220.0, 329.63, 440.0];
    for (let k = 0; k < droneFreqs.length; k++) {
      const base = droneFreqs[k];
      const amp = 0.22 / (1 + k * 0.35);
      for (let det = -1; det <= 1; det += 2) {
        let ph = rng.range(0, TWO_PI);
        for (let i = 0; i < n; i++) {
          const u = i / (n - 1);
          const f = base * (1 + det * 0.0045) * (1 + 0.04 * Math.sin(u * Math.PI * 2 + k));
          ph += (TWO_PI * f) / SR;
          const env = Math.sin(Math.PI * Math.pow(u, 0.85));
          out[i] += Math.sin(ph) * env * amp * 0.55;
        }
      }
    }
    // Ethereal soft shimmer wash
    addNoiseGrain(out, 0.08, 1.55, { type: 'pink', filter: 'bp', fStart: 360, fEnd: 1350, q: 2.2, lpCap: 2400, atk: 0.32, amp: 0.32, rng });
    addCelestaNote(out, 0.24, 659.25, 1.15, 0.14, 0.18);
    addCelestaNote(out, 0.48, 880.0, 1.05, 0.12, 0.16);
    return masterClip(out, { hpHz: 35, lpHz: 3200, targetPeak: 0.76, targetRms: 0.15, fadeInMs: 45, fadeOutMs: 180, roomWet: 0.22 });
  },

  totem_or_advancement: () => {
    const dur = 1.65;
    const out = new Float64Array(Math.round(dur * SR));
    // Triumphant warm C418-inspired Dmaj9 celesta/bell fanfare
    const arp = [
      [0.008, 587.33, 0.62, 0.34],
      [0.095, 739.99, 0.64, 0.36],
      [0.185, 880.00, 0.72, 0.40],
      [0.275, 1174.66, 0.98, 0.46],
      [0.375, 1318.51, 0.92, 0.34],
      [0.475, 1479.98, 1.08, 0.42],
    ];
    for (const [t, f, d, a] of arp) {
      addCelestaNote(out, t, f, d, a, 0.24);
      addCelestaNote(out, t, f * 0.5, d * 1.15, a * 0.30, 0.06);
    }
    // Warm resonant bass glow (D3 + A3)
    addCelestaNote(out, 0.012, 146.83, 1.45, 0.26, 0.05);
    addCelestaNote(out, 0.095, 220.00, 1.38, 0.20, 0.05);
    return masterClip(out, { hpHz: 50, lpHz: 5800, targetPeak: 0.78, fadeInMs: 8, fadeOutMs: 160, roomWet: 0.20 });
  },

  // --- 4. MOBS & ANIMALS (Warm, Organic, ZERO Kazoo Buzz!) ---
  pig_idle: (rng) => {
    const dur = 0.42;
    const out = new Float64Array(Math.round(dur * SR));
    // Two cute warm rounded pig oinks
    const oink1 = synthOrganicVocal(0.15, {
      f0Fn: (u) => 165 + 48 * Math.sin(Math.PI * u) - 20 * u,
      ampFn: (u) => Math.sin(Math.PI * Math.pow(u, 0.8)),
      formants: [
        { f: 420, fEnd: 540, q: 3.5, gain: 1.0 },
        { f: 940, fEnd: 820, q: 4.0, gain: 0.48 },
      ],
      breathAmount: 0.34,
      lpWarmth: 1450,
      chestBoostHz: 240,
      chestBoostDb: 2.5,
      jitterAmt: 0.015,
      rng,
    });
    const oink2 = synthOrganicVocal(0.16, {
      f0Fn: (u) => 182 + 44 * Math.sin(Math.PI * u) - 28 * u,
      ampFn: (u) => Math.sin(Math.PI * Math.pow(u, 0.78)),
      formants: [
        { f: 460, fEnd: 580, q: 3.6, gain: 1.0 },
        { f: 980, fEnd: 840, q: 4.0, gain: 0.44 },
      ],
      breathAmount: 0.32,
      lpWarmth: 1450,
      chestBoostHz: 250,
      chestBoostDb: 2.5,
      jitterAmt: 0.015,
      rng,
    });
    mixInto(out, oink1, 0.012, 0.90);
    mixInto(out, oink2, 0.205, 0.95);
    return masterClip(out, { hpHz: 60, lpHz: 1700, targetPeak: 0.74, fadeInMs: 8, fadeOutMs: 36, roomWet: 0.10 });
  },

  cow_idle: (rng) => {
    const dur = 0.88;
    const out = new Float64Array(Math.round(dur * SR));
    // Warm mellow chesty cow "moooo"
    const moo = synthOrganicVocal(0.82, {
      f0Fn: (u) => 106 + 22 * Math.sin(Math.PI * Math.pow(u, 0.7)) - 18 * Math.pow(u, 1.4),
      ampFn: (u) => {
        const a = Math.min(1, u / 0.16);
        const r = Math.pow(1 - u, 0.9);
        return a * r;
      },
      formants: [
        { f: 280, fEnd: 245, q: 3.2, gain: 1.0 },
        { f: 620, fEnd: 510, q: 3.8, gain: 0.62 },
        { f: 1020, fEnd: 840, q: 4.2, gain: 0.22 },
      ],
      breathAmount: 0.26,
      lpWarmth: 1380,
      chestBoostHz: 180,
      chestBoostDb: 3.5,
      jitterAmt: 0.010,
      rng,
    });
    mixInto(out, moo, 0.018, 0.95);
    return masterClip(out, { hpHz: 45, lpHz: 1550, targetPeak: 0.76, targetRms: 0.15, fadeInMs: 14, fadeOutMs: 75, roomWet: 0.12 });
  },

  sheep_idle: (rng) => {
    const dur = 0.62;
    const out = new Float64Array(Math.round(dur * SR));
    // Soft woolly warm "baaaa" with gentle organic bleat tremolo
    const baa = synthOrganicVocal(0.56, {
      f0Fn: (u) => (222 - 32 * u) * (1 + 0.032 * Math.sin(u * Math.PI * 15)),
      ampFn: (u) => {
        const a = Math.min(1, u / 0.10);
        const r = Math.pow(1 - u, 0.95);
        const trem = 0.80 + 0.20 * Math.sin(u * Math.PI * 15);
        return a * r * trem;
      },
      formants: [
        { f: 520, fEnd: 460, q: 3.4, gain: 1.0 },
        { f: 1120, fEnd: 960, q: 4.0, gain: 0.52 },
      ],
      breathAmount: 0.28,
      lpWarmth: 1750,
      chestBoostHz: 320,
      chestBoostDb: 2.0,
      jitterAmt: 0.012,
      rng,
    });
    mixInto(out, baa, 0.015, 0.95);
    return masterClip(out, { hpHz: 65, lpHz: 1950, targetPeak: 0.74, fadeInMs: 10, fadeOutMs: 55, roomWet: 0.12 });
  },

  chicken_idle: (rng) => {
    const dur = 0.34;
    const out = new Float64Array(Math.round(dur * SR));
    // Two cute warm soft "bawk-cluck" notes
    const c1 = synthOrganicVocal(0.095, {
      f0Fn: (u) => 440 - 150 * Math.pow(u, 0.8),
      ampFn: (u) => Math.sin(Math.PI * Math.pow(u, 0.65)),
      formants: [
        { f: 860, fEnd: 640, q: 3.5, gain: 1.0 },
        { f: 1580, fEnd: 1220, q: 4.0, gain: 0.45 },
      ],
      breathAmount: 0.24,
      lpWarmth: 2150,
      chestBoostHz: 460,
      chestBoostDb: 1.5,
      jitterAmt: 0.010,
      rng,
    });
    const c2 = synthOrganicVocal(0.11, {
      f0Fn: (u) => 505 - 185 * Math.pow(u, 0.75),
      ampFn: (u) => Math.sin(Math.PI * Math.pow(u, 0.6)),
      formants: [
        { f: 940, fEnd: 680, q: 3.6, gain: 1.0 },
        { f: 1680, fEnd: 1280, q: 4.0, gain: 0.42 },
      ],
      breathAmount: 0.22,
      lpWarmth: 2200,
      chestBoostHz: 500,
      chestBoostDb: 1.5,
      jitterAmt: 0.010,
      rng,
    });
    mixInto(out, c1, 0.012, 0.88);
    mixInto(out, c2, 0.155, 0.95);
    return masterClip(out, { hpHz: 120, lpHz: 2500, targetPeak: 0.72, fadeInMs: 5, fadeOutMs: 32, roomWet: 0.10 });
  },

  wolf_bark: (rng) => {
    const dur = 0.32;
    const out = new Float64Array(Math.round(dur * SR));
    // Warm chesty dog "woof!" (breathy chest punch + rounded bark contour)
    addMembraneThump(out, 0.008, 175, 92, 0.085, 0.44, 0.005);
    const woof = synthOrganicVocal(0.22, {
      f0Fn: (u) => 205 + 88 * Math.sin(Math.PI * Math.min(1, u * 1.4)) - 75 * u,
      ampFn: (u) => Math.min(1, u / 0.10) * Math.pow(1 - u, 1.45),
      formants: [
        { f: 420, fEnd: 310, q: 3.2, gain: 1.0 },
        { f: 880, fEnd: 620, q: 3.6, gain: 0.56 },
        { f: 1380, fEnd: 980, q: 3.8, gain: 0.22 },
      ],
      breathAmount: 0.36,
      lpWarmth: 1750,
      chestBoostHz: 240,
      chestBoostDb: 3.5,
      jitterAmt: 0.016,
      rng,
    });
    mixInto(out, woof, 0.010, 0.95);
    addNoiseGrain(out, 0.008, 0.09, { type: 'pink', filter: 'bp', fStart: 620, fEnd: 320, q: 1.5, lpCap: 1500, atk: 0.006, amp: 0.28, rng });
    return masterClip(out, { hpHz: 55, lpHz: 1950, targetPeak: 0.78, fadeInMs: 5, fadeOutMs: 42, roomWet: 0.12 });
  },

  villager_hmm: (rng) => {
    const dur = 0.46;
    const out = new Float64Array(Math.round(dur * SR));
    // Warm, mellow, charming nasal villager "hmmm"
    const hmm = synthOrganicVocal(0.40, {
      f0Fn: (u) => 154 + 26 * Math.sin(Math.PI * Math.pow(u, 0.85)) + 6 * u,
      ampFn: (u) => Math.min(1, u / 0.14) * Math.pow(1 - u, 0.95),
      formants: [
        { f: 310, fEnd: 335, q: 4.0, gain: 1.0 },
        { f: 960, fEnd: 1040, q: 4.5, gain: 0.54 },
        { f: 1420, fEnd: 1380, q: 4.5, gain: 0.18 },
      ],
      breathAmount: 0.22,
      lpWarmth: 1650,
      chestBoostHz: 230,
      chestBoostDb: 2.8,
      jitterAmt: 0.008,
      rng,
    });
    mixInto(out, hmm, 0.015, 0.96);
    return masterClip(out, { hpHz: 55, lpHz: 1850, targetPeak: 0.74, fadeInMs: 10, fadeOutMs: 48, roomWet: 0.10 });
  },

  villager_trade: (rng) => {
    const dur = 0.54;
    const out = new Float64Array(Math.round(dur * SR));
    // Happy ascending villager "hrm-hmm!" + warm emerald chime
    const happy = synthOrganicVocal(0.32, {
      f0Fn: (u) => 158 + 56 * Math.pow(u, 0.75),
      ampFn: (u) => Math.min(1, u / 0.12) * Math.pow(1 - u, 1.0),
      formants: [
        { f: 340, fEnd: 410, q: 3.8, gain: 1.0 },
        { f: 1020, fEnd: 1180, q: 4.2, gain: 0.52 },
      ],
      breathAmount: 0.20,
      lpWarmth: 1750,
      chestBoostHz: 240,
      chestBoostDb: 2.2,
      jitterAmt: 0.008,
      rng,
    });
    mixInto(out, happy, 0.012, 0.85);
    addCelestaNote(out, 0.14, 1046.50, 0.34, 0.34, 0.20);
    addCelestaNote(out, 0.22, 1318.51, 0.30, 0.30, 0.18);
    return masterClip(out, { hpHz: 55, lpHz: 4800, targetPeak: 0.76, fadeInMs: 8, fadeOutMs: 55, roomWet: 0.12 });
  },

  zombie_groan: (rng) => {
    const dur = 0.96;
    const out = new Float64Array(Math.round(dur * SR));
    // Low dark breathy throaty zombie groan (heavily smoothed chest formants, zero robotic buzz)
    const groan = synthOrganicVocal(0.88, {
      f0Fn: (u) => (94 + 12 * Math.sin(Math.PI * u) - 24 * u) * (1 + 0.018 * Math.sin(u * 34)),
      ampFn: (u) => Math.min(1, u / 0.18) * Math.pow(1 - u, 0.88),
      formants: [
        { f: 270, fEnd: 215, q: 3.2, gain: 1.0 },
        { f: 620, fEnd: 480, q: 3.6, gain: 0.52 },
        { f: 980, fEnd: 760, q: 4.0, gain: 0.18 },
      ],
      breathAmount: 0.44,
      lpWarmth: 1280,
      chestBoostHz: 150,
      chestBoostDb: 4.0,
      jitterAmt: 0.018,
      rng,
    });
    mixInto(out, groan, 0.02, 0.95);
    return masterClip(out, { hpHz: 38, lpHz: 1450, targetPeak: 0.76, targetRms: 0.15, fadeInMs: 16, fadeOutMs: 90, roomWet: 0.14 });
  },

  skeleton_rattle: (rng) => {
    const dur = 0.42;
    const out = new Float64Array(Math.round(dur * SR));
    // Authentic dry rattling hollow bone/wood clatter (6 staggered woody bone taps!)
    const taps = [0.006, 0.052, 0.106, 0.172, 0.236, 0.304];
    for (let i = 0; i < taps.length; i++) {
      const t = taps[i] + rng.range(-0.006, 0.006);
      const base = rng.range(640, 980);
      const amp = rng.range(0.28, 0.44) * (1 - i * 0.08);
      addModalImpact(out, Math.max(0.003, t), [
        { f: base, fEnd: base * 0.92, amp, dec: 0.016, atk: 0.0016 },
        { f: base * 1.72, amp: amp * 0.62, dec: 0.011, atk: 0.0014 },
        { f: base * 2.58, amp: amp * 0.28, dec: 0.007, atk: 0.0012 },
      ], amp * 0.5, base * 1.8, rng);
    }
    return masterClip(out, { hpHz: 140, lpHz: 3800, targetPeak: 0.78, fadeInMs: 2.5, fadeOutMs: 36, roomWet: 0.12 });
  },

  enderman_warp: (rng) => {
    const dur = 0.78;
    const n = Math.round(dur * SR);
    const out = new Float64Array(n);
    // Atmospheric low airy whoosh / reverse-shimmer teleport (zero painful screeches!)
    addNoiseGrain(out, 0.015, 0.66, { type: 'pink', filter: 'bp', fStart: 240, fEnd: 1350, q: 1.9, lpCap: 2600, atk: 0.16, amp: 0.48, rng });
    addNoiseGrain(out, 0.24, 0.48, { type: 'pink', filter: 'bp', fStart: 1200, fEnd: 260, q: 1.8, lpCap: 2200, atk: 0.04, amp: 0.38, rng });
    // Dark mysterious resonant warp hum
    let ph1 = 0, ph2 = 0;
    for (let i = 0; i < n; i++) {
      const u = i / (n - 1);
      const f = 108 + 72 * Math.sin(Math.PI * Math.pow(u, 0.7));
      ph1 += (TWO_PI * f) / SR;
      ph2 += (TWO_PI * f * 1.502) / SR;
      const env = Math.sin(Math.PI * Math.pow(u, 0.75)) * 0.34;
      out[i] += (Math.sin(ph1) + 0.42 * Math.sin(ph2)) * env;
    }
    // Delicate phase shimmer tail
    addCelestaNote(out, 0.18, 987.77, 0.50, 0.12, 0.18);
    addCelestaNote(out, 0.28, 1318.51, 0.42, 0.10, 0.16);
    return masterClip(out, { hpHz: 40, lpHz: 3200, targetPeak: 0.76, fadeInMs: 14, fadeOutMs: 75, roomWet: 0.18 });
  },

  wither_spawn: (rng) => {
    const dur = 2.05;
    const n = Math.round(dur * SR);
    const out = new Float64Array(n);
    // Deep subterranean shockwave + dark warm brassy chord awakening
    addMembraneThump(out, 0.015, 76, 26, 1.35, 0.85, 0.025);
    addNoiseGrain(out, 0.02, 1.85, { type: 'brown', filter: 'lp', fStart: 520, fEnd: 88, q: 0.85, atk: 0.08, amp: 0.78, rng });
    const chord = [73.42, 110.0, 146.83, 155.56];
    for (let k = 0; k < chord.length; k++) {
      const v = synthOrganicVocal(1.75, {
        f0Fn: (u) => chord[k] * (0.96 + 0.04 * Math.min(1, u * 3)),
        ampFn: (u) => Math.min(1, u / 0.14) * Math.pow(1 - u, 1.05),
        formants: [
          { f: 220 + k * 70, fEnd: 460 + k * 90, q: 2.8, gain: 0.85 },
          { f: 640 + k * 80, fEnd: 420 + k * 60, q: 3.2, gain: 0.35 },
        ],
        breathAmount: 0.24,
        lpWarmth: 1200,
        chestBoostHz: 110,
        chestBoostDb: 3.0,
        jitterAmt: 0.008,
        rng,
      });
      mixInto(out, v, 0.06 + k * 0.045, 0.36);
    }
    return masterClip(out, { hpHz: 24, lpHz: 2400, targetPeak: 0.86, targetRms: 0.21, fadeInMs: 18, fadeOutMs: 180, roomWet: 0.20 });
  },

  warden_heartbeat: (rng) => {
    const dur = 0.66;
    const out = new Float64Array(Math.round(dur * SR));
    // Deep cinematic sub-bass lub-dub heartbeat (45-65 Hz) + dark cavern breath
    addMembraneThump(out, 0.022, 64, 34, 0.19, 0.92, 0.012);
    addMembraneThump(out, 0.235, 56, 30, 0.23, 0.74, 0.014);
    addNoiseGrain(out, 0.018, 0.16, { type: 'brown', filter: 'lp', fStart: 160, q: 0.8, atk: 0.015, amp: 0.32, rng });
    addNoiseGrain(out, 0.230, 0.20, { type: 'brown', filter: 'lp', fStart: 140, q: 0.8, atk: 0.018, amp: 0.26, rng });
    return masterClip(out, { hpHz: 22, lpHz: 480, targetPeak: 0.84, targetRms: 0.18, fadeInMs: 10, fadeOutMs: 70, roomWet: 0.10 });
  },

  warden_roar: (rng) => {
    const dur = 1.75;
    const out = new Float64Array(Math.round(dur * SR));
    // Terrifying dark Deep Dark beast roar: sub-bass + deep breathy chest growl
    addMembraneThump(out, 0.02, 58, 28, 1.35, 0.78, 0.05);
    const roar = synthOrganicVocal(1.62, {
      f0Fn: (u) => (68 - 26 * Math.pow(u, 0.9)) * (1 + 0.022 * Math.sin(u * 48)),
      ampFn: (u) => Math.min(1, u / 0.12) * Math.pow(1 - u, 0.9),
      formants: [
        { f: 205, fEnd: 145, q: 3.0, gain: 1.0 },
        { f: 480, fEnd: 320, q: 3.4, gain: 0.65 },
        { f: 860, fEnd: 560, q: 3.8, gain: 0.28 },
      ],
      breathAmount: 0.48,
      lpWarmth: 1350,
      chestBoostHz: 115,
      chestBoostDb: 4.5,
      jitterAmt: 0.024,
      rng,
    });
    mixInto(out, roar, 0.03, 0.95);
    addNoiseGrain(out, 0.03, 1.55, { type: 'brown', filter: 'lp', fStart: 440, fEnd: 110, q: 0.9, atk: 0.07, amp: 0.62, rng });
    return masterClip(out, { hpHz: 24, lpHz: 1800, targetPeak: 0.86, targetRms: 0.22, fadeInMs: 16, fadeOutMs: 160, roomWet: 0.22 });
  },

  warden_sonic_boom: (rng) => {
    const dur = 1.55;
    const out = new Float64Array(Math.round(dur * SR));
    // Brief eerie resonant charge -> massive sub-bass sonic shockwave
    addCelestaNote(out, 0.008, 392.0, 0.16, 0.22, 0.20);
    addNoiseGrain(out, 0.008, 0.13, { type: 'pink', filter: 'bp', fStart: 320, fEnd: 1420, q: 2.8, lpCap: 2600, atk: 0.03, amp: 0.34, rng });
    // Boom at t=0.125s
    addMembraneThump(out, 0.125, 138, 26, 0.95, 0.94, 0.005);
    addNoiseGrain(out, 0.125, 1.25, { type: 'brown', filter: 'lp', fStart: 1200, fEnd: 95, q: 0.85, atk: 0.006, amp: 0.86, rng });
    addNoiseGrain(out, 0.128, 1.05, { type: 'pink', filter: 'bp', fStart: 1350, fEnd: 210, q: 2.4, lpCap: 2800, atk: 0.008, amp: 0.56, rng });
    return masterClip(out, { hpHz: 24, lpHz: 3000, targetPeak: 0.88, targetRms: 0.20, fadeInMs: 8, fadeOutMs: 140, roomWet: 0.18 });
  },

  iron_golem_hit: (rng) => {
    const dur = 0.46;
    const out = new Float64Array(Math.round(dur * SR));
    // Heavy forged iron impact + damped metal ring
    addMembraneThump(out, 0.004, 118, 46, 0.22, 0.78, 0.0025);
    const f0 = 415;
    addModalImpact(out, 0.004, [
      { f: f0, amp: 0.34, dec: 0.14, atk: 0.002 },
      { f: f0 * 2.756, amp: 0.16, dec: 0.075, atk: 0.002 },
      { f: f0 * 5.404, amp: 0.06, dec: 0.035, atk: 0.0018 },
    ], 0.42, 1350, rng);
    addNoiseGrain(out, 0.005, 0.16, { type: 'brown', filter: 'bp', fStart: 580, fEnd: 210, q: 1.4, lpCap: 1900, atk: 0.003, amp: 0.36, rng });
    return masterClip(out, { hpHz: 32, lpHz: 3400, targetPeak: 0.84, fadeInMs: 2.5, fadeOutMs: 55, roomWet: 0.12 });
  },

  // --- 5. WEATHER & AMBIENCE ---
  thunder: (rng) => {
    const dur = 2.65;
    const out = new Float64Array(Math.round(dur * SR));
    // Natural rolling distant thunder: soft sky crack + multi-wave low-passed brown rumble
    addNoiseGrain(out, 0.02, 0.38, { type: 'pink', filter: 'bp', fStart: 620, fEnd: 160, q: 0.9, lpCap: 1400, atk: 0.018, amp: 0.56, rng });
    addMembraneThump(out, 0.03, 62, 26, 0.95, 0.62, 0.035);
    addNoiseGrain(out, 0.04, 2.45, { type: 'brown', filter: 'lp', fStart: 310, fEnd: 65, q: 0.8, atk: 0.06, amp: 0.88, rng });
    // Rolling secondary echo swells
    addNoiseGrain(out, 0.52, 1.45, { type: 'brown', filter: 'lp', fStart: 240, fEnd: 70, q: 0.85, atk: 0.22, amp: 0.58, rng });
    addNoiseGrain(out, 1.15, 1.30, { type: 'brown', filter: 'lp', fStart: 190, fEnd: 58, q: 0.85, atk: 0.28, amp: 0.44, rng });
    return masterClip(out, { hpHz: 24, lpHz: 1500, targetPeak: 0.84, targetRms: 0.20, fadeInMs: 25, fadeOutMs: 260, roomWet: 0.16 });
  },

  rain_loop: (rng) => {
    // True seamless 3.20s rain patter loop via circular crossfade
    const dur = 3.20;
    const xfade = 0.55;
    const totalDur = dur + xfade;
    const nTotal = Math.round(totalDur * SR);
    const nLoop = Math.round(dur * SR);
    const nXf = Math.round(xfade * SR);

    // Warm soothing steady rain bed (pink noise shaped 220..2300 Hz, gentle LP rolloff)
    let bed = makePinkNoise(nTotal, rng);
    bed = applyBiquad(bed, 'hp', 210, 0.707);
    bed = applyBiquad(bed, 'lp', 2250, 0.707);
    bed = applyBiquad(bed, 'peak', 920, 0.9, -2.5);

    const work = new Float64Array(nTotal);
    for (let i = 0; i < nTotal; i++) work[i] = bed[i] * 0.68;

    // 88 gentle soft organic raindrop patters scattered naturally
    for (let i = 0; i < 88; i++) {
      const t = rng.range(0.02, totalDur - 0.05);
      addNoiseGrain(work, t, rng.range(0.012, 0.026), {
        type: 'pink', filter: 'bp', fStart: rng.range(780, 1950), q: 2.2, lpCap: 2500, atk: 0.002, amp: rng.range(0.09, 0.20), rng,
      });
    }

    // Equal-power circular overlap-add crossfade for 100% seamless loop
    const loopBuf = new Float64Array(nLoop);
    for (let i = 0; i < nLoop; i++) {
      if (i < nXf) {
        const u = i / nXf;
        const wIn = Math.sin(u * Math.PI * 0.5);
        const wOut = Math.cos(u * Math.PI * 0.5);
        loopBuf[i] = work[i] * wIn + work[nLoop + i] * wOut;
      } else {
        loopBuf[i] = work[i];
      }
    }
    return masterClip(loopBuf, { hpHz: 140, lpHz: 2600, targetPeak: 0.52, targetRms: 0.10, loop: true });
  },
};

// ===========================================================================
// Material Variation Builders (Grass, Stone, Wood, Sand, Gravel, Snow)
// ===========================================================================
function makeGrass(rng, variant) {
  const dur = 0.24;
  const out = new Float64Array(Math.round(dur * SR));
  const pitches = [0.94, 1.02, 1.10];
  const pm = pitches[variant % 3];
  // Warm earthy low-mid thud (75-185 Hz damped membrane)
  addMembraneThump(out, 0.004, 165 * pm, 68 * pm, 0.090, 0.38, 0.0035);
  // 8 staggered soft dry organic soil/leaf micro-grains (zero white-noise hiss!)
  const grains = 7 + variant;
  for (let i = 0; i < grains; i++) {
    const t = 0.006 + i * rng.range(0.011, 0.022);
    const fc = rng.range(460, 1380) * pm;
    addNoiseGrain(out, t, rng.range(0.028, 0.056), {
      type: i % 3 === 0 ? 'brown' : 'pink',
      filter: 'bp',
      fStart: fc,
      fEnd: fc * 0.68,
      q: rng.range(1.2, 1.9),
      lpCap: 2500,
      atk: 0.0035,
      amp: rng.range(0.20, 0.36) * (1 - i / (grains + 3)),
      rng,
    });
  }
  return masterClip(out, { hpHz: 42, lpHz: 2800, targetPeak: 0.72, fadeInMs: 3.5, fadeOutMs: 32, roomWet: 0.08 });
}

function makeStone(rng, variant) {
  const dur = 0.24;
  const out = new Float64Array(Math.round(dur * SR));
  const pitches = [0.92, 1.00, 1.09];
  const pm = pitches[variant % 3];
  // Weighty low granite body (110-210 Hz)
  addMembraneThump(out, 0.003, 195 * pm, 92 * pm, 0.072, 0.56, 0.002);
  // Crisp damped rock clack modes (650 - 2050 Hz)
  addModalImpact(out, 0.003, [
    { f: 740 * pm, fEnd: 660 * pm, amp: 0.34, dec: 0.018, atk: 0.0016 },
    { f: 1290 * pm, fEnd: 1120 * pm, amp: 0.26, dec: 0.013, atk: 0.0015 },
    { f: 1920 * pm, amp: 0.14, dec: 0.009, atk: 0.0014 },
  ], 0.42, 1550 * pm, rng);
  // Subtle multi-pebble scatter tail (4 tiny warm stone ticks)
  for (let i = 0; i < 4; i++) {
    const t = 0.036 + i * rng.range(0.022, 0.036);
    const f = rng.range(880, 1850) * pm;
    addModalImpact(out, t, [
      { f, amp: rng.range(0.09, 0.16) * (1 - i * 0.16), dec: 0.009, atk: 0.0014 },
    ], 0.08, f, rng);
  }
  return masterClip(out, { hpHz: 48, lpHz: 3800, targetPeak: 0.76, fadeInMs: 2.2, fadeOutMs: 30, roomWet: 0.10 });
}

function makeWood(rng, variant) {
  const dur = 0.22;
  const out = new Float64Array(Math.round(dur * SR));
  const fundamentals = [164, 180, 196];
  const f0 = fundamentals[variant % 3];
  // Authentic hollow Minecraft wood "thock" — 3 damped woody resonance modes + soft mallet tap
  addMembraneThump(out, 0.003, f0 * 1.12, f0 * 0.84, 0.068, 0.44, 0.0022);
  addModalImpact(out, 0.003, [
    { f: f0, fEnd: f0 * 0.94, amp: 0.54, dec: 0.038, atk: 0.002 },
    { f: f0 * 1.93, fEnd: f0 * 1.84, amp: 0.34, dec: 0.028, atk: 0.0018 },
    { f: f0 * 3.42, amp: 0.16, dec: 0.016, atk: 0.0016 },
    { f: f0 * 5.65, amp: 0.06, dec: 0.009, atk: 0.0014 },
  ], 0.34, 960, rng);
  return masterClip(out, { hpHz: 45, lpHz: 2600, targetPeak: 0.76, fadeInMs: 2.5, fadeOutMs: 28, roomWet: 0.09 });
}

function makeSand(rng, variant) {
  const dur = 0.24;
  const out = new Float64Array(Math.round(dur * SR));
  const pm = variant === 0 ? 0.95 : 1.06;
  // Soft cushioned low sand step body
  addMembraneThump(out, 0.005, 132 * pm, 68 * pm, 0.065, 0.16, 0.004);
  // 14 staggered warm fine micro-grain sand shifts (NEVER flat TV static!)
  for (let i = 0; i < 14; i++) {
    const t = 0.005 + i * rng.range(0.007, 0.013);
    const fc = rng.range(1050, 2350) * pm;
    addNoiseGrain(out, t, rng.range(0.016, 0.034), {
      type: 'pink',
      filter: 'bp',
      fStart: fc,
      fEnd: fc * 0.78,
      q: rng.range(1.6, 2.6),
      lpCap: 3300,
      atk: 0.0025,
      amp: rng.range(0.18, 0.34) * (1 - i / 18),
      rng,
    });
  }
  return masterClip(out, { hpHz: 60, lpHz: 3400, targetPeak: 0.70, fadeInMs: 4, fadeOutMs: 32, roomWet: 0.06 });
}

function makeGravel(rng, variant) {
  const dur = 0.28;
  const out = new Float64Array(Math.round(dur * SR));
  const pm = variant === 0 ? 0.94 : 1.07;
  // Chunkier low-mid gravel body
  addMembraneThump(out, 0.005, 158 * pm, 74 * pm, 0.075, 0.24, 0.003);
  // 11 cascading chunky pebble knocks + coarse grit bursts
  for (let i = 0; i < 11; i++) {
    const t = 0.005 + i * rng.range(0.011, 0.020);
    const fc = rng.range(520, 1680) * pm;
    const amp = rng.range(0.22, 0.38) * (1 - i / 15);
    addNoiseGrain(out, t, rng.range(0.016, 0.032), {
      type: 'pink', filter: 'bp', fStart: fc, fEnd: fc * 0.72, q: 2.0, lpCap: 3000, atk: 0.002, amp, rng,
    });
    if (i % 2 === 0) {
      addModalImpact(out, t, [
        { f: fc * 1.15, amp: amp * 0.32, dec: 0.010, atk: 0.0014 },
      ]);
    }
  }
  return masterClip(out, { hpHz: 50, lpHz: 3200, targetPeak: 0.74, fadeInMs: 3.5, fadeOutMs: 34, roomWet: 0.08 });
}

function makeSnow(rng, variant) {
  const dur = 0.23;
  const out = new Float64Array(Math.round(dur * SR));
  const pm = variant === 0 ? 0.96 : 1.05;
  // Soft muffled pillowy snow/wool crunch (strictly warm below 1.65 kHz!)
  addMembraneThump(out, 0.006, 112 * pm, 54 * pm, 0.085, 0.24, 0.006);
  for (let i = 0; i < 9; i++) {
    const t = 0.007 + i * rng.range(0.010, 0.018);
    const fc = rng.range(480, 1280) * pm;
    addNoiseGrain(out, t, rng.range(0.024, 0.048), {
      type: 'pink', filter: 'bp', fStart: fc, fEnd: fc * 0.76, q: 1.5, lpCap: 1620, atk: 0.005, amp: rng.range(0.20, 0.34) * (1 - i / 13), rng,
    });
  }
  return masterClip(out, { hpHz: 40, lpHz: 1680, targetPeak: 0.66, fadeInMs: 5, fadeOutMs: 36, roomWet: 0.05 });
}

// ===========================================================================
// Catalog Metadata (preserves exact 66-clip v4 manifest structure)
// ===========================================================================
const CATALOG = [
  // material (22)
  ['grass_1', 'material', 'grass', false],
  ['grass_2', 'material', 'grass', false],
  ['grass_3', 'material', 'grass', false],
  ['stone_1', 'material', 'stone', false],
  ['stone_2', 'material', 'stone', false],
  ['stone_3', 'material', 'stone', false],
  ['wood_1', 'material', 'wood', false],
  ['wood_2', 'material', 'wood', false],
  ['wood_3', 'material', 'wood', false],
  ['sand_1', 'material', 'sand', false],
  ['sand_2', 'material', 'sand', false],
  ['gravel_1', 'material', 'gravel', false],
  ['gravel_2', 'material', 'gravel', false],
  ['snow_1', 'material', 'snow', false],
  ['snow_2', 'material', 'snow', false],
  ['glass_break', 'material', 'glass_break', false],
  ['amethyst_chime', 'material', 'amethyst_chime', false],
  ['sculk_step', 'material', 'sculk_step', false],
  ['sculk_sensor', 'material', 'sculk_sensor', false],
  ['sculk_shriek', 'material', 'sculk_shriek', false],
  ['water_splash', 'material', 'water_splash', false],
  ['swim', 'material', 'swim', false],
  // combat (11)
  ['swing', 'combat', 'swing', false],
  ['hit_flesh', 'combat', 'hit_flesh', false],
  ['hit_crit', 'combat', 'hit_crit', false],
  ['shield_block', 'combat', 'shield_block', false],
  ['bow_shoot', 'combat', 'bow_shoot', false],
  ['arrow_hit', 'combat', 'arrow_hit', false],
  ['hurt', 'combat', 'hurt', false],
  ['explode', 'combat', 'explode', false],
  ['creeper_fuse', 'combat', 'creeper_fuse', false],
  ['firework_launch', 'combat', 'firework_launch', false],
  ['firework_blast', 'combat', 'firework_blast', false],
  // item_ui (16)
  ['eat', 'item_ui', 'eat', false],
  ['drink', 'item_ui', 'drink', false],
  ['burp', 'item_ui', 'burp', false],
  ['pickup', 'item_ui', 'pickup', false],
  ['xp_orb', 'item_ui', 'xp_orb', false],
  ['level_up', 'item_ui', 'level_up', false],
  ['ui_click', 'item_ui', 'ui_click', false],
  ['chest_open', 'item_ui', 'chest_open', false],
  ['chest_close', 'item_ui', 'chest_close', false],
  ['door_open', 'item_ui', 'door_open', false],
  ['anvil_use', 'item_ui', 'anvil_use', false],
  ['brew_bubble', 'item_ui', 'brew_bubble', false],
  ['bell_ring', 'item_ui', 'bell_ring', false],
  ['elytra_whoosh', 'item_ui', 'elytra_whoosh', false],
  ['portal_travel', 'item_ui', 'portal_travel', false],
  ['totem_or_advancement', 'item_ui', 'totem_or_advancement', false],
  // mob (15)
  ['pig_idle', 'mob', 'pig_idle', false],
  ['cow_idle', 'mob', 'cow_idle', false],
  ['sheep_idle', 'mob', 'sheep_idle', false],
  ['chicken_idle', 'mob', 'chicken_idle', false],
  ['wolf_bark', 'mob', 'wolf_bark', false],
  ['villager_hmm', 'mob', 'villager_hmm', false],
  ['villager_trade', 'mob', 'villager_trade', false],
  ['zombie_groan', 'mob', 'zombie_groan', false],
  ['skeleton_rattle', 'mob', 'skeleton_rattle', false],
  ['enderman_warp', 'mob', 'enderman_warp', false],
  ['wither_spawn', 'mob', 'wither_spawn', false],
  ['warden_heartbeat', 'mob', 'warden_heartbeat', false],
  ['warden_roar', 'mob', 'warden_roar', false],
  ['warden_sonic_boom', 'mob', 'warden_sonic_boom', false],
  ['iron_golem_hit', 'mob', 'iron_golem_hit', false],
  // ambient (2)
  ['thunder', 'ambient', 'thunder', false],
  ['rain_loop', 'ambient', 'rain_loop', true],
];

// ===========================================================================
// 16-bit PCM WAV Writer + ffmpeg High-Quality MP3 Encoder
// ===========================================================================
function encodeWav16(samples) {
  const n = samples.length;
  const buf = Buffer.alloc(44 + n * 2);
  buf.write('RIFF', 0);
  buf.writeUInt32LE(36 + n * 2, 4);
  buf.write('WAVE', 8);
  buf.write('fmt ', 12);
  buf.writeUInt32LE(16, 16);
  buf.writeUInt16LE(1, 20);       // PCM
  buf.writeUInt16LE(1, 22);       // mono
  buf.writeUInt32LE(SR, 24);
  buf.writeUInt32LE(SR * 2, 28);  // byte rate
  buf.writeUInt16LE(2, 32);       // block align
  buf.writeUInt16LE(16, 34);      // bits per sample
  buf.write('data', 36);
  buf.writeUInt32LE(n * 2, 40);
  for (let i = 0; i < n; i++) {
    const s = clamp(samples[i], -1, 1);
    buf.writeInt16LE(Math.round(s * 32767), 44 + i * 2);
  }
  return buf;
}

function encodeMp3ViaFfmpeg(wavBuf, outPath, durationSec) {
  const tmpWav = path.join(os.tmpdir(), `openvoxel-sfx-${process.pid}-${path.basename(outPath)}.wav`);
  fs.writeFileSync(tmpWav, wavBuf);
  try {
    // 96k mono for short clips (<1.1s), 64k mono for longer atmospheric/boss clips -> crisp quality + <600 KB total
    const bitrate = durationSec >= 1.1 ? '64k' : '96k';
    execFileSync('ffmpeg', [
      '-v', 'error',
      '-y',
      '-i', tmpWav,
      '-ac', '1',
      '-ar', String(SR),
      '-c:a', 'libmp3lame',
      '-b:a', bitrate,
      '-write_xing', '1',
      outPath,
    ], { stdio: ['ignore', 'pipe', 'pipe'] });
  } finally {
    try { fs.unlinkSync(tmpWav); } catch (_) {}
  }
}

function main() {
  fs.mkdirSync(SFX_DIR, { recursive: true });

  const categories = { material: [], combat: [], item_ui: [], mob: [], ambient: [] };
  const groups = {};
  const clips = {};
  let totalBytes = 0;

  for (const [name, cat, grp, isLoop] of CATALOG) {
    const recipe = RECIPES[name];
    if (!recipe) throw new Error(`Missing recipe for clip: ${name}`);

    const rng = createRng(`openvoxel-v5-sfx:${name}`);
    const samples = recipe(rng);
    const dur = Number((samples.length / SR).toFixed(3));
    const wavBuf = encodeWav16(samples);
    const file = `${name}.mp3`;
    const outPath = path.join(SFX_DIR, file);
    encodeMp3ViaFfmpeg(wavBuf, outPath, dur);

    const bytes = fs.statSync(outPath).size;
    totalBytes += bytes;

    categories[cat].push(name);
    if (!groups[grp]) groups[grp] = [];
    groups[grp].push(name);
    clips[name] = {
      file,
      category: cat,
      group: grp,
      duration: dur,
      bytes,
      loop: isLoop,
    };
  }

  const manifest = {
    version: 4,
    format: 'mp3',
    sampleRate: SR,
    channels: 1,
    basePath: 'assets/sfx/',
    totalFiles: CATALOG.length,
    totalBytes,
    categories,
    groups,
    clips,
  };

  fs.writeFileSync(MANIFEST_PATH, JSON.stringify(manifest, null, 2) + '\n', 'utf8');
  console.log(`Generated ${CATALOG.length} studio-mastered SFX clips in ${SFX_DIR}`);
  console.log(`Total size: ${(totalBytes / 1024).toFixed(1)} KB (${totalBytes} bytes)`);
}

main();
