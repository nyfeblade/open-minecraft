(function (MC) {
  'use strict';

  const FALLING_BIT = 8;
  const LEVEL_MASK = 7;

  const WATER_TICK_SEC = 0.25;          // 5 Java game ticks
  const LAVA_OVERWORLD_TICK_SEC = 1.5;  // 30 Java game ticks
  const LAVA_NETHER_TICK_SEC = 0.5;     // 10 Java game ticks

  const ICE_MELT_LIGHT_THRESHOLD = 11;  // Java rule: block light > 11 (>= 12)
  const ICE_MELT_DELAY_SEC = 2.0;       // Responsive melt delay for tracked hot ice
  const ICE_SCAN_INTERVAL_SEC = 0.5;

  const MAX_QUEUE_SIZE = 4096;
  const MAX_UPDATES_PER_TICK = 128;

  const HORIZ_DIRS = [
    [1, 0],
    [-1, 0],
    [0, 1],
    [0, -1],
  ];

  const ALL_DIRS = [
    [1, 0, 0],
    [-1, 0, 0],
    [0, 1, 0],
    [0, -1, 0],
    [0, 0, 1],
    [0, 0, -1],
  ];

  function getBlocks() {
    return MC.BLOCKS || {
      AIR: 0,
      STONE: 3,
      COBBLESTONE: 4,
      ICE: 10,
      WATER: 12,
      LAVA: 13,
      FURNACE_LIT: 30,
      TORCH: 32,
      TALL_GRASS: 37,
      POPPY: 38,
      DANDELION: 39,
      OBSIDIAN: 43,
      GLOWSTONE: 45,
      FIRE: 54,
      WHEAT: 65,
      REDSTONE_WIRE: 66,
      REDSTONE_TORCH: 67,
      REDSTONE_LAMP_LIT: 72,
      NETHER_WART: 77,
      LANTERN: 91,
      CAMPFIRE: 92,
      SOUL_FIRE: 99,
      SHROOMLIGHT: 206,
    };
  }

  function getItems() {
    return MC.ITEMS || {
      BUCKET: 139,
      WATER_BUCKET: 140,
      LAVA_BUCKET: 141,
    };
  }

  function posKey(x, y, z) {
    return x + ',' + y + ',' + z;
  }

  function getState(world) {
    if (!world._fluidState) {
      world._fluidState = {
        waterQueue: new Map(),
        lavaQueue: new Map(),
        trackedIce: new Map(),
        iceScanAccum: 0,
      };
    }
    return world._fluidState;
  }

  function isFluid(id) {
    const B = getBlocks();
    return id === B.WATER || id === B.LAVA;
  }

  function isSource(meta) {
    return ((meta | 0) & 15) === 0;
  }

  function isFalling(meta) {
    return ((meta | 0) & FALLING_BIT) !== 0;
  }

  function getFluidLevel(meta) {
    return (meta | 0) & LEVEL_MASK;
  }

  function getFluidHeight(id, meta, hasFluidAbove) {
    if (!isFluid(id)) return 0;
    if (hasFluidAbove || isFalling(meta)) return 1.0;
    const lvl = getFluidLevel(meta);
    return Math.max(0.11, 0.88 - lvl * 0.11);
  }

  /**
   * Computes smooth Java-style corner height for a fluid vertex at integer grid corner (cx, cy, cz).
   * Shared identically across adjacent fluid blocks so top & side quads meet with zero seams.
   */
  function getFluidCornerHeight(sampleBlock, sampleMeta, fluidId, cx, cy, cz) {
    let sum = 0;
    let count = 0;
    for (let ox = -1; ox <= 0; ox++) {
      for (let oz = -1; oz <= 0; oz++) {
        const bx = cx + ox;
        const bz = cz + oz;
        if (sampleBlock(bx, cy + 1, bz, 0) === fluidId) {
          return 1.0;
        }
        if (sampleBlock(bx, cy, bz, 0) === fluidId) {
          const m = sampleMeta(bx, cy, bz) & 15;
          if (m === 0) return 0.88;
          const h = (m & FALLING_BIT) ? 0.88 : Math.max(0.11, 0.88 - (m & LEVEL_MASK) * 0.11);
          sum += h;
          count++;
        }
      }
    }
    return count > 0 ? (sum / count) : 0.88;
  }

  function getDropOff(world, fluidId) {
    const B = getBlocks();
    if (fluidId === B.WATER) return 1;
    if (fluidId === B.LAVA) {
      return (world && world.dimension === 'nether') ? 1 : 2;
    }
    return 1;
  }

  function getTickInterval(world, fluidId) {
    const B = getBlocks();
    if (fluidId === B.WATER) return WATER_TICK_SEC;
    if (fluidId === B.LAVA) {
      return (world && world.dimension === 'nether') ? LAVA_NETHER_TICK_SEC : LAVA_OVERWORLD_TICK_SEC;
    }
    return WATER_TICK_SEC;
  }

  function isFluidReplaceable(id) {
    const B = getBlocks();
    if (id === B.AIR || id === 0) return true;
    if (
      id === B.TALL_GRASS ||
      id === B.POPPY ||
      id === B.DANDELION ||
      id === B.TORCH ||
      id === B.FIRE ||
      id === (B.SOUL_FIRE || 99) ||
      id === (B.REDSTONE_WIRE || 66) ||
      id === (B.REDSTONE_TORCH || 67) ||
      id === (B.WHEAT || 65) ||
      id === (B.NETHER_WART || 77) ||
      id === (B.RAIL || 82) ||
      id === (B.POWERED_RAIL || 83) ||
      id === (B.REPEATER || 87) ||
      id === (B.COMPARATOR || 164) ||
      id === (B.LEVER || 68) ||
      id === (B.STONE_BUTTON || 69) ||
      id === (B.GLOW_BERRIES_VINE || 246) ||
      id === (B.DRIPLEAF || 247) ||
      id === (B.SPORE_BLOSSOM || 248) ||
      id === (B.CARPET || 147) ||
      id === (B.CARPET_RED || 148) ||
      id === (B.CARPET_BLUE || 149) ||
      id === (B.CARPET_GREEN || 150) ||
      id === (B.CARPET_YELLOW || 151) ||
      id === (B.CARPET_BLACK || 152) ||
      id === (B.CARPET_PURPLE || 153) ||
      id === (B.CARPET_CYAN || 154)
    ) {
      return true;
    }
    if (
      (B.COBWEB !== undefined && id === B.COBWEB) ||
      (B.SNOW_LAYER !== undefined && id === B.SNOW_LAYER) ||
      (B.OAK_SAPLING !== undefined && id === B.OAK_SAPLING) ||
      (B.BIRCH_SAPLING !== undefined && id === B.BIRCH_SAPLING) ||
      (B.SPRUCE_SAPLING !== undefined && id === B.SPRUCE_SAPLING) ||
      (B.JUNGLE_SAPLING !== undefined && id === B.JUNGLE_SAPLING) ||
      (B.ACACIA_SAPLING !== undefined && id === B.ACACIA_SAPLING) ||
      (B.CHERRY_SAPLING !== undefined && id === B.CHERRY_SAPLING)
    ) {
      return true;
    }
    return false;
  }

  function handleFluidWashAway(world, x, y, z, oldId, oldMeta, fluidId, entities, audio) {
    const B = getBlocks();
    const I = getItems();
    if (!oldId || oldId === B.AIR || oldId === B.WATER || oldId === B.LAVA) return;

    // Fire extinguished by water or replaced by lava
    if (oldId === B.FIRE || oldId === (B.SOUL_FIRE || 99)) {
      if (fluidId === B.WATER) emitReactionEffects(world, x, y, z, B.AIR, entities, audio);
      return;
    }

    // Lava destroys washed-away blocks without drops
    if (fluidId === B.LAVA) {
      emitReactionEffects(world, x, y, z, B.AIR, entities, audio);
      return;
    }

    // Water washes away non-solid blocks and drops their items
    if (!entities || typeof entities.spawnDrop !== 'function') return;

    if (oldId === (B.REDSTONE_WIRE || 66)) {
      entities.spawnDrop(x + 0.5, y + 0.4, z + 0.5, I.REDSTONE || 147, 1);
      return;
    }
    if (oldId === (B.WHEAT || 65)) {
      const stage = (oldMeta || 0) & 3;
      if (stage >= 3 && I.WHEAT_ITEM) {
        entities.spawnDrop(x + 0.5, y + 0.4, z + 0.5, I.WHEAT_ITEM, 1);
      }
      if (I.WHEAT_SEEDS) {
        entities.spawnDrop(x + 0.5, y + 0.4, z + 0.5, I.WHEAT_SEEDS, stage >= 3 ? 2 : 1);
      }
      return;
    }
    if (oldId === (B.NETHER_WART || 77)) {
      const nStage = (oldMeta || 0) & 3;
      if (I.NETHER_WART_ITEM) {
        entities.spawnDrop(x + 0.5, y + 0.4, z + 0.5, I.NETHER_WART_ITEM, nStage >= 3 ? 3 : 1);
      }
      return;
    }
    if (oldId === B.TALL_GRASS) {
      if (Math.random() < 0.125 && I.WHEAT_SEEDS) {
        entities.spawnDrop(x + 0.5, y + 0.4, z + 0.5, I.WHEAT_SEEDS, 1);
      }
      return;
    }
    if (oldId === (B.GLOW_BERRIES_VINE || 246)) {
      if (I.GLOW_BERRIES) {
        entities.spawnDrop(x + 0.5, y + 0.4, z + 0.5, I.GLOW_BERRIES, 1);
      }
      return;
    }
    if (B.COBWEB !== undefined && oldId === B.COBWEB) {
      if (I.STRING) entities.spawnDrop(x + 0.5, y + 0.4, z + 0.5, I.STRING, 1);
      return;
    }
    if (B.SNOW_LAYER !== undefined && oldId === B.SNOW_LAYER) {
      return;
    }
    entities.spawnDrop(x + 0.5, y + 0.4, z + 0.5, oldId, 1);
  }

  function isSolidOrLiquid(world, x, y, z) {
    if (!world || y < 0) return false;
    const B = getBlocks();
    const id = world.getBlock(x, y, z);
    if (id === B.WATER || id === B.LAVA) return true;
    if (typeof world.isSolid === 'function') {
      return !!world.isSolid(x, y, z);
    }
    const info = MC.Registry && typeof MC.Registry.getBlockInfo === 'function'
      ? MC.Registry.getBlockInfo(id)
      : null;
    return info ? !!info.solid : (id !== 0);
  }

  function isSlipperyBlock(id) {
    const B = getBlocks();
    return id === B.ICE || (B.PACKED_ICE !== undefined && id === B.PACKED_ICE) || (B.BLUE_ICE !== undefined && id === B.BLUE_ICE);
  }

  /**
   * Returns ground horizontal acceleration & slip factor for Player physics.
   * Normal ground accel is 18.0; Ice is ~2.4 (high inertia / low friction).
   * Provides both `drag` (read by src/player.js) and `stopDrag` (read by tests).
   */
  function getGroundPhysics(world, x, y, z) {
    const B = getBlocks();
    const bx = Math.floor(x);
    const by = Math.floor(y - 0.1);
    const bz = Math.floor(z);
    const belowId = world ? world.getBlock(bx, by, bz) : 0;
    if (B.BLUE_ICE !== undefined && belowId === B.BLUE_ICE) {
      return {
        slippery: true,
        blockId: belowId,
        accel: 1.4,
        drag: 0.9,
        stopDrag: 0.9,
        speedMult: 1.15,
      };
    }
    if (isSlipperyBlock(belowId)) {
      return {
        slippery: true,
        blockId: belowId,
        accel: 2.4,
        drag: 1.8,
        stopDrag: 1.8,
        speedMult: 1.08,
      };
    }
    return {
      slippery: false,
      blockId: belowId,
      accel: 18.0,
      drag: 18.0,
      stopDrag: 18.0,
      speedMult: 1.0,
    };
  }

  /**
   * Computes horizontal fluid current vector at world position (x, y, z)
   * so flowing water/lava pushes entities and dropped items downstream.
   */
  function getFluidFlowVector(world, x, y, z) {
    if (!world) return [0, 0, 0];
    const B = getBlocks();
    const ix = Math.floor(x);
    const iy = Math.floor(y);
    const iz = Math.floor(z);
    const bid = world.getBlock(ix, iy, iz);
    if (bid !== B.WATER && bid !== B.LAVA) return [0, 0, 0];

    const curMeta = world.getMeta(ix, iy, iz) & 15;
    const curEff = isFalling(curMeta) ? 0 : getFluidLevel(curMeta);
    let fx = 0;
    let fz = 0;

    for (let d = 0; d < 4; d++) {
      const dx = HORIZ_DIRS[d][0];
      const dz = HORIZ_DIRS[d][1];
      const nbId = world.getBlock(ix + dx, iy, iz + dz);
      if (nbId === bid) {
        const nbMeta = world.getMeta(ix + dx, iy, iz + dz) & 15;
        const nbEff = isFalling(nbMeta) ? 0 : getFluidLevel(nbMeta);
        const diff = nbEff - curEff;
        if (diff !== 0) {
          fx += dx * diff;
          fz += dz * diff;
        }
      } else if (isFluidReplaceable(nbId)) {
        const belowNb = iy > 0 ? world.getBlock(ix + dx, iy - 1, iz + dz) : 0;
        if (belowNb === bid) {
          fx += dx * 2;
          fz += dz * 2;
        }
      }
    }

    const len = Math.hypot(fx, fz);
    if (len < 1e-4) return [0, 0, 0];
    const strength = bid === B.WATER ? 1.8 : 0.7;
    return [(fx / len) * strength, 0, (fz / len) * strength];
  }

  /**
   * Authentic Java bubble columns: water source column above Soul Sand lifts up
   * and restores breath; water source column above Magma Block pulls down.
   */
  function getBubbleColumnEffect(world, x, y, z) {
    if (!world) return null;
    const B = getBlocks();
    const ix = Math.floor(x);
    const iy = Math.floor(y);
    const iz = Math.floor(z);
    if (world.getBlock(ix, iy, iz) !== B.WATER) return null;

    for (let checkY = iy; checkY >= Math.max(0, iy - 32); checkY--) {
      const bid = world.getBlock(ix, checkY, iz);
      if (bid === B.WATER) continue;
      if (bid === B.SOUL_SAND) {
        return { kind: 'up', vy: 6.5, restoreAir: true, sourceY: checkY };
      }
      if (B.MAGMA_BLOCK !== undefined && bid === B.MAGMA_BLOCK) {
        return { kind: 'down', vy: -4.5, restoreAir: true, sourceY: checkY };
      }
      return null;
    }
    return null;
  }

  function isItemFireproof(itemId) {
    const I = getItems();
    const B = getBlocks();
    if (!itemId) return false;
    if (
      (I.NETHERITE_INGOT && itemId === I.NETHERITE_INGOT) ||
      (I.NETHERITE_SCRAP && itemId === I.NETHERITE_SCRAP) ||
      (I.NETHERITE_SWORD && itemId === I.NETHERITE_SWORD) ||
      (I.NETHERITE_PICKAXE && itemId === I.NETHERITE_PICKAXE) ||
      (I.NETHERITE_AXE && itemId === I.NETHERITE_AXE) ||
      (I.NETHERITE_SHOVEL && itemId === I.NETHERITE_SHOVEL) ||
      (I.NETHERITE_HOE && itemId === I.NETHERITE_HOE) ||
      (I.NETHERITE_HELMET && itemId === I.NETHERITE_HELMET) ||
      (I.NETHERITE_CHESTPLATE && itemId === I.NETHERITE_CHESTPLATE) ||
      (I.NETHERITE_LEGGINGS && itemId === I.NETHERITE_LEGGINGS) ||
      (I.NETHERITE_BOOTS && itemId === I.NETHERITE_BOOTS) ||
      (B.ANCIENT_DEBRIS && itemId === B.ANCIENT_DEBRIS) ||
      (B.NETHERITE_BLOCK && itemId === B.NETHERITE_BLOCK)
    ) {
      return true;
    }
    const info = MC.Registry && typeof MC.Registry.getItemInfo === 'function'
      ? MC.Registry.getItemInfo(itemId)
      : null;
    if (info && info.fireproof) return true;
    if (info && info.name && /netherite|ancient debris/i.test(String(info.name))) return true;
    return false;
  }

  function isStrongHeatEmitter(id, meta) {
    const B = getBlocks();
    if (id === B.LAVA || id === B.TORCH || id === B.GLOWSTONE || id === B.FURNACE_LIT || id === B.FIRE) {
      return true;
    }
    if (id === (B.REDSTONE_LAMP_LIT || 72) || id === (B.LANTERN || 91) || id === (B.SHROOMLIGHT || 206)) {
      return true;
    }
    if (id === (B.CAMPFIRE || 92)) {
      return ((meta | 0) & 4) !== 0;
    }
    if (MC.Lighting && typeof MC.Lighting.getEmission === 'function') {
      return MC.Lighting.getEmission(id, meta || 0) >= 12;
    }
    return false;
  }

  function scheduleCell(world, x, y, z, fluidId, delayOverride) {
    const maxY = (MC.CONST && MC.CONST.CHUNK_Y) || 128;
    if (y < 0 || y >= maxY) return;
    if (!world.getChunk(x >> 4, z >> 4)) return;

    const B = getBlocks();
    const state = getState(world);
    const queue = fluidId === B.LAVA ? state.lavaQueue : state.waterQueue;
    const key = posKey(x, y, z);
    const delay = typeof delayOverride === 'number' ? Math.max(0, delayOverride) : getTickInterval(world, fluidId);

    const existing = queue.get(key);
    if (existing) {
      if (delay < existing.delay) existing.delay = delay;
      return;
    }
    if (queue.size >= MAX_QUEUE_SIZE) return;
    queue.set(key, { x: x | 0, y: y | 0, z: z | 0, delay: delay });
  }

  function scheduleNeighborFluids(world, x, y, z, includeSelf) {
    const B = getBlocks();
    if (includeSelf) {
      const selfId = world.getBlock(x, y, z);
      if (selfId === B.WATER || selfId === B.LAVA) {
        scheduleCell(world, x, y, z, selfId);
      }
    }
    for (let d = 0; d < ALL_DIRS.length; d++) {
      const nx = x + ALL_DIRS[d][0];
      const ny = y + ALL_DIRS[d][1];
      const nz = z + ALL_DIRS[d][2];
      const nid = world.getBlock(nx, ny, nz);
      if (nid === B.WATER || nid === B.LAVA) {
        scheduleCell(world, nx, ny, nz, nid);
      }
    }
  }

  function emitReactionEffects(world, x, y, z, resultId, entities, audio) {
    const aud = audio || MC.Audio || null;
    if (aud && typeof aud.playFizz === 'function') {
      try { aud.playFizz(x + 0.5, y + 0.5, z + 0.5); } catch (_) {}
    } else if (aud && typeof aud.play === 'function') {
      try { aud.play('fizz'); } catch (_) {}
    }

    const ent = entities || world.entities || world._lastEntities || null;
    if (ent) {
      try {
        if (typeof ent._spawnSmokePuff === 'function') {
          ent._spawnSmokePuff(x + 0.5, y + 1.0, z + 0.5);
          ent._spawnSmokePuff(x + 0.35, y + 0.95, z + 0.65);
        } else if (typeof ent.spawnSmoke === 'function') {
          ent.spawnSmoke(x + 0.5, y + 1.0, z + 0.5);
        } else if (typeof ent.spawnParticles === 'function') {
          ent.spawnParticles(x + 0.5, y + 0.9, z + 0.5, resultId, 6);
        }
      } catch (_) {}
    }

    world._lastFluidReaction = { x: x, y: y, z: z, resultId: resultId };
  }

  /**
   * Authentic Java Edition Lava + Water reactions:
   *  - Water touching lava source (meta === 0)  -> Obsidian
   *  - Water touching flowing/falling lava      -> Cobblestone
   *  - Lava directly above water                -> Stone (replaces the water block below)
   */
  function convertLavaToRock(world, lx, ly, lz, entities, audio) {
    const B = getBlocks();
    if (world.getBlock(lx, ly, lz) !== B.LAVA) return false;
    const lavaMeta = world.getMeta(lx, ly, lz);
    const resultId = isSource(lavaMeta) ? B.OBSIDIAN : B.COBBLESTONE;
    const changed = world.setBlock(lx, ly, lz, resultId, 0, {
      recordMod: true,
      triggerFluid: false,
      entities: entities,
    });
    if (!changed) return false;
    emitReactionEffects(world, lx, ly, lz, resultId, entities, audio);
    scheduleNeighborFluids(world, lx, ly, lz, false);
    return true;
  }

  function convertWaterToStone(world, wx, wy, wz, entities, audio) {
    const B = getBlocks();
    if (world.getBlock(wx, wy, wz) !== B.WATER) return false;
    const resultId = B.STONE;
    const changed = world.setBlock(wx, wy, wz, resultId, 0, {
      recordMod: true,
      triggerFluid: false,
      entities: entities,
    });
    if (!changed) return false;
    emitReactionEffects(world, wx, wy, wz, resultId, entities, audio);
    scheduleNeighborFluids(world, wx, wy, wz, false);
    return true;
  }

  function checkReactionsAt(world, x, y, z, entities, audio) {
    const B = getBlocks();
    const ix = Math.floor(x);
    const iy = Math.floor(y);
    const iz = Math.floor(z);
    const id = world.getBlock(ix, iy, iz);
    if (id !== B.WATER && id !== B.LAVA) return 0;

    let reactions = 0;

    if (id === B.LAVA) {
      // 1. Horizontal or top water touching lava -> Obsidian (source) or Cobblestone (flowing)
      let touchedWater = (world.getBlock(ix, iy + 1, iz) === B.WATER);
      if (!touchedWater) {
        for (let d = 0; d < 4; d++) {
          if (world.getBlock(ix + HORIZ_DIRS[d][0], iy, iz + HORIZ_DIRS[d][1]) === B.WATER) {
            touchedWater = true;
            break;
          }
        }
      }
      if (touchedWater) {
        if (convertLavaToRock(world, ix, iy, iz, entities, audio)) {
          reactions++;
        }
        return reactions;
      }

      // 2. Lava directly above water -> Stone (replaces water below)
      if (iy > 0 && world.getBlock(ix, iy - 1, iz) === B.WATER) {
        if (convertWaterToStone(world, ix, iy - 1, iz, entities, audio)) {
          reactions++;
        }
      }
    } else if (id === B.WATER) {
      // 1. Lava directly above this water -> Stone
      if (world.getBlock(ix, iy + 1, iz) === B.LAVA) {
        if (convertWaterToStone(world, ix, iy, iz, entities, audio)) {
          reactions++;
        }
        return reactions;
      }

      // 2. Horizontal or below lava touched by water -> Obsidian (source) or Cobblestone (flowing)
      for (let d = 0; d < 4; d++) {
        const nx = ix + HORIZ_DIRS[d][0];
        const nz = iz + HORIZ_DIRS[d][1];
        if (world.getBlock(nx, iy, nz) === B.LAVA) {
          if (convertLavaToRock(world, nx, iy, nz, entities, audio)) {
            reactions++;
          }
        }
      }
      if (iy > 0 && world.getBlock(ix, iy - 1, iz) === B.LAVA) {
        if (convertLavaToRock(world, ix, iy - 1, iz, entities, audio)) {
          reactions++;
        }
      }
    }

    return reactions;
  }

  function isDropOffBelow(world, x, y, z, fluidId) {
    if (y <= 1) return false;
    const belowId = world.getBlock(x, y - 1, z);
    if (isFluidReplaceable(belowId)) return true;
    if (belowId === fluidId && !isSource(world.getMeta(x, y - 1, z))) return true;
    return false;
  }

  function canHorizontallyFlowInto(world, x, y, z, fluidId, spreadLevel) {
    if (!world.getChunk(x >> 4, z >> 4)) return false;
    const B = getBlocks();
    const id = world.getBlock(x, y, z);
    if (isFluidReplaceable(id)) return true;
    // Allow flowing toward opposite fluid to trigger reaction
    if (fluidId === B.WATER && id === B.LAVA) return true;
    if (fluidId === B.LAVA && id === B.WATER) return true;
    if (id === fluidId) {
      const m = world.getMeta(x, y, z);
      if (!isSource(m) && !isFalling(m) && getFluidLevel(m) > spreadLevel) {
        return true;
      }
    }
    return false;
  }

  /**
   * Java-authentic shortest-path drop-off seeking (bounded BFS up to maxSearch blocks).
   * Returns subset of HORIZ_DIRS indices that minimize distance to a drop-off,
   * or all valid directions when no drop-off exists within range.
   */
  function findPreferredSpreadDirs(world, x, y, z, fluidId, spreadLevel) {
    const B = getBlocks();
    const maxSearch = (fluidId === B.LAVA && world.dimension !== 'nether') ? 2 : 4;
    const dists = [Infinity, Infinity, Infinity, Infinity];
    let minDist = Infinity;

    function searchDropOff(sx, sz, fromDirIdx, depth) {
      if (!world.getChunk(sx >> 4, sz >> 4)) return Infinity;
      const bid = world.getBlock(sx, y, sz);
      if (!isFluidReplaceable(bid) && bid !== fluidId) return Infinity;
      if (isDropOffBelow(world, sx, y, sz, fluidId)) return depth;
      if (depth >= maxSearch) return Infinity;

      let best = Infinity;
      for (let d = 0; d < 4; d++) {
        // Avoid stepping straight back to previous cell
        if ((d ^ 1) === fromDirIdx) continue;
        const nx = sx + HORIZ_DIRS[d][0];
        const nz = sz + HORIZ_DIRS[d][1];
        const r = searchDropOff(nx, nz, d, depth + 1);
        if (r < best) best = r;
        if (best <= depth + 1) break;
      }
      return best;
    }

    for (let d = 0; d < 4; d++) {
      const nx = x + HORIZ_DIRS[d][0];
      const nz = z + HORIZ_DIRS[d][1];
      if (!canHorizontallyFlowInto(world, nx, y, nz, fluidId, spreadLevel)) continue;
      // Opposite fluid reaction should always proceed immediately
      const nbId = world.getBlock(nx, y, nz);
      if ((fluidId === B.WATER && nbId === B.LAVA) || (fluidId === B.LAVA && nbId === B.WATER)) {
        dists[d] = 0;
        minDist = 0;
        continue;
      }
      const dist = searchDropOff(nx, nz, d, 1);
      dists[d] = dist;
      if (dist < minDist) minDist = dist;
    }

    const chosen = [];
    for (let d = 0; d < 4; d++) {
      const nx = x + HORIZ_DIRS[d][0];
      const nz = z + HORIZ_DIRS[d][1];
      if (!canHorizontallyFlowInto(world, nx, y, nz, fluidId, spreadLevel)) continue;
      if (minDist === Infinity || dists[d] <= minDist) {
        chosen.push(d);
      }
    }
    return chosen;
  }

  function updateFluidCell(world, x, y, z, fluidId, entities, audio) {
    const B = getBlocks();
    const curId = world.getBlock(x, y, z);
    if (curId !== fluidId) return;

    // 1. Check Lava + Water reactions first
    const reacted = checkReactionsAt(world, x, y, z, entities, audio);
    if (reacted > 0 && world.getBlock(x, y, z) !== fluidId) {
      return;
    }

    let curMeta = world.getMeta(x, y, z) & 15;
    const dropOff = getDropOff(world, fluidId);

    // 2. Non-source fluid: recalculate level, check infinite water rule, or drain
    if (!isSource(curMeta)) {
      let minNeighborLevel = 8;
      let adjacentSources = 0;

      for (let d = 0; d < 4; d++) {
        const nx = x + HORIZ_DIRS[d][0];
        const nz = z + HORIZ_DIRS[d][1];
        if (!world.getChunk(nx >> 4, nz >> 4)) continue;
        if (world.getBlock(nx, y, nz) !== fluidId) continue;
        const nm = world.getMeta(nx, y, nz) & 15;
        if (isSource(nm)) {
          adjacentSources++;
          minNeighborLevel = 0;
        } else if (isFalling(nm)) {
          // A falling column feeds horizontally only when supported (hit ground/pool)
          if (!isDropOffBelow(world, nx, y, nz, fluidId)) {
            if (0 < minNeighborLevel) minNeighborLevel = 0;
          }
        } else {
          const nl = getFluidLevel(nm);
          if (nl < minNeighborLevel) minNeighborLevel = nl;
        }
      }

      // Infinite Water Source Rule: 2+ adjacent water sources over solid or water source -> water source
      if (fluidId === B.WATER && adjacentSources >= 2 && y > 0) {
        const belowId = world.getBlock(x, y - 1, z);
        const belowMeta = world.getMeta(x, y - 1, z) & 15;
        const solidFloor = typeof world.isSolid === 'function' ? world.isSolid(x, y - 1, z) : false;
        const waterSourceFloor = (belowId === B.WATER && isSource(belowMeta));
        if (solidFloor || waterSourceFloor) {
          world.setMeta(x, y, z, 0, { recordMod: true, skipRelight: true });
          curMeta = 0;
          scheduleNeighborFluids(world, x, y, z, false);
        }
      }

      if (!isSource(curMeta)) {
        const hasSameAbove = world.getBlock(x, y + 1, z) === fluidId;
        let nextMeta;
        if (hasSameAbove) {
          nextMeta = FALLING_BIT;
        } else {
          const nextLevel = minNeighborLevel + dropOff;
          if (nextLevel > 7) {
            // Drain this cell completely to AIR and cascade drain to neighbors & below
            world.setBlock(x, y, z, B.AIR, 0, {
              recordMod: true,
              triggerFluid: false,
              entities: entities,
            });
            scheduleNeighborFluids(world, x, y, z, false);
            return;
          }
          nextMeta = nextLevel;
        }

        if (nextMeta !== curMeta) {
          const receded = (
            (isFalling(curMeta) && !isFalling(nextMeta)) ||
            (!isFalling(curMeta) && !isFalling(nextMeta) && getFluidLevel(nextMeta) > getFluidLevel(curMeta))
          );
          world.setMeta(x, y, z, nextMeta, { recordMod: true, skipRelight: true });
          curMeta = nextMeta;
          scheduleCell(world, x, y, z, fluidId);
          scheduleNeighborFluids(world, x, y, z, false);
          if (receded) {
            // Let drain propagate smoothly without re-spreading forward on the same tick
            return;
          }
        }
      }
    }

    // 3. Downward flow (highest priority)
    if (y > 1) {
      const belowId = world.getBlock(x, y - 1, z);
      if (fluidId === B.LAVA && belowId === B.WATER) {
        convertWaterToStone(world, x, y - 1, z, entities, audio);
      } else if (fluidId === B.WATER && belowId === B.LAVA) {
        convertLavaToRock(world, x, y - 1, z, entities, audio);
      } else if (isDropOffBelow(world, x, y, z, fluidId)) {
        const belowMeta = world.getMeta(x, y - 1, z) & 15;
        if (belowId !== fluidId || !isFalling(belowMeta)) {
          if (belowId !== B.AIR && belowId !== fluidId) {
            handleFluidWashAway(world, x, y - 1, z, belowId, belowMeta, fluidId, entities, audio);
          }
          world.setBlock(x, y - 1, z, fluidId, FALLING_BIT, {
            recordMod: true,
            triggerFluid: false,
            entities: entities,
          });
          checkReactionsAt(world, x, y - 1, z, entities, audio);
          scheduleCell(world, x, y - 1, z, fluidId);
        }
        // Over an open drop-off, Java fluids flow straight down instead of overshooting sideways
        return;
      }
    }

    // 4. Horizontal spread
    const spreadLevel = (isSource(curMeta) || isFalling(curMeta))
      ? dropOff
      : (getFluidLevel(curMeta) + dropOff);
    if (spreadLevel > 7) return;

    const dirs = findPreferredSpreadDirs(world, x, y, z, fluidId, spreadLevel);
    for (let i = 0; i < dirs.length; i++) {
      const d = dirs[i];
      const nx = x + HORIZ_DIRS[d][0];
      const nz = z + HORIZ_DIRS[d][1];
      if (!world.getChunk(nx >> 4, nz >> 4)) continue;

      const nbId = world.getBlock(nx, y, nz);
      if (fluidId === B.WATER && nbId === B.LAVA) {
        convertLavaToRock(world, nx, y, nz, entities, audio);
        continue;
      }
      if (fluidId === B.LAVA && nbId === B.WATER) {
        convertLavaToRock(world, x, y, z, entities, audio);
        return;
      }

      if (isFluidReplaceable(nbId)) {
        // Check infinite water creation directly on entry if 2+ water sources border (nx, y, nz)
        let targetMeta = spreadLevel;
        if (fluidId === B.WATER && y > 0) {
          let srcN = 0;
          for (let k = 0; k < 4; k++) {
            const sx = nx + HORIZ_DIRS[k][0];
            const sz = nz + HORIZ_DIRS[k][1];
            if (world.getBlock(sx, y, sz) === B.WATER && isSource(world.getMeta(sx, y, sz))) {
              srcN++;
            }
          }
          if (srcN >= 2) {
            const flId = world.getBlock(nx, y - 1, nz);
            const flMeta = world.getMeta(nx, y - 1, nz) & 15;
            const solidFl = typeof world.isSolid === 'function' ? world.isSolid(nx, y - 1, nz) : false;
            if (solidFl || (flId === B.WATER && isSource(flMeta))) {
              targetMeta = 0;
            }
          }
        }

        if (nbId !== B.AIR && nbId !== fluidId) {
          handleFluidWashAway(world, nx, y, nz, nbId, world.getMeta(nx, y, nz), fluidId, entities, audio);
        }

        world.setBlock(nx, y, nz, fluidId, targetMeta, {
          recordMod: true,
          triggerFluid: false,
          entities: entities,
        });
        const r = checkReactionsAt(world, nx, y, nz, entities, audio);
        if (r === 0 || world.getBlock(nx, y, nz) === fluidId) {
          scheduleCell(world, nx, y, nz, fluidId);
          if (fluidId === B.LAVA) {
            trackNearbyIce(world, nx, y, nz, 4);
          }
        }
      } else if (nbId === fluidId) {
        const nbMeta = world.getMeta(nx, y, nz) & 15;
        if (!isSource(nbMeta) && !isFalling(nbMeta) && getFluidLevel(nbMeta) > spreadLevel) {
          world.setMeta(nx, y, nz, spreadLevel, { recordMod: true, skipRelight: true });
          scheduleCell(world, nx, y, nz, fluidId);
        }
      }
    }
  }

  // =========================================================================
  // Ice Melting & Ice Breaking (Authentic Java Edition Rules)
  // =========================================================================

  /**
   * Computes effective block light reaching an ICE block.
   * Compensates for lighting.js assigning opacity=2 to ICE (Java uses opacity=1)
   * while respecting solid light-blocking walls and ignoring skylight.
   */
  function getEffectiveBlockLightAt(world, x, y, z) {
    const ix = Math.floor(x);
    const iy = Math.floor(y);
    const iz = Math.floor(z);
    const chunk = world.getChunk(ix >> 4, iz >> 4);
    if (!chunk) return 0;

    if (chunk.lit && typeof world.getBlockLight === 'function') {
      let best = world.getBlockLight(ix, iy, iz);
      for (let d = 0; d < ALL_DIRS.length; d++) {
        const nx = ix + ALL_DIRS[d][0];
        const ny = iy + ALL_DIRS[d][1];
        const nz = iz + ALL_DIRS[d][2];
        const nbBlk = world.getBlockLight(nx, ny, nz);
        if (nbBlk - 1 > best) best = nbBlk - 1;
      }
      return best;
    }

    // Fallback when chunk lighting hasn't been computed yet (e.g., synthetic unlit test chunk)
    let fallbackLight = 0;
    for (let dy = -3; dy <= 3; dy++) {
      for (let dz = -3; dz <= 3; dz++) {
        for (let dx = -3; dx <= 3; dx++) {
          const dist = Math.abs(dx) + Math.abs(dy) + Math.abs(dz);
          if (dist === 0 || dist > 3) continue;
          const nid = world.getBlock(ix + dx, iy + dy, iz + dz);
          const nMeta = world.getMeta(ix + dx, iy + dy, iz + dz);
          if (!isStrongHeatEmitter(nid, nMeta)) continue;
          const emit = (MC.Lighting && typeof MC.Lighting.getEmission === 'function')
            ? MC.Lighting.getEmission(nid, nMeta)
            : 15;
          const level = emit - dist;
          if (level > fallbackLight) fallbackLight = level;
        }
      }
    }
    return fallbackLight;
  }

  function shouldMeltIceAt(world, x, y, z) {
    const B = getBlocks();
    const ix = Math.floor(x);
    const iy = Math.floor(y);
    const iz = Math.floor(z);
    if (world.getBlock(ix, iy, iz) !== B.ICE) return false;
    return getEffectiveBlockLightAt(world, ix, iy, iz) > ICE_MELT_LIGHT_THRESHOLD;
  }

  function tryMeltIceAt(world, x, y, z, opts) {
    const B = getBlocks();
    const ix = Math.floor(x);
    const iy = Math.floor(y);
    const iz = Math.floor(z);
    if (world.getBlock(ix, iy, iz) !== B.ICE) return false;

    const force = !!(opts && opts.force);
    if (!force && !shouldMeltIceAt(world, ix, iy, iz)) {
      return false;
    }

    const entities = (opts && opts.entities) || world.entities || world._lastEntities || null;
    const audio = (opts && opts.audio) || MC.Audio || null;

    // In the Nether, melting ice evaporates to AIR instead of creating water
    const nextId = world.dimension === 'nether' ? B.AIR : B.WATER;
    const changed = world.setBlock(ix, iy, iz, nextId, 0, {
      recordMod: true,
      triggerFluid: true,
      entities: entities,
      audio: audio,
    });
    if (!changed) return false;

    if (nextId === B.WATER) {
      checkReactionsAt(world, ix, iy, iz, entities, audio);
    }
    return true;
  }

  function trackNearbyIce(world, cx, cy, cz, radius) {
    const B = getBlocks();
    const r = radius || 4;
    const maxY = (MC.CONST && MC.CONST.CHUNK_Y) || 128;
    const state = getState(world);

    for (let dy = -r; dy <= r; dy++) {
      const y = cy + dy;
      if (y < 0 || y >= maxY) continue;
      for (let dz = -r; dz <= r; dz++) {
        for (let dx = -r; dx <= r; dx++) {
          if (Math.abs(dx) + Math.abs(dy) + Math.abs(dz) > r) continue;
          const x = cx + dx;
          const z = cz + dz;
          if (!world.getChunk(x >> 4, z >> 4)) continue;
          if (world.getBlock(x, y, z) === B.ICE) {
            const k = posKey(x, y, z);
            if (!state.trackedIce.has(k) && state.trackedIce.size < 512) {
              state.trackedIce.set(k, { x: x, y: y, z: z, timer: ICE_MELT_DELAY_SEC });
            }
          }
        }
      }
    }
  }

  function tickIceMelting(world, dt, playerPos, entities, audio) {
    const B = getBlocks();
    const state = getState(world);

    // 1. Advance tracked hot-ice timers
    if (state.trackedIce.size > 0) {
      const toRemove = [];
      state.trackedIce.forEach((entry, key) => {
        if (!world.getChunk(entry.x >> 4, entry.z >> 4)) {
          toRemove.push(key);
          return;
        }
        if (world.getBlock(entry.x, entry.y, entry.z) !== B.ICE) {
          toRemove.push(key);
          return;
        }
        if (!shouldMeltIceAt(world, entry.x, entry.y, entry.z)) {
          toRemove.push(key);
          return;
        }
        entry.timer -= dt;
        if (entry.timer <= 0) {
          tryMeltIceAt(world, entry.x, entry.y, entry.z, {
            force: true,
            entities: entities,
            audio: audio,
          });
          toRemove.push(key);
        }
      });
      for (let i = 0; i < toRemove.length; i++) {
        state.trackedIce.delete(toRemove[i]);
      }
    }

    // 2. Periodic random-tick & local scan around player for worldgen ice near heat sources
    if (playerPos) {
      state.iceScanAccum += dt;
      if (state.iceScanAccum >= ICE_SCAN_INTERVAL_SEC) {
        state.iceScanAccum -= ICE_SCAN_INTERVAL_SEC;
        const px = Array.isArray(playerPos) ? playerPos[0] : playerPos.x;
        const py = Array.isArray(playerPos) ? playerPos[1] : playerPos.y;
        const pz = Array.isArray(playerPos) ? playerPos[2] : playerPos.z;
        const maxY = (MC.CONST && MC.CONST.CHUNK_Y) || 128;

        if (typeof px === 'number' && typeof pz === 'number') {
          const baseY = typeof py === 'number' ? py : 64;
          for (let s = 0; s < 16; s++) {
            const wx = Math.floor(px + (Math.random() - 0.5) * 24);
            const wy = Math.max(1, Math.min(maxY - 2, Math.floor(baseY + (Math.random() - 0.5) * 14)));
            const wz = Math.floor(pz + (Math.random() - 0.5) * 24);
            if (!world.getChunk(wx >> 4, wz >> 4)) continue;
            if (world.getBlock(wx, wy, wz) === B.ICE && shouldMeltIceAt(world, wx, wy, wz)) {
              const k = posKey(wx, wy, wz);
              if (!state.trackedIce.has(k) && state.trackedIce.size < 512) {
                state.trackedIce.set(k, { x: wx, y: wy, z: wz, timer: ICE_MELT_DELAY_SEC });
              }
            }
          }
        }
      }
    }
  }

  /**
   * Authentic Java Edition ice-break handler.
   * Breaking Ice without Silk Touch (in non-Creative, non-Nether) turns it into a Water source
   * block and triggers flow when there is a solid or liquid block directly beneath it.
   *
   * Returns true if the block was turned into a Water source, false if left as Air.
   */
  function onIceBroken(world, x, y, z, opts) {
    const B = getBlocks();
    const ix = Math.floor(x);
    const iy = Math.floor(y);
    const iz = Math.floor(z);
    const o = opts || {};

    if (o.hasSilkTouch || o.isCreative) {
      if (world.getBlock(ix, iy, iz) === B.ICE) {
        world.setBlock(ix, iy, iz, B.AIR, 0, { recordMod: true, entities: o.entities });
      }
      return false;
    }

    if (world.dimension === 'nether') {
      if (world.getBlock(ix, iy, iz) === B.ICE) {
        world.setBlock(ix, iy, iz, B.AIR, 0, { recordMod: true, entities: o.entities });
      }
      return false;
    }

    const supported = isSolidOrLiquid(world, ix, iy - 1, iz);
    if (!supported) {
      if (world.getBlock(ix, iy, iz) === B.ICE) {
        world.setBlock(ix, iy, iz, B.AIR, 0, { recordMod: true, entities: o.entities });
      }
      return false;
    }

    // Turn into Water source (meta = 0) and trigger flow + reactions
    world.setBlock(ix, iy, iz, B.WATER, 0, {
      recordMod: true,
      triggerFluid: true,
      entities: o.entities,
      audio: o.audio,
    });
    checkReactionsAt(world, ix, iy, iz, o.entities, o.audio);
    return true;
  }

  // =========================================================================
  // Bucket Helpers (Source-only scoop & source placement)
  // =========================================================================

  function canScoopFluid(world, x, y, z) {
    const B = getBlocks();
    const I = getItems();
    const ix = Math.floor(x);
    const iy = Math.floor(y);
    const iz = Math.floor(z);
    const id = world.getBlock(ix, iy, iz);
    if (id !== B.WATER && id !== B.LAVA) return null;
    const meta = world.getMeta(ix, iy, iz);
    if (!isSource(meta)) return null;
    const isW = id === B.WATER;
    return {
      fluid: isW ? 'water' : 'lava',
      blockId: id,
      itemId: isW ? I.WATER_BUCKET : I.LAVA_BUCKET,
      x: ix,
      y: iy,
      z: iz,
    };
  }

  function scoopFluid(world, x, y, z, opts) {
    const B = getBlocks();
    const info = canScoopFluid(world, x, y, z);
    if (!info) return null;
    const entities = opts && opts.entities;
    world.setBlock(info.x, info.y, info.z, B.AIR, 0, {
      recordMod: true,
      triggerFluid: true,
      entities: entities,
    });
    return {
      ok: true,
      fluid: info.fluid,
      blockId: info.blockId,
      itemId: info.itemId,
      x: info.x,
      y: info.y,
      z: info.z,
    };
  }

  function placeFluid(world, x, y, z, fluidId, opts) {
    const B = getBlocks();
    const ix = Math.floor(x);
    const iy = Math.floor(y);
    const iz = Math.floor(z);
    if (fluidId !== B.WATER && fluidId !== B.LAVA) {
      return { ok: false, placed: false, reacted: false, evaporated: false };
    }
    const existing = world.getBlock(ix, iy, iz);
    if (!isFluidReplaceable(existing) && existing !== B.WATER && existing !== B.LAVA) {
      return { ok: false, placed: false, reacted: false, evaporated: false };
    }
    const entities = opts && opts.entities;
    const audio = opts && opts.audio;

    // Authentic Java Edition: placing water in the Nether immediately evaporates with fizz & smoke!
    if (fluidId === B.WATER && world && world.dimension === 'nether') {
      emitReactionEffects(world, ix, iy, iz, B.AIR, entities, audio);
      return {
        ok: true,
        placed: false,
        evaporated: true,
        reacted: false,
        fluid: 'water',
        pos: [ix, iy, iz],
      };
    }

    if (existing !== B.AIR && existing !== B.WATER && existing !== B.LAVA) {
      handleFluidWashAway(world, ix, iy, iz, existing, world.getMeta(ix, iy, iz), fluidId, entities, audio);
    }

    world.setBlock(ix, iy, iz, fluidId, 0, {
      recordMod: true,
      triggerFluid: true,
      entities: entities,
      audio: audio,
    });
    const reacted = world.getBlock(ix, iy, iz) !== fluidId || checkReactionsAt(world, ix, iy, iz, entities, audio) > 0;
    return {
      ok: true,
      placed: true,
      evaporated: false,
      reacted: reacted,
      fluid: fluidId === B.WATER ? 'water' : 'lava',
      pos: [ix, iy, iz],
    };
  }

  // =========================================================================
  // World Lifecycle Hooks (onBlockChanged, tick, clearQueues)
  // =========================================================================

  function onBlockChanged(world, x, y, z, oldId, oldMeta, newId, newMeta, opts) {
    const B = getBlocks();
    const ix = x | 0;
    const iy = y | 0;
    const iz = z | 0;
    const triggerFluid = !opts || opts.triggerFluid !== false;
    const entities = (opts && opts.entities) || world.entities || world._lastEntities || null;
    const audio = (opts && opts.audio) || MC.Audio || null;

    if (triggerFluid) {
      if (newId === B.WATER || newId === B.LAVA) {
        // Check immediate reactions (e.g. bucket placed next to opposite fluid)
        checkReactionsAt(world, ix, iy, iz, entities, audio);
        if (world.getBlock(ix, iy, iz) === newId) {
          scheduleCell(world, ix, iy, iz, newId);
        }
        // Wake adjacent same-fluid cells (e.g., placing 2nd water source for infinite water)
        scheduleNeighborFluids(world, ix, iy, iz, false);
      } else {
        // Block was broken or replaced (could be removed fluid source or opened trench wall)
        if (oldId === B.WATER || oldId === B.LAVA || isFluidReplaceable(newId)) {
          scheduleNeighborFluids(world, ix, iy, iz, false);
        } else {
          // Solid block placed: might have blocked a fluid flow path or created a floor under water
          scheduleNeighborFluids(world, ix, iy, iz, false);
        }
      }
    }

    // Track hot ice whenever a heat/light source or ice block is placed
    if (newId === B.ICE) {
      if (shouldMeltIceAt(world, ix, iy, iz)) {
        const state = getState(world);
        const k = posKey(ix, iy, iz);
        if (!state.trackedIce.has(k) && state.trackedIce.size < 512) {
          state.trackedIce.set(k, { x: ix, y: iy, z: iz, timer: ICE_MELT_DELAY_SEC });
        }
      }
    } else if (isStrongHeatEmitter(newId, newMeta)) {
      trackNearbyIce(world, ix, iy, iz, 4);
    }
  }

  function processQueue(world, queue, fluidId, dt, entities, audio) {
    if (queue.size === 0) return 0;

    // Collect ready entries first so newly scheduled entries wait for the next tick interval
    const ready = [];
    queue.forEach((entry, key) => {
      entry.delay -= dt;
      if (entry.delay <= 1e-9 && ready.length < MAX_UPDATES_PER_TICK) {
        ready.push([key, entry]);
      }
    });

    for (let i = 0; i < ready.length; i++) {
      queue.delete(ready[i][0]);
    }
    for (let i = 0; i < ready.length; i++) {
      const e = ready[i][1];
      if (!world.getChunk(e.x >> 4, e.z >> 4)) continue;
      updateFluidCell(world, e.x, e.y, e.z, fluidId, entities, audio);
    }
    return ready.length;
  }

  function tick(world, dt, playerPos, entities, audio) {
    const safeDt = Math.max(0, dt || 0);
    if (safeDt <= 0) return;

    const B = getBlocks();
    const state = getState(world);
    const ent = entities || world.entities || world._lastEntities || null;
    const aud = audio || MC.Audio || null;

    processQueue(world, state.waterQueue, B.WATER, safeDt, ent, aud);
    processQueue(world, state.lavaQueue, B.LAVA, safeDt, ent, aud);
    tickIceMelting(world, safeDt, playerPos, ent, aud);
  }

  function clearQueues(world) {
    if (!world || !world._fluidState) return;
    world._fluidState.waterQueue.clear();
    world._fluidState.lavaQueue.clear();
    world._fluidState.trackedIce.clear();
    world._fluidState.iceScanAccum = 0;
  }

  function getQueueCounts(world) {
    const s = getState(world);
    return {
      water: s.waterQueue.size,
      lava: s.lavaQueue.size,
      trackedIce: s.trackedIce.size,
    };
  }

  MC.Fluids = {
    FALLING_BIT: FALLING_BIT,
    LEVEL_MASK: LEVEL_MASK,
    WATER_TICK_SEC: WATER_TICK_SEC,
    LAVA_OVERWORLD_TICK_SEC: LAVA_OVERWORLD_TICK_SEC,
    LAVA_NETHER_TICK_SEC: LAVA_NETHER_TICK_SEC,
    ICE_MELT_LIGHT_THRESHOLD: ICE_MELT_LIGHT_THRESHOLD,
    ICE_MELT_DELAY_SEC: ICE_MELT_DELAY_SEC,
    isFluid: isFluid,
    isSource: isSource,
    isFalling: isFalling,
    getFluidLevel: getFluidLevel,
    getFluidHeight: getFluidHeight,
    getFluidCornerHeight: getFluidCornerHeight,
    getDropOff: getDropOff,
    getTickInterval: getTickInterval,
    isFluidReplaceable: isFluidReplaceable,
    isSolidOrLiquid: isSolidOrLiquid,
    isSlipperyBlock: isSlipperyBlock,
    getGroundPhysics: getGroundPhysics,
    getFluidFlowVector: getFluidFlowVector,
    getBubbleColumnEffect: getBubbleColumnEffect,
    isItemFireproof: isItemFireproof,
    handleFluidWashAway: handleFluidWashAway,
    scheduleCell: scheduleCell,
    scheduleNeighborFluids: scheduleNeighborFluids,
    checkReactionsAt: checkReactionsAt,
    getEffectiveBlockLightAt: getEffectiveBlockLightAt,
    shouldMeltIceAt: shouldMeltIceAt,
    tryMeltIceAt: tryMeltIceAt,
    trackNearbyIce: trackNearbyIce,
    tickIceMelting: tickIceMelting,
    onIceBroken: onIceBroken,
    canScoopFluid: canScoopFluid,
    scoopFluid: scoopFluid,
    placeFluid: placeFluid,
    onBlockChanged: onBlockChanged,
    tick: tick,
    clearQueues: clearQueues,
    getQueueCounts: getQueueCounts,
  };
})(window.MC = window.MC || {});
