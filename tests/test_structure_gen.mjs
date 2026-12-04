#!/usr/bin/env node
/**
 * OpenVoxel — Village & Structure Worldgen Integrity Test Suite
 *
 * Verifies:
 *   1. 100% chunk-order independence (forward vs reverse vs interleaved 7x7 chunk grids)
 *   2. Zero unfinished or chunk-clipped village buildings (complete walls, corners, floors, gables, roofs, doors)
 *   3. Zero floating foundations (continuous solid support under every building, doorstep, farm, well, lamp, pyramid)
 *   4. Zero floating village path bridges & smooth walkable elevation transitions (<= 1 block step)
 *   5. Zero trees, leaves, cacti, bamboo, or wild flora inside any village building, roof, doorway, farm, well, or road
 *   6. Zero surface caves piercing village/structure exclusion zones while preserving underground caves & wilderness
 *   7. Full compatibility across world modes (default, superflat, skyblock, amplified) & dimensions (nether, end)
 *
 * Usage: node tests/test_structure_gen.mjs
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

function loadWorldGenSandbox() {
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
    performance: { now: () => Date.now() },
  };
  sandbox.window = sandbox;
  sandbox.self = sandbox;
  sandbox.globalThis = sandbox;
  sandbox.MC = {};

  const ctx = vm.createContext(sandbox);
  const files = ['registry.js', 'noise.js', 'world_modes.js', 'worldgen.js'];
  for (const file of files) {
    const code = fs.readFileSync(path.join(SRC, file), 'utf8');
    vm.runInContext(code, ctx, { filename: `src/${file}` });
  }
  return ctx.MC;
}

const MC = loadWorldGenSandbox();
const B = MC.BLOCKS;
const CHUNK_X = MC.CONST.CHUNK_X;
const CHUNK_Y = MC.CONST.CHUNK_Y;
const CHUNK_Z = MC.CONST.CHUNK_Z;

const TREE_LOGS = new Set([
  B.OAK_LOG,
  B.BIRCH_LOG,
  B.SPRUCE_LOG,
  B.JUNGLE_LOG,
  B.ACACIA_LOG,
  B.CHERRY_LOG,
].filter((x) => x !== undefined));

const TREE_LEAVES = new Set([
  B.OAK_LEAVES,
  B.BIRCH_LEAVES,
  B.SPRUCE_LEAVES,
  B.JUNGLE_LEAVES,
  B.ACACIA_LEAVES,
  B.CHERRY_LEAVES,
].filter((x) => x !== undefined));

const WILD_FLORA = new Set([
  B.TALL_GRASS,
  B.POPPY,
  B.DANDELION,
  B.CACTUS,
  B.SUGAR_CANE,
  B.BAMBOO,
  B.MELON,
  B.LILY_PAD,
].filter((x) => x !== undefined));

const NON_SOLID_FOUNDATION = new Set([
  B.AIR,
  B.WATER,
  B.LAVA,
  B.TALL_GRASS,
  B.POPPY,
  B.DANDELION,
  B.CACTUS,
  B.SUGAR_CANE,
  B.BAMBOO,
  B.LILY_PAD,
  B.WHEAT,
  B.TORCH,
  B.FIRE,
  B.SOUL_FIRE,
  ...TREE_LEAVES,
].filter((x) => x !== undefined));

function createEmptyChunk(cx, cz) {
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

function generateChunkGrid(wg, centerCx, centerCz, radius, order = 'forward') {
  const coords = [];
  for (let dz = -radius; dz <= radius; dz++) {
    for (let dx = -radius; dx <= radius; dx++) {
      coords.push([centerCx + dx, centerCz + dz]);
    }
  }
  if (order === 'reverse') {
    coords.reverse();
  } else if (order === 'interleaved') {
    const evens = coords.filter((_, i) => i % 2 === 0);
    const odds = coords.filter((_, i) => i % 2 === 1).reverse();
    coords.length = 0;
    coords.push(...odds, ...evens);
  }
  const map = new Map();
  for (const [cx, cz] of coords) {
    const ch = createEmptyChunk(cx, cz);
    wg.generateChunk(ch);
    map.set(`${cx},${cz}`, ch);
  }
  return map;
}

function getWorldBlock(chunkMap, wx, wy, wz) {
  if (wy < 0 || wy >= CHUNK_Y) return B.AIR;
  const cx = Math.floor(wx) >> 4;
  const cz = Math.floor(wz) >> 4;
  const ch = chunkMap.get(`${cx},${cz}`);
  if (!ch) throw new Error(`Chunk (${cx},${cz}) missing from grid for (${wx},${wy},${wz})`);
  const lx = wx - cx * CHUNK_X;
  const lz = wz - cz * CHUNK_Z;
  return ch.blocks[(wy << 8) | (lz << 4) | lx];
}

function getWorldMeta(chunkMap, wx, wy, wz) {
  if (wy < 0 || wy >= CHUNK_Y) return 0;
  const cx = Math.floor(wx) >> 4;
  const cz = Math.floor(wz) >> 4;
  const ch = chunkMap.get(`${cx},${cz}`);
  if (!ch) throw new Error(`Chunk (${cx},${cz}) missing from grid for (${wx},${wy},${wz})`);
  const lx = wx - cx * CHUNK_X;
  const lz = wz - cz * CHUNK_Z;
  return ch.meta[(wy << 8) | (lz << 4) | lx];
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

const TEST_SEEDS = [1337, 2026, 424242, 99999, 777123, -88421];

// ===========================================================================
// 1. CROSS-CHUNK ORDER-INDEPENDENCE (FORWARD VS REVERSE VS INTERLEAVED)
// ===========================================================================
suite('1. Cross-Chunk Determinism & Order Independence');

await test('7x7 village regions generate bit-for-bit identical blocks, meta, chests, and mobs regardless of chunk order', () => {
  for (const seed of TEST_SEEDS) {
    const wgFwd = new MC.WorldGen(seed);
    const wgRev = new MC.WorldGen(seed);
    const gv = wgFwd.getGuaranteedVillageChunk();

    const gridFwd = generateChunkGrid(wgFwd, gv.cx, gv.cz, 3, 'forward');
    const gridRev = generateChunkGrid(wgRev, gv.cx, gv.cz, 3, 'reverse');

    let totalChunks = 0;
    for (const [key, chFwd] of gridFwd.entries()) {
      const chRev = gridRev.get(key);
      assert.ok(chRev, `Seed ${seed}: reverse grid missing chunk ${key}`);
      totalChunks++;

      for (let i = 0; i < chFwd.blocks.length; i++) {
        if (chFwd.blocks[i] !== chRev.blocks[i]) {
          const y = i >> 8;
          const lz = (i >> 4) & 15;
          const lx = i & 15;
          assert.fail(
            `Seed ${seed} chunk ${key} (${lx},${y},${lz}): block mismatch forward=${blockName(chFwd.blocks[i])} vs reverse=${blockName(chRev.blocks[i])}`
          );
        }
        if (chFwd.meta[i] !== chRev.meta[i]) {
          const y = i >> 8;
          const lz = (i >> 4) & 15;
          const lx = i & 15;
          assert.fail(
            `Seed ${seed} chunk ${key} (${lx},${y},${lz}): meta mismatch forward=${chFwd.meta[i]} vs reverse=${chRev.meta[i]}`
          );
        }
      }
      assert.equal(
        chFwd.pendingChests.length,
        chRev.pendingChests.length,
        `Seed ${seed} chunk ${key}: pendingChests count mismatch`
      );
      assert.equal(
        chFwd.pendingMobs.length,
        chRev.pendingMobs.length,
        `Seed ${seed} chunk ${key}: pendingMobs count mismatch`
      );
    }
    assert.equal(totalChunks, 49, 'Expected 7x7 = 49 chunks');
  }
});

await test('procedural regional villages also match bit-for-bit across forward vs interleaved chunk order', () => {
  let checkedProcedural = 0;
  for (const seed of TEST_SEEDS) {
    const wgA = new MC.WorldGen(seed);
    const gv = wgA.getGuaranteedVillageChunk();
    // Find a procedural village away from the guaranteed village
    const far = wgA.findNearestStructure('village', gv.wx + 320, gv.wz + 320, 48);
    if (!far || (far.cx === gv.cx && far.cz === gv.cz)) continue;

    const wgB = new MC.WorldGen(seed);
    const gridA = generateChunkGrid(wgA, far.cx, far.cz, 3, 'forward');
    const gridB = generateChunkGrid(wgB, far.cx, far.cz, 3, 'interleaved');

    for (const [key, chA] of gridA.entries()) {
      const chB = gridB.get(key);
      for (let i = 0; i < chA.blocks.length; i++) {
        assert.equal(chA.blocks[i], chB.blocks[i], `Procedural village seed ${seed} chunk ${key} block mismatch at idx ${i}`);
        assert.equal(chA.meta[i], chB.meta[i], `Procedural village seed ${seed} chunk ${key} meta mismatch at idx ${i}`);
      }
    }
    checkedProcedural++;
  }
  assert.ok(checkedProcedural >= 4, `Expected >= 4 procedural villages checked, got ${checkedProcedural}`);
});

// ===========================================================================
// 2. COMPLETE VILLAGE ARCHITECTURE ACROSS CHUNK BOUNDARIES
// ===========================================================================
suite('2. Complete Village Architecture & Cross-Chunk Stitching');

function inspectVillageGrid(wg, grid, plan, label) {
  const pal = plan.palette;

  // Verify every building has complete floor, corners, walls, gables, roof, and walkable door
  for (const bldg of plan.buildings) {
    const fy = bldg.baseY;
    const isChurch = bldg.type === 'church';
    const isBlacksmith = bldg.type === 'blacksmith';
    const wallTopDy = isChurch ? 6 : 3;

    // 2a. Complete solid floor at y = fy
    for (let wz = bldg.minZ; wz <= bldg.maxZ; wz++) {
      for (let wx = bldg.minX; wx <= bldg.maxX; wx++) {
        const floorId = getWorldBlock(grid, wx, fy, wz);
        assert.ok(
          !NON_SOLID_FOUNDATION.has(floorId),
          `${label} ${bldg.type}: missing/non-solid floor at (${wx},${fy},${wz}) = ${blockName(floorId)}`
        );
      }
    }

    // 2b. All 4 corner pillars intact from baseY+1 to wallTop
    const corners = [
      [bldg.minX, bldg.minZ],
      [bldg.maxX, bldg.minZ],
      [bldg.minX, bldg.maxZ],
      [bldg.maxX, bldg.maxZ],
    ];
    for (const [cxw, czw] of corners) {
      for (let dy = 1; dy <= wallTopDy; dy++) {
        const id = getWorldBlock(grid, cxw, fy + dy, czw);
        assert.notEqual(
          id,
          B.AIR,
          `${label} ${bldg.type}: missing corner pillar block at (${cxw},${fy + dy},${czw})`
        );
      }
    }

    // 2c. Complete perimeter walls (no clipped walls or missing edges)
    const wallMinX = isBlacksmith ? bldg.minX + 3 : bldg.minX;
    for (let dy = 1; dy <= wallTopDy; dy++) {
      for (let wz = bldg.minZ; wz <= bldg.maxZ; wz++) {
        for (let wx = wallMinX; wx <= bldg.maxX; wx++) {
          const onX = wx === wallMinX || wx === bldg.maxX;
          const onZ = wz === bldg.minZ || wz === bldg.maxZ;
          if (!onX && !onZ) continue;
          const id = getWorldBlock(grid, wx, fy + dy, wz);
          assert.notEqual(
            id,
            B.AIR,
            `${label} ${bldg.type}: accidental hole in wall at (${wx},${fy + dy},${wz})`
          );
        }
      }
    }

    // 2d. Complete roof over EVERY interior column (zero holes / sky leaks!)
    const roofMinX = isBlacksmith ? bldg.minX + 3 : bldg.minX;
    for (let wz = bldg.minZ + 1; wz <= bldg.maxZ - 1; wz++) {
      for (let wx = roofMinX + 1; wx <= bldg.maxX - 1; wx++) {
        if (isChurch && wx === bldg.minX + 1 && wz === bldg.minZ + 1) continue; // ladder hatch to parapet
        let hasRoof = false;
        for (let y = fy + (isChurch ? 6 : 4); y <= bldg.roofTopY + 1; y++) {
          const id = getWorldBlock(grid, wx, y, wz);
          if (id !== B.AIR && !TREE_LEAVES.has(id)) {
            hasRoof = true;
            break;
          }
        }
        assert.ok(hasRoof, `${label} ${bldg.type}: roof hole over interior column (${wx},${wz})`);
      }
    }

    // 2e. Complete front & back gable triangles on pitched roofs
    if (!pal.flatRoof && !isChurch) {
      let leftX = bldg.minX - 1;
      let rightX = bldg.maxX + 1;
      let ry = fy + 4;
      while (rightX - leftX >= 2) {
        for (const gz of [bldg.minZ, bldg.maxZ]) {
          for (let wx = leftX + 1; wx <= rightX - 1; wx++) {
            const id = getWorldBlock(grid, wx, ry, gz);
            assert.notEqual(id, B.AIR, `${label} ${bldg.type}: missing gable wall block at (${wx},${ry},${gz})`);
          }
        }
        if (rightX - leftX <= 3) break;
        leftX++;
        rightX--;
        ry++;
      }
    }

    // 2f. 2-block-tall Oak Door + solid doorstep + open 2-block walkway outside door
    const lowerDoor = getWorldBlock(grid, bldg.doorX, fy + 1, bldg.doorZ);
    const upperDoor = getWorldBlock(grid, bldg.doorX, fy + 2, bldg.doorZ);
    assert.equal(lowerDoor, B.OAK_DOOR_CLOSED, `${label} ${bldg.type}: missing lower door at (${bldg.doorX},${fy + 1},${bldg.doorZ})`);
    assert.equal(upperDoor, B.OAK_DOOR_CLOSED, `${label} ${bldg.type}: missing upper door at (${bldg.doorX},${fy + 2},${bldg.doorZ})`);

    const outDz = bldg.doorFacing === 1 ? -1 : 1;
    const stepZ = bldg.doorZ + outDz;
    const insideZ = bldg.doorZ - outDz;
    const stepFloor = getWorldBlock(grid, bldg.doorX, fy, stepZ);
    assert.ok(!NON_SOLID_FOUNDATION.has(stepFloor), `${label} ${bldg.type}: doorstep missing solid floor at (${bldg.doorX},${fy},${stepZ})`);
    assert.equal(getWorldBlock(grid, bldg.doorX, fy + 1, stepZ), B.AIR, `${label} ${bldg.type}: doorway lower exit blocked at (${bldg.doorX},${fy + 1},${stepZ})`);
    assert.equal(getWorldBlock(grid, bldg.doorX, fy + 2, stepZ), B.AIR, `${label} ${bldg.type}: doorway upper exit blocked at (${bldg.doorX},${fy + 2},${stepZ})`);
    assert.equal(getWorldBlock(grid, bldg.doorX, fy + 1, insideZ), B.AIR, `${label} ${bldg.type}: doorway lower interior blocked at (${bldg.doorX},${fy + 1},${insideZ})`);
    assert.equal(getWorldBlock(grid, bldg.doorX, fy + 2, insideZ), B.AIR, `${label} ${bldg.type}: doorway upper interior blocked at (${bldg.doorX},${fy + 2},${insideZ})`);
  }

  // Verify every farm plot has complete 4-sided border, sealed water channel, hydrated farmland + wheat
  for (const farm of plan.farms) {
    const fy = farm.baseY;
    for (let wz = farm.minZ; wz <= farm.maxZ; wz++) {
      for (let wx = farm.minX; wx <= farm.maxX; wx++) {
        const isBorder = wx === farm.minX || wx === farm.maxX || wz === farm.minZ || wz === farm.maxZ;
        const id = getWorldBlock(grid, wx, fy, wz);
        if (isBorder) {
          assert.equal(id, pal.farmBorderBlk, `${label} farm: incomplete perimeter border at (${wx},${fy},${wz}) = ${blockName(id)}`);
        } else if (wx === farm.waterX) {
          assert.equal(id, B.WATER, `${label} farm: missing water trough at (${wx},${fy},${wz})`);
        } else {
          assert.equal(id, B.FARMLAND, `${label} farm: missing farmland at (${wx},${fy},${wz})`);
          assert.equal(getWorldBlock(grid, wx, fy + 1, wz), B.WHEAT, `${label} farm: missing wheat crop at (${wx},${fy + 1},${wz})`);
        }
      }
    }
  }

  // Verify every village well has sealed 3-deep water shaft and 4 corner canopy posts
  for (const well of plan.wells) {
    const wy = well.baseY;
    assert.equal(getWorldBlock(grid, well.cx, wy, well.cz), B.WATER, `${label} well: missing center water`);
    assert.equal(getWorldBlock(grid, well.cx, wy - 3, well.cz), pal.baseBlk, `${label} well: unsealed shaft bottom`);
    for (const [px, pz] of [[well.cx - 1, well.cz - 1], [well.cx + 1, well.cz - 1], [well.cx - 1, well.cz + 1], [well.cx + 1, well.cz + 1]]) {
      assert.equal(getWorldBlock(grid, px, wy + 2, pz), pal.fenceBlk, `${label} well: missing canopy post at (${px},${wy + 2},${pz})`);
      assert.equal(getWorldBlock(grid, px, wy + 4, pz), pal.baseBlk, `${label} well: missing canopy roof at (${px},${wy + 4},${pz})`);
    }
  }
}

await test('every village building, farm, and well across 6 seeds is 100% finished with cross-chunk structures verified', () => {
  let totalBuildings = 0;
  let crossChunkStructures = 0;

  for (const seed of TEST_SEEDS) {
    const wg = new MC.WorldGen(seed);
    const gv = wg.getGuaranteedVillageChunk();
    const plan = wg.getVillageInfo(gv.wx, gv.wz);
    assert.ok(plan && plan.buildings.length >= 1, `Seed ${seed}: missing village plan`);

    const grid = generateChunkGrid(wg, gv.cx, gv.cz, 3, 'forward');
    inspectVillageGrid(wg, grid, plan, `Seed ${seed}`);
    totalBuildings += plan.buildings.length;

    // Count structures that span multiple chunks
    for (const b of plan.buildings) {
      if ((Math.floor(b.minX) >> 4) !== (Math.floor(b.maxX) >> 4) ||
          (Math.floor(b.minZ) >> 4) !== (Math.floor(b.maxZ) >> 4)) {
        crossChunkStructures++;
      }
    }
    for (const f of plan.farms) {
      if ((Math.floor(f.minX) >> 4) !== (Math.floor(f.maxX) >> 4) ||
          (Math.floor(f.minZ) >> 4) !== (Math.floor(f.maxZ) >> 4)) {
        crossChunkStructures++;
      }
    }
    for (const w of plan.wells) {
      if ((Math.floor(w.minX) >> 4) !== (Math.floor(w.maxX) >> 4) ||
          (Math.floor(w.minZ) >> 4) !== (Math.floor(w.maxZ) >> 4)) {
        crossChunkStructures++;
      }
    }
  }

  assert.ok(totalBuildings >= TEST_SEEDS.length * 2, `Expected rich multi-building villages, got ${totalBuildings}`);
  assert.ok(crossChunkStructures >= TEST_SEEDS.length, `Expected cross-chunk village structures, got ${crossChunkStructures}`);
});

// ===========================================================================
// 3. ZERO FLOATING FOUNDATIONS (ZERO AIR/CAVE/WATER GAPS UNDER STRUCTURES)
// ===========================================================================
suite('3. Solid Foundations & Zero Pits Under Structures');

await test('every building, doorstep, farm, well, lamp, and desert pyramid has continuous solid support (>= 10 blocks deep)', () => {
  let columnsChecked = 0;
  const DEPTH_CHECK = 10;

  function assertSolidBelow(grid, wx, wz, startY, label) {
    for (let dy = 0; dy < DEPTH_CHECK; dy++) {
      const y = startY - dy;
      if (y < 1) break;
      const id = getWorldBlock(grid, wx, y, wz);
      assert.ok(
        !NON_SOLID_FOUNDATION.has(id),
        `${label}: floating foundation / cave gap at (${wx},${y},${wz}) = ${blockName(id)}`
      );
    }
    columnsChecked++;
  }

  for (const seed of TEST_SEEDS) {
    const wg = new MC.WorldGen(seed);
    const gv = wg.getGuaranteedVillageChunk();
    const plan = wg.getVillageInfo(gv.wx, gv.wz);
    const grid = generateChunkGrid(wg, gv.cx, gv.cz, 3, 'forward');

    // Buildings & doorsteps
    for (const bldg of plan.buildings) {
      for (let wz = bldg.minZ; wz <= bldg.maxZ; wz++) {
        for (let wx = bldg.minX; wx <= bldg.maxX; wx++) {
          assertSolidBelow(grid, wx, wz, bldg.baseY - 1, `Seed ${seed} ${bldg.type}`);
        }
      }
      const outDz = bldg.doorFacing === 1 ? -1 : 1;
      for (let wx = bldg.doorX - 1; wx <= bldg.doorX + 1; wx++) {
        assertSolidBelow(grid, wx, bldg.doorZ + outDz, bldg.baseY - 1, `Seed ${seed} ${bldg.type} doorstep`);
      }
    }

    // Farms
    for (const farm of plan.farms) {
      for (let wz = farm.minZ; wz <= farm.maxZ; wz++) {
        for (let wx = farm.minX; wx <= farm.maxX; wx++) {
          assertSolidBelow(grid, wx, wz, farm.baseY - 1, `Seed ${seed} farm`);
        }
      }
    }

    // Wells (center water shaft is sealed down to baseY - 3; solid beneath baseY - 3)
    for (const well of plan.wells) {
      for (let wz = well.minZ; wz <= well.maxZ; wz++) {
        for (let wx = well.minX; wx <= well.maxX; wx++) {
          const startY = (wx === well.cx && wz === well.cz) ? (well.baseY - 3) : (well.baseY - 1);
          assertSolidBelow(grid, wx, wz, startY, `Seed ${seed} well`);
        }
      }
    }

    // Lamps
    for (const lamp of plan.lamps) {
      assertSolidBelow(grid, lamp.wx, lamp.wz, lamp.baseY - 1, `Seed ${seed} lamp`);
    }

    // Desert Pyramid check (when found within radius 60)
    const pyr = wg.findNearestStructure('pyramid', 0, 0, 60);
    if (pyr) {
      const pPlan = wg._getDesertPyramidPlan(pyr.cx, pyr.cz);
      assert.ok(pPlan, `Seed ${seed}: pyramid finder returned chunk without valid plan`);
      const pGrid = generateChunkGrid(wg, pyr.cx, pyr.cz, 1, 'forward');
      for (let wz = pPlan.minZ; wz <= pPlan.maxZ; wz++) {
        for (let wx = pPlan.minX; wx <= pPlan.maxX; wx++) {
          if (wz === pPlan.maxZ && (wx < pyr.cx * 16 + 6 || wx > pyr.cx * 16 + 8)) continue;
          assertSolidBelow(pGrid, wx, wz, pPlan.baseY - 1, `Seed ${seed} desert_pyramid`);
        }
      }
    }

    // Witch Hut stilt foundation check (when found within radius 80)
    const hut = wg.findNearestStructure('witch_hut', 0, 0, 80);
    if (hut) {
      const hPlan = wg._getWitchHutPlan(hut.cx, hut.cz);
      assert.ok(hPlan, `Seed ${seed}: witch_hut finder returned chunk without valid plan`);
      const hGrid = generateChunkGrid(wg, hut.cx, hut.cz, 0, 'forward');
      for (const [lx, lz] of [[5, 4], [9, 4], [5, 10], [9, 10]]) {
        assertSolidBelow(hGrid, hut.cx * 16 + lx, hut.cz * 16 + lz, hPlan.baseY - 1, `Seed ${seed} witch_hut stilt`);
      }
    }
  }

  assert.ok(columnsChecked > 1000, `Expected > 1000 foundation columns checked, got ${columnsChecked}`);
});

// ===========================================================================
// 4. ZERO FLOATING VILLAGE PATH BRIDGES & SMOOTH WALKABILITY
// ===========================================================================
suite('4. Supported Village Paths & Walkable Gradients');

await test('every village path tile has solid support below, open headroom above, and <= 1 block step to neighbors', () => {
  let roadTilesChecked = 0;

  for (const seed of TEST_SEEDS) {
    const wg = new MC.WorldGen(seed);
    const gv = wg.getGuaranteedVillageChunk();
    const plan = wg.getVillageInfo(gv.wx, gv.wz);
    const grid = generateChunkGrid(wg, gv.cx, gv.cz, 3, 'forward');

    for (const tile of plan.roadTiles.values()) {
      const { wx, wz, y } = tile;
      const topId = getWorldBlock(grid, wx, y, wz);
      assert.ok(
        !NON_SOLID_FOUNDATION.has(topId),
        `Seed ${seed}: road surface at (${wx},${y},${wz}) is not solid (${blockName(topId)})`
      );

      // Solid continuous support for 10 blocks beneath every path tile (ZERO floating 1-block bridges!)
      for (let dy = 1; dy <= 10; dy++) {
        const below = getWorldBlock(grid, wx, y - dy, wz);
        assert.ok(
          !NON_SOLID_FOUNDATION.has(below),
          `Seed ${seed}: floating path bridge / gap under road at (${wx},${y - dy},${wz}) = ${blockName(below)}`
        );
      }

      // Open walking headroom above road (except wall torches mounted at y+2 beside doors)
      const h1 = getWorldBlock(grid, wx, y + 1, wz);
      const h2 = getWorldBlock(grid, wx, y + 2, wz);
      assert.equal(h1, B.AIR, `Seed ${seed}: road walking level blocked at (${wx},${y + 1},${wz}) = ${blockName(h1)}`);
      assert.ok(
        h2 === B.AIR || h2 === B.TORCH,
        `Seed ${seed}: road head level blocked at (${wx},${y + 2},${wz}) = ${blockName(h2)}`
      );

      // Smooth step <= 1 block to all 4 orthogonal road neighbors
      for (const [dx, dz] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
        const nb = plan.roadTiles.get(`${wx + dx},${wz + dz}`);
        if (nb) {
          assert.ok(
            Math.abs(nb.y - y) <= 1,
            `Seed ${seed}: steep road cliff between (${wx},${y},${wz}) and (${nb.wx},${nb.y},${nb.wz})`
          );
        }
      }
      roadTilesChecked++;
    }
  }

  assert.ok(roadTilesChecked > 400, `Expected > 400 road tiles checked, got ${roadTilesChecked}`);
});

// ===========================================================================
// 5. ZERO TREES, LEAVES, OR WILD FLORA INSIDE VILLAGES & FARMS
// ===========================================================================
suite('5. Strict Tree & Flora Exclusion Around Villages & Farms');

await test('0 tree trunks, 0 tree leaves, and 0 wild flora inside any village building, roof, doorway, farm, well, or road', () => {
  let voxelsChecked = 0;

  for (const seed of TEST_SEEDS) {
    const wg = new MC.WorldGen(seed);
    const gv = wg.getGuaranteedVillageChunk();
    const plan = wg.getVillageInfo(gv.wx, gv.wz);
    const grid = generateChunkGrid(wg, gv.cx, gv.cz, 3, 'forward');

    // 5a. Farms: ZERO tree logs, ZERO leaves, ZERO wild flora from baseY+1 to baseY+14!
    for (const farm of plan.farms) {
      for (let y = farm.baseY + 1; y <= farm.baseY + 14; y++) {
        for (let wz = farm.minZ; wz <= farm.maxZ; wz++) {
          for (let wx = farm.minX; wx <= farm.maxX; wx++) {
            const id = getWorldBlock(grid, wx, y, wz);
            assert.ok(!TREE_LOGS.has(id), `Seed ${seed}: tree trunk ${blockName(id)} grew inside farm at (${wx},${y},${wz})`);
            assert.ok(!TREE_LEAVES.has(id), `Seed ${seed}: tree leaves ${blockName(id)} encroached on farm at (${wx},${y},${wz})`);
            assert.ok(!WILD_FLORA.has(id), `Seed ${seed}: wild flora ${blockName(id)} inside farm at (${wx},${y},${wz})`);
            voxelsChecked++;
          }
        }
      }
    }

    // 5b. Buildings: ZERO leaves anywhere in eaves box, ZERO stray logs/flora in interior or above roof!
    for (const bldg of plan.buildings) {
      // Interior (strictly inside walls, y = baseY+1 .. baseY+3)
      for (let y = bldg.baseY + 1; y <= bldg.baseY + 3; y++) {
        for (let wz = bldg.minZ + 1; wz <= bldg.maxZ - 1; wz++) {
          for (let wx = bldg.minX + 1; wx <= bldg.maxX - 1; wx++) {
            const id = getWorldBlock(grid, wx, y, wz);
            assert.ok(!TREE_LOGS.has(id), `Seed ${seed}: tree trunk ${blockName(id)} inside ${bldg.type} interior at (${wx},${y},${wz})`);
            assert.ok(!TREE_LEAVES.has(id), `Seed ${seed}: leaves ${blockName(id)} inside ${bldg.type} interior at (${wx},${y},${wz})`);
            assert.ok(!WILD_FLORA.has(id), `Seed ${seed}: flora ${blockName(id)} inside ${bldg.type} interior at (${wx},${y},${wz})`);
            voxelsChecked++;
          }
        }
      }
      // Roof & airspace above eaves (y = baseY+1 .. roofTopY+8): ZERO tree leaves anywhere, ZERO logs above roofTopY!
      for (let y = bldg.baseY + 1; y <= bldg.roofTopY + 8; y++) {
        for (let wz = bldg.eaveMinZ; wz <= bldg.eaveMaxZ; wz++) {
          for (let wx = bldg.eaveMinX; wx <= bldg.eaveMaxX; wx++) {
            const id = getWorldBlock(grid, wx, y, wz);
            assert.ok(!TREE_LEAVES.has(id), `Seed ${seed}: tree leaves ${blockName(id)} clipping ${bldg.type} at (${wx},${y},${wz})`);
            if (y > bldg.roofTopY) {
              assert.ok(!TREE_LOGS.has(id), `Seed ${seed}: tree trunk ${blockName(id)} poking through ${bldg.type} roof at (${wx},${y},${wz})`);
            }
            voxelsChecked++;
          }
        }
      }
    }

    // 5c. Roads: ZERO tree logs, ZERO leaves, ZERO wild flora in y+1 .. y+10 above every road tile!
    for (const tile of plan.roadTiles.values()) {
      for (let y = tile.y + 1; y <= tile.y + 10; y++) {
        const id = getWorldBlock(grid, tile.wx, y, tile.wz);
        assert.ok(!TREE_LOGS.has(id), `Seed ${seed}: tree trunk ${blockName(id)} on village road at (${tile.wx},${y},${tile.wz})`);
        assert.ok(!TREE_LEAVES.has(id), `Seed ${seed}: tree leaves ${blockName(id)} overhanging village road at (${tile.wx},${y},${tile.wz})`);
        assert.ok(!WILD_FLORA.has(id), `Seed ${seed}: wild flora ${blockName(id)} on village road at (${tile.wx},${y},${tile.wz})`);
        voxelsChecked++;
      }
    }

    // 5d. Wells: ZERO tree logs, ZERO leaves, ZERO wild flora from baseY+1 to baseY+10!
    for (const well of plan.wells) {
      for (let y = well.baseY + 1; y <= well.baseY + 10; y++) {
        for (let wz = well.minZ; wz <= well.maxZ; wz++) {
          for (let wx = well.minX; wx <= well.maxX; wx++) {
            const id = getWorldBlock(grid, wx, y, wz);
            assert.ok(!TREE_LOGS.has(id), `Seed ${seed}: tree trunk ${blockName(id)} in well at (${wx},${y},${wz})`);
            assert.ok(!TREE_LEAVES.has(id), `Seed ${seed}: tree leaves ${blockName(id)} in well at (${wx},${y},${wz})`);
            assert.ok(!WILD_FLORA.has(id), `Seed ${seed}: wild flora ${blockName(id)} in well at (${wx},${y},${wz})`);
            voxelsChecked++;
          }
        }
      }
    }
  }

  assert.ok(voxelsChecked > 20000, `Expected > 20000 village airspace voxels checked, got ${voxelsChecked}`);
});

// ===========================================================================
// 6. EXCLUSION HELPER, DEEP CAVES, AND WORLD MODE COMPATIBILITY
// ===========================================================================
suite('6. Exclusion API, Deep Caves & World Modes Compatibility');

await test('getStructureExclusionAt works accurately and wilderness trees + deep caves remain intact', () => {
  const wg = new MC.WorldGen(2026);
  const gv = wg.getGuaranteedVillageChunk();
  const plan = wg.getVillageInfo(gv.wx, gv.wz);
  const grid = generateChunkGrid(wg, gv.cx, gv.cz, 3, 'forward');

  // Inside cottage must be excluded
  assert.ok(wg.getStructureExclusionAt(gv.wx, gv.wz, 0) !== null, 'Village center must be inside structure exclusion');
  // Inside farm must be excluded
  const f0 = plan.farms[0];
  assert.ok(wg.getStructureExclusionAt(f0.minX + 1, f0.minZ + 1, 0) !== null, 'Village farm must be inside structure exclusion');

  // Deep caves & wilderness trees must still generate across the 7x7 region
  let deepCaveAir = 0;
  let wildLeaves = 0;
  for (const ch of grid.values()) {
    for (let y = 8; y <= 32; y++) {
      const slice = y << 8;
      for (let i = 0; i < 256; i++) {
        if (ch.blocks[slice | i] === B.AIR) deepCaveAir++;
      }
    }
    for (let y = 46; y <= 90; y++) {
      const slice = y << 8;
      for (let i = 0; i < 256; i++) {
        if (TREE_LEAVES.has(ch.blocks[slice | i])) wildLeaves++;
      }
    }
  }
  assert.ok(deepCaveAir > 100, `Deep underground caves must stay intact, found ${deepCaveAir}`);
  assert.ok(wildLeaves > 50, `Wilderness trees outside village must stay intact, found ${wildLeaves}`);
});

await test('Superflat, Skyblock, Amplified, Nether, and End dimensions remain intact and deterministic', () => {
  for (const mode of ['superflat', 'skyblock', 'amplified']) {
    const wg1 = new MC.WorldGen(424242, mode);
    const wg2 = new MC.WorldGen(424242, mode);
    const c1 = createEmptyChunk(0, 0);
    const c2 = createEmptyChunk(0, 0);
    wg1.generateChunk(c1);
    wg2.generateChunk(c2);
    assert.deepEqual(c1.blocks, c2.blocks, `Mode ${mode} must be deterministic`);
  }

  // Nether Fortress & End chunk determinism
  const wgN = new MC.WorldGen(1337);
  const fort = wgN.getFortressCoords(0, 0);
  const nf1 = createEmptyChunk(fort.cx, fort.cz);
  const nf2 = createEmptyChunk(fort.cx, fort.cz);
  wgN.generateChunk(nf1, 'nether');
  wgN.generateChunk(nf2, 'nether');
  assert.deepEqual(nf1.blocks, nf2.blocks, 'Nether Fortress generation must be deterministic');
  assert.equal(nf1.isFortress, true);

  const end1 = createEmptyChunk(0, 0);
  const end2 = createEmptyChunk(0, 0);
  wgN.generateChunk(end1, 'end');
  wgN.generateChunk(end2, 'end');
  assert.deepEqual(end1.blocks, end2.blocks, 'End dimension generation must be deterministic');
});

// Summary
const passed = results.filter((r) => r.ok).length;
const failed = results.length - passed;
process.stdout.write(`\n========================================\n`);
process.stdout.write(`Structure WorldGen Test Suite: ${passed}/${results.length} passed, ${failed} failed\n`);
process.stdout.write(`========================================\n`);
if (failed > 0) process.exit(1);
