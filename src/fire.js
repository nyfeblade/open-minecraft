(function (root) {
  'use strict';

  var MC = root.MC = root.MC || {};

  // =========================================================================
  // Configuration & Constants
  // =========================================================================

  var MAX_ACTIVE_FIRES_DEFAULT = 120;
  var FIRE_TICK_STEP_SEC = 0.25;
  var MAX_FIRES_TICKED_PER_STEP = 24;
  var FIRE_INDIVIDUAL_MIN_SEC = 0.65;
  var FIRE_INDIVIDUAL_MAX_SEC = 1.15;
  var SCAN_INTERVAL_SEC = 1.0;
  var SCAN_RADIUS_H = 18;
  var SCAN_RADIUS_V = 10;
  var LAVA_SPARK_INTERVAL_SEC = 1.0;
  var LAVA_SPARK_RADIUS_H = 12;
  var LAVA_SPARK_RADIUS_V = 6;
  var LAVA_SPARK_PROBES = 24;
  var AMBIENCE_INTERVAL_SEC = 0.16;
  var AMBIENCE_RADIUS = 18;
  var CRACKLE_RADIUS = 16;
  var FIRE_DURATION_SEC = 8.0;
  var BURN_DAMAGE_INTERVAL_SEC = 1.0;
  var MAX_SPREAD_PER_FIRE_TICK = 3;

  var DIRS_6 = [
    [1, 0, 0],
    [-1, 0, 0],
    [0, 1, 0],
    [0, -1, 0],
    [0, 0, 1],
    [0, 0, -1]
  ];

  var FIRE_IMMUNE_MOBS = {
    blaze: true,
    ghast: true,
    magma_cube: true,
    zombified_piglin: true,
    wither_skeleton: true,
    wither: true,
    ender_dragon: true,
    strider: true,
    zoglin: true,
    piglin_brute: true
  };

  // =========================================================================
  // Block & Item Resolution Helpers
  // =========================================================================

  function getBlocks() {
    return MC.BLOCKS || MC.B || MC.Blocks || {
      AIR: 0,
      GRASS: 1,
      DIRT: 2,
      STONE: 3,
      COBBLESTONE: 4,
      SAND: 5,
      WATER: 12,
      LAVA: 13,
      OAK_LOG: 14,
      OAK_PLANKS: 15,
      OAK_LEAVES: 16,
      BIRCH_LOG: 17,
      BIRCH_PLANKS: 18,
      BIRCH_LEAVES: 19,
      SPRUCE_LOG: 20,
      SPRUCE_PLANKS: 21,
      SPRUCE_LEAVES: 22,
      CRAFTING_TABLE: 28,
      FURNACE: 29,
      FURNACE_LIT: 30,
      CHEST: 31,
      GLASS: 33,
      TNT: 35,
      TALL_GRASS: 37,
      POPPY: 38,
      DANDELION: 39,
      WOOL: 42,
      OBSIDIAN: 43,
      NETHERRACK: 44,
      OAK_FENCE: 49,
      OAK_SLAB: 50,
      FIRE: 54,
      OAK_STAIRS: 55,
      BOOKSHELF: 57,
      SOUL_SAND: 78,
      CAMPFIRE: 92,
      CARPET: 96,
      BAMBOO: 98,
      SOUL_FIRE: 99,
      JUNGLE_LOG: 190,
      JUNGLE_PLANKS: 191,
      JUNGLE_LEAVES: 192,
      ACACIA_LOG: 194,
      ACACIA_PLANKS: 195,
      ACACIA_LEAVES: 196,
      CHERRY_LOG: 199,
      CHERRY_PLANKS: 200,
      CHERRY_LEAVES: 201,
      WOOL_RED: 212,
      WOOL_BLUE: 213,
      WOOL_GREEN: 214,
      WOOL_YELLOW: 215,
      WOOL_BLACK: 216,
      WOOL_PURPLE: 217,
      WOOL_CYAN: 218,
      CARPET_RED: 231,
      CARPET_BLUE: 232,
      CARPET_GREEN: 233,
      CARPET_YELLOW: 234,
      CARPET_BLACK: 235,
      CARPET_PURPLE: 236,
      CARPET_CYAN: 237,
      HAY_BALE: 240,
      GLOW_BERRIES_VINE: 246,
      DRIPLEAF: 247,
      SPORE_BLOSSOM: 248
    };
  }

  function getItems() {
    return MC.ITEMS || MC.I || {
      RAW_PORK: 130,
      COOKED_PORK: 131,
      RAW_BEEF: 132,
      COOKED_BEEF: 133,
      FLINT_AND_STEEL: 138,
      RAW_CHICKEN: 156,
      COOKED_CHICKEN: 157,
      RAW_MUTTON: 159,
      COOKED_MUTTON: 160,
      RAW_RABBIT: 161,
      COOKED_RABBIT: 162,
      RAW_COD: 328,
      COOKED_COD: 329,
      RAW_SALMON: 330,
      COOKED_SALMON: 331
    };
  }

  function getChunkY() {
    return (MC.CONST && MC.CONST.CHUNK_Y) ? MC.CONST.CHUNK_Y : 128;
  }

  function getBlockInfo(id) {
    if (MC.Registry && typeof MC.Registry.getBlockInfo === 'function') {
      return MC.Registry.getBlockInfo(id);
    }
    if (MC.BLOCK_DEFS && MC.BLOCK_DEFS[id]) return MC.BLOCK_DEFS[id];
    return null;
  }

  function posKey(x, y, z) {
    return x + ',' + y + ',' + z;
  }

  function rng(game) {
    if (game && typeof game.random === 'function') return game.random();
    return Math.random();
  }

  function isChunkLoaded(world, x, z) {
    if (!world || typeof world.getChunk !== 'function') return true;
    return !!world.getChunk(x >> 4, z >> 4);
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

  function isSolidSafe(world, x, y, z) {
    if (!world || y < 0 || y >= getChunkY()) return false;
    if (typeof world.isSolid === 'function') return !!world.isSolid(x, y, z);
    var id = getBlockSafe(world, x, y, z);
    if (!id) return false;
    var B = getBlocks();
    if (id === B.AIR || id === B.WATER || id === B.LAVA || id === B.FIRE || id === B.SOUL_FIRE) return false;
    var info = getBlockInfo(id);
    if (info && info.solid !== undefined) return !!info.solid;
    return true;
  }

  function isFireBlockId(id) {
    if (!id) return false;
    var B = getBlocks();
    return id === B.FIRE || (B.SOUL_FIRE !== undefined && id === B.SOUL_FIRE);
  }

  function isWaterBlockId(id) {
    if (!id) return false;
    var B = getBlocks();
    return id === B.WATER;
  }

  function isLavaBlockId(id) {
    if (!id) return false;
    var B = getBlocks();
    return id === B.LAVA;
  }

  function isSoulSandBase(id) {
    if (!id) return false;
    var B = getBlocks();
    return (B.SOUL_SAND !== undefined && id === B.SOUL_SAND) ||
           (B.SOUL_SOIL !== undefined && id === B.SOUL_SOIL);
  }

  function isEternalFireBase(blockId, fireId) {
    if (!blockId) return false;
    var B = getBlocks();
    if (fireId !== undefined && B.SOUL_FIRE !== undefined && fireId === B.SOUL_FIRE) {
      return isSoulSandBase(blockId);
    }
    return (B.NETHERRACK !== undefined && blockId === B.NETHERRACK) ||
           (B.MAGMA_BLOCK !== undefined && blockId === B.MAGMA_BLOCK) ||
           (B.MAGMA !== undefined && blockId === B.MAGMA);
  }

  // =========================================================================
  // Authentic Java Edition Flammability Table
  // =========================================================================

  var _cachedBlocksRef = null;
  var _cachedFlammability = null;

  function buildFlammabilityTable() {
    var B = getBlocks();
    var table = Object.create(null);

    function add(id, encouragement, flammability, extra) {
      if (typeof id !== 'number' || id <= 0) return;
      var entry = { encouragement: encouragement, flammability: flammability };
      if (extra) {
        if (extra.isTNT) entry.isTNT = true;
      }
      table[id] = entry;
    }

    function addByNames(names, encouragement, flammability, extra) {
      for (var i = 0; i < names.length; i++) {
        var id = B[names[i]];
        if (typeof id === 'number' && id > 0) {
          add(id, encouragement, flammability, extra);
        }
      }
    }

    // Medium flammability — Overworld Wood Logs (Nether Crimson/Warped stems are fireproof!)
    addByNames([
      'OAK_LOG', 'BIRCH_LOG', 'SPRUCE_LOG', 'JUNGLE_LOG',
      'ACACIA_LOG', 'DARK_OAK_LOG', 'CHERRY_LOG', 'MANGROVE_LOG'
    ], 5, 5);

    // Medium flammability — Overworld Wood Planks, Fences, Fence Gates, Stairs, Slabs
    addByNames([
      'OAK_PLANKS', 'BIRCH_PLANKS', 'SPRUCE_PLANKS', 'JUNGLE_PLANKS',
      'ACACIA_PLANKS', 'DARK_OAK_PLANKS', 'CHERRY_PLANKS', 'MANGROVE_PLANKS',
      'OAK_FENCE', 'BIRCH_FENCE', 'SPRUCE_FENCE', 'JUNGLE_FENCE',
      'ACACIA_FENCE', 'DARK_OAK_FENCE', 'CHERRY_FENCE', 'MANGROVE_FENCE',
      'OAK_FENCE_GATE', 'BIRCH_FENCE_GATE', 'SPRUCE_FENCE_GATE', 'FENCE_GATE',
      'OAK_STAIRS', 'BIRCH_STAIRS', 'SPRUCE_STAIRS', 'JUNGLE_STAIRS',
      'ACACIA_STAIRS', 'DARK_OAK_STAIRS', 'CHERRY_STAIRS',
      'OAK_SLAB', 'BIRCH_SLAB', 'SPRUCE_SLAB', 'JUNGLE_SLAB',
      'ACACIA_SLAB', 'DARK_OAK_SLAB', 'CHERRY_SLAB'
    ], 5, 20);

    // High flammability — Leaves (all types)
    addByNames([
      'OAK_LEAVES', 'BIRCH_LEAVES', 'SPRUCE_LEAVES', 'JUNGLE_LEAVES',
      'ACACIA_LEAVES', 'DARK_OAK_LEAVES', 'CHERRY_LEAVES', 'MANGROVE_LEAVES',
      'AZALEA_LEAVES'
    ], 30, 60);

    // High flammability — Wool (all colors)
    addByNames([
      'WOOL', 'WOOL_WHITE', 'WOOL_RED', 'WOOL_BLUE', 'WOOL_GREEN',
      'WOOL_YELLOW', 'WOOL_BLACK', 'WOOL_PURPLE', 'WOOL_CYAN',
      'WOOL_ORANGE', 'WOOL_MAGENTA', 'WOOL_LIGHT_BLUE', 'WOOL_LIME',
      'WOOL_PINK', 'WOOL_GRAY', 'WOOL_LIGHT_GRAY', 'WOOL_BROWN'
    ], 30, 60);

    // High flammability — Carpet (all colors)
    addByNames([
      'CARPET', 'CARPET_WHITE', 'CARPET_RED', 'CARPET_BLUE', 'CARPET_GREEN',
      'CARPET_YELLOW', 'CARPET_BLACK', 'CARPET_PURPLE', 'CARPET_CYAN',
      'CARPET_ORANGE', 'CARPET_MAGENTA', 'CARPET_LIGHT_BLUE', 'CARPET_LIME',
      'CARPET_PINK', 'CARPET_GRAY', 'CARPET_LIGHT_GRAY', 'CARPET_BROWN'
    ], 60, 20);

    // High flammability — Hay Bale & Bookshelf
    addByNames(['HAY_BALE'], 60, 20);
    addByNames(['BOOKSHELF'], 30, 20);

    // High flammability — Tall Grass, Ferns, Flowers, Vines, Dead Bush, Bamboo, Lush Flora
    addByNames([
      'TALL_GRASS', 'SHORT_GRASS', 'FERN', 'LARGE_FERN',
      'POPPY', 'DANDELION', 'BLUE_ORCHID', 'ALLIUM', 'OXEYE_DAISY', 'SUNFLOWER',
      'VINE', 'VINES', 'GLOW_BERRIES_VINE', 'DEAD_BUSH',
      'BAMBOO', 'DRIPLEAF', 'SPORE_BLOSSOM'
    ], 60, 100);

    // High flammability — TNT (triggers primed TNT explosion on ignition)
    addByNames(['TNT'], 15, 100, { isTNT: true });

    // Dynamically pick up any extra WOOL_* / CARPET_* / *_LEAVES keys defined on MC.BLOCKS
    var keys = Object.keys(B);
    for (var k = 0; k < keys.length; k++) {
      var name = keys[k];
      var id = B[name];
      if (typeof id !== 'number' || id <= 0 || table[id]) continue;
      if (name.indexOf('CRIMSON_') === 0 || name.indexOf('WARPED_') === 0) continue;
      if (name.indexOf('WOOL_') === 0) add(id, 30, 60);
      else if (name.indexOf('CARPET_') === 0) add(id, 60, 20);
      else if (name.length > 7 && name.slice(-7) === '_LEAVES') add(id, 30, 60);
    }

    return table;
  }

  function getFlammabilityTable() {
    var B = getBlocks();
    if (!_cachedFlammability || _cachedBlocksRef !== B) {
      _cachedBlocksRef = B;
      _cachedFlammability = buildFlammabilityTable();
    }
    return _cachedFlammability;
  }

  function getFlammability(blockId) {
    if (!blockId) return null;
    var table = getFlammabilityTable();
    return table[blockId] || null;
  }

  function isFlammable(blockId) {
    return getFlammability(blockId) !== null;
  }

  // =========================================================================
  // World / Game Interop Helpers (Block Changes, Audio, Particles, TNT, Rain)
  // =========================================================================

  function broadcastFireBlockChange(world, game, ix, iy, iz, blockId, meta) {
    var m = (meta || 0) & 255;
    if (game && typeof game.onBlockChange === 'function') {
      try { game.onBlockChange(ix, iy, iz, blockId, m); } catch (_) {}
      return;
    }
    if (world && typeof world.onBlockChange === 'function') {
      try { world.onBlockChange(ix, iy, iz, blockId, m); } catch (_) {}
      return;
    }
    if (MC.Multiplayer && typeof MC.Multiplayer.sendBlockChange === 'function') {
      try {
        var dim = (world && world.dimension) ? world.dimension : 'overworld';
        MC.Multiplayer.sendBlockChange(dim, ix, iy, iz, blockId, m);
      } catch (_) {}
    }
  }

  function fireSetBlock(world, game, x, y, z, newBlockId, meta) {
    if (!world || typeof world.setBlock !== 'function') return false;
    var ix = Math.floor(x);
    var iy = Math.floor(y);
    var iz = Math.floor(z);
    if (iy < 0 || iy >= getChunkY()) return false;
    if (!isChunkLoaded(world, ix, iz)) return false;

    var m = (meta || 0) & 255;
    var opts = { recordMod: true, skipPhysics: true };
    var ok = world.setBlock(ix, iy, iz, newBlockId, m, opts);
    if (ok === false) return false;

    broadcastFireBlockChange(world, game, ix, iy, iz, newBlockId, m);
    return true;
  }

  function fireSetMeta(world, x, y, z, meta) {
    if (!world || typeof world.setMeta !== 'function') return false;
    var ix = Math.floor(x);
    var iy = Math.floor(y);
    var iz = Math.floor(z);
    if (iy < 0 || iy >= getChunkY()) return false;
    if (!isChunkLoaded(world, ix, iz)) return false;
    return world.setMeta(ix, iy, iz, meta & 255, { recordMod: true, skipRelight: true });
  }

  function resolveAudio(game) {
    if (game && game.audio) return game.audio;
    if (MC.Audio) return MC.Audio;
    return null;
  }

  function resolveEntities(world, game) {
    if (game && game.entities) return game.entities;
    if (world && world.entities) return world.entities;
    if (world && world._lastEntities) return world._lastEntities;
    return null;
  }

  function playSfx(game, methodNames, args) {
    var audio = resolveAudio(game);
    if (!audio) return false;
    for (var i = 0; i < methodNames.length; i++) {
      var fn = audio[methodNames[i]];
      if (typeof fn === 'function') {
        try {
          if (args && args.length > 0) fn.apply(audio, args);
          else fn.call(audio);
          return true;
        } catch (_) {}
      }
    }
    return false;
  }

  // Lightweight Web Audio API crackle fallback when MC.Audio has no crackle method
  var _fallbackAudioCtx = null;

  function synthCrackleFallback(volume) {
    if (typeof root === 'undefined') return false;
    var AudioCtx = root.AudioContext || root.webkitAudioContext;
    if (!AudioCtx) return false;
    try {
      if (!_fallbackAudioCtx) _fallbackAudioCtx = new AudioCtx();
      var ctx = _fallbackAudioCtx;
      if (ctx.state === 'suspended') return false;
      var now = ctx.currentTime;
      var dur = 0.06;
      var bufLen = Math.max(64, Math.floor(ctx.sampleRate * dur));
      var buf = ctx.createBuffer(1, bufLen, ctx.sampleRate);
      var data = buf.getChannelData(0);
      for (var i = 0; i < bufLen; i++) {
        var env = 1.0 - (i / bufLen);
        data[i] = (Math.random() * 2 - 1) * env * env;
      }
      var src = ctx.createBufferSource();
      src.buffer = buf;
      var filter = ctx.createBiquadFilter();
      filter.type = 'bandpass';
      filter.frequency.setValueAtTime(1600 + Math.random() * 1800, now);
      filter.Q.value = 1.4;
      var gain = ctx.createGain();
      gain.gain.setValueAtTime(Math.max(0.01, Math.min(0.18, (volume || 0.5) * 0.12)), now);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + dur);
      src.connect(filter);
      filter.connect(gain);
      gain.connect(ctx.destination);
      src.start(now);
      src.stop(now + dur + 0.01);
      return true;
    } catch (_) {
      return false;
    }
  }

  function spawnSmokeParticles(world, game, x, y, z, count) {
    var ent = resolveEntities(world, game);
    var n = count || 1;
    if (ent) {
      if (n >= 4 && typeof ent.spawnFizz === 'function') {
        try { ent.spawnFizz(x, y, z); return; } catch (_) {}
      }
      if (typeof ent.spawnSmoke === 'function') {
        for (var i = 0; i < n; i++) {
          try { ent.spawnSmoke(x + (Math.random() - 0.5) * 0.4, y + Math.random() * 0.3, z + (Math.random() - 0.5) * 0.4); } catch (_) {}
        }
        return;
      }
      if (typeof ent._spawnSmokePuff === 'function') {
        for (var j = 0; j < n; j++) {
          try { ent._spawnSmokePuff(x + (Math.random() - 0.5) * 0.4, y + Math.random() * 0.3, z + (Math.random() - 0.5) * 0.4); } catch (_) {}
        }
        return;
      }
      if (Array.isArray(ent.particles)) {
        for (var k = 0; k < n; k++) {
          if (ent.particles.length >= 480) ent.particles.shift();
          var g = 0.45 + Math.random() * 0.3;
          ent.particles.push({
            x: x + (Math.random() - 0.5) * 0.4,
            y: y + Math.random() * 0.25,
            z: z + (Math.random() - 0.5) * 0.4,
            vx: (Math.random() - 0.5) * 0.35,
            vy: 0.9 + Math.random() * 0.9,
            vz: (Math.random() - 0.5) * 0.35,
            size: 0.14 + Math.random() * 0.1,
            gravity: -0.5,
            age: 0,
            maxAge: 0.5 + Math.random() * 0.4,
            color: [g, g, g, 0.78],
            fullBright: false,
            rotY: Math.random() * 6.283,
            rotX: 0,
            spin: (Math.random() - 0.5) * 2,
            bounce: 0,
            kind: 'smoke'
          });
        }
      }
    }
  }

  function spawnEmberParticles(world, game, x, y, z, isSoul) {
    var ent = resolveEntities(world, game);
    if (!ent) return;
    if (!isSoul && typeof ent.spawnTorchFlame === 'function') {
      try { ent.spawnTorchFlame(x, y, z); return; } catch (_) {}
    }
    if (Array.isArray(ent.particles)) {
      if (ent.particles.length >= 480) ent.particles.shift();
      var col = isSoul
        ? [0.22, 0.85 + Math.random() * 0.15, 1.0, 1.0]
        : [1.0, 0.48 + Math.random() * 0.38, 0.1, 1.0];
      ent.particles.push({
        x: x + (Math.random() - 0.5) * 0.4,
        y: y + Math.random() * 0.35,
        z: z + (Math.random() - 0.5) * 0.4,
        vx: (Math.random() - 0.5) * 0.5,
        vy: 0.85 + Math.random() * 1.1,
        vz: (Math.random() - 0.5) * 0.5,
        size: 0.08 + Math.random() * 0.04,
        gravity: -0.3,
        age: 0,
        maxAge: 0.45 + Math.random() * 0.4,
        color: col,
        fullBright: true,
        rotY: Math.random() * 6.283,
        rotX: 0,
        spin: 3.0,
        bounce: 0,
        kind: 'ember'
      });
    }
  }

  function primeTNTAt(world, game, x, y, z, fuseSec) {
    var B = getBlocks();
    var ix = Math.floor(x);
    var iy = Math.floor(y);
    var iz = Math.floor(z);
    fireSetBlock(world, game, ix, iy, iz, B.AIR, 0);

    var fuse = typeof fuseSec === 'number' ? fuseSec : 4.0;
    var tx = ix + 0.5;
    var ty = iy + 0.1;
    var tz = iz + 0.5;
    var tntEntity = null;

    if (game && typeof game.igniteTNT === 'function') {
      tntEntity = game.igniteTNT(tx, ty, tz, fuse);
    } else if (game && typeof game.spawnTNT === 'function') {
      tntEntity = game.spawnTNT(tx, ty, tz, fuse);
    } else {
      var ent = resolveEntities(world, game);
      if (ent && typeof ent.spawnTNT === 'function') {
        tntEntity = ent.spawnTNT(tx, ty, tz, fuse);
      } else if (ent && typeof ent.igniteTNT === 'function') {
        tntEntity = ent.igniteTNT(tx, ty, tz, fuse);
      } else if (ent && typeof ent.spawnPrimedTnt === 'function') {
        tntEntity = ent.spawnPrimedTnt(tx, ty, tz, fuse);
      }
    }

    playSfx(game, ['playFuse', 'playFlint', 'playFlintSteel']);
    return tntEntity;
  }

  function isRaining(world, game) {
    var dim = (world && world.dimension) ? world.dimension : 'overworld';
    if (dim === 'nether' || dim === 'end') return false;
    if (game) {
      if (game.isRaining === true) return true;
      if (game.weather === 'rain' || game.weather === 'thunder' || game.weather === 'storm') return true;
    }
    if (world) {
      if (world.isRaining === true) return true;
      if (world.weather === 'rain' || world.weather === 'thunder' || world.weather === 'storm') return true;
    }
    return false;
  }

  function isDoFireTickEnabled(world, game) {
    if (game && game.gamerules && game.gamerules.doFireTick === false) return false;
    if (game && game.doFireTick === false) return false;
    if (world && world.gamerules && world.gamerules.doFireTick === false) return false;
    return true;
  }

  function hasSkyExposure(world, x, y, z) {
    var maxY = getChunkY();
    var ix = Math.floor(x);
    var iy = Math.floor(y);
    var iz = Math.floor(z);
    for (var cy = iy + 1; cy < maxY; cy++) {
      var id = getBlockSafe(world, ix, cy, iz);
      if (id !== 0) {
        var info = getBlockInfo(id);
        if (!info || info.solid || info.opaque) return false;
      }
    }
    return true;
  }

  function hasAdjacentWater(world, x, y, z) {
    if (isWaterBlockId(getBlockSafe(world, x, y, z))) return true;
    for (var d = 0; d < 6; d++) {
      if (isWaterBlockId(getBlockSafe(world, x + DIRS_6[d][0], y + DIRS_6[d][1], z + DIRS_6[d][2]))) {
        return true;
      }
    }
    return false;
  }

  function hasAdjacentFlammable(world, x, y, z, horizontalOnly) {
    for (var d = 0; d < 6; d++) {
      if (horizontalOnly && DIRS_6[d][1] !== 0) continue;
      if (isFlammable(getBlockSafe(world, x + DIRS_6[d][0], y + DIRS_6[d][1], z + DIRS_6[d][2]))) {
        return true;
      }
    }
    return false;
  }

  function hasFireSupport(world, x, y, z, fireId) {
    var B = getBlocks();
    var below = getBlockSafe(world, x, y - 1, z);
    if (fireId !== undefined && B.SOUL_FIRE !== undefined && fireId === B.SOUL_FIRE) {
      return isSoulSandBase(below);
    }
    if (isSolidSafe(world, x, y - 1, z)) return true;
    return hasAdjacentFlammable(world, x, y, z, true);
  }

  // =========================================================================
  // Per-World Active Fire Tracker State
  // =========================================================================

  function getState(world) {
    if (!world._fireState) {
      world._fireState = {
        activeFires: new Map(), // key "x,y,z" -> { x, y, z, age, timer, nextTick }
        tickAccum: 0,
        scanAccum: 0,
        lavaSparkAccum: 0,
        ambienceAccum: 0,
        crackleCooldown: 0,
        cursorIdx: 0
      };
    }
    return world._fireState;
  }

  function getMaxActiveFires(game) {
    if (game && typeof game.maxActiveFires === 'number' && game.maxActiveFires > 0) {
      return game.maxActiveFires;
    }
    return MC.Fire && typeof MC.Fire.MAX_ACTIVE_FIRES === 'number'
      ? MC.Fire.MAX_ACTIVE_FIRES
      : MAX_ACTIVE_FIRES_DEFAULT;
  }

  function registerFire(world, x, y, z, age, game) {
    if (!world) return false;
    var ix = Math.floor(x);
    var iy = Math.floor(y);
    var iz = Math.floor(z);
    if (iy < 0 || iy >= getChunkY()) return false;

    var st = getState(world);
    var k = posKey(ix, iy, iz);
    var cap = getMaxActiveFires(game);
    if (!st.activeFires.has(k) && st.activeFires.size >= cap) {
      return false;
    }
    var a = typeof age === 'number' ? Math.max(0, Math.min(15, age | 0)) : (getMetaSafe(world, ix, iy, iz) & 15);
    var interval = FIRE_INDIVIDUAL_MIN_SEC + rng(game) * (FIRE_INDIVIDUAL_MAX_SEC - FIRE_INDIVIDUAL_MIN_SEC);
    st.activeFires.set(k, {
      x: ix,
      y: iy,
      z: iz,
      age: a,
      timer: 0,
      nextTick: interval
    });
    return true;
  }

  function unregisterFire(world, x, y, z) {
    if (!world || !world._fireState) return false;
    return world._fireState.activeFires.delete(posKey(Math.floor(x), Math.floor(y), Math.floor(z)));
  }

  function onBlockChanged(world, x, y, z, oldId, newId, game) {
    if (!world) return;
    if (isFireBlockId(newId)) {
      registerFire(world, x, y, z, getMetaSafe(world, x, y, z) & 15, game);
    } else if (isFireBlockId(oldId)) {
      unregisterFire(world, x, y, z);
    }
  }

  function getActiveFireCount(world) {
    if (!world || !world._fireState) return 0;
    return world._fireState.activeFires.size;
  }

  function getTrackedFires(world) {
    if (!world || !world._fireState) return [];
    return Array.from(world._fireState.activeFires.values());
  }

  function resetWorld(world) {
    if (world && world._fireState) {
      world._fireState.activeFires.clear();
      world._fireState.tickAccum = 0;
      world._fireState.scanAccum = 0;
      world._fireState.lavaSparkAccum = 0;
      world._fireState.ambienceAccum = 0;
      world._fireState.crackleCooldown = 0;
      world._fireState.cursorIdx = 0;
    }
  }

  function getPlayerCoords(game) {
    if (!game) return null;
    var p = game.player || game.playerPos || null;
    if (!p) return null;
    if (Array.isArray(p)) return { x: p[0], y: p[1], z: p[2] };
    if (typeof p.x === 'number' && typeof p.z === 'number') {
      return { x: p.x, y: typeof p.y === 'number' ? p.y : 64, z: p.z };
    }
    return null;
  }

  /**
   * Scan a bounded region around (cx, cy, cz) to discover pre-existing, worldgen,
   * or newly loaded fire blocks without stalling frame rate.
   */
  function scanArea(world, cx, cy, cz, radiusH, radiusV, game) {
    if (!world || typeof world.getBlock !== 'function') return 0;
    var st = getState(world);
    var cap = getMaxActiveFires(game);
    var rH = radiusH || SCAN_RADIUS_H;
    var rV = radiusV || SCAN_RADIUS_V;
    var maxY = getChunkY();

    var x0 = Math.floor(cx - rH);
    var x1 = Math.floor(cx + rH);
    var y0 = Math.max(1, Math.floor(cy - rV));
    var y1 = Math.min(maxY - 2, Math.floor(cy + rV));
    var z0 = Math.floor(cz - rH);
    var z1 = Math.floor(cz + rH);

    var found = 0;
    var B = getBlocks();
    var FIRE = B.FIRE;
    var SOUL_FIRE = B.SOUL_FIRE;

    for (var wx = x0; wx <= x1; wx++) {
      for (var wz = z0; wz <= z1; wz++) {
        if (!isChunkLoaded(world, wx, wz)) continue;
        for (var wy = y0; wy <= y1; wy++) {
          var id = world.getBlock(wx, wy, wz);
          if (id === FIRE || (SOUL_FIRE !== undefined && id === SOUL_FIRE)) {
            var k = posKey(wx, wy, wz);
            if (!st.activeFires.has(k)) {
              if (st.activeFires.size >= cap) return found;
              registerFire(world, wx, wy, wz, getMetaSafe(world, wx, wy, wz) & 15, game);
              found++;
            }
          }
        }
      }
    }
    return found;
  }

  // =========================================================================
  // Single Fire Block Lifecycle, Spread & Consumption
  // =========================================================================

  function tickSingleFire(world, game, entry, st) {
    var B = getBlocks();
    var x = entry.x;
    var y = entry.y;
    var z = entry.z;
    var key = posKey(x, y, z);

    if (!isChunkLoaded(world, x, z)) return false;

    var id = getBlockSafe(world, x, y, z);
    if (!isFireBlockId(id)) {
      st.activeFires.delete(key);
      return false;
    }

    var below = getBlockSafe(world, x, y - 1, z);
    var isSoul = (B.SOUL_FIRE !== undefined && id === B.SOUL_FIRE);
    var eternal = isEternalFireBase(below, id);

    // 1. Water extinguishes all fire immediately + steam/hiss
    if (hasAdjacentWater(world, x, y, z)) {
      fireSetBlock(world, game, x, y, z, B.AIR, 0);
      st.activeFires.delete(key);
      spawnSmokeParticles(world, game, x + 0.5, y + 0.35, z + 0.5, 5);
      playSfx(game, ['playFizz']);
      return true;
    }

    // 2. Support check: if block below is non-solid AND no horizontal neighbor is flammable -> extinguish
    if (!hasFireSupport(world, x, y, z, id)) {
      fireSetBlock(world, game, x, y, z, B.AIR, 0);
      st.activeFires.delete(key);
      return true;
    }

    // 3. Rain extinguishes non-eternal sky-exposed fire rapidly with hiss & smoke
    var raining = isRaining(world, game);
    if (raining && !eternal && hasSkyExposure(world, x, y, z)) {
      fireSetBlock(world, game, x, y, z, B.AIR, 0);
      st.activeFires.delete(key);
      spawnSmokeParticles(world, game, x + 0.5, y + 0.35, z + 0.5, 4);
      playSfx(game, ['playFizz']);
      return true;
    }

    // Soul Fire burns eternally on Soul Sand/Soil and does not spread or consume blocks
    if (isSoul) {
      entry.age = 0;
      return false;
    }

    // 4. Eternal fire base (Netherrack / Magma Block): never ages out
    var hasFuel = hasAdjacentFlammable(world, x, y, z, false);
    if (eternal) {
      entry.age = 0;
    } else {
      // Natural burnout: ~6-15 seconds on non-flammable blocks, longer when feeding on fuel
      var step = hasFuel
        ? (rng(game) < 0.7 ? 1 : 0)
        : (1 + Math.floor(rng(game) * 2));
      entry.age = Math.min(15, (entry.age | 0) + step);

      if (entry.age >= 15 || (!hasFuel && entry.age >= 11 && rng(game) < 0.35)) {
        fireSetBlock(world, game, x, y, z, B.AIR, 0);
        st.activeFires.delete(key);
        return true;
      }
      fireSetMeta(world, x, y, z, entry.age);
    }

    // Respect doFireTick gamerule for block consumption and spreading
    if (!isDoFireTickEnabled(world, game)) {
      return false;
    }

    var changed = false;
    var cap = getMaxActiveFires(game);

    // 5. Burn adjacent flammable blocks & ignite TNT
    for (var d = 0; d < 6; d++) {
      var bx = x + DIRS_6[d][0];
      var by = y + DIRS_6[d][1];
      var bz = z + DIRS_6[d][2];
      var nbId = getBlockSafe(world, bx, by, bz);
      var props = getFlammability(nbId);
      if (!props) continue;

      // TNT ignites rapidly and triggers primed TNT explosion instead of vanishing
      if (props.isTNT || nbId === B.TNT) {
        if (rng(game) < 0.65) {
          primeTNTAt(world, game, bx, by, bz, 4.0);
          changed = true;
        }
        continue;
      }

      // Authentic Java vertical (250) vs side (300) flammability check, tuned for smooth ~0.8s fire ticks
      var burnDenom = (d === 2 || d === 3) ? 180 : 220;
      var effFlamm = props.flammability <= 5 ? 8 : props.flammability;
      if (rng(game) * burnDenom < effFlamm) {
        if (!raining && rng(game) < 0.42 && st.activeFires.size < cap) {
          var nextFireAge = Math.min(15, (entry.age | 0) + Math.floor(rng(game) * 3));
          fireSetBlock(world, game, bx, by, bz, B.FIRE, nextFireAge);
          registerFire(world, bx, by, bz, nextFireAge, game);
        } else {
          fireSetBlock(world, game, bx, by, bz, B.AIR, 0);
        }
        spawnSmokeParticles(world, game, bx + 0.5, by + 0.5, bz + 0.5, 2);
        changed = true;
      }
    }

    // 6. Spread to nearby air blocks in Java volume [-1..1] X/Z, [-1..4] Y
    if (!raining && st.activeFires.size < cap) {
      var maxY = getChunkY();
      var spreadBudget = MAX_SPREAD_PER_FIRE_TICK;
      for (var sx = -1; sx <= 1 && spreadBudget > 0 && st.activeFires.size < cap; sx++) {
        for (var sz = -1; sz <= 1 && spreadBudget > 0 && st.activeFires.size < cap; sz++) {
          for (var sy = -1; sy <= 4 && spreadBudget > 0 && st.activeFires.size < cap; sy++) {
            if (sx === 0 && sy === 0 && sz === 0) continue;
            var tx = x + sx;
            var ty = y + sy;
            var tz = z + sz;
            if (ty < 1 || ty >= maxY - 1) continue;
            if (!isChunkLoaded(world, tx, tz)) continue;
            if (getBlockSafe(world, tx, ty, tz) !== B.AIR) continue;
            if (hasAdjacentWater(world, tx, ty, tz)) continue;

            var maxEnc = 0;
            for (var nd = 0; nd < 6; nd++) {
              var ep = getFlammability(getBlockSafe(world, tx + DIRS_6[nd][0], ty + DIRS_6[nd][1], tz + DIRS_6[nd][2]));
              if (ep && ep.encouragement > maxEnc) maxEnc = ep.encouragement;
            }
            if (maxEnc <= 0) continue;

            var heightPenalty = sy > 1 ? (sy - 1) * 100 : 0;
            var spreadChance = (maxEnc + 40) / ((entry.age | 0) + 30);
            if (rng(game) * (100 + heightPenalty) < spreadChance * 28) {
              var childAge = Math.min(15, (entry.age | 0) + Math.floor(rng(game) * 4));
              if (fireSetBlock(world, game, tx, ty, tz, B.FIRE, childAge)) {
                registerFire(world, tx, ty, tz, childAge, game);
                spreadBudget--;
                changed = true;
              }
            }
          }
        }
      }
    }

    return changed;
  }

  // =========================================================================
  // Lava Fire Sparks (Authentic Java Edition Lava Hazard)
  // =========================================================================

  function tryLavaSparkAt(world, game, lx, ly, lz, opts) {
    if (!world || !isDoFireTickEnabled(world, game)) return false;
    var B = getBlocks();
    var ix = Math.floor(lx);
    var iy = Math.floor(ly);
    var iz = Math.floor(lz);
    if (!isLavaBlockId(getBlockSafe(world, ix, iy, iz))) return false;

    var st = getState(world);
    if (st.activeFires.size >= getMaxActiveFires(game)) return false;

    var maxY = getChunkY();
    var attempts = (opts && typeof opts.attempts === 'number') ? opts.attempts : 3;

    for (var a = 0; a < attempts; a++) {
      var dx = Math.floor(rng(game) * 3) - 1;
      var dy = 1 + Math.floor(rng(game) * 2); // +1 or +2 above lava (Java style)
      var dz = Math.floor(rng(game) * 3) - 1;
      var tx = ix + dx;
      var ty = iy + dy;
      var tz = iz + dz;
      if (ty < 1 || ty >= maxY - 1) continue;
      if (!isChunkLoaded(world, tx, tz)) continue;
      if (getBlockSafe(world, tx, ty, tz) !== B.AIR) continue;
      if (hasAdjacentWater(world, tx, ty, tz)) continue;
      if (!hasAdjacentFlammable(world, tx, ty, tz, false)) continue;

      // Also check that target has fire support
      if (!hasFireSupport(world, tx, ty, tz, B.FIRE)) continue;

      if (fireSetBlock(world, game, tx, ty, tz, B.FIRE, 0)) {
        registerFire(world, tx, ty, tz, 0, game);
        spawnEmberParticles(world, game, tx + 0.5, ty + 0.25, tz + 0.5, false);
        return true;
      }
    }
    return false;
  }

  function tickLavaSparks(world, game, playerPos) {
    if (!world || !playerPos || !isDoFireTickEnabled(world, game)) return;
    if (isRaining(world, game)) return;
    var st = getState(world);
    if (st.activeFires.size >= getMaxActiveFires(game)) return;

    var maxY = getChunkY();
    for (var i = 0; i < LAVA_SPARK_PROBES; i++) {
      var lx = Math.floor(playerPos.x + (rng(game) * 2 - 1) * LAVA_SPARK_RADIUS_H);
      var ly = Math.max(1, Math.min(maxY - 3, Math.floor(playerPos.y + (rng(game) * 2 - 1) * LAVA_SPARK_RADIUS_V)));
      var lz = Math.floor(playerPos.z + (rng(game) * 2 - 1) * LAVA_SPARK_RADIUS_H);
      if (!isChunkLoaded(world, lx, lz)) continue;
      if (isLavaBlockId(getBlockSafe(world, lx, ly, lz))) {
        if (rng(game) < 0.35 && tryLavaSparkAt(world, game, lx, ly, lz)) {
          break; // Max 1 lava spark per cycle to keep spread natural
        }
      }
    }
  }

  // =========================================================================
  // Main World Fire Tick (`MC.Fire.tickWorld(world, game, dt)`)
  // =========================================================================

  function tickWorld(world, game, dt) {
    if (!world) return;
    var safeDt = Math.min(0.5, Math.max(0, typeof dt === 'number' ? dt : 0));
    if (safeDt <= 0) return;

    var st = getState(world);
    var playerPos = getPlayerCoords(game);

    // 1. Periodic nearby scan to pick up pre-existing/worldgen/loaded fire blocks
    if (playerPos) {
      st.scanAccum += safeDt;
      if (st.scanAccum >= SCAN_INTERVAL_SEC) {
        st.scanAccum -= SCAN_INTERVAL_SEC;
        scanArea(world, playerPos.x, playerPos.y, playerPos.z, SCAN_RADIUS_H, SCAN_RADIUS_V, game);
      }

      // 2. Periodic lava spark hazard check
      st.lavaSparkAccum += safeDt;
      if (st.lavaSparkAccum >= LAVA_SPARK_INTERVAL_SEC) {
        st.lavaSparkAccum -= LAVA_SPARK_INTERVAL_SEC;
        tickLavaSparks(world, game, playerPos);
      }
    }

    // 3. Advance tracked fires within a bounded per-step budget
    st.tickAccum += safeDt;
    if (st.tickAccum >= FIRE_TICK_STEP_SEC) {
      var stepDt = st.tickAccum;
      st.tickAccum = 0;

      var entries = Array.from(st.activeFires.values());
      var total = entries.length;
      if (total > 0) {
        var budget = Math.min(total, MAX_FIRES_TICKED_PER_STEP);
        var startIdx = st.cursorIdx % total;
        for (var i = 0; i < budget; i++) {
          var entry = entries[(startIdx + i) % total];
          if (!entry) continue;
          // Scale timer increment when active fire count exceeds per-step budget so lifecycle speed stays consistent
          var effectiveDt = stepDt * (total / budget);
          entry.timer += effectiveDt;
          if (entry.timer >= entry.nextTick) {
            entry.timer -= entry.nextTick;
            entry.nextTick = FIRE_INDIVIDUAL_MIN_SEC + rng(game) * (FIRE_INDIVIDUAL_MAX_SEC - FIRE_INDIVIDUAL_MIN_SEC);
            tickSingleFire(world, game, entry, st);
          }
        }
        st.cursorIdx = (startIdx + budget) % Math.max(1, st.activeFires.size);
      }
    }

    // 4. Ambient smoke/ember particles & crackling fire SFX
    tickAmbience(world, game, safeDt);
  }

  // =========================================================================
  // Flint & Steel Ignition & Punch Extinguish
  // =========================================================================

  function consumeFlintDurability(game) {
    if (!game || !game.player) return false;
    var player = game.player;
    if (player.gameMode !== 'survival') return false;
    var inv = player.inventory;
    if (!inv) return false;

    if (typeof inv.damageSelectedTool === 'function') {
      var res = inv.damageSelectedTool(1);
      if (res && res.broken) {
        playSfx(game, ['playBreakTool', 'playBreak']);
      }
      return true;
    }

    if (typeof inv.getSelected === 'function') {
      var held = inv.getSelected();
      if (held && typeof held.durability === 'number') {
        held.durability = Math.max(0, held.durability - 1);
        if (held.durability <= 0 && typeof inv.consumeSelected === 'function') {
          inv.consumeSelected(1);
          playSfx(game, ['playBreakTool', 'playBreak']);
        }
        return true;
      }
    }
    return false;
  }

  function extractCoords(v, fallbackX, fallbackY, fallbackZ) {
    if (Array.isArray(v)) {
      return { x: Math.floor(v[0] || 0), y: Math.floor(v[1] || 0), z: Math.floor(v[2] || 0) };
    }
    if (v && typeof v === 'object') {
      return {
        x: Math.floor(v.x !== undefined ? v.x : (fallbackX || 0)),
        y: Math.floor(v.y !== undefined ? v.y : (fallbackY || 0)),
        z: Math.floor(v.z !== undefined ? v.z : (fallbackZ || 0))
      };
    }
    return { x: Math.floor(fallbackX || 0), y: Math.floor(fallbackY || 0), z: Math.floor(fallbackZ || 0) };
  }

  function useFlintAndSteel(world, game, hitBlock, faceNormal, opts) {
    if (!world || !hitBlock) return null;
    var B = getBlocks();
    var skipDurability = !!(opts && opts.skipDurability);

    var hit = extractCoords(hitBlock);
    var norm = faceNormal
      ? extractCoords(faceNormal)
      : {
          x: Math.floor(hitBlock.nx || 0),
          y: Math.floor(hitBlock.ny || 0),
          z: Math.floor(hitBlock.nz || 0)
        };

    var px = (faceNormal === undefined && hitBlock.placeX !== undefined)
      ? Math.floor(hitBlock.placeX)
      : (hit.x + norm.x);
    var py = (faceNormal === undefined && hitBlock.placeY !== undefined)
      ? Math.floor(hitBlock.placeY)
      : (hit.y + norm.y);
    var pz = (faceNormal === undefined && hitBlock.placeZ !== undefined)
      ? Math.floor(hitBlock.placeZ)
      : (hit.z + norm.z);

    var targetId = getBlockSafe(world, hit.x, hit.y, hit.z);

    // 1. TNT: ignite immediately into primed TNT + fuse/flint SFX + consume 1 durability
    if (targetId === B.TNT) {
      var tntEntity = primeTNTAt(world, game, hit.x, hit.y, hit.z, 4.0);
      playSfx(game, ['playFlint', 'playFlintSteel']);
      var durT = skipDurability ? false : consumeFlintDurability(game);
      return {
        ok: true,
        action: 'igniteTNT',
        pos: [hit.x, hit.y, hit.z],
        entity: tntEntity,
        consumeDurability: 1,
        durabilityConsumed: durT
      };
    }

    // 2. Unlit Campfire: relight it
    if (B.CAMPFIRE !== undefined && targetId === B.CAMPFIRE) {
      var cMeta = getMetaSafe(world, hit.x, hit.y, hit.z);
      if ((cMeta & 4) === 0) {
        var nextMeta = cMeta | 4;
        fireSetMeta(world, hit.x, hit.y, hit.z, nextMeta);
        broadcastFireBlockChange(world, game, hit.x, hit.y, hit.z, B.CAMPFIRE, nextMeta);
        playSfx(game, ['playFlint', 'playFlintSteel']);
        var durC = skipDurability ? false : consumeFlintDurability(game);
        return {
          ok: true,
          action: 'relightCampfire',
          pos: [hit.x, hit.y, hit.z],
          blockId: B.CAMPFIRE,
          consumeDurability: 1,
          durabilityConsumed: durC
        };
      }
    }

    // 3. Obsidian: attempt Nether Portal activation first; fall back to placing fire if not a frame
    if (targetId === B.OBSIDIAN && typeof world.tryActivatePortal === 'function') {
      if (world.tryActivatePortal(px, py, pz)) {
        playSfx(game, ['playPortal', 'playFlint', 'playFlintSteel']);
        var durP = skipDurability ? false : consumeFlintDurability(game);
        return {
          ok: true,
          action: 'activatePortal',
          pos: [px, py, pz],
          consumeDurability: 1,
          durabilityConsumed: durP
        };
      }
    }

    // 4. Place Fire (or Soul Fire on Soul Sand/Soil) in adjacent Air / Tall Grass cell
    if (py < 0 || py >= getChunkY()) return null;
    var existing = getBlockSafe(world, px, py, pz);
    if (existing !== B.AIR && existing !== B.TALL_GRASS) return null;

    var below = getBlockSafe(world, px, py - 1, pz);
    var fireId = (isSoulSandBase(below) && B.SOUL_FIRE !== undefined) ? B.SOUL_FIRE : B.FIRE;

    if (!hasFireSupport(world, px, py, pz, fireId)) return null;

    if (!fireSetBlock(world, game, px, py, pz, fireId, 0)) return null;
    registerFire(world, px, py, pz, 0, game);
    playSfx(game, ['playFlint', 'playFlintSteel']);
    spawnEmberParticles(world, game, px + 0.5, py + 0.2, pz + 0.5, fireId === B.SOUL_FIRE);
    var durF = skipDurability ? false : consumeFlintDurability(game);

    return {
      ok: true,
      action: 'placeFire',
      pos: [px, py, pz],
      blockId: fireId,
      consumeDurability: 1,
      durabilityConsumed: durF
    };
  }

  function extinguishAt(world, game, x, y, z) {
    if (!world) return false;
    var B = getBlocks();
    var ix = Math.floor(x);
    var iy = Math.floor(y);
    var iz = Math.floor(z);
    var id = getBlockSafe(world, ix, iy, iz);
    if (!isFireBlockId(id)) return false;

    fireSetBlock(world, game, ix, iy, iz, B.AIR, 0);
    unregisterFire(world, ix, iy, iz);
    playSfx(game, ['playFizz']);
    spawnSmokeParticles(world, game, ix + 0.5, iy + 0.35, iz + 0.5, 5);
    return true;
  }

  // =========================================================================
  // Entity Bounding-Box Hazard Sampling
  // =========================================================================

  function sampleEntityFireState(world, x, y, z, hw, h) {
    var B = getBlocks();
    var eps = 0.02;
    var x0 = Math.floor(x - hw + eps);
    var x1 = Math.floor(x + hw - eps);
    var y0 = Math.floor(y + 0.05);
    var y1 = Math.floor(y + Math.max(0.2, h - 0.1));
    var z0 = Math.floor(z - hw + eps);
    var z1 = Math.floor(z + hw - eps);

    var inFire = false;
    var inSoulFire = false;
    var inLava = false;
    var inWater = false;

    for (var bx = x0; bx <= x1; bx++) {
      for (var by = y0; by <= y1; by++) {
        for (var bz = z0; bz <= z1; bz++) {
          var bid = getBlockSafe(world, bx, by, bz);
          if (bid === B.FIRE) inFire = true;
          else if (B.SOUL_FIRE !== undefined && bid === B.SOUL_FIRE) {
            inFire = true;
            inSoulFire = true;
          } else if (bid === B.LAVA) inLava = true;
          else if (bid === B.WATER) inWater = true;
        }
      }
    }
    return {
      inFire: inFire,
      inSoulFire: inSoulFire,
      inLava: inLava,
      inWater: inWater
    };
  }

  // =========================================================================
  // Player Burning (`MC.Fire.tickPlayer(world, game, player, dt)`)
  // =========================================================================

  function hasFireResistance(player) {
    if (!player) return false;
    if (typeof player.hasEffect === 'function' && player.hasEffect('fire_resistance')) return true;
    if (player.effects && player.effects.fire_resistance) return true;
    return false;
  }

  function tickPlayer(world, game, player, dt) {
    // Support flexible argument order if caller omits game or player
    var p = player || (game && game.player) || null;
    if (!world || !p) return;
    var safeDt = Math.min(0.5, Math.max(0, typeof dt === 'number' ? dt : 0));

    // Dying clears all fire immediately
    if (p.dead || (typeof p.health === 'number' && p.health <= 0)) {
      p.fireTicks = 0;
      p.burnTimer = 0;
      p._fireDmgAccum = 0;
      p._inSoulFire = false;
      p.inFire = false;
      return;
    }

    var hw = p.halfW || p.hw || 0.3;
    var h = p.height || p.h || 1.8;
    var env = sampleEntityFireState(world, p.x, p.y, p.z, hw, h);
    var inWater = env.inWater || !!p.inWater;
    var inLava = env.inLava || !!p.inLava;
    var inRain = isRaining(world, game) && hasSkyExposure(world, Math.floor(p.x), Math.floor(p.y + h - 0.1), Math.floor(p.z));

    p.inFire = env.inFire;

    // Entering water or open rain extinguishes player fire immediately with a steam hiss
    if ((inWater || inRain) && !inLava) {
      if ((p.fireTicks || 0) > 0 || (p.burnTimer || 0) > 0) {
        playSfx(game, ['playFizz']);
        spawnSmokeParticles(world, game, p.x, p.y + 0.8, p.z, 5);
      }
      p.fireTicks = 0;
      p.burnTimer = 0;
      p._fireDmgAccum = 0;
      p._inSoulFire = false;
      return;
    }

    // Refresh burning timer when touching fire (or lava)
    if (env.inFire) {
      p.fireTicks = FIRE_DURATION_SEC;
      p._inSoulFire = env.inSoulFire;
    } else if (inLava) {
      p.fireTicks = Math.max(p.fireTicks || 0, FIRE_DURATION_SEC);
    } else if ((p.fireTicks || 0) > 0) {
      p.fireTicks = Math.max(0, p.fireTicks - safeDt);
      if (p.fireTicks <= 0) {
        p._inSoulFire = false;
      }
    }

    // Keep player.burnTimer & player.fireTimer synced with player.fireTicks
    p.burnTimer = p.fireTicks || 0;
    // Prevent legacy player.js _updateSurvivalStats fireTimer from double-damaging
    if (typeof p.fireTimer === 'number') p.fireTimer = 0;

    if ((p.fireTicks || 0) > 0) {
      var isCreative = p.gameMode === 'creative';
      var fireRes = hasFireResistance(p);

      // Skip damage in Creative mode, with Fire Resistance, or while inside Lava (avoid doubling lava dmg)
      if (isCreative || fireRes || inLava) {
        p._fireDmgAccum = 0;
      } else {
        p._fireDmgAccum = (p._fireDmgAccum || 0) + safeDt;
        var audio = resolveAudio(game);
        while (p._fireDmgAccum + 1e-6 >= BURN_DAMAGE_INTERVAL_SEC) {
          p._fireDmgAccum = Math.max(0, p._fireDmgAccum - BURN_DAMAGE_INTERVAL_SEC);
          var dmg = env.inSoulFire ? 2 : 1;
          if (typeof p.damage === 'function') {
            p.damage(dmg, 'fire', audio);
          } else if (typeof p.health === 'number') {
            p.health = Math.max(0, p.health - dmg);
            p.hurtFlash = 1.0;
            playSfx(game, ['playHurt', 'playHit']);
            if (p.health <= 0) p.dead = true;
          }
          if (p.dead || (typeof p.health === 'number' && p.health <= 0)) {
            p.fireTicks = 0;
            p.burnTimer = 0;
            p._fireDmgAccum = 0;
            p._inSoulFire = false;
            break;
          }
        }
      }
    } else {
      p._fireDmgAccum = 0;
    }
  }

  // =========================================================================
  // Mob Burning & Cooked Drops (`MC.Fire.tickMobs`, `MC.Fire.getCookedDrop`)
  // =========================================================================

  function isMobFireImmune(mob) {
    if (!mob) return true;
    if (mob.fireImmune) return true;
    if (mob.type && FIRE_IMMUNE_MOBS[String(mob.type).toLowerCase()]) return true;
    return false;
  }

  function tickMobs(world, game, mobs, dt) {
    var list = mobs || (game && game.entities && game.entities.mobs) || null;
    if (!world || !Array.isArray(list) || list.length === 0) return;
    var safeDt = Math.min(0.5, Math.max(0, typeof dt === 'number' ? dt : 0));
    if (safeDt <= 0) return;

    var ent = resolveEntities(world, game);
    var audio = resolveAudio(game);
    var raining = isRaining(world, game);

    for (var i = 0; i < list.length; i++) {
      var mob = list[i];
      if (!mob || mob.alive === false) continue;
      if (typeof mob.hp === 'number' && mob.hp <= 0) continue;

      if (isMobFireImmune(mob)) {
        if (mob.fireTicks) mob.fireTicks = 0;
        if (mob.fireTimer) mob.fireTimer = 0;
        mob._fireTickDmgAccum = 0;
        continue;
      }

      var hw = mob.hw || mob.halfW || 0.35;
      var h = mob.h || mob.height || 1.4;
      var env = sampleEntityFireState(world, mob.x, mob.y, mob.z, hw, h);
      var inWater = env.inWater || !!mob.inWater;
      var inLava = env.inLava || !!mob.inLava;
      var inRain = raining && hasSkyExposure(world, Math.floor(mob.x), Math.floor(mob.y + h - 0.1), Math.floor(mob.z));

      var curTicks = Math.max(mob.fireTicks || 0, mob.fireTimer || 0);

      // Extinguish in water or open rain
      if ((inWater || inRain) && !inLava) {
        if (curTicks > 0) {
          playSfx(game, ['playFizz']);
          spawnSmokeParticles(world, game, mob.x, mob.y + h * 0.5, mob.z, 4);
        }
        mob.fireTicks = 0;
        mob.fireTimer = 0;
        mob._fireTickDmgAccum = 0;
        continue;
      }

      // Catch fire when standing in FIRE / SOUL_FIRE
      if (env.inFire) {
        mob.fireTicks = FIRE_DURATION_SEC;
        mob.fireTimer = FIRE_DURATION_SEC;
        mob._inSoulFire = env.inSoulFire;
      } else if (curTicks > 0) {
        var nextTicks = Math.max(0, curTicks - safeDt);
        mob.fireTicks = nextTicks;
        mob.fireTimer = nextTicks;
        if (nextTicks <= 0) mob._inSoulFire = false;
      }

      if ((mob.fireTicks || 0) > 0 && !inLava) {
        // Prevent entities.js internal fireDmgTimer from double-damaging on the same frame
        if (typeof mob.fireDmgTimer === 'number') mob.fireDmgTimer = 0;

        // Flickering flame & smoke particles on burning mob
        if (rng(game) < safeDt * 7.5) {
          spawnEmberParticles(
            world,
            game,
            mob.x + (rng(game) * 2 - 1) * hw,
            mob.y + rng(game) * h,
            mob.z + (rng(game) * 2 - 1) * hw,
            !!mob._inSoulFire
          );
        }

        mob._fireTickDmgAccum = (mob._fireTickDmgAccum || 0) + safeDt;
        while (mob._fireTickDmgAccum + 1e-6 >= BURN_DAMAGE_INTERVAL_SEC) {
          mob._fireTickDmgAccum = Math.max(0, mob._fireTickDmgAccum - BURN_DAMAGE_INTERVAL_SEC);
          var dmg = env.inSoulFire ? 2 : 1;
          if (ent && typeof ent.damageMob === 'function') {
            ent.damageMob(mob, dmg, null, audio, { source: 'fire', fromPlayer: false });
          } else if (typeof mob.hp === 'number') {
            mob.hp = Math.max(0, mob.hp - dmg);
            mob.hurtFlash = 1.0;
            mob.hurtTimer = 0.4;
            playSfx(game, ['playMobHurt', 'playHit']);
            if (mob.hp <= 0) {
              mob.alive = false;
            }
          }
          if (mob.alive === false || (typeof mob.hp === 'number' && mob.hp <= 0)) {
            break;
          }
        }
      } else {
        mob._fireTickDmgAccum = 0;
      }
    }
  }

  function getCookedDrop(rawItemId) {
    if (rawItemId === undefined || rawItemId === null) return rawItemId;
    var I = getItems();
    if (rawItemId === I.RAW_BEEF) return I.COOKED_BEEF;
    if (rawItemId === I.RAW_PORK) return I.COOKED_PORK;
    if (rawItemId === I.RAW_MUTTON) return I.COOKED_MUTTON;
    if (rawItemId === I.RAW_CHICKEN) return I.COOKED_CHICKEN;
    if (rawItemId === I.RAW_RABBIT) return I.COOKED_RABBIT;
    if (rawItemId === I.RAW_COD) return I.COOKED_COD;
    if (rawItemId === I.RAW_SALMON) return I.COOKED_SALMON;
    return rawItemId;
  }

  // =========================================================================
  // First-Person Burning Flame Overlay (`MC.Fire.renderPlayerFireOverlay`)
  // =========================================================================

  var NORMAL_FIRE_PALETTE = ['#c92a00', '#e84a00', '#ff7a00', '#ffbb24', '#fff4a3'];
  var SOUL_FIRE_PALETTE = ['#0b4f78', '#1582b8', '#29c5e8', '#70eeff', '#d4ffff'];

  function renderPlayerFireOverlay(ctx, width, height, player, time) {
    if (!ctx || !player || width <= 0 || height <= 0) return;
    if (player.dead) return;
    var fireTicks = Math.max(player.fireTicks || 0, player.burnTimer || 0);
    if (fireTicks <= 0) return;

    var t = typeof time === 'number' && isFinite(time) ? time : 0;
    var fade = Math.min(1, fireTicks / 0.6);
    var palette = player._inSoulFire ? SOUL_FIRE_PALETTE : NORMAL_FIRE_PALETTE;
    var frame = Math.floor(t * 14);
    var px = Math.max(4, Math.floor(width / 110));
    var cols = Math.ceil(width / px);
    var maxFlameH = Math.floor(height * 0.44);

    ctx.save();

    // Subtle warm bottom-edge glow
    if (typeof ctx.createLinearGradient === 'function') {
      var grad = ctx.createLinearGradient(0, height - maxFlameH * 1.15, 0, height);
      if (player._inSoulFire) {
        grad.addColorStop(0, 'rgba(30, 190, 235, 0)');
        grad.addColorStop(1, 'rgba(40, 220, 255, ' + (0.24 * fade).toFixed(3) + ')');
      } else {
        grad.addColorStop(0, 'rgba(255, 110, 10, 0)');
        grad.addColorStop(1, 'rgba(255, 105, 12, ' + (0.26 * fade).toFixed(3) + ')');
      }
      ctx.fillStyle = grad;
      ctx.fillRect(0, height - maxFlameH * 1.15, width, maxFlameH * 1.15);
    }

    // Two layered pixelated flame sheets along the bottom edge (dipping gently at screen center)
    for (var layer = 0; layer < 2; layer++) {
      var layerAlpha = (layer === 0 ? 0.72 : 0.88) * fade;
      var heightScale = layer === 0 ? 1.0 : 0.72;
      ctx.globalAlpha = layerAlpha;

      for (var c = 0; c < cols; c++) {
        var nx = (c + 0.5) / cols;
        // Authentic Minecraft first-person silhouette: higher on left & right sides, lower at center
        var edgeBoost = 0.62 + 0.52 * Math.pow(Math.abs(nx * 2 - 1), 1.35);
        var hash = Math.sin(c * 12.9898 + frame * 1.7 + layer * 43.13) * 43758.5453;
        var noise = hash - Math.floor(hash);
        var wave = 0.5 + 0.5 * Math.sin(c * 0.42 + t * (9.5 + layer * 3.5) + layer * 2.1);
        var colH = Math.floor(maxFlameH * heightScale * edgeBoost * (0.48 + 0.32 * wave + 0.28 * noise));
        var rows = Math.max(1, Math.floor(colH / px));

        for (var r = 0; r < rows; r++) {
          var frac = r / Math.max(1, rows); // 0 = bottom (hottest), 1 = top tip (coolest)
          var palIdx = Math.min(
            palette.length - 1,
            Math.max(0, Math.floor((1.0 - frac) * palette.length))
          );
          // Occasional dancing ember gap near flame tips
          if (frac > 0.72 && ((c * 7 + r * 13 + frame + layer) & 3) === 0) continue;
          ctx.fillStyle = palette[palIdx];
          ctx.fillRect(c * px, height - (r + 1) * px, px, px);
        }
      }
    }

    ctx.restore();
  }

  // =========================================================================
  // Ambient Particles & Distance-Attenuated Crackle Audio (`MC.Fire.tickAmbience`)
  // =========================================================================

  function tickAmbience(world, game, dt) {
    if (!world) return;
    var safeDt = Math.min(0.5, Math.max(0, typeof dt === 'number' ? dt : 0));
    if (safeDt <= 0) return;

    var st = getState(world);
    if (st.activeFires.size === 0) return;

    var playerPos = getPlayerCoords(game);
    if (!playerPos) return;

    if (st.crackleCooldown > 0) {
      st.crackleCooldown = Math.max(0, st.crackleCooldown - safeDt);
    }

    st.ambienceAccum += safeDt;
    if (st.ambienceAccum < AMBIENCE_INTERVAL_SEC) return;
    st.ambienceAccum = 0;

    var B = getBlocks();
    var r2 = AMBIENCE_RADIUS * AMBIENCE_RADIUS;
    var closestDistSq = CRACKLE_RADIUS * CRACKLE_RADIUS;
    var closestFire = null;
    var nearby = [];

    st.activeFires.forEach(function (entry) {
      var dx = (entry.x + 0.5) - playerPos.x;
      var dy = (entry.y + 0.5) - playerPos.y;
      var dz = (entry.z + 0.5) - playerPos.z;
      var d2 = dx * dx + dy * dy + dz * dz;
      if (d2 <= r2) {
        nearby.push(entry);
        if (d2 < closestDistSq) {
          closestDistSq = d2;
          closestFire = entry;
        }
      }
    });

    if (nearby.length === 0) return;

    // Controlled particle budget: max 4 fire blocks emit smoke/embers per ambience step
    var emitCount = Math.min(4, nearby.length);
    for (var i = 0; i < emitCount; i++) {
      var pick = nearby[Math.floor(rng(game) * nearby.length)];
      var bid = getBlockSafe(world, pick.x, pick.y, pick.z);
      if (!isFireBlockId(bid)) continue;
      var isSoul = (B.SOUL_FIRE !== undefined && bid === B.SOUL_FIRE);
      spawnEmberParticles(world, game, pick.x + 0.25 + rng(game) * 0.5, pick.y + 0.25 + rng(game) * 0.45, pick.z + 0.25 + rng(game) * 0.5, isSoul);
      if (rng(game) < 0.5) {
        spawnSmokeParticles(world, game, pick.x + 0.5, pick.y + 0.75, pick.z + 0.5, 1);
      }
    }

    // Distance-attenuated crackling fire audio (throttled cleanly)
    if (closestFire && st.crackleCooldown <= 0) {
      var dist = Math.sqrt(closestDistSq);
      var volume = Math.max(0.05, 1.0 - dist / CRACKLE_RADIUS);
      st.crackleCooldown = 1.0 + rng(game) * 0.9;
      var played = playSfx(
        game,
        ['playFireCrackle', 'playCampfireCrackle'],
        [closestFire.x + 0.5, closestFire.y + 0.5, closestFire.z + 0.5, volume]
      );
      if (!played) {
        synthCrackleFallback(volume);
      }
    }
  }

  // =========================================================================
  // Public API (`MC.Fire`)
  // =========================================================================

  MC.Fire = {
    MAX_ACTIVE_FIRES: MAX_ACTIVE_FIRES_DEFAULT,
    FIRE_DURATION_SEC: FIRE_DURATION_SEC,
    BURN_DAMAGE_INTERVAL_SEC: BURN_DAMAGE_INTERVAL_SEC,
    FIRE_IMMUNE_MOBS: FIRE_IMMUNE_MOBS,

    // Flammability & classification
    getFlammability: getFlammability,
    getFlammabilityTable: getFlammabilityTable,
    isFlammable: isFlammable,
    isEternalFireBase: isEternalFireBase,
    isFireBlock: isFireBlockId,
    isMobFireImmune: isMobFireImmune,
    hasFireSupport: hasFireSupport,
    hasSkyExposure: hasSkyExposure,

    // Tracker management
    registerFire: registerFire,
    unregisterFire: unregisterFire,
    onBlockChanged: onBlockChanged,
    scanArea: scanArea,
    getActiveFireCount: getActiveFireCount,
    getTrackedFires: getTrackedFires,
    resetWorld: resetWorld,

    // Core simulation
    tickWorld: tickWorld,
    tryLavaSparkAt: tryLavaSparkAt,
    tickAmbience: tickAmbience,

    // Player interaction
    useFlintAndSteel: useFlintAndSteel,
    extinguishAt: extinguishAt,

    // Entity burning & HUD overlay
    tickPlayer: tickPlayer,
    tickMobs: tickMobs,
    getCookedDrop: getCookedDrop,
    renderPlayerFireOverlay: renderPlayerFireOverlay
  };
})(typeof window !== 'undefined' ? window : globalThis);
