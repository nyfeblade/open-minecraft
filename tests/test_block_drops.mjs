#!/usr/bin/env node
/**
 * Exhaustive OpenVoxel Block Drop & Pickup Regression Suite
 *
 * Audits EVERY block in MC.BLOCKS for:
 *   1. Registry integrity (BLOCK_DEFS, ITEM_DEFS, maxStack, zero block/item ID collisions)
 *   2. Tool-tier harvestability across bare hands & every tool class/tier
 *   3. Drop item validity & Inventory.addItem acceptance
 *   4. End-to-end Player._completeBlockBreak -> EntityManager drop spawn -> magnet -> pickup
 *   5. Stone-specific harvest & 1-block-deep hole / recess pickup geometry
 *   6. Full-inventory & partial-stack-overflow preservation (no silent item deletion)
 *   7. Dead-player pickup guard, non-stackable merge guard, and 3-arg getBlockDrop compat
 *
 * Run: node tests/test_block_drops.mjs
 */

import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT = path.resolve(__dirname, '..');

function createHarness() {
  const ctx = {
    console,
    Math,
    Date,
    Object,
    Array,
    Number,
    String,
    Boolean,
    RegExp,
    Error,
    TypeError,
    RangeError,
    Map,
    Set,
    WeakMap,
    WeakSet,
    Promise,
    JSON,
    parseInt,
    parseFloat,
    isNaN,
    isFinite,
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
    performance: { now: () => Date.now() },
    setTimeout,
    clearTimeout,
    MC: {}
  };
  ctx.window = ctx;
  ctx.self = ctx;
  ctx.globalThis = ctx;
  vm.createContext(ctx);

  const scripts = [
    'src/registry.js',
    'src/noise.js',
    'src/worldgen.js',
    'src/lighting.js',
    'src/world.js',
    'src/inventory.js',
    'src/entities.js',
    'src/player.js'
  ];
  for (const rel of scripts) {
    const abs = path.join(ROOT, rel);
    const code = fs.readFileSync(abs, 'utf8');
    vm.runInContext(code, ctx, { filename: rel });
  }
  return ctx;
}

const ctx = createHarness();
const MC = ctx.MC;
const B = MC.BLOCKS;
const I = MC.ITEMS;
const R = MC.Registry;

function makeFlatWorld(floorY = 63, fillBlock = B.STONE) {
  const world = new MC.World(42);
  const blocks = new Uint8Array(16 * 128 * 16);
  const meta = new Uint8Array(16 * 128 * 16);
  const light = new Uint8Array(16 * 128 * 16);
  const biomes = new Uint8Array(16 * 16);
  light.fill(0xF0);
  for (let z = 0; z < 16; z++) {
    for (let x = 0; x < 16; x++) {
      const base = (z << 4) | x;
      blocks[base] = B.BEDROCK;
      for (let y = 1; y <= floorY; y++) {
        blocks[(y << 8) | base] = fillBlock;
      }
      biomes[base] = MC.BIOMES ? MC.BIOMES.PLAINS : 0;
    }
  }
  world.chunks.set('0,0', {
    cx: 0,
    cz: 0,
    key: '0,0',
    blocks,
    meta,
    light,
    biomes,
    generated: true,
    dirty: false,
    modified: false,
    mesh: null
  });
  return world;
}

function getBestToolForBlock(blockId) {
  const info = R.getBlockInfo(blockId);
  if (!info || !info.tool) return 0;
  if (info.tool === 'pickaxe') return I.DIAMOND_PICKAXE;
  if (info.tool === 'axe') return I.DIAMOND_AXE;
  if (info.tool === 'shovel') return I.DIAMOND_SHOVEL;
  if (info.tool === 'hoe') return I.DIAMOND_HOE;
  if (info.tool === 'sword') return I.DIAMOND_SWORD;
  return 0;
}

// Blocks intentionally yielding nothing when broken (unbreakable, fluids, air, silk-touch-only, transient)
const INTENTIONAL_NO_DROP_BLOCKS = new Set([
  B.AIR,
  B.BEDROCK,
  B.WATER,
  B.LAVA,
  B.PORTAL,
  B.END_PORTAL_FRAME,
  B.END_PORTAL,
  B.ICE,
  B.GLASS,
  B.FIRE,
  B.PISTON_HEAD,
  B.SOUL_FIRE
]);

