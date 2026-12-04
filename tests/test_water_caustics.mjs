#!/usr/bin/env node
/**
 * OpenVoxel v4 — Underwater Caustics & Submerged Face Flag Test Suite
 *
 * Verifies:
 *   1. Dry underground caves below SEA_LEVEL filled with AIR (and/or LAVA) have 0%
 *      solid faces marked submerged.
 *   2. River/ocean beds with WATER above have 100% of water-touching top/side faces
 *      marked submerged = 1, while dry shore faces touching AIR have submerged = 0.
 *   3. A dry stone wall directly next to WATER has submerged = 1 on the WATER-facing
 *      side, submerged = 0 on the opposite AIR-facing side, and greedy meshing splits
 *      cleanly across a submerged/dry boundary on the same wall plane.
 *   4. Standalone src/mesh_worker.js matches MC.Mesher bit-for-bit on submerged flags.
 *   5. Float32 bit-23 packing preserves all 24 bits (blk, sky, tint15, submerged)
 *      losslessly across odd and even values.
 *   6. src/renderer.js TERRAIN_VS / TERRAIN_FS unpack bit 23 into vSubmerged and gate
 *      caustics on vSubmerged without leaking into dry caves below sea level.
 *
 * Usage: node tests/test_water_caustics.mjs
 */

import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT = path.resolve(__dirname, '..');
const SRC = path.join(ROOT, 'src');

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

function createSandbox() {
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
    performance: { now: () => performance.now() },
  };
  sandbox.window = sandbox;
  sandbox.self = sandbox;
  sandbox.globalThis = sandbox;
  sandbox.MC = {};
  return sandbox;
}

function loadMesherRuntime() {
  const sandbox = createSandbox();
  const ctx = vm.createContext(sandbox);
  for (const file of ['registry.js', 'noise.js', 'worldgen.js', 'lighting.js', 'world.js', 'mesher.js', 'mesh_worker.js']) {
    const code = fs.readFileSync(path.join(SRC, file), 'utf8');
    vm.runInContext(code, ctx, { filename: `src/${file}` });
  }
  return ctx.MC;
}

