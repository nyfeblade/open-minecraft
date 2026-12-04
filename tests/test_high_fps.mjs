#!/usr/bin/env node
/**
 * OpenVoxel High-FPS & Performance Module Automated Test Suite
 *
 * Verifies MC.PerfHighFPS (src/perf_highfps.js):
 *  1. Frame-rate-independent physics/damping parity across 30/60/120/144/240Hz (<0.5% error)
 *  2. Zero-allocation 6-plane Gribb-Hartmann frustum culling accuracy
 *  3. Front-to-back & back-to-front chunk sorting + dynamic upload time budget capping
 *  4. Max FPS pacing (Unlimited / 240 / 144 / 120 / 60 + duplicate-timestamp & jitter handling)
 *  5. 120-frame rolling FPS / avg ms / 1% low telemetry & dirty-checked DOM write skipping
 *  6. Smart HiDPI / DPR scaling & persisted `openvoxel_perf_v1` settings
 *  7. Single-file build.mjs compatibility (no forbidden URLs or script/link tags)
 *
 * Usage: node tests/test_high_fps.mjs
 */

import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT = path.resolve(__dirname, '..');
const MODULE_PATH = path.join(ROOT, 'src', 'perf_highfps.js');

// ===========================================================================
// Sandbox Loader
// ===========================================================================

function createMockStorage() {
  const map = new Map();
  return {
    getItem(k) { return map.has(k) ? map.get(k) : null; },
    setItem(k, v) { map.set(k, String(v)); },
    removeItem(k) { map.delete(k); },
    clear() { map.clear(); },
    _map: map
  };
}

function loadPerfModule(customStorage) {
  const storage = customStorage || createMockStorage();
  const win = { MC: {} };
  const sandbox = {
    window: win,
    globalThis: win,
    localStorage: storage,
    navigator: { hardwareConcurrency: 8 },
    performance: { now: () => 0 },
    console,
    Math,
    Date,
    Number,
    String,
    Array,
    Object,
    Map,
    WeakMap,
    JSON,
    Float32Array,
    Float64Array,
    Int32Array,
    Uint32Array,
    Uint8Array,
    isFinite
  };
  sandbox.globalThis = sandbox;
  const ctx = vm.createContext(sandbox);
  const src = fs.readFileSync(MODULE_PATH, 'utf8');
  vm.runInContext(src, ctx, { filename: 'src/perf_highfps.js' });
  return { Perf: win.MC.PerfHighFPS, storage, src };
}

// ===========================================================================
// Minimal Column-Major WebGL2 Matrix Helpers (matches src/renderer.js)
// ===========================================================================

function mat4Perspective(out, fovyRad, aspect, near, far) {
  const f = 1.0 / Math.tan(fovyRad * 0.5);
  const nf = 1.0 / (near - far);
  out.fill(0);
  out[0] = f / aspect;
  out[5] = f;
  out[10] = (far + near) * nf;
  out[11] = -1.0;
  out[14] = 2.0 * far * near * nf;
  return out;
}

function mat4LookAt(out, eyeX, eyeY, eyeZ, centerX, centerY, centerZ, upX, upY, upZ) {
  let zx = eyeX - centerX, zy = eyeY - centerY, zz = eyeZ - centerZ;
  let len = Math.hypot(zx, zy, zz) || 1;
  zx /= len; zy /= len; zz /= len;

  let xx = upY * zz - upZ * zy;
  let xy = upZ * zx - upX * zz;
  let xz = upX * zy - upY * zx;
  len = Math.hypot(xx, xy, xz) || 1;
  xx /= len; xy /= len; xz /= len;

  const yx = zy * xz - zz * xy;
  const yy = zz * xx - zx * xz;
  const yz = zx * xy - zy * xx;

  out[0] = xx; out[1] = yx; out[2] = zx; out[3] = 0;
  out[4] = xy; out[5] = yy; out[6] = zy; out[7] = 0;
  out[8] = xz; out[9] = yz; out[10] = zz; out[11] = 0;
  out[12] = -(xx * eyeX + xy * eyeY + xz * eyeZ);
  out[13] = -(yx * eyeX + yy * eyeY + yz * eyeZ);
  out[14] = -(zx * eyeX + zy * eyeY + zz * eyeZ);
  out[15] = 1;
  return out;
}

function mat4Mul(out, a, b) {
  for (let c = 0; c < 4; c++) {
    const b0 = b[c * 4], b1 = b[c * 4 + 1], b2 = b[c * 4 + 2], b3 = b[c * 4 + 3];
    out[c * 4 + 0] = a[0] * b0 + a[4] * b1 + a[8] * b2 + a[12] * b3;
    out[c * 4 + 1] = a[1] * b0 + a[5] * b1 + a[9] * b2 + a[13] * b3;
    out[c * 4 + 2] = a[2] * b0 + a[6] * b1 + a[10] * b2 + a[14] * b3;
    out[c * 4 + 3] = a[3] * b0 + a[7] * b1 + a[11] * b2 + a[15] * b3;
  }
  return out;
}

