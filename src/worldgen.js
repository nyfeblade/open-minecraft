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

  function getBiomes() {
    const B = MC.BIOMES || {};
    return {
      OCEAN: B.OCEAN !== undefined ? B.OCEAN : 0,
      BEACH: B.BEACH !== undefined ? B.BEACH : 1,
      PLAINS: B.PLAINS !== undefined ? B.PLAINS : 2,
      FOREST: B.FOREST !== undefined ? B.FOREST : 3,
      BIRCH_FOREST: B.BIRCH_FOREST !== undefined ? B.BIRCH_FOREST : 4,
      TAIGA: B.TAIGA !== undefined ? B.TAIGA : 5,
      DESERT: B.DESERT !== undefined ? B.DESERT : 6,
      MOUNTAINS: B.MOUNTAINS !== undefined ? B.MOUNTAINS : 7,
      RIVER: B.RIVER !== undefined ? B.RIVER : 8,
      NETHER: B.NETHER !== undefined ? B.NETHER : 9,
      THE_END: B.THE_END !== undefined ? B.THE_END : 10,
      JUNGLE: B.JUNGLE !== undefined ? B.JUNGLE : 11,
      SWAMP: B.SWAMP !== undefined ? B.SWAMP : 12,
      SAVANNA: B.SAVANNA !== undefined ? B.SAVANNA : 13,
      BADLANDS: B.BADLANDS !== undefined ? B.BADLANDS : 14,
      CHERRY_GROVE: B.CHERRY_GROVE !== undefined ? B.CHERRY_GROVE : 15,
      CRIMSON_FOREST: B.CRIMSON_FOREST !== undefined ? B.CRIMSON_FOREST : 16,
      WARPED_FOREST: B.WARPED_FOREST !== undefined ? B.WARPED_FOREST : 17,
      SOUL_SAND_VALLEY: B.SOUL_SAND_VALLEY !== undefined ? B.SOUL_SAND_VALLEY : 18,
    };
  }

  function getW2Blocks() {
    const BLK = MC.BLOCKS || {};
    return {
      BREWING_STAND: BLK.BREWING_STAND || 75,
      NETHER_BRICK: BLK.NETHER_BRICK || 76,
      NETHER_WART: BLK.NETHER_WART || 77,
      SOUL_SAND: BLK.SOUL_SAND || 78,
      STONE_BRICKS: BLK.STONE_BRICKS || 79,
      IRON_BARS: BLK.IRON_BARS || 80,
      LANTERN: BLK.LANTERN || 91,
      LILY_PAD: BLK.LILY_PAD || 97,
      BAMBOO: BLK.BAMBOO || 98,
      SOUL_FIRE: BLK.SOUL_FIRE || 99,
      JUNGLE_LOG: BLK.JUNGLE_LOG || 190,
      JUNGLE_PLANKS: BLK.JUNGLE_PLANKS || 191,
      JUNGLE_LEAVES: BLK.JUNGLE_LEAVES || 192,
      MELON: BLK.MELON || 193,
      ACACIA_LOG: BLK.ACACIA_LOG || 194,
      ACACIA_PLANKS: BLK.ACACIA_PLANKS || 195,
      ACACIA_LEAVES: BLK.ACACIA_LEAVES || 196,
      TERRACOTTA: BLK.TERRACOTTA || 197,
      RED_SAND: BLK.RED_SAND || 198,
      CHERRY_LOG: BLK.CHERRY_LOG || 199,
      CHERRY_PLANKS: BLK.CHERRY_PLANKS || 200,
      CHERRY_LEAVES: BLK.CHERRY_LEAVES || 201,
      CRIMSON_NYLIUM: BLK.CRIMSON_NYLIUM || 202,
      CRIMSON_STEM: BLK.CRIMSON_STEM || 203,
      CRIMSON_PLANKS: BLK.CRIMSON_PLANKS || 204,
      CRIMSON_WART_BLOCK: BLK.CRIMSON_WART_BLOCK || 205,
      SHROOMLIGHT: BLK.SHROOMLIGHT || 206,
      WARPED_NYLIUM: BLK.WARPED_NYLIUM || 207,
      WARPED_STEM: BLK.WARPED_STEM || 208,
      WARPED_PLANKS: BLK.WARPED_PLANKS || 209,
      WARPED_WART_BLOCK: BLK.WARPED_WART_BLOCK || 210,
      BASALT: BLK.BASALT || 211,
      NETHER_BRICK_FENCE: BLK.NETHER_BRICK_FENCE || 230,
      END_PORTAL_FRAME: BLK.END_PORTAL_FRAME || 61,
      BOOKSHELF: BLK.BOOKSHELF || 57,
      OAK_STAIRS: BLK.OAK_STAIRS || 55,
      COBBLE_STAIRS: BLK.COBBLE_STAIRS || 56,
    };
  }

  // Badlands canyon/plateau terracotta strata (meta 0..7 repeating Y-band palette)
  const BADLANDS_STRATA = [1, 1, 0, 2, 0, 3, 1, 5, 6, 4, 0, 7, 2, 1, 0, 4];

  function detHash2(ix, iz, seed, salt) {
    let h = Math.imul(ix | 0, 374761393) ^ Math.imul(iz | 0, 668265263) ^ Math.imul(((seed | 0) + (salt | 0)) | 0, 2147483647);
    h = Math.imul(h ^ (h >>> 13), 1274126177);
    return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
  }

  function detRng(seed) {
    let a = (seed | 0) >>> 0;
    return function () {
      a = (a + 0x6d2b79f5) | 0;
      let t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  function smoothstep(e0, e1, x) {
    const t = Math.max(0, Math.min(1, (x - e0) / (e1 - e0)));
    return t * t * (3 - 2 * t);
  }

  function lerp(a, b, t) {
    return a + (b - a) * t;
  }

  function normalizeSeed(seed) {
    if (MC.Noise && typeof MC.Noise.stringToSeed === 'function') {
      return MC.Noise.stringToSeed(seed);
    }
    if (typeof seed === 'number' && isFinite(seed)) return (seed | 0) || 1337;
    if (typeof seed === 'string' && seed.length > 0) {
      let h = 2166136261;
      for (let i = 0; i < seed.length; i++) {
        h ^= seed.charCodeAt(i);
        h = Math.imul(h, 16777619);
      }
      return (h | 0) || 1337;
    }
    return 1337;
  }

  const FALLBACK_GRAD3 = [
    [1, 1, 0], [-1, 1, 0], [1, -1, 0], [-1, -1, 0],
    [1, 0, 1], [-1, 0, 1], [1, 0, -1], [-1, 0, -1],
    [0, 1, 1], [0, -1, 1], [0, 1, -1], [0, -1, -1],
    [1, 1, 0], [-1, 1, 0], [0, -1, 1], [0, -1, -1],
  ];

  function createFallbackPerlin(seed) {
    const p = new Uint8Array(256);
    for (let i = 0; i < 256; i++) p[i] = i;
    let s = (seed | 0) ^ 0x9e3779b9;
    for (let i = 255; i > 0; i--) {
      s = Math.imul(s ^ (s >>> 15), 0x85ebca6b);
      s = Math.imul(s ^ (s >>> 13), 0xc2b2ae35);
      s = (s ^ (s >>> 16)) >>> 0;
      const j = s % (i + 1);
      const tmp = p[i];
      p[i] = p[j];
      p[j] = tmp;
    }
    const perm = new Uint8Array(512);
    const perm12 = new Uint8Array(512);
    for (let i = 0; i < 512; i++) {
      perm[i] = p[i & 255];
      perm12[i] = perm[i] & 15;
    }
    const fade = (t) => t * t * t * (t * (t * 6 - 15) + 10);
    const g2 = (h, x, y) => FALLBACK_GRAD3[h][0] * x + FALLBACK_GRAD3[h][1] * y;
    const g3 = (h, x, y, z) => FALLBACK_GRAD3[h][0] * x + FALLBACK_GRAD3[h][1] * y + FALLBACK_GRAD3[h][2] * z;

    function noise2(x, y) {
      const xi = Math.floor(x);
      const yi = Math.floor(y);
      const xf = x - xi;
      const yf = y - yi;
      const u = fade(xf);
      const v = fade(yf);
      const X = xi & 255;
      const Y = yi & 255;
      const aa = perm12[perm[X] + Y];
      const ab = perm12[perm[X] + Y + 1];
      const ba = perm12[perm[X + 1] + Y];
      const bb = perm12[perm[X + 1] + Y + 1];
      return lerp(
        lerp(g2(aa, xf, yf), g2(ba, xf - 1, yf), u),
        lerp(g2(ab, xf, yf - 1), g2(bb, xf - 1, yf - 1), u),
        v
      );
    }

    function noise3(x, y, z) {
      const xi = Math.floor(x);
      const yi = Math.floor(y);
      const zi = Math.floor(z);
      const xf = x - xi;
      const yf = y - yi;
      const zf = z - zi;
      const u = fade(xf);
      const v = fade(yf);
      const w = fade(zf);
      const X = xi & 255;
      const Y = yi & 255;
      const Z = zi & 255;
      const a = perm[X] + Y;
      const aa = perm[a] + Z;
      const ab = perm[a + 1] + Z;
      const b = perm[X + 1] + Y;
      const ba = perm[b] + Z;
      const bb = perm[b + 1] + Z;
      const x00 = lerp(g3(perm12[aa], xf, yf, zf), g3(perm12[ba], xf - 1, yf, zf), u);
      const x10 = lerp(g3(perm12[ab], xf, yf - 1, zf), g3(perm12[bb], xf - 1, yf - 1, zf), u);
      const x01 = lerp(g3(perm12[aa + 1], xf, yf, zf - 1), g3(perm12[ba + 1], xf - 1, yf, zf - 1), u);
      const x11 = lerp(g3(perm12[ab + 1], xf, yf - 1, zf - 1), g3(perm12[bb + 1], xf - 1, yf - 1, zf - 1), u);
      return lerp(lerp(x00, x10, v), lerp(x01, x11, v), w);
    }

    return { noise2, noise3 };
  }

  function pickFn(obj, names) {
    if (!obj) return null;
    for (let i = 0; i < names.length; i++) {
      if (typeof obj[names[i]] === 'function') return obj[names[i]].bind(obj);
    }
    return null;
  }

  function extractNoiseSource(ns, subNames, fallback) {
    if (ns) {
      for (let i = 0; i < subNames.length; i++) {
        const sub = ns[subNames[i]];
        if (sub && typeof sub === 'object') {
          const n2 = pickFn(sub, ['noise2', 'noise2D', 'sample2', 'eval2']);
          const n3 = pickFn(sub, ['noise3', 'noise3D', 'sample3', 'eval3']);
          const f2 = pickFn(sub, ['fbm2', 'fbm2D']);
          const r2 = pickFn(sub, ['ridged2', 'ridged2D']);
          if (n2 || n3 || f2) return { noise2: n2, noise3: n3, fbm2: f2, ridged2: r2 };
        }
      }
      const n2 = pickFn(ns, ['noise2', 'noise2D', 'sample2', 'eval2']);
      const n3 = pickFn(ns, ['noise3', 'noise3D', 'sample3', 'eval3']);
      const f2 = pickFn(ns, ['fbm2', 'fbm2D']);
      const r2 = pickFn(ns, ['ridged2', 'ridged2D']);
      if (n2 || n3 || f2) return { noise2: n2, noise3: n3, fbm2: f2, ridged2: r2 };
    }
    return fallback;
  }

  function wrapNoiseSet(seed, existingRaw) {
    if (existingRaw && typeof existingRaw === 'object' &&
        typeof existingRaw.caveAN3 === 'function' &&
        typeof existingRaw.hash2 === 'function' &&
        typeof existingRaw.hash3 === 'function') {
      return existingRaw;
    }

    const raw = (existingRaw && typeof existingRaw === 'object')
      ? existingRaw
      : ((MC.Noise && typeof MC.Noise.createNoiseSet === 'function')
        ? MC.Noise.createNoiseSet(seed)
        : (MC.Noise && typeof MC.Noise.createNoise === 'function' ? MC.Noise.createNoise(seed) : null));

    let fallback = null;
    function getFallback() {
      if (!fallback) fallback = createFallbackPerlin(seed);
      return fallback;
    }

    const base = extractNoiseSource(raw, ['detail', 'terrain', 'base', 'continentalness', 'continent', 'elevation'], null);
    const baseNoise2 = (base && base.noise2) || ((x, y) => getFallback().noise2(x, y));
    const baseNoise3 = (base && base.noise3) || ((x, y, z) => getFallback().noise3(x, y, z));

    function makeFbm2(n2Fn, providedFbm2) {
      if (providedFbm2) return providedFbm2;
      return function fbm2(x, y, octaves) {
        let sum = 0;
        let amp = 0.5;
        let freq = 1.0;
        let norm = 0;
        for (let i = 0; i < octaves; i++) {
          sum += n2Fn(x * freq, y * freq) * amp;
          norm += amp;
          amp *= 0.5;
          freq *= 2.03;
        }
        return sum / norm;
      };
    }

    function makeRidged2(n2Fn, providedRidged2) {
      if (providedRidged2) return providedRidged2;
      return function ridged2(x, y, octaves) {
        let sum = 0;
        let amp = 0.5;
        let freq = 1.0;
        let norm = 0;
        for (let i = 0; i < octaves; i++) {
          const v = 1.0 - Math.abs(n2Fn(x * freq, y * freq));
          sum += v * v * amp;
          norm += amp;
          amp *= 0.5;
          freq *= 2.05;
        }
        return sum / norm;
      };
    }

    const contSrc = extractNoiseSource(raw, ['continentalness', 'continent', 'continental'], null);
    const tempSrc = extractNoiseSource(raw, ['temperature', 'temp'], null);
    const humidSrc = extractNoiseSource(raw, ['humidity', 'moisture', 'humid'], null);
    const mtnSrc = extractNoiseSource(raw, ['peaksValleys', 'erosion', 'mountain', 'mountains', 'peaks', 'ridges', 'weirdness'], null);
    const caveASrc = extractNoiseSource(raw, ['caves', 'caveA', 'cave1', 'cave'], null);
    const caveBSrc = extractNoiseSource(raw, ['cavesSecondary', 'caveB', 'cave2', 'caves2'], null);

    const contN2 = (contSrc && contSrc.noise2) || baseNoise2;
    const tempN2 = (tempSrc && tempSrc.noise2) || baseNoise2;
    const humidN2 = (humidSrc && humidSrc.noise2) || baseNoise2;
    const mtnN2 = (mtnSrc && mtnSrc.noise2) || baseNoise2;
    const caveAN3 = (caveASrc && caveASrc.noise3) || baseNoise3;
    const caveBN3 = (caveBSrc && caveBSrc.noise3) || baseNoise3;

    const extHash2 = pickFn(raw, ['hash2', 'hash2D']) || (MC.Noise && typeof MC.Noise.hash2D === 'function' ? MC.Noise.hash2D : null);
    const extHash3 = pickFn(raw, ['hash3', 'hash3D']) || (MC.Noise && typeof MC.Noise.hash3D === 'function' ? MC.Noise.hash3D : null);

    function hash2(ix, iz, salt) {
      if (extHash2) return extHash2(ix, iz, (seed + (salt | 0)) | 0);
      let h = Math.imul(ix | 0, 374761393) ^ Math.imul(iz | 0, 668265263) ^ Math.imul((seed + (salt | 0)) | 0, 2147483647);
      h = Math.imul(h ^ (h >>> 13), 1274126177);
      return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
    }

    function hash3(ix, iy, iz, salt) {
      if (extHash3) return extHash3(ix, iy, iz, (seed + (salt | 0)) | 0);
      let h = Math.imul(ix | 0, 374761393) ^ Math.imul(iy | 0, 1442695041) ^ Math.imul(iz | 0, 668265263) ^ Math.imul((seed + (salt | 0)) | 0, 2147483647);
      h = Math.imul(h ^ (h >>> 13), 1274126177);
      return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
    }

    return {
      raw,
      noise2: baseNoise2,
      noise3: baseNoise3,
      contFbm2: makeFbm2(contN2, contSrc && contSrc.fbm2),
      tempFbm2: makeFbm2(tempN2, tempSrc && tempSrc.fbm2),
      humidFbm2: makeFbm2(humidN2, humidSrc && humidSrc.fbm2),
      mtnFbm2: makeFbm2(mtnN2, mtnSrc && mtnSrc.fbm2),
      mtnRidged2: makeRidged2(mtnN2, mtnSrc && mtnSrc.ridged2),
      detailFbm2: makeFbm2(baseNoise2, base && base.fbm2),
      caveAN3,
      caveBN3,
      hash2,
      hash3,
    };
  }

  function normalizeWorldMode(mode) {
    let raw = mode;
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

  function WorldGen(seed, worldMode) {
    this.seed = normalizeSeed(seed);
    this.worldMode = normalizeWorldMode(worldMode);
    this.noise = wrapNoiseSet(this.seed);
    this._guaranteedVillageChunk = null;
  }

  WorldGen.create = function (seed, worldMode) {
    return new WorldGen(seed, worldMode);
  };

  WorldGen.createGenerator = function (seed, worldMode) {
    return new WorldGen(seed, worldMode);
  };

  WorldGen.prototype.setWorldMode = function (mode) {
    this.worldMode = normalizeWorldMode(mode);
    this._guaranteedVillageChunk = null;
    return this.worldMode;
  };

  WorldGen.prototype.getWorldMode = function () {
    return this.worldMode || 'default';
  };

  WorldGen.prototype.sampleColumn = function (wx, wz) {
    const n = this.noise;
    const B = getBiomes();

    // Slight positive bias on continentalness (~68% land, ~32% oceans) so spawn & exploration feel rich
    const cont = n.contFbm2(wx * 0.0019 + 17.3, wz * 0.0019 - 41.7, 4) + 0.14;
    const temp = n.tempFbm2(wx * 0.0017 - 120.4, wz * 0.0017 + 88.1, 3);
    const humid = n.humidFbm2(wx * 0.0019 + 210.9, wz * 0.0019 + 153.2, 3);
    const biomeVar = n.noise2(wx * 0.0022 + 731.4, wz * 0.0022 - 519.8);

    // Domain-warped winding rivers
    const warpX = n.noise2(wx * 0.0034 + 31.1, wz * 0.0034 - 19.7) * 44.0;
    const warpZ = n.noise2(wx * 0.0034 - 73.4, wz * 0.0034 + 54.2) * 44.0;
    const riverRaw = Math.abs(n.noise2((wx + warpX) * 0.0023 + 305.5, (wz + warpZ) * 0.0023 - 190.2));
    const riverMask = 1.0 - smoothstep(0.0, 0.058, riverRaw);

    // Mountain uplift regions and sharp ridged peaks
    const mtnBase = n.mtnFbm2(wx * 0.0024 - 405.1, wz * 0.0024 + 311.8, 3) + Math.max(0, cont) * 0.22;
    const mtnRegion = smoothstep(0.20, 0.54, mtnBase);
    const mtnRidge = n.mtnRidged2(wx * 0.0066 + 512.0, wz * 0.0066 - 224.0, 4);

    // Rolling hills and micro detail
    const hills = n.detailFbm2(wx * 0.0074 - 88.2, wz * 0.0074 + 64.9, 4);
    const detail = n.noise2(wx * 0.028 + 14.2, wz * 0.028 - 9.1);

    const landMask = smoothstep(-0.22, -0.02, cont);
    const desertFactor = smoothstep(0.14, 0.32, temp) * (1.0 - smoothstep(-0.04, 0.16, humid));

    // Smooth Badlands & Swamp terrain shapers
    const badlandsCore = smoothstep(0.18, 0.30, temp) * (1.0 - smoothstep(-0.14, 0.02, humid));
    const badlandsAlt = smoothstep(0.14, 0.24, temp) * (1.0 - smoothstep(-0.06, 0.06, humid)) * smoothstep(0.08, 0.26, biomeVar);
    const badlandsFactor = Math.max(badlandsCore, badlandsAlt) * (1.0 - smoothstep(0.45, 0.72, mtnRegion));

    const swampFactor =
      smoothstep(0.10, 0.22, humid) *
      smoothstep(-0.18, -0.04, temp) *
      (1.0 - smoothstep(0.16, 0.28, temp)) *
      (1.0 - smoothstep(0.14, 0.32, mtnRegion)) *
      (1.0 - smoothstep(0.18, 0.42, cont)) *
      smoothstep(0.18, 0.42, landMask);

    // Ocean floor elevation
    const oceanY = SEA_LEVEL - 16.0 + (cont + 0.45) * 20.0 + hills * 4.5 + detail * 1.2;

    // Land elevation: smooth coastal ramp + rolling biome hills + dramatic snow-capped mountains
    const inlandLift = smoothstep(-0.04, 0.55, cont) * 12.0;
    const hillAmp = lerp(8.5, 4.6, desertFactor);
    const duneDetail = desertFactor * Math.abs(detail) * 1.6;
    const mtnLift = mtnRegion * (16.0 + mtnRidge * mtnRidge * 54.0);
    let landY = SEA_LEVEL + 2.0 + inlandLift + hills * hillAmp + detail * 1.8 + duneDetail + mtnLift;

    // Badlands stratified canyon floors + sheer flat-topped mesa plateaus
    if (badlandsFactor > 0.01) {
      const mesaNoise = n.detailFbm2(wx * 0.011 + 412.0, wz * 0.011 - 287.0, 3);
      const mesaLow = SEA_LEVEL + 2.5 + detail * 1.3;
      const mesaLift = smoothstep(0.02, 0.16, mesaNoise) * 16.0 + smoothstep(0.26, 0.40, mesaNoise) * 10.0;
      landY = lerp(landY, mesaLow + mesaLift, badlandsFactor);
    }

    // Swamp flat lowlands with shallow water pools around SEA_LEVEL
    if (swampFactor > 0.01) {
      const swampY = SEA_LEVEL + 0.6 + hills * 2.6 + detail * 1.1;
      landY = lerp(landY, swampY, swampFactor * 0.88);
    }

    let rawH = lerp(oceanY, landY, landMask);

    // Carve smooth winding river valleys inland (dampened inside tall mountain cores)
    const riverStrength = riverMask * smoothstep(0.15, 0.45, landMask) * (1.0 - smoothstep(0.55, 0.85, mtnRegion));
    if (riverStrength > 0.001) {
      const riverBed = SEA_LEVEL - 4.5 + detail * 1.3;
      rawH = lerp(rawH, riverBed, riverStrength * 0.94);
    }

    // WorldModes height shaping (Default, Superflat, Skyblock, Amplified)
    const worldMode = this.worldMode || 'default';
    if (MC.WorldModes && typeof MC.WorldModes.getHeightParams === 'function') {
      const hp = MC.WorldModes.getHeightParams(worldMode);
      if (hp) {
        if (worldMode === 'superflat') {
          rawH = (typeof hp.spawnYHint === 'number') ? (hp.spawnYHint - 1) : 3;
        } else if (worldMode === 'skyblock') {
          rawH = (typeof hp.spawnYHint === 'number') ? (hp.spawnYHint - 1) : 64;
        } else if (worldMode === 'amplified' || (typeof hp.heightScale === 'number' && hp.heightScale !== 1.0)) {
          const overhangNoise = n.noise2(wx * 0.0085 + 91.4, wz * 0.0085 - 63.2);
          if (typeof MC.WorldModes.applyAmplifiedHeight === 'function') {
            rawH = MC.WorldModes.applyAmplifiedHeight(rawH, hp.seaLevel, CHUNK_Y, overhangNoise);
          } else {
            const baseY = typeof hp.seaLevel === 'number' ? hp.seaLevel : SEA_LEVEL;
            rawH = baseY + (rawH - baseY) * hp.heightScale;
          }
        }
      }
    }

    let height;
    if (worldMode === 'superflat' || worldMode === 'skyblock') {
      height = Math.max(1, Math.min(CHUNK_Y - 8, Math.round(rawH)));
    } else if (worldMode === 'amplified') {
      height = Math.max(8, Math.min(CHUNK_Y - 8, Math.round(rawH)));
    } else {
      height = Math.max(10, Math.min(CHUNK_Y - 12, Math.round(rawH)));
    }

    // Biome classification (Wave 1 0..8 + Wave 2 Overworld 11..15)
    let biome;
    if (worldMode === 'superflat' || worldMode === 'skyblock') {
      biome = B.PLAINS;
    } else if (landMask < 0.30 && height <= SEA_LEVEL) {
      biome = B.OCEAN;
    } else if (riverStrength > 0.36 && height <= SEA_LEVEL + 2) {
      biome = B.RIVER;
    } else if (swampFactor > 0.42 && height <= SEA_LEVEL + 5 && mtnRegion < 0.26) {
      biome = B.SWAMP;
    } else if (height <= SEA_LEVEL + 2 && mtnRegion < 0.34 && desertFactor < 0.45 && badlandsFactor < 0.35) {
      biome = B.BEACH;
    } else if (badlandsFactor > 0.44) {
      biome = B.BADLANDS;
    } else if (
      mtnRegion > 0.18 && mtnRegion <= 0.56 &&
      height >= 54 && height <= 78 &&
      temp >= -0.22 && temp <= 0.20 &&
      humid >= -0.08 && biomeVar > 0.02
    ) {
      biome = B.CHERRY_GROVE;
    } else if (mtnRegion > 0.42 || height >= 76) {
      biome = B.MOUNTAINS;
    } else if (temp < -0.20) {
      biome = B.TAIGA;
    } else if (temp > 0.18 && humid < 0.04) {
      biome = B.DESERT;
    } else if (temp > 0.12 && humid >= 0.04 && humid <= 0.18) {
      biome = B.SAVANNA;
    } else if ((temp > 0.10 && humid > 0.18) || (temp > 0.04 && humid > 0.25)) {
      biome = B.JUNGLE;
    } else if (humid > 0.14) {
      const forestType = n.noise2(wx * 0.0026 + 610.0, wz * 0.0026 - 410.0);
      biome = forestType > 0.06 ? B.BIRCH_FOREST : B.FOREST;
    } else {
      biome = B.PLAINS;
    }

    return {
      height,
      rawH,
      biome,
      temp,
      humid,
      mtnRegion,
      detail,
    };
  };

  function sampleNetherBiomeWithNoise(n, wx, wz) {
    const B = getBiomes();
    const nTemp = n.tempFbm2(wx * 0.0042 + 137.5, wz * 0.0042 - 241.3, 3);
    const nHumid = n.humidFbm2(wx * 0.0042 - 318.2, wz * 0.0042 + 174.9, 3);
    if (nTemp < -0.10 && nHumid < 0.08) return B.SOUL_SAND_VALLEY;
    if (nHumid > 0.10 && nTemp >= 0.0) return B.CRIMSON_FOREST;
    if (nHumid > 0.10 && nTemp < 0.0) return B.WARPED_FOREST;
    return B.NETHER;
  }

  WorldGen.prototype.sampleNetherBiome = function (wx, wz) {
    return sampleNetherBiomeWithNoise(this.noise, Math.floor(wx), Math.floor(wz));
  };

  WorldGen.prototype.getNetherBiome = WorldGen.prototype.sampleNetherBiome;

  WorldGen.prototype.getBiome = function (wx, wz, dimension) {
    if (dimension === 'nether') {
      return this.sampleNetherBiome(wx, wz);
    }
    if (dimension === 'end') {
      return getBiomes().THE_END;
    }
    return this.sampleColumn(Math.floor(wx), Math.floor(wz)).biome;
  };

  WorldGen.prototype.getSurfaceHeight = function (wx, wz) {
    return this.sampleColumn(Math.floor(wx), Math.floor(wz)).height;
  };

  // --- Deterministic Stronghold & Nether Fortress Locators ---

  const FORTRESS_CELL_CHUNKS = 12;

  function getFortressInCell(seed, cellX, cellZ) {
    const s = normalizeSeed(seed);
    const fcx = cellX * FORTRESS_CELL_CHUNKS + 2 + Math.floor(detHash2(cellX, cellZ, s, 8401) * 8);
    const fcz = cellZ * FORTRESS_CELL_CHUNKS + 2 + Math.floor(detHash2(cellX, cellZ, s, 8402) * 8);
    const baseY = 52 + Math.floor(detHash2(cellX, cellZ, s, 8403) * 11); // 52..62
    const wx = fcx * CHUNK_X + 8;
    const wz = fcz * CHUNK_Z + 8;
    return {
      x: wx,
      y: baseY,
      z: wz,
      wx,
      wy: baseY,
      wz,
      cx: fcx,
      cz: fcz,
      cellX,
      cellZ,
      type: 'fortress',
    };
  }

  WorldGen.getFortressCoords = function (seed, wx, wz) {
    const s = normalizeSeed(seed);
    const qx = (typeof wx === 'number' && isFinite(wx)) ? wx : 0;
    const qz = (typeof wz === 'number' && isFinite(wz)) ? wz : 0;
    const cx = Math.floor(qx) >> 4;
    const cz = Math.floor(qz) >> 4;
    const baseCellX = Math.floor(cx / FORTRESS_CELL_CHUNKS);
    const baseCellZ = Math.floor(cz / FORTRESS_CELL_CHUNKS);

    let best = null;
    let bestDistSq = Infinity;
    for (let dz = -1; dz <= 1; dz++) {
      for (let dx = -1; dx <= 1; dx++) {
        const f = getFortressInCell(s, baseCellX + dx, baseCellZ + dz);
        const ddx = f.wx - qx;
        const ddz = f.wz - qz;
        const d2 = ddx * ddx + ddz * ddz;
        if (d2 < bestDistSq) {
          bestDistSq = d2;
          best = f;
        }
      }
    }
    if (best) best.distance = Math.round(Math.sqrt(bestDistSq));
    return best;
  };

  WorldGen.prototype.getFortressCoords = function (wx, wz) {
    return WorldGen.getFortressCoords(this.seed, wx, wz);
  };

  WorldGen.getStrongholdCoords = function (seed) {
    const s = normalizeSeed(seed);
    const baseAngle = detHash2(17, 31, s, 8801) * Math.PI * 2;
    const list = [];
    for (let i = 0; i < 3; i++) {
      const angle = baseAngle + (i * Math.PI * 2) / 3;
      const dist = 180 + Math.floor(detHash2(i, 97, s, 8802) * 81); // 180..260 blocks
      const wx = Math.round(Math.cos(angle) * dist);
      const wz = Math.round(Math.sin(angle) * dist);
      const wy = 22;
      list.push({
        index: i,
        x: wx,
        y: wy,
        z: wz,
        wx,
        wy,
        wz,
        cx: wx >> 4,
        cz: wz >> 4,
        type: 'stronghold',
      });
    }
    return list;
  };

  WorldGen.prototype.getStrongholdCoords = function () {
    return WorldGen.getStrongholdCoords(this.seed);
  };

  WorldGen.prototype.findNearestStronghold = function (wx, wz) {
    const qx = (typeof wx === 'number' && isFinite(wx)) ? wx : 0;
    const qz = (typeof wz === 'number' && isFinite(wz)) ? wz : 0;
    const coords = WorldGen.getStrongholdCoords(this.seed);
    let best = null;
    let bestDistSq = Infinity;
    for (let i = 0; i < coords.length; i++) {
      const sh = coords[i];
      const ddx = sh.wx - qx;
      const ddz = sh.wz - qz;
      const d2 = ddx * ddx + ddz * ddz;
      if (d2 < bestDistSq) {
        bestDistSq = d2;
        best = Object.assign({}, sh, { distance: Math.round(Math.sqrt(d2)) });
      }
    }
    return best;
  };

  // --- Wave 2 Enriched Structure Loot Generator ---

  const ENCHANT_BOOK_POOL = [
    { id: 'sharpness', max: 4 },
    { id: 'knockback', max: 2 },
    { id: 'efficiency', max: 4 },
    { id: 'unbreaking', max: 3 },
    { id: 'protection', max: 4 },
    { id: 'power', max: 4 },
  ];

  function makeRandomEnchantedBook(rng, itemId) {
    const pick = ENCHANT_BOOK_POOL[Math.floor(rng() * ENCHANT_BOOK_POOL.length)];
    const lvl = 1 + Math.floor(rng() * pick.max);
    const ench = {};
    ench[pick.id] = lvl;
    return { id: itemId || 326, count: 1, enchants: ench };
  }

  function generateLootItems(lootTable, seed) {
    const BLK = MC.BLOCKS || {};
    const I = MC.ITEMS || {};
    const rng = detRng(seed || 1337);
    const randInt = (lo, hi) => lo + Math.floor(rng() * (hi - lo + 1));

    const ALL_DISCS = [
      I.DISC_CAT || 342,
      I.DISC_BLOCKS || 343,
      I.DISC_CHIRP || 344,
      I.DISC_MALL || 345,
      I.DISC_PIGSTEP || 346,
      I.DISC_MELLOHI || 347,
    ];
    const ENCHANTED_BOOK_ID = I.ENCHANTED_BOOK || 326;
    const SADDLE_ID = I.SADDLE || 332;
    const NAME_TAG_ID = I.NAME_TAG || 333;

    let guaranteed = [];
    let pool = [];
    let treasureRollChance = 0;
    let treasurePool = null;

    if (lootTable === 'village') {
      guaranteed = [
        { id: I.BREAD || 135, min: 2, max: 5 },
        { id: I.APPLE || 134, min: 2, max: 4 },
        { id: BLK.OAK_LOG || 14, min: 4, max: 10 },
        { id: BLK.TORCH || 32, min: 4, max: 10 },
      ];
      pool = [
        { id: I.IRON_INGOT || 102, min: 1, max: 4 },
        { id: I.COAL || 101, min: 3, max: 8 },
        { id: I.ARROW || 137, min: 4, max: 12 },
        { id: I.STICK || 100, min: 4, max: 8 },
        { id: I.LEATHER_CHESTPLATE || 143, min: 1, max: 1 },
        { id: I.STONE_PICKAXE || 111, min: 1, max: 1 },
        { id: I.BUCKET || 139, min: 1, max: 1 },
        { id: SADDLE_ID, min: 1, max: 1 },
      ];
    } else if (lootTable === 'desert_temple') {
      guaranteed = [
        { id: I.GOLD_INGOT || 103, min: 2, max: 6 },
        { id: I.IRON_INGOT || 102, min: 2, max: 5 },
        { id: I.DIAMOND || 104, min: 1, max: 3 },
        { id: I.BONE || 155, min: 3, max: 8 },
      ];
      pool = [
        { id: I.ARROW || 137, min: 6, max: 16 },
        { id: I.FLINT_AND_STEEL || 138, min: 1, max: 1 },
        { id: I.BOW || 136, min: 1, max: 1 },
        { id: I.BREAD || 135, min: 2, max: 5 },
        { id: I.IRON_HELMET || 146, min: 1, max: 1 },
        { id: I.LEATHER || 154, min: 2, max: 5 },
        { id: BLK.OBSIDIAN || 43, min: 2, max: 4 },
        { id: SADDLE_ID, min: 1, max: 1 },
        { id: NAME_TAG_ID, min: 1, max: 1 },
        { kind: 'enchanted_book' },
        { kind: 'disc', discs: ALL_DISCS },
      ];
      treasureRollChance = 0.55;
      treasurePool = [
        { kind: 'disc', discs: ALL_DISCS },
        { kind: 'enchanted_book' },
        { id: NAME_TAG_ID, min: 1, max: 1 },
        { id: SADDLE_ID, min: 1, max: 1 },
      ];
    } else if (lootTable === 'witch_hut') {
      guaranteed = [
        { id: I.GLASS_BOTTLE || 308, min: 2, max: 4 },
        { id: I.SUGAR || 304, min: 2, max: 5 },
        { id: I.REDSTONE || 105, min: 2, max: 6 },
        { id: I.SPIDER_EYE || 306, min: 1, max: 3 },
      ];
      pool = [
        { id: I.POTION_HEALING || 312, min: 1, max: 1 },
        { id: I.POTION_SWIFTNESS || 311, min: 1, max: 1 },
        { id: I.POTION_NIGHT_VISION || 315, min: 1, max: 1 },
        { id: I.POTION_REGEN || 318, min: 1, max: 1 },
        { id: BLK.GLOWSTONE || 45, min: 1, max: 3 },
        { id: I.STICK || 100, min: 4, max: 8 },
        { id: NAME_TAG_ID, min: 1, max: 1 },
        { kind: 'enchanted_book' },
        { kind: 'disc', discs: [I.DISC_MALL || 345, I.DISC_MELLOHI || 347, I.DISC_CAT || 342] },
      ];
    } else if (lootTable === 'fortress') {
      guaranteed = [
        { id: I.GOLD_INGOT || 103, min: 2, max: 6 },
        { id: I.BLAZE_ROD || 169, min: 1, max: 3 },
        { id: I.NETHER_WART_ITEM || 300, min: 2, max: 5 },
      ];
      pool = [
        { id: I.DIAMOND || 104, min: 1, max: 3 },
        { id: SADDLE_ID, min: 1, max: 1 },
        { id: I.IRON_INGOT || 102, min: 2, max: 6 },
        { id: I.IRON_SWORD || 124, min: 1, max: 1 },
        { id: I.IRON_CHESTPLATE || 147, min: 1, max: 1 },
        { id: I.FLINT_AND_STEEL || 138, min: 1, max: 1 },
        { id: BLK.OBSIDIAN || 43, min: 2, max: 4 },
        { id: I.GOLDEN_APPLE || 181, min: 1, max: 1 },
        { id: I.DISC_PIGSTEP || 346, min: 1, max: 1 },
        { id: I.DISC_CHIRP || 344, min: 1, max: 1 },
        { kind: 'enchanted_book' },
      ];
      treasureRollChance = 0.65;
      treasurePool = [
        { id: I.DISC_PIGSTEP || 346, min: 1, max: 1 },
        { id: I.DISC_CHIRP || 344, min: 1, max: 1 },
        { kind: 'enchanted_book' },
        { id: SADDLE_ID, min: 1, max: 1 },
        { id: I.DIAMOND || 104, min: 1, max: 3 },
      ];
    } else if (lootTable === 'stronghold_library') {
      guaranteed = [
        { kind: 'enchanted_book' },
        { id: I.PAPER || 324, min: 4, max: 10 },
        { id: I.BOOK || 325, min: 2, max: 5 },
      ];
      pool = [
        { kind: 'enchanted_book' },
        { id: I.DIAMOND || 104, min: 1, max: 3 },
        { id: I.EYE_OF_ENDER || 171, min: 1, max: 2 },
        { id: I.ENDER_PEARL || 167, min: 1, max: 3 },
        { id: I.PAPER || 324, min: 3, max: 8 },
        { id: I.GOLDEN_APPLE || 181, min: 1, max: 1 },
        { id: NAME_TAG_ID, min: 1, max: 1 },
        { id: SADDLE_ID, min: 1, max: 1 },
        { kind: 'disc', discs: ALL_DISCS },
      ];
      treasureRollChance = 0.65;
      treasurePool = [
        { kind: 'disc', discs: ALL_DISCS },
        { id: I.EYE_OF_ENDER || 171, min: 1, max: 2 },
        { kind: 'enchanted_book' },
        { id: I.DIAMOND || 104, min: 1, max: 2 },
      ];
    } else if (lootTable === 'stronghold') {
      guaranteed = [
        { id: I.IRON_INGOT || 102, min: 2, max: 5 },
        { id: I.BREAD || 135, min: 2, max: 4 },
        { id: I.PAPER || 324, min: 2, max: 6 },
      ];
      pool = [
        { id: I.DIAMOND || 104, min: 1, max: 3 },
        { id: I.EYE_OF_ENDER || 171, min: 1, max: 2 },
        { id: I.ENDER_PEARL || 167, min: 1, max: 2 },
        { id: I.GOLD_INGOT || 103, min: 2, max: 5 },
        { id: I.REDSTONE || 105, min: 4, max: 8 },
        { id: I.APPLE || 134, min: 2, max: 4 },
        { id: SADDLE_ID, min: 1, max: 1 },
        { id: NAME_TAG_ID, min: 1, max: 1 },
        { kind: 'enchanted_book' },
        { kind: 'disc', discs: ALL_DISCS },
      ];
      treasureRollChance = 0.55;
      treasurePool = [
        { kind: 'disc', discs: ALL_DISCS },
        { kind: 'enchanted_book' },
        { id: I.EYE_OF_ENDER || 171, min: 1, max: 1 },
        { id: SADDLE_ID, min: 1, max: 1 },
      ];
    } else if (lootTable === 'deep_dark') {
      guaranteed = [
        { id: I.ECHO_SHARD || 350, min: 1, max: 3 },
        { id: I.AMETHYST_SHARD || 349, min: 3, max: 6 },
        { id: I.DIAMOND || 104, min: 1, max: 3 },
      ];
      pool = [
        { id: I.ECHO_SHARD || 350, min: 1, max: 3 },
        { id: I.AMETHYST_SHARD || 349, min: 2, max: 6 },
        { id: I.GLOW_BERRIES || 348, min: 2, max: 5 },
        { id: I.NETHER_QUARTZ || 351, min: 3, max: 8 },
        { id: I.GOLDEN_APPLE || 181, min: 1, max: 2 },
        { id: I.DIAMOND || 104, min: 1, max: 3 },
        { id: I.EMERALD || 176, min: 2, max: 5 },
        { id: BLK.SCULK_SENSOR || 107, min: 1, max: 2 },
        { kind: 'enchanted_book' },
        { kind: 'disc', discs: ALL_DISCS },
      ];
      treasureRollChance = 0.72;
      treasurePool = [
        { kind: 'enchanted_book' },
        { id: I.ECHO_SHARD || 350, min: 2, max: 4 },
        { id: I.GOLDEN_APPLE || 181, min: 1, max: 2 },
        { id: I.DISC_PIGSTEP || 346, min: 1, max: 1 },
      ];
    } else {
      // 'dungeon'
      guaranteed = [
        { id: I.IRON_INGOT || 102, min: 2, max: 6 },
        { id: I.COAL || 101, min: 4, max: 10 },
        { id: I.BONE || 155, min: 2, max: 6 },
        { id: I.BREAD || 135, min: 2, max: 4 },
      ];
      pool = [
        { id: I.GOLD_INGOT || 103, min: 1, max: 4 },
        { id: I.DIAMOND || 104, min: 1, max: 2 },
        { id: I.REDSTONE || 105, min: 4, max: 10 },
        { id: I.ARROW || 137, min: 4, max: 12 },
        { id: I.BUCKET || 139, min: 1, max: 1 },
        { id: BLK.MOSSY_COBBLE || 53, min: 4, max: 8 },
        { id: I.IRON_SWORD || 124, min: 1, max: 1 },
        { id: SADDLE_ID, min: 1, max: 1 },
        { id: NAME_TAG_ID, min: 1, max: 1 },
        { kind: 'enchanted_book' },
        { kind: 'disc', discs: ALL_DISCS },
      ];
      treasureRollChance = 0.50;
      treasurePool = [
        { kind: 'disc', discs: ALL_DISCS },
        { kind: 'enchanted_book' },
        { id: NAME_TAG_ID, min: 1, max: 1 },
        { id: SADDLE_ID, min: 1, max: 1 },
      ];
    }

    function resolveEntry(entry) {
      if (!entry) return null;
      if (entry.kind === 'enchanted_book') {
        return makeRandomEnchantedBook(rng, ENCHANTED_BOOK_ID);
      }
      if (entry.kind === 'disc') {
        const list = entry.discs || ALL_DISCS;
        const discId = list[Math.floor(rng() * list.length)];
        return { id: discId, count: 1 };
      }
      if (entry.id) {
        return { id: entry.id, count: randInt(entry.min || 1, entry.max || 1) };
      }
      return null;
    }

    const items = [];
    for (let i = 0; i < guaranteed.length; i++) {
      const it = resolveEntry(guaranteed[i]);
      if (it) items.push(it);
    }
    const extraCount = randInt(2, 4);
    for (let i = 0; i < extraCount && pool.length > 0; i++) {
      const pick = pool[Math.floor(rng() * pool.length)];
      const it = resolveEntry(pick);
      if (it) items.push(it);
    }
    if (treasurePool && treasurePool.length > 0 && rng() < treasureRollChance) {
      const tPick = treasurePool[Math.floor(rng() * treasurePool.length)];
      const it = resolveEntry(tPick);
      if (it) items.push(it);
    }

    return items;
  }

  function buildLootChest(lootTable, seed) {
    const slots = new Array(27).fill(null);
    const items = generateLootItems(lootTable, seed);
    const rng = detRng(((seed || 1337) ^ 0x51f15e) >>> 0);
    const usedSlots = new Set();
    for (let i = 0; i < items.length; i++) {
      const it = items[i];
      const info = MC.Registry && MC.Registry.getItemInfo ? MC.Registry.getItemInfo(it.id) : null;
      const slotObj = { id: it.id, count: it.count };
      if (it.enchants) slotObj.enchants = Object.assign({}, it.enchants);
      if (info && info.durability > 0) slotObj.durability = info.durability;

      let slotIdx = Math.floor(rng() * 27);
      for (let tries = 0; tries < 27 && usedSlots.has(slotIdx); tries++) {
        slotIdx = (slotIdx + 1) % 27;
      }
      usedSlots.add(slotIdx);
      slots[slotIdx] = slotObj;
    }
    return { type: 'chest', slots };
  }

  function makePendingChest(seed, wx, wy, wz, lootTable, salt) {
    const lootSeed = makeLootSeed(seed, wx, wy, wz, salt);
    const chest = buildLootChest(lootTable, lootSeed);
    const items = [];
    for (let i = 0; i < chest.slots.length; i++) {
      if (chest.slots[i]) items.push(chest.slots[i]);
    }
    return {
      wx,
      wy,
      wz,
      lootTable,
      seed: lootSeed,
      items,
      slots: chest.slots,
    };
  }

  WorldGen.generateLootItems = generateLootItems;
  WorldGen.buildLootChest = buildLootChest;

  // Point-sampled 3D cave test used for validating tree bases against surface cave mouths
  WorldGen.prototype._isSurfaceCaveAt = function (wx, wy, wz, surfH, biome) {
    const B = MC.BIOMES;
    if (wy <= 2 || surfH <= SEA_LEVEL + 2) return false;
    if (biome === B.OCEAN || biome === B.RIVER || biome === B.BEACH) return false;
    const n = this.noise;
    const a = n.caveAN3(wx * 0.036 + 11.3, wy * 0.048, wz * 0.036 - 7.1);
    const b = n.caveBN3(wx * 0.036 - 29.7, wy * 0.048 + 19.4, wz * 0.036 + 43.2);
    const spag = a * a + b * b;
    return spag < 0.0115;
  };

  WorldGen.prototype._stampOreVeins = function (blocks, biomes, cx, cz) {
    const BLK = MC.BLOCKS;
    const B = getBiomes();
    const W2 = getW2Blocks();
    const hash3 = this.noise.hash3;

    const DEEPSLATE_ID = BLK.DEEPSLATE || 242;
    const DS_DIAMOND_ID = BLK.DEEPSLATE_DIAMOND_ORE || 243;
    const DS_EMERALD_ID = BLK.DEEPSLATE_EMERALD_ORE || 244;

    function stampVein(blockId, attempts, minY, maxY, minSize, maxSize, salt, replaceTerracotta, onlyBiome, deepslateVariant) {
      if (!blockId) return;
      const spanY = Math.max(1, maxY - minY + 1);
      for (let i = 0; i < attempts; i++) {
        let vx = 1 + Math.floor(hash3(cx, i, cz, salt) * 14);
        let vy = minY + Math.floor(hash3(cx, i, cz, salt + 1) * spanY);
        let vz = 1 + Math.floor(hash3(cx, i, cz, salt + 2) * 14);
        const count = minSize + Math.floor(hash3(cx, i, cz, salt + 3) * (maxSize - minSize + 1));
        for (let k = 0; k < count; k++) {
          if (vx >= 0 && vx < CHUNK_X && vy >= minY && vy <= maxY && vz >= 0 && vz < CHUNK_Z) {
            const col = (vz << 4) | vx;
            if (onlyBiome === undefined || (biomes && biomes[col] === onlyBiome)) {
              const idx = (vy << 8) | col;
              const cur = blocks[idx];
              if (cur === BLK.STONE || (replaceTerracotta && cur === W2.TERRACOTTA)) {
                blocks[idx] = blockId;
              } else if (cur === DEEPSLATE_ID) {
                blocks[idx] = deepslateVariant || blockId;
              }
            }
          }
          const dir = Math.floor(hash3(cx * 31 + k, vy + i, cz * 31 + salt, salt + 7 + k) * 6);
          if (dir === 0) vx++;
          else if (dir === 1) vx--;
          else if (dir === 2) vy++;
          else if (dir === 3) vy--;
          else if (dir === 4) vz++;
          else vz--;
        }
      }
    }

    // Underground dirt & gravel pockets
    stampVein(BLK.DIRT, 6, 8, 56, 9, 16, 2001);
    stampVein(BLK.GRAVEL, 5, 6, 50, 8, 15, 2101);

    // Depth-stratified ore veins (Stone & Deepslate variants)
    stampVein(BLK.COAL_ORE, 18, 5, 80, 6, 11, 2201);
    stampVein(BLK.IRON_ORE, 14, 4, 56, 4, 8, 2301);
    stampVein(BLK.GOLD_ORE, 4, 4, 28, 3, 6, 2401);
    stampVein(BLK.REDSTONE_ORE, 6, 4, 18, 4, 7, 2501);
    stampVein(BLK.DIAMOND_ORE, 4, 4, 16, 2, 5, 2601, false, undefined, DS_DIAMOND_ID);
    stampVein(BLK.LAPIS_ORE || 58, 4, 4, 30, 3, 6, 2701);

    // Biome-specific ores: Emerald Ore in Mountains (Stone + Deepslate), elevated Gold Ore in Badlands
    let hasMountains = false;
    let hasBadlands = false;
    if (biomes) {
      for (let i = 0; i < biomes.length; i++) {
        if (biomes[i] === B.MOUNTAINS) hasMountains = true;
        else if (biomes[i] === B.BADLANDS) hasBadlands = true;
      }
    }
    if (hasMountains) {
      stampVein(BLK.EMERALD_ORE || 59, 6, 6, 36, 1, 2, 2801, false, undefined, DS_EMERALD_ID);
    }
    if (hasBadlands) {
      stampVein(BLK.GOLD_ORE, 16, 32, 78, 4, 8, 2901, true, B.BADLANDS);
    }
  };

  WorldGen.prototype._stampTrees = function (blocks, cx, cz) {
    const BLK = MC.BLOCKS;
    const B = getBiomes();
    const W2 = getW2Blocks();
    const hash2 = this.noise.hash2;
    const x0 = cx * CHUNK_X;
    const z0 = cz * CHUNK_Z;

    function isReplaceableLeafOrFlora(cur) {
      return cur === BLK.AIR || cur === BLK.OAK_LEAVES || cur === BLK.BIRCH_LEAVES ||
             cur === BLK.SPRUCE_LEAVES || cur === W2.JUNGLE_LEAVES || cur === W2.ACACIA_LEAVES ||
             cur === W2.CHERRY_LEAVES || cur === BLK.TALL_GRASS || cur === BLK.POPPY || cur === BLK.DANDELION;
    }

    function setTreeBlock(wx, wy, wz, id, overwriteLogsOnly) {
      if (wy < 1 || wy >= CHUNK_Y - 1) return;
      const lx = wx - x0;
      const lz = wz - z0;
      if (lx < 0 || lx >= CHUNK_X || lz < 0 || lz >= CHUNK_Z) return;
      const idx = (wy << 8) | (lz << 4) | lx;
      const cur = blocks[idx];
      if (overwriteLogsOnly) {
        if (isReplaceableLeafOrFlora(cur)) {
          blocks[idx] = id;
        }
      } else if (cur === BLK.AIR || cur === BLK.TALL_GRASS || cur === BLK.POPPY || cur === BLK.DANDELION) {
        blocks[idx] = id;
      }
    }

    function setSoilDirt(wx, wy, wz) {
      const lx = wx - x0;
      const lz = wz - z0;
      if (lx < 0 || lx >= CHUNK_X || lz < 0 || lz >= CHUNK_Z || wy < 1 || wy >= CHUNK_Y) return;
      const idx = (wy << 8) | (lz << 4) | lx;
      if (blocks[idx] === BLK.GRASS || blocks[idx] === BLK.SNOW) {
        blocks[idx] = BLK.DIRT;
      }
    }

    // Evaluate deterministic 5x5 world cells across a full margin so wide Jungle/Acacia/Cherry canopies never clip
    const CELL = 5;
    const minGx = Math.floor((x0 - 8) / CELL);
    const maxGx = Math.floor((x0 + CHUNK_X + 7) / CELL);
    const minGz = Math.floor((z0 - 8) / CELL);
    const maxGz = Math.floor((z0 + CHUNK_Z + 7) / CELL);

    for (let gx = minGx; gx <= maxGx; gx++) {
      for (let gz = minGz; gz <= maxGz; gz++) {
        const tx = gx * CELL + 1 + Math.floor(hash2(gx, gz, 101) * 3);
        const tz = gz * CELL + 1 + Math.floor(hash2(gx, gz, 102) * 3);

        // Quick bounding check before sampling climate (margin 6 covers 2x2 Jungle & curved Acacia/Cherry canopies)
        if (tx < x0 - 6 || tx > x0 + CHUNK_X + 5 || tz < z0 - 6 || tz > z0 + CHUNK_Z + 5) continue;

        const col = this.sampleColumn(tx, tz);
        const biome = col.biome;
        const h = col.height;

        if (h < SEA_LEVEL + 1 || h > CHUNK_Y - 26) continue;
        if (biome === B.OCEAN || biome === B.BEACH || biome === B.DESERT || biome === B.RIVER || biome === B.BADLANDS) continue;

        const chance = hash2(gx, gz, 103);
        // 0=oak, 1=birch, 2=spruce, 3=jungle_1x1, 4=jungle_2x2, 5=jungle_bush, 6=swamp_oak, 7=acacia, 8=cherry
        let treeType = -1;
        if (biome === B.FOREST) {
          if (chance < 0.46) treeType = hash2(gx, gz, 104) < 0.22 ? 1 : 0;
        } else if (biome === B.BIRCH_FOREST) {
          if (chance < 0.44) treeType = hash2(gx, gz, 104) < 0.10 ? 0 : 1;
        } else if (biome === B.TAIGA) {
          if (chance < 0.44) treeType = 2;
        } else if (biome === B.PLAINS) {
          if (chance < 0.055) treeType = 0;
        } else if (biome === B.MOUNTAINS) {
          if (h >= 50 && h <= 76 && chance < 0.16) treeType = 2;
        } else if (biome === B.JUNGLE) {
          if (chance < 0.14) treeType = 4;      // tall 2x2 Jungle giant
          else if (chance < 0.46) treeType = 3; // tall 1x1 Jungle tree
          else if (chance < 0.72) treeType = 5; // dense Jungle ground bush
        } else if (biome === B.SWAMP) {
          if (chance < 0.30) treeType = 6;      // drooping Swamp Oak
        } else if (biome === B.SAVANNA) {
          if (chance < 0.18) treeType = 7;      // angled flat-top Acacia
        } else if (biome === B.CHERRY_GROVE) {
          if (chance < 0.32) treeType = 8;      // curved pink Cherry Blossom
        }
        if (treeType < 0) continue;

        // Avoid placing trees on steep stone cliffs or surface cave mouths
        const hX = this.sampleColumn(tx + 1, tz).height;
        const hZ = this.sampleColumn(tx, tz + 1).height;
        if (Math.abs(hX - h) >= 3 || Math.abs(hZ - h) >= 3) continue;
        if (this._isSurfaceCaveAt(tx, h, tz, h, biome) || this._isSurfaceCaveAt(tx, h - 1, tz, h, biome)) continue;

        // If trunk base is inside this chunk, ensure ground is valid soil (not exposed cliff stone/air)
        const baseLx = tx - x0;
        const baseLz = tz - z0;
        if (baseLx >= 0 && baseLx < CHUNK_X && baseLz >= 0 && baseLz < CHUNK_Z) {
          const groundId = blocks[(h << 8) | (baseLz << 4) | baseLx];
          if (groundId !== BLK.GRASS && groundId !== BLK.DIRT && groundId !== BLK.SNOW) continue;
        }

        setSoilDirt(tx, h, tz);
        const hRand = hash2(gx, gz, 105);

        if (treeType === 0 || treeType === 1) {
          // Oak or Birch
          const logId = treeType === 0 ? BLK.OAK_LOG : BLK.BIRCH_LOG;
          const leafId = treeType === 0 ? BLK.OAK_LEAVES : BLK.BIRCH_LEAVES;
          const trunkH = (treeType === 0 ? 4 : 5) + Math.floor(hRand * 3);
          const topY = h + trunkH;

          for (let y = h + 1; y <= topY; y++) {
            setTreeBlock(tx, y, tz, logId, true);
          }

          // Two 5x5 canopy layers with organic missing corners
          for (let dy = -2; dy <= -1; dy++) {
            const ly = topY + dy;
            for (let dx = -2; dx <= 2; dx++) {
              for (let dz = -2; dz <= 2; dz++) {
                if (dx === 0 && dz === 0) continue;
                if (Math.abs(dx) === 2 && Math.abs(dz) === 2) {
                  if (dy === -1 || hash2(tx + dx, tz + dz, 300 + dy) < 0.55) continue;
                }
                setTreeBlock(tx + dx, ly, tz + dz, leafId, false);
              }
            }
          }
          // 3x3 upper canopy
          for (let dx = -1; dx <= 1; dx++) {
            for (let dz = -1; dz <= 1; dz++) {
              if (dx === 0 && dz === 0) continue;
              setTreeBlock(tx + dx, topY, tz + dz, leafId, false);
            }
          }
          // Plus-shaped top crown
          setTreeBlock(tx, topY + 1, tz, leafId, false);
          setTreeBlock(tx + 1, topY + 1, tz, leafId, false);
          setTreeBlock(tx - 1, topY + 1, tz, leafId, false);
          setTreeBlock(tx, topY + 1, tz + 1, leafId, false);
          setTreeBlock(tx, topY + 1, tz - 1, leafId, false);
        } else if (treeType === 2) {
          // Layered conical pine Spruce tree
          const trunkH = 6 + Math.floor(hRand * 4);
          const topY = h + trunkH;
          for (let y = h + 1; y <= topY; y++) {
            setTreeBlock(tx, y, tz, BLK.SPRUCE_LOG, true);
          }

          // Spire top
          setTreeBlock(tx, topY + 2, tz, BLK.SPRUCE_LEAVES, false);
          setTreeBlock(tx, topY + 1, tz, BLK.SPRUCE_LEAVES, false);
          setTreeBlock(tx + 1, topY + 1, tz, BLK.SPRUCE_LEAVES, false);
          setTreeBlock(tx - 1, topY + 1, tz, BLK.SPRUCE_LEAVES, false);
          setTreeBlock(tx, topY + 1, tz + 1, BLK.SPRUCE_LEAVES, false);
          setTreeBlock(tx, topY + 1, tz - 1, BLK.SPRUCE_LEAVES, false);

          // Tiered pine boughs widening downward
          const startY = h + 2;
          for (let y = topY; y >= startY; y--) {
            const distFromTop = topY - y;
            let radius;
            if (distFromTop === 0) radius = 1;
            else if (distFromTop % 2 === 1) radius = Math.min(3, 1 + Math.floor((distFromTop + 1) / 2));
            else radius = Math.min(2, Math.floor(distFromTop / 2));

            for (let dx = -radius; dx <= radius; dx++) {
              for (let dz = -radius; dz <= radius; dz++) {
                if (dx === 0 && dz === 0) continue;
                const manh = Math.abs(dx) + Math.abs(dz);
                if (radius === 3 && manh > 4) continue;
                if (radius === 2 && Math.abs(dx) === 2 && Math.abs(dz) === 2) continue;
                setTreeBlock(tx + dx, y, tz + dz, BLK.SPRUCE_LEAVES, false);
              }
            }
          }
        } else if (treeType === 3) {
          // 1x1 Tall Jungle Tree
          const trunkH = 7 + Math.floor(hRand * 6);
          const topY = h + trunkH;
          for (let y = h + 1; y <= topY; y++) {
            setTreeBlock(tx, y, tz, W2.JUNGLE_LOG, true);
          }
          for (let dy = -2; dy <= 1; dy++) {
            const rad = dy <= 0 ? (dy === 0 ? 2 : 3) : 1;
            for (let dx = -rad; dx <= rad; dx++) {
              for (let dz = -rad; dz <= rad; dz++) {
                if (dx === 0 && dz === 0 && dy <= 0) continue;
                if (Math.abs(dx) === rad && Math.abs(dz) === rad && hash2(tx + dx, tz + dz, 310 + dy) < 0.65) continue;
                setTreeBlock(tx + dx, topY + dy, tz + dz, W2.JUNGLE_LEAVES, false);
              }
            }
          }
        } else if (treeType === 4) {
          // Giant 2x2 Jungle Tree (14..22 blocks tall + sprawling canopy)
          const trunkH = 14 + Math.floor(hRand * 9);
          const topY = Math.min(CHUNK_Y - 5, h + trunkH);
          setSoilDirt(tx + 1, h, tz);
          setSoilDirt(tx, h, tz + 1);
          setSoilDirt(tx + 1, h, tz + 1);
          for (let y = h + 1; y <= topY; y++) {
            setTreeBlock(tx, y, tz, W2.JUNGLE_LOG, true);
            setTreeBlock(tx + 1, y, tz, W2.JUNGLE_LOG, true);
            setTreeBlock(tx, y, tz + 1, W2.JUNGLE_LOG, true);
            setTreeBlock(tx + 1, y, tz + 1, W2.JUNGLE_LOG, true);
          }
          // Wide rounded multi-layer crown centered on (tx+0.5, tz+0.5)
          for (let dy = -2; dy <= 2; dy++) {
            const maxR2 = dy === 2 ? 4.5 : (dy === 1 ? 11.0 : (dy === -2 ? 12.5 : 18.5));
            for (let dx = -4; dx <= 5; dx++) {
              for (let dz = -4; dz <= 5; dz++) {
                const r2 = (dx - 0.5) * (dx - 0.5) + (dz - 0.5) * (dz - 0.5);
                if (r2 > maxR2) continue;
                setTreeBlock(tx + dx, topY + dy, tz + dz, W2.JUNGLE_LEAVES, false);
              }
            }
          }
        } else if (treeType === 5) {
          // Dense Jungle Ground Bush
          setTreeBlock(tx, h + 1, tz, W2.JUNGLE_LOG, true);
          for (let dy = 1; dy <= 2; dy++) {
            const rad = dy === 1 ? 2 : 1;
            for (let dx = -rad; dx <= rad; dx++) {
              for (let dz = -rad; dz <= rad; dz++) {
                if (dy === 1 && Math.abs(dx) === 2 && Math.abs(dz) === 2) continue;
                setTreeBlock(tx + dx, h + dy, tz + dz, W2.JUNGLE_LEAVES, false);
              }
            }
          }
        } else if (treeType === 6) {
          // Drooping Swamp Oak Tree
          const trunkH = 5 + Math.floor(hRand * 3);
          const topY = h + trunkH;
          for (let y = h + 1; y <= topY; y++) {
            setTreeBlock(tx, y, tz, BLK.OAK_LOG, true);
          }
          // Wide 5x5 lower & middle canopy + drooping perimeter drapes
          for (let dy = -2; dy <= 0; dy++) {
            const rad = dy === 0 ? 1 : 2;
            for (let dx = -rad; dx <= rad; dx++) {
              for (let dz = -rad; dz <= rad; dz++) {
                if (dx === 0 && dz === 0 && dy < 0) continue;
                setTreeBlock(tx + dx, topY + dy, tz + dz, BLK.OAK_LEAVES, false);
                // Drooping vines/leaves on outer rim of lowest canopy layer
                if (dy === -2 && (Math.abs(dx) === 2 || Math.abs(dz) === 2)) {
                  const drapeLen = 1 + Math.floor(hash2(tx + dx, tz + dz, 325) * 3);
                  if (hash2(tx + dx, tz + dz, 326) < 0.65) {
                    for (let k = 1; k <= drapeLen; k++) {
                      if (topY + dy - k > h + 1) {
                        setTreeBlock(tx + dx, topY + dy - k, tz + dz, BLK.OAK_LEAVES, false);
                      }
                    }
                  }
                }
              }
            }
          }
          setTreeBlock(tx, topY + 1, tz, BLK.OAK_LEAVES, false);
        } else if (treeType === 7) {
          // Angled Savanna Acacia Tree with wide flat canopy
          const straightH = 2 + Math.floor(hRand * 2);
          const bendDir = Math.floor(hash2(gx, gz, 106) * 4);
          const bdx = bendDir === 0 ? 1 : (bendDir === 1 ? -1 : 0);
          const bdz = bendDir === 2 ? 1 : (bendDir === 3 ? -1 : 0);
          let curX = tx;
          let curZ = tz;
          let curY = h;
          for (let s = 1; s <= straightH; s++) {
            curY++;
            setTreeBlock(curX, curY, curZ, W2.ACACIA_LOG, true);
          }
          const bendSteps = 2 + (hash2(gx, gz, 107) < 0.5 ? 1 : 0);
          for (let s = 0; s < bendSteps; s++) {
            curX += bdx;
            curZ += bdz;
            curY++;
            setTreeBlock(curX, curY, curZ, W2.ACACIA_LOG, true);
          }
          // Wide flat primary canopy (5x5 lower, 3x3 upper)
          for (let dx = -3; dx <= 3; dx++) {
            for (let dz = -3; dz <= 3; dz++) {
              if (Math.abs(dx) + Math.abs(dz) > 4) continue;
              setTreeBlock(curX + dx, curY, curZ + dz, W2.ACACIA_LEAVES, false);
            }
          }
          for (let dx = -2; dx <= 2; dx++) {
            for (let dz = -2; dz <= 2; dz++) {
              if (Math.abs(dx) === 2 && Math.abs(dz) === 2) continue;
              setTreeBlock(curX + dx, curY + 1, curZ + dz, W2.ACACIA_LEAVES, false);
            }
          }
          // Optional opposite fork branch
          if (hash2(gx, gz, 108) < 0.55) {
            let fx = tx - bdx;
            let fz = tz - bdz;
            let fy = h + straightH + 1;
            setTreeBlock(fx, fy, fz, W2.ACACIA_LOG, true);
            fx -= bdx;
            fz -= bdz;
            fy++;
            setTreeBlock(fx, fy, fz, W2.ACACIA_LOG, true);
            for (let dx = -2; dx <= 2; dx++) {
              for (let dz = -2; dz <= 2; dz++) {
                if (Math.abs(dx) === 2 && Math.abs(dz) === 2) continue;
                setTreeBlock(fx + dx, fy, fz + dz, W2.ACACIA_LEAVES, false);
              }
            }
            for (let dx = -1; dx <= 1; dx++) {
              for (let dz = -1; dz <= 1; dz++) {
                setTreeBlock(fx + dx, fy + 1, fz + dz, W2.ACACIA_LEAVES, false);
              }
            }
          }
        } else if (treeType === 8) {
          // Curved Cherry Grove Blossom Tree (CHERRY_LOG + pink CHERRY_LEAVES cloud canopies)
          const trunkH = 4 + Math.floor(hRand * 3);
          const dir = Math.floor(hash2(gx, gz, 109) * 4);
          const bdx = dir === 0 ? 1 : (dir === 1 ? -1 : 0);
          const bdz = dir === 2 ? 1 : (dir === 3 ? -1 : 0);
          for (let y = h + 1; y <= h + trunkH; y++) {
            setTreeBlock(tx, y, tz, W2.CHERRY_LOG, true);
          }
          // Arching primary bough
          const bx1 = tx + bdx * 2;
          const bz1 = tz + bdz * 2;
          const by1 = h + trunkH + 1;
          setTreeBlock(tx + bdx, h + trunkH, tz + bdz, W2.CHERRY_LOG, true);
          setTreeBlock(bx1, by1, bz1, W2.CHERRY_LOG, true);
          // Secondary counter-bough
          const bx2 = tx - bdx * 2;
          const bz2 = tz - bdz * 2;
          const by2 = h + trunkH;
          setTreeBlock(tx - bdx, h + trunkH - 1, tz - bdz, W2.CHERRY_LOG, true);
          setTreeBlock(bx2, by2, bz2, W2.CHERRY_LOG, true);

          const clouds = [
            { cx: bx1, cy: by1 + 1, cz: bz1, rad: 3 },
            { cx: bx2, cy: by2 + 1, cz: bz2, rad: 2 },
            { cx: tx, cy: h + trunkH + 2, cz: tz, rad: 2 },
          ];
          for (let c = 0; c < clouds.length; c++) {
            const cl = clouds[c];
            for (let dy = -1; dy <= 1; dy++) {
              const r = dy === 1 ? cl.rad - 1 : cl.rad;
              for (let dx = -r; dx <= r; dx++) {
                for (let dz = -r; dz <= r; dz++) {
                  if (dx * dx + dz * dz > r * r + 1) continue;
                  setTreeBlock(cl.cx + dx, cl.cy + dy, cl.cz + dz, W2.CHERRY_LEAVES, false);
                  if (dy === -1 && hash2(cl.cx + dx, cl.cz + dz, 340 + c) < 0.28) {
                    setTreeBlock(cl.cx + dx, cl.cy - 2, cl.cz + dz, W2.CHERRY_LEAVES, false);
                  }
                }
              }
            }
          }
        }
      }
    }
  };

  WorldGen.prototype._stampFlora = function (blocks, heights, biomes, cx, cz, meta) {
    const BLK = MC.BLOCKS;
    const B = getBiomes();
    const W2 = getW2Blocks();
    const hash2 = this.noise.hash2;
    const noise2 = this.noise.noise2;
    const x0 = cx * CHUNK_X;
    const z0 = cz * CHUNK_Z;

    for (let lz = 0; lz < CHUNK_Z; lz++) {
      for (let lx = 0; lx < CHUNK_X; lx++) {
        const colIdx = (lz << 4) | lx;
        const h = heights[colIdx];
        const wx = x0 + lx;
        const wz = z0 + lz;
        const biome = biomes[colIdx];

        // Swamp Lily Pads floating on shallow pools at SEA_LEVEL + 1
        if (biome === B.SWAMP && h < SEA_LEVEL) {
          const waterIdx = (SEA_LEVEL << 8) | colIdx;
          const aboveWaterIdx = ((SEA_LEVEL + 1) << 8) | colIdx;
          if (blocks[waterIdx] === BLK.WATER && blocks[aboveWaterIdx] === BLK.AIR) {
            if (hash2(wx, wz, 530) < 0.085) {
              blocks[aboveWaterIdx] = W2.LILY_PAD;
            }
          }
          continue;
        }

        if (h < SEA_LEVEL || h >= CHUNK_Y - 5) continue;

        const groundId = blocks[(h << 8) | colIdx];
        const aboveIdx = ((h + 1) << 8) | colIdx;
        if (blocks[aboveIdx] !== BLK.AIR) continue;

        // Sugar Cane right beside water at SEA_LEVEL
        if (h === SEA_LEVEL && (groundId === BLK.SAND || groundId === BLK.GRASS || groundId === BLK.DIRT)) {
          let nearWater = false;
          if (lx > 0 && blocks[(SEA_LEVEL << 8) | (lz << 4) | (lx - 1)] === BLK.WATER) nearWater = true;
          else if (lx < 15 && blocks[(SEA_LEVEL << 8) | (lz << 4) | (lx + 1)] === BLK.WATER) nearWater = true;
          else if (lz > 0 && blocks[(SEA_LEVEL << 8) | ((lz - 1) << 4) | lx] === BLK.WATER) nearWater = true;
          else if (lz < 15 && blocks[(SEA_LEVEL << 8) | ((lz + 1) << 4) | lx] === BLK.WATER) nearWater = true;

          if (nearWater && hash2(wx, wz, 501) < 0.09) {
            const caneH = 2 + (hash2(wx, wz, 502) < 0.5 ? 1 : 0);
            for (let k = 1; k <= caneH; k++) {
              const ci = ((h + k) << 8) | colIdx;
              if (blocks[ci] === BLK.AIR) blocks[ci] = BLK.SUGAR_CANE;
              else break;
            }
            continue;
          }
        }

        // Desert & Badlands Red Sand Cacti (spaced from solid neighbors)
        if (((biome === B.DESERT && groundId === BLK.SAND) || (biome === B.BADLANDS && groundId === W2.RED_SAND)) &&
            lx > 0 && lx < 15 && lz > 0 && lz < 15) {
          if (hash2(wx, wz, 510) < (biome === B.DESERT ? 0.0085 : 0.006)) {
            const y1 = h + 1;
            const clear =
              blocks[(y1 << 8) | (lz << 4) | (lx - 1)] === BLK.AIR &&
              blocks[(y1 << 8) | (lz << 4) | (lx + 1)] === BLK.AIR &&
              blocks[(y1 << 8) | ((lz - 1) << 4) | lx] === BLK.AIR &&
              blocks[(y1 << 8) | ((lz + 1) << 4) | lx] === BLK.AIR;
            if (clear) {
              const cactusH = 2 + (hash2(wx, wz, 511) < 0.45 ? 1 : 0);
              for (let k = 1; k <= cactusH; k++) {
                const ci = ((h + k) << 8) | colIdx;
                if (blocks[ci] === BLK.AIR) blocks[ci] = BLK.CACTUS;
                else break;
              }
            }
          }
          continue;
        }

        // Jungle Bamboo stalks & Melon patches
        if (biome === B.JUNGLE && groundId === BLK.GRASS) {
          const bambooPatch = noise2(wx * 0.06 + 19.3, wz * 0.06 - 47.1);
          if (bambooPatch > 0.14 && hash2(wx, wz, 540) < 0.22 && h < CHUNK_Y - 14) {
            const bamH = 4 + Math.floor(hash2(wx, wz, 541) * 8);
            let placedTop = 0;
            for (let k = 1; k <= bamH; k++) {
              const ci = ((h + k) << 8) | colIdx;
              if (blocks[ci] === BLK.AIR) {
                blocks[ci] = W2.BAMBOO;
                if (meta) meta[ci] = (k >= bamH - 1) ? 1 : 0; // leafy top
                placedTop = k;
              } else {
                if (placedTop > 0 && meta) meta[((h + placedTop) << 8) | colIdx] = 1;
                break;
              }
            }
            continue;
          }
          const melonPatch = noise2(wx * 0.09 - 72.4, wz * 0.09 + 31.8);
          if (melonPatch > 0.36 && hash2(wx, wz, 545) < 0.14) {
            blocks[aboveIdx] = W2.MELON;
            continue;
          }
        }

        // Grass, Poppies, and Dandelions on grass blocks
        if (groundId === BLK.GRASS) {
          const r = hash2(wx, wz, 520);
          const flowerPatch = noise2(wx * 0.055 + 81.2, wz * 0.055 - 43.9);
          if (biome === B.PLAINS) {
            if (flowerPatch > 0.35 && r < 0.09) {
              blocks[aboveIdx] = hash2(wx, wz, 521) < 0.48 ? BLK.POPPY : BLK.DANDELION;
            } else if (r < 0.24) {
              blocks[aboveIdx] = BLK.TALL_GRASS;
            }
          } else if (biome === B.SAVANNA) {
            if (r < 0.32) {
              blocks[aboveIdx] = BLK.TALL_GRASS;
            }
          } else if (biome === B.JUNGLE) {
            if (r < 0.28) {
              blocks[aboveIdx] = BLK.TALL_GRASS;
            }
          } else if (biome === B.CHERRY_GROVE) {
            if (r < 0.12) {
              blocks[aboveIdx] = hash2(wx, wz, 521) < 0.65 ? BLK.POPPY : BLK.DANDELION;
            } else if (r < 0.28) {
              blocks[aboveIdx] = BLK.TALL_GRASS;
            }
          } else if (biome === B.SWAMP) {
            if (r < 0.14) {
              blocks[aboveIdx] = BLK.TALL_GRASS;
            }
          } else if (biome === B.FOREST || biome === B.BIRCH_FOREST) {
            if (flowerPatch > 0.42 && r < 0.05) {
              blocks[aboveIdx] = hash2(wx, wz, 521) < 0.55 ? BLK.DANDELION : BLK.POPPY;
            } else if (r < 0.16) {
              blocks[aboveIdx] = BLK.TALL_GRASS;
            }
          } else if (biome === B.TAIGA || biome === B.MOUNTAINS) {
            if (r < 0.08) {
              blocks[aboveIdx] = BLK.TALL_GRASS;
            }
          }
        }
      }
    }
  };

  function isNaturalTerrainBlock(id, BLK) {
    const W2 = getW2Blocks();
    return id === BLK.STONE || id === BLK.DIRT || id === BLK.GRASS ||
           id === BLK.SAND || id === BLK.SANDSTONE || id === BLK.GRAVEL ||
           id === BLK.CLAY || id === BLK.SNOW || id === BLK.COBBLESTONE ||
           id === BLK.MOSSY_COBBLE || id === BLK.BEDROCK ||
           id === W2.TERRACOTTA || id === W2.RED_SAND;
  }

  function fillStilt(blocks, lx, lz, startY, blockId, BLK) {
    if (lx < 0 || lx >= CHUNK_X || lz < 0 || lz >= CHUNK_Z) return;
    const col = (lz << 4) | lx;
    for (let y = startY; y >= 4; y--) {
      const idx = (y << 8) | col;
      if (isNaturalTerrainBlock(blocks[idx], BLK)) break;
      blocks[idx] = blockId;
    }
  }

  function setLocalBlock(blocks, lx, y, lz, id, meta, metaVal) {
    if (lx < 0 || lx >= CHUNK_X || lz < 0 || lz >= CHUNK_Z || y < 1 || y >= CHUNK_Y - 1) return;
    const idx = (y << 8) | (lz << 4) | lx;
    blocks[idx] = id;
    if (meta) {
      meta[idx] = metaVal !== undefined ? (metaVal & 255) : 0;
    }
  }

  function makeLootSeed(seed, wx, wy, wz, salt) {
    let h = (seed | 0) ^ Math.imul(wx | 0, 374761393) ^ Math.imul(wy | 0, 1442695041) ^
            Math.imul(wz | 0, 668265263) ^ Math.imul(salt | 0, 2246822519);
    h = Math.imul(h ^ (h >>> 13), 1274126177);
    return (h ^ (h >>> 16)) >>> 0;
  }

  WorldGen.prototype._findApproxSpawnXZ = function () {
    const B = MC.BIOMES;
    for (let r = 0; r <= 256; r += 4) {
      const steps = r === 0 ? 1 : Math.max(8, Math.floor((2 * Math.PI * r) / 8));
      for (let i = 0; i < steps; i++) {
        const ang = (i / steps) * Math.PI * 2;
        const tx = Math.round(Math.cos(ang) * r);
        const tz = Math.round(Math.sin(ang) * r);
        const col = this.sampleColumn(tx, tz);
        if (
          col.height >= SEA_LEVEL + 2 &&
          col.height <= 74 &&
          (col.biome === B.PLAINS || col.biome === B.FOREST || col.biome === B.BIRCH_FOREST || col.biome === B.TAIGA)
        ) {
          return { x: tx, z: tz };
        }
      }
    }
    for (let r = 0; r <= 384; r += 6) {
      const steps = r === 0 ? 1 : Math.max(8, Math.floor((2 * Math.PI * r) / 10));
      for (let i = 0; i < steps; i++) {
        const ang = (i / steps) * Math.PI * 2;
        const tx = Math.round(Math.cos(ang) * r);
        const tz = Math.round(Math.sin(ang) * r);
        const col = this.sampleColumn(tx, tz);
        if (col.height >= SEA_LEVEL + 1 && col.biome !== B.OCEAN && col.biome !== B.RIVER) {
          return { x: tx, z: tz };
        }
      }
    }
    return { x: 0, z: 0 };
  };

  WorldGen.prototype.getGuaranteedVillageChunk = function () {
    if (this._guaranteedVillageChunk) return this._guaranteedVillageChunk;
    const B = MC.BIOMES;
    const sp = this._findApproxSpawnXZ();
    const scx = sp.x >> 4;
    const scz = sp.z >> 4;

    let fallback = null;
    let fallbackSpread = Infinity;

    const rings = [1, 2, 3, 0, 4, 5];
    for (let ri = 0; ri < rings.length; ri++) {
      const r = rings[ri];
      for (let dz = -r; dz <= r; dz++) {
        for (let dx = -r; dx <= r; dx++) {
          if (r > 0 && Math.abs(dx) !== r && Math.abs(dz) !== r) continue;
          const cx = scx + dx;
          const cz = scz + dz;
          const x0 = cx * CHUNK_X;
          const z0 = cz * CHUNK_Z;
          const c0 = this.sampleColumn(x0 + 7, z0 + 7);
          const c1 = this.sampleColumn(x0 + 4, z0 + 4);
          const c2 = this.sampleColumn(x0 + 10, z0 + 4);
          const c3 = this.sampleColumn(x0 + 4, z0 + 10);
          const c4 = this.sampleColumn(x0 + 10, z0 + 10);
          const minH = Math.min(c0.height, c1.height, c2.height, c3.height, c4.height);
          const maxH = Math.max(c0.height, c1.height, c2.height, c3.height, c4.height);
          const spread = maxH - minH;
          const okBiome = c0.biome === B.PLAINS || c0.biome === B.FOREST ||
                          c0.biome === B.BIRCH_FOREST || c0.biome === B.TAIGA;

          if (okBiome && minH >= SEA_LEVEL + 2 && maxH <= 76 && spread <= 5) {
            this._guaranteedVillageChunk = { cx, cz, wx: x0 + 7, wz: z0 + 7, type: 'village' };
            return this._guaranteedVillageChunk;
          }
          if (r <= 3 && c0.biome !== B.OCEAN && c0.biome !== B.RIVER && c0.height >= SEA_LEVEL + 1 && spread < fallbackSpread) {
            fallbackSpread = spread;
            fallback = { cx, cz, wx: x0 + 7, wz: z0 + 7, type: 'village' };
          }
        }
      }
    }

    this._guaranteedVillageChunk = fallback || { cx: scx + 1, cz: scz, wx: (scx + 1) * 16 + 7, wz: scz * 16 + 7, type: 'village' };
    return this._guaranteedVillageChunk;
  };

  WorldGen.prototype._stampVillageCottage = function (chunk, heights, cx, cz) {
    const BLK = MC.BLOCKS;
    const blocks = chunk.blocks;
    if (!chunk.meta) chunk.meta = new Uint8Array(CHUNK_X * CHUNK_Y * CHUNK_Z);
    const meta = chunk.meta;
    const x0 = cx * CHUNK_X;
    const z0 = cz * CHUNK_Z;
    const STAIRS_ID = BLK.OAK_STAIRS || 55;
    const BOOKSHELF_ID = BLK.BOOKSHELF || 57;
    const FARMLAND_ID = BLK.FARMLAND || 64;
    const WHEAT_ID = BLK.WHEAT || 65;

    // Sample average height across the 7x7 cottage footprint (lx=4..10, lz=4..10)
    let sumH = 0;
    let cnt = 0;
    for (let lz = 4; lz <= 10; lz++) {
      for (let lx = 4; lx <= 10; lx++) {
        sumH += heights[(lz << 4) | lx];
        cnt++;
      }
    }
    const fy = Math.max(SEA_LEVEL + 2, Math.min(CHUNK_Y - 12, Math.round(sumH / cnt)));

    // 1. Clear interior & roof headroom so trees/flora never clip through
    for (let y = fy + 1; y <= fy + 9; y++) {
      for (let lz = 3; lz <= 11; lz++) {
        for (let lx = 3; lx <= 11; lx++) {
          setLocalBlock(blocks, lx, y, lz, BLK.AIR, meta, 0);
        }
      }
    }
    // Clear entrance porch air
    for (let y = fy + 1; y <= fy + 4; y++) {
      for (let lx = 5; lx <= 9; lx++) {
        setLocalBlock(blocks, lx, y, 11, BLK.AIR, meta, 0);
        setLocalBlock(blocks, lx, y, 12, BLK.AIR, meta, 0);
      }
    }

    // 2. Cobblestone foundation + stilts + cozy Oak Planks interior floor
    for (let lz = 4; lz <= 10; lz++) {
      for (let lx = 4; lx <= 10; lx++) {
        const isEdge = lx === 4 || lx === 10 || lz === 4 || lz === 10;
        setLocalBlock(blocks, lx, fy, lz, isEdge ? BLK.COBBLESTONE : BLK.OAK_PLANKS, meta, 0);
        fillStilt(blocks, lx, lz, fy - 1, BLK.COBBLESTONE, BLK);
      }
    }

    // Front cobble doorstep and lantern post
    setLocalBlock(blocks, 7, fy, 11, BLK.COBBLESTONE, meta, 0);
    fillStilt(blocks, 7, 11, fy - 1, BLK.COBBLESTONE, BLK);
    setLocalBlock(blocks, 5, fy, 11, BLK.COBBLESTONE, meta, 0);
    fillStilt(blocks, 5, 11, fy - 1, BLK.COBBLESTONE, BLK);
    setLocalBlock(blocks, 5, fy + 1, 11, BLK.OAK_FENCE, meta, 0);
    setLocalBlock(blocks, 5, fy + 2, 11, BLK.TORCH, meta, 0);

    // 3. Walls (y = fy+1..fy+3): Oak Log corners, Oak Planks walls, Glass windows, 2-block Oak Door
    for (let dy = 1; dy <= 3; dy++) {
      const wy = fy + dy;
      for (let lz = 4; lz <= 10; lz++) {
        for (let lx = 4; lx <= 10; lx++) {
          const onX = lx === 4 || lx === 10;
          const onZ = lz === 4 || lz === 10;
          if (!onX && !onZ) continue;
          const isCorner = onX && onZ;
          setLocalBlock(blocks, lx, wy, lz, isCorner ? BLK.OAK_LOG : BLK.OAK_PLANKS, meta, 0);
        }
      }
    }

    // Glass windows at y = fy+2
    for (let t = 6; t <= 8; t++) {
      setLocalBlock(blocks, 4, fy + 2, t, BLK.GLASS, meta, 0);
      setLocalBlock(blocks, 10, fy + 2, t, BLK.GLASS, meta, 0);
      setLocalBlock(blocks, t, fy + 2, 4, BLK.GLASS, meta, 0);
    }
    setLocalBlock(blocks, 5, fy + 2, 10, BLK.GLASS, meta, 0);
    setLocalBlock(blocks, 9, fy + 2, 10, BLK.GLASS, meta, 0);

    // 2-block Oak Door at (7, fy+1..fy+2, 10) facing South (+Z -> meta 0 lower, meta 4 upper)
    setLocalBlock(blocks, 7, fy + 1, 10, BLK.OAK_DOOR_CLOSED, meta, 0);
    setLocalBlock(blocks, 7, fy + 2, 10, BLK.OAK_DOOR_CLOSED, meta, 4);

    // Exterior Wall Torches flanking the front door (mounted on -Z wall -> meta = 1)
    setLocalBlock(blocks, 6, fy + 2, 11, BLK.TORCH, meta, 1);
    setLocalBlock(blocks, 8, fy + 2, 11, BLK.TORCH, meta, 1);

    // 4. Pitched Stair Roof (Oak Stairs facing inward toward ridge) strictly inside [3..11]
    // West slope uses meta = 3 (+X), East slope uses meta = 2 (-X)
    // Eaves tier (fy + 4): lx = 3 (west stair), lx = 11 (east stair), gable walls at lz = 4, 10
    for (let lz = 3; lz <= 11; lz++) {
      setLocalBlock(blocks, 3, fy + 4, lz, STAIRS_ID, meta, 3);
      setLocalBlock(blocks, 11, fy + 4, lz, STAIRS_ID, meta, 2);
      if (lz === 4 || lz === 10) {
        for (let lx = 4; lx <= 10; lx++) {
          setLocalBlock(blocks, lx, fy + 4, lz, BLK.OAK_PLANKS, meta, 0);
        }
      } else if (lz > 4 && lz < 10) {
        setLocalBlock(blocks, 4, fy + 4, lz, BLK.OAK_PLANKS, meta, 0);
        setLocalBlock(blocks, 10, fy + 4, lz, BLK.OAK_PLANKS, meta, 0);
      }
    }
    // Second pitch tier (fy + 5): lx = 4 (west stair), lx = 10 (east stair)
    for (let lz = 3; lz <= 11; lz++) {
      setLocalBlock(blocks, 4, fy + 5, lz, STAIRS_ID, meta, 3);
      setLocalBlock(blocks, 10, fy + 5, lz, STAIRS_ID, meta, 2);
      if (lz === 4 || lz === 10) {
        for (let lx = 5; lx <= 9; lx++) {
          setLocalBlock(blocks, lx, fy + 5, lz, BLK.OAK_PLANKS, meta, 0);
        }
      }
    }
    // Third pitch tier (fy + 6): lx = 5 (west stair), lx = 9 (east stair)
    for (let lz = 3; lz <= 11; lz++) {
      setLocalBlock(blocks, 5, fy + 6, lz, STAIRS_ID, meta, 3);
      setLocalBlock(blocks, 9, fy + 6, lz, STAIRS_ID, meta, 2);
      if (lz === 4 || lz === 10) {
        for (let lx = 6; lx <= 8; lx++) {
          setLocalBlock(blocks, lx, fy + 6, lz, BLK.OAK_PLANKS, meta, 0);
        }
      }
    }
    // Upper pitch tier (fy + 7): lx = 6 (west stair), lx = 7 (planks), lx = 8 (east stair)
    for (let lz = 3; lz <= 11; lz++) {
      setLocalBlock(blocks, 6, fy + 7, lz, STAIRS_ID, meta, 3);
      setLocalBlock(blocks, 7, fy + 7, lz, BLK.OAK_PLANKS, meta, 0);
      setLocalBlock(blocks, 8, fy + 7, lz, STAIRS_ID, meta, 2);
    }
    // Ridge crest (fy + 8): Oak Slabs
    for (let lz = 3; lz <= 11; lz++) {
      setLocalBlock(blocks, 7, fy + 8, lz, BLK.OAK_SLAB, meta, 0);
    }

    // 5. Interior furnishings: Crafting Table, Furnace, Bookshelf, Bed, Wall Torch, and Loot Chest
    setLocalBlock(blocks, 5, fy + 1, 5, BLK.CRAFTING_TABLE, meta, 0);
    setLocalBlock(blocks, 6, fy + 1, 5, BLK.FURNACE, meta, 0); // faces South (+Z)
    setLocalBlock(blocks, 8, fy + 1, 5, BOOKSHELF_ID, meta, 0);
    setLocalBlock(blocks, 9, fy + 1, 5, BLK.BED, meta, 0);
    setLocalBlock(blocks, 9, fy + 2, 8, BLK.TORCH, meta, 4); // mounted on +X wall
    setLocalBlock(blocks, 5, fy + 1, 8, BLK.CHEST, meta, 3); // faces East (+X)

    // 6. Small hydrated Village Wheat Farm plot on West side (lx = 1..3, lz = 5..9)
    for (let lz = 5; lz <= 9; lz++) {
      for (let lx = 1; lx <= 3; lx++) {
        setLocalBlock(blocks, lx, fy + 1, lz, BLK.AIR, meta, 0);
        setLocalBlock(blocks, lx, fy + 2, lz, BLK.AIR, meta, 0);
        const isBorder = lz === 5 || lz === 9;
        if (isBorder) {
          setLocalBlock(blocks, lx, fy, lz, BLK.OAK_LOG, meta, 0);
        } else if (lx === 2) {
          setLocalBlock(blocks, lx, fy, lz, BLK.WATER, meta, 0);
        } else {
          setLocalBlock(blocks, lx, fy, lz, FARMLAND_ID, meta, 1);
          const stage = (lx + lz) % 2 === 0 ? 3 : 2;
          setLocalBlock(blocks, lx, fy + 1, lz, WHEAT_ID, meta, stage);
        }
        fillStilt(blocks, lx, lz, fy - 1, BLK.DIRT, BLK);
      }
    }

    if (!Array.isArray(chunk.pendingChests)) chunk.pendingChests = [];
    chunk.pendingChests.push(makePendingChest(this.seed, x0 + 5, fy + 1, z0 + 8, 'village', 7101));

    // 7. v4 Village Plaza Upgrades: Dirt Path crossroads, Central Bell post, Hay Bale stack & Biome accents
    const PATH_ID = BLK.PATH_BLOCK || 241;
    const BELL_ID = BLK.BELL || 239;
    const HAY_ID = BLK.HAY_BALE || 240;
    for (let lx = 0; lx <= 15; lx++) {
      setLocalBlock(blocks, lx, fy, 12, PATH_ID, meta, 0);
      setLocalBlock(blocks, lx, fy, 13, PATH_ID, meta, 0);
      setLocalBlock(blocks, lx, fy + 1, 12, BLK.AIR, meta, 0);
      setLocalBlock(blocks, lx, fy + 1, 13, BLK.AIR, meta, 0);
      fillStilt(blocks, lx, 12, fy - 1, BLK.DIRT, BLK);
      fillStilt(blocks, lx, 13, fy - 1, BLK.DIRT, BLK);
    }
    for (let lz = 0; lz <= 15; lz++) {
      if (lz >= 4 && lz <= 10) continue;
      setLocalBlock(blocks, 7, fy, lz, PATH_ID, meta, 0);
      setLocalBlock(blocks, 8, fy, lz, PATH_ID, meta, 0);
      setLocalBlock(blocks, 7, fy + 1, lz, BLK.AIR, meta, 0);
      setLocalBlock(blocks, 8, fy + 1, lz, BLK.AIR, meta, 0);
      fillStilt(blocks, 7, lz, fy - 1, BLK.DIRT, BLK);
      fillStilt(blocks, 8, lz, fy - 1, BLK.DIRT, BLK);
    }
    // Village Meeting Bell & Cobble Pedestal at (13, fy, 11)
    setLocalBlock(blocks, 13, fy, 11, BLK.COBBLESTONE, meta, 0);
    fillStilt(blocks, 13, 11, fy - 1, BLK.COBBLESTONE, BLK);
    setLocalBlock(blocks, 13, fy + 1, 11, BLK.OAK_FENCE, meta, 0);
    setLocalBlock(blocks, 13, fy + 2, 11, BELL_ID, meta, 0);
    // Hay Bale Stack beside farm/plaza at (12..13, fy+1, 7..8)
    setLocalBlock(blocks, 12, fy, 7, BLK.DIRT, meta, 0);
    setLocalBlock(blocks, 13, fy, 7, BLK.DIRT, meta, 0);
    setLocalBlock(blocks, 12, fy, 8, BLK.DIRT, meta, 0);
    fillStilt(blocks, 12, 7, fy - 1, BLK.DIRT, BLK);
    fillStilt(blocks, 13, 7, fy - 1, BLK.DIRT, BLK);
    fillStilt(blocks, 12, 8, fy - 1, BLK.DIRT, BLK);
    setLocalBlock(blocks, 12, fy + 1, 7, HAY_ID, meta, 0);
    setLocalBlock(blocks, 13, fy + 1, 7, HAY_ID, meta, 0);
    setLocalBlock(blocks, 12, fy + 1, 8, HAY_ID, meta, 0);
    setLocalBlock(blocks, 12, fy + 2, 7, HAY_ID, meta, 0);

    const bellPos = { x: x0 + 13.5, y: fy + 2, z: z0 + 11.5 };
    if (!Array.isArray(chunk.pendingMobs)) chunk.pendingMobs = [];
    chunk.pendingMobs.push(
      { type: 'villager', profession: 'farmer', homeBell: bellPos, wx: x0 + 2.5, wy: fy + 1.05, wz: z0 + 12.5 },
      { type: 'villager', profession: 'librarian', homeBell: bellPos, wx: x0 + 7.5, wy: fy + 1.05, wz: z0 + 7.5 },
      { type: 'villager', profession: 'blacksmith', homeBell: bellPos, wx: x0 + 10.5, wy: fy + 1.05, wz: z0 + 12.5 },
      { type: 'villager', profession: 'cleric', homeBell: bellPos, wx: x0 + 13.5, wy: fy + 1.05, wz: z0 + 13.5 },
      { type: 'iron_golem', homeBell: bellPos, wx: x0 + 11.5, wy: fy + 1.05, wz: z0 + 11.5 }
    );
  };

  // Biome-styled Village Satellite House / Farmstead / Workshop (stamps in cardinal chunks around village centers)
  WorldGen.prototype._stampVillageOutbuilding = function (chunk, heights, cx, cz, domBiome, wingIndex, bellPos) {
    const BLK = MC.BLOCKS;
    const B = getBiomes();
    const W2 = getW2Blocks();
    const blocks = chunk.blocks;
    if (!chunk.meta) chunk.meta = new Uint8Array(CHUNK_X * CHUNK_Y * CHUNK_Z);
    const meta = chunk.meta;
    const x0 = cx * CHUNK_X;
    const z0 = cz * CHUNK_Z;
    const PATH_ID = BLK.PATH_BLOCK || 241;
    const HAY_ID = BLK.HAY_BALE || 240;
    const FARMLAND_ID = BLK.FARMLAND || 64;
    const WHEAT_ID = BLK.WHEAT || 65;

    // Select biome-authentic architectural palette (Plains, Savanna, Desert, Taiga)
    let wallBlk = BLK.OAK_PLANKS;
    let cornerBlk = BLK.OAK_LOG;
    let roofBlk = BLK.OAK_STAIRS || 55;
    let floorBlk = BLK.OAK_PLANKS;
    let baseBlk = BLK.COBBLESTONE;
    let flatRoof = false;
    if (domBiome === B.DESERT) {
      wallBlk = BLK.SANDSTONE;
      cornerBlk = W2.TERRACOTTA || BLK.SANDSTONE;
      roofBlk = BLK.SANDSTONE;
      floorBlk = BLK.SANDSTONE;
      baseBlk = BLK.SANDSTONE;
      flatRoof = true;
    } else if (domBiome === B.SAVANNA) {
      wallBlk = W2.ACACIA_PLANKS || BLK.OAK_PLANKS;
      cornerBlk = W2.ACACIA_LOG || BLK.OAK_LOG;
      roofBlk = BLK.OAK_SLAB;
      floorBlk = W2.ACACIA_PLANKS || BLK.OAK_PLANKS;
      baseBlk = BLK.COBBLESTONE;
    } else if (domBiome === B.TAIGA) {
      wallBlk = BLK.SPRUCE_PLANKS;
      cornerBlk = BLK.SPRUCE_LOG;
      roofBlk = BLK.COBBLE_STAIRS || 56;
      floorBlk = BLK.SPRUCE_PLANKS;
      baseBlk = BLK.COBBLESTONE;
    }

    let sumH = 0, cnt = 0;
    for (let lz = 4; lz <= 10; lz++) {
      for (let lx = 4; lx <= 10; lx++) {
        sumH += heights[(lz << 4) | lx];
        cnt++;
      }
    }
    const fy = Math.max(SEA_LEVEL + 2, Math.min(CHUNK_Y - 12, Math.round(sumH / cnt)));

    // Clear building headroom
    for (let y = fy + 1; y <= fy + 7; y++) {
      for (let lz = 3; lz <= 11; lz++) {
        for (let lx = 3; lx <= 11; lx++) {
          setLocalBlock(blocks, lx, y, lz, BLK.AIR, meta, 0);
        }
      }
    }

    // Foundation + Floor
    for (let lz = 4; lz <= 10; lz++) {
      for (let lx = 4; lx <= 10; lx++) {
        const edge = lx === 4 || lx === 10 || lz === 4 || lz === 10;
        setLocalBlock(blocks, lx, fy, lz, edge ? baseBlk : floorBlk, meta, 0);
        fillStilt(blocks, lx, lz, fy - 1, baseBlk, BLK);
      }
    }

    // Walls (y = fy+1..fy+3)
    for (let dy = 1; dy <= 3; dy++) {
      for (let lz = 4; lz <= 10; lz++) {
        for (let lx = 4; lx <= 10; lx++) {
          const onX = lx === 4 || lx === 10;
          const onZ = lz === 4 || lz === 10;
          if (!onX && !onZ) continue;
          const corner = onX && onZ;
          setLocalBlock(blocks, lx, fy + dy, lz, corner ? cornerBlk : wallBlk, meta, 0);
        }
      }
    }
    // Windows + Door
    setLocalBlock(blocks, 4, fy + 2, 7, BLK.GLASS, meta, 0);
    setLocalBlock(blocks, 10, fy + 2, 7, BLK.GLASS, meta, 0);
    setLocalBlock(blocks, 7, fy + 2, 4, BLK.GLASS, meta, 0);
    setLocalBlock(blocks, 7, fy + 1, 10, BLK.OAK_DOOR_CLOSED, meta, 0);
    setLocalBlock(blocks, 7, fy + 2, 10, BLK.OAK_DOOR_CLOSED, meta, 4);
    setLocalBlock(blocks, 6, fy + 2, 11, BLK.TORCH, meta, 1);

    // Roof
    if (flatRoof) {
      for (let lz = 4; lz <= 10; lz++) {
        for (let lx = 4; lx <= 10; lx++) {
          setLocalBlock(blocks, lx, fy + 4, lz, roofBlk, meta, 0);
          if ((lx === 4 || lx === 10 || lz === 4 || lz === 10) && ((lx + lz) % 2 === 0)) {
            setLocalBlock(blocks, lx, fy + 5, lz, roofBlk, meta, 0);
          }
        }
      }
    } else {
      for (let lz = 3; lz <= 11; lz++) {
        for (let lx = 3; lx <= 11; lx++) {
          const dist = Math.abs(lx - 7);
          const ry = fy + 4 + Math.max(0, 3 - dist);
          if (dist === 4) setLocalBlock(blocks, lx, fy + 4, lz, roofBlk, meta, lx < 7 ? 3 : 2);
          else setLocalBlock(blocks, lx, Math.min(fy + 6, ry), lz, dist === 0 ? BLK.OAK_SLAB : wallBlk, meta, 0);
        }
      }
    }

    // Interior furnishings by wing specialty (0=Blacksmith, 1=Library, 2=Fletcher, 3=Farmhouse/Cleric)
    setLocalBlock(blocks, 9, fy + 1, 5, BLK.BED, meta, 0);
    setLocalBlock(blocks, 8, fy + 2, 8, BLK.TORCH, meta, 0);
    const profList = ['blacksmith', 'librarian', 'fletcher', 'farmer'];
    const prof = profList[wingIndex & 3];
    if (wingIndex === 0) {
      setLocalBlock(blocks, 5, fy + 1, 5, BLK.FURNACE, meta, 0);
      setLocalBlock(blocks, 6, fy + 1, 5, W2.ANVIL || BLK.COBBLESTONE, meta, 0);
      setLocalBlock(blocks, 5, fy + 1, 8, BLK.CHEST, meta, 3);
      if (!Array.isArray(chunk.pendingChests)) chunk.pendingChests = [];
      chunk.pendingChests.push(makePendingChest(this.seed, x0 + 5, fy + 1, z0 + 8, 'village', 7111));
    } else if (wingIndex === 1) {
      for (let bx = 5; bx <= 7; bx++) {
        setLocalBlock(blocks, bx, fy + 1, 5, W2.BOOKSHELF || BLK.BOOKSHELF, meta, 0);
        setLocalBlock(blocks, bx, fy + 2, 5, W2.BOOKSHELF || BLK.BOOKSHELF, meta, 0);
      }
      setLocalBlock(blocks, 5, fy + 1, 8, BLK.CRAFTING_TABLE, meta, 0);
    } else if (wingIndex === 2) {
      setLocalBlock(blocks, 5, fy + 1, 5, BLK.CRAFTING_TABLE, meta, 0);
      setLocalBlock(blocks, 6, fy + 1, 5, BLK.CHEST, meta, 0);
      if (!Array.isArray(chunk.pendingChests)) chunk.pendingChests = [];
      chunk.pendingChests.push(makePendingChest(this.seed, x0 + 6, fy + 1, z0 + 5, 'village', 7112));
    } else {
      setLocalBlock(blocks, 5, fy + 1, 5, W2.BREWING_STAND || BLK.CRAFTING_TABLE, meta, 0);
      // Side wheat farm + hay bale stack
      for (let lz = 5; lz <= 9; lz++) {
        for (let lx = 12; lx <= 14; lx++) {
          setLocalBlock(blocks, lx, fy + 1, lz, BLK.AIR, meta, 0);
          if (lx === 13) setLocalBlock(blocks, lx, fy, lz, BLK.WATER, meta, 0);
          else {
            setLocalBlock(blocks, lx, fy, lz, FARMLAND_ID, meta, 1);
            setLocalBlock(blocks, lx, fy + 1, lz, WHEAT_ID, meta, 3);
          }
          fillStilt(blocks, lx, lz, fy - 1, BLK.DIRT, BLK);
        }
      }
      setLocalBlock(blocks, 2, fy + 1, 7, HAY_ID, meta, 0);
      setLocalBlock(blocks, 2, fy + 1, 8, HAY_ID, meta, 0);
    }

    // Connecting Dirt Path road back toward central Bell Plaza
    for (let t = 0; t <= 15; t++) {
      if (wingIndex === 0 || wingIndex === 1) {
        setLocalBlock(blocks, t, fy, 12, PATH_ID, meta, 0);
        setLocalBlock(blocks, t, fy + 1, 12, BLK.AIR, meta, 0);
        fillStilt(blocks, t, 12, fy - 1, BLK.DIRT, BLK);
      } else {
        if (t >= 4 && t <= 10) continue;
        setLocalBlock(blocks, 7, fy, t, PATH_ID, meta, 0);
        setLocalBlock(blocks, 7, fy + 1, t, BLK.AIR, meta, 0);
        fillStilt(blocks, 7, t, fy - 1, BLK.DIRT, BLK);
      }
    }

    if (!Array.isArray(chunk.pendingMobs)) chunk.pendingMobs = [];
    chunk.pendingMobs.push(
      { type: 'villager', profession: prof, homeBell: bellPos || { x: x0 + 7.5, y: fy + 2, z: z0 + 12.5 }, wx: x0 + 7.5, wy: fy + 1.05, wz: z0 + 11.5 }
    );
  };

  WorldGen.prototype._stampDesertPyramid = function (chunk, heights, cx, cz) {
    const BLK = MC.BLOCKS;
    const blocks = chunk.blocks;
    const x0 = cx * CHUNK_X;
    const z0 = cz * CHUNK_Z;

    // 11x11 stepped sandstone pyramid inside lx=2..12, lz=2..12
    let sumH = 0;
    let cnt = 0;
    for (let lz = 2; lz <= 12; lz++) {
      for (let lx = 2; lx <= 12; lx++) {
        sumH += heights[(lz << 4) | lx];
        cnt++;
      }
    }
    const by = Math.max(SEA_LEVEL + 1, Math.min(CHUNK_Y - 12, Math.round(sumH / cnt)));

    // Clear above base
    for (let y = by + 1; y <= by + 8; y++) {
      for (let lz = 2; lz <= 12; lz++) {
        for (let lx = 2; lx <= 12; lx++) {
          setLocalBlock(blocks, lx, y, lz, BLK.AIR);
        }
      }
    }

    // Solid sandstone base floor + stilts down to terrain
    for (let lz = 2; lz <= 12; lz++) {
      for (let lx = 2; lx <= 12; lx++) {
        setLocalBlock(blocks, lx, by, lz, BLK.SANDSTONE);
        fillStilt(blocks, lx, lz, by - 1, BLK.SANDSTONE, BLK);
      }
    }

    // Stepped hollow pyramid tiers (rad 5 -> 0 across y = by+1..by+6)
    for (let tier = 0; tier <= 5; tier++) {
      const rad = 5 - tier;
      const wy = by + 1 + tier;
      for (let dz = -rad; dz <= rad; dz++) {
        for (let dx = -rad; dx <= rad; dx++) {
          const isShell = rad <= 1 || Math.abs(dx) === rad || Math.abs(dz) === rad;
          if (isShell) {
            setLocalBlock(blocks, 7 + dx, wy, 7 + dz, BLK.SANDSTONE);
          }
        }
      }
    }

    // Arched doorway on +Z face + clear entrance step
    setLocalBlock(blocks, 7, by + 1, 12, BLK.AIR);
    setLocalBlock(blocks, 7, by + 2, 12, BLK.AIR);
    setLocalBlock(blocks, 7, by + 1, 11, BLK.AIR);
    setLocalBlock(blocks, 7, by + 2, 11, BLK.AIR);
    setLocalBlock(blocks, 7, by, 13, BLK.SANDSTONE);
    fillStilt(blocks, 7, 13, by - 1, BLK.SANDSTONE, BLK);
    setLocalBlock(blocks, 7, by + 1, 13, BLK.AIR);
    setLocalBlock(blocks, 7, by + 2, 13, BLK.AIR);
    setLocalBlock(blocks, 7, by + 3, 13, BLK.AIR);

    // Interior torches & treasure chest
    setLocalBlock(blocks, 5, by + 1, 5, BLK.TORCH);
    setLocalBlock(blocks, 9, by + 1, 5, BLK.TORCH);
    setLocalBlock(blocks, 5, by + 1, 9, BLK.TORCH);
    setLocalBlock(blocks, 9, by + 1, 9, BLK.TORCH);
    setLocalBlock(blocks, 7, by + 1, 7, BLK.CHEST);

    if (!Array.isArray(chunk.pendingChests)) chunk.pendingChests = [];
    chunk.pendingChests.push(makePendingChest(this.seed, x0 + 7, by + 1, z0 + 7, 'desert_temple', 7201));
  };

  WorldGen.prototype._stampDungeon = function (chunk, dy, cx, cz) {
    const BLK = MC.BLOCKS;
    const blocks = chunk.blocks;
    const hash3 = this.noise.hash3;
    const x0 = cx * CHUNK_X;
    const z0 = cz * CHUNK_Z;

    // 7x7x5 underground Mossy Cobble + Cobblestone chamber inside lx=4..10, lz=4..10
    for (let y = dy; y <= dy + 4; y++) {
      for (let lz = 4; lz <= 10; lz++) {
        for (let lx = 4; lx <= 10; lx++) {
          const isFloor = y === dy;
          const isCeil = y === dy + 4;
          const isWall = lx === 4 || lx === 10 || lz === 4 || lz === 10;
          if (isFloor) {
            const mossy = hash3(x0 + lx, y, z0 + lz, 7310) < 0.62;
            setLocalBlock(blocks, lx, y, lz, mossy ? BLK.MOSSY_COBBLE : BLK.COBBLESTONE);
          } else if (isWall || isCeil) {
            const mossy = hash3(x0 + lx, y, z0 + lz, 7311) < 0.30;
            setLocalBlock(blocks, lx, y, lz, mossy ? BLK.MOSSY_COBBLE : BLK.COBBLESTONE);
          } else {
            setLocalBlock(blocks, lx, y, lz, BLK.AIR);
          }
        }
      }
    }

    // Central torch and corner treasure chest
    setLocalBlock(blocks, 7, dy + 1, 7, BLK.TORCH);
    setLocalBlock(blocks, 5, dy + 1, 5, BLK.CHEST);

    if (!Array.isArray(chunk.pendingChests)) chunk.pendingChests = [];
    chunk.pendingChests.push(makePendingChest(this.seed, x0 + 5, dy + 1, z0 + 5, 'dungeon', 7301));
  };

  WorldGen.prototype._stampWitchHut = function (chunk, heights, cx, cz) {
    const BLK = MC.BLOCKS;
    const W2 = getW2Blocks();
    const blocks = chunk.blocks;
    if (!chunk.meta) chunk.meta = new Uint8Array(CHUNK_X * CHUNK_Y * CHUNK_Z);
    const meta = chunk.meta;
    const x0 = cx * CHUNK_X;
    const z0 = cz * CHUNK_Z;

    let sumH = 0;
    let cnt = 0;
    for (let lz = 4; lz <= 10; lz++) {
      for (let lx = 5; lx <= 9; lx++) {
        sumH += Math.max(SEA_LEVEL, heights[(lz << 4) | lx]);
        cnt++;
      }
    }
    const floorY = Math.max(SEA_LEVEL + 2, Math.min(CHUNK_Y - 10, Math.round(sumH / cnt) + 2));

    // Clear headroom above stilts so drooping swamp trees never clip into the hut
    for (let y = floorY; y <= floorY + 7; y++) {
      for (let lz = 3; lz <= 11; lz++) {
        for (let lx = 4; lx <= 10; lx++) {
          setLocalBlock(blocks, lx, y, lz, BLK.AIR, meta, 0);
        }
      }
    }

    // 4 Oak Log stilts descending down through swamp water to solid ground
    const stilts = [[5, 4], [9, 4], [5, 10], [9, 10]];
    for (let i = 0; i < stilts.length; i++) {
      const sx = stilts[i][0];
      const sz = stilts[i][1];
      setLocalBlock(blocks, sx, floorY, sz, BLK.OAK_LOG, meta, 0);
      fillStilt(blocks, sx, sz, floorY - 1, BLK.OAK_LOG, BLK);
    }

    // Spruce Planks platform floor (lx=5..9, lz=4..10)
    for (let lz = 4; lz <= 10; lz++) {
      for (let lx = 5; lx <= 9; lx++) {
        setLocalBlock(blocks, lx, floorY, lz, BLK.SPRUCE_PLANKS, meta, 0);
      }
    }

    // Front porch fence railing at lz=10 (opening at lx=7)
    setLocalBlock(blocks, 5, floorY + 1, 10, BLK.OAK_FENCE, meta, 0);
    setLocalBlock(blocks, 6, floorY + 1, 10, BLK.OAK_FENCE, meta, 0);
    setLocalBlock(blocks, 8, floorY + 1, 10, BLK.OAK_FENCE, meta, 0);
    setLocalBlock(blocks, 9, floorY + 1, 10, BLK.OAK_FENCE, meta, 0);
    setLocalBlock(blocks, 5, floorY + 2, 10, BLK.OAK_FENCE, meta, 0);
    setLocalBlock(blocks, 9, floorY + 2, 10, BLK.OAK_FENCE, meta, 0);

    // Cabin walls (lx=5..9, lz=4..8, y=floorY+1..floorY+3)
    for (let dy = 1; dy <= 3; dy++) {
      const wy = floorY + dy;
      for (let lz = 4; lz <= 8; lz++) {
        for (let lx = 5; lx <= 9; lx++) {
          const onX = lx === 5 || lx === 9;
          const onZ = lz === 4 || lz === 8;
          if (!onX && !onZ) continue;
          const isCorner = onX && onZ;
          setLocalBlock(blocks, lx, wy, lz, isCorner ? BLK.OAK_LOG : BLK.SPRUCE_PLANKS, meta, 0);
        }
      }
    }

    // Front doorway at (7, floorY+1..2, 8) and swamp-facing windows
    setLocalBlock(blocks, 7, floorY + 1, 8, BLK.AIR, meta, 0);
    setLocalBlock(blocks, 7, floorY + 2, 8, BLK.AIR, meta, 0);
    setLocalBlock(blocks, 5, floorY + 2, 6, BLK.OAK_FENCE, meta, 0);
    setLocalBlock(blocks, 9, floorY + 2, 6, BLK.OAK_FENCE, meta, 0);
    setLocalBlock(blocks, 7, floorY + 2, 4, BLK.GLASS, meta, 0);

    // Overhanging pitched roof (Spruce Planks + Oak Stairs)
    for (let lz = 3; lz <= 10; lz++) {
      setLocalBlock(blocks, 4, floorY + 4, lz, W2.OAK_STAIRS, meta, 3);
      setLocalBlock(blocks, 10, floorY + 4, lz, W2.OAK_STAIRS, meta, 2);
      for (let lx = 5; lx <= 9; lx++) {
        setLocalBlock(blocks, lx, floorY + 4, lz, BLK.SPRUCE_PLANKS, meta, 0);
      }
    }
    for (let lz = 4; lz <= 9; lz++) {
      for (let lx = 6; lx <= 8; lx++) {
        setLocalBlock(blocks, lx, floorY + 5, lz, BLK.SPRUCE_PLANKS, meta, 0);
      }
    }

    // Interior furnishings: Crafting Table, Brewing Stand (cauldron station), Loot Chest, Lantern/Torch
    setLocalBlock(blocks, 6, floorY + 1, 5, BLK.CRAFTING_TABLE, meta, 0);
    setLocalBlock(blocks, 8, floorY + 1, 5, W2.BREWING_STAND, meta, 0);
    setLocalBlock(blocks, 6, floorY + 1, 7, BLK.CHEST, meta, 3);
    setLocalBlock(blocks, 8, floorY + 3, 6, W2.LANTERN, meta, 1);

    if (!Array.isArray(chunk.pendingChests)) chunk.pendingChests = [];
    chunk.pendingChests.push(makePendingChest(this.seed, x0 + 6, floorY + 1, z0 + 7, 'witch_hut', 7401));

    if (!Array.isArray(chunk.pendingMobs)) chunk.pendingMobs = [];
    chunk.pendingMobs.push({
      type: 'witch',
      wx: x0 + 7.5,
      wy: floorY + 1.05,
      wz: z0 + 6.5,
    });

    if (!Array.isArray(chunk.structures)) chunk.structures = [];
    chunk.structures.push({
      type: 'witch_hut',
      wx: x0 + 7,
      wy: floorY + 1,
      wz: z0 + 6,
    });
  };

  WorldGen.prototype._stampStronghold = function (chunk, sh, cx, cz) {
    const x0 = cx * CHUNK_X;
    const z0 = cz * CHUNK_Z;
    // Stronghold footprint spans ox in [-16..20], oz in [-7..13] relative to (sh.wx, sh.wy=22, sh.wz)
    if (x0 + CHUNK_X - 1 < sh.wx - 16 || x0 > sh.wx + 20 ||
        z0 + CHUNK_Z - 1 < sh.wz - 7 || z0 > sh.wz + 13) {
      return;
    }

    const BLK = MC.BLOCKS;
    const W2 = getW2Blocks();
    const blocks = chunk.blocks;
    if (!chunk.meta) chunk.meta = new Uint8Array(CHUNK_X * CHUNK_Y * CHUNK_Z);
    const meta = chunk.meta;
    const sx = sh.wx;
    const sy = sh.wy; // 22
    const sz = sh.wz;
    const seed = this.seed;

    function brickMeta(ox, oy, oz) {
      const r = detHash2(sx + ox, (sz + oz) * 31 + oy, seed, 8810);
      return r < 0.58 ? 0 : (r < 0.80 ? 1 : 2); // 0=regular, 1=mossy, 2=cracked
    }

    function setW(ox, oy, oz, id, mv) {
      const lx = (sx + ox) - x0;
      const lz = (sz + oz) - z0;
      const wy = sy + oy;
      if (lx < 0 || lx >= CHUNK_X || lz < 0 || lz >= CHUNK_Z || wy < 2 || wy >= CHUNK_Y - 2) return;
      setLocalBlock(blocks, lx, wy, lz, id, meta, mv !== undefined ? mv : 0);
    }

    function setBrick(ox, oy, oz) {
      setW(ox, oy, oz, W2.STONE_BRICKS, brickMeta(ox, oy, oz));
    }

    function addChest(ox, oy, oz, lootTable, salt, facingMeta) {
      const wx = sx + ox;
      const wy = sy + oy;
      const wz = sz + oz;
      const lx = wx - x0;
      const lz = wz - z0;
      if (lx < 0 || lx >= CHUNK_X || lz < 0 || lz >= CHUNK_Z || wy < 2 || wy >= CHUNK_Y - 2) return;
      setLocalBlock(blocks, lx, wy, lz, BLK.CHEST, meta, facingMeta || 0);
      if (!Array.isArray(chunk.pendingChests)) chunk.pendingChests = [];
      chunk.pendingChests.push(makePendingChest(seed, wx, wy, wz, lootTable, salt));
    }

    // --- 1. End Portal Room (ox = -5..5, oz = -5..5, oy = -3..6) ---
    for (let oy = -3; oy <= 6; oy++) {
      for (let oz = -5; oz <= 5; oz++) {
        for (let ox = -5; ox <= 5; ox++) {
          const isShell = ox === -5 || ox === 5 || oz === -5 || oz === 5 || oy === -3 || oy === 6;
          if (isShell) {
            setBrick(ox, oy, oz);
          } else if (oy <= -1) {
            // Solid floor foundation except central lava basin and side lava channels
            setBrick(ox, oy, oz);
          } else {
            setW(ox, oy, oz, BLK.AIR, 0);
          }
        }
      }
    }

    // Central Lava Pit directly under the 3x3 End Portal interior (oy = -2..-1)
    for (let oz = -1; oz <= 1; oz++) {
      for (let ox = -1; ox <= 1; ox++) {
        setW(ox, -2, oz, BLK.LAVA, 0);
        setW(ox, -1, oz, BLK.LAVA, 0);
      }
    }

    // Side lava channels behind Iron Bars grates
    for (let oz = -1; oz <= 1; oz++) {
      setW(-4, -1, oz, BLK.LAVA, 0);
      setW(4, -1, oz, BLK.LAVA, 0);
      for (let oy = 0; oy <= 2; oy++) {
        setW(-3, oy, oz, W2.IRON_BARS, 0);
        setW(3, oy, oz, W2.IRON_BARS, 0);
      }
    }

    // 5x5 Ring of 12 END_PORTAL_FRAME at oy = 0 (y = 22), with 1..3 deterministically pre-filled with Eyes
    const frames = [
      { ox: -1, oz: -2, facing: 0 }, { ox: 0, oz: -2, facing: 0 }, { ox: 1, oz: -2, facing: 0 },
      { ox: 2, oz: -1, facing: 2 },  { ox: 2, oz: 0, facing: 2 },  { ox: 2, oz: 1, facing: 2 },
      { ox: -1, oz: 2, facing: 1 },  { ox: 0, oz: 2, facing: 1 },  { ox: 1, oz: 2, facing: 1 },
      { ox: -2, oz: -1, facing: 3 }, { ox: -2, oz: 0, facing: 3 }, { ox: -2, oz: 1, facing: 3 },
    ];
    const preFillRng = detRng((seed ^ Math.imul((sh.index | 0) + 1, 9973)) >>> 0);
    const preFillCount = 1 + Math.floor(preFillRng() * 3); // 1..3 Eyes pre-filled
    const filledSet = new Set();
    while (filledSet.size < preFillCount) {
      filledSet.add(Math.floor(preFillRng() * 12));
    }
    for (let i = 0; i < frames.length; i++) {
      const f = frames[i];
      const fMeta = f.facing | (filledSet.has(i) ? 4 : 0);
      setW(f.ox, 0, f.oz, W2.END_PORTAL_FRAME, fMeta);
    }

    // Approach steps & portal-room corner pillars + hanging lanterns
    for (let ox = -1; ox <= 1; ox++) {
      setW(ox, 0, 3, W2.COBBLE_STAIRS, 1); // ascending toward -Z
    }
    const corners = [[-4, -4], [4, -4], [-4, 4], [4, 4]];
    for (let i = 0; i < corners.length; i++) {
      const cxp = corners[i][0];
      const czp = corners[i][1];
      for (let oy = 0; oy <= 5; oy++) setBrick(cxp, oy, czp);
      setW(cxp > 0 ? cxp - 1 : cxp + 1, 5, czp > 0 ? czp - 1 : czp + 1, W2.LANTERN, 1);
    }

    // Arched Doorways connecting Portal Room to South, East, and West corridors
    for (let oy = 0; oy <= 3; oy++) {
      for (let t = -1; t <= 1; t++) {
        if (oy === 3 && Math.abs(t) === 1) continue; // arch top
        setW(t, oy, 5, BLK.AIR, 0);   // South doorway
        setW(5, oy, t, BLK.AIR, 0);   // East doorway -> Library
        setW(-5, oy, t, BLK.AIR, 0);  // West doorway -> Stair/Cell wing
      }
    }

    // --- 2. South Arched Corridor (ox = -2..2, oz = 6..13, oy = -1..4) ---
    for (let oz = 6; oz <= 13; oz++) {
      for (let oy = -1; oy <= 4; oy++) {
        for (let ox = -2; ox <= 2; ox++) {
          const isWall = ox === -2 || ox === 2 || oy === -1 || oy === 4 || oz === 13;
          const isArchCorner = oy === 3 && Math.abs(ox) === 1 && (oz === 7 || oz === 10 || oz === 12);
          if (isWall || isArchCorner) {
            setBrick(ox, oy, oz);
          } else {
            setW(ox, oy, oz, BLK.AIR, 0);
          }
        }
      }
      if (oz === 8 || oz === 11) {
        setW(-2, 1, oz, W2.IRON_BARS, 0);
        setW(2, 1, oz, W2.IRON_BARS, 0);
        setW(-1, 2, oz, BLK.TORCH, 3);
      }
    }
    addChest(1, 0, 12, 'stronghold', 8831, 1);

    // --- 3. East Arched Corridor (ox = 6..9, oz = -2..2, oy = -1..4) ---
    for (let ox = 6; ox <= 9; ox++) {
      for (let oy = -1; oy <= 4; oy++) {
        for (let oz = -2; oz <= 2; oz++) {
          const isWall = oz === -2 || oz === 2 || oy === -1 || oy === 4;
          const isArchCorner = oy === 3 && Math.abs(oz) === 1 && (ox === 7 || ox === 9);
          if (isWall || isArchCorner) {
            setBrick(ox, oy, oz);
          } else {
            setW(ox, oy, oz, BLK.AIR, 0);
          }
        }
      }
    }
    setW(7, 2, -1, BLK.TORCH, 1);
    setW(8, 2, 1, BLK.TORCH, 2);

    // --- 4. West Arched Corridor & Barred Cell Chamber (ox = -16..-6, oz = -3..3, oy = -1..5) ---
    for (let ox = -11; ox <= -6; ox++) {
      for (let oy = -1; oy <= 4; oy++) {
        for (let oz = -2; oz <= 2; oz++) {
          const isWall = oz === -2 || oz === 2 || oy === -1 || oy === 4;
          const isArchCorner = oy === 3 && Math.abs(oz) === 1 && (ox === -7 || ox === -10);
          if (isWall || isArchCorner) {
            setBrick(ox, oy, oz);
          } else {
            setW(ox, oy, oz, BLK.AIR, 0);
          }
        }
      }
    }
    setW(-8, 2, -1, BLK.TORCH, 1);
    // West Chamber (ox = -16..-12, oz = -3..3, oy = -1..5) with Iron Bars jail cells & chest
    for (let oy = -1; oy <= 5; oy++) {
      for (let oz = -3; oz <= 3; oz++) {
        for (let ox = -16; ox <= -12; ox++) {
          const isShell = ox === -16 || ox === -12 || oz === -3 || oz === 3 || oy === -1 || oy === 5;
          if (isShell) {
            setBrick(ox, oy, oz);
          } else {
            setW(ox, oy, oz, BLK.AIR, 0);
          }
        }
      }
    }
    for (let oy = 0; oy <= 2; oy++) {
      for (let oz = -1; oz <= 1; oz++) {
        setW(-12, oy, oz, BLK.AIR, 0);
      }
      setW(-14, oy, -2, W2.IRON_BARS, 0);
      setW(-13, oy, -2, W2.IRON_BARS, 0);
    }
    setW(-15, 2, 0, BLK.TORCH, 3);
    addChest(-15, 0, 2, 'stronghold', 8832, 3);

    // --- 5. Grand 2-Story Bookshelf & Iron Bars Library (ox = 10..20, oz = -6..6, oy = -1..8) ---
    for (let oy = -1; oy <= 8; oy++) {
      for (let oz = -6; oz <= 6; oz++) {
        for (let ox = 10; ox <= 20; ox++) {
          const isShell = ox === 10 || ox === 20 || oz === -6 || oz === 6 || oy === -1 || oy === 8;
          if (isShell) {
            setBrick(ox, oy, oz);
          } else {
            setW(ox, oy, oz, BLK.AIR, 0);
          }
        }
      }
    }
    // Library arched entrance doorway from East corridor (ox = 10, oz = -1..1, oy = 0..3)
    for (let oy = 0; oy <= 3; oy++) {
      for (let oz = -1; oz <= 1; oz++) {
        if (oy === 3 && Math.abs(oz) === 1) continue;
        setW(10, oy, oz, BLK.AIR, 0);
      }
    }

    // Ground Floor Bookshelf stacks (oy = 0..2)
    for (let ox = 12; ox <= 19; ox++) {
      if (ox === 15) continue; // aisle gap
      for (let oy = 0; oy <= 2; oy++) {
        setW(ox, oy, -5, W2.BOOKSHELF, 0);
        setW(ox, oy, 5, W2.BOOKSHELF, 0);
      }
    }
    const aisleXs = [13, 17];
    for (let i = 0; i < aisleXs.length; i++) {
      const ax = aisleXs[i];
      for (let oy = 0; oy <= 2; oy++) {
        setW(ax, oy, -3, W2.BOOKSHELF, 0);
        setW(ax, oy, -2, W2.BOOKSHELF, 0);
        setW(ax, oy, 2, W2.BOOKSHELF, 0);
        setW(ax, oy, 3, W2.BOOKSHELF, 0);
      }
    }

    // 2nd-Story Oak Planks Mezzanine Balcony (oy = 3) with Iron Bars railings (oy = 4)
    for (let oz = -5; oz <= 5; oz++) {
      for (let ox = 11; ox <= 19; ox++) {
        const inAtrium = ox >= 13 && ox <= 17 && oz >= -2 && oz <= 2;
        if (inAtrium) continue;
        setW(ox, 3, oz, BLK.OAK_PLANKS, 0);
        const onBalconyEdge =
          ((ox === 12 || ox === 18) && oz >= -3 && oz <= 3) ||
          ((oz === -3 || oz === 3) && ox >= 12 && ox <= 18);
        if (onBalconyEdge) {
          setW(ox, 4, oz, W2.IRON_BARS, 0);
        }
      }
    }
    // Upper-Story Bookshelves along perimeter walls (oy = 4..6)
    for (let ox = 12; ox <= 19; ox++) {
      if (ox === 15) continue;
      for (let oy = 4; oy <= 6; oy++) {
        setW(ox, oy, -5, W2.BOOKSHELF, 0);
        setW(ox, oy, 5, W2.BOOKSHELF, 0);
      }
    }
    for (let oz = -4; oz <= 4; oz++) {
      if (Math.abs(oz) <= 1) continue;
      for (let oy = 4; oy <= 6; oy++) {
        setW(19, oy, oz, W2.BOOKSHELF, 0);
      }
    }

    // Ladder access up to 2nd-story balcony at (ox = 11, oz = -4)
    setW(11, 3, -4, BLK.AIR, 0);
    for (let oy = 0; oy <= 4; oy++) {
      setW(11, oy, -4, BLK.LADDER, 3);
    }

    // Hanging Iron Bars & Lantern Chandelier over the Library Atrium
    setW(15, 7, 0, W2.IRON_BARS, 0);
    setW(15, 6, 0, W2.IRON_BARS, 0);
    setW(15, 5, 0, BLK.OAK_FENCE, 0);
    setW(14, 5, 0, W2.LANTERN, 1);
    setW(16, 5, 0, W2.LANTERN, 1);
    setW(15, 5, -1, W2.LANTERN, 1);
    setW(15, 5, 1, W2.LANTERN, 1);
    setW(12, 2, -4, BLK.TORCH, 0);
    setW(12, 2, 4, BLK.TORCH, 0);
    setW(18, 6, -4, BLK.TORCH, 0);
    setW(18, 6, 4, BLK.TORCH, 0);

    // 2 Library Loot Chests (Ground Floor & 2nd-Story Balcony)
    addChest(19, 0, -4, 'stronghold_library', 8841, 2);
    addChest(18, 4, 4, 'stronghold_library', 8842, 2);

    chunk.isStronghold = true;
    if (!Array.isArray(chunk.structures)) chunk.structures = [];
    chunk.structures.push({
      type: 'stronghold',
      wx: sx,
      wy: sy,
      wz: sz,
    });
  };

  WorldGen.prototype._stampStructures = function (chunk, heights, biomes, cx, cz) {
    const B = getBiomes();
    const hash2 = this.noise.hash2;

    // Inspect interior flatness and dominant biome across [3..11, 3..11]
    let minH = 255;
    let maxH = 0;
    let hasWet = false;
    const biomeCounts = new Uint16Array(32);
    for (let lz = 3; lz <= 11; lz++) {
      for (let lx = 3; lx <= 11; lx++) {
        const ci = (lz << 4) | lx;
        const h = heights[ci];
        const b = biomes[ci];
        if (h < minH) minH = h;
        if (h > maxH) maxH = h;
        if (b === B.OCEAN || b === B.RIVER || b === B.BEACH || h <= SEA_LEVEL) hasWet = true;
        if (b < 32) biomeCounts[b]++;
      }
    }
    let domBiome = biomes[(7 << 4) | 7];
    let bestCnt = 0;
    for (let b = 0; b < 32; b++) {
      if (biomeCounts[b] > bestCnt) {
        bestCnt = biomeCounts[b];
        domBiome = b;
      }
    }
    const spread = maxH - minH;

    // 1. Guaranteed Village Plaza near spawn + its cardinal Outbuildings, OR deterministic Village / Pyramid / Witch Hut
    const guaranteed = this.getGuaranteedVillageChunk();
    const gDcx = cx - guaranteed.cx;
    const gDcz = cz - guaranteed.cz;
    const gBellPos = { x: guaranteed.cx * 16 + 13.5, y: 50, z: guaranteed.cz * 16 + 11.5 };

    if (cx === guaranteed.cx && cz === guaranteed.cz) {
      this._stampVillageCottage(chunk, heights, cx, cz);
    } else if (!hasWet && minH >= SEA_LEVEL + 1 && maxH <= 80 && spread <= 6 && (Math.abs(gDcx) + Math.abs(gDcz) === 1)) {
      const gWing = gDcx === 1 ? 0 : (gDcx === -1 ? 1 : (gDcz === 1 ? 2 : 3));
      this._stampVillageOutbuilding(chunk, heights, cx, cz, domBiome, gWing, gBellPos);
    } else if (domBiome === B.SWAMP && maxH <= SEA_LEVEL + 6) {
      if (hash2(cx, cz, 7401) < 0.085 &&
          hash2(cx - 1, cz, 7401) >= 0.085 &&
          hash2(cx, cz - 1, 7401) >= 0.085) {
        this._stampWitchHut(chunk, heights, cx, cz);
      }
    } else if (!hasWet && minH >= SEA_LEVEL + 2 && maxH <= 76 && spread <= 4) {
      const isVilBiome = domBiome === B.PLAINS || domBiome === B.SAVANNA || domBiome === B.TAIGA ||
                         domBiome === B.FOREST || domBiome === B.BIRCH_FOREST;
      if (isVilBiome) {
        const threshold = (domBiome === B.PLAINS || domBiome === B.SAVANNA) ? 0.065 : 0.032;
        if (hash2(cx, cz, 7101) < threshold &&
            hash2(cx - 1, cz, 7101) >= threshold &&
            hash2(cx, cz - 1, 7101) >= threshold) {
          this._stampVillageCottage(chunk, heights, cx, cz);
        } else {
          // Check if adjacent to a procedural village center to spawn biome-styled satellite house
          const dirs = [[1, 0, 1], [-1, 0, 0], [0, 1, 3], [0, -1, 2]];
          for (let di = 0; di < dirs.length; di++) {
            const ncx = cx + dirs[di][0], ncz = cz + dirs[di][1];
            if (hash2(ncx, ncz, 7101) < 0.065 && hash2(ncx - 1, ncz, 7101) >= 0.065 && hash2(ncx, ncz - 1, 7101) >= 0.065) {
              const nc = this.sampleColumn(ncx * 16 + 7, ncz * 16 + 7);
              if (nc.biome === B.PLAINS || nc.biome === B.SAVANNA || nc.biome === B.TAIGA || nc.biome === B.DESERT) {
                this._stampVillageOutbuilding(chunk, heights, cx, cz, nc.biome, dirs[di][2], { x: ncx * 16 + 13.5, y: nc.height + 2, z: ncz * 16 + 11.5 });
                break;
              }
            }
          }
        }
      } else if (domBiome === B.DESERT && spread <= 5) {
        if (hash2(cx, cz, 7201) < 0.06 &&
            hash2(cx - 1, cz, 7201) >= 0.06 &&
            hash2(cx, cz - 1, 7201) >= 0.06) {
          this._stampDesertPyramid(chunk, heights, cx, cz);
        } else if (hash2(cx, cz, 7101) < 0.04 &&
            hash2(cx - 1, cz, 7101) >= 0.04 &&
            hash2(cx, cz - 1, 7101) >= 0.04) {
          this._stampVillageOutbuilding(chunk, heights, cx, cz, B.DESERT, 0, { x: cx * 16 + 7.5, y: minH + 2, z: cz * 16 + 12.5 });
        }
      }
    } else if (!hasWet && domBiome === B.DESERT && minH >= SEA_LEVEL + 1 && maxH <= 76 && spread <= 5) {
      if (hash2(cx, cz, 7201) < 0.06 &&
          hash2(cx - 1, cz, 7201) >= 0.06 &&
          hash2(cx, cz - 1, 7201) >= 0.06) {
        this._stampDesertPyramid(chunk, heights, cx, cz);
      }
    }

    // 2. Underground Dungeons (deep underground y = 14..32)
    if (hash2(cx, cz, 7301) < 0.085) {
      const dy = 14 + Math.floor(hash2(cx, cz, 7302) * 19);
      if (dy + 6 < minH - 4) {
        this._stampDungeon(chunk, dy, cx, cz);
      }
    }

    // 3. Deterministic Ring-1 Strongholds (stamped last so Stronghold corridors/End Portal Room stay pristine)
    const strongholds = WorldGen.getStrongholdCoords(this.seed);
    for (let i = 0; i < strongholds.length; i++) {
      this._stampStronghold(chunk, strongholds[i], cx, cz);
    }
  };

  // =========================================================================
  // v4 Underground Biomes & Structures: Lush Caves, Amethyst Geodes, Deep Dark
  // =========================================================================
  const GEODE_CELL_CHUNKS = 4;
  const DEEP_DARK_CELL_CHUNKS = 10;

  function hash2Seed(x, z, seed) {
    let h = Math.imul((x | 0), 374761393) + Math.imul((z | 0), 668265263) + Math.imul((seed | 0), 2147483647);
    h = Math.imul(h ^ (h >>> 13), 1274126177);
    return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
  }

  function getDeepDarkSiteInCell(seed, cellX, cellZ) {
    const s = normalizeSeed(seed);
    const h1 = hash2Seed(cellX, cellZ, s ^ 0x5d31b9);
    const h2 = hash2Seed(cellX, cellZ, s ^ 0x9c72e4);
    const h3 = hash2Seed(cellX, cellZ, s ^ 0x3a84f1);
    const cx = cellX * DEEP_DARK_CELL_CHUNKS + 2 + Math.floor(h1 * (DEEP_DARK_CELL_CHUNKS - 4));
    const cz = cellZ * DEEP_DARK_CELL_CHUNKS + 2 + Math.floor(h2 * (DEEP_DARK_CELL_CHUNKS - 4));
    const wy = 9 + Math.floor(h3 * 6); // y = 9..14 deep underground
    return {
      cx, cz,
      wx: cx * CHUNK_X + 8,
      wy,
      wz: cz * CHUNK_Z + 8,
      type: 'deep_dark',
    };
  }

  WorldGen.prototype._stampLushCaves = function (chunk, heights, biomes, cx, cz) {
    const BLK = MC.BLOCKS;
    const B = getBiomes();
    const blocks = chunk.blocks;
    const meta = chunk.meta;
    const n = this.noise;
    const x0 = cx * CHUNK_X;
    const z0 = cz * CHUNK_Z;
    const MOSS = BLK.MOSS_BLOCK || 245;
    const VINE = BLK.GLOW_BERRIES_VINE || 246;
    const DRIPLEAF = BLK.DRIPLEAF || 247;
    const SPORE = BLK.SPORE_BLOSSOM || 248;
    const DEEPSLATE = BLK.DEEPSLATE || 242;

    for (let lz = 0; lz < CHUNK_Z; lz++) {
      const wz = z0 + lz;
      for (let lx = 0; lx < CHUNK_X; lx++) {
        const wx = x0 + lx;
        const ci = (lz << 4) | lx;
        const b = biomes[ci];
        const lushBiome = b === B.FOREST || b === B.BIRCH_FOREST || b === B.JUNGLE || b === B.SWAMP || b === B.CHERRY_GROVE;
        const lushNoise = n.noise2(wx * 0.018 + 612.3, wz * 0.018 - 418.7);
        if (!lushBiome && lushNoise < 0.34) continue;
        if (lushBiome && lushNoise < -0.10) continue;

        const maxY = Math.min(44, heights[ci] - 6);
        for (let y = 14; y <= maxY; y++) {
          const idx = (y << 8) | ci;
          if (blocks[idx] !== BLK.AIR) continue;
          const below = blocks[((y - 1) << 8) | ci];
          const above = blocks[((y + 1) << 8) | ci];

          // Mossy cave floor + shallow water pools + Dripleaf
          if (below === BLK.STONE || below === DEEPSLATE || below === BLK.DIRT || below === BLK.GRAVEL) {
            const fh = n.hash3(wx, y, wz, 5101);
            if (fh < 0.72) {
              blocks[((y - 1) << 8) | ci] = MOSS;
              if (fh < 0.10 && y > 16) {
                blocks[((y - 1) << 8) | ci] = BLK.WATER;
                blocks[idx] = DRIPLEAF;
              } else if (fh < 0.22 && blocks[((y + 1) << 8) | ci] === BLK.AIR) {
                blocks[idx] = DRIPLEAF;
              }
            }
          }

          // Mossy cave ceiling + hanging Glow Berries vines + Spore Blossoms
          if (above === BLK.STONE || above === DEEPSLATE || above === BLK.DIRT) {
            const ch = n.hash3(wx, y, wz, 5201);
            if (ch < 0.70) {
              blocks[((y + 1) << 8) | ci] = MOSS;
              if (ch < 0.045) {
                blocks[idx] = SPORE;
              } else if (ch < 0.22) {
                const vineLen = 1 + Math.floor(n.hash3(wx, y, wz, 5202) * 4);
                for (let k = 0; k < vineLen && (y - k) > 12; k++) {
                  const vIdx = ((y - k) << 8) | ci;
                  if (blocks[vIdx] !== BLK.AIR) break;
                  blocks[vIdx] = VINE;
                  if (meta) meta[vIdx] = 0;
                }
              }
            }
          }
        }
      }
    }
  };

  WorldGen.prototype._stampAmethystGeodes = function (chunk, heights, cx, cz) {
    const BLK = MC.BLOCKS;
    const blocks = chunk.blocks;
    const meta = chunk.meta;
    const x0 = cx * CHUNK_X;
    const z0 = cz * CHUNK_Z;
    const BASALT = BLK.SMOOTH_BASALT || 249;
    const CALCITE = BLK.CALCITE || 250;
    const AMETHYST = BLK.AMETHYST_BLOCK || 251;
    const CLUSTER = BLK.AMETHYST_CLUSTER || 252;

    const minCellX = Math.floor((cx - 1) / GEODE_CELL_CHUNKS);
    const maxCellX = Math.floor((cx + 1) / GEODE_CELL_CHUNKS);
    const minCellZ = Math.floor((cz - 1) / GEODE_CELL_CHUNKS);
    const maxCellZ = Math.floor((cz + 1) / GEODE_CELL_CHUNKS);

    for (let gcx = minCellX; gcx <= maxCellX; gcx++) {
      for (let gcz = minCellZ; gcz <= maxCellZ; gcz++) {
        // ~35% of 4x4 chunk cells host an Amethyst Geode
        if (hash2Seed(gcx, gcz, this.seed ^ 0x6a1c7d) > 0.35) continue;
        const gx = gcx * GEODE_CELL_CHUNKS * CHUNK_X + 8 + Math.floor(hash2Seed(gcx, gcz, this.seed ^ 0x6a1c7e) * (GEODE_CELL_CHUNKS * CHUNK_X - 16));
        const gz = gcz * GEODE_CELL_CHUNKS * CHUNK_Z + 8 + Math.floor(hash2Seed(gcx, gcz, this.seed ^ 0x6a1c7f) * (GEODE_CELL_CHUNKS * CHUNK_Z - 16));
        const gy = 14 + Math.floor(hash2Seed(gcx, gcz, this.seed ^ 0x6a1c80) * 19); // y = 14..32
        const rad = 4.6 + hash2Seed(gcx, gcz, this.seed ^ 0x6a1c81) * 1.4; // 4.6..6.0

        if (gx + rad + 1 < x0 || gx - rad - 1 >= x0 + CHUNK_X) continue;
        if (gz + rad + 1 < z0 || gz - rad - 1 >= z0 + CHUNK_Z) continue;

        const rOuter = rad;
        const rMid = rad - 1.15;
        const rInner = rad - 2.20;
        const rAir = rad - 3.25;

        for (let lz = 0; lz < CHUNK_Z; lz++) {
          const wz = z0 + lz;
          const dz = wz - gz;
          if (Math.abs(dz) > rOuter + 0.5) continue;
          for (let lx = 0; lx < CHUNK_X; lx++) {
            const wx = x0 + lx;
            const dx = wx - gx;
            if (Math.abs(dx) > rOuter + 0.5) continue;
            const ci = (lz << 4) | lx;
            const maxY = Math.min(CHUNK_Y - 6, heights[ci] - 5, Math.ceil(gy + rOuter));
            const minY = Math.max(4, Math.floor(gy - rOuter));
            for (let y = minY; y <= maxY; y++) {
              const dy = y - gy;
              const dist = Math.sqrt(dx * dx + dy * dy + dz * dz);
              if (dist > rOuter) continue;
              const idx = (y << 8) | ci;
              if (blocks[idx] === BLK.BEDROCK) continue;
              if (dist > rMid) {
                blocks[idx] = BASALT;
              } else if (dist > rInner) {
                blocks[idx] = CALCITE;
              } else if (dist > rAir) {
                blocks[idx] = AMETHYST;
              } else {
                // Hollow glowing interior with Amethyst Clusters lining the inner crystal rim
                const nearRim = dist > rAir - 0.95;
                if (nearRim && this.noise.hash3(wx, y, wz, 6301) < 0.36) {
                  blocks[idx] = CLUSTER;
                } else {
                  blocks[idx] = BLK.AIR;
                }
              }
              if (meta) meta[idx] = 0;
            }
          }
        }
      }
    }
  };

  WorldGen.prototype._stampDeepDark = function (chunk, heights, biomes, cx, cz) {
    const BLK = MC.BLOCKS;
    const B = getBiomes();
    const W2 = getW2Blocks();
    const blocks = chunk.blocks;
    const meta = chunk.meta;
    const n = this.noise;
    const x0 = cx * CHUNK_X;
    const z0 = cz * CHUNK_Z;
    const SCULK = BLK.SCULK || 253;
    const VEIN = BLK.SCULK_VEIN || 254;
    const SENSOR = BLK.SCULK_SENSOR || 107;
    const SHRIEKER = BLK.SCULK_SHRIEKER || 108;
    const REINF = BLK.REINFORCED_DEEPSLATE || 109;
    const CATALYST = BLK.SCULK_CATALYST || 189;
    const DEEPSLATE = BLK.DEEPSLATE || 242;

    // 1. Check nearby deterministic Deep Dark Ancient Ruin sites (for guaranteed /locate deep_dark)
    const minCellX = Math.floor((cx - 2) / DEEP_DARK_CELL_CHUNKS);
    const maxCellX = Math.floor((cx + 2) / DEEP_DARK_CELL_CHUNKS);
    const minCellZ = Math.floor((cz - 2) / DEEP_DARK_CELL_CHUNKS);
    const maxCellZ = Math.floor((cz + 2) / DEEP_DARK_CELL_CHUNKS);
    const nearbySites = [];
    for (let dcx = minCellX; dcx <= maxCellX; dcx++) {
      for (let dcz = minCellZ; dcz <= maxCellZ; dcz++) {
        const site = getDeepDarkSiteInCell(this.seed, dcx, dcz);
        if (Math.abs(site.cx - cx) <= 1 && Math.abs(site.cz - cz) <= 1) {
          nearbySites.push(site);
        }
      }
    }

    // Carve Ancient Ruin Vault at site center chunk (cx === site.cx && cz === site.cz)
    for (let si = 0; si < nearbySites.length; si++) {
      const site = nearbySites[si];
      if (site.cx !== cx || site.cz !== cz) continue;
      const by = site.wy; // 9..14
      // Clear vaulted ancient chamber (lx=1..14, lz=1..14, y=by+1..by+6)
      for (let y = by + 1; y <= by + 6; y++) {
        for (let lz = 1; lz <= 14; lz++) {
          for (let lx = 1; lx <= 14; lx++) {
            setLocalBlock(blocks, lx, y, lz, BLK.AIR, meta, 0);
          }
        }
      }
      // Sculk & Reinforced Deepslate ancient floor
      for (let lz = 1; lz <= 14; lz++) {
        for (let lx = 1; lx <= 14; lx++) {
          const isPath = (lx >= 6 && lx <= 9) || (lz >= 6 && lz <= 9);
          setLocalBlock(blocks, lx, by, lz, isPath ? DEEPSLATE : SCULK, meta, 0);
          setLocalBlock(blocks, lx, by - 1, lz, DEEPSLATE, meta, 0);
        }
      }
      // 4 Reinforced Deepslate Ancient Pillars + Connecting Lintels
      const pillars = [[2, 2], [12, 2], [2, 12], [12, 12]];
      for (let pi = 0; pi < pillars.length; pi++) {
        const px = pillars[pi][0], pz = pillars[pi][1];
        for (let dy = 1; dy <= 5; dy++) {
          setLocalBlock(blocks, px, by + dy, pz, REINF, meta, 0);
          setLocalBlock(blocks, px + 1, by + dy, pz, DEEPSLATE, meta, 0);
          setLocalBlock(blocks, px, by + dy, pz + 1, DEEPSLATE, meta, 0);
          setLocalBlock(blocks, px + 1, by + dy, pz + 1, REINF, meta, 0);
        }
        setLocalBlock(blocks, px, by + 6, pz, W2.SOUL_FIRE || BLK.TORCH, meta, 0);
      }
      for (let t = 3; t <= 12; t++) {
        setLocalBlock(blocks, t, by + 5, 2, REINF, meta, 0);
        setLocalBlock(blocks, t, by + 5, 13, REINF, meta, 0);
      }
      // Sculk Sensors, Sculk Shriekers, Sculk Catalyst, Sculk Veins & Ancient Loot Chest
      setLocalBlock(blocks, 5, by + 1, 5, SENSOR, meta, 0);
      setLocalBlock(blocks, 10, by + 1, 10, SENSOR, meta, 0);
      setLocalBlock(blocks, 7, by + 1, 7, SHRIEKER, meta, 0);
      setLocalBlock(blocks, 10, by + 1, 5, SHRIEKER, meta, 0);
      setLocalBlock(blocks, 5, by + 1, 10, CATALYST, meta, 0);
      setLocalBlock(blocks, 6, by + 1, 8, VEIN, meta, 0);
      setLocalBlock(blocks, 9, by + 1, 8, VEIN, meta, 0);
      setLocalBlock(blocks, 8, by + 1, 3, BLK.CHEST, meta, 0);
      if (!Array.isArray(chunk.pendingChests)) chunk.pendingChests = [];
      chunk.pendingChests.push(makePendingChest(this.seed, x0 + 8, by + 1, z0 + 3, 'deep_dark', 9101));
      if (!Array.isArray(chunk.structures)) chunk.structures = [];
      chunk.structures.push({ type: 'deep_dark', name: 'deep_dark', wx: site.wx, wy: by + 1, wz: site.wz });
    }

    // 2. Natural Deep Dark pockets (y = 6..20 under Mountains / peaks or near Deep Dark sites)
    for (let lz = 0; lz < CHUNK_Z; lz++) {
      const wz = z0 + lz;
      for (let lx = 0; lx < CHUNK_X; lx++) {
        const wx = x0 + lx;
        const ci = (lz << 4) | lx;
        const isMountain = biomes[ci] === B.MOUNTAINS || heights[ci] >= 70;
        let nearSite = false;
        for (let si = 0; si < nearbySites.length; si++) {
          const dx = wx - nearbySites[si].wx;
          const dz = wz - nearbySites[si].wz;
          if (dx * dx + dz * dz <= 22 * 22) { nearSite = true; break; }
        }
        if (!isMountain && !nearSite) continue;
        if (!nearSite && n.noise2(wx * 0.022 - 815.4, wz * 0.022 + 394.2) < 0.14) continue;

        for (let y = 6; y <= 20; y++) {
          const idx = (y << 8) | ci;
          if (blocks[idx] !== BLK.AIR) continue;
          const below = blocks[((y - 1) << 8) | ci];
          if (below === DEEPSLATE || below === BLK.STONE) {
            blocks[((y - 1) << 8) | ci] = SCULK;
            const h = n.hash3(wx, y, wz, 5401);
            if (h < 0.025) blocks[idx] = SHRIEKER;
            else if (h < 0.075) blocks[idx] = SENSOR;
            else if (h < 0.10) blocks[idx] = CATALYST;
            else if (h < 0.34) blocks[idx] = VEIN;
          }
        }
      }
    }
  };

  WorldGen.locateNearestVillage = function (wx, wz, seed) {
    const gen = new WorldGen(seed !== undefined ? seed : 1337);
    return gen.locateNearestVillage(wx, wz);
  };

  WorldGen.locateNearestDeepDark = function (wx, wz, seed) {
    const s = normalizeSeed(seed !== undefined ? seed : 1337);
    const qx = (typeof wx === 'number' && isFinite(wx)) ? wx : 0;
    const qz = (typeof wz === 'number' && isFinite(wz)) ? wz : 0;
    const cx = Math.floor(qx) >> 4;
    const cz = Math.floor(qz) >> 4;
    const baseCellX = Math.floor(cx / DEEP_DARK_CELL_CHUNKS);
    const baseCellZ = Math.floor(cz / DEEP_DARK_CELL_CHUNKS);
    let best = null;
    let bestDistSq = Infinity;
    for (let dz = -2; dz <= 2; dz++) {
      for (let dx = -2; dx <= 2; dx++) {
        const site = getDeepDarkSiteInCell(s, baseCellX + dx, baseCellZ + dz);
        const distSq = (site.wx - qx) * (site.wx - qx) + (site.wz - qz) * (site.wz - qz);
        if (distSq < bestDistSq) {
          bestDistSq = distSq;
          best = {
            cx: site.cx,
            cz: site.cz,
            wx: site.wx,
            wy: site.wy,
            wz: site.wz,
            x: site.wx,
            y: site.wy,
            z: site.wz,
            type: 'deep_dark',
          };
        }
      }
    }
    return best;
  };

  WorldGen.prototype.locateNearestVillage = function (wx, wz, seed) {
    if (seed !== undefined && normalizeSeed(seed) !== this.seed) {
      return WorldGen.locateNearestVillage(wx, wz, seed);
    }
    const found = this.findNearestStructure('village', wx, wz, 32);
    if (!found) return null;
    return {
      cx: found.cx,
      cz: found.cz,
      wx: found.wx,
      wz: found.wz,
      x: found.wx,
      z: found.wz,
      type: 'village',
    };
  };

  WorldGen.prototype.locateNearestDeepDark = function (wx, wz, seed) {
    return WorldGen.locateNearestDeepDark(wx, wz, seed !== undefined ? seed : this.seed);
  };

  WorldGen.prototype.findNearestStructure = function (type, wx, wz, maxChunkRadius) {
    const B = getBiomes();
    const hash2 = this.noise.hash2;
    const target = String(type || 'village').toLowerCase();
    const qx = (typeof wx === 'number' && isFinite(wx)) ? wx : 0;
    const qz = (typeof wz === 'number' && isFinite(wz)) ? wz : 0;

    if (target === 'stronghold') {
      return this.findNearestStronghold(qx, qz);
    }
    if (target === 'fortress' || target === 'nether_fortress') {
      return WorldGen.getFortressCoords(this.seed, qx, qz);
    }
    if (target === 'deep_dark' || target === 'deepdark' || target === 'ancient_city') {
      return this.locateNearestDeepDark(qx, qz);
    }

    const scx = Math.floor(qx) >> 4;
    const scz = Math.floor(qz) >> 4;
    const maxR = (typeof maxChunkRadius === 'number' && maxChunkRadius > 0) ? Math.round(maxChunkRadius) : 24;

    if (target === 'village') {
      const g = this.getGuaranteedVillageChunk();
      if (Math.max(Math.abs(g.cx - scx), Math.abs(g.cz - scz)) <= 4) {
        return { cx: g.cx, cz: g.cz, wx: g.wx, wz: g.wz, type: 'village' };
      }
    }

    for (let r = 0; r <= maxR; r++) {
      for (let dz = -r; dz <= r; dz++) {
        for (let dx = -r; dx <= r; dx++) {
          if (r > 0 && Math.abs(dx) !== r && Math.abs(dz) !== r) continue;
          const cx = scx + dx;
          const cz = scz + dz;
          const x0 = cx * CHUNK_X;
          const z0 = cz * CHUNK_Z;

          if (target === 'dungeon') {
            if (hash2(cx, cz, 7301) < 0.085) {
              const dy = 14 + Math.floor(hash2(cx, cz, 7302) * 19);
              const c0 = this.sampleColumn(x0 + 7, z0 + 7);
              if (dy + 6 < c0.height - 6) {
                return { cx, cz, wx: x0 + 7, wy: dy + 1, wz: z0 + 7, type: 'dungeon' };
              }
            }
            continue;
          }

          if (target === 'witch_hut' || target === 'swamp_hut') {
            const c0 = this.sampleColumn(x0 + 7, z0 + 7);
            if (c0.biome === B.SWAMP && hash2(cx, cz, 7401) < 0.085) {
              return { cx, cz, wx: x0 + 7, wz: z0 + 7, type: 'witch_hut' };
            }
            continue;
          }

          if (target === 'village') {
            const g = this.getGuaranteedVillageChunk();
            if (cx === g.cx && cz === g.cz) {
              return { cx, cz, wx: x0 + 7, wz: z0 + 7, type: 'village' };
            }
            const c0 = this.sampleColumn(x0 + 7, z0 + 7);
            if (c0.biome === B.PLAINS || c0.biome === B.SAVANNA || c0.biome === B.TAIGA || c0.biome === B.DESERT ||
                c0.biome === B.FOREST || c0.biome === B.BIRCH_FOREST) {
              const thr = (c0.biome === B.PLAINS || c0.biome === B.SAVANNA) ? 0.065 : (c0.biome === B.DESERT ? 0.04 : 0.032);
              if (hash2(cx, cz, 7101) < thr && c0.height >= SEA_LEVEL + 2 && c0.height <= 76) {
                return { cx, cz, wx: x0 + 7, wz: z0 + 7, type: 'village' };
              }
            }
          } else if (target === 'desert_temple' || target === 'pyramid' || target === 'desert_pyramid') {
            const c0 = this.sampleColumn(x0 + 7, z0 + 7);
            if (c0.biome === B.DESERT && hash2(cx, cz, 7201) < 0.06 && c0.height >= SEA_LEVEL + 1 && c0.height <= 76) {
              return { cx, cz, wx: x0 + 7, wz: z0 + 7, type: 'desert_temple' };
            }
          }
        }
      }
    }
    return null;
  };

  function isSolidNetherGround(id, BLK, W2) {
    return id === BLK.NETHERRACK || id === BLK.BEDROCK || id === BLK.GRAVEL ||
           id === W2.SOUL_SAND || id === W2.BASALT ||
           id === W2.CRIMSON_NYLIUM || id === W2.WARPED_NYLIUM;
  }

  function fillNetherPillar(blocks, meta, lx, lz, startY, blockId, BLK, W2) {
    if (lx < 0 || lx >= CHUNK_X || lz < 0 || lz >= CHUNK_Z) return;
    const col = (lz << 4) | lx;
    for (let y = startY; y >= 3; y--) {
      const idx = (y << 8) | col;
      if (isSolidNetherGround(blocks[idx], BLK, W2)) break;
      blocks[idx] = blockId;
      if (meta) meta[idx] = 0;
    }
  }

  function stampNetherFortress(chunk, seed) {
    const cx = chunk.cx | 0;
    const cz = chunk.cz | 0;
    const cellX = Math.floor(cx / FORTRESS_CELL_CHUNKS);
    const cellZ = Math.floor(cz / FORTRESS_CELL_CHUNKS);
    const f = getFortressInCell(seed, cellX, cellZ);
    const dcx = cx - f.cx;
    const dcz = cz - f.cz;

    // 5-chunk cross layout: center (0,0) + North (0,-1), South (0,1), East (1,0), West (-1,0)
    if (Math.abs(dcx) + Math.abs(dcz) > 1) return;

    const BLK = MC.BLOCKS;
    const W2 = getW2Blocks();
    const blocks = chunk.blocks;
    if (!chunk.meta) chunk.meta = new Uint8Array(CHUNK_X * CHUNK_Y * CHUNK_Z);
    const meta = chunk.meta;
    const x0 = cx * CHUNK_X;
    const z0 = cz * CHUNK_Z;
    const baseY = f.wy; // 52..62
    const BRICK = W2.NETHER_BRICK;
    const FENCE = W2.NETHER_BRICK_FENCE;

    if (!Array.isArray(chunk.pendingChests)) chunk.pendingChests = [];
    if (!Array.isArray(chunk.pendingMobs)) chunk.pendingMobs = [];
    if (!Array.isArray(chunk.structures)) chunk.structures = [];
    if (!Array.isArray(chunk.spawnerPads)) chunk.spawnerPads = [];

    function put(lx, y, lz, id, mv) {
      setLocalBlock(blocks, lx, y, lz, id, meta, mv !== undefined ? mv : 0);
    }

    function clearBox(x1, x2, y1, y2, z1, z2) {
      for (let y = y1; y <= y2; y++) {
        for (let lz = z1; lz <= z2; lz++) {
          for (let lx = x1; lx <= x2; lx++) {
            put(lx, y, lz, BLK.AIR, 0);
          }
        }
      }
    }

    function buildPillar2x2(px, pz) {
      for (let dz = 0; dz <= 1; dz++) {
        for (let dx = 0; dx <= 1; dx++) {
          fillNetherPillar(blocks, meta, px + dx, pz + dz, baseY - 1, BRICK, BLK, W2);
        }
      }
    }

    if (dcx === 0 && dcz === 0) {
      // --- Central Keep & 4-Way Bridge Junction ---
      clearBox(1, 14, baseY + 1, baseY + 8, 1, 14);
      clearBox(0, 15, baseY + 1, baseY + 5, 5, 10);
      clearBox(5, 10, baseY + 1, baseY + 5, 0, 15);

      // Keep floor + 4 bridge stubs reaching all 4 chunk borders
      for (let lz = 2; lz <= 13; lz++) {
        for (let lx = 2; lx <= 13; lx++) {
          put(lx, baseY, lz, BRICK, 0);
        }
      }
      for (let lz = 5; lz <= 10; lz++) {
        for (let lx = 0; lx <= 15; lx++) put(lx, baseY, lz, BRICK, 0);
      }
      for (let lx = 5; lx <= 10; lx++) {
        for (let lz = 0; lz <= 15; lz++) put(lx, baseY, lz, BRICK, 0);
      }

      // 4 massive support pillars plunging down to Netherrack/lava floor
      buildPillar2x2(2, 2);
      buildPillar2x2(12, 2);
      buildPillar2x2(2, 12);
      buildPillar2x2(12, 12);

      // Enclosed indoor keep walls (baseY+1..baseY+5) + vaulted roof (baseY+6)
      for (let dy = 1; dy <= 5; dy++) {
        const wy = baseY + dy;
        for (let lz = 2; lz <= 13; lz++) {
          for (let lx = 2; lx <= 13; lx++) {
            const onX = lx === 2 || lx === 13;
            const onZ = lz === 2 || lz === 13;
            if (!onX && !onZ) continue;
            const inGateX = lx >= 6 && lx <= 9 && dy <= 4;
            const inGateZ = lz >= 6 && lz <= 9 && dy <= 4;
            if ((onZ && inGateX) || (onX && inGateZ)) continue;
            const isWindow = dy >= 2 && dy <= 3 && ((onX && (lz === 4 || lz === 11)) || (onZ && (lx === 4 || lx === 11)));
            put(lx, wy, lz, isWindow ? FENCE : BRICK, 0);
          }
        }
      }
      for (let lz = 2; lz <= 13; lz++) {
        for (let lx = 2; lx <= 13; lx++) {
          put(lx, baseY + 6, lz, BRICK, 0);
          const onRim = lx === 2 || lx === 13 || lz === 2 || lz === 13;
          if (onRim && ((lx + lz) % 2 === 0)) {
            put(lx, baseY + 7, lz, BRICK, 0);
          }
        }
      }

      // Bridge side railings on stubs
      for (let t = 0; t <= 1; t++) {
        put(t, baseY + 1, 5, FENCE, 0);
        put(t, baseY + 1, 10, FENCE, 0);
        put(15 - t, baseY + 1, 5, FENCE, 0);
        put(15 - t, baseY + 1, 10, FENCE, 0);
        put(5, baseY + 1, t, FENCE, 0);
        put(10, baseY + 1, t, FENCE, 0);
        put(5, baseY + 1, 15 - t, FENCE, 0);
        put(10, baseY + 1, 15 - t, FENCE, 0);
      }

      // Central glowing lava well & corner glowstone sconces
      for (let lz = 7; lz <= 8; lz++) {
        for (let lx = 7; lx <= 8; lx++) {
          put(lx, baseY, lz, BLK.LAVA, 0);
          put(lx, baseY - 1, lz, BRICK, 0);
        }
      }
      put(3, baseY + 4, 3, BLK.GLOWSTONE, 0);
      put(12, baseY + 4, 3, BLK.GLOWSTONE, 0);
      put(3, baseY + 4, 12, BLK.GLOWSTONE, 0);
      put(12, baseY + 4, 12, BLK.GLOWSTONE, 0);

      // Fortress Loot Chest #1 in NW alcove
      put(4, baseY + 1, 4, BLK.CHEST, 0);
      chunk.pendingChests.push(makePendingChest(seed, x0 + 4, baseY + 1, z0 + 4, 'fortress', 8411));

      chunk.spawnerPads.push({
        type: 'wither_skeleton',
        wx: x0 + 8,
        wy: baseY + 1,
        wz: z0 + 8,
        radius: 6,
      });
      chunk.pendingMobs.push(
        { type: 'wither_skeleton', wx: x0 + 5.5, wy: baseY + 1.05, wz: z0 + 8.5 },
        { type: 'blaze', wx: x0 + 10.5, wy: baseY + 1.5, wz: z0 + 7.5 }
      );
    } else if (dcx === 0 && dcz === -1) {
      // --- North Wing: Covered Corridor & Nether Wart Garden Hall ---
      clearBox(2, 13, baseY + 1, baseY + 6, 2, 15);

      // South connector bridge to Keep (lz = 13..15)
      for (let lz = 13; lz <= 15; lz++) {
        for (let lx = 5; lx <= 10; lx++) {
          put(lx, baseY, lz, BRICK, 0);
          put(lx, baseY + 5, lz, BRICK, 0);
        }
        for (let dy = 1; dy <= 4; dy++) {
          put(5, baseY + dy, lz, dy === 2 || dy === 3 ? FENCE : BRICK, 0);
          put(10, baseY + dy, lz, dy === 2 || dy === 3 ? FENCE : BRICK, 0);
        }
      }

      // Nether Wart Garden Hall (lx = 2..13, lz = 2..13)
      for (let lz = 2; lz <= 13; lz++) {
        for (let lx = 2; lx <= 13; lx++) {
          put(lx, baseY, lz, BRICK, 0);
          put(lx, baseY + 5, lz, BRICK, 0);
          const onX = lx === 2 || lx === 13;
          const onZ = lz === 2 || lz === 13;
          if (!onX && !onZ) continue;
          if (lz === 13 && lx >= 6 && lx <= 9) continue; // entry doorway
          for (let dy = 1; dy <= 4; dy++) {
            const isWin = dy >= 2 && dy <= 3 && ((onX && (lz === 5 || lz === 8 || lz === 10)) || (onZ && (lx === 5 || lx === 10)));
            put(lx, baseY + dy, lz, isWin ? FENCE : BRICK, 0);
          }
        }
      }
      buildPillar2x2(2, 2);
      buildPillar2x2(12, 2);
      buildPillar2x2(2, 12);
      buildPillar2x2(12, 12);

      // Two Soul Sand + Nether Wart Garden Planter Beds (lx=4..5 and lx=10..11, lz=4..10)
      for (let lz = 4; lz <= 10; lz++) {
        const xs = [4, 5, 10, 11];
        for (let i = 0; i < xs.length; i++) {
          const px = xs[i];
          put(px, baseY, lz, W2.SOUL_SAND, 0);
          const stage = 1 + ((px + lz) % 3); // stages 1..3 (includes mature stage 3)
          put(px, baseY + 1, lz, W2.NETHER_WART, stage);
        }
      }
      put(7, baseY + 4, 7, BLK.GLOWSTONE, 0);
      put(8, baseY + 4, 7, BLK.GLOWSTONE, 0);

      // Fortress Loot Chest #2 at north altar
      put(7, baseY + 1, 3, BLK.CHEST, 0);
      chunk.pendingChests.push(makePendingChest(seed, x0 + 7, baseY + 1, z0 + 3, 'fortress', 8412));
      chunk.pendingMobs.push(
        { type: 'wither_skeleton', wx: x0 + 7.5, wy: baseY + 1.05, wz: z0 + 7.5 }
      );
    } else if (dcx === 1 && dcz === 0) {
      // --- East Wing: Open Nether Brick Bridge + Blaze Spawner Pad Balcony ---
      clearBox(0, 14, baseY + 1, baseY + 8, 3, 12);

      // Open bridge (lx = 0..6, lz = 5..10)
      for (let lx = 0; lx <= 6; lx++) {
        for (let lz = 5; lz <= 10; lz++) {
          put(lx, baseY, lz, BRICK, 0);
        }
        put(lx, baseY + 1, 5, FENCE, 0);
        put(lx, baseY + 1, 10, FENCE, 0);
      }
      buildPillar2x2(2, 5);
      buildPillar2x2(2, 9);

      // Elevated Blaze Spawner Pad Balcony (lx = 7..14, lz = 4..11, y = baseY+1)
      for (let lz = 4; lz <= 11; lz++) {
        for (let lx = 7; lx <= 14; lx++) {
          put(lx, baseY, lz, BRICK, 0);
          put(lx, baseY + 1, lz, BRICK, 0);
          const onRim = lx === 7 || lx === 14 || lz === 4 || lz === 11;
          if (onRim && !(lx === 7 && lz >= 6 && lz <= 9)) {
            put(lx, baseY + 2, lz, FENCE, 0);
            if ((lx === 7 || lx === 14) && (lz === 4 || lz === 11)) {
              put(lx, baseY + 2, lz, BRICK, 0);
              put(lx, baseY + 3, lz, FENCE, 0);
            }
          }
        }
      }
      buildPillar2x2(7, 4);
      buildPillar2x2(13, 4);
      buildPillar2x2(7, 10);
      buildPillar2x2(13, 10);

      // Central Blaze Spawner Pedestal (glowstone + eternal fire beacon)
      put(10, baseY + 2, 7, BRICK, 0);
      put(11, baseY + 2, 7, BRICK, 0);
      put(10, baseY + 2, 8, BRICK, 0);
      put(11, baseY + 2, 8, BRICK, 0);
      put(10, baseY + 3, 7, BLK.GLOWSTONE, 0);
      put(11, baseY + 3, 8, BLK.GLOWSTONE, 0);
      put(10, baseY + 3, 8, BLK.NETHERRACK, 0);
      put(10, baseY + 4, 8, BLK.FIRE, 0);

      chunk.spawnerPads.push({
        type: 'blaze',
        wx: x0 + 10.5,
        wy: baseY + 2.5,
        wz: z0 + 7.5,
        radius: 7,
      });
      chunk.pendingMobs.push(
        { type: 'blaze', wx: x0 + 9.5, wy: baseY + 2.5, wz: z0 + 6.5 },
        { type: 'blaze', wx: x0 + 12.5, wy: baseY + 2.5, wz: z0 + 9.5 },
        { type: 'wither_skeleton', wx: x0 + 8.5, wy: baseY + 2.05, wz: z0 + 7.5 }
      );
    } else if (dcx === -1 && dcz === 0) {
      // --- West Wing: Indoor Corridor, Lookout Balcony & Wither Skeleton Spawner Pad ---
      clearBox(1, 15, baseY + 1, baseY + 7, 3, 12);

      // Covered indoor corridor (lx = 6..15, lz = 5..10)
      for (let lx = 6; lx <= 15; lx++) {
        for (let lz = 5; lz <= 10; lz++) {
          put(lx, baseY, lz, BRICK, 0);
          put(lx, baseY + 5, lz, BRICK, 0);
        }
        for (let dy = 1; dy <= 4; dy++) {
          const isWin = dy >= 2 && dy <= 3 && (lx === 8 || lx === 11 || lx === 14);
          put(lx, baseY + dy, 5, isWin ? FENCE : BRICK, 0);
          put(lx, baseY + dy, 10, isWin ? FENCE : BRICK, 0);
        }
      }
      buildPillar2x2(10, 5);
      buildPillar2x2(10, 9);

      // Cantilevered Lookout Balcony (lx = 1..5, lz = 3..12)
      for (let lz = 3; lz <= 12; lz++) {
        for (let lx = 1; lx <= 5; lx++) {
          put(lx, baseY, lz, BRICK, 0);
          const onRim = lx === 1 || lz === 3 || lz === 12 || (lx === 5 && (lz < 6 || lz > 9));
          if (onRim) {
            put(lx, baseY + 1, lz, FENCE, 0);
          }
        }
      }
      buildPillar2x2(1, 3);
      buildPillar2x2(1, 11);
      put(1, baseY + 2, 3, BLK.GLOWSTONE, 0);
      put(1, baseY + 2, 12, BLK.GLOWSTONE, 0);

      // Fortress Loot Chest #3 on West Balcony
      put(2, baseY + 1, 7, BLK.CHEST, 3);
      chunk.pendingChests.push(makePendingChest(seed, x0 + 2, baseY + 1, z0 + 7, 'fortress', 8413));

      chunk.spawnerPads.push({
        type: 'wither_skeleton',
        wx: x0 + 3.5,
        wy: baseY + 1,
        wz: z0 + 7.5,
        radius: 7,
      });
      chunk.pendingMobs.push(
        { type: 'wither_skeleton', wx: x0 + 3.5, wy: baseY + 1.05, wz: z0 + 5.5 },
        { type: 'wither_skeleton', wx: x0 + 3.5, wy: baseY + 1.05, wz: z0 + 9.5 }
      );
    } else if (dcx === 0 && dcz === 1) {
      // --- South Wing: Grand Open Bridge + Secondary Nether Wart Terrace ---
      clearBox(4, 14, baseY + 1, baseY + 7, 0, 14);

      for (let lz = 0; lz <= 13; lz++) {
        for (let lx = 5; lx <= 10; lx++) {
          put(lx, baseY, lz, BRICK, 0);
        }
        put(5, baseY + 1, lz, FENCE, 0);
        if (lz < 4 || lz > 9) put(10, baseY + 1, lz, FENCE, 0);
      }
      for (let lx = 5; lx <= 10; lx++) put(lx, baseY + 1, 13, FENCE, 0);
      buildPillar2x2(5, 3);
      buildPillar2x2(9, 3);
      buildPillar2x2(5, 11);
      buildPillar2x2(9, 11);

      // Side Nether Wart Terrace (lx = 10..13, lz = 4..9)
      for (let lz = 4; lz <= 9; lz++) {
        for (let lx = 10; lx <= 13; lx++) {
          put(lx, baseY, lz, BRICK, 0);
          if (lx === 13 || lz === 4 || lz === 9) {
            put(lx, baseY + 1, lz, FENCE, 0);
          } else if (lx >= 11 && lx <= 12 && lz >= 5 && lz <= 8) {
            put(lx, baseY, lz, W2.SOUL_SAND, 0);
            put(lx, baseY + 1, lz, W2.NETHER_WART, 2 + ((lx + lz) & 1));
          }
        }
      }
      buildPillar2x2(12, 6);
      chunk.pendingMobs.push(
        { type: 'wither_skeleton', wx: x0 + 7.5, wy: baseY + 1.05, wz: z0 + 6.5 },
        { type: 'blaze', wx: x0 + 7.5, wy: baseY + 2.0, wz: z0 + 11.5 }
      );
    }

    chunk.isFortress = true;
    chunk.structures.push({
      type: 'nether_fortress',
      name: 'fortress',
      wx: f.wx,
      wy: baseY,
      wz: f.wz,
      minY: baseY,
      maxY: baseY + 7,
    });
  }

  function fillNetherChunkData(chunk, n, seed) {
    const BLK = MC.BLOCKS;
    const B = getBiomes();
    const W2 = getW2Blocks();
    const blocks = chunk.blocks;
    const biomes = chunk.biomes;
    const cx = chunk.cx | 0;
    const cz = chunk.cz | 0;
    const x0 = cx * CHUNK_X;
    const z0 = cz * CHUNK_Z;
    const LAVA_LEVEL = 32;
    const effSeed = normalizeSeed(seed !== undefined ? seed : 1337);

    blocks.fill(BLK.AIR);
    if (!chunk.meta) chunk.meta = new Uint8Array(CHUNK_X * CHUNK_Y * CHUNK_Z);
    chunk.meta.fill(0);
    chunk.pendingChests = [];
    chunk.pendingMobs = [];
    chunk.pendingCrystals = [];
    chunk.structures = [];
    chunk.spawnerPads = [];
    chunk.isFortress = false;
    chunk.dimension = 'nether';

    // 0. Partition Nether columns across Nether Wastes (9), Crimson Forest (16), Warped Forest (17), Soul Sand Valley (18)
    for (let lz = 0; lz < CHUNK_Z; lz++) {
      const wz = z0 + lz;
      for (let lx = 0; lx < CHUNK_X; lx++) {
        biomes[(lz << 4) | lx] = sampleNetherBiomeWithNoise(n, x0 + lx, wz);
      }
    }

    // 1. Sample 5x5 coarse floor/ceiling elevations + 5x33x5 3D density grid (4x4x4 trilinear)
    const floorGrid = new Float32Array(25);
    const ceilGrid = new Float32Array(25);
    for (let gz = 0; gz < 5; gz++) {
      const wz = z0 + gz * 4;
      for (let gx = 0; gx < 5; gx++) {
        const wx = x0 + gx * 4;
        const fi = gz * 5 + gx;
        floorGrid[fi] = 36.0 + n.detailFbm2(wx * 0.014 + 21.7, wz * 0.014 - 33.4, 3) * 18.0;
        ceilGrid[fi] = 104.0 + n.contFbm2(wx * 0.014 + 91.2, wz * 0.014 - 47.6, 3) * 14.0;
      }
    }

    const gridYCount = (CHUNK_Y >> 2) + 1; // 33
    const densGrid = new Float32Array(5 * gridYCount * 5);

    for (let gy = 0; gy < gridYCount; gy++) {
      const wy = gy * 4;
      for (let gz = 0; gz < 5; gz++) {
        const wz = z0 + gz * 4;
        for (let gx = 0; gx < 5; gx++) {
          const wx = x0 + gx * 4;
          const fi = gz * 5 + gx;
          const floorH = floorGrid[fi];
          const ceilH = ceilGrid[fi];

          const nA = n.caveAN3(wx * 0.028 + 31.4, wy * 0.036, wz * 0.028 - 17.8);
          const nB = n.caveBN3(wx * 0.056 - 12.1, wy * 0.066 + 5.3, wz * 0.056 + 28.7);
          let bias = -0.18;
          if (wy < floorH) {
            bias += (floorH - wy) * 0.068;
          } else if (wy > ceilH) {
            bias += (wy - ceilH) * 0.068;
          }
          // Occasional vertical pillars connecting floor and ceiling
          const pillar = n.noise2(wx * 0.022 - 64.5, wz * 0.022 + 82.1);
          if (pillar > 0.56) {
            bias += (pillar - 0.56) * 1.45;
          }

          densGrid[(gy * 5 + gz) * 5 + gx] = nA * 0.72 + nB * 0.28 + bias;
        }
      }
    }

    // 2. Fill bedrock floor/ceiling, 3D Netherrack caverns, and Lava ocean at y <= 32
    for (let lz = 0; lz < CHUNK_Z; lz++) {
      const gz0 = lz >> 2;
      const fz = (lz & 3) * 0.25;
      for (let lx = 0; lx < CHUNK_X; lx++) {
        const gx0 = lx >> 2;
        const fx = (lx & 3) * 0.25;
        const ci = (lz << 4) | lx;
        const wx = x0 + lx;
        const wz = z0 + lz;

        for (let y = 0; y < CHUNK_Y; y++) {
          const idx = (y << 8) | ci;
          if (y === 0 || y === CHUNK_Y - 1) {
            blocks[idx] = BLK.BEDROCK;
            continue;
          }
          if (y === 1) {
            blocks[idx] = n.hash3(wx, y, wz, 901) < 0.72 ? BLK.BEDROCK : BLK.NETHERRACK;
            continue;
          }
          if (y === 2) {
            blocks[idx] = n.hash3(wx, y, wz, 902) < 0.35 ? BLK.BEDROCK : BLK.NETHERRACK;
            continue;
          }
          if (y === 126) {
            blocks[idx] = n.hash3(wx, y, wz, 903) < 0.75 ? BLK.BEDROCK : BLK.NETHERRACK;
            continue;
          }
          if (y === 125) {
            blocks[idx] = n.hash3(wx, y, wz, 904) < 0.45 ? BLK.BEDROCK : BLK.NETHERRACK;
            continue;
          }
          if (y === 124) {
            blocks[idx] = n.hash3(wx, y, wz, 905) < 0.20 ? BLK.BEDROCK : BLK.NETHERRACK;
            continue;
          }

          const gy0 = y >> 2;
          const fy = (y & 3) * 0.25;
          const i000 = (gy0 * 5 + gz0) * 5 + gx0;
          const i100 = i000 + 1;
          const i010 = i000 + 5;
          const i110 = i010 + 1;
          const i001 = i000 + 25;
          const i101 = i001 + 1;
          const i011 = i001 + 5;
          const i111 = i011 + 1;

          const d0 = lerp(lerp(densGrid[i000], densGrid[i100], fx), lerp(densGrid[i010], densGrid[i110], fx), fz);
          const d1 = lerp(lerp(densGrid[i001], densGrid[i101], fx), lerp(densGrid[i011], densGrid[i111], fx), fz);
          const d = lerp(d0, d1, fy);

          if (d > 0.0) {
            blocks[idx] = BLK.NETHERRACK;
          } else if (y <= LAVA_LEVEL) {
            blocks[idx] = BLK.LAVA;
          }
        }
      }
    }

    // 3. Occasional Gravel beaches near lava level (y = 32..35)
    for (let lz = 0; lz < CHUNK_Z; lz++) {
      for (let lx = 0; lx < CHUNK_X; lx++) {
        const ci = (lz << 4) | lx;
        const wx = x0 + lx;
        const wz = z0 + lz;
        if (n.noise2(wx * 0.045 + 17.2, wz * 0.045 - 9.4) <= 0.24) continue;
        for (let y = LAVA_LEVEL; y <= LAVA_LEVEL + 3; y++) {
          const idx = (y << 8) | ci;
          const aboveIdx = ((y + 1) << 8) | ci;
          if (blocks[idx] === BLK.NETHERRACK && blocks[aboveIdx] === BLK.AIR) {
            blocks[idx] = BLK.GRAVEL;
            if (y > 3 && blocks[((y - 1) << 8) | ci] === BLK.NETHERRACK) {
              blocks[((y - 1) << 8) | ci] = BLK.GRAVEL;
            }
            break;
          }
        }
      }
    }

    // 4. Hanging Glowstone clusters on cavern ceilings
    const glowAttempts = 7;
    for (let g = 0; g < glowAttempts; g++) {
      const gx = 2 + Math.floor(n.hash3(cx, g, cz, 9401) * 12);
      const gz = 2 + Math.floor(n.hash3(cx, g, cz, 9402) * 12);
      const col = (gz << 4) | gx;
      let ceilY = -1;
      for (let y = 118; y >= 48; y--) {
        if (blocks[(y << 8) | col] === BLK.NETHERRACK && blocks[((y - 1) << 8) | col] === BLK.AIR) {
          ceilY = y;
          break;
        }
      }
      if (ceilY < 0) continue;

      // Anchor in ceiling & grow branching hanging stalactite cluster
      setLocalBlock(blocks, gx, ceilY, gz, BLK.GLOWSTONE);
      setLocalBlock(blocks, gx, ceilY - 1, gz, BLK.GLOWSTONE);
      const blobs = 7 + Math.floor(n.hash3(cx, g, cz, 9403) * 8);
      for (let k = 0; k < blobs; k++) {
        const ox = Math.floor(n.hash3(cx * 19 + k, ceilY, cz * 19 + g, 9410 + k) * 5) - 2;
        const oz = Math.floor(n.hash3(cx * 23 + k, ceilY, cz * 23 + g, 9420 + k) * 5) - 2;
        const oy = -1 - Math.floor(n.hash3(cx * 29 + k, ceilY, cz * 29 + g, 9430 + k) * 4);
        if (Math.abs(ox) + Math.abs(oz) > 2) continue;
        const tx = gx + ox;
        const ty = ceilY + oy;
        const tz = gz + oz;
        if (tx >= 1 && tx < CHUNK_X - 1 && tz >= 1 && tz < CHUNK_Z - 1 && ty > LAVA_LEVEL + 4 && ty < 122) {
          const ti = (ty << 8) | (tz << 4) | tx;
          if (blocks[ti] === BLK.AIR) {
            blocks[ti] = BLK.GLOWSTONE;
          }
        }
      }
    }

    // 5. Nether Sub-Biome Surface Dressing (Crimson Nylium, Warped Nylium, Soul Sand) & Fire / Soul Fire
    for (let lz = 0; lz < CHUNK_Z; lz++) {
      for (let lx = 0; lx < CHUNK_X; lx++) {
        const ci = (lz << 4) | lx;
        const wx = x0 + lx;
        const wz = z0 + lz;
        const nb = biomes[ci];
        for (let y = LAVA_LEVEL + 1; y <= 104; y++) {
          const idx = (y << 8) | ci;
          const aboveIdx = ((y + 1) << 8) | ci;
          if (blocks[idx] !== BLK.NETHERRACK || blocks[aboveIdx] !== BLK.AIR) continue;

          if (nb === B.CRIMSON_FOREST) {
            blocks[idx] = W2.CRIMSON_NYLIUM;
          } else if (nb === B.WARPED_FOREST) {
            blocks[idx] = W2.WARPED_NYLIUM;
          } else if (nb === B.SOUL_SAND_VALLEY) {
            blocks[idx] = W2.SOUL_SAND;
            if (y > 4 && blocks[((y - 1) << 8) | ci] === BLK.NETHERRACK) {
              blocks[((y - 1) << 8) | ci] = W2.SOUL_SAND;
            }
            if (lx > 0 && lx < 15 && lz > 0 && lz < 15 && y <= 94 &&
                blocks[((y + 2) << 8) | ci] === BLK.AIR && n.hash3(wx, y, wz, 9502) < 0.022) {
              blocks[aboveIdx] = W2.SOUL_FIRE;
            }
          } else if (lx > 0 && lx < 15 && lz > 0 && lz < 15 && y <= 94 &&
                     blocks[((y + 2) << 8) | ci] === BLK.AIR) {
            if (n.hash3(wx, y, wz, 9501) < 0.011) {
              blocks[aboveIdx] = BLK.FIRE;
            }
          }
        }
      }
    }

    // 6. Huge Crimson & Warped Fungi (with glowing Shroomlight!) inside Crimson/Warped Forests
    const fungiSlots = 6;
    for (let fi = 0; fi < fungiSlots; fi++) {
      const fx = 2 + Math.floor(n.hash3(cx, fi, cz, 9601) * 12);
      const fz = 2 + Math.floor(n.hash3(cx, fi, cz, 9602) * 12);
      const col = (fz << 4) | fx;
      const nb = biomes[col];
      if (nb !== B.CRIMSON_FOREST && nb !== B.WARPED_FOREST) continue;

      const wantNylium = nb === B.CRIMSON_FOREST ? W2.CRIMSON_NYLIUM : W2.WARPED_NYLIUM;
      const stemId = nb === B.CRIMSON_FOREST ? W2.CRIMSON_STEM : W2.WARPED_STEM;
      const wartId = nb === B.CRIMSON_FOREST ? W2.CRIMSON_WART_BLOCK : W2.WARPED_WART_BLOCK;

      let floorY = -1;
      for (let y = LAVA_LEVEL + 1; y <= 92; y++) {
        if (blocks[(y << 8) | col] === wantNylium && blocks[((y + 1) << 8) | col] === BLK.AIR) {
          // Verify at least 8 blocks of clear headroom
          let clear = true;
          for (let ky = 1; ky <= 8; ky++) {
            if (blocks[((y + ky) << 8) | col] !== BLK.AIR) { clear = false; break; }
          }
          if (clear) { floorY = y; break; }
        }
      }
      if (floorY < 0) continue;

      const stemH = 4 + Math.floor(n.hash3(cx, fi, cz, 9603) * 5);
      const capY = Math.min(116, floorY + stemH);
      for (let y = floorY + 1; y <= capY; y++) {
        setLocalBlock(blocks, fx, y, fz, stemId);
      }

      // Bell-shaped wart cap (lower 2 layers radius 2, top crown radius 1) + embedded Shroomlights
      for (let dy = -1; dy <= 1; dy++) {
        const ly = capY + dy;
        const rad = dy === 1 ? 1 : 2;
        for (let dz = -rad; dz <= rad; dz++) {
          for (let dx = -rad; dx <= rad; dx++) {
            if (dx === 0 && dz === 0 && dy <= 0) continue;
            if (rad === 2 && Math.abs(dx) === 2 && Math.abs(dz) === 2 && dy === 0) continue;
            const tx = fx + dx;
            const tz = fz + dz;
            if (tx < 0 || tx >= CHUNK_X || tz < 0 || tz >= CHUNK_Z || ly >= CHUNK_Y - 2) continue;
            const ti = (ly << 8) | (tz << 4) | tx;
            if (blocks[ti] === BLK.AIR) {
              const isShroom = dy === -1 && Math.abs(dx) <= 1 && Math.abs(dz) <= 1 &&
                               n.hash3(x0 + tx, ly, z0 + tz, 9610) < 0.35;
              blocks[ti] = isShroom ? W2.SHROOMLIGHT : wartId;
            }
          }
        }
      }
      // Guarantee at least one glowing Shroomlight tucked beneath the fungus cap
      if (fx + 1 < CHUNK_X && blocks[((capY - 1) << 8) | (fz << 4) | (fx + 1)] === wartId) {
        blocks[((capY - 1) << 8) | (fz << 4) | (fx + 1)] = W2.SHROOMLIGHT;
      }
    }

    // 7. Soul Sand Valley Towering Basalt Pillars
    const basaltAttempts = 5;
    for (let bi = 0; bi < basaltAttempts; bi++) {
      const bx = 2 + Math.floor(n.hash3(cx, bi, cz, 9701) * 12);
      const bz = 2 + Math.floor(n.hash3(cx, bi, cz, 9702) * 12);
      const col = (bz << 4) | bx;
      if (biomes[col] !== B.SOUL_SAND_VALLEY) continue;

      let baseY = -1;
      for (let y = LAVA_LEVEL; y <= 74; y++) {
        const id = blocks[(y << 8) | col];
        if ((id === W2.SOUL_SAND || id === BLK.NETHERRACK) && blocks[((y + 1) << 8) | col] === BLK.AIR) {
          baseY = y;
          break;
        }
      }
      if (baseY < 0) continue;

      const maxH = Math.min(118, baseY + 14 + Math.floor(n.hash3(cx, bi, cz, 9703) * 18));
      for (let y = baseY; y <= maxH; y++) {
        if (y > baseY + 2 && blocks[(y << 8) | col] === BLK.NETHERRACK) break;
        setLocalBlock(blocks, bx, y, bz, W2.BASALT);
        // Wider plus-shaped base & mid-column ribs
        if (y < baseY + 8 || ((y + bi) % 3 === 0)) {
          setLocalBlock(blocks, bx + 1, y, bz, W2.BASALT);
          setLocalBlock(blocks, bx - 1, y, bz, W2.BASALT);
          setLocalBlock(blocks, bx, y, bz + 1, W2.BASALT);
          setLocalBlock(blocks, bx, y, bz - 1, W2.BASALT);
        }
      }
    }

    // 8. Deterministic Multi-Chunk Nether Fortresses (cell = 12 chunks, y = 52..62)
    stampNetherFortress(chunk, effSeed);

    chunk.generated = true;
    chunk.lit = false;
    chunk.dirty = true;
    return chunk;
  }

  WorldGen.prototype.generateNetherChunk = function (chunk) {
    return fillNetherChunkData(chunk, this.noise, this.seed);
  };

  WorldGen.generateNetherChunk = function (cx, cz, noiseSet, seed) {
    if (cx && typeof cx === 'object' && cx.blocks) {
      const chunkObj = cx;
      const normSeed = normalizeSeed(noiseSet !== undefined ? noiseSet : seed);
      const nWrap = wrapNoiseSet(normSeed, cz);
      return fillNetherChunkData(chunkObj, nWrap, normSeed);
    }
    const normSeed = normalizeSeed(seed !== undefined ? seed : 1337);
    const nWrap = wrapNoiseSet(normSeed, noiseSet);
    const chunk = {
      cx: cx | 0,
      cz: cz | 0,
      key: (cx | 0) + ',' + (cz | 0),
      dimension: 'nether',
      blocks: new Uint8Array(CHUNK_X * CHUNK_Y * CHUNK_Z),
      meta: new Uint8Array(CHUNK_X * CHUNK_Y * CHUNK_Z),
      light: new Uint8Array(CHUNK_X * CHUNK_Y * CHUNK_Z),
      biomes: new Uint8Array(CHUNK_X * CHUNK_Z),
      pendingChests: [],
      pendingMobs: [],
      pendingCrystals: [],
      structures: [],
      spawnerPads: [],
      generated: false,
      lit: false,
      dirty: true,
      urgent: false,
      modified: false,
    };
    return fillNetherChunkData(chunk, nWrap, normSeed);
  };

  // --- The End Dimension ---
  const END_PILLAR_RING_RADIUS = 26;
  const END_PILLAR_COUNT = 8;

  function getEndPillarPositions() {
    const list = [];
    for (let i = 0; i < END_PILLAR_COUNT; i++) {
      const ang = (i / END_PILLAR_COUNT) * Math.PI * 2;
      const wx = Math.round(Math.cos(ang) * END_PILLAR_RING_RADIUS);
      const wz = Math.round(Math.sin(ang) * END_PILLAR_RING_RADIUS);
      const topY = 76 + (i % 4) * 5;
      list.push({
        index: i,
        wx,
        wz,
        radius: 2,
        topY,
      });
    }
    return list;
  }

  WorldGen.getEndPillarPositions = getEndPillarPositions;

  function fillEndChunkData(chunk, n) {
    const BLK = MC.BLOCKS;
    const B = MC.BIOMES;
    const END_STONE = BLK.END_STONE || 60;
    const blocks = chunk.blocks;
    if (!chunk.meta) chunk.meta = new Uint8Array(CHUNK_X * CHUNK_Y * CHUNK_Z);
    const meta = chunk.meta;
    const biomes = chunk.biomes;
    const cx = chunk.cx | 0;
    const cz = chunk.cz | 0;
    const x0 = cx * CHUNK_X;
    const z0 = cz * CHUNK_Z;

    blocks.fill(BLK.AIR);
    meta.fill(0);
    biomes.fill(B.THE_END !== undefined ? B.THE_END : 10);
    chunk.pendingChests = [];
    chunk.pendingMobs = [];
    chunk.pendingCrystals = [];
    chunk.dimension = 'end';

    // 1. Main Floating End Stone Island (radius ~44 around 0,0) + sparse outer islets
    for (let lz = 0; lz < CHUNK_Z; lz++) {
      const wz = z0 + lz;
      for (let lx = 0; lx < CHUNK_X; lx++) {
        const wx = x0 + lx;
        const colIdx = (lz << 4) | lx;
        const dist = Math.hypot(wx, wz);
        const edgeJitter = n.noise2(wx * 0.045 + 12.1, wz * 0.045 - 8.7) * 4.5;
        const effRadius = 44.0 + edgeJitter;

        if (dist <= effRadius) {
          const normR = dist / effRadius;
          const hill = n.detailFbm2(wx * 0.032 + 5.2, wz * 0.032 - 9.4, 3);
          const craterFlat = smoothstep(0.0, 0.25, normR);
          const topY = Math.round(60 + craterFlat * (hill * 4.5 - normR * normR * 3.0));
          const underNoise = n.noise2(wx * 0.08 - 31.0, wz * 0.08 + 19.0) * 5.0;
          const depth = Math.max(2, Math.round((1.0 - normR * normR) * 28.0 + underNoise));
          const botY = Math.max(12, topY - depth);

          for (let y = botY; y <= topY; y++) {
            blocks[(y << 8) | colIdx] = END_STONE;
          }
        } else if (dist > 74) {
          const isletNoise = n.detailFbm2(wx * 0.024 + 91.0, wz * 0.024 - 63.0, 3);
          if (isletNoise > 0.36) {
            const strength = (isletNoise - 0.36) / 0.35;
            const topY = Math.round(56 + strength * 7.0);
            const botY = Math.max(24, Math.round(55 - strength * 12.0));
            for (let y = botY; y <= topY; y++) {
              blocks[(y << 8) | colIdx] = END_STONE;
            }
          }
        }
      }
    }

    // 2. 8 Tall Obsidian Pillars in a ring topped with Bedrock pedestals & End Crystals
    const pillars = getEndPillarPositions();
    for (let i = 0; i < pillars.length; i++) {
      const p = pillars[i];
      if (p.wx + p.radius < x0 || p.wx - p.radius >= x0 + CHUNK_X) continue;
      if (p.wz + p.radius < z0 || p.wz - p.radius >= z0 + CHUNK_Z) continue;

      for (let dz = -p.radius; dz <= p.radius; dz++) {
        for (let dx = -p.radius; dx <= p.radius; dx++) {
          if (Math.abs(dx) === p.radius && Math.abs(dz) === p.radius) continue; // rounded octagon
          const lx = (p.wx + dx) - x0;
          const lz = (p.wz + dz) - z0;
          if (lx < 0 || lx >= CHUNK_X || lz < 0 || lz >= CHUNK_Z) continue;
          for (let y = 44; y <= p.topY; y++) {
            setLocalBlock(blocks, lx, y, lz, BLK.OBSIDIAN, meta, 0);
          }
        }
      }

      // Pedestal Bedrock & End Crystal marker at exact pillar center
      const clx = p.wx - x0;
      const clz = p.wz - z0;
      if (clx >= 0 && clx < CHUNK_X && clz >= 0 && clz < CHUNK_Z) {
        setLocalBlock(blocks, clx, p.topY, clz, BLK.BEDROCK, meta, 0);
        setLocalBlock(blocks, clx, p.topY + 1, clz, BLK.AIR, meta, 0);
        chunk.pendingCrystals.push({
          wx: p.wx + 0.5,
          wy: p.topY + 1.0,
          wz: p.wz + 0.5,
          pillarIndex: p.index,
        });
      }
    }

    // 3. End Exit Portal Fountain at (0, 60, 0) — rim & central bedrock pillar (activates when Dragon dies)
    if (x0 <= 3 && x0 + CHUNK_X > -3 && z0 <= 3 && z0 + CHUNK_Z > -3) {
      for (let dz = -3; dz <= 3; dz++) {
        for (let dx = -3; dx <= 3; dx++) {
          const d2 = dx * dx + dz * dz;
          if (d2 > 10) continue;
          const lx = dx - x0;
          const lz = dz - z0;
          if (lx < 0 || lx >= CHUNK_X || lz < 0 || lz >= CHUNK_Z) continue;
          const isRim = d2 >= 4;
          setLocalBlock(blocks, lx, 59, lz, BLK.BEDROCK, meta, 0);
          setLocalBlock(blocks, lx, 60, lz, isRim ? BLK.BEDROCK : BLK.AIR, meta, 0);
          for (let y = 61; y <= 66; y++) {
            setLocalBlock(blocks, lx, y, lz, BLK.AIR, meta, 0);
          }
        }
      }
      // Central bedrock spire (0, 60..64, 0) + 4 wall torches at y = 63
      const setWorld = (wx, wy, wz, id, mv) => {
        const lx = wx - x0;
        const lz = wz - z0;
        if (lx >= 0 && lx < CHUNK_X && lz >= 0 && lz < CHUNK_Z) {
          setLocalBlock(blocks, lx, wy, lz, id, meta, mv);
        }
      };
      for (let y = 60; y <= 64; y++) {
        setWorld(0, y, 0, BLK.BEDROCK, 0);
      }
      setWorld(0, 63, 1, BLK.TORCH, 1);  // mounted on -Z wall
      setWorld(0, 63, -1, BLK.TORCH, 2); // mounted on +Z wall
      setWorld(1, 63, 0, BLK.TORCH, 3);  // mounted on -X wall
      setWorld(-1, 63, 0, BLK.TORCH, 4); // mounted on +X wall
    }

    // 4. Safe Obsidian Spawn Platform at (0, 59, 36) (5x5 pad with open headroom)
    if (x0 <= 2 && x0 + CHUNK_X > -2 && z0 <= 38 && z0 + CHUNK_Z > 33) {
      for (let wz = 34; wz <= 38; wz++) {
        for (let wx = -2; wx <= 2; wx++) {
          const lx = wx - x0;
          const lz = wz - z0;
          if (lx < 0 || lx >= CHUNK_X || lz < 0 || lz >= CHUNK_Z) continue;
          setLocalBlock(blocks, lx, 59, lz, BLK.OBSIDIAN, meta, 0);
          for (let y = 60; y <= 64; y++) {
            setLocalBlock(blocks, lx, y, lz, BLK.AIR, meta, 0);
          }
        }
      }
    }

    chunk.generated = true;
    chunk.lit = false;
    chunk.dirty = true;
    return chunk;
  }

  WorldGen.prototype.generateEndChunk = function (chunk) {
    return fillEndChunkData(chunk, this.noise);
  };

  WorldGen.generateEndChunk = function (cx, cz, noiseSet, seed) {
    if (cx && typeof cx === 'object' && cx.blocks) {
      const chunkObj = cx;
      const nWrap = wrapNoiseSet(normalizeSeed(noiseSet !== undefined ? noiseSet : seed), cz);
      return fillEndChunkData(chunkObj, nWrap);
    }
    const normSeed = normalizeSeed(seed !== undefined ? seed : 1337);
    const nWrap = wrapNoiseSet(normSeed, noiseSet);
    const chunk = {
      cx: cx | 0,
      cz: cz | 0,
      key: (cx | 0) + ',' + (cz | 0),
      dimension: 'end',
      blocks: new Uint8Array(CHUNK_X * CHUNK_Y * CHUNK_Z),
      meta: new Uint8Array(CHUNK_X * CHUNK_Y * CHUNK_Z),
      light: new Uint8Array(CHUNK_X * CHUNK_Y * CHUNK_Z),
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
    return fillEndChunkData(chunk, nWrap);
  };

  WorldGen.prototype.generateChunk = function (chunk, dimension) {
    const dim = dimension || (chunk && chunk.dimension) || 'overworld';
    if (dim === 'nether') {
      return this.generateNetherChunk(chunk);
    }
    if (dim === 'end') {
      return this.generateEndChunk(chunk);
    }

    const BLK = MC.BLOCKS;
    const B = getBiomes();
    const W2 = getW2Blocks();
    const blocks = chunk.blocks;
    if (!chunk.meta) chunk.meta = new Uint8Array(CHUNK_X * CHUNK_Y * CHUNK_Z);
    const meta = chunk.meta;
    const biomes = chunk.biomes;
    const cx = chunk.cx;
    const cz = chunk.cz;
    const x0 = cx * CHUNK_X;
    const z0 = cz * CHUNK_Z;
    const n = this.noise;

    blocks.fill(BLK.AIR);
    meta.fill(0);
    chunk.pendingChests = [];
    chunk.pendingMobs = [];
    chunk.pendingCrystals = [];
    chunk.structures = [];
    chunk.spawnerPads = [];
    chunk.isStronghold = false;
    chunk.dimension = 'overworld';

    // WorldModes special chunk override (Superflat, Skyblock)
    const worldMode = this.worldMode || 'default';
    if (MC.WorldModes && typeof MC.WorldModes.generateSpecialChunk === 'function') {
      if (MC.WorldModes.generateSpecialChunk(worldMode, cx, cz, blocks, meta, CHUNK_X, CHUNK_Y, BLK)) {
        if (biomes) biomes.fill(B.PLAINS);
        chunk.generated = true;
        chunk.lit = false;
        chunk.dirty = true;
        return;
      }
    }

    // 1. Sample 18x18 heights (with 1-block border) for accurate cliff slope detection
    const padH = new Int16Array(18 * 18);
    const heights = new Uint8Array(256);
    const temps = new Float32Array(256);
    const details = new Float32Array(256);
    let maxH = SEA_LEVEL;

    for (let pz = -1; pz <= CHUNK_Z; pz++) {
      for (let px = -1; px <= CHUNK_X; px++) {
        const col = this.sampleColumn(x0 + px, z0 + pz);
        padH[(pz + 1) * 18 + (px + 1)] = col.height;
        if (px >= 0 && px < CHUNK_X && pz >= 0 && pz < CHUNK_Z) {
          const ci = (pz << 4) | px;
          heights[ci] = col.height;
          biomes[ci] = col.biome;
          temps[ci] = col.temp;
          details[ci] = col.detail;
          if (col.height > maxH) maxH = col.height;
        }
      }
    }

    // 2. Fill terrain columns (bedrock, stone, biome strata, water, snow/ice)
    for (let lz = 0; lz < CHUNK_Z; lz++) {
      for (let lx = 0; lx < CHUNK_X; lx++) {
        const ci = (lz << 4) | lx;
        const h = heights[ci];
        const biome = biomes[ci];
        const temp = temps[ci];
        const detail = details[ci];
        const wx = x0 + lx;
        const wz = z0 + lz;

        const pIdx = (lz + 1) * 18 + (lx + 1);
        const slope = Math.max(
          Math.abs(padH[pIdx + 1] - h),
          Math.abs(padH[pIdx - 1] - h),
          Math.abs(padH[pIdx + 18] - h),
          Math.abs(padH[pIdx - 18] - h)
        );

        let topBlock = BLK.GRASS;
        let subBlock = BLK.DIRT;
        let subDepth = 3;

        if (biome === B.DESERT) {
          topBlock = BLK.SAND;
          subBlock = BLK.SAND;
          subDepth = 3;
        } else if (biome === B.BEACH) {
          topBlock = BLK.SAND;
          subBlock = BLK.SAND;
          subDepth = 3;
        } else if (biome === B.OCEAN || biome === B.RIVER) {
          const patch = n.noise2(wx * 0.08 + 7.4, wz * 0.08 - 13.2);
          if (patch > 0.35 && h >= SEA_LEVEL - 8) {
            topBlock = BLK.CLAY;
            subBlock = BLK.CLAY;
            subDepth = 2;
          } else if (patch < -0.25) {
            topBlock = BLK.GRAVEL;
            subBlock = BLK.GRAVEL;
            subDepth = 2;
          } else {
            topBlock = BLK.SAND;
            subBlock = BLK.DIRT;
            subDepth = 3;
          }
        } else if (biome === B.MOUNTAINS) {
          const snowLine = 81 + detail * 4.5;
          if (h >= snowLine && slope < 4) {
            topBlock = BLK.SNOW;
            subBlock = slope >= 3 ? BLK.STONE : BLK.DIRT;
            subDepth = 2;
          } else if (slope >= 3 || h >= 72) {
            topBlock = (slope < 3 && detail > 0.25) ? BLK.GRAVEL : BLK.STONE;
            subBlock = BLK.STONE;
            subDepth = 1;
          } else {
            topBlock = BLK.GRASS;
            subBlock = BLK.DIRT;
            subDepth = 3;
          }
        } else if (biome === B.TAIGA) {
          const taigaSnow = h >= 62 || (temp < -0.36 && detail > -0.15);
          topBlock = taigaSnow ? BLK.SNOW : BLK.GRASS;
          subBlock = BLK.DIRT;
          subDepth = 3;
        } else if (biome === B.BADLANDS) {
          if (h <= SEA_LEVEL + 6) {
            topBlock = W2.RED_SAND;
            subBlock = W2.RED_SAND;
            subDepth = 2;
          } else {
            topBlock = W2.TERRACOTTA;
            subBlock = W2.TERRACOTTA;
            subDepth = 4;
          }
        } else if (biome === B.SWAMP) {
          if (h < SEA_LEVEL) {
            const patch = n.noise2(wx * 0.09 + 11.4, wz * 0.09 - 6.2);
            topBlock = patch > 0.2 ? BLK.CLAY : BLK.DIRT;
            subBlock = BLK.DIRT;
            subDepth = 2;
          } else {
            topBlock = BLK.GRASS;
            subBlock = BLK.DIRT;
            subDepth = 3;
          }
        }

        // Submerged non-ocean shores turn sandy/muddy
        if (h < SEA_LEVEL && biome !== B.OCEAN && biome !== B.RIVER && biome !== B.SWAMP) {
          topBlock = biome === B.BADLANDS ? W2.RED_SAND : BLK.SAND;
          subBlock = BLK.DIRT;
          subDepth = 3;
        }

        const badlandsWobble = biome === B.BADLANDS
          ? Math.round(n.noise2(wx * 0.015 + 42.1, wz * 0.015 - 19.3) * 2)
          : 0;

        // Fill solid column (Stone transitions smoothly to Deepslate below y=22)
        const DEEPSLATE_ID = BLK.DEEPSLATE || 242;
        for (let y = 0; y <= h; y++) {
          const idx = (y << 8) | ci;
          if (y === 0) {
            blocks[idx] = BLK.BEDROCK;
          } else if (y === 1 && n.hash3(wx, y, wz, 11) < 0.65) {
            blocks[idx] = BLK.BEDROCK;
          } else if (y === 2 && n.hash3(wx, y, wz, 12) < 0.28) {
            blocks[idx] = BLK.BEDROCK;
          } else if (biome === B.BADLANDS && y >= 32) {
            if (h <= SEA_LEVEL + 6 && y >= h - 1) {
              blocks[idx] = W2.RED_SAND;
              meta[idx] = 0;
            } else {
              blocks[idx] = W2.TERRACOTTA;
              meta[idx] = BADLANDS_STRATA[(y + badlandsWobble) & 15];
            }
          } else if (y === h) {
            blocks[idx] = topBlock;
          } else if (y >= h - subDepth) {
            blocks[idx] = subBlock;
          } else if ((biome === B.DESERT || biome === B.BEACH) && y >= h - subDepth - 4) {
            blocks[idx] = BLK.SANDSTONE;
          } else if (y < 14 || (y <= 22 && n.hash3(wx, y, wz, 221) < (23 - y) * 0.115)) {
            blocks[idx] = DEEPSLATE_ID;
          } else {
            blocks[idx] = BLK.STONE;
          }
        }

        // Water & frozen cold-taiga ice up to SEA_LEVEL
        if (h < SEA_LEVEL) {
          const freezeSurface = temp < -0.38 && (biome === B.TAIGA || biome === B.RIVER);
          for (let y = h + 1; y <= SEA_LEVEL; y++) {
            const idx = (y << 8) | ci;
            blocks[idx] = (y === SEA_LEVEL && freezeSurface) ? BLK.ICE : BLK.WATER;
          }
        }
      }
    }

    // 3. Real 3D spaghetti & cheese caves (4x4x4 trilinearly interpolated grid) + lava pools at y <= 8
    const caveTopY = Math.min(CHUNK_Y - 4, maxH + 2);
    const gridYCount = Math.ceil(caveTopY / 4) + 1;
    const gridSize = 5 * gridYCount * 5;
    const gA = new Float32Array(gridSize);
    const gB = new Float32Array(gridSize);
    const gCheese = new Float32Array(gridSize);

    for (let gy = 0; gy < gridYCount; gy++) {
      const wy = gy * 4;
      for (let gz = 0; gz < 5; gz++) {
        const wz = z0 + gz * 4;
        for (let gx = 0; gx < 5; gx++) {
          const wx = x0 + gx * 4;
          const gi = (gy * 5 + gz) * 5 + gx;
          gA[gi] = n.caveAN3(wx * 0.036 + 11.3, wy * 0.048, wz * 0.036 - 7.1);
          gB[gi] = n.caveBN3(wx * 0.036 - 29.7, wy * 0.048 + 19.4, wz * 0.036 + 43.2);
          gCheese[gi] = n.caveAN3(wx * 0.022 - 140.5, wy * 0.032 + 77.2, wz * 0.022 + 95.8);
        }
      }
    }

    for (let lz = 0; lz < CHUNK_Z; lz++) {
      const gz0 = lz >> 2;
      const fz = (lz & 3) * 0.25;
      for (let lx = 0; lx < CHUNK_X; lx++) {
        const gx0 = lx >> 2;
        const fx = (lx & 3) * 0.25;
        const ci = (lz << 4) | lx;
        const surfH = heights[ci];
        const biome = biomes[ci];
        const isWetBiome = biome === B.OCEAN || biome === B.RIVER || biome === B.BEACH || surfH <= SEA_LEVEL + 2;
        const maxCarveY = isWetBiome ? Math.min(surfH - 4, SEA_LEVEL - 5) : surfH;

        for (let y = 3; y <= maxCarveY; y++) {
          const gy0 = y >> 2;
          const fy = (y & 3) * 0.25;

          const i000 = (gy0 * 5 + gz0) * 5 + gx0;
          const i100 = i000 + 1;
          const i010 = i000 + 5;
          const i110 = i010 + 1;
          const i001 = i000 + 25;
          const i101 = i001 + 1;
          const i011 = i001 + 5;
          const i111 = i011 + 1;

          const a0 = lerp(lerp(gA[i000], gA[i100], fx), lerp(gA[i010], gA[i110], fx), fz);
          const a1 = lerp(lerp(gA[i001], gA[i101], fx), lerp(gA[i011], gA[i111], fx), fz);
          const a = lerp(a0, a1, fy);

          const b0 = lerp(lerp(gB[i000], gB[i100], fx), lerp(gB[i010], gB[i110], fx), fz);
          const b1 = lerp(lerp(gB[i001], gB[i101], fx), lerp(gB[i011], gB[i111], fx), fz);
          const b = lerp(b0, b1, fy);

          // Spaghetti tunnels (can break surface on dry land for natural cave entrances!)
          const spagSq = a * a + b * b;
          const nearSurf = surfH - y;
          const spagThresh = nearSurf <= 3 ? 0.0105 : 0.0135;
          let carve = spagSq < spagThresh;

          // Deep cheese caverns (y = 6..46, wider deep caverns below y=22, safely below surface roof)
          if (!carve && y >= 6 && y <= 46 && nearSurf >= 6) {
            const c0 = lerp(lerp(gCheese[i000], gCheese[i100], fx), lerp(gCheese[i010], gCheese[i110], fx), fz);
            const c1 = lerp(lerp(gCheese[i001], gCheese[i101], fx), lerp(gCheese[i011], gCheese[i111], fx), fz);
            const cVal = lerp(c0, c1, fy);
            const cheeseThresh = y <= 22 ? 0.39 : 0.44;
            if (cVal > cheeseThresh) carve = true;
          }

          if (carve) {
            const idx = (y << 8) | ci;
            const cur = blocks[idx];
            if (cur !== BLK.BEDROCK && cur !== BLK.WATER && cur !== BLK.ICE) {
              blocks[idx] = y <= 9 ? BLK.LAVA : BLK.AIR;
            }
          }
        }
      }
    }

    // 4. Depth-stratified ore veins + underground dirt/gravel pockets (incl. Deepslate Diamond/Emerald)
    this._stampOreVeins(blocks, biomes, cx, cz);

    // 4b. v4 Underground Biomes & Geodes: Lush Caves, Amethyst Geodes, Deep Dark Pockets & Ruins
    this._stampLushCaves(chunk, heights, biomes, cx, cz);
    this._stampAmethystGeodes(chunk, heights, cx, cz);
    this._stampDeepDark(chunk, heights, biomes, cx, cz);

    // 5. Cross-chunk-safe deterministic trees (Oak, Birch, Spruce, Jungle, Swamp Oak, Acacia, Cherry)
    this._stampTrees(blocks, cx, cz);

    // 6. Surface flora (Tall Grass, Flowers, Sugar Cane, Cacti, Bamboo, Melons, Lily Pads)
    this._stampFlora(blocks, heights, biomes, cx, cz, meta);

    // 7. Natural structures (Villages, Desert Pyramids, Witch Huts, Dungeons, Deterministic Strongholds)
    this._stampStructures(chunk, heights, biomes, cx, cz);

    chunk.generated = true;
    chunk.lit = false;
    chunk.dirty = true;
  };

  MC.WorldGen = WorldGen;
})(window.MC = window.MC || {});
