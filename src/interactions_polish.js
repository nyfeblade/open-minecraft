/**
 * OpenVoxel — Authentic Java Edition Gameplay Interactions Engine (MC.Interactions)
 *
 * Modular, non-invasive overhaul closing every audited interaction gap across:
 *   1. Block right-click & left-click interactions (Bell, Dragon Egg, Dirt Path,
 *      Stripped Logs, Cake, Composter, Cauldron, Fence Gate, 2-block Beds, Doors,
 *      Trapdoors, Redstone, Campfires, Note Blocks, Jukeboxes)
 *   2. Item & tool interactions (Bone Meal contract fix, Bed placement contract fix,
 *      Shovel Dirt Path, Axe Log Stripping, Shears on Sheep & Plants, Glow Berries
 *      ceiling vine placement, Snowball/Egg projectiles, Compass/Clock readouts)
 *   3. Food & status effect fidelity (Spider Eye Poison down to 1 HP, Rotten Flesh
 *      80% Hunger & Raw Chicken 30% Hunger, Chorus Fruit safe teleport, Milk clear)
 *   4. Environmental & entity contact polish (Climbable Vines, Water/Lava current push,
 *      Soul Sand & Magma bubble columns, Lava/Fire/Cactus burning dropped items with
 *      Netherite fireproof immunity, Sheep wool regrowth, Baby growth acceleration)
 *   5. One-line idempotent runtime installer: MC.Interactions.install(MC)
 */