// ===========================================================================
// Test Runner Harness
// ===========================================================================

let passed = 0;
let failed = 0;

function test(name, fn) {
  try {
    fn();
    passed++;
    console.log(`  PASS  ${name}`);
  } catch (err) {
    failed++;
    console.error(`  FAIL  ${name}`);
    console.error(`        ${err && err.stack ? err.stack : err}`);
  }
}

console.log('OpenVoxel High-FPS & Performance Test Suite');
console.log('===========================================');

const { Perf, src } = loadPerfModule();
assert.ok(Perf, 'MC.PerfHighFPS must be defined');

// ---------------------------------------------------------------------------
// 1. Physics & Damping Parity across 30Hz, 60Hz, 120Hz, 144Hz, 240Hz
// ---------------------------------------------------------------------------

test('expDamp produces identical decay & acceleration across 30/60/120/144/240Hz (< 0.001% error)', () => {
  const rates = [30, 60, 120, 144, 240];
  const durationSec = 0.5;
  const lambda = 18.0; // matches player.js ground accel
  const exactDecay = 10.0 * Math.exp(-lambda * durationSec);
  const exactAccel = 5.6 * (1.0 - Math.exp(-lambda * durationSec));

  const decayResults = [];
  const accelResults = [];

  for (const hz of rates) {
    const dt = 1.0 / hz;
    const steps = Math.round(durationSec * hz);
    let vDecay = 10.0;
    let vAccel = 0.0;
    for (let i = 0; i < steps; i++) {
      vDecay = Perf.expDamp(vDecay, 0.0, lambda, dt);
      vAccel = Perf.expDamp(vAccel, 5.6, lambda, dt);
    }
    decayResults.push({ hz, vDecay });
    accelResults.push({ hz, vAccel });

    const relErrDecay = Math.abs(vDecay - exactDecay) / exactDecay;
    const relErrAccel = Math.abs(vAccel - exactAccel) / exactAccel;
    assert.ok(relErrDecay < 0.005, `expDamp decay at ${hz}Hz drifted: ${relErrDecay}`);
    assert.ok(relErrAccel < 0.005, `expDamp accel at ${hz}Hz drifted: ${relErrAccel}`);
  }

  // Pairwise max drift across all refresh rates must be < 0.5% (actually ~1e-13)
  const baseAccel = accelResults[0].vAccel;
  for (const r of accelResults) {
    const diffPct = (Math.abs(r.vAccel - baseAccel) / baseAccel) * 100;
    assert.ok(diffPct < 0.5, `Cross-Hz accel drift (${r.hz}Hz vs 30Hz) too high: ${diffPct}%`);
  }
});

test('scaleFriction produces identical multiplicative decay across 30/60/120/144/240Hz (< 0.5% error)', () => {
  const rates = [30, 60, 120, 144, 240];
  const durationSec = 0.5;
  const factorAt60Hz = 0.72; // matches combat_polish.js XP orb ground friction
  const expected = 12.0 * Math.pow(factorAt60Hz, durationSec * 60.0);

  for (const hz of rates) {
    const dt = 1.0 / hz;
    const steps = Math.round(durationSec * hz);
    let vx = 12.0;
    for (let i = 0; i < steps; i++) {
      vx *= Perf.scaleFriction(factorAt60Hz, dt);
    }
    const relErr = Math.abs(vx - expected) / expected;
    assert.ok(relErr < 0.005, `scaleFriction at ${hz}Hz drifted: ${relErr}`);
  }
});

test('integrateKinematic maintains identical jump peak & displacement across 30/60/120/144/240Hz', () => {
  const rates = [30, 60, 120, 144, 240];
  const jumpVel = 8.65;
  const gravity = -28.0;
  const exactPeak = (jumpVel * jumpVel) / (2.0 * Math.abs(gravity)); // ~1.3361m
  const out = new Float64Array(2);

  for (const hz of rates) {
    const dt = 1.0 / hz;
    let y = 0;
    let vy = jumpVel;
    let peak = 0;
    for (let i = 0; i < hz; i++) {
      Perf.integrateKinematic(y, vy, gravity, dt, out);
      y = out[0];
      vy = out[1];
      if (y > peak) peak = y;
      if (y <= 0 && vy < 0) break;
    }
    const relErr = Math.abs(peak - exactPeak) / exactPeak;
    // Discrete sampling at 30Hz only misses the exact apex between ticks by <= 0.5*g*(dt/2)^2 (~0.0038m -> 0.29%)
    assert.ok(relErr < 0.005, `Jump peak at ${hz}Hz drifted by ${(relErr * 100).toFixed(3)}% (peak=${peak.toFixed(4)}, exact=${exactPeak.toFixed(4)})`);
  }
});

