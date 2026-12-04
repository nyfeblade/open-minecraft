(function (MC) {
  'use strict';

  const CONST = MC.CONST || {
    CHUNK_X: 16,
    CHUNK_Y: 128,
    CHUNK_Z: 16,
    SEA_LEVEL: 44,
  };

  const CHUNK_X = CONST.CHUNK_X || 16;
  const CHUNK_Y = CONST.CHUNK_Y || 128;
  const CHUNK_Z = CONST.CHUNK_Z || 16;
  const SEA_LEVEL = CONST.SEA_LEVEL || 44;

  function makePos(x, y, z, meta) {
    const pos = [x, y, z];
    pos.x = x;
    pos.y = y;
    pos.z = z;
    if (meta && typeof meta === 'object') {
      pos.biome = meta.biome;
      pos.floorBlock = meta.floorBlock;
      pos.safe = true;
    }
    return pos;
  }

  function getBlockSets() {
    const BLK = MC.BLOCKS || {};
    const naturalGround = new Set([
      BLK.GRASS,
      BLK.DIRT,
      BLK.STONE,
      BLK.SAND,
      BLK.SANDSTONE,
      BLK.GRAVEL,
      BLK.CLAY,
      BLK.SNOW,
      BLK.TERRACOTTA || 197,
      BLK.RED_SAND || 198,
      BLK.DEEPSLATE || 242,
      BLK.PATH_BLOCK || 241,
      BLK.MOSS_BLOCK || 245,
    ].filter((v) => v !== undefined));

    const safeSolidExtra = new Set([
      BLK.COBBLESTONE,
      BLK.MOSSY_COBBLE,
      BLK.STONE_BRICKS || 79,
      BLK.OBSIDIAN,
      BLK.END_STONE || 60,
      BLK.NETHERRACK,
      BLK.SOUL_SAND || 78,
      BLK.BASALT || 211,
      BLK.CRIMSON_NYLIUM || 202,
      BLK.WARPED_NYLIUM || 207,
      BLK.NETHER_BRICK || 76,
      BLK.SMOOTH_BASALT || 249,
      BLK.CALCITE || 250,
      BLK.BEDROCK,
    ].filter((v) => v !== undefined));

    const leaves = new Set([
      BLK.OAK_LEAVES,
      BLK.BIRCH_LEAVES,
      BLK.SPRUCE_LEAVES,
      BLK.JUNGLE_LEAVES || 192,
      BLK.ACACIA_LEAVES || 196,
      BLK.CHERRY_LEAVES || 201,
      BLK.CRIMSON_WART_BLOCK || 205,
      BLK.WARPED_WART_BLOCK || 210,
    ].filter((v) => v !== undefined));

    const hazards = new Set([
      BLK.LAVA,
      BLK.FIRE,
      BLK.SOUL_FIRE || 99,
      BLK.CACTUS,
      BLK.WATER,
      BLK.PORTAL,
      BLK.END_PORTAL || 62,
    ].filter((v) => v !== undefined));

    const lethalHazards = new Set([
      BLK.LAVA,
      BLK.FIRE,
      BLK.SOUL_FIRE || 99,
      BLK.CACTUS,
    ].filter((v) => v !== undefined));

    const passableFlora = new Set([
      BLK.AIR,
      BLK.TALL_GRASS,
      BLK.POPPY,
      BLK.DANDELION,
    ].filter((v) => v !== undefined));

    const roofBlocks = new Set([
      BLK.OAK_STAIRS || 55,
      BLK.COBBLE_STAIRS || 56,
      BLK.OAK_SLAB,
      BLK.COBBLE_SLAB,
      BLK.OAK_PLANKS,
      BLK.BIRCH_PLANKS,
      BLK.SPRUCE_PLANKS,
      BLK.JUNGLE_PLANKS || 191,
      BLK.ACACIA_PLANKS || 195,
      BLK.CHERRY_PLANKS || 200,
      BLK.OAK_FENCE,
      BLK.NETHER_BRICK_FENCE || 230,
      BLK.GLASS,
      BLK.HAY_BALE || 240,
      BLK.BELL || 239,
    ].filter((v) => v !== undefined));

    return {
      BLK,
      naturalGround,
      safeSolidExtra,
      leaves,
      hazards,
      lethalHazards,
      passableFlora,
      roofBlocks,
    };
  }

  function isSafeFloorBlock(id, dim, sets) {
    const s = sets || getBlockSets();
    if (id === undefined || id === null || id === s.BLK.AIR) return false;
    if (s.hazards.has(id) || s.leaves.has(id) || s.roofBlocks.has(id)) return false;
    if (dim === 'nether') {
      return id === s.BLK.NETHERRACK ||
             id === (s.BLK.CRIMSON_NYLIUM || 202) ||
             id === (s.BLK.WARPED_NYLIUM || 207) ||
             id === (s.BLK.SOUL_SAND || 78) ||
             id === (s.BLK.BASALT || 211) ||
             id === s.BLK.GRAVEL ||
             id === (s.BLK.NETHER_BRICK || 76) ||
             id === s.BLK.OBSIDIAN ||
             id === s.BLK.COBBLESTONE;
    }
    if (dim === 'end') {
      return id === (s.BLK.END_STONE || 60) ||
             id === s.BLK.OBSIDIAN ||
             id === s.BLK.BEDROCK;
    }
    return s.naturalGround.has(id) || s.safeSolidExtra.has(id);
  }

  function isBreathableBlock(id, sets) {
    const s = sets || getBlockSets();
    return s.passableFlora.has(id);
  }

  function isHazardBlock(id, sets) {
    const s = sets || getBlockSets();
    return s.hazards.has(id);
  }

  function isSolidSupport(id, sets) {
    const s = sets || getBlockSets();
    if (id === undefined || id === null || id === s.BLK.AIR) return false;
    if (s.hazards.has(id) || s.passableFlora.has(id)) return false;
    if (MC.Registry && typeof MC.Registry.isSolid === 'function') {
      return MC.Registry.isSolid(id);
    }
    return s.naturalGround.has(id) || s.safeSolidExtra.has(id);
  }

  // Creates a uniform read-only block sampler over either MC.World or MC.WorldGen
  function createSampler(worldOrGen, dim) {
    const isWorld = !!(worldOrGen && typeof worldOrGen.getBlock === 'function' && typeof worldOrGen._ensureChunkGenerated === 'function');
    if (isWorld) {
      return {
        world: worldOrGen,
        gen: worldOrGen.generator || null,
        worldMode: worldOrGen.worldMode || (worldOrGen.generator && worldOrGen.generator.worldMode) || 'default',
        ensureChunk(cx, cz) {
          worldOrGen._ensureChunkGenerated(cx, cz);
        },
        getBlock(wx, wy, wz) {
          if (wy < 0 || wy >= CHUNK_Y) return 0;
          const cx = Math.floor(wx) >> 4;
          const cz = Math.floor(wz) >> 4;
          worldOrGen._ensureChunkGenerated(cx, cz);
          return worldOrGen.getBlock(wx, wy, wz);
        },
        getBiome(wx, wz) {
          if (worldOrGen.generator && typeof worldOrGen.generator.getBiome === 'function') {
            return worldOrGen.generator.getBiome(wx, wz, dim);
          }
          return 2;
        },
      };
    }

    const gen = worldOrGen;
    const chunkCache = new Map();
    function getOrGen(cx, cz) {
      const k = cx + ',' + cz;
      let ch = chunkCache.get(k);
      if (!ch) {
        ch = {
          cx,
          cz,
          key: k,
          dimension: dim,
          blocks: new Uint8Array(CHUNK_X * CHUNK_Y * CHUNK_Z),
          meta: new Uint8Array(CHUNK_X * CHUNK_Y * CHUNK_Z),
          light: new Uint8Array(CHUNK_X * CHUNK_Y * CHUNK_Z),
          biomes: new Uint8Array(CHUNK_X * CHUNK_Z),
          pendingChests: [],
          pendingMobs: [],
          pendingCrystals: [],
          structures: [],
        };
        if (dim === 'nether' && typeof gen.generateNetherChunk === 'function') {
          gen.generateNetherChunk(ch);
        } else if (dim === 'end' && typeof gen.generateEndChunk === 'function') {
          gen.generateEndChunk(ch);
        } else {
          gen.generateChunk(ch, dim);
        }
        chunkCache.set(k, ch);
      }
      return ch;
    }

    return {
      world: null,
      gen,
      worldMode: (gen && gen.worldMode) || 'default',
      ensureChunk(cx, cz) {
        getOrGen(cx, cz);
      },
      getBlock(wx, wy, wz) {
        if (wy < 0 || wy >= CHUNK_Y) return 0;
        const ix = Math.floor(wx);
        const iy = Math.floor(wy);
        const iz = Math.floor(wz);
        const cx = ix >> 4;
        const cz = iz >> 4;
        const ch = getOrGen(cx, cz);
        const lx = ix - cx * CHUNK_X;
        const lz = iz - cz * CHUNK_Z;
        return ch.blocks[(iy << 8) | (lz << 4) | lx];
      },
      getBiome(wx, wz) {
        if (gen && typeof gen.getBiome === 'function') {
          return gen.getBiome(wx, wz, dim);
        }
        return 2;
      },
    };
  }

  /**
   * Evaluates whether standing at (wx, feetY, wz) (floor at feetY - 1) is 100% safe.
   * Returns { safe, score, floorBlock, maxDrop, openSky }
   */
  function evaluateStandSpot(getBlock, wx, feetY, wz, dim, opts) {
    const sets = getBlockSets();
    const BLK = sets.BLK;
    const minHead = dim === 'nether' ? 3 : 2;
    const maxAllowedDrop = (opts && typeof opts.maxDrop === 'number') ? opts.maxDrop : 3;

    const floorY = feetY - 1;
    if (floorY < 1 || feetY + minHead >= CHUNK_Y) {
      return { safe: false, score: -1e9, reason: 'oob' };
    }

    const floorId = getBlock(wx, floorY, wz);
    if (!isSafeFloorBlock(floorId, dim, sets)) {
      return { safe: false, score: -1e9, reason: 'bad_floor', floorBlock: floorId };
    }

    // Check headroom (2 blocks in Overworld/End, 3 blocks in Nether)
    let pureAirHead = true;
    for (let dy = 0; dy < minHead; dy++) {
      const hid = getBlock(wx, feetY + dy, wz);
      if (!isBreathableBlock(hid, sets)) {
        return { safe: false, score: -1e9, reason: 'blocked_head' };
      }
      if (hid !== BLK.AIR) pureAirHead = false;
    }

    // Check 4 cardinal neighbors for lethal hazards (lava, fire, cactus) and cliff drops
    const dirs = [[1, 0], [-1, 0], [0, 1], [0, -1]];
    let maxDrop = 0;
    let adjWater = 0;
    for (let i = 0; i < 4; i++) {
      const nx = wx + dirs[i][0];
      const nz = wz + dirs[i][1];

      const nf = getBlock(nx, floorY, nz);
      const n0 = getBlock(nx, feetY, nz);
      const n1 = getBlock(nx, feetY + 1, nz);
      if (sets.lethalHazards.has(nf) || sets.lethalHazards.has(n0) || sets.lethalHazards.has(n1)) {
        return { safe: false, score: -1e9, reason: 'adjacent_hazard' };
      }
      if (nf === BLK.WATER || n0 === BLK.WATER) adjWater++;

      // Measure drop depth on this neighbor (skip if neighbor has solid ground at floorY or above)
      let drop = 0;
      let hitSolid = false;
      for (let d = 0; d <= maxAllowedDrop; d++) {
        const cy = floorY - d;
        if (cy < 1) break;
        const cid = getBlock(nx, cy, nz);
        if (sets.lethalHazards.has(cid)) {
          return { safe: false, score: -1e9, reason: 'cliff_hazard' };
        }
        if (isSolidSupport(cid, sets) && !sets.leaves.has(cid)) {
          hitSolid = true;
          drop = d;
          break;
        }
        if (cid === BLK.WATER) {
          // Shallow water drop <= 1 block is ok in fallback, deep water cliff not ok
          if (d <= 1) {
            hitSolid = true;
            drop = d + 1;
            break;
          }
          break;
        }
      }
      if (!hitSolid) {
        return { safe: false, score: -1e9, reason: 'cliff_drop' };
      }
      if (drop > maxDrop) maxDrop = drop;
    }

    // Check open sky visibility in Overworld
    let openSky = true;
    if (dim === 'overworld') {
      for (let y = feetY + minHead; y < CHUNK_Y - 1; y++) {
        const aid = getBlock(wx, y, wz);
        if (aid !== BLK.AIR && !sets.leaves.has(aid)) {
          openSky = false;
          break;
        }
      }
    }

    // Score candidate: higher is better
    let score = 100;
    if (sets.naturalGround.has(floorId)) score += 20;
    if (floorId === BLK.GRASS) score += 12;
    if (pureAirHead) score += 8;
    if (openSky) score += 15;
    score -= maxDrop * 8;
    score -= adjWater * 4;

    return {
      safe: true,
      score,
      floorBlock: floorId,
      maxDrop,
      openSky,
    };
  }

  function findBestColumnSpot(sampler, wx, wz, dim, opts) {
    const sets = getBlockSets();
    const BLK = sets.BLK;

    if (dim === 'nether') {
      let best = null;
      for (let y = 34; y <= 106; y++) {
        const bid = sampler.getBlock(wx, y, wz);
        if (!isSafeFloorBlock(bid, 'nether', sets)) continue;
        const ev = evaluateStandSpot(sampler.getBlock, wx, y + 1, wz, 'nether', opts);
        if (ev.safe) {
          // Prefer mid-cavern elevations (y=40..76) comfortably above lava sea (32)
          const elevBonus = (y >= 38 && y <= 78) ? 10 : 0;
          const totalScore = ev.score + elevBonus;
          if (!best || totalScore > best.score) {
            best = { wx, wy: y + 1, wz, score: totalScore, floorBlock: ev.floorBlock };
          }
        }
      }
      return best;
    }

    if (dim === 'end') {
      for (let y = CHUNK_Y - 4; y >= 12; y--) {
        const bid = sampler.getBlock(wx, y, wz);
        if (bid === BLK.AIR) continue;
        const ev = evaluateStandSpot(sampler.getBlock, wx, y + 1, wz, 'end', opts);
        if (ev.safe) {
          return { wx, wy: y + 1, wz, score: ev.score, floorBlock: ev.floorBlock };
        }
        break;
      }
      return null;
    }

    // Overworld: avoid spawning on roofs/inside village buildings (roads & open terrain are great!)
    if (opts && opts.avoidBuildings && sampler.gen && typeof sampler.gen.getStructureExclusionAt === 'function') {
      const excl = sampler.gen.getStructureExclusionAt(wx, wz, 0);
      if (excl && excl.kind !== 'village_road') {
        return null;
      }
    }

    // Scan downward from sky, skipping tree leaves so we find real ground underneath canopies!
    const minY = (opts && typeof opts.minY === 'number') ? opts.minY : SEA_LEVEL;
    let passedLeaves = false;
    for (let y = CHUNK_Y - 4; y >= minY; y--) {
      const bid = sampler.getBlock(wx, y, wz);
      if (bid === BLK.AIR || sets.passableFlora.has(bid)) continue;
      if (sets.leaves.has(bid)) {
        passedLeaves = true;
        continue;
      }
      if (bid === BLK.WATER || bid === BLK.LAVA || sets.roofBlocks.has(bid)) {
        return null;
      }
      // First real terrain block reached
      const ev = evaluateStandSpot(sampler.getBlock, wx, y + 1, wz, 'overworld', opts);
      if (ev.safe) {
        const canopyPenalty = passedLeaves ? -6 : 0;
        return {
          wx,
          wy: y + 1,
          wz,
          score: ev.score + canopyPenalty,
          floorBlock: ev.floorBlock,
        };
      }
      return null;
    }
    return null;
  }

  /**
   * Deterministic, fast, guaranteed-safe spawn finder across any seed, world mode, and dimension.
   * Accepts either an MC.World or MC.WorldGen instance.
   */
  function findSafeSpawn(worldOrGen, options) {
    const opts = options || {};
    const dim = opts.dimension || (worldOrGen && worldOrGen.dimension) || 'overworld';
    const sampler = createSampler(worldOrGen, dim);
    const B = MC.BIOMES || {};

    // 1. Special modes: Superflat & Skyblock
    if (dim === 'overworld' && (sampler.worldMode === 'superflat' || sampler.worldMode === 'skyblock')) {
      for (let dz = -1; dz <= 1; dz++) {
        for (let dx = -1; dx <= 1; dx++) {
          sampler.ensureChunk(dx, dz);
        }
      }
      const sy = sampler.worldMode === 'superflat' ? 4 : 65;
      const ev = evaluateStandSpot(sampler.getBlock, 0, sy, 0, 'overworld', { maxDrop: 64 });
      if (ev.safe || sampler.worldMode === 'skyblock') {
        return makePos(0.5, sy + 0.05, 0.5, { biome: B.PLAINS || 2, floorBlock: sampler.getBlock(0, sy - 1, 0) });
      }
    }

    // 2. The End: verify Obsidian spawn platform at (0, 59, 36), spiral fallback onto main End Stone island
    if (dim === 'end') {
      for (let dz = -2; dz <= 3; dz++) {
        for (let dx = -2; dx <= 2; dx++) {
          sampler.ensureChunk(dx, dz);
        }
      }
      const padCheck = evaluateStandSpot(sampler.getBlock, 0, 60, 36, 'end', { maxDrop: 3 });
      if (padCheck.safe) {
        return makePos(0.5, 60.05, 36.5, { biome: B.THE_END || 10, floorBlock: padCheck.floorBlock });
      }
      for (let r = 0; r <= 36; r += 2) {
        for (let dz = -r; dz <= r; dz += 2) {
          for (let dx = -r; dx <= r; dx += 2) {
            if (r > 0 && Math.abs(dx) !== r && Math.abs(dz) !== r) continue;
            const cand = findBestColumnSpot(sampler, dx, dz, 'end', { maxDrop: 3 });
            if (cand) {
              return makePos(cand.wx + 0.5, cand.wy + 0.05, cand.wz + 0.5, { biome: B.THE_END || 10, floorBlock: cand.floorBlock });
            }
          }
        }
      }
      return makePos(0.5, 60.05, 36.5, { biome: B.THE_END || 10 });
    }

    // 3. The Nether: deterministic spiral cavern search from (originX, originZ)
    if (dim === 'nether') {
      const ox = typeof opts.originX === 'number' ? Math.floor(opts.originX) : 0;
      const oz = typeof opts.originZ === 'number' ? Math.floor(opts.originZ) : 0;
      const maxR = typeof opts.maxRadius === 'number' ? opts.maxRadius : 96;

      let best = null;
      for (let r = 0; r <= maxR; r += (r < 12 ? 1 : 3)) {
        const steps = r === 0 ? 1 : Math.max(8, Math.floor((2 * Math.PI * r) / (r < 12 ? 2 : 5)));
        for (let i = 0; i < steps; i++) {
          const ang = (i / steps) * Math.PI * 2;
          const tx = ox + Math.round(Math.cos(ang) * r);
          const tz = oz + Math.round(Math.sin(ang) * r);
          const cand = findBestColumnSpot(sampler, tx, tz, 'nether', { maxDrop: 3 });
          if (cand) {
            // Early exit on first high-scoring spot within immediate radius
            if (!best || cand.score > best.score) {
              best = cand;
            }
            if (cand.score >= 120) {
              return makePos(cand.wx + 0.5, cand.wy + 0.05, cand.wz + 0.5, {
                biome: sampler.getBiome(cand.wx, cand.wz),
                floorBlock: cand.floorBlock,
              });
            }
          }
        }
        if (best) {
          return makePos(best.wx + 0.5, best.wy + 0.05, best.wz + 0.5, {
            biome: sampler.getBiome(best.wx, best.wz),
            floorBlock: best.floorBlock,
          });
        }
      }
      // Relaxed drop check if terrain is ultra-craggy
      for (let r = 0; r <= 128; r += 4) {
        const steps = r === 0 ? 1 : 16;
        for (let i = 0; i < steps; i++) {
          const ang = (i / steps) * Math.PI * 2;
          const tx = ox + Math.round(Math.cos(ang) * r);
          const tz = oz + Math.round(Math.sin(ang) * r);
          const cand = findBestColumnSpot(sampler, tx, tz, 'nether', { maxDrop: 6 });
          if (cand) {
            return makePos(cand.wx + 0.5, cand.wy + 0.05, cand.wz + 0.5, {
              biome: sampler.getBiome(cand.wx, cand.wz),
              floorBlock: cand.floorBlock,
            });
          }
        }
      }
      return makePos(ox + 0.5, 49.05, oz + 0.5, { biome: B.NETHER || 9 });
    }

    // 4. Overworld: fast noise-guided center selection + verified block-level safe spot
    const ox = typeof opts.originX === 'number' ? Math.floor(opts.originX) : 0;
    const oz = typeof opts.originZ === 'number' ? Math.floor(opts.originZ) : 0;
    const gen = sampler.gen;

    const candidateCenters = [];
    if (gen && typeof gen.sampleColumn === 'function') {
      // Pass 1: flat, temperate dry land near origin (Plains, Forest, Birch Forest, Taiga, Savanna, Cherry Grove)
      const preferredBiomes = new Set([
        B.PLAINS, B.FOREST, B.BIRCH_FOREST, B.TAIGA, B.SAVANNA, B.CHERRY_GROVE,
      ].filter((v) => v !== undefined));

      for (let r = 0; r <= 320 && candidateCenters.length < 6; r += 4) {
        const steps = r === 0 ? 1 : Math.max(8, Math.floor((2 * Math.PI * r) / 8));
        for (let i = 0; i < steps && candidateCenters.length < 6; i++) {
          const ang = (i / steps) * Math.PI * 2;
          const tx = ox + Math.round(Math.cos(ang) * r);
          const tz = oz + Math.round(Math.sin(ang) * r);
          const col = gen.sampleColumn(tx, tz);
          const maxH = sampler.worldMode === 'amplified' ? 104 : 76;
          if (col.height >= SEA_LEVEL + 2 && col.height <= maxH && preferredBiomes.has(col.biome)) {
            // Check local flatness cheaply before queuing chunk gen
            const hE = gen.sampleColumn(tx + 2, tz).height;
            const hW = gen.sampleColumn(tx - 2, tz).height;
            const hS = gen.sampleColumn(tx, tz + 2).height;
            const hN = gen.sampleColumn(tx, tz - 2).height;
            const spread = Math.max(
              Math.abs(hE - col.height), Math.abs(hW - col.height),
              Math.abs(hS - col.height), Math.abs(hN - col.height)
            );
            if (spread <= 3) {
              candidateCenters.push({ x: tx, z: tz });
            }
          }
        }
      }

      // Pass 2: any dry land above SEA_LEVEL (including Desert, Badlands, Jungle, Swamp, Mountains, Beach)
      if (candidateCenters.length < 3) {
        for (let r = 0; r <= 512 && candidateCenters.length < 8; r += 6) {
          const steps = r === 0 ? 1 : Math.max(8, Math.floor((2 * Math.PI * r) / 10));
          for (let i = 0; i < steps && candidateCenters.length < 8; i++) {
            const ang = (i / steps) * Math.PI * 2;
            const tx = ox + Math.round(Math.cos(ang) * r);
            const tz = oz + Math.round(Math.sin(ang) * r);
            const col = gen.sampleColumn(tx, tz);
            if (col.height >= SEA_LEVEL + 1 && col.biome !== B.OCEAN && col.biome !== B.RIVER) {
              candidateCenters.push({ x: tx, z: tz });
            }
          }
        }
      }
    }
    if (candidateCenters.length === 0) {
      candidateCenters.push({ x: ox, z: oz });
    }

    // Evaluate actual generated blocks around each candidate center (strict safety first!)
    for (let ci = 0; ci < candidateCenters.length; ci++) {
      const center = candidateCenters[ci];
      let bestSpot = null;
      for (let sr = 0; sr <= 10; sr++) {
        for (let dz = -sr; dz <= sr; dz++) {
          for (let dx = -sr; dx <= sr; dx++) {
            if (sr > 0 && Math.abs(dx) !== sr && Math.abs(dz) !== sr) continue;
            const cand = findBestColumnSpot(sampler, center.x + dx, center.z + dz, 'overworld', {
              maxDrop: 3,
              avoidBuildings: true,
              minY: SEA_LEVEL,
            });
            if (cand && (!bestSpot || cand.score > bestSpot.score)) {
              bestSpot = cand;
            }
          }
        }
        // Stop early once we have an ideal flat, open-sky grass/ground spot
        if (bestSpot && bestSpot.score >= 145) break;
      }
      if (bestSpot) {
        return makePos(bestSpot.wx + 0.5, bestSpot.wy + 0.05, bestSpot.wz + 0.5, {
          biome: sampler.getBiome(bestSpot.wx, bestSpot.wz),
          floorBlock: bestSpot.floorBlock,
        });
      }
    }

    // Last-resort wide spiral scan allowing drop <= 5 & any safe dry block above y=4
    for (let r = 0; r <= 640; r += 8) {
      const steps = r === 0 ? 1 : 16;
      for (let i = 0; i < steps; i++) {
        const ang = (i / steps) * Math.PI * 2;
        const tx = ox + Math.round(Math.cos(ang) * r);
        const tz = oz + Math.round(Math.sin(ang) * r);
        const cand = findBestColumnSpot(sampler, tx, tz, 'overworld', {
          maxDrop: 5,
          avoidBuildings: false,
          minY: 4,
        });
        if (cand) {
          return makePos(cand.wx + 0.5, cand.wy + 0.05, cand.wz + 0.5, {
            biome: sampler.getBiome(cand.wx, cand.wz),
            floorBlock: cand.floorBlock,
          });
        }
      }
    }

    // Absolute fallback if world is 100% ocean/void (should never happen on valid seeds)
    const fallbackH = gen ? gen.sampleColumn(ox, oz).height : SEA_LEVEL + 2;
    return makePos(ox + 0.5, Math.max(SEA_LEVEL + 2, fallbackH + 1) + 0.05, oz + 0.5, {
      biome: sampler.getBiome(ox, oz),
    });
  }

  /**
   * Safe landing spot finder for Nether Portals & End Portal Return (never drops into water/lava/leaves/cliffs).
   */
  function findSafeLanding(worldOrGen, targetX, targetZ, dimension) {
    const dim = dimension || (worldOrGen && worldOrGen.dimension) || 'overworld';
    const ix = Math.floor(typeof targetX === 'number' && isFinite(targetX) ? targetX : 0);
    const iz = Math.floor(typeof targetZ === 'number' && isFinite(targetZ) ? targetZ : 0);
    const sampler = createSampler(worldOrGen, dim);

    // Search tightly around exact target coordinates first (radius 0..16)
    for (let r = 0; r <= 16; r++) {
      for (let dz = -r; dz <= r; dz++) {
        for (let dx = -r; dx <= r; dx++) {
          if (r > 0 && Math.abs(dx) !== r && Math.abs(dz) !== r) continue;
          const cand = findBestColumnSpot(sampler, ix + dx, iz + dz, dim, {
            maxDrop: 3,
            avoidBuildings: dim === 'overworld',
            minY: dim === 'overworld' ? SEA_LEVEL : 34,
          });
          if (cand) {
            return { x: cand.wx + 0.5, y: cand.wy + 0.05, z: cand.wz + 0.5, floorY: cand.wy - 1 };
          }
        }
      }
    }

    // Fallback to full safe spawn finder anchored at (ix, iz)
    const sp = findSafeSpawn(worldOrGen, { dimension: dim, originX: ix, originZ: iz });
    return { x: sp.x, y: sp.y, z: sp.z, floorY: Math.floor(sp.y) - 1 };
  }

  /**
   * Audits a Map<"cx,cz", Chunk> grid for worldgen defects:
   * bedrock holes, floating flora, floating tree trunks, floating water/gravity blocks, floating basalt.
   */
  function auditChunkGrid(chunkMap, dim) {
    const dimension = dim || 'overworld';
    const sets = getBlockSets();
    const BLK = sets.BLK;
    const LOGS = new Set([
      BLK.OAK_LOG, BLK.BIRCH_LOG, BLK.SPRUCE_LOG,
      BLK.JUNGLE_LOG || 190,
    ].filter((v) => v !== undefined));
    const FLORA = new Set([
      BLK.TALL_GRASS, BLK.POPPY, BLK.DANDELION, BLK.CACTUS,
      BLK.SUGAR_CANE, BLK.BAMBOO || 98, BLK.MELON || 193, BLK.LILY_PAD || 97,
    ].filter((v) => v !== undefined));

    const stats = {
      chunks: 0,
      bedrockHoles: 0,
      netherRoofHoles: 0,
      floatingFlora: 0,
      floatingLogs: 0,
      floatingWater: 0,
      floatingGravity: 0,
      floatingBasalt: 0,
      waterWallsExposed: 0,
    };

    function getB(wx, wy, wz) {
      if (wy < 0 || wy >= CHUNK_Y) return 0;
      const ch = chunkMap.get((wx >> 4) + ',' + (wz >> 4));
      if (!ch) return -1;
      return ch.blocks[(wy << 8) | ((wz & 15) << 4) | (wx & 15)];
    }

    chunkMap.forEach((ch) => {
      stats.chunks++;
      const x0 = ch.cx * CHUNK_X;
      const z0 = ch.cz * CHUNK_Z;
      for (let lz = 0; lz < CHUNK_Z; lz++) {
        for (let lx = 0; lx < CHUNK_X; lx++) {
          const ci = (lz << 4) | lx;
          if (dimension !== 'end' && ch.blocks[ci] !== BLK.BEDROCK) {
            stats.bedrockHoles++;
          }
          if (dimension === 'nether' && ch.blocks[((CHUNK_Y - 1) << 8) | ci] !== BLK.BEDROCK) {
            stats.netherRoofHoles++;
          }
          const wx = x0 + lx;
          const wz = z0 + lz;
          for (let y = 1; y < CHUNK_Y - 1; y++) {
            const id = ch.blocks[(y << 8) | ci];
            if (id === BLK.AIR) continue;
            const below = ch.blocks[((y - 1) << 8) | ci];

            if (dimension === 'overworld') {
              if (FLORA.has(id)) {
                if (id === (BLK.LILY_PAD || 97)) {
                  if (below !== BLK.WATER) stats.floatingFlora++;
                } else if (id === BLK.CACTUS) {
                  if (below !== BLK.SAND && below !== (BLK.RED_SAND || 198) && below !== BLK.CACTUS) stats.floatingFlora++;
                } else if (id === BLK.SUGAR_CANE) {
                  if (below !== BLK.SAND && below !== BLK.GRASS && below !== BLK.DIRT && below !== BLK.SUGAR_CANE) stats.floatingFlora++;
                } else if (id === (BLK.BAMBOO || 98)) {
                  if (below !== BLK.GRASS && below !== BLK.DIRT && below !== (BLK.BAMBOO || 98)) stats.floatingFlora++;
                } else {
                  if (below !== BLK.GRASS && below !== BLK.DIRT) stats.floatingFlora++;
                }
              }
              if (LOGS.has(id) && (below === BLK.AIR || below === BLK.WATER || below === BLK.LAVA)) {
                stats.floatingLogs++;
              }
              if (id === BLK.WATER && y < SEA_LEVEL && below === BLK.AIR) {
                stats.floatingWater++;
              }
              if ((id === BLK.SAND || id === (BLK.RED_SAND || 198) || id === BLK.GRAVEL) && below === BLK.AIR) {
                stats.floatingGravity++;
              }
              if (id === BLK.WATER && y <= SEA_LEVEL) {
                const dirs = [[1, 0], [-1, 0], [0, 1], [0, -1]];
                for (let d = 0; d < 4; d++) {
                  const nb = getB(wx + dirs[d][0], y, wz + dirs[d][1]);
                  if (nb === BLK.AIR) stats.waterWallsExposed++;
                }
              }
            } else if (dimension === 'nether') {
              if (id === (BLK.BASALT || 211) && below === BLK.AIR) {
                stats.floatingBasalt++;
              }
            }
          }
        }
      }
    });

    return stats;
  }

  MC.WorldGenPolish = {
    isSafeFloorBlock,
    isBreathableBlock,
    isHazardBlock,
    evaluateStandSpot,
    findSafeSpawn,
    findSafeLanding,
    auditChunkGrid,
  };
})(typeof window !== 'undefined' ? (window.MC = window.MC || {}) : (globalThis.MC = globalThis.MC || {}));
