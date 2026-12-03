(function (MC) {
  'use strict';

  var SETTINGS_KEY = 'open_minecraft_settings_v1';
  var DEFAULT_SETTINGS = {
    renderDist: 6,
    fov: 75,
    sensitivity: 1.0,
    masterVolume: 0.7,
    music: true,
    clouds: true,
    particles: true
  };

  var SPLASHES = [
    '100% Pure WebGL2 &middot; Zero Dependencies!',
    'Dual-Channel Flood-Fill Lighting!',
    'Single-File Voxel Engine!',
    'Craft, Smelt, Explore, Survive!',
    'Procedural 16x16 Pixel Art!',
    'Try /help for Slash Commands!'
  ];

  // Crisp 9x9 pixel-art SVG builders for Hearts, Hunger Drumsticks, and Oxygen Bubbles
  function svgHeart(state) {
    var fill = state === 'full' ? '#dc2626' : (state === 'half' ? '#dc2626' : '#262626');
    var hi = state === 'empty' ? '#404040' : '#fca5a5';
    var rightFill = state === 'full' ? '#b91c1c' : '#262626';
    return (
      '<svg class="hud-icon" viewBox="0 0 9 9" shape-rendering="crispEdges">' +
      '<path fill="#111111" d="M2 0h2v1h1V0h2v1h1v1h1v3H8v1H7v1H6v1H5v1H4V8H3V7H2V6H1V5H0V2h1V1h1z"/>' +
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

  function $(id) { return document.getElementById(id); }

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
    return { id: id, name: 'Item ' + id, isBlock: id < 100, maxStack: 64, durability: 0 };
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
        world.setBlock(wx, wy, wz, isBorder ? obsidianId : B.AIR, { recordMod: true, ensureChunk: true });
      }
    }

    var lit = false;
    if (typeof world.tryActivatePortal === 'function') {
      lit = !!world.tryActivatePortal(baseX, baseY + 1, baseZ);
    }
    if (!lit) {
      for (var pv = 1; pv <= 3; pv++) {
        for (var pu = 0; pu <= 1; pu++) {
          world.setBlock(baseX + rightX * pu, baseY + pv, baseZ + rightZ * pu, portalId, { recordMod: true, ensureChunk: true });
        }
      }
    }
    if (audio) {
      try {
        if (typeof audio.playFlint === 'function') audio.playFlint();
        if (typeof audio.playPortal === 'function') audio.playPortal();
      } catch (_) {}
    }
    return [baseX, baseY, baseZ];
  }

  function cloneItem(item) {
    if (!item) return null;
    var out = { id: item.id, count: item.count };
    if (item.durability != null) out.durability = item.durability;
    if (item.maxDurability != null) out.maxDurability = item.maxDurability;
    return out;
  }

  function makeItem(id, count) {
    var info = getItemInfo(id);
    var item = { id: id, count: count || 1 };
    if (info && info.durability && info.durability > 0) {
      item.durability = info.durability;
      item.maxDurability = info.durability;
    }
    return item;
  }

  function canStackTogether(a, b) {
    if (!a || !b) return false;
    if (a.id !== b.id) return false;
    if (maxStackOf(a.id) <= 1) return false;
    if ((a.durability != null || b.durability != null) && a.durability !== b.durability) return false;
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
    if (MC.Noise && typeof MC.Noise.stringToSeed === 'function') {
      return MC.Noise.stringToSeed(s);
    }
    if (/^-?\d+$/.test(s)) {
      var n = parseInt(s, 10);
      if (isFinite(n)) return (n | 0) || 1337;
    }
    var h = 2166136261;
    for (var i = 0; i < s.length; i++) {
      h ^= s.charCodeAt(i);
      h = Math.imul(h, 16777619);
    }
    return (h >>> 0) % 2147483647 || 1337;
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
        if (ui) ui.addChatMessage('<Player> ' + trimmed, 'normal');
        return { ok: true, message: trimmed };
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
          'Commands:',
          '/time set day|noon|sunset|night|midnight|<0..1>',
          '/gamemode survival|creative|s|c',
          '/tp <x> <y> <z>  (supports ~ relative)',
          '/give <item_name_or_id> [count]',
          '/weather clear|rain|snow',
          '/dimension overworld|nether  |  /portal  |  /xp <amount>',
          '/seed  |  /save  |  /spawn <pig|cow|sheep|zombie|creeper|skeleton>'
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
        var mobType = (args[0] || '').toLowerCase();
        var allowed = ['pig', 'cow', 'sheep', 'zombie', 'creeper', 'skeleton'];
        if (allowed.indexOf(mobType) === -1) {
          return reply(false, 'Usage: /spawn <pig|cow|sheep|zombie|creeper|skeleton>');
        }
        var qty = args[1] && /^\d+$/.test(args[1]) ? Math.max(1, Math.min(12, parseInt(args[1], 10))) : 1;
        var spawned = 0;
        for (var k = 0; k < qty; k++) {
          if (game && typeof game.spawnMob === 'function') {
            if (game.spawnMob(mobType)) spawned++;
          } else if (entities && player) {
            var yaw = player.yaw || 0;
            var dist = 3.5 + k * 1.1;
            var sx = (player.x || 0) + Math.sin(yaw) * dist;
            var sz = (player.z || 0) - Math.cos(yaw) * dist;
            var sy = (player.y || 64) + 0.5;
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
        if (!targetDim) return reply(false, 'Usage: /dimension overworld|nether');
        if (game && typeof game.setDimension === 'function') {
          game.setDimension(targetDim);
          return reply(true, 'Switched dimension to ' + (targetDim === 'nether' ? 'The Nether' : 'Overworld'));
        }
        if (world && typeof world.switchDimension === 'function') {
          var dest = world.switchDimension(targetDim, player ? player.x : 0, player ? player.z : 0);
          if (player && dest) {
            player.x = Array.isArray(dest) ? dest[0] : (dest.x != null ? dest.x : player.x);
            player.y = Array.isArray(dest) ? dest[1] : (dest.y != null ? dest.y : player.y);
            player.z = Array.isArray(dest) ? dest[2] : (dest.z != null ? dest.z : player.z);
          }
          return reply(true, 'Switched dimension to ' + (targetDim === 'nether' ? 'The Nether' : 'Overworld'));
        }
        if (world) {
          world.dimension = targetDim;
          return reply(true, 'Switched dimension to ' + (targetDim === 'nether' ? 'The Nether' : 'Overworld'));
        }
        return reply(false, 'World unavailable for dimension travel.');
      }

      if (cmd === 'portal') {
        if (game && typeof game.buildPortal === 'function') {
          var pRes = game.buildPortal();
          if (pRes && pRes.pos) {
            return reply(true, 'Built & lit Nether Portal at ' + pRes.pos[0] + ', ' + pRes.pos[1] + ', ' + pRes.pos[2]);
          }
          return reply(true, 'Built & lit Nether Portal ahead of you.');
        }
        if (world && player) {
          var pPos = buildPortalInWorld(world, player, ctx.audio || (game && game.audio));
          if (pPos) {
            return reply(true, 'Built & lit Nether Portal at ' + pPos[0] + ', ' + pPos[1] + ', ' + pPos[2]);
          }
        }
        return reply(false, 'Cannot build portal right now.');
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
    this.activeModal = null; // null | 'inventory' | 'creative' | 'crafting' | 'furnace' | 'chest'
    this.activeBlockPos = null; // [bx, by, bz] for chest/furnace
    this.createMode = 'survival';
    this.f3Visible = false;

    this.cursorItem = null;
    this.craftGrid = new Array(9).fill(null);
    this.craftSize = 2;
    this.craftOutput = null;
    this.recipeCraftableOnly = false;

    this._lastHearts = -1;
    this._lastHunger = -1;
    this._lastAir = -1;
    this._lastArmor = -1;
    this._lastXpLevel = -1;
    this._lastXpPct = -1;
    this._lastMode = '';
    this._lastHotbarSig = '';
    this._lastSelectedId = -1;
    this._itemToastTimer = null;
    this._toastTimer = null;
    this._f3Accum = 0;
    this._chatHistory = [];
    this._chatHistIdx = -1;
    this._invDirty = true;
    this._mouseX = 0;
    this._mouseY = 0;

    this._cacheEls();
    this._initSplash();
    this._buildHotbarDOM();
    this._buildStaticModalGrids();
    this._bindEvents();
    this._syncSettingsUI();
  }

  UI.prototype._cacheEls = function () {
    this.el = {
      underwater: $('underwater-overlay'),
      lava: $('lava-overlay'),
      damage: $('damage-vignette'),
      portal: $('portal-overlay'),
      sleep: $('sleep-overlay'),
      crosshair: $('crosshair'),
      bowReticle: $('bow-reticle'),
      bowReticleArc: $('bow-reticle-arc'),
      bowTickT: $('bow-tick-t'),
      bowTickB: $('bow-tick-b'),
      bowTickL: $('bow-tick-l'),
      bowTickR: $('bow-tick-r'),
      hud: $('hud'),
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
      setMusic: $('set-music'),
      setClouds: $('set-clouds'),
      setParticles: $('set-particles'),

      modalBackdrop: $('modal-backdrop'),
      modalTitle: $('modal-title'),
      modalTabs: $('modal-tabs'),
      tabInvSurvival: $('tab-inv-survival'),
      tabInvCreative: $('tab-inv-creative'),
      modalClose: $('modal-close'),
      recipePanel: $('recipe-book-panel'),
      btnRecipeFilter: $('btn-recipe-filter'),
      recipeSearch: $('recipe-search'),
      recipeList: $('recipe-list'),

      viewInventory: $('view-inventory'),
      armorSlotsGrid: $('armor-slots-grid'),
      invArmorBadge: $('inv-armor-badge'),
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

  UI.prototype._initSplash = function () {
    if (this.el.titleSplash) {
      this.el.titleSplash.innerHTML = SPLASHES[Math.floor(Math.random() * SPLASHES.length)];
    }
  };

  UI.prototype._loadSettings = function () {
    var s = Object.assign({}, DEFAULT_SETTINGS);
    try {
      if (MC.Storage && typeof MC.Storage.loadSettings === 'function') {
        var st = MC.Storage.loadSettings();
        if (st && typeof st === 'object') {
          if (typeof st.renderDist === 'number') s.renderDist = Math.max(3, Math.min(10, Math.round(st.renderDist)));
          if (typeof st.fovDeg === 'number') s.fov = Math.max(60, Math.min(100, Math.round(st.fovDeg)));
          if (typeof st.sensitivity === 'number') {
            var mult = st.sensitivity < 0.05 ? (st.sensitivity / 0.0022) : st.sensitivity;
            s.sensitivity = Math.max(0.2, Math.min(2.5, Math.round(mult * 10) / 10));
          }
          if (typeof st.masterVolume === 'number') s.masterVolume = Math.max(0, Math.min(1, st.masterVolume));
          if (typeof st.musicEnabled === 'boolean') s.music = st.musicEnabled;
          if (typeof st.clouds === 'boolean') s.clouds = st.clouds;
          if (typeof st.particles === 'boolean') s.particles = st.particles;
          return s;
        }
      }
      var raw = window.localStorage && window.localStorage.getItem(SETTINGS_KEY);
      if (raw) {
        var parsed = JSON.parse(raw);
        if (parsed && typeof parsed === 'object') {
          if (typeof parsed.renderDist === 'number') s.renderDist = Math.max(3, Math.min(10, Math.round(parsed.renderDist)));
          if (typeof parsed.fov === 'number') s.fov = Math.max(60, Math.min(100, Math.round(parsed.fov)));
          if (typeof parsed.sensitivity === 'number') s.sensitivity = Math.max(0.2, Math.min(2.5, parsed.sensitivity));
          if (typeof parsed.masterVolume === 'number') s.masterVolume = Math.max(0, Math.min(1, parsed.masterVolume));
          if (typeof parsed.music === 'boolean') s.music = parsed.music;
          if (typeof parsed.clouds === 'boolean') s.clouds = parsed.clouds;
          if (typeof parsed.particles === 'boolean') s.particles = parsed.particles;
        }
      }
    } catch (_) {}
    return s;
  };

  UI.prototype._saveSettings = function () {
    try {
      if (MC.Storage && typeof MC.Storage.saveSettings === 'function') {
        MC.Storage.saveSettings({
          renderDist: this.settings.renderDist,
          fovDeg: this.settings.fov,
          sensitivity: this.settings.sensitivity * 0.0022,
          masterVolume: this.settings.masterVolume,
          musicEnabled: this.settings.music,
          clouds: this.settings.clouds,
          particles: this.settings.particles
        });
      }
      if (window.localStorage) {
        window.localStorage.setItem(SETTINGS_KEY, JSON.stringify(this.settings));
      }
    } catch (_) {}
    if (this.cb.onSettingsChange) this.cb.onSettingsChange(this.settings);
  };

  UI.prototype._syncSettingsUI = function () {
    var s = this.settings;
    this.el.setRenderDist.value = String(s.renderDist);
    this.el.valRenderDist.textContent = s.renderDist + ' chunks';
    this.el.setFov.value = String(s.fov);
    this.el.valFov.textContent = s.fov + '\u00B0';
    this.el.setSensitivity.value = String(s.sensitivity);
    this.el.valSensitivity.textContent = s.sensitivity.toFixed(1) + 'x';
    this.el.setVolume.value = String(Math.round(s.masterVolume * 100));
    this.el.valVolume.textContent = Math.round(s.masterVolume * 100) + '%';
    this.el.setMusic.textContent = s.music ? 'ON' : 'OFF';
    this.el.setClouds.textContent = s.clouds ? 'ON' : 'OFF';
    this.el.setParticles.textContent = s.particles ? 'ON' : 'OFF';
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
    if (!this.el.toastBanner) return;
    this.el.toastBanner.textContent = msg;
    this.el.toastBanner.classList.add('visible');
    if (this._toastTimer) clearTimeout(this._toastTimer);
    var self = this;
    this._toastTimer = setTimeout(function () {
      self.el.toastBanner.classList.remove('visible');
    }, 2400);
  };

  UI.prototype._playClick = function () {
    if (this.cb.onClickSound) this.cb.onClickSound();
  };

  // ==================== HOTBAR & SLOT RENDERING ====================
  UI.prototype._buildHotbarDOM = function () {
    this.hotbarSlotEls = [];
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
    var name = info ? info.name : ('#' + item.id);
    var iconUrl = this.icons[item.id];
    var graphic = iconUrl
      ? '<img class="slot-icon" src="' + iconUrl + '" alt="' + escapeHtml(name) + '">'
      : '<div class="slot-fallback" style="background:' + hashColorForId(item.id) + '">' + escapeHtml(getFallbackAbbrev(name)) + '</div>';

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
    return graphic + countHtml + durHtml;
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

    this.craft2Els = [];
    this.el.craft2Grid.innerHTML = '';
    for (var i = 0; i < 4; i++) {
      var s2 = createSlot('craft', i);
      this.el.craft2Grid.appendChild(s2);
      this.craft2Els.push(s2);
    }
    this._attachSlotEvents(this.el.craft2Out, 'craftOut', 0);

    this.craft3Els = [];
    this.el.craft3Grid.innerHTML = '';
    for (var j = 0; j < 9; j++) {
      var s3 = createSlot('craft', j);
      this.el.craft3Grid.appendChild(s3);
      this.craft3Els.push(s3);
    }
    this._attachSlotEvents(this.el.craft3Out, 'craftOut', 0);

    this._attachSlotEvents(this.el.furnaceIn, 'furnace', 0);
    this._attachSlotEvents(this.el.furnaceFuel, 'furnace', 1);
    this._attachSlotEvents(this.el.furnaceOut, 'furnace', 2);

    this.chestEls = [];
    this.el.chestGrid.innerHTML = '';
    for (var c = 0; c < 27; c++) {
      var sc = createSlot('chest', c);
      this.el.chestGrid.appendChild(sc);
      this.chestEls.push(sc);
    }

    this.playerSlotEls = new Array(36);
    this.el.playerMainGrid.innerHTML = '';
    for (var m = 9; m < 36; m++) {
      var sm = createSlot('player', m);
      this.el.playerMainGrid.appendChild(sm);
      this.playerSlotEls[m] = sm;
    }
    this.el.playerHotbarGrid.innerHTML = '';
    for (var h = 0; h < 9; h++) {
      var sh = createSlot('player', h);
      this.el.playerHotbarGrid.appendChild(sh);
      this.playerSlotEls[h] = sh;
    }
  };

  UI.prototype._attachSlotEvents = function (el, container, index) {
    var self = this;
    el.addEventListener('contextmenu', function (e) { e.preventDefault(); });
    el.addEventListener('mousedown', function (e) {
      e.preventDefault();
      e.stopPropagation();
      self._onSlotMouseDown(container, index, e.button, e.shiftKey);
    });
    el.addEventListener('mouseenter', function () {
      var item = self._getSlotItem(container, index);
      if (item) self._showTooltip(item);
      else self._hideTooltip();
    });
    el.addEventListener('mouseleave', function () {
      self._hideTooltip();
    });
  };

  // ==================== EVENT BINDING ====================
  UI.prototype._bindEvents = function () {
    var self = this;

    // Title screen actions
    this.el.btnQuickPlay.addEventListener('click', function () {
      self._playClick();
      if (self.cb.onQuickPlay) self.cb.onQuickPlay('survival');
    });
    this.el.btnQuickCreative.addEventListener('click', function () {
      self._playClick();
      if (self.cb.onQuickPlay) self.cb.onQuickPlay('creative');
    });

    this.el.modeSurvival.addEventListener('click', function () {
      self._playClick();
      self.createMode = 'survival';
      self.el.modeSurvival.classList.add('selected');
      self.el.modeCreative.classList.remove('selected');
    });
    this.el.modeCreative.addEventListener('click', function () {
      self._playClick();
      self.createMode = 'creative';
      self.el.modeCreative.classList.add('selected');
      self.el.modeSurvival.classList.remove('selected');
    });

    this.el.createForm.addEventListener('submit', function (e) {
      e.preventDefault();
      self._playClick();
      var name = (self.el.newWorldName.value || '').trim() || 'New World';
      var seed = parseSeedValue(self.el.newWorldSeed.value);
      if (self.cb.onCreateWorld) {
        self.cb.onCreateWorld({ name: name, seed: seed, mode: self.createMode });
      }
    });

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

    // Pause screen actions
    this.el.btnResume.addEventListener('click', function () {
      self._playClick();
      if (self.cb.onResume) self.cb.onResume();
    });
    this.el.btnSaveWorld.addEventListener('click', function () {
      self._playClick();
      if (self.cb.onSaveWorld) self.cb.onSaveWorld();
    });
    this.el.btnOpenSettings.addEventListener('click', function () {
      self._playClick();
      self.showPauseSubView('settings');
    });
    this.el.btnOpenControls.addEventListener('click', function () {
      self._playClick();
      self.showPauseSubView('controls');
    });
    this.el.btnSettingsBack.addEventListener('click', function () {
      self._playClick();
      self.showPauseSubView('main');
    });
    this.el.btnControlsBack.addEventListener('click', function () {
      self._playClick();
      self.showPauseSubView('main');
    });
    this.el.btnQuitTitle.addEventListener('click', function () {
      self._playClick();
      if (self.cb.onQuitToTitle) self.cb.onQuitToTitle();
    });

    // Settings controls
    this.el.setRenderDist.addEventListener('input', function () {
      self.settings.renderDist = parseInt(self.el.setRenderDist.value, 10);
      self._syncSettingsUI();
      self._saveSettings();
    });
    this.el.setFov.addEventListener('input', function () {
      self.settings.fov = parseInt(self.el.setFov.value, 10);
      self._syncSettingsUI();
      self._saveSettings();
    });
    this.el.setSensitivity.addEventListener('input', function () {
      self.settings.sensitivity = parseFloat(self.el.setSensitivity.value);
      self._syncSettingsUI();
      self._saveSettings();
    });
    this.el.setVolume.addEventListener('input', function () {
      self.settings.masterVolume = parseInt(self.el.setVolume.value, 10) / 100;
      self._syncSettingsUI();
      self._saveSettings();
    });
    this.el.setMusic.addEventListener('click', function () {
      self._playClick();
      self.settings.music = !self.settings.music;
      self._syncSettingsUI();
      self._saveSettings();
    });
    this.el.setClouds.addEventListener('click', function () {
      self._playClick();
      self.settings.clouds = !self.settings.clouds;
      self._syncSettingsUI();
      self._saveSettings();
    });
    this.el.setParticles.addEventListener('click', function () {
      self._playClick();
      self.settings.particles = !self.settings.particles;
      self._syncSettingsUI();
      self._saveSettings();
    });

    // Modal controls
    this.el.modalClose.addEventListener('click', function () {
      self._playClick();
      self.closeModal();
    });
    this.el.modalBackdrop.addEventListener('mousedown', function (e) {
      if (e.target === self.el.modalBackdrop) {
        self.closeModal();
      }
    });
    this.el.tabInvSurvival.addEventListener('click', function () {
      self._playClick();
      self._switchInventoryTab('inventory');
    });
    this.el.tabInvCreative.addEventListener('click', function () {
      self._playClick();
      self._switchInventoryTab('creative');
    });

    // Creative picker controls
    this.el.creativeSearch.addEventListener('input', function () {
      self._renderCreativeGrid();
    });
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

    // Recipe Book controls
    this.el.btnRecipeFilter.addEventListener('click', function () {
      self._playClick();
      self.recipeCraftableOnly = !self.recipeCraftableOnly;
      self.el.btnRecipeFilter.textContent = self.recipeCraftableOnly ? 'Craftable: ON' : 'All Recipes';
      self._renderRecipeBook();
    });
    this.el.recipeSearch.addEventListener('input', function () {
      self._renderRecipeBook();
    });

    // Death screen
    this.el.btnRespawn.addEventListener('click', function () {
      self._playClick();
      if (self.cb.onRespawn) self.cb.onRespawn();
    });
    this.el.btnDeathTitle.addEventListener('click', function () {
      self._playClick();
      if (self.cb.onQuitToTitle) self.cb.onQuitToTitle();
    });

    // Chat input keyboard handling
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

    // Floating cursor item & tooltip tracking
    window.addEventListener('mousemove', function (e) {
      self._mouseX = e.clientX;
      self._mouseY = e.clientY;
      if (self.cursorItem) {
        self.el.cursorItem.style.left = e.clientX + 'px';
        self.el.cursorItem.style.top = e.clientY + 'px';
      }
      if (!self.el.tooltip.classList.contains('hidden')) {
        self._positionTooltip(e.clientX, e.clientY);
      }
    });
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

    this.el.titleScreen.classList.toggle('hidden', !isTitle);
    this.el.pauseScreen.classList.toggle('hidden', !isPause);
    this.el.modalBackdrop.classList.toggle('hidden', !isModal);
    this.el.deathScreen.classList.toggle('hidden', !isDeath);
    this.el.hud.classList.toggle('hidden', isTitle);
    this.el.chatWrap.classList.toggle('hidden', isTitle);
    this.el.crosshair.classList.toggle('visible', isPlaying);

    if (!isModal) {
      this._hideTooltip();
      this.el.cursorItem.classList.add('hidden');
    }
    if (!isChat) {
      this.el.chatWrap.classList.remove('chat-open');
      this.el.chatInputWrap.classList.add('hidden');
    }
    if (isPause) {
      this.showPauseSubView('main');
    }
  };

  UI.prototype.showPauseSubView = function (sub) {
    this.el.pauseMain.classList.toggle('hidden', sub !== 'main');
    this.el.pauseSettings.classList.toggle('hidden', sub !== 'settings');
    this.el.pauseControls.classList.toggle('hidden', sub !== 'controls');
  };

  UI.prototype.renderWorldList = function (worlds) {
    var list = this.el.worldList;
    list.innerHTML = '';
    if (!worlds || worlds.length === 0) {
      list.innerHTML = '<div class="world-empty">No saved worlds yet. Create one or click Quick Play!</div>';
      return;
    }
    var self = this;
    for (var i = 0; i < worlds.length; i++) {
      (function (w) {
        var card = document.createElement('div');
        card.className = 'world-card';
        var mode = (w.gameMode || w.mode) === 'creative' ? 'creative' : 'survival';
        var dateStr = w.updatedAt ? new Date(w.updatedAt).toLocaleString() : 'Saved';
        card.innerHTML =
          '<div class="world-meta">' +
            '<div class="world-name">' + escapeHtml(w.name || 'Unnamed World') + '</div>' +
            '<div class="world-sub">' +
              '<span class="mode-pill ' + mode + '">' + mode + '</span>' +
              '<span>Seed: ' + escapeHtml(String(w.seed != null ? w.seed : '?')) + '</span>' +
              '<span>' + escapeHtml(dateStr) + '</span>' +
            '</div>' +
          '</div>' +
          '<div class="world-actions">' +
            '<button type="button" class="mc-btn mc-btn-sm mc-btn-primary js-play">Play</button>' +
            '<button type="button" class="mc-btn mc-btn-sm js-export">Export</button>' +
            '<button type="button" class="mc-btn mc-btn-sm mc-btn-danger js-del">Del</button>' +
          '</div>';

        card.querySelector('.js-play').addEventListener('click', function () {
          self._playClick();
          if (self.cb.onLoadWorld) self.cb.onLoadWorld(w.id);
        });
        card.querySelector('.js-export').addEventListener('click', function () {
          self._playClick();
          if (self.cb.onExportWorld) self.cb.onExportWorld(w.id);
        });
        card.querySelector('.js-del').addEventListener('click', function () {
          self._playClick();
          if (self.cb.onDeleteWorld) self.cb.onDeleteWorld(w.id);
        });
        list.appendChild(card);
      })(worlds[i]);
    }
  };

  UI.prototype.showDeathScreen = function (cause, pos) {
    this.el.deathCause.textContent = cause || 'You perished in the wilderness.';
    if (pos) {
      this.el.deathCoords.textContent =
        'Death Location: ' + Math.floor(pos[0]) + ', ' + Math.floor(pos[1]) + ', ' + Math.floor(pos[2]);
    }
    this.activeModal = null;
    this.setScreen('death');
  };

  UI.prototype.toggleF3 = function () {
    this.f3Visible = !this.f3Visible;
    this.el.f3Overlay.classList.toggle('hidden', !this.f3Visible);
    this.el.miniHud.classList.toggle('hidden', this.f3Visible);
    return this.f3Visible;
  };

  // ==================== CHAT ====================
  UI.prototype.openChat = function (prefill) {
    this.setScreen('chat');
    this.el.chatWrap.classList.add('chat-open');
    this.el.chatInputWrap.classList.remove('hidden');
    this.el.chatInput.value = prefill || '';
    var el = this.el.chatInput;
    setTimeout(function () {
      el.focus();
      el.setSelectionRange(el.value.length, el.value.length);
    }, 0);
  };

  UI.prototype.closeChat = function () {
    this.el.chatInput.blur();
    this.el.chatWrap.classList.remove('chat-open');
    this.el.chatInputWrap.classList.add('hidden');
    if (this.screen === 'chat') {
      this.setScreen('playing');
      if (this.cb.onCloseOverlay) this.cb.onCloseOverlay();
    }
  };

  UI.prototype.addChatMessage = function (text, kind) {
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
    if (!this.activeBlockPos) return null;
    var ctx = this._getGameCtx();
    if (!ctx.world || typeof ctx.world.getBlockEntity !== 'function') return null;
    var be = ctx.world.getBlockEntity(this.activeBlockPos[0], this.activeBlockPos[1], this.activeBlockPos[2]);
    if (!be && this.activeModal === 'chest') {
      be = (MC.Chest && typeof MC.Chest.create === 'function') ? MC.Chest.create() : { type: 'chest', slots: new Array(27).fill(null) };
      if (typeof ctx.world.setBlockEntity === 'function') {
        ctx.world.setBlockEntity(this.activeBlockPos[0], this.activeBlockPos[1], this.activeBlockPos[2], be);
      }
    } else if (!be && this.activeModal === 'furnace') {
      be = (MC.Furnace && typeof MC.Furnace.create === 'function') ? MC.Furnace.create() : { type: 'furnace', input: null, fuel: null, output: null, burnTime: 0, burnMax: 0, cookTime: 0, cookMax: 8 };
      if (typeof ctx.world.setBlockEntity === 'function') {
        ctx.world.setBlockEntity(this.activeBlockPos[0], this.activeBlockPos[1], this.activeBlockPos[2], be);
      }
    }
    if (be && this.activeModal === 'chest' && !Array.isArray(be.slots)) {
      be.slots = new Array(27).fill(null);
    }
    return be;
  };

  UI.prototype.openModal = function (type, blockPos) {
    this._returnTempItemsToPlayer();
    var ctx = this._getGameCtx();
    var pMode = ctx.player ? (ctx.player.gameMode || ctx.player.mode) : 'survival';
    var isCreative = pMode === 'creative';

    this.activeBlockPos = blockPos ? [blockPos[0], blockPos[1], blockPos[2]] : null;
    this.activeModal = type;
    this.craftGrid = new Array(9).fill(null);
    this.craftSize = (type === 'crafting') ? 3 : 2;
    this.craftOutput = null;

    var showTabs = (type === 'inventory' || type === 'creative') && isCreative;
    this.el.modalTabs.classList.toggle('hidden', !showTabs);
    this.el.tabInvSurvival.classList.toggle('active', type === 'inventory');
    this.el.tabInvCreative.classList.toggle('active', type === 'creative');

    this.el.viewInventory.classList.toggle('hidden', type !== 'inventory');
    this.el.viewCreative.classList.toggle('hidden', type !== 'creative');
    this.el.viewCrafting.classList.toggle('hidden', type !== 'crafting');
    this.el.viewFurnace.classList.toggle('hidden', type !== 'furnace');
    this.el.viewChest.classList.toggle('hidden', type !== 'chest');

    var showRecipes = (type === 'inventory' || type === 'crafting');
    this.el.recipePanel.classList.toggle('hidden', !showRecipes);

    var titles = {
      inventory: 'Inventory & Crafting',
      creative: 'Creative Item Picker',
      crafting: 'Crafting Table (3x3)',
      furnace: 'Furnace',
      chest: 'Chest'
    };
    this.el.modalTitle.textContent = titles[type] || 'Inventory';

    this.setScreen('modal');
    this._renderModalContents();
    if (type === 'creative') this._renderCreativeGrid();
    if (showRecipes) this._renderRecipeBook();
  };

  UI.prototype._switchInventoryTab = function (tab) {
    if (this.activeModal === tab) return;
    this.openModal(tab, null);
  };

  UI.prototype.closeModal = function () {
    if (this.screen !== 'modal') return;
    this._returnTempItemsToPlayer();
    this.activeModal = null;
    this.activeBlockPos = null;
    this.cursorItem = null;
    this._updateCursorEl();
    this._hideTooltip();
    this.markInventoryDirty();
    this.setScreen('playing');
    if (this.cb.onCloseOverlay) this.cb.onCloseOverlay();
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

  UI.prototype._getSlotItem = function (container, index) {
    if (container === 'player') {
      var slots = this._getPlayerSlots();
      return slots ? slots[index] : null;
    }
    if (container === 'armor') {
      var armor = this._getPlayerArmor();
      return armor ? (armor[index] || null) : null;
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
    }
    this.markInventoryDirty();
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
          this._consumeCraftIngredients();
        }
      } else {
        if (!this.cursorItem) {
          this.cursorItem = cloneItem(this.craftOutput);
          this._consumeCraftIngredients();
        } else if (canStackTogether(this.cursorItem, this.craftOutput)) {
          var maxS = maxStackOf(this.cursorItem.id);
          if (this.cursorItem.count + this.craftOutput.count <= maxS) {
            this.cursorItem.count += this.craftOutput.count;
            this._consumeCraftIngredients();
          }
        }
      }
      this._afterSlotMutation();
      return;
    }

    var slotItem = this._getSlotItem(container, index);

    // Shift-Click Quick Transfer
    if (shiftKey && slotItem) {
      var moved = 0;
      var pSlots = this._getPlayerSlots();
      if (container === 'player') {
        if (this.activeModal === 'chest') {
          var beC = this._getBlockEntity();
          if (beC && beC.slots) moved = this._insertIntoRange(beC.slots, 0, 27, slotItem);
        } else if (this.activeModal === 'furnace') {
          var beF = this._getBlockEntity();
          if (beF) {
            var info = getItemInfo(slotItem.id);
            var isSmeltable = MC.SMELT_RECIPES && MC.SMELT_RECIPES[slotItem.id];
            if (isSmeltable && (!beF.input || canStackTogether(beF.input, slotItem))) {
              moved = this._insertSingleFurnaceSlot(beF, 'input', slotItem);
            } else if (info && info.fuelTime > 0 && (!beF.fuel || canStackTogether(beF.fuel, slotItem))) {
              moved = this._insertSingleFurnaceSlot(beF, 'fuel', slotItem);
            }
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
        // Transfer from armor / chest / furnace / craft grid back to player inventory
        moved = this._insertIntoRange(pSlots, 0, 36, slotItem);
      }

      if (moved > 0) {
        slotItem.count -= moved;
        this._setSlotItem(container, index, slotItem.count > 0 ? slotItem : null);
        if (container === 'furnace' && index === 2) {
          awardPlayerXP(this._getGameCtx(), 2 * moved);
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

    // Furnace output is take-only and awards +2 XP per smelted item taken
    var isTakeOnly = (container === 'furnace' && index === 2);
    if (isTakeOnly) {
      if (!slotItem) return;
      var takenOut = 0;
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
      }
      this._afterSlotMutation();
      return;
    }

    // Right Click: split stack or place 1
    if (button === 2) {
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
        if (!slotItem) {
          var one = cloneItem(this.cursorItem);
          one.count = 1;
          this._setSlotItem(container, index, one);
          this.cursorItem.count--;
          if (this.cursorItem.count <= 0) this.cursorItem = null;
        } else if (canStackTogether(slotItem, this.cursorItem) && slotItem.count < maxStackOf(slotItem.id)) {
          slotItem.count++;
          this._setSlotItem(container, index, slotItem);
          this.cursorItem.count--;
          if (this.cursorItem.count <= 0) this.cursorItem = null;
        } else {
          var tmpR = cloneItem(slotItem);
          this._setSlotItem(container, index, this.cursorItem);
          this.cursorItem = tmpR;
        }
      }
      this._afterSlotMutation();
      return;
    }

    // Left Click: pick up, place, stack merge, or swap
    if (!this.cursorItem) {
      if (slotItem) {
        this.cursorItem = cloneItem(slotItem);
        this._setSlotItem(container, index, null);
      }
    } else if (!slotItem) {
      this._setSlotItem(container, index, this.cursorItem);
      this.cursorItem = null;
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
    } else {
      var tmp = cloneItem(slotItem);
      this._setSlotItem(container, index, this.cursorItem);
      this.cursorItem = tmp;
    }
    this._afterSlotMutation();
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
  };

  UI.prototype._updateCursorEl = function () {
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
    if (!item || !item.id) return this._hideTooltip();
    var info = getItemInfo(item.id);
    var name = info ? info.name : ('Item #' + item.id);
    var subParts = [];
    if (info && info.damage && info.damage > 1) subParts.push('Attack: ' + info.damage);
    if (info && info.defense && info.defense > 0) subParts.push('Defense: +' + info.defense);
    if (info && info.food && info.food > 0) subParts.push('Food: +' + (info.food / 2) + ' shanks');
    if (info && info.fuelTime && info.fuelTime > 0) subParts.push('Fuel: ' + info.fuelTime + 's');
    var maxD = item.maxDurability || (info && info.durability) || 0;
    if (maxD > 0) {
      var curD = item.durability != null ? item.durability : maxD;
      subParts.push('Durability: ' + curD + '/' + maxD);
    }
    this.el.tooltip.innerHTML =
      '<strong>' + escapeHtml(name) + '</strong>' +
      (subParts.length ? '<span class="tt-sub">' + escapeHtml(subParts.join(' | ')) + '</span>' : '');
    this.el.tooltip.classList.remove('hidden');
    this._positionTooltip(this._mouseX, this._mouseY);
  };

  UI.prototype._positionTooltip = function (x, y) {
    var tx = Math.min(window.innerWidth - 180, x + 14);
    var ty = Math.max(8, y - 36);
    this.el.tooltip.style.left = tx + 'px';
    this.el.tooltip.style.top = ty + 'px';
  };

  UI.prototype._hideTooltip = function () {
    this.el.tooltip.classList.add('hidden');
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

    for (var i = 0; i < 36; i++) {
      var el = this.playerSlotEls[i];
      if (!el) continue;
      this._renderSlotEl(el, slots ? slots[i] : null);
      if (i < 9) el.classList.toggle('active-hotbar', i === selectedIdx);
    }

    if (this.activeModal === 'inventory') {
      var armor = this._getPlayerArmor();
      var armorPts = getPlayerArmorPoints(player);
      if (this.armorSlotEls) {
        for (var aIdx = 0; aIdx < this.armorSlotEls.length; aIdx++) {
          var aItem = armor ? armor[aIdx] : null;
          this._renderSlotEl(this.armorSlotEls[aIdx], aItem);
          this.armorSlotEls[aIdx].classList.toggle('filled', !!(aItem && aItem.id && aItem.count > 0));
        }
      }
      if (this.el.invArmorBadge) {
        this.el.invArmorBadge.innerHTML = 'DEF: <span>' + armorPts + '/20</span>';
      }
      if (player) {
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
      for (var c2 = 0; c2 < 4; c2++) this._renderSlotEl(this.craft2Els[c2], this.craftGrid[c2]);
      this._renderSlotEl(this.el.craft2Out, this.craftOutput);
    } else if (this.activeModal === 'crafting') {
      for (var c3 = 0; c3 < 9; c3++) this._renderSlotEl(this.craft3Els[c3], this.craftGrid[c3]);
      this._renderSlotEl(this.el.craft3Out, this.craftOutput);
    } else if (this.activeModal === 'chest') {
      var beC = this._getBlockEntity();
      for (var ch = 0; ch < 27; ch++) {
        this._renderSlotEl(this.chestEls[ch], beC && beC.slots ? beC.slots[ch] : null);
      }
    } else if (this.activeModal === 'furnace') {
      this.updateLiveFurnace();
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
    this.el.furnaceFlameFill.style.height = burnPct.toFixed(1) + '%';
    this.el.furnaceArrowFill.style.width = cookPct.toFixed(1) + '%';
  };

  // ==================== CREATIVE ITEM PICKER ====================
  UI.prototype._renderCreativeGrid = function () {
    var query = (this.el.creativeSearch.value || '').trim().toLowerCase();
    var allIds = collectAllItemIds();
    this.el.creativeGrid.innerHTML = '';
    var self = this;

    for (var i = 0; i < allIds.length; i++) {
      var id = allIds[i];
      var info = getItemInfo(id);
      if (!info) continue;
      if (query && info.name.toLowerCase().indexOf(query) === -1) continue;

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
    var listEl = this.el.recipeList;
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

  UI.prototype.showItemToast = function (name) {
    if (!this.el.itemToast) return;
    if (!name) {
      this.el.itemToast.classList.remove('visible');
      return;
    }
    this.el.itemToast.textContent = name;
    this.el.itemToast.classList.add('visible');
    if (this._itemToastTimer) clearTimeout(this._itemToastTimer);
    var self = this;
    this._itemToastTimer = setTimeout(function () {
      self.el.itemToast.classList.remove('visible');
    }, 2200);
  };

  UI.prototype.updateHUD = function (dt, data) {
    if (!data) return;

    // Environmental, Portal, Sleep & Damage Overlays
    var uw = data.underwater || 0;
    this.el.underwater.classList.toggle('active', uw === 1);
    this.el.lava.classList.toggle('active', uw === 2);

    var dmgAlpha = Math.max(0, Math.min(1, data.damageFlash || 0));
    this.el.damage.style.opacity = dmgAlpha > 0.01 ? dmgAlpha.toFixed(2) : '0';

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

    // Survival Status Bars (Hidden in Creative)
    var mode = data.mode || 'survival';
    if (mode !== this._lastMode) {
      this._lastMode = mode;
      this.el.statusBars.classList.toggle('hidden', mode === 'creative');
      if (this.el.xpBarWrap) this.el.xpBarWrap.classList.toggle('hidden', mode === 'creative');
      this.el.miniMode.textContent = mode;
      this.el.miniMode.classList.toggle('creative', mode === 'creative');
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

      var hp = Math.max(0, Math.min(20, Math.ceil(data.health != null ? data.health : 20)));
      if (hp !== this._lastHearts) {
        this._lastHearts = hp;
        var hHtml = '';
        for (var i = 0; i < 10; i++) {
          var v = hp - i * 2;
          hHtml += svgHeart(v >= 2 ? 'full' : (v === 1 ? 'half' : 'empty'));
        }
        this.el.heartsBar.innerHTML = hHtml;
        this.el.heartsBar.classList.toggle('low-health', hp > 0 && hp <= 4);
      }

      var hg = Math.max(0, Math.min(20, Math.ceil(data.hunger != null ? data.hunger : 20)));
      if (hg !== this._lastHunger) {
        this._lastHunger = hg;
        var fHtml = '';
        for (var j = 0; j < 10; j++) {
          var fv = hg - j * 2;
          fHtml += svgHunger(fv >= 2 ? 'full' : (fv === 1 ? 'half' : 'empty'));
        }
        this.el.hungerBar.innerHTML = fHtml;
      }

      var airFrac = data.airFraction != null ? data.airFraction : 1;
      var showAir = uw === 1 || airFrac < 0.999;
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

    // 9-Slot Hotbar Update (Signature Cached)
    var slots = data.hotbarSlots || [];
    var sel = data.selectedSlot || 0;
    var sig = String(sel);
    for (var s = 0; s < 9; s++) {
      var it = slots[s];
      sig += '|' + (it ? (it.id + ':' + it.count + ':' + (it.durability != null ? it.durability : '')) : '');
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
      if (selId !== this._lastSelectedId) {
        this._lastSelectedId = selId;
        var selInfo = selId ? getItemInfo(selId) : null;
        this.showItemToast(selInfo ? selInfo.name : '');
      }
    }

    // Update live furnace progress when open
    if (this.screen === 'modal' && this.activeModal === 'furnace') {
      this.updateLiveFurnace();
    }

    // Throttled Mini-HUD & F3 Debug Overlay (~8 Hz)
    this._f3Accum += dt;
    if (this._f3Accum >= 0.12) {
      this._f3Accum = 0;
      var pos = data.pos || [0, 0, 0];
      var bx = Math.floor(pos[0]), by = Math.floor(pos[1]), bz = Math.floor(pos[2]);
      var cx = Math.floor(bx / 16), cz = Math.floor(bz / 16);
      var clock = formatGameClock(data.dayTime || 0);
      var dimName = data.dimension === 'nether' ? 'The Nether' : 'Overworld';
      var biomeName = data.dimension === 'nether'
        ? 'The Nether'
        : ((MC.BIOME_NAMES && MC.BIOME_NAMES[data.biome]) || 'Plains');

      if (!this.f3Visible) {
        this.el.miniCoords.textContent = 'XYZ: ' + bx + ' / ' + by + ' / ' + bz;
        this.el.miniInfo.textContent = 'Day ' + (data.dayCount || 1) + ' \u00B7 ' + clock + ' \u00B7 ' + biomeName;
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
          'Open Minecraft (WebGL2)',
          'FPS: ' + Math.round(data.fps || 0) + ' | Chunks: ' + (data.chunksLoaded || 0),
          'XYZ: ' + pos[0].toFixed(2) + ' / ' + pos[1].toFixed(2) + ' / ' + pos[2].toFixed(2),
          'Block: ' + bx + ' ' + by + ' ' + bz + ' | Chunk: ' + cx + ', ' + cz,
          'Facing: ' + getFacingLabel(data.yaw || 0) + ' (' + yawDeg.toFixed(1) + '\u00B0 / ' + pitchDeg.toFixed(1) + '\u00B0)',
          'Dimension: ' + dimName,
          'Biome: ' + biomeName,
          'Light: Sky ' + (data.skyLight != null ? data.skyLight : 15) + ' / Block ' + (data.blockLight != null ? data.blockLight : 0),
          'Target: ' + targetStr
        ];
        var rightLines = [
          'World: ' + (data.worldName || 'Preview'),
          'Mode: ' + mode.toUpperCase() + (data.flying ? ' (Flying)' : ''),
          'Armor: ' + armorPts + '/20 | XP Lvl: ' + xpLvl,
          'Day ' + (data.dayCount || 1) + ' | Time: ' + clock + ' (' + (data.dayTime || 0).toFixed(3) + ')',
          'Weather: ' + (data.weather || 'clear'),
          'Entities: ' + (data.entitiesCount || 0),
          'Seed: ' + (data.seed != null ? data.seed : 0)
        ];

        var lHtml = '';
        for (var li = 0; li < leftLines.length; li++) {
          lHtml += '<div class="f3-line">' + escapeHtml(leftLines[li]) + '</div>';
        }
        var rHtml = '';
        for (var ri = 0; ri < rightLines.length; ri++) {
          rHtml += '<div class="f3-line">' + escapeHtml(rightLines[ri]) + '</div>';
        }
        this.el.f3Left.innerHTML = lHtml;
        this.el.f3Right.innerHTML = rHtml;
      }
    }
  };

  UI.svgArmor = svgArmor;
  MC.Commands = Commands;
  MC.UI = UI;
})(typeof window !== 'undefined' ? (window.MC = window.MC || {}) : (globalThis.MC = globalThis.MC || {}));