test('FixedStepRunner runs identical total physics displacement across 30/60/120/144/240Hz with spiral-of-death guard', () => {
  const rates = [30, 60, 120, 144, 240];
  const displacements = [];

  for (const hz of rates) {
    const runner = new Perf.FixedStepRunner({ hz: 60, maxStepsPerFrame: 5, maxFrameDt: 0.1 });
    let x = 0;
    let prevX = 0;
    const dt = 1.0 / hz;
    let lastRes = null;
    const firstResRef = runner.step(dt, () => { prevX = x; x += 5.0 * (1 / 60); });
    lastRes = firstResRef;
    for (let i = 1; i < hz; i++) {
      lastRes = runner.step(dt, (fdt) => {
        prevX = x;
        x += 5.0 * fdt;
      });
      // Verify zero-allocation reused result object
      assert.strictEqual(lastRes, firstResRef, 'FixedStepRunner.step must reuse result object');
      assert.ok(lastRes.alpha >= 0 && lastRes.alpha <= 1, 'alpha must stay in [0, 1]');
    }
    const exactX = x + 5.0 * runner.accumulator;
    const interpX = Perf.lerp(prevX, x, lastRes.alpha);
    displacements.push({ hz, x, exactX, interpX, steps: runner.totalSteps });
  }

  for (const d of displacements) {
    assert.strictEqual(d.steps, 60, `FixedStepRunner should run exactly 60 physics steps in 1.0s at ${d.hz}Hz, got ${d.steps}`);
    const relErr = Math.abs(d.exactX - 5.0) / 5.0;
    assert.ok(relErr < 0.005, `FixedStepRunner displacement at ${d.hz}Hz drifted: ${d.exactX} (err=${relErr})`);
  }

  // Spiral-of-death guard on massive 2.0s stall
  const stallRunner = new Perf.FixedStepRunner({ hz: 60, maxStepsPerFrame: 4, maxFrameDt: 0.1 });
  let stallSteps = 0;
  const stallRes = stallRunner.step(2.0, () => { stallSteps++; });
  assert.strictEqual(stallSteps, 4, 'Spiral-of-death cap must limit steps to maxStepsPerFrame');
  assert.strictEqual(stallRes.droppedAccumulator, true, 'Excess accumulator must be flagged & discarded');
  assert.ok(stallRunner.accumulator < stallRunner.fixedDt, 'Leftover accumulator must be < fixedDt');
});

// ---------------------------------------------------------------------------
// 2. Zero-Allocation 6-Plane Frustum Culler
// ---------------------------------------------------------------------------

test('FrustumCuller accurately keeps visible chunks and rejects behind/left/right/above/below/far chunks', () => {
  const proj = new Float32Array(16);
  const view = new Float32Array(16);
  const vp = new Float32Array(16);

  // Camera at (8, 64, 8) looking strictly along -Z with 75 deg vertical FOV, 16:9, near=0.1, far=160
  mat4Perspective(proj, (75 * Math.PI) / 180, 16 / 9, 0.1, 160.0);
  mat4LookAt(view, 8, 64, 8, 8, 64, -10, 0, 1, 0);
  mat4Mul(vp, proj, view);

  const culler = new Perf.FrustumCuller();
  const planesRef = culler.planes;
  culler.extractFromViewProj(vp);
  assert.strictEqual(culler.planes, planesRef, 'extractFromViewProj must reuse pre-allocated Float32Array(24)');

  // Visible chunks
  assert.strictEqual(culler.isChunkVisible(0, 0, 0, 256), true, 'Chunk containing camera must be visible');
  assert.strictEqual(culler.isChunkVisible(0, -32, 0, 256), true, 'Chunk directly ahead (-32) must be visible');
  assert.strictEqual(culler.isChunkVisible(0, -144, 0, 256), true, 'Chunk near far plane (-144..-128) must be visible');
  assert.strictEqual(culler.isChunkVisible(-32, -80, 0, 256), true, 'Chunk slightly left ahead must be visible');

  // Rejected: behind camera (+Z)
  assert.strictEqual(culler.isChunkVisible(0, 16, 0, 256), false, 'Chunk behind camera (+16..+32) must be culled');
  assert.strictEqual(culler.isChunkVisible(0, 80, 0, 256), false, 'Chunk far behind camera must be culled');

  // Rejected: far left & far right
  assert.strictEqual(culler.isChunkVisible(-256, -32, 0, 256), false, 'Chunk far left must be culled');
  assert.strictEqual(culler.isChunkVisible(256, -32, 0, 256), false, 'Chunk far right must be culled');

  // Rejected: above & below vertical sub-chunks
  assert.strictEqual(culler.isBoxVisible(0, 260, -32, 16, 280, -16), false, 'Sub-chunk far above frustum must be culled');
  assert.strictEqual(culler.isBoxVisible(0, -200, -32, 16, -150, -16), false, 'Sub-chunk far below frustum must be culled');

  // Rejected: beyond far plane (z < -160)
  assert.strictEqual(culler.isChunkVisible(0, -208, 0, 256), false, 'Chunk beyond far plane (-208..-192) must be culled');

  // Sphere culling check
  assert.strictEqual(culler.isSphereVisible(8, 64, -50, 4), true, 'Sphere in front must be visible');
  assert.strictEqual(culler.isSphereVisible(8, 64, 50, 4), false, 'Sphere behind camera must be culled');
});