// Blocks whose drops depend on RNG (tested with deterministic rng = () => 0.0)
const RNG_ONLY_BLOCKS = new Set([
  B.OAK_LEAVES,
  B.BIRCH_LEAVES,
  B.SPRUCE_LEAVES,
  B.JUNGLE_LEAVES,
  B.ACACIA_LEAVES,
  B.CHERRY_LEAVES,
  B.TALL_GRASS
]);

const ALL_BLOCK_ENTRIES = Object.entries(B);
const TEST_TOOLS = [
  { name: 'HAND', id: 0 },
  { name: 'WOOD_PICKAXE', id: I.WOOD_PICKAXE },
  { name: 'STONE_PICKAXE', id: I.STONE_PICKAXE },
  { name: 'IRON_PICKAXE', id: I.IRON_PICKAXE },
  { name: 'DIAMOND_PICKAXE', id: I.DIAMOND_PICKAXE },
  { name: 'DIAMOND_AXE', id: I.DIAMOND_AXE },
  { name: 'DIAMOND_SHOVEL', id: I.DIAMOND_SHOVEL },
  { name: 'DIAMOND_HOE', id: I.DIAMOND_HOE },
  { name: 'DIAMOND_SWORD', id: I.DIAMOND_SWORD }
];

let passed = 0;
let failed = 0;
const failures = [];

function runTest(name, fn) {
  try {
    fn();
    passed++;
    console.log(`  PASS  ${name}`);
  } catch (err) {
    failed++;
    failures.push({ name, err });
    console.error(`  FAIL  ${name}\n        ${err.message}`);
  }
}

console.log(`OpenVoxel Exhaustive Block Drop & Pickup Tests (${ALL_BLOCK_ENTRIES.length} blocks in MC.BLOCKS)`);

// 1. Registry integrity across all blocks & items
runTest('1. Zero BLOCKS/ITEMS ID collisions and complete BLOCK_DEFS/ITEM_DEFS', () => {
  const blockIds = new Set(Object.values(B));
  for (const [itemName, itemId] of Object.entries(I)) {
    assert.equal(blockIds.has(itemId), false, `Collision between MC.BLOCKS and MC.ITEMS.${itemName} (${itemId})`);
  }
  for (const [blockName, blockId] of ALL_BLOCK_ENTRIES) {
    const bInfo = R.getBlockInfo(blockId);
    assert.ok(bInfo, `MC.BLOCKS.${blockName} (${blockId}) missing BLOCK_DEFS`);
    assert.equal(bInfo.id, blockId, `MC.BLOCKS.${blockName} BLOCK_DEFS.id mismatch`);
    if (blockId !== B.AIR) {
      assert.equal(R.isBlock(blockId), true, `Registry.isBlock(${blockName}=${blockId}) must be true`);
      const iInfo = R.getItemInfo(blockId);
      assert.ok(iInfo, `MC.BLOCKS.${blockName} (${blockId}) missing ITEM_DEFS`);
      assert.ok(iInfo.maxStack > 0, `MC.BLOCKS.${blockName} (${blockId}) has invalid maxStack=${iInfo.maxStack}`);
    }
  }
});

// 2. Stone harvestability & cobblestone drop across all tools
runTest('2. Stone requires Wooden+ Pickaxe and drops valid Cobblestone', () => {
  assert.equal(R.canHarvest(B.STONE, 0), false, 'Bare hands must not harvest STONE');
  assert.equal(R.getBlockDrop(B.STONE, 0), null, 'Bare hands STONE drop must be null');
  for (const wrongTool of [I.DIAMOND_AXE, I.DIAMOND_SHOVEL, I.DIAMOND_HOE, I.DIAMOND_SWORD]) {
    assert.equal(R.canHarvest(B.STONE, wrongTool), false, `Wrong tool ${wrongTool} must not harvest STONE`);
    assert.equal(R.getBlockDrop(B.STONE, wrongTool), null, `Wrong tool ${wrongTool} STONE drop must be null`);
  }
  for (const pick of [I.WOOD_PICKAXE, I.STONE_PICKAXE, I.IRON_PICKAXE, I.DIAMOND_PICKAXE]) {
    assert.equal(R.canHarvest(B.STONE, pick), true, `Pickaxe ${pick} must harvest STONE`);
    const drop = R.getBlockDrop(B.STONE, pick);
    assert.ok(drop, `Pickaxe ${pick} must produce a drop for STONE`);
    assert.equal(drop.id, B.COBBLESTONE, `STONE must drop COBBLESTONE (${B.COBBLESTONE})`);
    assert.equal(drop.count, 1, 'STONE must drop count 1');
    const inv = new MC.Inventory();
    assert.equal(inv.addItem(drop.id, drop.count), 0, 'Inventory.addItem must accept COBBLESTONE');
    assert.equal(inv.countItem(B.COBBLESTONE), 1);
  }
});

