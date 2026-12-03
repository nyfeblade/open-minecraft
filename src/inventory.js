(function(MC) {
  'use strict';

  var DEFAULT_STACK_SIZE = 64;

  var DEFAULT_FUEL_TIMES = {
    141: 100, // LAVA_BUCKET
    101: 80, // COAL
    14: 15,  // OAK_LOG
    17: 15,  // BIRCH_LOG
    20: 15,  // SPRUCE_LOG
    15: 15,  // OAK_PLANKS
    18: 15,  // BIRCH_PLANKS
    21: 15,  // SPRUCE_PLANKS
    28: 15,  // CRAFTING_TABLE
    31: 15,  // CHEST
    41: 15,  // LADDER
    47: 15,  // OAK_DOOR_CLOSED
    49: 15,  // OAK_FENCE
    50: 8,   // OAK_SLAB
    100: 5,  // STICK
    110: 10, // WOOD_PICKAXE
    114: 10, // WOOD_AXE
    118: 10, // WOOD_SHOVEL
    122: 10  // WOOD_SWORD
  };

  function getItemInfo(id) {
    if (!id) return null;
    if (MC.Registry && typeof MC.Registry.getItemInfo === 'function') {
      return MC.Registry.getItemInfo(id) || null;
    }
    return null;
  }

  function getMaxStack(id) {
    var info = getItemInfo(id);
    if (info && typeof info.maxStack === 'number' && info.maxStack > 0) {
      return info.maxStack;
    }
    return DEFAULT_STACK_SIZE;
  }

  function getDefaultDurability(id) {
    var info = getItemInfo(id);
    if (info && typeof info.durability === 'number' && info.durability > 0) {
      return info.durability;
    }
    return undefined;
  }

  function makeSlot(id, count, durability) {
    var slot = { id: id, count: count };
    var dur = durability !== undefined ? durability : getDefaultDurability(id);
    if (dur !== undefined && dur !== null) {
      slot.durability = dur;
    }
    return slot;
  }

  function cloneSlot(slot) {
    if (!slot || !slot.id || slot.count <= 0) return null;
    var copy = { id: slot.id, count: slot.count };
    if (slot.durability !== undefined && slot.durability !== null) {
      copy.durability = slot.durability;
    }
    return copy;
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

  function addItemToSlots(slots, id, count, durability) {
    if (!id || id <= 0) return 0;
    var remaining = count === undefined ? 1 : Math.floor(count);
    if (!isFinite(remaining) || remaining <= 0) return 0;

    var maxStack = getMaxStack(id);
    var i, slot, space, add;

    if (maxStack > 1) {
      for (i = 0; i < slots.length && remaining > 0; i++) {
        slot = slots[i];
        if (slot && slot.id === id && slot.count < maxStack) {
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
        slots[i] = makeSlot(id, add, durability);
        remaining -= add;
      }
    }

    return remaining;
  }

  function canAddItemToSlots(slots, id, count) {
    if (!id || id <= 0) return false;
    var remaining = count === undefined ? 1 : Math.floor(count);
    if (!isFinite(remaining) || remaining <= 0) return true;

    var maxStack = getMaxStack(id);
    var i, slot;

    if (maxStack > 1) {
      for (i = 0; i < slots.length && remaining > 0; i++) {
        slot = slots[i];
        if (slot && slot.id === id && slot.count < maxStack) {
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

  function isArmorId(id) {
    if (!id) return false;
    if (MC.Registry && typeof MC.Registry.isArmor === 'function') {
      return !!MC.Registry.isArmor(id);
    }
    var info = getItemInfo(id);
    return !!(info && typeof info.armorSlot === 'number' && info.armorSlot >= 0 && info.armorSlot <= 3);
  }

  function getArmorSlotIndex(id) {
    if (!id) return -1;
    if (MC.Registry && typeof MC.Registry.getArmorSlot === 'function') {
      return MC.Registry.getArmorSlot(id);
    }
    var info = getItemInfo(id);
    if (info && typeof info.armorSlot === 'number' && info.armorSlot >= 0 && info.armorSlot <= 3) {
      return info.armorSlot;
    }
    return -1;
  }

  function getArmorDefenseValue(id) {
    if (!id) return 0;
    if (MC.Registry && typeof MC.Registry.getArmorDefense === 'function') {
      return MC.Registry.getArmorDefense(id) || 0;
    }
    var info = getItemInfo(id);
    return (info && typeof info.defense === 'number' && info.defense > 0) ? info.defense : 0;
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
    this.selectedSlot = 0;
    this.dirty = true;
  }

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

  Inventory.prototype.clear = function() {
    for (var i = 0; i < this.size; i++) {
      this.slots[i] = null;
    }
    for (var a = 0; a < 4; a++) {
      this.armor[a] = null;
    }
    this.dirty = true;
  };

  Inventory.prototype.canAddItem = function(id, count) {
    return canAddItemToSlots(this.slots, id, count);
  };

  Inventory.prototype.addItem = function(id, count, durability) {
    var leftover = addItemToSlots(this.slots, id, count, durability);
    this.dirty = true;
    return leftover;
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

    slot.durability -= dmg;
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
      this.armor[armorSlot] = makeSlot(slot.id, 1, slot.durability);
      slot.count -= 1;
    } else {
      this.armor[armorSlot] = slot;
      this.slots[invIndex] = prevArmor;
    }
    this.dirty = true;
    return true;
  };

  Inventory.prototype.equipArmor = Inventory.prototype.equipArmorFromSlot;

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
      piece.durability -= wear;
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
      armor: armorOut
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
      } else {
        this.selectedSlot = 0;
      }
      srcSlots = Array.isArray(data.slots) ? data.slots : null;
      srcArmor = Array.isArray(data.armor) ? data.armor : null;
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
        // Skip redundant mirrored-pattern variants in the recipe book when base recipe is already listed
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

      // Simulate post-removal capacity so crafting works even when freeing a slot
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
  // MC.Furnace (Smelting state + tickFurnace)
  // =========================================================================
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
          var fuelTime = Furnace.getFuelTime(f.fuel.id);
          if (fuelTime > 0) {
            f.burnTime = fuelTime;
            f.burnMax = fuelTime;
            f.fuel.count -= 1;
            if (f.fuel.count <= 0) {
              f.fuel = null;
            }
          }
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
              var nextFuel = Furnace.getFuelTime(f.fuel.id);
              if (nextFuel > 0) {
                f.burnTime = nextFuel;
                f.burnMax = nextFuel;
                f.fuel.count -= 1;
                if (f.fuel.count <= 0) f.fuel = null;
              }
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

    addItem: function(chest, id, count, durability) {
      if (!chest || !Array.isArray(chest.slots)) return count || 0;
      return addItemToSlots(chest.slots, id, count, durability);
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

  MC.Inventory = Inventory;
  MC.Crafting = Crafting;
  MC.Furnace = Furnace;
  MC.Chest = Chest;
})(window.MC = window.MC || {});