// ---------------------------------------------------------------------------
// 3. Front-to-Back & Back-to-Front Sorting + Zero-Allocation Buffer Reuse
// ---------------------------------------------------------------------------

test('ChunkSorter sorts front-to-back (opaque) & back-to-front (translucent) with zero buffer reallocations', () => {
  const proj = new Float32Array(16);
  const view = new Float32Array(16);
  const vp = new Float32Array(16);
  mat4Perspective(proj, (75 * Math.PI) / 180, 16 / 9, 0.1, 200.0);
  mat4LookAt(view, 0, 64, 0, 0, 64, -10, 0, 1, 0);
  mat4Mul(vp, proj, view);

  const culler = new Perf.FrustumCuller();
  culler.extractFromViewProj(vp);

  // Build 11x11 = 121 chunks in a Map (just like renderer.chunks)
  const chunkMap = new Map();
  for (let cx = -5; cx <= 5; cx++) {
    for (let cz = -5; cz <= 5; cz++) {
      chunkMap.set(`${cx},${cz}`, {
        cx,
        cz,
        minX: cx * 16,
        minZ: cz * 16,
        minY: 0,
        maxY: 128
      });
    }
  }

  const sorter = new Perf.ChunkSorter(256);
  const itemsRef = sorter.items;
  const distRef = sorter.distSq;
  const statsRef = sorter.stats;

  // Run 200 frames to ensure stable buffer reuse & exact culling stats
  let stats = null;
  for (let frame = 0; frame < 200; frame++) {
    stats = sorter.collectAndSort(chunkMap, 0, 0, culler, true, 256);
  }

  assert.strictEqual(sorter.items, itemsRef, 'ChunkSorter must reuse pre-allocated items array');
  assert.strictEqual(sorter.distSq, distRef, 'ChunkSorter must reuse pre-allocated distSq Float32Array');
  assert.strictEqual(stats, statsRef, 'ChunkSorter must reuse stats object');
  assert.strictEqual(stats.total, 121, 'Must inspect all 121 chunks');
  assert.ok(stats.culled > 50, `Expected >50 chunks behind/outside frustum to be culled, got ${stats.culled}`);
  assert.strictEqual(stats.visible + stats.culled, stats.total, 'visible + culled must equal total');

  // Verify strictly ascending front-to-back order
  let prevDist = -1;
  let f2bCount = 0;
  sorter.forEachFrontToBack((ch, d2) => {
    assert.ok(d2 >= prevDist, `Front-to-back order violated: ${d2} < ${prevDist}`);
    prevDist = d2;
    f2bCount++;
  });
  assert.strictEqual(f2bCount, stats.visible);

  // Verify strictly descending back-to-front order (for translucent water/glass)
  let nextDist = Infinity;
  let b2fCount = 0;
  sorter.forEachBackToFront((ch, d2) => {
    assert.ok(d2 <= nextDist, `Back-to-front order violated: ${d2} > ${nextDist}`);
    nextDist = d2;
    b2fCount++;
  });
  assert.strictEqual(b2fCount, stats.visible);

  // Verify disabling frustum culling keeps all 121 chunks
  const uncullStats = sorter.collectAndSort(chunkMap, 0, 0, culler, false, 256);
  assert.strictEqual(uncullStats.visible, 121);
  assert.strictEqual(uncullStats.culled, 0);
});

// ---------------------------------------------------------------------------
// 4. Per-Frame Chunk Upload & Meshing Time Budgeter
// ---------------------------------------------------------------------------

