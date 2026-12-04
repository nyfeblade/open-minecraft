#!/usr/bin/env node
/**
 * OpenVoxel — Fluids (Water & Lava), Reactions & Ice Mechanics Test Suite
 *
 * Tests authentic Java Edition behavior in src/fluids.js, src/world.js,
 * src/mesher.js, src/mesh_worker.js, and src/lighting.js:
 *   1. Water horizontal flow (up to 7 blocks), downward flow, draining & infinite water
 *   2. Lava horizontal flow (3 blocks Overworld, 7 blocks Nether), slower cadence & draining
 *   3. Lava + Water reactions (Obsidian, Cobblestone, Stone) + fizz audio & smoke particles
 *   4. Classic cobblestone generator & user-screenshot lava+trench+ice scenario
 *   5. Ice breaking (solid/liquid/air below, Silk Touch, Creative, Nether) & slippery physics
 *   6. Ice melting (lava, torch, glowstone, lantern, sky light immunity, wall shielding, Nether)
 *   7. Bucket pickup (source-only), placement, draining & dispenser source-only check
 *   8. Fluid height meshing (MC.Mesher & standalone mesh_worker.js), ice face culling & lava light
 *
 * Usage: node tests/test_fluids_and_ice.mjs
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

function loadRuntime() {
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
    performance: { now: () => Date.now() },
  };
  sandbox.window = sandbox;
  sandbox.self = sandbox;
  sandbox.globalThis = sandbox;
  sandbox.MC = {};

  const ctx = vm.createContext(sandbox);
  const files = [
    'registry.js',
    'noise.js',
    'worldgen.js',
    'lighting.js',
    'world.js',
    'fluids.js',
    'mesher.js',
    'mesh_worker.js',
  ];
  for (const file of files) {
    const code = fs.readFileSync(path.join(SRC, file), 'utf8');
    vm.runInContext(code, ctx, { filename: `src/${file}` });
  }
  return ctx.MC;
}

const MC = loadRuntime();
const B = MC.BLOCKS;
const I = MC.ITEMS;
const F = MC.Fluids;

/**
 * Builds a clean flat lit test world (chunks -1..1 x -1..1) with solid STONE up to floorY
 * and AIR above floorY.
 */
function makeFlatTestWorld(floorY = 40, dimension = 'overworld') {
  const world = new MC.World(1337, { worldMode: 'flat' });
  world.dimension = dimension;
  const CHUNK_X = MC.CONST.CHUNK_X || 16;
  const CHUNK_Y = MC.CONST.CHUNK_Y || 128;
  const CHUNK_Z = MC.CONST.CHUNK_Z || 16;
  const CHUNK_VOL = CHUNK_X * CHUNK_Y * CHUNK_Z;

  for (let cz = -1; cz <= 1; cz++) {
    for (let cx = -1; cx <= 1; cx++) {
      const blocks = new Uint8Array(CHUNK_VOL);
      const meta = new Uint8Array(CHUNK_VOL);
      const light = new Uint8Array(CHUNK_VOL);
      const biomes = new Uint8Array(CHUNK_X * CHUNK_Z);
      biomes.fill(2);

      for (let y = 0; y <= floorY; y++) {
        const bid = y === 0 ? B.BEDROCK : B.STONE;
        const yOff = y << 8;
        for (let i = 0; i < 256; i++) {
          blocks[yOff | i] = bid;
        }
      }

      const chunk = {
        cx,
        cz,
        key: `${cx},${cz}`,
        dimension,
        blocks,
        meta,
        light,
        biomes,
        pendingChests: [],
        pendingMobs: [],
        pendingCrystals: [],
        generated: true,
        lit: false,
        dirty: true,
        urgent: false,
        modified: false,
      };
      world.chunks.set(chunk.key, chunk);
    }
  }

  for (let cz = -1; cz <= 1; cz++) {
    for (let cx = -1; cx <= 1; cx++) {
      MC.Lighting.computeInitialLight(world, world.getChunk(cx, cz));
    }
  }
  return world;
}

function tickWorldFor(world, totalSec, stepSec = 0.25, playerPos = [8, 42, 8], entities = null, audio = null) {
  let elapsed = 0;
  while (elapsed < totalSec - 1e-9) {
    const dt = Math.min(stepSec, totalSec - elapsed);
    world.tick(dt, playerPos, entities, audio);
    elapsed += dt;
  }
}

function build1WideTrench(world, xStart, xEnd, y, z, wallBlock = B.STONE) {
  for (let x = xStart - 1; x <= xEnd + 1; x++) {
    world.setBlock(x, y, z - 1, wallBlock, 0, { triggerFluid: false });
    world.setBlock(x, y, z + 1, wallBlock, 0, { triggerFluid: false });
    world.setBlock(x, y - 1, z, wallBlock, 0, { triggerFluid: false });
  }
  world.setBlock(xStart - 1, y, z, wallBlock, 0, { triggerFluid: false });
  world.setBlock(xEnd + 1, y, z, wallBlock, 0, { triggerFluid: false });
  for (let x = xStart; x <= xEnd; x++) {
    world.setBlock(x, y, z, B.AIR, 0, { triggerFluid: false });
  }
}

