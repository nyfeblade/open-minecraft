// OpenVoxel v3 — Dedicated 3D Box-UV Models, Articulated Rigs & Paperdoll
// Classic IIFE module exporting window.MC.Models. Zero external URLs.
(function (MC) {
  'use strict';

  var PX = 1 / 16;
  var PI = Math.PI;
  var HALF_PI = PI * 0.5;
  var TWO_PI = PI * 2;
  var WHITE = [1, 1, 1, 1];
  var HURT_COL = [1, 0.18, 0.18];
  var WHITE_COL = [1, 1, 1];

  var DEFAULT_SKINS = {
    STEVE: 0, ALEX: 1, KNIGHT: 2, EXPLORER: 3,
    ARMOR_LEATHER: 4, ARMOR_IRON: 5, ARMOR_DIAMOND: 6,
    PIG: 7, COW: 8, SHEEP: 9, SHEEP_WOOL: 10, CHICKEN: 11,
    WOLF: 12, WOLF_TAME: 13, HORSE: 14, RABBIT: 15, SQUID: 16,
    VILLAGER: 17, IRON_GOLEM: 18, ZOMBIE: 19, SKELETON: 20,
    SPIDER: 21, CREEPER: 22, ENDERMAN: 23, SLIME: 24, WITCH: 25,
    GHAST: 26, GHAST_SHOOTING: 27, ZOMBIFIED_PIGLIN: 28, BLAZE: 29,
    MAGMA_CUBE: 30, ENDER_DRAGON: 31, OAK_BOAT: 32, END_CRYSTAL: 33,
    SHIELD: 34, ENCHANT_BOOK: 35,
    WITHER_SKELETON: 36, WITHER: 37, WITHER_ARMOR: 38,
    WITHER_SKULL: 39, MINECART: 40, ELYTRA: 41,
    BOBBER: 42, EYE_OF_ENDER_ENTITY: 43,
    VILLAGER_FARMER: 44, VILLAGER_LIBRARIAN: 45, VILLAGER_BLACKSMITH: 46,
    VILLAGER_CLERIC: 47, VILLAGER_FLETCHER: 48, WARDEN: 49,
  };

  function skinId(name) {
    if (typeof name === 'number') return name;
    var S = MC.SKINS || DEFAULT_SKINS;
    return S[name] !== undefined ? S[name] : (DEFAULT_SKINS[name] !== undefined ? DEFAULT_SKINS[name] : 0);
  }

  function resolvePlayerSkin(name) {
    if (typeof name === 'number') return name;
    var k = String(name || 'steve').toUpperCase();
    if (k === 'ALEX') return skinId('ALEX');
    if (k === 'KNIGHT') return skinId('KNIGHT');
    if (k === 'EXPLORER') return skinId('EXPLORER');
    return skinId('STEVE');
  }

  function isAlexSkin(name) {
    return name === 1 || String(name || '').toLowerCase() === 'alex';
  }

  function clamp(v, lo, hi) {
    return v < lo ? lo : (v > hi ? hi : v);
  }

  function wrapAngle(a) {
    a = ((a + PI) % TWO_PI + TWO_PI) % TWO_PI - PI;
    return a;
  }

  function hasEnchants(slot) {
    if (!slot || !slot.enchants) return false;
    for (var k in slot.enchants) {
      if (slot.enchants[k] > 0) return true;
    }
    return false;
  }

  // ---- Column-major 4x4 matrix helpers (WebGL standard) ----
  function m4Ident() {
    var m = new Float32Array(16);
    m[0] = m[5] = m[10] = m[15] = 1;
    return m;
  }

  function m4Clone(a) {
    return new Float32Array(a);
  }

  function m4Translate(m, x, y, z) {
    if (x === 0 && y === 0 && z === 0) return m;
    m[12] += m[0] * x + m[4] * y + m[8] * z;
    m[13] += m[1] * x + m[5] * y + m[9] * z;
    m[14] += m[2] * x + m[6] * y + m[10] * z;
    m[15] += m[3] * x + m[7] * y + m[11] * z;
    return m;
  }

  function m4Scale(m, x, y, z) {
    if (x === 1 && y === 1 && z === 1) return m;
    m[0] *= x; m[1] *= x; m[2] *= x; m[3] *= x;
    m[4] *= y; m[5] *= y; m[6] *= y; m[7] *= y;
    m[8] *= z; m[9] *= z; m[10] *= z; m[11] *= z;
    return m;
  }

  function m4RotX(m, a) {
    if (!a) return m;
    var c = Math.cos(a), s = Math.sin(a);
    var m4 = m[4], m5 = m[5], m6 = m[6], m7 = m[7];
    var m8 = m[8], m9 = m[9], m10 = m[10], m11 = m[11];
    m[4] = m4 * c + m8 * s;  m[5] = m5 * c + m9 * s;  m[6] = m6 * c + m10 * s;  m[7] = m7 * c + m11 * s;
    m[8] = m8 * c - m4 * s;  m[9] = m9 * c - m5 * s;  m[10] = m10 * c - m6 * s; m[11] = m11 * c - m7 * s;
    return m;
  }

  function m4RotY(m, a) {
    if (!a) return m;
    var c = Math.cos(a), s = Math.sin(a);
    var m0 = m[0], m1 = m[1], m2 = m[2], m3 = m[3];
    var m8 = m[8], m9 = m[9], m10 = m[10], m11 = m[11];
    m[0] = m0 * c - m8 * s;  m[1] = m1 * c - m9 * s;  m[2] = m2 * c - m10 * s;  m[3] = m3 * c - m11 * s;
    m[8] = m0 * s + m8 * c;  m[9] = m1 * s + m9 * c;  m[10] = m2 * s + m10 * c; m[11] = m3 * s + m11 * c;
    return m;
  }

  function m4RotZ(m, a) {
    if (!a) return m;
    var c = Math.cos(a), s = Math.sin(a);
    var m0 = m[0], m1 = m[1], m2 = m[2], m3 = m[3];
    var m4 = m[4], m5 = m[5], m6 = m[6], m7 = m[7];
    m[0] = m0 * c + m4 * s;  m[1] = m1 * c + m5 * s;  m[2] = m2 * c + m6 * s;  m[3] = m3 * c + m7 * s;
    m[4] = m4 * c - m0 * s;  m[5] = m5 * c - m1 * s;  m[6] = m6 * c - m2 * s;  m[7] = m7 * c - m3 * s;
    return m;
  }

  // ---- Hierarchical Rig Builder ----
  function Rig(parts, skin, opts) {
    this.parts = parts || [];
    this.skin = skin;
    this.tint = (opts && opts.tint) || WHITE;
    this.flash = (opts && opts.flash) || 0;
    this.flashColor = (opts && opts.flashColor) || HURT_COL;
    this.light = (opts && opts.light) || undefined;
    this.cur = m4Ident();
    this.stack = [];
  }

  Rig.prototype.push = function () {
    this.stack.push(m4Clone(this.cur));
    return this;
  };

  Rig.prototype.pop = function () {
    this.cur = this.stack.pop() || m4Ident();
    return this;
  };

  Rig.prototype.translate = function (x, y, z) {
    m4Translate(this.cur, x, y, z);
    return this;
  };

  Rig.prototype.scale = function (x, y, z) {
    m4Scale(this.cur, x, y !== undefined ? y : x, z !== undefined ? z : x);
    return this;
  };

  Rig.prototype.rot = function (rx, ry, rz) {
    if (ry) m4RotY(this.cur, ry);
    if (rx) m4RotX(this.cur, rx);
    if (rz) m4RotZ(this.cur, rz);
    return this;
  };

  // Joint in Minecraft 1/16-block pixel coordinates; rotates Y -> X -> Z
  Rig.prototype.joint = function (px, py, pz, rx, ry, rz) {
    m4Translate(this.cur, px * PX, py * PX, pz * PX);
    if (ry) m4RotY(this.cur, ry);
    if (rx) m4RotX(this.cur, rx);
    if (rz) m4RotZ(this.cur, rz);
    return this;
  };

  // Emit a cuboid centered at (cx, cy, cz) with size (w, h, d) in 1/16-block pixels
  Rig.prototype.box = function (cx, cy, cz, w, h, d, uvBox, o) {
    o = o || {};
    var inf = o.inflate || 0;
    var mat = m4Clone(this.cur);
    if (cx || cy || cz) m4Translate(mat, cx * PX, cy * PX, cz * PX);
    m4Scale(mat, (w + inf * 2) * PX, (h + inf * 2) * PX, (d + inf * 2) * PX);
    var part = {
      mat: mat,
      skinLayer: o.skinLayer !== undefined ? o.skinLayer : this.skin,
      uvBox: uvBox || [0, 0, Math.max(1, Math.round(w)), Math.max(1, Math.round(h)), Math.max(1, Math.round(d))],
      tint: o.tint || this.tint,
      flash: o.flash !== undefined ? o.flash : this.flash,
      flashColor: o.flashColor || this.flashColor,
      emissive: o.emissive || 0,
      translucent: !!o.translucent,
      glint: !!o.glint,
    };
    var l = o.light || this.light;
    if (l) part.light = l;
    this.parts.push(part);
    return part;
  };

  // Emit a cuboid from world-unit dimensions directly
  Rig.prototype.worldBox = function (cx, cy, cz, sx, sy, sz, uvBox, o) {
    return this.box(cx / PX, cy / PX, cz / PX, sx / PX, sy / PX, sz / PX, uvBox, o);
  };

  // ---- Armor & Held Item Metadata Helpers ----
  function armorTierSkin(slot) {
    if (!slot) return -1;
    var id = typeof slot === 'object' ? slot.id : slot;
    if (typeof id === 'string') {
      var s = id.toLowerCase();
      if (s.indexOf('diamond') >= 0) return skinId('ARMOR_DIAMOND');
      if (s.indexOf('iron') >= 0) return skinId('ARMOR_IRON');
      if (s.indexOf('leather') >= 0) return skinId('ARMOR_LEATHER');
      return -1;
    }
    var I = MC.ITEMS || {};
    if (id === (I.DIAMOND_HELMET || 150) || id === (I.DIAMOND_CHESTPLATE || 151) ||
        id === (I.DIAMOND_LEGGINGS || 152) || id === (I.DIAMOND_BOOTS || 153)) return skinId('ARMOR_DIAMOND');
    if (id === (I.IRON_HELMET || 146) || id === (I.IRON_CHESTPLATE || 147) ||
        id === (I.IRON_LEGGINGS || 148) || id === (I.IRON_BOOTS || 149)) return skinId('ARMOR_IRON');
    if (id === (I.LEATHER_HELMET || 142) || id === (I.LEATHER_CHESTPLATE || 143) ||
        id === (I.LEATHER_LEGGINGS || 144) || id === (I.LEATHER_BOOTS || 145)) return skinId('ARMOR_LEATHER');
    return -1;
  }

  function extractArmor(src) {
    var a = src && src.inventory ? src.inventory.armor : (src && src.armor);
    if (!a) return [null, null, null, null];
    if (Array.isArray(a)) return [a[0] || null, a[1] || null, a[2] || null, a[3] || null];
    return [
      a.helmet || a.head || a[0] || null,
      a.chestplate || a.chest || a[1] || null,
      a.leggings || a.legs || a[2] || null,
      a.boots || a.feet || a[3] || null,
    ];
  }

  function extractHeldSlot(player) {
    if (!player) return null;
    if (player.inventory) {
      if (typeof player.inventory.getSelected === 'function') return player.inventory.getSelected();
      var idx = player.inventory.selectedSlot !== undefined ? player.inventory.selectedSlot : (player.inventory.selectedHotbar || 0);
      if (player.inventory.hotbar && player.inventory.hotbar[idx]) return player.inventory.hotbar[idx];
      if (player.inventory.slots && player.inventory.slots[idx]) return player.inventory.slots[idx];
    }
    if (player.heldItem && typeof player.heldItem === 'object') return player.heldItem;
    if (player.heldItemId) return { id: player.heldItemId, enchants: player.heldEnchanted ? { glint: 1 } : null };
    return null;
  }

  // Classify held item for 3D visual rendering in player's hand
  function classifyItem(itemId) {
    if (!itemId || itemId <= 0) return null;
    var I = MC.ITEMS || {};
    var B = MC.BLOCKS || {};
    var info = (MC.ITEM_DATA && MC.ITEM_DATA[itemId]) || (MC.BLOCK_DATA && MC.BLOCK_DATA[itemId]) || null;
    if (itemId === (I.SHIELD || 187)) return { kind: 'shield' };
    if (itemId === (I.BOW || 136) || (info && (info.toolType === 'bow' || info.tool === 'bow'))) return { kind: 'bow' };
    if (itemId === (I.FISHING_ROD || 327) || (info && (info.toolType === 'fishing_rod' || info.tool === 'fishing_rod'))) return { kind: 'fishing_rod' };
    if (itemId === (I.FIREWORK_ROCKET || 323)) return { kind: 'firework', color: [0.88, 0.22, 0.20, 1] };
    if (itemId === (B.TORCH || 32) || itemId === (B.REDSTONE_TORCH || 67)) {
      return { kind: 'torch', redstone: itemId === (B.REDSTONE_TORCH || 67) };
    }
    if (itemId === (I.GOLD_SWORD || 182)) return { kind: 'sword', color: [0.98, 0.84, 0.25, 1] };
    var tool = info && (info.toolType || info.tool);
    var tierColors = [
      [0.62, 0.45, 0.26, 1], // wood
      [0.58, 0.58, 0.60, 1], // stone
      [0.82, 0.84, 0.86, 1], // iron
      [0.32, 0.88, 0.84, 1], // diamond
    ];
    if (tool === 'sword' || tool === 'pickaxe' || tool === 'axe' || tool === 'shovel' || tool === 'hoe') {
      if (!(MC.Registry && typeof MC.Registry.isBlock === 'function' && MC.Registry.isBlock(itemId))) {
        var ti = clamp(((info.toolTier || info.tier || 1) - 1), 0, 3);
        return { kind: tool, color: tierColors[ti] };
      }
    }
    var isBlk = (MC.Registry && typeof MC.Registry.isBlock === 'function')
      ? MC.Registry.isBlock(itemId)
      : (itemId < 100 || (itemId >= 190 && itemId <= 255));
    if (isBlk) {
      var col = (info && info.mapColor) ? [info.mapColor[0] / 255, info.mapColor[1] / 255, info.mapColor[2] / 255, 1] : [0.55, 0.55, 0.55, 1];
      return { kind: 'block', color: col };
    }
    // Fallback ID checks when MC.ITEM_DATA isn't loaded
    if (itemId >= 110 && itemId <= 125) {
      var off = itemId - 110;
      var kinds = ['pickaxe', 'axe', 'shovel', 'sword'];
      return { kind: kinds[Math.floor(off / 4) % 4] || 'sword', color: tierColors[off % 4] };
    }
    if (itemId >= 183 && itemId <= 186) return { kind: 'hoe', color: tierColors[itemId - 183] };
    if (info && info.food) return { kind: 'food', color: info.golden ? [0.98, 0.84, 0.22, 1] : [0.78, 0.36, 0.26, 1] };
    return { kind: 'item', color: [0.76, 0.72, 0.62, 1] };
  }

  // Emit a 3D handheld tool/weapon/shield/block inside the current hand joint
  function emitHeldItem(rig, itemId, opts) {
    var spec = classifyItem(itemId);
    if (!spec) return;
    opts = opts || {};
    var glint = !!opts.glint;
    var wood = [0.46, 0.31, 0.16, 1];
    var metal = spec.color || [0.8, 0.82, 0.85, 1];

    rig.push();
    if (spec.kind === 'shield') {
      rig.joint(0, -4, 3, 0.15, opts.blocking ? 0.85 : 0.2, 0);
      rig.box(0, 0, 0, 12, 22, 1, [0, 0, 12, 22, 1], { skinLayer: skinId('SHIELD'), glint: glint });
      rig.box(0, 0, -3, 2, 6, 6, [28, 0, 2, 6, 6], { skinLayer: skinId('SHIELD'), glint: glint });
      rig.pop();
      return;
    }

    if (spec.kind === 'bow') {
      var pull = clamp(opts.bowPull || 0, 0, 1);
      rig.joint(0, -1, 2.5, HALF_PI, 0, 0);
      // Curved wooden bow limbs (vertical when held in outstretched arm)
      rig.box(0, 0, 2, 1.4, 5, 1.4, [0, 0, 2, 5, 2], { skinLayer: -1, tint: wood, glint: glint });
      rig.box(0, 4.5, 0.8, 1.4, 4.5, 1.4, [0, 0, 2, 4, 2], { skinLayer: -1, tint: wood, glint: glint });
      rig.box(0, -4.5, 0.8, 1.4, 4.5, 1.4, [0, 0, 2, 4, 2], { skinLayer: -1, tint: wood, glint: glint });
      // Bowstring
      rig.box(0, 0, -1 - pull * 2.8, 0.5, 11.5, 0.5, [0, 0, 1, 10, 1], { skinLayer: -1, tint: [0.88, 0.88, 0.88, 1] });
      if (pull > 0.05) {
        // Nocked arrow
        rig.box(0, 0, 2.5 - pull * 2.5, 0.8, 0.8, 11, [0, 0, 1, 1, 10], { skinLayer: -1, tint: [0.76, 0.65, 0.48, 1] });
        rig.box(0, 0, 8 - pull * 2.5, 1.4, 1.4, 2, [0, 0, 2, 2, 2], { skinLayer: -1, tint: [0.85, 0.85, 0.9, 1] });
      }
      rig.pop();
      return;
    }

    if (spec.kind === 'fishing_rod') {
      rig.joint(0, 0, 2.5, -0.75, 0, 0);
      rig.box(0, 5.5, 0, 1.1, 14, 1.1, [0, 0, 1, 14, 1], { skinLayer: -1, tint: wood, glint: glint });
      rig.box(0, 11.2, 1.4, 0.4, 4.5, 0.4, [0, 0, 1, 4, 1], { skinLayer: -1, tint: [0.9, 0.9, 0.92, 1] });
      rig.pop();
      return;
    }

    if (spec.kind === 'firework') {
      rig.joint(0, -1, 3, -0.45, 0.15, 0);
      rig.box(0, 1, 0, 2.2, 6.2, 2.2, [0, 0, 2, 6, 2], { skinLayer: -1, tint: metal, glint: glint });
      rig.box(0, 4.6, 0, 1.6, 1.6, 1.6, [0, 0, 2, 2, 2], { skinLayer: -1, tint: [0.95, 0.92, 0.85, 1] });
      rig.pop();
      return;
    }

    if (spec.kind === 'block') {
      rig.joint(0, -1, 3.5, 0.35, 0.45, 0);
      rig.box(0, 0, 0, 5.5, 5.5, 5.5, [0, 0, 6, 6, 6], { skinLayer: -1, tint: metal, glint: glint });
      rig.pop();
      return;
    }

    if (spec.kind === 'torch') {
      rig.joint(0, 0, 3, -0.55, 0, 0);
      rig.box(0, 2, 0, 1.8, 8, 1.8, [0, 0, 2, 8, 2], { skinLayer: -1, tint: wood });
      rig.box(0, 6.8, 0, 2.2, 2.2, 2.2, [0, 0, 2, 2, 2], {
        skinLayer: -1,
        tint: spec.redstone ? [1.0, 0.18, 0.12, 1] : [1.0, 0.82, 0.3, 1],
        emissive: 1.0,
      });
      rig.pop();
      return;
    }

    if (spec.kind === 'sword') {
      rig.joint(0, 0, 2.5, 0.95, 0, 0);
      rig.box(0, -1, 0, 1.4, 4, 1.4, [0, 0, 2, 4, 2], { skinLayer: -1, tint: wood, glint: glint });
      rig.box(0, 1.5, 0, 1.8, 1.4, 5.2, [0, 0, 2, 2, 5], { skinLayer: -1, tint: metal, glint: glint });
      rig.box(0, 7.5, 0, 1.2, 11, 2.4, [0, 0, 1, 11, 2], { skinLayer: -1, tint: metal, glint: glint });
      rig.pop();
      return;
    }

    if (spec.kind === 'pickaxe' || spec.kind === 'axe' || spec.kind === 'shovel' || spec.kind === 'hoe') {
      rig.joint(0, 0, 2.5, 0.95, 0, 0);
      rig.box(0, 3.5, 0, 1.3, 11, 1.3, [0, 0, 2, 11, 2], { skinLayer: -1, tint: wood, glint: glint });
      if (spec.kind === 'pickaxe') {
        rig.box(0, 8.8, 0, 1.6, 2.0, 9.5, [0, 0, 2, 2, 9], { skinLayer: -1, tint: metal, glint: glint });
        rig.box(0, 7.2, 4.5, 1.5, 2.2, 1.8, [0, 0, 2, 2, 2], { skinLayer: -1, tint: metal, glint: glint });
        rig.box(0, 7.2, -4.5, 1.5, 2.2, 1.8, [0, 0, 2, 2, 2], { skinLayer: -1, tint: metal, glint: glint });
      } else if (spec.kind === 'axe') {
        rig.box(0, 7.6, 2.6, 1.6, 5.2, 4.4, [0, 0, 2, 5, 4], { skinLayer: -1, tint: metal, glint: glint });
      } else if (spec.kind === 'shovel') {
        rig.box(0, 10.2, 0, 1.5, 4.5, 3.6, [0, 0, 2, 4, 4], { skinLayer: -1, tint: metal, glint: glint });
      } else {
        rig.box(0, 8.8, 2.6, 1.5, 2.0, 5.5, [0, 0, 2, 2, 5], { skinLayer: -1, tint: metal, glint: glint });
      }
      rig.pop();
      return;
    }

    // Food / generic item
    rig.joint(0, -1, 3, -0.45, 0.25, 0);
    rig.box(0, 0, 0, 3.8, 3.8, 1.8, [0, 0, 4, 4, 2], { skinLayer: -1, tint: metal, glint: glint });
    rig.pop();
  }

  // ---- Shared Biped Builder (Player, Zombie, Baby Zombie, Skeleton, Zombified Piglin) ----
  function emitBiped(rig, cfg) {
    var armW = cfg.armW || 4;
    var legW = cfg.legW || 4;
    var legD = cfg.legD || 4;
    var armD = cfg.armD || 4;
    var armH = cfg.armH || 12;
    var legH = cfg.legH || 12;
    var torsoY = legH + 6;
    var headY = legH + 12;
    var shoulderX = 4 + armW * 0.5;
    var shoulderY = headY - 2;
    var crouch = cfg.crouch ? 1 : 0;
    var torsoRx = (cfg.torsoRx || 0) + crouch * 0.45;
    var rootDrop = crouch ? -2.0 : 0;
    var armor = cfg.armor || [null, null, null, null];
    var armUvR = cfg.armUvR || [40, 16, 4, 12, 4];
    var armUvL = cfg.armUvL || [32, 48, 4, 12, 4];
    var legUvR = cfg.legUvR || [0, 16, 4, 12, 4];
    var legUvL = cfg.legUvL || [16, 48, 4, 12, 4];

    var helmSkin = armorTierSkin(armor[0]), helmGlint = hasEnchants(armor[0]);
    var chestSkin = armorTierSkin(armor[1]), chestGlint = hasEnchants(armor[1]);
    var legsSkin = armorTierSkin(armor[2]), legsGlint = hasEnchants(armor[2]);
    var bootsSkin = armorTierSkin(armor[3]), bootsGlint = hasEnchants(armor[3]);

    rig.push();
    if (rootDrop) rig.joint(0, rootDrop, 0, 0, 0, 0);

    // Legs (right at -X, left at +X in +Z-front right-handed local coords)
    var legSideX = cfg.legX !== undefined ? cfg.legX : 2;
    for (var li = 0; li < 2; li++) {
      var isR = li === 0;
      rig.push();
      rig.joint(isR ? -legSideX : legSideX, legH, crouch ? -2 : 0, isR ? (cfg.rLegRx || 0) : (cfg.lLegRx || 0), isR ? (cfg.rLegRy || 0) : (cfg.lLegRy || 0), isR ? (cfg.rLegRz || 0) : (cfg.lLegRz || 0));
      rig.box(0, -legH * 0.5, 0, legW, legH, legD, isR ? legUvR : legUvL);
      if (legsSkin >= 0) {
        rig.box(0, -legH * 0.38, 0, legW, legH * 0.72, legD, isR ? legUvR : legUvL, { skinLayer: legsSkin, inflate: 0.55, glint: legsGlint });
      }
      if (bootsSkin >= 0) {
        rig.box(0, -legH + 2.5, 0, legW, 5, legD, isR ? legUvR : legUvL, { skinLayer: bootsSkin, inflate: 0.85, glint: bootsGlint });
      }
      rig.pop();
    }

    // Upper body pivot at waist (allows crouch/swim/twist lean)
    rig.push();
    rig.joint(0, legH, crouch ? -1.5 : 0, torsoRx, cfg.torsoRy || 0, cfg.torsoRz || 0);

    // Torso
    rig.box(0, 6, 0, 8, 12, 4, [16, 16, 8, 12, 4]);
    if (chestSkin >= 0) {
      rig.box(0, 6, 0, 8, 12, 4, [16, 16, 8, 12, 4], { skinLayer: chestSkin, inflate: 0.85, glint: chestGlint });
    }
    if (legsSkin >= 0) {
      rig.box(0, 2, 0, 8, 4, 4, [16, 24, 8, 4, 4], { skinLayer: legsSkin, inflate: 0.55, glint: legsGlint });
    }

    // Elytra wings mounted on upper back (folded neatly on ground, swept out dynamically while gliding)
    if (cfg.elytra) {
      var eSkin = skinId('ELYTRA');
      var eGlint = !!cfg.elytraGlint;
      var eTime = cfg.time || 0;
      var eGliding = !!cfg.gliding;
      var eSpd = cfg.elytraSpeed || 0;
      var ePitch = cfg.elytraPitch || 0;
      var eSwing = Math.abs(cfg.elytraSwing || 0);
      var wRx, wRy, wRz;
      if (eGliding) {
        var flutter = Math.sin(eTime * 10.5) * 0.03;
        wRx = 0.30 + clamp(-ePitch * 0.25, -0.20, 0.35);
        wRy = 0.26 + clamp(eSpd * 0.012, 0, 0.22);
        wRz = 1.18 + clamp(eSpd * 0.014, 0, 0.24) + flutter;
      } else {
        wRx = 0.22 + crouch * 0.34 + eSwing * 0.08;
        wRy = 0.10;
        wRz = 0.18 + crouch * 0.14 + Math.sin(eTime * 2.2) * 0.02;
      }
      for (var ew = 0; ew < 2; ew++) {
        var eSide = ew === 0 ? -1 : 1; // -1 = Right (-X), +1 = Left (+X)
        rig.push();
        rig.joint(eSide * 1.5, 11.5, -2.5, wRx, eSide * wRy, eSide * wRz);
        if (eSide < 0) {
          // Rotate 180 deg around Y (det = +1) so right wing mirrors left wing without negative scale culling
          rig.rot(0, PI, 0);
          rig.box(4.5, -9.5, 1.0, 10, 20, 2, [22, 0, 10, 20, 2], { skinLayer: eSkin, translucent: true, glint: eGlint });
        } else {
          rig.box(4.5, -9.5, -1.0, 10, 20, 2, [22, 0, 10, 20, 2], { skinLayer: eSkin, translucent: true, glint: eGlint });
        }
        rig.pop();
      }
    }

    // Head (with optional baby oversized scale + hat overlay + helmet)
    rig.push();
    rig.joint(0, 12, 0, -(cfg.headPitch || 0) - torsoRx * 0.65, cfg.headYaw || 0, cfg.headRoll || 0);
    if (cfg.headScale && cfg.headScale !== 1) rig.scale(cfg.headScale);
    rig.box(0, 4, 0, 8, 8, 8, [0, 0, 8, 8, 8]);
    if (cfg.hatOverlay) {
      rig.box(0, 4, 0, 8, 8, 8, [32, 0, 8, 8, 8], { inflate: 0.5, translucent: true });
    }
    if (cfg.emissiveEyes) {
      rig.box(-2.5, 3.5, 4.04, 3, 1, 0.08, [0, 0, 3, 1, 1], { skinLayer: -1, tint: cfg.emissiveEyes, emissive: 1.0 });
      rig.box(2.5, 3.5, 4.04, 3, 1, 0.08, [0, 0, 3, 1, 1], { skinLayer: -1, tint: cfg.emissiveEyes, emissive: 1.0 });
    }
    if (helmSkin >= 0) {
      rig.box(0, 4, 0, 8, 8, 8, [0, 0, 8, 8, 8], { skinLayer: helmSkin, inflate: 0.9, glint: helmGlint });
    }
    rig.pop();

    // Right Arm (-X) & Left Arm (+X)
    for (var ai = 0; ai < 2; ai++) {
      var isRA = ai === 0;
      rig.push();
      rig.joint(
        isRA ? -shoulderX : shoulderX,
        10,
        0,
        isRA ? (cfg.rArmRx || 0) : (cfg.lArmRx || 0),
        isRA ? (cfg.rArmRy || 0) : (cfg.lArmRy || 0),
        isRA ? (cfg.rArmRz || 0) : (cfg.lArmRz || 0)
      );
      rig.box(0, -(armH * 0.5 - 2), 0, armW, armH, armD, isRA ? armUvR : armUvL);
      if (chestSkin >= 0) {
        rig.box(0, -(armH * 0.5 - 2), 0, armW, armH, armD, isRA ? armUvR : armUvL, { skinLayer: chestSkin, inflate: 0.8, glint: chestGlint });
      }
      if (isRA && cfg.heldItemId) {
        rig.push();
        rig.joint(0, -(armH - 2.5), 0, 0, 0, 0);
        emitHeldItem(rig, cfg.heldItemId, cfg.heldOpts);
        rig.pop();
      }
      rig.pop();
    }

    rig.pop(); // upper body
    rig.pop(); // root
  }

  // ---- Mob Motion & Damage Helper ----
  function mobState(mob, time) {
    var vx = mob.vx || 0, vz = mob.vz || 0;
    var speed = Math.sqrt(vx * vx + vz * vz);
    var amp = mob.walkAmp !== undefined ? mob.walkAmp : (mob.limbSwingAmount !== undefined ? mob.limbSwingAmount : clamp(speed * 0.35, 0, 1));
    var phase = mob.walkPhase !== undefined ? mob.walkPhase : (mob.limbSwing !== undefined ? mob.limbSwing : time * 7.5);
    var hurt = mob.hurtTimer > 0
      ? clamp(mob.hurtTimer / 0.35, 0, 1)
      : (mob.hurtFlash > 0 ? clamp(mob.hurtFlash, 0, 1) : 0);
    var death = mob.dying
      ? clamp(mob.deathProgress !== undefined ? mob.deathProgress : ((mob.deathTimer || 0) / Math.max(0.01, mob.deathDuration || 0.55)), 0, 1)
      : (mob.deathTimer > 0 ? clamp(mob.deathTimer / 0.45, 0, 1) : (mob.dead ? 1 : 0));
    var yaw = mob.bodyYaw !== undefined ? mob.bodyYaw : (mob.yaw || 0);
    var hasExplicitHeadYaw = mob.headYaw !== undefined && (mob.bodyYaw !== undefined || Math.abs(mob.headYaw) > 0.0001 || Math.abs(yaw) < 0.0001);
    var headYaw = hasExplicitHeadYaw ? mob.headYaw : yaw;
    var dYaw = clamp(wrapAngle(yaw - headYaw), -1.1, 1.1);
    var pitch = clamp(mob.headPitch !== undefined ? mob.headPitch : (mob.pitch || 0), -0.9, 0.9);
    var flash = Math.max(hurt, death * 0.55);
    return {
      x: mob.x || 0, y: mob.y || 0, z: mob.z || 0,
      yaw: yaw, dYaw: dYaw, pitch: pitch,
      speed: speed, amp: amp, phase: phase,
      swing: Math.sin(phase) * amp,
      hurt: hurt, death: death, flash: flash,
      attack: clamp(mob.attackAnim || mob.swingProgress || 0, 0, 1),
    };
  }

  function makeMobRig(parts, skin, st, light, extraOpts) {
    var opts = {
      light: light,
      flash: (extraOpts && extraOpts.flash !== undefined) ? extraOpts.flash : st.flash,
      flashColor: (extraOpts && extraOpts.flashColor) || HURT_COL,
      tint: (extraOpts && extraOpts.tint) || WHITE,
    };
    var rig = new Rig(parts, skin, opts);
    rig.translate(st.x, st.y, st.z);
    rig.rot(0, PI - st.yaw, 0);
    if (st.death > 0) {
      rig.translate(0, st.death * 0.15, 0);
      rig.rot(0, 0, st.death * HALF_PI);
    }
    return rig;
  }

  // Quadruped 4-leg helper
  function emitQuadLegs(rig, lx, ly, lzF, lzB, w, h, d, uv, sw, sitHind) {
    var coords = [
      [-lx, ly, lzF, sw],
      [lx, ly, lzF, -sw],
      [-lx, ly, -lzB, -sw],
      [lx, ly, -lzB, sw],
    ];
    for (var i = 0; i < 4; i++) {
      var c = coords[i];
      var rx = (sitHind && i >= 2) ? -1.3 : c[3];
      rig.push();
      rig.joint(c[0], c[1], c[2], rx, 0, 0);
      rig.box(0, -h * 0.5, 0, w, h, d, uv);
      rig.pop();
    }
  }

  // ---- Individual Mob Rig Builders ----
  function emitChicken(rig, mob, st, time) {
    var airborne = mob.onGround === false || (mob.vy || 0) < -0.15;
    var flap = airborne
      ? (0.35 + Math.abs(Math.sin(time * 24)) * 1.15)
      : (0.04 + Math.abs(st.swing) * 0.38);
    // Body
    rig.box(0, 8, 0, 6, 6, 8, [0, 9, 6, 6, 8]);
    // Head + Beak + Wattle + Red Comb
    rig.push();
    rig.joint(0, 10, 4, -st.pitch, st.dYaw, 0);
    rig.box(0, 3, 0.5, 4, 6, 3, [0, 0, 4, 6, 3]);
    rig.box(0, 3, 3.0, 4, 2, 2, [14, 0, 4, 2, 2]);
    rig.box(0, 1, 2.5, 2, 2, 2, [14, 4, 2, 2, 2]);
    rig.box(0, 6.6, 0.5, 1, 1.4, 2.4, [14, 4, 2, 2, 2]);
    rig.pop();
    // Wings (right -X flaps rz < 0 up, left +X flaps rz > 0 up)
    rig.push(); rig.joint(-3.5, 10.5, 0, 0, 0, -flap); rig.box(0, -2, 0, 1, 4, 6, [28, 13, 1, 4, 6]); rig.pop();
    rig.push(); rig.joint(3.5, 10.5, 0, 0, 0, flap);   rig.box(0, -2, 0, 1, 4, 6, [28, 13, 1, 4, 6]); rig.pop();
    // Slender orange legs + flat webbed feet
    rig.push();
    rig.joint(-1.5, 5, 0, st.swing * 0.9, 0, 0);
    rig.box(0, -2.2, 0, 1.2, 4.6, 1.2, [26, 0, 3, 5, 3]);
    rig.box(0, -4.6, 0.7, 2.8, 0.8, 2.8, [26, 0, 3, 5, 3]);
    rig.pop();
    rig.push();
    rig.joint(1.5, 5, 0, -st.swing * 0.9, 0, 0);
    rig.box(0, -2.2, 0, 1.2, 4.6, 1.2, [26, 0, 3, 5, 3]);
    rig.box(0, -4.6, 0.7, 2.8, 0.8, 2.8, [26, 0, 3, 5, 3]);
    rig.pop();
  }

  var VILLAGER_PROF_SKINS = {
    farmer: 'VILLAGER_FARMER',
    librarian: 'VILLAGER_LIBRARIAN',
    blacksmith: 'VILLAGER_BLACKSMITH',
    cleric: 'VILLAGER_CLERIC',
    fletcher: 'VILLAGER_FLETCHER',
  };

  function emitVillagerBase(rig, st, isWitch, time, profession) {
    var sw = st.swing * 0.7;
    var prof = (!isWitch && profession) ? String(profession).toLowerCase() : '';
    // Head + Nose
    rig.push();
    rig.joint(0, 24, 0, -st.pitch, st.dYaw, 0);
    rig.box(0, 5, 0, 8, 10, 8, [0, 0, 8, 10, 8]);
    rig.box(0, 2, 5, 2, 4, 2, [24, 0, 2, 4, 2]);
    if (isWitch) {
      // 3-tier pointed Witch Hat
      rig.push();
      rig.joint(0, 10, 0, -0.05, 0, 0);
      rig.box(0, 1, 0, 10, 2, 10, [0, 44, 10, 2, 10]);
      rig.joint(0, 2, -0.4, -0.1, 0, 0.06);
      rig.box(0, 2, 0, 7, 4, 7, [36, 0, 7, 4, 7]);
      rig.joint(0, 4, -0.5, -0.18, 0, 0.1);
      rig.box(0, 2, 0, 4, 4, 4, [44, 12, 4, 4, 4]);
      rig.pop();
    } else if (prof === 'farmer') {
      // Wide golden straw brim hat + crown
      rig.box(0, 9.2, 0, 14, 1.5, 14, [0, 48, 12, 2, 12]);
      rig.box(0, 10.8, 0, 8.6, 2.2, 8.6, [48, 48, 4, 4, 4]);
    } else if (prof === 'librarian') {
      // Scholar crimson tome hat resting on crown
      rig.box(0, 10.2, 0, 9.5, 1.6, 9.5, [0, 48, 12, 2, 12]);
      rig.box(0, 11.4, 0, 6.2, 1.6, 7.6, [48, 48, 4, 4, 4]);
    } else if (prof === 'blacksmith') {
      // Dark steel forge visor rim
      rig.box(0, 8.4, 1.0, 9.2, 1.5, 9.4, [0, 48, 12, 2, 12]);
    } else if (prof === 'cleric') {
      // Royal amethyst cowl brim + golden crest
      rig.box(0, 10.1, 0, 9.2, 1.4, 9.2, [0, 48, 12, 2, 12]);
      rig.box(0, 11.3, 0, 3.6, 1.8, 3.6, [48, 48, 4, 4, 4]);
    } else if (prof === 'fletcher') {
      // Forest hunter cap + crimson feather plume
      rig.box(0, 9.8, 0.3, 9.4, 1.6, 9.4, [0, 48, 12, 2, 12]);
      rig.push();
      rig.joint(-4.2, 10.8, -0.5, -0.25, 0, 0.32);
      rig.box(0, 2.0, 0, 1.4, 4.2, 1.4, [48, 48, 4, 4, 4]);
      rig.pop();
    }
    rig.pop();
    // Torso/Robe
    rig.box(0, 18, 0, 8, 12, 6, [16, 20, 8, 12, 6]);
    // Folded Arms
    rig.push();
    rig.joint(0, 21, 1, -0.75 + Math.sin(time * 2) * 0.02, 0, 0);
    rig.box(-6, -3, 0, 4, 8, 4, [44, 22, 4, 8, 4]);
    rig.box(6, -3, 0, 4, 8, 4, [44, 22, 4, 8, 4]);
    rig.box(0, -5, 0, 8, 4, 4, [40, 38, 8, 4, 4]);
    rig.pop();
    // Legs
    rig.push(); rig.joint(-2, 12, 0, sw, 0, 0);  rig.box(0, -6, 0, 4, 12, 4, [0, 22, 4, 12, 4]); rig.pop();
    rig.push(); rig.joint(2, 12, 0, -sw, 0, 0);  rig.box(0, -6, 0, 4, 12, 4, [0, 22, 4, 12, 4]); rig.pop();
  }

  // Towering ~2.9-block Deep Dark boss: broad sculk ribcage, pulsing glowing heart,
  // horned acoustic tendril ears, massive swinging arms, sniff/roar/sonic-boom animations.
  function emitWarden(rig, mob, st, time) {
    var sw = st.swing * 0.65;
    var anger = clamp((mob.anger || 0) / 150, 0, 1);
    var sonicCharge = clamp(mob.sonicCharge || 0, 0, 1);
    var roaring = (mob.roarTimer || 0) > 0;
    var sniffing = (mob.sniffTimer || 0) > 0;
    var atk = st.attack > 0 ? Math.sin(st.attack * PI) : 0;

    // Heartbeat pulse speeds up with anger and flares during sonic boom
    var pulseFreq = 3.2 + anger * 10.5 + sonicCharge * 16.0;
    var heartBeat = 0.5 + 0.5 * Math.sin(time * pulseFreq);
    var tendrilTwitch = Math.sin(time * (4.5 + anger * 14.0 + (sniffing ? 12.0 : 0))) * (0.10 + anger * 0.16 + (sniffing ? 0.14 : 0));

    // Upper-body posture dynamics (stomping sway, sniffing lean, roar arch, sonic recoil)
    var torsoRoll = Math.sin(st.walkPhase) * 0.065 * st.walkAmp + (roaring ? Math.sin(time * 28) * 0.05 : 0);
    var torsoPitch = 0.08 + (sniffing ? 0.18 : 0) - (roaring ? 0.32 : 0) - sonicCharge * 0.36 + atk * 0.24;
    var headPitch = -st.pitch + (sniffing ? (-0.34 + Math.sin(time * 13) * 0.12) : 0) - (roaring ? 0.42 : 0) - sonicCharge * 0.22;
    var headYaw = st.dYaw + (sniffing ? Math.sin(time * 7.5) * 0.28 : 0);

    // 1. Thick Sculk Legs (0..14 px)
    rig.push();
    rig.joint(-5.2, 14, 0, sw, 0, 0);
    rig.box(0, -7, 0, 6.5, 14, 6.5, [0, 40, 6, 12, 6]);
    rig.pop();
    rig.push();
    rig.joint(5.2, 14, 0, -sw, 0, 0);
    rig.box(0, -7, 0, 6.5, 14, 6.5, [0, 40, 6, 12, 6]);
    rig.pop();

    // 2. Articulated Upper Torso + Ribcage + Soul Heart + Pauldrons + Arms + Head
    rig.push();
    rig.joint(0, 14, 0, torsoPitch, 0, torsoRoll);

    // Broad dark-teal sculk ribcage torso (14..33 px)
    rig.box(0, 9.5, 0, 18, 19, 11, [0, 18, 12, 14, 8]);

    // Pulsing emissive glowing Soul Heart Core inset inside open ribcage
    var coreScale = 1.0 + heartBeat * (0.08 + anger * 0.10 + sonicCharge * 0.22);
    var coreEmissive = clamp(0.65 + heartBeat * 0.35 + sonicCharge * 0.5, 0.65, 1.0);
    rig.push();
    rig.joint(0, 11.2, 5.4, 0, 0, 0);
    rig.scale(coreScale, coreScale, 1.0);
    rig.box(0, 0, 0, 6.4, 7.6, 1.8, [52, 0, 4, 5, 2], { emissive: coreEmissive });
    rig.pop();

    // Hunched Bone Shoulder Pauldrons
    rig.box(-10.2, 17.5, 0, 6.8, 4.5, 8.2, [24, 40, 8, 6, 6]);
    rig.box(10.2, 17.5, 0, 6.8, 4.5, 8.2, [24, 40, 8, 6, 6]);

    // Massive Swinging Arms (hang below knees; smash on melee; fling wide on roar/sonic boom)
    var armSwing = sw * 0.85;
    var armRaise = atk > 0 ? (-2.15 * atk) : (roaring ? -1.05 : (sonicCharge > 0 ? -0.85 * sonicCharge : 0));
    var armOut = 0.08 + (roaring ? 0.58 : 0) + sonicCharge * 0.72;
    rig.push();
    rig.joint(-12.4, 16.5, 0.5, armRaise !== 0 ? armRaise : -armSwing, 0, -armOut);
    rig.box(0, -11.5, 0, 7.2, 24, 7.2, [40, 18, 6, 16, 6]);
    rig.pop();
    rig.push();
    rig.joint(12.4, 16.5, 0.5, armRaise !== 0 ? armRaise : armSwing, 0, armOut);
    rig.box(0, -11.5, 0, 7.2, 24, 7.2, [40, 18, 6, 16, 6]);
    rig.pop();

    // Blind Horned Skull + Acoustic Tendril Ears (top ~46.5 px = 2.91 blocks)
    rig.push();
    rig.joint(0, 19.2, 1.6, headPitch, headYaw, 0);
    rig.box(0, 6.0, 0, 13, 12, 10, [0, 0, 10, 10, 8]);
    // Acoustic Tendril Ears (Left & Right)
    var earEmissive = clamp(0.45 + anger * 0.45 + sonicCharge * 0.55 + (sniffing ? 0.25 : 0), 0.45, 1.0);
    rig.push();
    rig.joint(-7.0, 8.6, 0, 0, 0, -0.32 - tendrilTwitch);
    rig.box(-2.8, 3.6, 0, 6.8, 8.8, 1.8, [38, 0, 5, 8, 2], { emissive: earEmissive });
    rig.pop();
    rig.push();
    rig.joint(7.0, 8.6, 0, 0, 0, 0.32 + tendrilTwitch);
    rig.box(2.8, 3.6, 0, 6.8, 8.8, 1.8, [38, 0, 5, 8, 2], { emissive: earEmissive });
    rig.pop();
    rig.pop();

    rig.pop();
  }

  function emitEnderDragon(rig, mob, st, time) {
    var wingPh = mob.wingPhase !== undefined ? mob.wingPhase : time * 4.5;
    var flap = Math.sin(wingPh);
    var flapOuter = Math.sin(wingPh - 0.7);
    var jawOpen = 0.12 + (mob.breathing || mob.attacking ? 0.35 : 0.12) * (0.5 + 0.5 * Math.sin(time * 5));

    // Scale dragon cleanly (~4.5 blocks wingspan) and elevate torso
    rig.translate(0, 1.4, 0);
    rig.scale(1.5);

    // Main Torso + Dorsal Spikes
    rig.box(0, 0, 0, 12, 12, 16, [0, 38, 10, 10, 10]);
    for (var sp = -5; sp <= 5; sp += 5) {
      rig.box(0, 7.5, sp, 2, 3, 4, [40, 0, 6, 6, 6]);
    }

    // 5-Segment Articulated Neck + Head + Snout + Animated Jaw + Horns + Glowing Eyes
    rig.push();
    rig.joint(0, 1, 8, 0, 0, 0);
    for (var ni = 0; ni < 5; ni++) {
      var nWave = Math.sin(time * 3.2 - ni * 0.45) * 0.08;
      rig.joint(0, 0, 5.2, nWave - st.pitch * 0.15, st.dYaw * 0.16, 0);
      rig.box(0, 0, 0, 6, 6, 6, [40, 0, 6, 6, 6]);
      rig.box(0, 4, 0, 1.5, 2.5, 3, [40, 0, 6, 6, 6]);
    }
    // Dragon Head
    rig.joint(0, 0, 6, -st.pitch * 0.35, st.dYaw * 0.25, 0);
    rig.box(0, 0, 2, 12, 12, 12, [0, 0, 12, 12, 12]);
    // Horns
    rig.box(-4, 7.5, -1, 2, 4, 5, [40, 0, 6, 6, 6]);
    rig.box(4, 7.5, -1, 2, 4, 5, [40, 0, 6, 6, 6]);
    // Glowing Magenta Eyes
    rig.box(-3.5, 1.0, 8.06, 3, 2, 0.1, [0, 0, 3, 2, 1], { skinLayer: -1, tint: [0.92, 0.25, 0.98, 1], emissive: 1.0 });
    rig.box(3.5, 1.0, 8.06, 3, 2, 0.1, [0, 0, 3, 2, 1], { skinLayer: -1, tint: [0.92, 0.25, 0.98, 1], emissive: 1.0 });
    // Upper Snout
    rig.box(0, 0.5, 12, 8, 6, 10, [0, 24, 8, 6, 8]);
    // Hinged Lower Jaw
    rig.push();
    rig.joint(0, -3, 7, jawOpen, 0, 0);
    rig.box(0, -1.5, 5, 8, 3, 10, [32, 24, 8, 3, 8]);
    rig.pop();
    rig.pop();

    // 2 Articulated Flapping Wings (Left +X, Right -X)
    for (var wi = 0; wi < 2; wi++) {
      var side = wi === 0 ? -1 : 1; // -1 = Right, +1 = Left
      rig.push();
      rig.joint(side * 6, 4, 4, 0, 0, side * flap * 0.65);
      // Inner Wing Arm & Membrane
      rig.box(side * 8, 0, 0, 16, 2, 2, [42, 38, 8, 2, 2]);
      rig.box(side * 8, -0.5, -6, 16, 1, 10, [42, 44, 6, 2, 4], { translucent: true });
      // Outer Wing Arm & Membrane
      rig.joint(side * 16, 0, 0, 0, -side * 0.15, side * flapOuter * 0.55);
      rig.box(side * 8, 0, 0, 16, 2, 2, [42, 38, 8, 2, 2]);
      rig.box(side * 8, -0.5, -5.5, 16, 1, 10, [42, 44, 6, 2, 4], { translucent: true });
      rig.pop();
    }

    // 4 Tucked Legs
    for (var li = 0; li < 4; li++) {
      var lx = (li % 2 === 0 ? -7 : 7), lz = li < 2 ? 5 : -6;
      rig.push();
      rig.joint(lx, -5, lz, 0.75 + Math.sin(wingPh + li) * 0.1, 0, 0);
      rig.box(0, -4, 0, 4, 8, 4, [40, 0, 6, 6, 6]);
      rig.joint(0, -8, 0, 0.6, 0, 0);
      rig.box(0, -3.5, 0, 3, 7, 3, [40, 0, 6, 6, 6]);
      rig.pop();
    }

    // 8-Segment Undulating Tail
    rig.push();
    rig.joint(0, 0, -8, 0, 0, 0);
    for (var ti = 0; ti < 8; ti++) {
      var tScale = 1 - ti * 0.06;
      var tYaw = Math.sin(time * 3.4 - ti * 0.55) * 0.12;
      var tPitch = Math.cos(time * 2.8 - ti * 0.45) * 0.06;
      rig.joint(0, 0, -5.4 * tScale, tPitch, tYaw, 0);
      rig.box(0, 0, 0, 6 * tScale, 6 * tScale, 6 * tScale, [40, 0, 6, 6, 6]);
      if (ti % 2 === 0) rig.box(0, 3.8 * tScale, 0, 1.5, 2.2 * tScale, 3 * tScale, [40, 0, 6, 6, 6]);
    }
    rig.pop();
  }

  function emitWither(rig, mob, st, time) {
    var charging = !!((mob.invulTimer || 0) > 0 || (mob.chargeTimer || 0) > 0 || mob.charging);
    var armored = !!(mob.armored || (mob.hp !== undefined && mob.maxHp > 0 && mob.hp <= mob.maxHp * 0.5));
    var armorSkin = skinId('WITHER_ARMOR');
    var armorInf = 0.72 + Math.sin(time * 8.0) * 0.14;
    var armorOpts = armored ? {
      skinLayer: armorSkin,
      inflate: armorInf,
      translucent: true,
      emissive: 0.85,
      tint: [0.68, 0.88, 1.0, 0.70],
      glint: true,
    } : null;
    var bodyEmissive = charging ? (0.45 + 0.35 * Math.abs(Math.sin(time * 16))) : 0.12;
    var bodyOpts = { emissive: bodyEmissive };

    function emitPart(cx, cy, cz, w, h, d, uv) {
      rig.box(cx, cy, cz, w, h, d, uv, bodyOpts);
      if (armorOpts) rig.box(cx, cy, cz, w, h, d, uv, armorOpts);
    }

    var hover = 0.42 + Math.sin(time * 2.8) * 0.12;
    var pulse = charging ? (1.0 + Math.sin(time * 18) * 0.05) : 1.0;
    rig.translate(0, hover, 0);
    rig.scale(1.22 * pulse);

    // Upper Spine (shoulders supporting all 3 heads)
    emitPart(0, 22, 0, 20, 3, 3, [0, 16, 20, 3, 3]);

    // Center Head [0, 0, 8, 8, 8]
    rig.push();
    rig.joint(0, 23.5, 0, -st.pitch, st.dYaw, 0);
    emitPart(0, 4, 0, 8, 8, 8, [0, 0, 8, 8, 8]);
    rig.pop();

    // Right (-X) & Left (+X) Side Heads [32, 0, 6, 6, 6]
    var rHeadYaw = (mob.sideHeadYawR !== undefined)
      ? clamp(wrapAngle(st.yaw - mob.sideHeadYawR), -1.1, 1.1)
      : (st.dYaw * 0.7 - 0.18 + Math.sin(time * 1.7 + 0.7) * 0.24);
    var lHeadYaw = (mob.sideHeadYawL !== undefined)
      ? clamp(wrapAngle(st.yaw - mob.sideHeadYawL), -1.1, 1.1)
      : (st.dYaw * 0.7 + 0.18 + Math.cos(time * 1.5) * 0.24);
    var rHeadPitch = -st.pitch * 0.8 + Math.sin(time * 2.1 + 1.0) * 0.14;
    var lHeadPitch = -st.pitch * 0.8 + Math.cos(time * 2.3) * 0.14;

    rig.push();
    rig.joint(-9.5, 22.8, 0, rHeadPitch, rHeadYaw, 0);
    emitPart(0, 3, 0, 6, 6, 6, [32, 0, 6, 6, 6]);
    rig.pop();

    rig.push();
    rig.joint(9.5, 22.8, 0, lHeadPitch, lHeadYaw, 0);
    emitPart(0, 3, 0, 6, 6, 6, [32, 0, 6, 6, 6]);
    rig.pop();

    // Articulated Ribcage Spine + 3 Rib Bars + Curving Tail
    var spineTilt = 0.16 + Math.cos(time * 3.0) * 0.08 + st.amp * 0.14;
    rig.push();
    rig.joint(0, 20.5, 0, spineTilt, 0, 0);
    emitPart(0, -5, 0, 3, 10, 3, [0, 22, 3, 10, 3]);
    // 3 horizontal Rib Bars
    emitPart(0, -2.2, 0.4, 11, 2, 2, [24, 22, 11, 2, 2]);
    emitPart(0, -5.0, 0.5, 11, 2, 2, [24, 22, 11, 2, 2]);
    emitPart(0, -7.8, 0.4, 11, 2, 2, [24, 22, 11, 2, 2]);

    // Tail hanging below ribcage spine
    rig.push();
    rig.joint(0, -10, 0, 0.22 + Math.sin(time * 3.4) * 0.14, 0, Math.sin(time * 2.6) * 0.06);
    emitPart(0, -3, 0, 3, 6, 3, [12, 22, 3, 6, 3]);
    rig.pop();
    rig.pop();
  }

  // ---- PUBLIC: buildMobParts(mob, time, light) ----
  function buildMobParts(mob, time, light) {
    var parts = [];
    if (!mob) return parts;
    time = time || 0;
    var type = String(mob.type || 'pig').toLowerCase();
    var st = mobState(mob, time);
    var sw = st.swing * 0.85;
    var babyScale = (mob.isBaby || mob.baby) ? 0.55 : 1;

    // Special composite: Chicken Jockey (Chicken mount + Baby Zombie rider)
    if (type === 'chicken_jockey') {
      if (!mob.mountDead) {
        var cRig = makeMobRig(parts, skinId('CHICKEN'), st, light);
        emitChicken(cRig, mob, st, time);
      }
      if (!mob.dismounted && mob.hasRider !== false) {
        var zRig = makeMobRig(parts, skinId('ZOMBIE'), st, light);
        zRig.translate(0, mob.mountDead ? 0 : 0.34, mob.mountDead ? 0 : -0.04);
        zRig.scale(0.5);
        var armBob = Math.sin(time * 6) * 0.06 - Math.sin(st.attack * PI) * 0.6;
        emitBiped(zRig, {
          headYaw: st.dYaw, headPitch: st.pitch, headScale: 1.5,
          rArmRx: -HALF_PI + armBob, lArmRx: -HALF_PI - armBob,
          rLegRx: mob.mountDead ? sw * 1.4 : -1.25, lLegRx: mob.mountDead ? -sw * 1.4 : -1.25,
          rLegRy: mob.mountDead ? 0 : -0.25, lLegRy: mob.mountDead ? 0 : 0.25,
        });
      }
      return parts;
    }

    // Ender Dragon boss
    if (type === 'ender_dragon') {
      var dRig = makeMobRig(parts, skinId('ENDER_DRAGON'), st, light);
      emitEnderDragon(dRig, mob, st, time);
      return parts;
    }

    // Wither boss
    if (type === 'wither') {
      var wCharging = !!((mob.invulTimer || 0) > 0 || (mob.chargeTimer || 0) > 0 || mob.charging);
      var wFlashWhite = wCharging && (Math.floor(time * 12) % 2 === 0);
      var wRig = makeMobRig(parts, skinId('WITHER'), st, light, {
        flash: wFlashWhite ? 0.65 : st.flash,
        flashColor: wFlashWhite ? WHITE_COL : HURT_COL,
      });
      emitWither(wRig, mob, st, time);
      return parts;
    }

    // Warden Deep Dark boss
    if (type === 'warden') {
      var sonicGlow = (mob.sonicCharge || 0) > 0.55;
      var wdRig = makeMobRig(parts, skinId('WARDEN'), st, light, {
        flash: sonicGlow ? Math.max(st.flash, 0.28) : st.flash,
        flashColor: sonicGlow ? [0.25, 0.92, 0.96] : HURT_COL,
      });
      emitWarden(wdRig, mob, st, time);
      return parts;
    }

    // Creeper fuse swell & white flash
    if (type === 'creeper') {
      var fuseDur = mob.fuseDuration || 1.5;
      var fuse = mob.fusing
        ? clamp((mob.fuseTimer || 0) / fuseDur, 0, 1)
        : clamp((mob.fuseTimer || mob.creeperFuse || 0) / fuseDur, 0, 1);
      var flashWhite = fuse > 0 && ((Math.floor(fuse * 14) % 2 === 0) || fuse > 0.85);
      var crRig = makeMobRig(parts, skinId('CREEPER'), st, light, {
        flash: flashWhite ? 0.92 : st.flash,
        flashColor: flashWhite ? WHITE_COL : HURT_COL,
      });
      if (fuse > 0) {
        var pulse = 1 + Math.sin(fuse * fuse * 20) * 0.12 * fuse + fuse * 0.28;
        crRig.scale(pulse, 1 / Math.sqrt(pulse), pulse);
      }
      crRig.box(0, 12, 0, 8, 12, 4, [16, 16, 8, 12, 4]);
      crRig.push();
      crRig.joint(0, 18, 0, -st.pitch, st.dYaw, 0);
      crRig.box(0, 4, 0, 8, 8, 8, [0, 0, 8, 8, 8]);
      crRig.pop();
      emitQuadLegs(crRig, 2, 6, 4, 4, 4, 6, 4, [0, 16, 4, 6, 4], sw);
      return parts;
    }

    var rig;
    switch (type) {
      case 'pig': {
        rig = makeMobRig(parts, skinId('PIG'), st, light);
        if (babyScale !== 1) rig.scale(babyScale);
        rig.box(0, 10, 0, 10, 8, 16, [0, 32, 10, 8, 16]);
        rig.push();
        rig.joint(0, 12, 8, -st.pitch, st.dYaw, 0);
        if (babyScale !== 1) rig.scale(1.4);
        rig.box(0, 0, 2, 8, 8, 8, [0, 0, 8, 8, 8]);
        rig.box(0, -1.5, 6.5, 4, 3, 1, [16, 16, 4, 3, 1]);
        rig.pop();
        emitQuadLegs(rig, 3, 6, 5, 5, 4, 6, 4, [0, 16, 4, 6, 4], sw);
        break;
      }

      case 'cow': {
        rig = makeMobRig(parts, skinId('COW'), st, light);
        if (babyScale !== 1) rig.scale(babyScale);
        rig.box(0, 17, 0, 12, 10, 18, [0, 32, 12, 10, 18]);
        rig.push();
        rig.joint(0, 11.6, -4, HALF_PI, 0, 0);
        rig.box(0, 0, 0, 4, 6, 1, [52, 0, 4, 6, 1]);
        rig.pop();
        rig.push();
        rig.joint(0, 20, 9, -st.pitch, st.dYaw, 0);
        if (babyScale !== 1) rig.scale(1.4);
        rig.box(0, 0, 2, 8, 8, 6, [0, 0, 8, 8, 6]);
        rig.box(-4.5, 3.5, 1.5, 1, 3, 1, [22, 0, 1, 3, 1]);
        rig.box(4.5, 3.5, 1.5, 1, 3, 1, [22, 0, 1, 3, 1]);
        rig.pop();
        emitQuadLegs(rig, 4, 12, 6, 6, 4, 12, 4, [0, 16, 4, 12, 4], sw);
        break;
      }

      case 'sheep': {
        rig = makeMobRig(parts, skinId('SHEEP'), st, light);
        if (babyScale !== 1) rig.scale(babyScale);
        var wSkin = skinId('SHEEP_WOOL');
        var wTint = mob.woolColor ? [mob.woolColor[0], mob.woolColor[1], mob.woolColor[2], 1] : WHITE;
        var hasWool = !mob.sheared;
        rig.box(0, 15, 0, 8, 6, 16, [0, 32, 8, 6, 16]);
        if (hasWool) rig.box(0, 15, 0, 8, 6, 16, [0, 32, 8, 6, 16], { skinLayer: wSkin, inflate: 1.5, tint: wTint });
        rig.push();
        rig.joint(0, 18, 8, -st.pitch, st.dYaw, 0);
        if (babyScale !== 1) rig.scale(1.4);
        rig.box(0, 0, 2, 6, 6, 8, [0, 0, 6, 6, 8]);
        if (hasWool) rig.box(0, 0.2, 0.8, 6, 6, 6, [0, 0, 6, 6, 8], { skinLayer: wSkin, inflate: 0.75, tint: wTint });
        rig.pop();
        var sLegs = [[-3, 12, 5, sw], [3, 12, 5, -sw], [-3, 12, -5, -sw], [3, 12, -5, sw]];
        for (var sl = 0; sl < 4; sl++) {
          rig.push();
          rig.joint(sLegs[sl][0], sLegs[sl][1], sLegs[sl][2], sLegs[sl][3], 0, 0);
          rig.box(0, -6, 0, 4, 12, 4, [0, 16, 4, 12, 4]);
          if (hasWool) rig.box(0, -3, 0, 4, 6, 4, [0, 16, 4, 12, 4], { skinLayer: wSkin, inflate: 0.6, tint: wTint });
          rig.pop();
        }
        break;
      }

      case 'chicken': {
        rig = makeMobRig(parts, skinId('CHICKEN'), st, light);
        if (babyScale !== 1) rig.scale(babyScale);
        emitChicken(rig, mob, st, time);
        break;
      }

      case 'wolf': {
        var tamed = !!mob.tamed;
        var sitting = !!mob.sitting;
        rig = makeMobRig(parts, skinId(tamed ? 'WOLF_TAME' : 'WOLF'), st, light);
        if (babyScale !== 1) rig.scale(babyScale);
        var hpRatio = (mob.hp !== undefined && mob.maxHp) ? clamp(mob.hp / mob.maxHp, 0.15, 1) : 0.85;
        // Neck/Mane & Body
        rig.push();
        if (sitting) rig.joint(0, -2.5, 0, 0.55, 0, 0);
        rig.box(0, 10, 3.5, 8, 6, 7, [21, 0, 8, 6, 7]);
        rig.box(0, 10, -3.5, 6, 6, 9, [18, 14, 6, 6, 9]);
        // Wagging Tail
        rig.push();
        var tailWag = tamed ? Math.sin(time * 9) * 0.45 : Math.sin(time * 3) * 0.12;
        var tailPitch = mob.angry ? 0.5 : (0.95 - hpRatio * 0.65);
        rig.joint(0, 11, -8, tailPitch, 0, tailWag);
        rig.box(0, -4, 0, 2, 8, 2, [9, 18, 2, 8, 2]);
        rig.pop();
        rig.pop();
        if (tamed) {
          rig.box(0, 10.2, 6.8, 6.5, 6.2, 1.3, [0, 0, 6, 6, 2], { skinLayer: -1, tint: [0.84, 0.14, 0.14, 1] });
          rig.box(0, 7.6, 7.55, 1.6, 1.6, 0.5, [0, 0, 2, 2, 1], { skinLayer: -1, tint: [0.96, 0.80, 0.22, 1] });
        }
        // Head + Ears + Snout
        rig.push();
        rig.joint(0, sitting ? 11.5 : 10.5, 7, -st.pitch, st.dYaw, tamed ? Math.sin(time * 1.5) * 0.08 : 0);
        rig.box(0, 0, 1, 6, 6, 4, [0, 0, 6, 6, 4]);
        rig.box(-2, 4, 0.5, 2, 2, 1, [16, 14, 2, 2, 1]);
        rig.box(2, 4, 0.5, 2, 2, 1, [16, 14, 2, 2, 1]);
        rig.box(0, -1.5, 4.5, 3, 3, 4, [0, 10, 3, 3, 4]);
        if (mob.angry) {
          rig.box(-1.5, 0.5, 3.04, 1.2, 1, 0.08, [0, 0, 1, 1, 1], { skinLayer: -1, tint: [1, 0.12, 0.12, 1], emissive: 1 });
          rig.box(1.5, 0.5, 3.04, 1.2, 1, 0.08, [0, 0, 1, 1, 1], { skinLayer: -1, tint: [1, 0.12, 0.12, 1], emissive: 1 });
        }
        rig.pop();
        // Legs
        emitQuadLegs(rig, 1.8, sitting ? 7.5 : 8, 4.5, 5.5, 2, 8, 2, [0, 18, 2, 8, 2], sitting ? 0 : sw, sitting);
        break;
      }

      case 'horse': {
        rig = makeMobRig(parts, skinId('HORSE'), st, light);
        if (babyScale !== 1) rig.scale(babyScale);
        rig.box(0, 18, 0, 10, 10, 22, [0, 0, 10, 10, 16]);
        // Neck + Mane + Head + Ears
        rig.push();
        rig.joint(0, 21, 9, 0.42 - st.pitch * 0.4, st.dYaw * 0.7, 0);
        rig.box(0, 6, 0, 4, 12, 7, [0, 28, 4, 12, 6]);
        rig.box(0, 6, -4, 2, 12, 2, [20, 44, 2, 12, 2]);
        rig.joint(0, 11, 2, 0.15 - st.pitch * 0.4, st.dYaw * 0.3, 0);
        rig.box(0, 1, 2.5, 6, 5, 8, [20, 28, 6, 5, 8]);
        rig.box(0, 0.5, 8, 4, 4, 4, [0, 46, 4, 4, 4]);
        rig.box(-2, 4.5, -0.5, 2, 3, 1, [54, 0, 2, 3, 1]);
        rig.box(2, 4.5, -0.5, 2, 3, 1, [54, 0, 2, 3, 1]);
        rig.pop();
        // Tail
        rig.push();
        rig.joint(0, 20, -11, 0.35 + st.amp * 0.25, 0, Math.sin(time * 3.5) * 0.14);
        rig.box(0, -6, 0, 3, 12, 3, [32, 44, 3, 12, 3]);
        rig.pop();
        emitQuadLegs(rig, 3.5, 14, 8, 8, 4, 14, 4, [48, 28, 4, 14, 4], sw);
        break;
      }

      case 'rabbit': {
        rig = makeMobRig(parts, skinId('RABBIT'), st, light);
        var hop = (mob.onGround === false) ? 0.32 : (Math.abs(st.swing) * 0.18);
        rig.box(0, 5 + hop * 2, 0, 6, 5, 9, [0, 0, 6, 5, 9]);
        // Head + Nose + Tall Ears
        rig.push();
        rig.joint(0, 7.5 + hop * 2, 4.5, -st.pitch, st.dYaw, 0);
        rig.box(0, 1.5, 0.5, 5, 4, 5, [32, 0, 5, 4, 5]);
        rig.box(0, 1.2, 3.3, 1, 1, 1, [32, 9, 1, 1, 1]);
        rig.push(); rig.joint(-1.4, 3.5, -0.8, -0.15, 0, -0.1); rig.box(0, 2.5, 0, 2, 5, 1, [52, 0, 2, 5, 1]); rig.pop();
        rig.push(); rig.joint(1.4, 3.5, -0.8, -0.15, 0, 0.1);   rig.box(0, 2.5, 0, 2, 5, 1, [52, 0, 2, 5, 1]); rig.pop();
        rig.pop();
        // Tail
        rig.box(0, 6.2 + hop * 2, -5.2, 3, 3, 2, [52, 6, 3, 3, 2]);
        // Hind & Front legs
        rig.push(); rig.joint(-3, 3, -2, -hop * 1.6, 0, 0); rig.box(0, -1, 0, 2, 4, 5, [16, 15, 2, 4, 5]); rig.pop();
        rig.push(); rig.joint(3, 3, -2, -hop * 1.6, 0, 0);  rig.box(0, -1, 0, 2, 4, 5, [16, 15, 2, 4, 5]); rig.pop();
        rig.push(); rig.joint(-2, 5, 3, hop * 1.4, 0, 0);   rig.box(0, -2.5, 0, 2, 7, 2, [8, 15, 2, 7, 2]); rig.pop();
        rig.push(); rig.joint(2, 5, 3, hop * 1.4, 0, 0);    rig.box(0, -2.5, 0, 2, 7, 2, [8, 15, 2, 7, 2]); rig.pop();
        break;
      }

      case 'squid': {
        rig = makeMobRig(parts, skinId('SQUID'), st, light);
        var sqPulse = Math.sin(time * 3.2);
        rig.joint(0, 14, 0, st.pitch * 0.5 + 0.15 * sqPulse, 0, 0);
        rig.box(0, 0, 0, 12, 16, 12, [0, 0, 12, 16, 12]);
        for (var ti = 0; ti < 8; ti++) {
          var ang = (ti / 8) * TWO_PI;
          var flare = 0.25 + (0.5 + 0.5 * Math.sin(time * 3.5 + ti * 0.35)) * 0.55;
          rig.push();
          rig.joint(Math.cos(ang) * 4.5, -8, Math.sin(ang) * 4.5, 0, -ang, 0);
          rig.rot(0, 0, flare);
          rig.box(0, -8, 0, 2, 18, 2, [48, 0, 2, 18, 2]);
          rig.pop();
        }
        break;
      }

      case 'villager':
      case 'witch': {
        var vProfKey = (type === 'villager' && mob.profession) ? String(mob.profession).toLowerCase() : '';
        var vSkinName = type === 'witch' ? 'WITCH' : (VILLAGER_PROF_SKINS[vProfKey] || 'VILLAGER');
        rig = makeMobRig(parts, skinId(vSkinName), st, light);
        emitVillagerBase(rig, st, type === 'witch', time, vProfKey);
        break;
      }

      case 'iron_golem': {
        rig = makeMobRig(parts, skinId('IRON_GOLEM'), st, light);
        var atkArm = st.attack > 0 ? (-2.1 * Math.sin(st.attack * PI)) : 0;
        // Legs
        rig.push(); rig.joint(-4.5, 16, 0, sw * 0.6, 0, 0); rig.box(0, -8, 0, 6, 16, 5, [38, 42, 6, 16, 5]); rig.pop();
        rig.push(); rig.joint(4.5, 16, 0, -sw * 0.6, 0, 0); rig.box(0, -8, 0, 6, 16, 5, [38, 42, 6, 16, 5]); rig.pop();
        // Waist + Broad Upper Torso
        rig.box(0, 18.5, 0, 9, 5, 6, [0, 44, 9, 5, 6]);
        rig.box(0, 27, 0, 18, 12, 11, [0, 20, 14, 12, 10]);
        // Head + Nose
        rig.push();
        rig.joint(0, 33, 2, -st.pitch, st.dYaw, 0);
        rig.box(0, 5, 0, 8, 10, 8, [0, 0, 8, 10, 8]);
        rig.box(0, 2, 5, 2, 4, 2, [24, 0, 2, 4, 2]);
        rig.pop();
        // Long Heavy Arms
        rig.push(); rig.joint(-11, 31, 0, atkArm || (-sw * 0.55), 0, -0.04); rig.box(0, -13, 0, 4, 30, 6, [40, 0, 4, 24, 6]); rig.pop();
        rig.push(); rig.joint(11, 31, 0, atkArm || (sw * 0.55), 0, 0.04);    rig.box(0, -13, 0, 4, 30, 6, [40, 0, 4, 24, 6]); rig.pop();
        break;
      }

      case 'zombie':
      case 'baby_zombie':
      case 'zombified_piglin': {
        var isBabyZ = type === 'baby_zombie';
        var isPiglin = type === 'zombified_piglin';
        rig = makeMobRig(parts, skinId(isPiglin ? 'ZOMBIFIED_PIGLIN' : 'ZOMBIE'), st, light);
        if (isBabyZ) rig.scale(0.5);
        var zAtk = Math.sin(st.attack * PI) * 0.7;
        var zSway = Math.sin(time * 3.5) * 0.06;
        emitBiped(rig, {
          headYaw: st.dYaw, headPitch: st.pitch,
          headScale: isBabyZ ? 1.5 : 1,
          hatOverlay: isPiglin,
          rArmRx: -HALF_PI + zSway - zAtk,
          lArmRx: -HALF_PI - zSway - zAtk * 0.5,
          rLegRx: sw * (isBabyZ ? 1.4 : 1),
          lLegRx: -sw * (isBabyZ ? 1.4 : 1),
          heldItemId: isPiglin ? ((MC.ITEMS && MC.ITEMS.GOLD_SWORD) || 182) : 0,
        });
        break;
      }

      case 'skeleton': {
        rig = makeMobRig(parts, skinId('SKELETON'), st, light);
        emitBiped(rig, {
          armW: 2, armD: 2, legW: 2, legD: 2,
          armUvR: [40, 16, 2, 12, 2], armUvL: [40, 16, 2, 12, 2],
          legUvR: [0, 16, 2, 12, 2], legUvL: [0, 16, 2, 12, 2],
          headYaw: st.dYaw, headPitch: st.pitch,
          rArmRx: -HALF_PI - st.pitch * 0.6, rArmRy: -0.1,
          lArmRx: -HALF_PI - st.pitch * 0.6 + 0.1, lArmRy: 0.45,
          rLegRx: sw, lLegRx: -sw,
          heldItemId: (MC.ITEMS && MC.ITEMS.BOW) || 128,
          heldOpts: { bowPull: mob.bowCharge !== undefined ? mob.bowCharge : 0.65 },
        });
        break;
      }

      case 'wither_skeleton': {
        rig = makeMobRig(parts, skinId('WITHER_SKELETON'), st, light);
        rig.scale(1.2); // 2.4-block tall charred Nether Fortress skeleton
        var wsAtk = Math.sin(st.attack * PI) * 1.35;
        emitBiped(rig, {
          armW: 2, armD: 2, legW: 2, legD: 2,
          armUvR: [40, 16, 2, 12, 2], armUvL: [40, 16, 2, 12, 2],
          legUvR: [0, 16, 2, 12, 2], legUvL: [0, 16, 2, 12, 2],
          headYaw: st.dYaw, headPitch: st.pitch,
          rArmRx: -0.45 - sw * 0.7 - wsAtk, rArmRy: wsAtk * 0.3,
          lArmRx: sw * 0.7,
          rLegRx: sw, lLegRx: -sw,
          heldItemId: (MC.ITEMS && MC.ITEMS.STONE_SWORD) || 123,
        });
        break;
      }

      case 'spider': {
        rig = makeMobRig(parts, skinId('SPIDER'), st, light);
        // Head + Aligned Emissive Crimson Eyes
        rig.push();
        rig.joint(0, 8, 9, -st.pitch, st.dYaw, 0);
        rig.box(0, 0, 0, 8, 8, 8, [32, 4, 8, 8, 8]);
        rig.box(-2.0, 0.5, 4.04, 2.0, 1.0, 0.06, [0, 0, 2, 1, 1], { skinLayer: -1, tint: [1, 0.14, 0.14, 1], emissive: 1 });
        rig.box(2.0, 0.5, 4.04, 2.0, 1.0, 0.06, [0, 0, 2, 1, 1], { skinLayer: -1, tint: [1, 0.14, 0.14, 1], emissive: 1 });
        rig.pop();
        // Thorax + Abdomen
        rig.box(0, 8, 2, 6, 6, 6, [0, 0, 6, 6, 6]);
        rig.box(0, 9, -7, 10, 8, 12, [0, 12, 10, 8, 12]);
        // 8 Articulated Legs
        var legAngles = [0.78, 0.36, -0.36, -0.78];
        for (var si = 0; si < 4; si++) {
          var g1 = Math.sin(st.phase * 1.5 + si * PI) * st.amp * 0.42;
          var g2 = Math.abs(Math.cos(st.phase * 1.5 + si * PI)) * st.amp * 0.25;
          // Right side (-X)
          rig.push();
          rig.joint(-3, 7.5, 4 - si * 2, 0, legAngles[si] + g1, 0.50 - g2);
          rig.box(-7, 0, 0, 16, 2, 2, [18, 0, 16, 2, 2]);
          rig.pop();
          // Left side (+X)
          rig.push();
          rig.joint(3, 7.5, 4 - si * 2, 0, -legAngles[si] - g1, -0.50 + g2);
          rig.box(7, 0, 0, 16, 2, 2, [18, 0, 16, 2, 2]);
          rig.pop();
        }
        break;
      }

      case 'enderman': {
        rig = makeMobRig(parts, skinId('ENDERMAN'), st, light);
        var mad = !!(mob.angry || mob.attacking || mob.screaming);
        var shiver = mad ? Math.sin(time * 50) * 0.05 : 0;
        emitBiped(rig, {
          armW: 2, armD: 2, armH: 30,
          legW: 2, legD: 2, legH: 30,
          armUvR: [56, 0, 2, 30, 2], armUvL: [56, 0, 2, 30, 2],
          legUvR: [56, 0, 2, 30, 2], legUvL: [56, 0, 2, 30, 2],
          headYaw: st.dYaw + shiver, headPitch: st.pitch,
          rArmRx: mad ? -0.95 : sw * 0.35,
          lArmRx: mad ? -0.95 : -sw * 0.35,
          rLegRx: sw * 0.45, lLegRx: -sw * 0.45,
          emissiveEyes: [0.88, 0.32, 1.0, 1],
        });
        break;
      }

      case 'slime': {
        rig = makeMobRig(parts, skinId('SLIME'), st, light);
        var sSize = mob.size || 2;
        var sScale = sSize === 1 ? 0.55 : (sSize >= 3 ? 2.0 : 1.05);
        var sq = mob.squish !== undefined ? mob.squish : (Math.sin(time * 5) * 0.08);
        var sy = clamp(1 + sq, 0.55, 1.55);
        var sxz = 1 / Math.sqrt(sy);
        rig.scale(sScale * sxz, sScale * sy, sScale * sxz);
        // Inner core + eyes + mouth
        rig.box(0, 4, 0, 6, 6, 6, [0, 16, 6, 6, 6]);
        rig.box(-1.8, 5, 2.8, 2, 2, 2, [32, 0, 2, 2, 2]);
        rig.box(1.8, 5, 2.8, 2, 2, 2, [32, 0, 2, 2, 2]);
        rig.box(0.5, 2.5, 2.9, 1, 1, 1, [32, 0, 2, 2, 2]);
        // Translucent Outer Gel
        rig.box(0, 4, 0, 8, 8, 8, [0, 0, 8, 8, 8], { translucent: true });
        break;
      }

      case 'ghast': {
        var shooting = !!(mob.shooting || mob.chargeTimer > 0);
        rig = makeMobRig(parts, skinId(shooting ? 'GHAST_SHOOTING' : 'GHAST'), st, light);
        var gBob = Math.sin(time * 1.8) * 0.25;
        rig.translate(0, 2.0 + gBob, 0);
        rig.scale(4.0); // 16px -> 4 blocks wide!
        rig.box(0, 0, 0, 16, 16, 16, [0, 0, 16, 16, 16], { emissive: shooting ? 0.25 : 0 });
        // 9 Waving Tentacles in 3x3 layout underneath
        var tLens = [10, 13, 11, 12, 14, 10, 11, 13, 9];
        for (var gi = 0; gi < 9; gi++) {
          var gx = ((gi % 3) - 1) * 4.5;
          var gz = (Math.floor(gi / 3) - 1) * 4.5;
          var tLen = tLens[gi];
          rig.push();
          rig.joint(gx, -8, gz, 0.2 + Math.sin(time * 3.0 + gi * 0.9) * 0.35, 0, Math.cos(time * 2.4 + gi) * 0.12);
          rig.box(0, -tLen * 0.5, 0, 2, tLen, 2, [0, 36, 2, 12, 2]);
          rig.pop();
        }
        break;
      }

      case 'blaze': {
        rig = makeMobRig(parts, skinId('BLAZE'), st, light);
        var bBob = Math.sin(time * 3.0) * 1.5;
        // Hovering Head
        rig.push();
        rig.joint(0, 22 + bBob, 0, -st.pitch, st.dYaw, 0);
        rig.box(0, 0, 0, 8, 8, 8, [0, 0, 8, 8, 8], { emissive: 0.85 });
        rig.pop();
        // 12 Orbiting Golden Rods (3 concentric tiers of 4)
        var tiers = [
          { y: 18, r: 9, spd: 1.8 },
          { y: 12, r: 7, spd: -2.4 },
          { y: 6, r: 4.5, spd: 3.1 },
        ];
        for (var tr = 0; tr < 3; tr++) {
          var td = tiers[tr];
          for (var ri = 0; ri < 4; ri++) {
            var a = time * td.spd + ri * HALF_PI + tr * 0.5;
            var ry = td.y + Math.sin(time * 4 + ri + tr * 2) * 1.6;
            rig.push();
            rig.joint(Math.cos(a) * td.r, ry, Math.sin(a) * td.r, 0, -a, 0);
            rig.box(0, 0, 0, 2, 8, 2, [0, 16, 2, 8, 2], { emissive: 0.95 });
            rig.pop();
          }
        }
        break;
      }

      case 'magma_cube': {
        rig = makeMobRig(parts, skinId('MAGMA_CUBE'), st, light);
        var mSize = mob.size || 2;
        var mScale = mSize === 1 ? 0.55 : (mSize >= 3 ? 2.0 : 1.05);
        var acc = mob.onGround === false ? 1.0 : clamp(Math.max(0, Math.sin(time * 4.5)) * 0.7, 0, 1);
        rig.scale(mScale);
        // Molten glowing lava core
        rig.box(0, 4 + acc * 3.5, 0, 4, 4 + acc * 3, 4, [0, 16, 4, 4, 4], { emissive: 1.0 });
        // 8 Accordion Slices separating vertically on jump
        for (var slc = 0; slc < 8; slc++) {
          var syPos = 0.5 + slc * (1.0 + acc * 0.95);
          rig.box(0, syPos, 0, 8, 1.05, 8, [0, 0, 8, 2, 8], { emissive: slc === 2 || slc === 5 ? 0.45 : 0.1 });
        }
        break;
      }

      default: {
        // Fallback humanoid
        rig = makeMobRig(parts, skinId('ZOMBIE'), st, light);
        emitBiped(rig, { headYaw: st.dYaw, headPitch: st.pitch, rLegRx: sw, lLegRx: -sw, rArmRx: -sw, lArmRx: sw });
        break;
      }
    }

    return parts;
  }

  // ---- PUBLIC: buildPlayerParts(player, time, lightOrOpts, skinNameArg) ----
  function buildPlayerParts(player, time, lightOrOpts, skinNameArg) {
    var parts = [];
    if (!player) return parts;
    time = time || 0;

    var light, skinArg = skinNameArg;
    if (Array.isArray(lightOrOpts)) {
      light = lightOrOpts;
    } else if (lightOrOpts && typeof lightOrOpts === 'object') {
      light = lightOrOpts.light;
      if (lightOrOpts.skinName !== undefined) skinArg = lightOrOpts.skinName;
      else if (lightOrOpts.skin !== undefined) skinArg = lightOrOpts.skin;
    }

    var skinStr = skinArg || player.skinName || player.skin || 'steve';
    var sId = resolvePlayerSkin(skinStr);
    var alex = isAlexSkin(skinStr);

    var vx = player.vx || 0, vz = player.vz || 0;
    var vy = player.vy || 0;
    var speed = Math.sqrt(vx * vx + vz * vz);
    var speed3d = Math.sqrt(vx * vx + vy * vy + vz * vz);
    var sprinting = !!player.sprinting;
    var crouching = !!(player.sneaking || player.crouching);
    var swimming = !!(player.swimming || (player.inWater && speed > 0.3));
    var riding = !!(player.ridingBoat || player.ridingMinecart);
    var armor = extractArmor(player);
    var elytraId = (MC.ITEMS && MC.ITEMS.ELYTRA) || 322;
    var chestSlot = armor[1];
    var chestId = chestSlot ? (typeof chestSlot === 'object' ? chestSlot.id : chestSlot) : 0;
    var hasElytra = chestId === elytraId || !!player.elytra;
    var gliding = !!(player.gliding || player.isGliding) && hasElytra;
    var amp = clamp(speed * (sprinting ? 0.22 : 0.25), 0, sprinting ? 1.15 : 0.85);
    var phase = player.walkDist !== undefined ? player.walkDist * 2.2 : (player.bobPhase !== undefined ? player.bobPhase : time * (sprinting ? 11 : 8));
    var sw = Math.sin(phase) * amp;

    var bodyYaw = player.bodyYaw !== undefined ? player.bodyYaw : (player.yaw || 0);
    var yaw = player.yaw || 0;
    var pitch = clamp(player.pitch || 0, -1.45, 1.45);
    var dYaw = clamp(wrapAngle(bodyYaw - yaw), -1.1, 1.1);
    var hurt = player.hurtTimer > 0 ? clamp(player.hurtTimer / 0.35, 0, 1) : 0;

    var heldSlot = extractHeldSlot(player);
    var heldId = heldSlot ? (heldSlot.id || 0) : 0;
    var heldGlint = hasEnchants(heldSlot);
    var attack = clamp(player.attackAnim || player.swingProgress || 0, 0, 1);
    var bowCharge = clamp(player.bowCharge || 0, 0, 1);
    var blocking = !!player.isBlocking;
    var eating = (player.eatingTimer || 0) > 0;

    var idleSway = Math.sin(time * 2.4) * 0.04;
    var rArmRx = -sw * 0.8 + idleSway, lArmRx = sw * 0.8 - idleSway;
    var rArmRy = 0, lArmRy = 0, rArmRz = -0.04, lArmRz = 0.04;
    var rLegRx = sw * 0.9, lLegRx = -sw * 0.9, rLegRy = 0, lLegRy = 0;
    var torsoRx = sprinting ? 0.14 : 0, torsoRy = 0;

    if (riding) {
      rLegRx = -1.28; lLegRx = -1.28; rLegRy = -0.22; lLegRy = 0.22;
      rArmRx = -0.55; lArmRx = -0.55;
    } else if (gliding) {
      var gWave = Math.sin(time * 6.0) * 0.04;
      rLegRx = 0.08 + gWave; lLegRx = 0.08 - gWave;
      rArmRx = -0.22; lArmRx = -0.22;
      rArmRz = -0.18; lArmRz = 0.18;
    } else if (swimming) {
      var swimPh = Math.sin(time * 7.5);
      rLegRx = swimPh * 0.55; lLegRx = -swimPh * 0.55;
      rArmRx = -2.2 + Math.cos(time * 5.5) * 0.5;
      lArmRx = -2.2 - Math.cos(time * 5.5) * 0.5;
    }

    if (heldId > 0) rArmRx = rArmRx * 0.5 - 0.28;
    if (bowCharge > 0) {
      rArmRx = -HALF_PI - pitch; rArmRy = -0.12;
      lArmRx = -HALF_PI - pitch + 0.1; lArmRy = 0.55;
    } else if (blocking) {
      rArmRx = -0.88; rArmRy = 0.52;
    } else if (eating) {
      rArmRx = -1.15 + Math.sin(time * 28) * 0.12; rArmRy = 0.48;
    } else if (attack > 0) {
      var sArc = Math.sin(attack * PI);
      rArmRx -= sArc * 1.45;
      rArmRy += sArc * 0.45;
      torsoRy -= sArc * 0.22;
    }

    var rig = new Rig(parts, sId, { light: light, flash: hurt, flashColor: HURT_COL });
    rig.translate(player.x || 0, (player.y || 0) + (riding ? 0.18 : 0), player.z || 0);
    rig.rot(0, PI - bodyYaw, 0);
    if (gliding) {
      rig.translate(0, 0.42, 0);
      rig.rot(HALF_PI - pitch * 0.85, 0, 0);
    } else if (swimming) {
      rig.translate(0, 0.35, 0);
      rig.rot(1.22, 0, 0);
    }
    rig.scale(0.9375);

    emitBiped(rig, {
      armW: alex ? 3 : 4,
      crouch: crouching && !riding && !swimming && !gliding,
      headYaw: dYaw, headPitch: pitch,
      hatOverlay: true,
      torsoRx: torsoRx, torsoRy: torsoRy,
      rArmRx: rArmRx, rArmRy: rArmRy, rArmRz: rArmRz,
      lArmRx: lArmRx, lArmRy: lArmRy, lArmRz: lArmRz,
      rLegRx: rLegRx, lLegRx: lLegRx, rLegRy: rLegRy, lLegRy: lLegRy,
      armor: armor,
      elytra: hasElytra,
      elytraGlint: hasEnchants(chestSlot),
      gliding: gliding,
      elytraSpeed: speed3d,
      elytraPitch: pitch,
      elytraSwing: sw,
      time: time,
      heldItemId: heldId,
      heldOpts: { bowPull: bowCharge, blocking: blocking, glint: heldGlint },
    });

    return parts;
  }

  // ---- PUBLIC: buildFirstPersonRig(player, time, skinName) ----
  function buildFirstPersonRig(player, time, skinName) {
    time = time || 0;
    player = player || {};
    var skinStr = skinName || player.skinName || player.skin || 'steve';
    var sId = resolvePlayerSkin(skinStr);
    var alex = isAlexSkin(skinStr);
    var armor = extractArmor(player);
    var chestSkin = armorTierSkin(armor[1]), chestGlint = hasEnchants(armor[1]);

    var heldSlot = extractHeldSlot(player);
    var itemId = heldSlot ? (heldSlot.id || 0) : 0;
    var glint = hasEnchants(heldSlot);
    var attack = clamp(player.attackAnim || player.swingProgress || 0, 0, 1);
    var bowPull = clamp(player.bowCharge || 0, 0, 1);
    var eating = (player.eatingTimer || 0) > 0;
    var blocking = !!player.isBlocking;
    var equipBob = clamp(player.equipBob || 0, 0, 1);

    var vx = player.vx || 0, vz = player.vz || 0;
    var bobAmp = clamp(Math.sqrt(vx * vx + vz * vz) * 0.012, 0, 0.045);
    var bobPh = player.bobPhase !== undefined ? player.bobPhase : time * 8.5;
    var bobX = Math.cos(bobPh) * bobAmp;
    var bobY = -Math.abs(Math.sin(bobPh)) * bobAmp * 1.1;

    var swSin = Math.sin(attack * PI);
    var swSqrt = Math.sin(Math.sqrt(attack) * PI);
    var eatX = eating ? Math.sin(time * 28) * 0.025 : 0;
    var eatY = eating ? Math.abs(Math.cos(time * 28)) * 0.045 : 0;

    // Right arm in camera view space (+X right, +Y up, -Z forward)
    // Note: in [40,16,4,12,4] skin UV, +Y is the shoulder/shirt sleeve and -Y is the bare hand/fist.
    // Rotating around X by ~+2.08 rad points local -Y (bare hand) forward/up-left and keeps +Y (sleeve) at the bottom-right shoulder.
    var armParts = [];
    var rig = new Rig(armParts, sId, {});
    var armW = alex ? 3 : 4;
    if (itemId <= 0) {
      // Bare hand viewmodel (warm skin forearm/fist forward, sleeve tucked at bottom-right shoulder)
      rig.translate(0.56 + bobX - swSqrt * 0.24, -0.48 + bobY - equipBob * 0.35 + swSin * 0.14, -0.74 - swSin * 0.20);
      rig.rot(2.08 + swSqrt * 0.58, 0.46 - swSqrt * 0.42, -0.24 + swSin * 0.30);
      rig.box(0, 0, 0, armW, 12, 4, [40, 16, 4, 12, 4]);
      if (chestSkin >= 0) {
        rig.box(0, 0, 0, armW, 12, 4, [40, 16, 4, 12, 4], { skinLayer: chestSkin, inflate: 0.75, glint: chestGlint });
      }
    } else {
      // Forearm holding item/shield
      rig.translate(
        0.58 + bobX - (blocking ? 0.18 : 0) - swSqrt * 0.18 + eatX,
        -0.62 + bobY - equipBob * 0.35 + (eating ? 0.18 + eatY : 0) + swSin * 0.08,
        -0.72 - swSin * 0.16 + bowPull * 0.12
      );
      rig.rot(2.18 + swSqrt * 0.52, 0.36 - (blocking ? 0.40 : 0), -0.22);
      rig.box(0, 0, 0, armW, 12, 4, [40, 16, 4, 12, 4]);
      if (chestSkin >= 0) {
        rig.box(0, 0, 0, armW, 12, 4, [40, 16, 4, 12, 4], { skinLayer: chestSkin, inflate: 0.75, glint: chestGlint });
      }
    }

    // Held item view-space matrix
    var hMat = m4Ident();
    if (blocking) {
      m4Translate(hMat, 0.22 + bobX * 0.5, -0.26 + bobY * 0.5, -0.58);
      m4RotY(hMat, 0.42);
      m4RotX(hMat, -0.12);
      m4RotZ(hMat, 0.18);
    } else if (eating) {
      m4Translate(hMat, 0.18 + eatX, -0.22 + eatY, -0.52);
      m4RotY(hMat, -0.65);
      m4RotX(hMat, 0.32 + Math.sin(time * 28) * 0.12);
    } else {
      m4Translate(
        hMat,
        0.44 + bobX - swSqrt * 0.34,
        -0.36 + bobY - equipBob * 0.38 + swSin * 0.12,
        -0.72 - swSin * 0.24 + bowPull * 0.16
      );
      m4RotY(hMat, -0.28 + swSqrt * 0.52);
      m4RotX(hMat, -0.18 - swSqrt * 0.92 + bowPull * 0.15);
      m4RotZ(hMat, -0.08 - swSin * 0.35);
    }

    return {
      armParts: armParts,
      heldItem: {
        itemId: itemId,
        mat: hMat,
        bowPull: bowPull,
        eating: eating,
        blocking: blocking,
        glint: glint,
      },
    };
  }

  // ---- PUBLIC: buildBoatParts(boat, time, light) ----
  function buildBoatParts(boat, time, light) {
    var parts = [];
    if (!boat) return parts;
    time = time || 0;
    var rig = new Rig(parts, skinId('OAK_BOAT'), { light: light });
    var spd = Math.sqrt((boat.vx || 0) * (boat.vx || 0) + (boat.vz || 0) * (boat.vz || 0));
    var bob = Math.sin(time * 2.6 + (boat.x || 0)) * 0.03;
    var roll = Math.sin(time * 2.1) * 0.03;

    rig.translate(boat.x || 0, (boat.y || 0) + bob, boat.z || 0);
    rig.rot(0, PI - (boat.yaw || 0), roll);

    // Hull Base + 4 Walls (rotate side walls 90° so 20x6 wood plank UV runs along hull length)
    rig.box(0, 2, 0, 16, 4, 28, [0, 0, 16, 4, 12]);
    rig.push(); rig.joint(-8, 6, 0, 0, HALF_PI, 0);  rig.box(0, 0, 0, 28, 6, 2, [0, 18, 20, 6, 2]); rig.pop();
    rig.push(); rig.joint(8, 6, 0, 0, -HALF_PI, 0);  rig.box(0, 0, 0, 28, 6, 2, [0, 18, 20, 6, 2]); rig.pop();
    rig.box(0, 6, 13, 16, 6, 2, [0, 18, 20, 6, 2]);
    rig.box(0, 6, -13, 16, 6, 2, [0, 18, 20, 6, 2]);

    // Animated Left & Right Paddles
    var pPhase = boat.paddlePhase !== undefined ? boat.paddlePhase : (spd > 0.15 ? time * 6.0 : 0);
    var rowSwing = spd > 0.15 || boat.paddlePhase ? Math.sin(pPhase) * 0.55 : 0;
    var rowDip = spd > 0.15 || boat.paddlePhase ? Math.cos(pPhase) * 0.25 : 0;
    for (var pi = 0; pi < 2; pi++) {
      var side = pi === 0 ? -1 : 1;
      rig.push();
      rig.joint(side * 9, 8.5, 2, 0, side * (0.25 + rowSwing), -side * (0.35 + rowDip));
      rig.box(side * 6, 0, 0, 12, 2, 2, [0, 32, 12, 2, 2]);
      rig.pop();
    }
    return parts;
  }

  // ---- PUBLIC: buildEndCrystalParts(crystal, time) ----
  function buildEndCrystalParts(crystal, time) {
    var parts = [];
    if (!crystal) return parts;
    time = time || 0;
    var phase = ((crystal.x || 0) * 1.7 + (crystal.z || 0) * 2.3);
    var hover = 0.65 + Math.sin(time * 3.0 + phase) * 0.22;
    var sId = skinId('END_CRYSTAL');

    // Inner Glowing Magenta Core
    var rig = new Rig(parts, sId, {});
    rig.translate(crystal.x || 0, (crystal.y || 0) + hover, crystal.z || 0);
    rig.push();
    rig.rot(time * 2.2, time * 3.1, 0.78);
    rig.box(0, 0, 0, 8, 8, 8, [0, 26, 8, 8, 8], { emissive: 1.0 });
    rig.pop();

    // Mid Rotating Glass Frame
    rig.push();
    rig.rot(0.78, -time * 1.8, 0.78);
    rig.box(0, 0, 0, 10.5, 10.5, 10.5, [0, 0, 12, 12, 12], { translucent: true, emissive: 0.55 });
    rig.pop();

    // Outer Rotating Glass Cube
    rig.push();
    rig.rot(0.62, time * 1.15, 0.62);
    rig.box(0, 0, 0, 12.5, 12.5, 12.5, [0, 0, 12, 12, 12], { translucent: true, emissive: 0.4 });
    rig.pop();

    return parts;
  }

  // ---- PUBLIC: buildEnchantBookParts(wx, wy, wz, playerX, playerZ, time) ----
  function buildEnchantBookParts(wx, wy, wz, playerX, playerZ, time) {
    var parts = [];
    time = time || 0;
    var cx = (wx || 0) + 0.5;
    var cy = (wy || 0) + 1.12 + Math.sin(time * 2.2) * 0.08;
    var cz = (wz || 0) + 0.5;
    var dx = (playerX !== undefined ? playerX : cx) - cx;
    var dz = (playerZ !== undefined ? playerZ : cz + 2) - cz;
    var dist = Math.sqrt(dx * dx + dz * dz);
    var yaw = dist > 0.001 ? Math.atan2(dx, -dz) : 0;
    var open = clamp(1 - (dist - 1.5) / 3.8, 0.08, 1.0);
    var coverAng = open * 1.12;
    var flip = Math.sin(time * 3.5) * open * 0.75;

    var rig = new Rig(parts, skinId('ENCHANT_BOOK'), {});
    rig.translate(cx, cy, cz);
    rig.rot(0, PI - yaw, 0);
    rig.rot(0.35, 0, 0); // angled nicely toward reader

    // Spine
    rig.box(0, 0, 0, 2, 10, 1, [14, 0, 2, 10, 1]);

    // Right Cover & Pages (-X)
    rig.push();
    rig.joint(-1, 0, 0, 0, -coverAng, 0);
    rig.box(-3, 0, 0, 6, 10, 1, [0, 0, 6, 10, 1]);
    rig.box(-2.6, 0, 1, 5, 8, 1.6, [20, 0, 5, 8, 2]);
    rig.pop();

    // Left Cover & Pages (+X)
    rig.push();
    rig.joint(1, 0, 0, 0, coverAng, 0);
    rig.box(3, 0, 0, 6, 10, 1, [0, 0, 6, 10, 1]);
    rig.box(2.6, 0, 1, 5, 8, 1.6, [20, 0, 5, 8, 2]);
    rig.pop();

    // Turning Page
    if (open > 0.25) {
      rig.push();
      rig.joint(0, 0, 0.6, 0, flip, 0);
      rig.box(2.4, 0, 0, 5, 8, 0.25, [20, 0, 5, 8, 2]);
      rig.pop();
    }

    return parts;
  }

  // ---- PUBLIC: buildMinecartParts(cart, time, light) ----
  function buildMinecartParts(cart, time, light) {
    var parts = [];
    if (!cart) return parts;
    time = time || 0;
    var rig = new Rig(parts, skinId('MINECART'), { light: light });
    var spd = Math.sqrt((cart.vx || 0) * (cart.vx || 0) + (cart.vz || 0) * (cart.vz || 0));
    var rattleY = spd > 0.2 ? Math.sin(time * 32) * 0.008 : 0;
    var wobbleAmt = cart.hurtTimer || cart.wobbleTimer || cart.wobble || 0;
    var roll = wobbleAmt > 0 ? Math.sin(time * 42) * 0.14 * clamp(wobbleAmt, 0, 1) : 0;
    var yaw = cart.yaw !== undefined ? cart.yaw : (cart.rotY || 0);
    var pitch = cart.pitch || 0;

    rig.translate(cart.x || 0, (cart.y || 0) + rattleY, cart.z || 0);
    rig.rot(-pitch, PI - yaw, roll);

    // Bottom [0, 10, 20, 16, 2] laid flat (20 along Z, 16 along X, 2 thick vertically)
    rig.push();
    rig.joint(0, 1, 0, HALF_PI, HALF_PI, 0);
    rig.box(0, 0, 0, 20, 16, 2, [0, 10, 20, 16, 2]);
    rig.pop();

    // Interior Floor [24, 38, 16, 16, 2]
    rig.push();
    rig.joint(0, 2.2, 0, HALF_PI, 0, 0);
    rig.box(0, 0, 0, 16, 16, 2, [24, 38, 16, 16, 2]);
    rig.pop();

    // Long Sides [0, 0, 20, 8, 2] along Z at X = +/-7
    rig.push();
    rig.joint(-7, 6, 0, 0, HALF_PI, 0);
    rig.box(0, 0, 0, 20, 8, 2, [0, 0, 20, 8, 2]);
    rig.pop();
    rig.push();
    rig.joint(7, 6, 0, 0, -HALF_PI, 0);
    rig.box(0, 0, 0, 20, 8, 2, [0, 0, 20, 8, 2]);
    rig.pop();

    // Short Sides [0, 28, 16, 8, 2] along X at Z = +/-9
    rig.box(0, 6, 9, 16, 8, 2, [0, 28, 16, 8, 2]);
    rig.box(0, 6, -9, 16, 8, 2, [0, 28, 16, 8, 2]);

    return parts;
  }

  // ---- PUBLIC: buildWitherSkullParts(proj, time) ----
  function buildWitherSkullParts(proj, time) {
    var parts = [];
    if (!proj) return parts;
    time = time || 0;
    var charged = !!(proj.charged || proj.blue || proj.isBlue || proj.dangerous);
    var vx = proj.vx || 0, vy = proj.vy || 0, vz = proj.vz || 0;
    var hSpd = Math.sqrt(vx * vx + vz * vz);
    var yaw = proj.yaw !== undefined ? proj.yaw : (hSpd > 0.001 ? Math.atan2(vx, -vz) : 0);
    var pitch = proj.pitch !== undefined ? proj.pitch : (hSpd > 0.001 ? Math.atan2(vy, hSpd) : 0);

    var rig = new Rig(parts, skinId('WITHER_SKULL'), {});
    rig.translate(proj.x || 0, proj.y || 0, proj.z || 0);
    rig.rot(-pitch, PI - yaw, Math.sin(time * 12) * 0.06);

    var uv = charged ? [24, 0, 6, 6, 6] : [0, 0, 6, 6, 6];
    rig.box(0, 0, 0, 6, 6, 6, uv, { emissive: charged ? 0.95 : 0.45 });
    if (charged) {
      var pulse = 0.72 + Math.sin(time * 16) * 0.16;
      rig.box(0, 0, 0, 6, 6, 6, [24, 0, 6, 6, 6], {
        skinLayer: skinId('WITHER_ARMOR'),
        inflate: pulse,
        translucent: true,
        emissive: 0.9,
        tint: [0.55, 0.88, 1.0, 0.58],
        glint: true,
      });
    }

    return parts;
  }

  // ---- PUBLIC: buildBobberParts(bobber, time) ----
  function buildBobberParts(bobber, time) {
    var parts = [];
    if (!bobber) return parts;
    time = time || 0;
    var biting = !!(bobber.biting || (bobber.biteTimer || 0) > 0);
    var inWater = !!bobber.inWater;
    var dip = biting
      ? (-0.14 + Math.sin(time * 28) * 0.04)
      : (inWater ? Math.sin(time * 4.5 + (bobber.x || 0)) * 0.025 : 0);
    var tilt = inWater ? Math.sin(time * 3.2) * 0.12 : 0;

    var rig = new Rig(parts, skinId('BOBBER'), {});
    rig.translate(bobber.x || 0, (bobber.y || 0) + dip, bobber.z || 0);
    rig.rot(tilt, time * 0.6, tilt * 0.7);

    // Red/White fishing float [0, 0, 4, 4, 4] + Hook [16, 0, 2, 3, 1]
    rig.box(0, 2, 0, 4, 4, 4, [0, 0, 4, 4, 4]);
    rig.box(0, -1.5, 0, 2, 3, 1, [16, 0, 2, 3, 1], { translucent: true });

    return parts;
  }

  // ---- PUBLIC: buildEyeOfEnderParts(eye, time) ----
  function buildEyeOfEnderParts(eye, time) {
    var parts = [];
    if (!eye) return parts;
    time = time || 0;
    var pulse = 1.0 + Math.sin(time * 9.0) * 0.08;
    var bob = Math.sin(time * 5.0) * 0.04;

    var rig = new Rig(parts, skinId('EYE_OF_ENDER_ENTITY'), {});
    rig.translate(eye.x || 0, (eye.y || 0) + bob, eye.z || 0);

    // Inner glowing teal-gold orb [0, 0, 6, 6, 6]
    rig.push();
    rig.rot(time * 1.4, time * 2.8, Math.sin(time * 2.0) * 0.28);
    rig.scale(pulse);
    rig.box(0, 0, 0, 6, 6, 6, [0, 0, 6, 6, 6], { emissive: 1.0 });
    rig.pop();

    // Outer translucent counter-rotating emerald shimmer shell
    rig.push();
    rig.rot(-time * 1.1, -time * 2.1, 0.78);
    rig.box(0, 0, 0, 7.6, 7.6, 7.6, [0, 0, 6, 6, 6], {
      translucent: true,
      emissive: 0.75,
      tint: [0.45, 1.0, 0.82, 0.42],
      glint: true,
    });
    rig.pop();

    return parts;
  }

  // ---- PUBLIC: renderPaperdoll2D — Live Cursor-Tracking 2.5D Inventory Preview ----
  var _skinCanvasCache = {};

  function getSkinCanvas(sId) {
    if (sId < 0) return null;
    if (_skinCanvasCache[sId]) return _skinCanvasCache[sId];
    if (!MC.Textures || typeof MC.Textures.getSkinPixels !== 'function') return null;
    if (typeof document === 'undefined') return null;
    var pixels = MC.Textures.getSkinPixels(sId);
    if (!pixels || pixels.length < 64 * 64 * 4) return null;
    var c = document.createElement('canvas');
    c.width = 64;
    c.height = 64;
    var g = c.getContext('2d');
    if (!g) return null;
    var img = g.createImageData(64, 64);
    img.data.set(pixels);
    g.putImageData(img, 0, 0);
    _skinCanvasCache[sId] = c;
    return c;
  }

  // 6 local unit-cube faces matching section 4.2 exact box-UV layout:
  // Top (+Y), Bottom (-Y), Right (+X), Front (+Z), Left (-X), Back (-Z)
  var CUBE_FACES = [
    { // Top +Y
      v: [[-0.5, 0.5, -0.5], [0.5, 0.5, -0.5], [0.5, 0.5, 0.5], [-0.5, 0.5, 0.5]],
      uv: function (u, v, w, h, d) { return [u + d, v, w, d]; },
      shade: 0.0,
    },
    { // Bottom -Y
      v: [[-0.5, -0.5, 0.5], [0.5, -0.5, 0.5], [0.5, -0.5, -0.5], [-0.5, -0.5, -0.5]],
      uv: function (u, v, w, h, d) { return [u + d + w, v, w, d]; },
      shade: 0.36,
    },
    { // Right +X
      v: [[0.5, 0.5, 0.5], [0.5, 0.5, -0.5], [0.5, -0.5, -0.5], [0.5, -0.5, 0.5]],
      uv: function (u, v, w, h, d) { return [u, v + d, d, h]; },
      shade: 0.20,
    },
    { // Front +Z
      v: [[-0.5, 0.5, 0.5], [0.5, 0.5, 0.5], [0.5, -0.5, 0.5], [-0.5, -0.5, 0.5]],
      uv: function (u, v, w, h, d) { return [u + d, v + d, w, h]; },
      shade: 0.06,
    },
    { // Left -X
      v: [[-0.5, 0.5, -0.5], [-0.5, 0.5, 0.5], [-0.5, -0.5, 0.5], [-0.5, -0.5, -0.5]],
      uv: function (u, v, w, h, d) { return [u + d + w, v + d, d, h]; },
      shade: 0.16,
    },
    { // Back -Z
      v: [[0.5, 0.5, -0.5], [-0.5, 0.5, -0.5], [-0.5, -0.5, -0.5], [0.5, -0.5, -0.5]],
      uv: function (u, v, w, h, d) { return [u + 2 * d + w, v + d, w, h]; },
      shade: 0.28,
    },
  ];

  function xformPt(m, p) {
    var x = p[0], y = p[1], z = p[2];
    return [
      m[0] * x + m[4] * y + m[8] * z + m[12],
      m[1] * x + m[5] * y + m[9] * z + m[13],
      m[2] * x + m[6] * y + m[10] * z + m[14],
    ];
  }

  // Supports BOTH:
  //   renderPaperdoll2D(canvas, { skinName, armor, heldItemId, heldEnchanted, mouseX, mouseY, time })
  //   renderPaperdoll2D(ctx, width, height, playerState, cursorX, cursorY, time)
  function renderPaperdoll2D(target, a1, a2, a3, a4, a5, a6) {
    var ctx, W, H, opts;
    if (target && typeof target.getContext === 'function') {
      ctx = target.getContext('2d');
      W = target.width || 110;
      H = target.height || 140;
      opts = a1 || {};
    } else if (target && typeof target.save === 'function') {
      ctx = target;
      W = a1 || 110;
      H = a2 || 140;
      var ps = a3 || {};
      opts = {
        skinName: ps.skinName || ps.skin || 'steve',
        armor: ps.armor || (ps.inventory && ps.inventory.armor) || null,
        heldItemId: ps.heldItemId || (ps.heldItem && ps.heldItem.id) || 0,
        heldEnchanted: !!(ps.heldEnchanted || (ps.heldItem && hasEnchants(ps.heldItem))),
        mouseX: a4,
        mouseY: a5,
        time: a6 || 0,
      };
    } else {
      return;
    }
    if (!ctx) return;

    var time = opts.time || 0;
    var mx = opts.mouseX !== undefined ? opts.mouseX : W * 0.5;
    var my = opts.mouseY !== undefined ? opts.mouseY : H * 0.35;
    // Normalize cursor offset relative to paperdoll center (accepts either canvas-local px or normalized -1..1)
    var nx = (Math.abs(mx) <= 1.05 && Math.abs(my) <= 1.05 && opts.mouseX !== undefined && (mx < 0 || my < 0))
      ? mx
      : clamp((mx - W * 0.5) / Math.max(40, W * 0.85), -1, 1);
    var ny = (Math.abs(mx) <= 1.05 && Math.abs(my) <= 1.05 && opts.mouseY !== undefined && (mx < 0 || my < 0))
      ? my
      : clamp((H * 0.32 - my) / Math.max(40, H * 0.75), -1, 1);

    var headYaw = clamp(nx * 0.72, -0.78, 0.78);
    var headPitch = clamp(ny * 0.52, -0.58, 0.58);
    var bodyYaw = PI - headYaw * 0.34; // PI faces directly toward viewer (+Z)

    var mockPlayer = {
      x: 0, y: 0, z: 0,
      bodyYaw: bodyYaw,
      yaw: PI - headYaw,
      pitch: headPitch,
      skinName: opts.skinName || 'steve',
      armor: opts.armor || null,
      heldItemId: opts.heldItemId || 0,
      heldEnchanted: !!opts.heldEnchanted,
    };

    var parts = buildPlayerParts(mockPlayer, time, null, opts.skinName || 'steve');
    var scale = Math.min(W * 0.44, H * 0.44);
    var originX = W * 0.5;
    var originY = H * 0.91;

    // Gentle camera pitch so top of head & shoulders read in 2.5D
    var camRx = 0.14;
    var camCos = Math.cos(camRx), camSin = Math.sin(camRx);

    var quads = [];
    for (var pi = 0; pi < parts.length; pi++) {
      var part = parts[pi];
      var m = part.mat;
      var uvb = part.uvBox || [0, 0, 4, 4, 4];
      var sCanvas = getSkinCanvas(part.skinLayer);
      for (var fi = 0; fi < 6; fi++) {
        var face = CUBE_FACES[fi];
        var pts = [];
        var zSum = 0;
        for (var vi = 0; vi < 4; vi++) {
          var w = xformPt(m, face.v[vi]);
          // Rotate slightly around X for 2.5D view
          var wy = w[1] - 0.9;
          var ry = wy * camCos - w[2] * camSin + 0.9;
          var rz = wy * camSin + w[2] * camCos;
          pts.push([originX + w[0] * scale, originY - ry * scale, rz]);
          zSum += rz;
        }
        var ux = pts[1][0] - pts[0][0], uy = pts[1][1] - pts[0][1];
        var vx = pts[3][0] - pts[0][0], vy = pts[3][1] - pts[0][1];
        if (ux * vy - uy * vx <= 0.05) continue; // backface cull
        quads.push({
          pts: pts, ux: ux, uy: uy, vx: vx, vy: vy,
          z: zSum * 0.25 + (part.translucent ? 0.004 : 0),
          sCanvas: sCanvas,
          rect: face.uv(uvb[0], uvb[1], uvb[2], uvb[3], uvb[4]),
          shade: face.shade,
          tint: part.tint || WHITE,
          translucent: part.translucent,
          glint: part.glint,
        });
      }
    }

    // Painter's sort back-to-front (+Z is closer to camera)
    quads.sort(function (a, b) { return a.z - b.z; });

    ctx.clearRect(0, 0, W, H);
    // Subtle dark pedestal shadow under feet
    ctx.save();
    ctx.fillStyle = 'rgba(0,0,0,0.32)';
    ctx.beginPath();
    ctx.ellipse(originX, originY + 2, scale * 0.42, scale * 0.11, 0, 0, TWO_PI);
    ctx.fill();
    ctx.restore();

    for (var qi = 0; qi < quads.length; qi++) {
      var q = quads[qi];
      ctx.save();
      ctx.transform(q.ux, q.uy, q.vx, q.vy, q.pts[0][0], q.pts[0][1]);
      if (q.sCanvas && q.rect[2] > 0 && q.rect[3] > 0) {
        ctx.imageSmoothingEnabled = false;
        ctx.drawImage(q.sCanvas, q.rect[0], q.rect[1], q.rect[2], q.rect[3], 0, 0, 1, 1);
        if (q.shade > 0 && !q.translucent) {
          ctx.fillStyle = 'rgba(0,0,0,' + q.shade.toFixed(2) + ')';
          ctx.fillRect(0, 0, 1, 1);
        }
      } else {
        var c = q.tint;
        var br = 1 - q.shade;
        ctx.fillStyle = 'rgba(' +
          Math.round(c[0] * br * 255) + ',' +
          Math.round(c[1] * br * 255) + ',' +
          Math.round(c[2] * br * 255) + ',' +
          (c[3] !== undefined ? c[3] : 1) + ')';
        ctx.fillRect(0, 0, 1, 1);
      }
      if (q.glint) {
        var gAlpha = 0.18 + 0.1 * Math.sin(time * 4.5 + qi * 0.4);
        ctx.fillStyle = 'rgba(175,90,255,' + gAlpha.toFixed(2) + ')';
        ctx.fillRect(0, 0, 1, 1);
      }
      ctx.restore();
    }
  }

  // ---- Export MC.Models ----
  MC.Models = {
    buildMobParts: buildMobParts,
    buildPlayerParts: buildPlayerParts,
    buildFirstPersonRig: buildFirstPersonRig,
    buildFirstPersonParts: function (player, time, skinName) {
      return buildFirstPersonRig(player, time, skinName).armParts;
    },
    buildBoatParts: buildBoatParts,
    buildEndCrystalParts: buildEndCrystalParts,
    buildEnchantBookParts: buildEnchantBookParts,
    buildMinecartParts: buildMinecartParts,
    buildWitherSkullParts: buildWitherSkullParts,
    buildBobberParts: buildBobberParts,
    buildEyeOfEnderParts: buildEyeOfEnderParts,
    renderPaperdoll2D: renderPaperdoll2D,
  };
})(window.MC = window.MC || {});
