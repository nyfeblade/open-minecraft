(function (root) {
  'use strict';

  var MC = root.MC = root.MC || {};

  // =========================================================================
  // Constants & Helpers
  // =========================================================================

  var FALLING_GRAVITY = 24.0;
  var FALLING_TERMINAL_VEL = -40.0;
  var MAX_FALLING_BLOCKS = 256;
  var MAX_PROPAGATION_STEPS = 512;
  var MAX_SPONGE_BLOCKS = 65;
  var MAX_SPONGE_RANGE = 6;
  var MAX_LEAF_DECAY_DIST = 6;
  var MAX_LEAF_BFS_NODES = 1024;
  var MAX_PORTAL_FLOOD = 512;
  var CACTUS_MAX_HEIGHT = 3;
  var SUGAR_CANE_MAX_HEIGHT = 3;
  var BAMBOO_MAX_HEIGHT = 12;

  var DIRS_6 = [
    [1, 0, 0], [-1, 0, 0],
    [0, 1, 0], [0, -1, 0],
    [0, 0, 1], [0, 0, -1]
  ];

  var DIRS_4 = [
    [1, 0], [-1, 0], [0, 1], [0, -1]
  ];

  // Facing convention matching src/player.js & src/mesher.js:
  // 0: +Z (South), 1: -Z (North), 2: -X (West), 3: +X (East)
  var FACING_OFFSETS = [
    [0, 0, 1],
    [0, 0, -1],
    [-1, 0, 0],
    [1, 0, 0]
  ];

  function getBlocks() {
    return MC.BLOCKS || {};
  }

  function getItems() {
    return MC.ITEMS || {};
  }

  function getRegistry() {
    return MC.Registry || null;
  }

  function getChunkY() {
    return (MC.CONST && MC.CONST.CHUNK_Y) ? MC.CONST.CHUNK_Y : 128;
  }

  function getBlockInfo(id) {
    var reg = getRegistry();
    if (reg && typeof reg.getBlockInfo === 'function') {
      return reg.getBlockInfo(id);
    }
    if (MC.BLOCK_DEFS && MC.BLOCK_DEFS[id]) return MC.BLOCK_DEFS[id];
    return null;
  }

  function getItemInfo(id) {
    var reg = getRegistry();
    if (reg && typeof reg.getItemInfo === 'function') {
      return reg.getItemInfo(id);
    }
    if (MC.ITEM_DEFS && MC.ITEM_DEFS[id]) return MC.ITEM_DEFS[id];
    return null;
  }

  function getBlockSafe(world, x, y, z) {
    if (!world || typeof world.getBlock !== 'function') return 0;
    if (y < 0 || y >= getChunkY()) return 0;
    return world.getBlock(x, y, z) || 0;
  }

  function getMetaSafe(world, x, y, z) {
    if (!world || typeof world.getMeta !== 'function') return 0;
    if (y < 0 || y >= getChunkY()) return 0;
    return world.getMeta(x, y, z) || 0;
  }

  function setBlockSafe(world, x, y, z, id, meta, opts) {
    if (!world || typeof world.setBlock !== 'function') return false;
    if (y < 0 || y >= getChunkY()) return false;
    var o = Object.assign({ recordMod: true, skipPhysics: true }, opts || {});
    return world.setBlock(x, y, z, id, meta || 0, o);
  }

  function setMetaSafe(world, x, y, z, meta, opts) {
    if (!world) return false;
    if (y < 0 || y >= getChunkY()) return false;
    var o = Object.assign({ recordMod: true, skipRelight: true }, opts || {});
    if (typeof world.setMeta === 'function') {
      return world.setMeta(x, y, z, meta, o);
    }
    var cur = getBlockSafe(world, x, y, z);
    return setBlockSafe(world, x, y, z, cur, meta, o);
  }

  function isSolidSafe(world, x, y, z) {
    if (!world || y < 0 || y >= getChunkY()) return false;
    if (typeof world.isSolid === 'function') return !!world.isSolid(x, y, z);
    var id = getBlockSafe(world, x, y, z);
    var info = getBlockInfo(id);
    return !!(info && info.solid);
  }

  function isFullSolidBlock(world, x, y, z) {
    var id = getBlockSafe(world, x, y, z);
    if (!id) return false;
    var B = getBlocks();
    var info = getBlockInfo(id);
    if (!info || !info.solid) return false;
    if (info.fluid || info.cross || info.isFire || info.isPortal || info.isEndPortal) return false;
    if (id === B.CACTUS || id === B.BAMBOO || id === B.LILY_PAD || id === B.OAK_TRAPDOOR ||
        id === B.OAK_DOOR_CLOSED || id === B.OAK_DOOR_OPEN || id === B.BED ||
        id === B.ANVIL || id === B.BREWING_STAND || id === B.CAMPFIRE) {
      return false;
    }
    return true;
  }

  function getLightAt(world, x, y, z) {
    if (!world) return 15;
    var sky = typeof world.getSkyLight === 'function' ? world.getSkyLight(x, y, z) : 15;
    var blk = typeof world.getBlockLight === 'function' ? world.getBlockLight(x, y, z) : 0;
    return Math.max(sky || 0, blk || 0);
  }

  function hasSkyExposure(world, x, y, z) {
    var maxY = getChunkY();
    for (var cy = y + 1; cy < maxY; cy++) {
      var id = getBlockSafe(world, x, cy, z);
      if (id !== 0) {
        var info = getBlockInfo(id);
        if (!info || info.solid || info.opaque) return false;
      }
    }
    return true;
  }

  function spawnDropSafe(ctx, x, y, z, itemId, count) {
    if (!itemId || !count || count <= 0) return;
    if (ctx && typeof ctx.spawnDrop === 'function') {
      ctx.spawnDrop(x, y, z, itemId, count);
      return;
    }
    var ent = ctx && ctx.entities;
    if (ent && typeof ent.spawnDrop === 'function') {
      ent.spawnDrop(x, y, z, itemId, count);
    } else if (ent && typeof ent.spawnItem === 'function') {
      ent.spawnItem(x, y, z, itemId, count);
    }
  }

  function spawnTNTSafe(ctx, x, y, z, fuseSec) {
    if (ctx && typeof ctx.spawnTNT === 'function') {
      return ctx.spawnTNT(x, y, z, fuseSec);
    }
    var ent = ctx && ctx.entities;
    if (ent && typeof ent.spawnTNT === 'function') {
      return ent.spawnTNT(x, y, z, fuseSec);
    }
    if (ent && typeof ent.spawnPrimedTnt === 'function') {
      return ent.spawnPrimedTnt(x, y, z, fuseSec);
    }
    return null;
  }

  function playSoundSafe(ctx, methodName, arg) {
    var audio = (ctx && ctx.audio) || MC.Audio || null;
    if (!audio || typeof audio[methodName] !== 'function') return;
    try {
      if (arg !== undefined) audio[methodName](arg);
      else audio[methodName]();
    } catch (_) {}
  }

  function rngVal(ctx) {
    if (ctx && typeof ctx.random === 'function') return ctx.random();
    return Math.random();
  }

  // =========================================================================
  // Block & Item Classification Helpers
  // =========================================================================

  function isFluidBlock(id) {
    var B = getBlocks();
    if (id === B.WATER || id === B.LAVA) return true;
    var info = getBlockInfo(id);
    return !!(info && info.fluid);
  }

  function isReplaceableBlock(id) {
    var B = getBlocks();
    if (!id || id === B.AIR) return true;
    return (
      id === B.WATER ||
      id === B.LAVA ||
      id === B.TALL_GRASS ||
      id === B.FIRE ||
      id === B.SOUL_FIRE ||
      (B.SNOW_LAYER && id === B.SNOW_LAYER)
    );
  }

  function isCarpetBlock(id) {
    var B = getBlocks();
    if (id === B.CARPET || id === B.CARPET_RED || id === B.CARPET_BLUE ||
        id === B.CARPET_GREEN || id === B.CARPET_YELLOW || id === B.CARPET_BLACK ||
        id === B.CARPET_PURPLE || id === B.CARPET_CYAN) {
      return true;
    }
    var info = getBlockInfo(id);
    return !!(info && info.customModel === 'carpet' && id !== B.SCULK_VEIN);
  }

  function isWoolBlock(id) {
    var B = getBlocks();
    return (
      id === B.WOOL || id === B.WOOL_RED || id === B.WOOL_BLUE ||
      id === B.WOOL_GREEN || id === B.WOOL_YELLOW || id === B.WOOL_BLACK ||
      id === B.WOOL_PURPLE || id === B.WOOL_CYAN
    );
  }

  function isLogBlock(id) {
    var B = getBlocks();
    if (id === B.OAK_LOG || id === B.BIRCH_LOG || id === B.SPRUCE_LOG ||
        id === B.JUNGLE_LOG || id === B.ACACIA_LOG || id === B.CHERRY_LOG ||
        id === B.CRIMSON_STEM || id === B.WARPED_STEM) {
      return true;
    }
    if (MC.TAGS && Array.isArray(MC.TAGS.LOGS)) {
      return MC.TAGS.LOGS.indexOf(id) !== -1;
    }
    return false;
  }

  function isLeafBlock(id) {
    var B = getBlocks();
    if (id === B.OAK_LEAVES || id === B.BIRCH_LEAVES || id === B.SPRUCE_LEAVES ||
        id === B.JUNGLE_LEAVES || id === B.ACACIA_LEAVES || id === B.CHERRY_LEAVES) {
      return true;
    }
    if (MC.TAGS && Array.isArray(MC.TAGS.LEAVES)) {
      return MC.TAGS.LEAVES.indexOf(id) !== -1;
    }
    var info = getBlockInfo(id);
    return !!(info && info.material === 'leaves');
  }

  function isSaplingBlock(id) {
    var B = getBlocks();
    if (!id) return false;
    return (
      (B.OAK_SAPLING && id === B.OAK_SAPLING) ||
      (B.BIRCH_SAPLING && id === B.BIRCH_SAPLING) ||
      (B.SPRUCE_SAPLING && id === B.SPRUCE_SAPLING) ||
      (B.JUNGLE_SAPLING && id === B.JUNGLE_SAPLING) ||
      (B.ACACIA_SAPLING && id === B.ACACIA_SAPLING) ||
      (B.CHERRY_SAPLING && id === B.CHERRY_SAPLING) ||
      (B.SAPLING && id === B.SAPLING)
    );
  }

  function getSaplingForLeaf(leafId) {
    var B = getBlocks();
    if (leafId === B.OAK_LEAVES) return B.OAK_SAPLING || B.SAPLING || 0;
    if (leafId === B.BIRCH_LEAVES) return B.BIRCH_SAPLING || B.SAPLING || 0;
    if (leafId === B.SPRUCE_LEAVES) return B.SPRUCE_SAPLING || B.SAPLING || 0;
    if (leafId === B.JUNGLE_LEAVES) return B.JUNGLE_SAPLING || B.SAPLING || 0;
    if (leafId === B.ACACIA_LEAVES) return B.ACACIA_SAPLING || B.SAPLING || 0;
    if (leafId === B.CHERRY_LEAVES) return B.CHERRY_SAPLING || B.SAPLING || 0;
    return 0;
  }

  function isConcretePowderBlock(id) {
    var B = getBlocks();
    if (!id) return false;
    var info = getBlockInfo(id);
    if (info && info.concretePowder) return true;
    return (
      (B.CONCRETE_POWDER && id === B.CONCRETE_POWDER) ||
      (B.CONCRETE_POWDER_WHITE && id === B.CONCRETE_POWDER_WHITE) ||
      (B.CONCRETE_POWDER_RED && id === B.CONCRETE_POWDER_RED) ||
      (B.CONCRETE_POWDER_BLUE && id === B.CONCRETE_POWDER_BLUE) ||
      (B.CONCRETE_POWDER_GREEN && id === B.CONCRETE_POWDER_GREEN) ||
      (B.CONCRETE_POWDER_YELLOW && id === B.CONCRETE_POWDER_YELLOW) ||
      (B.CONCRETE_POWDER_BLACK && id === B.CONCRETE_POWDER_BLACK) ||
      (B.CONCRETE_POWDER_PURPLE && id === B.CONCRETE_POWDER_PURPLE) ||
      (B.CONCRETE_POWDER_CYAN && id === B.CONCRETE_POWDER_CYAN)
    );
  }

  function getHardenedConcreteId(powderId) {
    var B = getBlocks();
    var info = getBlockInfo(powderId);
    if (info && info.hardenedBlock) return info.hardenedBlock;
    if (B.CONCRETE_POWDER && powderId === B.CONCRETE_POWDER) return B.CONCRETE_WHITE || 219;
    if (B.CONCRETE_POWDER_WHITE && powderId === B.CONCRETE_POWDER_WHITE) return B.CONCRETE_WHITE || 219;
    if (B.CONCRETE_POWDER_RED && powderId === B.CONCRETE_POWDER_RED) return B.CONCRETE_RED || 220;
    if (B.CONCRETE_POWDER_BLUE && powderId === B.CONCRETE_POWDER_BLUE) return B.CONCRETE_BLUE || 221;
    if (B.CONCRETE_POWDER_GREEN && powderId === B.CONCRETE_POWDER_GREEN) return B.CONCRETE_GREEN || 222;
    if (B.CONCRETE_POWDER_YELLOW && powderId === B.CONCRETE_POWDER_YELLOW) return B.CONCRETE_YELLOW || 223;
    if (B.CONCRETE_POWDER_BLACK && powderId === B.CONCRETE_POWDER_BLACK) return B.CONCRETE_BLACK || 224;
    if (B.CONCRETE_POWDER_PURPLE && powderId === B.CONCRETE_POWDER_PURPLE) return B.CONCRETE_PURPLE || 225;
    if (B.CONCRETE_POWDER_CYAN && powderId === B.CONCRETE_POWDER_CYAN) return B.CONCRETE_CYAN || 226;
    return 0;
  }

  function isGravityBlock(id) {
    if (!id) return false;
    var B = getBlocks();
    if (id === B.SAND || id === B.GRAVEL || id === B.RED_SAND ||
        id === B.ANVIL || id === B.DRAGON_EGG) {
      return true;
    }
    if (isConcretePowderBlock(id)) return true;
    var info = getBlockInfo(id);
    return !!(info && info.gravity);
  }

  function isShearsItem(itemId) {
    if (!itemId) return false;
    var I = getItems();
    if (I.SHEARS && itemId === I.SHEARS) return true;
    var info = getItemInfo(itemId);
    return !!(info && info.toolType === 'shears');
  }

  function isBonemealItem(itemId) {
    if (!itemId) return false;
    var I = getItems();
    if ((I.BONE_MEAL && itemId === I.BONE_MEAL) || (I.DYE_WHITE && itemId === I.DYE_WHITE)) {
      return true;
    }
    var info = getItemInfo(itemId);
    return !!(info && info.boneMeal);
  }

  function isHoeItem(itemId) {
    if (!itemId) return false;
    var I = getItems();
    if (itemId === I.WOOD_HOE || itemId === I.STONE_HOE ||
        itemId === I.IRON_HOE || itemId === I.DIAMOND_HOE) {
      return true;
    }
    var info = getItemInfo(itemId);
    return !!(info && info.toolType === 'hoe');
  }

  function isDoorBlock(id) {
    var B = getBlocks();
    if (id === B.OAK_DOOR_CLOSED || id === B.OAK_DOOR_OPEN) return true;
    var info = getBlockInfo(id);
    return !!(info && info.isDoor);
  }

  function isFenceGateBlock(id) {
    var B = getBlocks();
    if (B.OAK_FENCE_GATE && id === B.OAK_FENCE_GATE) return true;
    if (B.FENCE_GATE && id === B.FENCE_GATE) return true;
    var info = getBlockInfo(id);
    return !!(info && info.isFenceGate);
  }

  function isCropBlock(id) {
    var B = getBlocks();
    return (
      id === B.WHEAT ||
      (B.CARROTS && id === B.CARROTS) ||
      (B.POTATOES && id === B.POTATOES) ||
      (B.BEETROOTS && id === B.BEETROOTS)
    );
  }

  function isSoilBlock(id) {
    var B = getBlocks();
    return (
      id === B.GRASS ||
      id === B.DIRT ||
      id === B.FARMLAND ||
      id === B.MOSS_BLOCK
    );
  }

  // Authentic Java Edition flammability table: { encouragement, flammability }
  function getFireProperties(id) {
    if (!id) return null;
    var B = getBlocks();
    // Nether crimson/warped wood is fireproof in Java Edition
    if (id === B.CRIMSON_STEM || id === B.WARPED_STEM ||
        id === B.CRIMSON_PLANKS || id === B.WARPED_PLANKS ||
        id === B.CRIMSON_WART_BLOCK || id === B.WARPED_WART_BLOCK) {
      return null;
    }
    if (id === B.OAK_LOG || id === B.BIRCH_LOG || id === B.SPRUCE_LOG ||
        id === B.JUNGLE_LOG || id === B.ACACIA_LOG || id === B.CHERRY_LOG) {
      return { encouragement: 5, flammability: 5 };
    }
    if (id === B.OAK_PLANKS || id === B.BIRCH_PLANKS || id === B.SPRUCE_PLANKS ||
        id === B.JUNGLE_PLANKS || id === B.ACACIA_PLANKS || id === B.CHERRY_PLANKS ||
        id === B.OAK_FENCE || id === B.OAK_SLAB || id === B.OAK_STAIRS ||
        id === B.OAK_DOOR_CLOSED || id === B.OAK_DOOR_OPEN ||
        id === B.OAK_TRAPDOOR || id === B.CRAFTING_TABLE || id === B.CHEST ||
        id === B.OAK_SIGN || id === B.BED || isFenceGateBlock(id)) {
      return { encouragement: 5, flammability: 20 };
    }
    if (isLeafBlock(id)) {
      return { encouragement: 30, flammability: 60 };
    }
    if (isWoolBlock(id)) {
      return { encouragement: 30, flammability: 60 };
    }
    if (isCarpetBlock(id)) {
      return { encouragement: 60, flammability: 20 };
    }
    if (id === B.HAY_BALE) {
      return { encouragement: 60, flammability: 20 };
    }
    if (id === B.BOOKSHELF) {
      return { encouragement: 30, flammability: 20 };
    }
    if (id === B.TNT) {
      return { encouragement: 15, flammability: 100 };
    }
    if (id === B.TALL_GRASS || id === B.POPPY || id === B.DANDELION ||
        id === B.BAMBOO || id === B.GLOW_BERRIES_VINE || id === B.DRIPLEAF ||
        (B.VINES && id === B.VINES)) {
      return { encouragement: 60, flammability: 100 };
    }
    return null;
  }

  function isFlammable(id) {
    return getFireProperties(id) !== null;
  }

  // Authentic Java Edition 1.13+ blast resistance (normalized against Registry defaults)
  function getBlastResistance(id) {
    var B = getBlocks();
    if (!id || id === B.AIR) return 0;
    if (id === B.BEDROCK || id === B.END_PORTAL_FRAME || id === B.END_PORTAL || id === B.PORTAL) {
      return 3600000;
    }
    if (id === B.OBSIDIAN || id === B.ENCHANTING_TABLE || id === B.ANVIL || id === B.REINFORCED_DEEPSLATE) {
      return 1200;
    }
    if (id === B.ENDER_CHEST) return 600;
    if (id === B.WATER || id === B.LAVA) return 100;
    if (id === B.END_STONE) return 9.0;
    if (id === B.TNT || id === B.FIRE || id === B.SOUL_FIRE) return 0;
    if (id === B.DIRT || id === B.SAND || id === B.RED_SAND || id === B.GRAVEL ||
        id === B.SOUL_SAND || id === B.FARMLAND || id === B.CLAY || id === B.HAY_BALE) {
      return 0.5;
    }
    if (id === B.GRASS || id === B.MYCELIUM || id === B.PODZOL) return 0.6;
    if (id === B.GLASS || id === B.GLOWSTONE || id === B.ICE) return 0.3;
    if (isLeafBlock(id)) return 0.2;
    if (isWoolBlock(id)) return 0.8;
    if (isLogBlock(id)) return 2.0;
    if (id === B.OAK_PLANKS || id === B.BIRCH_PLANKS || id === B.SPRUCE_PLANKS ||
        id === B.JUNGLE_PLANKS || id === B.ACACIA_PLANKS || id === B.CHERRY_PLANKS ||
        id === B.CRIMSON_PLANKS || id === B.WARPED_PLANKS) {
      return 3.0;
    }
    if (id === B.DEEPSLATE || id === B.STONE || id === B.COBBLESTONE || id === B.MOSSY_COBBLE ||
        id === B.STONE_BRICKS || id === B.NETHER_BRICK || id === B.BRICKS ||
        id === B.IRON_BLOCK || id === B.GOLD_BLOCK || id === B.DIAMOND_BLOCK || id === B.EMERALD_BLOCK) {
      return 6.0;
    }

    var info = getBlockInfo(id);
    if (info && typeof info.blastResist === 'number' && isFinite(info.blastResist)) {
      return Math.max(0, info.blastResist);
    }
    return 0.6;
  }

  function isBlastProof(id) {
    var B = getBlocks();
    if (id === B.BEDROCK || id === B.OBSIDIAN || id === B.PORTAL ||
        id === B.END_PORTAL_FRAME || id === B.END_PORTAL ||
        id === B.REINFORCED_DEEPSLATE || id === B.WATER || id === B.LAVA) {
      return true;
    }
    return getBlastResistance(id) >= 1000;
  }

  // Compute drop payload for a block detached by physics (non-player break)
  function getDetachedDrop(blockId, meta, ctx) {
    var B = getBlocks();
    var I = getItems();
    if (!blockId || blockId === B.AIR || blockId === B.FIRE || blockId === B.SOUL_FIRE ||
        blockId === B.PORTAL || blockId === B.WATER || blockId === B.LAVA) {
      return [];
    }
    if (blockId === B.WHEAT) {
      var stage = (meta || 0) & 3;
      if (stage >= 3) {
        var seeds = 1 + Math.floor(rngVal(ctx) * 3);
        return [
          { id: I.WHEAT_ITEM || 178, count: 1 },
          { id: I.WHEAT_SEEDS || 177, count: seeds }
        ];
      }
      return [{ id: I.WHEAT_SEEDS || 177, count: 1 }];
    }
    if (blockId === B.NETHER_WART) {
      var nwStage = (meta || 0) & 3;
      var nwCount = nwStage >= 3 ? (2 + Math.floor(rngVal(ctx) * 3)) : 1;
      return [{ id: I.NETHER_WART_ITEM || 300, count: nwCount }];
    }
    if (blockId === B.TALL_GRASS) {
      return rngVal(ctx) < 0.125 ? [{ id: I.WHEAT_SEEDS || 177, count: 1 }] : [];
    }
    if (blockId === B.OAK_DOOR_CLOSED || blockId === B.OAK_DOOR_OPEN) {
      // Only lower half drops to prevent 2-block double drop
      if ((meta || 0) & 4) return [];
      return [{ id: B.OAK_DOOR_CLOSED || 47, count: 1 }];
    }
    if (blockId === B.BED) {
      // Only foot half drops when 2-block synced (bit 3 = head)
      if ((meta || 0) & 8) return [];
      return [{ id: B.BED || 52, count: 1 }];
    }
    if (blockId === B.REDSTONE_WIRE) {
      return [{ id: I.REDSTONE || 105, count: 1 }];
    }
    if (blockId === B.GLOW_BERRIES_VINE) {
      return [{ id: I.GLOW_BERRIES || 348, count: 1 }];
    }
    if (blockId === B.AMETHYST_CLUSTER) {
      return [{ id: I.AMETHYST_SHARD || 349, count: 4 }];
    }
    var info = getBlockInfo(blockId);
    if (info) {
      var dId = info.drop !== undefined ? info.drop : blockId;
      var dCnt = info.dropCount !== undefined ? info.dropCount : 1;
      if (dId > 0 && dCnt > 0) {
        return [{ id: dId, count: dCnt }];
      }
      return [];
    }
    return [{ id: blockId, count: 1 }];
  }

  // =========================================================================
  // Support & Attachment Rules (Java Edition)
  // =========================================================================

  function isAdjacentToWaterOrIce(world, x, y, z) {
    var B = getBlocks();
    for (var i = 0; i < 4; i++) {
      var nb = getBlockSafe(world, x + DIRS_4[i][0], y, z + DIRS_4[i][1]);
      if (nb === B.WATER || nb === B.ICE) return true;
    }
    return false;
  }

  function hasAdjacentWater(world, x, y, z) {
    var B = getBlocks();
    for (var i = 0; i < 6; i++) {
      var d = DIRS_6[i];
      if (getBlockSafe(world, x + d[0], y + d[1], z + d[2]) === B.WATER) return true;
    }
    return false;
  }

  function hasAdjacentFlammable(world, x, y, z) {
    for (var i = 0; i < 6; i++) {
      var d = DIRS_6[i];
      if (isFlammable(getBlockSafe(world, x + d[0], y + d[1], z + d[2]))) return true;
    }
    return false;
  }

  function isCactusBlocker(id) {
    if (!id) return false;
    var B = getBlocks();
    if (id === B.CACTUS || id === B.LAVA) return true;
    var info = getBlockInfo(id);
    return !!(info && info.solid);
  }

  function hasAdjacentCactusBlocker(world, x, y, z) {
    for (var i = 0; i < 4; i++) {
      var nb = getBlockSafe(world, x + DIRS_4[i][0], y, z + DIRS_4[i][1]);
      if (isCactusBlocker(nb)) return true;
    }
    return false;
  }

  // Wall mount offset matching player.js:getWallMountMeta & mesher.js
  // mount: 0 = floor (y-1), 1 = -Z wall, 2 = +Z wall, 3 = -X wall, 4 = +X wall, 5 = ceiling (y+1)
  function getWallMountSupportOffset(mount) {
    switch (mount) {
      case 0: return [0, -1, 0];
      case 1: return [0, 0, -1];
      case 2: return [0, 0, 1];
      case 3: return [-1, 0, 0];
      case 4: return [1, 0, 0];
      case 5: return [0, 1, 0];
      default: return [0, -1, 0];
    }
  }

  // Ladder & Wall Sign facing-to-wall-behind offset matching player.js & mesher.js:
  // facing 0 (+Z) -> wall at -Z (0,0,-1)
  // facing 1 (-Z) -> wall at +Z (0,0,+1)
  // facing 2 (-X) -> wall at +X (+1,0,0)
  // facing 3 (+X) -> wall at -X (-1,0,0)
  function getFacingWallBehindOffset(facing) {
    switch (facing & 3) {
      case 0: return [0, 0, -1];
      case 1: return [0, 0, 1];
      case 2: return [1, 0, 0];
      case 3: return [-1, 0, 0];
      default: return [0, 0, -1];
    }
  }

  function getBedPartnerOffset(meta) {
    var facing = (meta || 0) & 3;
    var dir = FACING_OFFSETS[facing] || FACING_OFFSETS[0];
    var isHead = ((meta || 0) & 8) !== 0;
    return isHead ? [-dir[0], 0, -dir[2]] : [dir[0], 0, dir[2]];
  }

  /**
   * Check whether an ALREADY-PLACED block at (x, y, z) with (blockId, meta)
   * still has valid support / attachment according to Java Edition rules.
   */
  function hasValidSupport(world, blockId, x, y, z, meta) {
    var B = getBlocks();
    var m = meta !== undefined ? meta : getMetaSafe(world, x, y, z);

    // 1. Torches & Redstone Torches (floor or specific wall face)
    if (blockId === B.TORCH || blockId === B.REDSTONE_TORCH) {
      var tMount = m & 7;
      if (tMount === 5) return false; // Torches cannot hang from ceilings
      var tOff = getWallMountSupportOffset(tMount);
      return isSolidSafe(world, x + tOff[0], y + tOff[1], z + tOff[2]);
    }

    // 2. Lever & Stone Button (floor, walls, or ceiling)
    if (blockId === B.LEVER || blockId === B.STONE_BUTTON) {
      var lMount = m & 7;
      var lOff = getWallMountSupportOffset(lMount);
      return isSolidSafe(world, x + lOff[0], y + lOff[1], z + lOff[2]);
    }

    // 3. Ladder (must have solid wall behind its facing)
    if (blockId === B.LADDER) {
      var ladOff = getFacingWallBehindOffset(m & 3);
      if (isSolidSafe(world, x + ladOff[0], y + ladOff[1], z + ladOff[2])) return true;
      // Legacy fallback if meta was 0 without explicit facing: check any horizontal wall
      if (m === 0) {
        for (var li = 0; li < 4; li++) {
          if (isSolidSafe(world, x + DIRS_4[li][0], y, z + DIRS_4[li][1])) return true;
        }
      }
      return false;
    }

    // 4. Oak Sign (standing or wall-mounted)
    if (blockId === B.OAK_SIGN) {
      if ((m & 4) !== 0) {
        var sOff = getFacingWallBehindOffset(m & 3);
        return isSolidSafe(world, x + sOff[0], y + sOff[1], z + sOff[2]);
      }
      return isSolidSafe(world, x, y - 1, z);
    }

    // 5. Lantern (standing bit 0=0, hanging bit 0=1)
    if (blockId === B.LANTERN) {
      return (m & 1) ? isSolidSafe(world, x, y + 1, z) : isSolidSafe(world, x, y - 1, z);
    }

    // 6. Flowers, Tall Grass & Saplings (must sit on soil)
    if (blockId === B.POPPY || blockId === B.DANDELION || blockId === B.TALL_GRASS || isSaplingBlock(blockId)) {
      return isSoilBlock(getBlockSafe(world, x, y - 1, z));
    }

    // 7. Wheat & Farmland crops
    if (isCropBlock(blockId)) {
      return getBlockSafe(world, x, y - 1, z) === B.FARMLAND;
    }

    // 8. Nether Wart (only on Soul Sand)
    if (blockId === B.NETHER_WART) {
      return getBlockSafe(world, x, y - 1, z) === B.SOUL_SAND;
    }

    // 9. Sugar Cane (on sugar cane, OR on grass/dirt/sand/red_sand/moss adjacent to water/ice at y-1)
    if (blockId === B.SUGAR_CANE) {
      var belowSC = getBlockSafe(world, x, y - 1, z);
      if (belowSC === B.SUGAR_CANE) return true;
      if (belowSC === B.GRASS || belowSC === B.DIRT || belowSC === B.SAND ||
          belowSC === B.RED_SAND || belowSC === B.MOSS_BLOCK) {
        return isAdjacentToWaterOrIce(world, x, y - 1, z);
      }
      return false;
    }

    // 10. Cactus (on sand/red_sand/cactus AND no orthogonally adjacent solid block or cactus/lava)
    if (blockId === B.CACTUS) {
      var belowCac = getBlockSafe(world, x, y - 1, z);
      if (belowCac !== B.SAND && belowCac !== B.RED_SAND && belowCac !== B.CACTUS) {
        return false;
      }
      return !hasAdjacentCactusBlocker(world, x, y, z);
    }

    // 11. Bamboo
    if (blockId === B.BAMBOO) {
      var belowBam = getBlockSafe(world, x, y - 1, z);
      return (
        belowBam === B.BAMBOO || belowBam === B.GRASS || belowBam === B.DIRT ||
        belowBam === B.SAND || belowBam === B.RED_SAND || belowBam === B.GRAVEL ||
        belowBam === B.MOSS_BLOCK
      );
    }

    // 12. Lily Pad (on water or ice)
    if (blockId === B.LILY_PAD) {
      var belowLP = getBlockSafe(world, x, y - 1, z);
      return belowLP === B.WATER || belowLP === B.ICE;
    }

    // 13. Glow Berries Vine (hangs from solid block or another glow berries vine)
    if (blockId === B.GLOW_BERRIES_VINE) {
      var aboveGV = getBlockSafe(world, x, y + 1, z);
      return aboveGV === B.GLOW_BERRIES_VINE || isSolidSafe(world, x, y + 1, z);
    }

    // 14. Standard Vines (if defined in MC.BLOCKS)
    if (B.VINES && blockId === B.VINES) {
      if (getBlockSafe(world, x, y + 1, z) === B.VINES) return true;
      for (var vi = 0; vi < 4; vi++) {
        if (isSolidSafe(world, x + DIRS_4[vi][0], y, z + DIRS_4[vi][1])) return true;
      }
      return false;
    }

    // 15. Spore Blossom (ceiling-hung)
    if (blockId === B.SPORE_BLOSSOM) {
      return isSolidSafe(world, x, y + 1, z);
    }

    // 16. Dripleaf
    if (blockId === B.DRIPLEAF) {
      var belowDL = getBlockSafe(world, x, y - 1, z);
      return belowDL === B.DRIPLEAF || belowDL === B.CLAY || isSoilBlock(belowDL);
    }

    // 17. Amethyst Cluster (must touch at least one solid block)
    if (blockId === B.AMETHYST_CLUSTER) {
      for (var ai = 0; ai < 6; ai++) {
        var ad = DIRS_6[ai];
        if (isSolidSafe(world, x + ad[0], y + ad[1], z + ad[2])) return true;
      }
      return false;
    }

    // 18. Ground-supported flat/redstone/rail/carpet/snow blocks
    if (blockId === B.REDSTONE_WIRE || blockId === B.PRESSURE_PLATE ||
        blockId === B.REPEATER || blockId === B.COMPARATOR ||
        blockId === B.RAIL || blockId === B.POWERED_RAIL ||
        blockId === B.SCULK_VEIN || isCarpetBlock(blockId) ||
        (B.SNOW_LAYER && blockId === B.SNOW_LAYER)) {
      return isSolidSafe(world, x, y - 1, z);
    }

    // 19. 2-Block Doors (lower needs solid below + upper door; upper needs lower door)
    if (isDoorBlock(blockId)) {
      var isUpper = (m & 4) !== 0;
      if (isUpper) {
        return isDoorBlock(getBlockSafe(world, x, y - 1, z));
      }
      if (!isSolidSafe(world, x, y - 1, z)) return false;
      return isDoorBlock(getBlockSafe(world, x, y + 1, z));
    }

    // 20. 2-Block Beds (when bit 2 = 4 marks a 2-block synced bed, partner must exist)
    if (blockId === B.BED && (m & 4) !== 0) {
      var bOff = getBedPartnerOffset(m);
      var partnerId = getBlockSafe(world, x + bOff[0], y, z + bOff[2]);
      return partnerId === B.BED;
    }

    // 21. Fire & Soul Fire
    if (blockId === B.SOUL_FIRE) {
      if (hasAdjacentWater(world, x, y, z)) return false;
      return getBlockSafe(world, x, y - 1, z) === B.SOUL_SAND;
    }
    if (blockId === B.FIRE) {
      if (hasAdjacentWater(world, x, y, z)) return false;
      return isSolidSafe(world, x, y - 1, z) || hasAdjacentFlammable(world, x, y, z);
    }

    return true;
  }

  /**
   * Check whether a block can be PLACED at (x, y, z) with intended meta and raycast hit.
   */
  function canPlaceBlock(world, blockId, x, y, z, meta, hit) {
    var B = getBlocks();
    var maxY = getChunkY();
    if (!world || y < 0 || y >= maxY) return false;

    var existing = getBlockSafe(world, x, y, z);
    if (!isReplaceableBlock(existing)) return false;

    // 2-block door placement needs solid ground + replaceable cell at y+1
    if (isDoorBlock(blockId)) {
      if (y + 1 >= maxY) return false;
      if (!isSolidSafe(world, x, y - 1, z)) return false;
      return isReplaceableBlock(getBlockSafe(world, x, y + 1, z));
    }

    // 2-block bed placement needs both foot & head cells replaceable and supported
    if (blockId === B.BED) {
      var facing = (meta !== undefined ? meta : 0) & 3;
      var off = FACING_OFFSETS[facing] || FACING_OFFSETS[0];
      var hx = x + off[0], hz = z + off[2];
      if (!isReplaceableBlock(getBlockSafe(world, hx, y, hz))) return false;
      return true;
    }

    // Torch cannot be placed on ceiling
    if ((blockId === B.TORCH || blockId === B.REDSTONE_TORCH) && hit && hit.ny < 0) {
      return false;
    }

    return hasValidSupport(world, blockId, x, y, z, meta);
  }

  // =========================================================================
  // 2-Block Bed & Door Sync Helpers
  // =========================================================================

  function resolveFacingInput(facingOrYaw, isYaw) {
    if (typeof facingOrYaw !== 'number' || !isFinite(facingOrYaw)) return 0;
    if (!isYaw && Number.isInteger(facingOrYaw) && facingOrYaw >= 0 && facingOrYaw <= 3) {
      return facingOrYaw & 3;
    }
    // Convert player yaw (radians: 0 = -Z, PI/2 = +X, PI = +Z, -PI/2 = -X) to facing 0..3
    // FACING_OFFSETS: 0:+Z, 1:-Z, 2:-X, 3:+X
    var fx = Math.sin(facingOrYaw);
    var fz = -Math.cos(facingOrYaw);
    if (Math.abs(fz) >= Math.abs(fx)) {
      return fz >= 0 ? 0 : 1;
    }
    return fx >= 0 ? 3 : 2;
  }

  function placeBedDetailed(world, x, y, z, facingOrYaw, opts) {
    var B = getBlocks();
    var f = resolveFacingInput(facingOrYaw, !!(opts && opts.isYaw));
    var off = FACING_OFFSETS[f] || FACING_OFFSETS[0];
    var hx = x + off[0], hz = z + off[2];
    if (!canPlaceBlock(world, B.BED, x, y, z, f)) {
      return { ok: false, foot: [x, y, z], head: [hx, y, hz], facing: f };
    }

    // bit 2 (4) = 2-block synced bed; bit 3 (8) = head half
    var footMeta = f | 4;
    var headMeta = f | 4 | 8;
    setBlockSafe(world, x, y, z, B.BED, footMeta, { skipPhysics: true });
    setBlockSafe(world, hx, y, hz, B.BED, headMeta, { skipPhysics: true });
    return { ok: true, foot: [x, y, z], head: [hx, y, hz], facing: f };
  }

  function placeBed(world, x, y, z, facing) {
    return placeBedDetailed(world, x, y, z, facing).ok;
  }

  function breakBed(world, x, y, z, meta, ctx) {
    var B = getBlocks();
    var m = meta !== undefined ? meta : getMetaSafe(world, x, y, z);
    setBlockSafe(world, x, y, z, B.AIR, 0, { skipPhysics: true });
    if ((m & 4) !== 0) {
      var off = getBedPartnerOffset(m);
      var px = x + off[0], pz = z + off[2];
      if (getBlockSafe(world, px, y, pz) === B.BED) {
        setBlockSafe(world, px, y, pz, B.AIR, 0, { skipPhysics: true });
      }
    }
    if (!ctx || ctx.drop !== false) {
      spawnDropSafe(ctx, x + 0.5, y + 0.5, z + 0.5, B.BED || 52, 1);
    }
    return true;
  }

  function syncDoorToggle(world, x, y, z) {
    var B = getBlocks();
    var id = getBlockSafe(world, x, y, z);
    if (!isDoorBlock(id)) return false;
    var m = getMetaSafe(world, x, y, z);
    var nextId = (id === B.OAK_DOOR_CLOSED) ? B.OAK_DOOR_OPEN : B.OAK_DOOR_CLOSED;
    setBlockSafe(world, x, y, z, nextId, m, { skipPhysics: true });
    var partnerY = (m & 4) ? (y - 1) : (y + 1);
    var partnerId = getBlockSafe(world, x, partnerY, z);
    if (isDoorBlock(partnerId)) {
      var pm = getMetaSafe(world, x, partnerY, z);
      setBlockSafe(world, x, partnerY, z, nextId, pm, { skipPhysics: true });
    }
    return nextId === B.OAK_DOOR_OPEN;
  }

  function toggleFenceGate(world, x, y, z) {
    var id = getBlockSafe(world, x, y, z);
    if (!isFenceGateBlock(id)) return false;
    var m = getMetaSafe(world, x, y, z);
    var nextM = m ^ 4;
    setMetaSafe(world, x, y, z, nextM);
    return (nextM & 4) !== 0;
  }

  // =========================================================================
  // Portal Frame Collapse Validation
  // =========================================================================

  function collapseBrokenPortal(world, ox, oy, oz) {
    var B = getBlocks();
    var PORTAL = B.PORTAL || 46;
    var OBSIDIAN = B.OBSIDIAN || 43;

    // Gather adjacent portal seeds
    var seeds = [];
    if (getBlockSafe(world, ox, oy, oz) === PORTAL) seeds.push([ox, oy, oz]);
    for (var d = 0; d < 6; d++) {
      var nx = ox + DIRS_6[d][0], ny = oy + DIRS_6[d][1], nz = oz + DIRS_6[d][2];
      if (getBlockSafe(world, nx, ny, nz) === PORTAL) {
        seeds.push([nx, ny, nz]);
      }
    }
    if (seeds.length === 0) return 0;

    // Flood-fill connected portal component
    var visited = new Set();
    var component = [];
    var queue = [];
    for (var s = 0; s < seeds.length; s++) {
      var sk = seeds[s][0] + ',' + seeds[s][1] + ',' + seeds[s][2];
      if (!visited.has(sk)) {
        visited.add(sk);
        queue.push(seeds[s]);
      }
    }

    var minX = Infinity, maxX = -Infinity;
    var minY = Infinity, maxY = -Infinity;
    var minZ = Infinity, maxZ = -Infinity;

    var head = 0;
    while (head < queue.length && component.length < MAX_PORTAL_FLOOD) {
      var cur = queue[head++];
      component.push(cur);
      if (cur[0] < minX) minX = cur[0];
      if (cur[0] > maxX) maxX = cur[0];
      if (cur[1] < minY) minY = cur[1];
      if (cur[1] > maxY) maxY = cur[1];
      if (cur[2] < minZ) minZ = cur[2];
      if (cur[2] > maxZ) maxZ = cur[2];

      for (var i = 0; i < 6; i++) {
        var px = cur[0] + DIRS_6[i][0];
        var py = cur[1] + DIRS_6[i][1];
        var pz = cur[2] + DIRS_6[i][2];
        var pk = px + ',' + py + ',' + pz;
        if (!visited.has(pk) && getBlockSafe(world, px, py, pz) === PORTAL) {
          visited.add(pk);
          queue.push([px, py, pz]);
        }
      }
    }

    // Validate rectangular interior enclosed by OBSIDIAN frame
    var valid = true;
    var flatZ = (minZ === maxZ);
    var flatX = (minX === maxX);
    if (!flatZ && !flatX) {
      valid = false;
    } else {
      var axis = flatZ ? 'x' : 'z';
      var minU = axis === 'x' ? minX : minZ;
      var maxU = axis === 'x' ? maxX : maxZ;
      var fixed = axis === 'x' ? minZ : minX;
      var w = maxU - minU + 1;
      var h = maxY - minY + 1;
      if (w < 2 || h < 3 || component.length !== w * h) {
        valid = false;
      } else {
        for (var u = minU; u <= maxU && valid; u++) {
          var bx1 = axis === 'x' ? u : fixed;
          var bz1 = axis === 'x' ? fixed : u;
          if (getBlockSafe(world, bx1, minY - 1, bz1) !== OBSIDIAN ||
              getBlockSafe(world, bx1, maxY + 1, bz1) !== OBSIDIAN) {
            valid = false;
          }
        }
        for (var y = minY; y <= maxY && valid; y++) {
          var lx = axis === 'x' ? (minU - 1) : fixed;
          var lz = axis === 'x' ? fixed : (minU - 1);
          var rx = axis === 'x' ? (maxU + 1) : fixed;
          var rz = axis === 'x' ? fixed : (maxU + 1);
          if (getBlockSafe(world, lx, y, lz) !== OBSIDIAN ||
              getBlockSafe(world, rx, y, rz) !== OBSIDIAN) {
            valid = false;
          }
        }
      }
    }

    if (valid) return 0;

    for (var c = 0; c < component.length; c++) {
      setBlockSafe(world, component[c][0], component[c][1], component[c][2], B.AIR, 0, { skipPhysics: true });
    }
    return component.length;
  }

  // =========================================================================
  // Redstone Torch Inversion Helper
  // =========================================================================

  function isExternalRedstonePower(world, x, y, z, excludeX, excludeY, excludeZ) {
    var B = getBlocks();
    var WIRE = B.REDSTONE_WIRE || 66;
    var RTORCH = B.REDSTONE_TORCH || 67;
    var LEVER = B.LEVER || 68;
    var BTN = B.STONE_BUTTON || 69;
    var PLATE = B.PRESSURE_PLATE || 70;
    var REPEATER = B.REPEATER || 87;

    for (var d = 0; d < 6; d++) {
      var nx = x + DIRS_6[d][0];
      var ny = y + DIRS_6[d][1];
      var nz = z + DIRS_6[d][2];
      if (nx === excludeX && ny === excludeY && nz === excludeZ) continue;
      var nid = getBlockSafe(world, nx, ny, nz);
      var nmeta = getMetaSafe(world, nx, ny, nz);
      if (nid === LEVER && (nmeta & 8) !== 0) return true;
      if (nid === BTN && (nmeta & 8) !== 0) return true;
      if (nid === PLATE && (nmeta & 1) !== 0) return true;
      if (nid === RTORCH && (nmeta & 8) === 0) return true;
      if (nid === WIRE && (nmeta & 15) > 0) return true;
      if (nid === REPEATER && (nmeta & 16) !== 0) {
        var dir = FACING_OFFSETS[nmeta & 3] || FACING_OFFSETS[0];
        if (nx + dir[0] === x && ny === y && nz + dir[2] === z) return true;
      }
    }
    return false;
  }

  /**
   * Update Redstone Torch inversion state (meta bit 3 = 8 means OFF/inverted).
   * Matches mesher.js line 2690 (`isUnlit = (m & 8) !== 0`) and world.js `_isRedstonePowerSource`.
   */
  function updateRedstoneTorch(world, x, y, z) {
    var B = getBlocks();
    var RTORCH = B.REDSTONE_TORCH || 67;
    if (getBlockSafe(world, x, y, z) !== RTORCH) return false;
    var m = getMetaSafe(world, x, y, z);
    var mount = m & 7;
    var off = getWallMountSupportOffset(mount);
    var supX = x + off[0];
    var supY = y + off[1];
    var supZ = z + off[2];
    if (!isSolidSafe(world, supX, supY, supZ)) return false;

    var supportPowered = isExternalRedstonePower(world, supX, supY, supZ, x, y, z);
    var currentlyOff = (m & 8) !== 0;
    if (supportPowered !== currentlyOff) {
      var nextMeta = supportPowered ? (m | 8) : (m & ~8);
      setMetaSafe(world, x, y, z, nextMeta, { skipRelight: false });
      return true;
    }
    return false;
  }

  // =========================================================================
  // Sponge Water Absorption (Java Edition: Manhattan dist <= 6, max 65 water)
  // =========================================================================

  function absorbWaterWithSponge(world, x, y, z, ctx) {
    var B = getBlocks();
    var SPONGE = B.SPONGE;
    var WET_SPONGE = B.WET_SPONGE;
    var WATER = B.WATER || 12;

    var bid = getBlockSafe(world, x, y, z);
    var isDrySponge = (SPONGE && bid === SPONGE) || (ctx && ctx.forceSponge);
    var isWetSponge = (WET_SPONGE && bid === WET_SPONGE);

    // Wet sponge dries instantly in the Nether
    if (isWetSponge && world && world.dimension === 'nether') {
      if (SPONGE) setBlockSafe(world, x, y, z, SPONGE, 0, { skipPhysics: true });
      playSoundSafe(ctx, 'playFizz');
      return { absorbed: 0, driedInNether: true };
    }

    if (!isDrySponge) return { absorbed: 0, driedInNether: false };

    var visited = new Set();
    var queue = [[x, y, z, 0]];
    visited.add(x + ',' + y + ',' + z);
    var absorbed = 0;
    var head = 0;

    while (head < queue.length && absorbed < MAX_SPONGE_BLOCKS) {
      var cur = queue[head++];
      var cx = cur[0], cy = cur[1], cz = cur[2], dist = cur[3];
      if (dist >= MAX_SPONGE_RANGE) continue;

      for (var d = 0; d < 6; d++) {
        var nx = cx + DIRS_6[d][0];
        var ny = cy + DIRS_6[d][1];
        var nz = cz + DIRS_6[d][2];
        var key = nx + ',' + ny + ',' + nz;
        if (visited.has(key)) continue;
        visited.add(key);

        if (getBlockSafe(world, nx, ny, nz) === WATER) {
          setBlockSafe(world, nx, ny, nz, B.AIR, 0, { triggerFluid: false, skipPhysics: true });
          absorbed++;
          if (absorbed >= MAX_SPONGE_BLOCKS) break;
          queue.push([nx, ny, nz, dist + 1]);
        }
      }
    }

    if (absorbed > 0) {
      if (WET_SPONGE) {
        setBlockSafe(world, x, y, z, WET_SPONGE, 0, { skipPhysics: true });
      } else if (SPONGE) {
        setMetaSafe(world, x, y, z, 1);
      }
      playSoundSafe(ctx, 'playSplash');
    }

    return { absorbed: absorbed, driedInNether: false };
  }

  // =========================================================================
  // Tree Sapling Growth & Leaf Decay (Java Edition)
  // =========================================================================

  function getWoodAndLeavesForSapling(saplingId) {
    var B = getBlocks();
    if (B.BIRCH_SAPLING && saplingId === B.BIRCH_SAPLING) {
      return { log: B.BIRCH_LOG || 17, leaves: B.BIRCH_LEAVES || 19, heightMin: 5, heightMax: 7 };
    }
    if (B.SPRUCE_SAPLING && saplingId === B.SPRUCE_SAPLING) {
      return { log: B.SPRUCE_LOG || 20, leaves: B.SPRUCE_LEAVES || 22, heightMin: 6, heightMax: 8, pine: true };
    }
    if (B.JUNGLE_SAPLING && saplingId === B.JUNGLE_SAPLING) {
      return { log: B.JUNGLE_LOG || 190, leaves: B.JUNGLE_LEAVES || 192, heightMin: 6, heightMax: 9 };
    }
    if (B.ACACIA_SAPLING && saplingId === B.ACACIA_SAPLING) {
      return { log: B.ACACIA_LOG || 194, leaves: B.ACACIA_LEAVES || 196, heightMin: 5, heightMax: 6 };
    }
    if (B.CHERRY_SAPLING && saplingId === B.CHERRY_SAPLING) {
      return { log: B.CHERRY_LOG || 199, leaves: B.CHERRY_LEAVES || 201, heightMin: 5, heightMax: 7 };
    }
    return { log: B.OAK_LOG || 14, leaves: B.OAK_LEAVES || 16, heightMin: 4, heightMax: 6 };
  }

  function growSapling(world, x, y, z, saplingId, ctx) {
    var B = getBlocks();
    var maxY = getChunkY();
    var spec = getWoodAndLeavesForSapling(saplingId);
    var height = spec.heightMin + Math.floor(rngVal(ctx) * (spec.heightMax - spec.heightMin + 1));

    if (y + height + 2 >= maxY) return false;

    // Require clear vertical headroom for trunk & canopy
    for (var cy = 1; cy <= height + 1; cy++) {
      var checkId = getBlockSafe(world, x, y + cy, z);
      if (checkId !== B.AIR && !isLeafBlock(checkId) && checkId !== saplingId) {
        return false;
      }
    }

    // Replace soil under trunk with dirt (vanilla Java behavior)
    if (getBlockSafe(world, x, y - 1, z) === B.GRASS) {
      setBlockSafe(world, x, y - 1, z, B.DIRT, 0, { skipPhysics: true });
    }

    // Place trunk
    for (var ty = 0; ty < height; ty++) {
      setBlockSafe(world, x, y + ty, z, spec.log, 0, { skipPhysics: true });
    }

    // Place natural (non-persistent, meta=0) leaf canopy
    var topY = y + height;
    for (var dy = -2; dy <= 1; dy++) {
      var rad = (dy === 1) ? 1 : (dy === 0 ? 1 : 2);
      if (spec.pine) {
        rad = (dy === 1) ? 0 : (dy === 0 ? 1 : (dy === -1 ? 2 : 1));
      }
      for (var dx = -rad; dx <= rad; dx++) {
        for (var dz = -rad; dz <= rad; dz++) {
          if (dx === 0 && dz === 0 && dy < 0) continue;
          if (rad >= 2 && Math.abs(dx) === rad && Math.abs(dz) === rad && (dy === 0 || rngVal(ctx) < 0.5)) {
            continue;
          }
          var lx = x + dx, ly = topY + dy, lz = z + dz;
          if (ly < 1 || ly >= maxY) continue;
          if (getBlockSafe(world, lx, ly, lz) === B.AIR) {
            setBlockSafe(world, lx, ly, lz, spec.leaves, 0, { skipPhysics: true });
          }
        }
      }
    }

    return true;
  }

  /**
   * Java Edition leaf decay BFS: returns true if a log is reachable within
   * maxDist (6) steps through connected leaf blocks.
   */
  function isLeafConnectedToLog(world, x, y, z, maxDist) {
    var limit = typeof maxDist === 'number' ? maxDist : MAX_LEAF_DECAY_DIST;
    var visited = new Set();
    var queue = [[x, y, z, 0]];
    visited.add(x + ',' + y + ',' + z);
    var head = 0;

    while (head < queue.length && visited.size < MAX_LEAF_BFS_NODES) {
      var cur = queue[head++];
      var cx = cur[0], cy = cur[1], cz = cur[2], dist = cur[3];
      if (dist >= limit) continue;

      for (var d = 0; d < 6; d++) {
        var nx = cx + DIRS_6[d][0];
        var ny = cy + DIRS_6[d][1];
        var nz = cz + DIRS_6[d][2];
        var nid = getBlockSafe(world, nx, ny, nz);
        if (isLogBlock(nid)) return true;
        if (isLeafBlock(nid)) {
          var key = nx + ',' + ny + ',' + nz;
          if (!visited.has(key)) {
            visited.add(key);
            queue.push([nx, ny, nz, dist + 1]);
          }
        }
      }
    }

    return false;
  }

  function rollLeafDrops(leafId, ctx) {
    var B = getBlocks();
    var I = getItems();
    var drops = [];
    var saplingId = getSaplingForLeaf(leafId);
    if (saplingId > 0 && rngVal(ctx) < 0.05) {
      drops.push({ id: saplingId, count: 1 });
    }
    if (rngVal(ctx) < 0.02) {
      var sticks = 1 + Math.floor(rngVal(ctx) * 2);
      drops.push({ id: I.STICK || 100, count: sticks });
    }
    if (leafId === B.OAK_LEAVES && rngVal(ctx) < 0.02) {
      drops.push({ id: I.APPLE || 134, count: 1 });
    }
    return drops;
  }

  function tickLeafDecayAt(world, x, y, z, ctx) {
    var B = getBlocks();
    var id = getBlockSafe(world, x, y, z);
    if (!isLeafBlock(id)) return false;

    // Bit 0 (1) marks player-placed persistent leaves that never decay
    var meta = getMetaSafe(world, x, y, z);
    if ((meta & 1) !== 0) return false;

    if (isLeafConnectedToLog(world, x, y, z, MAX_LEAF_DECAY_DIST)) {
      return false;
    }

    setBlockSafe(world, x, y, z, B.AIR, 0, { skipPhysics: true });
    var drops = rollLeafDrops(id, ctx);
    for (var i = 0; i < drops.length; i++) {
      spawnDropSafe(ctx, x + 0.5, y + 0.5, z + 0.5, drops[i].id, drops[i].count);
    }
    return true;
  }

  // =========================================================================
  // Farming, Bonemeal, Grass & Plant Growth
  // =========================================================================

  function isNearWater(world, x, y, z, radius) {
    if (world && typeof world.isNearWater === 'function') {
      return !!world.isNearWater(x, y, z, radius || 4);
    }
    var B = getBlocks();
    var r = radius || 4;
    for (var dy = 0; dy <= 1; dy++) {
      for (var dz = -r; dz <= r; dz++) {
        for (var dx = -r; dx <= r; dx++) {
          if (getBlockSafe(world, x + dx, y + dy, z + dz) === B.WATER) return true;
        }
      }
    }
    return false;
  }

  function tillFarmland(world, x, y, z, ctx) {
    var B = getBlocks();
    var id = getBlockSafe(world, x, y, z);
    if (id !== B.GRASS && id !== B.DIRT && id !== B.PATH_BLOCK) return false;
    var above = getBlockSafe(world, x, y + 1, z);
    if (above !== B.AIR && above !== B.TALL_GRASS) return false;
    if (above === B.TALL_GRASS) {
      setBlockSafe(world, x, y + 1, z, B.AIR, 0, { skipPhysics: true });
    }
    var wet = isNearWater(world, x, y, z, 4) ? 1 : 0;
    setBlockSafe(world, x, y, z, B.FARMLAND, wet, { skipPhysics: true });
    playSoundSafe(ctx, 'playHoeTill');
    return true;
  }

  function trampleFarmland(world, x, y, z, ctx) {
    var B = getBlocks();
    if (getBlockSafe(world, x, y, z) !== B.FARMLAND) return false;
    setBlockSafe(world, x, y, z, B.DIRT, 0, { skipPhysics: true });
    var above = getBlockSafe(world, x, y + 1, z);
    if (isCropBlock(above)) {
      var am = getMetaSafe(world, x, y + 1, z);
      setBlockSafe(world, x, y + 1, z, B.AIR, 0, { skipPhysics: true });
      var drops = getDetachedDrop(above, am, ctx);
      for (var i = 0; i < drops.length; i++) {
        spawnDropSafe(ctx, x + 0.5, y + 1.5, z + 0.5, drops[i].id, drops[i].count);
      }
    }
    return true;
  }

  function growColumnPlant(world, x, y, z, blockId, maxHeight, ctx) {
    var B = getBlocks();
    var maxY = getChunkY();

    // Find bottom and top of the contiguous plant column
    var botY = y;
    while (botY > 1 && getBlockSafe(world, x, botY - 1, z) === blockId) botY--;
    var topY = y;
    while (topY + 1 < maxY && getBlockSafe(world, x, topY + 1, z) === blockId) topY++;

    var curHeight = topY - botY + 1;
    if (curHeight >= maxHeight) return false;
    var nextY = topY + 1;
    if (nextY >= maxY || getBlockSafe(world, x, nextY, z) !== B.AIR) return false;

    // Validate base support before growing
    if (!hasValidSupport(world, blockId, x, botY, z, getMetaSafe(world, x, botY, z))) {
      return false;
    }

    // Cactus classic auto-farm mechanic: if a solid block is adjacent to the new top, pop off & drop!
    if (blockId === B.CACTUS && hasAdjacentCactusBlocker(world, x, nextY, z)) {
      spawnDropSafe(ctx, x + 0.5, nextY + 0.5, z + 0.5, B.CACTUS, 1);
      return true;
    }

    if (blockId === B.BAMBOO) {
      setMetaSafe(world, x, topY, z, 0);
      setBlockSafe(world, x, nextY, z, B.BAMBOO, 1, { skipPhysics: true });
      return true;
    }

    setBlockSafe(world, x, nextY, z, blockId, 0, { skipPhysics: true });
    return true;
  }

  function applyBonemeal(world, x, y, z, ctx) {
    var B = getBlocks();
    var maxY = getChunkY();
    var id = getBlockSafe(world, x, y, z);

    // 1. Wheat & farmland crops
    if (isCropBlock(id)) {
      var m = getMetaSafe(world, x, y, z);
      var stage = m & 3;
      if (stage >= 3) return false;
      var boost = 1 + (rngVal(ctx) < 0.5 ? 1 : 0);
      setMetaSafe(world, x, y, z, Math.min(3, stage + boost));
      return true;
    }

    // 2. Nether Wart
    if (id === B.NETHER_WART) {
      var nw = getMetaSafe(world, x, y, z) & 3;
      if (nw >= 3) return false;
      setMetaSafe(world, x, y, z, Math.min(3, nw + 1));
      return true;
    }

    // 3. Sugar Cane (up to 3 tall)
    if (id === B.SUGAR_CANE) {
      return growColumnPlant(world, x, y, z, B.SUGAR_CANE, SUGAR_CANE_MAX_HEIGHT, ctx);
    }

    // 4. Cactus (up to 3 tall; drops if adjacent to solid block)
    if (id === B.CACTUS) {
      return growColumnPlant(world, x, y, z, B.CACTUS, CACTUS_MAX_HEIGHT, ctx);
    }

    // 5. Bamboo (grows 1..2 blocks up to 16)
    if (id === B.BAMBOO) {
      var g1 = growColumnPlant(world, x, y, z, B.BAMBOO, 16, ctx);
      if (g1 && rngVal(ctx) < 0.6) {
        growColumnPlant(world, x, y, z, B.BAMBOO, 16, ctx);
      }
      return g1;
    }

    // 6. Saplings (45% chance per bonemeal, or 100% if ctx.forceGrow)
    if (isSaplingBlock(id)) {
      if ((ctx && ctx.forceGrow) || rngVal(ctx) < 0.45) {
        return growSapling(world, x, y, z, id, ctx);
      }
      return true; // Bonemeal consumed even on non-growth roll (Java Edition)
    }

    // 7. Grass Block -> grows Tall Grass / Poppy / Dandelion in 5x5
    if (id === B.GRASS) {
      var grewAny = false;
      for (var dx = -2; dx <= 2; dx++) {
        for (var dz = -2; dz <= 2; dz++) {
          if (rngVal(ctx) > 0.45) continue;
          var gx = x + dx, gz = z + dz;
          if (y + 1 < maxY && getBlockSafe(world, gx, y, gz) === B.GRASS && getBlockSafe(world, gx, y + 1, gz) === B.AIR) {
            var r = rngVal(ctx);
            var flora = r < 0.72 ? B.TALL_GRASS : (r < 0.86 ? B.POPPY : B.DANDELION);
            setBlockSafe(world, gx, y + 1, gz, flora, 0, { skipPhysics: true });
            grewAny = true;
          }
        }
      }
      return grewAny;
    }

    // 8. Moss Block -> spreads moss to stone/dirt + spawns flora
    if (id === B.MOSS_BLOCK) {
      var mossSpread = false;
      for (var mdx = -2; mdx <= 2; mdx++) {
        for (var mdz = -2; mdz <= 2; mdz++) {
          if (rngVal(ctx) > 0.5) continue;
          var mx = x + mdx, mz = z + mdz;
          var target = getBlockSafe(world, mx, y, mz);
          if (target === B.STONE || target === B.DIRT || target === B.GRASS || target === B.DEEPSLATE) {
            setBlockSafe(world, mx, y, mz, B.MOSS_BLOCK, 0, { skipPhysics: true });
            mossSpread = true;
          }
          if (y + 1 < maxY && getBlockSafe(world, mx, y, mz) === B.MOSS_BLOCK &&
              getBlockSafe(world, mx, y + 1, mz) === B.AIR && rngVal(ctx) < 0.35) {
            setBlockSafe(world, mx, y + 1, mz, B.TALL_GRASS, 0, { skipPhysics: true });
            mossSpread = true;
          }
        }
      }
      return mossSpread;
    }

    // 9. Glow Berries Vine -> grows downward 1 block
    if (id === B.GLOW_BERRIES_VINE) {
      var curY = y;
      while (curY > 1 && getBlockSafe(world, x, curY - 1, z) === B.GLOW_BERRIES_VINE) curY--;
      if (curY > 1 && getBlockSafe(world, x, curY - 1, z) === B.AIR) {
        setBlockSafe(world, x, curY - 1, z, B.GLOW_BERRIES_VINE, 0, { skipPhysics: true });
        return true;
      }
      return false;
    }

    // 10. Sweet Berry Bush (if present in registry) -> advances growth stage
    if (B.SWEET_BERRY_BUSH && id === B.SWEET_BERRY_BUSH) {
      var sbm = getMetaSafe(world, x, y, z) & 3;
      if (sbm >= 3) return false;
      setMetaSafe(world, x, y, z, Math.min(3, sbm + 1));
      return true;
    }

    return false;
  }

  function applyBonemealDetailed(world, x, y, z, ctx) {
    var B = getBlocks();
    var id = getBlockSafe(world, x, y, z);
    var ok = applyBonemeal(world, x, y, z, ctx);
    if (!ok) return { ok: false, consumed: false, action: null, pos: [x, y, z], blockId: id };
    var action = 'grow';
    if (id === B.GRASS) action = 'growFlora';
    else if (id === B.MOSS_BLOCK) action = 'spreadMoss';
    else if (isSaplingBlock(id)) action = 'growSapling';
    else if (isCropBlock(id) || id === B.NETHER_WART) action = 'growCrop';
    else if (id === B.SUGAR_CANE || id === B.CACTUS || id === B.BAMBOO || id === B.GLOW_BERRIES_VINE) action = 'growPlant';
    return { ok: true, consumed: true, action: action, pos: [x, y, z], blockId: id };
  }

  function createDirtPath(world, x, y, z, ctx) {
    var B = getBlocks();
    var pathId = B.PATH_BLOCK || 241;
    var id = getBlockSafe(world, x, y, z);
    if (id !== B.GRASS && id !== B.DIRT && id !== B.MOSS_BLOCK) return false;
    var above = getBlockSafe(world, x, y + 1, z);
    if (above !== B.AIR && above !== B.TALL_GRASS) return false;
    if (above === B.TALL_GRASS) {
      setBlockSafe(world, x, y + 1, z, B.AIR, 0, { skipPhysics: true });
    }
    setBlockSafe(world, x, y, z, pathId, 0, { skipPhysics: true });
    playSoundSafe(ctx, 'playPlace', 'dirt');
    return true;
  }

  function stripLog(world, x, y, z, ctx) {
    var B = getBlocks();
    var id = getBlockSafe(world, x, y, z);
    if (!isLogBlock(id)) return false;
    var strippedMap = {};
    if (B.OAK_LOG && B.STRIPPED_OAK_LOG) strippedMap[B.OAK_LOG] = B.STRIPPED_OAK_LOG;
    if (B.BIRCH_LOG && B.STRIPPED_BIRCH_LOG) strippedMap[B.BIRCH_LOG] = B.STRIPPED_BIRCH_LOG;
    if (B.SPRUCE_LOG && B.STRIPPED_SPRUCE_LOG) strippedMap[B.SPRUCE_LOG] = B.STRIPPED_SPRUCE_LOG;
    if (B.JUNGLE_LOG && B.STRIPPED_JUNGLE_LOG) strippedMap[B.JUNGLE_LOG] = B.STRIPPED_JUNGLE_LOG;
    if (B.ACACIA_LOG && B.STRIPPED_ACACIA_LOG) strippedMap[B.ACACIA_LOG] = B.STRIPPED_ACACIA_LOG;
    if (B.CHERRY_LOG && B.STRIPPED_CHERRY_LOG) strippedMap[B.CHERRY_LOG] = B.STRIPPED_CHERRY_LOG;
    if (B.CRIMSON_STEM && B.STRIPPED_CRIMSON_STEM) strippedMap[B.CRIMSON_STEM] = B.STRIPPED_CRIMSON_STEM;
    if (B.WARPED_STEM && B.STRIPPED_WARPED_STEM) strippedMap[B.WARPED_STEM] = B.STRIPPED_WARPED_STEM;
    var strippedId = strippedMap[id];
    if (!strippedId) return false;
    var m = getMetaSafe(world, x, y, z);
    setBlockSafe(world, x, y, z, strippedId, m, { skipPhysics: true });
    playSoundSafe(ctx, 'playPlace', 'wood');
    return true;
  }

  function ringBell(world, x, y, z, ctx) {
    var B = getBlocks();
    var id = getBlockSafe(world, x, y, z);
    if (!B.BELL || id !== B.BELL) return { ok: false, alerted: 0 };
    playSoundSafe(ctx, 'playBellRing');
    var alerted = 0;
    var entities = ctx && ctx.entities;
    if (entities && Array.isArray(entities.mobs)) {
      for (var i = 0; i < entities.mobs.length; i++) {
        var m = entities.mobs[i];
        if (!m || !m.alive) continue;
        var dist = Math.hypot((m.x || 0) - (x + 0.5), (m.y || 0) - (y + 0.5), (m.z || 0) - (z + 0.5));
        if (m.type === 'villager' && dist <= 32) {
          m.bellAlertTimer = 12.0;
          m.panicTimer = Math.max(m.panicTimer || 0, 5.0);
          alerted++;
        } else if (!m.passive && dist <= 32) {
          m.bellHighlightTimer = 3.0;
          alerted++;
        }
      }
    }
    return { ok: true, pos: [x, y, z], alerted: alerted };
  }

  function teleportDragonEgg(world, x, y, z, ctx) {
    var B = getBlocks();
    if (!B.DRAGON_EGG || getBlockSafe(world, x, y, z) !== B.DRAGON_EGG) return { ok: false };
    var maxY = getChunkY();
    for (var attempt = 0; attempt < 32; attempt++) {
      var tx = x + Math.floor((rngVal(ctx) - 0.5) * 30);
      var ty = Math.max(1, Math.min(maxY - 2, y + Math.floor((rngVal(ctx) - 0.5) * 14)));
      var tz = z + Math.floor((rngVal(ctx) - 0.5) * 30);
      if (tx === x && ty === y && tz === z) continue;
      if (getBlockSafe(world, tx, ty, tz) !== B.AIR) continue;
      if (typeof world.getChunk === 'function' && !world.getChunk(tx >> 4, tz >> 4)) continue;
      setBlockSafe(world, x, y, z, B.AIR, 0, { skipPhysics: true });
      setBlockSafe(world, tx, ty, tz, B.DRAGON_EGG, 0, { skipPhysics: true });
      var entities = ctx && ctx.entities;
      if (entities && typeof entities.spawnPortalParticle === 'function') {
        for (var p = 0; p < 12; p++) {
          var t = p / 11;
          entities.spawnPortalParticle(
            x + 0.5 + (tx - x) * t,
            y + 0.5 + (ty - y) * t,
            z + 0.5 + (tz - z) * t
          );
        }
      }
      playSoundSafe(ctx, 'playPortal');
      return { ok: true, from: [x, y, z], to: [tx, ty, tz] };
    }
    return { ok: false };
  }

  /**
   * Perform a single random tick on block (x, y, z):
   * handles grass spread/death, farmland hydration/dry reversion,
   * wheat/nether wart/sugar cane/cactus/bamboo/sapling growth, and leaf decay.
   */
  function tickRandomBlock(world, x, y, z, ctx) {
    var B = getBlocks();
    var id = getBlockSafe(world, x, y, z);
    if (!id) return false;

    // Leaf decay (works in all dimensions)
    if (isLeafBlock(id)) {
      return tickLeafDecayAt(world, x, y, z, ctx);
    }

    // Nether Wart growth (works in all dimensions on Soul Sand)
    if (id === B.NETHER_WART) {
      var nwStage = getMetaSafe(world, x, y, z) & 3;
      if (nwStage < 3 && getBlockSafe(world, x, y - 1, z) === B.SOUL_SAND) {
        if (rngVal(ctx) < 0.35) {
          setMetaSafe(world, x, y, z, nwStage + 1);
          return true;
        }
      }
      return false;
    }

    // Fire random tick
    if (id === B.FIRE || id === B.SOUL_FIRE) {
      return tickFireAt(world, x, y, z, ctx);
    }

    var aboveId = getBlockSafe(world, x, y + 1, z);
    var aboveInfo = getBlockInfo(aboveId);
    var aboveOpaque = !!(aboveInfo && aboveInfo.opaque);

    // Grass decay under opaque/fluid blocks (or light < 4)
    if (id === B.GRASS) {
      if (aboveOpaque || aboveId === B.WATER || aboveId === B.LAVA ||
          (aboveInfo && aboveInfo.solid && getLightAt(world, x, y + 1, z) < 4)) {
        setBlockSafe(world, x, y, z, B.DIRT, 0, { skipPhysics: true });
        return true;
      }
      // Grass spread to nearby dirt (Java: internal light >= 9 above grass, target dirt has light >= 4 & non-opaque above)
      if (getLightAt(world, x, y + 1, z) >= 9) {
        var sdx = Math.floor(rngVal(ctx) * 3) - 1;
        var sdy = Math.floor(rngVal(ctx) * 5) - 3; // -3..+1 (Java spreads up 1, down 3)
        var sdz = Math.floor(rngVal(ctx) * 3) - 1;
        var tx = x + sdx, ty = y + sdy, tz = z + sdz;
        if (getBlockSafe(world, tx, ty, tz) === B.DIRT) {
          var tAbove = getBlockSafe(world, tx, ty + 1, tz);
          var tAboveInfo = getBlockInfo(tAbove);
          var tAboveOpaque = !!(tAboveInfo && tAboveInfo.opaque);
          if (!tAboveOpaque && tAbove !== B.WATER && tAbove !== B.LAVA && getLightAt(world, tx, ty + 1, tz) >= 4) {
            setBlockSafe(world, tx, ty, tz, B.GRASS, 0, { skipPhysics: true });
            return true;
          }
        }
      }
      return false;
    }

    // Dirt catching grass from adjacent grass (supports deterministic single-cell ticks too)
    if (id === B.DIRT && !aboveOpaque && aboveId !== B.WATER && aboveId !== B.LAVA) {
      if (getLightAt(world, x, y + 1, z) >= 9) {
        for (var gdy = -1; gdy <= 1; gdy++) {
          for (var gdz = -1; gdz <= 1; gdz++) {
            for (var gdx = -1; gdx <= 1; gdx++) {
              if (getBlockSafe(world, x + gdx, y + gdy, z + gdz) === B.GRASS) {
                setBlockSafe(world, x, y, z, B.GRASS, 0, { skipPhysics: true });
                return true;
              }
            }
          }
        }
      }
      return false;
    }

    // Farmland hydration & dry reversion to dirt
    if (id === B.FARMLAND) {
      // Solid opaque block on top immediately reverts farmland to dirt
      if (aboveOpaque || (aboveInfo && aboveInfo.solid && !isCropBlock(aboveId))) {
        setBlockSafe(world, x, y, z, B.DIRT, 0, { skipPhysics: true });
        return true;
      }
      var isRaining = !!(ctx && ctx.weather === 'rain' && hasSkyExposure(world, x, y, z));
      var wet = (isRaining || isNearWater(world, x, y, z, 4)) ? 1 : 0;
      var curWet = getMetaSafe(world, x, y, z) & 1;
      if (wet) {
        if (curWet !== 1) {
          setMetaSafe(world, x, y, z, 1);
          return true;
        }
      } else {
        if (curWet === 1) {
          setMetaSafe(world, x, y, z, 0);
          return true;
        }
        // Already dry with no crop above -> revert to dirt!
        if (!isCropBlock(aboveId)) {
          setBlockSafe(world, x, y, z, B.DIRT, 0, { skipPhysics: true });
          return true;
        }
      }
      return false;
    }

    // Wheat / farmland crop growth
    if (isCropBlock(id)) {
      var stage = getMetaSafe(world, x, y, z) & 3;
      if (stage < 3 && getBlockSafe(world, x, y - 1, z) === B.FARMLAND) {
        if (getLightAt(world, x, y, z) >= 7) {
          var hydrated = (getMetaSafe(world, x, y - 1, z) & 1) !== 0;
          if (rngVal(ctx) < (hydrated ? 0.65 : 0.25)) {
            setMetaSafe(world, x, y, z, stage + 1);
            return true;
          }
        }
      }
      return false;
    }

    // Sugar Cane natural growth (up to 3 tall, only when base is next to water)
    if (id === B.SUGAR_CANE) {
      if (rngVal(ctx) < 0.35) {
        return growColumnPlant(world, x, y, z, B.SUGAR_CANE, SUGAR_CANE_MAX_HEIGHT, ctx);
      }
      return false;
    }

    // Cactus natural growth (up to 3 tall; drops if adjacent to solid block)
    if (id === B.CACTUS) {
      if (rngVal(ctx) < 0.35) {
        return growColumnPlant(world, x, y, z, B.CACTUS, CACTUS_MAX_HEIGHT, ctx);
      }
      return false;
    }

    // Bamboo natural growth (up to 12 tall)
    if (id === B.BAMBOO) {
      if (getLightAt(world, x, y, z) >= 9 && rngVal(ctx) < 0.30) {
        return growColumnPlant(world, x, y, z, B.BAMBOO, BAMBOO_MAX_HEIGHT, ctx);
      }
      return false;
    }

    // Sapling natural growth
    if (isSaplingBlock(id)) {
      if (getLightAt(world, x, y, z) >= 9 && rngVal(ctx) < 0.25) {
        return growSapling(world, x, y, z, id, ctx);
      }
      return false;
    }

    return false;
  }

  // =========================================================================
  // Fire Simulation, Flint & Steel, TNT & Blast-Resistance Explosions
  // =========================================================================

  function igniteWithFlintAndSteel(world, hitX, hitY, hitZ, placeX, placeY, placeZ, ctx) {
    // Support both (world, hitObj, ctx) used by src/player.js AND (world, hx, hy, hz, px, py, pz, ctx)
    if (hitX && typeof hitX === 'object') {
      var hitObj = hitX;
      ctx = hitY;
      hitX = hitObj.x;
      hitY = hitObj.y;
      hitZ = hitObj.z;
      placeX = hitObj.placeX !== undefined ? hitObj.placeX : (hitObj.x + (hitObj.nx || 0));
      placeY = hitObj.placeY !== undefined ? hitObj.placeY : (hitObj.y + (hitObj.ny || 0));
      placeZ = hitObj.placeZ !== undefined ? hitObj.placeZ : (hitObj.z + (hitObj.nz || 0));
    }

    var B = getBlocks();
    var targetId = getBlockSafe(world, hitX, hitY, hitZ);

    // 1. Prime TNT
    if (targetId === B.TNT) {
      setBlockSafe(world, hitX, hitY, hitZ, B.AIR, 0, { skipPhysics: true });
      var tntEnt = spawnTNTSafe(ctx, hitX + 0.5, hitY + 0.1, hitZ + 0.5, 4.0);
      playSoundSafe(ctx, 'playFlint');
      return { ok: true, action: 'igniteTNT', pos: [hitX, hitY, hitZ], entity: tntEnt, consumeDurability: 1 };
    }

    // 2. Relight unlit Campfire
    if (targetId === B.CAMPFIRE) {
      var cm = getMetaSafe(world, hitX, hitY, hitZ);
      if ((cm & 4) === 0) {
        setMetaSafe(world, hitX, hitY, hitZ, cm | 4, { skipRelight: false });
        playSoundSafe(ctx, 'playFlint');
        return { ok: true, action: 'relightCampfire', pos: [hitX, hitY, hitZ], blockId: B.CAMPFIRE, consumeDurability: 1 };
      }
    }

    // 3. Activate Nether Portal on Obsidian
    if (targetId === B.OBSIDIAN && world && typeof world.tryActivatePortal === 'function') {
      if (world.tryActivatePortal(placeX, placeY, placeZ)) {
        playSoundSafe(ctx, 'playPortal');
        return { ok: true, action: 'activatePortal', pos: [placeX, placeY, placeZ], blockId: B.PORTAL, consumeDurability: 1 };
      }
    }

    // 4. Place Fire or Soul Fire
    var placeId = getBlockSafe(world, placeX, placeY, placeZ);
    if (placeId === B.AIR || placeId === B.TALL_GRASS) {
      var below = getBlockSafe(world, placeX, placeY - 1, placeZ);
      var fireId = (below === B.SOUL_SAND && B.SOUL_FIRE) ? B.SOUL_FIRE : B.FIRE;
      if (hasValidSupport(world, fireId, placeX, placeY, placeZ, 0)) {
        setBlockSafe(world, placeX, placeY, placeZ, fireId, 0, { skipPhysics: true });
        playSoundSafe(ctx, 'playFlint');
        return { ok: true, action: 'placeFire', pos: [placeX, placeY, placeZ], blockId: fireId, consumeDurability: 1 };
      }
    }

    return null;
  }

  /**
   * Simulate one fire tick at (x, y, z):
   * - Extinguishes in water or rain (eternal fuels Netherrack/Soul Sand persist unless submerged)
   * - Extinguishes when unsupported
   * - Ages & burns out non-eternal fire
   * - Burns flammable neighbors (igniting TNT into primed TNT!)
   * - Spreads to nearby air cells adjacent to flammable blocks
   */
  function tickFireAt(world, x, y, z, ctx) {
    var B = getBlocks();
    var id = getBlockSafe(world, x, y, z);
    if (id !== B.FIRE && id !== B.SOUL_FIRE) return false;

    var below = getBlockSafe(world, x, y - 1, z);
    var isEternal = (id === B.FIRE && below === B.NETHERRACK) ||
                    (id === B.SOUL_FIRE && below === B.SOUL_SAND);

    // 1. Water extinguishes all fire immediately
    if (hasAdjacentWater(world, x, y, z)) {
      setBlockSafe(world, x, y, z, B.AIR, 0, { skipPhysics: true });
      playSoundSafe(ctx, 'playFizz');
      return true;
    }

    // 2. Support check
    if (!hasValidSupport(world, id, x, y, z, 0)) {
      setBlockSafe(world, x, y, z, B.AIR, 0, { skipPhysics: true });
      return true;
    }

    // 3. Rain extinguishes non-eternal sky-exposed fire
    var isRaining = !!(ctx && ctx.weather === 'rain');
    if (isRaining && !isEternal && hasSkyExposure(world, x, y, z)) {
      setBlockSafe(world, x, y, z, B.AIR, 0, { skipPhysics: true });
      playSoundSafe(ctx, 'playFizz');
      return true;
    }

    // Soul fire does not spread or burn blocks in Java Edition
    if (id === B.SOUL_FIRE) return false;

    var age = getMetaSafe(world, x, y, z) & 15;
    var hasFuel = hasAdjacentFlammable(world, x, y, z);

    // 4. Age progression & burnout
    if (!isEternal) {
      var ageStep = 1 + Math.floor(rngVal(ctx) * 3);
      var nextAge = Math.min(15, age + ageStep);
      if (age >= 15 || (!hasFuel && age >= 3 && rngVal(ctx) < 0.35)) {
        setBlockSafe(world, x, y, z, B.AIR, 0, { skipPhysics: true });
        return true;
      }
      if (nextAge !== age) {
        setMetaSafe(world, x, y, z, nextAge);
      }
    }

    // 5. Burn adjacent flammable blocks & ignite TNT!
    var changed = false;
    var allowFireTick = !ctx || ctx.doFireTick !== false;
    if (!allowFireTick) return false;

    for (var d = 0; d < 6; d++) {
      var bx = x + DIRS_6[d][0];
      var by = y + DIRS_6[d][1];
      var bz = z + DIRS_6[d][2];
      var nbId = getBlockSafe(world, bx, by, bz);
      var props = getFireProperties(nbId);
      if (!props) continue;

      // Burn chance proportional to flammability (higher on sides/above)
      var burnThreshold = (d === 2 || d === 3) ? 250 : 300;
      if (rngVal(ctx) * burnThreshold < props.flammability) {
        if (nbId === B.TNT) {
          setBlockSafe(world, bx, by, bz, B.AIR, 0, { skipPhysics: true });
          spawnTNTSafe(ctx, bx + 0.5, by + 0.1, bz + 0.5, 4.0);
        } else if (rngVal(ctx) < 0.35 && !isRaining) {
          setBlockSafe(world, bx, by, bz, B.FIRE, Math.min(15, age + 2), { skipPhysics: true });
        } else {
          setBlockSafe(world, bx, by, bz, B.AIR, 0, { skipPhysics: true });
        }
        changed = true;
      }
    }

    // 6. Spread fire to nearby air blocks adjacent to flammable materials
    if (!isRaining) {
      var maxY = getChunkY();
      for (var sx = -1; sx <= 1; sx++) {
        for (var sz = -1; sz <= 1; sz++) {
          for (var sy = -1; sy <= 4; sy++) {
            if (sx === 0 && sy === 0 && sz === 0) continue;
            var tx = x + sx, ty = y + sy, tz = z + sz;
            if (ty < 1 || ty >= maxY) continue;
            if (getBlockSafe(world, tx, ty, tz) !== B.AIR) continue;
            if (hasAdjacentWater(world, tx, ty, tz)) continue;

            // Maximum encouragement among the 6 neighbors of candidate air block
            var maxEnc = 0;
            for (var nd = 0; nd < 6; nd++) {
              var ep = getFireProperties(getBlockSafe(world, tx + DIRS_6[nd][0], ty + DIRS_6[nd][1], tz + DIRS_6[nd][2]));
              if (ep && ep.encouragement > maxEnc) maxEnc = ep.encouragement;
            }
            if (maxEnc <= 0) continue;

            var heightPenalty = sy > 1 ? (sy - 1) * 100 : 0;
            var spreadChance = (maxEnc + 40) / (age + 30);
            if (rngVal(ctx) * (100 + heightPenalty) < spreadChance * 25) {
              setBlockSafe(world, tx, ty, tz, B.FIRE, Math.min(15, age + Math.floor(rngVal(ctx) * 4)), { skipPhysics: true });
              changed = true;
            }
          }
        }
      }
    }

    return changed;
  }

  /**
   * Ray-occluded blast exposure for an entity (0..1).
   */
  function computeExplosionExposure(world, ex, ey, ez, tx, ty, tz) {
    var dx = tx - ex, dy = ty - ey, dz = tz - ez;
    var dist = Math.hypot(dx, dy, dz);
    if (dist < 0.05) return 1.0;
    var steps = Math.min(24, Math.ceil(dist / 0.35));
    var blocked = 0;
    for (var s = 1; s < steps; s++) {
      var f = s / steps;
      var bx = Math.floor(ex + dx * f);
      var by = Math.floor(ey + dy * f);
      var bz = Math.floor(ez + dz * f);
      var bid = getBlockSafe(world, bx, by, bz);
      if (bid && isFullSolidBlock(world, bx, by, bz)) {
        blocked++;
        if (getBlastResistance(bid) >= 600) return 0; // Obsidian/bedrock shields completely
      }
    }
    return Math.max(0, 1.0 - blocked / Math.max(1, steps * 0.5));
  }

  /**
   * Authentic Java Edition blast-resistance-aware explosion with chain TNT ignition,
   * item drops, entity damage/knockback, and post-blast physics propagation.
   */
  function executeExplosion(world, wx, wy, wz, radius, ctx, engine) {
    var B = getBlocks();
    var maxY = getChunkY();
    var r = (typeof radius === 'number' && radius > 0) ? radius : 4.0;
    var dropChance = (ctx && typeof ctx.dropChance === 'number') ? ctx.dropChance : 1.0;
    var toDestroy = new Map();
    var GRID = 12;

    for (var gx = 0; gx <= GRID; gx++) {
      for (var gy = 0; gy <= GRID; gy++) {
        for (var gz = 0; gz <= GRID; gz++) {
          if (gx !== 0 && gx !== GRID && gy !== 0 && gy !== GRID && gz !== 0 && gz !== GRID) continue;
          var dx = (gx / GRID) * 2 - 1;
          var dy = (gy / GRID) * 2 - 1;
          var dz = (gz / GRID) * 2 - 1;
          var len = Math.sqrt(dx * dx + dy * dy + dz * dz) || 1;
          dx /= len; dy /= len; dz /= len;

          var power = r * (0.7 + rngVal(ctx) * 0.6);
          var px = wx, py = wy, pz = wz;
          var step = 0.3;

          while (power > 0) {
            var bx = Math.floor(px), by = Math.floor(py), bz = Math.floor(pz);
            if (by < 1 || by >= maxY) break;
            var id = getBlockSafe(world, bx, by, bz);
            if (id !== B.AIR) {
              var res = getBlastResistance(id);
              power -= (res + 0.3) * step;
              if (power > 0 && by > 1 && !isBlastProof(id)) {
                var k = bx + ',' + by + ',' + bz;
                if (!toDestroy.has(k)) {
                  toDestroy.set(k, { x: bx, y: by, z: bz, oldId: id, oldMeta: getMetaSafe(world, bx, by, bz) });
                }
              }
            }
            px += dx * step; py += dy * step; pz += dz * step;
            power -= 0.225;
          }
        }
      }
    }

    var broken = [];
    var drops = [];
    var chainedTnt = [];

    toDestroy.forEach(function (entry) {
      setBlockSafe(world, entry.x, entry.y, entry.z, B.AIR, 0, { skipPhysics: true });
      broken.push(entry);

      if (entry.oldId === B.TNT) {
        var fuse = 0.5 + rngVal(ctx) * 0.65;
        chainedTnt.push({ x: entry.x + 0.5, y: entry.y + 0.1, z: entry.z + 0.5, fuse: fuse });
        spawnTNTSafe(ctx, entry.x + 0.5, entry.y + 0.1, entry.z + 0.5, fuse);
      } else if (rngVal(ctx) <= dropChance) {
        var bDrops = getDetachedDrop(entry.oldId, entry.oldMeta, ctx);
        for (var i = 0; i < bDrops.length; i++) {
          var d = { id: bDrops[i].id, count: bDrops[i].count, x: entry.x + 0.5, y: entry.y + 0.5, z: entry.z + 0.5 };
          drops.push(d);
          spawnDropSafe(ctx, d.x, d.y, d.z, d.id, d.count);
        }
      }
    });

    // Apply blast damage & knockback with ray occlusion
    var dmgRad = r * 2.0;
    var damaged = [];
    var applyToActor = function (actor, isPlayer) {
      if (!actor || actor.dead || actor.alive === false) return;
      var ax = actor.x, ay = actor.y + (actor.h ? actor.h * 0.5 : 0.9), az = actor.z;
      var adx = ax - wx, ady = ay - wy, adz = az - wz;
      var dist = Math.hypot(adx, ady, adz);
      if (dist >= dmgRad) return;
      var exposure = computeExplosionExposure(world, wx, wy, wz, ax, ay, az);
      if (exposure <= 0) return;
      var impact = (1 - dist / dmgRad) * exposure;
      var dmg = Math.max(1, Math.floor((impact * impact + impact) * 3.5 * r + 1));
      var inv = dist > 0.01 ? 1 / dist : 0;
      var kb = [adx * inv * impact * 8.0, Math.max(0.4, (ady * inv + 0.35) * impact * 6.0), adz * inv * impact * 8.0];
      damaged.push({ actor: actor, damage: dmg, knockback: kb, exposure: exposure });

      if (isPlayer && typeof actor.damage === 'function') {
        actor.damage(dmg, 'explosion', ctx && ctx.audio, kb);
      } else if (!isPlayer && ctx && ctx.entities && typeof ctx.entities.damageMob === 'function') {
        ctx.entities.damageMob(actor, dmg, kb, ctx.audio);
      } else if (typeof actor.vx === 'number') {
        actor.vx += kb[0];
        actor.vy += kb[1];
        actor.vz += kb[2];
        if (typeof actor.hp === 'number') actor.hp = Math.max(0, actor.hp - dmg);
      }
    };

    if (ctx && ctx.player) applyToActor(ctx.player, true);
    if (ctx && ctx.entities && Array.isArray(ctx.entities.mobs)) {
      for (var mi = 0; mi < ctx.entities.mobs.length; mi++) {
        applyToActor(ctx.entities.mobs[mi], false);
      }
    }

    // Trigger post-explosion gravity & support detachment around crater perimeter
    if (engine && broken.length > 0) {
      var visitedPerimeter = new Set();
      for (var bi = 0; bi < broken.length; bi++) {
        var b = broken[bi];
        for (var pd = 0; pd < 6; pd++) {
          var px2 = b.x + DIRS_6[pd][0], py2 = b.y + DIRS_6[pd][1], pz2 = b.z + DIRS_6[pd][2];
          var pk2 = px2 + ',' + py2 + ',' + pz2;
          if (!visitedPerimeter.has(pk2) && getBlockSafe(world, px2, py2, pz2) !== B.AIR) {
            visitedPerimeter.add(pk2);
            engine.propagateBlockUpdates(world, px2, py2, pz2, ctx);
          }
        }
      }
    }

    return { broken: broken, drops: drops, chainedTnt: chainedTnt, damaged: damaged };
  }

  // =========================================================================
  // Special Block Physics (Contact Damage, Slows, Bounces, Shears)
  // =========================================================================

  function evaluateSpecialBlockPhysics(world, actor, dt, ctx) {
    var B = getBlocks();
    var out = {
      speedMult: 1.0,
      vertMult: 1.0,
      climbable: false,
      inCobweb: false,
      onSoulSand: false,
      onIce: false,
      resetFall: false,
      contactDamage: 0,
      contactSource: null
    };
    if (!world || !actor) return out;

    var hw = typeof actor.hw === 'number' ? actor.hw : 0.3;
    var h = typeof actor.h === 'number' ? actor.h : 1.8;
    var x0 = Math.floor(actor.x - hw - 0.06);
    var x1 = Math.floor(actor.x + hw + 0.06);
    var y0 = Math.floor(actor.y + 0.05);
    var y1 = Math.floor(actor.y + h - 0.1);
    var z0 = Math.floor(actor.z - hw - 0.06);
    var z1 = Math.floor(actor.z + hw + 0.06);

    var touchCactus = false;
    var touchFire = false;
    var touchSoulFire = false;
    var touchSweetBerry = false;
    var inPowderSnow = false;

    for (var bx = x0; bx <= x1; bx++) {
      for (var by = y0; by <= y1; by++) {
        for (var bz = z0; bz <= z1; bz++) {
          var bid = getBlockSafe(world, bx, by, bz);
          if (!bid) continue;
          if (bid === B.CACTUS) touchCactus = true;
          if (bid === B.FIRE) touchFire = true;
          if (bid === B.SOUL_FIRE) touchSoulFire = true;
          if (B.SWEET_BERRY_BUSH && bid === B.SWEET_BERRY_BUSH) {
            touchSweetBerry = true;
            out.speedMult = Math.min(out.speedMult, 0.4);
            out.resetFall = true;
          }
          if (B.POWDER_SNOW && bid === B.POWDER_SNOW) {
            inPowderSnow = true;
            out.speedMult = Math.min(out.speedMult, 0.55);
            out.resetFall = true;
          }
          if (bid === B.LADDER || bid === B.GLOW_BERRIES_VINE || (B.VINES && bid === B.VINES)) {
            out.climbable = true;
            out.resetFall = true;
          }
          if (B.COBWEB && bid === B.COBWEB) {
            out.inCobweb = true;
            out.speedMult = Math.min(out.speedMult, 0.25);
            out.vertMult = Math.min(out.vertMult, 0.05);
            out.resetFall = true;
          }
        }
      }
    }

    var fx = Math.floor(actor.x);
    var fyUnder = Math.floor(actor.y - 0.1);
    var fyFeet = Math.floor(actor.y + 0.05);
    var fz = Math.floor(actor.z);
    var underId = getBlockSafe(world, fx, fyUnder, fz);
    var feetId = getBlockSafe(world, fx, fyFeet, fz);

    if (underId === B.SOUL_SAND || feetId === B.SOUL_SAND) {
      out.onSoulSand = true;
      out.speedMult = Math.min(out.speedMult, 0.55);
    }
    if (underId === B.ICE || (B.PACKED_ICE && underId === B.PACKED_ICE) || (B.BLUE_ICE && underId === B.BLUE_ICE)) {
      out.onIce = true;
    }

    var fireRes = typeof actor.hasEffect === 'function' ? actor.hasEffect('fire_resistance') : false;
    var sneaking = !!actor.sneaking;

    // Lit Campfire contact damage (feet inside or standing on campfire)
    var onLitCampfire = false;
    if (feetId === B.CAMPFIRE && (getMetaSafe(world, fx, fyFeet, fz) & 4) !== 0) onLitCampfire = true;
    else if (underId === B.CAMPFIRE && (getMetaSafe(world, fx, fyUnder, fz) & 4) !== 0) onLitCampfire = true;

    // Magma block contact damage (when not sneaking and not fire resistant)
    var onMagma = !!(B.MAGMA_BLOCK && underId === B.MAGMA_BLOCK);

    // Standing directly on top of a cactus also hurts
    if (underId === B.CACTUS) touchCactus = true;

    if (touchCactus) {
      out.contactDamage = 1;
      out.contactSource = 'cactus';
    } else if (touchSoulFire && !fireRes) {
      out.contactDamage = 2;
      out.contactSource = 'soul_fire';
      if (!actor.inWater) actor.burnTimer = Math.max(actor.burnTimer || 0, 5.0);
    } else if (touchFire && !fireRes) {
      out.contactDamage = 1;
      out.contactSource = 'fire';
      if (!actor.inWater) actor.burnTimer = Math.max(actor.burnTimer || 0, 4.0);
    } else if (onLitCampfire && !fireRes && !sneaking) {
      out.contactDamage = 1;
      out.contactSource = 'campfire';
    } else if (onMagma && !fireRes && !sneaking) {
      out.contactDamage = 1;
      out.contactSource = 'magma';
    } else if (touchSweetBerry) {
      var moving = Math.hypot(actor.vx || 0, actor.vz || 0) > 0.15;
      if (moving) {
        out.contactDamage = 1;
        out.contactSource = 'sweet_berry_bush';
      }
    }

    if (inPowderSnow && dt > 0) {
      actor.freezeTimer = Math.min(7.0, (actor.freezeTimer || 0) + dt);
      if (actor.freezeTimer >= 7.0 && out.contactDamage === 0) {
        out.contactDamage = 1;
        out.contactSource = 'freeze';
      }
    } else if ((actor.freezeTimer || 0) > 0 && dt > 0) {
      actor.freezeTimer = Math.max(0, actor.freezeTimer - dt * 2.0);
    }

    // Apply timed contact damage if dt > 0 and actor supports damage()
    if (out.contactDamage > 0 && dt > 0 && (!actor.gameMode || actor.gameMode === 'survival') && !actor.dead) {
      actor._blockContactTimer = (actor._blockContactTimer || 0) + dt;
      if (actor._blockContactTimer >= 0.5) {
        actor._blockContactTimer -= 0.5;
        if (typeof actor.damage === 'function') {
          actor.damage(out.contactDamage, out.contactSource, ctx && ctx.audio);
        } else if (typeof actor.hp === 'number') {
          actor.hp = Math.max(0, actor.hp - out.contactDamage);
        }
      }
    } else if (out.contactDamage === 0) {
      actor._blockContactTimer = 0;
    }

    return out;
  }

  /**
   * Compute authentic Java Edition landing effects (Slime bounce, Hay Bale 80% reduction,
   * Bed 50% reduction + bounce, Farmland trampling, Water/Cobweb/Ladder negation,
   * Feather Falling enchantment, and actual integer fall damage).
   */
  function computeLandingEffects(world, actor, fallDistance, impactVy, ctx) {
    var B = getBlocks();
    var res = {
      fallDamageMult: 1.0,
      damage: 0,
      bounceVy: 0,
      trampled: false,
      blockId: 0
    };
    if (!world || !actor) return res;

    var fx = Math.floor(actor.x);
    var fy = Math.floor(actor.y - 0.1);
    var fz = Math.floor(actor.z);
    var feetY = Math.floor(actor.y + 0.05);
    var landId = getBlockSafe(world, fx, fy, fz);
    var feetId = getBlockSafe(world, fx, feetY, fz);
    res.blockId = landId;

    var sneaking = !!actor.sneaking;
    var spd = Math.abs(impactVy || 0);
    var fDist = (typeof fallDistance === 'number' && isFinite(fallDistance)) ? Math.max(0, fallDistance) : 0;

    // Water, Cobweb, Ladder, Vines negate all fall damage
    var negatesFall = (
      feetId === B.WATER || landId === B.WATER ||
      feetId === B.LADDER || feetId === B.GLOW_BERRIES_VINE ||
      (B.VINES && feetId === B.VINES) ||
      (B.COBWEB && (feetId === B.COBWEB || landId === B.COBWEB)) ||
      (B.POWDER_SNOW && (feetId === B.POWDER_SNOW || landId === B.POWDER_SNOW))
    );

    if (negatesFall) {
      res.fallDamageMult = 0;
      res.damage = 0;
      return res;
    }

    // Slime block: zero fall damage & elastic bounce unless sneaking (Java Edition)
    if (B.SLIME_BLOCK && landId === B.SLIME_BLOCK) {
      if (!sneaking) {
        res.fallDamageMult = 0;
        res.damage = 0;
        res.bounceVy = Math.min(18.0, spd * 0.8);
        return res;
      }
      res.bounceVy = 0;
    } else if (landId === B.HAY_BALE) {
      // Hay Bale: 80% fall damage reduction
      res.fallDamageMult = 0.2;
    } else if (landId === B.BED) {
      // Bed: 50% fall damage reduction + mild bounce
      res.fallDamageMult = 0.5;
      res.bounceVy = sneaking ? 0 : Math.min(12.0, spd * 0.66);
    } else if (landId === B.FARMLAND && fDist > 0.75) {
      // Farmland trampling when jumping / falling > 0.75 blocks onto farmland
      res.trampled = trampleFarmland(world, fx, fy, fz, ctx);
    }

    if (fDist > 3.0 && res.fallDamageMult > 0) {
      var rawDmg = (fDist - 3.0) * res.fallDamageMult;
      // Feather Falling enchantment on boots (12% reduction per level, capped at 80%)
      var ffLvl = 0;
      if (actor.inventory && Array.isArray(actor.inventory.armor) && actor.inventory.armor[3]) {
        var boots = actor.inventory.armor[3];
        if (boots && boots.enchants && typeof boots.enchants.feather_falling === 'number') {
          ffLvl = boots.enchants.feather_falling;
        }
      }
      if (ffLvl > 0) {
        rawDmg *= (1 - Math.min(0.8, ffLvl * 0.12));
      }
      res.damage = Math.max(0, Math.floor(rawDmg));
    }

    return res;
  }

  // =========================================================================
  // Shears Interactions (Blocks & Sheep)
  // =========================================================================

  var SHEEP_WOOL_BY_COLOR = {
    white: 'WOOL',
    red: 'WOOL_RED',
    blue: 'WOOL_BLUE',
    green: 'WOOL_GREEN',
    yellow: 'WOOL_YELLOW',
    black: 'WOOL_BLACK',
    purple: 'WOOL_PURPLE',
    cyan: 'WOOL_CYAN'
  };

  function getSheepWoolBlockId(mob) {
    var B = getBlocks();
    if (mob && mob.woolBlockId) return mob.woolBlockId;
    if (mob && mob.woolColor) {
      var key = SHEEP_WOOL_BY_COLOR[String(mob.woolColor).toLowerCase()];
      if (key && B[key]) return B[key];
    }
    return B.WOOL || 42;
  }

  function getShearBlockHarvest(blockId, heldItemId) {
    if (!isShearsItem(heldItemId)) return null;
    var B = getBlocks();
    if (isLeafBlock(blockId) || blockId === B.TALL_GRASS ||
        blockId === B.GLOW_BERRIES_VINE || (B.VINES && blockId === B.VINES) ||
        (B.COBWEB && blockId === B.COBWEB)) {
      return { id: blockId, count: 1, speedMult: 15.0, consumeDurability: 1 };
    }
    if (isWoolBlock(blockId)) {
      return { id: blockId, count: 1, speedMult: 5.0, consumeDurability: 1 };
    }
    return null;
  }

  function shearSheep(mob, heldItemId, ctx) {
    if (!mob || mob.type !== 'sheep' || mob.sheared || mob.isBaby) return null;
    if (mob.alive === false) return null;
    if (!isShearsItem(heldItemId)) return null;

    var woolId = getSheepWoolBlockId(mob);
    var woolCount = 1 + Math.floor(rngVal(ctx) * 3); // 1..3 wool (Java Edition)
    mob.sheared = true;
    spawnDropSafe(ctx, mob.x, mob.y + 0.8, mob.z, woolId, woolCount);
    playSoundSafe(ctx, 'playShear');
    return { action: 'shear', woolId: woolId, woolCount: woolCount, consumeDurability: 1 };
  }

  // =========================================================================
  // Direct Message Toast Deduplication Helper (UI Bug #6)
  // =========================================================================

  function createDmToastDeduplicator(opts) {
    var o = opts || {};
    var windowMs = typeof o.windowMs === 'number' ? o.windowMs : 10000;
    var maxIds = typeof o.maxIds === 'number' ? o.maxIds : 500;
    var seenIds = new Set();
    var recentContent = new Map(); // "sender|body" -> timestampMs

    function normalizeKey(dm) {
      var sender = String((dm && (dm.senderUsername || dm.from)) || '').trim().toLowerCase();
      var body = String((dm && (dm.preview || dm.body)) || '').trim();
      return sender + '|' + body;
    }

    return {
      shouldShow: function (dm, nowMs) {
        if (!dm || typeof dm !== 'object') return false;
        // Skip already-read historical DMs
        if (dm.readAt && Number(dm.readAt) > 0) return false;
        var now = typeof nowMs === 'number' ? nowMs : Date.now();

        if (dm.id !== undefined && dm.id !== null && dm.id !== '') {
          var idStr = String(dm.id);
          if (seenIds.has(idStr)) return false;
          seenIds.add(idStr);
          if (seenIds.size > maxIds) {
            var first = seenIds.values().next().value;
            seenIds.delete(first);
          }
        }

        // Collapse duplicate sender + message body arriving within windowMs
        var cKey = normalizeKey(dm);
        var prevTs = recentContent.get(cKey);
        if (prevTs !== undefined && (now - prevTs) < windowMs) {
          return false;
        }
        recentContent.set(cKey, now);

        // Prune stale content entries
        if (recentContent.size > 128) {
          recentContent.forEach(function (ts, k) {
            if ((now - ts) >= windowMs) recentContent.delete(k);
          });
        }
        return true;
      },
      reset: function () {
        seenIds.clear();
        recentContent.clear();
      }
    };
  }

  // =========================================================================
  // BlockPhysicsEngine (Stateful Coordinator for Gravity, Propagation, Ticks)
  // =========================================================================

  function BlockPhysicsEngine(opts) {
    var o = opts || {};
    this.fallingBlocks = [];
    this._nextFallingId = 1;
    this._natureAccum = 0;
    this._fireAccum = 0;
    this.randomTicksPerCycle = o.randomTicksPerCycle || 12;
    this.natureIntervalSec = o.natureIntervalSec || 0.5;
    this.fireIntervalSec = o.fireIntervalSec || 0.75;
    this._inPropagation = false;
  }

  BlockPhysicsEngine.prototype.clear = function () {
    this.fallingBlocks.length = 0;
    this._natureAccum = 0;
    this._fireAccum = 0;
  };

  /**
   * Check whether a falling block can pass through blockId (air, fluids, fire, tall grass,
   * or breakable non-solid blocks like torches/slabs/rails/carpets).
   */
  BlockPhysicsEngine.prototype.canFallThrough = function (id) {
    if (!id) return true;
    var B = getBlocks();
    if (isReplaceableBlock(id)) return true;
    var info = getBlockInfo(id);
    if (!info) return false;
    // Non-solid blocks (torches, flowers, rails, carpets, buttons, levers, plates, crops, wire)
    if (!info.solid) return true;
    return false;
  };

  /**
   * Check if landing inside blockId should break the falling block into an item drop
   * (e.g., landing on a torch, slab, carpet, rail, pressure plate, bed, flower, button, lever).
   */
  BlockPhysicsEngine.prototype.breaksFallingBlock = function (id) {
    if (!id) return false;
    var B = getBlocks();
    if (isReplaceableBlock(id)) return false;
    var info = getBlockInfo(id);
    if (!info) return false;
    if (!info.solid) return true;
    if (info.isSlab || info.isStairs || info.isBed || id === B.ENCHANTING_TABLE ||
        id === B.CAMPFIRE || id === B.LILY_PAD || id === B.BREWING_STAND) {
      return true;
    }
    return false;
  };

  BlockPhysicsEngine.prototype.checkConcretePowderSolidify = function (world, x, y, z) {
    var id = getBlockSafe(world, x, y, z);
    if (!isConcretePowderBlock(id)) return false;
    if (hasAdjacentWater(world, x, y, z)) {
      var hardened = getHardenedConcreteId(id);
      if (hardened > 0) {
        setBlockSafe(world, x, y, z, hardened, 0, { skipPhysics: true });
        return true;
      }
    }
    return false;
  };

  /**
   * Check gravity at (x, y, z) and spawn a falling block entity if unsupported.
   * Cascades upward through stacked gravity blocks (sand/gravel/red sand/anvil/concrete powder).
   */
  BlockPhysicsEngine.prototype.checkGravityAt = function (world, x, y, z, ctx) {
    var B = getBlocks();
    var maxY = getChunkY();
    var spawned = 0;
    var cy = y;

    while (cy >= 1 && cy < maxY) {
      var id = getBlockSafe(world, x, cy, z);
      if (!isGravityBlock(id)) break;

      // Concrete powder touching water hardens instead of falling
      if (this.checkConcretePowderSolidify(world, x, cy, z)) {
        cy++;
        continue;
      }

      var belowId = getBlockSafe(world, x, cy - 1, z);
      if (!this.canFallThrough(belowId)) break;

      if (this.fallingBlocks.length >= MAX_FALLING_BLOCKS) {
        this.fallingBlocks.shift();
      }

      var meta = getMetaSafe(world, x, cy, z);
      setBlockSafe(world, x, cy, z, B.AIR, 0, { skipPhysics: true });

      this.fallingBlocks.push({
        id: this._nextFallingId++,
        blockId: id,
        meta: meta,
        x: x + 0.5,
        y: cy,
        z: z + 0.5,
        vx: 0,
        vy: 0,
        vz: 0,
        startY: cy,
        age: 0,
        alive: true
      });
      spawned++;
      cy++;
    }

    if (spawned > 0) {
      this.propagateBlockUpdates(world, x, y, z, ctx);
    }

    return spawned;
  };

  BlockPhysicsEngine.prototype.tickFallingBlocks = function (dt, world, ctx) {
    if (!world || this.fallingBlocks.length === 0) return;
    var B = getBlocks();
    var safeDt = Math.min(0.1, Math.max(0, dt || 0));
    if (safeDt <= 0) return;

    for (var i = this.fallingBlocks.length - 1; i >= 0; i--) {
      var fb = this.fallingBlocks[i];
      if (!fb.alive) {
        this.fallingBlocks.splice(i, 1);
        continue;
      }

      fb.age += safeDt;
      if (fb.age > 30 || fb.y < -16) {
        fb.alive = false;
        this.fallingBlocks.splice(i, 1);
        continue;
      }

      fb.vy = Math.max(FALLING_TERMINAL_VEL, fb.vy - FALLING_GRAVITY * safeDt);
      var prevY = fb.y;
      var nextY = fb.y + fb.vy * safeDt;
      var gx = Math.floor(fb.x);
      var gz = Math.floor(fb.z);

      // Step through traversed integer Y cells so high-speed blocks never tunnel through torches/slabs
      var startCellY = Math.floor(prevY);
      var endCellY = Math.floor(nextY);
      var settled = false;

      for (var cy = startCellY; cy >= endCellY; cy--) {
        if (cy < 0) break;

        // Concrete powder hitting water mid-fall hardens immediately
        if (isConcretePowderBlock(fb.blockId)) {
          var inCellId = getBlockSafe(world, gx, cy, gz);
          if (inCellId === B.WATER || hasAdjacentWater(world, gx, cy, gz)) {
            var hardId = getHardenedConcreteId(fb.blockId);
            if (hardId > 0) {
              setBlockSafe(world, gx, cy, gz, hardId, 0, { skipPhysics: true });
              fb.alive = false;
              settled = true;
              break;
            }
          }
        }

        var cellId = getBlockSafe(world, gx, cy, gz);
        var belowId = cy > 0 ? getBlockSafe(world, gx, cy - 1, gz) : B.BEDROCK;

        // Case 1: Entered a non-full obstacle cell (torch, slab, rail, carpet, flower, pressure plate) -> drop as item!
        if (this.breaksFallingBlock(cellId)) {
          var dropId = fb.blockId;
          spawnDropSafe(ctx, gx + 0.5, cy + 0.5, gz + 0.5, dropId, 1);
          fb.alive = false;
          settled = true;
          break;
        }

        // Case 2: Solid full block directly below current replaceable cell -> land here!
        if (!this.canFallThrough(belowId) && !this.breaksFallingBlock(belowId)) {
          setBlockSafe(world, gx, cy, gz, fb.blockId, fb.meta, { skipPhysics: true });

          // Falling Anvil crush damage to entities/player at landing cell
          if (fb.blockId === B.ANVIL) {
            var fallDist = fb.startY - cy;
            if (fallDist > 1) {
              var anvilDmg = Math.min(40, Math.floor((fallDist - 1) * 2));
              if (anvilDmg > 0) {
                var hitActor = function (actor, isPlayer) {
                  if (!actor || actor.dead || actor.alive === false) return;
                  if (Math.abs(actor.x - (gx + 0.5)) < 0.85 &&
                      Math.abs(actor.z - (gz + 0.5)) < 0.85 &&
                      actor.y >= cy - 0.5 && actor.y <= cy + 1.5) {
                    if (isPlayer && typeof actor.damage === 'function') {
                      actor.damage(anvilDmg, 'anvil', ctx && ctx.audio);
                    } else if (!isPlayer && ctx && ctx.entities && typeof ctx.entities.damageMob === 'function') {
                      ctx.entities.damageMob(actor, anvilDmg, [0, 0, 0], ctx.audio);
                    } else if (typeof actor.hp === 'number') {
                      actor.hp = Math.max(0, actor.hp - anvilDmg);
                    }
                  }
                };
                if (ctx && ctx.player) hitActor(ctx.player, true);
                if (ctx && ctx.entities && Array.isArray(ctx.entities.mobs)) {
                  for (var mi = 0; mi < ctx.entities.mobs.length; mi++) {
                    hitActor(ctx.entities.mobs[mi], false);
                  }
                }
              }
            }
            playSoundSafe(ctx, 'playAnvilLand');
          }

          fb.alive = false;
          settled = true;
          this.propagateBlockUpdates(world, gx, cy, gz, ctx);
          break;
        }

        // Case 3: Block directly below is a non-full obstacle (slab/stairs/bed/enchanting/campfire) -> break on contact
        if (this.breaksFallingBlock(belowId) && nextY <= cy) {
          spawnDropSafe(ctx, gx + 0.5, cy + 0.25, gz + 0.5, fb.blockId, 1);
          fb.alive = false;
          settled = true;
          break;
        }
      }

      if (settled) {
        this.fallingBlocks.splice(i, 1);
      } else {
        fb.y = nextY;
      }
    }
  };

  BlockPhysicsEngine.prototype.getFallingBlockRenderBoxes = function (world) {
    var out = [];
    for (var i = 0; i < this.fallingBlocks.length; i++) {
      var fb = this.fallingBlocks[i];
      if (!fb.alive) continue;
      var info = getBlockInfo(fb.blockId);
      var light = (world && typeof world.getPackedLight === 'function')
        ? world.getPackedLight(Math.floor(fb.x), Math.floor(fb.y + 0.5), Math.floor(fb.z))
        : 240;
      var box = {
        kind: 'falling_block',
        blockId: fb.blockId,
        pos: [fb.x, fb.y + 0.49, fb.z],
        size: [0.98, 0.98, 0.98],
        rotX: 0,
        rotY: 0,
        rotZ: 0,
        color: [1, 1, 1, 1],
        light: light,
        flash: 0
      };
      if (info && Array.isArray(info.faces)) {
        box.faces = info.faces;
      }
      out.push(box);
    }
    return out;
  };

  /**
   * Propagate neighbor block updates outward from (originX, originY, originZ):
   * - Detaches unsupported attached/grounded blocks and spawns proper drops
   * - Triggers cactus break if a solid block was placed adjacent
   * - Spawns falling block entities for unsupported gravity blocks
   * - Updates redstone torch inversion
   * - Triggers sponge water absorption & concrete powder hardening
   * - Collapses broken Nether portals
   */
  BlockPhysicsEngine.prototype.propagateBlockUpdates = function (world, originX, originY, originZ, ctx) {
    if (!world || this._inPropagation) return { detached: 0, falling: 0, portalsCollapsed: 0 };
    this._inPropagation = true;
    var B = getBlocks();
    var maxY = getChunkY();
    var detached = 0;
    var falling = 0;
    var portalsCollapsed = 0;

    try {
      var queue = [[originX, originY, originZ]];
      var queued = new Set();
      queued.add(originX + ',' + originY + ',' + originZ);

      var enqueueNeighbors = function (x, y, z) {
        for (var d = 0; d < 6; d++) {
          var nx = x + DIRS_6[d][0];
          var ny = y + DIRS_6[d][1];
          var nz = z + DIRS_6[d][2];
          if (ny < 0 || ny >= maxY) continue;
          var k = nx + ',' + ny + ',' + nz;
          if (!queued.has(k)) {
            queued.add(k);
            queue.push([nx, ny, nz]);
          }
        }
      };

      enqueueNeighbors(originX, originY, originZ);

      var steps = 0;
      var head = 0;
      while (head < queue.length && steps < MAX_PROPAGATION_STEPS) {
        var pos = queue[head++];
        steps++;
        var x = pos[0], y = pos[1], z = pos[2];
        var id = getBlockSafe(world, x, y, z);

        if (id === B.AIR) continue;

        // 1. Sponge water absorption
        if ((B.SPONGE && id === B.SPONGE) || (B.WET_SPONGE && id === B.WET_SPONGE)) {
          absorbWaterWithSponge(world, x, y, z, ctx);
          continue;
        }

        // 2. Concrete powder hardening next to water
        if (isConcretePowderBlock(id)) {
          if (this.checkConcretePowderSolidify(world, x, y, z)) {
            enqueueNeighbors(x, y, z);
            continue;
          }
        }

        // 3. Gravity block check
        if (isGravityBlock(id)) {
          var belowId = y > 0 ? getBlockSafe(world, x, y - 1, z) : B.BEDROCK;
          if (this.canFallThrough(belowId)) {
            var metaG = getMetaSafe(world, x, y, z);
            setBlockSafe(world, x, y, z, B.AIR, 0, { skipPhysics: true });
            if (this.fallingBlocks.length >= MAX_FALLING_BLOCKS) {
              this.fallingBlocks.shift();
            }
            this.fallingBlocks.push({
              id: this._nextFallingId++,
              blockId: id,
              meta: metaG,
              x: x + 0.5,
              y: y,
              z: z + 0.5,
              vx: 0,
              vy: 0,
              vz: 0,
              startY: y,
              age: 0,
              alive: true
            });
            falling++;
            enqueueNeighbors(x, y, z);
            continue;
          }
        }

        // 4. Support & attachment validation (also catches cactus adjacent to solid block)
        var meta = getMetaSafe(world, x, y, z);
        if (!hasValidSupport(world, id, x, y, z, meta)) {
          setBlockSafe(world, x, y, z, B.AIR, 0, { skipPhysics: true });
          var drops = getDetachedDrop(id, meta, ctx);
          for (var di = 0; di < drops.length; di++) {
            spawnDropSafe(ctx, x + 0.5, y + 0.5, z + 0.5, drops[di].id, drops[di].count);
          }
          detached++;
          enqueueNeighbors(x, y, z);
          continue;
        }

        // 5. Redstone torch inversion check
        if (id === B.REDSTONE_TORCH) {
          if (updateRedstoneTorch(world, x, y, z) && typeof world.updateRedstone === 'function') {
            world.updateRedstone(x, y, z, ctx && ctx.entities);
          }
        }

        // 6. Farmland crushed by solid opaque block placed above
        if (id === B.FARMLAND) {
          var aboveId = getBlockSafe(world, x, y + 1, z);
          var aboveInfo = getBlockInfo(aboveId);
          if (aboveInfo && (aboveInfo.opaque || (aboveInfo.solid && !isCropBlock(aboveId)))) {
            setBlockSafe(world, x, y, z, B.DIRT, 0, { skipPhysics: true });
            enqueueNeighbors(x, y, z);
          }
        }
      }

      // 7. Check broken Nether Portal frame
      if (ctx && (ctx.oldId === B.OBSIDIAN || ctx.oldId === B.PORTAL)) {
        portalsCollapsed = collapseBrokenPortal(world, originX, originY, originZ);
      }
    } finally {
      this._inPropagation = false;
    }

    return { detached: detached, falling: falling, portalsCollapsed: portalsCollapsed };
  };

  /**
   * Hook called whenever a block changes from oldId -> newId at (x, y, z).
   */
  BlockPhysicsEngine.prototype.onBlockChanged = function (world, x, y, z, oldId, newId, ctx) {
    var mergedCtx = Object.assign({ oldId: oldId, newId: newId }, ctx || {});
    return this.propagateBlockUpdates(world, x, y, z, mergedCtx);
  };

  /**
   * Main per-frame tick called from World.tick / Game loop:
   * - Advances falling block entities
   * - Runs random nature ticks (grass, farmland, crops, sugar cane, cactus, bamboo, saplings, leaf decay)
   * - Runs fire spread / burnout / rain extinguish ticks
   */
  BlockPhysicsEngine.prototype.tick = function (dt, world, playerPos, ctx) {
    var safeDt = Math.min(0.25, Math.max(0, dt || 0));
    if (safeDt <= 0 || !world) return;

    this.tickFallingBlocks(safeDt, world, ctx);

    if (!playerPos) return;
    var px = Array.isArray(playerPos) ? playerPos[0] : playerPos.x;
    var py = Array.isArray(playerPos) ? playerPos[1] : playerPos.y;
    var pz = Array.isArray(playerPos) ? playerPos[2] : playerPos.z;
    if (typeof px !== 'number' || typeof pz !== 'number') return;

    var maxY = getChunkY();
    var centerY = typeof py === 'number' ? py : 48;

    this._natureAccum += safeDt;
    if (this._natureAccum >= this.natureIntervalSec) {
      this._natureAccum -= this.natureIntervalSec;
      for (var s = 0; s < this.randomTicksPerCycle; s++) {
        var wx = Math.floor(px + (rngVal(ctx) - 0.5) * 40);
        var wy = Math.max(2, Math.min(maxY - 3, Math.floor(centerY + (rngVal(ctx) - 0.5) * 24)));
        var wz = Math.floor(pz + (rngVal(ctx) - 0.5) * 40);
        if (typeof world.getChunk === 'function' && !world.getChunk(wx >> 4, wz >> 4)) continue;
        tickRandomBlock(world, wx, wy, wz, ctx);
      }
    }

    this._fireAccum += safeDt;
    if (this._fireAccum >= this.fireIntervalSec) {
      this._fireAccum -= this.fireIntervalSec;
      var B = getBlocks();
      for (var f = 0; f < 16; f++) {
        var fx = Math.floor(px + (rngVal(ctx) - 0.5) * 32);
        var fy = Math.max(2, Math.min(maxY - 3, Math.floor(centerY + (rngVal(ctx) - 0.5) * 20)));
        var fz = Math.floor(pz + (rngVal(ctx) - 0.5) * 32);
        if (typeof world.getChunk === 'function' && !world.getChunk(fx >> 4, fz >> 4)) continue;
        var fid = getBlockSafe(world, fx, fy, fz);
        if (fid === B.FIRE || fid === B.SOUL_FIRE) {
          tickFireAt(world, fx, fy, fz, ctx);
        }
      }
    }
  };

  // =========================================================================
  // Exports on MC.BlockPhysics
  // =========================================================================

  var defaultEngine = new BlockPhysicsEngine();

  MC.BlockPhysics = {
    BlockPhysicsEngine: BlockPhysicsEngine,
    defaultEngine: defaultEngine,

    // Classifiers
    isGravityBlock: isGravityBlock,
    isConcretePowderBlock: isConcretePowderBlock,
    getHardenedConcreteId: getHardenedConcreteId,
    isFlammable: isFlammable,
    getFireProperties: getFireProperties,
    getBlastResistance: getBlastResistance,
    isBlastProof: isBlastProof,
    isLeafBlock: isLeafBlock,
    isLogBlock: isLogBlock,
    isSaplingBlock: isSaplingBlock,
    isShearsItem: isShearsItem,
    isBonemealItem: isBonemealItem,
    isHoeItem: isHoeItem,
    isDoorBlock: isDoorBlock,
    isFenceGateBlock: isFenceGateBlock,
    isCropBlock: isCropBlock,
    isCarpetBlock: isCarpetBlock,
    isWoolBlock: isWoolBlock,

    // Support, Placement & 2-Block Sync
    hasValidSupport: hasValidSupport,
    canPlaceBlock: canPlaceBlock,
    getDetachedDrop: getDetachedDrop,
    placeBed: placeBed,
    placeBedDetailed: placeBedDetailed,
    breakBed: breakBed,
    getBedPartnerOffset: getBedPartnerOffset,
    syncDoorToggle: syncDoorToggle,
    toggleFenceGate: toggleFenceGate,
    collapseBrokenPortal: collapseBrokenPortal,

    // Nature, Farming & World Interactions
    tillFarmland: tillFarmland,
    createDirtPath: createDirtPath,
    stripLog: stripLog,
    ringBell: ringBell,
    teleportDragonEgg: teleportDragonEgg,
    trampleFarmland: trampleFarmland,
    growColumnPlant: growColumnPlant,
    growSapling: growSapling,
    isLeafConnectedToLog: isLeafConnectedToLog,
    tickLeafDecayAt: tickLeafDecayAt,
    applyBonemeal: applyBonemeal,
    applyBonemealDetailed: applyBonemealDetailed,
    tickRandomBlock: tickRandomBlock,

    // Fire, Flint & Steel, TNT & Explosions
    igniteWithFlintAndSteel: igniteWithFlintAndSteel,
    tickFireAt: tickFireAt,
    computeExplosionExposure: computeExplosionExposure,
    executeExplosion: executeExplosion,

    // Special Block Physics, Sponge, Shears & Redstone
    absorbWaterWithSponge: absorbWaterWithSponge,
    evaluateSpecialBlockPhysics: evaluateSpecialBlockPhysics,
    computeLandingEffects: computeLandingEffects,
    getShearBlockHarvest: getShearBlockHarvest,
    getSheepWoolBlockId: getSheepWoolBlockId,
    shearSheep: shearSheep,
    updateRedstoneTorch: updateRedstoneTorch,

    // DM Toast Deduplicator
    createDmToastDeduplicator: createDmToastDeduplicator
  };
})(typeof window !== 'undefined' ? window : globalThis);