// 3. Exhaustive tool-matrix & drop validity audit for EVERY block in MC.BLOCKS
runTest(`3. Exhaustive tool-matrix & Inventory.addItem audit for ALL ${ALL_BLOCK_ENTRIES.length} blocks`, () => {
  let verifiedDrops = 0;
  for (const [blockName, blockId] of ALL_BLOCK_ENTRIES) {
    const info = R.getBlockInfo(blockId);
    const unbreakable = blockId === B.AIR || !isFinite(info.hardness) || info.hardness < 0;

    for (const tool of TEST_TOOLS) {
      const can = R.canHarvest(blockId, tool.id);
      if (unbreakable) {
        assert.equal(can, false, `Unbreakable ${blockName} must not be harvestable with ${tool.name}`);
      } else if (info.minTier === 0) {
        assert.equal(can, true, `minTier=0 block ${blockName} must be harvestable with ${tool.name}`);
      } else {
        const held = tool.id ? R.getItemInfo(tool.id) : null;
        const expected = !!(held && held.toolType === info.tool && held.toolTier >= info.minTier);
        assert.equal(
          can,
          expected,
          `canHarvest(${blockName}, ${tool.name}) expected ${expected}, got ${can}`
        );
      }

      const drop = R.getBlockDrop(blockId, tool.id, () => 0.0, 3);
      if (!can) {
        assert.equal(drop, null, `Unharvestable (${blockName}, ${tool.name}) must return null drop`);
        continue;
      }
      if (drop) {
        verifiedDrops++;
        const dropInfo = R.getItemInfo(drop.id);
        assert.ok(dropInfo, `${blockName} dropped unknown itemId=${drop.id} with ${tool.name}`);
        assert.ok(dropInfo.maxStack > 0, `${blockName} drop ${drop.id} has invalid maxStack`);
        assert.ok(drop.count > 0, `${blockName} drop ${drop.id} has non-positive count=${drop.count}`);
        const inv = new MC.Inventory();
        const leftover = inv.addItem(drop.id, drop.count);
        assert.equal(leftover, 0, `Inventory.addItem rejected drop ${drop.id} x${drop.count} from ${blockName}`);
        assert.equal(inv.countItem(drop.id), drop.count);

        if (Array.isArray(drop.extra)) {
          for (const ex of drop.extra) {
            const exInfo = R.getItemInfo(ex.id);
            assert.ok(exInfo, `${blockName} extra drop unknown itemId=${ex.id}`);
            const exLeft = inv.addItem(ex.id, ex.count);
            assert.equal(exLeft, 0, `Inventory.addItem rejected extra drop ${ex.id} from ${blockName}`);
          }
        }
      }
    }

    // With best tool + rng=0.0, every non-intentional-no-drop block MUST yield a valid drop
    const bestTool = getBestToolForBlock(blockId);
    const bestDrop = R.getBlockDrop(blockId, bestTool, () => 0.0, 3);
    if (INTENTIONAL_NO_DROP_BLOCKS.has(blockId)) {
      assert.equal(bestDrop, null, `Intentional no-drop block ${blockName} unexpectedly dropped ${JSON.stringify(bestDrop)}`);
    } else {
      assert.ok(
        bestDrop && bestDrop.id > 0 && bestDrop.count > 0,
        `Block ${blockName} (${blockId}) dropped nothing even with best tool ${bestTool}!`
      );
    }
  }
  assert.ok(verifiedDrops > 1000, `Expected >1000 verified drop cases, got ${verifiedDrops}`);
});

