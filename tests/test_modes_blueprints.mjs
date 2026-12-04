#!/usr/bin/env node
/**
 * OpenVoxel v4 — World Modes, Shareable URLs & Structure Blueprints Test Suite
 *
 * Usage: node tests/test_modes_blueprints.mjs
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

function createMockLocalStorage() {
  const map = new Map();
  return {
    get length() { return map.size; },
    key(i) { return Array.from(map.keys())[i] ?? null; },
    getItem(k) { return map.has(String(k)) ? map.get(String(k)) : null; },
    setItem(k, v) { map.set(String(k), String(v)); },
    removeItem(k) { map.delete(String(k)); },
    clear() { map.clear(); },
  };
}

function loadSandbox() {
  const localStorage = createMockLocalStorage();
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
    URLSearchParams,
    Uint8Array,
    Uint16Array,
    Uint32Array,
    Int8Array,
    Int16Array,
    Int32Array,
    Float32Array,
    Float64Array,
    isNaN,
    isFinite,
    parseInt,
    parseFloat,
    encodeURIComponent,
    decodeURIComponent,
    performance: { now: () => Date.now() },
    localStorage,
    location: {
      origin: 'https://open-minecraft.space.fast',
      pathname: '/',
      search: '',
      href: 'https://open-minecraft.space.fast/',
    },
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
    'inventory.js',
    'world_modes.js',
    'blueprints.js',
  ];

  for (const file of files) {
    const code = fs.readFileSync(path.join(SRC, file), 'utf8');
    vm.runInContext(code, ctx, { filename: `src/${file}` });
  }

  return { MC: ctx.MC, localStorage, sandbox: ctx };
}

const { MC, localStorage, sandbox } = loadSandbox();
const B = MC.BLOCKS;
const I = MC.ITEMS;
const plain = (v) => JSON.parse(JSON.stringify(v));

const results = [];
let currentSuite = '';

async function test(name, fn) {
  const full = currentSuite ? `${currentSuite} :: ${name}` : name;
  const t0 = Date.now();
  try {
    await fn();
    results.push({ name: full, ok: true, ms: Date.now() - t0 });
    process.stdout.write(`  [PASS] ${full} (${Date.now() - t0}ms)\n`);
  } catch (err) {
    results.push({ name: full, ok: false, err, ms: Date.now() - t0 });
    process.stdout.write(`  [FAIL] ${full}\n         ${err && err.stack ? err.stack : err}\n`);
  }
}

function suite(name) {
  currentSuite = name;
  process.stdout.write(`\n=== ${name} ===\n`);
}

function makeFlatWorld(groundY = 40, seed = 101, chunkRadius = 2) {
  const world = new MC.World(seed);
  for (let cz = -chunkRadius; cz <= chunkRadius; cz++) {
    for (let cx = -chunkRadius; cx <= chunkRadius; cx++) {
      const blocks = new Uint8Array(16 * 128 * 16);
      const meta = new Uint8Array(16 * 128 * 16);
      const light = new Uint8Array(16 * 128 * 16);
      const biomes = new Uint8Array(16 * 16);
      for (let z = 0; z < 16; z++) {
        for (let x = 0; x < 16; x++) {
          const base = (z << 4) | x;
          blocks[base] = B.BEDROCK;
          for (let y = 1; y < groundY - 2; y++) blocks[(y << 8) | base] = B.STONE;
          for (let y = groundY - 2; y < groundY; y++) blocks[(y << 8) | base] = B.DIRT;
          blocks[(groundY << 8) | base] = B.GRASS;
          biomes[base] = MC.BIOMES.PLAINS;
        }
      }
      const key = `${cx},${cz}`;
      world.chunks.set(key, {
        cx,
        cz,
        key,
        dimension: 'overworld',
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
      });
    }
  }
  for (const ch of world.chunks.values()) {
    MC.Lighting.computeInitialLight(world, ch);
  }
  return world;
}

// ===========================================================================
// 1. WORLD MODES METADATA & HEIGHT PARAMS
// ===========================================================================
suite('1. WorldModes Metadata & Normalization');

await test('getModes returns 4 modes with metadata and normalizeMode handles aliases', () => {
  const WM = MC.WorldModes;
  assert.ok(WM, 'MC.WorldModes must be defined');

  const modes = WM.getModes();
  assert.equal(modes.length, 4);
  assert.deepEqual(
    plain(modes.map((m) => m.id)),
    ['default', 'superflat', 'skyblock', 'amplified']
  );

  for (const m of modes) {
    assert.ok(typeof m.name === 'string' && m.name.length > 0);
    assert.ok(typeof m.description === 'string' && m.description.length > 10);
    assert.ok(typeof m.icon === 'string' && m.icon.length > 0);
    assert.ok(B[m.iconBlock] !== undefined, `iconBlock ${m.iconBlock} must exist in MC.BLOCKS`);
  }

  assert.equal(WM.normalizeMode('SUPERFLAT'), 'superflat');
  assert.equal(WM.normalizeMode(' flat '), 'superflat');
  assert.equal(WM.normalizeMode('sky-block'), 'skyblock');
  assert.equal(WM.normalizeMode('amp'), 'amplified');
  assert.equal(WM.normalizeMode('unknown_xyz'), 'default');
  assert.equal(WM.normalizeMode(null), 'default');

  const defParams = WM.getHeightParams('default');
  assert.equal(defParams.heightScale, 1.0);
  assert.equal(defParams.overhangBoost, 0.0);
  assert.equal(defParams.seaLevel, MC.CONST.SEA_LEVEL);

  const ampParams = WM.getHeightParams('amplified');
  assert.equal(ampParams.heightScale, 2.2);
  assert.ok(ampParams.overhangBoost > 1.0);
  assert.equal(ampParams.seaLevel, MC.CONST.SEA_LEVEL);

  const ampH = WM.applyAmplifiedHeight(MC.CONST.SEA_LEVEL + 15, MC.CONST.SEA_LEVEL, 128, 0.5);
  assert.ok(ampH > MC.CONST.SEA_LEVEL + 33 && ampH <= 120, `Amplified height unexpected: ${ampH}`);

  assert.equal(WM.getHeightParams('superflat').spawnYHint, 4);
  assert.equal(WM.getHeightParams('skyblock').spawnYHint, 65);
});

// ===========================================================================
// 2. SUPERFLAT & SKYBLOCK CHUNK GENERATION
// ===========================================================================
suite('2. Special Chunk Generation (Superflat & Skyblock)');

await test('Superflat generates y=0 Bedrock, y=1..2 Dirt, y=3 Grass, y>=4 Air, spawn y=4', () => {
  const WM = MC.WorldModes;
  const W = MC.CONST.CHUNK_X;
  const H = MC.CONST.CHUNK_Y;
  const blocks = new Uint8Array(W * H * W);
  const meta = new Uint8Array(W * H * W);

  assert.equal(WM.generateSpecialChunk('default', 0, 0, blocks, meta, W, H, B), false);
  assert.equal(WM.generateSpecialChunk('amplified', 0, 0, blocks, meta, W, H, B), false);
  assert.equal(WM.generateSpecialChunk('superflat', 5, -3, blocks, meta, W, H, B), true);

  for (let lz = 0; lz < W; lz++) {
    for (let lx = 0; lx < W; lx++) {
      const col = (lz << 4) | lx;
      assert.equal(blocks[col], B.BEDROCK, 'y=0 must be BEDROCK');
      assert.equal(blocks[(1 << 8) | col], B.DIRT, 'y=1 must be DIRT');
      assert.equal(blocks[(2 << 8) | col], B.DIRT, 'y=2 must be DIRT');
      assert.equal(blocks[(3 << 8) | col], B.GRASS, 'y=3 must be GRASS');
      for (let y = 4; y < H; y++) {
        assert.equal(blocks[(y << 8) | col], B.AIR, `y=${y} must be AIR`);
      }
    }
  }

  const sp = WM.getSpawnPos('superflat', () => [99, 99, 99]);
  assert.equal(Math.floor(sp.y), 4);
  assert.equal(sp[0], sp.x);
  assert.equal(sp[1], sp.y);
  assert.equal(sp[2], sp.z);
});

await test('Skyblock generates L-island, oak tree, starter chest, sand/cactus island, ore asteroid, and void', () => {
  const WM = MC.WorldModes;
  const W = MC.CONST.CHUNK_X;
  const H = MC.CONST.CHUNK_Y;

  function sampleWorld(wx, wy, wz) {
    const cx = wx >> 4;
    const cz = wz >> 4;
    const blocks = new Uint8Array(W * H * W);
    const meta = new Uint8Array(W * H * W);
    const handled = WM.generateSpecialChunk('skyblock', cx, cz, blocks, meta, W, H, B);
    assert.equal(handled, true);
    const lx = wx & 15;
    const lz = wz & 15;
    const idx = (wy << 8) | (lz << 4) | lx;
    return { id: blocks[idx], meta: meta[idx] };
  }

  // Main L-shaped island at (0, 64, 0)
  assert.equal(sampleWorld(0, 62, 0).id, B.BEDROCK, 'Bedrock anchor at (0,62,0)');
  assert.equal(sampleWorld(0, 63, 0).id, B.DIRT);
  assert.equal(sampleWorld(0, 64, 0).id, B.GRASS);
  assert.equal(sampleWorld(0, 65, 0).id, B.AIR, 'Spawn headroom must be open');
  assert.equal(sampleWorld(0, 66, 0).id, B.AIR, 'Spawn headroom +1 must be open');

  // Cross-chunk negative edge of starter island (-1, 64, -1)
  assert.equal(sampleWorld(-1, 64, -1).id, B.GRASS, 'Starter island must cross into chunk (-1,-1)');
  assert.equal(sampleWorld(3, 64, 3).id, B.AIR, 'L-shape cutout quadrant must be empty void');

  // Oak tree at (3, 65..69, 0) + canopy
  assert.equal(sampleWorld(3, 64, 0).id, B.DIRT);
  for (let y = 65; y <= 69; y++) {
    assert.equal(sampleWorld(3, y, 0).id, B.OAK_LOG, `Oak trunk at y=${y}`);
  }
  assert.equal(sampleWorld(3, 70, 0).id, B.OAK_LEAVES, 'Tree crown leaves');
  assert.equal(sampleWorld(3, 67, -1).id, B.OAK_LEAVES, 'Tree leaves cross seamlessly into chunk (0,-1)');

  // Starter chest at (0, 65, 3)
  const chestCell = sampleWorld(WM.SKYBLOCK_CHEST_POS.x, WM.SKYBLOCK_CHEST_POS.y, WM.SKYBLOCK_CHEST_POS.z);
  assert.equal(chestCell.id, B.CHEST, 'Starter chest must exist at SKYBLOCK_CHEST_POS');

  // Starter chest loot helper
  const loot = WM.getSkyblockChestLoot();
  assert.equal(loot.length, 6);
  const lootIds = loot.map((x) => x.id);
  assert.ok(lootIds.includes(I.LAVA_BUCKET), 'Chest must contain Lava Bucket');
  assert.ok(lootIds.includes(B.ICE), 'Chest must contain Ice');
  assert.ok(lootIds.includes(I.MELON_SEEDS ?? I.MELON_SLICE), 'Chest must contain Melon item');
  assert.ok(lootIds.includes(B.SUGAR_CANE), 'Chest must contain Sugar Cane');
  assert.ok(lootIds.includes(I.BONE), 'Chest must contain Bone');
  assert.ok(lootIds.includes(I.APPLE), 'Chest must contain Apple');

  const chestObj = WM.createSkyblockChest();
  assert.equal(chestObj.slots.length, 27);
  assert.equal(chestObj.slots.filter(Boolean).length, 6);

  // Distant floating Sand/Cactus island at (48, 64, 0)
  assert.equal(sampleWorld(48, 64, 0).id, B.SAND, 'Sand island surface at (48,64,0)');
  assert.equal(sampleWorld(48, 65, 0).id, B.CACTUS, 'Cactus base at (48,65,0)');
  assert.equal(sampleWorld(48, 67, 0).id, B.CACTUS, '3-block tall cactus at (48,67,0)');
  assert.equal(sampleWorld(48, 64, -1).id, B.SAND, 'Sand island crosses into chunk (3,-1)');

  // Floating Ore/Stone asteroid at (-48, 68, 32)
  const asteroidBlocks = new Set();
  for (let wy = 65; wy <= 71; wy++) {
    for (let wz = 29; wz <= 35; wz++) {
      for (let wx = -51; wx <= -45; wx++) {
        const id = sampleWorld(wx, wy, wz).id;
        if (id !== B.AIR) asteroidBlocks.add(id);
      }
    }
  }
  assert.ok(asteroidBlocks.has(B.STONE), 'Asteroid must contain STONE');
  assert.ok(asteroidBlocks.has(B.DIAMOND_ORE), 'Asteroid core must contain DIAMOND_ORE');
  assert.ok(asteroidBlocks.has(B.GOLD_ORE), 'Asteroid must contain GOLD_ORE');
  assert.ok(asteroidBlocks.has(B.REDSTONE_ORE), 'Asteroid must contain REDSTONE_ORE');
  assert.ok(asteroidBlocks.has(B.COAL_ORE) || asteroidBlocks.has(B.IRON_ORE), 'Asteroid must contain coal/iron ore');

  // Distant open void chunk (10, 10) must be 100% air
  const voidBlocks = new Uint8Array(W * H * W);
  const voidMeta = new Uint8Array(W * H * W);
  WM.generateSpecialChunk('skyblock', 10, 10, voidBlocks, voidMeta, W, H, B);
  let nonAir = 0;
  for (let i = 0; i < voidBlocks.length; i++) {
    if (voidBlocks[i] !== B.AIR) nonAir++;
  }
  assert.equal(nonAir, 0, 'Empty Skyblock chunks must be pure void');

  // Spawn pos
  const sp = WM.getSpawnPos('skyblock', () => [99, 99, 99]);
  assert.equal(Math.floor(sp.y), 65);
  assert.equal(sp.x, 0.5);
  assert.equal(sp.z, 0.5);

  // Default mode delegates to defaultSpawnFn
  let called = false;
  const defSp = WM.getSpawnPos('default', () => { called = true; return [12.5, 50, -4.5]; });
  assert.equal(called, true);
  assert.deepEqual(defSp, [12.5, 50, -4.5]);
});

// ===========================================================================
// 3. SHAREABLE URL PARAMETERS
// ===========================================================================
suite('3. Shareable URL Parameters');

await test('parseUrlParams and buildShareUrl round-trip cleanly', () => {
  const WM = MC.WorldModes;

  const p1 = WM.parseUrlParams('?seed=hello%20voxel&mode=skyblock&room=ab9z&bp=cozy_oak_cottage');
  assert.equal(p1.seed, 'hello voxel');
  assert.equal(p1.mode, 'skyblock');
  assert.equal(p1.room, 'AB9Z');
  assert.equal(p1.bp, 'cozy_oak_cottage');
  assert.equal(p1.hasParams, true);

  const p2 = WM.parseUrlParams('https://example.invalid/play?seed=42&mode=FLAT&room=x1#top');
  assert.equal(p2.seed, '42');
  assert.equal(p2.mode, 'superflat');
  assert.equal(p2.room, 'X1');
  assert.equal(p2.bp, null);

  const pEmpty = WM.parseUrlParams('');
  assert.equal(pEmpty.hasParams, false);
  assert.equal(pEmpty.seed, null);
  assert.equal(pEmpty.mode, null);

  const url = WM.buildShareUrl({ seed: 'voxel-2026', mode: 'amplified', room: 'k7m2' });
  assert.ok(url.startsWith('https://open-minecraft.space.fast/?'), `Unexpected base URL: ${url}`);
  const rt = WM.parseUrlParams(url);
  assert.equal(rt.seed, 'voxel-2026');
  assert.equal(rt.mode, 'amplified');
  assert.equal(rt.room, 'K7M2');

  // Verify window.location.pathname preservation
  sandbox.location.pathname = '/v4/play';
  const url2 = WM.buildShareUrl({ seed: 9001, mode: 'superflat' });
  assert.ok(url2.startsWith('https://open-minecraft.space.fast/v4/play?'));
  assert.equal(WM.parseUrlParams(url2).seed, '9001');
  assert.equal(WM.parseUrlParams(url2).mode, 'superflat');
});

// ===========================================================================
// 4. BLUEPRINTS: CAPTURE, ROTATE, PASTE, UNDO, SERIALIZE, STORAGE
// ===========================================================================
suite('4. Blueprints Core Operations');

await test('capture, rotate (0/90/180/270 & metadata), paste, and undo restore cleanly', () => {
  const BP = MC.Blueprints;
  const world = makeFlatWorld(40, 42, 2);

  // Build an asymmetric mini-structure at (2..4, 41..43, 2..3) with directional blocks
  world.setBlock(2, 41, 2, B.COBBLESTONE);
  world.setBlock(3, 41, 2, B.OAK_PLANKS);
  world.setBlock(4, 41, 2, B.OAK_STAIRS, 3); // East (+X)
  world.setBlock(2, 41, 3, B.CHEST, 0);      // South (+Z)
  world.setBlock(2, 42, 2, B.TORCH, 1);      // -Z wall mount
  world.setBlock(4, 42, 3, B.LANTERN, 1);    // hanging lantern

  const cap = BP.capture(world, 4, 43, 3, 2, 41, 2, 'Mini Test', 'Tester');
  assert.equal(cap.version, 1);
  assert.equal(cap.name, 'Mini Test');
  assert.equal(cap.author, 'Tester');
  assert.deepEqual(plain(cap.size), [3, 3, 2]);
  assert.equal(cap.blocks.length, 6);
  // Palette must use portable string block names, never numeric IDs
  for (const pname of cap.palette) {
    assert.equal(typeof pname, 'string');
    assert.ok(B[pname] !== undefined, `Palette name ${pname} must exist in MC.BLOCKS`);
  }

  // Oversized capture (>32) must throw RangeError
  assert.throws(() => BP.capture(world, 0, 40, 0, 32, 40, 0, 'TooWide'), (err) => err && err.name === 'RangeError');

  // Rotate 90 degrees four times -> returns identical coordinates and directional metadata
  const r90 = BP.rotate(cap, 90);
  assert.deepEqual(plain(r90.size), [2, 3, 3], '90 deg rotation swaps W and D');
  assert.equal(r90.rotation, 90);
  assert.equal(r90.previewBlocks.length, 6);
  for (const pb of r90.previewBlocks) {
    assert.ok(pb.blockId > 0, `Preview block ${pb.blockName} must resolve numeric blockId`);
    assert.ok(pb.x >= 0 && pb.x < 2 && pb.y >= 0 && pb.y < 3 && pb.z >= 0 && pb.z < 3);
  }
  // Check directional meta rotation at 90 deg CW:
  // OAK_STAIRS East(3)->South(0), CHEST South(0)->West(2), TORCH -Z(1)->+X(4)
  const rStairs = r90.previewBlocks.find((p) => p.blockName === 'OAK_STAIRS');
  const rChest = r90.previewBlocks.find((p) => p.blockName === 'CHEST');
  const rTorch = r90.previewBlocks.find((p) => p.blockName === 'TORCH');
  assert.equal(rStairs.meta, 0, 'East(3) rotates 90 CW to South(0)');
  assert.equal(rChest.meta, 2, 'South(0) rotates 90 CW to West(2)');
  assert.equal(rTorch.meta, 4, 'Wall torch -Z(1) rotates 90 CW to +X(4)');

  const rFull = BP.rotate(BP.rotate(BP.rotate(r90, 1), 1), 1);
  assert.deepEqual(plain(rFull.size), plain(cap.size));
  assert.deepEqual(plain(rFull.blocks), plain(cap.blocks), '4x 90 deg rotations must be identity');

  // Paste rotated 90 deg at (10, 41, 10) over pre-existing marker block, then undo!
  world.setBlock(10, 41, 10, B.GOLD_BLOCK, 0);
  world.setBlock(11, 41, 10, B.DIAMOND_BLOCK, 0);
  const res = BP.paste(world, cap, 10, 41, 10, 90);
  assert.equal(res.placedCount, 6);
  assert.equal(res.skippedCount, 0);
  assert.deepEqual(plain(res.bounds.size), [2, 3, 3]);
  assert.equal(res.undoSnapshot.entries.length, 6);

  // Confirm pasted blocks are actually in world at rotated locations
  for (const pb of r90.previewBlocks) {
    assert.equal(world.getBlock(10 + pb.x, 41 + pb.y, 10 + pb.z), pb.blockId);
    assert.equal(world.getMeta(10 + pb.x, 41 + pb.y, 10 + pb.z), pb.meta);
  }

  // Undo restores exact pre-paste blocks (including GOLD_BLOCK / DIAMOND_BLOCK / AIR)
  const undoRes = BP.undo(world, res.undoSnapshot);
  assert.equal(undoRes.restoredCount, 6);
  assert.equal(world.getBlock(10, 41, 10), B.GOLD_BLOCK);
  assert.equal(world.getBlock(11, 41, 10), B.DIAMOND_BLOCK);
  assert.equal(world.getBlock(11, 42, 10), B.AIR);
});

await test('serialize/deserialize round-trip, validation rejections, and localStorage persistence', () => {
  const BP = MC.Blueprints;
  localStorage.clear();

  const sample = {
    version: 1,
    name: 'Torch Pillar',
    author: 'Luke',
    size: [1, 3, 1],
    palette: ['STONE_BRICKS', 'LANTERN'],
    blocks: [
      [0, 0, 0, 0],
      [0, 1, 0, 0],
      [0, 2, 0, 1, 0],
    ],
  };

  const json = BP.serialize(sample);
  assert.equal(typeof json, 'string');
  const parsed = BP.deserialize(json);
  assert.equal(parsed.version, 1);
  assert.equal(parsed.name, 'Torch Pillar');
  assert.deepEqual(plain(parsed.size), [1, 3, 1]);
  assert.deepEqual(plain(parsed.palette), ['STONE_BRICKS', 'LANTERN']);
  assert.deepEqual(plain(parsed.blocks), [[0, 0, 0, 0], [0, 1, 0, 0], [0, 2, 0, 1]]);

  // Reject malformed / invalid / oversized inputs
  assert.throws(() => BP.deserialize('{not valid json'), /Malformed/);
  assert.throws(() => BP.deserialize(JSON.stringify({ ...sample, version: 2 })), /version/);
  assert.throws(() => BP.deserialize(JSON.stringify({ ...sample, size: [33, 2, 2] })), /1\.\.32/);
  assert.throws(() => BP.deserialize(JSON.stringify({ ...sample, blocks: [[5, 0, 0, 0]] })), /bounds/);
  assert.throws(() => BP.deserialize(JSON.stringify({ ...sample, blocks: [[0, 0, 0, 9]] })), /palette index/);
  assert.throws(() => BP.deserialize(' '.repeat(600 * 1024)), /non-empty|maximum size/);
  assert.throws(() => BP.deserialize('x'.repeat(600 * 1024)), /maximum size/);

  // localStorage persistence under openvoxel_blueprints_v1
  assert.equal(BP.STORAGE_KEY, 'openvoxel_blueprints_v1');
  assert.equal(BP.listSaved().length, 0);
  const saved = BP.saveUserBlueprint(sample);
  assert.ok(saved.id === 'torch_pillar');
  assert.ok(localStorage.getItem('openvoxel_blueprints_v1') !== null);
  assert.equal(BP.listSaved().length, 1);
  assert.equal(BP.getAll().length, 6);
  assert.ok(BP.getById('torch_pillar') !== null);
  assert.equal(BP.deleteUserBlueprint('torch_pillar'), true);
  assert.equal(BP.listSaved().length, 0);
});

// ===========================================================================
// 5. BUILT-IN STARTER BLUEPRINTS
// ===========================================================================
suite('5. Built-in Starter Blueprints');

await test('all 5 built-ins resolve valid MC.BLOCKS IDs, round-trip JSON, and paste/undo at 0/90/180/270 deg', () => {
  const BP = MC.Blueprints;
  const builtins = BP.getBuiltins();
  assert.equal(builtins.length, 5, 'Expected exactly 5 built-in starter blueprints');

  const expected = [
    { name: 'Cozy Oak Cottage', size: [7, 6, 7], mustContain: ['COBBLESTONE', 'OAK_PLANKS', 'OAK_DOOR_CLOSED', 'BED', 'CRAFTING_TABLE', 'FURNACE', 'TORCH'] },
    { name: 'Stone Watchtower', size: [5, 12, 5], mustContain: ['STONE_BRICKS', 'COBBLESTONE', 'LADDER', 'LANTERN', 'CHEST'] },
    { name: 'Treehouse Outpost', size: [7, 9, 7], mustContain: ['JUNGLE_LOG', 'JUNGLE_PLANKS', 'OAK_FENCE', 'LADDER'] },
    { name: 'Nether Portal Shrine', size: [7, 7, 5], mustContain: ['STONE_BRICKS', 'OBSIDIAN', 'PORTAL', 'LANTERN'] },
    { name: 'Farm & Well Plaza', size: [9, 5, 9], mustContain: ['FARMLAND', 'WHEAT', 'WATER', 'COBBLESTONE', 'OAK_FENCE', 'LANTERN'] },
  ];

  const world = makeFlatWorld(40, 777, 2);

  for (let idx = 0; idx < expected.length; idx++) {
    const exp = expected[idx];
    const bp = builtins[idx];
    assert.equal(bp.name, exp.name);
    assert.deepEqual(plain(bp.size), exp.size, `${bp.name} size mismatch`);
    assert.ok(bp.blocks.length >= 25, `${bp.name} should have rich block geometry`);

    // Every palette entry must resolve to a real placeable block ID in MC.BLOCKS
    for (const blockName of bp.palette) {
      const id = B[blockName];
      assert.ok(typeof id === 'number' && id > 0, `${bp.name}: invalid block name "${blockName}"`);
      assert.equal(MC.Registry.isBlock(id), true, `${bp.name}: "${blockName}" (id=${id}) is not a valid block`);
    }

    for (const reqBlock of exp.mustContain) {
      assert.ok(bp.palette.includes(reqBlock), `${bp.name} must include ${reqBlock}`);
    }

    // JSON round-trip
    const rt = BP.deserialize(BP.serialize(bp));
    assert.equal(rt.blocks.length, bp.blocks.length);

    // Paste & undo at all 4 rotations
    for (const rot of [0, 90, 180, 270]) {
      const pasted = BP.paste(world, bp, 0, 41, 0, rot);
      assert.equal(pasted.placedCount, bp.blocks.length, `${bp.name} rot=${rot} placedCount`);
      assert.equal(pasted.skippedCount, 0, `${bp.name} rot=${rot} skippedCount`);

      const undone = BP.undo(world, pasted.undoSnapshot);
      assert.equal(undone.restoredCount, bp.blocks.length);
      assert.equal(world.getBlock(0, 41, 0), B.AIR, `${bp.name} rot=${rot} undo should restore air`);
      assert.equal(world.getBlock(0, 40, 0), B.GRASS, `${bp.name} rot=${rot} ground intact`);
    }
  }
});

// ===========================================================================
// 6. BUILD HYGIENE CHECK
// ===========================================================================
suite('6. Build Validation Hygiene');

await test('world_modes.js and blueprints.js contain no forbidden external URLs or closing script tags', () => {
  for (const rel of ['world_modes.js', 'blueprints.js']) {
    const src = fs.readFileSync(path.join(SRC, rel), 'utf8');
    assert.equal(/<\/script/i.test(src), false, `${rel} must not contain </script`);
    assert.equal(/<link\b/i.test(src), false, `${rel} must not contain <link`);
    assert.equal(/https?:\/\//i.test(src), false, `${rel} must not contain external http(s) URLs`);
  }
});

// ===========================================================================
// Summary
// ===========================================================================
const passed = results.filter((r) => r.ok).length;
const failed = results.filter((r) => !r.ok).length;
process.stdout.write(`\n========================================\n`);
process.stdout.write(`Modes & Blueprints Test Suite: ${passed}/${results.length} passed, ${failed} failed\n`);
process.stdout.write(`========================================\n`);

if (failed > 0) {
  process.exit(1);
}
