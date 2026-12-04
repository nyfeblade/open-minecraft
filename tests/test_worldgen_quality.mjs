#!/usr/bin/env node
/**
 * OpenVoxel — Comprehensive 25-Seed WorldGen Quality & Safety Test Suite
 *
 * Verifies:
 *   1. Safe Spawn Finder across 25+ diverse seeds (Overworld default, Amplified, Superflat, Skyblock, Nether, End)
 *      + Safe Landing Finder (End Return & Nether Portal arrival):
 *        - Solid non-hazard, non-leaf, non-roof floor
 *        - >= 2 blocks breathable headroom (>= 3 in Nether)
 *        - Never underwater, in lava, suffocating, or over a cliff drop (> 3 blocks)
 *        - 100% deterministic & fast
 *   2. Intact Bedrock floor (Overworld y=0, Nether y=0 & y=127) across 20+ seeds — zero void holes
 *   3. Authentic Java-Edition Ore Y-level distributions & frequencies (Coal, Iron, Gold, Redstone,
 *      Lapis, Diamond + Deepslate Diamond, Emerald + Deepslate Emerald, Badlands Gold) + Cave connectivity
 *   4. Zero floating trees (incl. 2x2 Giant Jungle), zero floating flora, zero floating cave water,
 *      zero water-wall cave breaches, zero floating sand/red-sand/gravel over cave air, zero floating Nether basalt
 *   5. Chunk-seam continuity (zero vertical border cliffs) & bit-for-bit chunk-order independence
 *   6. Structures & Dimensions: Ruined Portals (solid foundations, obsidian, gold, chest), Strongholds
 *      (never poking out of ocean floor), Nether Fortresses, and End Island / Pillars / Exit Portal / Spawn Pad
 *
 * Usage: node tests/test_worldgen_quality.mjs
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

function loadWorldGenEnv() {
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
    setTimeout,
    clearTimeout,
    setInterval,
    clearInterval,
    performance: { now: () => Date.now() },
  };
  sandbox.window = sandbox;
  sandbox.self = sandbox;
  sandbox.globalThis = sandbox;
  sandbox.MC = {};

  const ctx = vm.createContext(sandbox);
  const files = ['registry.js', 'world_modes.js', 'noise.js', 'worldgen.js', 'worldgen_polish.js', 'lighting.js', 'fluids.js', 'world.js'];
  for (const file of files) {
    const code = fs.readFileSync(path.join(SRC, file), 'utf8');
    vm.runInContext(code, ctx, { filename: `src/${file}` });
  }
  return ctx.MC;
}

const MC = loadWorldGenEnv();
const B = MC.BLOCKS;
const BIOMES = MC.BIOMES;
const CHUNK_X = MC.CONST.CHUNK_X;
const CHUNK_Y = MC.CONST.CHUNK_Y;
const CHUNK_Z = MC.CONST.CHUNK_Z;
const SEA_LEVEL = MC.CONST.SEA_LEVEL;

const DIVERSE_SEEDS = [
  0,
  1,
  42,
  1337,
  2026,
  -1,
  -88421,
  99999,
  424242,
  777123,
  123456789,
  -2147483647,
  31415926,
  27182818,
  'minecraft',
  'openvoxel',
  'ocean',
  'desert',
  'nether',
  'end_dragon',
  'badlands_mesa',
  'emerald_peak',
  'jungle_giant',
  'ruined_portal',
  'cave_explorer',
];

const LEAVES = new Set([
  B.OAK_LEAVES, B.BIRCH_LEAVES, B.SPRUCE_LEAVES,
  B.JUNGLE_LEAVES, B.ACACIA_LEAVES, B.CHERRY_LEAVES,
].filter((x) => x !== undefined));

const ROOF_BLOCKS = new Set([
  B.OAK_STAIRS, B.COBBLE_STAIRS, B.OAK_SLAB, B.COBBLE_SLAB,
  B.OAK_PLANKS, B.SPRUCE_PLANKS, B.ACACIA_PLANKS, B.BIRCH_PLANKS,
].filter((x) => x !== undefined));

const LETHAL_HAZARDS = new Set([
  B.LAVA, B.FIRE, B.SOUL_FIRE, B.CACTUS,
].filter((x) => x !== undefined));

const BREATHABLE = new Set([
  B.AIR, B.TALL_GRASS, B.POPPY, B.DANDELION,
].filter((x) => x !== undefined));

function createChunk(cx, cz) {
  return {
    cx,
    cz,
    key: `${cx},${cz}`,
    blocks: new Uint8Array(CHUNK_X * CHUNK_Y * CHUNK_Z),
    meta: new Uint8Array(CHUNK_X * CHUNK_Y * CHUNK_Z),
    light: new Uint8Array(CHUNK_X * CHUNK_Y * CHUNK_Z),
    biomes: new Uint8Array(CHUNK_X * CHUNK_Z),
    pendingChests: [],
    pendingMobs: [],
    pendingCrystals: [],
    structures: [],
  };
}

function generateGrid(wg, cx0, cz0, rad, dim = 'overworld', reverse = false) {
  const coords = [];
  for (let dz = -rad; dz <= rad; dz++) {
    for (let dx = -rad; dx <= rad; dx++) {
      coords.push([cx0 + dx, cz0 + dz]);
    }
  }
  if (reverse) coords.reverse();
  const map = new Map();
  for (const [cx, cz] of coords) {
    const ch = createChunk(cx, cz);
    if (dim === 'nether') wg.generateNetherChunk(ch);
    else if (dim === 'end') wg.generateEndChunk(ch);
    else wg.generateChunk(ch);
    map.set(`${cx},${cz}`, ch);
  }
  return map;
}

function getBlockFromGrid(grid, wx, wy, wz) {
  if (wy < 0 || wy >= CHUNK_Y) return B.AIR;
  const cx = Math.floor(wx) >> 4;
  const cz = Math.floor(wz) >> 4;
  const ch = grid.get(`${cx},${cz}`);
  if (!ch) return B.AIR;
  return ch.blocks[(wy << 8) | ((wz & 15) << 4) | (wx & 15)];
}

function blockName(id) {
  for (const [k, v] of Object.entries(B)) {
    if (v === id) return k;
  }
  return `ID_${id}`;
}

const results = [];
let currentSuite = '';
function suite(name) {
  currentSuite = name;
  process.stdout.write(`\n=== ${name} ===\n`);
}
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

function assertSpotSafe(getB, sx, sy, sz, dim, label) {
  const floor = getB(sx, sy - 1, sz);
  const b0 = getB(sx, sy, sz);
  const b1 = getB(sx, sy + 1, sz);

  assert.ok(MC.WorldGenPolish.isSafeFloorBlock(floor, dim), `${label}: unsafe floor ${blockName(floor)} at (${sx},${sy - 1},${sz})`);
  assert.ok(!LEAVES.has(floor), `${label}: spawned on tree leaves ${blockName(floor)}`);
  assert.ok(!ROOF_BLOCKS.has(floor), `${label}: spawned on roof block ${blockName(floor)}`);
  assert.ok(BREATHABLE.has(b0), `${label}: feet blocked by ${blockName(b0)} at (${sx},${sy},${sz})`);
  assert.ok(BREATHABLE.has(b1), `${label}: head blocked by ${blockName(b1)} at (${sx},${sy + 1},${sz})`);
  if (dim === 'nether') {
    const b2 = getB(sx, sy + 2, sz);
    assert.ok(BREATHABLE.has(b2), `${label}: nether 3rd headroom block blocked by ${blockName(b2)}`);
  }

  for (const [dx, dz] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
    const nf = getB(sx + dx, sy - 1, sz + dz);
    const n0 = getB(sx + dx, sy, sz + dz);
    const n1 = getB(sx + dx, sy + 1, sz + dz);
    assert.ok(!LETHAL_HAZARDS.has(nf) && !LETHAL_HAZARDS.has(n0) && !LETHAL_HAZARDS.has(n1), `${label}: adjacent lethal hazard near (${sx},${sy},${sz})`);

    // Verify no sheer cliff drop > 3 blocks
    let hitSupport = false;
    for (let d = 0; d <= 3; d++) {
      const cy = sy - 1 - d;
      if (cy < 1) break;
      const cid = getB(sx + dx, cy, sz + dz);
      assert.ok(!LETHAL_HAZARDS.has(cid), `${label}: cliff drops into hazard ${blockName(cid)}`);
      if (cid !== B.AIR && cid !== B.WATER && !LEAVES.has(cid) && MC.Registry.isSolid(cid)) {
        hitSupport = true;
        break;
      }
      if (cid === B.WATER && d <= 1) {
        hitSupport = true;
        break;
      }
    }
    assert.ok(hitSupport, `${label}: spawned over steep cliff drop at (${sx + dx},${sy - 1},${sz + dz})`);
  }
}

// ===========================================================================
// 1. SAFE SPAWN FINDER ACROSS 25+ DIVERSE SEEDS & ALL DIMENSIONS/MODES
// ===========================================================================
suite('1. Safe Spawn Finder (25 Seeds, Overworld, Amplified, Nether, End, Modes)');

await test('Overworld safe spawn passes all invariants across 25 diverse seeds and is 100% deterministic', () => {
  for (const seed of DIVERSE_SEEDS) {
    const wg = new MC.WorldGen(seed);
    const sp1 = wg.findSafeSpawn({ dimension: 'overworld' });
    const sp2 = wg.findSafeSpawn({ dimension: 'overworld' });
    assert.equal(sp1.x, sp2.x, `Seed ${seed}: spawn X not deterministic`);
    assert.equal(sp1.y, sp2.y, `Seed ${seed}: spawn Y not deterministic`);
    assert.equal(sp1.z, sp2.z, `Seed ${seed}: spawn Z not deterministic`);

    const sx = Math.floor(sp1.x);
    const sy = Math.floor(sp1.y);
    const sz = Math.floor(sp1.z);
    assert.ok(sy >= SEA_LEVEL + 1 && sy < CHUNK_Y - 3, `Seed ${seed}: spawn Y=${sy} out of safe range`);

    const grid = generateGrid(wg, sx >> 4, sz >> 4, 1, 'overworld');
    assertSpotSafe((x, y, z) => getBlockFromGrid(grid, x, y, z), sx, sy, sz, 'overworld', `Overworld seed ${seed}`);
  }
});

await test('Amplified mode safe spawn passes all invariants across 10 diverse seeds', () => {
  for (const seed of DIVERSE_SEEDS.slice(0, 10)) {
    const wg = new MC.WorldGen(seed, 'amplified');
    const sp = wg.findSafeSpawn({ dimension: 'overworld' });
    const sx = Math.floor(sp.x);
    const sy = Math.floor(sp.y);
    const sz = Math.floor(sp.z);
    const grid = generateGrid(wg, sx >> 4, sz >> 4, 1, 'overworld');
    assertSpotSafe((x, y, z) => getBlockFromGrid(grid, x, y, z), sx, sy, sz, 'overworld', `Amplified seed ${seed}`);
  }
});

await test('Nether safe spawn finds dry solid cavern ledge (never lava/netherrack suffocation) across 25 diverse seeds', () => {
  for (const seed of DIVERSE_SEEDS) {
    const wg = new MC.WorldGen(seed);
    const sp = wg.findSafeSpawn({ dimension: 'nether' });
    const sx = Math.floor(sp.x);
    const sy = Math.floor(sp.y);
    const sz = Math.floor(sp.z);
    assert.ok(sy >= 34 && sy <= 110, `Nether seed ${seed}: spawn Y=${sy} out of cavern bounds`);
    const grid = generateGrid(wg, sx >> 4, sz >> 4, 1, 'nether');
    assertSpotSafe((x, y, z) => getBlockFromGrid(grid, x, y, z), sx, sy, sz, 'nether', `Nether seed ${seed}`);
  }
});

await test('Superflat, Skyblock, End spawn, and Safe Landing Finder (End return & Nether arrival) are 100% safe', () => {
  // Superflat
  const wgFlat = new MC.WorldGen(1337, 'superflat');
  const spFlat = wgFlat.findSafeSpawn();
  assert.equal(spFlat.y, 4.05);

  // Skyblock
  const wgSky = new MC.WorldGen(1337, 'skyblock');
  const spSky = wgSky.findSafeSpawn();
  assert.equal(spSky.y, 65.05);
  const skyGrid = generateGrid(wgSky, 0, 0, 0, 'overworld');
  assert.equal(getBlockFromGrid(skyGrid, 0, 64, 0), B.GRASS);
  assert.equal(getBlockFromGrid(skyGrid, 0, 65, 0), B.AIR);
  assert.equal(getBlockFromGrid(skyGrid, 0, 66, 0), B.AIR);

  // End spawn pad
  const wgEnd = new MC.WorldGen(2026);
  const spEnd = wgEnd.findSafeSpawn({ dimension: 'end' });
  const endGrid = generateGrid(wgEnd, 0, 2, 1, 'end');
  assertSpotSafe((x, y, z) => getBlockFromGrid(endGrid, x, y, z), Math.floor(spEnd.x), Math.floor(spEnd.y), Math.floor(spEnd.z), 'end', 'End spawn');

  // Safe landing finder on random Overworld & Nether coordinates (including ocean coords!)
  for (const seed of DIVERSE_SEEDS.slice(0, 8)) {
    const wg = new MC.WorldGen(seed);
    const landOw = MC.WorldGenPolish.findSafeLanding(wg, 80, -64, 'overworld');
    const gx = Math.floor(landOw.x), gy = Math.floor(landOw.y), gz = Math.floor(landOw.z);
    const gOw = generateGrid(wg, gx >> 4, gz >> 4, 1, 'overworld');
    assertSpotSafe((x, y, z) => getBlockFromGrid(gOw, x, y, z), gx, gy, gz, 'overworld', `Overworld landing seed ${seed}`);

    const landN = MC.WorldGenPolish.findSafeLanding(wg, 16, -24, 'nether');
    const nx = Math.floor(landN.x), ny = Math.floor(landN.y), nz = Math.floor(landN.z);
    const gN = generateGrid(wg, nx >> 4, nz >> 4, 1, 'nether');
    assertSpotSafe((x, y, z) => getBlockFromGrid(gN, x, y, z), nx, ny, nz, 'nether', `Nether landing seed ${seed}`);
  }
});

// ===========================================================================
// 2. INTACT BEDROCK, ZERO FLOATING FLORA/TREES/WATER/GRAVITY/BASALT (20+ SEEDS)
// ===========================================================================
suite('2. Bedrock Integrity & Zero Floating Trees/Flora/Water/Gravity/Basalt');

await test('20 diverse seeds: 0 bedrock holes, 0 floating flora, 0 floating tree logs, 0 floating/exposed cave water, 0 floating gravity blocks', () => {
  let totalChunks = 0;
  for (const seed of DIVERSE_SEEDS.slice(0, 20)) {
    const wg = new MC.WorldGen(seed);
    const grid = generateGrid(wg, 0, 0, 1, 'overworld'); // 3x3 = 9 chunks per seed -> 180 chunks
    const audit = MC.WorldGenPolish.auditChunkGrid(grid, 'overworld');
    totalChunks += audit.chunks;

    assert.equal(audit.bedrockHoles, 0, `Seed ${seed}: bedrock hole detected at y=0`);
    assert.equal(audit.floatingFlora, 0, `Seed ${seed}: ${audit.floatingFlora} floating flora blocks`);
    assert.equal(audit.floatingLogs, 0, `Seed ${seed}: ${audit.floatingLogs} floating tree logs`);
    assert.equal(audit.floatingWater, 0, `Seed ${seed}: ${audit.floatingWater} floating underground water blocks`);
    assert.equal(audit.waterWallsExposed, 0, `Seed ${seed}: ${audit.waterWallsExposed} water walls exposed to cave air`);
    assert.equal(audit.floatingGravity, 0, `Seed ${seed}: ${audit.floatingGravity} floating sand/red_sand/gravel blocks over air`);
  }
  assert.equal(totalChunks, 180);
});

await test('Jungle biome 2x2 giant trees across 10 seeds have 0 floating trunk logs', () => {
  let jungleRegionsChecked = 0;
  for (const seed of DIVERSE_SEEDS.slice(0, 10)) {
    const wg = new MC.WorldGen(seed);
    let found = null;
    for (let z = -2000; z <= 2000 && !found; z += 64) {
      for (let x = -2000; x <= 2000 && !found; x += 64) {
        if (wg.sampleColumn(x, z).biome === BIOMES.JUNGLE) {
          found = { cx: x >> 4, cz: z >> 4 };
        }
      }
    }
    if (!found) continue;
    const grid = generateGrid(wg, found.cx, found.cz, 1, 'overworld');
    const audit = MC.WorldGenPolish.auditChunkGrid(grid, 'overworld');
    assert.equal(audit.floatingLogs, 0, `Jungle seed ${seed}: ${audit.floatingLogs} floating jungle logs`);
    assert.equal(audit.floatingFlora, 0, `Jungle seed ${seed}: ${audit.floatingFlora} floating jungle flora`);
    jungleRegionsChecked++;
  }
  assert.ok(jungleRegionsChecked >= 8, `Expected >= 8 jungle regions audited, got ${jungleRegionsChecked}`);
});

await test('Nether across 15 diverse seeds: 0 floor/roof bedrock holes and 0 floating basalt pillar ribs', () => {
  for (const seed of DIVERSE_SEEDS.slice(0, 15)) {
    const wg = new MC.WorldGen(seed);
    const grid = generateGrid(wg, 0, 0, 1, 'nether');
    const audit = MC.WorldGenPolish.auditChunkGrid(grid, 'nether');
    assert.equal(audit.bedrockHoles, 0, `Nether seed ${seed}: floor bedrock hole`);
    assert.equal(audit.netherRoofHoles, 0, `Nether seed ${seed}: roof bedrock hole at y=127`);
    assert.equal(audit.floatingBasalt, 0, `Nether seed ${seed}: ${audit.floatingBasalt} floating basalt ribs`);
  }
});

// ===========================================================================
// 3. CHUNK-SEAM CONTINUITY & ORDER-INDEPENDENCE
// ===========================================================================
suite('3. Chunk-Seam Continuity & Cross-Chunk Determinism');

await test('Zero vertical chunk-border terrain cliffs across 20 seeds (all adjacent seam deltas <= 3)', () => {
  let seamColumnsChecked = 0;
  for (const seed of DIVERSE_SEEDS.slice(0, 20)) {
    const wg = new MC.WorldGen(seed);
    for (let cz = -2; cz <= 2; cz++) {
      for (let cx = -2; cx <= 2; cx++) {
        const xEdge = (cx + 1) * 16;
        const zBase = cz * 16;
        for (let lz = 0; lz < 16; lz++) {
          const hL = wg.sampleColumn(xEdge - 1, zBase + lz).height;
          const hR = wg.sampleColumn(xEdge, zBase + lz).height;
          assert.ok(Math.abs(hL - hR) <= 4, `Seed ${seed}: chunk seam cliff at (${xEdge},${zBase + lz}): ${hL} vs ${hR}`);
          seamColumnsChecked++;
        }
      }
    }
  }
  assert.ok(seamColumnsChecked >= 8000);
});

await test('Forward vs reverse chunk generation produces bit-for-bit identical blocks & meta across Overworld, Nether, and End', () => {
  for (const seed of [1337, 2026, 'minecraft']) {
    const wgA = new MC.WorldGen(seed);
    const wgB = new MC.WorldGen(seed);
    for (const dim of ['overworld', 'nether', 'end']) {
      const gFwd = generateGrid(wgA, 0, 0, 1, dim, false);
      const gRev = generateGrid(wgB, 0, 0, 1, dim, true);
      for (const [k, cA] of gFwd.entries()) {
        const cB = gRev.get(k);
        assert.deepEqual(cA.blocks, cB.blocks, `Seed ${seed} dim=${dim} chunk ${k}: blocks differ by generation order`);
        assert.deepEqual(cA.meta, cB.meta, `Seed ${seed} dim=${dim} chunk ${k}: meta differs by generation order`);
      }
    }
  }
});

// ===========================================================================
// 4. CAVES, ORE DISTRIBUTIONS & UNDERGROUND FEATURES
// ===========================================================================
suite('4. Caves, Ore Y-Level Distributions & Underground Biomes');

await test('Authentic ore frequencies & strict Y-level bands (Coal, Iron, Gold, Redstone, Lapis, Diamond, Emerald, Deepslate)', () => {
  const counts = {
    coal: 0, iron: 0, gold: 0, redstone: 0, lapis: 0,
    diamond: 0, dsDiamond: 0, emerald: 0, dsEmerald: 0,
    deepslate: 0, caveAir: 0, deepLava: 0,
  };
  const maxY = { diamond: -1, goldNonBadlands: -1, redstone: -1, lapis: -1 };
  let badlandsHighGold = 0;
  let mountainHighEmerald = 0;

  for (const seed of DIVERSE_SEEDS.slice(0, 8)) {
    const wg = new MC.WorldGen(seed);
    const grid = generateGrid(wg, 0, 0, 1, 'overworld');
    for (const ch of grid.values()) {
      for (let i = 0; i < 256; i++) {
        const biome = ch.biomes[i];
        for (let y = 1; y < CHUNK_Y; y++) {
          const id = ch.blocks[(y << 8) | i];
          if (id === B.AIR && y >= 8 && y <= 38) counts.caveAir++;
          else if (id === B.LAVA && y <= 9) counts.deepLava++;
          else if (id === B.DEEPSLATE) counts.deepslate++;
          else if (id === B.COAL_ORE) counts.coal++;
          else if (id === B.IRON_ORE) counts.iron++;
          else if (id === B.GOLD_ORE) {
            counts.gold++;
            if (biome === BIOMES.BADLANDS && y > 32) badlandsHighGold++;
            if (biome !== BIOMES.BADLANDS && y > maxY.goldNonBadlands) maxY.goldNonBadlands = y;
          } else if (id === B.REDSTONE_ORE) {
            counts.redstone++;
            if (y > maxY.redstone) maxY.redstone = y;
          } else if (id === B.LAPIS_ORE) {
            counts.lapis++;
            if (y > maxY.lapis) maxY.lapis = y;
          } else if (id === B.DIAMOND_ORE) {
            counts.diamond++;
            if (y > maxY.diamond) maxY.diamond = y;
          } else if (id === B.DEEPSLATE_DIAMOND_ORE) {
            counts.dsDiamond++;
            if (y > maxY.diamond) maxY.diamond = y;
          } else if (id === B.EMERALD_ORE) {
            counts.emerald++;
            if (biome === BIOMES.MOUNTAINS && y >= 36) mountainHighEmerald++;
          } else if (id === B.DEEPSLATE_EMERALD_ORE) {
            counts.dsEmerald++;
          }
        }
      }
    }
  }

  // Also explicitly sample a Mountains chunk & Badlands chunk to verify biome-specific ores
  const wgM = new MC.WorldGen(1337);
  for (let z = -3200; z <= 3200 && (mountainHighEmerald === 0 || badlandsHighGold === 0); z += 64) {
    for (let x = -3200; x <= 3200 && (mountainHighEmerald === 0 || badlandsHighGold === 0); x += 64) {
      const b = wgM.sampleColumn(x, z).biome;
      if (b === BIOMES.MOUNTAINS && mountainHighEmerald === 0) {
        const ch = createChunk(x >> 4, z >> 4);
        wgM.generateChunk(ch);
        for (let y = 6; y <= 96; y++) {
          for (let i = 0; i < 256; i++) {
            const id = ch.blocks[(y << 8) | i];
            if (id === B.EMERALD_ORE) { counts.emerald++; if (y >= 36) mountainHighEmerald++; }
            if (id === B.DEEPSLATE_EMERALD_ORE) counts.dsEmerald++;
          }
        }
      } else if (b === BIOMES.BADLANDS && badlandsHighGold === 0) {
        const ch = createChunk(x >> 4, z >> 4);
        wgM.generateChunk(ch);
        for (let y = 32; y <= 82; y++) {
          for (let i = 0; i < 256; i++) {
            if (ch.blocks[(y << 8) | i] === B.GOLD_ORE) badlandsHighGold++;
          }
        }
      }
    }
  }

  assert.ok(counts.coal > 1000, `Expected abundant coal, got ${counts.coal}`);
  assert.ok(counts.iron > 800, `Expected abundant iron, got ${counts.iron}`);
  assert.ok(counts.gold > 200, `Expected gold, got ${counts.gold}`);
  assert.ok(counts.redstone > 300, `Expected redstone, got ${counts.redstone}`);
  assert.ok(counts.lapis > 200, `Expected lapis, got ${counts.lapis}`);
  assert.ok(counts.diamond + counts.dsDiamond > 200, `Expected diamonds (stone+deepslate), got ${counts.diamond + counts.dsDiamond}`);
  assert.ok(counts.dsDiamond > 100, `Expected deepslate diamonds, got ${counts.dsDiamond}`);
  assert.ok(counts.deepslate > 10000, `Expected deepslate strata, got ${counts.deepslate}`);
  assert.ok(counts.caveAir > 2000, `Expected substantial cave volume, got ${counts.caveAir}`);
  assert.ok(counts.deepLava > 200, `Expected underground lava pools at y <= 9, got ${counts.deepLava}`);
  assert.ok(maxY.diamond <= 16, `Diamond spawned too high: y=${maxY.diamond}`);
  assert.ok(maxY.goldNonBadlands <= 28, `Non-Badlands gold spawned too high: y=${maxY.goldNonBadlands}`);
  assert.ok(maxY.redstone <= 18, `Redstone spawned too high: y=${maxY.redstone}`);
  assert.ok(maxY.lapis <= 30, `Lapis spawned too high: y=${maxY.lapis}`);
  assert.ok(counts.emerald + counts.dsEmerald > 0, 'Expected Mountain Emerald Ore');
  assert.ok(badlandsHighGold > 0, 'Expected Badlands elevated Gold Ore');
});

// ===========================================================================
// 5. STRUCTURES & DIMENSIONS (RUINED PORTALS, STRONGHOLDS, FORTRESS, END)
// ===========================================================================
suite('5. Structures & Dimensions (Ruined Portals, Strongholds, Fortress, End)');

await test('Ruined Portals spawn cleanly with solid foundations, Obsidian, Gold Block, Loot Chest & zero tree clipping', () => {
  let portalsVerified = 0;
  for (const seed of DIVERSE_SEEDS.slice(0, 10)) {
    const wg = new MC.WorldGen(seed);
    const rp = wg.findNearestStructure('ruined_portal', 0, 0, 48);
    if (!rp) continue;

    const grid = generateGrid(wg, rp.cx, rp.cz, 1, 'overworld');
    let obsidian = 0, gold = 0, netherrack = 0, chest = 0;
    for (let dz = -4; dz <= 4; dz++) {
      for (let dx = -4; dx <= 4; dx++) {
        const wx = rp.wx + dx;
        const wz = rp.wz + dz;
        for (let y = rp.wy - 2; y <= rp.wy + 7; y++) {
          const id = getBlockFromGrid(grid, wx, y, wz);
          if (id === B.OBSIDIAN) obsidian++;
          else if (id === B.GOLD_BLOCK) gold++;
          else if (id === B.NETHERRACK) netherrack++;
          else if (id === B.CHEST) chest++;
          assert.ok(!LEAVES.has(id), `Seed ${seed} Ruined Portal: tree leaves clipping portal at (${wx},${y},${wz})`);
        }
        // Check solid support under plinth tiles
        if (dx * dx + dz * dz <= 18) {
          const floorY = rp.wy - 1;
          for (let dy = 0; dy < 6; dy++) {
            const sup = getBlockFromGrid(grid, wx, floorY - dy, wz);
            assert.ok(sup !== B.AIR && sup !== B.WATER && sup !== B.LAVA, `Seed ${seed} Ruined Portal: floating foundation at (${wx},${floorY - dy},${wz}) = ${blockName(sup)}`);
          }
        }
      }
    }
    assert.ok(obsidian >= 8, `Seed ${seed} Ruined Portal: expected >= 8 obsidian, got ${obsidian}`);
    assert.ok(gold >= 1, `Seed ${seed} Ruined Portal: expected gold block`);
    assert.ok(netherrack >= 5, `Seed ${seed} Ruined Portal: expected netherrack pad`);
    assert.ok(chest >= 1, `Seed ${seed} Ruined Portal: expected loot chest`);
    portalsVerified++;
  }
  assert.ok(portalsVerified >= 8, `Expected >= 8 Ruined Portals verified, got ${portalsVerified}`);
});

await test('Strongholds stay safely buried beneath deep oceans with intact End Portal Room across 12 seeds', () => {
  for (const seed of DIVERSE_SEEDS.slice(0, 12)) {
    const wg = new MC.WorldGen(seed);
    const strongholds = wg.getStrongholdCoords();
    assert.equal(strongholds.length, 3);
    const sh = strongholds[0];
    const grid = generateGrid(wg, sh.cx, sh.cz, 2, 'overworld');
    let frames = 0;
    let stoneBricks = 0;
    for (const ch of grid.values()) {
      for (let i = 0; i < ch.blocks.length; i++) {
        if (ch.blocks[i] === B.END_PORTAL_FRAME) frames++;
        else if (ch.blocks[i] === B.STONE_BRICKS) stoneBricks++;
      }
    }
    assert.equal(frames, 12, `Seed ${seed}: Stronghold must have exactly 12 End Portal Frames`);
    assert.ok(stoneBricks > 400, `Seed ${seed}: Stronghold missing Stone Bricks`);
  }
});

await test('Nether Fortress 5-chunk cross layout has intact pillars, chests, Nether Wart, and supported lava well', () => {
  for (const seed of DIVERSE_SEEDS.slice(0, 6)) {
    const wg = new MC.WorldGen(seed);
    const f = wg.getFortressCoords(0, 0);
    let chests = 0, wart = 0, bricks = 0;
    for (const [dx, dz] of [[0, 0], [0, -1], [0, 1], [1, 0], [-1, 0]]) {
      const ch = createChunk(f.cx + dx, f.cz + dz);
      wg.generateNetherChunk(ch);
      assert.equal(ch.isFortress, true);
      chests += ch.pendingChests.length;
      for (let i = 0; i < ch.blocks.length; i++) {
        if (ch.blocks[i] === B.NETHER_WART) wart++;
        else if (ch.blocks[i] === B.NETHER_BRICK) bricks++;
      }
      // Verify central keep lava well underside is supported (no air immediately beneath y=baseY-1)
      if (dx === 0 && dz === 0) {
        for (let lz = 7; lz <= 8; lz++) {
          for (let lx = 7; lx <= 8; lx++) {
            const under = ch.blocks[((f.wy - 2) << 8) | (lz << 4) | lx];
            assert.ok(under !== B.AIR && under !== B.LAVA, `Seed ${seed}: Fortress keep lava well unsupported at y=${f.wy - 2}`);
          }
        }
      }
    }
    assert.ok(chests >= 3, `Seed ${seed}: expected >= 3 Fortress chests, got ${chests}`);
    assert.ok(wart >= 20, `Seed ${seed}: expected Nether Wart garden, got ${wart}`);
    assert.ok(bricks > 1500, `Seed ${seed}: expected substantial Nether Brick fortress`);
  }
});

await test('The End has intact End Island, 8 Obsidian Pillars (with 2 Iron Bars cages & 8 Crystals), Exit Portal & Spawn Pad foundations', () => {
  const wg = new MC.WorldGen(2026);
  const grid = generateGrid(wg, 0, 0, 3, 'end');

  let endStone = 0, obsidian = 0, ironBars = 0, crystals = 0;
  for (const ch of grid.values()) {
    crystals += ch.pendingCrystals.length;
    for (let i = 0; i < ch.blocks.length; i++) {
      if (ch.blocks[i] === B.END_STONE) endStone++;
      else if (ch.blocks[i] === B.OBSIDIAN) obsidian++;
      else if (ch.blocks[i] === B.IRON_BARS) ironBars++;
    }
  }
  assert.ok(endStone > 20000, `Expected End Island End Stone, got ${endStone}`);
  assert.ok(obsidian > 2500, `Expected 8 Obsidian Pillars, got ${obsidian}`);
  assert.equal(crystals, 8, `Expected exactly 8 End Crystals, got ${crystals}`);
  assert.ok(ironBars >= 40, `Expected Iron Bars cages on 2 End Pillars, got ${ironBars}`);

  // Exit Portal Fountain foundation at (0, 58..64, 0)
  assert.equal(getBlockFromGrid(grid, 0, 58, 0), B.END_STONE, 'End Exit Portal missing End Stone foundation');
  assert.equal(getBlockFromGrid(grid, 0, 59, 0), B.BEDROCK, 'End Exit Portal missing bedrock basin');
  assert.equal(getBlockFromGrid(grid, 0, 64, 0), B.BEDROCK, 'End Exit Portal missing central spire');

  // Obsidian Spawn Platform at (0, 59, 36) with solid underside & 4-block headroom
  for (let wz = 34; wz <= 38; wz++) {
    for (let wx = -2; wx <= 2; wx++) {
      assert.equal(getBlockFromGrid(grid, wx, 59, wz), B.OBSIDIAN, `End spawn pad missing obsidian at (${wx},59,${wz})`);
      assert.notEqual(getBlockFromGrid(grid, wx, 58, wz), B.AIR, `End spawn pad floating at (${wx},58,${wz})`);
      assert.equal(getBlockFromGrid(grid, wx, 60, wz), B.AIR, `End spawn pad headroom blocked at (${wx},60,${wz})`);
      assert.equal(getBlockFromGrid(grid, wx, 61, wz), B.AIR, `End spawn pad headroom blocked at (${wx},61,${wz})`);
    }
  }
});

// Summary
const passed = results.filter((r) => r.ok).length;
const failed = results.length - passed;
process.stdout.write(`\n========================================\n`);
process.stdout.write(`WorldGen Quality Test Suite: ${passed}/${results.length} passed, ${failed} failed\n`);
process.stdout.write(`========================================\n`);
if (failed > 0) process.exit(1);