// 4. 3-arg compatibility for Registry.getBlockDrop(blockId, heldItemId, blockMeta)
runTest('4. Registry.getBlockDrop supports legacy 3-arg (blockId, heldId, blockMeta) calls', () => {
  const immatureWheat = R.getBlockDrop(B.WHEAT, 0, 0);
  assert.equal(immatureWheat.id, I.WHEAT_SEEDS);
  assert.equal(immatureWheat.count, 1);

  const matureWheat = R.getBlockDrop(B.WHEAT, 0, 3);
  assert.equal(matureWheat.id, I.WHEAT_ITEM);
  assert.equal(matureWheat.count, 1);
  assert.ok(Array.isArray(matureWheat.extra) && matureWheat.extra[0].id === I.WHEAT_SEEDS);

  const immatureWart = R.getBlockDrop(B.NETHER_WART, 0, 0);
  assert.equal(immatureWart.id, I.NETHER_WART_ITEM);
  assert.equal(immatureWart.count, 1);

  const matureWart = R.getBlockDrop(B.NETHER_WART, 0, 3);
  assert.equal(matureWart.id, I.NETHER_WART_ITEM);
  assert.ok(matureWart.count >= 2 && matureWart.count <= 4);
});

// 5. End-to-end Player._completeBlockBreak -> spawnDrop -> render -> pickup for EVERY block
runTest(`5. End-to-end break, spawn, render, and pickup for ALL ${ALL_BLOCK_ENTRIES.length} blocks`, () => {
  const origRandom = Math.random;
  let pickedTotal = 0;
  try {
    // Deterministic low RNG so RNG-only blocks (leaves, tall grass) deterministically drop
    Math.random = () => 0.01;

    for (const [blockName, blockId] of ALL_BLOCK_ENTRIES) {
      if (INTENTIONAL_NO_DROP_BLOCKS.has(blockId)) continue;

      const world = makeFlatWorld(63, B.STONE);
      const em = new MC.EntityManager(world);
      const inv = new MC.Inventory();
      const bestTool = getBestToolForBlock(blockId);
      if (bestTool > 0) inv.setSlot(0, { id: bestTool, count: 1 });
      inv.selectedHotbar = 0;

      const player = new MC.Player({
        x: 7.5, y: 64.0, z: 8.5,
        gameMode: 'survival',
        inventory: inv
      });

      const meta = (blockId === B.WHEAT || blockId === B.NETHER_WART) ? 3 : 0;
      world.setBlock(8, 64, 8, blockId, meta);
      player._completeBlockBreak(world, em, null, { x: 8, y: 64, z: 8, blockId });

      assert.ok(
        em.drops.length >= 1,
        `Block ${blockName} (${blockId}) spawned 0 drops after _completeBlockBreak with best tool ${bestTool}`
      );

      // Verify render boxes produce valid output without throwing
      const boxes = em.getRenderBoxes(world);
      assert.ok(Array.isArray(boxes) && boxes.length >= em.drops.length, `Drop render failed for ${blockName}`);

      const expectedByItem = new Map();
      for (const d of em.drops) {
        expectedByItem.set(d.itemId, (expectedByItem.get(d.itemId) || 0) + d.count);
      }

      // Tick enough frames to clear pickupDelay (0.35s) and complete magnet pickup
      for (let step = 0; step < 80; step++) {
        em.update(0.05, world, player, null, 0.25);
      }

      assert.equal(em.drops.length, 0, `Drops from ${blockName} (${blockId}) were NOT picked up (remaining=${em.drops.length})`);
      for (const [itemId, qty] of expectedByItem.entries()) {
        assert.ok(
          inv.countItem(itemId) >= qty,
          `Inventory missing drop itemId=${itemId} x${qty} after breaking ${blockName} (${blockId})`
        );
        pickedTotal += qty;
      }
    }
  } finally {
    Math.random = origRandom;
  }
  assert.ok(pickedTotal >= 160, `Expected >=160 blocks picked up end-to-end, got ${pickedTotal}`);
});