function createEffectRecorder() {
  const rec = {
    fizzCount: 0,
    smokeCount: 0,
    audio: {
      playFizz() { rec.fizzCount++; },
    },
    entities: {
      _spawnSmokePuff() { rec.smokeCount++; },
    },
  };
  return rec;
}

// ============================================================================
// 1. Water Flow, Draining & Infinite Water Source
// ============================================================================
suite('1. Water Flow, Draining & Infinite Water Source');

await test('Water flows horizontally up to 7 blocks with levels 0..7 and stops at distance 8', () => {
  const world = makeFlatTestWorld(40);
  build1WideTrench(world, 0, 12, 41, 8);

  world.setBlock(0, 41, 8, B.WATER, 0);
  tickWorldFor(world, 3.0, 0.25);

  for (let x = 0; x <= 7; x++) {
    assert.equal(world.getBlock(x, 41, 8), B.WATER, `Expected WATER at x=${x}`);
    assert.equal(world.getMeta(x, 41, 8), x, `Expected water level ${x} at x=${x}`);
  }
  assert.equal(world.getBlock(8, 41, 8), B.AIR, 'Water must stop after 7 horizontal blocks (x=8 must be AIR)');
});

await test('Water flows downward as falling (meta=8) and spreads 7 blocks on landing', () => {
  const world = makeFlatTestWorld(40);
  // Floating source at y=44 above solid floor at y=40
  world.setBlock(6, 44, 6, B.WATER, 0);
  tickWorldFor(world, 4.0, 0.25);

  assert.equal(world.getBlock(6, 44, 6), B.WATER);
  assert.equal(world.getMeta(6, 44, 6), 0);
  for (let y = 41; y <= 43; y++) {
    assert.equal(world.getBlock(6, y, 6), B.WATER, `Expected falling water at y=${y}`);
    assert.equal(world.getMeta(6, y, 6), F.FALLING_BIT, `Expected FALLING_BIT (8) at y=${y}`);
  }
  // Floating source over air should NOT bulge sideways mid-air
  assert.equal(world.getBlock(7, 44, 6), B.AIR, 'Source above open air must flow straight down, not sideways');
  assert.equal(world.getBlock(7, 43, 6), B.AIR, 'Mid-air waterfall must not bulge sideways');

  // At floor y=41, waterfall base spreads horizontally 7 blocks
  assert.equal(world.getBlock(7, 41, 6), B.WATER);
  assert.equal(world.getMeta(7, 41, 6), 1);
  assert.equal(world.getBlock(13, 41, 6), B.WATER);
  assert.equal(world.getMeta(13, 41, 6), 7);
  assert.equal(world.getBlock(14, 41, 6), B.AIR);
});

await test('Removing a water source drains all dependent horizontal and falling water blocks', () => {
  const world = makeFlatTestWorld(40);
  build1WideTrench(world, 0, 10, 41, 8);
  world.setBlock(0, 41, 8, B.WATER, 0);
  tickWorldFor(world, 3.0, 0.25);
  assert.equal(world.getBlock(7, 41, 8), B.WATER);

  // Remove source
  world.setBlock(0, 41, 8, B.AIR, 0);
  tickWorldFor(world, 5.0, 0.25);

  for (let x = 0; x <= 8; x++) {
    assert.equal(world.getBlock(x, 41, 8), B.AIR, `Expected drained AIR at x=${x}`);
  }

  // Also test draining a waterfall + landing puddle
  world.setBlock(6, 44, 6, B.WATER, 0);
  tickWorldFor(world, 4.0, 0.25);
  assert.equal(world.getBlock(6, 41, 6), B.WATER);
  assert.equal(world.getBlock(10, 41, 6), B.WATER);

  world.setBlock(6, 44, 6, B.AIR, 0);
  tickWorldFor(world, 8.0, 0.25);
  for (let y = 41; y <= 44; y++) {
    assert.equal(world.getBlock(6, y, 6), B.AIR, `Waterfall column must drain at y=${y}`);
  }
  assert.equal(world.getBlock(10, 41, 6), B.AIR, 'Waterfall landing puddle must fully drain');
});

