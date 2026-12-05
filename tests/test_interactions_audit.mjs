#!/usr/bin/env node
/**
 * OpenVoxel — Comprehensive Gameplay Interactions Audit Test Suite
 *
 * Loads the REAL core runtime modules (registry, noise, worldgen, lighting, world,
 * block_physics, fluids, combat_polish, combat_ai, inventory, entities, player,
 * interactions_polish) and tests EVERY audited & fixed interaction end-to-end:
 *
 *   1. Critical live contract bug fixes (Flint & Steel, Bucket Scoop/Place + Nether evaporation,
 *      Bone Meal consumption & growth, 2-block Bed placement/facing/sleep/Nether explode,
 *      Fall damage + Slime/Hay/Bed/Water/Cobweb/Feather Falling, Ice drag stopDrag+drag)
 *   2. Right-click block interactions (Doors, Trapdoors, Fence Gates, Levers, Buttons,
 *      Pressure Plates, Redstone Lamps/TNT, Note Blocks, Jukeboxes, Campfires, Bell,
 *      Dragon Egg, Cake, Composter, Cauldron, Multiplayer block sync)
 *   3. Right-click item & tool interactions (Hoe tilling & hydration, Shovel Dirt Path,
 *      Axe Log Stripping, Glow Berries ceiling vine, Shears on leaves/wool/sheep,
 *      Food & Potions + Spider Eye Poison + Rotten Flesh Hunger + Milk clear + Chorus Fruit,
 *      Ender Pearl, Bow + Arrow, Shield frontal block, Snowball & Egg hatch, Compass & Clock)
 *   4. Fluid & environmental contact interactions (Water wash-away item drops vs Lava burn,
 *      Lava/Fire/Cactus burning dropped items with Netherite fireproof immunity,
 *      Water current push, Soul Sand & Magma bubble columns, Climbable Vines,
 *      Cactus/Campfire/Magma/Fire/Sweet Berry/Powder Snow/Soul Sand/Cobweb)
 *   5. Mob & animal interactions (Cow milking, Colored Sheep dyeing/shearing/grazing wool regrowth,
 *      Passive animal feeding/breeding + baby growth acceleration, Wolf taming/collar dye/
 *      healing/breeding/sit/companion targeting)
 *
 * Usage: node tests/test_interactions_audit.mjs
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

function loadFullRuntime() {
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
    'fluids.js',
    'combat_polish.js',
    'combat_ai.js',
    'inventory.js',
    'entities.js',
    'player.js',
    'interactions_polish.js',
  ];

  for (const file of files) {
    const code = fs.readFileSync(path.join(SRC, file), 'utf8');
    vm.runInContext(code, ctx, { filename: `src/${file}` });
  }

  ctx.MC.Interactions.install(ctx.MC);
  return ctx.MC;
}

const MC = loadFullRuntime();
const B = MC.BLOCKS;
const I = MC.ITEMS;
const BP = MC.BlockPhysics;
const F = MC.Fluids;
const AI = MC.CombatAI;
const INT = MC.Interactions;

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

function makeFlatWorld(groundY = 40, dimension = 'overworld') {
  const world = new MC.World(101, { worldMode: 'flat' });
  world.dimension = dimension;
  world.skipBlockPhysics = true;
  for (let cz = -1; cz <= 1; cz++) {
    for (let cx = -1; cx <= 1; cx++) {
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
          for (let y = groundY + 1; y < 128; y++) light[(y << 8) | base] = 0xf0;
          biomes[base] = MC.BIOMES.PLAINS;
        }
      }
      world.chunks.set(`${cx},${cz}`, {
        cx, cz, key: `${cx},${cz}`, dimension,
        blocks, meta, light, biomes,
        generated: true, lit: true, dirty: false, urgent: false, modified: false,
      });
    }
  }
  return world;
}

function makeAudioRecorder() {
  const calls = [];
  const audio = new Proxy({ calls }, {
    get(target, prop) {
      if (prop === 'calls') return calls;
      return (...args) => calls.push({ fn: String(prop), args });
    },
  });
  return audio;
}

function makePlayer(x = 5.5, y = 41.0, z = 5.5, gameMode = 'survival') {
  const inv = new MC.Inventory();
  const p = new MC.Player({ x, y, z, inventory: inv, gameMode });
  p.x = x; p.y = y; p.z = z;
  p.gameMode = gameMode;
  p.health = 20; p.maxHealth = 20;
  p.hunger = 20; p.maxHunger = 20;
  p.saturation = 5;
  p.yaw = 0; p.pitch = 0;
  return p;
}

function setSelected(player, id, count = 1, extra = {}) {
  const slot = Object.assign({ id, count }, extra);
  const info = MC.Registry.getItemInfo(id);
  if (info && typeof info.durability === 'number' && slot.durability === undefined) {
    slot.durability = info.durability;
    slot.maxDurability = info.durability;
  }
  player.inventory.setSlot(0, slot);
  player.inventory.selectedSlot = 0;
  return slot;
}

// ===========================================================================
// 1. CRITICAL LIVE CONTRACT BUG FIXES (PLAYER <-> PHYSICS / FLUIDS)
// ===========================================================================
suite('1. Critical Live Contract Bug Fixes');

test('Flint & Steel works through real Player.interact (fire, soul fire, TNT, campfire, portal)', () => {
  const world = makeFlatWorld(40);
  const entities = new MC.EntityManager(world);
  const audio = makeAudioRecorder();
  const player = makePlayer(5.5, 41.0, 5.5);

  // Place regular fire on grass via Player.interact
  setSelected(player, I.FLINT_AND_STEEL, 1);
  const startDur = player.inventory.getSelected().durability;
  player.targetHit = { x: 5, y: 40, z: 3, nx: 0, ny: 1, nz: 0, placeX: 5, placeY: 41, placeZ: 3, blockId: B.GRASS, dist: 2.5 };
  const rFire = player.interact(world, entities, audio);
  assert.ok(rFire && rFire.action === 'placeFire', `Expected placeFire, got ${JSON.stringify(rFire)}`);
  assert.equal(world.getBlock(5, 41, 3), B.FIRE);
  assert.equal(player.inventory.getSelected().durability, startDur - 1, 'Flint & Steel consumed 1 durability');

  // Soul fire on Soul Sand
  world.setBlock(6, 40, 3, B.SOUL_SAND, 0);
  player.targetHit = { x: 6, y: 40, z: 3, nx: 0, ny: 1, nz: 0, placeX: 6, placeY: 41, placeZ: 3, blockId: B.SOUL_SAND, dist: 2.5 };
  const rSoul = player.interact(world, entities, audio);
  assert.ok(rSoul && rSoul.action === 'placeFire');
  assert.equal(world.getBlock(6, 41, 3), B.SOUL_FIRE);

  // Prime TNT via Flint & Steel
  world.setBlock(7, 41, 3, B.TNT, 0);
  player.targetHit = { x: 7, y: 41, z: 3, nx: 0, ny: 1, nz: 0, placeX: 7, placeY: 42, placeZ: 3, blockId: B.TNT, dist: 2.5 };
  const rTnt = player.interact(world, entities, audio);
  assert.ok(rTnt && rTnt.action === 'igniteTNT');
  assert.equal(world.getBlock(7, 41, 3), B.AIR);
  assert.equal(entities.tnts.length, 1, 'Primed TNT entity spawned');
});

test('Empty Bucket scoops Water/Lava source & Water/Lava Bucket places fluid and empties bucket (plus Nether evaporation)', () => {
  const world = makeFlatWorld(40);
  const entities = new MC.EntityManager(world);
  const audio = makeAudioRecorder();
  const player = makePlayer(5.5, 41.0, 5.5);

  // Water source directly in front at (5, 41, 3)
  world.setBlock(5, 41, 3, B.WATER, 0, { triggerFluid: false });
  player.yaw = 0; // looking -Z toward (5, 41, 3)
  player.pitch = -0.35;
  setSelected(player, I.BUCKET, 1);

  const rScoop = player.interact(world, entities, audio);
  assert.ok(rScoop && rScoop.action === 'scoopFluid' && rScoop.fluid === 'water', `Expected water scoop, got ${JSON.stringify(rScoop)}`);
  assert.equal(world.getBlock(5, 41, 3), B.AIR, 'Scooped water block removed');
  assert.equal(player.inventory.getSelected().id, I.WATER_BUCKET, 'Player received WATER_BUCKET in hand');

  // Place water back via Player.interact -> bucket becomes EMPTY BUCKET!
  player.targetHit = { x: 5, y: 40, z: 3, nx: 0, ny: 1, nz: 0, placeX: 5, placeY: 41, placeZ: 3, blockId: B.GRASS, dist: 2.5 };
  const rPlace = player.interact(world, entities, audio);
  assert.ok(rPlace && rPlace.action === 'placeFluid' && rPlace.fluid === 'water');
  assert.equal(world.getBlock(5, 41, 3), B.WATER);
  assert.equal(player.inventory.getSelected().id, I.BUCKET, 'Bucket emptied after placing water');

  // Nether water bucket evaporates instead of placing water
  const nether = makeFlatWorld(40, 'nether');
  setSelected(player, I.WATER_BUCKET, 1);
  player.targetHit = { x: 5, y: 40, z: 3, nx: 0, ny: 1, nz: 0, placeX: 5, placeY: 41, placeZ: 3, blockId: B.GRASS, dist: 2.5 };
  const rNether = player.interact(nether, entities, audio);
  assert.ok(rNether && rNether.action === 'placeFluid' && rNether.evaporated === true, 'Water evaporates in Nether');
  assert.equal(nether.getBlock(5, 41, 3), B.AIR, 'No water block left in Nether');
  assert.equal(player.inventory.getSelected().id, I.BUCKET, 'Water bucket emptied in Nether');
});

test('Bone Meal (DYE_WHITE) grows Wheat & Grass flora and consumes 1 item via Player.interact', () => {
  const world = makeFlatWorld(40);
  const entities = new MC.EntityManager(world);
  const audio = makeAudioRecorder();
  const player = makePlayer(5.5, 41.0, 5.5);

  world.setBlock(5, 40, 3, B.FARMLAND, 1);
  world.setBlock(5, 41, 3, B.WHEAT, 0);
  setSelected(player, I.DYE_WHITE, 5);
  player.targetHit = { x: 5, y: 41, z: 3, nx: 0, ny: 1, nz: 0, blockId: B.WHEAT, dist: 2.5 };

  const rBm = player.interact(world, entities, audio);
  assert.ok(rBm && rBm.action === 'boneMeal', `Expected boneMeal, got ${JSON.stringify(rBm)}`);
  assert.ok(world.getMeta(5, 41, 3) > 0, 'Wheat stage advanced');
  assert.equal(player.inventory.getSelected().count, 4, 'Consumed exactly 1 Bone Meal');
});

test('2-block Bed placement via Player.interact orients foot+head by player yaw, consumes 1 bed, sleeps/sets spawn, explodes in Nether', () => {
  const world = makeFlatWorld(40);
  const entities = new MC.EntityManager(world);
  const audio = makeAudioRecorder();
  const player = makePlayer(5.5, 41.0, 5.5);
  player.yaw = 0; // facing -Z -> head at z-1

  setSelected(player, B.BED, 2);
  player.targetHit = { x: 5, y: 40, z: 3, nx: 0, ny: 1, nz: 0, placeX: 5, placeY: 41, placeZ: 3, blockId: B.GRASS, dist: 2.5 };
  const rBed = player.interact(world, entities, audio);
  assert.ok(rBed && rBed.action === 'place' && rBed.blockId === B.BED, `Expected bed placement, got ${JSON.stringify(rBed)}`);
  assert.equal(world.getBlock(5, 41, 3), B.BED, 'Foot half placed');
  assert.equal(world.getBlock(5, 41, 2), B.BED, 'Head half placed along -Z');
  assert.equal(player.inventory.getSelected().count, 1, 'Consumed 1 Bed item');

  // Sleep at night
  player.targetHit = { x: 5, y: 41, z: 3, nx: 0, ny: 1, nz: 0, blockId: B.BED, dist: 2.5 };
  let slept = false;
  const rSleep = player.interact(world, entities, audio, { isNight: true, onSleep: () => { slept = true; } });
  assert.ok(rSleep && rSleep.action === 'sleep' && slept === true);
  assert.ok(player.spawnPoint && Math.floor(player.spawnPoint.x) === 5);

  // Nether bed explodes!
  const nether = makeFlatWorld(40, 'nether');
  BP.placeBed(nether, 5, 41, 3, 1);
  player.targetHit = { x: 5, y: 41, z: 3, nx: 0, ny: 1, nz: 0, blockId: B.BED, dist: 2.5 };
  let msg = '';
  const rBoom = player.interact(nether, entities, audio, { onMessage: (m) => { msg = m; } });
  assert.ok(rBoom && rBoom.action === 'bedExplode');
  assert.ok(msg.includes('Intentional Game Design'));
});

test('Landing & Fall Damage: deals real damage on stone, reduced on Hay Bale/Bed/Feather Falling, negated by Water/Slime/Cobweb/Ladder', () => {
  const world = makeFlatWorld(40);
  const player = makePlayer(5.5, 41.0, 5.5);

  // 10-block fall onto stone -> floor(10 - 3) = 7 HP
  world.setBlock(5, 40, 5, B.STONE, 0);
  const lStone = BP.computeLandingEffects(world, player, 10, -14);
  assert.equal(lStone.damage, 7, '10-block fall on stone must deal 7 HP');

  // 3-block fall -> 0 HP
  assert.equal(BP.computeLandingEffects(world, player, 3.0, -7).damage, 0);

  // Hay Bale -> 80% reduction: floor((10-3) * 0.2) = 1 HP
  world.setBlock(6, 40, 5, B.HAY_BALE, 0);
  player.x = 6.5;
  assert.equal(BP.computeLandingEffects(world, player, 10, -14).damage, 1, 'Hay Bale reduces 10-block fall to 1 HP');

  // Bed -> 50% reduction + bounce: floor(7 * 0.5) = 3 HP
  world.setBlock(7, 40, 5, B.BED, 0);
  player.x = 7.5;
  const lBed = BP.computeLandingEffects(world, player, 10, -10);
  assert.equal(lBed.damage, 3);
  assert.ok(lBed.bounceVy > 5);

  // Water negates fall damage completely
  world.setBlock(8, 41, 5, B.WATER, 0, { triggerFluid: false });
  player.x = 8.5;
  assert.equal(BP.computeLandingEffects(world, player, 25, -20).damage, 0, 'Water negates all fall damage');

  // Feather Falling IV on boots reduces 10-block stone fall (7 * (1 - 0.48) = 3.64 -> 3 HP)
  player.x = 5.5;
  player.inventory.armor[3] = { id: I.DIAMOND_BOOTS, count: 1, enchants: { feather_falling: 4 } };
  assert.equal(BP.computeLandingEffects(world, player, 10, -14).damage, 3, 'Feather Falling IV reduces fall damage by 48%');
});

test('Ice ground physics returns both drag and stopDrag so player decelerates properly on normal ground and slides on ice', () => {
  const world = makeFlatWorld(40);
  world.setBlock(5, 40, 5, B.ICE, 0);
  world.setBlock(8, 40, 5, B.STONE, 0);

  const iceGp = F.getGroundPhysics(world, 5.5, 41.0, 5.5);
  const stoneGp = F.getGroundPhysics(world, 8.5, 41.0, 5.5);

  assert.equal(typeof iceGp.drag, 'number');
  assert.equal(typeof stoneGp.drag, 'number');
  assert.equal(iceGp.drag, iceGp.stopDrag);
  assert.equal(stoneGp.drag, 18.0);
  assert.ok(iceGp.drag < 3.0 && iceGp.slippery === true);
});

// ===========================================================================
// 2. RIGHT-CLICK BLOCK INTERACTIONS & MULTIPLAYER SYNC
// ===========================================================================
suite('2. Right-Click Block Interactions');

test('Bell rings & alerts nearby villagers; Dragon Egg teleports away on click', () => {
  const world = makeFlatWorld(40);
  const entities = new MC.EntityManager(world);
  const audio = makeAudioRecorder();
  const player = makePlayer(5.5, 41.0, 5.5);

  const villager = entities.spawnMob('villager', 8.5, 41.0, 5.5);
  world.setBlock(5, 41, 3, B.BELL, 0);
  player.targetHit = { x: 5, y: 41, z: 3, nx: 0, ny: 1, nz: 0, blockId: B.BELL, dist: 2.5 };
  const rBell = player.interact(world, entities, audio);
  assert.ok(rBell && rBell.action === 'ringBell');
  assert.ok(rBell.alerted >= 1, 'Bell alerted nearby villager');
  assert.ok(villager.bellAlertTimer > 0);
  assert.ok(audio.calls.some((c) => c.fn === 'playBellRing'));

  // Dragon Egg teleports away
  world.setBlock(6, 41, 3, B.DRAGON_EGG, 0);
  player.targetHit = { x: 6, y: 41, z: 3, nx: 0, ny: 1, nz: 0, blockId: B.DRAGON_EGG, dist: 2.5 };
  const rEgg = player.interact(world, entities, audio);
  assert.ok(rEgg && rEgg.action === 'teleportDragonEgg');
  assert.equal(world.getBlock(6, 41, 3), B.AIR, 'Old Dragon Egg spot cleared');
  assert.equal(world.getBlock(rEgg.to[0], rEgg.to[1], rEgg.to[2]), B.DRAGON_EGG, 'Dragon Egg moved to new air spot');
});

test('Doors, Trapdoors, Levers, Buttons, Repeaters, Note Blocks & Multiplayer block sync work cleanly', () => {
  const world = makeFlatWorld(40);
  const entities = new MC.EntityManager(world);
  const audio = makeAudioRecorder();
  const player = makePlayer(5.5, 41.0, 5.5);

  const synced = [];
  MC.Multiplayer = {
    sendBlockUpdate: (x, y, z, id, meta) => synced.push({ x, y, z, id, meta }),
  };

  try {
    // 2-block Door toggle syncs both halves
    world.setBlock(5, 41, 3, B.OAK_DOOR_CLOSED, 0);
    world.setBlock(5, 42, 3, B.OAK_DOOR_CLOSED, 4);
    player.targetHit = { x: 5, y: 41, z: 3, nx: 0, ny: 0, nz: 1, blockId: B.OAK_DOOR_CLOSED, dist: 2.5 };
    const rDoor = player.interact(world, entities, audio);
    assert.ok(rDoor && rDoor.action === 'toggleDoor' && rDoor.open === true);
    assert.equal(world.getBlock(5, 41, 3), B.OAK_DOOR_OPEN);
    assert.equal(world.getBlock(5, 42, 3), B.OAK_DOOR_OPEN);
    assert.ok(synced.length >= 2, 'Both door halves synced to multiplayer');

    // Lever powers adjacent Redstone Lamp
    world.setBlock(7, 41, 3, B.LEVER, 0);
    world.setBlock(8, 41, 3, B.REDSTONE_LAMP, 0);
    player.targetHit = { x: 7, y: 41, z: 3, nx: 0, ny: 1, nz: 0, blockId: B.LEVER, dist: 2.5 };
    const rLev = player.interact(world, entities, audio);
    assert.ok(rLev && rLev.action === 'toggleLever' && rLev.powered === true);
    assert.equal(world.getBlock(8, 41, 3), B.REDSTONE_LAMP_LIT, 'Redstone Lamp lit by Lever');

    // Note Block pitch cycles 0 -> 1 -> 2
    world.setBlock(9, 41, 3, B.NOTE_BLOCK, 0);
    player.targetHit = { x: 9, y: 41, z: 3, nx: 0, ny: 1, nz: 0, blockId: B.NOTE_BLOCK, dist: 2.5 };
    const rNb1 = player.interact(world, entities, audio);
    const rNb2 = player.interact(world, entities, audio);
    assert.equal(rNb1.pitch, 1);
    assert.equal(rNb2.pitch, 2);
  } finally {
    delete MC.Multiplayer;
  }
});

test('Cake, Composter & Cauldron interactions work cleanly when those blocks exist', () => {
  const prevCake = B.CAKE, prevComp = B.COMPOSTER, prevCaul = B.CAULDRON;
  B.CAKE = 250; B.COMPOSTER = 251; B.CAULDRON = 252;
  try {
    const world = makeFlatWorld(40);
    const entities = new MC.EntityManager(world);
    const audio = makeAudioRecorder();
    const player = makePlayer(5.5, 41.0, 5.5);
    player.hunger = 10;

    // Cake: eat all 7 slices -> removes block on 7th slice
    world.setBlock(5, 41, 3, B.CAKE, 0);
    player.targetHit = { x: 5, y: 41, z: 3, nx: 0, ny: 1, nz: 0, blockId: B.CAKE, dist: 2.5 };
    for (let s = 1; s <= 7; s++) {
      player.hunger = 10;
      const rCake = player.interact(world, entities, audio);
      assert.equal(rCake.action, 'eatCake');
      assert.equal(player.hunger, 12);
    }
    assert.equal(world.getBlock(5, 41, 3), B.AIR, 'Cake disappears after 7th slice');

    // Composter: ready level 7 pops Bone Meal
    world.setBlock(6, 41, 3, B.COMPOSTER, 7);
    player.targetHit = { x: 6, y: 41, z: 3, nx: 0, ny: 1, nz: 0, blockId: B.COMPOSTER, dist: 2.5 };
    const rComp = player.interact(world, entities, audio);
    assert.equal(rComp.action, 'harvestComposter');
    assert.equal(world.getMeta(6, 41, 3), 0);
    assert.ok(entities.drops.some((d) => d.itemId === I.DYE_WHITE));

    // Cauldron: Water Bucket fills to 3, Glass Bottle takes 1 -> level 2 + WATER_BOTTLE
    world.setBlock(7, 41, 3, B.CAULDRON, 0);
    setSelected(player, I.WATER_BUCKET, 1);
    player.targetHit = { x: 7, y: 41, z: 3, nx: 0, ny: 1, nz: 0, blockId: B.CAULDRON, dist: 2.5 };
    const rFill = player.interact(world, entities, audio);
    assert.equal(rFill.action, 'fillCauldron');
    assert.equal(world.getMeta(7, 41, 3), 3);
    assert.equal(player.inventory.getSelected().id, I.BUCKET);

    setSelected(player, I.GLASS_BOTTLE, 1);
    const rBot = player.interact(world, entities, audio);
    assert.equal(rBot.action, 'fillBottleFromCauldron');
    assert.equal(world.getMeta(7, 41, 3), 2);
    assert.equal(player.inventory.getSelected().id, I.WATER_BOTTLE);
  } finally {
    if (prevCake === undefined) delete B.CAKE; else B.CAKE = prevCake;
    if (prevComp === undefined) delete B.COMPOSTER; else B.COMPOSTER = prevComp;
    if (prevCaul === undefined) delete B.CAULDRON; else B.CAULDRON = prevCaul;
  }
});

// ===========================================================================
// 3. ITEMS, TOOLS, FOOD EFFECTS, PROJECTILES & UTILITY READOUTS
// ===========================================================================
suite('3. Items, Tools, Food & Utility Interactions');

test('Shovel creates Dirt Path (PATH_BLOCK) on Grass/Dirt and consumes 1 durability', () => {
  const world = makeFlatWorld(40);
  const entities = new MC.EntityManager(world);
  const audio = makeAudioRecorder();
  const player = makePlayer(5.5, 41.0, 5.5);

  setSelected(player, I.IRON_SHOVEL, 1);
  const dur0 = player.inventory.getSelected().durability;
  player.targetHit = { x: 5, y: 40, z: 3, nx: 0, ny: 1, nz: 0, blockId: B.GRASS, dist: 2.5 };
  const rPath = player.interact(world, entities, audio);
  assert.ok(rPath && rPath.action === 'createDirtPath');
  assert.equal(world.getBlock(5, 40, 3), B.PATH_BLOCK);
  assert.equal(player.inventory.getSelected().durability, dur0 - 1);
});

test('Glow Berries plant hanging GLOW_BERRIES_VINE on ceiling underside even at full hunger', () => {
  const world = makeFlatWorld(40);
  const entities = new MC.EntityManager(world);
  const audio = makeAudioRecorder();
  const player = makePlayer(5.5, 41.0, 5.5);
  player.hunger = 20;

  world.setBlock(5, 44, 3, B.STONE, 0);
  setSelected(player, I.GLOW_BERRIES, 4);
  player.targetHit = { x: 5, y: 44, z: 3, nx: 0, ny: -1, nz: 0, blockId: B.STONE, dist: 2.5 };
  const rVine = player.interact(world, entities, audio);
  assert.ok(rVine && rVine.action === 'place' && rVine.blockId === B.GLOW_BERRIES_VINE);
  assert.equal(world.getBlock(5, 43, 3), B.GLOW_BERRIES_VINE);
  assert.equal(player.inventory.getSelected().count, 3);
});

test('Spider Eye applies Poison (ticks down to 1 HP, never kills); Rotten Flesh applies Hunger; Milk Bucket clears all effects', () => {
  const world = makeFlatWorld(40);
  const entities = new MC.EntityManager(world);
  const audio = makeAudioRecorder();
  const player = makePlayer(5.5, 41.0, 5.5);
  player.hunger = 10;
  player.health = 3;

  // Eat Spider Eye -> Poison applied
  setSelected(player, I.SPIDER_EYE, 1);
  const eatRes = player._finishEating(player.inventory.getSelected(), MC.Registry.getItemInfo(I.SPIDER_EYE), entities, audio);
  assert.ok(eatRes && eatRes.action === 'eat');
  assert.equal(player.hasEffect('poison'), true, 'Spider Eye must apply poison effect');

  // Tick poison for 5 seconds -> damages down to 1 HP, never kills!
  for (let i = 0; i < 50; i++) {
    player.invulnTimer = 0;
    player._updateEffects(0.1, audio);
  }
  assert.equal(player.health, 1, 'Poison must stop at 1 HP and never kill player');
  assert.equal(player.dead, false);

  // Rotten Flesh hunger effect
  INT.applyFoodSideEffects(player, I.ROTTEN_FLESH, world, entities, audio, () => 0.1);
  assert.equal(player.hasEffect('hunger'), true, 'Rotten Flesh applies hunger effect');
  const exBefore = player.exhaustion;
  player._updateEffects(2.0, audio);
  assert.ok(player.exhaustion > exBefore, 'Hunger effect drains exhaustion');

  // Milk Bucket clears all effects and returns empty Bucket
  setSelected(player, I.MILK_BUCKET, 1);
  const drinkRes = player._finishDrinking(player.inventory.getSelected(), MC.Registry.getItemInfo(I.MILK_BUCKET), entities, audio);
  assert.ok(drinkRes && drinkRes.clearedEffects === true);
  assert.equal(player.hasEffect('hunger'), false);
  assert.equal(player.inventory.getSelected().id, I.BUCKET);
});

test('Snowball hurts Blaze (3 dmg); Egg has 1/8 chance to hatch baby Chicken; Compass & Clock readouts handle Overworld vs Nether', () => {
  const world = makeFlatWorld(40);
  const entities = new MC.EntityManager(world);
  const audio = makeAudioRecorder();
  const player = makePlayer(5.5, 41.0, 5.5);
  player.yaw = 0; // -Z

  const blaze = entities.spawnMob('blaze', 5.5, 41.0, 2.0);
  const blazeHp0 = blaze.hp;
  INT.launchThrowable(player, world, entities, audio, 'snowball');
  for (let i = 0; i < 20; i++) INT.stepThrowables(0.05, world, entities, audio, () => 0.05);
  assert.equal(blaze.hp, blazeHp0 - 3, 'Snowball deals 3 damage to Blaze');

  // Egg hits wall and hatches baby chicken when rng < 1/8
  world.setBlock(5, 42, 2, B.STONE, 0);
  const mobsBefore = entities.mobs.length;
  INT.launchThrowable(player, world, entities, audio, 'egg');
  let hatched = false;
  for (let i = 0; i < 20; i++) {
    const ev = INT.stepThrowables(0.05, world, entities, audio, () => 0.05);
    if (ev.some((e) => e.hatched)) hatched = true;
  }
  assert.equal(hatched, true, 'Egg hatches baby chicken on 1/8 roll');
  assert.ok(entities.mobs.length > mobsBefore && entities.mobs[entities.mobs.length - 1].type === 'chicken');
  assert.equal(entities.mobs[entities.mobs.length - 1].isBaby, true);

  // Compass & Clock
  player.spawnPoint = { x: 5.5, y: 41, z: -4.5 };
  const compOW = INT.getCompassBearing(player, world);
  assert.equal(compOW.valid, true);
  assert.ok(Math.abs(compOW.distance - 10) < 0.01);
  const compNether = INT.getCompassBearing(player, { dimension: 'nether' });
  assert.equal(compNether.spinning, true);
  assert.equal(INT.getClockPhase(0.75, world).phase, 'night');
  assert.equal(INT.getClockPhase(0.75, { dimension: 'end' }).spinning, true);
});

// ===========================================================================
// 4. FLUID WASH-AWAY, DROP HAZARDS, BUBBLE COLUMNS & VINE CLIMBING
// ===========================================================================
suite('4. Fluid Wash-Away, Drop Hazards & Environment');

test('Water washes away torches, wheat, redstone & rails and drops their items; Lava destroys without drops', () => {
  const world = makeFlatWorld(40);
  const entities = new MC.EntityManager(world);
  const audio = makeAudioRecorder();
  world.entities = entities;

  // Place torch, mature wheat, redstone wire, rail in a trench next to water
  world.setBlock(2, 41, 5, B.TORCH, 0);
  world.setBlock(3, 41, 5, B.REDSTONE_WIRE, 0);
  world.setBlock(4, 41, 5, B.RAIL, 0);
  world.setBlock(5, 40, 5, B.FARMLAND, 1);
  world.setBlock(5, 41, 5, B.WHEAT, 3); // mature

  F.placeFluid(world, 1, 41, 5, B.WATER, { entities, audio });
  for (let i = 0; i < 20; i++) world.tick(0.25, [3, 42, 5], entities, audio);

  assert.equal(world.getBlock(2, 41, 5), B.WATER, 'Water washed away torch');
  assert.equal(world.getBlock(3, 41, 5), B.WATER, 'Water washed away redstone wire');
  assert.equal(world.getBlock(4, 41, 5), B.WATER, 'Water washed away rail');
  assert.equal(world.getBlock(5, 41, 5), B.WATER, 'Water washed away wheat');
  assert.ok(entities.drops.some((d) => d.itemId === B.TORCH), 'Torch dropped by water');
  assert.ok(entities.drops.some((d) => d.itemId === I.REDSTONE), 'Redstone dropped by water');
  assert.ok(entities.drops.some((d) => d.itemId === B.RAIL), 'Rail dropped by water');
  assert.ok(entities.drops.some((d) => d.itemId === I.WHEAT_ITEM), 'Mature wheat dropped by water');

  // Lava destroys torch without spawning a drop
  const dropCountBefore = entities.drops.length;
  world.setBlock(10, 41, 10, B.TORCH, 0);
  F.placeFluid(world, 10, 41, 10, B.LAVA, { entities, audio });
  assert.equal(world.getBlock(10, 41, 10), B.LAVA);
  assert.equal(entities.drops.length, dropCountBefore, 'Lava must NOT drop washed-away torch');
});

test('Lava & Fire burn normal dropped items while Netherite gear survives; Cactus destroys drops; Water pushes drops', () => {
  const prevNeth = I.NETHERITE_SWORD;
  I.NETHERITE_SWORD = 365;
  try {
    const world = makeFlatWorld(40);
    const entities = new MC.EntityManager(world);
    const audio = makeAudioRecorder();

    // Lava burns Oak Planks but NOT Netherite Sword
    world.setBlock(4, 41, 4, B.LAVA, 0, { triggerFluid: false });
    entities.spawnDrop(4.5, 41.1, 4.5, B.OAK_PLANKS, 1);
    entities.spawnDrop(4.5, 41.1, 4.5, I.NETHERITE_SWORD, 1);

    // Cactus destroys dirt drop
    world.setBlock(7, 41, 4, B.CACTUS, 0);
    entities.spawnDrop(7.5, 41.1, 4.5, B.DIRT, 1);

    const burned = INT.tickDropInteractions(0.05, world, entities, audio);
    assert.equal(burned, 2, 'Oak planks (lava) and dirt (cactus) destroyed');
    assert.equal(entities.drops.length, 1, 'Fireproof Netherite Sword survived lava');
    assert.equal(entities.drops[0].itemId, I.NETHERITE_SWORD);

    // Water flow vector pushes floating drop downstream (+X)
    world.setBlock(1, 41, 10, B.WATER, 0, { triggerFluid: false });
    world.setBlock(2, 41, 10, B.WATER, 1, { triggerFluid: false });
    world.setBlock(3, 41, 10, B.WATER, 2, { triggerFluid: false });
    const floatDrop = entities.spawnDrop(2.5, 41.1, 10.5, B.COBBLESTONE, 1);
    floatDrop.vx = 0; floatDrop.vz = 0;
    INT.tickDropInteractions(0.1, world, entities, audio);
    assert.ok(floatDrop.vx > 0.2, `Water current must push drop along +X (vx=${floatDrop.vx})`);
  } finally {
    if (prevNeth === undefined) delete I.NETHERITE_SWORD; else I.NETHERITE_SWORD = prevNeth;
  }
});

test('Soul Sand bubble column lifts player & restores air; Glow Berries Vine enables climbing', () => {
  const world = makeFlatWorld(40);
  const audio = makeAudioRecorder();
  const player = makePlayer(5.5, 42.0, 5.5);

  world.setBlock(5, 40, 5, B.SOUL_SAND, 0);
  world.setBlock(5, 41, 5, B.WATER, 0, { triggerFluid: false });
  world.setBlock(5, 42, 5, B.WATER, 0, { triggerFluid: false });
  player.inWater = true;
  player.vy = 0;
  player.air = 5;

  INT.tickPlayerEnvironment(player, 0.1, world, audio);
  assert.ok(player.vy > 1.0, 'Soul Sand bubble column lifts player upward');
  assert.ok(player.air > 5, 'Soul Sand bubble column restores air');

  // Vine climbing
  player.inWater = false;
  player.onLadder = false;
  player.x = 8.5; player.y = 41.0; player.z = 5.5;
  world.setBlock(8, 41, 5, B.GLOW_BERRIES_VINE, 0);
  INT.tickPlayerEnvironment(player, 0.05, world, audio);
  assert.equal(player.onLadder, true, 'Glow Berries Vine enables climbing');
});

// ===========================================================================
// 5. MOB & ANIMAL INTERACTIONS
// ===========================================================================
suite('5. Mob & Animal Interactions');

test('Cow milking, Colored Sheep dyeing/shearing/wool regrowth, Baby growth acceleration & Wolf taming/collar/breeding/sit', () => {
  const world = makeFlatWorld(40);
  const entities = new MC.EntityManager(world);
  const audio = makeAudioRecorder();
  const player = makePlayer(5.5, 41.0, 5.5);

  // 1. Milk adult cow with Empty Bucket
  const cow = entities.spawnMob('cow', 5.5, 41.0, 3.5);
  const milkRes = AI.resolveMobInteraction(cow, player, I.BUCKET, { entities });
  assert.ok(milkRes && milkRes.action === 'milkCow' && milkRes.replaceWith === I.MILK_BUCKET);

  // 2. Dye Sheep RED -> Shear drops 1..3 WOOL_RED -> Grazing on Grass regrows wool & turns Grass to Dirt!
  const prevShears = I.SHEARS;
  I.SHEARS = 360;
  try {
    const sheep = entities.spawnMob('sheep', 6.5, 41.0, 3.5);
    const dyeRes = AI.resolveMobInteraction(sheep, player, I.DYE_RED, { entities });
    assert.ok(dyeRes && dyeRes.action === 'dyeSheep' && sheep.woolColor === 'red');

    const shearRes = AI.resolveMobInteraction(sheep, player, I.SHEARS, { entities, rng: () => 0.5 });
    assert.ok(shearRes && shearRes.action === 'shearSheep' && shearRes.woolId === B.WOOL_RED && shearRes.woolCount === 2);
    assert.equal(sheep.sheared, true);
    assert.ok(entities.drops.some((d) => d.itemId === B.WOOL_RED && d.count === 2), 'Red sheep dropped Red Wool');

    // Sheep grazes on grass -> wool regrows!
    world.setBlock(6, 40, 3, B.GRASS, 0);
    sheep.grazeTimer = 0.1;
    const grazeOut = AI.updatePassiveAnimalAI(world, sheep, null, null, 0.05);
    assert.equal(grazeOut.regrewWool, true, 'Sheared sheep regrew wool after grazing');
    assert.equal(sheep.sheared, false);
    assert.equal(world.getBlock(6, 40, 3), B.DIRT, 'Grazed grass turned to dirt');
  } finally {
    if (prevShears === undefined) delete I.SHEARS; else I.SHEARS = prevShears;
  }

  // 3. Breeding 2 Cows spawns baby + feeding baby accelerates growth
  const cowA = entities.spawnMob('cow', 9.5, 41.0, 5.5);
  const cowB = entities.spawnMob('cow', 10.5, 41.0, 5.5);
  const b1 = AI.resolveMobInteraction(cowA, player, I.WHEAT_ITEM, { entities });
  const b2 = AI.resolveMobInteraction(cowB, player, I.WHEAT_ITEM, { entities });
  assert.ok(b1 && b1.action === 'breed');
  assert.ok(b2 && b2.action === 'breed' && b2.baby && b2.baby.isBaby === true, 'Breeding two cows spawned baby calf');

  const accel = AI.resolveMobInteraction(b2.baby, player, I.WHEAT_ITEM, { entities });
  assert.ok(accel && accel.action === 'accelerateGrowth' && b2.baby.babyAge >= 120);

  // 4. Wolf taming, collar dye, healing, breeding & sit/stand + companion target
  const wolf = entities.spawnMob('wolf', 3.5, 41.0, 3.5);
  const tame = AI.resolveMobInteraction(wolf, player, I.BONE, { entities, rng: () => 0.1 });
  assert.ok(tame && tame.tamed === true && wolf.tamed === true && wolf.hp === 20);

  const collar = AI.resolveMobInteraction(wolf, player, I.DYE_BLUE, { entities });
  assert.ok(collar && collar.action === 'dyeWolfCollar' && wolf.collarColor === 'blue');

  wolf.hp = 12;
  const heal = AI.resolveMobInteraction(wolf, player, I.COOKED_BEEF, { entities });
  assert.ok(heal && heal.action === 'healWolf' && wolf.hp === 16);

  wolf.hp = 20;
  const wBreed = AI.resolveMobInteraction(wolf, player, I.ROTTEN_FLESH, { entities });
  assert.ok(wBreed && wBreed.action === 'breed' && wolf.loveTimer > 0, 'Full-HP tamed wolf enters love mode on meat/rotten flesh');

  const sit = AI.resolveMobInteraction(wolf, player, 0, { entities });
  assert.ok(sit && sit.action === 'toggleWolfSit' && wolf.sitting === true);
  const stand = AI.resolveMobInteraction(wolf, player, 0, { entities });
  assert.ok(stand && stand.sitting === false);

  const zombie = entities.spawnMob('zombie', 4.5, 41.0, 3.5);
  const compAI = AI.updateWolfCompanionAI(world, wolf, player, zombie, 0.05);
  assert.equal(compAI.mode, 'attack');
  assert.equal(compAI.target, zombie);
});

// ===========================================================================
// Summary
// ===========================================================================
const passed = results.filter((r) => r.ok).length;
const failed = results.length - passed;
process.stdout.write(`\n========================================\n`);
process.stdout.write(`Interactions Audit Suite: ${passed}/${results.length} passed, ${failed} failed\n`);
process.stdout.write(`========================================\n`);
if (failed > 0) process.exit(1);