// 6. Bare-hand end-to-end break check: all minTier=0 drop & pick up; all minTier>=1 drop nothing
runTest('6. Bare-hand break behavior across all minTier=0 vs minTier>=1 blocks', () => {
  const origRandom = Math.random;
  try {
    Math.random = () => 0.01;
    for (const [blockName, blockId] of ALL_BLOCK_ENTRIES) {
      if (INTENTIONAL_NO_DROP_BLOCKS.has(blockId)) continue;
      const info = R.getBlockInfo(blockId);
      const world = makeFlatWorld(63, B.STONE);
      const em = new MC.EntityManager(world);
      const inv = new MC.Inventory();
      const player = new MC.Player({
        x: 7.5, y: 64.0, z: 8.5,
        gameMode: 'survival',
        inventory: inv
      });

      world.setBlock(8, 64, 8, blockId, (blockId === B.WHEAT || blockId === B.NETHER_WART) ? 3 : 0);
      player._completeBlockBreak(world, em, null, { x: 8, y: 64, z: 8, blockId });

      if (info.minTier >= 1) {
        assert.equal(em.drops.length, 0, `minTier=${info.minTier} block ${blockName} must NOT drop with bare hands`);
      } else {
        assert.ok(em.drops.length >= 1, `minTier=0 block ${blockName} must drop with bare hands`);
        for (let s = 0; s < 80; s++) em.update(0.05, world, player, null, 0.25);
        assert.equal(em.drops.length, 0, `Bare-hand drop from ${blockName} failed to pick up`);
      }
    }
  } finally {
    Math.random = origRandom;
  }
});

// 7. Creative mode never spawns drops on block break
runTest('7. Creative mode breaks stone without spawning drops', () => {
  const world = makeFlatWorld(63, B.STONE);
  const em = new MC.EntityManager(world);
  const inv = new MC.Inventory();
  const player = new MC.Player({ x: 7.5, y: 64.0, z: 8.5, gameMode: 'creative', inventory: inv });
  world.setBlock(8, 64, 8, B.STONE);
  player._completeBlockBreak(world, em, null, { x: 8, y: 64, z: 8, blockId: B.STONE });
  assert.equal(world.getBlock(8, 64, 8), B.AIR);
  assert.equal(em.drops.length, 0);
});

// 8. Stone pickup geometry: 1-block-deep hole, roofed hole, flat 1.8-2.15 blocks, above-head, 1x1 wall alcove
runTest('8. Stone pickup geometry: 1-block hole, roofed hole, flat 2.15b, wall recess', () => {
  const scenarios = [
    { name: 'Flat floor at 1.8 blocks', px: 6.7, py: 64.0, pz: 8.5, bx: 8, by: 64, bz: 8, roof: false },
    { name: 'Flat floor at 2.1 blocks', px: 6.4, py: 64.0, pz: 8.5, bx: 8, by: 64, bz: 8, roof: false },
    { name: '1-block-deep hole edge (dx=0.7)', px: 7.8, py: 64.0, pz: 8.5, bx: 8, by: 63, bz: 8, roof: false },
    { name: '1-block-deep hole edge (dx=1.0)', px: 7.5, py: 64.0, pz: 8.5, bx: 8, by: 63, bz: 8, roof: false },
    { name: '1-block-deep hole edge (dx=1.2)', px: 7.3, py: 64.0, pz: 8.5, bx: 8, by: 63, bz: 8, roof: false },
    { name: '1-block-deep hole under low ceiling', px: 7.5, py: 64.0, pz: 8.5, bx: 8, by: 63, bz: 8, roof: true },
    { name: 'Block 1 above player feet', px: 7.5, py: 64.0, pz: 8.5, bx: 8, by: 65, bz: 8, roof: false }
  ];

  for (const sc of scenarios) {
    const world = makeFlatWorld(63, B.STONE);
    if (sc.by === 63) {
      // Mine stone at (8, 63, 8) leaving a 1-block-deep pit
      world.setBlock(8, 63, 8, B.STONE);
    } else {
      world.setBlock(sc.bx, sc.by, sc.bz, B.STONE);
    }
    if (sc.roof) {
      world.setBlock(8, 65, 8, B.STONE);
      world.setBlock(8, 66, 8, B.STONE);
    }

    const em = new MC.EntityManager(world);
    const inv = new MC.Inventory();
    inv.setSlot(0, { id: I.WOOD_PICKAXE, count: 1 });
    inv.selectedHotbar = 0;
    const player = new MC.Player({ x: sc.px, y: sc.py, z: sc.pz, gameMode: 'survival', inventory: inv });

    player._completeBlockBreak(world, em, null, { x: sc.bx, y: sc.by, z: sc.bz, blockId: B.STONE });
    assert.equal(em.drops.length, 1, `${sc.name}: stone must spawn 1 drop`);

    for (let s = 0; s < 100; s++) em.update(0.05, world, player, null, 0.25);
    assert.equal(
      inv.countItem(B.COBBLESTONE),
      1,
      `${sc.name}: cobblestone drop was NOT picked up (remaining=${em.drops.length}, pos=${em.drops[0] ? [em.drops[0].x, em.drops[0].y, em.drops[0].z].map(v => v.toFixed(2)) : 'none'})`
    );
  }

  // 30 random trials inside a 1x1 stone wall recess
  for (let trial = 0; trial < 30; trial++) {
    const world = makeFlatWorld(63, B.STONE);
    for (let y = 64; y <= 66; y++) {
      for (let z = 7; z <= 9; z++) {
        world.setBlock(8, y, z, B.STONE);
        world.setBlock(9, y, z, B.STONE);
      }
    }
    const em = new MC.EntityManager(world);
    const inv = new MC.Inventory();
    inv.setSlot(0, { id: I.IRON_PICKAXE, count: 1 });
    const player = new MC.Player({ x: 7.4, y: 64.0, z: 8.5, gameMode: 'survival', inventory: inv });
    player._completeBlockBreak(world, em, null, { x: 8, y: 64, z: 8, blockId: B.STONE });
    for (let s = 0; s < 100; s++) em.update(0.05, world, player, null, 0.25);
    assert.equal(inv.countItem(B.COBBLESTONE), 1, `Wall recess trial ${trial} failed to pick up cobblestone`);
  }
});

