(function (MC) {
  'use strict';

  var TABS = Object.freeze([
    Object.freeze({ id: 'story', title: 'Story', iconId: 1 }),
    Object.freeze({ id: 'nether', title: 'Nether', iconId: 44 }),
    Object.freeze({ id: 'end', title: 'The End', iconId: 60 }),
    Object.freeze({ id: 'adventure', title: 'Adventure', iconId: 136 }),
    Object.freeze({ id: 'husbandry', title: 'Husbandry', iconId: 178 })
  ]);

  var LIST = Object.freeze([
    // Story (12)
    Object.freeze({
      id: 'root',
      tab: 'story',
      title: 'Taking Inventory',
      desc: 'Open your inventory to begin your adventure.',
      iconId: 1,
      parent: null,
      challenge: false
    }),
    Object.freeze({
      id: 'mine_wood',
      tab: 'story',
      title: 'Getting Wood',
      desc: 'Punch a tree until a block of wood pops out.',
      iconId: 14,
      parent: 'root',
      challenge: false
    }),
    Object.freeze({
      id: 'craft_bench',
      tab: 'story',
      title: 'Benchmaking',
      desc: 'Craft a workbench with four blocks of wooden planks.',
      iconId: 28,
      parent: 'mine_wood',
      challenge: false
    }),
    Object.freeze({
      id: 'craft_pickaxe',
      tab: 'story',
      title: 'Time to Mine!',
      desc: 'Use planks and sticks to make a pickaxe.',
      iconId: 110,
      parent: 'craft_bench',
      challenge: false
    }),
    Object.freeze({
      id: 'upgrade_tools',
      tab: 'story',
      title: 'Getting an Upgrade',
      desc: 'Construct a better pickaxe from stone, iron, or diamond.',
      iconId: 111,
      parent: 'craft_pickaxe',
      challenge: false
    }),
    Object.freeze({
      id: 'craft_furnace',
      tab: 'story',
      title: 'Hot Topic',
      desc: 'Construct a furnace out of eight cobblestone blocks.',
      iconId: 29,
      parent: 'craft_pickaxe',
      challenge: false
    }),
    Object.freeze({
      id: 'smelt_iron',
      tab: 'story',
      title: 'Acquire Hardware',
      desc: 'Smelt an iron ingot in a furnace.',
      iconId: 102,
      parent: 'craft_furnace',
      challenge: false
    }),
    Object.freeze({
      id: 'mine_diamond',
      tab: 'story',
      title: 'Diamonds!',
      desc: 'Acquire diamonds with your iron tools.',
      iconId: 104,
      parent: 'smelt_iron',
      challenge: false
    }),
    Object.freeze({
      id: 'equip_armor',
      tab: 'story',
      title: 'Suit Up',
      desc: 'Protect yourself with a piece of armor.',
      iconId: 147,
      parent: 'smelt_iron',
      challenge: false
    }),
    Object.freeze({
      id: 'enchant_item',
      tab: 'story',
      title: 'Enchanter',
      desc: 'Enchant an item at an Enchanting Table.',
      iconId: 63,
      parent: 'mine_diamond',
      challenge: false
    }),
    Object.freeze({
      id: 'anvil_use',
      tab: 'story',
      title: 'Heavy Metal',
      desc: 'Repair, rename, or combine gear on an Anvil.',
      iconId: 74,
      parent: 'smelt_iron',
      challenge: false
    }),
    Object.freeze({
      id: 'enter_nether',
      tab: 'story',
      title: 'We Need to Go Deeper',
      desc: 'Build, light, and enter a Nether Portal.',
      iconId: 43,
      parent: 'mine_diamond',
      challenge: false
    }),

    // Nether (5)
    Object.freeze({
      id: 'find_fortress',
      tab: 'nether',
      title: 'A Terrible Fortress',
      desc: 'Break your way into a Nether Fortress.',
      iconId: 76,
      parent: null,
      challenge: false
    }),
    Object.freeze({
      id: 'get_blaze_rod',
      tab: 'nether',
      title: 'Into Fire',
      desc: 'Relieve a Blaze of its rod.',
      iconId: 169,
      parent: 'find_fortress',
      challenge: false
    }),
    Object.freeze({
      id: 'brew_potion',
      tab: 'nether',
      title: 'Local Brewery',
      desc: 'Brew a potion at a Brewing Stand.',
      iconId: 312,
      parent: 'get_blaze_rod',
      challenge: false
    }),
    Object.freeze({
      id: 'summon_wither',
      tab: 'nether',
      title: 'Withering Heights',
      desc: 'Summon the Wither from Soul Sand and Wither Skeleton Skulls.',
      iconId: 301,
      parent: 'find_fortress',
      challenge: true
    }),
    Object.freeze({
      id: 'kill_wither',
      tab: 'nether',
      title: 'Beaconator',
      desc: 'Defeat the Wither and claim its Nether Star.',
      iconId: 320,
      parent: 'summon_wither',
      challenge: true
    }),

    // The End (5)
    Object.freeze({
      id: 'follow_ender_eye',
      tab: 'end',
      title: 'Eye Spy',
      desc: 'Follow an Eye of Ender toward a Stronghold.',
      iconId: 171,
      parent: null,
      challenge: false
    }),
    Object.freeze({
      id: 'enter_end',
      tab: 'end',
      title: 'The End?',
      desc: 'Enter the End Portal.',
      iconId: 60,
      parent: 'follow_ender_eye',
      challenge: false
    }),
    Object.freeze({
      id: 'kill_dragon',
      tab: 'end',
      title: 'Free the End',
      desc: 'Slay the Ender Dragon. Good luck!',
      iconId: 125,
      parent: 'enter_end',
      challenge: true
    }),
    Object.freeze({
      id: 'dragon_egg',
      tab: 'end',
      title: 'The Next Generation',
      desc: 'Hold the Dragon Egg.',
      iconId: 73,
      parent: 'kill_dragon',
      challenge: false
    }),
    Object.freeze({
      id: 'equip_elytra',
      tab: 'end',
      title: "Sky's the Limit",
      desc: 'Find and glide with a pair of Elytra.',
      iconId: 322,
      parent: 'kill_dragon',
      challenge: true
    }),

    // Adventure (5)
    Object.freeze({
      id: 'kill_mob',
      tab: 'adventure',
      title: 'Monster Hunter',
      desc: 'Kill any hostile monster.',
      iconId: 124,
      parent: null,
      challenge: false
    }),
    Object.freeze({
      id: 'shoot_bow',
      tab: 'adventure',
      title: 'Take Aim',
      desc: 'Shoot something with an arrow.',
      iconId: 136,
      parent: 'kill_mob',
      challenge: false
    }),
    Object.freeze({
      id: 'trade_villager',
      tab: 'adventure',
      title: 'What a Deal!',
      desc: 'Successfully trade with a Villager.',
      iconId: 176,
      parent: null,
      challenge: false
    }),
    Object.freeze({
      id: 'ride_minecart',
      tab: 'adventure',
      title: 'On A Rail',
      desc: 'Travel by Minecart along a rail track.',
      iconId: 321,
      parent: null,
      challenge: false
    }),
    Object.freeze({
      id: 'play_jukebox',
      tab: 'adventure',
      title: 'Music to My Ears',
      desc: 'Play a Music Disc in a Jukebox.',
      iconId: 89,
      parent: null,
      challenge: false
    }),

    // Husbandry (3)
    Object.freeze({
      id: 'tame_wolf',
      tab: 'husbandry',
      title: 'Best Friends Forever',
      desc: 'Tame a wild Wolf.',
      iconId: 155,
      parent: null,
      challenge: false
    }),
    Object.freeze({
      id: 'breed_animal',
      tab: 'husbandry',
      title: 'The Parrots and the Bats',
      desc: 'Breed two animals together.',
      iconId: 178,
      parent: null,
      challenge: false
    }),
    Object.freeze({
      id: 'catch_fish',
      tab: 'husbandry',
      title: 'Fishy Business',
      desc: 'Catch a fish with a Fishing Rod.',
      iconId: 327,
      parent: null,
      challenge: false
    })
  ]);

  // Pre-indexed graph lookup tables
  var BY_ID = Object.create(null);
  var BY_TAB = Object.create(null);
  var CHILDREN = Object.create(null);
  var TAB_IDS = [];

  (function buildIndexes() {
    var i, tab, adv;
    for (i = 0; i < TABS.length; i++) {
      tab = TABS[i];
      TAB_IDS.push(tab.id);
      BY_TAB[tab.id] = [];
    }
    for (i = 0; i < LIST.length; i++) {
      adv = LIST[i];
      BY_ID[adv.id] = adv;
      CHILDREN[adv.id] = [];
      if (!BY_TAB[adv.tab]) BY_TAB[adv.tab] = [];
      BY_TAB[adv.tab].push(adv);
    }
    for (i = 0; i < LIST.length; i++) {
      adv = LIST[i];
      if (adv.parent && CHILDREN[adv.parent]) {
        CHILDREN[adv.parent].push(adv);
      }
    }
  })();

  // Canonical ID lookup sets (Wave 1 + Wave 2 frozen IDs, independent of registry load order)
  var LOG_IDS = {
    14: true,  // OAK_LOG
    17: true,  // BIRCH_LOG
    20: true,  // SPRUCE_LOG
    190: true, // JUNGLE_LOG
    194: true, // ACACIA_LOG
    199: true, // CHERRY_LOG
    203: true, // CRIMSON_STEM
    208: true  // WARPED_STEM
  };

  var ALL_PICKAXE_IDS = {
    110: true, // WOOD_PICKAXE
    111: true, // STONE_PICKAXE
    112: true, // IRON_PICKAXE
    113: true  // DIAMOND_PICKAXE
  };

  var UPGRADED_PICKAXE_IDS = {
    111: true, // STONE_PICKAXE
    112: true, // IRON_PICKAXE
    113: true  // DIAMOND_PICKAXE
  };

  var ARMOR_IDS = {
    142: true, 143: true, 144: true, 145: true, // Leather
    146: true, 147: true, 148: true, 149: true, // Iron
    150: true, 151: true, 152: true, 153: true, // Diamond
    322: true                                   // Elytra
  };

  var HOSTILE_MOBS = {
    zombie: true,
    baby_zombie: true,
    skeleton: true,
    spider: true,
    creeper: true,
    enderman: true,
    slime: true,
    witch: true,
    ghast: true,
    zombified_piglin: true,
    blaze: true,
    magma_cube: true,
    ender_dragon: true,
    dragon: true,
    wither: true,
    wither_skeleton: true
  };

  // Mutable runtime state
  var unlockedMap = Object.create(null);
  var toastQueue = [];
  var listeners = [];

  function hasOwn(obj, key) {
    return Object.prototype.hasOwnProperty.call(obj, key);
  }

  function extractId(payload) {
    if (typeof payload === 'number' && isFinite(payload)) return payload;
    if (!payload || typeof payload !== 'object') return -1;
    if (typeof payload.id === 'number') return payload.id;
    if (typeof payload.itemId === 'number') return payload.itemId;
    if (typeof payload.blockId === 'number') return payload.blockId;
    if (typeof payload.resultId === 'number') return payload.resultId;
    return -1;
  }

  function extractString(payload, keys) {
    if (typeof payload === 'string') return payload.trim().toLowerCase();
    if (!payload || typeof payload !== 'object') return '';
    for (var i = 0; i < keys.length; i++) {
      var v = payload[keys[i]];
      if (typeof v === 'string' && v.trim().length > 0) {
        return v.trim().toLowerCase();
      }
    }
    return '';
  }

  function isHostileMob(mobType, payload) {
    if (payload && typeof payload === 'object') {
      if (payload.hostile === true) return true;
      if (payload.hostile === false) return false;
    }
    if (!mobType) return false;
    return !!HOSTILE_MOBS[mobType];
  }

  function getById(id) {
    if (typeof id !== 'string') return null;
    return hasOwn(BY_ID, id) ? BY_ID[id] : null;
  }

  function getByTab(tabId) {
    if (typeof tabId !== 'string' || !hasOwn(BY_TAB, tabId)) return [];
    return BY_TAB[tabId].slice();
  }

  function getParent(id) {
    var adv = getById(id);
    if (!adv || !adv.parent) return null;
    return getById(adv.parent);
  }

  function getChildren(id) {
    if (typeof id !== 'string' || !hasOwn(CHILDREN, id)) return [];
    return CHILDREN[id].slice();
  }

  function getPrerequisites(id) {
    var adv = getById(id);
    if (!adv) return [];
    var chain = [];
    var seen = Object.create(null);
    seen[adv.id] = true;
    var cur = adv.parent ? getById(adv.parent) : null;
    while (cur && !seen[cur.id]) {
      seen[cur.id] = true;
      chain.push(cur);
      cur = cur.parent ? getById(cur.parent) : null;
    }
    chain.reverse();
    return chain;
  }

  function isUnlocked(id) {
    return typeof id === 'string' && hasOwn(unlockedMap, id);
  }

  function arePrerequisitesMet(id) {
    var adv = getById(id);
    if (!adv) return false;
    var prereqs = getPrerequisites(id);
    for (var i = 0; i < prereqs.length; i++) {
      if (!isUnlocked(prereqs[i].id)) return false;
    }
    return true;
  }

  function isAvailable(id) {
    var adv = getById(id);
    if (!adv || isUnlocked(adv.id)) return false;
    return arePrerequisitesMet(adv.id);
  }

  function getAvailable() {
    var out = [];
    for (var i = 0; i < LIST.length; i++) {
      if (isAvailable(LIST[i].id)) out.push(LIST[i]);
    }
    return out;
  }

  function createToast(adv, ts) {
    return {
      id: adv.id,
      tab: adv.tab,
      title: adv.title,
      desc: adv.desc,
      iconId: adv.iconId,
      challenge: !!adv.challenge,
      header: adv.challenge ? 'Challenge Complete!' : 'Advancement Made!',
      timestamp: ts
    };
  }

  function notifyAudio(isChallenge) {
    if (MC.Audio && typeof MC.Audio.playToastAdvancement === 'function') {
      try {
        MC.Audio.playToastAdvancement(!!isChallenge);
      } catch (e) {
        // Ignore audio errors when WebAudio is locked or absent
      }
    }
  }

  function notifyListeners(adv, toast) {
    if (listeners.length === 0) return;
    var snapshot = listeners.slice();
    for (var i = 0; i < snapshot.length; i++) {
      try {
        snapshot[i](adv, toast);
      } catch (e) {
        // Isolate subscriber errors so unlocking never fails
      }
    }
  }

  function unlockSingle(adv, opts) {
    if (!adv || isUnlocked(adv.id)) return false;
    var ts = (opts && typeof opts.timestamp === 'number' && isFinite(opts.timestamp) && opts.timestamp > 0)
      ? Math.floor(opts.timestamp)
      : Date.now();
    unlockedMap[adv.id] = ts;

    var silent = !!(opts && opts.silent);
    if (!silent) {
      var toast = createToast(adv, ts);
      toastQueue.push(toast);
      notifyAudio(!!adv.challenge);
      notifyListeners(adv, toast);
    }
    return true;
  }

  function unlock(id, opts) {
    var adv = getById(id);
    if (!adv || isUnlocked(adv.id)) return false;

    if (opts && opts.requireParent === true) {
      if (!arePrerequisitesMet(adv.id)) return false;
    }

    if (opts && opts.unlockParents === true) {
      var prereqs = getPrerequisites(adv.id);
      var parentOpts = {
        silent: !!(opts.silent || opts.silentParents),
        timestamp: opts.timestamp
      };
      for (var i = 0; i < prereqs.length; i++) {
        unlockSingle(prereqs[i], parentOpts);
      }
    }

    return unlockSingle(adv, opts);
  }

  function unlockWithPrerequisites(id, opts) {
    var adv = getById(id);
    if (!adv) return [];
    var newlyUnlocked = [];
    var prereqs = getPrerequisites(adv.id);
    var parentOpts = {
      silent: !!(opts && (opts.silent || opts.silentParents)),
      timestamp: opts && opts.timestamp
    };
    for (var i = 0; i < prereqs.length; i++) {
      if (unlockSingle(prereqs[i], parentOpts)) {
        newlyUnlocked.push(prereqs[i].id);
      }
    }
    if (unlockSingle(adv, opts)) {
      newlyUnlocked.push(adv.id);
    }
    return newlyUnlocked;
  }

  function revoke(id) {
    if (id === 'all') {
      var hadAny = Object.keys(unlockedMap).length > 0;
      reset();
      return hadAny;
    }
    if (typeof id !== 'string' || !hasOwn(unlockedMap, id)) return false;
    delete unlockedMap[id];
    for (var i = toastQueue.length - 1; i >= 0; i--) {
      if (toastQueue[i].id === id) toastQueue.splice(i, 1);
    }
    return true;
  }

  function grantAll(opts) {
    var silent = !!(opts && opts.silent);
    var newlyUnlocked = [];
    var anyChallenge = false;
    for (var i = 0; i < LIST.length; i++) {
      var adv = LIST[i];
      if (!isUnlocked(adv.id)) {
        // Suppress per-item audio burst during bulk grant; play once at the end
        if (unlockSingle(adv, { silent: true })) {
          newlyUnlocked.push(adv.id);
          if (adv.challenge) anyChallenge = true;
          if (!silent) {
            var toast = createToast(adv, unlockedMap[adv.id]);
            toastQueue.push(toast);
            notifyListeners(adv, toast);
          }
        }
      }
    }
    if (!silent && newlyUnlocked.length > 0) {
      notifyAudio(anyChallenge);
    }
    return newlyUnlocked;
  }

  function reset() {
    unlockedMap = Object.create(null);
    toastQueue.length = 0;
  }

  function emit(eventName, payload) {
    if (typeof eventName !== 'string' || !eventName) return [];
    var ev = eventName.trim().toLowerCase();
    var newly = [];

    function tryUnlock(id) {
      if (unlock(id)) newly.push(id);
    }

    var id = extractId(payload);

    switch (ev) {
      // Story: Inventory & Gathering
      case 'open_inventory':
      case 'inventory_open':
      case 'inventory':
      case 'root':
        tryUnlock('root');
        break;

      case 'mine_wood':
      case 'chop_wood':
        tryUnlock('mine_wood');
        break;

      case 'mine':
      case 'block_break':
      case 'break_block':
      case 'mine_block':
        if (LOG_IDS[id]) tryUnlock('mine_wood');
        if (id === 26 || id === 104) tryUnlock('mine_diamond');
        if (id === 73) tryUnlock('dragon_egg');
        break;

      case 'pickup':
      case 'item_pickup':
      case 'obtain':
      case 'inventory_add':
        if (LOG_IDS[id]) tryUnlock('mine_wood');
        if (id === 28) tryUnlock('craft_bench');
        if (ALL_PICKAXE_IDS[id]) tryUnlock('craft_pickaxe');
        if (UPGRADED_PICKAXE_IDS[id]) tryUnlock('upgrade_tools');
        if (id === 29) tryUnlock('craft_furnace');
        if (id === 102) tryUnlock('smelt_iron');
        if (id === 104 || id === 26) tryUnlock('mine_diamond');
        if (id === 169) tryUnlock('get_blaze_rod');
        if (id === 73) tryUnlock('dragon_egg');
        break;

      // Story: Crafting & Smelting
      case 'craft':
      case 'item_craft':
        if (id === 28) tryUnlock('craft_bench');
        if (ALL_PICKAXE_IDS[id]) tryUnlock('craft_pickaxe');
        if (UPGRADED_PICKAXE_IDS[id]) tryUnlock('upgrade_tools');
        if (id === 29) tryUnlock('craft_furnace');
        break;

      case 'craft_bench':
      case 'craft_table':
        tryUnlock('craft_bench');
        break;

      case 'craft_pickaxe':
        tryUnlock('craft_pickaxe');
        if (UPGRADED_PICKAXE_IDS[id]) tryUnlock('upgrade_tools');
        break;

      case 'upgrade_tools':
      case 'upgrade_pickaxe':
        tryUnlock('craft_pickaxe');
        tryUnlock('upgrade_tools');
        break;

      case 'craft_furnace':
        tryUnlock('craft_furnace');
        break;

      case 'smelt':
      case 'furnace_take':
      case 'furnace_smelt':
        if (id === 102 || id === -1) {
          if (id === 102) tryUnlock('smelt_iron');
        }
        break;

      case 'smelt_iron':
        tryUnlock('smelt_iron');
        break;

      case 'mine_diamond':
      case 'diamond':
        tryUnlock('mine_diamond');
        break;

      // Story: Equipment, Enchanting & Anvil
      case 'equip':
      case 'equip_armor':
      case 'armor_equip':
        if (ev !== 'equip' || id === -1 || ARMOR_IDS[id]) {
          tryUnlock('equip_armor');
        }
        if (id === 322) {
          tryUnlock('equip_elytra');
        }
        break;

      case 'enchant':
      case 'enchant_item':
      case 'item_enchant':
        tryUnlock('enchant_item');
        break;

      case 'anvil':
      case 'anvil_use':
      case 'use_anvil':
        tryUnlock('anvil_use');
        break;

      // Dimensions & Structures
      case 'dimension':
      case 'change_dimension':
      case 'enter_dimension':
      case 'portal': {
        var dim = extractString(payload, ['dimension', 'to', 'name', 'target']);
        if (dim === 'nether') tryUnlock('enter_nether');
        if (dim === 'end' || dim === 'the_end') tryUnlock('enter_end');
        break;
      }

      case 'enter_nether':
      case 'nether_enter':
        tryUnlock('enter_nether');
        break;

      case 'enter_end':
      case 'end_enter':
        tryUnlock('enter_end');
        break;

      case 'structure':
      case 'discover_structure':
      case 'enter_structure': {
        var structName = extractString(payload, ['structure', 'type', 'name']);
        if (structName === 'fortress' || structName === 'nether_fortress') {
          tryUnlock('find_fortress');
        } else if (structName === 'stronghold') {
          tryUnlock('follow_ender_eye');
        }
        break;
      }

      case 'find_fortress':
      case 'enter_fortress':
      case 'nether_fortress':
        tryUnlock('find_fortress');
        break;

      // Nether
      case 'get_blaze_rod':
      case 'blaze_rod':
        tryUnlock('get_blaze_rod');
        break;

      case 'brew':
      case 'brew_potion':
      case 'potion_brew':
      case 'brewing_complete':
        tryUnlock('brew_potion');
        break;

      case 'wither_summon':
      case 'summon_wither':
      case 'spawn_wither':
        tryUnlock('summon_wither');
        break;

      case 'kill_wither':
      case 'wither_kill':
      case 'wither_death':
        tryUnlock('kill_wither');
        tryUnlock('kill_mob');
        break;

      // The End
      case 'eye_throw':
      case 'throw_eye':
      case 'follow_ender_eye':
      case 'ender_eye':
      case 'find_stronghold':
        tryUnlock('follow_ender_eye');
        break;

      case 'kill_dragon':
      case 'dragon_kill':
      case 'ender_dragon_kill':
        tryUnlock('kill_dragon');
        tryUnlock('kill_mob');
        break;

      case 'dragon_egg':
      case 'get_dragon_egg':
        tryUnlock('dragon_egg');
        break;

      case 'elytra_glide':
      case 'equip_elytra':
      case 'glide':
      case 'elytra':
        tryUnlock('equip_elytra');
        break;

      // Combat & Adventure
      case 'mob_kill':
      case 'kill':
      case 'entity_kill':
      case 'kill_mob':
      case 'monster_kill': {
        var mobType = extractString(payload, ['type', 'mob', 'mobType', 'entity', 'name']);
        if (mobType === 'wither') {
          tryUnlock('kill_wither');
          tryUnlock('kill_mob');
        } else if (mobType === 'ender_dragon' || mobType === 'dragon') {
          tryUnlock('kill_dragon');
          tryUnlock('kill_mob');
        } else if (isHostileMob(mobType, payload)) {
          tryUnlock('kill_mob');
        } else if (!mobType && (ev === 'kill_mob' || ev === 'monster_kill')) {
          tryUnlock('kill_mob');
        }
        if (payload && typeof payload === 'object') {
          if (
            payload.weapon === 'bow' ||
            payload.source === 'bow' ||
            payload.projectile === 'arrow' ||
            payload.byBow === true
          ) {
            tryUnlock('shoot_bow');
          }
        }
        break;
      }

      case 'shoot_bow':
      case 'bow_shoot':
      case 'bow_hit':
      case 'arrow_hit':
      case 'arrow_shoot':
        tryUnlock('shoot_bow');
        break;

      case 'trade':
      case 'trade_villager':
      case 'villager_trade':
        tryUnlock('trade_villager');
        break;

      case 'minecart_ride':
      case 'ride_minecart':
      case 'on_a_rail':
        tryUnlock('ride_minecart');
        break;

      case 'jukebox_play':
      case 'play_jukebox':
      case 'jukebox':
      case 'play_disc':
        tryUnlock('play_jukebox');
        break;

      // Husbandry
      case 'tame_wolf':
      case 'wolf_tame':
        tryUnlock('tame_wolf');
        break;

      case 'tame': {
        var tamedType = extractString(payload, ['type', 'mob', 'mobType', 'animal']);
        if (!tamedType || tamedType === 'wolf') tryUnlock('tame_wolf');
        break;
      }

      case 'breed':
      case 'breed_animal':
      case 'animal_breed':
        tryUnlock('breed_animal');
        break;

      case 'fish_catch':
      case 'catch_fish':
      case 'fishing_catch':
      case 'fish':
        tryUnlock('catch_fish');
        break;

      default:
        if (hasOwn(BY_ID, ev)) {
          tryUnlock(ev);
        }
        break;
    }

    return newly;
  }

  function getTabProgress(tabId) {
    var list = getByTab(tabId);
    var count = 0;
    for (var i = 0; i < list.length; i++) {
      if (isUnlocked(list[i].id)) count++;
    }
    return {
      tab: tabId,
      unlocked: count,
      total: list.length
    };
  }

  function getProgress() {
    var byId = {};
    var byTab = {};
    var count = 0;
    var i, adv;

    for (i = 0; i < TAB_IDS.length; i++) {
      byTab[TAB_IDS[i]] = { unlocked: 0, total: BY_TAB[TAB_IDS[i]].length };
    }

    for (i = 0; i < LIST.length; i++) {
      adv = LIST[i];
      if (hasOwn(unlockedMap, adv.id)) {
        byId[adv.id] = unlockedMap[adv.id];
        count++;
        if (byTab[adv.tab]) byTab[adv.tab].unlocked++;
      }
    }

    return {
      unlocked: count,
      total: LIST.length,
      percent: LIST.length > 0 ? Math.round((count / LIST.length) * 100) : 0,
      byId: byId,
      byTab: byTab
    };
  }

  function popToast() {
    return toastQueue.length > 0 ? toastQueue.shift() : null;
  }

  function peekToast() {
    return toastQueue.length > 0 ? toastQueue[0] : null;
  }

  function getPendingToastCount() {
    return toastQueue.length;
  }

  function onUnlock(callback) {
    if (typeof callback !== 'function') {
      return function () {};
    }
    if (listeners.indexOf(callback) === -1) {
      listeners.push(callback);
    }
    return function unsubscribe() {
      var idx = listeners.indexOf(callback);
      if (idx !== -1) listeners.splice(idx, 1);
    };
  }

  function exportState() {
    var unlocked = {};
    for (var i = 0; i < LIST.length; i++) {
      var id = LIST[i].id;
      if (hasOwn(unlockedMap, id)) {
        unlocked[id] = unlockedMap[id];
      }
    }
    return { unlocked: unlocked };
  }

  function importState(data) {
    reset();
    if (!data) return getProgress();

    var now = Date.now();
    var i, id, ts, source;

    if (Array.isArray(data)) {
      for (i = 0; i < data.length; i++) {
        id = data[i];
        if (typeof id === 'string' && hasOwn(BY_ID, id)) {
          unlockedMap[id] = now;
        }
      }
      return getProgress();
    }

    if (typeof data !== 'object') return getProgress();

    source = data.unlocked !== undefined ? data.unlocked : data.byId;
    if (Array.isArray(source)) {
      for (i = 0; i < source.length; i++) {
        id = source[i];
        if (typeof id === 'string' && hasOwn(BY_ID, id)) {
          unlockedMap[id] = now;
        }
      }
    } else if (source && typeof source === 'object') {
      var keys = Object.keys(source);
      for (i = 0; i < keys.length; i++) {
        id = keys[i];
        if (!hasOwn(BY_ID, id)) continue;
        ts = source[id];
        if (typeof ts === 'number' && isFinite(ts) && ts > 0) {
          unlockedMap[id] = Math.floor(ts);
        } else if (ts) {
          unlockedMap[id] = now;
        }
      }
    }

    return getProgress();
  }

  MC.Advancements = {
    TABS: TABS,
    LIST: LIST,
    reset: reset,
    unlock: unlock,
    unlockWithPrerequisites: unlockWithPrerequisites,
    revoke: revoke,
    grantAll: grantAll,
    emit: emit,
    isUnlocked: isUnlocked,
    arePrerequisitesMet: arePrerequisitesMet,
    isAvailable: isAvailable,
    getAvailable: getAvailable,
    getById: getById,
    getByTab: getByTab,
    getParent: getParent,
    getChildren: getChildren,
    getPrerequisites: getPrerequisites,
    getTabProgress: getTabProgress,
    getProgress: getProgress,
    popToast: popToast,
    peekToast: peekToast,
    getPendingToastCount: getPendingToastCount,
    onUnlock: onUnlock,
    exportState: exportState,
    importState: importState
  };
})(window.MC = window.MC || {});