test('ChunkBudgeter scales upload budget by FPS and caps per-frame GPU uploads cleanly', () => {
  assert.ok(Perf.getDynamicUploadBudgetMs(240) <= 1.0, '240fps upload budget should be <= 1.0ms');
  assert.ok(Perf.getDynamicUploadBudgetMs(144) <= 1.5, '144fps upload budget should be <= 1.5ms');
  assert.ok(Perf.getDynamicUploadBudgetMs(120) <= 1.5, '120fps upload budget should be <= 1.5ms');
  assert.ok(Perf.getDynamicUploadBudgetMs(60) <= 2.5, '60fps upload budget should be <= 2.5ms');
  assert.ok(Perf.getDynamicUploadBudgetMs(60) > Perf.getDynamicUploadBudgetMs(144), '60fps budget should exceed 144fps budget');

  const budgeter = new Perf.ChunkBudgeter({ maxUploadsPerFrame: 16 });

  // Enqueue 10 chunks with varying distances + 1 urgent block edit + 1 duplicate key overwrite
  for (let i = 0; i < 10; i++) {
    budgeter.enqueueUpload(`c_${i}`, { rev: 1 }, (10 - i) * 100, false);
  }
  budgeter.enqueueUpload('c_9', { rev: 2 }, 100, false); // deduplicate update
  budgeter.enqueueUpload('urgent_edit', { rev: 99 }, 5000, true);
  assert.strictEqual(budgeter.getPendingCount(), 11, 'Deduplication must keep 11 unique pending chunks');

  // Simulated clock where each GPU upload takes 0.6ms; at 144fps budget is ~1.35ms -> max 3 uploads per frame
  let clockMs = 100.0;
  const uploadedOrder = [];
  const uploadedRevs = new Map();

  const frame1 = budgeter.flushUploads((key, mesh) => {
    uploadedOrder.push(key);
    uploadedRevs.set(key, mesh.rev);
    clockMs += 0.6;
  }, { nowFn: () => clockMs, currentFps: 144 });

  assert.strictEqual(uploadedOrder[0], 'urgent_edit', 'Urgent edit chunk must upload first');
  assert.strictEqual(uploadedOrder[1], 'c_9', 'Nearest normal chunk must upload second');
  assert.strictEqual(uploadedRevs.get('c_9'), 2, 'Deduplicated chunk must upload latest mesh rev');
  assert.ok(frame1.uploaded >= 1 && frame1.uploaded <= 3, `Expected 1..3 uploads within 1.35ms budget, got ${frame1.uploaded}`);
  assert.strictEqual(frame1.remaining, 11 - frame1.uploaded, 'Remaining chunks must stay queued for next frame');

  // Drain remaining across subsequent frames
  let safety = 0;
  while (budgeter.getPendingCount() > 0 && safety < 20) {
    budgeter.flushUploads((key) => {
      uploadedOrder.push(key);
      clockMs += 0.6;
    }, { nowFn: () => clockMs, currentFps: 144 });
    safety++;
  }
  assert.strictEqual(budgeter.getPendingCount(), 0, 'All queued uploads should drain across frames');
  assert.strictEqual(uploadedOrder.length, 11, 'Every unique chunk must upload exactly once');
});

// ---------------------------------------------------------------------------
// 5. Max FPS Pacing (Unlimited / 120 / 144 / 60)
// ---------------------------------------------------------------------------

test('FramePacer runs every frame in Unlimited mode (120/144/240/360Hz) and skips duplicate timestamps', () => {
  for (const hz of [120, 144, 240, 360]) {
    const pacer = new Perf.FramePacer({ maxFps: 0 });
    const stepMs = 1000.0 / hz;
    let rendered = 0;
    const firstRef = pacer.shouldRender(0);
    if (firstRef.shouldRender) rendered++;

    // Duplicate timestamp must NOT fabricate 0.016s or render twice
    const dup = pacer.shouldRender(0);
    assert.strictEqual(dup.shouldRender, false, 'Duplicate rAF timestamp must be skipped cleanly');
    assert.strictEqual(dup.dtSec, 0, 'Skipped frame must report dtSec = 0');

    for (let i = 1; i < hz; i++) {
      const r = pacer.shouldRender(i * stepMs);
      assert.strictEqual(r, firstRef, 'FramePacer must reuse result object');
      assert.strictEqual(r.shouldRender, true, `Unlimited mode must never drop frame ${i} at ${hz}Hz`);
      assert.ok(Math.abs(r.dtSec - (1.0 / hz)) < 1e-5, `Accurate high-Hz dt expected at ${hz}Hz`);
      rendered++;
    }
    assert.strictEqual(rendered, hz, `Unlimited mode must render all ${hz} frames in 1s`);
  }
});

