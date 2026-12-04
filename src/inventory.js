(function(MC) {
  'use strict';

  var DEFAULT_STACK_SIZE = 64;
  var MAX_CUSTOM_NAME_LEN = 28;

  var DEFAULT_FUEL_TIMES = {
    169: 120, // BLAZE_ROD
    141: 100, // LAVA_BUCKET
    101: 80,  // COAL
    188: 60,  // OAK_BOAT
    14: 15,   // OAK_LOG
    17: 15,   // BIRCH_LOG
    20: 15,   // SPRUCE_LOG
    190: 15,  // JUNGLE_LOG
    194: 15,  // ACACIA_LOG
    199: 15,  // CHERRY_LOG
    15: 15,   // OAK_PLANKS
    18: 15,   // BIRCH_PLANKS
    21: 15,   // SPRUCE_PLANKS
    191: 15,  // JUNGLE_PLANKS
    195: 15,  // ACACIA_PLANKS
    200: 15,  // CHERRY_PLANKS
    28: 15,   // CRAFTING_TABLE
    31: 15,   // CHEST
    41: 15,   // LADDER
    47: 15,   // OAK_DOOR_CLOSED
    49: 15,   // OAK_FENCE
    55: 15,   // OAK_STAIRS
    57: 15,   // BOOKSHELF
    89: 15,   // JUKEBOX
    90: 15,   // NOTE_BLOCK
    93: 15,   // OAK_TRAPDOOR
    94: 10,   // OAK_SIGN
    98: 3,    // BAMBOO
    50: 8,    // OAK_SLAB
    100: 5,   // STICK
    110: 10,  // WOOD_PICKAXE
    114: 10,  // WOOD_AXE
    118: 10,  // WOOD_SHOVEL
    122: 10,  // WOOD_SWORD
    183: 10   // WOOD_HOE
  };

  var FALLBACK_ENCHANTS = {
    sharpness:  { id: 'sharpness',  name: 'Sharpness',  maxLevel: 5, targets: ['sword'], minXp: 1 },
    knockback:  { id: 'knockback',  name: 'Knockback',  maxLevel: 2, targets: ['sword'], minXp: 2 },
    efficiency: { id: 'efficiency', name: 'Efficiency', maxLevel: 5, targets: ['pickaxe', 'axe', 'shovel', 'hoe'], minXp: 1 },
    unbreaking: { id: 'unbreaking', name: 'Unbreaking', maxLevel: 3, targets: ['pickaxe', 'axe', 'shovel', 'hoe', 'sword', 'bow', 'armor', 'shield'], minXp: 2 },
    protection: { id: 'protection', name: 'Protection', maxLevel: 4, targets: ['armor'], minXp: 1 },
    power:      { id: 'power',      name: 'Power',      maxLevel: 5, targets: ['bow'], minXp: 1 }
  };

  var ROMAN_NUMERALS = ['', 'I', 'II', 'III', 'IV', 'V', 'VI', 'VII', 'VIII', 'IX', 'X'];

  function getEnchantTable() {
    if (MC.ENCHANTS && typeof MC.ENCHANTS === 'object') {
      return MC.ENCHANTS;
    }
    return FALLBACK_ENCHANTS;
  }

  function getItemInfo(id) {
    if (!id) return null;
    if (MC.Registry && typeof MC.Registry.getItemInfo === 'function') {
      return MC.Registry.getItemInfo(id) || null;
    }
    return null;
  }

  var EXTRA_BLOCK_IDS = { 107: 1, 108: 1, 109: 1, 126: 1, 127: 1, 128: 1, 129: 1, 164: 1, 189: 1 };

  function isBlockId(id) {
    if (MC.Registry && typeof MC.Registry.isBlock === 'function') {
      return !!MC.Registry.isBlock(id);
    }
    return (id > 0 && id < 100) || (id >= 190 && id <= 254) || !!EXTRA_BLOCK_IDS[id];
  }

  function itemIdOf(key, fallback) {
    return (MC.ITEMS && typeof MC.ITEMS[key] === 'number') ? MC.ITEMS[key] : fallback;
  }

  function blockIdOf(key, fallback) {
    return (MC.BLOCKS && typeof MC.BLOCKS[key] === 'number') ? MC.BLOCKS[key] : fallback;
  }

  function getElytraId() {
    return itemIdOf('ELYTRA', 322);
  }

  function getMaxStack(id) {
    var info = getItemInfo(id);
    if (info && typeof info.maxStack === 'number' && info.maxStack > 0) {
      return info.maxStack;
    }
    if (info && typeof info.stackSize === 'number' && info.stackSize > 0) {
      return info.stackSize;
    }
    if (info && typeof info.durability === 'number' && info.durability > 0) {
      return 1;
    }
    if (id === getElytraId() || id === itemIdOf('ENCHANTED_BOOK', 326) || id === itemIdOf('FISHING_ROD', 327)) {
      return 1;
    }
    return DEFAULT_STACK_SIZE;
  }

  function getDefaultDurability(id) {
    var info = getItemInfo(id);
    if (info && typeof info.durability === 'number' && info.durability > 0) {
      return info.durability;
    }
    if (id === getElytraId()) {
      return 432;
    }
    if (id === itemIdOf('FISHING_ROD', 327)) {
      return 64;
    }
    return undefined;
  }

  function sanitizeCustomName(raw) {
    if (typeof raw !== 'string') return undefined;
    var cleaned = raw.replace(/[\r\n\t]+/g, ' ').trim();
    if (!cleaned) return undefined;
    if (cleaned.length > MAX_CUSTOM_NAME_LEN) {
      cleaned = cleaned.slice(0, MAX_CUSTOM_NAME_LEN).trim();
    }
    return cleaned || undefined;
  }

  function sameCustomName(a, b) {
    var na = (a && typeof a.customName === 'string') ? a.customName : '';
    var nb = (b && typeof b.customName === 'string') ? b.customName : '';
    return na === nb;
  }

  function sanitizeEnchants(raw) {
    if (!raw || typeof raw !== 'object') return undefined;
    var keys = Object.keys(raw);
    if (keys.length === 0) return undefined;
    var out = {};
    var count = 0;
    for (var i = 0; i < keys.length; i++) {
      var k = String(keys[i]).toLowerCase();
      var lvl = Math.floor(Number(raw[keys[i]]));
      if (isFinite(lvl) && lvl > 0) {
        out[k] = lvl;
        count++;
      }
    }
    return count > 0 ? out : undefined;
  }

  function sameEnchants(a, b) {
    var ea = a && a.enchants;
    var eb = b && b.enchants;
    var ka = ea ? Object.keys(ea) : [];
    var kb = eb ? Object.keys(eb) : [];
    if (ka.length !== kb.length) return false;
    for (var i = 0; i < ka.length; i++) {
      if (ea[ka[i]] !== eb[ka[i]]) return false;
    }
    return true;
  }

  function makeSlot(id, count, durability, enchants, customName) {
    var slot = { id: id, count: count };
    var dur = durability !== undefined ? durability : getDefaultDurability(id);
    if (dur !== undefined && dur !== null) {
      slot.durability = dur;
    }
    var cleanEnch = sanitizeEnchants(enchants);
    if (cleanEnch) {
      slot.enchants = cleanEnch;
    }
    var cleanName = sanitizeCustomName(customName);
    if (cleanName) {
      slot.customName = cleanName;
    }
    return slot;
  }

  function cloneSlot(slot) {
    if (!slot || !slot.id || slot.count <= 0) return null;
    var copy = { id: slot.id, count: slot.count };
    if (slot.durability !== undefined && slot.durability !== null) {
      copy.durability = slot.durability;
    }
    if (slot.maxDurability !== undefined && slot.maxDurability !== null) {
      copy.maxDurability = slot.maxDurability;
    }
    var cleanEnch = sanitizeEnchants(slot.enchants);
    if (cleanEnch) {
      copy.enchants = cleanEnch;
    }
    var cleanName = sanitizeCustomName(slot.customName);
    if (cleanName) {
      copy.customName = cleanName;
    }
    return copy;
  }

  function splitSlotObject(slot, takeCount) {
    if (!slot || !slot.id || slot.count <= 0) return null;
    var take = takeCount === undefined ? Math.ceil(slot.count / 2) : Math.floor(Number(takeCount));
    if (!isFinite(take) || take <= 0) return null;
    if (take > slot.count) take = slot.count;
    var taken = cloneSlot(slot);
    taken.count = take;
    slot.count -= take;
    return taken;
  }

  function sanitizeSlot(slot) {
    if (!slot || typeof slot !== 'object') return null;
    var id = Number(slot.id);
    var count = Math.floor(Number(slot.count));
    if (!id || !isFinite(id) || id <= 0 || !isFinite(count) || count <= 0) {
      return null;
    }
    var maxStack = getMaxStack(id);
    if (count > maxStack) count = maxStack;
    var out = { id: id, count: count };
    if (slot.durability !== undefined && slot.durability !== null) {
      var dur = Number(slot.durability);
      if (isFinite(dur) && dur > 0) {
        out.durability = dur;
      }
    } else {
      var defDur = getDefaultDurability(id);
      if (defDur !== undefined) {
        out.durability = defDur;
      }
    }
    var cleanEnch = sanitizeEnchants(slot.enchants);
    if (cleanEnch) {
      out.enchants = cleanEnch;
    }
    var cleanName = sanitizeCustomName(slot.customName);
    if (cleanName) {
      out.customName = cleanName;
    }
    return out;
  }

  function matchesId(itemId, requirement) {
    if (!itemId) return false;
    if (Array.isArray(requirement)) {
      for (var i = 0; i < requirement.length; i++) {
        if (requirement[i] === itemId) return true;
      }
      return false;
    }
    return itemId === requirement;
  }

  function addItemToSlots(slots, id, count, durability, enchants, customName) {
    if (!id || id <= 0) return 0;
    var remaining = count === undefined ? 1 : Math.floor(count);
    if (!isFinite(remaining) || remaining <= 0) return 0;

    var maxStack = getMaxStack(id);
    var cleanEnch = sanitizeEnchants(enchants);
    var cleanName = sanitizeCustomName(customName);
    var probe = (cleanEnch || cleanName) ? { enchants: cleanEnch, customName: cleanName } : null;
    var i, slot, space, add;

    if (maxStack > 1 && !cleanEnch) {
      for (i = 0; i < slots.length && remaining > 0; i++) {
        slot = slots[i];
        if (slot && slot.id === id && slot.count < maxStack && sameEnchants(slot, probe) && sameCustomName(slot, probe)) {
          space = maxStack - slot.count;
          add = remaining < space ? remaining : space;
          slot.count += add;
          remaining -= add;
        }
      }
    }

    for (i = 0; i < slots.length && remaining > 0; i++) {
      if (!slots[i]) {
        add = remaining < maxStack ? remaining : maxStack;
        slots[i] = makeSlot(id, add, durability, cleanEnch, cleanName);
        remaining -= add;
      }
    }

    return remaining;
  }

  function canAddItemToSlots(slots, id, count, enchants, customName) {
    if (!id || id <= 0) return false;
    var remaining = count === undefined ? 1 : Math.floor(count);
    if (!isFinite(remaining) || remaining <= 0) return true;

    var maxStack = getMaxStack(id);
    var cleanEnch = sanitizeEnchants(enchants);
    var cleanName = sanitizeCustomName(customName);
    var probe = (cleanEnch || cleanName) ? { enchants: cleanEnch, customName: cleanName } : null;
    var i, slot;

    if (maxStack > 1 && !cleanEnch) {
      for (i = 0; i < slots.length && remaining > 0; i++) {
        slot = slots[i];
        if (slot && slot.id === id && slot.count < maxStack && sameEnchants(slot, probe) && sameCustomName(slot, probe)) {
          remaining -= (maxStack - slot.count);
        }
      }
    }

    for (i = 0; i < slots.length && remaining > 0; i++) {
      if (!slots[i]) {
        remaining -= maxStack;
      }
    }

    return remaining <= 0;
  }

  function parseArmorSlotValue(val) {
    if (typeof val === 'number' && val >= 0 && val <= 3) {
      return val;
    }
    if (typeof val === 'string') {
      var s = val.toLowerCase();
      if (s === 'head' || s === 'helmet') return 0;
      if (s === 'chest' || s === 'chestplate' || s === 'body' || s === 'elytra') return 1;
      if (s === 'legs' || s === 'leggings') return 2;
      if (s === 'feet' || s === 'boots') return 3;
    }
    return -1;
  }

  function getArmorSlotIndex(id) {
    if (!id) return -1;
    if (id === getElytraId()) return 1;
    if (MC.Registry && typeof MC.Registry.getArmorSlot === 'function') {
      var regSlot = parseArmorSlotValue(MC.Registry.getArmorSlot(id));
      if (regSlot >= 0) return regSlot;
    }
    var info = getItemInfo(id);
    if (info) {
      if (info.elytra) return 1;
      var parsed = parseArmorSlotValue(info.armorSlot);
      if (parsed >= 0) return parsed;
    }
    return -1;
  }

  function isArmorId(id) {
    if (!id) return false;
    if (id === getElytraId()) return true;
    if (getArmorSlotIndex(id) >= 0) return true;
    if (MC.Registry && typeof MC.Registry.isArmor === 'function') {
      return !!MC.Registry.isArmor(id);
    }
    return false;
  }

  function getArmorDefenseValue(id) {
    if (!id) return 0;
    if (MC.Registry && typeof MC.Registry.getArmorDefense === 'function') {
      var d = MC.Registry.getArmorDefense(id);
      if (typeof d === 'number' && d > 0) return d;
    }
    var info = getItemInfo(id);
    if (info && typeof info.defense === 'number' && info.defense > 0) {
      return info.defense;
    }
    if (id === getElytraId()) return 2;
    return 0;
  }

  function resolveEnchantTarget(itemId) {
    if (!itemId) return null;
    if (itemId === getElytraId()) return 'elytra';
    if (itemId === itemIdOf('FISHING_ROD', 327)) return 'fishing_rod';
    if (typeof MC.getEnchantTarget === 'function') {
      return MC.getEnchantTarget(itemId);
    }
    if (MC.Registry && typeof MC.Registry.getEnchantTarget === 'function') {
      return MC.Registry.getEnchantTarget(itemId);
    }
    if (isArmorId(itemId)) return 'armor';
    var info = getItemInfo(itemId);
    if (!info) return null;
    var t = info.toolType || info.tool || null;
    if (t === 'sword' || t === 'pickaxe' || t === 'axe' || t === 'shovel' || t === 'hoe' || t === 'bow' || t === 'shield' || t === 'fishing_rod') {
      return t;
    }
    if (MC.ITEMS && itemId === MC.ITEMS.BOW) return 'bow';
    if (MC.ITEMS && itemId === MC.ITEMS.SHIELD) return 'shield';
    return null;
  }

  function formatEnchant(enchantId, level) {
    if (typeof MC.formatEnchantLabel === 'function') {
      return MC.formatEnchantLabel(enchantId, level);
    }
    var table = getEnchantTable();
    var def = table[enchantId];
    var name = def ? def.name : (String(enchantId || '').charAt(0).toUpperCase() + String(enchantId || '').slice(1));
    var lvl = Math.max(1, Math.floor(Number(level) || 1));
    var roman = ROMAN_NUMERALS[lvl] || String(lvl);
    return name + ' ' + roman;
  }

  // =========================================================================
  // MC.Inventory (36 slots: 0..8 hotbar, 9..35 main backpack + 4 armor slots)
  // =========================================================================
  function Inventory() {
    this.size = 36;
    this.hotbarSize = 9;
    this.slots = new Array(36);
    for (var i = 0; i < 36; i++) {
      this.slots[i] = null;
    }
    // 0: Helmet, 1: Chestplate, 2: Leggings, 3: Boots
    this.armor = [null, null, null, null];
    this.offhand = null;
    this.selectedSlot = 0;
    this.dirty = true;
  }

  Object.defineProperty(Inventory.prototype, 'selectedHotbar', {
    enumerable: true,
    configurable: true,
    get: function() {
      return this.selectedSlot;
    },
    set: function(idx) {
      this.setSelectedSlot(idx);
    }
  });

  Inventory.prototype.getSelected = function() {
    return this.slots[this.selectedSlot] || null;
  };

  Inventory.prototype.setSelectedSlot = function(idx) {
    var n = Math.floor(Number(idx));
    if (!isFinite(n)) return this.selectedSlot;
    this.selectedSlot = ((n % this.hotbarSize) + this.hotbarSize) % this.hotbarSize;
    this.dirty = true;
    return this.selectedSlot;
  };

  Inventory.prototype.getSlot = function(idx) {
    if (idx < 0 || idx >= this.size) return null;
    return this.slots[idx] || null;
  };

  Inventory.prototype.setSlot = function(idx, slot) {
    if (idx < 0 || idx >= this.size) return;
    this.slots[idx] = sanitizeSlot(slot);
    this.dirty = true;
  };

  Inventory.prototype.swapSlots = function(idxA, idxB) {
    if (idxA < 0 || idxA >= this.size || idxB < 0 || idxB >= this.size) return;
    var tmp = this.slots[idxA];
    this.slots[idxA] = this.slots[idxB];
    this.slots[idxB] = tmp;
    this.dirty = true;
  };

  Inventory.prototype.getOffhand = function() {
    return this.offhand || null;
  };

  Inventory.prototype.setOffhand = function(slot) {
    this.offhand = sanitizeSlot(slot);
    this.dirty = true;
  };

  Inventory.prototype.swapOffhand = function(slotIdx) {
    var idx = (typeof slotIdx === 'number' && isFinite(slotIdx))
      ? Math.floor(slotIdx)
      : this.selectedSlot;
    if (idx < 0 || idx >= this.size) return false;
    var tmp = this.slots[idx];
    this.slots[idx] = this.offhand;
    this.offhand = tmp;
    this.dirty = true;
    return true;
  };

  Inventory.prototype.clear = function() {
    for (var i = 0; i < this.size; i++) {
      this.slots[i] = null;
    }
    for (var a = 0; a < 4; a++) {
      this.armor[a] = null;
    }
    this.offhand = null;
    this.dirty = true;
  };

  Inventory.prototype.canAddItem = function(id, count, enchants, customName) {
    return canAddItemToSlots(this.slots, id, count, enchants, customName);
  };

  Inventory.prototype.addItem = function(id, count, durability, enchants, customName) {
    var leftover = addItemToSlots(this.slots, id, count, durability, enchants, customName);
    this.dirty = true;
    return leftover;
  };

  Inventory.prototype.splitSlot = function(idx, takeCount) {
    if (idx < 0 || idx >= this.size) return null;
    var slot = this.slots[idx];
    if (!slot || !slot.id || slot.count <= 0) return null;
    var taken = splitSlotObject(slot, takeCount);
    if (slot.count <= 0) {
      this.slots[idx] = null;
    }
    if (taken) this.dirty = true;
    return taken;
  };

  Inventory.prototype.removeItem = function(id, count) {
    var toRemove = count === undefined ? 1 : Math.floor(count);
    if (!id || !isFinite(toRemove) || toRemove <= 0) return 0;

    var removed = 0;
    for (var i = 0; i < this.size && removed < toRemove; i++) {
      var slot = this.slots[i];
      if (slot && matchesId(slot.id, id)) {
        var take = toRemove - removed;
        if (slot.count <= take) {
          removed += slot.count;
          this.slots[i] = null;
        } else {
          slot.count -= take;
          removed += take;
        }
      }
    }
    if (removed > 0) this.dirty = true;
    return removed;
  };

  Inventory.prototype.countItem = function(id) {
    if (!id) return 0;
    var total = 0;
    for (var i = 0; i < this.size; i++) {
      var slot = this.slots[i];
      if (slot && matchesId(slot.id, id)) {
        total += slot.count;
      }
    }
    return total;
  };

  Inventory.prototype.hasItem = function(id, count) {
    var need = count === undefined ? 1 : count;
    return this.countItem(id) >= need;
  };

  Inventory.prototype.findSlot = function(id) {
    for (var i = 0; i < this.size; i++) {
      var slot = this.slots[i];
      if (slot && matchesId(slot.id, id)) return i;
    }
    return -1;
  };

  Inventory.prototype.executeTrade = function(trade) {
    if (!trade || typeof trade !== 'object' || !trade.give || !trade.receive) {
      return { ok: false, reason: 'invalid_trade' };
    }
    var uses = typeof trade.uses === 'number' ? trade.uses : 0;
    var maxUses = typeof trade.maxUses === 'number' ? trade.maxUses : Infinity;
    if (uses >= maxUses) {
      return { ok: false, reason: 'sold_out' };
    }

    var giveId = trade.give.id;
    var giveCount = Math.floor(trade.give.count === undefined ? 1 : trade.give.count);
    var recId = trade.receive.id;
    var recCount = Math.floor(trade.receive.count === undefined ? 1 : trade.receive.count);
    if (!giveId || !isFinite(giveCount) || giveCount <= 0 || !recId || !isFinite(recCount) || recCount <= 0) {
      return { ok: false, reason: 'invalid_trade' };
    }

    if (!this.hasItem(giveId, giveCount)) {
      return { ok: false, reason: 'insufficient_items' };
    }

    var recEnchants = trade.receive.enchants ? sanitizeEnchants(trade.receive.enchants) : undefined;
    var recName = trade.receive.customName;

    // Verify space after deducting trade.give (handles full inventory when trade.give frees a slot)
    var tempSlots = new Array(this.size);
    for (var i = 0; i < this.size; i++) {
      tempSlots[i] = cloneSlot(this.slots[i]);
    }
    var rem = giveCount;
    for (var j = 0; j < tempSlots.length && rem > 0; j++) {
      var ts = tempSlots[j];
      if (ts && matchesId(ts.id, giveId)) {
        if (ts.count <= rem) {
          rem -= ts.count;
          tempSlots[j] = null;
        } else {
          ts.count -= rem;
          rem = 0;
        }
      }
    }
    if (!canAddItemToSlots(tempSlots, recId, recCount, recEnchants, recName)) {
      return { ok: false, reason: 'inventory_full' };
    }

    this.removeItem(giveId, giveCount);
    this.addItem(recId, recCount, trade.receive.durability, recEnchants, recName);
    trade.uses = uses + 1;
    this.dirty = true;
    return { ok: true };
  };

  Inventory.prototype.getEnchantLevel = function(slot, enchantId) {
    if (!slot || !slot.enchants || !enchantId) return 0;
    var lvl = slot.enchants[String(enchantId).toLowerCase()];
    return (typeof lvl === 'number' && lvl > 0) ? lvl : 0;
  };

  Inventory.prototype.consumeSelected = function(count) {
    var amount = count === undefined ? 1 : Math.floor(count);
    if (!isFinite(amount) || amount <= 0) return true;
    var slot = this.slots[this.selectedSlot];
    if (!slot || slot.count < amount) return false;
    slot.count -= amount;
    if (slot.count <= 0) {
      this.slots[this.selectedSlot] = null;
    }
    this.dirty = true;
    return true;
  };

  Inventory.prototype.damageSelectedTool = function(amount) {
    var dmg = amount === undefined ? 1 : Math.floor(amount);
    if (!isFinite(dmg) || dmg <= 0) return { broken: false, durability: null };

    var slot = this.slots[this.selectedSlot];
    if (!slot) return { broken: false, durability: null };

    var maxDur = getDefaultDurability(slot.id);
    if (slot.durability === undefined && maxDur === undefined) {
      return { broken: false, durability: null, itemId: slot.id };
    }

    if (slot.durability === undefined) {
      slot.durability = maxDur;
    }

    var unbreaking = this.getEnchantLevel(slot, 'unbreaking');
    var actualDmg = dmg;
    if (unbreaking > 0) {
      actualDmg = 0;
      var chance = 1 / (unbreaking + 1);
      for (var d = 0; d < dmg; d++) {
        if (Math.random() < chance) actualDmg++;
      }
      if (actualDmg <= 0) {
        return { broken: false, durability: slot.durability, itemId: slot.id };
      }
    }

    slot.durability -= actualDmg;
    this.dirty = true;

    if (slot.durability <= 0) {
      var brokenId = slot.id;
      this.slots[this.selectedSlot] = null;
      return { broken: true, durability: 0, itemId: brokenId };
    }

    return { broken: false, durability: slot.durability, itemId: slot.id };
  };

  Inventory.prototype.getArmorPoints = function() {
    var total = 0;
    for (var i = 0; i < 4; i++) {
      var slot = this.armor[i];
      if (slot && slot.id && slot.count > 0) {
        total += getArmorDefenseValue(slot.id);
      }
    }
    return total > 20 ? 20 : total;
  };

  Inventory.prototype.getArmorProtectionBonus = function() {
    var total = 0;
    for (var i = 0; i < 4; i++) {
      var slot = this.armor[i];
      if (slot && slot.enchants && slot.enchants.protection > 0) {
        total += slot.enchants.protection;
      }
    }
    return total;
  };

  Inventory.prototype.equipArmorFromSlot = function(invIndex) {
    if (invIndex < 0 || invIndex >= this.size) return false;
    var slot = this.slots[invIndex];
    if (!slot || !slot.id || slot.count <= 0) return false;
    if (!isArmorId(slot.id)) return false;

    var armorSlot = getArmorSlotIndex(slot.id);
    if (armorSlot < 0 || armorSlot > 3) return false;

    var prevArmor = this.armor[armorSlot];
    if (slot.count > 1) {
      if (prevArmor) return false;
      this.armor[armorSlot] = makeSlot(slot.id, 1, slot.durability, slot.enchants, slot.customName);
      slot.count -= 1;
    } else {
      this.armor[armorSlot] = slot;
      this.slots[invIndex] = prevArmor;
    }
    this.dirty = true;
    return true;
  };

  Inventory.prototype.equipArmor = Inventory.prototype.equipArmorFromSlot;

  Inventory.prototype.hasElytraEquipped = function() {
    var chest = this.armor[1];
    return !!(chest && chest.id === getElytraId() && chest.count > 0);
  };

  Inventory.prototype.unequipArmor = function(armorSlot) {
    if (armorSlot < 0 || armorSlot > 3) return false;
    var piece = this.armor[armorSlot];
    if (!piece || !piece.id) return false;

    var freeIdx = -1;
    for (var i = 0; i < this.size; i++) {
      if (!this.slots[i]) {
        freeIdx = i;
        break;
      }
    }
    if (freeIdx === -1) return false;

    this.slots[freeIdx] = piece;
    this.armor[armorSlot] = null;
    this.dirty = true;
    return true;
  };

  Inventory.prototype.damageArmor = function(amount) {
    var broken = [];
    var raw = Number(amount);
    if (!isFinite(raw) || raw <= 0) return { broken: broken };

    var wear = Math.max(1, Math.floor(raw / 4));
    var changed = false;

    for (var i = 0; i < 4; i++) {
      var piece = this.armor[i];
      if (!piece || !piece.id) continue;
      var maxDur = getDefaultDurability(piece.id);
      if (piece.durability === undefined && maxDur === undefined) continue;
      if (piece.durability === undefined) {
        piece.durability = maxDur;
      }
      var unb = this.getEnchantLevel(piece, 'unbreaking');
      var pieceWear = wear;
      if (unb > 0) {
        var keepChance = 0.6 + 0.4 / (unb + 1);
        pieceWear = 0;
        for (var w = 0; w < wear; w++) {
          if (Math.random() < keepChance) pieceWear++;
        }
        if (pieceWear <= 0) continue;
      }
      piece.durability -= pieceWear;
      changed = true;
      if (piece.durability <= 0) {
        broken.push(piece.id);
        this.armor[i] = null;
      }
    }

    if (changed) this.dirty = true;
    return { broken: broken };
  };

  Inventory.prototype.serialize = function() {
    var out = new Array(this.size);
    for (var i = 0; i < this.size; i++) {
      out[i] = cloneSlot(this.slots[i]);
    }
    var armorOut = new Array(4);
    for (var a = 0; a < 4; a++) {
      armorOut[a] = cloneSlot(this.armor[a]);
    }
    return {
      selectedSlot: this.selectedSlot,
      slots: out,
      armor: armorOut,
      offhand: cloneSlot(this.offhand)
    };
  };

  Inventory.prototype.deserialize = function(data) {
    this.clear();
    if (!data || typeof data !== 'object') {
      this.selectedSlot = 0;
      return this;
    }
    var srcSlots;
    var srcArmor = null;
    if (Array.isArray(data)) {
      this.selectedSlot = 0;
      srcSlots = data;
    } else {
      if (typeof data.selectedSlot === 'number') {
        this.setSelectedSlot(data.selectedSlot);
      } else if (typeof data.selectedHotbar === 'number') {
        this.setSelectedSlot(data.selectedHotbar);
      } else {
        this.selectedSlot = 0;
      }
      srcSlots = Array.isArray(data.slots) ? data.slots : null;
      srcArmor = Array.isArray(data.armor) ? data.armor : null;
      this.offhand = data.offhand ? sanitizeSlot(data.offhand) : null;
    }
    if (srcSlots) {
      var len = srcSlots.length < this.size ? srcSlots.length : this.size;
      for (var i = 0; i < len; i++) {
        this.slots[i] = sanitizeSlot(srcSlots[i]);
      }
    }
    if (srcArmor) {
      var aLen = srcArmor.length < 4 ? srcArmor.length : 4;
      for (var a = 0; a < aLen; a++) {
        var sanitized = sanitizeSlot(srcArmor[a]);
        if (sanitized && isArmorId(sanitized.id)) {
          this.armor[a] = sanitized;
        }
      }
    }
    this.dirty = true;
    return this;
  };

  // =========================================================================
  // MC.Crafting (Shaped with trimmed bounding box + mirror, Shapeless, Book)
  // =========================================================================
  function getCellId(cell) {
    if (!cell) return 0;
    if (typeof cell === 'number') return cell > 0 ? cell : 0;
    if (typeof cell === 'object' && cell.id > 0 && cell.count > 0) return cell.id;
    return 0;
  }

  function trimPattern(pattern) {
    if (!pattern || !pattern.length) return null;
    var rows = pattern.length;
    var maxCols = 0;
    var r, c, line;
    for (r = 0; r < rows; r++) {
      if (pattern[r].length > maxCols) maxCols = pattern[r].length;
    }
    var minR = rows, maxR = -1, minC = maxCols, maxC = -1;
    for (r = 0; r < rows; r++) {
      line = pattern[r];
      for (c = 0; c < line.length; c++) {
        if (line[c] !== ' ') {
          if (r < minR) minR = r;
          if (r > maxR) maxR = r;
          if (c < minC) minC = c;
          if (c > maxC) maxC = c;
        }
      }
    }
    if (maxR < minR) return null;
    var trimmed = [];
    for (r = minR; r <= maxR; r++) {
      var rowStr = '';
      line = pattern[r];
      for (c = minC; c <= maxC; c++) {
        rowStr += (c < line.length ? line[c] : ' ');
      }
      trimmed.push(rowStr);
    }
    return {
      rows: trimmed,
      height: maxR - minR + 1,
      width: maxC - minC + 1
    };
  }

  function matchShapedGrid(grid, gridSize, minR, minC, gh, gw, recipe) {
    var trimmed = trimPattern(recipe.pattern);
    if (!trimmed) return false;
    if (trimmed.height !== gh || trimmed.width !== gw) return false;

    var key = recipe.key || {};
    var mirror, r, c, ch, cellId, req, ok;

    for (mirror = 0; mirror < 2; mirror++) {
      ok = true;
      for (r = 0; r < gh && ok; r++) {
        var rowStr = trimmed.rows[r];
        for (c = 0; c < gw; c++) {
          ch = rowStr[mirror === 0 ? c : (gw - 1 - c)];
          cellId = getCellId(grid[(minR + r) * gridSize + (minC + c)]);
          if (ch === ' ') {
            if (cellId !== 0) {
              ok = false;
              break;
            }
          } else {
            req = key[ch];
            if (req === undefined || !matchesId(cellId, req)) {
              ok = false;
              break;
            }
          }
        }
      }
      if (ok) return true;
    }
    return false;
  }

  function matchShapelessItems(present, ingredients) {
    if (!ingredients || present.length !== ingredients.length) return false;
    var used = new Array(present.length);
    for (var i = 0; i < present.length; i++) used[i] = false;

    function backtrack(ingIdx) {
      if (ingIdx === ingredients.length) return true;
      var req = ingredients[ingIdx];
      for (var j = 0; j < present.length; j++) {
        if (!used[j] && matchesId(present[j], req)) {
          used[j] = true;
          if (backtrack(ingIdx + 1)) return true;
          used[j] = false;
        }
      }
      return false;
    }

    return backtrack(0);
  }

  function getRecipeRequirements(recipe) {
    var reqs = [];
    if (recipe.pattern && recipe.pattern.length) {
      var key = recipe.key || {};
      for (var r = 0; r < recipe.pattern.length; r++) {
        var line = recipe.pattern[r];
        for (var c = 0; c < line.length; c++) {
          var ch = line[c];
          if (ch !== ' ' && key[ch] !== undefined) {
            reqs.push(key[ch]);
          }
        }
      }
    } else if (recipe.ingredients && recipe.ingredients.length) {
      for (var i = 0; i < recipe.ingredients.length; i++) {
        reqs.push(recipe.ingredients[i]);
      }
    }
    return reqs;
  }

  function buildInventoryCounts(inv) {
    var counts = Object.create(null);
    if (!inv || !inv.slots) return counts;
    for (var i = 0; i < inv.slots.length; i++) {
      var slot = inv.slots[i];
      if (slot && slot.id > 0 && slot.count > 0) {
        counts[slot.id] = (counts[slot.id] || 0) + slot.count;
      }
    }
    return counts;
  }

  // Exact allocation via backtracking (recipe has at most 9 ingredients)
  function allocateRequirements(reqs, counts) {
    var sorted = reqs.slice().sort(function(a, b) {
      var la = Array.isArray(a) ? a.length : 1;
      var lb = Array.isArray(b) ? b.length : 1;
      return la - lb;
    });
    var chosen = [];

    function solve(idx) {
      if (idx === sorted.length) return true;
      var req = sorted[idx];
      if (Array.isArray(req)) {
        for (var i = 0; i < req.length; i++) {
          var id = req[i];
          if ((counts[id] || 0) > 0) {
            counts[id]--;
            chosen.push(id);
            if (solve(idx + 1)) return true;
            chosen.pop();
            counts[id]++;
          }
        }
        return false;
      } else {
        if ((counts[req] || 0) > 0) {
          counts[req]--;
          chosen.push(req);
          if (solve(idx + 1)) return true;
          chosen.pop();
          counts[req]++;
        }
        return false;
      }
    }

    return solve(0) ? chosen : null;
  }

  var Crafting = {
    matchRecipe: function(grid, gridSize) {
      if (!grid || !gridSize || gridSize <= 0) return null;
      var recipes = MC.RECIPES;
      if (!Array.isArray(recipes) || recipes.length === 0) return null;

      var minR = gridSize, maxR = -1, minC = gridSize, maxC = -1;
      var present = [];
      var r, c, id;

      for (r = 0; r < gridSize; r++) {
        for (c = 0; c < gridSize; c++) {
          id = getCellId(grid[r * gridSize + c]);
          if (id > 0) {
            present.push(id);
            if (r < minR) minR = r;
            if (r > maxR) maxR = r;
            if (c < minC) minC = c;
            if (c > maxC) maxC = c;
          }
        }
      }

      if (present.length === 0) return null;
      var gh = maxR - minR + 1;
      var gw = maxC - minC + 1;

      for (var i = 0; i < recipes.length; i++) {
        var recipe = recipes[i];
        if (!recipe || !recipe.result) continue;
        if (gridSize < 3 && recipe.needsTable) continue;

        if (recipe.pattern && recipe.pattern.length > 0) {
          if (matchShapedGrid(grid, gridSize, minR, minC, gh, gw, recipe)) {
            return recipe;
          }
        } else if (recipe.ingredients && recipe.ingredients.length > 0) {
          if (matchShapelessItems(present, recipe.ingredients)) {
            return recipe;
          }
        }
      }

      return null;
    },

    craftOnce: function(grid, gridSize, inv) {
      var recipe = Crafting.matchRecipe(grid, gridSize);
      if (!recipe || !recipe.result) return null;

      var resId = recipe.result.id;
      var resCount = recipe.result.count || 1;

      if (inv && !inv.canAddItem(resId, resCount)) {
        return null;
      }

      var len = gridSize * gridSize;
      for (var i = 0; i < len; i++) {
        var cell = grid[i];
        if (!cell) continue;
        if (typeof cell === 'number') {
          if (cell > 0) grid[i] = null;
        } else if (typeof cell === 'object' && cell.id > 0 && cell.count > 0) {
          cell.count -= 1;
          if (cell.count <= 0) {
            grid[i] = null;
          }
        }
      }

      if (inv) {
        inv.addItem(resId, resCount);
      }

      return {
        id: resId,
        count: resCount,
        recipe: recipe
      };
    },

    craftAll: function(grid, gridSize, inv) {
      var initial = Crafting.matchRecipe(grid, gridSize);
      if (!initial || !initial.result) {
        return { crafted: 0, totalItems: 0, result: null, recipe: null };
      }

      var crafted = 0;
      var maxCrafts = 64;
      while (crafted < maxCrafts) {
        var current = Crafting.matchRecipe(grid, gridSize);
        if (!current || current.id !== initial.id) break;
        var out = Crafting.craftOnce(grid, gridSize, inv);
        if (!out) break;
        crafted++;
      }

      var perCraft = initial.result.count || 1;
      return {
        crafted: crafted,
        totalItems: crafted * perCraft,
        result: crafted > 0 ? { id: initial.result.id, count: crafted * perCraft } : null,
        recipe: crafted > 0 ? initial : null
      };
    },

    canCraftRecipe: function(recipe, inv, hasTable) {
      if (!recipe || !recipe.result || !inv) return false;
      if (recipe.needsTable && !hasTable) return false;
      var reqs = getRecipeRequirements(recipe);
      if (reqs.length === 0) return false;
      var counts = buildInventoryCounts(inv);
      return allocateRequirements(reqs, counts) !== null;
    },

    getCraftableRecipes: function(inv, hasTable) {
      var recipes = MC.RECIPES;
      if (!Array.isArray(recipes) || !inv) return [];
      var out = [];
      var seenIds = Object.create(null);
      for (var i = 0; i < recipes.length; i++) {
        var recipe = recipes[i];
        if (!recipe) continue;
        if (typeof recipe.id === 'string' && recipe.id.slice(-7) === '_mirror') {
          var baseId = recipe.id.slice(0, -7);
          if (seenIds[baseId]) continue;
        }
        if (Crafting.canCraftRecipe(recipe, inv, !!hasTable)) {
          out.push(recipe);
          if (recipe.id) seenIds[recipe.id] = true;
        }
      }
      return out;
    },

    craftFromInventory: function(recipeOrId, inv, hasTable) {
      if (!inv) return null;
      var recipe = recipeOrId;
      if (typeof recipeOrId === 'string') {
        var recipes = MC.RECIPES || [];
        recipe = null;
        for (var i = 0; i < recipes.length; i++) {
          if (recipes[i] && recipes[i].id === recipeOrId) {
            recipe = recipes[i];
            break;
          }
        }
      }
      if (!recipe || !recipe.result) return null;
      if (recipe.needsTable && !hasTable) return null;

      var reqs = getRecipeRequirements(recipe);
      if (reqs.length === 0) return null;
      var counts = buildInventoryCounts(inv);
      var chosen = allocateRequirements(reqs, counts);
      if (!chosen) return null;

      var tempSlots = new Array(inv.slots.length);
      var k;
      for (k = 0; k < inv.slots.length; k++) {
        tempSlots[k] = cloneSlot(inv.slots[k]);
      }
      for (k = 0; k < chosen.length; k++) {
        var targetId = chosen[k];
        for (var s = 0; s < tempSlots.length; s++) {
          if (tempSlots[s] && tempSlots[s].id === targetId) {
            tempSlots[s].count -= 1;
            if (tempSlots[s].count <= 0) tempSlots[s] = null;
            break;
          }
        }
      }
      var resId = recipe.result.id;
      var resCount = recipe.result.count || 1;
      if (!canAddItemToSlots(tempSlots, resId, resCount)) {
        return null;
      }

      for (k = 0; k < chosen.length; k++) {
        inv.removeItem(chosen[k], 1);
      }
      inv.addItem(resId, resCount);
      return { id: resId, count: resCount, recipe: recipe };
    }
  };

  // =========================================================================
  // MC.Furnace (Smelting state + tickFurnace; LAVA_BUCKET returns empty BUCKET)
  // =========================================================================
  function consumeFurnaceFuel(f) {
    if (!f || !f.fuel || f.fuel.count <= 0) return 0;
    var fuelId = f.fuel.id;
    var fuelTime = Furnace.getFuelTime(fuelId);
    if (fuelTime <= 0) return 0;

    var lavaBucketId = (MC.ITEMS && MC.ITEMS.LAVA_BUCKET) || 141;
    var emptyBucketId = (MC.ITEMS && MC.ITEMS.BUCKET) || 139;

    f.burnTime = fuelTime;
    f.burnMax = fuelTime;
    if (fuelId === lavaBucketId) {
      f.fuel = makeSlot(emptyBucketId, 1);
    } else {
      f.fuel.count -= 1;
      if (f.fuel.count <= 0) {
        f.fuel = null;
      }
    }
    return fuelTime;
  }

  var Furnace = {
    DEFAULT_COOK_MAX: 8.0,

    create: function() {
      return {
        type: 'furnace',
        input: null,
        fuel: null,
        output: null,
        burnTime: 0,
        burnMax: 0,
        cookTime: 0,
        cookMax: Furnace.DEFAULT_COOK_MAX
      };
    },

    getSmeltResult: function(inputId) {
      if (!inputId || !MC.SMELT_RECIPES) return null;
      var res = MC.SMELT_RECIPES[inputId];
      if (!res || !res.id) return null;
      return { id: res.id, count: res.count || 1 };
    },

    getFuelTime: function(fuelId) {
      if (!fuelId) return 0;
      var info = getItemInfo(fuelId);
      if (info && typeof info.fuelTime === 'number' && info.fuelTime > 0) {
        return info.fuelTime;
      }
      return DEFAULT_FUEL_TIMES[fuelId] || 0;
    },

    canSmelt: function(f) {
      if (!f || !f.input || !f.input.id || f.input.count <= 0) return false;
      var res = Furnace.getSmeltResult(f.input.id);
      if (!res) return false;
      if (!f.output) return true;
      if (f.output.id !== res.id) return false;
      var maxStack = getMaxStack(res.id);
      return (f.output.count + res.count) <= maxStack;
    },

    tickFurnace: function(f, dt) {
      if (!f) return { litChanged: false, isLit: false };
      var delta = Number(dt);
      if (!isFinite(delta) || delta < 0) delta = 0;

      if (!f.cookMax || f.cookMax <= 0) {
        f.cookMax = Furnace.DEFAULT_COOK_MAX;
      }

      var wasLit = f.burnTime > 0;

      if (f.burnTime > 0) {
        f.burnTime -= delta;
        if (f.burnTime < 0) f.burnTime = 0;
      }

      if (Furnace.canSmelt(f)) {
        if (f.burnTime <= 0 && f.fuel && f.fuel.count > 0) {
          consumeFurnaceFuel(f);
        }

        if (f.burnTime > 0) {
          f.cookTime += delta;
          while (f.cookTime >= f.cookMax && Furnace.canSmelt(f)) {
            var res = Furnace.getSmeltResult(f.input.id);
            f.cookTime -= f.cookMax;

            if (!f.output) {
              f.output = makeSlot(res.id, res.count);
            } else {
              f.output.count += res.count;
            }

            f.input.count -= 1;
            if (f.input.count <= 0) {
              f.input = null;
            }

            // Re-fuel immediately if burn ran out mid-large-dt and another item can smelt
            if (f.burnTime <= 0 && Furnace.canSmelt(f) && f.fuel && f.fuel.count > 0) {
              consumeFurnaceFuel(f);
            }
          }
          if (!Furnace.canSmelt(f)) {
            f.cookTime = 0;
          }
        } else {
          f.cookTime = Math.max(0, f.cookTime - delta * 2);
        }
      } else {
        f.cookTime = 0;
      }

      if (f.burnTime <= 0) {
        f.burnTime = 0;
        f.burnMax = 0;
      }

      var isLit = f.burnTime > 0;
      return {
        litChanged: wasLit !== isLit,
        isLit: isLit
      };
    },

    serialize: function(f) {
      if (!f) return Furnace.create();
      return {
        type: 'furnace',
        input: cloneSlot(f.input),
        fuel: cloneSlot(f.fuel),
        output: cloneSlot(f.output),
        burnTime: Number(f.burnTime) || 0,
        burnMax: Number(f.burnMax) || 0,
        cookTime: Number(f.cookTime) || 0,
        cookMax: (Number(f.cookMax) > 0) ? Number(f.cookMax) : Furnace.DEFAULT_COOK_MAX
      };
    },

    deserialize: function(data) {
      var f = Furnace.create();
      if (!data || typeof data !== 'object') return f;
      f.input = sanitizeSlot(data.input);
      f.fuel = sanitizeSlot(data.fuel);
      f.output = sanitizeSlot(data.output);
      f.burnTime = Math.max(0, Number(data.burnTime) || 0);
      f.burnMax = Math.max(0, Number(data.burnMax) || 0);
      f.cookTime = Math.max(0, Number(data.cookTime) || 0);
      f.cookMax = (Number(data.cookMax) > 0) ? Number(data.cookMax) : Furnace.DEFAULT_COOK_MAX;
      return f;
    }
  };

  Furnace.tick = Furnace.tickFurnace;

  // =========================================================================
  // MC.Chest (27-slot storage block entity)
  // =========================================================================
  var Chest = {
    SIZE: 27,

    create: function() {
      var slots = new Array(27);
      for (var i = 0; i < 27; i++) {
        slots[i] = null;
      }
      return {
        type: 'chest',
        slots: slots
      };
    },

    addItem: function(chest, id, count, durability, enchants, customName) {
      if (!chest || !Array.isArray(chest.slots)) return count || 0;
      return addItemToSlots(chest.slots, id, count, durability, enchants, customName);
    },

    serialize: function(chest) {
      var out = new Array(27);
      var src = (chest && Array.isArray(chest.slots)) ? chest.slots : [];
      for (var i = 0; i < 27; i++) {
        out[i] = cloneSlot(src[i]);
      }
      return {
        type: 'chest',
        slots: out
      };
    },

    deserialize: function(data) {
      var chest = Chest.create();
      if (!data || !Array.isArray(data.slots)) return chest;
      var len = data.slots.length < 27 ? data.slots.length : 27;
      for (var i = 0; i < len; i++) {
        chest.slots[i] = sanitizeSlot(data.slots[i]);
      }
      return chest;
    }
  };

  // =========================================================================
  // MC.Enchanting (Deterministic 3-tier Enchanting Table offers & application)
  // =========================================================================
  function hashSeed32(a, b, c) {
    var h = (a | 0) ^ 0x9e3779b9;
    h = Math.imul(h ^ (b | 0), 0x85ebca6b);
    h = Math.imul(h ^ (c | 0), 0xc2b2ae35);
    return (h ^ (h >>> 16)) >>> 0;
  }

  var Enchanting = {
    getEligibleEnchants: function(itemId) {
      var target = resolveEnchantTarget(itemId);
      if (!target) return [];
      var table = getEnchantTable();
      var keys = Object.keys(table);
      var list = [];
      for (var i = 0; i < keys.length; i++) {
        var def = table[keys[i]];
        if (!def || !Array.isArray(def.targets)) continue;
        if (def.targets.indexOf(target) !== -1) {
          list.push(def);
        } else if ((target === 'elytra' || target === 'fishing_rod') && def.id === 'unbreaking') {
          list.push(def);
        }
      }
      return list;
    },

    canEnchantItem: function(itemSlot) {
      if (!itemSlot || !itemSlot.id) return false;
      return Enchanting.getEligibleEnchants(itemSlot.id).length > 0;
    },

    getOffers: function(itemSlot, bookshelfPower, seed) {
      if (!itemSlot || !itemSlot.id) return [];
      var eligible = Enchanting.getEligibleEnchants(itemSlot.id);
      if (eligible.length === 0) return [];

      var power = Math.max(0, Math.min(15, Math.floor(Number(bookshelfPower) || 0)));
      var baseSeed = (seed != null && isFinite(Number(seed))) ? (Number(seed) | 0) : 1337;
      var offers = [];

      var startIdx = hashSeed32(baseSeed, itemSlot.id, 17) % eligible.length;

      for (var tier = 1; tier <= 3; tier++) {
        var r = hashSeed32(baseSeed, itemSlot.id * 31 + tier * 97, power * 13 + tier);
        var ench = eligible[(startIdx + tier - 1) % eligible.length];

        var xpCost;
        if (tier === 1) {
          xpCost = Math.max(1, Math.min(8, 1 + Math.floor(power * 0.35) + (r % 2)));
        } else if (tier === 2) {
          xpCost = Math.max(2, Math.min(18, 3 + Math.floor(power * 0.78) + (r % 3)));
        } else {
          xpCost = Math.max(4, Math.min(30, 5 + Math.floor(power * 1.55) + (r % 3)));
        }

        var maxL = ench.maxLevel || 1;
        var norm = ((tier - 1) / 2) * 0.65 + (power / 15) * 0.35;
        var level = Math.max(1, Math.min(maxL, Math.round(1 + norm * (maxL - 1))));

        offers.push({
          tier: tier,
          xpCost: xpCost,
          lapisCost: tier,
          enchantId: ench.id,
          level: level,
          label: formatEnchant(ench.id, level)
        });
      }

      return offers;
    },

    applyOffer: function(itemSlot, offer) {
      if (!itemSlot || !offer || !offer.enchantId) return itemSlot;
      return Enchanting.enchantItem(itemSlot, offer.enchantId, offer.level);
    },

    enchantItem: function(itemSlot, enchantId, level) {
      if (!itemSlot || !itemSlot.id || !enchantId) return null;
      var table = getEnchantTable();
      var key = String(enchantId).toLowerCase();
      var def = table[key];
      if (!def) return null;
      var lvl = Math.max(1, Math.min(def.maxLevel || 5, Math.floor(Number(level) || 1)));
      if (!itemSlot.enchants || typeof itemSlot.enchants !== 'object') {
        itemSlot.enchants = {};
      }
      var cur = itemSlot.enchants[key] || 0;
      itemSlot.enchants[key] = lvl > cur ? lvl : cur;
      return itemSlot;
    },

    formatLabel: formatEnchant
  };

  // =========================================================================
  // MC.Anvil (Repair, Same-Item Merge, Enchanted Book Transfer, Custom Naming)
  // =========================================================================
  function getPlankIds() {
    return [
      blockIdOf('OAK_PLANKS', 15),
      blockIdOf('BIRCH_PLANKS', 18),
      blockIdOf('SPRUCE_PLANKS', 21),
      blockIdOf('JUNGLE_PLANKS', 191),
      blockIdOf('ACACIA_PLANKS', 195),
      blockIdOf('CHERRY_PLANKS', 200),
      blockIdOf('CRIMSON_PLANKS', 204),
      blockIdOf('WARPED_PLANKS', 209)
    ];
  }

  function getRepairMaterialIds(itemId) {
    if (!itemId) return [];
    var planks = getPlankIds();
    var cobble = [blockIdOf('COBBLESTONE', 4)];
    var iron = [itemIdOf('IRON_INGOT', 102)];
    var gold = [itemIdOf('GOLD_INGOT', 103)];
    var diamond = [itemIdOf('DIAMOND', 104)];
    var leather = [itemIdOf('LEATHER', 154)];

    if (
      itemId === itemIdOf('WOOD_PICKAXE', 110) ||
      itemId === itemIdOf('WOOD_AXE', 114) ||
      itemId === itemIdOf('WOOD_SHOVEL', 118) ||
      itemId === itemIdOf('WOOD_SWORD', 122) ||
      itemId === itemIdOf('WOOD_HOE', 183) ||
      itemId === itemIdOf('SHIELD', 187)
    ) {
      return planks;
    }
    if (
      itemId === itemIdOf('STONE_PICKAXE', 111) ||
      itemId === itemIdOf('STONE_AXE', 115) ||
      itemId === itemIdOf('STONE_SHOVEL', 119) ||
      itemId === itemIdOf('STONE_SWORD', 123) ||
      itemId === itemIdOf('STONE_HOE', 184)
    ) {
      return cobble;
    }
    if (
      itemId === itemIdOf('IRON_PICKAXE', 112) ||
      itemId === itemIdOf('IRON_AXE', 116) ||
      itemId === itemIdOf('IRON_SHOVEL', 120) ||
      itemId === itemIdOf('IRON_SWORD', 124) ||
      itemId === itemIdOf('IRON_HOE', 185) ||
      itemId === itemIdOf('IRON_HELMET', 146) ||
      itemId === itemIdOf('IRON_CHESTPLATE', 147) ||
      itemId === itemIdOf('IRON_LEGGINGS', 148) ||
      itemId === itemIdOf('IRON_BOOTS', 149)
    ) {
      return iron;
    }
    if (itemId === itemIdOf('GOLD_SWORD', 182)) {
      return gold;
    }
    if (
      itemId === itemIdOf('DIAMOND_PICKAXE', 113) ||
      itemId === itemIdOf('DIAMOND_AXE', 117) ||
      itemId === itemIdOf('DIAMOND_SHOVEL', 121) ||
      itemId === itemIdOf('DIAMOND_SWORD', 125) ||
      itemId === itemIdOf('DIAMOND_HOE', 186) ||
      itemId === itemIdOf('DIAMOND_HELMET', 150) ||
      itemId === itemIdOf('DIAMOND_CHESTPLATE', 151) ||
      itemId === itemIdOf('DIAMOND_LEGGINGS', 152) ||
      itemId === itemIdOf('DIAMOND_BOOTS', 153)
    ) {
      return diamond;
    }
    if (
      itemId === itemIdOf('LEATHER_HELMET', 142) ||
      itemId === itemIdOf('LEATHER_CHESTPLATE', 143) ||
      itemId === itemIdOf('LEATHER_LEGGINGS', 144) ||
      itemId === itemIdOf('LEATHER_BOOTS', 145) ||
      itemId === getElytraId()
    ) {
      return leather;
    }

    var info = getItemInfo(itemId);
    if (info && info.name && (info.durability > 0 || isArmorId(itemId))) {
      var n = String(info.name).toLowerCase();
      if (n.indexOf('wood') === 0 || n.indexOf('shield') === 0) return planks;
      if (n.indexOf('stone') === 0) return cobble;
      if (n.indexOf('iron') === 0) return iron;
      if (n.indexOf('gold') === 0) return gold;
      if (n.indexOf('diamond') === 0) return diamond;
      if (n.indexOf('leather') === 0 || n.indexOf('elytra') === 0) return leather;
    }
    return [];
  }

  function canApplyEnchantToItem(enchantId, itemId) {
    if (!enchantId || !itemId) return false;
    var table = getEnchantTable();
    var key = String(enchantId).toLowerCase();
    var def = table[key];
    if (!def) return false;
    var bookId = itemIdOf('ENCHANTED_BOOK', 326);
    if (itemId === bookId) return true;
    var eligible = Enchanting.getEligibleEnchants(itemId);
    for (var i = 0; i < eligible.length; i++) {
      if (eligible[i] && eligible[i].id === key) return true;
    }
    return false;
  }

  function mergeEnchantsForAnvil(baseEnchants, addEnchants, targetItemId) {
    var table = getEnchantTable();
    var merged = {};
    var k;
    if (baseEnchants && typeof baseEnchants === 'object') {
      var baseKeys = Object.keys(baseEnchants);
      for (var i = 0; i < baseKeys.length; i++) {
        k = String(baseKeys[i]).toLowerCase();
        var bl = Math.floor(Number(baseEnchants[baseKeys[i]]));
        if (isFinite(bl) && bl > 0) merged[k] = bl;
      }
    }

    var changed = false;
    var cost = 0;
    if (addEnchants && typeof addEnchants === 'object') {
      var addKeys = Object.keys(addEnchants);
      for (var j = 0; j < addKeys.length; j++) {
        k = String(addKeys[j]).toLowerCase();
        var al = Math.floor(Number(addEnchants[addKeys[j]]));
        if (!isFinite(al) || al <= 0) continue;
        if (!canApplyEnchantToItem(k, targetItemId)) continue;
        var def = table[k];
        var maxLvl = (def && def.maxLevel) ? def.maxLevel : 5;
        var curLvl = merged[k] || 0;
        var nextLvl;
        if (curLvl > 0 && curLvl === al && curLvl < maxLvl) {
          nextLvl = curLvl + 1;
        } else {
          nextLvl = al > curLvl ? al : curLvl;
        }
        if (nextLvl > maxLvl) nextLvl = maxLvl;
        if (nextLvl > curLvl) {
          merged[k] = nextLvl;
          changed = true;
          cost += Math.max(1, nextLvl);
        }
      }
    }

    var finalKeys = Object.keys(merged);
    return {
      enchants: finalKeys.length > 0 ? merged : undefined,
      changed: changed,
      cost: cost
    };
  }

  var Anvil = {
    MAX_NAME_LENGTH: MAX_CUSTOM_NAME_LEN,

    sanitizeName: sanitizeCustomName,

    isRepairMaterial: function(itemId, materialId) {
      if (!itemId || !materialId) return false;
      var mats = getRepairMaterialIds(itemId);
      for (var i = 0; i < mats.length; i++) {
        if (mats[i] === materialId) return true;
      }
      return false;
    },

    computeResult: function(leftSlot, rightSlot, renameText) {
      var empty = { resultSlot: null, xpCost: 0, canApply: false };
      if (!leftSlot || !leftSlot.id || (leftSlot.count !== undefined && leftSlot.count <= 0)) {
        return empty;
      }

      var left = cloneSlot(leftSlot);
      if (!left) return empty;
      var right = (rightSlot && rightSlot.id > 0 && (rightSlot.count === undefined || rightSlot.count > 0))
        ? cloneSlot(rightSlot)
        : null;

      var result = cloneSlot(left);
      var leftMaxDur = getDefaultDurability(left.id) || left.maxDurability || 0;
      var leftDur = (left.durability !== undefined && left.durability !== null)
        ? left.durability
        : (leftMaxDur > 0 ? leftMaxDur : undefined);
      if (leftMaxDur > 0 && leftDur !== undefined) {
        result.durability = leftDur;
      }

      var info = getItemInfo(left.id);
      var defaultName = (info && info.name) ? String(info.name) : '';
      var currentCustomName = sanitizeCustomName(left.customName) || '';
      var isRename = false;
      var nextCustomName = currentCustomName;

      if (typeof renameText === 'string') {
        var cleaned = sanitizeCustomName(renameText) || '';
        if (cleaned === '' || (defaultName && cleaned === defaultName)) {
          if (currentCustomName !== '') {
            isRename = true;
            nextCustomName = '';
          }
        } else if (cleaned !== currentCustomName) {
          isRename = true;
          nextCustomName = cleaned;
        }
      }

      var bookId = itemIdOf('ENCHANTED_BOOK', 326);
      var xpCost = 0;
      var rightApplied = false;

      if (right) {
        if (right.id === bookId) {
          var bookEnch = sanitizeEnchants(right.enchants);
          if (!bookEnch) return empty;
          var bookMerge = mergeEnchantsForAnvil(result.enchants, bookEnch, left.id);
          if (!bookMerge.changed) return empty;
          result.enchants = bookMerge.enchants;
          xpCost += Math.max(1, bookMerge.cost);
          rightApplied = true;
        } else if (right.id === left.id) {
          var didRepair = false;
          if (leftMaxDur > 0 && leftDur !== undefined && leftDur < leftMaxDur) {
            var rightDur = (right.durability !== undefined && right.durability !== null)
              ? right.durability
              : leftMaxDur;
            var bonus = Math.floor(leftMaxDur * 0.12);
            var combinedDur = Math.min(leftMaxDur, leftDur + rightDur + bonus);
            if (combinedDur > leftDur) {
              result.durability = combinedDur;
              didRepair = true;
              xpCost += 2;
            }
          }

          var sameMerge = mergeEnchantsForAnvil(result.enchants, right.enchants, left.id);
          if (sameMerge.changed) {
            result.enchants = sameMerge.enchants;
            xpCost += Math.max(1, sameMerge.cost);
          }

          if (!didRepair && !sameMerge.changed) {
            return empty;
          }
          rightApplied = true;
        } else if (Anvil.isRepairMaterial(left.id, right.id)) {
          if (leftMaxDur <= 0 || leftDur === undefined || leftDur >= leftMaxDur) {
            return empty;
          }
          var repairAmount = Math.max(1, Math.ceil(leftMaxDur * 0.25));
          result.durability = Math.min(leftMaxDur, leftDur + repairAmount);
          xpCost += 2;
          rightApplied = true;
        } else {
          return empty;
        }
      }

      if (!rightApplied && !isRename) {
        return empty;
      }

      if (isRename) {
        if (nextCustomName) {
          result.customName = nextCustomName;
        } else {
          delete result.customName;
        }
        xpCost += 1;
      }

      if (result.enchants && Object.keys(result.enchants).length === 0) {
        delete result.enchants;
      }

      xpCost = Math.max(1, Math.min(15, Math.round(xpCost)));

      return {
        resultSlot: result,
        xpCost: xpCost,
        canApply: true
      };
    }
  };

  // =========================================================================
  // MC.Brewing (Brewing Stand recipes, ingredient/bottle validation & ticking)
  // =========================================================================
  function getBrewingRecipes() {
    var WATER_BOTTLE = itemIdOf('WATER_BOTTLE', 309);
    var POTION_AWKWARD = itemIdOf('POTION_AWKWARD', 310);
    var POTION_SWIFTNESS = itemIdOf('POTION_SWIFTNESS', 311);
    var POTION_HEALING = itemIdOf('POTION_HEALING', 312);
    var POTION_STRENGTH = itemIdOf('POTION_STRENGTH', 313);
    var POTION_FIRE_RES = itemIdOf('POTION_FIRE_RES', 314);
    var POTION_NIGHT_VISION = itemIdOf('POTION_NIGHT_VISION', 315);
    var POTION_INVISIBILITY = itemIdOf('POTION_INVISIBILITY', 316);
    var POTION_HARMING = itemIdOf('POTION_HARMING', 317);
    var POTION_REGEN = itemIdOf('POTION_REGEN', 318);

    var NETHER_WART_ITEM = itemIdOf('NETHER_WART_ITEM', 300);
    var SUGAR = itemIdOf('SUGAR', 304);
    var GLISTERING_MELON = itemIdOf('GLISTERING_MELON', 303);
    var BLAZE_POWDER = itemIdOf('BLAZE_POWDER', 170);
    var MAGMA_CREAM = itemIdOf('MAGMA_CREAM', 173);
    var GOLDEN_CARROT = itemIdOf('GOLDEN_CARROT', 305);
    var GHAST_TEAR = itemIdOf('GHAST_TEAR', 172);
    var FERMENTED_SPIDER_EYE = itemIdOf('FERMENTED_SPIDER_EYE', 307);
    var SPIDER_EYE = itemIdOf('SPIDER_EYE', 306);

    return [
      { bottle: WATER_BOTTLE, ingredient: NETHER_WART_ITEM, output: POTION_AWKWARD },
      { bottle: POTION_AWKWARD, ingredient: SUGAR, output: POTION_SWIFTNESS },
      { bottle: POTION_AWKWARD, ingredient: GLISTERING_MELON, output: POTION_HEALING },
      { bottle: POTION_AWKWARD, ingredient: BLAZE_POWDER, output: POTION_STRENGTH },
      { bottle: POTION_AWKWARD, ingredient: MAGMA_CREAM, output: POTION_FIRE_RES },
      { bottle: POTION_AWKWARD, ingredient: GOLDEN_CARROT, output: POTION_NIGHT_VISION },
      { bottle: POTION_AWKWARD, ingredient: GHAST_TEAR, output: POTION_REGEN },
      { bottle: POTION_NIGHT_VISION, ingredient: FERMENTED_SPIDER_EYE, output: POTION_INVISIBILITY },
      { bottle: POTION_HEALING, ingredient: FERMENTED_SPIDER_EYE, output: POTION_HARMING },
      { bottle: POTION_AWKWARD, ingredient: SPIDER_EYE, output: POTION_HARMING }
    ];
  }

  var Brewing = {
    BREW_TIME: 10.0,
    FUEL_CHARGES_PER_POWDER: 20,

    create: function() {
      return {
        type: 'brewing',
        ingredient: null,
        bottles: [null, null, null],
        fuel: null,
        fuelCharges: 0,
        progress: 0
      };
    },

    getOutput: function(bottleId, ingredientId) {
      if (!bottleId || !ingredientId) return null;
      var recipes = getBrewingRecipes();
      for (var i = 0; i < recipes.length; i++) {
        if (recipes[i].bottle === bottleId && recipes[i].ingredient === ingredientId) {
          return recipes[i].output;
        }
      }
      if (Array.isArray(MC.BREW_RECIPES)) {
        for (var j = 0; j < MC.BREW_RECIPES.length; j++) {
          var r = MC.BREW_RECIPES[j];
          if (r && (r.bottle === bottleId || r.input === bottleId) && r.ingredient === ingredientId) {
            return r.output || r.result || null;
          }
        }
      }
      return null;
    },

    isValidIngredient: function(id) {
      if (!id) return false;
      var recipes = getBrewingRecipes();
      for (var i = 0; i < recipes.length; i++) {
        if (recipes[i].ingredient === id) return true;
      }
      if (Array.isArray(MC.BREW_RECIPES)) {
        for (var j = 0; j < MC.BREW_RECIPES.length; j++) {
          if (MC.BREW_RECIPES[j] && MC.BREW_RECIPES[j].ingredient === id) return true;
        }
      }
      return false;
    },

    isValidBottle: function(id) {
      if (!id) return false;
      var waterBottle = itemIdOf('WATER_BOTTLE', 309);
      if (id === waterBottle) return true;
      if (
        id === itemIdOf('POTION_AWKWARD', 310) ||
        id === itemIdOf('POTION_SWIFTNESS', 311) ||
        id === itemIdOf('POTION_HEALING', 312) ||
        id === itemIdOf('POTION_STRENGTH', 313) ||
        id === itemIdOf('POTION_FIRE_RES', 314) ||
        id === itemIdOf('POTION_NIGHT_VISION', 315) ||
        id === itemIdOf('POTION_INVISIBILITY', 316) ||
        id === itemIdOf('POTION_HARMING', 317) ||
        id === itemIdOf('POTION_REGEN', 318)
      ) {
        return true;
      }
      var info = getItemInfo(id);
      return !!(info && info.potion);
    },

    isFuel: function(id) {
      return !!id && id === itemIdOf('BLAZE_POWDER', 170);
    },

    canBrew: function(stand) {
      if (!stand || !stand.ingredient || !stand.ingredient.id || stand.ingredient.count <= 0) {
        return false;
      }
      if (!Array.isArray(stand.bottles)) return false;
      for (var i = 0; i < 3; i++) {
        var b = stand.bottles[i];
        if (b && b.id && b.count > 0 && Brewing.getOutput(b.id, stand.ingredient.id)) {
          return true;
        }
      }
      return false;
    },

    getBottleMask: function(stand) {
      if (!stand || !Array.isArray(stand.bottles)) return 0;
      var mask = 0;
      for (var i = 0; i < 3; i++) {
        if (stand.bottles[i] && stand.bottles[i].id && stand.bottles[i].count > 0) {
          mask |= (1 << i);
        }
      }
      return mask;
    },

    tickBrewing: function(stand, dt) {
      if (!stand) return { brewed: false, bottleMask: 0 };
      var delta = Number(dt);
      if (!isFinite(delta) || delta < 0) delta = 0;

      if (!Array.isArray(stand.bottles)) {
        stand.bottles = [null, null, null];
      }

      var hasRecipe = Brewing.canBrew(stand);
      if (hasRecipe && stand.fuelCharges <= 0 && stand.fuel && Brewing.isFuel(stand.fuel.id) && stand.fuel.count > 0) {
        stand.fuelCharges = Brewing.FUEL_CHARGES_PER_POWDER;
        stand.fuel.count -= 1;
        if (stand.fuel.count <= 0) stand.fuel = null;
      }

      var brewed = false;
      if (hasRecipe && stand.fuelCharges > 0) {
        stand.progress = (Number(stand.progress) || 0) + delta;
        if (stand.progress >= Brewing.BREW_TIME) {
          var ingId = stand.ingredient.id;
          for (var i = 0; i < 3; i++) {
            var b = stand.bottles[i];
            if (b && b.id && b.count > 0) {
              var outId = Brewing.getOutput(b.id, ingId);
              if (outId) {
                stand.bottles[i] = makeSlot(outId, 1);
                brewed = true;
              }
            }
          }
          if (brewed) {
            stand.ingredient.count -= 1;
            if (stand.ingredient.count <= 0) stand.ingredient = null;
            stand.fuelCharges = Math.max(0, (Number(stand.fuelCharges) || 0) - 1);
          }
          stand.progress = 0;
        }
      } else {
        stand.progress = 0;
      }

      return {
        brewed: brewed,
        bottleMask: Brewing.getBottleMask(stand)
      };
    },

    serialize: function(stand) {
      if (!stand) return Brewing.create();
      var bottlesOut = [null, null, null];
      var src = Array.isArray(stand.bottles) ? stand.bottles : [];
      for (var i = 0; i < 3; i++) {
        bottlesOut[i] = cloneSlot(src[i]);
      }
      return {
        type: 'brewing',
        ingredient: cloneSlot(stand.ingredient),
        bottles: bottlesOut,
        fuel: cloneSlot(stand.fuel),
        fuelCharges: Math.max(0, Math.floor(Number(stand.fuelCharges) || 0)),
        progress: Math.max(0, Number(stand.progress) || 0)
      };
    },

    deserialize: function(data) {
      var stand = Brewing.create();
      if (!data || typeof data !== 'object') return stand;
      stand.ingredient = sanitizeSlot(data.ingredient);
      stand.fuel = sanitizeSlot(data.fuel);
      if (Array.isArray(data.bottles)) {
        for (var i = 0; i < 3; i++) {
          stand.bottles[i] = sanitizeSlot(data.bottles[i]);
        }
      }
      stand.fuelCharges = Math.max(0, Math.floor(Number(data.fuelCharges) || 0));
      stand.progress = Math.max(0, Number(data.progress) || 0);
      return stand;
    }
  };

  Inventory.isBlock = isBlockId;
  Inventory.isArmor = isArmorId;
  Inventory.getArmorSlot = getArmorSlotIndex;
  Inventory.makeSlot = makeSlot;
  Inventory.cloneSlot = cloneSlot;
  Inventory.sanitizeSlot = sanitizeSlot;
  Inventory.splitSlot = splitSlotObject;

  MC.Inventory = Inventory;
  MC.Crafting = Crafting;
  MC.Furnace = Furnace;
  MC.Chest = Chest;
  MC.Enchanting = Enchanting;
  MC.Anvil = Anvil;
  MC.Brewing = Brewing;
})(typeof window !== 'undefined' ? (window.MC = window.MC || {}) : (globalThis.MC = globalThis.MC || {}));