// 9. Full inventory & partial stack overflow MUST NEVER destroy drops
runTest('9. Full inventory & partial stack overflow preserve remaining drops safely', () => {
  const world = makeFlatWorld(63, B.STONE);

  // Case A: Completely full inventory (36/36 slots Dirt)
  {
    const em = new MC.EntityManager(world);
    const inv = new MC.Inventory();
    for (let i = 0; i < 36; i++) inv.setSlot(i, { id: B.DIRT, count: 64 });
    const player = new MC.Player({ x: 8.5, y: 64.0, z: 8.5, gameMode: 'survival', inventory: inv });
    let pickupSounds = 0;
    const audio = { playPickup: () => { pickupSounds++; } };

    const d = em.spawnDrop(8.5, 64.2, 8.5, B.COBBLESTONE, 5);
    d.pickupDelay = 0;
    for (let s = 0; s < 60; s++) em.update(0.05, world, player, audio, 0.25);

    assert.equal(em.drops.length, 1, 'Full inventory must NOT delete drop entity');
    assert.equal(em.drops[0].count, 5, 'Full inventory must preserve exact drop count');
    assert.equal(pickupSounds, 0, 'Full inventory must NOT play pickup sound');
    assert.equal(inv.countItem(B.COBBLESTONE), 0);

    // Free one slot -> drop should immediately pick up
    inv.setSlot(0, null);
    for (let s = 0; s < 30; s++) em.update(0.05, world, player, audio, 0.25);
    assert.equal(em.drops.length, 0, 'Drop must pick up once inventory slot opens');
    assert.equal(inv.countItem(B.COBBLESTONE), 5);
    assert.equal(pickupSounds, 1);
  }

  // Case B: Partial stack overflow (slot 35 has 62 cobble, drop has 5 -> picks up 2, leaves 3)
  {
    const em = new MC.EntityManager(world);
    const inv = new MC.Inventory();
    for (let i = 0; i < 35; i++) inv.setSlot(i, { id: B.DIRT, count: 64 });
    inv.setSlot(35, { id: B.COBBLESTONE, count: 62 });
    const player = new MC.Player({ x: 8.5, y: 64.0, z: 8.5, gameMode: 'survival', inventory: inv });

    const d = em.spawnDrop(8.5, 64.2, 8.5, B.COBBLESTONE, 5);
    d.pickupDelay = 0;
    for (let s = 0; s < 60; s++) em.update(0.05, world, player, null, 0.25);

    assert.equal(inv.countItem(B.COBBLESTONE), 64, 'Partial stack must top up to 64');
    assert.equal(em.drops.length, 1, 'Overflow remainder must remain on ground as a drop');
    assert.equal(em.drops[0].count, 3, 'Overflow remainder must preserve exact count=3');
  }
});