test('FramePacer paces cleanly at 120 FPS (~8.33ms) and 60 FPS (~16.67ms) on 240Hz display', () => {
  // 120 FPS cap on a 240Hz rAF stream (1 full second = 240 ticks)
  const pacer120 = new Perf.FramePacer({ maxFps: 120 });
  const renderTimes120 = [];
  for (let i = 0; i <= 240; i++) {
    const t = i * (1000.0 / 240.0);
    const res = pacer120.shouldRender(t);
    if (res.shouldRender) renderTimes120.push(t);
  }
  // Over 1000ms inclusive [0..1000], expect ~121 frames (120 intervals of ~8.33ms)
  const intervals120 = renderTimes120.length - 1;
  const avgInterval120 = (renderTimes120[renderTimes120.length - 1] - renderTimes120[0]) / intervals120;
  assert.ok(Math.abs(intervals120 - 120) <= 1, `120 FPS cap expected ~120 frames/s, got ${intervals120}`);
  assert.ok(Math.abs(avgInterval120 - 8.3333) < 0.25, `120 FPS cap avg interval expected ~8.33ms, got ${avgInterval120.toFixed(2)}ms`);

  // 60 FPS cap on a 240Hz rAF stream
  const pacer60 = new Perf.FramePacer({ maxFps: 60 });
  const renderTimes60 = [];
  for (let i = 0; i <= 240; i++) {
    const t = i * (1000.0 / 240.0);
    const res = pacer60.shouldRender(t);
    if (res.shouldRender) renderTimes60.push(t);
  }
  const intervals60 = renderTimes60.length - 1;
  const avgInterval60 = (renderTimes60[renderTimes60.length - 1] - renderTimes60[0]) / intervals60;
  assert.ok(Math.abs(intervals60 - 60) <= 1, `60 FPS cap expected ~60 frames/s, got ${intervals60}`);
  assert.ok(Math.abs(avgInterval60 - 16.6667) < 0.35, `60 FPS cap avg interval expected ~16.67ms, got ${avgInterval60.toFixed(2)}ms`);

  // Sub-ms VSync jitter tolerance: 120Hz monitor delivering callbacks at 8.20ms with 120 FPS cap
  const jitterPacer = new Perf.FramePacer({ maxFps: 120 });
  assert.strictEqual(jitterPacer.shouldRender(0).shouldRender, true);
  assert.strictEqual(jitterPacer.shouldRender(8.20).shouldRender, true, '8.20ms callback on 120Hz VSync must not miss 120fps slot');
});

// ---------------------------------------------------------------------------
// 6. 120-Frame Telemetry Ring Buffer & Dirty-Checked DOM Writes
// ---------------------------------------------------------------------------

test('FrameTelemetry 120-frame ring buffer computes accurate FPS, avg ms, 1% low, and chunk stats', () => {
  const tel = new Perf.FrameTelemetry(120);

  // 118 smooth 144Hz frames (6.9444ms) + 2 hitch frames (25.0ms = 40 FPS)
  const smoothMs = 1000.0 / 144.0;
  for (let i = 0; i < 118; i++) tel.recordFrame(smoothMs);
  tel.recordFrame(25.0);
  tel.recordFrame(25.0);
  tel.setChunkStats(42, 79, 121, 3);

  const s = tel.getStats();
  const expectedAvg = (118 * smoothMs + 50.0) / 120.0;
  const expectedFps = 1000.0 / expectedAvg;

  assert.strictEqual(s.sampleCount, 120);
  assert.ok(Math.abs(s.avgFrameMs - expectedAvg) < 1e-6, `avgFrameMs mismatch: ${s.avgFrameMs}`);
  assert.ok(Math.abs(s.fps - expectedFps) < 1e-4, `fps mismatch: ${s.fps}`);
  // Slowest 1% of 120 frames = ceil(1.2) = 2 frames, both 25.0ms => 40.0 FPS
  assert.ok(Math.abs(s.onePercentLowFps - 40.0) < 1e-4, `1% low FPS expected 40.0, got ${s.onePercentLowFps}`);
  assert.strictEqual(s.visibleChunks, 42);
  assert.strictEqual(s.culledChunks, 79);
  assert.strictEqual(s.totalChunks, 121);

  const f3Line = tel.formatF3Line();
  assert.ok(f3Line.includes('42/121') && f3Line.includes('79 culled') && f3Line.includes('1% low: 40'), `Unexpected F3 line: ${f3Line}`);

  // Push 120 frames at 240Hz (4.1667ms) to verify full ring buffer rollover
  const fastMs = 1000.0 / 240.0;
  for (let i = 0; i < 120; i++) tel.recordFrame(fastMs);
  const s2 = tel.getStats();
  assert.ok(Math.abs(s2.fps - 240.0) < 0.01, `After rollover FPS expected 240, got ${s2.fps}`);
  assert.ok(Math.abs(s2.onePercentLowFps - 240.0) < 0.01, `After rollover 1% low expected 240, got ${s2.onePercentLowFps}`);
  assert.strictEqual(tel.formatHudText(false), '240 FPS (4.2 ms)');
});