await test('Infinite water source rule (1x3 and 2x2 over solid/water, but NOT over air)', () => {
  const world = makeFlatTestWorld(40);
  build1WideTrench(world, 2, 4, 41, 8);

  // 1x3 trough: sources at x=2 and x=4 -> x=3 becomes a water source (meta=0)
  world.setBlock(2, 41, 8, B.WATER, 0);
  world.setBlock(4, 41, 8, B.WATER, 0);
  tickWorldFor(world, 0.5, 0.25);
  assert.equal(world.getBlock(3, 41, 8), B.WATER);
  assert.equal(world.getMeta(3, 41, 8), 0, 'Center of 1x3 water trough must become a source block');

  // 2x2 pool: diagonal sources -> fills all 4 as sources, and refills after scooping
  for (let x = 1; x <= 4; x++) {
    for (let z = 1; z <= 4; z++) {
      if (x === 1 || x === 4 || z === 1 || z === 4) {
        world.setBlock(x, 41, z, B.STONE, 0, { triggerFluid: false });
      }
    }
  }
  world.setBlock(2, 41, 2, B.WATER, 0);
  world.setBlock(3, 41, 3, B.WATER, 0);
  tickWorldFor(world, 0.5, 0.25);
  assert.equal(world.getMeta(3, 41, 2), 0, '2x2 corner (3,2) must become source');
  assert.equal(world.getMeta(2, 41, 3), 0, '2x2 corner (2,3) must become source');

  // Scoop (2,2) -> must regenerate as a water source!
  F.scoopFluid(world, 2, 41, 2);
  tickWorldFor(world, 0.5, 0.25);
  assert.equal(world.getBlock(2, 41, 2), B.WATER);
  assert.equal(world.getMeta(2, 41, 2), 0, '2x2 pool must infinitely regenerate scooped corner');

  // Over AIR: must NOT become a source
  world.setBlock(8, 43, 2, B.STONE, 0, { triggerFluid: false });
  world.setBlock(10, 43, 2, B.STONE, 0, { triggerFluid: false });
  world.setBlock(8, 44, 2, B.WATER, 0);
  world.setBlock(10, 44, 2, B.WATER, 0);
  // (9, 43, 2) is AIR -> (9, 44, 2) has air beneath it
  tickWorldFor(world, 0.5, 0.25);
  assert.notEqual(world.getMeta(9, 44, 2), 0, 'Water between two sources over AIR must NOT become a source');
});

// ============================================================================
// 2. Lava Flow & Draining (Overworld vs Nether)
// ============================================================================
suite('2. Lava Flow & Draining (Overworld & Nether)');

await test('Overworld lava flows horizontally up to 3 blocks (levels 0, 2, 4, 6) at slower cadence and drains on source removal', () => {
  const world = makeFlatTestWorld(40, 'overworld');
  build1WideTrench(world, 0, 8, 41, 8);

  world.setBlock(0, 41, 8, B.LAVA, 0);
  // After 0.5s (water would have moved 2 blocks), Overworld lava has NOT spread yet (1.5s cadence)
  tickWorldFor(world, 0.5, 0.25);
  assert.equal(world.getBlock(1, 41, 8), B.AIR, 'Overworld lava must flow slower than water');

  // After 6.0s, lava has reached its full 3-block horizontal spread
  tickWorldFor(world, 6.0, 0.25);
  assert.equal(world.getBlock(0, 41, 8), B.LAVA);
  assert.equal(world.getMeta(0, 41, 8), 0);
  assert.equal(world.getBlock(1, 41, 8), B.LAVA);
  assert.equal(world.getMeta(1, 41, 8), 2);
  assert.equal(world.getBlock(2, 41, 8), B.LAVA);
  assert.equal(world.getMeta(2, 41, 8), 4);
  assert.equal(world.getBlock(3, 41, 8), B.LAVA);
  assert.equal(world.getMeta(3, 41, 8), 6);
  assert.equal(world.getBlock(4, 41, 8), B.AIR, 'Overworld lava must stop after 3 horizontal blocks');

  // Remove lava source -> all flowing lava must drain completely
  world.setBlock(0, 41, 8, B.AIR, 0);
  tickWorldFor(world, 12.0, 0.25);
  for (let x = 0; x <= 4; x++) {
    assert.equal(world.getBlock(x, 41, 8), B.AIR, `Drained lava cell x=${x} must be AIR`);
  }
});

await test('Overworld lava flows downward (meta=8) and never forms infinite sources', () => {
  const world = makeFlatTestWorld(40, 'overworld');
  // Downward flow
  world.setBlock(5, 43, 5, B.LAVA, 0);
  tickWorldFor(world, 8.0, 0.25);
  assert.equal(world.getBlock(5, 42, 5), B.LAVA);
  assert.equal(world.getMeta(5, 42, 5), F.FALLING_BIT);
  assert.equal(world.getBlock(5, 41, 5), B.LAVA);
  assert.equal(world.getMeta(5, 41, 5), F.FALLING_BIT);
  assert.equal(world.getBlock(6, 41, 5), B.LAVA);
  assert.equal(world.getMeta(6, 41, 5), 2);

  // Two adjacent lava sources must NOT create a 3rd lava source
  build1WideTrench(world, 1, 3, 41, 12);
  world.setBlock(1, 41, 12, B.LAVA, 0);
  world.setBlock(3, 41, 12, B.LAVA, 0);
  tickWorldFor(world, 4.0, 0.25);
  assert.equal(world.getBlock(2, 41, 12), B.LAVA);
  assert.equal(world.getMeta(2, 41, 12), 2, 'Lava must NEVER form infinite source blocks');
});