function makeEmptyWorld(MC, radius = 1) {
  const world = new MC.World(777);
  for (let cz = -radius; cz <= radius; cz++) {
    for (let cx = -radius; cx <= radius; cx++) {
      const blocks = new Uint8Array(16 * 128 * 16);
      const meta = new Uint8Array(16 * 128 * 16);
      const light = new Uint8Array(16 * 128 * 16);
      const biomes = new Uint8Array(16 * 16);
      biomes.fill(MC.BIOMES.PLAINS);
      // Bedrock floor at y=0
      for (let z = 0; z < 16; z++) {
        for (let x = 0; x < 16; x++) {
          blocks[(z << 4) | x] = MC.BLOCKS.BEDROCK;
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
  return world;
}

function relightAll(MC, world, radius = 1) {
  for (let cz = -radius; cz <= radius; cz++) {
    for (let cx = -radius; cx <= radius; cx++) {
      MC.Lighting.computeInitialLight(world, world.getChunk(cx, cz));
    }
  }
}

function extractQuads(verts, indices) {
  assert.equal(verts.length % 9, 0, 'Vertex buffer must have 9-float stride');
  assert.equal(indices.length % 6, 0, 'Index buffer must have 6 indices per quad');
  const quads = [];
  for (let i = 0; i < verts.length; i += 36) {
    const xs = [verts[i], verts[i + 9], verts[i + 18], verts[i + 27]];
    const ys = [verts[i + 1], verts[i + 10], verts[i + 19], verts[i + 28]];
    const zs = [verts[i + 2], verts[i + 11], verts[i + 20], verts[i + 29]];
    const faceDir = Math.round(verts[i + 6]);
    const packedLights = [
      Math.round(verts[i + 8]),
      Math.round(verts[i + 17]),
      Math.round(verts[i + 26]),
      Math.round(verts[i + 35]),
    ];
    const subBits = packedLights.map((p) => (p >>> 23) & 1);
    assert.ok(
      subBits.every((b) => b === subBits[0]),
      `All 4 vertices of a quad must share the same submerged bit, got ${JSON.stringify(subBits)}`
    );
    quads.push({
      minX: Math.min(...xs),
      maxX: Math.max(...xs),
      minY: Math.min(...ys),
      maxY: Math.max(...ys),
      minZ: Math.min(...zs),
      maxZ: Math.max(...zs),
      faceDir,
      submerged: subBits[0],
      packedLights,
    });
  }
  return quads;
}

function runStandaloneWorker(MC, world, cx, cz) {
  const chunk = world.getChunk(cx, cz);
  const blockTable = MC.MeshWorker.buildBlockTable(MC.BLOCK_DEFS);
  const engine = MC.MeshWorker._createWorkerEngine();
  engine.init(null, blockTable);

  const neighbors = new Array(9);
  for (let oz = -1; oz <= 1; oz++) {
    for (let ox = -1; ox <= 1; ox++) {
      if (ox === 0 && oz === 0) continue;
      const nc = world.getChunk(cx + ox, cz + oz);
      if (nc) {
        neighbors[(oz + 1) * 3 + (ox + 1)] = {
          blocks: new Uint8Array(nc.blocks),
          meta: new Uint8Array(nc.meta),
          light: new Uint8Array(nc.light),
          biomes: new Uint8Array(nc.biomes),
        };
      }
    }
  }

  return engine.mesh(null, {
    cx, cz,
    blocks: new Uint8Array(chunk.blocks),
    meta: new Uint8Array(chunk.meta),
    light: new Uint8Array(chunk.light),
    biomes: new Uint8Array(chunk.biomes),
    neighbors,
    smoothLighting: true,
  });
}

// ===========================================================================
// 1. Dry Underground Cave Below SEA_LEVEL
// ===========================================================================
suite('1. Dry Underground Cave Below SEA_LEVEL');

await test('dry stone cave at Y=40 (below SEA_LEVEL) has 0% submerged solid faces', () => {
  const MC = loadMesherRuntime();
  const BLK = MC.BLOCKS;
  const SEA_LEVEL = MC.CONST.SEA_LEVEL;
  assert.ok(40 < SEA_LEVEL, `Test cave Y=40 should be below SEA_LEVEL (${SEA_LEVEL})`);

  const world = makeEmptyWorld(MC, 1);

  // Fill chunk (0,0) and neighbors with solid stone up to Y=52
  for (let cz = -1; cz <= 1; cz++) {
    for (let cx = -1; cx <= 1; cx++) {
      const ch = world.getChunk(cx, cz);
      for (let y = 1; y <= 52; y++) {
        for (let z = 0; z < 16; z++) {
          for (let x = 0; x < 16; x++) {
            ch.blocks[(y << 8) | (z << 4) | x] = BLK.STONE;
          }
        }
      }
    }
  }

  // Carve dry underground cave cavity at Y=40..43 (below SEA_LEVEL=44)
  for (let y = 40; y <= 43; y++) {
    for (let z = 4; z <= 11; z++) {
      for (let x = 4; x <= 11; x++) {
        world.setBlock(x, y, z, BLK.AIR);
      }
    }
  }
  // Add a small open sky shaft so skylight leaks into the dry cave (reproduces the old caustic bug)
  for (let y = 44; y <= 52; y++) {
    world.setBlock(7, y, 7, BLK.AIR);
  }
  // Also place a lava block inside the cave to ensure LAVA never triggers water submerged flag
  world.setBlock(5, 40, 5, BLK.LAVA);

  relightAll(MC, world, 1);

  const chunk = world.getChunk(0, 0);
  const mesh = MC.Mesher.buildChunkMesh(world, chunk);
  const quads = extractQuads(mesh.solidVerts, mesh.solidIndices);

  const caveQuads = quads.filter((q) => q.maxY <= 44);
  assert.ok(caveQuads.length > 0, 'Dry underground cave must emit solid faces');
  const submergedCaveQuads = caveQuads.filter((q) => q.submerged === 1);
  assert.equal(
    submergedCaveQuads.length,
    0,
    `Expected 0% of dry cave faces to be submerged, found ${submergedCaveQuads.length}/${caveQuads.length}`
  );

  // Verify standalone mesh_worker parity
  const workerMesh = runStandaloneWorker(MC, world, 0, 0);
  assert.deepEqual(Array.from(workerMesh.solidVerts), Array.from(mesh.solidVerts), 'mesh_worker solidVerts must match mesher bit-for-bit');
});

// ===========================================================================
// 2. River / Ocean Bed With Water Above & Dry Shore
// ===========================================================================
suite('2. River/Ocean Bed With Water Above & Dry Shore');

await test('riverbed at Y=55 touching WATER has submerged=1 while dry shore touching AIR has submerged=0', () => {
  const MC = loadMesherRuntime();
  const BLK = MC.BLOCKS;
  const world = makeEmptyWorld(MC, 1);

  // Build terrain basin at Y=55 with water at Y=56..57 in x=2..9, z=2..13, and dry shore at x=10..14
  for (let z = 0; z < 16; z++) {
    for (let x = 0; x < 16; x++) {
      for (let y = 1; y <= 55; y++) {
        world.setBlock(x, y, z, y === 55 ? BLK.SAND : BLK.STONE);
      }
      if (x >= 2 && x <= 9 && z >= 2 && z <= 13) {
        world.setBlock(x, 56, z, BLK.WATER);
        world.setBlock(x, 57, z, BLK.WATER);
      } else {
        world.setBlock(x, 56, z, BLK.DIRT);
        world.setBlock(x, 57, z, BLK.GRASS);
      }
    }
  }

  relightAll(MC, world, 1);
  const chunk = world.getChunk(0, 0);
  const mesh = MC.Mesher.buildChunkMesh(world, chunk);
  const quads = extractQuads(mesh.solidVerts, mesh.solidIndices);

  // Bed top faces (+Y, faceDir=0) at plane y=56 inside x=2..9, z=2..13 touch WATER above
  const bedTopQuads = quads.filter(
    (q) => q.faceDir === 0 && q.minY === 56 && q.maxY === 56 && q.minX >= 2 && q.maxX <= 10 && q.minZ >= 2 && q.maxZ <= 14
  );
  assert.ok(bedTopQuads.length > 0, 'Riverbed under WATER must emit +Y top faces');
  assert.ok(
    bedTopQuads.every((q) => q.submerged === 1),
    'All riverbed top faces touching WATER must have submerged=1'
  );

  // Shore bank side faces facing -X (faceDir=3) at plane x=10, y=56..58, z=2..14 touch WATER
  const submergedBankQuads = quads.filter(
    (q) => q.faceDir === 3 && q.minX === 10 && q.maxX === 10 && q.minY >= 56 && q.maxY <= 58 && q.minZ >= 2 && q.maxZ <= 14
  );
  assert.ok(submergedBankQuads.length > 0, 'Shore bank facing WATER must emit -X side faces');
  assert.ok(
    submergedBankQuads.every((q) => q.submerged === 1),
    'All shore bank side faces touching WATER must have submerged=1'
  );

  // Dry shore top faces (+Y, faceDir=0) at plane y=58 touch AIR above
  const dryShoreTopQuads = quads.filter(
    (q) => q.faceDir === 0 && q.minY === 58 && q.maxY === 58
  );
  assert.ok(dryShoreTopQuads.length > 0, 'Dry shore must emit +Y top faces at y=58');
  assert.ok(
    dryShoreTopQuads.every((q) => q.submerged === 0),
    'All dry shore top faces touching AIR must have submerged=0'
  );

  // Verify standalone mesh_worker parity
  const workerMesh = runStandaloneWorker(MC, world, 0, 0);
  assert.deepEqual(Array.from(workerMesh.solidVerts), Array.from(mesh.solidVerts), 'mesh_worker solidVerts must match mesher bit-for-bit');
});

// ===========================================================================
// 3. Dry Stone Wall Directly Next to Water + Greedy Split Boundary
// ===========================================================================
suite('3. Stone Wall Adjacent to Water & Greedy Merge Split');

await test('wall side facing WATER has submerged=1, opposite dry side facing AIR has submerged=0, and greedy mesh splits at waterline', () => {
  const MC = loadMesherRuntime();
  const BLK = MC.BLOCKS;
  const world = makeEmptyWorld(MC, 1);

  // Flat stone floor at y=39
  for (let z = 0; z < 16; z++) {
    for (let x = 0; x < 16; x++) {
      world.setBlock(x, 39, z, BLK.STONE);
    }
  }

  // 1-block-thick stone wall at x=8, y=40..43, z=4..11
  for (let y = 40; y <= 43; y++) {
    for (let z = 4; z <= 11; z++) {
      world.setBlock(8, y, z, BLK.STONE);
    }
  }

  // Place WATER on the -X side (x=7) ONLY for z=4..7 and y=40..41 (leaving z=8..11 and y=42..43 dry AIR)
  for (let y = 40; y <= 41; y++) {
    for (let z = 4; z <= 7; z++) {
      world.setBlock(7, y, z, BLK.WATER);
    }
  }

  relightAll(MC, world, 1);
  const chunk = world.getChunk(0, 0);
  const mesh = MC.Mesher.buildChunkMesh(world, chunk);
  const quads = extractQuads(mesh.solidVerts, mesh.solidIndices);

  // -X side of wall (faceDir=3, x=8) in submerged region (z=4..8, y=40..42)
  const wetWallQuads = quads.filter(
    (q) => q.faceDir === 3 && q.minX === 8 && q.maxX === 8 && q.minZ >= 4 && q.maxZ <= 8 && q.minY >= 40 && q.maxY <= 42
  );
  assert.ok(wetWallQuads.length > 0, 'Wall side touching WATER must emit -X quads');
  assert.ok(
    wetWallQuads.every((q) => q.submerged === 1),
    'All wall faces directly touching WATER must have submerged=1'
  );

  // -X side of same wall in dry AIR region (z=8..12 or y=42..44)
  const drySameSideQuads = quads.filter(
    (q) => q.faceDir === 3 && q.minX === 8 && q.maxX === 8 && (q.minZ >= 8 || q.minY >= 42)
  );
  assert.ok(drySameSideQuads.length > 0, 'Dry portion of same wall side must emit separate quads');
  assert.ok(
    drySameSideQuads.every((q) => q.submerged === 0),
    'Dry portion of same wall side touching AIR must have submerged=0 (never merged with submerged faces)'
  );

  // Ensure no single -X wall quad spans across the wet/dry boundary (z=8 or y=42)
  const crossingQuads = quads.filter(
    (q) => q.faceDir === 3 && q.minX === 8 && q.maxX === 8 && (
      (q.minZ < 8 && q.maxZ > 8 && q.minY < 42) ||
      (q.minY < 42 && q.maxY > 42 && q.minZ < 8)
    )
  );
  assert.equal(crossingQuads.length, 0, 'Greedy mesher must not merge submerged faces with dry faces');

  // Opposite +X side of wall (faceDir=2, x=9) touches AIR everywhere
  const oppositeDrySideQuads = quads.filter(
    (q) => q.faceDir === 2 && q.minX === 9 && q.maxX === 9 && q.minY >= 40 && q.maxY <= 44
  );
  assert.ok(oppositeDrySideQuads.length > 0, 'Opposite dry side of wall must emit +X quads');
  assert.ok(
    oppositeDrySideQuads.every((q) => q.submerged === 0),
    'Opposite dry side of wall touching AIR must have submerged=0'
  );

  // Top of wall (+Y, faceDir=0, y=44) touches AIR
  const wallTopQuads = quads.filter(
    (q) => q.faceDir === 0 && q.minY === 44 && q.maxY === 44
  );
  assert.ok(wallTopQuads.length > 0, 'Wall top must emit +Y quads');
  assert.ok(
    wallTopQuads.every((q) => q.submerged === 0),
    'Wall top facing AIR must have submerged=0'
  );

  // Verify standalone mesh_worker parity
  const workerMesh = runStandaloneWorker(MC, world, 0, 0);
  assert.deepEqual(Array.from(workerMesh.solidVerts), Array.from(mesh.solidVerts), 'mesh_worker solidVerts must match mesher bit-for-bit');
});

// ===========================================================================
// 4. Float32 24-Bit Packed Light/Tint/Submerged Lossless Round-Trip
// ===========================================================================
suite('4. Float32 Bit-23 Packing Precision');

await test('aLight bit 23 preserves blk, sky, tint15, and submerged across all edge values including odd lights', () => {
  const f32 = new Float32Array(1);
  const tintCases = [0, 1, 0x2F12, 0x5555, 0x7FFF];
  const lightCases = [0, 1, 7, 15, 0xD0, 0xD1, 0xDF, 0xF0, 0xF1, 0xFF];

  for (const submerged of [0, 1]) {
    for (const tint15 of tintCases) {
      for (const pl8 of lightCases) {
        const packed = (submerged << 23) | ((tint15 & 0x7FFF) << 8) | (pl8 & 255);
        f32[0] = packed;
        const decoded = Math.round(f32[0]);
        assert.equal(decoded, packed, `Float32 round-trip failed for packed=0x${packed.toString(16)}`);
        assert.equal((decoded >> 23) & 1, submerged, 'submerged bit mismatch');
        assert.equal((decoded >> 8) & 0x7FFF, tint15, 'tint15 mismatch');
        assert.equal((decoded >> 4) & 15, (pl8 >> 4) & 15, 'skyLight mismatch');
        assert.equal(decoded & 15, pl8 & 15, 'blkLight mismatch');
      }
    }
  }
});

// ===========================================================================
// 5. Renderer Shader Gating & Compilation Structure
// ===========================================================================
suite('5. Renderer Shader Source Gating (src/renderer.js)');

await test('TERRAIN_VS and TERRAIN_FS unpack vSubmerged and gate Voronoi caustics cleanly', () => {
  const rendererSrc = fs.readFileSync(path.join(SRC, 'renderer.js'), 'utf8');

  const vsMatch = rendererSrc.match(/var\s+TERRAIN_VS\s*=\s*\[([\s\S]*?)\]\.join\('\\n'\);/);
  const fsMatch = rendererSrc.match(/var\s+TERRAIN_FS\s*=\s*\[([\s\S]*?)\]\.join\('\\n'\);/);
  assert.ok(vsMatch, 'TERRAIN_VS must exist in src/renderer.js');
  assert.ok(fsMatch, 'TERRAIN_FS must exist in src/renderer.js');

  const vsCode = vm.runInNewContext(`[${vsMatch[1]}].join('\\n')`);
  const fsCode = vm.runInNewContext(`[${fsMatch[1]}].join('\\n')`);

  // Verify GLSL ES 3.00 vertex shader unpacks bit 23 safely using round(aLight)
  assert.ok(vsCode.includes('#version 300 es'), 'TERRAIN_VS must target GLSL ES 3.00');
  assert.ok(vsCode.includes('out float vSubmerged;'), 'TERRAIN_VS must declare out float vSubmerged');
  assert.ok(vsCode.includes('int(round(aLight))'), 'TERRAIN_VS must decode aLight via int(round(aLight)) to avoid float32 ULP rounding on bit 23');
  assert.ok(!vsCode.includes('floor(aLight + 0.5)'), 'TERRAIN_VS must not use floor(aLight + 0.5) which corrupts odd aLight with bit 23 set');
  assert.ok(/vSubmerged\s*=\s*float\(\(packed\s*>>\s*23\)\s*&\s*1\);/.test(vsCode), 'TERRAIN_VS must extract bit 23 into vSubmerged');

  // Verify GLSL ES 3.00 fragment shader declares vSubmerged and gates caustics on it
  assert.ok(fsCode.includes('#version 300 es'), 'TERRAIN_FS must target GLSL ES 3.00');
  assert.ok(fsCode.includes('in float vSubmerged;'), 'TERRAIN_FS must declare in float vSubmerged');
  assert.ok(/if\s*\([^)]*vSubmerged\s*>\s*0\.5[^)]*\)/.test(fsCode), 'TERRAIN_FS must gate caustic branch on vSubmerged > 0.5');
  assert.ok(/cStrength\s*=\s*vSubmerged\s*\*/.test(fsCode), 'TERRAIN_FS must multiply cStrength by vSubmerged');
  assert.ok(fsCode.includes('causticVoronoi'), 'TERRAIN_FS must retain causticVoronoi for genuinely submerged terrain');

  // Verify balanced braces in both shaders
  for (const [name, src] of [['TERRAIN_VS', vsCode], ['TERRAIN_FS', fsCode]]) {
    let depth = 0;
    for (const ch of src) {
      if (ch === '{') depth++;
      else if (ch === '}') depth--;
      assert.ok(depth >= 0, `${name} has unmatched closing brace`);
    }
    assert.equal(depth, 0, `${name} has unclosed brace`);
  }
});

// ===========================================================================
// Summary
// ===========================================================================
const passed = results.filter((r) => r.ok).length;
const failed = results.filter((r) => !r.ok).length;
process.stdout.write(`\n========================================\n`);
process.stdout.write(`Water Caustics Tests: ${passed} passed, ${failed} failed\n`);
process.stdout.write(`========================================\n`);

if (failed > 0) {
  process.exit(1);
}
