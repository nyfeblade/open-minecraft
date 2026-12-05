(function (MC) {
  'use strict';

  var DEFAULT_SETTINGS = {
    renderDist: 5,
    fovDeg: 75,
    sensitivity: 0.0022,
    masterVolume: 0.75,
    sfxVolume: 0.85,
    musicVolume: 0.55,
    musicEnabled: true,
    clouds: true,
    smoothLighting: true,
    particles: true,
    viewBobbing: true,
    playerSkin: 'steve'
  };

  var PLAYER_SKIN_LABELS = {
    steve: 'Steve',
    alex: 'Alex',
    knight: 'Knight',
    explorer: 'Explorer'
  };

  var CAMERA_MODE_LABELS = [
    'First-Person',
    'Third-Person Back',
    'Third-Person Front'
  ];

  var ALL_MOB_TYPES = [
    'pig', 'cow', 'sheep', 'chicken', 'wolf', 'horse', 'rabbit', 'squid',
    'villager', 'iron_golem', 'zombie', 'baby_zombie', 'chicken_jockey',
    'skeleton', 'spider', 'creeper', 'enderman', 'slime', 'witch',
    'ghast', 'zombified_piglin', 'blaze', 'magma_cube', 'ender_dragon',
    'wither', 'wither_skeleton', 'warden'
  ];

  var MOB_ALIASES = {
    dragon: 'ender_dragon',
    golem: 'iron_golem',
    jockey: 'chicken_jockey',
    piglin: 'zombified_piglin',
    zombie_piglin: 'zombified_piglin',
    magma: 'magma_cube',
    baby: 'baby_zombie',
    wither_skel: 'wither_skeleton',
    witherskeleton: 'wither_skeleton',
    witherboss: 'wither'
  };

  var WAVE2_BIOME_NAMES = {
    0: 'Ocean', 1: 'Beach', 2: 'Plains', 3: 'Forest', 4: 'Birch Forest',
    5: 'Taiga', 6: 'Desert', 7: 'Snowy Tundra', 8: 'Mountains',
    9: 'Nether Wastes', 10: 'The End',
    11: 'Jungle', 12: 'Swamp', 13: 'Savanna', 14: 'Badlands', 15: 'Cherry Grove',
    16: 'Crimson Forest', 17: 'Warped Forest', 18: 'Soul Sand Valley'
  };

  var EFFECT_META = {
    speed:           { id: 'speed',           name: 'Speed',           glyph: 'SPD', color: '#7cafc6' },
    strength:        { id: 'strength',        name: 'Strength',        glyph: 'STR', color: '#932423' },
    regeneration:    { id: 'regeneration',    name: 'Regeneration',    glyph: 'REG', color: '#cd5cab' },
    fire_resistance: { id: 'fire_resistance', name: 'Fire Resistance', glyph: 'FIR', color: '#e49a3a' },
    night_vision:    { id: 'night_vision',    name: 'Night Vision',    glyph: 'NV',  color: '#5555ff' },
    invisibility:    { id: 'invisibility',    name: 'Invisibility',    glyph: 'INV', color: '#aaaaaa' },
    absorption:      { id: 'absorption',      name: 'Absorption',      glyph: 'ABS', color: '#ffaa00' },
    wither:          { id: 'wither',          name: 'Wither',          glyph: 'WTH', color: '#555555' },
    instant_health:  { id: 'instant_health',  name: 'Instant Health',  glyph: '+HP', color: '#ff5555' },
    instant_damage:  { id: 'instant_damage',  name: 'Instant Damage',  glyph: 'DMG', color: '#aa0000' }
  };

  var CREATIVE_TAB_DEFS = [
    { id: 'building',   key: 'building',   label: 'Building',   iconId: 3,   fallbackKey: 'building' },
    { id: 'decoration', key: 'decoration', label: 'Decoration', iconId: 91,  fallbackIconId: 38,  fallbackKey: 'natural' },
    { id: 'redstone',   key: 'redstone',   label: 'Redstone',   iconId: 84,  fallbackIconId: 105, fallbackKey: 'functional' },
    { id: 'combat',     key: 'combat',     label: 'Combat',     iconId: 125, fallbackKey: 'tools' },
    { id: 'food',       key: 'food',       label: 'Food/Brew',  iconId: 181, fallbackIconId: 138, fallbackKey: 'food' },
    { id: 'materials',  key: 'materials',  label: 'Materials',  iconId: 342, fallbackIconId: 104, fallbackKey: 'materials' },
    { id: 'search',     key: 'search',     label: 'Search',     iconId: 171, fallbackKey: null }
  ];

  var SPLASHES = [
    '100% Pure WebGL2!',
    'OpenVoxel 4.0!',
    'Watch out for Chicken Jockeys!',
    'Slay the Ender Dragon &amp; Wither!',
    'Now with Redstone, Pistons &amp; Rails!',
    'Press F5 for Third-Person!',
    'Press L for 30 Advancements!',
    'Voxel-powered!',
    'Zero External Assets!',
    'Try /help for Commands!'
  ];

  function toRoman(n) {
    var romans = ['', 'I', 'II', 'III', 'IV', 'V', 'VI', 'VII', 'VIII', 'IX', 'X'];
    var v = Math.max(1, Math.floor(Number(n) || 1));
    return romans[v] || String(v);
  }

  function formatDurationMSS(sec) {
    var total = Math.max(0, Math.ceil(Number(sec) || 0));
    var m = Math.floor(total / 60);
    var s = total % 60;
    return m + ':' + (s < 10 ? '0' : '') + s;
  }

  function isBlockId(id) {
    if (MC.Registry && typeof MC.Registry.isBlock === 'function') {
      return !!MC.Registry.isBlock(id);
    }
    return (id > 0 && id < 100) || (id >= 190 && id <= 254);
  }

  // Crisp 9x9 pixel-art SVG builders for Hearts, Absorption Hearts, Hunger Drumsticks, and Oxygen Bubbles
  function svgHeart(state, flash, withered) {
    var outline = flash === 'damage' ? '#ffffff' : (flash === 'heal' ? '#86efac' : (withered ? '#090707' : '#111111'));
    var fill = state === 'full' ? '#dc2626' : (state === 'half' ? '#dc2626' : '#262626');
    var hi = state === 'empty' ? '#404040' : '#fca5a5';
    var rightFill = state === 'full' ? '#b91c1c' : '#262626';
    if (withered) {
      fill = state === 'empty' ? '#1c1919' : '#3a2e2e';
      rightFill = state === 'full' ? '#241c1c' : '#1c1919';
      hi = state === 'empty' ? '#2e2727' : '#6b5b5b';
    }
    if (flash === 'damage' && state !== 'empty') {
      fill = withered ? '#5c4b4b' : '#f87171';
      rightFill = state === 'full' ? (withered ? '#3f3232' : '#ef4444') : (withered ? '#1c1919' : '#262626');
      hi = '#ffffff';
    } else if (flash === 'heal' && state !== 'empty' && !withered) {
      fill = '#f43f5e';
      hi = '#fef08a';
    }
    return (
      '<svg class="hud-icon" viewBox="0 0 9 9" shape-rendering="crispEdges">' +
      '<path fill="' + outline + '" d="M2 0h2v1h1V0h2v1h1v1h1v3H8v1H7v1H6v1H5v1H4V8H3V7H2V6H1V5H0V2h1V1h1z"/>' +
      '<path fill="' + fill + '" d="M2 1h2v1h1v5H4V6H3V5H2V4H1V2h1z"/>' +
      '<path fill="' + rightFill + '" d="M5 2h1V1h1v1h1v2H7v1H6v1H5z"/>' +
      '<rect x="2" y="2" width="1" height="1" fill="' + hi + '"/>' +
      '</svg>'
    );
  }

  function svgAbsorptionHeart(state) {
    var fill = state === 'empty' ? '#3a2d0b' : '#facc15';
    var rightFill = state === 'full' ? '#ca8a04' : '#3a2d0b';
    var hi = state === 'empty' ? '#634d14' : '#fef9c3';
    return (
      '<svg class="hud-icon" viewBox="0 0 9 9" shape-rendering="crispEdges">' +
      '<path fill="#291d05" d="M2 0h2v1h1V0h2v1h1v1h1v3H8v1H7v1H6v1H5v1H4V8H3V7H2V6H1V5H0V2h1V1h1z"/>' +
      '<path fill="' + fill + '" d="M2 1h2v1h1v5H4V6H3V5H2V4H1V2h1z"/>' +
      '<path fill="' + rightFill + '" d="M5 2h1V1h1v1h1v2H7v1H6v1H5z"/>' +
      '<rect x="2" y="2" width="1" height="1" fill="' + hi + '"/>' +
      '</svg>'
    );
  }

  function svgHunger(state) {
    var meatL = state === 'empty' ? '#2c2520' : '#c2782d';
    var meatR = state === 'full' ? '#9a581c' : '#2c2520';
    var hi = state === 'empty' ? '#443a32' : '#f3c178';
    var bone = state === 'empty' ? '#4b4640' : '#f5f0e1';
    return (
      '<svg class="hud-icon" viewBox="0 0 9 9" shape-rendering="crispEdges">' +
      '<path fill="#1a120b" d="M3 0h3v1h2v2h1v2H8v1H6v1H5v1H3v1H1V8H0V6h1V5h1V3h1V1z"/>' +
      '<path fill="' + meatL + '" d="M3 1h2v5H3V5H2V3h1z"/>' +
      '<path fill="' + meatR + '" d="M5 1h1v1h2v3H7v1H5z"/>' +
      '<rect x="4" y="2" width="1" height="1" fill="' + hi + '"/>' +
      '<rect x="1" y="6" width="2" height="2" fill="' + bone + '"/>' +
      '</svg>'
    );
  }

  function svgBubble(state) {
    if (state === 'empty') {
      return '<svg class="hud-icon" viewBox="0 0 9 9" shape-rendering="crispEdges"></svg>';
    }
    if (state === 'pop') {
      return (
        '<svg class="hud-icon" viewBox="0 0 9 9" shape-rendering="crispEdges">' +
        '<rect x="1" y="1" width="1" height="1" fill="#bae6fd"/>' +
        '<rect x="7" y="1" width="1" height="1" fill="#bae6fd"/>' +
        '<rect x="1" y="7" width="1" height="1" fill="#7dd3fc"/>' +
        '<rect x="7" y="7" width="1" height="1" fill="#7dd3fc"/>' +
        '<rect x="4" y="0" width="1" height="1" fill="#e0f2fe"/>' +
        '<rect x="4" y="8" width="1" height="1" fill="#38bdf8"/>' +
        '</svg>'
      );
    }
    return (
      '<svg class="hud-icon" viewBox="0 0 9 9" shape-rendering="crispEdges">' +
      '<path fill="#0c4a6e" d="M2 0h5v1h1v1h1v5H8v1H7v1H2V8H1V7H0V2h1V1h1z"/>' +
      '<path fill="#38bdf8" d="M2 1h5v1h1v5H7v1H2V7H1V2h1z"/>' +
      '<path fill="#0284c7" d="M5 3h2v4H3V6h2z"/>' +
      '<rect x="2" y="2" width="2" height="1" fill="#f0f9ff"/>' +
      '<rect x="2" y="3" width="1" height="1" fill="#e0f2fe"/>' +
      '</svg>'
    );
  }

  function svgArmor(state) {
    var leftFill = state === 'empty' ? '#2c2f36' : '#cbd5e1';
    var rightFill = state === 'full' ? '#94a3b8' : '#2c2f36';
    var hi = state === 'empty' ? '#475569' : '#f8fafc';
    return (
      '<svg class="hud-icon" viewBox="0 0 9 9" shape-rendering="crispEdges">' +
      '<path fill="#111318" d="M1 0h2v1h3V0h2v1h1v4H8v2H7v1H6v1H3V8H2V7H1V5H0V1h1z"/>' +
      '<path fill="' + leftFill + '" d="M1 1h2v1h2v6H3V7H2V4H1z"/>' +
      '<path fill="' + rightFill + '" d="M5 2h1V1h2v3H7v3H6v1H5z"/>' +
      '<rect x="2" y="2" width="1" height="2" fill="' + hi + '"/>' +
      '</svg>'
    );
  }

  function $(id) {
    return (typeof document !== 'undefined' && document && typeof document.getElementById === 'function')
      ? document.getElementById(id)
      : null;
  }

  function $any() {
    for (var i = 0; i < arguments.length; i++) {
      var el = $(arguments[i]);
      if (el) return el;
    }
    return null;
  }

  function escapeHtml(str) {
    return String(str)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  function getItemInfo(id) {
    if (id == null || id === 0) return null;
    if (MC.Registry && typeof MC.Registry.getItemInfo === 'function') {
      var info = MC.Registry.getItemInfo(id);
      if (info) return info;
    }
    if (MC.Registry && typeof MC.Registry.getBlockInfo === 'function') {
      var b = MC.Registry.getBlockInfo(id);
      if (b) {
        return {
          id: id,
          name: b.name || ('Block ' + id),
          isBlock: true,
          maxStack: 64,
          toolType: null,
          toolTier: 0,
          mineSpeed: 1,
          damage: 1,
          durability: 0,
          food: 0,
          saturation: 0,
          fuelTime: 0
        };
      }
    }
    return { id: id, name: 'Item ' + id, isBlock: isBlockId(id), maxStack: 64, durability: 0 };
  }

  function maxStackOf(id) {
    var info = getItemInfo(id);
    if (!info) return 64;
    if (info.maxStack) return info.maxStack;
    if (info.durability && info.durability > 0) return 1;
    return 64;
  }

  function isArmorItem(id) {
    if (!id) return false;
    if (MC.Registry && typeof MC.Registry.isArmor === 'function') {
      return !!MC.Registry.isArmor(id);
    }
    var info = getItemInfo(id);
    return !!(info && info.armorSlot >= 0 && info.armorSlot <= 3);
  }

  function getArmorSlotOf(id) {
    if (!id) return -1;
    if (MC.Registry && typeof MC.Registry.getArmorSlot === 'function') {
      return MC.Registry.getArmorSlot(id);
    }
    var info = getItemInfo(id);
    return (info && info.armorSlot >= 0 && info.armorSlot <= 3) ? info.armorSlot : -1;
  }

  function getArmorDefenseOf(id) {
    if (!id) return 0;
    if (MC.Registry && typeof MC.Registry.getArmorDefense === 'function') {
      return MC.Registry.getArmorDefense(id);
    }
    var info = getItemInfo(id);
    return (info && info.defense > 0) ? info.defense : 0;
  }

  function getPlayerArmorSlots(player) {
    if (!player) return null;
    var inv = player.inventory || player;
    if (!inv) return null;
    if (!Array.isArray(inv.armor)) {
      inv.armor = [null, null, null, null];
    }
    while (inv.armor.length < 4) inv.armor.push(null);
    return inv.armor;
  }

  function getPlayerArmorPoints(player) {
    if (!player) return 0;
    var inv = player.inventory;
    if (inv && typeof inv.getArmorPoints === 'function') {
      return Math.max(0, Math.min(20, inv.getArmorPoints() || 0));
    }
    var armor = getPlayerArmorSlots(player);
    if (!armor) return 0;
    var total = 0;
    for (var i = 0; i < 4; i++) {
      if (armor[i] && armor[i].id) total += getArmorDefenseOf(armor[i].id);
    }
    return Math.max(0, Math.min(20, total));
  }

  function awardPlayerXP(ctx, amount) {
    var amt = Math.max(1, Math.round(amount || 0));
    var player = ctx && ctx.player;
    var audio = (ctx && ctx.audio) || (ctx && ctx.game && ctx.game.audio) || MC.Audio || null;
    if (!player) return null;
    var res = null;
    if (typeof player.addXP === 'function') {
      res = player.addXP(amt, audio);
    } else {
      var lvl = typeof player.xpLevel === 'number' ? player.xpLevel : 0;
      var prog = typeof player.xpProgress === 'number' ? player.xpProgress : 0;
      var need = 7 + lvl * 2;
      var cur = prog * need + amt;
      var leveledUp = false;
      while (cur >= need) {
        cur -= need;
        lvl++;
        need = 7 + lvl * 2;
        leveledUp = true;
      }
      player.xpLevel = lvl;
      player.xpProgress = Math.max(0, Math.min(0.9999, cur / need));
      res = { leveledUp: leveledUp, level: lvl, progress: player.xpProgress };
    }
    if (audio && typeof audio.playXpOrb === 'function') {
      try { audio.playXpOrb(); } catch (_) {}
    }
    if (res && res.leveledUp && audio && typeof audio.playLevelUp === 'function') {
      try { audio.playLevelUp(); } catch (_) {}
    }
    return res;
  }

  function buildPortalInWorld(world, player, audio) {
    if (!world || !player || typeof world.setBlock !== 'function') return null;
    var B = MC.BLOCKS || { AIR: 0, OBSIDIAN: 43, PORTAL: 46 };
    var obsidianId = B.OBSIDIAN || 43;
    var portalId = B.PORTAL || 46;
    var yaw = player.yaw || 0;
    var fx = Math.sin(yaw);
    var fz = -Math.cos(yaw);
    var stepX = 0, stepZ = 0, rightX = 0, rightZ = 0;
    if (Math.abs(fx) >= Math.abs(fz)) {
      stepX = fx >= 0 ? 1 : -1;
      rightZ = 1;
    } else {
      stepZ = fz >= 0 ? 1 : -1;
      rightX = 1;
    }
    var baseX = Math.floor((player.x || 0) + stepX * 4);
    var baseY = Math.max(2, Math.min(118, Math.floor(player.y || 64)));
    var baseZ = Math.floor((player.z || 0) + stepZ * 4);

    for (var v = 0; v < 5; v++) {
      for (var u = -1; u <= 2; u++) {
        var wx = baseX + rightX * u;
        var wy = baseY + v;
        var wz = baseZ + rightZ * u;
        var isBorder = (u === -1 || u === 2 || v === 0 || v === 4);
        world.setBlock(wx, wy, wz, isBorder ? obsidianId : B.AIR, 0);
      }
    }

    var lit = false;
    if (typeof world.tryActivatePortal === 'function') {
      lit = !!world.tryActivatePortal(baseX, baseY + 1, baseZ);
    }
    if (!lit) {
      for (var pv = 1; pv <= 3; pv++) {
        for (var pu = 0; pu <= 1; pu++) {
          world.setBlock(baseX + rightX * pu, baseY + pv, baseZ + rightZ * pu, portalId, 0);
        }
      }
    }
    if (audio) {
      try {
        if (typeof audio.playFlintSteel === 'function') audio.playFlintSteel();
        else if (typeof audio.playFlint === 'function') audio.playFlint();
        if (typeof audio.playPortal === 'function') audio.playPortal();
      } catch (_) {}
    }
    return [baseX, baseY, baseZ];
  }

  function buildEndPortalInWorld(world, player, audio) {
    if (!world || !player || typeof world.setBlock !== 'function') return null;
    var B = MC.BLOCKS || { AIR: 0, END_PORTAL_FRAME: 61, END_PORTAL: 62 };
    var frameId = B.END_PORTAL_FRAME || 61;
    var portalId = B.END_PORTAL || 62;
    var yaw = player.yaw || 0;
    var fx = Math.sin(yaw);
    var fz = -Math.cos(yaw);
    var cx = Math.floor((player.x || 0) + fx * 5);
    var cy = Math.max(2, Math.min(118, Math.floor(player.y || 64)));
    var cz = Math.floor((player.z || 0) + fz * 5);

    for (var dz = -2; dz <= 2; dz++) {
      for (var dx = -2; dx <= 2; dx++) {
        var onEdgeX = Math.abs(dx) === 2;
        var onEdgeZ = Math.abs(dz) === 2;
        if (onEdgeX && onEdgeZ) continue;
        // Clear headspace above portal
        world.setBlock(cx + dx, cy + 1, cz + dz, B.AIR, 0);
        world.setBlock(cx + dx, cy + 2, cz + dz, B.AIR, 0);
        if (onEdgeX || onEdgeZ) {
          var facing = dz === -2 ? 0 : (dz === 2 ? 1 : (dx === 2 ? 2 : 3));
          world.setBlock(cx + dx, cy, cz + dz, frameId, facing | 4);
        } else {
          world.setBlock(cx + dx, cy, cz + dz, portalId, 0);
        }
      }
    }
    if (audio) {
      try {
        if (typeof audio.playEndPortalOpen === 'function') audio.playEndPortalOpen();
        else if (typeof audio.playPortal === 'function') audio.playPortal();
      } catch (_) {}
    }
    return [cx, cy, cz];
  }

  function cloneEnchants(ench) {
    if (!ench || typeof ench !== 'object') return null;
    var out = {};
    var keys = Object.keys(ench);
    var count = 0;
    for (var i = 0; i < keys.length; i++) {
      var k = keys[i];
      var v = Math.floor(Number(ench[k]) || 0);
      if (v > 0) {
        out[k] = v;
        count++;
      }
    }
    return count > 0 ? out : null;
  }

  function hasEnchants(item) {
    if (!item || !item.enchants || typeof item.enchants !== 'object') return false;
    var keys = Object.keys(item.enchants);
    for (var i = 0; i < keys.length; i++) {
      if (item.enchants[keys[i]] > 0) return true;
    }
    return false;
  }

  function enchantsEqual(a, b) {
    var ha = hasEnchants(a);
    var hb = hasEnchants(b);
    if (!ha && !hb) return true;
    if (ha !== hb) return false;
    var ka = Object.keys(a.enchants);
    var kb = Object.keys(b.enchants);
    if (ka.length !== kb.length) return false;
    for (var i = 0; i < ka.length; i++) {
      if (a.enchants[ka[i]] !== b.enchants[ka[i]]) return false;
    }
    return true;
  }

  function formatSingleEnchant(id, level) {
    if (typeof MC.formatEnchantLabel === 'function') {
      return MC.formatEnchantLabel(id, level);
    }
    if (MC.Enchanting && typeof MC.Enchanting.formatLabel === 'function') {
      return MC.Enchanting.formatLabel(id, level);
    }
    var romans = ['', 'I', 'II', 'III', 'IV', 'V'];
    var def = MC.ENCHANTS && MC.ENCHANTS[id];
    var name = (def && def.name) ? def.name : (String(id || '').charAt(0).toUpperCase() + String(id || '').slice(1));
    var lvl = Math.max(1, Math.floor(level || 1));
    return name + ' ' + (romans[lvl] || String(lvl));
  }

  function formatEnchantsList(item) {
    if (!hasEnchants(item)) return [];
    var keys = Object.keys(item.enchants);
    var out = [];
    for (var i = 0; i < keys.length; i++) {
      var lvl = item.enchants[keys[i]];
      if (lvl > 0) out.push(formatSingleEnchant(keys[i], lvl));
    }
    return out;
  }

  function enchantSig(item) {
    if (!hasEnchants(item)) return '';
    var keys = Object.keys(item.enchants).sort();
    var parts = [];
    for (var i = 0; i < keys.length; i++) {
      parts.push(keys[i] + '=' + item.enchants[keys[i]]);
    }
    return parts.join(',');
  }

  function isItemEnchantable(item) {
    if (!item || !item.id) return false;
    if (MC.Enchanting && typeof MC.Enchanting.canEnchantItem === 'function') {
      return !!MC.Enchanting.canEnchantItem(item);
    }
    if (typeof MC.getEnchantTarget === 'function') {
      return !!MC.getEnchantTarget(item.id);
    }
    return false;
  }

  function cloneItem(item) {
    if (!item) return null;
    var out = { id: item.id, count: item.count };
    if (item.durability != null) out.durability = item.durability;
    if (item.maxDurability != null) out.maxDurability = item.maxDurability;
    var ench = cloneEnchants(item.enchants);
    if (ench) out.enchants = ench;
    if (item.customName && typeof item.customName === 'string' && item.customName.trim()) {
      out.customName = item.customName.trim().slice(0, 28);
    }
    return out;
  }

  function makeItem(id, count, enchants, customName) {
    var info = getItemInfo(id);
    var item = { id: id, count: count || 1 };
    if (info && info.durability && info.durability > 0) {
      item.durability = info.durability;
      item.maxDurability = info.durability;
    }
    var ench = cloneEnchants(enchants);
    if (ench) item.enchants = ench;
    if (customName && typeof customName === 'string' && customName.trim()) {
      item.customName = customName.trim().slice(0, 28);
    }
    return item;
  }

  function canStackTogether(a, b) {
    if (!a || !b) return false;
    if (a.id !== b.id) return false;
    if (maxStackOf(a.id) <= 1) return false;
    if ((a.durability != null || b.durability != null) && a.durability !== b.durability) return false;
    if (!enchantsEqual(a, b)) return false;
    if ((a.customName || '') !== (b.customName || '')) return false;
    return true;
  }

  function hashColorForId(id) {
    var h = (id * 67 + 29) % 360;
    return 'hsl(' + h + ', 48%, 42%)';
  }

  function getFallbackAbbrev(name) {
    var parts = String(name || '?').trim().split(/[\s_]+/);
    if (parts.length >= 2) return (parts[0][0] + parts[1][0]).toUpperCase();
    return String(name || '?').slice(0, 2).toUpperCase();
  }

  function formatGameClock(dayTime) {
    var t = ((dayTime % 1) + 1) % 1;
    // dayTime 0 = 06:00 sunrise, 0.25 = 12:00 noon, 0.5 = 18:00 sunset, 0.75 = 00:00 midnight
    var totalMinutes = Math.floor(((t * 24 + 6) % 24) * 60);
    var hh = Math.floor(totalMinutes / 60);
    var mm = totalMinutes % 60;
    return (hh < 10 ? '0' : '') + hh + ':' + (mm < 10 ? '0' : '') + mm;
  }

  function getFacingLabel(yaw) {
    // forward = [sin(yaw), 0, -cos(yaw)]: yaw=0 is North (-Z), PI/2 East (+X), PI South (+Z), -PI/2 West (-X)
    var deg = (((yaw * 180 / Math.PI) % 360) + 360) % 360;
    if (deg >= 315 || deg < 45) return 'North (-Z)';
    if (deg >= 45 && deg < 135) return 'East (+X)';
    if (deg >= 135 && deg < 225) return 'South (+Z)';
    return 'West (-X)';
  }

  function parseSeedValue(raw) {
    var s = String(raw == null ? '' : raw).trim();
    if (!s) return Math.floor(Math.random() * 2147483646) + 1;
    if (MC.Noise && typeof MC.Noise.normalizeSeed === 'function') {
      return MC.Noise.normalizeSeed(s);
    }
    if (MC.Noise && typeof MC.Noise.stringToSeed === 'function') {
      return MC.Noise.stringToSeed(s);
    }
    if (/^-?\d+$/.test(s)) {
      var n = Number(s);
      if (isFinite(n)) return n | 0;
    }
    var h = 0x811c9dc5;
    for (var i = 0; i < s.length; i++) {
      h ^= s.charCodeAt(i);
      h = Math.imul(h, 0x01000193);
    }
    return h | 0;
  }

  // ==================== CRAFTING RECIPE MATCHER ====================
  function ingredientMatches(req, itemId) {
    if (Array.isArray(req)) return req.indexOf(itemId) !== -1;
    return req === itemId;
  }

  function matchShapedPattern(grid, size, pattern, key, flipX) {
    var minR = size, maxR = -1, minC = size, maxC = -1;
    for (var r = 0; r < size; r++) {
      for (var c = 0; c < size; c++) {
        var cell = grid[r * size + c];
        if (cell && cell.count > 0) {
          if (r < minR) minR = r;
          if (r > maxR) maxR = r;
          if (c < minC) minC = c;
          if (c > maxC) maxC = c;
        }
      }
    }
    if (maxR < 0) return false;
    var gh = maxR - minR + 1;
    var gw = maxC - minC + 1;
    var ph = pattern.length;
    var pw = 0;
    for (var i = 0; i < ph; i++) {
      if (pattern[i].length > pw) pw = pattern[i].length;
    }
    if (gh !== ph || gw !== pw) return false;

    for (var pr = 0; pr < ph; pr++) {
      var rowStr = pattern[pr];
      for (var pc = 0; pc < pw; pc++) {
        var ch = pc < rowStr.length ? rowStr[pc] : ' ';
        var gc = flipX ? (minC + (pw - 1 - pc)) : (minC + pc);
        var slot = grid[(minR + pr) * size + gc];
        if (ch === ' ') {
          if (slot && slot.count > 0) return false;
        } else {
          var req = key ? key[ch] : null;
          if (req == null || !slot || slot.count <= 0 || !ingredientMatches(req, slot.id)) {
            return false;
          }
        }
      }
    }
    return true;
  }

  function matchShapeless(grid, ingredients) {
    var present = [];
    for (var i = 0; i < grid.length; i++) {
      if (grid[i] && grid[i].count > 0) present.push(grid[i].id);
    }
    if (present.length !== ingredients.length) return false;
    var used = new Array(present.length).fill(false);
    for (var r = 0; r < ingredients.length; r++) {
      var found = -1;
      for (var p = 0; p < present.length; p++) {
        if (!used[p] && ingredientMatches(ingredients[r], present[p])) {
          found = p;
          break;
        }
      }
      if (found === -1) return false;
      used[found] = true;
    }
    return true;
  }

  function matchRecipe(grid, size) {
    var recipes = MC.RECIPES || [];
    for (var i = 0; i < recipes.length; i++) {
      var rec = recipes[i];
      if (!rec || !rec.result) continue;
      if (size < 3 && rec.needsTable) continue;
      if (rec.pattern && rec.key) {
        if (matchShapedPattern(grid, size, rec.pattern, rec.key, false) ||
            matchShapedPattern(grid, size, rec.pattern, rec.key, true)) {
          return rec;
        }
      } else if (rec.ingredients && rec.ingredients.length > 0) {
        if (matchShapeless(grid, rec.ingredients)) {
          return rec;
        }
      }
    }
    return null;
  }

  function getRecipeIngredientList(recipe) {
    var reqs = [];
    if (recipe.pattern && recipe.key) {
      for (var r = 0; r < recipe.pattern.length; r++) {
        var row = recipe.pattern[r];
        for (var c = 0; c < row.length; c++) {
          var ch = row[c];
          if (ch !== ' ' && recipe.key[ch] != null) {
            reqs.push(recipe.key[ch]);
          }
        }
      }
    } else if (recipe.ingredients) {
      for (var i = 0; i < recipe.ingredients.length; i++) {
        reqs.push(recipe.ingredients[i]);
      }
    }
    return reqs;
  }

  function summarizeRecipeIngredients(recipe) {
    var reqs = getRecipeIngredientList(recipe);
    var map = {};
    var order = [];
    for (var i = 0; i < reqs.length; i++) {
      var req = reqs[i];
      var repId = Array.isArray(req) ? req[0] : req;
      var info = getItemInfo(repId);
      var label = info ? info.name : ('#' + repId);
      if (Array.isArray(req) && req.length > 1) {
        label = label.replace(/^(Oak|Birch|Spruce)\s+/i, 'Any ');
      }
      if (!map[label]) {
        map[label] = 0;
        order.push(label);
      }
      map[label]++;
    }
    var parts = [];
    for (var j = 0; j < order.length; j++) {
      parts.push(map[order[j]] + 'x ' + order[j]);
    }
    return parts.join(', ');
  }

  // ==================== SLASH COMMANDS (MC.Commands) ====================
  function resolveItemId(token) {
    if (token == null) return null;
    var raw = String(token).trim();
    if (!raw) return null;
    if (MC.Registry && typeof MC.Registry.findItemByName === 'function') {
      var found = MC.Registry.findItemByName(raw);
      if (found != null) return found;
    }
    if (/^\d+$/.test(raw)) {
      var num = parseInt(raw, 10);
      return getItemInfo(num) ? num : null;
    }
    var norm = raw.toUpperCase().replace(/[\s-]+/g, '_');
    if (MC.BLOCKS && MC.BLOCKS[norm] != null && MC.BLOCKS[norm] !== 0) return MC.BLOCKS[norm];
    if (MC.ITEMS && MC.ITEMS[norm] != null) return MC.ITEMS[norm];

    var low = raw.toLowerCase().replace(/[\s_-]+/g, '');
    var allIds = collectAllItemIds();
    for (var i = 0; i < allIds.length; i++) {
      var info = getItemInfo(allIds[i]);
      if (!info || !info.name) continue;
      if (info.name.toLowerCase().replace(/[\s_-]+/g, '') === low) return allIds[i];
    }
    for (var j = 0; j < allIds.length; j++) {
      var info2 = getItemInfo(allIds[j]);
      if (!info2 || !info2.name) continue;
      if (info2.name.toLowerCase().replace(/[\s_-]+/g, '').indexOf(low) !== -1) return allIds[j];
    }
    return null;
  }

  function collectAllItemIds() {
    var seen = {};
    var ids = [];
    var sources = [MC.BLOCKS || {}, MC.ITEMS || {}];
    for (var s = 0; s < sources.length; s++) {
      var src = sources[s];
      var keys = Object.keys(src);
      for (var i = 0; i < keys.length; i++) {
        var id = src[keys[i]];
        if (typeof id === 'number' && id > 0 && !seen[id]) {
          seen[id] = true;
          ids.push(id);
        }
      }
    }
    ids.sort(function (a, b) { return a - b; });
    return ids;
  }

  function parseCoord(token, current) {
    if (token === '~') return current;
    if (token && token[0] === '~') {
      var delta = parseFloat(token.slice(1));
      return isFinite(delta) ? current + delta : NaN;
    }
    return parseFloat(token);
  }

  var Commands = {
    execute: function (line, ctx) {
      ctx = ctx || {};
      var trimmed = String(line == null ? '' : line).trim();
      if (!trimmed) return { ok: true, message: '' };

      var ui = ctx.ui || null;
      var game = ctx.game || null;
      var player = ctx.player || (game && game.player) || null;
      var world = ctx.world || (game && game.world) || null;
      var entities = ctx.entities || (game && game.entities) || null;

      if (trimmed[0] !== '/') {
        var chatText = trimmed;
        if (MC.ChatFilter && typeof MC.ChatFilter.filter === 'function') {
          var safeChat = MC.ChatFilter.filter(trimmed);
          if (safeChat && safeChat.blocked) {
            if (ui) ui.addChatMessage(safeChat.reason || 'Message blocked by chat filter.', 'err');
            return { ok: false, message: safeChat.reason || 'Message blocked by chat filter.' };
          }
          if (safeChat && typeof safeChat.text === 'string') {
            chatText = safeChat.text;
          }
        }
        var senderLabel = 'Player';
        if (MC.Multiplayer && typeof MC.Multiplayer.isConnected === 'function' && MC.Multiplayer.isConnected()) {
          var mpSt = typeof MC.Multiplayer.getStatus === 'function' ? MC.Multiplayer.getStatus() : null;
          if (mpSt && mpSt.playerName) senderLabel = mpSt.playerName;
          if (typeof MC.Multiplayer.sendChat === 'function') {
            MC.Multiplayer.sendChat(chatText);
          }
        }
        if (ui) ui.addChatMessage('<' + senderLabel + '> ' + chatText, 'normal');
        return { ok: true, message: chatText };
      }

      var parts = trimmed.slice(1).trim().split(/\s+/);
      var cmd = (parts[0] || '').toLowerCase();
      var args = parts.slice(1);

      function reply(ok, msg) {
        if (ui && msg) ui.addChatMessage(msg, ok ? 'ok' : 'err');
        return { ok: ok, message: msg };
      }

      if (cmd === 'help' || cmd === '?') {
        var lines = [
          'OpenVoxel Commands:',
          '/time set day|noon|sunset|night|midnight|<0..1>',
          '/gamemode survival|creative|s|c  |  /weather clear|rain|snow',
          '/tp <x> <y> <z>  (supports ~ relative)  |  /give <item> [count]',
          '/spawn <mob> [count]  (incl. warden, wither, wither_skeleton, ender_dragon, ...)',
          '/locate stronghold|fortress|village|deep_dark  |  /biome',
          '/mode <default|superflat|skyblock|amplified>  |  /blueprint',
          '/shop  |  /skins  |  /online  |  /voice [on|off|mute|ptt|open]',
          '/effect <speed|strength|regeneration|fire_resistance|night_vision|invisibility|absorption|wither|clear> [sec] [amp]',
          '/advancement <grant|revoke> <id|all>',
          '/dimension overworld|nether|end  |  /portal [nether|end]',
          '/enchant <sharpness|knockback|efficiency|unbreaking|protection|power> <level>',
          '/xp <amount>  |  /seed  |  /save'
        ];
        if (ui) {
          for (var i = 0; i < lines.length; i++) ui.addChatMessage(lines[i], 'sys');
        }
        return { ok: true, message: lines.join('\n') };
      }

      if (cmd === 'time') {
        var sub = (args[0] || '').toLowerCase();
        var valTok = sub === 'set' ? args[1] : args[0];
        if (!valTok) return reply(false, 'Usage: /time set day|noon|sunset|night|midnight|<0..1>');
        var presets = { day: 0.06, sunrise: 0.0, noon: 0.25, sunset: 0.5, night: 0.62, midnight: 0.75 };
        var t;
        var low = valTok.toLowerCase();
        if (presets[low] != null) {
          t = presets[low];
        } else {
          var num = parseFloat(valTok);
          if (!isFinite(num)) return reply(false, 'Invalid time value: ' + valTok);
          t = num > 1 ? ((num % 24000) + 24000) % 24000 / 24000 : ((num % 1) + 1) % 1;
        }
        if (game && typeof game.setDayTime === 'function') {
          game.setDayTime(t);
        } else if (game) {
          game.dayTime = t;
        }
        return reply(true, 'Time set to ' + low + ' (' + formatGameClock(t) + ')');
      }

      if (cmd === 'gamemode' || cmd === 'gm') {
        var m = (args[0] || '').toLowerCase();
        var mode = null;
        if (m === 'survival' || m === 's' || m === '0') mode = 'survival';
        else if (m === 'creative' || m === 'c' || m === '1') mode = 'creative';
        if (!mode) return reply(false, 'Usage: /gamemode survival|creative|s|c');
        if (game && typeof game.setGameMode === 'function') {
          game.setGameMode(mode);
        } else if (player && typeof player.setGameMode === 'function') {
          player.setGameMode(mode);
        } else if (player) {
          player.gameMode = mode;
          player.mode = mode;
          if (mode === 'survival') player.flying = false;
        }
        return reply(true, 'Game mode set to ' + mode);
      }

      if (cmd === 'tp' || cmd === 'teleport') {
        if (args.length < 3 || !player) return reply(false, 'Usage: /tp <x> <y> <z>');
        var x = parseCoord(args[0], player.x || 0);
        var y = parseCoord(args[1], player.y || 64);
        var z = parseCoord(args[2], player.z || 0);
        if (!isFinite(x) || !isFinite(y) || !isFinite(z)) {
          return reply(false, 'Invalid coordinates.');
        }
        if (game && typeof game.teleport === 'function') {
          game.teleport(x, y, z);
        } else {
          player.x = x;
          player.y = y;
          player.z = z;
          if (player.vx != null) player.vx = 0;
          if (player.vy != null) player.vy = 0;
          if (player.vz != null) player.vz = 0;
        }
        return reply(true, 'Teleported to ' + x.toFixed(1) + ', ' + y.toFixed(1) + ', ' + z.toFixed(1));
      }

      if (cmd === 'give') {
        if (args.length < 1 || !player) return reply(false, 'Usage: /give <item_name_or_id> [count]');
        var count = 1;
        var itemToken = args[0];
        if (args.length >= 2 && /^\d+$/.test(args[args.length - 1])) {
          count = Math.max(1, Math.min(640, parseInt(args[args.length - 1], 10)));
          itemToken = args.slice(0, args.length - 1).join('_');
        } else {
          itemToken = args.join('_');
        }
        var itemId = resolveItemId(itemToken);
        if (itemId == null) return reply(false, 'Unknown item: ' + itemToken);
        var added = giveItemToPlayer(player, itemId, count);
        var info = getItemInfo(itemId);
        if (ui) ui.markInventoryDirty();
        return reply(true, 'Gave ' + added + 'x ' + (info ? info.name : ('#' + itemId)));
      }

      if (cmd === 'weather') {
        var w = (args[0] || '').toLowerCase();
        if (w !== 'clear' && w !== 'rain' && w !== 'snow') {
          return reply(false, 'Usage: /weather clear|rain|snow');
        }
        if (game && typeof game.setWeather === 'function') {
          game.setWeather(w);
        } else if (game) {
          game.weather = w;
        }
        return reply(true, 'Weather changed to ' + w);
      }

      if (cmd === 'seed') {
        var seed = (world && world.seed != null) ? world.seed : (game && game.currentWorldMeta ? game.currentWorldMeta.seed : 'unknown');
        return reply(true, 'World Seed: ' + seed);
      }

      if (cmd === 'spawn') {
        var rawMob = (args[0] || '').toLowerCase().replace(/-/g, '_');
        var mobType = MOB_ALIASES[rawMob] || rawMob;
        if (ALL_MOB_TYPES.indexOf(mobType) === -1) {
          return reply(false, 'Unknown mob "' + (args[0] || '') + '". Valid: ' + ALL_MOB_TYPES.join(', '));
        }
        var maxQty = (mobType === 'ender_dragon' || mobType === 'wither') ? 2 : 12;
        var qty = args[1] && /^\d+$/.test(args[1]) ? Math.max(1, Math.min(maxQty, parseInt(args[1], 10))) : 1;
        var spawned = 0;
        for (var k = 0; k < qty; k++) {
          if (game && typeof game.spawnMob === 'function') {
            if (game.spawnMob(mobType)) spawned++;
          } else if (entities && player) {
            var yaw = player.yaw || 0;
            var dist = (mobType === 'ender_dragon' || mobType === 'ghast' || mobType === 'wither') ? (10 + k * 4) : (3.5 + k * 1.1);
            var sx = (player.x || 0) + Math.sin(yaw) * dist;
            var sz = (player.z || 0) - Math.cos(yaw) * dist;
            var sy = (player.y || 64) + ((mobType === 'ender_dragon' || mobType === 'ghast' || mobType === 'blaze' || mobType === 'wither') ? 5 : 0.5);
            if (typeof entities.spawnMob === 'function') {
              entities.spawnMob(mobType, sx, sy, sz);
              spawned++;
            } else if (typeof entities.spawn === 'function') {
              entities.spawn(mobType, sx, sy, sz);
              spawned++;
            }
          }
        }
        if (spawned === 0) return reply(false, 'Entity manager unavailable.');
        return reply(true, 'Spawned ' + spawned + 'x ' + mobType);
      }

      if (cmd === 'save') {
        if (game && typeof game.saveCurrentWorld === 'function') {
          game.saveCurrentWorld(true);
          return reply(true, 'Saving world...');
        }
        return reply(false, 'No active world to save.');
      }

      if (cmd === 'dimension' || cmd === 'dim') {
        var dArg = (args[0] || '').toLowerCase();
        var targetDim = null;
        if (dArg === 'overworld' || dArg === 'ow' || dArg === '0') targetDim = 'overworld';
        else if (dArg === 'nether' || dArg === 'the_nether' || dArg === 'n' || dArg === '1') targetDim = 'nether';
        else if (dArg === 'end' || dArg === 'the_end' || dArg === 'e' || dArg === '2') targetDim = 'end';
        if (!targetDim) return reply(false, 'Usage: /dimension overworld|nether|end');
        var dimLabel = targetDim === 'nether' ? 'The Nether' : (targetDim === 'end' ? 'The End' : 'Overworld');
        if (game && typeof game.setDimension === 'function') {
          game.setDimension(targetDim);
          return reply(true, 'Switched dimension to ' + dimLabel);
        }
        if (world && typeof world.switchDimension === 'function') {
          var dest = world.switchDimension(targetDim, player ? player.x : 0, player ? player.z : 0);
          if (player && dest) {
            player.x = Array.isArray(dest) ? dest[0] : (dest.x != null ? dest.x : player.x);
            player.y = Array.isArray(dest) ? dest[1] : (dest.y != null ? dest.y : player.y);
            player.z = Array.isArray(dest) ? dest[2] : (dest.z != null ? dest.z : player.z);
          }
          return reply(true, 'Switched dimension to ' + dimLabel);
        }
        if (world) {
          world.dimension = targetDim;
          return reply(true, 'Switched dimension to ' + dimLabel);
        }
        return reply(false, 'World unavailable for dimension travel.');
      }

      if (cmd === 'portal') {
        var pArg = (args[0] || 'nether').toLowerCase();
        var isEnd = (pArg === 'end' || pArg === 'the_end');
        if (!isEnd && pArg !== 'nether' && pArg !== 'the_nether') {
          return reply(false, 'Usage: /portal [nether|end]');
        }
        if (isEnd) {
          if (game && typeof game.buildEndPortal === 'function') {
            var epRes = game.buildEndPortal();
            if (epRes && epRes.pos) {
              return reply(true, 'Built & lit End Portal at ' + epRes.pos[0] + ', ' + epRes.pos[1] + ', ' + epRes.pos[2]);
            }
            return reply(true, 'Built & lit End Portal ahead of you.');
          }
          if (world && player) {
            var epPos = buildEndPortalInWorld(world, player, ctx.audio || (game && game.audio) || MC.Audio);
            if (epPos) {
              return reply(true, 'Built & lit End Portal at ' + epPos[0] + ', ' + epPos[1] + ', ' + epPos[2]);
            }
          }
          return reply(false, 'Cannot build End Portal right now.');
        }
        if (game && typeof game.buildPortal === 'function') {
          var pRes = game.buildPortal();
          if (pRes && pRes.pos) {
            return reply(true, 'Built & lit Nether Portal at ' + pRes.pos[0] + ', ' + pRes.pos[1] + ', ' + pRes.pos[2]);
          }
          return reply(true, 'Built & lit Nether Portal ahead of you.');
        }
        if (world && player) {
          var pPos = buildPortalInWorld(world, player, ctx.audio || (game && game.audio) || MC.Audio);
          if (pPos) {
            return reply(true, 'Built & lit Nether Portal at ' + pPos[0] + ', ' + pPos[1] + ', ' + pPos[2]);
          }
        }
        return reply(false, 'Cannot build portal right now.');
      }

      if (cmd === 'enchant') {
        if (args.length < 1 || !player) {
          return reply(false, 'Usage: /enchant <sharpness|knockback|efficiency|unbreaking|protection|power> [level]');
        }
        var enchKey = String(args[0] || '').toLowerCase();
        var fallbackEnch = {
          sharpness: { id: 'sharpness', name: 'Sharpness', maxLevel: 5 },
          knockback: { id: 'knockback', name: 'Knockback', maxLevel: 2 },
          efficiency: { id: 'efficiency', name: 'Efficiency', maxLevel: 5 },
          unbreaking: { id: 'unbreaking', name: 'Unbreaking', maxLevel: 3 },
          protection: { id: 'protection', name: 'Protection', maxLevel: 4 },
          power: { id: 'power', name: 'Power', maxLevel: 5 }
        };
        var enchDef = (MC.ENCHANTS && MC.ENCHANTS[enchKey]) || fallbackEnch[enchKey];
        if (!enchDef) {
          return reply(false, 'Unknown enchantment: ' + args[0] + ' (sharpness, knockback, efficiency, unbreaking, protection, power)');
        }
        var reqLvl = args[1] != null ? parseInt(args[1], 10) : 1;
        if (!isFinite(reqLvl) || reqLvl < 1) {
          return reply(false, 'Invalid enchantment level: ' + args[1]);
        }
        var maxLvl = enchDef.maxLevel || 5;
        var appliedLvl = Math.max(1, Math.min(maxLvl, reqLvl));

        var pSlots = getInventorySlots(player);
        var selIdx = (player.inventory && player.inventory.selectedSlot != null)
          ? player.inventory.selectedSlot
          : (player.selectedSlot != null ? player.selectedSlot : 0);
        var held = pSlots ? pSlots[selIdx] : null;
        if (!held || !held.id) {
          return reply(false, 'Hold an item in your active hotbar slot to enchant.');
        }

        if (MC.Enchanting && typeof MC.Enchanting.enchantItem === 'function') {
          MC.Enchanting.enchantItem(held, enchKey, appliedLvl);
        } else {
          if (!held.enchants || typeof held.enchants !== 'object') held.enchants = {};
          held.enchants[enchKey] = appliedLvl;
        }
        if (player.inventory) player.inventory.dirty = true;
        var audioE = ctx.audio || (game && game.audio) || MC.Audio;
        if (audioE && typeof audioE.playEnchant === 'function') {
          try { audioE.playEnchant(); } catch (_) {}
        }
        if (ui) ui.markInventoryDirty();
        var heldInfo = getItemInfo(held.id);
        return reply(true, 'Enchanted ' + (heldInfo ? heldInfo.name : ('#' + held.id)) + ' with ' + formatSingleEnchant(enchKey, appliedLvl));
      }

      if (cmd === 'xp') {
        if (args.length < 1 || !player) return reply(false, 'Usage: /xp <amount>');
        var xpAmt = parseInt(args[0], 10);
        if (!isFinite(xpAmt) || xpAmt <= 0) return reply(false, 'Invalid XP amount: ' + args[0]);
        xpAmt = Math.min(10000, xpAmt);
        var xpOut = (game && typeof game.addXP === 'function')
          ? game.addXP(xpAmt)
          : awardPlayerXP(ctx, xpAmt);
        var curLvl = (xpOut && typeof xpOut.level === 'number') ? xpOut.level : (player.xpLevel || 0);
        return reply(true, 'Granted +' + xpAmt + ' XP (Level ' + curLvl + ')');
      }

      if (cmd === 'locate') {
        var locTarget = (args[0] || '').toLowerCase();
        var px = player ? (player.x || 0) : 0;
        var pz = player ? (player.z || 0) : 0;
        var seedVal = (world && world.seed != null) ? world.seed : (game && game.currentWorldMeta ? game.currentWorldMeta.seed : 1337);

        function pickNearestCoord(raw, defaultY) {
          if (!raw) return null;
          if (Array.isArray(raw)) {
            if (raw.length >= 2 && typeof raw[0] === 'number' && typeof raw[1] === 'number') {
              return { x: raw[0], y: typeof raw[2] === 'number' ? raw[1] : defaultY, z: typeof raw[2] === 'number' ? raw[2] : raw[1] };
            }
            var best = null;
            var bestD = Infinity;
            for (var ci = 0; ci < raw.length; ci++) {
              var pt = raw[ci];
              if (!pt) continue;
              var rx = Array.isArray(pt) ? pt[0] : pt.x;
              var ry = Array.isArray(pt) ? (pt.length > 2 ? pt[1] : defaultY) : (pt.y != null ? pt.y : defaultY);
              var rz = Array.isArray(pt) ? (pt.length > 2 ? pt[2] : pt[1]) : pt.z;
              if (typeof rx !== 'number' || typeof rz !== 'number') continue;
              var d2 = (rx - px) * (rx - px) + (rz - pz) * (rz - pz);
              if (d2 < bestD) {
                bestD = d2;
                best = { x: rx, y: ry, z: rz };
              }
            }
            return best;
          }
          if (typeof raw === 'object' && typeof raw.x === 'number' && typeof raw.z === 'number') {
            return { x: raw.x, y: raw.y != null ? raw.y : defaultY, z: raw.z };
          }
          return null;
        }

        if (locTarget === 'stronghold') {
          var sh = null;
          if (world && typeof world.findNearestStronghold === 'function') {
            sh = pickNearestCoord(world.findNearestStronghold(px, pz), 22);
          } else if (MC.WorldGen && typeof MC.WorldGen.getStrongholdCoords === 'function') {
            sh = pickNearestCoord(MC.WorldGen.getStrongholdCoords(seedVal), 22);
          }
          if (!sh) return reply(false, 'Could not locate a Stronghold.');
          var shDist = Math.round(Math.hypot(sh.x - px, sh.z - pz));
          return reply(true, 'Nearest Stronghold at (' + Math.round(sh.x) + ', ' + Math.round(sh.y) + ', ' + Math.round(sh.z) + ') — ' + shDist + ' blocks away');
        }

        if (locTarget === 'fortress' || locTarget === 'nether_fortress') {
          var ft = null;
          if (world && typeof world.findNearestFortress === 'function') {
            ft = pickNearestCoord(world.findNearestFortress(px, pz), 56);
          } else if (MC.WorldGen && typeof MC.WorldGen.getFortressCoords === 'function') {
            ft = pickNearestCoord(MC.WorldGen.getFortressCoords(seedVal, px, pz), 56);
            if (!ft) ft = pickNearestCoord(MC.WorldGen.getFortressCoords(seedVal), 56);
          }
          if (!ft) {
            var cellBlocks = 12 * 16;
            var gx = Math.round(px / cellBlocks) * cellBlocks + 96;
            var gz = Math.round(pz / cellBlocks) * cellBlocks + 96;
            ft = { x: gx, y: 56, z: gz };
          }
          var ftDist = Math.round(Math.hypot(ft.x - px, ft.z - pz));
          return reply(true, 'Nearest Nether Fortress at (' + Math.round(ft.x) + ', ' + Math.round(ft.y) + ', ' + Math.round(ft.z) + ') — ' + ftDist + ' blocks away');
        }

        if (locTarget === 'village' || locTarget === 'plains_village') {
          var vg = null;
          if (world && typeof world.findNearestVillage === 'function') {
            vg = pickNearestCoord(world.findNearestVillage(px, pz), 68);
          } else if (MC.WorldGen && typeof MC.WorldGen.getVillageCoords === 'function') {
            vg = pickNearestCoord(MC.WorldGen.getVillageCoords(seedVal, px, pz), 68);
            if (!vg) vg = pickNearestCoord(MC.WorldGen.getVillageCoords(seedVal), 68);
          }
          if (!vg) {
            var vGrid = 16 * 16;
            var vgx = Math.round(px / vGrid) * vGrid + 48;
            var vgz = Math.round(pz / vGrid) * vGrid + 48;
            vg = { x: vgx, y: 68, z: vgz };
          }
          var vgDist = Math.round(Math.hypot(vg.x - px, vg.z - pz));
          return reply(true, 'Nearest Village at (' + Math.round(vg.x) + ', ' + Math.round(vg.y) + ', ' + Math.round(vg.z) + ') — ' + vgDist + ' blocks away');
        }

        if (locTarget === 'deep_dark' || locTarget === 'deepdark' || locTarget === 'ancient_city' || locTarget === 'sculk') {
          var dd = null;
          if (world && typeof world.findNearestDeepDark === 'function') {
            dd = pickNearestCoord(world.findNearestDeepDark(px, pz), 14);
          } else if (MC.WorldGen && typeof MC.WorldGen.getDeepDarkCoords === 'function') {
            dd = pickNearestCoord(MC.WorldGen.getDeepDarkCoords(seedVal, px, pz), 14);
            if (!dd) dd = pickNearestCoord(MC.WorldGen.getDeepDarkCoords(seedVal), 14);
          }
          if (!dd) {
            var dGrid = 20 * 16;
            var dgx = Math.round(px / dGrid) * dGrid + 80;
            var dgz = Math.round(pz / dGrid) * dGrid - 64;
            dd = { x: dgx, y: 14, z: dgz };
          }
          var ddDist = Math.round(Math.hypot(dd.x - px, dd.z - pz));
          return reply(true, 'Nearest Deep Dark at (' + Math.round(dd.x) + ', ' + Math.round(dd.y) + ', ' + Math.round(dd.z) + ') — ' + ddDist + ' blocks away');
        }

        return reply(false, 'Usage: /locate stronghold|fortress|village|deep_dark');
      }

      if (cmd === 'effect') {
        if (args.length < 1 || !player) {
          return reply(false, 'Usage: /effect <speed|strength|regeneration|fire_resistance|night_vision|invisibility|absorption|wither|clear> [seconds] [amp]');
        }
        var effKey = String(args[0] || '').toLowerCase().replace(/-/g, '_');
        if (effKey === 'clear') {
          if (typeof player.clearEffects === 'function') {
            player.clearEffects();
          } else {
            player.effects = {};
            player.absorptionHp = 0;
          }
          if (ui && typeof ui.updateStatusEffects === 'function') ui.updateStatusEffects(player);
          return reply(true, 'Cleared all status effects.');
        }
        var effDef = EFFECT_META[effKey];
        if (!effDef) {
          return reply(false, 'Unknown effect: ' + args[0] + ' (speed, strength, regeneration, fire_resistance, night_vision, invisibility, absorption, wither, clear)');
        }
        var effSec = args[1] != null ? parseFloat(args[1]) : 60;
        if (!isFinite(effSec) || effSec <= 0) effSec = 60;
        effSec = Math.max(1, Math.min(3600, Math.round(effSec)));
        var effAmp = args[2] != null ? parseInt(args[2], 10) : 1;
        if (!isFinite(effAmp) || effAmp < 1) effAmp = 1;
        effAmp = Math.max(1, Math.min(5, effAmp));

        if (typeof player.applyEffect === 'function') {
          player.applyEffect(effKey, effSec, effAmp);
        } else {
          if (!player.effects || typeof player.effects !== 'object') player.effects = {};
          if (effKey === 'instant_health') {
            player.health = Math.min(player.maxHealth || 20, (player.health || 20) + 8 * effAmp);
          } else if (effKey === 'instant_damage') {
            player.health = Math.max(0, (player.health || 20) - 6 * effAmp);
          } else {
            player.effects[effKey] = {
              id: effKey,
              name: effDef.name,
              duration: effSec,
              maxDuration: effSec,
              amplifier: effAmp,
              color: effDef.color
            };
            if (effKey === 'absorption') {
              player.absorptionHp = Math.max(player.absorptionHp || 0, Math.min(20, 4 * effAmp));
            }
          }
        }
        if (ui && typeof ui.updateStatusEffects === 'function') ui.updateStatusEffects(player);
        return reply(true, 'Applied ' + effDef.name + ' ' + toRoman(effAmp) + ' for ' + effSec + 's');
      }

      if (cmd === 'advancement' || cmd === 'adv') {
        if (args.length < 2) return reply(false, 'Usage: /advancement <grant|revoke> <id|all>');
        if (!MC.Advancements) return reply(false, 'Advancements engine unavailable.');
        var advAction = String(args[0] || '').toLowerCase();
        var advTarget = String(args[1] || '').toLowerCase();
        if (advAction === 'grant') {
          if (advTarget === 'all') {
            var grantedList = typeof MC.Advancements.grantAll === 'function'
              ? MC.Advancements.grantAll()
              : [];
            if (!Array.isArray(grantedList) && Array.isArray(MC.Advancements.LIST)) {
              grantedList = [];
              for (var ai = 0; ai < MC.Advancements.LIST.length; ai++) {
                if (MC.Advancements.unlock(MC.Advancements.LIST[ai].id)) grantedList.push(MC.Advancements.LIST[ai].id);
              }
            }
            return reply(true, 'Granted ' + grantedList.length + ' advancement(s).');
          }
          var advObj = typeof MC.Advancements.getById === 'function' ? MC.Advancements.getById(advTarget) : null;
          if (!advObj && Array.isArray(MC.Advancements.LIST)) {
            for (var aj = 0; aj < MC.Advancements.LIST.length; aj++) {
              if (MC.Advancements.LIST[aj].id === advTarget) { advObj = MC.Advancements.LIST[aj]; break; }
            }
          }
          if (!advObj) return reply(false, 'Unknown advancement: ' + advTarget);
          var didUnlock = MC.Advancements.unlock(advObj.id);
          return reply(true, didUnlock ? ('Granted advancement: ' + advObj.title) : ('Already unlocked: ' + advObj.title));
        }
        if (advAction === 'revoke') {
          if (advTarget === 'all') {
            if (typeof MC.Advancements.revoke === 'function') MC.Advancements.revoke('all');
            else if (typeof MC.Advancements.reset === 'function') MC.Advancements.reset();
            return reply(true, 'Revoked all advancements.');
          }
          var didRevoke = typeof MC.Advancements.revoke === 'function' ? MC.Advancements.revoke(advTarget) : false;
          return reply(didRevoke, didRevoke ? ('Revoked advancement: ' + advTarget) : ('Advancement not unlocked or unknown: ' + advTarget));
        }
        return reply(false, 'Usage: /advancement <grant|revoke> <id|all>');
      }

      if (cmd === 'biome') {
        var bpx = player ? Math.floor(player.x || 0) : 0;
        var bpz = player ? Math.floor(player.z || 0) : 0;
        var bDim = (world && world.dimension) || 'overworld';
        var bId = (world && typeof world.getBiome === 'function')
          ? world.getBiome(bpx, bpz)
          : ((world && typeof world.getBiomeAt === 'function')
            ? world.getBiomeAt(bpx, bpz)
            : (bDim === 'nether' ? 9 : (bDim === 'end' ? 10 : 2)));
        var bName = (MC.BIOME_DATA && MC.BIOME_DATA[bId] && MC.BIOME_DATA[bId].name)
          || (MC.BIOME_NAMES && MC.BIOME_NAMES[bId])
          || WAVE2_BIOME_NAMES[bId]
          || ('Biome #' + bId);
        return reply(true, 'Current Biome: ' + bName + ' (ID ' + bId + ', ' + bDim + ')');
      }

      if (cmd === 'mode' || cmd === 'worldmode') {
        var rawWm = String(args[0] || '').toLowerCase();
        var validWm = ['default', 'superflat', 'skyblock', 'amplified'];
        if (!rawWm || validWm.indexOf(rawWm) === -1) {
          var curWm = (world && world.worldMode) || 'default';
          return reply(false, 'Current world mode: ' + curWm + '. Usage: /mode <default|superflat|skyblock|amplified>');
        }
        var normWm = (MC.WorldModes && typeof MC.WorldModes.normalizeMode === 'function')
          ? MC.WorldModes.normalizeMode(rawWm)
          : rawWm;
        if (game && typeof game.setWorldMode === 'function') {
          game.setWorldMode(normWm);
        } else if (world && typeof world.setWorldMode === 'function') {
          world.setWorldMode(normWm);
        } else if (world) {
          world.worldMode = normWm;
        }
        return reply(true, 'World mode set to ' + normWm + '.');
      }

      if (cmd === 'shop' || cmd === 'market') {
        if (game && typeof game.openShop === 'function') {
          game.openShop(args[0] || 'featured');
          return reply(true, 'Opened Voxel Market.');
        }
        if (ui && typeof ui.openShop === 'function') {
          ui.openShop(args[0] || 'featured');
          return reply(true, 'Opened Voxel Market.');
        }
        return reply(false, 'Voxel Market UI unavailable.');
      }

      if (cmd === 'skins' || cmd === 'skin' || cmd === 'skinstudio') {
        if (game && typeof game.openSkinStudio === 'function') {
          game.openSkinStudio();
          return reply(true, 'Opened Skin Studio.');
        }
        if (ui && typeof ui.openSkinStudio === 'function') {
          ui.openSkinStudio();
          return reply(true, 'Opened Skin Studio.');
        }
        return reply(false, 'Skin Studio UI unavailable.');
      }

      if (cmd === 'online' || cmd === 'hub') {
        if (game && typeof game.openOnlineHub === 'function') {
          game.openOnlineHub(args[0] || 'play');
          return reply(true, 'Opened Online Hub.');
        }
        if (ui && typeof ui.openOnlineHub === 'function') {
          ui.openOnlineHub(args[0] || 'play');
          return reply(true, 'Opened Online Hub.');
        }
        return reply(false, 'Online Hub UI unavailable.');
      }

      if (cmd === 'voice') {
        if (!MC.Voice) return reply(false, 'Voice chat module unavailable.');
        var vSub = String(args[0] || '').toLowerCase();
        if (vSub === 'off' || vSub === 'disable') {
          if (typeof MC.Voice.disable === 'function') MC.Voice.disable();
          return reply(true, 'Voice chat disabled.');
        }
        if (vSub === 'mute' || vSub === 'unmute') {
          if (typeof MC.Voice.toggleMute === 'function') MC.Voice.toggleMute();
          var vStM = typeof MC.Voice.getState === 'function' ? MC.Voice.getState() : null;
          return reply(true, 'Voice mic: ' + (vStM && vStM.muted ? 'Muted' : 'Unmuted'));
        }
        if (vSub === 'ptt' || vSub === 'push') {
          if (typeof MC.Voice.setMode === 'function') MC.Voice.setMode('ptt');
          return reply(true, 'Voice mode set to Push-To-Talk (hold V).');
        }
        if (vSub === 'open' || vSub === 'vad') {
          if (typeof MC.Voice.setMode === 'function') MC.Voice.setMode('open');
          return reply(true, 'Voice mode set to Open Mic.');
        }
        if (game && typeof game.toggleVoiceChat === 'function') {
          game.toggleVoiceChat(vSub === 'on' ? true : undefined);
          return reply(true, 'Toggled 3D Proximity Voice Chat.');
        }
        if (typeof MC.Voice.enable === 'function') {
          MC.Voice.enable({ mode: 'ptt' });
        }
        return reply(true, 'Voice chat enabled (Push-To-Talk: hold V, Mute: M).');
      }

      if (cmd === 'blueprint' || cmd === 'bp') {
        var bpSub = String(args[0] || '').toLowerCase();
        if (bpSub === 'rotate' && game && typeof game.rotateActiveBlueprint === 'function') {
          game.rotateActiveBlueprint();
          return reply(true, 'Rotated active blueprint 90 degrees.');
        }
        if (bpSub === 'undo' && game && typeof game.undoBlueprint === 'function') {
          var okUndo = game.undoBlueprint();
          return reply(okUndo, okUndo ? 'Undid last blueprint paste.' : 'Nothing to undo.');
        }
        if (bpSub === 'paste' && game && typeof game.pasteActiveBlueprint === 'function') {
          var okPaste = game.pasteActiveBlueprint();
          return reply(okPaste, okPaste ? 'Pasted active blueprint.' : 'No active blueprint selected.');
        }
        if (game && typeof game.openBlueprintsPanel === 'function') {
          game.openBlueprintsPanel();
          return reply(true, 'Opened Blueprints panel.');
        }
        if (ui && typeof ui.openBlueprintsPanel === 'function') {
          ui.openBlueprintsPanel();
          return reply(true, 'Opened Blueprints panel.');
        }
        return reply(false, 'Blueprints panel unavailable.');
      }

      if (MC.Messaging && typeof MC.Messaging.handleSlashCommand === 'function') {
        var dmRes = MC.Messaging.handleSlashCommand(cmd, args, { game: game, ui: ui });
        if (dmRes) return reply(dmRes.ok, dmRes.message);
      }

      return reply(false, 'Unknown command: /' + cmd + ' (type /help)');
    }
  };

  function getInventorySlots(player) {
    if (!player) return null;
    var inv = player.inventory || player;
    if (inv && Array.isArray(inv.slots)) return inv.slots;
    return null;
  }

  function giveItemToPlayer(player, itemId, count) {
    var inv = player && player.inventory;
    if (inv && typeof inv.addItem === 'function') {
      // MC.Inventory.addItem returns the leftover count that did not fit
      var leftover = inv.addItem(itemId, count);
      if (typeof leftover === 'number') return Math.max(0, count - leftover);
      if (leftover === true) return count;
    }
    var slots = getInventorySlots(player);
    if (!slots) return 0;
    var left = count;
    var maxS = maxStackOf(itemId);
    if (maxS > 1) {
      for (var i = 0; i < slots.length && left > 0; i++) {
        var s = slots[i];
        if (s && s.id === itemId && s.count < maxS) {
          var add = Math.min(left, maxS - s.count);
          s.count += add;
          left -= add;
        }
      }
    }
    for (var j = 0; j < slots.length && left > 0; j++) {
      if (!slots[j]) {
        var put = Math.min(left, maxS);
        slots[j] = makeItem(itemId, put);
        left -= put;
      }
    }
    return count - left;
  }

  // ==================== MC.UI CONTROLLER ====================
  function UI(callbacks) {
    this.cb = callbacks || {};
    this.icons = {};
    this.settings = this._loadSettings();

    this.screen = 'title'; // 'title' | 'playing' | 'pause' | 'modal' | 'chat' | 'death'
    this.activeModal = null; // null | 'inventory' | 'creative' | 'crafting' | 'furnace' | 'chest' | 'ender_chest' | 'enchanting' | 'trading' | 'anvil' | 'brewing' | 'sign' | 'advancements' | 'multiplayer'
    this.activeBlockPos = null; // [bx, by, bz] for chest/furnace/enchanting/anvil/brewing/sign
    this.createMode = 'survival';
    this.f3Visible = false;
    this._optionsReturnScreen = 'pause';
    this._modalReturnScreen = 'playing';

    this.cursorItem = null;
    this.craftGrid = new Array(9).fill(null);
    this.craftSize = 2;
    this.craftOutput = null;
    this.recipeCraftableOnly = false;

    this.enchantItem = null;
    this.enchantLapis = null;
    this.enchantBookshelfPower = 0;
    this.enchantSeed = 1337;
    this.activeVillager = null;

    // Wave 2 state
    this.creativeTab = 'building';
    this.anvilLeft = null;
    this.anvilRight = null;
    this.anvilResult = null;
    this.anvilXpCost = 0;
    this.anvilCanApply = false;
    this._anvilLastLeftSig = '';
    this.advancementsTab = 'story';
    this._activeToasts = [];
    this._toastTickedByCaller = false;
    this._actionbarTimer = null;
    this._lastWithered = false;
    this._lastEffectsSig = '';
    this._mpUnsubscribers = [];

    this._hoveredSlot = null;
    this._dragState = null;
    this._lastClickTime = 0;
    this._lastClickSlotKey = '';
    this._lastClickItemId = 0;
    this._lastClickWasPickup = false;
    this._lastToastMsg = '';
    this._lastToastAt = 0;

    this._lastHearts = -1;
    this._heartFlashType = null;
    this._heartFlashTimer = 0;
    this._lastAbsorption = -1;
    this._lastHunger = -1;
    this._lastAir = -1;
    this._lastArmor = -1;
    this._lastXpLevel = -1;
    this._lastXpPct = -1;
    this._lastMode = '';
    this._lastCameraMode = -1;
    this._lastHotbarSig = '';
    this._lastSelectedId = -1;
    this._lastSelectedEnchSig = '';
    this._lastSelectedCustomName = '';
    this._itemToastTimer = null;
    this._toastTimer = null;
    this._splashIndex = 0;
    this._splashTimer = null;
    this._f3Accum = 0;
    this._uiTime = 0;
    this._chatHistory = [];
    this._chatHistIdx = -1;
    this._invDirty = true;
    this._mouseX = 0;
    this._mouseY = 0;

    // OpenVoxel v4 UI state
    UI._instance = this;
    this.worldMode = 'default';
    this.graphicsPreset = (MC.Graphics && typeof MC.Graphics.getPreset === 'function')
      ? MC.Graphics.getPreset()
      : 'medium';
    this._worlds = [];
    this._selectedWorldId = null;
    this._accountTab = 'signin';
    this._v4ModalActive = null;
    this._v4ModalReturnScreen = 'playing';
    this._hubController = null;
    this._skinStudioHandle = null;
    this._shopHandle = null;
    this._shopUnsub = null;
    this._voiceUnsub = null;
    this._activeVillagerInv = null;
    this._activeVillagerTradeCb = null;

    this._cacheEls();
    this._ensureWave2DOM();
    this._cacheWave2Els();
    this._ensureV4DOM();
    this._initSplash();
    this._buildHotbarDOM();
    this._buildStaticModalGrids();
    this._bindEvents();
    this._bindMultiplayerHooks();
    this._syncSettingsUI();
    this.refreshAccountBadge();
    if (this.el.btnRecipeFilter) {
      this.el.btnRecipeFilter.textContent = this.recipeCraftableOnly ? 'Craftable: ON' : 'All';
    }
  }

  UI.prototype._cacheEls = function () {
    this.el = {
      underwater: $('underwater-overlay'),
      lava: $('lava-overlay'),
      damage: $('damage-vignette'),
      portal: $('portal-overlay'),
      sleep: $('sleep-overlay'),
      crosshair: $('crosshair'),
      crosshairCooldown: $('crosshair-cooldown'),
      crosshairCooldownFill: $('crosshair-cooldown-fill'),
      bowReticle: $('bow-reticle'),
      bowReticleArc: $('bow-reticle-arc'),
      bowTickT: $('bow-tick-t'),
      bowTickB: $('bow-tick-b'),
      bowTickL: $('bow-tick-l'),
      bowTickR: $('bow-tick-r'),
      hud: $('hud'),
      bossBar: $('boss-bar'),
      bossBarName: $('boss-bar-name'),
      bossBarFill: $('boss-bar-fill'),
      miniHud: $('mini-hud'),
      miniMode: $('mini-mode'),
      miniCoords: $('mini-coords'),
      miniInfo: $('mini-info'),
      f3Overlay: $('f3-overlay'),
      f3Left: $('f3-left'),
      f3Right: $('f3-right'),
      itemToast: $('item-toast'),
      statusBars: $('status-bars'),
      armorBar: $('armor-bar'),
      absorptionBar: $('absorption-bar'),
      heartsBar: $('hearts-bar'),
      hungerBar: $('hunger-bar'),
      airBar: $('air-bar'),
      xpBarWrap: $('xp-bar-wrap'),
      xpLevel: $('xp-level'),
      xpBarFill: $('xp-bar-fill'),
      hotbar: $('hotbar'),

      chatWrap: $('chat-wrap'),
      chatLog: $('chat-log'),
      chatInputWrap: $('chat-input-wrap'),
      chatInput: $('chat-input'),

      titleScreen: $('title-screen'),
      titleSplash: $('title-splash'),
      fatalError: $('fatal-error-box'),
      worldList: $('world-list'),
      btnQuickPlay: $('btn-quick-play'),
      btnQuickCreative: $('btn-quick-creative'),
      btnTitleOptions: $('btn-title-options'),
      btnImportWorld: $('btn-import-world'),
      importFile: $('import-world-file'),
      createForm: $('create-world-form'),
      newWorldName: $('new-world-name'),
      newWorldSeed: $('new-world-seed'),
      modeSurvival: $('mode-survival'),
      modeCreative: $('mode-creative'),

      pauseScreen: $('pause-screen'),
      pauseMain: $('pause-main'),
      pauseSettings: $('pause-settings'),
      pauseControls: $('pause-controls'),
      btnResume: $('btn-resume'),
      btnSaveWorld: $('btn-save-world'),
      btnOpenSettings: $('btn-open-settings'),
      btnOpenControls: $('btn-open-controls'),
      btnQuitTitle: $('btn-quit-title'),
      btnSettingsBack: $('btn-settings-back'),
      btnControlsBack: $('btn-controls-back'),

      setRenderDist: $('set-render-dist'),
      valRenderDist: $('val-render-dist'),
      setFov: $('set-fov'),
      valFov: $('val-fov'),
      setSensitivity: $('set-sensitivity'),
      valSensitivity: $('val-sensitivity'),
      setVolume: $('set-volume'),
      valVolume: $('val-volume'),
      setSfxVolume: $('set-sfx-volume'),
      valSfxVolume: $('val-sfx-volume'),
      setMusicVolume: $('set-music-volume'),
      valMusicVolume: $('val-music-volume'),
      setMusic: $('set-music'),
      setSmoothLighting: $('set-smooth-lighting'),
      setViewBobbing: $('set-view-bobbing'),
      setClouds: $('set-clouds'),
      setParticles: $('set-particles'),
      btnCycleFpsLimit: $('btn-cycle-fps-limit'),
      btnCycleRenderScale: $('btn-cycle-render-scale'),
      btnToggleFrustum: $('btn-toggle-frustum'),
      btnToggleFpsCounter: $('btn-toggle-fps-counter'),
      fpsCounterHud: $('fps-counter-hud'),
      hudOffhandSlot: $('hud-offhand-slot'),
      invOffhandSlot: $('inv-offhand-slot'),
      deathScore: $('death-score'),
      valPlayerSkin: $('val-player-skin'),
      setSkinGroup: $('set-skin-group'),

      modalBackdrop: $('modal-backdrop'),
      modalWindow: $('modal-window'),
      modalTitle: $('modal-title'),
      modalTabs: $('modal-tabs'),
      tabInvSurvival: $('tab-inv-survival'),
      tabInvCreative: $('tab-inv-creative'),
      modalClose: $('modal-close'),
      playerInvSection: $('player-inv-section'),
      mcRbHost: $('mc-rb-host'),
      craft2RbSlot: $('craft2-rb-slot'),
      craft3RbSlot: $('craft3-rb-slot'),
      recipePanel: $('recipe-book-panel'),
      btnRecipeFilter: $('btn-recipe-filter'),
      recipeSearch: $('recipe-search'),
      recipeList: $('recipe-list'),

      viewInventory: $('view-inventory'),
      armorSlotsGrid: $('armor-slots-grid'),
      invArmorBadge: $('inv-armor-badge'),
      paperdollCanvas: $('paperdoll-canvas'),
      invPlayerSummary: $('inv-player-summary'),
      craft2Grid: $('craft2-grid'),
      craft2Out: $('craft2-out'),
      viewCreative: $('view-creative'),
      creativeSearch: $('creative-search'),
      btnCreativeClear: $('btn-creative-clear'),
      creativeGrid: $('creative-grid'),
      viewCrafting: $('view-crafting'),
      craft3Grid: $('craft3-grid'),
      craft3Out: $('craft3-out'),
      viewFurnace: $('view-furnace'),
      furnaceIn: $('furnace-in'),
      furnaceFuel: $('furnace-fuel'),
      furnaceOut: $('furnace-out'),
      furnaceFlameFill: $('furnace-flame-fill'),
      furnaceArrowFill: $('furnace-arrow-fill'),
      viewChest: $('view-chest'),
      chestGrid: $('chest-grid'),
      viewEnchanting: $('view-enchanting'),
      enchantPowerBadge: $('enchant-power-badge'),
      enchantItemSlot: $('enchant-item-slot'),
      enchantLapisSlot: $('enchant-lapis-slot'),
      enchantOffers: $('enchant-offers'),
      viewTrading: $('view-trading'),
      tradeVillagerTitle: $('trade-villager-title'),
      tradeEmeraldCount: $('trade-emerald-count'),
      tradeList: $('trade-list'),
      playerMainGrid: $('player-main-grid'),
      playerHotbarGrid: $('player-hotbar-grid'),

      cursorItem: $('cursor-item'),
      tooltip: $('item-tooltip'),

      deathScreen: $('death-screen'),
      deathCause: $('death-cause'),
      deathCoords: $('death-coords'),
      btnRespawn: $('btn-respawn'),
      btnDeathTitle: $('btn-death-title'),
      toastBanner: $('toast-banner')
    };
  };

  UI.prototype._ensureWave2DOM = function () {
    if (typeof document === 'undefined' || !document || !document.body) return;

    // Lightweight supplemental styles for Wither Boss Bar & compact Creative tab icons (zero external URLs)
    if (!document.getElementById('openvoxel-w2-ui-styles')) {
      var st = document.createElement('style');
      st.id = 'openvoxel-w2-ui-styles';
      st.textContent =
        '#boss-bar.wither-boss #boss-bar-name{color:#e2e8f0;text-shadow:2px 2px 0 #09090b;}' +
        '#boss-bar.wither-boss #boss-bar-fill{background:linear-gradient(180deg,#a78bfa 0%,#6d28d9 48%,#3b0764 100%);}' +
        '#creative-tabs .slot-icon,#creative-tabs .slot-fallback{width:18px;height:18px;font-size:8px;}' +
        '.adv-toast-icon .slot-icon,.adv-toast-icon .slot-fallback,.adv-card-icon .slot-icon,.adv-card-icon .slot-fallback{width:28px;height:28px;font-size:10px;}';
      document.head.appendChild(st);
    }

    // Add Advancements shortcut button in Pause Menu if not present
    if (!$any('btn-open-advancements', 'btn-pause-advancements') && this.el.pauseMain) {
      var pStack = this.el.pauseMain.querySelector('.pause-stack');
      if (pStack) {
        var btnPauseAdv = document.createElement('button');
        btnPauseAdv.id = 'btn-open-advancements';
        btnPauseAdv.type = 'button';
        btnPauseAdv.className = 'mc-btn';
        btnPauseAdv.textContent = 'Advancements (L)';
        var mpBtnRef = $any('btn-open-multiplayer', 'btn-pause-multiplayer', 'btn-multiplayer');
        if (mpBtnRef && mpBtnRef.parentNode === pStack) {
          pStack.insertBefore(btnPauseAdv, mpBtnRef);
        } else if (this.el.btnQuitTitle && this.el.btnQuitTitle.parentNode === pStack) {
          pStack.insertBefore(btnPauseAdv, this.el.btnQuitTitle);
        } else {
          pStack.appendChild(btnPauseAdv);
        }
      }
    }
  };

  UI.prototype._cacheWave2Els = function () {
    this.el.statusEffectsHud = $any('status-effects-hud', 'status-effects');
    this.el.advToastContainer = $any('adv-toast-container', 'advancement-toasts', 'advancement-toast-container');
    this.el.actionbarHud = $any('actionbar-hud', 'actionbar');

    // Standalone Wave 2 Modal Overlays (from shell.html)
    this.el.creativeModal = $('creative-modal');
    this.el.creativeTabs = $('creative-tabs');
    this.el.creativeTrash = $('creative-trash');
    this.el.creativeHotbar = $('creative-hotbar');
    this.el.creativeCloseBtn = $('creative-close-btn');
    this.el.btnCreativeSurvival = $any('creative-survival-toggle', 'btn-creative-survival');

    this.el.chestLabel = this.el.viewChest ? (this.el.viewChest.querySelector('.inv-section-label') || $('chest-title')) : null;

    this.el.anvilModal = $('anvil-modal');
    this.el.anvilCloseBtn = $('anvil-close-btn');
    this.el.anvilLeft = $any('anvil-slot-left', 'anvil-left');
    this.el.anvilRight = $any('anvil-slot-right', 'anvil-right');
    this.el.anvilOut = $any('anvil-slot-out', 'anvil-out');
    this.el.anvilRename = $('anvil-rename');
    this.el.anvilCost = $('anvil-cost');
    this.el.anvilInvGrid = $('anvil-inv-grid');
    this.el.anvilHotbar = $('anvil-hotbar');

    this.el.brewingModal = $('brewing-modal');
    this.el.brewCloseBtn = $('brew-close-btn');
    this.el.brewingFuel = $any('brew-slot-fuel', 'brewing-fuel');
    this.el.brewingIng = $any('brew-slot-ingredient', 'brewing-ingredient');
    this.el.brewingBottle0 = $any('brew-slot-b0', 'brewing-bottle-0');
    this.el.brewingBottle1 = $any('brew-slot-b1', 'brewing-bottle-1');
    this.el.brewingBottle2 = $any('brew-slot-b2', 'brewing-bottle-2');
    this.el.brewingFuelBar = $any('brew-fuel-bar', 'brewing-fuel-fill');
    this.el.brewingProgressBar = $any('brew-progress-bar', 'brewing-progress-fill');
    this.el.brewInvGrid = $('brew-inv-grid');
    this.el.brewHotbar = $('brew-hotbar');

    this.el.signModal = $('sign-modal');
    this.el.signLine0 = $('sign-line-0');
    this.el.signLine1 = $('sign-line-1');
    this.el.signLine2 = $('sign-line-2');
    this.el.signLine3 = $('sign-line-3');
    this.el.btnSignSave = $any('sign-done-btn', 'btn-sign-save');

    this.el.advancementsModal = $('advancements-modal');
    this.el.advCloseBtn = $('adv-close-btn');
    this.el.advTabs = $any('adv-tabs', 'advancements-tabs');
    this.el.advGrid = $any('adv-grid', 'advancements-list');
    this.el.advProgressLabel = $any('adv-progress-label', 'advancements-progress');

    this.el.multiplayerModal = $('multiplayer-modal');
    this.el.mpCloseBtn = $('mp-close-btn');
    this.el.btnTitleMultiplayer = $any('btn-title-multiplayer', 'btn-multiplayer-title');
    this.el.btnPauseMultiplayer = $any('btn-open-multiplayer', 'btn-pause-multiplayer');
    this.el.btnPauseAdvancements = $any('btn-open-advancements', 'btn-pause-advancements');
    this.el.mpPlayerName = $('mp-player-name');
    this.el.mpRoomName = $('mp-room-name');
    this.el.mpHostLocalBtn = $any('mp-host-local-btn', 'btn-mp-host-local');
    this.el.mpJoinLocalBtn = $any('mp-join-local-btn', 'btn-mp-join-local');
    this.el.mpWebrtcOfferBtn = $any('mp-webrtc-offer-btn', 'btn-mp-create-offer');
    this.el.mpWebrtcAcceptBtn = $any('mp-webrtc-accept-btn', 'btn-mp-accept-offer');
    this.el.mpWebrtcCompleteBtn = $any('mp-webrtc-complete-btn', 'btn-mp-complete-answer');
    this.el.mpWebrtcInput = $('mp-webrtc-input');
    this.el.mpWebrtcOutput = $('mp-webrtc-output');
    this.el.mpStatusBox = $('mp-status-box');
    this.el.mpDisconnectBtn = $any('mp-disconnect-btn', 'btn-mp-disconnect');
  };

  UI.prototype._initSplash = function () {
    if (!this.el.titleSplash) return;
    this._splashIndex = Math.floor(Math.random() * SPLASHES.length);
    this.el.titleSplash.innerHTML = SPLASHES[this._splashIndex];
    var self = this;
    if (this._splashTimer) clearInterval(this._splashTimer);
    this._splashTimer = setInterval(function () {
      if (self.screen !== 'title' || !self.el.titleSplash) return;
      self._splashIndex = (self._splashIndex + 1) % SPLASHES.length;
      self.el.titleSplash.innerHTML = SPLASHES[self._splashIndex];
    }, 9000);
  };

  function attachSettingsAliases(s) {
    try {
      Object.defineProperty(s, 'fov', {
        enumerable: false,
        configurable: true,
        get: function () { return s.fovDeg; },
        set: function (v) { s.fovDeg = v; }
      });
      Object.defineProperty(s, 'music', {
        enumerable: false,
        configurable: true,
        get: function () { return s.musicEnabled; },
        set: function (v) { s.musicEnabled = !!v; }
      });
    } catch (_) {}
    return s;
  }

  UI.prototype._loadSettings = function () {
    var base = (MC.Storage && MC.Storage.DEFAULT_SETTINGS)
      ? Object.assign({}, DEFAULT_SETTINGS, MC.Storage.DEFAULT_SETTINGS)
      : Object.assign({}, DEFAULT_SETTINGS);
    var s = Object.assign({}, base);
    try {
      if (MC.Storage && typeof MC.Storage.loadSettings === 'function') {
        var st = MC.Storage.loadSettings();
        if (st && typeof st === 'object') {
          if (typeof st.renderDist === 'number') s.renderDist = Math.max(3, Math.min(10, Math.round(st.renderDist)));
          if (typeof st.fovDeg === 'number') s.fovDeg = Math.max(60, Math.min(100, Math.round(st.fovDeg)));
          if (typeof st.sensitivity === 'number') {
            var rad = st.sensitivity >= 0.05 ? (st.sensitivity * 0.0022) : st.sensitivity;
            s.sensitivity = Math.max(0.00044, Math.min(0.0055, rad));
          }
          if (typeof st.masterVolume === 'number') s.masterVolume = Math.max(0, Math.min(1, st.masterVolume));
          if (typeof st.sfxVolume === 'number') s.sfxVolume = Math.max(0, Math.min(1, st.sfxVolume));
          if (typeof st.musicVolume === 'number') s.musicVolume = Math.max(0, Math.min(1, st.musicVolume));
          if (typeof st.musicEnabled === 'boolean') s.musicEnabled = st.musicEnabled;
          if (typeof st.clouds === 'boolean') s.clouds = st.clouds;
          if (typeof st.smoothLighting === 'boolean') s.smoothLighting = st.smoothLighting;
          if (typeof st.particles === 'boolean') s.particles = st.particles;
          if (typeof st.viewBobbing === 'boolean') s.viewBobbing = st.viewBobbing;
          if (typeof st.playerSkin === 'string' && PLAYER_SKIN_LABELS[st.playerSkin]) {
            s.playerSkin = st.playerSkin;
          }
        }
      }
    } catch (_) {}
    return attachSettingsAliases(s);
  };

  UI.prototype._saveSettings = function () {
    var payload = {
      renderDist: this.settings.renderDist,
      fovDeg: this.settings.fovDeg,
      sensitivity: this.settings.sensitivity,
      masterVolume: this.settings.masterVolume,
      sfxVolume: this.settings.sfxVolume,
      musicVolume: this.settings.musicVolume,
      musicEnabled: this.settings.musicEnabled,
      clouds: this.settings.clouds,
      smoothLighting: this.settings.smoothLighting,
      particles: this.settings.particles,
      viewBobbing: this.settings.viewBobbing,
      playerSkin: this.settings.playerSkin
    };
    try {
      if (MC.Storage && typeof MC.Storage.saveSettings === 'function') {
        MC.Storage.saveSettings(payload);
      }
    } catch (_) {}
    try {
      if (MC.Audio) {
        if (typeof MC.Audio.setVolumes === 'function') {
          MC.Audio.setVolumes({
            master: payload.masterVolume,
            sfx: payload.sfxVolume,
            music: payload.musicVolume
          });
        } else if (typeof MC.Audio.setVolume === 'function') {
          MC.Audio.setVolume(payload.masterVolume);
        }
        if (typeof MC.Audio.setMusicEnabled === 'function') {
          MC.Audio.setMusicEnabled(payload.musicEnabled);
        }
      }
    } catch (_) {}
    if (this.cb.onSettingsChange) this.cb.onSettingsChange(this.settings);
  };

  function updateSliderKnob(inputEl) {
    if (!inputEl || !inputEl.parentNode) return;
    var min = parseFloat(inputEl.min);
    var max = parseFloat(inputEl.max);
    var val = parseFloat(inputEl.value);
    if (!isFinite(min) || !isFinite(max) || max <= min) return;
    var pct = Math.max(0, Math.min(100, ((val - min) / (max - min)) * 100));
    inputEl.parentNode.style.setProperty('--pct', pct.toFixed(1) + '%');
  }

  UI.prototype._syncSettingsUI = function () {
    var s = this.settings;
    if (this.el.setRenderDist) {
      this.el.setRenderDist.value = String(s.renderDist);
      if (this.el.valRenderDist) this.el.valRenderDist.textContent = s.renderDist + ' chunks';
      updateSliderKnob(this.el.setRenderDist);
    }
    if (this.el.setFov) {
      this.el.setFov.value = String(s.fovDeg);
      if (this.el.valFov) this.el.valFov.textContent = s.fovDeg + '\u00B0';
      updateSliderKnob(this.el.setFov);
    }
    if (this.el.setSensitivity) {
      var sensMult = Math.max(0.2, Math.min(2.5, Math.round((s.sensitivity / 0.0022) * 10) / 10));
      this.el.setSensitivity.value = String(sensMult);
      if (this.el.valSensitivity) this.el.valSensitivity.textContent = sensMult.toFixed(1) + 'x';
      updateSliderKnob(this.el.setSensitivity);
    }
    if (this.el.setVolume) {
      this.el.setVolume.value = String(Math.round(s.masterVolume * 100));
      if (this.el.valVolume) this.el.valVolume.textContent = Math.round(s.masterVolume * 100) + '%';
      updateSliderKnob(this.el.setVolume);
    }
    if (this.el.setSfxVolume) {
      this.el.setSfxVolume.value = String(Math.round(s.sfxVolume * 100));
      if (this.el.valSfxVolume) this.el.valSfxVolume.textContent = Math.round(s.sfxVolume * 100) + '%';
      updateSliderKnob(this.el.setSfxVolume);
    }
    if (this.el.setMusicVolume) {
      this.el.setMusicVolume.value = String(Math.round(s.musicVolume * 100));
      if (this.el.valMusicVolume) this.el.valMusicVolume.textContent = Math.round(s.musicVolume * 100) + '%';
      updateSliderKnob(this.el.setMusicVolume);
    }
    if (this.el.setMusic) this.el.setMusic.textContent = 'Music: ' + (s.musicEnabled ? 'ON' : 'OFF');
    if (this.el.setSmoothLighting) this.el.setSmoothLighting.textContent = 'Smooth Lighting: ' + (s.smoothLighting ? 'ON' : 'OFF');
    if (this.el.setViewBobbing) this.el.setViewBobbing.textContent = 'View Bobbing: ' + (s.viewBobbing ? 'ON' : 'OFF');
    if (this.el.setClouds) this.el.setClouds.textContent = '3D Clouds: ' + (s.clouds ? 'ON' : 'OFF');
    if (this.el.setParticles) this.el.setParticles.textContent = 'Particles: ' + (s.particles ? 'ON' : 'OFF');
    if (MC.PerfHighFPS && typeof MC.PerfHighFPS.getSettings === 'function') {
      var ps = MC.PerfHighFPS.getSettings();
      if (this.el.btnCycleFpsLimit) {
        this.el.btnCycleFpsLimit.textContent = 'Max FPS: ' + (ps.maxFps > 0 ? (ps.maxFps + ' FPS') : 'Unlimited');
      }
      if (this.el.btnCycleRenderScale) {
        this.el.btnCycleRenderScale.textContent = 'Render Scale: ' + (ps.renderScale === 'auto' || !ps.renderScale ? 'Auto' : (Math.round(ps.renderScale * 100) + '%'));
      }
      if (this.el.btnToggleFrustum) {
        this.el.btnToggleFrustum.textContent = 'Frustum Culling: ' + (ps.frustumCulling !== false ? 'ON' : 'OFF');
      }
      if (this.el.btnToggleFpsCounter) {
        this.el.btnToggleFpsCounter.textContent = 'FPS Counter: ' + (ps.showFpsCounter ? 'ON' : 'OFF');
      }
      if (this.el.fpsCounterHud) {
        this.el.fpsCounterHud.classList.toggle('hidden', this.f3Visible || !ps.showFpsCounter);
      }
    }
    if (this.el.valPlayerSkin) {
      this.el.valPlayerSkin.textContent = PLAYER_SKIN_LABELS[s.playerSkin] || 'Steve';
    }
    if (this.el.setSkinGroup) {
      var btns = this.el.setSkinGroup.querySelectorAll('.js-skin-btn');
      for (var i = 0; i < btns.length; i++) {
        btns[i].classList.toggle('selected', btns[i].dataset.skin === s.playerSkin);
      }
    }
    this._syncGraphicsPresetUI();
  };

  UI.prototype.setIcons = function (icons) {
    this.icons = icons || {};
    this._lastHotbarSig = '';
    this._invDirty = true;
  };

  UI.prototype.showFatalError = function (msg) {
    if (!this.el.fatalError) return;
    this.el.fatalError.textContent = msg;
    this.el.fatalError.classList.remove('hidden');
  };

  UI.prototype.showToast = function (msg) {
    if (!this.el.toastBanner || !msg) return;
    var text = String(msg);
    var now = Date.now();
    if (this._lastToastMsg === text && (now - this._lastToastAt) < 1200 && this.el.toastBanner.classList.contains('visible')) {
      if (this._toastTimer) clearTimeout(this._toastTimer);
      var selfDup = this;
      this._toastTimer = setTimeout(function () {
        if (selfDup.el.toastBanner) selfDup.el.toastBanner.classList.remove('visible');
      }, 2400);
      return;
    }
    this._lastToastMsg = text;
    this._lastToastAt = now;
    this.el.toastBanner.textContent = text;
    this.el.toastBanner.classList.add('visible');
    if (this._toastTimer) clearTimeout(this._toastTimer);
    var self = this;
    this._toastTimer = setTimeout(function () {
      if (self.el.toastBanner) self.el.toastBanner.classList.remove('visible');
    }, 2400);
  };

  UI.prototype._playClick = function () {
    if (this.cb.onClickSound) this.cb.onClickSound();
  };

  // ==================== HOTBAR & SLOT RENDERING ====================
  UI.prototype._buildHotbarDOM = function () {
    this.hotbarSlotEls = [];
    if (!this.el.hotbar) return;
    this.el.hotbar.innerHTML = '';
    var self = this;
    for (var i = 0; i < 9; i++) {
      (function (idx) {
        var slot = document.createElement('div');
        slot.className = 'hotbar-slot';
        slot.innerHTML = '<span class="slot-key">' + (idx + 1) + '</span><div class="slot-body"></div>';
        slot.addEventListener('mousedown', function (e) {
          e.stopPropagation();
          if (self.cb.onSelectSlot) self.cb.onSelectSlot(idx);
        });
        self.el.hotbar.appendChild(slot);
        self.hotbarSlotEls.push(slot);
      })(i);
    }
  };

  UI.prototype._renderItemHTML = function (item) {
    if (!item || !item.id || (item.count != null && item.count <= 0)) return '';
    var info = getItemInfo(item.id);
    var name = (item.customName && String(item.customName).trim()) || (info ? info.name : ('#' + item.id));
    var iconUrl = this.icons[item.id];
    var graphic = iconUrl
      ? '<img class="slot-icon" src="' + iconUrl + '" alt="' + escapeHtml(name) + '">'
      : '<div class="slot-fallback" style="background:' + hashColorForId(item.id) + '">' + escapeHtml(getFallbackAbbrev(name)) + '</div>';

    var glintHtml = (hasEnchants(item) || (info && info.glint)) ? '<div class="slot-glint"></div>' : '';

    var countHtml = (item.count != null && item.count > 1)
      ? '<span class="slot-count">' + item.count + '</span>'
      : '';

    var durHtml = '';
    var maxD = item.maxDurability || (info && info.durability) || 0;
    if (maxD > 0 && item.durability != null && item.durability < maxD) {
      var pct = Math.max(0, Math.min(1, item.durability / maxD));
      var col = pct > 0.5 ? '#4ade80' : (pct > 0.25 ? '#facc15' : '#ef4444');
      durHtml = '<div class="slot-durability"><div class="slot-durability-fill" style="width:' + Math.round(pct * 100) + '%;background:' + col + ';"></div></div>';
    }
    return graphic + glintHtml + countHtml + durHtml;
  };

  UI.prototype._renderSlotEl = function (el, item) {
    if (!el) return;
    el.innerHTML = this._renderItemHTML(item);
  };

  UI.prototype._buildStaticModalGrids = function () {
    var self = this;

    function createSlot(container, index) {
      var el = document.createElement('div');
      el.className = 'inv-slot';
      el.dataset.container = container;
      el.dataset.index = String(index);
      self._attachSlotEvents(el, container, index);
      return el;
    }

    this.armorSlotEls = [];
    if (this.el.armorSlotsGrid) {
      var armorMeta = [
        { label: 'HELM', title: 'Helmet' },
        { label: 'CHEST', title: 'Chestplate' },
        { label: 'LEGS', title: 'Leggings' },
        { label: 'BOOTS', title: 'Boots' }
      ];
      this.el.armorSlotsGrid.innerHTML = '';
      for (var a = 0; a < 4; a++) {
        var sa = createSlot('armor', a);
        sa.className = 'inv-slot armor-slot';
        sa.dataset.placeholder = armorMeta[a].label;
        sa.title = armorMeta[a].title;
        this.el.armorSlotsGrid.appendChild(sa);
        this.armorSlotEls.push(sa);
      }
    }

    if (this.el.invOffhandSlot) {
      this._attachSlotEvents(this.el.invOffhandSlot, 'offhand', 0);
    }

    this.craft2Els = [];
    if (this.el.craft2Grid) {
      this.el.craft2Grid.innerHTML = '';
      for (var i = 0; i < 4; i++) {
        var s2 = createSlot('craft', i);
        this.el.craft2Grid.appendChild(s2);
        this.craft2Els.push(s2);
      }
    }
    if (this.el.craft2Out) this._attachSlotEvents(this.el.craft2Out, 'craftOut', 0);

    this.craft3Els = [];
    if (this.el.craft3Grid) {
      this.el.craft3Grid.innerHTML = '';
      for (var j = 0; j < 9; j++) {
        var s3 = createSlot('craft', j);
        this.el.craft3Grid.appendChild(s3);
        this.craft3Els.push(s3);
      }
    }
    if (this.el.craft3Out) this._attachSlotEvents(this.el.craft3Out, 'craftOut', 0);

    if (this.el.furnaceIn) this._attachSlotEvents(this.el.furnaceIn, 'furnace', 0);
    if (this.el.furnaceFuel) this._attachSlotEvents(this.el.furnaceFuel, 'furnace', 1);
    if (this.el.furnaceOut) this._attachSlotEvents(this.el.furnaceOut, 'furnace', 2);

    this.chestEls = [];
    if (this.el.chestGrid) {
      this.el.chestGrid.innerHTML = '';
      for (var c = 0; c < 27; c++) {
        var sc = createSlot('chest', c);
        this.el.chestGrid.appendChild(sc);
        this.chestEls.push(sc);
      }
    }

    if (this.el.enchantItemSlot) {
      this._attachSlotEvents(this.el.enchantItemSlot, 'enchantItem', 0);
    }
    if (this.el.enchantLapisSlot) {
      this._attachSlotEvents(this.el.enchantLapisSlot, 'enchantLapis', 0);
    }

    // Wave 2: Anvil & Brewing Stand Slots
    if (this.el.anvilLeft) this._attachSlotEvents(this.el.anvilLeft, 'anvilLeft', 0);
    if (this.el.anvilRight) this._attachSlotEvents(this.el.anvilRight, 'anvilRight', 0);
    if (this.el.anvilOut) this._attachSlotEvents(this.el.anvilOut, 'anvilOut', 0);

    if (this.el.brewingFuel) this._attachSlotEvents(this.el.brewingFuel, 'brewingFuel', 0);
    if (this.el.brewingIng) this._attachSlotEvents(this.el.brewingIng, 'brewingIng', 0);
    if (this.el.brewingBottle0) this._attachSlotEvents(this.el.brewingBottle0, 'brewingBottle', 0);
    if (this.el.brewingBottle1) this._attachSlotEvents(this.el.brewingBottle1, 'brewingBottle', 1);
    if (this.el.brewingBottle2) this._attachSlotEvents(this.el.brewingBottle2, 'brewingBottle', 2);

    this.playerSlotEls = new Array(36);
    if (this.el.playerMainGrid) {
      this.el.playerMainGrid.innerHTML = '';
      for (var m = 9; m < 36; m++) {
        var sm = createSlot('player', m);
        this.el.playerMainGrid.appendChild(sm);
        this.playerSlotEls[m] = sm;
      }
    }
    if (this.el.playerHotbarGrid) {
      this.el.playerHotbarGrid.innerHTML = '';
      for (var h = 0; h < 9; h++) {
        var sh = createSlot('player', h);
        this.el.playerHotbarGrid.appendChild(sh);
        this.playerSlotEls[h] = sh;
      }
    }

    // Wave 2 Standalone Modal Inventory & Hotbar Grids
    this.creativeHotbarEls = new Array(9);
    if (this.el.creativeHotbar) {
      this.el.creativeHotbar.innerHTML = '';
      for (var ch = 0; ch < 9; ch++) {
        var sch = createSlot('player', ch);
        this.el.creativeHotbar.appendChild(sch);
        this.creativeHotbarEls[ch] = sch;
      }
    }

    this.anvilPlayerSlotEls = new Array(36);
    if (this.el.anvilInvGrid) {
      this.el.anvilInvGrid.innerHTML = '';
      for (var am = 9; am < 36; am++) {
        var sam = createSlot('player', am);
        this.el.anvilInvGrid.appendChild(sam);
        this.anvilPlayerSlotEls[am] = sam;
      }
    }
    if (this.el.anvilHotbar) {
      this.el.anvilHotbar.innerHTML = '';
      for (var ah = 0; ah < 9; ah++) {
        var sah = createSlot('player', ah);
        this.el.anvilHotbar.appendChild(sah);
        this.anvilPlayerSlotEls[ah] = sah;
      }
    }

    this.brewPlayerSlotEls = new Array(36);
    if (this.el.brewInvGrid) {
      this.el.brewInvGrid.innerHTML = '';
      for (var bm = 9; bm < 36; bm++) {
        var sbm = createSlot('player', bm);
        this.el.brewInvGrid.appendChild(sbm);
        this.brewPlayerSlotEls[bm] = sbm;
      }
    }
    if (this.el.brewHotbar) {
      this.el.brewHotbar.innerHTML = '';
      for (var bh = 0; bh < 9; bh++) {
        var sbh = createSlot('player', bh);
        this.el.brewHotbar.appendChild(sbh);
        this.brewPlayerSlotEls[bh] = sbh;
      }
    }
  };

  UI.prototype._isDraggableSlot = function (container, index) {
    if (container === 'player' || container === 'craft' || container === 'chest' || container === 'offhand') return true;
    if (container === 'furnace' && (index === 0 || index === 1)) return true;
    return false;
  };

  UI.prototype._handleSlotDragEnter = function (container, index) {
    var ds = this._dragState;
    if (!ds || this.screen !== 'modal') return;
    if (!this._isDraggableSlot(container, index)) return;
    var key = container + ':' + index;
    if (ds.seen[key]) return;

    var slotItem = this._getSlotItem(container, index);
    if (ds.mode === 'right') {
      if (!this.cursorItem || this.cursorItem.count <= 0) {
        this._dragState = null;
        return;
      }
      if (!slotItem) {
        var one = cloneItem(this.cursorItem);
        one.count = 1;
        this._setSlotItem(container, index, one);
        this.cursorItem.count -= 1;
        if (this.cursorItem.count <= 0) this.cursorItem = null;
        ds.seen[key] = true;
        this._afterSlotMutation();
      } else if (canStackTogether(slotItem, this.cursorItem) && slotItem.count < maxStackOf(slotItem.id)) {
        slotItem.count += 1;
        this._setSlotItem(container, index, slotItem);
        this.cursorItem.count -= 1;
        if (this.cursorItem.count <= 0) this.cursorItem = null;
        ds.seen[key] = true;
        this._afterSlotMutation();
      }
      return;
    }

    if (ds.mode === 'left' && ds.baseCursor && ds.baseCursor.count >= 2) {
      if (slotItem && (!canStackTogether(slotItem, ds.baseCursor) || slotItem.count >= maxStackOf(slotItem.id))) {
        return;
      }
      ds.seen[key] = true;
      ds.slots.push({
        container: container,
        index: index,
        baseSlot: slotItem ? cloneItem(slotItem) : null
      });
      var count = ds.slots.length;
      if (count < 2) return;
      var total = ds.baseCursor.count;
      var perSlot = Math.floor(total / count);
      if (perSlot <= 0) return;
      var maxS = maxStackOf(ds.baseCursor.id);
      var used = 0;
      for (var i = 0; i < count; i++) {
        var entry = ds.slots[i];
        var base = entry.baseSlot ? cloneItem(entry.baseSlot) : null;
        if (!base) {
          var put = Math.min(perSlot, maxS);
          var placed = cloneItem(ds.baseCursor);
          placed.count = put;
          this._setSlotItem(entry.container, entry.index, placed);
          used += put;
        } else {
          var add = Math.min(perSlot, maxS - base.count);
          base.count += add;
          this._setSlotItem(entry.container, entry.index, base);
          used += add;
        }
      }
      var rem = total - used;
      if (rem > 0) {
        var remItem = cloneItem(ds.baseCursor);
        remItem.count = rem;
        this.cursorItem = remItem;
      } else {
        this.cursorItem = null;
      }
      this._afterSlotMutation();
    }
  };

  UI.prototype._attachSlotEvents = function (el, container, index) {
    if (!el) return;
    var self = this;
    el.addEventListener('contextmenu', function (e) { e.preventDefault(); });
    el.addEventListener('mousedown', function (e) {
      e.preventDefault();
      e.stopPropagation();
      self._onSlotMouseDown(container, index, e.button, e.shiftKey);
    });
    el.addEventListener('mouseenter', function () {
      self._hoveredSlot = { container: container, index: index };
      if (self._dragState) {
        self._handleSlotDragEnter(container, index);
      }
      var item = self._getSlotItem(container, index);
      if (item) self._showTooltip(item);
      else self._hideTooltip();
    });
    el.addEventListener('mouseleave', function () {
      if (self._hoveredSlot && self._hoveredSlot.container === container && self._hoveredSlot.index === index) {
        self._hoveredSlot = null;
      }
      self._hideTooltip();
    });
  };

  // ==================== EVENT BINDING ====================
  UI.prototype._bindEvents = function () {
    var self = this;

    // Title screen actions
    if (this.el.btnQuickPlay) {
      this.el.btnQuickPlay.addEventListener('click', function () {
        self._playClick();
        if (self.cb.onQuickPlay) self.cb.onQuickPlay('survival');
      });
    }
    if (this.el.btnQuickCreative) {
      this.el.btnQuickCreative.addEventListener('click', function () {
        self._playClick();
        if (self.cb.onQuickPlay) self.cb.onQuickPlay('creative');
      });
    }
    if (this.el.btnTitleOptions) {
      this.el.btnTitleOptions.addEventListener('click', function () {
        self._playClick();
        self._optionsReturnScreen = 'title';
        if (self.el.pauseScreen) self.el.pauseScreen.classList.remove('hidden');
        self.showPauseSubView('settings');
      });
    }
    if (this.el.btnTitleMultiplayer) {
      this.el.btnTitleMultiplayer.addEventListener('click', function () {
        self._playClick();
        self.openMultiplayer();
      });
    }

    if (this.el.modeSurvival) {
      this.el.modeSurvival.addEventListener('click', function () {
        self._playClick();
        self.createMode = 'survival';
        self.el.modeSurvival.classList.add('selected');
        if (self.el.modeCreative) self.el.modeCreative.classList.remove('selected');
      });
    }
    if (this.el.modeCreative) {
      this.el.modeCreative.addEventListener('click', function () {
        self._playClick();
        self.createMode = 'creative';
        self.el.modeCreative.classList.add('selected');
        if (self.el.modeSurvival) self.el.modeSurvival.classList.remove('selected');
      });
    }

    if (this.el.createForm) {
      this.el.createForm.addEventListener('submit', function (e) {
        e.preventDefault();
        self._playClick();
        var name = (self.el.newWorldName && self.el.newWorldName.value ? self.el.newWorldName.value.trim() : '') || 'New World';
        var seed = parseSeedValue(self.el.newWorldSeed ? self.el.newWorldSeed.value : '');
        if (self.cb.onCreateWorld) {
          self.cb.onCreateWorld({ name: name, seed: seed, mode: self.createMode, worldMode: self.worldMode || 'default' });
        }
      });
    }

    if (this.el.btnImportWorld && this.el.importFile) {
      this.el.btnImportWorld.addEventListener('click', function () {
        self._playClick();
        self.el.importFile.value = '';
        self.el.importFile.click();
      });
      this.el.importFile.addEventListener('change', function () {
        var file = self.el.importFile.files && self.el.importFile.files[0];
        if (!file) return;
        var reader = new FileReader();
        reader.onload = function () {
          if (self.cb.onImportWorld) self.cb.onImportWorld(String(reader.result || ''));
        };
        reader.readAsText(file);
      });
    }

    // Pause screen actions
    if (this.el.btnResume) {
      this.el.btnResume.addEventListener('click', function () {
        self._playClick();
        if (self.cb.onResume) self.cb.onResume();
      });
    }
    if (this.el.btnSaveWorld) {
      this.el.btnSaveWorld.addEventListener('click', function () {
        self._playClick();
        if (self.cb.onSaveWorld) self.cb.onSaveWorld();
      });
    }
    if (this.el.btnOpenSettings) {
      this.el.btnOpenSettings.addEventListener('click', function () {
        self._playClick();
        self._optionsReturnScreen = 'pause';
        self.showPauseSubView('settings');
      });
    }
    if (this.el.btnOpenControls) {
      this.el.btnOpenControls.addEventListener('click', function () {
        self._playClick();
        self.showPauseSubView('controls');
      });
    }
    if (this.el.btnPauseAdvancements) {
      this.el.btnPauseAdvancements.addEventListener('click', function () {
        self._playClick();
        self.openAdvancements();
      });
    }
    if (this.el.btnPauseMultiplayer) {
      this.el.btnPauseMultiplayer.addEventListener('click', function () {
        self._playClick();
        self.openMultiplayer();
      });
    }
    if (this.el.btnSettingsBack) {
      this.el.btnSettingsBack.addEventListener('click', function () {
        self._playClick();
        if (self._optionsReturnScreen === 'title' && self.screen === 'title') {
          if (self.el.pauseScreen) self.el.pauseScreen.classList.add('hidden');
        } else {
          self.showPauseSubView('main');
        }
        self._optionsReturnScreen = 'pause';
      });
    }
    if (this.el.btnControlsBack) {
      this.el.btnControlsBack.addEventListener('click', function () {
        self._playClick();
        self.showPauseSubView('settings');
      });
    }
    if (this.el.btnCycleFpsLimit) {
      this.el.btnCycleFpsLimit.addEventListener('click', function () {
        self._playClick();
        if (!MC.PerfHighFPS) return;
        var cur = MC.PerfHighFPS.getSettings().maxFps || 0;
        var opts = [0, 60, 120, 144, 240];
        var next = opts[(opts.indexOf(cur) + 1) % opts.length];
        MC.PerfHighFPS.updateSettings({ maxFps: next });
        self._syncSettingsUI();
      });
    }
    if (this.el.btnCycleRenderScale) {
      this.el.btnCycleRenderScale.addEventListener('click', function () {
        self._playClick();
        if (!MC.PerfHighFPS) return;
        var cur = MC.PerfHighFPS.getSettings().renderScale;
        var opts = ['auto', 1.0, 0.85, 0.75, 0.5];
        var idx = 0;
        for (var oi = 0; oi < opts.length; oi++) {
          if (opts[oi] === cur || (typeof cur === 'number' && typeof opts[oi] === 'number' && Math.abs(opts[oi] - cur) < 0.02)) {
            idx = oi;
            break;
          }
        }
        var next = opts[(idx + 1) % opts.length];
        MC.PerfHighFPS.updateSettings({ renderScale: next });
        self._syncSettingsUI();
      });
    }
    if (this.el.btnToggleFrustum) {
      this.el.btnToggleFrustum.addEventListener('click', function () {
        self._playClick();
        if (!MC.PerfHighFPS) return;
        var cur = MC.PerfHighFPS.getSettings().frustumCulling !== false;
        MC.PerfHighFPS.updateSettings({ frustumCulling: !cur });
        self._syncSettingsUI();
      });
    }
    if (this.el.btnToggleFpsCounter) {
      this.el.btnToggleFpsCounter.addEventListener('click', function () {
        self._playClick();
        if (!MC.PerfHighFPS) return;
        var cur = !!MC.PerfHighFPS.getSettings().showFpsCounter;
        MC.PerfHighFPS.updateSettings({ showFpsCounter: !cur });
        self._syncSettingsUI();
      });
    }
    if (this.el.btnQuitTitle) {
      this.el.btnQuitTitle.addEventListener('click', function () {
        self._playClick();
        if (self.cb.onQuitToTitle) self.cb.onQuitToTitle();
      });
    }

    // Settings controls (unified via MC.Storage)
    if (this.el.setRenderDist) {
      this.el.setRenderDist.addEventListener('input', function () {
        self.settings.renderDist = parseInt(self.el.setRenderDist.value, 10);
        self._syncSettingsUI();
        self._saveSettings();
      });
    }
    if (this.el.setFov) {
      this.el.setFov.addEventListener('input', function () {
        self.settings.fovDeg = parseInt(self.el.setFov.value, 10);
        self._syncSettingsUI();
        self._saveSettings();
      });
    }
    if (this.el.setSensitivity) {
      this.el.setSensitivity.addEventListener('input', function () {
        self.settings.sensitivity = parseFloat(self.el.setSensitivity.value) * 0.0022;
        self._syncSettingsUI();
        self._saveSettings();
      });
    }
    if (this.el.setVolume) {
      this.el.setVolume.addEventListener('input', function () {
        self.settings.masterVolume = parseInt(self.el.setVolume.value, 10) / 100;
        self._syncSettingsUI();
        self._saveSettings();
      });
    }
    if (this.el.setSfxVolume) {
      this.el.setSfxVolume.addEventListener('input', function () {
        self.settings.sfxVolume = parseInt(self.el.setSfxVolume.value, 10) / 100;
        self._syncSettingsUI();
        self._saveSettings();
      });
    }
    if (this.el.setMusicVolume) {
      this.el.setMusicVolume.addEventListener('input', function () {
        self.settings.musicVolume = parseInt(self.el.setMusicVolume.value, 10) / 100;
        self._syncSettingsUI();
        self._saveSettings();
      });
    }
    if (this.el.setMusic) {
      this.el.setMusic.addEventListener('click', function () {
        self._playClick();
        self.settings.musicEnabled = !self.settings.musicEnabled;
        self._syncSettingsUI();
        self._saveSettings();
      });
    }
    if (this.el.setSmoothLighting) {
      this.el.setSmoothLighting.addEventListener('click', function () {
        self._playClick();
        self.settings.smoothLighting = !self.settings.smoothLighting;
        self._syncSettingsUI();
        self._saveSettings();
      });
    }
    if (this.el.setViewBobbing) {
      this.el.setViewBobbing.addEventListener('click', function () {
        self._playClick();
        self.settings.viewBobbing = !self.settings.viewBobbing;
        self._syncSettingsUI();
        self._saveSettings();
      });
    }
    if (this.el.setClouds) {
      this.el.setClouds.addEventListener('click', function () {
        self._playClick();
        self.settings.clouds = !self.settings.clouds;
        self._syncSettingsUI();
        self._saveSettings();
      });
    }
    if (this.el.setParticles) {
      this.el.setParticles.addEventListener('click', function () {
        self._playClick();
        self.settings.particles = !self.settings.particles;
        self._syncSettingsUI();
        self._saveSettings();
      });
    }
    if (this.el.setSkinGroup) {
      var skinBtns = this.el.setSkinGroup.querySelectorAll('.js-skin-btn');
      for (var si = 0; si < skinBtns.length; si++) {
        (function (btn) {
          btn.addEventListener('click', function () {
            var skin = btn.dataset.skin;
            if (!PLAYER_SKIN_LABELS[skin]) return;
            self._playClick();
            self.settings.playerSkin = skin;
            self._syncSettingsUI();
            self._saveSettings();
            if (self.screen === 'modal' && self.activeModal === 'inventory') {
              self._renderPaperdoll();
            }
          });
        })(skinBtns[si]);
      }
    }

    // Modal controls (Wave 1 + Wave 2 standalone overlays)
    if (this.el.modalClose) {
      this.el.modalClose.addEventListener('click', function () {
        self._playClick();
        self.closeModal();
      });
    }
    if (this.el.modalBackdrop) {
      this.el.modalBackdrop.addEventListener('mousedown', function (e) {
        if (e.target === self.el.modalBackdrop) {
          self.closeModal();
        }
      });
    }
    var w2CloseBtns = [
      this.el.creativeCloseBtn,
      this.el.anvilCloseBtn,
      this.el.brewCloseBtn,
      this.el.advCloseBtn,
      this.el.mpCloseBtn
    ];
    for (var cbIdx = 0; cbIdx < w2CloseBtns.length; cbIdx++) {
      if (w2CloseBtns[cbIdx]) {
        w2CloseBtns[cbIdx].addEventListener('click', function () {
          self._playClick();
          self.closeModal();
        });
      }
    }
    var w2Overlays = [
      this.el.creativeModal,
      this.el.anvilModal,
      this.el.brewingModal,
      this.el.signModal,
      this.el.advancementsModal,
      this.el.multiplayerModal
    ];
    for (var ovIdx = 0; ovIdx < w2Overlays.length; ovIdx++) {
      (function (ov) {
        if (!ov) return;
        ov.addEventListener('mousedown', function (e) {
          if (e.target === ov) {
            self.closeModal();
          }
        });
      })(w2Overlays[ovIdx]);
    }
    if (this.el.tabInvSurvival) {
      this.el.tabInvSurvival.addEventListener('click', function () {
        self._playClick();
        self._switchInventoryTab('inventory');
      });
    }
    if (this.el.tabInvCreative) {
      this.el.tabInvCreative.addEventListener('click', function () {
        self._playClick();
        self._switchInventoryTab('creative');
      });
    }
    if (this.el.btnCreativeSurvival) {
      this.el.btnCreativeSurvival.addEventListener('click', function () {
        self._playClick();
        self._switchInventoryTab('inventory');
      });
    }

    // Creative picker controls
    if (this.el.creativeSearch) {
      this.el.creativeSearch.addEventListener('input', function () {
        self._renderCreativeGrid();
      });
      this.el.creativeSearch.addEventListener('keydown', function (e) {
        if (e.key === 'Escape') {
          e.preventDefault();
          self.closeModal();
        } else {
          e.stopPropagation();
        }
      });
    }
    if (this.el.btnCreativeClear) {
      this.el.btnCreativeClear.addEventListener('click', function () {
        self._playClick();
        var slots = self._getPlayerSlots();
        if (slots) {
          for (var i = 0; i < slots.length; i++) slots[i] = null;
        }
        self.cursorItem = null;
        self.markInventoryDirty();
        self._renderModalContents();
      });
    }
    if (this.el.creativeTrash) {
      this.el.creativeTrash.addEventListener('mousedown', function (e) {
        e.preventDefault();
        e.stopPropagation();
        self._playClick();
        if (e.shiftKey) {
          var slots = self._getPlayerSlots();
          if (slots) {
            for (var i = 0; i < slots.length; i++) slots[i] = null;
          }
          self.cursorItem = null;
          self.showToast('Inventory cleared');
        } else {
          self.cursorItem = null;
        }
        self._afterSlotMutation();
      });
    }

    // Anvil rename input
    if (this.el.anvilRename) {
      this.el.anvilRename.addEventListener('input', function () {
        self._recomputeAnvil();
        self._renderAnvilView();
      });
      this.el.anvilRename.addEventListener('keydown', function (e) {
        if (e.key === 'Escape') {
          e.preventDefault();
          self.closeModal();
        } else {
          e.stopPropagation();
        }
      });
    }

    // Sign editor inputs & buttons
    var signInputs = [this.el.signLine0, this.el.signLine1, this.el.signLine2, this.el.signLine3];
    for (var sl = 0; sl < signInputs.length; sl++) {
      (function (idx, inp) {
        if (!inp) return;
        inp.addEventListener('keydown', function (e) {
          if (e.key === 'Escape') {
            e.preventDefault();
            self.closeModal();
            return;
          }
          if (e.key === 'Enter') {
            e.preventDefault();
            e.stopPropagation();
            if (idx < 3 && signInputs[idx + 1]) {
              signInputs[idx + 1].focus();
            } else {
              self._saveSignEditor();
            }
            return;
          }
          e.stopPropagation();
        });
      })(sl, signInputs[sl]);
    }
    if (this.el.btnSignSave) {
      this.el.btnSignSave.addEventListener('click', function () {
        self._playClick();
        self._saveSignEditor();
      });
    }
    if (this.el.btnSignCancel) {
      this.el.btnSignCancel.addEventListener('click', function () {
        self._playClick();
        self.closeModal();
      });
    }

    // Multiplayer controls
    this._bindMultiplayerControls();

    // Recipe Book controls
    if (this.el.btnRecipeFilter) {
      this.el.btnRecipeFilter.addEventListener('click', function () {
        self._playClick();
        self.recipeCraftableOnly = !self.recipeCraftableOnly;
        self.el.btnRecipeFilter.textContent = self.recipeCraftableOnly ? 'Craftable: ON' : 'All Recipes';
        self._renderRecipeBook();
      });
    }
    if (this.el.recipeSearch) {
      this.el.recipeSearch.addEventListener('input', function () {
        self._renderRecipeBook();
      });
      this.el.recipeSearch.addEventListener('keydown', function (e) {
        if (e.key === 'Escape') {
          if (self.el.recipeSearch.value) {
            e.preventDefault();
            e.stopPropagation();
            self.el.recipeSearch.value = '';
            self._renderRecipeBook();
          } else {
            self.el.recipeSearch.blur();
          }
          return;
        }
        e.stopPropagation();
      });
    }

    // Death screen
    if (this.el.btnRespawn) {
      this.el.btnRespawn.addEventListener('click', function () {
        self._playClick();
        if (self.cb.onRespawn) self.cb.onRespawn();
      });
    }
    if (this.el.btnDeathTitle) {
      this.el.btnDeathTitle.addEventListener('click', function () {
        self._playClick();
        if (self.cb.onQuitToTitle) self.cb.onQuitToTitle();
      });
    }

    // Chat input keyboard handling
    if (this.el.chatInput) {
      this.el.chatInput.addEventListener('keydown', function (e) {
        e.stopPropagation();
        if (e.key === 'Escape') {
          e.preventDefault();
          self.closeChat();
        } else if (e.key === 'Enter') {
          e.preventDefault();
          var text = self.el.chatInput.value;
          if (text.trim()) {
            self._chatHistory.push(text);
            if (self._chatHistory.length > 40) self._chatHistory.shift();
            self._chatHistIdx = self._chatHistory.length;
          }
          self.el.chatInput.value = '';
          self.closeChat();
          if (text.trim() && self.cb.onChatSubmit) {
            self.cb.onChatSubmit(text);
          }
        } else if (e.key === 'ArrowUp') {
          if (self._chatHistory.length > 0) {
            e.preventDefault();
            self._chatHistIdx = Math.max(0, self._chatHistIdx - 1);
            self.el.chatInput.value = self._chatHistory[self._chatHistIdx] || '';
          }
        } else if (e.key === 'ArrowDown') {
          if (self._chatHistory.length > 0) {
            e.preventDefault();
            self._chatHistIdx = Math.min(self._chatHistory.length, self._chatHistIdx + 1);
            self.el.chatInput.value = self._chatHistory[self._chatHistIdx] || '';
          }
        }
      });
    }

    if (typeof window === 'undefined' || !window.addEventListener) return;

    // Floating cursor item, tooltip & live Paperdoll tracking
    window.addEventListener('mousemove', function (e) {
      self._mouseX = e.clientX;
      self._mouseY = e.clientY;
      if (self.cursorItem && self.el.cursorItem) {
        self.el.cursorItem.style.left = e.clientX + 'px';
        self.el.cursorItem.style.top = e.clientY + 'px';
      }
      if (self.el.tooltip && !self.el.tooltip.classList.contains('hidden')) {
        self._positionTooltip(e.clientX, e.clientY);
      }
      if (self.screen === 'modal' && self.activeModal === 'inventory') {
        self._renderPaperdoll();
      }
    });

    // Clear active inventory drag-distribute on mouseup / blur
    window.addEventListener('mouseup', function () {
      self._dragState = null;
    });
    window.addEventListener('blur', function () {
      self._dragState = null;
    });

    // Global UI keyboard shortcuts: Escape (title options / singleplayer / account / overlays), 1-9 Hotbar Hover Swap
    window.addEventListener('keydown', function (e) {
      if (e.key === 'Escape') {
        if (MC.Presence && typeof MC.Presence.isInviteModalOpen === 'function' && MC.Presence.isInviteModalOpen()) {
          e.preventDefault();
          MC.Presence.closeInviteModal();
          return;
        }
        if (MC.Snapshots && typeof MC.Snapshots.isOpen === 'function' && MC.Snapshots.isOpen()) {
          e.preventDefault();
          MC.Snapshots.closeModal();
          return;
        }
        if (MC.Replays && typeof MC.Replays.isBrowserOpen === 'function' && MC.Replays.isBrowserOpen()) {
          e.preventDefault();
          MC.Replays.closeBrowser();
          return;
        }
        var acctModal = document.getElementById('mc-account-modal');
        if (acctModal && !acctModal.classList.contains('hidden')) {
          self.closeAccountModal();
          return;
        }
        var spScreen = document.getElementById('singleplayer-screen');
        if (spScreen && !spScreen.classList.contains('hidden')) {
          self.closeSingleplayer();
          return;
        }
        if (self.screen === 'title' && self.el.pauseScreen && !self.el.pauseScreen.classList.contains('hidden')) {
          if (self.el.pauseControls && !self.el.pauseControls.classList.contains('hidden')) {
            self.showPauseSubView('settings');
            return;
          }
          self.el.pauseScreen.classList.add('hidden');
          self._optionsReturnScreen = 'pause';
          return;
        }
      }
      if (e.ctrlKey || e.altKey || e.metaKey) return;
      var activeEl = (typeof document !== 'undefined' && document.activeElement) ? document.activeElement : null;
      var activeTag = activeEl && activeEl.tagName ? String(activeEl.tagName).toUpperCase() : '';
      if (activeTag === 'INPUT' || activeTag === 'TEXTAREA' || activeTag === 'SELECT' || (activeEl && activeEl.isContentEditable)) return;

      if (self.screen !== 'modal' || !self._hoveredSlot) return;
      if (e.key >= '1' && e.key <= '9') {
        e.preventDefault();
        e.stopPropagation();
        self._swapHoveredWithHotbar(parseInt(e.key, 10) - 1);
      }
    });
  };

  UI.prototype._bindMultiplayerHooks = function () {
    if (!MC.Multiplayer) return;
    var self = this;
    if (typeof MC.Multiplayer.onPeerChange === 'function') {
      this._mpUnsubscribers.push(MC.Multiplayer.onPeerChange(function (evt) {
        if (self.screen === 'modal' && self.activeModal === 'multiplayer') {
          self._renderMultiplayerView();
        }
        if (evt && evt.peer && evt.peer.name) {
          if (evt.type === 'join') {
            self.addChatMessage(evt.peer.name + ' joined the game', 'sys');
          } else if (evt.type === 'leave') {
            self.addChatMessage(evt.peer.name + ' left the game', 'sys');
          }
        }
      }));
    }
    if (typeof MC.Multiplayer.onChat === 'function') {
      this._mpUnsubscribers.push(MC.Multiplayer.onChat(function (msg) {
        if (!msg) return;
        var sender = msg.name || msg.sender || 'Player';
        var txt = msg.text || msg.message || '';
        if (txt) self.addChatMessage('<' + sender + '> ' + txt, 'normal');
      }));
    }
  };

  UI.prototype._getMultiplayerWorldProvider = function () {
    var self = this;
    return function () {
      var ctx = self._getGameCtx();
      var world = ctx.world || (ctx.game && ctx.game.world) || null;
      var game = ctx.game || null;
      return {
        seed: world ? world.seed : 1337,
        dimension: (world && world.dimension) || 'overworld',
        worldMods: (world && typeof world.exportModifications === 'function') ? world.exportModifications() : null,
        dayTime: (game && typeof game.dayTime === 'number') ? game.dayTime : 0.14,
        dayCount: (game && typeof game.dayCount === 'number') ? game.dayCount : 1,
        weather: (game && game.weather) || 'clear'
      };
    };
  };

  UI.prototype._bindMultiplayerControls = function () {
    var self = this;

    function getMpName() {
      var v = self.el.mpPlayerName ? self.el.mpPlayerName.value.trim() : '';
      return v || 'Player';
    }
    function getMpRoom() {
      var v = self.el.mpRoomName ? self.el.mpRoomName.value.trim() : '';
      return v || 'openvoxel-room';
    }
    function copyTextSilent(text, label) {
      if (!text) return;
      if (typeof navigator !== 'undefined' && navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
        navigator.clipboard.writeText(text).then(function () {
          self.showToast(label + ' copied to clipboard!');
        }).catch(function () {});
      }
    }

    if (this.el.mpHostLocalBtn) {
      this.el.mpHostLocalBtn.addEventListener('click', function () {
        self._playClick();
        if (!MC.Multiplayer || typeof MC.Multiplayer.hostLocal !== 'function') {
          self.showToast('Multiplayer module unavailable');
          return;
        }
        var roomName = getMpRoom();
        var playerName = getMpName();
        var ctx = self._getGameCtx();
        var g = ctx && ctx.game;
        var needWorld = Boolean(g && (g.isPreview || !g.world || !g.player) && typeof g.startQuickWorld === 'function');
        var ensureWorld = needWorld ? Promise.resolve(g.startQuickWorld('survival', undefined, undefined, roomName)) : Promise.resolve();
        ensureWorld.then(function () {
          var res = MC.Multiplayer.hostLocal(roomName, playerName, self._getMultiplayerWorldProvider());
          if (res && res.ok === false) {
            self.showToast(res.error || 'Failed to host local room');
          } else {
            self.showToast('Hosting local room: ' + roomName);
            if (typeof self.updateRoomHud === 'function' && typeof MC.Multiplayer.getStatus === 'function') {
              self.updateRoomHud(MC.Multiplayer.getStatus());
            }
            if (needWorld) {
              self.activeModal = null;
              self.activeBlockPos = null;
              self.setScreen('playing');
            }
          }
          self._renderMultiplayerView();
        });
      });
    }

    if (this.el.mpJoinLocalBtn) {
      this.el.mpJoinLocalBtn.addEventListener('click', function () {
        self._playClick();
        if (!MC.Multiplayer || typeof MC.Multiplayer.joinLocal !== 'function') {
          self.showToast('Multiplayer module unavailable');
          return;
        }
        var res = MC.Multiplayer.joinLocal(getMpRoom(), getMpName());
        if (res && res.ok === false) {
          self.showToast(res.error || 'Failed to join local room');
        } else {
          self.showToast('Joined local room: ' + getMpRoom());
        }
        self._renderMultiplayerView();
      });
    }

    if (this.el.mpWebrtcOfferBtn) {
      this.el.mpWebrtcOfferBtn.addEventListener('click', function () {
        self._playClick();
        if (!MC.Multiplayer || typeof MC.Multiplayer.createWebRTCOffer !== 'function') {
          self.showToast('WebRTC unavailable');
          return;
        }
        self.showToast('Generating WebRTC Offer...');
        MC.Multiplayer.createWebRTCOffer(getMpName(), self._getMultiplayerWorldProvider())
          .then(function (offerCode) {
            if (self.el.mpWebrtcOutput) self.el.mpWebrtcOutput.value = offerCode || '';
            copyTextSilent(offerCode, 'Offer code');
            self._renderMultiplayerView();
          })
          .catch(function (err) {
            self.showToast('Offer failed: ' + (err && err.message ? err.message : 'error'));
            self._renderMultiplayerView();
          });
      });
    }

    if (this.el.mpWebrtcAcceptBtn) {
      this.el.mpWebrtcAcceptBtn.addEventListener('click', function () {
        self._playClick();
        if (!MC.Multiplayer || typeof MC.Multiplayer.acceptWebRTCOffer !== 'function') return;
        var offer = self.el.mpWebrtcInput ? self.el.mpWebrtcInput.value.trim() : '';
        if (!offer) {
          self.showToast('Paste Host Offer code first');
          return;
        }
        self.showToast('Generating Answer code...');
        MC.Multiplayer.acceptWebRTCOffer(offer, getMpName())
          .then(function (answerCode) {
            if (self.el.mpWebrtcOutput) self.el.mpWebrtcOutput.value = answerCode || '';
            copyTextSilent(answerCode, 'Answer code');
            self._renderMultiplayerView();
          })
          .catch(function (err) {
            self.showToast('Invalid Offer: ' + (err && err.message ? err.message : 'error'));
            self._renderMultiplayerView();
          });
      });
    }

    if (this.el.mpWebrtcCompleteBtn) {
      this.el.mpWebrtcCompleteBtn.addEventListener('click', function () {
        self._playClick();
        if (!MC.Multiplayer || typeof MC.Multiplayer.completeWebRTCAnswer !== 'function') return;
        var code = self.el.mpWebrtcInput ? self.el.mpWebrtcInput.value.trim() : '';
        if (!code) {
          self.showToast('Paste Guest Answer code first');
          return;
        }
        MC.Multiplayer.completeWebRTCAnswer(code)
          .then(function () {
            self.showToast('WebRTC Answer applied! Connecting...');
            self._renderMultiplayerView();
          })
          .catch(function (err) {
            self.showToast('Invalid Answer: ' + (err && err.message ? err.message : 'error'));
          });
      });
    }

    if (this.el.mpWebrtcOutput) {
      this.el.mpWebrtcOutput.addEventListener('click', function () {
        if (!self.el.mpWebrtcOutput.value) return;
        try { self.el.mpWebrtcOutput.select(); } catch (_) {}
        copyTextSilent(self.el.mpWebrtcOutput.value, 'WebRTC code');
      });
    }

    if (this.el.mpDisconnectBtn) {
      this.el.mpDisconnectBtn.addEventListener('click', function () {
        self._playClick();
        if (MC.Multiplayer && typeof MC.Multiplayer.disconnect === 'function') {
          MC.Multiplayer.disconnect();
        }
        if (self.el.mpWebrtcOutput) self.el.mpWebrtcOutput.value = '';
        self.showToast('Disconnected from multiplayer');
        self._renderMultiplayerView();
      });
    }
  };

  UI.prototype._getStandaloneModalEl = function (type) {
    if (type === 'creative') return this.el.creativeModal || null;
    if (type === 'anvil') return this.el.anvilModal || null;
    if (type === 'brewing') return this.el.brewingModal || null;
    if (type === 'sign') return this.el.signModal || null;
    if (type === 'advancements') return this.el.advancementsModal || null;
    if (type === 'multiplayer') return this.el.multiplayerModal || null;
    return null;
  };

  UI.prototype._hideAllStandaloneModals = function () {
    var list = [
      this.el.creativeModal,
      this.el.anvilModal,
      this.el.brewingModal,
      this.el.signModal,
      this.el.advancementsModal,
      this.el.multiplayerModal
    ];
    for (var i = 0; i < list.length; i++) {
      if (list[i]) list[i].classList.add('hidden');
    }
  };

  // ==================== SCREEN MANAGEMENT ====================
  UI.prototype.setScreen = function (screen) {
    this.screen = screen;
    var isTitle = screen === 'title';
    var isPlaying = screen === 'playing';
    var isPause = screen === 'pause';
    var isModal = screen === 'modal';
    var isChat = screen === 'chat';
    var isDeath = screen === 'death';
    var modalOverTitle = isModal && this._modalReturnScreen === 'title';
    var standaloneEl = isModal ? this._getStandaloneModalEl(this.activeModal) : null;

    if (this.el.titleScreen) this.el.titleScreen.classList.toggle('hidden', !(isTitle || modalOverTitle));
    var spEl = document.getElementById('singleplayer-screen');
    if (spEl && !isTitle) spEl.classList.add('hidden');
    var acctEl = document.getElementById('mc-account-modal');
    if (acctEl && !isTitle && !isPause) acctEl.classList.add('hidden');
    if (this.el.pauseScreen) this.el.pauseScreen.classList.toggle('hidden', !isPause);
    if (this.el.modalBackdrop) this.el.modalBackdrop.classList.toggle('hidden', !(isModal && !standaloneEl));
    this._hideAllStandaloneModals();
    if (isModal && standaloneEl) standaloneEl.classList.remove('hidden');

    var replayPlaying = Boolean(MC.Replays && typeof MC.Replays.isPlaying === 'function' && MC.Replays.isPlaying());
    if (this.el.deathScreen) this.el.deathScreen.classList.toggle('hidden', !isDeath || replayPlaying);
    if (this.el.hud) this.el.hud.classList.toggle('hidden', isTitle || modalOverTitle || replayPlaying);
    if (this.el.chatWrap) this.el.chatWrap.classList.toggle('hidden', isTitle || modalOverTitle || replayPlaying);
    if (this.el.crosshair) this.el.crosshair.classList.toggle('visible', isPlaying && !replayPlaying);

    if (!isModal) {
      this._hideTooltip();
      if (this.el.cursorItem) this.el.cursorItem.classList.add('hidden');
    }
    if (!isChat) {
      if (this.el.chatWrap) this.el.chatWrap.classList.remove('chat-open');
      if (this.el.chatInputWrap) this.el.chatInputWrap.classList.add('hidden');
    }
    if (isPause) {
      this.showPauseSubView('main');
      var mpNow = (MC.Multiplayer && typeof MC.Multiplayer.getStatus === 'function') ? MC.Multiplayer.getStatus() : null;
      if (typeof this.updatePauseMultiplayerStrip === 'function') {
        this.updatePauseMultiplayerStrip(mpNow);
      }
    }
    if (isTitle) {
      this.refreshAccountBadge();
    }
  };

  UI.prototype.showPauseSubView = function (sub) {
    if (this.el.pauseMain) this.el.pauseMain.classList.toggle('hidden', sub !== 'main');
    if (this.el.pauseSettings) this.el.pauseSettings.classList.toggle('hidden', sub !== 'settings');
    if (this.el.pauseControls) this.el.pauseControls.classList.toggle('hidden', sub !== 'controls');
  };

  UI.prototype.openSingleplayer = function () {
    var sp = document.getElementById('singleplayer-screen');
    if (sp) sp.classList.remove('hidden');
    this.refreshWorldList();
  };

  UI.prototype.closeSingleplayer = function () {
    var sp = document.getElementById('singleplayer-screen');
    if (sp) sp.classList.add('hidden');
  };

  UI.prototype.refreshWorldList = function () {
    var self = this;
    if (this.cb && typeof this.cb.onRequestWorldList === 'function') {
      var res = this.cb.onRequestWorldList();
      if (res && typeof res.then === 'function') {
        res.then(function (list) { if (Array.isArray(list)) self.renderWorldList(list); }).catch(function () {});
        return;
      }
      if (Array.isArray(res)) {
        this.renderWorldList(res);
        return;
      }
    }
    if (MC.CloudWorlds && typeof MC.CloudWorlds.listWorlds === 'function') {
      try {
        var cw = MC.CloudWorlds.listWorlds();
        if (cw && typeof cw.then === 'function') {
          cw.then(function (list) { if (Array.isArray(list)) self.renderWorldList(list); }).catch(function () {});
          return;
        }
        if (Array.isArray(cw)) {
          this.renderWorldList(cw);
          return;
        }
      } catch (_) {}
    }
    if (MC.Storage && typeof MC.Storage.listWorlds === 'function') {
      try {
        var st = MC.Storage.listWorlds();
        if (st && typeof st.then === 'function') {
          st.then(function (list) { if (Array.isArray(list)) self.renderWorldList(list); }).catch(function () {});
          return;
        }
        if (Array.isArray(st)) {
          this.renderWorldList(st);
          return;
        }
      } catch (_) {}
    }
    this.renderWorldList(this._worlds || []);
  };

  UI.prototype.renderWorldList = function (worlds) {
    var list = this.el.worldList;
    this._worlds = Array.isArray(worlds) ? worlds.slice() : [];
    if (!list || typeof document === 'undefined') return;
    list.innerHTML = '';
    if (this._worlds.length === 0) {
      this._selectedWorldId = null;
      list.innerHTML = '<div class="world-empty">No saved worlds yet. Create one below or click Quick Survival!</div>';
      return;
    }
    var hasSelected = false;
    for (var sIdx = 0; sIdx < this._worlds.length; sIdx++) {
      if (this._worlds[sIdx].id === this._selectedWorldId) { hasSelected = true; break; }
    }
    if (!hasSelected) this._selectedWorldId = this._worlds[0].id;

    var self = this;
    for (var i = 0; i < this._worlds.length; i++) {
      (function (w) {
        var row = document.createElement('div');
        row.className = 'world-row' + (w.id === self._selectedWorldId ? ' selected' : '');
        row.dataset.worldId = String(w.id || '');
        var mode = (w.gameMode || w.mode) === 'creative' ? 'Creative' : 'Survival';
        var wType = String(w.worldMode || w.worldType || 'default');
        var wTypeLabel = wType.charAt(0).toUpperCase() + wType.slice(1);
        var dateStr = w.updatedAt ? new Date(w.updatedAt).toLocaleDateString() : 'Today';
        var syncState = w.syncState || w.syncStatus || (w.cloudSynced || w.isCloud || w.source === 'cloud' ? 'synced' : 'local-only');
        var syncTagHtml;
        if (syncState === 'synced' || syncState === 'cloud' || syncState === 'cloud-only') {
          syncTagHtml = '<span class="mc-world-tag cloud">[CLOUD]</span>';
        } else if (syncState === 'cloud-newer') {
          syncTagHtml = '<span class="mc-world-tag cloud">[CLOUD NEWER]</span>';
        } else if (syncState === 'local-newer') {
          syncTagHtml = '<span class="mc-world-tag local">[SYNC PENDING]</span>';
        } else {
          syncTagHtml = '<span class="mc-world-tag local">[LOCAL]</span>';
        }
        var initials = String(w.name || 'W').trim().slice(0, 2).toUpperCase();
        var hasThumb = typeof w.thumbnail === 'string' &&
          w.thumbnail.length <= 262144 &&
          /^data:image\/(?:png|jpeg|jpg|webp);base64,[A-Za-z0-9+/=]+$/i.test(w.thumbnail);
        var thumbHtml = hasThumb
          ? '<img src="' + escapeHtml(w.thumbnail) + '" alt="" style="width:100%;height:100%;object-fit:cover;image-rendering:pixelated;display:block;">'
          : escapeHtml(initials);
        var subParts = [mode + ' Mode', wTypeLabel, 'Seed: ' + (w.seed != null ? w.seed : '?')];
        if (w.dayCount && w.dayCount > 1) subParts.push('Day ' + w.dayCount);
        if (w.playTimeSec && w.playTimeSec >= 60) {
          var mins = Math.floor(w.playTimeSec / 60);
          subParts.push(mins >= 60 ? (Math.floor(mins / 60) + 'h ' + (mins % 60) + 'm') : (mins + 'm'));
        }
        subParts.push(dateStr);

        row.innerHTML =
          '<div class="world-thumb">' + thumbHtml + '</div>' +
          '<div class="world-meta">' +
            '<div class="world-name">' + escapeHtml(w.name || 'Unnamed World') + syncTagHtml + '</div>' +
            '<div class="world-sub">' + escapeHtml(subParts.join(' \u00B7 ')) + '</div>' +
          '</div>' +
          '<div class="world-actions">' +
            '<button type="button" class="mc-btn mc-btn-sm js-play">Play</button>' +
            '<button type="button" class="mc-btn mc-btn-sm js-export">Export</button>' +
          '</div>';

        row.addEventListener('click', function (e) {
          if (e.target && e.target.closest && e.target.closest('button')) return;
          self._playClick();
          self._selectedWorldId = w.id;
          var rows = list.querySelectorAll('.world-row');
          for (var r = 0; r < rows.length; r++) {
            rows[r].classList.toggle('selected', rows[r].dataset.worldId === String(w.id));
          }
        });
        row.addEventListener('dblclick', function () {
          self._playClick();
          self.closeSingleplayer();
          if (self.cb.onLoadWorld) self.cb.onLoadWorld(w.id);
        });
        row.querySelector('.js-play').addEventListener('click', function () {
          self._playClick();
          self.closeSingleplayer();
          if (self.cb.onLoadWorld) self.cb.onLoadWorld(w.id);
        });
        row.querySelector('.js-export').addEventListener('click', function () {
          self._playClick();
          if (self.cb.onExportWorld) self.cb.onExportWorld(w.id);
        });
        list.appendChild(row);
      })(this._worlds[i]);
    }
  };

  UI.prototype.showDeathScreen = function (cause, pos, score) {
    if (this.el.deathCause) this.el.deathCause.textContent = cause || 'You perished in the wilderness.';
    if (this.el.deathScore) {
      var ctx = this._getGameCtx();
      var sc = (typeof score === 'number' && isFinite(score))
        ? Math.max(0, Math.floor(score))
        : (ctx.player ? Math.max(0, Math.floor(ctx.player.xpTotal || (ctx.player.xpLevel || 0) * 100)) : 0);
      this.el.deathScore.innerHTML = 'Score: <span>' + sc + '</span>';
    }
    if (pos && this.el.deathCoords) {
      this.el.deathCoords.textContent =
        'Death Location: ' + Math.floor(pos[0]) + ', ' + Math.floor(pos[1]) + ', ' + Math.floor(pos[2]);
    }
    this.activeModal = null;
    this.setScreen('death');
  };

  UI.prototype.toggleF3 = function () {
    this.f3Visible = !this.f3Visible;
    if (this.el.f3Overlay) this.el.f3Overlay.classList.toggle('hidden', !this.f3Visible);
    if (this.el.miniHud) this.el.miniHud.classList.toggle('hidden', this.f3Visible);
    if (this.el.fpsCounterHud && MC.PerfHighFPS && typeof MC.PerfHighFPS.getSettings === 'function') {
      this.el.fpsCounterHud.classList.toggle('hidden', this.f3Visible || !MC.PerfHighFPS.getSettings().showFpsCounter);
    }
    return this.f3Visible;
  };

  // ==================== CHAT ====================
  UI.prototype.openChat = function (prefill) {
    this.setScreen('chat');
    if (this.el.chatWrap) this.el.chatWrap.classList.add('chat-open');
    if (this.el.chatInputWrap) this.el.chatInputWrap.classList.remove('hidden');
    if (this.el.chatInput) {
      this.el.chatInput.value = prefill || '';
      var el = this.el.chatInput;
      setTimeout(function () {
        el.focus();
        el.setSelectionRange(el.value.length, el.value.length);
      }, 0);
    }
  };

  UI.prototype.closeChat = function () {
    if (this.el.chatInput) this.el.chatInput.blur();
    if (this.el.chatWrap) this.el.chatWrap.classList.remove('chat-open');
    if (this.el.chatInputWrap) this.el.chatInputWrap.classList.add('hidden');
    if (this.screen === 'chat') {
      this.setScreen('playing');
      if (this.cb.onCloseOverlay) this.cb.onCloseOverlay();
    }
  };

  UI.prototype.addChatMessage = function (text, kind) {
    if (!this.el.chatLog || typeof document === 'undefined') return;
    var msg = document.createElement('div');
    msg.className = 'chat-msg' + (kind && kind !== 'normal' ? ' ' + kind : '');
    msg.textContent = text;
    this.el.chatLog.appendChild(msg);
    while (this.el.chatLog.children.length > 30) {
      this.el.chatLog.removeChild(this.el.chatLog.firstChild);
    }
    this.el.chatLog.scrollTop = this.el.chatLog.scrollHeight;
    setTimeout(function () {
      msg.classList.add('faded');
    }, 8500);
  };

  // ==================== MODAL SYSTEM (INVENTORY / CRAFTING / FURNACE / CHEST / CREATIVE) ====================
  UI.prototype._getGameCtx = function () {
    return this.cb.getContext ? this.cb.getContext() : {};
  };

  UI.prototype._getPlayerSlots = function () {
    var ctx = this._getGameCtx();
    return getInventorySlots(ctx.player);
  };

  UI.prototype._getPlayerArmor = function () {
    var ctx = this._getGameCtx();
    return getPlayerArmorSlots(ctx.player);
  };

  UI.prototype._getBlockEntity = function () {
    var ctx = this._getGameCtx();
    if (this.activeModal === 'ender_chest') {
      if (!ctx.world) {
        if (!this._fallbackEnderChest) this._fallbackEnderChest = new Array(27).fill(null);
        return { type: 'ender_chest', slots: this._fallbackEnderChest };
      }
      if (!Array.isArray(ctx.world.enderChest)) {
        ctx.world.enderChest = new Array(27).fill(null);
      }
      while (ctx.world.enderChest.length < 27) ctx.world.enderChest.push(null);
      return { type: 'ender_chest', slots: ctx.world.enderChest };
    }
    if (!this.activeBlockPos) return null;
    if (!ctx.world) return null;
    var bx = this.activeBlockPos[0], by = this.activeBlockPos[1], bz = this.activeBlockPos[2];
    var be = (typeof ctx.world.getBlockEntity === 'function') ? ctx.world.getBlockEntity(bx, by, bz) : null;
    if (!be && this.activeModal === 'chest' && typeof ctx.world.getContainer === 'function') {
      be = ctx.world.getContainer(bx, by, bz);
    }
    if (!be && this.activeModal === 'chest') {
      var bidAt = typeof ctx.world.getBlock === 'function' ? ctx.world.getBlock(bx, by, bz) : 0;
      var B = MC.BLOCKS || {};
      var cType = (bidAt && bidAt === B.HOPPER) ? 'hopper'
        : ((bidAt && bidAt === B.DISPENSER) ? 'dispenser'
          : ((bidAt && bidAt === B.DROPPER) ? 'dropper' : 'chest'));
      if (cType !== 'chest' && typeof ctx.world.ensureContainer === 'function') {
        be = ctx.world.ensureContainer(bx, by, bz, cType);
      } else {
        be = (MC.Chest && typeof MC.Chest.create === 'function') ? MC.Chest.create() : { type: cType, slots: new Array(cType === 'hopper' ? 5 : (cType === 'dispenser' || cType === 'dropper' ? 9 : 27)).fill(null) };
        if (typeof ctx.world.setBlockEntity === 'function') {
          ctx.world.setBlockEntity(bx, by, bz, be);
        }
      }
    } else if (!be && this.activeModal === 'furnace') {
      be = (MC.Furnace && typeof MC.Furnace.create === 'function') ? MC.Furnace.create() : { type: 'furnace', input: null, fuel: null, output: null, burnTime: 0, burnMax: 0, cookTime: 0, cookMax: 8 };
      if (typeof ctx.world.setBlockEntity === 'function') {
        ctx.world.setBlockEntity(this.activeBlockPos[0], this.activeBlockPos[1], this.activeBlockPos[2], be);
      }
    } else if (!be && this.activeModal === 'brewing') {
      be = (MC.Brewing && typeof MC.Brewing.create === 'function')
        ? MC.Brewing.create()
        : { type: 'brewing', ingredient: null, bottles: [null, null, null], fuel: null, fuelCharges: 0, progress: 0 };
      if (typeof ctx.world.setBlockEntity === 'function') {
        ctx.world.setBlockEntity(this.activeBlockPos[0], this.activeBlockPos[1], this.activeBlockPos[2], be);
      }
    }
    if (be && this.activeModal === 'chest' && !Array.isArray(be.slots)) {
      be.slots = new Array(27).fill(null);
    }
    if (be && this.activeModal === 'brewing' && !Array.isArray(be.bottles)) {
      be.bottles = [null, null, null];
    }
    return be;
  };

  UI.prototype.openModal = function (type, blockPos) {
    if (type === 'enderchest') type = 'ender_chest';
    if (type === 'brewing_stand') type = 'brewing';
    if (type === 'sign_editor') type = 'sign';

    var prevScreen = this.screen;
    this._returnTempItemsToPlayer();
    var ctx = this._getGameCtx();
    var pMode = ctx.player ? (ctx.player.gameMode || ctx.player.mode) : 'survival';
    var isCreative = pMode === 'creative';

    if (prevScreen !== 'modal') {
      this._modalReturnScreen = (prevScreen === 'title') ? 'title' : 'playing';
    }

    if (Array.isArray(blockPos)) {
      this.activeBlockPos = [blockPos[0] | 0, blockPos[1] | 0, blockPos[2] | 0];
    } else if (blockPos && typeof blockPos === 'object' && typeof blockPos.x === 'number') {
      this.activeBlockPos = [blockPos.x | 0, blockPos.y | 0, blockPos.z | 0];
    } else {
      this.activeBlockPos = null;
    }

    this.activeModal = type;
    this.craftGrid = new Array(9).fill(null);
    this.craftSize = (type === 'crafting') ? 3 : 2;
    this.craftOutput = null;

    if (type === 'anvil') {
      this._anvilLastLeftSig = '';
      if (this.el.anvilRename) this.el.anvilRename.value = '';
      this._recomputeAnvil();
    }

    var showTabs = (type === 'inventory' || type === 'creative') && isCreative;
    if (this.el.modalTabs) this.el.modalTabs.classList.toggle('hidden', !showTabs);
    if (this.el.tabInvSurvival) this.el.tabInvSurvival.classList.toggle('active', type === 'inventory');
    if (this.el.tabInvCreative) this.el.tabInvCreative.classList.toggle('active', type === 'creative');

    var isChestLike = (type === 'chest' || type === 'ender_chest');
    if (this.el.viewInventory) this.el.viewInventory.classList.toggle('hidden', type !== 'inventory');
    if (this.el.viewCreative) this.el.viewCreative.classList.toggle('hidden', type !== 'creative');
    if (this.el.viewCrafting) this.el.viewCrafting.classList.toggle('hidden', type !== 'crafting');
    if (this.el.viewFurnace) this.el.viewFurnace.classList.toggle('hidden', type !== 'furnace');
    if (this.el.viewChest) this.el.viewChest.classList.toggle('hidden', !isChestLike);
    if (this.el.viewEnchanting) this.el.viewEnchanting.classList.toggle('hidden', type !== 'enchanting');
    if (this.el.viewTrading) this.el.viewTrading.classList.toggle('hidden', type !== 'trading');

    var hidePlayerInv = (type === 'sign' || type === 'advancements' || type === 'multiplayer');
    if (this.el.playerInvSection) this.el.playerInvSection.classList.toggle('hidden', hidePlayerInv);

    var containerLabel = (type === 'ender_chest') ? 'Ender Chest' : 'Chest';
    if (type === 'chest' && this.activeBlockPos && ctx.world && typeof ctx.world.getBlock === 'function') {
      var cBid = ctx.world.getBlock(this.activeBlockPos[0], this.activeBlockPos[1], this.activeBlockPos[2]);
      var CB = MC.BLOCKS || {};
      if (cBid && cBid === CB.HOPPER) containerLabel = 'Hopper';
      else if (cBid && cBid === CB.DISPENSER) containerLabel = 'Dispenser';
      else if (cBid && cBid === CB.DROPPER) containerLabel = 'Dropper';
    }
    if (this.el.chestLabel) {
      this.el.chestLabel.textContent = containerLabel;
    }

    var showRecipes = (type === 'inventory' || type === 'crafting');
    var hasRichRb = !!(showRecipes && MC.RecipeBook && typeof MC.RecipeBook.mount === 'function' && this.el.mcRbHost);
    if (this.el.recipePanel) this.el.recipePanel.classList.toggle('hidden', !showRecipes || hasRichRb);
    if (this.el.mcRbHost) this.el.mcRbHost.classList.toggle('hidden', !hasRichRb);
    if (hasRichRb) {
      this._setupRichRecipeBook();
    } else if (MC.RecipeBook && typeof MC.RecipeBook.close === 'function') {
      try { MC.RecipeBook.close(); } catch (_) {}
    }

    var titles = {
      inventory: 'Inventory & Crafting',
      creative: 'Creative Inventory',
      crafting: 'Crafting Table (3x3)',
      furnace: 'Furnace',
      chest: containerLabel,
      ender_chest: 'Ender Chest',
      enchanting: 'Enchanting Table',
      trading: 'Villager Trading',
      anvil: 'Repair & Name',
      brewing: 'Brewing Stand',
      sign: 'Edit Sign Message',
      advancements: 'Advancements',
      multiplayer: 'Multiplayer'
    };
    if (this.el.modalTitle) this.el.modalTitle.textContent = titles[type] || 'Inventory';

    if ((type === 'inventory' || type === 'creative') && MC.Advancements && typeof MC.Advancements.emit === 'function') {
      try { MC.Advancements.emit('open_inventory'); } catch (_) {}
    }

    this.setScreen('modal');
    this._renderModalContents();
    if (type === 'creative') {
      this._renderCreativeTabs();
      this._renderCreativeGrid();
    }
    if (type === 'advancements') this._renderAdvancementsView();
    if (type === 'multiplayer') this._renderMultiplayerView();
    if (showRecipes) this._renderRecipeBook();
  };

  UI.prototype.openAnvil = function (wx, wy, wz) {
    var pos = (typeof wx === 'number' && typeof wy === 'number' && typeof wz === 'number')
      ? [wx | 0, wy | 0, wz | 0]
      : null;
    this.openModal('anvil', pos);
  };

  UI.prototype.openBrewingStand = function (wx, wy, wz) {
    this.openModal('brewing', [wx | 0, wy | 0, wz | 0]);
  };

  UI.prototype.openEnderChest = function () {
    var ctx = this._getGameCtx();
    var audio = ctx.audio || (ctx.game && ctx.game.audio) || MC.Audio;
    if (audio && typeof audio.playEnderChestOpen === 'function') {
      try { audio.playEnderChestOpen(true); } catch (_) {}
    }
    this.openModal('ender_chest', null);
  };

  UI.prototype.openSignEditor = function (wx, wy, wz) {
    var bx = wx | 0, by = wy | 0, bz = wz | 0;
    this.openModal('sign', [bx, by, bz]);
    var ctx = this._getGameCtx();
    var be = (ctx.world && typeof ctx.world.getBlockEntity === 'function')
      ? ctx.world.getBlockEntity(bx, by, bz)
      : null;
    var lines = (be && Array.isArray(be.lines)) ? be.lines : ['', '', '', ''];
    var inputs = [this.el.signLine0, this.el.signLine1, this.el.signLine2, this.el.signLine3];
    for (var i = 0; i < 4; i++) {
      if (inputs[i]) inputs[i].value = typeof lines[i] === 'string' ? lines[i].slice(0, 20) : '';
    }
    if (inputs[0] && typeof inputs[0].focus === 'function') {
      setTimeout(function () { inputs[0].focus(); }, 0);
    }
  };

  UI.prototype._buildRecipeBookContext = function () {
    var self = this;
    return {
      containerEl: this.el.mcRbHost || null,
      get gridSize() {
        return self.craftSize === 3 ? 3 : 2;
      },
      getGridSize: function () {
        return self.craftSize === 3 ? 3 : 2;
      },
      getInventory: function () {
        var ctx = self._getGameCtx();
        return ctx && ctx.player ? ctx.player.inventory : null;
      },
      getCraftGrid: function () {
        return self.craftGrid;
      },
      onGridChanged: function () {
        self._recomputeCraftOutput();
        self._afterSlotMutation();
      }
    };
  };

  UI.prototype._setupRichRecipeBook = function () {
    if (!MC.RecipeBook || !this.el.mcRbHost) return;
    var rbCtx = this._buildRecipeBookContext();
    if (this.el.craft2RbSlot && !this._rbBtn2 && typeof MC.RecipeBook.createToggleButton === 'function') {
      this._rbBtn2 = MC.RecipeBook.createToggleButton(rbCtx);
      if (this._rbBtn2) {
        this.el.craft2RbSlot.innerHTML = '';
        this.el.craft2RbSlot.appendChild(this._rbBtn2);
      }
    }
    if (this.el.craft3RbSlot && !this._rbBtn3 && typeof MC.RecipeBook.createToggleButton === 'function') {
      this._rbBtn3 = MC.RecipeBook.createToggleButton(rbCtx);
      if (this._rbBtn3) {
        this.el.craft3RbSlot.innerHTML = '';
        this.el.craft3RbSlot.appendChild(this._rbBtn3);
      }
    }
    if (typeof this._recipeBookPrefOpen !== 'boolean') {
      this._recipeBookPrefOpen = true;
    }
    MC.RecipeBook.mount(this.el.mcRbHost, rbCtx);
    if (this._recipeBookPrefOpen && typeof MC.RecipeBook.open === 'function') {
      MC.RecipeBook.open(rbCtx);
    } else if (typeof MC.RecipeBook.refresh === 'function') {
      MC.RecipeBook.refresh(rbCtx);
    }
  };

  UI.prototype.openAdvancements = function (tabId) {
    if (tabId && typeof tabId === 'string') {
      this.advancementsTab = tabId;
    }
    if (MC.Advancements && typeof MC.Advancements.open === 'function') {
      this._releasePointerLockIfActive();
      if (this.screen === 'modal') {
        this.closeModal({ suppressResume: true });
      }
      MC.Advancements.open(tabId || this.advancementsTab || 'story');
      return;
    }
    this.openModal('advancements', null);
  };

  UI.prototype.openMultiplayer = function () {
    this.openModal('multiplayer', null);
  };

  UI.prototype.openEnchanting = function (wx, wy, wz, bookshelfPower) {
    var ctx = this._getGameCtx();
    var wSeed = (ctx.world && ctx.world.seed != null) ? (ctx.world.seed | 0) : 1337;
    this.enchantBookshelfPower = Math.max(0, Math.min(15, Math.floor(Number(bookshelfPower) || 0)));
    this.enchantSeed = (wSeed ^ ((wx | 0) * 73856093) ^ ((wy | 0) * 19349663) ^ ((wz | 0) * 83492791)) | 0;
    this.openModal('enchanting', [wx | 0, wy | 0, wz | 0]);
  };

  UI.prototype.openVillagerTrade = function (villager, trades, inventory, onTrade) {
    var IT = MC.ITEMS || {};
    var v = villager || { type: 'villager', profession: 'Trader', trades: null };
    if (Array.isArray(trades) && trades.length > 0) {
      v.trades = trades;
    } else if (!Array.isArray(v.trades) || v.trades.length === 0) {
      if (MC.EntityManager && typeof MC.EntityManager.getVillagerTrades === 'function') {
        v.trades = MC.EntityManager.getVillagerTrades(v);
      } else {
        v.trades = [
          { give: { id: IT.WHEAT_ITEM || 178, count: 16 }, receive: { id: IT.EMERALD || 176, count: 1 }, maxUses: 16, uses: 0 },
          { give: { id: IT.COAL || 101, count: 15 }, receive: { id: IT.EMERALD || 176, count: 1 }, maxUses: 16, uses: 0 },
          { give: { id: IT.EMERALD || 176, count: 4 }, receive: { id: IT.IRON_PICKAXE || 112, count: 1, enchants: { efficiency: 2 } }, maxUses: 6, uses: 0 },
          { give: { id: IT.EMERALD || 176, count: 6 }, receive: { id: IT.EYE_OF_ENDER || 171, count: 1 }, maxUses: 8, uses: 0 },
          { give: { id: IT.EMERALD || 176, count: 5 }, receive: { id: IT.GOLDEN_APPLE || 181, count: 1 }, maxUses: 6, uses: 0 },
          { give: { id: IT.EMERALD || 176, count: 10 }, receive: { id: IT.DIAMOND_SWORD || 125, count: 1, enchants: { sharpness: 2 } }, maxUses: 4, uses: 0 }
        ];
      }
    }
    this.activeVillager = v;
    this._activeVillagerInv = inventory || null;
    this._activeVillagerTradeCb = typeof onTrade === 'function' ? onTrade : null;
    this._releasePointerLockIfActive();
    this.openModal('trading', null);
  };

  UI.prototype.openTrading = function (villagerMob) {
    var ctx = this._getGameCtx();
    var inv = (ctx.player && ctx.player.inventory) ? ctx.player.inventory : null;
    var trades = (ctx.entities && typeof ctx.entities.getVillagerTrades === 'function')
      ? ctx.entities.getVillagerTrades(villagerMob)
      : (villagerMob && villagerMob.trades);
    this.openVillagerTrade(villagerMob, trades, inv, null);
  };

  UI.prototype._switchInventoryTab = function (tab) {
    if (this.activeModal === tab) return;
    this.openModal(tab, null);
  };

  UI.prototype.closeModal = function (opts) {
    var suppressResume = !!(opts && opts.suppressResume);
    this._dragState = null;
    if (this._v4ModalActive) {
      this.closeV4Modal(opts);
      return;
    }
    if (this.screen !== 'modal') return;
    var wasEnderChest = this.activeModal === 'ender_chest';
    var returnScreen = this._modalReturnScreen || 'playing';
    this._returnTempItemsToPlayer();
    this.activeModal = null;
    this.activeBlockPos = null;
    this.activeVillager = null;
    this._activeVillagerInv = null;
    this._activeVillagerTradeCb = null;
    this._hoveredSlot = null;
    this.cursorItem = null;
    this._modalReturnScreen = 'playing';
    if (this.el.creativeModal && this.el.creativeModal !== this.el.viewCreative) {
      this.el.creativeModal.classList.add('hidden');
    }
    if (MC.RecipeBook && typeof MC.RecipeBook.isOpen === 'function') {
      if (this.el.mcRbHost && !this.el.mcRbHost.classList.contains('hidden')) {
        this._recipeBookPrefOpen = MC.RecipeBook.isOpen();
      }
      if (typeof MC.RecipeBook.close === 'function') {
        try { MC.RecipeBook.close(); } catch (_) {}
      }
    }
    if (this.el.mcRbHost) {
      this.el.mcRbHost.classList.add('hidden');
    }
    if (wasEnderChest) {
      var ctx = this._getGameCtx();
      var audio = ctx.audio || (ctx.game && ctx.game.audio) || MC.Audio;
      if (audio && typeof audio.playEnderChestOpen === 'function') {
        try { audio.playEnderChestOpen(false); } catch (_) {}
      }
    }
    this._updateCursorEl();
    this._hideTooltip();
    this.markInventoryDirty();
    this.setScreen(returnScreen);
    if (!suppressResume && returnScreen === 'playing' && this.cb.onCloseOverlay) this.cb.onCloseOverlay();
  };

  UI.prototype._returnTempItemsToPlayer = function () {
    var ctx = this._getGameCtx();
    var player = ctx.player;
    var toReturn = [];
    if (this.cursorItem) {
      toReturn.push(this.cursorItem);
      this.cursorItem = null;
    }
    for (var i = 0; i < this.craftGrid.length; i++) {
      if (this.craftGrid[i]) {
        toReturn.push(this.craftGrid[i]);
        this.craftGrid[i] = null;
      }
    }
    if (this.enchantItem) {
      toReturn.push(this.enchantItem);
      this.enchantItem = null;
    }
    if (this.enchantLapis) {
      toReturn.push(this.enchantLapis);
      this.enchantLapis = null;
    }
    if (this.anvilLeft) {
      toReturn.push(this.anvilLeft);
      this.anvilLeft = null;
    }
    if (this.anvilRight) {
      toReturn.push(this.anvilRight);
      this.anvilRight = null;
    }
    this.anvilResult = null;
    this.anvilXpCost = 0;
    this.anvilCanApply = false;
    this.craftOutput = null;

    if (!player || toReturn.length === 0) return;
    for (var k = 0; k < toReturn.length; k++) {
      var it = toReturn[k];
      if (!it || it.count <= 0) continue;
      var added = this._insertIntoRange(this._getPlayerSlots(), 0, 36, it);
      var rem = it.count - added;
      if (rem > 0 && ctx.entities && typeof ctx.entities.spawnDrop === 'function') {
        ctx.entities.spawnDrop(player.x, player.y + 1.1, player.z, it.id, rem);
      }
    }
  };

  UI.prototype._insertIntoRange = function (slots, start, end, item) {
    if (!slots || !item || item.count <= 0) return 0;
    var left = item.count;
    var maxS = maxStackOf(item.id);
    if (maxS > 1) {
      for (var i = start; i < end && left > 0; i++) {
        if (canStackTogether(slots[i], item) && slots[i].count < maxS) {
          var add = Math.min(left, maxS - slots[i].count);
          slots[i].count += add;
          left -= add;
        }
      }
    }
    for (var j = start; j < end && left > 0; j++) {
      if (!slots[j]) {
        var put = Math.min(left, maxS);
        var copy = cloneItem(item);
        copy.count = put;
        slots[j] = copy;
        left -= put;
      }
    }
    return item.count - left;
  };

  UI.prototype._isBrewingFuel = function (id) {
    if (MC.Brewing && typeof MC.Brewing.isFuel === 'function') return MC.Brewing.isFuel(id);
    var bpId = (MC.ITEMS && MC.ITEMS.BLAZE_POWDER) || 170;
    return id === bpId;
  };

  UI.prototype._isBrewingBottle = function (id) {
    if (MC.Brewing && typeof MC.Brewing.isValidBottle === 'function') return MC.Brewing.isValidBottle(id);
    var info = getItemInfo(id);
    if (!info) return false;
    var wbId = (MC.ITEMS && MC.ITEMS.WATER_BOTTLE) || 262;
    return id === wbId || info.category === 'potion' || !!info.potionEffect || (id >= 262 && id <= 275);
  };

  UI.prototype._getSlotItem = function (container, index) {
    if (container === 'player') {
      var slots = this._getPlayerSlots();
      return slots ? slots[index] : null;
    }
    if (container === 'armor') {
      var armor = this._getPlayerArmor();
      return armor ? (armor[index] || null) : null;
    }
    if (container === 'offhand') {
      var ctxOh = this._getGameCtx();
      var invOh = ctxOh.player && ctxOh.player.inventory;
      return invOh && typeof invOh.getOffhand === 'function' ? invOh.getOffhand() : (invOh ? (invOh.offhand || null) : null);
    }
    if (container === 'craft') return this.craftGrid[index] || null;
    if (container === 'craftOut') return this.craftOutput || null;
    if (container === 'chest') {
      var beC = this._getBlockEntity();
      return beC && beC.slots ? beC.slots[index] : null;
    }
    if (container === 'furnace') {
      var beF = this._getBlockEntity();
      if (!beF) return null;
      if (index === 0) return beF.input || null;
      if (index === 1) return beF.fuel || null;
      if (index === 2) return beF.output || null;
    }
    if (container === 'enchantItem') return this.enchantItem || null;
    if (container === 'enchantLapis') return this.enchantLapis || null;
    if (container === 'anvilLeft') return this.anvilLeft || null;
    if (container === 'anvilRight') return this.anvilRight || null;
    if (container === 'anvilOut') return this.anvilResult || null;
    if (container === 'brewingFuel') {
      var beBF = this._getBlockEntity();
      return beBF ? (beBF.fuel || null) : null;
    }
    if (container === 'brewingIng') {
      var beBI = this._getBlockEntity();
      return beBI ? (beBI.ingredient || null) : null;
    }
    if (container === 'brewingBottle') {
      var beBB = this._getBlockEntity();
      return (beBB && Array.isArray(beBB.bottles)) ? (beBB.bottles[index] || null) : null;
    }
    return null;
  };

  UI.prototype._setSlotItem = function (container, index, item) {
    var val = (item && item.count > 0) ? item : null;
    if (container === 'player') {
      var slots = this._getPlayerSlots();
      if (slots) slots[index] = val;
    } else if (container === 'armor') {
      var armor = this._getPlayerArmor();
      if (armor && index >= 0 && index < 4) {
        armor[index] = val;
        var ctxA = this._getGameCtx();
        if (ctxA.player && ctxA.player.inventory) ctxA.player.inventory.dirty = true;
        if (val && MC.Advancements && typeof MC.Advancements.emit === 'function') {
          try { MC.Advancements.emit('equip_armor', { id: val.id }); } catch (_) {}
        }
      }
    } else if (container === 'offhand') {
      var ctxOhS = this._getGameCtx();
      var invOhS = ctxOhS.player && ctxOhS.player.inventory;
      if (invOhS) {
        if (typeof invOhS.setOffhand === 'function') invOhS.setOffhand(val);
        else { invOhS.offhand = val; invOhS.dirty = true; }
      }
    } else if (container === 'craft') {
      this.craftGrid[index] = val;
      this._recomputeCraftOutput();
    } else if (container === 'chest') {
      var beC = this._getBlockEntity();
      if (beC && beC.slots) beC.slots[index] = val;
    } else if (container === 'furnace') {
      var beF = this._getBlockEntity();
      if (beF) {
        if (index === 0) beF.input = val;
        else if (index === 1) beF.fuel = val;
        else if (index === 2) beF.output = val;
      }
    } else if (container === 'enchantItem') {
      this.enchantItem = val;
    } else if (container === 'enchantLapis') {
      this.enchantLapis = val;
    } else if (container === 'anvilLeft') {
      this.anvilLeft = val;
      var newSig = val ? (val.id + ':' + (val.customName || '') + ':' + (val.durability != null ? val.durability : '')) : '';
      if (newSig !== this._anvilLastLeftSig) {
        this._anvilLastLeftSig = newSig;
        if (this.el.anvilRename) {
          var lInfo = val ? getItemInfo(val.id) : null;
          this.el.anvilRename.value = val ? (val.customName || (lInfo ? lInfo.name : '')) : '';
        }
      }
      this._recomputeAnvil();
    } else if (container === 'anvilRight') {
      this.anvilRight = val;
      this._recomputeAnvil();
    } else if (container === 'brewingFuel') {
      var beBF = this._getBlockEntity();
      if (beBF) beBF.fuel = val;
    } else if (container === 'brewingIng') {
      var beBI = this._getBlockEntity();
      if (beBI) beBI.ingredient = val;
    } else if (container === 'brewingBottle') {
      var beBB = this._getBlockEntity();
      if (beBB) {
        if (!Array.isArray(beBB.bottles)) beBB.bottles = [null, null, null];
        if (index >= 0 && index < 3) beBB.bottles[index] = val;
      }
    }
    this.markInventoryDirty();
  };

  UI.prototype._consumeAnvilResult = function (shiftKey) {
    if (!this.anvilResult || !this.anvilCanApply) return false;
    var ctx = this._getGameCtx();
    var player = ctx.player;
    var isCreative = player && (player.gameMode === 'creative' || player.mode === 'creative');
    var cost = isCreative ? 0 : (this.anvilXpCost || 0);
    var pLevel = (player && player.xpLevel != null) ? player.xpLevel : 0;

    if (!isCreative && pLevel < cost) {
      this.showToast('Requires ' + cost + ' XP level' + (cost === 1 ? '' : 's') + '!');
      return false;
    }

    var outItem = cloneItem(this.anvilResult);
    if (shiftKey) {
      var pSlots = this._getPlayerSlots();
      if (!this._canFitFully(pSlots, 0, 36, outItem)) return false;
      this._insertIntoRange(pSlots, 0, 36, outItem);
    } else {
      if (!this.cursorItem) {
        this.cursorItem = outItem;
      } else if (canStackTogether(this.cursorItem, outItem) &&
                 this.cursorItem.count + outItem.count <= maxStackOf(outItem.id)) {
        this.cursorItem.count += outItem.count;
      } else {
        return false;
      }
    }

    if (!isCreative && player && cost > 0) {
      player.xpLevel = Math.max(0, pLevel - cost);
    }

    this.anvilLeft = null;
    this._anvilLastLeftSig = '';
    if (this.anvilRight) {
      this.anvilRight.count -= 1;
      if (this.anvilRight.count <= 0) this.anvilRight = null;
    }
    if (this.el.anvilRename) this.el.anvilRename.value = '';
    this._recomputeAnvil();

    var audio = ctx.audio || (ctx.game && ctx.game.audio) || MC.Audio;
    if (audio && typeof audio.playAnvilUse === 'function') {
      try { audio.playAnvilUse(); } catch (_) {}
    }
    if (MC.Advancements && typeof MC.Advancements.emit === 'function') {
      try { MC.Advancements.emit('anvil', { id: outItem.id }); } catch (_) {}
    }
    return true;
  };

  UI.prototype._emitCraftAdvancement = function (craftedItem) {
    if (!craftedItem) return;
    if (MC.Advancements && typeof MC.Advancements.emit === 'function') {
      try { MC.Advancements.emit('craft', { id: craftedItem.id, count: craftedItem.count || 1 }); } catch (_) {}
      try { MC.Advancements.emit('item_crafted', { id: craftedItem.id, count: craftedItem.count || 1 }); } catch (_) {}
    }
    if (MC.Shop && typeof MC.Shop.recordEvent === 'function') {
      try { MC.Shop.recordEvent('craft_item', 1); } catch (_) {}
    }
    if (this.cb && typeof this.cb.onCraftCompleted === 'function') {
      try { this.cb.onCraftCompleted(craftedItem); } catch (_) {}
    }
  };

  UI.prototype._emitBrewAdvancementIfPotion = function (item) {
    if (!item || !MC.Advancements || typeof MC.Advancements.emit !== 'function') return;
    var wbId = (MC.ITEMS && MC.ITEMS.WATER_BOTTLE) || 262;
    if (item.id !== wbId) {
      try { MC.Advancements.emit('brew', { id: item.id }); } catch (_) {}
    }
  };

  UI.prototype._recomputeCraftOutput = function () {
    var size = this.craftSize;
    var slice = this.craftGrid.slice(0, size * size);
    var rec = (MC.Crafting && typeof MC.Crafting.matchRecipe === 'function')
      ? MC.Crafting.matchRecipe(slice, size)
      : matchRecipe(slice, size);
    if (rec && rec.result) {
      this.craftOutput = makeItem(rec.result.id, rec.result.count);
      this._matchedRecipe = rec;
    } else {
      this.craftOutput = null;
      this._matchedRecipe = null;
    }
  };

  UI.prototype._consumeCraftIngredients = function () {
    var limit = this.craftSize * this.craftSize;
    for (var i = 0; i < limit; i++) {
      var s = this.craftGrid[i];
      if (s && s.count > 0) {
        s.count--;
        if (s.count <= 0) this.craftGrid[i] = null;
      }
    }
    this._recomputeCraftOutput();
  };

  UI.prototype._onSlotMouseDown = function (container, index, button, shiftKey) {
    this._playClick();

    // Crafting Output Slot
    if (container === 'craftOut') {
      if (!this.craftOutput) return;
      if (shiftKey) {
        var safety = 64;
        var playerSlots = this._getPlayerSlots();
        while (this.craftOutput && safety-- > 0) {
          var test = cloneItem(this.craftOutput);
          if (!this._canFitFully(playerSlots, 0, 36, test)) break;
          this._insertIntoRange(playerSlots, 0, 36, test);
          this._emitCraftAdvancement(test);
          this._consumeCraftIngredients();
        }
      } else {
        if (!this.cursorItem) {
          var craftedOne = cloneItem(this.craftOutput);
          this.cursorItem = craftedOne;
          this._emitCraftAdvancement(craftedOne);
          this._consumeCraftIngredients();
        } else if (canStackTogether(this.cursorItem, this.craftOutput)) {
          var maxS = maxStackOf(this.cursorItem.id);
          if (this.cursorItem.count + this.craftOutput.count <= maxS) {
            var craftedAdd = cloneItem(this.craftOutput);
            this.cursorItem.count += this.craftOutput.count;
            this._emitCraftAdvancement(craftedAdd);
            this._consumeCraftIngredients();
          }
        }
      }
      this._afterSlotMutation();
      return;
    }

    // Anvil Output Slot
    if (container === 'anvilOut') {
      if (this._consumeAnvilResult(shiftKey)) {
        this._afterSlotMutation();
      }
      return;
    }

    var slotItem = this._getSlotItem(container, index);

    // Shift-Click Quick Transfer
    if (shiftKey && slotItem) {
      var moved = 0;
      var pSlots = this._getPlayerSlots();
      if (container === 'player') {
        if (this.activeModal === 'chest' || this.activeModal === 'ender_chest') {
          var beC = this._getBlockEntity();
          if (beC && beC.slots) moved = this._insertIntoRange(beC.slots, 0, beC.slots.length, slotItem);
        } else if (this.activeModal === 'furnace') {
          var beF = this._getBlockEntity();
          if (beF) {
            var info = getItemInfo(slotItem.id);
            var isSmeltable = (MC.Furnace && typeof MC.Furnace.getSmeltResult === 'function')
              ? !!MC.Furnace.getSmeltResult(slotItem.id)
              : !!(MC.SMELT_RECIPES && MC.SMELT_RECIPES[slotItem.id]);
            var fuelTimeVal = (MC.Furnace && typeof MC.Furnace.getFuelTime === 'function')
              ? MC.Furnace.getFuelTime(slotItem.id)
              : ((info && info.fuelTime) || 0);
            if (isSmeltable && (!beF.input || canStackTogether(beF.input, slotItem))) {
              moved = this._insertSingleFurnaceSlot(beF, 'input', slotItem);
            } else if (fuelTimeVal > 0 && (!beF.fuel || canStackTogether(beF.fuel, slotItem))) {
              moved = this._insertSingleFurnaceSlot(beF, 'fuel', slotItem);
            }
          }
        } else if (this.activeModal === 'anvil') {
          if (!this.anvilLeft) {
            this._setSlotItem('anvilLeft', 0, cloneItem(slotItem));
            moved = slotItem.count;
          } else if (!this.anvilRight) {
            this._setSlotItem('anvilRight', 0, cloneItem(slotItem));
            moved = slotItem.count;
          } else if (canStackTogether(this.anvilRight, slotItem)) {
            var addAnvR = Math.min(slotItem.count, maxStackOf(slotItem.id) - this.anvilRight.count);
            if (addAnvR > 0) {
              this.anvilRight.count += addAnvR;
              this._recomputeAnvil();
              moved = addAnvR;
            }
          }
        } else if (this.activeModal === 'brewing') {
          var beB = this._getBlockEntity();
          if (beB) {
            if (this._isBrewingFuel(slotItem.id)) {
              moved = this._insertSingleFurnaceSlot(beB, 'fuel', slotItem);
            } else if (this._isBrewingBottle(slotItem.id)) {
              if (!Array.isArray(beB.bottles)) beB.bottles = [null, null, null];
              for (var bi = 0; bi < 3 && moved < slotItem.count; bi++) {
                if (!beB.bottles[bi]) {
                  var oneBot = cloneItem(slotItem);
                  oneBot.count = 1;
                  beB.bottles[bi] = oneBot;
                  moved += 1;
                }
              }
            } else {
              moved = this._insertSingleFurnaceSlot(beB, 'ingredient', slotItem);
            }
          }
        } else if (this.activeModal === 'enchanting') {
          var lapisId = (MC.ITEMS && MC.ITEMS.LAPIS_LAZULI) || 175;
          if (slotItem.id === lapisId) {
            var maxLap = maxStackOf(lapisId);
            if (!this.enchantLapis) {
              var lapCopy = cloneItem(slotItem);
              lapCopy.count = Math.min(slotItem.count, maxLap);
              this.enchantLapis = lapCopy;
              moved = lapCopy.count;
            } else if (canStackTogether(this.enchantLapis, slotItem)) {
              var addLap = Math.min(slotItem.count, maxLap - this.enchantLapis.count);
              this.enchantLapis.count += addLap;
              moved = addLap;
            }
          } else if (!this.enchantItem && isItemEnchantable(slotItem)) {
            var enchPiece = cloneItem(slotItem);
            enchPiece.count = 1;
            this.enchantItem = enchPiece;
            moved = 1;
          }
        } else if (this.activeModal === 'inventory' && isArmorItem(slotItem.id)) {
          // Shift-click armor in backpack to auto-equip/swap into its matching armor slot
          var targetArmorIdx = getArmorSlotOf(slotItem.id);
          if (targetArmorIdx >= 0 && targetArmorIdx < 4) {
            var curEquipped = this._getSlotItem('armor', targetArmorIdx);
            var equipPiece = cloneItem(slotItem);
            equipPiece.count = 1;
            this._setSlotItem('armor', targetArmorIdx, equipPiece);
            if (slotItem.count <= 1) {
              this._setSlotItem('player', index, curEquipped ? cloneItem(curEquipped) : null);
            } else {
              slotItem.count -= 1;
              this._setSlotItem('player', index, slotItem);
              if (curEquipped) this._insertIntoRange(pSlots, 0, 36, curEquipped);
            }
            this._afterSlotMutation();
            return;
          }
        } else {
          // Swap between hotbar (0..8) and main inventory (9..35)
          if (index < 9) moved = this._insertIntoRange(pSlots, 9, 36, slotItem);
          else moved = this._insertIntoRange(pSlots, 0, 9, slotItem);
        }
      } else {
        // Transfer from armor / chest / furnace / craft / anvil / brewing back to player inventory
        moved = this._insertIntoRange(pSlots, 0, 36, slotItem);
      }

      if (moved > 0) {
        var movedId = slotItem.id;
        slotItem.count -= moved;
        this._setSlotItem(container, index, slotItem.count > 0 ? slotItem : null);
        if (container === 'furnace' && index === 2) {
          awardPlayerXP(this._getGameCtx(), 2 * moved);
          if (MC.Advancements && typeof MC.Advancements.emit === 'function') {
            try { MC.Advancements.emit('smelt', { id: movedId }); } catch (_) {}
          }
        } else if (container === 'brewingBottle') {
          this._emitBrewAdvancementIfPotion({ id: movedId });
        }
      }
      this._afterSlotMutation();
      return;
    }

    // Armor Equipment Slot: validate matching armor type before equipping/swapping
    if (container === 'armor') {
      if (!this.cursorItem) {
        if (slotItem) {
          this.cursorItem = cloneItem(slotItem);
          this._setSlotItem('armor', index, null);
        }
      } else if (isArmorItem(this.cursorItem.id) && getArmorSlotOf(this.cursorItem.id) === index) {
        if (this.cursorItem.count === 1) {
          var prevArmor = slotItem ? cloneItem(slotItem) : null;
          this._setSlotItem('armor', index, cloneItem(this.cursorItem));
          this.cursorItem = prevArmor;
        } else if (!slotItem) {
          var oneArmor = cloneItem(this.cursorItem);
          oneArmor.count = 1;
          this._setSlotItem('armor', index, oneArmor);
          this.cursorItem.count -= 1;
          if (this.cursorItem.count <= 0) this.cursorItem = null;
        }
      }
      this._afterSlotMutation();
      return;
    }

    // Enchanting Table Slots
    if (container === 'enchantItem') {
      if (!this.cursorItem) {
        if (slotItem) {
          this.cursorItem = cloneItem(slotItem);
          this._setSlotItem('enchantItem', 0, null);
        }
      } else if (isItemEnchantable(this.cursorItem)) {
        if (this.cursorItem.count === 1) {
          var prevEnchItem = slotItem ? cloneItem(slotItem) : null;
          this._setSlotItem('enchantItem', 0, cloneItem(this.cursorItem));
          this.cursorItem = prevEnchItem;
        } else if (!slotItem) {
          var oneEnch = cloneItem(this.cursorItem);
          oneEnch.count = 1;
          this._setSlotItem('enchantItem', 0, oneEnch);
          this.cursorItem.count -= 1;
          if (this.cursorItem.count <= 0) this.cursorItem = null;
        }
      }
      this._afterSlotMutation();
      return;
    }

    if (container === 'enchantLapis') {
      var reqLapisId = (MC.ITEMS && MC.ITEMS.LAPIS_LAZULI) || 175;
      if (this.cursorItem && this.cursorItem.id !== reqLapisId) {
        return;
      }
    }

    // Brewing Stand Fuel Slot (Blaze Powder only)
    if (container === 'brewingFuel') {
      if (this.cursorItem && !this._isBrewingFuel(this.cursorItem.id)) {
        return;
      }
    }

    // Brewing Stand Bottle Slots (max 1 valid bottle/potion per slot)
    if (container === 'brewingBottle') {
      if (!this.cursorItem) {
        if (slotItem) {
          this._emitBrewAdvancementIfPotion(slotItem);
          this.cursorItem = cloneItem(slotItem);
          this._setSlotItem('brewingBottle', index, null);
        }
      } else if (this._isBrewingBottle(this.cursorItem.id)) {
        if (this.cursorItem.count === 1) {
          var prevBot = slotItem ? cloneItem(slotItem) : null;
          if (prevBot) this._emitBrewAdvancementIfPotion(prevBot);
          this._setSlotItem('brewingBottle', index, cloneItem(this.cursorItem));
          this.cursorItem = prevBot;
        } else if (!slotItem) {
          var singleBot = cloneItem(this.cursorItem);
          singleBot.count = 1;
          this._setSlotItem('brewingBottle', index, singleBot);
          this.cursorItem.count -= 1;
          if (this.cursorItem.count <= 0) this.cursorItem = null;
        }
      }
      this._afterSlotMutation();
      return;
    }

    // Furnace output is take-only and awards +2 XP per smelted item taken
    var isTakeOnly = (container === 'furnace' && index === 2);
    if (isTakeOnly) {
      if (!slotItem) return;
      var takenOut = 0;
      var smeltedId = slotItem.id;
      if (!this.cursorItem) {
        takenOut = slotItem.count;
        this.cursorItem = cloneItem(slotItem);
        this._setSlotItem(container, index, null);
      } else if (canStackTogether(this.cursorItem, slotItem)) {
        var maxOut = maxStackOf(this.cursorItem.id);
        var take = Math.min(slotItem.count, maxOut - this.cursorItem.count);
        if (take > 0) {
          takenOut = take;
          this.cursorItem.count += take;
          slotItem.count -= take;
          this._setSlotItem(container, index, slotItem.count > 0 ? slotItem : null);
        }
      }
      if (takenOut > 0) {
        awardPlayerXP(this._getGameCtx(), 2 * takenOut);
        if (MC.Advancements && typeof MC.Advancements.emit === 'function') {
          try { MC.Advancements.emit('smelt', { id: smeltedId }); } catch (_) {}
        }
      }
      this._afterSlotMutation();
      return;
    }

    // Right Click: split stack or place 1 (plus drag-paint across subsequent slots while held)
    if (button === 2) {
      this._lastClickTime = 0;
      this._dragState = null;
      if (!this.cursorItem) {
        if (slotItem) {
          var half = Math.ceil(slotItem.count / 2);
          var copy = cloneItem(slotItem);
          copy.count = half;
          this.cursorItem = copy;
          slotItem.count -= half;
          this._setSlotItem(container, index, slotItem.count > 0 ? slotItem : null);
        }
      } else {
        var startedRightDrag = false;
        if (!slotItem) {
          var one = cloneItem(this.cursorItem);
          one.count = 1;
          this._setSlotItem(container, index, one);
          this.cursorItem.count--;
          if (this.cursorItem.count <= 0) this.cursorItem = null;
          startedRightDrag = true;
        } else if (canStackTogether(slotItem, this.cursorItem) && slotItem.count < maxStackOf(slotItem.id)) {
          slotItem.count++;
          this._setSlotItem(container, index, slotItem);
          this.cursorItem.count--;
          if (this.cursorItem.count <= 0) this.cursorItem = null;
          startedRightDrag = true;
        } else {
          var tmpR = cloneItem(slotItem);
          this._setSlotItem(container, index, this.cursorItem);
          this.cursorItem = tmpR;
        }
        if (startedRightDrag && this.cursorItem && this.cursorItem.count > 0 && this._isDraggableSlot(container, index)) {
          var seenR = Object.create(null);
          seenR[container + ':' + index] = true;
          this._dragState = { mode: 'right', seen: seenR };
        }
      }
      this._afterSlotMutation();
      return;
    }

    // Left Click: double-click gather, pick up, place, stack merge, swap, or drag-distribute
    var nowMs = Date.now();
    var slotKey = container + ':' + index;
    var isFastSecondClick = (nowMs - this._lastClickTime) < 350 && this._lastClickSlotKey === slotKey;
    this._dragState = null;

    if (isFastSecondClick && this.cursorItem && maxStackOf(this.cursorItem.id) > 1 &&
        this._lastClickWasPickup && this._lastClickItemId === this.cursorItem.id && !slotItem) {
      this._gatherMatchingToCursor();
      this._lastClickTime = 0;
      this._afterSlotMutation();
      return;
    }

    var preLeftDragCursor = (this.cursorItem && this.cursorItem.count >= 2 && this._isDraggableSlot(container, index) &&
      (!slotItem || (canStackTogether(slotItem, this.cursorItem) && slotItem.count < maxStackOf(slotItem.id))))
      ? cloneItem(this.cursorItem)
      : null;
    var preLeftDragSlot = preLeftDragCursor ? (slotItem ? cloneItem(slotItem) : null) : null;

    if (!this.cursorItem) {
      if (slotItem) {
        var pickedId = slotItem.id;
        this.cursorItem = cloneItem(slotItem);
        this._setSlotItem(container, index, null);
        if (isFastSecondClick && !this._lastClickWasPickup && this._lastClickItemId === pickedId && maxStackOf(pickedId) > 1) {
          this._gatherMatchingToCursor();
          this._lastClickTime = 0;
        } else {
          this._lastClickTime = nowMs;
          this._lastClickSlotKey = slotKey;
          this._lastClickItemId = pickedId;
          this._lastClickWasPickup = true;
        }
      } else {
        this._lastClickTime = 0;
      }
    } else if (!slotItem) {
      var placedId = this.cursorItem.id;
      this._setSlotItem(container, index, this.cursorItem);
      this.cursorItem = null;
      this._lastClickTime = nowMs;
      this._lastClickSlotKey = slotKey;
      this._lastClickItemId = placedId;
      this._lastClickWasPickup = false;
    } else if (canStackTogether(slotItem, this.cursorItem)) {
      var maxL = maxStackOf(slotItem.id);
      var space = maxL - slotItem.count;
      if (space > 0) {
        var move = Math.min(space, this.cursorItem.count);
        slotItem.count += move;
        this.cursorItem.count -= move;
        this._setSlotItem(container, index, slotItem);
        if (this.cursorItem.count <= 0) this.cursorItem = null;
      }
      this._lastClickTime = 0;
    } else {
      var tmp = cloneItem(slotItem);
      this._setSlotItem(container, index, this.cursorItem);
      this.cursorItem = tmp;
      this._lastClickTime = 0;
    }
    if (preLeftDragCursor) {
      var seenL = Object.create(null);
      seenL[slotKey] = true;
      this._dragState = {
        mode: 'left',
        baseCursor: preLeftDragCursor,
        slots: [{ container: container, index: index, baseSlot: preLeftDragSlot }],
        seen: seenL
      };
    }
    this._afterSlotMutation();
  };

  UI.prototype._gatherMatchingToCursor = function () {
    if (!this.cursorItem) return;
    var maxS = maxStackOf(this.cursorItem.id);
    if (maxS <= 1 || this.cursorItem.count >= maxS) return;

    var sources = [];
    var pSlots = this._getPlayerSlots();
    if (pSlots) {
      for (var i = 0; i < 36; i++) {
        if (canStackTogether(pSlots[i], this.cursorItem)) {
          sources.push({ arr: pSlots, idx: i, count: pSlots[i].count });
        }
      }
    }
    if (this.activeModal === 'chest' || this.activeModal === 'ender_chest') {
      var beC = this._getBlockEntity();
      if (beC && beC.slots) {
        for (var c = 0; c < 27; c++) {
          if (canStackTogether(beC.slots[c], this.cursorItem)) {
            sources.push({ arr: beC.slots, idx: c, count: beC.slots[c].count });
          }
        }
      }
    }
    // Pull smaller partial stacks first, then full stacks (matching Minecraft Java behavior)
    sources.sort(function (a, b) { return a.count - b.count; });
    for (var s = 0; s < sources.length && this.cursorItem.count < maxS; s++) {
      var ref = sources[s];
      var st = ref.arr[ref.idx];
      if (!st) continue;
      var take = Math.min(st.count, maxS - this.cursorItem.count);
      this.cursorItem.count += take;
      st.count -= take;
      if (st.count <= 0) ref.arr[ref.idx] = null;
    }
  };

  UI.prototype._swapHoveredWithHotbar = function (hotIdx) {
    if (!this._hoveredSlot || hotIdx < 0 || hotIdx >= 9) return;
    var container = this._hoveredSlot.container;
    var index = this._hoveredSlot.index;
    var pSlots = this._getPlayerSlots();
    if (!pSlots) return;
    if (container === 'player' && index === hotIdx) return;

    var hovItem = this._getSlotItem(container, index);
    var hbItem = pSlots[hotIdx] || null;

    if (container === 'craftOut') {
      if (!this.craftOutput) return;
      var craftedSwap = cloneItem(this.craftOutput);
      if (!hbItem) {
        pSlots[hotIdx] = craftedSwap;
        this._emitCraftAdvancement(craftedSwap);
        this._consumeCraftIngredients();
      } else if (canStackTogether(hbItem, this.craftOutput) && hbItem.count + this.craftOutput.count <= maxStackOf(hbItem.id)) {
        hbItem.count += this.craftOutput.count;
        this._emitCraftAdvancement(craftedSwap);
        this._consumeCraftIngredients();
      } else {
        return;
      }
      this._playClick();
      this._afterSlotMutation();
      return;
    }

    if (container === 'anvilOut') {
      if (!this.anvilResult || !this.anvilCanApply) return;
      if (!hbItem && !this.cursorItem) {
        if (this._consumeAnvilResult(false)) {
          pSlots[hotIdx] = this.cursorItem;
          this.cursorItem = null;
          this._playClick();
          this._afterSlotMutation();
        }
      }
      return;
    }

    if (container === 'furnace' && index === 2) {
      if (!hovItem) return;
      var taken = 0;
      var smeltSwapId = hovItem.id;
      if (!hbItem) {
        taken = hovItem.count;
        pSlots[hotIdx] = cloneItem(hovItem);
        this._setSlotItem('furnace', 2, null);
      } else if (canStackTogether(hbItem, hovItem)) {
        var space = maxStackOf(hbItem.id) - hbItem.count;
        if (space <= 0) return;
        taken = Math.min(space, hovItem.count);
        hbItem.count += taken;
        hovItem.count -= taken;
        this._setSlotItem('furnace', 2, hovItem.count > 0 ? hovItem : null);
      } else {
        return;
      }
      if (taken > 0) {
        awardPlayerXP(this._getGameCtx(), 2 * taken);
        if (MC.Advancements && typeof MC.Advancements.emit === 'function') {
          try { MC.Advancements.emit('smelt', { id: smeltSwapId }); } catch (_) {}
        }
      }
      this._playClick();
      this._afterSlotMutation();
      return;
    }

    if (container === 'armor') {
      if (hbItem && (!isArmorItem(hbItem.id) || getArmorSlotOf(hbItem.id) !== index || hbItem.count > 1)) return;
    } else if (container === 'enchantItem') {
      if (hbItem && (!isItemEnchantable(hbItem) || hbItem.count > 1)) return;
    } else if (container === 'enchantLapis') {
      var lapId = (MC.ITEMS && MC.ITEMS.LAPIS_LAZULI) || 175;
      if (hbItem && hbItem.id !== lapId) return;
    } else if (container === 'brewingFuel') {
      if (hbItem && !this._isBrewingFuel(hbItem.id)) return;
    } else if (container === 'brewingBottle') {
      if (hbItem && (!this._isBrewingBottle(hbItem.id) || hbItem.count > 1)) return;
    }

    this._setSlotItem(container, index, hbItem ? cloneItem(hbItem) : null);
    pSlots[hotIdx] = hovItem ? cloneItem(hovItem) : null;
    this._playClick();
    this._afterSlotMutation();
    var updated = this._getSlotItem(container, index);
    if (updated) this._showTooltip(updated);
    else this._hideTooltip();
  };

  UI.prototype._insertSingleFurnaceSlot = function (be, prop, item) {
    var maxS = maxStackOf(item.id);
    if (!be[prop]) {
      var copy = cloneItem(item);
      copy.count = Math.min(item.count, maxS);
      be[prop] = copy;
      return copy.count;
    }
    if (canStackTogether(be[prop], item)) {
      var add = Math.min(item.count, maxS - be[prop].count);
      be[prop].count += add;
      return add;
    }
    return 0;
  };

  UI.prototype._canFitFully = function (slots, start, end, item) {
    if (!slots || !item) return false;
    var need = item.count;
    var maxS = maxStackOf(item.id);
    for (var i = start; i < end && need > 0; i++) {
      if (!slots[i]) need -= maxS;
      else if (canStackTogether(slots[i], item)) need -= (maxS - slots[i].count);
    }
    return need <= 0;
  };

  UI.prototype._afterSlotMutation = function () {
    this.markInventoryDirty();
    this._updateCursorEl();
    this._renderModalContents();
    if (this.activeModal === 'inventory' || this.activeModal === 'crafting') {
      this._renderRecipeBook();
    }
    var ctxM = this._getGameCtx();
    if (ctxM && ctxM.player && ctxM.player.inventory && MC.Advancements) {
      if (typeof MC.Advancements.checkInventory === 'function') {
        try { MC.Advancements.checkInventory(ctxM.player.inventory); } catch (_) {}
      }
      if (typeof MC.Advancements.emit === 'function') {
        try { MC.Advancements.emit('inventory_changed', { inventory: ctxM.player.inventory }); } catch (_) {}
      }
    }
  };

  UI.prototype._updateCursorEl = function () {
    if (!this.el.cursorItem) return;
    if (this.cursorItem && this.cursorItem.count > 0) {
      this.el.cursorItem.innerHTML = this._renderItemHTML(this.cursorItem);
      this.el.cursorItem.style.left = this._mouseX + 'px';
      this.el.cursorItem.style.top = this._mouseY + 'px';
      this.el.cursorItem.classList.remove('hidden');
    } else {
      this.el.cursorItem.innerHTML = '';
      this.el.cursorItem.classList.add('hidden');
    }
  };

  UI.prototype._showTooltip = function (item) {
    if (!this.el.tooltip) return;
    if (!item || !item.id) return this._hideTooltip();
    var info = getItemInfo(item.id);
    var baseName = info ? info.name : ('Item #' + item.id);
    var hasCustomName = !!(item.customName && String(item.customName).trim());
    var displayName = hasCustomName ? String(item.customName).trim() : baseName;
    var enchList = formatEnchantsList(item);
    var subParts = [];
    if (info && info.damage && info.damage > 1) subParts.push('Attack: ' + info.damage);
    if (info && info.defense && info.defense > 0) subParts.push('Defense: +' + info.defense);
    if (info && info.food && info.food > 0) subParts.push('Food: +' + (info.food / 2) + ' shanks');
    if (info && info.fuelTime && info.fuelTime > 0) subParts.push('Fuel: ' + info.fuelTime + 's');
    if (info && info.potionEffect) {
      var pMeta = EFFECT_META[info.potionEffect];
      var pLabel = pMeta ? pMeta.name : info.potionEffect;
      var pAmp = info.potionAmp ? (' ' + toRoman(info.potionAmp)) : '';
      var pDur = info.potionDuration ? (' (' + formatDurationMSS(info.potionDuration) + ')') : '';
      subParts.push(pLabel + pAmp + pDur);
    }
    if (info && info.trackName) {
      subParts.push('OpenVoxel - ' + info.trackName);
    }
    var maxD = item.maxDurability || (info && info.durability) || 0;
    if (maxD > 0) {
      var curD = item.durability != null ? item.durability : maxD;
      subParts.push('Durability: ' + curD + '/' + maxD);
    }
    var enchHtml = '';
    for (var i = 0; i < enchList.length; i++) {
      enchHtml += '<span class="tt-ench">' + escapeHtml(enchList[i]) + '</span>';
    }
    var nameCls = 'tt-name' + (enchList.length || (info && info.glint) ? ' enchanted' : '') + (hasCustomName ? ' custom-name' : '');
    this.el.tooltip.innerHTML =
      '<strong class="' + nameCls + '">' + escapeHtml(displayName) + '</strong>' +
      enchHtml +
      (subParts.length ? '<span class="tt-sub">' + escapeHtml(subParts.join(' | ')) + '</span>' : '');
    this.el.tooltip.classList.remove('hidden');
    this._positionTooltip(this._mouseX, this._mouseY);
  };

  UI.prototype._positionTooltip = function (x, y) {
    if (!this.el.tooltip) return;
    var vw = (typeof window !== 'undefined' && window.innerWidth) ? window.innerWidth : 1024;
    var vh = (typeof window !== 'undefined' && window.innerHeight) ? window.innerHeight : 768;
    var pad = 8;
    var w = this.el.tooltip.offsetWidth || 220;
    var h = this.el.tooltip.offsetHeight || 64;
    var cx = Number(x) || 0;
    var cy = Number(y) || 0;
    var tx = cx + 14;
    if (tx + w > vw - pad) {
      tx = cx - w - 14;
    }
    tx = Math.max(pad, Math.min(Math.max(pad, vw - w - pad), tx));
    var ty = cy - 36;
    if (ty + h > vh - pad) {
      ty = vh - h - pad;
    }
    ty = Math.max(pad, Math.min(Math.max(pad, vh - h - pad), ty));
    this.el.tooltip.style.left = Math.round(tx) + 'px';
    this.el.tooltip.style.top = Math.round(ty) + 'px';
  };

  UI.prototype._hideTooltip = function () {
    if (this.el.tooltip) this.el.tooltip.classList.add('hidden');
  };

  UI.prototype._renderPaperdoll = function () {
    var canvas = this.el.paperdollCanvas;
    if (!canvas) return;
    var ctx = this._getGameCtx();
    var player = ctx.player;
    var armor = this._getPlayerArmor() || [null, null, null, null];
    var slots = this._getPlayerSlots();
    var selIdx = (player && player.inventory && player.inventory.selectedSlot != null)
      ? player.inventory.selectedSlot
      : (player && player.selectedSlot != null ? player.selectedSlot : 0);
    var held = slots ? slots[selIdx] : null;
    var skinName = (this.settings && this.settings.playerSkin) || 'steve';
    var timeSec = this._uiTime || (performance.now() * 0.001);

    var mx = 0, my = 0;
    try {
      var rect = canvas.getBoundingClientRect();
      if (rect && rect.width > 0 && rect.height > 0) {
        var cx = rect.left + rect.width * 0.5;
        var cy = rect.top + rect.height * 0.36;
        mx = Math.max(-1, Math.min(1, (this._mouseX - cx) / 220));
        my = Math.max(-1, Math.min(1, (this._mouseY - cy) / 220));
      }
    } catch (_) {}

    // Live-synced 3D Paperdoll using actual active SkinStudio 64x64 pixels + arm model + cosmetics + armor
    if (MC.SkinStudio && typeof MC.SkinStudio.render3DPreview === 'function' && typeof MC.SkinStudio.getActivePixels === 'function') {
      try {
        var g2d = canvas.getContext && canvas.getContext('2d');
        var cw = canvas.width || 102;
        var ch = canvas.height || 136;
        var eqCos = (MC.Shop && typeof MC.Shop.getEquipped === 'function') ? MC.Shop.getEquipped() : null;
        var specs = eqCos && eqCos.specs ? eqCos.specs : {};
        var activePixels = MC.SkinStudio.getActivePixels();
        var armModel = typeof MC.SkinStudio.getArmModel === 'function' ? MC.SkinStudio.getArmModel() : 'classic';

        // 1. Render live 3D skinned player (hat, jacket, sleeves, pants overlays, slim/classic arms + 3D cosmetics)
        MC.SkinStudio.render3DPreview(canvas, activePixels, {
          yaw: 0.28 + mx * 0.65,
          pitch: 0.08 + my * 0.25,
          zoom: 1.02,
          animTime: timeSec,
          animMode: 'idle',
          showOverlay: true,
          armModel: armModel,
          background: 'transparent',
          cosmetics: specs
        });

        if (g2d) {
          g2d.save();
          // 2. Equipped Armor subtle metallic trim overlays (helmet/chest/legs/boots)
          var tierColor = function (slot) {
            if (!slot || !slot.id) return null;
            var nm = String(slot.name || '').toLowerCase();
            if (!nm && MC.Registry && typeof MC.Registry.getItemInfo === 'function') {
              var info = MC.Registry.getItemInfo(slot.id);
              if (info && info.name) nm = String(info.name).toLowerCase();
            }
            if (nm.indexOf('netherite') >= 0) return '#4b454c';
            if (nm.indexOf('diamond') >= 0) return '#38d9c9';
            if (nm.indexOf('gold') >= 0) return '#facc15';
            if (nm.indexOf('iron') >= 0 || nm.indexOf('chain') >= 0) return '#cbd5e1';
            if (nm.indexOf('leather') >= 0) return '#9a5b32';
            return '#94a3b8';
          };
          var drawArmorTint = function (slot, rx, ry, rw, rh) {
            var tc = tierColor(slot);
            if (!tc) return;
            g2d.save();
            g2d.globalAlpha = 0.55;
            g2d.fillStyle = tc;
            g2d.fillRect(Math.round(cw * rx), Math.round(ch * ry), Math.round(cw * rw), Math.round(ch * rh));
            g2d.strokeStyle = hasEnchants(slot) ? '#c084fc' : 'rgba(0,0,0,0.55)';
            g2d.lineWidth = 1.5;
            g2d.strokeRect(Math.round(cw * rx) + 0.5, Math.round(ch * ry) + 0.5, Math.round(cw * rw) - 1, Math.round(ch * rh) - 1);
            g2d.restore();
          };
          drawArmorTint(armor[0], 0.36, 0.14, 0.28, 0.09); // helmet brow
          drawArmorTint(armor[1], 0.34, 0.36, 0.32, 0.23); // chestplate
          drawArmorTint(armor[2], 0.36, 0.59, 0.28, 0.15); // leggings
          drawArmorTint(armor[3], 0.36, 0.77, 0.28, 0.09); // boots

          // 3. Held item badge indicator at hand if holding an item
          if (held && held.id) {
            g2d.fillStyle = hasEnchants(held) ? '#d8b4fe' : '#e2e8f0';
            g2d.fillRect(Math.round(cw * 0.72), Math.round(ch * 0.55), 8, 8);
            g2d.strokeStyle = '#000000';
            g2d.lineWidth = 1;
            g2d.strokeRect(Math.round(cw * 0.72) + 0.5, Math.round(ch * 0.55) + 0.5, 7, 7);
          }

          g2d.restore();
        }
        return;
      } catch (_) {}
    }

    if (MC.Models && typeof MC.Models.renderPaperdoll2D === 'function') {
      try {
        MC.Models.renderPaperdoll2D(canvas, {
          skinName: skinName,
          armor: armor,
          heldItemId: held ? held.id : 0,
          heldEnchanted: hasEnchants(held),
          mouseX: mx,
          mouseY: my,
          time: timeSec
        });
        return;
      } catch (_) {}
    }

    // Minimal crisp fallback if MC.Models is not loaded yet
    var g = canvas.getContext && canvas.getContext('2d');
    if (!g) return;
    var w = canvas.width || 102, h = canvas.height || 136;
    g.clearRect(0, 0, w, h);
    g.imageSmoothingEnabled = false;
    var headShiftX = Math.round(mx * 5);
    var headShiftY = Math.round(my * 3);
    g.fillStyle = '#3b4a9a';
    g.fillRect(39, 88, 10, 34);
    g.fillRect(53, 88, 10, 34);
    g.fillStyle = '#00a8a8';
    g.fillRect(37, 52, 28, 36);
    g.fillStyle = '#d4a373';
    g.fillRect(27, 52, 10, 34);
    g.fillRect(65, 52, 10, 34);
    g.fillRect(39 + headShiftX, 24 + headShiftY, 24, 24);
    g.fillStyle = '#4a3020';
    g.fillRect(39 + headShiftX, 24 + headShiftY, 24, 7);
    g.fillStyle = '#1e293b';
    g.fillRect(44 + headShiftX * 1.2, 35 + headShiftY, 4, 3);
    g.fillRect(54 + headShiftX * 1.2, 35 + headShiftY, 4, 3);
  };

  UI.prototype._countPlayerItem = function (itemId) {
    var slots = this._getPlayerSlots();
    if (!slots) return 0;
    var total = 0;
    for (var i = 0; i < slots.length; i++) {
      if (slots[i] && slots[i].id === itemId && slots[i].count > 0) {
        total += slots[i].count;
      }
    }
    return total;
  };

  UI.prototype._consumePlayerItem = function (itemId, count) {
    var slots = this._getPlayerSlots();
    if (!slots || count <= 0) return false;
    if (this._countPlayerItem(itemId) < count) return false;
    var need = count;
    for (var i = 0; i < slots.length && need > 0; i++) {
      var s = slots[i];
      if (s && s.id === itemId && s.count > 0) {
        var take = Math.min(s.count, need);
        s.count -= take;
        need -= take;
        if (s.count <= 0) slots[i] = null;
      }
    }
    return need === 0;
  };

  UI.prototype._renderEnchantingView = function () {
    var ctx = this._getGameCtx();
    var player = ctx.player;
    var pMode = player ? (player.gameMode || player.mode) : 'survival';
    var isCreative = pMode === 'creative';
    var xpLvl = player ? Math.max(0, Math.floor(player.xpLevel || 0)) : 0;
    var lapisId = (MC.ITEMS && MC.ITEMS.LAPIS_LAZULI) || 175;
    var lapisCount = (this.enchantLapis && this.enchantLapis.id === lapisId) ? (this.enchantLapis.count || 0) : 0;

    if (this.el.enchantPowerBadge) {
      this.el.enchantPowerBadge.textContent = 'Bookshelves: ' + this.enchantBookshelfPower + '/15';
    }
    if (this.el.enchantItemSlot) {
      this._renderSlotEl(this.el.enchantItemSlot, this.enchantItem);
      this.el.enchantItemSlot.classList.toggle('filled', !!(this.enchantItem && this.enchantItem.id));
    }
    if (this.el.enchantLapisSlot) {
      this._renderSlotEl(this.el.enchantLapisSlot, this.enchantLapis);
      this.el.enchantLapisSlot.classList.toggle('filled', !!(this.enchantLapis && this.enchantLapis.id && this.enchantLapis.count > 0));
    }

    var offersEl = this.el.enchantOffers;
    if (!offersEl) return;
    offersEl.innerHTML = '';

    if (!this.enchantItem || !isItemEnchantable(this.enchantItem)) {
      offersEl.innerHTML = '<div class="enchant-empty-hint">Place a weapon, tool, bow, shield, or armor piece to view enchantments.</div>';
      return;
    }

    var offers = (MC.Enchanting && typeof MC.Enchanting.getOffers === 'function')
      ? MC.Enchanting.getOffers(this.enchantItem, this.enchantBookshelfPower, this.enchantSeed)
      : [];

    if (!offers || offers.length === 0) {
      offersEl.innerHTML = '<div class="enchant-empty-hint">No enchantments available for this item.</div>';
      return;
    }

    var self = this;
    for (var i = 0; i < offers.length; i++) {
      (function (offer) {
        var hasXp = isCreative || xpLvl >= offer.xpCost;
        var hasLapis = isCreative || lapisCount >= offer.lapisCost;
        var canBuy = hasXp && hasLapis;
        var btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'enchant-offer-btn';
        btn.disabled = !canBuy;
        btn.innerHTML =
          '<span class="enchant-tier-num">' + offer.tier + '</span>' +
          '<div class="enchant-offer-mid">' +
            '<div class="enchant-offer-label">' + escapeHtml(offer.label) + '</div>' +
            '<div class="enchant-offer-cost">' + offer.lapisCost + ' Lapis &middot; Req Lvl ' + offer.xpCost + (hasLapis ? '' : ' (Need Lapis)') + '</div>' +
          '</div>' +
          '<span class="enchant-xp-badge' + (hasXp ? '' : ' insufficient') + '">Lvl ' + offer.xpCost + '</span>';

        btn.addEventListener('click', function () {
          if (!self.enchantItem) return;
          var curCtx = self._getGameCtx();
          var curPlayer = curCtx.player;
          var creative = curPlayer && (curPlayer.gameMode === 'creative' || curPlayer.mode === 'creative');
          var curXp = curPlayer ? Math.max(0, Math.floor(curPlayer.xpLevel || 0)) : 0;
          var curLapis = (self.enchantLapis && self.enchantLapis.id === lapisId) ? (self.enchantLapis.count || 0) : 0;
          if (!creative && (curXp < offer.xpCost || curLapis < offer.lapisCost)) return;

          if (!creative) {
            if (curPlayer) curPlayer.xpLevel = Math.max(0, curXp - offer.xpCost);
            if (self.enchantLapis) {
              self.enchantLapis.count -= offer.lapisCost;
              if (self.enchantLapis.count <= 0) self.enchantLapis = null;
            }
          }

          if (MC.Enchanting && typeof MC.Enchanting.applyOffer === 'function') {
            MC.Enchanting.applyOffer(self.enchantItem, offer);
          } else if (MC.Enchanting && typeof MC.Enchanting.enchantItem === 'function') {
            MC.Enchanting.enchantItem(self.enchantItem, offer.enchantId, offer.level);
          } else {
            if (!self.enchantItem.enchants) self.enchantItem.enchants = {};
            self.enchantItem.enchants[offer.enchantId] = offer.level;
          }

          self.enchantSeed = (self.enchantSeed + 1013) | 0;
          var audio = curCtx.audio || (curCtx.game && curCtx.game.audio) || MC.Audio;
          if (audio && typeof audio.playEnchant === 'function') {
            try { audio.playEnchant(); } catch (_) {}
          }
          if (MC.Advancements && typeof MC.Advancements.emit === 'function') {
            try { MC.Advancements.emit('enchant'); } catch (_) {}
          }
          self.showToast('Enchanted: ' + offer.label);
          self._afterSlotMutation();
        });
        offersEl.appendChild(btn);
      })(offers[i]);
    }
  };

  UI.prototype._renderTradingView = function () {
    var ctx = this._getGameCtx();
    var player = ctx.player;
    var pMode = player ? (player.gameMode || player.mode) : 'survival';
    var isCreative = pMode === 'creative';
    var v = this.activeVillager;
    var emeraldId = (MC.ITEMS && MC.ITEMS.EMERALD) || 176;

    if (this.el.tradeVillagerTitle) {
      var prof = (v && v.profession) ? v.profession : 'Trader';
      this.el.tradeVillagerTitle.textContent = 'Villager \u2014 ' + prof;
    }
    if (this.el.tradeEmeraldCount) {
      this.el.tradeEmeraldCount.textContent = 'Emeralds: ' + this._countPlayerItem(emeraldId);
    }

    var listEl = this.el.tradeList;
    if (!listEl) return;
    listEl.innerHTML = '';

    var trades = (v && Array.isArray(v.trades)) ? v.trades : [];
    if (trades.length === 0) {
      listEl.innerHTML = '<div style="padding:14px;text-align:center;font-size:11px;color:#262626;">No trades available.</div>';
      return;
    }

    var self = this;
    for (var i = 0; i < trades.length; i++) {
      (function (trade) {
        var give = trade.give || { id: emeraldId, count: 1 };
        var receive = trade.receive || { id: emeraldId, count: 1 };
        var maxUses = trade.maxUses != null ? trade.maxUses : 12;
        var uses = trade.uses || 0;
        var soldOut = uses >= maxUses;
        var haveCount = self._countPlayerItem(give.id);
        var canAfford = !soldOut && (isCreative || haveCount >= give.count);

        var giveItem = makeItem(give.id, give.count);
        var recItem = makeItem(receive.id, receive.count, receive.enchants);
        var giveInfo = getItemInfo(give.id);
        var recInfo = getItemInfo(receive.id);
        var recEnchs = formatEnchantsList(recItem);

        var row = document.createElement('button');
        row.type = 'button';
        row.className = 'trade-row' + (canAfford ? ' affordable' : '');
        row.disabled = !canAfford;
        row.innerHTML =
          '<div class="trade-side">' +
            '<div class="trade-icon-wrap">' + self._renderItemHTML(giveItem) + '</div>' +
            '<div class="trade-item-text">' +
              escapeHtml((giveInfo ? giveInfo.name : ('#' + give.id)) + ' x' + give.count) +
              (!isCreative && haveCount < give.count ? '<div class="trade-item-sub" style="color:#991b1b;">Have ' + haveCount + '</div>' : '') +
            '</div>' +
          '</div>' +
          '<div class="trade-arrow' + (soldOut ? ' sold-out' : '') + '">' + (soldOut ? '&times;' : '&rarr;') + '</div>' +
          '<div class="trade-side">' +
            '<div class="trade-icon-wrap">' + self._renderItemHTML(recItem) + '</div>' +
            '<div class="trade-item-text">' +
              escapeHtml((recInfo ? recInfo.name : ('#' + receive.id)) + (receive.count > 1 ? ' x' + receive.count : '')) +
              (recEnchs.length ? '<div class="trade-item-sub">' + escapeHtml(recEnchs.join(', ')) + '</div>' : '') +
            '</div>' +
          '</div>' +
          '<span class="trade-uses">' + (soldOut ? 'Sold Out' : (uses + '/' + maxUses)) + '</span>';

        row.addEventListener('click', function () {
          var curCtx = self._getGameCtx();
          var curPlayer = curCtx.player;
          var curInv = self._activeVillagerInv || (curPlayer && curPlayer.inventory) || null;
          var pSlots = self._getPlayerSlots();
          var audio = curCtx.audio || (curCtx.game && curCtx.game.audio) || MC.Audio;
          var creative = curPlayer && (curPlayer.gameMode === 'creative' || curPlayer.mode === 'creative');
          if (!pSlots || (trade.uses || 0) >= maxUses) return;

          if (!creative && curInv && typeof curInv.executeTrade === 'function') {
            var execRes = curInv.executeTrade(trade);
            if (!execRes || !execRes.ok) {
              if (audio && typeof audio.playVillagerTrade === 'function') {
                try { audio.playVillagerTrade(false); } catch (_) {}
              }
              if (execRes && execRes.reason === 'inventory_full') self.showToast('Inventory full!');
              return;
            }
          } else {
            if (!creative && self._countPlayerItem(give.id) < give.count) {
              if (audio && typeof audio.playVillagerTrade === 'function') {
                try { audio.playVillagerTrade(false); } catch (_) {}
              }
              return;
            }
            var reward = makeItem(receive.id, receive.count, receive.enchants);
            if (!self._canFitFully(pSlots, 0, 36, reward)) {
              if (audio && typeof audio.playVillagerTrade === 'function') {
                try { audio.playVillagerTrade(false); } catch (_) {}
              }
              self.showToast('Inventory full!');
              return;
            }
            if (!creative) {
              if (!self._consumePlayerItem(give.id, give.count)) return;
            }
            self._insertIntoRange(pSlots, 0, 36, reward);
            trade.uses = (trade.uses || 0) + 1;
          }

          awardPlayerXP(curCtx, 3);
          if (audio && typeof audio.playVillagerTrade === 'function') {
            try { audio.playVillagerTrade(true); } catch (_) {}
          }
          if (MC.Advancements && typeof MC.Advancements.emit === 'function') {
            try { MC.Advancements.emit('trade'); } catch (_) {}
          }
          if (MC.Shop && typeof MC.Shop.recordEvent === 'function') {
            try { MC.Shop.recordEvent('trade', 1); } catch (_) {}
          }
          if (typeof self._activeVillagerTradeCb === 'function') {
            try { self._activeVillagerTradeCb(trade, { ok: true }); } catch (_) {}
          }
          if (self.cb && typeof self.cb.onTradeCompleted === 'function') {
            try { self.cb.onTradeCompleted(trade); } catch (_) {}
          }
          self._afterSlotMutation();
        });

        listEl.appendChild(row);
      })(trades[i]);
    }
  };

  UI.prototype._renderPlayerSlotSet = function (elArr, slots, selectedIdx) {
    if (!elArr) return;
    for (var i = 0; i < elArr.length; i++) {
      var el = elArr[i];
      if (!el) continue;
      this._renderSlotEl(el, slots ? slots[i] : null);
      if (i < 9) el.classList.toggle('active-hotbar', i === selectedIdx);
    }
  };

  UI.prototype._renderModalContents = function () {
    var ctx = this._getGameCtx();
    var player = ctx.player;
    var slots = this._getPlayerSlots();
    var selectedIdx = (player && player.inventory && player.inventory.selectedSlot != null)
      ? player.inventory.selectedSlot
      : ((player && player.inventory && player.inventory.selected != null)
        ? player.inventory.selected
        : (player && player.selectedSlot != null ? player.selectedSlot : 0));

    this._renderPlayerSlotSet(this.playerSlotEls, slots, selectedIdx);

    if (this.activeModal === 'creative') {
      this._renderPlayerSlotSet(this.creativeHotbarEls, slots, selectedIdx);
    } else if (this.activeModal === 'anvil') {
      this._renderPlayerSlotSet(this.anvilPlayerSlotEls, slots, selectedIdx);
      this._renderAnvilView();
    } else if (this.activeModal === 'brewing') {
      this._renderPlayerSlotSet(this.brewPlayerSlotEls, slots, selectedIdx);
      this.updateLiveBrewing();
    } else if (this.activeModal === 'inventory') {
      var armor = this._getPlayerArmor();
      var armorPts = getPlayerArmorPoints(player);
      if (this.armorSlotEls) {
        for (var aIdx = 0; aIdx < this.armorSlotEls.length; aIdx++) {
          var aItem = armor ? armor[aIdx] : null;
          this._renderSlotEl(this.armorSlotEls[aIdx], aItem);
          this.armorSlotEls[aIdx].classList.toggle('filled', !!(aItem && aItem.id && aItem.count > 0));
        }
      }
      if (this.el.invOffhandSlot) {
        var ohInv = player && player.inventory ? (typeof player.inventory.getOffhand === 'function' ? player.inventory.getOffhand() : player.inventory.offhand) : null;
        this._renderSlotEl(this.el.invOffhandSlot, ohInv);
        this.el.invOffhandSlot.classList.toggle('filled', !!(ohInv && ohInv.id && ohInv.count > 0));
      }
      if (this.el.invArmorBadge) {
        this.el.invArmorBadge.innerHTML = 'DEF: <span>' + armorPts + '/20</span>';
      }
      if (player && this.el.invPlayerSummary) {
        var hp = Math.ceil(player.health != null ? player.health : 20);
        var maxHp = player.maxHealth || 20;
        var hg = Math.ceil(player.hunger != null ? player.hunger : 20);
        var pMode = player.gameMode || player.mode || 'survival';
        var xpLvl = Math.max(0, Math.floor(player.xpLevel || 0));
        this.el.invPlayerSummary.innerHTML =
          '<div>Mode: <strong>' + escapeHtml(pMode) + '</strong></div>' +
          '<div>Health: <strong>' + hp + '/' + maxHp + '</strong> &middot; Armor: <strong>' + armorPts + '/20</strong></div>' +
          '<div>Hunger: <strong>' + hg + '/20</strong> &middot; XP Lvl: <strong>' + xpLvl + '</strong></div>' +
          '<div>Pos: <strong>' + Math.floor(player.x || 0) + ', ' + Math.floor(player.y || 0) + ', ' + Math.floor(player.z || 0) + '</strong></div>';
      }
      this._renderPaperdoll();
      for (var c2 = 0; c2 < 4; c2++) this._renderSlotEl(this.craft2Els[c2], this.craftGrid[c2]);
      this._renderSlotEl(this.el.craft2Out, this.craftOutput);
    } else if (this.activeModal === 'crafting') {
      for (var c3 = 0; c3 < 9; c3++) this._renderSlotEl(this.craft3Els[c3], this.craftGrid[c3]);
      this._renderSlotEl(this.el.craft3Out, this.craftOutput);
    } else if (this.activeModal === 'chest' || this.activeModal === 'ender_chest') {
      var beC = this._getBlockEntity();
      var slotCap = (this.activeModal === 'chest' && beC && Array.isArray(beC.slots) && beC.slots.length > 0 && beC.slots.length < 27)
        ? beC.slots.length
        : 27;
      for (var ch = 0; ch < 27; ch++) {
        var cEl = this.chestEls[ch];
        if (cEl) cEl.classList.toggle('hidden', ch >= slotCap);
        this._renderSlotEl(cEl, (ch < slotCap && beC && beC.slots) ? beC.slots[ch] : null);
      }
    } else if (this.activeModal === 'furnace') {
      this.updateLiveFurnace();
    } else if (this.activeModal === 'enchanting') {
      this._renderEnchantingView();
    } else if (this.activeModal === 'trading') {
      this._renderTradingView();
    } else if (this.activeModal === 'advancements') {
      this._renderAdvancementsView();
    } else if (this.activeModal === 'multiplayer') {
      this._renderMultiplayerView();
    }
    this._updateCursorEl();
  };

  UI.prototype.updateLiveFurnace = function () {
    if (this.screen !== 'modal' || this.activeModal !== 'furnace') return;
    var be = this._getBlockEntity();
    this._renderSlotEl(this.el.furnaceIn, be ? be.input : null);
    this._renderSlotEl(this.el.furnaceFuel, be ? be.fuel : null);
    this._renderSlotEl(this.el.furnaceOut, be ? be.output : null);

    var burnTime = (be && be.burnTime) || 0;
    var burnMax = (be && (be.burnMax || be.maxBurnTime)) || 0;
    var cookTime = (be && be.cookTime) || 0;
    var cookMax = (be && (be.cookMax || be.cookTimeTotal)) || 8;

    var burnPct = burnMax > 0 ? Math.max(0, Math.min(100, (burnTime / burnMax) * 100)) : 0;
    var cookPct = cookMax > 0 ? Math.max(0, Math.min(100, (cookTime / cookMax) * 100)) : 0;
    if (this.el.furnaceFlameFill) this.el.furnaceFlameFill.style.height = burnPct.toFixed(1) + '%';
    if (this.el.furnaceArrowFill) this.el.furnaceArrowFill.style.width = cookPct.toFixed(1) + '%';
  };

  // ==================== WAVE 2: ANVIL ====================
  UI.prototype._recomputeAnvil = function () {
    var renameText = this.el.anvilRename ? this.el.anvilRename.value : '';
    if (MC.Anvil && typeof MC.Anvil.computeResult === 'function') {
      var res = MC.Anvil.computeResult(this.anvilLeft, this.anvilRight, renameText);
      this.anvilResult = res && res.resultSlot ? res.resultSlot : null;
      this.anvilXpCost = (res && typeof res.xpCost === 'number') ? res.xpCost : 0;
      this.anvilCanApply = !!(res && res.canApply && this.anvilResult);
      return;
    }
    // Minimal fallback if MC.Anvil is not loaded
    if (!this.anvilLeft) {
      this.anvilResult = null;
      this.anvilXpCost = 0;
      this.anvilCanApply = false;
      return;
    }
    var trimmed = String(renameText || '').trim().slice(0, 28);
    var info = getItemInfo(this.anvilLeft.id);
    var baseName = info ? info.name : '';
    var curName = this.anvilLeft.customName || baseName;
    if (trimmed && trimmed !== curName) {
      var out = cloneItem(this.anvilLeft);
      out.customName = trimmed;
      this.anvilResult = out;
      this.anvilXpCost = 1;
      this.anvilCanApply = true;
    } else {
      this.anvilResult = null;
      this.anvilXpCost = 0;
      this.anvilCanApply = false;
    }
  };

  UI.prototype._renderAnvilView = function () {
    if (this.el.anvilLeft) {
      this._renderSlotEl(this.el.anvilLeft, this.anvilLeft);
      this.el.anvilLeft.classList.toggle('filled', !!(this.anvilLeft && this.anvilLeft.id));
    }
    if (this.el.anvilRight) {
      this._renderSlotEl(this.el.anvilRight, this.anvilRight);
      this.el.anvilRight.classList.toggle('filled', !!(this.anvilRight && this.anvilRight.id));
    }
    if (this.el.anvilOut) {
      this._renderSlotEl(this.el.anvilOut, this.anvilCanApply ? this.anvilResult : null);
    }
    if (this.el.anvilCost) {
      if (!this.anvilCanApply || !this.anvilResult) {
        this.el.anvilCost.classList.add('hidden');
        this.el.anvilCost.classList.remove('insufficient', 'too-expensive');
      } else {
        var ctx = this._getGameCtx();
        var player = ctx.player;
        var isCreative = player && (player.gameMode === 'creative' || player.mode === 'creative');
        var pLevel = (player && player.xpLevel != null) ? player.xpLevel : 0;
        var cost = this.anvilXpCost || 0;
        var canAfford = isCreative || pLevel >= cost;
        this.el.anvilCost.classList.remove('hidden');
        this.el.anvilCost.classList.toggle('insufficient', !canAfford);
        this.el.anvilCost.classList.toggle('too-expensive', !canAfford);
        this.el.anvilCost.textContent = isCreative
          ? 'Enchantment Cost: ' + cost + ' (Free in Creative)'
          : ('Enchantment Cost: ' + cost + ' Level' + (cost === 1 ? '' : 's') + (canAfford ? '' : ' (Have ' + pLevel + ')'));
      }
    }
  };

  // ==================== WAVE 2: BREWING STAND ====================
  UI.prototype.updateLiveBrewing = function () {
    if (this.screen !== 'modal' || this.activeModal !== 'brewing') return;
    var be = this._getBlockEntity();
    var fuelSlot = be ? (be.fuel || null) : null;
    var ingSlot = be ? (be.ingredient || null) : null;
    var bottles = (be && Array.isArray(be.bottles)) ? be.bottles : [null, null, null];

    if (this.el.brewingFuel) {
      this._renderSlotEl(this.el.brewingFuel, fuelSlot);
      this.el.brewingFuel.classList.toggle('filled', !!(fuelSlot && fuelSlot.id));
    }
    if (this.el.brewingIng) {
      this._renderSlotEl(this.el.brewingIng, ingSlot);
      this.el.brewingIng.classList.toggle('filled', !!(ingSlot && ingSlot.id));
    }
    var bottleEls = [this.el.brewingBottle0, this.el.brewingBottle1, this.el.brewingBottle2];
    for (var i = 0; i < 3; i++) {
      if (bottleEls[i]) {
        this._renderSlotEl(bottleEls[i], bottles[i] || null);
        bottleEls[i].classList.toggle('filled', !!(bottles[i] && bottles[i].id));
      }
    }

    var maxFuel = (MC.Brewing && MC.Brewing.FUEL_CHARGES_PER_POWDER) || 20;
    var maxBrew = (MC.Brewing && MC.Brewing.BREW_TIME) || 10.0;
    var fuelCharges = (be && typeof be.fuelCharges === 'number') ? be.fuelCharges : 0;
    var progress = (be && typeof be.progress === 'number') ? be.progress : 0;

    var fuelPct = Math.max(0, Math.min(100, (fuelCharges / maxFuel) * 100));
    var brewPct = Math.max(0, Math.min(100, (progress / maxBrew) * 100));
    if (this.el.brewingFuelBar) this.el.brewingFuelBar.style.width = fuelPct.toFixed(1) + '%';
    if (this.el.brewingProgressBar) this.el.brewingProgressBar.style.height = brewPct.toFixed(1) + '%';
  };

  // ==================== WAVE 2: SIGN EDITOR ====================
  UI.prototype._saveSignEditor = function () {
    var pos = this.activeBlockPos;
    var lines = [
      this.el.signLine0 ? this.el.signLine0.value.slice(0, 16) : '',
      this.el.signLine1 ? this.el.signLine1.value.slice(0, 16) : '',
      this.el.signLine2 ? this.el.signLine2.value.slice(0, 16) : '',
      this.el.signLine3 ? this.el.signLine3.value.slice(0, 16) : ''
    ];
    if (pos) {
      var ctx = this._getGameCtx();
      var world = ctx.world;
      if (world) {
        var existing = (typeof world.getBlockEntity === 'function')
          ? world.getBlockEntity(pos[0], pos[1], pos[2])
          : null;
        var be = existing ? Object.assign({}, existing, { type: 'sign', lines: lines }) : { type: 'sign', lines: lines };
        if (typeof world.setBlockEntity === 'function') {
          world.setBlockEntity(pos[0], pos[1], pos[2], be);
        } else if (world.blockEntities) {
          var key = pos[0] + ',' + pos[1] + ',' + pos[2];
          if (typeof world.blockEntities.set === 'function') world.blockEntities.set(key, be);
          else world.blockEntities[key] = be;
        }
        if (typeof world.markChunkDirtyAt === 'function') {
          try { world.markChunkDirtyAt(pos[0], pos[1], pos[2]); } catch (_) {}
        } else if (typeof world.markChunkDirty === 'function') {
          try { world.markChunkDirty(Math.floor(pos[0] / 16), Math.floor(pos[2] / 16)); } catch (_) {}
        }
      }
      if (ctx.renderer && typeof ctx.renderer.refreshSignLabels === 'function') {
        try { ctx.renderer.refreshSignLabels(); } catch (_) {}
      }
    }
    this.showToast('Sign updated');
    this.closeModal();
  };

  // ==================== WAVE 2: 7-TAB CREATIVE ITEM PICKER ====================
  UI.prototype._getCreativeTabs = function () {
    if (Array.isArray(MC.CREATIVE_TABS) && MC.CREATIVE_TABS.length > 0) {
      return MC.CREATIVE_TABS;
    }
    return CREATIVE_TAB_DEFS;
  };

  UI.prototype._getCreativeItemsForTab = function (tabId) {
    if (MC.CREATIVE_TABS && !Array.isArray(MC.CREATIVE_TABS) && tabId && Array.isArray(MC.CREATIVE_TABS[tabId]) && MC.CREATIVE_TABS[tabId].length > 0) {
      return MC.CREATIVE_TABS[tabId];
    }
    var allIds = collectAllItemIds();
    if (!tabId || tabId === 'search' || tabId === 'all') return allIds;

    var tabs = this._getCreativeTabs();
    for (var t = 0; t < tabs.length; t++) {
      var tab = tabs[t];
      var tId = tab && (tab.id || tab.key);
      if (tab && tId === tabId) {
        if (Array.isArray(tab.items) && tab.items.length > 0) return tab.items;
        if (typeof tab.filter === 'function') {
          var filtered = [];
          for (var i = 0; i < allIds.length; i++) {
            var info = getItemInfo(allIds[i]);
            if (info && tab.filter(allIds[i], info)) filtered.push(allIds[i]);
          }
          if (filtered.length > 0) return filtered;
        }
      }
    }

    // Category-based fallback filter across item registry
    var out = [];
    for (var j = 0; j < allIds.length; j++) {
      var id = allIds[j];
      var inf = getItemInfo(id);
      if (!inf) continue;
      var cat = String(inf.creativeTab || inf.category || '').toLowerCase();
      var isBlk = isBlockId(id);
      if (tabId === 'building') {
        if (cat === 'building' || (isBlk && !inf.isRedstone && !inf.isDecoration && !inf.isPlant)) out.push(id);
      } else if (tabId === 'decoration') {
        if (cat === 'decoration' || cat === 'decor' || inf.isDecoration || inf.isPlant || inf.light > 0) out.push(id);
      } else if (tabId === 'redstone') {
        if (cat === 'redstone' || inf.isRedstone || inf.name.toLowerCase().indexOf('redstone') !== -1 || inf.name.toLowerCase().indexOf('rail') !== -1 || inf.name.toLowerCase().indexOf('piston') !== -1 || inf.name.toLowerCase().indexOf('lever') !== -1 || inf.name.toLowerCase().indexOf('button') !== -1 || inf.name.toLowerCase().indexOf('plate') !== -1) out.push(id);
      } else if (tabId === 'combat') {
        if (cat === 'combat' || cat === 'tools' || cat === 'tool' || cat === 'weapon' || cat === 'armor' || inf.damage > 1 || inf.defense > 0 || inf.toolType) out.push(id);
      } else if (tabId === 'food') {
        if (cat === 'food' || cat === 'potion' || cat === 'brewing' || inf.food > 0 || inf.potionEffect || inf.category === 'potion') out.push(id);
      } else if (tabId === 'materials') {
        if (cat === 'materials' || cat === 'material' || cat === 'misc' || (!isBlk && !(inf.damage > 1) && !(inf.defense > 0) && !(inf.food > 0) && !inf.potionEffect && !inf.toolType)) out.push(id);
      } else {
        out.push(id);
      }
    }
    return out.length > 0 ? out : allIds;
  };

  UI.prototype._renderCreativeTabs = function () {
    var container = this.el.creativeTabs;
    if (!container) return;
    var tabs = this._getCreativeTabs();
    container.innerHTML = '';
    var self = this;

    for (var i = 0; i < tabs.length; i++) {
      (function (tab) {
        var btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'creative-tab' + (self.creativeTab === tab.id ? ' active' : '');
        btn.title = tab.label || tab.name || tab.id;
        var iconId = tab.icon || tab.iconId || 1;
        var shortLbl = tab.shortLabel || tab.label || tab.name || tab.id;
        btn.innerHTML = self._renderItemHTML(makeItem(iconId, 1)) + '<span>' + escapeHtml(shortLbl) + '</span>';
        btn.addEventListener('click', function () {
          self._playClick();
          self.creativeTab = tab.id;
          self._renderCreativeTabs();
          self._renderCreativeGrid();
          if (tab.id === 'search' && self.el.creativeSearch && typeof self.el.creativeSearch.focus === 'function') {
            self.el.creativeSearch.focus();
          }
        });
        container.appendChild(btn);
      })(tabs[i]);
    }
  };

  UI.prototype._renderCreativeGrid = function () {
    if (!this.el.creativeGrid) return;
    var query = (this.el.creativeSearch && this.el.creativeSearch.value ? this.el.creativeSearch.value : '').trim().toLowerCase();
    // Typing in search searches across ALL items regardless of active tab
    var ids = query ? collectAllItemIds() : this._getCreativeItemsForTab(this.creativeTab);
    this.el.creativeGrid.innerHTML = '';
    var self = this;

    for (var i = 0; i < ids.length; i++) {
      var id = ids[i];
      var info = getItemInfo(id);
      if (!info) continue;
      if (query && info.name.toLowerCase().indexOf(query) === -1 && String(id) !== query) continue;

      (function (itemId) {
        var item = makeItem(itemId, 1);
        var slot = document.createElement('div');
        slot.className = 'inv-slot';
        slot.innerHTML = self._renderItemHTML(item);
        slot.addEventListener('contextmenu', function (e) { e.preventDefault(); });
        slot.addEventListener('mousedown', function (e) {
          e.preventDefault();
          e.stopPropagation();
          self._playClick();
          var stackCount = maxStackOf(itemId);
          if (e.shiftKey) {
            var pSlots = self._getPlayerSlots();
            self._insertIntoRange(pSlots, 0, 36, makeItem(itemId, stackCount));
          } else if (self.cursorItem && self.cursorItem.id !== itemId) {
            self.cursorItem = null;
          } else {
            self.cursorItem = makeItem(itemId, e.button === 2 ? 1 : stackCount);
          }
          self._afterSlotMutation();
        });
        slot.addEventListener('mouseenter', function () { self._showTooltip(item); });
        slot.addEventListener('mouseleave', function () { self._hideTooltip(); });
        self.el.creativeGrid.appendChild(slot);
      })(id);
    }
  };

  // ==================== WAVE 2: ADVANCEMENTS SCREEN ====================
  UI.prototype._renderAdvancementsView = function () {
    var tabsEl = this.el.advTabs;
    var gridEl = this.el.advGrid;
    var progEl = this.el.advProgressLabel;
    var advApi = MC.Advancements;
    var list = (advApi && Array.isArray(advApi.LIST)) ? advApi.LIST : [];
    var prog = (advApi && typeof advApi.getProgress === 'function')
      ? advApi.getProgress()
      : { unlocked: 0, total: list.length };

    if (progEl) {
      progEl.textContent = prog.unlocked + ' / ' + prog.total + ' Unlocked';
    }

    var tabDefs = [
      { id: 'story', label: 'Story' },
      { id: 'nether', label: 'Nether' },
      { id: 'end', label: 'The End' },
      { id: 'adventure', label: 'Adventure' },
      { id: 'husbandry', label: 'Husbandry' }
    ];

    var self = this;
    if (tabsEl) {
      tabsEl.innerHTML = '';
      for (var t = 0; t < tabDefs.length; t++) {
        (function (td) {
          var tabTotal = 0, tabDone = 0;
          for (var k = 0; k < list.length; k++) {
            if (list[k] && list[k].tab === td.id) {
              tabTotal++;
              if (advApi && typeof advApi.isUnlocked === 'function' && advApi.isUnlocked(list[k].id)) {
                tabDone++;
              }
            }
          }
          var btn = document.createElement('button');
          btn.type = 'button';
          btn.className = 'adv-tab' + (self.advancementsTab === td.id ? ' active' : '');
          btn.textContent = td.label + ' (' + tabDone + '/' + tabTotal + ')';
          btn.addEventListener('click', function () {
            self._playClick();
            self.advancementsTab = td.id;
            self._renderAdvancementsView();
          });
          tabsEl.appendChild(btn);
        })(tabDefs[t]);
      }
    }

    if (!gridEl) return;
    gridEl.innerHTML = '';

    var filtered = [];
    for (var i = 0; i < list.length; i++) {
      if (list[i] && list[i].tab === this.advancementsTab) filtered.push(list[i]);
    }
    if (filtered.length === 0) {
      gridEl.innerHTML = '<div style="padding:16px;text-align:center;color:#cbd5e1;font-size:12px;">No advancements in this tab.</div>';
      return;
    }

    for (var j = 0; j < filtered.length; j++) {
      var adv = filtered[j];
      var unlocked = !!(advApi && typeof advApi.isUnlocked === 'function' && advApi.isUnlocked(adv.id));
      var isChallenge = adv.frame === 'challenge';
      var card = document.createElement('div');
      card.className = 'adv-card ' + (unlocked ? 'unlocked' : 'locked') + (isChallenge ? ' challenge' : '');
      var iconItem = makeItem(adv.iconId || 1, 1);
      card.innerHTML =
        '<div class="adv-card-icon">' + this._renderItemHTML(iconItem) + '</div>' +
        '<div class="adv-card-body">' +
          '<div class="adv-card-title">' + escapeHtml(adv.title || adv.id) + '</div>' +
          '<div class="adv-card-desc">' + escapeHtml(adv.desc || '') + '</div>' +
          '<div class="adv-card-status">' + (unlocked ? (isChallenge ? 'Challenge Complete' : 'Unlocked') : (isChallenge ? 'Challenge \u00B7 Locked' : 'Locked')) + '</div>' +
        '</div>';
      gridEl.appendChild(card);
    }
  };

  // ==================== WAVE 2: MULTIPLAYER VIEW ====================
  UI.prototype._renderMultiplayerView = function () {
    var statusEl = this.el.mpStatusBox;
    var discBtn = this.el.mpDisconnectBtn;
    var mp = MC.Multiplayer;
    var st = (mp && typeof mp.getStatus === 'function') ? mp.getStatus() : { connected: false, mode: 'offline', room: '', peers: [] };
    var peers = (mp && typeof mp.getPeerList === 'function')
      ? mp.getPeerList()
      : ((mp && typeof mp.getPeers === 'function') ? mp.getPeers() : (st.players || st.peers || []));
    var isOffline = !st.connected && (!st.mode || st.mode === 'none' || st.mode === 'offline');

    if (discBtn) {
      discBtn.disabled = isOffline;
    }

    if (!statusEl) return;
    statusEl.classList.toggle('connected', !!st.connected);

    if (isOffline) {
      statusEl.innerHTML = 'Status: <strong>Offline (Singleplayer)</strong>';
      return;
    }

    var modeLabel = st.mode === 'webrtc' ? 'P2P WebRTC' : ((st.mode === 'broadcast' || st.mode === 'local') ? 'Local BroadcastChannel' : String(st.mode || 'Online'));
    var roleLabel = st.isHost ? 'Host' : 'Guest';
    var roomLabel = st.roomCode || st.roomName || st.room || '';
    var roomText = roomLabel ? (' &middot; Room: <strong>' + escapeHtml(roomLabel) + '</strong>') : '';
    var peerHtml = '';
    if (peers && peers.length > 0) {
      var names = [];
      for (var i = 0; i < peers.length; i++) {
        var p = peers[i];
        names.push(escapeHtml((p && p.name) || ('Peer ' + (i + 1))));
      }
      peerHtml = '<div style="margin-top:4px;">Connected Peers (' + peers.length + '): <strong>' + names.join(', ') + '</strong></div>';
    } else {
      peerHtml = '<div style="margin-top:4px;opacity:0.85;">Waiting for remote players to join...</div>';
    }

    statusEl.innerHTML =
      'Status: <strong>' + (st.connected ? 'Connected' : 'Ready') + '</strong> (' + escapeHtml(modeLabel) + ' &middot; ' + roleLabel + ')' +
      roomText +
      peerHtml;
  };

  // ==================== RECIPE BOOK ====================
  UI.prototype._canCraftRecipe = function (recipe) {
    if (!recipe || !recipe.result) return false;
    if (this.craftSize < 3 && recipe.needsTable) return false;

    var pool = {};
    var pSlots = this._getPlayerSlots() || [];
    for (var i = 0; i < pSlots.length; i++) {
      if (pSlots[i] && pSlots[i].count > 0) {
        pool[pSlots[i].id] = (pool[pSlots[i].id] || 0) + pSlots[i].count;
      }
    }
    for (var j = 0; j < this.craftGrid.length; j++) {
      if (this.craftGrid[j] && this.craftGrid[j].count > 0) {
        pool[this.craftGrid[j].id] = (pool[this.craftGrid[j].id] || 0) + this.craftGrid[j].count;
      }
    }

    var reqs = getRecipeIngredientList(recipe);
    for (var r = 0; r < reqs.length; r++) {
      var req = reqs[r];
      var candidates = Array.isArray(req) ? req : [req];
      var taken = false;
      for (var c = 0; c < candidates.length; c++) {
        var cid = candidates[c];
        if (pool[cid] && pool[cid] > 0) {
          pool[cid]--;
          taken = true;
          break;
        }
      }
      if (!taken) return false;
    }
    return true;
  };

  UI.prototype._fillRecipeIntoGrid = function (recipe, immediateCraft) {
    if (!this._canCraftRecipe(recipe)) return;
    // Return current grid items to player inventory first so we pull cleanly
    var pSlots = this._getPlayerSlots();
    if (!pSlots) return;
    for (var g = 0; g < this.craftGrid.length; g++) {
      if (this.craftGrid[g]) {
        this._insertIntoRange(pSlots, 0, 36, this.craftGrid[g]);
        this.craftGrid[g] = null;
      }
    }

    function takeOneFromInventory(req) {
      var candidates = Array.isArray(req) ? req : [req];
      for (var c = 0; c < candidates.length; c++) {
        var cid = candidates[c];
        for (var s = 0; s < pSlots.length; s++) {
          if (pSlots[s] && pSlots[s].id === cid && pSlots[s].count > 0) {
            pSlots[s].count--;
            if (pSlots[s].count <= 0) pSlots[s] = null;
            return makeItem(cid, 1);
          }
        }
      }
      return null;
    }

    var size = this.craftSize;
    if (recipe.pattern && recipe.key) {
      for (var r = 0; r < recipe.pattern.length; r++) {
        var row = recipe.pattern[r];
        for (var c = 0; c < row.length; c++) {
          var ch = row[c];
          if (ch !== ' ' && recipe.key[ch] != null) {
            this.craftGrid[r * size + c] = takeOneFromInventory(recipe.key[ch]);
          }
        }
      }
    } else if (recipe.ingredients) {
      for (var k = 0; k < recipe.ingredients.length; k++) {
        this.craftGrid[k] = takeOneFromInventory(recipe.ingredients[k]);
      }
    }

    this._recomputeCraftOutput();

    if (immediateCraft && this.craftOutput && this._canFitFully(pSlots, 0, 36, this.craftOutput)) {
      this._insertIntoRange(pSlots, 0, 36, cloneItem(this.craftOutput));
      this._consumeCraftIngredients();
    }
    this._afterSlotMutation();
  };

  UI.prototype._renderRecipeBook = function () {
    if (MC.RecipeBook && typeof MC.RecipeBook.refresh === 'function' && this.el.mcRbHost && !this.el.mcRbHost.classList.contains('hidden')) {
      MC.RecipeBook.refresh(this._buildRecipeBookContext());
      return;
    }
    var listEl = this.el.recipeList;
    if (!listEl) return;
    listEl.innerHTML = '';
    var recipes = MC.RECIPES || [];
    var query = (this.el.recipeSearch.value || '').trim().toLowerCase();
    var self = this;

    var entries = [];
    var seenBaseIds = Object.create(null);
    for (var i = 0; i < recipes.length; i++) {
      var rec = recipes[i];
      if (!rec || !rec.result) continue;
      if (typeof rec.id === 'string' && rec.id.slice(-7) === '_mirror' && seenBaseIds[rec.id.slice(0, -7)]) continue;
      if (this.craftSize < 3 && rec.needsTable) continue;
      var info = getItemInfo(rec.result.id);
      var name = info ? info.name : ('#' + rec.result.id);
      if (query && name.toLowerCase().indexOf(query) === -1) continue;
      var craftable = this._canCraftRecipe(rec);
      if (this.recipeCraftableOnly && !craftable) continue;
      if (rec.id) seenBaseIds[rec.id] = true;
      entries.push({ rec: rec, info: info, name: name, craftable: craftable });
    }

    // Show craftable recipes at the top
    entries.sort(function (a, b) {
      if (a.craftable !== b.craftable) return a.craftable ? -1 : 1;
      return a.name.localeCompare(b.name);
    });

    if (entries.length === 0) {
      listEl.innerHTML = '<div style="padding:12px;font-size:11px;color:#262626;text-align:center;">No matching recipes</div>';
      return;
    }

    for (var j = 0; j < entries.length; j++) {
      (function (entry) {
        var btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'recipe-row ' + (entry.craftable ? 'craftable' : 'locked');
        var previewItem = makeItem(entry.rec.result.id, entry.rec.result.count);
        var reqSummary = summarizeRecipeIngredients(entry.rec);
        btn.innerHTML =
          self._renderItemHTML(previewItem) +
          '<div class="recipe-info">' +
            '<div class="recipe-name">' + escapeHtml(entry.name) + (entry.rec.result.count > 1 ? ' x' + entry.rec.result.count : '') + '</div>' +
            '<div class="recipe-reqs">' + escapeHtml(reqSummary) + '</div>' +
          '</div>';
        btn.title = entry.craftable ? 'Click to fill grid (Shift+Click to craft instantly)' : 'Missing ingredients: ' + reqSummary;
        btn.addEventListener('click', function (e) {
          self._playClick();
          self._fillRecipeIntoGrid(entry.rec, e.shiftKey);
        });
        listEl.appendChild(btn);
      })(entries[j]);
    }
  };

  // ==================== HUD LIVE UPDATE ====================
  UI.prototype.markInventoryDirty = function () {
    this._invDirty = true;
    this._lastHotbarSig = '';
  };

  UI.prototype.showItemToast = function (name, enchList, isCustomName) {
    if (!this.el.itemToast) return;
    if (!name) {
      this.el.itemToast.classList.remove('visible');
      this.el.itemToast.classList.remove('enchanted-name');
      return;
    }
    var hasE = Array.isArray(enchList) && enchList.length > 0;
    this.el.itemToast.classList.toggle('enchanted-name', hasE);
    var safeName = isCustomName ? ('<em>' + escapeHtml(name) + '</em>') : escapeHtml(name);
    if (hasE) {
      this.el.itemToast.innerHTML = safeName + '<span class="toast-ench">' + escapeHtml(enchList.join(', ')) + '</span>';
    } else if (isCustomName) {
      this.el.itemToast.innerHTML = safeName;
    } else {
      this.el.itemToast.textContent = name;
    }
    this.el.itemToast.classList.add('visible');
    if (this._itemToastTimer) clearTimeout(this._itemToastTimer);
    var self = this;
    this._itemToastTimer = setTimeout(function () {
      if (self.el.itemToast) self.el.itemToast.classList.remove('visible');
    }, 2200);
  };

  UI.prototype.showCameraToast = function (cameraMode) {
    var idx = ((cameraMode | 0) % 3 + 3) % 3;
    var label = CAMERA_MODE_LABELS[idx] || 'First-Person';
    this._lastCameraMode = idx;
    this.showToast('Camera: ' + label);
  };

  UI.prototype.showActionbar = function (text, rainbow) {
    if (!this.el.actionbarHud) return;
    if (!text) {
      this.el.actionbarHud.classList.remove('visible', 'rainbow');
      return;
    }
    this.el.actionbarHud.textContent = String(text);
    this.el.actionbarHud.classList.toggle('rainbow', !!rainbow);
    this.el.actionbarHud.classList.add('visible');
    if (this._actionbarTimer) clearTimeout(this._actionbarTimer);
    var self = this;
    this._actionbarTimer = setTimeout(function () {
      if (self.el.actionbarHud) {
        self.el.actionbarHud.classList.remove('visible', 'rainbow');
      }
    }, 3800);
  };

  UI.prototype.updateBossBar = function (boss) {
    if (!this.el.bossBar) return;
    var active = !!(boss && boss.hp > 0);
    if (typeof document !== 'undefined' && document.body && document.body.classList) {
      document.body.classList.toggle('ov-boss-active', active);
    }
    if (active) {
      var bType = String(boss.type || '').toLowerCase();
      var bName = boss.name || (bType === 'wither' ? 'Wither' : (bType === 'warden' ? 'Warden' : 'Ender Dragon'));
      var isWither = bType === 'wither' || bName.toLowerCase().indexOf('wither') !== -1;
      var isWarden = bType === 'warden' || bName.toLowerCase().indexOf('warden') !== -1;
      var maxHp = boss.maxHp || (isWarden ? 500 : (isWither ? 300 : 200));
      this.el.bossBar.classList.remove('hidden');
      this.el.bossBar.classList.toggle('wither-boss', isWither);
      this.el.bossBar.classList.toggle('warden-boss', isWarden);
      if (this.el.bossBarName) this.el.bossBarName.textContent = bName;
      if (this.el.bossBarFill) {
        var bossPct = Math.max(0, Math.min(100, (boss.hp / maxHp) * 100));
        this.el.bossBarFill.style.width = bossPct.toFixed(1) + '%';
      }
    } else {
      this.el.bossBar.classList.add('hidden');
      this.el.bossBar.classList.remove('wither-boss', 'warden-boss');
    }
  };

  UI.prototype.updateStatusEffects = function (player) {
    var hud = this.el.statusEffectsHud;
    if (!hud) return;
    var active = [];
    if (player) {
      var raw = null;
      if (typeof player.getEffects === 'function') {
        raw = player.getEffects();
      } else if (player.effects) {
        raw = player.effects;
      }
      if (Array.isArray(raw)) {
        for (var i = 0; i < raw.length; i++) {
          var e = raw[i];
          if (!e) continue;
          var rem = e.remaining != null ? e.remaining : (e.duration != null ? e.duration : 0);
          var eAmp = e.amplifier != null ? e.amplifier : (e.amp != null ? e.amp : 1);
          if (rem > 0) active.push({ id: e.id || e.type || e.name, remaining: rem, amp: Math.max(1, Math.floor(eAmp)) });
        }
      } else if (raw && typeof raw.forEach === 'function') {
        raw.forEach(function (val, key) {
          if (!val) return;
          var rem = val.remaining != null ? val.remaining : (val.duration != null ? val.duration : 0);
          var eAmp = val.amplifier != null ? val.amplifier : (val.amp != null ? val.amp : 1);
          if (rem > 0) active.push({ id: val.id || key, remaining: rem, amp: Math.max(1, Math.floor(eAmp)) });
        });
      } else if (raw && typeof raw === 'object') {
        var keys = Object.keys(raw);
        for (var k = 0; k < keys.length; k++) {
          var ek = keys[k];
          var ev = raw[ek];
          if (!ev) continue;
          var erem = ev.remaining != null ? ev.remaining : (ev.duration != null ? ev.duration : 0);
          var eAmp = ev.amplifier != null ? ev.amplifier : (ev.amp != null ? ev.amp : 1);
          if (erem > 0) active.push({ id: ev.id || ek, remaining: erem, amp: Math.max(1, Math.floor(eAmp)) });
        }
      }
    }

    var sig = '';
    for (var s = 0; s < active.length; s++) {
      sig += active[s].id + ':' + active[s].amp + ':' + Math.ceil(active[s].remaining) + '|';
    }
    if (sig === this._lastEffectsSig) return;
    this._lastEffectsSig = sig;

    if (active.length === 0) {
      hud.innerHTML = '';
      return;
    }

    var html = '';
    for (var j = 0; j < active.length; j++) {
      var ef = active[j];
      var keyId = String(ef.id || '').toLowerCase();
      var meta = EFFECT_META[keyId] || { name: keyId.replace(/_/g, ' '), glyph: '*', color: '#64748b' };
      var isNeg = keyId === 'wither' || keyId === 'poison' || keyId === 'slowness' || keyId === 'weakness';
      var isExpiring = ef.remaining < 10;
      var levelStr = ' ' + toRoman(ef.amp || 1);
      var cls = 'status-effect-pill' + (isNeg ? ' negative' : '') + (isExpiring ? ' expiring' : '');
      html +=
        '<div class="' + cls + '">' +
          '<div class="effect-icon" style="background:' + meta.color + ';">' + escapeHtml(meta.glyph) + '</div>' +
          '<div class="effect-meta">' +
            '<span class="effect-name">' + escapeHtml(meta.name + levelStr) + '</span>' +
            '<span class="effect-timer">' + escapeHtml(formatDurationMSS(ef.remaining)) + '</span>' +
          '</div>' +
        '</div>';
    }
    hud.innerHTML = html;
  };

  UI.prototype.tickToasts = function (dt) {
    this._toastTickedByCaller = true;
    var container = this.el.advToastContainer;
    if (!container || typeof document === 'undefined') return;
    if (!this._advStandaloneDisabled && MC.Advancements && typeof MC.Advancements.configure === 'function') {
      this._advStandaloneDisabled = true;
      try { MC.Advancements.configure({ standaloneToasts: false }); } catch (_) {}
    }
    var step = (typeof dt === 'number' && isFinite(dt) && dt > 0) ? Math.min(dt, 0.25) : 0.016;

    // Pop new advancement toasts (up to 3 visible concurrently, deduplicated by id)
    if (MC.Advancements && typeof MC.Advancements.popToast === 'function') {
      while (this._activeToasts.length < 3) {
        var next = MC.Advancements.popToast();
        if (!next) break;
        var nextKey = String(next.id || next.title || '');
        var dup = false;
        for (var d = 0; d < this._activeToasts.length; d++) {
          if (this._activeToasts[d].key && this._activeToasts[d].key === nextKey) {
            dup = true;
            break;
          }
        }
        if (dup) continue;
        var isChallenge = next.frame === 'challenge';
        var isGoal = next.frame === 'goal';
        var card = document.createElement('div');
        card.className = 'adv-toast' + (isChallenge ? ' adv-toast-challenge' : (isGoal ? ' adv-toast-goal' : ''));
        var iconItem = makeItem(next.iconId || next.iconItem || 1, 1);
        var hdr = isChallenge ? 'Challenge Complete!' : (isGoal ? 'Goal Reached!' : 'Advancement Made!');
        var xpHtml = (next.xpReward && next.xpReward > 0) ? ('<div class="adv-toast-xp">+' + next.xpReward + ' XP</div>') : '';
        card.innerHTML =
          '<div class="adv-toast-icon">' + this._renderItemHTML(iconItem) + '</div>' +
          '<div class="adv-toast-body">' +
            '<div class="adv-toast-header">' + hdr + '</div>' +
            '<div class="adv-toast-title">' + escapeHtml(next.title || next.id || 'Advancement') + '</div>' +
            xpHtml +
          '</div>';
        container.appendChild(card);
        this._activeToasts.push({ el: card, key: nextKey, age: 0, leaving: false });
      }
    }

    // Advance lifetimes & animate exit
    for (var i = this._activeToasts.length - 1; i >= 0; i--) {
      var t = this._activeToasts[i];
      t.age += step;
      if (!t.leaving && t.age >= 4.2) {
        t.leaving = true;
        t.el.classList.add('leaving');
      }
      if (t.age >= 4.55) {
        if (t.el.parentNode) t.el.parentNode.removeChild(t.el);
        this._activeToasts.splice(i, 1);
      }
    }
    if (document.body && document.body.classList) {
      document.body.classList.toggle('ov-adv-toast-active', this._activeToasts.length > 0);
    }
  };

  UI.prototype._renderHeartsBar = function (hp, flashType, withered) {
    if (!this.el.heartsBar) return;
    var hHtml = '';
    for (var i = 0; i < 10; i++) {
      var v = hp - i * 2;
      hHtml += svgHeart(v >= 2 ? 'full' : (v === 1 ? 'half' : 'empty'), flashType, withered);
    }
    this.el.heartsBar.innerHTML = hHtml;
    this.el.heartsBar.classList.toggle('low-health', hp > 0 && hp <= 4);
  };

  UI.prototype.updateHUD = function (dt, data) {
    if (!data) return;
    if (MC.Replays && typeof MC.Replays.isPlaying === 'function' && MC.Replays.isPlaying()) return;
    this._uiTime += (dt || 0);

    // Environmental, Portal, Sleep & Damage Overlays
    var uw = data.underwater || 0;
    if (this.el.underwater) this.el.underwater.classList.toggle('active', uw === 1);
    if (this.el.lava) this.el.lava.classList.toggle('active', uw === 2);

    var dmgAlpha = Math.max(0, Math.min(1, data.damageFlash || 0));
    if (this.el.damage) this.el.damage.style.opacity = dmgAlpha > 0.01 ? dmgAlpha.toFixed(2) : '0';

    if (this.el.crosshairCooldown && this.el.crosshairCooldownFill) {
      var atkCharge = typeof data.attackCharge === 'number' ? Math.max(0, Math.min(1, data.attackCharge)) : 1.0;
      var showAtkBar = this.screen === 'playing' && atkCharge < 0.999;
      this.el.crosshairCooldown.classList.toggle('visible', showAtkBar);
      if (showAtkBar) {
        this.el.crosshairCooldownFill.style.width = Math.round(atkCharge * 100) + '%';
      }
    }

    if (this.screen === 'modal' && this.activeModal === 'inventory' && this.el.invArmorBadge) {
      var liveArmorPts = (typeof data.armor === 'number') ? Math.max(0, Math.min(20, Math.round(data.armor))) : getPlayerArmorPoints(this._getGameCtx().player);
      var desiredDef = 'DEF: <span>' + liveArmorPts + '/20</span>';
      if (this.el.invArmorBadge.innerHTML !== desiredDef) {
        this.el.invArmorBadge.innerHTML = desiredDef;
        if (this.el.invPlayerSummary) this._renderModalContents();
      }
    }

    if (this.el.portal) {
      var pAlpha = Math.max(0, Math.min(1, data.portalAlpha || 0));
      this.el.portal.style.opacity = pAlpha > 0.01 ? pAlpha.toFixed(2) : '0';
    }

    if (this.el.sleep) {
      var sAlpha = Math.max(0, Math.min(1, data.sleepAlpha || 0));
      this.el.sleep.classList.toggle('hidden', sAlpha <= 0.005);
      this.el.sleep.style.opacity = sAlpha > 0.005 ? sAlpha.toFixed(2) : '0';
    }

    if (this.el.bowReticle) {
      var bowC = Math.max(0, Math.min(1, data.bowCharge || 0));
      var showBow = this.screen === 'playing' && bowC > 0.01;
      this.el.bowReticle.classList.toggle('visible', showBow);
      if (showBow) {
        var circ = 113.1;
        if (this.el.bowReticleArc) {
          this.el.bowReticleArc.setAttribute('stroke-dashoffset', (circ * (1 - bowC)).toFixed(1));
          this.el.bowReticleArc.setAttribute('stroke', bowC >= 0.95 ? '#80ff20' : '#fde047');
        }
        var pull = Math.round(bowC * 6);
        if (this.el.bowTickT) {
          this.el.bowTickT.setAttribute('y1', String(2 + pull));
          this.el.bowTickT.setAttribute('y2', String(8 + pull));
        }
        if (this.el.bowTickB) {
          this.el.bowTickB.setAttribute('y1', String(44 - pull));
          this.el.bowTickB.setAttribute('y2', String(50 - pull));
        }
        if (this.el.bowTickL) {
          this.el.bowTickL.setAttribute('x1', String(2 + pull));
          this.el.bowTickL.setAttribute('x2', String(8 + pull));
        }
        if (this.el.bowTickR) {
          this.el.bowTickR.setAttribute('x1', String(44 - pull));
          this.el.bowTickR.setAttribute('x2', String(50 - pull));
        }
      }
    }

    if (this.screen === 'title') return;

    var ctx = this._getGameCtx();

    // Advancement Toasts (only tick here if caller did not already call tickToasts this frame)
    if (!this._toastTickedByCaller) {
      this.tickToasts(dt);
    }
    this._toastTickedByCaller = false;

    // Status Effects HUD
    if (ctx.player) {
      this.updateStatusEffects(ctx.player);
    }

    // Camera Mode Toast Detection
    var camMode = data.cameraMode != null
      ? (data.cameraMode | 0)
      : ((ctx.player && ctx.player.cameraMode != null) ? (ctx.player.cameraMode | 0) : 0);
    if (this._lastCameraMode === -1) {
      this._lastCameraMode = camMode;
    } else if (camMode !== this._lastCameraMode) {
      this.showCameraToast(camMode);
    }

    // Boss Health Bar (Ender Dragon, Wither & Warden — synced for multiplayer guests)
    if (this.el.bossBar) {
      var boss = (MC.MPEntitiesPvP && typeof MC.MPEntitiesPvP.isGuestManaged === 'function' && MC.MPEntitiesPvP.isGuestManaged())
        ? MC.MPEntitiesPvP.getSyncedBossInfo(ctx.entities, ctx.player)
        : (data.boss !== undefined
          ? data.boss
          : (ctx.entities && typeof ctx.entities.getActiveBoss === 'function' ? ctx.entities.getActiveBoss() : null));
      this.updateBossBar(boss);
    }

    // Survival Status Bars (Hidden in Creative)
    var mode = data.mode || 'survival';
    if (mode !== this._lastMode) {
      this._lastMode = mode;
      if (this.el.statusBars) this.el.statusBars.classList.toggle('hidden', mode === 'creative');
      if (this.el.xpBarWrap) this.el.xpBarWrap.classList.toggle('hidden', mode === 'creative');
      if (this.el.miniMode) {
        this.el.miniMode.textContent = mode;
        this.el.miniMode.classList.toggle('creative', mode === 'creative');
      }
    }

    var armorPts = Math.max(0, Math.min(20, Math.round(data.armor || 0)));
    var xpLvl = Math.max(0, Math.floor(data.xpLevel || 0));
    var xpProg = Math.max(0, Math.min(1, data.xpProgress || 0));

    if (mode !== 'creative') {
      if (this.el.armorBar) {
        this.el.armorBar.classList.toggle('hidden', armorPts <= 0);
        if (armorPts > 0 && armorPts !== this._lastArmor) {
          this._lastArmor = armorPts;
          var arHtml = '';
          for (var ar = 0; ar < 10; ar++) {
            var av2 = armorPts - ar * 2;
            arHtml += svgArmor(av2 >= 2 ? 'full' : (av2 === 1 ? 'half' : 'empty'));
          }
          this.el.armorBar.innerHTML = arHtml;
        } else if (armorPts <= 0 && this._lastArmor !== 0) {
          this._lastArmor = 0;
          this.el.armorBar.innerHTML = '';
        }
      }

      // Golden Absorption Hearts (Golden Apple or active Absorption effect)
      var rawAbs = data.absorptionHp != null ? data.absorptionHp : ((ctx.player && ctx.player.absorptionHp) || 0);
      if (rawAbs <= 0 && ctx.player && typeof ctx.player.hasEffect === 'function' && ctx.player.hasEffect('absorption')) {
        var absEff = (typeof ctx.player.getEffect === 'function') ? ctx.player.getEffect('absorption') : null;
        var absLvl = (absEff && (absEff.amplifier || absEff.amp)) || 1;
        rawAbs = 4 * Math.max(1, absLvl);
      }
      var absHp = Math.max(0, Math.min(20, Math.ceil(rawAbs)));
      if (this.el.absorptionBar) {
        this.el.absorptionBar.classList.toggle('hidden', absHp <= 0);
        if (absHp !== this._lastAbsorption) {
          this._lastAbsorption = absHp;
          if (absHp > 0) {
            var absCount = Math.ceil(absHp / 2);
            var absHtml = '';
            for (var ai = 0; ai < absCount; ai++) {
              var absv = absHp - ai * 2;
              absHtml += svgAbsorptionHeart(absv >= 2 ? 'full' : (absv === 1 ? 'half' : 'empty'));
            }
            this.el.absorptionBar.innerHTML = absHtml;
          } else {
            this.el.absorptionBar.innerHTML = '';
          }
        }
      }

      // Hearts with damage/heal flash, low-HP jitter, and Wither charcoal tint
      var isWithered = !!(ctx.player && typeof ctx.player.hasEffect === 'function' && ctx.player.hasEffect('wither'));
      var hp = Math.max(0, Math.min(20, Math.ceil(data.health != null ? data.health : 20)));
      if (this._heartFlashTimer > 0) {
        this._heartFlashTimer -= (dt || 0);
        if (this._heartFlashTimer <= 0) {
          this._heartFlashTimer = 0;
          this._heartFlashType = null;
          this._renderHeartsBar(hp, null, isWithered);
        }
      }
      if (hp !== this._lastHearts || isWithered !== this._lastWithered) {
        if (this._lastHearts >= 0 && hp !== this._lastHearts) {
          this._heartFlashType = hp < this._lastHearts ? 'damage' : 'heal';
          this._heartFlashTimer = 0.28;
        }
        this._lastHearts = hp;
        this._lastWithered = isWithered;
        this._renderHeartsBar(hp, this._heartFlashType, isWithered);
      }

      var hg = Math.max(0, Math.min(20, Math.ceil(data.hunger != null ? data.hunger : 20)));
      if (hg !== this._lastHunger && this.el.hungerBar) {
        this._lastHunger = hg;
        var fHtml = '';
        for (var j = 0; j < 10; j++) {
          var fv = hg - j * 2;
          fHtml += svgHunger(fv >= 2 ? 'full' : (fv === 1 ? 'half' : 'empty'));
        }
        this.el.hungerBar.innerHTML = fHtml;
        this.el.hungerBar.classList.toggle('starving', hg <= 6);
      }

      var airFrac = data.airFraction != null ? data.airFraction : 1;
      var showAir = uw === 1 || airFrac < 0.999;
      if (this.el.airBar) {
        this.el.airBar.classList.toggle('hidden', !showAir);
        var airUnits = Math.max(0, Math.min(20, Math.ceil(airFrac * 20)));
        if (showAir && airUnits !== this._lastAir) {
          this._lastAir = airUnits;
          var aHtml = '';
          for (var k = 0; k < 10; k++) {
            var av = airUnits - k * 2;
            aHtml += svgBubble(av >= 2 ? 'full' : (av === 1 ? 'pop' : 'empty'));
          }
          this.el.airBar.innerHTML = aHtml;
        }
      }

      if (this.el.xpBarFill) {
        var xpPct = Math.round(xpProg * 1000) / 10;
        if (xpPct !== this._lastXpPct) {
          this._lastXpPct = xpPct;
          this.el.xpBarFill.style.width = xpPct.toFixed(1) + '%';
        }
      }
      if (this.el.xpLevel) {
        this.el.xpLevel.classList.toggle('hidden', xpLvl <= 0);
        if (xpLvl !== this._lastXpLevel) {
          this._lastXpLevel = xpLvl;
          this.el.xpLevel.textContent = String(xpLvl);
        }
      }
    }

    // 9-Slot Hotbar Update (Signature Cached including Enchants & Custom Name)
    var slots = data.hotbarSlots || [];
    var sel = data.selectedSlot || 0;
    var sig = String(sel);
    for (var s = 0; s < 9; s++) {
      var it = slots[s];
      sig += '|' + (it ? (it.id + ':' + it.count + ':' + (it.durability != null ? it.durability : '') + ':' + enchantSig(it) + ':' + (it.customName || '')) : '');
    }
    if (sig !== this._lastHotbarSig) {
      this._lastHotbarSig = sig;
      for (var u = 0; u < 9; u++) {
        var el = this.hotbarSlotEls[u];
        if (!el) continue;
        el.classList.toggle('active', u === sel);
        var body = el.querySelector('.slot-body');
        if (body) body.innerHTML = this._renderItemHTML(slots[u]);
      }
      var selItem = slots[sel];
      var selId = selItem ? selItem.id : 0;
      var selEnch = enchantSig(selItem) + ':' + ((selItem && selItem.customName) || '');
      if (selId !== this._lastSelectedId || selEnch !== this._lastSelectedEnchSig) {
        this._lastSelectedId = selId;
        this._lastSelectedEnchSig = selEnch;
        var selInfo = selId ? getItemInfo(selId) : null;
        var selCustom = selItem && selItem.customName ? String(selItem.customName).trim() : '';
        this.showItemToast(selCustom || (selInfo ? selInfo.name : ''), formatEnchantsList(selItem), !!selCustom);
      }
    }

    // Offhand HUD Slot (left of hotbar, visible when holding offhand item)
    if (this.el.hudOffhandSlot) {
      var oh = data.offhandSlot || null;
      var ohSig = oh ? (oh.id + ':' + oh.count + ':' + (oh.durability != null ? oh.durability : '') + ':' + enchantSig(oh)) : '';
      if (ohSig !== this._lastOffhandSig) {
        this._lastOffhandSig = ohSig;
        this.el.hudOffhandSlot.classList.toggle('hidden', !oh);
        var ohBody = this.el.hudOffhandSlot.querySelector('.slot-body');
        if (ohBody) ohBody.innerHTML = this._renderItemHTML(oh);
      }
    }

    // Compact Top-Left High-FPS Counter HUD
    if (this.el.fpsCounterHud && MC.PerfHighFPS && typeof MC.PerfHighFPS.getSettings === 'function') {
      var showFps = !this.f3Visible && !!MC.PerfHighFPS.getSettings().showFpsCounter;
      this.el.fpsCounterHud.classList.toggle('hidden', !showFps);
      if (showFps) {
        var rawFps = Number(data.fps);
        var fpsInt = (isFinite(rawFps) && rawFps > 0) ? Math.round(rawFps) : 0;
        var fpsTxt = fpsInt + ' FPS' + (data.frameMs && isFinite(data.frameMs) ? (' (' + Number(data.frameMs).toFixed(1) + ' ms)') : '');
        if (fpsTxt !== this._lastFpsHudText) {
          this._lastFpsHudText = fpsTxt;
          this.el.fpsCounterHud.textContent = fpsTxt;
        }
      }
    }

    // Update live furnace, brewing stand, or animated paperdoll when modal is open
    if (this.screen === 'modal') {
      if (this.activeModal === 'furnace') {
        this.updateLiveFurnace();
      } else if (this.activeModal === 'brewing') {
        this.updateLiveBrewing();
      } else if (this.activeModal === 'inventory') {
        this._renderPaperdoll();
      }
    }

    // Throttled Mini-HUD & F3 Debug Overlay (~8 Hz)
    this._f3Accum += dt;
    if (this._f3Accum >= 0.12) {
      this._f3Accum = 0;
      var pos = data.pos || [0, 0, 0];
      var bx = Math.floor(pos[0]), by = Math.floor(pos[1]), bz = Math.floor(pos[2]);
      var cx = Math.floor(bx / 16), cz = Math.floor(bz / 16);
      var clock = formatGameClock(data.dayTime || 0);
      var dimKey = data.dimension || 'overworld';
      var dimName = dimKey === 'nether' ? 'The Nether' : (dimKey === 'end' ? 'The End' : 'Overworld');
      var biomeName = (MC.BIOME_NAMES && MC.BIOME_NAMES[data.biome]) ||
        (MC.BIOME_DATA && MC.BIOME_DATA[data.biome] && MC.BIOME_DATA[data.biome].name) ||
        WAVE2_BIOME_NAMES[data.biome] ||
        (dimKey === 'nether' ? 'Nether Wastes' : (dimKey === 'end' ? 'The End' : 'Plains'));
      var camLabel = CAMERA_MODE_LABELS[camMode] || 'First-Person';

      if (!this.f3Visible) {
        if (this.el.miniCoords) this.el.miniCoords.textContent = 'XYZ: ' + bx + ' / ' + by + ' / ' + bz;
        var camSuffix = camMode === 1 ? ' \u00B7 3P Back' : (camMode === 2 ? ' \u00B7 3P Front' : '');
        if (this.el.miniInfo) this.el.miniInfo.textContent = 'Day ' + (data.dayCount || 1) + ' \u00B7 ' + clock + ' \u00B7 ' + biomeName + camSuffix;
      } else {
        var targetStr = 'None';
        if (data.targetBlock) {
          var tb = data.targetBlock;
          var tInfo = data.targetBlockId ? getItemInfo(data.targetBlockId) : null;
          targetStr = (tInfo ? tInfo.name : ('Block ' + (data.targetBlockId || '?'))) + ' (' + tb[0] + ', ' + tb[1] + ', ' + tb[2] + ')';
        }
        var yawDeg = (((data.yaw || 0) * 180 / Math.PI) % 360 + 360) % 360;
        var pitchDeg = (data.pitch || 0) * 180 / Math.PI;

        var leftLines = [
          'OpenVoxel v4.0 (WebGL2)',
          'FPS: ' + Math.round(data.fps || 0) + ' | Chunks: ' + (data.chunksLoaded || 0),
          'XYZ: ' + pos[0].toFixed(2) + ' / ' + pos[1].toFixed(2) + ' / ' + pos[2].toFixed(2),
          'Block: ' + bx + ' ' + by + ' ' + bz + ' | Chunk: ' + cx + ', ' + cz,
          'Facing: ' + getFacingLabel(data.yaw || 0) + ' (' + yawDeg.toFixed(1) + '\u00B0 / ' + pitchDeg.toFixed(1) + '\u00B0)',
          'Camera: ' + camLabel + ' (F5/V)',
          'Dimension: ' + dimName,
          'Biome: ' + biomeName + (data.biome != null ? (' (#' + data.biome + ')') : ''),
          'Light: Sky ' + (data.skyLight != null ? data.skyLight : 15) + ' / Block ' + (data.blockLight != null ? data.blockLight : 0),
          'Target: ' + targetStr
        ];
        var skinLabel = PLAYER_SKIN_LABELS[(this.settings && this.settings.playerSkin) || 'steve'] || 'Steve';
        var rightLines = [
          'World: ' + (data.worldName || 'Preview'),
          'Mode: ' + mode.toUpperCase() + (data.flying ? ' (Flying)' : '') + (data.gliding ? ' (Elytra)' : '') + ' | Skin: ' + skinLabel,
          'Armor: ' + armorPts + '/20 | XP Lvl: ' + xpLvl,
          'Day ' + (data.dayCount || 1) + ' | Time: ' + clock + ' (' + (data.dayTime || 0).toFixed(3) + ')',
          'Weather: ' + (data.weather || 'clear'),
          'Entities: ' + (data.entitiesCount || 0),
          'Seed: ' + (data.seed != null ? data.seed : 0)
        ];
        if (data.perfF3Line) rightLines.push(String(data.perfF3Line));

        var lHtml = '';
        for (var li = 0; li < leftLines.length; li++) {
          lHtml += '<div class="f3-line">' + escapeHtml(leftLines[li]) + '</div>';
        }
        var rHtml = '';
        for (var ri = 0; ri < rightLines.length; ri++) {
          rHtml += '<div class="f3-line">' + escapeHtml(rightLines[ri]) + '</div>';
        }
        if (this.el.f3Left) this.el.f3Left.innerHTML = lHtml;
        if (this.el.f3Right) this.el.f3Right.innerHTML = rHtml;
      }
    }
  };

  // ==================== OPENVOXEL v4 MENUS, MODALS & HUD ====================

  function copyTextToClipboard(text) {
    if (!text) return Promise.resolve(false);
    if (typeof navigator !== 'undefined' && navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
      return navigator.clipboard.writeText(String(text)).then(function () { return true; }).catch(function () { return false; });
    }
    try {
      if (typeof document !== 'undefined') {
        var ta = document.createElement('textarea');
        ta.value = String(text);
        ta.style.position = 'fixed';
        ta.style.opacity = '0';
        document.body.appendChild(ta);
        ta.select();
        var ok = document.execCommand && document.execCommand('copy');
        document.body.removeChild(ta);
        return Promise.resolve(!!ok);
      }
    } catch (_) {}
    return Promise.resolve(false);
  }

  function formatVcBadge(coins) {
    var n = Math.max(0, Math.floor(Number(coins) || 0));
    return n.toLocaleString() + ' VC';
  }

  UI.prototype._releasePointerLockIfActive = function () {
    if (this.cb && typeof this.cb.onReleasePointerLock === 'function') {
      try { this.cb.onReleasePointerLock(); } catch (_) {}
      return;
    }
    if (typeof document !== 'undefined' && document.pointerLockElement && typeof document.exitPointerLock === 'function') {
      try { document.exitPointerLock(); } catch (_) {}
    }
  };

  function drawPixelHeadToCanvas(canvas, skinPreset) {
    if (!canvas || !canvas.getContext) return;
    var ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.imageSmoothingEnabled = false;
    // Try drawing active custom skin face from SkinStudio if available
    try {
      if (MC.SkinStudio && typeof MC.SkinStudio.getActiveSkin === 'function') {
        var active = MC.SkinStudio.getActiveSkin();
        if (active && active.pixels && active.pixels.length >= 64 * 64 * 4) {
          var img = ctx.createImageData(8, 8);
          for (var y = 0; y < 8; y++) {
            for (var x = 0; x < 8; x++) {
              var srcIdx = ((8 + y) * 64 + (8 + x)) * 4;
              var hatIdx = ((8 + y) * 64 + (40 + x)) * 4;
              var dstIdx = (y * 8 + x) * 4;
              var r = active.pixels[srcIdx];
              var g = active.pixels[srcIdx + 1];
              var b = active.pixels[srcIdx + 2];
              var ha = active.pixels[hatIdx + 3] / 255;
              if (ha > 0.02) {
                r = Math.round(active.pixels[hatIdx] * ha + r * (1 - ha));
                g = Math.round(active.pixels[hatIdx + 1] * ha + g * (1 - ha));
                b = Math.round(active.pixels[hatIdx + 2] * ha + b * (1 - ha));
              }
              img.data[dstIdx] = r;
              img.data[dstIdx + 1] = g;
              img.data[dstIdx + 2] = b;
              img.data[dstIdx + 3] = 255;
            }
          }
          ctx.putImageData(img, 0, 0);
          return;
        }
      }
    } catch (_) {}

    // Crisp authentic 8x8 pixel Steve / Alex / Knight / Explorer head fallback
    var skin = String(skinPreset || 'steve').toLowerCase();
    var hair = skin === 'alex' ? '#c86b28' : (skin === 'knight' ? '#6c727a' : (skin === 'explorer' ? '#5e3c1f' : '#2e1d0f'));
    var face = skin === 'alex' ? '#f0c09a' : (skin === 'knight' ? '#9ba3ad' : '#c69373');
    var eye  = skin === 'alex' ? '#3d8b37' : (skin === 'knight' ? '#1f2328' : '#4a3d9c');
    var mouth = skin === 'alex' ? '#b87058' : (skin === 'knight' ? '#2c3036' : '#7b4e38');
    ctx.fillStyle = face;
    ctx.fillRect(0, 0, 8, 8);
    // Hair top + sides
    ctx.fillStyle = hair;
    ctx.fillRect(0, 0, 8, 2);
    ctx.fillRect(0, 2, 1, 2);
    ctx.fillRect(7, 2, 1, 2);
    // Eyes
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(1, 4, 1, 1);
    ctx.fillRect(6, 4, 1, 1);
    ctx.fillStyle = eye;
    ctx.fillRect(2, 4, 1, 1);
    ctx.fillRect(5, 4, 1, 1);
    // Nose & Beard/Mouth
    ctx.fillStyle = '#9e6b4f';
    ctx.fillRect(3, 5, 2, 1);
    ctx.fillStyle = mouth;
    ctx.fillRect(2, 6, 4, 2);
    ctx.fillStyle = '#a87858';
    ctx.fillRect(3, 6, 2, 1);
  }

  UI.prototype._getActiveAuthUser = function () {
    try {
      if (MC.Platform && typeof MC.Platform.getCurrentUser === 'function') {
        return MC.Platform.getCurrentUser() || null;
      }
      if (MC.Platform && typeof MC.Platform.getUser === 'function') {
        return MC.Platform.getUser() || null;
      }
      if (MC.OnlinePlatform && typeof MC.OnlinePlatform.getCurrentUser === 'function') {
        return MC.OnlinePlatform.getCurrentUser() || null;
      }
    } catch (_) {}
    return null;
  };

  UI.prototype.refreshAccountBadge = function () {
    if (typeof document === 'undefined') return;
    var user = this._getActiveAuthUser();
    var nameEl = document.getElementById('mc-acct-name');
    var subEl = document.getElementById('mc-acct-sub');
    var btnEl = document.getElementById('btn-title-account');
    var headCanvas = document.getElementById('mc-acct-head-canvas');
    var modalHead = document.getElementById('mc-acct-modal-head');
    var skinId = this.settings && this.settings.playerSkin ? this.settings.playerSkin : 'steve';

    if (headCanvas) drawPixelHeadToCanvas(headCanvas, skinId);
    if (modalHead) drawPixelHeadToCanvas(modalHead, skinId);

    // Sync Options Skin label with active SkinStudio skin name
    var valSkinEl = document.getElementById('val-player-skin');
    if (valSkinEl && MC.SkinStudio && typeof MC.SkinStudio.getActiveSkin === 'function') {
      try {
        var actSk = MC.SkinStudio.getActiveSkin();
        if (actSk && actSk.name) valSkinEl.textContent = actSk.name;
      } catch (_) {}
    }

    var cosTag = '';
    if (MC.Shop && typeof MC.Shop.getEquipped === 'function') {
      try {
        var eq = MC.Shop.getEquipped();
        if (eq && eq.specs) {
          var parts = [];
          if (eq.specs.hat && eq.specs.hat.name) parts.push(eq.specs.hat.name);
          if (eq.specs.cape && eq.specs.cape.name) parts.push(eq.specs.cape.name);
          if (parts.length > 0) cosTag = ' \u00B7 ' + parts[0];
        }
      } catch (_) {}
    }

    if (user && (user.username || user.displayName)) {
      var uname = user.displayName || user.username;
      var isOfflineAcct = user.offline === true || String(user.id || '').indexOf('local_') === 0;
      if (nameEl) nameEl.textContent = uname;
      if (subEl) {
        if (isOfflineAcct) {
          subEl.textContent = 'Local-only account (NOT synced online)';
          subEl.classList.remove('synced');
          subEl.style.color = '#ffaa00';
        } else {
          subEl.textContent = 'Cloud Sync: ON' + cosTag;
          subEl.classList.add('synced');
          subEl.style.color = '';
        }
      }
      if (btnEl) btnEl.textContent = 'Account';
    } else {
      if (nameEl) nameEl.textContent = 'Playing as Guest';
      if (subEl) {
        subEl.textContent = 'Local saves only' + cosTag;
        subEl.classList.remove('synced');
        subEl.style.color = '';
      }
      if (btnEl) btnEl.textContent = 'Sign In / Account';
    }
  };

  UI.prototype._setAccountStatus = function (msg, isError) {
    var box = document.getElementById('mc-acct-status');
    if (!box) return;
    if (!msg) {
      box.classList.add('hidden');
      box.textContent = '';
      box.classList.remove('err', 'ok');
      return;
    }
    box.textContent = msg;
    box.classList.remove('hidden', 'err', 'ok');
    box.classList.add(isError ? 'err' : 'ok');
  };

  UI.prototype._syncAccountModalView = function () {
    var user = this._getActiveAuthUser();
    var tabs = document.getElementById('mc-acct-tabs');
    var form = document.getElementById('mc-acct-form');
    var prof = document.getElementById('mc-acct-profile-view');
    var titleEl = document.getElementById('mc-acct-modal-title');
    var submitBtn = document.getElementById('mc-acct-submit-btn');
    var tabIn = document.getElementById('mc-acct-tab-signin');
    var tabReg = document.getElementById('mc-acct-tab-register');

    if (user && (user.username || user.displayName)) {
      if (tabs) tabs.classList.add('hidden');
      if (form) form.classList.add('hidden');
      if (prof) prof.classList.remove('hidden');
      if (titleEl) titleEl.textContent = 'Minecraft Account';
      var pName = document.getElementById('mc-acct-profile-name');
      var pCode = document.getElementById('mc-acct-profile-code');
      var isOfflineAcct = user.offline === true || String(user.id || '').indexOf('local_') === 0;
      if (pName) pName.textContent = user.displayName || user.username;
      if (pCode) {
        if (isOfflineAcct) {
          pCode.textContent = 'Local-only account (NOT synced online — sign out and register again)';
          pCode.style.color = '#b86b00';
        } else {
          pCode.textContent = 'Friend Code: ' + (user.friendCode || user.id || 'OV-PLAYER');
          pCode.style.color = '';
        }
      }
      var modalHead = document.getElementById('mc-acct-modal-head');
      if (modalHead) drawPixelHeadToCanvas(modalHead, this.settings && this.settings.playerSkin);
      return;
    }

    if (tabs) tabs.classList.remove('hidden');
    if (form) form.classList.remove('hidden');
    if (prof) prof.classList.add('hidden');
    var isReg = this._accountTab === 'register';
    if (tabIn) tabIn.classList.toggle('active', !isReg);
    if (tabReg) tabReg.classList.toggle('active', isReg);
    if (titleEl) titleEl.textContent = isReg ? 'Create Account' : 'Sign In';
    if (submitBtn) submitBtn.textContent = isReg ? 'Create Account' : 'Sign In';
  };

  UI.prototype.openAccountModal = function (defaultTab, statusMsg) {
    var modal = document.getElementById('mc-account-modal');
    if (!modal) return;
    this._accountTab = (defaultTab === 'register' || defaultTab === 'signup') ? 'register' : 'signin';
    this._setAccountStatus(statusMsg || '', false);
    this._syncAccountModalView();
    modal.classList.remove('hidden');
    var uInput = document.getElementById('mc-acct-username');
    if (uInput && !this._getActiveAuthUser()) {
      setTimeout(function () { try { uInput.focus(); } catch (_) {} }, 20);
    }
  };

  UI.prototype.closeAccountModal = function () {
    var modal = document.getElementById('mc-account-modal');
    if (modal) modal.classList.add('hidden');
  };

  UI.prototype._ensureV4DOM = function () {
    if (typeof document === 'undefined' || !document || !document.body) return;
    var self = this;

    // 1. Inject 100% Authentic Minecraft Java Edition v4 Styles (Zero Glassmorphism / Zero Blur / Zero Border-Radius)
    if (!document.getElementById('openvoxel-v4-ui-styles')) {
      var st = document.createElement('style');
      st.id = 'openvoxel-v4-ui-styles';
      st.textContent = [
        '#boss-bar.warden-boss #boss-bar-name{color:#55ffff;text-shadow:2px 2px 0 #003f3f;}',
        '#boss-bar.warden-boss #boss-bar-fill{background:#00aaaa;box-shadow:inset 0 2px 0 #55ffff,inset 0 -2px 0 #005555;}',
        '.ov-v4-overlay{position:fixed;inset:0;z-index:9400;background:rgba(0,0,0,0.72);display:flex;align-items:center;justify-content:center;padding:12px;box-sizing:border-box;font-family:\'Minecraft\',monospace;color:#404040;overflow:hidden;}',
        '.ov-v4-overlay.hidden{display:none!important;}',
        '.ov-v4-modal{width:min(1060px,96vw);max-height:min(760px,calc(100vh - 24px));background:#c6c6c6;border:2px solid #000000;box-shadow:inset 3px 3px 0 #ffffff,inset -3px -3px 0 #555555;display:flex;flex-direction:column;overflow:hidden;color:#404040;}',
        '.ov-v4-modal.compact{width:min(520px,94vw);}',
        '.ov-v4-modal.bare{background:transparent;border:none;box-shadow:none;width:auto;max-width:98vw;max-height:calc(100vh - 24px);display:flex;flex-direction:column;overflow:hidden;}',
        '.ov-v4-modal.bare .ov-v4-modal-hdr{display:none!important;}',
        '.ov-v4-modal.bare .ov-v4-modal-body{padding:0;flex:1;min-height:0;display:flex;flex-direction:column;overflow:hidden;}',
        '.ov-v4-modal-hdr{display:flex;align-items:center;justify-content:space-between;padding:10px 14px 8px;border-bottom:2px solid #8b8b8b;}',
        '.ov-v4-modal-title{margin:0;font-size:16px;font-weight:normal;color:#404040;text-shadow:none;}',
        '.ov-v4-close{min-width:28px;height:28px;padding:0 8px;background-color:#6f6f6f;background-image:var(--mc-tex-btn);background-size:100% 100%;border:2px solid #000000;box-shadow:inset 2px 2px 0 rgba(255,255,255,0.34),inset -2px -3px 0 rgba(0,0,0,0.44);color:#ffffff;font-family:\'Minecraft\',monospace;font-size:14px;text-shadow:2px 2px 0 #3f3f3f;cursor:pointer;}',
        '.ov-v4-close:hover{background-image:var(--mc-tex-btn-hover);color:#ffffa0;}',
        '.ov-v4-modal-body{flex:1;overflow:auto;padding:12px 14px;}',
        '.ov-v4-btn{display:inline-flex;align-items:center;justify-content:center;padding:5px 10px;background-color:#6f6f6f;background-image:var(--mc-tex-btn);background-size:100% 100%;border:2px solid #000000;box-shadow:inset 2px 2px 0 rgba(255,255,255,0.34),inset -2px -3px 0 rgba(0,0,0,0.44);color:#ffffff;font-family:\'Minecraft\',monospace;font-size:13px;text-shadow:2px 2px 0 #3f3f3f;cursor:pointer;}',
        '.ov-v4-btn:hover{background-image:var(--mc-tex-btn-hover);color:#ffffa0;}',
        '.ov-v4-btn.danger:hover{color:#ff8080;}',
        '.ov-v4-input{background:#000000;border:2px solid #a0a0a0;color:#ffffff;padding:7px 9px;font-family:\'Minecraft\',monospace;font-size:13px;outline:none;}',
        '.ov-v4-input:focus{border-color:#ffffff;}',
        '.ov-bp-grid{display:grid;grid-template-columns:1.15fr 0.85fr;gap:12px;}',
        '@media(max-width:780px){.ov-bp-grid{grid-template-columns:1fr;}}',
        '.ov-bp-card{background:#8b8b8b;box-shadow:inset 2px 2px 0 #373737,inset -2px -2px 0 #ffffff;padding:10px;display:flex;flex-direction:column;gap:8px;color:#ffffff;text-shadow:2px 2px 0 #3f3f3f;}',
        '.ov-bp-list{display:flex;flex-direction:column;gap:6px;max-height:360px;overflow:auto;}',
        '.ov-bp-item{display:flex;align-items:center;justify-content:space-between;gap:8px;padding:8px;background:#c6c6c6;border:2px solid #000000;box-shadow:inset 2px 2px 0 #ffffff,inset -2px -2px 0 #555555;color:#404040;text-shadow:none;}',
        '.ov-bp-item.active{background:#dcdcdc;border-color:#5000ff;}',
        '.ov-emote-grid{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:8px;padding:4px 0;}',
        '.ov-emote-tile{display:flex;flex-direction:column;align-items:center;justify-content:center;gap:6px;padding:12px 8px;background-color:#6f6f6f;background-image:var(--mc-tex-btn);background-size:100% 100%;border:2px solid #000000;box-shadow:inset 2px 2px 0 rgba(255,255,255,0.34),inset -2px -4px 0 rgba(0,0,0,0.44);color:#ffffff;text-shadow:2px 2px 0 #3f3f3f;cursor:pointer;}',
        '.ov-emote-tile:hover{background-image:var(--mc-tex-btn-hover);color:#ffffa0;}',
        '.ov-emote-icon{font-size:18px;}',
        '.ov-emote-name{font-size:13px;text-align:center;}',
        '.ov-emote-key{font-size:11px;color:#cccccc;}',
        '#ov-room-hud-pill{position:fixed;top:8px;right:8px;z-index:420;display:flex;align-items:center;gap:6px;padding:4px 8px;background:rgba(0,0,0,0.62);border:2px solid #000000;box-shadow:inset 2px 2px 0 #555555,inset -2px -2px 0 #222222;color:#ffffff;font-family:\'Minecraft\',monospace;font-size:12px;text-shadow:2px 2px 0 #000000;pointer-events:auto;}',
        '#ov-room-hud-pill.hidden{display:none!important;}',
        '.ov-room-code{color:#ffff55;letter-spacing:1px;}',
        '.ov-room-transport{font-size:10px;padding:1px 5px;border:1px solid rgba(255,255,255,0.22);background:rgba(0,0,0,0.35);color:#ffaa00;letter-spacing:0.4px;}',
        '.ov-room-btn{padding:2px 6px;background-color:#6f6f6f;background-image:var(--mc-tex-btn);background-size:100% 100%;border:2px solid #000000;color:#ffffff;font-family:\'Minecraft\',monospace;font-size:11px;text-shadow:1px 1px 0 #3f3f3f;cursor:pointer;}',
        '.ov-room-btn:hover{background-image:var(--mc-tex-btn-hover);color:#ffffa0;}',
        '.ov-room-btn.live{color:#55ff55;}',
        '.ov-room-btn.muted{color:#ffaa00;}',
        '.ov-room-btn.leave{color:#ff5555;}',
        '#ov-minigame-hud{position:fixed;top:42px;left:50%;transform:translateX(-50%);z-index:410;padding:4px 12px;background:rgba(0,0,0,0.65);border:2px solid #000000;color:#ffff55;font-family:\'Minecraft\',monospace;font-size:13px;text-shadow:2px 2px 0 #000000;pointer-events:none;}',
        '#ov-minigame-hud.hidden{display:none!important;}'
      ].join('');
      document.head.appendChild(st);
    }

    // 2. Populate World Type Stone Buttons inside Singleplayer Create New World
    var spModesHost = document.getElementById('sp-world-modes');
    if (spModesHost && spModesHost.children.length === 0) {
      var modes = (MC.WorldModes && typeof MC.WorldModes.getModes === 'function')
        ? MC.WorldModes.getModes()
        : [
          { id: 'default', name: 'Default' },
          { id: 'superflat', name: 'Superflat' },
          { id: 'skyblock', name: 'Skyblock' },
          { id: 'amplified', name: 'Amplified' }
        ];
      for (var mi = 0; mi < modes.length; mi++) {
        (function (m) {
          var btn = document.createElement('button');
          btn.type = 'button';
          btn.className = 'mc-btn ov-mode-pill' + (m.id === self.worldMode ? ' selected' : '');
          btn.dataset.worldMode = m.id;
          btn.textContent = m.name || m.id;
          btn.addEventListener('click', function () {
            self._playClick();
            self.worldMode = m.id;
            self._syncWorldModePills();
          });
          spModesHost.appendChild(btn);
        })(modes[mi]);
      }
      this.el.worldModesGrid = spModesHost;
    }

    // 3. Wire Title Screen & Singleplayer & Account Buttons (Native in shell.html)
    var btnTitleSp = document.getElementById('btn-title-singleplayer');
    if (btnTitleSp && !btnTitleSp._mcBound) {
      btnTitleSp._mcBound = true;
      btnTitleSp.addEventListener('click', function () {
        self._playClick();
        self.openSingleplayer();
      });
    }
    var btnSpCancel = document.getElementById('btn-sp-cancel');
    if (btnSpCancel && !btnSpCancel._mcBound) {
      btnSpCancel._mcBound = true;
      btnSpCancel.addEventListener('click', function () {
        self._playClick();
        self.closeSingleplayer();
      });
    }
    var btnPlaySelected = document.getElementById('btn-play-selected');
    if (btnPlaySelected && !btnPlaySelected._mcBound) {
      btnPlaySelected._mcBound = true;
      btnPlaySelected.addEventListener('click', function () {
        self._playClick();
        if (self._selectedWorldId && self.cb && typeof self.cb.onLoadWorld === 'function') {
          self.closeSingleplayer();
          self.cb.onLoadWorld(self._selectedWorldId);
        } else if (self.cb && typeof self.cb.onQuickPlay === 'function') {
          self.closeSingleplayer();
          self.cb.onQuickPlay(self.createMode || 'survival');
        }
      });
    }
    var btnDeleteSelected = document.getElementById('btn-delete-selected');
    if (btnDeleteSelected && !btnDeleteSelected._mcBound) {
      btnDeleteSelected._mcBound = true;
      btnDeleteSelected.addEventListener('click', function () {
        self._playClick();
        if (!self._selectedWorldId) {
          self.showToast('Select a world to delete first.');
          return;
        }
        var now = Date.now();
        if (self._pendingDeleteWorldId !== self._selectedWorldId || (now - (self._pendingDeleteAt || 0)) > 4500) {
          self._pendingDeleteWorldId = self._selectedWorldId;
          self._pendingDeleteAt = now;
          btnDeleteSelected.textContent = 'Confirm Delete?';
          self.showToast('Click Delete again within 4s to permanently remove this world.');
          clearTimeout(self._pendingDeleteTimer);
          self._pendingDeleteTimer = setTimeout(function () {
            if (self._pendingDeleteWorldId) {
              self._pendingDeleteWorldId = null;
              btnDeleteSelected.textContent = 'Delete';
            }
          }, 4500);
          return;
        }
        self._pendingDeleteWorldId = null;
        btnDeleteSelected.textContent = 'Delete';
        if (self.cb && typeof self.cb.onDeleteWorld === 'function') {
          self.cb.onDeleteWorld(self._selectedWorldId);
        }
      });
    }
    var btnSyncCloud = document.getElementById('btn-sync-world-cloud');
    if (btnSyncCloud && !btnSyncCloud._mcBound) {
      btnSyncCloud._mcBound = true;
      btnSyncCloud.addEventListener('click', function () {
        self._playClick();
        var user = self._getActiveAuthUser();
        if (!user) {
          self.openAccountModal('signin', 'Sign in to sync your worlds across devices.');
          return;
        }
        if (self.cb && typeof self.cb.onSyncWorldToCloud === 'function') {
          self.cb.onSyncWorldToCloud(self._selectedWorldId);
        } else if (MC.CloudWorlds && typeof MC.CloudWorlds.syncAllLocalToCloud === 'function') {
          self.showToast('Syncing worlds to Cloud...');
          Promise.resolve(MC.CloudWorlds.syncAllLocalToCloud()).then(function (res) {
            var count = (res && typeof res.uploaded === 'number') ? res.uploaded : 0;
            self.showToast(count > 0 ? ('Synced ' + count + ' world' + (count === 1 ? '' : 's') + ' to Cloud!') : 'All worlds are up to date with Cloud!');
            self.refreshWorldList();
          }).catch(function (err) {
            self.showToast('Cloud sync failed: ' + ((err && err.message) || 'error'));
          });
        } else {
          self.showToast('World marked for Cloud Sync!');
        }
      });
    }

    var btnTitleAcct = document.getElementById('btn-title-account');
    if (btnTitleAcct && !btnTitleAcct._mcBound) {
      btnTitleAcct._mcBound = true;
      btnTitleAcct.addEventListener('click', function () {
        self._playClick();
        self.openAccountModal('signin');
      });
    }

    // Wire Account Modal controls
    var acctClose = document.getElementById('mc-acct-close-btn');
    var acctGuest = document.getElementById('mc-acct-guest-btn');
    var acctModal = document.getElementById('mc-account-modal');
    if (acctClose && !acctClose._mcBound) {
      acctClose._mcBound = true;
      acctClose.addEventListener('click', function () { self._playClick(); self.closeAccountModal(); });
    }
    if (acctGuest && !acctGuest._mcBound) {
      acctGuest._mcBound = true;
      acctGuest.addEventListener('click', function () { self._playClick(); self.closeAccountModal(); });
    }
    if (acctModal && !acctModal._mcBound) {
      acctModal._mcBound = true;
      acctModal.addEventListener('mousedown', function (e) {
        if (e.target === acctModal) self.closeAccountModal();
      });
    }
    var tabSignIn = document.getElementById('mc-acct-tab-signin');
    var tabRegister = document.getElementById('mc-acct-tab-register');
    if (tabSignIn && !tabSignIn._mcBound) {
      tabSignIn._mcBound = true;
      tabSignIn.addEventListener('click', function () {
        self._playClick();
        self._accountTab = 'signin';
        self._setAccountStatus('', false);
        self._syncAccountModalView();
      });
    }
    if (tabRegister && !tabRegister._mcBound) {
      tabRegister._mcBound = true;
      tabRegister.addEventListener('click', function () {
        self._playClick();
        self._accountTab = 'register';
        self._setAccountStatus('', false);
        self._syncAccountModalView();
      });
    }
    var acctForm = document.getElementById('mc-acct-form');
    if (acctForm && !acctForm._mcBound) {
      acctForm._mcBound = true;
      acctForm.addEventListener('submit', function (e) {
        e.preventDefault();
        self._playClick();
        var uEl = document.getElementById('mc-acct-username');
        var pEl = document.getElementById('mc-acct-password');
        var username = uEl ? uEl.value.trim() : '';
        var password = pEl ? pEl.value : '';
        if (username.length < 2) {
          self._setAccountStatus('Username must be at least 2 characters.', true);
          return;
        }
        if (password.length < 3) {
          self._setAccountStatus('Password must be at least 3 characters.', true);
          return;
        }
        var isReg = self._accountTab === 'register';
        var plat = MC.Platform || MC.OnlinePlatform;
        var fn = plat ? (isReg ? (plat.register || plat.signUp) : (plat.signIn || plat.login)) : null;
        if (typeof fn !== 'function') {
          self._setAccountStatus('Online service unavailable right now.', true);
          return;
        }
        self._setAccountStatus(isReg ? 'Creating account...' : 'Signing in...', false);
        Promise.resolve(fn.call(plat, username, password)).then(function (res) {
          if (res && (res.ok === false || res.error)) {
            self._setAccountStatus(res.error || 'Authentication failed.', true);
            return;
          }
          var user = (res && res.user) || self._getActiveAuthUser() || { username: username };
          var isOfflineRes = Boolean((res && res.online === false) || (user && (user.offline === true || String(user.id || '').indexOf('local_') === 0)));
          if (isOfflineRes) {
            self._setAccountStatus('Could not reach the online server. Signed in locally only (NOT synced online).', true);
          } else {
            self._setAccountStatus((isReg ? 'Account created! Signed in as ' : 'Signed in as ') + (user.displayName || user.username) + '.', false);
          }
          if (pEl) pEl.value = '';
          self.refreshAccountBadge();
          self._syncAccountModalView();
          if (MC.CloudWorlds && typeof MC.CloudWorlds.syncAllLocalToCloud === 'function') {
            Promise.resolve(MC.CloudWorlds.syncAllLocalToCloud()).then(function () {
              self.refreshWorldList();
            }).catch(function () {
              self.refreshWorldList();
            });
          } else {
            self.refreshWorldList();
          }
          if (self.cb && typeof self.cb.onPlatformAuthChange === 'function') {
            self.cb.onPlatformAuthChange(user);
          }
        }).catch(function (err) {
          self._setAccountStatus((err && err.message) || 'Could not reach account service.', true);
        });
      });
    }
    var btnCopyCode = document.getElementById('mc-acct-copy-code-btn');
    if (btnCopyCode && !btnCopyCode._mcBound) {
      btnCopyCode._mcBound = true;
      btnCopyCode.addEventListener('click', function () {
        self._playClick();
        var user = self._getActiveAuthUser();
        var code = (user && (user.friendCode || user.id)) || '';
        if (code) {
          copyTextToClipboard(code).then(function () {
            self._setAccountStatus('Copied Friend Code: ' + code, false);
          });
        }
      });
    }
    var btnAcctHub = document.getElementById('mc-acct-open-hub-btn');
    if (btnAcctHub && !btnAcctHub._mcBound) {
      btnAcctHub._mcBound = true;
      btnAcctHub.addEventListener('click', function () {
        self._playClick();
        self.closeAccountModal();
        self.openOnlineHub('account');
      });
    }
    var btnSignOut = document.getElementById('mc-acct-signout-btn');
    if (btnSignOut && !btnSignOut._mcBound) {
      btnSignOut._mcBound = true;
      btnSignOut.addEventListener('click', function () {
        self._playClick();
        var plat = MC.Platform || MC.OnlinePlatform;
        var fn = plat && (plat.signOut || plat.logout);
        Promise.resolve(typeof fn === 'function' ? fn.call(plat) : null).then(function () {
          self._setAccountStatus('Signed out. Playing as Guest.', false);
          self.refreshAccountBadge();
          self._syncAccountModalView();
          self.refreshWorldList();
          if (self.cb && typeof self.cb.onPlatformAuthChange === 'function') {
            self.cb.onPlatformAuthChange(null);
          }
        });
      });
    }

    // Wire Title v4 Buttons
    var btnTitleHub = document.getElementById('btn-title-online-hub');
    if (btnTitleHub && !btnTitleHub._mcBound) {
      btnTitleHub._mcBound = true;
      btnTitleHub.addEventListener('click', function () {
        self._playClick();
        if (self.cb && typeof self.cb.onOpenOnlineHub === 'function') self.cb.onOpenOnlineHub('play');
        else self.openOnlineHub('play');
      });
      this.el.btnTitleOnlineHub = btnTitleHub;
    }
    var btnTitleSkins = document.getElementById('btn-title-skin-studio');
    if (btnTitleSkins && !btnTitleSkins._mcBound) {
      btnTitleSkins._mcBound = true;
      btnTitleSkins.addEventListener('click', function () {
        self._playClick();
        if (self.cb && typeof self.cb.onOpenSkinStudio === 'function') self.cb.onOpenSkinStudio();
        else self.openSkinStudio();
      });
      this.el.btnTitleSkinStudio = btnTitleSkins;
    }
    var btnTitleShop = document.getElementById('btn-title-shop');
    if (btnTitleShop && !btnTitleShop._mcBound) {
      btnTitleShop._mcBound = true;
      btnTitleShop.addEventListener('click', function () {
        self._playClick();
        if (self.cb && typeof self.cb.onOpenShop === 'function') self.cb.onOpenShop('featured');
        else self.openShop('featured');
      });
      this.el.btnTitleShop = btnTitleShop;
    }
    var btnTitleRealms = document.getElementById('btn-title-realms');
    if (btnTitleRealms && !btnTitleRealms._mcBound) {
      btnTitleRealms._mcBound = true;
      btnTitleRealms.addEventListener('click', function () {
        self._playClick();
        if (self.cb && typeof self.cb.onOpenRealms === 'function') self.cb.onOpenRealms();
        else if (MC.Realms && typeof MC.Realms.openModal === 'function') MC.Realms.openModal();
        else self.showToast('Realms module unavailable.');
      });
      this.el.btnTitleRealms = btnTitleRealms;
    }
    var btnTitleReplays = document.getElementById('btn-title-replays');
    if (btnTitleReplays && !btnTitleReplays._mcBound) {
      btnTitleReplays._mcBound = true;
      btnTitleReplays.addEventListener('click', function () {
        self._playClick();
        if (self.cb && typeof self.cb.onOpenReplays === 'function') self.cb.onOpenReplays();
        else if (MC.Replays && typeof MC.Replays.openBrowser === 'function') MC.Replays.openBrowser(MC.gameInstance || null);
        else self.showToast('Replays module unavailable.');
      });
      this.el.btnTitleReplays = btnTitleReplays;
    }
    var btnTitlePacks = document.getElementById('btn-title-packs');
    if (btnTitlePacks && !btnTitlePacks._mcBound) {
      btnTitlePacks._mcBound = true;
      btnTitlePacks.addEventListener('click', function () {
        self._playClick();
        if (self.cb && typeof self.cb.onOpenPacks === 'function') self.cb.onOpenPacks();
        else if (MC.Packs && typeof MC.Packs.openModal === 'function') MC.Packs.openModal(MC.gameInstance || null);
        else self.showToast('Resource Packs module unavailable.');
      });
      this.el.btnTitlePacks = btnTitlePacks;
    }

    // Wire Singleplayer Snapshots button
    var btnSpSnapshots = document.getElementById('btn-sp-snapshots');
    if (btnSpSnapshots && !btnSpSnapshots._mcBound) {
      btnSpSnapshots._mcBound = true;
      btnSpSnapshots.addEventListener('click', function () {
        self._playClick();
        var selId = self._selectedWorldId || null;
        var selName = '';
        if (selId && Array.isArray(self._worlds)) {
          for (var wi = 0; wi < self._worlds.length; wi++) {
            if (self._worlds[wi] && self._worlds[wi].id === selId) {
              selName = self._worlds[wi].name || '';
              break;
            }
          }
        }
        if (self.cb && typeof self.cb.onOpenSnapshots === 'function') {
          self.cb.onOpenSnapshots(selId, selName);
        } else if (MC.Snapshots && typeof MC.Snapshots.openModal === 'function') {
          MC.Snapshots.openModal(selId, selName);
        } else {
          self.showToast('Snapshots module unavailable.');
        }
      });
      this.el.btnSpSnapshots = btnSpSnapshots;
    }

    // Wire Pause v4 & Platform Infrastructure Buttons
    var btnPauseWorldMap = document.getElementById('btn-pause-worldmap');
    if (btnPauseWorldMap && !btnPauseWorldMap._mcBound) {
      btnPauseWorldMap._mcBound = true;
      btnPauseWorldMap.addEventListener('click', function () {
        self._playClick();
        if (self.cb && typeof self.cb.onOpenWorldMap === 'function') self.cb.onOpenWorldMap();
        else if (MC.WorldMap && typeof MC.WorldMap.openModal === 'function') MC.WorldMap.openModal(MC.gameInstance || null);
        else self.showToast('World Map module unavailable.');
      });
      this.el.btnPauseWorldMap = btnPauseWorldMap;
    }
    var btnPauseSnapshots = document.getElementById('btn-pause-snapshots');
    if (btnPauseSnapshots && !btnPauseSnapshots._mcBound) {
      btnPauseSnapshots._mcBound = true;
      btnPauseSnapshots.addEventListener('click', function () {
        self._playClick();
        if (self.cb && typeof self.cb.onOpenSnapshots === 'function') self.cb.onOpenSnapshots();
        else if (MC.Snapshots && typeof MC.Snapshots.openModal === 'function') MC.Snapshots.openModal();
        else self.showToast('Snapshots module unavailable.');
      });
      this.el.btnPauseSnapshots = btnPauseSnapshots;
    }
    var btnPauseRecReplay = document.getElementById('btn-pause-record-replay');
    if (btnPauseRecReplay && !btnPauseRecReplay._mcBound) {
      btnPauseRecReplay._mcBound = true;
      btnPauseRecReplay.addEventListener('click', function () {
        self._playClick();
        if (self.cb && typeof self.cb.onToggleReplayRecording === 'function') {
          self.cb.onToggleReplayRecording();
        } else if (MC.Replays) {
          if (typeof MC.Replays.isRecording === 'function' && MC.Replays.isRecording()) {
            MC.Replays.stopRecording({ openSaveDialog: true });
            self.updateReplayRecordButton(false);
          } else if (typeof MC.Replays.startRecording === 'function') {
            MC.Replays.startRecording(MC.gameInstance || null);
            self.updateReplayRecordButton(true);
          }
        }
      });
      this.el.btnPauseRecordReplay = btnPauseRecReplay;
    }
    var btnPauseReplays = document.getElementById('btn-pause-replays');
    if (btnPauseReplays && !btnPauseReplays._mcBound) {
      btnPauseReplays._mcBound = true;
      btnPauseReplays.addEventListener('click', function () {
        self._playClick();
        if (self.cb && typeof self.cb.onOpenReplays === 'function') self.cb.onOpenReplays();
        else if (MC.Replays && typeof MC.Replays.openBrowser === 'function') MC.Replays.openBrowser(MC.gameInstance || null);
        else self.showToast('Replays module unavailable.');
      });
      this.el.btnPauseReplays = btnPauseReplays;
    }
    var btnPauseInvite = document.getElementById('btn-pause-invite-friends');
    if (btnPauseInvite && !btnPauseInvite._mcBound) {
      btnPauseInvite._mcBound = true;
      btnPauseInvite.addEventListener('click', function () {
        self._playClick();
        if (self.cb && typeof self.cb.onOpenInviteFriends === 'function') self.cb.onOpenInviteFriends();
        else if (MC.Presence && typeof MC.Presence.openInviteModal === 'function') MC.Presence.openInviteModal(MC.gameInstance || null);
        else self.showToast('Sign in to invite friends.');
      });
      this.el.btnPauseInviteFriends = btnPauseInvite;
    }
    var btnPauseRealms = document.getElementById('btn-pause-realms');
    if (btnPauseRealms && !btnPauseRealms._mcBound) {
      btnPauseRealms._mcBound = true;
      btnPauseRealms.addEventListener('click', function () {
        self._playClick();
        if (self.cb && typeof self.cb.onOpenRealms === 'function') self.cb.onOpenRealms();
        else if (MC.Realms && typeof MC.Realms.openModal === 'function') MC.Realms.openModal();
        else self.showToast('Realms module unavailable.');
      });
      this.el.btnPauseRealms = btnPauseRealms;
    }
    var btnPausePacks = document.getElementById('btn-pause-packs');
    if (btnPausePacks && !btnPausePacks._mcBound) {
      btnPausePacks._mcBound = true;
      btnPausePacks.addEventListener('click', function () {
        self._playClick();
        if (self.cb && typeof self.cb.onOpenPacks === 'function') self.cb.onOpenPacks();
        else if (MC.Packs && typeof MC.Packs.openModal === 'function') MC.Packs.openModal(MC.gameInstance || null);
        else self.showToast('Resource Packs module unavailable.');
      });
      this.el.btnPausePacks = btnPausePacks;
    }
    var btnOptionsPacks = document.getElementById('btn-options-packs');
    if (btnOptionsPacks && !btnOptionsPacks._mcBound) {
      btnOptionsPacks._mcBound = true;
      btnOptionsPacks.addEventListener('click', function () {
        self._playClick();
        if (self.cb && typeof self.cb.onOpenPacks === 'function') self.cb.onOpenPacks();
        else if (MC.Packs && typeof MC.Packs.openModal === 'function') MC.Packs.openModal(MC.gameInstance || null);
        else self.showToast('Resource Packs module unavailable.');
      });
      this.el.btnOptionsPacks = btnOptionsPacks;
    }
    var btnPauseHub = document.getElementById('btn-pause-online-hub');
    if (btnPauseHub && !btnPauseHub._mcBound) {
      btnPauseHub._mcBound = true;
      btnPauseHub.addEventListener('click', function () {
        self._playClick();
        if (self.cb && typeof self.cb.onOpenOnlineHub === 'function') self.cb.onOpenOnlineHub('play');
        else self.openOnlineHub('play');
      });
      this.el.btnPauseOnlineHub = btnPauseHub;
    }
    var btnPauseSkins = document.getElementById('btn-pause-skin-studio');
    if (btnPauseSkins && !btnPauseSkins._mcBound) {
      btnPauseSkins._mcBound = true;
      btnPauseSkins.addEventListener('click', function () {
        self._playClick();
        if (self.cb && typeof self.cb.onOpenSkinStudio === 'function') self.cb.onOpenSkinStudio();
        else self.openSkinStudio();
      });
      this.el.btnPauseSkinStudio = btnPauseSkins;
    }
    var btnPauseShop = document.getElementById('btn-pause-shop');
    if (btnPauseShop && !btnPauseShop._mcBound) {
      btnPauseShop._mcBound = true;
      btnPauseShop.addEventListener('click', function () {
        self._playClick();
        if (self.cb && typeof self.cb.onOpenShop === 'function') self.cb.onOpenShop('featured');
        else self.openShop('featured');
      });
      this.el.btnPauseShop = btnPauseShop;
    }
    var btnPauseCam = document.getElementById('btn-pause-camera');
    if (btnPauseCam && !btnPauseCam._mcBound) {
      btnPauseCam._mcBound = true;
      btnPauseCam.addEventListener('click', function () {
        self._playClick();
        if (self.cb && typeof self.cb.onCycleCameraMode === 'function') self.cb.onCycleCameraMode();
      });
      this.el.btnPauseCamera = btnPauseCam;
    }
    var btnPauseEmotes = document.getElementById('btn-pause-emotes');
    if (btnPauseEmotes && !btnPauseEmotes._mcBound) {
      btnPauseEmotes._mcBound = true;
      btnPauseEmotes.addEventListener('click', function () {
        self._playClick();
        if (self.cb && typeof self.cb.onOpenEmoteWheel === 'function') self.cb.onOpenEmoteWheel();
        else self.openEmoteWheel();
      });
      this.el.btnPauseEmotes = btnPauseEmotes;
    }
    var btnPauseBp = document.getElementById('btn-pause-blueprints');
    if (btnPauseBp && !btnPauseBp._mcBound) {
      btnPauseBp._mcBound = true;
      btnPauseBp.addEventListener('click', function () {
        self._playClick();
        if (self.cb && typeof self.cb.onOpenBlueprints === 'function') self.cb.onOpenBlueprints();
        else self.openBlueprintsPanel();
      });
      this.el.btnPauseBlueprints = btnPauseBp;
    }

    // Wire Multiplayer -> Online Server List / Realms / Invite Friends buttons
    var mpOnlineBtn = document.getElementById('mp-open-online-hub-btn');
    if (mpOnlineBtn && !mpOnlineBtn._mcBound) {
      mpOnlineBtn._mcBound = true;
      mpOnlineBtn.addEventListener('click', function () {
        self._playClick();
        self.closeModal({ suppressResume: true });
        self.openOnlineHub('play');
      });
    }
    var mpRealmsBtn = document.getElementById('mp-open-realms-btn');
    if (mpRealmsBtn && !mpRealmsBtn._mcBound) {
      mpRealmsBtn._mcBound = true;
      mpRealmsBtn.addEventListener('click', function () {
        self._playClick();
        self.closeModal({ suppressResume: true });
        if (self.cb && typeof self.cb.onOpenRealms === 'function') self.cb.onOpenRealms();
        else if (MC.Realms && typeof MC.Realms.openModal === 'function') MC.Realms.openModal();
      });
    }
    var mpInviteBtn = document.getElementById('mp-invite-friends-btn');
    if (mpInviteBtn && !mpInviteBtn._mcBound) {
      mpInviteBtn._mcBound = true;
      mpInviteBtn.addEventListener('click', function () {
        self._playClick();
        if (self.cb && typeof self.cb.onOpenInviteFriends === 'function') self.cb.onOpenInviteFriends();
        else if (MC.Presence && typeof MC.Presence.openInviteModal === 'function') MC.Presence.openInviteModal(MC.gameInstance || null);
      });
    }

    // Wire Options Graphics / Voice / Skin / Controls buttons
    var btnCycleGfx = document.getElementById('btn-cycle-graphics');
    if (btnCycleGfx && !btnCycleGfx._mcBound) {
      btnCycleGfx._mcBound = true;
      var presetsOrder = ['low', 'medium', 'high'];
      var presetLabels = { low: 'Fast', medium: 'Fancy', high: 'Fabulous' };
      btnCycleGfx.addEventListener('click', function () {
        self._playClick();
        var idx = presetsOrder.indexOf(self.graphicsPreset || 'medium');
        var next = presetsOrder[(idx + 1) % presetsOrder.length];
        self.graphicsPreset = next;
        if (MC.Graphics && typeof MC.Graphics.setPreset === 'function') {
          MC.Graphics.setPreset(next);
        }
        var cfg = (MC.Graphics && typeof MC.Graphics.getConfig === 'function') ? MC.Graphics.getConfig(next) : null;
        if (cfg) {
          if (typeof cfg.renderDist === 'number') self.settings.renderDist = cfg.renderDist;
          if (typeof cfg.clouds === 'boolean') self.settings.clouds = cfg.clouds;
          if (typeof cfg.smoothLighting === 'boolean') self.settings.smoothLighting = cfg.smoothLighting;
          if (typeof cfg.particles === 'boolean') self.settings.particles = cfg.particles;
          self._syncSettingsUI();
          self._saveSettings();
        }
        self._syncGraphicsPresetUI();
        if (self.cb && typeof self.cb.onGraphicsPresetChange === 'function') {
          self.cb.onGraphicsPresetChange(next, cfg);
        }
        self.showToast('Graphics: ' + (presetLabels[next] || next));
      });
      this.el.btnCycleGraphics = btnCycleGfx;
    }

    var voiceDisabledV2 = Boolean(MC.Multiplayer && MC.Multiplayer.version >= 2);
    var btnCycleVoice = document.getElementById('btn-cycle-voice-mode');
    var ctrlRowVoice = document.getElementById('ctrl-row-voice');
    if (voiceDisabledV2) {
      if (btnCycleVoice) btnCycleVoice.classList.add('hidden');
      if (ctrlRowVoice) ctrlRowVoice.classList.add('hidden');
    } else if (btnCycleVoice && !btnCycleVoice._mcBound) {
      btnCycleVoice._mcBound = true;
      var voiceModes = ['ptt', 'open', 'muted'];
      var voiceLabels = { ptt: 'Voice: Push-to-Talk (V)', open: 'Voice: Open Mic', muted: 'Voice: Muted' };
      var vIdx = 0;
      btnCycleVoice.addEventListener('click', function () {
        self._playClick();
        vIdx = (vIdx + 1) % voiceModes.length;
        var mode = voiceModes[vIdx];
        btnCycleVoice.textContent = voiceLabels[mode];
        if (MC.Voice) {
          if (mode === 'muted' && typeof MC.Voice.setMuted === 'function') MC.Voice.setMuted(true);
          else if (typeof MC.Voice.setMode === 'function') MC.Voice.setMode(mode);
        }
      });
    }

    var btnCycleSkin = document.getElementById('btn-cycle-skin');
    if (btnCycleSkin && !btnCycleSkin._mcBound) {
      btnCycleSkin._mcBound = true;
      var skinsOrder = ['steve', 'alex', 'knight', 'explorer'];
      btnCycleSkin.addEventListener('click', function () {
        self._playClick();
        var cur = (self.settings && self.settings.playerSkin) || 'steve';
        var next = skinsOrder[(skinsOrder.indexOf(cur) + 1) % skinsOrder.length];
        self.settings.playerSkin = next;
        if (MC.SkinStudio && typeof MC.SkinStudio.applyPreset === 'function') {
          try { MC.SkinStudio.applyPreset(next === 'explorer' ? 'steve' : next); } catch (_) {}
        }
        self._syncSettingsUI();
        self._saveSettings();
        self.refreshAccountBadge();
      });
    }

    var btnCycleCam = document.getElementById('btn-cycle-camera');
    if (btnCycleCam && !btnCycleCam._mcBound) {
      btnCycleCam._mcBound = true;
      btnCycleCam.addEventListener('click', function () {
        self._playClick();
        if (self.cb && typeof self.cb.onCycleCameraMode === 'function') self.cb.onCycleCameraMode();
      });
      this.el.btnCycleCamera = btnCycleCam;
    }

    var btnOptControls = document.getElementById('btn-options-controls');
    if (btnOptControls && !btnOptControls._mcBound) {
      btnOptControls._mcBound = true;
      btnOptControls.addEventListener('click', function () {
        self._playClick();
        self.showPauseSubView('controls');
      });
    }

    // 4. Modal Host Overlays
    if (!document.getElementById('ov-v4-modal-overlay')) {
      var overlay = document.createElement('div');
      overlay.id = 'ov-v4-modal-overlay';
      overlay.className = 'ov-v4-overlay hidden';
      overlay.innerHTML =
        '<div id="ov-v4-modal-card" class="ov-v4-modal">' +
          '<div class="ov-v4-modal-hdr">' +
            '<h3 id="ov-v4-modal-title" class="ov-v4-modal-title">OpenVoxel</h3>' +
            '<button id="ov-v4-modal-close" type="button" class="ov-v4-close" title="Close (Esc)">X</button>' +
          '</div>' +
          '<div id="ov-v4-modal-body" class="ov-v4-modal-body"></div>' +
        '</div>';
      overlay.addEventListener('mousedown', function (e) {
        if (e.target === overlay) self.closeV4Modal();
      });
      document.body.appendChild(overlay);
      this.el.v4Overlay = overlay;
      this.el.v4ModalCard = document.getElementById('ov-v4-modal-card');
      this.el.v4ModalTitle = document.getElementById('ov-v4-modal-title');
      this.el.v4ModalBody = document.getElementById('ov-v4-modal-body');
      this.el.v4ModalClose = document.getElementById('ov-v4-modal-close');
      if (this.el.v4ModalClose) {
        this.el.v4ModalClose.addEventListener('click', function () {
          self._playClick();
          self.closeV4Modal();
        });
      }
    }

    if (!document.getElementById('ov-online-hub-host')) {
      var hubHost = document.createElement('div');
      hubHost.id = 'ov-online-hub-host';
      document.body.appendChild(hubHost);
      this.el.onlineHubHost = hubHost;
    }

    // 5. In-Game Online Room HUD & Mini-Game Banner
    var hudParent = this.el.hud || document.body;
    if (!document.getElementById('ov-room-hud-pill')) {
      var pill = document.createElement('div');
      pill.id = 'ov-room-hud-pill';
      pill.className = 'hidden';
      pill.innerHTML =
        '<span class="ov-room-code" id="ov-room-hud-code">----</span>' +
        '<span id="ov-room-hud-players">1p</span>' +
        '<span class="ov-room-transport" id="ov-room-hud-transport">SOLO</span>' +
        '<button type="button" class="ov-room-btn" id="ov-room-copy-invite" title="Copy Room Invite Link">Invite</button>' +
        '<button type="button" class="ov-room-btn" id="ov-room-voice-toggle" title="Toggle Voice / PTT (V) / Mute (M)">Mic: Off</button>' +
        '<button type="button" class="ov-room-btn leave" id="ov-room-leave-btn" title="Leave Online Room">Leave</button>';
      hudParent.appendChild(pill);
      this.el.roomHudPill = pill;
      this.el.roomHudCode = document.getElementById('ov-room-hud-code');
      this.el.roomHudPlayers = document.getElementById('ov-room-hud-players');
      this.el.roomHudTransport = document.getElementById('ov-room-hud-transport');
      this.el.roomCopyInvite = document.getElementById('ov-room-copy-invite');
      this.el.roomVoiceToggle = document.getElementById('ov-room-voice-toggle');
      this.el.roomLeaveBtn = document.getElementById('ov-room-leave-btn');

      if (this.el.roomVoiceToggle && voiceDisabledV2) {
        this.el.roomVoiceToggle.classList.add('hidden');
      }

      if (this.el.roomCopyInvite) {
        this.el.roomCopyInvite.addEventListener('click', function () {
          self._playClick();
          var st = (MC.Multiplayer && typeof MC.Multiplayer.getStatus === 'function') ? MC.Multiplayer.getStatus() : null;
          var code = (st && (st.roomCode || st.code || st.room)) || '';
          if (!code) return;
          var shareUrl = (typeof location !== 'undefined' && location.origin && location.origin !== 'null')
            ? (location.origin + '/?room=' + encodeURIComponent(code))
            : ('?room=' + encodeURIComponent(code));
          copyTextToClipboard(shareUrl).then(function (ok) {
            if (typeof self._flashCopiedButton === 'function') self._flashCopiedButton(self.el.roomCopyInvite, 'Copied!');
            self.showToast(ok ? ('Copied invite link for ' + code + '!') : ('Invite link: ' + shareUrl));
          });
        });
      }
      if (this.el.roomVoiceToggle) {
        this.el.roomVoiceToggle.addEventListener('click', function () {
          self._playClick();
          if (self.cb && typeof self.cb.onToggleVoice === 'function') {
            self.cb.onToggleVoice();
          } else if (MC.Voice) {
            var vst = typeof MC.Voice.getState === 'function' ? MC.Voice.getState() : null;
            if (!vst || !vst.enabled) {
              if (typeof MC.Voice.enable === 'function') MC.Voice.enable({ mode: 'ptt' });
            } else if (typeof MC.Voice.toggleMute === 'function') {
              MC.Voice.toggleMute();
            }
          }
        });
      }
      if (this.el.roomLeaveBtn) {
        this.el.roomLeaveBtn.addEventListener('click', function () {
          self._playClick();
          if (self.cb && typeof self.cb.onLeaveRoom === 'function') {
            self.cb.onLeaveRoom();
          } else if (MC.Multiplayer && typeof MC.Multiplayer.leaveRoom === 'function') {
            MC.Multiplayer.leaveRoom();
          }
        });
      }
    }

    if (!document.getElementById('ov-minigame-hud')) {
      var mgHud = document.createElement('div');
      mgHud.id = 'ov-minigame-hud';
      mgHud.className = 'hidden';
      hudParent.appendChild(mgHud);
      this.el.minigameHud = mgHud;
    }

    // 6. Live subscriptions for VC Coin badges, Skin Studio, & Voice HUD status
    if (MC.Shop && typeof MC.Shop.subscribe === 'function' && !this._shopUnsub) {
      this._shopUnsub = MC.Shop.subscribe(function () {
        self._refreshV4Badges();
        self.refreshAccountBadge();
        if (self.screen === 'modal' && self.activeModal === 'inventory') {
          self._renderPaperdoll();
        }
      });
    }
    if (MC.SkinStudio && typeof MC.SkinStudio.onSkinChange === 'function' && !this._skinStudioUnsub) {
      this._skinStudioUnsub = MC.SkinStudio.onSkinChange(function () {
        self.refreshAccountBadge();
        if (self.screen === 'modal' && self.activeModal === 'inventory') {
          self._renderPaperdoll();
        }
      });
    }
    if (MC.Voice && typeof MC.Voice.onStateChange === 'function' && !this._voiceUnsub) {
      this._voiceUnsub = MC.Voice.onStateChange(function (vst) {
        var mpSt = (MC.Multiplayer && typeof MC.Multiplayer.getStatus === 'function') ? MC.Multiplayer.getStatus() : null;
        self.updateRoomHud(mpSt, vst);
      });
    }
    this._refreshV4Badges();
    this._syncGraphicsPresetUI();
  };

  UI.prototype.setCameraMode = function (mode, label) {
    var m = ((Math.floor(mode || 0) % 3) + 3) % 3;
    this._lastCameraMode = m;
    var shortLabels = ['1st Person', '3rd Person Back', '3rd Person Front'];
    var text = 'Camera: ' + (shortLabels[m] || '1st Person') + ' (F5)';
    if (this.el && this.el.btnPauseCamera) this.el.btnPauseCamera.textContent = text;
    if (this.el && this.el.btnCycleCamera) this.el.btnCycleCamera.textContent = text;
    if (label && typeof this.showToast === 'function') {
      this.showToast(label);
    }
  };

  UI.prototype._syncWorldModePills = function () {
    if (!this.el.worldModesGrid) return;
    var btns = this.el.worldModesGrid.querySelectorAll('.ov-mode-pill');
    for (var i = 0; i < btns.length; i++) {
      btns[i].classList.toggle('selected', btns[i].dataset.worldMode === this.worldMode);
    }
  };

  UI.prototype._syncGraphicsPresetUI = function () {
    var cur = this.graphicsPreset || 'medium';
    var labels = { low: 'Fast', medium: 'Fancy', high: 'Fabulous' };
    if (this.el.btnCycleGraphics) {
      this.el.btnCycleGraphics.textContent = 'Graphics: ' + (labels[cur] || 'Fancy');
    }
  };

  UI.prototype._refreshV4Badges = function () {
    if (typeof document === 'undefined') return;
    var bal = (MC.Shop && typeof MC.Shop.getBalance === 'function') ? MC.Shop.getBalance() : 0;
    var label = formatVcBadge(bal);
    var badges = document.querySelectorAll('.js-vc-badge');
    for (var i = 0; i < badges.length; i++) {
      badges[i].textContent = label;
    }
  };

  UI.prototype.setCreateWorldParams = function (params) {
    if (!params || typeof params !== 'object') return;
    if (params.seed != null && this.el.newWorldSeed) {
      this.el.newWorldSeed.value = String(params.seed);
    }
    if (params.mode) {
      var norm = (MC.WorldModes && typeof MC.WorldModes.normalizeMode === 'function')
        ? MC.WorldModes.normalizeMode(params.mode)
        : String(params.mode).toLowerCase();
      this.worldMode = norm;
      this._syncWorldModePills();
    }
  };

  UI.prototype.isV4ModalOpen = function () {
    return !!this._v4ModalActive;
  };

  UI.prototype._prepareOpenV4Modal = function (name, title, compact, bare) {
    if (this._v4ModalActive) {
      this._cleanupV4ModalMounts();
    } else {
      this._v4ModalReturnScreen = (this.screen === 'title' || this.screen === 'pause') ? this.screen : 'playing';
    }
    if (this.screen === 'modal') {
      this._returnTempItemsToPlayer();
      this.activeModal = null;
      this.activeBlockPos = null;
    }
    this._releasePointerLockIfActive();
    this._v4ModalActive = name;
    if (this.el.crosshair) this.el.crosshair.classList.remove('visible');
    if (name !== 'online_hub' && this.el.v4Overlay) {
      if (this.el.v4ModalCard) {
        this.el.v4ModalCard.classList.toggle('compact', !!compact);
        this.el.v4ModalCard.classList.toggle('bare', !!bare);
      }
      if (this.el.v4ModalTitle) this.el.v4ModalTitle.textContent = title || 'OpenVoxel';
      if (this.el.v4ModalBody) this.el.v4ModalBody.innerHTML = '';
      this.el.v4Overlay.classList.remove('hidden');
    } else if (this.el.v4Overlay) {
      this.el.v4Overlay.classList.add('hidden');
    }
  };

  UI.prototype._cleanupV4ModalMounts = function () {
    if (this._skinStudioHandle && typeof this._skinStudioHandle.unmount === 'function') {
      try { this._skinStudioHandle.unmount(); } catch (_) {}
    }
    this._skinStudioHandle = null;
    if (this._shopHandle && typeof this._shopHandle.unmount === 'function') {
      try { this._shopHandle.unmount(); } catch (_) {}
    }
    this._shopHandle = null;
    if (this._hubController && this._v4ModalActive === 'online_hub') {
      var el = typeof this._hubController.getElement === 'function' ? this._hubController.getElement() : null;
      if (el) el.classList.remove('open');
    }
    if (this.el.v4ModalBody) this.el.v4ModalBody.innerHTML = '';
    if (this.el.v4Overlay) this.el.v4Overlay.classList.add('hidden');
  };

  UI.prototype.closeV4Modal = function (opts) {
    if (!this._v4ModalActive) return;
    var suppressResume = !!(opts && opts.suppressResume);
    var skipRestoreScreen = !!(opts && opts.skipRestoreScreen);
    this._cleanupV4ModalMounts();
    var ret = this._v4ModalReturnScreen || 'playing';
    this._v4ModalActive = null;
    this._v4ModalReturnScreen = 'playing';
    if (!skipRestoreScreen) {
      this.setScreen(ret);
    }
    if (!suppressResume && ret === 'playing' && this.cb && typeof this.cb.onCloseOverlay === 'function') {
      this.cb.onCloseOverlay();
    }
  };

  UI.prototype.openOnlineHub = function (tab, opts) {
    if (!MC.Platform || typeof MC.Platform.mountHub !== 'function') {
      this.showToast('Online Platform module unavailable.');
      return;
    }
    var self = this;
    this._prepareOpenV4Modal('online_hub', 'Online Hub', false, true);
    if (!this._hubController) {
      this._hubController = MC.Platform.mountHub(this.el.onlineHubHost || document.body, {
        onJoinRoom: function (code, roomInfo) {
          self._v4ModalActive = null;
          if (self.cb && typeof self.cb.onJoinOnlineRoom === 'function') {
            self.cb.onJoinOnlineRoom(code, roomInfo);
          }
        },
        onHostRoom: function (opts) {
          self._v4ModalActive = null;
          if (self.cb && typeof self.cb.onHostOnlineRoom === 'function') {
            self.cb.onHostOnlineRoom(opts);
          }
        },
        onCloseRoom: function (code) {
          if (self.cb && typeof self.cb.onCloseRoom === 'function') {
            return self.cb.onCloseRoom(code);
          }
          if (MC.Multiplayer && typeof MC.Multiplayer.closeRoom === 'function') {
            return MC.Multiplayer.closeRoom(code);
          }
          return Promise.resolve({ ok: false });
        },
        hasActiveWorld: function () {
          var ctx = self._getGameCtx();
          var g = ctx && ctx.game;
          var inPreview = g ? Boolean(g.isPreview) : Boolean(ctx && ctx.isPreview);
          return Boolean(ctx && ctx.world && ctx.player && !inPreview);
        },
        onQuickMatch: function (roomInfo) {
          self._v4ModalActive = null;
          if (self.cb && typeof self.cb.onJoinOnlineRoom === 'function' && roomInfo && roomInfo.code) {
            self.cb.onJoinOnlineRoom(roomInfo.code, roomInfo);
          }
        },
        onStartMiniGame: function (modeId) {
          self._v4ModalActive = null;
          if (self.cb && typeof self.cb.onStartMiniGame === 'function') {
            self.cb.onStartMiniGame(modeId);
          }
        },
        onImportSkin: function (item) {
          if (self.cb && typeof self.cb.onImportGallerySkin === 'function') {
            self.cb.onImportGallerySkin(item);
          }
        },
        onImportBlueprint: function (item) {
          if (self.cb && typeof self.cb.onImportGalleryBlueprint === 'function') {
            self.cb.onImportGalleryBlueprint(item);
          }
        },
        onAuthChange: function (user) {
          self.refreshAccountBadge();
          self.refreshWorldList();
          if (self.cb && typeof self.cb.onPlatformAuthChange === 'function') {
            self.cb.onPlatformAuthChange(user);
          }
        },
        onGetGuestData: function () {
          if (self.cb && typeof self.cb.onGetPlatformGuestData === 'function') {
            return self.cb.onGetPlatformGuestData();
          }
          var eq = (MC.Shop && typeof MC.Shop.getEquipped === 'function') ? MC.Shop.getEquipped() : null;
          var skinCompact = null;
          try {
            if (MC.SkinStudio && typeof MC.SkinStudio.exportCompactJSON === 'function') {
              skinCompact = MC.SkinStudio.exportCompactJSON();
            }
          } catch (_) {}
          return {
            coins: (MC.Shop && typeof MC.Shop.getBalance === 'function') ? MC.Shop.getBalance() : 0,
            avatarSkin: skinCompact || (self.settings && self.settings.playerSkin) || 'steve',
            cosmetics: eq && eq.netPayload ? eq.netPayload : {},
            shop: (MC.Shop && typeof MC.Shop.serializeState === 'function') ? MC.Shop.serializeState() : null,
            shopState: (MC.Shop && typeof MC.Shop.serializeState === 'function') ? MC.Shop.serializeState() : null
          };
        },
        onNotify: function (msg) {
          if (msg) self.showToast(msg);
        },
        onOpenRealms: function (realmId) {
          self.closeV4Modal({ suppressResume: true });
          if (self.cb && typeof self.cb.onOpenRealms === 'function') self.cb.onOpenRealms(realmId);
          else if (MC.Realms && typeof MC.Realms.openModal === 'function') MC.Realms.openModal();
        },
        onOpenWorldMap: function (worldId) {
          self.closeV4Modal({ suppressResume: true });
          if (self.cb && typeof self.cb.onOpenWorldMap === 'function') self.cb.onOpenWorldMap(worldId);
          else if (MC.WorldMap && typeof MC.WorldMap.openModal === 'function') MC.WorldMap.openModal(MC.gameInstance || null);
        },
        onOpenReplays: function (replayId) {
          self.closeV4Modal({ suppressResume: true });
          if (self.cb && typeof self.cb.onOpenReplays === 'function') self.cb.onOpenReplays(replayId);
          else if (MC.Replays && typeof MC.Replays.openBrowser === 'function') MC.Replays.openBrowser(MC.gameInstance || null);
        },
        onOpenPacks: function (packId) {
          self.closeV4Modal({ suppressResume: true });
          if (self.cb && typeof self.cb.onOpenPacks === 'function') self.cb.onOpenPacks(packId);
          else if (MC.Packs && typeof MC.Packs.openModal === 'function') MC.Packs.openModal(MC.gameInstance || null);
        },
        onOpenInviteFriends: function () {
          if (self.cb && typeof self.cb.onOpenInviteFriends === 'function') self.cb.onOpenInviteFriends();
          else if (MC.Presence && typeof MC.Presence.openInviteModal === 'function') MC.Presence.openInviteModal(MC.gameInstance || null);
        },
        onClose: function () {
          if (self._v4ModalActive === 'online_hub') {
            self.closeV4Modal();
          }
        }
      });
    }
    this._hubController.open(tab || 'play', opts);
  };

  UI.prototype.updateReplayRecordButton = function (isRecording) {
    var btn = this.el && this.el.btnPauseRecordReplay ? this.el.btnPauseRecordReplay : (typeof document !== 'undefined' ? document.getElementById('btn-pause-record-replay') : null);
    if (!btn) return;
    btn.textContent = isRecording ? 'Stop Recording (F9)' : 'Record Replay (F9)';
  };

  UI.prototype.openSkinStudio = function () {
    if (!MC.SkinStudio || typeof MC.SkinStudio.mount !== 'function') {
      this.showToast('Skin Studio module unavailable.');
      return;
    }
    var self = this;
    this._prepareOpenV4Modal('skin_studio', 'Skin Studio', false, true);
    this._skinStudioHandle = MC.SkinStudio.mount(this.el.v4ModalBody, {
      onSave: function (skinObj) {
        self.showToast('Saved skin "' + ((skinObj && skinObj.name) || 'Custom Skin') + '"!');
        self.refreshAccountBadge();
        if (self.cb && typeof self.cb.onSkinStudioEquip === 'function') {
          self.cb.onSkinStudioEquip(skinObj);
        }
      },
      onEquip: function (skinObj) {
        self.showToast('Equipped skin "' + ((skinObj && skinObj.name) || 'Custom Skin') + '"!');
        self.refreshAccountBadge();
        if (self.cb && typeof self.cb.onSkinStudioEquip === 'function') {
          self.cb.onSkinStudioEquip(skinObj);
        }
      },
      onPublish: function (payload) {
        if (self.cb && typeof self.cb.onPublishSkin === 'function') {
          self.cb.onPublishSkin(payload);
        } else if (MC.Platform && typeof MC.Platform.publishToGallery === 'function') {
          MC.Platform.publishToGallery({
            kind: 'skin',
            title: (payload && payload.name) || 'Custom Skin',
            data: payload && payload.compactJSON,
            thumbnail: payload && payload.pngDataUrl
          }).then(function (r) {
            self.showToast(r && r.ok ? 'Published skin to Community Gallery!' : ((r && r.error) || 'Sign in to publish skins.'));
          });
        }
      },
      onOpenShop: function (tab) {
        self.openShop(tab || 'skin');
      },
      onClose: function () {
        self.closeV4Modal();
      }
    });
  };

  UI.prototype.openShop = function (tab) {
    if (!MC.Shop || typeof MC.Shop.mount !== 'function') {
      this.showToast('Voxel Market module unavailable.');
      return;
    }
    var self = this;
    this._prepareOpenV4Modal('shop', 'Voxel Market', false, true);
    this._shopHandle = MC.Shop.mount(this.el.v4ModalBody, {
      initialTab: tab || 'featured',
      onOpenSkinStudio: function () {
        self.openSkinStudio();
      },
      onClose: function () {
        self.closeV4Modal();
      },
      onUseBlueprint: function (bpItem) {
        self.closeV4Modal();
        if (self.cb && typeof self.cb.onUseShopBlueprint === 'function') {
          self.cb.onUseShopBlueprint(bpItem);
        }
      }
    });
  };

  UI.prototype.openBlueprintsPanel = function (opts) {
    if (!MC.Blueprints) {
      this.showToast('Blueprints module unavailable.');
      return;
    }
    var self = this;
    var o = opts || {};
    this._prepareOpenV4Modal('blueprints', 'Blueprints Studio (B)', false, false);
    var body = this.el.v4ModalBody;
    if (!body) return;

    function getCombinedBlueprints() {
      var list = (MC.Blueprints && typeof MC.Blueprints.getAll === 'function') ? MC.Blueprints.getAll().slice() : [];
      if (MC.Shop && typeof MC.Shop.getUnlockedBlueprints === 'function' && typeof MC.Shop.getShopBlueprint === 'function') {
        var unlocked = MC.Shop.getUnlockedBlueprints();
        for (var ui = 0; ui < unlocked.length; ui++) {
          var item = unlocked[ui];
          var sbp = MC.Shop.getShopBlueprint(item.blueprintId || item.id);
          if (sbp && !list.some(function (x) { return x && x.id === sbp.id; })) {
            list.push(sbp);
          }
        }
      }
      return list;
    }

    function resolveBlueprintById(bpId) {
      if (!bpId) return null;
      if (MC.Shop && typeof MC.Shop.getShopBlueprint === 'function') {
        var sbp = MC.Shop.getShopBlueprint(bpId);
        if (sbp) return sbp;
      }
      return (MC.Blueprints && typeof MC.Blueprints.getById === 'function') ? MC.Blueprints.getById(bpId) : null;
    }

    function renderPanel() {
      var list = getCombinedBlueprints();
      var state = (typeof o.getState === 'function') ? o.getState() : (self.cb && typeof self.cb.getBlueprintState === 'function' ? self.cb.getBlueprintState() : {});
      var activeId = state && state.activeBlueprint ? state.activeBlueprint.id : null;
      var pos1 = state && state.pos1 ? state.pos1.join(', ') : 'Not set';
      var pos2 = state && state.pos2 ? state.pos2.join(', ') : 'Not set';
      var rotDeg = ((state && state.rotation) || 0) * 90;
      var undoCount = (state && state.undoCount) || 0;

      var itemsHtml = '';
      for (var i = 0; i < list.length; i++) {
        var bp = list[i];
        var isAct = bp.id === activeId;
        var dims = bp.size ? (bp.size[0] + 'x' + bp.size[1] + 'x' + bp.size[2]) : '?';
        var bCount = Array.isArray(bp.blocks) ? bp.blocks.length : 0;
        var tagHtml = bp.shopBlueprint
          ? ' <span style="font-size:11px;color:#aa5500;">[Market Pro]</span>'
          : (bp.builtin ? ' <span style="font-size:11px;color:#0055aa;">[Built-in]</span>' : ' <span style="font-size:11px;color:#007700;">[Saved]</span>');
        itemsHtml +=
          '<div class="ov-bp-item' + (isAct ? ' active' : '') + '">' +
            '<div>' +
              '<span>' + escapeHtml(bp.name || bp.id) + '</span>' +
              tagHtml +
              '<div style="font-size:11px;color:#606060;">' + escapeHtml(dims + ' \u00B7 ' + bCount + ' blocks') + '</div>' +
            '</div>' +
            '<div style="display:flex;gap:4px;flex-wrap:wrap;">' +
              '<button type="button" class="ov-v4-btn" data-bp-act="select" data-bp-id="' + escapeHtml(bp.id) + '">' + (isAct ? 'Selected' : 'Preview') + '</button>' +
              '<button type="button" class="ov-v4-btn" data-bp-act="export" data-bp-id="' + escapeHtml(bp.id) + '">JSON</button>' +
              '<button type="button" class="ov-v4-btn" data-bp-act="publish" data-bp-id="' + escapeHtml(bp.id) + '">Publish</button>' +
              (!bp.builtin && !bp.shopBlueprint ? '<button type="button" class="ov-v4-btn danger" data-bp-act="delete" data-bp-id="' + escapeHtml(bp.id) + '">Del</button>' : '') +
            '</div>' +
          '</div>';
      }

      body.innerHTML =
        '<div class="ov-bp-grid">' +
          '<div class="ov-bp-card">' +
            '<div style="display:flex;justify-content:space-between;align-items:center;gap:6px;flex-wrap:wrap;">' +
              '<span>Blueprint Library (' + list.length + ')</span>' +
              '<div style="display:flex;gap:6px;">' +
                '<button type="button" class="ov-v4-btn" data-bp-act="rotate">Rotate: ' + rotDeg + '&deg;</button>' +
                '<button type="button" class="ov-v4-btn" data-bp-act="paste">Paste</button>' +
                '<button type="button" class="ov-v4-btn danger" data-bp-act="undo">Undo (' + undoCount + ')</button>' +
              '</div>' +
            '</div>' +
            '<div class="ov-bp-list">' + (itemsHtml || '<div style="font-size:12px;">No blueprints available.</div>') + '</div>' +
            '<div style="font-size:11px;color:#e0e0e0;">Select a blueprint to preview. R rotates, RMB pastes, Ctrl+Z undoes.</div>' +
          '</div>' +
          '<div class="ov-bp-card">' +
            '<span>Capture Region from World</span>' +
            '<div style="font-size:12px;">Pos 1: ' + escapeHtml(pos1) + ' | Pos 2: ' + escapeHtml(pos2) + '</div>' +
            '<div style="display:flex;gap:6px;flex-wrap:wrap;">' +
              '<button type="button" class="ov-v4-btn" data-bp-act="set-pos1">Set Pos 1</button>' +
              '<button type="button" class="ov-v4-btn" data-bp-act="set-pos2">Set Pos 2</button>' +
            '</div>' +
            '<div style="display:flex;gap:6px;">' +
              '<input id="ov-bp-name-input" class="ov-v4-input" style="flex:1;" placeholder="Blueprint name" value="My Structure">' +
              '<button type="button" class="ov-v4-btn" data-bp-act="capture">Capture</button>' +
            '</div>' +
            '<span style="margin-top:4px;">JSON Import / Export</span>' +
            '<textarea id="ov-bp-json-box" class="ov-v4-input" rows="5" spellcheck="false" placeholder="Paste blueprint JSON here..."></textarea>' +
            '<div style="display:flex;gap:6px;flex-wrap:wrap;">' +
              '<button type="button" class="ov-v4-btn" data-bp-act="import">Import JSON</button>' +
              '<button type="button" class="ov-v4-btn" data-bp-act="clear-preview">Clear Preview</button>' +
            '</div>' +
          '</div>' +
        '</div>';
    }

    body.onclick = function (e) {
      var btn = e.target && e.target.closest ? e.target.closest('[data-bp-act]') : null;
      if (!btn) return;
      self._playClick();
      var act = btn.getAttribute('data-bp-act');
      var bpId = btn.getAttribute('data-bp-id');

      if (act === 'select' && bpId) {
        var chosen = resolveBlueprintById(bpId);
        if (chosen && self.cb && typeof self.cb.onSelectBlueprint === 'function') {
          self.cb.onSelectBlueprint(chosen);
        }
        self.closeV4Modal();
        return;
      }
      if (act === 'rotate') {
        if (self.cb && typeof self.cb.onRotateBlueprint === 'function') self.cb.onRotateBlueprint();
        renderPanel();
        return;
      }
      if (act === 'paste') {
        if (self.cb && typeof self.cb.onPasteBlueprint === 'function') self.cb.onPasteBlueprint();
        self.closeV4Modal();
        return;
      }
      if (act === 'undo') {
        if (self.cb && typeof self.cb.onUndoBlueprint === 'function') self.cb.onUndoBlueprint();
        renderPanel();
        return;
      }
      if (act === 'set-pos1') {
        if (self.cb && typeof self.cb.onBlueprintSetPos === 'function') self.cb.onBlueprintSetPos(1);
        renderPanel();
        return;
      }
      if (act === 'set-pos2') {
        if (self.cb && typeof self.cb.onBlueprintSetPos === 'function') self.cb.onBlueprintSetPos(2);
        renderPanel();
        return;
      }
      if (act === 'capture') {
        var nameInput = document.getElementById('ov-bp-name-input');
        var bpName = (nameInput && nameInput.value.trim()) || 'My Structure';
        if (self.cb && typeof self.cb.onBlueprintCapture === 'function') {
          self.cb.onBlueprintCapture(bpName);
        }
        renderPanel();
        return;
      }
      if (act === 'export' && bpId) {
        var expBp = resolveBlueprintById(bpId);
        if (expBp) {
          var str = MC.Blueprints.serialize(expBp);
          var box = document.getElementById('ov-bp-json-box');
          if (box) box.value = str;
          copyTextToClipboard(str).then(function (ok) {
            self.showToast(ok ? ('Copied "' + expBp.name + '" JSON!') : 'Blueprint JSON exported below.');
          });
        }
        return;
      }
      if (act === 'import') {
        var impBox = document.getElementById('ov-bp-json-box');
        var raw = impBox ? impBox.value.trim() : '';
        if (!raw) { self.showToast('Paste blueprint JSON first.'); return; }
        try {
          var parsed = MC.Blueprints.deserialize(raw);
          MC.Blueprints.saveUserBlueprint(parsed);
          if (self.cb && typeof self.cb.onSelectBlueprint === 'function') {
            self.cb.onSelectBlueprint(parsed);
          }
          self.showToast('Imported blueprint "' + parsed.name + '"!');
          renderPanel();
        } catch (err) {
          self.showToast('Invalid blueprint JSON: ' + (err && err.message ? err.message : 'parse error'));
        }
        return;
      }
      if (act === 'publish' && bpId) {
        var pubBp = resolveBlueprintById(bpId);
        if (pubBp) {
          if (self.cb && typeof self.cb.onPublishBlueprint === 'function') {
            self.cb.onPublishBlueprint(pubBp);
          } else if (MC.Platform && typeof MC.Platform.publishToGallery === 'function') {
            MC.Platform.publishToGallery({
              kind: 'blueprint',
              title: pubBp.name || pubBp.id,
              data: MC.Blueprints.serialize(pubBp)
            }).then(function (r) {
              if (r && r.ok) {
                if (MC.Shop && typeof MC.Shop.recordEvent === 'function') MC.Shop.recordEvent('blueprint_publish', 1);
                self.showToast('Published "' + pubBp.name + '" to Community Gallery!');
              } else {
                self.showToast((r && r.error) || 'Sign in to publish blueprints.');
              }
            });
          }
        }
        return;
      }
      if (act === 'delete' && bpId) {
        if (typeof MC.Blueprints.deleteUserBlueprint === 'function') {
          MC.Blueprints.deleteUserBlueprint(bpId);
          self.showToast('Deleted blueprint.');
          renderPanel();
        }
        return;
      }
      if (act === 'clear-preview') {
        if (self.cb && typeof self.cb.onSelectBlueprint === 'function') self.cb.onSelectBlueprint(null);
        self.showToast('Cleared blueprint preview.');
        renderPanel();
      }
    };

    renderPanel();
  };

  UI.prototype.openEmoteWheel = function () {
    var self = this;
    this._prepareOpenV4Modal('emote_wheel', 'Emote Wheel (G)', true, false);
    var body = this.el.v4ModalBody;
    if (!body) return;

    var emotes = [];
    if (MC.Shop && typeof MC.Shop.getEquipped === 'function') {
      var eq = MC.Shop.getEquipped();
      if (eq && eq.specs && Array.isArray(eq.specs.emotes) && eq.specs.emotes.length > 0) {
        emotes = eq.specs.emotes;
      }
    }
    if (emotes.length === 0) {
      emotes = [
        { id: 'emote_wave', name: 'Wave', icon: 'W' },
        { id: 'emote_cheer', name: 'Cheer', icon: 'C' },
        { id: 'emote_dance', name: 'Dance', icon: 'D' },
        { id: 'emote_salute', name: 'Salute', icon: 'S' },
        { id: 'emote_backflip', name: 'Backflip', icon: 'B' },
        { id: 'emote_sit', name: 'Sit', icon: 'R' }
      ];
    }

    var grid = document.createElement('div');
    grid.className = 'ov-emote-grid';
    for (var i = 0; i < emotes.length; i++) {
      (function (em, idx) {
        var tile = document.createElement('button');
        tile.type = 'button';
        tile.className = 'ov-emote-tile';
        var glyph = em.glyph || em.icon || (em.name ? em.name.charAt(0).toUpperCase() : '*');
        tile.innerHTML =
          '<span class="ov-emote-icon">' + escapeHtml(String(glyph)) + '</span>' +
          '<span class="ov-emote-name">' + escapeHtml(em.name || em.id) + '</span>' +
          '<span class="ov-emote-key">Press ' + (idx + 1) + '</span>';
        tile.addEventListener('click', function () {
          self._playClick();
          self.closeV4Modal();
          if (self.cb && typeof self.cb.onTriggerEmote === 'function') {
            self.cb.onTriggerEmote(em.id, em);
          }
        });
        grid.appendChild(tile);
      })(emotes[i], i);
    }
    body.appendChild(grid);
  };

  UI.prototype._flashCopiedButton = function (btn, label) {
    if (!btn) return;
    if (!btn._origLabel) btn._origLabel = btn.textContent;
    if (btn._copyFlashTimer) {
      clearTimeout(btn._copyFlashTimer);
      btn._copyFlashTimer = null;
    }
    btn.textContent = label || 'Copied!';
    btn.style.borderColor = '#55ff55';
    btn.style.color = '#55ff55';
    btn._copyFlashTimer = setTimeout(function () {
      btn._copyFlashTimer = null;
      btn.textContent = btn._origLabel || btn.textContent;
      btn.style.borderColor = '';
      btn.style.color = '';
    }, 1500);
  };

  UI.prototype._bindPauseMultiplayerStrip = function () {
    if (this._pauseMpBound || typeof document === 'undefined') return;
    var strip = document.getElementById('pause-mp-strip');
    if (!strip) return;
    this._pauseMpBound = true;
    var self = this;
    var copyCodeBtn = document.getElementById('pause-mp-copy-code');
    var copyLinkBtn = document.getElementById('pause-mp-copy-link');
    var pvpBtn = document.getElementById('pause-mp-pvp');
    var leaveBtn = document.getElementById('pause-mp-leave');
    var closeBtn = document.getElementById('pause-mp-close');

    if (copyCodeBtn) {
      copyCodeBtn.addEventListener('click', function () {
        self._playClick();
        var st = (MC.Multiplayer && typeof MC.Multiplayer.getStatus === 'function') ? MC.Multiplayer.getStatus() : null;
        var code = (st && (st.roomCode || st.code)) || '';
        if (!code) return;
        copyTextToClipboard(code).then(function (ok) {
          self._flashCopiedButton(copyCodeBtn, 'Copied!');
          self.showToast(ok ? ('Copied room code: ' + code) : ('Room code: ' + code));
        });
      });
    }
    if (copyLinkBtn) {
      copyLinkBtn.addEventListener('click', function () {
        self._playClick();
        var st = (MC.Multiplayer && typeof MC.Multiplayer.getStatus === 'function') ? MC.Multiplayer.getStatus() : null;
        var code = (st && (st.roomCode || st.code)) || '';
        if (!code) return;
        var shareUrl = (typeof location !== 'undefined' && location.origin && location.origin !== 'null')
          ? (location.origin + '/?room=' + encodeURIComponent(code))
          : ('?room=' + encodeURIComponent(code));
        copyTextToClipboard(shareUrl).then(function (ok) {
          self._flashCopiedButton(copyLinkBtn, 'Copied!');
          self.showToast(ok ? ('Copied invite link for ' + code + '!') : ('Link: ' + shareUrl));
        });
      });
    }
    if (pvpBtn) {
      pvpBtn.addEventListener('click', function () {
        self._playClick();
        if (!MC.Multiplayer || typeof MC.Multiplayer.setPvpEnabled !== 'function') return;
        var st = typeof MC.Multiplayer.getStatus === 'function' ? MC.Multiplayer.getStatus() : null;
        if (!st || !(st.isOwner || st.isHost)) {
          self.showToast('Only the room host can toggle PvP.');
          return;
        }
        var nextPvp = !MC.Multiplayer.isPvpEnabled();
        Promise.resolve(MC.Multiplayer.setPvpEnabled(nextPvp)).then(function (res) {
          var updatedSt = typeof MC.Multiplayer.getStatus === 'function' ? MC.Multiplayer.getStatus() : st;
          self.updatePauseMultiplayerStrip(updatedSt);
          if (res && res.ok) {
            self.showToast('PvP ' + (res.pvpEnabled ? 'Enabled' : 'Disabled') + ' for this room.');
          } else if (res && res.error) {
            self.showToast(res.error);
          }
        });
      });
    }
    if (leaveBtn) {
      leaveBtn.addEventListener('click', function () {
        self._playClick();
        if (self.cb && typeof self.cb.onQuitToTitle === 'function') {
          self.cb.onQuitToTitle();
        } else if (self.cb && typeof self.cb.onLeaveRoom === 'function') {
          self.cb.onLeaveRoom();
        }
      });
    }
    if (closeBtn) {
      closeBtn.addEventListener('click', function () {
        self._playClick();
        if (self.cb && typeof self.cb.onCloseRoom === 'function') {
          self.cb.onCloseRoom();
        } else if (MC.Multiplayer && typeof MC.Multiplayer.closeRoom === 'function') {
          MC.Multiplayer.closeRoom();
        }
      });
    }
  };

  UI.prototype.updatePauseMultiplayerStrip = function (mpStatus) {
    if (typeof document === 'undefined') return;
    this._bindPauseMultiplayerStrip();
    var strip = document.getElementById('pause-mp-strip');
    if (!strip) return;
    var connected = !!(mpStatus && mpStatus.connected && (mpStatus.roomCode || mpStatus.code));
    strip.classList.toggle('hidden', !connected);
    if (!connected) return;
    var dotEl = document.getElementById('pause-mp-dot');
    var codeEl = document.getElementById('pause-mp-code');
    var visEl = document.getElementById('pause-mp-vis');
    var transportEl = document.getElementById('pause-mp-transport');
    var playersEl = document.getElementById('pause-mp-players');
    var pvpBtn = document.getElementById('pause-mp-pvp');
    var connNote = document.getElementById('pause-mp-conn-note');
    var ownerNote = document.getElementById('pause-mp-owner-note');
    var closeBtn = document.getElementById('pause-mp-close');
    var code = mpStatus.roomCode || mpStatus.code || 'ROOM';
    var pCount = mpStatus.playerCount || ((mpStatus.peerCount || 0) + 1);
    var maxP = mpStatus.maxPlayers || 8;
    var isOwnerOrHost = Boolean(mpStatus.isOwner || mpStatus.isHost);
    var isReconnecting = mpStatus.connectionState === 'reconnecting' || mpStatus.status === 'reconnecting';
    var vis = String(mpStatus.visibility || 'public').toLowerCase();
    var pvpOn = mpStatus.pvpEnabled !== undefined ? Boolean(mpStatus.pvpEnabled) : true;
    var ws = mpStatus.webrtcStats || (MC.Multiplayer && typeof MC.Multiplayer.getTransportStats === 'function' ? MC.Multiplayer.getTransportStats() : null);
    var transportLabel = isReconnecting
      ? 'RECONNECTING'
      : (mpStatus.transportLabel || (MC.MPWebRTCFastPath && ws ? MC.MPWebRTCFastPath.formatBadgeText(ws) : 'HTTP'));
    var transportColor = isReconnecting
      ? '#ffaa00'
      : (ws && ws.transport === 'p2p' ? '#55ff55' : (ws && ws.transport === 'hybrid' ? '#55ffff' : (ws && ws.transport === 'solo' ? '#aaaaaa' : '#ffaa00')));

    strip.style.borderColor = isReconnecting ? '#ffaa00' : '#55ff55';
    if (dotEl) {
      dotEl.style.background = isReconnecting ? '#ffaa00' : '#55ff55';
      dotEl.style.boxShadow = isReconnecting ? '0 0 6px #ffaa00' : '0 0 6px #55ff55';
    }
    if (codeEl) codeEl.textContent = String(code);
    if (visEl) {
      visEl.textContent = vis === 'friends' ? 'FRIENDS' : (vis === 'private' ? 'PRIVATE' : 'PUBLIC');
      visEl.style.borderColor = vis === 'friends' ? '#ffff55' : (vis === 'private' ? '#aaaaaa' : '#55ff55');
      visEl.style.color = vis === 'friends' ? '#ffff55' : (vis === 'private' ? '#dddddd' : '#55ff55');
    }
    if (transportEl) {
      transportEl.textContent = transportLabel;
      transportEl.style.color = transportColor;
      transportEl.style.borderColor = transportColor;
    }
    if (playersEl) playersEl.textContent = isReconnecting ? 'Reconnecting...' : (pCount + '/' + maxP + ' players');
    if (pvpBtn) {
      pvpBtn.textContent = pvpOn ? 'PvP: ON' : 'PvP: OFF';
      pvpBtn.disabled = !isOwnerOrHost;
      pvpBtn.style.opacity = isOwnerOrHost ? '1' : '0.72';
      pvpBtn.title = isOwnerOrHost ? 'Toggle Player-vs-Player Combat' : 'PvP setting (Host controlled)';
    }
    if (connNote) connNote.classList.toggle('hidden', !isReconnecting);
    if (ownerNote) ownerNote.classList.toggle('hidden', !isOwnerOrHost);
    if (closeBtn) closeBtn.classList.toggle('hidden', !isOwnerOrHost);
  };

  UI.prototype.updateRoomHud = function (mpStatus, voiceState) {
    if (typeof this.updatePauseMultiplayerStrip === 'function') {
      this.updatePauseMultiplayerStrip(mpStatus);
    }
    if (!this.el.roomHudPill) return;
    var connected = !!(mpStatus && mpStatus.connected && (mpStatus.roomCode || mpStatus.room));
    this.el.roomHudPill.classList.toggle('hidden', !connected);
    if (typeof document !== 'undefined' && document.body && document.body.classList) {
      document.body.classList.toggle('ov-room-pill-active', connected);
    }
    if (!connected) return;

    var code = mpStatus.roomCode || mpStatus.room || 'ROOM';
    var pCount = (Array.isArray(mpStatus.peers) ? mpStatus.peers.length : (mpStatus.peerCount || 0)) + 1;
    var isReconnecting = mpStatus.connectionState === 'reconnecting' || mpStatus.status === 'reconnecting';
    if (this.el.roomHudCode) this.el.roomHudCode.textContent = String(code);
    if (this.el.roomHudPlayers) {
      this.el.roomHudPlayers.textContent = isReconnecting ? 'Reconnecting...' : (pCount + 'p');
      this.el.roomHudPlayers.style.color = isReconnecting ? '#ffaa00' : '';
    }
    if (this.el.roomHudTransport) {
      var ws = mpStatus.webrtcStats || (MC.Multiplayer && typeof MC.Multiplayer.getTransportStats === 'function' ? MC.Multiplayer.getTransportStats() : null);
      var tLabel = isReconnecting
        ? 'Reconnecting'
        : (mpStatus.transportLabel || (MC.MPWebRTCFastPath && ws ? MC.MPWebRTCFastPath.formatBadgeText(ws) : 'HTTP'));
      var tColor = isReconnecting
        ? '#ffaa00'
        : (ws && ws.transport === 'p2p' ? '#55ff55' : (ws && ws.transport === 'hybrid' ? '#55ffff' : (ws && ws.transport === 'solo' ? '#aaaaaa' : '#ffaa00')));
      this.el.roomHudTransport.textContent = tLabel;
      this.el.roomHudTransport.style.color = tColor;
      this.el.roomHudTransport.style.borderColor = tColor;
    }

    var voiceDisabledV2 = Boolean(MC.Multiplayer && MC.Multiplayer.version >= 2);
    if (this.el.roomVoiceToggle) {
      this.el.roomVoiceToggle.classList.toggle('hidden', voiceDisabledV2);
      if (voiceDisabledV2) return;
      var vst = voiceState || (MC.Voice && typeof MC.Voice.getState === 'function' ? MC.Voice.getState() : null);
      this.el.roomVoiceToggle.classList.remove('live', 'muted');
      if (!vst || !vst.enabled) {
        this.el.roomVoiceToggle.textContent = 'Mic: Off';
      } else if (vst.muted) {
        this.el.roomVoiceToggle.textContent = 'Muted (M)';
        this.el.roomVoiceToggle.classList.add('muted');
      } else if (vst.transmitting) {
        this.el.roomVoiceToggle.textContent = 'Speaking';
        this.el.roomVoiceToggle.classList.add('live');
      } else {
        this.el.roomVoiceToggle.textContent = vst.mode === 'open' ? 'Mic: Open' : 'PTT (V)';
        this.el.roomVoiceToggle.classList.add('live');
      }
    }
  };

  UI.prototype.updateMinigameHud = function (status) {
    if (!this.el.minigameHud) return;
    if (!status || !status.mode || status.phase === 'ended' || status.finished) {
      if (status && status.winner) {
        this.el.minigameHud.classList.remove('hidden');
        this.el.minigameHud.textContent = String(status.mode || 'Match').toUpperCase() + ' - Winner: ' + status.winner + '!';
        return;
      }
      this.el.minigameHud.classList.add('hidden');
      return;
    }
    this.el.minigameHud.classList.remove('hidden');
    var label = String(status.mode).replace(/_/g, ' ').toUpperCase();
    var parts = [label];
    if (status.theme) parts.push('Theme: ' + status.theme);
    if (typeof status.timeRemaining === 'number' && isFinite(status.timeRemaining)) {
      parts.push(formatDurationMSS(Math.max(0, status.timeRemaining)));
    }
    if (typeof status.aliveCount === 'number') {
      parts.push('Alive: ' + status.aliveCount);
    }
    this.el.minigameHud.textContent = parts.join(' \u00B7 ');
  };

  // Static convenience hooks for cloud_worlds.js & external v4 modules
  UI.refreshAccountBadge = function () {
    if (UI._instance && typeof UI._instance.refreshAccountBadge === 'function') {
      UI._instance.refreshAccountBadge();
    }
  };
  UI.openAccountModal = function (defaultTab, statusMsg) {
    if (UI._instance && typeof UI._instance.openAccountModal === 'function') {
      UI._instance.openAccountModal(defaultTab, statusMsg);
    }
  };
  UI.refreshWorldList = function () {
    if (UI._instance && typeof UI._instance.refreshWorldList === 'function') {
      UI._instance.refreshWorldList();
    }
  };

  UI.svgArmor = svgArmor;
  UI.svgAbsorptionHeart = svgAbsorptionHeart;
  MC.Commands = Commands;
  MC.UI = UI;
})(typeof window !== 'undefined' ? (window.MC = window.MC || {}) : (globalThis.MC = globalThis.MC || {}));