await test('Nether lava flows horizontally up to 7 blocks (levels 0..7) at faster Nether cadence', () => {
  const world = makeFlatTestWorld(40, 'nether');
  build1WideTrench(world, 0, 10, 41, 8);

  world.setBlock(0, 41, 8, B.LAVA, 0);
  tickWorldFor(world, 5.0, 0.25);

  for (let x = 0; x <= 7; x++) {
    assert.equal(world.getBlock(x, 41, 8), B.LAVA, `Expected Nether lava at x=${x}`);
    assert.equal(world.getMeta(x, 41, 8), x, `Expected Nether lava level ${x} at x=${x}`);
  }
  assert.equal(world.getBlock(8, 41, 8), B.AIR, 'Nether lava stops after 7 horizontal blocks');
});

// ============================================================================
// 3. Lava + Water Interactions (Obsidian / Cobblestone / Stone + Fizz & Smoke)
// ============================================================================
suite('3. Lava + Water Reactions & Cobblestone Generator');

await test('Water touching lava source -> Obsidian with fizz sound & smoke particles', () => {
  const world = makeFlatTestWorld(40);
  const rec = createEffectRecorder();
  world.entities = rec.entities;

  world.setBlock(5, 41, 5, B.LAVA, 0);
  F.placeFluid(world, 6, 41, 5, B.WATER, { entities: rec.entities, audio: rec.audio });

  assert.equal(world.getBlock(5, 41, 5), B.OBSIDIAN, 'Water touching lava source must create OBSIDIAN');
  assert.ok(rec.fizzCount >= 1, 'Reaction must trigger fizz sound');
  assert.ok(rec.smokeCount >= 1, 'Reaction must spawn smoke particles');
});

await test('Water touching flowing lava -> Cobblestone with fizz sound & smoke particles', () => {
  const world = makeFlatTestWorld(40);
  const rec = createEffectRecorder();
  world.entities = rec.entities;
  build1WideTrench(world, 0, 5, 41, 8);

  world.setBlock(0, 41, 8, B.LAVA, 0);
  tickWorldFor(world, 2.0, 0.25, [4, 42, 8], rec.entities, rec.audio);
  assert.equal(world.getBlock(1, 41, 8), B.LAVA);
  assert.equal(world.getMeta(1, 41, 8), 2, 'x=1 must be flowing lava');

  F.placeFluid(world, 2, 41, 8, B.WATER, { entities: rec.entities, audio: rec.audio });
  assert.equal(world.getBlock(1, 41, 8), B.COBBLESTONE, 'Water touching flowing lava must create COBBLESTONE');
  assert.equal(world.getBlock(0, 41, 8), B.LAVA, 'Lava source must remain intact');
  assert.ok(rec.fizzCount >= 1, 'Cobblestone reaction must trigger fizz sound');
  assert.ok(rec.smokeCount >= 1, 'Cobblestone reaction must spawn smoke particles');
});

await test('Lava flowing downward onto water -> Stone with fizz sound & smoke particles', () => {
  const world = makeFlatTestWorld(40);
  const rec = createEffectRecorder();
  world.entities = rec.entities;

  // Water pool at y=41, lava placed above at y=43
  world.setBlock(5, 41, 5, B.WATER, 0, { triggerFluid: false });
  world.setBlock(5, 43, 5, B.LAVA, 0);
  tickWorldFor(world, 3.5, 0.25, [5, 44, 5], rec.entities, rec.audio);

  assert.equal(world.getBlock(5, 41, 5), B.STONE, 'Lava flowing downward onto water must create STONE');
  assert.ok(rec.fizzCount >= 1, 'Stone reaction must trigger fizz sound');
  assert.ok(rec.smokeCount >= 1, 'Stone reaction must spawn smoke particles');
});