// 10. Dead player guard, non-stackable merge guard, and Comparator / v4 drop visual integrity
runTest('10. Dead-player pickup guard, non-stackable merge guard, and drop visuals', () => {
  const world = makeFlatWorld(63, B.STONE);
  const em = new MC.EntityManager(world);
  const inv = new MC.Inventory();
  const player = new MC.Player({ x: 8.5, y: 64.0, z: 8.5, gameMode: 'survival', inventory: inv });
  player.dead = true;

  const d = em.spawnDrop(8.5, 64.2, 8.5, B.COBBLESTONE, 4);
  d.pickupDelay = 0;
  for (let s = 0; s < 40; s++) em.update(0.05, world, player, null, 0.25);
  assert.equal(inv.countItem(B.COBBLESTONE), 0, 'Dead player must not pick up drops');
  assert.equal(em.drops.length, 1, 'Drop must remain on ground while player is dead');

  // Non-stackable tools (maxStack=1) must not merge into a single drop
  const em2 = new MC.EntityManager(world);
  const t1 = em2.spawnDrop(8.5, 64.2, 8.5, I.WOOD_PICKAXE, 1, { durability: 40 });
  const t2 = em2.spawnDrop(8.6, 64.2, 8.5, I.WOOD_PICKAXE, 1, { durability: 15 });
  t1.vx = t1.vy = t1.vz = 0;
  t2.vx = t2.vy = t2.vz = 0;
  em2.update(0.05, world, null, null, 0.25);
  assert.equal(em2.drops.length, 2, 'Two dropped pickaxes must NOT merge into one drop');
  assert.equal(em2.drops[0].count, 1);
  assert.equal(em2.drops[1].count, 1);

  // Comparator (164) must render as block drop (not Bone), while Bone (155) renders as flat item
  const em3 = new MC.EntityManager(world);
  em3.spawnDrop(8.5, 64.5, 8.5, B.COMPARATOR, 1);
  em3.spawnDrop(10.5, 64.5, 8.5, I.BONE, 1);
  const boxes = em3.getRenderBoxes(world);
  const compBox = boxes.find(b => b.kind === 'drop' && Math.abs(b.pos[0] - 8.5) < 0.5);
  const boneBox = boxes.find(b => b.kind === 'drop' && Math.abs(b.pos[0] - 10.5) < 0.5);
  assert.ok(compBox && boneBox, 'Comparator and Bone drops must both render');
  assert.ok(compBox.size[2] > 0.2, `COMPARATOR (164) must render as 3D block cube, got sz=${compBox.size[2]}`);
  assert.ok(boneBox.size[2] < 0.12, `BONE (155) must render as flat item, got sz=${boneBox.size[2]}`);
});

// 11. Wave-2 leaves (JUNGLE, ACACIA, CHERRY) parity with BIRCH/SPRUCE
runTest('11. All 6 leaf types drop apples at expected rates (parity across Wave-1 & Wave-2)', () => {
  for (const leaf of [B.OAK_LEAVES, B.BIRCH_LEAVES, B.SPRUCE_LEAVES, B.JUNGLE_LEAVES, B.ACACIA_LEAVES, B.CHERRY_LEAVES]) {
    const dropLow = R.getBlockDrop(leaf, 0, () => 0.01);
    const dropHigh = R.getBlockDrop(leaf, 0, () => 0.99);
    assert.ok(dropLow && dropLow.id === I.APPLE && dropLow.count === 1, `Leaf ${leaf} must drop APPLE on low RNG`);
    assert.equal(dropHigh, null, `Leaf ${leaf} must return null on high RNG`);
  }
});

console.log(`\nSummary: ${passed} passed, ${failed} failed`);
if (failed > 0) {
  process.exit(1);
}
