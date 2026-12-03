(function (MC) {
  'use strict';

  const CONST = MC.CONST || {
    CHUNK_X: 16,
    CHUNK_Y: 128,
    CHUNK_Z: 16,
    SEA_LEVEL: 44,
    DEFAULT_RENDER_DIST: 6,
    MAX_LIGHT: 15,
  };

  const CHUNK_X = CONST.CHUNK_X;
  const CHUNK_Y = CONST.CHUNK_Y;
  const CHUNK_Z = CONST.CHUNK_Z;
  const SEA_LEVEL = CONST.SEA_LEVEL;
  const CHUNK_VOL = CHUNK_X * CHUNK_Y * CHUNK_Z;

  const spiralCache = new Map();

  function getSpiralOffsets(radius) {
    const r = Math.max(0, radius | 0);
    let list = spiralCache.get(r);
    if (list) return list;
    list = [];
    const maxDistSq = (r + 0.5) * (r + 0.5);
    for (let dz = -r; dz <= r; dz++) {
      for (let dx = -r; dx <= r; dx++) {
        const d2 = dx * dx + dz * dz;
        if (d2 <= maxDistSq) {
          list.push([dx, dz, d2]);
        }
      }
    }
    list.sort((a, b) => a[2] - b[2] || Math.abs(a[0]) - Math.abs(b[0]) || Math.abs(a[1]) - Math.abs(b[1]));
    spiralCache.set(r, list);
    return list;
  }

  function cloneData(obj) {
    if (obj === null || obj === undefined || typeof obj !== 'object') return obj;
    try {
      return JSON.parse(JSON.stringify(obj));
    } catch (_) {
      return Object.assign({}, obj);
    }
  }

  function getNowMs() {
    if (typeof performance !== 'undefined' && typeof performance.now === 'function') {
      return performance.now();
    }
    return Date.now();
  }

  function createChunkObject(cx, cz, dimension) {
    return {
      cx: cx | 0,
      cz: cz | 0,
      key: (cx | 0) + ',' + (cz | 0),
      dimension: dimension || 'overworld',
      blocks: new Uint8Array(CHUNK_VOL),
      light: new Uint8Array(CHUNK_VOL),
      biomes: new Uint8Array(CHUNK_X * CHUNK_Z),
      pendingChests: [],
      generated: false,
      lit: false,
      dirty: true,
      urgent: false,
      modified: false,
    };
  }

  function createDimStore() {
    return {
      modifications: new Map(), // chunkKey -> Map<idx, blockId>
      blockEntities: new Map(), // "wx,wy,wz" -> data
      furnacePositions: new Set(), // "wx,wy,wz"
    };
  }

  function makeSeededRng(seed) {
    if (MC.Noise && typeof MC.Noise.mulberry32 === 'function') {
      return MC.Noise.mulberry32(seed >>> 0);
    }
    let a = (seed | 0) >>> 0;
    return function () {
      a = (a + 0x6d2b79f5) | 0;
      let t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  function buildLootChest(lootTable, seed) {
    const BLK = MC.BLOCKS || {};
    const I = MC.ITEMS || {};
    const chest = (MC.Chest && typeof MC.Chest.create === 'function')
      ? MC.Chest.create()
      : { type: 'chest', slots: new Array(27).fill(null) };
    const rng = makeSeededRng(seed || 1337);
    const randInt = (lo, hi) => lo + Math.floor(rng() * (hi - lo + 1));

    let guaranteed = [];
    let pool = [];

    if (lootTable === 'village') {
      guaranteed = [
        { id: I.BREAD, min: 2, max: 5 },
        { id: I.APPLE, min: 2, max: 4 },
        { id: BLK.OAK_LOG, min: 4, max: 10 },
        { id: BLK.TORCH, min: 4, max: 10 },
      ];
      pool = [
        { id: I.IRON_INGOT, min: 1, max: 4 },
        { id: I.COAL, min: 3, max: 8 },
        { id: I.ARROW, min: 4, max: 12 },
        { id: I.STICK, min: 4, max: 8 },
        { id: I.LEATHER_CHESTPLATE, min: 1, max: 1 },
        { id: I.STONE_PICKAXE, min: 1, max: 1 },
        { id: I.BUCKET, min: 1, max: 1 },
      ];
    } else if (lootTable === 'desert_temple') {
      guaranteed = [
        { id: I.GOLD_INGOT, min: 2, max: 6 },
        { id: I.IRON_INGOT, min: 2, max: 5 },
        { id: I.DIAMOND, min: 1, max: 3 },
        { id: I.BONE, min: 3, max: 8 },
      ];
      pool = [
        { id: I.ARROW, min: 6, max: 16 },
        { id: I.FLINT_AND_STEEL, min: 1, max: 1 },
        { id: I.BOW, min: 1, max: 1 },
        { id: I.BREAD, min: 2, max: 5 },
        { id: I.IRON_HELMET, min: 1, max: 1 },
        { id: I.LEATHER, min: 2, max: 5 },
        { id: BLK.OBSIDIAN, min: 2, max: 4 },
      ];
    } else {
      // 'dungeon'
      guaranteed = [
        { id: I.IRON_INGOT, min: 2, max: 6 },
        { id: I.COAL, min: 4, max: 10 },
        { id: I.BONE, min: 2, max: 6 },
        { id: I.BREAD, min: 2, max: 4 },
      ];
      pool = [
        { id: I.GOLD_INGOT, min: 1, max: 4 },
        { id: I.DIAMOND, min: 1, max: 2 },
        { id: I.REDSTONE, min: 4, max: 10 },
        { id: I.ARROW, min: 4, max: 12 },
        { id: I.BUCKET, min: 1, max: 1 },
        { id: BLK.MOSSY_COBBLE, min: 4, max: 8 },
        { id: I.IRON_SWORD, min: 1, max: 1 },
      ];
    }

    const items = [];
    for (let i = 0; i < guaranteed.length; i++) {
      const g = guaranteed[i];
      if (g.id) items.push({ id: g.id, count: randInt(g.min, g.max) });
    }
    const extraCount = randInt(2, 4);
    for (let i = 0; i < extraCount && pool.length > 0; i++) {
      const pick = pool[Math.floor(rng() * pool.length)];
      if (pick && pick.id) {
        items.push({ id: pick.id, count: randInt(pick.min, pick.max) });
      }
    }

    // Place items into deterministic scattered chest slots (0..26)
    const usedSlots = new Set();
    for (let i = 0; i < items.length; i++) {
      const it = items[i];
      const info = MC.Registry && MC.Registry.getItemInfo ? MC.Registry.getItemInfo(it.id) : null;
      const slotObj = { id: it.id, count: it.count };
      if (info && info.durability > 0) slotObj.durability = info.durability;

      let slotIdx = Math.floor(rng() * 27);
      for (let tries = 0; tries < 27 && usedSlots.has(slotIdx); tries++) {
        slotIdx = (slotIdx + 1) % 27;
      }
      usedSlots.add(slotIdx);
      chest.slots[slotIdx] = slotObj;
    }

    return chest;
  }

  function World(seed) {
    this.generator = new MC.WorldGen(seed);
    this.seed = this.generator.seed;
    this.dimension = 'overworld';
    this._dimStores = {
      overworld: createDimStore(),
      nether: createDimStore(),
    };
    this.chunks = new Map();
    this.modifications = this._dimStores.overworld.modifications;
    this.blockEntities = this._dimStores.overworld.blockEntities;
    this.furnacePositions = this._dimStores.overworld.furnacePositions;
    this._waterQueue = [];
    this._waterQueuedKeys = new Set();
    this._fluidReactQueue = [];
    this._fluidReactKeys = new Set();
    this._lastEntities = null;
    this._waterAccum = 0;
    this._grassAccum = 0;
  }

  World.prototype._bindDimStore = function (dim) {
    const d = dim === 'nether' ? 'nether' : 'overworld';
    if (!this._dimStores[d]) this._dimStores[d] = createDimStore();
    this.dimension = d;
    this.modifications = this._dimStores[d].modifications;
    this.blockEntities = this._dimStores[d].blockEntities;
    this.furnacePositions = this._dimStores[d].furnacePositions;
  };

  World.prototype.chunkKey = function (cx, cz) {
    return (cx | 0) + ',' + (cz | 0);
  };

  World.prototype.getChunk = function (cx, cz) {
    return this.chunks.get((cx | 0) + ',' + (cz | 0)) || null;
  };

  World.prototype.getChunkAt = function (wx, wz) {
    const cx = Math.floor(wx) >> 4;
    const cz = Math.floor(wz) >> 4;
    return this.chunks.get(cx + ',' + cz) || null;
  };

  World.prototype._applyModificationsToChunk = function (chunk) {
    const mods = this.modifications.get(chunk.key);
    if (!mods || mods.size === 0) return;
    mods.forEach((id, idx) => {
      if (idx >= 0 && idx < CHUNK_VOL) {
        chunk.blocks[idx] = id;
      }
    });
    chunk.modified = true;
  };

  World.prototype._populatePendingChests = function (chunk) {
    if (!chunk || !Array.isArray(chunk.pendingChests) || chunk.pendingChests.length === 0) return;
    const BLK = MC.BLOCKS;
    for (let i = 0; i < chunk.pendingChests.length; i++) {
      const entry = chunk.pendingChests[i];
      if (!entry) continue;
      const wx = entry.wx | 0;
      const wy = entry.wy | 0;
      const wz = entry.wz | 0;
      const lx = wx & 15;
      const lz = wz & 15;
      const idx = (wy << 8) | (lz << 4) | lx;
      // Skip if player broke/replaced this chest
      if (chunk.blocks[idx] !== BLK.CHEST) continue;
      const key = wx + ',' + wy + ',' + wz;
      // Preserve player-modified or previously-populated chest data
      if (this.blockEntities.has(key)) continue;
      const chest = buildLootChest(entry.lootTable, entry.seed);
      this.setBlockEntity(wx, wy, wz, chest);
    }
  };

  World.prototype._ensureChunkGenerated = function (cx, cz) {
    const key = (cx | 0) + ',' + (cz | 0);
    let chunk = this.chunks.get(key);
    if (!chunk) {
      chunk = createChunkObject(cx, cz, this.dimension);
      this.chunks.set(key, chunk);
    }
    if (!chunk.generated) {
      chunk.dimension = this.dimension;
      if (this.dimension === 'nether' && typeof this.generator.generateNetherChunk === 'function') {
        this.generator.generateNetherChunk(chunk);
      } else {
        this.generator.generateChunk(chunk, this.dimension);
      }
      this._applyModificationsToChunk(chunk);
      this._populatePendingChests(chunk);
      // Mark already-meshed neighbors dirty so cross-chunk faces and AO refresh
      const nbs = [
        this.getChunk(cx - 1, cz),
        this.getChunk(cx + 1, cz),
        this.getChunk(cx, cz - 1),
        this.getChunk(cx, cz + 1),
      ];
      for (let i = 0; i < 4; i++) {
        if (nbs[i] && nbs[i].lit) nbs[i].dirty = true;
      }
    }
    return chunk;
  };

  World.prototype.getBlock = function (wx, wy, wz) {
    const ix = Math.floor(wx);
    const iy = Math.floor(wy);
    const iz = Math.floor(wz);
    if (iy < 0) return MC.BLOCKS.BEDROCK;
    if (iy >= CHUNK_Y) return MC.BLOCKS.AIR;
    const chunk = this.chunks.get((ix >> 4) + ',' + (iz >> 4));
    if (!chunk || !chunk.generated) return MC.BLOCKS.AIR;
    return chunk.blocks[(iy << 8) | ((iz & 15) << 4) | (ix & 15)];
  };

  World.prototype._enqueueWater = function (wx, wy, wz, depth, downDepth) {
    if (this._waterQueue.length >= 256) return;
    const k = wx + ',' + wy + ',' + wz;
    if (this._waterQueuedKeys.has(k)) return;
    this._waterQueuedKeys.add(k);
    this._waterQueue.push({ x: wx, y: wy, z: wz, depth: depth | 0, downDepth: downDepth | 0 });
  };

  World.prototype._markNeighborsDirty = function (cx, cz, lx, lz, urgent) {
    const mark = (nx, nz) => {
      const nb = this.getChunk(nx, nz);
      if (nb) {
        nb.dirty = true;
        if (urgent) nb.urgent = true;
      }
    };
    if (lx === 0) mark(cx - 1, cz);
    else if (lx === CHUNK_X - 1) mark(cx + 1, cz);
    if (lz === 0) mark(cx, cz - 1);
    else if (lz === CHUNK_Z - 1) mark(cx, cz + 1);
  };

  World.prototype.setBlock = function (wx, wy, wz, id, opts) {
    const ix = Math.floor(wx);
    const iy = Math.floor(wy);
    const iz = Math.floor(wz);
    if (iy < 0 || iy >= CHUNK_Y) return false;

    const cx = ix >> 4;
    const cz = iz >> 4;
    const lx = ix & 15;
    const lz = iz & 15;
    const idx = (iy << 8) | (lz << 4) | lx;
    const key = cx + ',' + cz;
    const blockId = id & 255;

    const recordMod = !opts || opts.recordMod !== false;
    const skipRelight = !!(opts && opts.skipRelight);
    const BLK = MC.BLOCKS;

    let chunk = this.chunks.get(key);
    if (!chunk) {
      if (opts && opts.ensureChunk) {
        chunk = this._ensureChunkGenerated(cx, cz);
      } else {
        if (recordMod) {
          let mods = this.modifications.get(key);
          if (!mods) {
            mods = new Map();
            this.modifications.set(key, mods);
          }
          mods.set(idx, blockId);
        }
        return false;
      }
    }

    const oldId = chunk.blocks[idx];
    if (oldId === blockId) return false;

    chunk.blocks[idx] = blockId;

    if (recordMod) {
      let mods = this.modifications.get(key);
      if (!mods) {
        mods = new Map();
        this.modifications.set(key, mods);
      }
      mods.set(idx, blockId);
      chunk.modified = true;
    }

    // Maintain block entities cleanly (preserve Furnace data on FURNACE <-> FURNACE_LIT)
    const wasFurnace = oldId === BLK.FURNACE || oldId === BLK.FURNACE_LIT;
    const isFurnace = blockId === BLK.FURNACE || blockId === BLK.FURNACE_LIT;
    if ((oldId === BLK.CHEST && blockId !== BLK.CHEST) || (wasFurnace && !isFurnace)) {
      this.deleteBlockEntity(ix, iy, iz);
    } else if (isFurnace) {
      this.furnacePositions.add(ix + ',' + iy + ',' + iz);
    }

    // Trigger limited water flow when water is placed or adjacent blocks are cleared
    if (!opts || opts.triggerFluid !== false) {
      if (blockId === BLK.WATER) {
        this._enqueueWater(ix, iy, iz, 0, 0);
      } else if (blockId === BLK.AIR) {
        if (this.getBlock(ix + 1, iy, iz) === BLK.WATER) this._enqueueWater(ix + 1, iy, iz, 0, 0);
        if (this.getBlock(ix - 1, iy, iz) === BLK.WATER) this._enqueueWater(ix - 1, iy, iz, 0, 0);
        if (this.getBlock(ix, iy, iz + 1) === BLK.WATER) this._enqueueWater(ix, iy, iz + 1, 0, 0);
        if (this.getBlock(ix, iy, iz - 1) === BLK.WATER) this._enqueueWater(ix, iy, iz - 1, 0, 0);
        if (this.getBlock(ix, iy + 1, iz) === BLK.WATER) this._enqueueWater(ix, iy + 1, iz, 0, 0);
      }
    }

    chunk.dirty = true;
    chunk.urgent = true;
    this._markNeighborsDirty(cx, cz, lx, lz, true);

    if (!skipRelight && chunk.lit && MC.Lighting && typeof MC.Lighting.relightAt === 'function') {
      const affected = MC.Lighting.relightAt(this, ix, iy, iz, oldId, blockId);
      affected.forEach((k) => {
        const c = this.chunks.get(k);
        if (c) {
          c.dirty = true;
          c.urgent = true;
        }
      });
    }

    // Immediate Water + Lava reaction right after placing WATER or LAVA
    if ((!opts || opts.triggerFluid !== false) && (blockId === BLK.WATER || blockId === BLK.LAVA)) {
      this._checkFluidReactionAt(ix, iy, iz, (opts && opts.entities) || this._lastEntities);
    } else if (blockId === BLK.WATER || blockId === BLK.LAVA) {
      this._enqueueFluidReact(ix, iy, iz);
    }

    return true;
  };

  World.prototype._enqueueFluidReact = function (wx, wy, wz) {
    if (this._fluidReactQueue.length >= 256) return;
    const k = wx + ',' + wy + ',' + wz;
    if (this._fluidReactKeys.has(k)) return;
    this._fluidReactKeys.add(k);
    this._fluidReactQueue.push({ x: wx, y: wy, z: wz });
  };

  World.prototype._convertLavaAt = function (lx, ly, lz, entities) {
    const BLK = MC.BLOCKS;
    if (this.getBlock(lx, ly, lz) !== BLK.LAVA) return false;
    // Convert to OBSIDIAN when lava is at y <= 12 or adjacent to another lava block; else COBBLESTONE
    let isObsidian = ly <= 12;
    if (!isObsidian) {
      if (this.getBlock(lx + 1, ly, lz) === BLK.LAVA ||
          this.getBlock(lx - 1, ly, lz) === BLK.LAVA ||
          this.getBlock(lx, ly + 1, lz) === BLK.LAVA ||
          this.getBlock(lx, ly - 1, lz) === BLK.LAVA ||
          this.getBlock(lx, ly, lz + 1) === BLK.LAVA ||
          this.getBlock(lx, ly, lz - 1) === BLK.LAVA) {
        isObsidian = true;
      }
    }
    const resultId = isObsidian ? BLK.OBSIDIAN : BLK.COBBLESTONE;
    const changed = this.setBlock(lx, ly, lz, resultId, { recordMod: true, triggerFluid: false });
    if (!changed) return false;

    if (MC.Audio && typeof MC.Audio.playFizz === 'function') {
      try { MC.Audio.playFizz(); } catch (_) {}
    }

    const ent = entities || this._lastEntities;
    if (ent) {
      try {
        if (typeof ent._spawnSmokePuff === 'function') {
          ent._spawnSmokePuff(lx + 0.5, ly + 1.0, lz + 0.5);
        } else if (typeof ent.spawnSmoke === 'function') {
          ent.spawnSmoke(lx + 0.5, ly + 1.0, lz + 0.5);
        } else if (typeof ent.spawnParticles === 'function') {
          ent.spawnParticles(lx + 0.5, ly + 0.9, lz + 0.5, resultId, 6);
        }
      } catch (_) {}
    }
    return true;
  };

  World.prototype._checkFluidReactionAt = function (wx, wy, wz, entities) {
    const BLK = MC.BLOCKS;
    const ix = Math.floor(wx);
    const iy = Math.floor(wy);
    const iz = Math.floor(wz);
    const id = this.getBlock(ix, iy, iz);
    if (id !== BLK.WATER && id !== BLK.LAVA) return 0;

    const nbOffsets = [
      [1, 0, 0], [-1, 0, 0],
      [0, 1, 0], [0, -1, 0],
      [0, 0, 1], [0, 0, -1],
    ];
    let reactions = 0;

    if (id === BLK.WATER) {
      for (let d = 0; d < 6; d++) {
        const nx = ix + nbOffsets[d][0];
        const ny = iy + nbOffsets[d][1];
        const nz = iz + nbOffsets[d][2];
        if (this.getBlock(nx, ny, nz) === BLK.LAVA) {
          if (this._convertLavaAt(nx, ny, nz, entities)) reactions++;
        }
      }
    } else if (id === BLK.LAVA) {
      for (let d = 0; d < 6; d++) {
        const nx = ix + nbOffsets[d][0];
        const ny = iy + nbOffsets[d][1];
        const nz = iz + nbOffsets[d][2];
        if (this.getBlock(nx, ny, nz) === BLK.WATER) {
          if (this._convertLavaAt(ix, iy, iz, entities)) reactions++;
          break;
        }
      }
    }
    return reactions;
  };

  World.prototype.getSkyLight = function (wx, wy, wz) {
    const iy = Math.floor(wy);
    const defaultSky = this.dimension === 'nether' ? 6 : (CONST.MAX_LIGHT || 15);
    if (iy >= CHUNK_Y) return defaultSky;
    if (iy < 0) return 0;
    const ix = Math.floor(wx);
    const iz = Math.floor(wz);
    const chunk = this.chunks.get((ix >> 4) + ',' + (iz >> 4));
    if (!chunk || !chunk.lit) return defaultSky;
    return (chunk.light[(iy << 8) | ((iz & 15) << 4) | (ix & 15)] >> 4) & 15;
  };

  World.prototype.getBlockLight = function (wx, wy, wz) {
    const iy = Math.floor(wy);
    if (iy < 0 || iy >= CHUNK_Y) return 0;
    const ix = Math.floor(wx);
    const iz = Math.floor(wz);
    const chunk = this.chunks.get((ix >> 4) + ',' + (iz >> 4));
    if (!chunk || !chunk.lit) return 0;
    return chunk.light[(iy << 8) | ((iz & 15) << 4) | (ix & 15)] & 15;
  };

  World.prototype.getPackedLight = function (wx, wy, wz) {
    const iy = Math.floor(wy);
    const defaultSky = this.dimension === 'nether' ? 6 : (CONST.MAX_LIGHT || 15);
    if (iy >= CHUNK_Y) return defaultSky << 4;
    if (iy < 0) return 0;
    const ix = Math.floor(wx);
    const iz = Math.floor(wz);
    const chunk = this.chunks.get((ix >> 4) + ',' + (iz >> 4));
    if (!chunk || !chunk.lit) return defaultSky << 4;
    return chunk.light[(iy << 8) | ((iz & 15) << 4) | (ix & 15)];
  };

  World.prototype.getBiome = function (wx, wz) {
    if (this.dimension === 'nether') {
      return MC.BIOMES.NETHER !== undefined ? MC.BIOMES.NETHER : 9;
    }
    const ix = Math.floor(wx);
    const iz = Math.floor(wz);
    const chunk = this.chunks.get((ix >> 4) + ',' + (iz >> 4));
    if (chunk && chunk.generated) {
      return chunk.biomes[((iz & 15) << 4) | (ix & 15)];
    }
    return this.generator.getBiome(ix, iz);
  };

  World.prototype.isSolid = function (wx, wy, wz) {
    const id = this.getBlock(wx, wy, wz);
    if (id === 0) return false;
    const info = MC.Registry && MC.Registry.getBlockInfo ? MC.Registry.getBlockInfo(id) : null;
    return !!(info && info.solid);
  };

  World.prototype.isWater = function (wx, wy, wz) {
    return this.getBlock(wx, wy, wz) === MC.BLOCKS.WATER;
  };

  World.prototype.isLava = function (wx, wy, wz) {
    return this.getBlock(wx, wy, wz) === MC.BLOCKS.LAVA;
  };

  World.prototype.isClimbable = function (wx, wy, wz) {
    const id = this.getBlock(wx, wy, wz);
    if (id === 0) return false;
    const info = MC.Registry && MC.Registry.getBlockInfo ? MC.Registry.getBlockInfo(id) : null;
    return !!(info && info.climbable);
  };

  World.prototype.findNearestStructure = function (type, wx, wz, maxChunkRadius) {
    if (this.dimension === 'nether') return null;
    if (this.generator && typeof this.generator.findNearestStructure === 'function') {
      return this.generator.findNearestStructure(type, wx, wz, maxChunkRadius);
    }
    return null;
  };

  World.prototype.getSpawnPosition = function () {
    const B = MC.BIOMES;
    const BLK = MC.BLOCKS;

    if (this.dimension === 'nether') {
      for (let dz = -1; dz <= 1; dz++) {
        for (let dx = -1; dx <= 1; dx++) {
          this._ensureChunkGenerated(dx, dz);
        }
      }
      if (MC.Lighting && typeof MC.Lighting.computeInitialLight === 'function') {
        for (let dz = -1; dz <= 1; dz++) {
          for (let dx = -1; dx <= 1; dx++) {
            const c = this.getChunk(dx, dz);
            if (c && !c.lit) MC.Lighting.computeInitialLight(this, c);
          }
        }
      }
      const safeY = this._findNetherLandingY(0, 0);
      const pos = [0.5, safeY + 1.05, 0.5];
      pos.x = pos[0];
      pos.y = pos[1];
      pos.z = pos[2];
      return pos;
    }

    let bestX = 0;
    let bestZ = 0;
    let found = false;

    // Pass 1: scenic temperate dry land near (0,0) above SEA_LEVEL
    for (let r = 0; r <= 256 && !found; r += 4) {
      const steps = r === 0 ? 1 : Math.max(8, Math.floor((2 * Math.PI * r) / 8));
      for (let i = 0; i < steps; i++) {
        const ang = (i / steps) * Math.PI * 2;
        const tx = Math.round(Math.cos(ang) * r);
        const tz = Math.round(Math.sin(ang) * r);
        const col = this.generator.sampleColumn(tx, tz);
        if (
          col.height >= SEA_LEVEL + 2 &&
          col.height <= 74 &&
          (col.biome === B.PLAINS || col.biome === B.FOREST || col.biome === B.BIRCH_FOREST || col.biome === B.TAIGA)
        ) {
          bestX = tx;
          bestZ = tz;
          found = true;
          break;
        }
      }
    }

    // Pass 2: any dry land above SEA_LEVEL
    if (!found) {
      for (let r = 0; r <= 384 && !found; r += 6) {
        const steps = r === 0 ? 1 : Math.max(8, Math.floor((2 * Math.PI * r) / 10));
        for (let i = 0; i < steps; i++) {
          const ang = (i / steps) * Math.PI * 2;
          const tx = Math.round(Math.cos(ang) * r);
          const tz = Math.round(Math.sin(ang) * r);
          const col = this.generator.sampleColumn(tx, tz);
          if (col.height >= SEA_LEVEL + 1 && col.biome !== B.OCEAN && col.biome !== B.RIVER) {
            bestX = tx;
            bestZ = tz;
            found = true;
            break;
          }
        }
      }
    }

    // Pre-generate and light immediate 3x3 chunk area around spawn
    const scx = bestX >> 4;
    const scz = bestZ >> 4;
    for (let dz = -1; dz <= 1; dz++) {
      for (let dx = -1; dx <= 1; dx++) {
        this._ensureChunkGenerated(scx + dx, scz + dz);
      }
    }
    if (MC.Lighting && typeof MC.Lighting.computeInitialLight === 'function') {
      for (let dz = -1; dz <= 1; dz++) {
        for (let dx = -1; dx <= 1; dx++) {
          const c = this.getChunk(scx + dx, scz + dz);
          if (c && !c.lit) MC.Lighting.computeInitialLight(this, c);
        }
      }
    }

    // Find safe dry standing spot near (bestX, bestZ) with 2 blocks of open headroom
    let spawnX = bestX;
    let spawnZ = bestZ;
    let spawnY = SEA_LEVEL + 4;
    let safeFound = false;

    for (let sr = 0; sr <= 6 && !safeFound; sr++) {
      for (let dz = -sr; dz <= sr && !safeFound; dz++) {
        for (let dx = -sr; dx <= sr && !safeFound; dx++) {
          if (sr > 0 && Math.abs(dx) !== sr && Math.abs(dz) !== sr) continue;
          const cx = bestX + dx;
          const cz = bestZ + dz;
          for (let y = CHUNK_Y - 3; y >= SEA_LEVEL; y--) {
            const bid = this.getBlock(cx, y, cz);
            if (bid === BLK.WATER || bid === BLK.LAVA || bid === BLK.CACTUS) break;
            if (this.isSolid(cx, y, cz)) {
              if (!this.isSolid(cx, y + 1, cz) && !this.isSolid(cx, y + 2, cz) &&
                  !this.isWater(cx, y + 1, cz) && !this.isLava(cx, y + 1, cz)) {
                spawnX = cx;
                spawnZ = cz;
                spawnY = y + 1.05;
                safeFound = true;
              }
              break;
            }
          }
        }
      }
    }

    const pos = [spawnX + 0.5, spawnY, spawnZ + 0.5];
    pos.x = pos[0];
    pos.y = pos[1];
    pos.z = pos[2];
    return pos;
  };

  World.prototype.updateAround = function (px, pz, renderDist, budgetMs, onMeshReady, onChunkUnload) {
    const rDist = (typeof renderDist === 'number' && renderDist > 0)
      ? Math.round(renderDist)
      : (CONST.DEFAULT_RENDER_DIST || 6);
    const budget = (typeof budgetMs === 'number' && budgetMs > 0) ? budgetMs : 6;
    const startMs = getNowMs();

    const pcx = Math.floor(px) >> 4;
    const pcz = Math.floor(pz) >> 4;

    // 1. Cleanly unload chunks beyond renderDist + 2
    const unloadDist = rDist + 2;
    const toUnload = [];
    this.chunks.forEach((chunk, key) => {
      if (Math.abs(chunk.cx - pcx) > unloadDist || Math.abs(chunk.cz - pcz) > unloadDist) {
        toUnload.push(key);
      }
    });
    for (let i = 0; i < toUnload.length; i++) {
      const key = toUnload[i];
      this.chunks.delete(key);
      if (typeof onChunkUnload === 'function') onChunkUnload(key);
    }

    const canMesh = !!(MC.Mesher && typeof MC.Mesher.buildChunkMesh === 'function');
    const canLight = !!(MC.Lighting && typeof MC.Lighting.computeInitialLight === 'function');
    let workDone = 0;

    // 2. Urgent edit remesh priority (instant feedback for block place/break/light/explosion)
    if (canMesh) {
      const urgentList = [];
      this.chunks.forEach((chunk) => {
        if (chunk.urgent && chunk.generated) {
          const dx = chunk.cx - pcx;
          const dz = chunk.cz - pcz;
          urgentList.push({ chunk, d2: dx * dx + dz * dz });
        }
      });
      if (urgentList.length > 1) {
        urgentList.sort((a, b) => a.d2 - b.d2);
      }
      const urgentBudget = Math.max(budget, 4);
      for (let i = 0; i < urgentList.length; i++) {
        const chunk = urgentList[i].chunk;
        if (!chunk.lit && canLight) {
          MC.Lighting.computeInitialLight(this, chunk);
        }
        const mesh = MC.Mesher.buildChunkMesh(this, chunk);
        chunk.dirty = false;
        chunk.urgent = false;
        if (typeof onMeshReady === 'function') onMeshReady(chunk.key, mesh);
        workDone++;
        if (getNowMs() - startMs >= urgentBudget) return workDone;
      }
    }

    // 3. Spiral-ordered generation (including +1 border ring so neighbor lighting & culling are ready)
    const genOffsets = getSpiralOffsets(rDist + 1);
    for (let i = 0; i < genOffsets.length; i++) {
      if (workDone > 0 && getNowMs() - startMs >= budget) return workDone;
      const cx = pcx + genOffsets[i][0];
      const cz = pcz + genOffsets[i][1];
      const existing = this.getChunk(cx, cz);
      if (!existing || !existing.generated) {
        this._ensureChunkGenerated(cx, cz);
        workDone++;
      }
    }

    // 4. Spiral-ordered lighting and meshing within renderDist
    const meshOffsets = getSpiralOffsets(rDist);
    for (let i = 0; i < meshOffsets.length; i++) {
      if (workDone > 0 && getNowMs() - startMs >= budget) return workDone;
      const cx = pcx + meshOffsets[i][0];
      const cz = pcz + meshOffsets[i][1];
      const chunk = this.getChunk(cx, cz);
      if (!chunk || !chunk.generated) continue;

      if (!chunk.lit && canLight) {
        MC.Lighting.computeInitialLight(this, chunk);
        workDone++;
        if (getNowMs() - startMs >= budget) return workDone;
      }

      if (chunk.dirty && chunk.lit && canMesh) {
        const mesh = MC.Mesher.buildChunkMesh(this, chunk);
        chunk.dirty = false;
        chunk.urgent = false;
        if (typeof onMeshReady === 'function') onMeshReady(chunk.key, mesh);
        workDone++;
      }
    }

    return workDone;
  };

  // --- Block Entities (Chests & Furnaces) ---

  World.prototype.getBlockEntity = function (wx, wy, wz) {
    const key = Math.floor(wx) + ',' + Math.floor(wy) + ',' + Math.floor(wz);
    return this.blockEntities.get(key) || null;
  };

  World.prototype.setBlockEntity = function (wx, wy, wz, data) {
    const ix = Math.floor(wx);
    const iy = Math.floor(wy);
    const iz = Math.floor(wz);
    const key = ix + ',' + iy + ',' + iz;
    if (!data) {
      this.blockEntities.delete(key);
      this.furnacePositions.delete(key);
      return;
    }
    this.blockEntities.set(key, data);
    const bid = this.getBlock(ix, iy, iz);
    if (data.type === 'furnace' || bid === MC.BLOCKS.FURNACE || bid === MC.BLOCKS.FURNACE_LIT) {
      this.furnacePositions.add(key);
    }
  };

  World.prototype.deleteBlockEntity = function (wx, wy, wz) {
    const key = Math.floor(wx) + ',' + Math.floor(wy) + ',' + Math.floor(wz);
    this.blockEntities.delete(key);
    this.furnacePositions.delete(key);
  };

  World.prototype.ensureBlockEntity = function (wx, wy, wz, factoryOrData) {
    const ix = Math.floor(wx);
    const iy = Math.floor(wy);
    const iz = Math.floor(wz);
    const existing = this.getBlockEntity(ix, iy, iz);
    if (existing) return existing;
    const data = typeof factoryOrData === 'function' ? factoryOrData() : factoryOrData;
    if (!data) return null;
    this.setBlockEntity(ix, iy, iz, data);
    return data;
  };

  // --- Nether Portals & Dimension Travel ---

  World.prototype._tryPortalAlongAxis = function (sx, sy, sz, axis) {
    const BLK = MC.BLOCKS;
    const MAX_INNER = 21; // Outer up to 23x23

    const isInterior = (id) => id === BLK.AIR || id === BLK.FIRE || id === BLK.PORTAL;
    const at = (u, y) => (axis === 'x' ? this.getBlock(u, y, sz) : this.getBlock(sx, y, u));

    // 1. Walk down to find bottom obsidian sill
    let minY = sy;
    let steps = 0;
    while (minY > 1 && steps < MAX_INNER && isInterior(this.getBlock(sx, minY - 1, sz))) {
      minY--;
      steps++;
    }
    if (this.getBlock(sx, minY - 1, sz) !== BLK.OBSIDIAN) return null;

    const startU = axis === 'x' ? sx : sz;

    // 2. Walk -u to find left obsidian wall
    let minU = startU;
    steps = 0;
    while (steps < MAX_INNER && isInterior(at(minU - 1, minY))) {
      minU--;
      steps++;
    }
    if (at(minU - 1, minY) !== BLK.OBSIDIAN) return null;

    // 3. Walk +u to find right obsidian wall
    let maxU = startU;
    steps = 0;
    while (steps < MAX_INNER && isInterior(at(maxU + 1, minY))) {
      maxU++;
      steps++;
    }
    if (at(maxU + 1, minY) !== BLK.OBSIDIAN) return null;

    const innerW = maxU - minU + 1;
    if (innerW < 2 || innerW > MAX_INNER) return null;

    // 4. Walk +y to find top obsidian lintel
    let maxY = minY;
    steps = 0;
    while (maxY < CHUNK_Y - 2 && steps < MAX_INNER && isInterior(at(minU, maxY + 1))) {
      maxY++;
      steps++;
    }
    if (at(minU, maxY + 1) !== BLK.OBSIDIAN) return null;

    const innerH = maxY - minY + 1;
    if (innerH < 3 || innerH > MAX_INNER) return null;

    // 5. Verify all four obsidian edges (corners optional)
    for (let u = minU; u <= maxU; u++) {
      if (at(u, minY - 1) !== BLK.OBSIDIAN) return null;
      if (at(u, maxY + 1) !== BLK.OBSIDIAN) return null;
    }
    for (let y = minY; y <= maxY; y++) {
      if (at(minU - 1, y) !== BLK.OBSIDIAN) return null;
      if (at(maxU + 1, y) !== BLK.OBSIDIAN) return null;
    }

    // 6. Verify entire interior is air/fire/portal
    for (let y = minY; y <= maxY; y++) {
      for (let u = minU; u <= maxU; u++) {
        if (!isInterior(at(u, y))) return null;
      }
    }

    return { axis, minU, maxU, minY, maxY, fixed: axis === 'x' ? sz : sx };
  };

  World.prototype.tryActivatePortal = function (wx, wy, wz) {
    const BLK = MC.BLOCKS;
    const ix = Math.floor(wx);
    const iy = Math.floor(wy);
    const iz = Math.floor(wz);
    const isInterior = (id) => id === BLK.AIR || id === BLK.FIRE || id === BLK.PORTAL;

    // Candidate interior seeds: (wx, wy, wz) itself, plus its 6 neighbors (e.g. if player clicked Obsidian frame)
    const candidates = [[ix, iy, iz]];
    const nbs = [
      [0, 1, 0], [0, -1, 0],
      [1, 0, 0], [-1, 0, 0],
      [0, 0, 1], [0, 0, -1],
    ];
    for (let i = 0; i < nbs.length; i++) {
      candidates.push([ix + nbs[i][0], iy + nbs[i][1], iz + nbs[i][2]]);
    }

    let found = null;
    for (let c = 0; c < candidates.length && !found; c++) {
      const cx = candidates[c][0];
      const cy = candidates[c][1];
      const cz = candidates[c][2];
      if (cy < 1 || cy >= CHUNK_Y - 1) continue;
      if (!isInterior(this.getBlock(cx, cy, cz))) continue;
      found = this._tryPortalAlongAxis(cx, cy, cz, 'x') || this._tryPortalAlongAxis(cx, cy, cz, 'z');
    }

    if (!found) return false;

    const changes = [];
    const affectedChunks = new Set();

    for (let y = found.minY; y <= found.maxY; y++) {
      for (let u = found.minU; u <= found.maxU; u++) {
        const px = found.axis === 'x' ? u : found.fixed;
        const pz = found.axis === 'x' ? found.fixed : u;
        const oldId = this.getBlock(px, y, pz);
        if (oldId !== BLK.PORTAL) {
          this.setBlock(px, y, pz, BLK.PORTAL, { recordMod: true, skipRelight: true, triggerFluid: false });
          changes.push({ x: px, y, z: pz, oldId, newId: BLK.PORTAL });
          affectedChunks.add((px >> 4) + ',' + (pz >> 4));
        }
      }
    }

    if (changes.length > 0 && MC.Lighting && typeof MC.Lighting.relightBatch === 'function') {
      const litAffected = MC.Lighting.relightBatch(this, changes);
      litAffected.forEach((k) => affectedChunks.add(k));
    }

    affectedChunks.forEach((k) => {
      const ch = this.chunks.get(k);
      if (ch) {
        ch.dirty = true;
        ch.urgent = true;
      }
    });

    if (MC.Audio && typeof MC.Audio.playPortal === 'function') {
      try { MC.Audio.playPortal(); } catch (_) {}
    }

    return true;
  };

  World.prototype.buildPortalFrame = function (wx, wy, wz, axis) {
    const BLK = MC.BLOCKS;
    const ix = Math.floor(wx);
    const iy = Math.max(4, Math.min(CHUNK_Y - 8, Math.floor(wy)));
    const iz = Math.floor(wz);
    const ax = (axis === 'z' || axis === 'Z') ? 'z' : 'x';

    const toWorld = (u, dy, p) => (
      ax === 'x'
        ? { x: ix + u, y: iy + dy, z: iz + p }
        : { x: ix + p, y: iy + dy, z: iz + u }
    );

    const changes = [];
    const affectedChunks = new Set();

    const place = (x, y, z, id) => {
      if (y < 1 || y >= CHUNK_Y - 1) return;
      this._ensureChunkGenerated(x >> 4, z >> 4);
      const oldId = this.getBlock(x, y, z);
      if (oldId === id) return;
      this.setBlock(x, y, z, id, {
        recordMod: true,
        skipRelight: true,
        triggerFluid: false,
        ensureChunk: true,
      });
      changes.push({ x, y, z, oldId, newId: id });
      affectedChunks.add((x >> 4) + ',' + (z >> 4));
    };

    // 1. Safe landing ledge & support below over air/lava (u=0..3, p=-2..+2)
    for (let p = -2; p <= 2; p++) {
      for (let u = 0; u <= 3; u++) {
        const floorBlock = Math.abs(p) <= 1 ? BLK.OBSIDIAN : BLK.COBBLESTONE;
        const pt = toWorld(u, 0, p);
        place(pt.x, pt.y, pt.z, floorBlock);
        // Add corner/edge support struts beneath if suspended above air or lava
        if ((u === 0 || u === 3) && (p === -2 || p === 2)) {
          for (let sy = pt.y - 1; sy >= 3; sy--) {
            const cur = this.getBlock(pt.x, sy, pt.z);
            if (cur !== BLK.AIR && cur !== BLK.LAVA && cur !== BLK.WATER) break;
            place(pt.x, sy, pt.z, BLK.COBBLESTONE);
          }
        }
      }
    }

    // 2. Carve safe 4-block headroom chamber around the portal (u=0..3, dy=1..4, p=-2..+2)
    for (let dy = 1; dy <= 4; dy++) {
      for (let p = -2; p <= 2; p++) {
        for (let u = 0; u <= 3; u++) {
          const pt = toWorld(u, dy, p);
          place(pt.x, pt.y, pt.z, BLK.AIR);
        }
      }
    }

    // 3. Build 4x5 Obsidian frame at p = 0 and fill 2x3 interior with PORTAL
    for (let dy = 0; dy <= 4; dy++) {
      for (let u = 0; u <= 3; u++) {
        const isEdge = dy === 0 || dy === 4 || u === 0 || u === 3;
        const pt = toWorld(u, dy, 0);
        place(pt.x, pt.y, pt.z, isEdge ? BLK.OBSIDIAN : BLK.PORTAL);
      }
    }

    // 4. Relight & mark dirty
    if (changes.length > 0 && MC.Lighting && typeof MC.Lighting.relightBatch === 'function') {
      const litAffected = MC.Lighting.relightBatch(this, changes);
      litAffected.forEach((k) => affectedChunks.add(k));
    }
    affectedChunks.forEach((k) => {
      const ch = this.chunks.get(k);
      if (ch) {
        ch.dirty = true;
        ch.urgent = true;
      }
    });

    const standPt = toWorld(1, 1, 1);
    return {
      x: ix,
      y: iy,
      z: iz,
      axis: ax,
      standX: standPt.x + 0.5,
      standY: iy + 1.05,
      standZ: standPt.z + 0.5,
    };
  };

  World.prototype._findNetherLandingY = function (wx, wz) {
    const BLK = MC.BLOCKS;
    for (let y = 34; y <= 96; y++) {
      const cur = this.getBlock(wx, y, wz);
      if (cur !== BLK.AIR && cur !== BLK.LAVA && cur !== BLK.WATER && cur !== BLK.FIRE && this.isSolid(wx, y, wz)) {
        if (this.getBlock(wx, y + 1, wz) === BLK.AIR &&
            this.getBlock(wx, y + 2, wz) === BLK.AIR &&
            this.getBlock(wx, y + 3, wz) === BLK.AIR) {
          return y;
        }
      }
    }
    // Fallback: mid-cavern safe elevation well above lava sea (32) and below bedrock ceiling (124)
    return 48;
  };

  World.prototype._findOverworldLandingY = function (wx, wz) {
    const BLK = MC.BLOCKS;
    for (let y = CHUNK_Y - 10; y >= SEA_LEVEL; y--) {
      const bid = this.getBlock(wx, y, wz);
      if (bid === BLK.WATER || bid === BLK.LAVA) return Math.max(SEA_LEVEL + 1, y + 1);
      if (bid === BLK.OAK_LEAVES || bid === BLK.BIRCH_LEAVES || bid === BLK.SPRUCE_LEAVES) continue;
      if (this.isSolid(wx, y, wz)) return y;
    }
    return SEA_LEVEL + 2;
  };

  World.prototype._findNearbyPortal = function (cx, cz, radius) {
    const BLK = MC.BLOCKS;
    const r = radius || 12;
    let best = null;
    let bestDistSq = Infinity;

    for (let dz = -r; dz <= r; dz++) {
      for (let dx = -r; dx <= r; dx++) {
        const wx = cx + dx;
        const wz = cz + dz;
        const d2 = dx * dx + dz * dz;
        if (d2 >= bestDistSq) continue;
        if (!this.getChunk(wx >> 4, wz >> 4)) continue;
        for (let y = 6; y <= CHUNK_Y - 8; y++) {
          if (this.getBlock(wx, y, wz) === BLK.PORTAL && this.getBlock(wx, y - 1, wz) === BLK.OBSIDIAN) {
            // Check 4 horizontal neighbors for safe standing spot beside portal
            const dirs = [[0, 1], [0, -1], [1, 0], [-1, 0]];
            for (let d = 0; d < 4; d++) {
              const sx = wx + dirs[d][0];
              const sz = wz + dirs[d][1];
              if (this.getBlock(sx, y, sz) !== BLK.PORTAL &&
                  !this.isSolid(sx, y, sz) && !this.isSolid(sx, y + 1, sz) &&
                  !this.isLava(sx, y, sz) && !this.isLava(sx, y - 1, sz)) {
                bestDistSq = d2;
                best = { x: sx + 0.5, y: y + 0.05, z: sz + 0.5, floorX: sx, floorY: y - 1, floorZ: sz };
                break;
              }
            }
            if (best && bestDistSq === d2) break;
          }
        }
      }
    }

    if (best && !this.isSolid(best.floorX, best.floorY, best.floorZ)) {
      this.setBlock(best.floorX, best.floorY, best.floorZ, BLK.OBSIDIAN, { recordMod: true, ensureChunk: true });
    }
    return best ? { x: best.x, y: best.y, z: best.z } : null;
  };

  World.prototype.switchDimension = function (targetDim, playerX, playerZ) {
    const dim = targetDim === 'nether' ? 'nether' : 'overworld';
    const prevDim = this.dimension;
    const px = (typeof playerX === 'number' && isFinite(playerX)) ? playerX : 0;
    const pz = (typeof playerZ === 'number' && isFinite(playerZ)) ? playerZ : 0;

    let destX = Math.floor(px);
    let destZ = Math.floor(pz);
    if (prevDim === 'overworld' && dim === 'nether') {
      destX = Math.floor(px / 8);
      destZ = Math.floor(pz / 8);
    } else if (prevDim === 'nether' && dim === 'overworld') {
      destX = Math.floor(px * 8);
      destZ = Math.floor(pz * 8);
    }

    // Clamp destination coordinates sensibly
    const MAX_COORD = 100000;
    destX = Math.max(-MAX_COORD, Math.min(MAX_COORD, destX));
    destZ = Math.max(-MAX_COORD, Math.min(MAX_COORD, destZ));

    // Swap per-dimension stores cleanly without losing any edits
    this._bindDimStore(dim);
    this.chunks.clear();
    this._waterQueue.length = 0;
    this._waterQueuedKeys.clear();
    this._fluidReactQueue.length = 0;
    this._fluidReactKeys.clear();

    // Pre-generate and light a 3x3 chunk area around destination
    const dcx = destX >> 4;
    const dcz = destZ >> 4;
    for (let dz = -1; dz <= 1; dz++) {
      for (let dx = -1; dx <= 1; dx++) {
        this._ensureChunkGenerated(dcx + dx, dcz + dz);
      }
    }
    if (MC.Lighting && typeof MC.Lighting.computeInitialLight === 'function') {
      for (let dz = -1; dz <= 1; dz++) {
        for (let dx = -1; dx <= 1; dx++) {
          const ch = this.getChunk(dcx + dx, dcz + dz);
          if (ch && !ch.lit) MC.Lighting.computeInitialLight(this, ch);
        }
      }
    }

    // Reuse an existing return portal right beside the destination if present
    const existing = this._findNearbyPortal(destX, destZ, 12);
    if (existing) {
      return { x: existing.x, y: existing.y, z: existing.z };
    }

    // Otherwise carve safe chamber and construct a lit return portal frame
    const landY = dim === 'nether'
      ? this._findNetherLandingY(destX, destZ)
      : this._findOverworldLandingY(destX, destZ);

    const frame = this.buildPortalFrame(destX - 1, landY, destZ - 1, 'x');
    return { x: frame.standX, y: frame.standY, z: frame.standZ };
  };

  // --- World Simulation Tick ---

  World.prototype._tickFurnaces = function (dt) {
    if (this.furnacePositions.size === 0) return;
    const BLK = MC.BLOCKS;
    const smeltMap = MC.SMELT_RECIPES || {};
    const reg = MC.Registry;
    const toRemove = [];

    this.furnacePositions.forEach((key) => {
      const parts = key.split(',');
      const wx = parts[0] | 0;
      const wy = parts[1] | 0;
      const wz = parts[2] | 0;

      // Skip furnaces in unloaded chunks without deleting them
      if (!this.getChunk(wx >> 4, wz >> 4)) return;

      const bid = this.getBlock(wx, wy, wz);
      if (bid !== BLK.FURNACE && bid !== BLK.FURNACE_LIT) {
        toRemove.push(key);
        return;
      }

      const be = this.blockEntities.get(key);
      if (!be) return;

      if (MC.Furnace && typeof MC.Furnace.tickFurnace === 'function') {
        MC.Furnace.tickFurnace(be, dt);
      } else {
        const input = be.input;
        const recipe = input && input.count > 0 ? smeltMap[input.id] : null;
        let canSmelt = false;
        if (recipe) {
          const outInfo = reg && reg.getItemInfo ? reg.getItemInfo(recipe.id) : null;
          const maxStack = (outInfo && outInfo.maxStack) || 64;
          if (!be.output || be.output.count <= 0) {
            canSmelt = true;
          } else if (be.output.id === recipe.id && be.output.count + (recipe.count || 1) <= maxStack) {
            canSmelt = true;
          }
        }

        if (be.burnTime > 0) {
          be.burnTime = Math.max(0, be.burnTime - dt);
        }

        if ((!be.burnTime || be.burnTime <= 0) && canSmelt && be.fuel && be.fuel.count > 0) {
          const fuelInfo = reg && reg.getItemInfo ? reg.getItemInfo(be.fuel.id) : null;
          const fuelTime = fuelInfo && fuelInfo.fuelTime > 0 ? fuelInfo.fuelTime : 0;
          if (fuelTime > 0) {
            be.burnTime = fuelTime;
            be.burnMax = fuelTime;
            if ('maxBurnTime' in be) be.maxBurnTime = fuelTime;
            be.fuel.count -= 1;
            if (be.fuel.count <= 0) be.fuel = null;
          }
        }

        const cookTarget = be.cookMax || be.cookDuration || 8;
        if (be.burnTime > 0 && canSmelt) {
          be.cookTime = (be.cookTime || 0) + dt;
          if (be.cookTime >= cookTarget) {
            be.cookTime -= cookTarget;
            const addCount = recipe.count || 1;
            if (!be.output || be.output.count <= 0) {
              be.output = { id: recipe.id, count: addCount };
            } else {
              be.output.count += addCount;
            }
            be.input.count -= 1;
            if (be.input.count <= 0) be.input = null;
          }
        } else if (!canSmelt) {
          be.cookTime = 0;
        } else if (be.cookTime > 0) {
          be.cookTime = Math.max(0, be.cookTime - dt * 2);
        }
      }

      const isLit = be.burnTime > 0;
      if (isLit && bid === BLK.FURNACE) {
        this.setBlock(wx, wy, wz, BLK.FURNACE_LIT, { recordMod: true });
      } else if (!isLit && bid === BLK.FURNACE_LIT) {
        this.setBlock(wx, wy, wz, BLK.FURNACE, { recordMod: true });
      }
    });

    for (let i = 0; i < toRemove.length; i++) {
      this.furnacePositions.delete(toRemove[i]);
    }
  };

  World.prototype._tickFluidReactions = function (entities) {
    if (this._fluidReactQueue.length === 0) return;
    const budget = Math.min(24, this._fluidReactQueue.length);
    for (let i = 0; i < budget; i++) {
      const cell = this._fluidReactQueue.shift();
      this._fluidReactKeys.delete(cell.x + ',' + cell.y + ',' + cell.z);
      if (!this.getChunk(cell.x >> 4, cell.z >> 4)) continue;
      this._checkFluidReactionAt(cell.x, cell.y, cell.z, entities);
    }
  };

  World.prototype._tickWater = function (entities) {
    if (this._waterQueue.length === 0) return;
    const BLK = MC.BLOCKS;
    const MAX_SPREAD_HORIZ = 4;
    const MAX_SPREAD_DOWN = 8;
    const budget = Math.min(16, this._waterQueue.length);

    function isReplaceableByWater(id) {
      return id === BLK.AIR || id === BLK.TALL_GRASS || id === BLK.POPPY || id === BLK.DANDELION;
    }

    for (let i = 0; i < budget; i++) {
      const cell = this._waterQueue.shift();
      this._waterQueuedKeys.delete(cell.x + ',' + cell.y + ',' + cell.z);

      if (!this.getChunk(cell.x >> 4, cell.z >> 4)) continue;
      if (this.getBlock(cell.x, cell.y, cell.z) !== BLK.WATER) continue;

      // React with any adjacent lava before flowing
      this._checkFluidReactionAt(cell.x, cell.y, cell.z, entities);

      // Flow downward first
      if (cell.y > 3 && cell.downDepth < MAX_SPREAD_DOWN) {
        const below = this.getBlock(cell.x, cell.y - 1, cell.z);
        if (isReplaceableByWater(below)) {
          this.setBlock(cell.x, cell.y - 1, cell.z, BLK.WATER, { recordMod: true, triggerFluid: false });
          this._checkFluidReactionAt(cell.x, cell.y - 1, cell.z, entities);
          this._enqueueWater(cell.x, cell.y - 1, cell.z, cell.depth, cell.downDepth + 1);
        }
      }

      // Limited horizontal spread into adjacent dug holes
      if (cell.depth < MAX_SPREAD_HORIZ) {
        const dirs = [[1, 0], [-1, 0], [0, 1], [0, -1]];
        for (let d = 0; d < 4; d++) {
          const nx = cell.x + dirs[d][0];
          const nz = cell.z + dirs[d][1];
          if (!this.getChunk(nx >> 4, nz >> 4)) continue;
          const nbId = this.getBlock(nx, cell.y, nz);
          if (isReplaceableByWater(nbId)) {
            this.setBlock(nx, cell.y, nz, BLK.WATER, { recordMod: true, triggerFluid: false });
            this._checkFluidReactionAt(nx, cell.y, nz, entities);
            this._enqueueWater(nx, cell.y, nz, cell.depth + 1, cell.downDepth);
          }
        }
      }
    }
  };

  World.prototype._tickGrass = function (playerPos) {
    if (!playerPos) return;
    const px = Array.isArray(playerPos) ? playerPos[0] : playerPos.x;
    const py = Array.isArray(playerPos) ? playerPos[1] : playerPos.y;
    const pz = Array.isArray(playerPos) ? playerPos[2] : playerPos.z;
    if (typeof px !== 'number' || typeof pz !== 'number') return;

    const BLK = MC.BLOCKS;
    const reg = MC.Registry;

    for (let s = 0; s < 4; s++) {
      const wx = Math.floor(px + (Math.random() - 0.5) * 36);
      const wy = Math.max(4, Math.min(CHUNK_Y - 3, Math.floor((typeof py === 'number' ? py : SEA_LEVEL) + (Math.random() - 0.5) * 20)));
      const wz = Math.floor(pz + (Math.random() - 0.5) * 36);
      if (!this.getChunk(wx >> 4, wz >> 4)) continue;

      const id = this.getBlock(wx, wy, wz);
      const aboveId = this.getBlock(wx, wy + 1, wz);
      const aboveInfo = reg && reg.getBlockInfo ? reg.getBlockInfo(aboveId) : null;
      const aboveOpaque = !!(aboveInfo && aboveInfo.opaque);

      if (id === BLK.GRASS && (aboveOpaque || aboveId === BLK.WATER || aboveId === BLK.LAVA)) {
        this.setBlock(wx, wy, wz, BLK.DIRT, { recordMod: true });
      } else if (id === BLK.DIRT && !aboveOpaque && aboveId !== BLK.WATER && aboveId !== BLK.LAVA) {
        if (this.getSkyLight(wx, wy + 1, wz) >= 9) {
          let nearGrass = false;
          for (let dy = -1; dy <= 1 && !nearGrass; dy++) {
            for (let dz = -1; dz <= 1 && !nearGrass; dz++) {
              for (let dx = -1; dx <= 1; dx++) {
                if (this.getBlock(wx + dx, wy + dy, wz + dz) === BLK.GRASS) {
                  nearGrass = true;
                  break;
                }
              }
            }
          }
          if (nearGrass) {
            this.setBlock(wx, wy, wz, BLK.GRASS, { recordMod: true });
          }
        }
      }
    }
  };

  World.prototype.tick = function (dt, playerPos, entities) {
    const safeDt = Math.min(0.25, Math.max(0, dt || 0));
    if (safeDt <= 0) return;

    if (entities) this._lastEntities = entities;

    this._tickFurnaces(safeDt);
    this._tickFluidReactions(entities);

    this._waterAccum += safeDt;
    if (this._waterAccum >= 0.25) {
      this._waterAccum -= 0.25;
      this._tickWater(entities);
    }

    this._grassAccum += safeDt;
    if (this._grassAccum >= 0.5) {
      this._grassAccum -= 0.5;
      if (this.dimension !== 'nether') {
        this._tickGrass(playerPos);
      }
    }
  };

  // --- Explosions (TNT & Creepers) ---

  function getBlastResistance(id) {
    const BLK = MC.BLOCKS;
    if (id === BLK.AIR) return 0;
    const info = MC.Registry && MC.Registry.getBlockInfo ? MC.Registry.getBlockInfo(id) : null;
    if (id === BLK.BEDROCK || id === BLK.OBSIDIAN || id === BLK.PORTAL ||
        (info && info.blastResist >= 1000)) {
      return Math.max(1200, (info && info.blastResist) || 1200);
    }
    if (id === BLK.WATER || id === BLK.LAVA) return 100;
    if (id === BLK.STONE || id === BLK.COBBLESTONE || id === BLK.MOSSY_COBBLE ||
        id === BLK.COBBLE_SLAB || id === BLK.BRICKS ||
        id === BLK.FURNACE || id === BLK.FURNACE_LIT ||
        id === BLK.COAL_ORE || id === BLK.IRON_ORE || id === BLK.GOLD_ORE ||
        id === BLK.DIAMOND_ORE || id === BLK.REDSTONE_ORE) {
      return 3.0;
    }
    if (id === BLK.CHEST || id === BLK.CRAFTING_TABLE ||
        id === BLK.OAK_LOG || id === BLK.BIRCH_LOG || id === BLK.SPRUCE_LOG ||
        id === BLK.OAK_PLANKS || id === BLK.BIRCH_PLANKS || id === BLK.SPRUCE_PLANKS ||
        id === BLK.OAK_SLAB || id === BLK.OAK_FENCE ||
        id === BLK.OAK_DOOR_CLOSED || id === BLK.OAK_DOOR_OPEN ||
        id === BLK.SANDSTONE) {
      return 1.6;
    }
    return 0.6;
  }

  World.prototype.explode = function (wx, wy, wz, radius, entities) {
    const BLK = MC.BLOCKS;
    const reg = MC.Registry;
    const r = (typeof radius === 'number' && radius > 0) ? radius : 3.5;

    const toDestroy = new Map(); // "x,y,z" -> { x, y, z, oldId }
    const chainedTnt = [];
    const GRID = 10; // Surface ray grid (600+ rays in <1ms)

    for (let gx = 0; gx <= GRID; gx++) {
      for (let gy = 0; gy <= GRID; gy++) {
        for (let gz = 0; gz <= GRID; gz++) {
          if (gx !== 0 && gx !== GRID && gy !== 0 && gy !== GRID && gz !== 0 && gz !== GRID) continue;
          let dx = (gx / GRID) * 2 - 1;
          let dy = (gy / GRID) * 2 - 1;
          let dz = (gz / GRID) * 2 - 1;
          const len = Math.sqrt(dx * dx + dy * dy + dz * dz) || 1;
          dx /= len;
          dy /= len;
          dz /= len;

          let power = r * (0.72 + Math.random() * 0.56);
          let px = wx;
          let py = wy;
          let pz = wz;
          const step = 0.3;

          while (power > 0) {
            const bx = Math.floor(px);
            const by = Math.floor(py);
            const bz = Math.floor(pz);
            if (by < 1 || by >= CHUNK_Y) break;

            const id = this.getBlock(bx, by, bz);
            if (id !== BLK.AIR) {
              const info = reg && reg.getBlockInfo ? reg.getBlockInfo(id) : null;
              const res = getBlastResistance(id);
              power -= (res + 0.3) * step;
              const blastProof = id === BLK.BEDROCK || id === BLK.OBSIDIAN || id === BLK.PORTAL ||
                                 id === BLK.WATER || id === BLK.LAVA ||
                                 (info && info.blastResist >= 1000);
              if (power > 0 && by > 2 && !blastProof) {
                const k = bx + ',' + by + ',' + bz;
                if (!toDestroy.has(k)) {
                  toDestroy.set(k, { x: bx, y: by, z: bz, oldId: id });
                }
              }
            }

            px += dx * step;
            py += dy * step;
            pz += dz * step;
            power -= 0.225;
          }
        }
      }
    }

    const changes = [];
    const drops = [];
    const affectedChunks = new Set();

    toDestroy.forEach((entry) => {
      const ok = this.setBlock(entry.x, entry.y, entry.z, BLK.AIR, {
        recordMod: true,
        skipRelight: true,
      });
      if (!ok) return;

      changes.push({ x: entry.x, y: entry.y, z: entry.z, oldId: entry.oldId, newId: BLK.AIR });
      affectedChunks.add((entry.x >> 4) + ',' + (entry.z >> 4));

      if (entry.oldId === BLK.TNT) {
        chainedTnt.push({ x: entry.x + 0.5, y: entry.y + 0.5, z: entry.z + 0.5 });
        if (entities) {
          if (typeof entities.spawnTNT === 'function') {
            entities.spawnTNT(entry.x + 0.5, entry.y + 0.1, entry.z + 0.5, 0.5 + Math.random() * 0.6);
          } else if (typeof entities.spawnPrimedTnt === 'function') {
            entities.spawnPrimedTnt(entry.x + 0.5, entry.y + 0.5, entry.z + 0.5, 0.5 + Math.random() * 0.6);
          }
        }
      } else if (Math.random() < 0.32) {
        const info = reg && reg.getBlockInfo ? reg.getBlockInfo(entry.oldId) : null;
        const dropId = info ? info.drop : entry.oldId;
        const dropCount = info ? info.dropCount : 1;
        if (dropId > 0 && dropCount > 0) {
          const dropObj = {
            id: dropId,
            count: dropCount,
            x: entry.x + 0.5,
            y: entry.y + 0.5,
            z: entry.z + 0.5,
          };
          drops.push(dropObj);
          if (entities) {
            if (typeof entities.spawnDrop === 'function') {
              entities.spawnDrop(dropObj.x, dropObj.y, dropObj.z, dropObj.id, dropObj.count);
            } else if (typeof entities.spawnItem === 'function') {
              entities.spawnItem(dropObj.x, dropObj.y, dropObj.z, dropObj.id, dropObj.count);
            } else if (typeof entities.addDroppedItem === 'function') {
              entities.addDroppedItem(dropObj.x, dropObj.y, dropObj.z, dropObj.id, dropObj.count);
            }
          }
        }
      }
    });

    if (changes.length > 0 && MC.Lighting && typeof MC.Lighting.relightBatch === 'function') {
      const litAffected = MC.Lighting.relightBatch(this, changes);
      litAffected.forEach((k) => {
        affectedChunks.add(k);
        const c = this.chunks.get(k);
        if (c) {
          c.dirty = true;
          c.urgent = true;
        }
      });
    }

    const result = {
      broken: changes,
      drops,
      chainedTnt,
      affectedChunks,
    };

    if (entities) {
      if (typeof entities.applyExplosion === 'function') {
        entities.applyExplosion(wx, wy, wz, r, result);
      } else if (typeof entities.onExplosion === 'function') {
        entities.onExplosion(wx, wy, wz, r, result);
      }
    }

    return result;
  };

  // --- Persistence ---

  function exportDimStore(store) {
    const chunksOut = {};
    store.modifications.forEach((modMap, key) => {
      if (!modMap || modMap.size === 0) return;
      const pairs = new Array(modMap.size * 2);
      let p = 0;
      modMap.forEach((id, idx) => {
        pairs[p++] = idx;
        pairs[p++] = id;
      });
      chunksOut[key] = pairs;
    });

    const beOut = {};
    store.blockEntities.forEach((data, key) => {
      beOut[key] = cloneData(data);
    });

    return { chunks: chunksOut, blockEntities: beOut };
  }

  function importDimStore(store, data) {
    store.modifications.clear();
    store.blockEntities.clear();
    store.furnacePositions.clear();
    if (!data || typeof data !== 'object') return;

    const chunksIn = data.chunks || {};
    const keys = Object.keys(chunksIn);
    for (let i = 0; i < keys.length; i++) {
      const key = keys[i];
      const entry = chunksIn[key];
      const modMap = new Map();
      if (Array.isArray(entry)) {
        for (let j = 0; j + 1 < entry.length; j += 2) {
          modMap.set(entry[j] | 0, entry[j + 1] & 255);
        }
      } else if (entry && typeof entry === 'object') {
        const idxs = Object.keys(entry);
        for (let j = 0; j < idxs.length; j++) {
          modMap.set(idxs[j] | 0, entry[idxs[j]] & 255);
        }
      }
      if (modMap.size > 0) {
        store.modifications.set(key, modMap);
      }
    }

    const beIn = data.blockEntities || {};
    const beKeys = Object.keys(beIn);
    for (let i = 0; i < beKeys.length; i++) {
      const k = beKeys[i];
      const beData = cloneData(beIn[k]);
      store.blockEntities.set(k, beData);
      if (beData && beData.type === 'furnace') {
        store.furnacePositions.add(k);
      }
    }
  }

  World.prototype.exportModifications = function () {
    const overworldData = exportDimStore(this._dimStores.overworld);
    const netherData = exportDimStore(this._dimStores.nether);

    return {
      version: 2,
      seed: this.seed,
      dimension: this.dimension,
      // Top-level chunks/blockEntities mirror Overworld for 100% Wave 2 compatibility
      chunks: overworldData.chunks,
      blockEntities: overworldData.blockEntities,
      dimensions: {
        overworld: overworldData,
        nether: netherData,
      },
    };
  };

  World.prototype.importModifications = function (saved) {
    this._dimStores.overworld.modifications.clear();
    this._dimStores.overworld.blockEntities.clear();
    this._dimStores.overworld.furnacePositions.clear();
    this._dimStores.nether.modifications.clear();
    this._dimStores.nether.blockEntities.clear();
    this._dimStores.nether.furnacePositions.clear();

    if (!saved || typeof saved !== 'object') {
      this._bindDimStore('overworld');
      return;
    }

    if (saved.dimensions && typeof saved.dimensions === 'object') {
      importDimStore(this._dimStores.overworld, saved.dimensions.overworld);
      importDimStore(this._dimStores.nether, saved.dimensions.nether);
      this._bindDimStore(saved.dimension === 'nether' ? 'nether' : 'overworld');
    } else {
      // Legacy Wave 2 save format
      importDimStore(this._dimStores.overworld, saved);
      this._bindDimStore('overworld');
    }

    // Re-apply modifications to any already-loaded chunks and refresh lighting
    const canLight = !!(MC.Lighting && typeof MC.Lighting.computeInitialLight === 'function');
    this.chunks.forEach((chunk) => {
      if (chunk.generated) {
        chunk.dimension = this.dimension;
        if (this.dimension === 'nether' && typeof this.generator.generateNetherChunk === 'function') {
          this.generator.generateNetherChunk(chunk);
        } else {
          this.generator.generateChunk(chunk, this.dimension);
        }
        this._applyModificationsToChunk(chunk);
        this._populatePendingChests(chunk);
        chunk.lit = false;
        chunk.dirty = true;
        chunk.urgent = true;
      }
    });
    if (canLight) {
      this.chunks.forEach((chunk) => {
        if (chunk.generated && !chunk.lit) {
          MC.Lighting.computeInitialLight(this, chunk);
        }
      });
    }
  };

  MC.World = World;
})(window.MC = window.MC || {});
