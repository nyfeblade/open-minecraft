(function (MC) {
  'use strict';

  function clamp(v, lo, hi) { return v < lo ? lo : v > hi ? hi : v; }
  function rand(lo, hi) { return lo + Math.random() * (hi - lo); }
  function pick(arr) { return arr[(Math.random() * arr.length) | 0]; }
  function midiHz(m) { return 440 * Math.pow(2, (m - 69) / 12); }

  // Normalize block/surface material names into granular foley families
  var MAT_ALIAS = {
    grass: 'grass', moss: 'grass',
    dirt: 'dirt', clay: 'dirt', farmland: 'dirt', podzol: 'dirt',
    mud: 'dirt', rooted_dirt: 'dirt', mycelium: 'dirt', soul_soil: 'dirt',
    stone: 'stone', rock: 'stone', ore: 'stone', brick: 'stone', bedrock: 'stone', obsidian: 'stone',
    end_stone: 'stone', cobble: 'stone', cobblestone: 'stone', deepslate: 'stone', tuff: 'stone',
    stone_bricks: 'stone', andesite: 'stone', diorite: 'stone', granite: 'stone', calcite: 'stone',
    metal: 'metal', iron: 'metal', gold: 'metal', anvil: 'metal', chain: 'metal', copper: 'metal',
    netherite: 'metal', rail: 'metal', lantern: 'metal', iron_bars: 'metal', hopper: 'metal', cauldron: 'metal',
    sand: 'sand', sandstone: 'sand', soul_sand: 'sand', red_sand: 'sand',
    wood: 'wood', planks: 'wood', log: 'wood', chest: 'wood', ladder: 'wood', door: 'wood',
    bookshelf: 'wood', stairs: 'wood', oak: 'wood', spruce: 'wood', birch: 'wood', jungle: 'wood',
    acacia: 'wood', dark_oak: 'wood', mangrove: 'wood', cherry: 'wood', bamboo: 'wood',
    crimson: 'wood', warped: 'wood', fence: 'wood', trapdoor: 'wood', gate: 'wood', sign: 'wood',
    crafting_table: 'wood', barrel: 'wood',
    snow: 'snow', powder_snow: 'snow',
    wool: 'wool', cloth: 'wool', bed: 'wool', carpet: 'wool',
    gravel: 'gravel',
    water: 'water', fluid: 'water',
    lava: 'lava', magma: 'lava',
    fire: 'fire', soul_fire: 'fire', campfire: 'fire', flame: 'fire',
    leaves: 'leaves', plant: 'leaves', foliage: 'leaves', cactus: 'leaves', wheat: 'leaves', crop: 'leaves',
    vine: 'leaves', flower: 'leaves', sapling: 'leaves', grass_plant: 'leaves', moss_carpet: 'leaves',
    glass: 'glass', ice: 'glass', crystal: 'glass',
    amethyst: 'amethyst', amethyst_block: 'amethyst', amethyst_cluster: 'amethyst', budding_amethyst: 'amethyst',
    sculk: 'sculk', sculk_vein: 'sculk', sculk_catalyst: 'sculk', sculk_sensor: 'sculk', sculk_shrieker: 'sculk',
    netherrack: 'netherrack', basalt: 'netherrack', blackstone: 'netherrack', nether_brick: 'netherrack',
    crimson_nylium: 'netherrack', warped_nylium: 'netherrack', ancient_debris: 'netherrack',
    slime: 'slime'
  };

  function normMat(m) {
    if (!m || typeof m !== 'string') return 'stone';
    return MAT_ALIAS[m.toLowerCase()] || 'stone';
  }

  // Real encoded SFX library catalog (assets/sfx/*.mp3)
  var SFX_GROUPS = {
    grass: ['grass_1', 'grass_2', 'grass_3'],
    stone: ['stone_1', 'stone_2', 'stone_3'],
    wood: ['wood_1', 'wood_2', 'wood_3'],
    sand: ['sand_1', 'sand_2'],
    gravel: ['gravel_1', 'gravel_2'],
    snow: ['snow_1', 'snow_2'],
    glass_break: ['glass_break'],
    amethyst_chime: ['amethyst_chime'],
    sculk_step: ['sculk_step'],
    sculk_sensor: ['sculk_sensor'],
    sculk_shriek: ['sculk_shriek'],
    water_splash: ['water_splash'],
    swim: ['swim'],
    swing: ['swing'],
    hit_flesh: ['hit_flesh'],
    hit_crit: ['hit_crit'],
    shield_block: ['shield_block'],
    bow_shoot: ['bow_shoot'],
    arrow_hit: ['arrow_hit'],
    hurt: ['hurt'],
    explode: ['explode'],
    creeper_fuse: ['creeper_fuse'],
    firework_launch: ['firework_launch'],
    firework_blast: ['firework_blast'],
    eat: ['eat'],
    drink: ['drink'],
    burp: ['burp'],
    pickup: ['pickup'],
    xp_orb: ['xp_orb'],
    level_up: ['level_up'],
    ui_click: ['ui_click'],
    chest_open: ['chest_open'],
    chest_close: ['chest_close'],
    door_open: ['door_open'],
    anvil_use: ['anvil_use'],
    brew_bubble: ['brew_bubble'],
    bell_ring: ['bell_ring'],
    elytra_whoosh: ['elytra_whoosh'],
    portal_travel: ['portal_travel'],
    totem_or_advancement: ['totem_or_advancement'],
    pig_idle: ['pig_idle'],
    cow_idle: ['cow_idle'],
    sheep_idle: ['sheep_idle'],
    chicken_idle: ['chicken_idle'],
    wolf_bark: ['wolf_bark'],
    villager_hmm: ['villager_hmm'],
    villager_trade: ['villager_trade'],
    zombie_groan: ['zombie_groan'],
    skeleton_rattle: ['skeleton_rattle'],
    enderman_warp: ['enderman_warp'],
    wither_spawn: ['wither_spawn'],
    warden_heartbeat: ['warden_heartbeat'],
    warden_roar: ['warden_roar'],
    warden_sonic_boom: ['warden_sonic_boom'],
    iron_golem_hit: ['iron_golem_hit'],
    thunder: ['thunder'],
    rain_loop: ['rain_loop']
  };

  var SFX_FILES = {};
  (function initSfxFiles() {
    var groups = Object.keys(SFX_GROUPS);
    for (var i = 0; i < groups.length; i++) {
      var list = SFX_GROUPS[groups[i]];
      for (var j = 0; j < list.length; j++) {
        SFX_FILES[list[j]] = list[j] + '.mp3';
      }
    }
  })();

  // Priority order for lazy background preloading (most common gameplay clips first)
  var SFX_PRELOAD_ORDER = [
    'ui_click', 'grass_1', 'grass_2', 'grass_3', 'stone_1', 'stone_2', 'stone_3',
    'wood_1', 'wood_2', 'wood_3', 'sand_1', 'sand_2', 'gravel_1', 'gravel_2',
    'snow_1', 'snow_2', 'swing', 'hit_flesh', 'hit_crit', 'hurt', 'pickup', 'xp_orb',
    'eat', 'drink', 'burp', 'water_splash', 'swim', 'chest_open', 'chest_close',
    'door_open', 'glass_break', 'bow_shoot', 'arrow_hit', 'shield_block',
    'explode', 'creeper_fuse', 'level_up', 'anvil_use', 'brew_bubble',
    'amethyst_chime', 'sculk_step', 'sculk_sensor', 'sculk_shriek', 'bell_ring',
    'elytra_whoosh', 'portal_travel', 'totem_or_advancement',
    'firework_launch', 'firework_blast', 'rain_loop', 'thunder',
    'pig_idle', 'cow_idle', 'sheep_idle', 'chicken_idle', 'wolf_bark',
    'villager_hmm', 'villager_trade', 'zombie_groan', 'skeleton_rattle',
    'enderman_warp', 'wither_spawn', 'warden_heartbeat', 'warden_roar',
    'warden_sonic_boom', 'iron_golem_hit'
  ];

  // Alias map so playEffect / playSpatial / play accept both v4 snake_case and v3 camelCase names
  var EFFECT_ALIASES = {
    click: 'ui_click',
    pop: 'pickup',
    hit: 'hit_flesh',
    mobHurt: 'hit_flesh',
    crit: 'hit_crit',
    shieldBlock: 'shield_block',
    bow: 'bow_shoot',
    bowRelease: 'bow_shoot',
    bowShoot: 'bow_shoot',
    bowDraw: 'bow_draw',
    arrowHit: 'arrow_hit',
    explosion: 'explode',
    fuse: 'creeper_fuse',
    tntFuse: 'creeper_fuse',
    firework: 'firework_launch',
    fireworkLaunch: 'firework_launch',
    fireworkBlast: 'firework_blast',
    xp: 'xp_orb',
    xpOrb: 'xp_orb',
    levelUp: 'level_up',
    chest: 'chest_open',
    chestOpen: 'chest_open',
    chestClose: 'chest_close',
    door: 'door_open',
    doorOpen: 'door_open',
    doorClose: 'door_close',
    trapdoor: 'trapdoor',
    fenceGate: 'fence_gate',
    leverClick: 'lever_click',
    buttonClick: 'button_click',
    fireCrackle: 'fire_crackle',
    campfireCrackle: 'fire_crackle',
    fireExtinguish: 'fire_extinguish',
    fireIgnite: 'fire_ignite',
    bucketFill: 'bucket_fill',
    bucketEmpty: 'bucket_empty',
    anvil: 'anvil_use',
    anvilUse: 'anvil_use',
    anvilClang: 'anvil_use',
    brew: 'brew_bubble',
    brewFinish: 'brew_bubble',
    bell: 'bell_ring',
    bellRing: 'bell_ring',
    elytra: 'elytra_whoosh',
    elytraWind: 'elytra_whoosh',
    portal: 'portal_travel',
    advancement: 'totem_or_advancement',
    toastAdvancement: 'totem_or_advancement',
    totem: 'totem_or_advancement',
    splash: 'water_splash',
    glass: 'glass_break',
    amethyst: 'amethyst_chime',
    sculkStep: 'sculk_step',
    sculkSensor: 'sculk_sensor',
    sculkShriek: 'sculk_shriek',
    trade: 'villager_trade',
    villagerTrade: 'villager_trade',
    witherSpawn: 'wither_spawn',
    wardenHeartbeat: 'warden_heartbeat',
    wardenRoar: 'warden_roar',
    wardenSonicBoom: 'warden_sonic_boom',
    ironGolemHit: 'iron_golem_hit',
    rain: 'rain_loop'
  };

  // Mob type -> default real SFX clip mapping
  var MOB_SFX_MAP = {
    pig: 'pig_idle',
    cow: 'cow_idle',
    mooshroom: 'cow_idle',
    sheep: 'sheep_idle',
    chicken: 'chicken_idle',
    wolf: 'wolf_bark',
    dog: 'wolf_bark',
    villager: 'villager_hmm',
    wandering_trader: 'villager_hmm',
    zombie: 'zombie_groan',
    baby_zombie: 'zombie_groan',
    husk: 'zombie_groan',
    drowned: 'zombie_groan',
    zombified_piglin: 'zombie_groan',
    skeleton: 'skeleton_rattle',
    stray: 'skeleton_rattle',
    wither_skeleton: 'skeleton_rattle',
    enderman: 'enderman_warp',
    wither: 'wither_spawn',
    warden: 'warden_roar',
    iron_golem: 'iron_golem_hit'
  };

  // Per-sound minimum spacing (seconds) to eliminate comb-filtering & machine-gun spam
  var SFX_COOLDOWNS_SEC = {
    grass: 0.045,
    stone: 0.045,
    wood: 0.045,
    sand: 0.045,
    gravel: 0.048,
    snow: 0.045,
    wool: 0.045,
    dirt: 0.045,
    lava: 0.080,
    fire: 0.075,
    fire_crackle: 0.090,
    fire_extinguish: 0.055,
    fire_ignite: 0.045,
    bow_draw: 0.050,
    bucket_fill: 0.055,
    bucket_empty: 0.055,
    door_open: 0.045,
    door_close: 0.045,
    trapdoor: 0.045,
    fence_gate: 0.045,
    lever_click: 0.030,
    button_click: 0.030,
    sculk_step: 0.050,
    swim: 0.065,
    water_splash: 0.060,
    glass_break: 0.045,
    amethyst_chime: 0.045,
    ui_click: 0.024,
    pickup: 0.030,
    xp_orb: 0.030,
    swing: 0.040,
    hit_flesh: 0.035,
    hit_crit: 0.035,
    hurt: 0.040,
    arrow_hit: 0.035,
    bow_shoot: 0.040,
    shield_block: 0.045,
    explode: 0.055,
    eat: 0.065,
    drink: 0.065,
    pig_idle: 0.14,
    cow_idle: 0.16,
    sheep_idle: 0.15,
    chicken_idle: 0.12,
    wolf_bark: 0.13,
    villager_hmm: 0.15,
    zombie_groan: 0.16,
    skeleton_rattle: 0.13,
    enderman_warp: 0.14,
    warden_heartbeat: 0.18,
    warden_roar: 0.18,
    warden_sonic_boom: 0.16
  };

  // Normalize sound cue names from callers (e.g. 'playExplosion' -> 'explosion', 'playHit' -> 'hit')
  function normalizeSoundName(name) {
    if (!name || typeof name !== 'string') return name;
    var s = name;
    if (s.length > 4 && s.indexOf('play') === 0) {
      var c4 = s.charCodeAt(4);
      if (c4 >= 65 && c4 <= 90) {
        s = String.fromCharCode(c4 + 32) + s.slice(5);
      }
    }
    return s;
  }

  // Warm physical-modeling granular foley recipes (offline / pre-decode fallback):
  // [noiseType, filterType, fStart, fEnd, q, nGain, toneType, tStart, tEnd, tGain, grains]
  var MAT_FOLEY = {
    grass:      ['pink',  'bandpass',  720,  360, 1.4, 0.24, 'sine',     142,  62, 0.16, 3],
    dirt:       ['pink',  'bandpass',  560,  290, 1.5, 0.25, 'sine',     124,  56, 0.19, 3],
    stone:      ['pink',  'bandpass', 1420,  760, 1.9, 0.24, 'triangle', 195,  88, 0.20, 3],
    metal:      ['pink',  'bandpass', 2100, 1280, 2.8, 0.18, 'triangle', 480, 310, 0.22, 2],
    sand:       ['pink',  'bandpass', 1650, 1080, 1.6, 0.22, 'sine',     135,  72, 0.06, 4],
    wood:       ['pink',  'bandpass',  680,  380, 1.9, 0.16, 'triangle', 182, 112, 0.28, 2],
    snow:       ['pink',  'lowpass',  1280,  740, 1.1, 0.20, 'sine',     115,  58, 0.08, 3],
    wool:       ['pink',  'lowpass',   760,  420, 1.0, 0.18, 'sine',      96,  52, 0.09, 2],
    gravel:     ['pink',  'bandpass', 1080,  560, 1.8, 0.25, 'triangle', 175,  82, 0.10, 4],
    water:      ['pink',  'bandpass',  440, 1120, 1.8, 0.24, 'sine',     320, 460, 0.12, 2],
    lava:       ['brown', 'lowpass',   380,  160, 1.4, 0.24, 'sine',      88, 138, 0.20, 2],
    fire:       ['pink',  'bandpass', 2200,  960, 1.3, 0.20, 'triangle', 520, 220, 0.08, 3],
    leaves:     ['pink',  'bandpass', 1750, 1050, 1.5, 0.18, 'sine',     240, 140, 0.04, 3],
    glass:      ['pink',  'bandpass', 3200, 2200, 1.6, 0.16, 'sine',     2650, 2450, 0.14, 3],
    amethyst:   ['pink',  'bandpass', 2400, 1800, 1.8, 0.10, 'sine',     1175, 1178, 0.20, 2],
    sculk:      ['brown', 'bandpass',  420,  920, 2.4, 0.22, 'sine',     105,  54, 0.18, 2],
    netherrack: ['pink',  'bandpass',  880,  390, 1.6, 0.24, 'triangle', 155,  68, 0.16, 3],
    slime:      ['pink',  'bandpass',  520, 1120, 2.4, 0.20, 'sine',     210, 340, 0.18, 2]
  };

  // 24-Mob vocalization table (warm triangle/sine formant voices — zero harsh raw sawtooth/square!):
  // { style, f0, f1, f2, dur, wave, vibRate, vibDepth, maxDist, stepMat, lpCap }
  var MOB_VOICES = {
    pig:              { style: 'formant', f0: 175, f1: 460,  f2: 940,  dur: 0.20, wave: 'triangle', vibRate: 12, vibDepth: 8,  stepMat: 'grass', lpCap: 1550 },
    cow:              { style: 'formant', f0: 108, f1: 280,  f2: 620,  dur: 0.64, wave: 'triangle', vibRate: 4.5,vibDepth: 4,  stepMat: 'grass', lpCap: 1400 },
    sheep:            { style: 'formant', f0: 222, f1: 520,  f2: 1120, dur: 0.44, wave: 'triangle', vibRate: 14, vibDepth: 9,  stepMat: 'grass', lpCap: 1750 },
    chicken:          { style: 'cluck',   f0: 460, f1: 880,  f2: 1620, dur: 0.09, wave: 'triangle', vibRate: 18, vibDepth: 12, stepMat: 'grass', lpCap: 2200 },
    wolf:             { style: 'bark',    f0: 215, f1: 420,  f2: 880,  dur: 0.18, wave: 'triangle', vibRate: 10, vibDepth: 9,  stepMat: 'grass', lpCap: 1750 },
    horse:            { style: 'whinny',  f0: 380, f1: 760,  f2: 1520, dur: 0.48, wave: 'triangle', vibRate: 16, vibDepth: 16, stepMat: 'stone', lpCap: 2100 },
    rabbit:           { style: 'chirp',   f0: 840, f1: 1520, f2: 2450, dur: 0.09, wave: 'sine',     vibRate: 20, vibDepth: 22, stepMat: 'snow',  lpCap: 2800 },
    squid:            { style: 'squish',  f0: 195, f1: 420,  f2: 840,  dur: 0.22, wave: 'sine',     vibRate: 8,  vibDepth: 10, stepMat: 'water', lpCap: 1600 },
    villager:         { style: 'hmm',     f0: 158, f1: 320,  f2: 980,  dur: 0.36, wave: 'triangle', vibRate: 5,  vibDepth: 3.5,stepMat: 'wood',  lpCap: 1650 },
    iron_golem:       { style: 'metal',   f0: 96,  f1: 240,  f2: 640,  dur: 0.36, wave: 'triangle', vibRate: 4,  vibDepth: 3,  stepMat: 'metal', lpCap: 2400 },
    zombie:           { style: 'groan',   f0: 94,  f1: 270,  f2: 620,  dur: 0.62, wave: 'triangle', vibRate: 6,  vibDepth: 6,  stepMat: 'stone', lpCap: 1300 },
    baby_zombie:      { style: 'groan',   f0: 178, f1: 520,  f2: 1180, dur: 0.36, wave: 'triangle', vibRate: 9,  vibDepth: 10, stepMat: 'stone', lpCap: 1850 },
    chicken_jockey:   { style: 'jockey',  f0: 185, f1: 540,  f2: 1220, dur: 0.34, wave: 'triangle', vibRate: 10, vibDepth: 10, stepMat: 'grass', lpCap: 1900 },
    skeleton:         { style: 'bone',    f0: 820, f1: 1450, f2: 2300, dur: 0.14, wave: 'triangle', vibRate: 0,  vibDepth: 0,  stepMat: 'stone', lpCap: 3400 },
    spider:           { style: 'chitin',  f0: 680, f1: 1350, f2: 2200, dur: 0.16, wave: 'triangle', vibRate: 0,  vibDepth: 0,  stepMat: 'leaves',lpCap: 2800 },
    creeper:          { style: 'hiss',    f0: 1850,f1: 2600, f2: 3600, dur: 0.42, wave: 'sine',     vibRate: 0,  vibDepth: 0,  stepMat: 'grass', lpCap: 4600 },
    enderman:         { style: 'warp',    f0: 120, f1: 420,  f2: 1280, dur: 0.52, wave: 'triangle', vibRate: 9,  vibDepth: 12, stepMat: 'stone', maxDist: 42, lpCap: 2200 },
    slime:            { style: 'squish',  f0: 210, f1: 560,  f2: 1120, dur: 0.18, wave: 'sine',     vibRate: 10, vibDepth: 14, stepMat: 'slime', lpCap: 1800 },
    witch:            { style: 'cackle',  f0: 295, f1: 720,  f2: 1580, dur: 0.42, wave: 'triangle', vibRate: 11, vibDepth: 14, stepMat: 'wood',  lpCap: 2000 },
    ghast:            { style: 'wail',    f0: 540, f1: 1080, f2: 1950, dur: 0.95, wave: 'triangle', vibRate: 7,  vibDepth: 22, stepMat: 'snow',  maxDist: 64, lpCap: 2400 },
    zombified_piglin: { style: 'groan',   f0: 138, f1: 390,  f2: 860,  dur: 0.42, wave: 'triangle', vibRate: 11, vibDepth: 9,  stepMat: 'netherrack', lpCap: 1500 },
    blaze:            { style: 'blaze',   f0: 220, f1: 780,  f2: 1750, dur: 0.34, wave: 'triangle', vibRate: 18, vibDepth: 14, stepMat: 'metal', lpCap: 2400 },
    magma_cube:       { style: 'squish',  f0: 118, f1: 340,  f2: 780,  dur: 0.24, wave: 'triangle', vibRate: 8,  vibDepth: 9,  stepMat: 'netherrack', lpCap: 1400 },
    ender_dragon:     { style: 'dragon',  f0: 62,  f1: 195,  f2: 520,  dur: 1.25, wave: 'triangle', vibRate: 7,  vibDepth: 8,  stepMat: 'stone', maxDist: 64, lpCap: 1400 },
    wither_skeleton:  { style: 'bone',    f0: 620, f1: 1180, f2: 1920, dur: 0.18, wave: 'triangle', vibRate: 0,  vibDepth: 0,  stepMat: 'stone', lpCap: 2800 },
    wither:           { style: 'wither',  f0: 56,  f1: 180,  f2: 490,  dur: 0.85, wave: 'triangle', vibRate: 10, vibDepth: 9,  stepMat: 'stone', maxDist: 64, lpCap: 1350 },
    warden:           { style: 'warden',  f0: 54,  f1: 185,  f2: 480,  dur: 1.35, wave: 'triangle', vibRate: 9,  vibDepth: 10, stepMat: 'sculk', maxDist: 64, lpCap: 1350 }
  };

  // Multi-track procedural music definitions (MIDI note arrays)
  var MUSIC_TRACKS = {
    meadow: {
      mode: 'overworld', padChance: 0.65, celestaChance: 0.25, gapMin: 1800, gapMax: 3800, restMin: 5500, restMax: 10500,
      chords: [[48,55,60,64],[45,52,57,60,64],[53,57,60,64],[43,50,55,59,62],[48,55,62,64],[45,52,59,60]],
      melody: [60,62,64,67,69,71,72,74,76]
    },
    twilight: {
      mode: 'overworld', padChance: 0.72, celestaChance: 0.45, gapMin: 2000, gapMax: 4200, restMin: 6000, restMax: 11000,
      chords: [[53,57,60,64],[50,57,60,64],[48,55,59,64],[45,52,57,62]],
      melody: [60,62,64,65,67,69,71,72,76]
    },
    forest: {
      mode: 'overworld', padChance: 0.55, celestaChance: 0.35, gapMin: 1600, gapMax: 3400, restMin: 5000, restMax: 9500,
      chords: [[43,50,55,59],[40,47,52,55,59],[48,55,60,62],[50,54,57,62]],
      melody: [59,62,64,66,67,69,71,74,76]
    },
    glacier: {
      mode: 'overworld', padChance: 0.78, celestaChance: 0.55, gapMin: 2200, gapMax: 4400, restMin: 6500, restMax: 12000,
      chords: [[45,52,57,60],[53,57,60,64],[48,55,60,67],[43,50,57,59]],
      melody: [64,67,69,71,72,74,76,79,81]
    },
    title: {
      mode: 'title', padChance: 0.80, celestaChance: 0.55, gapMin: 1500, gapMax: 2900, restMin: 3600, restMax: 6500,
      chords: [[48,55,60,64,67],[43,50,55,59,62],[45,52,57,60,64],[53,57,60,64,69]],
      melody: [60,64,67,69,71,72,74,76,79]
    },
    nether: {
      mode: 'nether', padChance: 0.85, celestaChance: 0.15, gapMin: 2600, gapMax: 5200, restMin: 5500, restMax: 9500,
      chords: [[38,45,50,53],[39,46,51,55],[36,43,48,51],[38,44,50,53]],
      melody: [50,51,53,55,57,58,62,63]
    },
    end: {
      mode: 'end', padChance: 0.90, celestaChance: 0.60, gapMin: 2400, gapMax: 4800, restMin: 5000, restMax: 9000,
      chords: [[42,48,54,58],[44,50,56,60],[40,46,52,57],[45,51,57,61]],
      melody: [60,62,64,66,68,70,74,78]
    },
    boss: {
      mode: 'boss', padChance: 0.45, celestaChance: 0.20, gapMin: 360, gapMax: 440, restMin: 500, restMax: 750,
      chords: [[38,45,50,53],[38,45,50,56],[36,43,48,51],[34,41,46,50]],
      melody: [50,53,55,56,57,60,62,65,67]
    }
  };
  var OVERWORLD_TRACKS = ['meadow', 'twilight', 'forest', 'glacier'];

  // 6 Jukebox music discs: 16-step looping patterns (null = rest)
  var DISCS = {
    cat: {
      bpm: 112, leadWave: 'triangle', bassWave: 'sine', swing: 0.04,
      lead: [72,null,76,79,null,76,74,null, 72,null,69,72,74,null,76,null],
      bass: [48,null,55,null,53,null,55,null, 45,null,52,null,50,null,55,null],
      arp:  [64,67,null,64,65,69,null,65, 60,64,null,60,62,67,null,67],
      kick: [1,0,0,0, 1,0,0,0, 1,0,0,0, 1,0,0,0],
      hat:  [0,0,1,0, 0,0,1,0, 0,0,1,0, 0,1,1,0]
    },
    blocks: {
      bpm: 120, leadWave: 'square', bassWave: 'triangle', swing: 0.06,
      lead: [69,null,72,null,74,76,null,72, 77,null,76,74,null,72,69,null],
      bass: [41,null,48,41,45,null,50,null, 46,null,53,46,48,null,52,48],
      arp:  [65,69,72,null,65,69,72,null, 62,65,70,null,64,67,72,null],
      kick: [1,0,0,1, 0,0,1,0, 1,0,0,1, 0,1,0,0],
      hat:  [1,0,1,0, 1,0,1,1, 1,0,1,0, 1,1,1,0]
    },
    chirp: {
      bpm: 106, leadWave: 'sine', bassWave: 'triangle', swing: 0.03,
      lead: [79,null,76,74,71,null,74,null, 76,null,74,71,67,null,71,null],
      bass: [43,null,null,50,47,null,50,null, 48,null,null,55,50,null,54,null],
      arp:  [67,71,null,74,67,71,null,74, 64,67,null,72,66,69,null,74],
      kick: [1,0,0,1, 0,0,1,0, 1,0,0,1, 0,0,1,0],
      hat:  [0,1,0,1, 0,1,0,1, 0,1,0,1, 0,1,1,1]
    },
    mall: {
      bpm: 84, leadWave: 'sine', bassWave: 'sine', swing: 0,
      lead: [75,null,79,null,82,null,79,77, 75,null,72,null,74,null,null,null],
      bass: [39,null,46,null,51,null,46,null, 44,null,51,null,46,null,53,null],
      arp:  [63,67,70,67,63,67,70,67, 60,63,68,63,62,65,70,65],
      kick: [1,0,0,0, 0,0,0,0, 1,0,0,0, 0,0,0,0],
      hat:  [0,0,0,0, 1,0,0,0, 0,0,0,0, 1,0,0,0]
    },
    pigstep: {
      bpm: 96, leadWave: 'sawtooth', bassWave: 'sawtooth', swing: 0.05,
      lead: [62,null,65,69,null,68,69,null, 74,null,72,69,null,65,64,null],
      bass: [38,38,null,41,38,null,45,null, 36,null,39,null,41,null,40,38],
      arp:  [50,null,57,null,53,null,57,null, 48,null,55,null,53,null,52,null],
      kick: [1,0,0,1, 0,0,1,0, 1,0,1,0, 0,1,0,0],
      hat:  [1,1,0,1, 1,0,1,1, 1,1,0,1, 1,0,1,1]
    },
    mellohi: {
      bpm: 108, leadWave: 'triangle', bassWave: 'sine', swing: 0,
      lead: [69,null,72,76,null,75, 76,null,72,69,null,68, 69,null,71,72],
      bass: [45,null,null,52,null,52, 44,null,null,52,null,52, 45,null,50,null],
      arp:  [null,60,64,null,60,64, null,59,64,null,59,64, null,60,64,69],
      kick: [1,0,0,0,0,0, 1,0,0,0,0,0, 1,0,0,0],
      hat:  [0,0,1,0,1,0, 0,0,1,0,1,0, 0,0,1,0]
    }
  };

  // 10 Note Block instruments
  var NOTE_INSTRUMENTS = {
    harp:      { wave: 'triangle', oct: 0, dur: 0.65, atk: 0.005, lp: 2800, gain: 0.24, harm: 2 },
    piano:     { wave: 'triangle', oct: 0, dur: 0.65, atk: 0.005, lp: 2800, gain: 0.24, harm: 2 },
    bass:      { wave: 'triangle', oct: -1,dur: 0.55, atk: 0.006, lp: 720,  gain: 0.30, harm: 2 },
    snare:     { perc: 'snare',    oct: 0, dur: 0.16, atk: 0.002, lp: 3200, gain: 0.26 },
    hat:       { perc: 'hat',      oct: 0, dur: 0.07, atk: 0.001, lp: 6000, gain: 0.22 },
    basedrum:  { perc: 'kick',     oct: -2,dur: 0.22, atk: 0.002, lp: 420,  gain: 0.34 },
    bell:      { wave: 'sine',     oct: 1, dur: 1.10, atk: 0.003, lp: 5600, gain: 0.20, harm: 2.76 },
    flute:     { wave: 'sine',     oct: 1, dur: 0.58, atk: 0.045, lp: 2400, gain: 0.21, breath: true },
    chime:     { wave: 'sine',     oct: 2, dur: 0.85, atk: 0.002, lp: 7200, gain: 0.17, harm: 3.01 },
    guitar:    { wave: 'sawtooth', oct: 0, dur: 0.52, atk: 0.004, lp: 1950, gain: 0.20, pluck: true },
    xylophone: { wave: 'sine',     oct: 2, dur: 0.34, atk: 0.002, lp: 6400, gain: 0.22, harm: 3.98 }
  };

  function createAudioEngine() {
    var ctx = null;
    var masterGain = null;
    var captureDest = null;
    function getCaptureStream() {
      try {
        if (!ctx) ensureContext();
        if (!captureDest && ctx && masterGain && typeof ctx.createMediaStreamDestination === 'function') {
          captureDest = ctx.createMediaStreamDestination();
          masterGain.connect(captureDest);
        }
        return captureDest ? captureDest.stream : null;
      } catch (_) { return null; }
    }
    var masterHighpass = null;
    var masterFilter = null;
    var sfxGain = null;
    var musicGain = null;
    var ambientGain = null;
    var compressor = null;
    var reverbNode = null;
    var musicReverbWet = null;
    var sfxReverbSend = null;
    var sfxReverbWet = null;

    var whiteBuf = null;
    var pinkBuf = null;
    var brownBuf = null;

    var unlocked = false;
    var gestureAttached = false;
    var masterVolume = 0.75;
    var sfxVolume = 0.85;
    var musicVolume = 0.55;
    var muted = false;
    var musicEnabled = true;

    // 3D listener state
    var listener = { x: 0, y: 64, z: 0, yaw: 0, pitch: 0, rightX: 1, rightZ: 0 };

    // Environmental / ambient state
    var env = {
      underwater: false,
      caveReverb: 0,
      dimension: 'overworld',
      weather: 'clear',
      dragonActive: false
    };

    // Weather / dimension continuous bed
    var ambSrc = null;
    var ambFilter = null;
    var ambBedGain = null;
    var ambMode = 'none';
    var thunderTimer = null;

    // Procedural music state
    var musicRunning = false;
    var musicTimer = null;
    var trackKey = 'meadow';
    var overworldIdx = 0;
    var chordIdx = 0;
    var phraseLeft = 0;
    var lastMelIdx = 3;
    var bossStep = 0;

    // Jukebox disc state
    var activeDisc = null; // { discId, x, y, z, startedAt, step, timer, gainNode, pannerNode }

    // Continuous SFX throttles (ms)
    var lastMinecartRollMs = 0;
    var lastElytraWindMs = 0;

    // --- v4 Real Encoded SFX Sample Bank ---
    var sfxBuffers = Object.create(null);
    var sfxPending = Object.create(null);
    var sfxFailed = Object.create(null);
    var sfxLoadedCount = 0;
    var sfxFailedCount = 0;
    var sfxTotalCount = Object.keys(SFX_FILES).length;
    var sfxBasePath = (typeof window !== 'undefined' && typeof window.MC_SFX_BASE_PATH === 'string' && window.MC_SFX_BASE_PATH)
      ? window.MC_SFX_BASE_PATH
      : 'assets/sfx/';
    var sfxBaseExplicit = !!(typeof window !== 'undefined' && typeof window.MC_SFX_BASE_PATH === 'string' && window.MC_SFX_BASE_PATH);
    var sfxResolvedBase = null;
    var sfxProbePromise = null;
    var sfxPreloadStarted = false;
    var sfxPreloadPromise = null;
    var sfxSampleMode = 'idle'; // 'idle' | 'probing' | 'samples' | 'procedural'
    var sfxManifestData = null;
    var variationDecks = Object.create(null);
    var lastVariation = Object.create(null);
    var lastVoiceTime = Object.create(null);
    var MAX_CONCURRENT_VOICES = 24;
    var activeVoiceEnds = [];
    var polyphonyDropped = 0;
    var PRIORITY_VOICES = {
      explode: true,
      hurt: true,
      level_up: true,
      ui_click: true,
      shield_block: true,
      totem_or_advancement: true,
      warden_roar: true,
      warden_sonic_boom: true,
      wither_spawn: true
    };

    function pruneActiveVoices(now) {
      if (!activeVoiceEnds.length) return;
      var write = 0;
      for (var i = 0; i < activeVoiceEnds.length; i++) {
        if (activeVoiceEnds[i] > now) activeVoiceEnds[write++] = activeVoiceEnds[i];
      }
      activeVoiceEnds.length = write;
    }

    function reserveVoiceSlot(audioCtx, durationSec, voiceKey, priority) {
      if (!audioCtx) return true;
      var now = typeof audioCtx.currentTime === 'number' ? audioCtx.currentTime : 0;
      if (!(now > 0)) return true;
      pruneActiveVoices(now);
      var isPriority = !!priority || !!(voiceKey && PRIORITY_VOICES[voiceKey]);
      if (!isPriority && activeVoiceEnds.length >= MAX_CONCURRENT_VOICES) {
        polyphonyDropped++;
        return false;
      }
      var dur = (typeof durationSec === 'number' && isFinite(durationSec) && durationSec > 0.02)
        ? Math.min(durationSec, 3.0)
        : 0.28;
      activeVoiceEnds.push(now + dur);
      return true;
    }

    function getPolyphonyStats() {
      var now = (ctx && typeof ctx.currentTime === 'number') ? ctx.currentTime : 0;
      if (now > 0) pruneActiveVoices(now);
      return {
        active: activeVoiceEnds.length,
        max: MAX_CONCURRENT_VOICES,
        dropped: polyphonyDropped
      };
    }

    function canTriggerVoice(audioCtx, voiceKey, customCooldownSec, bypassCooldown) {
      if (bypassCooldown || !audioCtx || !voiceKey) return true;
      var now = typeof audioCtx.currentTime === 'number' ? audioCtx.currentTime : 0;
      if (!(now > 0)) return true;
      var cd = typeof customCooldownSec === 'number'
        ? customCooldownSec
        : (SFX_COOLDOWNS_SEC[voiceKey] || 0.030);
      var prev = lastVoiceTime[voiceKey];
      if (typeof prev === 'number' && prev > 0 && (now - prev) < cd) {
        return false;
      }
      lastVoiceTime[voiceKey] = now;
      return true;
    }

    function normalizeBasePath(p) {
      if (!p || typeof p !== 'string') return 'assets/sfx/';
      return p.charAt(p.length - 1) === '/' ? p : p + '/';
    }

    function setSfxBasePath(p) {
      sfxBasePath = normalizeBasePath(p);
      sfxBaseExplicit = true;
      sfxResolvedBase = null;
      sfxProbePromise = null;
      sfxPreloadStarted = false;
      sfxPreloadPromise = null;
      sfxSampleMode = 'idle';
    }

    function canFetchSamples() {
      if (typeof fetch !== 'function') return false;
      if (typeof window !== 'undefined' && window.location && window.location.protocol === 'file:' && !sfxBaseExplicit) {
        return false;
      }
      return true;
    }

    function decodeAudioBufferCompat(audioCtx, arrayBuf) {
      if (!audioCtx || typeof audioCtx.decodeAudioData !== 'function') {
        return Promise.reject(new Error('decodeAudioData unavailable'));
      }
      return new Promise(function (resolve, reject) {
        try {
          var copy = arrayBuf.slice ? arrayBuf.slice(0) : arrayBuf;
          var settled = false;
          var done = function (buf) { if (!settled) { settled = true; resolve(buf); } };
          var fail = function (err) { if (!settled) { settled = true; reject(err); } };
          var maybePromise = audioCtx.decodeAudioData(copy, done, fail);
          if (maybePromise && typeof maybePromise.then === 'function') {
            maybePromise.then(done, fail);
          }
        } catch (err) {
          reject(err);
        }
      });
    }

    function resolveSfxBasePath() {
      if (sfxResolvedBase) return Promise.resolve(sfxResolvedBase);
      if (sfxSampleMode === 'procedural') return Promise.resolve(null);
      if (!canFetchSamples()) {
        sfxSampleMode = 'procedural';
        return Promise.resolve(null);
      }
      if (sfxProbePromise) return sfxProbePromise;
      sfxSampleMode = 'probing';
      var base = normalizeBasePath(sfxBasePath);
      var candidates = sfxBaseExplicit ? [base] : [base, '../assets/sfx/', 'open-minecraft/assets/sfx/'];

      sfxProbePromise = (function tryNext(idx) {
        if (idx >= candidates.length) {
          sfxSampleMode = 'procedural';
          return Promise.resolve(null);
        }
        var cand = candidates[idx];
        return fetch(cand + 'manifest.json')
          .then(function (res) {
            if (!res || !res.ok) return tryNext(idx + 1);
            return res.json().then(function (data) {
              sfxManifestData = data;
              sfxResolvedBase = cand;
              sfxSampleMode = 'samples';
              return cand;
            }, function () {
              sfxResolvedBase = cand;
              sfxSampleMode = 'samples';
              return cand;
            });
          })
          .catch(function () {
            return tryNext(idx + 1);
          });
      })(0);

      return sfxProbePromise;
    }

    function loadClip(clipName) {
      if (!clipName || !SFX_FILES[clipName]) return Promise.resolve(null);
      if (sfxBuffers[clipName]) return Promise.resolve(sfxBuffers[clipName]);
      if (sfxFailed[clipName] || sfxSampleMode === 'procedural') return Promise.resolve(null);
      if (sfxPending[clipName]) return sfxPending[clipName];
      var audioCtx = ctx;
      if (!audioCtx || !canFetchSamples()) return Promise.resolve(null);

      var p = resolveSfxBasePath().then(function (base) {
        if (!base || !ctx) return null;
        return fetch(base + SFX_FILES[clipName])
          .then(function (res) {
            if (!res || !res.ok) throw new Error('HTTP ' + (res ? res.status : 0));
            return res.arrayBuffer();
          })
          .then(function (ab) {
            return decodeAudioBufferCompat(ctx, ab);
          })
          .then(function (buf) {
            if (buf) {
              sfxBuffers[clipName] = buf;
              sfxLoadedCount++;
              if (clipName === 'rain_loop' && (ambMode === 'rain' || ambMode === 'thunder')) {
                ambMode = 'upgrade';
                syncAmbientBed();
              }
            }
            delete sfxPending[clipName];
            return buf || null;
          })
          .catch(function () {
            sfxFailed[clipName] = true;
            sfxFailedCount++;
            delete sfxPending[clipName];
            return null;
          });
      });

      sfxPending[clipName] = p;
      return p;
    }

    function preloadSfx(clipList) {
      var audioCtx = ensureContext();
      if (!audioCtx || !canFetchSamples()) {
        if (!canFetchSamples()) sfxSampleMode = 'procedural';
        return Promise.resolve(getSfxStatus());
      }
      var list = Array.isArray(clipList) && clipList.length ? clipList.slice() : SFX_PRELOAD_ORDER.slice();
      if (!clipList) {
        if (sfxPreloadPromise) return sfxPreloadPromise;
        sfxPreloadStarted = true;
      }

      var job = resolveSfxBasePath().then(function (base) {
        if (!base) return getSfxStatus();
        var cursor = 0;
        var concurrency = 6;
        function worker() {
          if (cursor >= list.length) return Promise.resolve();
          var clip = list[cursor++];
          return loadClip(clip).then(worker);
        }
        var workers = [];
        for (var i = 0; i < Math.min(concurrency, list.length); i++) {
          workers.push(worker());
        }
        return Promise.all(workers).then(function () { return getSfxStatus(); });
      });

      if (!clipList) sfxPreloadPromise = job;
      return job;
    }

    function getSfxStatus() {
      return {
        loaded: sfxLoadedCount,
        failed: sfxFailedCount,
        total: sfxTotalCount,
        ready: sfxLoadedCount > 0,
        basePath: sfxResolvedBase || normalizeBasePath(sfxBasePath),
        sampleMode: sfxSampleMode
      };
    }

    function getSfxManifest() {
      if (sfxManifestData) return sfxManifestData;
      var clips = {};
      var keys = Object.keys(SFX_FILES);
      for (var i = 0; i < keys.length; i++) {
        clips[keys[i]] = { file: SFX_FILES[keys[i]] };
      }
      return {
        version: 4,
        format: 'mp3',
        basePath: sfxResolvedBase || normalizeBasePath(sfxBasePath),
        totalFiles: keys.length,
        groups: SFX_GROUPS,
        clips: clips
      };
    }

    function hasLoadedSfx(name) {
      if (!name) return false;
      var key = EFFECT_ALIASES[name] || name;
      if (sfxBuffers[key]) return true;
      var grp = SFX_GROUPS[key];
      if (grp) {
        for (var i = 0; i < grp.length; i++) {
          if (sfxBuffers[grp[i]]) return true;
        }
      }
      return false;
    }

    // Round-robin shuffled variation picker (never repeats consecutive variations)
    function selectClipVariation(groupOrClip) {
      if (!groupOrClip || typeof groupOrClip !== 'string') return null;
      var key = EFFECT_ALIASES[groupOrClip] || groupOrClip;
      var list = SFX_GROUPS[key];
      if (!list) return SFX_FILES[key] ? key : null;
      if (list.length === 1) return list[0];

      var deck = variationDecks[key];
      if (!deck || deck.length === 0) {
        deck = list.slice();
        for (var i = deck.length - 1; i > 0; i--) {
          var j = (Math.random() * (i + 1)) | 0;
          var tmp = deck[i];
          deck[i] = deck[j];
          deck[j] = tmp;
        }
        if (lastVariation[key] && deck[deck.length - 1] === lastVariation[key] && deck.length > 1) {
          var swapIdx = (Math.random() * (deck.length - 1)) | 0;
          var t2 = deck[deck.length - 1];
          deck[deck.length - 1] = deck[swapIdx];
          deck[swapIdx] = t2;
        }
        variationDecks[key] = deck;
      }
      var chosen = deck.pop();
      lastVariation[key] = chosen;
      return chosen;
    }

    // Play a decoded real SFX clip if ready; returns true if played (or throttled cleanly), false to fall back to synth
    function playSampleBuffer(audioCtx, groupOrClip, opts) {
      var o = opts || {};
      var normalized = normalizeSoundName(groupOrClip);
      var groupKey = EFFECT_ALIASES[normalized] || normalized;
      var clipName = selectClipVariation(groupKey);
      if (!clipName) return false;

      var buf = sfxBuffers[clipName];
      if (!buf) {
        // Fallback to any already-decoded sibling variation in the same group
        var grp = SFX_GROUPS[groupKey];
        if (grp && grp.length > 1) {
          for (var i = 0; i < grp.length; i++) {
            if (sfxBuffers[grp[i]]) {
              buf = sfxBuffers[grp[i]];
              clipName = grp[i];
              break;
            }
          }
        }
      }

      if (!buf) {
        // Kick off lazy fetch for next time, and signal caller to use procedural fallback now
        if (sfxSampleMode !== 'procedural' && !sfxFailed[clipName]) {
          loadClip(clipName);
        }
        return false;
      }

      // Per-sound voice throttling & global polyphony cap prevent comb-filtering and clipping
      if (!o.loop && !canTriggerVoice(audioCtx, groupKey, o.cooldown, o.bypassCooldown)) {
        return true;
      }
      var estDur = (typeof o.maxDuration === 'number' && o.maxDuration > 0)
        ? o.maxDuration
        : (buf.duration || 0.35);
      if (!o.loop && !reserveVoiceSlot(audioCtx, estDur, groupKey, o.priority)) {
        return true;
      }

      try {
        var now = audioCtx.currentTime + (o.delay || 0);
        var src = audioCtx.createBufferSource();
        src.buffer = buf;

        var rawPitch = (typeof o.pitch === 'number' && isFinite(o.pitch))
          ? o.pitch
          : ((typeof o.rate === 'number' && isFinite(o.rate)) ? o.rate : 1.0);
        var jitter = 1.0;
        if (o.pitchJitter !== false) {
          var jMin = typeof o.jitterMin === 'number' ? o.jitterMin : 0.93;
          var jMax = typeof o.jitterMax === 'number' ? o.jitterMax : 1.07;
          jitter = rand(jMin, jMax);
        }
        var rate = clamp(rawPitch * jitter, 0.25, 4.0);
        if (src.playbackRate) {
          if (typeof src.playbackRate.setValueAtTime === 'function') {
            src.playbackRate.setValueAtTime(rate, now);
          } else {
            src.playbackRate.value = rate;
          }
        }

        if (o.loop) {
          src.loop = true;
          if (buf.duration > 0.2) {
            src.loopStart = 0.04;
            src.loopEnd = Math.max(0.15, buf.duration - 0.04);
          }
        }

        var g = audioCtx.createGain();
        var baseGain = (typeof o.gain === 'number' && isFinite(o.gain)) ? clamp(o.gain, 0, 2.0) : 0.85;
        var gJitter = (o.gainJitter === false || o.loop) ? 1.0 : rand(0.92, 1.08);
        var peak = clamp(baseGain * gJitter, 0, 2.0);
        if (g.gain && typeof g.gain.setValueAtTime === 'function') {
          g.gain.setValueAtTime(peak, now);
          if (typeof o.maxDuration === 'number' && o.maxDuration > 0.03) {
            var fadeT = Math.min(0.025, o.maxDuration * 0.25);
            g.gain.setValueAtTime(peak, now + o.maxDuration - fadeT);
            g.gain.linearRampToValueAtTime(0.0001, now + o.maxDuration);
          }
        } else if (g.gain) {
          g.gain.value = peak;
        }

        src.connect(g);
        connectSfxOut(g, o.dest);
        src.start(now);
        if (typeof o.maxDuration === 'number' && o.maxDuration > 0 && typeof src.stop === 'function') {
          src.stop(now + o.maxDuration + 0.005);
        }
        return true;
      } catch (_) {
        return false;
      }
    }

    function getAudioCtor() {
      if (typeof window === 'undefined') return null;
      return window.AudioContext || window.webkitAudioContext || null;
    }

    function unrefTimer(t) {
      if (t && typeof t.unref === 'function') t.unref();
      return t;
    }

    function buildBuffers(audioCtx) {
      var sr = audioCtx.sampleRate || 44100;
      var len = Math.floor(sr * 1.6);

      whiteBuf = audioCtx.createBuffer(1, len, sr);
      var wd = whiteBuf.getChannelData(0);
      for (var i = 0; i < len; i++) wd[i] = Math.random() * 2 - 1;

      pinkBuf = audioCtx.createBuffer(1, len, sr);
      var pd = pinkBuf.getChannelData(0);
      var b0 = 0, b1 = 0, b2 = 0, b3 = 0, b4 = 0, b5 = 0, b6 = 0;
      for (var j = 0; j < len; j++) {
        var w = Math.random() * 2 - 1;
        b0 = 0.99886 * b0 + w * 0.0555179;
        b1 = 0.99332 * b1 + w * 0.0750759;
        b2 = 0.96900 * b2 + w * 0.1538520;
        b3 = 0.86650 * b3 + w * 0.3104856;
        b4 = 0.55000 * b4 + w * 0.5329522;
        b5 = -0.7616 * b5 - w * 0.0168980;
        pd[j] = clamp((b0 + b1 + b2 + b3 + b4 + b5 + b6 + w * 0.5362) * 0.11, -1, 1);
        b6 = w * 0.115926;
      }

      brownBuf = audioCtx.createBuffer(1, len, sr);
      var bd = brownBuf.getChannelData(0);
      var last = 0;
      for (var k = 0; k < len; k++) {
        last = (last + 0.02 * (Math.random() * 2 - 1)) / 1.02;
        bd[k] = clamp(last * 3.5, -1, 1);
      }

      // Procedural stereo impulse response shared by music & cave SFX reverb
      var irLen = Math.floor(sr * 2.5);
      var ir = audioCtx.createBuffer(2, irLen, sr);
      for (var ch = 0; ch < 2; ch++) {
        var cd = ir.getChannelData(ch);
        var lp = 0;
        for (var n = 0; n < irLen; n++) {
          var t = n / irLen;
          var decay = Math.pow(1 - t, 2.7);
          var raw = (Math.random() * 2 - 1) * decay;
          lp = lp * 0.62 + raw * 0.38;
          cd[n] = lp * 0.52;
        }
      }

      if (typeof audioCtx.createConvolver === 'function') {
        reverbNode = audioCtx.createConvolver();
        reverbNode.buffer = ir;

        musicReverbWet = audioCtx.createGain();
        musicReverbWet.gain.value = 0.44;
        reverbNode.connect(musicReverbWet);
        musicReverbWet.connect(musicGain);

        sfxReverbSend = audioCtx.createGain();
        sfxReverbSend.gain.value = 0;
        sfxReverbWet = audioCtx.createGain();
        sfxReverbWet.gain.value = 0.48;
        sfxReverbSend.connect(reverbNode);
        reverbNode.connect(sfxReverbWet);
        sfxReverbWet.connect(sfxGain);
      }
    }

    function applyAudioParams() {
      if (!ctx || !masterGain) return;
      var now = ctx.currentTime;
      masterGain.gain.setTargetAtTime(muted ? 0 : masterVolume, now, 0.025);
      if (sfxGain) sfxGain.gain.setTargetAtTime(sfxVolume, now, 0.025);
      var discDuck = activeDisc ? 0.06 : 1.0;
      if (musicGain) musicGain.gain.setTargetAtTime(musicEnabled ? musicVolume * 0.55 * discDuck : 0, now, 0.12);
      if (masterFilter) {
        masterFilter.frequency.setTargetAtTime(env.underwater ? 440 : 21000, now, 0.08);
        masterFilter.Q.setTargetAtTime(env.underwater ? 1.4 : 0.7, now, 0.08);
      }
      if (sfxReverbSend) {
        var cav = clamp(env.caveReverb, 0, 1);
        if (env.dimension === 'nether') cav = Math.max(cav, 0.32);
        if (env.dimension === 'end') cav = Math.max(cav, 0.48);
        if (env.underwater) cav = Math.max(cav, 0.22);
        sfxReverbSend.gain.setTargetAtTime(cav * 0.55, now, 0.15);
      }
      if (ambientGain) {
        ambientGain.gain.setTargetAtTime(sfxVolume * (env.underwater ? 0.45 : 1.0), now, 0.12);
      }
    }

    function ensureContext() {
      if (ctx) {
        if (ctx.state === 'suspended' && typeof ctx.resume === 'function') {
          try {
            var p = ctx.resume();
            if (p && typeof p.catch === 'function') p.catch(function () {});
          } catch (_) {}
        }
        return ctx;
      }
      var Ctor = getAudioCtor();
      if (!Ctor) return null;
      try {
        ctx = new Ctor();
        masterGain = ctx.createGain();
        sfxGain = ctx.createGain();
        musicGain = ctx.createGain();
        ambientGain = ctx.createGain();

        // Clean studio master chain: 25 Hz HPF (kills DC/sub-rumble mud) -> warm bus limiter -> underwater LPF -> master gain
        masterHighpass = ctx.createBiquadFilter();
        masterHighpass.type = 'highpass';
        masterHighpass.frequency.value = 25;
        masterHighpass.Q.value = 0.707;

        masterFilter = ctx.createBiquadFilter();
        masterFilter.type = 'lowpass';
        masterFilter.frequency.value = env.underwater ? 440 : 21000;

        sfxGain.connect(masterHighpass);
        musicGain.connect(masterHighpass);
        ambientGain.connect(masterHighpass);

        if (typeof ctx.createDynamicsCompressor === 'function') {
          compressor = ctx.createDynamicsCompressor();
          compressor.threshold.value = -10;
          compressor.knee.value = 16;
          compressor.ratio.value = 6.0;
          compressor.attack.value = 0.003;
          compressor.release.value = 0.14;
          masterHighpass.connect(compressor);
          compressor.connect(masterFilter);
        } else {
          masterHighpass.connect(masterFilter);
        }
        masterFilter.connect(masterGain);
        masterGain.connect(ctx.destination);
        try {
          if (typeof ctx.createMediaStreamDestination === 'function') {
            captureDest = ctx.createMediaStreamDestination();
            masterGain.connect(captureDest);
          }
        } catch (_) { captureDest = null; }

        buildBuffers(ctx);
        applyAudioParams();
        unlocked = true;

        syncAmbientBed();
        if (musicRunning && musicEnabled && !musicTimer) scheduleMusic(700);
        if (activeDisc && !activeDisc.gainNode) attachDiscNodes();
        if (!sfxPreloadStarted) preloadSfx();
        return ctx;
      } catch (_) {
        ctx = null;
        return null;
      }
    }

    function onGesture() {
      if (unlocked && ctx && ctx.state === 'running') {
        detachGestures();
        return;
      }
      var c = ensureContext();
      if (c && c.state === 'running') detachGestures();
    }

    function attachGestures() {
      if (gestureAttached || typeof window === 'undefined' || !window.addEventListener) return;
      gestureAttached = true;
      var evs = ['pointerdown', 'mousedown', 'keydown', 'touchstart', 'click'];
      for (var i = 0; i < evs.length; i++) window.addEventListener(evs[i], onGesture, { passive: true });
    }

    function detachGestures() {
      if (!gestureAttached || typeof window === 'undefined' || !window.removeEventListener) return;
      gestureAttached = false;
      var evs = ['pointerdown', 'mousedown', 'keydown', 'touchstart', 'click'];
      for (var i = 0; i < evs.length; i++) window.removeEventListener(evs[i], onGesture);
    }
    attachGestures();

    function readySfx() {
      if (muted || masterVolume <= 0.001 || sfxVolume <= 0.001) return null;
      var c = ensureContext();
      if (!c || c.state === 'closed') return null;
      return c;
    }

    // --- 3D Spatial Audio ---
    function updateListener(x, y, z, yaw, pitch) {
      if (typeof x === 'number' && isFinite(x)) listener.x = x;
      if (typeof y === 'number' && isFinite(y)) listener.y = y;
      if (typeof z === 'number' && isFinite(z)) listener.z = z;
      if (typeof yaw === 'number' && isFinite(yaw)) {
        listener.yaw = yaw;
        listener.rightX = Math.cos(yaw);
        listener.rightZ = -Math.sin(yaw);
      }
      if (typeof pitch === 'number' && isFinite(pitch)) listener.pitch = pitch;
      updateDiscSpatial();
    }

    function calcSpatialFrom(wx, wy, wz, lx, ly, lz, lYaw, maxDist) {
      var dx = wx - lx;
      var dy = wy - ly;
      var dz = wz - lz;
      var dist = Math.sqrt(dx * dx + dy * dy + dz * dz);
      var md = maxDist || 28;
      if (dist >= md) return { att: 0, pan: 0, dist: dist };
      var norm = clamp(1 - dist / md, 0, 1);
      var att = (norm * norm) / (1 + dist * 0.08);
      var horiz = Math.sqrt(dx * dx + dz * dz);
      var pan = 0;
      if (horiz > 0.05) {
        var rx = Math.cos(lYaw);
        var rz = -Math.sin(lYaw);
        var dot = (dx * rx + dz * rz) / horiz;
        pan = clamp(dot, -1, 1) * clamp(dist / 2.2, 0, 1);
      }
      return { att: clamp(att, 0, 1), pan: pan, dist: dist };
    }

    function calcSpatial(wx, wy, wz, maxDist) {
      return calcSpatialFrom(wx, wy, wz, listener.x, listener.y, listener.z, listener.yaw, maxDist);
    }

    function makeSpatialDestFrom(audioCtx, wx, wy, wz, lx, ly, lz, lYaw, maxDist, gainMul) {
      if (typeof wx !== 'number' || !isFinite(wx)) return sfxGain;
      var sp = calcSpatialFrom(wx, wy || 0, wz || 0, lx, ly, lz, lYaw, maxDist || 28);
      if (sp.att <= 0.004) return null;
      var g = audioCtx.createGain();
      g.gain.value = sp.att * (gainMul !== undefined ? gainMul : 1);
      if (typeof audioCtx.createStereoPanner === 'function') {
        var p = audioCtx.createStereoPanner();
        p.pan.value = sp.pan;
        g.connect(p);
        p.connect(sfxGain);
        if (sfxReverbSend) p.connect(sfxReverbSend);
      } else {
        g.connect(sfxGain);
        if (sfxReverbSend) g.connect(sfxReverbSend);
      }
      return g;
    }

    function makeSpatialDest(audioCtx, wx, wy, wz, maxDist, gainMul) {
      return makeSpatialDestFrom(audioCtx, wx, wy, wz, listener.x, listener.y, listener.z, listener.yaw, maxDist, gainMul);
    }

    function connectSfxOut(node, dest) {
      var target = dest || sfxGain;
      node.connect(target);
      if (target === sfxGain && sfxReverbSend) node.connect(sfxReverbSend);
    }

    // --- Core Synthesis Primitives ---
    function playNoise(audioCtx, o) {
      var buf = o.noise === 'brown' ? brownBuf : o.noise === 'pink' ? pinkBuf : whiteBuf;
      if (!buf) return;
      var now = audioCtx.currentTime + (o.delay || 0);
      var dur = o.duration || 0.1;
      var src = audioCtx.createBufferSource();
      src.buffer = buf;
      var maxOff = Math.max(0, buf.duration - dur - 0.05);
      var off = maxOff > 0 ? Math.random() * maxOff : 0;

      var flt = audioCtx.createBiquadFilter();
      flt.type = o.filterType || 'bandpass';
      flt.frequency.setValueAtTime(Math.max(25, o.freqStart || 1000), now);
      if (o.freqEnd && o.freqEnd !== o.freqStart) {
        flt.frequency.exponentialRampToValueAtTime(Math.max(25, o.freqEnd), now + dur);
      }
      if (o.q !== undefined) flt.Q.setValueAtTime(o.q, now);

      var g = audioCtx.createGain();
      var peak = o.gain !== undefined ? o.gain : 0.22;
      var atk = o.attack !== undefined ? o.attack : 0.005;
      g.gain.setValueAtTime(0.0001, now);
      g.gain.linearRampToValueAtTime(peak, now + atk);
      g.gain.exponentialRampToValueAtTime(0.0001, now + dur);

      src.connect(flt);
      flt.connect(g);
      connectSfxOut(g, o.dest);
      src.start(now, off, dur + 0.02);
      src.stop(now + dur + 0.03);
    }

    function playTone(audioCtx, o) {
      var now = audioCtx.currentTime + (o.delay || 0);
      var dur = o.duration || 0.1;
      var osc = audioCtx.createOscillator();
      osc.type = o.type || 'sine';
      osc.frequency.setValueAtTime(Math.max(20, o.freqStart || 220), now);
      if (o.freqEnd && o.freqEnd !== o.freqStart) {
        osc.frequency.exponentialRampToValueAtTime(Math.max(20, o.freqEnd), now + dur);
      }

      var g = audioCtx.createGain();
      var peak = o.gain !== undefined ? o.gain : 0.2;
      var atk = o.attack !== undefined ? o.attack : 0.005;
      g.gain.setValueAtTime(0.0001, now);
      g.gain.linearRampToValueAtTime(peak, now + atk);
      g.gain.exponentialRampToValueAtTime(0.0001, now + dur);

      if (o.filterFreq) {
        var f = audioCtx.createBiquadFilter();
        f.type = o.filterType || 'lowpass';
        f.frequency.setValueAtTime(Math.max(30, o.filterFreq), now);
        if (o.filterEnd) f.frequency.exponentialRampToValueAtTime(Math.max(30, o.filterEnd), now + dur);
        if (o.q !== undefined) f.Q.setValueAtTime(o.q, now);
        osc.connect(f);
        f.connect(g);
      } else {
        osc.connect(g);
      }

      if (o.vibRate && o.vibDepth) {
        var lfo = audioCtx.createOscillator();
        var lg = audioCtx.createGain();
        lfo.frequency.value = o.vibRate;
        lg.gain.value = o.vibDepth;
        lfo.connect(lg);
        lg.connect(osc.frequency);
        lfo.start(now);
        lfo.stop(now + dur + 0.03);
      }

      connectSfxOut(g, o.dest);
      osc.start(now);
      osc.stop(now + dur + 0.03);
    }

    // Warm organic formant vocalization helper (soft glottal + filtered pink breath + strict warmth LPF)
    function playFormant(audioCtx, o) {
      var now = audioCtx.currentTime + (o.delay || 0);
      var dur = o.duration || 0.3;
      var osc = audioCtx.createOscillator();
      // Always prefer warm triangle/sine over harsh aliasing sawtooth/square in procedural fallback
      osc.type = (o.wave === 'sine') ? 'sine' : 'triangle';
      osc.frequency.setValueAtTime(Math.max(28, o.f0), now);
      if (o.f0End && o.f0End !== o.f0) {
        osc.frequency.exponentialRampToValueAtTime(Math.max(28, o.f0End), now + dur);
      }
      if (o.vibRate && o.vibDepth) {
        var lfo = audioCtx.createOscillator();
        var lg = audioCtx.createGain();
        lfo.frequency.value = o.vibRate;
        lg.gain.value = o.vibDepth * 0.65;
        lfo.connect(lg);
        lg.connect(osc.frequency);
        lfo.start(now);
        lfo.stop(now + dur + 0.04);
      }

      var b1 = audioCtx.createBiquadFilter();
      b1.type = 'bandpass';
      b1.frequency.setValueAtTime(o.f1 || 460, now);
      b1.frequency.exponentialRampToValueAtTime(Math.max(60, (o.f1 || 460) * (o.fShift || 0.86)), now + dur);
      b1.Q.value = o.q1 || 3.2;

      var b2 = audioCtx.createBiquadFilter();
      b2.type = 'bandpass';
      b2.frequency.setValueAtTime(o.f2 || 1080, now);
      b2.frequency.exponentialRampToValueAtTime(Math.max(120, (o.f2 || 1080) * (o.fShift || 0.88)), now + dur);
      b2.Q.value = o.q2 || 3.8;

      var warmthLp = audioCtx.createBiquadFilter();
      warmthLp.type = 'lowpass';
      warmthLp.frequency.setValueAtTime(Math.min(2400, o.lpCap || 1750), now);
      warmthLp.Q.value = 0.707;

      var g = audioCtx.createGain();
      var peak = o.gain !== undefined ? o.gain : 0.24;
      var atk = o.attack !== undefined ? o.attack : 0.028;
      g.gain.setValueAtTime(0.0001, now);
      g.gain.linearRampToValueAtTime(peak, now + atk);
      g.gain.exponentialRampToValueAtTime(peak * 0.55, now + dur * 0.55);
      g.gain.exponentialRampToValueAtTime(0.0001, now + dur);

      osc.connect(b1);
      osc.connect(b2);
      b1.connect(warmthLp);
      b2.connect(warmthLp);
      warmthLp.connect(g);
      connectSfxOut(g, o.dest);
      osc.start(now);
      osc.stop(now + dur + 0.04);

      if (pinkBuf && o.breath !== false) {
        playNoise(audioCtx, {
          noise: 'pink', filterType: 'bandpass',
          freqStart: Math.min(1400, (o.f1 || 480) * 1.15),
          freqEnd: Math.min(1100, (o.f1 || 480) * 0.85),
          q: 1.5, duration: dur * 0.9, delay: o.delay || 0,
          attack: atk, gain: peak * 0.30, dest: o.dest
        });
      }
    }

    // --- Granular Material Foley (Real MP3 samples with procedural fallback) ---
    function resolveMaterialClip(mat, mode) {
      if (mat === 'grass') return { group: 'grass', pitch: 1.0, gain: 0.90 };
      if (mat === 'dirt') return { group: 'grass', pitch: 0.89, gain: 0.92 };
      if (mat === 'leaves') return { group: 'grass', pitch: 1.24, gain: 0.72 };
      if (mat === 'stone' || mat === 'netherrack') return { group: 'stone', pitch: mat === 'netherrack' ? 0.84 : 1.0, gain: 0.92 };
      if (mat === 'metal') return { group: 'stone', pitch: 1.18, gain: 0.88 };
      if (mat === 'wood') return { group: 'wood', pitch: 1.0, gain: 0.92 };
      if (mat === 'sand') return { group: 'sand', pitch: 1.0, gain: 0.88 };
      if (mat === 'gravel') return { group: 'gravel', pitch: 1.0, gain: 0.92 };
      if (mat === 'snow') return { group: 'snow', pitch: 1.0, gain: 0.86 };
      if (mat === 'wool') return { group: 'snow', pitch: 0.78, gain: 0.68 };
      if (mat === 'glass') {
        return mode === 'break'
          ? { group: 'glass_break', pitch: 1.0, gain: 0.96 }
          : { group: 'stone', pitch: 1.38, gain: 0.62 };
      }
      if (mat === 'amethyst') return { group: 'amethyst_chime', pitch: mode === 'step' ? 1.08 : 1.0, gain: mode === 'step' ? 0.65 : 0.92 };
      if (mat === 'sculk') return { group: 'sculk_step', pitch: 1.0, gain: 0.90 };
      if (mat === 'water') {
        return (mode === 'step' || mode === 'dig')
          ? { group: 'swim', pitch: 1.0, gain: 0.82 }
          : { group: 'water_splash', pitch: 1.0, gain: 0.88 };
      }
      return null;
    }

    function triggerMaterial(material, mode, dest) {
      var audioCtx = readySfx();
      if (!audioCtx) return;
      var mat = normMat(material);
      if (mat === 'fire') {
        if (mode === 'break') { playFireExtinguish(dest); return; }
        playCampfireCrackle(dest);
        return;
      }
      var modeGain = mode === 'step' ? 0.58 : mode === 'dig' ? 0.78 : mode === 'place' ? 0.92 : 1.05;
      var modePitch = mode === 'step' ? 1.02 : mode === 'dig' ? 1.06 : mode === 'place' ? 0.86 : 0.96;

      var resolved = resolveMaterialClip(mat, mode);
      if (resolved && playSampleBuffer(audioCtx, resolved.group, {
        gain: resolved.gain * modeGain,
        pitch: resolved.pitch * modePitch,
        dest: dest
      })) {
        if (mat === 'metal' && (mode === 'break' || mode === 'place')) {
          try {
            var mp = rand(0.92, 1.08);
            playTone(audioCtx, { type: 'sine', freqStart: 1280 * mp, freqEnd: 1180 * mp, duration: 0.14, gain: 0.09 * modeGain, dest: dest });
          } catch (_) {}
        }
        return;
      }

      if (!reserveVoiceSlot(audioCtx, 0.22, mat, false)) return;

      var sp = MAT_FOLEY[mat] || MAT_FOLEY.stone;
      var pitch = rand(0.88, 1.14);
      var scale = mode === 'step' ? 0.60 : mode === 'dig' ? 0.84 : mode === 'place' ? 0.96 : 1.18;
      var durMul = mode === 'step' ? 0.78 : mode === 'dig' ? 0.86 : mode === 'place' ? 0.92 : 1.16;
      var grains = mode === 'break' ? sp[10] : mode === 'step' ? 1 : Math.min(2, sp[10]);

      try {
        for (var i = 0; i < grains; i++) {
          var gp = pitch * rand(0.90, 1.12);
          var dl = i * rand(0.014, 0.028);
          playNoise(audioCtx, {
            noise: sp[0], filterType: sp[1],
            freqStart: sp[2] * gp, freqEnd: sp[3] * gp, q: sp[4],
            duration: (0.078 * durMul) / (1 + i * 0.12),
            delay: dl, gain: sp[5] * scale * (i === 0 ? 1 : 0.65), dest: dest
          });
        }
        playTone(audioCtx, {
          type: sp[6],
          freqStart: sp[7] * pitch * (mode === 'place' ? 0.85 : 1),
          freqEnd: sp[8] * pitch,
          duration: 0.068 * durMul, gain: sp[9] * scale, dest: dest
        });
        if (mat === 'glass' && mode === 'break') {
          for (var s = 0; s < 3; s++) {
            playTone(audioCtx, {
              type: 'triangle', freqStart: rand(1900, 3800), freqEnd: rand(950, 1600),
              duration: rand(0.06, 0.12), delay: s * 0.022, gain: 0.14 * scale, dest: dest
            });
          }
        } else if (mat === 'amethyst') {
          playTone(audioCtx, {
            type: 'sine', freqStart: 1174.66 * pitch, freqEnd: 1178 * pitch,
            duration: 0.42, gain: 0.16 * scale, dest: dest
          });
          playTone(audioCtx, {
            type: 'sine', freqStart: 1760 * pitch, freqEnd: 1764 * pitch,
            duration: 0.34, delay: 0.03, gain: 0.11 * scale, dest: dest
          });
        } else if (mat === 'metal' && (mode === 'break' || mode === 'place')) {
          playTone(audioCtx, {
            type: 'sine', freqStart: 1240 * pitch, freqEnd: 1180 * pitch,
            duration: 0.18, gain: 0.12 * scale, dest: dest
          });
        }
      } catch (_) {}
    }

    function playStep(mat, dest) { triggerMaterial(mat, 'step', dest); }
    function playDig(mat, dest) { triggerMaterial(mat, 'dig', dest); }
    function playBreak(mat, dest) { triggerMaterial(mat, 'break', dest); }
    function playPlace(mat, dest) { triggerMaterial(mat, 'place', dest); }

    // --- Core, v3 & v4 Gameplay SFX (Sample-first with warm physical procedural fallback) ---
    function playPickup(dest) {
      var c = readySfx(); if (!c) return;
      if (playSampleBuffer(c, 'pickup', { gain: 0.82, jitterMin: 0.92, jitterMax: 1.10, dest: dest })) return;
      try {
        var b = rand(340, 410);
        playTone(c, { type: 'sine', freqStart: b, freqEnd: b * 2.05, duration: 0.036, attack: 0.003, gain: 0.20, dest: dest });
      } catch (_) {}
    }

    function playHurt(dest) {
      var c = readySfx(); if (!c) return;
      if (playSampleBuffer(c, 'hurt', { gain: 0.92, dest: dest })) return;
      try {
        var p = rand(0.92, 1.08);
        playTone(c, { type: 'triangle', freqStart: 148 * p, freqEnd: 56 * p, duration: 0.12, filterFreq: 480, gain: 0.28, dest: dest });
        playNoise(c, { noise: 'pink', filterType: 'bandpass', freqStart: 880 * p, freqEnd: 340 * p, q: 1.4, duration: 0.095, gain: 0.24, dest: dest });
      } catch (_) {}
    }

    function playHit(dest) {
      var c = readySfx(); if (!c) return;
      if (playSampleBuffer(c, 'hit_flesh', { gain: 0.90, dest: dest })) return;
      try {
        var p = rand(0.92, 1.08);
        playTone(c, { type: 'triangle', freqStart: 185 * p, freqEnd: 62 * p, duration: 0.095, filterFreq: 680, gain: 0.30, dest: dest });
        playNoise(c, { noise: 'pink', filterType: 'bandpass', freqStart: 1120 * p, freqEnd: 460 * p, q: 1.3, duration: 0.068, gain: 0.22, dest: dest });
      } catch (_) {}
    }

    function playBreakTool(dest) {
      var c = readySfx(); if (!c) return;
      // Crisp dry wooden snap + subtle dull metallic clink
      if (playSampleBuffer(c, 'wood', { gain: 0.78, pitch: 1.32, dest: dest })) {
        playSampleBuffer(c, 'iron_golem_hit', { gain: 0.36, pitch: 1.48, maxDuration: 0.14, delay: 0.018, dest: dest });
        return;
      }
      try {
        var p = rand(0.92, 1.08);
        playNoise(c, { noise: 'pink', filterType: 'bandpass', freqStart: 1450 * p, freqEnd: 580 * p, q: 1.8, duration: 0.065, attack: 0.002, gain: 0.26, dest: dest });
        playTone(c, { type: 'triangle', freqStart: 280 * p, freqEnd: 115 * p, duration: 0.065, attack: 0.002, gain: 0.24, dest: dest });
        playTone(c, { type: 'sine', freqStart: 1180 * p, freqEnd: 960 * p, duration: 0.11, delay: 0.015, attack: 0.002, gain: 0.11, dest: dest });
      } catch (_) {}
    }

    function playSwing(dest) {
      var c = readySfx(); if (!c) return;
      if (playSampleBuffer(c, 'swing', { gain: 0.72, dest: dest })) return;
      try {
        var p = rand(0.92, 1.08);
        playNoise(c, { noise: 'white', filterType: 'bandpass', freqStart: 420 * p, freqEnd: 1850 * p, q: 1.5, duration: 0.14, attack: 0.015, gain: 0.18, dest: dest });
      } catch (_) {}
    }

    function playArrowHit(dest) {
      var c = readySfx(); if (!c) return;
      if (playSampleBuffer(c, 'arrow_hit', { gain: 0.88, dest: dest })) return;
      try {
        var p = rand(0.92, 1.08);
        playTone(c, { type: 'triangle', freqStart: 240 * p, freqEnd: 110 * p, duration: 0.08, attack: 0.002, gain: 0.26, dest: dest });
        playNoise(c, { noise: 'pink', filterType: 'bandpass', freqStart: 1600 * p, freqEnd: 680 * p, q: 2.0, duration: 0.06, gain: 0.18, dest: dest });
      } catch (_) {}
    }

    function playMobHurt(mobType, destOrX, wy, wz) {
      if (typeof mobType === 'string' && MOB_VOICES[mobType]) {
        if (typeof destOrX === 'number' && isFinite(destOrX)) {
          playMobSound(mobType, 'hurt', destOrX, wy, wz);
        } else {
          playMobSound(mobType, 'hurt');
        }
        return;
      }
      playHit(typeof destOrX === 'object' ? destOrX : undefined);
    }

    function playMobAmbient(mobType, wx, wy, wz) {
      if (typeof mobType === 'string' && MOB_VOICES[mobType]) {
        playMobSound(mobType, 'idle', wx, wy, wz);
        return;
      }
      playMobSound('pig', 'idle', wx, wy, wz);
    }

    function playMobDeath(mobType, wx, wy, wz) {
      if (typeof mobType === 'string' && MOB_VOICES[mobType]) {
        playMobSound(mobType, 'death', wx, wy, wz);
        return;
      }
      playMobSound('zombie', 'death', wx, wy, wz);
    }

    function playCrit(dest) {
      var c = readySfx(); if (!c) return;
      if (playSampleBuffer(c, 'hit_crit', { gain: 0.96, dest: dest })) return;
      try {
        var p = rand(0.94, 1.07);
        playTone(c, { type: 'triangle', freqStart: 225 * p, freqEnd: 58 * p, duration: 0.12, attack: 0.002, filterFreq: 720, gain: 0.32, dest: dest });
        playNoise(c, { noise: 'pink', filterType: 'bandpass', freqStart: 1650 * p, freqEnd: 580 * p, q: 1.5, duration: 0.08, gain: 0.24, dest: dest });
        playTone(c, { type: 'sine', freqStart: 1175 * p, freqEnd: 1175 * p, duration: 0.065, delay: 0.006, attack: 0.002, gain: 0.11, dest: dest });
      } catch (_) {}
    }

    function playShieldBlock(dest) {
      var c = readySfx(); if (!c) return;
      if (playSampleBuffer(c, 'shield_block', { gain: 0.95, dest: dest })) return;
      try {
        var p = rand(0.94, 1.08);
        playTone(c, { type: 'triangle', freqStart: 165 * p, freqEnd: 78 * p, duration: 0.15, attack: 0.002, gain: 0.36, dest: dest });
        playTone(c, { type: 'sine', freqStart: 880 * p, freqEnd: 790 * p, duration: 0.24, attack: 0.002, gain: 0.16, dest: dest });
        playTone(c, { type: 'sine', freqStart: 1420 * p, freqEnd: 1310 * p, duration: 0.18, attack: 0.002, gain: 0.10, dest: dest });
        playNoise(c, { noise: 'pink', filterType: 'bandpass', freqStart: 920 * p, freqEnd: 380 * p, q: 1.8, duration: 0.09, gain: 0.22, dest: dest });
      } catch (_) {}
    }

    function playEatCrunch(dest) {
      var c = readySfx(); if (!c) return;
      if (playSampleBuffer(c, 'eat', { gain: 0.72, pitch: 1.12, maxDuration: 0.14, dest: dest })) return;
      try {
        var p = rand(0.86, 1.18);
        playNoise(c, { noise: 'white', filterType: 'bandpass', freqStart: 1180 * p, freqEnd: 1920 * p, q: 1.9, duration: 0.06, gain: 0.20, dest: dest });
        playTone(c, { type: 'triangle', freqStart: 175 * p, freqEnd: 92 * p, duration: 0.048, gain: 0.12, dest: dest });
      } catch (_) {}
    }

    function playEat(dest) {
      var c = readySfx(); if (!c) return;
      if (playSampleBuffer(c, 'eat', { gain: 0.85, dest: dest })) return;
      try {
        for (var i = 0; i < 3; i++) {
          var p = rand(0.88, 1.15), d = i * 0.075;
          playNoise(c, { noise: 'white', filterType: 'bandpass', freqStart: 1120 * p, freqEnd: 1800 * p, q: 1.8, duration: 0.055, delay: d, gain: 0.18, dest: dest });
          playTone(c, { type: 'triangle', freqStart: 162 * p, freqEnd: 94 * p, duration: 0.045, delay: d, gain: 0.10, dest: dest });
        }
      } catch (_) {}
    }

    function playBurp(dest) {
      var c = readySfx(); if (!c) return;
      if (playSampleBuffer(c, 'burp', { gain: 0.86, dest: dest })) return;
      try {
        var p = rand(0.92, 1.08);
        playFormant(c, { f0: 94 * p, f0End: 68 * p, f1: 360 * p, f2: 780 * p, fShift: 0.72, duration: 0.34, wave: 'sawtooth', vibRate: 26, vibDepth: 12, gain: 0.24, dest: dest });
      } catch (_) {}
    }

    function playSplash(dest) {
      var c = readySfx(); if (!c) return;
      if (playSampleBuffer(c, 'water_splash', { gain: 0.88, dest: dest })) return;
      try {
        var p = rand(0.9, 1.1);
        playNoise(c, { noise: 'pink', filterType: 'bandpass', freqStart: 320 * p, freqEnd: 1380 * p, q: 1.1, duration: 0.18, gain: 0.30, dest: dest });
        playNoise(c, { noise: 'white', filterType: 'bandpass', freqStart: 1620 * p, freqEnd: 520 * p, q: 1.5, duration: 0.24, delay: 0.05, gain: 0.22, dest: dest });
        for (var b = 0; b < 3; b++) {
          var bf = rand(360, 740);
          playTone(c, { type: 'sine', freqStart: bf, freqEnd: bf * 1.9, duration: 0.065, delay: 0.03 + b * 0.045, gain: 0.09, dest: dest });
        }
      } catch (_) {}
    }

    function playSwim(dest) {
      var c = readySfx(); if (!c) return;
      if (playSampleBuffer(c, 'swim', { gain: 0.78, dest: dest })) return;
      playBoatPaddle(dest);
    }

    function playClick(dest) {
      var c = readySfx(); if (!c) return;
      if (playSampleBuffer(c, 'ui_click', { gain: 0.72, jitterMin: 0.97, jitterMax: 1.03, dest: dest })) return;
      try {
        playTone(c, { type: 'triangle', freqStart: 780, freqEnd: 520, duration: 0.019, attack: 0.002, filterFreq: 1900, gain: 0.12, dest: dest });
        playNoise(c, { noise: 'pink', filterType: 'bandpass', freqStart: 1480, freqEnd: 920, q: 1.8, duration: 0.016, attack: 0.002, gain: 0.10, dest: dest });
      } catch (_) {}
    }

    function playRedstoneClick(high, dest) {
      var c = readySfx(); if (!c) return;
      if (playSampleBuffer(c, 'ui_click', { gain: 0.78, pitch: high ? 1.18 : 0.88, jitterMin: 0.97, jitterMax: 1.03, dest: dest })) return;
      try {
        var m = high ? 1.20 : 0.88;
        playTone(c, { type: 'triangle', freqStart: 920 * m, freqEnd: 580 * m, duration: 0.020, attack: 0.002, filterFreq: 2100, gain: 0.13, dest: dest });
        playNoise(c, { noise: 'pink', filterType: 'bandpass', freqStart: 1850 * m, freqEnd: 1050 * m, q: 2.0, duration: 0.018, attack: 0.002, gain: 0.10, dest: dest });
      } catch (_) {}
    }

    function playHoeTill(dest) {
      var c = readySfx(); if (!c) return;
      try {
        var p = rand(0.9, 1.12);
        playNoise(c, { noise: 'pink', filterType: 'bandpass', freqStart: 780 * p, freqEnd: 340 * p, q: 1.5, duration: 0.12, gain: 0.25, dest: dest });
        playTone(c, { type: 'triangle', freqStart: 165 * p, freqEnd: 74 * p, duration: 0.09, gain: 0.18, dest: dest });
      } catch (_) {}
    }

    function playBoatPaddle(dest) {
      var c = readySfx(); if (!c) return;
      try {
        var p = rand(0.88, 1.12);
        playNoise(c, { noise: 'pink', filterType: 'bandpass', freqStart: 360 * p, freqEnd: 920 * p, q: 1.6, duration: 0.19, attack: 0.025, gain: 0.20, dest: dest });
        playTone(c, { type: 'sine', freqStart: 220 * p, freqEnd: 145 * p, duration: 0.12, attack: 0.015, gain: 0.08, dest: dest });
      } catch (_) {}
    }

    function playChestOpen(isOpen, dest) {
      var c = readySfx(); if (!c) return;
      var open = isOpen !== false;
      if (playSampleBuffer(c, open ? 'chest_open' : 'chest_close', { gain: 0.88, dest: dest })) return;
      try {
        playTone(c, { type: 'triangle', freqStart: open ? 175 : 260, freqEnd: open ? 290 : 145, duration: 0.22, attack: 0.015, filterFreq: 720, gain: 0.16, dest: dest });
        playTone(c, { type: 'triangle', freqStart: open ? 210 : 175, freqEnd: open ? 130 : 88, duration: 0.08, delay: open ? 0.01 : 0.15, filterFreq: 680, gain: 0.22, dest: dest });
        playNoise(c, { noise: 'pink', filterType: 'bandpass', freqStart: 540, freqEnd: 320, q: 2.0, duration: 0.16, gain: 0.12, dest: dest });
      } catch (_) {}
    }

    function playEnchant(dest) {
      var c = readySfx(); if (!c) return;
      try {
        var notes = [659.25, 783.99, 987.77, 1318.5, 1567.98];
        for (var i = 0; i < notes.length; i++) {
          playTone(c, { type: 'sine', freqStart: notes[i], freqEnd: notes[i] * 1.015, duration: 0.45, delay: i * 0.055, attack: 0.008, gain: 0.15, dest: dest });
          playTone(c, { type: 'triangle', freqStart: notes[i] * 2, freqEnd: notes[i] * 2, duration: 0.30, delay: i * 0.055 + 0.01, attack: 0.006, gain: 0.06, dest: dest });
        }
        playNoise(c, { noise: 'white', filterType: 'bandpass', freqStart: 3200, freqEnd: 5600, q: 2.5, duration: 0.45, attack: 0.06, gain: 0.08, dest: dest });
      } catch (_) {}
    }

    function playVillagerTrade(accepted, dest) {
      var c = readySfx(); if (!c) return;
      var ok = accepted !== false;
      if (playSampleBuffer(c, ok ? 'villager_trade' : 'villager_hmm', {
        gain: 0.88, pitch: ok ? 1.0 : 0.86, dest: dest
      })) return;
      try {
        playFormant(c, {
          f0: ok ? 162 : 178, f0End: ok ? 218 : 124, f1: 490, f2: 1320,
          duration: ok ? 0.26 : 0.32, wave: 'sawtooth', gain: 0.22, dest: dest
        });
        if (ok) {
          playTone(c, { type: 'sine', freqStart: 1046.5, freqEnd: 1318.5, duration: 0.16, delay: 0.08, attack: 0.004, gain: 0.14, dest: dest });
        }
      } catch (_) {}
    }

    function playBreedHearts(dest) {
      var c = readySfx(); if (!c) return;
      try {
        playTone(c, { type: 'sine', freqStart: 587.33, freqEnd: 783.99, duration: 0.16, attack: 0.005, gain: 0.16, dest: dest });
        playTone(c, { type: 'sine', freqStart: 880, freqEnd: 1174.66, duration: 0.22, delay: 0.09, attack: 0.005, gain: 0.16, dest: dest });
      } catch (_) {}
    }

    function playFuse(dest) {
      var c = readySfx(); if (!c) return;
      if (playSampleBuffer(c, 'creeper_fuse', { gain: 0.90, dest: dest })) return;
      if (!whiteBuf) return;
      try {
        var now = c.currentTime, dur = 0.75;
        var src = c.createBufferSource(); src.buffer = whiteBuf;
        var bp = c.createBiquadFilter();
        bp.type = 'bandpass'; bp.frequency.setValueAtTime(2400, now);
        bp.frequency.exponentialRampToValueAtTime(4600, now + dur); bp.Q.value = 1.4;
        var g = c.createGain();
        g.gain.setValueAtTime(0.001, now); g.gain.linearRampToValueAtTime(0.28, now + 0.06);
        g.gain.setValueAtTime(0.25, now + dur * 0.65); g.gain.exponentialRampToValueAtTime(0.001, now + dur);
        var lfo = c.createOscillator(), lg = c.createGain();
        lfo.frequency.value = 34; lg.gain.value = 0.07; lfo.connect(lg); lg.connect(g.gain);
        src.connect(bp); bp.connect(g); connectSfxOut(g, dest);
        src.start(now, 0, dur + 0.05); src.stop(now + dur + 0.06);
        lfo.start(now); lfo.stop(now + dur + 0.06);
      } catch (_) {}
    }

    function playExplosion(dest) {
      var c = readySfx(); if (!c) return;
      if (playSampleBuffer(c, 'explode', { gain: 1.0, dest: dest })) return;
      try {
        playTone(c, { type: 'sine', freqStart: 118, freqEnd: 24, duration: 0.85, attack: 0.004, gain: 0.56, dest: dest });
        playTone(c, { type: 'triangle', freqStart: 78, freqEnd: 20, duration: 0.65, attack: 0.006, gain: 0.34, dest: dest });
        playNoise(c, { noise: 'brown', filterType: 'lowpass', freqStart: 950, freqEnd: 95, q: 0.9, duration: 1.25, attack: 0.008, gain: 0.56, dest: dest });
        playNoise(c, { noise: 'white', filterType: 'bandpass', freqStart: 1400, freqEnd: 260, q: 0.7, duration: 0.24, attack: 0.003, gain: 0.36, dest: dest });
      } catch (_) {}
    }

    function playCrystalBreak(dest) {
      var c = readySfx(); if (!c) return;
      try {
        playExplosion(dest);
        for (var i = 0; i < 5; i++) {
          playTone(c, { type: 'triangle', freqStart: rand(1800, 4200), freqEnd: rand(750, 1500), duration: rand(0.14, 0.28), delay: i * 0.025, gain: 0.16, dest: dest });
        }
      } catch (_) {}
    }

    function playEndPortalOpen(dest) {
      var c = readySfx(); if (!c) return;
      try {
        var chord = [110, 164.81, 220, 277.18, 329.63, 440];
        for (var i = 0; i < chord.length; i++) {
          playTone(c, { type: i < 2 ? 'sawtooth' : 'triangle', freqStart: chord[i] * 0.96, freqEnd: chord[i], duration: 1.8, delay: i * 0.07, attack: 0.18, filterFreq: 1600, gain: 0.14, dest: dest });
        }
        playNoise(c, { noise: 'pink', filterType: 'bandpass', freqStart: 240, freqEnd: 1850, q: 2.2, duration: 1.6, attack: 0.3, gain: 0.18, dest: dest });
      } catch (_) {}
    }

    function playDragonRoar(dest) {
      var c = readySfx(); if (!c) return;
      try {
        var p = rand(0.92, 1.08);
        playFormant(c, { f0: 72 * p, f0End: 46 * p, f1: 230 * p, f2: 640 * p, fShift: 0.72, duration: 1.35, wave: 'sawtooth', vibRate: 11, vibDepth: 10, attack: 0.08, gain: 0.44, dest: dest });
        playFormant(c, { f0: 142 * p, f0End: 88 * p, f1: 480 * p, f2: 1280 * p, fShift: 0.76, duration: 1.15, delay: 0.04, wave: 'sawtooth', vibRate: 16, vibDepth: 16, attack: 0.06, gain: 0.24, dest: dest });
        playNoise(c, { noise: 'brown', filterType: 'bandpass', freqStart: 540 * p, freqEnd: 160 * p, q: 1.1, duration: 1.25, attack: 0.08, gain: 0.32, dest: dest });
      } catch (_) {}
    }

    function playDragonWing(dest) {
      var c = readySfx(); if (!c) return;
      try {
        var p = rand(0.9, 1.12);
        playNoise(c, { noise: 'brown', filterType: 'lowpass', freqStart: 420 * p, freqEnd: 110 * p, q: 1.2, duration: 0.42, attack: 0.04, gain: 0.34, dest: dest });
        playTone(c, { type: 'sine', freqStart: 88 * p, freqEnd: 38 * p, duration: 0.32, attack: 0.02, gain: 0.24, dest: dest });
      } catch (_) {}
    }

    function playDragonDeath(dest) {
      var c = readySfx(); if (!c) return;
      try {
        playDragonRoar(dest);
        playTone(c, { type: 'sawtooth', freqStart: 95, freqEnd: 28, duration: 2.4, attack: 0.1, filterFreq: 750, gain: 0.34, dest: dest });
        var chime = [523.25, 659.25, 783.99, 1046.5, 1318.5, 1567.98];
        for (var i = 0; i < chime.length; i++) {
          playTone(c, { type: 'sine', freqStart: chime[i], freqEnd: chime[i] * 1.02, duration: 1.4, delay: 0.45 + i * 0.14, attack: 0.05, gain: 0.14, dest: dest });
        }
        playNoise(c, { noise: 'white', filterType: 'bandpass', freqStart: 1800, freqEnd: 260, q: 0.9, duration: 2.1, delay: 0.35, attack: 0.15, gain: 0.28, dest: dest });
      } catch (_) {}
    }

    function playBowDraw(dest) {
      var c = readySfx(); if (!c) return;
      if (!canTriggerVoice(c, 'bow_draw', 0.050)) return;
      if (!reserveVoiceSlot(c, 0.24, 'bow_draw', false)) return;
      try {
        var p = rand(0.94, 1.07);
        // Wooden bow limbs flexing + taut bowstring pull
        playTone(c, { type: 'triangle', freqStart: 145 * p, freqEnd: 235 * p, duration: 0.19, attack: 0.025, filterFreq: 860, gain: 0.14, dest: dest });
        playNoise(c, { noise: 'pink', filterType: 'bandpass', freqStart: 920 * p, freqEnd: 1850 * p, q: 2.6, duration: 0.18, attack: 0.02, gain: 0.11, dest: dest });
      } catch (_) {}
    }

    function playBow(dest) {
      var c = readySfx(); if (!c) return;
      if (playSampleBuffer(c, 'bow_shoot', { gain: 0.88, dest: dest })) return;
      try {
        var p = rand(0.93, 1.08);
        playTone(c, { type: 'triangle', freqStart: 255 * p, freqEnd: 125 * p, duration: 0.13, attack: 0.003, gain: 0.24, dest: dest });
        playNoise(c, { noise: 'white', filterType: 'bandpass', freqStart: 2100 * p, freqEnd: 780 * p, q: 1.6, duration: 0.12, attack: 0.005, gain: 0.16, dest: dest });
      } catch (_) {}
    }

    function playBowRelease(dest) {
      var c = readySfx(); if (!c) return;
      if (playSampleBuffer(c, 'bow_shoot', { gain: 0.92, dest: dest })) return;
      try {
        var p = rand(0.92, 1.10);
        playTone(c, { type: 'triangle', freqStart: 320 * p, freqEnd: 128 * p, duration: 0.14, attack: 0.002, gain: 0.28, dest: dest });
        playTone(c, { type: 'sine', freqStart: 540 * p, freqEnd: 210 * p, duration: 0.075, attack: 0.002, gain: 0.12, dest: dest });
        playNoise(c, { noise: 'white', filterType: 'bandpass', freqStart: 2450 * p, freqEnd: 820 * p, q: 1.5, duration: 0.14, delay: 0.01, attack: 0.004, gain: 0.19, dest: dest });
      } catch (_) {}
    }

    function playXpOrb(dest, pitchMul) {
      var c = readySfx(); if (!c) return;
      var hasPitch = (typeof pitchMul === 'number' && isFinite(pitchMul) && pitchMul > 0);
      var pm = hasPitch ? Math.max(0.55, Math.min(2.2, pitchMul)) : 0;
      if (playSampleBuffer(c, 'xp_orb', hasPitch
        ? { gain: 0.80, pitch: pm, pitchJitter: false, dest: dest }
        : { gain: 0.80, jitterMin: 0.88, jitterMax: 1.18, dest: dest })) return;
      try {
        var base = 880 * (hasPitch ? pm : rand(0.88, 1.18));
        playTone(c, { type: 'sine', freqStart: base, freqEnd: base * 1.004, duration: 0.24, attack: 0.004, gain: 0.19, dest: dest });
        playTone(c, { type: 'sine', freqStart: base * 2.0, freqEnd: base * 2.0, duration: 0.14, delay: 0.006, attack: 0.004, gain: 0.06, dest: dest });
      } catch (_) {}
    }

    function playLevelUp(dest) {
      var c = readySfx(); if (!c) return;
      if (playSampleBuffer(c, 'level_up', { gain: 0.88, pitchJitter: false, dest: dest })) return;
      try {
        var notes = [523.25, 659.25, 783.99, 1046.50];
        for (var i = 0; i < notes.length; i++) {
          var d = i * 0.075, dur = i === 3 ? 0.42 : 0.22;
          playTone(c, { type: 'sine', freqStart: notes[i], freqEnd: notes[i] * 1.004, duration: dur, delay: d, attack: 0.008, filterFreq: 3200, gain: 0.20, dest: dest });
          playTone(c, { type: 'sine', freqStart: notes[i] * 2, freqEnd: notes[i] * 2, duration: dur * 0.7, delay: d + 0.01, attack: 0.006, gain: 0.06, dest: dest });
        }
      } catch (_) {}
    }

    function playDoor(isOpenOrDest, dest) {
      var isOpen = true;
      var target = dest;
      if (typeof isOpenOrDest === 'boolean') {
        isOpen = isOpenOrDest;
      } else if (isOpenOrDest !== undefined) {
        target = isOpenOrDest;
      }
      var c = readySfx(); if (!c) return;
      if (playSampleBuffer(c, 'door_open', {
        gain: isOpen ? 0.88 : 0.84,
        pitch: isOpen ? 1.02 : 0.84,
        dest: target
      })) return;
      try {
        var p = rand(0.93, 1.07) * (isOpen ? 1.04 : 0.84);
        playTone(c, { type: 'triangle', freqStart: 780 * p, freqEnd: 520 * p, duration: 0.022, attack: 0.002, filterFreq: 1600, gain: 0.13, dest: target });
        playTone(c, { type: 'triangle', freqStart: 185 * p, freqEnd: 112 * p, duration: 0.14, delay: 0.018, attack: 0.006, filterFreq: 720, gain: 0.25, dest: target });
        playNoise(c, { noise: 'pink', filterType: 'bandpass', freqStart: 580 * p, freqEnd: 320 * p, q: 2.0, duration: 0.11, delay: 0.015, gain: 0.16, dest: target });
      } catch (_) {}
    }

    function playDoorOpen(dest) { playDoor(true, dest); }
    function playDoorClose(dest) { playDoor(false, dest); }

    function playTrapdoor(isOpen, dest) {
      var open = isOpen !== false;
      var c = readySfx(); if (!c) return;
      if (playSampleBuffer(c, 'door_open', {
        gain: 0.78,
        pitch: open ? 1.24 : 1.06,
        maxDuration: 0.18,
        dest: dest
      })) return;
      try {
        var p = rand(0.94, 1.08) * (open ? 1.22 : 0.98);
        playTone(c, { type: 'triangle', freqStart: 280 * p, freqEnd: 155 * p, duration: 0.09, attack: 0.003, filterFreq: 980, gain: 0.22, dest: dest });
        playNoise(c, { noise: 'pink', filterType: 'bandpass', freqStart: 760 * p, freqEnd: 420 * p, q: 2.2, duration: 0.075, gain: 0.14, dest: dest });
      } catch (_) {}
    }

    function playFenceGate(isOpen, dest) {
      var open = isOpen !== false;
      var c = readySfx(); if (!c) return;
      if (playSampleBuffer(c, 'wood', {
        gain: 0.76,
        pitch: open ? 1.18 : 0.94,
        dest: dest
      })) return;
      try {
        var p = rand(0.94, 1.07) * (open ? 1.12 : 0.90);
        playTone(c, { type: 'triangle', freqStart: 225 * p, freqEnd: 138 * p, duration: 0.085, attack: 0.003, filterFreq: 880, gain: 0.21, dest: dest });
        playTone(c, { type: 'triangle', freqStart: 620 * p, freqEnd: 460 * p, duration: 0.025, delay: 0.02, attack: 0.002, gain: 0.11, dest: dest });
      } catch (_) {}
    }

    function playChestClose(dest) { playChestOpen(false, dest); }
    function playLeverClick(on, dest) { playRedstoneClick(on !== false, dest); }
    function playButtonClick(on, dest) { playRedstoneClick(on !== false, dest); }

    function playBucket(action, fluid, dest) {
      var c = readySfx(); if (!c) return;
      var act = (action === 'empty' || action === 'pour') ? 'empty' : 'fill';
      var isLava = (fluid === 'lava' || fluid === 'magma');
      var key = act === 'fill' ? 'bucket_fill' : 'bucket_empty';
      if (!canTriggerVoice(c, key, 0.055)) return;
      if (!reserveVoiceSlot(c, 0.28, key, false)) return;
      if (!isLava && playSampleBuffer(c, act === 'fill' ? 'swim' : 'water_splash', {
        gain: 0.80,
        pitch: act === 'fill' ? 1.16 : 0.94,
        maxDuration: 0.28,
        dest: dest
      })) {
        try {
          playTone(c, { type: 'sine', freqStart: act === 'fill' ? 920 : 760, freqEnd: act === 'fill' ? 1140 : 620, duration: 0.06, gain: 0.07, dest: dest });
        } catch (_) {}
        return;
      }
      try {
        var p = rand(0.92, 1.08);
        if (isLava) {
          // Viscous heavy molten lava glug + deep sub-rumble + faint iron bucket clink
          playNoise(c, { noise: 'brown', filterType: 'lowpass', freqStart: act === 'fill' ? 280 * p : 420 * p, freqEnd: act === 'fill' ? 460 * p : 180 * p, q: 1.5, duration: 0.28, attack: 0.02, gain: 0.28, dest: dest });
          playTone(c, { type: 'sine', freqStart: act === 'fill' ? 85 * p : 142 * p, freqEnd: act === 'fill' ? 155 * p : 74 * p, duration: 0.24, attack: 0.015, gain: 0.22, dest: dest });
          playTone(c, { type: 'triangle', freqStart: 780 * p, freqEnd: 680 * p, duration: 0.045, delay: 0.01, gain: 0.08, dest: dest });
        } else {
          // Crisp water scoop or pour + faint metallic pail resonance
          playNoise(c, { noise: 'pink', filterType: 'bandpass', freqStart: act === 'fill' ? 520 * p : 1420 * p, freqEnd: act === 'fill' ? 1580 * p : 540 * p, q: 1.6, duration: 0.22, attack: 0.01, gain: 0.24, dest: dest });
          playTone(c, { type: 'sine', freqStart: act === 'fill' ? 290 * p : 560 * p, freqEnd: act === 'fill' ? 620 * p : 260 * p, duration: 0.16, attack: 0.008, gain: 0.14, dest: dest });
          playTone(c, { type: 'sine', freqStart: 980 * p, freqEnd: 880 * p, duration: 0.055, delay: 0.01, gain: 0.07, dest: dest });
        }
      } catch (_) {}
    }

    function playBucketFill(fluid, dest) {
      if (fluid && typeof fluid === 'object') { playBucket('fill', 'water', fluid); return; }
      playBucket('fill', fluid || 'water', dest);
    }

    function playBucketEmpty(fluid, dest) {
      if (fluid && typeof fluid === 'object') { playBucket('empty', 'water', fluid); return; }
      playBucket('empty', fluid || 'water', dest);
    }

    function playFizz(dest) {
      var c = readySfx(); if (!c) return;
      if (!canTriggerVoice(c, 'fire_extinguish', 0.055)) return;
      if (!reserveVoiceSlot(c, 0.36, 'fire_extinguish', false)) return;
      try {
        var p = rand(0.90, 1.12);
        playNoise(c, { noise: 'white', filterType: 'bandpass', freqStart: 3600 * p, freqEnd: 1350 * p, q: 1.1, duration: 0.34, attack: 0.008, gain: 0.26, dest: dest });
        playNoise(c, { noise: 'white', filterType: 'highpass', freqStart: 2800 * p, freqEnd: 1800 * p, q: 0.7, duration: 0.24, delay: 0.04, attack: 0.01, gain: 0.14, dest: dest });
      } catch (_) {}
    }

    function playFireExtinguish(dest) { playFizz(dest); }

    function playPortal(dest) {
      var c = readySfx(); if (!c) return;
      if (playSampleBuffer(c, 'portal_travel', { gain: 0.90, jitterMin: 0.96, jitterMax: 1.04, dest: dest })) return;
      try {
        var now = c.currentTime, dur = 1.15;
        var lp = c.createBiquadFilter(); lp.type = 'lowpass';
        lp.frequency.setValueAtTime(220, now); lp.frequency.exponentialRampToValueAtTime(1150, now + dur * 0.45);
        lp.frequency.exponentialRampToValueAtTime(260, now + dur); lp.Q.value = 1.8;
        var e = c.createGain(); e.gain.setValueAtTime(0.0001, now); e.gain.linearRampToValueAtTime(0.22, now + 0.25); e.gain.exponentialRampToValueAtTime(0.0001, now + dur);
        var freqs = [110, 165.0, 220.4];
        for (var i = 0; i < freqs.length; i++) {
          var o = c.createOscillator(); o.type = i === 0 ? 'triangle' : 'sine';
          o.frequency.setValueAtTime(freqs[i], now);
          o.frequency.exponentialRampToValueAtTime(freqs[i] * (i === 1 ? 1.06 : 0.97), now + dur);
          o.connect(lp); o.start(now); o.stop(now + dur + 0.04);
        }
        lp.connect(e); connectSfxOut(e, dest);
        playNoise(c, { noise: 'pink', filterType: 'bandpass', freqStart: 320, freqEnd: 1100, q: 1.8, duration: 0.95, attack: 0.22, gain: 0.14, dest: dest });
      } catch (_) {}
    }

    function playFlint(dest) {
      var c = readySfx(); if (!c) return;
      if (!canTriggerVoice(c, 'fire_ignite', 0.045)) return;
      if (!reserveVoiceSlot(c, 0.22, 'fire_ignite', false)) return;
      try {
        var p = rand(0.92, 1.12);
        // Crisp metallic flint-and-steel strike + brief warm ignition flame whoosh
        playNoise(c, { noise: 'white', filterType: 'highpass', freqStart: 3200 * p, freqEnd: 2200 * p, q: 1.0, duration: 0.065, attack: 0.002, gain: 0.26, dest: dest });
        playTone(c, { type: 'triangle', freqStart: 2950 * p, freqEnd: 1700 * p, duration: 0.045, attack: 0.001, gain: 0.18, dest: dest });
        playTone(c, { type: 'sine', freqStart: 4200 * p, freqEnd: 2400 * p, duration: 0.055, delay: 0.015, attack: 0.002, gain: 0.12, dest: dest });
        playNoise(c, { noise: 'pink', filterType: 'bandpass', freqStart: 640 * p, freqEnd: 1480 * p, q: 1.2, duration: 0.15, delay: 0.03, attack: 0.018, gain: 0.14, dest: dest });
      } catch (_) {}
    }

    function playFireIgnite(dest) { playFlint(dest); }

    function playSleep(dest) {
      var c = readySfx(); if (!c) return;
      try {
        var notes = [392.00, 329.63, 261.63];
        for (var i = 0; i < notes.length; i++) {
          var d = i * 0.16;
          playTone(c, { type: 'sine', freqStart: notes[i], freqEnd: notes[i] * 0.995, duration: 0.85, delay: d, attack: 0.08, filterFreq: 1100, gain: 0.16, dest: dest });
          playTone(c, { type: 'triangle', freqStart: notes[i] * 0.5, freqEnd: notes[i] * 0.5, duration: 0.9, delay: d, attack: 0.1, filterFreq: 600, gain: 0.08, dest: dest });
        }
      } catch (_) {}
    }

    // --- Wave 2 Procedural SFX (17 methods) ---
    function resolveDestOrSpatial(audioCtx, wxOrDest, wy, wz, maxDist) {
      if (typeof wxOrDest === 'number' && isFinite(wxOrDest)) {
        return makeSpatialDest(audioCtx, wxOrDest, wy || 0, wz || 0, maxDist || 28, 1.0);
      }
      return wxOrDest || sfxGain;
    }

    function playAnvilUse(dest) {
      var c = readySfx(); if (!c) return;
      if (playSampleBuffer(c, 'anvil_use', { gain: 0.94, dest: dest })) return;
      try {
        var p = rand(0.95, 1.06);
        playTone(c, { type: 'triangle', freqStart: 150 * p, freqEnd: 78 * p, duration: 0.16, attack: 0.002, gain: 0.34, dest: dest });
        playTone(c, { type: 'sine', freqStart: 620 * p, freqEnd: 595 * p, duration: 0.55, attack: 0.002, gain: 0.24, dest: dest });
        playTone(c, { type: 'triangle', freqStart: 1180 * p, freqEnd: 1135 * p, duration: 0.42, attack: 0.002, gain: 0.18, dest: dest });
        playTone(c, { type: 'sine', freqStart: 1860 * p, freqEnd: 1810 * p, duration: 0.30, delay: 0.006, attack: 0.002, gain: 0.12, dest: dest });
        playNoise(c, { noise: 'white', filterType: 'bandpass', freqStart: 3200 * p, freqEnd: 1400 * p, q: 2.8, duration: 0.075, attack: 0.001, gain: 0.24, dest: dest });
      } catch (_) {}
    }

    function playBrewFinish(dest) {
      var c = readySfx(); if (!c) return;
      if (playSampleBuffer(c, 'brew_bubble', { gain: 0.88, dest: dest })) return;
      try {
        for (var i = 0; i < 5; i++) {
          var bf = 340 + i * 95 + rand(-25, 25);
          playTone(c, { type: 'sine', freqStart: bf, freqEnd: bf * 1.65, duration: 0.085, delay: i * 0.055, attack: 0.004, gain: 0.14, dest: dest });
        }
        playTone(c, { type: 'sine', freqStart: 1567.98, freqEnd: 1567.98 * 1.01, duration: 0.36, delay: 0.24, attack: 0.01, gain: 0.12, dest: dest });
        playTone(c, { type: 'triangle', freqStart: 2093.0, freqEnd: 2093.0, duration: 0.30, delay: 0.29, attack: 0.01, gain: 0.08, dest: dest });
        playNoise(c, { noise: 'pink', filterType: 'bandpass', freqStart: 1800, freqEnd: 3400, q: 2.0, duration: 0.26, delay: 0.08, attack: 0.03, gain: 0.10, dest: dest });
      } catch (_) {}
    }

    function playDrink(dest) {
      var c = readySfx(); if (!c) return;
      if (playSampleBuffer(c, 'drink', { gain: 0.84, dest: dest })) return;
      try {
        for (var i = 0; i < 3; i++) {
          var p = rand(0.90, 1.12), d = i * 0.095;
          playTone(c, { type: 'sine', freqStart: 185 * p, freqEnd: 375 * p, duration: 0.055, delay: d, attack: 0.006, gain: 0.19, dest: dest });
          playTone(c, { type: 'sine', freqStart: 360 * p, freqEnd: 205 * p, duration: 0.045, delay: d + 0.042, attack: 0.004, gain: 0.14, dest: dest });
          playNoise(c, { noise: 'pink', filterType: 'bandpass', freqStart: 620 * p, freqEnd: 1120 * p, q: 2.4, duration: 0.06, delay: d, gain: 0.13, dest: dest });
        }
      } catch (_) {}
    }

    function playPiston(extend, wxOrDest, wy, wz) {
      var c = readySfx(); if (!c) return;
      var dest = resolveDestOrSpatial(c, wxOrDest, wy, wz, 28);
      if (dest === null) return;
      try {
        var ext = extend !== false;
        var p = rand(0.94, 1.07);
        playNoise(c, {
          noise: 'brown', filterType: 'bandpass',
          freqStart: (ext ? 320 : 860) * p, freqEnd: (ext ? 960 : 250) * p, q: 1.7,
          duration: 0.19, attack: 0.008, gain: 0.30, dest: dest
        });
        playTone(c, {
          type: 'triangle',
          freqStart: (ext ? 185 : 145) * p, freqEnd: (ext ? 92 : 62) * p,
          duration: 0.13, attack: 0.004, gain: 0.28, dest: dest
        });
        playTone(c, {
          type: 'triangle',
          freqStart: (ext ? 640 : 520) * p, freqEnd: (ext ? 380 : 290) * p,
          duration: 0.032, delay: ext ? 0.14 : 0.01, attack: 0.002, filterFreq: 1400, gain: 0.14, dest: dest
        });
      } catch (_) {}
    }

    function playMinecartRoll(speed, wx, wy, wz) {
      var spd = typeof speed === 'number' && isFinite(speed) ? Math.abs(speed) : 0;
      if (spd < 0.2) return;
      var nowMs = Date.now();
      if (nowMs - lastMinecartRollMs < 115) return;
      lastMinecartRollMs = nowMs;
      var c = readySfx(); if (!c) return;
      var dest = resolveDestOrSpatial(c, wx, wy, wz, 28);
      if (dest === null) return;
      try {
        var k = clamp(spd / 12, 0.15, 1.0);
        var p = 0.85 + k * 0.45 + rand(-0.04, 0.04);
        playNoise(c, {
          noise: 'brown', filterType: 'bandpass',
          freqStart: 240 * p, freqEnd: 460 * p, q: 1.5,
          duration: 0.15, attack: 0.015, gain: 0.16 * k, dest: dest
        });
        playTone(c, {
          type: 'triangle', freqStart: 920 * p, freqEnd: 560 * p,
          duration: 0.045, attack: 0.002, gain: 0.08 * k, dest: dest
        });
        playNoise(c, {
          noise: 'white', filterType: 'highpass',
          freqStart: 2400 * p, duration: 0.032, delay: 0.055, attack: 0.002, gain: 0.06 * k, dest: dest
        });
      } catch (_) {}
    }

    function playWitherSpawn(dest) {
      var c = readySfx(); if (!c) return;
      if (playSampleBuffer(c, 'wither_spawn', { gain: 1.0, jitterMin: 0.96, jitterMax: 1.04, dest: dest })) return;
      try {
        // Subterranean shockwave + dissonant dark brass awakening chord
        playTone(c, { type: 'sine', freqStart: 82, freqEnd: 24, duration: 2.2, attack: 0.03, gain: 0.48, dest: dest });
        var chord = [73.42, 110.0, 146.83, 155.56, 220.0];
        for (var i = 0; i < chord.length; i++) {
          playTone(c, {
            type: 'sawtooth', freqStart: chord[i] * 0.94, freqEnd: chord[i],
            duration: 1.9, delay: i * 0.045, attack: 0.14,
            filterFreq: 240, filterEnd: 1450, q: 1.8,
            vibRate: 7 + i, vibDepth: 3.5, gain: 0.14, dest: dest
          });
        }
        playNoise(c, { noise: 'brown', filterType: 'lowpass', freqStart: 640, freqEnd: 85, q: 1.0, duration: 2.0, attack: 0.06, gain: 0.44, dest: dest });
        playNoise(c, { noise: 'pink', filterType: 'bandpass', freqStart: 420, freqEnd: 2150, q: 2.4, duration: 1.35, delay: 0.15, attack: 0.18, gain: 0.18, dest: dest });
      } catch (_) {}
    }

    function playWitherShoot(wx, wy, wz) {
      var c = readySfx(); if (!c) return;
      var dest = resolveDestOrSpatial(c, wx, wy, wz, 48);
      if (dest === null) return;
      try {
        var p = rand(0.90, 1.12);
        playTone(c, { type: 'triangle', freqStart: 420 * p, freqEnd: 125 * p, duration: 0.24, attack: 0.006, filterFreq: 1350, vibRate: 18, vibDepth: 16, gain: 0.24, dest: dest });
        playTone(c, { type: 'triangle', freqStart: 168 * p, freqEnd: 54 * p, duration: 0.15, attack: 0.003, gain: 0.28, dest: dest });
        playNoise(c, { noise: 'pink', filterType: 'bandpass', freqStart: 1850 * p, freqEnd: 420 * p, q: 1.5, duration: 0.26, attack: 0.005, gain: 0.24, dest: dest });
      } catch (_) {}
    }

    function playWitherDeath(dest) {
      var c = readySfx(); if (!c) return;
      try {
        playExplosion(dest);
        playFormant(c, { f0: 92, f0End: 38, f1: 280, f2: 860, fShift: 0.62, duration: 1.45, wave: 'sawtooth', vibRate: 14, vibDepth: 16, attack: 0.05, gain: 0.36, dest: dest });
        playFormant(c, { f0: 148, f0End: 56, f1: 420, f2: 1240, fShift: 0.65, duration: 1.2, delay: 0.08, wave: 'sawtooth', vibRate: 18, vibDepth: 20, attack: 0.04, gain: 0.22, dest: dest });
        var starChime = [587.33, 880.0, 1174.66, 1760.0];
        for (var i = 0; i < starChime.length; i++) {
          playTone(c, { type: 'sine', freqStart: starChime[i], freqEnd: starChime[i] * 1.015, duration: 1.15, delay: 0.45 + i * 0.12, attack: 0.03, gain: 0.14, dest: dest });
        }
      } catch (_) {}
    }

    function playEyeThrow(dest) {
      var c = readySfx(); if (!c) return;
      try {
        var p = rand(0.94, 1.08);
        playNoise(c, { noise: 'pink', filterType: 'bandpass', freqStart: 480 * p, freqEnd: 2250 * p, q: 1.8, duration: 0.24, attack: 0.012, gain: 0.18, dest: dest });
        playTone(c, { type: 'sine', freqStart: 660 * p, freqEnd: 1320 * p, duration: 0.22, attack: 0.008, gain: 0.20, dest: dest });
        playTone(c, { type: 'triangle', freqStart: 990 * p, freqEnd: 1980 * p, duration: 0.26, delay: 0.03, attack: 0.01, gain: 0.12, dest: dest });
      } catch (_) {}
    }

    function playEnderChestOpen(isOpen, wxOrDest, wy, wz) {
      var c = readySfx(); if (!c) return;
      var dest = resolveDestOrSpatial(c, wxOrDest, wy, wz, 28);
      if (dest === null) return;
      try {
        var open = isOpen !== false;
        playNoise(c, {
          noise: 'pink', filterType: 'bandpass',
          freqStart: open ? 420 : 680, freqEnd: open ? 780 : 280, q: 2.0,
          duration: 0.22, attack: 0.015, gain: 0.16, dest: dest
        });
        playTone(c, { type: 'triangle', freqStart: open ? 160 : 210, freqEnd: open ? 95 : 70, duration: 0.14, delay: open ? 0.01 : 0.12, gain: 0.20, dest: dest });
        playTone(c, { type: 'sine', freqStart: open ? 220 : 480, freqEnd: open ? 330 : 240, duration: 0.36, attack: 0.02, gain: 0.16, dest: dest });
        playTone(c, { type: 'sine', freqStart: open ? 440 : 720, freqEnd: open ? 660 : 360, duration: 0.42, delay: 0.04, attack: 0.02, gain: 0.11, dest: dest });
      } catch (_) {}
    }

    function playElytraWind(speed) {
      var nowMs = Date.now();
      if (nowMs - lastElytraWindMs < 150) return;
      lastElytraWindMs = nowMs;
      var c = readySfx(); if (!c) return;
      var spd = clamp((typeof speed === 'number' && isFinite(speed) ? Math.abs(speed) : 10) / 24, 0.15, 1.0);
      if (playSampleBuffer(c, 'elytra_whoosh', { gain: 0.25 + spd * 0.55, pitch: 0.86 + spd * 0.34, maxDuration: 0.32 })) return;
      try {
        playNoise(c, {
          noise: 'pink', filterType: 'bandpass',
          freqStart: 260 + spd * 460, freqEnd: 180 + spd * 320, q: 1.5,
          duration: 0.28, attack: 0.06, gain: 0.06 + spd * 0.14
        });
        playNoise(c, {
          noise: 'white', filterType: 'bandpass',
          freqStart: 1350 + spd * 950, freqEnd: 1100 + spd * 650, q: 2.4,
          duration: 0.22, attack: 0.05, gain: 0.02 + spd * 0.04
        });
      } catch (_) {}
    }

    function playFireworkLaunch(dest) {
      var c = readySfx(); if (!c) return;
      if (playSampleBuffer(c, 'firework_launch', { gain: 0.92, dest: dest })) return;
      try {
        var p = rand(0.92, 1.10);
        playTone(c, { type: 'sine', freqStart: 520 * p, freqEnd: 2180 * p, duration: 0.36, attack: 0.015, gain: 0.19, dest: dest });
        playNoise(c, { noise: 'white', filterType: 'highpass', freqStart: 2600 * p, freqEnd: 4600 * p, q: 0.9, duration: 0.42, attack: 0.01, gain: 0.24, dest: dest });
        playTone(c, { type: 'triangle', freqStart: 220 * p, freqEnd: 68 * p, duration: 0.12, delay: 0.33, attack: 0.003, gain: 0.22, dest: dest });
        for (var i = 0; i < 3; i++) {
          playNoise(c, { noise: 'white', filterType: 'bandpass', freqStart: rand(2400, 4800), freqEnd: 1400, q: 2.2, duration: 0.05, delay: 0.34 + i * 0.035, attack: 0.002, gain: 0.14, dest: dest });
        }
      } catch (_) {}
    }

    function playFireworkBlast(dest) {
      var c = readySfx(); if (!c) return;
      if (playSampleBuffer(c, 'firework_blast', { gain: 0.96, dest: dest })) return;
      try {
        playTone(c, { type: 'sine', freqStart: 185, freqEnd: 36, duration: 0.28, attack: 0.002, gain: 0.44, dest: dest });
        playNoise(c, { noise: 'pink', filterType: 'bandpass', freqStart: 1800, freqEnd: 420, q: 0.9, duration: 0.32, attack: 0.002, gain: 0.36, dest: dest });
        for (var i = 0; i < 5; i++) {
          playNoise(c, { noise: 'white', filterType: 'highpass', freqStart: rand(2800, 5400), duration: 0.04, delay: 0.08 + i * 0.06, attack: 0.001, gain: 0.18, dest: dest });
        }
      } catch (_) {}
    }

    function playBellRing(dest) {
      var c = readySfx(); if (!c) return;
      if (playSampleBuffer(c, 'bell_ring', { gain: 0.92, jitterMin: 0.98, jitterMax: 1.02, dest: dest })) return;
      try {
        var f = 587.33;
        var ratios = [0.5, 1.0, 1.183, 1.506, 2.0, 2.514];
        for (var i = 0; i < ratios.length; i++) {
          playTone(c, { type: 'sine', freqStart: f * ratios[i], duration: 1.3 / (1 + i * 0.35), attack: 0.002, gain: 0.22 / (1 + i * 0.3), dest: dest });
        }
      } catch (_) {}
    }

    function playAmethystChime(dest) {
      var c = readySfx(); if (!c) return;
      if (playSampleBuffer(c, 'amethyst_chime', { gain: 0.88, jitterMin: 0.90, jitterMax: 1.12, dest: dest })) return;
      try {
        var notes = [1174.66, 1479.98, 1760.0];
        for (var i = 0; i < notes.length; i++) {
          playTone(c, { type: 'sine', freqStart: notes[i], freqEnd: notes[i] * 1.004, duration: 0.65, delay: i * 0.045, attack: 0.003, gain: 0.16, dest: dest });
        }
      } catch (_) {}
    }

    function playSculkStep(dest) {
      var c = readySfx(); if (!c) return;
      if (playSampleBuffer(c, 'sculk_step', { gain: 0.82, dest: dest })) return;
      triggerMaterial('sculk', 'step', dest);
    }

    function playSculkSensor(dest) {
      var c = readySfx(); if (!c) return;
      if (playSampleBuffer(c, 'sculk_sensor', { gain: 0.88, dest: dest })) return;
      try {
        for (var i = 0; i < 4; i++) {
          playTone(c, { type: 'sine', freqStart: 760 + i * 240, freqEnd: 540 + i * 180, duration: 0.08, delay: i * 0.055, attack: 0.003, gain: 0.16, dest: dest });
        }
        playNoise(c, { noise: 'pink', filterType: 'bandpass', freqStart: 420, freqEnd: 1950, q: 3.5, duration: 0.32, gain: 0.18, dest: dest });
      } catch (_) {}
    }

    function playSculkShriek(dest) {
      var c = readySfx(); if (!c) return;
      if (playSampleBuffer(c, 'sculk_shriek', { gain: 0.96, jitterMin: 0.95, jitterMax: 1.05, dest: dest })) return;
      try {
        playFormant(c, { f0: 460, f0End: 220, f1: 1120, f2: 2350, fShift: 0.65, duration: 1.25, wave: 'sawtooth', vibRate: 11, vibDepth: 22, attack: 0.06, gain: 0.34, dest: dest });
        playTone(c, { type: 'sine', freqStart: 110, freqEnd: 42, duration: 1.1, attack: 0.04, gain: 0.28, dest: dest });
      } catch (_) {}
    }

    function playWardenHeartbeat(wxOrDest, wy, wz, angerFrac) {
      var c = readySfx(); if (!c) return;
      var dest = resolveDestOrSpatial(c, wxOrDest, wy, wz, 36);
      if (dest === null) return;
      var anger = (typeof angerFrac === 'number' && isFinite(angerFrac)) ? clamp(angerFrac, 0, 1) : 0.5;
      if (playSampleBuffer(c, 'warden_heartbeat', {
        gain: 0.80 + anger * 0.22,
        pitch: 0.96 + anger * 0.08,
        jitterMin: 0.98, jitterMax: 1.02, dest: dest
      })) return;
      try {
        playTone(c, { type: 'sine', freqStart: 64, freqEnd: 30, duration: 0.18, attack: 0.008, gain: 0.44, dest: dest });
        playTone(c, { type: 'sine', freqStart: 56, freqEnd: 26, duration: 0.22, delay: 0.19, attack: 0.010, gain: 0.36, dest: dest });
      } catch (_) {}
    }

    function playWardenRoar(wxOrDest, wy, wz) {
      var c = readySfx(); if (!c) return;
      var dest = resolveDestOrSpatial(c, wxOrDest, wy, wz, 64);
      if (dest === null) return;
      if (playSampleBuffer(c, 'warden_roar', { gain: 1.0, jitterMin: 0.94, jitterMax: 1.06, dest: dest })) return;
      try {
        playFormant(c, { f0: 66, f0End: 38, f1: 220, f2: 560, fShift: 0.68, duration: 1.45, wave: 'triangle', vibRate: 10, vibDepth: 10, attack: 0.08, lpCap: 1350, gain: 0.44, dest: dest });
        playNoise(c, { noise: 'brown', filterType: 'lowpass', freqStart: 480, freqEnd: 110, q: 1.0, duration: 1.35, attack: 0.06, gain: 0.38, dest: dest });
      } catch (_) {}
    }

    function playWardenSonicBoom(wxOrDest, wy, wz) {
      var c = readySfx(); if (!c) return;
      var dest = resolveDestOrSpatial(c, wxOrDest, wy, wz, 64);
      if (dest === null) return;
      if (playSampleBuffer(c, 'warden_sonic_boom', { gain: 1.0, jitterMin: 0.96, jitterMax: 1.04, dest: dest })) return;
      try {
        playTone(c, { type: 'sine', freqStart: 240, freqEnd: 1120, duration: 0.13, attack: 0.01, gain: 0.20, dest: dest });
        playTone(c, { type: 'sine', freqStart: 145, freqEnd: 24, duration: 0.95, delay: 0.13, attack: 0.003, gain: 0.56, dest: dest });
        playNoise(c, { noise: 'pink', filterType: 'bandpass', freqStart: 1450, freqEnd: 240, q: 2.5, duration: 1.05, delay: 0.13, attack: 0.005, gain: 0.42, dest: dest });
      } catch (_) {}
    }

    function playIronGolemHit(dest) {
      var c = readySfx(); if (!c) return;
      if (playSampleBuffer(c, 'iron_golem_hit', { gain: 0.94, dest: dest })) return;
      try {
        var p = rand(0.92, 1.08);
        playTone(c, { type: 'triangle', freqStart: 120 * p, freqEnd: 46 * p, duration: 0.28, attack: 0.002, gain: 0.36, dest: dest });
        playTone(c, { type: 'sine', freqStart: 540 * p, freqEnd: 480 * p, duration: 0.24, attack: 0.002, gain: 0.18, dest: dest });
        playNoise(c, { noise: 'white', filterType: 'bandpass', freqStart: 1850 * p, freqEnd: 780 * p, q: 2.5, duration: 0.14, gain: 0.20, dest: dest });
      } catch (_) {}
    }

    function playFishingCast(dest) {
      var c = readySfx(); if (!c) return;
      try {
        var p = rand(0.92, 1.10);
        playNoise(c, { noise: 'white', filterType: 'bandpass', freqStart: 920 * p, freqEnd: 2750 * p, q: 1.7, duration: 0.14, attack: 0.008, gain: 0.18, dest: dest });
        playTone(c, { type: 'triangle', freqStart: 390 * p, freqEnd: 165 * p, duration: 0.095, attack: 0.003, gain: 0.17, dest: dest });
        playTone(c, { type: 'triangle', freqStart: 1280 * p, freqEnd: 920 * p, duration: 0.018, delay: 0.075, attack: 0.002, filterFreq: 2100, gain: 0.07, dest: dest });
        playTone(c, { type: 'triangle', freqStart: 1420 * p, freqEnd: 980 * p, duration: 0.018, delay: 0.11, attack: 0.002, filterFreq: 2100, gain: 0.06, dest: dest });
      } catch (_) {}
    }

    function playFishingSplash(dest) {
      var c = readySfx(); if (!c) return;
      try {
        var p = rand(0.92, 1.12);
        playNoise(c, { noise: 'pink', filterType: 'bandpass', freqStart: 380 * p, freqEnd: 1750 * p, q: 1.2, duration: 0.22, attack: 0.006, gain: 0.30, dest: dest });
        playNoise(c, { noise: 'white', filterType: 'bandpass', freqStart: 2100 * p, freqEnd: 680 * p, q: 1.6, duration: 0.20, delay: 0.04, gain: 0.20, dest: dest });
        for (var i = 0; i < 4; i++) {
          var bf = rand(420, 780) * p;
          playTone(c, { type: 'sine', freqStart: bf, freqEnd: bf * 2.05, duration: 0.07, delay: 0.02 + i * 0.042, attack: 0.003, gain: 0.12, dest: dest });
        }
      } catch (_) {}
    }

    function playFishingReel(dest) {
      var c = readySfx(); if (!c) return;
      try {
        var p = rand(0.94, 1.08);
        for (var i = 0; i < 5; i++) {
          var rf = (880 + i * 145) * p;
          playTone(c, { type: 'triangle', freqStart: rf, freqEnd: rf * 0.72, duration: 0.026, delay: i * 0.032, attack: 0.001, gain: 0.14, dest: dest });
        }
        playNoise(c, { noise: 'pink', filterType: 'bandpass', freqStart: 620 * p, freqEnd: 1380 * p, q: 1.6, duration: 0.15, delay: 0.03, attack: 0.008, gain: 0.15, dest: dest });
      } catch (_) {}
    }

    function playCampfireCrackle(wx, wy, wz) {
      var c = readySfx(); if (!c) return;
      if (!canTriggerVoice(c, 'fire_crackle', 0.090)) return;
      if (!reserveVoiceSlot(c, 0.26, 'fire_crackle', false)) return;
      var dest = resolveDestOrSpatial(c, wx, wy, wz, 20);
      if (dest === null) return;
      try {
        playNoise(c, { noise: 'brown', filterType: 'lowpass', freqStart: 340, freqEnd: 190, q: 0.9, duration: 0.24, attack: 0.03, gain: 0.08, dest: dest });
        var pops = 2 + ((Math.random() * 2) | 0);
        for (var i = 0; i < pops; i++) {
          var dl = rand(0.0, 0.18);
          playNoise(c, { noise: 'white', filterType: 'highpass', freqStart: rand(2800, 5200), duration: rand(0.014, 0.026), delay: dl, attack: 0.001, gain: rand(0.08, 0.16), dest: dest });
          playTone(c, { type: 'triangle', freqStart: rand(1400, 2600), freqEnd: 620, duration: 0.018, delay: dl, attack: 0.001, gain: 0.06, dest: dest });
        }
      } catch (_) {}
    }

    function playFireCrackle(wx, wy, wz) { playCampfireCrackle(wx, wy, wz); }

    function playToastAdvancement(isChallenge, dest) {
      var c = readySfx(); if (!c) return;
      if (playSampleBuffer(c, 'totem_or_advancement', {
        gain: isChallenge ? 0.96 : 0.84,
        pitch: isChallenge ? 1.0 : 1.08,
        pitchJitter: false,
        dest: dest
      })) return;
      try {
        if (isChallenge) {
          var chNotes = [587.33, 739.99, 880.00, 1174.66, 1479.98];
          for (var i = 0; i < chNotes.length; i++) {
            var d = i * 0.095;
            var dur = i === chNotes.length - 1 ? 0.85 : 0.34;
            playTone(c, { type: 'triangle', freqStart: chNotes[i], freqEnd: chNotes[i] * 1.006, duration: dur, delay: d, attack: 0.008, filterFreq: 4200, gain: 0.20, dest: dest });
            playTone(c, { type: 'sine', freqStart: chNotes[i] * 0.5, freqEnd: chNotes[i] * 0.5, duration: dur * 1.1, delay: d, attack: 0.015, gain: 0.10, dest: dest });
            if (i >= 2) {
              playTone(c, { type: 'sine', freqStart: chNotes[i] * 2, freqEnd: chNotes[i] * 2, duration: dur * 0.75, delay: d + 0.015, attack: 0.006, gain: 0.06, dest: dest });
            }
          }
        } else {
          var notes = [523.25, 659.25, 783.99];
          for (var j = 0; j < notes.length; j++) {
            var dj = j * 0.075;
            var durj = j === 2 ? 0.42 : 0.20;
            playTone(c, { type: 'triangle', freqStart: notes[j], freqEnd: notes[j] * 1.005, duration: durj, delay: dj, attack: 0.006, filterFreq: 3400, gain: 0.18, dest: dest });
            playTone(c, { type: 'sine', freqStart: notes[j] * 2, freqEnd: notes[j] * 2, duration: durj * 0.7, delay: dj + 0.01, attack: 0.005, gain: 0.055, dest: dest });
          }
        }
      } catch (_) {}
    }

    function playAdvancement(isChallenge, dest) {
      playToastAdvancement(!!isChallenge, dest);
    }

    function playTotem(dest) {
      playToastAdvancement(true, dest);
    }

    // --- 25-Mob Vocalization Engine (Real MP3 samples with warm organic procedural fallback) ---
    function resolveMobClip(mobKey, ev) {
      if (mobKey === 'villager' || mobKey === 'wandering_trader') {
        return ev === 'trade' ? 'villager_trade' : 'villager_hmm';
      }
      if (mobKey === 'warden') {
        if (ev === 'heartbeat') return 'warden_heartbeat';
        if (ev === 'shriek') return 'sculk_shriek';
        if (ev === 'sonic_charge') return 'sculk_sensor';
        if (ev === 'sonic_boom' || ev === 'sonic' || ev === 'attack') return 'warden_sonic_boom';
        return 'warden_roar';
      }
      if (mobKey === 'wither') {
        return ev === 'spawn' ? 'wither_spawn' : null;
      }
      if (mobKey === 'creeper') {
        return (ev === 'fuse' || ev === 'prime' || ev === 'attack') ? 'creeper_fuse' : null;
      }
      return MOB_SFX_MAP[mobKey] || null;
    }

    function playMobSound(mobType, event, wx, wy, wz) {
      var c = readySfx(); if (!c) return;
      var mobKey = typeof mobType === 'string' ? mobType.toLowerCase() : 'zombie';
      var spec = MOB_VOICES[mobKey] || MOB_VOICES.zombie;
      var ev = event === 'say' || event === 'idle' || !event ? 'ambient' : String(event).toLowerCase();
      var dest = makeSpatialDest(c, wx, wy, wz, spec.maxDist || 28, 1.0);
      if (dest === null) return;

      try {
        if (ev === 'step') {
          triggerMaterial(spec.stepMat || 'stone', 'step', dest);
          return;
        }
        var sampleClip = resolveMobClip(mobKey, ev);
        if (sampleClip) {
          var basePitch = mobKey === 'baby_zombie' ? 1.45 : mobKey === 'wither_skeleton' ? 0.82 : 1.0;
          var evPitch = ev === 'hurt' ? 1.22 : ev === 'death' ? 0.72 : ev === 'attack' ? 1.08 : 1.0;
          var evGain = ev === 'ambient' ? 0.90 : 0.98;
          if (playSampleBuffer(c, sampleClip, { pitch: basePitch * evPitch, gain: evGain, dest: dest })) {
            if (ev === 'hurt') {
              playSampleBuffer(c, 'hit_flesh', { gain: 0.55, dest: dest });
            }
            return;
          }
        }

        if (spec.style === 'warden') {
          if (ev === 'heartbeat') { playWardenHeartbeat(dest); return; }
          if (ev === 'sonic_boom' || ev === 'sonic' || ev === 'attack') { playWardenSonicBoom(dest); return; }
          playWardenRoar(dest);
          return;
        }
        if (spec.style === 'dragon') {
          if (ev === 'death') { playDragonDeath(dest); return; }
          if (ev === 'attack') { playDragonWing(dest); return; }
          playDragonRoar(dest);
          return;
        }
        if (spec.style === 'wither') {
          if (ev === 'spawn') { playWitherSpawn(dest); return; }
          if (ev === 'death') { playWitherDeath(dest); return; }
          if (ev === 'attack') { playWitherShoot(wx, wy, wz); return; }
          var wp = rand(0.92, 1.08);
          playFormant(c, { f0: (ev === 'hurt' ? 76 : 58) * wp, f0End: 38 * wp, f1: 195 * wp, f2: 560 * wp, fShift: 0.72, duration: ev === 'hurt' ? 0.36 : 0.78, wave: 'sawtooth', vibRate: 14, vibDepth: 14, attack: 0.03, gain: 0.34, dest: dest });
          playNoise(c, { noise: 'brown', filterType: 'bandpass', freqStart: 420 * wp, freqEnd: 150 * wp, q: 1.3, duration: 0.45, attack: 0.03, gain: 0.22, dest: dest });
          return;
        }
        var p = rand(0.90, 1.12);
        var pMul = ev === 'hurt' ? 1.24 : ev === 'death' ? 0.72 : ev === 'attack' ? 1.15 : 1.0;
        var dur = spec.dur * (ev === 'death' ? 1.45 : ev === 'hurt' ? 0.72 : 1.0);
        var st = spec.style;

        if (st === 'bone') {
          var cnt = ev === 'death' ? 5 : ev === 'hurt' ? 3 : 3;
          for (var i = 0; i < cnt; i++) {
            playTone(c, { type: 'triangle', freqStart: rand(680, 1280) * pMul, freqEnd: rand(420, 740), duration: 0.024, delay: i * 0.044, attack: 0.002, filterFreq: 2600, gain: 0.16, dest: dest });
            playNoise(c, { noise: 'pink', filterType: 'bandpass', freqStart: 1850 * p, freqEnd: 1150, q: 2.6, duration: 0.022, delay: i * 0.044, gain: 0.14, dest: dest });
          }
        } else if (st === 'chitin') {
          var taps = ev === 'attack' ? 5 : 4;
          for (var s = 0; s < taps; s++) {
            var dt = s * rand(0.024, 0.036);
            playNoise(c, { noise: 'pink', filterType: 'bandpass', freqStart: rand(1450, 2400) * p, freqEnd: 950, q: 2.8, duration: 0.018, delay: dt, attack: 0.002, gain: 0.15, dest: dest });
            playTone(c, { type: 'triangle', freqStart: rand(560, 920) * p * pMul, freqEnd: 320, duration: 0.016, delay: dt, attack: 0.002, filterFreq: 1900, gain: 0.09, dest: dest });
          }
        } else if (st === 'hiss') {
          if (ev === 'attack' || ev === 'ambient') {
            playFuse(dest);
          } else {
            playNoise(c, { noise: 'pink', filterType: 'bandpass', freqStart: 1500 * pMul, freqEnd: 520, q: 1.6, duration: 0.18, gain: 0.24, dest: dest });
            playTone(c, { type: 'triangle', freqStart: 240 * pMul, freqEnd: 90, duration: 0.14, gain: 0.14, dest: dest });
          }
        } else if (st === 'squish') {
          playNoise(c, { noise: 'pink', filterType: 'bandpass', freqStart: spec.f1 * p, freqEnd: spec.f2 * pMul, q: 3.0, duration: dur, gain: 0.20, dest: dest });
          playTone(c, { type: 'sine', freqStart: spec.f0 * p, freqEnd: spec.f0 * p * (ev === 'death' ? 0.5 : 2.1), duration: dur * 0.85, gain: 0.20, dest: dest });
        } else if (st === 'cluck') {
          var n = ev === 'hurt' ? 3 : 2;
          for (var k = 0; k < n; k++) {
            playFormant(c, { f0: spec.f0 * p * pMul * (k === 1 ? 1.18 : 1), f0End: spec.f0 * 0.72 * pMul, f1: spec.f1, f2: spec.f2, duration: 0.075, delay: k * 0.09, wave: 'triangle', gain: 0.20, dest: dest });
          }
        } else if (st === 'cackle') {
          for (var w = 0; w < 3; w++) {
            var wf = spec.f0 * p * pMul * (1.15 - w * 0.12);
            playFormant(c, { f0: wf, f0End: wf * 0.82, f1: spec.f1, f2: spec.f2, duration: 0.11, delay: w * 0.115, wave: 'sawtooth', vibRate: 14, vibDepth: 16, gain: 0.19, dest: dest });
          }
        } else if (st === 'warp') {
          playFormant(c, { f0: spec.f0 * p * pMul, f0End: spec.f0 * (ev === 'attack' ? 3.2 : 0.45), f1: spec.f1 * pMul, f2: spec.f2, fShift: 1.45, duration: dur, wave: 'sawtooth', vibRate: 20, vibDepth: 34, gain: 0.26, dest: dest });
          playTone(c, { type: 'sine', freqStart: 120 * p, freqEnd: 520 * pMul, duration: dur * 0.9, gain: 0.12, dest: dest });
        } else if (st === 'wail') {
          playFormant(c, { f0: spec.f0 * p * pMul, f0End: spec.f0 * 0.52 * pMul, f1: spec.f1, f2: spec.f2, fShift: 0.65, duration: dur, wave: 'triangle', vibRate: 9, vibDepth: 38, attack: 0.09, gain: 0.30, dest: dest });
          if (ev === 'attack') playNoise(c, { noise: 'white', filterType: 'bandpass', freqStart: 1600, freqEnd: 520, q: 1.5, duration: 0.28, gain: 0.22, dest: dest });
        } else if (st === 'blaze') {
          playNoise(c, { noise: 'pink', filterType: 'bandpass', freqStart: 1400 * p, freqEnd: 580 * p, q: 1.6, duration: dur, gain: 0.22, dest: dest });
          playTone(c, { type: 'triangle', freqStart: spec.f0 * p * pMul, freqEnd: spec.f0 * 0.62, duration: dur * 0.8, filterFreq: 1450, gain: 0.18, dest: dest });
          playTone(c, { type: 'sine', freqStart: 1380 * p, freqEnd: 920 * p, duration: 0.16, gain: 0.10, dest: dest });
        } else if (st === 'metal') {
          playTone(c, { type: 'triangle', freqStart: spec.f0 * p * pMul, freqEnd: 46, duration: dur, gain: 0.30, dest: dest });
          playTone(c, { type: 'sine', freqStart: 620 * p * pMul, freqEnd: 480 * p, duration: 0.24, gain: 0.15, dest: dest });
          playNoise(c, { noise: 'white', filterType: 'bandpass', freqStart: 1850, freqEnd: 780, q: 2.5, duration: 0.14, gain: 0.16, dest: dest });
        } else if (st === 'jockey') {
          playFormant(c, { f0: spec.f0 * p * pMul, f0End: spec.f0 * 0.78 * pMul, f1: spec.f1, f2: spec.f2, duration: dur, wave: 'sawtooth', vibRate: 12, vibDepth: 15, gain: 0.20, dest: dest });
          playFormant(c, { f0: 560 * p, f0End: 420 * p, f1: 1200, f2: 2200, duration: 0.08, delay: 0.09, wave: 'triangle', gain: 0.15, dest: dest });
        } else {
          // formant, bark, whinny, chirp, hmm, groan
          var endRatio = ev === 'hurt' ? 0.68 : ev === 'death' ? 0.48 : st === 'hmm' ? 1.06 : st === 'whinny' ? 0.56 : 0.80;
          playFormant(c, {
            f0: spec.f0 * p * pMul, f0End: spec.f0 * p * pMul * endRatio,
            f1: spec.f1 * p, f2: spec.f2 * p, fShift: ev === 'death' ? 0.65 : 0.86,
            duration: dur, wave: spec.wave, vibRate: spec.vibRate, vibDepth: spec.vibDepth,
            lpCap: spec.lpCap || 1750,
            gain: st === 'chirp' ? 0.14 : 0.24, dest: dest
          });
        }
      } catch (_) {}
    }

    // Clean v4 helper: playMob(mobType, event, pos) — accepts {x,y,z}, [x,y,z], or (mobType, event, x, y, z)
    function playMob(mobType, event, pos, py, pz) {
      var wx, wy, wz;
      if (pos && typeof pos === 'object') {
        if (Array.isArray(pos)) {
          wx = pos[0]; wy = pos[1]; wz = pos[2];
        } else {
          wx = pos.x; wy = pos.y; wz = pos.z;
        }
      } else if (typeof pos === 'number' && isFinite(pos)) {
        wx = pos; wy = py; wz = pz;
      }
      playMobSound(mobType, event || 'idle', wx, wy, wz);
    }

    // --- Spatial Dispatch (`playAt`, `playSpatial`, `playEffect`) ---
    var LARGE_RANGE = {
      explosion: 64, explode: 64, dragonRoar: 64, dragonDeath: 64, dragonWing: 64,
      crystalBreak: 64, endPortalOpen: 64, thunder: 64,
      witherSpawn: 64, wither_spawn: 64, witherDeath: 64, witherShoot: 48,
      fireworkLaunch: 48, firework_launch: 48, fireworkBlast: 56, firework_blast: 56,
      sculkShriek: 48, sculk_shriek: 48, bellRing: 48, bell_ring: 48,
      wardenRoar: 64, warden_roar: 64, wardenSonicBoom: 64, warden_sonic_boom: 64,
      wardenHeartbeat: 36, warden_heartbeat: 36
    };

    function dispatchProceduralOrHelper(key, o, dest) {
      switch (key) {
        case 'step':              playStep(o.material, dest); break;
        case 'dig':               playDig(o.material, dest); break;
        case 'break':             playBreak(o.material, dest); break;
        case 'place':             playPlace(o.material, dest); break;
        case 'grass':
        case 'dirt':
        case 'stone':
        case 'wood':
        case 'sand':
        case 'gravel':
        case 'snow':
        case 'wool':
        case 'lava':
        case 'fire':
        case 'metal':
        case 'leaves':
        case 'netherrack':        triggerMaterial(key, o.mode || 'step', dest); break;
        case 'glass_break':       triggerMaterial('glass', 'break', dest); break;
        case 'amethyst_chime':    playAmethystChime(dest); break;
        case 'sculk_step':        playSculkStep(dest); break;
        case 'sculk_sensor':      playSculkSensor(dest); break;
        case 'sculk_shriek':      playSculkShriek(dest); break;
        case 'water_splash':      playSplash(dest); break;
        case 'swim':              playSwim(dest); break;
        case 'swing':             playSwing(dest); break;
        case 'hit_flesh':         playHit(dest); break;
        case 'hit_crit':          playCrit(dest); break;
        case 'shield_block':      playShieldBlock(dest); break;
        case 'bow_draw':          playBowDraw(dest); break;
        case 'bow_shoot':         playBowRelease(dest); break;
        case 'arrow_hit':         playArrowHit(dest); break;
        case 'hurt':              playHurt(dest); break;
        case 'explode':           playExplosion(dest); break;
        case 'creeper_fuse':      playFuse(dest); break;
        case 'firework_launch':   playFireworkLaunch(dest); break;
        case 'firework_blast':    playFireworkBlast(dest); break;
        case 'eat':               playEat(dest); break;
        case 'eatCrunch':         playEatCrunch(dest); break;
        case 'drink':             playDrink(dest); break;
        case 'burp':              playBurp(dest); break;
        case 'pickup':            playPickup(dest); break;
        case 'xp_orb':            playXpOrb(dest); break;
        case 'level_up':          playLevelUp(dest); break;
        case 'ui_click':          playClick(dest); break;
        case 'chest_open':        playChestOpen(true, dest); break;
        case 'chest_close':       playChestOpen(false, dest); break;
        case 'door_open':         playDoor(true, dest); break;
        case 'door_close':        playDoor(false, dest); break;
        case 'trapdoor':          playTrapdoor(o.isOpen !== false, dest); break;
        case 'fence_gate':        playFenceGate(o.isOpen !== false, dest); break;
        case 'lever_click':       playLeverClick(o.on !== false && o.high !== false, dest); break;
        case 'button_click':      playButtonClick(o.on !== false && o.high !== false, dest); break;
        case 'fire_crackle':      playCampfireCrackle(dest); break;
        case 'fire_extinguish':   playFireExtinguish(dest); break;
        case 'fire_ignite':       playFireIgnite(dest); break;
        case 'bucket_fill':       playBucketFill(o.fluid || 'water', dest); break;
        case 'bucket_empty':      playBucketEmpty(o.fluid || 'water', dest); break;
        case 'anvil_use':         playAnvilUse(dest); break;
        case 'brew_bubble':       playBrewFinish(dest); break;
        case 'bell_ring':         playBellRing(dest); break;
        case 'elytra_whoosh':     playElytraWind(o.speed || 14); break;
        case 'portal_travel':     playPortal(dest); break;
        case 'totem_or_advancement': playToastAdvancement(o.isChallenge !== false, dest); break;
        case 'pig_idle':          playMobSound('pig', 'idle', o.x, o.y, o.z); break;
        case 'cow_idle':          playMobSound('cow', 'idle', o.x, o.y, o.z); break;
        case 'sheep_idle':        playMobSound('sheep', 'idle', o.x, o.y, o.z); break;
        case 'chicken_idle':      playMobSound('chicken', 'idle', o.x, o.y, o.z); break;
        case 'wolf_bark':         playMobSound('wolf', 'idle', o.x, o.y, o.z); break;
        case 'villager_hmm':      playMobSound('villager', 'idle', o.x, o.y, o.z); break;
        case 'villager_trade':    playVillagerTrade(o.accepted !== false, dest); break;
        case 'zombie_groan':      playMobSound('zombie', 'idle', o.x, o.y, o.z); break;
        case 'skeleton_rattle':   playMobSound('skeleton', 'idle', o.x, o.y, o.z); break;
        case 'enderman_warp':     playMobSound('enderman', 'idle', o.x, o.y, o.z); break;
        case 'wither_spawn':      playWitherSpawn(dest); break;
        case 'warden_heartbeat':  playWardenHeartbeat(dest); break;
        case 'warden_roar':       playWardenRoar(dest); break;
        case 'warden_sonic_boom': playWardenSonicBoom(dest); break;
        case 'iron_golem_hit':    playIronGolemHit(dest); break;
        case 'thunder':           playThunder(dest); break;
        case 'redstone':
        case 'redstoneClick':     playRedstoneClick(!!o.high, dest); break;
        case 'hoe':
        case 'hoeTill':           playHoeTill(dest); break;
        case 'boat':
        case 'boatPaddle':        playBoatPaddle(dest); break;
        case 'enchant':           playEnchant(dest); break;
        case 'breed':
        case 'breedHearts':       playBreedHearts(dest); break;
        case 'crystalBreak':      playCrystalBreak(dest); break;
        case 'endPortalOpen':     playEndPortalOpen(dest); break;
        case 'dragonRoar':        playDragonRoar(dest); break;
        case 'dragonWing':        playDragonWing(dest); break;
        case 'dragonDeath':       playDragonDeath(dest); break;
        case 'fizz':              playFizz(dest); break;
        case 'flint':
        case 'flintSteel':        playFlint(dest); break;
        case 'sleep':             playSleep(dest); break;
        case 'piston':            playPiston(o.extend !== false, dest); break;
        case 'eyeThrow':          playEyeThrow(dest); break;
        case 'enderChest':
        case 'enderChestOpen':    playEnderChestOpen(o.isOpen !== false, dest); break;
        case 'fishingCast':       playFishingCast(dest); break;
        case 'fishingSplash':     playFishingSplash(dest); break;
        case 'fishingReel':       playFishingReel(dest); break;
        case 'witherDeath':       playWitherDeath(dest); break;
        case 'breakTool':         playBreakTool(dest); break;
        case 'sonicBoom':         playWardenSonicBoom(dest); break;
        default:                  return false;
      }
      return true;
    }

    function playEffect(name, opts) {
      var c = readySfx(); if (!c) return false;
      if (!name || typeof name !== 'string') return false;
      var o = (opts && typeof opts === 'object') ? opts : {};
      var norm = normalizeSoundName(name);
      var key = EFFECT_ALIASES[norm] || norm;

      var dest = o.dest || sfxGain;
      if (!o.dest && typeof o.x === 'number' && isFinite(o.x)) {
        var maxDist = o.maxDist || LARGE_RANGE[key] || LARGE_RANGE[norm] || 28;
        dest = makeSpatialDest(c, o.x, o.y || 0, o.z || 0, maxDist, o.gain !== undefined ? o.gain : 1.0);
        if (dest === null) return false;
      }

      // Direct real sample playback when clip or group is decoded
      if ((SFX_GROUPS[key] || SFX_FILES[key]) && playSampleBuffer(c, key, {
        gain: o.dest || typeof o.x !== 'number' ? (o.gain !== undefined ? o.gain : 0.88) : 0.88,
        pitch: o.pitch,
        pitchJitter: o.pitchJitter,
        jitterMin: o.jitterMin,
        jitterMax: o.jitterMax,
        gainJitter: o.gainJitter,
        cooldown: o.cooldown,
        bypassCooldown: o.bypassCooldown,
        delay: o.delay,
        loop: o.loop,
        maxDuration: o.maxDuration,
        dest: dest
      })) {
        return true;
      }

      return dispatchProceduralOrHelper(key, o, dest);
    }

    function playSpatial(name, wx, wy, wz, listenerX, listenerY, listenerZ, listenerYaw, opts) {
      var c = readySfx(); if (!c) return false;
      var o = opts;
      var lx = listener.x, ly = listener.y, lz = listener.z, lYaw = listener.yaw;
      if (listenerX && typeof listenerX === 'object') {
        o = listenerX;
      } else {
        if (typeof listenerX === 'number' && isFinite(listenerX)) lx = listenerX;
        if (typeof listenerY === 'number' && isFinite(listenerY)) ly = listenerY;
        if (typeof listenerZ === 'number' && isFinite(listenerZ)) lz = listenerZ;
        if (typeof listenerYaw === 'number' && isFinite(listenerYaw)) lYaw = listenerYaw;
      }
      o = (o && typeof o === 'object') ? o : {};
      var norm = typeof name === 'string' ? normalizeSoundName(name) : name;
      var key = (typeof norm === 'string' && EFFECT_ALIASES[norm]) || norm;
      var maxDist = o.maxDist || (typeof key === 'string' && LARGE_RANGE[key]) || (typeof norm === 'string' && LARGE_RANGE[norm]) || 28;
      var dest = makeSpatialDestFrom(c, wx, wy || 0, wz || 0, lx, ly, lz, lYaw, maxDist, o.gain !== undefined ? o.gain : 1.0);
      if (dest === null) return false;

      if (typeof name === 'function') {
        try { name(c, dest); } catch (_) {}
        return true;
      }
      var merged = {};
      var ks = Object.keys(o);
      for (var i = 0; i < ks.length; i++) merged[ks[i]] = o[ks[i]];
      merged.dest = dest;
      merged.gain = 0.88;
      return playEffect(norm, merged);
    }

    function play(name, arg) {
      if (!name || typeof name !== 'string') return false;
      var norm = normalizeSoundName(name);
      if (typeof arg === 'string') {
        if (norm === 'step') { playStep(arg); return true; }
        if (norm === 'dig') { playDig(arg); return true; }
        if (norm === 'break') { playBreak(arg); return true; }
        if (norm === 'place') { playPlace(arg); return true; }
      }
      return playEffect(norm, (arg && typeof arg === 'object') ? arg : undefined);
    }

    function playAt(sound, wx, wy, wz, opts) {
      var c = readySfx(); if (!c) return;
      var o = opts || {};
      var norm = typeof sound === 'string' ? normalizeSoundName(sound) : sound;
      var maxDist = o.maxDist || (typeof norm === 'string' && (LARGE_RANGE[norm] || LARGE_RANGE[EFFECT_ALIASES[norm]])) || 28;
      var dest = makeSpatialDest(c, wx, wy, wz, maxDist, o.gain !== undefined ? o.gain : 1.0);
      if (dest === null) return;

      if (typeof sound === 'function') {
        try { sound(c, dest); } catch (_) {}
        return;
      }
      switch (norm) {
        case 'step':            playStep(o.material, dest); break;
        case 'dig':             playDig(o.material, dest); break;
        case 'break':           playBreak(o.material, dest); break;
        case 'place':           playPlace(o.material, dest); break;
        case 'pickup':
        case 'pop':             playPickup(dest); break;
        case 'hurt':            playHurt(dest); break;
        case 'hit':
        case 'hit_flesh':
        case 'mobHurt':         playHit(dest); break;
        case 'swing':           playSwing(dest); break;
        case 'arrow_hit':
        case 'arrowHit':        playArrowHit(dest); break;
        case 'crit':
        case 'hit_crit':        playCrit(dest); break;
        case 'shieldBlock':
        case 'shield_block':    playShieldBlock(dest); break;
        case 'eat':             playEat(dest); break;
        case 'eatCrunch':       playEatCrunch(dest); break;
        case 'burp':            playBurp(dest); break;
        case 'splash':
        case 'water_splash':    playSplash(dest); break;
        case 'swim':            playSwim(dest); break;
        case 'click':
        case 'ui_click':        playClick(dest); break;
        case 'redstone':
        case 'redstoneClick':   playRedstoneClick(!!o.high, dest); break;
        case 'hoe':
        case 'hoeTill':         playHoeTill(dest); break;
        case 'boat':
        case 'boatPaddle':      playBoatPaddle(dest); break;
        case 'chest':
        case 'chestOpen':
        case 'chest_open':      playChestOpen(o.isOpen !== false, dest); break;
        case 'chestClose':
        case 'chest_close':     playChestOpen(false, dest); break;
        case 'enchant':         playEnchant(dest); break;
        case 'trade':
        case 'villagerTrade':
        case 'villager_trade':  playVillagerTrade(o.accepted !== false, dest); break;
        case 'breed':
        case 'breedHearts':     playBreedHearts(dest); break;
        case 'fuse':
        case 'tntFuse':
        case 'creeper_fuse':    playFuse(dest); break;
        case 'explosion':
        case 'explode':         playExplosion(dest); break;
        case 'crystalBreak':    playCrystalBreak(dest); break;
        case 'endPortalOpen':   playEndPortalOpen(dest); break;
        case 'dragonRoar':      playDragonRoar(dest); break;
        case 'dragonWing':      playDragonWing(dest); break;
        case 'dragonDeath':     playDragonDeath(dest); break;
        case 'bowDraw':
        case 'bow_draw':        playBowDraw(dest); break;
        case 'bow':             playBow(dest); break;
        case 'bowRelease':
        case 'bowShoot':
        case 'bow_shoot':       playBowRelease(dest); break;
        case 'xp':
        case 'xpOrb':
        case 'xp_orb':          playXpOrb(dest); break;
        case 'levelUp':
        case 'level_up':        playLevelUp(dest); break;
        case 'door':
        case 'doorOpen':
        case 'door_open':       playDoor(o.isOpen !== false, dest); break;
        case 'doorClose':
        case 'door_close':      playDoor(false, dest); break;
        case 'trapdoor':        playTrapdoor(o.isOpen !== false, dest); break;
        case 'fenceGate':
        case 'fence_gate':      playFenceGate(o.isOpen !== false, dest); break;
        case 'leverClick':
        case 'lever_click':     playLeverClick(o.on !== false && o.high !== false, dest); break;
        case 'buttonClick':
        case 'button_click':    playButtonClick(o.on !== false && o.high !== false, dest); break;
        case 'fireCrackle':
        case 'fire_crackle':
        case 'campfireCrackle': playCampfireCrackle(dest); break;
        case 'fireExtinguish':
        case 'fire_extinguish':
        case 'fizz':            playFizz(dest); break;
        case 'portal':
        case 'portal_travel':   playPortal(dest); break;
        case 'flint':
        case 'flintSteel':
        case 'fireIgnite':
        case 'fire_ignite':     playFlint(dest); break;
        case 'bucketFill':
        case 'bucket_fill':     playBucketFill(o.fluid || 'water', dest); break;
        case 'bucketEmpty':
        case 'bucket_empty':    playBucketEmpty(o.fluid || 'water', dest); break;
        case 'anvilClang':      playAnvilUse(dest); break;
        case 'sleep':           playSleep(dest); break;
        case 'thunder':         playThunder(dest); break;
        case 'mob':             playMobSound(o.mobType || 'zombie', o.event || 'ambient', wx, wy, wz); break;
        case 'note':
        case 'noteBlock':       playNoteBlock(o.pitch || 0, o.instrument || 'harp', wx, wy, wz); break;
        case 'anvil':
        case 'anvilUse':
        case 'anvil_use':       playAnvilUse(dest); break;
        case 'brew':
        case 'brewFinish':
        case 'brew_bubble':     playBrewFinish(dest); break;
        case 'drink':           playDrink(dest); break;
        case 'piston':          playPiston(o.extend !== false, dest); break;
        case 'minecartRoll':    playMinecartRoll(o.speed || 4, wx, wy, wz); break;
        case 'witherSpawn':
        case 'wither_spawn':    playWitherSpawn(dest); break;
        case 'witherShoot':     playWitherShoot(wx, wy, wz); break;
        case 'witherDeath':     playWitherDeath(dest); break;
        case 'eyeThrow':        playEyeThrow(dest); break;
        case 'enderChest':
        case 'enderChestOpen':  playEnderChestOpen(o.isOpen !== false, dest); break;
        case 'elytraWind':
        case 'elytra_whoosh':   playElytraWind(o.speed || 12); break;
        case 'firework':
        case 'fireworkLaunch':
        case 'firework_launch': playFireworkLaunch(dest); break;
        case 'fireworkBlast':
        case 'firework_blast':  playFireworkBlast(dest); break;
        case 'bell':
        case 'bellRing':
        case 'bell_ring':       playBellRing(dest); break;
        case 'amethyst':
        case 'amethyst_chime':  playAmethystChime(dest); break;
        case 'sculkStep':
        case 'sculk_step':      playSculkStep(dest); break;
        case 'sculkSensor':
        case 'sculk_sensor':    playSculkSensor(dest); break;
        case 'sculkShriek':
        case 'sculk_shriek':    playSculkShriek(dest); break;
        case 'wardenHeartbeat':
        case 'warden_heartbeat': playWardenHeartbeat(dest); break;
        case 'wardenRoar':
        case 'warden_roar':     playWardenRoar(dest); break;
        case 'wardenSonicBoom':
        case 'sonicBoom':
        case 'warden_sonic_boom': playWardenSonicBoom(dest); break;
        case 'breakTool':       playBreakTool(dest); break;
        case 'ironGolemHit':
        case 'iron_golem_hit':  playIronGolemHit(dest); break;
        case 'fishingCast':     playFishingCast(dest); break;
        case 'fishingSplash':   playFishingSplash(dest); break;
        case 'fishingReel':     playFishingReel(dest); break;
        case 'campfire':
        case 'campfireCrackle': playCampfireCrackle(wx, wy, wz); break;
        case 'advancement':
        case 'toastAdvancement':
        case 'totem':
        case 'totem_or_advancement': playToastAdvancement(!!o.isChallenge, dest); break;
        default:
          if (!playEffect(norm, { dest: dest, gain: 0.88 })) playClick(dest);
          break;
      }
    }

    function playThunder(dest) {
      var c = readySfx(); if (!c) return;
      if (playSampleBuffer(c, 'thunder', { gain: 0.96, jitterMin: 0.92, jitterMax: 1.06, dest: dest })) return;
      try {
        playNoise(c, { noise: 'brown', filterType: 'lowpass', freqStart: 420, freqEnd: 58, q: 0.8, duration: 2.6, attack: 0.04, gain: 0.42, dest: dest });
        playTone(c, { type: 'sine', freqStart: 74, freqEnd: 26, duration: 1.5, attack: 0.05, gain: 0.26, dest: dest });
      } catch (_) {}
    }

    // --- Weather & Dimension Ambient Bed ---
    function desiredAmbientMode() {
      if (env.dimension === 'nether') return 'nether';
      if (env.dimension === 'end') return 'end';
      if (env.weather === 'rain' || env.weather === 'thunder') return env.weather;
      return 'none';
    }

    function stopThunderLoop() {
      if (thunderTimer) { clearTimeout(thunderTimer); thunderTimer = null; }
    }

    function scheduleThunder() {
      stopThunderLoop();
      if (env.weather !== 'thunder' || env.dimension !== 'overworld') return;
      thunderTimer = unrefTimer(setTimeout(function () {
        thunderTimer = null;
        if (env.weather !== 'thunder' || env.dimension !== 'overworld') return;
        if (ctx && ctx.state === 'running' && !muted) playThunder();
        scheduleThunder();
      }, Math.floor(rand(9000, 22000))));
    }

    function syncAmbientBed() {
      var mode = desiredAmbientMode();
      if (mode === 'thunder') {
        if (!thunderTimer) scheduleThunder();
      } else {
        stopThunderLoop();
      }
      if (!ctx || !ambientGain || !pinkBuf || !brownBuf) return;
      if (mode === ambMode && ambSrc) return;

      var now = ctx.currentTime;
      if (ambBedGain && ambSrc) {
        try {
          ambBedGain.gain.setTargetAtTime(0.0001, now, 0.25);
          var oldSrc = ambSrc;
          unrefTimer(setTimeout(function () { try { oldSrc.stop(); } catch (_) {} }, 900));
        } catch (_) {}
        ambSrc = null; ambFilter = null; ambBedGain = null;
      }
      ambMode = mode;
      if (mode === 'none') return;

      try {
        var useRainSample = (mode === 'rain' || mode === 'thunder') && !!sfxBuffers.rain_loop;
        var src = ctx.createBufferSource();
        if (useRainSample) {
          var rbuf = sfxBuffers.rain_loop;
          src.buffer = rbuf;
          src.loop = true;
          if (rbuf.duration > 0.25) {
            src.loopStart = 0.04;
            src.loopEnd = Math.max(0.2, rbuf.duration - 0.04);
          }
          var rg = ctx.createGain();
          var rLevel = mode === 'thunder' ? 0.34 : 0.24;
          rg.gain.setValueAtTime(0.0001, now);
          rg.gain.linearRampToValueAtTime(rLevel, now + 0.8);
          src.connect(rg); rg.connect(ambientGain);
          src.start(now, rbuf.duration > 0.25 ? 0.04 : 0);
          ambSrc = src; ambFilter = null; ambBedGain = rg;
          return;
        }

        if ((mode === 'rain' || mode === 'thunder') && sfxSampleMode !== 'procedural' && !sfxFailed.rain_loop) {
          loadClip('rain_loop');
        }

        src.buffer = (mode === 'rain' || mode === 'thunder') ? pinkBuf : brownBuf;
        src.loop = true;

        var flt = ctx.createBiquadFilter();
        flt.type = mode === 'rain' || mode === 'thunder' ? 'bandpass' : 'lowpass';
        flt.frequency.value = mode === 'thunder' ? 1450 : mode === 'rain' ? 1180 : mode === 'nether' ? 165 : 120;
        flt.Q.value = mode === 'end' ? 3.2 : 0.7;

        var g = ctx.createGain();
        var level = mode === 'thunder' ? 0.14 : mode === 'rain' ? 0.10 : mode === 'nether' ? 0.12 : 0.08;
        g.gain.setValueAtTime(0.0001, now);
        g.gain.linearRampToValueAtTime(level, now + 0.8);

        src.connect(flt); flt.connect(g); g.connect(ambientGain);
        src.start(now);
        ambSrc = src; ambFilter = flt; ambBedGain = g;
      } catch (_) {}
    }

    // --- Lush Procedural Multi-Track Music ---
    function selectTrackForState() {
      if (env.dragonActive && env.dimension === 'end') return 'boss';
      if (env.dimension === 'title') return 'title';
      if (env.dimension === 'nether') return 'nether';
      if (env.dimension === 'end') return 'end';
      return OVERWORLD_TRACKS[overworldIdx % OVERWORLD_TRACKS.length];
    }

    function playFeltPiano(audioCtx, freq, vel, dur, delay) {
      var now = audioCtx.currentTime + (delay || 0);
      var d = dur || 4.0;
      var lp = audioCtx.createBiquadFilter();
      lp.type = 'lowpass';
      lp.frequency.setValueAtTime(Math.min(2400, freq * 4.8), now);
      lp.frequency.exponentialRampToValueAtTime(Math.max(320, freq * 1.6), now + d * 0.72);

      var envG = audioCtx.createGain();
      envG.gain.setValueAtTime(0.0001, now);
      envG.gain.linearRampToValueAtTime(vel, now + 0.022);
      envG.gain.exponentialRampToValueAtTime(vel * 0.42, now + 0.42);
      envG.gain.exponentialRampToValueAtTime(0.0001, now + d);

      // Fundamental + warm detuned felt body + subtle 3rd harmonic
      var o1 = audioCtx.createOscillator(); o1.type = 'sine'; o1.frequency.setValueAtTime(freq, now);
      var o2 = audioCtx.createOscillator(), g2 = audioCtx.createGain();
      o2.type = 'triangle'; o2.frequency.setValueAtTime(freq * 2.001, now);
      g2.gain.setValueAtTime(0.16, now); g2.gain.exponentialRampToValueAtTime(0.012, now + Math.min(1.5, d * 0.45));
      var o3 = audioCtx.createOscillator(), g3 = audioCtx.createGain();
      o3.type = 'sine'; o3.frequency.setValueAtTime(freq * 3, now);
      g3.gain.setValueAtTime(0.045, now); g3.gain.exponentialRampToValueAtTime(0.0001, now + 0.30);

      o1.connect(lp); o2.connect(g2); g2.connect(lp); o3.connect(g3); g3.connect(lp);
      lp.connect(envG); envG.connect(musicGain);
      if (reverbNode) envG.connect(reverbNode);

      // Soft felt hammer thump
      if (pinkBuf) {
        var hSrc = audioCtx.createBufferSource(); hSrc.buffer = pinkBuf;
        var hFlt = audioCtx.createBiquadFilter(); hFlt.type = 'lowpass'; hFlt.frequency.value = 540;
        var hG = audioCtx.createGain();
        hG.gain.setValueAtTime(vel * 0.14, now); hG.gain.exponentialRampToValueAtTime(0.0001, now + 0.032);
        hSrc.connect(hFlt); hFlt.connect(hG); hG.connect(musicGain);
        hSrc.start(now, rand(0, 0.5), 0.04); hSrc.stop(now + 0.045);
      }

      o1.start(now); o2.start(now); o3.start(now);
      o1.stop(now + d + 0.05); o2.stop(now + d + 0.05); o3.stop(now + d + 0.05);
    }

    function playWarmPad(audioCtx, midiChord, dur, dark) {
      var now = audioCtx.currentTime;
      var d = dur || 7.2;
      var lp = audioCtx.createBiquadFilter();
      lp.type = 'lowpass';
      lp.frequency.setValueAtTime(dark ? 320 : 620, now);
      lp.frequency.linearRampToValueAtTime(dark ? 540 : 1080, now + d * 0.45);
      lp.frequency.linearRampToValueAtTime(dark ? 260 : 520, now + d);

      var envG = audioCtx.createGain();
      envG.gain.setValueAtTime(0.0001, now);
      envG.gain.linearRampToValueAtTime(dark ? 0.065 : 0.048, now + d * 0.30);
      envG.gain.exponentialRampToValueAtTime(0.0001, now + d);

      lp.connect(envG); envG.connect(musicGain);
      if (reverbNode) envG.connect(reverbNode);

      var count = Math.min(3, midiChord.length);
      for (var i = 0; i < count; i++) {
        var f = midiHz(midiChord[i]);
        for (var det = -1; det <= 1; det += 2) {
          var o = audioCtx.createOscillator();
          o.type = dark ? 'sawtooth' : 'triangle';
          o.frequency.setValueAtTime(f * (1 + det * 0.0022), now);
          o.connect(lp); o.start(now); o.stop(now + d + 0.05);
        }
      }
    }

    function playCelesta(audioCtx, freq, vel, delay) {
      var now = audioCtx.currentTime + (delay || 0);
      var d = 2.4;
      var g = audioCtx.createGain();
      g.gain.setValueAtTime(0.0001, now);
      g.gain.linearRampToValueAtTime(vel, now + 0.008);
      g.gain.exponentialRampToValueAtTime(0.0001, now + d);

      var o1 = audioCtx.createOscillator(); o1.type = 'sine'; o1.frequency.setValueAtTime(freq, now);
      var o2 = audioCtx.createOscillator(), g2 = audioCtx.createGain();
      o2.type = 'sine'; o2.frequency.setValueAtTime(freq * 2.756, now);
      g2.gain.setValueAtTime(0.14, now); g2.gain.exponentialRampToValueAtTime(0.0001, now + 0.45);

      o1.connect(g); o2.connect(g2); g2.connect(g);
      g.connect(musicGain);
      if (reverbNode) g.connect(reverbNode);
      o1.start(now); o2.start(now); o1.stop(now + d + 0.04); o2.stop(now + d + 0.04);
    }

    function scheduleMusic(ms) {
      if (musicTimer) { clearTimeout(musicTimer); musicTimer = null; }
      if (!musicRunning || !musicEnabled) return;
      musicTimer = unrefTimer(setTimeout(runMusicTick, ms));
    }

    function runMusicTick() {
      musicTimer = null;
      if (!musicRunning || !musicEnabled) return;
      if (!ctx || ctx.state !== 'running' || muted || masterVolume <= 0.001 || activeDisc) {
        scheduleMusic(2000);
        return;
      }

      try {
        var wanted = selectTrackForState();
        if (wanted !== trackKey) {
          trackKey = wanted;
          chordIdx = 0;
          phraseLeft = 0;
          bossStep = 0;
        }
        var tr = MUSIC_TRACKS[trackKey] || MUSIC_TRACKS.meadow;

        // Driving rhythmic boss ostinato
        if (tr.mode === 'boss') {
          var ch = tr.chords[Math.floor(bossStep / 8) % tr.chords.length];
          var bassMidi = ch[0] + ((bossStep % 4 === 2) ? 7 : 0);
          playFeltPiano(ctx, midiHz(bassMidi), 0.22, 0.55, 0);
          if (bossStep % 8 === 0) playWarmPad(ctx, ch, 3.6, true);
          if (bossStep % 2 === 0) {
            var mNote = tr.melody[(bossStep * 3 + Math.floor(Math.random() * 2)) % tr.melody.length];
            playFeltPiano(ctx, midiHz(mNote + 12), 0.14, 0.7, 0.02);
          }
          if (bossStep % 4 === 0) playCelesta(ctx, midiHz(ch[ch.length - 1] + 24), 0.07, 0);
          bossStep = (bossStep + 1) % 32;
          scheduleMusic(340);
          return;
        }

        if (phraseLeft <= 0) {
          chordIdx = (chordIdx + 1) % tr.chords.length;
          if (chordIdx === 0 && tr.mode === 'overworld') {
            overworldIdx = (overworldIdx + 1) % OVERWORLD_TRACKS.length;
            trackKey = OVERWORLD_TRACKS[overworldIdx];
            tr = MUSIC_TRACKS[trackKey];
          }
          phraseLeft = 3 + ((Math.random() * 4) | 0);
          var chord = tr.chords[chordIdx];
          var dark = tr.mode === 'nether' || tr.mode === 'end';
          playFeltPiano(ctx, midiHz(chord[0]), dark ? 0.15 : 0.16, 5.4, 0);
          if (Math.random() < tr.padChance) playWarmPad(ctx, chord, dark ? 8.5 : 7.2, dark);
          var top = chord[chord.length - 1];
          playFeltPiano(ctx, midiHz(top), 0.13, 4.6, rand(0.4, 0.85));
          if (Math.random() < tr.celestaChance) {
            playCelesta(ctx, midiHz(top + 12), 0.075, rand(0.7, 1.3));
          }
          scheduleMusic(Math.floor(rand(tr.gapMin + 500, tr.gapMax + 800)));
          return;
        }

        phraseLeft--;
        var step = pick([-2, -1, 1, 2, 3, -3]);
        lastMelIdx = clamp(lastMelIdx + step, 0, tr.melody.length - 1);
        var freq = midiHz(tr.melody[lastMelIdx]);
        var vel = rand(0.09, 0.16);
        var dur = rand(3.2, 5.0);
        playFeltPiano(ctx, freq, vel, dur, 0);

        if (Math.random() < 0.36) {
          var hIdx = clamp(lastMelIdx + pick([2, 3, -2]), 0, tr.melody.length - 1);
          playFeltPiano(ctx, midiHz(tr.melody[hIdx]), vel * 0.72, dur * 0.9, rand(0.45, 0.95));
        }
        if (Math.random() < tr.celestaChance * 0.65) {
          playCelesta(ctx, freq * 2, vel * 0.52, rand(0.25, 0.75));
        }

        var nextMs = phraseLeft === 0
          ? Math.floor(rand(tr.restMin, tr.restMax))
          : Math.floor(rand(tr.gapMin, tr.gapMax));
        scheduleMusic(nextMs);
      } catch (_) {
        scheduleMusic(4500);
      }
    }

    // --- Jukebox Music Disc Synth ---
    function attachDiscNodes() {
      if (!activeDisc || !ctx || !masterFilter) return;
      var g = ctx.createGain();
      g.gain.value = 0.001;
      var p = typeof ctx.createStereoPanner === 'function' ? ctx.createStereoPanner() : null;
      if (p) { g.connect(p); p.connect(sfxGain); if (sfxReverbSend) p.connect(sfxReverbSend); }
      else { g.connect(sfxGain); }
      activeDisc.gainNode = g;
      activeDisc.pannerNode = p;
      updateDiscSpatial();
    }

    function updateDiscSpatial() {
      if (!activeDisc || !activeDisc.gainNode || !ctx) return;
      var now = ctx.currentTime;
      if (typeof activeDisc.x === 'number' && isFinite(activeDisc.x)) {
        var sp = calcSpatial(activeDisc.x, activeDisc.y || 0, activeDisc.z || 0, 64);
        var level = sp.att * (musicEnabled ? Math.max(0.25, musicVolume) : 0.75);
        activeDisc.gainNode.gain.setTargetAtTime(level, now, 0.06);
        if (activeDisc.pannerNode) activeDisc.pannerNode.pan.setTargetAtTime(sp.pan, now, 0.06);
      } else {
        activeDisc.gainNode.gain.setTargetAtTime(0.75, now, 0.06);
      }
    }

    function tickDisc() {
      if (!activeDisc) return;
      var d = DISCS[activeDisc.discId] || DISCS.cat;
      var stepMs = (60000 / d.bpm) / 2; // eighth-note grid
      var idx = activeDisc.step % d.lead.length;
      activeDisc.step = (activeDisc.step + 1) % d.lead.length;

      if (ctx && ctx.state === 'running' && !muted && masterVolume > 0.001) {
        if (!activeDisc.gainNode) attachDiscNodes();
        var dest = activeDisc.gainNode;
        if (dest) {
          try {
            var leadM = d.lead[idx];
            var bassM = d.bass[idx];
            var arpM = d.arp[idx];
            var sd = (idx % 2 === 1) ? d.swing * (stepMs / 1000) : 0;
            if (leadM != null) {
              playTone(ctx, { type: d.leadWave, freqStart: midiHz(leadM), duration: (stepMs / 1000) * 1.45, delay: sd, attack: 0.008, filterFreq: d.leadWave === 'sawtooth' ? 1850 : 2800, gain: 0.20, dest: dest });
            }
            if (bassM != null) {
              playTone(ctx, { type: d.bassWave, freqStart: midiHz(bassM), duration: (stepMs / 1000) * 1.6, delay: sd, attack: 0.006, filterFreq: 560, gain: 0.24, dest: dest });
            }
            if (arpM != null) {
              playTone(ctx, { type: 'sine', freqStart: midiHz(arpM), duration: (stepMs / 1000) * 1.2, delay: sd, attack: 0.006, gain: 0.11, dest: dest });
            }
            if (d.kick[idx]) {
              playTone(ctx, { type: 'sine', freqStart: 132, freqEnd: 42, duration: 0.14, delay: sd, attack: 0.002, gain: 0.28, dest: dest });
            }
            if (d.hat[idx]) {
              playNoise(ctx, { noise: 'white', filterType: 'highpass', freqStart: 5400, duration: 0.045, delay: sd, attack: 0.001, gain: 0.10, dest: dest });
            }
          } catch (_) {}
        }
      }
      activeDisc.timer = unrefTimer(setTimeout(tickDisc, stepMs));
    }

    function playDisc(discId, wx, wy, wz) {
      stopDisc();
      var raw = typeof discId === 'string' ? discId.toLowerCase() : 'cat';
      if (raw.indexOf('disc_') === 0) raw = raw.slice(5);
      var key = DISCS[raw] ? raw : 'cat';
      activeDisc = {
        discId: key,
        x: typeof wx === 'number' ? wx : null,
        y: typeof wy === 'number' ? wy : null,
        z: typeof wz === 'number' ? wz : null,
        startedAt: Date.now(),
        step: 0,
        timer: null,
        gainNode: null,
        pannerNode: null
      };
      var c = ensureContext();
      if (c) attachDiscNodes();
      applyAudioParams();
      tickDisc();
      return getActiveDisc();
    }

    function stopDisc(wx, wy, wz) {
      if (!activeDisc) return;
      if (typeof wx === 'number' && typeof activeDisc.x === 'number') {
        if (Math.abs(wx - activeDisc.x) > 0.6 || Math.abs((wy || 0) - (activeDisc.y || 0)) > 0.6 || Math.abs((wz || 0) - (activeDisc.z || 0)) > 0.6) {
          return;
        }
      }
      if (activeDisc.timer) clearTimeout(activeDisc.timer);
      if (activeDisc.gainNode && ctx) {
        try {
          activeDisc.gainNode.gain.setTargetAtTime(0.0001, ctx.currentTime, 0.04);
          var gn = activeDisc.gainNode, pn = activeDisc.pannerNode;
          unrefTimer(setTimeout(function () {
            try { gn.disconnect(); if (pn) pn.disconnect(); } catch (_) {}
          }, 250));
        } catch (_) {}
      }
      activeDisc = null;
      applyAudioParams();
    }

    function getActiveDisc() {
      if (!activeDisc) return null;
      return {
        discId: activeDisc.discId,
        x: activeDisc.x,
        y: activeDisc.y,
        z: activeDisc.z,
        startedAt: activeDisc.startedAt
      };
    }

    // --- Note Block Synth (10 Instruments, 0..24 Semitones from F#3) ---
    function playNoteBlock(pitch0to24, instrument, wx, wy, wz) {
      var c = readySfx(); if (!c) return;
      var dest = makeSpatialDest(c, wx, wy, wz, 48, 1.0);
      if (dest === null) return;
      var semi = clamp(Math.round(pitch0to24 || 0), 0, 24);
      var key = typeof instrument === 'string' ? instrument.toLowerCase() : 'harp';
      var spec = NOTE_INSTRUMENTS[key] || NOTE_INSTRUMENTS.harp;
      var freq = 184.9972 * Math.pow(2, (semi + (spec.oct || 0) * 12) / 12);

      try {
        if (spec.perc === 'kick') {
          playTone(c, { type: 'sine', freqStart: Math.max(70, freq * 2.4), freqEnd: 38, duration: spec.dur, attack: 0.002, gain: spec.gain, dest: dest });
          playNoise(c, { noise: 'brown', filterType: 'lowpass', freqStart: 320, freqEnd: 80, duration: 0.08, gain: 0.16, dest: dest });
        } else if (spec.perc === 'snare') {
          playNoise(c, { noise: 'white', filterType: 'bandpass', freqStart: 1800 + semi * 90, freqEnd: 900, q: 1.3, duration: spec.dur, attack: 0.002, gain: spec.gain, dest: dest });
          playTone(c, { type: 'triangle', freqStart: freq * 0.85, freqEnd: freq * 0.45, duration: 0.09, attack: 0.002, gain: 0.16, dest: dest });
        } else if (spec.perc === 'hat') {
          playNoise(c, { noise: 'white', filterType: 'highpass', freqStart: 4200 + semi * 160, duration: spec.dur, attack: 0.001, gain: spec.gain, dest: dest });
        } else {
          playTone(c, {
            type: spec.wave, freqStart: freq, freqEnd: freq,
            duration: spec.dur, attack: spec.atk,
            filterFreq: spec.lp, filterEnd: spec.pluck ? Math.max(260, freq * 1.4) : undefined,
            gain: spec.gain, dest: dest
          });
          if (spec.harm) {
            playTone(c, { type: 'sine', freqStart: freq * spec.harm, duration: spec.dur * 0.45, attack: 0.003, gain: spec.gain * 0.34, dest: dest });
          }
          if (spec.breath) {
            playNoise(c, { noise: 'pink', filterType: 'bandpass', freqStart: freq * 2, freqEnd: freq * 1.8, q: 4.5, duration: spec.dur * 0.65, attack: 0.04, gain: 0.05, dest: dest });
          }
        }
      } catch (_) {}
    }

    // --- Lifecycle & Control Setters ---
    function startMusic() {
      musicRunning = true;
      if (!musicEnabled) return;
      if (!musicTimer) scheduleMusic(ctx && ctx.state === 'running' ? 500 : 2000);
    }

    function stopMusic() {
      musicRunning = false;
      if (musicTimer) { clearTimeout(musicTimer); musicTimer = null; }
    }

    function setMusicEnabled(enabled) {
      musicEnabled = !!enabled;
      applyAudioParams();
      if (!musicEnabled) {
        if (musicTimer) { clearTimeout(musicTimer); musicTimer = null; }
      } else if (musicRunning && !musicTimer) {
        scheduleMusic(600);
      }
    }

    function setMasterVolume(v) {
      if (typeof v !== 'number' || !isFinite(v)) return;
      masterVolume = clamp(v, 0, 1);
      applyAudioParams();
    }

    function setSfxVolume(v) {
      if (typeof v !== 'number' || !isFinite(v)) return;
      sfxVolume = clamp(v, 0, 1);
      applyAudioParams();
    }

    function setMusicVolume(v) {
      if (typeof v !== 'number' || !isFinite(v)) return;
      musicVolume = clamp(v, 0, 1);
      applyAudioParams();
      updateDiscSpatial();
    }

    function setVolumes(vols) {
      if (!vols || typeof vols !== 'object') return;
      if (typeof vols.master === 'number' && isFinite(vols.master)) masterVolume = clamp(vols.master, 0, 1);
      if (typeof vols.sfx === 'number' && isFinite(vols.sfx)) sfxVolume = clamp(vols.sfx, 0, 1);
      if (typeof vols.music === 'number' && isFinite(vols.music)) musicVolume = clamp(vols.music, 0, 1);
      applyAudioParams();
      updateDiscSpatial();
    }

    function setMuted(isMuted) { muted = !!isMuted; applyAudioParams(); }
    function setEnabled(enabled) { muted = !enabled; applyAudioParams(); }

    function setUnderwater(flag) {
      var u = !!flag;
      if (env.underwater === u) return;
      env.underwater = u;
      applyAudioParams();
    }

    function setCaveReverb(amount) {
      if (typeof amount !== 'number' || !isFinite(amount)) return;
      env.caveReverb = clamp(amount, 0, 1);
      applyAudioParams();
    }

    function setDimension(dim) {
      if (!dim || typeof dim !== 'string') return;
      var d = dim.toLowerCase();
      if (d !== 'overworld' && d !== 'nether' && d !== 'end' && d !== 'title') d = 'overworld';
      if (env.dimension === d) return;
      env.dimension = d;
      applyAudioParams();
      syncAmbientBed();
      if (musicRunning && musicEnabled) {
        phraseLeft = 0;
        if (musicTimer) scheduleMusic(450);
      }
    }

    function setWeather(w) {
      if (!w || typeof w !== 'string') return;
      var nw = w.toLowerCase();
      if (env.weather === nw) return;
      env.weather = nw;
      syncAmbientBed();
    }

    function setAmbientState(st) {
      if (!st || typeof st !== 'object') return;
      var changedBed = false;
      var changedTrack = false;
      if (st.underwater !== undefined) env.underwater = !!st.underwater;
      if (typeof st.caveDepth === 'number' && isFinite(st.caveDepth)) env.caveReverb = clamp(st.caveDepth, 0, 1);
      if (typeof st.caveReverb === 'number' && isFinite(st.caveReverb)) env.caveReverb = clamp(st.caveReverb, 0, 1);

      var nextDim = env.dimension;
      if (typeof st.dimension === 'string') nextDim = st.dimension.toLowerCase();
      else if (st.inTitle) nextDim = 'title';
      else if (st.inEnd) nextDim = 'end';
      else if (st.inNether) nextDim = 'nether';
      else if (st.inNether === false && st.inEnd === false && st.inTitle !== true) nextDim = 'overworld';

      if (nextDim !== env.dimension) {
        env.dimension = nextDim;
        changedBed = true;
        changedTrack = true;
      }
      if (typeof st.weather === 'string' && st.weather.toLowerCase() !== env.weather) {
        env.weather = st.weather.toLowerCase();
        changedBed = true;
      }
      if (st.dragonActive !== undefined && !!st.dragonActive !== env.dragonActive) {
        env.dragonActive = !!st.dragonActive;
        changedTrack = true;
      }
      applyAudioParams();
      if (changedBed) syncAmbientBed();
      if (changedTrack && musicRunning && musicEnabled) {
        phraseLeft = 0;
        if (musicTimer) scheduleMusic(400);
      }
    }

    return {
      init: ensureContext,
      unlock: ensureContext,
      resume: ensureContext,
      getCaptureStream: getCaptureStream,
      createCaptureStream: getCaptureStream,
      getMediaStream: getCaptureStream,
      getPolyphonyStats: getPolyphonyStats,
      preloadSfx: preloadSfx,
      setSfxBasePath: setSfxBasePath,
      getSfxStatus: getSfxStatus,
      getSfxManifest: getSfxManifest,
      hasLoadedSfx: hasLoadedSfx,
      selectClipVariation: selectClipVariation,
      computeSpatial: calcSpatialFrom,
      setEnabled: setEnabled,
      isEnabled: function () { return !muted; },
      setMuted: setMuted,
      isMuted: function () { return muted; },
      setVolume: setMasterVolume,
      setMasterVolume: setMasterVolume,
      getMasterVolume: function () { return masterVolume; },
      setSfxVolume: setSfxVolume,
      getSfxVolume: function () { return sfxVolume; },
      setMusicVolume: setMusicVolume,
      getMusicVolume: function () { return musicVolume; },
      setVolumes: setVolumes,
      getVolumes: function () {
        return {
          master: masterVolume,
          sfx: sfxVolume,
          music: musicVolume,
          muted: muted,
          musicEnabled: musicEnabled
        };
      },
      setMusicEnabled: setMusicEnabled,
      isMusicEnabled: function () { return musicEnabled; },
      setUnderwater: setUnderwater,
      setCaveReverb: setCaveReverb,
      setDimension: setDimension,
      setWeather: setWeather,
      setAmbientState: setAmbientState,
      updateListener: updateListener,
      play: play,
      playEffect: playEffect,
      playSpatial: playSpatial,
      playAt: playAt,
      playMob: playMob,
      playMobSound: playMobSound,
      playStep: playStep,
      playDig: playDig,
      playBreak: playBreak,
      playBreakTool: playBreakTool,
      playPlace: playPlace,
      playPickup: playPickup,
      playPop: playPickup,
      playHurt: playHurt,
      playHit: playHit,
      playSwing: playSwing,
      playArrowHit: playArrowHit,
      playMobHurt: playMobHurt,
      playMobAmbient: playMobAmbient,
      playMobDeath: playMobDeath,
      playCrit: playCrit,
      playShieldBlock: playShieldBlock,
      playEat: playEat,
      playEatCrunch: playEatCrunch,
      playBurp: playBurp,
      playSplash: playSplash,
      playSwim: playSwim,
      playClick: playClick,
      playUiClick: playClick,
      playRedstoneClick: playRedstoneClick,
      playLeverClick: playLeverClick,
      playButtonClick: playButtonClick,
      playHoeTill: playHoeTill,
      playBoatPaddle: playBoatPaddle,
      playChestOpen: playChestOpen,
      playChestClose: playChestClose,
      playEnchant: playEnchant,
      playVillagerTrade: playVillagerTrade,
      playBreedHearts: playBreedHearts,
      playFuse: playFuse,
      playTntFuse: playFuse,
      playExplosion: playExplosion,
      playCrystalBreak: playCrystalBreak,
      playEndPortalOpen: playEndPortalOpen,
      playDragonRoar: playDragonRoar,
      playDragonWing: playDragonWing,
      playDragonDeath: playDragonDeath,
      playBowDraw: playBowDraw,
      playBow: playBow,
      playBowRelease: playBowRelease,
      playBowShoot: playBowRelease,
      playXpOrb: playXpOrb,
      playLevelUp: playLevelUp,
      playDoor: playDoor,
      playDoorOpen: playDoorOpen,
      playDoorClose: playDoorClose,
      playTrapdoor: playTrapdoor,
      playFenceGate: playFenceGate,
      playBucket: playBucket,
      playBucketFill: playBucketFill,
      playBucketEmpty: playBucketEmpty,
      playFizz: playFizz,
      playFireExtinguish: playFireExtinguish,
      playPortal: playPortal,
      playFlint: playFlint,
      playFlintSteel: playFlint,
      playFireIgnite: playFireIgnite,
      playSleep: playSleep,
      playAnvilUse: playAnvilUse,
      playAnvilClang: playAnvilUse,
      playBrewFinish: playBrewFinish,
      playDrink: playDrink,
      playPiston: playPiston,
      playMinecartRoll: playMinecartRoll,
      playWitherSpawn: playWitherSpawn,
      playWitherShoot: playWitherShoot,
      playWitherDeath: playWitherDeath,
      playEyeThrow: playEyeThrow,
      playEnderChestOpen: playEnderChestOpen,
      playElytraWind: playElytraWind,
      playFireworkLaunch: playFireworkLaunch,
      playFireworkBlast: playFireworkBlast,
      playBellRing: playBellRing,
      playAmethystChime: playAmethystChime,
      playSculkStep: playSculkStep,
      playSculkSensor: playSculkSensor,
      playSculkShriek: playSculkShriek,
      playWardenHeartbeat: playWardenHeartbeat,
      playWardenRoar: playWardenRoar,
      playWardenSonicBoom: playWardenSonicBoom,
      playSonicBoom: playWardenSonicBoom,
      playIronGolemHit: playIronGolemHit,
      playFishingCast: playFishingCast,
      playFishingSplash: playFishingSplash,
      playFishingReel: playFishingReel,
      playCampfireCrackle: playCampfireCrackle,
      playFireCrackle: playFireCrackle,
      playAdvancement: playAdvancement,
      playTotem: playTotem,
      playToastAdvancement: playToastAdvancement,
      playThunder: playThunder,
      playDisc: playDisc,
      stopDisc: stopDisc,
      getActiveDisc: getActiveDisc,
      playNoteBlock: playNoteBlock,
      startMusic: startMusic,
      stopMusic: stopMusic
    };
  }

  var engine = createAudioEngine();

  function AudioFacade() {
    if (!(this instanceof AudioFacade)) return singleton;
    return singleton;
  }

  var methodNames = Object.keys(engine);
  for (var i = 0; i < methodNames.length; i++) {
    var name = methodNames[i];
    AudioFacade.prototype[name] = engine[name];
    AudioFacade[name] = engine[name];
  }

  var singleton = Object.create(AudioFacade.prototype);
  MC.Audio = AudioFacade;
})(typeof window !== 'undefined' ? (window.MC = window.MC || {}) : (globalThis.MC = globalThis.MC || {}));