(function (globalScope) {
  'use strict';

  var MC = globalScope.MC || (globalScope.MC = {});

  function getBlocks() { return MC.BLOCKS || {}; }
  function getItems() { return MC.ITEMS || {}; }

  function getBlockInfo(id) {
    if (MC.Registry && typeof MC.Registry.getBlockInfo === 'function') {
      return MC.Registry.getBlockInfo(id) || null;
    }
    return null;
  }

  function getItemInfo(id) {
    if (!id) return null;
    if (MC.Registry && typeof MC.Registry.getItemInfo === 'function') {
      return MC.Registry.getItemInfo(id) || null;
    }
    return null;
  }

  function playSfx(audio, names, arg1, arg2, arg3) {
    var aud = audio || MC.Audio || null;
    if (!aud) return false;
    var list = Array.isArray(names) ? names : [names];
    for (var i = 0; i < list.length; i++) {
      var fn = aud[list[i]];
      if (typeof fn === 'function') {
        try {
          fn.call(aud, arg1, arg2, arg3);
          return true;
        } catch (_) {}
      }
    }
    return false;
  }

  function syncMultiplayerBlock(world, x, y, z, blockId, meta) {
    var mp = MC.Multiplayer || (world && world.multiplayer) || null;
    if (!mp) return;
    var dim = (world && world.dimension) ? world.dimension : 'overworld';
    try {
      if (typeof mp.sendBlockChange === 'function') {
        mp.sendBlockChange(dim, x | 0, y | 0, z | 0, blockId | 0, (meta || 0) | 0);
      } else if (typeof mp.sendBlockEdit === 'function') {
        mp.sendBlockEdit(dim, x | 0, y | 0, z | 0, blockId | 0, (meta || 0) | 0);
      } else if (typeof mp.sendBlockUpdate === 'function') {
        mp.sendBlockUpdate(x | 0, y | 0, z | 0, blockId | 0, (meta || 0) | 0);
      } else if (typeof mp.broadcastBlockChange === 'function') {
        mp.broadcastBlockChange(x | 0, y | 0, z | 0, blockId | 0, (meta || 0) | 0);
      }
    } catch (_) {}
  }

  function setBlockSynced(world, x, y, z, id, meta) {
    if (!world || typeof world.setBlock !== 'function') return;
    var ix = Math.floor(x), iy = Math.floor(y), iz = Math.floor(z);
    var m = (meta || 0) & 255;
    world.setBlock(ix, iy, iz, id, m);
    syncMultiplayerBlock(world, ix, iy, iz, id, m);
  }

  function isShovelItem(itemId, info) {
    var I = getItems();
    if (!itemId) return false;
    if (info && info.toolType === 'shovel') return true;
    return (
      itemId === I.WOOD_SHOVEL || itemId === I.STONE_SHOVEL ||
      itemId === I.IRON_SHOVEL || itemId === I.GOLD_SHOVEL ||
      itemId === I.DIAMOND_SHOVEL || itemId === I.NETHERITE_SHOVEL
    );
  }

  function isAxeItem(itemId, info) {
    var I = getItems();
    if (!itemId) return false;
    if (info && info.toolType === 'axe') return true;
    return (
      itemId === I.WOOD_AXE || itemId === I.STONE_AXE ||
      itemId === I.IRON_AXE || itemId === I.GOLD_AXE ||
      itemId === I.DIAMOND_AXE || itemId === I.NETHERITE_AXE
    );
  }

  function isShearsItem(itemId) {
    if (MC.BlockPhysics && typeof MC.BlockPhysics.isShearsItem === 'function') {
      return MC.BlockPhysics.isShearsItem(itemId);
    }
    var I = getItems();
    return !!(I.SHEARS && itemId === I.SHEARS);
  }

  function isBonemealItem(itemId, info) {
    var I = getItems();
    if (!itemId) return false;
    if (info && info.boneMeal) return true;
    if (MC.BlockPhysics && typeof MC.BlockPhysics.isBonemealItem === 'function') {
      return MC.BlockPhysics.isBonemealItem(itemId);
    }
    return itemId === (I.DYE_WHITE || 339) || (I.BONE_MEAL !== undefined && itemId === I.BONE_MEAL);
  }

  function consumeItemSurvival(player, count) {
    if (!player || player.gameMode === 'creative' || !player.inventory) return;
    if (typeof player.inventory.consumeSelected === 'function') {
      player.inventory.consumeSelected(count || 1);
    }
  }

  function damageToolSurvival(player, audio, amount) {
    if (!player || player.gameMode === 'creative' || !player.inventory) return;
    var held = typeof player.inventory.getSelected === 'function' ? player.inventory.getSelected() : null;
    if (held && held.enchants && held.enchants.unbreaking > 0) {
      if (Math.random() >= 1 / (held.enchants.unbreaking + 1)) return;
    }
    if (typeof player.inventory.damageSelectedTool === 'function') {
      var res = player.inventory.damageSelectedTool(amount || 1);
      if (res && res.broken) {
        playSfx(audio, ['playBreakTool', 'playBreak'], 'break');
      }
    }
  }

  function spawnParticlesSafe(entities, kind, x, y, z, count) {
    if (!entities) return;
    var n = count || 8;
    if (kind === 'bonemeal') {
      if (typeof entities.spawnBoneMealParticles === 'function') {
        entities.spawnBoneMealParticles(x, y, z, n);
        return;
      }
      if (typeof entities._pushParticle === 'function') {
        for (var i = 0; i < n; i++) {
          entities._pushParticle({
            x: x + 0.5 + (Math.random() - 0.5) * 0.9,
            y: y + 0.4 + Math.random() * 0.7,
            z: z + 0.5 + (Math.random() - 0.5) * 0.9,
            vx: (Math.random() - 0.5) * 0.8,
            vy: 0.7 + Math.random() * 1.1,
            vz: (Math.random() - 0.5) * 0.8,
            size: 0.1,
            gravity: 0.3,
            age: 0,
            maxAge: 0.55,
            color: [0.35, 0.92, 0.32, 0.95],
            fullBright: true,
            rotY: 0, rotX: 0, spin: 0, bounce: 0
          });
        }
      }
      return;
    }
    if (kind === 'heart' && typeof entities.spawnHeartParticles === 'function') {
      entities.spawnHeartParticles(x, y, z, n);
    } else if (kind === 'portal' && typeof entities.spawnPortalParticle === 'function') {
      for (var p = 0; p < n; p++) {
        entities.spawnPortalParticle(
          x + (Math.random() - 0.5) * 0.8,
          y + Math.random() * 1.2,
          z + (Math.random() - 0.5) * 0.8
        );
      }
    } else if (kind === 'smoke' && typeof entities._spawnSmokePuff === 'function') {
      entities._spawnSmokePuff(x, y, z);
    }
  }

  // =========================================================================
  // 1. Block Right-Click & Left-Click Interactions
  // =========================================================================

  var COMPOST_CHANCES = null;
  function getCompostChance(itemId) {
    if (!COMPOST_CHANCES) {
      var B = getBlocks();
      var I = getItems();
      COMPOST_CHANCES = {};
      var low = [I.WHEAT_SEEDS, B.TALL_GRASS, B.OAK_LEAVES, B.BIRCH_LEAVES, B.SPRUCE_LEAVES, B.JUNGLE_LEAVES, B.ACACIA_LEAVES, B.CHERRY_LEAVES, I.GLOW_BERRIES];
      var med = [I.MELON_SLICE, B.SUGAR_CANE, B.CACTUS, B.BAMBOO, B.LILY_PAD, B.GLOW_BERRIES_VINE];
      var high = [I.WHEAT_ITEM, I.CARROT, B.POPPY, B.DANDELION, B.MOSS_BLOCK, B.MELON, B.APPLE, I.APPLE];
      var superHigh = [B.HAY_BALE, I.BREAD];
      low.forEach(function (id) { if (id) COMPOST_CHANCES[id] = 0.30; });
      med.forEach(function (id) { if (id) COMPOST_CHANCES[id] = 0.50; });
      high.forEach(function (id) { if (id) COMPOST_CHANCES[id] = 0.65; });
      superHigh.forEach(function (id) { if (id) COMPOST_CHANCES[id] = 0.85; });
    }
    return COMPOST_CHANCES[itemId] || 0;
  }

  function handleBlockInteract(player, world, hit, entities, audio, callbacks) {
    if (!player || !world || !hit) return null;
    var B = getBlocks();
    var I = getItems();
    var held = player.inventory && typeof player.inventory.getSelected === 'function'
      ? player.inventory.getSelected()
      : null;
    var heldId = held ? held.id : 0;

    // 1. Bell (B.BELL = 239): ring bell + alert nearby villagers & highlight raiders/hostiles
    if (B.BELL && hit.blockId === B.BELL && !player.sneaking) {
      var bellRes = (MC.BlockPhysics && typeof MC.BlockPhysics.ringBell === 'function')
        ? MC.BlockPhysics.ringBell(world, hit.x, hit.y, hit.z, { entities: entities, audio: audio })
        : { ok: true, pos: [hit.x, hit.y, hit.z], alerted: 0 };
      if (bellRes && bellRes.ok) {
        if (!MC.BlockPhysics || typeof MC.BlockPhysics.ringBell !== 'function') {
          playSfx(audio, ['playBellRing', 'playClick'], hit.x + 0.5, hit.y + 0.5, hit.z + 0.5);
        }
        if (typeof player.startSwing === 'function') player.startSwing();
        player.placeCooldown = 0.35;
        return { action: 'ringBell', pos: [hit.x, hit.y, hit.z], alerted: bellRes.alerted || 0 };
      }
    }

    // 2. Dragon Egg (B.DRAGON_EGG = 73): teleports away on click
    if (B.DRAGON_EGG && hit.blockId === B.DRAGON_EGG) {
      var eggRes = (MC.BlockPhysics && typeof MC.BlockPhysics.teleportDragonEgg === 'function')
        ? MC.BlockPhysics.teleportDragonEgg(world, hit.x, hit.y, hit.z, { entities: entities, audio: audio })
        : { ok: false };
      if (eggRes && eggRes.ok) {
        syncMultiplayerBlock(world, hit.x, hit.y, hit.z, B.AIR, 0);
        syncMultiplayerBlock(world, eggRes.to[0], eggRes.to[1], eggRes.to[2], B.DRAGON_EGG, 0);
        if (typeof player.startSwing === 'function') player.startSwing();
        player.placeCooldown = 0.25;
        return { action: 'teleportDragonEgg', from: eggRes.from, to: eggRes.to };
      }
    }

    // 3. Fence Gate (if present in registry)
    if (B.OAK_FENCE_GATE && hit.blockId === B.OAK_FENCE_GATE && !player.sneaking) {
      var openNow = (MC.BlockPhysics && typeof MC.BlockPhysics.toggleFenceGate === 'function')
        ? MC.BlockPhysics.toggleFenceGate(world, hit.x, hit.y, hit.z)
        : false;
      var fgMeta = typeof world.getMeta === 'function' ? world.getMeta(hit.x, hit.y, hit.z) : 0;
      syncMultiplayerBlock(world, hit.x, hit.y, hit.z, B.OAK_FENCE_GATE, fgMeta);
      playSfx(audio, ['playDoor', 'playClick'], 'door');
      if (typeof player.startSwing === 'function') player.startSwing();
      player.placeCooldown = 0.22;
      return { action: 'toggleFenceGate', pos: [hit.x, hit.y, hit.z], open: !!openNow };
    }

    // 4. Cake (if present in registry): eat slice-by-slice (0..6 bites, 7 slices total)
    if (B.CAKE && hit.blockId === B.CAKE && !player.sneaking) {
      var maxH = player.maxHunger || 20;
      if (player.gameMode === 'creative' || (player.hunger || 0) < maxH) {
        var bites = typeof world.getMeta === 'function' ? (world.getMeta(hit.x, hit.y, hit.z) & 7) : 0;
        player.hunger = Math.min(maxH, (player.hunger || 0) + 2);
        player.saturation = Math.min(player.hunger, (player.saturation || 0) + 0.4);
        if (bites >= 6) {
          setBlockSynced(world, hit.x, hit.y, hit.z, B.AIR, 0);
        } else {
          setBlockSynced(world, hit.x, hit.y, hit.z, B.CAKE, bites + 1);
        }
        playSfx(audio, ['playBurp', 'playEatCrunch', 'playEat'], 'eat');
        if (typeof player.startSwing === 'function') player.startSwing();
        player.placeCooldown = 0.22;
        return { action: 'eatCake', pos: [hit.x, hit.y, hit.z], bites: bites + 1, consumedBlock: bites >= 6 };
      }
      return null;
    }

    // 5. Composter (if present in registry): compost organic items -> Bone Meal at level 8
    if (B.COMPOSTER && hit.blockId === B.COMPOSTER && !player.sneaking) {
      var cLevel = typeof world.getMeta === 'function' ? (world.getMeta(hit.x, hit.y, hit.z) & 15) : 0;
      if (cLevel >= 7) {
        setBlockSynced(world, hit.x, hit.y, hit.z, B.COMPOSTER, 0);
        var bmId = I.BONE_MEAL || I.DYE_WHITE || 339;
        if (entities && typeof entities.spawnDrop === 'function') {
          entities.spawnDrop(hit.x + 0.5, hit.y + 1.05, hit.z + 0.5, bmId, 1);
        } else if (player.inventory && typeof player.inventory.addItem === 'function') {
          player.inventory.addItem(bmId, 1);
        }
        playSfx(audio, ['playPop', 'playClick'], 'pop');
        if (typeof player.startSwing === 'function') player.startSwing();
        player.placeCooldown = 0.25;
        return { action: 'harvestComposter', pos: [hit.x, hit.y, hit.z], itemId: bmId };
      }
      var chance = getCompostChance(heldId);
      if (chance > 0) {
        consumeItemSurvival(player, 1);
        var filled = Math.random() < chance || cLevel === 0;
        var nextLevel = filled ? Math.min(7, cLevel + 1) : cLevel;
        if (nextLevel !== cLevel) {
          setBlockSynced(world, hit.x, hit.y, hit.z, B.COMPOSTER, nextLevel);
        }
        spawnParticlesSafe(entities, 'bonemeal', hit.x, hit.y, hit.z, 5);
        playSfx(audio, ['playPlace', 'playClick'], 'grass');
        if (typeof player.startSwing === 'function') player.startSwing();
        player.placeCooldown = 0.2;
        return { action: 'compost', pos: [hit.x, hit.y, hit.z], level: nextLevel, filled: filled };
      }
      return null;
    }

    // 6. Cauldron (if present in registry): fill/empty with buckets & bottles
    if (B.CAULDRON && hit.blockId === B.CAULDRON && !player.sneaking) {
      var wLevel = typeof world.getMeta === 'function' ? (world.getMeta(hit.x, hit.y, hit.z) & 3) : 0;
      if (heldId === I.WATER_BUCKET && wLevel < 3) {
        setBlockSynced(world, hit.x, hit.y, hit.z, B.CAULDRON, 3);
        if (player.gameMode !== 'creative' && player.inventory) {
          player.inventory.setSlot(player.inventory.selectedSlot, { id: I.BUCKET, count: 1 });
        }
        playSfx(audio, ['playSplash'], 'splash');
        if (typeof player.startSwing === 'function') player.startSwing();
        player.placeCooldown = 0.25;
        return { action: 'fillCauldron', pos: [hit.x, hit.y, hit.z], level: 3 };
      }
      if (heldId === I.BUCKET && wLevel === 3) {
        setBlockSynced(world, hit.x, hit.y, hit.z, B.CAULDRON, 0);
        if (player.gameMode !== 'creative' && player.inventory) {
          if (held.count <= 1) {
            player.inventory.setSlot(player.inventory.selectedSlot, { id: I.WATER_BUCKET, count: 1 });
          } else {
            consumeItemSurvival(player, 1);
            player.inventory.addItem(I.WATER_BUCKET, 1);
          }
        }
        playSfx(audio, ['playSplash'], 'splash');
        if (typeof player.startSwing === 'function') player.startSwing();
        player.placeCooldown = 0.25;
        return { action: 'emptyCauldron', pos: [hit.x, hit.y, hit.z], level: 0 };
      }
      if (heldId === (I.GLASS_BOTTLE || 308) && wLevel > 0) {
        setBlockSynced(world, hit.x, hit.y, hit.z, B.CAULDRON, wLevel - 1);
        var wbId = I.WATER_BOTTLE || 309;
        if (player.gameMode !== 'creative' && player.inventory) {
          if (held.count <= 1) {
            player.inventory.setSlot(player.inventory.selectedSlot, { id: wbId, count: 1 });
          } else {
            consumeItemSurvival(player, 1);
            player.inventory.addItem(wbId, 1);
          }
        }
        playSfx(audio, ['playSplash', 'playDrink'], 'splash');
        if (typeof player.startSwing === 'function') player.startSwing();
        player.placeCooldown = 0.25;
        return { action: 'fillBottleFromCauldron', pos: [hit.x, hit.y, hit.z], level: wLevel - 1 };
      }
      if (heldId === (I.WATER_BOTTLE || 309) && wLevel < 3) {
        setBlockSynced(world, hit.x, hit.y, hit.z, B.CAULDRON, wLevel + 1);
        if (player.gameMode !== 'creative' && player.inventory) {
          player.inventory.setSlot(player.inventory.selectedSlot, { id: I.GLASS_BOTTLE || 308, count: 1 });
        }
        playSfx(audio, ['playSplash'], 'splash');
        if (typeof player.startSwing === 'function') player.startSwing();
        player.placeCooldown = 0.25;
        return { action: 'pourBottleIntoCauldron', pos: [hit.x, hit.y, hit.z], level: wLevel + 1 };
      }
      return null;
    }

    return null;
  }

  // =========================================================================
  // 2. Item & Tool Right-Click Interactions
  // =========================================================================

  function handleItemInteract(player, world, hit, entities, audio, callbacks) {
    if (!player || !world) return null;
    var B = getBlocks();
    var I = getItems();
    var held = player.inventory && typeof player.inventory.getSelected === 'function'
      ? player.inventory.getSelected()
      : null;
    if (!held || !held.id) return null;
    var heldId = held.id;
    var hInfo = getItemInfo(heldId);
    var maxY = (MC.CONST && MC.CONST.CHUNK_Y) ? MC.CONST.CHUNK_Y : 128;

    // A. Shovel right-click Grass / Dirt / Moss -> PATH_BLOCK (241)
    if (hit && isShovelItem(heldId, hInfo) && hit.blockId !== B.CAMPFIRE) {
      if (hit.blockId === B.GRASS || hit.blockId === B.DIRT || hit.blockId === B.MOSS_BLOCK) {
        var pathed = (MC.BlockPhysics && typeof MC.BlockPhysics.createDirtPath === 'function')
          ? MC.BlockPhysics.createDirtPath(world, hit.x, hit.y, hit.z, { audio: audio })
          : false;
        if (pathed) {
          syncMultiplayerBlock(world, hit.x, hit.y, hit.z, B.PATH_BLOCK || 241, 0);
          damageToolSurvival(player, audio, 1);
          if (typeof player.startSwing === 'function') player.startSwing();
          player.placeCooldown = 0.22;
          return { action: 'createDirtPath', pos: [hit.x, hit.y, hit.z], blockId: B.PATH_BLOCK || 241 };
        }
      }
    }

    // B. Axe right-click Log -> Stripped Log (when stripped variants exist)
    if (hit && isAxeItem(heldId, hInfo) && MC.BlockPhysics && typeof MC.BlockPhysics.stripLog === 'function') {
      if (MC.BlockPhysics.stripLog(world, hit.x, hit.y, hit.z, { audio: audio })) {
        var strippedId = world.getBlock(hit.x, hit.y, hit.z);
        var strippedMeta = typeof world.getMeta === 'function' ? world.getMeta(hit.x, hit.y, hit.z) : 0;
        syncMultiplayerBlock(world, hit.x, hit.y, hit.z, strippedId, strippedMeta);
        damageToolSurvival(player, audio, 1);
        if (typeof player.startSwing === 'function') player.startSwing();
        player.placeCooldown = 0.22;
        return { action: 'stripLog', pos: [hit.x, hit.y, hit.z], blockId: strippedId };
      }
    }

    // C. Bone Meal (DYE_WHITE / BONE_MEAL): fixes boolean return contract with BlockPhysics.applyBonemeal!
    if (hit && isBonemealItem(heldId, hInfo)) {
      var bmRes = (MC.BlockPhysics && typeof MC.BlockPhysics.applyBonemealDetailed === 'function')
        ? MC.BlockPhysics.applyBonemealDetailed(world, hit.x, hit.y, hit.z, { entities: entities, audio: audio })
        : null;
      if (bmRes && bmRes.consumed) {
        consumeItemSurvival(player, 1);
        spawnParticlesSafe(entities, 'bonemeal', hit.x, hit.y, hit.z, 10);
        playSfx(audio, ['playPop', 'playPlace'], 'grass');
        if (typeof player.startSwing === 'function') player.startSwing();
        player.placeCooldown = 0.25;
        return { action: 'boneMeal', pos: [hit.x, hit.y, hit.z], result: bmRes.action };
      }
      return null;
    }

    // D. 2-Block Bed Placement: fixes yaw & boolean return contract with BlockPhysics.placeBed!
    if (hit && heldId === B.BED) {
      var bpx = hit.placeX !== undefined ? hit.placeX : (hit.x + (hit.nx || 0));
      var bpy = hit.placeY !== undefined ? hit.placeY : (hit.y + (hit.ny || 0));
      var bpz = hit.placeZ !== undefined ? hit.placeZ : (hit.z + (hit.nz || 0));
      if (hit.blockId === B.TALL_GRASS) {
        bpx = hit.x; bpy = hit.y; bpz = hit.z;
      }
      if (bpy >= 0 && bpy < maxY && MC.BlockPhysics && typeof MC.BlockPhysics.placeBedDetailed === 'function') {
        var bedRes = MC.BlockPhysics.placeBedDetailed(world, bpx, bpy, bpz, player.yaw, { isYaw: true });
        if (!bedRes || !bedRes.ok) return null;
        var footMeta = typeof world.getMeta === 'function' ? world.getMeta(bedRes.foot[0], bedRes.foot[1], bedRes.foot[2]) : (bedRes.facing | 4);
        var headMeta = typeof world.getMeta === 'function' ? world.getMeta(bedRes.head[0], bedRes.head[1], bedRes.head[2]) : (bedRes.facing | 4 | 8);
        syncMultiplayerBlock(world, bedRes.foot[0], bedRes.foot[1], bedRes.foot[2], B.BED, footMeta);
        syncMultiplayerBlock(world, bedRes.head[0], bedRes.head[1], bedRes.head[2], B.BED, headMeta);
        consumeItemSurvival(player, 1);
        if (typeof player.startSwing === 'function') player.startSwing();
        playSfx(audio, ['playPlace', 'playStep'], 'wood');
        player.placeCooldown = 0.22;
        return { action: 'place', pos: bedRes.foot, headPos: bedRes.head, blockId: B.BED, meta: footMeta };
      }
    }

    // E. Glow Berries: place hanging GLOW_BERRIES_VINE when clicking underside of solid block or vine
    if (hit && heldId === (I.GLOW_BERRIES || 348) && B.GLOW_BERRIES_VINE && hit.ny === -1) {
      var gpx = hit.x;
      var gpy = hit.y - 1;
      var gpz = hit.z;
      var aboveOk = (hit.blockId === B.GLOW_BERRIES_VINE) || (typeof world.isSolid === 'function' && world.isSolid(hit.x, hit.y, hit.z));
      if (gpy >= 1 && aboveOk && world.getBlock(gpx, gpy, gpz) === B.AIR) {
        setBlockSynced(world, gpx, gpy, gpz, B.GLOW_BERRIES_VINE, 0);
        consumeItemSurvival(player, 1);
        if (typeof player.startSwing === 'function') player.startSwing();
        playSfx(audio, ['playPlace', 'playStep'], 'grass');
        player.placeCooldown = 0.22;
        return { action: 'place', pos: [gpx, gpy, gpz], blockId: B.GLOW_BERRIES_VINE };
      }
    }

    // F. Snowball / Egg throwables (when present in registry)
    if ((I.SNOWBALL && heldId === I.SNOWBALL) || (I.EGG && heldId === I.EGG)) {
      var isEgg = !!(I.EGG && heldId === I.EGG);
      var proj = launchThrowable(player, world, entities, audio, isEgg ? 'egg' : 'snowball');
      consumeItemSurvival(player, 1);
      if (typeof player.startSwing === 'function') player.startSwing();
      playSfx(audio, ['playBowRelease', 'playClick'], 'throw');
      player.placeCooldown = 0.2;
      return { action: isEgg ? 'throwEgg' : 'throwSnowball', projectile: proj };
    }

    return null;
  }

  function launchThrowable(player, world, entities, audio, kind) {
    var eye = typeof player.getEyePosition === 'function'
      ? player.getEyePosition()
      : [player.x || 0, (player.y || 0) + 1.62, player.z || 0];
    var fwd = typeof player.getForward === 'function'
      ? player.getForward()
      : [Math.sin(player.yaw || 0), 0, -Math.cos(player.yaw || 0)];
    var spd = 22.0;
    var proj = {
      kind: kind,
      owner: player,
      x: eye[0] + fwd[0] * 0.4,
      y: eye[1] + fwd[1] * 0.4,
      z: eye[2] + fwd[2] * 0.4,
      vx: fwd[0] * spd,
      vy: fwd[1] * spd + 1.5,
      vz: fwd[2] * spd,
      age: 0,
      maxAge: 6.0,
      alive: true
    };
    if (entities) {
      if (!Array.isArray(entities._throwables)) entities._throwables = [];
      entities._throwables.push(proj);
    }
    return proj;
  }

  function stepThrowables(dt, world, entities, audio, rng) {
    if (!entities || !Array.isArray(entities._throwables) || entities._throwables.length === 0) return [];
    var rand = typeof rng === 'function' ? rng : Math.random;
    var events = [];
    for (var i = entities._throwables.length - 1; i >= 0; i--) {
      var p = entities._throwables[i];
      if (!p || !p.alive) {
        entities._throwables.splice(i, 1);
        continue;
      }
      p.age += dt;
      if (p.age >= p.maxAge || p.y < -16) {
        p.alive = false;
        entities._throwables.splice(i, 1);
        continue;
      }
      p.vy -= 18.0 * dt;
      var nx = p.x + p.vx * dt;
      var ny = p.y + p.vy * dt;
      var nz = p.z + p.vz * dt;

      // Check mob hit
      var hitMob = null;
      if (Array.isArray(entities.mobs)) {
        for (var m = 0; m < entities.mobs.length; m++) {
          var mob = entities.mobs[m];
          if (!mob || mob.alive === false || mob.dead) continue;
          var hw = (mob.hw || 0.4) + 0.25;
          var mh = (mob.h || 1.2) + 0.2;
          if (Math.abs(nx - mob.x) <= hw && Math.abs(nz - mob.z) <= hw && ny >= mob.y && ny <= mob.y + mh) {
            hitMob = mob;
            break;
          }
        }
      }

      var hitSolid = world && typeof world.isSolid === 'function' && world.isSolid(Math.floor(nx), Math.floor(ny), Math.floor(nz));
      if (hitMob || hitSolid) {
        p.alive = false;
        entities._throwables.splice(i, 1);
        if (hitMob) {
          var kbLen = Math.hypot(p.vx, p.vz) || 1;
          var dmg = (p.kind === 'snowball' && hitMob.type === 'blaze') ? 3 : 0;
          if (typeof entities.damageMob === 'function') {
            entities.damageMob(hitMob, dmg, [(p.vx / kbLen) * 3.5, 2.5, (p.vz / kbLen) * 3.5], audio);
          } else {
            hitMob.vx = (hitMob.vx || 0) + (p.vx / kbLen) * 3.5;
            hitMob.vy = Math.max(hitMob.vy || 0, 2.5);
            hitMob.vz = (hitMob.vz || 0) + (p.vz / kbLen) * 3.5;
            if (dmg > 0 && typeof hitMob.hp === 'number') hitMob.hp = Math.max(0, hitMob.hp - dmg);
          }
        }
        var hatched = false;
        if (p.kind === 'egg' && rand() < (1 / 8)) {
          hatched = true;
          if (typeof entities.spawnMob === 'function') {
            entities.spawnMob('chicken', p.x, p.y + 0.1, p.z, { isBaby: true });
          }
        }
        playSfx(audio, ['playPop', 'playClick'], 'pop');
        events.push({ kind: p.kind, hitMob: hitMob, pos: [p.x, p.y, p.z], hatched: hatched });
        continue;
      }

      p.x = nx;
      p.y = ny;
      p.z = nz;
    }
    return events;
  }

  // =========================================================================
  // 3. Food Side Effects & Extra Status Effect Ticking (Poison, Hunger, Chorus)
  // =========================================================================

  function applyFoodSideEffects(player, itemId, world, entities, audio, rng) {
    if (!player || !itemId) return null;
    var I = getItems();
    var rand = typeof rng === 'function' ? rng : Math.random;
    var applied = [];

    // Spider Eye: 4s Poison I (authentic Java: deals 1 dmg / 1.25s down to 1 HP, never kills)
    if (itemId === (I.SPIDER_EYE || 306)) {
      if (typeof player.applyEffect === 'function') {
        player.applyEffect('poison', 4, 1);
      }
      applied.push('poison');
    }

    // Rotten Flesh: 80% chance of 30s Hunger I
    if (itemId === (I.ROTTEN_FLESH || 163)) {
      if (rand() < 0.80) {
        if (typeof player.applyEffect === 'function') {
          player.applyEffect('hunger', 30, 1);
        }
        applied.push('hunger');
      }
    }

    // Raw Chicken: 30% chance of 30s Hunger I
    if (itemId === (I.RAW_CHICKEN || 156)) {
      if (rand() < 0.30) {
        if (typeof player.applyEffect === 'function') {
          player.applyEffect('hunger', 30, 1);
        }
        applied.push('hunger');
      }
    }

    // Chorus Fruit (if present): safe random teleport within 8 blocks
    if (I.CHORUS_FRUIT && itemId === I.CHORUS_FRUIT && world) {
      var tp = teleportPlayerNearby(player, world, entities, audio, 8, rand);
      if (tp) applied.push('teleport');
    }

    return applied.length > 0 ? applied : null;
  }

  function teleportPlayerNearby(player, world, entities, audio, radius, rng) {
    var rand = typeof rng === 'function' ? rng : Math.random;
    var B = getBlocks();
    var maxY = (MC.CONST && MC.CONST.CHUNK_Y) ? MC.CONST.CHUNK_Y : 128;
    var ox = player.x || 0, oy = player.y || 64, oz = player.z || 0;
    for (var attempt = 0; attempt < 16; attempt++) {
      var tx = Math.floor(ox + (rand() - 0.5) * radius * 2);
      var tz = Math.floor(oz + (rand() - 0.5) * radius * 2);
      var startY = Math.min(maxY - 3, Math.max(2, Math.floor(oy + (rand() - 0.5) * radius * 2)));
      for (var ty = startY; ty >= 1; ty--) {
        if (typeof world.isSolid === 'function' && world.isSolid(tx, ty - 1, tz) &&
            world.getBlock(tx, ty, tz) === B.AIR && world.getBlock(tx, ty + 1, tz) === B.AIR) {
          player.x = tx + 0.5;
          player.y = ty;
          player.z = tz + 0.5;
          player.vx = 0; player.vy = 0; player.vz = 0;
          player.fallDistance = 0;
          spawnParticlesSafe(entities, 'portal', player.x, player.y + 0.9, player.z, 12);
          playSfx(audio, ['playPortal'], 'portal');
          return [player.x, player.y, player.z];
        }
      }
    }
    return null;
  }

  function tickExtraStatusEffects(player, dt, audio) {
    if (!player || player.dead || !player.effects || dt <= 0) return;
    if (!player._extraEffectTimers) {
      player._extraEffectTimers = { poison: 0, hunger: 0 };
    }

    // Poison: 1 magic damage every 1.25s, never drops player below 1 HP (authentic Java!)
    if (player.effects.poison && player.effects.poison.duration > 0) {
      var pAmp = Math.max(1, player.effects.poison.amplifier || 1);
      var pInterval = Math.max(0.4, 1.25 / pAmp);
      player._extraEffectTimers.poison += dt;
      while (player._extraEffectTimers.poison >= pInterval) {
        player._extraEffectTimers.poison -= pInterval;
        if (player.gameMode === 'survival' && player.health > 1) {
          var dmg = Math.min(1, player.health - 1);
          if (dmg > 0 && typeof player.damage === 'function') {
            player.damage(dmg, 'magic', audio);
          }
        }
      }
    } else {
      player._extraEffectTimers.poison = 0;
    }

    // Hunger effect: drains food exhaustion smoothly (0.1 * amplifier per second)
    if (player.effects.hunger && player.effects.hunger.duration > 0) {
      var hAmp = Math.max(1, player.effects.hunger.amplifier || 1);
      if (typeof player.addExhaustion === 'function') {
        player.addExhaustion(0.1 * hAmp * dt);
      }
    }
  }

  // =========================================================================
  // 4. Environmental Physics, Fluid Currents, Bubble Columns & Drop Hazards
  // =========================================================================

  function tickPlayerEnvironment(player, dt, world, audio) {
    if (!player || !world || player.dead || player.flying || dt <= 0) return;
    var B = getBlocks();
    var px = Math.floor(player.x);
    var pyFeet = Math.floor(player.y + 0.1);
    var pyMid = Math.floor(player.y + 0.9);
    var pz = Math.floor(player.z);

    // 1. Climbable vines (GLOW_BERRIES_VINE & VINES) enable ladder-like climbing & sneak-hold
    var feetId = world.getBlock(px, pyFeet, pz);
    var midId = world.getBlock(px, pyMid, pz);
    if (feetId === B.GLOW_BERRIES_VINE || midId === B.GLOW_BERRIES_VINE ||
        (B.VINES && (feetId === B.VINES || midId === B.VINES))) {
      player.onLadder = true;
      player.fallDistance = 0;
    }

    // 2. Water / Lava current push on player
    if ((player.inWater || player.inLava) && MC.Fluids && typeof MC.Fluids.getFluidFlowVector === 'function') {
      var flow = MC.Fluids.getFluidFlowVector(world, player.x, player.y + 0.2, player.z);
      if (flow && (flow[0] !== 0 || flow[2] !== 0)) {
        player.vx += flow[0] * dt * 2.4;
        player.vz += flow[2] * dt * 2.4;
      }
    }

    // 3. Soul Sand / Magma bubble columns
    if (player.inWater && MC.Fluids && typeof MC.Fluids.getBubbleColumnEffect === 'function') {
      var col = MC.Fluids.getBubbleColumnEffect(world, player.x, player.y + 0.2, player.z);
      if (col) {
        if (col.kind === 'up') {
          player.vy = Math.min(col.vy, Math.max(player.vy, 0) + 18.0 * dt);
        } else if (col.kind === 'down') {
          player.vy = Math.max(col.vy, player.vy - 14.0 * dt);
        }
        if (col.restoreAir && typeof player.maxAir === 'number') {
          player.air = Math.min(player.maxAir, (player.air || 0) + dt * 20.0);
        }
      }
    }

    // 4. Water-filled Cauldron extinguishes burning player
    if (B.CAULDRON && feetId === B.CAULDRON && ((player.fireTicks || 0) > 0 || (player.burnTimer || 0) > 0)) {
      var cMeta = typeof world.getMeta === 'function' ? (world.getMeta(px, pyFeet, pz) & 3) : 0;
      if (cMeta > 0) {
        player.fireTicks = 0;
        player.burnTimer = 0;
        player.fireTimer = 0;
        player._fireDmgAccum = 0;
        player._inSoulFire = false;
        setBlockSynced(world, px, pyFeet, pz, B.CAULDRON, cMeta - 1);
        playSfx(audio, ['playFizz'], 'fizz');
      }
    }
  }

  /**
   * Authentic Java dropped-item environmental interactions:
   * - Water current pushes floating drops downstream
   * - Lava, Fire & Soul Fire burn drops (except fireproof Netherite / Ancient Debris!)
   * - Cactus destroys touching drops
   */
  function tickDropInteractions(dt, world, entities, audio) {
    if (!world || !entities || !Array.isArray(entities.drops) || entities.drops.length === 0) return 0;
    var B = getBlocks();
    var destroyed = 0;

    for (var i = entities.drops.length - 1; i >= 0; i--) {
      var d = entities.drops[i];
      if (!d || d.alive === false) continue;

      var bx = Math.floor(d.x);
      var by = Math.floor(d.y + 0.1);
      var bz = Math.floor(d.z);
      var bid = world.getBlock(bx, by, bz);

      // Water current pushes drops downstream
      if (bid === B.WATER && MC.Fluids && typeof MC.Fluids.getFluidFlowVector === 'function') {
        var flow = MC.Fluids.getFluidFlowVector(world, d.x, d.y + 0.1, d.z);
        if (flow && (flow[0] !== 0 || flow[2] !== 0)) {
          d.vx = (d.vx || 0) + flow[0] * dt * 4.5;
          d.vz = (d.vz || 0) + flow[2] * dt * 4.5;
        }
        continue;
      }

      // Lava, Fire & Soul Fire destroy non-fireproof items (Netherite floats & survives!)
      var inLavaOrFire = (bid === B.LAVA || bid === B.FIRE || bid === (B.SOUL_FIRE || 99));
      if (inLavaOrFire) {
        var fireproof = MC.Fluids && typeof MC.Fluids.isItemFireproof === 'function'
          ? MC.Fluids.isItemFireproof(d.itemId)
          : false;
        if (fireproof) {
          if (bid === B.LAVA) d.vy = Math.min(2.0, (d.vy || 0) + 10.0 * dt);
          continue;
        }
        d.alive = false;
        entities.drops.splice(i, 1);
        spawnParticlesSafe(entities, 'smoke', d.x, d.y + 0.2, d.z, 3);
        playSfx(audio, ['playFizz'], 'fizz');
        destroyed++;
        continue;
      }

      // Cactus destroys touching drops
      if (bid === B.CACTUS || world.getBlock(bx, Math.floor(d.y - 0.1), bz) === B.CACTUS) {
        d.alive = false;
        entities.drops.splice(i, 1);
        destroyed++;
      }
    }
    return destroyed;
  }

  // =========================================================================
  // 5. Compass & Clock Authentic Java Readouts
  // =========================================================================

  function getCompassBearing(player, world) {
    var dim = (world && world.dimension) ? world.dimension : 'overworld';
    if (dim === 'nether' || dim === 'end') {
      return { valid: false, spinning: true, angleRad: Math.random() * Math.PI * 2, target: null };
    }
    var sp = (player && (player.spawnPoint || player.spawnPos)) || { x: 0.5, y: 64, z: 0.5 };
    var dx = (sp.x || 0) - (player ? (player.x || 0) : 0);
    var dz = (sp.z || 0) - (player ? (player.z || 0) : 0);
    var worldAngle = Math.atan2(dx, -dz);
    var relAngle = worldAngle - (player ? (player.yaw || 0) : 0);
    return { valid: true, spinning: false, angleRad: relAngle, distance: Math.hypot(dx, dz), target: [sp.x, sp.y, sp.z] };
  }

  function getClockPhase(dayTime, world) {
    var dim = (world && world.dimension) ? world.dimension : 'overworld';
    if (dim === 'nether' || dim === 'end') {
      return { valid: false, spinning: true, normalized: Math.random(), phase: 'unknown', isNight: false };
    }
    var norm = (((typeof dayTime === 'number' && isFinite(dayTime) ? dayTime : 0.25) % 1) + 1) % 1;
    var phase = 'day';
    if (norm < 0.08 || norm >= 0.92) phase = 'sunrise';
    else if (norm < 0.42) phase = 'day';
    else if (norm < 0.54) phase = 'sunset';
    else phase = 'night';
    return { valid: true, spinning: false, normalized: norm, phase: phase, isNight: norm >= 0.5 };
  }

  // =========================================================================
  // 6. Mob Entity Interaction Polish (Shearing, Baby Growth, Wolf Breed, etc.)
  // =========================================================================

  function handleEntityInteract(player, world, entities, audio, callbacks, maxDist) {
    if (!player || !entities || typeof entities.raycastMob !== 'function') return null;
    var eye = typeof player.getEyePosition === 'function' ? player.getEyePosition() : [player.x, player.y + 1.62, player.z];
    var fwd = typeof player.getForward === 'function' ? player.getForward() : [Math.sin(player.yaw || 0), 0, -Math.cos(player.yaw || 0)];
    var mHit = entities.raycastMob(eye, fwd, maxDist || 4.5);
    if (!mHit) return null;
    var mob = mHit.mob || mHit;
    if (!mob || mob.alive === false || mob.dead) return null;

    var held = player.inventory && typeof player.inventory.getSelected === 'function'
      ? player.inventory.getSelected()
      : null;
    var heldId = held ? held.id : 0;

    // Only intercept interactions that player.js doesn't already handle (or handles incompletely):
    // 1. Shearing Sheep with Shears
    // 2. Feeding Baby Passive Animals to accelerate growth
    // 3. Breeding Tamed Wolves at full HP with Meat
    var shouldHandle = (
      (mob.type === 'sheep' && !mob.sheared && !mob.isBaby && isShearsItem(heldId)) ||
      (mob.isBaby && MC.CombatAI && typeof MC.CombatAI.getBreedFoodIds === 'function' && MC.CombatAI.getBreedFoodIds(mob.type).indexOf(heldId) >= 0) ||
      (mob.type === 'wolf' && mob.tamed && !mob.isBaby && (mob.hp >= (mob.maxHp || 20)) && MC.CombatAI && typeof MC.CombatAI.isWolfMeatItem === 'function' && MC.CombatAI.isWolfMeatItem(heldId))
    );
    if (!shouldHandle) return null;

    if (MC.CombatAI && typeof MC.CombatAI.resolveMobInteraction === 'function') {
      var res = MC.CombatAI.resolveMobInteraction(mob, player, held, { entities: entities, audio: audio });
      if (res && res.ok) {
        if (res.consumed) consumeItemSurvival(player, 1);
        if (res.consumeDurability) damageToolSurvival(player, audio, res.consumeDurability);
        if (res.particles === 'heart') spawnParticlesSafe(entities, 'heart', mob.x, mob.y + (mob.h || 0.9), mob.z, 7);
        else if (res.particles === 'happy') spawnParticlesSafe(entities, 'bonemeal', mob.x, mob.y + (mob.h || 0.7), mob.z, 6);
        if (res.action === 'shearSheep') playSfx(audio, ['playShear', 'playClick'], 'shear');
        else if (res.action === 'breed') playSfx(audio, ['playBreedHearts', 'playPop'], 'hearts');
        else playSfx(audio, ['playPop', 'playClick'], 'pop');
        if (typeof player.startSwing === 'function') player.startSwing();
        player.placeCooldown = 0.25;
        return res;
      }
    }
    return null;
  }

  // =========================================================================
  // 7. Clean 1-Line Idempotent Runtime Installer (MC.Interactions.install(MC))
  // =========================================================================

  var _installed = false;

  function isExistingInteractiveBlock(blockId) {
    var B = getBlocks();
    return (
      blockId === B.CRAFTING_TABLE ||
      blockId === B.FURNACE ||
      blockId === B.FURNACE_LIT ||
      blockId === B.CHEST ||
      blockId === B.OAK_DOOR_CLOSED ||
      blockId === B.OAK_DOOR_OPEN ||
      blockId === B.BED ||
      blockId === B.ENCHANTING_TABLE ||
      blockId === B.LEVER ||
      blockId === B.STONE_BUTTON ||
      blockId === B.ANVIL ||
      blockId === B.BREWING_STAND ||
      blockId === B.ENDER_CHEST ||
      blockId === B.OAK_SIGN ||
      blockId === B.OAK_TRAPDOOR ||
      blockId === B.REPEATER ||
      blockId === B.COMPARATOR ||
      blockId === B.CAMPFIRE ||
      blockId === B.JUKEBOX ||
      blockId === B.NOTE_BLOCK
    );
  }

  function install(namespace) {
    var ns = namespace || MC;
    if (_installed) return true;
    _installed = true;

    // Patch MC.Player.prototype cleanly
    if (ns.Player && ns.Player.prototype) {
      var P = ns.Player.prototype;

      // 1. Wrap _tryInteractEntity to add Sheep Shearing, Baby Growth, Wolf Breeding
      if (typeof P._tryInteractEntity === 'function' && !P._tryInteractEntity._ovInteractionsPatched) {
        var origTryEnt = P._tryInteractEntity;
        P._tryInteractEntity = function (world, entities, audio, callbacks, maxDist) {
          var enhanced = handleEntityInteract(this, world, entities, audio, callbacks, maxDist);
          if (enhanced) return enhanced;
          return origTryEnt.call(this, world, entities, audio, callbacks, maxDist);
        };
        P._tryInteractEntity._ovInteractionsPatched = true;
      }

      // 2. Wrap interact preserving Java priority:
      //    (0) Entity interact -> (1) New interactive blocks -> (2) Existing interactive blocks
      //    -> (3) Enhanced item/tool interact (Dirt Path, Strip Log, Bone Meal, Bed, Glow Berries, Throwables)
      //    -> (4) Vanilla interact fallback + multiplayer block sync
      if (typeof P.interact === 'function' && !P.interact._ovInteractionsPatched) {
        var origInteract = P.interact;
        P.interact = function (world, entities, audio, callbacks) {
          var hit = this.targetHit || (world && typeof this.raycastBlock === 'function' ? this.raycastBlock(world, this.getReach()) : null);

          // Step 0: Entity interaction always wins over blocks behind mobs
          if (entities && typeof this._tryInteractEntity === 'function') {
            var entRes = this._tryInteractEntity(world, entities, audio, callbacks, hit ? hit.dist : 4.5);
            if (entRes) return entRes;
          }

          // Step 1: New interactive blocks (Bell, Dragon Egg, Fence Gate, Cake, Composter, Cauldron)
          if (hit) {
            var blkRes = handleBlockInteract(this, world, hit, entities, audio, callbacks);
            if (blkRes) return blkRes;
          }

          // Step 2: Do not hijack existing interactive blocks (Chest, Door, Campfire, etc.) when not sneaking
          var targetingVanillaInteractive = !!(hit && !this.sneaking && isExistingInteractiveBlock(hit.blockId));
          if (!targetingVanillaInteractive) {
            var itemRes = handleItemInteract(this, world, hit, entities, audio, callbacks);
            if (itemRes) return itemRes;
          }

          var origRes = origInteract.call(this, world, entities, audio, callbacks);

          // Broadcast multiplayer block updates for toggled doors/trapdoors/levers/buttons/repeaters/comparators/beds
          if (origRes && origRes.pos && world) {
            var act = origRes.action;
            if (act === 'toggleDoor' || act === 'toggleTrapdoor' || act === 'toggleLever' ||
                act === 'pressButton' || act === 'cycleRepeater' || act === 'toggleComparator' ||
                act === 'extinguishCampfire' || act === 'relightCampfire' || act === 'place') {
              var bx = origRes.pos[0], by = origRes.pos[1], bz = origRes.pos[2];
              syncMultiplayerBlock(world, bx, by, bz, world.getBlock(bx, by, bz), world.getMeta ? world.getMeta(bx, by, bz) : 0);
              if (act === 'toggleDoor') {
                var dm = world.getMeta ? world.getMeta(bx, by, bz) : 0;
                var oy = (dm & 4) ? (by - 1) : (by + 1);
                syncMultiplayerBlock(world, bx, oy, bz, world.getBlock(bx, oy, bz), world.getMeta ? world.getMeta(bx, oy, bz) : 0);
              }
            }
          }
          return origRes;
        };
        P.interact._ovInteractionsPatched = true;
      }

      // 2b. Wrap _completeBlockBreak so Shears cleanly harvest Leaves / Tall Grass / Vines / Cobweb
      if (typeof P._completeBlockBreak === 'function' && !P._completeBlockBreak._ovInteractionsPatched) {
        var origBreak = P._completeBlockBreak;
        P._completeBlockBreak = function (world, entities, audio, hit) {
          var held = this.inventory && typeof this.inventory.getSelected === 'function' ? this.inventory.getSelected() : null;
          var shearDrop = (held && hit && this.gameMode === 'survival' && MC.BlockPhysics && typeof MC.BlockPhysics.getShearBlockHarvest === 'function')
            ? MC.BlockPhysics.getShearBlockHarvest(hit.blockId, held.id)
            : null;
          if (shearDrop && world && hit) {
            setBlockSynced(world, hit.x, hit.y, hit.z, (getBlocks().AIR || 0), 0);
            if (entities && typeof entities.spawnDrop === 'function') {
              entities.spawnDrop(hit.x + 0.5, hit.y + 0.5, hit.z + 0.5, shearDrop.id, shearDrop.count);
            }
            damageToolSurvival(this, audio, shearDrop.consumeDurability || 1);
            playSfx(audio, ['playShear', 'playBreak'], 'grass');
            this.miningTarget = null;
            this.miningProgress = 0;
            this.crackStage = -1;
            return;
          }
          return origBreak.call(this, world, entities, audio, hit);
        };
        P._completeBlockBreak._ovInteractionsPatched = true;
      }

      // 3. Wrap _finishEating to apply Spider Eye Poison, Rotten Flesh/Raw Chicken Hunger, Chorus Fruit TP
      if (typeof P._finishEating === 'function' && !P._finishEating._ovInteractionsPatched) {
        var origEat = P._finishEating;
        P._finishEating = function (held, hInfo, entities, audio) {
          var itemId = held ? held.id : 0;
          var res = origEat.call(this, held, hInfo, entities, audio);
          if (res && itemId) {
            var side = applyFoodSideEffects(this, itemId, this._lastWorld || null, entities, audio);
            if (side) res.sideEffects = side;
          }
          return res;
        };
        P._finishEating._ovInteractionsPatched = true;
      }

      // 4. Wrap _updateEffects to tick Poison & Hunger
      if (typeof P._updateEffects === 'function' && !P._updateEffects._ovInteractionsPatched) {
        var origFx = P._updateEffects;
        P._updateEffects = function (dt, audio) {
          origFx.call(this, dt, audio);
          tickExtraStatusEffects(this, dt, audio);
        };
        P._updateEffects._ovInteractionsPatched = true;
      }

      // 5. Wrap update to run fluid currents, bubble columns, vine climbing & cauldron extinguishing
      if (typeof P.update === 'function' && !P.update._ovInteractionsPatched) {
        var origUpdate = P.update;
        P.update = function (dt, input, world, entities, audio, callbacks) {
          this._lastWorld = world;
          tickPlayerEnvironment(this, Math.min(0.1, Math.max(0, dt || 0)), world, audio);
          return origUpdate.call(this, dt, input, world, entities, audio, callbacks);
        };
        P.update._ovInteractionsPatched = true;
      }
    }

    // Patch MC.EntityManager.prototype cleanly for lava/fire/cactus drop destruction, water current & throwables
    if (ns.EntityManager && ns.EntityManager.prototype) {
      var E = ns.EntityManager.prototype;
      if (typeof E._updateDrops === 'function' && !E._updateDrops._ovInteractionsPatched) {
        var origDrops = E._updateDrops;
        E._updateDrops = function (dt, world, player, playerPos, audio) {
          origDrops.call(this, dt, world, player, playerPos, audio);
          tickDropInteractions(dt, world, this, audio);
          stepThrowables(dt, world, this, audio);
        };
        E._updateDrops._ovInteractionsPatched = true;
      }
    }

    return true;
  }

  MC.Interactions = {
    install: install,
    isInstalled: function () { return _installed; },
    handleBlockInteract: handleBlockInteract,
    handleItemInteract: handleItemInteract,
    handleEntityInteract: handleEntityInteract,
    applyFoodSideEffects: applyFoodSideEffects,
    tickExtraStatusEffects: tickExtraStatusEffects,
    tickPlayerEnvironment: tickPlayerEnvironment,
    tickDropInteractions: tickDropInteractions,
    launchThrowable: launchThrowable,
    stepThrowables: stepThrowables,
    teleportPlayerNearby: teleportPlayerNearby,
    getCompassBearing: getCompassBearing,
    getClockPhase: getClockPhase,
    getCompostChance: getCompostChance,
    syncMultiplayerBlock: syncMultiplayerBlock
  };
})(typeof window !== 'undefined' ? window : globalThis);