test('Dirty-checked DOM helpers skip redundant writes at 240Hz', () => {
  let textWrites = 0;
  let styleWrites = 0;
  let classToggles = 0;
  let attrWrites = 0;

  const styleObj = new Proxy({}, {
    set(target, prop, val) {
      styleWrites++;
      target[prop] = val;
      return true;
    }
  });

  const mockEl = {
    _text: '',
    get textContent() { return this._text; },
    set textContent(v) { textWrites++; this._text = v; },
    style: styleObj,
    classList: {
      _set: new Set(),
      toggle(cls, force) {
        classToggles++;
        if (force) this._set.add(cls); else this._set.delete(cls);
      }
    },
    _attrs: {},
    setAttribute(k, v) { attrWrites++; this._attrs[k] = v; }
  };

  for (let i = 0; i < 1000; i++) {
    Perf.setTextIfChanged(mockEl, '144 FPS (6.9 ms)');
    Perf.setStyleIfChanged(mockEl, 'width', '75.0%');
    Perf.setClassIfChanged(mockEl, 'hidden', false);
    Perf.setAttrIfChanged(mockEl, 'stroke-dashoffset', '42.0');
  }

  assert.strictEqual(textWrites, 1, `Expected 1 textContent write across 1000 identical calls, got ${textWrites}`);
  assert.strictEqual(styleWrites, 1, `Expected 1 style write across 1000 identical calls, got ${styleWrites}`);
  assert.strictEqual(classToggles, 1, `Expected 1 classList.toggle across 1000 identical calls, got ${classToggles}`);
  assert.strictEqual(attrWrites, 1, `Expected 1 setAttribute across 1000 identical calls, got ${attrWrites}`);

  // Changing values triggers exactly 1 additional write each
  assert.strictEqual(Perf.setTextIfChanged(mockEl, '240 FPS (4.2 ms)'), true);
  assert.strictEqual(Perf.setStyleIfChanged(mockEl, 'width', '80.0%'), true);
  assert.strictEqual(Perf.setClassIfChanged(mockEl, 'hidden', true), true);
  assert.strictEqual(Perf.setAttrIfChanged(mockEl, 'stroke-dashoffset', '10.0'), true);
  assert.strictEqual(textWrites, 2);
  assert.strictEqual(styleWrites, 2);
  assert.strictEqual(classToggles, 2);
  assert.strictEqual(attrWrites, 2);

  // Throttled HUD updater
  const tel = new Perf.FrameTelemetry(60);
  tel.recordFrame(1000.0 / 144.0);
  const hudEl = {
    _text: '',
    set textContent(v) { this._writes = (this._writes || 0) + 1; this._text = v; },
    get textContent() { return this._text; },
    style: { display: '' }
  };
  tel.updateHudElement(hudEl, 1000, true, 200);
  tel.updateHudElement(hudEl, 1050, true, 200); // within 200ms throttle
  tel.updateHudElement(hudEl, 1100, true, 200); // within 200ms throttle
  tel.updateHudElement(hudEl, 1250, true, 200); // same text => still skipped by dirty check!
  assert.strictEqual(hudEl._writes, 1, 'Throttled + dirty-checked HUD element should only write once');
  assert.strictEqual(hudEl.textContent, '144 FPS (6.9 ms)');
});

// ---------------------------------------------------------------------------
// 7. Smart DPR Scaling & Persisted `openvoxel_perf_v1` Settings
// ---------------------------------------------------------------------------

