(function(MC) {
  'use strict';

  var HALF_W = 0.3;
  var HEIGHT = 1.8;
  var EYE_HEIGHT = 1.62;
  var CROUCH_EYE_HEIGHT = 1.35;
  var EPS = 1e-4;

  var GRAVITY = 28.0;
  var JUMP_VEL = 8.65;
  var WALK_SPEED = 4.317;
  var SPRINT_SPEED = 5.612;
  var SNEAK_SPEED = 1.55;
  var SWIM_SPEED = 2.5;
  var LAVA_SPEED = 1.5;
  var FLY_SPEED = 10.8;
  var FLY_SPRINT_SPEED = 16.0;
  var FLY_VERT_SPEED = 8.5;
  var LADDER_UP_SPEED = 3.5;
  var LADDER_DOWN_SPEED = -2.2;

  var REACH_SURVIVAL = 5.5;
  var REACH_CREATIVE = 7.0;
  var MOB_REACH = 3.8;
  var DOUBLE_TAP_WINDOW = 0.3;

  var STEP_STRIDE = 1.65;
  var LIMB_SWING_FREQ = 0.6662;
  var LIMB_SWING_PER_BLOCK = Math.PI / (STEP_STRIDE * LIMB_SWING_FREQ);
  var SPRINT_FOV_BOOST = 9.0;

  function getBlocks() {
    return MC.BLOCKS || {
      AIR: 0,
      GRASS: 1,
      DIRT: 2,
      COBBLESTONE: 4,
      ICE: 10,
      WATER: 12,
      LAVA: 13,
      OAK_LOG: 17,
      BIRCH_LOG: 18,
      SPRUCE_LOG: 19,
      COAL_ORE: 23,
      DIAMOND_ORE: 26,
      REDSTONE_ORE: 27,
      CRAFTING_TABLE: 28,
      FURNACE: 29,
      FURNACE_LIT: 30,
      CHEST: 31,
      TORCH: 32,
      TNT: 35,
      CACTUS: 36,
      TALL_GRASS: 37,
      POPPY: 38,
      DANDELION: 39,
      SUGAR_CANE: 40,
      LADDER: 41,
      WOOL: 42,
      OBSIDIAN: 43,
      PORTAL: 46,
      OAK_DOOR_CLOSED: 47,
      OAK_DOOR_OPEN: 48,
      OAK_FENCE: 49,
      OAK_SLAB: 50,
      COBBLE_SLAB: 51,
      BED: 52,
      FIRE: 54,
      OAK_STAIRS: 55,
      COBBLE_STAIRS: 56,
      BOOKSHELF: 57,
      LAPIS_ORE: 58,
      EMERALD_ORE: 59,
      END_STONE: 60,
      END_PORTAL_FRAME: 61,
      END_PORTAL: 62,
      ENCHANTING_TABLE: 63,
      FARMLAND: 64,
      WHEAT: 65,
      REDSTONE_WIRE: 66,
      REDSTONE_TORCH: 67,
      LEVER: 68,
      STONE_BUTTON: 69,
      PRESSURE_PLATE: 70,
      REDSTONE_LAMP: 71,
      REDSTONE_LAMP_LIT: 72,
      DRAGON_EGG: 73,
      ANVIL: 74,
      BREWING_STAND: 75,
      NETHER_BRICK: 76,
      NETHER_WART: 77,
      SOUL_SAND: 78,
      STONE_BRICKS: 79,
      IRON_BARS: 80,
      WITHER_SKULL_BLOCK: 81,
      RAIL: 82,
      POWERED_RAIL: 83,
      PISTON: 84,
      STICKY_PISTON: 85,
      PISTON_HEAD: 86,
      REPEATER: 87,
      ENDER_CHEST: 88,
      JUKEBOX: 89,
      NOTE_BLOCK: 90,
      LANTERN: 91,
      CAMPFIRE: 92,
      OAK_TRAPDOOR: 93,
      OAK_SIGN: 94,
      GLASS_PANE: 95,
      CARPET: 96,
      LILY_PAD: 97,
      BAMBOO: 98,
      SOUL_FIRE: 99,
      JUNGLE_LOG: 190,
      ACACIA_LOG: 194,
      CHERRY_LOG: 199,
      CRIMSON_STEM: 203,
      WARPED_STEM: 208,
      GOLD_BLOCK: 227,
      IRON_BLOCK: 228,
      DIAMOND_BLOCK: 229,
      NETHER_BRICK_FENCE: 230,
      HOPPER: 126,
      OBSERVER: 127,
      DISPENSER: 128,
      DROPPER: 129,
      COMPARATOR: 164
    };
  }

  function getItems() {
    return MC.ITEMS || {
      STICK: 105,
      REDSTONE: 104,
      RAW_PORKCHOP: 130,
      COOKED_PORKCHOP: 131,
      RAW_BEEF: 132,
      COOKED_BEEF: 133,
      LEATHER: 134,
      BOW: 136,
      ARROW: 137,
      FLINT_AND_STEEL: 138,
      BUCKET: 139,
      WATER_BUCKET: 140,
      LAVA_BUCKET: 141,
      RAW_CHICKEN: 156,
      COOKED_CHICKEN: 157,
      FEATHER: 158,
      RAW_MUTTON: 159,
      COOKED_MUTTON: 160,
      RAW_RABBIT: 161,
      COOKED_RABBIT: 162,
      ROTTEN_FLESH: 163,
      BONE: 164,
      STRING: 165,
      GUNPOWDER: 166,
      ENDER_PEARL: 167,
      SLIMEBALL: 168,
      BLAZE_ROD: 169,
      BLAZE_POWDER: 170,
      EYE_OF_ENDER: 171,
      GHAST_TEAR: 172,
      MAGMA_CREAM: 173,
      INK_SAC: 174,
      LAPIS_LAZULI: 175,
      EMERALD: 176,
      WHEAT_SEEDS: 177,
      WHEAT_ITEM: 178,
      BREAD: 179,
      CARROT: 180,
      GOLDEN_APPLE: 181,
      GOLD_SWORD: 182,
      WOOD_HOE: 183,
      STONE_HOE: 184,
      IRON_HOE: 185,
      DIAMOND_HOE: 186,
      SHIELD: 187,
      OAK_BOAT: 188,
      NETHER_WART_ITEM: 300,
      WITHER_SKELETON_SKULL: 301,
      MELON_SLICE: 302,
      GLISTERING_MELON: 303,
      SUGAR: 304,
      GOLDEN_CARROT: 305,
      SPIDER_EYE: 306,
      FERMENTED_SPIDER_EYE: 307,
      GLASS_BOTTLE: 308,
      WATER_BOTTLE: 309,
      POTION_AWKWARD: 310,
      POTION_SWIFTNESS: 311,
      POTION_HEALING: 312,
      POTION_STRENGTH: 313,
      POTION_FIRE_RES: 314,
      POTION_NIGHT_VISION: 315,
      POTION_INVISIBILITY: 316,
      POTION_HARMING: 317,
      POTION_REGEN: 318,
      MILK_BUCKET: 319,
      NETHER_STAR: 320,
      MINECART: 321,
      ELYTRA: 322,
      FIREWORK_ROCKET: 323,
      PAPER: 324,
      BOOK: 325,
      ENCHANTED_BOOK: 326,
      FISHING_ROD: 327,
      RAW_COD: 328,
      COOKED_COD: 329,
      RAW_SALMON: 330,
      COOKED_SALMON: 331,
      SADDLE: 332,
      NAME_TAG: 333,
      DYE_RED: 334,
      DYE_YELLOW: 335,
      DYE_BLUE: 336,
      DYE_GREEN: 337,
      DYE_BLACK: 338,
      DYE_WHITE: 339,
      DYE_PURPLE: 340,
      DYE_CYAN: 341,
      DISC_CAT: 342,
      DISC_BLOCKS: 343,
      DISC_CHIRP: 344,
      DISC_MALL: 345,
      DISC_PIGSTEP: 346,
      DISC_MELLOHI: 347
    };
  }

  function isBlockId(id) {
    if (MC.Registry && typeof MC.Registry.isBlock === 'function') {
      return !!MC.Registry.isBlock(id);
    }
    return (id > 0 && id < 100) || (id >= 190 && id <= 254);
  }

  function emitAdvancement(eventName, payload) {
    if (MC.Advancements && typeof MC.Advancements.emit === 'function') {
      try {
        MC.Advancements.emit(eventName, payload);
      } catch (_) {}
    }
  }

  var STATUS_EFFECT_DEFS = {
    speed:           { id: 'speed',           name: 'Speed',           color: '#7cafc6' },
    strength:        { id: 'strength',        name: 'Strength',        color: '#932423' },
    regeneration:    { id: 'regeneration',    name: 'Regeneration',    color: '#cd5cab' },
    fire_resistance: { id: 'fire_resistance', name: 'Fire Resistance', color: '#e49a3a' },
    night_vision:    { id: 'night_vision',    name: 'Night Vision',    color: '#1f1fa1' },
    invisibility:    { id: 'invisibility',    name: 'Invisibility',    color: '#7f8392' },
    absorption:      { id: 'absorption',      name: 'Absorption',      color: '#f2c94c' },
    wither:          { id: 'wither',          name: 'Wither',          color: '#352a27' },
    instant_health:  { id: 'instant_health',  name: 'Instant Health',  color: '#f82423' },
    instant_damage:  { id: 'instant_damage',  name: 'Instant Damage',  color: '#430a09' }
  };

  var POTION_FALLBACK_EFFECTS = {
    311: { potion: 'speed',           duration: 180, amp: 1 },
    312: { potion: 'instant_health',  duration: 0,   amp: 1 },
    313: { potion: 'strength',        duration: 180, amp: 1 },
    314: { potion: 'fire_resistance', duration: 180, amp: 1 },
    315: { potion: 'night_vision',    duration: 180, amp: 1 },
    316: { potion: 'invisibility',    duration: 180, amp: 1 },
    317: { potion: 'instant_damage',  duration: 0,   amp: 1 },
    318: { potion: 'regeneration',    duration: 45,  amp: 1 }
  };

  var MUSIC_DISC_FALLBACK = {
    342: { disc: 'cat',     discTitle: 'OpenVoxel - Cat' },
    343: { disc: 'blocks',  discTitle: 'OpenVoxel - Blocks' },
    344: { disc: 'chirp',   discTitle: 'OpenVoxel - Chirp' },
    345: { disc: 'mall',    discTitle: 'OpenVoxel - Mall' },
    346: { disc: 'pigstep', discTitle: 'OpenVoxel - Pigstep' },
    347: { disc: 'mellohi', discTitle: 'OpenVoxel - Mellohi' }
  };

  var LOG_BLOCK_SET = { 14: true, 17: true, 20: true, 190: true, 194: true, 199: true, 203: true, 208: true };

  function isRawCampfireFood(id) {
    var I = getItems();
    return (
      id === (I.RAW_PORKCHOP || 130) ||
      id === (I.RAW_BEEF || 132) ||
      id === (I.RAW_CHICKEN || 156) ||
      id === (I.RAW_MUTTON || 159) ||
      id === (I.RAW_RABBIT || 161) ||
      id === (I.RAW_COD || 328) ||
      id === (I.RAW_SALMON || 330)
    );
  }

  function isShovelItem(id, info) {
    if (info && (info.toolType === 'shovel' || info.tool === 'shovel')) return true;
    var I = getItems();
    return id === I.WOOD_SHOVEL || id === I.STONE_SHOVEL || id === I.IRON_SHOVEL || id === I.DIAMOND_SHOVEL;
  }

  function isCarpetBlock(id) {
    var B = getBlocks();
    return id === (B.CARPET || 96) || (id >= 231 && id <= 237);
  }

  function getNoteBlockInstrumentFallback(belowId) {
    var B = getBlocks();
    if (belowId === (B.GOLD_BLOCK || 227)) return 'bell';
    if (belowId === (B.IRON_BLOCK || 228)) return 'xylophone';
    if (belowId === (B.WOOL || 42) || (belowId >= 212 && belowId <= 218) || isCarpetBlock(belowId)) return 'guitar';
    if (belowId === (B.SAND || 11) || belowId === (B.RED_SAND || 198) || belowId === (B.GRAVEL || 14) || belowId === (B.SOUL_SAND || 78)) return 'snare';
    if (belowId === (B.GLASS || 20) || belowId === (B.GLASS_PANE || 95) || belowId === (B.GLOWSTONE || 45) || belowId === (B.LANTERN || 91)) return 'hat';
    if (belowId === (B.CLAY || 33) || belowId === (B.BRICKS || 34) || belowId === (B.TERRACOTTA || 197)) return 'flute';
    if (belowId === (B.ICE || 10) || belowId === (B.SNOW || 22)) return 'chime';
    if (
      LOG_BLOCK_SET[belowId] ||
      belowId === (B.OAK_PLANKS || 5) || belowId === (B.BIRCH_PLANKS || 6) || belowId === (B.SPRUCE_PLANKS || 7) ||
      belowId === 191 || belowId === 195 || belowId === 200 || belowId === 204 || belowId === 209 ||
      belowId === (B.OAK_FENCE || 49) || belowId === (B.CRAFTING_TABLE || 28) ||
      belowId === (B.CHEST || 31) || belowId === (B.JUKEBOX || 89) || belowId === (B.NOTE_BLOCK || 90)
    ) {
      return 'bass';
    }
    if (
      belowId === (B.STONE || 3) || belowId === (B.COBBLESTONE || 4) || belowId === (B.STONE_BRICKS || 79) ||
      belowId === (B.OBSIDIAN || 43) || belowId === (B.NETHERRACK || 44) || belowId === (B.NETHER_BRICK || 76) ||
      belowId === (B.BEDROCK || 16) || belowId === (B.BASALT || 211) || belowId === (B.END_STONE || 60) ||
      (belowId >= 23 && belowId <= 27) || belowId === 58 || belowId === 59
    ) {
      return 'basedrum';
    }
    return 'harp';
  }

  function hslToRgb(h, s, l) {
    h = ((h % 1) + 1) % 1;
    var r, g, b;
    if (s === 0) {
      r = g = b = l;
    } else {
      var q = l < 0.5 ? l * (1 + s) : l + s - l * s;
      var p = 2 * l - q;
      var hue2rgb = function(t) {
        if (t < 0) t += 1;
        if (t > 1) t -= 1;
        if (t < 1 / 6) return p + (q - p) * 6 * t;
        if (t < 1 / 2) return q;
        if (t < 2 / 3) return p + (q - p) * (2 / 3 - t) * 6;
        return p;
      };
      r = hue2rgb(h + 1 / 3);
      g = hue2rgb(h);
      b = hue2rgb(h - 1 / 3);
    }
    return [r, g, b];
  }

  function spawnNoteParticle(entities, x, y, z, pitch0to24) {
    if (!entities) return;
    var hue = ((pitch0to24 || 0) / 24) * (300 / 360);
    var rgb = hslToRgb(hue, 0.95, 0.6);
    if (typeof entities.spawnNoteParticle === 'function') {
      entities.spawnNoteParticle(x, y, z, pitch0to24 || 0);
      return;
    }
    if (Array.isArray(entities.particles)) {
      entities.particles.push({
        x: x + (Math.random() - 0.5) * 0.25,
        y: y,
        z: z + (Math.random() - 0.5) * 0.25,
        vx: (Math.random() - 0.5) * 0.4,
        vy: 1.35 + Math.random() * 0.4,
        vz: (Math.random() - 0.5) * 0.4,
        size: 0.2,
        gravity: -0.2,
        age: 0,
        maxAge: 0.95,
        color: [rgb[0], rgb[1], rgb[2], 1.0],
        fullBright: true,
        rotY: 0,
        rotX: 0,
        spin: 0,
        bounce: 0,
        kind: 'note'
      });
    }
  }

  function spawnFireworkSparks(entities, x, y, z, count) {
    if (!entities) return;
    var n = count || 16;
    if (typeof entities.spawnFireworkSparks === 'function') {
      entities.spawnFireworkSparks(x, y, z, n);
      return;
    }
    if (Array.isArray(entities.particles)) {
      var palette = [
        [1.0, 0.3, 0.25, 1.0],
        [1.0, 0.85, 0.2, 1.0],
        [0.35, 0.85, 1.0, 1.0],
        [0.95, 0.4, 0.95, 1.0],
        [0.4, 1.0, 0.45, 1.0],
        [1.0, 1.0, 1.0, 1.0]
      ];
      for (var i = 0; i < n; i++) {
        var col = palette[i % palette.length];
        entities.particles.push({
          x: x + (Math.random() - 0.5) * 0.4,
          y: y + (Math.random() - 0.5) * 0.4,
          z: z + (Math.random() - 0.5) * 0.4,
          vx: (Math.random() - 0.5) * 5.5,
          vy: (Math.random() - 0.5) * 4.5 + 1.0,
          vz: (Math.random() - 0.5) * 5.5,
          size: 0.1 + Math.random() * 0.1,
          gravity: 4.0,
          age: 0,
          maxAge: 0.45 + Math.random() * 0.45,
          color: col,
          fullBright: true,
          rotY: Math.random() * 6.28,
          rotX: Math.random() * 6.28,
          spin: (Math.random() - 0.5) * 8,
          bounce: 0,
          kind: 'firework'
        });
      }
    }
  }

  function spawnBoneMealParticles(entities, bx, by, bz) {
    if (!entities || !Array.isArray(entities.particles)) return;
    for (var i = 0; i < 10; i++) {
      entities.particles.push({
        x: bx + Math.random(),
        y: by + 0.3 + Math.random() * 0.8,
        z: bz + Math.random(),
        vx: (Math.random() - 0.5) * 1.4,
        vy: 0.9 + Math.random() * 1.4,
        vz: (Math.random() - 0.5) * 1.4,
        size: 0.11,
        gravity: 1.5,
        age: 0,
        maxAge: 0.65,
        color: [0.35, 0.95, 0.3, 1.0],
        fullBright: true,
        rotY: Math.random() * 6.28,
        rotX: 0,
        spin: 2,
        bounce: 0,
        kind: 'bonemeal'
      });
    }
  }

  function getEnchantLevel(slot, enchantId) {
    if (!slot || !slot.enchants || typeof slot.enchants !== 'object') return 0;
    var lvl = slot.enchants[enchantId];
    return (typeof lvl === 'number' && lvl > 0) ? lvl : 0;
  }

  function shouldConsumeDurability(slot) {
    var unb = getEnchantLevel(slot, 'unbreaking');
    if (unb <= 0) return true;
    return Math.random() < (1 / (unb + 1));
  }

  function setBlockWithMeta(world, bx, by, bz, id, meta) {
    var m = (typeof meta === 'number') ? (meta & 255) : 0;
    if (m !== 0) {
      world.setBlock(bx, by, bz, id, m, { recordMod: true });
      if (typeof world.setMeta === 'function' && (!world.getMeta || world.getMeta(bx, by, bz) !== m)) {
        world.setMeta(bx, by, bz, m);
      }
    } else {
      world.setBlock(bx, by, bz, id, { recordMod: true, meta: 0 });
      if (typeof world.setMeta === 'function' && world.getMeta && world.getMeta(bx, by, bz) !== 0) {
        world.setMeta(bx, by, bz, 0);
      }
    }
    var dim = (world && world.dimension) ? world.dimension : 'overworld';
    if (MC.Multiplayer && typeof MC.Multiplayer.sendBlockEdit === 'function') {
      try {
        MC.Multiplayer.sendBlockEdit(dim, bx, by, bz, id, m);
      } catch (_) {}
    }
    if (MC.Realms && typeof MC.Realms.queueBlockEdit === 'function') {
      try {
        var rSess = typeof MC.Realms.getActiveSession === 'function' ? MC.Realms.getActiveSession() : null;
        if (rSess && rSess.active) {
          MC.Realms.queueBlockEdit(dim, bx, by, bz, id, m);
        }
      } catch (_) {}
    }
    if (MC.WorldMap && typeof MC.WorldMap.markChunkDirty === 'function') {
      try {
        MC.WorldMap.markChunkDirty(Math.floor(bx) >> 4, Math.floor(bz) >> 4);
      } catch (_) {}
    }
    if (MC.Snapshots && typeof MC.Snapshots.markDirty === 'function') {
      try {
        MC.Snapshots.markDirty();
      } catch (_) {}
    }
  }

  function getBlockMetaSafe(world, bx, by, bz) {
    if (world && typeof world.getMeta === 'function') {
      return world.getMeta(bx, by, bz) || 0;
    }
    return 0;
  }

  function notifyRedstone(world, bx, by, bz) {
    if (world && typeof world.updateRedstone === 'function') {
      world.updateRedstone(bx, by, bz);
    }
  }

  function isRedstoneBlock(id) {
    var B = getBlocks();
    return (
      id === B.REDSTONE_WIRE ||
      id === B.REDSTONE_TORCH ||
      id === B.LEVER ||
      id === B.STONE_BUTTON ||
      id === B.PRESSURE_PLATE ||
      id === B.REDSTONE_LAMP ||
      id === B.REDSTONE_LAMP_LIT ||
      id === B.PISTON ||
      id === B.STICKY_PISTON ||
      id === B.REPEATER ||
      id === B.POWERED_RAIL ||
      id === B.NOTE_BLOCK ||
      id === B.OAK_TRAPDOOR
    );
  }

  function isHoeItem(id, info) {
    var I = getItems();
    if (id === I.WOOD_HOE || id === I.STONE_HOE || id === I.IRON_HOE || id === I.DIAMOND_HOE) return true;
    var tt = info ? (info.toolType || info.tool) : null;
    return tt === 'hoe';
  }

  function isMeatItem(id) {
    var I = getItems();
    return (
      id === I.RAW_PORKCHOP || id === I.COOKED_PORKCHOP ||
      id === I.RAW_BEEF || id === I.COOKED_BEEF ||
      id === I.RAW_CHICKEN || id === I.COOKED_CHICKEN ||
      id === I.RAW_MUTTON || id === I.COOKED_MUTTON ||
      id === I.RAW_RABBIT || id === I.COOKED_RABBIT ||
      id === I.ROTTEN_FLESH
    );
  }

  function getBreedingFoodForMob(mobType) {
    var I = getItems();
    if (mobType === 'cow' || mobType === 'sheep') return I.WHEAT_ITEM;
    if (mobType === 'pig' || mobType === 'rabbit') return I.CARROT;
    if (mobType === 'chicken') return I.WHEAT_SEEDS;
    return 0;
  }

  function getFacingFromYaw(yaw) {
    var fx = Math.sin(yaw);
    var fz = -Math.cos(yaw);
    if (Math.abs(fz) >= Math.abs(fx)) {
      return fz >= 0 ? 0 : 1; // 0 = South (+Z), 1 = North (-Z)
    }
    return fx < 0 ? 2 : 3; // 2 = West (-X), 3 = East (+X)
  }

  function oppositeFacing(facing) {
    return (facing & 3) ^ 1;
  }

  function getWallMountMeta(world, px, py, pz, hit, allowCeiling) {
    if (hit) {
      if (hit.ny > 0) return 0; // floor
      if (hit.ny < 0) return allowCeiling ? 5 : 0;
      if (hit.nz > 0) return 1; // wall at -Z
      if (hit.nz < 0) return 2; // wall at +Z
      if (hit.nx > 0) return 3; // wall at -X
      if (hit.nx < 0) return 4; // wall at +X
    }
    if (world.isSolid(px, py - 1, pz)) return 0;
    if (world.isSolid(px, py, pz - 1)) return 1;
    if (world.isSolid(px, py, pz + 1)) return 2;
    if (world.isSolid(px - 1, py, pz)) return 3;
    if (world.isSolid(px + 1, py, pz)) return 4;
    return 0;
  }

  function xpForNextLevel(lvl) {
    var l = Math.max(0, Math.floor(lvl || 0));
    if (l <= 15) return 2 * l + 7;
    if (l <= 30) return 5 * l - 38;
    return 9 * l - 158;
  }

  function getBlockHeightById(id, meta) {
    var B = getBlocks();
    if (id === B.OAK_SLAB || id === B.COBBLE_SLAB) return 0.5;
    if (id === B.OAK_STAIRS || id === B.COBBLE_STAIRS) return (meta && (meta & 4)) ? 1.0 : 0.5;
    if (id === B.BED) return 0.5625;
    if (id === B.ENCHANTING_TABLE) return 0.75;
    if (id === B.END_PORTAL_FRAME) return 0.8125;
    if (id === B.FARMLAND) return 0.9375;
    if (id === B.OAK_FENCE || id === B.NETHER_BRICK_FENCE) return 1.5;
    if (id === B.OAK_TRAPDOOR) {
      if (meta && (meta & 4)) return 0; // open trapdoor is passable
      return (meta && (meta & 8)) ? 1.0 : 0.1875;
    }
    if (id === B.CAMPFIRE) return 0.4375;
    if (id === B.LILY_PAD) return 0.0625;
    if (id === B.ENDER_CHEST) return 0.875;
    if (MC.Registry) {
      if (typeof MC.Registry.isSlab === 'function' && MC.Registry.isSlab(id)) return 0.5;
      if (typeof MC.Registry.isBed === 'function' && MC.Registry.isBed(id)) return 0.5625;
      if (typeof MC.Registry.isFence === 'function' && MC.Registry.isFence(id)) return 1.5;
    }
    return 1.0;
  }

  function getBlockCollisionHeight(world, bx, by, bz) {
    if (!world.isSolid(bx, by, bz)) return 0;
    var id = world.getBlock(bx, by, bz);
    var meta = getBlockMetaSafe(world, bx, by, bz);
    return getBlockHeightById(id, meta);
  }

  function expBlend(lambda, dt) {
    if (MC.PerfHighFPS && typeof MC.PerfHighFPS.expDampFactor === 'function') {
      return MC.PerfHighFPS.expDampFactor(lambda, dt);
    }
    if (!(dt > 0) || !(lambda > 0)) return 0;
    var f = 1.0 - Math.exp(-lambda * dt);
    return f < 0 ? 0 : (f > 1 ? 1 : f);
  }

  function wrapAngle(a) {
    var twoPi = Math.PI * 2;
    return (((a + Math.PI) % twoPi) + twoPi) % twoPi - Math.PI;
  }

  function isInteractiveBlock(blockId) {
    var B = getBlocks();
    return (
      blockId === B.CRAFTING_TABLE ||
      blockId === B.FURNACE ||
      blockId === B.FURNACE_LIT ||
      blockId === B.CHEST ||
      blockId === B.OAK_DOOR_CLOSED ||
      blockId === B.OAK_DOOR_OPEN ||
      blockId === B.BED ||
      blockId === B.ENCHANTING_TABLE ||
      blockId === B.LEVER ||
      blockId === B.STONE_BUTTON ||
      blockId === B.ANVIL ||
      blockId === B.BREWING_STAND ||
      blockId === B.ENDER_CHEST ||
      blockId === B.OAK_SIGN ||
      blockId === B.OAK_TRAPDOOR ||
      blockId === B.REPEATER ||
      blockId === B.COMPARATOR ||
      blockId === B.CAMPFIRE ||
      blockId === B.JUKEBOX ||
      blockId === B.NOTE_BLOCK
    );
  }

  function getBlockInfo(id) {
    if (MC.Registry && typeof MC.Registry.getBlockInfo === 'function') {
      return MC.Registry.getBlockInfo(id) || null;
    }
    return null;
  }

  function getItemInfo(id) {
    if (!id) return null;
    if (MC.Registry && typeof MC.Registry.getItemInfo === 'function') {
      return MC.Registry.getItemInfo(id) || null;
    }
    return null;
  }

  function isFluidBlock(id) {
    var B = getBlocks();
    if (id === B.WATER || id === B.LAVA) return true;
    var info = getBlockInfo(id);
    return !!(info && info.fluid);
  }

  function getBreakTime(blockId, heldSlotOrId) {
    var heldSlot = (heldSlotOrId && typeof heldSlotOrId === 'object') ? heldSlotOrId : null;
    var heldId = heldSlot ? (heldSlot.id || 0) : (heldSlotOrId || 0);
    var breakTime;
    if (MC.Registry && typeof MC.Registry.getBreakTime === 'function') {
      breakTime = MC.Registry.getBreakTime(blockId, heldId);
    } else {
      var bInfo = getBlockInfo(blockId);
      if (!bInfo) return 0.5;
      if (bInfo.hardness === undefined || bInfo.hardness === null) return 0.5;
      if (bInfo.hardness < 0 || !isFinite(bInfo.hardness)) return Infinity;
      if (bInfo.hardness === 0) return 0;

      var hInfo = getItemInfo(heldId);
      var speed = 1.0;
      var canHarvest = !(bInfo.minTier > 0);
      var hTool = hInfo ? (hInfo.toolType || hInfo.tool) : null;
      var hTier = hInfo ? (hInfo.toolTier !== undefined ? hInfo.toolTier : (hInfo.tier || 0)) : 0;

      if (hInfo && bInfo.tool && hTool === bInfo.tool) {
        speed = hInfo.mineSpeed || 2.0;
        if (hTier >= (bInfo.minTier || 0)) {
          canHarvest = true;
        }
      }

      var mult = canHarvest ? 1.5 : 5.0;
      breakTime = (bInfo.hardness * mult) / speed;
    }

    // Efficiency enchantment modifier
    var effLvl = getEnchantLevel(heldSlot, 'efficiency');
    if (effLvl > 0 && breakTime > 0 && isFinite(breakTime)) {
      var bInfoE = getBlockInfo(blockId);
      var hInfoE = getItemInfo(heldId);
      var toolTypeE = hInfoE ? (hInfoE.toolType || hInfoE.tool) : null;
      if (toolTypeE && (!bInfoE || !bInfoE.tool || bInfoE.tool === toolTypeE)) {
        var baseSpd = (hInfoE && hInfoE.mineSpeed) ? hInfoE.mineSpeed : 2.0;
        breakTime = breakTime * (baseSpd / (baseSpd + effLvl * effLvl + 1));
      }
    }

    return breakTime;
  }

  function canHarvestBlock(blockId, heldId) {
    var bInfo = getBlockInfo(blockId);
    if (!bInfo) return true;
    if (!bInfo.minTier || bInfo.minTier <= 0) return true;
    var hInfo = getItemInfo(heldId);
    if (!hInfo) return false;
    var hTool = hInfo.toolType || hInfo.tool;
    var hTier = hInfo.toolTier !== undefined ? hInfo.toolTier : (hInfo.tier || 0);
    if (bInfo.tool && hTool !== bInfo.tool) return false;
    return hTier >= bInfo.minTier;
  }

  function playSound(audio, methodNames, fallbackName, arg) {
    if (!audio) return;
    if (Array.isArray(methodNames)) {
      for (var i = 0; i < methodNames.length; i++) {
        if (typeof audio[methodNames[i]] === 'function') {
          audio[methodNames[i]](arg);
          return;
        }
      }
    }
    if (typeof audio.play === 'function') {
      audio.play(fallbackName, arg);
    }
  }

  function spawnBlockParticles(entities, bx, by, bz, blockId, count) {
    if (!entities) return;
    if (typeof entities.spawnBlockParticles === 'function') {
      entities.spawnBlockParticles(bx + 0.5, by + 0.5, bz + 0.5, blockId, count);
    } else if (typeof entities.spawnBreakParticles === 'function') {
      entities.spawnBreakParticles(bx + 0.5, by + 0.5, bz + 0.5, blockId, count);
    } else if (typeof entities.spawnParticles === 'function') {
      entities.spawnParticles(bx + 0.5, by + 0.5, bz + 0.5, blockId, count);
    }
  }

  function spawnEffectParticles(entities, x, y, z, kind, count, extra) {
    if (!entities) return;
    if (kind === 'crit' && typeof entities.spawnCritParticles === 'function') {
      entities.spawnCritParticles(x, y, z, count);
      return;
    }
    if (kind === 'heart' && typeof entities.spawnHeartParticles === 'function') {
      entities.spawnHeartParticles(x, y, z, count);
      return;
    }
    if (kind === 'crumb' && typeof entities.spawnEatParticles === 'function') {
      entities.spawnEatParticles(x, y, z, extra, count);
      return;
    }
    if (typeof entities.spawnParticles === 'function') {
      entities.spawnParticles(x, y, z, kind === 'crumb' && extra ? extra : kind, count);
    } else if (Array.isArray(entities.particles)) {
      var n = count || 6;
      var col = kind === 'crit' ? [1.0, 0.92, 0.35] : (kind === 'heart' ? [0.95, 0.2, 0.25] : [0.76, 0.56, 0.32]);
      for (var i = 0; i < n; i++) {
        entities.particles.push({
          x: x + (Math.random() - 0.5) * 0.4,
          y: y + (Math.random() - 0.5) * 0.4,
          z: z + (Math.random() - 0.5) * 0.4,
          vx: (Math.random() - 0.5) * 3.0,
          vy: 1.5 + Math.random() * 2.5,
          vz: (Math.random() - 0.5) * 3.0,
          life: 0.45 + Math.random() * 0.35,
          maxLife: 0.8,
          size: kind === 'crit' ? 0.14 : 0.1,
          color: col,
          kind: kind
        });
      }
    }
  }

  // =========================================================================
  // Static Amanatides & Woo 3D DDA Voxel Raycast
  // =========================================================================
  function raycastVoxel(world, ox, oy, oz, dx, dy, dz, maxDist, includeFluids) {
    if (!world || maxDist <= 0) return null;
    var hitFluids = (includeFluids && typeof includeFluids === 'object')
      ? !!includeFluids.includeFluids
      : !!includeFluids;
    var hitFluidSourcesOnly = !!(includeFluids && typeof includeFluids === 'object' && includeFluids.fluidSourcesOnly);
    var len = Math.sqrt(dx * dx + dy * dy + dz * dz);
    if (len < 1e-9) return null;
    dx /= len;
    dy /= len;
    dz /= len;

    var bx = Math.floor(ox);
    var by = Math.floor(oy);
    var bz = Math.floor(oz);

    var stepX = dx > 0 ? 1 : (dx < 0 ? -1 : 0);
    var stepY = dy > 0 ? 1 : (dy < 0 ? -1 : 0);
    var stepZ = dz > 0 ? 1 : (dz < 0 ? -1 : 0);

    var tDeltaX = dx !== 0 ? Math.abs(1.0 / dx) : Infinity;
    var tDeltaY = dy !== 0 ? Math.abs(1.0 / dy) : Infinity;
    var tDeltaZ = dz !== 0 ? Math.abs(1.0 / dz) : Infinity;

    var tMaxX = dx > 0 ? (bx + 1 - ox) * tDeltaX : (dx < 0 ? (ox - bx) * tDeltaX : Infinity);
    var tMaxY = dy > 0 ? (by + 1 - oy) * tDeltaY : (dy < 0 ? (oy - by) * tDeltaY : Infinity);
    var tMaxZ = dz > 0 ? (bz + 1 - oz) * tDeltaZ : (dz < 0 ? (oz - bz) * tDeltaZ : Infinity);

    var nx = 0, ny = 0, nz = 0;
    var t = 0;
    var maxSteps = Math.ceil(maxDist * 3) + 8;

    for (var step = 0; step < maxSteps && t <= maxDist; step++) {
      var id = world.getBlock(bx, by, bz);
      var fluidHitOk = !isFluidBlock(id) || (
        hitFluids && (
          !hitFluidSourcesOnly ||
          (MC.Fluids && typeof MC.Fluids.canScoopFluid === 'function'
            ? MC.Fluids.canScoopFluid(world, bx, by, bz)
            : (typeof world.getMeta === 'function' ? ((world.getMeta(bx, by, bz) & 15) === 0) : true))
        )
      );
      if (id > 0 && fluidHitOk) {
        return {
          x: bx,
          y: by,
          z: bz,
          nx: nx,
          ny: ny,
          nz: nz,
          placeX: bx + nx,
          placeY: by + ny,
          placeZ: bz + nz,
          blockId: id,
          dist: t
        };
      }

      if (tMaxX < tMaxY && tMaxX < tMaxZ) {
        t = tMaxX;
        bx += stepX;
        tMaxX += tDeltaX;
        nx = -stepX;
        ny = 0;
        nz = 0;
      } else if (tMaxY < tMaxZ) {
        t = tMaxY;
        by += stepY;
        tMaxY += tDeltaY;
        nx = 0;
        ny = -stepY;
        nz = 0;
      } else {
        t = tMaxZ;
        bz += stepZ;
        tMaxZ += tDeltaZ;
        nx = 0;
        ny = 0;
        nz = -stepZ;
      }
    }

    return null;
  }

  // =========================================================================
  // MC.Player
  // =========================================================================
  function Player(opts) {
    opts = opts || {};

    this.x = opts.x !== undefined ? opts.x : 0.5;
    this.y = opts.y !== undefined ? opts.y : 64.0;
    this.z = opts.z !== undefined ? opts.z : 0.5;
    this.vx = 0;
    this.vy = 0;
    this.vz = 0;
    this.yaw = opts.yaw || 0;
    this.bodyYaw = this.yaw;
    this.pitch = opts.pitch || 0;
    this.viewBobbing = opts.viewBobbing !== undefined ? !!opts.viewBobbing : true;

    this.onGround = false;
    this.inWater = false;
    this.inLava = false;
    this.headInWater = false;
    this.headInLava = false;
    this.onLadder = false;
    this.sprinting = false;
    this.sneaking = false;
    this.flying = false;

    this.maxHealth = 20;
    this.health = 20;
    this.maxHunger = 20;
    this.hunger = 20;
    this.saturation = 5.0;
    this.maxAir = 20;
    this.air = 20;
    this.dead = false;
    this.hurtFlash = 0;
    this.damageTilt = 0;
    this._damageTiltSign = 1;
    this.gameMode = opts.gameMode === 'creative' ? 'creative' : 'survival';

    // XP & leveling
    this.xpLevel = 0;
    this.xpProgress = 0;
    this.xpTotal = 0;

    // Bow & ranged combat
    this.bowDrawing = false;
    this.bowCharge = 0;
    this._bowHeldManual = false;

    // OpenVoxel v3 camera, skin, combat, eating & boat state
    this.cameraMode = (typeof opts.cameraMode === 'number') ? (opts.cameraMode % 3) : 0;
    this.playerSkin = (typeof opts.playerSkin === 'string' && opts.playerSkin) ? opts.playerSkin : 'steve';
    this.absorptionHp = 0;
    this.isBlocking = false;
    this._shieldHeldManual = false;
    this.ridingBoat = null;
    this._boatPaddleSoundTimer = 0;
    this.ridingMinecart = null;
    this._minecartDist = 0;
    this._minecartAdvEmitted = false;
    this._minecartSoundTimer = 0;
    this.eatingTimer = 0;
    this.isEating = false;
    this.isDrinking = false;
    this.eatingItemId = 0;
    this._eatHeldManual = false;
    this._eatCrunchTimer = 0;
    this.equipBob = 0;
    this._lastSelectedSlot = 0;
    this._pressedButtons = [];
    this._activePlate = null;

    // Wave 2: Active Status Effects, Elytra gliding, Fishing Bobber
    this.effects = {};
    this._effectTickTimers = { regeneration: 0, wither: 0 };
    this._advScanTimer = 0;
    this._seenAdvItems = Object.create(null);
    this.gliding = false;
    this._elytraWindTimer = 0;
    this._elytraDurTimer = 0;
    this._fireworkBoostTimer = 0;
    this._fireworkTrailTimer = 0;
    this.fishingBobber = null;

    // v4 Deep Dark Darkness, Emotes & Cosmetics
    this.darknessTarget = 0;
    this.darknessStrength = 0;
    this.darknessTimer = 0;
    this.activeEmote = null;
    this.emote = null;
    var initCos = (opts.cosmetics && typeof opts.cosmetics === 'object') ? opts.cosmetics : {};
    this.cosmetics = {
      cape: initCos.cape || null,
      hat: initCos.hat || null,
      trail: initCos.trail || null,
      skin: initCos.skin || null
    };

    // Portal, fire & sleep state
    this.inFire = false;
    this.fireTimer = 0;
    this.burnTimer = 0;
    this.lastDamageSource = null;
    this.inPortal = false;
    this.inEndPortal = false;
    this.portalTimer = 0;
    this.portalCooldown = 0;
    this.portalAlpha = 0;
    this.sleepFade = 0;
    this.onDimensionTravel = null;

    this.currentEyeHeight = EYE_HEIGHT;
    this.eyeHeight = EYE_HEIGHT;
    this.spawnPos = { x: this.x, y: this.y, z: this.z };
    this.spawnPoint = null;

    this.inventory = opts.inventory || (MC.Inventory ? new MC.Inventory() : null);
    if (this.inventory) {
      this._lastSelectedSlot = this.inventory.selectedSlot || 0;
    }
    this.combatPolish = (MC.CombatPolish && typeof MC.CombatPolish.createController === 'function')
      ? MC.CombatPolish.createController({
          initialSlot: this._lastSelectedSlot || 0,
          initialItem: this.inventory ? this.inventory.getSelected() : null
        })
      : null;

    // Targeting & mining
    this.targetHit = null;
    this.targetBlock = null;
    this.miningBlock = null;
    this.miningProgress = 0;
    this.crackStage = -1;
    this.miningSoundTimer = 0;
    this.mineCooldown = 0;
    this.attackCooldown = 0;
    this.placeCooldown = 0;

    // Survival timers & movement tracking
    this.fallDistance = 0;
    this.invulnTimer = 0;
    this.regenTimer = 0;
    this._regenEffectTick = 0;
    this._naturalRegenTimer = 0;
    this.starveTimer = 0;
    this.drownTimer = 0;
    this.lavaTimer = 0;
    this.exhaustion = 0;
    this.stepDist = 0;
    this.stepCount = 0;

    // Double-tap Space tracking (using deterministic elapsedTime)
    this.elapsedTime = 0;
    this.lastSpaceTime = -10;
    this.spaceWasDown = false;
    this._prevAttackDown = false;
    this._prevUseDown = false;

    // Locomotion kinematics & tactile first-person walking feel
    this.walkDist = 0;
    this.limbSwing = 0;
    this.limbSwingAmount = 0;
    this.airBlend = 0;
    this.walkPhase = 0;
    this.bobPhase = 0;
    this.walkAmp = 0;
    this.bobX = 0;
    this.bobY = 0;
    this.bobRoll = 0;
    this.handBobX = 0;
    this.handBobY = 0;
    this.landDip = 0;
    this.landDipVel = 0;
    this.lastLandImpact = 0;
    this.sprintFovOffset = 0;
    this.swingProgress = 0;
    this.swinging = false;
  }

  // Synced property aliases for v3 cross-module contract compatibility
  Object.defineProperty(Player.prototype, 'absorption', {
    get: function() { return this.absorptionHp; },
    set: function(v) { this.absorptionHp = Math.max(0, Number(v) || 0); },
    enumerable: true,
    configurable: true
  });

  Object.defineProperty(Player.prototype, 'eatTimer', {
    get: function() { return this.eatingTimer; },
    set: function(v) { this.eatingTimer = Math.max(0, Number(v) || 0); },
    enumerable: true,
    configurable: true
  });

  Object.defineProperty(Player.prototype, 'attackAnim', {
    get: function() { return this.swingProgress; },
    set: function(v) { this.swingProgress = Math.max(0, Math.min(1, Number(v) || 0)); },
    enumerable: true,
    configurable: true
  });

  Player.HALF_W = HALF_W;
  Player.HEIGHT = HEIGHT;
  Player.EYE_HEIGHT = EYE_HEIGHT;
  Player.CROUCH_EYE_HEIGHT = CROUCH_EYE_HEIGHT;
  Player.STEP_STRIDE = STEP_STRIDE;
  Player.LIMB_SWING_FREQ = LIMB_SWING_FREQ;
  Player.LIMB_SWING_PER_BLOCK = LIMB_SWING_PER_BLOCK;
  Player.SPRINT_FOV_BOOST = SPRINT_FOV_BOOST;
  Player.raycastVoxel = raycastVoxel;
  Player.xpForNextLevel = xpForNextLevel;

  Player.prototype.cycleCameraMode = function() {
    this.cameraMode = ((this.cameraMode || 0) + 1) % 3;
    return this.cameraMode;
  };

  Player.prototype.getEyePosition = function() {
    return [this.x, this.y + this.currentEyeHeight, this.z];
  };

  // Exact camera convention from architecture.md
  Player.prototype.getForward = function() {
    var cp = Math.cos(this.pitch);
    return [
      Math.sin(this.yaw) * cp,
      Math.sin(this.pitch),
      -Math.cos(this.yaw) * cp
    ];
  };

  Player.prototype.getRight = function() {
    return [Math.cos(this.yaw), 0, Math.sin(this.yaw)];
  };

  Player.prototype.getReach = function() {
    return this.gameMode === 'creative' ? REACH_CREATIVE : REACH_SURVIVAL;
  };

  Player.prototype.getUnderwaterState = function() {
    if (this.headInLava) return 2;
    if (this.headInWater) return 1;
    return 0;
  };

  Player.prototype.setGameMode = function(mode) {
    this.gameMode = (mode === 'creative') ? 'creative' : 'survival';
    if (this.gameMode === 'survival') {
      this.flying = false;
    } else {
      this.dead = false;
      this.health = this.maxHealth;
      this.hunger = this.maxHunger;
      this.air = this.maxAir;
      this.fallDistance = 0;
    }
  };

  Player.prototype.look = function(dYaw, dPitch) {
    this.yaw += dYaw;
    var limit = Math.PI * 0.5 - 0.005;
    this.pitch += dPitch;
    if (this.pitch > limit) this.pitch = limit;
    if (this.pitch < -limit) this.pitch = -limit;
  };

  Player.prototype.startSwing = function() {
    this.swinging = true;
    this.swingProgress = 0;
  };

  Player.prototype.getOffhandItemState = function(world) {
    var off = (this.inventory && typeof this.inventory.getOffhand === 'function')
      ? this.inventory.getOffhand()
      : (this.inventory ? this.inventory.offhand : null);
    if (!off || !off.id) return null;
    var eye = this.getEyePosition();
    var light = 240;
    if (world && typeof world.getPackedLight === 'function') {
      light = world.getPackedLight(Math.floor(eye[0]), Math.floor(eye[1]), Math.floor(eye[2]));
    }
    var hasEnchants = !!(off.enchants && Object.keys(off.enchants).length > 0);
    var I = getItems();
    var isOffShield = off.id === I.SHIELD;
    return {
      id: off.id,
      enchants: hasEnchants ? off.enchants : null,
      enchanted: hasEnchants,
      durability: off.durability,
      maxDurability: off.maxDurability,
      bobX: this.bobX,
      bobY: this.bobY,
      handBobX: this.handBobX * 0.85,
      handBobY: this.handBobY * 0.85,
      landDip: this.landDip,
      light: light,
      isBlocking: !!(this.isBlocking && isOffShield && this.blockingHand !== 'main'),
      blocking: !!(this.isBlocking && isOffShield && this.blockingHand !== 'main')
    };
  };

  Player.prototype.getHeldItemState = function(world) {
    var sel = this.inventory ? this.inventory.getSelected() : null;
    var eye = this.getEyePosition();
    var light = 240;
    if (world && typeof world.getPackedLight === 'function') {
      light = world.getPackedLight(Math.floor(eye[0]), Math.floor(eye[1]), Math.floor(eye[2]));
    }
    var hasEnchants = !!(sel && sel.enchants && Object.keys(sel.enchants).length > 0);
    var offState = this.getOffhandItemState(world);
    return {
      id: (sel && sel.id) ? sel.id : 0,
      enchants: hasEnchants ? sel.enchants : null,
      enchanted: hasEnchants,
      swingProgress: this.swingProgress,
      attackAnim: this.swingProgress,
      equipBob: this.equipBob,
      bobX: this.bobX,
      bobY: this.bobY,
      handBobX: this.handBobX,
      handBobY: this.handBobY,
      landDip: this.landDip,
      light: light,
      bowCharge: this.bowCharge,
      bowDrawing: this.bowDrawing,
      isBlocking: this.isBlocking,
      blocking: !!(this.isBlocking && this.blockingHand === 'main'),
      blockingHand: this.isBlocking ? (this.blockingHand || 'main') : null,
      offhand: offState,
      eating: this.eatingTimer > 0,
      drinking: !!this.isDrinking,
      eatingTimer: this.eatingTimer,
      eatTimer: this.eatingTimer,
      gliding: !!this.gliding
    };
  };

  Player.prototype.getRenderState = function(world) {
    return {
      camPos: this.getEyePosition(),
      yaw: this.yaw,
      pitch: this.pitch,
      cameraMode: this.cameraMode,
      playerSkin: this.playerSkin,
      underwater: this.getUnderwaterState(),
      targetBlock: this.targetBlock,
      crackStage: this.crackStage,
      heldItem: this.getHeldItemState(world),
      bowCharge: this.bowCharge,
      isBlocking: this.isBlocking,
      eatingTimer: this.eatingTimer,
      eatTimer: this.eatingTimer,
      isDrinking: !!this.isDrinking,
      equipBob: this.equipBob,
      attackAnim: this.swingProgress,
      absorptionHp: this.absorptionHp,
      absorption: this.absorptionHp,
      ridingBoat: this.ridingBoat,
      ridingMinecart: this.ridingMinecart,
      gliding: !!this.gliding,
      elytra: this.hasElytraEquipped(),
      fishingBobber: this.fishingBobber,
      effects: this.effects,
      nightVision: this.hasEffect('night_vision'),
      invisible: this.hasEffect('invisibility'),
      damageTilt: this.damageTilt,
      portalAlpha: this.portalAlpha,
      sleepFade: this.sleepFade,
      sprinting: this.sprinting,
      bodyYaw: this.bodyYaw,
      walkDist: this.walkDist,
      limbSwing: this.limbSwing,
      limbSwingAmount: this.limbSwingAmount,
      airBlend: this.airBlend,
      bobPhase: this.bobPhase,
      bobX: this.bobX,
      bobY: this.bobY,
      bobRoll: this.bobRoll,
      landDip: this.landDip,
      sprintFovOffset: this.sprintFovOffset
    };
  };

  Player.prototype.raycastBlock = function(world, maxDist, includeFluids) {
    var eye = this.getEyePosition();
    var fwd = this.getForward();
    var reach = maxDist !== undefined ? maxDist : this.getReach();
    return raycastVoxel(world, eye[0], eye[1], eye[2], fwd[0], fwd[1], fwd[2], reach, includeFluids);
  };

  // =========================================================================
  // AABB Collision & Support Helpers (Slab/Bed step-up & 1.5-block Fence)
  // =========================================================================
  Player.prototype.collidesAt = function(world, px, py, pz) {
    var x0 = Math.floor(px - HALF_W + EPS);
    var x1 = Math.floor(px + HALF_W - EPS);
    var y0 = Math.floor(py - 0.55 + EPS);
    var y1 = Math.floor(py + HEIGHT - EPS);
    var z0 = Math.floor(pz - HALF_W + EPS);
    var z1 = Math.floor(pz + HALF_W - EPS);

    for (var bx = x0; bx <= x1; bx++) {
      for (var by = y0; by <= y1; by++) {
        for (var bz = z0; bz <= z1; bz++) {
          var h = getBlockCollisionHeight(world, bx, by, bz);
          if (h > 0 && by < py + HEIGHT - EPS && (by + h) > py + EPS) {
            return true;
          }
        }
      }
    }
    return false;
  };

  Player.prototype.hasGroundSupport = function(world, px, py, pz) {
    var x0 = Math.floor(px - HALF_W + EPS);
    var x1 = Math.floor(px + HALF_W - EPS);
    var z0 = Math.floor(pz - HALF_W + EPS);
    var z1 = Math.floor(pz + HALF_W - EPS);
    var yMin = Math.floor(py - 1.55);
    var yMax = Math.floor(py + 0.05);

    for (var bx = x0; bx <= x1; bx++) {
      for (var by = yMin; by <= yMax; by++) {
        for (var bz = z0; bz <= z1; bz++) {
          var h = getBlockCollisionHeight(world, bx, by, bz);
          if (h > 0) {
            var top = by + h;
            if (top >= py - 0.06 && top <= py + 0.06) {
              return true;
            }
          }
        }
      }
    }
    return false;
  };

  Player.prototype.overlapsBlock = function(bx, by, bz, blockId, meta) {
    var bInfo = blockId !== undefined ? getBlockInfo(blockId) : null;
    var yMin = by;
    var yMax = by + (blockId !== undefined ? getBlockHeightById(blockId) : 1.0);
    if (bInfo && bInfo.slab && ((meta | 0) & 1) === 1) {
      yMin = by + 0.5;
      yMax = by + 1.0;
    }
    return (
      bx < this.x + HALF_W - EPS &&
      bx + 1 > this.x - HALF_W + EPS &&
      yMin < this.y + HEIGHT - EPS &&
      yMax > this.y + EPS &&
      bz < this.z + HALF_W - EPS &&
      bz + 1 > this.z - HALF_W + EPS
    );
  };

  Player.prototype._clampEdgeGuardAxis = function(world, dx, dz) {
    if (!this.hasGroundSupport(world, this.x, this.y, this.z)) {
      return { dx: dx, dz: dz };
    }

    // Clamp X step so sneaking never steps off a ledge
    if (dx !== 0 && !this.hasGroundSupport(world, this.x + dx, this.y, this.z)) {
      var lo = 0, hi = 1;
      for (var i = 0; i < 6; i++) {
        var mid = (lo + hi) * 0.5;
        if (this.hasGroundSupport(world, this.x + dx * mid, this.y, this.z)) {
          lo = mid;
        } else {
          hi = mid;
        }
      }
      dx = dx * lo;
      if (Math.abs(dx) < 1e-4) dx = 0;
      this.vx = 0;
    }

    // Clamp Z step against the updated X position
    if (dz !== 0 && !this.hasGroundSupport(world, this.x + dx, this.y, this.z + dz)) {
      var loZ = 0, hiZ = 1;
      for (var j = 0; j < 6; j++) {
        var midZ = (loZ + hiZ) * 0.5;
        if (this.hasGroundSupport(world, this.x + dx, this.y, this.z + dz * midZ)) {
          loZ = midZ;
        } else {
          hiZ = midZ;
        }
      }
      dz = dz * loZ;
      if (Math.abs(dz) < 1e-4) dz = 0;
      this.vz = 0;
    }

    return { dx: dx, dz: dz };
  };

  Player.prototype.moveAndCollide = function(world, dx, dy, dz) {
    if (this.sneaking && this.onGround && !this.flying && !this.inWater && !this.inLava && !this.onLadder) {
      var guarded = this._clampEdgeGuardAxis(world, dx, dz);
      dx = guarded.dx;
      dz = guarded.dz;
    }

    var x0, x1, y0, y1, z0, z1, bx, by, bz, h, blockTop;

    // 1. X axis (with half-height slab/bed step-up)
    if (dx !== 0) {
      this.x += dx;
      x0 = Math.floor(this.x - HALF_W + EPS);
      x1 = Math.floor(this.x + HALF_W - EPS);
      y0 = Math.floor(this.y - 0.55 + EPS);
      y1 = Math.floor(this.y + HEIGHT - EPS);
      z0 = Math.floor(this.z - HALF_W + EPS);
      z1 = Math.floor(this.z + HALF_W - EPS);

      var hitX = false;
      var snapX = dx > 0 ? Infinity : -Infinity;
      var stepTopX = -Infinity;
      var canStepX = true;
      for (bx = x0; bx <= x1; bx++) {
        for (by = y0; by <= y1; by++) {
          for (bz = z0; bz <= z1; bz++) {
            h = getBlockCollisionHeight(world, bx, by, bz);
            if (h > 0 && by < this.y + HEIGHT - EPS && (by + h) > this.y + EPS) {
              hitX = true;
              blockTop = by + h;
              if (blockTop > stepTopX) stepTopX = blockTop;
              if (h > 0.6 || blockTop > this.y + 0.6) {
                canStepX = false;
              }
              if (dx > 0) {
                if (bx < snapX) snapX = bx;
              } else {
                if (bx > snapX) snapX = bx;
              }
            }
          }
        }
      }
      if (hitX) {
        if (canStepX && stepTopX > this.y && (stepTopX - this.y) <= 0.6 && !this.collidesAt(world, this.x, stepTopX, this.z)) {
          this.y = stepTopX;
        } else {
          if (dx > 0) {
            this.x = snapX - HALF_W - EPS;
          } else {
            this.x = snapX + 1 + HALF_W + EPS;
          }
          this.vx = 0;
        }
      }
    }

    // 2. Z axis (with half-height slab/bed step-up)
    if (dz !== 0) {
      this.z += dz;
      x0 = Math.floor(this.x - HALF_W + EPS);
      x1 = Math.floor(this.x + HALF_W - EPS);
      y0 = Math.floor(this.y - 0.55 + EPS);
      y1 = Math.floor(this.y + HEIGHT - EPS);
      z0 = Math.floor(this.z - HALF_W + EPS);
      z1 = Math.floor(this.z + HALF_W - EPS);

      var hitZ = false;
      var snapZ = dz > 0 ? Infinity : -Infinity;
      var stepTopZ = -Infinity;
      var canStepZ = true;
      for (bx = x0; bx <= x1; bx++) {
        for (by = y0; by <= y1; by++) {
          for (bz = z0; bz <= z1; bz++) {
            h = getBlockCollisionHeight(world, bx, by, bz);
            if (h > 0 && by < this.y + HEIGHT - EPS && (by + h) > this.y + EPS) {
              hitZ = true;
              blockTop = by + h;
              if (blockTop > stepTopZ) stepTopZ = blockTop;
              if (h > 0.6 || blockTop > this.y + 0.6) {
                canStepZ = false;
              }
              if (dz > 0) {
                if (bz < snapZ) snapZ = bz;
              } else {
                if (bz > snapZ) snapZ = bz;
              }
            }
          }
        }
      }
      if (hitZ) {
        if (canStepZ && stepTopZ > this.y && (stepTopZ - this.y) <= 0.6 && !this.collidesAt(world, this.x, stepTopZ, this.z)) {
          this.y = stepTopZ;
        } else {
          if (dz > 0) {
            this.z = snapZ - HALF_W - EPS;
          } else {
            this.z = snapZ + 1 + HALF_W + EPS;
          }
          this.vz = 0;
        }
      }
    }

    // 3. Y axis
    this.onGround = false;
    if (dy !== 0) {
      this.y += dy;
      x0 = Math.floor(this.x - HALF_W + EPS);
      x1 = Math.floor(this.x + HALF_W - EPS);
      y0 = Math.floor(this.y - 0.55 + EPS);
      y1 = Math.floor(this.y + HEIGHT - EPS);
      z0 = Math.floor(this.z - HALF_W + EPS);
      z1 = Math.floor(this.z + HALF_W - EPS);

      var hitY = false;
      var snapY = dy > 0 ? Infinity : -Infinity;
      for (bx = x0; bx <= x1; bx++) {
        for (by = y0; by <= y1; by++) {
          for (bz = z0; bz <= z1; bz++) {
            h = getBlockCollisionHeight(world, bx, by, bz);
            if (h > 0 && by < this.y + HEIGHT - EPS && (by + h) > this.y + EPS) {
              hitY = true;
              if (dy > 0) {
                if (by < snapY) snapY = by;
              } else {
                blockTop = by + h;
                if (blockTop > snapY) snapY = blockTop;
              }
            }
          }
        }
      }
      if (hitY) {
        if (dy > 0) {
          this.y = snapY - HEIGHT - EPS;
        } else {
          this.y = snapY;
          this.onGround = true;
        }
        this.vy = 0;
      }
    } else if (!this.flying) {
      this.onGround = this.hasGroundSupport(world, this.x, this.y, this.z);
    }
  };

  Player.prototype._sampleEnvironment = function(world) {
    var B = getBlocks();
    var x0 = Math.floor(this.x - HALF_W + EPS);
    var x1 = Math.floor(this.x + HALF_W - EPS);
    var y0 = Math.floor(this.y + 0.1);
    var y1 = Math.floor(this.y + HEIGHT - 0.15);
    var z0 = Math.floor(this.z - HALF_W + EPS);
    var z1 = Math.floor(this.z + HALF_W - EPS);

    var water = false;
    var lava = false;
    var ladder = false;
    var fire = false;
    var portal = false;
    var endPortal = false;

    for (var bx = x0; bx <= x1; bx++) {
      for (var by = y0; by <= y1; by++) {
        for (var bz = z0; bz <= z1; bz++) {
          if (!water && world.isWater && world.isWater(bx, by, bz)) water = true;
          if (!lava && world.isLava && world.isLava(bx, by, bz)) lava = true;
          if (!ladder && world.isClimbable && world.isClimbable(bx, by, bz)) ladder = true;
          if (!fire || !portal || !endPortal) {
            var bid = world.getBlock(bx, by, bz);
            if (!fire && (bid === B.FIRE || bid === B.SOUL_FIRE || (MC.Registry && MC.Registry.isFire && MC.Registry.isFire(bid)))) {
              fire = true;
            }
            if (!portal && (bid === B.PORTAL || (MC.Registry && MC.Registry.isPortal && MC.Registry.isPortal(bid)))) {
              portal = true;
            }
            if (!endPortal && bid === B.END_PORTAL) {
              endPortal = true;
            }
          }
        }
      }
    }

    this.inWater = water;
    this.inLava = lava;
    this.onLadder = ladder;
    this.inFire = fire;
    this.inPortal = portal;
    this.inEndPortal = endPortal;

    var ex = Math.floor(this.x);
    var ey = Math.floor(this.y + this.currentEyeHeight);
    var ez = Math.floor(this.z);
    this.headInWater = !!(world.isWater && world.isWater(ex, ey, ez));
    this.headInLava = !!(world.isLava && world.isLava(ex, ey, ez));
  };

  // =========================================================================
  // Active Status Effects & Elytra Helper (Wave 2)
  // =========================================================================
  Player.prototype.applyEffect = function(id, durationSec, amplifier) {
    if (!id) return false;
    var key = String(id).toLowerCase().trim();
    var amp = Math.max(1, Math.floor(Number(amplifier) || 1));

    if (key === 'instant_health') {
      this.heal(8 * amp);
      return true;
    }
    if (key === 'instant_damage') {
      this.damage(6 * amp, 'magic', null);
      return true;
    }

    var def = STATUS_EFFECT_DEFS[key] || { id: key, name: key, color: '#aaaaaa' };
    var dur = (typeof durationSec === 'number' && isFinite(durationSec) && durationSec > 0) ? durationSec : 30;
    if (!this.effects || typeof this.effects !== 'object') {
      this.effects = {};
    }
    var prev = this.effects[key];
    this.effects[key] = {
      id: def.id,
      name: def.name,
      duration: dur,
      maxDuration: Math.max(dur, prev && prev.maxDuration ? prev.maxDuration : dur),
      amplifier: amp,
      color: def.color
    };

    if (key === 'absorption') {
      this.absorptionHp = Math.max(this.absorptionHp, 4 * amp);
    }
    if (key === 'regeneration') {
      this.regenTimer = Math.max(this.regenTimer, dur);
    }
    return true;
  };

  Player.prototype.clearEffects = function() {
    this.effects = {};
    this._effectTickTimers = { regeneration: 0, wither: 0 };
    this.regenTimer = 0;
    this.absorptionHp = 0;
  };

  Player.prototype.hasEffect = function(id) {
    if (!id || !this.effects) return false;
    var e = this.effects[String(id).toLowerCase().trim()];
    return !!(e && e.duration > 0);
  };

  Player.prototype.getEffectLevel = function(id) {
    if (!id || !this.effects) return 0;
    var e = this.effects[String(id).toLowerCase().trim()];
    return (e && e.duration > 0) ? (e.amplifier || 1) : 0;
  };

  Player.prototype._updateEffects = function(dt, audio) {
    if (!this.effects || typeof this.effects !== 'object') {
      this.effects = {};
      return;
    }
    if (!this._effectTickTimers) {
      this._effectTickTimers = { regeneration: 0, wither: 0 };
    }

    var keys = Object.keys(this.effects);
    for (var i = 0; i < keys.length; i++) {
      var k = keys[i];
      var eff = this.effects[k];
      if (!eff) {
        delete this.effects[k];
        continue;
      }
      eff.duration -= dt;
      if (eff.duration <= 0) {
        delete this.effects[k];
        if (k === 'absorption') {
          this.absorptionHp = 0;
        }
      }
    }

    if (this.dead) return;

    if (this.effects.regeneration) {
      this._effectTickTimers.regeneration += dt;
      while (this._effectTickTimers.regeneration >= 1.25) {
        this._effectTickTimers.regeneration -= 1.25;
        this.heal(1);
      }
    } else {
      this._effectTickTimers.regeneration = 0;
    }

    if (this.effects.wither) {
      this._effectTickTimers.wither += dt;
      while (this._effectTickTimers.wither >= 1.5) {
        this._effectTickTimers.wither -= 1.5;
        if (this.gameMode === 'survival' && !this.dead) {
          this.damage(1, 'wither', audio);
        }
      }
    } else {
      this._effectTickTimers.wither = 0;
    }
  };

  Player.prototype.hasElytraEquipped = function() {
    var I = getItems();
    var chest = (this.inventory && Array.isArray(this.inventory.armor)) ? this.inventory.armor[1] : null;
    if (!chest || chest.id !== (I.ELYTRA || 322)) return false;
    if (this.gameMode === 'creative') return true;
    if (typeof chest.durability === 'number' && chest.durability <= 1) return false;
    return true;
  };

  Player.prototype._scanInventoryAdvancements = function(dt) {
    if (!this.inventory || !MC.Advancements || typeof MC.Advancements.emit !== 'function') return;
    this._advScanTimer = (this._advScanTimer || 0) + dt;
    if (this._advScanTimer < 0.5) return;
    this._advScanTimer = 0;
    if (!this._seenAdvItems) this._seenAdvItems = Object.create(null);

    var changed = false;
    var slots = this.inventory.slots;
    if (Array.isArray(slots)) {
      for (var i = 0; i < slots.length; i++) {
        var s = slots[i];
        if (s && s.id > 0 && s.count > 0 && !this._seenAdvItems[s.id]) {
          this._seenAdvItems[s.id] = true;
          changed = true;
          emitAdvancement('obtain', { id: s.id });
          if (MC.ITEMS && s.id === MC.ITEMS.DIAMOND) {
            emitAdvancement('mine_diamond', { id: s.id });
          }
        }
      }
    }
    var armor = this.inventory.armor;
    if (Array.isArray(armor)) {
      for (var a = 0; a < armor.length; a++) {
        var ar = armor[a];
        if (ar && ar.id > 0 && !this._seenAdvItems['armor_' + ar.id]) {
          this._seenAdvItems['armor_' + ar.id] = true;
          changed = true;
          emitAdvancement('equip_armor', { id: ar.id });
          if (ar.id === ((MC.ITEMS && MC.ITEMS.ELYTRA) || 322)) {
            emitAdvancement('equip_elytra');
          }
        }
      }
    }
    if (changed) {
      if (typeof MC.Advancements.checkInventory === 'function') {
        try { MC.Advancements.checkInventory(this.inventory); } catch (_) {}
      }
      emitAdvancement('inventory_changed', { inventory: this.inventory });
    }
  };

  // =========================================================================
  // XP, Health, Damage, Armor, Hunger & Respawn
  // =========================================================================
  Player.prototype.addXP = function(amount, audio) {
    if (!isFinite(amount) || amount <= 0) {
      return { leveledUp: false, level: this.xpLevel, progress: this.xpProgress, total: this.xpTotal };
    }
    this.xpTotal += amount;
    var leveledUp = false;
    var req = xpForNextLevel(this.xpLevel);
    var cur = this.xpProgress * req + amount;
    while (cur >= req) {
      cur -= req;
      this.xpLevel += 1;
      leveledUp = true;
      req = xpForNextLevel(this.xpLevel);
    }
    this.xpProgress = Math.max(0, Math.min(0.999999, cur / req));
    if (leveledUp) {
      playSound(audio, ['playLevelUp'], 'levelup');
    }
    return { leveledUp: leveledUp, level: this.xpLevel, progress: this.xpProgress, total: this.xpTotal };
  };

  Player.prototype.getTotalProtectionLevel = function() {
    if (!this.inventory) return 0;
    if (typeof this.inventory.getProtectionLevel === 'function') {
      return this.inventory.getProtectionLevel() || 0;
    }
    var armor = this.inventory.armor;
    if (!Array.isArray(armor)) return 0;
    var total = 0;
    for (var i = 0; i < armor.length; i++) {
      total += getEnchantLevel(armor[i], 'protection');
    }
    return Math.min(16, total);
  };

  Player.prototype.damage = function(amount, source, audio, knockback, opts) {
    if (Array.isArray(source)) {
      var origKnockback = knockback;
      knockback = source;
      source = (typeof origKnockback === 'string' && origKnockback) ? origKnockback : 'mob';
    }
    var dmgOpts = (opts && typeof opts === 'object') ? opts : null;
    if (this.dead || this.gameMode === 'creative') return false;
    if (!isFinite(amount) || amount <= 0) return false;
    if ((source === 'fire' || source === 'lava') && this.hasEffect('fire_resistance')) return false;
    if (this.invulnTimer > 0 && source !== 'void' && source !== 'starve' && source !== 'wither' && source !== 'magic') return false;

    var rawAmount = amount;
    var effectiveAmount = rawAmount;
    var bypassArmor = (source === 'drown' || source === 'starve' || source === 'fall' || source === 'void' || source === 'wither' || source === 'magic');
    var blockable = (
      source !== 'void' &&
      source !== 'starve' &&
      source !== 'drown' &&
      source !== 'fall' &&
      source !== 'fire' &&
      source !== 'lava' &&
      source !== 'wither' &&
      source !== 'magic'
    );

    // Shield frontal damage negation + 5s axe disable + directional camera tilt via MC.CombatPolish
    var shielded = false;
    this.lastHitBlocked = false;
    if (this.combatPolish && typeof this.combatPolish.resolveIncomingHit === 'function') {
      if (this.isBlocking && !this.combatPolish.isShieldDisabled()) {
        this.combatPolish.isBlocking = true;
      }
      var hitRes = this.combatPolish.resolveIncomingHit({
        player: this,
        damage: rawAmount,
        source: source,
        knockback: knockback,
        attackerPos: dmgOpts && dmgOpts.attackerPos ? dmgOpts.attackerPos : null,
        audio: audio,
        inventory: this.gameMode === 'survival' ? this.inventory : null,
        isAxe: source === 'axe' || source === 'vindicator'
      });
      if (hitRes && hitRes.blocked) {
        shielded = true;
        this.lastHitBlocked = true;
        effectiveAmount = 0;
        if (dmgOpts && dmgOpts.attacker && hitRes.attackerKnockback && hitRes.attackerKnockback.length >= 3) {
          if (typeof dmgOpts.attacker.vx === 'number') dmgOpts.attacker.vx += hitRes.attackerKnockback[0];
          if (typeof dmgOpts.attacker.vy === 'number') dmgOpts.attacker.vy = Math.max(dmgOpts.attacker.vy, hitRes.attackerKnockback[1]);
          if (typeof dmgOpts.attacker.vz === 'number') dmgOpts.attacker.vz += hitRes.attackerKnockback[2];
        }
        if (hitRes.shieldBroken || hitRes.shieldDisabled) {
          this.isBlocking = false;
          this._shieldHeldManual = false;
          if (hitRes.shieldBroken) {
            playSound(audio, ['playBreakTool', 'playBreak'], 'break');
          }
        }
        emitAdvancement('shield_blocked', { source: source, damage: rawAmount });
        this.hurtFlash = 0.2;
        this.invulnTimer = 0.25;
        if (knockback && knockback.length >= 3) {
          this.vx += knockback[0] * 0.2;
          this.vz += knockback[2] * 0.2;
        }
        return true;
      }
    } else if (this.isBlocking && blockable) {
      var isFrontal = true;
      if (knockback && knockback.length >= 3) {
        var kLen = Math.hypot(knockback[0], knockback[2]);
        if (kLen > 1e-4) {
          var fromX = -knockback[0] / kLen;
          var fromZ = -knockback[2] / kLen;
          var fwdX = Math.sin(this.yaw);
          var fwdZ = -Math.cos(this.yaw);
          isFrontal = (fromX * fwdX + fromZ * fwdZ) >= -0.15;
        }
      }
      if (isFrontal) {
        shielded = true;
        this.lastHitBlocked = true;
        effectiveAmount = 0;
        emitAdvancement('shield_blocked', { source: source, damage: rawAmount });
        playSound(audio, ['playShieldBlock', 'playHit'], 'shield_block');
        if (this.gameMode === 'survival' && this.inventory) {
          var I_sh = getItems();
          var heldShield = this.inventory.getSelected();
          var offShield = typeof this.inventory.getOffhand === 'function' ? this.inventory.getOffhand() : this.inventory.offhand;
          var shDmg = Math.max(1, Math.ceil(rawAmount * 0.5));
          if (heldShield && heldShield.id === I_sh.SHIELD) {
            if (shouldConsumeDurability(heldShield)) {
              var sRes = this.inventory.damageSelectedTool(shDmg);
              if (sRes && sRes.broken) {
                this.isBlocking = false;
                this._shieldHeldManual = false;
                playSound(audio, ['playBreakTool', 'playBreak'], 'break');
              }
            }
          } else if (offShield && offShield.id === I_sh.SHIELD && shouldConsumeDurability(offShield)) {
            if (typeof offShield.durability === 'number') {
              offShield.durability = Math.max(0, offShield.durability - shDmg);
              if (offShield.durability <= 0) {
                if (typeof this.inventory.setOffhand === 'function') this.inventory.setOffhand(null);
                else this.inventory.offhand = null;
                this.isBlocking = false;
                this._shieldHeldManual = false;
                playSound(audio, ['playBreakTool', 'playBreak'], 'break');
              }
            }
          }
        }
        this.hurtFlash = 0.2;
        this.invulnTimer = 0.25;
        if (knockback && knockback.length >= 3) {
          this.vx += knockback[0] * 0.2;
          this.vz += knockback[2] * 0.2;
        }
        return true;
      }
    }

    if (!bypassArmor && this.inventory && typeof this.inventory.getArmorPoints === 'function') {
      var armorPts = this.inventory.getArmorPoints();
      if (armorPts > 0) {
        var reduction = Math.min(0.75, armorPts * 0.035);
        effectiveAmount = effectiveAmount * (1 - reduction);
        if (!shielded && typeof this.inventory.damageArmor === 'function') {
          var armorRes = this.inventory.damageArmor(rawAmount);
          if (armorRes && armorRes.broken && armorRes.broken.length > 0) {
            playSound(audio, ['playBreakTool', 'playBreak'], 'break');
          }
        }
      }
    }

    // Protection enchantment reduction (applies to everything except void & starve)
    if (source !== 'void' && source !== 'starve') {
      var protLvl = this.getTotalProtectionLevel();
      if (protLvl > 0) {
        var protReduction = Math.min(0.64, protLvl * 0.04);
        effectiveAmount = effectiveAmount * (1 - protReduction);
      }
    }

    // Absorption hearts soak damage before health
    if (this.absorptionHp > 0 && effectiveAmount > 0) {
      var absorbed = Math.min(this.absorptionHp, effectiveAmount);
      this.absorptionHp = Math.max(0, this.absorptionHp - absorbed);
      effectiveAmount -= absorbed;
    }

    this.lastDamageSource = source || 'mob';
    this.health = Math.max(0, this.health - effectiveAmount);
    this.hurtFlash = shielded ? 0.35 : 1.0;
    this.damageTilt = shielded ? (this._damageTiltSign * 0.3) : this._damageTiltSign;
    this._damageTiltSign = -this._damageTiltSign;
    this.invulnTimer = MC.CombatAI ? MC.CombatAI.PLAYER_INVULN_SEC : 0.50;

    if (knockback && knockback.length >= 3) {
      var kbScale = shielded ? 0.25 : 1.0;
      this.vx += knockback[0] * kbScale;
      this.vy = Math.max(this.vy, knockback[1] * kbScale);
      this.vz += knockback[2] * kbScale;
    }

    if (!shielded) {
      playSound(audio, ['playHurt', 'playDamage'], 'hurt');
    }

    if (this.health <= 0) {
      this.dead = true;
      this.miningBlock = null;
      this.miningProgress = 0;
      this.crackStage = -1;
      this.bowDrawing = false;
      this.bowCharge = 0;
      this._bowHeldManual = false;
      this.isBlocking = false;
      this._shieldHeldManual = false;
      this.eatingTimer = 0;
      this.isEating = false;
      this.isDrinking = false;
      this._eatHeldManual = false;
      this.gliding = false;
      this.clearEffects();
      if (this.fishingBobber) {
        this.fishingBobber.dead = true;
        this.fishingBobber = null;
      }
      if (this.ridingBoat) {
        this.ridingBoat.rider = null;
        this.ridingBoat = null;
      }
      if (this.ridingMinecart) {
        this.ridingMinecart.rider = null;
        this.ridingMinecart = null;
      }
    }
    return true;
  };

  Player.prototype.takeDamage = Player.prototype.damage;

  Player.prototype.heal = function(amount) {
    if (this.dead || amount <= 0) return;
    this.health = Math.min(this.maxHealth, this.health + amount);
  };

  Player.prototype.addExhaustion = function(amount) {
    if (this.gameMode !== 'survival' || this.dead) return;
    this.exhaustion += amount;
    while (this.exhaustion >= 4.0) {
      this.exhaustion -= 4.0;
      if (this.saturation > 0) {
        this.saturation = Math.max(0, this.saturation - 1.0);
      } else if (this.hunger > 0) {
        this.hunger = Math.max(0, this.hunger - 1);
      }
    }
  };

  Player.prototype._decayCameraEffects = function(dt) {
    if (this.hurtFlash > 0) this.hurtFlash = Math.max(0, this.hurtFlash - dt * 3.0);
    if (this.damageTilt !== 0) {
      var tiltStep = dt / 0.25;
      if (Math.abs(this.damageTilt) <= tiltStep) {
        this.damageTilt = 0;
      } else {
        this.damageTilt -= (this.damageTilt > 0 ? 1 : -1) * tiltStep;
      }
    }
    if (this.sleepFade > 0) {
      this.sleepFade = Math.max(0, this.sleepFade - dt * 1.2);
    }
  };

  Player.prototype._updatePortal = function(dt, world, audio, callbacks) {
    if (this.portalCooldown > 0) {
      this.portalCooldown = Math.max(0, this.portalCooldown - dt);
    }
    // End Portal: immediate travel between Overworld and The End
    if (this.inEndPortal && this.portalCooldown <= 0) {
      this.portalTimer = 0;
      this.portalCooldown = 4.5;
      this.portalAlpha = 0;
      var endTarget = (world && world.dimension === 'end') ? 'overworld' : 'end';
      playSound(audio, ['playPortal'], 'portal');
      if (endTarget === 'end') emitAdvancement('enter_end');
      if (callbacks && typeof callbacks.onDimensionTravel === 'function') {
        callbacks.onDimensionTravel(endTarget, this);
      } else if (typeof this.onDimensionTravel === 'function') {
        this.onDimensionTravel(endTarget, this);
      }
      return;
    }

    if (this.inPortal && this.portalCooldown <= 0) {
      this.portalTimer += dt;
      if (this.portalTimer >= 2.5) {
        this.portalTimer = 0;
        this.portalCooldown = 4.5;
        this.portalAlpha = 0;
        var targetDim = (world && world.dimension === 'nether') ? 'overworld' : 'nether';
        playSound(audio, ['playPortal'], 'portal');
        if (targetDim === 'nether') emitAdvancement('enter_nether');
        if (callbacks && typeof callbacks.onDimensionTravel === 'function') {
          callbacks.onDimensionTravel(targetDim, this);
        } else if (typeof this.onDimensionTravel === 'function') {
          this.onDimensionTravel(targetDim, this);
        }
      } else {
        this.portalAlpha = Math.min(1, this.portalTimer / 2.2);
      }
    } else {
      if (this.portalTimer > 0) {
        this.portalTimer = Math.max(0, this.portalTimer - dt * 3.0);
      }
      this.portalAlpha = Math.min(1, this.portalTimer / 2.2);
    }
  };

  Player.prototype._updateSurvivalStats = function(dt, audio) {
    if (this.invulnTimer > 0) this.invulnTimer = Math.max(0, this.invulnTimer - dt);
    this._decayCameraEffects(dt);
    this._updateEffects(dt, audio);

    if (this.gameMode !== 'survival' || this.dead) return;

    // Legacy Golden Apple regeneration fallback (only when not driven by active regeneration effect)
    if (this.regenTimer > 0) {
      this.regenTimer = Math.max(0, this.regenTimer - dt);
      if (!this.hasEffect('regeneration')) {
        this._regenEffectTick += dt;
        if (this._regenEffectTick >= 1.0) {
          this._regenEffectTick -= 1.0;
          this.heal(1);
        }
      }
    } else {
      this._regenEffectTick = 0;
    }

    // Void damage
    if (this.y < -12) {
      this.damage(4, 'void', audio);
    }

    // Lava damage (100% immune with fire_resistance)
    if (this.inLava && !this.hasEffect('fire_resistance')) {
      this.lavaTimer += dt;
      if (this.lavaTimer >= 0.5) {
        this.lavaTimer -= 0.5;
        this.damage(4, 'lava', audio);
      }
    } else {
      this.lavaTimer = 0;
    }

    // Fire & lingering burn damage (delegated to MC.Fire.tickPlayer when loaded)
    if (!MC.Fire || typeof MC.Fire.tickPlayer !== 'function') {
      if (this.inWater || this.hasEffect('fire_resistance')) {
        this.burnTimer = 0;
        this.fireTimer = 0;
      } else if (this.inLava || this.inFire) {
        this.burnTimer = Math.max(this.burnTimer || 0, this.inLava ? 5.0 : 4.0);
      } else if (this.burnTimer > 0) {
        this.burnTimer = Math.max(0, this.burnTimer - dt);
      }

      if ((this.inFire || this.burnTimer > 0) && !this.inLava && !this.inWater && !this.hasEffect('fire_resistance')) {
        this.fireTimer += dt;
        if (this.fireTimer >= 0.7) {
          this.fireTimer -= 0.7;
          this.damage(1, 'fire', audio);
        }
      } else {
        this.fireTimer = 0;
      }
    }

    // Drowning
    if (this.headInWater) {
      this.air = Math.max(0, this.air - dt * (20 / 15));
      if (this.air <= 0) {
        this.drownTimer += dt;
        if (this.drownTimer >= 1.0) {
          this.drownTimer -= 1.0;
          this.damage(2, 'drown', audio);
        }
      }
    } else {
      this.air = Math.min(this.maxAir, this.air + dt * 10.0);
      this.drownTimer = 0;
    }

    // Natural health regeneration when hunger >= 18
    if (this.hunger >= 18 && this.health < this.maxHealth) {
      this._naturalRegenTimer += dt;
      var regenInterval = this.saturation > 0 ? 1.5 : 3.5;
      if (this._naturalRegenTimer >= regenInterval) {
        this._naturalRegenTimer -= regenInterval;
        this.heal(1);
        this.addExhaustion(3.0);
      }
    } else {
      this._naturalRegenTimer = 0;
    }

    // Starvation when hunger == 0
    if (this.hunger <= 0) {
      this.starveTimer += dt;
      if (this.starveTimer >= 4.0) {
        this.starveTimer -= 4.0;
        this.damage(1, 'starve', audio);
      }
    } else {
      this.starveTimer = 0;
    }
  };

  Player.prototype.respawn = function(world) {
    var sp = this.spawnPoint ||
      ((world && typeof world.getSpawnPosition === 'function')
        ? world.getSpawnPosition()
        : this.spawnPos);

    if (Array.isArray(sp)) {
      this.x = sp[0];
      this.y = sp[1];
      this.z = sp[2];
    } else if (sp && typeof sp === 'object') {
      this.x = sp.x !== undefined ? sp.x : 0.5;
      this.y = sp.y !== undefined ? sp.y : 64.0;
      this.z = sp.z !== undefined ? sp.z : 0.5;
    }

    this.spawnPos = { x: this.x, y: this.y, z: this.z };
    this.vx = 0;
    this.vy = 0;
    this.vz = 0;
    this.health = this.maxHealth;
    this.absorptionHp = 0;
    this.hunger = this.maxHunger;
    this.saturation = 5.0;
    this.air = this.maxAir;
    this.dead = false;
    this.hurtFlash = 0;
    this.damageTilt = 0;
    this.sleepFade = 0;
    this.invulnTimer = 1.0;
    this.fallDistance = 0;
    this.regenTimer = 0;
    this._regenEffectTick = 0;
    this._naturalRegenTimer = 0;
    this.starveTimer = 0;
    this.drownTimer = 0;
    this.lavaTimer = 0;
    this.fireTimer = 0;
    this.burnTimer = 0;
    this.inWater = false;
    this.inLava = false;
    this.headInWater = false;
    this.headInLava = false;
    this.inFire = false;
    this.lastDamageSource = null;
    this.inEndPortal = false;
    this.portalTimer = 0;
    this.portalCooldown = 0;
    this.portalAlpha = 0;
    this.bowDrawing = false;
    this.bowCharge = 0;
    this._bowHeldManual = false;
    this.isBlocking = false;
    this._shieldHeldManual = false;
    this.eatingTimer = 0;
    this.isEating = false;
    this.isDrinking = false;
    this.eatingItemId = 0;
    this._eatHeldManual = false;
    this._eatCrunchTimer = 0;
    this.equipBob = 0;
    this.gliding = false;
    this._fireworkBoostTimer = 0;
    this.clearEffects();
    if (this.fishingBobber) {
      this.fishingBobber.dead = true;
      this.fishingBobber = null;
    }
    if (this.ridingBoat) {
      this.ridingBoat.rider = null;
      this.ridingBoat = null;
    }
    if (this.ridingMinecart) {
      this.ridingMinecart.rider = null;
      this.ridingMinecart = null;
    }
    this.exhaustion = 0;
    this.flying = false;
    this.miningBlock = null;
    this.miningProgress = 0;
    this.crackStage = -1;
  };

  // =========================================================================
  // Combat, Mining & Right-Click Interaction
  // =========================================================================
  Player.prototype._tryAttackMob = function(entities, audio, world) {
    if (!entities) return false;
    if (this.attackCooldown > 0) return false;

    var eye = this.getEyePosition();
    var fwd = this.getForward();

    // Allow punching Ghast fireballs back!
    if (typeof entities.deflectFireball === 'function' && entities.deflectFireball(eye, fwd, MOB_REACH + 1.2, this)) {
      this.startSwing();
      this.attackCooldown = 0.25;
      playSound(audio, ['playHit', 'playAttack'], 'hit');
      return true;
    }

    // Allow attacking End Crystals
    if (typeof entities.hitEndCrystal === 'function' && entities.hitEndCrystal(eye, fwd, MOB_REACH + 1.0, audio)) {
      this.startSwing();
      this.attackCooldown = 0.3;
      return true;
    }

    // Allow punching Boats to break & drop ITEMS.OAK_BOAT
    var boatHit = this._raycastBoat(entities, MOB_REACH);
    if (boatHit && boatHit.boat && boatHit.boat !== this.ridingBoat) {
      var bt = boatHit.boat;
      if (typeof entities.damageBoat === 'function') {
        entities.damageBoat(bt, this.gameMode === 'creative' ? 100 : 10, audio);
      } else {
        if (bt.rider && bt.rider === this) {
          this.ridingBoat = null;
        }
        bt.rider = null;
        bt.alive = false;
        bt.dead = true;
        if (typeof entities.spawnDrop === 'function' && this.gameMode === 'survival') {
          var Iboat = getItems();
          entities.spawnDrop(bt.x, bt.y + 0.4, bt.z, Iboat.OAK_BOAT || 283, 1);
        }
        playSound(audio, ['playHit', 'playBreak'], 'hit');
      }
      this.startSwing();
      this.attackCooldown = 0.3;
      return true;
    }

    // Allow punching Minecarts to break & drop ITEMS.MINECART
    var cartHit = this._raycastMinecart(entities, MOB_REACH);
    if (cartHit && cartHit.minecart && cartHit.minecart !== this.ridingMinecart) {
      var cart = cartHit.minecart;
      if (cart.rider && cart.rider === this) {
        this.ridingMinecart = null;
      }
      cart.rider = null;
      cart.dead = true;
      if (typeof entities.spawnDrop === 'function' && this.gameMode === 'survival') {
        var Icart = getItems();
        entities.spawnDrop(cart.x, cart.y + 0.4, cart.z, Icart.MINECART || 321, 1);
      }
      this.startSwing();
      this.attackCooldown = 0.3;
      playSound(audio, ['playHit', 'playBreak'], 'hit');
      return true;
    }

    // Multiplayer PvP melee hit check (honors room pvpEnabled setting)
    if (MC.Multiplayer && typeof MC.Multiplayer.isConnected === 'function' && MC.Multiplayer.isConnected() && MC.MPEntitiesPvP) {
      var pvpRemotes = MC.Multiplayer.getRemotePlayers(world && world.dimension);
      if (pvpRemotes && pvpRemotes.length > 0) {
        var pvpHeld = this.inventory ? this.inventory.getSelected() : null;
        var pvpInfo = pvpHeld ? getItemInfo(pvpHeld.id) : null;
        var pvpDmg = (pvpInfo && typeof pvpInfo.damage === 'number' && pvpInfo.damage > 0) ? pvpInfo.damage : 1;
        var pvpStr = this.getEffectLevel('strength');
        if (pvpStr > 0) pvpDmg += 3 * pvpStr;
        var pvpSharp = getEnchantLevel(pvpHeld, 'sharpness');
        if (pvpSharp > 0) pvpDmg += pvpSharp * 1.25;
        var pvpFire = getEnchantLevel(pvpHeld, 'fire_aspect');
        var pvpWeaponName = (pvpInfo && pvpInfo.name) ? String(pvpInfo.name) : (pvpHeld && pvpHeld.id ? String(pvpHeld.id) : '');
        var pvpRes = MC.MPEntitiesPvP.checkPvpHit(this, pvpRemotes, {
          multiplayer: MC.Multiplayer,
          world: world,
          ui: (MC.UI && MC.UI._instance) ? MC.UI._instance : null,
          damage: pvpDmg,
          weapon: pvpWeaponName,
          fireAspect: pvpFire,
          reach: (MC.CombatAI && typeof MC.CombatAI.getPlayerReach === 'function')
            ? MC.CombatAI.getPlayerReach(this)
            : (this.gameMode === 'creative' ? 5.0 : 3.0)
        });
        if (pvpRes && pvpRes.hit) {
          this.startSwing();
          this.attackCooldown = this.combatPolish ? 0.12 : 0.35;
          if (!pvpRes.blocked) {
            playSound(audio, ['playHit', 'playAttack'], 'hit');
          }
          return true;
        }
      }
    }

    if (typeof entities.raycastMob !== 'function') return false;
    var mobReach = (MC.CombatAI && typeof MC.CombatAI.getPlayerReach === 'function')
      ? MC.CombatAI.getPlayerReach(this)
      : (this.gameMode === 'creative' ? 5.0 : 3.0);
    var hit = entities.raycastMob(eye, fwd, mobReach, world);
    if (!hit) return false;

    var mob = hit.mob || hit;
    var dist = hit.dist !== undefined ? hit.dist : (hit.distance !== undefined ? hit.distance : 0);
    if (this.targetHit && dist > this.targetHit.dist) {
      return false;
    }

    var held = this.inventory ? this.inventory.getSelected() : null;
    var hInfo = held ? getItemInfo(held.id) : null;
    var dmg = (hInfo && typeof hInfo.damage === 'number' && hInfo.damage > 0) ? hInfo.damage : 1;

    // Strength status effect (+3 melee damage per level)
    var strLvl = this.getEffectLevel('strength');
    if (strLvl > 0) {
      dmg += 3 * strLvl;
    }

    // Sharpness enchantment bonus
    var sharpLvl = getEnchantLevel(held, 'sharpness');
    if (sharpLvl > 0) {
      dmg += sharpLvl * 1.25;
    }

    // Knockback, Fire Aspect & Looting enchantment levels
    var kbLvl = getEnchantLevel(held, 'knockback');
    var fireAspectLvl = getEnchantLevel(held, 'fire_aspect');
    var lootingLvl = getEnchantLevel(held, 'looting');

    // Do NOT reset weapon cooldown or emit crit/sweep if mob is completely immune to this hit (i-frames)
    if (mob && mob.hurtCooldown > 0 && (dmg * 1.5) <= (mob.lastDamageTaken || 0) + 1e-4) {
      return false;
    }

    var isCrit = false;
    var kbDir;
    var combatRes = null;

    if (this.combatPolish && typeof this.combatPolish.resolveMeleeAttack === 'function') {
      combatRes = this.combatPolish.resolveMeleeAttack({
        player: this,
        target: mob,
        item: held,
        baseDamage: dmg,
        forward: fwd,
        knockbackLevel: kbLvl,
        mobs: Array.isArray(entities.mobs) ? entities.mobs : null,
        entities: entities,
        audio: audio,
        atmosphere: MC.Atmosphere
      });
      dmg = combatRes.damage;
      isCrit = !!combatRes.isCrit;
      kbDir = combatRes.knockback || [fwd[0], 0.35 + kbLvl * 0.12, fwd[2]];
    } else {
      isCrit = (!this.onGround && !this.inWater && !this.onLadder && !this.flying && !this.gliding && !this.ridingBoat && !this.ridingMinecart && this.vy < -0.5);
      if (isCrit) {
        dmg = Math.round(dmg * 1.5);
      } else {
        dmg = Math.round(dmg * 10) / 10;
      }
      var kbMult = 1.0 + kbLvl * 0.75;
      kbDir = [fwd[0] * kbMult, 0.35 + kbLvl * 0.12, fwd[2] * kbMult];
    }

    var wasAlive = !(mob.dead || (typeof mob.hp === 'number' && mob.hp <= 0));
    var playedByEntity = false;
    var dmgOpts = {
      attacker: this,
      crit: isCrit,
      weapon: held ? held.id : null,
      fireAspectLevel: fireAspectLvl,
      lootingLevel: lootingLvl
    };
    if (mob && mob.netId && MC.MPEntitiesPvP && typeof MC.MPEntitiesPvP.isGuestManaged === 'function' && MC.MPEntitiesPvP.isGuestManaged()) {
      var weaponLabel = (hInfo && hInfo.name) ? String(hInfo.name) : (held && held.id ? String(held.id) : '');
      MC.MPEntitiesPvP.sendMobHit(mob.netId, dmg, kbDir, weaponLabel, fireAspectLvl);
      this.addExhaustion(0.1);
      this.startSwing();
      this.attackCooldown = this.combatPolish ? 0.12 : 0.35;
      playSound(audio, ['playHit', 'playAttack'], 'hit');
      return true;
    }
    if (typeof entities.hitMob === 'function') {
      if (entities.hitMob(mob, dmg, kbDir, this) === false) return false;
    } else if (typeof entities.damageMob === 'function') {
      if (entities.damageMob(mob, dmg, kbDir, audio, dmgOpts) === false) return false;
      playedByEntity = true;
    } else if (typeof mob.hurt === 'function') {
      mob.hurt(dmg, kbDir[0] * 6, kbDir[2] * 6);
    } else if (typeof mob.hp === 'number') {
      mob.hp -= dmg;
      mob.hurtFlash = 1.0;
      if (typeof mob.vx === 'number') mob.vx += kbDir[0] * 6.0;
      if (typeof mob.vy === 'number') mob.vy = Math.max(mob.vy, 4.0 + kbLvl * 1.2);
      if (typeof mob.vz === 'number') mob.vz += kbDir[2] * 6.0;
    }

    if (wasAlive && (mob.dead || (typeof mob.hp === 'number' && mob.hp <= 0))) {
      emitAdvancement('mob_killed', { type: mob.type || 'mob', mob: mob.type || 'mob' });
    }

    if (isCrit && !combatRes) {
      var cx = mob.x !== undefined ? mob.x : (eye[0] + fwd[0] * dist);
      var cy = (mob.y !== undefined ? mob.y : eye[1]) + (mob.height ? mob.height * 0.6 : 0.9);
      var cz = mob.z !== undefined ? mob.z : (eye[2] + fwd[2] * dist);
      spawnEffectParticles(entities, cx, cy, cz, 'crit', 10);
      playSound(audio, ['playCrit', 'playHit'], 'crit');
    }

    if (this.gameMode === 'survival' && this.inventory && hInfo && hInfo.durability > 0) {
      if (shouldConsumeDurability(held)) {
        var res = this.inventory.damageSelectedTool(1);
        if (res && res.broken) {
          playSound(audio, ['playBreakTool', 'playBreak'], 'break');
        }
      }
    }

    this.addExhaustion(0.1);
    this.startSwing();
    this.attackCooldown = this.combatPolish ? 0.12 : 0.35;
    if (!playedByEntity && !isCrit) {
      playSound(audio, ['playHit', 'playAttack'], 'hit');
    }
    return true;
  };

  Player.prototype._dropBlockEntityContents = function(world, entities, bx, by, bz) {
    if (!world || typeof world.getBlockEntity !== 'function') return;
    var be = world.getBlockEntity(bx, by, bz);
    if (!be) return;

    function dropSlotMeta(slot) {
      if (!slot) return undefined;
      var opts = null;
      if (typeof slot.durability === 'number' && isFinite(slot.durability)) {
        opts = opts || {};
        opts.durability = slot.durability;
      }
      if (slot.enchants && typeof slot.enchants === 'object') {
        opts = opts || {};
        opts.enchants = slot.enchants;
      }
      if (typeof slot.customName === 'string' && slot.customName) {
        opts = opts || {};
        opts.customName = slot.customName;
      }
      return opts || undefined;
    }

    if (entities && typeof entities.spawnDrop === 'function') {
      if (Array.isArray(be.slots)) {
        for (var i = 0; i < be.slots.length; i++) {
          var s = be.slots[i];
          if (s && s.id && s.count > 0) {
            entities.spawnDrop(bx + 0.5, by + 0.5, bz + 0.5, s.id, s.count, dropSlotMeta(s));
          }
        }
      }
      if (be.input && be.input.id && be.input.count > 0) {
        entities.spawnDrop(bx + 0.5, by + 0.5, bz + 0.5, be.input.id, be.input.count, dropSlotMeta(be.input));
      }
      if (be.fuel && be.fuel.id && be.fuel.count > 0) {
        entities.spawnDrop(bx + 0.5, by + 0.5, bz + 0.5, be.fuel.id, be.fuel.count, dropSlotMeta(be.fuel));
      }
      if (be.output && be.output.id && be.output.count > 0) {
        entities.spawnDrop(bx + 0.5, by + 0.5, bz + 0.5, be.output.id, be.output.count, dropSlotMeta(be.output));
      }
      // Brewing Stand contents
      if (be.ingredient && be.ingredient.id && be.ingredient.count > 0) {
        entities.spawnDrop(bx + 0.5, by + 0.5, bz + 0.5, be.ingredient.id, be.ingredient.count, dropSlotMeta(be.ingredient));
      }
      if (Array.isArray(be.bottles)) {
        for (var bi = 0; bi < be.bottles.length; bi++) {
          var bt = be.bottles[bi];
          if (bt && bt.id && bt.count > 0) {
            entities.spawnDrop(bx + 0.5, by + 0.5, bz + 0.5, bt.id, bt.count, dropSlotMeta(bt));
          }
        }
      }
      // Jukebox disc
      if (be.discId && be.discId > 0) {
        entities.spawnDrop(bx + 0.5, by + 0.8, bz + 0.5, be.discId, 1);
      }
      // Campfire raw items
      if (Array.isArray(be.items)) {
        for (var ci = 0; ci < be.items.length; ci++) {
          var item = be.items[ci];
          if (item && item.id > 0) {
            entities.spawnDrop(bx + 0.5, by + 0.6, bz + 0.5, item.id, 1);
          }
        }
      }
    }

    if (typeof world.deleteBlockEntity === 'function') {
      world.deleteBlockEntity(bx, by, bz);
    }
  };

  Player.prototype._completeBlockBreak = function(world, entities, audio, hit) {
    var bx = hit.x, by = hit.y, bz = hit.z;
    var blockId = hit.blockId;
    var blockMeta = getBlockMetaSafe(world, bx, by, bz);
    var B = getBlocks();
    var I = getItems();
    var bInfo = getBlockInfo(blockId);
    var held = this.inventory ? this.inventory.getSelected() : null;
    var heldId = held ? held.id : 0;

    if (blockId === B.JUKEBOX) {
      if (MC.Audio && typeof MC.Audio.stopDisc === 'function') {
        MC.Audio.stopDisc(bx + 0.5, by + 0.5, bz + 0.5);
      } else if (audio && typeof audio.stopDisc === 'function') {
        audio.stopDisc(bx + 0.5, by + 0.5, bz + 0.5);
      }
    }

    if (this.gameMode === 'survival') {
      this._dropBlockEntityContents(world, entities, bx, by, bz);
    } else if (typeof world.deleteBlockEntity === 'function') {
      world.deleteBlockEntity(bx, by, bz);
    }

    var hasSilkTouch = getEnchantLevel(held, 'silk_touch') > 0;
    if ((blockId === B.FIRE || (B.SOUL_FIRE !== undefined && blockId === B.SOUL_FIRE)) && MC.Fire && typeof MC.Fire.extinguishAt === 'function') {
      var fireDim = (world && world.dimension) ? world.dimension : 'overworld';
      MC.Fire.extinguishAt(world, {
        player: this,
        entities: entities,
        audio: audio,
        onBlockChange: function (bx2, by2, bz2, newId, meta) {
          if (MC.Multiplayer && typeof MC.Multiplayer.sendBlockChange === 'function') {
            try { MC.Multiplayer.sendBlockChange(fireDim, bx2, by2, bz2, newId, meta || 0); } catch (_) {}
          }
        }
      }, bx, by, bz);
      this.miningBlock = null;
      this.miningTarget = null;
      this.miningProgress = 0;
      this.crackStage = -1;
      this.mineCooldown = 0.15;
      return;
    }
    if (blockId === (B.ICE || 10) && MC.Fluids && typeof MC.Fluids.onIceBroken === 'function') {
      MC.Fluids.onIceBroken(world, bx, by, bz, {
        hasSilkTouch: hasSilkTouch,
        isCreative: this.gameMode === 'creative',
        entities: entities,
        audio: audio
      });
    } else if (blockId === B.BED && MC.BlockPhysics && typeof MC.BlockPhysics.breakBed === 'function') {
      MC.BlockPhysics.breakBed(world, bx, by, bz);
    } else {
      setBlockWithMeta(world, bx, by, bz, B.AIR, 0);
    }

    // 2-block Doors: remove partner half cleanly
    if (blockId === B.OAK_DOOR_CLOSED || blockId === B.OAK_DOOR_OPEN) {
      var partnerY = (blockMeta & 4) ? (by - 1) : (by + 1);
      var partnerId = world.getBlock(bx, partnerY, bz);
      if (partnerId === B.OAK_DOOR_CLOSED || partnerId === B.OAK_DOOR_OPEN) {
        setBlockWithMeta(world, bx, partnerY, bz, B.AIR, 0);
      }
    }

    // Piston: remove extended Piston Head if breaking an extended piston
    if ((blockId === B.PISTON || blockId === B.STICKY_PISTON) && (blockMeta & 8)) {
      var pf = blockMeta & 7;
      var pdx = pf === 3 ? 1 : (pf === 2 ? -1 : 0);
      var pdy = pf === 4 ? 1 : (pf === 5 ? -1 : 0);
      var pdz = pf === 0 ? 1 : (pf === 1 ? -1 : 0);
      if (world.getBlock(bx + pdx, by + pdy, bz + pdz) === B.PISTON_HEAD) {
        setBlockWithMeta(world, bx + pdx, by + pdy, bz + pdz, B.AIR, 0);
      }
    }

    // Rail neighbor shape refresh
    if ((blockId === B.RAIL || blockId === B.POWERED_RAIL) && typeof world.updateRailShape === 'function') {
      world.updateRailShape(bx + 1, by, bz);
      world.updateRailShape(bx - 1, by, bz);
      world.updateRailShape(bx, by, bz + 1);
      world.updateRailShape(bx, by, bz - 1);
    }

    if (isRedstoneBlock(blockId)) {
      notifyRedstone(world, bx, by, bz);
    }

    // Emit mining advancements
    emitAdvancement('mine', { id: blockId });
    emitAdvancement('block_broken', { blockId: blockId, id: blockId });
    if (LOG_BLOCK_SET[blockId]) {
      emitAdvancement('mine_wood', { id: blockId });
    } else if (blockId === B.DIAMOND_ORE || blockId === B.DEEPSLATE_DIAMOND_ORE) {
      emitAdvancement('mine_diamond', { id: blockId });
    } else if (blockId === B.DRAGON_EGG) {
      emitAdvancement('dragon_egg', { id: blockId });
    }
    if (MC.Atmosphere && MC.Atmosphere.particles && typeof MC.Atmosphere.particles.spawnBurst === 'function') {
      MC.Atmosphere.particles.spawnBurst('block_break', bx + 0.5, by + 0.5, bz + 0.5, 10, { blockId: blockId });
    }

    if (this.gameMode === 'survival') {
      if (blockId === B.WHEAT && entities && typeof entities.spawnDrop === 'function') {
        if ((blockMeta & 3) >= 3) {
          entities.spawnDrop(bx + 0.5, by + 0.5, bz + 0.5, I.WHEAT_ITEM, 1);
          var seedCount = 1 + Math.floor(Math.random() * 3);
          entities.spawnDrop(bx + 0.5, by + 0.5, bz + 0.5, I.WHEAT_SEEDS, seedCount);
        } else {
          entities.spawnDrop(bx + 0.5, by + 0.5, bz + 0.5, I.WHEAT_SEEDS, 1);
        }
      } else if (blockId === B.NETHER_WART && entities && typeof entities.spawnDrop === 'function') {
        var nwCount = ((blockMeta & 3) >= 3) ? (2 + Math.floor(Math.random() * 3)) : 1;
        entities.spawnDrop(bx + 0.5, by + 0.5, bz + 0.5, I.NETHER_WART_ITEM || 300, nwCount);
      } else {
        var drop = null;
        if (blockId === (B.ICE || 10) && hasSilkTouch) {
          drop = { id: B.ICE || 10, count: 1 };
        } else if (MC.Registry && typeof MC.Registry.getBlockDrop === 'function') {
          drop = MC.Registry.getBlockDrop(blockId, heldId, Math.random, blockMeta);
        } else if (canHarvestBlock(blockId, heldId)) {
          var dropId = blockId;
          var dropCount = 1;
          if (bInfo) {
            if (bInfo.drop !== undefined) dropId = bInfo.drop;
            else if (bInfo.drops !== undefined) dropId = bInfo.drops;
            if (bInfo.dropCount !== undefined) dropCount = bInfo.dropCount;
            else if (bInfo.dropMin !== undefined && bInfo.dropMax !== undefined) {
              dropCount = bInfo.dropMin + Math.floor(Math.random() * (bInfo.dropMax - bInfo.dropMin + 1));
            }
          }
          if (blockId === B.FURNACE_LIT && dropId === B.FURNACE_LIT) {
            dropId = B.FURNACE;
          } else if (blockId === B.REDSTONE_LAMP_LIT && dropId === B.REDSTONE_LAMP_LIT) {
            dropId = B.REDSTONE_LAMP;
          } else if (blockId === B.OAK_DOOR_OPEN) {
            dropId = B.OAK_DOOR_CLOSED;
          }
          if (dropId > 0 && dropCount > 0) {
            drop = { id: dropId, count: dropCount };
          }
        }
        if (drop && drop.id > 0 && drop.count > 0 && entities && typeof entities.spawnDrop === 'function') {
          entities.spawnDrop(bx + 0.5, by + 0.5, bz + 0.5, drop.id, drop.count);
        } else if (!drop && bInfo && bInfo.minTier >= 1 && !canHarvestBlock(blockId, heldId)) {
          var tierNames = ['', 'Wooden', 'Stone', 'Iron', 'Diamond'];
          var reqTool = bInfo.tool ? (bInfo.tool.charAt(0).toUpperCase() + bInfo.tool.slice(1)) : 'Tool';
          if (typeof this._lastOnActionbar === 'function') {
            this._lastOnActionbar('Requires ' + (tierNames[bInfo.minTier] || 'better') + ' ' + reqTool + ' to harvest ' + (bInfo.name || 'block'));
          }
        }

        // Ore mining XP in Survival
        var oreXP = 0;
        if (blockId === B.COAL_ORE) oreXP = 1;
        else if (blockId === B.REDSTONE_ORE || blockId === B.LAPIS_ORE) oreXP = 3;
        else if (blockId === B.DIAMOND_ORE || blockId === B.EMERALD_ORE || blockId === B.DEEPSLATE_DIAMOND_ORE || blockId === B.DEEPSLATE_EMERALD_ORE) oreXP = 5;
        if (oreXP > 0 && drop) {
          if (entities && typeof entities.spawnXP === 'function') {
            entities.spawnXP(bx + 0.5, by + 0.5, bz + 0.5, oreXP);
          } else {
            this.addXP(oreXP, audio);
          }
        }
      }

      if (this.inventory && held) {
        var hInfo = getItemInfo(held.id);
        if (hInfo && hInfo.durability > 0 && shouldConsumeDurability(held)) {
          var durRes = this.inventory.damageSelectedTool(1);
          if (durRes && durRes.broken) {
            playSound(audio, ['playBreakTool', 'playBreak'], 'break');
          }
        }
      }
      this.addExhaustion(0.025);
    }

    spawnBlockParticles(entities, bx, by, bz, blockId, 10);
    playSound(audio, ['playBreak', 'playDig'], 'break', bInfo ? bInfo.material : null);

    this.miningBlock = null;
    this.miningProgress = 0;
    this.crackStage = -1;
    this.miningSoundTimer = 0;
    this.mineCooldown = this.gameMode === 'creative' ? 0.2 : 0.12;
  };

  Player.prototype._playNoteBlockAt = function(world, entities, audio, bx, by, bz, pitchOverride) {
    if (!world) return false;
    var maxY = (MC.CONST && MC.CONST.CHUNK_Y) ? MC.CONST.CHUNK_Y : 128;
    if (by + 1 < maxY && world.isSolid(bx, by + 1, bz)) return false;
    var meta = getBlockMetaSafe(world, bx, by, bz);
    var pitch = (typeof pitchOverride === 'number') ? ((pitchOverride % 25) + 25) % 25 : (meta & 31);
    var belowId = by > 0 ? world.getBlock(bx, by - 1, bz) : 0;
    var instrument = (typeof world.getNoteBlockInstrument === 'function')
      ? world.getNoteBlockInstrument(belowId)
      : getNoteBlockInstrumentFallback(belowId);
    if (MC.Audio && typeof MC.Audio.playNoteBlock === 'function') {
      MC.Audio.playNoteBlock(pitch, instrument, bx + 0.5, by + 0.5, bz + 0.5);
    } else if (audio && typeof audio.playNoteBlock === 'function') {
      audio.playNoteBlock(pitch, instrument, bx + 0.5, by + 0.5, bz + 0.5);
    }
    spawnNoteParticle(entities, bx + 0.5, by + 1.2, bz + 0.5, pitch);
    return { pitch: pitch, instrument: instrument };
  };

  Player.prototype._updateMiningAndCombat = function(dt, attackDown, attackJustPressed, world, entities, audio) {
    if (this.attackCooldown > 0) this.attackCooldown = Math.max(0, this.attackCooldown - dt);
    if (this.mineCooldown > 0) this.mineCooldown = Math.max(0, this.mineCooldown - dt);

    if (attackJustPressed) {
      if (this._tryAttackMob(entities, audio, world)) {
        this.miningBlock = null;
        this.miningProgress = 0;
        this.crackStage = -1;
        return;
      }
      // Punching a Note Block plays its current note!
      var Bnb = getBlocks();
      if (this.targetHit && this.targetHit.blockId === Bnb.NOTE_BLOCK) {
        this._playNoteBlockAt(world, entities, audio, this.targetHit.x, this.targetHit.y, this.targetHit.z);
        if (this.gameMode === 'survival') {
          this.startSwing();
        }
      }
    }

    if (!attackDown || !this.targetHit) {
      this.miningBlock = null;
      this.miningProgress = 0;
      this.crackStage = -1;
      this.miningSoundTimer = 0;
      if (attackJustPressed && !this.swinging) {
        this.startSwing();
        if (this.combatPolish && typeof this.combatPolish.resetCooldown === 'function') {
          this.combatPolish.resetCooldown(this.inventory ? this.inventory.getSelected() : null);
        }
      }
      return;
    }

    if (this.mineCooldown > 0) return;

    var hit = this.targetHit;
    if (!this.swinging) {
      this.startSwing();
    }

    // Instant break in Creative mode
    if (this.gameMode === 'creative') {
      this._completeBlockBreak(world, entities, audio, hit);
      return;
    }

    if (
      !this.miningBlock ||
      this.miningBlock[0] !== hit.x ||
      this.miningBlock[1] !== hit.y ||
      this.miningBlock[2] !== hit.z
    ) {
      this.miningBlock = [hit.x, hit.y, hit.z];
      this.miningProgress = 0;
      this.crackStage = 0;
      this.miningSoundTimer = 0;
    }

    var held = this.inventory ? this.inventory.getSelected() : null;
    var breakTime = getBreakTime(hit.blockId, held);

    if (!isFinite(breakTime) || breakTime < 0) {
      this.crackStage = -1;
      return;
    }

    if (breakTime === 0) {
      this._completeBlockBreak(world, entities, audio, hit);
      return;
    }

    this.miningProgress += dt / breakTime;
    this.crackStage = (MC.Atmosphere && typeof MC.Atmosphere.getCrackStage === 'function')
      ? MC.Atmosphere.getCrackStage(this.miningProgress)
      : Math.min(9, Math.floor(this.miningProgress * 10));

    this.miningSoundTimer += dt;
    if (this.miningSoundTimer >= 0.22) {
      this.miningSoundTimer -= 0.22;
      var bInfo = getBlockInfo(hit.blockId);
      playSound(audio, ['playDig', 'playStep'], 'dig', bInfo ? bInfo.material : null);
      spawnBlockParticles(entities, hit.x, hit.y, hit.z, hit.blockId, 3);
      if (MC.Atmosphere && MC.Atmosphere.particles && typeof MC.Atmosphere.particles.spawnBurst === 'function') {
        MC.Atmosphere.particles.spawnBurst('block_break', hit.x + 0.5, hit.y + 0.5, hit.z + 0.5, 3, { blockId: hit.blockId });
      }
    }

    if (this.miningProgress >= 1.0) {
      this._completeBlockBreak(world, entities, audio, hit);
    }
  };

  Player.prototype._hasBlockSupport = function(world, blockId, px, py, pz, hit) {
    if (MC.BlockPhysics && typeof MC.BlockPhysics.canPlaceBlock === 'function') {
      var metaCheck = typeof this._computePlacementMeta === 'function'
        ? this._computePlacementMeta(world, blockId, px, py, pz, hit)
        : 0;
      return MC.BlockPhysics.canPlaceBlock(world, blockId, px, py, pz, metaCheck, hit);
    }
    var B = getBlocks();
    if (blockId === B.TORCH || blockId === B.REDSTONE_TORCH) {
      if (hit && hit.ny < 0) return false;
      if (world.isSolid(px, py - 1, pz)) return true;
      if (hit && world.isSolid(hit.x, hit.y, hit.z)) return true;
      return (
        world.isSolid(px + 1, py, pz) ||
        world.isSolid(px - 1, py, pz) ||
        world.isSolid(px, py, pz + 1) ||
        world.isSolid(px, py, pz - 1)
      );
    }
    if (blockId === B.LEVER || blockId === B.STONE_BUTTON) {
      if (hit && world.isSolid(hit.x, hit.y, hit.z)) return true;
      return (
        world.isSolid(px, py - 1, pz) ||
        world.isSolid(px + 1, py, pz) ||
        world.isSolid(px - 1, py, pz) ||
        world.isSolid(px, py, pz + 1) ||
        world.isSolid(px, py, pz - 1)
      );
    }
    if (blockId === B.REDSTONE_WIRE || blockId === B.PRESSURE_PLATE || blockId === B.REPEATER || blockId === B.RAIL || blockId === B.POWERED_RAIL || isCarpetBlock(blockId)) {
      return world.isSolid(px, py - 1, pz);
    }
    if (blockId === B.LANTERN) {
      return world.isSolid(px, py - 1, pz) || world.isSolid(px, py + 1, pz);
    }
    if (blockId === B.NETHER_WART) {
      return world.getBlock(px, py - 1, pz) === B.SOUL_SAND;
    }
    if (blockId === B.BAMBOO) {
      var belowBamboo = world.getBlock(px, py - 1, pz);
      return belowBamboo === B.BAMBOO || world.isSolid(px, py - 1, pz);
    }
    if (blockId === B.WHEAT) {
      return world.getBlock(px, py - 1, pz) === B.FARMLAND;
    }
    if (
      blockId === B.POPPY ||
      blockId === B.DANDELION ||
      blockId === B.TALL_GRASS ||
      blockId === B.SUGAR_CANE ||
      blockId === B.CACTUS
    ) {
      return world.isSolid(px, py - 1, pz);
    }
    if (blockId === B.LADDER) {
      return (
        world.isSolid(px + 1, py, pz) ||
        world.isSolid(px - 1, py, pz) ||
        world.isSolid(px, py, pz + 1) ||
        world.isSolid(px, py, pz - 1)
      );
    }
    return true;
  };

  Player.prototype._computePlacementMeta = function(world, blockId, px, py, pz, hit) {
    var B = getBlocks();
    var playerFacing = getFacingFromYaw(this.yaw);

    // Directional utility blocks face toward the player
    if (
      blockId === B.FURNACE ||
      blockId === B.FURNACE_LIT ||
      blockId === B.CHEST ||
      blockId === B.END_PORTAL_FRAME ||
      blockId === B.ANVIL ||
      blockId === B.ENDER_CHEST ||
      blockId === B.WITHER_SKULL_BLOCK
    ) {
      return oppositeFacing(playerFacing);
    }

    // Campfire: facing toward player + lit bit (4) set by default
    if (blockId === B.CAMPFIRE) {
      return (oppositeFacing(playerFacing) & 3) | 4;
    }

    // Repeater & Comparator: output faces away from player (playerFacing)
    if (blockId === B.REPEATER || blockId === B.COMPARATOR) {
      return playerFacing & 3;
    }

    // Hopper: points into clicked side face (2=north, 3=south, 4=west, 5=east) or down (0)
    if (blockId === B.HOPPER) {
      if (hit && hit.ny === 0) {
        if (hit.nz > 0) return 2; // clicked +Z face -> point -Z (north)
        if (hit.nz < 0) return 3; // clicked -Z face -> point +Z (south)
        if (hit.nx > 0) return 4; // clicked +X face -> point -X (west)
        if (hit.nx < 0) return 5; // clicked -X face -> point +X (east)
      }
      return 0;
    }

    // Pistons, Sticky Pistons, Observers, Dispensers & Droppers: 6-way facing
    if (blockId === B.PISTON || blockId === B.STICKY_PISTON ||
        blockId === B.OBSERVER || blockId === B.DISPENSER || blockId === B.DROPPER) {
      if (this.pitch < -0.85) return 4; // looking down -> +Y (upward)
      if (this.pitch > 0.85) return 5;  // looking up -> -Y (downward)
      return oppositeFacing(playerFacing);
    }

    // Lantern: standing (0) vs hanging (1)
    if (blockId === B.LANTERN) {
      if (hit && hit.ny < 0 && world.isSolid(px, py + 1, pz)) return 1;
      if (!world.isSolid(px, py - 1, pz) && world.isSolid(px, py + 1, pz)) return 1;
      return 0;
    }

    // Oak Trapdoor: hinge facing (0..3), bit 3 (8) = top-half
    if (blockId === B.OAK_TRAPDOOR) {
      var topHalf = false;
      if (hit) {
        if (hit.ny < 0) {
          topHalf = true;
        } else if (hit.ny === 0 && typeof hit.dist === 'number') {
          var eyeT = this.getEyePosition();
          var fwdT = this.getForward();
          var hitYT = eyeT[1] + fwdT[1] * hit.dist;
          if ((hitYT - Math.floor(hitYT)) > 0.5) topHalf = true;
        }
      }
      return (playerFacing & 3) | (topHalf ? 8 : 0);
    }

    // Oak Sign: standing (facing toward player) vs wall-mounted (bit 2 = 4)
    if (blockId === B.OAK_SIGN) {
      if (hit && hit.ny === 0) {
        var wallFacing = 0;
        if (hit.nz > 0) wallFacing = 0;
        else if (hit.nz < 0) wallFacing = 1;
        else if (hit.nx < 0) wallFacing = 2;
        else if (hit.nx > 0) wallFacing = 3;
        return wallFacing | 4;
      }
      return oppositeFacing(playerFacing) & 3;
    }

    // Bamboo: leafy top (1)
    if (blockId === B.BAMBOO) {
      return 1;
    }

    // Stairs: facing = playerFacing; bit 2 (4) = upside-down
    if (blockId === B.OAK_STAIRS || blockId === B.COBBLE_STAIRS) {
      var upsideDown = false;
      if (hit) {
        if (hit.ny < 0) {
          upsideDown = true;
        } else if (hit.ny === 0 && typeof hit.dist === 'number') {
          var eye = this.getEyePosition();
          var fwd = this.getForward();
          var hitY = eye[1] + fwd[1] * hit.dist;
          var fracY = hitY - Math.floor(hitY);
          if (fracY > 0.5) upsideDown = true;
        }
      }
      return playerFacing | (upsideDown ? 4 : 0);
    }

    // 2-block Doors: lower half has facing in bits 0..1, bit 2 = 0 (upper placed separately with | 4)
    if (blockId === B.OAK_DOOR_CLOSED || blockId === B.OAK_DOOR_OPEN) {
      return playerFacing;
    }

    // Wall vs Floor Torches & Redstone Torches
    if (blockId === B.TORCH || blockId === B.REDSTONE_TORCH) {
      return getWallMountMeta(world, px, py, pz, hit, false);
    }

    // Lever & Stone Button mount in bits 0..2, unpowered (bit 3 = 0)
    if (blockId === B.LEVER || blockId === B.STONE_BUTTON) {
      return getWallMountMeta(world, px, py, pz, hit, blockId === B.LEVER);
    }

    // Ladder facing in bits 0..1
    if (blockId === B.LADDER) {
      if (hit) {
        if (hit.nz > 0) return 0; // +Z
        if (hit.nz < 0) return 1; // -Z
        if (hit.nx < 0) return 2; // -X
        if (hit.nx > 0) return 3; // +X
      }
      if (world.isSolid(px, py, pz - 1)) return 0;
      if (world.isSolid(px, py, pz + 1)) return 1;
      if (world.isSolid(px + 1, py, pz)) return 2;
      if (world.isSolid(px - 1, py, pz)) return 3;
      return playerFacing;
    }

    return 0;
  };

  Player.prototype._countBookshelves = function(world, tx, ty, tz) {
    if (!world) return 0;
    var B = getBlocks();
    var count = 0;
    for (var dx = -2; dx <= 2; dx++) {
      for (var dz = -2; dz <= 2; dz++) {
        if (dx === 0 && dz === 0) continue;
        if (Math.abs(dx) < 2 && Math.abs(dz) < 2) continue;
        for (var dy = 0; dy <= 1; dy++) {
          if (world.getBlock(tx + dx, ty + dy, tz + dz) === B.BOOKSHELF) {
            count++;
            if (count >= 15) return 15;
          }
        }
      }
    }
    return count;
  };

  Player.prototype._tryActivateEndPortal = function(world, fx, fy, fz) {
    if (!world) return false;
    if (typeof world.tryActivateEndPortal === 'function') {
      if (world.tryActivateEndPortal(fx, fy, fz)) return true;
    }
    var B = getBlocks();
    // Test candidate 3x3 interior centers (cx, cz) whose 12-block frame ring includes (fx, fz)
    for (var cx = fx - 2; cx <= fx + 2; cx++) {
      for (var cz = fz - 2; cz <= fz + 2; cz++) {
        var rdx = Math.abs(fx - cx);
        var rdz = Math.abs(fz - cz);
        if (!((rdx === 2 && rdz <= 1) || (rdz === 2 && rdx <= 1))) continue;

        var valid = true;
        for (var i = -1; i <= 1 && valid; i++) {
          var ring = [
            [cx + i, cz - 2],
            [cx + i, cz + 2],
            [cx - 2, cz + i],
            [cx + 2, cz + i]
          ];
          for (var r = 0; r < 4; r++) {
            var rx = ring[r][0], rz = ring[r][1];
            if (world.getBlock(rx, fy, rz) !== B.END_PORTAL_FRAME || (getBlockMetaSafe(world, rx, fy, rz) & 4) === 0) {
              valid = false;
              break;
            }
          }
        }
        if (valid) {
          for (var ix = -1; ix <= 1; ix++) {
            for (var iz = -1; iz <= 1; iz++) {
              setBlockWithMeta(world, cx + ix, fy, cz + iz, B.END_PORTAL, 0);
            }
          }
          return true;
        }
      }
    }
    return false;
  };

  Player.prototype._isDrinkableId = function(id, info) {
    var I = getItems();
    if (!id) return false;
    if (id === (I.MILK_BUCKET || 319) || id === (I.WATER_BOTTLE || 309)) return true;
    if (id >= 309 && id <= 319) return true;
    if (info && (info.drinkable || info.potion || info.clearsEffects)) return true;
    return false;
  };

  Player.prototype._canDrinkHeld = function() {
    var held = this.inventory ? this.inventory.getSelected() : null;
    if (!held || !held.id) return false;
    var hInfo = getItemInfo(held.id);
    return this._isDrinkableId(held.id, hInfo);
  };

  Player.prototype._finishDrinking = function(held, hInfo, entities, audio) {
    var I = getItems();
    var itemId = held.id;
    var isMilk = (itemId === (I.MILK_BUCKET || 319) || (hInfo && hInfo.clearsEffects));

    if (isMilk) {
      this.clearEffects();
      if (this.gameMode === 'survival' && this.inventory) {
        if (held.count <= 1) {
          this.inventory.setSlot(this.inventory.selectedSlot, { id: I.BUCKET || 139, count: 1 });
        } else {
          this.inventory.consumeSelected(1);
          var leftM = this.inventory.addItem(I.BUCKET || 139, 1);
          if (leftM > 0 && entities && typeof entities.spawnDrop === 'function') {
            entities.spawnDrop(this.x, this.y + 0.5, this.z, I.BUCKET || 139, leftM);
          }
        }
      }
    } else {
      var fallback = POTION_FALLBACK_EFFECTS[itemId] || null;
      var potEffect = (hInfo && hInfo.potion && hInfo.potion !== 'awkward') ? hInfo.potion : (fallback ? fallback.potion : null);
      if (potEffect) {
        var dur = (hInfo && typeof hInfo.duration === 'number') ? hInfo.duration : (fallback ? fallback.duration : 180);
        var amp = (hInfo && typeof hInfo.amp === 'number') ? hInfo.amp : (fallback ? fallback.amp : 1);
        this.applyEffect(potEffect, dur, amp);
      }
      if (this.gameMode === 'survival' && this.inventory) {
        var bottleId = I.GLASS_BOTTLE || 308;
        if (held.count <= 1) {
          this.inventory.setSlot(this.inventory.selectedSlot, { id: bottleId, count: 1 });
        } else {
          this.inventory.consumeSelected(1);
          var leftB = this.inventory.addItem(bottleId, 1);
          if (leftB > 0 && entities && typeof entities.spawnDrop === 'function') {
            entities.spawnDrop(this.x, this.y + 0.5, this.z, bottleId, leftB);
          }
        }
      }
    }

    playSound(audio, ['playDrink', 'playBurp', 'playEat'], 'drink');
    this.startSwing();
    this.eatingTimer = 0;
    this.isEating = false;
    this.isDrinking = false;
    this.eatingItemId = 0;
    this._eatCrunchTimer = 0;
    this._eatHeldManual = false;
    this.placeCooldown = 0.35;
    return { action: 'drink', itemId: itemId, clearedEffects: isMilk };
  };

  Player.prototype._canEatHeld = function() {
    var I = getItems();
    var held = this.inventory ? this.inventory.getSelected() : null;
    if (!held || !held.id) return false;
    var hInfo = getItemInfo(held.id);
    if (!hInfo || !(hInfo.food > 0)) return false;
    var isGolden = (held.id === I.GOLDEN_APPLE || !!hInfo.golden);
    if (this.gameMode !== 'survival' && !isGolden) return false;
    return isGolden || this.hunger < this.maxHunger;
  };

  Player.prototype._finishEating = function(held, hInfo, entities, audio) {
    var I = getItems();
    var isGolden = (held.id === I.GOLDEN_APPLE || !!hInfo.golden);
    this.hunger = Math.min(this.maxHunger, this.hunger + hInfo.food);
    var satVal = (typeof hInfo.saturation === 'number' && hInfo.saturation > 0)
      ? hInfo.saturation
      : ((typeof hInfo.sat === 'number' && hInfo.sat > 0) ? hInfo.sat : (hInfo.food * 0.6));
    this.saturation = Math.min(this.hunger, this.saturation + satVal);

    if (isGolden) {
      this.absorptionHp = Math.max(this.absorptionHp, 4);
      this.regenTimer = Math.max(this.regenTimer, 10.0);
      this._regenEffectTick = 0;
      this.applyEffect('absorption', 120, 1);
      this.applyEffect('regeneration', 10, 1);
    }

    if (this.gameMode === 'survival' && this.inventory) {
      this.inventory.consumeSelected(1);
    }

    var eye = this.getEyePosition();
    var fwd = this.getForward();
    spawnEffectParticles(entities, eye[0] + fwd[0] * 0.55, eye[1] - 0.15, eye[2] + fwd[2] * 0.55, 'crumb', 8, held.id);
    playSound(audio, ['playBurp', 'playEat'], 'burp');
    this.startSwing();
    this.eatingTimer = 0;
    this.isEating = false;
    this.eatingItemId = 0;
    this._eatCrunchTimer = 0;
    this._eatHeldManual = false;
    this.placeCooldown = 0.35;
    emitAdvancement('food_eaten', { id: held.id, itemId: held.id, golden: isGolden });
    return { action: 'eat', itemId: held.id, golden: isGolden };
  };

  Player.prototype._raycastBoat = function(entities, maxDist) {
    if (!entities) return null;
    var eye = this.getEyePosition();
    var fwd = this.getForward();
    if (typeof entities.raycastBoat === 'function') {
      return entities.raycastBoat(eye, fwd, maxDist);
    }
    var boats = entities.boats;
    if (!Array.isArray(boats) || boats.length === 0) return null;
    var best = null;
    var bestDist = maxDist;
    for (var i = 0; i < boats.length; i++) {
      var b = boats[i];
      if (!b || b.dead) continue;
      var dx = b.x - eye[0];
      var dy = (b.y + 0.35) - eye[1];
      var dz = b.z - eye[2];
      var proj = dx * fwd[0] + dy * fwd[1] + dz * fwd[2];
      if (proj < 0 || proj > bestDist) continue;
      var perpSq = (dx * dx + dy * dy + dz * dz) - proj * proj;
      if (perpSq <= 0.85 * 0.85) {
        bestDist = proj;
        best = { boat: b, dist: proj };
      }
    }
    return best;
  };

  Player.prototype._raycastMinecart = function(entities, maxDist) {
    if (!entities) return null;
    var eye = this.getEyePosition();
    var fwd = this.getForward();
    if (typeof entities.raycastMinecart === 'function') {
      var res = entities.raycastMinecart(eye, fwd, maxDist);
      if (res) {
        return res.minecart ? res : { minecart: res.cart || res, dist: res.dist || 0 };
      }
      return null;
    }
    var carts = entities.minecarts;
    if (!Array.isArray(carts) || carts.length === 0) return null;
    var best = null;
    var bestDist = maxDist;
    for (var i = 0; i < carts.length; i++) {
      var c = carts[i];
      if (!c || c.dead) continue;
      var dx = c.x - eye[0];
      var dy = (c.y + 0.4) - eye[1];
      var dz = c.z - eye[2];
      var proj = dx * fwd[0] + dy * fwd[1] + dz * fwd[2];
      if (proj < 0 || proj > bestDist) continue;
      var perpSq = (dx * dx + dy * dy + dz * dz) - proj * proj;
      if (perpSq <= 0.75 * 0.75) {
        bestDist = proj;
        best = { minecart: c, dist: proj };
      }
    }
    return best;
  };

  Player.prototype._tryInteractEntity = function(world, entities, audio, callbacks, blockDist) {
    if (!entities) return null;
    var I = getItems();
    var held = this.inventory ? this.inventory.getSelected() : null;
    var heldId = held ? held.id : 0;
    var maxReach = Math.min(MOB_REACH, blockDist !== undefined ? blockDist : MOB_REACH);

    // Check rideable Minecarts first
    var cartHit = this._raycastMinecart(entities, maxReach);
    if (cartHit && cartHit.minecart && !this.ridingMinecart && !this.ridingBoat) {
      var cart = cartHit.minecart;
      this.ridingMinecart = cart;
      cart.rider = this;
      this._minecartDist = 0;
      this._minecartAdvEmitted = false;
      this.gliding = false;
      this.x = cart.x;
      this.y = cart.y + 0.35;
      this.z = cart.z;
      this.vx = cart.vx || 0;
      this.vy = 0;
      this.vz = cart.vz || 0;
      this.fallDistance = 0;
      this.placeCooldown = 0.3;
      playSound(audio, ['playClick'], 'click');
      return { action: 'mountMinecart', minecart: cart };
    }

    // Check rideable Boats
    var boatHit = this._raycastBoat(entities, maxReach);
    if (boatHit && boatHit.boat && !this.ridingBoat && !this.ridingMinecart) {
      var boat = boatHit.boat;
      this.ridingBoat = boat;
      boat.rider = this;
      this.gliding = false;
      this.x = boat.x;
      this.y = boat.y + 0.35;
      this.z = boat.z;
      this.vx = 0;
      this.vy = 0;
      this.vz = 0;
      this.fallDistance = 0;
      this.placeCooldown = 0.3;
      playSound(audio, ['playClick', 'playSplash'], 'click');
      return { action: 'mountBoat', boat: boat };
    }

    if (typeof entities.raycastMob !== 'function') return null;
    var eye = this.getEyePosition();
    var fwd = this.getForward();
    var mHit = entities.raycastMob(eye, fwd, maxReach);
    if (!mHit) return null;

    var mob = mHit.mob || mHit;
    if (!mob || mob.dead) return null;

    // Guest-managed multiplayer: forward mob interactions to authoritative host
    if (mob.netId && MC.MPEntitiesPvP && typeof MC.MPEntitiesPvP.isGuestManaged === 'function' && MC.MPEntitiesPvP.isGuestManaged()) {
      var mpAction = 'interact';
      if (heldId === (I.NAME_TAG || 333) && held && held.customName && String(held.customName).trim().length > 0) {
        mpAction = 'name';
      } else if (mob.type === 'cow' && !mob.isBaby && heldId === (I.BUCKET || 139)) {
        mpAction = 'milk';
      } else if (mob.type === 'villager') {
        mpAction = 'trade';
      } else if (mob.type === 'sheep' && !mob.sheared && heldId === (I.SHEARS || 184)) {
        mpAction = 'shear';
      } else if (mob.type === 'wolf' && !mob.tamed && heldId === (I.BONE || 152)) {
        mpAction = 'tame';
      } else if (mob.type === 'wolf' && mob.tamed && !heldId) {
        mpAction = 'sit';
      } else if (heldId === (I.WHEAT || 158) || heldId === (I.CARROT || 168) || heldId === (I.WHEAT_SEEDS || 157)) {
        mpAction = 'breed';
      }
      MC.MPEntitiesPvP.sendMobInteract(mob.netId, mpAction, heldId, {
        customName: held && held.customName ? String(held.customName) : undefined
      });
      if (mpAction === 'trade' && callbacks && typeof callbacks.onOpenTrading === 'function') {
        callbacks.onOpenTrading(mob);
      }
      this.startSwing();
      this.placeCooldown = 0.25;
      return { action: 'mpMobInteract', mob: mob, intentAction: mpAction };
    }

    // 0. Name Tag: right-clicking any mob with a renamed Name Tag applies persistent customName
    if (heldId === (I.NAME_TAG || 333) && held && held.customName && String(held.customName).trim().length > 0) {
      mob.customName = String(held.customName).trim().slice(0, 28);
      if (this.gameMode === 'survival' && this.inventory) {
        this.inventory.consumeSelected(1);
      }
      this.startSwing();
      playSound(audio, ['playClick', 'playPop'], 'click');
      this.placeCooldown = 0.25;
      return { action: 'nameMob', mob: mob, customName: mob.customName };
    }

    // 0.5. Milking a Cow with an empty Bucket -> MILK_BUCKET
    if (mob.type === 'cow' && !mob.isBaby && heldId === (I.BUCKET || 139)) {
      var milkId = I.MILK_BUCKET || 319;
      if (this.gameMode === 'survival' && this.inventory) {
        if (held.count <= 1) {
          this.inventory.setSlot(this.inventory.selectedSlot, { id: milkId, count: 1 });
        } else {
          this.inventory.consumeSelected(1);
          var leftMilk = this.inventory.addItem(milkId, 1);
          if (leftMilk > 0 && typeof entities.spawnDrop === 'function') {
            entities.spawnDrop(this.x, this.y + 0.5, this.z, milkId, leftMilk);
          }
        }
      } else if (this.inventory && !this.inventory.hasItem(milkId, 1)) {
        this.inventory.addItem(milkId, 1);
      }
      this.startSwing();
      playSound(audio, ['playDrink', 'playSplash', 'playClick'], 'milk');
      this.placeCooldown = 0.3;
      return { action: 'milkCow', mob: mob, itemId: milkId };
    }

    // 1. Villager trading
    if (mob.type === 'villager') {
      if (callbacks && typeof callbacks.onOpenTrading === 'function') {
        callbacks.onOpenTrading(mob);
      } else if (callbacks && typeof callbacks.onOpenUI === 'function') {
        callbacks.onOpenUI('trading', { mob: mob, villager: mob });
      }
      if (audio && typeof audio.playMobSound === 'function') {
        audio.playMobSound('villager', 'ambient', mob.x, mob.y, mob.z);
      }
      this.placeCooldown = 0.3;
      return { action: 'openTrading', mob: mob };
    }

    // 2. Wolf taming, healing & sit toggle
    if (mob.type === 'wolf') {
      if (!mob.tamed && heldId === I.BONE) {
        if (this.gameMode === 'survival' && this.inventory) {
          this.inventory.consumeSelected(1);
        }
        var tamedNow = false;
        if (typeof entities.tameWolf === 'function') {
          tamedNow = !!entities.tameWolf(mob, this, audio);
        } else {
          mob._tameTries = (mob._tameTries || 0) + 1;
          if (Math.random() < 0.5 || mob._tameTries >= 2) {
            mob.tamed = true;
            mob.owner = this;
            mob.angry = false;
            mob.sitting = false;
            mob.maxHp = Math.max(mob.maxHp || 8, 20);
            mob.hp = mob.maxHp;
            tamedNow = true;
          }
        }
        if (tamedNow) {
          spawnEffectParticles(entities, mob.x, mob.y + 0.7, mob.z, 'heart', 8);
          playSound(audio, ['playBreedHearts', 'playPop'], 'hearts');
          emitAdvancement('tame_wolf');
          emitAdvancement('animal_tamed', { type: mob.type || 'wolf' });
        } else {
          playSound(audio, ['playClick'], 'click');
        }
        this.startSwing();
        this.placeCooldown = 0.28;
        return { action: 'tameWolf', mob: mob, tamed: tamedNow };
      }

      if (mob.tamed) {
        var heldDyeInfo = heldId ? getItemInfo(heldId) : null;
        if (heldDyeInfo && heldDyeInfo.dye) {
          mob.collarColor = heldDyeInfo.dye;
          if (this.gameMode === 'survival' && this.inventory) {
            this.inventory.consumeSelected(1);
          }
          playSound(audio, ['playClick'], 'click');
          this.startSwing();
          this.placeCooldown = 0.25;
          return { action: 'dyeWolfCollar', mob: mob, color: heldDyeInfo.dye };
        }
        if (isMeatItem(heldId) && mob.hp < (mob.maxHp || 20)) {
          mob.hp = Math.min(mob.maxHp || 20, mob.hp + 4);
          if (this.gameMode === 'survival' && this.inventory) {
            this.inventory.consumeSelected(1);
          }
          spawnEffectParticles(entities, mob.x, mob.y + 0.7, mob.z, 'heart', 5);
          playSound(audio, ['playBreedHearts', 'playEatCrunch'], 'hearts');
          this.startSwing();
          this.placeCooldown = 0.28;
          return { action: 'healWolf', mob: mob };
        }
        mob.sitting = !mob.sitting;
        this.startSwing();
        playSound(audio, ['playClick'], 'click');
        this.placeCooldown = 0.25;
        return { action: 'toggleWolfSit', mob: mob, sitting: !!mob.sitting };
      }
    }

    // 2.5. Dye Sheep wool & Saddle Pig
    var dyeInfo = heldId ? getItemInfo(heldId) : null;
    if (mob.type === 'sheep' && dyeInfo && dyeInfo.dye) {
      mob.woolColor = dyeInfo.dye;
      if (this.gameMode === 'survival' && this.inventory) {
        this.inventory.consumeSelected(1);
      }
      playSound(audio, ['playPop', 'playClick'], 'pop');
      this.startSwing();
      this.placeCooldown = 0.25;
      return { action: 'dyeSheep', mob: mob, color: dyeInfo.dye };
    }
    if (mob.type === 'pig' && !mob.isBaby && heldId === (I.SADDLE || 332) && !mob.saddled) {
      mob.saddled = true;
      if (this.gameMode === 'survival' && this.inventory) {
        this.inventory.consumeSelected(1);
      }
      playSound(audio, ['playClick'], 'click');
      this.startSwing();
      this.placeCooldown = 0.25;
      return { action: 'saddlePig', mob: mob };
    }

    // 3. Breeding passive animals (Cow/Sheep=Wheat, Pig/Rabbit=Carrot, Chicken=Wheat Seeds)
    var breedFood = getBreedingFoodForMob(mob.type);
    if (breedFood && heldId === breedFood && !mob.isBaby && !(mob.breedCooldown > 0)) {
      if (this.gameMode === 'survival' && this.inventory) {
        this.inventory.consumeSelected(1);
      }
      if (typeof entities.feedAnimal === 'function') {
        entities.feedAnimal(mob, heldId, this, audio);
      } else {
        mob.inLove = true;
        mob.loveTimer = 20.0;
        spawnEffectParticles(entities, mob.x, mob.y + (mob.height || 0.9), mob.z, 'heart', 7);
        playSound(audio, ['playBreedHearts', 'playPop'], 'hearts');

        // Pair with nearby loving partner of same species
        if (Array.isArray(entities.mobs)) {
          for (var k = 0; k < entities.mobs.length; k++) {
            var partner = entities.mobs[k];
            if (!partner || partner === mob || partner.dead || partner.type !== mob.type || partner.isBaby || !partner.inLove) {
              continue;
            }
            var pdx = partner.x - mob.x;
            var pdy = partner.y - mob.y;
            var pdz = partner.z - mob.z;
            if (pdx * pdx + pdy * pdy + pdz * pdz <= 64) {
              mob.inLove = false;
              mob.loveTimer = 0;
              mob.breedCooldown = 60;
              partner.inLove = false;
              partner.loveTimer = 0;
              partner.breedCooldown = 60;
              var bx = (mob.x + partner.x) * 0.5;
              var by = Math.max(mob.y, partner.y);
              var bz = (mob.z + partner.z) * 0.5;
              if (typeof entities.spawnMob === 'function') {
                entities.spawnMob(mob.type, bx, by, bz, { isBaby: true });
              }
              if (typeof entities.spawnXP === 'function') {
                entities.spawnXP(bx, by + 0.5, bz, 3);
              } else {
                this.addXP(3, audio);
              }
              break;
            }
          }
        }
      }
      this.startSwing();
      this.placeCooldown = 0.3;
      emitAdvancement('breed_animal', { type: mob.type });
      emitAdvancement('animal_bred', { type: mob.type });
      return { action: 'breed', mob: mob, itemId: heldId };
    }

    return null;
  };

  Player.prototype._canDrawBow = function() {
    var I = getItems();
    var held = this.inventory ? this.inventory.getSelected() : null;
    if (!held || held.id !== I.BOW) return false;
    if (this.gameMode === 'creative') return true;
    return !!(this.inventory && typeof this.inventory.hasItem === 'function' && this.inventory.hasItem(I.ARROW, 1));
  };

  Player.prototype._releaseBow = function(entities, audio) {
    var I = getItems();
    var charge = this.bowCharge;
    var wasDrawing = this.bowDrawing;
    this.bowDrawing = false;
    this.bowCharge = 0;
    this._bowHeldManual = false;

    if (!wasDrawing || charge < 0.15) return null;
    if (!this._canDrawBow()) return null;

    var heldBow = this.inventory ? this.inventory.getSelected() : null;
    var powerLvl = getEnchantLevel(heldBow, 'power');
    var hasInfinity = getEnchantLevel(heldBow, 'infinity') > 0;
    var shot = (MC.CombatAI && typeof MC.CombatAI.computeBowShot === 'function')
      ? MC.CombatAI.computeBowShot(charge, powerLvl, hasInfinity)
      : { fired: true, speed: 16 + 24 * charge, damage: Math.round(powerLvl > 0 ? (2 + 7 * charge) * (1 + 0.25 * (powerLvl + 1)) : (2 + 7 * charge)), isCrit: charge >= 0.99, pickupable: !hasInfinity };
    var eye = this.getEyePosition();
    var fwd = this.getForward();
    var speed = shot.speed;
    var dmg = shot.damage;

    if (entities && typeof entities.spawnPlayerArrow === 'function') {
      var firedArrow = entities.spawnPlayerArrow(eye, fwd, speed, dmg);
      if (firedArrow) {
        firedArrow.isCrit = !!shot.isCrit;
        firedArrow.critTrail = !!shot.isCrit;
        firedArrow.pickupable = !!shot.pickupable;
      }
    }

    playSound(audio, ['playBowRelease', 'playBowShoot'], 'bow');
    emitAdvancement('shoot_bow');

    if (this.gameMode === 'survival' && this.inventory) {
      if (!hasInfinity) this.inventory.removeItem(I.ARROW, 1);
      if (shouldConsumeDurability(heldBow)) {
        var bowRes = this.inventory.damageSelectedTool(1);
        if (bowRes && bowRes.broken) {
          playSound(audio, ['playBreakTool', 'playBreak'], 'break');
        }
      }
    }

    this.startSwing();
    this.placeCooldown = 0.2;
    return { action: 'fireArrow', charge: charge, speed: speed, damage: dmg };
  };

  Player.prototype._getShieldBlockContext = function(hit) {
    var I = getItems();
    var B = getBlocks();
    var heldSel = this.inventory ? this.inventory.getSelected() : null;
    var offhandSel = (this.inventory && typeof this.inventory.getOffhand === 'function')
      ? this.inventory.getOffhand()
      : (this.inventory ? this.inventory.offhand : null);
    var targetingInteractive = !!(hit && !this.sneaking && isInteractiveBlock(hit.blockId));

    if (heldSel && heldSel.id === I.SHIELD) {
      return { canBlock: !targetingInteractive, hasShield: true, hand: 'main', slot: heldSel };
    }
    if (offhandSel && offhandSel.id === I.SHIELD) {
      var holdingBow = !!(heldSel && heldSel.id === I.BOW);
      var canDrink = this._canDrinkHeld();
      var canEat = this._canEatHeld();
      var heldId = heldSel ? (heldSel.id || 0) : 0;
      var hInfo = heldId ? getBlockInfo(heldId) : null;
      var heldIsPlaceableBlock = !!(heldId > 0 && ((hInfo && hInfo.isBlock) || isBlockId(heldId)));
      var heldUsesOnBlock = !!(hit && (
        heldId === I.BUCKET || heldId === I.WATER_BUCKET || heldId === I.LAVA_BUCKET ||
        heldId === I.FLINT_AND_STEEL || heldId === I.BONE_MEAL || heldId === I.WHEAT_SEEDS ||
        heldId === I.NETHER_WART_ITEM || heldId === I.REDSTONE_DUST || heldId === I.OAK_BOAT ||
        heldId === I.MINECART || heldId === I.LILY_PAD_ITEM || heldId === I.EYE_OF_ENDER ||
        (hit.blockId === B.DIRT || hit.blockId === B.GRASS ? (heldId >= I.WOOD_HOE && heldId <= I.DIAMOND_HOE) : false)
      ));
      var canBlockOffhand = !targetingInteractive && !holdingBow && !canEat && !canDrink &&
        !(hit && heldIsPlaceableBlock) && !heldUsesOnBlock;
      return { canBlock: canBlockOffhand, hasShield: true, hand: 'offhand', slot: offhandSel };
    }
    return { canBlock: false, hasShield: false, hand: null, slot: null };
  };

  Player.prototype.onRightClickDown = function(world, entities, audio, callbacks) {
    if (this.dead) return null;
    var I = getItems();
    var hit = this.targetHit || (world ? this.raycastBlock(world, this.getReach()) : null);
    var targetingInteractive = !!(hit && !this.sneaking && isInteractiveBlock(hit.blockId));
    var held = this.inventory ? this.inventory.getSelected() : null;

    if (this._canDrawBow() && !targetingInteractive) {
      this.bowDrawing = true;
      this._bowHeldManual = true;
      return { action: 'bowDraw' };
    }
    var shieldCtx = this._getShieldBlockContext(hit);
    if (shieldCtx.canBlock) {
      // Allow entity interaction (e.g. Villager trade, Wolf tame/sit) before raising offhand shield
      if (shieldCtx.hand === 'offhand' && entities) {
        var entResShield = this._tryInteractEntity(world, entities, audio, callbacks, hit ? hit.dist : MOB_REACH);
        if (entResShield) return entResShield;
      }
      var disabled = !!(this.combatPolish && typeof this.combatPolish.isShieldDisabled === 'function' && this.combatPolish.isShieldDisabled());
      if (!disabled) {
        this.isBlocking = true;
        this.blockingHand = shieldCtx.hand;
        this._shieldHeldManual = true;
        if (this.combatPolish && typeof this.combatPolish.setShieldInput === 'function') {
          this.combatPolish.setShieldInput(true, true);
        }
        return { action: 'shieldBlock', hand: shieldCtx.hand };
      }
    }
    if (this._canDrinkHeld() && !targetingInteractive) {
      this._eatHeldManual = true;
      this.isEating = true;
      this.isDrinking = true;
      this.eatingItemId = held.id;
      return { action: 'drinkStart', itemId: held.id };
    }
    if (this._canEatHeld() && !targetingInteractive) {
      // Allow entity interaction (e.g., feeding Carrot to Pig or Meat to Wolf) before starting to eat
      var entRes = this._tryInteractEntity(world, entities, audio, callbacks, hit ? hit.dist : MOB_REACH);
      if (entRes) return entRes;
      this._eatHeldManual = true;
      this.isEating = true;
      this.isDrinking = false;
      this.eatingItemId = held.id;
      return { action: 'eatStart', itemId: held.id };
    }
    return this.interact(world, entities, audio, callbacks);
  };

  Player.prototype.onRightClickUp = function(world, entities, audio, callbacks) {
    this._bowHeldManual = false;
    this._shieldHeldManual = false;
    this.isBlocking = false;
    this.blockingHand = null;
    this._eatHeldManual = false;
    if (this.isEating) {
      this.eatingTimer = 0;
      this.isEating = false;
      this.isDrinking = false;
      this.eatingItemId = 0;
      this._eatCrunchTimer = 0;
    }
    if (this.bowDrawing) {
      return this._releaseBow(entities, audio);
    }
    return null;
  };

  Player.prototype.interact = function(world, entities, audio, callbacks) {
    var B = getBlocks();
    var I = getItems();
    var hit = this.targetHit || (world ? this.raycastBlock(world, this.getReach()) : null);
    var held = this.inventory ? this.inventory.getSelected() : null;
    var heldId = held ? held.id : 0;

    // 0. Entity right-click interactions (Villager trading, Wolf tame/sit, Animal breeding, Boat mounting)
    if (entities) {
      var entRes = this._tryInteractEntity(world, entities, audio, callbacks, hit ? hit.dist : MOB_REACH);
      if (entRes) return entRes;
    }

    // 1. Block interactions (bypassed when sneaking so player can place on top of utility blocks)
    if (hit && !this.sneaking) {
      if (hit.blockId === B.CRAFTING_TABLE) {
        if (callbacks && typeof callbacks.onOpenUI === 'function') {
          callbacks.onOpenUI('crafting', { x: hit.x, y: hit.y, z: hit.z });
        }
        this.placeCooldown = 0.25;
        return { action: 'openUI', ui: 'crafting', pos: [hit.x, hit.y, hit.z] };
      }

      if (hit.blockId === B.FURNACE || hit.blockId === B.FURNACE_LIT) {
        var fe = world.getBlockEntity ? world.getBlockEntity(hit.x, hit.y, hit.z) : null;
        if (!fe && MC.Furnace) {
          fe = MC.Furnace.create();
          if (world.setBlockEntity) world.setBlockEntity(hit.x, hit.y, hit.z, fe);
        }
        if (callbacks && typeof callbacks.onOpenUI === 'function') {
          callbacks.onOpenUI('furnace', { x: hit.x, y: hit.y, z: hit.z, entity: fe });
        }
        this.placeCooldown = 0.25;
        return { action: 'openUI', ui: 'furnace', pos: [hit.x, hit.y, hit.z], entity: fe };
      }

      if (hit.blockId === B.CHEST) {
        var ce = world.getBlockEntity ? world.getBlockEntity(hit.x, hit.y, hit.z) : null;
        if (!ce && MC.Chest) {
          ce = MC.Chest.create();
          if (world.setBlockEntity) world.setBlockEntity(hit.x, hit.y, hit.z, ce);
        }
        playSound(audio, ['playChestOpen', 'playClick'], 'chest_open', true);
        if (callbacks && typeof callbacks.onOpenUI === 'function') {
          callbacks.onOpenUI('chest', { x: hit.x, y: hit.y, z: hit.z, entity: ce });
        }
        this.placeCooldown = 0.25;
        return { action: 'openUI', ui: 'chest', pos: [hit.x, hit.y, hit.z], entity: ce };
      }

      // Enchanting Table
      if (hit.blockId === B.ENCHANTING_TABLE) {
        var power = this._countBookshelves(world, hit.x, hit.y, hit.z);
        if (callbacks && typeof callbacks.onOpenEnchanting === 'function') {
          callbacks.onOpenEnchanting(hit.x, hit.y, hit.z, power);
        } else if (callbacks && typeof callbacks.onOpenUI === 'function') {
          callbacks.onOpenUI('enchanting', { x: hit.x, y: hit.y, z: hit.z, bookshelfPower: power });
        }
        this.placeCooldown = 0.25;
        return { action: 'openUI', ui: 'enchanting', pos: [hit.x, hit.y, hit.z], bookshelfPower: power };
      }

      // Lever toggle (meta bit 3 = powered)
      if (hit.blockId === B.LEVER) {
        var levMeta = getBlockMetaSafe(world, hit.x, hit.y, hit.z);
        var nextLevMeta = levMeta ^ 8;
        setBlockWithMeta(world, hit.x, hit.y, hit.z, B.LEVER, nextLevMeta);
        notifyRedstone(world, hit.x, hit.y, hit.z);
        this.startSwing();
        playSound(audio, ['playRedstoneClick', 'playClick'], 'click', !!(nextLevMeta & 8));
        this.placeCooldown = 0.22;
        return { action: 'toggleLever', pos: [hit.x, hit.y, hit.z], powered: !!(nextLevMeta & 8) };
      }

      // Stone Button press (meta bit 3 = pressed, releases after 1.0s)
      if (hit.blockId === B.STONE_BUTTON) {
        var btnMeta = getBlockMetaSafe(world, hit.x, hit.y, hit.z);
        if ((btnMeta & 8) === 0) {
          setBlockWithMeta(world, hit.x, hit.y, hit.z, B.STONE_BUTTON, btnMeta | 8);
          notifyRedstone(world, hit.x, hit.y, hit.z);
          this._pressedButtons.push({ x: hit.x, y: hit.y, z: hit.z, timer: 1.0 });
          this.startSwing();
          playSound(audio, ['playRedstoneClick', 'playClick'], 'click', true);
        }
        this.placeCooldown = 0.25;
        return { action: 'pressButton', pos: [hit.x, hit.y, hit.z] };
      }

      // 2-block Oak Door toggle (OAK_DOOR_CLOSED <-> OAK_DOOR_OPEN, sync both halves!)
      if (hit.blockId === B.OAK_DOOR_CLOSED || hit.blockId === B.OAK_DOOR_OPEN) {
        var nextDoor = (hit.blockId === B.OAK_DOOR_CLOSED) ? B.OAK_DOOR_OPEN : B.OAK_DOOR_CLOSED;
        var doorMeta = getBlockMetaSafe(world, hit.x, hit.y, hit.z);
        setBlockWithMeta(world, hit.x, hit.y, hit.z, nextDoor, doorMeta);
        var otherY = (doorMeta & 4) ? (hit.y - 1) : (hit.y + 1);
        var otherId = world.getBlock(hit.x, otherY, hit.z);
        if (otherId === B.OAK_DOOR_CLOSED || otherId === B.OAK_DOOR_OPEN) {
          var otherMeta = getBlockMetaSafe(world, hit.x, otherY, hit.z);
          setBlockWithMeta(world, hit.x, otherY, hit.z, nextDoor, otherMeta);
        }
        this.startSwing();
        playSound(audio, ['playDoor', 'playPlace'], 'door');
        this.placeCooldown = 0.25;
        return { action: 'toggleDoor', pos: [hit.x, hit.y, hit.z], open: nextDoor === B.OAK_DOOR_OPEN };
      }

      // End Portal Frame: insert Eye of Ender (meta & 4) & activate 3x3 End Portal when complete
      if (hit.blockId === B.END_PORTAL_FRAME && heldId === I.EYE_OF_ENDER) {
        var frameMeta = getBlockMetaSafe(world, hit.x, hit.y, hit.z);
        if ((frameMeta & 4) === 0) {
          setBlockWithMeta(world, hit.x, hit.y, hit.z, B.END_PORTAL_FRAME, frameMeta | 4);
          if (this.gameMode === 'survival' && this.inventory) {
            this.inventory.consumeSelected(1);
          }
          var opened = this._tryActivateEndPortal(world, hit.x, hit.y, hit.z);
          if (opened) {
            playSound(audio, ['playEndPortalOpen', 'playPortal'], 'end_portal_open');
          } else {
            playSound(audio, ['playPlace', 'playClick'], 'place');
          }
          this.startSwing();
          this.placeCooldown = 0.25;
          return { action: 'insertEye', pos: [hit.x, hit.y, hit.z], portalOpened: opened };
        }
        return null;
      }

      // Bed: explode in Nether/End (Java "Intentional Game Design"), set spawn & sleep at night in Overworld
      if (hit.blockId === B.BED) {
        var dim = (world && world.dimension) ? world.dimension : 'overworld';
        if (dim === 'nether' || dim === 'end') {
          if (MC.BlockPhysics && typeof MC.BlockPhysics.breakBed === 'function') {
            MC.BlockPhysics.breakBed(world, hit.x, hit.y, hit.z);
          } else {
            setBlockWithMeta(world, hit.x, hit.y, hit.z, B.AIR, 0);
          }
          if (entities && typeof entities.triggerExplosion === 'function') {
            entities.triggerExplosion(world, hit.x + 0.5, hit.y + 0.5, hit.z + 0.5, 5.0, this, audio, { fire: true });
          } else if (entities && typeof entities.explode === 'function') {
            entities.explode(hit.x + 0.5, hit.y + 0.5, hit.z + 0.5, 4.2, world, this, audio);
          } else {
            playSound(audio, ['playExplosion'], 'explosion');
            this.damage(10, 'explosion', audio);
          }
          if (callbacks && typeof callbacks.onMessage === 'function') {
            callbacks.onMessage('You cannot sleep in this dimension! [Intentional Game Design]');
          }
          this.startSwing();
          this.placeCooldown = 0.5;
          return { action: 'bedExplode', pos: [hit.x, hit.y, hit.z], dimension: dim };
        }
        this.spawnPoint = { x: hit.x + 0.5, y: hit.y + 0.6, z: hit.z + 0.5, dimension: dim };
        this.spawnPos = { x: hit.x + 0.5, y: hit.y + 0.6, z: hit.z + 0.5 };
        this.startSwing();
        this.placeCooldown = 0.35;

        var isNight = false;
        if (callbacks) {
          if (typeof callbacks.isNight === 'function') {
            isNight = !!callbacks.isNight();
          } else if (callbacks.isNight !== undefined) {
            isNight = !!callbacks.isNight;
          } else if (typeof callbacks.dayTime === 'number' && isFinite(callbacks.dayTime)) {
            var dtNorm = ((callbacks.dayTime % 1) + 1) % 1;
            isNight = dtNorm >= 0.5;
          } else if (typeof callbacks.onSleep === 'function') {
            isNight = true;
          }
        }

        if (isNight) {
          if (callbacks && typeof callbacks.onSleep === 'function') {
            callbacks.onSleep(this);
          } else {
            this.sleepFade = 1.0;
            this.heal(4);
            playSound(audio, ['playSleep'], 'sleep');
          }
          return { action: 'sleep', pos: [hit.x, hit.y, hit.z], spawnPoint: this.spawnPoint };
        }

        if (callbacks && typeof callbacks.onMessage === 'function') {
          callbacks.onMessage('Spawn point set! (You can only sleep at night)');
        }
        return { action: 'setSpawn', pos: [hit.x, hit.y, hit.z], spawnPoint: this.spawnPoint };
      }

      if (hit.blockId === B.TNT && heldId === I.FLINT_AND_STEEL) {
        if (MC.Fire && typeof MC.Fire.useFlintAndSteel === 'function') {
          var tntDim = (world && world.dimension) ? world.dimension : 'overworld';
          var fsTnt = MC.Fire.useFlintAndSteel(world, {
            player: this,
            entities: entities,
            audio: audio,
            onBlockChange: function (bx, by, bz, newId, meta) {
              if (MC.Multiplayer && typeof MC.Multiplayer.sendBlockChange === 'function') {
                try { MC.Multiplayer.sendBlockChange(tntDim, bx, by, bz, newId, meta || 0); } catch (_) {}
              }
            }
          }, hit, { x: hit.nx || 0, y: hit.ny || 0, z: hit.nz || 0 }, { skipDurability: !shouldConsumeDurability(held) });
          if (fsTnt && fsTnt.ok) {
            this.startSwing();
            this.placeCooldown = 0.25;
            return { action: fsTnt.action, pos: fsTnt.pos, blockId: fsTnt.blockId };
          }
        }
        setBlockWithMeta(world, hit.x, hit.y, hit.z, B.AIR, 0);
        if (entities) {
          if (typeof entities.spawnTNT === 'function') {
            entities.spawnTNT(hit.x + 0.5, hit.y + 0.5, hit.z + 0.5);
          } else if (typeof entities.igniteTNT === 'function') {
            entities.igniteTNT(hit.x + 0.5, hit.y + 0.5, hit.z + 0.5);
          }
        }
        if (heldId === I.FLINT_AND_STEEL && this.gameMode === 'survival' && this.inventory) {
          if (shouldConsumeDurability(held)) {
            var tntDur = this.inventory.damageSelectedTool(1);
            if (tntDur && tntDur.broken) {
              playSound(audio, ['playBreakTool', 'playBreak'], 'break');
            }
          }
          playSound(audio, ['playFlint', 'playFlintSteel', 'playFuse'], 'flint');
        } else {
          playSound(audio, ['playFuse', 'playTNT', 'playIgnite'], 'fuse');
        }
        this.startSwing();
        this.placeCooldown = 0.25;
        return { action: 'igniteTNT', pos: [hit.x, hit.y, hit.z] };
      }

      // --- Wave 2 Block Right-Click Interactions ---

      // Anvil -> ui.openAnvil()
      if (hit.blockId === B.ANVIL) {
        if (callbacks && typeof callbacks.onOpenAnvil === 'function') {
          callbacks.onOpenAnvil(hit.x, hit.y, hit.z);
        } else if (callbacks && typeof callbacks.onOpenUI === 'function') {
          callbacks.onOpenUI('anvil', { x: hit.x, y: hit.y, z: hit.z });
        }
        this.placeCooldown = 0.25;
        return { action: 'openUI', ui: 'anvil', pos: [hit.x, hit.y, hit.z] };
      }

      // Brewing Stand -> ui.openBrewingStand(wx, wy, wz)
      if (hit.blockId === B.BREWING_STAND) {
        var bse = world.getBlockEntity ? world.getBlockEntity(hit.x, hit.y, hit.z) : null;
        if (!bse) {
          bse = (MC.Brewing && typeof MC.Brewing.create === 'function')
            ? MC.Brewing.create()
            : { type: 'brewing', ingredient: null, bottles: [null, null, null], fuel: null, fuelCharges: 0, progress: 0 };
          if (world.setBlockEntity) world.setBlockEntity(hit.x, hit.y, hit.z, bse);
        }
        if (callbacks && typeof callbacks.onOpenBrewingStand === 'function') {
          callbacks.onOpenBrewingStand(hit.x, hit.y, hit.z, bse);
        } else if (callbacks && typeof callbacks.onOpenUI === 'function') {
          callbacks.onOpenUI('brewing', { x: hit.x, y: hit.y, z: hit.z, entity: bse });
        }
        this.placeCooldown = 0.25;
        return { action: 'openUI', ui: 'brewing', pos: [hit.x, hit.y, hit.z], entity: bse };
      }

      // Ender Chest -> ui.openEnderChest()
      if (hit.blockId === B.ENDER_CHEST) {
        playSound(audio, ['playEnderChestOpen', 'playChestOpen', 'playClick'], 'ender_chest_open', true);
        if (callbacks && typeof callbacks.onOpenEnderChest === 'function') {
          callbacks.onOpenEnderChest(hit.x, hit.y, hit.z);
        } else if (callbacks && typeof callbacks.onOpenUI === 'function') {
          callbacks.onOpenUI('ender_chest', { x: hit.x, y: hit.y, z: hit.z });
        }
        this.placeCooldown = 0.25;
        return { action: 'openUI', ui: 'ender_chest', pos: [hit.x, hit.y, hit.z] };
      }

      // Oak Sign -> ui.openSignEditor(wx, wy, wz)
      if (hit.blockId === B.OAK_SIGN) {
        var se = world.getBlockEntity ? world.getBlockEntity(hit.x, hit.y, hit.z) : null;
        if (!se) {
          se = { type: 'sign', lines: ['', '', '', ''] };
          if (world.setBlockEntity) world.setBlockEntity(hit.x, hit.y, hit.z, se);
        }
        if (callbacks && typeof callbacks.onOpenSignEditor === 'function') {
          callbacks.onOpenSignEditor(hit.x, hit.y, hit.z);
        } else if (callbacks && typeof callbacks.onOpenUI === 'function') {
          callbacks.onOpenUI('sign', { x: hit.x, y: hit.y, z: hit.z, entity: se });
        }
        this.placeCooldown = 0.25;
        return { action: 'openUI', ui: 'sign', pos: [hit.x, hit.y, hit.z], entity: se };
      }

      // Oak Trapdoor -> toggle meta ^ 4 + MC.Audio?.playDoor()
      if (hit.blockId === B.OAK_TRAPDOOR) {
        var tdMeta = getBlockMetaSafe(world, hit.x, hit.y, hit.z);
        var nextTdMeta = tdMeta ^ 4;
        setBlockWithMeta(world, hit.x, hit.y, hit.z, B.OAK_TRAPDOOR, nextTdMeta);
        this.startSwing();
        playSound(audio, ['playDoor', 'playPlace'], 'door');
        this.placeCooldown = 0.22;
        return { action: 'toggleTrapdoor', pos: [hit.x, hit.y, hit.z], open: !!(nextTdMeta & 4) };
      }

      // Redstone Repeater -> cycle delay (delay + 1) % 4
      if (hit.blockId === B.REPEATER) {
        var repMeta = getBlockMetaSafe(world, hit.x, hit.y, hit.z);
        var curDelay = (repMeta >> 2) & 3;
        var nextDelay = (curDelay + 1) % 4;
        var nextRepMeta = (repMeta & ~12) | (nextDelay << 2);
        setBlockWithMeta(world, hit.x, hit.y, hit.z, B.REPEATER, nextRepMeta);
        notifyRedstone(world, hit.x, hit.y, hit.z);
        this.startSwing();
        playSound(audio, ['playRedstoneClick', 'playClick'], 'click', true);
        this.placeCooldown = 0.2;
        return { action: 'cycleRepeater', pos: [hit.x, hit.y, hit.z], delay: nextDelay };
      }

      // Redstone Comparator -> toggle Compare (0) / Subtract (4) mode
      if (hit.blockId === B.COMPARATOR) {
        var cmpMeta = getBlockMetaSafe(world, hit.x, hit.y, hit.z);
        var nextCmpMeta = cmpMeta ^ 4;
        setBlockWithMeta(world, hit.x, hit.y, hit.z, B.COMPARATOR, nextCmpMeta);
        notifyRedstone(world, hit.x, hit.y, hit.z);
        this.startSwing();
        playSound(audio, ['playRedstoneClick', 'playClick'], 'click', true);
        this.placeCooldown = 0.2;
        return { action: 'toggleComparator', pos: [hit.x, hit.y, hit.z], subtract: !!(nextCmpMeta & 4) };
      }

      // Campfire -> add raw food (up to 4), extinguish w/ Water Bucket or Shovel, or relight w/ Flint & Steel
      if (hit.blockId === B.CAMPFIRE) {
        var cfMeta = getBlockMetaSafe(world, hit.x, hit.y, hit.z);
        var cfLit = !!(cfMeta & 4);
        var cfHeldInfo = heldId ? getItemInfo(heldId) : null;

        if (cfLit && (heldId === I.WATER_BUCKET || isShovelItem(heldId, cfHeldInfo))) {
          setBlockWithMeta(world, hit.x, hit.y, hit.z, B.CAMPFIRE, cfMeta & ~4);
          if (isShovelItem(heldId, cfHeldInfo) && this.gameMode === 'survival' && this.inventory && shouldConsumeDurability(held)) {
            var shRes = this.inventory.damageSelectedTool(1);
            if (shRes && shRes.broken) playSound(audio, ['playBreakTool', 'playBreak'], 'break');
          }
          if (entities && typeof entities.spawnSmoke === 'function') {
            entities.spawnSmoke(hit.x + 0.5, hit.y + 0.6, hit.z + 0.5);
          }
          playSound(audio, ['playFizz'], 'fizz');
          this.startSwing();
          this.placeCooldown = 0.25;
          return { action: 'extinguishCampfire', pos: [hit.x, hit.y, hit.z] };
        }

        if (!cfLit && heldId === I.FLINT_AND_STEEL) {
          if (MC.Fire && typeof MC.Fire.useFlintAndSteel === 'function') {
            var cfDim = (world && world.dimension) ? world.dimension : 'overworld';
            var fsCf = MC.Fire.useFlintAndSteel(world, {
              player: this,
              entities: entities,
              audio: audio,
              onBlockChange: function (bx, by, bz, newId, meta) {
                if (MC.Multiplayer && typeof MC.Multiplayer.sendBlockChange === 'function') {
                  try { MC.Multiplayer.sendBlockChange(cfDim, bx, by, bz, newId, meta || 0); } catch (_) {}
                }
              }
            }, hit, { x: hit.nx || 0, y: hit.ny || 0, z: hit.nz || 0 }, { skipDurability: !shouldConsumeDurability(held) });
            if (fsCf && fsCf.ok) {
              this.startSwing();
              this.placeCooldown = 0.25;
              return { action: fsCf.action, pos: fsCf.pos, blockId: fsCf.blockId };
            }
          }
          setBlockWithMeta(world, hit.x, hit.y, hit.z, B.CAMPFIRE, cfMeta | 4);
          if (this.gameMode === 'survival' && this.inventory && shouldConsumeDurability(held)) {
            var flRes = this.inventory.damageSelectedTool(1);
            if (flRes && flRes.broken) playSound(audio, ['playBreakTool', 'playBreak'], 'break');
          }
          playSound(audio, ['playFlint', 'playFlintSteel'], 'flint');
          this.startSwing();
          this.placeCooldown = 0.25;
          return { action: 'relightCampfire', pos: [hit.x, hit.y, hit.z] };
        }

        if (cfLit && isRawCampfireFood(heldId)) {
          var addedFood = false;
          if (typeof world.addCampfireItem === 'function') {
            addedFood = !!world.addCampfireItem(hit.x, hit.y, hit.z, heldId);
          } else if (typeof world.addCampfireFood === 'function') {
            addedFood = !!world.addCampfireFood(hit.x, hit.y, hit.z, heldId);
          } else {
            var cfe = world.getBlockEntity ? world.getBlockEntity(hit.x, hit.y, hit.z) : null;
            if (!cfe) {
              cfe = { type: 'campfire', items: [] };
              if (world.setBlockEntity) world.setBlockEntity(hit.x, hit.y, hit.z, cfe);
            }
            if (!Array.isArray(cfe.items)) cfe.items = [];
            if (cfe.items.length < 4) {
              cfe.items.push({ id: heldId, timer: 0, cookTime: 12.0 });
              addedFood = true;
            }
          }
          if (addedFood) {
            if (this.gameMode === 'survival' && this.inventory) {
              this.inventory.consumeSelected(1);
            }
            playSound(audio, ['playCampfireCrackle', 'playPlace'], 'place');
            this.startSwing();
            this.placeCooldown = 0.22;
            return { action: 'addCampfireFood', pos: [hit.x, hit.y, hit.z], itemId: heldId };
          }
        }
        return null;
      }

      // Jukebox -> insert Music Disc (342..347) or eject playing disc
      if (hit.blockId === B.JUKEBOX) {
        var jbMeta = getBlockMetaSafe(world, hit.x, hit.y, hit.z);
        var jbe = world.getBlockEntity ? world.getBlockEntity(hit.x, hit.y, hit.z) : null;
        var hasDisc = !!((jbMeta & 1) || (jbe && jbe.discId > 0));

        if (hasDisc) {
          var prevDisc = (jbe && jbe.discId) ? jbe.discId : 0;
          if (MC.Audio && typeof MC.Audio.stopDisc === 'function') {
            MC.Audio.stopDisc(hit.x + 0.5, hit.y + 0.5, hit.z + 0.5);
          } else if (audio && typeof audio.stopDisc === 'function') {
            audio.stopDisc(hit.x + 0.5, hit.y + 0.5, hit.z + 0.5);
          }
          if (typeof world.deleteBlockEntity === 'function') {
            world.deleteBlockEntity(hit.x, hit.y, hit.z);
          }
          setBlockWithMeta(world, hit.x, hit.y, hit.z, B.JUKEBOX, 0);
          if (prevDisc > 0 && entities && typeof entities.spawnDrop === 'function') {
            entities.spawnDrop(hit.x + 0.5, hit.y + 1.15, hit.z + 0.5, prevDisc, 1);
          }
          playSound(audio, ['playClick'], 'click');
          this.startSwing();
          this.placeCooldown = 0.25;
          return { action: 'ejectDisc', pos: [hit.x, hit.y, hit.z], discId: prevDisc };
        }

        var discInfo = heldId ? (getItemInfo(heldId) || MUSIC_DISC_FALLBACK[heldId]) : null;
        var discKey = (discInfo && discInfo.disc) ? discInfo.disc : (MUSIC_DISC_FALLBACK[heldId] ? MUSIC_DISC_FALLBACK[heldId].disc : null);
        if (discKey) {
          var discTitle = (discInfo && discInfo.discTitle) ? discInfo.discTitle : (MUSIC_DISC_FALLBACK[heldId] ? MUSIC_DISC_FALLBACK[heldId].discTitle : ('OpenVoxel - ' + discKey));
          if (world.setBlockEntity) {
            world.setBlockEntity(hit.x, hit.y, hit.z, { type: 'jukebox', discId: heldId, disc: discKey, title: discTitle });
          }
          setBlockWithMeta(world, hit.x, hit.y, hit.z, B.JUKEBOX, 1);
          if (this.gameMode === 'survival' && this.inventory) {
            this.inventory.consumeSelected(1);
          }
          if (MC.Audio && typeof MC.Audio.playDisc === 'function') {
            MC.Audio.playDisc(discKey, hit.x + 0.5, hit.y + 0.5, hit.z + 0.5);
          } else if (audio && typeof audio.playDisc === 'function') {
            audio.playDisc(discKey, hit.x + 0.5, hit.y + 0.5, hit.z + 0.5);
          }
          if (callbacks && typeof callbacks.onActionbar === 'function') {
            callbacks.onActionbar('Now Playing: ' + discTitle, true);
          }
          spawnNoteParticle(entities, hit.x + 0.5, hit.y + 1.25, hit.z + 0.5, Math.floor(Math.random() * 25));
          emitAdvancement('jukebox_play', { discId: heldId });
          this.startSwing();
          this.placeCooldown = 0.3;
          return { action: 'insertDisc', pos: [hit.x, hit.y, hit.z], discId: heldId, title: discTitle };
        }
        return null;
      }

      // Note Block -> increment pitch (pitch + 1) % 25, play note & spawn rainbow music note particle
      if (hit.blockId === B.NOTE_BLOCK) {
        var nbMeta = getBlockMetaSafe(world, hit.x, hit.y, hit.z);
        var nextPitch = ((nbMeta & 31) + 1) % 25;
        setBlockWithMeta(world, hit.x, hit.y, hit.z, B.NOTE_BLOCK, (nbMeta & ~31) | nextPitch);
        var nbRes = this._playNoteBlockAt(world, entities, audio, hit.x, hit.y, hit.z, nextPitch);
        this.startSwing();
        this.placeCooldown = 0.15;
        return { action: 'tuneNoteBlock', pos: [hit.x, hit.y, hit.z], pitch: nextPitch, instrument: nbRes ? nbRes.instrument : 'harp' };
      }
    }

    if (!held || !held.id) return null;
    var hInfo = getItemInfo(held.id);
    var maxY = (MC.CONST && MC.CONST.CHUNK_Y) ? MC.CONST.CHUNK_Y : 128;

    // 2. Empty Bucket: scoop Water or Lava source block via fluid-source raycast
    if (held.id === I.BUCKET && world) {
      var fHit = this.raycastBlock(world, this.getReach(), { includeFluids: true, fluidSourcesOnly: true });
      if (fHit && (fHit.blockId === B.WATER || fHit.blockId === B.LAVA)) {
        var scoopRes = (MC.Fluids && typeof MC.Fluids.scoopFluid === 'function')
          ? MC.Fluids.scoopFluid(world, fHit.x, fHit.y, fHit.z)
          : null;
        if (scoopRes && !scoopRes.ok) {
          return null;
        }
        var scoopedWater = scoopRes ? (scoopRes.fluid === 'water') : (fHit.blockId === B.WATER);
        var filledId = (scoopRes && scoopRes.itemId) ? scoopRes.itemId : (scoopedWater ? I.WATER_BUCKET : I.LAVA_BUCKET);
        if (!scoopRes) {
          setBlockWithMeta(world, fHit.x, fHit.y, fHit.z, B.AIR, 0);
        }

        if (this.gameMode === 'survival' && this.inventory) {
          if (held.count <= 1) {
            this.inventory.setSlot(this.inventory.selectedSlot, { id: filledId, count: 1 });
          } else {
            this.inventory.consumeSelected(1);
            var leftover = this.inventory.addItem(filledId, 1);
            if (leftover > 0 && entities && typeof entities.spawnDrop === 'function') {
              entities.spawnDrop(this.x, this.y + 0.5, this.z, filledId, leftover);
            }
          }
        } else if (this.inventory && !this.inventory.hasItem(filledId, 1)) {
          this.inventory.addItem(filledId, 1);
        }

        this.startSwing();
        playSound(audio, scoopedWater ? ['playSplash'] : ['playFizz'], scoopedWater ? 'splash' : 'fizz');
        this.placeCooldown = 0.25;
        return {
          action: 'scoopFluid',
          fluid: scoopedWater ? 'water' : 'lava',
          pos: [fHit.x, fHit.y, fHit.z],
          itemId: filledId
        };
      }
      return null;
    }

    // 3. Water Bucket / Lava Bucket: place fluid & trigger Nether evaporation / water+lava reactions
    if ((held.id === I.WATER_BUCKET || held.id === I.LAVA_BUCKET) && hit && world) {
      var bpx = hit.placeX !== undefined ? hit.placeX : (hit.x + hit.nx);
      var bpy = hit.placeY !== undefined ? hit.placeY : (hit.y + hit.ny);
      var bpz = hit.placeZ !== undefined ? hit.placeZ : (hit.z + hit.nz);
      if (bpy < 0 || bpy >= maxY) return null;

      var existingAtBucket = world.getBlock(bpx, bpy, bpz);
      if (
        existingAtBucket !== B.AIR &&
        !isFluidBlock(existingAtBucket) &&
        existingAtBucket !== B.TALL_GRASS &&
        existingAtBucket !== B.FIRE
      ) {
        return null;
      }

      var isWaterB = (held.id === I.WATER_BUCKET);
      var fluidId = isWaterB ? B.WATER : B.LAVA;
      var reacted = false;
      var evaporated = false;
      if (MC.Fluids && typeof MC.Fluids.placeFluid === 'function') {
        var placeRes = MC.Fluids.placeFluid(world, bpx, bpy, bpz, fluidId, { entities: entities, audio: audio });
        if (!placeRes || !placeRes.ok) return null;
        reacted = !!placeRes.reacted;
        evaporated = !!placeRes.evaporated;
      } else {
        setBlockWithMeta(world, bpx, bpy, bpz, fluidId, 0);
        var afterId = world.getBlock(bpx, bpy, bpz);
        reacted = (afterId !== fluidId);
      }
      if (reacted || evaporated) {
        playSound(audio, ['playFizz'], 'fizz');
      } else {
        playSound(audio, isWaterB ? ['playSplash'] : ['playPlace'], isWaterB ? 'splash' : 'place');
      }

      if (this.gameMode === 'survival' && this.inventory) {
        this.inventory.setSlot(this.inventory.selectedSlot, { id: I.BUCKET, count: 1 });
      }

      this.startSwing();
      this.placeCooldown = 0.25;
      return {
        action: 'placeFluid',
        fluid: isWaterB ? 'water' : 'lava',
        pos: [bpx, bpy, bpz],
        reacted: reacted,
        evaporated: evaporated
      };
    }

    // 3.5. Oak Boat: place on water or land
    if (held.id === I.OAK_BOAT && world) {
      var boatHit = this.raycastBlock(world, this.getReach(), true);
      if (!boatHit) return null;
      var boatX = (boatHit.blockId === B.WATER ? boatHit.x : (boatHit.placeX !== undefined ? boatHit.placeX : boatHit.x + boatHit.nx)) + 0.5;
      var boatY = (boatHit.blockId === B.WATER ? boatHit.y + 0.78 : (boatHit.placeY !== undefined ? boatHit.placeY : boatHit.y + boatHit.ny) + 0.1);
      var boatZ = (boatHit.blockId === B.WATER ? boatHit.z : (boatHit.placeZ !== undefined ? boatHit.placeZ : boatHit.z + boatHit.nz)) + 0.5;
      var placedBoat = null;
      if (entities) {
        if (typeof entities.spawnBoat === 'function') {
          placedBoat = entities.spawnBoat(boatX, boatY, boatZ, this.yaw);
        } else {
          if (!Array.isArray(entities.boats)) entities.boats = [];
          placedBoat = { x: boatX, y: boatY, z: boatZ, vx: 0, vy: 0, vz: 0, yaw: this.yaw, paddlePhase: 0, rider: null, dead: false };
          entities.boats.push(placedBoat);
        }
      }
      if (this.gameMode === 'survival' && this.inventory) {
        this.inventory.consumeSelected(1);
      }
      this.startSwing();
      playSound(audio, ['playSplash', 'playPlace'], 'splash');
      this.placeCooldown = 0.3;
      return { action: 'placeBoat', pos: [boatX, boatY, boatZ], boat: placedBoat };
    }

    // 3.6. Hoe: till Dirt / Grass into Farmland
    if (isHoeItem(held.id, hInfo) && hit && world) {
      if (hit.blockId === B.DIRT || hit.blockId === B.GRASS) {
        var aboveTill = (hit.y + 1 < maxY) ? world.getBlock(hit.x, hit.y + 1, hit.z) : B.AIR;
        if (aboveTill === B.AIR || aboveTill === B.TALL_GRASS) {
          if (aboveTill === B.TALL_GRASS) {
            setBlockWithMeta(world, hit.x, hit.y + 1, hit.z, B.AIR, 0);
          }
          var hydrated = 0;
          for (var wdx = -4; wdx <= 4 && !hydrated; wdx++) {
            for (var wdz = -4; wdz <= 4 && !hydrated; wdz++) {
              for (var wdy = 0; wdy <= 1 && !hydrated; wdy++) {
                if (world.isWater && world.isWater(hit.x + wdx, hit.y + wdy, hit.z + wdz)) {
                  hydrated = 1;
                }
              }
            }
          }
          setBlockWithMeta(world, hit.x, hit.y, hit.z, B.FARMLAND, hydrated);
          if (this.gameMode === 'survival' && this.inventory && shouldConsumeDurability(held)) {
            var hoeRes = this.inventory.damageSelectedTool(1);
            if (hoeRes && hoeRes.broken) {
              playSound(audio, ['playBreakTool', 'playBreak'], 'break');
            }
          }
          this.startSwing();
          playSound(audio, ['playHoeTill', 'playDig'], 'hoe_till');
          this.placeCooldown = 0.22;
          return { action: 'till', pos: [hit.x, hit.y, hit.z], hydrated: !!hydrated };
        }
      }
      return null;
    }

    // 3.7. Wheat Seeds: plant Wheat on Farmland
    if (held.id === I.WHEAT_SEEDS && hit && world) {
      if (hit.blockId === B.FARMLAND && hit.y + 1 < maxY) {
        var wy = hit.y + 1;
        if (world.getBlock(hit.x, wy, hit.z) === B.AIR) {
          setBlockWithMeta(world, hit.x, wy, hit.z, B.WHEAT, 0);
          if (this.gameMode === 'survival' && this.inventory) {
            this.inventory.consumeSelected(1);
          }
          this.startSwing();
          playSound(audio, ['playPlace', 'playStep'], 'place', 'grass');
          this.placeCooldown = 0.2;
          emitAdvancement('crop_planted', { blockId: B.WHEAT });
          return { action: 'plant', pos: [hit.x, wy, hit.z], blockId: B.WHEAT };
        }
      }
      return null;
    }

    // 3.8. Redstone Dust item places Redstone Wire block on solid top faces
    if (held.id === I.REDSTONE && hit && world) {
      var rpx = hit.placeX !== undefined ? hit.placeX : (hit.x + hit.nx);
      var rpy = hit.placeY !== undefined ? hit.placeY : (hit.y + hit.ny);
      var rpz = hit.placeZ !== undefined ? hit.placeZ : (hit.z + hit.nz);
      if (hit.blockId === B.TALL_GRASS) {
        rpx = hit.x; rpy = hit.y; rpz = hit.z;
      }
      if (rpy >= 0 && rpy < maxY && world.isSolid(rpx, rpy - 1, rpz)) {
        var existingR = world.getBlock(rpx, rpy, rpz);
        if (existingR === B.AIR || existingR === B.TALL_GRASS) {
          setBlockWithMeta(world, rpx, rpy, rpz, B.REDSTONE_WIRE, 0);
          notifyRedstone(world, rpx, rpy, rpz);
          if (this.gameMode === 'survival' && this.inventory) {
            this.inventory.consumeSelected(1);
          }
          this.startSwing();
          playSound(audio, ['playPlace', 'playStep'], 'place', 'stone');
          this.placeCooldown = 0.2;
          return { action: 'place', pos: [rpx, rpy, rpz], blockId: B.REDSTONE_WIRE };
        }
      }
      return null;
    }

    // 4. Flint & Steel: ignite TNT, activate Nether Portal on Obsidian, relight Campfire, or place Fire
    if (held.id === I.FLINT_AND_STEEL && hit && world) {
      if (MC.Fire && typeof MC.Fire.useFlintAndSteel === 'function') {
        var fsDim = (world && world.dimension) ? world.dimension : 'overworld';
        var fsFireRes = MC.Fire.useFlintAndSteel(world, {
          player: this,
          entities: entities,
          audio: audio,
          onBlockChange: function (bx, by, bz, newId, meta) {
            if (MC.Multiplayer && typeof MC.Multiplayer.sendBlockChange === 'function') {
              try { MC.Multiplayer.sendBlockChange(fsDim, bx, by, bz, newId, meta || 0); } catch (_) {}
            }
          }
        }, hit, { x: hit.nx || 0, y: hit.ny || 0, z: hit.nz || 0 }, { skipDurability: !shouldConsumeDurability(held) });
        if (fsFireRes && fsFireRes.ok) {
          this.startSwing();
          this.placeCooldown = 0.25;
          return { action: fsFireRes.action, pos: fsFireRes.pos, blockId: fsFireRes.blockId };
        }
        return null;
      }
      if (MC.BlockPhysics && typeof MC.BlockPhysics.igniteWithFlintAndSteel === 'function') {
        var fsRes = MC.BlockPhysics.igniteWithFlintAndSteel(world, hit, { entities: entities, audio: audio });
        if (fsRes && fsRes.ok) {
          if (this.gameMode === 'survival' && this.inventory && shouldConsumeDurability(held)) {
            var durFs = this.inventory.damageSelectedTool(1);
            if (durFs && durFs.broken) playSound(audio, ['playBreakTool', 'playBreak'], 'break');
          }
          this.startSwing();
          playSound(audio, fsRes.action === 'activatePortal' ? ['playPortal', 'playFlint', 'playFlintSteel'] : ['playFlint', 'playFlintSteel', 'playFuse'], fsRes.action === 'activatePortal' ? 'portal' : 'flint');
          this.placeCooldown = 0.25;
          return { action: fsRes.action, pos: fsRes.pos, blockId: fsRes.blockId };
        }
        return null;
      }
      if (hit.blockId === B.TNT) {
        setBlockWithMeta(world, hit.x, hit.y, hit.z, B.AIR, 0);
        if (entities) {
          if (typeof entities.spawnTNT === 'function') {
            entities.spawnTNT(hit.x + 0.5, hit.y + 0.5, hit.z + 0.5);
          } else if (typeof entities.igniteTNT === 'function') {
            entities.igniteTNT(hit.x + 0.5, hit.y + 0.5, hit.z + 0.5);
          }
        }
        if (this.gameMode === 'survival' && this.inventory && shouldConsumeDurability(held)) {
          var durT = this.inventory.damageSelectedTool(1);
          if (durT && durT.broken) playSound(audio, ['playBreakTool', 'playBreak'], 'break');
        }
        this.startSwing();
        playSound(audio, ['playFlint', 'playFlintSteel', 'playFuse'], 'flint');
        this.placeCooldown = 0.25;
        return { action: 'igniteTNT', pos: [hit.x, hit.y, hit.z] };
      }

      var fpx = hit.placeX !== undefined ? hit.placeX : (hit.x + hit.nx);
      var fpy = hit.placeY !== undefined ? hit.placeY : (hit.y + hit.ny);
      var fpz = hit.placeZ !== undefined ? hit.placeZ : (hit.z + hit.nz);
      if (fpy < 0 || fpy >= maxY) return null;

      if (hit.blockId === B.OBSIDIAN && typeof world.tryActivatePortal === 'function') {
        var activated = world.tryActivatePortal(fpx, fpy, fpz);
        if (activated) {
          if (this.gameMode === 'survival' && this.inventory && shouldConsumeDurability(held)) {
            var durP = this.inventory.damageSelectedTool(1);
            if (durP && durP.broken) playSound(audio, ['playBreakTool', 'playBreak'], 'break');
          }
          this.startSwing();
          playSound(audio, ['playPortal', 'playFlint', 'playFlintSteel'], 'portal');
          this.placeCooldown = 0.25;
          return { action: 'activatePortal', pos: [fpx, fpy, fpz] };
        }
      }

      var fireTarget = world.getBlock(fpx, fpy, fpz);
      if (fireTarget === B.AIR || fireTarget === B.TALL_GRASS) {
        var belowFire = fpy > 0 ? world.getBlock(fpx, fpy - 1, fpz) : 0;
        var fireBlockId = (belowFire === B.SOUL_SAND && B.SOUL_FIRE) ? B.SOUL_FIRE : B.FIRE;
        setBlockWithMeta(world, fpx, fpy, fpz, fireBlockId, 0);
        if (this.gameMode === 'survival' && this.inventory && shouldConsumeDurability(held)) {
          var durF = this.inventory.damageSelectedTool(1);
          if (durF && durF.broken) playSound(audio, ['playBreakTool', 'playBreak'], 'break');
        }
        this.startSwing();
        playSound(audio, ['playFlint', 'playFlintSteel'], 'flint');
        this.placeCooldown = 0.25;
        return { action: 'placeFire', pos: [fpx, fpy, fpz], blockId: fireBlockId };
      }
      return null;
    }

    // 4.1. Firework Rocket boost while gliding with Elytra
    if (held.id === (I.FIREWORK_ROCKET || 323) && this.gliding) {
      var fwFwd = this.getForward();
      this.vx += fwFwd[0] * 18.0;
      this.vy += fwFwd[1] * 18.0 + 1.2;
      this.vz += fwFwd[2] * 18.0;
      var boostSpd = Math.hypot(this.vx, this.vy, this.vz);
      if (boostSpd > 30.0) {
        var bScale = 30.0 / boostSpd;
        this.vx *= bScale;
        this.vy *= bScale;
        this.vz *= bScale;
      }
      this._fireworkBoostTimer = 1.1;
      this._fireworkTrailTimer = 0;
      if (this.gameMode === 'survival' && this.inventory) {
        this.inventory.consumeSelected(1);
      }
      spawnFireworkSparks(entities, this.x - fwFwd[0] * 0.6, this.y + 0.8, this.z - fwFwd[2] * 0.6, 18);
      if (MC.Audio && typeof MC.Audio.playFireworkLaunch === 'function') {
        MC.Audio.playFireworkLaunch();
      } else {
        playSound(audio, ['playFireworkLaunch', 'playFuse'], 'firework');
      }
      emitAdvancement('elytra_glide');
      this.startSwing();
      this.placeCooldown = 0.35;
      return { action: 'fireworkBoost', pos: [this.x, this.y, this.z] };
    }

    // 4.2. Fishing Rod: cast / reel bobber
    if (held.id === (I.FISHING_ROD || 327)) {
      if (this.fishingBobber && !this.fishingBobber.dead) {
        var bob = this.fishingBobber;
        var catchRes = null;
        if (entities && typeof entities.reelBobber === 'function') {
          catchRes = entities.reelBobber(bob, this, world, audio);
        } else {
          if (bob.biting && entities && typeof entities.spawnDrop === 'function') {
            var rLoot = Math.random();
            var lootId;
            if (rLoot < 0.75) {
              lootId = Math.random() < 0.6 ? (I.RAW_COD || 328) : (I.RAW_SALMON || 330);
            } else if (rLoot < 0.90) {
              var treas = [I.ENCHANTED_BOOK || 326, I.NAME_TAG || 333, I.SADDLE || 332, I.DIAMOND || 103, I.BOW || 136];
              lootId = treas[Math.floor(Math.random() * treas.length)];
            } else {
              var junk = [I.LEATHER || 134, I.STICK || 105, I.STRING || 165, I.BONE || 164, I.INK_SAC || 174];
              lootId = junk[Math.floor(Math.random() * junk.length)];
            }
            entities.spawnDrop(this.x, this.y + 0.6, this.z, lootId, 1);
            catchRes = { caught: true, itemId: lootId };
          }
          bob.dead = true;
        }
        this.fishingBobber = null;
        if (catchRes && catchRes.caught) {
          emitAdvancement('fish_catch', catchRes);
          emitAdvancement('fish_caught', catchRes);
        }
        if (this.gameMode === 'survival' && this.inventory && shouldConsumeDurability(held)) {
          var rodDur = this.inventory.damageSelectedTool(1);
          if (rodDur && rodDur.broken) playSound(audio, ['playBreakTool', 'playBreak'], 'break');
        }
        if (MC.Audio && typeof MC.Audio.playFishingReel === 'function') {
          MC.Audio.playFishingReel();
        } else {
          playSound(audio, ['playFishingReel', 'playClick'], 'fishing_reel');
        }
        this.startSwing();
        this.placeCooldown = 0.25;
        return { action: 'reelFishingRod', catchResult: catchRes };
      }

      var newBob = null;
      if (entities && typeof entities.spawnBobber === 'function') {
        newBob = entities.spawnBobber(this);
      } else if (entities) {
        if (!Array.isArray(entities.bobbers)) entities.bobbers = [];
        var bEye = this.getEyePosition();
        var bFwd = this.getForward();
        newBob = {
          x: bEye[0] + bFwd[0] * 0.6,
          y: bEye[1] - 0.1,
          z: bEye[2] + bFwd[2] * 0.6,
          vx: bFwd[0] * 14.0,
          vy: bFwd[1] * 14.0 + 2.5,
          vz: bFwd[2] * 14.0,
          owner: this,
          inWater: false,
          biting: false,
          dead: false
        };
        entities.bobbers.push(newBob);
      }
      this.fishingBobber = newBob;
      if (MC.Audio && typeof MC.Audio.playFishingCast === 'function') {
        MC.Audio.playFishingCast();
      } else {
        playSound(audio, ['playFishingCast', 'playBowRelease'], 'fishing_cast');
      }
      this.startSwing();
      this.placeCooldown = 0.25;
      return { action: 'castFishingRod', bobber: newBob };
    }

    // 4.3. Throwable Eye of Ender (when not clicking an empty END_PORTAL_FRAME)
    if (held.id === I.EYE_OF_ENDER && world) {
      var shTarget = null;
      if (typeof world.findNearestStronghold === 'function') {
        shTarget = world.findNearestStronghold(this.x, this.z);
      } else if (MC.WorldGen && typeof MC.WorldGen.getStrongholdCoords === 'function') {
        var shList = MC.WorldGen.getStrongholdCoords(world.seed || 1);
        if (Array.isArray(shList) && shList.length > 0) {
          var bestD = Infinity;
          for (var si = 0; si < shList.length; si++) {
            var sc = shList[si];
            var sx = Array.isArray(sc) ? sc[0] : sc.x;
            var sz = Array.isArray(sc) ? sc[1] : sc.z;
            var sd = Math.hypot(sx - this.x, sz - this.z);
            if (sd < bestD) { bestD = sd; shTarget = { x: sx, z: sz }; }
          }
        }
      }
      var eyeOrigin = this.getEyePosition();
      var eyeFwd = this.getForward();
      var tx = (shTarget && typeof shTarget.x === 'number') ? shTarget.x : (Array.isArray(shTarget) ? shTarget[0] : (this.x + eyeFwd[0] * 60));
      var tz = (shTarget && typeof shTarget.z === 'number') ? shTarget.z : (Array.isArray(shTarget) ? shTarget[1] : (this.z + eyeFwd[2] * 60));
      var thrownEye = null;
      if (entities && typeof entities.spawnThrownEye === 'function') {
        if (entities.spawnThrownEye.length >= 4) {
          thrownEye = entities.spawnThrownEye(eyeOrigin[0], eyeOrigin[1], eyeOrigin[2], tx, tz);
        } else {
          thrownEye = entities.spawnThrownEye(this, { x: tx, y: eyeOrigin[1] + 4, z: tz });
        }
      }
      if (this.gameMode === 'survival' && this.inventory) {
        this.inventory.consumeSelected(1);
      }
      if (MC.Audio && typeof MC.Audio.playEyeThrow === 'function') {
        MC.Audio.playEyeThrow();
      } else {
        playSound(audio, ['playEyeThrow', 'playBowRelease'], 'eye_throw');
      }
      emitAdvancement('eye_throw');
      this.startSwing();
      this.placeCooldown = 0.4;
      return { action: 'throwEyeOfEnder', target: { x: tx, z: tz }, entity: thrownEye };
    }

    // 4.35. Throwable Ender Pearl -> parabolic ballistic raycast + teleport (5 HP survival self-damage)
    if (held.id === (I.ENDER_PEARL || 167) && world) {
      var epOrigin = this.getEyePosition();
      var epFwd = this.getForward();
      var ppx = epOrigin[0], ppy = epOrigin[1], ppz = epOrigin[2];
      var pvx = epFwd[0] * 26.0, pvy = epFwd[1] * 26.0 + 3.0, pvz = epFwd[2] * 26.0;
      var landX = this.x, landY = this.y, landZ = this.z;
      var stepDt = 0.03;
      for (var epStep = 0; epStep < 90; epStep++) {
        var nx = ppx + pvx * stepDt;
        var ny = ppy + pvy * stepDt;
        var nz = ppz + pvz * stepDt;
        pvy -= 18.0 * stepDt;
        var bx = Math.floor(nx), by = Math.floor(ny), bz = Math.floor(nz);
        if (world.isSolid && world.isSolid(bx, by, bz)) {
          landX = ppx;
          landY = Math.max(1, ppy);
          landZ = ppz;
          break;
        }
        ppx = nx; ppy = ny; ppz = nz;
        landX = ppx; landY = Math.max(1, ppy); landZ = ppz;
      }
      // Ensure headroom at landing spot
      for (var lift = 0; lift < 3; lift++) {
        if (world.isSolid && (world.isSolid(Math.floor(landX), Math.floor(landY), Math.floor(landZ)) ||
            world.isSolid(Math.floor(landX), Math.floor(landY + 1.0), Math.floor(landZ)))) {
          landY += 1.0;
        } else {
          break;
        }
      }
      if (this.gameMode === 'survival' && this.inventory) {
        this.inventory.consumeSelected(1);
      }
      this.x = landX;
      this.y = landY;
      this.z = landZ;
      this.vx = 0; this.vy = 0; this.vz = 0;
      this.fallDistance = 0;
      if (this.gameMode === 'survival') {
        this.damage(5, 'fall', audio);
      }
      spawnEffectParticles(entities, landX, landY + 0.9, landZ, 'portal', 14);
      playSound(audio, ['playPortal', 'playEyeThrow'], 'portal');
      this.startSwing();
      this.placeCooldown = 0.85;
      return { action: 'enderPearlTeleport', pos: [landX, landY, landZ] };
    }

    // 4.4. Glass Bottle: right-click Water -> WATER_BOTTLE
    if (held.id === (I.GLASS_BOTTLE || 308) && world) {
      var wHit = this.raycastBlock(world, this.getReach(), true);
      if (wHit && wHit.blockId === B.WATER) {
        var wbId = I.WATER_BOTTLE || 309;
        if (this.gameMode === 'survival' && this.inventory) {
          if (held.count <= 1) {
            this.inventory.setSlot(this.inventory.selectedSlot, { id: wbId, count: 1 });
          } else {
            this.inventory.consumeSelected(1);
            var leftWb = this.inventory.addItem(wbId, 1);
            if (leftWb > 0 && entities && typeof entities.spawnDrop === 'function') {
              entities.spawnDrop(this.x, this.y + 0.5, this.z, wbId, leftWb);
            }
          }
        } else if (this.inventory && !this.inventory.hasItem(wbId, 1)) {
          this.inventory.addItem(wbId, 1);
        }
        playSound(audio, ['playSplash', 'playDrink'], 'splash');
        this.startSwing();
        this.placeCooldown = 0.25;
        return { action: 'fillBottle', pos: [wHit.x, wHit.y, wHit.z], itemId: wbId };
      }
      return null;
    }

    // 4.5. White Dye acts as Bone Meal (grows Saplings, Wheat, Nether Wart, Grass flora, Bamboo)
    if (held.id === (I.DYE_WHITE || 339) && hit && world) {
      if (MC.BlockPhysics && typeof MC.BlockPhysics.applyBonemeal === 'function') {
        var bmRes = MC.BlockPhysics.applyBonemeal(world, hit.x, hit.y, hit.z, { entities: entities, audio: audio });
        if (bmRes && bmRes.consumed) {
          if (this.gameMode === 'survival' && this.inventory) {
            this.inventory.consumeSelected(1);
          }
          spawnBoneMealParticles(entities, hit.x, hit.y, hit.z);
          playSound(audio, ['playPop', 'playPlace'], 'place', 'grass');
          this.startSwing();
          this.placeCooldown = 0.25;
          return { action: 'boneMeal', pos: [hit.x, hit.y, hit.z], result: bmRes.action };
        }
        return null;
      }
      var bmUsed = false;
      if (hit.blockId === B.WHEAT) {
        var wm = getBlockMetaSafe(world, hit.x, hit.y, hit.z);
        if ((wm & 3) < 3) {
          var nextW = Math.min(3, (wm & 3) + 1 + Math.floor(Math.random() * 2));
          setBlockWithMeta(world, hit.x, hit.y, hit.z, B.WHEAT, nextW);
          bmUsed = true;
        }
      } else if (hit.blockId === B.NETHER_WART) {
        var nwm = getBlockMetaSafe(world, hit.x, hit.y, hit.z);
        if ((nwm & 3) < 3) {
          setBlockWithMeta(world, hit.x, hit.y, hit.z, B.NETHER_WART, Math.min(3, (nwm & 3) + 1));
          bmUsed = true;
        }
      } else if (hit.blockId === B.BAMBOO) {
        var topBy = hit.y;
        while (topBy + 1 < maxY && world.getBlock(hit.x, topBy + 1, hit.z) === B.BAMBOO) topBy++;
        var grew = 0;
        for (var bg = 1; bg <= 2 && topBy + bg < maxY; bg++) {
          if (world.getBlock(hit.x, topBy + bg, hit.z) === B.AIR) {
            if (bg === 1) setBlockWithMeta(world, hit.x, topBy, hit.z, B.BAMBOO, 0);
            setBlockWithMeta(world, hit.x, topBy + bg, hit.z, B.BAMBOO, bg === 2 ? 1 : 0);
            grew++;
          } else {
            break;
          }
        }
        if (grew > 0) bmUsed = true;
      } else if (hit.blockId === B.GRASS) {
        for (var gdx = -2; gdx <= 2; gdx++) {
          for (var gdz = -2; gdz <= 2; gdz++) {
            if (Math.random() > 0.45) continue;
            var gx = hit.x + gdx, gy = hit.y, gz = hit.z + gdz;
            if (gy + 1 < maxY && world.getBlock(gx, gy, gz) === B.GRASS && world.getBlock(gx, gy + 1, gz) === B.AIR) {
              var rFl = Math.random();
              var flId = rFl < 0.72 ? B.TALL_GRASS : (rFl < 0.86 ? B.POPPY : B.DANDELION);
              setBlockWithMeta(world, gx, gy + 1, gz, flId, 0);
              bmUsed = true;
            }
          }
        }
      }
      if (bmUsed) {
        if (this.gameMode === 'survival' && this.inventory) {
          this.inventory.consumeSelected(1);
        }
        spawnBoneMealParticles(entities, hit.x, hit.y, hit.z);
        playSound(audio, ['playPop', 'playPlace'], 'place', 'grass');
        this.startSwing();
        this.placeCooldown = 0.25;
        return { action: 'boneMeal', pos: [hit.x, hit.y, hit.z] };
      }
      return null;
    }

    // 4.6. Nether Wart Item: plant NETHER_WART on SOUL_SAND
    if (held.id === (I.NETHER_WART_ITEM || 300) && hit && world) {
      if (hit.blockId === B.SOUL_SAND && hit.y + 1 < maxY && world.getBlock(hit.x, hit.y + 1, hit.z) === B.AIR) {
        setBlockWithMeta(world, hit.x, hit.y + 1, hit.z, B.NETHER_WART, 0);
        if (this.gameMode === 'survival' && this.inventory) {
          this.inventory.consumeSelected(1);
        }
        this.startSwing();
        playSound(audio, ['playPlace', 'playStep'], 'place', 'grass');
        this.placeCooldown = 0.2;
        emitAdvancement('crop_planted', { blockId: B.NETHER_WART });
        return { action: 'plant', pos: [hit.x, hit.y + 1, hit.z], blockId: B.NETHER_WART };
      }
      return null;
    }

    // 4.7. Minecart: place on Rail or Powered Rail
    if (held.id === (I.MINECART || 321) && hit && world) {
      if (hit.blockId === B.RAIL || hit.blockId === B.POWERED_RAIL) {
        var mcX = hit.x + 0.5;
        var mcY = hit.y + 0.1;
        var mcZ = hit.z + 0.5;
        var placedCart = null;
        if (entities) {
          if (typeof entities.spawnMinecart === 'function') {
            placedCart = entities.spawnMinecart(mcX, mcY, mcZ);
          } else {
            if (!Array.isArray(entities.minecarts)) entities.minecarts = [];
            placedCart = { x: mcX, y: mcY, z: mcZ, vx: 0, vy: 0, vz: 0, yaw: this.yaw, rider: null, dead: false };
            entities.minecarts.push(placedCart);
          }
        }
        if (this.gameMode === 'survival' && this.inventory) {
          this.inventory.consumeSelected(1);
        }
        this.startSwing();
        playSound(audio, ['playPlace'], 'place', 'metal');
        this.placeCooldown = 0.3;
        return { action: 'placeMinecart', pos: [mcX, mcY, mcZ], minecart: placedCart };
      }
      return null;
    }

    // 4.8. Lily Pad: allow placing directly on top of BLOCKS.WATER
    if (held.id === B.LILY_PAD && world) {
      var lpHit = this.raycastBlock(world, this.getReach(), true);
      if (lpHit && lpHit.blockId === B.WATER && lpHit.y + 1 < maxY && world.getBlock(lpHit.x, lpHit.y + 1, lpHit.z) === B.AIR) {
        setBlockWithMeta(world, lpHit.x, lpHit.y + 1, lpHit.z, B.LILY_PAD, 0);
        if (this.gameMode === 'survival' && this.inventory) {
          this.inventory.consumeSelected(1);
        }
        this.startSwing();
        playSound(audio, ['playSplash', 'playPlace'], 'place', 'grass');
        this.placeCooldown = 0.22;
        return { action: 'place', pos: [lpHit.x, lpHit.y + 1, lpHit.z], blockId: B.LILY_PAD, meta: 0 };
      }
    }

    // 4.9. Wither Skeleton Skull item (301) places WITHER_SKULL_BLOCK (81) + checks Wither summon
    if (held.id === (I.WITHER_SKELETON_SKULL || 301) && hit && world) {
      var wsx = hit.placeX !== undefined ? hit.placeX : (hit.x + hit.nx);
      var wsy = hit.placeY !== undefined ? hit.placeY : (hit.y + hit.ny);
      var wsz = hit.placeZ !== undefined ? hit.placeZ : (hit.z + hit.nz);
      if (wsy >= 0 && wsy < maxY) {
        var wsExisting = world.getBlock(wsx, wsy, wsz);
        if (wsExisting === B.AIR || isFluidBlock(wsExisting) || wsExisting === B.TALL_GRASS) {
          var wsMeta = oppositeFacing(getFacingFromYaw(this.yaw));
          setBlockWithMeta(world, wsx, wsy, wsz, B.WITHER_SKULL_BLOCK, wsMeta);
          if (this.gameMode === 'survival' && this.inventory) {
            this.inventory.consumeSelected(1);
          }
          this._checkWitherSummonAt(world, entities, audio, wsx, wsy, wsz);
          this.startSwing();
          playSound(audio, ['playPlace'], 'place', 'stone');
          this.placeCooldown = 0.25;
          return { action: 'place', pos: [wsx, wsy, wsz], blockId: B.WITHER_SKULL_BLOCK, meta: wsMeta };
        }
      }
      return null;
    }

    // 5. Armor & Elytra Quick-Equip on right-click
    var isHeldArmor = (MC.Registry && typeof MC.Registry.isArmor === 'function')
      ? MC.Registry.isArmor(held.id)
      : !!(hInfo && ((typeof hInfo.armorSlot === 'number' && hInfo.armorSlot >= 0 && hInfo.armorSlot <= 3) ||
                     (typeof hInfo.armorSlot === 'string' && hInfo.armorSlot.length > 0) ||
                     hInfo.elytra));
    if (held.id === (I.ELYTRA || 322)) isHeldArmor = true;
    if (isHeldArmor && this.inventory) {
      var equipped = false;
      var equipFn = this.inventory.equipArmorFromSlot || this.inventory.equipArmor;
      if (typeof equipFn === 'function') {
        equipped = !!equipFn.call(this.inventory, this.inventory.selectedSlot);
      }
      // Fallback for Elytra if inventory.equipArmorFromSlot expects numeric slot index
      if (!equipped && held.id === (I.ELYTRA || 322) && Array.isArray(this.inventory.armor)) {
        var prevChest = this.inventory.armor[1];
        this.inventory.armor[1] = held;
        this.inventory.setSlot(this.inventory.selectedSlot, prevChest || null);
        this.inventory.dirty = true;
        equipped = true;
      }
      if (equipped) {
        emitAdvancement('equip_armor', { id: held.id });
        if (held.id === (I.ELYTRA || 322)) {
          emitAdvancement('equip_elytra');
        }
        this.startSwing();
        playSound(audio, ['playClick', 'playPlace'], 'equip');
        this.placeCooldown = 0.25;
        return { action: 'equipArmor', itemId: held.id };
      }
    }

    // 6. Drink held potion/milk or Eat held food (direct call fallback; normal hold runs in update() over 1.2s)
    if (this._canDrinkHeld()) {
      return this._finishDrinking(held, hInfo, entities, audio);
    }
    if (this._canEatHeld()) {
      return this._finishEating(held, hInfo, entities, audio);
    }

    // 7. Place held block (canonical isBlock check supporting 1..99 and 190..254)
    if (hit && ((hInfo && hInfo.isBlock) || isBlockId(held.id))) {
      var px = hit.placeX !== undefined ? hit.placeX : (hit.x + hit.nx);
      var py = hit.placeY !== undefined ? hit.placeY : (hit.y + hit.ny);
      var pz = hit.placeZ !== undefined ? hit.placeZ : (hit.z + hit.nz);

      if (hit.blockId === B.TALL_GRASS) {
        px = hit.x;
        py = hit.y;
        pz = hit.z;
      }

      if (py < 0 || py >= maxY) return null;

      var existing = world.getBlock(px, py, pz);
      if (existing !== B.AIR && !isFluidBlock(existing) && existing !== B.TALL_GRASS && existing !== B.FIRE) {
        return null;
      }

      if (!this._hasBlockSupport(world, held.id, px, py, pz, hit)) {
        return null;
      }

      var isDoor = (held.id === B.OAK_DOOR_CLOSED || held.id === B.OAK_DOOR_OPEN);
      if (isDoor) {
        if (py + 1 >= maxY) return null;
        var upperExisting = world.getBlock(px, py + 1, pz);
        if (upperExisting !== B.AIR && !isFluidBlock(upperExisting) && upperExisting !== B.TALL_GRASS && upperExisting !== B.FIRE) {
          return null;
        }
      }

      var placeInfo = getBlockInfo(held.id);
      var isSolidPlace = placeInfo ? !!placeInfo.solid : true;
      var meta = this._computePlacementMeta(world, held.id, px, py, pz, hit);
      if (isSolidPlace && (this.overlapsBlock(px, py, pz, held.id, meta) || (isDoor && this.overlapsBlock(px, py + 1, pz, held.id, meta | 4)))) {
        return null;
      }

      // Persistent bit for player-placed leaf blocks so they don't decay
      if (held.id === B.OAK_LEAVES || held.id === B.BIRCH_LEAVES || held.id === B.SPRUCE_LEAVES ||
          held.id === B.JUNGLE_LEAVES || held.id === B.ACACIA_LEAVES || held.id === B.DARK_OAK_LEAVES ||
          held.id === B.CHERRY_LEAVES || held.id === B.MANGROVE_LEAVES) {
        meta = (meta | 1) & 15;
      }

      if (held.id === B.BED && MC.BlockPhysics && typeof MC.BlockPhysics.placeBed === 'function') {
        var bedRes = MC.BlockPhysics.placeBed(world, px, py, pz, this.yaw);
        if (!bedRes || !bedRes.ok) return null;
      } else {
        setBlockWithMeta(world, px, py, pz, held.id, meta);
      }
      emitAdvancement('block_placed', { blockId: held.id, id: held.id });

      if (isDoor) {
        setBlockWithMeta(world, px, py + 1, pz, held.id, meta | 4);
      }

      if (held.id === B.FURNACE && MC.Furnace && world.setBlockEntity) {
        world.setBlockEntity(px, py, pz, MC.Furnace.create());
      } else if (held.id === B.CHEST && MC.Chest && world.setBlockEntity) {
        world.setBlockEntity(px, py, pz, MC.Chest.create());
      } else if (held.id === B.BREWING_STAND && world.setBlockEntity) {
        var bseNew = (MC.Brewing && typeof MC.Brewing.create === 'function')
          ? MC.Brewing.create()
          : { type: 'brewing', ingredient: null, bottles: [null, null, null], fuel: null, fuelCharges: 0, progress: 0 };
        world.setBlockEntity(px, py, pz, bseNew);
      } else if (held.id === B.CAMPFIRE && world.setBlockEntity) {
        world.setBlockEntity(px, py, pz, { type: 'campfire', items: [] });
      } else if (held.id === B.OAK_SIGN && world.setBlockEntity) {
        world.setBlockEntity(px, py, pz, { type: 'sign', lines: ['', '', '', ''] });
      }

      if (held.id === B.WITHER_SKULL_BLOCK) {
        this._checkWitherSummonAt(world, entities, audio, px, py, pz);
      }

      if ((held.id === B.RAIL || held.id === B.POWERED_RAIL) && typeof world.updateRailShape === 'function') {
        world.updateRailShape(px, py, pz);
        world.updateRailShape(px + 1, py, pz);
        world.updateRailShape(px - 1, py, pz);
        world.updateRailShape(px, py, pz + 1);
        world.updateRailShape(px, py, pz - 1);
      }

      if (held.id === B.BAMBOO && py > 0 && world.getBlock(px, py - 1, pz) === B.BAMBOO) {
        setBlockWithMeta(world, px, py - 1, pz, B.BAMBOO, 0);
      }

      if (isRedstoneBlock(held.id)) {
        notifyRedstone(world, px, py, pz);
      }

      if (this.gameMode === 'survival') {
        this.inventory.consumeSelected(1);
      }

      // Open Sign Editor automatically when placing an Oak Sign
      if (held.id === B.OAK_SIGN && callbacks) {
        if (typeof callbacks.onOpenSignEditor === 'function') {
          callbacks.onOpenSignEditor(px, py, pz);
        } else if (typeof callbacks.onOpenUI === 'function') {
          callbacks.onOpenUI('sign', { x: px, y: py, z: pz });
        }
      }

      this.startSwing();
      playSound(audio, ['playPlace', 'playStep'], 'place', placeInfo ? placeInfo.material : null);
      this.placeCooldown = 0.22;
      return { action: 'place', pos: [px, py, pz], blockId: held.id, meta: meta };
    }

    return null;
  };

  Player.prototype._checkWitherSummonAt = function(world, entities, audio, wx, wy, wz) {
    if (!world || typeof world.checkWitherSummon !== 'function') return false;
    var summonRes = world.checkWitherSummon(wx, wy, wz, entities, audio);
    if (!summonRes) return false;

    if (entities && typeof entities.spawnMob === 'function') {
      var sx = (summonRes && typeof summonRes.x === 'number') ? summonRes.x : (wx + 0.5);
      var sy = (summonRes && typeof summonRes.y === 'number') ? summonRes.y : (wy - 1.5);
      var sz = (summonRes && typeof summonRes.z === 'number') ? summonRes.z : (wz + 0.5);
      var alreadySpawned = false;
      if (Array.isArray(entities.mobs)) {
        for (var i = 0; i < entities.mobs.length; i++) {
          var m = entities.mobs[i];
          if (m && m.type === 'wither' && !m.dead && Math.hypot(m.x - sx, m.z - sz) < 6) {
            alreadySpawned = true;
            break;
          }
        }
      }
      if (!alreadySpawned) {
        entities.spawnMob('wither', sx, sy, sz);
        if (MC.Audio && typeof MC.Audio.playWitherSpawn === 'function') {
          MC.Audio.playWitherSpawn();
        } else {
          playSound(audio, ['playWitherSpawn', 'playExplosion'], 'wither_spawn');
        }
      }
    }
    emitAdvancement('wither_summon');
    return true;
  };

  Player.prototype.tryInteractOrPlace = Player.prototype.interact;

  // =========================================================================
  // Main Tick Update
  // =========================================================================
  Player.prototype._updateRedstoneTimers = function(dt, world, audio) {
    var B = getBlocks();
    // 1. Stone Button auto-release after 1.0s
    if (this._pressedButtons && this._pressedButtons.length > 0) {
      for (var i = this._pressedButtons.length - 1; i >= 0; i--) {
        var b = this._pressedButtons[i];
        b.timer -= dt;
        if (b.timer <= 0) {
          this._pressedButtons.splice(i, 1);
          if (world.getBlock(b.x, b.y, b.z) === B.STONE_BUTTON) {
            var bm = getBlockMetaSafe(world, b.x, b.y, b.z);
            if (bm & 8) {
              setBlockWithMeta(world, b.x, b.y, b.z, B.STONE_BUTTON, bm & ~8);
              notifyRedstone(world, b.x, b.y, b.z);
              playSound(audio, ['playRedstoneClick', 'playClick'], 'click', false);
            }
          }
        }
      }
    }

    // 2. Pressure Plate stepping / unstepping
    var fx = Math.floor(this.x);
    var fy = Math.floor(this.y + 0.05);
    var fz = Math.floor(this.z);
    var onPlate = (!this.flying && !this.dead && world.getBlock(fx, fy, fz) === B.PRESSURE_PLATE);
    if (this._activePlate) {
      var ap = this._activePlate;
      if (!onPlate || ap[0] !== fx || ap[1] !== fy || ap[2] !== fz) {
        if (world.getBlock(ap[0], ap[1], ap[2]) === B.PRESSURE_PLATE) {
          var apm = getBlockMetaSafe(world, ap[0], ap[1], ap[2]);
          if (apm & 1) {
            setBlockWithMeta(world, ap[0], ap[1], ap[2], B.PRESSURE_PLATE, apm & ~1);
            notifyRedstone(world, ap[0], ap[1], ap[2]);
            playSound(audio, ['playRedstoneClick', 'playClick'], 'click', false);
          }
        }
        this._activePlate = null;
      }
    }
    if (onPlate) {
      var pm = getBlockMetaSafe(world, fx, fy, fz);
      if ((pm & 1) === 0) {
        setBlockWithMeta(world, fx, fy, fz, B.PRESSURE_PLATE, pm | 1);
        notifyRedstone(world, fx, fy, fz);
        playSound(audio, ['playRedstoneClick', 'playClick'], 'click', true);
      }
      this._activePlate = [fx, fy, fz];
    }
  };

  Player.prototype._updateBoatRiding = function(dt, moveF, moveR, sneakDown, world, audio) {
    var boat = this.ridingBoat;
    if (!boat || boat.dead || sneakDown) {
      if (boat) {
        boat.rider = null;
        this.y = boat.y + 0.85;
      }
      this.ridingBoat = null;
      this.fallDistance = 0;
      return false;
    }

    // Turn left/right with A/D (moveR), forward/back with W/S (moveF)
    if (typeof boat.yaw !== 'number') boat.yaw = this.yaw;
    boat.yaw += moveR * 2.2 * dt;

    var inWater = !!(
      world.isWater && (
        world.isWater(Math.floor(boat.x), Math.floor(boat.y - 0.15), Math.floor(boat.z)) ||
        world.isWater(Math.floor(boat.x), Math.floor(boat.y + 0.15), Math.floor(boat.z))
      )
    );
    var maxSpd = inWater ? 8.5 : 1.8;
    var fwdX = Math.sin(boat.yaw);
    var fwdZ = -Math.cos(boat.yaw);

    var targetVx = fwdX * moveF * maxSpd;
    var targetVz = fwdZ * moveF * maxSpd;
    var drag = inWater ? 4.5 : 8.0;
    var blend = expBlend(drag, dt);
    boat.vx = (boat.vx || 0) + (targetVx - (boat.vx || 0)) * blend;
    boat.vz = (boat.vz || 0) + (targetVz - (boat.vz || 0)) * blend;

    // Simple horizontal collision so boat doesn't enter solid blocks
    var nx = boat.x + boat.vx * dt;
    if (!world.isSolid(Math.floor(nx + (boat.vx > 0 ? 0.55 : -0.55)), Math.floor(boat.y + 0.3), Math.floor(boat.z))) {
      boat.x = nx;
    } else {
      boat.vx = 0;
    }
    var nz = boat.z + boat.vz * dt;
    if (!world.isSolid(Math.floor(boat.x), Math.floor(boat.y + 0.3), Math.floor(nz + (boat.vz > 0 ? 0.55 : -0.55)))) {
      boat.z = nz;
    } else {
      boat.vz = 0;
    }

    // Buoyancy / gravity on boat
    if (inWater) {
      var waterTop = Math.floor(boat.y + 0.15) + 0.82;
      boat.y += (waterTop - boat.y) * expBlend(10.0, dt);
      boat.vy = 0;
    } else {
      boat.vy = (boat.vy || 0) - GRAVITY * dt;
      var ny = boat.y + boat.vy * dt;
      if (world.isSolid(Math.floor(boat.x), Math.floor(ny), Math.floor(boat.z))) {
        boat.y = Math.floor(ny) + 1.0;
        boat.vy = 0;
      } else {
        boat.y = ny;
      }
    }

    // Animate paddles & play paddle splash SFX
    if (Math.abs(moveF) > 0.05 || Math.abs(moveR) > 0.05) {
      boat.paddlePhase = (boat.paddlePhase || 0) + dt * (inWater ? 8.0 : 4.0);
      this._boatPaddleSoundTimer += dt;
      if (inWater && this._boatPaddleSoundTimer >= 0.55) {
        this._boatPaddleSoundTimer = 0;
        playSound(audio, ['playBoatPaddle', 'playSplash'], 'boat_paddle');
      }
    } else {
      this._boatPaddleSoundTimer = 0;
    }

    // Sync player to boat seat
    this.x = boat.x;
    this.y = boat.y + 0.35;
    this.z = boat.z;
    this.vx = boat.vx;
    this.vy = 0;
    this.vz = boat.vz;
    this.onGround = true;
    this.fallDistance = 0;
    return true;
  };

  Player.prototype._updateMinecartRiding = function(dt, moveF, moveR, sneakDown, jumpJustPressed, world, audio) {
    var cart = this.ridingMinecart;
    if (!cart || cart.dead || sneakDown || jumpJustPressed) {
      if (cart) {
        cart.rider = null;
        this.y = cart.y + 0.85;
      }
      this.ridingMinecart = null;
      this.fallDistance = 0;
      return false;
    }

    // Nudge momentum along look direction with W/S
    if (Math.abs(moveF) > 0.05) {
      var fwdX = Math.sin(this.yaw);
      var fwdZ = -Math.cos(this.yaw);
      cart.vx = (cart.vx || 0) + fwdX * moveF * 6.0 * dt;
      cart.vz = (cart.vz || 0) + fwdZ * moveF * 6.0 * dt;
    }

    // Track distance ridden on rails for "On A Rail" advancement (16 blocks)
    if (typeof cart._lastRiderX === 'number' && typeof cart._lastRiderZ === 'number') {
      var stepD = Math.hypot(cart.x - cart._lastRiderX, cart.z - cart._lastRiderZ);
      if (stepD < 12) {
        this._minecartDist += stepD;
      }
    }
    cart._lastRiderX = cart.x;
    cart._lastRiderZ = cart.z;
    if (this._minecartDist >= 16 && !this._minecartAdvEmitted) {
      this._minecartAdvEmitted = true;
      emitAdvancement('minecart_ride');
    }

    var spd = Math.hypot(cart.vx || 0, cart.vz || 0);
    if (spd > 0.5) {
      this._minecartSoundTimer += dt;
      if (this._minecartSoundTimer >= 0.45) {
        this._minecartSoundTimer = 0;
        if (MC.Audio && typeof MC.Audio.playMinecartRoll === 'function') {
          MC.Audio.playMinecartRoll(spd, cart.x, cart.y, cart.z);
        } else if (audio && typeof audio.playMinecartRoll === 'function') {
          audio.playMinecartRoll(spd, cart.x, cart.y, cart.z);
        }
      }
    } else {
      this._minecartSoundTimer = 0;
    }

    // Sync player seat to minecart
    this.x = cart.x;
    this.y = cart.y + 0.35;
    this.z = cart.z;
    this.vx = cart.vx || 0;
    this.vy = cart.vy || 0;
    this.vz = cart.vz || 0;
    this.onGround = true;
    this.fallDistance = 0;
    return true;
  };

  Player.prototype._updateElytraGlide = function(dt, world, entities, audio) {
    if (!this.hasElytraEquipped() || this.onGround || this.inWater || this.inLava || this.flying || this.ridingBoat || this.ridingMinecart) {
      this.gliding = false;
      this._fireworkBoostTimer = 0;
      return false;
    }

    var fwd = this.getForward();
    var curSpd = Math.hypot(this.vx, this.vy, this.vz);
    var pitchSin = fwd[1];

    // Pitch-controlled aerodynamic flight: dive accelerates up to 24 blk/s; climb trades speed for altitude
    if (pitchSin < 0) {
      curSpd += (-pitchSin) * 20.0 * dt;
    } else {
      curSpd -= pitchSin * 14.0 * dt;
    }

    // Gentle aerodynamic drag
    curSpd *= Math.pow(0.988, dt * 60);
    var minSpd = pitchSin > 0.25 ? 3.5 : 8.0;
    var maxSpd = this._fireworkBoostTimer > 0 ? 30.0 : 24.0;
    if (curSpd < minSpd) curSpd = minSpd;
    if (curSpd > maxSpd) curSpd = maxSpd;

    var sinkBias = pitchSin > -0.05 ? 1.15 : 0.35;
    var targetVx = fwd[0] * curSpd;
    var targetVy = fwd[1] * curSpd - sinkBias;
    var targetVz = fwd[2] * curSpd;
    var steer = expBlend(5.5, dt);
    this.vx += (targetVx - this.vx) * steer;
    this.vy += (targetVy - this.vy) * steer;
    this.vz += (targetVz - this.vz) * steer;

    if (this._fireworkBoostTimer > 0) {
      this._fireworkBoostTimer = Math.max(0, this._fireworkBoostTimer - dt);
      this._fireworkTrailTimer += dt;
      if (this._fireworkTrailTimer >= 0.06) {
        this._fireworkTrailTimer = 0;
        spawnFireworkSparks(entities, this.x - fwd[0] * 0.5, this.y + 0.6, this.z - fwd[2] * 0.5, 4);
      }
    }

    var preVy = this.vy;
    this.moveAndCollide(world, this.vx * dt, this.vy * dt, this.vz * dt);

    // Check water entry
    if (world.isWater && world.isWater(Math.floor(this.x), Math.floor(this.y + 0.1), Math.floor(this.z))) {
      this.inWater = true;
      this.gliding = false;
      this.fallDistance = 0;
      return true;
    }

    // Gentle landing avoids fall damage; steep high-speed crash deals mild damage
    if (this.onGround) {
      this.gliding = false;
      this._fireworkBoostTimer = 0;
      if (preVy < -15.0) {
        var crashDmg = Math.floor((-preVy - 13.0) * 0.5);
        if (crashDmg > 0) this.damage(crashDmg, 'fall', audio);
      }
      this.fallDistance = 0;
      return true;
    }

    this.fallDistance = 0;

    // Elytra wind audio & durability tick
    this._elytraWindTimer += dt;
    if (this._elytraWindTimer >= 0.45) {
      this._elytraWindTimer = 0;
      if (MC.Audio && typeof MC.Audio.playElytraWind === 'function') {
        MC.Audio.playElytraWind(curSpd);
      } else if (audio && typeof audio.playElytraWind === 'function') {
        audio.playElytraWind(curSpd);
      }
    }

    if (this.gameMode === 'survival' && this.inventory && Array.isArray(this.inventory.armor) && this.inventory.armor[1]) {
      this._elytraDurTimer += dt;
      if (this._elytraDurTimer >= 1.0) {
        this._elytraDurTimer -= 1.0;
        var elytraSlot = this.inventory.armor[1];
        if (typeof elytraSlot.durability === 'number' && elytraSlot.durability > 1 && shouldConsumeDurability(elytraSlot)) {
          elytraSlot.durability = Math.max(1, elytraSlot.durability - 1);
          this.inventory.dirty = true;
        }
      }
    }

    return true;
  };

  Object.defineProperty(Player.prototype, 'isSneaking', {
    get: function() { return !!this.sneaking; },
    set: function(v) { this.sneaking = !!v; },
    enumerable: true,
    configurable: true
  });

  Object.defineProperty(Player.prototype, 'crouching', {
    get: function() { return !!this.sneaking; },
    set: function(v) { this.sneaking = !!v; },
    enumerable: true,
    configurable: true
  });

  Player.prototype.triggerEmote = function(emoteId, duration) {
    if (!emoteId) {
      this.activeEmote = null;
      this.emote = null;
      return null;
    }
    var idStr = String(emoteId).trim();
    if (!idStr) {
      this.activeEmote = null;
      this.emote = null;
      return null;
    }
    var dur = (typeof duration === 'number' && isFinite(duration) && duration >= 0) ? duration : 2.5;
    if (duration === undefined && MC.Shop && typeof MC.Shop.getVisualSpec === 'function') {
      var spec = MC.Shop.getVisualSpec(idStr);
      if (spec && typeof spec.durationSec === 'number' && spec.durationSec >= 0) {
        dur = spec.durationSec;
      }
    }
    this.activeEmote = {
      id: idStr,
      startedAt: this.elapsedTime || 0,
      duration: dur,
      remaining: dur,
      elapsed: 0
    };
    this.emote = idStr;
    return this.activeEmote;
  };

  Player.prototype._updateDarknessAndEmote = function(dt, isMoving) {
    // Smooth Deep Dark Darkness intensity transition
    if (this.darknessTimer > 0) {
      this.darknessTimer = Math.max(0, this.darknessTimer - dt);
      if (this.darknessTimer <= 0 && this.darknessTarget > 0) {
        this.darknessTarget = 0;
      }
    }
    var targetDark = (typeof this.darknessTarget === 'number' && isFinite(this.darknessTarget))
      ? Math.max(0, Math.min(1, this.darknessTarget))
      : 0;
    var curDark = (typeof this.darknessStrength === 'number' && isFinite(this.darknessStrength))
      ? this.darknessStrength
      : 0;
    var darkLerp = 1 - Math.exp(-3.5 * dt);
    curDark += (targetDark - curDark) * darkLerp;
    if (Math.abs(targetDark - curDark) < 0.001) curDark = targetDark;
    this.darknessStrength = curDark;

    // Active Emote timer progression
    if (this.activeEmote) {
      this.activeEmote.elapsed = (this.activeEmote.elapsed || 0) + dt;
      if (this.activeEmote.duration > 0) {
        this.activeEmote.remaining = (this.activeEmote.remaining || 0) - dt;
        if (this.activeEmote.remaining <= 0) {
          this.activeEmote = null;
          this.emote = null;
        }
      } else if (isMoving && (this.activeEmote.id === 'emote_sit' || this.activeEmote.id === 'sit')) {
        this.activeEmote = null;
        this.emote = null;
      }
    }
  };

  Player.prototype.update = function(dt, input, world, entities, audio, callbacks) {
    if (!world) return null;
    if (!isFinite(dt) || dt <= 0) return null;
    if (dt > 0.1) dt = 0.1;

    this.elapsedTime += dt;
    input = input || {};
    this._lastOnActionbar = (callbacks && typeof callbacks.onActionbar === 'function') ? callbacks.onActionbar : null;

    if (input.lookDx || input.lookDy) {
      this.look(input.lookDx || 0, input.lookDy || 0);
    }

    // Clear dead fishing bobber reference
    if (this.fishingBobber && this.fishingBobber.dead) {
      this.fishingBobber = null;
    }

    // Track hotbar slot switch for equipBob animation & cancel slot-bound holds
    if (this.inventory) {
      var curSlot = this.inventory.selectedSlot || 0;
      if (curSlot !== this._lastSelectedSlot) {
        this._lastSelectedSlot = curSlot;
        this.equipBob = 1.0;
        if (this.combatPolish && typeof this.combatPolish.onHotbarSlotChange === 'function') {
          this.combatPolish.onHotbarSlotChange(curSlot, this.inventory.getSelected());
        }
        this.bowDrawing = false;
        this.bowCharge = 0;
        this._bowHeldManual = false;
        this.isBlocking = false;
        this._shieldHeldManual = false;
        this.eatingTimer = 0;
        this.isEating = false;
        this.isDrinking = false;
        this.eatingItemId = 0;
        this._eatHeldManual = false;
        this._eatCrunchTimer = 0;
        if (this.fishingBobber) {
          this.fishingBobber.dead = true;
          this.fishingBobber = null;
        }
      }
    }
    if (this.equipBob > 0) {
      this.equipBob = Math.max(0, this.equipBob - dt * 5.0);
    }

    // Update hand swing animation
    if (this.swinging) {
      this.swingProgress += dt * 4.5;
      if (this.swingProgress >= 1.0) {
        this.swingProgress = 0;
        this.swinging = false;
      }
    }

    if (this.dead) {
      this._decayCameraEffects(dt);
      this._updateDarknessAndEmote(dt, false);
      this.limbSwingAmount += (0 - this.limbSwingAmount) * expBlend(10.0, dt);
      if (this.limbSwingAmount < 1e-4) this.limbSwingAmount = 0;
      this.walkAmp += (0 - this.walkAmp) * expBlend(10.0, dt);
      if (this.walkAmp < 1e-4) this.walkAmp = 0;
      this.bobX = 0;
      this.bobY = 0;
      this.bobRoll = 0;
      this.handBobX = 0;
      this.handBobY = 0;
      this.landDip = 0;
      this.landDipVel = 0;
      this.sprintFovOffset += (0 - this.sprintFovOffset) * expBlend(10.0, dt);
      if (this.sprintFovOffset < 1e-3) this.sprintFovOffset = 0;
      this.targetHit = null;
      this.targetBlock = null;
      this.crackStage = -1;
      this.bowDrawing = false;
      this.bowCharge = 0;
      this._bowHeldManual = false;
      this.isBlocking = false;
      this._shieldHeldManual = false;
      this.eatingTimer = 0;
      this.isEating = false;
      this.isDrinking = false;
      this._eatHeldManual = false;
      this.gliding = false;
      return null;
    }

    // Normalize input axes & buttons
    var moveF = 0;
    var moveR = 0;
    if (input.moveForward !== undefined) {
      moveF = input.moveForward;
    } else {
      if (input.forward || input.w) moveF += 1;
      if (input.back || input.s) moveF -= 1;
    }
    if (input.moveRight !== undefined) {
      moveR = input.moveRight;
    } else {
      if (input.right || input.d) moveR += 1;
      if (input.left || input.a) moveR -= 1;
    }

    var jumpDown = !!(input.jump || input.space);
    var sneakDown = !!(input.sneak || input.crouch || input.shift);
    var sprintReq = !!(input.sprint || input.ctrl);

    var attackDown = !!(input.attack || input.mine || input.leftDown || input.mouseLeft);
    var attackJustPressed = !!(
      input.attackJustPressed ||
      input.leftJustPressed ||
      input.mineJustPressed ||
      (attackDown && !this._prevAttackDown)
    );
    this._prevAttackDown = attackDown;

    var useDown = !!(input.use || input.place || input.rightDown || input.mouseRight);
    var useJustPressed = !!(
      input.useJustPressed ||
      input.rightJustPressed ||
      input.placeJustPressed ||
      (useDown && !this._prevUseDown)
    );
    this._prevUseDown = useDown;

    // Creative double-tap Space toggles flying; mid-air Space while falling activates Elytra glide
    var jumpJustPressed = jumpDown && !this.spaceWasDown;
    this.spaceWasDown = jumpDown;
    var toggledFly = false;
    if (jumpJustPressed && this.gameMode === 'creative' && !this.ridingBoat && !this.ridingMinecart) {
      if (this.elapsedTime - this.lastSpaceTime <= DOUBLE_TAP_WINDOW) {
        this.flying = !this.flying;
        if (this.flying) this.gliding = false;
        this.vy = 0;
        this.fallDistance = 0;
        this.lastSpaceTime = -10;
        toggledFly = true;
      } else {
        this.lastSpaceTime = this.elapsedTime;
      }
    }

    // Sample water, lava, ladder, fire & portal state
    this._sampleEnvironment(world);

    // Elytra activation: mid-air Space while falling (!onGround && vy < -0.5) with Elytra equipped
    if (
      jumpJustPressed &&
      !toggledFly &&
      !this.gliding &&
      !this.flying &&
      !this.onGround &&
      !this.inWater &&
      !this.inLava &&
      !this.ridingBoat &&
      !this.ridingMinecart &&
      this.vy < -0.5 &&
      this.hasElytraEquipped()
    ) {
      this.gliding = true;
      var gFwd = this.getForward();
      if (Math.hypot(this.vx, this.vz) < 6.0) {
        this.vx += gFwd[0] * 6.0;
        this.vz += gFwd[2] * 6.0;
      }
      emitAdvancement('elytra_glide');
    }

    var inBoat = false;
    if (this.ridingBoat) {
      inBoat = this._updateBoatRiding(dt, moveF, moveR, sneakDown, world, audio);
    }

    var inMinecart = false;
    if (!inBoat && this.ridingMinecart) {
      inMinecart = this._updateMinecartRiding(dt, moveF, moveR, sneakDown, jumpJustPressed, world, audio);
    }

    var isGlidingNow = false;
    if (!inBoat && !inMinecart && this.gliding) {
      isGlidingNow = this._updateElytraGlide(dt, world, entities, audio);
    }

    if (!inBoat && !inMinecart && !isGlidingNow) {
      this.sneaking = sneakDown && !this.flying;
      var canSprint = (
        (this.gameMode === 'creative' || this.hunger > 6) &&
        !this.sneaking &&
        !this.bowDrawing &&
        !this.isBlocking &&
        !this.isEating &&
        moveF > 0
      );
      this.sprinting = sprintReq && canSprint;

      // Smooth eye height transition for crouching (exponential lerp)
      var targetEye = this.sneaking ? CROUCH_EYE_HEIGHT : EYE_HEIGHT;
      var eyeLerp = 1 - Math.exp(-16 * dt);
      this.currentEyeHeight += (targetEye - this.currentEyeHeight) * eyeLerp;
      this.eyeHeight = this.currentEyeHeight;

      // Desired horizontal wish vector in XZ plane (matches camera yaw convention)
      var fwdX = Math.sin(this.yaw);
      var fwdZ = -Math.cos(this.yaw);
      var rightX = Math.cos(this.yaw);
      var rightZ = Math.sin(this.yaw);

      var wishX = fwdX * moveF + rightX * moveR;
      var wishZ = fwdZ * moveF + rightZ * moveR;
      var wishLen = Math.sqrt(wishX * wishX + wishZ * wishZ);
      if (wishLen > 1e-6) {
        wishX /= wishLen;
        wishZ /= wishLen;
      }

      var targetSpeed;
      if (this.flying) {
        targetSpeed = this.sprinting ? FLY_SPRINT_SPEED : FLY_SPEED;
      } else if (this.inLava) {
        targetSpeed = LAVA_SPEED;
      } else if (this.inWater) {
        targetSpeed = SWIM_SPEED;
      } else if (this.sneaking) {
        targetSpeed = SNEAK_SPEED;
      } else if (this.sprinting) {
        targetSpeed = SPRINT_SPEED;
      } else {
        targetSpeed = WALK_SPEED;
      }
      if (!this.flying) {
        if (this.combatPolish && typeof this.combatPolish.getMovementSpeedMultiplier === 'function') {
          var cpMult = this.combatPolish.getMovementSpeedMultiplier();
          if (cpMult < 0.999) {
            targetSpeed *= cpMult;
          } else if (this.bowDrawing || this.isBlocking || this.isEating) {
            targetSpeed *= 0.45;
          }
        } else if (this.bowDrawing || this.isBlocking || this.isEating) {
          targetSpeed *= 0.45;
        }
      }
      // Speed status effect (+20% per amplifier level)
      var speedLvl = this.getEffectLevel('speed');
      if (speedLvl > 0 && !this.flying) {
        targetSpeed *= (1 + 0.2 * speedLvl);
      }
      // Special block physics (Soul Sand, Cobweb, Cactus, Berry Bush, Magma, Campfire, Powder Snow)
      if (!this.flying && MC.BlockPhysics && typeof MC.BlockPhysics.evaluateSpecialBlockPhysics === 'function') {
        var specPhys = MC.BlockPhysics.evaluateSpecialBlockPhysics(world, this, dt, { audio: audio });
        if (specPhys) {
          if (typeof specPhys.speedMult === 'number' && specPhys.speedMult < 0.999) {
            targetSpeed *= specPhys.speedMult;
          }
          if (specPhys.resetFall) {
            this.fallDistance = 0;
          }
        }
      } else if (this.onGround && !this.flying) {
        // Fallback Soul Sand (78) speed reduction
        var Bwalk = getBlocks();
        var underWalk = world.getBlock(Math.floor(this.x), Math.floor(this.y - 0.1), Math.floor(this.z));
        var feetWalk = world.getBlock(Math.floor(this.x), Math.floor(this.y + 0.05), Math.floor(this.z));
        if (underWalk === Bwalk.SOUL_SAND || feetWalk === Bwalk.SOUL_SAND) {
          targetSpeed *= 0.55;
        }
      }

      var groundAccel = 18.0;
      var groundDrag = 18.0;
      if (this.onGround && !this.flying && MC.Fluids && typeof MC.Fluids.getGroundPhysics === 'function') {
        var gp = MC.Fluids.getGroundPhysics(world, this.x, this.y, this.z);
        if (gp) {
          groundAccel = gp.accel;
          groundDrag = gp.drag;
        }
      }
      var accel = this.flying ? 12.0 : (this.onGround ? (wishLen > 1e-6 ? groundAccel : groundDrag) : (this.inWater || this.inLava ? 7.0 : 5.0));
      var blend = expBlend(accel, dt);
      this.vx += (wishX * targetSpeed - this.vx) * blend;
      this.vz += (wishZ * targetSpeed - this.vz) * blend;
      if (wishLen < 1e-6 && Math.abs(this.vx) < 0.01) this.vx = 0;
      if (wishLen < 1e-6 && Math.abs(this.vz) < 0.01) this.vz = 0;

      // Vertical physics (kinematic midpoint dy for refresh-rate-invariant jump peak height)
      var stepDy = null;
      if (this.flying) {
        var targetVy = 0;
        if (jumpDown) targetVy += FLY_VERT_SPEED;
        if (sneakDown) targetVy -= FLY_VERT_SPEED;
        this.vy += (targetVy - this.vy) * expBlend(12.0, dt);
        this.fallDistance = 0;
      } else if (this.onLadder) {
        if (jumpDown || moveF > 0) {
          this.vy = LADDER_UP_SPEED;
        } else if (sneakDown) {
          this.vy = 0;
        } else {
          this.vy = LADDER_DOWN_SPEED;
        }
        this.fallDistance = 0;
      } else if (this.inWater) {
        if (jumpDown) {
          if (!this.headInWater) {
            this.vy = Math.max(this.vy, 5.8);
          } else {
            this.vy += (3.6 - this.vy) * expBlend(10.0, dt);
          }
        } else if (sneakDown) {
          this.vy += (-3.2 - this.vy) * expBlend(8.0, dt);
        } else {
          this.vy -= GRAVITY * 0.22 * dt;
          if (this.vy < -2.6) this.vy = -2.6;
        }
        this.fallDistance = 0;
      } else if (this.inLava) {
        if (jumpDown) {
          this.vy += (2.2 - this.vy) * expBlend(6.0, dt);
        } else {
          this.vy -= GRAVITY * 0.18 * dt;
          if (this.vy < -1.8) this.vy = -1.8;
        }
        this.fallDistance = 0;
      } else {
        if (jumpDown && this.onGround) {
          this.vy = JUMP_VEL;
          this.onGround = false;
          this.addExhaustion(this.sprinting ? 0.2 : 0.05);
        }
        var vyStart = this.vy;
        this.vy -= GRAVITY * dt;
        if (this.vy < -55.0) this.vy = -55.0;
        stepDy = 0.5 * (vyStart + this.vy) * dt;
      }

      var prevX = this.x;
      var prevY = this.y;
      var prevZ = this.z;
      var prevOnGround = this.onGround;
      var preMoveVy = this.vy;

      this.moveAndCollide(world, this.vx * dt, stepDy !== null ? stepDy : (this.vy * dt), this.vz * dt);

      // Re-check water entry after movement (prevents fall damage when landing into water)
      var landedY = this.y;
      var dyActual = landedY - prevY;
      var nowInWater = !!(world.isWater && world.isWater(Math.floor(this.x), Math.floor(this.y + 0.1), Math.floor(this.z)));
      if (nowInWater) {
        this.inWater = true;
        this.fallDistance = 0;
      }

      // Trigger spring-damped landing impact dip on air -> ground touchdown
      if (!prevOnGround && this.onGround && !this.flying && !this.inWater && !this.inLava && !this.onLadder) {
        var impactSpeed = Math.max(0, -preMoveVy);
        if (impactSpeed > 1.8) {
          var normImpact = Math.min(1.0, (impactSpeed - 1.8) / 14.0);
          var dipImpulse = -(1.4 + normImpact * 4.2);
          if (dipImpulse < this.landDipVel) this.landDipVel = dipImpulse;
          this.lastLandImpact = impactSpeed;
        }
      }

      // Fall distance tracking & landing damage / soft thud
      if (!this.flying && !this.onLadder && !this.inWater && !this.inLava) {
        if (dyActual < 0) {
          this.fallDistance += -dyActual;
        } else if (dyActual > 0) {
          this.fallDistance = 0;
        }
        if (this.onGround) {
          var landFx = (MC.BlockPhysics && typeof MC.BlockPhysics.computeLandingEffects === 'function')
            ? MC.BlockPhysics.computeLandingEffects(world, this, this.fallDistance, preMoveVy)
            : null;
          if (landFx) {
            if (landFx.damage > 0) {
              this.damage(landFx.damage, 'fall', audio);
            } else if (this.fallDistance >= 1.0 && !landFx.bounceVy) {
              var landIdFx = world.getBlock(Math.floor(this.x), Math.floor(this.y - 0.1), Math.floor(this.z));
              var landInfoFx = getBlockInfo(landIdFx);
              playSound(audio, ['playStep', 'playFootstep'], 'step', landInfoFx ? landInfoFx.material : null);
            }
            if (landFx.bounceVy > 0) {
              this.vy = landFx.bounceVy;
              this.onGround = false;
            }
          } else {
            if (this.fallDistance > 3.0) {
              var fallDmg = Math.floor(this.fallDistance - 3.0);
              if (fallDmg > 0) {
                this.damage(fallDmg, 'fall', audio);
              }
            } else if (this.fallDistance >= 1.0) {
              var landId = world.getBlock(Math.floor(this.x), Math.floor(this.y - 0.1), Math.floor(this.z));
              var landInfo = getBlockInfo(landId);
              playSound(audio, ['playStep', 'playFootstep'], 'step', landInfo ? landInfo.material : null);
            }
          }
          this.fallDistance = 0;
        }
      } else {
        this.fallDistance = 0;
      }

      // Advance damped spring for grounded landing weight (camera + held hand impact dip)
      if (this.landDip !== 0 || this.landDipVel !== 0) {
        var springSteps = dt > 0.02 ? Math.ceil(dt / 0.016) : 1;
        var springDt = dt / springSteps;
        for (var spI = 0; spI < springSteps; spI++) {
          var springAcc = -400.0 * this.landDip - 34.0 * this.landDipVel;
          this.landDipVel += springAcc * springDt;
          this.landDip += this.landDipVel * springDt;
        }
        if (this.landDip < -0.14) {
          this.landDip = -0.14;
          if (this.landDipVel < 0) this.landDipVel = 0;
        } else if (this.landDip > 0.03) {
          this.landDip = 0.03;
          if (this.landDipVel > 0) this.landDipVel = 0;
        }
        if (Math.abs(this.landDip) < 1e-4 && Math.abs(this.landDipVel) < 1e-3) {
          this.landDip = 0;
          this.landDipVel = 0;
        }
      }

      // Horizontal distance moved -> continuous walkDist, limbSwing, stride-synced footsteps & view bobbing
      var moveDx = this.x - prevX;
      var moveDz = this.z - prevZ;
      var horizDist = Math.sqrt(moveDx * moveDx + moveDz * moveDz);
      var horizSpeed = dt > 0 ? (horizDist / dt) : 0;

      if (this.onGround && !this.flying && horizDist > 1e-4) {
        if (this.sprinting) {
          this.addExhaustion(horizDist * 0.1);
        } else {
          this.addExhaustion(horizDist * 0.01);
        }
        var prevWalkDist = this.walkDist;
        var prevStepIdx = Math.floor(prevWalkDist / STEP_STRIDE);
        this.walkDist += horizDist;
        this.limbSwing = this.walkDist * LIMB_SWING_PER_BLOCK;
        this.stepDist = this.walkDist % STEP_STRIDE;
        var nextStepIdx = Math.floor(this.walkDist / STEP_STRIDE);
        if (nextStepIdx > prevStepIdx) {
          this.stepCount += (nextStepIdx - prevStepIdx);
          var belowId = world.getBlock(Math.floor(this.x), Math.floor(this.y - 0.1), Math.floor(this.z));
          var belowInfo = getBlockInfo(belowId);
          playSound(audio, ['playStep', 'playFootstep'], 'step', belowInfo ? belowInfo.material : null);
        }
      } else if (this.inWater && !this.flying && horizDist > 1e-4) {
        this.walkDist += horizDist * 0.65;
        this.limbSwing = this.walkDist * LIMB_SWING_PER_BLOCK;
      }

      // Smoothly damped limbSwingAmount (0 at rest -> 0.76 walk -> 1.0 sprint; tighter when sneaking)
      var targetLimbAmt = 0;
      if (this.onGround && !this.flying && horizSpeed > 0.08) {
        if (this.sneaking) {
          targetLimbAmt = Math.min(0.42, (horizSpeed / SNEAK_SPEED) * 0.36);
        } else if (this.sprinting) {
          targetLimbAmt = Math.min(1.0, 0.78 + Math.max(0, (horizSpeed - WALK_SPEED) / Math.max(0.1, SPRINT_SPEED - WALK_SPEED)) * 0.22);
        } else {
          targetLimbAmt = Math.min(0.82, (horizSpeed / WALK_SPEED) * 0.76);
        }
      } else if (this.inWater && !this.flying && horizSpeed > 0.12) {
        targetLimbAmt = Math.min(0.65, (horizSpeed / SWIM_SPEED) * 0.55);
      }
      var limbDampRate = (targetLimbAmt > this.limbSwingAmount) ? 14.0 : (this.onGround ? 11.0 : 8.5);
      this.limbSwingAmount += (targetLimbAmt - this.limbSwingAmount) * expBlend(limbDampRate, dt);
      if (targetLimbAmt === 0 && this.limbSwingAmount < 1e-4) this.limbSwingAmount = 0;

      // Smooth airborne leg pose blend (prevents mid-air freeze or frantic spinning)
      var targetAir = (!this.onGround && !this.flying && !this.inWater && !this.inLava && !this.onLadder) ? 1.0 : 0.0;
      this.airBlend += (targetAir - this.airBlend) * expBlend(10.0, dt);
      if (targetAir === 0 && this.airBlend < 1e-4) this.airBlend = 0;

      // Natural Minecraft body yaw following movement direction with smooth head-turn separation
      if (horizDist > 0.002 && !this.flying) {
        var moveYaw = Math.atan2(moveDx, -moveDz);
        var relMove = wrapAngle(moveYaw - this.yaw);
        var targetBodyYaw = Math.abs(relMove) > Math.PI * 0.65 ? wrapAngle(moveYaw + Math.PI) : moveYaw;
        this.bodyYaw = wrapAngle(this.bodyYaw + wrapAngle(targetBodyYaw - this.bodyYaw) * expBlend(10.0, dt));
      } else if (this.swinging || this.bowDrawing || this.isBlocking || this.isEating || this.flying) {
        this.bodyYaw = wrapAngle(this.bodyYaw + wrapAngle(this.yaw - this.bodyYaw) * expBlend(10.0, dt));
      } else {
        var headDiff = wrapAngle(this.yaw - this.bodyYaw);
        if (Math.abs(headDiff) > 0.72) {
          var excess = headDiff - (headDiff > 0 ? 0.72 : -0.72);
          this.bodyYaw = wrapAngle(this.bodyYaw + excess * expBlend(12.0, dt));
        }
      }
      var clampedHeadDiff = wrapAngle(this.yaw - this.bodyYaw);
      if (clampedHeadDiff > 1.05) this.bodyYaw = wrapAngle(this.yaw - 1.05);
      else if (clampedHeadDiff < -1.05) this.bodyYaw = wrapAngle(this.yaw + 1.05);

      // Unified first-person view bobbing + held-hand figure-8 cadence synced 1:1 to walkDist & footsteps
      this.bobPhase = this.walkDist * (Math.PI / STEP_STRIDE);
      this.walkPhase = this.bobPhase;
      var bobEnabled = this.viewBobbing !== false;
      var targetBobAmp = 0;
      if (bobEnabled && this.onGround && !this.flying && horizSpeed > 0.08) {
        if (this.sneaking) {
          targetBobAmp = Math.min(0.45, (horizSpeed / SNEAK_SPEED) * 0.42);
        } else if (this.sprinting) {
          targetBobAmp = Math.min(1.15, 0.85 + Math.max(0, (horizSpeed - WALK_SPEED) / Math.max(0.1, SPRINT_SPEED - WALK_SPEED)) * 0.30);
        } else {
          targetBobAmp = Math.min(0.85, (horizSpeed / WALK_SPEED) * 0.80);
        }
      }
      this.walkAmp += (targetBobAmp - this.walkAmp) * expBlend(11.0, dt);
      if (targetBobAmp === 0 && this.walkAmp < 1e-4) this.walkAmp = 0;

      var bobSin = Math.sin(this.bobPhase);
      var bobCosAbs = Math.abs(Math.cos(this.bobPhase));
      if (bobEnabled && this.walkAmp > 0) {
        this.bobX = bobSin * 0.055 * this.walkAmp;
        this.bobY = -bobCosAbs * 0.052 * this.walkAmp;
        this.bobRoll = bobSin * 0.0072 * this.walkAmp;
        this.handBobX = bobSin * 0.95 * this.walkAmp;
        this.handBobY = -bobCosAbs * 0.85 * this.walkAmp + this.landDip * 4.5;
      } else {
        this.bobX = 0;
        this.bobY = 0;
        this.bobRoll = 0;
        this.handBobX = 0;
        this.handBobY = this.landDip * 4.5;
      }

      // Smooth sprint FOV boost (+9 deg, eased cleanly in & out)
      var targetSprintFov = this.sprinting ? SPRINT_FOV_BOOST : 0.0;
      this.sprintFovOffset += (targetSprintFov - this.sprintFovOffset) * expBlend(10.0, dt);
      if (targetSprintFov === 0 && this.sprintFovOffset < 1e-3) this.sprintFovOffset = 0;
    } else {
      this.sneaking = false;
      this.sprinting = false;
      this.currentEyeHeight += (CROUCH_EYE_HEIGHT - this.currentEyeHeight) * (1 - Math.exp(-16 * dt));
      this.eyeHeight = this.currentEyeHeight;
      this.bodyYaw = this.yaw;
      this.limbSwingAmount += (0 - this.limbSwingAmount) * expBlend(10.0, dt);
      if (this.limbSwingAmount < 1e-4) this.limbSwingAmount = 0;
      this.airBlend += (0 - this.airBlend) * expBlend(10.0, dt);
      if (this.airBlend < 1e-4) this.airBlend = 0;
      this.walkAmp += (0 - this.walkAmp) * expBlend(10.0, dt);
      if (this.walkAmp < 1e-4) this.walkAmp = 0;
      this.bobX = 0;
      this.bobY = 0;
      this.bobRoll = 0;
      this.handBobX = 0;
      this.handBobY = 0;
      this.landDip = 0;
      this.landDipVel = 0;
      this.sprintFovOffset += (0 - this.sprintFovOffset) * expBlend(10.0, dt);
      if (this.sprintFovOffset < 1e-3) this.sprintFovOffset = 0;
    }

    // Redstone button release & pressure plate stepping
    this._updateRedstoneTimers(dt, world, audio);

    // Smooth Darkness strength lerp & Emote timer progression
    this._updateDarknessAndEmote(dt, (moveF !== 0 || moveR !== 0 || jumpDown));

    // Survival status ticks (drowning, lava, fire, regen, starvation, damage tilt)
    this._updateSurvivalStats(dt, audio);

    // Periodic inventory/equipment advancement checks (crafting bench, pickaxe, furnace, iron, diamond, armor, elytra)
    this._scanInventoryAdvancements(dt);

    // Nether & End portal travel
    this._updatePortal(dt, world, audio, callbacks);

    // Voxel raycast for target block
    this.targetHit = this.raycastBlock(world, this.getReach());
    this.targetBlock = this.targetHit ? [this.targetHit.x, this.targetHit.y, this.targetHit.z] : null;

    // Left-click: combat & progressive mining
    this._updateMiningAndCombat(dt, attackDown, attackJustPressed, world, entities, audio);

    // Right-click: Bow draw/release, Shield block, 1.2s Hold-to-Drink / Hold-to-Eat, OR interact / place
    if (this.placeCooldown > 0) this.placeCooldown = Math.max(0, this.placeCooldown - dt);
    var interactResult = null;
    var I = getItems();
    var heldSel = this.inventory ? this.inventory.getSelected() : null;
    var holdingBow = !!(heldSel && heldSel.id === I.BOW);
    var canDrink = this._canDrinkHeld();
    var canEat = this._canEatHeld();
    var shieldCtx = this._getShieldBlockContext(this.targetHit);
    var holdingShield = shieldCtx.canBlock;
    var bowUseDown = useDown || this._bowHeldManual;
    var shieldUseDown = useDown || this._shieldHeldManual;
    var eatUseDown = useDown || this._eatHeldManual;
    var targetingInteractive = !!(this.targetHit && !this.sneaking && isInteractiveBlock(this.targetHit.blockId));

    // Shield blocking state (synchronized with MC.CombatPolish 5s axe disable)
    if (this.combatPolish && typeof this.combatPolish.setShieldInput === 'function') {
      var wantBlock = !!(holdingShield && !this.dead && shieldUseDown && !targetingInteractive);
      this.isBlocking = this.combatPolish.setShieldInput(wantBlock, shieldCtx.hasShield);
      this.blockingHand = this.isBlocking ? shieldCtx.hand : null;
      if (!shieldUseDown) this._shieldHeldManual = false;
    } else if (holdingShield && !this.dead && shieldUseDown && !targetingInteractive) {
      this.isBlocking = true;
      this.blockingHand = shieldCtx.hand;
    } else {
      this.isBlocking = false;
      this.blockingHand = null;
      if (!shieldUseDown) this._shieldHeldManual = false;
    }

    if (this.combatPolish && typeof this.combatPolish.update === 'function') {
      this.combatPolish.setActiveWeapon(heldSel, false);
      if (holdingBow && !this.dead && bowUseDown && this._canDrawBow() && (this.bowDrawing || !targetingInteractive)) {
        this.combatPolish.setBowInput(true, true);
      } else {
        this.combatPolish.setBowInput(false, false);
        if (!holdingBow) {
          this.combatPolish.bowDrawing = false;
          this.combatPolish.bowDrawTime = 0;
          this.combatPolish.bowDrawProgress = 0;
        }
      }
      var wantsConsume = !!((canEat || canDrink) && !this.dead && eatUseDown && !targetingInteractive);
      if (wantsConsume && !this.combatPolish.isConsuming && typeof this.combatPolish.startConsume === 'function') {
        this.combatPolish.startConsume(heldSel, { isDrink: canDrink });
      } else if (!wantsConsume && this.combatPolish.isConsuming && typeof this.combatPolish.cancelConsume === 'function') {
        this.combatPolish.cancelConsume();
      }
      this.combatPolish.update(dt, {
        audio: audio,
        atmosphere: MC.Atmosphere,
        player: this,
        consumeHeld: wantsConsume,
        muteConsumeAudio: true
      });
    }

    if (holdingBow && !this.dead) {
      if (this.isEating) {
        this.eatingTimer = 0;
        this.isEating = false;
        this.isDrinking = false;
        this.eatingItemId = 0;
        this._eatCrunchTimer = 0;
      }
      var canDraw = this._canDrawBow();
      if (bowUseDown && canDraw && (this.bowDrawing || !targetingInteractive)) {
        this.bowDrawing = true;
        this.bowCharge = Math.min(1, this.bowCharge + dt / 1.0);
      } else if (!bowUseDown && this.bowDrawing) {
        interactResult = this._releaseBow(entities, audio);
      } else if (this.bowDrawing && !canDraw) {
        this.bowDrawing = false;
        this.bowCharge = 0;
        this._bowHeldManual = false;
      } else if (targetingInteractive && (useJustPressed || (useDown && this.placeCooldown <= 0)) && this.placeCooldown <= 0) {
        interactResult = this.interact(world, entities, audio, callbacks);
      }
    } else if (holdingShield && !this.dead) {
      if (this.bowDrawing) {
        this.bowDrawing = false;
        this.bowCharge = 0;
        this._bowHeldManual = false;
      }
      if (this.isEating) {
        this.eatingTimer = 0;
        this.isEating = false;
        this.isDrinking = false;
        this.eatingItemId = 0;
        this._eatCrunchTimer = 0;
      }
      if (targetingInteractive && (useJustPressed || (useDown && this.placeCooldown <= 0)) && this.placeCooldown <= 0) {
        interactResult = this.interact(world, entities, audio, callbacks);
      }
    } else if (canDrink && !this.dead && eatUseDown && !targetingInteractive) {
      if (this.bowDrawing) {
        this.bowDrawing = false;
        this.bowCharge = 0;
        this._bowHeldManual = false;
      }
      if (!interactResult && this.placeCooldown <= 0) {
        this.isEating = true;
        this.isDrinking = true;
        this.eatingItemId = heldSel.id;
        this.eatingTimer += dt;
        this._eatCrunchTimer += dt;
        if (this._eatCrunchTimer >= 0.3) {
          this._eatCrunchTimer -= 0.3;
          playSound(audio, ['playDrink', 'playEat'], 'drink');
        }
        if (this.eatingTimer >= 1.6) {
          interactResult = this._finishDrinking(heldSel, getItemInfo(heldSel.id), entities, audio);
        }
      }
    } else if (canEat && !this.dead && eatUseDown && !targetingInteractive) {
      if (this.bowDrawing) {
        this.bowDrawing = false;
        this.bowCharge = 0;
        this._bowHeldManual = false;
      }
      // On initial press, allow feeding animals / interacting with Villager before starting eat timer
      if (useJustPressed && !this.isEating && entities) {
        var entCheck = this._tryInteractEntity(world, entities, audio, callbacks, this.targetHit ? this.targetHit.dist : MOB_REACH);
        if (entCheck) {
          interactResult = entCheck;
        }
      }
      if (!interactResult && this.placeCooldown <= 0) {
        this.isEating = true;
        this.isDrinking = false;
        this.eatingItemId = heldSel.id;
        this.eatingTimer += dt;
        this._eatCrunchTimer += dt;
        if (this._eatCrunchTimer >= 0.25) {
          this._eatCrunchTimer -= 0.25;
          playSound(audio, ['playEatCrunch', 'playEat'], 'eat_crunch');
          var eyePos = this.getEyePosition();
          var fwdVec = this.getForward();
          spawnEffectParticles(
            entities,
            eyePos[0] + fwdVec[0] * 0.55,
            eyePos[1] - 0.18,
            eyePos[2] + fwdVec[2] * 0.55,
            'crumb',
            4,
            heldSel.id
          );
        }
        if (this.eatingTimer >= 1.6) {
          var eatInfo = getItemInfo(heldSel.id);
          if (eatInfo) {
            interactResult = this._finishEating(heldSel, eatInfo, entities, audio);
          } else {
            this.eatingTimer = 0;
            this.isEating = false;
          }
        }
      }
    } else {
      if (this.bowDrawing) {
        this.bowDrawing = false;
        this.bowCharge = 0;
        this._bowHeldManual = false;
      }
      if (this.isEating) {
        this.eatingTimer = 0;
        this.isEating = false;
        this.isDrinking = false;
        this.eatingItemId = 0;
        this._eatHeldManual = false;
        this._eatCrunchTimer = 0;
      }
      if ((useJustPressed || (useDown && this.placeCooldown <= 0)) && !this.dead) {
        if (this.placeCooldown <= 0) {
          interactResult = this.interact(world, entities, audio, callbacks);
        }
      }
    }

    return interactResult;
  };

  // =========================================================================
  // Serialization
  // =========================================================================
  Player.prototype.serialize = function() {
    var serEffects = {};
    if (this.effects && typeof this.effects === 'object') {
      var eKeys = Object.keys(this.effects);
      for (var ei = 0; ei < eKeys.length; ei++) {
        var ek = eKeys[ei];
        var ev = this.effects[ek];
        if (ev && ev.duration > 0) {
          serEffects[ek] = {
            id: ev.id || ek,
            name: ev.name || ek,
            duration: ev.duration,
            maxDuration: ev.maxDuration || ev.duration,
            amplifier: ev.amplifier || 1,
            color: ev.color || '#aaaaaa'
          };
        }
      }
    }
    return {
      x: this.x,
      y: this.y,
      z: this.z,
      yaw: this.yaw,
      pitch: this.pitch,
      health: this.health,
      absorptionHp: this.absorptionHp,
      regenTimer: this.regenTimer,
      effects: serEffects,
      hunger: this.hunger,
      saturation: this.saturation,
      air: this.air,
      dead: this.dead,
      gameMode: this.gameMode,
      flying: this.flying,
      cameraMode: this.cameraMode,
      playerSkin: this.playerSkin,
      xpLevel: this.xpLevel,
      xpProgress: this.xpProgress,
      xpTotal: this.xpTotal,
      spawnPos: {
        x: this.spawnPos.x,
        y: this.spawnPos.y,
        z: this.spawnPos.z
      },
      spawnPoint: this.spawnPoint ? {
        x: this.spawnPoint.x,
        y: this.spawnPoint.y,
        z: this.spawnPoint.z,
        dimension: this.spawnPoint.dimension || 'overworld'
      } : null,
      inventory: this.inventory ? this.inventory.serialize() : null
    };
  };

  Player.prototype.deserialize = function(data) {
    if (!data || typeof data !== 'object') return this;
    if (typeof data.x === 'number' && isFinite(data.x)) this.x = data.x;
    if (typeof data.y === 'number' && isFinite(data.y)) this.y = data.y;
    if (typeof data.z === 'number' && isFinite(data.z)) this.z = data.z;
    if (typeof data.yaw === 'number' && isFinite(data.yaw)) {
      this.yaw = data.yaw;
      this.bodyYaw = data.yaw;
    }
    if (typeof data.pitch === 'number' && isFinite(data.pitch)) this.pitch = data.pitch;
    if (typeof data.health === 'number' && isFinite(data.health)) {
      this.health = Math.max(0, Math.min(this.maxHealth, data.health));
    }
    if (typeof data.absorptionHp === 'number' && isFinite(data.absorptionHp)) {
      this.absorptionHp = Math.max(0, data.absorptionHp);
    } else if (typeof data.absorption === 'number' && isFinite(data.absorption)) {
      this.absorptionHp = Math.max(0, data.absorption);
    } else {
      this.absorptionHp = 0;
    }
    if (typeof data.regenTimer === 'number' && isFinite(data.regenTimer)) {
      this.regenTimer = Math.max(0, data.regenTimer);
    } else {
      this.regenTimer = 0;
    }
    this.effects = {};
    this._effectTickTimers = { regeneration: 0, wither: 0 };
    if (data.effects && typeof data.effects === 'object') {
      var deKeys = Object.keys(data.effects);
      for (var dei = 0; dei < deKeys.length; dei++) {
        var dek = deKeys[dei];
        var dev = data.effects[dek];
        if (dev && typeof dev.duration === 'number' && dev.duration > 0) {
          var defE = STATUS_EFFECT_DEFS[dek] || { id: dek, name: dev.name || dek, color: dev.color || '#aaaaaa' };
          this.effects[dek] = {
            id: defE.id,
            name: defE.name,
            duration: dev.duration,
            maxDuration: dev.maxDuration || dev.duration,
            amplifier: Math.max(1, Math.floor(dev.amplifier || 1)),
            color: defE.color
          };
        }
      }
    }
    if (typeof data.hunger === 'number' && isFinite(data.hunger)) {
      this.hunger = Math.max(0, Math.min(this.maxHunger, data.hunger));
    }
    if (typeof data.saturation === 'number' && isFinite(data.saturation)) {
      this.saturation = Math.max(0, Math.min(this.maxHunger, data.saturation));
    }
    if (typeof data.air === 'number' && isFinite(data.air)) {
      this.air = Math.max(0, Math.min(this.maxAir, data.air));
    }
    this.dead = !!data.dead || this.health <= 0;
    this.gameMode = data.gameMode === 'creative' ? 'creative' : 'survival';
    this.flying = this.gameMode === 'creative' && !!data.flying;
    if (typeof data.cameraMode === 'number' && isFinite(data.cameraMode)) {
      this.cameraMode = Math.abs(Math.floor(data.cameraMode)) % 3;
    }
    if (typeof data.playerSkin === 'string' && data.playerSkin) {
      this.playerSkin = data.playerSkin;
    }
    this.xpLevel = (typeof data.xpLevel === 'number' && isFinite(data.xpLevel))
      ? Math.max(0, Math.floor(data.xpLevel))
      : 0;
    this.xpProgress = (typeof data.xpProgress === 'number' && isFinite(data.xpProgress))
      ? Math.max(0, Math.min(0.999999, data.xpProgress))
      : 0;
    this.xpTotal = (typeof data.xpTotal === 'number' && isFinite(data.xpTotal))
      ? Math.max(0, data.xpTotal)
      : 0;
    if (data.spawnPos && typeof data.spawnPos === 'object') {
      this.spawnPos = {
        x: typeof data.spawnPos.x === 'number' ? data.spawnPos.x : this.x,
        y: typeof data.spawnPos.y === 'number' ? data.spawnPos.y : this.y,
        z: typeof data.spawnPos.z === 'number' ? data.spawnPos.z : this.z
      };
    }
    if (data.spawnPoint && typeof data.spawnPoint === 'object') {
      this.spawnPoint = {
        x: typeof data.spawnPoint.x === 'number' ? data.spawnPoint.x : this.x,
        y: typeof data.spawnPoint.y === 'number' ? data.spawnPoint.y : this.y,
        z: typeof data.spawnPoint.z === 'number' ? data.spawnPoint.z : this.z,
        dimension: typeof data.spawnPoint.dimension === 'string' ? data.spawnPoint.dimension : 'overworld'
      };
    } else {
      this.spawnPoint = null;
    }
    if (data.inventory && this.inventory) {
      this.inventory.deserialize(data.inventory);
      this._lastSelectedSlot = this.inventory.selectedSlot || 0;
    }
    this.vx = 0;
    this.vy = 0;
    this.vz = 0;
    this.fallDistance = 0;
    this.miningBlock = null;
    this.miningProgress = 0;
    this.crackStage = -1;
    this.damageTilt = 0;
    this.sleepFade = 0;
    this.bowDrawing = false;
    this.bowCharge = 0;
    this._bowHeldManual = false;
    this.isBlocking = false;
    this._shieldHeldManual = false;
    this.eatingTimer = 0;
    this.isEating = false;
    this.isDrinking = false;
    this.eatingItemId = 0;
    this._eatHeldManual = false;
    this._eatCrunchTimer = 0;
    this.equipBob = 0;
    this.gliding = false;
    this._fireworkBoostTimer = 0;
    this.fishingBobber = null;
    this.ridingBoat = null;
    this.ridingMinecart = null;
    this._minecartDist = 0;
    this._minecartAdvEmitted = false;
    this._seenAdvItems = Object.create(null);
    this._advScanTimer = 0;
    this.fireTimer = 0;
    this.inEndPortal = false;
    this.portalTimer = 0;
    this.portalCooldown = 0;
    this.portalAlpha = 0;
    this.currentEyeHeight = EYE_HEIGHT;
    this.eyeHeight = EYE_HEIGHT;
    return this;
  };

  MC.Player = Player;
})(window.MC = window.MC || {});
