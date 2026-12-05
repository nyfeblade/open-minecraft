(function (MC) {
  'use strict';

  var SCHEMA_VERSION = 1;
  var STORAGE_KEY = 'openvoxel_shop_v1';
  var CURRENCY_NAME = 'Voxel Coins';
  var CURRENCY_SYMBOL = 'VC';
  var DISCLAIMER_TEXT = '100% Free Fake Currency - Earn by Playing';
  var STARTING_COINS = 500;
  var FAUCET_AMOUNT = 1000;
  var BLOCKS_PER_COIN = 5;
  var MAX_EMOTE_WHEEL = 6;
  var DAILY_DEAL_DISCOUNT = 0.5;

  var STREAK_REWARDS = Object.freeze([250, 350, 450, 600, 750, 850, 1000]);

  var EVENT_REWARDS = Object.freeze({
    block_mine: 0, // Special rule: +1 VC per 5 blocks
    mob_kill: 25,
    boss_kill: 300,
    advancement: 100,
    trade: 30,
    minigame_win: 200,
    blueprint_publish: 150,
    craft_item: 0,
    online_room: 0
  });

  var EVENT_ALIASES = Object.freeze({
    block_mine: 'block_mine',
    mine_block: 'block_mine',
    mine: 'block_mine',
    mob_kill: 'mob_kill',
    kill_mob: 'mob_kill',
    boss_kill: 'boss_kill',
    kill_boss: 'boss_kill',
    advancement: 'advancement',
    trade: 'trade',
    villager_trade: 'trade',
    minigame_win: 'minigame_win',
    blueprint_publish: 'blueprint_publish',
    publish_blueprint: 'blueprint_publish',
    craft_item: 'craft_item',
    craft: 'craft_item',
    online_room: 'online_room',
    room_join: 'online_room',
    room_host: 'online_room',
    join_room: 'online_room',
    host_room: 'online_room'
  });

  var RARITY_META = Object.freeze({
    common: Object.freeze({ id: 'common', label: 'Common', color: '#ffffff', bg: '#2b2b2b' }),
    rare: Object.freeze({ id: 'rare', label: 'Rare', color: '#55ffff', bg: '#2b2b2b' }),
    epic: Object.freeze({ id: 'epic', label: 'Epic', color: '#ff55ff', bg: '#2b2b2b' }),
    legendary: Object.freeze({ id: 'legendary', label: 'Legendary', color: '#ffaa00', bg: '#2b2b2b' })
  });

  var CATEGORIES = Object.freeze([
    Object.freeze({ id: 'featured', label: 'Featured' }),
    Object.freeze({ id: 'cape', label: 'Capes' }),
    Object.freeze({ id: 'hat', label: 'Hats' }),
    Object.freeze({ id: 'trail', label: 'Trails' }),
    Object.freeze({ id: 'skin', label: 'Skins' }),
    Object.freeze({ id: 'emote', label: 'Emotes' }),
    Object.freeze({ id: 'blueprint', label: 'Blueprints' }),
    Object.freeze({ id: 'quests', label: 'Quests' })
  ]);

  // ---------------------------------------------------------------------------
  // Cosmetic Catalog (33 items across 5+ categories)
  // ---------------------------------------------------------------------------
  var CATALOG = Object.freeze([
    // --- Capes (6) ---
    Object.freeze({
      id: 'cape_crimson',
      category: 'cape',
      name: 'Royal Crimson',
      description: 'Velvet monarch cloak stitched with golden heraldry.',
      price: 250,
      rarity: 'rare',
      pattern: 'heraldic',
      primaryColor: '#b91c1c',
      accentColor: '#fbbf24',
      emblem: 'crown'
    }),
    Object.freeze({
      id: 'cape_starlight',
      category: 'cape',
      name: 'Starlight Galaxy',
      description: 'Deep cosmic weave shimmering with nebula constellations.',
      price: 450,
      rarity: 'epic',
      pattern: 'starfield',
      primaryColor: '#1e1b4b',
      accentColor: '#a855f7',
      emblem: 'star'
    }),
    Object.freeze({
      id: 'cape_ender',
      category: 'cape',
      name: 'Ender Dragon',
      description: 'Obsidian draconic scales pulsed with violet void energy.',
      price: 600,
      rarity: 'legendary',
      pattern: 'dragon_scales',
      primaryColor: '#18181b',
      accentColor: '#d946ef',
      emblem: 'dragon'
    }),
    Object.freeze({
      id: 'cape_emerald',
      category: 'cape',
      name: 'Creeper Emerald',
      description: 'Emerald-woven tribute to the classic Overworld icon.',
      price: 350,
      rarity: 'rare',
      pattern: 'creeper_grid',
      primaryColor: '#15803d',
      accentColor: '#4ade80',
      emblem: 'creeper'
    }),
    Object.freeze({
      id: 'cape_sunset',
      category: 'cape',
      name: 'Sunset Flame',
      description: 'Blazing amber banner forged at dusk over lava oceans.',
      price: 400,
      rarity: 'epic',
      pattern: 'flame_gradient',
      primaryColor: '#ea580c',
      accentColor: '#fde047',
      emblem: 'sun'
    }),
    Object.freeze({
      id: 'cape_warden',
      category: 'cape',
      name: 'Deep Dark Sculk',
      description: 'Bioluminescent sculk tendrils humming from the Ancient City.',
      price: 750,
      rarity: 'legendary',
      pattern: 'sculk_veins',
      primaryColor: '#082f49',
      accentColor: '#22d3ee',
      emblem: 'warden'
    }),

    // --- 3D Hats & Headgear (7) ---
    Object.freeze({
      id: 'hat_crown',
      category: 'hat',
      name: 'Golden Crown',
      description: 'Solid 24-karat voxel diadem inset with ruby gems.',
      price: 400,
      rarity: 'epic',
      geometryType: 'crown',
      primaryColor: '#facc15',
      accentColor: '#ef4444',
      glowColor: '#fde047',
      offsetY: 0.48,
      scale: 1.04
    }),
    Object.freeze({
      id: 'hat_wizard',
      category: 'hat',
      name: 'Arcane Wizard Hat',
      description: 'Pointed enchanted brim embroidered with gilded runes.',
      price: 450,
      rarity: 'epic',
      geometryType: 'wizard_cone',
      primaryColor: '#312e81',
      accentColor: '#fbbf24',
      glowColor: '#818cf8',
      offsetY: 0.50,
      scale: 1.12
    }),
    Object.freeze({
      id: 'hat_viking',
      category: 'hat',
      name: 'Viking Horns',
      description: 'Forged iron helm crowned with curved frost-giant horns.',
      price: 350,
      rarity: 'rare',
      geometryType: 'viking_helm',
      primaryColor: '#94a3b8',
      accentColor: '#f8fafc',
      glowColor: null,
      offsetY: 0.46,
      scale: 1.08
    }),
    Object.freeze({
      id: 'hat_halo',
      category: 'hat',
      name: 'Angel Halo',
      description: 'Radiant floating ring of pure golden light above your head.',
      price: 500,
      rarity: 'legendary',
      geometryType: 'halo_ring',
      primaryColor: '#fef08a',
      accentColor: '#ffffff',
      glowColor: '#fde047',
      offsetY: 0.68,
      scale: 1.0
    }),
    Object.freeze({
      id: 'hat_tophat',
      category: 'hat',
      name: 'Gentleman Top Hat',
      description: 'Dapper charcoal stovepipe finished with a crimson ribbon.',
      price: 300,
      rarity: 'common',
      geometryType: 'top_hat',
      primaryColor: '#1e293b',
      accentColor: '#dc2626',
      glowColor: null,
      offsetY: 0.49,
      scale: 1.06
    }),
    Object.freeze({
      id: 'hat_catears',
      category: 'hat',
      name: 'Neon Cat Ears',
      description: 'Cyber-synth glowing headband with neon magenta-cyan tips.',
      price: 350,
      rarity: 'rare',
      geometryType: 'cat_ears',
      primaryColor: '#ec4899',
      accentColor: '#38bdf8',
      glowColor: '#f472b6',
      offsetY: 0.47,
      scale: 1.02
    }),
    Object.freeze({
      id: 'hat_visor',
      category: 'hat',
      name: 'Astronaut Visor',
      description: 'Orbital explorer helmet with gold-tinted solar glass.',
      price: 450,
      rarity: 'epic',
      geometryType: 'space_visor',
      primaryColor: '#e2e8f0',
      accentColor: '#f59e0b',
      glowColor: '#fbbf24',
      offsetY: 0.44,
      scale: 1.1
    }),

    // --- Particle Trails (6) ---
    Object.freeze({
      id: 'trail_stars',
      category: 'trail',
      name: 'Golden Sparkles',
      description: 'Twinkling starlight dust that dances behind every step.',
      price: 300,
      rarity: 'rare',
      style: 'sparkle',
      colors: Object.freeze(['#fde047', '#f59e0b', '#ffffff']),
      rate: 14,
      size: 0.14,
      speed: 0.6,
      gravity: -0.15
    }),
    Object.freeze({
      id: 'trail_flame',
      category: 'trail',
      name: 'Blaze Embers',
      description: 'Rising molten sparks and glowing Nether cinders.',
      price: 400,
      rarity: 'epic',
      style: 'ember',
      colors: Object.freeze(['#f97316', '#ef4444', '#fde047']),
      rate: 18,
      size: 0.15,
      speed: 0.85,
      gravity: -0.45
    }),
    Object.freeze({
      id: 'trail_cherry',
      category: 'trail',
      name: 'Cherry Petals',
      description: 'Soft drifting pink blossoms carried on a gentle breeze.',
      price: 350,
      rarity: 'rare',
      style: 'petal',
      colors: Object.freeze(['#fbcfe8', '#f472b6', '#ffffff']),
      rate: 12,
      size: 0.16,
      speed: 0.45,
      gravity: 0.25
    }),
    Object.freeze({
      id: 'trail_ender',
      category: 'trail',
      name: 'Ender Void',
      description: 'Swirling violet ender motes warped straight from The End.',
      price: 500,
      rarity: 'epic',
      style: 'void_orb',
      colors: Object.freeze(['#a855f7', '#581c87', '#e879f9']),
      rate: 16,
      size: 0.14,
      speed: 0.7,
      gravity: -0.1
    }),
    Object.freeze({
      id: 'trail_rainbow',
      category: 'trail',
      name: 'Rainbow Notes',
      description: 'Chromatic musical notes pulsing in full spectrum harmony.',
      price: 600,
      rarity: 'legendary',
      style: 'music_note',
      colors: Object.freeze(['#ef4444', '#f59e0b', '#22c55e', '#3b82f6', '#a855f7']),
      rate: 15,
      size: 0.18,
      speed: 0.65,
      gravity: -0.35
    }),
    Object.freeze({
      id: 'trail_frost',
      category: 'trail',
      name: 'Frost Flakes',
      description: 'Crystalline icy snowflakes swirling around your boots.',
      price: 350,
      rarity: 'rare',
      style: 'snowflake',
      colors: Object.freeze(['#bae6fd', '#38bdf8', '#ffffff']),
      rate: 14,
      size: 0.15,
      speed: 0.4,
      gravity: 0.3
    }),

    // --- Exclusive Skin Packs (5) ---
    Object.freeze({
      id: 'skin_cyber_samurai',
      category: 'skin',
      name: 'Cyber Samurai',
      description: 'Carbon-plated Ronin armor lined with neon cyan circuits.',
      price: 500,
      rarity: 'epic',
      skinId: 'cyber_samurai',
      colors: Object.freeze({ primary: '#0f172a', accent: '#06b6d4', trim: '#f43f5e' })
    }),
    Object.freeze({
      id: 'skin_warden_armor',
      category: 'skin',
      name: 'Warden Armor',
      description: 'Ancient sculk exo-suit with a glowing ribcage core.',
      price: 700,
      rarity: 'legendary',
      skinId: 'warden_armor',
      colors: Object.freeze({ primary: '#082f49', accent: '#22d3ee', trim: '#14b8a6' })
    }),
    Object.freeze({
      id: 'skin_crystal_golem',
      category: 'skin',
      name: 'Amethyst Golem',
      description: 'Faceted amethyst-geode sentinel resonating with crystal chimes.',
      price: 550,
      rarity: 'epic',
      skinId: 'crystal_golem',
      colors: Object.freeze({ primary: '#581c87', accent: '#c084fc', trim: '#f0abfc' })
    }),
    Object.freeze({
      id: 'skin_shadow_phantom',
      category: 'skin',
      name: 'Shadow Phantom',
      description: 'Midnight wraith cloak with piercing spectral eyes.',
      price: 600,
      rarity: 'legendary',
      skinId: 'shadow_phantom',
      colors: Object.freeze({ primary: '#18181b', accent: '#6366f1', trim: '#a5b4fc' })
    }),
    Object.freeze({
      id: 'skin_solar_knight',
      category: 'skin',
      name: 'Solar Knight',
      description: 'Sunforged gilded plate armor blessed for daylight crusades.',
      price: 450,
      rarity: 'rare',
      skinId: 'solar_knight',
      colors: Object.freeze({ primary: '#b45309', accent: '#fde047', trim: '#dc2626' })
    }),

    // --- Emotes (6) ---
    Object.freeze({
      id: 'emote_wave',
      category: 'emote',
      name: 'Friendly Wave',
      description: 'Classic welcoming wave to greet friends across the realm.',
      price: 0,
      rarity: 'common',
      starter: true,
      emoteId: 'wave',
      durationSec: 1.8,
      animation: 'arm_wave',
      primaryColor: '#38bdf8',
      accentColor: '#e0f2fe'
    }),
    Object.freeze({
      id: 'emote_dance',
      category: 'emote',
      name: 'Victory Dance',
      description: 'Rhythmic voxel boogie to celebrate boss kills and builds.',
      price: 250,
      rarity: 'rare',
      emoteId: 'dance',
      durationSec: 3.2,
      animation: 'victory_dance',
      primaryColor: '#a855f7',
      accentColor: '#fde047'
    }),
    Object.freeze({
      id: 'emote_cheer',
      category: 'emote',
      name: 'Hype Cheer',
      description: 'Jump and pump both fists skyward in pure triumph.',
      price: 200,
      rarity: 'common',
      emoteId: 'cheer',
      durationSec: 2.0,
      animation: 'fist_cheer',
      primaryColor: '#22c55e',
      accentColor: '#bbf7d0'
    }),
    Object.freeze({
      id: 'emote_sit',
      category: 'emote',
      name: 'Chill Sit',
      description: 'Take a relaxed seat anywhere to admire the sunset.',
      price: 200,
      rarity: 'common',
      emoteId: 'sit',
      durationSec: 0,
      animation: 'sit_pose',
      primaryColor: '#f59e0b',
      accentColor: '#fef3c7'
    }),
    Object.freeze({
      id: 'emote_backflip',
      category: 'emote',
      name: 'Parkour Backflip',
      description: 'Launch into a crisp 360-degree acrobatic midair tuck.',
      price: 500,
      rarity: 'epic',
      emoteId: 'backflip',
      durationSec: 1.4,
      animation: 'backflip_spin',
      primaryColor: '#ec4899',
      accentColor: '#fbcfe8'
    }),
    Object.freeze({
      id: 'emote_salute',
      category: 'emote',
      name: 'Captain Salute',
      description: 'Stand tall with a sharp, respectful guild salute.',
      price: 300,
      rarity: 'rare',
      emoteId: 'salute',
      durationSec: 2.2,
      animation: 'captain_salute',
      primaryColor: '#eab308',
      accentColor: '#fef08a'
    }),

    // --- Pro Blueprints (3) ---
    Object.freeze({
      id: 'bp_grand_castle',
      category: 'blueprint',
      name: 'Grand Castle Keep',
      description: 'Fortified 4-tower stone keep with battlements, gatehouse, and banner hall.',
      price: 600,
      rarity: 'legendary',
      blueprintId: 'grand_castle',
      dimensions: Object.freeze([24, 18, 24]),
      blockCount: 1840,
      theme: 'medieval',
      primaryColor: '#64748b',
      accentColor: '#ef4444'
    }),
    Object.freeze({
      id: 'bp_sky_villa',
      category: 'blueprint',
      name: 'Floating Sky Villa',
      description: 'Airy quartz-and-oak cloud estate complete with waterfall garden.',
      price: 500,
      rarity: 'epic',
      blueprintId: 'sky_villa',
      dimensions: Object.freeze([20, 14, 20]),
      blockCount: 1120,
      theme: 'aerial',
      primaryColor: '#e2e8f0',
      accentColor: '#38bdf8'
    }),
    Object.freeze({
      id: 'bp_redstone_tower',
      category: 'blueprint',
      name: 'Redstone Observatory',
      description: 'Spire workshop with copper dome, lantern beacon, and lab deck.',
      price: 450,
      rarity: 'rare',
      blueprintId: 'redstone_tower',
      dimensions: Object.freeze([14, 22, 14]),
      blockCount: 890,
      theme: 'redstone',
      primaryColor: '#b91c1c',
      accentColor: '#fbbf24'
    })
  ]);

  var CATALOG_MAP = {};
  var PAID_ITEM_IDS = [];
  var STARTER_ITEM_IDS = [];
  for (var ci = 0; ci < CATALOG.length; ci++) {
    var cItem = CATALOG[ci];
    CATALOG_MAP[cItem.id] = cItem;
    if (cItem.starter || cItem.price === 0) {
      STARTER_ITEM_IDS.push(cItem.id);
    } else {
      PAID_ITEM_IDS.push(cItem.id);
    }
  }

  // ---------------------------------------------------------------------------
  // Daily Quest Buckets (4 quests picked deterministically per date)
  // ---------------------------------------------------------------------------
  var QUEST_BUCKETS = Object.freeze([
    // Bucket 0: Mining
    Object.freeze([
      Object.freeze({
        id: 'q_mine_40',
        title: 'Mine 40 Blocks',
        description: 'Break 40 blocks in any dimension.',
        eventType: 'block_mine',
        target: 40,
        reward: 150,
        icon: 'pickaxe'
      }),
      Object.freeze({
        id: 'q_mine_75',
        title: 'Deep Quarry: 75 Blocks',
        description: 'Excavate 75 blocks to expand your haul.',
        eventType: 'block_mine',
        target: 75,
        reward: 225,
        icon: 'pickaxe'
      })
    ]),
    // Bucket 1: Combat
    Object.freeze([
      Object.freeze({
        id: 'q_mob_3',
        title: 'Defeat 3 Mobs',
        description: 'Vanquish 3 hostile mobs in combat.',
        eventType: 'mob_kill',
        target: 3,
        reward: 200,
        icon: 'sword'
      }),
      Object.freeze({
        id: 'q_mob_5',
        title: 'Night Patrol: 5 Mobs',
        description: 'Clear 5 hostile mobs from the wilderness.',
        eventType: 'mob_kill',
        target: 5,
        reward: 275,
        icon: 'sword'
      })
    ]),
    // Bucket 2: Crafting & Economy
    Object.freeze([
      Object.freeze({
        id: 'q_craft_5',
        title: 'Craft 5 Items',
        description: 'Craft 5 tools, blocks, or supplies.',
        eventType: 'craft_item',
        target: 5,
        reward: 120,
        icon: 'craft'
      }),
      Object.freeze({
        id: 'q_trade_2',
        title: 'Complete 2 Villager Trades',
        description: 'Strike 2 emerald deals with local villagers.',
        eventType: 'trade',
        target: 2,
        reward: 175,
        icon: 'emerald'
      })
    ]),
    // Bucket 3: Multiplayer & Challenges
    Object.freeze([
      Object.freeze({
        id: 'q_room_1',
        title: 'Join or Host an Online Room',
        description: 'Connect with friends in a multiplayer room.',
        eventType: 'online_room',
        target: 1,
        reward: 250,
        icon: 'globe'
      }),
      Object.freeze({
        id: 'q_adv_1',
        title: 'Unlock 1 Advancement',
        description: 'Earn any new OpenVoxel advancement.',
        eventType: 'advancement',
        target: 1,
        reward: 200,
        icon: 'star'
      }),
      Object.freeze({
        id: 'q_minigame_1',
        title: 'Win a Mini-Game Match',
        description: 'Claim victory in any mini-game arena.',
        eventType: 'minigame_win',
        target: 1,
        reward: 250,
        icon: 'trophy'
      }),
      Object.freeze({
        id: 'q_bp_1',
        title: 'Publish a Blueprint',
        description: 'Share a structure blueprint with the community.',
        eventType: 'blueprint_publish',
        target: 1,
        reward: 220,
        icon: 'blueprint'
      })
    ])
  ]);

  // ---------------------------------------------------------------------------
  // Date & Deterministic Hash Utilities
  // ---------------------------------------------------------------------------
  function pad2(n) {
    return n < 10 ? '0' + n : String(n);
  }

  function getDateKey(dateInput) {
    if (typeof dateInput === 'string') {
      var trimmed = dateInput.trim();
      if (/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) return trimmed;
      var parsed = new Date(trimmed);
      if (!isNaN(parsed.getTime())) {
        return parsed.getUTCFullYear() + '-' + pad2(parsed.getUTCMonth() + 1) + '-' + pad2(parsed.getUTCDate());
      }
    }
    var d = (dateInput instanceof Date && !isNaN(dateInput.getTime())) ? dateInput : new Date();
    return d.getFullYear() + '-' + pad2(d.getMonth() + 1) + '-' + pad2(d.getDate());
  }

  function parseDateKeyToUtcDay(dateKey) {
    if (typeof dateKey !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(dateKey)) return null;
    var parts = dateKey.split('-');
    var y = parseInt(parts[0], 10);
    var m = parseInt(parts[1], 10);
    var d = parseInt(parts[2], 10);
    return Math.floor(Date.UTC(y, m - 1, d) / 86400000);
  }

  function hashString32(str) {
    var h = 2166136261 >>> 0;
    for (var i = 0; i < str.length; i++) {
      h ^= str.charCodeAt(i);
      h = Math.imul(h, 16777619) >>> 0;
    }
    h ^= h >>> 16;
    h = Math.imul(h, 0x85ebca6b) >>> 0;
    h ^= h >>> 13;
    h = Math.imul(h, 0xc2b2ae35) >>> 0;
    h ^= h >>> 16;
    return h >>> 0;
  }

  function cloneSimple(obj) {
    return JSON.parse(JSON.stringify(obj));
  }

  function escapeHtml(str) {
    return String(str == null ? '' : str)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function formatCoins(n) {
    var num = Math.max(0, Math.floor(Number(n) || 0));
    return num.toString().replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  }

  // ---------------------------------------------------------------------------
  // State Management & Persistence
  // ---------------------------------------------------------------------------
  var _state = null;
  var _listeners = [];
  var _mountedHandles = [];

  function createDefaultState(dateKey) {
    var dk = dateKey || getDateKey();
    var owned = STARTER_ITEM_IDS.slice();
    return {
      version: SCHEMA_VERSION,
      coins: STARTING_COINS,
      totalEarned: STARTING_COINS,
      totalSpent: 0,
      owned: owned,
      equipped: {
        cape: null,
        hat: null,
        trail: null,
        skin: null,
        emoteWheel: ['emote_wave']
      },
      streak: {
        count: 0,
        lastClaimDate: null
      },
      quests: {
        dateKey: dk,
        progress: {},
        claimed: {}
      },
      counters: {
        blockMineCarry: 0,
        faucetClaims: 0,
        events: {}
      },
      updatedAt: Date.now()
    };
  }

  function sanitizeState(raw, fallbackDateKey) {
    var def = createDefaultState(fallbackDateKey);
    if (!raw || typeof raw !== 'object') return def;

    var coins = (typeof raw.coins === 'number' && isFinite(raw.coins) && raw.coins >= 0)
      ? Math.floor(raw.coins)
      : def.coins;
    var totalEarned = (typeof raw.totalEarned === 'number' && isFinite(raw.totalEarned) && raw.totalEarned >= 0)
      ? Math.floor(raw.totalEarned)
      : Math.max(coins, def.totalEarned);
    var totalSpent = (typeof raw.totalSpent === 'number' && isFinite(raw.totalSpent) && raw.totalSpent >= 0)
      ? Math.floor(raw.totalSpent)
      : 0;

    var ownedSet = {};
    var owned = [];
    for (var s = 0; s < STARTER_ITEM_IDS.length; s++) {
      ownedSet[STARTER_ITEM_IDS[s]] = true;
      owned.push(STARTER_ITEM_IDS[s]);
    }
    if (Array.isArray(raw.owned)) {
      for (var i = 0; i < raw.owned.length; i++) {
        var id = raw.owned[i];
        if (typeof id === 'string' && CATALOG_MAP[id] && !ownedSet[id]) {
          ownedSet[id] = true;
          owned.push(id);
        }
      }
    }

    var rawEq = (raw.equipped && typeof raw.equipped === 'object') ? raw.equipped : {};
    var eqCape = (typeof rawEq.cape === 'string' && ownedSet[rawEq.cape] && CATALOG_MAP[rawEq.cape].category === 'cape') ? rawEq.cape : null;
    var eqHat = (typeof rawEq.hat === 'string' && ownedSet[rawEq.hat] && CATALOG_MAP[rawEq.hat].category === 'hat') ? rawEq.hat : null;
    var eqTrail = (typeof rawEq.trail === 'string' && ownedSet[rawEq.trail] && CATALOG_MAP[rawEq.trail].category === 'trail') ? rawEq.trail : null;
    var eqSkin = (typeof rawEq.skin === 'string' && ownedSet[rawEq.skin] && CATALOG_MAP[rawEq.skin].category === 'skin') ? rawEq.skin : null;

    var wheel = [];
    var wheelSeen = {};
    if (Array.isArray(rawEq.emoteWheel)) {
      for (var w = 0; w < rawEq.emoteWheel.length; w++) {
        var eid = rawEq.emoteWheel[w];
        if (typeof eid === 'string' && ownedSet[eid] && CATALOG_MAP[eid].category === 'emote' && !wheelSeen[eid] && wheel.length < MAX_EMOTE_WHEEL) {
          wheelSeen[eid] = true;
          wheel.push(eid);
        }
      }
    } else {
      wheel.push('emote_wave');
    }

    var rawStreak = (raw.streak && typeof raw.streak === 'object') ? raw.streak : {};
    var streakCount = (typeof rawStreak.count === 'number' && isFinite(rawStreak.count) && rawStreak.count >= 0)
      ? Math.floor(rawStreak.count)
      : 0;
    var lastClaimDate = (typeof rawStreak.lastClaimDate === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(rawStreak.lastClaimDate))
      ? rawStreak.lastClaimDate
      : null;

    var rawQuests = (raw.quests && typeof raw.quests === 'object') ? raw.quests : {};
    var qDateKey = (typeof rawQuests.dateKey === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(rawQuests.dateKey))
      ? rawQuests.dateKey
      : def.quests.dateKey;
    var qProgress = {};
    if (rawQuests.progress && typeof rawQuests.progress === 'object') {
      var pk = Object.keys(rawQuests.progress);
      for (var p = 0; p < pk.length; p++) {
        var pv = rawQuests.progress[pk[p]];
        if (typeof pv === 'number' && isFinite(pv) && pv >= 0) {
          qProgress[pk[p]] = Math.floor(pv);
        }
      }
    }
    var qClaimed = {};
    if (rawQuests.claimed && typeof rawQuests.claimed === 'object') {
      var ck = Object.keys(rawQuests.claimed);
      for (var c = 0; c < ck.length; c++) {
        if (rawQuests.claimed[ck[c]]) qClaimed[ck[c]] = true;
      }
    }

    var rawCounters = (raw.counters && typeof raw.counters === 'object') ? raw.counters : {};
    var blockMineCarry = (typeof rawCounters.blockMineCarry === 'number' && isFinite(rawCounters.blockMineCarry) && rawCounters.blockMineCarry >= 0)
      ? Math.floor(rawCounters.blockMineCarry) % BLOCKS_PER_COIN
      : 0;
    var faucetClaims = (typeof rawCounters.faucetClaims === 'number' && isFinite(rawCounters.faucetClaims) && rawCounters.faucetClaims >= 0)
      ? Math.floor(rawCounters.faucetClaims)
      : 0;
    var eventsMap = {};
    if (rawCounters.events && typeof rawCounters.events === 'object') {
      var ek = Object.keys(rawCounters.events);
      for (var e = 0; e < ek.length; e++) {
        var ev = rawCounters.events[ek[e]];
        if (typeof ev === 'number' && isFinite(ev) && ev >= 0) {
          eventsMap[ek[e]] = Math.floor(ev);
        }
      }
    }

    return {
      version: SCHEMA_VERSION,
      coins: coins,
      totalEarned: totalEarned,
      totalSpent: totalSpent,
      owned: owned,
      equipped: {
        cape: eqCape,
        hat: eqHat,
        trail: eqTrail,
        skin: eqSkin,
        emoteWheel: wheel
      },
      streak: {
        count: streakCount,
        lastClaimDate: lastClaimDate
      },
      quests: {
        dateKey: qDateKey,
        progress: qProgress,
        claimed: qClaimed
      },
      counters: {
        blockMineCarry: blockMineCarry,
        faucetClaims: faucetClaims,
        events: eventsMap
      },
      updatedAt: (typeof raw.updatedAt === 'number' && isFinite(raw.updatedAt)) ? raw.updatedAt : Date.now()
    };
  }

  function getStorage() {
    try {
      if (typeof localStorage !== 'undefined' && localStorage) return localStorage;
    } catch (_) {}
    try {
      if (typeof window !== 'undefined' && window && window.localStorage) return window.localStorage;
    } catch (_) {}
    return null;
  }

  function saveStateToStorage() {
    var ls = getStorage();
    if (!ls || !_state) return false;
    try {
      ls.setItem(STORAGE_KEY, JSON.stringify(_state));
      return true;
    } catch (_) {
      return false;
    }
  }

  function loadFromStorage() {
    var ls = getStorage();
    if (ls) {
      try {
        var raw = ls.getItem(STORAGE_KEY);
        if (raw) {
          var parsed = JSON.parse(raw);
          _state = sanitizeState(parsed);
          return serializeState();
        }
      } catch (_) {}
    }
    _state = createDefaultState();
    saveStateToStorage();
    return serializeState();
  }

  function ensureState() {
    if (!_state) loadFromStorage();
    return _state;
  }

  function ensureQuestDay(dateKey) {
    var st = ensureState();
    var dk = getDateKey(dateKey);
    if (st.quests.dateKey !== dk) {
      st.quests = {
        dateKey: dk,
        progress: {},
        claimed: {}
      };
    }
    return dk;
  }

  function emitChange() {
    var snap = serializeState();
    for (var i = 0; i < _listeners.length; i++) {
      try {
        _listeners[i](snap);
      } catch (_) {}
    }
    for (var m = 0; m < _mountedHandles.length; m++) {
      try {
        if (_mountedHandles[m] && typeof _mountedHandles[m]._onStateUpdate === 'function') {
          _mountedHandles[m]._onStateUpdate(snap);
        }
      } catch (_) {}
    }
  }

  function commitChange() {
    if (_state) _state.updatedAt = Date.now();
    saveStateToStorage();
    emitChange();
  }

  function playSfx(kind) {
    try {
      if (!MC.Audio) return;
      if (kind === 'purchase' || kind === 'reward') {
        if (typeof MC.Audio.playLevelUp === 'function') {
          MC.Audio.playLevelUp();
          return;
        }
      }
      if (typeof MC.Audio.playUiClick === 'function') {
        MC.Audio.playUiClick();
      }
    } catch (_) {}
  }

  // ---------------------------------------------------------------------------
  // Catalog, Daily Deal, Pricing & Visual Specs
  // ---------------------------------------------------------------------------
  function getCatalog(category) {
    var out = [];
    for (var i = 0; i < CATALOG.length; i++) {
      var item = CATALOG[i];
      if (!category || category === 'all' || item.category === category) {
        out.push(cloneSimple(item));
      }
    }
    return out;
  }

  function getItem(itemId) {
    if (typeof itemId !== 'string') return null;
    var item = CATALOG_MAP[itemId];
    return item ? cloneSimple(item) : null;
  }

  function getDailyDeal(dateOverride) {
    var dk = getDateKey(dateOverride);
    var hash = hashString32('openvoxel_daily_deal:' + dk);
    var idx = hash % PAID_ITEM_IDS.length;
    var itemId = PAID_ITEM_IDS[idx];
    var item = CATALOG_MAP[itemId];
    var salePrice = Math.floor(item.price * DAILY_DEAL_DISCOUNT);
    return {
      dateKey: dk,
      itemId: itemId,
      item: cloneSimple(item),
      originalPrice: item.price,
      salePrice: salePrice,
      discountPercent: Math.round((1 - DAILY_DEAL_DISCOUNT) * 100)
    };
  }

  function getEffectivePrice(itemId, dateOverride) {
    var item = CATALOG_MAP[itemId];
    if (!item) return null;
    if (item.price <= 0) return 0;
    var deal = getDailyDeal(dateOverride);
    if (deal.itemId === itemId) return deal.salePrice;
    return item.price;
  }

  function getVisualSpec(itemId) {
    if (typeof itemId !== 'string') return null;
    var item = CATALOG_MAP[itemId];
    if (!item) return null;
    if (item.category === 'cape') {
      return {
        id: item.id,
        category: 'cape',
        name: item.name,
        pattern: item.pattern,
        primaryColor: item.primaryColor,
        accentColor: item.accentColor,
        emblem: item.emblem
      };
    }
    if (item.category === 'hat') {
      return {
        id: item.id,
        category: 'hat',
        name: item.name,
        geometryType: item.geometryType,
        primaryColor: item.primaryColor,
        accentColor: item.accentColor,
        glowColor: item.glowColor || null,
        offsetY: item.offsetY,
        scale: item.scale
      };
    }
    if (item.category === 'trail') {
      return {
        id: item.id,
        category: 'trail',
        name: item.name,
        style: item.style,
        colors: item.colors.slice(),
        rate: item.rate,
        size: item.size,
        speed: item.speed,
        gravity: item.gravity
      };
    }
    if (item.category === 'skin') {
      return {
        id: item.id,
        category: 'skin',
        name: item.name,
        skinId: item.skinId,
        colors: cloneSimple(item.colors)
      };
    }
    if (item.category === 'emote') {
      return {
        id: item.id,
        category: 'emote',
        name: item.name,
        emoteId: item.emoteId,
        durationSec: item.durationSec,
        animation: item.animation
      };
    }
    if (item.category === 'blueprint') {
      return {
        id: item.id,
        category: 'blueprint',
        name: item.name,
        blueprintId: item.blueprintId,
        dimensions: item.dimensions.slice(),
        blockCount: item.blockCount,
        theme: item.theme
      };
    }
    return null;
  }

  // ---------------------------------------------------------------------------
  // Economy, Purchases, Equip & Sync API
  // ---------------------------------------------------------------------------
  function getBalance() {
    return ensureState().coins;
  }

  function isOwned(itemId) {
    var st = ensureState();
    return st.owned.indexOf(itemId) !== -1;
  }

  function getOwned() {
    return ensureState().owned.slice();
  }

  function isBlueprintUnlocked(idOrBlueprintId) {
    var st = ensureState();
    if (st.owned.indexOf(idOrBlueprintId) !== -1) return true;
    for (var i = 0; i < st.owned.length; i++) {
      var item = CATALOG_MAP[st.owned[i]];
      if (item && item.category === 'blueprint' && item.blueprintId === idOrBlueprintId) {
        return true;
      }
    }
    return false;
  }

  function getUnlockedBlueprints() {
    var st = ensureState();
    var out = [];
    for (var i = 0; i < st.owned.length; i++) {
      var item = CATALOG_MAP[st.owned[i]];
      if (item && item.category === 'blueprint') {
        out.push(cloneSimple(item));
      }
    }
    return out;
  }

  function purchase(itemId, dateOverride) {
    var st = ensureState();
    var item = CATALOG_MAP[itemId];
    if (!item) {
      return { ok: false, reason: 'not_found', itemId: itemId, balance: st.coins };
    }
    if (st.owned.indexOf(itemId) !== -1) {
      return { ok: false, reason: 'already_owned', itemId: itemId, item: cloneSimple(item), balance: st.coins };
    }

    var deal = getDailyDeal(dateOverride);
    var wasDailyDeal = (deal.itemId === itemId && item.price > 0);
    var price = wasDailyDeal ? deal.salePrice : item.price;

    if (st.coins < price) {
      return {
        ok: false,
        reason: 'insufficient_funds',
        itemId: itemId,
        price: price,
        balance: st.coins,
        needed: price - st.coins
      };
    }

    st.coins -= price;
    st.totalSpent += price;
    st.owned.push(itemId);
    commitChange();
    playSfx('purchase');

    return {
      ok: true,
      itemId: itemId,
      item: cloneSimple(item),
      pricePaid: price,
      wasDailyDeal: wasDailyDeal,
      balance: st.coins
    };
  }

  function notifySkinStudio(skinItem) {
    if (!skinItem || !MC.SkinStudio) return;
    try {
      if (typeof MC.SkinStudio.applyPreset === 'function') {
        MC.SkinStudio.applyPreset(skinItem.skinId);
      } else if (typeof MC.SkinStudio.selectSkin === 'function') {
        MC.SkinStudio.selectSkin(skinItem.skinId);
      } else if (typeof MC.SkinStudio.setSkin === 'function') {
        MC.SkinStudio.setSkin(skinItem.skinId);
      }
    } catch (_) {}
  }

  function equip(itemId) {
    var st = ensureState();
    var item = CATALOG_MAP[itemId];
    if (!item) {
      return { ok: false, reason: 'not_found', itemId: itemId };
    }
    if (st.owned.indexOf(itemId) === -1) {
      return { ok: false, reason: 'not_owned', itemId: itemId };
    }
    if (item.category === 'blueprint') {
      return { ok: false, reason: 'not_equippable', itemId: itemId, category: 'blueprint' };
    }

    if (item.category === 'emote') {
      if (st.equipped.emoteWheel.indexOf(itemId) === -1) {
        if (st.equipped.emoteWheel.length >= MAX_EMOTE_WHEEL) {
          st.equipped.emoteWheel.pop();
        }
        st.equipped.emoteWheel.push(itemId);
      }
    } else if (item.category === 'cape' || item.category === 'hat' || item.category === 'trail' || item.category === 'skin') {
      st.equipped[item.category] = itemId;
      if (item.category === 'skin') {
        notifySkinStudio(item);
      }
    }

    commitChange();
    playSfx('ui');

    return {
      ok: true,
      itemId: itemId,
      category: item.category,
      equipped: getEquipped()
    };
  }

  function unequip(slotOrItemId) {
    var st = ensureState();
    if (typeof slotOrItemId !== 'string' || !slotOrItemId) {
      return { ok: false, reason: 'invalid_slot' };
    }

    function revertShopSkinIfActive(prevId) {
      if (!prevId || !MC.SkinStudio) return;
      var prevItem = CATALOG_MAP[prevId];
      if (!prevItem || prevItem.category !== 'skin') return;
      try {
        var cur = typeof MC.SkinStudio.getActiveSkin === 'function' ? MC.SkinStudio.getActiveSkin() : null;
        if (cur && cur.id === prevItem.skinId && typeof MC.SkinStudio.applyPreset === 'function') {
          MC.SkinStudio.applyPreset('steve');
        }
      } catch (_) {}
    }

    if (slotOrItemId === 'cape' || slotOrItemId === 'hat' || slotOrItemId === 'trail' || slotOrItemId === 'skin') {
      var prev = st.equipped[slotOrItemId];
      st.equipped[slotOrItemId] = null;
      if (slotOrItemId === 'skin') revertShopSkinIfActive(prev);
      commitChange();
      playSfx('ui');
      return { ok: true, slot: slotOrItemId, previousItemId: prev, equipped: getEquipped() };
    }

    var item = CATALOG_MAP[slotOrItemId];
    if (!item) {
      return { ok: false, reason: 'not_found', itemId: slotOrItemId };
    }

    if (item.category === 'emote') {
      var idx = st.equipped.emoteWheel.indexOf(slotOrItemId);
      if (idx === -1) {
        return { ok: false, reason: 'not_equipped', itemId: slotOrItemId };
      }
      st.equipped.emoteWheel.splice(idx, 1);
      commitChange();
      playSfx('ui');
      return { ok: true, slot: 'emote', previousItemId: slotOrItemId, equipped: getEquipped() };
    }

    if (st.equipped[item.category] === slotOrItemId) {
      st.equipped[item.category] = null;
      if (item.category === 'skin') revertShopSkinIfActive(slotOrItemId);
      commitChange();
      playSfx('ui');
      return { ok: true, slot: item.category, previousItemId: slotOrItemId, equipped: getEquipped() };
    }

    return { ok: false, reason: 'not_equipped', itemId: slotOrItemId };
  }

  function setEmoteWheel(emoteIds) {
    var st = ensureState();
    if (!Array.isArray(emoteIds)) return { ok: false, reason: 'invalid_wheel' };
    var next = [];
    var seen = {};
    for (var i = 0; i < emoteIds.length && next.length < MAX_EMOTE_WHEEL; i++) {
      var id = emoteIds[i];
      if (typeof id === 'string' && !seen[id] && isOwned(id) && CATALOG_MAP[id] && CATALOG_MAP[id].category === 'emote') {
        seen[id] = true;
        next.push(id);
      }
    }
    st.equipped.emoteWheel = next;
    commitChange();
    return { ok: true, emoteWheel: next.slice(), equipped: getEquipped() };
  }

  function getEquipped() {
    var st = ensureState();
    var eq = st.equipped;
    var emoteSpecs = [];
    for (var i = 0; i < eq.emoteWheel.length; i++) {
      var es = getVisualSpec(eq.emoteWheel[i]);
      if (es) emoteSpecs.push(es);
    }
    var specs = {
      cape: eq.cape ? getVisualSpec(eq.cape) : null,
      hat: eq.hat ? getVisualSpec(eq.hat) : null,
      trail: eq.trail ? getVisualSpec(eq.trail) : null,
      skin: eq.skin ? getVisualSpec(eq.skin) : null,
      emotes: emoteSpecs
    };
    return {
      cape: eq.cape,
      hat: eq.hat,
      trail: eq.trail,
      skin: eq.skin,
      emoteWheel: eq.emoteWheel.slice(),
      specs: specs,
      netPayload: {
        cape: eq.cape,
        hat: eq.hat,
        trail: eq.trail,
        skin: eq.skin,
        emoteWheel: eq.emoteWheel.slice()
      }
    };
  }

  // ---------------------------------------------------------------------------
  // Daily Quests, Daily Bonus Streak, Events & Free Faucet
  // ---------------------------------------------------------------------------
  function selectDailyQuestDefs(dateKey) {
    var out = [];
    for (var b = 0; b < QUEST_BUCKETS.length; b++) {
      var bucket = QUEST_BUCKETS[b];
      var h = hashString32('openvoxel_quest:' + dateKey + ':b' + b);
      out.push(bucket[h % bucket.length]);
    }
    return out;
  }

  function getDailyQuests(dateOverride) {
    var dk = ensureQuestDay(dateOverride);
    var st = ensureState();
    var defs = selectDailyQuestDefs(dk);
    var out = [];
    for (var i = 0; i < defs.length; i++) {
      var q = defs[i];
      var rawProg = st.quests.progress[q.id] || 0;
      var prog = rawProg > q.target ? q.target : rawProg;
      var completed = prog >= q.target;
      var claimed = !!st.quests.claimed[q.id];
      out.push({
        id: q.id,
        title: q.title,
        description: q.description,
        eventType: q.eventType,
        target: q.target,
        progress: prog,
        reward: q.reward,
        completed: completed,
        claimed: claimed,
        dateKey: dk,
        icon: q.icon
      });
    }
    return out;
  }

  function claimQuest(questId, dateOverride) {
    var dk = ensureQuestDay(dateOverride);
    var st = ensureState();
    var quests = getDailyQuests(dk);
    var target = null;
    for (var i = 0; i < quests.length; i++) {
      if (quests[i].id === questId) {
        target = quests[i];
        break;
      }
    }
    if (!target) {
      return { ok: false, reason: 'not_found', questId: questId, balance: st.coins };
    }
    if (target.claimed) {
      return { ok: false, reason: 'already_claimed', questId: questId, quest: target, balance: st.coins };
    }
    if (!target.completed) {
      return {
        ok: false,
        reason: 'incomplete',
        questId: questId,
        progress: target.progress,
        target: target.target,
        balance: st.coins
      };
    }

    st.quests.claimed[questId] = true;
    st.coins += target.reward;
    st.totalEarned += target.reward;
    target.claimed = true;
    commitChange();
    playSfx('reward');

    return {
      ok: true,
      questId: questId,
      quest: target,
      coinsEarned: target.reward,
      balance: st.coins
    };
  }

  function recordEvent(eventType, amount, dateOverride) {
    var st = ensureState();
    var rawKey = typeof eventType === 'string' ? eventType.trim().toLowerCase() : '';
    var normalized = EVENT_ALIASES[rawKey] || rawKey;
    var count = (amount === undefined || amount === null) ? 1 : Number(amount);
    if (!normalized || !isFinite(count) || count <= 0) {
      return {
        ok: false,
        eventType: normalized,
        amount: 0,
        coinsEarned: 0,
        balance: st.coins,
        questsUpdated: [],
        completedQuestIds: []
      };
    }
    count = Math.floor(count);
    if (count <= 0) {
      return {
        ok: false,
        eventType: normalized,
        amount: 0,
        coinsEarned: 0,
        balance: st.coins,
        questsUpdated: [],
        completedQuestIds: []
      };
    }

    var dk = ensureQuestDay(dateOverride);
    var coinsEarned = 0;

    if (normalized === 'block_mine') {
      var totalBlocks = (st.counters.blockMineCarry || 0) + count;
      coinsEarned = Math.floor(totalBlocks / BLOCKS_PER_COIN);
      st.counters.blockMineCarry = totalBlocks % BLOCKS_PER_COIN;
    } else if (typeof EVENT_REWARDS[normalized] === 'number' && EVENT_REWARDS[normalized] > 0) {
      coinsEarned = EVENT_REWARDS[normalized] * count;
    }

    st.counters.events[normalized] = (st.counters.events[normalized] || 0) + count;

    if (coinsEarned > 0) {
      st.coins += coinsEarned;
      st.totalEarned += coinsEarned;
    }

    // Update daily quest progress
    var defs = selectDailyQuestDefs(dk);
    var questsUpdated = [];
    var completedQuestIds = [];
    for (var i = 0; i < defs.length; i++) {
      var q = defs[i];
      if (q.eventType === normalized && !st.quests.claimed[q.id]) {
        var prev = st.quests.progress[q.id] || 0;
        var next = Math.min(q.target, prev + count);
        if (next !== prev) {
          st.quests.progress[q.id] = next;
          questsUpdated.push(q.id);
          if (prev < q.target && next >= q.target) {
            completedQuestIds.push(q.id);
          }
        }
      }
    }

    commitChange();

    return {
      ok: true,
      eventType: normalized,
      amount: count,
      coinsEarned: coinsEarned,
      balance: st.coins,
      questsUpdated: questsUpdated,
      completedQuestIds: completedQuestIds
    };
  }

  function getDailyBonusStatus(dateOverride) {
    var st = ensureState();
    var todayKey = getDateKey(dateOverride);
    var todayDay = parseDateKeyToUtcDay(todayKey);
    var lastKey = st.streak.lastClaimDate;
    var lastDay = lastKey ? parseDateKeyToUtcDay(lastKey) : null;

    var canClaim = true;
    var nextStreak = 1;
    if (lastDay !== null && todayDay !== null) {
      var diff = todayDay - lastDay;
      if (diff <= 0) {
        canClaim = false;
        nextStreak = Math.max(1, st.streak.count);
      } else if (diff === 1) {
        nextStreak = st.streak.count + 1;
      } else {
        nextStreak = 1;
      }
    }

    var rewardIndex = Math.min(nextStreak, STREAK_REWARDS.length) - 1;
    var nextReward = STREAK_REWARDS[rewardIndex];

    return {
      dateKey: todayKey,
      canClaim: canClaim,
      currentStreak: st.streak.count,
      nextStreak: nextStreak,
      nextReward: nextReward,
      lastClaimDate: lastKey,
      schedule: STREAK_REWARDS.slice()
    };
  }

  function claimDailyBonus(dateOverride) {
    var st = ensureState();
    var status = getDailyBonusStatus(dateOverride);
    if (!status.canClaim) {
      return {
        ok: false,
        reason: 'already_claimed',
        dateKey: status.dateKey,
        streak: st.streak.count,
        balance: st.coins
      };
    }

    st.streak.count = status.nextStreak;
    st.streak.lastClaimDate = status.dateKey;
    st.coins += status.nextReward;
    st.totalEarned += status.nextReward;
    commitChange();
    playSfx('reward');

    return {
      ok: true,
      dateKey: status.dateKey,
      streak: st.streak.count,
      rewardDay: Math.min(st.streak.count, STREAK_REWARDS.length),
      coinsEarned: status.nextReward,
      balance: st.coins
    };
  }

  function claimFreeStipend() {
    var st = ensureState();
    st.coins += FAUCET_AMOUNT;
    st.totalEarned += FAUCET_AMOUNT;
    st.counters.faucetClaims = (st.counters.faucetClaims || 0) + 1;
    commitChange();
    playSfx('reward');

    return {
      ok: true,
      coinsEarned: FAUCET_AMOUNT,
      balance: st.coins,
      totalFaucetClaims: st.counters.faucetClaims
    };
  }

  function serializeState() {
    var st = ensureState();
    return cloneSimple(st);
  }

  function hydrateState(remoteState) {
    _state = sanitizeState(remoteState);
    saveStateToStorage();
    emitChange();
    return serializeState();
  }

  function resetState(dateOverride) {
    _state = createDefaultState(dateOverride ? getDateKey(dateOverride) : undefined);
    saveStateToStorage();
    emitChange();
    return serializeState();
  }

  function subscribe(listener) {
    if (typeof listener !== 'function') return function () {};
    _listeners.push(listener);
    return function unsubscribe() {
      var idx = _listeners.indexOf(listener);
      if (idx !== -1) _listeners.splice(idx, 1);
    };
  }

  // ---------------------------------------------------------------------------
  // Crisp Pixel-Art Grid Artwork for Shop Cards (Zero Smooth Vector Curves)
  // ---------------------------------------------------------------------------
  function pxRect(x, y, w, h, fill, op) {
    return '<rect x="' + x + '" y="' + y + '" width="' + w + '" height="' + h + '" fill="' + fill + '"' +
      (op != null ? (' opacity="' + op + '"') : '') + '/>';
  }

  function renderCoinSvg(size) {
    var s = size || 18;
    return '<svg width="' + s + '" height="' + s + '" viewBox="0 0 12 12" shape-rendering="crispEdges" aria-hidden="true" style="display:inline-block;vertical-align:middle;flex-shrink:0;image-rendering:pixelated">' +
      pxRect(3, 1, 6, 10, '#d97706') +
      pxRect(2, 2, 8, 8, '#f59e0b') +
      pxRect(1, 3, 10, 6, '#f59e0b') +
      pxRect(3, 2, 6, 8, '#fbbf24') +
      pxRect(2, 3, 8, 6, '#fbbf24') +
      pxRect(4, 3, 4, 6, '#fef08a') +
      pxRect(5, 4, 2, 4, '#ffffff') +
      pxRect(3, 1, 6, 1, '#fef08a') +
      pxRect(3, 10, 6, 1, '#92400e') +
      '</svg>';
  }

  function renderCapeSvg(item) {
    var p = escapeHtml(item.primaryColor);
    var a = escapeHtml(item.accentColor);
    var pat = '';
    if (item.pattern === 'starfield') {
      pat =
        pxRect(7, 4, 1, 1, '#ffffff') +
        pxRect(11, 5, 1, 1, a) +
        pxRect(8, 10, 1, 1, '#e9d5ff') +
        pxRect(12, 11, 1, 1, '#ffffff') +
        pxRect(7, 13, 1, 1, a) +
        pxRect(9, 6, 2, 4, a) +
        pxRect(8, 7, 4, 2, a) +
        pxRect(9, 7, 2, 2, '#ffffff');
    } else if (item.pattern === 'creeper_grid') {
      pat =
        pxRect(7, 5, 2, 2, '#052e16') +
        pxRect(11, 5, 2, 2, '#052e16') +
        pxRect(9, 7, 2, 2, '#052e16') +
        pxRect(8, 8, 1, 3, '#052e16') +
        pxRect(11, 8, 1, 3, '#052e16') +
        pxRect(9, 9, 2, 1, '#052e16');
    } else if (item.pattern === 'dragon_scales') {
      pat =
        pxRect(8, 5, 4, 4, a, 0.35) +
        pxRect(7, 6, 6, 2, a) +
        pxRect(8, 8, 4, 2, a) +
        pxRect(8, 6, 1, 1, '#ffffff') +
        pxRect(11, 6, 1, 1, '#ffffff');
    } else if (item.pattern === 'flame_gradient') {
      pat =
        pxRect(6, 11, 8, 4, a) +
        pxRect(7, 9, 2, 2, a) +
        pxRect(11, 9, 2, 2, a) +
        pxRect(9, 8, 2, 3, '#fef08a') +
        pxRect(9, 5, 2, 2, '#fef08a');
    } else if (item.pattern === 'sculk_veins') {
      pat =
        pxRect(7, 4, 1, 3, a) + pxRect(8, 6, 1, 3, a) + pxRect(7, 9, 1, 4, a) +
        pxRect(12, 4, 1, 3, a) + pxRect(11, 6, 1, 3, a) + pxRect(12, 9, 1, 4, a) +
        pxRect(9, 7, 2, 3, a) + pxRect(9, 8, 2, 1, '#082f49');
    } else {
      pat =
        pxRect(6, 3, 8, 1, a) +
        pxRect(6, 13, 8, 1, a) +
        pxRect(8, 7, 1, 3, a) + pxRect(11, 7, 1, 3, a) +
        pxRect(9, 6, 2, 4, a);
    }
    return '<svg viewBox="0 0 20 17" width="96" height="80" shape-rendering="crispEdges" aria-hidden="true" style="image-rendering:pixelated">' +
      pxRect(5, 1, 10, 1, a) +
      pxRect(5, 2, 10, 13, '#111827') +
      pxRect(6, 2, 8, 13, p) +
      pxRect(5, 2, 1, 13, a) +
      pxRect(14, 2, 1, 13, a) +
      pxRect(6, 14, 3, 1, p) +
      pxRect(11, 14, 3, 1, p) +
      pxRect(9, 14, 2, 1, a) +
      pat +
      '</svg>';
  }

  function renderHatSvg(item) {
    var p = escapeHtml(item.primaryColor);
    var a = escapeHtml(item.accentColor);
    var shape = '';
    if (item.geometryType === 'crown') {
      shape =
        pxRect(4, 10, 12, 3, '#ca8a04') +
        pxRect(4, 5, 2, 6, p) +
        pxRect(9, 3, 2, 8, p) +
        pxRect(14, 5, 2, 6, p) +
        pxRect(6, 7, 3, 4, p) +
        pxRect(11, 7, 3, 4, p) +
        pxRect(4, 4, 2, 1, '#fef08a') +
        pxRect(9, 2, 2, 1, '#fef08a') +
        pxRect(14, 4, 2, 1, '#fef08a') +
        pxRect(6, 9, 2, 2, a) +
        pxRect(9, 8, 2, 3, a) +
        pxRect(12, 9, 2, 2, a);
    } else if (item.geometryType === 'wizard_cone') {
      shape =
        pxRect(3, 12, 14, 2, p) +
        pxRect(5, 11, 10, 1, a) +
        pxRect(6, 9, 8, 2, p) +
        pxRect(7, 7, 6, 2, p) +
        pxRect(8, 5, 4, 2, p) +
        pxRect(9, 3, 3, 2, p) +
        pxRect(10, 2, 2, 1, p) +
        pxRect(9, 7, 2, 2, a);
    } else if (item.geometryType === 'viking_helm') {
      shape =
        pxRect(3, 4, 2, 4, a) + pxRect(4, 7, 2, 2, a) +
        pxRect(15, 4, 2, 4, a) + pxRect(14, 7, 2, 2, a) +
        pxRect(5, 6, 10, 6, p) +
        pxRect(6, 5, 8, 1, p) +
        pxRect(9, 5, 2, 7, '#cbd5e1') +
        pxRect(5, 11, 10, 2, '#64748b');
    } else if (item.geometryType === 'halo_ring') {
      shape =
        pxRect(5, 6, 10, 1, p) +
        pxRect(4, 7, 12, 1, a) +
        pxRect(3, 8, 3, 2, p) +
        pxRect(14, 8, 3, 2, p) +
        pxRect(4, 10, 12, 1, a) +
        pxRect(5, 11, 10, 1, p) +
        pxRect(6, 7, 8, 1, '#ffffff');
    } else if (item.geometryType === 'top_hat') {
      shape =
        pxRect(3, 12, 14, 2, p) +
        pxRect(6, 4, 8, 8, p) +
        pxRect(6, 10, 8, 2, a) +
        pxRect(6, 4, 8, 1, '#475569');
    } else if (item.geometryType === 'cat_ears') {
      shape =
        pxRect(5, 10, 10, 2, p) +
        pxRect(4, 5, 4, 6, p) +
        pxRect(5, 6, 2, 4, a) +
        pxRect(12, 5, 4, 6, p) +
        pxRect(13, 6, 2, 4, a);
    } else {
      shape =
        pxRect(5, 3, 10, 10, p) +
        pxRect(6, 5, 8, 6, a) +
        pxRect(7, 6, 3, 1, '#fef3c7');
    }
    return '<svg viewBox="0 0 20 17" width="96" height="80" shape-rendering="crispEdges" aria-hidden="true" style="image-rendering:pixelated">' + shape + '</svg>';
  }

  function renderTrailSvg(item) {
    var cols = item.colors || ['#fde047', '#f59e0b', '#ffffff'];
    var c0 = escapeHtml(cols[0]);
    var c1 = escapeHtml(cols[1] || cols[0]);
    var c2 = escapeHtml(cols[2] || cols[0]);
    var st = item.style || 'sparkle';
    var px = '';
    if (st === 'ember') {
      // Rising blocky molten blaze flames & glowing cinder sparks
      px =
        pxRect(3, 12, 3, 3, c0) + pxRect(4, 11, 1, 2, c2) +
        pxRect(8, 9, 4, 5, c0) + pxRect(9, 7, 2, 4, c1) + pxRect(9, 10, 2, 2, c2) +
        pxRect(13, 5, 4, 6, c0) + pxRect(14, 3, 2, 5, c1) + pxRect(14, 6, 2, 3, c2) + pxRect(15, 7, 1, 1, '#ffffff') +
        pxRect(6, 6, 1, 1, c1) + pxRect(12, 2, 1, 1, c2) + pxRect(17, 4, 1, 1, c1);
    } else if (st === 'petal') {
      // Drifting 3x3 cherry blossom pixel clusters
      px =
        pxRect(3, 11, 3, 1, c0) + pxRect(4, 10, 1, 3, c1) + pxRect(4, 11, 1, 1, c2) +
        pxRect(8, 8, 3, 1, c1) + pxRect(9, 7, 1, 3, c0) + pxRect(9, 8, 1, 1, '#ffffff') +
        pxRect(13, 4, 3, 1, c0) + pxRect(14, 3, 1, 3, c0) + pxRect(14, 4, 1, 1, '#ffffff') +
        pxRect(12, 10, 2, 2, c1) + pxRect(6, 5, 2, 1, c2) + pxRect(16, 8, 2, 1, c0);
    } else if (st === 'void_orb') {
      // Swirling dark-core Ender portal violet motes
      px =
        pxRect(3, 11, 3, 3, c1) + pxRect(4, 12, 1, 1, c2) +
        pxRect(7, 8, 4, 4, c0) + pxRect(8, 9, 2, 2, c2) +
        pxRect(12, 4, 5, 5, c0) + pxRect(13, 5, 3, 3, c1) + pxRect(14, 6, 1, 1, '#ffffff') +
        pxRect(11, 3, 1, 1, c1) + pxRect(17, 9, 1, 1, c0) + pxRect(6, 6, 1, 1, c1);
    } else if (st === 'music_note') {
      // Chromatic pixel eighth notes drifting upward
      px =
        pxRect(3, 11, 3, 2, c0) + pxRect(5, 7, 1, 5, c0) + pxRect(6, 7, 2, 1, c0) +
        pxRect(8, 9, 3, 2, c1) + pxRect(10, 4, 1, 6, c1) + pxRect(11, 4, 3, 1, c1) + pxRect(13, 5, 1, 3, c1) +
        pxRect(13, 8, 3, 2, c2) + pxRect(15, 3, 1, 6, c2) + pxRect(16, 3, 2, 1, c2) +
        pxRect(4, 5, 1, 1, '#ffffff') + pxRect(12, 2, 1, 1, '#ffffff');
    } else if (st === 'snowflake') {
      // Crisp crystalline ice stars & frost motes
      px =
        pxRect(4, 10, 1, 5, c0) + pxRect(2, 12, 5, 1, c0) + pxRect(4, 12, 1, 1, '#ffffff') +
        pxRect(9, 7, 1, 5, c1) + pxRect(7, 9, 5, 1, c1) + pxRect(8, 8, 3, 3, c0, 0.5) + pxRect(9, 9, 1, 1, '#ffffff') +
        pxRect(15, 3, 1, 7, c0) + pxRect(12, 6, 7, 1, c0) +
        pxRect(13, 4, 1, 1, c1) + pxRect(17, 4, 1, 1, c1) + pxRect(13, 8, 1, 1, c1) + pxRect(17, 8, 1, 1, c1) +
        pxRect(15, 6, 1, 1, '#ffffff');
    } else {
      // Sparkle starfield bursts
      px =
        pxRect(4, 11, 1, 3, c0) + pxRect(3, 12, 3, 1, c0) +
        pxRect(9, 7, 1, 5, c1) + pxRect(7, 9, 5, 1, c1) + pxRect(9, 9, 1, 1, '#ffffff') +
        pxRect(15, 3, 1, 7, c0) + pxRect(12, 6, 7, 1, c0) + pxRect(14, 5, 3, 3, c1) + pxRect(15, 6, 1, 1, '#ffffff') +
        pxRect(6, 5, 1, 1, c2) + pxRect(12, 11, 1, 1, c0) + pxRect(17, 10, 1, 1, c2);
    }
    return '<svg viewBox="0 0 20 17" width="96" height="80" shape-rendering="crispEdges" aria-hidden="true" style="image-rendering:pixelated">' +
      pxRect(4, 13, 1, 1, c0, 0.45) + pxRect(7, 11, 1, 1, c1, 0.45) + pxRect(11, 8, 1, 1, c2, 0.45) +
      px +
      '</svg>';
  }

  function renderSkinSvg(item) {
    var col = item.colors || { primary: '#334155', accent: '#38bdf8', trim: '#fbbf24' };
    var p = escapeHtml(col.primary);
    var a = escapeHtml(col.accent);
    var t = escapeHtml(col.trim);
    var sid = item.skinId || '';
    var detail = '';
    if (sid === 'cyber_samurai') {
      // Kabuto crest, glowing cyan visor & diagonal crimson sash
      detail =
        pxRect(6, 1, 2, 1, t) + pxRect(12, 1, 2, 1, t) + pxRect(9, 1, 2, 2, t) +
        pxRect(7, 4, 6, 2, a) + pxRect(8, 4, 4, 1, '#ffffff') +
        pxRect(6, 9, 2, 1, t) + pxRect(8, 10, 2, 1, t) + pxRect(10, 11, 2, 1, t) + pxRect(12, 12, 2, 1, t) +
        pxRect(4, 8, 2, 2, t) + pxRect(14, 8, 2, 2, t);
    } else if (sid === 'warden_armor') {
      // Deep Dark sculk horns & glowing cyan ribcage core
      detail =
        pxRect(5, 2, 2, 3, a) + pxRect(13, 2, 2, 3, a) + pxRect(5, 1, 1, 2, '#55ffff') + pxRect(14, 1, 1, 2, '#55ffff') +
        pxRect(7, 3, 6, 4, p) + pxRect(8, 5, 4, 1, '#081b24') +
        pxRect(7, 9, 6, 1, t) + pxRect(7, 11, 6, 1, t) + pxRect(7, 13, 6, 1, t) +
        pxRect(9, 9, 2, 4, a) + pxRect(9, 10, 2, 2, '#b8ffff');
    } else if (sid === 'crystal_golem') {
      // Faceted amethyst crystal crown & glowing crystal chest clusters
      detail =
        pxRect(8, 1, 1, 2, a) + pxRect(10, 0, 2, 3, t) + pxRect(12, 1, 1, 2, a) +
        pxRect(8, 4, 1, 1, '#ffffff') + pxRect(11, 4, 1, 1, '#ffffff') +
        pxRect(4, 7, 2, 2, a) + pxRect(14, 7, 2, 2, a) +
        pxRect(8, 9, 4, 4, a) + pxRect(9, 10, 2, 2, '#ffffff');
    } else if (sid === 'shadow_phantom') {
      // Deep midnight cowl & glowing violet eyes + tattered shadow cloak
      detail =
        pxRect(6, 1, 8, 2, p) + pxRect(7, 3, 6, 4, '#05070e') +
        pxRect(8, 4, 1, 1, a) + pxRect(11, 4, 1, 1, a) +
        pxRect(6, 8, 8, 1, t) + pxRect(7, 10, 6, 1, a) +
        pxRect(6, 14, 2, 2, p) + pxRect(9, 14, 2, 2, p) + pxRect(12, 14, 2, 2, p);
    } else if (sid === 'solar_knight') {
      // Plumed golden sun helm, T-visor & scarlet tabard emblem
      detail =
        pxRect(9, 0, 2, 2, a) + pxRect(7, 2, 6, 1, t) +
        pxRect(7, 4, 6, 1, '#1e293b') + pxRect(9, 4, 2, 3, '#1e293b') +
        pxRect(8, 8, 4, 7, a) + pxRect(9, 9, 2, 3, t) + pxRect(8, 10, 4, 1, t) +
        pxRect(4, 8, 2, 2, t) + pxRect(14, 8, 2, 2, t);
    } else {
      detail =
        pxRect(8, 2, 4, 1, t) +
        pxRect(8, 4, 1, 1, a) + pxRect(11, 4, 1, 1, a) +
        pxRect(9, 6, 2, 1, t) +
        pxRect(9, 10, 2, 3, a) + pxRect(8, 11, 4, 1, a);
    }
    return '<svg viewBox="0 0 20 17" width="96" height="80" shape-rendering="crispEdges" aria-hidden="true" style="image-rendering:pixelated">' +
      pxRect(7, 2, 6, 6, p) +
      pxRect(6, 8, 8, 7, p) +
      pxRect(4, 8, 2, 6, p) +
      pxRect(14, 8, 2, 6, p) +
      pxRect(4, 13, 2, 1, a) +
      pxRect(14, 13, 2, 1, a) +
      pxRect(6, 14, 8, 1, t) +
      detail +
      '</svg>';
  }

  function renderEmoteSvg(item) {
    var p = escapeHtml(item.primaryColor || '#38bdf8');
    var a = escapeHtml(item.accentColor || '#e0f2fe');
    var pose = '';
    if (item.emoteId === 'backflip') {
      pose =
        pxRect(3, 5, 2, 1, a) + pxRect(2, 6, 1, 4, a) + pxRect(3, 10, 2, 1, a) +
        pxRect(15, 5, 2, 1, a) + pxRect(17, 6, 1, 4, a) + pxRect(16, 4, 1, 1, '#ffffff') +
        pxRect(8, 4, 4, 4, p) + pxRect(9, 5, 1, 1, '#ffffff') +
        pxRect(7, 8, 6, 4, a) +
        pxRect(7, 12, 2, 2, p) + pxRect(11, 12, 2, 2, p);
    } else if (item.emoteId === 'sit') {
      pose =
        pxRect(7, 3, 4, 4, p) + pxRect(9, 4, 1, 1, '#ffffff') +
        pxRect(7, 7, 4, 5, a) +
        pxRect(9, 10, 6, 2, p) +
        pxRect(4, 12, 12, 3, '#555555') + pxRect(4, 12, 12, 1, '#8b8b8b');
    } else if (item.emoteId === 'dance') {
      pose =
        pxRect(8, 2, 4, 4, p) + pxRect(9, 3, 1, 1, '#ffffff') + pxRect(11, 3, 1, 1, '#ffffff') +
        pxRect(7, 6, 6, 5, p) + pxRect(8, 7, 4, 3, a) +
        pxRect(4, 4, 3, 2, a) + pxRect(13, 8, 3, 2, a) +
        pxRect(6, 11, 3, 4, p) + pxRect(11, 11, 3, 4, p) +
        pxRect(3, 2, 1, 2, '#ffff55') + pxRect(4, 2, 1, 1, '#ffff55') +
        pxRect(16, 4, 1, 2, '#55ffff') + pxRect(17, 4, 1, 1, '#55ffff');
    } else if (item.emoteId === 'cheer') {
      // Both arms raised high in victory with gold pixel sparkles
      pose =
        pxRect(8, 3, 4, 4, p) + pxRect(9, 4, 1, 1, '#ffffff') + pxRect(11, 4, 1, 1, '#ffffff') +
        pxRect(7, 7, 6, 4, p) + pxRect(8, 8, 4, 2, a) +
        pxRect(5, 2, 2, 6, a) + pxRect(13, 2, 2, 6, a) +
        pxRect(7, 11, 2, 4, p) + pxRect(11, 11, 2, 4, p) +
        pxRect(3, 1, 1, 3, '#ffff55') + pxRect(2, 2, 3, 1, '#ffff55') +
        pxRect(16, 1, 1, 3, '#ffff55') + pxRect(15, 2, 3, 1, '#ffff55');
    } else if (item.emoteId === 'salute') {
      // Crisp guild salute: right hand bent to brow, gold shoulder epaulettes
      pose =
        pxRect(8, 2, 4, 4, p) + pxRect(8, 2, 4, 1, a) +
        pxRect(7, 6, 6, 5, p) + pxRect(6, 6, 2, 1, '#fbbf24') + pxRect(12, 6, 2, 1, '#fbbf24') +
        pxRect(5, 7, 2, 4, p) +
        pxRect(13, 4, 2, 4, a) + pxRect(11, 3, 3, 2, a) +
        pxRect(7, 11, 2, 4, p) + pxRect(11, 11, 2, 4, p);
    } else {
      // Friendly wave with motion arcs
      pose =
        pxRect(8, 2, 4, 4, p) + pxRect(9, 3, 1, 1, '#ffffff') + pxRect(11, 3, 1, 1, '#ffffff') +
        pxRect(7, 6, 6, 5, p) +
        pxRect(5, 7, 2, 4, a) +
        pxRect(13, 3, 2, 5, a) +
        pxRect(16, 2, 1, 2, '#ffffff') + pxRect(17, 4, 1, 2, a) +
        pxRect(7, 11, 2, 4, p) + pxRect(11, 11, 2, 4, p);
    }
    return '<svg viewBox="0 0 20 17" width="96" height="80" shape-rendering="crispEdges" aria-hidden="true" style="image-rendering:pixelated">' + pose + '</svg>';
  }

  function renderBlueprintSvg(item) {
    var p = escapeHtml(item.primaryColor || '#64748b');
    var a = escapeHtml(item.accentColor || '#38bdf8');
    var bpId = item.blueprintId || '';
    var art = '';
    if (bpId === 'sky_villa') {
      // Floating cloud island + modern glass villa + cherry blossom tree + waterfall
      art =
        pxRect(4, 10, 12, 2, '#e2e8f0') + pxRect(6, 12, 8, 1, '#94a3b8') +
        pxRect(5, 9, 10, 1, '#4cb848') +
        pxRect(7, 6, 6, 3, '#f8fafc') + pxRect(8, 7, 4, 2, a) + pxRect(6, 5, 8, 1, '#ffffff') +
        pxRect(13, 7, 1, 2, '#6b4423') + pxRect(12, 5, 3, 2, '#f9a8d4') +
        pxRect(5, 10, 2, 4, '#38bdf8');
    } else if (bpId === 'redstone_tower') {
      // Tall stone/iron spire + glowing redstone lamp band + crystal beacon dome
      art =
        pxRect(7, 11, 6, 3, '#475569') +
        pxRect(8, 5, 4, 6, '#94a3b8') +
        pxRect(7, 7, 6, 1, p) + pxRect(8, 7, 4, 1, a) +
        pxRect(8, 4, 4, 1, '#38bdf8') + pxRect(9, 3, 2, 1, '#e0f2fe') +
        pxRect(9, 9, 2, 2, '#ef4444') + pxRect(9, 12, 2, 2, '#0f172a');
    } else {
      // Grand Castle Keep: twin crenellated towers + crimson banners + portcullis
      art =
        pxRect(4, 7, 3, 6, p) + pxRect(13, 7, 3, 6, p) + pxRect(7, 8, 6, 5, p) +
        pxRect(4, 6, 1, 1, a) + pxRect(6, 6, 1, 1, a) +
        pxRect(13, 6, 1, 1, a) + pxRect(15, 6, 1, 1, a) +
        pxRect(5, 4, 1, 2, '#dc2626') + pxRect(14, 4, 1, 2, '#dc2626') +
        pxRect(9, 10, 2, 3, '#0f172a') + pxRect(8, 7, 4, 1, a);
    }
    return '<svg viewBox="0 0 20 17" width="96" height="80" shape-rendering="crispEdges" aria-hidden="true" style="image-rendering:pixelated">' +
      pxRect(2, 2, 16, 13, '#0f2942') +
      pxRect(2, 2, 16, 1, '#55ffff') + pxRect(2, 14, 16, 1, '#55ffff') +
      pxRect(2, 2, 1, 13, '#55ffff') + pxRect(17, 2, 1, 13, '#55ffff') +
      pxRect(3, 6, 14, 1, '#38bdf8', 0.22) + pxRect(3, 10, 14, 1, '#38bdf8', 0.22) +
      pxRect(7, 3, 1, 11, '#38bdf8', 0.22) + pxRect(12, 3, 1, 11, '#38bdf8', 0.22) +
      art +
      '</svg>';
  }

  function renderQuestIconSvg(iconName, size) {
    var s = size || 20;
    var px = '';
    if (iconName === 'pickaxe') {
      px =
        pxRect(3, 2, 8, 2, '#38bdf8') + pxRect(9, 4, 3, 2, '#38bdf8') + pxRect(11, 5, 2, 3, '#0284c7') +
        pxRect(8, 5, 2, 2, '#8b5a2b') + pxRect(6, 7, 2, 2, '#8b5a2b') + pxRect(4, 9, 2, 2, '#6b4423') + pxRect(2, 11, 2, 2, '#6b4423');
    } else if (iconName === 'sword') {
      px =
        pxRect(11, 2, 3, 3, '#7dd3fc') + pxRect(9, 4, 3, 3, '#38bdf8') + pxRect(7, 6, 3, 3, '#38bdf8') +
        pxRect(5, 7, 2, 2, '#fbbf24') + pxRect(7, 9, 2, 2, '#fbbf24') +
        pxRect(4, 10, 2, 2, '#8b5a2b') + pxRect(2, 12, 2, 2, '#6b4423');
    } else if (iconName === 'craft') {
      px =
        pxRect(2, 2, 12, 12, '#784c24') + pxRect(3, 3, 10, 10, '#c69355') +
        pxRect(3, 6, 10, 1, '#5c3818') + pxRect(3, 9, 10, 1, '#5c3818') +
        pxRect(6, 3, 1, 10, '#5c3818') + pxRect(9, 3, 1, 10, '#5c3818');
    } else if (iconName === 'emerald') {
      px =
        pxRect(5, 2, 6, 2, '#22c55e') + pxRect(4, 4, 8, 8, '#16a34a') + pxRect(5, 12, 6, 2, '#15803d') +
        pxRect(5, 4, 3, 4, '#86efac') + pxRect(6, 5, 1, 2, '#ffffff');
    } else if (iconName === 'globe') {
      px =
        pxRect(4, 2, 8, 12, '#2563eb') + pxRect(2, 4, 12, 8, '#2563eb') +
        pxRect(4, 4, 4, 3, '#22c55e') + pxRect(9, 6, 4, 4, '#22c55e') + pxRect(5, 9, 3, 3, '#4ade80') +
        pxRect(5, 3, 2, 1, '#93c5fd');
    } else if (iconName === 'trophy') {
      px =
        pxRect(4, 2, 8, 6, '#f59e0b') + pxRect(5, 3, 6, 4, '#fde047') +
        pxRect(2, 3, 2, 3, '#d97706') + pxRect(12, 3, 2, 3, '#d97706') +
        pxRect(7, 8, 2, 3, '#d97706') + pxRect(4, 11, 8, 2, '#92400e');
    } else if (iconName === 'blueprint') {
      px =
        pxRect(2, 3, 12, 10, '#0f2942') + pxRect(2, 3, 12, 1, '#55ffff') + pxRect(2, 12, 12, 1, '#55ffff') +
        pxRect(5, 6, 6, 4, '#e2e8f0') + pxRect(7, 8, 2, 2, '#0f172a');
    } else {
      // star
      px =
        pxRect(7, 2, 2, 12, '#fde047') + pxRect(2, 7, 12, 2, '#fde047') +
        pxRect(5, 5, 6, 6, '#f59e0b') + pxRect(7, 7, 2, 2, '#ffffff');
    }
    return '<svg viewBox="0 0 16 16" width="' + s + '" height="' + s + '" shape-rendering="crispEdges" aria-hidden="true" style="image-rendering:pixelated;flex-shrink:0">' + px + '</svg>';
  }

  function renderItemArtworkSvg(item) {
    if (!item) return '';
    if (item.category === 'cape') return renderCapeSvg(item);
    if (item.category === 'hat') return renderHatSvg(item);
    if (item.category === 'trail') return renderTrailSvg(item);
    if (item.category === 'skin') return renderSkinSvg(item);
    if (item.category === 'emote') return renderEmoteSvg(item);
    if (item.category === 'blueprint') return renderBlueprintSvg(item);
    return '';
  }

  // ---------------------------------------------------------------------------
  // Scoped Shop CSS Injection
  // ---------------------------------------------------------------------------
  var STYLE_ID = 'ov-shop-styles';

  function injectShopStyles(doc) {
    if (!doc || !doc.head) return;
    if (doc.getElementById(STYLE_ID)) return;
    var style = doc.createElement('style');
    style.id = STYLE_ID;
    style.textContent =
      '.ov-shop{font-family:\'Minecraft\',monospace;color:#404040;background:#c6c6c6;border:2px solid #000000;box-shadow:inset 3px 3px 0 #ffffff,inset -3px -3px 0 #555555;display:flex;flex-direction:column;max-height:calc(100vh - 32px);width:min(1000px,96vw);overflow:hidden;box-sizing:border-box;}' +
      '.ov-shop *{box-sizing:border-box;border-radius:0!important;}' +
      '.ov-shop-hdr{display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:10px;padding:12px 16px;background:#c6c6c6;border-bottom:2px solid #8b8b8b;}' +
      '.ov-shop-brand{display:flex;flex-direction:column;gap:4px;}' +
      '.ov-shop-title-row{display:flex;align-items:center;gap:10px;flex-wrap:wrap;}' +
      '.ov-shop-title{margin:0;font-size:18px;font-weight:normal;color:#404040;text-shadow:none;}' +
      '.ov-shop-free-pill{display:inline-flex;align-items:center;padding:2px 7px;font-size:11px;color:#55ff55;background:#212121;border:2px solid #000000;text-shadow:1px 1px 0 #000000;}' +
      '.ov-shop-actions{display:flex;align-items:center;gap:8px;flex-wrap:wrap;}' +
      '.ov-shop-wallet{display:inline-flex;align-items:center;gap:6px;padding:5px 10px;background:#000000;border:2px solid #555555;color:#ffaa00;font-size:14px;text-shadow:2px 2px 0 #3f2a00;}' +
      '.ov-shop-btn{cursor:pointer;font-family:\'Minecraft\',monospace;font-weight:normal;font-size:13px;padding:6px 11px;border:2px solid #000000;background-color:#6f6f6f;background-image:var(--mc-tex-btn);background-size:100% 100%;box-shadow:inset 2px 2px 0 rgba(255,255,255,0.34),inset -2px -3px 0 rgba(0,0,0,0.44);color:#e0e0e0;text-shadow:2px 2px 0 #3f3f3f;}' +
      '.ov-shop-btn:hover{background-color:#7b86bc;background-image:var(--mc-tex-btn-hover);color:#ffffa0;text-shadow:2px 2px 0 #3f3f28;}' +
      '.ov-shop-btn:active{transform:translateY(1px);}' +
      '.ov-shop-btn-gold{color:#ffff55;text-shadow:2px 2px 0 #3f3f00;}' +
      '.ov-shop-btn-green{color:#55ff55;text-shadow:2px 2px 0 #153f15;}' +
      '.ov-shop-btn-blue{color:#55ffff;text-shadow:2px 2px 0 #153f3f;}' +
      '.ov-shop-btn-muted{color:#aaaaaa;}' +
      '.ov-shop-btn-danger{color:#ff8080;}' +
      '.ov-shop-btn-close{padding:4px 9px;}' +
      '.ov-shop-tabs{display:flex;gap:4px;padding:8px 16px 0;background:#a8a8a8;border-bottom:2px solid #000000;overflow-x:auto;flex-shrink:0;}' +
      '.ov-shop-tab{cursor:pointer;font-family:\'Minecraft\',monospace;font-size:13px;padding:6px 12px;border:2px solid #000000;border-bottom:none;background:#8b8b8b;box-shadow:inset 2px 2px 0 #b8b8b8,inset -2px 0 0 #555555;color:#ffffff;text-shadow:2px 2px 0 #3f3f3f;white-space:nowrap;}' +
      '.ov-shop-tab:hover{background:#7b86bc;color:#ffffa0;}' +
      '.ov-shop-tab.active{background:#c6c6c6;box-shadow:inset 3px 3px 0 #ffffff,inset -3px 0 0 #555555;color:#404040;text-shadow:none;margin-bottom:-2px;padding-bottom:8px;}' +
      '.ov-shop-toast{padding:8px 16px;font-size:13px;background:#123d12;border-bottom:2px solid #000000;color:#55ff55;text-shadow:2px 2px 0 #000000;display:none;}' +
      '.ov-shop-toast.visible{display:block;}' +
      '.ov-shop-toast.error{background:#4a1212;color:#ff8080;}' +
      '.ov-shop-body{padding:14px 16px 18px;overflow-y:auto;flex:1;display:flex;flex-direction:column;gap:14px;background:#c6c6c6;}' +
      '.ov-deal-banner{display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:12px;padding:12px 14px;background:#8b8b8b;border:2px solid #000000;box-shadow:inset 2px 2px 0 #373737,inset -2px -2px 0 #ffffff;color:#ffffff;text-shadow:2px 2px 0 #3f3f3f;}' +
      '.ov-deal-left{display:flex;align-items:center;gap:12px;}' +
      '.ov-deal-art{width:80px;height:70px;display:flex;align-items:center;justify-content:center;background:#1a1a1a;border:2px solid #000000;box-shadow:inset 2px 2px 0 #373737,inset -2px -2px 0 #ffffff;flex-shrink:0;cursor:pointer;}' +
      '.ov-deal-art:hover{outline:2px solid #ffff55;outline-offset:-2px;}' +
      '.ov-deal-tag{display:inline-block;padding:2px 7px;font-size:11px;background:#212121;border:2px solid #000000;color:#ffaa00;margin-bottom:4px;}' +
      '.ov-deal-name{font-size:16px;font-weight:normal;color:#ffffff;margin:0 0 3px;}' +
      '.ov-deal-desc{font-size:12px;color:#e0e0e0;margin:0;}' +
      '.ov-deal-right{display:flex;flex-direction:column;align-items:flex-end;gap:6px;}' +
      '.ov-deal-prices{display:flex;align-items:center;gap:8px;}' +
      '.ov-price-old{font-size:12px;color:#cccccc;text-decoration:line-through;}' +
      '.ov-price-new{font-size:16px;color:#ffff55;text-shadow:2px 2px 0 #3f3f00;}' +
      '.ov-shop-grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(204px,1fr));gap:10px;}' +
      '.ov-item-card{display:flex;flex-direction:column;gap:7px;padding:10px;background:#a8a8a8;border:2px solid #000000;box-shadow:inset 2px 2px 0 #dcdcdc,inset -2px -2px 0 #555555;position:relative;color:#404040;}' +
      '.ov-item-card:hover{background:#b8b8b8;}' +
      '.ov-item-card.equipped{border-color:#00aa00;box-shadow:inset 2px 2px 0 #80ff80,inset -2px -2px 0 #1f5f1f;}' +
      '.ov-item-card.rarity-legendary{border-color:#aa6600;}' +
      '.ov-item-card.rarity-epic{border-color:#7722aa;}' +
      '.ov-card-top{display:flex;align-items:center;justify-content:space-between;gap:6px;}' +
      '.ov-rarity-badge{font-size:11px;padding:2px 6px;border:1px solid #000000;text-shadow:1px 1px 0 #000000;}' +
      '.ov-eq-pill{font-size:11px;padding:2px 6px;background:#123d12;color:#55ff55;border:1px solid #000000;text-shadow:1px 1px 0 #000000;}' +
      '.ov-shop-main{display:flex;gap:12px;align-items:flex-start;min-height:0;flex:1;overflow:hidden;}' +
      '.ov-shop-main .ov-shop-body{flex:1;min-width:0;max-height:100%;overflow-y:auto;}' +
      '.ov-shop-tryon{width:176px;flex-shrink:0;padding:10px;background:#8b8b8b;border:2px solid #000000;box-shadow:inset 2px 2px 0 #373737,inset -2px -2px 0 #ffffff;display:flex;flex-direction:column;align-items:center;gap:4px;text-align:center;}' +
      '.ov-tryon-hdr{font-size:11px;letter-spacing:0.6px;color:#ffff55;text-shadow:1px 1px 0 #000000;font-weight:bold;}' +
      '.ov-tryon-canvas{width:150px;height:184px;background:#1a1a1a;border:2px solid #000000;image-rendering:pixelated;display:block;cursor:grab;}' +
      '.ov-tryon-canvas:active{cursor:grabbing;}' +
      '.ov-card-voxel-canvas{width:96px;height:80px;image-rendering:pixelated;display:block;}' +
      '.ov-quest-head{display:flex;align-items:flex-start;gap:8px;}' +
      '.ov-tryon-label{font-size:12px;color:#ffffff;text-shadow:1px 1px 0 #3f3f3f;max-width:100%;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;}' +
      '.ov-tryon-sub{font-size:10px;color:#e0e0e0;text-shadow:1px 1px 0 #3f3f3f;}' +
      '@media (max-width:820px){.ov-shop-main{flex-direction:column;}.ov-shop-tryon{width:100%;}}' +
      '.ov-card-art{height:84px;display:flex;align-items:center;justify-content:center;background:#1a1a1a;box-shadow:inset 2px 2px 0 #373737,inset -2px -2px 0 #ffffff;cursor:pointer;}' +
      '.ov-card-art:hover{outline:2px solid #ffff55;outline-offset:-2px;}' +
      '.ov-card-name{font-size:14px;font-weight:normal;color:#202020;margin:0;}' +
      '.ov-card-desc{font-size:11px;line-height:1.35;color:#404040;margin:0;flex:1;}' +
      '.ov-card-foot{display:flex;align-items:center;justify-content:space-between;gap:8px;margin-top:4px;}' +
      '.ov-card-price{display:inline-flex;align-items:center;gap:4px;font-size:13px;color:#ffff55;background:#212121;padding:2px 6px;border:1px solid #000000;text-shadow:1px 1px 0 #000000;}' +
      '.ov-streak-box{padding:12px 14px;background:#8b8b8b;border:2px solid #000000;box-shadow:inset 2px 2px 0 #373737,inset -2px -2px 0 #ffffff;display:flex;flex-direction:column;gap:10px;color:#ffffff;text-shadow:2px 2px 0 #3f3f3f;}' +
      '.ov-streak-top{display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:10px;}' +
      '.ov-streak-days{display:grid;grid-template-columns:repeat(7,minmax(64px,1fr));gap:6px;overflow-x:auto;}' +
      '.ov-streak-day{padding:7px 5px;text-align:center;background:#555555;border:2px solid #000000;box-shadow:inset 2px 2px 0 #7a7a7a,inset -2px -2px 0 #333333;font-size:11px;color:#e0e0e0;}' +
      '.ov-streak-day.done{background:#1e4d1e;border-color:#55ff55;color:#aaffaa;}' +
      '.ov-streak-day.next{background:#5c4512;border-color:#ffaa00;color:#ffff55;}' +
      '.ov-quest-list{display:grid;grid-template-columns:repeat(auto-fill,minmax(280px,1fr));gap:10px;}' +
      '.ov-quest-card{padding:10px 12px;background:#a8a8a8;border:2px solid #000000;box-shadow:inset 2px 2px 0 #dcdcdc,inset -2px -2px 0 #555555;display:flex;flex-direction:column;gap:7px;color:#404040;}' +
      '.ov-quest-card.ready{border-color:#00aa00;}' +
      '.ov-quest-top{display:flex;align-items:flex-start;justify-content:space-between;gap:8px;}' +
      '.ov-quest-title{font-size:14px;font-weight:normal;color:#202020;margin:0;}' +
      '.ov-quest-desc{font-size:11px;color:#404040;margin:2px 0 0;}' +
      '.ov-quest-reward{font-size:12px;color:#ffff55;background:#212121;padding:2px 6px;border:1px solid #000000;white-space:nowrap;text-shadow:1px 1px 0 #000000;}' +
      '.ov-bar-wrap{height:10px;background:#1a2a14;border:2px solid #000000;overflow:hidden;}' +
      '.ov-bar-fill{height:100%;background:#80ff20;box-shadow:inset 0 2px 0 #b8ff6a,inset 0 -2px 0 #4aa810;}' +
      '.ov-quest-foot{display:flex;align-items:center;justify-content:space-between;font-size:12px;color:#404040;}' +
      '.ov-earn-guide{padding:10px 12px;background:#8b8b8b;box-shadow:inset 2px 2px 0 #373737,inset -2px -2px 0 #ffffff;font-size:12px;color:#ffffff;text-shadow:2px 2px 0 #3f3f3f;line-height:1.5;}' +
      '.ov-earn-guide strong{color:#ffff55;font-weight:normal;}';
    doc.head.appendChild(style);
  }

  // ---------------------------------------------------------------------------
  // Self-Contained Shop UI Mount
  // ---------------------------------------------------------------------------
  function mount(containerEl, options) {
    if (!containerEl || typeof containerEl.innerHTML === 'undefined') {
      throw new TypeError('MC.Shop.mount requires a valid DOM container element');
    }
    var opts = options || {};
    var doc = containerEl.ownerDocument || (typeof document !== 'undefined' ? document : null);
    injectShopStyles(doc);

    var activeTab = opts.initialTab || 'featured';
    var toastTimer = null;
    var toastMsg = '';
    var toastIsError = false;
    var unmounted = false;

    var unsubExternal = null;
    if (typeof opts.onChange === 'function') {
      unsubExternal = subscribe(opts.onChange);
    }

    function showToast(msg, isError) {
      toastMsg = msg;
      toastIsError = !!isError;
      var toastEl = containerEl.querySelector('.ov-shop-toast');
      if (toastEl) {
        toastEl.textContent = toastMsg;
        toastEl.className = 'ov-shop-toast visible' + (toastIsError ? ' error' : '');
      }
      if (toastTimer) clearTimeout(toastTimer);
      toastTimer = setTimeout(function () {
        toastMsg = '';
        var el = containerEl.querySelector('.ov-shop-toast');
        if (el) el.className = 'ov-shop-toast';
      }, 3200);
    }

    function isItemEquipped(item, eq) {
      if (!item || !eq) return false;
      if (item.category === 'emote') return eq.emoteWheel.indexOf(item.id) !== -1;
      return eq[item.category] === item.id;
    }

    function renderCardHtml(item, st, eq, deal) {
      var owned = st.owned.indexOf(item.id) !== -1;
      var equipped = isItemEquipped(item, eq);
      var rar = RARITY_META[item.rarity] || RARITY_META.common;
      var isDeal = (deal.itemId === item.id && item.price > 0);
      var price = isDeal ? deal.salePrice : item.price;

      var actionBtn = '';
      if (!owned) {
        var canAfford = st.coins >= price;
        actionBtn = '<button type="button" class="ov-shop-btn ' + (canAfford ? 'ov-shop-btn-gold' : 'ov-shop-btn-muted') +
          '" data-shop-action="buy" data-item-id="' + escapeHtml(item.id) + '">' +
          (price === 0 ? 'Claim Free' : 'Buy') + '</button>';
      } else if (item.category === 'blueprint') {
        actionBtn = '<button type="button" class="ov-shop-btn ov-shop-btn-blue" data-shop-action="use-blueprint" data-item-id="' +
          escapeHtml(item.id) + '">Unlocked</button>';
      } else if (equipped) {
        actionBtn = '<button type="button" class="ov-shop-btn ov-shop-btn-danger" data-shop-action="unequip" data-item-id="' +
          escapeHtml(item.id) + '">Unequip</button>';
      } else {
        actionBtn = '<button type="button" class="ov-shop-btn ov-shop-btn-green" data-shop-action="equip" data-item-id="' +
          escapeHtml(item.id) + '">Equip</button>';
      }

      var priceHtml = '';
      if (owned) {
        priceHtml = '<span class="ov-card-price" style="color:#4ade80">Owned</span>';
      } else if (price === 0) {
        priceHtml = '<span class="ov-card-price" style="color:#4ade80">FREE</span>';
      } else if (isDeal) {
        priceHtml = '<span class="ov-card-price">' + renderCoinSvg(15) +
          '<span class="ov-price-old">' + formatCoins(item.price) + '</span> ' +
          '<span>' + formatCoins(price) + ' VC</span></span>';
      } else {
        priceHtml = '<span class="ov-card-price">' + renderCoinSvg(15) + ' ' + formatCoins(price) + ' VC</span>';
      }

      return '<div class="ov-item-card rarity-' + escapeHtml(item.rarity) + (equipped ? ' equipped' : '') + '">' +
        '<div class="ov-card-top">' +
          '<span class="ov-rarity-badge" style="color:' + rar.color + ';background:' + rar.bg + '">' + escapeHtml(rar.label) + '</span>' +
          (equipped ? '<span class="ov-eq-pill">EQUIPPED</span>' : (isDeal && !owned ? '<span class="ov-deal-tag" style="margin:0">50% OFF</span>' : '')) +
        '</div>' +
        '<div class="ov-card-art" data-shop-action="preview-item" data-item-id="' + escapeHtml(item.id) + '" title="Click to preview on 3D avatar">' + renderItemArtworkSvg(item) + '</div>' +
        '<h4 class="ov-card-name">' + escapeHtml(item.name) + '</h4>' +
        '<p class="ov-card-desc">' + escapeHtml(item.description) + '</p>' +
        '<div class="ov-card-foot">' + priceHtml + actionBtn + '</div>' +
      '</div>';
    }

    function renderDealBannerHtml(st, eq, deal) {
      var item = deal.item;
      var owned = st.owned.indexOf(item.id) !== -1;
      var equipped = isItemEquipped(item, eq);
      var btnHtml = '';
      if (!owned) {
        btnHtml = '<button type="button" class="ov-shop-btn ov-shop-btn-gold" data-shop-action="buy" data-item-id="' +
          escapeHtml(item.id) + '">Buy Deal (' + formatCoins(deal.salePrice) + ' VC)</button>';
      } else if (item.category === 'blueprint') {
        btnHtml = '<button type="button" class="ov-shop-btn ov-shop-btn-blue" data-shop-action="use-blueprint" data-item-id="' +
          escapeHtml(item.id) + '">Blueprint Unlocked</button>';
      } else if (equipped) {
        btnHtml = '<button type="button" class="ov-shop-btn ov-shop-btn-danger" data-shop-action="unequip" data-item-id="' +
          escapeHtml(item.id) + '">Unequip</button>';
      } else {
        btnHtml = '<button type="button" class="ov-shop-btn ov-shop-btn-green" data-shop-action="equip" data-item-id="' +
          escapeHtml(item.id) + '">Equip Now</button>';
      }

      return '<div class="ov-deal-banner">' +
        '<div class="ov-deal-left">' +
          '<div class="ov-deal-art" data-shop-action="preview-item" data-item-id="' + escapeHtml(item.id) + '" title="Click to preview on 3D avatar">' + renderItemArtworkSvg(item) + '</div>' +
          '<div>' +
            '<span class="ov-deal-tag">DAILY FEATURED DEAL - 50% OFF</span>' +
            '<h3 class="ov-deal-name">' + escapeHtml(item.name) + '</h3>' +
            '<p class="ov-deal-desc">' + escapeHtml(item.description) + '</p>' +
          '</div>' +
        '</div>' +
        '<div class="ov-deal-right">' +
          '<div class="ov-deal-prices">' +
            '<span class="ov-price-old">' + formatCoins(deal.originalPrice) + ' VC</span>' +
            '<span class="ov-price-new">' + renderCoinSvg(16) + ' ' + formatCoins(deal.salePrice) + ' VC</span>' +
          '</div>' +
          btnHtml +
        '</div>' +
      '</div>';
    }

    function renderQuestsTabHtml(dateOverride) {
      var bonus = getDailyBonusStatus(dateOverride);
      var quests = getDailyQuests(dateOverride);

      var streakDaysHtml = '';
      for (var d = 0; d < bonus.schedule.length; d++) {
        var dayNum = d + 1;
        var done = bonus.canClaim ? (dayNum < bonus.nextStreak) : (dayNum <= bonus.currentStreak);
        var isNext = bonus.canClaim && (dayNum === Math.min(bonus.nextStreak, 7));
        streakDaysHtml += '<div class="ov-streak-day' + (done ? ' done' : '') + (isNext ? ' next' : '') + '">' +
          '<div style="font-weight:900">Day ' + dayNum + '</div>' +
          '<div style="margin-top:3px;font-weight:800">+' + formatCoins(bonus.schedule[d]) + ' VC</div>' +
        '</div>';
      }

      var questsHtml = '';
      for (var q = 0; q < quests.length; q++) {
        var quest = quests[q];
        var pct = Math.min(100, Math.round((quest.progress / Math.max(1, quest.target)) * 100));
        var btn = '';
        if (quest.claimed) {
          btn = '<button type="button" class="ov-shop-btn ov-shop-btn-muted" disabled>Claimed</button>';
        } else if (quest.completed) {
          btn = '<button type="button" class="ov-shop-btn ov-shop-btn-green" data-shop-action="claim-quest" data-quest-id="' +
            escapeHtml(quest.id) + '">Claim +' + formatCoins(quest.reward) + ' VC</button>';
        } else {
          btn = '<span style="color:#64748b;font-weight:800">In Progress</span>';
        }
        questsHtml += '<div class="ov-quest-card' + (quest.completed && !quest.claimed ? ' ready' : '') + '">' +
          '<div class="ov-quest-top">' +
            '<div class="ov-quest-head">' + renderQuestIconSvg(quest.icon, 22) + '<div><h4 class="ov-quest-title">' + escapeHtml(quest.title) + '</h4>' +
            '<p class="ov-quest-desc">' + escapeHtml(quest.description) + '</p></div></div>' +
            '<span class="ov-quest-reward">+' + formatCoins(quest.reward) + ' VC</span>' +
          '</div>' +
          '<div class="ov-bar-wrap"><div class="ov-bar-fill" style="width:' + pct + '%"></div></div>' +
          '<div class="ov-quest-foot"><span>' + quest.progress + ' / ' + quest.target + '</span>' + btn + '</div>' +
        '</div>';
      }

      return '<div class="ov-streak-box">' +
        '<div class="ov-streak-top">' +
          '<div>' +
            '<h3 style="margin:0;font-size:15px;font-weight:900;color:#fff">Daily Login Streak (Current: Day ' + bonus.currentStreak + ')</h3>' +
            '<div style="font-size:11px;color:#94a3b8;margin-top:2px">Check in every day to build up to +1,000 VC per day.</div>' +
          '</div>' +
          (bonus.canClaim
            ? '<button type="button" class="ov-shop-btn ov-shop-btn-gold" data-shop-action="claim-daily">Claim Day ' +
              Math.min(bonus.nextStreak, 7) + ' (+' + formatCoins(bonus.nextReward) + ' VC)</button>'
            : '<button type="button" class="ov-shop-btn ov-shop-btn-muted" disabled>Claimed Today</button>') +
        '</div>' +
        '<div class="ov-streak-days">' + streakDaysHtml + '</div>' +
      '</div>' +
      '<div>' +
        '<h3 style="margin:0 0 10px;font-size:14px;font-weight:900;color:#e2e8f0">Daily Quests (' + escapeHtml(bonus.dateKey) + ')</h3>' +
        '<div class="ov-quest-list">' + questsHtml + '</div>' +
      '</div>' +
      '<div class="ov-earn-guide">' +
        '<strong>Ways to Earn Voxel Coins (100% Free):</strong> ' +
        'Mine 5 Blocks (+1 VC) &bull; Mob Kill (+25 VC) &bull; Villager Trade (+30 VC) &bull; Advancement (+100 VC) &bull; ' +
        'Publish Blueprint (+150 VC) &bull; Mini-Game Win (+200 VC) &bull; Boss Kill (+300 VC) &bull; Or tap <strong>+1,000 VC Faucet</strong> anytime!' +
      '</div>';
    }

    function render() {
      if (unmounted) return;
      var st = ensureState();
      var eq = getEquipped();
      var deal = getDailyDeal();
      var bonus = getDailyBonusStatus();
      var quests = getDailyQuests();

      var claimableQuestCount = 0;
      for (var q = 0; q < quests.length; q++) {
        if (quests[q].completed && !quests[q].claimed) claimableQuestCount++;
      }

      var tabsHtml = '';
      for (var t = 0; t < CATEGORIES.length; t++) {
        var tab = CATEGORIES[t];
        var badge = '';
        if (tab.id === 'quests' && (claimableQuestCount > 0 || bonus.canClaim)) {
          badge = ' (' + (claimableQuestCount + (bonus.canClaim ? 1 : 0)) + ')';
        }
        tabsHtml += '<button type="button" class="ov-shop-tab' + (activeTab === tab.id ? ' active' : '') +
          '" data-shop-tab="' + tab.id + '">' + escapeHtml(tab.label + badge) + '</button>';
      }

      var bodyHtml = '';
      if (activeTab === 'quests') {
        bodyHtml = renderQuestsTabHtml();
      } else if (activeTab === 'featured') {
        bodyHtml = renderDealBannerHtml(st, eq, deal);
        var featuredIds = [
          'cape_warden', 'hat_crown', 'trail_rainbow', 'skin_cyber_samurai',
          'emote_backflip', 'bp_grand_castle', 'cape_ender', 'hat_halo'
        ];
        var cards = '';
        for (var fi = 0; fi < featuredIds.length; fi++) {
          var fItem = CATALOG_MAP[featuredIds[fi]];
          if (fItem) cards += renderCardHtml(fItem, st, eq, deal);
        }
        bodyHtml += '<div class="ov-shop-grid">' + cards + '</div>';
      } else {
        var list = getCatalog(activeTab);
        var gridCards = '';
        for (var i = 0; i < list.length; i++) {
          gridCards += renderCardHtml(list[i], st, eq, deal);
        }
        bodyHtml = '<div class="ov-shop-grid">' + gridCards + '</div>';
      }

      containerEl.innerHTML =
        '<div class="ov-shop" role="dialog" aria-label="Voxel Market Cosmetic Shop">' +
          '<div class="ov-shop-hdr">' +
            '<div class="ov-shop-brand">' +
              '<div class="ov-shop-title-row">' +
                '<h2 class="ov-shop-title">VOXEL MARKET</h2>' +
                '<span class="ov-shop-free-pill">' + escapeHtml(DISCLAIMER_TEXT) + '</span>' +
              '</div>' +
            '</div>' +
            '<div class="ov-shop-actions">' +
              '<span class="ov-shop-wallet" data-shop-balance="' + st.coins + '">' +
                renderCoinSvg(18) + ' ' + formatCoins(st.coins) + ' ' + CURRENCY_SYMBOL +
              '</span>' +
              '<button type="button" class="ov-shop-btn ' + (bonus.canClaim ? 'ov-shop-btn-gold' : 'ov-shop-btn-muted') +
                '" data-shop-action="claim-daily">' +
                (bonus.canClaim ? 'Daily +' + formatCoins(bonus.nextReward) + ' VC' : 'Daily Claimed') +
              '</button>' +
              '<button type="button" class="ov-shop-btn ov-shop-btn-blue" data-shop-action="faucet" title="OpenVoxel Free Sandbox Refill">+1,000 VC Faucet</button>' +
              (typeof opts.onOpenSkinStudio === 'function' ? '<button type="button" class="ov-shop-btn ov-shop-btn-green" data-shop-action="open-skin-studio" title="Customize & Equip Skins in Skin Studio">Skin Studio</button>' : '') +
              (typeof opts.onClose === 'function' ? '<button type="button" class="ov-shop-btn ov-shop-btn-close" data-shop-action="close" aria-label="Close Shop">X</button>' : '') +
            '</div>' +
          '</div>' +
          '<div class="ov-shop-tabs">' + tabsHtml + '</div>' +
          '<div class="ov-shop-toast' + (toastMsg ? (' visible' + (toastIsError ? ' error' : '')) : '') + '">' + escapeHtml(toastMsg) + '</div>' +
          '<div class="ov-shop-main">' +
            '<div class="ov-shop-body">' + bodyHtml + '</div>' +
            '<aside class="ov-shop-tryon" aria-label="Live 3D Try-On Preview">' +
              '<div class="ov-tryon-hdr">3D TRY-ON</div>' +
              '<canvas class="ov-tryon-canvas" width="150" height="184"></canvas>' +
              '<div class="ov-tryon-label">' + escapeHtml(previewItem ? previewItem.name : 'Equipped Look') + '</div>' +
              '<div class="ov-tryon-sub">' + escapeHtml(previewItem ? ('Previewing ' + previewItem.category) : 'Click any item to preview') + '</div>' +
              (previewItem ? '<button type="button" class="ov-shop-btn ov-shop-btn-muted" data-shop-action="reset-preview" style="margin-top:6px;width:100%;">Reset Look</button>' : '') +
            '</aside>' +
          '</div>' +
        '</div>';

      renderTryOnPreview();
      renderCardVoxelPreviews();
    }

    var previewItem = null;
    var previewYaw = -0.42;
    var previewPitch = 0.14;
    var previewAnimTime = 0.4;
    var tryonDragging = false;
    var tryonLastX = 0;
    var tryonLastY = 0;
    var tryonRafId = 0;
    var tryonLastTs = 0;

    function resolvePreviewSkinPixels(item) {
      if (!MC.SkinStudio) return null;
      if (item && item.category === 'skin') {
        if (typeof MC.SkinStudio.getShopSkinPixels === 'function') {
          var sp = MC.SkinStudio.getShopSkinPixels(item.id);
          if (sp) return sp;
        }
        if (item.skinId && typeof MC.SkinStudio.getPresetPixels === 'function') {
          var pp = MC.SkinStudio.getPresetPixels(item.skinId);
          if (pp) return pp;
        }
      }
      var activeSkin = typeof MC.SkinStudio.getActiveSkin === 'function' ? MC.SkinStudio.getActiveSkin() : null;
      if (activeSkin && activeSkin.pixels) return activeSkin.pixels;
      if (typeof MC.SkinStudio.getActivePixels === 'function') return MC.SkinStudio.getActivePixels();
      return null;
    }

    function renderTryOnPreview() {
      if (unmounted || typeof containerEl.querySelector !== 'function') return;
      var canvas = containerEl.querySelector('.ov-tryon-canvas');
      if (!canvas || !MC.SkinStudio || typeof MC.SkinStudio.render3DPreview !== 'function') return;
      try {
        var activeSkin = typeof MC.SkinStudio.getActiveSkin === 'function' ? MC.SkinStudio.getActiveSkin() : null;
        var pixels = resolvePreviewSkinPixels(previewItem);
        var armModel = activeSkin && activeSkin.armModel ? activeSkin.armModel : 'classic';
        var eq = getEquipped();
        var eqSpecs = (eq && eq.specs) ? eq.specs : {};
        var cos = {
          cape: eqSpecs.cape || null,
          hat: eqSpecs.hat || null,
          trail: eqSpecs.trail || null
        };
        var emoteId = null;
        var animMode = 'idle';
        if (previewItem) {
          if (previewItem.category === 'cape') cos.cape = previewItem;
          else if (previewItem.category === 'hat') cos.hat = previewItem;
          else if (previewItem.category === 'trail') { cos.trail = previewItem; animMode = 'walk'; }
          else if (previewItem.category === 'emote') { emoteId = previewItem.emoteId || null; animMode = 'idle'; }
        } else if (cos.trail) {
          animMode = 'walk';
        }
        if (pixels) {
          MC.SkinStudio.render3DPreview(canvas, pixels, {
            yaw: previewYaw,
            pitch: previewPitch,
            animTime: previewAnimTime,
            animMode: animMode,
            armModel: armModel,
            showOverlay: true,
            cosmetics: cos,
            emote: emoteId
          });
        }
        if (!canvas._ovOrbitBound && typeof canvas.addEventListener === 'function') {
          canvas._ovOrbitBound = true;
          canvas.addEventListener('mousedown', function (ev) {
            tryonDragging = true;
            tryonLastX = ev.clientX || 0;
            tryonLastY = ev.clientY || 0;
          });
        }
      } catch (_) {}
    }

    function renderCardVoxelPreviews() {
      if (unmounted || typeof document === 'undefined' || typeof containerEl.querySelectorAll !== 'function') return;
      if (!MC.SkinStudio || typeof MC.SkinStudio.render3DPreview !== 'function') return;
      var basePixels = resolvePreviewSkinPixels(null);
      if (!basePixels) return;
      var nodes = containerEl.querySelectorAll('.ov-card-art[data-item-id]');
      if (!nodes || !nodes.length) return;
      for (var i = 0; i < nodes.length; i++) {
        var el = nodes[i];
        var id = el.getAttribute && el.getAttribute('data-item-id');
        var item = id && CATALOG_MAP[id];
        if (!item || (item.category !== 'skin' && item.category !== 'cape' && item.category !== 'hat')) continue;
        try {
          var cv = document.createElement('canvas');
          cv.width = 96;
          cv.height = 80;
          cv.className = 'ov-card-voxel-canvas';
          var ctx = cv.getContext && cv.getContext('2d');
          if (!ctx) continue;
          if ('imageSmoothingEnabled' in ctx) ctx.imageSmoothingEnabled = false;
          var px = item.category === 'skin' ? resolvePreviewSkinPixels(item) : basePixels;
          if (!px) continue;
          var cos = {};
          if (item.category === 'cape') cos.cape = item;
          else if (item.category === 'hat') cos.hat = item;
          MC.SkinStudio.render3DPreview(cv, px, {
            yaw: item.category === 'cape' ? (Math.PI - 0.36) : -0.44,
            pitch: item.category === 'hat' ? 0.24 : 0.14,
            zoom: item.category === 'hat' ? 1.25 : 1.0,
            animTime: 0.35,
            animMode: 'idle',
            showOverlay: true,
            cosmetics: cos
          });
          el.innerHTML = '';
          el.appendChild(cv);
        } catch (_) {}
      }
    }

    function onWindowMouseMove(ev) {
      if (!tryonDragging || unmounted) return;
      var cx = ev.clientX || 0;
      var cy = ev.clientY || 0;
      previewYaw += (cx - tryonLastX) * 0.014;
      previewPitch = Math.max(-0.9, Math.min(0.9, previewPitch + (cy - tryonLastY) * 0.01));
      tryonLastX = cx;
      tryonLastY = cy;
      renderTryOnPreview();
    }

    function onWindowMouseUp() {
      tryonDragging = false;
    }

    if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
      window.addEventListener('mousemove', onWindowMouseMove);
      window.addEventListener('mouseup', onWindowMouseUp);
      if (typeof window.requestAnimationFrame === 'function') {
        var tickTryOn = function (ts) {
          if (unmounted) return;
          if (tryonLastTs > 0) {
            var dt = Math.min(0.1, (ts - tryonLastTs) * 0.001);
            previewAnimTime += dt;
            if (!tryonDragging) previewYaw += dt * 0.35;
            if (previewItem && (previewItem.category === 'emote' || previewItem.category === 'trail')) {
              renderTryOnPreview();
            }
          }
          tryonLastTs = ts;
          tryonRafId = window.requestAnimationFrame(tickTryOn);
        };
        tryonRafId = window.requestAnimationFrame(tickTryOn);
      }
    }

    function onClick(e) {
      if (unmounted) return;
      var target = e.target;
      while (target && target !== containerEl) {
        if (target.getAttribute && (target.getAttribute('data-shop-tab') || target.getAttribute('data-shop-action'))) {
          break;
        }
        target = target.parentNode;
      }
      if (!target || target === containerEl || !target.getAttribute) return;

      var tabId = target.getAttribute('data-shop-tab');
      if (tabId) {
        activeTab = tabId;
        playSfx('ui');
        render();
        return;
      }

      var action = target.getAttribute('data-shop-action');
      if (!action) return;

      if (action === 'close') {
        if (typeof opts.onClose === 'function') opts.onClose();
        return;
      }

      if (action === 'open-skin-studio') {
        playSfx('ui');
        if (typeof opts.onOpenSkinStudio === 'function') opts.onOpenSkinStudio();
        return;
      }

      if (action === 'reset-preview') {
        playSfx('ui');
        previewItem = null;
        render();
        return;
      }

      if (action === 'preview-item') {
        var pid = target.getAttribute('data-item-id');
        if (pid && CATALOG_MAP[pid]) {
          previewItem = CATALOG_MAP[pid];
          previewYaw = previewItem.category === 'cape' ? Math.PI - 0.38 : -0.42;
          playSfx('ui');
          render();
        }
        return;
      }

      if (action === 'faucet') {
        var fRes = claimFreeStipend();
        showToast('OpenVoxel Faucet: +' + formatCoins(fRes.coinsEarned) + ' VC added! Balance: ' + formatCoins(fRes.balance) + ' VC', false);
        return;
      }

      if (action === 'claim-daily') {
        var dRes = claimDailyBonus();
        if (dRes.ok) {
          showToast('Daily Streak Day ' + dRes.streak + ' claimed: +' + formatCoins(dRes.coinsEarned) + ' VC!', false);
        } else {
          showToast('Daily login bonus already claimed today. Come back tomorrow!', true);
        }
        return;
      }

      if (action === 'claim-quest') {
        var qid = target.getAttribute('data-quest-id');
        var qRes = claimQuest(qid);
        if (qRes.ok) {
          showToast('Quest "' + qRes.quest.title + '" claimed: +' + formatCoins(qRes.coinsEarned) + ' VC!', false);
        } else {
          showToast('Quest cannot be claimed yet.', true);
        }
        return;
      }

      var itemId = target.getAttribute('data-item-id');
      if (!itemId) return;

      if (action === 'buy') {
        var bRes = purchase(itemId);
        if (bRes.ok) {
          showToast('Unlocked ' + bRes.item.name + ' for ' + formatCoins(bRes.pricePaid) + ' VC!', false);
        } else if (bRes.reason === 'insufficient_funds') {
          showToast('Need ' + formatCoins(bRes.needed) + ' more VC! Earn by playing or tap +1,000 VC Faucet.', true);
        } else {
          showToast('Unable to purchase item (' + bRes.reason + ').', true);
        }
        return;
      }

      if (action === 'equip') {
        var eRes = equip(itemId);
        if (eRes.ok) {
          var eItem = CATALOG_MAP[itemId];
          showToast('Equipped ' + (eItem ? eItem.name : itemId) + '!', false);
        }
        return;
      }

      if (action === 'unequip') {
        var uRes = unequip(itemId);
        if (uRes.ok) {
          var uItem = CATALOG_MAP[itemId];
          showToast('Unequipped ' + (uItem ? uItem.name : itemId) + '.', false);
        }
        return;
      }

      if (action === 'use-blueprint') {
        var bpItem = CATALOG_MAP[itemId];
        if (typeof opts.onUseBlueprint === 'function' && bpItem) {
          opts.onUseBlueprint(cloneSimple(bpItem));
        } else if (bpItem) {
          showToast(bpItem.name + ' is unlocked in your Blueprint Library!', false);
        }
      }
    }

    containerEl.addEventListener('click', onClick);

    var handle = {
      _onStateUpdate: function () {
        if (!unmounted) render();
      },
      refresh: function () {
        render();
      },
      setTab: function (tabId) {
        activeTab = tabId;
        render();
      },
      getState: function () {
        return serializeState();
      },
      unmount: function () {
        if (unmounted) return;
        unmounted = true;
        if (toastTimer) clearTimeout(toastTimer);
        if (tryonRafId && typeof window !== 'undefined' && typeof window.cancelAnimationFrame === 'function') {
          window.cancelAnimationFrame(tryonRafId);
          tryonRafId = 0;
        }
        if (typeof window !== 'undefined' && typeof window.removeEventListener === 'function') {
          window.removeEventListener('mousemove', onWindowMouseMove);
          window.removeEventListener('mouseup', onWindowMouseUp);
        }
        containerEl.removeEventListener('click', onClick);
        if (unsubExternal) unsubExternal();
        var idx = _mountedHandles.indexOf(handle);
        if (idx !== -1) _mountedHandles.splice(idx, 1);
        containerEl.innerHTML = '';
      }
    };

    _mountedHandles.push(handle);
    render();
    return handle;
  }

  // ---------------------------------------------------------------------------
  // Pro Shop Blueprints (3 Buildable Voxel Structures for bp_* Catalog Items)
  // ---------------------------------------------------------------------------
  var _shopBlueprintCache = null;

  function makeShopBpBuilder(id, name, description, w, h, d) {
    var palette = [];
    var pMap = Object.create(null);
    var grid = Object.create(null);
    function idxOf(blockName) {
      var idx = pMap[blockName];
      if (idx === undefined) {
        idx = palette.length;
        palette.push(blockName);
        pMap[blockName] = idx;
      }
      return idx;
    }
    function set(x, y, z, blockName, meta) {
      if (x < 0 || x >= w || y < 0 || y >= h || z < 0 || z >= d) return;
      var k = x + ',' + y + ',' + z;
      if (!blockName || blockName === 'AIR') { delete grid[k]; return; }
      var m = (meta | 0) & 255;
      grid[k] = m !== 0 ? [x, y, z, idxOf(blockName), m] : [x, y, z, idxOf(blockName)];
    }
    function fill(x1, y1, z1, x2, y2, z2, blockName, meta) {
      for (var y = y1; y <= y2; y++) {
        for (var z = z1; z <= z2; z++) {
          for (var x = x1; x <= x2; x++) set(x, y, z, blockName, meta);
        }
      }
    }
    function clear(x1, y1, z1, x2, y2, z2) { fill(x1, y1, z1, x2, y2, z2, 'AIR', 0); }
    function build() {
      var keys = Object.keys(grid);
      var blocks = [];
      for (var i = 0; i < keys.length; i++) blocks.push(grid[keys[i]]);
      blocks.sort(function (a, b) { return (a[1] - b[1]) || (a[2] - b[2]) || (a[0] - b[0]); });
      return {
        version: 1,
        id: id,
        name: name,
        author: 'Voxel Market Pro',
        description: description,
        builtin: false,
        shopBlueprint: true,
        size: [w, h, d],
        palette: palette,
        blocks: blocks
      };
    }
    return { set: set, fill: fill, clear: clear, build: build };
  }

  function buildShopBlueprints() {
    if (_shopBlueprintCache) return _shopBlueprintCache;
    var map = Object.create(null);

    // 1. Grand Castle Keep (11x10x11)
    var c = makeShopBpBuilder('grand_castle', 'Grand Castle Keep', 'Stone brick medieval citadel with four corner watchtowers, battlements, arched gatehouse, and banner hall.', 11, 10, 11);
    c.fill(0, 0, 0, 10, 0, 10, 'STONE_BRICKS');
    c.fill(2, 0, 2, 8, 0, 8, 'COBBLESTONE');
    c.fill(1, 1, 1, 9, 5, 9, 'STONE_BRICKS');
    c.clear(2, 1, 2, 8, 5, 8);
    // Gatehouse arch at z=9
    c.clear(4, 1, 9, 6, 3, 9);
    c.set(3, 4, 9, 'GOLD_BLOCK');
    c.set(7, 4, 9, 'GOLD_BLOCK');
    c.set(5, 4, 9, 'GLOWSTONE');
    // 4 Corner Towers (3x3 footprint, height 9)
    var corners = [[0, 0], [8, 0], [0, 8], [8, 8]];
    for (var ci = 0; ci < corners.length; ci++) {
      var tx = corners[ci][0], tz = corners[ci][1];
      c.fill(tx, 1, tz, tx + 2, 8, tz + 2, 'STONE_BRICKS');
      c.clear(tx + 1, 1, tz + 1, tx + 1, 7, tz + 1);
      c.set(tx, 9, tz, 'STONE_BRICKS');
      c.set(tx + 2, 9, tz, 'STONE_BRICKS');
      c.set(tx, 9, tz + 2, 'STONE_BRICKS');
      c.set(tx + 2, 9, tz + 2, 'STONE_BRICKS');
      c.set(tx + 1, 9, tz + 1, 'TORCH');
    }
    // Wall battlements + banners
    for (var wx = 3; wx <= 7; wx += 2) {
      c.set(wx, 6, 1, 'STONE_BRICKS');
      c.set(wx, 6, 9, 'STONE_BRICKS');
      c.set(1, 6, wx, 'STONE_BRICKS');
      c.set(9, 6, wx, 'STONE_BRICKS');
    }
    c.fill(4, 1, 3, 6, 1, 7, 'WOOL_RED');
    c.set(5, 1, 2, 'GOLD_BLOCK');
    c.set(5, 2, 2, 'GLOWSTONE');
    map.grand_castle = c.build();

    // 2. Floating Sky Villa (11x8x11)
    var s = makeShopBpBuilder('sky_villa', 'Floating Sky Villa', 'Elevated cloud-white & oak sky estate with glass pavilion, garden deck, and glowing underside.', 11, 8, 11);
    s.fill(2, 0, 2, 8, 0, 8, 'WOOL');
    s.fill(1, 1, 1, 9, 1, 9, 'WOOL');
    s.fill(2, 1, 2, 8, 1, 8, 'BIRCH_PLANKS');
    s.set(5, 0, 5, 'GLOWSTONE');
    s.set(2, 1, 2, 'GLOWSTONE');
    s.set(8, 1, 2, 'GLOWSTONE');
    s.set(2, 1, 8, 'GLOWSTONE');
    s.set(8, 1, 8, 'GLOWSTONE');
    // Glass pavilion walls
    s.fill(2, 2, 2, 8, 5, 8, 'GLASS');
    s.clear(3, 2, 3, 7, 5, 7);
    s.fill(2, 2, 2, 2, 5, 2, 'WOOL');
    s.fill(8, 2, 2, 8, 5, 2, 'WOOL');
    s.fill(2, 2, 8, 2, 5, 8, 'WOOL');
    s.fill(8, 2, 8, 8, 5, 8, 'WOOL');
    s.clear(4, 2, 8, 6, 4, 8);
    // Roof terrace + garden
    s.fill(1, 6, 1, 9, 6, 9, 'WOOL');
    s.fill(3, 6, 3, 7, 6, 7, 'GLASS');
    s.set(2, 7, 2, 'CHERRY_LEAVES');
    s.set(8, 7, 2, 'CHERRY_LEAVES');
    s.set(2, 7, 8, 'CHERRY_LEAVES');
    s.set(8, 7, 8, 'CHERRY_LEAVES');
    s.set(5, 2, 4, 'GLOWSTONE');
    map.sky_villa = s.build();

    // 3. Redstone Observatory (9x12x9)
    var r = makeShopBpBuilder('redstone_tower', 'Redstone Observatory', 'Multi-story stone & iron spire crowned with a glowing redstone beacon dome and lab deck.', 9, 12, 9);
    r.fill(1, 0, 1, 7, 0, 7, 'STONE_BRICKS');
    r.fill(2, 1, 2, 6, 7, 6, 'STONE_BRICKS');
    r.clear(3, 1, 3, 5, 7, 5);
    // Entrance + corner iron ribs
    r.clear(4, 1, 6, 4, 2, 6);
    for (var ry = 1; ry <= 7; ry++) {
      r.set(2, ry, 2, 'IRON_BLOCK');
      r.set(6, ry, 2, 'IRON_BLOCK');
      r.set(2, ry, 6, 'IRON_BLOCK');
      r.set(6, ry, 6, 'IRON_BLOCK');
      r.set(3, ry, 3, 'LADDER');
    }
    // Redstone mid-ring & observatory deck
    r.fill(1, 8, 1, 7, 8, 7, 'IRON_BLOCK');
    r.fill(2, 8, 2, 6, 8, 6, 'REDSTONE_LAMP_LIT');
    r.fill(2, 9, 2, 6, 10, 6, 'GLASS');
    r.clear(3, 9, 3, 5, 10, 5);
    r.set(4, 9, 4, 'GLOWSTONE');
    r.fill(3, 11, 3, 5, 11, 5, 'OBSIDIAN');
    r.set(4, 11, 4, 'REDSTONE_LAMP_LIT');
    map.redstone_tower = r.build();

    _shopBlueprintCache = map;
    return map;
  }

  function getShopBlueprint(idOrBpId) {
    if (typeof idOrBpId !== 'string' || !idOrBpId) return null;
    var bpId = idOrBpId;
    var item = CATALOG_MAP[idOrBpId];
    if (item && item.category === 'blueprint' && item.blueprintId) {
      bpId = item.blueprintId;
    }
    var map = buildShopBlueprints();
    var bp = map[bpId];
    return bp ? cloneSimple(bp) : null;
  }

  function getAllShopBlueprints() {
    var map = buildShopBlueprints();
    return [cloneSimple(map.grand_castle), cloneSimple(map.sky_villa), cloneSimple(map.redstone_tower)];
  }

  // Initialize state cleanly on load
  loadFromStorage();

  MC.Shop = {
    SCHEMA_VERSION: SCHEMA_VERSION,
    STORAGE_KEY: STORAGE_KEY,
    CURRENCY_NAME: CURRENCY_NAME,
    CURRENCY_SYMBOL: CURRENCY_SYMBOL,
    DISCLAIMER_TEXT: DISCLAIMER_TEXT,
    STARTING_COINS: STARTING_COINS,
    FAUCET_AMOUNT: FAUCET_AMOUNT,
    BLOCKS_PER_COIN: BLOCKS_PER_COIN,
    MAX_EMOTE_WHEEL: MAX_EMOTE_WHEEL,
    STREAK_REWARDS: STREAK_REWARDS,
    EVENT_REWARDS: EVENT_REWARDS,
    RARITY_META: RARITY_META,
    CATEGORIES: CATEGORIES,
    CATALOG: CATALOG,

    // Economy & Wallet
    getBalance: getBalance,
    recordEvent: recordEvent,
    claimFreeStipend: claimFreeStipend,

    // Daily Bonus & Quests
    getDailyBonusStatus: getDailyBonusStatus,
    claimDailyBonus: claimDailyBonus,
    getDailyQuests: getDailyQuests,
    claimQuest: claimQuest,

    // Catalog & Daily Deal
    getCatalog: getCatalog,
    getItem: getItem,
    getDailyDeal: getDailyDeal,
    getEffectivePrice: getEffectivePrice,
    getVisualSpec: getVisualSpec,
    renderItemArtworkSvg: renderItemArtworkSvg,
    renderQuestIconSvg: renderQuestIconSvg,

    // Inventory & Equipping
    isOwned: isOwned,
    getOwned: getOwned,
    purchase: purchase,
    buy: purchase,
    equip: equip,
    unequip: unequip,
    setEmoteWheel: setEmoteWheel,
    getEquipped: getEquipped,
    isBlueprintUnlocked: isBlueprintUnlocked,
    getUnlockedBlueprints: getUnlockedBlueprints,
    getShopBlueprint: getShopBlueprint,
    getAllShopBlueprints: getAllShopBlueprints,

    // Persistence, Sync & Events
    serializeState: serializeState,
    hydrateState: hydrateState,
    loadFromStorage: loadFromStorage,
    resetState: resetState,
    subscribe: subscribe,
    onChange: subscribe,

    // UI
    mount: mount
  };
})(typeof window !== 'undefined' ? (window.MC = window.MC || {}) : (globalThis.MC = globalThis.MC || {}));