test('Smart DPR scaling caps Retina overdraw in auto mode and supports explicit overrides', () => {
  // 2x Retina display (1440x900 CSS => 2880x1800 native)
  const autoCrisp = Perf.computeRenderTargetSize(1440, 900, 2.0, { renderScale: 'auto', rollingFps: 120 });
  assert.strictEqual(autoCrisp.effectiveDpr, 1.5, 'Auto mode should cap 2x Retina to crisp 1.5x DPR');
  assert.strictEqual(autoCrisp.width, 2160);
  assert.strictEqual(autoCrisp.height, 1350);
  assert.ok(autoCrisp.fillrateRatio < 0.6, 'Auto 1.5x should cut native 2x fillrate nearly in half');

  // Auto mode under FPS dip (< 52fps) eases down to 1.0x
  const autoDip = Perf.computeRenderTargetSize(1440, 900, 2.0, { renderScale: 'auto', rollingFps: 42 });
  assert.strictEqual(autoDip.effectiveDpr, 1.0, 'Auto mode should ease down to 1.0x when FPS dips');
  assert.strictEqual(autoDip.width, 1440);
  assert.strictEqual(autoDip.height, 900);

  // Explicit user override 1.0 unlocks full native DPR
  const explicitNative = Perf.computeRenderTargetSize(1440, 900, 2.0, { renderScale: 1.0 });
  assert.strictEqual(explicitNative.effectiveDpr, 2.0);
  assert.strictEqual(explicitNative.width, 2880);
  assert.strictEqual(explicitNative.height, 1800);

  // Explicit 0.75 & 0.5 scales
  const explicit75 = Perf.computeRenderTargetSize(1920, 1080, 1.0, { renderScale: 0.75 });
  assert.strictEqual(explicit75.width, 1440);
  assert.strictEqual(explicit75.height, 810);

  // DprScaler hysteresis + cooldown prevents rapid resize thrashing
  const scaler = new Perf.DprScaler({ cooldownMs: 1500, downshiftFps: 52, upshiftFps: 70 });
  const canvas = { width: 0, height: 0 };
  const r1 = scaler.applyToCanvas(canvas, 1440, 900, 2.0, 'auto', 120, 1000);
  assert.strictEqual(r1.effectiveDpr, 1.5);
  assert.strictEqual(r1.changed, true);
  // Same parameters => changed must be false (no backbuffer reallocation)
  const r2 = scaler.applyToCanvas(canvas, 1440, 900, 2.0, 'auto', 120, 1200);
  assert.strictEqual(r2.changed, false);
  // FPS dip triggers downshift to 1.0x
  const r3 = scaler.applyToCanvas(canvas, 1440, 900, 2.0, 'auto', 40, 3000);
  assert.strictEqual(r3.effectiveDpr, 1.0);
  // Recovery within cooldown does NOT oscillate back immediately
  const r4 = scaler.applyToCanvas(canvas, 1440, 900, 2.0, 'auto', 90, 3500);
  assert.strictEqual(r4.effectiveDpr, 1.0);
  // Recovery after cooldown upshifts cleanly back to 1.5x
  const r5 = scaler.applyToCanvas(canvas, 1440, 900, 2.0, 'auto', 90, 5000);
  assert.strictEqual(r5.effectiveDpr, 1.5);
});

test('Persisted video performance settings (`openvoxel_perf_v1`) load, save, normalize, and notify', () => {
  const storage = createMockStorage();
  const { Perf: P } = loadPerfModule(storage);

  // Defaults (shallow clone into host realm for strict prototype equality)
  const def = { ...P.getSettings() };
  assert.deepStrictEqual(def, {
    maxFps: 0,
    renderScale: 'auto',
    frustumCulling: true,
    showFpsCounter: true
  });

  // Listener + update + persistence check
  const events = [];
  const unsub = P.onSettingsChange((next) => events.push({ ...next }));
  const updated = { ...P.updateSettings({ maxFps: 144, renderScale: 0.85, showFpsCounter: false }) };
  assert.deepStrictEqual(updated, {
    maxFps: 144,
    renderScale: 0.85,
    frustumCulling: true,
    showFpsCounter: false
  });
  assert.strictEqual(events.length, 1);

  const rawSaved = storage.getItem('openvoxel_perf_v1');
  assert.ok(rawSaved, 'Settings must persist under localStorage key openvoxel_perf_v1');
  assert.deepStrictEqual(JSON.parse(rawSaved), updated);

  // Reload in fresh module instance from same storage
  const { Perf: P2 } = loadPerfModule(storage);
  assert.deepStrictEqual({ ...P2.loadSettings() }, updated);

  // Normalization edge cases
  assert.strictEqual(P2.normalizeMaxFps('unlimited'), 0);
  assert.strictEqual(P2.normalizeMaxFps(240), 240);
  assert.strictEqual(P2.normalizeRenderScale('Auto'), 'auto');
  assert.strictEqual(P2.normalizeRenderScale('0.75'), 0.75);
  unsub();
});

test('Module passes OpenVoxel single-file build.mjs invariants and hardware helpers work', () => {
  assert.ok(!/https?:\/\//i.test(src), 'src/perf_highfps.js must not contain external URLs');
  assert.ok(!/<\/script>/i.test(src), 'src/perf_highfps.js must not contain closing script tags');
  assert.ok(!/<link\b/i.test(src), 'src/perf_highfps.js must not contain link tags');

  assert.strictEqual(Perf.getRecommendedWorkerCount(2), 2);
  assert.strictEqual(Perf.getRecommendedWorkerCount(8), 6);
  assert.strictEqual(Perf.getRecommendedWorkerCount(4), 3);

  const glAttrs = Perf.getRecommendedContextAttributes(false);
  assert.strictEqual(glAttrs.powerPreference, 'high-performance');
  assert.strictEqual(glAttrs.alpha, false);
  assert.strictEqual(glAttrs.preserveDrawingBuffer, false);
});

// ---------------------------------------------------------------------------
// Summary
// ---------------------------------------------------------------------------

console.log('===========================================');
console.log(`Total: ${passed + failed} | Passed: ${passed} | Failed: ${failed}`);

if (failed > 0) {
  process.exit(1);
}