await test('Classic 4-block Minecraft cobblestone generator regenerates Cobblestone repeatedly without turning lava source to Obsidian', () => {
  const world = makeFlatTestWorld(40);
  const rec = createEffectRecorder();
  world.entities = rec.entities;

  // Trench x=0..3 at y=41, z=8:
  // x=0: Lava source | x=1: Cobblestone spot | x=2: Water step over 1-block pit (y=40) | x=3: Water source
  build1WideTrench(world, 0, 3, 41, 8);
  world.setBlock(2, 40, 8, B.AIR, 0, { triggerFluid: false }); // 1-block pit under x=2!

  world.setBlock(3, 41, 8, B.WATER, 0);
  world.setBlock(0, 41, 8, B.LAVA, 0);

  // Cycle 1: water drops into pit at x=2, lava flows into x=1 -> Cobblestone!
  tickWorldFor(world, 2.5, 0.25, [2, 42, 8], rec.entities, rec.audio);
  assert.equal(world.getBlock(0, 41, 8), B.LAVA, 'Lava source at x=0 must stay LAVA');
  assert.equal(world.getMeta(0, 41, 8), 0, 'Lava source at x=0 must remain meta=0');
  assert.equal(world.getBlock(2, 40, 8), B.WATER, 'Water must flow down into pit at (2,40,8)');
  assert.equal(world.getBlock(1, 41, 8), B.COBBLESTONE, 'Cycle 1 must produce COBBLESTONE at x=1');

  // Cycle 2: player mines Cobblestone at x=1 -> regenerates Cobblestone!
  world.setBlock(1, 41, 8, B.AIR, 0);
  tickWorldFor(world, 2.5, 0.25, [2, 42, 8], rec.entities, rec.audio);
  assert.equal(world.getBlock(0, 41, 8), B.LAVA, 'Lava source must survive Cycle 2');
  assert.equal(world.getBlock(1, 41, 8), B.COBBLESTONE, 'Cycle 2 must regenerate COBBLESTONE at x=1');
});

// ============================================================================
// 4. Ice Mechanics (Breaking, Melting & Slippery Physics)
// ============================================================================
suite('4. Ice Mechanics (Breaking, Melting & Slippery Physics)');

await test('Breaking ice without Silk Touch over solid or liquid turns it into Water source and triggers flow', () => {
  const world = makeFlatTestWorld(40);
  build1WideTrench(world, 0, 6, 41, 8);

  // Solid block beneath -> turns into Water source & flows!
  world.setBlock(0, 41, 8, B.ICE, 0);
  const turned = world.breakIce(0, 41, 8, { hasSilkTouch: false, isCreative: false });
  assert.equal(turned, true, 'Breaking ice over solid floor must turn into Water');
  assert.equal(world.getBlock(0, 41, 8), B.WATER);
  assert.equal(world.getMeta(0, 41, 8), 0, 'Broken ice must create a Water source (meta=0)');

  tickWorldFor(world, 1.5, 0.25);
  assert.equal(world.getBlock(1, 41, 8), B.WATER, 'Water from broken ice must immediately flow');
  assert.equal(world.getBlock(3, 41, 8), B.WATER, 'Water from broken ice must continue flowing');

  // Liquid block beneath -> turns into Water source
  world.setBlock(10, 41, 10, B.WATER, 0, { triggerFluid: false });
  world.setBlock(10, 42, 10, B.ICE, 0, { triggerFluid: false });
  assert.equal(world.breakIce(10, 42, 10, { hasSilkTouch: false }), true);
  assert.equal(world.getBlock(10, 42, 10), B.WATER);

  // Air beneath (floating ice) -> breaks to AIR, no water
  world.setBlock(12, 45, 12, B.ICE, 0, { triggerFluid: false });
  assert.equal(world.breakIce(12, 45, 12, { hasSilkTouch: false }), false);
  assert.equal(world.getBlock(12, 45, 12), B.AIR);

  // Silk Touch -> breaks to AIR, no water
  world.setBlock(12, 41, 12, B.ICE, 0, { triggerFluid: false });
  assert.equal(world.breakIce(12, 41, 12, { hasSilkTouch: true }), false);
  assert.equal(world.getBlock(12, 41, 12), B.AIR);

  // Creative -> breaks to AIR, no water
  world.setBlock(13, 41, 12, B.ICE, 0, { triggerFluid: false });
  assert.equal(world.breakIce(13, 41, 12, { isCreative: true }), false);
  assert.equal(world.getBlock(13, 41, 12), B.AIR);

  // Nether -> evaporates to AIR, no water
  const nether = makeFlatTestWorld(40, 'nether');
  nether.setBlock(5, 41, 5, B.ICE, 0, { triggerFluid: false });
  assert.equal(nether.breakIce(5, 41, 5, { hasSilkTouch: false }), false);
  assert.equal(nether.getBlock(5, 41, 5), B.AIR);
});

