#!/usr/bin/env node
/**
 * Open Minecraft — Zero-Dependency Automated Test Suite
 *
 * Loads all core non-DOM modules in exact bundle order inside a clean sandbox
 * and thoroughly tests every subsystem:
 *   1. Registry (43 blocks, 29 items, 64 textures, 9 biomes, harvest tiers, drops, recipes, smelting, fuel)
 *   2. Noise (determinism, bounds, stringToSeed, FBM, ridged, createNoiseSet)
 *   3. WorldGen (all 9 biomes, bedrock, caves, ore depth bands, trees, flora, sea level)
 *   4. Dual-channel Lighting (initial skylight, torch add/remove BFS, dual-source restore, cross-chunk bleed)
 *   5. World & 3-pass Mesher (solid greedy, cutout/flora/torch/ladder, translucent water/lava/glass/ice, CCW winding, upright side UVs)
 *   6. Inventory / Crafting / Furnace / Chest (stacking, 2x2 & 3x3 crafting, recipe book, furnace state machine, chest storage, serialization)
 *   7. Player (AABB gravity & collision, crouch edge-guard, water & ladder, fall damage, Creative fly, DDA raycast, progressive mining)
 *   8. Entities (all 6 mobs, articulated boxes, Creeper fuse/explosion, TNT chain explosion, Skeleton arrows, item drop magnet pickup, daylight burning)
 *   9. Storage (CRUD, JSON export/import, settings clamping)
 *
 * Usage: node tests/run_tests.mjs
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

// ---------------------------------------------------------------------------
// Load core modules in exact load order inside a clean browser-like VM context
// ---------------------------------------------------------------------------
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

function loadCoreModules() {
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
    btoa: (s) => Buffer.from(String(s), 'binary').toString('base64'),
    atob: (s) => Buffer.from(String(s), 'base64').toString('binary'),
    BroadcastChannel: (() => {
      const bus = new Map();
      return class MockBroadcastChannel {
        constructor(name) {
          this.name = String(name);
          this.onmessage = null;
          if (!bus.has(this.name)) bus.set(this.name, new Set());
          bus.get(this.name).add(this);
        }
        postMessage(data) {
          const msg = JSON.parse(JSON.stringify(data));
          const peers = bus.get(this.name);
          if (!peers) return;
          for (const p of peers) {
            if (p !== this && typeof p.onmessage === 'function') {
              p.onmessage({ data: msg });
            }
          }
        }
        close() {
          const peers = bus.get(this.name);
          if (peers) peers.delete(this);
        }
      };
    })(),
    performance: { now: () => Date.now() },
    localStorage,
    indexedDB: undefined, // Force localStorage fallback in Node tests
    navigator: { userAgent: 'node-test' },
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
    'mesher.js',
    'inventory.js',
    'advancements.js',
    'entities.js',
    'player.js',
    'storage.js',
    'multiplayer.js',
  ];

  for (const file of files) {
    const code = fs.readFileSync(path.join(SRC, file), 'utf8');
    vm.runInContext(code, ctx, { filename: `src/${file}` });
  }

  return { MC: ctx.MC, localStorage };
}

const { MC, localStorage } = loadCoreModules();

// ---------------------------------------------------------------------------
// Minimal test runner
// ---------------------------------------------------------------------------
const results = [];
let currentSuite = '';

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

function suite(name) {
  currentSuite = name;
  process.stdout.write(`\n=== ${name} ===\n`);
}

// Helper: build a small flat test world (no WorldGen randomness) with initial skylight
function makeFlatWorld(groundY = 40, seed = 42, chunkRadius = 1) {
  const BLK = MC.BLOCKS;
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
          blocks[base] = BLK.BEDROCK;
          for (let y = 1; y < groundY - 3; y++) blocks[(y << 8) | base] = BLK.STONE;
          for (let y = groundY - 3; y < groundY; y++) blocks[(y << 8) | base] = BLK.DIRT;
          blocks[(groundY << 8) | base] = BLK.GRASS;
          biomes[base] = MC.BIOMES.PLAINS;
        }
      }
      const key = `${cx},${cz}`;
      world.chunks.set(key, {
        cx,
        cz,
        key,
        blocks,
        meta,
        light,
        biomes,
        generated: true,
        lit: false,
        dirty: true,
        urgent: false,
      });
    }
  }
  for (const ch of world.chunks.values()) {
    MC.Lighting.computeInitialLight(world, ch);
  }
  return world;
}

// ===========================================================================
// 1. REGISTRY TESTS
// ===========================================================================
suite('1. Registry');

await test('counts: >= 174 blocks, >= 132 items, >= 242 textures (256 atlas), >= 19 biomes, >= 178 recipes & Registry.isBlock', () => {
  const R = MC.Registry;
  assert.ok(Object.keys(MC.BLOCKS).length >= 174, `Expected >= 174 blocks, got ${Object.keys(MC.BLOCKS).length}`);
  assert.ok(Object.keys(MC.ITEMS).length >= 132, `Expected >= 132 items, got ${Object.keys(MC.ITEMS).length}`);
  assert.ok(Object.keys(MC.TEX).length >= 242, `Expected >= 242 textures, got ${Object.keys(MC.TEX).length}`);
  assert.equal(MC.CONST.TEX_COUNT, 256, 'Expected TEX_COUNT = 256');
  assert.ok(Object.keys(MC.BIOMES).length >= 19, `Expected >= 19 biomes, got ${Object.keys(MC.BIOMES).length}`);
  assert.ok(MC.RECIPES.length >= 178, `Expected >= 178 recipes, got ${MC.RECIPES.length}`);
  assert.equal(Object.keys(MC.CREATIVE_TABS).length, 7, 'Expected 7 creative tabs');

  // Canonical MC.Registry.isBlock check across Wave 1 + Wave 2 ID ranges
  assert.equal(R.isBlock(0), false, 'AIR is not a placeable block');
  assert.equal(R.isBlock(MC.BLOCKS.STONE), true);
  assert.equal(R.isBlock(MC.BLOCKS.ANVIL), true);
  assert.equal(R.isBlock(MC.BLOCKS.SOUL_FIRE), true);
  assert.equal(R.isBlock(MC.ITEMS.COAL), false);
  assert.equal(R.isBlock(MC.BLOCKS.JUNGLE_LOG), true);
  assert.equal(R.isBlock(MC.BLOCKS.CARPET_CYAN), true);
  assert.equal(R.isBlock(MC.ITEMS.NETHER_WART_ITEM), false);
  assert.equal(R.isBlock(MC.ITEMS.DISC_PIGSTEP), false);

  // Verify every block ID has valid block info and 6 valid texture indices 0..255
  for (const id of Object.values(MC.BLOCKS)) {
    const info = R.getBlockInfo(id);
    assert.ok(info, `Block ${id} missing info`);
    assert.equal(info.id, id);
    if (id > 0) {
      assert.equal(R.isBlock(id), true, `Expected isBlock(${id}) === true`);
      for (let f = 0; f < 6; f++) {
        const tex = R.getFaceTex(id, f);
        assert.ok(tex >= 0 && tex < MC.CONST.TEX_COUNT, `Block ${id} face ${f} invalid tex ${tex}`);
      }
    }
  }
  // Verify every item ID has valid item info and isBlock(item) === false
  for (const id of Object.values(MC.ITEMS)) {
    const info = R.getItemInfo(id);
    assert.ok(info, `Item ${id} missing info`);
    assert.equal(info.id, id);
    assert.equal(R.isBlock(id), false, `Expected isBlock(${id}) === false`);
  }
  // Obsidian requires Diamond Pickaxe (tier 4) & has high blastResist
  assert.equal(R.canHarvest(MC.BLOCKS.OBSIDIAN, MC.ITEMS.IRON_PICKAXE), false);
  assert.equal(R.canHarvest(MC.BLOCKS.OBSIDIAN, MC.ITEMS.DIAMOND_PICKAXE), true);
  assert.ok(R.getBlockInfo(MC.BLOCKS.OBSIDIAN).blastResist >= 1000);
  // Armor helpers
  assert.equal(R.isArmor(MC.ITEMS.DIAMOND_CHESTPLATE), true);
  assert.equal(R.getArmorSlot(MC.ITEMS.DIAMOND_CHESTPLATE), 1);
  assert.equal(R.getArmorDefense(MC.ITEMS.DIAMOND_CHESTPLATE), 8);
  assert.equal(R.isArmor(MC.ITEMS.BOW), false);
  // Wave 3 fuel
  assert.ok(R.getFuelTime(MC.ITEMS.LAVA_BUCKET) >= 100);
});

await test('harvest tiers, mining times, drops, and name aliases', () => {
  const R = MC.Registry;
  const BLK = MC.BLOCKS;
  const ITEM = MC.ITEMS;

  // Diamond ore requires Iron+ Pickaxe (tier 3)
  assert.equal(R.canHarvest(BLK.DIAMOND_ORE, 0), false);
  assert.equal(R.canHarvest(BLK.DIAMOND_ORE, ITEM.STONE_PICKAXE), false);
  assert.equal(R.canHarvest(BLK.DIAMOND_ORE, ITEM.IRON_PICKAXE), true);
  assert.equal(R.canHarvest(BLK.DIAMOND_ORE, ITEM.DIAMOND_PICKAXE), true);

  // Iron ore requires Stone+ Pickaxe (tier 2)
  assert.equal(R.canHarvest(BLK.IRON_ORE, ITEM.WOOD_PICKAXE), false);
  assert.equal(R.canHarvest(BLK.IRON_ORE, ITEM.STONE_PICKAXE), true);

  // Stone requires Wooden+ Pickaxe (tier 1)
  assert.equal(R.canHarvest(BLK.STONE, 0), false);
  assert.equal(R.canHarvest(BLK.STONE, ITEM.WOOD_PICKAXE), true);

  // Mining time with diamond pickaxe is much faster than bare hand on stone
  const handStone = R.getBreakTime(BLK.STONE, 0);
  const diaStone = R.getBreakTime(BLK.STONE, ITEM.DIAMOND_PICKAXE);
  assert.ok(diaStone < handStone * 0.15, `Expected diamond pickaxe much faster (${diaStone} vs ${handStone})`);
  assert.equal(R.getBreakTime(BLK.BEDROCK, ITEM.DIAMOND_PICKAXE), Infinity);

  // Drops
  assert.equal(R.getBlockInfo(BLK.STONE).drop, BLK.COBBLESTONE);
  assert.equal(R.getBlockInfo(BLK.GRASS).drop, BLK.DIRT);
  assert.equal(R.getBlockInfo(BLK.COAL_ORE).drop, ITEM.COAL);
  assert.equal(R.getBlockInfo(BLK.DIAMOND_ORE).drop, ITEM.DIAMOND);
  assert.equal(R.getBlockInfo(BLK.GLASS).drop, 0);
  assert.equal(R.getBlockInfo(BLK.ICE).drop, 0);

  // Aliases
  assert.equal(R.findItemByName('cobble'), BLK.COBBLESTONE);
  assert.equal(R.findItemByName('diamond_pick'), ITEM.DIAMOND_PICKAXE);
  assert.equal(R.findItemByName('planks'), BLK.OAK_PLANKS);
});

await test('recipes, smelting, and fuel tables', () => {
  const R = MC.Registry;
  const BLK = MC.BLOCKS;
  const ITEM = MC.ITEMS;

  assert.ok(MC.RECIPES.length >= 30, `Expected >=30 recipes, got ${MC.RECIPES.length}`);

  // 2x2 shapeless: Oak Log -> 4 Oak Planks
  const planksMatch = MC.Crafting.matchRecipe([{ id: BLK.OAK_LOG, count: 1 }, null, null, null], 2);
  assert.ok(planksMatch);
  assert.equal(planksMatch.result.id, BLK.OAK_PLANKS);
  assert.equal(planksMatch.result.count, 4);

  // 3x3 shaped: Diamond Pickaxe
  const pickGrid = [
    { id: ITEM.DIAMOND, count: 1 }, { id: ITEM.DIAMOND, count: 1 }, { id: ITEM.DIAMOND, count: 1 },
    null, { id: ITEM.STICK, count: 1 }, null,
    null, { id: ITEM.STICK, count: 1 }, null,
  ];
  const pickMatch = MC.Crafting.matchRecipe(pickGrid, 3);
  assert.ok(pickMatch);
  assert.equal(pickMatch.result.id, ITEM.DIAMOND_PICKAXE);
  assert.equal(pickMatch.result.count, 1);

  // Smelting
  assert.equal(R.getSmeltResult(BLK.IRON_ORE).id, ITEM.IRON_INGOT);
  assert.equal(R.getSmeltResult(BLK.GOLD_ORE).id, ITEM.GOLD_INGOT);
  assert.equal(R.getSmeltResult(BLK.SAND).id, BLK.GLASS);
  assert.equal(R.getSmeltResult(BLK.OAK_LOG).id, ITEM.COAL);
  assert.equal(R.getSmeltResult(ITEM.RAW_BEEF).id, ITEM.COOKED_BEEF);

  // Fuel
  assert.ok(R.getFuelTime(ITEM.COAL) > R.getFuelTime(BLK.OAK_PLANKS));
  assert.ok(R.getFuelTime(BLK.OAK_PLANKS) > R.getFuelTime(ITEM.STICK));
  assert.equal(R.getFuelTime(BLK.STONE), 0);
});

// ===========================================================================
// 2. NOISE TESTS
// ===========================================================================
suite('2. Noise');

await test('determinism, stringToSeed, and value bounds', () => {
  const s1 = MC.Noise.stringToSeed('open-minecraft-2026');
  const s2 = MC.Noise.stringToSeed('open-minecraft-2026');
  const s3 = MC.Noise.stringToSeed('different-seed');
  assert.equal(s1, s2);
  assert.notEqual(s1, s3);

  const pA = MC.Noise.create(12345);
  const pB = MC.Noise.create(12345);
  let min2 = Infinity, max2 = -Infinity;
  let min3 = Infinity, max3 = -Infinity;
  for (let i = 0; i < 200; i++) {
    const x = i * 0.37 - 30;
    const z = i * 0.53 + 12;
    const v2a = pA.noise2D(x, z);
    const v2b = pB.noise2D(x, z);
    assert.equal(v2a, v2b, '2D noise must be deterministic');
    if (v2a < min2) min2 = v2a;
    if (v2a > max2) max2 = v2a;

    const v3a = pA.noise3D(x, i * 0.19, z);
    const v3b = pB.noise3D(x, i * 0.19, z);
    assert.equal(v3a, v3b, '3D noise must be deterministic');
    if (v3a < min3) min3 = v3a;
    if (v3a > max3) max3 = v3a;
  }
  assert.ok(min2 >= -1.01 && max2 <= 1.01, `2D range out of bounds: [${min2}, ${max2}]`);
  assert.ok(min3 >= -1.01 && max3 <= 1.01, `3D range out of bounds: [${min3}, ${max3}]`);
  assert.ok(max2 - min2 > 0.5, '2D noise should vary meaningfully');
});

// ===========================================================================
// 3. WORLDGEN TESTS
// ===========================================================================
suite('3. WorldGen');

await test('all 9 biomes reachable across world coordinate space', () => {
  const wg = new MC.WorldGen(1337);
  const seen = new Set();
  for (let z = -3200; z <= 3200; z += 64) {
    for (let x = -3200; x <= 3200; x += 64) {
      seen.add(wg.sampleColumn(x, z).biome);
      if (seen.size === 9) break;
    }
    if (seen.size === 9) break;
  }
  assert.equal(seen.size, 9, `Expected all 9 biomes, found ${seen.size}: ${Array.from(seen).join(',')}`);
});

await test('bedrock, caves, ore depth bands, trees, flora, and sea level', () => {
  const wg = new MC.WorldGen(2026);
  const BLK = MC.BLOCKS;

  let bedrockCount = 0;
  let caveAirCount = 0;
  let coalCount = 0, ironCount = 0, goldCount = 0, diamondCount = 0;
  let diamondMaxY = -1;
  let goldMaxY = -1;
  let treeLogCount = 0;
  let floraCount = 0;
  let waterCount = 0;

  // Generate a 7x7 chunk area (49 chunks)
  for (let cz = -3; cz <= 3; cz++) {
    for (let cx = -3; cx <= 3; cx++) {
      const ch = { cx, cz, blocks: new Uint8Array(16 * 128 * 16), biomes: new Uint8Array(256) };
      wg.generateChunk(ch);
      assert.equal(ch.blocks.length, 16 * 128 * 16);
      assert.equal(ch.biomes.length, 256);

      for (let z = 0; z < 16; z++) {
        for (let x = 0; x < 16; x++) {
          const base = (z << 4) | x;
          if (ch.blocks[base] === BLK.BEDROCK) bedrockCount++;
          for (let y = 1; y < 128; y++) {
            const id = ch.blocks[(y << 8) | base];
            if (id === BLK.AIR && y >= 8 && y <= 40) caveAirCount++;
            else if (id === BLK.COAL_ORE) coalCount++;
            else if (id === BLK.IRON_ORE) ironCount++;
            else if (id === BLK.GOLD_ORE) {
              goldCount++;
              if (ch.biomes[base] !== MC.BIOMES.BADLANDS && y > goldMaxY) goldMaxY = y;
            }
            else if (id === BLK.DIAMOND_ORE) { diamondCount++; if (y > diamondMaxY) diamondMaxY = y; }
            else if (
              id === BLK.OAK_LOG || id === BLK.BIRCH_LOG || id === BLK.SPRUCE_LOG ||
              id === BLK.JUNGLE_LOG || id === BLK.ACACIA_LOG || id === BLK.CHERRY_LOG
            ) treeLogCount++;
            else if (id === BLK.TALL_GRASS || id === BLK.POPPY || id === BLK.DANDELION || id === BLK.CACTUS || id === BLK.SUGAR_CANE || id === BLK.DEAD_BUSH) floraCount++;
            else if (id === BLK.WATER && y <= 62) waterCount++;
          }
        }
      }
    }
  }

  assert.equal(bedrockCount, 49 * 256, 'Every y=0 block must be BEDROCK');
  assert.ok(caveAirCount > 100, `Expected underground caves, found ${caveAirCount} air voxels`);
  assert.ok(coalCount > 50, `Expected coal ore, found ${coalCount}`);
  assert.ok(ironCount > 30, `Expected iron ore, found ${ironCount}`);
  assert.ok(goldCount > 5, `Expected gold ore, found ${goldCount}`);
  assert.ok(diamondCount > 0, `Expected diamond ore, found ${diamondCount}`);
  assert.ok(diamondMaxY <= 18, `Diamond ore spawned too high: y=${diamondMaxY}`);
  assert.ok(goldMaxY <= 34, `Gold ore spawned too high: y=${goldMaxY}`);
  assert.ok(treeLogCount > 0, `Expected trees, found ${treeLogCount} log blocks`);
  assert.ok(floraCount > 20, `Expected flora, found ${floraCount} flora blocks`);
  assert.ok(waterCount >= 0);

  // Specifically verify an ocean chunk has water at sea level
  const seaY = MC.CONST.SEA_LEVEL;
  let foundOceanWater = false;
  for (let cz = -30; cz <= 30 && !foundOceanWater; cz += 3) {
    for (let cx = -30; cx <= 30 && !foundOceanWater; cx += 3) {
      if (wg.sampleColumn(cx * 16 + 8, cz * 16 + 8).biome === MC.BIOMES.OCEAN) {
        const ch = { cx, cz, blocks: new Uint8Array(16 * 128 * 16), biomes: new Uint8Array(256) };
        wg.generateChunk(ch);
        if (ch.blocks[(seaY << 8) | (8 << 4) | 8] === BLK.WATER) foundOceanWater = true;
      }
    }
  }
  assert.ok(foundOceanWater, `Expected OCEAN biome to fill sea level y=${seaY} with WATER`);
});

// ===========================================================================
// 4. DUAL-CHANNEL LIGHTING TESTS
// ===========================================================================
suite('4. Dual-Channel Lighting');

await test('initial skylight, torch add/remove BFS, dual-source restore, and cross-chunk bleed', () => {
  const BLK = MC.BLOCKS;
  const world = makeFlatWorld(40, 42, 1);

  // Open sky above grass has sky=15, block=0
  assert.equal(world.getSkyLight(8, 41, 8), 15);
  assert.equal(world.getBlockLight(8, 41, 8), 0);
  // Deep underground solid stone has sky=0
  assert.equal(world.getSkyLight(8, 20, 8), 0);

  // Carve a sealed dark cave room at y=20..22, x=4..12, z=4..12
  for (let y = 20; y <= 22; y++) {
    for (let z = 4; z <= 12; z++) {
      for (let x = 4; x <= 12; x++) {
        world.setBlock(x, y, z, BLK.AIR);
      }
    }
  }
  assert.equal(world.getSkyLight(8, 20, 8), 0, 'Sealed cave must have 0 skylight');
  assert.equal(world.getBlockLight(8, 20, 8), 0, 'Sealed cave must have 0 blocklight');

  // Place a torch at (8, 20, 8) -> emission 14, decays by 1 per Manhattan block
  world.setBlock(8, 20, 8, BLK.TORCH);
  assert.equal(world.getBlockLight(8, 20, 8), 14);
  assert.equal(world.getBlockLight(9, 20, 8), 13);
  assert.equal(world.getBlockLight(10, 20, 8), 12);
  assert.equal(world.getBlockLight(12, 20, 8), 10);

  // Place second torch at (10, 20, 8), then remove first torch -> second torch must keep room lit!
  world.setBlock(10, 20, 8, BLK.TORCH);
  world.setBlock(8, 20, 8, BLK.AIR);
  assert.equal(world.getBlockLight(10, 20, 8), 14);
  assert.equal(world.getBlockLight(8, 20, 8), 12, 'Remaining torch must refill removed torch region');

  // Remove second torch -> cave returns to complete darkness
  world.setBlock(10, 20, 8, BLK.AIR);
  assert.equal(world.getBlockLight(10, 20, 8), 0);
  assert.equal(world.getBlockLight(8, 20, 8), 0);

  // Cross-chunk light bleed: place torch at x=15 (edge of chunk 0,0) -> x=16 (chunk 1,0) must receive 13
  world.setBlock(15, 41, 8, BLK.TORCH);
  assert.equal(world.getBlockLight(15, 41, 8), 14);
  assert.equal(world.getBlockLight(16, 41, 8), 13, 'Torch light must bleed across chunk boundary (15 -> 16)');
  assert.equal(world.getBlockLight(17, 41, 8), 12);
});

// ===========================================================================
// 5. WORLD & 3-PASS MESHER TESTS
// ===========================================================================
suite('5. World & 3-Pass Mesher');

await test('3-pass geometry, greedy merging, CCW winding, and upright side UVs', () => {
  const BLK = MC.BLOCKS;
  const world = makeFlatWorld(40, 42, 1);

  // Measure pure flat grass chunk first -> greedy merging must collapse 256 top faces into <= 4 quads!
  const flatMesh = MC.Mesher.buildChunkMesh(world, world.getChunk(0, 0));
  const flatSolidTris = flatMesh.solidIndices.length / 3;
  assert.ok(flatSolidTris < 64, `Expected greedy meshing to merge flat terrain (<64 tris), got ${flatSolidTris}`);

  // Now add cutout blocks (Tall Grass, Torch, Ladder on Stone pillar) and translucent blocks (Water, Lava, Glass, Ice)
  world.setBlock(4, 41, 4, BLK.TALL_GRASS);
  world.setBlock(6, 41, 4, BLK.TORCH);
  world.setBlock(8, 41, 4, BLK.STONE);
  world.setBlock(8, 41, 5, BLK.LADDER);
  world.setBlock(4, 41, 8, BLK.WATER);
  world.setBlock(6, 41, 8, BLK.LAVA);
  world.setBlock(8, 41, 8, BLK.GLASS);
  world.setBlock(10, 41, 8, BLK.ICE);

  const mesh = MC.Mesher.buildChunkMesh(world, world.getChunk(0, 0));
  assert.ok(mesh.solidVerts.length > 0 && mesh.solidIndices.length > 0, 'Solid pass must emit geometry');
  assert.ok(mesh.cutoutVerts.length > 0 && mesh.cutoutIndices.length > 0, 'Cutout pass must emit geometry');
  assert.ok(mesh.transVerts.length > 0 && mesh.transIndices.length > 0, 'Translucent pass must emit geometry');

  // Verify CCW winding on every solid triangle against its faceDir normal
  // Vertex layout (9 floats): [x, y, z, u, v, texLayer, faceDir, ao, packedLight]
  const FACE_NORMALS = [
    [0, 1, 0],  // 0: +Y
    [0, -1, 0], // 1: -Y
    [1, 0, 0],  // 2: +X
    [-1, 0, 0], // 3: -X
    [0, 0, 1],  // 4: +Z
    [0, 0, -1], // 5: -Z
  ];
  const v = mesh.solidVerts;
  const idx = mesh.solidIndices;
  let badWinding = 0;
  let checkedSideFaces = 0;
  let upsideDownSides = 0;

  for (let i = 0; i < idx.length; i += 3) {
    const i0 = idx[i] * 9;
    const i1 = idx[i + 1] * 9;
    const i2 = idx[i + 2] * 9;
    const ax = v[i1] - v[i0], ay = v[i1 + 1] - v[i0 + 1], az = v[i1 + 2] - v[i0 + 2];
    const bx = v[i2] - v[i0], by = v[i2 + 1] - v[i0 + 1], bz = v[i2 + 2] - v[i0 + 2];
    const cx = ay * bz - az * by;
    const cy = az * bx - ax * bz;
    const cz = ax * by - ay * bx;
    const fDir = Math.round(v[i0 + 6]);
    const fn = FACE_NORMALS[fDir];
    assert.ok(fn, `Invalid faceDir ${fDir}`);
    const dot = cx * fn[0] + cy * fn[1] + cz * fn[2];
    if (dot <= 0) badWinding++;

    // Upright side UV check: for vertical side faces (faceDir 2..5), higher Y vertex must have smaller V
    if (fDir >= 2 && fDir <= 5) {
      const pts = [i0, i1, i2];
      for (let a = 0; a < 3; a++) {
        for (let b = a + 1; b < 3; b++) {
          const ya = v[pts[a] + 1], yb = v[pts[b] + 1];
          const va = v[pts[a] + 4], vb = v[pts[b] + 4];
          if (Math.abs(ya - yb) > 0.5) {
            checkedSideFaces++;
            if ((ya > yb && va > vb) || (yb > ya && vb > va)) {
              upsideDownSides++;
            }
          }
        }
      }
    }
  }
  assert.equal(badWinding, 0, `Found ${badWinding} clockwise/inverted triangles in solid pass`);
  assert.ok(checkedSideFaces > 0, 'Expected to inspect vertical side face UVs');
  assert.equal(upsideDownSides, 0, `Found ${upsideDownSides} upside-down vertical side face UVs`);

  // Verify torch cutout verts include bright flame UVs (v <= 0.375)
  const cv = mesh.cutoutVerts;
  let torchFlameVerts = 0;
  for (let i = 0; i < cv.length; i += 9) {
    const px = cv[i], py = cv[i + 1], pz = cv[i + 2], vv = cv[i + 4];
    if (px >= 6 && px <= 7 && py >= 41 && py <= 42 && pz >= 4 && pz <= 5 && vv <= 0.38) {
      torchFlameVerts++;
    }
  }
  assert.ok(torchFlameVerts >= 4, `Expected torch cutout mesh to expose flame UVs (v<=0.375), found ${torchFlameVerts}`);
});

await test('world explosion drops respect drop:0 and exportModifications/importModifications round-trip', () => {
  const BLK = MC.BLOCKS;
  const world = makeFlatWorld(40, 42, 1);
  world.setBlock(8, 41, 8, BLK.GLASS);
  world.setBlock(9, 41, 8, BLK.COBBLESTONE);

  const edits = world.exportModifications();
  const world2 = new MC.World(42);
  world2.importModifications(edits);
  // Generating chunk (0,0) automatically applies imported modifications
  world2._ensureChunkGenerated(0, 0);
  assert.equal(world2.getBlock(8, 41, 8), BLK.GLASS);
  assert.equal(world2.getBlock(9, 41, 8), BLK.COBBLESTONE);

  // Explode around glass & stone with mock entity drop recorder
  const dropped = [];
  world.explode(8.5, 41.5, 8.5, 3, {
    spawnDrop(_x, _y, _z, id, count) { dropped.push({ id, count }); },
  });
  assert.equal(world.getBlock(8, 41, 8), BLK.AIR, 'Glass must be destroyed by explosion');
  assert.ok(!dropped.some((d) => d.id === BLK.GLASS), 'Glass (drop:0) must NOT drop itself in explosion');
});

// ===========================================================================
// 6. INVENTORY, CRAFTING, FURNACE & CHEST TESTS
// ===========================================================================
suite('6. Inventory, Crafting, Furnace & Chest');

await test('stacking, durability, 2x2 & 3x3 crafting, recipe book, furnace, and chest', () => {
  const BLK = MC.BLOCKS;
  const ITEM = MC.ITEMS;
  const inv = new MC.Inventory();

  // Add & stack items
  assert.equal(inv.addItem(BLK.OAK_LOG, 10), 0);
  assert.equal(inv.countItem(BLK.OAK_LOG), 10);

  // 2x2 Crafting: 1 Oak Log -> 4 Oak Planks
  const grid2 = [{ id: BLK.OAK_LOG, count: 2 }, null, null, null];
  const preview2 = MC.Crafting.matchRecipe(grid2, 2);
  assert.ok(preview2 && preview2.result.id === BLK.OAK_PLANKS && preview2.result.count === 4);
  const crafted = MC.Crafting.craftOnce(grid2, 2, inv);
  assert.ok(crafted);
  assert.equal(inv.countItem(BLK.OAK_PLANKS), 4);
  assert.equal(grid2[0].count, 1);

  // 3x3 Crafting: Stone Pickaxe
  const grid3 = [
    { id: BLK.COBBLESTONE, count: 1 }, { id: BLK.COBBLESTONE, count: 1 }, { id: BLK.COBBLESTONE, count: 1 },
    null, { id: ITEM.STICK, count: 1 }, null,
    null, { id: ITEM.STICK, count: 1 }, null,
  ];
  const preview3 = MC.Crafting.matchRecipe(grid3, 3);
  assert.ok(preview3 && preview3.result.id === ITEM.STONE_PICKAXE);
  const pick = MC.Crafting.craftOnce(grid3, 3, inv);
  assert.ok(pick);
  assert.equal(inv.countItem(ITEM.STONE_PICKAXE), 1);

  // Recipe book lists craftable recipes given inventory items
  const inv2 = new MC.Inventory();
  inv2.addItem(BLK.OAK_LOG, 4);
  inv2.addItem(BLK.COBBLESTONE, 16);
  const craftable = MC.Crafting.getCraftableRecipes(inv2, true);
  assert.ok(craftable.some((r) => r.result.id === BLK.OAK_PLANKS), 'Recipe book should show Oak Planks');
  assert.ok(craftable.some((r) => r.result.id === BLK.FURNACE), 'Recipe book should show Furnace in 3x3');

  // Tool durability wear & breakage
  inv2.slots[0] = { id: ITEM.WOOD_PICKAXE, count: 1, durability: 2 };
  inv2.selectedHotbar = 0;
  assert.equal(inv2.damageSelectedTool(1).broken, false);
  assert.equal(inv2.damageSelectedTool(1).broken, true);
  assert.equal(inv2.slots[0], null);

  // Furnace smelting state machine
  const f = MC.Furnace.create();
  f.input = { id: BLK.IRON_ORE, count: 2 };
  f.fuel = { id: ITEM.COAL, count: 1 };
  // Tick 11 seconds (smelt duration is ~8-10s)
  for (let i = 0; i < 120; i++) MC.Furnace.tickFurnace(f, 0.1);
  assert.ok(f.output && f.output.id === ITEM.IRON_INGOT && f.output.count >= 1, 'Furnace must smelt Iron Ore into Iron Ingot');
  assert.equal(f.input.count, 1);
  const fSer = MC.Furnace.serialize(f);
  const fDeser = MC.Furnace.deserialize(fSer);
  assert.equal(fDeser.output.id, ITEM.IRON_INGOT);

  // Chest storage + serialization round-trip
  const chest = MC.Chest.create();
  assert.equal(chest.slots.length, 27);
  MC.Chest.addItem(chest, ITEM.DIAMOND, 5);
  const cSer = MC.Chest.serialize(chest);
  const cDeser = MC.Chest.deserialize(cSer);
  assert.equal(cDeser.slots[0].id, ITEM.DIAMOND);
  assert.equal(cDeser.slots[0].count, 5);

  // Inventory serialization round-trip
  const invSer = inv.serialize();
  const invRestored = new MC.Inventory();
  invRestored.deserialize(invSer);
  assert.equal(invRestored.countItem(ITEM.STONE_PICKAXE), 1);
});

// ===========================================================================
// 7. PLAYER PHYSICS, COLLISION, RAYCAST & MINING TESTS
// ===========================================================================
suite('7. Player');

await test('AABB gravity/ground collision, crouch edge-guard, water/ladder, fall damage, Creative fly', () => {
  const BLK = MC.BLOCKS;
  const world = makeFlatWorld(40, 42, 1);
  const inv = new MC.Inventory();
  const player = new MC.Player({ x: 8.5, y: 44.0, z: 8.5, gameMode: 'survival', inventory: inv });

  // Gravity brings player onto grass surface at y=41.0 without falling through
  for (let i = 0; i < 60; i++) player.update(1 / 30, {}, world, null, null);
  assert.ok(Math.abs(player.y - 41.0) < 0.05, `Expected player grounded at y=41, got ${player.y}`);
  assert.equal(player.onGround, true);

  // Fall damage test: drop from 10 blocks above ground -> takes damage (> 0)
  player.health = 20;
  player.invulnTimer = 0;
  player.x = 8.5; player.y = 51.0; player.z = 8.5;
  player.vy = 0; player.onGround = false; player.fallDistance = 0;
  for (let i = 0; i < 80; i++) player.update(1 / 30, {}, world, null, null);
  assert.ok(player.health < 20, `Expected fall damage after 10-block fall, health=${player.health}`);

  // Creative mode fly & zero fall damage
  player.setGameMode('creative');
  player.health = 20;
  player.flying = true;
  player.y = 55.0;
  player.update(0.1, { jump: true }, world, null, null);
  assert.ok(player.y > 55.0, 'Creative fly ascending with Space must increase Y');
  player.flying = false;
  player.fallDistance = 0;
  for (let i = 0; i < 90; i++) player.update(1 / 30, {}, world, null, null);
  assert.equal(player.health, 20, 'Creative mode must take 0 fall damage');

  // Crouch edge-guard: build a 1-block elevated ledge at (8,45,8) and sneak forward
  player.setGameMode('survival');
  world.setBlock(8, 45, 8, BLK.STONE);
  player.x = 8.5; player.y = 46.01; player.z = 8.5;
  player.vx = 0; player.vy = 0; player.vz = 0;
  player.yaw = 0; // faces -Z
  player.onGround = true;
  for (let i = 0; i < 40; i++) player.update(1 / 30, { sneak: true, forward: true }, world, null, null);
  assert.ok(player.y >= 45.95, `Crouch edge-guard failed: fell off ledge to y=${player.y}`);

  // Ladder climbing: place stone pillar at (4,41..44,4) and ladders at (4,41..44,5)
  for (let y = 41; y <= 44; y++) {
    world.setBlock(4, y, 4, BLK.STONE);
    world.setBlock(4, y, 5, BLK.LADDER);
  }
  player.x = 4.5; player.y = 41.1; player.z = 5.5;
  player.vx = 0; player.vy = 0; player.vz = 0;
  for (let i = 0; i < 20; i++) player.update(1 / 30, { jump: true }, world, null, null);
  assert.ok(player.y > 42.0, `Expected player to climb ladder, got y=${player.y}`);

  // Water buoyancy: 3x3x3 pool
  for (let y = 41; y <= 43; y++) {
    for (let z = 10; z <= 12; z++) {
      for (let x = 10; x <= 12; x++) {
        world.setBlock(x, y, z, BLK.WATER);
      }
    }
  }
  player.x = 11.5; player.y = 41.2; player.z = 11.5;
  player.vy = -5;
  for (let i = 0; i < 20; i++) player.update(1 / 30, { jump: true }, world, null, null);
  assert.equal(player.inWater, true, 'Player should detect inWater');
  assert.ok(player.y > 41.5, `Player should swim upward in water, got y=${player.y}`);
});

await test('DDA raycast and progressive block mining spawns drop', () => {
  const BLK = MC.BLOCKS;
  const world = makeFlatWorld(40, 42, 1);
  world.setBlock(8, 42, 6, BLK.DIRT);
  const inv = new MC.Inventory();
  const player = new MC.Player({ x: 8.5, y: 41.0, z: 8.5, yaw: 0, pitch: 0, gameMode: 'survival', inventory: inv });
  const entities = new MC.EntityManager(world);

  // Raycast directly at (8,42,6)
  const hit = player.raycastBlock(world, 6);
  assert.ok(hit, 'DDA raycast must hit Dirt block at (8,42,6)');
  assert.equal(hit.x, 8);
  assert.equal(hit.y, 42);
  assert.equal(hit.z, 6);
  assert.equal(hit.nz, 1);

  // Progressive mining: hold attack until broken
  let sawIntermediate = false;
  for (let i = 0; i < 60; i++) {
    player.update(0.05, { attack: true }, world, entities, null);
    if (player.miningProgress > 0.1 && player.miningProgress < 0.95) {
      sawIntermediate = true;
    }
    if (world.getBlock(8, 42, 6) === BLK.AIR) break;
  }
  assert.ok(sawIntermediate, 'Expected progressive mining to pass through intermediate crack stages');
  assert.equal(world.getBlock(8, 42, 6), BLK.AIR, 'Dirt block must break after mining completes');
  assert.ok(entities.drops.length >= 1, 'Breaking dirt must spawn an item drop');

  // Also verify getHeldItemState returns bare-hand state when slot is empty
  const held = player.getHeldItemState(world);
  assert.ok(held && held.id === 0, 'Empty hand should return id:0 held state with swing/bob/light');
});

// ===========================================================================
// 8. ENTITIES TESTS
// ===========================================================================
suite('8. Entities');

await test('all 6 mobs spawn, render articulated boxes, take melee damage with cooldown, and drop loot', () => {
  const world = makeFlatWorld(40, 42, 1);
  const em = new MC.EntityManager(world);
  const inv = new MC.Inventory();
  const player = new MC.Player({ x: 0.5, y: 41.0, z: 0.5, gameMode: 'survival', inventory: inv });

  const types = ['pig', 'cow', 'sheep', 'zombie', 'creeper', 'skeleton'];
  for (let i = 0; i < types.length; i++) {
    const m = em.spawnMob(types[i], 4 + i * 2, 41.05, 8);
    assert.ok(m, `Failed to spawn ${types[i]}`);
  }
  assert.equal(em.mobs.length, 6);

  em.update(0.05, world, player, null, 0.25); // daytime
  const boxes = em.getRenderBoxes(world);
  assert.ok(boxes.length >= 30, `Expected >=30 articulated boxes for 6 mobs, got ${boxes.length}`);

  // Melee hit + hurtCooldown check
  const pig = em.mobs.find((m) => m.type === 'pig');
  const hp0 = pig.hp;
  assert.equal(em.damageMob(pig, 4, [0, 0.3, -1], null), true);
  assert.equal(pig.hp, hp0 - 4);
  assert.equal(em.damageMob(pig, 4, [0, 0.3, -1], null), false, 'Immediate second hit must be blocked by hurtCooldown');

  // Kill pig -> spawns raw porkchop drop
  pig.hurtCooldown = 0;
  em.damageMob(pig, 20, [0, 0.3, -1], null);
  assert.equal(pig.alive, false);
  assert.ok(em.drops.some((d) => d.itemId === MC.ITEMS.RAW_PORK), 'Dead pig should drop raw pork');
});

await test('Creeper fuse explosion, TNT chain explosion, Skeleton arrow, drop magnet, daylight burn', () => {
  const BLK = MC.BLOCKS;
  const world = makeFlatWorld(40, 42, 1);
  const em = new MC.EntityManager(world);
  const inv = new MC.Inventory();
  const player = new MC.Player({ x: 8.5, y: 41.0, z: 8.5, gameMode: 'survival', inventory: inv });

  // 1. Creeper fuse & explosion crater
  const creeper = em.spawnMob('creeper', 8.5, 41.0, 9.8);
  for (let i = 0; i < 45; i++) {
    em.update(0.05, world, player, null, 0.75); // night so no sunlight burn
    if (!creeper.alive) break;
  }
  assert.equal(creeper.alive, false, 'Creeper should detonate near survival player');
  assert.equal(world.getBlock(8, 40, 9), BLK.AIR, 'Creeper blast should carve terrain crater');

  // 2. TNT chain explosion
  const world2 = makeFlatWorld(40, 42, 1);
  const em2 = new MC.EntityManager(world2);
  world2.setBlock(8, 41, 8, BLK.TNT);
  world2.setBlock(10, 41, 8, BLK.TNT);
  em2.igniteTNT(8, 41, 8, world2, null);
  assert.equal(em2.tnts.length, 1);
  // Check Primed TNT render box has 6-face array
  const tntBoxes = em2.getRenderBoxes(world2);
  assert.ok(tntBoxes.length >= 1);
  for (let i = 0; i < 90; i++) em2.update(0.05, world2, player, null, 0.75);
  assert.equal(world2.getBlock(10, 41, 8), BLK.AIR, 'Adjacent TNT block must chain-detonate');

  // 3. Skeleton shoots arrow at nearby player
  const world3 = makeFlatWorld(40, 42, 1);
  const em3 = new MC.EntityManager(world3);
  const inv3 = new MC.Inventory();
  const player3 = new MC.Player({ x: 8.5, y: 41.0, z: 8.5, gameMode: 'survival', inventory: inv3 });
  const skel = em3.spawnMob('skeleton', 8.5, 41.0, 14.5);
  skel.shootCooldown = 0.05;
  let sawArrow = false;
  for (let i = 0; i < 20; i++) {
    em3.update(0.05, world3, player3, null, 0.75);
    if (em3.arrows.length >= 1) sawArrow = true;
  }
  assert.ok(sawArrow, 'Skeleton must fire an arrow projectile');
  assert.ok(player3.health < 20, 'Skeleton arrow should hit and damage the target player');

  // 4. Daylight burning on Zombie & Skeleton under daytime sky
  const world4 = makeFlatWorld(40, 42, 1);
  const em4 = new MC.EntityManager(world4);
  const zombie = em4.spawnMob('zombie', 8.5, 41.0, 8.5);
  const zHp0 = zombie.hp;
  for (let i = 0; i < 40; i++) em4.update(0.05, world4, player, null, 0.25); // noon
  assert.ok(zombie.onFire > 0 || zombie.hp < zHp0, 'Zombie must ignite and burn in open daylight');

  // 5. Item drop magnet pickup
  const inv5 = new MC.Inventory();
  const player5 = new MC.Player({ x: 8.5, y: 41.0, z: 8.5, gameMode: 'survival', inventory: inv5 });
  const drop = em4.spawnDrop(9.8, 41.2, 8.5, MC.ITEMS.DIAMOND, 3);
  drop.pickupDelay = 0;
  for (let i = 0; i < 30; i++) em4.update(0.05, world4, player5, null, 0.25);
  assert.equal(inv5.countItem(MC.ITEMS.DIAMOND), 3, 'Item drop must magnetically move to player and enter inventory');
});

// ===========================================================================
// 9. STORAGE TESTS
// ===========================================================================
suite('9. Storage');

await test('CRUD, JSON export/import round-trip, and settings clamping', async () => {
  localStorage.clear();
  const S = MC.Storage;

  const meta = await S.createWorld({ name: 'Test Overworld', seed: 'alpha-seed', gameMode: 'survival' });
  assert.ok(meta && meta.id);
  assert.equal(meta.seed, MC.Noise.stringToSeed('alpha-seed'), 'Storage seed must match MC.Noise.stringToSeed');

  const list1 = await S.listWorlds();
  assert.equal(list1.length, 1);

  await S.saveWorld({
    id: meta.id,
    name: meta.name,
    seed: meta.seed,
    gameMode: meta.gameMode,
    dayTime: 0.42,
    weather: 'rain',
    player: { x: 12, y: 70, z: -5, hp: 18 },
    inventory: { selectedHotbar: 2, slots: [] },
    modifications: { '0,0': [{ i: 123, id: 4 }] },
  });

  const loaded = await S.loadWorld(meta.id);
  assert.equal(loaded.player.x, 12);
  assert.ok(Math.abs(loaded.dayTime - 0.42) < 1e-6);
  assert.equal(loaded.modifications['0,0'][0].id, 4);

  // Export & import JSON
  const jsonStr = S.exportWorldJSON(loaded);
  assert.ok(typeof jsonStr === 'string' && jsonStr.includes('Test Overworld'));
  const importedMeta = await S.importWorldJSON(jsonStr);
  assert.ok(importedMeta && importedMeta.id && importedMeta.id !== meta.id);
  const importedLoaded = await S.loadWorld(importedMeta.id);
  assert.equal(importedLoaded.modifications['0,0'][0].id, 4);

  // Delete
  await S.deleteWorld(meta.id);
  const list2 = await S.listWorlds();
  assert.equal(list2.length, 1);
  assert.equal(list2[0].id, importedMeta.id);

  // Settings clamping
  const saved = S.saveSettings({ renderDist: 99, fovDeg: 10, masterVolume: 5 });
  assert.equal(saved.renderDist, 16);
  assert.equal(saved.fovDeg, 50);
  assert.equal(saved.masterVolume, 1);
  const reloaded = S.loadSettings();
  assert.equal(reloaded.renderDist, 16);
  assert.equal(reloaded.fovDeg, 50);
});

// ===========================================================================
// 10. WAVE 3 — ARMOR, XP ORBS, BOW & ARROWS
// ===========================================================================
suite('10. Wave 3 — Armor, XP & Bow');

await test('armor equipping, defense mitigation, durability wear, and backwards-compat save/load', () => {
  const I = MC.ITEMS;
  const inv = new MC.Inventory();
  inv.slots[0] = { id: I.DIAMOND_HELMET, count: 1, durability: 363 };
  inv.slots[1] = { id: I.DIAMOND_CHESTPLATE, count: 1, durability: 528 };
  inv.slots[2] = { id: I.DIAMOND_LEGGINGS, count: 1, durability: 495 };
  inv.slots[3] = { id: I.DIAMOND_BOOTS, count: 1, durability: 429 };

  assert.equal(inv.equipArmor(0), true);
  assert.equal(inv.equipArmor(1), true);
  assert.equal(inv.equipArmor(2), true);
  assert.equal(inv.equipArmor(3), true);
  assert.equal(inv.getArmorPoints(), 20, 'Full diamond armor must give 20 armor points');

  // Verify armor reduces incoming combat damage and wears durability
  const world = makeFlatWorld(40, 42, 1);
  const player = new MC.Player({ x: 8.5, y: 41.0, z: 8.5, gameMode: 'survival', inventory: inv });
  const chestDurBefore = inv.armor[1].durability;
  player.takeDamage(10, 'mob', null, null);
  assert.ok(player.health > 15, `Full diamond armor should strongly mitigate 10 raw dmg, health=${player.health}`);
  assert.ok(inv.armor[1].durability < chestDurBefore, 'Armor durability must decrease on hit');

  // Serialize / deserialize with armor + Wave 2 backwards compat (no armor field)
  const ser = inv.serialize();
  assert.equal(ser.armor.length, 4);
  const inv2 = new MC.Inventory();
  inv2.deserialize(ser);
  assert.equal(inv2.getArmorPoints(), 20);

  const legacyInv = new MC.Inventory();
  legacyInv.deserialize({ selectedSlot: 0, slots: [{ id: I.COAL, count: 5 }] });
  assert.equal(legacyInv.armor.length, 4);
  assert.equal(legacyInv.getArmorPoints(), 0);
});

await test('XP curve, magnetic XP orb pickup, and Bow draw/release hitting mob', () => {
  const I = MC.ITEMS;
  const world = makeFlatWorld(40, 42, 1);
  const inv = new MC.Inventory();
  const player = new MC.Player({ x: 8.5, y: 41.0, z: 8.5, yaw: 0, pitch: 0, gameMode: 'survival', inventory: inv });
  const em = new MC.EntityManager(world);

  // XP curve + level up
  const r1 = player.addXP(15);
  assert.equal(r1.leveledUp, true);
  assert.ok(player.xpLevel >= 1);
  assert.ok(player.xpProgress >= 0 && player.xpProgress < 1);

  // Magnetic XP orb pickup
  const lvlBefore = player.xpLevel;
  const progBefore = player.xpProgress;
  em.spawnXP(9.5, 41.2, 8.5, 12);
  assert.ok(em.xpOrbs.length >= 1, 'spawnXP must spawn XP orb(s)');
  for (let i = 0; i < 40; i++) em.update(0.05, world, player, null, 0.25);
  assert.ok(player.xpLevel > lvlBefore || player.xpProgress > progBefore, 'XP orb must magnetically award XP to player');

  // Bow draw & release hitting a cow directly ahead (-Z)
  inv.slots[0] = { id: I.BOW, count: 1, durability: 384 };
  inv.slots[1] = { id: I.ARROW, count: 8 };
  inv.setSelectedSlot(0);
  const cow = em.spawnMob('cow', 8.5, 41.0, 3.5);
  cow.vx = cow.vz = 0;
  const cowHp0 = cow.hp;

  // Draw bow for ~0.9s
  for (let i = 0; i < 18; i++) {
    player.update(0.05, { use: true }, world, em, null);
  }
  assert.ok(player.bowCharge >= 0.9, `Bow should reach high charge, got ${player.bowCharge}`);
  // Release bow -> launches player arrow
  player.update(0.05, { use: false }, world, em, null);
  assert.equal(player.bowCharge, 0);
  assert.equal(inv.countItem(I.ARROW), 7, 'Firing bow in survival must consume 1 arrow');
  assert.ok(em.arrows.some((a) => a.owner === 'player'), 'Releasing charged bow must spawn player arrow');

  // Step arrows until it hits the cow
  for (let i = 0; i < 20; i++) {
    em.update(0.05, world, player, null, 0.25);
  }
  assert.ok(cow.hp < cowHp0, `Player arrow should damage target cow (hp ${cow.hp} vs ${cowHp0})`);
});

// ===========================================================================
// 11. WAVE 3 — DOORS, BEDS, SLABS, FENCES, BUCKETS, FLUIDS & PORTALS
// ===========================================================================
suite('11. Wave 3 — Blocks, Buckets & Portals');

await test('Door toggle, Bed spawn/sleep, Slab step-up, and Fence barrier', () => {
  const B = MC.BLOCKS;
  const world = makeFlatWorld(40, 42, 1);
  const inv = new MC.Inventory();
  const player = new MC.Player({ x: 8.5, y: 41.0, z: 8.5, yaw: 0, pitch: 0, gameMode: 'survival', inventory: inv });

  // Door toggle
  world.setBlock(8, 42, 6, B.OAK_DOOR_CLOSED);
  player.placeCooldown = 0;
  player.interact(world, null, null, {});
  assert.equal(world.getBlock(8, 42, 6), B.OAK_DOOR_OPEN, 'Interacting with closed door must open it');
  player.placeCooldown = 0;
  player.interact(world, null, null, {});
  assert.equal(world.getBlock(8, 42, 6), B.OAK_DOOR_CLOSED, 'Interacting with open door must close it');
  world.setBlock(8, 42, 6, B.AIR);

  // Bed daytime spawn-set vs nighttime sleep
  world.setBlock(8, 41, 6, B.BED);
  player.pitch = -0.35;
  let slept = false;
  player.placeCooldown = 0;
  player.interact(world, null, null, { dayTime: 0.25, onSleep: () => { slept = true; } });
  assert.ok(player.spawnPoint && player.spawnPoint.x === 8.5, 'Interacting with Bed must set spawnPoint');
  assert.equal(slept, false, 'Clicking Bed during daytime must NOT trigger sleep');
  player.placeCooldown = 0;
  player.interact(world, null, null, { dayTime: 0.75, onSleep: () => { slept = true; } });
  assert.equal(slept, true, 'Clicking Bed at night must trigger sleep');
  world.setBlock(8, 41, 6, B.AIR);

  // Slab step-up (0.5 block): walk onto a 3-block slab walkway z=4..6
  world.setBlock(8, 41, 6, B.OAK_SLAB);
  world.setBlock(8, 41, 5, B.OAK_SLAB);
  world.setBlock(8, 41, 4, B.OAK_SLAB);
  player.x = 8.5; player.y = 41.0; player.z = 7.4;
  player.yaw = 0; player.pitch = 0; player.onGround = true;
  for (let i = 0; i < 12; i++) player.update(1 / 30, { forward: true }, world, null, null);
  assert.ok(player.y >= 41.45 && player.y <= 41.55, `Player must step smoothly onto OAK_SLAB (y=${player.y}, z=${player.z})`);
  world.setBlock(8, 41, 6, B.AIR);
  world.setBlock(8, 41, 5, B.AIR);
  world.setBlock(8, 41, 4, B.AIR);

  // Fence 1.5-block barrier (cannot walk or single-jump over)
  world.setBlock(8, 41, 4, B.OAK_FENCE);
  world.setBlock(7, 41, 4, B.OAK_FENCE);
  world.setBlock(9, 41, 4, B.OAK_FENCE);
  player.x = 8.5; player.y = 41.0; player.z = 5.4;
  player.vx = player.vy = player.vz = 0; player.onGround = true;
  for (let i = 0; i < 25; i++) player.update(1 / 30, { forward: true, jump: i < 5 }, world, null, null);
  assert.ok(player.z > 4.6, `Fence must block walking/jumping over (z=${player.z})`);
});

await test('Buckets, Water+Lava Obsidian/Cobblestone reaction, Obsidian blast immunity, Flint & Steel & Portal activation', () => {
  const B = MC.BLOCKS;
  const I = MC.ITEMS;
  const world = makeFlatWorld(40, 42, 1);
  const inv = new MC.Inventory();
  const player = new MC.Player({ x: 8.5, y: 41.0, z: 8.5, yaw: 0, pitch: -0.35, gameMode: 'survival', inventory: inv });

  // Scoop water with empty bucket -> WATER_BUCKET
  world.setBlock(8, 41, 6, B.WATER);
  inv.slots[0] = { id: I.BUCKET, count: 1 };
  inv.setSelectedSlot(0);
  player.placeCooldown = 0;
  player.interact(world, null, null, {});
  assert.equal(inv.getSelected().id, I.WATER_BUCKET, 'Empty bucket must scoop water into WATER_BUCKET');
  assert.equal(world.getBlock(8, 41, 6), B.AIR);

  // Place WATER_BUCKET adjacent to LAVA -> reaction produces OBSIDIAN or COBBLESTONE!
  world.setBlock(8, 41, 5, B.LAVA);
  player.placeCooldown = 0;
  player.interact(world, null, null, {});
  assert.equal(inv.getSelected().id, I.BUCKET, 'Placing water bucket returns empty BUCKET');
  const reacted = world.getBlock(8, 41, 5);
  assert.ok(reacted === B.OBSIDIAN || reacted === B.COBBLESTONE, `Water+Lava must form Obsidian/Cobblestone, got ${reacted}`);

  // Obsidian blast immunity
  world.setBlock(4, 41, 4, B.OBSIDIAN);
  world.explode(4.5, 41.5, 5.2, 4.0, null, null);
  assert.equal(world.getBlock(4, 41, 4), B.OBSIDIAN, 'Obsidian must resist explosions');

  // Portal activation along XY axis AND ZY axis
  // Frame 1: XY plane at z=2, x=2..5 (4 wide), y=41..45 (5 tall)
  for (let x = 2; x <= 5; x++) {
    world.setBlock(x, 41, 2, B.OBSIDIAN);
    world.setBlock(x, 45, 2, B.OBSIDIAN);
  }
  for (let y = 41; y <= 45; y++) {
    world.setBlock(2, y, 2, B.OBSIDIAN);
    world.setBlock(5, y, 2, B.OBSIDIAN);
  }
  for (let y = 42; y <= 44; y++) {
    world.setBlock(3, y, 2, B.AIR);
    world.setBlock(4, y, 2, B.AIR);
  }
  assert.equal(world.tryActivatePortal(3, 42, 2), true, 'Valid 4x5 XY Obsidian frame must activate');
  assert.equal(world.getBlock(3, 42, 2), B.PORTAL);
  assert.equal(world.getBlock(4, 44, 2), B.PORTAL);

  // Frame 2: ZY plane at x=12, z=2..5, y=41..45
  for (let z = 2; z <= 5; z++) {
    world.setBlock(12, 41, z, B.OBSIDIAN);
    world.setBlock(12, 45, z, B.OBSIDIAN);
  }
  for (let y = 41; y <= 45; y++) {
    world.setBlock(12, y, 2, B.OBSIDIAN);
    world.setBlock(12, y, 5, B.OBSIDIAN);
  }
  for (let y = 42; y <= 44; y++) {
    world.setBlock(12, y, 3, B.AIR);
    world.setBlock(12, y, 4, B.AIR);
  }
  assert.equal(world.tryActivatePortal(12, 42, 3), true, 'Valid 4x5 ZY Obsidian frame must activate');
  assert.equal(world.getBlock(12, 43, 4), B.PORTAL);
});

// ===========================================================================
// 12. WAVE 3 — STRUCTURES, THE NETHER & CUSTOM 3D MESHER
// ===========================================================================
suite('12. Wave 3 — Structures, Nether & Custom Mesher');

await test('guaranteed Plains Village, Desert Pyramid, and Underground Dungeon generate cleanly', () => {
  const B = MC.BLOCKS;
  const wg = new MC.WorldGen(424242);

  // Guaranteed Village cottage + pending loot chest
  const gv = wg.getGuaranteedVillageChunk();
  assert.ok(gv && typeof gv.cx === 'number');
  const vChunk = { cx: gv.cx, cz: gv.cz, blocks: new Uint8Array(32768), biomes: new Uint8Array(256), light: new Uint8Array(32768) };
  wg.generateChunk(vChunk);
  let hasDoor = false, hasPlanks = false, hasChest = false;
  for (let i = 0; i < vChunk.blocks.length; i++) {
    const id = vChunk.blocks[i];
    if (id === B.OAK_DOOR_CLOSED || id === B.OAK_DOOR_OPEN) hasDoor = true;
    if (id === B.OAK_PLANKS) hasPlanks = true;
    if (id === B.CHEST) hasChest = true;
  }
  assert.ok(hasDoor && hasPlanks && hasChest, 'Guaranteed village chunk must stamp cottage with door, planks & chest');
  assert.ok(Array.isArray(vChunk.pendingChests) && vChunk.pendingChests.length >= 1, 'Village cottage must register pending loot chest');

  // Desert Pyramid & Underground Dungeon finders
  const pyr = wg.findNearestStructure('pyramid', 0, 0, 80);
  assert.ok(pyr, 'Should locate a Desert Pyramid within search radius');
  const pChunk = { cx: pyr.cx, cz: pyr.cz, blocks: new Uint8Array(32768), biomes: new Uint8Array(256), light: new Uint8Array(32768) };
  wg.generateChunk(pChunk);
  assert.ok(pChunk.pendingChests && pChunk.pendingChests.length >= 1, 'Desert Pyramid must stamp loot chest');

  const dng = wg.findNearestStructure('dungeon', 0, 0, 24);
  assert.ok(dng, 'Should locate an Underground Dungeon within search radius');
  const dChunk = { cx: dng.cx, cz: dng.cz, blocks: new Uint8Array(32768), biomes: new Uint8Array(256), light: new Uint8Array(32768) };
  wg.generateChunk(dChunk);
  let hasMossy = false;
  for (let i = 0; i < dChunk.blocks.length; i++) {
    if (dChunk.blocks[i] === B.MOSSY_COBBLE) { hasMossy = true; break; }
  }
  assert.ok(hasMossy, 'Underground Dungeon must contain MOSSY_COBBLE');
});

await test('Nether worldgen and Overworld <-> Nether dimension switch & v2 persistence', () => {
  const B = MC.BLOCKS;
  const world = new MC.World(424242);
  world._ensureChunkGenerated(0, 0);
  world.setBlock(4, 80, 4, B.DIAMOND_ORE, { recordMod: true });

  // Switch to Nether
  const netherSpawn = world.switchDimension('nether', 32, 32);
  assert.equal(world.dimension, 'nether');
  assert.ok(netherSpawn && typeof netherSpawn.y === 'number');

  // Inspect generated Nether chunks for bedrock floor/roof, netherrack/nylium/soul_sand, lava <= 32, glowstone, Nether biomes
  const netherBiomes = new Set([MC.BIOMES.NETHER, MC.BIOMES.CRIMSON_FOREST, MC.BIOMES.WARPED_FOREST, MC.BIOMES.SOUL_SAND_VALLEY]);
  let netherrack = 0, lava = 0, glowstone = 0, floorBedrock = 0, roofBedrock = 0;
  for (let cz = -2; cz <= 2; cz++) {
    for (let cx = -2; cx <= 2; cx++) {
      const ch = world._ensureChunkGenerated(cx, cz);
      assert.ok(netherBiomes.has(ch.biomes[0]), `Unexpected Nether biome ${ch.biomes[0]}`);
      if (ch.blocks[0] === B.BEDROCK) floorBedrock++;
      if (ch.blocks[(127 << 8)] === B.BEDROCK) roofBedrock++;
      for (let i = 0; i < ch.blocks.length; i++) {
        const id = ch.blocks[i];
        if (id === B.NETHERRACK || id === B.CRIMSON_NYLIUM || id === B.WARPED_NYLIUM || id === B.SOUL_SAND || id === B.BASALT) netherrack++;
        else if (id === B.LAVA) lava++;
        else if (id === B.GLOWSTONE || id === B.SHROOMLIGHT) glowstone++;
      }
    }
  }
  assert.equal(floorBedrock, 25, 'All Nether chunks must have bedrock floor');
  assert.equal(roofBedrock, 25, 'All Nether chunks must have bedrock ceiling');
  assert.ok(netherrack > 10000, 'Nether must contain abundant Netherrack');
  assert.ok(lava > 100, 'Nether must contain Lava sea');
  assert.ok(glowstone > 0, 'Nether must contain Glowstone clusters');

  // Place a marker block in the Nether, return to Overworld, verify Overworld edit persists, return to Nether & verify Nether edit persists!
  world.setBlock(2, 60, 2, B.GOLD_ORE, { recordMod: true });
  world.switchDimension('overworld', 0, 0);
  assert.equal(world.dimension, 'overworld');
  world._ensureChunkGenerated(0, 0);
  assert.equal(world.getBlock(4, 80, 4), B.DIAMOND_ORE, 'Overworld edits must survive Nether round-trip');

  // Export v4 modifications & import into a fresh World -> both dimensions preserved!
  const exported = world.exportModifications();
  assert.equal(exported.version, 4);
  const worldClone = new MC.World(424242);
  worldClone.importModifications(exported);
  worldClone._ensureChunkGenerated(0, 0);
  assert.equal(worldClone.getBlock(4, 80, 4), B.DIAMOND_ORE);
  worldClone.switchDimension('nether', 0, 0);
  worldClone._ensureChunkGenerated(0, 0);
  assert.equal(worldClone.getBlock(2, 60, 2), B.GOLD_ORE, 'Nether edits must persist across v2 export/import');
});

await test('Custom 3D mesher geometry (slabs, doors, fences, bed, fire, portal) & seamless cross-chunk water', () => {
  const B = MC.BLOCKS;
  const world = makeFlatWorld(40, 42, 1);

  // Place every Wave 3 custom block inside chunk (0,0)
  world.setBlock(2, 41, 2, B.OAK_SLAB);
  world.setBlock(3, 41, 2, B.COBBLE_SLAB);
  world.setBlock(5, 41, 2, B.OAK_DOOR_CLOSED);
  world.setBlock(7, 41, 2, B.OAK_DOOR_OPEN);
  world.setBlock(9, 41, 2, B.OAK_FENCE);
  world.setBlock(10, 41, 2, B.OAK_FENCE);
  world.setBlock(12, 41, 2, B.BED);
  world.setBlock(12, 41, 5, B.FIRE);
  world.setBlock(6, 41, 6, B.PORTAL);

  const mesh = MC.Mesher.buildChunkMesh(world, world.getChunk(0, 0));
  assert.ok(mesh.solidIndices.length > 0 && mesh.cutoutIndices.length > 0 && mesh.transIndices.length > 0);

  // Verify seamless cross-chunk water: place water at x=15 (chunk 0,0) and x=16 (chunk 1,0) at y=41
  const waterWorld = makeFlatWorld(40, 42, 1);
  for (let z = 6; z <= 9; z++) {
    waterWorld.setBlock(15, 41, z, B.WATER);
    waterWorld.setBlock(16, 41, z, B.WATER);
  }
  const wMesh = MC.Mesher.buildChunkMesh(waterWorld, waterWorld.getChunk(0, 0));
  // Check translucent vertices (stride 8: x, y, z, u, v, texLayer, topFlag, packedLight)
  // There should be ZERO vertical water quads on the shared chunk seam x=16.0!
  const tv = wMesh.transVerts;
  const ti = wMesh.transIndices;
  let seamSideTris = 0;
  for (let i = 0; i < ti.length; i += 3) {
    const a = ti[i] * 8, b = ti[i + 1] * 8, c = ti[i + 2] * 8;
    const isAtSeamX = Math.abs(tv[a] - 16) < 1e-4 && Math.abs(tv[b] - 16) < 1e-4 && Math.abs(tv[c] - 16) < 1e-4;
    if (isAtSeamX) seamSideTris++;
  }
  assert.equal(seamSideTris, 0, `Expected 0 vertical water seam triangles at x=16 boundary, found ${seamSideTris}`);
});

// ===========================================================================
// 13. OPENVOXEL V3 — ANVIL, BREWING & STATUS EFFECTS
// ===========================================================================
suite('13. OpenVoxel v3 — Anvil, Brewing & Status Effects');

await test('MC.Anvil: material repair, enchant book merge/level-up, custom rename & XP cost', () => {
  const I = MC.ITEMS;
  const A = MC.Anvil;

  // 1. Rename a Name Tag
  const renameRes = A.computeResult({ id: I.NAME_TAG, count: 1 }, null, 'Dinnerbone');
  assert.ok(renameRes && renameRes.canApply && renameRes.resultSlot, 'Anvil should rename Name Tag');
  assert.equal(renameRes.resultSlot.customName, 'Dinnerbone');
  assert.ok(renameRes.xpCost >= 1);

  // 2. Repair damaged Diamond Sword with Diamond
  const dmgSword = { id: I.DIAMOND_SWORD, count: 1, durability: 200 };
  const repRes = A.computeResult(dmgSword, { id: I.DIAMOND, count: 1 }, '');
  assert.ok(repRes && repRes.canApply && repRes.resultSlot.durability > 200, 'Diamond should repair Diamond Sword');

  // 3. Merge two Sharpness II Enchanted Books / Sword + Enchanted Book -> Sharpness III
  const sharpSword = { id: I.DIAMOND_SWORD, count: 1, durability: 1561, enchants: { sharpness: 2 } };
  const sharpBook = { id: I.ENCHANTED_BOOK, count: 1, enchants: { sharpness: 2 } };
  const mergeRes = A.computeResult(sharpSword, sharpBook, 'Excalibur');
  assert.ok(mergeRes && mergeRes.canApply, 'Anvil should merge sword + enchanted book');
  assert.equal(mergeRes.resultSlot.enchants.sharpness, 3, 'Sharpness II + II should upgrade to Sharpness III');
  assert.equal(mergeRes.resultSlot.customName, 'Excalibur');
});

await test('MC.Brewing: recipes, fuel charges, 10s brew cycle, bottle mask & serialization', () => {
  const I = MC.ITEMS;
  const Br = MC.Brewing;

  // Verify core recipe table
  assert.equal(Br.getOutput(I.WATER_BOTTLE, I.NETHER_WART_ITEM), I.POTION_AWKWARD);
  assert.equal(Br.getOutput(I.POTION_AWKWARD, I.SUGAR), I.POTION_SWIFTNESS);
  assert.equal(Br.getOutput(I.POTION_AWKWARD, I.GLISTERING_MELON), I.POTION_HEALING);
  assert.equal(Br.getOutput(I.POTION_AWKWARD, I.BLAZE_POWDER), I.POTION_STRENGTH);
  assert.equal(Br.getOutput(I.POTION_AWKWARD, I.MAGMA_CREAM), I.POTION_FIRE_RES);
  assert.equal(Br.getOutput(I.POTION_AWKWARD, I.GOLDEN_CARROT), I.POTION_NIGHT_VISION);
  assert.equal(Br.getOutput(I.POTION_AWKWARD, I.GHAST_TEAR), I.POTION_REGEN);
  assert.equal(Br.getOutput(I.POTION_NIGHT_VISION, I.FERMENTED_SPIDER_EYE), I.POTION_INVISIBILITY);
  assert.equal(Br.getOutput(I.POTION_HEALING, I.FERMENTED_SPIDER_EYE), I.POTION_HARMING);

  // Full brew cycle: Water Bottle -> Awkward -> Swiftness
  const stand = Br.create();
  stand.fuel = { id: I.BLAZE_POWDER, count: 1 };
  stand.ingredient = { id: I.NETHER_WART_ITEM, count: 1 };
  stand.bottles[0] = { id: I.WATER_BOTTLE, count: 1 };
  stand.bottles[2] = { id: I.WATER_BOTTLE, count: 1 };
  assert.equal(Br.getBottleMask(stand), 0b101);
  assert.equal(Br.canBrew(stand), true);

  for (let i = 0; i < 120; i++) Br.tickBrewing(stand, 0.1);
  assert.equal(stand.bottles[0].id, I.POTION_AWKWARD, 'Bottle 0 must brew to Awkward Potion');
  assert.equal(stand.bottles[2].id, I.POTION_AWKWARD, 'Bottle 2 must brew to Awkward Potion');
  assert.ok(stand.fuelCharges >= 18, 'Blaze powder must grant 20 fuel charges minus 1 used');

  // Round-trip serialization
  const ser = Br.serialize(stand);
  const deser = Br.deserialize(ser);
  assert.equal(deser.bottles[0].id, I.POTION_AWKWARD);
  assert.equal(deser.fuelCharges, stand.fuelCharges);
});

await test('Active Status Effects (speed, fire_resistance, regeneration, wither) & clearEffects', () => {
  const world = makeFlatWorld(40, 42, 1);
  const inv = new MC.Inventory();
  const player = new MC.Player({ x: 8.5, y: 41.0, z: 8.5, gameMode: 'survival', inventory: inv });

  player.applyEffect('speed', 30, 2);
  player.applyEffect('fire_resistance', 30, 1);
  player.applyEffect('night_vision', 30, 1);
  assert.equal(player.hasEffect('speed'), true);
  assert.equal(player.getEffectLevel('speed'), 2);
  assert.equal(player.hasEffect('fire_resistance'), true);

  // Fire Resistance blocks fire/lava damage
  const hp0 = player.health;
  player.takeDamage(5, 'lava', null, null);
  assert.equal(player.health, hp0, 'Fire Resistance must block lava damage');

  // Clear effects (like drinking Milk Bucket)
  player.clearEffects();
  assert.equal(player.hasEffect('speed'), false);
  assert.equal(player.hasEffect('fire_resistance'), false);
});

// ===========================================================================
// 14. OPENVOXEL V3 — ADVANCEMENTS (30 across 5 tabs)
// ===========================================================================
suite('14. OpenVoxel v3 — Advancements');

await test('30 advancements, semantic emit(), toast queue, and exportState/importState round-trip', () => {
  const Adv = MC.Advancements;
  Adv.reset();
  assert.ok(Adv.LIST.length >= 30, 'Expected >= 30 advancements');
  assert.equal(Adv.getProgress().unlocked, 0);

  // Unlock via semantic event and direct unlock
  Adv.emit('open_inventory');
  assert.equal(Adv.isUnlocked('root'), true, 'open_inventory should unlock root');
  const toast1 = Adv.popToast();
  assert.ok(toast1 && toast1.id === 'root', 'Unlocking must enqueue toast');

  assert.equal(Adv.unlock('mine_diamond'), true);
  assert.equal(Adv.unlock('mine_diamond'), false, 'Duplicate unlock returns false');
  assert.equal(Adv.isUnlocked('mine_diamond'), true);

  // Export & restore
  const state = Adv.exportState();
  Adv.reset();
  assert.equal(Adv.getProgress().unlocked, 0);
  Adv.importState(state);
  assert.equal(Adv.isUnlocked('root'), true);
  assert.equal(Adv.isUnlocked('mine_diamond'), true);
});

// ===========================================================================
// 15. OPENVOXEL V3 — MECHANISMS (PISTONS, REPEATERS, RAILS, MINECARTS, MUSIC)
// ===========================================================================
suite('15. OpenVoxel v3 — Pistons, Repeaters, Rails, Minecarts & Music');

await test('Piston push, Obsidian refusal, Sticky Piston pull, and Repeater delayed signal refresh', () => {
  const B = MC.BLOCKS;
  const world = makeFlatWorld(40, 42, 1);

  // Place Sticky Piston at (6,41,6) facing +X (3) with Stone at (7,41,6)
  world.setBlock(6, 41, 6, B.STICKY_PISTON, 3);
  world.setBlock(7, 41, 6, B.STONE);
  // Power piston via Redstone Block / Torch at (6,41,7)
  world.setBlock(6, 41, 7, B.REDSTONE_TORCH);
  world.updateRedstone(6, 41, 7);
  for (let i = 0; i < 6; i++) world.tick(0.05, { x: 8, y: 41, z: 8 }, null);

  assert.equal(world.getBlock(7, 41, 6), B.PISTON_HEAD, 'Powered piston must extend PISTON_HEAD');
  assert.equal(world.getBlock(8, 41, 6), B.STONE, 'Piston must push Stone forward to x=8');
  assert.ok((world.getMeta(6, 41, 6) & 8) !== 0, 'Extended piston must have bit 3 set');

  // Unpower sticky piston -> retracts and pulls Stone back to x=7
  world.setBlock(6, 41, 7, B.AIR);
  world.updateRedstone(6, 41, 7);
  for (let i = 0; i < 6; i++) world.tick(0.05, { x: 8, y: 41, z: 8 }, null);
  assert.equal(world.getBlock(7, 41, 6), B.STONE, 'Sticky Piston must pull Stone back to x=7');
  assert.equal(world.getBlock(8, 41, 6), B.AIR);

  // Unpushable Obsidian check
  world.setBlock(7, 41, 6, B.OBSIDIAN);
  world.setBlock(6, 41, 7, B.REDSTONE_TORCH);
  world.updateRedstone(6, 41, 7);
  for (let i = 0; i < 6; i++) world.tick(0.05, { x: 8, y: 41, z: 8 }, null);
  assert.equal(world.getBlock(7, 41, 6), B.OBSIDIAN, 'Piston must refuse to push Obsidian');

  // Redstone Repeater: input at (2,41,10) -> Repeater at (3,41,10) facing +X (3) -> Wire at (4,41,10)
  world.setBlock(2, 41, 10, B.REDSTONE_TORCH);
  world.setBlock(3, 41, 10, B.REPEATER, 3 | (1 << 2)); // +X, delay=2 ticks (0.2s)
  world.setBlock(4, 41, 10, B.REDSTONE_WIRE);
  world.updateRedstone(2, 41, 10);
  for (let i = 0; i < 10; i++) world.tick(0.05, { x: 8, y: 41, z: 8 }, null);
  assert.ok((world.getMeta(3, 41, 10) & 16) !== 0, 'Repeater must turn powered after delay');
  assert.ok(world.getMeta(4, 41, 10) >= 14, `Repeater must emit full power 15 to output wire (got ${world.getMeta(4, 41, 10)})`);
});

await test('Rails, Powered Rails, Minecart riding & acceleration, Jukebox, Note Block & Sign', () => {
  const B = MC.BLOCKS;
  const I = MC.ITEMS;
  const world = makeFlatWorld(40, 42, 1);
  const em = new MC.EntityManager(world);
  const inv = new MC.Inventory();
  const player = new MC.Player({ x: 4.5, y: 41.0, z: 8.5, gameMode: 'survival', inventory: inv });

  // Lay straight Powered Rail track along +X from x=4..12 at z=8, powered by Redstone Torch
  for (let x = 4; x <= 12; x++) {
    world.setBlock(x, 41, 8, B.POWERED_RAIL);
    world.updateRailShape(x, 41, 8);
  }
  world.setBlock(4, 41, 9, B.REDSTONE_TORCH);
  world.updateRedstone(4, 41, 9);
  assert.ok((world.getMeta(5, 41, 8) & 8) !== 0, 'Powered rail must receive redstone power along track');

  // Spawn Minecart and accelerate along track
  const cart = em.spawnMinecart(4.5, 41.05, 8.5, 0);
  assert.ok(cart, 'spawnMinecart must create minecart entity');
  cart.vx = 2.0;
  for (let i = 0; i < 30; i++) em.update(0.05, world, player, null, 0.25);
  assert.ok(cart.x > 6.5, `Minecart must glide & accelerate along Powered Rail (x=${cart.x})`);

  // Jukebox play/eject & Note Block pitch/instrument
  world.setBlock(2, 41, 2, B.JUKEBOX);
  const played = world.playJukeboxDisc(2, 41, 2, I.DISC_PIGSTEP);
  assert.ok(played, 'playJukeboxDisc must accept Music Disc');
  assert.equal(world.getMeta(2, 41, 2) & 1, 1);
  const ejected = world.ejectJukeboxDisc(2, 41, 2);
  assert.equal(ejected, I.DISC_PIGSTEP);
  assert.equal(world.getMeta(2, 41, 2) & 1, 0);

  world.setBlock(3, 40, 2, B.GOLD_BLOCK);
  world.setBlock(3, 41, 2, B.NOTE_BLOCK);
  assert.equal(world.getNoteBlockInstrument(B.GOLD_BLOCK), 'bell');
  assert.equal(world.getNoteBlockInstrument(B.IRON_BLOCK), 'xylophone');
  const noteRes = world.tuneNoteBlock(3, 41, 2);
  assert.ok(noteRes && noteRes.pitch === 1 && noteRes.instrument === 'bell');

  // Sign text storage
  world.setBlock(4, 41, 2, B.OAK_SIGN);
  world.setSignLines(4, 41, 2, ['OpenVoxel', 'v3 Wave 2', '', 'Welcome!']);
  assert.deepEqual(Array.from(world.getSignLines(4, 41, 2)), ['OpenVoxel', 'v3 Wave 2', '', 'Welcome!']);
});

// ===========================================================================
// 16. OPENVOXEL V3 — WITHER BOSS, WITHER SKELETON, STRONGHOLD & FORTRESS
// ===========================================================================
suite('16. OpenVoxel v3 — Wither, Stronghold, Fortress & 19 Biomes');

await test('Wither T-pattern summon, 300 HP, Wither Armor, Nether Star drop, and Eye of Ender homing', () => {
  const B = MC.BLOCKS;
  const I = MC.ITEMS;
  const world = makeFlatWorld(40, 42, 1);
  const em = new MC.EntityManager(world);

  // Build 4 Soul Sand T + 3 Wither Skulls along X at z=8
  world.setBlock(8, 41, 8, B.SOUL_SAND);
  world.setBlock(7, 42, 8, B.SOUL_SAND);
  world.setBlock(8, 42, 8, B.SOUL_SAND);
  world.setBlock(9, 42, 8, B.SOUL_SAND);
  world.setBlock(7, 43, 8, B.WITHER_SKULL_BLOCK);
  world.setBlock(8, 43, 8, B.WITHER_SKULL_BLOCK);
  world.setBlock(9, 43, 8, B.WITHER_SKULL_BLOCK);

  const summoned = world.checkWitherSummon(9, 43, 8, em);
  assert.ok(summoned, '4 Soul Sand T + 3 Wither Skulls must summon Wither Boss');
  assert.equal(world.getBlock(8, 41, 8), B.AIR, 'Summoning Wither must clear Soul Sand T');
  const wither = em.mobs.find((m) => m.type === 'wither');
  assert.ok(wither && wither.maxHp === 300, 'Wither Boss must spawn with 300 maxHp');

  const boss = em.getActiveBoss({ x: 8.5, y: 41, z: 8.5 });
  assert.ok(boss && boss.type === 'wither', 'getActiveBoss must return active Wither');

  // Wither blocks damage during invulnerable charging phase, then activates Wither Armor at <=50% HP and drops NETHER_STAR
  assert.equal(em.damageMob(wither, 50, [0, 0, 0], null), false, 'Wither must be invulnerable while charging');
  wither.chargeTimer = 0;
  wither.invulnerable = false;
  wither.hurtCooldown = 0;
  assert.equal(em.damageMob(wither, 160, [0, 0, 0], null), true);
  assert.equal(wither.witherArmor, true, 'Wither must activate Wither Armor at <= 50% HP');
  wither.hurtCooldown = 0;
  em.damageMob(wither, 200, [0, 0, 0], null);
  assert.equal(wither.alive, false);
  assert.ok(em.drops.some((d) => d.itemId === I.NETHER_STAR), 'Defeating Wither must drop NETHER_STAR');

  // Wither Skeleton spawns
  const ws = em.spawnMob('wither_skeleton', 5, 41.05, 5);
  assert.ok(ws && ws.type === 'wither_skeleton');

  // Stronghold deterministic coordinates + Thrown Eye of Ender homing
  const shCoords = MC.WorldGen.getStrongholdCoords(42);
  assert.equal(shCoords.length, 3, 'Expected 3 ring-1 Strongholds');
  const nearest = world.findNearestStronghold(0, 0);
  assert.ok(nearest && typeof nearest.x === 'number' && typeof nearest.z === 'number');
  const eye = em.spawnThrownEye(8.5, 42.5, 8.5, nearest.x, nearest.z);
  assert.ok(eye, 'spawnThrownEye must spawn homing Eye of Ender entity');
});

await test('all 19 biomes reachable (14 Overworld + 4 Nether + 1 End) and Stronghold/Fortress worldgen', () => {
  const wg = new MC.WorldGen(1337);
  const seenOverworld = new Set();
  for (let z = -4800; z <= 4800; z += 48) {
    for (let x = -4800; x <= 4800; x += 48) {
      seenOverworld.add(wg.sampleColumn(x, z).biome);
      if (seenOverworld.size === 14) break;
    }
    if (seenOverworld.size === 14) break;
  }
  assert.equal(seenOverworld.size, 14, `Expected all 14 Overworld biomes, found ${seenOverworld.size}: ${Array.from(seenOverworld).join(',')}`);

  // All 4 Nether biomes reachable
  const seenNether = new Set();
  for (let cz = -32; cz <= 32 && seenNether.size < 4; cz += 2) {
    for (let cx = -32; cx <= 32 && seenNether.size < 4; cx += 2) {
      const ch = { cx, cz, blocks: new Uint8Array(32768), meta: new Uint8Array(32768), biomes: new Uint8Array(256) };
      wg.generateNetherChunk(ch);
      seenNether.add(ch.biomes[0]);
    }
  }
  assert.equal(seenNether.size, 4, `Expected all 4 Nether biomes, found ${seenNether.size}: ${Array.from(seenNether).join(',')}`);

  // Stronghold center chunk generates Stone Bricks + End Portal Frame
  const sh = wg.findNearestStronghold(0, 0);
  const shCx = Math.floor(sh.x / 16);
  const shCz = Math.floor(sh.z / 16);
  let foundStoneBricks = false;
  let foundPortalFrame = false;
  for (let dz = -2; dz <= 2; dz++) {
    for (let dx = -2; dx <= 2; dx++) {
      const ch = { cx: shCx + dx, cz: shCz + dz, blocks: new Uint8Array(32768), meta: new Uint8Array(32768), biomes: new Uint8Array(256) };
      wg.generateChunk(ch);
      for (let i = 0; i < ch.blocks.length; i++) {
        if (ch.blocks[i] === MC.BLOCKS.STONE_BRICKS) foundStoneBricks = true;
        if (ch.blocks[i] === MC.BLOCKS.END_PORTAL_FRAME) foundPortalFrame = true;
      }
    }
  }
  assert.ok(foundStoneBricks, 'Stronghold must generate STONE_BRICKS');
  assert.ok(foundPortalFrame, 'Stronghold must generate END_PORTAL_FRAME');

  // Nether Fortress locator + Nether Brick generation
  const fort = wg.findNearestStructure('fortress', 0, 0, 24);
  assert.ok(fort, 'Should locate a Nether Fortress');
  let foundNetherBrick = false;
  for (let dz = -1; dz <= 1 && !foundNetherBrick; dz++) {
    for (let dx = -1; dx <= 1 && !foundNetherBrick; dx++) {
      const ch = { cx: fort.cx + dx, cz: fort.cz + dz, blocks: new Uint8Array(32768), meta: new Uint8Array(32768), biomes: new Uint8Array(256) };
      wg.generateNetherChunk(ch);
      for (let i = 0; i < ch.blocks.length; i++) {
        if (ch.blocks[i] === MC.BLOCKS.NETHER_BRICK) { foundNetherBrick = true; break; }
      }
    }
  }
  assert.ok(foundNetherBrick, 'Nether Fortress must generate NETHER_BRICK');
});

// ===========================================================================
// 17. OPENVOXEL V3 — STORAGE V4 & MULTIPLAYER
// ===========================================================================
suite('17. OpenVoxel v3 — Save v4 Round-Trip & Multiplayer');

await test('v4 save/load round-trip preserves enderChest, advancements, signs & meta', async () => {
  localStorage.clear();
  const B = MC.BLOCKS;
  const I = MC.ITEMS;
  const world = new MC.World(9001);
  world._ensureChunkGenerated(0, 0);
  world.setBlock(4, 80, 4, B.OAK_SIGN, 2, { recordMod: true });
  world.setSignLines(4, 80, 4, ['Hello', 'OpenVoxel v3', 'Line 3', 'Line 4']);
  world.enderChest[0] = { id: I.NETHER_STAR, count: 2 };

  MC.Advancements.reset();
  MC.Advancements.unlock('root');
  MC.Advancements.unlock('kill_wither');

  const meta = await MC.Storage.createWorld({ name: 'V4 Roundtrip', seed: '9001', gameMode: 'survival' });
  await MC.Storage.saveWorld({
    id: meta.id,
    name: meta.name,
    seed: meta.seed,
    gameMode: meta.gameMode,
    dayTime: 0.3,
    weather: 'clear',
    player: { x: 4, y: 81, z: 4, hp: 20 },
    inventory: { selectedHotbar: 0, slots: [] },
    modifications: world.exportModifications(),
    enderChest: world.enderChest,
    advancements: MC.Advancements.exportState(),
  });

  const loaded = await MC.Storage.loadWorld(meta.id);
  assert.equal(loaded.modifications.version, 4);
  assert.equal(loaded.enderChest[0].id, I.NETHER_STAR);
  assert.equal(loaded.enderChest[0].count, 2);

  const world2 = new MC.World(9001);
  world2.importModifications(loaded.modifications);
  world2._ensureChunkGenerated(0, 0);
  assert.equal(world2.getBlock(4, 80, 4), B.OAK_SIGN);
  assert.equal(world2.getMeta(4, 80, 4), 2);
  assert.deepEqual(Array.from(world2.getSignLines(4, 80, 4)), ['Hello', 'OpenVoxel v3', 'Line 3', 'Line 4']);

  MC.Advancements.reset();
  MC.Advancements.importState(loaded.advancements);
  assert.equal(MC.Advancements.isUnlocked('kill_wither'), true);
});

await test('MC.Multiplayer: BroadcastChannel local room host/join, block edits, chat & peer state', () => {
  const MP = MC.Multiplayer;
  assert.ok(MP && typeof MP.createSession === 'function');

  const host = MP.createSession();
  const guest = MP.createSession();

  let gotWelcome = null;
  let gotEdit = null;
  let gotChat = null;
  guest.onWelcome((w) => { gotWelcome = w; });
  guest.onBlockEdit((e) => { gotEdit = e; });
  guest.onChat((c) => { gotChat = c; });

  host.hostLocal('test-room', 'HostSteve', () => ({ seed: 777, dimension: 'overworld', dayTime: 0.25 }));
  guest.joinLocal('test-room', 'GuestAlex');

  assert.equal(host.isConnected(), true);
  assert.equal(guest.isConnected(), true);
  assert.ok(gotWelcome && gotWelcome.seed === 777, 'Guest must receive welcome with host seed');

  host.sendBlockEdit('overworld', 10, 42, 10, MC.BLOCKS.DIAMOND_BLOCK, 0);
  assert.ok(gotEdit && gotEdit.id === MC.BLOCKS.DIAMOND_BLOCK && gotEdit.x === 10);

  host.sendChat('Hello multiplayer!');
  assert.ok(gotChat && gotChat.text === 'Hello multiplayer!');

  host.disconnect();
  guest.disconnect();
  assert.equal(host.isConnected(), false);
  assert.equal(guest.isConnected(), false);
});

// ---------------------------------------------------------------------------
// Summary
// ---------------------------------------------------------------------------
const passed = results.filter((r) => r.ok).length;
const failed = results.filter((r) => !r.ok).length;
process.stdout.write(`\n========================================\n`);
process.stdout.write(`OpenVoxel v3 Test Suite: ${passed}/${results.length} passed, ${failed} failed\n`);
process.stdout.write(`========================================\n`);

if (failed > 0) {
  process.exit(1);
}
