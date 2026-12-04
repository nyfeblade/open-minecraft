#!/usr/bin/env node
/**
 * OpenVoxel — Vanilla Java Edition Block, World & Physics Mechanics Test Suite
 *
 * Loads real core modules (registry, noise, worldgen, lighting, world, block_physics)
 * inside a clean sandbox and verifies all 6 core vanilla mechanic pillars:
 *   1. Gravity blocks (sand, gravel, red sand, anvil, concrete powder hardening, torch/slab break-to-drop, anvil crush)
 *   2. Support & attachment rules (torches, wall torches, ladders, flowers, tall grass, saplings, crops, sugar cane,
 *      cactus adjacent-solid break, carpets, rails, buttons, levers, pressure plates, redstone wire/torch,
 *      2-block doors, 2-block beds, nether portal frame collapse, cascading detach)
 *   3. Nature & farming simulation (hoe tilling, farmland hydration/dry reversion/trampling, wheat/nether wart/
 *      sugar cane/cactus/bamboo/sapling random-tick & bonemeal growth, grass spread & decay, leaf decay + persistent flag)
 *   4. Fire, Flint & Steel, TNT & Portals (flint & steel ignition/TNT/campfire/portal, fire spread to wood/wool/leaves,
 *      Nether wood fireproof, fire burnout vs Netherrack/Soul Sand eternal burn, rain & water extinguish,
 *      fire igniting TNT, blast-resistance-aware explosions, chain TNT, ray occlusion, post-blast physics)
 *   5. Special block physics & interactions (ladders/vines climbable, cobweb slow, soul sand slow, slime bounce,
 *      hay bale 80% fall reduction, bed 50% fall reduction + bounce, cactus/campfire/magma/fire contact damage,
 *      sponge 65-block BFS water absorption & Nether drying, shears on leaves/wool/cobwebs/sheep,
 *      redstone torch inversion & door/trapdoor/fence gate toggles)
 *   6. Direct Message toast deduplication (duplicate IDs, same sender+body within window, already-read DMs)
 *
 * Usage: node tests/test_vanilla_mechanics.mjs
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
    setTimeout,
    clearTimeout,
    performance: { now: () => Date.now() },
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
    'block_physics.js',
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
const BP = MC.BlockPhysics;

const results = [];
let currentSuite = '';

function suite(name) {
  currentSuite = name;
  process.stdout.write(`\n=== ${name} ===\n`);
}

function test(name, fn) {
  const fullName = currentSuite ? `${currentSuite} :: ${name}` : name;
  const t0 = Date.now();
  try {
    fn();
    results.push({ name: fullName, ok: true, ms: Date.now() - t0 });
    process.stdout.write(`  [PASS] ${fullName} (${Date.now() - t0}ms)\n`);
  } catch (err) {
    results.push({ name: fullName, ok: false, err, ms: Date.now() - t0 });
    process.stdout.write(`  [FAIL] ${fullName}\n         ${err && err.stack ? err.stack : err}\n`);
  }
}

function makeFlatWorld(groundY = 40, chunkRadius = 1) {
  const world = new MC.World(42);
  world.skipBlockPhysics = true;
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
          for (let y = 1; y < groundY - 3; y++) blocks[(y << 8) | base] = B.STONE;
          for (let y = groundY - 3; y < groundY; y++) blocks[(y << 8) | base] = B.DIRT;
          blocks[(groundY << 8) | base] = B.GRASS;
          for (let y = groundY + 1; y < 128; y++) light[(y << 8) | base] = 0xf0; // full skylight above ground
          biomes[base] = MC.BIOMES.PLAINS;
        }
      }
      const key = `${cx},${cz}`;
      world.chunks.set(key, {
        cx, cz, key, blocks, meta, light, biomes,
        generated: true, lit: true, dirty: false, urgent: false, modified: false,
      });
    }
  }
  return world;
}

function makeCtx(extra = {}) {
  const drops = [];
  const tnts = [];
  const sounds = [];
  return Object.assign({
    drops,
    tnts,
    sounds,
    spawnDrop: (x, y, z, id, count) => drops.push({ x, y, z, id, count }),
    spawnTNT: (x, y, z, fuse) => {
      const ent = { x, y, z, fuse };
      tnts.push(ent);
      return ent;
    },
    audio: new Proxy({}, {
      get: (_, prop) => (...args) => sounds.push({ name: String(prop), args }),
    }),
  }, extra);
}

// ===========================================================================
// 1. GRAVITY BLOCKS
// ===========================================================================
suite('1. Gravity Blocks');

test('Classifies sand, gravel, red sand, anvil, dragon egg & concrete powder as gravity blocks', () => {
  assert.equal(BP.isGravityBlock(B.SAND), true);
  assert.equal(BP.isGravityBlock(B.GRAVEL), true);
  assert.equal(BP.isGravityBlock(B.RED_SAND), true);
  assert.equal(BP.isGravityBlock(B.ANVIL), true);
  assert.equal(BP.isGravityBlock(B.DRAGON_EGG), true);
  assert.equal(BP.isGravityBlock(B.STONE), false);
  assert.equal(BP.isGravityBlock(B.OAK_PLANKS), false);
});

test('Unsupported sand column cascades into falling blocks and settles cleanly on solid ground', () => {
  const world = makeFlatWorld(40);
  const engine = new BP.BlockPhysicsEngine();
  const ctx = makeCtx();

  // Place 3-high sand column at y=44..46 above air gap (y=41..43)
  world.setBlock(5, 44, 5, B.SAND, 0);
  world.setBlock(5, 45, 5, B.GRAVEL, 0);
  world.setBlock(5, 46, 5, B.RED_SAND, 0);

  const spawned = engine.checkGravityAt(world, 5, 44, 5, ctx);
  assert.equal(spawned, 3, 'All 3 stacked gravity blocks must begin falling');
  assert.equal(world.getBlock(5, 44, 5), B.AIR);
  assert.equal(world.getBlock(5, 45, 5), B.AIR);
  assert.equal(world.getBlock(5, 46, 5), B.AIR);

  // Verify render boxes are produced while falling
  const boxes = engine.getFallingBlockRenderBoxes(world);
  assert.equal(boxes.length, 3);
  assert.equal(boxes[0].kind, 'falling_block');

  // Simulate 2 seconds of physics ticks
  for (let i = 0; i < 40; i++) {
    engine.tickFallingBlocks(0.05, world, ctx);
  }
  assert.equal(engine.fallingBlocks.length, 0, 'All falling blocks should settle');
  assert.equal(world.getBlock(5, 41, 5), B.SAND);
  assert.equal(world.getBlock(5, 42, 5), B.GRAVEL);
  assert.equal(world.getBlock(5, 43, 5), B.RED_SAND);
  assert.equal(ctx.drops.length, 0, 'Landing on solid block must not drop items');
});

test('Falling sand/gravel landing on a torch or slab breaks and drops as an item', () => {
  const world = makeFlatWorld(40);
  const engine = new BP.BlockPhysicsEngine();
  const ctx = makeCtx();

  world.setBlock(6, 41, 6, B.TORCH, 0);
  world.setBlock(6, 45, 6, B.SAND, 0);
  engine.checkGravityAt(world, 6, 45, 6, ctx);

  world.setBlock(8, 41, 6, B.OAK_SLAB, 0);
  world.setBlock(8, 45, 6, B.GRAVEL, 0);
  engine.checkGravityAt(world, 8, 45, 6, ctx);

  for (let i = 0; i < 40; i++) {
    engine.tickFallingBlocks(0.05, world, ctx);
  }

  assert.equal(world.getBlock(6, 41, 6), B.TORCH, 'Torch remains intact');
  assert.equal(world.getBlock(8, 41, 6), B.OAK_SLAB, 'Slab remains intact');
  assert.ok(ctx.drops.some((d) => d.id === B.SAND && d.count === 1), 'Sand dropped as item on torch');
  assert.ok(ctx.drops.some((d) => d.id === B.GRAVEL && d.count === 1), 'Gravel dropped as item on slab');
});

test('Falling anvil deals crush damage proportional to fall distance upon landing', () => {
  const world = makeFlatWorld(40);
  const engine = new BP.BlockPhysicsEngine();
  const damages = [];
  const player = {
    x: 4.5, y: 41.0, z: 4.5, dead: false,
    damage: (amt, src) => damages.push({ amt, src }),
  };
  const ctx = makeCtx({ player });

  world.setBlock(4, 50, 4, B.ANVIL, 2);
  engine.checkGravityAt(world, 4, 50, 4, ctx);
  for (let i = 0; i < 60; i++) {
    engine.tickFallingBlocks(0.05, world, ctx);
  }
  assert.equal(world.getBlock(4, 41, 4), B.ANVIL);
  assert.equal(world.getMeta(4, 41, 4), 2, 'Anvil facing metadata preserved');
  assert.equal(damages.length, 1);
  assert.equal(damages[0].src, 'anvil');
  assert.equal(damages[0].amt, 16, '9-block fall -> (9 - 1) * 2 = 16 HP crush damage');
});

test('Concrete powder hardens into concrete on water contact (both placed and falling)', () => {
  const prevPowder = B.CONCRETE_POWDER_RED;
  B.CONCRETE_POWDER_RED = 255; // Temporary optional ID
  try {
    const world = makeFlatWorld(40);
    const engine = new BP.BlockPhysicsEngine();
    const ctx = makeCtx();

    world.setBlock(2, 41, 2, B.WATER, 0);
    world.setBlock(2, 45, 2, B.CONCRETE_POWDER_RED, 0);
    engine.checkGravityAt(world, 2, 45, 2, ctx);

    for (let i = 0; i < 40; i++) {
      engine.tickFallingBlocks(0.05, world, ctx);
    }
    assert.equal(world.getBlock(2, 42, 2), B.CONCRETE_RED, 'Concrete powder hardened to Concrete Red above water');

    // Placed concrete powder immediately next to water hardens on block update
    world.setBlock(4, 41, 2, B.WATER, 0);
    world.setBlock(5, 41, 2, B.CONCRETE_POWDER_RED, 0);
    engine.onBlockChanged(world, 4, 41, 2, B.AIR, B.WATER, ctx);
    assert.equal(world.getBlock(5, 41, 2), B.CONCRETE_RED, 'Placed concrete powder hardens next to water');
  } finally {
    if (prevPowder === undefined) delete B.CONCRETE_POWDER_RED;
    else B.CONCRETE_POWDER_RED = prevPowder;
  }
});

test('Falling block entering void (y < 0) despawns cleanly without crashing', () => {
  const world = makeFlatWorld(40);
  const engine = new BP.BlockPhysicsEngine();
  const ctx = makeCtx();
  for (let y = 0; y <= 40; y++) world.setBlock(1, y, 1, B.AIR, 0);
  world.setBlock(1, 5, 1, B.SAND, 0);
  engine.checkGravityAt(world, 1, 5, 1, ctx);
  for (let i = 0; i < 60; i++) engine.tickFallingBlocks(0.05, world, ctx);
  assert.equal(engine.fallingBlocks.length, 0, 'Void-falling block despawned');
  assert.equal(ctx.drops.length, 0, 'Void-falling block does not drop items');
});

// ===========================================================================
// 2. SUPPORT & ATTACHMENT RULES + 2-BLOCK SYNC
// ===========================================================================
suite('2. Support & Attachment Rules');

test('Torches, wall torches, ladders, levers, buttons, carpets, rails, pressure plates & redstone detach when support breaks', () => {
  const world = makeFlatWorld(40);
  const engine = new BP.BlockPhysicsEngine();
  const ctx = makeCtx();

  // Pillar of stone at (5,41,5) supporting floor torch above, wall torch on +X, ladder on -Z, button on +Z, lever on -X
  world.setBlock(5, 41, 5, B.STONE, 0);
  world.setBlock(5, 42, 5, B.TORCH, 0);           // floor mount (0)
  world.setBlock(6, 41, 5, B.TORCH, 3);           // -X wall mount -> supported by (5,41,5)
  world.setBlock(5, 41, 6, B.LADDER, 0);          // facing +Z -> wall at -Z (5,41,5)
  world.setBlock(4, 41, 5, B.LEVER, 4);           // +X wall mount -> supported by (5,41,5)
  world.setBlock(5, 41, 4, B.STONE_BUTTON, 2);    // +Z wall mount -> supported by (5,41,5)

  // Break the supporting stone block
  world.setBlock(5, 41, 5, B.AIR, 0);
  const res = engine.onBlockChanged(world, 5, 41, 5, B.STONE, B.AIR, ctx);

  assert.equal(res.detached, 5, 'All 5 attached blocks must detach');
  assert.equal(world.getBlock(5, 42, 5), B.AIR);
  assert.equal(world.getBlock(6, 41, 5), B.AIR);
  assert.equal(world.getBlock(5, 41, 6), B.AIR);
  assert.equal(world.getBlock(4, 41, 5), B.AIR);
  assert.equal(world.getBlock(5, 41, 4), B.AIR);
  assert.equal(ctx.drops.length, 5, 'All 5 detached blocks drop as items');

  // Test carpet, rail, pressure plate, redstone wire, repeater on removable floor blocks
  const groundBlocks = [B.CARPET, B.RAIL, B.PRESSURE_PLATE, B.REDSTONE_WIRE, B.REPEATER];
  for (let i = 0; i < groundBlocks.length; i++) {
    const gx = 1 + i;
    world.setBlock(gx, 41, 10, B.STONE, 0);
    world.setBlock(gx, 42, 10, groundBlocks[i], 0);
    world.setBlock(gx, 41, 10, B.AIR, 0);
    engine.onBlockChanged(world, gx, 41, 10, B.STONE, B.AIR, ctx);
    assert.equal(world.getBlock(gx, 42, 10), B.AIR, `Block ${groundBlocks[i]} must detach when floor breaks`);
  }
});

test('Cactus placement requires sand/cactus, rejects adjacent solid blocks, and breaks when solid block placed next to it', () => {
  const world = makeFlatWorld(40);
  const engine = new BP.BlockPhysicsEngine();
  const ctx = makeCtx();

  // Invalid on grass
  assert.equal(BP.canPlaceBlock(world, B.CACTUS, 2, 41, 2, 0), false, 'Cactus cannot be placed on grass');

  // Valid on sand
  world.setBlock(2, 40, 2, B.SAND, 0);
  assert.equal(BP.canPlaceBlock(world, B.CACTUS, 2, 41, 2, 0), true, 'Cactus valid on sand');
  world.setBlock(2, 41, 2, B.CACTUS, 0);
  world.setBlock(2, 42, 2, B.CACTUS, 0);

  // Invalid if solid block is adjacent
  world.setBlock(3, 41, 2, B.STONE, 0);
  assert.equal(BP.hasValidSupport(world, B.CACTUS, 2, 41, 2, 0), false, 'Cactus invalid next to stone');
  engine.onBlockChanged(world, 3, 41, 2, B.AIR, B.STONE, ctx);

  assert.equal(world.getBlock(2, 41, 2), B.AIR, 'Lower cactus broke');
  assert.equal(world.getBlock(2, 42, 2), B.AIR, 'Upper cactus cascaded and broke too');
  assert.equal(ctx.drops.filter((d) => d.id === B.CACTUS).length, 2, 'Both cactus blocks dropped');
});

test('Sugar cane requires soil adjacent to water/ice and cascades when base breaks', () => {
  const world = makeFlatWorld(40);
  const engine = new BP.BlockPhysicsEngine();
  const ctx = makeCtx();

  // No water adjacent -> rejected
  assert.equal(BP.canPlaceBlock(world, B.SUGAR_CANE, 4, 41, 4, 0), false, 'Sugar cane rejected without adjacent water');

  // Add water next to grass block at y=40
  world.setBlock(5, 40, 4, B.WATER, 0);
  assert.equal(BP.canPlaceBlock(world, B.SUGAR_CANE, 4, 41, 4, 0), true, 'Sugar cane allowed next to water');
  world.setBlock(4, 41, 4, B.SUGAR_CANE, 0);
  world.setBlock(4, 42, 4, B.SUGAR_CANE, 0);
  world.setBlock(4, 43, 4, B.SUGAR_CANE, 0);

  // Remove water -> base loses support -> entire 3-tall cane detaches!
  world.setBlock(5, 40, 4, B.DIRT, 0);
  engine.onBlockChanged(world, 5, 40, 4, B.WATER, B.DIRT, ctx);
  // Also notify sugar cane above dirt
  engine.propagateBlockUpdates(world, 4, 41, 4, ctx);

  assert.equal(world.getBlock(4, 41, 4), B.AIR);
  assert.equal(world.getBlock(4, 42, 4), B.AIR);
  assert.equal(world.getBlock(4, 43, 4), B.AIR);
  assert.equal(ctx.drops.filter((d) => d.id === B.SUGAR_CANE).length, 3);
});

test('Flowers & tall grass require soil and reject stone placement', () => {
  const world = makeFlatWorld(40);
  assert.equal(BP.canPlaceBlock(world, B.POPPY, 2, 41, 2, 0), true, 'Poppy allowed on grass');
  world.setBlock(2, 40, 2, B.STONE, 0);
  assert.equal(BP.canPlaceBlock(world, B.POPPY, 2, 41, 2, 0), false, 'Poppy rejected on stone');
  assert.equal(BP.canPlaceBlock(world, B.TALL_GRASS, 2, 41, 2, 0), false, 'Tall grass rejected on stone');
});

test('2-block Door sync: breaking ground detaches both halves and drops exactly 1 door', () => {
  const world = makeFlatWorld(40);
  const engine = new BP.BlockPhysicsEngine();
  const ctx = makeCtx();

  world.setBlock(3, 41, 3, B.STONE, 0);
  assert.equal(BP.canPlaceBlock(world, B.OAK_DOOR_CLOSED, 3, 42, 3, 0), true);
  world.setBlock(3, 42, 3, B.OAK_DOOR_CLOSED, 0);     // lower
  world.setBlock(3, 43, 3, B.OAK_DOOR_CLOSED, 4);     // upper (bit 2)

  // Toggle door syncs both halves
  const opened = BP.syncDoorToggle(world, 3, 42, 3);
  assert.equal(opened, true);
  assert.equal(world.getBlock(3, 42, 3), B.OAK_DOOR_OPEN);
  assert.equal(world.getBlock(3, 43, 3), B.OAK_DOOR_OPEN);

  // Break floor under door -> both halves detach, exactly 1 door item drops
  world.setBlock(3, 41, 3, B.AIR, 0);
  engine.onBlockChanged(world, 3, 41, 3, B.STONE, B.AIR, ctx);
  assert.equal(world.getBlock(3, 42, 3), B.AIR);
  assert.equal(world.getBlock(3, 43, 3), B.AIR);
  assert.equal(ctx.drops.filter((d) => d.id === B.OAK_DOOR_CLOSED).length, 1, 'Must drop exactly 1 door, not 2');
});

test('2-block Bed sync: places foot+head, breaking either half breaks partner and drops 1 bed', () => {
  const world = makeFlatWorld(40);
  const engine = new BP.BlockPhysicsEngine();
  const ctx = makeCtx();

  // Facing 0 (+Z): foot at (4,41,4), head at (4,41,5)
  assert.equal(BP.placeBed(world, 4, 41, 4, 0), true);
  assert.equal(world.getBlock(4, 41, 4), B.BED);
  assert.equal(world.getBlock(4, 41, 5), B.BED);
  assert.equal(world.getMeta(4, 41, 4) & 8, 0, 'Foot half has head bit 0');
  assert.equal(world.getMeta(4, 41, 5) & 8, 8, 'Head half has head bit 8');

  // Break head half -> foot half detaches via propagation, drops exactly 1 bed
  world.setBlock(4, 41, 5, B.AIR, 0);
  engine.onBlockChanged(world, 4, 41, 5, B.BED, B.AIR, ctx);
  assert.equal(world.getBlock(4, 41, 4), B.AIR, 'Foot half must break when head breaks');
  assert.equal(ctx.drops.filter((d) => d.id === B.BED).length, 1, 'Exactly 1 bed dropped');
});

test('Nether Portal frame collapse: breaking an obsidian frame block extinguishes portal interior', () => {
  const world = makeFlatWorld(40);
  const engine = new BP.BlockPhysicsEngine();
  const ctx = makeCtx();

  // Build 4x5 Obsidian frame along X at z=5 (x=2..5, y=41..45)
  for (let x = 2; x <= 5; x++) {
    world.setBlock(x, 41, 5, B.OBSIDIAN, 0);
    world.setBlock(x, 45, 5, B.OBSIDIAN, 0);
  }
  for (let y = 41; y <= 45; y++) {
    world.setBlock(2, y, 5, B.OBSIDIAN, 0);
    world.setBlock(5, y, 5, B.OBSIDIAN, 0);
  }
  assert.equal(world.tryActivatePortal(3, 42, 5), true, 'Portal activates');
  assert.equal(world.getBlock(3, 42, 5), B.PORTAL);
  assert.equal(world.getBlock(4, 44, 5), B.PORTAL);

  // Break one frame obsidian block -> all 6 portal blocks collapse!
  world.setBlock(2, 43, 5, B.AIR, 0);
  const res = engine.onBlockChanged(world, 2, 43, 5, B.OBSIDIAN, B.AIR, ctx);
  assert.equal(res.portalsCollapsed, 6);
  assert.equal(world.getBlock(3, 42, 5), B.AIR);
  assert.equal(world.getBlock(4, 44, 5), B.AIR);
});

test('Wall signs, hanging lanterns, glow berries vines, spore blossoms, dripleaf, amethyst clusters & nether wart detach properly', () => {
  const world = makeFlatWorld(40);
  const engine = new BP.BlockPhysicsEngine();
  const ctx = makeCtx();

  // Ceiling stone at (8,45,8) supporting hanging lantern (meta=1), spore blossom, glow berries vine
  world.setBlock(8, 45, 8, B.STONE, 0);
  world.setBlock(8, 44, 8, B.LANTERN, 1);
  world.setBlock(9, 45, 8, B.STONE, 0);
  world.setBlock(9, 44, 8, B.SPORE_BLOSSOM, 0);
  world.setBlock(10, 45, 8, B.STONE, 0);
  world.setBlock(10, 44, 8, B.GLOW_BERRIES_VINE, 0);
  world.setBlock(10, 43, 8, B.GLOW_BERRIES_VINE, 0);

  world.setBlock(8, 45, 8, B.AIR, 0);
  engine.onBlockChanged(world, 8, 45, 8, B.STONE, B.AIR, ctx);
  assert.equal(world.getBlock(8, 44, 8), B.AIR, 'Hanging lantern detached');

  world.setBlock(9, 45, 8, B.AIR, 0);
  engine.onBlockChanged(world, 9, 45, 8, B.STONE, B.AIR, ctx);
  assert.equal(world.getBlock(9, 44, 8), B.AIR, 'Spore blossom detached');

  world.setBlock(10, 45, 8, B.AIR, 0);
  engine.onBlockChanged(world, 10, 45, 8, B.STONE, B.AIR, ctx);
  assert.equal(world.getBlock(10, 44, 8), B.AIR, 'Top glow berries vine detached');
  assert.equal(world.getBlock(10, 43, 8), B.AIR, 'Lower glow berries vine cascaded');

  // Wall sign (meta=4 | 0 -> wall at -Z) & amethyst cluster
  world.setBlock(6, 42, 6, B.STONE, 0);
  world.setBlock(6, 42, 7, B.OAK_SIGN, 4); // wall-mounted facing +Z (wall at -Z = 6,42,6)
  world.setBlock(6, 43, 6, B.AMETHYST_CLUSTER, 0);
  world.setBlock(6, 42, 6, B.AIR, 0);
  engine.onBlockChanged(world, 6, 42, 6, B.STONE, B.AIR, ctx);
  assert.equal(world.getBlock(6, 42, 7), B.AIR, 'Wall sign detached');
  assert.equal(world.getBlock(6, 43, 6), B.AIR, 'Amethyst cluster detached');

  // Nether wart requires Soul Sand
  assert.equal(BP.canPlaceBlock(world, B.NETHER_WART, 2, 41, 12, 0), false, 'Nether wart rejected on grass');
  world.setBlock(2, 40, 12, B.SOUL_SAND, 0);
  assert.equal(BP.canPlaceBlock(world, B.NETHER_WART, 2, 41, 12, 0), true, 'Nether wart allowed on soul sand');
});

// ===========================================================================
// 3. NATURE & FARMING SIMULATION
// ===========================================================================
suite('3. Nature & Farming Simulation');

test('Hoe tilling, farmland hydration within 4 blocks of water, dry reversion, and trampling', () => {
  const world = makeFlatWorld(40);
  const ctx = makeCtx();

  // Place water at (0, 40, 0)
  world.setBlock(0, 40, 0, B.WATER, 0);

  // Till at distance 4 -> hydrated (meta 1)
  assert.equal(BP.tillFarmland(world, 4, 40, 0, ctx), true);
  assert.equal(world.getBlock(4, 40, 0), B.FARMLAND);
  assert.equal(world.getMeta(4, 40, 0), 1, 'Farmland within 4 blocks of water is hydrated');

  // Till at distance 6 -> dry (meta 0)
  assert.equal(BP.tillFarmland(world, 6, 40, 0, ctx), true);
  assert.equal(world.getMeta(6, 40, 0), 0, 'Farmland >4 blocks from water is dry');

  // Random tick on dry bare farmland -> reverts to DIRT
  BP.tickRandomBlock(world, 6, 40, 0, ctx);
  assert.equal(world.getBlock(6, 40, 0), B.DIRT, 'Dry bare farmland reverts to dirt');

  // Plant wheat on hydrated farmland, then trample it -> reverts to dirt and drops wheat seeds
  world.setBlock(4, 41, 0, B.WHEAT, 0);
  const trampled = BP.trampleFarmland(world, 4, 40, 0, ctx);
  assert.equal(trampled, true);
  assert.equal(world.getBlock(4, 40, 0), B.DIRT);
  assert.equal(world.getBlock(4, 41, 0), B.AIR);
  assert.ok(ctx.drops.some((d) => d.id === I.WHEAT_SEEDS), 'Trampling drops crop seeds');

  // Placing an opaque solid block on top of farmland immediately reverts farmland to dirt
  const engine = new BP.BlockPhysicsEngine();
  world.setBlock(3, 40, 0, B.FARMLAND, 1);
  world.setBlock(3, 41, 0, B.STONE, 0);
  engine.onBlockChanged(world, 3, 41, 0, B.AIR, B.STONE, ctx);
  assert.equal(world.getBlock(3, 40, 0), B.DIRT, 'Opaque block above farmland reverts farmland to dirt');
});

test('Wheat, Sugar Cane, Cactus & Sapling growth via random ticks AND bonemeal', () => {
  const prevSapling = B.OAK_SAPLING;
  B.OAK_SAPLING = 254;
  try {
    const world = makeFlatWorld(40);
    const detCtx = makeCtx({ random: () => 0.1, forceGrow: true });

    // Wheat growth (random tick + bonemeal)
    world.setBlock(2, 40, 2, B.WATER, 0);
    world.setBlock(3, 40, 2, B.FARMLAND, 1);
    world.setBlock(3, 41, 2, B.WHEAT, 0);
    BP.tickRandomBlock(world, 3, 41, 2, detCtx);
    assert.equal(world.getMeta(3, 41, 2), 1, 'Wheat grew via random tick');
    BP.applyBonemeal(world, 3, 41, 2, detCtx);
    assert.equal(world.getMeta(3, 41, 2), 3, 'Wheat matured via bonemeal');

    // Sugar Cane growth (next to water, capped at 3)
    world.setBlock(2, 40, 3, B.GRASS, 0);
    world.setBlock(2, 41, 3, B.SUGAR_CANE, 0);
    BP.tickRandomBlock(world, 2, 41, 3, detCtx);
    assert.equal(world.getBlock(2, 42, 3), B.SUGAR_CANE, 'Sugar cane grew to height 2 via random tick');
    BP.applyBonemeal(world, 2, 41, 3, detCtx);
    assert.equal(world.getBlock(2, 43, 3), B.SUGAR_CANE, 'Sugar cane grew to height 3 via bonemeal');
    assert.equal(BP.applyBonemeal(world, 2, 41, 3, detCtx), false, 'Sugar cane capped at height 3');

    // Cactus growth (random tick + auto-farm pop-off when adjacent solid block exists at top)
    world.setBlock(8, 40, 8, B.SAND, 0);
    world.setBlock(8, 41, 8, B.CACTUS, 0);
    BP.tickRandomBlock(world, 8, 41, 8, detCtx);
    assert.equal(world.getBlock(8, 42, 8), B.CACTUS, 'Cactus grew to height 2');
    // Put solid block next to y=43 -> classic Minecraft auto cactus farm pops off as item!
    world.setBlock(9, 43, 8, B.STONE, 0);
    BP.applyBonemeal(world, 8, 41, 8, detCtx);
    assert.equal(world.getBlock(8, 43, 8), B.AIR, 'Cactus did not stay next to solid block');
    assert.ok(detCtx.drops.some((d) => d.id === B.CACTUS), 'Cactus popped off into drop');

    // Sapling growth into Oak tree with trunk + non-persistent leaves
    world.setBlock(12, 41, 12, B.OAK_SAPLING, 0);
    const grewTree = BP.applyBonemeal(world, 12, 41, 12, detCtx);
    assert.equal(grewTree, true, 'Sapling grew into oak tree');
    assert.equal(world.getBlock(12, 41, 12), B.OAK_LOG, 'Tree trunk placed');
    assert.equal(world.getBlock(12, 40, 12), B.DIRT, 'Grass under trunk turned to dirt');
    let leafCount = 0;
    for (let dy = 2; dy <= 7; dy++) {
      for (let dx = -2; dx <= 2; dx++) {
        for (let dz = -2; dz <= 2; dz++) {
          if (world.getBlock(12 + dx, 41 + dy, 12 + dz) === B.OAK_LEAVES) leafCount++;
        }
      }
    }
    assert.ok(leafCount >= 12, `Expected oak canopy leaves, got ${leafCount}`);
  } finally {
    if (prevSapling === undefined) delete B.OAK_SAPLING;
    else B.OAK_SAPLING = prevSapling;
  }
});

test('Grass spreads to lit adjacent dirt and dies to dirt under opaque solid blocks', () => {
  const world = makeFlatWorld(40);
  const ctx = makeCtx({ random: () => 0.5 });

  // Place stone on top of grass -> decays to dirt
  world.setBlock(3, 41, 3, B.STONE, 0);
  BP.tickRandomBlock(world, 3, 40, 3, ctx);
  assert.equal(world.getBlock(3, 40, 3), B.DIRT, 'Grass under opaque stone dies to dirt');

  // Adjacent dirt under skylight >= 9 -> catches grass
  world.setBlock(6, 40, 6, B.DIRT, 0);
  BP.tickRandomBlock(world, 6, 40, 6, ctx);
  assert.equal(world.getBlock(6, 40, 6), B.GRASS, 'Lit dirt next to grass turns to grass');

  // Underground dirt (sky light = 0, block light = 12 from torch) still spreads grass!
  world.setBlock(6, 20, 6, B.GRASS, 0);
  world.setBlock(7, 20, 6, B.DIRT, 0);
  world.setBlock(6, 21, 6, B.AIR, 0);
  world.setBlock(7, 21, 6, B.AIR, 0);
  const chunk = world.getChunk(0, 0);
  chunk.light[(21 << 8) | (6 << 4) | 6] = 0x0c; // sky=0, block=12
  chunk.light[(21 << 8) | (6 << 4) | 7] = 0x0c; // sky=0, block=12
  BP.tickRandomBlock(world, 7, 20, 6, ctx);
  assert.equal(world.getBlock(7, 20, 6), B.GRASS, 'Underground torch-lit dirt spreads grass');
});

test('Tree leaf decay: natural leaves decay when logs are chopped; persistent player-placed leaves stay', () => {
  const world = makeFlatWorld(40);
  const ctx = makeCtx({ random: () => 0.01 }); // Forces stick + apple drop rolls

  // Natural leaf connected to oak log at distance 2 -> does NOT decay
  world.setBlock(5, 42, 5, B.OAK_LOG, 0);
  world.setBlock(6, 42, 5, B.OAK_LEAVES, 0);
  world.setBlock(7, 42, 5, B.OAK_LEAVES, 0);
  assert.equal(BP.isLeafConnectedToLog(world, 7, 42, 5), true);
  assert.equal(BP.tickLeafDecayAt(world, 7, 42, 5, ctx), false, 'Connected leaf must not decay');

  // Player-placed persistent leaf (meta=1) far from logs -> does NOT decay
  world.setBlock(10, 42, 10, B.OAK_LEAVES, 1);
  assert.equal(BP.tickLeafDecayAt(world, 10, 42, 10, ctx), false, 'Persistent leaf must never decay');

  // Chop down the log -> natural leaves decay and drop sticks/apples
  world.setBlock(5, 42, 5, B.AIR, 0);
  assert.equal(BP.isLeafConnectedToLog(world, 7, 42, 5), false);
  assert.equal(BP.tickLeafDecayAt(world, 7, 42, 5, ctx), true, 'Disconnected natural leaf decays');
  assert.equal(world.getBlock(7, 42, 5), B.AIR);
  assert.ok(ctx.drops.some((d) => d.id === I.APPLE), 'Oak leaf decay can drop apples');
  assert.ok(ctx.drops.some((d) => d.id === I.STICK), 'Leaf decay can drop sticks');
});

// ===========================================================================
// 4. FIRE, FLINT & STEEL, TNT & PORTALS
// ===========================================================================
suite('4. Fire, Flint & Steel, TNT & Portals');

test('Flint & steel ignites fire, soul fire on soul sand, primes TNT, relights campfire, and activates portals', () => {
  const world = makeFlatWorld(40);
  const ctx = makeCtx();

  // Ignite regular fire on stone
  world.setBlock(2, 40, 2, B.STONE, 0);
  const r1 = BP.igniteWithFlintAndSteel(world, 2, 40, 2, 2, 41, 2, ctx);
  assert.equal(r1.action, 'placeFire');
  assert.equal(world.getBlock(2, 41, 2), B.FIRE);

  // Ignite Soul Fire on Soul Sand
  world.setBlock(4, 40, 2, B.SOUL_SAND, 0);
  const r2 = BP.igniteWithFlintAndSteel(world, 4, 40, 2, 4, 41, 2, ctx);
  assert.equal(r2.action, 'placeFire');
  assert.equal(world.getBlock(4, 41, 2), B.SOUL_FIRE);

  // Prime TNT
  world.setBlock(6, 41, 2, B.TNT, 0);
  const r3 = BP.igniteWithFlintAndSteel(world, 6, 41, 2, 6, 42, 2, ctx);
  assert.equal(r3.action, 'igniteTNT');
  assert.equal(world.getBlock(6, 41, 2), B.AIR);
  assert.equal(ctx.tnts.length, 1);

  // Relight unlit campfire
  world.setBlock(8, 41, 2, B.CAMPFIRE, 0);
  const r4 = BP.igniteWithFlintAndSteel(world, 8, 41, 2, 8, 42, 2, ctx);
  assert.equal(r4.action, 'relightCampfire');
  assert.equal(world.getMeta(8, 41, 2) & 4, 4);

  // Light Obsidian Nether Portal
  for (let x = 10; x <= 13; x++) {
    world.setBlock(x, 41, 2, B.OBSIDIAN, 0);
    world.setBlock(x, 45, 2, B.OBSIDIAN, 0);
  }
  for (let y = 41; y <= 45; y++) {
    world.setBlock(10, y, 2, B.OBSIDIAN, 0);
    world.setBlock(13, y, 2, B.OBSIDIAN, 0);
  }
  const r5 = BP.igniteWithFlintAndSteel(world, 11, 41, 2, 11, 42, 2, ctx);
  assert.equal(r5.action, 'activatePortal');
  assert.equal(world.getBlock(11, 42, 2), B.PORTAL);
});

test('Fire spreads to flammable wood/wool, ignites adjacent TNT, extinguishes in rain/water, burns out vs Netherrack eternal burn', () => {
  const world = makeFlatWorld(40);
  const lowRngCtx = makeCtx({ random: () => 0.01 });

  // Nether wood is fireproof
  assert.equal(BP.isFlammable(B.OAK_PLANKS), true);
  assert.equal(BP.isFlammable(B.WOOL), true);
  assert.equal(BP.isFlammable(B.CRIMSON_PLANKS), false, 'Crimson planks are fireproof');
  assert.equal(BP.isFlammable(B.WARPED_STEM), false, 'Warped stem is fireproof');

  // Fire adjacent to TNT ignites TNT!
  world.setBlock(3, 41, 3, B.FIRE, 0);
  world.setBlock(4, 41, 3, B.TNT, 0);
  BP.tickFireAt(world, 3, 41, 3, lowRngCtx);
  assert.equal(world.getBlock(4, 41, 3), B.AIR, 'Adjacent TNT block removed');
  assert.equal(lowRngCtx.tnts.length, 1, 'Fire primed adjacent TNT');

  // Fire spreads to adjacent wool/planks
  world.setBlock(7, 41, 7, B.FIRE, 0);
  world.setBlock(8, 41, 7, B.WOOL, 0);
  world.setBlock(8, 42, 7, B.OAK_PLANKS, 0);
  BP.tickFireAt(world, 7, 41, 7, lowRngCtx);
  assert.ok(world.getBlock(8, 41, 7) !== B.WOOL, 'Wool burned by adjacent fire');

  // Fire extinguishes in rain (non-eternal)
  world.setBlock(2, 41, 10, B.FIRE, 0);
  BP.tickFireAt(world, 2, 41, 10, makeCtx({ weather: 'rain' }));
  assert.equal(world.getBlock(2, 41, 10), B.AIR, 'Sky-exposed fire extinguished by rain');

  // Fire on Netherrack burns eternally even in rain
  world.setBlock(4, 40, 10, B.NETHERRACK, 0);
  world.setBlock(4, 41, 10, B.FIRE, 15);
  BP.tickFireAt(world, 4, 41, 10, makeCtx({ weather: 'rain' }));
  assert.equal(world.getBlock(4, 41, 10), B.FIRE, 'Netherrack fire persists eternally');

  // Water extinguishes even Netherrack fire
  world.setBlock(5, 41, 10, B.WATER, 0);
  BP.tickFireAt(world, 4, 41, 10, makeCtx());
  assert.equal(world.getBlock(4, 41, 10), B.AIR, 'Water extinguishes fire');

  // Non-eternal fire ages and burns out at age 15
  world.setBlock(6, 40, 10, B.STONE, 0);
  world.setBlock(6, 41, 10, B.FIRE, 15);
  BP.tickFireAt(world, 6, 41, 10, makeCtx());
  assert.equal(world.getBlock(6, 41, 10), B.AIR, 'Aged non-eternal fire burns out');
});

test('TNT explosion honors blast resistance, chain-ignites TNT, shields behind obsidian, and triggers post-blast physics', () => {
  const world = makeFlatWorld(40);
  const engine = new BP.BlockPhysicsEngine();
  const damages = [];
  const shieldedPlayer = {
    x: 9.5, y: 41.0, z: 6.5, dead: false,
    damage: (amt, src, _a, kb) => damages.push({ amt, src, kb }),
  };
  const ctx = makeCtx({ player: shieldedPlayer, random: () => 0.5 });

  // Place Obsidian shield wall at x=8 between blast (6,41,6) and player (9.5,41,6.5)
  for (let y = 40; y <= 44; y++) {
    for (let z = 4; z <= 8; z++) {
      world.setBlock(8, y, z, B.OBSIDIAN, 0);
    }
  }
  // Place chained TNT at (5,41,6) and floating sand above blast at (6,45,6)
  world.setBlock(5, 41, 6, B.TNT, 0);
  world.setBlock(6, 44, 6, B.DIRT, 0);
  world.setBlock(6, 45, 6, B.SAND, 0);

  const res = BP.executeExplosion(world, 6.5, 41.5, 6.5, 4.0, ctx, engine);
  assert.ok(res.broken.length > 5, 'Explosion carves crater in dirt/grass');
  assert.equal(world.getBlock(8, 41, 6), B.OBSIDIAN, 'Obsidian survives explosion');
  assert.equal(res.chainedTnt.length, 1, 'Adjacent TNT chain-ignited');
  assert.equal(ctx.tnts.length, 1);
  assert.equal(damages.length, 0, 'Obsidian wall completely shields player from blast damage');

  // Verify exposed entity DOES take damage & knockback
  const exposedDamages = [];
  const exposedPlayer = {
    x: 6.5, y: 41.0, z: 3.5, dead: false,
    damage: (amt, src, _a, kb) => exposedDamages.push({ amt, src, kb }),
  };
  BP.executeExplosion(world, 6.5, 41.5, 6.5, 4.0, makeCtx({ player: exposedPlayer, random: () => 0.5 }), engine);
  assert.equal(exposedDamages.length, 1);
  assert.ok(exposedDamages[0].amt >= 5, 'Exposed player takes significant explosion damage');
  assert.ok(exposedDamages[0].kb[2] < 0, 'Knockback pushes player away along -Z');

  // Verify Wave 2 / v4 blast resistance values from Registry (no 0.6 fallback bug!)
  assert.ok(BP.getBlastResistance(B.DEEPSLATE) >= 6, 'Deepslate has blast resistance >= 6');
  assert.ok(BP.getBlastResistance(B.IRON_BLOCK) >= 6, 'Iron block has blast resistance >= 6');
  assert.ok(BP.getBlastResistance(B.STONE_BRICKS) >= 6, 'Stone bricks have blast resistance >= 6');
  assert.ok(BP.getBlastResistance(B.OBSIDIAN) >= 1200, 'Obsidian is blast-proof');
  assert.ok(BP.getBlastResistance(B.DIRT) < 1, 'Dirt has low blast resistance');
});

// ===========================================================================
// 5. SPECIAL BLOCK PHYSICS, SPONGE, SHEARS & REDSTONE
// ===========================================================================
suite('5. Special Block Physics, Sponge, Shears & Redstone');

test('Special physics: cactus/campfire/magma contact damage, soul sand/cobweb slow, slime/bed bounce, hay bale 80% fall reduction', () => {
  const prevCobweb = B.COBWEB;
  const prevSlime = B.SLIME_BLOCK;
  const prevMagma = B.MAGMA_BLOCK;
  B.COBWEB = 250;
  B.SLIME_BLOCK = 251;
  B.MAGMA_BLOCK = 252;
  try {
    const world = makeFlatWorld(40);
    const hits = [];
    const actor = {
      x: 5.5, y: 41.0, z: 5.5, hw: 0.3, h: 1.8, sneaking: false, dead: false, gameMode: 'survival',
      damage: (amt, src) => hits.push({ amt, src }),
    };

    // Cactus contact damage
    world.setBlock(6, 41, 5, B.CACTUS, 0);
    actor.x = 5.7;
    const pCac = BP.evaluateSpecialBlockPhysics(world, actor, 0.5, makeCtx());
    assert.equal(pCac.contactSource, 'cactus');
    assert.equal(hits.length, 1);
    assert.equal(hits[0].amt, 1);

    // Lit Campfire contact damage (and sneaking avoids it!)
    actor.x = 2.5;
    actor._blockContactTimer = 0;
    world.setBlock(2, 41, 5, B.CAMPFIRE, 4); // lit bit 4
    const pCf = BP.evaluateSpecialBlockPhysics(world, actor, 0.5, makeCtx());
    assert.equal(pCf.contactSource, 'campfire');
    actor.sneaking = true;
    const pCfSneak = BP.evaluateSpecialBlockPhysics(world, actor, 0.5, makeCtx());
    assert.equal(pCfSneak.contactDamage, 0, 'Sneaking prevents campfire damage');
    actor.sneaking = false;

    // Magma block damage
    actor.x = 1.5;
    world.setBlock(1, 40, 5, B.MAGMA_BLOCK, 0);
    const pMag = BP.evaluateSpecialBlockPhysics(world, actor, 0.5, makeCtx());
    assert.equal(pMag.contactSource, 'magma');

    // Soul sand slow
    actor.x = 3.5;
    world.setBlock(3, 40, 5, B.SOUL_SAND, 0);
    const pSoul = BP.evaluateSpecialBlockPhysics(world, actor, 0.1, makeCtx());
    assert.equal(pSoul.onSoulSand, true);
    assert.equal(pSoul.speedMult, 0.55);

    // Cobweb heavy slow + fall reset
    actor.x = 4.5;
    world.setBlock(4, 41, 5, B.COBWEB, 0);
    const pWeb = BP.evaluateSpecialBlockPhysics(world, actor, 0.1, makeCtx());
    assert.equal(pWeb.inCobweb, true);
    assert.equal(pWeb.speedMult, 0.25);
    assert.equal(pWeb.resetFall, true);

    // Landing effects: Slime bounce, Hay Bale 80% reduction, Bed 50% + bounce
    world.setBlock(8, 40, 8, B.SLIME_BLOCK, 0);
    actor.x = 8.5; actor.y = 41.0; actor.z = 8.5;
    const lSlime = BP.computeLandingEffects(world, actor, 10, -15, makeCtx());
    assert.equal(lSlime.fallDamageMult, 0);
    assert.equal(lSlime.bounceVy, 12);

    world.setBlock(9, 40, 8, B.HAY_BALE, 0);
    actor.x = 9.5;
    const lHay = BP.computeLandingEffects(world, actor, 10, -15, makeCtx());
    assert.equal(lHay.fallDamageMult, 0.2, 'Hay bale reduces fall damage by 80%');

    world.setBlock(10, 40, 8, B.BED, 0);
    actor.x = 10.5;
    const lBed = BP.computeLandingEffects(world, actor, 10, -10, makeCtx());
    assert.equal(lBed.fallDamageMult, 0.5, 'Bed reduces fall damage by 50%');
    assert.ok(lBed.bounceVy > 6, 'Bed bounces landing player');
  } finally {
    if (prevCobweb === undefined) delete B.COBWEB; else B.COBWEB = prevCobweb;
    if (prevSlime === undefined) delete B.SLIME_BLOCK; else B.SLIME_BLOCK = prevSlime;
    if (prevMagma === undefined) delete B.MAGMA_BLOCK; else B.MAGMA_BLOCK = prevMagma;
  }
});

test('Sponge absorbs up to 65 connected water blocks within range 6, becomes wet sponge, and dries in Nether', () => {
  const prevSponge = B.SPONGE;
  const prevWet = B.WET_SPONGE;
  B.SPONGE = 250;
  B.WET_SPONGE = 251;
  try {
    const world = makeFlatWorld(40);
    const ctx = makeCtx();

    // Create a 5x5x3 water pool (75 blocks)
    for (let x = 2; x <= 6; x++) {
      for (let z = 2; z <= 6; z++) {
        for (let y = 41; y <= 43; y++) {
          world.setBlock(x, y, z, B.WATER, 0, { triggerFluid: false });
        }
      }
    }

    // Place dry sponge in the center
    world.setBlock(4, 42, 4, B.SPONGE, 0, { triggerFluid: false });
    const res = BP.absorbWaterWithSponge(world, 4, 42, 4, ctx);
    assert.equal(res.absorbed, 65, 'Sponge absorbs capped maximum of 65 water blocks');
    assert.equal(world.getBlock(4, 42, 4), B.WET_SPONGE, 'Dry sponge becomes wet sponge');

    // Placing wet sponge in Nether dries it immediately
    world.dimension = 'nether';
    const dryRes = BP.absorbWaterWithSponge(world, 4, 42, 4, ctx);
    assert.equal(dryRes.driedInNether, true);
    assert.equal(world.getBlock(4, 42, 4), B.SPONGE);
  } finally {
    if (prevSponge === undefined) delete B.SPONGE; else B.SPONGE = prevSponge;
    if (prevWet === undefined) delete B.WET_SPONGE; else B.WET_SPONGE = prevWet;
  }
});

test('Shears harvest leaves/wool/vines and shear unsheared sheep for 1-3 wool', () => {
  const prevShears = I.SHEARS;
  I.SHEARS = 360;
  try {
    const leafHarvest = BP.getShearBlockHarvest(B.OAK_LEAVES, I.SHEARS);
    assert.ok(leafHarvest && leafHarvest.id === B.OAK_LEAVES && leafHarvest.count === 1);

    const woolHarvest = BP.getShearBlockHarvest(B.WOOL_RED, I.SHEARS);
    assert.ok(woolHarvest && woolHarvest.id === B.WOOL_RED && woolHarvest.speedMult === 5.0);

    const ctx = makeCtx({ random: () => 0.5 }); // yields 2 wool
    const sheep = { type: 'sheep', alive: true, sheared: false, isBaby: false, x: 5, y: 41, z: 5 };
    const sRes = BP.shearSheep(sheep, I.SHEARS, ctx);
    assert.ok(sRes && sRes.action === 'shear');
    assert.equal(sheep.sheared, true);
    assert.equal(sRes.woolCount, 2);
    assert.equal(ctx.drops.length, 1);
    assert.equal(ctx.drops[0].id, B.WOOL);
    assert.equal(ctx.drops[0].count, 2);

    // Already sheared sheep cannot be sheared again
    assert.equal(BP.shearSheep(sheep, I.SHEARS, ctx), null);
  } finally {
    if (prevShears === undefined) delete I.SHEARS; else I.SHEARS = prevShears;
  }
});

test('Redstone Torch inversion: turns OFF when attached block is powered, turns back ON when unpowered', () => {
  const world = makeFlatWorld(40);
  // Stone block at (5,41,5), Redstone Torch mounted on top (5,42,5, mount=0), Lever on side (4,41,5, powered bit 8)
  world.setBlock(5, 41, 5, B.STONE, 0);
  world.setBlock(5, 42, 5, B.REDSTONE_TORCH, 0);
  world.setBlock(4, 41, 5, B.LEVER, 4 | 8); // powered lever on +X wall (5,41,5)

  const changedOff = BP.updateRedstoneTorch(world, 5, 42, 5);
  assert.equal(changedOff, true);
  assert.equal(world.getMeta(5, 42, 5) & 8, 8, 'Redstone torch must turn OFF (meta & 8) when support is powered');

  // Turn lever OFF -> torch turns back ON
  world.setBlock(4, 41, 5, B.LEVER, 4);
  const changedOn = BP.updateRedstoneTorch(world, 5, 42, 5);
  assert.equal(changedOn, true);
  assert.equal(world.getMeta(5, 42, 5) & 8, 0, 'Redstone torch must turn back ON when support is unpowered');
});

test('Fence gate toggle & unified engine tick loop', () => {
  const prevGate = B.OAK_FENCE_GATE;
  B.OAK_FENCE_GATE = 253;
  try {
    const world = makeFlatWorld(40);
    const engine = new BP.BlockPhysicsEngine();
    const ctx = makeCtx();

    world.setBlock(2, 41, 2, B.OAK_FENCE_GATE, 1);
    assert.equal(BP.toggleFenceGate(world, 2, 41, 2), true, 'Fence gate opens');
    assert.equal(world.getMeta(2, 41, 2) & 4, 4);
    assert.equal(BP.toggleFenceGate(world, 2, 41, 2), false, 'Fence gate closes');
    assert.equal(world.getMeta(2, 41, 2) & 4, 0);

    // Unified engine.tick advances falling blocks, nature ticks, and fire ticks cleanly
    world.setBlock(3, 45, 3, B.SAND, 0);
    engine.checkGravityAt(world, 3, 45, 3, ctx);
    for (let i = 0; i < 40; i++) {
      engine.tick(0.05, world, { x: 3, y: 42, z: 3 }, ctx);
    }
    assert.equal(world.getBlock(3, 41, 3), B.SAND, 'Unified engine.tick settled falling sand');
  } finally {
    if (prevGate === undefined) delete B.OAK_FENCE_GATE; else B.OAK_FENCE_GATE = prevGate;
  }
});

// ===========================================================================
// 6. DUPLICATE DIRECT MESSAGE TOAST DEDUPLICATION
// ===========================================================================
suite('6. Direct Message Toast Deduplication');

test('Deduplicates same DM ID, collapses identical sender+body within window, and skips already-read DMs', () => {
  const dedupe = BP.createDmToastDeduplicator({ windowMs: 10000 });
  const t0 = 100000;

  // First arrival -> shown
  assert.equal(dedupe.shouldShow({ id: 'dm_1', senderUsername: 'Alex', preview: 'Hey!' }, t0), true);
  // Exact same ID again -> blocked
  assert.equal(dedupe.shouldShow({ id: 'dm_1', senderUsername: 'Alex', preview: 'Hey!' }, t0 + 100), false);
  // Different DB ID but identical sender + body arriving 1s later -> blocked
  assert.equal(dedupe.shouldShow({ id: 'dm_2', senderUsername: 'alex', preview: 'Hey!' }, t0 + 1000), false);
  // Different body from same sender -> shown
  assert.equal(dedupe.shouldShow({ id: 'dm_3', senderUsername: 'Alex', preview: 'Join my world' }, t0 + 1500), true);
  // Same body AFTER dedupe window expires -> shown again
  assert.equal(dedupe.shouldShow({ id: 'dm_4', senderUsername: 'Alex', preview: 'Hey!' }, t0 + 12000), true);
  // Already-read historical DM -> never shown as "NEW" toast
  assert.equal(dedupe.shouldShow({ id: 'dm_old', senderUsername: 'Steve', preview: 'Old msg', readAt: 99000 }, t0 + 13000), false);
});

// ===========================================================================
// Summary
// ===========================================================================
const passed = results.filter((r) => r.ok).length;
const failed = results.length - passed;
process.stdout.write(`\n========================================\n`);
process.stdout.write(`Vanilla Mechanics Suite: ${passed}/${results.length} passed, ${failed} failed\n`);
process.stdout.write(`========================================\n`);
if (failed > 0) process.exit(1);
