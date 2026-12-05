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

  // Facing direction tables: 0=+Z, 1=-Z, 2=-X, 3=+X, 4=+Y, 5=-Y
  const PISTON_DIRS = [
    [0, 0, 1],
    [0, 0, -1],
    [-1, 0, 0],
    [1, 0, 0],
    [0, 1, 0],
    [0, -1, 0],
  ];
  const REPEATER_DIRS = [
    [0, 0, 1],
    [0, 0, -1],
    [-1, 0, 0],
    [1, 0, 0],
  ];
  // Hopper facing table: 0=down, 1=down, 2=north(-Z), 3=south(+Z), 4=west(-X), 5=east(+X)
  const HOPPER_DIRS = [
    [0, -1, 0],
    [0, -1, 0],
    [0, 0, -1],
    [0, 0, 1],
    [-1, 0, 0],
    [1, 0, 0],
  ];

  function normalizeWorldMode(modeOrOpts) {
    let raw = modeOrOpts;
    if (raw && typeof raw === 'object') {
      raw = raw.worldMode || raw.mode || 'default';
    }
    if (MC.WorldModes && typeof MC.WorldModes.normalizeMode === 'function') {
      return MC.WorldModes.normalizeMode(raw);
    }
    if (typeof raw !== 'string') return 'default';
    const k = raw.trim().toLowerCase().replace(/[\s-]+/g, '_');
    if (k === 'superflat' || k === 'flat') return 'superflat';
    if (k === 'skyblock' || k === 'sky' || k === 'sky_block' || k === 'void') return 'skyblock';
    if (k === 'amplified' || k === 'amp' || k === 'extreme') return 'amplified';
    return 'default';
  }

  function isAutomationBlockId(id) {
    const BLK = MC.BLOCKS || {};
    return id === (BLK.HOPPER || 126) ||
           id === (BLK.OBSERVER || 127) ||
           id === (BLK.DISPENSER || 128) ||
           id === (BLK.DROPPER || 129) ||
           id === (BLK.COMPARATOR || 164);
  }

  function isContainerBlockId(id) {
    const BLK = MC.BLOCKS || {};
    return id === BLK.CHEST ||
           id === BLK.FURNACE ||
           id === BLK.FURNACE_LIT ||
           id === (BLK.HOPPER || 126) ||
           id === (BLK.DISPENSER || 128) ||
           id === (BLK.DROPPER || 129);
  }

  function getItemMaxStack(id) {
    if (MC.Registry && typeof MC.Registry.getMaxStack === 'function') {
      const m = MC.Registry.getMaxStack(id);
      if (typeof m === 'number' && m > 0) return m;
    }
    return 64;
  }

  function cloneSingleItem(slot) {
    if (!slot || !slot.id) return null;
    const out = { id: slot.id, count: 1 };
    if (slot.durability !== undefined) out.durability = slot.durability;
    if (slot.enchants && typeof slot.enchants === 'object') out.enchants = Object.assign({}, slot.enchants);
    if (slot.customName) out.customName = slot.customName;
    return out;
  }

  function canStackSlotItem(a, b) {
    if (!a || !b || a.id !== b.id) return false;
    if (a.durability !== undefined || b.durability !== undefined) return false;
    if (a.customName !== b.customName) return false;
    const aEnch = a.enchants && Object.keys(a.enchants).length > 0;
    const bEnch = b.enchants && Object.keys(b.enchants).length > 0;
    if (aEnch || bEnch) return false;
    return true;
  }

  function canContainerAcceptOne(container, item, fromSide) {
    if (!container || !item || !item.id) return false;
    const maxStack = getItemMaxStack(item.id);
    if (container.type === 'furnace') {
      const field = fromSide === 'side' ? 'fuel' : 'input';
      const cur = container[field];
      if (!cur) return true;
      return canStackSlotItem(cur, item) && (cur.count || 0) < maxStack;
    }
    if (!Array.isArray(container.slots)) return false;
    for (let i = 0; i < container.slots.length; i++) {
      const s = container.slots[i];
      if (!s) return true;
      if (canStackSlotItem(s, item) && (s.count || 0) < maxStack) return true;
    }
    return false;
  }

  function insertOneIntoContainer(container, item, fromSide) {
    if (!container || !item || !item.id) return false;
    const maxStack = getItemMaxStack(item.id);
    if (container.type === 'furnace') {
      const field = fromSide === 'side' ? 'fuel' : 'input';
      const cur = container[field];
      if (!cur) {
        container[field] = cloneSingleItem(item);
        return true;
      }
      if (canStackSlotItem(cur, item) && (cur.count || 0) < maxStack) {
        cur.count = (cur.count || 0) + 1;
        return true;
      }
      return false;
    }
    if (!Array.isArray(container.slots)) return false;
    if (maxStack > 1) {
      for (let i = 0; i < container.slots.length; i++) {
        const s = container.slots[i];
        if (s && canStackSlotItem(s, item) && (s.count || 0) < maxStack) {
          s.count = (s.count || 0) + 1;
          return true;
        }
      }
    }
    for (let i = 0; i < container.slots.length; i++) {
      if (!container.slots[i]) {
        container.slots[i] = cloneSingleItem(item);
        return true;
      }
    }
    return false;
  }

  function peekExtractableItem(container) {
    if (!container) return null;
    if (container.type === 'furnace') {
      const out = container.output;
      return (out && out.id && out.count > 0) ? out : null;
    }
    if (!Array.isArray(container.slots)) return null;
    for (let i = 0; i < container.slots.length; i++) {
      const s = container.slots[i];
      if (s && s.id && s.count > 0) return s;
    }
    return null;
  }

  function extractOneFromContainer(container) {
    if (!container) return null;
    if (container.type === 'furnace') {
      const out = container.output;
      if (!out || !out.id || out.count <= 0) return null;
      const item = cloneSingleItem(out);
      out.count -= 1;
      if (out.count <= 0) container.output = null;
      return item;
    }
    if (!Array.isArray(container.slots)) return null;
    for (let i = 0; i < container.slots.length; i++) {
      const s = container.slots[i];
      if (s && s.id && s.count > 0) {
        const item = cloneSingleItem(s);
        s.count -= 1;
        if (s.count <= 0) container.slots[i] = null;
        return item;
      }
    }
    return null;
  }

  function computeContainerComparatorLevel(container) {
    if (!container) return 0;
    let totalSlots = 0;
    let sumRatio = 0;
    let hasAny = false;
    if (container.type === 'furnace') {
      const fields = [container.input, container.fuel, container.output];
      totalSlots = 3;
      for (let i = 0; i < 3; i++) {
        const s = fields[i];
        if (s && s.id && s.count > 0) {
          hasAny = true;
          sumRatio += Math.min(1, s.count / Math.max(1, getItemMaxStack(s.id)));
        }
      }
    } else if (Array.isArray(container.slots) && container.slots.length > 0) {
      totalSlots = container.slots.length;
      for (let i = 0; i < totalSlots; i++) {
        const s = container.slots[i];
        if (s && s.id && s.count > 0) {
          hasAny = true;
          sumRatio += Math.min(1, s.count / Math.max(1, getItemMaxStack(s.id)));
        }
      }
    }
    if (!hasAny || totalSlots <= 0) return 0;
    return Math.min(15, 1 + Math.floor((sumRatio / totalSlots) * 14));
  }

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
      meta: new Uint8Array(CHUNK_VOL),
      light: new Uint8Array(CHUNK_VOL),
      biomes: new Uint8Array(CHUNK_X * CHUNK_Z),
      pendingChests: [],
      pendingMobs: [],
      pendingCrystals: [],
      generated: false,
      lit: false,
      dirty: true,
      urgent: false,
      modified: false,
    };
  }

  function createDimStore() {
    return {
      modifications: new Map(), // chunkKey -> Map<idx, { id, meta } | id>
      blockEntities: new Map(), // "wx,wy,wz" -> data
      furnacePositions: new Set(), // "wx,wy,wz"
      automationPositions: new Set(), // "wx,wy,wz"
      observerState: new Map(), // "wx,wy,wz" -> { lastId, lastMeta, pulseTimer }
      spawnedChunks: new Set(), // "cx,cz"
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
    } else if (lootTable === 'fortress' || lootTable === 'nether_fortress') {
      guaranteed = [
        { id: I.GOLD_INGOT, min: 2, max: 6 },
        { id: I.BLAZE_ROD, min: 1, max: 3 },
        { id: I.DIAMOND, min: 1, max: 2 },
      ];
      pool = [
        { id: I.IRON_CHESTPLATE, min: 1, max: 1 },
        { id: I.IRON_HELMET, min: 1, max: 1 },
        { id: I.FLINT_AND_STEEL, min: 1, max: 1 },
        { id: I.SADDLE, min: 1, max: 1 },
        { id: I.NETHER_WART_ITEM, min: 2, max: 6 },
        { id: I.DISC_PIGSTEP, min: 1, max: 1 },
        { id: I.DISC_CHIRP, min: 1, max: 1 },
        { id: I.ENCHANTED_BOOK, min: 1, max: 1 },
      ];
    } else if (lootTable === 'stronghold' || lootTable === 'stronghold_library') {
      guaranteed = [
        { id: I.DIAMOND, min: 1, max: 3 },
        { id: I.EYE_OF_ENDER, min: 1, max: 2 },
        { id: I.PAPER, min: 4, max: 10 },
      ];
      pool = [
        { id: I.BOOK, min: 2, max: 5 },
        { id: I.ENCHANTED_BOOK, min: 1, max: 1 },
        { id: I.IRON_INGOT, min: 2, max: 6 },
        { id: I.GOLD_INGOT, min: 2, max: 5 },
        { id: I.APPLE, min: 2, max: 4 },
        { id: I.DISC_MALL, min: 1, max: 1 },
        { id: I.DISC_MELLOHI, min: 1, max: 1 },
        { id: I.DISC_CAT, min: 1, max: 1 },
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
        { id: I.DISC_BLOCKS, min: 1, max: 1 },
        { id: I.ENCHANTED_BOOK, min: 1, max: 1 },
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
        { id: I.DISC_CAT, min: 1, max: 1 },
        { id: I.NAME_TAG, min: 1, max: 1 },
        { id: I.ENCHANTED_BOOK, min: 1, max: 1 },
      ];
    }

    const items = [];
    for (let i = 0; i < guaranteed.length; i++) {
      const g = guaranteed[i];
      if (g.id) items.push({ id: g.id, count: randInt(g.min, g.max) });
    }
    const validPool = pool.filter((p) => p && p.id);
    const extraCount = randInt(2, 4);
    for (let i = 0; i < extraCount && validPool.length > 0; i++) {
      const pick = validPool[Math.floor(rng() * validPool.length)];
      if (pick && pick.id) {
        items.push({ id: pick.id, count: randInt(pick.min, pick.max) });
      }
    }

    const bookEnchants = ['sharpness', 'efficiency', 'protection', 'unbreaking', 'power', 'knockback'];

    // Place items into deterministic scattered chest slots (0..26)
    const usedSlots = new Set();
    for (let i = 0; i < items.length; i++) {
      const it = items[i];
      const info = MC.Registry && MC.Registry.getItemInfo ? MC.Registry.getItemInfo(it.id) : null;
      const slotObj = { id: it.id, count: it.count };
      if (info && info.durability > 0) slotObj.durability = info.durability;
      if (I.ENCHANTED_BOOK && it.id === I.ENCHANTED_BOOK) {
        const eid = bookEnchants[Math.floor(rng() * bookEnchants.length)];
        const maxLvl = (MC.ENCHANTS && MC.ENCHANTS[eid] && MC.ENCHANTS[eid].maxLevel) || 3;
        slotObj.enchants = {};
        slotObj.enchants[eid] = 1 + Math.floor(rng() * Math.min(3, maxLvl));
      }

      let slotIdx = Math.floor(rng() * 27);
      for (let tries = 0; tries < 27 && usedSlots.has(slotIdx); tries++) {
        slotIdx = (slotIdx + 1) % 27;
      }
      usedSlots.add(slotIdx);
      chest.slots[slotIdx] = slotObj;
    }

    return chest;
  }

  function World(seed, opts) {
    const rawMode = (opts && typeof opts === 'object')
      ? (opts.worldMode || opts.worldType || opts.mode || 'default')
      : opts;
    this.worldMode = normalizeWorldMode(rawMode);
    const canonicalSeed = (MC.Noise && typeof MC.Noise.normalizeSeed === 'function')
      ? MC.Noise.normalizeSeed(seed)
      : seed;
    this.generator = new MC.WorldGen(canonicalSeed, this.worldMode);
    this.worldGen = this.generator;
    this.seed = this.generator.seed | 0;
    this._fingerprintCache = new Map();
    this.dimension = (opts && typeof opts === 'object' && (opts.dimension === 'nether' || opts.dimension === 'end'))
      ? opts.dimension
      : 'overworld';
    this.dragonDefeated = false;
    this._overworldReturnPos = null;
    this.enderChest = new Array(27).fill(null);
    this.repeaterQueue = [];
    this.entities = null;
    this._campfireDrops = [];
    this.onCampfireDrop = null;
    this._dimStores = {
      overworld: createDimStore(),
      nether: createDimStore(),
      end: createDimStore(),
    };
    this.chunks = new Map();
    this.modifications = this._dimStores.overworld.modifications;
    this.blockEntities = this._dimStores.overworld.blockEntities;
    this.furnacePositions = this._dimStores.overworld.furnacePositions;
    this.automationPositions = this._dimStores.overworld.automationPositions;
    this._observerState = this._dimStores.overworld.observerState;
    this._waterQueue = [];
    this._waterQueuedKeys = new Set();
    this._fluidReactQueue = [];
    this._fluidReactKeys = new Set();
    this._buttonTimers = new Map(); // "wx,wy,wz" -> remainingSec
    this._activePlates = new Set(); // "wx,wy,wz"
    this._pendingMobSpawns = [];
    this._pendingCrystalSpawns = [];
    this._lastEntities = null;
    this._lastAudio = null;
    this._waterAccum = 0;
    this._grassAccum = 0;
    this._plateAccum = 0;
    this._toUnloadBuf = [];
    this._urgentBuf = [];
    this._staleAutoBuf = [];
    this._autoKeysBuf = [];
  }

  World.prototype.setWorldMode = function (mode) {
    const next = normalizeWorldMode(mode);
    this.worldMode = next;
    if (this._fingerprintCache) this._fingerprintCache.clear();
    if (this.generator) {
      if (typeof this.generator.setWorldMode === 'function') {
        this.generator.setWorldMode(next);
      } else {
        this.generator.worldMode = next;
      }
    }
    return this.worldMode;
  };

  /**
   * Computes a fast, 100% deterministic fingerprint of the base generated terrain
   * around origin (0, 0) for (this.seed, this.worldMode, dimension).
   * Purely a function of the generator — unaffected by player edits or chunk load order.
   */
  World.prototype.getWorldFingerprint = function (dimension) {
    const dim = (dimension === 'nether' || dimension === 'end') ? dimension : 'overworld';
    const mode = this.worldMode || 'default';
    const cacheKey = `${this.seed}|${mode}|${dim}`;
    if (this._fingerprintCache && this._fingerprintCache.has(cacheKey)) {
      return this._fingerprintCache.get(cacheKey);
    }

    let h1 = 0x811c9dc5;
    let h2 = 0x9e3779b9;
    function mix(v) {
      h1 ^= (v & 0xff);
      h1 = Math.imul(h1, 0x01000193);
      h2 ^= ((v + 0x55) & 0xff);
      h2 = Math.imul(h2, 0x85ebca6b);
    }

    // Mix seed and worldMode tag
    const s = this.seed | 0;
    mix(s & 0xff); mix((s >>> 8) & 0xff); mix((s >>> 16) & 0xff); mix((s >>> 24) & 0xff);
    for (let i = 0; i < mode.length; i++) mix(mode.charCodeAt(i));
    for (let i = 0; i < dim.length; i++) mix(dim.charCodeAt(i));

    // Sample a fixed 2x2 chunk grid around (0,0): chunks (-1,-1), (0,-1), (-1,0), (0,0)
    const sampleCoords = [[-1, -1], [0, -1], [-1, 0], [0, 0]];
    const scratchBlocks = new Uint8Array(CHUNK_VOL);
    const scratchMeta = new Uint8Array(CHUNK_VOL);
    const scratchLight = new Uint8Array(CHUNK_VOL);
    const scratchBiomes = new Uint8Array(CHUNK_X * CHUNK_Z);

    for (let ci = 0; ci < sampleCoords.length; ci++) {
      const cx = sampleCoords[ci][0];
      const cz = sampleCoords[ci][1];
      scratchBlocks.fill(0);
      scratchMeta.fill(0);
      scratchBiomes.fill(0);
      const fakeChunk = {
        cx,
        cz,
        key: `${cx},${cz}`,
        dimension: dim,
        blocks: scratchBlocks,
        meta: scratchMeta,
        light: scratchLight,
        biomes: scratchBiomes,
        pendingChests: [],
        pendingMobs: [],
        pendingCrystals: [],
        structures: [],
      };
      if (dim === 'nether' && typeof this.generator.generateNetherChunk === 'function') {
        this.generator.generateNetherChunk(fakeChunk);
      } else if (dim === 'end' && typeof this.generator.generateEndChunk === 'function') {
        this.generator.generateEndChunk(fakeChunk);
      } else {
        this.generator.generateChunk(fakeChunk, dim);
      }
      // Sample 4x4 grid of columns across every 2 Y-levels + surface height for strong sensitivity & speed
      for (let lz = 0; lz < CHUNK_Z; lz += 4) {
        for (let lx = 0; lx < CHUNK_X; lx += 4) {
          const col = (lz << 4) | lx;
          mix(scratchBiomes[col]);
          let topY = 0;
          for (let y = 0; y < CHUNK_Y; y += 2) {
            const bid = scratchBlocks[(y << 8) | col];
            mix(bid);
            if (bid !== 0) topY = y;
          }
          mix(topY);
        }
      }
    }

    h1 ^= h1 >>> 16; h1 = Math.imul(h1, 0x85ebca6b); h1 ^= h1 >>> 13;
    h2 ^= h2 >>> 16; h2 = Math.imul(h2, 0xc2b2ae35); h2 ^= h2 >>> 13;
    const fp = 'v2:' + (h1 >>> 0).toString(16).padStart(8, '0') + (h2 >>> 0).toString(16).padStart(8, '0');
    if (this._fingerprintCache) {
      this._fingerprintCache.set(cacheKey, fp);
    }
    return fp;
  };

  /**
   * Exports all modified blocks across all dimensions as a flat list for Multiplayer V2 room seeding.
   */
  World.prototype.exportModifiedBlockList = function (maxBlocks) {
    const cap = (typeof maxBlocks === 'number' && maxBlocks > 0) ? Math.floor(maxBlocks) : 5000;
    const out = [];
    const dims = ['overworld', 'nether', 'end'];
    for (let di = 0; di < dims.length && out.length < cap; di++) {
      const dim = dims[di];
      const store = this._dimStores && this._dimStores[dim];
      if (!store || !store.modifications) continue;
      store.modifications.forEach((modMap, chunkKey) => {
        if (out.length >= cap) return;
        const parts = String(chunkKey).split(',');
        if (parts.length < 2) return;
        const cx = parts[0] | 0;
        const cz = parts[1] | 0;
        const x0 = cx * CHUNK_X;
        const z0 = cz * CHUNK_Z;
        modMap.forEach((entry, idx) => {
          if (out.length >= cap) return;
          const wy = (idx >> 8) & 0xff;
          const lz = (idx >> 4) & 0xf;
          const lx = idx & 0xf;
          const id = (typeof entry === 'object' && entry !== null) ? (entry.id & 0xff) : (entry & 0xff);
          const meta = (typeof entry === 'object' && entry !== null) ? ((entry.meta || 0) & 0xff) : 0;
          out.push({ dim, x: x0 + lx, y: wy, z: z0 + lz, id, meta });
        });
      });
    }
    return out;
  };

  /**
   * Applies a single remote block edit cleanly in either the active dimension or an off-dimension store.
   */
  World.prototype.applyRemoteBlockEdit = function (dim, wx, wy, wz, id, meta) {
    const targetDim = (dim === 'nether' || dim === 'end') ? dim : 'overworld';
    const ix = Math.floor(wx);
    const iy = Math.floor(wy);
    const iz = Math.floor(wz);
    if (iy < 0 || iy >= CHUNK_Y) return false;
    const bid = (id | 0) & 0xff;
    const bmeta = (meta | 0) & 0xff;
    const curDim = this.dimension || 'overworld';
    if (targetDim === curDim) {
      if (bmeta !== 0) {
        this.setBlock(ix, iy, iz, bid, bmeta, { recordMod: true });
        if (typeof this.setMeta === 'function' && (!this.getMeta || this.getMeta(ix, iy, iz) !== bmeta)) {
          this.setMeta(ix, iy, iz, bmeta);
        }
      } else {
        this.setBlock(ix, iy, iz, bid, { recordMod: true, meta: 0 });
        if (typeof this.setMeta === 'function' && this.getMeta && this.getMeta(ix, iy, iz) !== 0) {
          this.setMeta(ix, iy, iz, 0);
        }
      }
      if (typeof this.updateRedstone === 'function') {
        this.updateRedstone(ix, iy, iz);
      }
      return true;
    }
    if (!this._dimStores[targetDim]) this._dimStores[targetDim] = createDimStore();
    const store = this._dimStores[targetDim];
    const cx = ix >> 4;
    const cz = iz >> 4;
    const lx = ix & 15;
    const lz = iz & 15;
    const idx = (iy << 8) | (lz << 4) | lx;
    const ck = cx + ',' + cz;
    let modMap = store.modifications.get(ck);
    if (!modMap) {
      modMap = new Map();
      store.modifications.set(ck, modMap);
    }
    modMap.set(idx, bmeta !== 0 ? { id: bid, meta: bmeta } : bid);
    return true;
  };

  /**
   * Batch-applies an array of { dim?, x, y, z, id, meta? } block entries from Multiplayer V2 server snapshot.
   */
  World.prototype.applyBlockList = function (blocks) {
    if (!Array.isArray(blocks) || blocks.length === 0) return 0;
    let applied = 0;
    const dirtyChunks = new Set();
    const curDim = this.dimension || 'overworld';
    for (let i = 0; i < blocks.length; i++) {
      const b = blocks[i];
      if (!b || typeof b !== 'object') continue;
      const ix = Math.floor(Number(b.x));
      const iy = Math.floor(Number(b.y));
      const iz = Math.floor(Number(b.z));
      const bid = Number(b.id);
      if (!Number.isFinite(ix) || !Number.isFinite(iy) || !Number.isFinite(iz) || !Number.isFinite(bid)) continue;
      if (iy < 0 || iy >= CHUNK_Y) continue;
      const dim = (b.dim === 'nether' || b.dim === 'end' || b.dimension === 'nether' || b.dimension === 'end')
        ? (b.dim || b.dimension)
        : 'overworld';
      const bmeta = Number.isFinite(Number(b.meta)) ? ((Number(b.meta) | 0) & 0xff) : 0;
      const clampedId = (bid | 0) & 0xff;
      if (!this._dimStores[dim]) this._dimStores[dim] = createDimStore();
      const store = this._dimStores[dim];
      const cx = ix >> 4;
      const cz = iz >> 4;
      const lx = ix & 15;
      const lz = iz & 15;
      const idx = (iy << 8) | (lz << 4) | lx;
      const ck = cx + ',' + cz;
      let modMap = store.modifications.get(ck);
      if (!modMap) {
        modMap = new Map();
        store.modifications.set(ck, modMap);
      }
      modMap.set(idx, bmeta !== 0 ? { id: clampedId, meta: bmeta } : clampedId);
      if (dim === curDim) {
        const ch = this.chunks.get(ck);
        if (ch && ch.generated) {
          ch.blocks[idx] = clampedId;
          if (ch.meta) ch.meta[idx] = bmeta;
          ch.modified = true;
          ch.dirty = true;
          ch.urgent = true;
          dirtyChunks.add(ch);
        }
      }
      applied++;
    }
    if (dirtyChunks.size > 0 && MC.Lighting && typeof MC.Lighting.computeInitialLight === 'function') {
      dirtyChunks.forEach((ch) => {
        try { MC.Lighting.computeInitialLight(this, ch); } catch (_) {}
      });
    }
    return applied;
  };

  World.prototype._bindDimStore = function (dim) {
    const d = dim === 'nether' ? 'nether' : (dim === 'end' ? 'end' : 'overworld');
    if (!this._dimStores[d]) this._dimStores[d] = createDimStore();
    this.dimension = d;
    this.modifications = this._dimStores[d].modifications;
    this.blockEntities = this._dimStores[d].blockEntities;
    this.furnacePositions = this._dimStores[d].furnacePositions;
    this.automationPositions = this._dimStores[d].automationPositions;
    this._observerState = this._dimStores[d].observerState;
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
    if (!chunk.meta) chunk.meta = new Uint8Array(CHUNK_VOL);
    mods.forEach((entry, idx) => {
      if (idx >= 0 && idx < CHUNK_VOL) {
        if (typeof entry === 'number') {
          chunk.blocks[idx] = entry & 255;
        } else if (entry && typeof entry === 'object') {
          chunk.blocks[idx] = (entry.id || 0) & 255;
          chunk.meta[idx] = (entry.meta || 0) & 255;
        }
      }
    });
    chunk.modified = true;
  };

  World.prototype._populatePendingChests = function (chunk) {
    if (!chunk) return;
    const BLK = MC.BLOCKS;
    if (Array.isArray(chunk.pendingChests) && chunk.pendingChests.length > 0) {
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
    }

    // Skyblock starter chest at MC.WorldModes.SKYBLOCK_CHEST_POS ({ x: 0, y: 65, z: 3 }) in chunk (0, 0)
    if (this.dimension === 'overworld' && this.worldMode === 'skyblock' && chunk.cx === 0 && chunk.cz === 0) {
      const sbPos = (MC.WorldModes && MC.WorldModes.SKYBLOCK_CHEST_POS)
        ? MC.WorldModes.SKYBLOCK_CHEST_POS
        : { x: 0, y: 65, z: 3 };
      const sx = sbPos.x | 0;
      const sy = sbPos.y | 0;
      const sz = sbPos.z | 0;
      const sIdx = (sy << 8) | ((sz & 15) << 4) | (sx & 15);
      const sKey = sx + ',' + sy + ',' + sz;
      if (chunk.blocks[sIdx] === BLK.CHEST && !this.blockEntities.has(sKey)) {
        const sbChest = (MC.WorldModes && typeof MC.WorldModes.createSkyblockChest === 'function')
          ? MC.WorldModes.createSkyblockChest()
          : { type: 'chest', slots: new Array(27).fill(null) };
        this.setBlockEntity(sx, sy, sz, sbChest);
      }
    }

    const store = this._dimStores[this.dimension];
    if (store && !store.spawnedChunks.has(chunk.key)) {
      let recorded = false;
      if (Array.isArray(chunk.pendingMobs) && chunk.pendingMobs.length > 0) {
        for (let i = 0; i < chunk.pendingMobs.length; i++) {
          this._pendingMobSpawns.push(chunk.pendingMobs[i]);
        }
        recorded = true;
      }
      if (Array.isArray(chunk.pendingCrystals) && chunk.pendingCrystals.length > 0) {
        for (let i = 0; i < chunk.pendingCrystals.length; i++) {
          this._pendingCrystalSpawns.push(chunk.pendingCrystals[i]);
        }
        recorded = true;
      }
      if (recorded) store.spawnedChunks.add(chunk.key);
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
      } else if (this.dimension === 'end' && typeof this.generator.generateEndChunk === 'function') {
        this.generator.generateEndChunk(chunk);
      } else {
        this.generator.generateChunk(chunk, this.dimension);
      }
      this._applyModificationsToChunk(chunk);
      this._populatePendingChests(chunk);
      // Mark all 8 neighbors (cardinal + diagonal corners) dirty so cross-chunk faces and AO refresh
      for (let dz = -1; dz <= 1; dz++) {
        for (let dx = -1; dx <= 1; dx++) {
          if (dx === 0 && dz === 0) continue;
          const nb = this.getChunk(cx + dx, cz + dz);
          if (nb && nb.lit) nb.dirty = true;
        }
      }
    }
    return chunk;
  };

  World.prototype.getBlock = function (wx, wy, wz) {
    const ix = Math.floor(wx);
    const iy = Math.floor(wy);
    const iz = Math.floor(wz);
    if (iy < 0) return this.dimension === 'end' ? MC.BLOCKS.AIR : MC.BLOCKS.BEDROCK;
    if (iy >= CHUNK_Y) return MC.BLOCKS.AIR;
    const chunk = this.chunks.get((ix >> 4) + ',' + (iz >> 4));
    if (!chunk || !chunk.generated) return MC.BLOCKS.AIR;
    return chunk.blocks[(iy << 8) | ((iz & 15) << 4) | (ix & 15)];
  };

  World.prototype.getMeta = function (wx, wy, wz) {
    const ix = Math.floor(wx);
    const iy = Math.floor(wy);
    const iz = Math.floor(wz);
    if (iy < 0 || iy >= CHUNK_Y) return 0;
    const chunk = this.chunks.get((ix >> 4) + ',' + (iz >> 4));
    if (!chunk || !chunk.generated || !chunk.meta) return 0;
    return chunk.meta[(iy << 8) | ((iz & 15) << 4) | (ix & 15)];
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
    const dx = lx === 0 ? -1 : (lx === CHUNK_X - 1 ? 1 : 0);
    const dz = lz === 0 ? -1 : (lz === CHUNK_Z - 1 ? 1 : 0);
    if (dx !== 0) mark(cx + dx, cz);
    if (dz !== 0) mark(cx, cz + dz);
    if (dx !== 0 && dz !== 0) mark(cx + dx, cz + dz);
  };

  World.prototype.setMeta = function (wx, wy, wz, val, opts) {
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
    const metaVal = val & 255;

    const chunk = this.chunks.get(key);
    if (!chunk || !chunk.generated) return false;
    if (!chunk.meta) chunk.meta = new Uint8Array(CHUNK_VOL);
    if (chunk.meta[idx] === metaVal) return false;

    const blockId = chunk.blocks[idx];
    chunk.meta[idx] = metaVal;

    const recordMod = !opts || opts.recordMod !== false;
    if (recordMod) {
      let mods = this.modifications.get(key);
      if (!mods) {
        mods = new Map();
        this.modifications.set(key, mods);
      }
      mods.set(idx, { id: blockId, meta: metaVal });
      chunk.modified = true;
    }

    chunk.dirty = true;
    chunk.urgent = true;
    this._markNeighborsDirty(cx, cz, lx, lz, true);

    const BLK = MC.BLOCKS;
    const skipRelight = !!(opts && opts.skipRelight);
    if (!skipRelight && (blockId === (BLK.REDSTONE_TORCH || 67) || blockId === (BLK.CAMPFIRE || 92)) && chunk.lit && MC.Lighting && typeof MC.Lighting.relightAt === 'function') {
      const affected = MC.Lighting.relightAt(this, ix, iy, iz, blockId, blockId);
      affected.forEach((k) => {
        const c = this.chunks.get(k);
        if (c) {
          c.dirty = true;
          c.urgent = true;
        }
      });
    }

    return true;
  };

  World.prototype.setBlock = function (wx, wy, wz, id, metaOrOpts, maybeOpts) {
    const ix = Math.floor(wx);
    const iy = Math.floor(wy);
    const iz = Math.floor(wz);
    if (iy < 0 || iy >= CHUNK_Y) return false;

    let opts = null;
    let blockMeta = 0;
    if (typeof metaOrOpts === 'number') {
      blockMeta = metaOrOpts & 255;
      opts = (maybeOpts && typeof maybeOpts === 'object') ? maybeOpts : null;
    } else if (metaOrOpts && typeof metaOrOpts === 'object') {
      opts = metaOrOpts;
      blockMeta = typeof opts.meta === 'number' ? (opts.meta & 255) : 0;
    }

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
          mods.set(idx, blockMeta !== 0 ? { id: blockId, meta: blockMeta } : blockId);
        }
        return false;
      }
    }

    if (!chunk.meta) chunk.meta = new Uint8Array(CHUNK_VOL);
    const oldId = chunk.blocks[idx];
    const oldMeta = chunk.meta[idx];
    if (oldId === blockId && oldMeta === blockMeta) return false;

    chunk.blocks[idx] = blockId;
    chunk.meta[idx] = blockMeta;

    if (recordMod) {
      let mods = this.modifications.get(key);
      if (!mods) {
        mods = new Map();
        this.modifications.set(key, mods);
      }
      mods.set(idx, blockMeta !== 0 ? { id: blockId, meta: blockMeta } : blockId);
      chunk.modified = true;
    }

    // Maintain block entities cleanly (preserve Furnace data on FURNACE <-> FURNACE_LIT)
    const BREWING_STAND = BLK.BREWING_STAND || 75;
    const JUKEBOX = BLK.JUKEBOX || 89;
    const CAMPFIRE = BLK.CAMPFIRE || 92;
    const OAK_SIGN = BLK.OAK_SIGN || 94;
    const PISTON = BLK.PISTON || 84;
    const STICKY_PISTON = BLK.STICKY_PISTON || 85;
    const PISTON_HEAD = BLK.PISTON_HEAD || 86;
    const RAIL = BLK.RAIL || 82;
    const POWERED_RAIL = BLK.POWERED_RAIL || 83;
    const WITHER_SKULL_BLOCK = BLK.WITHER_SKULL_BLOCK || 81;

    const HOPPER = BLK.HOPPER || 126;
    const OBSERVER = BLK.OBSERVER || 127;
    const DISPENSER = BLK.DISPENSER || 128;
    const DROPPER = BLK.DROPPER || 129;
    const COMPARATOR = BLK.COMPARATOR || 164;

    const wasFurnace = oldId === BLK.FURNACE || oldId === BLK.FURNACE_LIT;
    const isFurnace = blockId === BLK.FURNACE || blockId === BLK.FURNACE_LIT;
    if ((oldId === BLK.CHEST && blockId !== BLK.CHEST) ||
        (wasFurnace && !isFurnace) ||
        (oldId === BREWING_STAND && blockId !== BREWING_STAND) ||
        (oldId === CAMPFIRE && blockId !== CAMPFIRE) ||
        (oldId === OAK_SIGN && blockId !== OAK_SIGN) ||
        (oldId === HOPPER && blockId !== HOPPER) ||
        (oldId === DISPENSER && blockId !== DISPENSER) ||
        (oldId === DROPPER && blockId !== DROPPER)) {
      this.deleteBlockEntity(ix, iy, iz);
    } else if (oldId === JUKEBOX && blockId !== JUKEBOX) {
      if (MC.Audio && typeof MC.Audio.stopDisc === 'function') {
        try { MC.Audio.stopDisc(ix + 0.5, iy + 0.5, iz + 0.5); } catch (_) {}
      }
      this.deleteBlockEntity(ix, iy, iz);
    } else if (isFurnace) {
      this.furnacePositions.add(ix + ',' + iy + ',' + iz);
    }

    const posKey = ix + ',' + iy + ',' + iz;
    if (isAutomationBlockId(blockId)) {
      this.automationPositions.add(posKey);
      if (blockId === HOPPER && !this.getBlockEntity(ix, iy, iz)) {
        this.ensureContainer(ix, iy, iz, 'hopper');
      } else if (blockId === DISPENSER && !this.getBlockEntity(ix, iy, iz)) {
        this.ensureContainer(ix, iy, iz, 'dispenser');
      } else if (blockId === DROPPER && !this.getBlockEntity(ix, iy, iz)) {
        this.ensureContainer(ix, iy, iz, 'dropper');
      } else if (blockId === OBSERVER && oldId !== OBSERVER) {
        this._observerState.delete(posKey);
      }
    } else if (isAutomationBlockId(oldId)) {
      this.automationPositions.delete(posKey);
      this._observerState.delete(posKey);
    }
    if (blockId === OAK_SIGN && !this.getBlockEntity(ix, iy, iz)) {
      this.setBlockEntity(ix, iy, iz, { type: 'sign', lines: ['', '', '', ''] });
    }
    if ((oldId === PISTON || oldId === STICKY_PISTON) && blockId !== oldId && (oldMeta & 8)) {
      const fDir = PISTON_DIRS[oldMeta & 7] || PISTON_DIRS[0];
      const hx = ix + fDir[0], hy = iy + fDir[1], hz = iz + fDir[2];
      if (this.getBlock(hx, hy, hz) === PISTON_HEAD) {
        this.setBlock(hx, hy, hz, BLK.AIR, 0, { recordMod: true, skipRedstone: true });
      }
    }

    // Trigger limited water flow when MC.Fluids is not loaded (legacy fallback)
    const hasFluidsMod = !!(MC.Fluids && typeof MC.Fluids.onBlockChanged === 'function');
    if (!hasFluidsMod && (!opts || opts.triggerFluid !== false)) {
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

    // Authentic fluid flow, draining, lava+water reactions & hot-ice tracking (after relighting)
    if (hasFluidsMod) {
      MC.Fluids.onBlockChanged(this, ix, iy, iz, oldId, oldMeta, blockId, blockMeta, opts);
    } else if ((!opts || opts.triggerFluid !== false) && (blockId === BLK.WATER || blockId === BLK.LAVA)) {
      this._checkFluidReactionAt(ix, iy, iz, (opts && opts.entities) || this.entities || this._lastEntities);
    } else if (blockId === BLK.WATER || blockId === BLK.LAVA) {
      this._enqueueFluidReact(ix, iy, iz);
    }

    // Auto-connect adjacent rails on placement/removal
    if ((!opts || opts.skipRailUpdate !== true) &&
        (blockId === RAIL || blockId === POWERED_RAIL || oldId === RAIL || oldId === POWERED_RAIL)) {
      this.updateRailShape(ix, iy, iz);
    }

    // Trigger Redstone BFS update when redstone components or adjacent blocks change
    if (!opts || opts.skipRedstone !== true) {
      if (this._isRedstoneRelated(oldId) || this._isRedstoneRelated(blockId) || this._hasAdjacentRedstone(ix, iy, iz)) {
        this.updateRedstone(ix, iy, iz, (opts && opts.entities) || this.entities || this._lastEntities);
      }
    }

    // Vanilla block physics: gravity, support detachment, sponge, concrete powder, portal collapse, farmland crush
    if (!this.skipBlockPhysics && (!opts || opts.skipPhysics !== true) &&
        MC.BlockPhysics && MC.BlockPhysics.defaultEngine) {
      MC.BlockPhysics.defaultEngine.onBlockChanged(this, ix, iy, iz, oldId, blockId, {
        entities: (opts && opts.entities) || this.entities || this._lastEntities,
        audio: (opts && opts.audio) || this._lastAudio
      });
    }

    if (MC.Fire && typeof MC.Fire.onBlockChanged === 'function') {
      MC.Fire.onBlockChanged(this, ix, iy, iz, oldId, blockId);
    }

    // Auto-detect Wither T-pattern summon when placing Wither Skull with active entities
    if ((!opts || opts.skipWitherCheck !== true) && blockId === WITHER_SKULL_BLOCK) {
      const ent = (opts && opts.entities) || this.entities || this._lastEntities;
      if (ent) {
        this.checkWitherSummon(ix, iy, iz, ent);
      }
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

  World.prototype._checkFluidReactionAt = function (wx, wy, wz, entities, audio) {
    if (MC.Fluids && typeof MC.Fluids.checkReactionsAt === 'function') {
      return MC.Fluids.checkReactionsAt(this, wx, wy, wz, entities, audio);
    }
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
    if (this.dimension === 'end') {
      return MC.BIOMES.THE_END !== undefined ? MC.BIOMES.THE_END : 10;
    }
    const ix = Math.floor(wx);
    const iz = Math.floor(wz);
    const chunk = this.chunks.get((ix >> 4) + ',' + (iz >> 4));
    if (this.dimension === 'nether') {
      if (chunk && chunk.generated && chunk.biomes) {
        const nb = chunk.biomes[((iz & 15) << 4) | (ix & 15)];
        if (nb !== 0) return nb;
      }
      if (this.generator && typeof this.generator.getNetherBiome === 'function') {
        return this.generator.getNetherBiome(ix, iz);
      }
      return MC.BIOMES.NETHER !== undefined ? MC.BIOMES.NETHER : 9;
    }
    if (chunk && chunk.generated) {
      return chunk.biomes[((iz & 15) << 4) | (ix & 15)];
    }
    return this.generator.getBiome(ix, iz);
  };

  World.prototype.getBiomeAt = World.prototype.getBiome;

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

  World.prototype.findNearestStronghold = function (x, z) {
    const px = (typeof x === 'number' && isFinite(x)) ? x : 0;
    const pz = (typeof z === 'number' && isFinite(z)) ? z : 0;
    let coords = null;
    if (MC.WorldGen && typeof MC.WorldGen.getStrongholdCoords === 'function') {
      coords = MC.WorldGen.getStrongholdCoords(this.seed);
    } else if (this.generator && typeof this.generator.getStrongholdCoords === 'function') {
      coords = this.generator.getStrongholdCoords(this.seed);
    }
    if (!Array.isArray(coords) || coords.length === 0) {
      const rng = makeSeededRng(((this.seed | 0) ^ 0x5f3759df) >>> 0);
      const baseAng = rng() * Math.PI * 2;
      coords = [];
      for (let i = 0; i < 3; i++) {
        const ang = baseAng + (i * Math.PI * 2) / 3;
        const radius = 180 + rng() * 80;
        coords.push({
          x: Math.round(Math.cos(ang) * radius),
          y: 22,
          z: Math.round(Math.sin(ang) * radius),
        });
      }
    }
    let best = null;
    let bestDistSq = Infinity;
    for (let i = 0; i < coords.length; i++) {
      const c = coords[i];
      if (!c) continue;
      const sx = Array.isArray(c) ? c[0] : (typeof c.x === 'number' ? c.x : c.wx);
      const sy = Array.isArray(c) ? (c.length >= 3 ? c[1] : 22) : (typeof c.y === 'number' ? c.y : (typeof c.wy === 'number' ? c.wy : 22));
      const sz = Array.isArray(c) ? (c.length >= 3 ? c[2] : c[1]) : (typeof c.z === 'number' ? c.z : c.wz);
      if (typeof sx !== 'number' || typeof sz !== 'number') continue;
      const dx = sx - px;
      const dz = sz - pz;
      const d2 = dx * dx + dz * dz;
      if (d2 < bestDistSq) {
        bestDistSq = d2;
        best = { x: Math.round(sx), y: Math.round(sy), z: Math.round(sz), dist: Math.sqrt(d2) };
      }
    }
    return best;
  };

  World.prototype.findNearestStructure = function (type, wx, wz, maxChunkRadius) {
    if (type === 'stronghold') {
      return this.findNearestStronghold(wx, wz);
    }
    if (this.dimension === 'end') return null;
    if (this.dimension === 'nether' && type !== 'fortress') return null;
    if (this.generator && typeof this.generator.findNearestStructure === 'function') {
      return this.generator.findNearestStructure(type, wx, wz, maxChunkRadius);
    }
    return null;
  };

  World.prototype.getSpawnPosition = function () {
    const B = MC.BIOMES;
    const BLK = MC.BLOCKS;
    const dim = this.dimension || 'overworld';

    if (MC.WorldGenPolish && typeof MC.WorldGenPolish.findSafeSpawn === 'function') {
      const sp = MC.WorldGenPolish.findSafeSpawn(this, { dimension: dim });
      const scx = Math.floor(sp.x) >> 4;
      const scz = Math.floor(sp.z) >> 4;
      const pad = dim === 'end' ? 2 : 1;
      for (let dz = -pad; dz <= pad + (dim === 'end' ? 1 : 0); dz++) {
        for (let dx = -pad; dx <= pad; dx++) {
          this._ensureChunkGenerated(scx + dx, scz + dz);
        }
      }
      if (MC.Lighting && typeof MC.Lighting.computeInitialLight === 'function') {
        for (let dz = -pad; dz <= pad + (dim === 'end' ? 1 : 0); dz++) {
          for (let dx = -pad; dx <= pad; dx++) {
            const c = this.getChunk(scx + dx, scz + dz);
            if (c && !c.lit) MC.Lighting.computeInitialLight(this, c);
          }
        }
      }
      const pos = [sp.x, sp.y, sp.z];
      pos.x = sp.x;
      pos.y = sp.y;
      pos.z = sp.z;
      return pos;
    }

    if (this.dimension === 'end') {
      for (let dz = -2; dz <= 3; dz++) {
        for (let dx = -2; dx <= 2; dx++) {
          this._ensureChunkGenerated(dx, dz);
        }
      }
      if (MC.Lighting && typeof MC.Lighting.computeInitialLight === 'function') {
        for (let dz = -2; dz <= 3; dz++) {
          for (let dx = -2; dx <= 2; dx++) {
            const c = this.getChunk(dx, dz);
            if (c && !c.lit) MC.Lighting.computeInitialLight(this, c);
          }
        }
      }
      const pos = [0.5, 60.05, 36.5];
      pos.x = pos[0];
      pos.y = pos[1];
      pos.z = pos[2];
      return pos;
    }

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

    if (this.worldMode === 'superflat' || this.worldMode === 'skyblock') {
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
      if (MC.WorldModes && typeof MC.WorldModes.getSpawnPos === 'function') {
        return MC.WorldModes.getSpawnPos(this.worldMode);
      }
      const sy = this.worldMode === 'superflat' ? 4.05 : 65.05;
      const pos = [0.5, sy, 0.5];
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

  World.prototype.updateAround = function (px, pz, renderDist, budgetMs, onMeshReady, onChunkUnload, deferMeshToWorker) {
    const rDist = (typeof renderDist === 'number' && renderDist > 0)
      ? Math.round(renderDist)
      : (CONST.DEFAULT_RENDER_DIST || 6);
    const budget = (typeof budgetMs === 'number' && budgetMs > 0) ? budgetMs : 6;
    const startMs = getNowMs();

    const pcx = Math.floor(px) >> 4;
    const pcz = Math.floor(pz) >> 4;

    // 1. Cleanly unload chunks beyond renderDist + 2 (reuse buffer)
    const unloadDist = rDist + 2;
    const toUnload = this._toUnloadBuf || (this._toUnloadBuf = []);
    toUnload.length = 0;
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
      const urgentList = this._urgentBuf || (this._urgentBuf = []);
      urgentList.length = 0;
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

    // 3. Spiral-ordered generation, lighting & meshing from player outward so inner chunks appear immediately
    const meshOffsets = getSpiralOffsets(rDist);
    for (let i = 0; i < meshOffsets.length; i++) {
      if (workDone > 0 && getNowMs() - startMs >= budget) return workDone;
      const cx = pcx + meshOffsets[i][0];
      const cz = pcz + meshOffsets[i][1];
      let chunk = this.getChunk(cx, cz);
      if (!chunk || !chunk.generated) {
        chunk = this._ensureChunkGenerated(cx, cz);
        workDone++;
        if (getNowMs() - startMs >= budget) return workDone;
      }

      if (chunk && chunk.generated && !chunk.lit && canLight) {
        MC.Lighting.computeInitialLight(this, chunk);
        workDone++;
        if (getNowMs() - startMs >= budget) return workDone;
      }

      if (!deferMeshToWorker && canMesh && chunk && chunk.generated && chunk.dirty && chunk.lit) {
        const mesh = MC.Mesher.buildChunkMesh(this, chunk);
        chunk.dirty = false;
        chunk.urgent = false;
        if (typeof onMeshReady === 'function') onMeshReady(chunk.key, mesh);
        workDone++;
        if (getNowMs() - startMs >= budget) return workDone;
      }
    }

    // 4. Opportunistic +1 border ring generation & lighting with remaining budget (seamless outer edge light/culling)
    const genOffsets = getSpiralOffsets(rDist + 1);
    for (let i = meshOffsets.length; i < genOffsets.length; i++) {
      if (workDone > 0 && getNowMs() - startMs >= budget) return workDone;
      const cx = pcx + genOffsets[i][0];
      const cz = pcz + genOffsets[i][1];
      let chunk = this.getChunk(cx, cz);
      if (!chunk || !chunk.generated) {
        chunk = this._ensureChunkGenerated(cx, cz);
        workDone++;
        if (getNowMs() - startMs >= budget) return workDone;
      }
      if (canLight && chunk && chunk.generated && !chunk.lit) {
        MC.Lighting.computeInitialLight(this, chunk);
        workDone++;
        if (getNowMs() - startMs >= budget) return workDone;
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

  World.prototype.getContainer = function (wx, wy, wz) {
    const ix = Math.floor(wx);
    const iy = Math.floor(wy);
    const iz = Math.floor(wz);
    const be = this.getBlockEntity(ix, iy, iz);
    if (be && (be.type === 'chest' || be.type === 'hopper' || be.type === 'dispenser' ||
        be.type === 'dropper' || be.type === 'furnace' || Array.isArray(be.slots))) {
      return be;
    }
    return null;
  };

  World.prototype.ensureContainer = function (wx, wy, wz, type) {
    const ix = Math.floor(wx);
    const iy = Math.floor(wy);
    const iz = Math.floor(wz);
    const existing = this.getContainer(ix, iy, iz);
    if (existing) return existing;

    const BLK = MC.BLOCKS || {};
    const HOPPER = BLK.HOPPER || 126;
    const DISPENSER = BLK.DISPENSER || 128;
    const DROPPER = BLK.DROPPER || 129;

    let resolvedType = '';
    if (typeof type === 'string' && type) {
      resolvedType = type.trim().toLowerCase();
    } else if (typeof type === 'number') {
      if (type === HOPPER) resolvedType = 'hopper';
      else if (type === DISPENSER) resolvedType = 'dispenser';
      else if (type === DROPPER) resolvedType = 'dropper';
      else if (type === BLK.FURNACE || type === BLK.FURNACE_LIT) resolvedType = 'furnace';
      else if (type === BLK.CHEST) resolvedType = 'chest';
    }

    if (!resolvedType) {
      const bid = this.getBlock(ix, iy, iz);
      if (bid === HOPPER) resolvedType = 'hopper';
      else if (bid === DISPENSER) resolvedType = 'dispenser';
      else if (bid === DROPPER) resolvedType = 'dropper';
      else if (bid === BLK.FURNACE || bid === BLK.FURNACE_LIT) resolvedType = 'furnace';
      else if (bid === BLK.CHEST) resolvedType = 'chest';
    }

    let data = null;
    if (resolvedType === 'hopper') {
      data = { type: 'hopper', slots: new Array(5).fill(null), cooldown: 0 };
      this.automationPositions.add(ix + ',' + iy + ',' + iz);
    } else if (resolvedType === 'dispenser') {
      data = { type: 'dispenser', slots: new Array(9).fill(null), powered: false };
      this.automationPositions.add(ix + ',' + iy + ',' + iz);
    } else if (resolvedType === 'dropper') {
      data = { type: 'dropper', slots: new Array(9).fill(null), powered: false };
      this.automationPositions.add(ix + ',' + iy + ',' + iz);
    } else if (resolvedType === 'furnace') {
      data = (MC.Furnace && typeof MC.Furnace.create === 'function')
        ? MC.Furnace.create()
        : { type: 'furnace', input: null, fuel: null, output: null, burnTime: 0, maxBurnTime: 0, cookTime: 0, maxCookTime: 10 };
    } else if (resolvedType === 'chest') {
      data = (MC.Chest && typeof MC.Chest.create === 'function')
        ? MC.Chest.create()
        : { type: 'chest', slots: new Array(27).fill(null) };
    }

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
          if (MC.Multiplayer && typeof MC.Multiplayer.sendBlockChange === 'function') {
            try { MC.Multiplayer.sendBlockChange(this.dimension || 'overworld', px, y, pz, BLK.PORTAL, 0); } catch (_) {}
          }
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
    if (MC.WorldGenPolish && typeof MC.WorldGenPolish.findSafeLanding === 'function') {
      const spot = MC.WorldGenPolish.findSafeLanding(this, wx, wz, 'nether', { maxRadius: 24 });
      if (spot && typeof spot.y === 'number') return Math.floor(spot.y) - 1;
    }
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
    if (MC.WorldGenPolish && typeof MC.WorldGenPolish.findSafeLanding === 'function') {
      const spot = MC.WorldGenPolish.findSafeLanding(this, wx, wz, 'overworld', { maxRadius: 24 });
      if (spot && typeof spot.y === 'number') return Math.floor(spot.y) - 1;
    }
    const BLK = MC.BLOCKS;
    for (let y = CHUNK_Y - 10; y >= SEA_LEVEL; y--) {
      const bid = this.getBlock(wx, y, wz);
      if (bid === BLK.WATER || bid === BLK.LAVA) return Math.max(SEA_LEVEL + 1, y + 1);
      if (bid === BLK.OAK_LEAVES || bid === BLK.BIRCH_LEAVES || bid === BLK.SPRUCE_LEAVES ||
          bid === BLK.JUNGLE_LEAVES || bid === BLK.ACACIA_LEAVES || bid === BLK.CHERRY_LEAVES) continue;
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

  World.prototype.activateEndExitPortal = function () {
    const BLK = MC.BLOCKS;
    const END_PORTAL = BLK.END_PORTAL || 62;
    const DRAGON_EGG = BLK.DRAGON_EGG || 73;
    this.dragonDefeated = true;

    if (this.dimension !== 'end') return false;

    const changes = [];
    const affected = new Set();
    for (let dz = -1; dz <= 1; dz++) {
      for (let dx = -1; dx <= 1; dx++) {
        if (dx === 0 && dz === 0) continue; // central bedrock spire
        this._ensureChunkGenerated(dx >> 4, dz >> 4);
        const oldId = this.getBlock(dx, 60, dz);
        this.setBlock(dx, 60, dz, END_PORTAL, 0, { recordMod: true, skipRelight: true, triggerFluid: false, ensureChunk: true });
        changes.push({ x: dx, y: 60, z: dz, oldId, newId: END_PORTAL });
        affected.add((dx >> 4) + ',' + (dz >> 4));
      }
    }
    // Dragon Egg atop central bedrock pillar at (0, 65, 0)
    const oldEgg = this.getBlock(0, 65, 0);
    this.setBlock(0, 65, 0, DRAGON_EGG, 0, { recordMod: true, skipRelight: true, triggerFluid: false, ensureChunk: true });
    changes.push({ x: 0, y: 65, z: 0, oldId: oldEgg, newId: DRAGON_EGG });
    affected.add('0,0');

    if (MC.Lighting && typeof MC.Lighting.relightBatch === 'function') {
      const lit = MC.Lighting.relightBatch(this, changes);
      lit.forEach((k) => affected.add(k));
    }
    affected.forEach((k) => {
      const ch = this.chunks.get(k);
      if (ch) {
        ch.dirty = true;
        ch.urgent = true;
      }
    });
    if (MC.Audio && typeof MC.Audio.playEndPortalOpen === 'function') {
      try { MC.Audio.playEndPortalOpen(); } catch (_) {}
    }
    return true;
  };

  World.prototype.tryActivateEndPortalFrame = function (wx, wy, wz) {
    const BLK = MC.BLOCKS;
    const FRAME = BLK.END_PORTAL_FRAME || 61;
    const END_PORTAL = BLK.END_PORTAL || 62;
    const ix = Math.floor(wx);
    const iy = Math.floor(wy);
    const iz = Math.floor(wz);

    // Search candidate 3x3 interior centers around the frame block
    for (let cz = iz - 2; cz <= iz + 2; cz++) {
      for (let cx = ix - 2; cx <= ix + 2; cx++) {
        let allFramesLit = true;
        for (let t = -1; t <= 1 && allFramesLit; t++) {
          const ring = [
            [cx + t, cz - 2],
            [cx + t, cz + 2],
            [cx - 2, cz + t],
            [cx + 2, cz + t],
          ];
          for (let r = 0; r < 4; r++) {
            const rx = ring[r][0];
            const rz = ring[r][1];
            if (this.getBlock(rx, iy, rz) !== FRAME || ((this.getMeta(rx, iy, rz) & 4) === 0)) {
              allFramesLit = false;
              break;
            }
          }
        }
        if (allFramesLit) {
          const changes = [];
          for (let dz = -1; dz <= 1; dz++) {
            for (let dx = -1; dx <= 1; dx++) {
              const oldId = this.getBlock(cx + dx, iy, cz + dz);
              this.setBlock(cx + dx, iy, cz + dz, END_PORTAL, 0, { recordMod: true, skipRelight: true, triggerFluid: false });
              changes.push({ x: cx + dx, y: iy, z: cz + dz, oldId, newId: END_PORTAL });
            }
          }
          if (MC.Lighting && typeof MC.Lighting.relightBatch === 'function') {
            MC.Lighting.relightBatch(this, changes).forEach((k) => {
              const ch = this.chunks.get(k);
              if (ch) { ch.dirty = true; ch.urgent = true; }
            });
          }
          if (MC.Audio && typeof MC.Audio.playEndPortalOpen === 'function') {
            try { MC.Audio.playEndPortalOpen(); } catch (_) {}
          }
          return true;
        }
      }
    }
    return false;
  };

  World.prototype.buildEndPortal = function (wx, wy, wz) {
    const BLK = MC.BLOCKS;
    const FRAME = BLK.END_PORTAL_FRAME || 61;
    const END_PORTAL = BLK.END_PORTAL || 62;
    const cx = Math.floor(wx);
    const cy = Math.max(3, Math.min(CHUNK_Y - 6, Math.floor(wy)));
    const cz = Math.floor(wz);

    // Clear headroom above portal
    for (let dy = 1; dy <= 3; dy++) {
      for (let dz = -2; dz <= 2; dz++) {
        for (let dx = -2; dx <= 2; dx++) {
          this.setBlock(cx + dx, cy + dy, cz + dz, BLK.AIR, 0, { recordMod: true, ensureChunk: true, skipRelight: true });
        }
      }
    }

    // 12 End Portal Frames with Eyes inserted (meta = facing | 4)
    for (let t = -1; t <= 1; t++) {
      this.setBlock(cx + t, cy, cz - 2, FRAME, 0 | 4, { recordMod: true, ensureChunk: true });
      this.setBlock(cx + t, cy, cz + 2, FRAME, 1 | 4, { recordMod: true, ensureChunk: true });
      this.setBlock(cx - 2, cy, cz + t, FRAME, 3 | 4, { recordMod: true, ensureChunk: true });
      this.setBlock(cx + 2, cy, cz + t, FRAME, 2 | 4, { recordMod: true, ensureChunk: true });
    }
    // 3x3 End Portal interior
    for (let dz = -1; dz <= 1; dz++) {
      for (let dx = -1; dx <= 1; dx++) {
        this.setBlock(cx + dx, cy, cz + dz, END_PORTAL, 0, { recordMod: true, ensureChunk: true });
      }
    }
    if (MC.Audio && typeof MC.Audio.playEndPortalOpen === 'function') {
      try { MC.Audio.playEndPortalOpen(); } catch (_) {}
    }
    return { x: cx, y: cy, z: cz };
  };

  World.prototype.switchDimension = function (targetDim, playerX, playerZ) {
    const dim = targetDim === 'nether' ? 'nether' : (targetDim === 'end' ? 'end' : 'overworld');
    const prevDim = this.dimension;
    const px = (typeof playerX === 'number' && isFinite(playerX)) ? playerX : 0;
    const pz = (typeof playerZ === 'number' && isFinite(playerZ)) ? playerZ : 0;

    if (prevDim === 'overworld' && dim === 'end') {
      this._overworldReturnPos = { x: px, z: pz };
    }

    let destX = Math.floor(px);
    let destZ = Math.floor(pz);
    if (dim === 'end') {
      destX = 0;
      destZ = 36;
    } else if (prevDim === 'end' && dim === 'overworld') {
      if (this._overworldReturnPos) {
        destX = Math.floor(this._overworldReturnPos.x);
        destZ = Math.floor(this._overworldReturnPos.z);
      } else {
        destX = 0;
        destZ = 0;
      }
    } else if (prevDim === 'overworld' && dim === 'nether') {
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
    if (MC.Fluids && typeof MC.Fluids.clearQueues === 'function') {
      MC.Fluids.clearQueues(this);
    }
    this._buttonTimers.clear();
    this._activePlates.clear();
    this.repeaterQueue.length = 0;

    if (dim === 'end') {
      // Pre-generate and light the main End Island (5x5 chunks covering center + obsidian pillars + spawn pad)
      for (let cz = -2; cz <= 3; cz++) {
        for (let cx = -2; cx <= 2; cx++) {
          this._ensureChunkGenerated(cx, cz);
        }
      }
      if (MC.Lighting && typeof MC.Lighting.computeInitialLight === 'function') {
        for (let cz = -2; cz <= 3; cz++) {
          for (let cx = -2; cx <= 2; cx++) {
            const ch = this.getChunk(cx, cz);
            if (ch && !ch.lit) MC.Lighting.computeInitialLight(this, ch);
          }
        }
      }
      if (this.dragonDefeated) {
        this.activateEndExitPortal();
      }
      return { x: 0.5, y: 60.05, z: 36.5 };
    }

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

    if (prevDim === 'end' && dim === 'overworld') {
      if (MC.WorldGenPolish && typeof MC.WorldGenPolish.findSafeLanding === 'function') {
        const safe = MC.WorldGenPolish.findSafeLanding(this, destX, destZ, 'overworld', { maxRadius: 32 });
        return { x: safe.x, y: safe.y, z: safe.z };
      }
      const landY = this._findOverworldLandingY(destX, destZ);
      return { x: destX + 0.5, y: landY + 1.05, z: destZ + 0.5 };
    }

    // Reuse an existing return portal right beside the destination if present
    const existing = this._findNearbyPortal(destX, destZ, 12);
    if (existing) {
      return { x: existing.x, y: existing.y, z: existing.z };
    }

    // Otherwise carve safe chamber and construct a lit return portal frame
    let portalX = destX;
    let portalZ = destZ;
    let landY;
    if (MC.WorldGenPolish && typeof MC.WorldGenPolish.findSafeLanding === 'function') {
      const safe = MC.WorldGenPolish.findSafeLanding(this, destX, destZ, dim, { maxRadius: 24 });
      portalX = Math.floor(safe.x);
      portalZ = Math.floor(safe.z);
      landY = Math.floor(safe.y) - 1;
    } else {
      landY = dim === 'nether'
        ? this._findNetherLandingY(destX, destZ)
        : this._findOverworldLandingY(destX, destZ);
    }

    const frame = this.buildPortalFrame(portalX - 1, landY, portalZ - 1, 'x');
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
            const I = MC.ITEMS || {};
            const wasLavaBucket = be.fuel.id === (I.LAVA_BUCKET || 141);
            be.burnTime = fuelTime;
            be.burnMax = fuelTime;
            if ('maxBurnTime' in be) be.maxBurnTime = fuelTime;
            be.fuel.count -= 1;
            if (wasLavaBucket) {
              be.fuel = { id: I.BUCKET || 139, count: 1 };
            } else if (be.fuel.count <= 0) {
              be.fuel = null;
            }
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
      const curMeta = this.getMeta(wx, wy, wz);
      if (isLit && bid === BLK.FURNACE) {
        this.setBlock(wx, wy, wz, BLK.FURNACE_LIT, curMeta, { recordMod: true });
      } else if (!isLit && bid === BLK.FURNACE_LIT) {
        this.setBlock(wx, wy, wz, BLK.FURNACE, curMeta, { recordMod: true });
      }
    });

    for (let i = 0; i < toRemove.length; i++) {
      this.furnacePositions.delete(toRemove[i]);
    }
  };

  // --- Wave 2 Block Entities: Brewing Stand (75) & Campfire (92) ---

  function getBrewOutput(bottleId, ingredientId) {
    if (MC.Brewing && typeof MC.Brewing.getOutput === 'function') {
      return MC.Brewing.getOutput(bottleId, ingredientId) || 0;
    }
    const I = MC.ITEMS || {};
    const WATER_BOTTLE = I.WATER_BOTTLE || 309;
    const AWKWARD = I.POTION_AWKWARD || 310;
    const SWIFTNESS = I.POTION_SWIFTNESS || 311;
    const HEALING = I.POTION_HEALING || 312;
    const STRENGTH = I.POTION_STRENGTH || 313;
    const FIRE_RES = I.POTION_FIRE_RES || 314;
    const NIGHT_VISION = I.POTION_NIGHT_VISION || 315;
    const INVISIBILITY = I.POTION_INVISIBILITY || 316;
    const HARMING = I.POTION_HARMING || 317;
    const REGEN = I.POTION_REGEN || 318;

    const NETHER_WART_ITEM = I.NETHER_WART_ITEM || 300;
    const SUGAR = I.SUGAR || 304;
    const GLISTERING_MELON = I.GLISTERING_MELON || 303;
    const BLAZE_POWDER = I.BLAZE_POWDER || 170;
    const MAGMA_CREAM = I.MAGMA_CREAM || 173;
    const GOLDEN_CARROT = I.GOLDEN_CARROT || 305;
    const GHAST_TEAR = I.GHAST_TEAR || 172;
    const SPIDER_EYE = I.SPIDER_EYE || 306;
    const FERMENTED_SPIDER_EYE = I.FERMENTED_SPIDER_EYE || 307;

    if (bottleId === WATER_BOTTLE && ingredientId === NETHER_WART_ITEM) return AWKWARD;
    if (bottleId === AWKWARD) {
      if (ingredientId === SUGAR) return SWIFTNESS;
      if (ingredientId === GLISTERING_MELON) return HEALING;
      if (ingredientId === BLAZE_POWDER) return STRENGTH;
      if (ingredientId === MAGMA_CREAM) return FIRE_RES;
      if (ingredientId === GOLDEN_CARROT) return NIGHT_VISION;
      if (ingredientId === GHAST_TEAR) return REGEN;
      if (ingredientId === SPIDER_EYE) return HARMING;
    }
    if (bottleId === NIGHT_VISION && ingredientId === FERMENTED_SPIDER_EYE) return INVISIBILITY;
    if (bottleId === HEALING && ingredientId === FERMENTED_SPIDER_EYE) return HARMING;
    return 0;
  }

  World.prototype._tickBrewingStands = function (dt) {
    if (this.blockEntities.size === 0) return;
    const BLK = MC.BLOCKS;
    const BREWING_STAND = BLK.BREWING_STAND || 75;
    const BLAZE_POWDER = (MC.ITEMS && MC.ITEMS.BLAZE_POWDER) || 170;
    const BREW_DURATION = 10.0;
    const staleKeys = [];

    this.blockEntities.forEach((be, key) => {
      if (!be || be.type !== 'brewing') return;
      const parts = key.split(',');
      const wx = parts[0] | 0;
      const wy = parts[1] | 0;
      const wz = parts[2] | 0;
      if (!this.getChunk(wx >> 4, wz >> 4)) return;

      if (this.getBlock(wx, wy, wz) !== BREWING_STAND) {
        staleKeys.push(key);
        return;
      }

      if (!Array.isArray(be.bottles)) be.bottles = [null, null, null];
      while (be.bottles.length < 3) be.bottles.push(null);

      // Sync low 3 bits of chunk.meta to occupied bottle slots
      let mask = 0;
      for (let i = 0; i < 3; i++) {
        const b = be.bottles[i];
        if (b && b.id && (b.count === undefined || b.count > 0)) {
          mask |= (1 << i);
        }
      }
      const curMeta = this.getMeta(wx, wy, wz);
      if ((curMeta & 7) !== mask) {
        this.setMeta(wx, wy, wz, (curMeta & ~7) | mask, { recordMod: true, skipRelight: true });
      }

      // Refuel 20 charges per Blaze Powder when empty
      if ((!be.fuelCharges || be.fuelCharges <= 0) && be.fuel && be.fuel.id === BLAZE_POWDER && be.fuel.count > 0) {
        be.fuel.count -= 1;
        if (be.fuel.count <= 0) be.fuel = null;
        be.fuelCharges = 20;
      }

      const ing = be.ingredient;
      let canBrew = false;
      if ((be.fuelCharges || 0) > 0 && ing && ing.id && (ing.count === undefined || ing.count > 0)) {
        for (let i = 0; i < 3; i++) {
          const b = be.bottles[i];
          if (b && b.id && getBrewOutput(b.id, ing.id)) {
            canBrew = true;
            break;
          }
        }
      }

      if (!canBrew) {
        be.progress = 0;
        return;
      }

      be.progress = (be.progress || 0) + dt;
      if (be.progress >= BREW_DURATION) {
        be.progress = 0;
        let brewedAny = false;
        let lastOutId = 0;
        for (let i = 0; i < 3; i++) {
          const b = be.bottles[i];
          if (!b || !b.id) continue;
          const outId = getBrewOutput(b.id, ing.id);
          if (outId) {
            be.bottles[i] = { id: outId, count: 1 };
            brewedAny = true;
            lastOutId = outId;
          }
        }
        if (brewedAny) {
          if (ing.count === undefined) {
            be.ingredient = null;
          } else {
            ing.count -= 1;
            if (ing.count <= 0) be.ingredient = null;
          }
          be.fuelCharges = Math.max(0, (be.fuelCharges || 0) - 1);
          if (MC.Audio && typeof MC.Audio.playBrewFinish === 'function') {
            try { MC.Audio.playBrewFinish(); } catch (_) {}
          }
          if (MC.Advancements && typeof MC.Advancements.emit === 'function') {
            try { MC.Advancements.emit('brew', { potionId: lastOutId }); } catch (_) {}
          }
        }
      }
    });

    for (let i = 0; i < staleKeys.length; i++) {
      this.blockEntities.delete(staleKeys[i]);
    }
  };

  World.prototype._getCampfireCookedId = function (rawId) {
    const I = MC.ITEMS || {};
    if (rawId === (I.RAW_PORK || 130)) return I.COOKED_PORK || 131;
    if (rawId === (I.RAW_BEEF || 132)) return I.COOKED_BEEF || 133;
    if (rawId === (I.RAW_CHICKEN || 156)) return I.COOKED_CHICKEN || 157;
    if (rawId === (I.RAW_MUTTON || 159)) return I.COOKED_MUTTON || 160;
    if (rawId === (I.RAW_RABBIT || 161)) return I.COOKED_RABBIT || 162;
    if (rawId === (I.RAW_COD || 328)) return I.COOKED_COD || 329;
    if (rawId === (I.RAW_SALMON || 330)) return I.COOKED_SALMON || 331;
    return 0;
  };

  World.prototype.addCampfireItem = function (wx, wy, wz, itemId) {
    const BLK = MC.BLOCKS;
    const CAMPFIRE = BLK.CAMPFIRE || 92;
    const ix = Math.floor(wx), iy = Math.floor(wy), iz = Math.floor(wz);
    if (this.getBlock(ix, iy, iz) !== CAMPFIRE) return false;
    if ((this.getMeta(ix, iy, iz) & 4) === 0) return false;
    if (!this._getCampfireCookedId(itemId)) return false;

    const be = this.ensureBlockEntity(ix, iy, iz, () => ({ type: 'campfire', slots: [] }));
    if (!Array.isArray(be.slots)) be.slots = [];

    let occupied = 0;
    let firstNull = -1;
    for (let i = 0; i < be.slots.length; i++) {
      if (be.slots[i] && be.slots[i].id) {
        occupied++;
      } else if (firstNull === -1) {
        firstNull = i;
      }
    }
    if (occupied >= 4) return false;

    if (firstNull !== -1) {
      be.slots[firstNull] = { id: itemId, timer: 0 };
    } else {
      be.slots.push({ id: itemId, timer: 0 });
    }
    return true;
  };

  World.prototype.drainCampfireDrops = function () {
    const out = this._campfireDrops.slice();
    this._campfireDrops.length = 0;
    return out;
  };

  World.prototype._tickCampfires = function (dt, entities) {
    if (this.blockEntities.size === 0) return;
    const BLK = MC.BLOCKS;
    const CAMPFIRE = BLK.CAMPFIRE || 92;
    const COOK_TIME = 12.0;
    const ent = entities || this.entities || this._lastEntities;
    const staleKeys = [];

    this.blockEntities.forEach((be, key) => {
      if (!be || be.type !== 'campfire') return;
      const parts = key.split(',');
      const wx = parts[0] | 0;
      const wy = parts[1] | 0;
      const wz = parts[2] | 0;
      if (!this.getChunk(wx >> 4, wz >> 4)) return;

      if (this.getBlock(wx, wy, wz) !== CAMPFIRE) {
        staleKeys.push(key);
        return;
      }
      if ((this.getMeta(wx, wy, wz) & 4) === 0) return;
      if (!Array.isArray(be.slots) || be.slots.length === 0) return;

      let hasNullPadding = false;
      for (let i = 0; i < be.slots.length; i++) {
        if (be.slots[i] === null) { hasNullPadding = true; break; }
      }

      for (let i = be.slots.length - 1; i >= 0; i--) {
        const slot = be.slots[i];
        if (!slot || !slot.id) continue;
        slot.timer = (slot.timer || 0) + dt;
        if (slot.timer >= COOK_TIME) {
          const cookedId = this._getCampfireCookedId(slot.id) || slot.id;
          if (hasNullPadding) {
            be.slots[i] = null;
          } else {
            be.slots.splice(i, 1);
          }
          const drop = {
            id: cookedId,
            count: 1,
            x: wx + 0.5,
            y: wy + 0.85,
            z: wz + 0.5,
            wx,
            wy,
            wz,
          };
          if (this._campfireDrops.length < 64) {
            this._campfireDrops.push(drop);
          }
          if (typeof this.onCampfireDrop === 'function') {
            try { this.onCampfireDrop(drop); } catch (_) {}
          }
          if (ent) {
            try {
              if (typeof ent.spawnDrop === 'function') {
                ent.spawnDrop(drop.x, drop.y, drop.z, drop.id, drop.count);
              } else if (typeof ent.spawnItem === 'function') {
                ent.spawnItem(drop.x, drop.y, drop.z, drop.id, drop.count);
              } else if (typeof ent.addDroppedItem === 'function') {
                ent.addDroppedItem(drop.x, drop.y, drop.z, drop.id, drop.count);
              }
            } catch (_) {}
          }
        }
      }
    });

    for (let i = 0; i < staleKeys.length; i++) {
      this.blockEntities.delete(staleKeys[i]);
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

  // --- Rails, Pistons, Repeaters, Note Block, Jukebox, Sign & Wither Summon ---

  World.prototype._isRailBlock = function (id) {
    const BLK = MC.BLOCKS;
    return id === (BLK.RAIL || 82) || id === (BLK.POWERED_RAIL || 83);
  };

  World.prototype._computeRailShape = function (wx, wy, wz, isPoweredRail) {
    const hasRail = (x, y, z) => this._isRailBlock(this.getBlock(x, y, z));

    const upE = hasRail(wx + 1, wy + 1, wz);
    const upW = hasRail(wx - 1, wy + 1, wz);
    const upN = hasRail(wx, wy + 1, wz - 1);
    const upS = hasRail(wx, wy + 1, wz + 1);

    const connE = upE || hasRail(wx + 1, wy, wz) || hasRail(wx + 1, wy - 1, wz);
    const connW = upW || hasRail(wx - 1, wy, wz) || hasRail(wx - 1, wy - 1, wz);
    const connN = upN || hasRail(wx, wy, wz - 1) || hasRail(wx, wy - 1, wz - 1);
    const connS = upS || hasRail(wx, wy, wz + 1) || hasRail(wx, wy - 1, wz + 1);

    // 45-degree ascending slopes (2=ascE, 3=ascW, 4=ascN, 5=ascS)
    if (upE) return 2;
    if (upW) return 3;
    if (upN) return 4;
    if (upS) return 5;

    // 90-degree curves (6=SE, 7=SW, 8=NW, 9=NE) on normal RAIL only
    if (!isPoweredRail) {
      if (connS && connE && !connN && !connW) return 6;
      if (connS && connW && !connN && !connE) return 7;
      if (connN && connW && !connS && !connE) return 8;
      if (connN && connE && !connS && !connW) return 9;
    }

    // Flat straights (0=N-S, 1=E-W)
    if ((connE || connW) && !(connN || connS)) return 1;
    if ((connN || connS) && !(connE || connW)) return 0;
    if (connE && connW) return 1;
    if (connN && connS) return 0;

    // Preserve current straight orientation for isolated rails
    const curShape = this.getMeta(wx, wy, wz) & (isPoweredRail ? 7 : 15);
    return curShape === 1 ? 1 : 0;
  };

  World.prototype._updateSingleRailShape = function (wx, wy, wz) {
    const BLK = MC.BLOCKS;
    const RAIL = BLK.RAIL || 82;
    const POWERED_RAIL = BLK.POWERED_RAIL || 83;
    const id = this.getBlock(wx, wy, wz);
    if (id !== RAIL && id !== POWERED_RAIL) return -1;
    const isPowered = id === POWERED_RAIL;
    const shape = this._computeRailShape(wx, wy, wz, isPowered);
    const curMeta = this.getMeta(wx, wy, wz);
    const nextMeta = isPowered ? ((curMeta & 8) | (shape & 7)) : (shape & 15);
    if (nextMeta !== curMeta) {
      this.setMeta(wx, wy, wz, nextMeta, { recordMod: true, skipRelight: true });
    }
    return shape;
  };

  World.prototype.updateRailShape = function (wx, wy, wz) {
    const ix = Math.floor(wx), iy = Math.floor(wy), iz = Math.floor(wz);
    const selfShape = this._updateSingleRailShape(ix, iy, iz);
    const nbs = [[1, 0], [-1, 0], [0, 1], [0, -1]];
    for (let d = 0; d < 4; d++) {
      const nx = ix + nbs[d][0];
      const nz = iz + nbs[d][1];
      for (let dy = -1; dy <= 1; dy++) {
        const ny = iy + dy;
        if (ny < 1 || ny >= CHUNK_Y - 1) continue;
        if (this._isRailBlock(this.getBlock(nx, ny, nz))) {
          this._updateSingleRailShape(nx, ny, nz);
        }
      }
    }
    return selfShape;
  };

  World.prototype._isPistonReplaceable = function (id) {
    const BLK = MC.BLOCKS;
    return id === BLK.AIR ||
           id === BLK.WATER ||
           id === BLK.LAVA ||
           id === BLK.TALL_GRASS ||
           id === BLK.POPPY ||
           id === BLK.DANDELION ||
           id === BLK.FIRE ||
           id === (BLK.SOUL_FIRE || 99);
  };

  World.prototype._isPistonPushable = function (id, meta) {
    const BLK = MC.BLOCKS;
    if (id === BLK.AIR) return true;
    if (id === BLK.BEDROCK ||
        id === BLK.OBSIDIAN ||
        id === BLK.PORTAL ||
        id === (BLK.END_PORTAL_FRAME || 61) ||
        id === (BLK.END_PORTAL || 62) ||
        id === BLK.CHEST ||
        id === (BLK.ENDER_CHEST || 88) ||
        id === BLK.FURNACE ||
        id === BLK.FURNACE_LIT ||
        id === (BLK.ANVIL || 74) ||
        id === (BLK.ENCHANTING_TABLE || 63) ||
        id === (BLK.JUKEBOX || 89) ||
        id === (BLK.BREWING_STAND || 75) ||
        id === (BLK.PISTON_HEAD || 86)) {
      return false;
    }
    if ((id === (BLK.PISTON || 84) || id === (BLK.STICKY_PISTON || 85)) && ((meta || 0) & 8) !== 0) {
      return false;
    }
    return true;
  };

  World.prototype._updatePiston = function (px, py, pz, powered) {
    const BLK = MC.BLOCKS;
    const PISTON = BLK.PISTON || 84;
    const STICKY_PISTON = BLK.STICKY_PISTON || 85;
    const PISTON_HEAD = BLK.PISTON_HEAD || 86;

    const pid = this.getBlock(px, py, pz);
    if (pid !== PISTON && pid !== STICKY_PISTON) return false;
    const isSticky = pid === STICKY_PISTON;
    const pmeta = this.getMeta(px, py, pz);
    const facing = pmeta & 7;
    const isExtended = (pmeta & 8) !== 0;
    const dir = PISTON_DIRS[facing] || PISTON_DIRS[0];
    const dx = dir[0], dy = dir[1], dz = dir[2];

    if (powered && !isExtended) {
      // Scan up to 12 pushable blocks along facing until an empty/replaceable cell
      let emptyStep = -1;
      for (let step = 1; step <= 13; step++) {
        const bx = px + dx * step;
        const by = py + dy * step;
        const bz = pz + dz * step;
        if (by < 1 || by >= CHUNK_Y - 1) return false;
        const bid = this.getBlock(bx, by, bz);
        if (this._isPistonReplaceable(bid)) {
          emptyStep = step;
          break;
        }
        if (step === 13) return false; // More than 12 pushable blocks
        if (!this._isPistonPushable(bid, this.getMeta(bx, by, bz))) {
          return false;
        }
      }
      if (emptyStep < 1) return false;

      // Shift blocks + meta forward by 1 (back-to-front)
      for (let s = emptyStep - 1; s >= 1; s--) {
        const sx = px + dx * s, sy = py + dy * s, sz = pz + dz * s;
        const tx = px + dx * (s + 1), ty = py + dy * (s + 1), tz = pz + dz * (s + 1);
        const sid = this.getBlock(sx, sy, sz);
        const smeta = this.getMeta(sx, sy, sz);
        this.setBlock(tx, ty, tz, sid, smeta, { recordMod: true, skipRedstone: true });
      }
      const headMeta = (facing & 7) | (isSticky ? 8 : 0);
      this.setBlock(px + dx, py + dy, pz + dz, PISTON_HEAD, headMeta, { recordMod: true, skipRedstone: true });
      this.setMeta(px, py, pz, pmeta | 8, { recordMod: true, skipRelight: true });
      if (MC.Audio && typeof MC.Audio.playPiston === 'function') {
        try { MC.Audio.playPiston(true); } catch (_) {}
      }
      return true;
    }

    if (!powered && isExtended) {
      const hx = px + dx, hy = py + dy, hz = pz + dz;
      if (this.getBlock(hx, hy, hz) === PISTON_HEAD) {
        this.setBlock(hx, hy, hz, BLK.AIR, 0, { recordMod: true, skipRedstone: true });
      }
      this.setMeta(px, py, pz, pmeta & ~8, { recordMod: true, skipRelight: true });

      // Sticky Piston pulls single block at 2*facing back by 1 if pushable
      if (isSticky) {
        const tx = px + dx * 2, ty = py + dy * 2, tz = pz + dz * 2;
        if (ty >= 1 && ty < CHUNK_Y - 1) {
          const tid = this.getBlock(tx, ty, tz);
          const tmeta = this.getMeta(tx, ty, tz);
          if (!this._isPistonReplaceable(tid) && this._isPistonPushable(tid, tmeta)) {
            this.setBlock(hx, hy, hz, tid, tmeta, { recordMod: true, skipRedstone: true });
            this.setBlock(tx, ty, tz, BLK.AIR, 0, { recordMod: true, skipRedstone: true });
          }
        }
      }
      if (MC.Audio && typeof MC.Audio.playPiston === 'function') {
        try { MC.Audio.playPiston(false); } catch (_) {}
      }
      return true;
    }

    return false;
  };

  World.prototype._isRepeaterPowering = function (rx, ry, rz, targetX, targetY, targetZ) {
    const BLK = MC.BLOCKS;
    const REPEATER = BLK.REPEATER || 87;
    if (this.getBlock(rx, ry, rz) !== REPEATER) return false;
    const rm = this.getMeta(rx, ry, rz);
    if ((rm & 16) === 0) return false;
    const dir = REPEATER_DIRS[rm & 3];
    return (rx + dir[0] === targetX && ry === targetY && rz + dir[2] === targetZ);
  };

  World.prototype._isRepeaterInputPowered = function (rx, ry, rz) {
    const BLK = MC.BLOCKS;
    const WIRE = BLK.REDSTONE_WIRE || 66;
    const REPEATER = BLK.REPEATER || 87;
    const OBSERVER = BLK.OBSERVER || 127;
    const COMPARATOR = BLK.COMPARATOR || 164;
    const rm = this.getMeta(rx, ry, rz);
    const dir = REPEATER_DIRS[rm & 3];
    const bx = rx - dir[0];
    const by = ry;
    const bz = rz - dir[2];
    const bid = this.getBlock(bx, by, bz);
    const bmeta = this.getMeta(bx, by, bz);
    if (bid === WIRE) return (bmeta & 15) > 0;
    if (bid === REPEATER) return this._isRepeaterPowering(bx, by, bz, rx, ry, rz);
    if (bid === OBSERVER) return this._isObserverPowering(bx, by, bz, rx, ry, rz);
    if (bid === COMPARATOR) return this._isComparatorPowering(bx, by, bz, rx, ry, rz) > 0;
    return this._isRedstonePowerSource(bid, bmeta);
  };

  World.prototype.getNoteBlockInstrument = function (belowId) {
    const BLK = MC.BLOCKS || {};
    const id = belowId & 255;

    // Wood -> 'bass'
    if (id === BLK.OAK_LOG || id === BLK.OAK_PLANKS ||
        id === BLK.BIRCH_LOG || id === BLK.BIRCH_PLANKS ||
        id === BLK.SPRUCE_LOG || id === BLK.SPRUCE_PLANKS ||
        id === BLK.CRAFTING_TABLE || id === BLK.CHEST ||
        id === BLK.OAK_DOOR_CLOSED || id === BLK.OAK_DOOR_OPEN ||
        id === BLK.OAK_FENCE || id === BLK.OAK_SLAB ||
        id === (BLK.OAK_STAIRS || 55) || id === (BLK.BOOKSHELF || 57) ||
        id === (BLK.JUKEBOX || 89) || id === (BLK.NOTE_BLOCK || 90) ||
        id === (BLK.CAMPFIRE || 92) || id === (BLK.OAK_TRAPDOOR || 93) ||
        id === (BLK.OAK_SIGN || 94) ||
        id === (BLK.JUNGLE_LOG || 190) || id === (BLK.JUNGLE_PLANKS || 191) ||
        id === (BLK.ACACIA_LOG || 194) || id === (BLK.ACACIA_PLANKS || 195) ||
        id === (BLK.CHERRY_LOG || 199) || id === (BLK.CHERRY_PLANKS || 200) ||
        id === (BLK.CRIMSON_STEM || 203) || id === (BLK.CRIMSON_PLANKS || 204) ||
        id === (BLK.WARPED_STEM || 208) || id === (BLK.WARPED_PLANKS || 209)) {
      return 'bass';
    }

    // Sand / Gravel / Soul Sand -> 'snare'
    if (id === BLK.SAND || id === (BLK.RED_SAND || 198) ||
        id === BLK.GRAVEL || id === (BLK.SOUL_SAND || 78)) {
      return 'snare';
    }

    // Glass / Glowstone / Lantern -> 'hat'
    if (id === BLK.GLASS || id === (BLK.GLASS_PANE || 95) ||
        id === BLK.GLOWSTONE || id === (BLK.LANTERN || 91)) {
      return 'hat';
    }

    // Stone / Ores / Obsidian / Netherrack / Bedrock / Basalt / End Stone -> 'basedrum'
    if (id === BLK.STONE || id === BLK.COBBLESTONE ||
        id === (BLK.STONE_BRICKS || 79) || id === BLK.OBSIDIAN ||
        id === BLK.NETHERRACK || id === (BLK.NETHER_BRICK || 76) ||
        id === BLK.BEDROCK || id === (BLK.BASALT || 211) ||
        id === (BLK.END_STONE || 60) || id === BLK.SANDSTONE ||
        id === BLK.MOSSY_COBBLE || id === BLK.COBBLE_SLAB ||
        id === (BLK.COBBLE_STAIRS || 56) || id === BLK.FURNACE ||
        id === BLK.FURNACE_LIT || id === (BLK.NETHER_BRICK_FENCE || 230) ||
        id === BLK.COAL_ORE || id === BLK.IRON_ORE || id === BLK.GOLD_ORE ||
        id === BLK.DIAMOND_ORE || id === BLK.REDSTONE_ORE ||
        id === (BLK.LAPIS_ORE || 58) || id === (BLK.EMERALD_ORE || 59) ||
        id === (BLK.END_PORTAL_FRAME || 61) || id === (BLK.ENCHANTING_TABLE || 63) ||
        id === (BLK.ENDER_CHEST || 88) || id === (BLK.CRIMSON_NYLIUM || 202) ||
        id === (BLK.WARPED_NYLIUM || 207)) {
      return 'basedrum';
    }

    // Gold Block -> 'bell'
    if (id === (BLK.GOLD_BLOCK || 227)) return 'bell';

    // Wool & Carpet (all colors) -> 'guitar'
    if (id === BLK.WOOL || (id >= 212 && id <= 218) ||
        id === (BLK.CARPET || 96) || (id >= 231 && id <= 237)) {
      return 'guitar';
    }

    // Clay / Bricks / Terracotta -> 'flute'
    if (id === BLK.CLAY || id === BLK.BRICKS || id === (BLK.TERRACOTTA || 197)) {
      return 'flute';
    }

    // Ice / Snow -> 'chime'
    if (id === BLK.ICE || id === BLK.SNOW) return 'chime';

    // Iron Block -> 'xylophone'
    if (id === (BLK.IRON_BLOCK || 228)) return 'xylophone';

    return 'harp';
  };

  World.prototype.playNoteBlock = function (wx, wy, wz) {
    const BLK = MC.BLOCKS;
    const NOTE_BLOCK = BLK.NOTE_BLOCK || 90;
    const ix = Math.floor(wx), iy = Math.floor(wy), iz = Math.floor(wz);
    if (this.getBlock(ix, iy, iz) !== NOTE_BLOCK) return null;
    if (this.isSolid(ix, iy + 1, iz)) return null;
    const pitch = (this.getMeta(ix, iy, iz) & 31) % 25;
    const instrument = this.getNoteBlockInstrument(this.getBlock(ix, iy - 1, iz));
    if (MC.Audio && typeof MC.Audio.playNoteBlock === 'function') {
      try { MC.Audio.playNoteBlock(pitch, instrument, ix + 0.5, iy + 0.5, iz + 0.5); } catch (_) {}
    }
    return { pitch, instrument };
  };

  World.prototype.tuneNoteBlock = function (wx, wy, wz) {
    const BLK = MC.BLOCKS;
    const NOTE_BLOCK = BLK.NOTE_BLOCK || 90;
    const ix = Math.floor(wx), iy = Math.floor(wy), iz = Math.floor(wz);
    if (this.getBlock(ix, iy, iz) !== NOTE_BLOCK) return null;
    const curM = this.getMeta(ix, iy, iz);
    const nextPitch = ((curM & 31) + 1) % 25;
    this.setMeta(ix, iy, iz, (curM & ~31) | nextPitch, { recordMod: true, skipRelight: true });
    return this.playNoteBlock(ix, iy, iz) || {
      pitch: nextPitch,
      instrument: this.getNoteBlockInstrument(this.getBlock(ix, iy - 1, iz)),
    };
  };

  const FALLBACK_DISC_KEYS = {
    342: 'cat',
    343: 'blocks',
    344: 'chirp',
    345: 'mall',
    346: 'pigstep',
    347: 'mellohi',
  };

  World.prototype.playJukeboxDisc = function (wx, wy, wz, discId) {
    const BLK = MC.BLOCKS;
    const JUKEBOX = BLK.JUKEBOX || 89;
    const ix = Math.floor(wx), iy = Math.floor(wy), iz = Math.floor(wz);
    if (this.getBlock(ix, iy, iz) !== JUKEBOX || !discId) return null;
    const info = MC.Registry && MC.Registry.getItemInfo ? MC.Registry.getItemInfo(discId) : null;
    const track = (info && info.disc) || FALLBACK_DISC_KEYS[discId] || 'cat';
    this.setBlockEntity(ix, iy, iz, { type: 'jukebox', discId });
    this.setMeta(ix, iy, iz, 1, { recordMod: true, skipRelight: true });
    if (MC.Audio && typeof MC.Audio.playDisc === 'function') {
      try { MC.Audio.playDisc(track, ix + 0.5, iy + 0.5, iz + 0.5); } catch (_) {}
    }
    if (MC.Advancements && typeof MC.Advancements.emit === 'function') {
      try { MC.Advancements.emit('jukebox_play', { discId }); } catch (_) {}
    }
    return { discId, disc: track, title: (info && info.discTitle) || ('OpenVoxel - ' + track) };
  };

  World.prototype.ejectJukeboxDisc = function (wx, wy, wz) {
    const ix = Math.floor(wx), iy = Math.floor(wy), iz = Math.floor(wz);
    const be = this.getBlockEntity(ix, iy, iz);
    if (!be || be.type !== 'jukebox' || !be.discId) return 0;
    const discId = be.discId;
    if (MC.Audio && typeof MC.Audio.stopDisc === 'function') {
      try { MC.Audio.stopDisc(ix + 0.5, iy + 0.5, iz + 0.5); } catch (_) {}
    }
    this.deleteBlockEntity(ix, iy, iz);
    const BLK = MC.BLOCKS;
    if (this.getBlock(ix, iy, iz) === (BLK.JUKEBOX || 89)) {
      this.setMeta(ix, iy, iz, 0, { recordMod: true, skipRelight: true });
    }
    return discId;
  };

  World.prototype.getSignLines = function (wx, wy, wz) {
    const be = this.getBlockEntity(wx, wy, wz);
    if (be && be.type === 'sign' && Array.isArray(be.lines)) {
      return [
        String(be.lines[0] || ''),
        String(be.lines[1] || ''),
        String(be.lines[2] || ''),
        String(be.lines[3] || ''),
      ];
    }
    return ['', '', '', ''];
  };

  World.prototype.setSignLines = function (wx, wy, wz, lines) {
    const ix = Math.floor(wx), iy = Math.floor(wy), iz = Math.floor(wz);
    const src = Array.isArray(lines) ? lines : [];
    const normalized = [
      String(src[0] || '').slice(0, 48),
      String(src[1] || '').slice(0, 48),
      String(src[2] || '').slice(0, 48),
      String(src[3] || '').slice(0, 48),
    ];
    this.setBlockEntity(ix, iy, iz, { type: 'sign', lines: normalized });
    const chunk = this.getChunk(ix >> 4, iz >> 4);
    if (chunk) {
      chunk.dirty = true;
      chunk.urgent = true;
    }
    return normalized;
  };

  World.prototype.checkWitherSummon = function (wx, wy, wz, entities) {
    const BLK = MC.BLOCKS;
    const SOUL_SAND = BLK.SOUL_SAND || 78;
    const SKULL = BLK.WITHER_SKULL_BLOCK || 81;
    const ix = Math.floor(wx), iy = Math.floor(wy), iz = Math.floor(wz);
    if (iy < 2 || this.getBlock(ix, iy, iz) !== SKULL) return false;

    const axes = [[1, 0], [0, 1]];
    for (let a = 0; a < 2; a++) {
      const dx = axes[a][0];
      const dz = axes[a][1];
      for (let off = -1; off <= 1; off++) {
        const cx = ix - dx * off;
        const cy = iy;
        const cz = iz - dz * off;
        // 3 Wither Skulls across top + 4 Soul Sand in vertical T below
        if (this.getBlock(cx - dx, cy, cz - dz) !== SKULL) continue;
        if (this.getBlock(cx, cy, cz) !== SKULL) continue;
        if (this.getBlock(cx + dx, cy, cz + dz) !== SKULL) continue;
        if (this.getBlock(cx - dx, cy - 1, cz - dz) !== SOUL_SAND) continue;
        if (this.getBlock(cx, cy - 1, cz) !== SOUL_SAND) continue;
        if (this.getBlock(cx + dx, cy - 1, cz + dz) !== SOUL_SAND) continue;
        if (this.getBlock(cx, cy - 2, cz) !== SOUL_SAND) continue;

        // Clear all 7 blocks
        const clearOpts = { recordMod: true, skipWitherCheck: true };
        this.setBlock(cx - dx, cy, cz - dz, BLK.AIR, 0, clearOpts);
        this.setBlock(cx, cy, cz, BLK.AIR, 0, clearOpts);
        this.setBlock(cx + dx, cy, cz + dz, BLK.AIR, 0, clearOpts);
        this.setBlock(cx - dx, cy - 1, cz - dz, BLK.AIR, 0, clearOpts);
        this.setBlock(cx, cy - 1, cz, BLK.AIR, 0, clearOpts);
        this.setBlock(cx + dx, cy - 1, cz + dz, BLK.AIR, 0, clearOpts);
        this.setBlock(cx, cy - 2, cz, BLK.AIR, 0, clearOpts);

        const ent = entities || this.entities || this._lastEntities;
        if (ent && typeof ent.spawnMob === 'function') {
          ent.spawnMob('wither', cx + 0.5, cy - 1.5, cz + 0.5);
        }
        if (MC.Audio && typeof MC.Audio.playWitherSpawn === 'function') {
          try { MC.Audio.playWitherSpawn(); } catch (_) {}
        }
        if (MC.Advancements && typeof MC.Advancements.emit === 'function') {
          try { MC.Advancements.emit('wither_summon', { x: cx, y: cy, z: cz }); } catch (_) {}
        }
        return true;
      }
    }
    return false;
  };

  // --- Redstone Signal Propagation & Mechanisms ---

  World.prototype._isRedstoneRelated = function (id) {
    const BLK = MC.BLOCKS;
    return id === (BLK.REDSTONE_WIRE || 66) ||
           id === (BLK.REDSTONE_TORCH || 67) ||
           id === (BLK.LEVER || 68) ||
           id === (BLK.STONE_BUTTON || 69) ||
           id === (BLK.PRESSURE_PLATE || 70) ||
           id === (BLK.REDSTONE_LAMP || 71) ||
           id === (BLK.REDSTONE_LAMP_LIT || 72) ||
           id === BLK.OAK_DOOR_CLOSED ||
           id === BLK.OAK_DOOR_OPEN ||
           id === BLK.TNT ||
           id === (BLK.POWERED_RAIL || 83) ||
           id === (BLK.PISTON || 84) ||
           id === (BLK.STICKY_PISTON || 85) ||
           id === (BLK.REPEATER || 87) ||
           id === (BLK.NOTE_BLOCK || 90) ||
           id === (BLK.OAK_TRAPDOOR || 93) ||
           id === (BLK.HOPPER || 126) ||
           id === (BLK.OBSERVER || 127) ||
           id === (BLK.DISPENSER || 128) ||
           id === (BLK.DROPPER || 129) ||
           id === (BLK.COMPARATOR || 164);
  };

  World.prototype._isObserverPowering = function (ox, oy, oz, targetX, targetY, targetZ) {
    const BLK = MC.BLOCKS;
    const OBSERVER = BLK.OBSERVER || 127;
    if (this.getBlock(ox, oy, oz) !== OBSERVER) return false;
    const om = this.getMeta(ox, oy, oz);
    if ((om & 8) === 0) return false;
    const dir = PISTON_DIRS[om & 7] || PISTON_DIRS[0];
    return (ox - dir[0] === targetX && oy - dir[1] === targetY && oz - dir[2] === targetZ);
  };

  World.prototype._isComparatorPowering = function (cx, cy, cz, targetX, targetY, targetZ) {
    const BLK = MC.BLOCKS;
    const COMPARATOR = BLK.COMPARATOR || 164;
    if (this.getBlock(cx, cy, cz) !== COMPARATOR) return 0;
    const cm = this.getMeta(cx, cy, cz);
    const level = (cm >> 4) & 15;
    if (level <= 0) return 0;
    const dir = REPEATER_DIRS[cm & 3];
    if (cx + dir[0] === targetX && cy === targetY && cz + dir[2] === targetZ) {
      return level;
    }
    return 0;
  };

  World.prototype._getRedstoneSignalAt = function (wx, wy, wz, ignoreDir) {
    const BLK = MC.BLOCKS;
    const WIRE = BLK.REDSTONE_WIRE || 66;
    const REPEATER = BLK.REPEATER || 87;
    const OBSERVER = BLK.OBSERVER || 127;
    const COMPARATOR = BLK.COMPARATOR || 164;
    const dirs6 = [[1, 0, 0], [-1, 0, 0], [0, 1, 0], [0, -1, 0], [0, 0, 1], [0, 0, -1]];
    let maxSig = 0;
    for (let d = 0; d < 6; d++) {
      const ddx = dirs6[d][0], ddy = dirs6[d][1], ddz = dirs6[d][2];
      if (ignoreDir && ddx === ignoreDir[0] && ddy === ignoreDir[1] && ddz === ignoreDir[2]) continue;
      const nx = wx + ddx, ny = wy + ddy, nz = wz + ddz;
      const nid = this.getBlock(nx, ny, nz);
      let sig = 0;
      if (nid === WIRE) {
        sig = this.getMeta(nx, ny, nz) & 15;
      } else if (nid === REPEATER) {
        if (this._isRepeaterPowering(nx, ny, nz, wx, wy, wz)) sig = 15;
      } else if (nid === OBSERVER) {
        if (this._isObserverPowering(nx, ny, nz, wx, wy, wz)) sig = 15;
      } else if (nid === COMPARATOR) {
        sig = this._isComparatorPowering(nx, ny, nz, wx, wy, wz);
      } else if (this._isRedstonePowerSource(nid, this.getMeta(nx, ny, nz))) {
        sig = 15;
      }
      if (sig > maxSig) {
        maxSig = sig;
        if (maxSig >= 15) return 15;
      }
    }
    return maxSig;
  };

  World.prototype._isBlockPowered = function (wx, wy, wz, ignoreDir) {
    return this._getRedstoneSignalAt(wx, wy, wz, ignoreDir) > 0;
  };

  World.prototype._hasAdjacentRedstone = function (wx, wy, wz) {
    const dirs = [[1, 0, 0], [-1, 0, 0], [0, 1, 0], [0, -1, 0], [0, 0, 1], [0, 0, -1]];
    for (let i = 0; i < 6; i++) {
      if (this._isRedstoneRelated(this.getBlock(wx + dirs[i][0], wy + dirs[i][1], wz + dirs[i][2]))) {
        return true;
      }
    }
    return false;
  };

  World.prototype._isRedstonePowerSource = function (id, meta) {
    const BLK = MC.BLOCKS;
    if (id === (BLK.REDSTONE_TORCH || 67)) return (meta & 8) === 0;
    if (id === (BLK.LEVER || 68)) return (meta & 8) !== 0;
    if (id === (BLK.STONE_BUTTON || 69)) return (meta & 8) !== 0;
    if (id === (BLK.PRESSURE_PLATE || 70)) return (meta & 1) !== 0;
    return false;
  };

  World.prototype.pressButton = function (wx, wy, wz, entities) {
    const BLK = MC.BLOCKS;
    const BTN = BLK.STONE_BUTTON || 69;
    const ix = Math.floor(wx), iy = Math.floor(wy), iz = Math.floor(wz);
    if (this.getBlock(ix, iy, iz) !== BTN) return false;
    const m = this.getMeta(ix, iy, iz);
    this.setMeta(ix, iy, iz, m | 8, { recordMod: true });
    this._buttonTimers.set(ix + ',' + iy + ',' + iz, 1.0);
    this.updateRedstone(ix, iy, iz, entities);
    return true;
  };

  World.prototype.updateRedstone = function (wx, wy, wz, entities) {
    if (this._inRedstoneUpdate) return;
    this._inRedstoneUpdate = true;
    try {
      const BLK = MC.BLOCKS;
      const WIRE = BLK.REDSTONE_WIRE || 66;
      const LAMP = BLK.REDSTONE_LAMP || 71;
      const LAMP_LIT = BLK.REDSTONE_LAMP_LIT || 72;
      const RTORCH = BLK.REDSTONE_TORCH || 67;
      const POWERED_RAIL = BLK.POWERED_RAIL || 83;
      const PISTON = BLK.PISTON || 84;
      const STICKY_PISTON = BLK.STICKY_PISTON || 85;
      const REPEATER = BLK.REPEATER || 87;
      const NOTE_BLOCK = BLK.NOTE_BLOCK || 90;
      const TRAPDOOR = BLK.OAK_TRAPDOOR || 93;
      const OBSERVER = BLK.OBSERVER || 127;
      const DISPENSER = BLK.DISPENSER || 128;
      const DROPPER = BLK.DROPPER || 129;
      const COMPARATOR = BLK.COMPARATOR || 164;
      const ox = Math.floor(wx), oy = Math.floor(wy), oz = Math.floor(wz);

      // 1. Collect connected redstone wire network + nearby components (bounded BFS)
      const wireNodes = new Map(); // "x,y,z" -> { x, y, z, power }
      const poweredRailNodes = new Map(); // "x,y,z" -> { x, y, z }
      const consumerSet = new Map(); // "x,y,z" -> { x, y, z }
      const visited = new Set();
      const scanQ = [[ox, oy, oz]];
      visited.add(ox + ',' + oy + ',' + oz);

      const dirs6 = [[1, 0, 0], [-1, 0, 0], [0, 1, 0], [0, -1, 0], [0, 0, 1], [0, 0, -1]];
      const dirsH = [[1, 0], [-1, 0], [0, 1], [0, -1]];

      let head = 0;
      while (head < scanQ.length && visited.size < 384) {
        const cur = scanQ[head++];
        const cx = cur[0], cy = cur[1], cz = cur[2];
        const bid = this.getBlock(cx, cy, cz);

        if (bid === WIRE) {
          wireNodes.set(cx + ',' + cy + ',' + cz, { x: cx, y: cy, z: cz, power: 0 });
        } else if (bid === POWERED_RAIL) {
          poweredRailNodes.set(cx + ',' + cy + ',' + cz, { x: cx, y: cy, z: cz });
        }
        if (bid === LAMP || bid === LAMP_LIT || bid === BLK.OAK_DOOR_CLOSED || bid === BLK.OAK_DOOR_OPEN ||
            bid === BLK.TNT || bid === RTORCH || bid === PISTON || bid === STICKY_PISTON ||
            bid === REPEATER || bid === NOTE_BLOCK || bid === TRAPDOOR ||
            bid === DISPENSER || bid === DROPPER) {
          consumerSet.set(cx + ',' + cy + ',' + cz, { x: cx, y: cy, z: cz });
        }

        const expand = (cx === ox && cy === oy && cz === oz) || bid === WIRE || this._isRedstoneRelated(bid);
        if (!expand) continue;

        for (let d = 0; d < 6; d++) {
          const nx = cx + dirs6[d][0], ny = cy + dirs6[d][1], nz = cz + dirs6[d][2];
          if (ny < 1 || ny >= CHUNK_Y - 1) continue;
          if (Math.abs(nx - ox) > 18 || Math.abs(ny - oy) > 8 || Math.abs(nz - oz) > 18) continue;
          const nk = nx + ',' + ny + ',' + nz;
          if (!visited.has(nk)) {
            const nbId = this.getBlock(nx, ny, nz);
            if (this._isRedstoneRelated(nbId)) {
              visited.add(nk);
              scanQ.push([nx, ny, nz]);
            }
          }
        }
        // Step-up / step-down diagonal neighbors for wire and sloped powered rails
        if (bid === WIRE || bid === POWERED_RAIL) {
          for (let d = 0; d < 4; d++) {
            const nx = cx + dirsH[d][0], nz = cz + dirsH[d][1];
            for (let dy = -1; dy <= 1; dy += 2) {
              const ny = cy + dy;
              if (ny < 1 || ny >= CHUNK_Y - 1) continue;
              if (Math.abs(nx - ox) > 18 || Math.abs(ny - oy) > 8 || Math.abs(nz - oz) > 18) continue;
              const nk = nx + ',' + ny + ',' + nz;
              if (!visited.has(nk) && this.getBlock(nx, ny, nz) === bid) {
                visited.add(nk);
                scanQ.push([nx, ny, nz]);
              }
            }
          }
        }
      }

      // 2. Seed wire power from all adjacent power sources, repeater front faces, observer back faces & comparators
      const powQ = [];
      wireNodes.forEach((node) => {
        let seedPow = 0;
        for (let d = 0; d < 6; d++) {
          const nx = node.x + dirs6[d][0], ny = node.y + dirs6[d][1], nz = node.z + dirs6[d][2];
          const nid = this.getBlock(nx, ny, nz);
          if (nid === REPEATER) {
            if (this._isRepeaterPowering(nx, ny, nz, node.x, node.y, node.z)) {
              seedPow = 15;
              break;
            }
          } else if (nid === OBSERVER) {
            if (this._isObserverPowering(nx, ny, nz, node.x, node.y, node.z)) {
              seedPow = 15;
              break;
            }
          } else if (nid === COMPARATOR) {
            const cPow = this._isComparatorPowering(nx, ny, nz, node.x, node.y, node.z);
            if (cPow > seedPow) seedPow = cPow;
          } else {
            const nmeta = this.getMeta(nx, ny, nz);
            if (this._isRedstonePowerSource(nid, nmeta)) {
              seedPow = 15;
              break;
            }
          }
        }
        if (seedPow > 0) {
          node.power = seedPow;
          powQ.push(node);
        }
      });

      // 3. BFS decay 15 -> 0 through connected wires
      let pHead = 0;
      while (pHead < powQ.length) {
        const cur = powQ[pHead++];
        if (cur.power <= 1) continue;
        const nextPow = cur.power - 1;
        for (let d = 0; d < 4; d++) {
          const nx = cur.x + dirsH[d][0];
          const nz = cur.z + dirsH[d][1];
          for (let dy = -1; dy <= 1; dy++) {
            const nk = nx + ',' + (cur.y + dy) + ',' + nz;
            const nb = wireNodes.get(nk);
            if (nb && nb.power < nextPow) {
              nb.power = nextPow;
              powQ.push(nb);
            }
          }
        }
      }

      // 4. Write new wire power levels into chunk.meta
      wireNodes.forEach((node) => {
        if (this.getMeta(node.x, node.y, node.z) !== node.power) {
          this.setMeta(node.x, node.y, node.z, node.power, { recordMod: true, skipRelight: true });
        }
      });

      // Helper: is coordinate powered by an adjacent source, repeater front face, or energized wire?
      const isPoweredAt = (x, y, z, ignoreSelfTorch, ignoreDir) => {
        for (let d = 0; d < 6; d++) {
          const ddx = dirs6[d][0], ddy = dirs6[d][1], ddz = dirs6[d][2];
          if (ignoreDir && ddx === ignoreDir[0] && ddy === ignoreDir[1] && ddz === ignoreDir[2]) continue;
          const nx = x + ddx, ny = y + ddy, nz = z + ddz;
          const nid = this.getBlock(nx, ny, nz);
          if (nid === WIRE) {
            const wp = this.getMeta(nx, ny, nz) & 15;
            if (wp > 0) return true;
          } else if (nid === REPEATER) {
            if (this._isRepeaterPowering(nx, ny, nz, x, y, z)) return true;
          } else if (nid === OBSERVER) {
            if (this._isObserverPowering(nx, ny, nz, x, y, z)) return true;
          } else if (nid === COMPARATOR) {
            if (this._isComparatorPowering(nx, ny, nz, x, y, z) > 0) return true;
          } else {
            if (ignoreSelfTorch && nid === RTORCH) continue;
            if (this._isRedstonePowerSource(nid, this.getMeta(nx, ny, nz))) return true;
          }
        }
        return false;
      };

      // 4b. Propagate redstone power up to 8 consecutive POWERED_RAILs (meta & 8)
      if (poweredRailNodes.size > 0) {
        const railDist = new Map();
        const railQ = [];
        poweredRailNodes.forEach((node, key) => {
          if (isPoweredAt(node.x, node.y, node.z, false, null)) {
            railDist.set(key, 0);
            railQ.push({ x: node.x, y: node.y, z: node.z, dist: 0 });
          }
        });
        let rHead = 0;
        while (rHead < railQ.length) {
          const cur = railQ[rHead++];
          if (cur.dist >= 7) continue; // 8 consecutive rails total (dist 0..7)
          const shape = this.getMeta(cur.x, cur.y, cur.z) & 7;
          const axisDirs = (shape === 1 || shape === 2 || shape === 3)
            ? [[1, 0], [-1, 0]]
            : [[0, 1], [0, -1]];
          for (let d = 0; d < 2; d++) {
            const nx = cur.x + axisDirs[d][0];
            const nz = cur.z + axisDirs[d][1];
            for (let dy = -1; dy <= 1; dy++) {
              const ny = cur.y + dy;
              const nk = nx + ',' + ny + ',' + nz;
              if (!poweredRailNodes.has(nk)) continue;
              const nextDist = cur.dist + 1;
              if (!railDist.has(nk) || railDist.get(nk) > nextDist) {
                railDist.set(nk, nextDist);
                railQ.push({ x: nx, y: ny, z: nz, dist: nextDist });
              }
            }
          }
        }
        poweredRailNodes.forEach((node, key) => {
          const curM = this.getMeta(node.x, node.y, node.z);
          const wantPowered = railDist.has(key);
          const nextM = wantPowered ? (curM | 8) : (curM & ~8);
          if (nextM !== curM) {
            this.setMeta(node.x, node.y, node.z, nextM, { recordMod: true, skipRelight: true });
          }
        });
      }

      // 5. Update consumers: Lamps, Doors, Trapdoors, TNT, Repeaters, Pistons, Note Blocks
      const ent = entities || this.entities || this._lastEntities;
      const handledDoors = new Set();
      consumerSet.forEach((pos) => {
        const bid = this.getBlock(pos.x, pos.y, pos.z);
        if (bid === RTORCH && MC.BlockPhysics && typeof MC.BlockPhysics.updateRedstoneTorch === 'function') {
          if (MC.BlockPhysics.updateRedstoneTorch(this, pos.x, pos.y, pos.z)) {
            this.updateRedstone(pos.x, pos.y, pos.z, ent);
          }
          return;
        }
        if (bid === LAMP || bid === LAMP_LIT) {
          const on = isPoweredAt(pos.x, pos.y, pos.z, false, null);
          if (on && bid === LAMP) {
            this.setBlock(pos.x, pos.y, pos.z, LAMP_LIT, 0, { recordMod: true, skipRedstone: true });
          } else if (!on && bid === LAMP_LIT) {
            this.setBlock(pos.x, pos.y, pos.z, LAMP, 0, { recordMod: true, skipRedstone: true });
          }
        } else if (bid === BLK.OAK_DOOR_CLOSED || bid === BLK.OAK_DOOR_OPEN) {
          const m = this.getMeta(pos.x, pos.y, pos.z);
          const baseY = (m & 4) ? pos.y - 1 : pos.y;
          const doorKey = pos.x + ',' + baseY + ',' + pos.z;
          if (handledDoors.has(doorKey)) return;
          handledDoors.add(doorKey);
          const powered = isPoweredAt(pos.x, baseY, pos.z, false, null) || isPoweredAt(pos.x, baseY + 1, pos.z, false, null);
          const lowId = this.getBlock(pos.x, baseY, pos.z);
          const lowM = this.getMeta(pos.x, baseY, pos.z);
          const wasPowered = (lowM & 8) !== 0;
          if (powered !== wasPowered && (lowId === BLK.OAK_DOOR_CLOSED || lowId === BLK.OAK_DOOR_OPEN)) {
            const wantId = powered ? BLK.OAK_DOOR_OPEN : BLK.OAK_DOOR_CLOSED;
            const nextLowM = powered ? (lowM | 8) : (lowM & ~8);
            this.setBlock(pos.x, baseY, pos.z, wantId, nextLowM, { recordMod: true, skipRedstone: true });
            const upId = this.getBlock(pos.x, baseY + 1, pos.z);
            if (upId === BLK.OAK_DOOR_CLOSED || upId === BLK.OAK_DOOR_OPEN) {
              const upM = this.getMeta(pos.x, baseY + 1, pos.z);
              const nextUpM = powered ? (upM | 8) : (upM & ~8);
              this.setBlock(pos.x, baseY + 1, pos.z, wantId, nextUpM, { recordMod: true, skipRedstone: true });
            }
            if (lowId !== wantId && MC.Audio && typeof MC.Audio.playDoor === 'function') {
              try { MC.Audio.playDoor(); } catch (_) {}
            }
          }
        } else if (bid === TRAPDOOR) {
          const powered = isPoweredAt(pos.x, pos.y, pos.z, false, null);
          const m = this.getMeta(pos.x, pos.y, pos.z);
          const wasPowered = (m & 16) !== 0;
          if (powered !== wasPowered) {
            const nextM = powered ? ((m | 16) | 4) : ((m & ~16) & ~4);
            this.setMeta(pos.x, pos.y, pos.z, nextM, { recordMod: true, skipRelight: true });
            if (((m & 4) !== 0) !== ((nextM & 4) !== 0) && MC.Audio && typeof MC.Audio.playDoor === 'function') {
              try { MC.Audio.playDoor(); } catch (_) {}
            }
          }
        } else if (bid === BLK.TNT) {
          if (isPoweredAt(pos.x, pos.y, pos.z, false, null)) {
            this.setBlock(pos.x, pos.y, pos.z, BLK.AIR, 0, { recordMod: true, skipRedstone: true });
            if (ent && typeof ent.spawnTNT === 'function') {
              ent.spawnTNT(pos.x + 0.5, pos.y + 0.1, pos.z + 0.5);
            }
          }
        } else if (bid === REPEATER) {
          const wantOn = this._isRepeaterInputPowered(pos.x, pos.y, pos.z);
          const curM = this.getMeta(pos.x, pos.y, pos.z);
          const isOn = (curM & 16) !== 0;
          if (wantOn !== isOn) {
            let alreadyQueued = false;
            for (let q = 0; q < this.repeaterQueue.length; q++) {
              const e = this.repeaterQueue[q];
              if (e.x === pos.x && e.y === pos.y && e.z === pos.z && e.targetState === wantOn) {
                alreadyQueued = true;
                break;
              }
            }
            if (!alreadyQueued) {
              const delaySec = (((curM >> 2) & 3) + 1) * 0.1;
              this.repeaterQueue.push({
                x: pos.x,
                y: pos.y,
                z: pos.z,
                targetState: wantOn,
                delay: delaySec,
                timer: delaySec,
              });
            }
          }
        } else if (bid === PISTON || bid === STICKY_PISTON) {
          const pm = this.getMeta(pos.x, pos.y, pos.z);
          const frontDir = PISTON_DIRS[pm & 7] || PISTON_DIRS[0];
          const powered = isPoweredAt(pos.x, pos.y, pos.z, false, frontDir);
          this._updatePiston(pos.x, pos.y, pos.z, powered);
        } else if (bid === NOTE_BLOCK) {
          const powered = isPoweredAt(pos.x, pos.y, pos.z, false, null);
          const m = this.getMeta(pos.x, pos.y, pos.z);
          const wasPowered = (m & 32) !== 0;
          if (powered && !wasPowered) {
            this.setMeta(pos.x, pos.y, pos.z, m | 32, { recordMod: true, skipRelight: true });
            this.playNoteBlock(pos.x, pos.y, pos.z);
          } else if (!powered && wasPowered) {
            this.setMeta(pos.x, pos.y, pos.z, m & ~32, { recordMod: true, skipRelight: true });
          }
        } else if (bid === DISPENSER || bid === DROPPER) {
          if (ent) {
            this._checkDispenserDropperEdge(pos.x, pos.y, pos.z, bid, ent, MC.Audio || null);
          }
        }
      });
    } finally {
      this._inRedstoneUpdate = false;
    }
  };

  World.prototype._playAutomationClick = function (audio, isActive) {
    const aud = audio || MC.Audio || null;
    if (!aud) return;
    try {
      if (typeof aud.playRedstoneClick === 'function') aud.playRedstoneClick(!!isActive);
      else if (typeof aud.playUiClick === 'function') aud.playUiClick();
    } catch (_) {}
  };

  World.prototype._checkDispenserDropperEdge = function (x, y, z, bid, entities, audio) {
    const BLK = MC.BLOCKS || {};
    const I = MC.ITEMS || {};
    const DISPENSER = BLK.DISPENSER || 128;
    const DROPPER = BLK.DROPPER || 129;
    if (bid !== DISPENSER && bid !== DROPPER) return false;

    const meta = this.getMeta(x, y, z);
    const powered = this._isBlockPowered(x, y, z, null);
    const wasPowered = (meta & 8) !== 0;
    const cont = this.ensureContainer(x, y, z, bid === DISPENSER ? 'dispenser' : 'dropper');

    if (!powered) {
      if (wasPowered) {
        this.setMeta(x, y, z, meta & ~8, { recordMod: true, skipRelight: true });
      }
      if (cont) cont.powered = false;
      return false;
    }

    if (wasPowered) return false;

    // Rising redstone edge!
    this.setMeta(x, y, z, meta | 8, { recordMod: true, skipRelight: true });
    if (cont) cont.powered = true;
    if (!cont || !Array.isArray(cont.slots)) {
      this._playAutomationClick(audio, false);
      return false;
    }

    const nonEmpty = [];
    for (let i = 0; i < cont.slots.length; i++) {
      const s = cont.slots[i];
      if (s && s.id && s.count > 0) nonEmpty.push(i);
    }
    if (nonEmpty.length === 0) {
      this._playAutomationClick(audio, false);
      return false;
    }

    const slotIdx = nonEmpty[Math.floor(Math.random() * nonEmpty.length)];
    const slot = cont.slots[slotIdx];
    const ent = entities || this.entities || this._lastEntities;
    const frontDir = PISTON_DIRS[meta & 7] || PISTON_DIRS[0];
    const fx = x + frontDir[0];
    const fy = y + frontDir[1];
    const fz = z + frontDir[2];
    const ex = x + 0.5 + frontDir[0] * 0.65;
    const ey = y + 0.5 + frontDir[1] * 0.65;
    const ez = z + 0.5 + frontDir[2] * 0.65;

    const consumeOne = () => {
      slot.count -= 1;
      if (slot.count <= 0) cont.slots[slotIdx] = null;
    };

    const ejectForward = (itemId) => {
      if (ent && typeof ent.spawnDrop === 'function') {
        ent.spawnDrop(ex, ey, ez, itemId, 1, {
          vx: frontDir[0] * 4.5 + (Math.random() - 0.5) * 0.4,
          vy: frontDir[1] * 4.5 + 1.5,
          vz: frontDir[2] * 4.5 + (Math.random() - 0.5) * 0.4,
          pickupDelay: 0.4,
        });
      }
    };

    if (bid === DROPPER) {
      const targetBid = this.getBlock(fx, fy, fz);
      if (isContainerBlockId(targetBid)) {
        const dst = this.ensureContainer(fx, fy, fz);
        const fromSide = frontDir[1] < 0 ? 'top' : 'side';
        const single = cloneSingleItem(slot);
        if (dst && insertOneIntoContainer(dst, single, fromSide)) {
          consumeOne();
          this._playAutomationClick(audio, true);
          return true;
        }
        // Container is full -> do not eject (real Minecraft Dropper behavior)
        this._playAutomationClick(audio, false);
        return false;
      }
      const itemId = slot.id;
      consumeOne();
      ejectForward(itemId);
      this._playAutomationClick(audio, true);
      return true;
    }

    // DISPENSER special behaviors
    const ARROW = I.ARROW || 137;
    const BUCKET = I.BUCKET || 139;
    const WATER_BUCKET = I.WATER_BUCKET || 140;
    const LAVA_BUCKET = I.LAVA_BUCKET || 141;
    const TNT = BLK.TNT || 35;

    if (slot.id === ARROW) {
      consumeOne();
      if (ent && typeof ent.spawnArrow === 'function') {
        const spd = 22.0;
        ent.spawnArrow(
          ex, ey, ez,
          frontDir[0] * spd + (Math.random() - 0.5) * 0.6,
          frontDir[1] * spd + 1.2 + (Math.random() - 0.5) * 0.4,
          frontDir[2] * spd + (Math.random() - 0.5) * 0.6,
          'dispenser',
          4
        );
      }
      this._playAutomationClick(audio, true);
      return true;
    }

    if (slot.id === WATER_BUCKET || slot.id === LAVA_BUCKET) {
      const targetBid = this.getBlock(fx, fy, fz);
      if (targetBid === BLK.AIR || targetBid === BLK.TALL_GRASS || targetBid === BLK.WATER || targetBid === BLK.LAVA) {
        const fluidId = slot.id === WATER_BUCKET ? BLK.WATER : BLK.LAVA;
        this.setBlock(fx, fy, fz, fluidId, 0, { recordMod: true, entities: ent });
        if (slot.count <= 1) {
          cont.slots[slotIdx] = { id: BUCKET, count: 1 };
        } else {
          consumeOne();
          if (!insertOneIntoContainer(cont, { id: BUCKET, count: 1 }, 'top')) {
            ejectForward(BUCKET);
          }
        }
        this._playAutomationClick(audio, true);
        return true;
      }
      this._playAutomationClick(audio, false);
      return false;
    }

    if (slot.id === BUCKET) {
      const targetBid = this.getBlock(fx, fy, fz);
      const targetMeta = this.getMeta(fx, fy, fz);
      const isFluidSource = (targetBid === BLK.WATER || targetBid === BLK.LAVA) && ((targetMeta & 15) === 0);
      if (isFluidSource) {
        const filledId = targetBid === BLK.WATER ? WATER_BUCKET : LAVA_BUCKET;
        this.setBlock(fx, fy, fz, BLK.AIR, 0, { recordMod: true, entities: ent });
        if (slot.count <= 1) {
          cont.slots[slotIdx] = { id: filledId, count: 1 };
        } else {
          consumeOne();
          if (!insertOneIntoContainer(cont, { id: filledId, count: 1 }, 'top')) {
            ejectForward(filledId);
          }
        }
        this._playAutomationClick(audio, true);
        return true;
      }
      const itemId = slot.id;
      consumeOne();
      ejectForward(itemId);
      this._playAutomationClick(audio, true);
      return true;
    }

    if (slot.id === TNT) {
      consumeOne();
      if (ent && typeof ent.spawnTNT === 'function') {
        ent.spawnTNT(fx + 0.5, fy + 0.1, fz + 0.5);
      }
      this._playAutomationClick(audio, true);
      return true;
    }

    const fallbackId = slot.id;
    consumeOne();
    ejectForward(fallbackId);
    this._playAutomationClick(audio, true);
    return true;
  };

  World.prototype._getDirectionalRedstoneSignal = function (sx, sy, sz, targetX, targetY, targetZ) {
    const BLK = MC.BLOCKS || {};
    const WIRE = BLK.REDSTONE_WIRE || 66;
    const REPEATER = BLK.REPEATER || 87;
    const OBSERVER = BLK.OBSERVER || 127;
    const COMPARATOR = BLK.COMPARATOR || 164;
    const nid = this.getBlock(sx, sy, sz);
    if (nid === WIRE) return this.getMeta(sx, sy, sz) & 15;
    if (nid === REPEATER) return this._isRepeaterPowering(sx, sy, sz, targetX, targetY, targetZ) ? 15 : 0;
    if (nid === OBSERVER) return this._isObserverPowering(sx, sy, sz, targetX, targetY, targetZ) ? 15 : 0;
    if (nid === COMPARATOR) return this._isComparatorPowering(sx, sy, sz, targetX, targetY, targetZ);
    if (this._isRedstonePowerSource(nid, this.getMeta(sx, sy, sz))) return 15;
    return 0;
  };

  World.prototype.tickAutomation = function (dt, entities, audio) {
    if (entities) {
      this._lastEntities = entities;
      if (!this.entities) this.entities = entities;
    }
    const safeDt = Math.min(0.25, Math.max(0, dt || 0));
    if (safeDt <= 0 || !this.automationPositions || this.automationPositions.size === 0) return;

    const BLK = MC.BLOCKS || {};
    const HOPPER = BLK.HOPPER || 126;
    const OBSERVER = BLK.OBSERVER || 127;
    const DISPENSER = BLK.DISPENSER || 128;
    const DROPPER = BLK.DROPPER || 129;
    const COMPARATOR = BLK.COMPARATOR || 164;
    const ent = entities || this.entities || this._lastEntities;
    const aud = audio || MC.Audio || null;

    const keys = this._autoKeysBuf || (this._autoKeysBuf = []);
    keys.length = 0;
    this.automationPositions.forEach((k) => { keys.push(k); });
    const staleKeys = this._staleAutoBuf || (this._staleAutoBuf = []);
    staleKeys.length = 0;

    for (let i = 0; i < keys.length; i++) {
      const key = keys[i];
      const parts = key.split(',');
      const x = parts[0] | 0;
      const y = parts[1] | 0;
      const z = parts[2] | 0;

      const chunk = this.getChunk(x >> 4, z >> 4);
      if (!chunk || !chunk.generated) continue;

      const bid = this.getBlock(x, y, z);
      if (!isAutomationBlockId(bid)) {
        staleKeys.push(key);
        continue;
      }

      const meta = this.getMeta(x, y, z);

      // 1. HOPPER: 0.4s cooldown; pulls from container/drops above & pushes into facing container; locks when powered
      if (bid === HOPPER) {
        const hopper = this.ensureContainer(x, y, z, 'hopper');
        if (!hopper) continue;
        hopper.cooldown = Math.max(0, (hopper.cooldown || 0) - safeDt);
        if (hopper.cooldown > 0) continue;
        if (this._isBlockPowered(x, y, z, null)) continue;

        let moved = false;

        // Pull 1 item from container directly above OR dropped item entity within 1 block above
        const aboveId = this.getBlock(x, y + 1, z);
        if (isContainerBlockId(aboveId)) {
          const src = this.getContainer(x, y + 1, z);
          const candidate = peekExtractableItem(src);
          if (candidate && canContainerAcceptOne(hopper, candidate, 'top')) {
            const taken = extractOneFromContainer(src);
            if (taken && insertOneIntoContainer(hopper, taken, 'top')) {
              moved = true;
            }
          }
        } else if (ent && Array.isArray(ent.drops) && ent.drops.length > 0) {
          for (let di = 0; di < ent.drops.length; di++) {
            const drop = ent.drops[di];
            if (!drop || drop.alive === false || !drop.itemId || (drop.count || 0) <= 0) continue;
            if (drop.x >= x - 0.15 && drop.x <= x + 1.15 &&
                drop.z >= z - 0.15 && drop.z <= z + 1.15 &&
                drop.y >= y + 0.45 && drop.y <= y + 2.05) {
              if (insertOneIntoContainer(hopper, { id: drop.itemId, count: 1 }, 'top')) {
                drop.count -= 1;
                if (drop.count <= 0) drop.alive = false;
                moved = true;
                break;
              }
            }
          }
        }

        // Push 1 item into facing container (meta: 0=down, 2=north, 3=south, 4=west, 5=east)
        const dir = HOPPER_DIRS[meta & 7] || HOPPER_DIRS[0];
        const tx = x + dir[0];
        const ty = y + dir[1];
        const tz = z + dir[2];
        const targetBid = this.getBlock(tx, ty, tz);
        if (isContainerBlockId(targetBid)) {
          const dst = this.ensureContainer(tx, ty, tz);
          const fromSide = dir[1] < 0 ? 'top' : 'side';
          if (dst && Array.isArray(hopper.slots)) {
            for (let si = 0; si < hopper.slots.length; si++) {
              const hs = hopper.slots[si];
              if (!hs || !hs.id || hs.count <= 0) continue;
              if (canContainerAcceptOne(dst, hs, fromSide)) {
                const one = cloneSingleItem(hs);
                if (insertOneIntoContainer(dst, one, fromSide)) {
                  hs.count -= 1;
                  if (hs.count <= 0) hopper.slots[si] = null;
                  moved = true;
                  break;
                }
              }
            }
          }
        }

        if (moved) {
          hopper.cooldown = 0.4;
        }
        continue;
      }

      // 2. OBSERVER: watches facing block id/meta; emits 2-tick redstone pulse out back face on change
      if (bid === OBSERVER) {
        const frontDir = PISTON_DIRS[meta & 7] || PISTON_DIRS[0];
        const wx = x + frontDir[0];
        const wy = y + frontDir[1];
        const wz = z + frontDir[2];
        const bx = x - frontDir[0];
        const by = y - frontDir[1];
        const bz = z - frontDir[2];
        const watchId = this.getBlock(wx, wy, wz);
        const watchMeta = this.getMeta(wx, wy, wz);

        let obs = this._observerState.get(key);
        if (!obs) {
          obs = { lastId: watchId, lastMeta: watchMeta, pulseTimer: (meta & 8) ? 0.1 : 0 };
          this._observerState.set(key, obs);
          continue;
        }

        let changed = false;
        if (obs.pulseTimer > 0) {
          obs.pulseTimer -= safeDt;
          if (obs.pulseTimer <= 0) {
            obs.pulseTimer = 0;
            if (meta & 8) {
              this.setMeta(x, y, z, meta & ~8, { recordMod: true, skipRelight: true });
            }
            this.updateRedstone(bx, by, bz, ent);
          }
        }

        if (watchId !== obs.lastId || watchMeta !== obs.lastMeta) {
          obs.lastId = watchId;
          obs.lastMeta = watchMeta;
          changed = true;
        }

        if (changed && obs.pulseTimer <= 0) {
          obs.pulseTimer = 0.1; // 2-tick pulse (100ms)
          this.setMeta(x, y, z, (this.getMeta(x, y, z) | 8), { recordMod: true, skipRelight: true });
          this.updateRedstone(bx, by, bz, ent);
        }
        continue;
      }

      // 3 & 4. DISPENSER / DROPPER: fire on rising redstone edge
      if (bid === DISPENSER || bid === DROPPER) {
        this._checkDispenserDropperEdge(x, y, z, bid, ent, aud);
        continue;
      }

      // 5. COMPARATOR: outputs 0..15 proportional to rear container fullness or compares/subtracts rear vs side
      if (bid === COMPARATOR) {
        const frontDir = REPEATER_DIRS[meta & 3];
        const subtract = (meta & 4) !== 0;
        const rx = x - frontDir[0];
        const ry = y;
        const rz = z - frontDir[2];

        let rearLevel = this._getDirectionalRedstoneSignal(rx, ry, rz, x, y, z);
        const rearBid = this.getBlock(rx, ry, rz);
        if (isContainerBlockId(rearBid)) {
          const cLevel = computeContainerComparatorLevel(this.getContainer(rx, ry, rz));
          if (cLevel > rearLevel) rearLevel = cLevel;
        } else if (this.isSolid(rx, ry, rz)) {
          const rx2 = rx - frontDir[0];
          const rz2 = rz - frontDir[2];
          if (isContainerBlockId(this.getBlock(rx2, ry, rz2))) {
            const cLevel2 = computeContainerComparatorLevel(this.getContainer(rx2, ry, rz2));
            if (cLevel2 > rearLevel) rearLevel = cLevel2;
          }
        }

        const sideA = [-frontDir[2], 0, frontDir[0]];
        const sideB = [frontDir[2], 0, -frontDir[0]];
        const sigA = this._getDirectionalRedstoneSignal(x + sideA[0], y, z + sideA[2], x, y, z);
        const sigB = this._getDirectionalRedstoneSignal(x + sideB[0], y, z + sideB[2], x, y, z);
        const sideLevel = sigA > sigB ? sigA : sigB;

        const outLevel = subtract
          ? Math.max(0, rearLevel - sideLevel)
          : (rearLevel >= sideLevel ? rearLevel : 0);

        const prevLevel = (meta >> 4) & 15;
        if (outLevel !== prevLevel) {
          const nextMeta = (meta & 15) | ((outLevel & 15) << 4);
          this.setMeta(x, y, z, nextMeta, { recordMod: true, skipRelight: true });
          this.updateRedstone(x + frontDir[0], y, z + frontDir[2], ent);
        }
      }
    }

    for (let s = 0; s < staleKeys.length; s++) {
      this.automationPositions.delete(staleKeys[s]);
      this._observerState.delete(staleKeys[s]);
    }
  };

  World.prototype._tickRedstone = function (dt, playerPos, entities) {
    const BLK = MC.BLOCKS;
    const BTN = BLK.STONE_BUTTON || 69;
    const PLATE = BLK.PRESSURE_PLATE || 70;
    const REPEATER = BLK.REPEATER || 87;

    // 1. Timed Stone Button auto-release (1.0s pulse)
    if (this._buttonTimers.size > 0) {
      const expired = [];
      this._buttonTimers.forEach((rem, key) => {
        const next = rem - dt;
        if (next <= 0) expired.push(key);
        else this._buttonTimers.set(key, next);
      });
      for (let i = 0; i < expired.length; i++) {
        const key = expired[i];
        this._buttonTimers.delete(key);
        const parts = key.split(',');
        const bx = parts[0] | 0, by = parts[1] | 0, bz = parts[2] | 0;
        if (this.getBlock(bx, by, bz) === BTN) {
          const m = this.getMeta(bx, by, bz);
          this.setMeta(bx, by, bz, m & ~8, { recordMod: true });
          this.updateRedstone(bx, by, bz, entities);
          if (MC.Audio && typeof MC.Audio.playRedstoneClick === 'function') {
            try { MC.Audio.playRedstoneClick(false); } catch (_) {}
          }
        }
      }
    }

    // 1b. Scheduled Redstone Repeater delayed output toggles (0.1s..0.4s)
    if (this.repeaterQueue.length > 0) {
      const ready = [];
      const pending = [];
      for (let i = 0; i < this.repeaterQueue.length; i++) {
        const item = this.repeaterQueue[i];
        item.timer -= dt;
        if (item.timer <= 0) ready.push(item);
        else pending.push(item);
      }
      this.repeaterQueue = pending;
      for (let i = 0; i < ready.length; i++) {
        const item = ready[i];
        if (this.getBlock(item.x, item.y, item.z) !== REPEATER) continue;
        const curM = this.getMeta(item.x, item.y, item.z);
        const nextM = item.targetState ? (curM | 16) : (curM & ~16);
        if (nextM !== curM) {
          this.setMeta(item.x, item.y, item.z, nextM, { recordMod: true, skipRelight: true });
          this.updateRedstone(item.x, item.y, item.z, entities);
        }
      }
    }

    // 2. Pressure Plate stepping checks (player + mobs)
    this._plateAccum += dt;
    if (this._plateAccum < 0.1) return;
    this._plateAccum = 0;

    const currentlyPressed = new Set();
    const checkPos = (x, y, z) => {
      const bx = Math.floor(x), by = Math.floor(y + 0.05), bz = Math.floor(z);
      if (this.getBlock(bx, by, bz) === PLATE) {
        currentlyPressed.add(bx + ',' + by + ',' + bz);
      }
    };

    if (playerPos) {
      const px = Array.isArray(playerPos) ? playerPos[0] : playerPos.x;
      const py = Array.isArray(playerPos) ? playerPos[1] : playerPos.y;
      const pz = Array.isArray(playerPos) ? playerPos[2] : playerPos.z;
      if (typeof px === 'number' && typeof py === 'number' && typeof pz === 'number') {
        checkPos(px, py, pz);
      }
    }
    if (entities && Array.isArray(entities.mobs)) {
      for (let i = 0; i < entities.mobs.length; i++) {
        const m = entities.mobs[i];
        if (m && m.alive) checkPos(m.x, m.y, m.z);
      }
    }

    // Newly pressed plates
    currentlyPressed.forEach((key) => {
      if (!this._activePlates.has(key)) {
        this._activePlates.add(key);
        const p = key.split(',');
        const bx = p[0] | 0, by = p[1] | 0, bz = p[2] | 0;
        const m = this.getMeta(bx, by, bz);
        if ((m & 1) === 0) {
          this.setMeta(bx, by, bz, m | 1, { recordMod: true });
          this.updateRedstone(bx, by, bz, entities);
          if (MC.Audio && typeof MC.Audio.playRedstoneClick === 'function') {
            try { MC.Audio.playRedstoneClick(true); } catch (_) {}
          }
        }
      }
    });

    // Released plates
    const released = [];
    this._activePlates.forEach((key) => {
      if (!currentlyPressed.has(key)) released.push(key);
    });
    for (let i = 0; i < released.length; i++) {
      const key = released[i];
      this._activePlates.delete(key);
      const p = key.split(',');
      const bx = p[0] | 0, by = p[1] | 0, bz = p[2] | 0;
      if (this.getBlock(bx, by, bz) === PLATE) {
        const m = this.getMeta(bx, by, bz);
        if ((m & 1) !== 0) {
          this.setMeta(bx, by, bz, m & ~1, { recordMod: true });
          this.updateRedstone(bx, by, bz, entities);
          if (MC.Audio && typeof MC.Audio.playRedstoneClick === 'function') {
            try { MC.Audio.playRedstoneClick(false); } catch (_) {}
          }
        }
      }
    }
  };

  // --- Farming: Farmland Hydration & Wheat Growth ---

  World.prototype.isNearWater = function (wx, wy, wz, radius) {
    const BLK = MC.BLOCKS;
    const r = radius || 4;
    const ix = Math.floor(wx), iy = Math.floor(wy), iz = Math.floor(wz);
    for (let dy = 0; dy <= 1; dy++) {
      for (let dz = -r; dz <= r; dz++) {
        for (let dx = -r; dx <= r; dx++) {
          if (this.getBlock(ix + dx, iy + dy, iz + dz) === BLK.WATER) {
            return true;
          }
        }
      }
    }
    return false;
  };

  World.prototype._tickGrass = function (playerPos) {
    if (!playerPos) return;
    const px = Array.isArray(playerPos) ? playerPos[0] : playerPos.x;
    const py = Array.isArray(playerPos) ? playerPos[1] : playerPos.y;
    const pz = Array.isArray(playerPos) ? playerPos[2] : playerPos.z;
    if (typeof px !== 'number' || typeof pz !== 'number') return;

    const BLK = MC.BLOCKS;
    const FARMLAND = BLK.FARMLAND || 64;
    const WHEAT = BLK.WHEAT || 65;
    const NETHER_WART = BLK.NETHER_WART || 77;
    const SOUL_SAND = BLK.SOUL_SAND || 78;
    const reg = MC.Registry;
    const isOverworld = this.dimension === 'overworld';

    for (let s = 0; s < 8; s++) {
      const wx = Math.floor(px + (Math.random() - 0.5) * 36);
      const wy = Math.max(4, Math.min(CHUNK_Y - 3, Math.floor((typeof py === 'number' ? py : SEA_LEVEL) + (Math.random() - 0.5) * 20)));
      const wz = Math.floor(pz + (Math.random() - 0.5) * 36);
      if (!this.getChunk(wx >> 4, wz >> 4)) continue;

      const id = this.getBlock(wx, wy, wz);
      if (id === NETHER_WART) {
        const stage = this.getMeta(wx, wy, wz) & 3;
        if (stage < 3 && this.getBlock(wx, wy - 1, wz) === SOUL_SAND) {
          if (Math.random() < 0.35) {
            this.setMeta(wx, wy, wz, stage + 1, { recordMod: true, skipRelight: true });
          }
        }
        continue;
      }

      if (!isOverworld) continue;

      const aboveId = this.getBlock(wx, wy + 1, wz);
      const aboveInfo = reg && reg.getBlockInfo ? reg.getBlockInfo(aboveId) : null;
      const aboveOpaque = !!(aboveInfo && aboveInfo.opaque);

      if (id === BLK.GRASS && (aboveOpaque || aboveId === BLK.WATER || aboveId === BLK.LAVA)) {
        this.setBlock(wx, wy, wz, BLK.DIRT, 0, { recordMod: true });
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
            this.setBlock(wx, wy, wz, BLK.GRASS, 0, { recordMod: true });
          }
        }
      } else if (id === FARMLAND) {
        const wet = this.isNearWater(wx, wy, wz, 4) ? 1 : 0;
        if ((this.getMeta(wx, wy, wz) & 1) !== wet) {
          this.setMeta(wx, wy, wz, wet, { recordMod: true });
        }
      } else if (id === WHEAT) {
        const stage = this.getMeta(wx, wy, wz) & 3;
        if (stage < 3) {
          const light = Math.max(this.getSkyLight(wx, wy, wz), this.getBlockLight(wx, wy, wz));
          if (light >= 7) {
            const hydrated = this.getBlock(wx, wy - 1, wz) === FARMLAND && ((this.getMeta(wx, wy - 1, wz) & 1) !== 0);
            if (Math.random() < (hydrated ? 0.65 : 0.25)) {
              this.setMeta(wx, wy, wz, stage + 1, { recordMod: true });
            }
          }
        }
      }
    }
  };

  World.prototype.breakIce = function (wx, wy, wz, opts) {
    if (MC.Fluids && typeof MC.Fluids.onIceBroken === 'function') {
      return MC.Fluids.onIceBroken(this, wx, wy, wz, opts);
    }
    return false;
  };

  World.prototype.tick = function (dt, playerPos, entities, audio) {
    const safeDt = Math.min(0.25, Math.max(0, dt || 0));
    if (safeDt <= 0) return;

    if (entities) {
      this._lastEntities = entities;
      if (!this.entities) this.entities = entities;
    }
    if (audio) this._lastAudio = audio;

    this._tickFurnaces(safeDt);
    this._tickBrewingStands(safeDt);
    this._tickCampfires(safeDt, entities);
    if (MC.Fluids && typeof MC.Fluids.tick === 'function') {
      MC.Fluids.tick(this, safeDt, playerPos, entities, audio);
    } else {
      this._tickFluidReactions(entities);
      this._waterAccum += safeDt;
      if (this._waterAccum >= 0.25) {
        this._waterAccum -= 0.25;
        this._tickWater(entities);
      }
    }
    this._tickRedstone(safeDt, playerPos, entities);
    this.tickAutomation(safeDt, entities, audio || MC.Audio || null);

    if (MC.BlockPhysics && MC.BlockPhysics.defaultEngine) {
      MC.BlockPhysics.defaultEngine.tick(safeDt, this, playerPos, {
        entities: entities || this.entities || this._lastEntities,
        audio: audio || this._lastAudio || null,
        player: this.player || null,
        weather: this.weather || 'clear'
      });
    }

    this._grassAccum += safeDt;
    if (this._grassAccum >= 0.5) {
      this._grassAccum -= 0.5;
      this._tickGrass(playerPos);
    }
  };

  // --- Explosions (TNT & Creepers) ---

  function getBlastResistance(id) {
    const BLK = MC.BLOCKS;
    if (id === BLK.AIR) return 0;
    const info = MC.Registry && MC.Registry.getBlockInfo ? MC.Registry.getBlockInfo(id) : null;
    if (id === BLK.BEDROCK || id === BLK.OBSIDIAN || id === BLK.PORTAL ||
        id === (BLK.END_PORTAL_FRAME || 61) || id === (BLK.END_PORTAL || 62) ||
        id === (BLK.ENCHANTING_TABLE || 63) || id === (BLK.ANVIL || 74) ||
        id === (BLK.ENDER_CHEST || 88) ||
        (info && info.blastResist >= 1000)) {
      return Math.max(1200, (info && info.blastResist) || 1200);
    }
    if (id === BLK.WATER || id === BLK.LAVA) return 100;
    if (id === (BLK.END_STONE || 60)) return 9.0;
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

  World.prototype.explode = function (wx, wy, wz, radius, entities, opts) {
    if (MC.BlockPhysics && typeof MC.BlockPhysics.executeExplosion === 'function') {
      return MC.BlockPhysics.executeExplosion(this, wx, wy, wz, radius, {
        entities: entities || this.entities || this._lastEntities,
        player: (opts && opts.player) || this.player || null,
        audio: (opts && opts.audio) || this._lastAudio || null,
        fire: !!(opts && opts.fire)
      }, MC.BlockPhysics.defaultEngine);
    }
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
                                 id === (BLK.END_PORTAL_FRAME || 61) || id === (BLK.END_PORTAL || 62) ||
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

  // --- Persistence (v3 with 100% v1/v2 backwards compatibility) ---

  function exportDimStore(store) {
    const chunksOut = {};
    const chunkMetaOut = {};
    store.modifications.forEach((modMap, key) => {
      if (!modMap || modMap.size === 0) return;
      const pairs = new Array(modMap.size * 2);
      const metaPairs = [];
      let p = 0;
      modMap.forEach((entry, idx) => {
        const id = (typeof entry === 'object' && entry !== null) ? (entry.id & 255) : (entry & 255);
        const meta = (typeof entry === 'object' && entry !== null) ? (entry.meta & 255) : 0;
        pairs[p++] = idx;
        pairs[p++] = id;
        if (meta !== 0) {
          metaPairs.push(idx, meta);
        }
      });
      chunksOut[key] = pairs;
      if (metaPairs.length > 0) {
        chunkMetaOut[key] = metaPairs;
      }
    });

    const beOut = {};
    store.blockEntities.forEach((data, key) => {
      beOut[key] = cloneData(data);
    });

    return { chunks: chunksOut, chunkMeta: chunkMetaOut, blockEntities: beOut };
  }

  function importDimStore(store, data) {
    store.modifications.clear();
    store.blockEntities.clear();
    store.furnacePositions.clear();
    if (store.automationPositions) store.automationPositions.clear();
    if (store.observerState) store.observerState.clear();
    if (!data || typeof data !== 'object') return;

    const chunksIn = data.chunks || {};
    const keys = Object.keys(chunksIn);
    for (let i = 0; i < keys.length; i++) {
      const key = keys[i];
      const entry = chunksIn[key];
      const modMap = new Map();
      if (Array.isArray(entry)) {
        for (let j = 0; j + 1 < entry.length; j += 2) {
          const val = entry[j + 1];
          if (val && typeof val === 'object') {
            modMap.set(entry[j] | 0, { id: (val.id || 0) & 255, meta: (val.meta || 0) & 255 });
          } else {
            modMap.set(entry[j] | 0, val & 255);
          }
        }
      } else if (entry && typeof entry === 'object') {
        const idxs = Object.keys(entry);
        for (let j = 0; j < idxs.length; j++) {
          const val = entry[idxs[j]];
          if (val && typeof val === 'object') {
            modMap.set(idxs[j] | 0, { id: (val.id || 0) & 255, meta: (val.meta || 0) & 255 });
          } else {
            modMap.set(idxs[j] | 0, val & 255);
          }
        }
      }
      if (modMap.size > 0) {
        store.modifications.set(key, modMap);
      }
    }

    // Apply v3 chunkMeta pairs if present
    const metaIn = data.chunkMeta || {};
    const metaKeys = Object.keys(metaIn);
    for (let i = 0; i < metaKeys.length; i++) {
      const key = metaKeys[i];
      const pairs = metaIn[key];
      if (!Array.isArray(pairs)) continue;
      let modMap = store.modifications.get(key);
      if (!modMap) {
        modMap = new Map();
        store.modifications.set(key, modMap);
      }
      for (let j = 0; j + 1 < pairs.length; j += 2) {
        if (typeof pairs[j] !== 'number' || !Number.isFinite(pairs[j])) continue;
        const idx = pairs[j] | 0;
        if (idx < 0 || idx >= CHUNK_X * CHUNK_Y * CHUNK_Z) continue;
        const mVal = pairs[j + 1] & 255;
        const existing = modMap.get(idx);
        const id = (typeof existing === 'object' && existing !== null)
          ? (existing.id & 255)
          : (typeof existing === 'number' ? (existing & 255) : 0);
        modMap.set(idx, { id, meta: mVal });
      }
    }

    const beIn = data.blockEntities || {};
    const beKeys = Object.keys(beIn);
    for (let i = 0; i < beKeys.length; i++) {
      const k = beKeys[i];
      if (k === '__proto__' || k === 'constructor' || k === 'prototype') continue;
      const beData = cloneData(beIn[k]);
      if (!beData || typeof beData !== 'object') continue;
      store.blockEntities.set(k, beData);
      if (beData && beData.type === 'furnace') {
        store.furnacePositions.add(k);
      } else if (beData && (beData.type === 'hopper' || beData.type === 'dispenser' || beData.type === 'dropper')) {
        if (store.automationPositions) store.automationPositions.add(k);
      }
    }

    // Re-index any modified automation blocks (Observers, Comparators, Hoppers, Dispensers, Droppers)
    if (store.automationPositions) {
      store.modifications.forEach((modMap, chunkKey) => {
        const cp = String(chunkKey).split(',');
        if (cp.length < 2) return;
        const x0 = (cp[0] | 0) * CHUNK_X;
        const z0 = (cp[1] | 0) * CHUNK_Z;
        modMap.forEach((entry, idx) => {
          const id = (typeof entry === 'object' && entry !== null) ? (entry.id & 255) : (entry & 255);
          if (isAutomationBlockId(id)) {
            const wy = idx >> 8;
            const lz = (idx >> 4) & 15;
            const lx = idx & 15;
            store.automationPositions.add((x0 + lx) + ',' + wy + ',' + (z0 + lz));
          }
        });
      });
    }
  }

  // --- Persistence (v4 with 100% v1/v2/v3 backwards compatibility) ---

  World.prototype.exportModifications = function () {
    const overworldData = exportDimStore(this._dimStores.overworld);
    const netherData = exportDimStore(this._dimStores.nether);
    const endData = exportDimStore(this._dimStores.end);
    const enderOut = new Array(27).fill(null);
    if (Array.isArray(this.enderChest)) {
      for (let i = 0; i < 27 && i < this.enderChest.length; i++) {
        enderOut[i] = this.enderChest[i] ? cloneData(this.enderChest[i]) : null;
      }
    }

    return {
      version: 4,
      seed: this.seed,
      worldMode: this.worldMode || 'default',
      dimension: this.dimension,
      dragonDefeated: !!this.dragonDefeated,
      enderChest: enderOut,
      // Top-level chunks/chunkMeta/blockEntities mirror Overworld for 100% v1/v2/v3 compatibility
      chunks: overworldData.chunks,
      chunkMeta: overworldData.chunkMeta,
      blockEntities: overworldData.blockEntities,
      dimensions: {
        overworld: overworldData,
        nether: netherData,
        end: endData,
      },
    };
  };

  World.prototype.importModifications = function (saved) {
    this._dimStores.overworld.modifications.clear();
    this._dimStores.overworld.blockEntities.clear();
    this._dimStores.overworld.furnacePositions.clear();
    this._dimStores.overworld.automationPositions.clear();
    this._dimStores.overworld.observerState.clear();
    this._dimStores.nether.modifications.clear();
    this._dimStores.nether.blockEntities.clear();
    this._dimStores.nether.furnacePositions.clear();
    this._dimStores.nether.automationPositions.clear();
    this._dimStores.nether.observerState.clear();
    this._dimStores.end.modifications.clear();
    this._dimStores.end.blockEntities.clear();
    this._dimStores.end.furnacePositions.clear();
    this._dimStores.end.automationPositions.clear();
    this._dimStores.end.observerState.clear();
    this.dragonDefeated = false;
    this.enderChest = new Array(27).fill(null);
    this.repeaterQueue.length = 0;

    if (!saved || typeof saved !== 'object') {
      this._bindDimStore('overworld');
      return;
    }

    if (typeof saved.worldMode === 'string' && saved.worldMode) {
      this.setWorldMode(saved.worldMode);
    }

    this.dragonDefeated = !!saved.dragonDefeated;
    if (Array.isArray(saved.enderChest)) {
      for (let i = 0; i < 27 && i < saved.enderChest.length; i++) {
        this.enderChest[i] = saved.enderChest[i] ? cloneData(saved.enderChest[i]) : null;
      }
    }

    if (saved.dimensions && typeof saved.dimensions === 'object') {
      importDimStore(this._dimStores.overworld, saved.dimensions.overworld);
      importDimStore(this._dimStores.nether, saved.dimensions.nether);
      importDimStore(this._dimStores.end, saved.dimensions.end);
      const targetDim = saved.dimension === 'nether' ? 'nether' : (saved.dimension === 'end' ? 'end' : 'overworld');
      this._bindDimStore(targetDim);
    } else {
      // Legacy v1/v2 save format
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
        } else if (this.dimension === 'end' && typeof this.generator.generateEndChunk === 'function') {
          this.generator.generateEndChunk(chunk);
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

  World.prototype.exportState = World.prototype.exportModifications;
  World.prototype.importState = World.prototype.importModifications;

  MC.World = World;
})(window.MC = window.MC || {});
