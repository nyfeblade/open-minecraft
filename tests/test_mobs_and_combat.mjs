#!/usr/bin/env node
/**
 * OpenVoxel — Comprehensive Mobs, AI, Pathfinding, Visuals & Combat Test Suite
 *
 * Verifies MC.CombatAI (src/combat_ai.js) alongside MC.Registry, MC.Models, MC.EntityManager, and MC.CombatPolish:
 *   1. 3D Step-Aware A* Pathfinding (walls, mazes, 1-block steps, fences, cliffs, lava)
 *   2. Obstacle Jump, Water Swimming Buoyancy & Suffocation Safety
 *   3. Hostile Aggro, Line-of-Sight & Corner Memory
 *   4. Creeper Fuse, Swell, Out-of-Range / LOS Cancel & Explosion
 *   5. Skeleton Bow Draw, Ballistic Aim & Safe Combat Strafe
 *   6. Spider Daylight Neutrality, Leap Pounce & Wall Climb + Mantle
 *   7. Enderman Stare Detection (LOS + Pumpkin Immunity) & Safe Dry Teleport
 *   8. Passive Animal Wandering, Fleeing When Hit, Food Tempting & Breeding
 *   9. Mob Visuals, Walk Sync, Independent Head Tracking, Flash, Death Tilt & Hitboxes
 *  10. Player Hit Registration (Reach + Wall Occlusion), Cooldown, Falling Crits, I-Frames & Knockback
 *  11. Shield Blocking Feedback (Frontal vs Rear, Arrow Reflect, Axe 5s Disable, Attacker Knockback)
 *  12. Bow Draw Curve, Realistic Arrow Arc/Drag, Sticking/Unsticking & Player Pickup
 *  13. Accurate Java Mob XP, Loot Tables (Baby=0, Cooked, Looting, Music Disc) & XP Orb Splitting
 *
 * Usage: node tests/test_mobs_and_combat.mjs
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
    'models.js',
    'combat_polish.js',
    'combat_ai.js',
    'entities.js',
  ];

  for (const file of files) {
    const code = fs.readFileSync(path.join(SRC, file), 'utf8');
    vm.runInContext(code, ctx, { filename: `src/${file}` });
  }
  return ctx.MC;
}

const MC = loadModules();
const B = MC.BLOCKS;
const I = MC.ITEMS;
const AI = MC.CombatAI;

function makeRng(seed) {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

function createTestWorld(groundY = 40, groundBlock = B.GRASS) {
  const blocks = new Map();
  const key = (x, y, z) => `${x | 0},${y | 0},${z | 0}`;
  return {
    dimension: 'overworld',
    setBlock(x, y, z, id) {
      blocks.set(key(x, y, z), id | 0);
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
  };
}

let passed = 0;
let failed = 0;

function test(name, fn) {
  const t0 = Date.now();
  try {
    fn();
    passed++;
    console.log(`  [PASS] ${name} (${Date.now() - t0}ms)`);
  } catch (err) {
    failed++;
    console.error(`  [FAIL] ${name}`);
    console.error(`         ${err && err.stack ? err.stack : err}`);
  }
}

console.log('\n=== OpenVoxel Mobs, AI, Pathfinding & Combat Test Suite ===\n');

// ---------------------------------------------------------------------------
// 1. A* Pathfinding: L-walls, staircases, lava/cliffs & 1.5-block fences
// ---------------------------------------------------------------------------
test('1. A* pathfinding routes around multi-block walls, lava & fences and climbs 1-block steps', () => {
  const world = createTestWorld(40);
  // Build wall blocking straight path at x=10, z=7..13, y=41..43, with a 1-block step opening at z=14
  for (let z = 7; z <= 13; z++) {
    for (let y = 41; y <= 43; y++) world.setBlock(10, y, z, B.STONE);
  }
  // Put lava moat at z=6 so mob must route via z=14 (not z=6!)
  for (let x = 9; x <= 11; x++) {
    world.setBlock(x, 40, 6, B.LAVA);
  }
  // Put a 1-block stone step at (10, 41, 14)
  world.setBlock(10, 41, 14, B.STONE);

  const zombie = { type: 'zombie', hw: 0.30, h: 1.95, x: 7.5, y: 41.0, z: 10.5, yaw: 0 };
  const pathNodes = AI.computePath(world, [zombie.x, zombie.y, zombie.z], [13.5, 41.0, 10.5], zombie);
  assert.ok(Array.isArray(pathNodes) && pathNodes.length > 4, 'Must find multi-step path around wall & lava');

  const last = pathNodes[pathNodes.length - 1];
  assert.ok(Math.hypot(last.x - 13.5, last.z - 10.5) <= 1.0, `Path must reach goal (ended at ${last.x}, ${last.z})`);

  // Verify zero nodes intersect wall, lava, or invalid AABB
  for (const node of pathNodes) {
    assert.equal(AI.isAABBFree(world, node.x, node.y, node.z, zombie.hw, zombie.h), true, 'Every path node must be AABB-free');
    assert.equal(AI.hasHazardUnderFootprint(world, node.x, node.y, node.z, zombie.hw, false), false, 'Path must never step onto lava');
  }

  // Verify 1.5-block fence enclosure completely blocks A* traversal
  const wFence = createTestWorld(40);
  for (let i = 6; i <= 10; i++) {
    wFence.setBlock(6, 41, i, B.OAK_FENCE);
    wFence.setBlock(10, 41, i, B.OAK_FENCE);
    wFence.setBlock(i, 41, 6, B.OAK_FENCE);
    wFence.setBlock(i, 41, 10, B.OAK_FENCE);
  }
  const trappedPath = AI.computePath(wFence, [8.5, 41.0, 8.5], [14.5, 41.0, 8.5], zombie);
  if (trappedPath) {
    const end = trappedPath[trappedPath.length - 1];
    assert.ok(end.x < 10.0, 'Fence enclosure must prevent escaping past x=10');
  }

  // Test navigator waypoint advancement & anti-spin deadzone
  const nav = AI.updateMobNavigation(world, zombie, [13.5, 41.0, 10.5], 0.05);
  assert.equal(nav.hasPath, true);
  assert.ok(isFinite(nav.yaw));
});

// ---------------------------------------------------------------------------
// 2. Obstacle jump, water swimming buoyancy & suffocation
// ---------------------------------------------------------------------------
test('2. Obstacle step-up jump respects headroom/fences; water swimming floats smoothly; buried mob suffocates', () => {
  const world = createTestWorld(40);
  world.setBlock(10, 41, 10, B.STONE); // 1-block step
  const mob = { type: 'zombie', x: 9.3, y: 41.0, z: 10.5, hw: 0.30, h: 1.95, vy: 0, vx: 0, vz: 0, alive: true };
  assert.equal(AI.canStepUp1Block(world, mob, 1, 0), true, 'Zombie can step up clear 1-block stone ledge');

  // Add low ceiling blocking headroom
  world.setBlock(9, 43, 10, B.STONE);
  assert.equal(AI.canStepUp1Block(world, mob, 1, 0), false, 'Must refuse step-up when overhead ceiling blocks headroom');

  // Replace with 1.5-block oak fence
  world.setBlock(9, 43, 10, B.AIR);
  world.setBlock(10, 41, 10, B.OAK_FENCE);
  assert.equal(AI.canStepUp1Block(world, mob, 1, 0), false, 'Must refuse step-up over 1.5-block fence');

  // Smooth water swimming buoyancy (3-deep pond)
  const wPool = createTestWorld(40);
  for (let x = 8; x <= 12; x++) {
    for (let z = 8; z <= 12; z++) {
      for (let y = 38; y <= 40; y++) wPool.setBlock(x, y, z, B.WATER);
    }
  }
  const swimmer = { type: 'pig', x: 10.5, y: 38.2, z: 10.5, hw: 0.45, h: 0.90, vx: 1.0, vy: -2.0, vz: 0, alive: true };
  for (let t = 0; t < 40; t++) {
    const sw = AI.computeWaterSwimming(wPool, swimmer, 0.05);
    assert.equal(sw.inWater, true);
    swimmer.y += swimmer.vy * 0.05;
  }
  // Should settle smoothly near surface (40.88 - 0.52 ≈ 40.36) without shooting out of water
  assert.ok(swimmer.y > 39.8 && swimmer.y < 40.75, `Swimmer should float smoothly near surface (y=${swimmer.y.toFixed(2)})`);

  // Suffocation inside solid stone
  const wBury = createTestWorld(40);
  wBury.setBlock(5, 41, 5, B.STONE);
  wBury.setBlock(5, 42, 5, B.STONE);
  const buried = { type: 'zombie', x: 5.5, y: 41.0, z: 5.5, hw: 0.30, h: 1.95, alive: true };
  let suffDmg = 0;
  for (let t = 0; t < 20; t++) {
    AI.updateMobSuffocation(wBury, buried, 0.05, (_, dmg) => { suffDmg += dmg; });
  }
  assert.equal(suffDmg, 2, 'Buried mob should take 1 HP suffocation every 0.5s (2 HP over 1.0s)');
});

// ---------------------------------------------------------------------------
// 3. Hostile Aggro, Line-of-Sight & Corner Memory
// ---------------------------------------------------------------------------
test('3. Hostile aggro respects solid-block Line-of-Sight, glass transparency & 4s corner memory', () => {
  const world = createTestWorld(40);
  // 3-tall solid stone wall at x=10
  for (let z = 6; z <= 14; z++) {
    for (let y = 41; y <= 43; y++) world.setBlock(10, y, z, B.STONE);
  }
  const mob = { type: 'zombie', x: 6.5, y: 41.0, z: 10.5, hw: 0.30, h: 1.95, chaseDist: 18 };
  const playerBehindWall = [14.5, 41.0, 10.5];

  assert.equal(AI.hasLineOfSight(world, 6.5, 42.7, 10.5, 14.5, 42.5, 10.5), false, 'Stone wall must block LOS');
  const blockedAggro = AI.evaluateHostileAggro(world, mob, playerBehindWall, true, 0.05, 1.0);
  assert.equal(blockedAggro.aggro, false, 'Zombie must NOT aggro through solid stone wall from 8 blocks away');

  // Replace eye-level block with Glass -> transparent LOS!
  world.setBlock(10, 42, 10, B.GLASS);
  assert.equal(AI.hasLineOfSight(world, 6.5, 42.7, 10.5, 14.5, 42.5, 10.5), true, 'Glass must allow LOS');
  const seenAggro = AI.evaluateHostileAggro(world, mob, playerBehindWall, true, 0.05, 1.0);
  assert.equal(seenAggro.aggro, true, 'Zombie must aggro when LOS is open');
  assert.equal(seenAggro.hasLOS, true);

  // Re-close wall: mob retains corner memory briefly (< 4s) then loses aggro
  world.setBlock(10, 42, 10, B.STONE);
  const memAggro = AI.evaluateHostileAggro(world, mob, playerBehindWall, true, 1.0, 1.0);
  assert.equal(memAggro.aggro, true, 'Zombie keeps short corner memory after losing LOS');
  assert.equal(memAggro.hasLOS, false);

  const forgotten = AI.evaluateHostileAggro(world, mob, playerBehindWall, true, 4.5, 1.0);
  assert.equal(forgotten.aggro, false, 'Zombie forgets target after memory timer expires');
});

// ---------------------------------------------------------------------------
// 4. Creeper Fuse, Swell, Cancel When Out of Range / Behind Wall & Explosion
// ---------------------------------------------------------------------------
test('4. Creeper ignites <=3m with LOS, smoothly deflates when player retreats >7m or breaks LOS, explodes at 1.5s', () => {
  const world = createTestWorld(40);
  const creeper = { type: 'creeper', x: 10.5, y: 41.0, z: 10.5, hw: 0.30, h: 1.70, chaseDist: 16, speed: 2.45, fusing: false, fuseTimer: 0, fuseDuration: 1.5 };

  // Close player with clear LOS -> ignites
  const r1 = AI.updateCreeperAI(world, creeper, [12.5, 41.0, 10.5], true, 0.05, 1.0);
  assert.equal(r1.fusing, true, 'Creeper ignites within 3 blocks with LOS');
  assert.equal(r1.ignitedNow, true);

  // Swell halfway (0.75s)
  const r2 = AI.updateCreeperAI(world, creeper, [12.5, 41.0, 10.5], true, 0.75, 1.0);
  assert.ok(r2.fuseProgress >= 0.49 && r2.fuseProgress <= 0.52, `Expected ~0.5 fuseProgress, got ${r2.fuseProgress}`);
  assert.equal(r2.exploded, false);

  // Player sprints out of cancel range (>7 blocks) -> fuse cancels & deflates smoothly (does NOT snap to 0!)
  const rCancel = AI.updateCreeperAI(world, creeper, [19.0, 41.0, 10.5], true, 0.05, 1.0);
  assert.equal(rCancel.fusing, false, 'Creeper cancels fuse beyond 7 blocks');
  assert.equal(rCancel.canceledNow, true);
  assert.ok(creeper.fuseTimer > 0.5, 'Fuse must deflate smoothly rather than snapping straight to 0');

  AI.updateCreeperAI(world, creeper, [19.0, 41.0, 10.5], true, 0.40, 1.0);
  assert.ok(creeper.fuseTimer < 0.45 && creeper.fuseTimer > 0.2, 'Fuse timer decrements smoothly while deflating');

  // Re-ignite, then place stone wall between Creeper and Player -> LOS loss cancels fuse!
  creeper.fuseTimer = 0;
  AI.updateCreeperAI(world, creeper, [12.5, 41.0, 10.5], true, 0.05, 1.0);
  assert.equal(creeper.fusing, true);
  world.setBlock(11, 41, 10, B.STONE);
  world.setBlock(11, 42, 10, B.STONE);
  const rWall = AI.updateCreeperAI(world, creeper, [12.5, 41.0, 10.5], true, 0.05, 1.0);
  assert.equal(rWall.fusing, false, 'Solid wall breaking LOS must cancel Creeper fuse');

  // Remove wall & stay close for 1.5s -> explosion!
  world.setBlock(11, 41, 10, B.AIR);
  world.setBlock(11, 42, 10, B.AIR);
  creeper.fuseTimer = 0;
  AI.updateCreeperAI(world, creeper, [12.5, 41.0, 10.5], true, 0.05, 1.0);
  const rBoom = AI.updateCreeperAI(world, creeper, [12.5, 41.0, 10.5], true, 1.55, 1.0);
  assert.equal(rBoom.exploded, true, 'Creeper must explode at full 1.5s fuse');
  assert.equal(rBoom.blastRadius, 3.0);
  creeper.charged = true;
  creeper.fusing = true;
  creeper.fuseTimer = 1.5;
  assert.equal(AI.updateCreeperAI(world, creeper, [12.5, 41.0, 10.5], true, 0.05, 1.0).blastRadius, 6.0, 'Charged creeper has radius 6.0');
});

// ---------------------------------------------------------------------------
// 5. Skeleton Bow Draw, Ballistic Aim & Safe Strafe
// ---------------------------------------------------------------------------
test('5. Skeleton refuses wall-shots, draws bowCharge, solves ballistic arc & strafes safely', () => {
  const world = createTestWorld(40);
  const skel = { type: 'skeleton', x: 10.5, y: 41.0, z: 10.5, hw: 0.30, h: 1.95, chaseDist: 20, speed: 2.55, yaw: 0, shootCooldown: 0, bowCharge: 0, strafeDir: 1 };

  // Clear LOS at 10 blocks -> draws bow & fires ballistic arrow
  let firedShot = null;
  for (let t = 0; t < 25; t++) {
    const res = AI.updateSkeletonAI(world, skel, [20.5, 41.0, 10.5], [0, 0, 0], true, 0.05, 1.0);
    assert.equal(res.aggro, true);
    if (res.shouldFire) {
      firedShot = res.shot;
      break;
    }
  }
  assert.ok(firedShot, 'Skeleton must complete bow draw and fire');
  assert.ok(firedShot.vy > 0, 'Ballistic solver must elevate aim above horizontal to compensate for gravity');

  // Verify ballistic trajectory actually reaches player height (~42.15) at x=20.5
  const flightTime = 10.0 / Math.max(0.01, firedShot.vx);
  const predictedY = firedShot.origin[1] + firedShot.vy * flightTime - 0.5 * AI.ARROW_GRAVITY * flightTime * flightTime;
  assert.ok(Math.abs(predictedY - 42.15) < 0.75, `Ballistic shot should land near target torso (predictedY=${predictedY.toFixed(2)})`);

  // Put wall in front of skeleton -> stops shooting, chases to re-establish LOS
  for (let y = 41; y <= 43; y++) world.setBlock(14, y, 10, B.STONE);
  skel.shootCooldown = 0;
  const blockedRes = AI.updateSkeletonAI(world, skel, [20.5, 41.0, 10.5], [0, 0, 0], true, 0.5, 1.0);
  assert.equal(blockedRes.shouldFire, false, 'Skeleton must NOT shoot through solid stone wall');
  assert.ok(blockedRes.desiredSpeed > 0, 'Skeleton should move to regain LOS');
});

// ---------------------------------------------------------------------------
// 6. Spider Daylight Neutrality, Pounce Leap & Wall Climbing
// ---------------------------------------------------------------------------
test('6. Spider is neutral in daylight until provoked, leaps cleanly in mid-range & climbs walls', () => {
  const world = createTestWorld(40);
  const spider = { type: 'spider', x: 10.5, y: 41.0, z: 10.5, hw: 0.70, h: 0.90, chaseDist: 16, speed: 3.35, yaw: 0, onGround: true, provoked: false };

  const dayNeutral = AI.updateSpiderAI(world, spider, [14.0, 41.0, 10.5], true, 0.05, true, 1.0, false);
  assert.equal(dayNeutral.aggro, false, 'Unprovoked spider is neutral in bright daylight');

  // Provoke or nighttime -> aggro + pounce leap at 3.5 blocks
  const nightLeap = AI.updateSpiderAI(world, spider, [14.0, 41.0, 10.5], true, 0.05, false, 1.0, false);
  assert.equal(nightLeap.aggro, true);
  assert.equal(nightLeap.leaped, true, 'Spider should pounce leap at 3.5-block distance');
  assert.ok(spider.vy > 5.0 && spider.vx > 3.0, 'Leap gives upward and forward lunge velocity');

  // Wall climbing + top-edge mantle push
  spider.onGround = false;
  spider.leapCooldown = 1.0;
  const climbRes = AI.updateSpiderAI(world, spider, [14.0, 44.0, 10.5], true, 0.05, false, 1.0, true);
  assert.equal(climbRes.climbing, true, 'Spider climbs vertical walls when blocked');
  assert.ok(spider.vy >= 4.0, 'Climbing applies steady upward velocity');
});

// ---------------------------------------------------------------------------
// 7. Enderman Stare Detection & Safe Dry Teleport
// ---------------------------------------------------------------------------
test('7. Enderman stare requires LOS + gaze cone + respects pumpkin; teleport avoids water/lava/leaves', () => {
  const world = createTestWorld(40);
  const enderman = { type: 'enderman', x: 10.5, y: 41.0, z: 10.5, hw: 0.30, h: 2.90, alive: true, angry: false };
  const playerPos = [20.5, 41.0, 10.5];
  // Exact gaze vector from player eye (20.5, 42.62, 10.5) to Enderman head (10.5, 43.55, 10.5)
  const gdx = -10.0, gdy = 43.55 - 42.62, gdz = 0;
  const gLen = Math.hypot(gdx, gdy, gdz);
  const lookAtHead = [gdx / gLen, gdy / gLen, gdz / gLen];

  // Pumpkin immunity
  const pumpkinPlayer = { wearingPumpkin: true, dead: false, gameMode: 'survival' };
  assert.equal(AI.checkEndermanStare(world, enderman, pumpkinPlayer, playerPos, lookAtHead, 0.5), false, 'Carved pumpkin prevents Enderman stare aggro');

  // Solid wall blocks stare
  world.setBlock(15, 42, 10, B.STONE);
  world.setBlock(15, 43, 10, B.STONE);
  const normalPlayer = { wearingPumpkin: false, dead: false, gameMode: 'survival' };
  assert.equal(AI.checkEndermanStare(world, enderman, normalPlayer, playerPos, lookAtHead, 0.5), false, 'Solid wall blocks Enderman stare');

  // Clear wall -> triggers anger after brief dwell
  world.setBlock(15, 42, 10, B.AIR);
  world.setBlock(15, 43, 10, B.AIR);
  const triggered = AI.checkEndermanStare(world, enderman, normalPlayer, playerPos, lookAtHead, 0.20);
  assert.equal(triggered, true, 'Direct unobstructed eye contact provokes Enderman');
  assert.equal(enderman.angry, true);

  // Teleport safety: surround half the arena with water & lava; teleport must ONLY pick dry solid ground
  for (let x = 2; x <= 10; x++) {
    for (let z = 2; z <= 18; z++) {
      world.setBlock(x, 40, z, x < 6 ? B.LAVA : B.WATER);
    }
  }
  const rng = makeRng(9911);
  for (let i = 0; i < 10; i++) {
    const tp = AI.findEndermanTeleportPos(world, enderman, 10.5, 10.5, 4, 10, rng);
    assert.ok(tp, 'Enderman should find dry safe teleport destination');
    assert.equal(AI.isAABBFree(world, tp.x, tp.y, tp.z, enderman.hw, enderman.h), true);
    assert.equal(AI.hasHazardInAABB(world, tp.x, tp.y, tp.z, enderman.hw, enderman.h, true), false, 'Enderman must NEVER teleport into water/lava');
    assert.equal(AI.hasHazardUnderFootprint(world, tp.x, tp.y, tp.z, enderman.hw, true), false);
  }
});

// ---------------------------------------------------------------------------
// 8. Passive Animals: Food Tempting, Fleeing When Hit & Breeding
// ---------------------------------------------------------------------------
test('8. Passive animals follow held favorite food (with LOS), flee away when hit, and prioritize breeding', () => {
  const world = createTestWorld(40);
  const cow = { type: 'cow', passive: true, x: 10.5, y: 41.0, z: 10.5, hw: 0.45, h: 1.40, speed: 1.9, fleeSpeed: 3.7, yaw: 0, alive: true, loveTimer: 0, panicTimer: 0 };

  const playerWithWheat = { x: 16.5, y: 41.0, z: 10.5, dead: false, heldItemId: I.WHEAT_ITEM };
  const playerWithSword = { x: 16.5, y: 41.0, z: 10.5, dead: false, heldItemId: I.DIAMOND_SWORD };

  assert.equal(AI.isPlayerTemptingMob(world, cow, playerWithSword), false, 'Sword does not tempt cow');
  assert.equal(AI.isPlayerTemptingMob(world, cow, playerWithWheat), true, 'Wheat tempts cow within 10 blocks');

  const temptRes = AI.updatePassiveAnimalAI(world, cow, playerWithWheat, null, 0.05);
  assert.equal(temptRes.mode, 'tempt');
  assert.ok(temptRes.desiredSpeed > 0 && temptRes.goalPos, 'Tempted cow walks toward player');

  // Stop approaching cleanly within 2.3 blocks so cow doesn't shove player
  const closeWheat = { x: 12.0, y: 41.0, z: 10.5, dead: false, heldItemId: I.WHEAT_ITEM };
  const closeRes = AI.updatePassiveAnimalAI(world, cow, closeWheat, null, 0.05);
  assert.equal(closeRes.mode, 'tempt');
  assert.equal(closeRes.desiredSpeed, 0, 'Tempted animal stops cleanly at 2.3m instead of shoving player');

  // Fleeing away from attacker when hit
  cow.panicTimer = 4.0;
  cow.panicOrigin = [12.5, 41.0, 10.5]; // hit from +X -> should flee toward -X (yaw ≈ -PI/2)
  cow.panicTurnTimer = 0;
  const fleeRes = AI.updatePassiveAnimalAI(world, cow, playerWithWheat, null, 0.05);
  assert.equal(fleeRes.mode, 'flee');
  assert.equal(fleeRes.desiredSpeed, cow.fleeSpeed);
  assert.ok(Math.sin(fleeRes.targetYaw) < -0.5, 'Panicked animal flees AWAY from attacker');

  // Breeding takes highest priority when both are in love mode
  cow.loveTimer = 15.0;
  const mate = { type: 'cow', passive: true, x: 12.0, y: 41.0, z: 10.5, alive: true, loveTimer: 15.0 };
  const breedRes = AI.updatePassiveAnimalAI(world, cow, playerWithWheat, mate, 0.05);
  assert.equal(breedRes.mode, 'breed');
  assert.equal(breedRes.canBreedNow, true);
});

// ---------------------------------------------------------------------------
// 9. Mob Visuals, Walk Sync, Head Tracking, Damage Flash, Death Tilt & Hitboxes
// ---------------------------------------------------------------------------
test('9. Walk swing syncs to true ground displacement, head tracks independently, death poof fires once at end, hitboxes align', () => {
  const mob = {
    type: 'zombie', x: 10.0, y: 41.0, z: 10.0, vx: 3.0, vy: 0, vz: 0,
    speed: 2.65, onGround: true, alive: true, dying: false,
    yaw: 0, bodyYaw: 0, headYaw: 0, headPitch: 0, walkPhase: 0, walkAmp: 0
  };

  // Case A: Mob pushes against wall (vx=3.0, but actual displacement is 0!) -> walkAmp stays 0!
  AI.updateMobAnimation(mob, 0.05, [10.0, 41.0, 10.0], null);
  assert.equal(mob.walkAmp, 0, 'Legs must NOT kick in place when blocked against a wall');
  assert.equal(mob.walkPhase, 0);

  // Case B: Mob actually moves 0.13m across ground -> walkPhase advances proportionally & walkAmp rises
  mob.x = 10.13;
  AI.updateMobAnimation(mob, 0.05, [10.0, 41.0, 10.0], [14.0, 43.2, 10.0]);
  assert.ok(mob.walkPhase > 0.25, 'walkPhase advances synced to true displacement');
  assert.ok(mob.walkAmp > 0.3, 'walkAmp ramps up smoothly when walking');

  // Independent head tracking toward lookTarget (east & slightly up)
  for (let t = 0; t < 15; t++) {
    AI.updateMobAnimation(mob, 0.05, [mob.x, mob.y, mob.z], [14.0, 43.8, 10.0]);
  }
  assert.ok(mob.headYaw > 0.8, `headYaw should turn toward target (headYaw=${mob.headYaw.toFixed(2)})`);
  assert.ok(mob.headPitch > 0.15, `headPitch should tilt up toward elevated target (headPitch=${mob.headPitch.toFixed(2)})`);
  // Verify bodyYaw clamps within +/-75 deg of headYaw
  const headBodyDelta = Math.abs(mob.headYaw - mob.bodyYaw);
  assert.ok(headBodyDelta <= 1.32, `bodyYaw must follow within 75 deg of headYaw (delta=${headBodyDelta.toFixed(2)})`);

  // Verify MC.Models.buildMobParts consumes bodyYaw, headYaw, headPitch, deathProgress cleanly
  const parts = MC.Models.buildMobParts(mob, 1.0, 240);
  assert.ok(Array.isArray(parts) && parts.length > 0, 'MC.Models builds valid mob parts with updated kinematics');

  // Death tip-over & single smoke poof at end of fall
  mob.alive = false;
  mob.dying = true;
  mob.deathTimer = 0;
  mob.deathDuration = 1.0;
  mob._deathPoofEmitted = false;
  let poofCount = 0;
  for (let t = 0; t < 25; t++) {
    const r = AI.updateMobAnimation(mob, 0.05, [mob.x, mob.y, mob.z], null);
    if (r.shouldEmitDeathPoof) poofCount++;
    if (t === 9) {
      assert.ok(mob.deathProgress > 0.5 && mob.deathProgress < 0.9, 'Mid-death uses smooth ease-out curve');
      assert.equal(poofCount, 0, 'Smoke poof must NOT fire prematurely mid-fall');
    }
  }
  assert.equal(poofCount, 1, 'Death smoke poof must trigger exactly once when fall finishes');
  assert.equal(mob.deathProgress, 1.0);

  // Verify canonical hitboxes match Java & rendered model heights
  assert.equal(AI.getMobHitbox('zombie').h, 1.95);
  assert.equal(AI.getMobHitbox('skeleton').h, 1.95);
  assert.equal(AI.getMobHitbox('enderman').h, 2.90);
  assert.equal(AI.getMobHitbox('spider').hw, 0.70);
  assert.equal(AI.getMobHitbox('creeper').h, 1.70);
  assert.ok(AI.getMobHitbox({ type: 'pig', isBaby: true }).h < AI.getMobHitbox('pig').h, 'Baby hitbox scales down cleanly');
});

// ---------------------------------------------------------------------------
// 10. Hit Registration, Cooldown, Falling Crits, I-Frames & Knockback
// ---------------------------------------------------------------------------
test('10. Raycast hit reg respects reach & wall occlusion; i-frames prevent 1-frame melt; crits & knockback work accurately', () => {
  const world = createTestWorld(40);
  const zombie = { type: 'zombie', x: 10.5, y: 41.0, z: 10.5, hw: 0.30, h: 1.95, hp: 20, maxHp: 20, vx: 0, vy: 0, vz: 0, alive: true, hurtCooldown: 0 };

  // Within survival reach (3.0m) -> crisp hit + headshot check
  const hit = AI.raycastMobAccurate(world, [zombie], [8.0, 42.65, 10.5], [1, 0, 0], AI.SURVIVAL_REACH);
  assert.ok(hit && hit.mob === zombie, 'Clear raycast within 3.0m hits zombie');
  assert.equal(hit.isHeadshot, true, 'Ray at y=42.65 hits zombie head region');

  // Out of survival reach (4.2m) -> miss
  const farMiss = AI.raycastMobAccurate(world, [zombie], [6.0, 42.0, 10.5], [1, 0, 0], AI.SURVIVAL_REACH);
  assert.equal(farMiss, null, 'Must not hit mob outside 3.0m survival reach');

  // Solid wall between player and zombie -> strictly occluded!
  world.setBlock(9, 41, 10, B.STONE);
  world.setBlock(9, 42, 10, B.STONE);
  const wallMiss = AI.raycastMobAccurate(world, [zombie], [8.0, 42.0, 10.5], [1, 0, 0], AI.SURVIVAL_REACH);
  assert.equal(wallMiss, null, 'Solid stone block must occlude melee hit raycast');

  // Falling Critical Hit (1.5x damage + crit particles + knockback arc)
  const fallingPlayer = { x: 8.0, y: 41.8, z: 10.5, yaw: Math.PI * 0.5, onGround: false, vy: -2.2, sprinting: false };
  const critHit = AI.resolvePlayerMeleeAttack({
    player: fallingPlayer,
    target: zombie,
    baseDamage: 7,
    charge: 1.0,
    forward: [1, 0, 0],
    knockbackLevel: 2
  });
  assert.equal(critHit.hit, true);
  assert.equal(critHit.isCrit, true);
  assert.equal(critHit.damage, 10.5, '7 * 1.5 = 10.5 crit damage');
  assert.equal(critHit.shouldEmitCritParticles, true);
  assert.equal(zombie.hp, 9.5);
  assert.equal(zombie.hurtCooldown, AI.MOB_INVULN_SEC, 'Hit sets full 0.50s i-frame window');
  assert.ok(zombie.vx > 8.0 && zombie.vy >= 4.0, 'Knockback II preserves boosted horizontal velocity & upward arc');

  // Immediate follow-up spam in same frame (equal or weaker damage) -> BLOCKED by i-frames, NO cooldown waste, NO phantom crit!
  const spamHit = AI.resolvePlayerMeleeAttack({
    player: fallingPlayer,
    target: zombie,
    baseDamage: 7,
    charge: 0.5,
    forward: [1, 0, 0]
  });
  assert.equal(spamHit.hit, false, 'Spam click during 0.50s i-frames must NOT deal damage');
  assert.equal(spamHit.reason, 'invulnerable');
  assert.equal(spamHit.shouldResetCooldown, false, 'Rejected i-frame hit must not waste attack cooldown');
  assert.equal(spamHit.shouldEmitCritParticles, false, 'Rejected i-frame hit must not spawn phantom crit particles');
  assert.equal(zombie.hp, 9.5);

  // Stronger hit during i-frames (Java damage override) -> deals ONLY the difference (14 - 10.5 = 3.5) with no double knockback
  const prevVx = zombie.vx;
  const overrideHit = AI.applyMobDamageWithIFrames(zombie, 14.0, [1, 0.4, 0]);
  assert.equal(overrideHit.applied, true);
  assert.equal(overrideHit.isOverride, true);
  assert.equal(overrideHit.damageDealt, 3.5);
  assert.equal(overrideHit.knockbackApplied, false, 'I-frame damage override must not apply double knockback');
  assert.equal(zombie.vx, prevVx);
  assert.equal(zombie.hp, 6.0);
});

// ---------------------------------------------------------------------------
// 11. Shield Blocking Feedback & Player I-Frames
// ---------------------------------------------------------------------------
test('11. Shield blocks frontal hits/arrows, lets rear hits through, disables 5s on axe, enforces player i-frames', () => {
  const player = { x: 10, y: 41, z: 10, yaw: 0, isBlocking: true, invulnTimer: 0, shieldDisabledTimer: 0, dead: false, gameMode: 'survival' };
  // Player yaw=0 faces -Z. Attacker at z=8 is directly in front!
  const frontBlock = AI.resolvePlayerIncomingDamage({
    player,
    damage: 6,
    source: 'zombie',
    attackerPos: [10, 41, 8]
  });
  assert.equal(frontBlock.blocked, true);
  assert.equal(frontBlock.damageTaken, 0);
  assert.equal(frontBlock.durabilityCost, 7, '6 damage -> floor(6)+1 = 7 shield durability');
  assert.ok(frontBlock.attackerKnockback && frontBlock.attackerKnockback[2] < -2.0, 'Blocking melee pushes attacker back');
  assert.equal(frontBlock.feedback.sound, 'shield_block');

  // Rear attack (z=12 is behind player facing -Z) -> NOT blocked!
  player.invulnTimer = 0;
  const rearHit = AI.resolvePlayerIncomingDamage({
    player,
    damage: 5,
    source: 'zombie',
    attackerPos: [10, 41, 12]
  });
  assert.equal(rearHit.blocked, false, 'Shield must NOT block attacks from directly behind');
  assert.equal(rearHit.damageTaken, 5);
  assert.equal(player.invulnTimer, AI.PLAYER_INVULN_SEC, 'Unblocked hit grants 0.50s player i-frames');

  // Immediate second hit in same frame -> rejected by player i-frames!
  const instaMeltAttempt = AI.resolvePlayerIncomingDamage({
    player,
    damage: 5,
    source: 'zombie',
    attackerPos: [10, 41, 12]
  });
  assert.equal(instaMeltAttempt.applied, false, 'Player i-frames prevent 1-frame insta-melting');
  assert.equal(instaMeltAttempt.reason, 'invulnerable');

  // Frontal Axe hit -> blocked, but disables shield for 5.0 seconds!
  player.invulnTimer = 0;
  player.isBlocking = true;
  const axeBlock = AI.resolvePlayerIncomingDamage({
    player,
    damage: 9,
    source: 'axe',
    isAxe: true,
    attackerPos: [10, 41, 8]
  });
  assert.equal(axeBlock.blocked, true);
  assert.equal(axeBlock.shieldDisabled, true);
  assert.equal(player.shieldDisabledTimer, 5.0);
  assert.equal(player.isBlocking, false);
});

// ---------------------------------------------------------------------------
// 12. Bow Draw Curve, Realistic Arrow Arc/Sticking/Unsticking & Pickup
// ---------------------------------------------------------------------------
test('12. Bow draw curve, realistic arrow arc/drag, block sticking, unstick-on-break & player pickup', () => {
  const shortShot = AI.computeBowShot(0.25, 0, false);
  const fullShot = AI.computeBowShot(1.0, 0, false);
  const powerShot = AI.computeBowShot(1.0, 5, true);

  assert.equal(shortShot.fired, true);
  assert.equal(shortShot.isCrit, false);
  assert.equal(fullShot.isCrit, true, '1.0s full draw fires critical arrow');
  assert.ok(fullShot.speed > 50 && fullShot.damage > shortShot.damage * 2, 'Full draw has high speed & crit bonus');
  assert.equal(fullShot.pickupable, true);
  assert.equal(powerShot.pickupable, false, 'Infinity arrows are not pickupable');
  assert.ok(powerShot.damage > fullShot.damage * 2, 'Power V scales arrow damage');

  // Simulate arrow flying in arc, hitting stone wall, sticking, unsticking when block broken, and pickup!
  const world = createTestWorld(40);
  world.setBlock(15, 42, 10, B.STONE);
  const arrow = { x: 10.5, y: 42.5, z: 10.5, vx: 30, vy: 1.5, vz: 0, owner: 'player', fromPlayer: true, pickupable: true, damage: 9, alive: true, age: 0 };

  let stuckAt = null;
  for (let t = 0; t < 20; t++) {
    const step = AI.stepArrowPhysics(arrow, 0.025, world, [], null, {
      onStick(_, blk) { stuckAt = blk; }
    });
    if (step.stuck) break;
  }
  assert.equal(arrow.stuck, true, 'Arrow must stick into stone wall cleanly');
  assert.deepEqual(Array.from(stuckAt), [15, 42, 10]);
  assert.ok(arrow.shakeTimer > 0, 'Stuck arrow vibrates on impact');

  // Break supporting block -> arrow unsticks and falls to floor!
  world.setBlock(15, 42, 10, B.AIR);
  AI.stepArrowPhysics(arrow, 0.05, world, [], null);
  assert.equal(arrow.stuck, false, 'Arrow must unstick when its supporting block is broken');
  for (let t = 0; t < 30; t++) {
    AI.stepArrowPhysics(arrow, 0.05, world, [], null);
    if (arrow.stuck) break;
  }
  assert.equal(arrow.stuck, true, 'Fallen arrow re-sticks into floor');

  // Player walks near own arrow -> picks it up into inventory!
  arrow.age = 0.5;
  let pickedCount = 0;
  const mockPlayer = {
    x: arrow.x, y: arrow.y - 0.5, z: arrow.z, dead: false, gameMode: 'survival',
    inventory: { addItem(id, c) { if (id === I.ARROW) pickedCount += c; return 0; } }
  };
  const pickRes = AI.stepArrowPhysics(arrow, 0.05, world, [], mockPlayer);
  assert.equal(pickRes.pickedUp, true, 'Player picks up own stuck arrow');
  assert.equal(pickedCount, 1);

  // Skeleton arrow must NOT be pickupable
  const skArrow = { x: 10.5, y: 41.1, z: 10.5, vx: 0, vy: 0, vz: 0, owner: 'skeleton', fromPlayer: false, stuck: true, alive: true, age: 1.0 };
  const skPick = AI.stepArrowPhysics(skArrow, 0.05, world, [], { x: 10.5, y: 41.0, z: 10.5, dead: false, gameMode: 'survival', inventory: { addItem() { pickedCount++; return 0; } } });
  assert.notEqual(skPick.pickedUp, true, 'Skeleton arrows must NEVER be pickupable');
});

// ---------------------------------------------------------------------------
// 13. Accurate Mob XP & Loot Tables + XP Orb Splitting
// ---------------------------------------------------------------------------
test('13. Accurate Java mob XP & loot drops (baby=0, cooked meat, Looting, Skeleton BONE=155, Music Disc, XP split)', () => {
  const rng = makeRng(12345);

  // Baby passive drops 0 XP and 0 loot
  const babyPig = { type: 'pig', passive: true, isBaby: true, fireTimer: 0 };
  assert.equal(AI.computeMobXP(babyPig, { rng }), 0);
  assert.equal(AI.computeMobLoot(babyPig, { rng }).length, 0);

  // Adult burning cow drops cooked beef (steak)
  const burningCow = { type: 'cow', passive: true, isBaby: false, fireTimer: 2.0 };
  const cowDrops = AI.computeMobLoot(burningCow, { rng });
  assert.ok(cowDrops.some(d => d.id === I.COOKED_BEEF), 'Burning cow drops Cooked Beef (Steak)');
  const cowXp = AI.computeMobXP(burningCow, { rng });
  assert.ok(cowXp >= 1 && cowXp <= 3, `Cow XP should be 1..3 (got ${cowXp})`);

  // Skeleton drops BONE (155, matching MC.ITEMS.BONE) & ARROW (137), 5 XP
  assert.equal(AI.computeMobXP({ type: 'skeleton' }), 5);
  let sawBone = false;
  for (let i = 0; i < 10; i++) {
    const skDrops = AI.computeMobLoot({ type: 'skeleton' }, { rng, lootingLevel: 2 });
    if (skDrops.some(d => d.id === I.BONE && d.id === 155)) sawBone = true;
  }
  assert.equal(sawBone, true, 'Skeleton drops MC.ITEMS.BONE (id 155)');

  // Skeleton killing Creeper drops a Music Disc!
  const discDrops = AI.computeMobLoot({ type: 'creeper' }, { rng, killerType: 'skeleton' });
  assert.ok(discDrops.some(d => d.id >= 342 && d.id <= 347), 'Skeleton-killed Creeper drops a Music Disc');

  // Baby zombie gives 12 XP; Blaze 10 XP; Slime XP scales with size
  assert.equal(AI.computeMobXP({ type: 'baby_zombie' }), 12);
  assert.equal(AI.computeMobXP({ type: 'blaze' }), 10);
  assert.equal(AI.computeMobXP({ type: 'slime', size: 3 }), 4);
  assert.equal(AI.computeMobXP({ type: 'slime', size: 1 }), 1);

  // XP orb splitting sums exactly to total
  const orbs = AI.splitXpOrbs(500);
  assert.ok(orbs.length > 1, 'Large XP splits into multiple authentic orbs');
  assert.equal(orbs.reduce((a, b) => a + b, 0), 500);
});

// ---------------------------------------------------------------------------
// 14. End-to-End Arrow vs Mob Hit, Enderman Arrow Dodge & Shield Reflection
// ---------------------------------------------------------------------------
test('14. Arrow hits zombie with i-frames, Enderman dodges arrow, and player shield reflects hostile arrow', () => {
  const world = createTestWorld(40);
  const zombie = { type: 'zombie', x: 14.0, y: 41.0, z: 10.5, hw: 0.30, h: 1.95, hp: 20, maxHp: 20, vx: 0, vy: 0, vz: 0, alive: true, hurtCooldown: 0 };
  const pArrow = { x: 10.5, y: 42.0, z: 10.5, vx: 36, vy: 0.8, vz: 0, owner: 'player', fromPlayer: true, damage: 9, alive: true, age: 0 };

  let hitMobRes = null;
  for (let t = 0; t < 15; t++) {
    const r = AI.stepArrowPhysics(pArrow, 0.02, world, [zombie], null, {
      onHitMob(_, m, hr) { hitMobRes = { m, hr }; }
    });
    if (r.hitMob) break;
  }
  assert.ok(hitMobRes && hitMobRes.m === zombie, 'Player arrow must hit zombie cleanly');
  assert.equal(zombie.hp, 11);
  assert.equal(zombie.hurtCooldown, AI.MOB_INVULN_SEC);

  // Enderman arrow dodge hook
  const enderman = { type: 'enderman', x: 13.0, y: 41.0, z: 10.5, hw: 0.30, h: 2.90, hp: 40, alive: true };
  const eArrow = { x: 11.5, y: 42.2, z: 10.5, vx: 32, vy: 0, vz: 0, owner: 'player', fromPlayer: true, damage: 9, alive: true, age: 0 };
  let dodged = false;
  for (let t = 0; t < 10; t++) {
    AI.stepArrowPhysics(eArrow, 0.02, world, [enderman], null, {
      onEndermanDodge(em) { dodged = true; em.x = 25; return true; }
    });
  }
  assert.equal(dodged, true, 'Enderman dodge callback prevents arrow damage');
  assert.equal(enderman.hp, 40);

  // Skeleton arrow reflected off player shield
  const blockingPlayer = { x: 14.0, y: 41.0, z: 10.5, yaw: -Math.PI * 0.5, isBlocking: true, invulnTimer: 0, dead: false, gameMode: 'survival' }; // faces -X toward incoming arrow
  const skArrow = { x: 12.2, y: 42.0, z: 10.5, vx: 28, vy: 0.4, vz: 0, owner: 'skeleton', fromPlayer: false, damage: 4, alive: true, age: 0 };
  let reflected = false;
  for (let t = 0; t < 10; t++) {
    const r = AI.stepArrowPhysics(skArrow, 0.02, world, [], blockingPlayer);
    if (r.reflected) { reflected = true; break; }
  }
  assert.equal(reflected, true, 'Frontal shield must reflect incoming skeleton arrow');
  assert.ok(skArrow.vx < 0 && skArrow.owner === 'player', 'Reflected arrow reverses direction and becomes player-owned');
});

// ---------------------------------------------------------------------------
// 15. Build Hygiene & Multi-Tick Numerical Stability
// ---------------------------------------------------------------------------
test('15. src/combat_ai.js passes build hygiene (no external URLs or </script>) & zero-NaN stability', () => {
  const src = fs.readFileSync(path.join(SRC, 'combat_ai.js'), 'utf8');
  assert.equal(/https?:\/\//i.test(src), false, 'No external URLs in src/combat_ai.js');
  assert.equal(/<\/script>/i.test(src), false, 'No </script> tag in src/combat_ai.js');

  const world = createTestWorld(40);
  const mobs = [
    { type: 'zombie', x: 5.5, y: 41, z: 5.5, hw: 0.30, h: 1.95, speed: 2.65, vx: 0, vy: 0, vz: 0, yaw: 0, hp: 20, maxHp: 20, alive: true, onGround: true, chaseDist: 18 },
    { type: 'creeper', x: 8.5, y: 41, z: 8.5, hw: 0.30, h: 1.70, speed: 2.45, vx: 0, vy: 0, vz: 0, yaw: 0, hp: 20, maxHp: 20, alive: true, onGround: true, chaseDist: 16, fuseDuration: 1.5 },
    { type: 'skeleton', x: 12.5, y: 41, z: 5.5, hw: 0.30, h: 1.95, speed: 2.55, vx: 0, vy: 0, vz: 0, yaw: 0, hp: 20, maxHp: 20, alive: true, onGround: true, chaseDist: 20 },
    { type: 'cow', passive: true, x: 10.5, y: 41, z: 12.5, hw: 0.45, h: 1.40, speed: 1.9, fleeSpeed: 3.7, vx: 0, vy: 0, vz: 0, yaw: 0, hp: 10, maxHp: 10, alive: true, onGround: true }
  ];
  const player = { x: 10.5, y: 41, z: 10.5, yaw: 0, dead: false, gameMode: 'survival', heldItemId: I.WHEAT_ITEM };

  for (let tick = 0; tick < 100; tick++) {
    for (const m of mobs) {
      const prev = [m.x, m.y, m.z];
      if (m.type === 'creeper') AI.updateCreeperAI(world, m, [player.x, player.y, player.z], true, 0.05, 1.0);
      else if (m.type === 'skeleton') AI.updateSkeletonAI(world, m, [player.x, player.y, player.z], [0, 0, 0], true, 0.05, 1.0);
      else if (m.passive) AI.updatePassiveAnimalAI(world, m, player, null, 0.05);
      else AI.updateMobNavigation(world, m, [player.x, player.y, player.z], 0.05);
      AI.updateMobAnimation(m, 0.05, prev, [player.x, player.y + 1.5, player.z]);
      assert.ok(isFinite(m.x) && isFinite(m.y) && isFinite(m.z) && isFinite(m.headYaw) && isFinite(m.bodyYaw) && isFinite(m.walkPhase), `No NaN in ${m.type} state on tick ${tick}`);
    }
  }
});

console.log('\n========================================');
console.log(`Mobs & Combat Suite: ${passed}/${passed + failed} passed, ${failed} failed`);
console.log('========================================\n');

if (failed > 0) {
  process.exit(1);
}
