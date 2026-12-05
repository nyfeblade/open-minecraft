#!/usr/bin/env node
/**
 * OpenVoxel — Authentic Java Edition Fire Mechanics Test Suite
 *
 * Tests MC.Fire (src/fire.js) loaded alongside real src/registry.js block/item IDs:
 *   1. Flammability table & Registry light level verification
 *   2. Flint & Steel ignition (solid blocks, TNT, Obsidian portal, Campfire, Soul Sand) & punch extinguish
 *   3. Fire lifecycle: support check, natural burnout (~6-15s on Stone), eternal burn on Netherrack/Soul Sand
 *   4. Fire spread, block consumption (Logs/Planks/Leaves/Wool), Stone/Obsidian/Chest immunity, TNT ignition & Multiplayer callback
 *   5. Water & Rain extinguishing (including roof shelter, Netherrack rain immunity & Nether dimension)
 *   6. Lava fire sparks near flammable blocks (and non-flammable stone safety)
 *   7. Player & Mob burning (1 HP/sec Survival, 0 Creative, Fire Resistance, Nether mob immunity, water/rain extinguish, cooked drops, HUD overlay)
 *   8. Ambient smoke/ember particles, throttled crackle SFX & active fire performance cap
 *
 * Usage: node tests/test_fire.mjs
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

function makeSeededRng(seed) {
  let s = (seed >>> 0) || 1;
  return function () {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };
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
  };
  sandbox.window = sandbox;
  sandbox.self = sandbox;
  sandbox.globalThis = sandbox;
  sandbox.MC = {};

  vm.createContext(sandbox);
  for (const file of ['registry.js', 'fire.js']) {
    const code = fs.readFileSync(path.join(SRC, file), 'utf8');
    vm.runInContext(code, sandbox, { filename: file });
  }
  return sandbox.MC;
}

function createMockWorld(MC, opts = {}) {
  const B = MC.BLOCKS;
  const blocks = new Map();
  const metas = new Map();
  const key = (x, y, z) => `${Math.floor(x)},${Math.floor(y)},${Math.floor(z)}`;

  const world = {
    dimension: opts.dimension || 'overworld',
    weather: opts.weather || 'clear',
    portalActivatedAt: null,
    allowPortal: !!opts.allowPortal,
    getBlock(x, y, z) {
      if (y < 0 || y >= 128) return 0;
      return blocks.get(key(x, y, z)) || 0;
    },
    getMeta(x, y, z) {
      if (y < 0 || y >= 128) return 0;
      return metas.get(key(x, y, z)) || 0;
    },
    setBlock(x, y, z, id, metaOrOpts) {
      if (y < 0 || y >= 128) return false;
      const k = key(x, y, z);
      if (id === 0) blocks.delete(k);
      else blocks.set(k, id);
      const m = typeof metaOrOpts === 'number' ? (metaOrOpts & 255) : 0;
      if (m === 0) metas.delete(k);
      else metas.set(k, m);
      return true;
    },
    setMeta(x, y, z, meta) {
      if (y < 0 || y >= 128) return false;
      metas.set(key(x, y, z), meta & 255);
      return true;
    },
    isSolid(x, y, z) {
      const id = this.getBlock(x, y, z);
      if (!id || id === B.AIR || id === B.WATER || id === B.LAVA || id === B.FIRE || id === B.SOUL_FIRE) {
        return false;
      }
      const info = MC.Registry && MC.Registry.getBlockInfo ? MC.Registry.getBlockInfo(id) : null;
      return info ? !!info.solid : true;
    },
    getChunk() {
      return { generated: true };
    },
    tryActivatePortal(px, py, pz) {
      if (!this.allowPortal) return false;
      this.portalActivatedAt = [px, py, pz];
      this.setBlock(px, py, pz, B.PORTAL, 0);
      return true;
    },
    fill(x0, y0, z0, x1, y1, z1, id, meta = 0) {
      for (let x = x0; x <= x1; x++) {
        for (let y = y0; y <= y1; y++) {
          for (let z = z0; z <= z1; z++) {
            this.setBlock(x, y, z, id, meta);
          }
        }
      }
    }
  };
  return world;
}

function createMockGame(MC, opts = {}) {
  const sfxLog = [];
  const blockChanges = [];
  const tnts = [];
  const particles = [];

  const audio = {
    playFlint() { sfxLog.push({ type: 'flint' }); },
    playFizz() { sfxLog.push({ type: 'fizz' }); },
    playFuse() { sfxLog.push({ type: 'fuse' }); },
    playPortal() { sfxLog.push({ type: 'portal' }); },
    playHurt() { sfxLog.push({ type: 'hurt' }); },
    playMobHurt() { sfxLog.push({ type: 'mobHurt' }); },
    playBreakTool() { sfxLog.push({ type: 'breakTool' }); },
    playCampfireCrackle(x, y, z) { sfxLog.push({ type: 'crackle', x, y, z }); },
  };

  const entities = {
    mobs: opts.mobs || [],
    particles,
    spawnTNT(x, y, z, fuse) {
      const ent = { x, y, z, fuse };
      tnts.push(ent);
      return ent;
    },
    spawnSmoke(x, y, z) {
      particles.push({ kind: 'smoke', x, y, z });
    },
    spawnFizz(x, y, z) {
      particles.push({ kind: 'fizz', x, y, z });
    },
    spawnTorchFlame(x, y, z) {
      particles.push({ kind: 'ember', x, y, z });
    },
    damageMob(mob, dmg) {
      mob.hp = Math.max(0, mob.hp - dmg);
      mob.hurtFlash = 1.0;
      mob.damageCount = (mob.damageCount || 0) + 1;
      sfxLog.push({ type: 'mobHurt', mobType: mob.type, dmg });
      if (mob.hp <= 0) mob.alive = false;
    }
  };

  const flintItem = { id: MC.ITEMS.FLINT_AND_STEEL, count: 1, durability: 64 };
  const player = Object.assign({
    x: 0.5,
    y: 10,
    z: 0.5,
    halfW: 0.3,
    height: 1.8,
    health: 20,
    maxHealth: 20,
    dead: false,
    gameMode: 'survival',
    fireTicks: 0,
    burnTimer: 0,
    inWater: false,
    inLava: false,
    inFire: false,
    effects: {},
    damageCount: 0,
    hasEffect(name) { return !!this.effects[name]; },
    damage(dmg, source) {
      this.health = Math.max(0, this.health - dmg);
      this.damageCount++;
      this.lastDamageSource = source;
      if (this.health <= 0) this.dead = true;
    },
    inventory: {
      selected: flintItem,
      getSelected() { return this.selected; },
      damageSelectedTool(amount) {
        if (!this.selected) return { broken: false };
        this.selected.durability -= amount;
        const broken = this.selected.durability <= 0;
        if (broken) this.selected = null;
        return { broken };
      }
    }
  }, opts.player || {});

  return {
    weather: opts.weather || 'clear',
    gamerules: Object.assign({ doFireTick: true }, opts.gamerules || {}),
    player,
    entities,
    audio,
    sfxLog,
    blockChanges,
    tnts,
    particles,
    random: opts.random || makeSeededRng(opts.seed || 1337),
    onBlockChange(x, y, z, id, meta) {
      blockChanges.push({ x, y, z, id, meta });
    },
    igniteTNT(x, y, z, fuse) {
      return entities.spawnTNT(x, y, z, fuse);
    }
  };
}

// =========================================================================
// Run Tests
// =========================================================================

const MC = loadRuntime();
const B = MC.BLOCKS;
const I = MC.ITEMS;

suite('1. Flammability Table & Registry');

await test('MC.Fire exports required API surface and FIRE emits light level 15', () => {
  assert.ok(MC.Fire, 'MC.Fire should exist');
  for (const fn of [
    'getFlammability', 'isFlammable', 'isEternalFireBase',
    'tickWorld', 'useFlintAndSteel', 'extinguishAt',
    'tickPlayer', 'tickMobs', 'getCookedDrop',
    'renderPlayerFireOverlay', 'tickAmbience'
  ]) {
    assert.equal(typeof MC.Fire[fn], 'function', `MC.Fire.${fn} must be a function`);
  }
  const fireInfo = MC.Registry.getBlockInfo(B.FIRE);
  assert.equal(fireInfo.light, 15, 'FIRE should emit light level 15 in src/registry.js');
  const soulInfo = MC.Registry.getBlockInfo(B.SOUL_FIRE);
  assert.equal(soulInfo.light, 10, 'SOUL_FIRE should emit light level 10 in src/registry.js');
});

await test('Authentic Java Edition flammability categories match real MC.BLOCKS IDs', () => {
  // High flammability
  for (const id of [
    B.WOOL, B.WOOL_RED, B.WOOL_CYAN,
    B.OAK_LEAVES, B.BIRCH_LEAVES, B.SPRUCE_LEAVES, B.JUNGLE_LEAVES, B.ACACIA_LEAVES, B.CHERRY_LEAVES,
    B.TALL_GRASS, B.POPPY, B.DANDELION, B.HAY_BALE, B.CARPET, B.CARPET_RED, B.BOOKSHELF, B.TNT
  ]) {
    assert.equal(MC.Fire.isFlammable(id), true, `Expected block ${id} to be flammable`);
  }
  assert.equal(MC.Fire.getFlammability(B.TNT).isTNT, true, 'TNT should be flagged isTNT');
  assert.ok(MC.Fire.getFlammability(B.OAK_LEAVES).flammability > MC.Fire.getFlammability(B.OAK_PLANKS).flammability);
  assert.ok(MC.Fire.getFlammability(B.OAK_PLANKS).flammability > MC.Fire.getFlammability(B.OAK_LOG).flammability);

  // Medium flammability
  for (const id of [
    B.OAK_LOG, B.BIRCH_LOG, B.SPRUCE_LOG, B.JUNGLE_LOG, B.ACACIA_LOG, B.CHERRY_LOG,
    B.OAK_PLANKS, B.BIRCH_PLANKS, B.SPRUCE_PLANKS, B.OAK_FENCE, B.OAK_STAIRS, B.OAK_SLAB
  ]) {
    assert.equal(MC.Fire.isFlammable(id), true, `Expected wood block ${id} to be flammable`);
  }

  // Non-flammable (including chests, furnaces, crafting tables, nether wood)
  for (const id of [
    B.STONE, B.COBBLESTONE, B.DIRT, B.GRASS, B.SAND, B.OBSIDIAN, B.GLASS,
    B.IRON_BLOCK, B.GOLD_BLOCK, B.DIAMOND_BLOCK, B.CHEST, B.FURNACE, B.CRAFTING_TABLE,
    B.NETHERRACK, B.CRIMSON_STEM, B.WARPED_STEM, B.CRIMSON_PLANKS, B.WARPED_PLANKS
  ]) {
    assert.equal(MC.Fire.isFlammable(id), false, `Expected block ${id} to be NON-flammable`);
  }

  // Eternal fire bases
  assert.equal(MC.Fire.isEternalFireBase(B.NETHERRACK, B.FIRE), true);
  assert.equal(MC.Fire.isEternalFireBase(B.SOUL_SAND, B.SOUL_FIRE), true);
  assert.equal(MC.Fire.isEternalFireBase(B.STONE, B.FIRE), false);
});

suite('2. Flint & Steel Ignition & Punch Extinguishing');

await test('useFlintAndSteel ignites solid blocks, registers fire, syncs block change, and consumes durability', () => {
  const world = createMockWorld(MC);
  const game = createMockGame(MC);
  world.setBlock(5, 10, 5, B.STONE);

  const res = MC.Fire.useFlintAndSteel(world, game, { x: 5, y: 10, z: 5 }, { x: 0, y: 1, z: 0 });
  assert.ok(res && res.ok, 'useFlintAndSteel should succeed');
  assert.equal(res.action, 'placeFire');
  assert.deepEqual(Array.from(res.pos), [5, 11, 5]);
  assert.equal(world.getBlock(5, 11, 5), B.FIRE);
  assert.equal(MC.Fire.getActiveFireCount(world), 1);
  assert.equal(game.player.inventory.getSelected().durability, 63, 'Survival should consume 1 durability');
  assert.ok(game.sfxLog.some((s) => s.type === 'flint'), 'Should play flint SFX');
  assert.ok(game.blockChanges.some((c) => c.x === 5 && c.y === 11 && c.z === 5 && c.id === B.FIRE));
});

await test('useFlintAndSteel directly on TNT primes TNT immediately and consumes 1 durability', () => {
  const world = createMockWorld(MC);
  const game = createMockGame(MC);
  world.setBlock(3, 10, 3, B.TNT);

  const res = MC.Fire.useFlintAndSteel(world, game, { x: 3, y: 10, z: 3 }, { x: 0, y: 1, z: 0 });
  assert.ok(res && res.ok);
  assert.equal(res.action, 'igniteTNT');
  assert.equal(world.getBlock(3, 10, 3), B.AIR, 'TNT block should be removed upon priming');
  assert.equal(game.tnts.length, 1, 'Exactly one primed TNT entity should spawn');
  assert.equal(game.player.inventory.getSelected().durability, 63);
  assert.ok(game.sfxLog.some((s) => s.type === 'fuse'), 'Should play fuse SFX');
});

await test('useFlintAndSteel on Obsidian activates Nether Portal first, else places Fire', () => {
  const portalWorld = createMockWorld(MC, { allowPortal: true });
  const game1 = createMockGame(MC);
  portalWorld.setBlock(2, 10, 2, B.OBSIDIAN);

  const resPortal = MC.Fire.useFlintAndSteel(portalWorld, game1, { x: 2, y: 10, z: 2 }, { x: 0, y: 1, z: 0 });
  assert.ok(resPortal && resPortal.ok);
  assert.equal(resPortal.action, 'activatePortal');
  assert.deepEqual(portalWorld.portalActivatedAt, [2, 11, 2]);

  const plainWorld = createMockWorld(MC, { allowPortal: false });
  const game2 = createMockGame(MC);
  plainWorld.setBlock(2, 10, 2, B.OBSIDIAN);
  const resFire = MC.Fire.useFlintAndSteel(plainWorld, game2, { x: 2, y: 10, z: 2 }, { x: 0, y: 1, z: 0 });
  assert.ok(resFire && resFire.ok);
  assert.equal(resFire.action, 'placeFire');
  assert.equal(plainWorld.getBlock(2, 11, 2), B.FIRE);
});

await test('useFlintAndSteel relights unlit Campfire and lights Soul Fire on Soul Sand', () => {
  const world = createMockWorld(MC);
  const game = createMockGame(MC);
  world.setBlock(4, 10, 4, B.CAMPFIRE, 0); // bit 4 clear = unlit
  const resCamp = MC.Fire.useFlintAndSteel(world, game, { x: 4, y: 10, z: 4 }, { x: 0, y: 1, z: 0 });
  assert.ok(resCamp && resCamp.ok);
  assert.equal(resCamp.action, 'relightCampfire');
  assert.equal((world.getMeta(4, 10, 4) & 4) !== 0, true, 'Campfire lit bit should be set');

  world.setBlock(6, 10, 6, B.SOUL_SAND);
  const resSoul = MC.Fire.useFlintAndSteel(world, game, { x: 6, y: 10, z: 6 }, { x: 0, y: 1, z: 0 });
  assert.ok(resSoul && resSoul.ok);
  assert.equal(world.getBlock(6, 11, 6), B.SOUL_FIRE, 'Fire on Soul Sand should become SOUL_FIRE');
});

await test('extinguishAt removes fire via punch with hiss SFX and smoke particles', () => {
  const world = createMockWorld(MC);
  const game = createMockGame(MC);
  world.setBlock(5, 10, 5, B.STONE);
  MC.Fire.useFlintAndSteel(world, game, { x: 5, y: 10, z: 5 }, { x: 0, y: 1, z: 0 });
  assert.equal(world.getBlock(5, 11, 5), B.FIRE);

  const ok = MC.Fire.extinguishAt(world, game, 5, 11, 5);
  assert.equal(ok, true);
  assert.equal(world.getBlock(5, 11, 5), B.AIR);
  assert.equal(MC.Fire.getActiveFireCount(world), 0);
  assert.ok(game.sfxLog.some((s) => s.type === 'fizz'), 'Should play extinguish hiss SFX');
  assert.ok(game.particles.length > 0, 'Should emit smoke/fizz particles');
  assert.equal(MC.Fire.extinguishAt(world, game, 5, 10, 5), false, 'Should return false on non-fire block');
});

suite('3. Lifecycle: Support, Natural Burnout & Eternal Burn');

await test('Fire without solid block below and no flammable neighbor extinguishes promptly', () => {
  const world = createMockWorld(MC);
  const game = createMockGame(MC);
  world.setBlock(0, 20, 0, B.FIRE);
  MC.Fire.registerFire(world, 0, 20, 0, 0, game);

  for (let i = 0; i < 8; i++) MC.Fire.tickWorld(world, game, 0.25);
  assert.equal(world.getBlock(0, 20, 0), B.AIR, 'Unsupported floating fire must extinguish');
});

await test('Fire on Stone burns out naturally within ~6-15s without harming Stone', () => {
  const world = createMockWorld(MC);
  const game = createMockGame(MC, { seed: 42 });
  world.setBlock(0, 10, 0, B.STONE);
  MC.Fire.useFlintAndSteel(world, game, { x: 0, y: 10, z: 0 }, { x: 0, y: 1, z: 0 });

  let elapsed = 0;
  let burnedOutAt = -1;
  while (elapsed < 25) {
    MC.Fire.tickWorld(world, game, 0.25);
    elapsed += 0.25;
    if (world.getBlock(0, 11, 0) === B.AIR) {
      burnedOutAt = elapsed;
      break;
    }
  }
  assert.ok(burnedOutAt >= 4.0 && burnedOutAt <= 18.0, `Expected burnout around 6-15s, got ${burnedOutAt}s`);
  assert.equal(world.getBlock(0, 10, 0), B.STONE, 'Stone beneath fire must remain intact');
});

await test('Fire on Netherrack burns FOREVER (120s+ clear AND 60s+ in pouring rain)', () => {
  const world = createMockWorld(MC);
  const game = createMockGame(MC, { seed: 99 });
  world.setBlock(0, 10, 0, B.NETHERRACK);
  MC.Fire.useFlintAndSteel(world, game, { x: 0, y: 10, z: 0 }, { x: 0, y: 1, z: 0 });

  // 120 seconds in clear weather
  for (let i = 0; i < 480; i++) MC.Fire.tickWorld(world, game, 0.25);
  assert.equal(world.getBlock(0, 11, 0), B.FIRE, 'Netherrack fire must still burn after 120s');

  // 60 seconds in open rain
  game.weather = 'rain';
  for (let i = 0; i < 240; i++) MC.Fire.tickWorld(world, game, 0.25);
  assert.equal(world.getBlock(0, 11, 0), B.FIRE, 'Netherrack fire must NEVER extinguish in rain');
});

suite('4. Fire Spread, Block Consumption & TNT Ignition');

await test('Fire spreads to and consumes Logs, Planks, Leaves & Wool while leaving Stone/Obsidian/Chest intact', () => {
  const world = createMockWorld(MC);
  const game = createMockGame(MC, { seed: 2026 });

  // Stone & Obsidian base + protected blocks
  world.fill(-3, 9, -3, 6, 9, 3, B.STONE);
  world.setBlock(-1, 10, 0, B.OBSIDIAN);
  world.setBlock(-2, 10, 0, B.CHEST);
  world.setBlock(-2, 10, 1, B.CRAFTING_TABLE);

  // Flammable structure: Wool, Leaves, Planks, Logs
  world.setBlock(1, 10, 0, B.WOOL);
  world.setBlock(2, 10, 0, B.OAK_LEAVES);
  world.setBlock(3, 10, 0, B.OAK_PLANKS);
  world.setBlock(4, 10, 0, B.OAK_LOG);
  world.setBlock(1, 10, 1, B.OAK_LEAVES);
  world.setBlock(2, 10, 1, B.OAK_PLANKS);

  // Ignite on Netherrack starter next to wool so fire stays alive while spreading
  world.setBlock(0, 9, 0, B.NETHERRACK);
  MC.Fire.useFlintAndSteel(world, game, { x: 0, y: 9, z: 0 }, { x: 0, y: 1, z: 0 });

  for (let i = 0; i < 320; i++) {
    MC.Fire.tickWorld(world, game, 0.25);
  }

  // Check flammable blocks were consumed
  const remainingFlammable = [
    world.getBlock(1, 10, 0),
    world.getBlock(2, 10, 0),
    world.getBlock(3, 10, 0),
    world.getBlock(4, 10, 0),
    world.getBlock(1, 10, 1),
    world.getBlock(2, 10, 1),
  ].filter((id) => MC.Fire.isFlammable(id)).length;

  assert.ok(remainingFlammable < 3, `Expected fire to consume flammable blocks, ${remainingFlammable}/6 remained`);

  // Check non-flammable blocks are 100% untouched
  assert.equal(world.getBlock(-1, 10, 0), B.OBSIDIAN, 'Obsidian must not burn');
  assert.equal(world.getBlock(-2, 10, 0), B.CHEST, 'Chest must not burn');
  assert.equal(world.getBlock(-2, 10, 1), B.CRAFTING_TABLE, 'Crafting table must not burn');
  assert.equal(world.getBlock(2, 9, 0), B.STONE, 'Stone floor must not burn');

  // Verify Multiplayer block-change callbacks fired
  assert.ok(game.blockChanges.length >= 5, 'Block changes should be reported via onBlockChange');
});

await test('Fire adjacent to TNT ignites primed TNT instead of deleting it', () => {
  const world = createMockWorld(MC);
  const game = createMockGame(MC, { seed: 7 });
  world.setBlock(0, 9, 0, B.NETHERRACK);
  world.setBlock(1, 10, 0, B.TNT);
  MC.Fire.useFlintAndSteel(world, game, { x: 0, y: 9, z: 0 }, { x: 0, y: 1, z: 0 });

  for (let i = 0; i < 30; i++) {
    MC.Fire.tickWorld(world, game, 0.25);
    if (game.tnts.length > 0) break;
  }

  assert.equal(game.tnts.length, 1, 'Adjacent fire must ignite TNT into a primed TNT entity');
  assert.equal(world.getBlock(1, 10, 0), B.AIR, 'TNT block should be replaced by Air when primed');
});

await test('doFireTick=false prevents block consumption and fire spread', () => {
  const world = createMockWorld(MC);
  const game = createMockGame(MC, { seed: 7, gamerules: { doFireTick: false } });
  world.setBlock(0, 9, 0, B.NETHERRACK);
  world.setBlock(1, 10, 0, B.WOOL);
  world.setBlock(0, 10, 1, B.TNT);
  MC.Fire.useFlintAndSteel(world, game, { x: 0, y: 9, z: 0 }, { x: 0, y: 1, z: 0 });

  for (let i = 0; i < 80; i++) MC.Fire.tickWorld(world, game, 0.25);
  assert.equal(world.getBlock(1, 10, 0), B.WOOL, 'Wool must not burn when doFireTick is false');
  assert.equal(world.getBlock(0, 10, 1), B.TNT, 'TNT must not ignite when doFireTick is false');
});

suite('5. Water & Rain Extinguishing');

await test('Adjacent Water extinguishes fire immediately with hiss SFX and smoke', () => {
  const world = createMockWorld(MC);
  const game = createMockGame(MC);
  world.setBlock(0, 10, 0, B.NETHERRACK);
  MC.Fire.useFlintAndSteel(world, game, { x: 0, y: 10, z: 0 }, { x: 0, y: 1, z: 0 });
  assert.equal(world.getBlock(0, 11, 0), B.FIRE);

  world.setBlock(1, 11, 0, B.WATER);
  for (let i = 0; i < 8; i++) MC.Fire.tickWorld(world, game, 0.25);

  assert.equal(world.getBlock(0, 11, 0), B.AIR, 'Adjacent water must extinguish even Netherrack fire');
  assert.ok(game.sfxLog.some((s) => s.type === 'fizz'), 'Water extinguish must play hiss SFX');
  assert.ok(game.particles.length > 0, 'Water extinguish must spawn steam/smoke particles');
});

await test('Rain extinguishes sky-exposed fire on Stone/Wood but NOT roof-sheltered fire', () => {
  const world = createMockWorld(MC);
  const game = createMockGame(MC, { weather: 'rain' });
  world.setBlock(0, 10, 0, B.STONE);
  world.setBlock(4, 10, 0, B.STONE);
  world.setBlock(4, 14, 0, B.STONE); // Roof over (4, 11, 0)

  MC.Fire.useFlintAndSteel(world, game, { x: 0, y: 10, z: 0 }, { x: 0, y: 1, z: 0 });
  MC.Fire.useFlintAndSteel(world, game, { x: 4, y: 10, z: 0 }, { x: 0, y: 1, z: 0 });

  for (let i = 0; i < 8; i++) MC.Fire.tickWorld(world, game, 0.25);

  assert.equal(world.getBlock(0, 11, 0), B.AIR, 'Open-sky fire should extinguish rapidly in rain');
  assert.equal(world.getBlock(4, 11, 0), B.FIRE, 'Roof-sheltered fire should stay lit in rain');
  assert.ok(game.sfxLog.some((s) => s.type === 'fizz'), 'Rain extinguish should play hiss SFX');

  // Nether dimension ignores overworld rain weather
  const netherWorld = createMockWorld(MC, { dimension: 'nether' });
  const netherGame = createMockGame(MC, { weather: 'rain' });
  netherWorld.setBlock(0, 10, 0, B.STONE);
  MC.Fire.useFlintAndSteel(netherWorld, netherGame, { x: 0, y: 10, z: 0 }, { x: 0, y: 1, z: 0 });
  for (let i = 0; i < 4; i++) MC.Fire.tickWorld(netherWorld, netherGame, 0.25);
  assert.equal(netherWorld.getBlock(0, 11, 0), B.FIRE, 'Overworld rain must not extinguish fire in the Nether');
});

await test('Periodic nearby scan automatically discovers pre-existing fire blocks placed without registerFire', () => {
  const world = createMockWorld(MC);
  const game = createMockGame(MC, { player: { x: 0.5, y: 10, z: 0.5 } });
  world.setBlock(3, 10, 3, B.STONE);
  world.setBlock(3, 11, 3, B.FIRE);
  assert.equal(MC.Fire.getActiveFireCount(world), 0, 'Not yet tracked before scan');

  for (let i = 0; i < 6; i++) MC.Fire.tickWorld(world, game, 0.25);
  assert.equal(MC.Fire.getActiveFireCount(world), 1, 'Periodic scan must pick up pre-existing fire');
});

suite('6. Lava Fire Sparks');

await test('Lava sparks fire onto nearby flammable wood (and not onto Stone)', () => {
  const world = createMockWorld(MC);
  const game = createMockGame(MC, { seed: 55 });
  world.setBlock(0, 10, 0, B.LAVA);
  // Surround air above lava with flammable planks
  world.setBlock(0, 11, 1, B.OAK_PLANKS);
  world.setBlock(1, 11, 0, B.OAK_PLANKS);
  world.setBlock(0, 10, 1, B.STONE);

  let sparked = false;
  for (let i = 0; i < 20; i++) {
    if (MC.Fire.tryLavaSparkAt(world, game, 0, 10, 0, { attempts: 6 })) {
      sparked = true;
      break;
    }
  }
  assert.equal(sparked, true, 'Lava next to flammable wood should spark fire');
  assert.ok(MC.Fire.getActiveFireCount(world) >= 1, 'Sparked fire should be tracked');

  // Stone-only lava test
  const stoneWorld = createMockWorld(MC);
  const stoneGame = createMockGame(MC, { seed: 55 });
  stoneWorld.fill(-2, 9, -2, 2, 10, 2, B.STONE);
  stoneWorld.setBlock(0, 10, 0, B.LAVA);
  let stoneSparked = false;
  for (let i = 0; i < 30; i++) {
    if (MC.Fire.tryLavaSparkAt(stoneWorld, stoneGame, 0, 10, 0, { attempts: 6 })) {
      stoneSparked = true;
    }
  }
  assert.equal(stoneSparked, false, 'Lava surrounded only by Stone must never spark fire');
});

suite('7. Player & Mob Burning, Immunity, Cooked Drops & HUD Overlay');

await test('Player standing in fire catches fire (8s) and takes 1 HP/sec in Survival, 0 in Creative', () => {
  const world = createMockWorld(MC);
  const game = createMockGame(MC, { player: { x: 0.5, y: 10, z: 0.5, health: 20, gameMode: 'survival' } });
  world.setBlock(0, 9, 0, B.NETHERRACK);
  world.setBlock(0, 10, 0, B.FIRE);

  // Stand in fire for 3.0 seconds
  for (let i = 0; i < 30; i++) MC.Fire.tickPlayer(world, game, game.player, 0.1);
  assert.equal(game.player.fireTicks, 8.0, 'Touching fire keeps fireTicks refreshed to 8.0s');
  assert.equal(game.player.health, 17, 'Survival player should take 1 HP/sec (3 HP over 3s)');
  assert.equal(game.player.lastDamageSource, 'fire');

  // Step out of fire: should keep burning and taking damage
  game.player.x = 5.5;
  for (let i = 0; i < 20; i++) MC.Fire.tickPlayer(world, game, game.player, 0.1);
  assert.ok(game.player.fireTicks > 5.5 && game.player.fireTicks < 6.5, 'fireTicks should decay after leaving fire');
  assert.equal(game.player.health, 15, 'Lingering fire should continue dealing 1 HP/sec');

  // Creative mode takes 0 damage
  const creativeGame = createMockGame(MC, { player: { x: 0.5, y: 10, z: 0.5, health: 20, gameMode: 'creative' } });
  for (let i = 0; i < 30; i++) MC.Fire.tickPlayer(world, creativeGame, creativeGame.player, 0.1);
  assert.equal(creativeGame.player.health, 20, 'Creative mode player must take 0 fire damage');

  // Fire Resistance takes 0 damage
  const resGame = createMockGame(MC, { player: { x: 0.5, y: 10, z: 0.5, health: 20, gameMode: 'survival', effects: { fire_resistance: true } } });
  for (let i = 0; i < 30; i++) MC.Fire.tickPlayer(world, resGame, resGame.player, 0.1);
  assert.equal(resGame.player.health, 20, 'Player with Fire Resistance must take 0 fire damage');

  // Standing in Lava sets lingering fireTicks without doubling lava damage while inside lava
  const lavaWorld = createMockWorld(MC);
  lavaWorld.setBlock(0, 10, 0, B.LAVA);
  const lavaGame = createMockGame(MC, { player: { x: 0.5, y: 10, z: 0.5, health: 20, gameMode: 'survival' } });
  for (let i = 0; i < 20; i++) MC.Fire.tickPlayer(lavaWorld, lavaGame, lavaGame.player, 0.1);
  assert.equal(lavaGame.player.health, 20, 'tickPlayer must skip fire damage while inside Lava to avoid doubling lava dmg');
  assert.equal(lavaGame.player.fireTicks, 8.0, 'Leaving lava should retain 8s lingering fire');
});

await test('Water, open Rain, and Death immediately extinguish burning player', () => {
  const world = createMockWorld(MC);
  const game = createMockGame(MC, { player: { x: 0.5, y: 10, z: 0.5, health: 20 } });
  world.setBlock(0, 10, 0, B.FIRE);
  MC.Fire.tickPlayer(world, game, game.player, 0.1);
  assert.equal(game.player.fireTicks, 8.0);

  // Enter water
  world.setBlock(3, 10, 0, B.WATER);
  game.player.x = 3.5;
  MC.Fire.tickPlayer(world, game, game.player, 0.1);
  assert.equal(game.player.fireTicks, 0, 'Water must clear player.fireTicks');
  assert.ok(game.sfxLog.some((s) => s.type === 'fizz'), 'Extinguishing player in water must play hiss');

  // Re-ignite then test Rain
  game.player.x = 0.5;
  MC.Fire.tickPlayer(world, game, game.player, 0.1);
  assert.equal(game.player.fireTicks, 8.0);
  game.player.x = 6.5;
  game.weather = 'rain';
  MC.Fire.tickPlayer(world, game, game.player, 0.1);
  assert.equal(game.player.fireTicks, 0, 'Open rain must clear player.fireTicks');

  // Dying clears fireTicks
  game.weather = 'clear';
  game.player.x = 0.5;
  game.player.health = 1;
  MC.Fire.tickPlayer(world, game, game.player, 0.1);
  for (let i = 0; i < 11; i++) MC.Fire.tickPlayer(world, game, game.player, 0.1);
  assert.equal(game.player.dead, true);
  assert.equal(game.player.fireTicks, 0, 'Dying must reset fireTicks to 0');
});

await test('Mobs burn in fire (1 HP/sec), fire-immune Nether mobs are unharmed, and cooked drops map accurately', () => {
  const world = createMockWorld(MC);
  world.setBlock(0, 10, 0, B.FIRE);

  const cow = { type: 'cow', x: 0.5, y: 10, z: 0.5, hw: 0.45, h: 1.4, hp: 10, alive: true, fireImmune: false, fireTicks: 0, fireTimer: 0 };
  const blaze = { type: 'blaze', x: 0.5, y: 10, z: 0.5, hw: 0.3, h: 1.8, hp: 20, alive: true, fireImmune: true, fireTicks: 0, fireTimer: 0 };
  const ghast = { type: 'ghast', x: 0.5, y: 10, z: 0.5, hw: 1.0, h: 2.0, hp: 10, alive: true, fireTicks: 0, fireTimer: 0 };
  const magma = { type: 'magma_cube', x: 0.5, y: 10, z: 0.5, hw: 0.5, h: 1.0, hp: 4, alive: true, fireTicks: 0, fireTimer: 0 };
  const piglin = { type: 'zombified_piglin', x: 0.5, y: 10, z: 0.5, hw: 0.3, h: 1.95, hp: 20, alive: true, fireTicks: 0, fireTimer: 0 };
  const witherSkel = { type: 'wither_skeleton', x: 0.5, y: 10, z: 0.5, hw: 0.35, h: 2.4, hp: 20, alive: true, fireTicks: 0, fireTimer: 0 };

  const mobs = [cow, blaze, ghast, magma, piglin, witherSkel];
  const game = createMockGame(MC, { mobs });

  for (let i = 0; i < 30; i++) MC.Fire.tickMobs(world, game, mobs, 0.1);

  assert.equal(cow.fireTicks, 8.0, 'Cow standing in fire should have fireTicks=8.0');
  assert.equal(cow.fireTimer, 8.0, 'Cow fireTimer should stay synced with fireTicks for _dropMobLoot');
  assert.equal(cow.hp, 7, 'Cow should take 1 HP/sec (3 HP over 3s)');
  assert.equal(cow.hurtFlash, 1.0, 'Burning damage should trigger hurt flash');
  assert.ok(game.particles.length > 0, 'Burning mob should emit flame particles');

  for (const immune of [blaze, ghast, magma, piglin, witherSkel]) {
    assert.equal(immune.fireTicks, 0, `${immune.type} must stay fireTicks=0`);
    assert.equal(immune.damageCount || 0, 0, `${immune.type} must take 0 fire damage`);
  }

  // Water extinguishes burning cow
  world.setBlock(4, 10, 0, B.WATER);
  cow.x = 4.5;
  MC.Fire.tickMobs(world, game, [cow], 0.1);
  assert.equal(cow.fireTicks, 0, 'Water must extinguish burning mob');

  // Authentic cooked drop helper
  assert.equal(MC.Fire.getCookedDrop(I.RAW_BEEF), I.COOKED_BEEF);
  assert.equal(MC.Fire.getCookedDrop(I.RAW_PORK), I.COOKED_PORK);
  assert.equal(MC.Fire.getCookedDrop(I.RAW_MUTTON), I.COOKED_MUTTON);
  assert.equal(MC.Fire.getCookedDrop(I.RAW_CHICKEN), I.COOKED_CHICKEN);
  assert.equal(MC.Fire.getCookedDrop(I.RAW_RABBIT), I.COOKED_RABBIT);
  assert.equal(MC.Fire.getCookedDrop(I.RAW_COD), I.COOKED_COD);
  assert.equal(MC.Fire.getCookedDrop(I.RAW_SALMON), I.COOKED_SALMON);
  assert.equal(MC.Fire.getCookedDrop(I.LEATHER), I.LEATHER, 'Non-meat items pass through unchanged');
});

await test('renderPlayerFireOverlay renders flame pixels only when player is burning', () => {
  const drawCalls = [];
  const mockCtx = {
    fillStyle: '',
    globalAlpha: 1,
    save() {},
    restore() {},
    createLinearGradient() {
      return { addColorStop() {} };
    },
    fillRect(x, y, w, h) {
      drawCalls.push({ x, y, w, h, fill: this.fillStyle, alpha: this.globalAlpha });
    }
  };

  // Not burning -> 0 draw calls
  MC.Fire.renderPlayerFireOverlay(mockCtx, 800, 600, { fireTicks: 0, dead: false }, 1.0);
  assert.equal(drawCalls.length, 0, 'Should not draw fire overlay when fireTicks === 0');

  // Dead -> 0 draw calls
  MC.Fire.renderPlayerFireOverlay(mockCtx, 800, 600, { fireTicks: 5.0, dead: true }, 1.0);
  assert.equal(drawCalls.length, 0, 'Should not draw fire overlay when player is dead');

  // Burning -> draws bottom-edge pixelated flames
  MC.Fire.renderPlayerFireOverlay(mockCtx, 800, 600, { fireTicks: 5.0, dead: false }, 1.25);
  assert.ok(drawCalls.length > 50, `Expected pixelated flame rects, got ${drawCalls.length}`);
  assert.ok(drawCalls.every((r) => r.y + r.h <= 601 && r.y >= 200), 'Flame overlay should stay along bottom half of screen');
});

suite('8. Ambient Particles, Crackle Audio & Performance Cap');

await test('tickAmbience spawns smoke/ember particles and plays throttled crackle SFX near fire', () => {
  const world = createMockWorld(MC);
  const game = createMockGame(MC, { player: { x: 2.5, y: 10, z: 0.5 } });
  world.setBlock(0, 9, 0, B.NETHERRACK);
  MC.Fire.useFlintAndSteel(world, game, { x: 0, y: 9, z: 0 }, { x: 0, y: 1, z: 0 });
  game.particles.length = 0;
  game.sfxLog.length = 0;

  for (let i = 0; i < 20; i++) {
    MC.Fire.tickAmbience(world, game, 0.1);
  }
  assert.ok(game.particles.length > 0, 'Nearby fire should spawn ambient particles');
  const crackles = game.sfxLog.filter((s) => s.type === 'crackle');
  assert.ok(crackles.length >= 1 && crackles.length <= 3, `Crackle SFX should be throttled cleanly (got ${crackles.length})`);
});

await test('Active fire cap bounds giant forest fire cleanly at <= MAX_ACTIVE_FIRES with fast ticks', () => {
  const world = createMockWorld(MC);
  const game = createMockGame(MC, { seed: 9001, player: { x: 10.5, y: 12, z: 10.5 } });
  // Build a massive 20x4x20 dense wool/leaves forest (1,600 flammable blocks)
  world.fill(0, 9, 0, 20, 9, 20, B.NETHERRACK);
  world.fill(0, 10, 0, 20, 12, 20, B.OAK_LEAVES);
  // Seed initial fires
  for (let x = 2; x <= 18; x += 2) {
    world.setBlock(x, 13, 10, B.FIRE);
    MC.Fire.registerFire(world, x, 13, 10, 0, game);
  }

  const t0 = Date.now();
  let maxObserved = 0;
  for (let i = 0; i < 200; i++) {
    MC.Fire.tickWorld(world, game, 0.25);
    const count = MC.Fire.getActiveFireCount(world);
    if (count > maxObserved) maxObserved = count;
    assert.ok(count <= MC.Fire.MAX_ACTIVE_FIRES, `Active fires ${count} exceeded cap ${MC.Fire.MAX_ACTIVE_FIRES}`);
  }
  const elapsedMs = Date.now() - t0;
  assert.ok(maxObserved > 20, `Fire should actively spread across forest (peak=${maxObserved})`);
  assert.ok(elapsedMs < 1500, `200 forest fire ticks should stay fast (took ${elapsedMs}ms)`);
});

// Summary
const passed = results.filter((r) => r.ok).length;
const failed = results.filter((r) => !r.ok).length;
process.stdout.write(`\n========================================\n`);
process.stdout.write(`Fire Tests: ${passed}/${results.length} passed, ${failed} failed\n`);
process.stdout.write(`========================================\n`);
if (failed > 0) process.exit(1);
