#!/usr/bin/env node
/**
 * OpenVoxel v4 — Bundle Split & Web Worker Chunk Meshing Test Suite
 *
 * Verifies:
 *   1. Multi-file production build artifacts (`dist/index.html`, `dist/assets/style.min.css`,
 *      `dist/assets/game.min.js`, `dist/assets/mesh_worker.min.js`) + `--single-file` bundle.
 *   2. Bundled `dist/assets/mesh_worker.min.js` inside a simulated `WorkerGlobalScope`:
 *      100% bit-for-bit vertex & index parity with `MC.Mesher.buildChunkMesh`,
 *      exact strides (9 solid/cutout, 8 water/translucent), Transferable ArrayBuffers,
 *      and cross-chunk neighbor culling (array + named object formats).
 *   3. Standalone `src/mesh_worker.js` (Blob-URL fallback engine without `mesher.js`):
 *      exact strides, CCW winding, upright side UVs, AO, lighting, biome tint, lowered water.
 *   4. Main-thread `MC.MeshWorker` pool API (`init`, `requestMesh`, `isAvailable`, `getStats`):
 *      2-worker pool, priority ordering, stale-job deduplication/cancellation,
 *      non-detaching main-thread buffers, Blob fallback on URL failure, and graceful disabled mode.
 *
 * Usage: node tests/test_worker_meshing.mjs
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
const SRC = path.join(ROOT, 'src');
const DIST = path.join(ROOT, 'dist');

const results = [];
let currentSuite = '';

function suite(name) {
  currentSuite = name;
  process.stdout.write(`\n=== ${name} ===\n`);
}

async function test(name, fn) {
  const fullName = currentSuite ? `${currentSuite} :: ${name}` : name;
  const t0 = Date.now();
  try {
    await fn();
    results.push({ name: fullName, ok: true, ms: Date.now() - t0 });
    process.stdout.write(`  [PASS] ${fullName} (${Date.now() - t0}ms)\n`);
  } catch (err) {
    results.push({ name: fullName, ok: false, err, ms: Date.now() - t0 });
    process.stdout.write(`  [FAIL] ${fullName}\n         ${err && err.stack ? err.stack : err}\n`);
  }
}

function createBaseSandbox(extra = {}) {
  const sandbox = {
    console,
    Math,
    Date,
    JSON,
    Number,
    String,
    Boolean,
    Array,
    Object,
    Map,
    Set,
    RegExp,
    Error,
    TypeError,
    RangeError,
    Promise,
    Uint8Array,
    Uint16Array,
    Uint32Array,
    Int8Array,
    Int16Array,
    Int32Array,
    Float32Array,
    Float64Array,
    ArrayBuffer,
    DataView,
    isNaN,
    isFinite,
    parseInt,
    parseFloat,
    setTimeout,
    clearTimeout,
    setInterval,
    clearInterval,
    performance: { now: () => performance.now() },
    ...extra,
  };
  return sandbox;
}

function loadCoreMainThread(extraSandbox = {}) {
  const sandbox = createBaseSandbox(extraSandbox);
  sandbox.window = sandbox;
  sandbox.self = sandbox;
  sandbox.globalThis = sandbox;
  sandbox.MC = {};

  const ctx = vm.createContext(sandbox);
  const files = ['registry.js', 'noise.js', 'worldgen.js', 'lighting.js', 'world.js', 'mesher.js', 'mesh_worker.js'];
  for (const file of files) {
    const code = fs.readFileSync(path.join(SRC, file), 'utf8');
    vm.runInContext(code, ctx, { filename: `src/${file}` });
  }
  return { MC: ctx.MC, ctx, sandbox };
}

function spawnSimulatedWorker(workerCode, filename) {
  const scope = createBaseSandbox();
  scope.self = scope;
  scope.globalThis = scope;

  const posted = [];
  let onMessageFromWorker = null;

  scope.postMessage = function (data, transferables) {
    posted.push({ data, transferables: transferables || [] });
    if (typeof onMessageFromWorker === 'function') {
      onMessageFromWorker({ data, transferables: transferables || [] });
    }
  };

  const ctx = vm.createContext(scope);
  vm.runInContext(
    'class WorkerGlobalScope {}; globalThis.WorkerGlobalScope = WorkerGlobalScope; Object.setPrototypeOf(globalThis, WorkerGlobalScope.prototype);',
    ctx,
    { filename: 'worker-env-bootstrap' }
  );
  vm.runInContext(workerCode, ctx, { filename });

  return {
    scope: ctx,
    posted,
    setListener(fn) { onMessageFromWorker = fn; },
    send(data) {
      assert.equal(typeof ctx.onmessage, 'function', `${filename} must attach self.onmessage inside WorkerGlobalScope`);
      ctx.onmessage({ data });
    },
  };
}

function makeTestWorld(MC, groundY = 40, radius = 1) {
  const BLK = MC.BLOCKS;
  const world = new MC.World(12345);
  for (let cz = -radius; cz <= radius; cz++) {
    for (let cx = -radius; cx <= radius; cx++) {
      const blocks = new Uint8Array(16 * 128 * 16);
      const meta = new Uint8Array(16 * 128 * 16);
      const light = new Uint8Array(16 * 128 * 16);
      const biomes = new Uint8Array(16 * 16);
      for (let z = 0; z < 16; z++) {
        for (let x = 0; x < 16; x++) {
          const base = (z << 4) | x;
          blocks[base] = BLK.BEDROCK;
          for (let y = 1; y < groundY - 3; y++) blocks[(y << 8) | base] = BLK.STONE;
          for (let y = groundY - 3; y < groundY; y++) blocks[(y << 8) | base] = BLK.DIRT;
          blocks[(groundY << 8) | base] = BLK.GRASS;
          biomes[base] = (cx === 0 && cz === 0 && x >= 8) ? MC.BIOMES.FOREST : MC.BIOMES.PLAINS;
        }
      }
      const key = `${cx},${cz}`;
      world.chunks.set(key, {
        cx, cz, key,
        blocks, meta, light, biomes,
        generated: true,
        lit: false,
        dirty: true,
        urgent: false,
        modified: false,
      });
    }
  }
  for (let cz = -radius; cz <= radius; cz++) {
    for (let cx = -radius; cx <= radius; cx++) {
      MC.Lighting.computeInitialLight(world, world.getChunk(cx, cz));
    }
  }
  return world;
}

function extractNeighbors3x3(world, cx, cz) {
  const arr = new Array(9);
  for (let oz = -1; oz <= 1; oz++) {
    for (let ox = -1; ox <= 1; ox++) {
      if (ox === 0 && oz === 0) continue;
      const nc = world.getChunk(cx + ox, cz + oz);
      if (nc) {
        arr[(oz + 1) * 3 + (ox + 1)] = {
          blocks: new Uint8Array(nc.blocks),
          meta: new Uint8Array(nc.meta),
          light: new Uint8Array(nc.light),
          biomes: new Uint8Array(nc.biomes),
        };
      }
    }
  }
  return arr;
}

function assertValidWindingAndUVs(verts, indices) {
  const FACE_NORMALS = [
    [0, 1, 0],
    [0, -1, 0],
    [1, 0, 0],
    [-1, 0, 0],
    [0, 0, 1],
    [0, 0, -1],
  ];
  assert.equal(verts.length % 9, 0, 'Solid/cutout vertex buffer must be multiple of 9 floats');
  assert.equal(indices.length % 3, 0, 'Index buffer must be multiple of 3');

  let badWinding = 0;
  let upsideDown = 0;
  for (let i = 0; i < indices.length; i += 3) {
    const i0 = indices[i] * 9;
    const i1 = indices[i + 1] * 9;
    const i2 = indices[i + 2] * 9;
    const ax = verts[i1] - verts[i0], ay = verts[i1 + 1] - verts[i0 + 1], az = verts[i1 + 2] - verts[i0 + 2];
    const bx = verts[i2] - verts[i0], by = verts[i2 + 1] - verts[i0 + 1], bz = verts[i2 + 2] - verts[i0 + 2];
    const nx = ay * bz - az * by;
    const ny = az * bx - ax * bz;
    const nz = ax * by - ay * bx;
    const fDir = Math.round(verts[i0 + 6]);
    const fn = FACE_NORMALS[fDir];
    assert.ok(fn, `Invalid faceDir ${fDir}`);
    if (nx * fn[0] + ny * fn[1] + nz * fn[2] <= 0) badWinding++;

    if (fDir >= 2 && fDir <= 5) {
      const pts = [i0, i1, i2];
      for (let a = 0; a < 3; a++) {
        for (let b = a + 1; b < 3; b++) {
          const ya = verts[pts[a] + 1], yb = verts[pts[b] + 1];
          const va = verts[pts[a] + 4], vb = verts[pts[b] + 4];
          if (Math.abs(ya - yb) > 0.5 && ((ya > yb && va > vb) || (yb > ya && vb > va))) {
            upsideDown++;
          }
        }
      }
    }
  }
  assert.equal(badWinding, 0, `Detected ${badWinding} inverted/CW triangles`);
  assert.equal(upsideDown, 0, `Detected ${upsideDown} upside-down side UVs`);
}

// ===========================================================================
// 1. Multi-File Split Build & Minification Verification
// ===========================================================================
suite('1. Multi-File Split & Minified Build');

await test('node build.mjs produces valid multi-file production artifacts', () => {
  execFileSync(process.execPath, [path.join(ROOT, 'build.mjs')], { cwd: ROOT, stdio: 'pipe' });

  const indexHtmlPath = path.join(DIST, 'index.html');
  const styleCssPath = path.join(DIST, 'assets', 'style.min.css');
  const gameJsPath = path.join(DIST, 'assets', 'game.min.js');
  const workerJsPath = path.join(DIST, 'assets', 'mesh_worker.min.js');

  assert.ok(fs.existsSync(indexHtmlPath), 'dist/index.html must exist');
  assert.ok(fs.existsSync(styleCssPath), 'dist/assets/style.min.css must exist');
  assert.ok(fs.existsSync(gameJsPath), 'dist/assets/game.min.js must exist');
  assert.ok(fs.existsSync(workerJsPath), 'dist/assets/mesh_worker.min.js must exist');

  const html = fs.readFileSync(indexHtmlPath, 'utf8');
  assert.ok(html.includes('./assets/style.min.css'), 'dist/index.html must reference ./assets/style.min.css');
  assert.ok(html.includes('./assets/game.min.js'), 'dist/index.html must reference ./assets/game.min.js');
  assert.ok(!/<style\b/i.test(html), 'dist/index.html must not contain inline <style> block');
  assert.ok(Buffer.byteLength(html, 'utf8') < 60 * 1024, 'dist/index.html should be a tiny shell (< 60 KB)');

  const css = fs.readFileSync(styleCssPath, 'utf8');
  assert.ok(css.length > 1000, 'dist/assets/style.min.css must contain extracted styles');
  assert.ok(css.includes('calc(10% - 1px)'), 'CSS minifier must preserve spaces around "-" inside calc()');

  execFileSync(process.execPath, ['--check', gameJsPath], { stdio: 'pipe' });
  execFileSync(process.execPath, ['--check', workerJsPath], { stdio: 'pipe' });

  if (fs.existsSync(path.join(ROOT, 'assets', 'sfx'))) {
    assert.ok(fs.existsSync(path.join(DIST, 'assets', 'sfx')), 'assets/sfx/ must be copied into dist/assets/sfx/');
  }
  if (fs.existsSync(path.join(ROOT, 'functions'))) {
    assert.ok(fs.existsSync(path.join(DIST, 'functions')), 'functions/ must be copied into dist/functions/');
  }
});

await test('node build.mjs --single-file produces standalone dist/standalone.html', () => {
  execFileSync(process.execPath, [path.join(ROOT, 'build.mjs'), '--single-file'], { cwd: ROOT, stdio: 'pipe' });
  const standalonePath = path.join(DIST, 'standalone.html');
  assert.ok(fs.existsSync(standalonePath), 'dist/standalone.html must exist');
  const html = fs.readFileSync(standalonePath, 'utf8');
  assert.ok(/<style>/i.test(html), 'standalone.html must inline <style>');
  assert.ok(/<script>/i.test(html), 'standalone.html must inline <script>');
  assert.ok(!/<script\b[^>]*\bsrc=/i.test(html), 'standalone.html must not have external <script src>');
});

// ===========================================================================
// 2. Bundled Web Worker (dist/assets/mesh_worker.min.js) Bit-for-Bit Parity
// ===========================================================================
suite('2. Bundled Web Worker (dist/assets/mesh_worker.min.js) Exact Parity');

await test('bundled worker matches MC.Mesher.buildChunkMesh bit-for-bit on flat & complex chunks', () => {
  const { MC } = loadCoreMainThread();
  const BLK = MC.BLOCKS;
  const world = makeTestWorld(MC, 40, 1);
  const blockTable = MC.MeshWorker.buildBlockTable(MC.BLOCK_DEFS);

  const workerCode = fs.readFileSync(path.join(DIST, 'assets', 'mesh_worker.min.js'), 'utf8');
  const worker = spawnSimulatedWorker(workerCode, 'dist/assets/mesh_worker.min.js');

  worker.send({ type: 'init', blockTable });
  assert.equal(worker.posted.length, 1);
  assert.equal(worker.posted[0].data.type, 'ready');

  // 2a. Flat chunk
  const flatChunk = world.getChunk(0, 0);
  const expectedFlat = MC.Mesher.buildChunkMesh(world, flatChunk);
  worker.send({
    type: 'mesh',
    jobId: 1,
    cx: 0,
    cz: 0,
    blocks: new Uint8Array(flatChunk.blocks),
    meta: new Uint8Array(flatChunk.meta),
    light: new Uint8Array(flatChunk.light),
    biomes: new Uint8Array(flatChunk.biomes),
    neighbors: extractNeighbors3x3(world, 0, 0),
  });

  const flatMsg = worker.posted[1];
  assert.equal(flatMsg.data.type, 'meshResult');
  assert.equal(flatMsg.data.jobId, 1);
  assert.ok(flatMsg.data.solid instanceof Float32Array);
  assert.ok(flatMsg.data.cutout instanceof Float32Array);
  assert.ok(flatMsg.data.water instanceof Float32Array);
  assert.equal(flatMsg.data.solid.length % 9, 0);
  assert.equal(flatMsg.data.solid.length, expectedFlat.solidVerts.length, 'Flat solid vertex float count must match exactly');
  assert.deepEqual(Array.from(flatMsg.data.solid), Array.from(expectedFlat.solidVerts), 'Flat solid vertices must match bit-for-bit');
  assert.deepEqual(Array.from(flatMsg.data.solidIndices), Array.from(expectedFlat.solidIndices), 'Flat solid indices must match bit-for-bit');
  assert.ok(flatMsg.data.solidIndices.length / 3 < 64, 'Greedy merging must collapse flat terrain');

  // 2b. Complex mixed chunk with solid, cutout, foliage, custom 3D models, water, lava, glass, ice, portal
  world.setBlock(2, 41, 2, BLK.TALL_GRASS);
  world.setBlock(4, 41, 2, BLK.POPPY);
  world.setBlock(6, 41, 2, BLK.TORCH);
  world.setBlock(8, 41, 2, BLK.STONE);
  world.setBlock(8, 41, 3, BLK.LADDER);
  world.setBlock(10, 41, 2, BLK.OAK_LEAVES);
  world.setBlock(12, 41, 2, BLK.OAK_STAIRS);
  world.setBlock(14, 41, 2, BLK.OAK_SLAB);
  world.setBlock(2, 41, 8, BLK.WATER);
  world.setBlock(3, 41, 8, BLK.WATER);
  world.setBlock(5, 41, 8, BLK.LAVA);
  world.setBlock(7, 41, 8, BLK.GLASS);
  world.setBlock(9, 41, 8, BLK.ICE);
  world.setBlock(11, 41, 8, BLK.ENCHANTING_TABLE);
  world.setBlock(15, 41, 8, BLK.STONE);
  world.setBlock(16, 41, 8, BLK.STONE); // neighbor chunk (1,0) border culling test
  MC.Lighting.computeInitialLight(world, world.getChunk(0, 0));
  MC.Lighting.computeInitialLight(world, world.getChunk(1, 0));

  const complexChunk = world.getChunk(0, 0);
  const expectedComplex = MC.Mesher.buildChunkMesh(world, complexChunk);

  worker.send({
    type: 'mesh',
    jobId: 2,
    cx: 0,
    cz: 0,
    blocks: new Uint8Array(complexChunk.blocks),
    meta: new Uint8Array(complexChunk.meta),
    light: new Uint8Array(complexChunk.light),
    biomes: new Uint8Array(complexChunk.biomes),
    neighbors: extractNeighbors3x3(world, 0, 0),
  });

  const cMsg = worker.posted[2];
  assert.equal(cMsg.data.type, 'meshResult');
  assert.equal(cMsg.data.jobId, 2);
  assert.ok(cMsg.data.solid.length > 0 && cMsg.data.solid.length % 9 === 0);
  assert.ok(cMsg.data.cutout.length > 0 && cMsg.data.cutout.length % 9 === 0);
  assert.ok(cMsg.data.water.length > 0 && cMsg.data.water.length % 8 === 0);

  assert.deepEqual(Array.from(cMsg.data.solid), Array.from(expectedComplex.solidVerts), 'Complex solid verts must match world mesher bit-for-bit');
  assert.deepEqual(Array.from(cMsg.data.solidIndices), Array.from(expectedComplex.solidIndices), 'Complex solid indices must match bit-for-bit');
  assert.deepEqual(Array.from(cMsg.data.cutout), Array.from(expectedComplex.cutoutVerts), 'Complex cutout verts must match bit-for-bit');
  assert.deepEqual(Array.from(cMsg.data.cutoutIndices), Array.from(expectedComplex.cutoutIndices), 'Complex cutout indices must match bit-for-bit');
  assert.deepEqual(Array.from(cMsg.data.water), Array.from(expectedComplex.transVerts), 'Complex water/trans verts must match bit-for-bit');
  assert.deepEqual(Array.from(cMsg.data.transIndices), Array.from(expectedComplex.transIndices), 'Complex trans indices must match bit-for-bit');

  // Verify Transferable ArrayBuffers include solid, cutout, water with zero duplicates
  const xfers = cMsg.transferables;
  assert.ok(xfers.includes(cMsg.data.solid.buffer), 'Transferables must include solid.buffer');
  assert.ok(xfers.includes(cMsg.data.cutout.buffer), 'Transferables must include cutout.buffer');
  assert.ok(xfers.includes(cMsg.data.water.buffer), 'Transferables must include water.buffer');
  assert.equal(new Set(xfers).size, xfers.length, 'Transferables list must not contain duplicate ArrayBuffers');

  assertValidWindingAndUVs(cMsg.data.solid, cMsg.data.solidIndices);

  // Verify named neighbors object format ({ px, nx, pz, nz, ... }) works identically
  const namedNeighbors = {
    px: world.getChunk(1, 0),
    nx: world.getChunk(-1, 0),
    pz: world.getChunk(0, 1),
    nz: world.getChunk(0, -1),
    pxpz: world.getChunk(1, 1),
    pxnz: world.getChunk(1, -1),
    nxpz: world.getChunk(-1, 1),
    nxnz: world.getChunk(-1, -1),
  };
  worker.send({
    type: 'mesh',
    jobId: 3,
    cx: 0,
    cz: 0,
    blocks: new Uint8Array(complexChunk.blocks),
    meta: new Uint8Array(complexChunk.meta),
    light: new Uint8Array(complexChunk.light),
    biomes: new Uint8Array(complexChunk.biomes),
    neighbors: namedNeighbors,
  });
  const namedMsg = worker.posted[3];
  assert.deepEqual(Array.from(namedMsg.data.solid), Array.from(expectedComplex.solidVerts), 'Named neighbors format must produce identical mesh');
});

// ===========================================================================
// 3. Standalone src/mesh_worker.js (Blob-URL Fallback Engine)
// ===========================================================================
suite('3. Standalone src/mesh_worker.js Worker Engine (No mesher.js)');

await test('standalone worker engine produces valid 9-float solid/cutout and 8-float water meshes matching world.js', () => {
  const { MC } = loadCoreMainThread();
  const BLK = MC.BLOCKS;
  const world = makeTestWorld(MC, 40, 1);
  world.setBlock(3, 41, 3, BLK.TALL_GRASS);
  world.setBlock(5, 41, 3, BLK.TORCH);
  world.setBlock(7, 41, 3, BLK.STONE);
  world.setBlock(7, 41, 4, BLK.LADDER);
  world.setBlock(9, 41, 3, BLK.OAK_LEAVES);
  world.setBlock(4, 41, 9, BLK.WATER);
  world.setBlock(6, 41, 9, BLK.GLASS);
  world.setBlock(8, 41, 9, BLK.ICE);
  MC.Lighting.computeInitialLight(world, world.getChunk(0, 0));

  const chunk = world.getChunk(0, 0);
  const expected = MC.Mesher.buildChunkMesh(world, chunk);
  const blockTable = MC.MeshWorker.buildBlockTable(MC.BLOCK_DEFS);

  const rawWorkerSrc = fs.readFileSync(path.join(SRC, 'mesh_worker.js'), 'utf8');
  const worker = spawnSimulatedWorker(rawWorkerSrc, 'src/mesh_worker.js');

  worker.send({ type: 'init', blockTable });
  assert.equal(worker.posted[0].data.type, 'ready');

  worker.send({
    type: 'mesh',
    jobId: 10,
    cx: 0,
    cz: 0,
    blocks: new Uint8Array(chunk.blocks),
    meta: new Uint8Array(chunk.meta),
    light: new Uint8Array(chunk.light),
    biomes: new Uint8Array(chunk.biomes),
    neighbors: extractNeighbors3x3(world, 0, 0),
  });

  const res = worker.posted[1].data;
  assert.equal(res.type, 'meshResult');
  assert.ok(res.solid.length > 0 && res.solid.length % 9 === 0, 'Standalone solid must be 9-float stride');
  assert.ok(res.cutout.length > 0 && res.cutout.length % 9 === 0, 'Standalone cutout must be 9-float stride');
  assert.ok(res.water.length > 0 && res.water.length % 8 === 0, 'Standalone water must be 8-float stride');

  assert.deepEqual(Array.from(res.solid), Array.from(expected.solidVerts), 'Standalone solid mesh must match MC.Mesher exactly');
  assert.deepEqual(Array.from(res.cutout), Array.from(expected.cutoutVerts), 'Standalone cutout mesh must match MC.Mesher exactly');
  assert.deepEqual(Array.from(res.water), Array.from(expected.transVerts), 'Standalone water/trans mesh must match MC.Mesher exactly');
  assertValidWindingAndUVs(res.solid, res.solidIndices);

  // Check water top face y == 41.88 and topFlag == 1.0
  let foundWaterTop = false;
  for (let i = 0; i < res.water.length; i += 8) {
    const py = res.water[i + 1];
    const topFlag = res.water[i + 6];
    if (topFlag === 1.0 && Math.abs(py - 41.88) < 1e-4) foundWaterTop = true;
  }
  assert.ok(foundWaterTop, 'Water top surface must be lowered to y + 0.88 with topFlag = 1.0');
});

// ===========================================================================
// 4. Main-Thread MC.MeshWorker Pool, Priority, Deduplication & Fallbacks
// ===========================================================================
suite('4. Main-Thread MC.MeshWorker Pool & Scheduling');

await test('2-worker pool processes jobs, preserves live buffers, deduplicates stale jobs, and tracks stats', async () => {
  const workerBundleCode = fs.readFileSync(path.join(DIST, 'assets', 'mesh_worker.min.js'), 'utf8');
  const dispatchLog = [];

  class AsyncMockWorker {
    constructor(url) {
      this.url = url;
      this.onmessage = null;
      this.onerror = null;
      this.terminated = false;
      this._sim = spawnSimulatedWorker(workerBundleCode, 'mock-worker');
      this._sim.setListener((ev) => {
        if (this.terminated) return;
        setTimeout(() => {
          if (!this.terminated && typeof this.onmessage === 'function') {
            this.onmessage({ data: ev.data });
          }
        }, 5);
      });
    }
    postMessage(msg, _transfer) {
      if (this.terminated) return;
      if (msg && msg.type === 'mesh') {
        dispatchLog.push({ jobId: msg.jobId, cx: msg.cx, cz: msg.cz });
      }
      setTimeout(() => {
        if (!this.terminated) this._sim.send(msg);
      }, 8);
    }
    terminate() {
      this.terminated = true;
    }
  }

  const { MC } = loadCoreMainThread({ Worker: AsyncMockWorker });
  const world = makeTestWorld(MC, 40, 1);

  const ok = MC.MeshWorker.init(MC.BLOCK_DEFS);
  assert.equal(ok, true, 'init() must succeed with Worker available');
  assert.equal(MC.MeshWorker.isAvailable(), true, 'isAvailable() must be true');
  assert.deepEqual({ ...MC.MeshWorker.getStats() }, { workers: 2, pending: 0, completed: 0, avgMs: 0 });

  const c00 = world.getChunk(0, 0);
  const c10 = world.getChunk(1, 0);
  const c01 = world.getChunk(0, 1);
  const c11 = world.getChunk(1, 1);

  // Enqueue 2 jobs to saturate both workers, then enqueue low-pri, duplicate stale job, and urgent job
  const p00 = MC.MeshWorker.requestMesh({ chunk: c00, world }, 0);
  const p10 = MC.MeshWorker.requestMesh({ chunk: c10, world }, 0);
  const p01Stale = MC.MeshWorker.requestMesh({ chunk: c01, world }, 1);
  const p01Fresh = MC.MeshWorker.requestMesh({ chunk: c01, world }, 1); // supersedes p01Stale!
  const p11Urgent = MC.MeshWorker.requestMesh({ chunk: c11, world }, 10); // highest priority!

  const [r00, r10, r01Stale, r01Fresh, r11Urgent] = await Promise.all([
    p00, p10, p01Stale, p01Fresh, p11Urgent,
  ]);

  assert.equal(r01Stale, null, 'Superseded queued job for same (cx,cz) must be canceled (resolve null)');
  assert.ok(r00 && r00.solid instanceof Float32Array && r00.solid.length > 0, 'Chunk (0,0) must return valid solid Float32Array');
  assert.ok(r10 && r10.solid instanceof Float32Array && r10.solid.length > 0, 'Chunk (1,0) must return valid solid Float32Array');
  assert.ok(r01Fresh && r01Fresh.solid instanceof Float32Array && r01Fresh.solid.length > 0, 'Fresh (0,1) job must return valid solid Float32Array');
  assert.ok(r11Urgent && r11Urgent.solid instanceof Float32Array && r11Urgent.solid.length > 0, 'Urgent (1,1) job must return valid solid Float32Array');

  // Verify live main-thread chunk arrays were NOT detached
  assert.equal(c00.blocks.byteLength, 16 * 128 * 16, 'Main-thread chunk.blocks must remain intact (not detached)');
  assert.equal(c00.light.byteLength, 16 * 128 * 16, 'Main-thread chunk.light must remain intact (not detached)');

  // Verify priority ordering: urgent (1,1) was dispatched before queued lower-priority (0,1)
  const idx11 = dispatchLog.findIndex((d) => d.cx === 1 && d.cz === 1);
  const idx01 = dispatchLog.findIndex((d) => d.cx === 0 && d.cz === 1);
  assert.ok(idx11 !== -1 && idx01 !== -1 && idx11 < idx01, `Urgent (1,1) should dispatch before lower-priority (0,1), got log: ${JSON.stringify(dispatchLog)}`);

  const stats = MC.MeshWorker.getStats();
  assert.equal(stats.workers, 2);
  assert.equal(stats.pending, 0);
  assert.equal(stats.completed, 4);
  assert.ok(typeof stats.avgMs === 'number' && stats.avgMs >= 0);

  MC.MeshWorker.terminate();
  assert.equal(MC.MeshWorker.isAvailable(), false);
});

await test('URL worker failure automatically falls back to Blob-URL worker', async () => {
  const blobSources = new Map();
  let blobId = 0;

  class MockBlob {
    constructor(parts, opts) {
      this.text = parts.join('');
      this.type = opts ? opts.type : '';
    }
  }

  const MockURL = {
    createObjectURL(blob) {
      const u = `blob:mock-${++blobId}`;
      blobSources.set(u, blob.text);
      return u;
    },
    revokeObjectURL(u) {
      blobSources.delete(u);
    },
  };

  class FailUrlAllowBlobWorker {
    constructor(url) {
      this.url = url;
      this.onmessage = null;
      this.onerror = null;
      this.terminated = false;
      if (!String(url).startsWith('blob:')) {
        // Simulate async 404 / script load failure on URL worker
        setTimeout(() => {
          if (!this.terminated && typeof this.onerror === 'function') {
            this.onerror({ preventDefault() {} });
          }
        }, 2);
        return;
      }
      const code = blobSources.get(url);
      this._sim = spawnSimulatedWorker(code, 'blob-worker');
      this._sim.setListener((ev) => {
        if (this.terminated) return;
        setTimeout(() => {
          if (!this.terminated && typeof this.onmessage === 'function') {
            this.onmessage({ data: ev.data });
          }
        }, 2);
      });
    }
    postMessage(msg) {
      if (this.terminated || !this._sim) return;
      setTimeout(() => {
        if (!this.terminated) this._sim.send(msg);
      }, 2);
    }
    terminate() {
      this.terminated = true;
    }
  }

  const { MC } = loadCoreMainThread({
    Worker: FailUrlAllowBlobWorker,
    Blob: MockBlob,
    URL: MockURL,
  });
  const world = makeTestWorld(MC, 40, 1);

  MC.MeshWorker.init(MC.BLOCK_DEFS);
  const mesh = await MC.MeshWorker.requestMesh({ chunk: world.getChunk(0, 0), world });
  assert.ok(mesh && mesh.solid instanceof Float32Array && mesh.solid.length > 0, 'Blob fallback worker must return valid solid geometry');
  assert.equal(MC.MeshWorker.isAvailable(), true, 'Pool should remain available via Blob fallback');
  MC.MeshWorker.terminate();
});

await test('graceful disabled mode when Worker is unavailable (Node / file:// without Blob)', async () => {
  const { MC } = loadCoreMainThread({ Worker: undefined });
  const world = makeTestWorld(MC, 40, 1);

  const ok = MC.MeshWorker.init(MC.BLOCK_DEFS);
  assert.equal(ok, false, 'init() must return false when Worker is unavailable');
  assert.equal(MC.MeshWorker.isAvailable(), false, 'isAvailable() must be false in disabled mode');
  assert.equal(MC.MeshWorker.getStats().workers, 0);

  const mesh = await MC.MeshWorker.requestMesh({ chunk: world.getChunk(0, 0), world });
  assert.ok(mesh && mesh.solid instanceof Float32Array && mesh.solid.length > 0, 'Disabled mode must still resolve cleanly via sync fallback');
});

// ===========================================================================
// Summary
// ===========================================================================
const passed = results.filter((r) => r.ok).length;
const failed = results.filter((r) => !r.ok).length;
process.stdout.write(`\n========================================\n`);
process.stdout.write(`Worker Meshing & Split Build: ${passed} passed, ${failed} failed\n`);
process.stdout.write(`========================================\n`);

if (failed > 0) {
  process.exit(1);
}
