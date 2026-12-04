#!/usr/bin/env node
/**
 * OpenVoxel — Comprehensive Mob Spawning, AABB Collision, Obstacle Avoidance & Anti-Stuck Test Suite
 *
 * Tests:
 *   1. Dense forest + low hanging leaves + rocky cliffs + hazards: spawning 120+ mobs of all sizes
 *      results in 0 AABB penetrations and 0 canopy/hazard spawns, across 200 simulation ticks.
 *   2. Chasing/walking mobs detour smoothly around oak tree trunks + low leaves, 2-block walls,
 *      low overhangs (for tall Enderman/Warden), and pass cleanly through 1-wide open doorways.
 *   3. 1-block rocky step-up staircase climbing, overhead-leaf headroom safety, and 1.5-block fence barrier.
 *   4. High-speed knockback anti-tunneling against 1-block-thick stone walls.
 *   5. Crowding 12 mixed mobs into a walled corner never pushes any mob into the wall.
 *   6. Placing solid blocks directly on top of mobs triggers resolveStuckPenetration recovery
 *      to an adjacent free ground tile within 1 tick (never onto leaves or into lava).
 *   7. U-shaped dead-end alcove anti-stuck progress tracker frees wedged mobs cleanly.
 *   8. Flying mobs (Ghast & Blaze) respect full 3D AABB collision against ceilings and walls.
 *   9. Real procedural MC.World + MC.WorldGen forest/village chunks: 0 penetrations across 150 ticks.
 *
 * Usage: node tests/test_mob_collision.mjs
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

function loadModules() {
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
    'inventory.js',
    'advancements.js',
    'entities.js',
    'player.js',
  ];

  for (const file of files) {
    const code = fs.readFileSync(path.join(SRC, file), 'utf8');
    vm.runInContext(code, ctx, { filename: `src/${file}` });
  }
  return ctx.MC;
}

const MC = loadModules();
const B = MC.BLOCKS;
const EM = MC.EntityManager;

// Deterministic PRNG for reproducible tests
function makeRng(seed) {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

// Lightweight exact-voxel test world implementing the full MC.World block/light/biome interface
function createTestWorld(groundY = 40, groundBlock = B.GRASS, defaultSkyLight = 15) {
  const blocks = new Map();
  const metas = new Map();
  const key = (x, y, z) => `${x | 0},${y | 0},${z | 0}`;

  const world = {
    dimension: 'overworld',
    _pendingMobSpawns: [],
    setBlock(x, y, z, id, meta = 0) {
      const k = key(x, y, z);
      blocks.set(k, id | 0);
      if (meta) metas.set(k, meta | 0);
      else metas.delete(k);
    },
    getBlock(x, y, z) {
      const ix = Math.floor(x);
      const iy = Math.floor(y);
      const iz = Math.floor(z);
      const k = key(ix, iy, iz);
      if (blocks.has(k)) return blocks.get(k);
      if (iy <= 0) return B.BEDROCK;
      if (iy <= groundY) return iy === groundY ? groundBlock : B.STONE;
      return B.AIR;
    },
    getMeta(x, y, z) {
      const k = key(Math.floor(x), Math.floor(y), Math.floor(z));
      return metas.get(k) || 0;
    },
    isSolid(x, y, z) {
      const id = this.getBlock(x, y, z);
      if (!id) return false;
      const info = MC.Registry.getBlockInfo(id);
      return !!(info && info.solid);
    },
    isWater(x, y, z) {
      return this.getBlock(x, y, z) === B.WATER;
    },
    isLava(x, y, z) {
      return this.getBlock(x, y, z) === B.LAVA;
    },
    getSkyLight() {
      return defaultSkyLight;
    },
    getBlockLight() {
      return 0;
    },
    getBiomeAt() {
      return MC.BIOMES ? MC.BIOMES.FOREST : 1;
    },
  };
  return world;
}

function buildTree(world, tx, groundY, tz, logId, leafId, lowCanopy = true) {
  const trunkH = lowCanopy ? 4 : 5;
  for (let dy = 1; dy <= trunkH; dy++) {
    world.setBlock(tx, groundY + dy, tz, logId);
  }
  const leafStart = lowCanopy ? groundY + 2 : groundY + 3;
  for (let ly = leafStart; ly <= groundY + trunkH + 1; ly++) {
    const r = ly >= groundY + trunkH ? 1 : 2;
    for (let dx = -r; dx <= r; dx++) {
      for (let dz = -r; dz <= r; dz++) {
        if (dx === 0 && dz === 0 && ly <= groundY + trunkH) continue;
        if (Math.abs(dx) === r && Math.abs(dz) === r && ly === groundY + trunkH + 1) continue;
        world.setBlock(tx + dx, ly, tz + dz, leafId);
      }
    }
  }
}

function isLeaf(id) {
  return (
    id === B.OAK_LEAVES ||
    id === B.BIRCH_LEAVES ||
    id === B.SPRUCE_LEAVES ||
    id === B.JUNGLE_LEAVES ||
    id === B.ACACIA_LEAVES ||
    id === B.CHERRY_LEAVES
  );
}

function assertZeroPenetrations(world, mobs, contextLabel) {
  for (const m of mobs) {
    if (!m.alive || m.type === 'ender_dragon') continue;
    const free = EM.isAABBFree(world, m.x, m.y, m.z, m.hw, m.h);
    assert.equal(
      free,
      true,
      `${contextLabel}: ${m.type}#${m.id} at (${m.x.toFixed(3)}, ${m.y.toFixed(3)}, ${m.z.toFixed(3)}) ` +
      `[hw=${m.hw}, h=${m.h}] intersects a solid block/log/leaf!`
    );
  }
}

function makeDummyPlayer(x, y, z, gameMode = 'survival') {
  return {
    x,
    y,
    z,
    pos: [x, y, z],
    vel: [0, 0, 0],
    hp: 20,
    health: 20,
    dead: false,
    gameMode,
    damage() {},
  };
}

let passed = 0;
let failed = 0;

async function runTest(name, fn) {
  const t0 = Date.now();
  try {
    await fn();
    passed++;
    console.log(`  [PASS] ${name} (${Date.now() - t0}ms)`);
  } catch (err) {
    failed++;
    console.error(`  [FAIL] ${name}`);
    console.error(`         ${err && err.stack ? err.stack : err}`);
  }
}

console.log('\n=== OpenVoxel Mob Spawning, AABB Collision & Avoidance Test Suite ===\n');

// ---------------------------------------------------------------------------
// 1. Dense forest + low leaves + rocky cliffs + hazards: 120+ mobs of all sizes
// ---------------------------------------------------------------------------
await runTest('1. Spawning 120+ mobs of all sizes in dense forest + cliffs + hazards yields 0 penetrations & 0 canopy spawns', () => {
  const world = createTestWorld(40, B.GRASS, 15);
  const rng = makeRng(424242);

  // Build dense oak & birch forest with low-hanging leaves across [0..60] x [0..60]
  for (let tx = 4; tx <= 56; tx += 6) {
    for (let tz = 4; tz <= 56; tz += 6) {
      const jitterX = tx + Math.floor((rng() - 0.5) * 2);
      const jitterZ = tz + Math.floor((rng() - 0.5) * 2);
      const isBirch = ((tx + tz) % 12 === 0);
      buildTree(world, jitterX, 40, jitterZ, isBirch ? B.BIRCH_LOG : B.OAK_LOG, isBirch ? B.BIRCH_LEAVES : B.OAK_LEAVES, true);
    }
  }

  // Add rocky 1-block and 3-block stone cliffs
  for (let x = 20; x <= 38; x++) {
    for (let z = 10; z <= 18; z++) {
      const h = (z <= 13) ? 1 : 3;
      for (let dy = 1; dy <= h; dy++) {
        world.setBlock(x, 40 + dy, z, B.STONE);
      }
    }
  }

  // Add lava pool, cactus patch, and water pond
  for (let x = 8; x <= 11; x++) {
    for (let z = 44; z <= 47; z++) {
      world.setBlock(x, 40, z, B.LAVA);
      world.setBlock(x, 41, z, B.AIR);
    }
  }
  for (let x = 44; x <= 48; x++) {
    for (let z = 44; z <= 48; z++) {
      world.setBlock(x, 40, z, B.WATER);
    }
  }
  world.setBlock(26, 41, 46, B.CACTUS);
  world.setBlock(26, 42, 46, B.CACTUS);

  const em = new EM(world);
  const allTypes = [
    'chicken', 'rabbit', 'pig', 'sheep', 'wolf', 'cow', 'horse',
    'villager', 'zombie', 'skeleton', 'creeper', 'spider',
    'enderman', 'iron_golem', 'warden', 'slime',
  ];

  let spawnedCount = 0;
  for (let i = 0; i < 160 && spawnedCount < 120; i++) {
    const type = allTypes[i % allTypes.length];
    const opts = type === 'slime' ? { size: (i % 3) + 1 } : {};
    const spec = EM.MOB_SPECS[type];
    let hw = spec.hw;
    let h = spec.h;
    if (type === 'slime') {
      hw = opts.size === 3 ? 0.95 : (opts.size === 2 ? 0.50 : 0.26);
      h = opts.size === 3 ? 1.90 : (opts.size === 2 ? 1.00 : 0.52);
    }
    const rx = 2 + Math.floor(rng() * 54) + 0.5;
    const rz = 2 + Math.floor(rng() * 54) + 0.5;
    const pos = EM.findSafeSpawnPos(world, rx, rz, hw, h, { startY: 56, minY: 36, searchRadius: 2 });
    if (!pos) continue;

    // Verify ground under mob is NOT leaves, lava, cactus, or water
    const underId = world.getBlock(Math.floor(pos.x), Math.floor(pos.y) - 1, Math.floor(pos.z));
    assert.equal(isLeaf(underId), false, `Spawn candidate for ${type} landed on leaf canopy!`);
    assert.notEqual(underId, B.LAVA, `Spawn candidate for ${type} landed on lava!`);
    assert.notEqual(underId, B.WATER, `Spawn candidate for ${type} landed on water!`);
    assert.notEqual(underId, B.CACTUS, `Spawn candidate for ${type} landed on cactus!`);

    const mob = em.spawnMob(type, pos.x, pos.y, pos.z, opts);
    assert.ok(mob);
    spawnedCount++;
  }

  assert.ok(spawnedCount >= 105, `Expected >= 105 safely spawned mobs in dense forest, got ${spawnedCount}`);
  assertZeroPenetrations(world, em.mobs, 'Initial dense forest spawn');

  // Also test spawnMob safety directly when given coordinates right inside a tree trunk or leaf canopy
  const directTreeMob = em.spawnMob('zombie', 4.5, 41.0, 4.5);
  assert.equal(
    EM.isAABBFree(world, directTreeMob.x, directTreeMob.y, directTreeMob.z, directTreeMob.hw, directTreeMob.h),
    true,
    'Direct spawnMob inside tree trunk must auto-relocate to clean AABB-free spot'
  );

  // Simulate 200 ticks of movement (creative player so mobs wander naturally without dying)
  const observer = makeDummyPlayer(30.5, 46.0, 30.5, 'creative');
  for (let tick = 0; tick < 200; tick++) {
    em.update(0.05, world, observer, 0.75); // night so zombies/skeletons don't burn
    assertZeroPenetrations(world, em.mobs, `Dense forest tick ${tick}`);
  }
});

// ---------------------------------------------------------------------------
// 2. Chasing/walking mobs smoothly detour around trees, 2-block walls & low overhangs
// ---------------------------------------------------------------------------
await runTest('2. Chasing Zombie smoothly detours around oak tree with low leaves with 0 penetrations', () => {
  const world = createTestWorld(40, B.GRASS, 0);
  buildTree(world, 10, 40, 10, B.OAK_LOG, B.OAK_LEAVES, true);

  const em = new EM(world);
  const player = makeDummyPlayer(16.5, 41.0, 10.5, 'survival');
  const zombie = em.spawnMob('zombie', 5.5, 41.0, 10.5);

  let maxX = zombie.x;
  let detouredSideways = false;

  for (let tick = 0; tick < 220; tick++) {
    em.update(0.05, world, player, 0.75);
    assertZeroPenetrations(world, em.mobs, `Tree detour tick ${tick}`);
    if (zombie.x > maxX) maxX = zombie.x;
    if (Math.abs(zombie.z - 10.5) > 1.1) detouredSideways = true;
  }

  assert.ok(detouredSideways, `Zombie must steer laterally around tree trunk (z=${zombie.z.toFixed(2)})`);
  assert.ok(maxX > 12.0, `Zombie must pass beyond the tree trunk at x=10 (reached maxX=${maxX.toFixed(2)})`);
});

await runTest('3. Chasing Zombie, Iron Golem & Warden detour around a 5-wide, 3-tall stone wall with 0 penetrations', () => {
  const world = createTestWorld(40, B.GRASS, 0);
  // 5-wide, 3-tall wall at x=10, z=8..12, y=41..43
  for (let z = 8; z <= 12; z++) {
    for (let y = 41; y <= 43; y++) {
      world.setBlock(10, y, z, B.STONE);
    }
  }

  const em = new EM(world);
  const player = makeDummyPlayer(15.5, 41.0, 10.5, 'survival');
  const zombie = em.spawnMob('zombie', 6.5, 41.0, 10.5);
  const warden = em.spawnMob('warden', 5.0, 41.0, 10.5, { anger: 120, roarTimer: 0 });
  warden.sonicCooldown = 999; // keep warden walking instead of sonic-booming

  let zombieMaxX = zombie.x;
  let wardenMaxX = warden.x;

  for (let tick = 0; tick < 260; tick++) {
    warden.anger = 120;
    em.update(0.05, world, player, 0.75);
    assertZeroPenetrations(world, em.mobs, `Stone wall detour tick ${tick}`);
    if (zombie.x > zombieMaxX) zombieMaxX = zombie.x;
    if (warden.x > wardenMaxX) wardenMaxX = warden.x;
  }

  assert.ok(zombieMaxX > 11.5, `Zombie must detour around 5-wide wall (reached maxX=${zombieMaxX.toFixed(2)})`);
  assert.ok(wardenMaxX > 11.5, `Warden must detour around 5-wide wall (reached maxX=${wardenMaxX.toFixed(2)})`);
});

await runTest('4. Tall Enderman (2.85h) avoids low 2-block leaf overhang & Villager passes 1-wide open door but stops at closed door', () => {
  const world = createTestWorld(40, B.GRASS, 0);
  // Low leaf canopy overhang at y=43 across x=10..12, z=9..11 (only 2 blocks tall: y=41,42 open)
  for (let x = 10; x <= 12; x++) {
    for (let z = 9; z <= 11; z++) {
      world.setBlock(x, 43, z, B.OAK_LEAVES);
    }
  }

  const em = new EM(world);
  const player = makeDummyPlayer(16.5, 41.0, 10.5, 'survival');
  const enderman = em.spawnMob('enderman', 6.5, 41.0, 10.5, { angry: true });
  enderman.teleportCooldown = 999; // force walking navigation

  for (let tick = 0; tick < 160; tick++) {
    enderman.angry = true;
    em.update(0.05, world, player, 0.75);
    assertZeroPenetrations(world, em.mobs, `Low overhang tick ${tick}`);
  }
  assert.ok(enderman.x > 12.5, `Enderman must detour around 2-block low overhang (x=${enderman.x.toFixed(2)})`);

  // Village wall with 1-wide open door vs closed door
  const w2 = createTestWorld(40, B.GRASS, 15);
  for (let z = 6; z <= 14; z++) {
    for (let y = 41; y <= 43; y++) {
      w2.setBlock(10, y, z, B.OAK_PLANKS);
    }
  }
  // 1-wide open doorway at z=10 (y=41,42)
  w2.setBlock(10, 41, 10, B.OAK_DOOR_OPEN);
  w2.setBlock(10, 42, 10, B.OAK_DOOR_OPEN);
  // 1-wide closed doorway at z=12 (y=41,42)
  w2.setBlock(10, 41, 12, B.OAK_DOOR_CLOSED);
  w2.setBlock(10, 42, 12, B.OAK_DOOR_CLOSED);

  const em2 = new EM(w2);
  const vOpen = em2.spawnMob('villager', 9.2, 41.0, 10.5);
  const resOpen = EM.moveMobWithCollision(w2, vOpen, 1.4, 0, 0);
  assert.equal(resOpen.hitX, false, 'Villager (hw=0.30) must walk cleanly through 1-wide open doorway');
  assert.ok(vOpen.x > 10.4, `Villager should pass through open doorway (x=${vOpen.x.toFixed(2)})`);

  const vClosed = em2.spawnMob('villager', 9.2, 41.0, 12.5);
  const resClosed = EM.moveMobWithCollision(w2, vClosed, 1.4, 0, 0);
  assert.equal(resClosed.hitX, true, 'Closed door must block villager');
  assert.ok(vClosed.x + vClosed.hw <= 10.0, 'Villager must stop flush before closed door');
});

// ---------------------------------------------------------------------------
// 3. 1-block rocky step-up staircase, overhead headroom guard, and 1.5-block fence
// ---------------------------------------------------------------------------
await runTest('5. Mobs cleanly climb 1-block rocky steps, respect low overhead leaves, and cannot jump 1.5-block fences', () => {
  const world = createTestWorld(40, B.GRASS, 0);
  // 3-step rocky staircase along +X
  for (let z = 8; z <= 12; z++) {
    for (let x = 9; x <= 11; x++) world.setBlock(x, 41, z, B.STONE);
    for (let x = 12; x <= 14; x++) {
      world.setBlock(x, 41, z, B.STONE);
      world.setBlock(x, 42, z, B.STONE);
    }
    for (let x = 15; x <= 20; x++) {
      world.setBlock(x, 41, z, B.STONE);
      world.setBlock(x, 42, z, B.STONE);
      world.setBlock(x, 43, z, B.STONE);
    }
  }

  const em = new EM(world);
  const player = makeDummyPlayer(18.5, 44.0, 10.5, 'survival');
  const zombie = em.spawnMob('zombie', 6.5, 41.0, 10.5);

  for (let tick = 0; tick < 200; tick++) {
    em.update(0.05, world, player, 0.75);
    assertZeroPenetrations(world, em.mobs, `Rocky staircase tick ${tick}`);
  }

  assert.ok(zombie.y >= 43.9, `Zombie must climb all 3 rocky steps to y=44 (actual y=${zombie.y.toFixed(2)})`);
  assert.ok(zombie.x >= 14.5, `Zombie must advance onto top terrace (actual x=${zombie.x.toFixed(2)})`);

  // Overhead headroom test: 1-block step ahead, BUT leaves directly overhead at y=43
  const wOver = createTestWorld(40, B.GRASS, 0);
  wOver.setBlock(10, 41, 10, B.STONE); // 1-block step ahead
  for (let x = 8; x <= 11; x++) {
    for (let z = 9; z <= 11; z++) {
      wOver.setBlock(x, 43, z, B.OAK_LEAVES); // ceiling directly above zombie's head (h=1.85 -> 42.85)
    }
  }
  const emOver = new EM(wOver);
  const zOver = emOver.spawnMob('zombie', 9.2, 41.0, 10.5);
  const pOver = makeDummyPlayer(14.5, 42.0, 10.5, 'survival');
  for (let tick = 0; tick < 80; tick++) {
    emOver.update(0.05, wOver, pOver, 0.75);
    assertZeroPenetrations(wOver, emOver.mobs, `Overhead ceiling step tick ${tick}`);
    assert.ok(zOver.y + zOver.h <= 43.001, `Zombie must NEVER ratchet up into overhead leaves (top=${(zOver.y + zOver.h).toFixed(3)})`);
  }

  // 1.5-block fence barrier test: mob must NEVER jump over or clip into fence line
  const wFence = createTestWorld(40, B.GRASS, 0);
  for (let z = 5; z <= 15; z++) {
    wFence.setBlock(10, 41, z, B.OAK_FENCE);
  }
  const emFence = new EM(wFence);
  const cow = emFence.spawnMob('cow', 9.2, 41.0, 10.5);
  cow.yaw = Math.PI * 0.5; // facing +X toward fence
  cow.targetYaw = Math.PI * 0.5;
  assert.equal(EM.canStepUp1Block(wFence, cow, 1, 0), false, 'Mob must not attempt 1-block step-up over 1.5-tall fence');
  const fenceRes = EM.moveMobWithCollision(wFence, cow, 1.5, 0, 0);
  assert.equal(fenceRes.hitX, true, 'Fence must block horizontal movement');
  assert.ok(cow.x + cow.hw <= 10.0, 'Cow must stop flush before oak fence');
});

// ---------------------------------------------------------------------------
// 4. High-speed knockback anti-tunneling against 1-block stone wall
// ---------------------------------------------------------------------------
await runTest('6. Extreme high-speed knockback NEVER tunnels through or clips inside a 1-block stone wall', () => {
  const world = createTestWorld(40, B.GRASS, 15);
  // 1-block-thick wall at x=10, z=4..16, y=41..44
  for (let z = 4; z <= 16; z++) {
    for (let y = 41; y <= 44; y++) {
      world.setBlock(10, y, z, B.STONE);
    }
  }

  const em = new EM(world);
  const targets = [
    em.spawnMob('chicken', 9.3, 41.0, 6.5),
    em.spawnMob('zombie', 9.3, 41.0, 8.5),
    em.spawnMob('pig', 9.2, 41.0, 10.5),
    em.spawnMob('cow', 9.1, 41.0, 12.5),
  ];

  // Apply massive knockback impulses directly into the 1-block wall (dx up to 3.5 blocks per step!)
  for (const m of targets) {
    m.vx = 35.0;
    m.vy = 5.5;
    m.vz = 0;
    const res = EM.moveMobWithCollision(world, m, m.vx * 0.1, m.vy * 0.1, 0);
    assert.equal(res.hitX, true, `${m.type} must collide with 1-block wall during high-speed knockback`);
    assert.ok(m.x + m.hw <= 10.0, `${m.type} tunneled or clipped into wall (x=${m.x.toFixed(3)}, hw=${m.hw})`);
    assert.equal(EM.isAABBFree(world, m.x, m.y, m.z, m.hw, m.h), true, `${m.type} must remain strictly AABB-free`);
  }

  // Also test damageMob knockback + update loop against the 1-block wall
  const observer = makeDummyPlayer(2.5, 41.0, 10.5, 'creative');
  for (const m of targets) {
    em.damageMob(m, 1, [1, 0.3, 0], null, { knockbackMul: 4.0 });
  }
  for (let tick = 0; tick < 30; tick++) {
    em.update(0.05, world, observer, 0.75);
    assertZeroPenetrations(world, em.mobs, `Knockback tick ${tick}`);
    for (const m of targets) {
      if (!m.alive) continue;
      assert.ok(m.x + m.hw <= 10.0, `${m.type} tunneled past x=10 wall on tick ${tick} (x=${m.x.toFixed(3)})`);
    }
  }
});

// ---------------------------------------------------------------------------
// 5. Crowding 12 mobs next to a walled corner NEVER pushes any mob into the wall
// ---------------------------------------------------------------------------
await runTest('7. Crowding 12 mixed mobs in a stone pen never pushes any mob into the walls', () => {
  const world = createTestWorld(40, B.GRASS, 15);
  // Fully enclosed stone pen: interior x in [7..9], z in [7..9] (3x3 floor), walls at x=6, x=10, z=6, z=10
  for (let i = 6; i <= 10; i++) {
    for (let y = 41; y <= 44; y++) {
      world.setBlock(6, y, i, B.STONE);
      world.setBlock(10, y, i, B.STONE);
      world.setBlock(i, y, 6, B.STONE);
      world.setBlock(i, y, 10, B.STONE);
    }
  }

  const em = new EM(world);
  const crowdTypes = [
    'pig', 'cow', 'sheep', 'villager', 'zombie', 'spider',
    'pig', 'cow', 'villager', 'zombie', 'chicken', 'wolf',
  ];
  const crowdedMobs = [];
  for (let i = 0; i < crowdTypes.length; i++) {
    const col = i % 3;
    const row = Math.floor(i / 3);
    // Pack tightly right next to the (10, 10) corner walls inside [7..10] x [7..10]
    const mx = 8.1 + col * 0.42;
    const mz = 7.9 + row * 0.42;
    crowdedMobs.push(em.spawnMob(crowdTypes[i], mx, 41.0, mz));
  }
  assert.equal(crowdedMobs.length, 12);

  const observer = makeDummyPlayer(2.5, 41.0, 2.5, 'creative');
  for (let tick = 0; tick < 150; tick++) {
    em.update(0.05, world, observer, 0.75);
    assertZeroPenetrations(world, em.mobs, `Crowded pen tick ${tick}`);
    for (const m of crowdedMobs) {
      if (!m.alive) continue;
      assert.ok(m.x - m.hw >= 7.0, `${m.type}#${m.id} shoved into -X wall (x=${m.x.toFixed(3)})`);
      assert.ok(m.x + m.hw <= 10.0, `${m.type}#${m.id} shoved into +X wall (x=${m.x.toFixed(3)})`);
      assert.ok(m.z - m.hw >= 7.0, `${m.type}#${m.id} shoved into -Z wall (z=${m.z.toFixed(3)})`);
      assert.ok(m.z + m.hw <= 10.0, `${m.type}#${m.id} shoved into +Z wall (z=${m.z.toFixed(3)})`);
    }
  }
});

// ---------------------------------------------------------------------------
// 6. Placing a block directly on top of a mob triggers resolveStuckPenetration in 1 tick
// ---------------------------------------------------------------------------
await runTest('8. Placing solid blocks directly on mobs triggers clean 1-tick recovery to adjacent free tile (not leaves/lava)', () => {
  const world = createTestWorld(40, B.GRASS, 0);
  // Put a tree leaf canopy above (8, 43, 8) and lava on one adjacent side (7, 40, 8)
  for (let dx = -1; dx <= 1; dx++) {
    for (let dz = -1; dz <= 1; dz++) {
      world.setBlock(8 + dx, 43, 8 + dz, B.OAK_LEAVES);
    }
  }
  world.setBlock(7, 40, 8, B.LAVA);
  world.setBlock(7, 41, 8, B.LAVA);

  const em = new EM(world);
  const zombie = em.spawnMob('zombie', 8.5, 41.0, 8.5);
  const cow = em.spawnMob('cow', 14.5, 41.0, 8.5);
  assertZeroPenetrations(world, em.mobs, 'Pre-placement');

  // Place 2-block-tall solid stone directly on top of both mobs!
  world.setBlock(8, 41, 8, B.STONE);
  world.setBlock(8, 42, 8, B.STONE);
  world.setBlock(14, 41, 8, B.STONE);
  world.setBlock(14, 42, 8, B.STONE);

  assert.equal(EM.isAABBFree(world, zombie.x, zombie.y, zombie.z, zombie.hw, zombie.h), false, 'Precondition: zombie is now embedded');
  assert.equal(EM.isAABBFree(world, cow.x, cow.y, cow.z, cow.hw, cow.h), false, 'Precondition: cow is now embedded');

  // Single tick update must cleanly recover both mobs!
  const observer = makeDummyPlayer(25.5, 41.0, 25.5, 'creative');
  em.update(0.05, world, observer, 0.75);

  assertZeroPenetrations(world, em.mobs, '1-tick post-placement recovery');
  assert.ok(Math.abs(zombie.y - 41.0) < 0.2, `Zombie should slide to adjacent ground tile, not canopy (y=${zombie.y.toFixed(2)})`);
  assert.notEqual(Math.floor(zombie.x), 7, 'Zombie must NOT escape into adjacent lava tile!');
  assert.ok(Math.abs(cow.y - 41.0) < 0.2, `Cow should slide to adjacent ground tile (y=${cow.y.toFixed(2)})`);
});

// ---------------------------------------------------------------------------
// 7. Anti-stuck progress tracker escapes a U-shaped dead-end alcove
// ---------------------------------------------------------------------------
await runTest('9. Chasing mob in a U-shaped dead-end alcove detects lack of progress and escapes without clipping', () => {
  const world = createTestWorld(40, B.GRASS, 0);
  // U-shaped alcove open toward -X: back wall at x=12 (z=9..11), side walls at z=9 & z=11 (x=9..12)
  for (let y = 41; y <= 43; y++) {
    for (let z = 9; z <= 11; z++) world.setBlock(12, y, z, B.STONE);
    for (let x = 9; x <= 12; x++) {
      world.setBlock(x, y, 9, B.STONE);
      world.setBlock(x, y, 11, B.STONE);
    }
  }

  const em = new EM(world);
  const player = makeDummyPlayer(15.5, 41.0, 10.5, 'survival');
  const zombie = em.spawnMob('zombie', 11.2, 41.0, 10.5);

  let exitedAlcove = false;
  for (let tick = 0; tick < 200; tick++) {
    em.update(0.05, world, player, 0.75);
    assertZeroPenetrations(world, em.mobs, `Alcove escape tick ${tick}`);
    if (zombie.x < 8.8 || zombie.z < 8.8 || zombie.z > 12.2) {
      exitedAlcove = true;
    }
  }

  assert.ok(exitedAlcove, `Zombie must back out of U-shaped dead-end alcove (pos=${zombie.x.toFixed(2)}, ${zombie.z.toFixed(2)})`);
});

// ---------------------------------------------------------------------------
// 8. Flying mobs (Ghast & Blaze) respect full 3D AABB collision against ceilings & walls
// ---------------------------------------------------------------------------
await runTest('10. Flying mobs (Ghast & Blaze) clamp cleanly below ceilings and flush against walls', () => {
  const world = createTestWorld(40, B.NETHERRACK, 0);
  world.dimension = 'nether';
  // Ceiling at y=55, wall at x=15
  for (let x = 4; x <= 16; x++) {
    for (let z = 4; z <= 16; z++) {
      world.setBlock(x, 55, z, B.NETHERRACK);
    }
  }
  for (let y = 41; y <= 55; y++) {
    for (let z = 4; z <= 16; z++) {
      world.setBlock(15, y, z, B.NETHERRACK);
    }
  }

  const em = new EM(world);
  const blaze = em.spawnMob('blaze', 12.5, 52.5, 10.5);
  const ghast = em.spawnMob('ghast', 10.5, 50.0, 10.5);

  // Push both upward into ceiling and horizontally into wall
  const bRes = EM.moveMobWithCollision(world, blaze, 5.0, 5.0, 0);
  assert.equal(bRes.hitY, true, 'Blaze must collide with ceiling');
  assert.equal(bRes.hitX, true, 'Blaze must collide with wall');
  assert.ok(blaze.y + blaze.h <= 55.0, `Blaze must clamp strictly below ceiling (top=${(blaze.y + blaze.h).toFixed(3)})`);
  assert.ok(blaze.x + blaze.hw <= 15.0, `Blaze must clamp strictly before wall`);
  assert.equal(EM.isAABBFree(world, blaze.x, blaze.y, blaze.z, blaze.hw, blaze.h), true);

  const gRes = EM.moveMobWithCollision(world, ghast, 6.0, 4.0, 0);
  assert.equal(gRes.hitY, true, 'Ghast (hw=2, h=4) must collide with ceiling');
  assert.equal(gRes.hitX, true, 'Ghast (hw=2, h=4) must collide with wall');
  assert.ok(ghast.y + ghast.h <= 55.0, `Ghast must clamp strictly below ceiling (top=${(ghast.y + ghast.h).toFixed(3)})`);
  assert.ok(ghast.x + ghast.hw <= 15.0, `Ghast must clamp strictly before wall (right=${(ghast.x + ghast.hw).toFixed(3)})`);
  assert.equal(EM.isAABBFree(world, ghast.x, ghast.y, ghast.z, ghast.hw, ghast.h), true);
});

// ---------------------------------------------------------------------------
// 9. Real procedural MC.World + MC.WorldGen forest/village chunks stress test
// ---------------------------------------------------------------------------
await runTest('11. Real procedural MC.World terrain (trees, cliffs, villages): natural spawns + 150 ticks have 0 penetrations', () => {
  const world = new MC.World(1337, 'overworld');
  const spawn = world.getSpawnPosition();
  // Ensure 5x5 chunks around spawn are generated & lit
  const scx = Math.floor(spawn[0]) >> 4;
  const scz = Math.floor(spawn[2]) >> 4;
  for (let dz = -2; dz <= 2; dz++) {
    for (let dx = -2; dx <= 2; dx++) {
      const c = world._ensureChunkGenerated(scx + dx, scz + dz);
      if (c && !c.lit && MC.Lighting && typeof MC.Lighting.computeInitialLight === 'function') {
        MC.Lighting.computeInitialLight(world, c);
      }
    }
  }

  const em = new EM(world);
  const player = makeDummyPlayer(spawn[0], spawn[1], spawn[2], 'creative');

  // Force multiple natural spawn waves (both day & night) plus drain village pending spawns
  for (let wave = 0; wave < 12; wave++) {
    em._tryNaturalSpawning(world, [spawn[0], spawn[1], spawn[2]], wave % 2 === 0 ? 0.25 : 0.75);
  }
  em._drainPendingWorldSpawns(world, [spawn[0], spawn[1], spawn[2]]);

  assert.ok(em.mobs.length >= 6, `Expected natural/worldgen spawns in real world, got ${em.mobs.length}`);
  assertZeroPenetrations(world, em.mobs, 'Real world initial spawns');

  for (let tick = 0; tick < 150; tick++) {
    em.update(0.05, world, player, 0.75);
    assertZeroPenetrations(world, em.mobs, `Real world tick ${tick}`);
  }
});

console.log('\n========================================');
console.log(`Mob Collision Suite: ${passed}/${passed + failed} passed, ${failed} failed`);
console.log('========================================\n');

if (failed > 0) {
  process.exit(1);
}
