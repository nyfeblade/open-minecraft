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
    common: Object.freeze({ id: 'common', label: 'Common', color: '#94a3b8', bg: 'rgba(148,163,184,0.16)' }),
    rare: Object.freeze({ id: 'rare', label: 'Rare', color: '#38bdf8', bg: 'rgba(56,189,248,0.16)' }),
    epic: Object.freeze({ id: 'epic', label: 'Epic', color: '#c084fc', bg: 'rgba(192,132,252,0.18)' }),
    legendary: Object.freeze({ id: 'legendary', label: 'Legendary', color: '#fbbf24', bg: 'rgba(251,191,36,0.20)' })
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

    if (slotOrItemId === 'cape' || slotOrItemId === 'hat' || slotOrItemId === 'trail' || slotOrItemId === 'skin') {
      var prev = st.equipped[slotOrItemId];
      st.equipped[slotOrItemId] = null;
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
  // Procedural Inline SVG Artwork for Shop Cards
  // ---------------------------------------------------------------------------
  function renderCoinSvg(size) {
    var s = size || 18;
    return '<svg width="' + s + '" height="' + s + '" viewBox="0 0 24 24" aria-hidden="true" style="display:inline-block;vertical-align:middle;flex-shrink:0">' +
      '<polygon points="12,1 22,6.5 22,17.5 12,23 2,17.5 2,6.5" fill="#f59e0b" stroke="#fef08a" stroke-width="1.6"/>' +
      '<polygon points="12,4 19,8 19,16 12,20 5,16 5,8" fill="#fbbf24"/>' +
      '<polygon points="12,6.5 16,12 12,17.5 8,12" fill="#fef08a"/>' +
      '</svg>';
  }

  function renderCapeSvg(item) {
    var p = escapeHtml(item.primaryColor);
    var a = escapeHtml(item.accentColor);
    var patternMarkup = '';
    if (item.pattern === 'starfield') {
      patternMarkup =
        '<circle cx="38" cy="24" r="1.5" fill="#fff"/>' +
        '<circle cx="58" cy="30" r="2" fill="' + a + '"/>' +
        '<circle cx="44" cy="48" r="1.5" fill="#e9d5ff"/>' +
        '<circle cx="62" cy="54" r="1.6" fill="#fff"/>' +
        '<circle cx="36" cy="64" r="1.8" fill="' + a + '"/>' +
        '<polygon points="50,31 53,39 61,39 55,44 57,52 50,47 43,52 45,44 39,39 47,39" fill="' + a + '" opacity="0.92"/>';
    } else if (item.pattern === 'creeper_grid') {
      patternMarkup =
        '<rect x="38" y="28" width="9" height="9" fill="#052e16"/>' +
        '<rect x="53" y="28" width="9" height="9" fill="#052e16"/>' +
        '<rect x="46" y="37" width="8" height="10" fill="#052e16"/>' +
        '<rect x="41" y="43" width="6" height="14" fill="#052e16"/>' +
        '<rect x="53" y="43" width="6" height="14" fill="#052e16"/>';
    } else if (item.pattern === 'dragon_scales') {
      patternMarkup =
        '<polygon points="50,24 62,38 50,52 38,38" fill="' + a + '" opacity="0.28"/>' +
        '<path d="M36,34 L44,28 L50,36 L56,28 L64,34 L58,46 L50,42 L42,46 Z" fill="' + a + '"/>' +
        '<rect x="43" y="34" width="4" height="3" fill="#fff"/>' +
        '<rect x="53" y="34" width="4" height="3" fill="#fff"/>';
    } else if (item.pattern === 'flame_gradient') {
      patternMarkup =
        '<path d="M32,74 L32,48 Q41,38 50,46 Q59,36 68,48 L68,74 Z" fill="' + a + '" opacity="0.88"/>' +
        '<circle cx="50" cy="30" r="8" fill="' + a + '"/>';
    } else if (item.pattern === 'sculk_veins') {
      patternMarkup =
        '<path d="M34,26 L44,36 L38,50 L48,66 M66,26 L56,38 L62,54 L52,68" stroke="' + a + '" stroke-width="2.6" fill="none"/>' +
        '<circle cx="50" cy="44" r="7" fill="' + a + '" opacity="0.9"/>' +
        '<circle cx="50" cy="44" r="3" fill="#082f49"/>';
    } else {
      patternMarkup =
        '<rect x="31" y="14" width="38" height="5" fill="' + a + '"/>' +
        '<rect x="31" y="68" width="38" height="5" fill="' + a + '"/>' +
        '<polygon points="40,48 40,34 45,40 50,31 55,40 60,34 60,48" fill="' + a + '"/>';
    }
    return '<svg viewBox="0 0 100 84" width="96" height="80" aria-hidden="true">' +
      '<polygon points="30,10 70,10 74,76 50,70 26,76" fill="' + p + '" stroke="' + a + '" stroke-width="2.4"/>' +
      '<rect x="28" y="8" width="44" height="6" rx="2" fill="' + a + '"/>' +
      patternMarkup +
      '</svg>';
  }

  function renderHatSvg(item) {
    var p = escapeHtml(item.primaryColor);
    var a = escapeHtml(item.accentColor);
    var shape = '';
    if (item.geometryType === 'crown') {
      shape =
        '<polygon points="22,60 22,28 36,42 50,20 64,42 78,28 78,60" fill="' + p + '" stroke="#fef08a" stroke-width="2"/>' +
        '<rect x="22" y="54" width="56" height="9" fill="#eab308"/>' +
        '<rect x="32" y="45" width="7" height="7" fill="' + a + '"/>' +
        '<rect x="46.5" y="38" width="7" height="9" fill="' + a + '"/>' +
        '<rect x="61" y="45" width="7" height="7" fill="' + a + '"/>';
    } else if (item.geometryType === 'wizard_cone') {
      shape =
        '<ellipse cx="50" cy="64" rx="34" ry="8" fill="' + p + '" stroke="' + a + '" stroke-width="2"/>' +
        '<polygon points="28,62 52,12 72,62" fill="' + p + '"/>' +
        '<rect x="31" y="53" width="38" height="7" fill="' + a + '"/>' +
        '<polygon points="50,30 52,35 57,35 53,38 54,43 50,40 46,43 47,38 43,35 48,35" fill="' + a + '"/>';
    } else if (item.geometryType === 'viking_helm') {
      shape =
        '<path d="M24,44 Q10,32 16,16 Q22,28 30,36" fill="' + a + '" stroke="#cbd5e1" stroke-width="1.5"/>' +
        '<path d="M76,44 Q90,32 84,16 Q78,28 70,36" fill="' + a + '" stroke="#cbd5e1" stroke-width="1.5"/>' +
        '<path d="M26,60 L26,38 Q50,18 74,38 L74,60 Z" fill="' + p + '" stroke="#475569" stroke-width="2"/>' +
        '<rect x="46" y="26" width="8" height="34" fill="#cbd5e1"/>' +
        '<rect x="24" y="54" width="52" height="7" fill="#64748b"/>';
    } else if (item.geometryType === 'halo_ring') {
      shape =
        '<ellipse cx="50" cy="42" rx="30" ry="12" fill="none" stroke="' + p + '" stroke-width="9" opacity="0.45"/>' +
        '<ellipse cx="50" cy="42" rx="30" ry="12" fill="none" stroke="' + p + '" stroke-width="5"/>' +
        '<ellipse cx="50" cy="42" rx="30" ry="12" fill="none" stroke="' + a + '" stroke-width="1.8"/>';
    } else if (item.geometryType === 'top_hat') {
      shape =
        '<rect x="18" y="58" width="64" height="9" rx="2" fill="' + p + '" stroke="#475569" stroke-width="1.8"/>' +
        '<rect x="30" y="18" width="40" height="42" fill="' + p + '" stroke="#475569" stroke-width="1.8"/>' +
        '<rect x="30" y="48" width="40" height="8" fill="' + a + '"/>';
    } else if (item.geometryType === 'cat_ears') {
      shape =
        '<path d="M22,60 Q50,24 78,60" fill="none" stroke="' + p + '" stroke-width="6" stroke-linecap="round"/>' +
        '<polygon points="22,52 18,18 42,36" fill="' + p + '"/>' +
        '<polygon points="25,47 23,26 37,37" fill="' + a + '"/>' +
        '<polygon points="78,52 82,18 58,36" fill="' + p + '"/>' +
        '<polygon points="75,47 77,26 63,37" fill="' + a + '"/>';
    } else {
      shape =
        '<rect x="22" y="16" width="56" height="52" rx="10" fill="' + p + '" stroke="#94a3b8" stroke-width="2"/>' +
        '<rect x="30" y="26" width="40" height="28" rx="6" fill="' + a + '"/>' +
        '<rect x="35" y="30" width="14" height="6" rx="2" fill="#fef3c7" opacity="0.8"/>';
    }
    return '<svg viewBox="0 0 100 84" width="96" height="80" aria-hidden="true">' + shape + '</svg>';
  }

  function renderTrailSvg(item) {
    var cols = item.colors || ['#fde047', '#f59e0b', '#ffffff'];
    var c0 = escapeHtml(cols[0]);
    var c1 = escapeHtml(cols[1] || cols[0]);
    var c2 = escapeHtml(cols[2] || cols[0]);
    var dots = '';
    var pts = [
      [18, 62, 5, c0], [30, 50, 6, c1], [42, 54, 4, c2],
      [54, 38, 7, c0], [66, 42, 5, c1], [78, 24, 8, c2],
      [62, 22, 4, c0], [36, 34, 4, c2]
    ];
    for (var i = 0; i < pts.length; i++) {
      var pt = pts[i];
      if (item.style === 'music_note') {
        dots += '<circle cx="' + pt[0] + '" cy="' + pt[1] + '" r="' + (pt[2] * 0.65) + '" fill="' + pt[3] + '"/>' +
          '<rect x="' + (pt[0] + 2) + '" y="' + (pt[1] - 11) + '" width="2.2" height="11" fill="' + pt[3] + '"/>';
      } else if (item.style === 'sparkle' || item.style === 'snowflake') {
        dots += '<polygon points="' + pt[0] + ',' + (pt[1] - pt[2]) + ' ' + (pt[0] + pt[2] * 0.4) + ',' + (pt[1] - pt[2] * 0.4) + ' ' +
          (pt[0] + pt[2]) + ',' + pt[1] + ' ' + (pt[0] + pt[2] * 0.4) + ',' + (pt[1] + pt[2] * 0.4) + ' ' +
          pt[0] + ',' + (pt[1] + pt[2]) + ' ' + (pt[0] - pt[2] * 0.4) + ',' + (pt[1] + pt[2] * 0.4) + ' ' +
          (pt[0] - pt[2]) + ',' + pt[1] + ' ' + (pt[0] - pt[2] * 0.4) + ',' + (pt[1] - pt[2] * 0.4) + '" fill="' + pt[3] + '"/>';
      } else {
        dots += '<rect x="' + (pt[0] - pt[2] * 0.6) + '" y="' + (pt[1] - pt[2] * 0.6) + '" width="' + (pt[2] * 1.2) + '" height="' + (pt[2] * 1.2) + '" rx="1.5" fill="' + pt[3] + '"/>';
      }
    }
    return '<svg viewBox="0 0 100 84" width="96" height="80" aria-hidden="true">' +
      '<path d="M14,68 Q45,58 82,20" fill="none" stroke="' + c0 + '" stroke-width="3" stroke-dasharray="4 4" opacity="0.45"/>' +
      dots +
      '</svg>';
  }

  function renderSkinSvg(item) {
    var col = item.colors || { primary: '#334155', accent: '#38bdf8', trim: '#fbbf24' };
    var p = escapeHtml(col.primary);
    var a = escapeHtml(col.accent);
    var t = escapeHtml(col.trim);
    return '<svg viewBox="0 0 100 84" width="96" height="80" aria-hidden="true">' +
      // Head
      '<rect x="34" y="10" width="32" height="30" rx="2" fill="' + p + '" stroke="' + a + '" stroke-width="2"/>' +
      // Glowing eyes / visor
      '<rect x="40" y="21" width="7" height="5" fill="' + a + '"/>' +
      '<rect x="53" y="21" width="7" height="5" fill="' + a + '"/>' +
      // Trim crest
      '<rect x="44" y="10" width="12" height="5" fill="' + t + '"/>' +
      // Torso & arms
      '<rect x="30" y="42" width="40" height="32" rx="2" fill="' + p + '" stroke="' + t + '" stroke-width="2"/>' +
      '<rect x="18" y="44" width="11" height="26" rx="2" fill="' + p + '" stroke="' + a + '" stroke-width="1.5"/>' +
      '<rect x="71" y="44" width="11" height="26" rx="2" fill="' + p + '" stroke="' + a + '" stroke-width="1.5"/>' +
      '<polygon points="50,48 58,58 50,68 42,58" fill="' + a + '"/>' +
      '</svg>';
  }

  function renderEmoteSvg(item) {
    var p = escapeHtml(item.primaryColor || '#38bdf8');
    var a = escapeHtml(item.accentColor || '#e0f2fe');
    var pose = '';
    if (item.emoteId === 'backflip') {
      pose =
        '<path d="M24,52 A28,28 0 1,1 74,46" fill="none" stroke="' + a + '" stroke-width="3" stroke-dasharray="5 3"/>' +
        '<polygon points="74,38 80,50 67,48" fill="' + a + '"/>' +
        '<g transform="rotate(-32 50 42)">' +
          '<rect x="41" y="20" width="18" height="18" rx="2" fill="' + p + '"/>' +
          '<rect x="39" y="40" width="22" height="20" rx="2" fill="' + a + '"/>' +
        '</g>';
    } else if (item.emoteId === 'sit') {
      pose =
        '<rect x="38" y="18" width="20" height="18" rx="2" fill="' + p + '"/>' +
        '<rect x="38" y="38" width="20" height="20" rx="2" fill="' + a + '"/>' +
        '<rect x="46" y="54" width="28" height="10" rx="2" fill="' + p + '"/>' +
        '<rect x="26" y="64" width="48" height="6" fill="#475569"/>';
    } else if (item.emoteId === 'dance') {
      pose =
        '<rect x="41" y="14" width="18" height="18" rx="2" fill="' + p + '"/>' +
        '<rect x="39" y="34" width="22" height="24" rx="2" fill="' + p + '" stroke="' + a + '" stroke-width="2"/>' +
        '<rect x="20" y="22" width="18" height="8" rx="2" transform="rotate(-25 29 26)" fill="' + a + '"/>' +
        '<rect x="62" y="38" width="18" height="8" rx="2" transform="rotate(25 71 42)" fill="' + a + '"/>' +
        '<rect x="38" y="60" width="9" height="16" rx="2" fill="' + p + '"/>' +
        '<rect x="53" y="60" width="9" height="16" rx="2" fill="' + p + '"/>';
    } else {
      pose =
        '<rect x="41" y="14" width="18" height="18" rx="2" fill="' + p + '"/>' +
        '<rect x="39" y="34" width="22" height="26" rx="2" fill="' + p + '" stroke="' + a + '" stroke-width="2"/>' +
        '<rect x="62" y="16" width="10" height="24" rx="2" transform="rotate(22 67 28)" fill="' + a + '"/>' +
        '<rect x="28" y="36" width="9" height="22" rx="2" fill="' + a + '"/>' +
        '<rect x="40" y="62" width="8" height="14" rx="2" fill="' + p + '"/>' +
        '<rect x="52" y="62" width="8" height="14" rx="2" fill="' + p + '"/>';
    }
    return '<svg viewBox="0 0 100 84" width="96" height="80" aria-hidden="true">' + pose + '</svg>';
  }

  function renderBlueprintSvg(item) {
    var p = escapeHtml(item.primaryColor || '#64748b');
    var a = escapeHtml(item.accentColor || '#38bdf8');
    return '<svg viewBox="0 0 100 84" width="96" height="80" aria-hidden="true">' +
      '<rect x="8" y="8" width="84" height="68" rx="6" fill="#0f2942" stroke="#38bdf8" stroke-width="1.8"/>' +
      '<path d="M8,26 L92,26 M8,44 L92,44 M8,62 L92,62 M28,8 L28,76 M50,8 L50,76 M72,8 L72,76" stroke="#38bdf8" stroke-opacity="0.18" stroke-width="1"/>' +
      '<rect x="22" y="36" width="14" height="32" fill="' + p + '" stroke="#e2e8f0" stroke-width="1.4"/>' +
      '<rect x="64" y="36" width="14" height="32" fill="' + p + '" stroke="#e2e8f0" stroke-width="1.4"/>' +
      '<rect x="34" y="42" width="32" height="26" fill="' + p + '" stroke="#e2e8f0" stroke-width="1.4"/>' +
      '<polygon points="22,36 29,22 36,36" fill="' + a + '"/>' +
      '<polygon points="64,36 71,22 78,36" fill="' + a + '"/>' +
      '<rect x="44" y="54" width="12" height="14" fill="#0f172a"/>' +
      '</svg>';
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
      '.ov-shop{font-family:ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;color:#f1f5f9;background:linear-gradient(180deg,#111827 0%,#0b1120 100%);border:2px solid #334155;border-radius:12px;box-shadow:0 24px 60px rgba(0,0,0,0.65);display:flex;flex-direction:column;max-height:86vh;width:100%;max-width:980px;overflow:hidden;box-sizing:border-box;}' +
      '.ov-shop *{box-sizing:border-box;}' +
      '.ov-shop-hdr{display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:12px;padding:14px 18px;background:rgba(15,23,42,0.95);border-bottom:2px solid #1e293b;}' +
      '.ov-shop-brand{display:flex;flex-direction:column;gap:4px;}' +
      '.ov-shop-title-row{display:flex;align-items:center;gap:10px;flex-wrap:wrap;}' +
      '.ov-shop-title{margin:0;font-size:20px;font-weight:900;letter-spacing:0.06em;color:#f8fafc;text-shadow:0 2px 0 #000;}' +
      '.ov-shop-free-pill{display:inline-flex;align-items:center;padding:3px 9px;border-radius:999px;font-size:11px;font-weight:800;letter-spacing:0.03em;color:#4ade80;background:rgba(34,197,94,0.16);border:1px solid rgba(74,222,128,0.45);}' +
      '.ov-shop-actions{display:flex;align-items:center;gap:8px;flex-wrap:wrap;}' +
      '.ov-shop-wallet{display:inline-flex;align-items:center;gap:6px;padding:7px 12px;border-radius:8px;background:rgba(245,158,11,0.16);border:1.5px solid rgba(251,191,36,0.6);color:#fef08a;font-size:15px;font-weight:900;}' +
      '.ov-shop-btn{cursor:pointer;font-family:inherit;font-weight:800;font-size:12px;padding:7px 12px;border-radius:7px;border:1.5px solid #475569;background:#1e293b;color:#f8fafc;transition:transform 0.08s ease,background 0.12s ease,border-color 0.12s ease;}' +
      '.ov-shop-btn:hover{background:#334155;border-color:#94a3b8;}' +
      '.ov-shop-btn:active{transform:translateY(1px);}' +
      '.ov-shop-btn-gold{background:linear-gradient(180deg,#f59e0b,#d97706);border-color:#fde047;color:#111827;}' +
      '.ov-shop-btn-gold:hover{background:linear-gradient(180deg,#fbbf24,#f59e0b);border-color:#fef08a;}' +
      '.ov-shop-btn-green{background:linear-gradient(180deg,#22c55e,#16a34a);border-color:#86efac;color:#052e16;}' +
      '.ov-shop-btn-green:hover{background:linear-gradient(180deg,#4ade80,#22c55e);}' +
      '.ov-shop-btn-blue{background:linear-gradient(180deg,#3b82f6,#2563eb);border-color:#93c5fd;color:#fff;}' +
      '.ov-shop-btn-blue:hover{background:linear-gradient(180deg,#60a5fa,#3b82f6);}' +
      '.ov-shop-btn-muted{background:#1e293b;border-color:#334155;color:#94a3b8;}' +
      '.ov-shop-btn-danger{background:rgba(239,68,68,0.18);border-color:#f87171;color:#fecaca;}' +
      '.ov-shop-btn-close{padding:7px 10px;background:#1e293b;border-color:#475569;color:#cbd5e1;}' +
      '.ov-shop-tabs{display:flex;gap:6px;padding:10px 18px;background:#0f172a;border-bottom:1px solid #1e293b;overflow-x:auto;flex-shrink:0;}' +
      '.ov-shop-tab{cursor:pointer;font-family:inherit;font-size:12px;font-weight:800;padding:7px 13px;border-radius:7px;border:1.5px solid transparent;background:transparent;color:#94a3b8;white-space:nowrap;transition:background 0.12s,color 0.12s,border-color 0.12s;}' +
      '.ov-shop-tab:hover{background:#1e293b;color:#f1f5f9;}' +
      '.ov-shop-tab.active{background:#1e293b;color:#fef08a;border-color:#f59e0b;}' +
      '.ov-shop-toast{padding:8px 18px;font-size:12px;font-weight:800;background:rgba(34,197,94,0.18);border-bottom:1px solid rgba(74,222,128,0.35);color:#bbf7d0;display:none;}' +
      '.ov-shop-toast.visible{display:block;}' +
      '.ov-shop-toast.error{background:rgba(239,68,68,0.18);border-bottom-color:rgba(248,113,113,0.4);color:#fecaca;}' +
      '.ov-shop-body{padding:16px 18px 20px;overflow-y:auto;flex:1;display:flex;flex-direction:column;gap:16px;}' +
      '.ov-deal-banner{display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:14px;padding:14px 16px;border-radius:10px;background:linear-gradient(135deg,rgba(245,158,11,0.22) 0%,rgba(168,85,247,0.18) 100%);border:2px solid rgba(251,191,36,0.65);}' +
      '.ov-deal-left{display:flex;align-items:center;gap:14px;}' +
      '.ov-deal-art{width:84px;height:74px;display:flex;align-items:center;justify-content:center;background:rgba(15,23,42,0.75);border:1.5px solid rgba(251,191,36,0.5);border-radius:8px;flex-shrink:0;}' +
      '.ov-deal-tag{display:inline-block;padding:2px 8px;border-radius:4px;font-size:10px;font-weight:900;background:#fbbf24;color:#111827;letter-spacing:0.06em;margin-bottom:5px;}' +
      '.ov-deal-name{font-size:16px;font-weight:900;color:#fff;margin:0 0 3px;}' +
      '.ov-deal-desc{font-size:12px;color:#cbd5e1;margin:0;}' +
      '.ov-deal-right{display:flex;flex-direction:column;align-items:flex-end;gap:6px;}' +
      '.ov-deal-prices{display:flex;align-items:center;gap:8px;}' +
      '.ov-price-old{font-size:12px;color:#94a3b8;text-decoration:line-through;}' +
      '.ov-price-new{font-size:16px;font-weight:900;color:#fef08a;}' +
      '.ov-shop-grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(206px,1fr));gap:12px;}' +
      '.ov-item-card{display:flex;flex-direction:column;gap:8px;padding:12px;border-radius:10px;background:#111c33;border:1.5px solid #263554;position:relative;transition:transform 0.1s ease,border-color 0.14s ease;}' +
      '.ov-item-card:hover{transform:translateY(-2px);border-color:#64748b;}' +
      '.ov-item-card.equipped{border-color:#22c55e;box-shadow:0 0 0 1px rgba(34,197,94,0.45);}' +
      '.ov-item-card.rarity-legendary{border-color:rgba(251,191,36,0.55);}' +
      '.ov-item-card.rarity-epic{border-color:rgba(192,132,252,0.45);}' +
      '.ov-card-top{display:flex;align-items:center;justify-content:space-between;gap:6px;}' +
      '.ov-rarity-badge{font-size:10px;font-weight:900;letter-spacing:0.05em;text-transform:uppercase;padding:2px 7px;border-radius:4px;}' +
      '.ov-eq-pill{font-size:10px;font-weight:900;padding:2px 6px;border-radius:4px;background:rgba(34,197,94,0.22);color:#4ade80;border:1px solid rgba(74,222,128,0.4);}' +
      '.ov-card-art{height:86px;display:flex;align-items:center;justify-content:center;border-radius:8px;background:radial-gradient(circle at 50% 45%,rgba(51,65,85,0.45),rgba(15,23,42,0.9));}' +
      '.ov-card-name{font-size:13px;font-weight:900;color:#f8fafc;margin:0;}' +
      '.ov-card-desc{font-size:11px;line-height:1.4;color:#94a3b8;margin:0;flex:1;}' +
      '.ov-card-foot{display:flex;align-items:center;justify-content:space-between;gap:8px;margin-top:4px;}' +
      '.ov-card-price{display:inline-flex;align-items:center;gap:4px;font-size:13px;font-weight:900;color:#fde047;}' +
      '.ov-streak-box{padding:14px 16px;border-radius:10px;background:#111c33;border:1.5px solid #263554;display:flex;flex-direction:column;gap:12px;}' +
      '.ov-streak-top{display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:10px;}' +
      '.ov-streak-days{display:grid;grid-template-columns:repeat(7,minmax(64px,1fr));gap:6px;overflow-x:auto;}' +
      '.ov-streak-day{padding:8px 6px;border-radius:8px;text-align:center;background:#0f172a;border:1px solid #334155;font-size:11px;}' +
      '.ov-streak-day.done{background:rgba(34,197,94,0.16);border-color:#22c55e;color:#bbf7d0;}' +
      '.ov-streak-day.next{background:rgba(251,191,36,0.18);border-color:#fbbf24;color:#fef08a;}' +
      '.ov-quest-list{display:grid;grid-template-columns:repeat(auto-fill,minmax(280px,1fr));gap:10px;}' +
      '.ov-quest-card{padding:12px 14px;border-radius:10px;background:#111c33;border:1.5px solid #263554;display:flex;flex-direction:column;gap:8px;}' +
      '.ov-quest-card.ready{border-color:#22c55e;}' +
      '.ov-quest-top{display:flex;align-items:flex-start;justify-content:space-between;gap:8px;}' +
      '.ov-quest-title{font-size:13px;font-weight:900;color:#f8fafc;margin:0;}' +
      '.ov-quest-desc{font-size:11px;color:#94a3b8;margin:2px 0 0;}' +
      '.ov-quest-reward{font-size:12px;font-weight:900;color:#fde047;white-space:nowrap;}' +
      '.ov-bar-wrap{height:9px;border-radius:999px;background:#0f172a;border:1px solid #334155;overflow:hidden;}' +
      '.ov-bar-fill{height:100%;background:linear-gradient(90deg,#38bdf8,#22c55e);transition:width 0.2s ease;}' +
      '.ov-quest-foot{display:flex;align-items:center;justify-content:space-between;font-size:11px;color:#cbd5e1;}' +
      '.ov-earn-guide{padding:12px 14px;border-radius:10px;background:rgba(15,23,42,0.75);border:1px solid #1e293b;font-size:11px;color:#94a3b8;line-height:1.6;}' +
      '.ov-earn-guide strong{color:#fef08a;}';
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
        '<div class="ov-card-art">' + renderItemArtworkSvg(item) + '</div>' +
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
          '<div class="ov-deal-art">' + renderItemArtworkSvg(item) + '</div>' +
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
            '<div><h4 class="ov-quest-title">' + escapeHtml(quest.title) + '</h4>' +
            '<p class="ov-quest-desc">' + escapeHtml(quest.description) + '</p></div>' +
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
              (typeof opts.onClose === 'function' ? '<button type="button" class="ov-shop-btn ov-shop-btn-close" data-shop-action="close" aria-label="Close Shop">X</button>' : '') +
            '</div>' +
          '</div>' +
          '<div class="ov-shop-tabs">' + tabsHtml + '</div>' +
          '<div class="ov-shop-toast' + (toastMsg ? (' visible' + (toastIsError ? ' error' : '')) : '') + '">' + escapeHtml(toastMsg) + '</div>' +
          '<div class="ov-shop-body">' + bodyHtml + '</div>' +
        '</div>';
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