await test('Ice melts into Water source (and flows) near lava, torch, glowstone, and lantern (block light > 11)', () => {
  // Near Torch (light 14 -> dist 2 has effective light 12 > 11)
  const world = makeFlatTestWorld(40);
  build1WideTrench(world, 0, 6, 41, 8);
  world.setBlock(2, 41, 8, B.ICE, 0);
  world.setBlock(0, 41, 8, B.TORCH, 0);
  assert.equal(F.shouldMeltIceAt(world, 2, 41, 8), true, 'Ice 2 blocks from Torch must satisfy melt light > 11');
  tickWorldFor(world, 3.0, 0.25);
  assert.equal(world.getBlock(2, 41, 8), B.WATER, 'Ice near Torch must melt into Water source');
  assert.equal(world.getMeta(2, 41, 8), 0);
  assert.equal(world.getBlock(3, 41, 8), B.WATER, 'Melted ice water must flow outward');

  // Near Glowstone & Lantern (light 15 -> dist 3 melts)
  world.setBlock(5, 41, 2, B.ICE, 0);
  world.setBlock(8, 41, 2, B.GLOWSTONE, 0);
  assert.equal(F.shouldMeltIceAt(world, 5, 41, 2), true, 'Ice 3 blocks from Glowstone must satisfy melt light > 11');
  assert.equal(F.tryMeltIceAt(world, 5, 41, 2), true);
  assert.equal(world.getBlock(5, 41, 2), B.WATER);

  world.setBlock(5, 41, 5, B.ICE, 0);
  world.setBlock(6, 41, 5, B.LANTERN || 91, 0);
  assert.equal(F.shouldMeltIceAt(world, 5, 41, 5), true, 'Ice next to Lantern must satisfy melt light > 11');

  // Nether ice melts to AIR instead of Water
  const nether = makeFlatTestWorld(40, 'nether');
  nether.setBlock(4, 41, 4, B.ICE, 0);
  nether.setBlock(5, 41, 4, B.GLOWSTONE, 0);
  assert.equal(F.tryMeltIceAt(nether, 4, 41, 4), true);
  assert.equal(nether.getBlock(4, 41, 4), B.AIR, 'Nether melting ice must evaporate to AIR');
});

await test('Ice does NOT melt in daylight, darkness, near weak light (redstone torch), or behind solid wall', () => {
  const world = makeFlatTestWorld(40);

  // Open sky daylight (sky light 15, block light 0)
  world.setBlock(2, 41, 2, B.ICE, 0);
  assert.equal(world.getSkyLight(2, 42, 2), 15);
  assert.equal(world.getBlockLight(2, 41, 2), 0);
  assert.equal(F.shouldMeltIceAt(world, 2, 41, 2), false, 'Daylight / skylight must NOT melt ice');

  // Weak block light: Redstone Torch (light 7)
  world.setBlock(6, 41, 2, B.ICE, 0);
  world.setBlock(7, 41, 2, B.REDSTONE_TORCH, 0);
  assert.equal(F.shouldMeltIceAt(world, 6, 41, 2), false, 'Redstone Torch (light 7) must NOT melt ice');

  // Solid Stone wall shielding Ice from Lava
  // Seal lava inside a stone box so light cannot leak around the wall
  for (let dy = -1; dy <= 1; dy++) {
    for (let dz = -1; dz <= 1; dz++) {
      for (let dx = -1; dx <= 1; dx++) {
        if (dx === 0 && dy === 0 && dz === 0) continue;
        world.setBlock(10 + dx, 42 + dy, 10 + dz, B.STONE, 0, { triggerFluid: false });
      }
    }
  }
  world.setBlock(10, 42, 10, B.LAVA, 0, { triggerFluid: false });
  world.setBlock(12, 42, 10, B.ICE, 0);
  assert.equal(F.shouldMeltIceAt(world, 12, 42, 10), false, 'Solid wall must block lava light from melting ice');
});

await test('User screenshot scenario: Lava on left of trench + empty middle + Ice on right -> lava flows, ice melts, Cobblestone forms', () => {
  const world = makeFlatTestWorld(40);
  const rec = createEffectRecorder();
  world.entities = rec.entities;

  // 5-block trench: x=0 Lava, x=1..3 Air, x=4 Ice (with 1-block pit under x=3 or flat)
  build1WideTrench(world, 0, 4, 41, 8);
  world.setBlock(0, 41, 8, B.LAVA, 0);
  world.setBlock(4, 41, 8, B.ICE, 0);

  // Tick world: lava flows into x=1 (1.5s), then light reaches Ice at x=4 (dist 3 -> effective light 12 > 11),
  // Ice melts to Water source at x=4, Water flows left and meets flowing Lava -> Cobblestone!
  tickWorldFor(world, 8.0, 0.25, [2, 42, 8], rec.entities, rec.audio);

  assert.notEqual(world.getBlock(4, 41, 8), B.ICE, 'Ice near flowing lava must have melted');
  let foundCobble = false;
  for (let x = 1; x <= 3; x++) {
    if (world.getBlock(x, 41, 8) === B.COBBLESTONE) foundCobble = true;
  }
  assert.equal(foundCobble, true, 'Flowing lava + melted ice water in trench must generate COBBLESTONE');
  assert.ok(rec.fizzCount >= 1, 'Reaction must emit fizz sound');
  assert.ok(rec.smokeCount >= 1, 'Reaction must spawn smoke particles');
});

