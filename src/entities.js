(function (MC) {
  'use strict';

  var TWO_PI = Math.PI * 2;
  var HALF_PI = Math.PI * 0.5;

  var MAX_PASSIVE_MOBS = 16;
  var MAX_HOSTILE_MOBS = 14;
  var MAX_AQUATIC_MOBS = 6;
  var MAX_PARTICLES = 360;
  var MAX_DROPS = 128;
  var MAX_ARROWS = 48;
  var MAX_PROJECTILES = 48;
  var MAX_WITHER_SKULLS = 48;
  var MAX_MINECARTS = 32;
  var MAX_XP_ORBS = 160;

  var GRAVITY = 26.0;
  var TERMINAL_VEL = -36.0;

  var PASSIVE_TYPES = ['pig', 'cow', 'sheep', 'chicken', 'wolf', 'horse', 'rabbit'];
  var HOSTILE_TYPES = ['zombie', 'creeper', 'skeleton', 'spider', 'enderman', 'slime', 'witch', 'baby_zombie', 'chicken_jockey'];
  var NETHER_TYPES = ['zombified_piglin', 'ghast', 'blaze', 'magma_cube', 'skeleton', 'wither_skeleton'];
  var ALL_MOB_TYPES = [
    'pig', 'cow', 'sheep', 'chicken', 'wolf', 'horse', 'rabbit', 'squid', 'villager', 'iron_golem',
    'zombie', 'baby_zombie', 'chicken_jockey', 'skeleton', 'spider', 'creeper', 'enderman', 'slime', 'witch',
    'ghast', 'zombified_piglin', 'blaze', 'magma_cube', 'ender_dragon',
    'wither_skeleton', 'wither', 'warden'
  ];

  var MOB_SPECS = {
    pig: {
      passive: true, hw: 0.42, h: 0.90, maxHp: 10, speed: 2.1, fleeSpeed: 4.1,
      attackDmg: 0, chaseDist: 0, burnsInDay: false, breedItem: 'CARROT', xp: [1, 3]
    },
    cow: {
      passive: true, hw: 0.45, h: 1.35, maxHp: 10, speed: 1.9, fleeSpeed: 3.7,
      attackDmg: 0, chaseDist: 0, burnsInDay: false, breedItem: 'WHEAT_ITEM', xp: [1, 3]
    },
    sheep: {
      passive: true, hw: 0.42, h: 1.25, maxHp: 8, speed: 2.0, fleeSpeed: 3.8,
      attackDmg: 0, chaseDist: 0, burnsInDay: false, breedItem: 'WHEAT_ITEM', xp: [1, 3]
    },
    chicken: {
      passive: true, hw: 0.25, h: 0.70, maxHp: 4, speed: 2.3, fleeSpeed: 4.2,
      attackDmg: 0, chaseDist: 0, burnsInDay: false, slowFall: true, breedItem: 'WHEAT_SEEDS', xp: [1, 3]
    },
    wolf: {
      passive: true, neutral: true, tameable: true, hw: 0.32, h: 0.85, maxHp: 8, speed: 3.0, fleeSpeed: 3.4,
      attackDmg: 4, chaseDist: 16, burnsInDay: false, xp: [1, 3]
    },
    horse: {
      passive: true, hw: 0.65, h: 1.60, maxHp: 22, speed: 3.8, fleeSpeed: 5.5,
      attackDmg: 0, chaseDist: 0, burnsInDay: false, xp: [1, 3]
    },
    rabbit: {
      passive: true, hopper: true, hw: 0.22, h: 0.50, maxHp: 3, speed: 3.2, fleeSpeed: 5.0,
      attackDmg: 0, chaseDist: 0, burnsInDay: false, breedItem: 'CARROT', xp: [1, 3]
    },
    squid: {
      passive: true, aquatic: true, hw: 0.42, h: 0.85, maxHp: 10, speed: 2.2, fleeSpeed: 3.6,
      attackDmg: 0, chaseDist: 0, burnsInDay: false, xp: [1, 3]
    },
    villager: {
      passive: true, trader: true, hw: 0.34, h: 1.90, maxHp: 20, speed: 2.1, fleeSpeed: 3.4,
      attackDmg: 0, chaseDist: 0, burnsInDay: false, xp: [0, 0]
    },
    iron_golem: {
      passive: true, neutral: true, guardian: true, hw: 0.68, h: 2.70, maxHp: 100, speed: 2.3, fleeSpeed: 2.3,
      attackDmg: 14, chaseDist: 16, burnsInDay: false, knockbackResist: 0.85, xp: [0, 0]
    },
    zombie: {
      passive: false, hw: 0.34, h: 1.85, maxHp: 20, speed: 2.65, fleeSpeed: 2.65,
      attackDmg: 3, chaseDist: 18, burnsInDay: true, xp: [5, 5]
    },
    baby_zombie: {
      passive: false, isBaby: true, hw: 0.22, h: 0.98, maxHp: 20, speed: 3.85, fleeSpeed: 3.85,
      attackDmg: 3, chaseDist: 20, burnsInDay: false, xp: [12, 12]
    },
    chicken_jockey: {
      passive: false, isBaby: true, isJockey: true, slowFall: true, hw: 0.30, h: 1.45, maxHp: 20, speed: 3.75, fleeSpeed: 3.75,
      attackDmg: 3, chaseDist: 22, burnsInDay: false, xp: [12, 12]
    },
    skeleton: {
      passive: false, hw: 0.32, h: 1.85, maxHp: 20, speed: 2.55, fleeSpeed: 2.55,
      attackDmg: 3, chaseDist: 20, burnsInDay: true, xp: [5, 5]
    },
    spider: {
      passive: false, climber: true, hw: 0.65, h: 0.85, maxHp: 16, speed: 3.35, fleeSpeed: 3.35,
      attackDmg: 2, chaseDist: 16, burnsInDay: false, xp: [5, 5]
    },
    creeper: {
      passive: false, hw: 0.34, h: 1.65, maxHp: 20, speed: 2.45, fleeSpeed: 2.45,
      attackDmg: 0, chaseDist: 16, burnsInDay: false, xp: [5, 5]
    },
    enderman: {
      passive: false, neutral: true, hw: 0.32, h: 2.90, maxHp: 40, speed: 4.1, fleeSpeed: 4.1,
      attackDmg: 7, chaseDist: 24, burnsInDay: false, xp: [5, 5]
    },
    slime: {
      passive: false, hopper: true, splitter: true, hw: 0.50, h: 1.00, maxHp: 4, speed: 2.4, fleeSpeed: 2.4,
      attackDmg: 2, chaseDist: 16, burnsInDay: false, xp: [2, 4]
    },
    witch: {
      passive: false, hw: 0.34, h: 1.95, maxHp: 26, speed: 2.35, fleeSpeed: 2.35,
      attackDmg: 4, chaseDist: 16, burnsInDay: false, xp: [5, 5]
    },
    ghast: {
      passive: false, flying: true, fireImmune: true, hw: 2.0, h: 4.0, maxHp: 10, speed: 3.2, fleeSpeed: 3.2,
      attackDmg: 6, chaseDist: 44, burnsInDay: false, xp: [5, 5]
    },
    zombified_piglin: {
      passive: false, neutral: true, fireImmune: true, hw: 0.34, h: 1.90, maxHp: 20, speed: 3.1, fleeSpeed: 3.1,
      attackDmg: 5, chaseDist: 20, burnsInDay: false, xp: [5, 5]
    },
    blaze: {
      passive: false, flying: true, fireImmune: true, hw: 0.34, h: 1.80, maxHp: 20, speed: 2.8, fleeSpeed: 2.8,
      attackDmg: 5, chaseDist: 24, burnsInDay: false, xp: [10, 10]
    },
    magma_cube: {
      passive: false, hopper: true, splitter: true, fireImmune: true, hw: 0.50, h: 1.00, maxHp: 4, speed: 2.5, fleeSpeed: 2.5,
      attackDmg: 4, chaseDist: 16, burnsInDay: false, xp: [2, 4]
    },
    ender_dragon: {
      passive: false, flying: true, fireImmune: true, isBoss: true, hw: 2.8, h: 3.2, maxHp: 200, speed: 12.0, fleeSpeed: 12.0,
      attackDmg: 10, chaseDist: 128, burnsInDay: false, knockbackResist: 1.0, xp: [120, 120]
    },
    wither_skeleton: {
      passive: false, fireImmune: true, hw: 0.36, h: 2.40, maxHp: 20, speed: 2.85, fleeSpeed: 2.85,
      attackDmg: 5, chaseDist: 20, burnsInDay: false, xp: [5, 5]
    },
    wither: {
      passive: false, flying: true, fireImmune: true, isBoss: true, hw: 0.85, h: 3.50, maxHp: 300, speed: 6.5, fleeSpeed: 6.5,
      attackDmg: 8, chaseDist: 64, burnsInDay: false, knockbackResist: 0.9, xp: [50, 50]
    },
    warden: {
      passive: false, isBoss: true, blind: true, hw: 0.62, h: 2.90, maxHp: 500, speed: 3.1, fleeSpeed: 4.5,
      attackDmg: 16, chaseDist: 28, burnsInDay: false, knockbackResist: 1.0, xp: [80, 120]
    }
  };

  function clamp(v, lo, hi) {
    return v < lo ? lo : v > hi ? hi : v;
  }

  function randRange(lo, hi) {
    return lo + Math.random() * (hi - lo);
  }

  function randInt(lo, hi) {
    return lo + Math.floor(Math.random() * (hi - lo + 1));
  }

  function wrapAngle(a) {
    while (a > Math.PI) a -= TWO_PI;
    while (a < -Math.PI) a += TWO_PI;
    return a;
  }

  function lerpAngle(a, b, t) {
    return a + wrapAngle(b - a) * clamp(t, 0, 1);
  }

  function getBlocks() {
    return MC.BLOCKS || {
      AIR: 0, GRASS: 1, DIRT: 2, STONE: 3, SAND: 6, BEDROCK: 11, WATER: 12, LAVA: 13,
      TORCH: 32, TNT: 35, WOOL: 42, NETHERRACK: 44, OBSIDIAN: 45, PORTAL: 46,
      GLOWSTONE: 47, FIRE: 54, END_STONE: 60, END_PORTAL_FRAME: 61, END_PORTAL: 62,
      DRAGON_EGG: 73,
      NETHER_BRICK: 76, NETHER_WART: 77, SOUL_SAND: 78, STONE_BRICKS: 79,
      WITHER_SKULL_BLOCK: 81, RAIL: 82, POWERED_RAIL: 83,
      ENDER_CHEST: 88, CAMPFIRE: 92, SOUL_FIRE: 99,
      RED_SAND: 198, CRIMSON_NYLIUM: 202, WARPED_NYLIUM: 207, BASALT: 211
    };
  }

  function getItems() {
    return MC.ITEMS || {
      STICK: 100, COAL: 101, IRON_INGOT: 102, GOLD_INGOT: 103, REDSTONE: 104,
      DIAMOND: 105, BRICK_ITEM: 106,
      IRON_PICKAXE: 112, DIAMOND_SWORD: 125,
      RAW_PORK: 130, COOKED_PORK: 131, RAW_BEEF: 132, COOKED_BEEF: 133,
      APPLE: 134, BOW: 136, ARROW: 137, FLINT_AND_STEEL: 138,
      BUCKET: 139, WATER_BUCKET: 140, LAVA_BUCKET: 141, LEATHER: 154,
      RAW_CHICKEN: 156, COOKED_CHICKEN: 157, FEATHER: 158,
      RAW_MUTTON: 159, COOKED_MUTTON: 160, RAW_RABBIT: 161, COOKED_RABBIT: 162,
      ROTTEN_FLESH: 163, BONE: 164, STRING: 165, GUNPOWDER: 166,
      ENDER_PEARL: 167, SLIMEBALL: 168, BLAZE_ROD: 169, BLAZE_POWDER: 170,
      EYE_OF_ENDER: 171, GHAST_TEAR: 172, MAGMA_CREAM: 173, INK_SAC: 174,
      LAPIS_LAZULI: 175, EMERALD: 176, WHEAT_SEEDS: 177, WHEAT_ITEM: 178,
      BREAD: 179, CARROT: 180, GOLDEN_APPLE: 181, GOLD_SWORD: 182,
      SHIELD: 187, OAK_BOAT: 188,
      NETHER_WART_ITEM: 300, WITHER_SKELETON_SKULL: 301, MELON_SLICE: 302,
      GLISTERING_MELON: 303, SUGAR: 304, GOLDEN_CARROT: 305, SPIDER_EYE: 306,
      FERMENTED_SPIDER_EYE: 307, GLASS_BOTTLE: 308, WATER_BOTTLE: 309,
      MILK_BUCKET: 319, NETHER_STAR: 320, MINECART: 321, ELYTRA: 322,
      FIREWORK_ROCKET: 323, PAPER: 324, BOOK: 325, ENCHANTED_BOOK: 326,
      FISHING_ROD: 327, RAW_COD: 328, COOKED_COD: 329, RAW_SALMON: 330,
      COOKED_SALMON: 331, SADDLE: 332, NAME_TAG: 333,
      DISC_CAT: 342, DISC_BLOCKS: 343, DISC_CHIRP: 344,
      DISC_MALL: 345, DISC_PIGSTEP: 346, DISC_MELLOHI: 347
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

  function getMobDetectScale(player) {
    if (!player) return 1.0;
    if (typeof player.hasEffect === 'function') {
      return player.hasEffect('invisibility') ? 0.3 : 1.0;
    }
    if (player.effects && player.effects.invisibility && player.effects.invisibility.duration > 0) {
      return 0.3;
    }
    return 1.0;
  }

  function getTex() {
    return MC.TEX || {
      TNT_SIDE: 45
    };
  }

  function isAudioLike(obj) {
    return !!(obj && typeof obj === 'object' && (
      typeof obj.playHit === 'function' ||
      typeof obj.playMobHurt === 'function' ||
      typeof obj.playMobSound === 'function' ||
      typeof obj.playAt === 'function' ||
      typeof obj.playExplosion === 'function' ||
      typeof obj.playFuse === 'function' ||
      typeof obj.playPickup === 'function' ||
      typeof obj.playPop === 'function' ||
      typeof obj.playXpOrb === 'function' ||
      typeof obj.playBowRelease === 'function' ||
      typeof obj.playBowShoot === 'function' ||
      typeof obj.playHurt === 'function' ||
      typeof obj.playWitherDeath === 'function' ||
      typeof obj.playWitherShoot === 'function' ||
      typeof obj.playMinecartRoll === 'function' ||
      typeof obj.playEyeThrow === 'function' ||
      typeof obj.playFishingCast === 'function' ||
      typeof obj.playFishingSplash === 'function' ||
      typeof obj.playFishingReel === 'function'
    ));
  }

  function getAudio(explicitAudio, managerAudio) {
    if (isAudioLike(explicitAudio)) return explicitAudio;
    if (isAudioLike(managerAudio)) return managerAudio;
    return MC.Audio || null;
  }

  function callAudio(audio, fnName, arg) {
    if (audio && typeof audio[fnName] === 'function') {
      try {
        audio[fnName](arg);
      } catch (_) {}
    }
  }

  function callAudioDirect(audio, fnName) {
    if (audio && typeof audio[fnName] === 'function') {
      try {
        var args = [];
        for (var i = 2; i < arguments.length; i++) args.push(arguments[i]);
        audio[fnName].apply(audio, args);
      } catch (_) {}
    }
  }

  function callAudioAt(audio, fnName, x, y, z, opts) {
    if (!audio) return;
    if (typeof audio.playAt === 'function') {
      try {
        audio.playAt(fnName, x, y, z, opts);
        return;
      } catch (_) {}
    }
    callAudio(audio, fnName);
  }

  function playMobSfx(audio, mobType, event, x, y, z) {
    if (!audio) return;
    if (typeof audio.playMobSound === 'function') {
      try {
        audio.playMobSound(mobType, event, x, y, z);
        return;
      } catch (_) {}
    }
    if (event === 'hurt') {
      if (typeof audio.playMobHurt === 'function') callAudio(audio, 'playMobHurt');
      else callAudio(audio, 'playHit');
    } else if (event === 'death') {
      if (typeof audio.playMobHurt === 'function') callAudio(audio, 'playMobHurt');
    }
  }

  var VILLAGER_PROFESSIONS = ['farmer', 'librarian', 'blacksmith', 'cleric', 'fletcher'];

  function getVillagerTrades(villagerOrProf, seedOverride) {
    var I = getItems();
    var B = getBlocks();
    var emerald = I.EMERALD || 176;
    var prof = 'farmer';
    var seed = 1;
    if (typeof villagerOrProf === 'string') {
      prof = villagerOrProf.toLowerCase();
      seed = (typeof seedOverride === 'number' && isFinite(seedOverride)) ? Math.abs(seedOverride | 0) : 1;
    } else if (villagerOrProf && typeof villagerOrProf === 'object') {
      prof = String(villagerOrProf.profession || 'farmer').toLowerCase();
      seed = Math.abs((villagerOrProf.tradeSeed || villagerOrProf.id || 1) | 0);
    }
    if (VILLAGER_PROFESSIONS.indexOf(prof) === -1) {
      prof = VILLAGER_PROFESSIONS[seed % VILLAGER_PROFESSIONS.length];
    }

    if (prof === 'farmer') {
      return [
        { give: { id: I.WHEAT_ITEM || 178, count: 16 }, receive: { id: emerald, count: 1 }, maxUses: 16, uses: 0 },
        { give: { id: I.CARROT || 180, count: 14 }, receive: { id: emerald, count: 1 }, maxUses: 16, uses: 0 },
        { give: { id: emerald, count: 1 }, receive: { id: I.BREAD || 135, count: 6 }, maxUses: 16, uses: 0 },
        { give: { id: emerald, count: 2 }, receive: { id: I.GLOW_BERRIES || 348, count: 4 }, maxUses: 12, uses: 0 },
        { give: { id: emerald, count: 3 }, receive: { id: I.GOLDEN_CARROT || 305, count: 3 }, maxUses: 12, uses: 0 },
        { give: { id: emerald, count: 5 }, receive: { id: I.GOLDEN_APPLE || 181, count: 1 }, maxUses: 6, uses: 0 }
      ];
    }
    if (prof === 'librarian') {
      var bookA = (seed % 2 === 0) ? { sharpness: 3 } : { efficiency: 3 };
      var bookB = (seed % 3 === 0) ? { protection: 3 } : ((seed % 3 === 1) ? { fortune: 2 } : { unbreaking: 3 });
      var libDisc = (seed % 2 === 0) ? (I.DISC_CAT || 342) : (I.DISC_MALL || 345);
      return [
        { give: { id: I.PAPER || 324, count: 18 }, receive: { id: emerald, count: 1 }, maxUses: 16, uses: 0 },
        { give: { id: I.BOOK || 325, count: 3 }, receive: { id: emerald, count: 1 }, maxUses: 12, uses: 0 },
        { give: { id: emerald, count: 8 }, receive: { id: I.ENCHANTED_BOOK || 326, count: 1, enchants: bookA }, maxUses: 6, uses: 0 },
        { give: { id: emerald, count: 10 }, receive: { id: I.ENCHANTED_BOOK || 326, count: 1, enchants: bookB }, maxUses: 6, uses: 0 },
        { give: { id: emerald, count: 4 }, receive: { id: B.BOOKSHELF || 57, count: 2 }, maxUses: 12, uses: 0 },
        { give: { id: emerald, count: 7 }, receive: { id: libDisc, count: 1 }, maxUses: 3, uses: 0 }
      ];
    }
    if (prof === 'blacksmith') {
      return [
        { give: { id: I.COAL || 101, count: 15 }, receive: { id: emerald, count: 1 }, maxUses: 16, uses: 0 },
        { give: { id: I.IRON_INGOT || 102, count: 5 }, receive: { id: emerald, count: 1 }, maxUses: 12, uses: 0 },
        { give: { id: emerald, count: 4 }, receive: { id: I.IRON_PICKAXE || 112, count: 1, enchants: { efficiency: 2 } }, maxUses: 6, uses: 0 },
        { give: { id: emerald, count: 10 }, receive: { id: I.DIAMOND_SWORD || 125, count: 1, enchants: { sharpness: 2 } }, maxUses: 4, uses: 0 },
        { give: { id: emerald, count: 12 }, receive: { id: I.DIAMOND_PICKAXE || 113, count: 1, enchants: { efficiency: 2, unbreaking: 1 } }, maxUses: 3, uses: 0 },
        { give: { id: emerald, count: 11 }, receive: { id: I.DIAMOND_CHESTPLATE || 151, count: 1, enchants: { protection: 2 } }, maxUses: 3, uses: 0 }
      ];
    }
    if (prof === 'cleric') {
      return [
        { give: { id: I.ROTTEN_FLESH || 163, count: 24 }, receive: { id: emerald, count: 1 }, maxUses: 16, uses: 0 },
        { give: { id: I.GOLD_INGOT || 103, count: 4 }, receive: { id: emerald, count: 1 }, maxUses: 12, uses: 0 },
        { give: { id: emerald, count: 2 }, receive: { id: I.REDSTONE || 105, count: 6 }, maxUses: 12, uses: 0 },
        { give: { id: emerald, count: 3 }, receive: { id: I.AMETHYST_SHARD || 349, count: 4 }, maxUses: 10, uses: 0 },
        { give: { id: emerald, count: 4 }, receive: { id: I.ENDER_PEARL || 167, count: 2 }, maxUses: 8, uses: 0 },
        { give: { id: emerald, count: 6 }, receive: { id: I.EYE_OF_ENDER || 171, count: 1 }, maxUses: 6, uses: 0 }
      ];
    }
    // fletcher
    var fDisc = (seed % 2 === 0) ? (I.DISC_BLOCKS || 343) : (I.DISC_MELLOHI || 347);
    return [
      { give: { id: I.STICK || 100, count: 28 }, receive: { id: emerald, count: 1 }, maxUses: 16, uses: 0 },
      { give: { id: I.STRING || 165, count: 14 }, receive: { id: emerald, count: 1 }, maxUses: 12, uses: 0 },
      { give: { id: emerald, count: 1 }, receive: { id: I.ARROW || 137, count: 16 }, maxUses: 16, uses: 0 },
      { give: { id: emerald, count: 3 }, receive: { id: I.NETHER_QUARTZ || 351, count: 6 }, maxUses: 12, uses: 0 },
      { give: { id: emerald, count: 6 }, receive: { id: I.BOW || 136, count: 1, enchants: { power: 2 } }, maxUses: 4, uses: 0 },
      { give: { id: emerald, count: 7 }, receive: { id: fDisc, count: 1 }, maxUses: 3, uses: 0 }
    ];
  }

  function createVillagerTrades(profession, seed) {
    return getVillagerTrades(profession || 'farmer', seed || 1);
  }

  var MEAT_ITEM_KEYS = [
    'RAW_PORK', 'COOKED_PORK', 'RAW_BEEF', 'COOKED_BEEF',
    'RAW_CHICKEN', 'COOKED_CHICKEN', 'RAW_MUTTON', 'COOKED_MUTTON',
    'RAW_RABBIT', 'COOKED_RABBIT', 'ROTTEN_FLESH'
  ];

  function isMeatItem(itemId) {
    var I = getItems();
    for (var i = 0; i < MEAT_ITEM_KEYS.length; i++) {
      if (I[MEAT_ITEM_KEYS[i]] === itemId) return true;
    }
    return false;
  }

  function getPlayerLookDir(player) {
    if (!player) return null;
    if (typeof player.getForward === 'function') {
      var f = player.getForward();
      if (Array.isArray(f) && f.length >= 3) return f;
    }
    if (typeof player.yaw === 'number') {
      var yaw = player.yaw;
      var pitch = typeof player.pitch === 'number' ? player.pitch : 0;
      var cp = Math.cos(pitch);
      return [Math.sin(yaw) * cp, Math.sin(pitch), -Math.cos(yaw) * cp];
    }
    return null;
  }

  function getPlayerPos(player) {
    if (!player) return null;
    if (Array.isArray(player.pos)) return player.pos;
    if (player.pos && typeof player.pos.x === 'number') {
      return [player.pos.x, player.pos.y, player.pos.z];
    }
    if (typeof player.x === 'number' && typeof player.y === 'number' && typeof player.z === 'number') {
      return [player.x, player.y, player.z];
    }
    return null;
  }

  function isPlayerTargetable(player) {
    if (!player) return false;
    if (player.dead) return false;
    if (player.gameMode === 'creative' || player.gamemode === 'creative' || player.mode === 'creative' || player.creative === true) return false;
    if (typeof player.hp === 'number' && player.hp <= 0) return false;
    if (typeof player.health === 'number' && player.health <= 0) return false;
    return true;
  }

  function applyPlayerDamage(player, dmg, knockDir, audio, source) {
    if (!player || dmg <= 0 || !isPlayerTargetable(player)) return;
    var knockVec = knockDir
      ? [knockDir[0] * 6.5, Math.max(4.5, (knockDir[1] || 0) * 6.5), knockDir[2] * 6.5]
      : null;
    if (typeof player.damage === 'function') {
      player.damage(dmg, source || 'mob', audio, knockVec);
      return;
    }
    if (typeof player.takeDamage === 'function') {
      player.takeDamage(dmg, knockVec || knockDir);
      return;
    }
    if (typeof player.hurt === 'function') {
      player.hurt(dmg, knockVec || knockDir);
      return;
    }
    if (typeof player.hp === 'number') {
      player.hp = Math.max(0, player.hp - dmg);
    } else if (typeof player.health === 'number') {
      player.health = Math.max(0, player.health - dmg);
    }
    if (knockVec) {
      if (Array.isArray(player.vel)) {
        player.vel[0] += knockVec[0];
        player.vel[1] = Math.max(player.vel[1], knockVec[1]);
        player.vel[2] += knockVec[2];
      } else if (typeof player.vx === 'number') {
        player.vx += knockVec[0];
        player.vy = Math.max(player.vy || 0, knockVec[1]);
        player.vz += knockVec[2];
      }
    }
    callAudio(audio, 'playHurt');
  }

  function countItemInSlots(slots, itemId) {
    var total = 0;
    for (var i = 0; i < slots.length; i++) {
      var s = slots[i];
      if (s && s.id === itemId && s.count > 0) total += s.count;
    }
    return total;
  }

  function addToPlayerInventory(player, itemId, count, enchants, customName) {
    if (!player || !player.inventory || count <= 0) return 0;
    var inv = player.inventory;

    // Inspectable slots array + addItem/add/give method
    var slots = Array.isArray(inv.slots) ? inv.slots : (Array.isArray(inv) ? inv : null);
    var hasMeta = !!(enchants || customName);
    if (hasMeta && slots) {
      for (var k = 0; k < slots.length; k++) {
        if (!slots[k] || slots[k].count <= 0) {
          var metaSlot = { id: itemId, count: count };
          if (enchants) metaSlot.enchants = Object.assign({}, enchants);
          if (customName) metaSlot.customName = customName;
          slots[k] = metaSlot;
          return count;
        }
      }
      return 0;
    }

    var addFn = typeof inv.addItem === 'function' ? inv.addItem
      : typeof inv.add === 'function' ? inv.add
      : typeof inv.give === 'function' ? inv.give
      : null;

    if (addFn) {
      var before = slots ? countItemInSlots(slots, itemId) : -1;
      var res = addFn.call(inv, itemId, count);
      if (slots) {
        var after = countItemInSlots(slots, itemId);
        var added = after - before;
        if (added > 0) return added;
        if (res === false) return 0;
      }
      if (res === false) return 0;
      return count;
    }

    // Raw slot array fallback
    if (slots) {
      var maxStack = 64;
      if (MC.Registry && typeof MC.Registry.getItemInfo === 'function') {
        var info = MC.Registry.getItemInfo(itemId);
        if (info && info.maxStack) maxStack = info.maxStack;
      }
      var rem = count;
      for (var i = 0; i < slots.length && rem > 0; i++) {
        if (slots[i] && slots[i].id === itemId && slots[i].count < maxStack) {
          var take = Math.min(rem, maxStack - slots[i].count);
          slots[i].count += take;
          rem -= take;
        }
      }
      for (var j = 0; j < slots.length && rem > 0; j++) {
        if (!slots[j] || slots[j].count <= 0) {
          var put = Math.min(rem, maxStack);
          slots[j] = { id: itemId, count: put };
          rem -= put;
        }
      }
      return count - rem;
    }

    return 0;
  }

  function isSolidBlock(world, x, y, z) {
    if (!world) return false;
    var bx = Math.floor(x);
    var by = Math.floor(y);
    var bz = Math.floor(z);
    if (typeof world.isSolid === 'function') return !!world.isSolid(bx, by, bz);
    if (typeof world.getBlock === 'function') {
      var id = world.getBlock(bx, by, bz);
      if (!id) return false;
      if (MC.Registry && typeof MC.Registry.getBlockInfo === 'function') {
        var info = MC.Registry.getBlockInfo(id);
        return info ? !!info.solid : id !== 0;
      }
      var B = getBlocks();
      return id !== B.AIR && id !== B.WATER && id !== B.LAVA;
    }
    return false;
  }

  function isWaterBlock(world, x, y, z) {
    if (!world) return false;
    var bx = Math.floor(x);
    var by = Math.floor(y);
    var bz = Math.floor(z);
    if (typeof world.isWater === 'function') return !!world.isWater(bx, by, bz);
    if (typeof world.getBlock === 'function') return world.getBlock(bx, by, bz) === getBlocks().WATER;
    return false;
  }

  function isLavaBlock(world, x, y, z) {
    if (!world) return false;
    var bx = Math.floor(x);
    var by = Math.floor(y);
    var bz = Math.floor(z);
    if (typeof world.isLava === 'function') return !!world.isLava(bx, by, bz);
    if (typeof world.getBlock === 'function') return world.getBlock(bx, by, bz) === getBlocks().LAVA;
    return false;
  }

  function sampleSkyLight(world, x, y, z) {
    if (!world) return 15;
    var bx = Math.floor(x);
    var by = Math.floor(y);
    var bz = Math.floor(z);
    if (typeof world.getSkyLight === 'function') {
      return clamp(world.getSkyLight(bx, by, bz) | 0, 0, 15);
    }
    if (typeof world.getPackedLight === 'function') {
      return clamp((world.getPackedLight(bx, by, bz) >> 4) & 15, 0, 15);
    }
    return 15;
  }

  function sampleBlockLight(world, x, y, z) {
    if (!world) return 0;
    var bx = Math.floor(x);
    var by = Math.floor(y);
    var bz = Math.floor(z);
    if (typeof world.getBlockLight === 'function') {
      return clamp(world.getBlockLight(bx, by, bz) | 0, 0, 15);
    }
    if (typeof world.getPackedLight === 'function') {
      return clamp(world.getPackedLight(bx, by, bz) & 15, 0, 15);
    }
    return 0;
  }

  function samplePackedLight(world, x, y, z) {
    if (!world) return 240; // sky=15, block=0
    var bx = Math.floor(x);
    var by = Math.floor(y);
    var bz = Math.floor(z);
    if (typeof world.getPackedLight === 'function') {
      var packed = world.getPackedLight(bx, by, bz);
      if (typeof packed === 'number' && isFinite(packed)) {
        return clamp(Math.floor(packed), 0, 255);
      }
    }
    return (sampleSkyLight(world, bx, by, bz) << 4) | sampleBlockLight(world, bx, by, bz);
  }

  function aabbCollides(world, x, y, z, hw, h) {
    var eps = 0.001;
    var minX = Math.floor(x - hw + eps);
    var maxX = Math.floor(x + hw - eps);
    var minY = Math.floor(y + eps);
    var maxY = Math.floor(y + h - eps);
    var minZ = Math.floor(z - hw + eps);
    var maxZ = Math.floor(z + hw - eps);

    for (var by = minY; by <= maxY; by++) {
      for (var bz = minZ; bz <= maxZ; bz++) {
        for (var bx = minX; bx <= maxX; bx++) {
          if (isSolidBlock(world, bx, by, bz)) return true;
        }
      }
    }
    return false;
  }

  function moveAABB(world, ent, dt, allowAutoJump) {
    var hw = ent.hw;
    var h = ent.h;
    var hitX = false;
    var hitZ = false;

    // Horizontal X
    var nx = ent.x + ent.vx * dt;
    if (!aabbCollides(world, nx, ent.y, ent.z, hw, h)) {
      ent.x = nx;
    } else {
      hitX = true;
      ent.vx = 0;
    }

    // Horizontal Z
    var nz = ent.z + ent.vz * dt;
    if (!aabbCollides(world, ent.x, ent.y, nz, hw, h)) {
      ent.z = nz;
    } else {
      hitZ = true;
      ent.vz = 0;
    }

    // Auto-jump up 1-block ledges when blocked horizontally on ground or in water
    if (allowAutoJump && (hitX || hitZ) && (ent.onGround || ent.inWater)) {
      var stepX = ent.x + (hitX ? Math.sin(ent.yaw) * 0.35 : 0);
      var stepZ = ent.z + (hitZ ? -Math.cos(ent.yaw) * 0.35 : 0);
      if (!aabbCollides(world, stepX, ent.y + 1.05, stepZ, hw, h)) {
        ent.vy = 8.4;
        ent.onGround = false;
      }
    }

    // Vertical Y
    var ny = ent.y + ent.vy * dt;
    if (!aabbCollides(world, ent.x, ny, ent.z, hw, h)) {
      ent.y = ny;
      ent.onGround = false;
    } else {
      if (ent.vy < 0) {
        ent.y = Math.floor(ny) + 1.0;
        ent.onGround = true;
      } else {
        ent.y = Math.ceil(ny + h) - h - 0.002;
      }
      ent.vy = 0;
    }

    return hitX || hitZ;
  }

  function getItemVisual(itemId) {
    // Check block textures via MC.Registry first
    if (isBlockId(itemId) && MC.Registry && typeof MC.Registry.getFaceTex === 'function') {
      var faces = [
        MC.Registry.getFaceTex(itemId, 0),
        MC.Registry.getFaceTex(itemId, 1),
        MC.Registry.getFaceTex(itemId, 2),
        MC.Registry.getFaceTex(itemId, 3),
        MC.Registry.getFaceTex(itemId, 4),
        MC.Registry.getFaceTex(itemId, 5)
      ];
      return { texLayer: faces[2], faces: faces, color: [1, 1, 1, 1], isBlock: true };
    }

    var I = getItems();
    var B = getBlocks();
    if (itemId === B.WOOL) return { texLayer: (MC.TEX && MC.TEX.WOOL !== undefined) ? MC.TEX.WOOL : 54, color: [0.95, 0.94, 0.90, 1], isBlock: true };
    if (itemId === B.TNT) return { texLayer: getTex().TNT_SIDE || 45, color: [1, 1, 1, 1], isBlock: true };
    if (itemId === I.RAW_PORK) return { color: [0.94, 0.54, 0.56, 1], isBlock: false };
    if (itemId === I.COOKED_PORK) return { color: [0.76, 0.50, 0.32, 1], isBlock: false };
    if (itemId === I.RAW_BEEF) return { color: [0.80, 0.22, 0.20, 1], isBlock: false };
    if (itemId === I.COOKED_BEEF) return { color: [0.52, 0.28, 0.16, 1], isBlock: false };
    if (itemId === I.APPLE) return { color: [0.88, 0.14, 0.16, 1], isBlock: false };
    if (itemId === I.BREAD) return { color: [0.82, 0.62, 0.28, 1], isBlock: false };
    if (itemId === I.STICK) return { color: [0.54, 0.38, 0.20, 1], isBlock: false };
    if (itemId === I.COAL) return { color: [0.16, 0.16, 0.18, 1], isBlock: false };
    if (itemId === I.IRON_INGOT) return { color: [0.85, 0.86, 0.88, 1], isBlock: false };
    if (itemId === I.GOLD_INGOT) return { color: [0.98, 0.82, 0.22, 1], isBlock: false };
    if (itemId === I.DIAMOND) return { color: [0.30, 0.90, 0.95, 1], isBlock: false };
    if (itemId === I.REDSTONE) return { color: [0.86, 0.12, 0.12, 1], isBlock: false };
    if (itemId === I.BRICK_ITEM) return { color: [0.68, 0.32, 0.24, 1], isBlock: false };
    if (itemId === I.BOW) return { color: [0.58, 0.38, 0.18, 1], isBlock: false };
    if (itemId === I.ARROW) return { color: [0.78, 0.72, 0.60, 1], isBlock: false };
    if (itemId === I.FLINT_AND_STEEL) return { color: [0.56, 0.58, 0.62, 1], isBlock: false };
    if (itemId === I.BUCKET) return { color: [0.76, 0.78, 0.82, 1], isBlock: false };
    if (itemId === I.WATER_BUCKET) return { color: [0.24, 0.54, 0.92, 1], isBlock: false };
    if (itemId === I.LAVA_BUCKET) return { color: [0.95, 0.42, 0.10, 1], isBlock: false };
    if (itemId === I.LEATHER) return { color: [0.64, 0.36, 0.20, 1], isBlock: false };
    if (itemId === I.BONE || itemId === 155 || itemId === 164) return { color: [0.92, 0.90, 0.84, 1], isBlock: false };
    if (itemId === I.RAW_CHICKEN) return { color: [0.94, 0.74, 0.68, 1], isBlock: false };
    if (itemId === I.COOKED_CHICKEN) return { color: [0.74, 0.46, 0.24, 1], isBlock: false };
    if (itemId === I.FEATHER) return { color: [0.95, 0.95, 0.96, 1], isBlock: false };
    if (itemId === I.RAW_MUTTON) return { color: [0.82, 0.28, 0.28, 1], isBlock: false };
    if (itemId === I.COOKED_MUTTON) return { color: [0.54, 0.30, 0.18, 1], isBlock: false };
    if (itemId === I.RAW_RABBIT) return { color: [0.92, 0.66, 0.60, 1], isBlock: false };
    if (itemId === I.COOKED_RABBIT) return { color: [0.68, 0.42, 0.22, 1], isBlock: false };
    if (itemId === I.ROTTEN_FLESH) return { color: [0.48, 0.38, 0.20, 1], isBlock: false };
    if (itemId === I.STRING) return { color: [0.92, 0.92, 0.94, 1], isBlock: false };
    if (itemId === I.GUNPOWDER) return { color: [0.42, 0.42, 0.44, 1], isBlock: false };
    if (itemId === I.ENDER_PEARL) return { color: [0.10, 0.56, 0.50, 1], isBlock: false };
    if (itemId === I.SLIMEBALL) return { color: [0.46, 0.86, 0.38, 1], isBlock: false };
    if (itemId === I.BLAZE_ROD) return { color: [1.0, 0.78, 0.14, 1], isBlock: false };
    if (itemId === I.BLAZE_POWDER) return { color: [1.0, 0.62, 0.10, 1], isBlock: false };
    if (itemId === I.EYE_OF_ENDER) return { color: [0.22, 0.84, 0.52, 1], isBlock: false };
    if (itemId === I.GHAST_TEAR) return { color: [0.84, 0.94, 0.96, 1], isBlock: false };
    if (itemId === I.MAGMA_CREAM) return { color: [0.96, 0.48, 0.12, 1], isBlock: false };
    if (itemId === I.INK_SAC) return { color: [0.12, 0.12, 0.16, 1], isBlock: false };
    if (itemId === I.LAPIS_LAZULI) return { color: [0.18, 0.34, 0.84, 1], isBlock: false };
    if (itemId === I.EMERALD) return { color: [0.18, 0.84, 0.36, 1], isBlock: false };
    if (itemId === I.WHEAT_SEEDS) return { color: [0.56, 0.74, 0.24, 1], isBlock: false };
    if (itemId === I.WHEAT_ITEM) return { color: [0.86, 0.74, 0.26, 1], isBlock: false };
    if (itemId === I.CARROT) return { color: [0.96, 0.48, 0.12, 1], isBlock: false };
    if (itemId === I.GOLDEN_APPLE) return { color: [0.98, 0.84, 0.20, 1], isBlock: false };
    if (itemId === I.GOLD_SWORD) return { color: [0.98, 0.84, 0.24, 1], isBlock: false };
    if (itemId === I.SHIELD) return { color: [0.64, 0.48, 0.28, 1], isBlock: false };
    if (itemId === I.OAK_BOAT) return { color: [0.64, 0.48, 0.28, 1], isBlock: false };
    if (itemId === I.NETHER_STAR) return { color: [0.96, 0.96, 1.0, 1], isBlock: false };
    if (itemId === I.WITHER_SKELETON_SKULL) return { color: [0.16, 0.16, 0.18, 1], isBlock: false };
    if (itemId === I.SPIDER_EYE || itemId === I.FERMENTED_SPIDER_EYE) return { color: [0.58, 0.14, 0.22, 1], isBlock: false };
    if (itemId === I.MINECART) return { color: [0.68, 0.70, 0.74, 1], isBlock: false };
    if (itemId === I.ELYTRA) return { color: [0.58, 0.56, 0.66, 1], isBlock: false };
    if (itemId === I.FIREWORK_ROCKET) return { color: [0.90, 0.24, 0.22, 1], isBlock: false };
    if (itemId === I.FISHING_ROD) return { color: [0.56, 0.38, 0.20, 1], isBlock: false };
    if (itemId === I.RAW_COD) return { color: [0.76, 0.66, 0.54, 1], isBlock: false };
    if (itemId === I.COOKED_COD) return { color: [0.68, 0.52, 0.34, 1], isBlock: false };
    if (itemId === I.RAW_SALMON) return { color: [0.84, 0.36, 0.34, 1], isBlock: false };
    if (itemId === I.COOKED_SALMON) return { color: [0.74, 0.34, 0.24, 1], isBlock: false };
    if (itemId === I.SADDLE) return { color: [0.58, 0.32, 0.14, 1], isBlock: false };
    if (itemId === I.NAME_TAG) return { color: [0.82, 0.76, 0.62, 1], isBlock: false };
    if (itemId === I.ENCHANTED_BOOK) return { color: [0.68, 0.34, 0.92, 1], isBlock: false };
    if (itemId === I.MILK_BUCKET) return { color: [0.96, 0.96, 0.98, 1], isBlock: false };
    if (itemId >= 342 && itemId <= 347) return { color: [0.16, 0.16, 0.20, 1], isBlock: false }; // music discs
    if (itemId >= 309 && itemId <= 318) return { color: [0.36, 0.56, 0.92, 1], isBlock: false }; // potions
    if (itemId >= 142 && itemId <= 145) return { color: [0.62, 0.36, 0.20, 1], isBlock: false }; // leather armor
    if (itemId >= 146 && itemId <= 149) return { color: [0.84, 0.86, 0.90, 1], isBlock: false }; // iron armor
    if (itemId >= 150 && itemId <= 153) return { color: [0.28, 0.88, 0.92, 1], isBlock: false }; // diamond armor

    // Tools & weapons tinted by tier
    if (itemId >= 110 && itemId <= 125) {
      var tier = (itemId - 110) % 4;
      if (tier === 0) return { color: [0.62, 0.44, 0.24, 1], isBlock: false }; // wood
      if (tier === 1) return { color: [0.55, 0.56, 0.58, 1], isBlock: false }; // stone
      if (tier === 2) return { color: [0.86, 0.87, 0.90, 1], isBlock: false }; // iron
      return { color: [0.28, 0.88, 0.92, 1], isBlock: false };                 // diamond
    }
    return { color: [0.82, 0.78, 0.72, 1], isBlock: isBlockId(itemId) };
  }

  // Hierarchical forward-kinematics helper:
  // Transforms a body part attached at local joint (jx, jy, jz) with local center offset (ox, oy, oz)
  // rotated around the joint by (rotX, rotZ) and then around mob root by bodyRotY = -mob.yaw.
  function emitPart(out, rootX, rootY, rootZ, bodyRotY, scale, jx, jy, jz, ox, oy, oz, sx, sy, sz, rotX, rotZ, color, light, flash) {
    var cx = Math.cos(rotX), snx = Math.sin(rotX);
    var cz = Math.cos(rotZ), snz = Math.sin(rotZ);
    var cy = Math.cos(bodyRotY), sny = Math.sin(bodyRotY);

    // Apply local Z then X rotation to part offset from joint
    var rx0 = ox * cz - oy * snz;
    var ry0 = ox * snz + oy * cz;
    var rz0 = oz;

    var rx1 = rx0;
    var ry1 = ry0 * cx - rz0 * snx;
    var rz1 = ry0 * snx + rz0 * cx;

    // Combine with joint position in mob local space & apply uniform swell scale
    var lx = (jx + rx1) * scale;
    var ly = (jy + ry1) * scale;
    var lz = (jz + rz1) * scale;

    // Rotate around mob Y axis (standard right-handed R_y(bodyRotY))
    var wx = rootX + lx * cy + lz * sny;
    var wy = rootY + ly;
    var wz = rootZ - lx * sny + lz * cy;

    out.push({
      pos: [wx, wy, wz],
      size: [sx * scale, sy * scale, sz * scale],
      rotY: bodyRotY,
      rotX: rotX,
      rotZ: rotZ,
      color: color,
      light: light,
      flash: flash
    });
  }

  function EntityManager(world, audio) {
    this.world = world || null;
    this.audio = audio || null;
    this.mobs = [];
    this.drops = [];
    this.tnts = [];
    this.arrows = [];
    this.projectiles = [];
    this.witherSkulls = [];
    this.breathClouds = [];
    this.boats = [];
    this.minecarts = [];
    this.thrownEyes = [];
    this.bobbers = [];
    this.endCrystals = [];
    this.xpOrbs = [];
    this.particles = [];
    this.boxes = [];

    this.dragonDefeated = false;
    this._endInitialized = false;
    this._lastPlayerPos = null;
    this._nextId = 1;
    this._spawnTimer = 1.0;
    this._ambientTimer = 0.2;
    this._time = 0;
    // v4 Deep Dark, Warden & Villager event state
    this.playerDarknessTarget = 0;
    this.playerDarknessTimer = 0;
    this.shriekerWarnings = 0;
    this.shriekerCooldown = 0;
    this._shriekerDecayTimer = 0;
    this._lastPlayerStepPos = null;
    this._stepVibrationCooldown = 0;
    this.recentEvents = [];
  }

  EntityManager.MAX_PASSIVE_MOBS = MAX_PASSIVE_MOBS;
  EntityManager.MAX_HOSTILE_MOBS = MAX_HOSTILE_MOBS;
  EntityManager.MAX_PARTICLES = MAX_PARTICLES;
  EntityManager.MOB_SPECS = MOB_SPECS;
  EntityManager.MOB_TYPES = ALL_MOB_TYPES;
  EntityManager.VILLAGER_PROFESSIONS = VILLAGER_PROFESSIONS;
  EntityManager.getVillagerTrades = getVillagerTrades;

  EntityManager.prototype.getVillagerTrades = function (villager) {
    if (villager && Array.isArray(villager.trades) && villager.trades.length > 0) {
      return villager.trades;
    }
    var trades = getVillagerTrades(villager);
    if (villager && typeof villager === 'object') {
      villager.trades = trades;
    }
    return trades;
  };

  EntityManager.prototype._emitEntityEvent = function (type, payload) {
    var ev = Object.assign({ type: type, time: this._time }, payload || {});
    this.recentEvents.push(ev);
    if (this.recentEvents.length > 32) this.recentEvents.shift();
    if (typeof this.onEvent === 'function') {
      try { this.onEvent(ev); } catch (_) {}
    }
    if (MC.Events && typeof MC.Events.emit === 'function') {
      try { MC.Events.emit(type, ev); } catch (_) {}
    }
    return ev;
  };

  EntityManager.prototype.getMobTypes = function () {
    return ALL_MOB_TYPES.slice();
  };

  EntityManager.prototype.clear = function () {
    this.mobs.length = 0;
    this.drops.length = 0;
    this.tnts.length = 0;
    this.arrows.length = 0;
    this.projectiles.length = 0;
    this.witherSkulls.length = 0;
    this.breathClouds.length = 0;
    this.boats.length = 0;
    this.minecarts.length = 0;
    this.thrownEyes.length = 0;
    this.bobbers.length = 0;
    this.endCrystals.length = 0;
    this.xpOrbs.length = 0;
    this.particles.length = 0;
    this.boxes.length = 0;
    this._endInitialized = false;
  };

  EntityManager.prototype.getStats = function () {
    var passive = 0;
    var hostile = 0;
    for (var i = 0; i < this.mobs.length; i++) {
      if (!this.mobs[i].alive) continue;
      if (this.mobs[i].passive) passive++;
      else hostile++;
    }
    return {
      mobs: this.mobs.length,
      passive: passive,
      hostile: hostile,
      drops: this.drops.length,
      tnts: this.tnts.length,
      arrows: this.arrows.length,
      projectiles: this.projectiles.length,
      witherSkulls: this.witherSkulls.length,
      boats: this.boats.length,
      minecarts: this.minecarts.length,
      thrownEyes: this.thrownEyes.length,
      bobbers: this.bobbers.length,
      endCrystals: this.endCrystals.length,
      xpOrbs: this.xpOrbs.length,
      particles: this.particles.length
    };
  };

  EntityManager.prototype.getActiveBoss = function (playerPos) {
    var refPos = playerPos || this._lastPlayerPos || null;
    var rx = null, ry = null, rz = null;
    if (refPos) {
      if (Array.isArray(refPos) && refPos.length >= 3) {
        rx = refPos[0]; ry = refPos[1]; rz = refPos[2];
      } else if (typeof refPos.x === 'number' && typeof refPos.y === 'number' && typeof refPos.z === 'number') {
        rx = refPos.x; ry = refPos.y; rz = refPos.z;
      }
    }
    var hasRef = (rx !== null && isFinite(rx) && isFinite(ry) && isFinite(rz));
    var best = null;
    var bestDist = Infinity;
    for (var i = 0; i < this.mobs.length; i++) {
      var m = this.mobs[i];
      if (!m.alive) continue;
      if (m.type !== 'wither' && m.type !== 'ender_dragon' && m.type !== 'warden') continue;
      var d = hasRef ? Math.hypot(m.x - rx, m.y - ry, m.z - rz) : i;
      if (d < bestDist) {
        bestDist = d;
        best = m;
      }
    }
    if (!best) return null;
    return {
      name: best.customName || (best.type === 'wither' ? 'Wither' : (best.type === 'warden' ? 'Warden' : 'Ender Dragon')),
      hp: Math.max(0, Math.ceil(best.hp)),
      maxHp: best.maxHp,
      type: best.type,
      invulnerable: !!best.invulnerable,
      witherArmor: !!best.witherArmor,
      anger: best.type === 'warden' ? (best.anger || 0) : 0,
      sonicCharge: best.type === 'warden' ? (best.sonicCharge || 0) : 0,
      mob: best
    };
  };

  EntityManager.prototype.exportState = function () {
    var boats = [];
    for (var i = 0; i < this.boats.length; i++) {
      var b = this.boats[i];
      if (b.alive) boats.push({ x: b.x, y: b.y, z: b.z, yaw: b.yaw });
    }
    var minecarts = [];
    for (var k = 0; k < this.minecarts.length; k++) {
      var mc = this.minecarts[k];
      if (mc.alive) minecarts.push({ x: mc.x, y: mc.y, z: mc.z, yaw: mc.yaw });
    }
    var crystals = [];
    for (var j = 0; j < this.endCrystals.length; j++) {
      var c = this.endCrystals[j];
      if (c.alive) crystals.push({ x: c.x, y: c.y, z: c.z });
    }
    var namedMobs = [];
    for (var n = 0; n < this.mobs.length; n++) {
      var nm = this.mobs[n];
      if (nm.alive && nm.customName) {
        namedMobs.push({
          type: nm.type, x: nm.x, y: nm.y, z: nm.z, yaw: nm.yaw,
          hp: nm.hp, customName: nm.customName, tamed: !!nm.tamed, sitting: !!nm.sitting, isBaby: !!nm.isBaby
        });
      }
    }
    return {
      boats: boats,
      minecarts: minecarts,
      endCrystals: crystals,
      namedMobs: namedMobs,
      dragonDefeated: !!this.dragonDefeated
    };
  };

  EntityManager.prototype.importState = function (data) {
    if (!data || typeof data !== 'object') return;
    if (typeof data.dragonDefeated === 'boolean') this.dragonDefeated = data.dragonDefeated;
    if (Array.isArray(data.boats)) {
      this.boats.length = 0;
      for (var i = 0; i < data.boats.length; i++) {
        var b = data.boats[i];
        if (b && typeof b.x === 'number') this.spawnBoat(b.x, b.y, b.z, b.yaw || 0);
      }
    }
    if (Array.isArray(data.minecarts)) {
      this.minecarts.length = 0;
      for (var k = 0; k < data.minecarts.length; k++) {
        var mc = data.minecarts[k];
        if (mc && typeof mc.x === 'number') this.spawnMinecart(mc.x, mc.y, mc.z, mc.yaw || 0);
      }
    }
    if (Array.isArray(data.endCrystals)) {
      this.endCrystals.length = 0;
      for (var j = 0; j < data.endCrystals.length; j++) {
        var c = data.endCrystals[j];
        if (c && typeof c.x === 'number') this.spawnEndCrystal(c.x, c.y, c.z);
      }
      if (data.endCrystals.length > 0) this._endInitialized = true;
    }
    if (Array.isArray(data.namedMobs)) {
      for (var n = 0; n < data.namedMobs.length; n++) {
        var nm = data.namedMobs[n];
        if (nm && nm.type && typeof nm.x === 'number' && nm.customName) {
          var spawned = this.spawnMob(nm.type, nm.x, nm.y, nm.z, {
            yaw: nm.yaw, customName: nm.customName, tamed: !!nm.tamed, sitting: !!nm.sitting, isBaby: !!nm.isBaby
          });
          if (typeof nm.hp === 'number' && nm.hp > 0) spawned.hp = Math.min(spawned.maxHp, nm.hp);
        }
      }
    }
  };

  EntityManager.prototype.spawnMob = function (type, x, y, z, opts) {
    var key = String(type || 'pig').toLowerCase();
    var spec = MOB_SPECS[key] || MOB_SPECS.pig;
    if (!MOB_SPECS[key]) key = 'pig';
    var o = opts || {};

    var isBaby = (typeof o.isBaby === 'boolean') ? o.isBaby : !!spec.isBaby;
    var size = 1;
    var hw = spec.hw;
    var h = spec.h;
    var maxHp = spec.maxHp;
    var attackDmg = spec.attackDmg;

    if (spec.splitter) {
      size = clamp(typeof o.size === 'number' ? Math.round(o.size) : 2, 1, 3);
      if (size === 3) {
        hw = 0.95; h = 1.90; maxHp = 16; attackDmg = key === 'magma_cube' ? 6 : 4;
      } else if (size === 2) {
        hw = 0.50; h = 1.00; maxHp = 4; attackDmg = key === 'magma_cube' ? 4 : 2;
      } else {
        hw = 0.26; h = 0.52; maxHp = 1; attackDmg = key === 'magma_cube' ? 2 : 0;
      }
    } else if (isBaby && key !== 'baby_zombie' && key !== 'chicken_jockey') {
      hw *= 0.6;
      h *= 0.6;
      maxHp = Math.max(2, Math.round(maxHp * 0.6));
    }

    var mob = {
      id: this._nextId++,
      type: key,
      passive: spec.passive,
      neutral: !!spec.neutral,
      flying: !!spec.flying,
      aquatic: !!spec.aquatic,
      fireImmune: !!spec.fireImmune,
      slowFall: !!spec.slowFall,
      climber: !!spec.climber,
      hopper: !!spec.hopper,
      splitter: !!spec.splitter,
      isBoss: !!spec.isBoss,
      isBaby: isBaby,
      isJockey: !!spec.isJockey,
      size: size,
      scale: (isBaby && key !== 'baby_zombie' && key !== 'chicken_jockey') ? 0.55 : 1.0,
      x: x,
      y: y,
      z: z,
      vx: 0,
      vy: 0,
      vz: 0,
      hw: hw,
      h: h,
      yaw: (function () { return typeof o.yaw === 'number' ? o.yaw : Math.random() * TWO_PI; })(),
      targetYaw: typeof o.yaw === 'number' ? o.yaw : Math.random() * TWO_PI,
      headYaw: typeof o.yaw === 'number' ? o.yaw : 0,
      headPitch: 0,
      pitch: 0,
      roll: 0,
      hp: maxHp,
      maxHp: maxHp,
      speed: spec.speed,
      fleeSpeed: spec.fleeSpeed,
      attackDmg: attackDmg,
      chaseDist: spec.chaseDist,
      burnsInDay: spec.burnsInDay,
      knockbackResist: spec.knockbackResist || 0,
      alive: true,
      dying: false,
      deathTimer: 0,
      deathDuration: spec.isBoss ? 2.8 : 0.75,
      deathProgress: 0,
      onGround: false,
      inWater: false,
      wasInWater: false,
      walkPhase: Math.random() * TWO_PI,
      walkAmp: 0,
      aiTimer: randRange(1.0, 3.5),
      wanderMoving: Math.random() < 0.65,
      grazeTimer: 0,
      panicTimer: 0,
      hurtFlash: 0,
      hurtCooldown: 0,
      attackCooldown: 0,
      attackAnim: 0,
      fireTimer: 0,
      fireDmgTimer: 0,
      soundTimer: randRange(4.0, 12.0),
      // Breeding & taming
      loveTimer: 0,
      breedCooldown: 0,
      tamed: !!o.tamed,
      sitting: !!o.sitting,
      angry: !!o.angry,
      provoked: false,
      owner: o.owner || null,
      collarColor: [0.85, 0.14, 0.14],
      tailAngle: 0.4,
      // Visual / behavior states
      sheared: false,
      woolColor: [0.95, 0.94, 0.89],
      variant: key === 'horse' ? ['brown', 'chestnut', 'white', 'black'][Math.floor(Math.random() * 4)] : null,
      wingPhase: Math.random() * TWO_PI,
      flapping: false,
      flapAmp: 0,
      climbing: false,
      hopTimer: randRange(0.5, 1.4),
      hopPhase: 0,
      squish: 1.0,
      jumpExpand: 0,
      tentaclePhase: Math.random() * TWO_PI,
      airTimer: 8.0,
      // Creeper-specific fuse state
      fusing: false,
      fuseTimer: 0,
      fuseDuration: 1.5,
      // Ranged / caster / teleport states
      shootCooldown: randRange(0.8, 1.8),
      burstCount: 0,
      burstTimer: 0,
      charging: false,
      shooting: false,
      drinking: false,
      healTimer: 0,
      strafeDir: Math.random() < 0.5 ? 1 : -1,
      screaming: false,
      jawOpen: 0,
      teleportCooldown: 0,
      rodAngle: Math.random() * TWO_PI,
      // Chicken jockey composite fields
      riderType: key === 'chicken_jockey' ? 'baby_zombie' : null,
      mountType: key === 'chicken_jockey' ? 'chicken' : null,
      hasRider: key === 'chicken_jockey',
      hasMount: key === 'chicken_jockey',
      // Villager trading & home bell anchor
      profession: key === 'villager' ? (o.profession || VILLAGER_PROFESSIONS[this._nextId % VILLAGER_PROFESSIONS.length]) : null,
      tradeSeed: key === 'villager' ? (typeof o.tradeSeed === 'number' ? o.tradeSeed : this._nextId) : 0,
      trades: null,
      homeBell: o.homeBell ? { x: o.homeBell.x, y: o.homeBell.y, z: o.homeBell.z } : null,
      hmmTimer: key === 'villager' ? randRange(3.5, 9.0) : 0,
      // Warden Deep Dark boss state
      anger: key === 'warden' ? (typeof o.anger === 'number' ? o.anger : 0) : 0,
      investigatePos: null,
      investigateTimer: 0,
      sniffTimer: 0,
      sniffCooldown: randRange(3.0, 6.0),
      sonicCharge: 0,
      sonicCooldown: 4.0,
      sonicTarget: null,
      heartbeatTimer: 1.0,
      darknessPulseTimer: 1.5,
      // Ender Dragon boss state
      dragonPhase: 'orbit',
      orbitAngle: Math.random() * TWO_PI,
      orbitRadius: 30,
      phaseTimer: 7.0,
      stunTimer: 0,
      healingCrystal: null,
      dragonBreathCooldown: 4.0,
      roarTimer: key === 'warden' ? (typeof o.roarTimer === 'number' ? o.roarTimer : 1.2) : randRange(5.0, 10.0),
      wingSoundTimer: 0.6,
      targetMob: null,
      // Persistent custom name (via Name Tag; prevents natural despawning)
      customName: (typeof o.customName === 'string' && o.customName.trim()) ? o.customName.trim().slice(0, 28) : null,
      // Wither boss state
      chargeTimer: key === 'wither' ? (typeof o.chargeTimer === 'number' ? o.chargeTimer : 4.0) : 0,
      invulTimer: key === 'wither' ? (typeof o.chargeTimer === 'number' ? o.chargeTimer : 4.0) : 0,
      chargeDuration: 4.0,
      invulnerable: key === 'wither' && (typeof o.chargeTimer === 'number' ? o.chargeTimer > 0 : true),
      witherArmor: false,
      skullCooldown: 1.4,
      sideSkullCooldown: 2.2
    };

    if (key === 'villager') {
      mob.trades = Array.isArray(o.trades) ? o.trades : getVillagerTrades(mob);
    }

    Object.defineProperty(mob, 'onFire', {
      enumerable: true,
      configurable: true,
      get: function () {
        return this.fireTimer > 0;
      },
      set: function (val) {
        if (val) {
          this.fireTimer = Math.max(this.fireTimer, typeof val === 'number' ? val : 3.0);
        } else {
          this.fireTimer = 0;
        }
      }
    });

    if (key === 'wolf' && mob.tamed) {
      mob.maxHp = 20;
      mob.hp = 20;
      mob.passive = true;
    }

    this.mobs.push(mob);
    return mob;
  };

  EntityManager.prototype.spawnBoat = function (x, y, z, yaw) {
    var boat = {
      id: this._nextId++,
      type: 'oak_boat',
      x: x,
      y: y,
      z: z,
      vx: 0,
      vy: 0,
      vz: 0,
      yaw: typeof yaw === 'number' ? yaw : 0,
      hw: 0.72,
      h: 0.56,
      hp: 10,
      maxHp: 10,
      rider: null,
      paddlePhase: 0,
      paddleSpeed: 0,
      paddleSoundTimer: 0,
      inWater: false,
      onGround: false,
      alive: true
    };
    this.boats.push(boat);
    return boat;
  };

  EntityManager.prototype.spawnMinecart = function (x, y, z, yaw) {
    if (this.minecarts.length >= MAX_MINECARTS) {
      this.minecarts.shift();
    }
    var cart = {
      id: this._nextId++,
      type: 'minecart',
      x: x,
      y: y,
      z: z,
      vx: 0,
      vy: 0,
      vz: 0,
      speed: 0,
      yaw: typeof yaw === 'number' ? yaw : 0,
      pitch: 0,
      hw: 0.49,
      h: 0.70,
      hp: 6,
      maxHp: 6,
      rider: null,
      onRail: false,
      onGround: false,
      railShape: 0,
      distanceRidden: 0,
      advancementEmitted: false,
      rollSoundTimer: 0,
      alive: true
    };
    this.minecarts.push(cart);
    return cart;
  };

  EntityManager.prototype.spawnWitherSkull = function (x, y, z, vx, vy, vz, isBlue, owner) {
    if (this.witherSkulls.length >= MAX_WITHER_SKULLS) {
      this.witherSkulls.shift();
    }
    var hSpd = Math.hypot(vx, vz) || 1;
    var skull = {
      id: this._nextId++,
      type: 'wither_skull',
      kind: isBlue ? 'blue_wither_skull' : 'wither_skull',
      isBlue: !!isBlue,
      charged: !!isBlue,
      x: x,
      y: y,
      z: z,
      vx: vx,
      vy: vy,
      vz: vz,
      yaw: Math.atan2(vx, -vz),
      pitch: Math.atan2(vy, hSpd),
      radius: 0.35,
      damage: isBlue ? 10 : 8,
      owner: owner || 'wither',
      age: 0,
      maxAge: 8.0,
      alive: true
    };
    this.witherSkulls.push(skull);
    return skull;
  };

  EntityManager.prototype.spawnThrownEye = function (x, y, z, targetX, targetZ, opts) {
    var tx = targetX;
    var tz = targetZ;
    if (typeof tx !== 'number' || typeof tz !== 'number') {
      if (this.world && typeof this.world.findNearestStronghold === 'function') {
        var sh = this.world.findNearestStronghold(x, z);
        if (sh) {
          tx = typeof sh.x === 'number' ? sh.x : (Array.isArray(sh) ? sh[0] : x + 12);
          tz = typeof sh.z === 'number' ? sh.z : (Array.isArray(sh) ? sh[2] : z);
        }
      }
    }
    if (typeof tx !== 'number' || !isFinite(tx)) tx = x + 12;
    if (typeof tz !== 'number' || !isFinite(tz)) tz = z;

    var dx = tx - x;
    var dz = tz - z;
    var horizDist = Math.hypot(dx, dz);
    var ux = horizDist > 0.001 ? dx / horizDist : 1;
    var uz = horizDist > 0.001 ? dz / horizDist : 0;
    var travelDist = Math.min(12.0, Math.max(2.0, horizDist));

    var eye = {
      id: this._nextId++,
      type: 'eye_of_ender',
      startX: x,
      startY: y,
      startZ: z,
      x: x,
      y: y,
      z: z,
      targetX: tx,
      targetZ: tz,
      destX: x + ux * travelDist,
      destY: y + 4.0,
      destZ: z + uz * travelDist,
      vx: ux * 7.5,
      vy: 2.5,
      vz: uz * 7.5,
      phase: 'flying',
      age: 0,
      flightDuration: 1.6,
      hoverTimer: 1.2,
      spin: 0,
      alive: true
    };
    this.thrownEyes.push(eye);
    if (!(opts && opts.silent)) {
      callAudio(getAudio(opts && opts.audio, this.audio), 'playEyeThrow');
    }
    emitAdvancement('eye_throw', { targetX: tx, targetZ: tz });
    return eye;
  };

  EntityManager.prototype._rollFishingLoot = function () {
    var I = getItems();
    var r = Math.random();
    if (r < 0.75) {
      var isCod = Math.random() < 0.60;
      return {
        category: 'fish',
        id: isCod ? (I.RAW_COD || 328) : (I.RAW_SALMON || 330),
        count: 1,
        enchants: null
      };
    }
    if (r < 0.90) {
      var treasures = [
        { id: I.ENCHANTED_BOOK || 326, enchantedBook: true },
        { id: I.NAME_TAG || 333 },
        { id: I.SADDLE || 332 },
        { id: I.DIAMOND || 105 },
        { id: I.BOW || 136 }
      ];
      var pick = treasures[Math.floor(Math.random() * treasures.length)];
      var enchants = null;
      if (pick.enchantedBook) {
        var pool = [
          { sharpness: randInt(1, 3) },
          { efficiency: randInt(1, 3) },
          { protection: randInt(1, 3) },
          { unbreaking: randInt(1, 3) },
          { power: randInt(1, 3) },
          { looting: randInt(1, 2) },
          { fortune: randInt(1, 2) },
          { feather_falling: randInt(1, 3) }
        ];
        enchants = pool[Math.floor(Math.random() * pool.length)];
      }
      return { category: 'treasure', id: pick.id, count: 1, enchants: enchants };
    }
    var junk = [
      I.LEATHER || 154,
      I.STICK || 100,
      I.STRING || 165,
      I.BONE || 164,
      I.INK_SAC || 174
    ];
    return {
      category: 'junk',
      id: junk[Math.floor(Math.random() * junk.length)],
      count: 1,
      enchants: null
    };
  };

  EntityManager.prototype.spawnBobber = function (player, audio) {
    // Clean up any existing active bobber owned by this player
    if (player && player.fishingBobber && player.fishingBobber.alive) {
      player.fishingBobber.alive = false;
      player.fishingBobber = null;
    }
    for (var i = this.bobbers.length - 1; i >= 0; i--) {
      if (!this.bobbers[i].alive || (player && this.bobbers[i].owner === player)) {
        this.bobbers.splice(i, 1);
      }
    }

    var pPos = getPlayerPos(player) || [0, 64, 0];
    var fwd = getPlayerLookDir(player) || [0, 0, -1];
    var fLen = Math.hypot(fwd[0], fwd[1], fwd[2]) || 1;
    var fx = fwd[0] / fLen;
    var fy = fwd[1] / fLen;
    var fz = fwd[2] / fLen;

    var ox = pPos[0] + fx * 0.6;
    var oy = pPos[1] + 1.48 + fy * 0.4;
    var oz = pPos[2] + fz * 0.6;

    var bobber = {
      id: this._nextId++,
      type: 'fishing_bobber',
      owner: player || null,
      x: ox,
      y: oy,
      z: oz,
      vx: fx * 11.5,
      vy: fy * 11.5 + 3.2,
      vz: fz * 11.5,
      hw: 0.12,
      h: 0.24,
      inWater: false,
      waterSurfaceY: oy,
      state: 'cast',
      biteTimer: randRange(3.5, 10.0),
      biteWindow: 0,
      splashTimer: 0,
      age: 0,
      maxAge: 120.0,
      alive: true
    };
    this.bobbers.push(bobber);
    if (player) player.fishingBobber = bobber;
    callAudio(getAudio(audio, this.audio), 'playFishingCast');
    return bobber;
  };

  EntityManager.prototype.reelBobber = function (bobberOrPlayer, audio) {
    var bobber = null;
    var owner = null;
    if (bobberOrPlayer && bobberOrPlayer.type === 'fishing_bobber') {
      bobber = bobberOrPlayer;
      owner = bobber.owner || null;
    } else if (bobberOrPlayer) {
      owner = bobberOrPlayer;
      if (owner.fishingBobber && owner.fishingBobber.alive) {
        bobber = owner.fishingBobber;
      } else {
        for (var i = 0; i < this.bobbers.length; i++) {
          if (this.bobbers[i].alive && this.bobbers[i].owner === owner) {
            bobber = this.bobbers[i];
            break;
          }
        }
      }
    }
    if (!bobber || !bobber.alive) return { caught: false };

    var caught = (bobber.state === 'biting' && bobber.biteWindow > 0);
    bobber.alive = false;
    if (owner && owner.fishingBobber === bobber) owner.fishingBobber = null;
    if (bobber.owner && bobber.owner.fishingBobber === bobber) bobber.owner.fishingBobber = null;
    for (var j = this.bobbers.length - 1; j >= 0; j--) {
      if (this.bobbers[j] === bobber || !this.bobbers[j].alive) {
        this.bobbers.splice(j, 1);
      }
    }

    var snd = getAudio(audio, this.audio);
    callAudio(snd, 'playFishingReel');

    if (!caught) return { caught: false };

    var loot = this._rollFishingLoot();
    var oPos = getPlayerPos(owner);
    var dvx = 0, dvy = 5.2, dvz = 0;
    if (oPos) {
      var dx = oPos[0] - bobber.x;
      var dy = (oPos[1] + 1.0) - bobber.y;
      var dz = oPos[2] - bobber.z;
      var dist = Math.hypot(dx, dz) || 1;
      dvx = (dx / dist) * Math.min(10.0, dist * 0.95);
      dvz = (dz / dist) * Math.min(10.0, dist * 0.95);
      dvy = Math.max(4.5, Math.min(8.5, dy * 0.55 + 4.8));
    }
    var drop = this.spawnDrop(bobber.x, bobber.y + 0.35, bobber.z, loot.id, loot.count, {
      vx: dvx, vy: dvy, vz: dvz, pickupDelay: 0.15
    });
    if (drop && loot.enchants) {
      drop.enchants = Object.assign({}, loot.enchants);
    }
    this.spawnXP(bobber.x, bobber.y + 0.35, bobber.z, randInt(1, 6));
    this.spawnSplash(bobber.x, bobber.waterSurfaceY || bobber.y, bobber.z);
    emitAdvancement('fish_catch', { itemId: loot.id, category: loot.category });
    return {
      caught: true,
      itemId: loot.id,
      count: loot.count,
      category: loot.category,
      enchants: loot.enchants || null,
      drop: drop
    };
  };

  EntityManager.prototype.nameMob = function (mob, customName) {
    if (!mob || !mob.alive || mob.type === 'ender_dragon') return false;
    var trimmed = typeof customName === 'string' ? customName.trim().slice(0, 28) : '';
    if (!trimmed) return false;
    mob.customName = trimmed;
    return true;
  };

  EntityManager.prototype.spawnEndCrystal = function (x, y, z) {
    var crystal = {
      id: this._nextId++,
      type: 'end_crystal',
      x: x,
      y: y,
      z: z,
      hw: 0.75,
      h: 1.6,
      phase: Math.random() * TWO_PI,
      spin: Math.random() * TWO_PI,
      alive: true
    };
    this.endCrystals.push(crystal);
    return crystal;
  };

  EntityManager.prototype.spawnProjectile = function (kind, x, y, z, vx, vy, vz, owner, damage) {
    if (this.projectiles.length >= MAX_PROJECTILES) {
      this.projectiles.shift();
    }
    var proj = {
      id: this._nextId++,
      kind: kind || 'blaze_fireball',
      x: x,
      y: y,
      z: z,
      vx: vx,
      vy: vy,
      vz: vz,
      owner: owner || 'mob',
      fromPlayer: owner === 'player',
      damage: typeof damage === 'number' ? damage : 5,
      radius: kind === 'ghast_fireball' ? 0.52 : (kind === 'dragon_breath' ? 0.45 : 0.28),
      deflectable: kind === 'ghast_fireball',
      gravity: kind === 'potion' ? 16.0 : 0,
      age: 0,
      maxAge: 9.0,
      alive: true
    };
    this.projectiles.push(proj);
    return proj;
  };

  EntityManager.prototype.spawnBreathCloud = function (x, y, z, radius, duration) {
    var cloud = {
      id: this._nextId++,
      x: x,
      y: y,
      z: z,
      radius: typeof radius === 'number' ? radius : 3.5,
      age: 0,
      maxAge: typeof duration === 'number' ? duration : 6.0,
      dmgTimer: 0,
      alive: true
    };
    this.breathClouds.push(cloud);
    return cloud;
  };

  EntityManager.prototype.deflectProjectile = function (proj, dir, audio) {
    if (!proj || !proj.alive || !proj.deflectable) return false;
    var dx = Array.isArray(dir) ? dir[0] : (dir && dir.x) || -proj.vx;
    var dy = Array.isArray(dir) ? dir[1] : (dir && dir.y) || -proj.vy;
    var dz = Array.isArray(dir) ? dir[2] : (dir && dir.z) || -proj.vz;
    var len = Math.hypot(dx, dy, dz) || 1;
    var spd = Math.max(20.0, Math.hypot(proj.vx, proj.vy, proj.vz) * 1.35);
    proj.vx = (dx / len) * spd;
    proj.vy = (dy / len) * spd;
    proj.vz = (dz / len) * spd;
    proj.owner = 'player';
    proj.fromPlayer = true;
    proj.damage = 18;
    proj.age = 0;
    callAudioAt(getAudio(audio, this.audio), 'playHit', proj.x, proj.y, proj.z);
    return true;
  };

  EntityManager.prototype.spawnDrop = function (x, y, z, itemId, count, opts) {
    if (!itemId || count <= 0) return null;
    if (this.drops.length >= MAX_DROPS) {
      this.drops.shift();
    }
    var angle = Math.random() * TWO_PI;
    var spd = (opts && typeof opts.speed === 'number') ? opts.speed : randRange(0.8, 2.0);
    var drop = {
      id: this._nextId++,
      x: x,
      y: y,
      z: z,
      vx: (opts && typeof opts.vx === 'number') ? opts.vx : Math.cos(angle) * spd,
      vy: (opts && typeof opts.vy === 'number') ? opts.vy : randRange(2.8, 4.2),
      vz: (opts && typeof opts.vz === 'number') ? opts.vz : Math.sin(angle) * spd,
      hw: 0.16,
      h: 0.30,
      itemId: itemId,
      count: count || 1,
      age: 0,
      maxAge: 300,
      pickupDelay: (opts && typeof opts.pickupDelay === 'number') ? opts.pickupDelay : 0,
      spin: Math.random() * TWO_PI,
      onGround: false,
      alive: true
    };
    this.drops.push(drop);
    return drop;
  };

  EntityManager.prototype.spawnTNT = function (x, y, z, fuseSec) {
    var angle = Math.random() * TWO_PI;
    var tnt = {
      id: this._nextId++,
      x: x,
      y: y,
      z: z,
      vx: Math.cos(angle) * 0.7,
      vy: 4.2,
      vz: Math.sin(angle) * 0.7,
      hw: 0.49,
      h: 0.98,
      fuse: typeof fuseSec === 'number' ? fuseSec : 3.5,
      maxFuse: typeof fuseSec === 'number' ? fuseSec : 3.5,
      smokeTimer: 0,
      onGround: false,
      alive: true
    };
    this.tnts.push(tnt);
    callAudio(getAudio(null, this.audio), 'playFuse');
    return tnt;
  };

  EntityManager.prototype.spawnPrimedTnt = EntityManager.prototype.spawnTNT;
  EntityManager.prototype.igniteTNT = EntityManager.prototype.spawnTNT;

  EntityManager.prototype.spawnArrow = function (x, y, z, vx, vy, vz, owner, damage) {
    if (this.arrows.length >= MAX_ARROWS) {
      this.arrows.shift();
    }
    var arrowOwner = owner || 'skeleton';
    var arrow = {
      id: this._nextId++,
      x: x,
      y: y,
      z: z,
      vx: vx,
      vy: vy,
      vz: vz,
      owner: arrowOwner,
      fromPlayer: arrowOwner === 'player',
      damage: typeof damage === 'number' ? damage : 3,
      stuck: false,
      age: 0,
      maxAge: 8.0,
      alive: true
    };
    this.arrows.push(arrow);
    return arrow;
  };

  EntityManager.prototype.spawnPlayerArrow = function (origin, dir, speed, damage, audio) {
    if (!origin || !dir) return null;
    var ox = Array.isArray(origin) ? origin[0] : (origin.x || 0);
    var oy = Array.isArray(origin) ? origin[1] : (origin.y || 0);
    var oz = Array.isArray(origin) ? origin[2] : (origin.z || 0);
    var dx = Array.isArray(dir) ? dir[0] : (dir.x || 0);
    var dy = Array.isArray(dir) ? dir[1] : (dir.y || 0);
    var dz = Array.isArray(dir) ? dir[2] : (dir.z || 0);
    var len = Math.hypot(dx, dy, dz) || 1;
    dx /= len;
    dy /= len;
    dz /= len;

    var spd = (typeof speed === 'number' && isFinite(speed) && speed > 0) ? speed : 28.0;
    var dmg = (typeof damage === 'number' && isFinite(damage) && damage > 0) ? damage : 6;
    var arrow = this.spawnArrow(ox, oy, oz, dx * spd, dy * spd, dz * spd, 'player', dmg);
    arrow.fromPlayer = true;
    var snd = getAudio(audio, this.audio);
    if (snd && typeof snd.playBowRelease === 'function') {
      callAudio(snd, 'playBowRelease');
    } else {
      callAudio(snd, 'playBow');
    }
    emitAdvancement('shoot_bow', { shot: true });
    return arrow;
  };

  EntityManager.prototype.spawnXP = function (x, y, z, amount, opts) {
    var amt = Math.max(1, Math.round(typeof amount === 'number' && isFinite(amount) ? amount : 1));
    if (this.xpOrbs.length >= MAX_XP_ORBS) {
      this.xpOrbs.shift();
    }
    var angle = Math.random() * TWO_PI;
    var spd = randRange(0.7, 1.8);
    var orb = {
      id: this._nextId++,
      x: x,
      y: y,
      z: z,
      vx: (opts && typeof opts.vx === 'number') ? opts.vx : Math.cos(angle) * spd,
      vy: (opts && typeof opts.vy === 'number') ? opts.vy : randRange(2.4, 3.8),
      vz: (opts && typeof opts.vz === 'number') ? opts.vz : Math.sin(angle) * spd,
      hw: 0.11,
      h: 0.22,
      size: 0.16,
      amount: amt,
      age: 0,
      maxAge: 180,
      pickupDelay: (opts && typeof opts.pickupDelay === 'number') ? opts.pickupDelay : 0,
      spin: Math.random() * TWO_PI,
      onGround: false,
      alive: true
    };
    this.xpOrbs.push(orb);
    return orb;
  };

  EntityManager.prototype._pushParticle = function (p) {
    if (this.particles.length >= MAX_PARTICLES) {
      this.particles.shift();
    }
    this.particles.push(p);
    return p;
  };

  EntityManager.prototype.spawnBlockBreak = function (x, y, z, texLayer) {
    var count = 16;
    for (var i = 0; i < count; i++) {
      var px = x + randRange(0.1, 0.9);
      var py = y + randRange(0.1, 0.9);
      var pz = z + randRange(0.1, 0.9);
      this._pushParticle({
        x: px,
        y: py,
        z: pz,
        vx: (px - (x + 0.5)) * randRange(4.0, 7.5) + randRange(-1.0, 1.0),
        vy: randRange(2.2, 5.8),
        vz: (pz - (z + 0.5)) * randRange(4.0, 7.5) + randRange(-1.0, 1.0),
        size: randRange(0.12, 0.21),
        gravity: 22.0,
        age: 0,
        maxAge: randRange(0.50, 0.92),
        texLayer: typeof texLayer === 'number' ? texLayer : undefined,
        color: [1, 1, 1, 1],
        fullBright: false,
        rotY: Math.random() * TWO_PI,
        rotX: Math.random() * TWO_PI,
        spin: randRange(-6, 6),
        bounce: 0.25
      });
    }
  };

  EntityManager.prototype.spawnBlockDig = function (x, y, z, texLayer) {
    var count = 4;
    for (var i = 0; i < count; i++) {
      this._pushParticle({
        x: x + randRange(0.15, 0.85),
        y: y + randRange(0.15, 0.85),
        z: z + randRange(0.15, 0.85),
        vx: randRange(-2.4, 2.4),
        vy: randRange(1.4, 3.6),
        vz: randRange(-2.4, 2.4),
        size: randRange(0.09, 0.14),
        gravity: 20.0,
        age: 0,
        maxAge: randRange(0.28, 0.48),
        texLayer: typeof texLayer === 'number' ? texLayer : undefined,
        color: [1, 1, 1, 1],
        fullBright: false,
        rotY: Math.random() * TWO_PI,
        rotX: Math.random() * TWO_PI,
        spin: randRange(-8, 8),
        bounce: 0.15
      });
    }
  };

  EntityManager.prototype.spawnBlockParticles = function (x, y, z, blockId, count) {
    var texLayer;
    if (MC.Registry && typeof MC.Registry.getFaceTex === 'function') {
      texLayer = MC.Registry.getFaceTex(blockId, 2);
    }
    var bx = Math.floor(x);
    var by = Math.floor(y);
    var bz = Math.floor(z);
    if (typeof count === 'number' && count < 8) {
      this.spawnBlockDig(bx, by, bz, texLayer);
    } else {
      this.spawnBlockBreak(bx, by, bz, texLayer);
    }
  };

  EntityManager.prototype.spawnExplosion = function (x, y, z) {
    // Expanding smoke cloud puffs
    for (var i = 0; i < 24; i++) {
      var theta = Math.random() * TWO_PI;
      var phi = randRange(-0.6, 1.2);
      var spd = randRange(2.5, 9.5);
      var shade = randRange(0.55, 0.96);
      this._pushParticle({
        x: x + randRange(-0.5, 0.5),
        y: y + randRange(-0.3, 0.6),
        z: z + randRange(-0.5, 0.5),
        vx: Math.cos(theta) * Math.cos(phi) * spd,
        vy: Math.sin(phi) * spd + randRange(1.0, 3.5),
        vz: Math.sin(theta) * Math.cos(phi) * spd,
        size: randRange(0.35, 0.72),
        gravity: -1.8,
        drag: 2.6,
        age: 0,
        maxAge: randRange(0.55, 1.15),
        color: [shade, shade, shade, 0.92],
        fullBright: false,
        rotY: Math.random() * TWO_PI,
        rotX: Math.random() * TWO_PI,
        spin: randRange(-2.5, 2.5),
        bounce: 0
      });
    }
    // Bright orange/yellow fiery sparks
    for (var j = 0; j < 14; j++) {
      var a = Math.random() * TWO_PI;
      var s = randRange(4.0, 12.0);
      var hot = Math.random();
      this._pushParticle({
        x: x + randRange(-0.3, 0.3),
        y: y + randRange(-0.2, 0.4),
        z: z + randRange(-0.3, 0.3),
        vx: Math.cos(a) * s,
        vy: randRange(2.0, 8.5),
        vz: Math.sin(a) * s,
        size: randRange(0.16, 0.30),
        gravity: 16.0,
        age: 0,
        maxAge: randRange(0.35, 0.75),
        color: [1.0, 0.45 + hot * 0.48, 0.08 + hot * 0.12, 1.0],
        fullBright: true,
        rotY: Math.random() * TWO_PI,
        rotX: Math.random() * TWO_PI,
        spin: randRange(-7, 7),
        bounce: 0.2
      });
    }
  };

  EntityManager.prototype.spawnSplash = function (x, y, z) {
    for (var i = 0; i < 10; i++) {
      var a = Math.random() * TWO_PI;
      var spd = randRange(0.8, 3.0);
      var bright = randRange(0.75, 1.0);
      this._pushParticle({
        x: x + randRange(-0.25, 0.25),
        y: y + randRange(0.0, 0.2),
        z: z + randRange(-0.25, 0.25),
        vx: Math.cos(a) * spd,
        vy: randRange(2.4, 5.4),
        vz: Math.sin(a) * spd,
        size: randRange(0.08, 0.14),
        gravity: 18.0,
        age: 0,
        maxAge: randRange(0.35, 0.68),
        color: [0.35 * bright, 0.68 * bright, 1.0, 0.85],
        fullBright: false,
        rotY: Math.random() * TWO_PI,
        rotX: 0,
        spin: randRange(-4, 4),
        bounce: 0
      });
    }
  };

  EntityManager.prototype.spawnTorchFlame = function (x, y, z) {
    // Glowing flame core
    this._pushParticle({
      x: x + randRange(-0.04, 0.04),
      y: y + randRange(-0.02, 0.04),
      z: z + randRange(-0.04, 0.04),
      vx: randRange(-0.12, 0.12),
      vy: randRange(0.35, 0.75),
      vz: randRange(-0.12, 0.12),
      size: randRange(0.07, 0.11),
      gravity: -0.4,
      age: 0,
      maxAge: randRange(0.38, 0.65),
      color: [1.0, randRange(0.55, 0.88), 0.12, 1.0],
      fullBright: true,
      rotY: Math.random() * TWO_PI,
      rotX: 0,
      spin: randRange(-2, 2),
      bounce: 0
    });
    // Occasional tiny rising smoke wisp
    if (Math.random() < 0.45) {
      var g = randRange(0.32, 0.52);
      this._pushParticle({
        x: x + randRange(-0.05, 0.05),
        y: y + 0.06,
        z: z + randRange(-0.05, 0.05),
        vx: randRange(-0.18, 0.18),
        vy: randRange(0.55, 0.95),
        vz: randRange(-0.18, 0.18),
        size: randRange(0.08, 0.13),
        gravity: -0.5,
        age: 0,
        maxAge: randRange(0.55, 0.90),
        color: [g, g, g, 0.75],
        fullBright: false,
        rotY: Math.random() * TWO_PI,
        rotX: 0,
        spin: randRange(-1.5, 1.5),
        bounce: 0
      });
    }
  };

  EntityManager.prototype.spawnDeathPoof = function (x, y, z) {
    for (var i = 0; i < 16; i++) {
      var a = Math.random() * TWO_PI;
      var spd = randRange(0.6, 2.6);
      var w = randRange(0.86, 1.0);
      this._pushParticle({
        x: x + randRange(-0.35, 0.35),
        y: y + randRange(-0.35, 0.45),
        z: z + randRange(-0.35, 0.35),
        vx: Math.cos(a) * spd,
        vy: randRange(0.8, 2.6),
        vz: Math.sin(a) * spd,
        size: randRange(0.18, 0.34),
        gravity: -1.4,
        drag: 2.2,
        age: 0,
        maxAge: randRange(0.45, 0.85),
        color: [w, w, w, 0.9],
        fullBright: false,
        rotY: Math.random() * TWO_PI,
        rotX: Math.random() * TWO_PI,
        spin: randRange(-2, 2),
        bounce: 0
      });
    }
  };

  EntityManager.prototype._spawnSmokePuff = function (x, y, z) {
    var g = randRange(0.45, 0.72);
    this._pushParticle({
      x: x + randRange(-0.12, 0.12),
      y: y,
      z: z + randRange(-0.12, 0.12),
      vx: randRange(-0.3, 0.3),
      vy: randRange(0.9, 1.8),
      vz: randRange(-0.3, 0.3),
      size: randRange(0.12, 0.20),
      gravity: -0.6,
      age: 0,
      maxAge: randRange(0.4, 0.75),
      color: [g, g, g, 0.8],
      fullBright: false,
      rotY: Math.random() * TWO_PI,
      rotX: 0,
      spin: randRange(-2, 2),
      bounce: 0
    });
  };

  EntityManager.prototype.spawnSmoke = EntityManager.prototype._spawnSmokePuff;

  EntityManager.prototype.spawnFizz = function (x, y, z) {
    for (var i = 0; i < 8; i++) {
      var g = randRange(0.65, 0.92);
      this._pushParticle({
        x: x + randRange(-0.35, 0.35),
        y: y + randRange(0.0, 0.35),
        z: z + randRange(-0.35, 0.35),
        vx: randRange(-0.8, 0.8),
        vy: randRange(1.0, 2.4),
        vz: randRange(-0.8, 0.8),
        size: randRange(0.14, 0.24),
        gravity: -0.7,
        drag: 1.5,
        age: 0,
        maxAge: randRange(0.45, 0.85),
        color: [g, g, g, 0.85],
        fullBright: false,
        rotY: Math.random() * TWO_PI,
        rotX: 0,
        spin: randRange(-2, 2),
        bounce: 0
      });
    }
  };

  EntityManager.prototype.spawnPortalParticle = function (x, y, z) {
    var angle = Math.random() * TWO_PI;
    var spd = randRange(0.35, 1.1);
    var tint = Math.random();
    this._pushParticle({
      x: x,
      y: y,
      z: z,
      vx: Math.cos(angle) * spd,
      vy: randRange(-0.3, 0.65),
      vz: Math.sin(angle) * spd,
      size: randRange(0.07, 0.13),
      gravity: -0.15,
      drag: 1.4,
      age: 0,
      maxAge: randRange(0.55, 1.05),
      color: [0.58 + tint * 0.32, 0.14 + tint * 0.12, 0.88 + tint * 0.12, 0.92],
      fullBright: true,
      rotY: Math.random() * TWO_PI,
      rotX: Math.random() * TWO_PI,
      spin: randRange(-5, 5),
      bounce: 0
    });
  };

  EntityManager.prototype._spawnArrowHitParticles = function (x, y, z) {
    for (var i = 0; i < 7; i++) {
      var a = Math.random() * TWO_PI;
      var spd = randRange(1.6, 4.4);
      this._pushParticle({
        x: x + randRange(-0.1, 0.1),
        y: y + randRange(-0.1, 0.1),
        z: z + randRange(-0.1, 0.1),
        vx: Math.cos(a) * spd,
        vy: randRange(1.2, 3.8),
        vz: Math.sin(a) * spd,
        size: randRange(0.07, 0.12),
        gravity: 16.0,
        age: 0,
        maxAge: randRange(0.24, 0.45),
        color: [0.98, 0.86, 0.48, 1.0],
        fullBright: true,
        rotY: Math.random() * TWO_PI,
        rotX: Math.random() * TWO_PI,
        spin: randRange(-8, 8),
        bounce: 0.2
      });
    }
  };

  EntityManager.prototype.spawnHeartParticles = function (x, y, z, count) {
    var n = typeof count === 'number' ? count : 7;
    for (var i = 0; i < n; i++) {
      this._pushParticle({
        x: x + randRange(-0.45, 0.45),
        y: y + randRange(0.1, 0.6),
        z: z + randRange(-0.45, 0.45),
        vx: randRange(-0.4, 0.4),
        vy: randRange(1.0, 2.2),
        vz: randRange(-0.4, 0.4),
        size: randRange(0.13, 0.20),
        gravity: -0.6,
        drag: 1.5,
        age: 0,
        maxAge: randRange(0.65, 1.15),
        color: [0.98, 0.18, 0.34, 1.0],
        fullBright: true,
        rotY: Math.random() * TWO_PI,
        rotX: 0,
        spin: randRange(-2, 2),
        bounce: 0
      });
    }
  };

  EntityManager.prototype.spawnCritParticles = function (x, y, z, count) {
    var n = typeof count === 'number' ? count : 12;
    for (var i = 0; i < n; i++) {
      var a = Math.random() * TWO_PI;
      var spd = randRange(1.8, 4.8);
      this._pushParticle({
        x: x + randRange(-0.2, 0.2),
        y: y + randRange(-0.2, 0.3),
        z: z + randRange(-0.2, 0.2),
        vx: Math.cos(a) * spd,
        vy: randRange(1.0, 4.2),
        vz: Math.sin(a) * spd,
        size: randRange(0.10, 0.17),
        gravity: 10.0,
        age: 0,
        maxAge: randRange(0.32, 0.58),
        color: [0.98, 0.90, 0.56, 1.0],
        fullBright: true,
        rotY: Math.random() * TWO_PI,
        rotX: Math.random() * TWO_PI,
        spin: randRange(-9, 9),
        bounce: 0.15
      });
    }
  };

  EntityManager.prototype.spawnFoodCrumbs = function (x, y, z, color) {
    var c = color || [0.76, 0.50, 0.32, 1.0];
    for (var i = 0; i < 6; i++) {
      this._pushParticle({
        x: x + randRange(-0.12, 0.12),
        y: y + randRange(-0.08, 0.08),
        z: z + randRange(-0.12, 0.12),
        vx: randRange(-1.5, 1.5),
        vy: randRange(0.8, 2.2),
        vz: randRange(-1.5, 1.5),
        size: randRange(0.06, 0.10),
        gravity: 16.0,
        age: 0,
        maxAge: randRange(0.25, 0.45),
        color: c,
        fullBright: false,
        rotY: Math.random() * TWO_PI,
        rotX: Math.random() * TWO_PI,
        spin: randRange(-7, 7),
        bounce: 0.2
      });
    }
  };

  EntityManager.prototype.spawnDragonBreath = function (x, y, z, count) {
    var n = typeof count === 'number' ? count : 4;
    for (var i = 0; i < n; i++) {
      var a = Math.random() * TWO_PI;
      var spd = randRange(0.5, 2.2);
      var t = Math.random();
      this._pushParticle({
        x: x + randRange(-0.5, 0.5),
        y: y + randRange(0.0, 0.5),
        z: z + randRange(-0.5, 0.5),
        vx: Math.cos(a) * spd,
        vy: randRange(0.4, 1.8),
        vz: Math.sin(a) * spd,
        size: randRange(0.16, 0.34),
        gravity: -0.5,
        drag: 1.6,
        age: 0,
        maxAge: randRange(0.55, 1.15),
        color: [0.68 + t * 0.28, 0.10 + t * 0.12, 0.86 + t * 0.14, 0.88],
        fullBright: true,
        rotY: Math.random() * TWO_PI,
        rotX: Math.random() * TWO_PI,
        spin: randRange(-4, 4),
        bounce: 0
      });
    }
  };

  EntityManager.prototype.spawnInkParticles = function (x, y, z) {
    for (var i = 0; i < 12; i++) {
      var a = Math.random() * TWO_PI;
      var spd = randRange(0.8, 2.6);
      this._pushParticle({
        x: x + randRange(-0.2, 0.2),
        y: y + randRange(-0.1, 0.3),
        z: z + randRange(-0.2, 0.2),
        vx: Math.cos(a) * spd,
        vy: randRange(-0.5, 1.2),
        vz: Math.sin(a) * spd,
        size: randRange(0.14, 0.26),
        gravity: 0.5,
        drag: 2.0,
        age: 0,
        maxAge: randRange(0.6, 1.1),
        color: [0.06, 0.06, 0.10, 0.92],
        fullBright: false,
        rotY: Math.random() * TWO_PI,
        rotX: 0,
        spin: randRange(-3, 3),
        bounce: 0
      });
    }
  };

  EntityManager.prototype._raycastList = function (list, origin, dir, maxDist, pad) {
    if (!origin || !dir || !list || !list.length) return null;
    var ox = Array.isArray(origin) ? origin[0] : origin.x;
    var oy = Array.isArray(origin) ? origin[1] : origin.y;
    var oz = Array.isArray(origin) ? origin[2] : origin.z;
    var dx = Array.isArray(dir) ? dir[0] : dir.x;
    var dy = Array.isArray(dir) ? dir[1] : dir.y;
    var dz = Array.isArray(dir) ? dir[2] : dir.z;
    var len = Math.hypot(dx, dy, dz);
    if (len < 1e-6) return null;
    dx /= len; dy /= len; dz /= len;

    var bestDist = typeof maxDist === 'number' ? maxDist : 4.5;
    var bestItem = null;
    var p = typeof pad === 'number' ? pad : 0.12;

    for (var i = 0; i < list.length; i++) {
      var m = list[i];
      if (!m || !m.alive) continue;
      var hw = (typeof m.hw === 'number' ? m.hw : (m.radius || 0.4)) + p;
      var minX = m.x - hw, maxX = m.x + hw;
      var minY = m.y - (typeof m.h === 'number' ? 0.04 : hw);
      var maxY = m.y + (typeof m.h === 'number' ? m.h + 0.08 : hw);
      var minZ = m.z - hw, maxZ = m.z + hw;

      var tmin = 0, tmax = bestDist;
      if (Math.abs(dx) < 1e-8) { if (ox < minX || ox > maxX) continue; }
      else {
        var invX = 1 / dx, tx1 = (minX - ox) * invX, tx2 = (maxX - ox) * invX;
        if (tx1 > tx2) { var tx = tx1; tx1 = tx2; tx2 = tx; }
        if (tx1 > tmin) tmin = tx1;
        if (tx2 < tmax) tmax = tx2;
        if (tmin > tmax) continue;
      }
      if (Math.abs(dy) < 1e-8) { if (oy < minY || oy > maxY) continue; }
      else {
        var invY = 1 / dy, ty1 = (minY - oy) * invY, ty2 = (maxY - oy) * invY;
        if (ty1 > ty2) { var ty = ty1; ty1 = ty2; ty2 = ty; }
        if (ty1 > tmin) tmin = ty1;
        if (ty2 < tmax) tmax = ty2;
        if (tmin > tmax) continue;
      }
      if (Math.abs(dz) < 1e-8) { if (oz < minZ || oz > maxZ) continue; }
      else {
        var invZ = 1 / dz, tz1 = (minZ - oz) * invZ, tz2 = (maxZ - oz) * invZ;
        if (tz1 > tz2) { var tz = tz1; tz1 = tz2; tz2 = tz; }
        if (tz1 > tmin) tmin = tz1;
        if (tz2 < tmax) tmax = tz2;
        if (tmin > tmax) continue;
      }

      if (tmin >= 0 && tmin < bestDist) {
        bestDist = tmin;
        bestItem = m;
      }
    }
    if (!bestItem) return null;
    return { item: bestItem, dist: bestDist, hitPos: [ox + dx * bestDist, oy + dy * bestDist, oz + dz * bestDist] };
  };

  EntityManager.prototype.raycastMob = function (origin, dir, maxDist) {
    var hit = this._raycastList(this.mobs, origin, dir, maxDist, 0.12);
    if (!hit) return null;
    return { mob: hit.item, dist: hit.dist, hitPos: hit.hitPos };
  };

  EntityManager.prototype.raycastCrystal = function (origin, dir, maxDist) {
    var hit = this._raycastList(this.endCrystals, origin, dir, maxDist, 0.2);
    if (!hit) return null;
    return { crystal: hit.item, dist: hit.dist, hitPos: hit.hitPos };
  };

  EntityManager.prototype.raycastBoat = function (origin, dir, maxDist) {
    var hit = this._raycastList(this.boats, origin, dir, maxDist, 0.2);
    if (!hit) return null;
    return { boat: hit.item, dist: hit.dist, hitPos: hit.hitPos };
  };

  EntityManager.prototype.raycastMinecart = function (origin, dir, maxDist) {
    var hit = this._raycastList(this.minecarts, origin, dir, maxDist, 0.2);
    if (!hit) return null;
    return { minecart: hit.item, dist: hit.dist, hitPos: hit.hitPos };
  };

  EntityManager.prototype.raycastProjectile = function (origin, dir, maxDist) {
    var hit = this._raycastList(this.projectiles, origin, dir, maxDist, 0.35);
    if (!hit) return null;
    return { projectile: hit.item, dist: hit.dist, hitPos: hit.hitPos };
  };

  EntityManager.prototype._dropMobLoot = function (mob, includeMountLoot) {
    var I = getItems();
    var B = getBlocks();
    var y = mob.y + 0.5;
    var cooked = mob.fireTimer > 0;
    switch (mob.type) {
      case 'pig':
        this.spawnDrop(mob.x, y, mob.z, cooked ? (I.COOKED_PORK || 131) : (I.RAW_PORK || 130), randInt(1, 3));
        break;
      case 'cow':
        this.spawnDrop(mob.x, y, mob.z, cooked ? (I.COOKED_BEEF || 133) : (I.RAW_BEEF || 132), randInt(1, 3));
        this.spawnDrop(mob.x, y, mob.z, I.LEATHER || 154, randInt(1, 2));
        break;
      case 'sheep':
        if (!mob.sheared) this.spawnDrop(mob.x, y, mob.z, B.WOOL || 42, 1);
        this.spawnDrop(mob.x, y, mob.z, cooked ? (I.COOKED_MUTTON || I.COOKED_PORK || 160) : (I.RAW_MUTTON || I.RAW_PORK || 159), randInt(1, 2));
        break;
      case 'chicken':
        this.spawnDrop(mob.x, y, mob.z, cooked ? (I.COOKED_CHICKEN || 157) : (I.RAW_CHICKEN || 156), 1);
        this.spawnDrop(mob.x, y, mob.z, I.FEATHER || 158, randInt(1, 2));
        break;
      case 'horse':
        this.spawnDrop(mob.x, y, mob.z, I.LEATHER || 154, randInt(1, 2));
        break;
      case 'rabbit':
        this.spawnDrop(mob.x, y, mob.z, cooked ? (I.COOKED_RABBIT || 162) : (I.RAW_RABBIT || 161), 1);
        break;
      case 'squid':
        this.spawnDrop(mob.x, y, mob.z, I.INK_SAC || 174, randInt(1, 3));
        break;
      case 'iron_golem':
        this.spawnDrop(mob.x, y, mob.z, I.IRON_INGOT || 102, randInt(3, 5));
        break;
      case 'zombie':
      case 'baby_zombie':
        this.spawnDrop(mob.x, y, mob.z, I.ROTTEN_FLESH || 163, randInt(1, 2));
        var zr = Math.random();
        if (zr < 0.12) this.spawnDrop(mob.x, y, mob.z, I.CARROT || 180, 1);
        else if (zr < 0.22) this.spawnDrop(mob.x, y, mob.z, I.IRON_INGOT || 102, 1);
        break;
      case 'chicken_jockey':
        this.spawnDrop(mob.x, y, mob.z, I.ROTTEN_FLESH || 163, randInt(1, 2));
        if (includeMountLoot) {
          this.spawnDrop(mob.x, y, mob.z, cooked ? (I.COOKED_CHICKEN || 157) : (I.RAW_CHICKEN || 156), 1);
          this.spawnDrop(mob.x, y, mob.z, I.FEATHER || 158, randInt(1, 2));
        }
        break;
      case 'skeleton':
        this.spawnDrop(mob.x, y, mob.z, I.ARROW || 137, randInt(1, 2));
        this.spawnDrop(mob.x, y, mob.z, I.BONE || 164, randInt(1, 2));
        break;
      case 'spider':
        this.spawnDrop(mob.x, y, mob.z, I.STRING || 165, randInt(1, 2));
        if (Math.random() < 0.5) this.spawnDrop(mob.x, y, mob.z, I.SPIDER_EYE || 306, 1);
        break;
      case 'creeper':
        this.spawnDrop(mob.x, y, mob.z, I.GUNPOWDER || 166, randInt(1, 2));
        break;
      case 'enderman':
        this.spawnDrop(mob.x, y, mob.z, I.ENDER_PEARL || 167, 1);
        break;
      case 'slime':
        if (mob.size <= 1) this.spawnDrop(mob.x, y, mob.z, I.SLIMEBALL || 168, randInt(1, 2));
        break;
      case 'witch':
        var wr = Math.random();
        if (wr < 0.35) this.spawnDrop(mob.x, y, mob.z, I.REDSTONE || 104, randInt(1, 2));
        else if (wr < 0.65) this.spawnDrop(mob.x, y, mob.z, I.GUNPOWDER || 166, randInt(1, 2));
        else if (wr < 0.85) this.spawnDrop(mob.x, y, mob.z, I.SPIDER_EYE || 306, 1);
        else this.spawnDrop(mob.x, y, mob.z, B.GLOWSTONE || 47, 1);
        if (Math.random() < 0.30) this.spawnDrop(mob.x, y, mob.z, I.SPIDER_EYE || 306, 1);
        break;
      case 'ghast':
        this.spawnDrop(mob.x, y, mob.z, I.GHAST_TEAR || 172, 1);
        this.spawnDrop(mob.x, y, mob.z, I.GUNPOWDER || 166, randInt(1, 2));
        break;
      case 'zombified_piglin':
        this.spawnDrop(mob.x, y, mob.z, I.ROTTEN_FLESH || 163, 1);
        if (Math.random() < 0.65) this.spawnDrop(mob.x, y, mob.z, I.GOLD_INGOT || 103, 1);
        if (Math.random() < 0.16) this.spawnDrop(mob.x, y, mob.z, I.GOLD_SWORD || 182, 1);
        break;
      case 'blaze':
        this.spawnDrop(mob.x, y, mob.z, I.BLAZE_ROD || 169, randInt(1, 2));
        break;
      case 'magma_cube':
        if (mob.size <= 1) this.spawnDrop(mob.x, y, mob.z, I.MAGMA_CREAM || 173, 1);
        break;
      case 'wither_skeleton':
        this.spawnDrop(mob.x, y, mob.z, I.COAL || 101, randInt(1, 2));
        this.spawnDrop(mob.x, y, mob.z, I.BONE || 164, randInt(1, 2));
        if (Math.random() < 0.15) this.spawnDrop(mob.x, y, mob.z, I.WITHER_SKELETON_SKULL || 301, 1);
        break;
      case 'wither':
        this.spawnDrop(mob.x, y, mob.z, I.NETHER_STAR || 320, 1);
        break;
      case 'warden':
        this.spawnDrop(mob.x, y, mob.z, B.SCULK_CATALYST || 189, 1);
        this.spawnDrop(mob.x, y, mob.z, B.SCULK || 253, randInt(2, 4));
        this.spawnDrop(mob.x, y, mob.z, I.ECHO_SHARD || 350, randInt(2, 4));
        break;
      case 'ender_dragon':
        break;
      default:
        break;
    }
  };

  EntityManager.prototype._alertNearbyPack = function (type, x, y, z, radius) {
    for (var i = 0; i < this.mobs.length; i++) {
      var o = this.mobs[i];
      if (!o.alive || o.type !== type || o.tamed) continue;
      if (Math.hypot(o.x - x, o.y - y, o.z - z) <= radius) {
        o.angry = true;
        o.provoked = true;
      }
    }
  };

  EntityManager.prototype._teleportEnderman = function (mob, world, targetX, targetZ, minRad, maxRad) {
    var baseX = typeof targetX === 'number' ? targetX : mob.x;
    var baseZ = typeof targetZ === 'number' ? targetZ : mob.z;
    var rMin = typeof minRad === 'number' ? minRad : 4;
    var rMax = typeof maxRad === 'number' ? maxRad : 14;
    for (var t = 0; t < 10; t++) {
      var ang = Math.random() * TWO_PI;
      var rad = randRange(rMin, rMax);
      var tx = Math.floor(baseX + Math.cos(ang) * rad);
      var tz = Math.floor(baseZ + Math.sin(ang) * rad);
      var ty = this._findSurfaceY(world, tx, tz, Math.min(120, Math.floor(mob.y) + 12), Math.max(4, Math.floor(mob.y) - 12));
      if (ty < 0) continue;
      if (!isSolidBlock(world, tx, ty + 2, tz)) {
        for (var p = 0; p < 8; p++) {
          this.spawnPortalParticle(mob.x + randRange(-0.4, 0.4), mob.y + randRange(0.3, 2.5), mob.z + randRange(-0.4, 0.4));
        }
        mob.x = tx + 0.5;
        mob.y = ty;
        mob.z = tz + 0.5;
        mob.vx = 0;
        mob.vy = 0;
        mob.vz = 0;
        mob.teleportCooldown = 2.6;
        for (var p2 = 0; p2 < 8; p2++) {
          this.spawnPortalParticle(mob.x + randRange(-0.4, 0.4), mob.y + randRange(0.3, 2.5), mob.z + randRange(-0.4, 0.4));
        }
        return true;
      }
    }
    return false;
  };

  EntityManager.prototype._spawnEndExitPortal = function (world) {
    if (!world || typeof world.setBlock !== 'function') return;
    var B = getBlocks();
    var bedrock = B.BEDROCK || 11;
    var endPortal = B.END_PORTAL || 62;
    var dragonEgg = B.DRAGON_EGG || 73;
    var py = this._findSurfaceY(world, 0, 0, 100, 32);
    if (py < 0) py = 60;
    // Bedrock basin rim & End Portal fill
    for (var dz = -2; dz <= 2; dz++) {
      for (var dx = -2; dx <= 2; dx++) {
        var d2 = dx * dx + dz * dz;
        if (d2 > 5) continue;
        world.setBlock(dx, py - 1, dz, bedrock, 0);
        if (d2 <= 2 && !(dx === 0 && dz === 0)) {
          world.setBlock(dx, py, dz, endPortal, 0);
        } else if (d2 > 2) {
          world.setBlock(dx, py, dz, bedrock, 0);
        }
      }
    }
    // Center bedrock pillar + Dragon Egg trophy on top
    for (var h = 0; h <= 3; h++) {
      world.setBlock(0, py + h, 0, bedrock, 0);
    }
    world.setBlock(0, py + 4, 0, dragonEgg, 0);
  };

  EntityManager.prototype.dismountJockey = function (mob, killMount) {
    if (!mob || mob.type !== 'chicken_jockey' || !mob.hasMount) return null;
    mob.hasMount = false;
    if (killMount) return null;
    var chick = this.spawnMob('chicken', mob.x, mob.y, mob.z, { yaw: mob.yaw });
    chick.hurtCooldown = 0.35;
    chick.panicTimer = 3.2;
    mob.dismountedChicken = chick;
    return chick;
  };

  EntityManager.prototype.destroyEndCrystal = function (crystal, player, audio) {
    if (!crystal || !crystal.alive) return false;
    crystal.alive = false;
    var snd = getAudio(audio, this.audio);
    callAudioAt(snd, 'playCrystalBreak', crystal.x, crystal.y, crystal.z, { maxDist: 64 });
    this.triggerExplosion(this.world, crystal.x, crystal.y + 0.5, crystal.z, 3.0, player, snd);

    // Stun & damage Ender Dragon if it was healing from this crystal or nearby
    for (var i = 0; i < this.mobs.length; i++) {
      var m = this.mobs[i];
      if (m.type === 'ender_dragon' && m.alive) {
        var wasHealing = (m.healingCrystal === crystal);
        var dist = Math.hypot(m.x - crystal.x, m.y - crystal.y, m.z - crystal.z);
        if (wasHealing || dist < 40) {
          m.healingCrystal = null;
          m.dragonPhase = 'stunned';
          m.stunTimer = 2.6;
          m.hurtCooldown = 0;
          this.damageMob(m, 10, null, snd);
          callAudioAt(snd, 'playDragonRoar', m.x, m.y, m.z, { maxDist: 80 });
        }
      }
    }
    return true;
  };

  EntityManager.prototype.damageBoat = function (boat, dmg, audio) {
    if (!boat || !boat.alive) return false;
    boat.hp -= (typeof dmg === 'number' ? dmg : 10);
    var snd = getAudio(audio, this.audio);
    callAudioAt(snd, 'playHit', boat.x, boat.y, boat.z);
    if (boat.hp <= 0) {
      boat.alive = false;
      if (boat.rider && boat.rider.ridingBoat === boat) {
        boat.rider.ridingBoat = null;
      }
      boat.rider = null;
      var I = getItems();
      this.spawnDrop(boat.x, boat.y + 0.4, boat.z, I.OAK_BOAT || 188, 1);
      return true;
    }
    return false;
  };

  EntityManager.prototype.mountBoat = function (boat, player) {
    if (!boat || !boat.alive || !player) return false;
    if (boat.rider && boat.rider !== player) return false;
    boat.rider = player;
    player.ridingBoat = boat;
    if (Array.isArray(player.pos)) {
      player.pos[0] = boat.x;
      player.pos[1] = boat.y + 0.35;
      player.pos[2] = boat.z;
    }
    return true;
  };

  EntityManager.prototype.dismountBoat = function (boat, player) {
    var target = boat || (player && player.ridingBoat);
    if (!target) return false;
    if (target.rider && target.rider.ridingBoat === target) {
      target.rider.ridingBoat = null;
    }
    if (player && player.ridingBoat === target) {
      player.ridingBoat = null;
    }
    target.rider = null;
    return true;
  };

  EntityManager.prototype.getNearestBoat = function (x, y, z, maxDist) {
    var best = null;
    var bestD = typeof maxDist === 'number' ? maxDist : 3.5;
    for (var i = 0; i < this.boats.length; i++) {
      var b = this.boats[i];
      if (!b.alive) continue;
      var d = Math.hypot(b.x - x, b.y - y, b.z - z);
      if (d < bestD) { bestD = d; best = b; }
    }
    return best;
  };

  EntityManager.prototype.damageMinecart = function (cart, dmg, audio) {
    if (!cart || !cart.alive) return false;
    cart.hp -= (typeof dmg === 'number' ? dmg : 6);
    var snd = getAudio(audio, this.audio);
    callAudioAt(snd, 'playHit', cart.x, cart.y, cart.z);
    if (cart.hp <= 0) {
      cart.alive = false;
      if (cart.rider && cart.rider.ridingMinecart === cart) {
        cart.rider.ridingMinecart = null;
      }
      cart.rider = null;
      var I = getItems();
      this.spawnDrop(cart.x, cart.y + 0.4, cart.z, I.MINECART || 321, 1);
      return true;
    }
    return false;
  };

  EntityManager.prototype.mountMinecart = function (cart, player) {
    if (!cart || !cart.alive || !player) return false;
    if (cart.rider && cart.rider !== player) return false;
    cart.rider = player;
    player.ridingMinecart = cart;
    if (Array.isArray(player.pos)) {
      player.pos[0] = cart.x;
      player.pos[1] = cart.y + 0.35;
      player.pos[2] = cart.z;
    }
    return true;
  };

  EntityManager.prototype.dismountMinecart = function (cart, player) {
    var target = cart || (player && player.ridingMinecart);
    if (!target) return false;
    if (target.rider && target.rider.ridingMinecart === target) {
      target.rider.ridingMinecart = null;
    }
    if (player && player.ridingMinecart === target) {
      player.ridingMinecart = null;
    }
    target.rider = null;
    return true;
  };

  EntityManager.prototype.getNearestMinecart = function (x, y, z, maxDist) {
    var best = null;
    var bestD = typeof maxDist === 'number' ? maxDist : 3.5;
    for (var i = 0; i < this.minecarts.length; i++) {
      var c = this.minecarts[i];
      if (!c.alive) continue;
      var d = Math.hypot(c.x - x, c.y - y, c.z - z);
      if (d < bestD) { bestD = d; best = c; }
    }
    return best;
  };

  EntityManager.prototype.interactMob = function (mob, player, itemId, audio, opts) {
    if (!mob || !mob.alive) return null;
    var I = getItems();
    var snd = getAudio(audio, this.audio);

    // 0. Name Tag custom naming (sets persistent mob.customName, prevents despawning)
    if (itemId === (I.NAME_TAG || 333) && mob.type !== 'ender_dragon') {
      var tagName = (opts && typeof opts.customName === 'string') ? opts.customName : null;
      if (!tagName && opts && opts.slot && typeof opts.slot.customName === 'string') {
        tagName = opts.slot.customName;
      }
      if (!tagName && player && player.inventory) {
        var inv = player.inventory;
        var heldSlot = typeof inv.getSelected === 'function'
          ? inv.getSelected()
          : (Array.isArray(inv.slots) ? inv.slots[player.selectedSlot || inv.selected || 0] : null);
        if (heldSlot && typeof heldSlot.customName === 'string') {
          tagName = heldSlot.customName;
        }
      }
      if (tagName && this.nameMob(mob, tagName)) {
        this.spawnHeartParticles(mob.x, mob.y + mob.h, mob.z, 3);
        return { action: 'named', consumed: true, mob: mob, customName: mob.customName };
      }
    }

    // 0b. Milking a Cow with an empty Bucket
    if (mob.type === 'cow' && !mob.isBaby && itemId === (I.BUCKET || 139)) {
      callAudio(snd, 'playDrink');
      return { action: 'milk', consumed: false, replaceWith: I.MILK_BUCKET || 319, mob: mob };
    }

    // 1. Villager trading
    if (mob.type === 'villager') {
      if (!Array.isArray(mob.trades) || mob.trades.length === 0) {
        mob.trades = getVillagerTrades(mob);
      }
      playMobSfx(snd, 'villager', 'ambient', mob.x, mob.y + 1.5, mob.z);
      this._emitEntityEvent('villager_hmm', { mobId: mob.id, profession: mob.profession, x: mob.x, y: mob.y, z: mob.z, reason: 'trade' });
      return { action: 'trade', consumed: false, mob: mob, profession: mob.profession, trades: mob.trades };
    }

    // 2. Wolf taming, healing/breeding, and sit toggle
    if (mob.type === 'wolf') {
      var boneId = I.BONE || 164;
      if (!mob.tamed && (itemId === boneId || itemId === 155 || itemId === 164)) {
        mob.tamed = true;
        mob.angry = false;
        mob.provoked = false;
        mob.passive = true;
        mob.owner = player || null;
        mob.maxHp = 20;
        mob.hp = 20;
        mob.sitting = false;
        this.spawnHeartParticles(mob.x, mob.y + mob.h, mob.z, 8);
        callAudioAt(snd, 'playBreedHearts', mob.x, mob.y + mob.h, mob.z);
        emitAdvancement('tame_wolf', { type: 'wolf' });
        return { action: 'tamed', consumed: true, mob: mob };
      }
      if (mob.tamed) {
        if (isMeatItem(itemId)) {
          if (mob.hp < mob.maxHp) {
            mob.hp = Math.min(mob.maxHp, mob.hp + 4);
            this.spawnHeartParticles(mob.x, mob.y + mob.h, mob.z, 4);
            callAudioAt(snd, 'playBreedHearts', mob.x, mob.y + mob.h, mob.z);
            return { action: 'healed', consumed: true, mob: mob };
          }
          if (!mob.isBaby && mob.breedCooldown <= 0) {
            mob.loveTimer = 25.0;
            this.spawnHeartParticles(mob.x, mob.y + mob.h, mob.z, 7);
            callAudioAt(snd, 'playBreedHearts', mob.x, mob.y + mob.h, mob.z);
            return { action: 'breed', consumed: true, mob: mob };
          }
        }
        mob.sitting = !mob.sitting;
        return { action: 'sit', sitting: mob.sitting, consumed: false, mob: mob };
      }
    }

    // 3. Animal breeding (Pig: Carrot, Cow/Sheep: Wheat, Chicken: Wheat Seeds, Rabbit: Carrot)
    var spec = MOB_SPECS[mob.type];
    if (spec && spec.breedItem && !mob.isBaby && mob.breedCooldown <= 0) {
      var reqId = I[spec.breedItem];
      if (reqId && itemId === reqId) {
        mob.loveTimer = 25.0;
        this.spawnHeartParticles(mob.x, mob.y + mob.h, mob.z, 7);
        callAudioAt(snd, 'playBreedHearts', mob.x, mob.y + mob.h, mob.z);
        return { action: 'breed', consumed: true, mob: mob };
      }
    }

    return null;
  };

  EntityManager.prototype.executeTrade = function (villager, tradeIndex, player, audio) {
    if (!villager || villager.type !== 'villager' || !Array.isArray(villager.trades)) return false;
    var trade = villager.trades[tradeIndex];
    if (!trade || trade.uses >= trade.maxUses || !player || !player.inventory) return false;
    var inv = player.inventory;
    var slots = Array.isArray(inv.slots) ? inv.slots : (Array.isArray(inv) ? inv : null);
    if (!slots) return false;
    var have = countItemInSlots(slots, trade.give.id);
    var snd = getAudio(audio, this.audio);
    if (have < trade.give.count) {
      callAudio(snd, 'playVillagerTrade', false);
      return false;
    }
    // Consume input items
    var rem = trade.give.count;
    for (var i = 0; i < slots.length && rem > 0; i++) {
      var s = slots[i];
      if (s && s.id === trade.give.id && s.count > 0) {
        var take = Math.min(rem, s.count);
        s.count -= take;
        rem -= take;
        if (s.count <= 0) slots[i] = null;
      }
    }
    // Give output item (preserve enchants if present)
    if (trade.receive.enchants) {
      var placed = false;
      for (var j = 0; j < slots.length; j++) {
        if (!slots[j] || slots[j].count <= 0) {
          slots[j] = {
            id: trade.receive.id,
            count: trade.receive.count || 1,
            enchants: Object.assign({}, trade.receive.enchants)
          };
          placed = true;
          break;
        }
      }
      if (!placed) this.spawnDrop(villager.x, villager.y + 1.0, villager.z, trade.receive.id, trade.receive.count || 1);
    } else {
      var added = addToPlayerInventory(player, trade.receive.id, trade.receive.count || 1);
      if (added < (trade.receive.count || 1)) {
        this.spawnDrop(villager.x, villager.y + 1.0, villager.z, trade.receive.id, (trade.receive.count || 1) - added);
      }
    }
    trade.uses++;
    this.spawnXP(villager.x, villager.y + 1.1, villager.z, randInt(2, 4));
    this.spawnHeartParticles(villager.x, villager.y + 1.9, villager.z, 4);
    callAudio(snd, 'playVillagerTrade', true);
    emitAdvancement('trade_villager', { tradeIndex: tradeIndex });
    return true;
  };

  EntityManager.prototype.ensureEndArenaEntities = function (world) {
    if (!world || world.dimension !== 'end') return;
    if (this._endInitialized) return;
    this._endInitialized = true;
    if (world.dragonDefeated || this.dragonDefeated) return;

    var hasDragon = false;
    for (var i = 0; i < this.mobs.length; i++) {
      if (this.mobs[i].type === 'ender_dragon' && this.mobs[i].alive) {
        hasDragon = true;
        break;
      }
    }
    if (!hasDragon) {
      this.spawnMob('ender_dragon', 0, 82, -24);
    }

    if (this.endCrystals.length === 0) {
      var B = getBlocks();
      var obsId = B.OBSIDIAN || 45;
      var pillars = Array.isArray(world.endPillars) ? world.endPillars : null;
      if (pillars && pillars.length > 0) {
        for (var p = 0; p < pillars.length; p++) {
          var pl = pillars[p];
          this.spawnEndCrystal(pl.x + 0.5, (pl.topY || 74) + 1.0, pl.z + 0.5);
        }
      } else {
        // Discover obsidian pillars around the standard ring (radius 26..36)
        var pillarCount = 8;
        for (var k = 0; k < pillarCount; k++) {
          var ang = (k / pillarCount) * TWO_PI;
          var px = Math.round(Math.cos(ang) * 30);
          var pz = Math.round(Math.sin(ang) * 30);
          var topY = 74 + (k % 3) * 4;
          if (typeof world.getBlock === 'function') {
            for (var y = 112; y >= 50; y--) {
              if (world.getBlock(px, y, pz) === obsId) {
                topY = y + 1;
                break;
              }
            }
          }
          this.spawnEndCrystal(px + 0.5, topY, pz + 0.5);
        }
      }
    }
  };

  EntityManager.prototype.damageMob = function (mob, dmg, knockDir, audio, opts) {
    if (!mob) return false;
    // Allow attacking EndCrystal, Boat, or Minecart via damageMob safely
    if (mob.type === 'end_crystal') {
      return this.destroyEndCrystal(mob, opts && opts.attacker, audio);
    }
    if (mob.type === 'oak_boat') {
      return this.damageBoat(mob, dmg, audio);
    }
    if (mob.type === 'minecart') {
      return this.damageMinecart(mob, dmg, audio);
    }
    if (!mob.alive || dmg <= 0) return false;
    if (mob.hurtCooldown > 0) return false;

    var snd = getAudio(audio, this.audio);
    var o = opts || {};

    // Wither invulnerable charging phase & Wither Armor arrow immunity (< 50% HP)
    if (mob.type === 'wither') {
      if (mob.invulnerable || mob.chargeTimer > 0) return false;
      var fromArrow = !!(o.isArrow || o.projectile === 'arrow' || o.source === 'arrow');
      if (fromArrow && (mob.witherArmor || mob.hp <= mob.maxHp * 0.5)) {
        return false;
      }
    }

    mob.hp -= dmg;
    mob.hurtFlash = 1.0;
    mob.hurtCooldown = 0.25;
    if (mob.type === 'wither' && mob.hp > 0 && mob.hp <= mob.maxHp * 0.5) {
      mob.witherArmor = true;
    }

    // Provoke neutral mobs & pack alerts
    mob.provoked = true;
    if (mob.type === 'wolf' && !mob.tamed) {
      mob.angry = true;
      this._alertNearbyPack('wolf', mob.x, mob.y, mob.z, 16);
    } else if (mob.type === 'zombified_piglin') {
      mob.angry = true;
      this._alertNearbyPack('zombified_piglin', mob.x, mob.y, mob.z, 24);
    } else if (mob.type === 'enderman') {
      mob.angry = true;
      mob.screaming = true;
    } else if (mob.type === 'iron_golem' && o.fromPlayer !== false) {
      mob.angry = true;
    } else if (mob.type === 'squid') {
      this.spawnInkParticles(mob.x, mob.y + 0.4, mob.z);
    }

    // Notify tamed wolves to defend against the attacked hostile mob
    if (!mob.passive && o.attacker && o.attacker.pos) {
      for (var w = 0; w < this.mobs.length; w++) {
        var wolf = this.mobs[w];
        if (wolf.alive && wolf.type === 'wolf' && wolf.tamed && !wolf.sitting) {
          wolf.targetMob = mob;
        }
      }
    }

    var kbScale = 1.0 - (mob.knockbackResist || 0);
    if (knockDir && kbScale > 0) {
      var kx = Array.isArray(knockDir) ? knockDir[0] : (knockDir.x || 0);
      var ky = Array.isArray(knockDir) ? (knockDir[1] || 0) : (knockDir.y || 0);
      var kz = Array.isArray(knockDir) ? knockDir[2] : (knockDir.z || 0);
      var klen = Math.hypot(kx, kz);
      if (klen > 1e-4) {
        kx /= klen;
        kz /= klen;
      }
      var kbForce = (o.knockbackMul || 1.0) * 6.8 * kbScale;
      mob.vx += kx * kbForce;
      mob.vz += kz * kbForce;
      mob.vy = Math.max(mob.vy, Math.max(5.2 * kbScale, ky));
      mob.onGround = false;

      if (mob.passive && !mob.neutral) {
        mob.panicTimer = 4.2;
        mob.targetYaw = Math.atan2(kx, -kz);
      }
    } else if (mob.passive && !mob.neutral) {
      mob.panicTimer = 4.2;
      mob.targetYaw = Math.random() * TWO_PI;
    }

    if (o.crit) {
      this.spawnCritParticles(mob.x, mob.y + mob.h * 0.65, mob.z, 12);
      callAudio(snd, 'playCrit');
    }

    if (mob.hp <= 0) {
      mob.hp = 0;
      mob.alive = false;
      mob.dying = true;
      mob.deathTimer = 0.001;
      mob.deathProgress = 0;
      mob.hurtFlash = 1.0;

      playMobSfx(snd, mob.type, 'death', mob.x, mob.y + mob.h * 0.5, mob.z);
      this.spawnDeathPoof(mob.x, mob.y + mob.h * 0.5, mob.z);

      // Chicken Jockey: dismount live Chicken (or drop both if killed by explosion/lava)
      var includeMountLoot = !!o.killBoth || mob.fireTimer > 0;
      if (mob.type === 'chicken_jockey') {
        this.dismountJockey(mob, includeMountLoot);
      }

      // Slime / Magma Cube death split (size 3 -> 2x size 2, size 2 -> 2x size 1)
      if (mob.splitter && mob.size > 1) {
        var childSize = mob.size - 1;
        for (var s = 0; s < 2; s++) {
          var sa = Math.random() * TWO_PI;
          var child = this.spawnMob(mob.type, mob.x + Math.cos(sa) * 0.45, mob.y + 0.1, mob.z + Math.sin(sa) * 0.45, { size: childSize });
          child.vx = Math.cos(sa) * 3.2;
          child.vy = 4.2;
          child.vz = Math.sin(sa) * 3.2;
          child.hurtCooldown = 0.35;
        }
      }

      this._dropMobLoot(mob, includeMountLoot);

      // Skeleton arrow kills a Creeper -> drop a random Music Disc (342..347)!
      if (mob.type === 'creeper' && (o.killerType === 'skeleton' || o.killedBy === 'skeleton')) {
        var I = getItems();
        var discs = [
          I.DISC_CAT || 342,
          I.DISC_BLOCKS || 343,
          I.DISC_CHIRP || 344,
          I.DISC_MALL || 345,
          I.DISC_PIGSTEP || 346,
          I.DISC_MELLOHI || 347
        ];
        var discId = discs[Math.floor(Math.random() * discs.length)];
        this.spawnDrop(mob.x, mob.y + 0.5, mob.z, discId, 1);
      }

      // XP reward
      var spec = MOB_SPECS[mob.type];
      var xpRange = (spec && spec.xp) ? spec.xp : (mob.passive ? [2, 3] : [5, 5]);
      var xpAmount = randInt(xpRange[0], xpRange[1]);

      // Ender Dragon boss death finale!
      if (mob.type === 'ender_dragon') {
        mob.dragonPhase = 'dying';
        this.dragonDefeated = true;
        if (this.world) this.world.dragonDefeated = true;
        callAudioAt(snd, 'playDragonDeath', mob.x, mob.y, mob.z, { maxDist: 128 });
        this.spawnExplosion(mob.x, mob.y + 1.0, mob.z);
        this.spawnDragonBreath(mob.x, mob.y + 1.0, mob.z, 18);
        // Massive XP fountain
        for (var xk = 0; xk < 16; xk++) {
          this.spawnXP(mob.x + randRange(-2.5, 2.5), mob.y + randRange(0.5, 2.5), mob.z + randRange(-2.5, 2.5), 10);
        }
        this._spawnEndExitPortal(this.world);
        emitAdvancement('mob_kill', { type: 'ender_dragon', weapon: o.isArrow ? 'bow' : (o.weapon || null), byBow: !!o.isArrow });
      } else if (mob.type === 'wither') {
        callAudio(snd, 'playWitherDeath');
        this.spawnExplosion(mob.x, mob.y + 1.5, mob.z);
        // Massive XP shower
        for (var wk = 0; wk < 12; wk++) {
          this.spawnXP(mob.x + randRange(-2.0, 2.0), mob.y + randRange(0.5, 2.2), mob.z + randRange(-2.0, 2.0), 5);
        }
        emitAdvancement('mob_kill', { type: 'wither', weapon: o.isArrow ? 'bow' : (o.weapon || null), byBow: !!o.isArrow });
      } else {
        if (xpAmount > 0) {
          this.spawnXP(mob.x, mob.y + 0.45, mob.z, xpAmount);
        }
        if (o.fromPlayer !== false) {
          emitAdvancement('mob_kill', {
            type: mob.type,
            passive: !!mob.passive,
            weapon: o.isArrow ? 'bow' : (o.weapon || null),
            byBow: !!o.isArrow
          });
        }
      }
    } else {
      playMobSfx(snd, mob.type, 'hurt', mob.x, mob.y + mob.h * 0.5, mob.z);
      callAudio(snd, 'playHit');
    }
    return true;
  };

  EntityManager.prototype.triggerExplosion = function (world, x, y, z, radius, player, audio, opts) {
    var rad = radius || 4.0;
    var snd = getAudio(audio, this.audio);
    var exOpts = opts || {};
    var ignoreMob = exOpts.ignoreMob || null;
    var breakHardBlocks = !!exOpts.breakHardBlocks;

    if (!breakHardBlocks && world && typeof world.explode === 'function') {
      world.explode(x, y, z, rad, this);
    } else if (world && typeof world.setBlock === 'function' && typeof world.getBlock === 'function') {
      // Built-in crater fallback if world doesn't implement explode() (or blue Wither skull block-breaking blast)
      var B = getBlocks();
      var rCeil = Math.ceil(rad);
      var r2 = rad * rad;
      var cx = Math.floor(x);
      var cy = Math.floor(y);
      var cz = Math.floor(z);
      for (var dy = -rCeil; dy <= rCeil; dy++) {
        for (var dz = -rCeil; dz <= rCeil; dz++) {
          for (var dx = -rCeil; dx <= rCeil; dx++) {
            var d2 = dx * dx + dy * dy + dz * dz;
            if (d2 > r2 * randRange(0.72, 1.05)) continue;
            var bx = cx + dx, by = cy + dy, bz = cz + dz;
            if (by <= 1) continue;
            var bid = world.getBlock(bx, by, bz);
            if (!bid || bid === B.BEDROCK || bid === B.WATER || bid === B.LAVA || bid === B.END_PORTAL_FRAME || bid === B.END_PORTAL) continue;
            if (!breakHardBlocks && bid === B.OBSIDIAN) continue;
            world.setBlock(bx, by, bz, B.AIR, { recordMod: true });
            if (bid === B.TNT) {
              this.spawnTNT(bx + 0.5, by + 0.1, bz + 0.5, randRange(0.55, 1.15));
            } else if (Math.random() < 0.25) {
              var dropId = bid;
              if (MC.Registry && typeof MC.Registry.getBlockInfo === 'function') {
                var info = MC.Registry.getBlockInfo(bid);
                if (info) dropId = info.drop;
              }
              if (dropId > 0) {
                this.spawnDrop(bx + 0.5, by + 0.5, bz + 0.5, dropId, 1);
              }
            }
          }
        }
      }
    }

    this.spawnExplosion(x, y, z);
    callAudioAt(snd, 'playExplosion', x, y, z, { maxDist: 64 });

    // Radial damage & blast knockback to player
    var dmgRad = rad * 1.65;
    var pPos = getPlayerPos(player);
    if (pPos && isPlayerTargetable(player)) {
      var pdx = pPos[0] - x;
      var pdy = (pPos[1] + 0.9) - y;
      var pdz = pPos[2] - z;
      var pDist = Math.hypot(pdx, pdy, pdz);
      if (pDist < dmgRad) {
        var falloff = 1 - pDist / dmgRad;
        var pDmg = Math.max(1, Math.round(falloff * falloff * 18));
        var invD = pDist > 0.01 ? 1 / pDist : 0;
        applyPlayerDamage(player, pDmg, [pdx * invD * 1.4, 0.8, pdz * invD * 1.4], snd, 'explosion');
      }
    }

    // Radial damage to nearby mobs
    for (var i = 0; i < this.mobs.length; i++) {
      var m = this.mobs[i];
      if (!m.alive || m === ignoreMob) continue;
      var mdx = m.x - x;
      var mdy = (m.y + m.h * 0.5) - y;
      var mdz = m.z - z;
      var mDist = Math.hypot(mdx, mdy, mdz);
      if (mDist < dmgRad) {
        var mFalloff = 1 - mDist / dmgRad;
        var mDmg = Math.max(1, Math.round(mFalloff * mFalloff * 20));
        var invM = mDist > 0.01 ? 1 / mDist : 0;
        m.hurtCooldown = 0;
        this.damageMob(m, mDmg, [mdx * invM * 1.4, 0, mdz * invM * 1.4], snd, { killBoth: true });
      }
    }

    // Chain-destroy nearby End Crystals
    for (var c = 0; c < this.endCrystals.length; c++) {
      var cr = this.endCrystals[c];
      if (!cr.alive) continue;
      if (Math.hypot(cr.x - x, cr.y - y, cr.z - z) < dmgRad) {
        this.destroyEndCrystal(cr, player, snd);
      }
    }
  };

  EntityManager.prototype._findSurfaceY = function (world, wx, wz, startY, minY) {
    var top = Math.min(124, Math.floor(startY));
    var bot = Math.max(2, Math.floor(minY));
    for (var y = top; y >= bot; y--) {
      if (isSolidBlock(world, wx, y - 1, wz) &&
          !isSolidBlock(world, wx, y, wz) &&
          !isSolidBlock(world, wx, y + 1, wz) &&
          !isWaterBlock(world, wx, y, wz) &&
          !isLavaBlock(world, wx, y, wz) &&
          !isLavaBlock(world, wx, y - 1, wz)) {
        return y;
      }
    }
    return -1;
  };

  EntityManager.prototype._pickOverworldPassive = function (world, wx, wz) {
    var biome = (world && typeof world.getBiomeAt === 'function') ? world.getBiomeAt(wx, wz) : -1;
    var BM = MC.BIOMES || {};
    var r = Math.random();
    if (biome === BM.DESERT || biome === (BM.BADLANDS !== undefined ? BM.BADLANDS : 14)) return 'rabbit';
    if (biome === BM.TAIGA) return r < 0.42 ? 'wolf' : (r < 0.72 ? 'rabbit' : 'sheep');
    if (biome === (BM.SAVANNA !== undefined ? BM.SAVANNA : 13)) {
      if (r < 0.24) return 'horse';
      if (r < 0.46) return 'cow';
      if (r < 0.68) return 'sheep';
      if (r < 0.84) return 'pig';
      return 'chicken';
    }
    if (biome === (BM.CHERRY_GROVE !== undefined ? BM.CHERRY_GROVE : 15)) {
      if (r < 0.35) return 'pig';
      if (r < 0.68) return 'sheep';
      return 'rabbit';
    }
    if (biome === (BM.JUNGLE !== undefined ? BM.JUNGLE : 11)) {
      if (r < 0.40) return 'chicken';
      if (r < 0.65) return 'pig';
      if (r < 0.85) return 'cow';
      return 'sheep';
    }
    if (biome === (BM.SWAMP !== undefined ? BM.SWAMP : 12)) {
      if (r < 0.30) return 'pig';
      if (r < 0.55) return 'chicken';
      if (r < 0.80) return 'cow';
      return 'sheep';
    }
    if (biome === BM.FOREST || biome === BM.BIRCH_FOREST) {
      if (r < 0.22) return 'wolf';
      if (r < 0.42) return 'pig';
      if (r < 0.62) return 'cow';
      if (r < 0.82) return 'chicken';
      return 'sheep';
    }
    if (biome === BM.PLAINS) {
      if (r < 0.16) return 'horse';
      if (r < 0.34) return 'cow';
      if (r < 0.52) return 'sheep';
      if (r < 0.70) return 'pig';
      if (r < 0.88) return 'chicken';
      return 'rabbit';
    }
    return PASSIVE_TYPES[Math.floor(Math.random() * PASSIVE_TYPES.length)];
  };

  EntityManager.prototype._pickOverworldHostile = function (wy, world, wx, wz) {
    var biome = (world && typeof world.getBiomeAt === 'function' && typeof wx === 'number') ? world.getBiomeAt(wx, wz) : -1;
    var BM = MC.BIOMES || {};
    var swampId = BM.SWAMP !== undefined ? BM.SWAMP : 12;
    var r = Math.random();

    // Swamp & Witch Hut biome-aware spawns: Slimes & Witches!
    if (biome === swampId) {
      var chunk = (world && typeof world.getChunk === 'function') ? world.getChunk(wx >> 4, wz >> 4) : null;
      var nearWitchHut = !!(chunk && (chunk.hasWitchHut || (Array.isArray(chunk.structures) && chunk.structures.indexOf('witch_hut') !== -1)));
      if (nearWitchHut && r < 0.65) return 'witch';
      if (r < 0.38) return 'slime';
      if (r < 0.62) return 'witch';
    }

    if (r < 0.24) return 'zombie';
    if (r < 0.44) return 'skeleton';
    if (r < 0.60) return 'creeper';
    if (r < 0.76) return 'spider';
    if (r < 0.83) return 'baby_zombie';
    if (r < 0.88) return 'enderman';
    if (r < 0.93) return (wy < 48 || Math.random() < 0.5) ? 'slime' : 'witch';
    if (r < 0.96) return 'witch';
    return 'chicken_jockey'; // rare ~4% night spawn!
  };

  EntityManager.prototype._pickNetherHostile = function (world, wx, wy, wz, groundId) {
    var B = getBlocks();
    var BM = MC.BIOMES || {};
    var biome = (world && typeof world.getBiomeAt === 'function' && typeof wx === 'number') ? world.getBiomeAt(wx, wz) : -1;
    var chunk = (world && typeof world.getChunk === 'function' && typeof wx === 'number') ? world.getChunk(wx >> 4, wz >> 4) : null;
    var r = Math.random();

    // Nether Fortress pads: Blazes & Wither Skeletons!
    var isFortress = (groundId === (B.NETHER_BRICK || 76)) ||
      !!(chunk && (chunk.hasFortress || chunk.fortress || (Array.isArray(chunk.structures) && chunk.structures.indexOf('fortress') !== -1))) ||
      !!(world && typeof world.isInNetherFortress === 'function' && world.isInNetherFortress(wx, wy, wz));
    if (isFortress) {
      if (r < 0.46) return 'wither_skeleton';
      if (r < 0.86) return 'blaze';
      if (r < 0.94) return 'skeleton';
      return 'zombified_piglin';
    }

    // Warped Forest: Endermen frequent!
    var warpedId = BM.WARPED_FOREST !== undefined ? BM.WARPED_FOREST : 17;
    if (biome === warpedId || groundId === (B.WARPED_NYLIUM || 207)) {
      if (r < 0.78) return 'enderman';
      if (r < 0.90) return 'zombified_piglin';
      return 'magma_cube';
    }

    // Crimson Forest: Zombified Piglins!
    var crimsonId = BM.CRIMSON_FOREST !== undefined ? BM.CRIMSON_FOREST : 16;
    if (biome === crimsonId || groundId === (B.CRIMSON_NYLIUM || 202)) {
      if (r < 0.76) return 'zombified_piglin';
      if (r < 0.90) return 'magma_cube';
      return 'ghast';
    }

    // Soul Sand Valley: Skeletons & Ghasts!
    var ssvId = BM.SOUL_SAND_VALLEY !== undefined ? BM.SOUL_SAND_VALLEY : 18;
    if (biome === ssvId || groundId === (B.SOUL_SAND || 78) || groundId === (B.BASALT || 211)) {
      if (r < 0.54) return 'skeleton';
      if (r < 0.88) return 'ghast';
      return 'enderman';
    }

    // Classic Nether Wastes
    if (r < 0.42) return 'zombified_piglin';
    if (r < 0.60) return 'ghast';
    if (r < 0.76) return 'blaze';
    if (r < 0.90) return 'magma_cube';
    return 'skeleton';
  };

  EntityManager.prototype._tryNaturalSpawning = function (world, playerPos, dayTime) {
    if (!world || !playerPos) return;

    var passiveCount = 0;
    var hostileCount = 0;
    var aquaticCount = 0;
    for (var i = 0; i < this.mobs.length; i++) {
      var mb = this.mobs[i];
      if (!mb.alive) continue;
      if (mb.aquatic) aquaticCount++;
      else if (mb.passive) passiveCount++;
      else hostileCount++;
    }

    var B = getBlocks();
    var dim = world.dimension || 'overworld';

    // The End: ensure Ender Dragon + End Crystals, plus Endermen on End Stone
    if (dim === 'end') {
      this.ensureEndArenaEntities(world);
      if (hostileCount < MAX_HOSTILE_MOBS) {
        var endStoneId = B.END_STONE || 60;
        for (var eTry = 0; eTry < 6 && hostileCount < MAX_HOSTILE_MOBS; eTry++) {
          var eAng = Math.random() * TWO_PI;
          var eDist = randRange(16, 42);
          var ex = Math.floor(playerPos[0] + Math.cos(eAng) * eDist);
          var ez = Math.floor(playerPos[2] + Math.sin(eAng) * eDist);
          var ey = this._findSurfaceY(world, ex, ez, Math.min(110, playerPos[1] + 20), Math.max(20, playerPos[1] - 20));
          if (ey < 0) continue;
          var eGround = typeof world.getBlock === 'function' ? world.getBlock(ex, ey - 1, ez) : endStoneId;
          if (eGround !== endStoneId) continue;
          if (isSolidBlock(world, ex, ey + 2, ez)) continue;
          this.spawnMob('enderman', ex + 0.5, ey, ez + 0.5);
          hostileCount++;
        }
      }
      return;
    }

    // Nether spawning: Zombified Piglin, Ghast, Blaze, Magma Cube, Skeleton
    if (dim === 'nether') {
      if (hostileCount < MAX_HOSTILE_MOBS) {
        var netherrackId = B.NETHERRACK || 44;
        for (var nTry = 0; nTry < 8 && hostileCount < MAX_HOSTILE_MOBS; nTry++) {
          var nAngle = Math.random() * TWO_PI;
          var nDist = randRange(16, 46);
          var nx = Math.floor(playerPos[0] + Math.cos(nAngle) * nDist);
          var nz = Math.floor(playerPos[2] + Math.sin(nAngle) * nDist);
          var scanTop = Math.min(118, Math.floor(playerPos[1] + 18));
          var scanBot = Math.max(33, Math.floor(playerPos[1] - 18));
          var ny = this._findSurfaceY(world, nx, nz, scanTop, scanBot);
          if (ny < 0) continue;

          var nGround = typeof world.getBlock === 'function' ? world.getBlock(nx, ny - 1, nz) : netherrackId;
          var validNetherGround = (
            nGround === netherrackId ||
            nGround === (B.SOUL_SAND || 78) ||
            nGround === (B.NETHER_BRICK || 76) ||
            nGround === (B.CRIMSON_NYLIUM || 202) ||
            nGround === (B.WARPED_NYLIUM || 207) ||
            nGround === (B.BASALT || 211)
          );
          if (!validNetherGround) continue;

          var nDist3d = Math.hypot(nx + 0.5 - playerPos[0], ny - playerPos[1], nz + 0.5 - playerPos[2]);
          if (nDist3d < 16 || nDist3d > 52) continue;

          var nType = this._pickNetherHostile(world, nx, ny, nz, nGround);
          var spawnY = nType === 'ghast' ? Math.min(112, ny + randRange(6, 12)) : (nType === 'blaze' ? ny + 1.2 : ny);
          var nOpts = nType === 'magma_cube' ? { size: randInt(1, 3) } : null;
          this.spawnMob(nType, nx + 0.5, spawnY, nz + 0.5, nOpts);
          hostileCount++;
        }
      }
      return;
    }

    var sunY = Math.sin((typeof dayTime === 'number' ? dayTime : 0.25) * TWO_PI);
    var skyScale = clamp((sunY + 0.15) / 0.35, 0.18, 1.0);

    // 1. Passive mob spawning (grassy/sandy daylit surfaces)
    if (passiveCount < MAX_PASSIVE_MOBS && sunY > -0.05) {
      for (var pTry = 0; pTry < 4 && passiveCount < MAX_PASSIVE_MOBS; pTry++) {
        var pAngle = Math.random() * TWO_PI;
        var pDist = randRange(14, 42);
        var px = Math.floor(playerPos[0] + Math.cos(pAngle) * pDist);
        var pz = Math.floor(playerPos[2] + Math.sin(pAngle) * pDist);
        var py = this._findSurfaceY(world, px, pz, Math.min(120, playerPos[1] + 24), Math.max(2, playerPos[1] - 20));
        if (py < 0) continue;

        var groundId = typeof world.getBlock === 'function' ? world.getBlock(px, py - 1, pz) : B.GRASS;
        if (groundId !== B.GRASS && groundId !== (B.SAND || 6) && groundId !== (B.RED_SAND || 198)) continue;
        if (sampleSkyLight(world, px, py, pz) < 9) continue;

        var pType = (groundId === (B.SAND || 6) || groundId === (B.RED_SAND || 198)) ? 'rabbit' : this._pickOverworldPassive(world, px, pz);
        this.spawnMob(pType, px + 0.5, py, pz + 0.5);
        passiveCount++;
      }
    }

    // 1b. Aquatic Squid spawning in Ocean/River water
    if (aquaticCount < MAX_AQUATIC_MOBS) {
      for (var sTry = 0; sTry < 3 && aquaticCount < MAX_AQUATIC_MOBS; sTry++) {
        var sAng = Math.random() * TWO_PI;
        var sDist = randRange(14, 38);
        var sx = Math.floor(playerPos[0] + Math.cos(sAng) * sDist);
        var sz = Math.floor(playerPos[2] + Math.sin(sAng) * sDist);
        var sy = Math.floor(clamp(playerPos[1] + randRange(-8, 4), 24, 61));
        if (isWaterBlock(world, sx, sy, sz) && isWaterBlock(world, sx, sy + 1, sz)) {
          this.spawnMob('squid', sx + 0.5, sy + 0.2, sz + 0.5);
          aquaticCount++;
        }
      }
    }

    // 2. Hostile mob spawning (dark surface at night OR dark caves, 18..48 blocks away)
    if (hostileCount < MAX_HOSTILE_MOBS) {
      for (var hTry = 0; hTry < 6 && hostileCount < MAX_HOSTILE_MOBS; hTry++) {
        var hAngle = Math.random() * TWO_PI;
        var hDist = randRange(18, 48);
        var hx = Math.floor(playerPos[0] + Math.cos(hAngle) * hDist);
        var hz = Math.floor(playerPos[2] + Math.sin(hAngle) * hDist);

        var hy;
        if (hTry % 2 === 0) {
          hy = this._findSurfaceY(world, hx, hz, Math.min(120, playerPos[1] + 24), Math.max(4, playerPos[1] - 24));
        } else {
          var caveStart = Math.max(8, Math.floor(playerPos[1] - randRange(4, 22)));
          hy = this._findSurfaceY(world, hx, hz, caveStart, Math.max(4, caveStart - 16));
        }
        if (hy < 0) continue;

        var dist3d = Math.hypot(hx + 0.5 - playerPos[0], hy - playerPos[1], hz + 0.5 - playerPos[2]);
        if (dist3d < 18 || dist3d > 52) continue;

        var skyL = sampleSkyLight(world, hx, hy, hz);
        var blkL = sampleBlockLight(world, hx, hy, hz);
        var effectiveLight = Math.max(Math.round(skyL * skyScale), blkL);
        if (effectiveLight > 7) continue;

        var hType = this._pickOverworldHostile(hy, world, hx, hz);
        var hOpts = hType === 'slime' ? { size: randInt(1, 3) } : null;
        this.spawnMob(hType, hx + 0.5, hy, hz + 0.5, hOpts);
        hostileCount++;
      }
    }
  };

  EntityManager.prototype._findNearestHostileForAlly = function (ally, maxDist) {
    var best = null;
    var bestD = maxDist || 16;
    for (var i = 0; i < this.mobs.length; i++) {
      var o = this.mobs[i];
      if (!o.alive || o === ally || o.passive || o.type === 'creeper') continue;
      if (o.neutral && !o.angry && o.type !== 'enderman') continue;
      var d = Math.hypot(o.x - ally.x, o.y - ally.y, o.z - ally.z);
      if (d < bestD) { bestD = d; best = o; }
    }
    return best;
  };

  EntityManager.prototype._findBreedPartner = function (m) {
    if (m.loveTimer <= 0 || m.isBaby) return null;
    var best = null;
    var bestD = 10.0;
    for (var i = 0; i < this.mobs.length; i++) {
      var o = this.mobs[i];
      if (!o.alive || o === m || o.type !== m.type || o.loveTimer <= 0 || o.isBaby) continue;
      var d = Math.hypot(o.x - m.x, o.y - m.y, o.z - m.z);
      if (d < bestD) { bestD = d; best = o; }
    }
    return best;
  };

  EntityManager.prototype._updateFlyingMob = function (m, dt, world, player, playerPos, targetable, audio, detectScale) {
    var dScale = typeof detectScale === 'number' ? detectScale : 1.0;
    var pdx = playerPos ? (playerPos[0] - m.x) : 0;
    var pdy = playerPos ? (playerPos[1] - m.y) : 0;
    var pdz = playerPos ? (playerPos[2] - m.z) : 0;
    var distToPlayer = playerPos ? Math.hypot(pdx, pdy, pdz) : Infinity;

    if (m.type === 'ender_dragon') {
      this._updateEnderDragon(m, dt, world, player, playerPos, targetable, audio);
      return;
    }

    if (m.type === 'wither') {
      this._updateWither(m, dt, world, player, playerPos, targetable, audio, dScale);
      return;
    }

    if (m.type === 'ghast') {
      m.tentaclePhase += dt * 3.2;
      m.shooting = false;
      var aggroG = targetable && distToPlayer <= m.chaseDist * dScale;
      m.aiTimer -= dt;
      if (m.aiTimer <= 0) {
        m.aiTimer = randRange(2.5, 5.5);
        m.targetYaw = Math.random() * TWO_PI;
        m._hoverVy = randRange(-1.2, 1.4);
      }
      if (aggroG) {
        m.targetYaw = Math.atan2(pdx, -pdz);
        if (m.shootCooldown < 0.65) m.shooting = true;
        if (m.shootCooldown <= 0) {
          m.shootCooldown = 3.4;
          var gAimX = pdx, gAimY = (pdy + 0.9) - 1.5, gAimZ = pdz;
          var gLen = Math.hypot(gAimX, gAimY, gAimZ) || 1;
          var gSpd = 16.5;
          this.spawnProjectile(
            'ghast_fireball',
            m.x + (gAimX / gLen) * 2.2,
            m.y + 1.5,
            m.z + (gAimZ / gLen) * 2.2,
            (gAimX / gLen) * gSpd, (gAimY / gLen) * gSpd, (gAimZ / gLen) * gSpd,
            'ghast', m.attackDmg
          );
          playMobSfx(audio, 'ghast', 'attack', m.x, m.y + 2.0, m.z);
        }
      }
      m.yaw = lerpAngle(m.yaw, m.targetYaw, dt * 3.0);
      var desiredX = Math.sin(m.yaw) * (aggroG && distToPlayer > 18 ? m.speed : m.speed * 0.55);
      var desiredZ = -Math.cos(m.yaw) * (aggroG && distToPlayer > 18 ? m.speed : m.speed * 0.55);
      var targetY = playerPos ? clamp(playerPos[1] + 9.0, 42, 110) : clamp(m.y, 44, 108);
      var desiredY = clamp((targetY - m.y) * 0.7 + (m._hoverVy || 0), -2.4, 2.4);
      m.vx += (desiredX - m.vx) * Math.min(1, dt * 2.5);
      m.vy += (desiredY - m.vy) * Math.min(1, dt * 2.5);
      m.vz += (desiredZ - m.vz) * Math.min(1, dt * 2.5);
      moveAABB(world, m, dt, false);
      return;
    }

    if (m.type === 'blaze') {
      m.rodAngle += dt * (m.charging ? 9.0 : 3.5);
      if (Math.random() < dt * 8) {
        this._spawnSmokePuff(m.x + randRange(-0.3, 0.3), m.y + randRange(0.2, 1.4), m.z + randRange(-0.3, 0.3));
      }
      if (m.inWater) {
        m.fireDmgTimer += dt;
        if (m.fireDmgTimer >= 0.6) {
          m.fireDmgTimer = 0;
          this.damageMob(m, 2, null, audio);
          if (!m.alive) return;
        }
      }
      var aggroB = targetable && distToPlayer <= m.chaseDist * dScale;
      if (aggroB) {
        m.targetYaw = Math.atan2(pdx, -pdz);
        var bDesiredSpd = distToPlayer > 11 ? m.speed : (distToPlayer < 6 ? -m.speed * 0.4 : 0);
        m.vx += (Math.sin(m.targetYaw) * bDesiredSpd - m.vx) * Math.min(1, dt * 4);
        m.vz += (-Math.cos(m.targetYaw) * bDesiredSpd - m.vz) * Math.min(1, dt * 4);
        var hoverY = (playerPos[1] + 2.2) - m.y;
        m.vy += (clamp(hoverY * 1.4, -2.5, 3.0) - m.vy) * Math.min(1, dt * 3.5);

        if (m.burstCount > 0) {
          m.charging = true;
          m.burstTimer -= dt;
          if (m.burstTimer <= 0) {
            m.burstTimer = 0.28;
            m.burstCount--;
            var bx = pdx + randRange(-0.6, 0.6);
            var by = (pdy + 0.9) - 1.3 + randRange(-0.3, 0.3);
            var bz = pdz + randRange(-0.6, 0.6);
            var blen = Math.hypot(bx, by, bz) || 1;
            var bSpd = 19.0;
            this.spawnProjectile(
              'blaze_fireball',
              m.x + (bx / blen) * 0.5, m.y + 1.3, m.z + (bz / blen) * 0.5,
              (bx / blen) * bSpd, (by / blen) * bSpd, (bz / blen) * bSpd,
              'blaze', m.attackDmg
            );
            playMobSfx(audio, 'blaze', 'attack', m.x, m.y + 1.2, m.z);
          }
        } else {
          m.charging = m.shootCooldown < 0.7;
          if (m.shootCooldown <= 0 && distToPlayer <= 20) {
            m.burstCount = 3;
            m.burstTimer = 0.05;
            m.shootCooldown = 3.8;
          }
        }
      } else {
        m.charging = false;
        m.burstCount = 0;
        m.aiTimer -= dt;
        if (m.aiTimer <= 0) {
          m.aiTimer = randRange(1.8, 4.0);
          m.targetYaw = Math.random() * TWO_PI;
        }
        m.vx += (Math.sin(m.targetYaw) * m.speed * 0.45 - m.vx) * Math.min(1, dt * 3);
        m.vz += (-Math.cos(m.targetYaw) * m.speed * 0.45 - m.vz) * Math.min(1, dt * 3);
        var hoverOsc = Math.sin(this._time * 2.5 + m.id) * 0.8;
        m.vy += (hoverOsc - m.vy) * Math.min(1, dt * 3);
      }
      m.yaw = lerpAngle(m.yaw, m.targetYaw, dt * 6);
      moveAABB(world, m, dt, false);
    }
  };

  EntityManager.prototype._updateEnderDragon = function (m, dt, world, player, playerPos, targetable, audio) {
    m.wingPhase += dt * (m.dragonPhase === 'swoop' ? 9.5 : 5.8);
    m.wingSoundTimer -= dt;
    if (m.wingSoundTimer <= 0) {
      m.wingSoundTimer = m.dragonPhase === 'swoop' ? 0.55 : 0.95;
      callAudioAt(audio, 'playDragonWing', m.x, m.y, m.z, { maxDist: 90 });
    }
    m.roarTimer -= dt;
    if (m.roarTimer <= 0) {
      m.roarTimer = randRange(8.0, 15.0);
      callAudioAt(audio, 'playDragonRoar', m.x, m.y, m.z, { maxDist: 100 });
    }

    // End Crystal healing beam check
    var bestCrystal = null;
    var bestCD = 36.0;
    for (var c = 0; c < this.endCrystals.length; c++) {
      var cr = this.endCrystals[c];
      if (!cr.alive) continue;
      var cd = Math.hypot(cr.x - m.x, cr.y - m.y, cr.z - m.z);
      if (cd < bestCD) { bestCD = cd; bestCrystal = cr; }
    }
    m.healingCrystal = bestCrystal;
    if (bestCrystal && m.hp < m.maxHp) {
      m.hp = Math.min(m.maxHp, m.hp + 2.0 * dt);
    }

    if (m.dragonPhase === 'stunned') {
      m.stunTimer -= dt;
      m.jawOpen = 0.85;
      m.vx *= Math.max(0, 1 - dt * 3);
      m.vy = Math.sin(this._time * 6) * 1.5;
      m.vz *= Math.max(0, 1 - dt * 3);
      m.x += m.vx * dt;
      m.y += m.vy * dt;
      m.z += m.vz * dt;
      if (m.stunTimer <= 0) {
        m.dragonPhase = 'orbit';
        m.phaseTimer = 6.0;
        m.jawOpen = 0;
      }
      return;
    }

    m.phaseTimer -= dt;
    m.dragonBreathCooldown = Math.max(0, m.dragonBreathCooldown - dt);

    var goalX = 0, goalY = 82, goalZ = 0;
    var moveSpd = m.speed;

    if (m.dragonPhase === 'orbit') {
      m.jawOpen = Math.max(0, m.jawOpen - dt * 2);
      m.orbitAngle += dt * 0.42;
      goalX = Math.cos(m.orbitAngle) * m.orbitRadius;
      goalZ = Math.sin(m.orbitAngle) * m.orbitRadius;
      goalY = 78 + Math.sin(this._time * 1.3) * 5.0;
      if (m.phaseTimer <= 0 && targetable && playerPos) {
        m.dragonPhase = Math.random() < 0.55 ? 'swoop' : 'breath';
        m.phaseTimer = m.dragonPhase === 'swoop' ? 4.5 : 4.0;
        callAudioAt(audio, 'playDragonRoar', m.x, m.y, m.z, { maxDist: 100 });
      }
    } else if (m.dragonPhase === 'swoop' && targetable && playerPos) {
      moveSpd = m.speed * 1.35;
      m.jawOpen = 0.7;
      goalX = playerPos[0];
      goalY = playerPos[1] + 1.8;
      goalZ = playerPos[2];
      var dPlayer = Math.hypot(playerPos[0] - m.x, (playerPos[1] + 1.0) - m.y, playerPos[2] - m.z);
      if (dPlayer < 4.0 && m.attackCooldown <= 0) {
        m.attackCooldown = 1.4;
        var invP = dPlayer > 0.01 ? 1 / dPlayer : 0;
        applyPlayerDamage(player, m.attackDmg, [(playerPos[0] - m.x) * invP * 2.0, 1.3, (playerPos[2] - m.z) * invP * 2.0], audio, 'ender_dragon');
        m.dragonPhase = 'orbit';
        m.phaseTimer = 6.5;
      } else if (m.phaseTimer <= 0) {
        m.dragonPhase = 'orbit';
        m.phaseTimer = 6.5;
      }
    } else if (m.dragonPhase === 'breath' && targetable && playerPos) {
      moveSpd = m.speed * 0.8;
      m.jawOpen = 0.95;
      goalX = playerPos[0] * 0.5;
      goalY = Math.max(playerPos[1] + 10.0, 74);
      goalZ = playerPos[2] * 0.5;
      if (m.dragonBreathCooldown <= 0) {
        m.dragonBreathCooldown = 1.6;
        var bx = playerPos[0] - m.x;
        var by = (playerPos[1] + 0.8) - m.y;
        var bz = playerPos[2] - m.z;
        var blen = Math.hypot(bx, by, bz) || 1;
        this.spawnProjectile(
          'dragon_breath',
          m.x + (bx / blen) * 3.0, m.y + 0.8, m.z + (bz / blen) * 3.0,
          (bx / blen) * 18.0, (by / blen) * 18.0, (bz / blen) * 18.0,
          'ender_dragon', 6
        );
        this.spawnDragonBreath(m.x + (bx / blen) * 3.0, m.y + 0.8, m.z + (bz / blen) * 3.0, 6);
      }
      if (m.phaseTimer <= 0) {
        m.dragonPhase = 'orbit';
        m.phaseTimer = 7.0;
      }
    } else {
      m.dragonPhase = 'orbit';
      m.phaseTimer = 6.0;
    }

    var gx = goalX - m.x, gy = goalY - m.y, gz = goalZ - m.z;
    var gDist = Math.hypot(gx, gy, gz) || 1;
    var desiredVx = (gx / gDist) * moveSpd;
    var desiredVy = (gy / gDist) * moveSpd * 0.7;
    var desiredVz = (gz / gDist) * moveSpd;
    m.vx += (desiredVx - m.vx) * Math.min(1, dt * 2.2);
    m.vy += (desiredVy - m.vy) * Math.min(1, dt * 2.2);
    m.vz += (desiredVz - m.vz) * Math.min(1, dt * 2.2);
    m.x += m.vx * dt;
    m.y = clamp(m.y + m.vy * dt, 58, 114);
    m.z += m.vz * dt;
    if (Math.hypot(m.vx, m.vz) > 0.5) {
      m.targetYaw = Math.atan2(m.vx, -m.vz);
      m.yaw = lerpAngle(m.yaw, m.targetYaw, dt * 4.5);
    }
    m.pitch = clamp(Math.atan2(m.vy, Math.max(1, Math.hypot(m.vx, m.vz))), -0.6, 0.6);
  };

  EntityManager.prototype._updateWither = function (m, dt, world, player, playerPos, targetable, audio, detectScale) {
    var dScale = typeof detectScale === 'number' ? detectScale : 1.0;

    // Dark Wither smoke aura
    if (Math.random() < dt * 10) {
      this._pushParticle({
        x: m.x + randRange(-0.8, 0.8),
        y: m.y + randRange(0.4, 3.2),
        z: m.z + randRange(-0.8, 0.8),
        vx: randRange(-0.4, 0.4),
        vy: randRange(0.4, 1.3),
        vz: randRange(-0.4, 0.4),
        size: randRange(0.14, 0.26),
        gravity: -0.3,
        age: 0,
        maxAge: randRange(0.45, 0.85),
        color: m.witherArmor ? [0.45, 0.68, 0.98, 0.85] : [0.12, 0.10, 0.16, 0.90],
        fullBright: !!m.witherArmor,
        rotY: Math.random() * TWO_PI,
        rotX: 0,
        spin: randRange(-3, 3),
        bounce: 0
      });
    }

    // 1. 4.0s Invulnerable Charging Phase -> Radius-5 Explosion!
    if (m.chargeTimer > 0) {
      m.invulnerable = true;
      m.charging = true;
      m.chargeTimer = Math.max(0, m.chargeTimer - dt);
      m.invulTimer = m.chargeTimer;
      m.vx *= Math.max(0, 1 - dt * 5);
      m.vz *= Math.max(0, 1 - dt * 5);
      m.vy = Math.sin(this._time * 8.0) * 0.45;
      m.y += m.vy * dt;
      if (Math.random() < dt * 16) {
        this.spawnPortalParticle(m.x + randRange(-1.1, 1.1), m.y + randRange(0.5, 3.2), m.z + randRange(-1.1, 1.1));
      }
      if (m.chargeTimer <= 0) {
        m.chargeTimer = 0;
        m.invulTimer = 0;
        m.invulnerable = false;
        m.charging = false;
        this.triggerExplosion(world, m.x, m.y + 1.5, m.z, 5.0, player, audio, { ignoreMob: m });
      }
      return;
    }

    m.invulnerable = false;
    m.charging = false;
    m.witherArmor = (m.hp <= m.maxHp * 0.5);

    var pdx = playerPos ? (playerPos[0] - m.x) : 0;
    var pdy = playerPos ? (playerPos[1] - m.y) : 0;
    var pdz = playerPos ? (playerPos[2] - m.z) : 0;
    var distToPlayer = playerPos ? Math.hypot(pdx, pdy, pdz) : Infinity;
    var aggro = targetable && distToPlayer <= m.chaseDist * dScale;

    if (m.skullCooldown > 0) m.skullCooldown = Math.max(0, m.skullCooldown - dt);
    if (m.sideSkullCooldown > 0) m.sideSkullCooldown = Math.max(0, m.sideSkullCooldown - dt);

    if (aggro) {
      m.targetYaw = Math.atan2(pdx, -pdz);
      var hDist = Math.hypot(pdx, pdz);
      m.headPitch = clamp(Math.atan2((pdy + 0.9) - 2.6, Math.max(0.5, hDist)), -0.8, 0.8);

      // Hover 4..7 blocks above target (slightly lower with Wither Armor so melee is reachable)
      var hoverOffset = m.witherArmor
        ? (4.2 + 0.6 * Math.sin(this._time * 2.4 + m.id))
        : (5.5 + 1.2 * Math.sin(this._time * 2.0 + m.id));
      var desiredY = clamp(playerPos[1] + hoverOffset, 6, 118);

      var desiredDist = m.witherArmor ? 6.5 : 13.0;
      var fwdSpd = 0;
      if (hDist > desiredDist + 2.5) fwdSpd = m.speed;
      else if (hDist < desiredDist - 2.5) fwdSpd = -m.speed * 0.45;

      m.aiTimer -= dt;
      if (m.aiTimer <= 0) {
        m.aiTimer = randRange(2.0, 4.2);
        m.strafeDir = -m.strafeDir;
      }
      var dirX = Math.sin(m.targetYaw);
      var dirZ = -Math.cos(m.targetYaw);
      var strafeX = Math.sin(m.targetYaw + HALF_PI * m.strafeDir) * m.speed * 0.5;
      var strafeZ = -Math.cos(m.targetYaw + HALF_PI * m.strafeDir) * m.speed * 0.5;

      var desVx = dirX * fwdSpd + strafeX;
      var desVz = dirZ * fwdSpd + strafeZ;
      var desVy = clamp((desiredY - m.y) * 2.4, -4.5, 4.5);

      m.vx += (desVx - m.vx) * Math.min(1, dt * 3.2);
      m.vy += (desVy - m.vy) * Math.min(1, dt * 3.2);
      m.vz += (desVz - m.vz) * Math.min(1, dt * 3.2);

      // Center head shoots Wither Skulls (black + occasional block-breaking blue skull!)
      if (m.skullCooldown <= 0 && distToPlayer <= 48) {
        m.skullCooldown = randRange(1.4, 2.2);
        var isBlue = Math.random() < 0.24;
        var sx = m.x + dirX * 0.9;
        var sy = m.y + 2.65;
        var sz = m.z + dirZ * 0.9;
        var ax = playerPos[0] - sx;
        var ay = (playerPos[1] + 1.0) - sy;
        var az = playerPos[2] - sz;
        var alen = Math.hypot(ax, ay, az) || 1;
        var skullSpd = isBlue ? 13.5 : 19.0;
        this.spawnWitherSkull(sx, sy, sz, (ax / alen) * skullSpd, (ay / alen) * skullSpd, (az / alen) * skullSpd, isBlue, m);
        callAudioDirect(audio, 'playWitherShoot', sx, sy, sz);
      }

      // Side heads fire occasional black volley
      if (m.sideSkullCooldown <= 0 && distToPlayer <= 40) {
        m.sideSkullCooldown = randRange(2.4, 3.8);
        var sideSign = Math.random() < 0.5 ? -1 : 1;
        var ox = Math.cos(m.yaw) * 0.75 * sideSign;
        var oz = Math.sin(m.yaw) * 0.75 * sideSign;
        var ssx = m.x + ox;
        var ssy = m.y + 2.35;
        var ssz = m.z + oz;
        var sax = playerPos[0] + randRange(-0.8, 0.8) - ssx;
        var say = (playerPos[1] + 0.9) - ssy;
        var saz = playerPos[2] + randRange(-0.8, 0.8) - ssz;
        var salen = Math.hypot(sax, say, saz) || 1;
        this.spawnWitherSkull(ssx, ssy, ssz, (sax / salen) * 18.0, (say / salen) * 18.0, (saz / salen) * 18.0, false, m);
        callAudioDirect(audio, 'playWitherShoot', ssx, ssy, ssz);
      }
    } else {
      m.aiTimer -= dt;
      if (m.aiTimer <= 0) {
        m.aiTimer = randRange(2.2, 4.5);
        m.targetYaw = Math.random() * TWO_PI;
      }
      var idleVx = Math.sin(m.targetYaw) * m.speed * 0.45;
      var idleVz = -Math.cos(m.targetYaw) * m.speed * 0.45;
      var idleVy = Math.sin(this._time * 2.0 + m.id) * 0.8;
      m.vx += (idleVx - m.vx) * Math.min(1, dt * 2.5);
      m.vy += (idleVy - m.vy) * Math.min(1, dt * 2.5);
      m.vz += (idleVz - m.vz) * Math.min(1, dt * 2.5);
    }

    m.yaw = lerpAngle(m.yaw, m.targetYaw, dt * 5.0);
    moveAABB(world, m, dt, false);
  };

  EntityManager.prototype._updateSquid = function (m, dt, world, audio) {
    m.tentaclePhase += dt * 4.2;
    m.inWater = isWaterBlock(world, m.x, m.y + 0.35, m.z);
    if (m.inWater) {
      m.airTimer = 8.0;
      m.aiTimer -= dt;
      if (m.aiTimer <= 0) {
        m.aiTimer = randRange(1.8, 4.2);
        m.targetYaw = Math.random() * TWO_PI;
        m._swimVy = randRange(-0.9, 0.9);
      }
      var spd = m.panicTimer > 0 ? m.fleeSpeed : m.speed * 0.7;
      m.yaw = lerpAngle(m.yaw, m.targetYaw, dt * 4.0);
      var dx = Math.sin(m.yaw) * spd;
      var dz = -Math.cos(m.yaw) * spd;
      var dy = m._swimVy || 0;
      // Keep below water surface
      if (!isWaterBlock(world, m.x, m.y + 1.1, m.z)) dy = Math.min(dy, -0.8);
      if (isSolidBlock(world, m.x, m.y - 0.5, m.z)) dy = Math.max(dy, 0.9);
      m.vx += (dx - m.vx) * Math.min(1, dt * 3.5);
      m.vy += (dy - m.vy) * Math.min(1, dt * 3.5);
      m.vz += (dz - m.vz) * Math.min(1, dt * 3.5);
      moveAABB(world, m, dt, false);
    } else {
      // Stranded on land -> flop & slowly suffocate
      m.vy = Math.max(TERMINAL_VEL, m.vy - GRAVITY * dt);
      m.vx *= Math.max(0, 1 - dt * 5);
      m.vz *= Math.max(0, 1 - dt * 5);
      moveAABB(world, m, dt, false);
      m.airTimer -= dt;
      if (m.airTimer <= 0) {
        m.airTimer = 1.2;
        this.damageMob(m, 2, null, audio);
      }
    }
  };

  EntityManager.prototype._updateMobs = function (dt, world, player, playerPos, dayTime, audio) {
    var dim = (world && world.dimension) || 'overworld';
    var isNether = dim === 'nether';
    var isEnd = dim === 'end';
    var sunY = Math.sin((typeof dayTime === 'number' ? dayTime : 0.25) * TWO_PI);
    var isBrightDay = !isNether && !isEnd && sunY > 0.15;
    var isNight = !isNether && !isEnd && sunY <= 0.05;
    var targetable = playerPos && isPlayerTargetable(player);
    var playerLook = targetable ? getPlayerLookDir(player) : null;
    var detectScale = getMobDetectScale(player);

    for (var i = this.mobs.length - 1; i >= 0; i--) {
      var m = this.mobs[i];

      // Death tip-over animation before removal!
      if (!m.alive) {
        if (m.dying && m.y >= -16) {
          m.deathTimer += dt;
          m.deathProgress = clamp(m.deathTimer / (m.deathDuration || 0.75), 0, 1);
          m.hurtFlash = Math.max(0.35, 1.0 - m.deathProgress * 0.5);
          if (m.type === 'ender_dragon' || m.type === 'wither') {
            m.y += dt * 1.4;
            if (Math.random() < dt * 12) {
              this.spawnExplosion(m.x + randRange(-2.5, 2.5), m.y + randRange(-0.5, 2.0), m.z + randRange(-2.5, 2.5));
              if (m.type === 'ender_dragon') {
                this.spawnDragonBreath(m.x + randRange(-2, 2), m.y, m.z + randRange(-2, 2), 3);
              }
            }
          } else {
            m.vx *= Math.max(0, 1 - dt * 6);
            m.vz *= Math.max(0, 1 - dt * 6);
            m.vy = Math.max(TERMINAL_VEL, m.vy - GRAVITY * dt);
            moveAABB(world, m, dt, false);
          }
          if (m.deathTimer >= (m.deathDuration || 0.75)) {
            this.spawnDeathPoof(m.x, m.y + m.h * 0.4, m.z);
            m.dying = false;
            this.mobs.splice(i, 1);
          }
        } else {
          this.mobs.splice(i, 1);
        }
        continue;
      }

      if (m.y < -16) {
        this.mobs.splice(i, 1);
        continue;
      }

      // Despawn >64 blocks from player (never despawn boss, named mobs, tamed wolves, villagers, or iron golems)
      var distToPlayer = Infinity;
      var pdx = 0, pdy = 0, pdz = 0;
      if (playerPos) {
        pdx = playerPos[0] - m.x;
        pdy = playerPos[1] - m.y;
        pdz = playerPos[2] - m.z;
        distToPlayer = Math.hypot(pdx, pdy, pdz);
        if (distToPlayer > 64 && !m.isBoss && !m.customName && !m.tamed && m.type !== 'villager' && m.type !== 'iron_golem') {
          this.mobs.splice(i, 1);
          continue;
        }
      }

      if (m.hurtFlash > 0) m.hurtFlash = Math.max(0, m.hurtFlash - dt * 3.0);
      if (m.hurtCooldown > 0) m.hurtCooldown = Math.max(0, m.hurtCooldown - dt);
      if (m.attackCooldown > 0) m.attackCooldown = Math.max(0, m.attackCooldown - dt);
      if (m.attackAnim > 0) m.attackAnim = Math.max(0, m.attackAnim - dt * 3.5);
      if (m.panicTimer > 0) m.panicTimer = Math.max(0, m.panicTimer - dt);
      if (m.grazeTimer > 0) m.grazeTimer = Math.max(0, m.grazeTimer - dt);
      if (m.shootCooldown > 0) m.shootCooldown = Math.max(0, m.shootCooldown - dt);
      if (m.teleportCooldown > 0) m.teleportCooldown = Math.max(0, m.teleportCooldown - dt);
      if (m.loveTimer > 0) m.loveTimer = Math.max(0, m.loveTimer - dt);
      if (m.breedCooldown > 0) m.breedCooldown = Math.max(0, m.breedCooldown - dt);
      if (m.squish !== 1.0) m.squish += (1.0 - m.squish) * Math.min(1, dt * 8.0);
      if (m.jumpExpand > 0) m.jumpExpand = Math.max(0, m.jumpExpand - dt * 3.0);

      // Ambient spatial mob vocalizations
      m.soundTimer -= dt;
      if (m.soundTimer <= 0) {
        m.soundTimer = randRange(6.0, 15.0);
        if (distToPlayer <= (m.isBoss || m.type === 'ghast' ? 60 : 24)) {
          playMobSfx(audio, m.type, 'ambient', m.x, m.y + m.h * 0.7, m.z);
        }
      }

      // Dedicated Aquatic / Flying update paths
      if (m.aquatic) {
        this._updateSquid(m, dt, world, audio);
        continue;
      }
      if (m.flying) {
        this._updateFlyingMob(m, dt, world, player, playerPos, targetable, audio, detectScale);
        continue;
      }

      // Water / Lava checks
      m.wasInWater = m.inWater;
      m.inWater = isWaterBlock(world, m.x, m.y + 0.35, m.z);
      if (m.inWater && !m.wasInWater && m.vy < -2.5) {
        this.spawnSplash(m.x, m.y + 0.4, m.z);
      }

      var inLava = isLavaBlock(world, m.x, m.y + 0.2, m.z);
      if (inLava && !m.fireImmune) {
        m.fireTimer = Math.max(m.fireTimer, 3.0);
      }

      // Enderman hates water -> damage & teleport!
      if (m.type === 'enderman' && m.inWater) {
        this.damageMob(m, 1, null, audio);
        if (m.alive) this._teleportEnderman(m, world, m.x, m.z, 5, 16);
      }

      // Daylight burning for Zombies & Skeletons when skyLight >= 13 and daytime!
      if (m.burnsInDay && isBrightDay && !m.inWater && !m.fireImmune) {
        var skyL = sampleSkyLight(world, m.x, m.y + m.h * 0.75, m.z);
        if (skyL >= 13) {
          m.fireTimer = Math.max(m.fireTimer, 1.5);
        }
      }
      if (m.inWater || m.fireImmune) m.fireTimer = 0;

      if (m.fireTimer > 0) {
        m.fireTimer = Math.max(0, m.fireTimer - dt);
        m.fireDmgTimer += dt;
        if (Math.random() < dt * 10) {
          this.spawnTorchFlame(m.x + randRange(-m.hw, m.hw), m.y + randRange(0.4, m.h), m.z + randRange(-m.hw, m.hw));
        }
        if (m.fireDmgTimer >= 0.85) {
          m.fireDmgTimer = 0;
          this.damageMob(m, inLava ? 4 : 2, null, audio);
          if (!m.alive) continue;
        }
      }

      // AI Decision
      var desiredSpeed = 0;
      var customJump = false;
      m.headPitch *= Math.max(0, 1 - dt * 5);
      m.climbing = false;

      // Heart particles when in love mode
      if (m.loveTimer > 0 && Math.random() < dt * 2.5) {
        this.spawnHeartParticles(m.x, m.y + m.h, m.z, 1);
      }

      if (m.type === 'wolf') {
        m.tailAngle = 0.25 + (m.hp / m.maxHp) * 0.8;
        if (m.tamed) {
          if (m.sitting) {
            desiredSpeed = 0;
            if (playerPos && distToPlayer < 8) {
              m.targetYaw = Math.atan2(pdx, -pdz);
            }
          } else {
            // Defend owner against hostiles
            if (m.targetMob && (!m.targetMob.alive || Math.hypot(m.targetMob.x - m.x, m.targetMob.z - m.z) > 18)) {
              m.targetMob = null;
            }
            if (!m.targetMob) m.targetMob = this._findNearestHostileForAlly(m, 12);
            if (m.targetMob) {
              var tdx = m.targetMob.x - m.x, tdz = m.targetMob.z - m.z;
              var tDist = Math.hypot(tdx, m.targetMob.y - m.y, tdz);
              m.targetYaw = Math.atan2(tdx, -tdz);
              desiredSpeed = m.speed * 1.25;
              if (tDist <= 1.7 && m.attackCooldown <= 0) {
                m.attackCooldown = 0.85;
                var tInv = tDist > 0.01 ? 1 / tDist : 0;
                this.damageMob(m.targetMob, m.attackDmg, [tdx * tInv, 0, tdz * tInv], audio);
                playMobSfx(audio, 'wolf', 'attack', m.x, m.y + 0.6, m.z);
              }
            } else if (playerPos) {
              if (distToPlayer > 18.0) {
                // Teleport near owner
                var ty = this._findSurfaceY(world, Math.floor(playerPos[0] + 1), Math.floor(playerPos[2] + 1), Math.floor(playerPos[1]) + 4, Math.floor(playerPos[1]) - 4);
                if (ty >= 0) { m.x = Math.floor(playerPos[0]) + 1.5; m.y = ty; m.z = Math.floor(playerPos[2]) + 1.5; }
              } else if (distToPlayer > 3.8) {
                m.targetYaw = Math.atan2(pdx, -pdz);
                desiredSpeed = distToPlayer > 7 ? m.speed * 1.2 : m.speed;
              }
            }
          }
        } else if (m.angry && targetable && distToPlayer <= m.chaseDist * detectScale) {
          m.targetYaw = Math.atan2(pdx, -pdz);
          desiredSpeed = m.speed * 1.2;
          if (distToPlayer <= 1.65 && m.attackCooldown <= 0) {
            m.attackCooldown = 0.95;
            var wInv = distToPlayer > 0.01 ? 1 / distToPlayer : 0;
            applyPlayerDamage(player, m.attackDmg, [pdx * wInv, 0, pdz * wInv], audio, 'wolf');
            playMobSfx(audio, 'wolf', 'attack', m.x, m.y + 0.6, m.z);
          }
        } else {
          m.angry = false;
          m.aiTimer -= dt;
          if (m.aiTimer <= 0) {
            m.wanderMoving = Math.random() < 0.7;
            m.targetYaw = Math.random() * TWO_PI;
            m.aiTimer = randRange(1.8, 4.2);
          }
          desiredSpeed = m.wanderMoving ? m.speed * 0.65 : 0;
        }
      } else if (m.type === 'iron_golem') {
        // Defend village from hostiles & launch targets sky-high!
        var gTarget = this._findNearestHostileForAlly(m, 16);
        if (gTarget) {
          var gdx = gTarget.x - m.x, gdz = gTarget.z - m.z;
          var gDist = Math.hypot(gdx, gTarget.y - m.y, gdz);
          m.targetYaw = Math.atan2(gdx, -gdz);
          desiredSpeed = gDist > 1.8 ? m.speed * 1.15 : 0;
          if (gDist <= 2.4 && m.attackCooldown <= 0) {
            m.attackCooldown = 1.15;
            m.attackAnim = 1.0;
            var gInv = gDist > 0.01 ? 1 / gDist : 0;
            this.damageMob(gTarget, m.attackDmg, [gdx * gInv, 10.8, gdz * gInv], audio, { fromPlayer: false });
            gTarget.vy = Math.max(gTarget.vy, 10.8);
            playMobSfx(audio, 'iron_golem', 'attack', m.x, m.y + 1.8, m.z);
          }
        } else if (m.angry && targetable && distToPlayer <= m.chaseDist * detectScale) {
          m.targetYaw = Math.atan2(pdx, -pdz);
          desiredSpeed = distToPlayer > 1.8 ? m.speed * 1.15 : 0;
          if (distToPlayer <= 2.4 && m.attackCooldown <= 0) {
            m.attackCooldown = 1.15;
            m.attackAnim = 1.0;
            var igInv = distToPlayer > 0.01 ? 1 / distToPlayer : 0;
            applyPlayerDamage(player, m.attackDmg, [pdx * igInv, 1.8, pdz * igInv], audio, 'iron_golem');
            if (player && Array.isArray(player.vel)) player.vel[1] = Math.max(player.vel[1], 10.5);
            playMobSfx(audio, 'iron_golem', 'attack', m.x, m.y + 1.8, m.z);
          }
        } else {
          m.angry = false;
          m.aiTimer -= dt;
          if (m.aiTimer <= 0) {
            m.wanderMoving = Math.random() < 0.6;
            m.targetYaw = Math.random() * TWO_PI;
            m.aiTimer = randRange(2.2, 5.0);
          }
          desiredSpeed = m.wanderMoving ? m.speed * 0.6 : 0;
        }
      } else if (m.type === 'villager') {
        // v4 Villager AI: flee zombies/hostiles (especially at night), wander around village bell, emit villager_hmm
        var threat = null;
        var threatDist = 11.0;
        for (var ti = 0; ti < this.mobs.length; ti++) {
          var tm = this.mobs[ti];
          if (!tm.alive || tm.passive) continue;
          if (tm.type !== 'zombie' && tm.type !== 'baby_zombie' && tm.type !== 'chicken_jockey' && tm.type !== 'warden' && tm.type !== 'skeleton') continue;
          var td = Math.hypot(tm.x - m.x, tm.y - m.y, tm.z - m.z);
          if (td < threatDist) {
            threatDist = td;
            threat = tm;
          }
        }
        m.hmmTimer = (m.hmmTimer || 0) - dt;
        if (threat) {
          // Sprint away from nearby undead/warden threat!
          m.targetYaw = Math.atan2(m.x - threat.x, -(m.z - threat.z));
          desiredSpeed = m.fleeSpeed;
          m.panicTimer = Math.max(m.panicTimer, 1.5);
          if (m.hmmTimer <= 0) {
            m.hmmTimer = randRange(2.5, 4.5);
            playMobSfx(audio, 'villager', 'hurt', m.x, m.y + 1.5, m.z);
            this._emitEntityEvent('villager_hmm', { mobId: m.id, profession: m.profession, x: m.x, y: m.y, z: m.z, reason: 'flee' });
          }
        } else if (m.panicTimer > 0) {
          desiredSpeed = m.fleeSpeed;
          m.aiTimer -= dt;
          if (m.aiTimer <= 0) {
            m.aiTimer = randRange(0.4, 0.9);
            m.targetYaw += randRange(-1.1, 1.1);
          }
        } else {
          // Periodically emit friendly villager_hmm near player
          if (m.hmmTimer <= 0) {
            m.hmmTimer = randRange(6.0, 14.0);
            if (playerPos && distToPlayer < 16) {
              playMobSfx(audio, 'villager', 'ambient', m.x, m.y + 1.5, m.z);
              this._emitEntityEvent('villager_hmm', { mobId: m.id, profession: m.profession, x: m.x, y: m.y, z: m.z, reason: 'ambient' });
            }
          }
          // Anchor around village bell (if known, steer gently back when > 15 blocks away)
          var bellDist = m.homeBell ? Math.hypot(m.homeBell.x - m.x, m.homeBell.z - m.z) : 0;
          if (m.homeBell && bellDist > 15.0) {
            m.targetYaw = Math.atan2(m.homeBell.x - m.x, -(m.homeBell.z - m.z));
            desiredSpeed = m.speed * 0.85;
          } else {
            m.aiTimer -= dt;
            if (m.aiTimer <= 0) {
              if (playerPos && distToPlayer < 4.5) {
                m.targetYaw = Math.atan2(pdx, -pdz);
                m.wanderMoving = false;
                m.aiTimer = randRange(1.5, 3.0);
              } else {
                m.wanderMoving = Math.random() < (isNight ? 0.35 : 0.70);
                m.targetYaw = m.homeBell && Math.random() < 0.45
                  ? Math.atan2(m.homeBell.x - m.x + randRange(-8, 8), -(m.homeBell.z - m.z + randRange(-8, 8)))
                  : Math.random() * TWO_PI;
                m.aiTimer = randRange(2.0, 4.8);
              }
            }
            desiredSpeed = m.wanderMoving ? m.speed * 0.68 : 0;
          }
        }
      } else if (m.type === 'warden') {
        // v4 The Warden AI: blind vibration hunter, anger escalation, Darkness pulse, heartbeat, melee + piercing Sonic Boom!
        m.anger = Math.max(0, (m.anger || 0) - dt * 2.2);
        if (m.roarTimer > 0) m.roarTimer = Math.max(0, m.roarTimer - dt);
        if (m.sniffTimer > 0) m.sniffTimer = Math.max(0, m.sniffTimer - dt);
        if (m.investigateTimer > 0) m.investigateTimer = Math.max(0, m.investigateTimer - dt);
        if (m.sonicCooldown > 0) m.sonicCooldown = Math.max(0, m.sonicCooldown - dt);
        if (m.sniffCooldown > 0) m.sniffCooldown = Math.max(0, m.sniffCooldown - dt);

        // Close-range proximity scent/touch detection even if silent
        if (targetable && playerPos && distToPlayer <= 3.6) {
          m.anger = Math.min(150, m.anger + dt * 55);
          m.investigatePos = { x: playerPos[0], y: playerPos[1], z: playerPos[2] };
          m.investigateTimer = 6.0;
        }

        // Darkness status pulse on nearby player (within 24 blocks)
        m.darknessPulseTimer = (m.darknessPulseTimer || 0) - dt;
        if (playerPos && distToPlayer <= 24 && m.darknessPulseTimer <= 0) {
          m.darknessPulseTimer = 6.0;
          this.playerDarknessTarget = 1.0;
          this.playerDarknessTimer = Math.max(this.playerDarknessTimer || 0, 8.0);
          if (player) {
            player.darknessTarget = 1.0;
            player.darknessTimer = Math.max(player.darknessTimer || 0, 8.0);
          }
          this._emitEntityEvent('warden_darkness', { mobId: m.id, x: m.x, y: m.y, z: m.z, intensity: 1.0 });
        }

        // Heartbeat audio cue & glowing sculk-heart particles (rate scales with anger!)
        m.heartbeatTimer = (m.heartbeatTimer || 0) - dt;
        if (m.heartbeatTimer <= 0) {
          var angerFrac = clamp((m.anger || 0) / 150, 0, 1);
          m.heartbeatTimer = 1.35 - angerFrac * 0.92;
          if (playerPos && distToPlayer <= 32) {
            if (audio && typeof audio.playWardenHeartbeat === 'function') {
              try { audio.playWardenHeartbeat(m.x, m.y + 1.5, m.z, angerFrac); } catch (_) {}
            } else {
              playMobSfx(audio, 'warden', 'heartbeat', m.x, m.y + 1.5, m.z);
            }
            this._emitEntityEvent('warden_heartbeat', { mobId: m.id, anger: m.anger, x: m.x, y: m.y, z: m.z });
            this._spawnWardenSculkPulse(m.x, m.y + 1.55, m.z, 3);
          }
        }

        if (m.anger >= 80 && !m.angry) {
          m.angry = true;
          m.roarTimer = 1.5;
          playMobSfx(audio, 'warden', 'roar', m.x, m.y + 2.4, m.z);
          this._emitEntityEvent('warden_roar', { mobId: m.id, x: m.x, y: m.y, z: m.z });
        } else if (m.anger < 35) {
          m.angry = false;
        }

        // Sonic Boom charge & piercing beam execution
        if (m.sonicCharge > 0) {
          m.sonicCharge += dt * 0.62;
          desiredSpeed = 0;
          if (playerPos) m.targetYaw = Math.atan2(pdx, -pdz);
          if (Math.random() < dt * 18) {
            this._spawnWardenSculkPulse(m.x, m.y + 1.6, m.z, 2);
          }
          if (m.sonicCharge >= 1.0) {
            m.sonicCharge = 0;
            m.sonicCooldown = 5.5;
            var stPos = m.sonicTarget || (playerPos ? [playerPos[0], playerPos[1] + 1.0, playerPos[2]] : null);
            if (stPos) {
              this._fireWardenSonicBoom(m, stPos, player, targetable, audio);
            }
            m.sonicTarget = null;
          }
        } else if (m.roarTimer > 0) {
          desiredSpeed = 0;
          if (playerPos) m.targetYaw = Math.atan2(pdx, -pdz);
        } else if (m.angry && targetable && playerPos && distToPlayer <= m.chaseDist) {
          m.targetYaw = Math.atan2(pdx, -pdz);
          var verticalGap = Math.abs((playerPos[1] - m.y));
          // Trigger Sonic Boom if target pillars up or kites at mid-range (3.8..18 blocks)
          if (m.sonicCooldown <= 0 && distToPlayer <= 18.0 && (distToPlayer >= 3.8 || verticalGap >= 2.2)) {
            m.sonicCharge = 0.05;
            m.sonicTarget = [playerPos[0], playerPos[1] + 1.0, playerPos[2]];
            desiredSpeed = 0;
            playMobSfx(audio, 'warden', 'sonic_charge', m.x, m.y + 1.8, m.z);
          } else {
            desiredSpeed = distToPlayer > 2.1 ? m.fleeSpeed : 0;
            if (distToPlayer <= 2.95 && m.attackCooldown <= 0) {
              m.attackCooldown = 1.2;
              m.attackAnim = 1.0;
              var wInv = distToPlayer > 0.01 ? 1 / distToPlayer : 0;
              applyPlayerDamage(player, m.attackDmg, [pdx * wInv, 1.4, pdz * wInv], audio, 'warden');
              playMobSfx(audio, 'warden', 'attack', m.x, m.y + 1.8, m.z);
            }
          }
        } else if (m.investigatePos && m.investigateTimer > 0) {
          var idxX = m.investigatePos.x - m.x;
          var idxZ = m.investigatePos.z - m.z;
          var iDist = Math.hypot(idxX, idxZ);
          m.targetYaw = Math.atan2(idxX, -idxZ);
          desiredSpeed = iDist > 1.6 ? m.speed * 0.92 : 0;
          if (iDist <= 1.8) {
            m.sniffTimer = Math.max(m.sniffTimer, 1.1);
          }
        } else {
          // Periodic blind sniffing toward nearby player/creatures within 20 blocks
          if (m.sniffCooldown <= 0) {
            m.sniffCooldown = randRange(4.5, 7.5);
            m.sniffTimer = 1.4;
            if (targetable && playerPos && distToPlayer <= 20) {
              m.investigatePos = { x: playerPos[0], y: playerPos[1], z: playerPos[2] };
              m.investigateTimer = 5.0;
              m.anger = Math.min(150, m.anger + 20);
            }
          }
          m.aiTimer -= dt;
          if (m.aiTimer <= 0) {
            m.wanderMoving = Math.random() < 0.55;
            m.targetYaw = Math.random() * TWO_PI;
            m.aiTimer = randRange(2.4, 5.2);
          }
          desiredSpeed = (m.sniffTimer > 0 || !m.wanderMoving) ? 0 : m.speed * 0.55;
        }
      } else if (m.passive) {
        // Breeding partner seek & baby birth!
        var partner = this._findBreedPartner(m);
        if (partner) {
          var bdx = partner.x - m.x, bdz = partner.z - m.z;
          var bDist = Math.hypot(bdx, partner.y - m.y, bdz);
          m.targetYaw = Math.atan2(bdx, -bdz);
          desiredSpeed = m.speed * 1.1;
          if (bDist < 2.2) {
            m.loveTimer = 0;
            partner.loveTimer = 0;
            m.breedCooldown = 60.0;
            partner.breedCooldown = 60.0;
            var mx = (m.x + partner.x) * 0.5;
            var my = Math.max(m.y, partner.y);
            var mz = (m.z + partner.z) * 0.5;
            this.spawnMob(m.type, mx, my, mz, { isBaby: true });
            this.spawnHeartParticles(mx, my + 0.8, mz, 9);
            this.spawnXP(mx, my + 0.5, mz, randInt(1, 5));
            callAudioAt(audio, 'playBreedHearts', mx, my + 0.8, mz);
            emitAdvancement('breed_animal', { type: m.type });
          }
        } else if (m.panicTimer > 0) {
          desiredSpeed = m.fleeSpeed;
          m.aiTimer -= dt;
          if (m.aiTimer <= 0) {
            m.aiTimer = randRange(0.4, 0.9);
            m.targetYaw += randRange(-1.1, 1.1);
          }
        } else {
          m.aiTimer -= dt;
          if (m.aiTimer <= 0) {
            if (Math.random() < 0.35 && m.type !== 'villager') {
              m.wanderMoving = false;
              m.grazeTimer = randRange(1.5, 3.2);
              m.aiTimer = m.grazeTimer;
            } else {
              m.wanderMoving = Math.random() < 0.72;
              m.targetYaw = Math.random() * TWO_PI;
              m.aiTimer = randRange(1.8, 4.5);
            }
          }
          if (m.grazeTimer > 0) {
            m.headPitch = -0.55;
            desiredSpeed = 0;
          } else if (m.wanderMoving) {
            desiredSpeed = m.speed * 0.72;
          }
        }

        // Rabbit rhythmic hopping
        if (m.type === 'rabbit' && desiredSpeed > 0 && m.onGround) {
          m.hopTimer -= dt;
          if (m.hopTimer <= 0) {
            m.hopTimer = m.panicTimer > 0 ? 0.32 : 0.68;
            m.vy = 5.4;
            m.onGround = false;
            m.hopPhase += 1;
            customJump = true;
          }
        }
      } else {
        // Hostile & Neutral-Hostile Mob AI
        var aggro = targetable && distToPlayer <= m.chaseDist * detectScale;

        // Enderman gaze-triggered aggro (player crosshair within ~7-8 deg cone of head)
        if (m.type === 'enderman') {
          if (Math.random() < dt * 2.5) {
            this.spawnPortalParticle(m.x + randRange(-0.4, 0.4), m.y + randRange(0.5, 2.6), m.z + randRange(-0.4, 0.4));
          }
          if (!m.angry && targetable && playerLook && distToPlayer <= 28 * detectScale && distToPlayer > 1.5) {
            var toHeadX = m.x - playerPos[0];
            var toHeadY = (m.y + 2.55) - (playerPos[1] + 1.62);
            var toHeadZ = m.z - playerPos[2];
            var thLen = Math.hypot(toHeadX, toHeadY, toHeadZ) || 1;
            var dot = (toHeadX / thLen) * playerLook[0] + (toHeadY / thLen) * playerLook[1] + (toHeadZ / thLen) * playerLook[2];
            if (dot >= 0.990) { // ~8 deg cone around exact 7 deg gaze
              m.angry = true;
              m.screaming = true;
              playMobSfx(audio, 'enderman', 'attack', m.x, m.y + 2.4, m.z);
            }
          }
          m.jawOpen = m.angry ? 1.0 : 0;
          if (!m.angry) aggro = false;
        }

        // Zombified Piglin stays neutral until provoked
        if (m.type === 'zombified_piglin' && !m.angry) {
          aggro = false;
        }

        // Spider is neutral in bright daylight unless provoked
        if (m.type === 'spider' && isBrightDay && !m.provoked) {
          aggro = false;
        }

        if (m.type === 'creeper') {
          if (m.fusing) {
            if (!targetable || distToPlayer > 5.5) {
              m.fusing = false;
              m.fuseTimer = 0;
            } else {
              m.targetYaw = Math.atan2(pdx, -pdz);
              desiredSpeed = 0;
              m.fuseTimer += dt;
              if (m.fuseTimer >= m.fuseDuration) {
                m.alive = false;
                this.mobs.splice(i, 1);
                this.triggerExplosion(world, m.x, m.y + 0.85, m.z, 3.5, player, audio);
                continue;
              }
            }
          } else if (aggro) {
            m.targetYaw = Math.atan2(pdx, -pdz);
            if (distToPlayer <= 3.0) {
              m.fusing = true;
              m.fuseTimer = 0;
              callAudioAt(audio, 'playFuse', m.x, m.y + 1.0, m.z);
            } else {
              desiredSpeed = m.speed;
            }
          } else {
            m.aiTimer -= dt;
            if (m.aiTimer <= 0) {
              m.wanderMoving = Math.random() < 0.6;
              m.targetYaw = Math.random() * TWO_PI;
              m.aiTimer = randRange(2.0, 4.5);
            }
            desiredSpeed = m.wanderMoving ? m.speed * 0.55 : 0;
          }
        } else if (m.type === 'skeleton') {
          if (aggro) {
            m.targetYaw = Math.atan2(pdx, -pdz);
            var hDist = Math.hypot(pdx, pdz);
            m.headPitch = clamp(Math.atan2(pdy + 0.4, Math.max(0.5, hDist)), -0.7, 0.7);
            if (distToPlayer > 10.0) {
              desiredSpeed = m.speed;
            } else {
              desiredSpeed = m.speed * 0.35;
              m.aiTimer -= dt;
              if (m.aiTimer <= 0) {
                m.strafeDir = -m.strafeDir;
                m.aiTimer = randRange(1.4, 2.8);
              }
              if (m.shootCooldown <= 0) {
                m.shootCooldown = 1.85;
                var aimX = pdx;
                var aimY = (pdy + 1.0) - 1.45 + hDist * 0.08;
                var aimZ = pdz;
                var aimLen = Math.hypot(aimX, aimY, aimZ) || 1;
                var arrowSpd = 22.0;
                var skArrow = this.spawnArrow(
                  m.x + Math.sin(m.yaw) * 0.45,
                  m.y + 1.45,
                  m.z - Math.cos(m.yaw) * 0.45,
                  (aimX / aimLen) * arrowSpd,
                  (aimY / aimLen) * arrowSpd,
                  (aimZ / aimLen) * arrowSpd,
                  'skeleton',
                  m.attackDmg
                );
                skArrow.shooterId = m.id;
                callAudioAt(audio, 'playBowShoot', m.x, m.y + 1.4, m.z);
              }
            }
          } else {
            m.aiTimer -= dt;
            if (m.aiTimer <= 0) {
              m.wanderMoving = Math.random() < 0.6;
              m.targetYaw = Math.random() * TWO_PI;
              m.aiTimer = randRange(2.0, 4.5);
            }
            desiredSpeed = m.wanderMoving ? m.speed * 0.55 : 0;
          }
        } else if (m.type === 'witch') {
          // Self-heal slowly when damaged
          if (m.hp < m.maxHp) {
            m.healTimer += dt;
            m.drinking = m.healTimer > 2.2;
            if (m.healTimer >= 3.2) {
              m.healTimer = 0;
              m.drinking = false;
              m.hp = Math.min(m.maxHp, m.hp + 4);
              this.spawnPortalParticle(m.x, m.y + 1.4, m.z);
            }
          } else {
            m.drinking = false;
          }
          if (aggro) {
            m.targetYaw = Math.atan2(pdx, -pdz);
            desiredSpeed = distToPlayer > 9.0 ? m.speed : (distToPlayer < 4.5 ? -m.speed * 0.35 : 0);
            if (distToPlayer <= 12.5 && m.shootCooldown <= 0) {
              m.shootCooldown = 2.4;
              m.attackAnim = 1.0;
              var wDistH = Math.hypot(pdx, pdz);
              var wAimX = pdx, wAimY = (pdy + 0.9) - 1.4 + wDistH * 0.32, wAimZ = pdz;
              var wLen = Math.hypot(wAimX, wAimY, wAimZ) || 1;
              var pSpd = 12.5;
              this.spawnProjectile(
                'potion',
                m.x + Math.sin(m.yaw) * 0.4, m.y + 1.4, m.z - Math.cos(m.yaw) * 0.4,
                (wAimX / wLen) * pSpd, (wAimY / wLen) * pSpd, (wAimZ / wLen) * pSpd,
                'witch', m.attackDmg
              );
              playMobSfx(audio, 'witch', 'attack', m.x, m.y + 1.5, m.z);
            }
          } else {
            m.aiTimer -= dt;
            if (m.aiTimer <= 0) {
              m.wanderMoving = Math.random() < 0.6;
              m.targetYaw = Math.random() * TWO_PI;
              m.aiTimer = randRange(2.0, 4.5);
            }
            desiredSpeed = m.wanderMoving ? m.speed * 0.55 : 0;
          }
        } else if (m.type === 'slime' || m.type === 'magma_cube') {
          if (aggro) {
            m.targetYaw = Math.atan2(pdx, -pdz);
            if (distToPlayer <= (m.hw + 0.85) && m.attackCooldown <= 0 && m.attackDmg > 0) {
              m.attackCooldown = 1.0;
              var sInv = distToPlayer > 0.01 ? 1 / distToPlayer : 0;
              applyPlayerDamage(player, m.attackDmg, [pdx * sInv, 0, pdz * sInv], audio, m.type);
            }
          } else {
            m.aiTimer -= dt;
            if (m.aiTimer <= 0) {
              m.targetYaw = Math.random() * TWO_PI;
              m.aiTimer = randRange(1.8, 3.8);
            }
          }
          m.hopTimer -= dt;
          if (m.onGround && m.hopTimer <= 0) {
            m.hopTimer = aggro ? randRange(0.55, 0.95) : randRange(1.2, 2.2);
            m.vy = m.type === 'magma_cube' ? (6.4 + m.size * 0.9) : (5.4 + m.size * 0.5);
            m.squish = 1.38;
            m.jumpExpand = m.type === 'magma_cube' ? 1.0 : 0;
            m.onGround = false;
            desiredSpeed = m.speed * (aggro ? 1.35 : 0.75);
            m.vx = Math.sin(m.targetYaw) * desiredSpeed;
            m.vz = -Math.cos(m.targetYaw) * desiredSpeed;
            playMobSfx(audio, m.type, 'step', m.x, m.y + 0.3, m.z);
            customJump = true;
          } else if (!m.onGround) {
            desiredSpeed = Math.hypot(m.vx, m.vz);
          } else {
            desiredSpeed = 0;
          }
        } else {
          // Melee hostiles: zombie, baby_zombie, chicken_jockey, spider, enderman, zombified_piglin
          if (aggro) {
            m.targetYaw = Math.atan2(pdx, -pdz);
            desiredSpeed = distToPlayer > 1.0 ? m.speed : 0;

            // Spider leap attack!
            if (m.type === 'spider' && m.onGround && distToPlayer > 2.2 && distToPlayer < 5.2 && m.attackCooldown <= 0) {
              m.vy = 5.8;
              m.vx = Math.sin(m.targetYaw) * (m.speed * 1.7);
              m.vz = -Math.cos(m.targetYaw) * (m.speed * 1.7);
              m.onGround = false;
              m.attackCooldown = 0.75;
              playMobSfx(audio, 'spider', 'attack', m.x, m.y + 0.5, m.z);
            }

            // Enderman periodic aggressive blink closer to player
            if (m.type === 'enderman' && m.teleportCooldown <= 0 && distToPlayer > 8.5 && distToPlayer < 24) {
              this._teleportEnderman(m, world, playerPos[0], playerPos[2], 3.0, 6.5);
            }

            var reach = (m.type === 'enderman' || m.type === 'wither_skeleton') ? 2.15 : (m.type === 'spider' ? 1.85 : 1.75);
            if (distToPlayer <= reach && m.attackCooldown <= 0) {
              m.attackCooldown = m.type === 'baby_zombie' || m.type === 'chicken_jockey' ? 0.85 : 1.05;
              m.attackAnim = 1.0;
              var mInv = distToPlayer > 0.01 ? 1 / distToPlayer : 0;
              applyPlayerDamage(player, m.attackDmg, [pdx * mInv, 0, pdz * mInv], audio, m.type);
              if (m.type === 'wither_skeleton' && player && typeof player.applyEffect === 'function') {
                player.applyEffect('wither', 6, 1);
              }
              playMobSfx(audio, m.type, 'attack', m.x, m.y + m.h * 0.6, m.z);
            }
          } else {
            m.aiTimer -= dt;
            if (m.aiTimer <= 0) {
              m.wanderMoving = Math.random() < 0.65;
              m.targetYaw = Math.random() * TWO_PI;
              m.aiTimer = randRange(2.0, 4.5);
            }
            desiredSpeed = m.wanderMoving ? m.speed * 0.55 : 0;
          }
        }
      }

      // Smooth turn toward targetYaw
      m.yaw = lerpAngle(m.yaw, m.targetYaw, dt * 8.0);

      // Compute desired horizontal velocity
      var moveYaw = m.yaw;
      if (m.type === 'skeleton' && targetable && distToPlayer <= 10.0) {
        moveYaw = m.yaw + HALF_PI * m.strafeDir;
      }
      var dirX = Math.sin(moveYaw);
      var dirZ = -Math.cos(moveYaw);

      // Avoid wandering straight into lava
      if (m.passive && desiredSpeed > 0 && isLavaBlock(world, m.x + dirX * 1.1, m.y - 0.5, m.z + dirZ * 1.1)) {
        m.targetYaw += Math.PI * 0.75;
        desiredSpeed = 0;
      }

      if (!customJump) {
        var accel = m.onGround ? 12.0 : 4.0;
        var waterMul = m.inWater ? 0.58 : 1.0;
        m.vx += (dirX * desiredSpeed * waterMul - m.vx) * Math.min(1, accel * dt);
        m.vz += (dirZ * desiredSpeed * waterMul - m.vz) * Math.min(1, accel * dt);
      }

      // Gravity, Chicken/Jockey Slow-Fall Wing Flutter, & Water swimming
      if (m.inWater) {
        m.vy += 15.0 * dt;
        if (m.vy > 3.2) m.vy = 3.2;
        m.vx *= Math.max(0, 1 - 1.5 * dt);
        m.vz *= Math.max(0, 1 - 1.5 * dt);
      } else {
        m.vy = Math.max(TERMINAL_VEL, m.vy - GRAVITY * dt);
        if (m.slowFall && m.vy < -2.2) {
          m.vy = -2.2; // Chicken & Chicken Jockey slow-fall flutter (zero fall damage!)
        }
      }

      // Chicken & Chicken Jockey wing flutter animation
      if (m.slowFall) {
        m.flapping = !m.onGround && !m.inWater && m.vy < -0.15;
        if (m.flapping) {
          m.wingPhase += dt * 18.0;
          m.flapAmp = Math.min(1.0, m.flapAmp + dt * 8.0);
        } else {
          m.flapAmp = Math.max(0.0, m.flapAmp - dt * 6.0);
        }
      }

      var wasAirborne = !m.onGround;
      var blocked = moveAABB(world, m, dt, true);

      // Spider ledge & wall climbing!
      if (blocked && m.climber && desiredSpeed > 0.2) {
        m.climbing = true;
        m.vy = 4.4;
        m.onGround = false;
      }

      // Landing squish for slimes/magma cubes
      if (wasAirborne && m.onGround && m.splitter) {
        m.squish = 0.68;
      }

      if (blocked && m.passive && m.panicTimer <= 0 && !m.tamed) {
        m.targetYaw += randRange(1.2, 2.6);
      }

      // Keep headYaw synced with body yaw so heads align with facing direction
      m.headYaw = m.yaw;

      // Update limb animation phase
      var hSpd = Math.hypot(m.vx, m.vz);
      if (hSpd > 0.15) {
        m.walkPhase += hSpd * dt * 2.9;
        m.walkAmp = Math.min(1, m.walkAmp + dt * 6);
      } else {
        m.walkAmp = Math.max(0, m.walkAmp - dt * 5);
      }
    }
  };

  EntityManager.prototype._updateDrops = function (dt, world, player, playerPos, audio) {
    for (var i = this.drops.length - 1; i >= 0; i--) {
      var d = this.drops[i];
      if (!d.alive) {
        this.drops.splice(i, 1);
        continue;
      }

      d.age += dt;
      d.spin += dt * 2.2;
      if (d.pickupDelay > 0) d.pickupDelay = Math.max(0, d.pickupDelay - dt);
      if (d.age >= d.maxAge || d.y < -16) {
        this.drops.splice(i, 1);
        continue;
      }

      // Magnetic pickup toward player within 2.0 blocks
      var magnetized = false;
      if (playerPos && d.pickupDelay <= 0) {
        var tx = playerPos[0];
        var ty = playerPos[1] + 0.9;
        var tz = playerPos[2];
        var dx = tx - d.x;
        var dy = ty - d.y;
        var dz = tz - d.z;
        var dist = Math.hypot(dx, dy, dz);

        if (dist <= 2.0) {
          magnetized = true;
          var pull = 12.0 + (2.0 - dist) * 14.0;
          var inv = dist > 0.001 ? 1 / dist : 0;
          d.vx += (dx * inv * pull - d.vx) * Math.min(1, dt * 10);
          d.vy += (dy * inv * pull - d.vy) * Math.min(1, dt * 10);
          d.vz += (dz * inv * pull - d.vz) * Math.min(1, dt * 10);

          if (dist <= 0.78) {
            var added = addToPlayerInventory(player, d.itemId, d.count, d.enchants, d.customName);
            if (added > 0) {
              d.count -= added;
              callAudio(audio, 'playPickup');
              if (d.count <= 0) {
                d.alive = false;
                this.drops.splice(i, 1);
                continue;
              }
            }
          }
        }
      }

      if (!magnetized) {
        if (isWaterBlock(world, d.x, d.y + 0.1, d.z)) {
          d.vy = Math.min(2.2, d.vy + 12.0 * dt);
        } else {
          d.vy = Math.max(TERMINAL_VEL, d.vy - GRAVITY * 0.85 * dt);
        }
        var drag = d.onGround ? 8.5 : 1.4;
        d.vx *= Math.max(0, 1 - drag * dt);
        d.vz *= Math.max(0, 1 - drag * dt);
      }

      moveAABB(world, d, dt, false);
    }

    // Merge nearby identical drops to keep clutter low
    for (var a = 0; a < this.drops.length; a++) {
      var da = this.drops[a];
      if (!da.alive || da.count >= 64 || da.enchants || da.customName) continue;
      for (var b = a + 1; b < this.drops.length; b++) {
        var db = this.drops[b];
        if (!db.alive || db.itemId !== da.itemId || db.count >= 64 || db.enchants || db.customName) continue;
        var md = Math.hypot(da.x - db.x, da.y - db.y, da.z - db.z);
        if (md < 0.85) {
          var move = Math.min(db.count, 64 - da.count);
          da.count += move;
          db.count -= move;
          if (db.count <= 0) db.alive = false;
        }
      }
    }
    for (var r = this.drops.length - 1; r >= 0; r--) {
      if (!this.drops[r].alive) this.drops.splice(r, 1);
    }
  };

  EntityManager.prototype._updateTNTs = function (dt, world, player, audio) {
    for (var i = this.tnts.length - 1; i >= 0; i--) {
      var t = this.tnts[i];
      if (!t.alive) {
        this.tnts.splice(i, 1);
        continue;
      }

      t.fuse -= dt;
      t.smokeTimer += dt;
      if (t.smokeTimer >= 0.08) {
        t.smokeTimer = 0;
        this._spawnSmokePuff(t.x, t.y + 1.0, t.z);
      }

      t.vy = Math.max(TERMINAL_VEL, t.vy - GRAVITY * dt);
      var drag = t.onGround ? 9.0 : 0.8;
      t.vx *= Math.max(0, 1 - drag * dt);
      t.vz *= Math.max(0, 1 - drag * dt);
      moveAABB(world, t, dt, false);

      if (t.fuse <= 0) {
        t.alive = false;
        this.tnts.splice(i, 1);
        this.triggerExplosion(world, t.x, t.y + 0.49, t.z, 4.2, player, audio);
      }
    }
  };

  EntityManager.prototype._updateXPOrbs = function (dt, world, player, playerPos, audio) {
    for (var i = this.xpOrbs.length - 1; i >= 0; i--) {
      var orb = this.xpOrbs[i];
      if (!orb.alive) {
        this.xpOrbs.splice(i, 1);
        continue;
      }

      orb.age += dt;
      orb.spin += dt * 3.2;
      if (orb.pickupDelay > 0) orb.pickupDelay = Math.max(0, orb.pickupDelay - dt);
      if (orb.age >= orb.maxAge || orb.y < -16) {
        this.xpOrbs.splice(i, 1);
        continue;
      }

      var magnetized = false;
      if (playerPos && player && !player.dead && orb.pickupDelay <= 0) {
        var tx = playerPos[0];
        var ty = playerPos[1] + 0.9;
        var tz = playerPos[2];
        var dx = tx - orb.x;
        var dy = ty - orb.y;
        var dz = tz - orb.z;
        var dist = Math.hypot(dx, dy, dz);

        // Strong magnetic pull within 5.0 blocks
        if (dist <= 5.0) {
          magnetized = true;
          var pull = 9.0 + (5.0 - dist) * 4.5;
          var inv = dist > 0.001 ? 1 / dist : 0;
          orb.vx += (dx * inv * pull - orb.vx) * Math.min(1, dt * 11.0);
          orb.vy += (dy * inv * pull - orb.vy) * Math.min(1, dt * 11.0);
          orb.vz += (dz * inv * pull - orb.vz) * Math.min(1, dt * 11.0);

          if (dist <= 0.85) {
            var xpRes = null;
            if (typeof player.addXP === 'function') {
              xpRes = player.addXP(orb.amount, audio);
            } else {
              var lvl = typeof player.xpLevel === 'number' ? player.xpLevel : 0;
              var prog = typeof player.xpProgress === 'number' ? player.xpProgress : 0;
              var need = 7 + lvl * 2;
              var cur = prog * need + orb.amount;
              var leveledUp = false;
              while (cur >= need) {
                cur -= need;
                lvl++;
                need = 7 + lvl * 2;
                leveledUp = true;
              }
              player.xpLevel = lvl;
              player.xpProgress = clamp(cur / need, 0, 0.9999);
              xpRes = { leveledUp: leveledUp, level: lvl, progress: player.xpProgress };
            }
            callAudio(audio, 'playXpOrb');
            if (xpRes && xpRes.leveledUp) {
              callAudio(audio, 'playLevelUp');
            }
            orb.alive = false;
            this.xpOrbs.splice(i, 1);
            continue;
          }
        }
      }

      if (!magnetized) {
        if (isWaterBlock(world, orb.x, orb.y + 0.1, orb.z)) {
          orb.vy = Math.min(2.2, orb.vy + 10.0 * dt);
        } else {
          orb.vy = Math.max(TERMINAL_VEL, orb.vy - GRAVITY * 0.78 * dt);
        }
        var drag = orb.onGround ? 6.5 : 1.1;
        orb.vx *= Math.max(0, 1 - drag * dt);
        orb.vz *= Math.max(0, 1 - drag * dt);
      }

      var prevVy = orb.vy;
      moveAABB(world, orb, dt, false);
      if (!magnetized && orb.onGround && prevVy < -2.2) {
        orb.vy = Math.min(4.2, -prevVy * 0.45);
        orb.onGround = false;
      }
    }
  };

  EntityManager.prototype._updateArrows = function (dt, world, player, playerPos, audio) {
    for (var i = this.arrows.length - 1; i >= 0; i--) {
      var a = this.arrows[i];
      a.age += dt;
      if (!a.alive || a.age >= a.maxAge || a.y < -16) {
        this.arrows.splice(i, 1);
        continue;
      }

      if (a.stuck) continue;

      a.vy -= 14.0 * dt;
      var moveX = a.vx * dt;
      var moveY = a.vy * dt;
      var moveZ = a.vz * dt;
      var moveDist = Math.hypot(moveX, moveY, moveZ);
      var steps = Math.max(1, Math.min(12, Math.ceil(moveDist / 0.25)));
      var sx = moveX / steps;
      var sy = moveY / steps;
      var sz = moveZ / steps;
      var isPlayerArrow = (a.owner === 'player' || !!a.fromPlayer);
      var removed = false;

      for (var st = 0; st < steps; st++) {
        var nx = a.x + sx;
        var ny = a.y + sy;
        var nz = a.z + sz;

        // Hit player (hostile arrow)
        if (!isPlayerArrow && playerPos && isPlayerTargetable(player)) {
          if (Math.abs(nx - playerPos[0]) < 0.48 &&
              Math.abs(nz - playerPos[2]) < 0.48 &&
              ny >= playerPos[1] && ny <= playerPos[1] + 1.85) {
            var spd = Math.hypot(a.vx, a.vz) || 1;
            applyPlayerDamage(player, a.damage, [a.vx / spd, 0, a.vz / spd], audio, 'arrow');
            this._spawnArrowHitParticles(nx, ny, nz);
            a.alive = false;
            this.arrows.splice(i, 1);
            removed = true;
            break;
          }
        }

        // Hostile arrow hitting another mob (e.g. Skeleton arrow kills Creeper -> Music Disc drop!)
        if (!isPlayerArrow) {
          var hitOtherMob = false;
          for (var omIdx = 0; omIdx < this.mobs.length; omIdx++) {
            var om = this.mobs[omIdx];
            if (!om.alive || om.id === a.shooterId) continue;
            if (Math.abs(nx - om.x) < om.hw + 0.16 &&
                Math.abs(nz - om.z) < om.hw + 0.16 &&
                ny >= om.y - 0.05 && ny <= om.y + om.h + 0.1) {
              var omSpd = Math.hypot(a.vx, a.vz) || 1;
              this.damageMob(om, a.damage, [a.vx / omSpd, 0, a.vz / omSpd], audio, {
                killerType: a.owner,
                isArrow: true,
                fromPlayer: false
              });
              this._spawnArrowHitParticles(nx, ny, nz);
              a.alive = false;
              this.arrows.splice(i, 1);
              hitOtherMob = true;
              removed = true;
              break;
            }
          }
          if (hitOtherMob) break;
        }

        // Hit mob or End Crystal (player-fired arrow)
        if (isPlayerArrow) {
          var hitCrystal = false;
          for (var cIdx = 0; cIdx < this.endCrystals.length; cIdx++) {
            var cr = this.endCrystals[cIdx];
            if (!cr.alive) continue;
            if (Math.abs(nx - cr.x) < cr.hw + 0.25 &&
                Math.abs(nz - cr.z) < cr.hw + 0.25 &&
                ny >= cr.y - 0.1 && ny <= cr.y + cr.h + 0.2) {
              this.destroyEndCrystal(cr, player, audio);
              a.alive = false;
              this.arrows.splice(i, 1);
              hitCrystal = true;
              removed = true;
              break;
            }
          }
          if (hitCrystal) break;

          var hitMob = false;
          for (var mIdx = 0; mIdx < this.mobs.length; mIdx++) {
            var m = this.mobs[mIdx];
            if (!m.alive) continue;
            if (Math.abs(nx - m.x) < m.hw + 0.16 &&
                Math.abs(nz - m.z) < m.hw + 0.16 &&
                ny >= m.y - 0.05 && ny <= m.y + m.h + 0.1) {
              // Enderman teleports away to dodge arrows!
              if (m.type === 'enderman' && this._teleportEnderman(m, world, m.x, m.z, 5, 14)) {
                m.angry = true;
                m.screaming = true;
                continue;
              }
              // Wither invulnerable phase or Wither Armor (< 50% HP): immune to arrows!
              if (m.type === 'wither' && (m.invulnerable || m.chargeTimer > 0 || m.witherArmor || m.hp <= m.maxHp * 0.5)) {
                a.vx = -a.vx * 0.35;
                a.vy = 2.2;
                a.vz = -a.vz * 0.35;
                a.fromPlayer = false;
                a.owner = 'wither';
                this.spawnPortalParticle(nx, ny, nz);
                hitMob = true;
                break;
              }
              var mSpd = Math.hypot(a.vx, a.vz) || 1;
              this.damageMob(m, a.damage, [a.vx / mSpd, 0, a.vz / mSpd], audio, {
                attacker: player,
                isArrow: true,
                weapon: 'bow'
              });
              emitAdvancement('shoot_bow', { target: m.type });
              this._spawnArrowHitParticles(nx, ny, nz);
              a.alive = false;
              this.arrows.splice(i, 1);
              hitMob = true;
              removed = true;
              break;
            }
          }
          if (hitMob) break;
        }

        // Hit solid block -> stick briefly & emit vibration for Warden/Sculk
        if (isSolidBlock(world, nx, ny, nz)) {
          a.stuck = true;
          a.age = Math.max(a.age, a.maxAge - 3.0);
          this.notifyVibration(nx, ny, nz, 1.15, 'arrow');
          break;
        }

        a.x = nx;
        a.y = ny;
        a.z = nz;
      }

      if (removed) continue;
    }
  };

  EntityManager.prototype._detonateProjectile = function (p, world, player, audio) {
    p.alive = false;
    if (p.kind === 'ghast_fireball') {
      this.triggerExplosion(world, p.x, p.y, p.z, 2.2, player, audio);
    } else if (p.kind === 'potion') {
      for (var i = 0; i < 14; i++) {
        this.spawnPortalParticle(p.x + randRange(-0.8, 0.8), p.y + randRange(0.0, 0.8), p.z + randRange(-0.8, 0.8));
      }
      var pPos = getPlayerPos(player);
      if (pPos && isPlayerTargetable(player)) {
        var d = Math.hypot(pPos[0] - p.x, (pPos[1] + 0.9) - p.y, pPos[2] - p.z);
        if (d <= 2.6) {
          applyPlayerDamage(player, p.damage, [0, 0.3, 0], audio, 'potion');
        }
      }
    } else if (p.kind === 'dragon_breath') {
      this.spawnBreathCloud(p.x, p.y, p.z, 3.6, 6.0);
      this.spawnDragonBreath(p.x, p.y, p.z, 10);
    } else {
      // blaze_fireball
      this.spawnTorchFlame(p.x, p.y, p.z);
    }
  };

  EntityManager.prototype._updateProjectiles = function (dt, world, player, playerPos, audio) {
    for (var i = this.projectiles.length - 1; i >= 0; i--) {
      var p = this.projectiles[i];
      p.age += dt;
      if (!p.alive || p.age >= p.maxAge || p.y < -16) {
        this.projectiles.splice(i, 1);
        continue;
      }

      if (p.gravity) p.vy -= p.gravity * dt;
      var nx = p.x + p.vx * dt;
      var ny = p.y + p.vy * dt;
      var nz = p.z + p.vz * dt;

      if (p.kind === 'ghast_fireball' || p.kind === 'blaze_fireball') {
        if (Math.random() < dt * 18) this.spawnTorchFlame(p.x, p.y, p.z);
      } else if (p.kind === 'dragon_breath') {
        if (Math.random() < dt * 18) this.spawnDragonBreath(p.x, p.y, p.z, 1);
      }

      // Hit player (hostile projectile)
      if (!p.fromPlayer && playerPos && isPlayerTargetable(player)) {
        var pd = Math.hypot(nx - playerPos[0], ny - (playerPos[1] + 0.95), nz - playerPos[2]);
        if (pd < p.radius + 0.55) {
          if (p.kind === 'blaze_fireball') {
            var spd = Math.hypot(p.vx, p.vz) || 1;
            applyPlayerDamage(player, p.damage, [p.vx / spd, 0.2, p.vz / spd], audio, 'blaze');
            if (player && typeof player.fireTimer === 'number') {
              player.fireTimer = Math.max(player.fireTimer, 4.0);
            }
          }
          this._detonateProjectile(p, world, player, audio);
          this.projectiles.splice(i, 1);
          continue;
        }
      }

      // Hit mob (deflected ghast fireball!)
      if (p.fromPlayer) {
        var hitMob = false;
        for (var mIdx = 0; mIdx < this.mobs.length; mIdx++) {
          var m = this.mobs[mIdx];
          if (!m.alive) continue;
          if (Math.abs(nx - m.x) < m.hw + p.radius + 0.4 &&
              Math.abs(nz - m.z) < m.hw + p.radius + 0.4 &&
              ny >= m.y - 0.3 && ny <= m.y + m.h + 0.3) {
            m.hurtCooldown = 0;
            this.damageMob(m, p.damage, [p.vx, 0, p.vz], audio, { attacker: player });
            this._detonateProjectile(p, world, player, audio);
            this.projectiles.splice(i, 1);
            hitMob = true;
            break;
          }
        }
        if (hitMob) continue;
      }

      // Hit solid block
      if (isSolidBlock(world, nx, ny, nz)) {
        this._detonateProjectile(p, world, player, audio);
        this.projectiles.splice(i, 1);
        continue;
      }

      p.x = nx;
      p.y = ny;
      p.z = nz;
    }
  };

  EntityManager.prototype._updateBreathClouds = function (dt, player, playerPos, audio) {
    for (var i = this.breathClouds.length - 1; i >= 0; i--) {
      var c = this.breathClouds[i];
      c.age += dt;
      if (!c.alive || c.age >= c.maxAge) {
        this.breathClouds.splice(i, 1);
        continue;
      }
      if (Math.random() < dt * 14) {
        var a = Math.random() * TWO_PI;
        var r = Math.random() * c.radius;
        this.spawnDragonBreath(c.x + Math.cos(a) * r, c.y + randRange(0.0, 0.7), c.z + Math.sin(a) * r, 1);
      }
      c.dmgTimer += dt;
      if (c.dmgTimer >= 0.65 && playerPos && isPlayerTargetable(player)) {
        c.dmgTimer = 0;
        var hd = Math.hypot(playerPos[0] - c.x, playerPos[2] - c.z);
        if (hd <= c.radius && Math.abs(playerPos[1] - c.y) <= 2.2) {
          applyPlayerDamage(player, 2, null, audio, 'dragon_breath');
        }
      }
    }
  };

  EntityManager.prototype._updateEndCrystals = function (dt) {
    for (var i = this.endCrystals.length - 1; i >= 0; i--) {
      var c = this.endCrystals[i];
      if (!c.alive) {
        this.endCrystals.splice(i, 1);
        continue;
      }
      c.spin += dt * 1.8;
      c.phase += dt * 2.6;
    }
  };

  EntityManager.prototype._updateBoats = function (dt, world, player, audio) {
    for (var i = this.boats.length - 1; i >= 0; i--) {
      var b = this.boats[i];
      if (!b.alive) {
        this.boats.splice(i, 1);
        continue;
      }

      b.inWater = isWaterBlock(world, b.x, b.y + 0.15, b.z) || isWaterBlock(world, b.x, b.y - 0.1, b.z);
      var fwd = 0;
      var turn = 0;

      if (b.rider) {
        var r = b.rider;
        if (r.dead || r.ridingBoat !== b) {
          b.rider = null;
        } else {
          if (r.boatInput) {
            fwd = r.boatInput.forward || 0;
            turn = r.boatInput.turn || 0;
          } else if (r.keys) {
            if (r.keys.KeyW || r.keys.ArrowUp) fwd += 1;
            if (r.keys.KeyS || r.keys.ArrowDown) fwd -= 0.5;
            if (r.keys.KeyA || r.keys.ArrowLeft) turn -= 1;
            if (r.keys.KeyD || r.keys.ArrowRight) turn += 1;
          }
          if (turn !== 0) {
            b.yaw = wrapAngle(b.yaw + turn * 2.2 * dt);
            if (typeof r.yaw === 'number') r.yaw = wrapAngle(r.yaw + turn * 2.2 * dt);
          }
          var maxSpd = b.inWater ? 9.2 : 2.2;
          if (fwd !== 0) {
            var dirX = Math.sin(b.yaw);
            var dirZ = -Math.cos(b.yaw);
            var accel = b.inWater ? 11.0 : 4.5;
            b.vx += dirX * fwd * accel * dt;
            b.vz += dirZ * fwd * accel * dt;
            var curSpd = Math.hypot(b.vx, b.vz);
            if (curSpd > maxSpd) {
              b.vx = (b.vx / curSpd) * maxSpd;
              b.vz = (b.vz / curSpd) * maxSpd;
            }
          }
        }
      }

      // Buoyancy & drag
      if (b.inWater) {
        var surfaceY = Math.floor(b.y) + 0.88;
        if (isWaterBlock(world, b.x, b.y + 0.6, b.z)) surfaceY = Math.floor(b.y + 0.6) + 0.88;
        b.vy += ((surfaceY - b.y) * 14.0 - b.vy * 5.0) * dt;
        var wDrag = Math.max(0, 1 - 1.6 * dt);
        b.vx *= wDrag;
        b.vz *= wDrag;
      } else {
        b.vy = Math.max(TERMINAL_VEL, b.vy - GRAVITY * dt);
        var lDrag = Math.max(0, 1 - (b.onGround ? 7.5 : 1.0) * dt);
        b.vx *= lDrag;
        b.vz *= lDrag;
      }

      moveAABB(world, b, dt, false);

      var spd2d = Math.hypot(b.vx, b.vz);
      b.paddleSpeed = (b.rider && (Math.abs(fwd) > 0.05 || Math.abs(turn) > 0.05)) ? Math.max(1.0, spd2d * 0.4) : 0;
      if (b.paddleSpeed > 0) {
        b.paddlePhase += dt * (4.2 + b.paddleSpeed * 1.2);
        b.paddleSoundTimer -= dt;
        if (b.inWater && b.paddleSoundTimer <= 0) {
          b.paddleSoundTimer = 0.55;
          callAudioAt(audio, 'playBoatPaddle', b.x, b.y + 0.2, b.z);
        }
      }

      // Keep rider positioned in boat seat
      if (b.rider && Array.isArray(b.rider.pos)) {
        b.rider.pos[0] = b.x;
        b.rider.pos[1] = b.y + 0.35;
        b.rider.pos[2] = b.z;
        if (Array.isArray(b.rider.vel)) {
          b.rider.vel[0] = b.vx;
          b.rider.vel[1] = 0;
          b.rider.vel[2] = b.vz;
        }
        b.rider.onGround = true;
      }
    }
  };

  EntityManager.prototype._detonateWitherSkull = function (s, world, player, playerPos, audio) {
    s.alive = false;
    var rad = s.isBlue ? 2.4 : 1.6;
    var ignoreWither = (s.owner && typeof s.owner === 'object') ? s.owner : null;
    this.triggerExplosion(world, s.x, s.y, s.z, rad, player, audio, {
      ignoreMob: ignoreWither,
      breakHardBlocks: !!s.isBlue
    });
    if (playerPos && isPlayerTargetable(player)) {
      var d = Math.hypot(playerPos[0] - s.x, (playerPos[1] + 0.9) - s.y, playerPos[2] - s.z);
      if (d <= rad * 1.8 && player && typeof player.applyEffect === 'function') {
        player.applyEffect('wither', 8, 1);
      }
    }
  };

  EntityManager.prototype._updateWitherSkulls = function (dt, world, player, playerPos, audio) {
    for (var i = this.witherSkulls.length - 1; i >= 0; i--) {
      var s = this.witherSkulls[i];
      s.age += dt;
      if (!s.alive || s.age >= s.maxAge || s.y < -16) {
        this.witherSkulls.splice(i, 1);
        continue;
      }

      var nx = s.x + s.vx * dt;
      var ny = s.y + s.vy * dt;
      var nz = s.z + s.vz * dt;

      // Dark smoke / blue charged trail
      if (Math.random() < dt * 22) {
        this._pushParticle({
          x: s.x, y: s.y, z: s.z,
          vx: randRange(-0.4, 0.4), vy: randRange(-0.2, 0.5), vz: randRange(-0.4, 0.4),
          size: s.isBlue ? 0.16 : 0.14,
          gravity: -0.2,
          age: 0,
          maxAge: 0.4,
          color: s.isBlue ? [0.38, 0.72, 1.0, 0.92] : [0.14, 0.12, 0.18, 0.9],
          fullBright: !!s.isBlue,
          rotY: Math.random() * TWO_PI, rotX: 0, spin: 3, bounce: 0
        });
      }

      // Direct hit on player
      if (playerPos && isPlayerTargetable(player)) {
        var pd = Math.hypot(nx - playerPos[0], ny - (playerPos[1] + 0.95), nz - playerPos[2]);
        if (pd < s.radius + 0.55) {
          var spd = Math.hypot(s.vx, s.vz) || 1;
          applyPlayerDamage(player, s.damage, [s.vx / spd, 0.25, s.vz / spd], audio, 'wither_skull');
          if (player && typeof player.applyEffect === 'function') {
            player.applyEffect('wither', 8, 1);
          }
          this._detonateWitherSkull(s, world, player, playerPos, audio);
          this.witherSkulls.splice(i, 1);
          continue;
        }
      }

      // Hit solid block
      if (isSolidBlock(world, nx, ny, nz)) {
        s.x = nx; s.y = ny; s.z = nz;
        this._detonateWitherSkull(s, world, player, playerPos, audio);
        this.witherSkulls.splice(i, 1);
        continue;
      }

      s.x = nx;
      s.y = ny;
      s.z = nz;
    }
  };

  EntityManager.prototype._findRailAt = function (world, x, y, z) {
    if (!world || typeof world.getBlock !== 'function') return null;
    var B = getBlocks();
    var railId = B.RAIL || 82;
    var pRailId = B.POWERED_RAIL || 83;
    var bx = Math.floor(x);
    var by = Math.floor(y);
    var bz = Math.floor(z);
    var offsets = [0, -1, 1];
    for (var oi = 0; oi < offsets.length; oi++) {
      var ty = by + offsets[oi];
      var bid = world.getBlock(bx, ty, bz);
      if (bid === railId || bid === pRailId) {
        var meta = typeof world.getMeta === 'function' ? (world.getMeta(bx, ty, bz) | 0) : 0;
        return {
          bx: bx,
          by: ty,
          bz: bz,
          id: bid,
          isPoweredRail: bid === pRailId,
          powered: bid === pRailId && !!(meta & 8),
          shape: bid === pRailId ? (meta & 7) : (meta & 15)
        };
      }
    }
    return null;
  };

  EntityManager.prototype._updateMinecarts = function (dt, world, player, audio) {
    var SQRT1_2 = Math.SQRT1_2;
    for (var i = this.minecarts.length - 1; i >= 0; i--) {
      var cart = this.minecarts[i];
      if (!cart.alive || cart.y < -16) {
        if (cart.rider && cart.rider.ridingMinecart === cart) {
          cart.rider.ridingMinecart = null;
        }
        this.minecarts.splice(i, 1);
        continue;
      }

      // Validate rider & read W/S nudge input
      var fwd = 0;
      var rider = cart.rider;
      if (rider) {
        if (rider.dead || rider.ridingMinecart !== cart) {
          cart.rider = null;
          rider = null;
        } else if (rider.minecartInput && typeof rider.minecartInput.forward === 'number') {
          fwd = rider.minecartInput.forward;
        } else if (rider.boatInput && typeof rider.boatInput.forward === 'number') {
          fwd = rider.boatInput.forward;
        } else if (rider.keys) {
          if (rider.keys.KeyW || rider.keys.ArrowUp) fwd += 1;
          if (rider.keys.KeyS || rider.keys.ArrowDown) fwd -= 1;
        }
      }

      var prevX = cart.x;
      var prevZ = cart.z;
      var rail = this._findRailAt(world, cart.x, cart.y, cart.z);

      if (rail) {
        cart.onRail = true;
        cart.onGround = true;
        cart.railShape = rail.shape;

        var shape = rail.shape;
        var ax = 0, az = 1;
        var slopeAccel = 0;
        var targetY = rail.by + 0.06;
        var fracX = clamp(cart.x - rail.bx, 0, 1);
        var fracZ = clamp(cart.z - rail.bz, 0, 1);
        var curveMidX = null, curveMidZ = null;
        var pitch = 0;

        if (shape === 0) {
          // Straight N-S
          ax = 0; az = 1;
          cart.x = rail.bx + 0.5;
        } else if (shape === 1) {
          // Straight E-W
          ax = 1; az = 0;
          cart.z = rail.bz + 0.5;
        } else if (shape === 2) {
          // Ascending East (+X)
          ax = 1; az = 0;
          cart.z = rail.bz + 0.5;
          targetY = rail.by + fracX + 0.06;
          slopeAccel = -9.0;
          pitch = -0.785;
        } else if (shape === 3) {
          // Ascending West (-X)
          ax = 1; az = 0;
          cart.z = rail.bz + 0.5;
          targetY = rail.by + (1.0 - fracX) + 0.06;
          slopeAccel = 9.0;
          pitch = 0.785;
        } else if (shape === 4) {
          // Ascending North (-Z)
          ax = 0; az = 1;
          cart.x = rail.bx + 0.5;
          targetY = rail.by + (1.0 - fracZ) + 0.06;
          slopeAccel = 9.0;
          pitch = 0.785;
        } else if (shape === 5) {
          // Ascending South (+Z)
          ax = 0; az = 1;
          cart.x = rail.bx + 0.5;
          targetY = rail.by + fracZ + 0.06;
          slopeAccel = -9.0;
          pitch = -0.785;
        } else if (shape === 6) {
          // Curved SE
          ax = SQRT1_2; az = -SQRT1_2;
          curveMidX = rail.bx + 0.75; curveMidZ = rail.bz + 0.75;
        } else if (shape === 7) {
          // Curved SW
          ax = -SQRT1_2; az = -SQRT1_2;
          curveMidX = rail.bx + 0.25; curveMidZ = rail.bz + 0.75;
        } else if (shape === 8) {
          // Curved NW
          ax = -SQRT1_2; az = SQRT1_2;
          curveMidX = rail.bx + 0.25; curveMidZ = rail.bz + 0.25;
        } else if (shape === 9) {
          // Curved NE
          ax = SQRT1_2; az = SQRT1_2;
          curveMidX = rail.bx + 0.75; curveMidZ = rail.bz + 0.25;
        }

        // Project horizontal velocity onto rail tangent preserving speed
        var spd = Math.hypot(cart.vx, cart.vz);
        var dot = cart.vx * ax + cart.vz * az;
        var vAlong = spd > 1e-4 ? (dot >= 0 ? spd : -spd) : 0;

        // Slope gravity
        vAlong += slopeAccel * dt;

        // Rider W/S nudge along rail axis
        if (rider && Math.abs(fwd) > 0.05) {
          var rYaw = typeof rider.yaw === 'number' ? rider.yaw : cart.yaw;
          var lookDot = Math.sin(rYaw) * ax + (-Math.cos(rYaw)) * az;
          var nudgeDir = (lookDot >= 0 ? 1 : -1) * (fwd > 0 ? 1 : -1);
          if (nudgeDir > 0 && vAlong < 5.0) {
            vAlong = Math.min(5.0, vAlong + 8.0 * dt);
          } else if (nudgeDir < 0 && vAlong > -5.0) {
            vAlong = Math.max(-5.0, vAlong - 8.0 * dt);
          }
        }

        // Powered Rail acceleration (up to 12.0 blk/s) vs unpowered clean braking
        if (rail.isPoweredRail) {
          if (rail.powered) {
            if (Math.abs(vAlong) < 0.25) {
              var boostSign = 1;
              if (rider) {
                var ry = typeof rider.yaw === 'number' ? rider.yaw : cart.yaw;
                boostSign = (Math.sin(ry) * ax + (-Math.cos(ry)) * az) >= 0 ? 1 : -1;
              } else if (isSolidBlock(world, rail.bx - Math.round(ax), rail.by, rail.bz - Math.round(az))) {
                boostSign = 1;
              } else if (isSolidBlock(world, rail.bx + Math.round(ax), rail.by, rail.bz + Math.round(az))) {
                boostSign = -1;
              }
              vAlong = boostSign * Math.max(2.5, Math.abs(vAlong));
            }
            var sgn = vAlong >= 0 ? 1 : -1;
            vAlong = sgn * Math.min(12.0, Math.abs(vAlong) + 18.0 * dt);
          } else {
            vAlong *= Math.max(0, 1 - 12.0 * dt);
            if (Math.abs(vAlong) < 0.12) vAlong = 0;
          }
        } else {
          // Smooth low-drag rail glide
          vAlong *= Math.max(0, 1 - 0.35 * dt);
          vAlong = clamp(vAlong, -12.0, 12.0);
        }

        cart.vx = ax * vAlong;
        cart.vz = az * vAlong;
        cart.vy = 0;
        cart.speed = Math.abs(vAlong);
        cart.pitch = (vAlong < 0) ? -pitch : pitch;

        // Keep curved carts snapped cleanly to the curve centerline
        if (curveMidX !== null) {
          var ox = cart.x - curveMidX;
          var oz = cart.z - curveMidZ;
          var alongOff = ox * ax + oz * az;
          var snapX = curveMidX + ax * alongOff;
          var snapZ = curveMidZ + az * alongOff;
          cart.x += (snapX - cart.x) * Math.min(1, dt * 16.0);
          cart.z += (snapZ - cart.z) * Math.min(1, dt * 16.0);
        }

        // Advance along rail & check solid barrier
        var nx = cart.x + cart.vx * dt;
        var nz = cart.z + cart.vz * dt;
        var nbx = Math.floor(nx);
        var nbz = Math.floor(nz);
        var checkY = Math.floor(targetY + 0.35);
        var blockedAhead = (nbx !== rail.bx || nbz !== rail.bz) &&
          isSolidBlock(world, nbx, checkY, nbz) &&
          !this._findRailAt(world, nx, targetY + 0.65, nz);

        if (blockedAhead) {
          cart.vx = 0;
          cart.vz = 0;
          cart.speed = 0;
        } else {
          cart.x = nx;
          cart.z = nz;
        }

        // Recompute slope Y after horizontal step for smooth 45-deg climb/descent
        if (shape >= 2 && shape <= 5) {
          var nfX = clamp(cart.x - rail.bx, 0, 1);
          var nfZ = clamp(cart.z - rail.bz, 0, 1);
          if (shape === 2) targetY = rail.by + nfX + 0.06;
          else if (shape === 3) targetY = rail.by + (1.0 - nfX) + 0.06;
          else if (shape === 4) targetY = rail.by + (1.0 - nfZ) + 0.06;
          else if (shape === 5) targetY = rail.by + nfZ + 0.06;
        }
        cart.y = targetY;

        // Rolling audio
        if (cart.speed > 0.5) {
          cart.rollSoundTimer -= dt;
          if (cart.rollSoundTimer <= 0) {
            cart.rollSoundTimer = 0.35;
            callAudioDirect(audio, 'playMinecartRoll', cart.speed, cart.x, cart.y, cart.z);
          }
        }
      } else {
        // Off-rail fallback physics
        cart.onRail = false;
        cart.pitch = 0;
        cart.vy = Math.max(TERMINAL_VEL, cart.vy - GRAVITY * dt);
        var drag = Math.max(0, 1 - (cart.onGround ? 6.0 : 1.0) * dt);
        cart.vx *= drag;
        cart.vz *= drag;
        moveAABB(world, cart, dt, false);
        cart.speed = Math.hypot(cart.vx, cart.vz);
      }

      if (cart.speed > 0.15) {
        cart.yaw = lerpAngle(cart.yaw, Math.atan2(cart.vx, -cart.vz), dt * 12.0);
      }

      // Sync rider seat & track distance ridden for 'minecart_ride' advancement (16 blocks)
      if (rider) {
        var stepDist = Math.hypot(cart.x - prevX, cart.z - prevZ);
        if (cart.onRail && stepDist > 0) {
          cart.distanceRidden += stepDist;
          if (cart.distanceRidden >= 16.0 && !cart.advancementEmitted) {
            cart.advancementEmitted = true;
            emitAdvancement('minecart_ride', { distance: cart.distanceRidden });
          }
        }
        if (Array.isArray(rider.pos)) {
          rider.pos[0] = cart.x;
          rider.pos[1] = cart.y + 0.35;
          rider.pos[2] = cart.z;
        }
        if (Array.isArray(rider.vel)) {
          rider.vel[0] = cart.vx;
          rider.vel[1] = 0;
          rider.vel[2] = cart.vz;
        }
        rider.onGround = true;
      }
    }
  };

  EntityManager.prototype._updateThrownEyes = function (dt, world, audio) {
    var I = getItems();
    for (var i = this.thrownEyes.length - 1; i >= 0; i--) {
      var eye = this.thrownEyes[i];
      if (!eye.alive) {
        this.thrownEyes.splice(i, 1);
        continue;
      }

      eye.age += dt;
      eye.spin += dt * 6.0;

      // Violet homing trail particles
      if (Math.random() < dt * 20) {
        this.spawnPortalParticle(eye.x + randRange(-0.15, 0.15), eye.y + randRange(-0.15, 0.15), eye.z + randRange(-0.15, 0.15));
      }

      if (eye.phase === 'flying') {
        var t = clamp(eye.age / (eye.flightDuration || 1.6), 0, 1);
        var ease = 1 - (1 - t) * (1 - t);
        eye.x = eye.startX + (eye.destX - eye.startX) * ease;
        eye.z = eye.startZ + (eye.destZ - eye.startZ) * ease;
        eye.y = eye.startY + (eye.destY - eye.startY) * Math.sin(t * HALF_PI);
        if (t >= 1) {
          eye.phase = 'hovering';
          eye.hoverTimer = 1.2;
        }
      } else {
        eye.hoverTimer -= dt;
        eye.y = eye.destY + Math.sin(this._time * 6.0 + eye.id) * 0.12;
        if (eye.hoverTimer <= 0) {
          eye.alive = false;
          if (Math.random() < 0.80) {
            this.spawnDrop(eye.x, eye.y, eye.z, I.EYE_OF_ENDER || 171, 1);
          } else {
            for (var p = 0; p < 14; p++) {
              this.spawnPortalParticle(eye.x + randRange(-0.4, 0.4), eye.y + randRange(-0.4, 0.4), eye.z + randRange(-0.4, 0.4));
            }
            callAudioAt(audio, 'playHit', eye.x, eye.y, eye.z);
          }
          this.thrownEyes.splice(i, 1);
        }
      }
    }
  };

  EntityManager.prototype._updateBobbers = function (dt, world, player, playerPos, audio) {
    for (var i = this.bobbers.length - 1; i >= 0; i--) {
      var b = this.bobbers[i];
      if (!b.alive) {
        this.bobbers.splice(i, 1);
        continue;
      }

      b.age += dt;
      var owner = b.owner || player;
      var oPos = getPlayerPos(owner) || playerPos;
      var tooFar = oPos && Math.hypot(b.x - oPos[0], b.y - oPos[1], b.z - oPos[2]) > 34;

      if (b.age >= b.maxAge || b.y < -16 || tooFar || (owner && owner.dead)) {
        b.alive = false;
        if (owner && owner.fishingBobber === b) owner.fishingBobber = null;
        this.bobbers.splice(i, 1);
        continue;
      }

      var inWaterNow = isWaterBlock(world, b.x, b.y, b.z) || isWaterBlock(world, b.x, b.y - 0.15, b.z);

      if (b.state === 'cast') {
        if (inWaterNow) {
          b.state = 'floating';
          b.inWater = true;
          b.waterSurfaceY = Math.floor(b.y) + 0.88;
          if (isWaterBlock(world, b.x, b.y + 0.4, b.z)) b.waterSurfaceY = Math.floor(b.y + 0.4) + 0.88;
          b.y = b.waterSurfaceY;
          b.vx *= 0.2;
          b.vy = 0;
          b.vz *= 0.2;
          b.biteTimer = randRange(3.5, 10.0);
          this.spawnSplash(b.x, b.waterSurfaceY, b.z);
        } else {
          b.vy = Math.max(TERMINAL_VEL, b.vy - 18.0 * dt);
          moveAABB(world, b, dt, false);
          if (b.onGround) {
            b.vx *= Math.max(0, 1 - 10.0 * dt);
            b.vz *= Math.max(0, 1 - 10.0 * dt);
          }
        }
      } else if (b.state === 'floating') {
        b.inWater = true;
        b.vx *= Math.max(0, 1 - 4.0 * dt);
        b.vz *= Math.max(0, 1 - 4.0 * dt);
        b.x += b.vx * dt;
        b.z += b.vz * dt;
        b.y = b.waterSurfaceY + Math.sin(this._time * 3.5 + b.id) * 0.04;

        b.biteTimer -= dt;
        if (b.biteTimer <= 0) {
          b.state = 'biting';
          b.biteWindow = 1.8;
          b.splashTimer = 0.25;
          b.y = b.waterSurfaceY - 0.35;
          this.spawnSplash(b.x, b.waterSurfaceY, b.z);
          callAudio(audio, 'playFishingSplash');
        }
      } else if (b.state === 'biting') {
        b.inWater = true;
        b.y = b.waterSurfaceY - 0.32 + Math.sin(this._time * 24.0) * 0.06;
        b.splashTimer -= dt;
        if (b.splashTimer <= 0) {
          b.splashTimer = 0.32;
          this.spawnSplash(b.x, b.waterSurfaceY, b.z);
        }
        b.biteWindow -= dt;
        if (b.biteWindow <= 0) {
          b.state = 'floating';
          b.biteTimer = randRange(3.5, 10.0);
          b.y = b.waterSurfaceY;
        }
      }
    }
  };

  EntityManager.prototype._updateAmbientParticles = function (dt, world, playerPos) {
    if (!world || !playerPos || typeof world.getBlock !== 'function') return;
    this._ambientTimer -= dt;
    if (this._ambientTimer > 0) return;
    this._ambientTimer = 0.12;

    var B = getBlocks();
    var torchId = B.TORCH || 32;
    var fireId = B.FIRE || 54;
    var portalId = B.PORTAL || 46;
    var px = Math.floor(playerPos[0]);
    var py = Math.floor(playerPos[1]);
    var pz = Math.floor(playerPos[2]);

    for (var probe = 0; probe < 36; probe++) {
      var bx = px + randInt(-9, 9);
      var by = clamp(py + randInt(-4, 6), 1, 126);
      var bz = pz + randInt(-9, 9);
      if (typeof world.getChunk === 'function' && !world.getChunk(bx >> 4, bz >> 4)) continue;
      var bid = world.getBlock(bx, by, bz);
      if (bid === torchId) {
        this.spawnTorchFlame(bx + 0.5, by + 0.72, bz + 0.5);
      } else if (bid === fireId) {
        this.spawnTorchFlame(bx + randRange(0.2, 0.8), by + randRange(0.25, 0.7), bz + randRange(0.2, 0.8));
      } else if (bid === portalId) {
        this.spawnPortalParticle(bx + randRange(0.15, 0.85), by + randRange(0.1, 0.9), bz + randRange(0.15, 0.85));
      }
    }
  };

  EntityManager.prototype._updateParticles = function (dt, world) {
    for (var i = this.particles.length - 1; i >= 0; i--) {
      var p = this.particles[i];
      p.age += dt;
      if (p.age >= p.maxAge) {
        this.particles.splice(i, 1);
        continue;
      }
      if (p.drag) {
        var dMul = Math.max(0, 1 - p.drag * dt);
        p.vx *= dMul;
        p.vy *= dMul;
        p.vz *= dMul;
      }
      p.vy -= (p.gravity || 0) * dt;
      var nx = p.x + p.vx * dt;
      var ny = p.y + p.vy * dt;
      var nz = p.z + p.vz * dt;

      if (p.bounce && p.vy < 0 && isSolidBlock(world, nx, ny - p.size * 0.5, nz)) {
        ny = Math.floor(ny - p.size * 0.5) + 1.0 + p.size * 0.5;
        p.vy = -p.vy * p.bounce;
        p.vx *= 0.6;
        p.vz *= 0.6;
      }

      p.x = nx;
      p.y = ny;
      p.z = nz;
      p.rotY += (p.spin || 0) * dt;
    }
  };

  EntityManager.prototype.update = function (dt, world, player, dayTime, audio) {
    // Auto-detect swapped (audio, dayTime) arguments from legacy callers/tests
    var resolvedDayTime = dayTime;
    var resolvedAudio = audio;
    if ((typeof dayTime === 'object' && dayTime !== null) || (typeof dayTime !== 'number' && typeof audio === 'number')) {
      resolvedAudio = dayTime;
      resolvedDayTime = audio;
    }
    if (typeof resolvedDayTime !== 'number' || !isFinite(resolvedDayTime)) {
      resolvedDayTime = 0.25;
    }

    var clampedDt = clamp(typeof dt === 'number' && isFinite(dt) ? dt : 0.016, 0, 0.1);
    var activeWorld = world || this.world;
    if (world) this.world = world;
    var activeAudio = getAudio(resolvedAudio, this.audio);
    var playerPos = getPlayerPos(player);
    this._lastPlayerPos = playerPos;

    this._time += clampedDt;

    if (activeWorld && activeWorld.dimension === 'end') {
      this.ensureEndArenaEntities(activeWorld);
    }

    // Periodic natural mob spawning
    this._spawnTimer -= clampedDt;
    if (this._spawnTimer <= 0) {
      this._spawnTimer = 2.6;
      this._tryNaturalSpawning(activeWorld, playerPos, resolvedDayTime);
    }

    // Drain village/structure pendingMobSpawns queued by newly generated chunks
    this._drainPendingWorldSpawns(activeWorld, playerPos);

    // Update Deep Dark Darkness pulse & Shrieker timers + player footstep vibrations
    this._updateDeepDarkState(clampedDt, activeWorld, player, playerPos, activeAudio);

    this._updateMobs(clampedDt, activeWorld, player, playerPos, resolvedDayTime, activeAudio);
    this._updateDrops(clampedDt, activeWorld, player, playerPos, activeAudio);
    this._updateXPOrbs(clampedDt, activeWorld, player, playerPos, activeAudio);
    this._updateTNTs(clampedDt, activeWorld, player, activeAudio);
    this._updateArrows(clampedDt, activeWorld, player, playerPos, activeAudio);
    this._updateProjectiles(clampedDt, activeWorld, player, playerPos, activeAudio);
    this._updateWitherSkulls(clampedDt, activeWorld, player, playerPos, activeAudio);
    this._updateBreathClouds(clampedDt, player, playerPos, activeAudio);
    this._updateEndCrystals(clampedDt);
    this._updateBoats(clampedDt, activeWorld, player, activeAudio);
    this._updateMinecarts(clampedDt, activeWorld, player, activeAudio);
    this._updateThrownEyes(clampedDt, activeWorld, activeAudio);
    this._updateBobbers(clampedDt, activeWorld, player, playerPos, activeAudio);
    this._updateAmbientParticles(clampedDt, activeWorld, playerPos);
    this._updateParticles(clampedDt, activeWorld);

    this.boxes = this.getRenderBoxes(activeWorld);
    return this.boxes;
  };

  var FALLBACK_MOB_COLORS = {
    chicken: [[0.96, 0.96, 0.96, 1], [0.92, 0.72, 0.22, 1]],
    wolf: [[0.82, 0.80, 0.76, 1], [0.46, 0.44, 0.42, 1]],
    horse: [[0.52, 0.34, 0.20, 1], [0.24, 0.16, 0.10, 1]],
    rabbit: [[0.72, 0.60, 0.46, 1], [0.94, 0.90, 0.86, 1]],
    squid: [[0.18, 0.28, 0.46, 1], [0.12, 0.18, 0.32, 1]],
    villager: [[0.52, 0.36, 0.22, 1], [0.76, 0.56, 0.44, 1]],
    iron_golem: [[0.84, 0.82, 0.78, 1], [0.44, 0.56, 0.38, 1]],
    baby_zombie: [[0.34, 0.58, 0.28, 1], [0.16, 0.56, 0.62, 1]],
    chicken_jockey: [[0.96, 0.96, 0.96, 1], [0.34, 0.58, 0.28, 1]],
    spider: [[0.16, 0.14, 0.16, 1], [0.85, 0.10, 0.10, 1]],
    enderman: [[0.08, 0.08, 0.10, 1], [0.82, 0.22, 0.96, 1]],
    slime: [[0.42, 0.84, 0.34, 0.85], [0.26, 0.62, 0.20, 1]],
    witch: [[0.34, 0.18, 0.44, 1], [0.74, 0.58, 0.46, 1]],
    ghast: [[0.96, 0.96, 0.98, 1], [0.82, 0.82, 0.86, 1]],
    zombified_piglin: [[0.82, 0.56, 0.58, 1], [0.38, 0.56, 0.28, 1]],
    blaze: [[0.98, 0.74, 0.14, 1], [1.0, 0.42, 0.08, 1]],
    magma_cube: [[0.24, 0.10, 0.08, 1], [0.98, 0.44, 0.08, 1]],
    ender_dragon: [[0.10, 0.09, 0.12, 1], [0.80, 0.20, 0.95, 1]],
    wither_skeleton: [[0.14, 0.13, 0.15, 1], [0.24, 0.23, 0.26, 1]],
    wither: [[0.10, 0.10, 0.12, 1], [0.35, 0.65, 0.98, 1]],
    warden: [[0.06, 0.18, 0.22, 1], [0.18, 0.88, 0.90, 1]]
  };

  // =========================================================================
  // v4 Vibration Detection, Sculk Shrieker Summoning & Warden Sonic Boom APIs
  // =========================================================================
  EntityManager.prototype._spawnWardenSculkPulse = function (x, y, z, count) {
    var n = count || 4;
    for (var i = 0; i < n; i++) {
      if (this.particles.length >= MAX_PARTICLES) this.particles.shift();
      this.particles.push({
        x: x + randRange(-0.45, 0.45),
        y: y + randRange(-0.35, 0.35),
        z: z + randRange(-0.45, 0.45),
        vx: randRange(-0.8, 0.8),
        vy: randRange(0.4, 1.8),
        vz: randRange(-0.8, 0.8),
        gravity: 0,
        drag: 1.4,
        size: randRange(0.10, 0.20),
        age: 0,
        maxAge: randRange(0.45, 0.9),
        color: [0.18, 0.90, 0.92, 0.95],
        fullBright: true,
        rotY: Math.random() * TWO_PI,
        rotX: 0,
        spin: randRange(-3, 3)
      });
    }
  };

  EntityManager.prototype._fireWardenSonicBoom = function (warden, targetPos, player, targetable, audio) {
    var sx = warden.x;
    var sy = warden.y + 1.65;
    var sz = warden.z;
    var tx = targetPos[0];
    var ty = targetPos[1];
    var tz = targetPos[2];
    var dx = tx - sx;
    var dy = ty - sy;
    var dz = tz - sz;
    var dist = Math.hypot(dx, dy, dz) || 1;
    var nx = dx / dist, ny = dy / dist, nz = dz / dist;

    // Emit glowing expanding cyan sonic-boom shockwave rings along piercing beam path
    var steps = clamp(Math.ceil(dist * 1.4), 5, 22);
    for (var s = 1; s <= steps; s++) {
      var frac = s / steps;
      var bx = sx + dx * frac;
      var by = sy + dy * frac;
      var bz = sz + dz * frac;
      for (var r = 0; r < 2; r++) {
        if (this.particles.length >= MAX_PARTICLES) this.particles.shift();
        this.particles.push({
          x: bx + randRange(-0.18, 0.18),
          y: by + randRange(-0.18, 0.18),
          z: bz + randRange(-0.18, 0.18),
          vx: nx * 1.2 + randRange(-0.5, 0.5),
          vy: ny * 1.2 + randRange(-0.5, 0.5),
          vz: nz * 1.2 + randRange(-0.5, 0.5),
          gravity: 0,
          drag: 2.0,
          size: 0.34 + frac * 0.22,
          age: 0,
          maxAge: 0.55 + frac * 0.25,
          color: r === 0 ? [0.22, 0.95, 0.98, 0.98] : [0.78, 1.0, 1.0, 0.92],
          fullBright: true,
          rotY: Math.atan2(dx, dz),
          rotX: 0,
          spin: 6.0
        });
      }
    }

    if (audio && typeof audio.playSonicBoom === 'function') {
      try { audio.playSonicBoom(sx, sy, sz); } catch (_) {}
    } else {
      playMobSfx(audio, 'warden', 'sonic_boom', sx, sy, sz);
    }
    this._emitEntityEvent('warden_sonic_boom', {
      mobId: warden.id,
      from: [sx, sy, sz],
      to: [tx, ty, tz]
    });

    // Piercing sonic boom hits target through walls/pillars within beam corridor
    if (targetable && player) {
      var pPos = getPlayerPos(player);
      if (pPos) {
        var hitDist = Math.hypot(pPos[0] - tx, (pPos[1] + 1.0) - ty, pPos[2] - tz);
        if (hitDist <= 3.2) {
          applyPlayerDamage(player, 12, [nx * 1.4, 0.9, nz * 1.4], audio, 'warden_sonic_boom');
        }
      }
    }
  };

  EntityManager.prototype.triggerSculkShrieker = function (x, y, z, world, audio) {
    var activeWorld = world || this.world;
    var activeAudio = getAudio(audio, this.audio);
    this.shriekerWarnings = (this.shriekerWarnings || 0) + 1;
    this.shriekerCooldown = 5.0;
    this._shriekerDecayTimer = 180.0;
    this.playerDarknessTarget = 0.92;
    this.playerDarknessTimer = Math.max(this.playerDarknessTimer || 0, 7.0);
    this._spawnWardenSculkPulse(x + 0.5, y + 0.7, z + 0.5, 10);

    playMobSfx(activeAudio, 'warden', 'shriek', x, y + 0.8, z);
    this._emitEntityEvent('shrieker_warning', {
      x: x, y: y, z: z,
      warningLevel: this.shriekerWarnings
    });

    if (this.shriekerWarnings >= 3) {
      this.shriekerWarnings = 0;
      // Avoid duplicate Wardens in the same cavern
      for (var i = 0; i < this.mobs.length; i++) {
        var ex = this.mobs[i];
        if (ex.alive && ex.type === 'warden' && Math.hypot(ex.x - x, ex.y - y, ex.z - z) < 48) {
          ex.anger = Math.min(150, (ex.anger || 0) + 60);
          ex.investigatePos = { x: x, y: y, z: z };
          ex.investigateTimer = 10.0;
          return { summoned: false, warden: ex, warningLevel: 3 };
        }
      }
      var sy = y + 0.2;
      if (activeWorld && typeof activeWorld.getBlock === 'function') {
        for (var dy = 0; dy <= 3; dy++) {
          if (!isSolidBlock(activeWorld, x + 0.5, y + dy + 1, z + 0.5)) {
            sy = y + dy + 0.1;
            break;
          }
        }
      }
      var warden = this.spawnMob('warden', x + 0.5, sy, z + 0.5, { anger: 95, roarTimer: 1.8 });
      warden.investigatePos = { x: x + 0.5, y: sy, z: z + 0.5 };
      warden.investigateTimer = 12.0;
      this._spawnWardenSculkPulse(warden.x, warden.y + 1.5, warden.z, 16);
      this._emitEntityEvent('warden_summoned', { mobId: warden.id, x: warden.x, y: warden.y, z: warden.z });
      return { summoned: true, warden: warden, warningLevel: 3 };
    }
    return { summoned: false, warden: null, warningLevel: this.shriekerWarnings };
  };

  EntityManager.prototype.notifyVibration = function (x, y, z, strength, source) {
    var str = (typeof strength === 'number' && isFinite(strength)) ? clamp(strength, 0.25, 3.0) : 1.0;
    var radius = 16.0 + str * 8.0;
    var alerted = 0;

    for (var i = 0; i < this.mobs.length; i++) {
      var m = this.mobs[i];
      if (!m.alive || m.type !== 'warden') continue;
      var dist = Math.hypot(m.x - x, m.y - y, m.z - z);
      if (dist <= radius) {
        m.investigatePos = { x: x, y: y, z: z };
        m.investigateTimer = 8.0;
        var gain = Math.round((24 + (1 - dist / radius) * 18) * str);
        m.anger = Math.min(150, (m.anger || 0) + gain);
        alerted++;
      }
    }

    // Check for nearby Sculk Sensor / Sculk Shrieker blocks within 7 blocks
    var activeWorld = this.world;
    var B = getBlocks();
    var sensorId = B.SCULK_SENSOR || 107;
    var shriekerId = B.SCULK_SHRIEKER || 108;
    var triggeredShrieker = null;
    if (activeWorld && typeof activeWorld.getBlock === 'function' && (this.shriekerCooldown || 0) <= 0) {
      var ix = Math.floor(x), iy = Math.floor(y), iz = Math.floor(z);
      var foundSensor = false;
      var shriekerPos = null;
      for (var dy = -3; dy <= 3; dy++) {
        for (var dz = -6; dz <= 6; dz++) {
          for (var dx = -6; dx <= 6; dx++) {
            var bid = activeWorld.getBlock(ix + dx, iy + dy, iz + dz);
            if (bid === sensorId) {
              foundSensor = true;
            } else if (bid === shriekerId && !shriekerPos) {
              shriekerPos = [ix + dx, iy + dy, iz + dz];
            }
          }
        }
      }
      if (foundSensor) {
        this._spawnWardenSculkPulse(x, y + 0.5, z, 4);
        this._emitEntityEvent('sculk_sensor_pulse', { x: x, y: y, z: z, strength: str, source: source || 'vibration' });
      }
      if (shriekerPos) {
        triggeredShrieker = this.triggerSculkShrieker(shriekerPos[0], shriekerPos[1], shriekerPos[2], activeWorld, this.audio);
      }
    }

    return { alertedWardens: alerted, shriek: triggeredShrieker };
  };

  EntityManager.prototype._drainPendingWorldSpawns = function (world, playerPos) {
    if (!world || !Array.isArray(world._pendingMobSpawns) || world._pendingMobSpawns.length === 0) return;
    var maxPerTick = 8;
    var spawned = 0;
    while (world._pendingMobSpawns.length > 0 && spawned < maxPerTick) {
      var entry = world._pendingMobSpawns.shift();
      if (!entry || !entry.type || typeof entry.wx !== 'number') continue;
      if (playerPos && Math.hypot(entry.wx - playerPos[0], entry.wz - playerPos[2]) > 96) continue;
      // Avoid spawning duplicates at the exact same spot
      var dup = false;
      for (var i = 0; i < this.mobs.length; i++) {
        var m = this.mobs[i];
        if (m.alive && m.type === entry.type && Math.hypot(m.x - entry.wx, m.z - entry.wz) < 1.5) {
          dup = true;
          break;
        }
      }
      if (dup) continue;
      this.spawnMob(entry.type, entry.wx, entry.wy, entry.wz, {
        profession: entry.profession,
        homeBell: entry.homeBell,
        customName: entry.customName
      });
      spawned++;
    }
  };

  EntityManager.prototype._updateDeepDarkState = function (dt, world, player, playerPos, audio) {
    if (this.shriekerCooldown > 0) this.shriekerCooldown = Math.max(0, this.shriekerCooldown - dt);
    if (this._shriekerDecayTimer > 0) {
      this._shriekerDecayTimer -= dt;
      if (this._shriekerDecayTimer <= 0 && this.shriekerWarnings > 0) {
        this.shriekerWarnings = Math.max(0, this.shriekerWarnings - 1);
        this._shriekerDecayTimer = this.shriekerWarnings > 0 ? 180.0 : 0;
      }
    }
    if (this.playerDarknessTimer > 0) {
      this.playerDarknessTimer = Math.max(0, this.playerDarknessTimer - dt);
      if (this.playerDarknessTimer <= 0) {
        this.playerDarknessTarget = 0;
      }
    } else if (this.playerDarknessTarget > 0) {
      this.playerDarknessTarget = Math.max(0, this.playerDarknessTarget - dt * 0.5);
    }
    if (player) {
      player.darknessTarget = this.playerDarknessTarget;
    }

    // Automatic non-crouching player footstep vibration emitter (when near a Warden or deep underground y <= 24)
    if (this._stepVibrationCooldown > 0) this._stepVibrationCooldown = Math.max(0, this._stepVibrationCooldown - dt);
    if (playerPos && player && !player.sneaking && !player.crouching) {
      var prev = this._lastPlayerStepPos;
      if (prev) {
        var moved = Math.hypot(playerPos[0] - prev[0], playerPos[2] - prev[2]);
        if (moved > 0.35 && this._stepVibrationCooldown <= 0) {
          var hasWarden = false;
          for (var i = 0; i < this.mobs.length; i++) {
            if (this.mobs[i].alive && this.mobs[i].type === 'warden') { hasWarden = true; break; }
          }
          if (hasWarden || playerPos[1] <= 24) {
            this._stepVibrationCooldown = 0.75;
            this.notifyVibration(playerPos[0], playerPos[1], playerPos[2], player.sprinting ? 1.4 : 0.85, 'footstep');
          }
        }
      }
      this._lastPlayerStepPos = [playerPos[0], playerPos[1], playerPos[2]];
    }
  };

  EntityManager.prototype._emitMobBoxes = function (out, m, world) {
    var startIdx = out.length;
    var light = samplePackedLight(world, m.x, m.y + m.h * 0.5, m.z);
    var flash = m.hurtFlash;
    var bodyRotY = -m.yaw;
    var legSwing = Math.sin(m.walkPhase) * 0.68 * m.walkAmp;
    var scale = m.scale || 1.0;
    var deathTip = m.dying ? Math.min(1, m.deathTimer / Math.max(0.01, (m.deathDuration || 0.75) * 0.7)) * HALF_PI : 0;

    if (m.type === 'pig') {
      var pink = [0.94, 0.64, 0.68, 1];
      var pinkDark = [0.85, 0.54, 0.58, 1];
      var snout = [0.96, 0.70, 0.73, 1];
      var eyeW = [0.98, 0.98, 0.98, 1];
      var eyeB = [0.10, 0.10, 0.12, 1];
      emitPart(out, m.x, m.y, m.z, bodyRotY, scale, 0, 0.54, 0, 0, 0, 0, 0.62, 0.48, 0.94, 0, deathTip, pink, light, flash);
      emitPart(out, m.x, m.y, m.z, bodyRotY, scale, 0, 0.66, -0.45, 0, 0, -0.20, 0.48, 0.46, 0.46, m.headPitch, deathTip, pink, light, flash);
      emitPart(out, m.x, m.y, m.z, bodyRotY, scale, 0, 0.66, -0.45, 0, -0.07, -0.45, 0.24, 0.16, 0.09, m.headPitch, deathTip, snout, light, flash);
      emitPart(out, m.x, m.y, m.z, bodyRotY, scale, 0, 0.66, -0.45, -0.06, -0.07, -0.50, 0.05, 0.06, 0.03, m.headPitch, deathTip, pinkDark, light, flash);
      emitPart(out, m.x, m.y, m.z, bodyRotY, scale, 0, 0.66, -0.45,  0.06, -0.07, -0.50, 0.05, 0.06, 0.03, m.headPitch, deathTip, pinkDark, light, flash);
      emitPart(out, m.x, m.y, m.z, bodyRotY, scale, 0, 0.66, -0.45, -0.15, 0.05, -0.44, 0.09, 0.07, 0.03, m.headPitch, deathTip, eyeW, light, flash);
      emitPart(out, m.x, m.y, m.z, bodyRotY, scale, 0, 0.66, -0.45,  0.15, 0.05, -0.44, 0.09, 0.07, 0.03, m.headPitch, deathTip, eyeW, light, flash);
      emitPart(out, m.x, m.y, m.z, bodyRotY, scale, 0, 0.66, -0.45, -0.18, 0.05, -0.455, 0.045, 0.06, 0.02, m.headPitch, deathTip, eyeB, light, flash);
      emitPart(out, m.x, m.y, m.z, bodyRotY, scale, 0, 0.66, -0.45,  0.18, 0.05, -0.455, 0.045, 0.06, 0.02, m.headPitch, deathTip, eyeB, light, flash);
      emitPart(out, m.x, m.y, m.z, bodyRotY, scale, -0.20, 0.34, -0.32, 0, -0.17, 0, 0.19, 0.34, 0.19,  legSwing, deathTip, pinkDark, light, flash);
      emitPart(out, m.x, m.y, m.z, bodyRotY, scale,  0.20, 0.34, -0.32, 0, -0.17, 0, 0.19, 0.34, 0.19, -legSwing, deathTip, pinkDark, light, flash);
      emitPart(out, m.x, m.y, m.z, bodyRotY, scale, -0.20, 0.34,  0.32, 0, -0.17, 0, 0.19, 0.34, 0.19, -legSwing, deathTip, pinkDark, light, flash);
      emitPart(out, m.x, m.y, m.z, bodyRotY, scale,  0.20, 0.34,  0.32, 0, -0.17, 0, 0.19, 0.34, 0.19,  legSwing, deathTip, pinkDark, light, flash);
    } else if (m.type === 'cow') {
      var brown = [0.36, 0.24, 0.16, 1];
      var brownDark = [0.26, 0.17, 0.11, 1];
      var patch = [0.88, 0.87, 0.84, 1];
      var horn = [0.76, 0.74, 0.68, 1];
      var muzzle = [0.72, 0.60, 0.56, 1];
      var cowEye = [0.08, 0.08, 0.10, 1];
      emitPart(out, m.x, m.y, m.z, bodyRotY, scale, 0, 0.86, 0, 0, 0, 0, 0.72, 0.62, 1.12, 0, deathTip, brown, light, flash);
      emitPart(out, m.x, m.y, m.z, bodyRotY, scale, 0, 0.86, 0, 0.14, 0.12, -0.16, 0.46, 0.34, 0.42, 0, deathTip, patch, light, flash);
      emitPart(out, m.x, m.y, m.z, bodyRotY, scale, 0, 0.86, 0, -0.16, -0.04, 0.24, 0.44, 0.32, 0.38, 0, deathTip, patch, light, flash);
      emitPart(out, m.x, m.y, m.z, bodyRotY, scale, 0, 1.06, -0.56, 0, 0, -0.18, 0.48, 0.48, 0.38, m.headPitch, deathTip, brown, light, flash);
      emitPart(out, m.x, m.y, m.z, bodyRotY, scale, 0, 1.06, -0.56, -0.26, 0.22, -0.14, 0.08, 0.20, 0.08, m.headPitch, deathTip, horn, light, flash);
      emitPart(out, m.x, m.y, m.z, bodyRotY, scale, 0, 1.06, -0.56,  0.26, 0.22, -0.14, 0.08, 0.20, 0.08, m.headPitch, deathTip, horn, light, flash);
      emitPart(out, m.x, m.y, m.z, bodyRotY, scale, 0, 1.06, -0.56, 0, -0.10, -0.38, 0.34, 0.18, 0.06, m.headPitch, deathTip, muzzle, light, flash);
      emitPart(out, m.x, m.y, m.z, bodyRotY, scale, 0, 1.06, -0.56, -0.16, 0.06, -0.38, 0.07, 0.07, 0.03, m.headPitch, deathTip, cowEye, light, flash);
      emitPart(out, m.x, m.y, m.z, bodyRotY, scale, 0, 1.06, -0.56,  0.16, 0.06, -0.38, 0.07, 0.07, 0.03, m.headPitch, deathTip, cowEye, light, flash);
      emitPart(out, m.x, m.y, m.z, bodyRotY, scale, -0.24, 0.58, -0.38, 0, -0.29, 0, 0.20, 0.58, 0.20,  legSwing, deathTip, brownDark, light, flash);
      emitPart(out, m.x, m.y, m.z, bodyRotY, scale,  0.24, 0.58, -0.38, 0, -0.29, 0, 0.20, 0.58, 0.20, -legSwing, deathTip, brownDark, light, flash);
      emitPart(out, m.x, m.y, m.z, bodyRotY, scale, -0.24, 0.58,  0.38, 0, -0.29, 0, 0.20, 0.58, 0.20, -legSwing, deathTip, brownDark, light, flash);
      emitPart(out, m.x, m.y, m.z, bodyRotY, scale,  0.24, 0.58,  0.38, 0, -0.29, 0, 0.20, 0.58, 0.20,  legSwing, deathTip, brownDark, light, flash);
    } else if (m.type === 'sheep') {
      var wool = [0.95, 0.94, 0.89, 1];
      var woolShadow = [0.87, 0.86, 0.80, 1];
      var face = [0.46, 0.37, 0.32, 1];
      var sLeg = [0.42, 0.34, 0.29, 1];
      var sEye = [0.10, 0.10, 0.12, 1];
      emitPart(out, m.x, m.y, m.z, bodyRotY, scale, 0, 0.82, 0, 0, 0, 0, 0.72, 0.62, 1.02, 0, deathTip, wool, light, flash);
      emitPart(out, m.x, m.y, m.z, bodyRotY, scale, 0, 1.02, -0.48, 0, 0.04, -0.14, 0.46, 0.44, 0.38, m.headPitch, deathTip, woolShadow, light, flash);
      emitPart(out, m.x, m.y, m.z, bodyRotY, scale, 0, 1.02, -0.48, 0, -0.02, -0.34, 0.34, 0.34, 0.18, m.headPitch, deathTip, face, light, flash);
      emitPart(out, m.x, m.y, m.z, bodyRotY, scale, 0, 1.02, -0.48, -0.10, 0.04, -0.44, 0.06, 0.06, 0.03, m.headPitch, deathTip, sEye, light, flash);
      emitPart(out, m.x, m.y, m.z, bodyRotY, scale, 0, 1.02, -0.48,  0.10, 0.04, -0.44, 0.06, 0.06, 0.03, m.headPitch, deathTip, sEye, light, flash);
      emitPart(out, m.x, m.y, m.z, bodyRotY, scale, -0.20, 0.54, -0.32, 0, -0.27, 0, 0.17, 0.54, 0.17,  legSwing, deathTip, sLeg, light, flash);
      emitPart(out, m.x, m.y, m.z, bodyRotY, scale,  0.20, 0.54, -0.32, 0, -0.27, 0, 0.17, 0.54, 0.17, -legSwing, deathTip, sLeg, light, flash);
      emitPart(out, m.x, m.y, m.z, bodyRotY, scale, -0.20, 0.54,  0.32, 0, -0.27, 0, 0.17, 0.54, 0.17, -legSwing, deathTip, sLeg, light, flash);
      emitPart(out, m.x, m.y, m.z, bodyRotY, scale,  0.20, 0.54,  0.32, 0, -0.27, 0, 0.17, 0.54, 0.17,  legSwing, deathTip, sLeg, light, flash);
    } else if (m.type === 'zombie') {
      var zSkin = [0.34, 0.58, 0.28, 1];
      var zEye = [0.08, 0.14, 0.08, 1];
      var zShirt = [0.16, 0.56, 0.62, 1];
      var zPants = [0.28, 0.22, 0.52, 1];
      var armPitch = HALF_PI - 0.12 + Math.sin(this._time * 3.0 + m.id) * 0.08;
      emitPart(out, m.x, m.y, m.z, bodyRotY, 1, 0, 1.42, 0, 0, 0.23, 0, 0.46, 0.46, 0.46, m.headPitch, deathTip, zSkin, light, flash);
      emitPart(out, m.x, m.y, m.z, bodyRotY, 1, 0, 1.42, 0, -0.11, 0.25, -0.235, 0.10, 0.06, 0.03, m.headPitch, deathTip, zEye, light, flash);
      emitPart(out, m.x, m.y, m.z, bodyRotY, 1, 0, 1.42, 0,  0.11, 0.25, -0.235, 0.10, 0.06, 0.03, m.headPitch, deathTip, zEye, light, flash);
      emitPart(out, m.x, m.y, m.z, bodyRotY, 1, 0, 1.07, 0, 0, 0, 0, 0.48, 0.70, 0.26, 0, deathTip, zShirt, light, flash);
      emitPart(out, m.x, m.y, m.z, bodyRotY, 1, -0.34, 1.32, 0, 0, -0.30, 0, 0.20, 0.66, 0.20, armPitch + legSwing * 0.18, deathTip, zSkin, light, flash);
      emitPart(out, m.x, m.y, m.z, bodyRotY, 1,  0.34, 1.32, 0, 0, -0.30, 0, 0.20, 0.66, 0.20, armPitch - legSwing * 0.18, deathTip, zSkin, light, flash);
      emitPart(out, m.x, m.y, m.z, bodyRotY, 1, -0.12, 0.72, 0, 0, -0.36, 0, 0.22, 0.72, 0.22,  legSwing, deathTip, zPants, light, flash);
      emitPart(out, m.x, m.y, m.z, bodyRotY, 1,  0.12, 0.72, 0, 0, -0.36, 0, 0.22, 0.72, 0.22, -legSwing, deathTip, zPants, light, flash);
    } else if (m.type === 'creeper') {
      var whiteBlink = false;
      if (m.fusing) {
        var prog = clamp(m.fuseTimer / m.fuseDuration, 0, 1);
        scale = 1.0 + prog * prog * 0.26;
        whiteBlink = Math.sin(prog * prog * 46.0 + prog * 18.0) > 0;
      }
      var cLight = whiteBlink ? 255 : light;
      var cFlash = whiteBlink ? 0 : flash;
      var cGreen = whiteBlink ? [1.0, 1.0, 1.0, 1] : [0.24, 0.68, 0.22, 1];
      var cMottle = whiteBlink ? [1.0, 1.0, 1.0, 1] : [0.16, 0.50, 0.16, 1];
      var cDark = whiteBlink ? [0.92, 0.92, 0.92, 1] : [0.06, 0.10, 0.06, 1];
      emitPart(out, m.x, m.y, m.z, bodyRotY, scale, 0, 0.80, 0, 0, 0, 0, 0.46, 0.80, 0.30, 0, deathTip, cGreen, cLight, cFlash);
      emitPart(out, m.x, m.y, m.z, bodyRotY, scale, 0, 0.80, 0, 0.10, 0.14, -0.155, 0.16, 0.22, 0.02, 0, deathTip, cMottle, cLight, cFlash);
      emitPart(out, m.x, m.y, m.z, bodyRotY, scale, 0, 0.80, 0, -0.11, -0.12, -0.155, 0.18, 0.24, 0.02, 0, deathTip, cMottle, cLight, cFlash);
      emitPart(out, m.x, m.y, m.z, bodyRotY, scale, 0, 1.20, 0, 0, 0.24, 0, 0.48, 0.48, 0.48, m.headPitch, deathTip, cGreen, cLight, cFlash);
      emitPart(out, m.x, m.y, m.z, bodyRotY, scale, 0, 1.20, 0, -0.11, 0.29, -0.245, 0.11, 0.11, 0.03, m.headPitch, deathTip, cDark, cLight, cFlash);
      emitPart(out, m.x, m.y, m.z, bodyRotY, scale, 0, 1.20, 0,  0.11, 0.29, -0.245, 0.11, 0.11, 0.03, m.headPitch, deathTip, cDark, cLight, cFlash);
      emitPart(out, m.x, m.y, m.z, bodyRotY, scale, 0, 1.20, 0, 0, 0.17, -0.245, 0.14, 0.12, 0.03, m.headPitch, deathTip, cDark, cLight, cFlash);
      emitPart(out, m.x, m.y, m.z, bodyRotY, scale, 0, 1.20, 0, -0.10, 0.11, -0.245, 0.07, 0.13, 0.03, m.headPitch, deathTip, cDark, cLight, cFlash);
      emitPart(out, m.x, m.y, m.z, bodyRotY, scale, 0, 1.20, 0,  0.10, 0.11, -0.245, 0.07, 0.13, 0.03, m.headPitch, deathTip, cDark, cLight, cFlash);
      emitPart(out, m.x, m.y, m.z, bodyRotY, scale, -0.13, 0.40, -0.20, 0, -0.20, 0, 0.22, 0.40, 0.22,  legSwing, deathTip, cMottle, cLight, cFlash);
      emitPart(out, m.x, m.y, m.z, bodyRotY, scale,  0.13, 0.40, -0.20, 0, -0.20, 0, 0.22, 0.40, 0.22, -legSwing, deathTip, cMottle, cLight, cFlash);
      emitPart(out, m.x, m.y, m.z, bodyRotY, scale, -0.13, 0.40,  0.20, 0, -0.20, 0, 0.22, 0.40, 0.22, -legSwing, deathTip, cMottle, cLight, cFlash);
      emitPart(out, m.x, m.y, m.z, bodyRotY, scale,  0.13, 0.40,  0.20, 0, -0.20, 0, 0.22, 0.40, 0.22,  legSwing, deathTip, cMottle, cLight, cFlash);
    } else if (m.type === 'skeleton') {
      var bone = [0.88, 0.87, 0.82, 1];
      var boneDark = [0.72, 0.71, 0.66, 1];
      var socket = [0.12, 0.12, 0.14, 1];
      var bowWood = [0.48, 0.30, 0.14, 1];
      var bowString = [0.92, 0.92, 0.90, 1];
      var bowPitch = HALF_PI + m.headPitch;
      emitPart(out, m.x, m.y, m.z, bodyRotY, 1, 0, 1.42, 0, 0, 0.23, 0, 0.44, 0.44, 0.44, m.headPitch, deathTip, bone, light, flash);
      emitPart(out, m.x, m.y, m.z, bodyRotY, 1, 0, 1.42, 0, -0.10, 0.24, -0.225, 0.10, 0.09, 0.03, m.headPitch, deathTip, socket, light, flash);
      emitPart(out, m.x, m.y, m.z, bodyRotY, 1, 0, 1.42, 0,  0.10, 0.24, -0.225, 0.10, 0.09, 0.03, m.headPitch, deathTip, socket, light, flash);
      emitPart(out, m.x, m.y, m.z, bodyRotY, 1, 0, 1.42, 0, 0, 0.11, -0.225, 0.24, 0.05, 0.03, m.headPitch, deathTip, socket, light, flash);
      emitPart(out, m.x, m.y, m.z, bodyRotY, 1, 0, 1.07, 0, 0, 0, 0, 0.44, 0.68, 0.20, 0, deathTip, boneDark, light, flash);
      emitPart(out, m.x, m.y, m.z, bodyRotY, 1, -0.30, 1.32, 0, 0, -0.32, 0, 0.11, 0.66, 0.11, bowPitch - 0.1, deathTip, bone, light, flash);
      emitPart(out, m.x, m.y, m.z, bodyRotY, 1,  0.30, 1.32, 0, 0, -0.32, 0, 0.11, 0.66, 0.11, bowPitch, deathTip, bone, light, flash);
      emitPart(out, m.x, m.y, m.z, bodyRotY, 1, 0.30, 1.32, 0, 0, -0.62, 0.06, 0.06, 0.08, 0.56, bowPitch, deathTip, bowWood, light, flash);
      emitPart(out, m.x, m.y, m.z, bodyRotY, 1, 0.30, 1.32, 0, 0, -0.54, 0.0,  0.025, 0.025, 0.52, bowPitch, deathTip, bowString, light, flash);
      emitPart(out, m.x, m.y, m.z, bodyRotY, 1, -0.12, 0.72, 0, 0, -0.36, 0, 0.12, 0.72, 0.12,  legSwing, deathTip, bone, light, flash);
      emitPart(out, m.x, m.y, m.z, bodyRotY, 1,  0.12, 0.72, 0, 0, -0.36, 0, 0.12, 0.72, 0.12, -legSwing, deathTip, bone, light, flash);
    } else {
      // Compact articulated fallback boxes for all 18 v3 mobs (MC.Models renders box-UV skins in renderer.js)
      var cols = FALLBACK_MOB_COLORS[m.type] || [[0.7, 0.7, 0.7, 1], [0.4, 0.4, 0.4, 1]];
      var bodyH = m.h * 0.58 * (m.squish || 1.0);
      var bodyW = m.hw * 1.65;
      var headSz = Math.min(m.hw * 1.35, m.h * 0.34);
      emitPart(out, m.x, m.y, m.z, bodyRotY, 1, 0, bodyH * 0.5 + (m.h - bodyH) * 0.25, 0, 0, 0, 0, bodyW, bodyH, bodyW, 0, deathTip, cols[0], light, flash);
      emitPart(out, m.x, m.y, m.z, bodyRotY, 1, 0, m.h - headSz * 0.55, -bodyW * 0.25, 0, 0, 0, headSz, headSz, headSz, m.headPitch, deathTip, cols[1], light, flash);
    }

    for (var idx = startIdx; idx < out.length; idx++) {
      out[idx].kind = 'mob';
      out[idx].isMob = true;
      out[idx].mobId = m.id;
    }
  };

  EntityManager.prototype.getRenderBoxes = function (world) {
    var activeWorld = world || this.world;
    var out = [];

    // 1. Mobs (alive + dying tip-over animation)
    for (var i = 0; i < this.mobs.length; i++) {
      var m = this.mobs[i];
      if (!m.alive && !m.dying) continue;
      this._emitMobBoxes(out, m, activeWorld);
    }

    // 2. 3D Dropped Items (spinning + bobbing voxel cubes)
    for (var j = 0; j < this.drops.length; j++) {
      var d = this.drops[j];
      if (!d.alive) continue;
      var vis = getItemVisual(d.itemId);
      var bob = Math.sin(this._time * 3.6 + d.id * 1.7) * 0.08;
      var light = samplePackedLight(activeWorld, d.x, d.y + 0.25, d.z);
      var box = {
        kind: 'drop',
        pos: [d.x, d.y + 0.20 + bob, d.z],
        size: vis.isBlock ? [0.27, 0.27, 0.27] : [0.26, 0.26, 0.09],
        rotY: d.spin,
        rotX: 0,
        rotZ: 0,
        color: vis.color,
        light: light,
        flash: 0
      };
      if (vis.faces) {
        box.faces = vis.faces;
      } else if (typeof vis.texLayer === 'number') {
        box.texLayer = vis.texLayer;
      }
      out.push(box);
    }

    // 3. Primed TNT (rapidly flashing white & slightly swelling before blast)
    var texMap = getTex();
    var tntTop = texMap.TNT_TOP !== undefined ? texMap.TNT_TOP : 44;
    var tntSide = texMap.TNT_SIDE !== undefined ? texMap.TNT_SIDE : 45;
    var tntBot = texMap.TNT_BOTTOM !== undefined ? texMap.TNT_BOTTOM : 46;
    var tntFaces = [tntTop, tntBot, tntSide, tntSide, tntSide, tntSide];
    for (var k = 0; k < this.tnts.length; k++) {
      var t = this.tnts[k];
      if (!t.alive) continue;
      var elapsed = t.maxFuse - t.fuse;
      var flashOn = Math.floor(elapsed * (t.fuse < 1.0 ? 14 : 7)) % 2 === 0;
      var swell = t.fuse < 0.35 ? 1.0 + (0.35 - t.fuse) * 0.85 : 1.0;
      var tLight = flashOn ? 255 : samplePackedLight(activeWorld, t.x, t.y + 0.5, t.z);
      var tBox = {
        kind: 'tnt',
        pos: [t.x, t.y + 0.49 * swell, t.z],
        size: [0.98 * swell, 0.98 * swell, 0.98 * swell],
        rotY: 0,
        rotX: 0,
        rotZ: 0,
        color: [1, 1, 1, 1],
        light: tLight,
        flash: 0
      };
      if (!flashOn) {
        tBox.faces = tntFaces;
      }
      out.push(tBox);
    }

    // 4. Arrows
    for (var aIdx = 0; aIdx < this.arrows.length; aIdx++) {
      var a = this.arrows[aIdx];
      if (!a.alive) continue;
      var hLen = Math.hypot(a.vx, a.vz) || 0.001;
      var aYaw = Math.atan2(a.vx, -a.vz);
      var aPitch = Math.atan2(a.vy, hLen);
      var aLight = samplePackedLight(activeWorld, a.x, a.y, a.z);
      out.push({
        kind: 'arrow',
        pos: [a.x, a.y, a.z],
        size: [0.055, 0.055, 0.62],
        rotY: -aYaw,
        rotX: aPitch,
        rotZ: 0,
        color: [0.56, 0.38, 0.18, 1],
        light: aLight,
        flash: 0
      });
    }

    // 4a. Projectiles (Ghast fireballs, Blaze fireballs, Witch potions, Dragon breath)
    for (var prIdx = 0; prIdx < this.projectiles.length; prIdx++) {
      var pr = this.projectiles[prIdx];
      if (!pr.alive) continue;
      var prColor = pr.kind === 'potion'
        ? [0.68, 0.18, 0.88, 0.95]
        : (pr.kind === 'dragon_breath' ? [0.76, 0.14, 0.94, 0.96] : [1.0, 0.54, 0.12, 1.0]);
      var prSz = pr.radius * 1.45;
      out.push({
        kind: 'projectile',
        pos: [pr.x, pr.y, pr.z],
        size: [prSz, prSz, prSz],
        rotY: this._time * 6.0,
        rotX: this._time * 4.0,
        rotZ: 0,
        color: prColor,
        light: 255,
        flash: 0
      });
    }

    // 4b. XP Orbs (glowing oscillating lime/gold 3D cubes, full bright)
    for (var xIdx = 0; xIdx < this.xpOrbs.length; xIdx++) {
      var orb = this.xpOrbs[xIdx];
      if (!orb.alive) continue;
      var pulse = 0.5 + 0.5 * Math.sin(this._time * 7.5 + orb.id * 2.1);
      var orbBob = Math.sin(this._time * 4.5 + orb.id * 1.3) * 0.06;
      var orbSz = (orb.size || 0.16) * (0.92 + pulse * 0.18);
      out.push({
        kind: 'xp',
        pos: [orb.x, orb.y + 0.14 + orbBob, orb.z],
        size: [orbSz, orbSz, orbSz],
        rotY: orb.spin,
        rotX: orb.spin * 0.5,
        rotZ: 0,
        color: [0.38 + pulse * 0.60, 0.96 + pulse * 0.04, 0.18 + (1 - pulse) * 0.10, 0.96],
        light: 255,
        flash: 0
      });
    }

    // 4c. Oak Boats (fallback boxes)
    for (var bIdx = 0; bIdx < this.boats.length; bIdx++) {
      var bt = this.boats[bIdx];
      if (!bt.alive) continue;
      var bLight = samplePackedLight(activeWorld, bt.x, bt.y + 0.3, bt.z);
      out.push({
        kind: 'boat',
        isBoat: true,
        pos: [bt.x, bt.y + 0.25, bt.z],
        size: [1.35, 0.45, 1.55],
        rotY: -bt.yaw,
        rotX: 0,
        rotZ: 0,
        color: [0.64, 0.48, 0.28, 1],
        light: bLight,
        flash: 0
      });
    }

    // 4d. End Crystals (fallback boxes)
    for (var cIdx = 0; cIdx < this.endCrystals.length; cIdx++) {
      var cr = this.endCrystals[cIdx];
      if (!cr.alive) continue;
      var cBob = Math.sin(cr.phase) * 0.25;
      out.push({
        kind: 'crystal',
        isCrystal: true,
        pos: [cr.x, cr.y + 0.85 + cBob, cr.z],
        size: [0.85, 0.85, 0.85],
        rotY: cr.spin,
        rotX: cr.spin * 0.7,
        rotZ: 0,
        color: [0.88, 0.34, 0.98, 0.92],
        light: 255,
        flash: 0
      });
    }

    // 4e. Wither Skulls (fallback boxes)
    for (var wsIdx = 0; wsIdx < this.witherSkulls.length; wsIdx++) {
      var ws = this.witherSkulls[wsIdx];
      if (!ws.alive) continue;
      out.push({
        kind: 'wither_skull',
        isWitherSkull: true,
        pos: [ws.x, ws.y, ws.z],
        size: [0.42, 0.42, 0.42],
        rotY: -ws.yaw,
        rotX: ws.pitch,
        rotZ: 0,
        color: ws.isBlue ? [0.42, 0.74, 1.0, 0.95] : [0.16, 0.15, 0.18, 1],
        light: ws.isBlue ? 255 : samplePackedLight(activeWorld, ws.x, ws.y, ws.z),
        flash: 0
      });
    }

    // 4f. Minecarts (fallback boxes)
    for (var mcIdx = 0; mcIdx < this.minecarts.length; mcIdx++) {
      var mc = this.minecarts[mcIdx];
      if (!mc.alive) continue;
      var mcLight = samplePackedLight(activeWorld, mc.x, mc.y + 0.35, mc.z);
      out.push({
        kind: 'minecart',
        isMinecart: true,
        pos: [mc.x, mc.y + 0.35, mc.z],
        size: [0.98, 0.62, 1.24],
        rotY: -mc.yaw,
        rotX: mc.pitch || 0,
        rotZ: 0,
        color: [0.48, 0.50, 0.54, 1],
        light: mcLight,
        flash: 0
      });
    }

    // 4g. Thrown Eyes of Ender (fallback boxes)
    for (var eyIdx = 0; eyIdx < this.thrownEyes.length; eyIdx++) {
      var ey = this.thrownEyes[eyIdx];
      if (!ey.alive) continue;
      out.push({
        kind: 'thrown_eye',
        isThrownEye: true,
        pos: [ey.x, ey.y, ey.z],
        size: [0.32, 0.32, 0.32],
        rotY: ey.spin,
        rotX: ey.spin * 0.5,
        rotZ: 0,
        color: [0.18, 0.88, 0.68, 0.96],
        light: 255,
        flash: 0
      });
    }

    // 4h. Fishing Bobbers (fallback boxes)
    for (var fbIdx = 0; fbIdx < this.bobbers.length; fbIdx++) {
      var fb = this.bobbers[fbIdx];
      if (!fb.alive) continue;
      var fbLight = samplePackedLight(activeWorld, fb.x, fb.y + 0.15, fb.z);
      out.push({
        kind: 'bobber',
        isBobber: true,
        pos: [fb.x, fb.y + 0.10, fb.z],
        size: [0.22, 0.22, 0.22],
        rotY: 0,
        rotX: 0,
        rotZ: 0,
        color: fb.state === 'biting' ? [1.0, 0.22, 0.18, 1] : [0.95, 0.28, 0.24, 1],
        light: fbLight,
        flash: 0
      });
    }

    // 5. Particles
    for (var pIdx = 0; pIdx < this.particles.length; pIdx++) {
      var p = this.particles[pIdx];
      var lifeFrac = clamp(1 - p.age / p.maxAge, 0, 1);
      var sz = p.size * (0.45 + 0.55 * lifeFrac);
      var pLight = p.fullBright ? 255 : samplePackedLight(activeWorld, p.x, p.y, p.z);
      var pBox = {
        kind: 'particle',
        pos: [p.x, p.y, p.z],
        size: [sz, sz, sz],
        rotY: p.rotY || 0,
        rotX: p.rotX || 0,
        rotZ: 0,
        color: [p.color[0], p.color[1], p.color[2], (p.color[3] !== undefined ? p.color[3] : 1) * Math.min(1, lifeFrac * 1.8)],
        light: pLight,
        flash: 0
      };
      if (typeof p.texLayer === 'number') {
        pBox.texLayer = p.texLayer;
      }
      out.push(pBox);
    }

    this.boxes = out;
    return out;
  };

  EntityManager.prototype.collectBoxes = EntityManager.prototype.getRenderBoxes;
  EntityManager.prototype.getBoxes = EntityManager.prototype.getRenderBoxes;

  MC.EntityManager = EntityManager;
})(typeof window !== 'undefined' ? (window.MC = window.MC || {}) : (globalThis.MC = globalThis.MC || {}));