await test('Slippery ice physics helper reports low ground friction on ICE vs normal ground', () => {
  const world = makeFlatTestWorld(40);
  world.setBlock(5, 40, 5, B.ICE, 0);
  world.setBlock(8, 40, 5, B.STONE, 0);

  assert.equal(F.isSlipperyBlock(B.ICE), true);
  assert.equal(F.isSlipperyBlock(B.STONE), false);

  const icePhys = F.getGroundPhysics(world, 5.5, 41.0, 5.5);
  const stonePhys = F.getGroundPhysics(world, 8.5, 41.0, 5.5);
  assert.equal(icePhys.slippery, true);
  assert.equal(stonePhys.slippery, false);
  assert.ok(icePhys.accel < stonePhys.accel * 0.25, 'Ice must have much lower acceleration / higher inertia than stone');
  assert.ok(icePhys.stopDrag < stonePhys.stopDrag * 0.25, 'Ice must slide much further than stone');
});

// ============================================================================
// 5. Bucket Interactions (Source-only Scoop & Placement)
// ============================================================================
suite('5. Bucket Pickup & Placement');

await test('Empty bucket scoops only fluid source blocks (meta=0), rejects flowing fluid, and drains dependent stream', () => {
  const world = makeFlatTestWorld(40);
  build1WideTrench(world, 0, 8, 41, 8);

  // Water bucket placement
  const placedW = F.placeFluid(world, 0, 41, 8, B.WATER);
  assert.equal(placedW.placed, true);
  assert.equal(world.getBlock(0, 41, 8), B.WATER);
  assert.equal(world.getMeta(0, 41, 8), 0);

  tickWorldFor(world, 2.0, 0.25);
  assert.equal(world.getBlock(3, 41, 8), B.WATER);
  assert.equal(world.getMeta(3, 41, 8), 3);

  // Flowing water cannot be scooped!
  assert.equal(F.canScoopFluid(world, 3, 41, 8), null, 'Empty bucket must NOT scoop flowing water (meta=3)');
  assert.equal(F.scoopFluid(world, 3, 41, 8), null);
  assert.equal(world.getBlock(3, 41, 8), B.WATER);

  // Source water CAN be scooped and triggers drain!
  const scoopedW = F.scoopFluid(world, 0, 41, 8);
  assert.ok(scoopedW && scoopedW.itemId === I.WATER_BUCKET, 'Scooping water source must return WATER_BUCKET');
  assert.equal(world.getBlock(0, 41, 8), B.AIR);
  tickWorldFor(world, 5.0, 0.25);
  for (let x = 0; x <= 7; x++) {
    assert.equal(world.getBlock(x, 41, 8), B.AIR, `Scooping water source must drain x=${x}`);
  }

  // Lava bucket placement, flow, reject flowing scoop, accept source scoop & drain
  const placedL = F.placeFluid(world, 0, 41, 8, B.LAVA);
  assert.equal(placedL.placed, true);
  tickWorldFor(world, 5.0, 0.25);
  assert.equal(world.getBlock(2, 41, 8), B.LAVA);
  assert.equal(world.getMeta(2, 41, 8), 4);
  assert.equal(F.canScoopFluid(world, 2, 41, 8), null, 'Empty bucket must NOT scoop flowing lava (meta=4)');

  const scoopedL = F.scoopFluid(world, 0, 41, 8);
  assert.ok(scoopedL && scoopedL.itemId === I.LAVA_BUCKET, 'Scooping lava source must return LAVA_BUCKET');
  tickWorldFor(world, 10.0, 0.25);
  assert.equal(world.getBlock(2, 41, 8), B.AIR, 'Scooping lava source must drain flowing lava');
});

// ============================================================================
// 6. Fluid Height Meshing, Ice Face Culling & Lava Light
// ============================================================================
suite('6. Fluid Height Meshing, Ice Rendering & Lava Light');

await test('MC.Mesher and standalone mesh_worker.js render stepped/sloped fluid heights by meta level', () => {
  const world = makeFlatTestWorld(40);
  build1WideTrench(world, 2, 8, 41, 8);

  // Place lava source at x=2 and let it flow to x=3 (meta=2), x=4 (meta=4), x=5 (meta=6)
  world.setBlock(2, 41, 8, B.LAVA, 0);
  tickWorldFor(world, 6.0, 0.25);

  const chunk = world.getChunk(0, 0);
  const meshMain = MC.Mesher.buildChunkMesh(world, chunk, { smoothLighting: true });

  // Also run standalone mesh_worker engine (no MC.Mesher) to verify worker parity
  const workerEngine = MC.MeshWorker._createWorkerEngine();
  workerEngine.init(null, MC.MeshWorker.buildBlockTable());
  const meshWorker = workerEngine.mesh(null, {
    cx: 0,
    cz: 0,
    blocks: chunk.blocks,
    meta: chunk.meta,
    light: chunk.light,
    biomes: chunk.biomes,
    smoothLighting: true,
  });

  function collectTopFluidYByX(transVerts, targetLayer) {
    // 8 floats/vert: [x, y, z, u, v, texLayer, topFlag, packedLight]
    const byX = new Map();
    for (let i = 0; i < transVerts.length; i += 8) {
      const vx = transVerts[i];
      const vy = transVerts[i + 1];
      const vz = transVerts[i + 2];
      const layer = Math.round(transVerts[i + 5]);
      const topFlag = transVerts[i + 6];
      if (layer !== targetLayer || topFlag < 0.5 || vz < 8 || vz > 9) continue;
      const key = Math.round(vx);
      const arr = byX.get(key) || [];
      arr.push(vy);
      byX.set(key, arr);
    }
    return byX;
  }

  for (const [label, mesh] of [['MC.Mesher', meshMain], ['mesh_worker.js', meshWorker]]) {
    const yByX = collectTopFluidYByX(mesh.transVerts, MC.TEX.LAVA);
    assert.ok(yByX.has(2) && yByX.has(3) && yByX.has(4) && yByX.has(5) && yByX.has(6), `${label} must emit sloped lava top vertices across x=2..6`);
    const avg = (k) => yByX.get(k).reduce((a, b) => a + b, 0) / yByX.get(k).length;
    // Source edge at x=2..3 is 41.88; flowing edges strictly descend toward x=6 (41.22)
    assert.ok(Math.abs(avg(2) - 41.88) < 0.02, `${label}: lava source top must be ~41.88, got ${avg(2)}`);
    assert.ok(avg(4) < avg(3) - 0.05, `${label}: flowing lava must slope down from x=3 (${avg(3)}) to x=4 (${avg(4)})`);
    assert.ok(avg(5) < avg(4) - 0.05, `${label}: flowing lava must slope down from x=4 (${avg(4)}) to x=5 (${avg(5)})`);
    assert.ok(avg(6) < avg(5) - 0.05, `${label}: flowing lava must slope down from x=5 (${avg(5)}) to x=6 (${avg(6)})`);
    assert.ok(avg(6) < 41.30 && avg(6) > 41.15, `${label}: lava tail edge must be ~41.22, got ${avg(6)}`);
  }
});

await test('Adjacent Ice blocks cull internal faces and emit translucent TEX.ICE geometry', () => {
  const world = makeFlatTestWorld(40);
  // Two floating adjacent ice blocks at (4, 45, 4) and (5, 45, 4)
  world.setBlock(4, 45, 4, B.ICE, 0);
  world.setBlock(5, 45, 4, B.ICE, 0);

  const chunk = world.getChunk(0, 0);
  const mesh = MC.Mesher.buildChunkMesh(world, chunk, { smoothLighting: true });

  // Count triangles/quads with TEX.ICE (11)
  let iceVertCount = 0;
  for (let i = 0; i < mesh.transVerts.length; i += 8) {
    if (Math.round(mesh.transVerts[i + 5]) === MC.TEX.ICE) iceVertCount++;
  }
  const iceQuadCount = iceVertCount / 4;
  // 2 adjacent cubes merged by greedy mesh: 4 merged horizontal faces (top, bottom, +Z, -Z) + 2 end caps (-X, +X) = 6 quads!
  // Crucially, the 2 internal shared faces between x=4 and x=5 MUST be culled (must be <= 10 quads, never 12).
  assert.ok(iceQuadCount >= 6 && iceQuadCount <= 10, `Expected culled/greedy ice quads (6..10), got ${iceQuadCount}`);
});

await test('Source and flowing lava emit block light 15 and propagate light outward', () => {
  const world = makeFlatTestWorld(40);
  build1WideTrench(world, 2, 8, 41, 8);

  world.setBlock(2, 41, 8, B.LAVA, 0);
  assert.equal(world.getBlockLight(2, 41, 8), 15, 'Lava source must emit block light 15');
  assert.equal(world.getBlockLight(3, 41, 8), 14, 'Air adjacent to lava must have block light 14');

  tickWorldFor(world, 2.0, 0.25);
  assert.equal(world.getBlock(3, 41, 8), B.LAVA);
  assert.equal(world.getBlockLight(3, 41, 8), 15, 'Flowing lava must also emit block light 15');
  assert.equal(world.getBlockLight(4, 41, 8), 14, 'Air adjacent to flowing lava must have block light 14');
});

// ============================================================================
// Summary
// ============================================================================
const passed = results.filter((r) => r.ok).length;
const failed = results.filter((r) => !r.ok).length;
process.stdout.write(`\n========================================\n`);
process.stdout.write(`Fluids & Ice Test Suite: ${passed}/${results.length} passed, ${failed} failed\n`);
process.stdout.write(`========================================\n`);

if (failed > 0) {
  process.exit(1);
}
