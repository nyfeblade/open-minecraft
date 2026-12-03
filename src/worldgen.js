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

  function WorldGen(seed) {
    this.seed = normalizeSeed(seed);
    this.noise = wrapNoiseSet(this.seed);
    this._guaranteedVillageChunk = null;
  }

  WorldGen.create = function (seed) {
    return new WorldGen(seed);
  };

  WorldGen.createGenerator = function (seed) {
    return new WorldGen(seed);
  };

  WorldGen.prototype.sampleColumn = function (wx, wz) {
    const n = this.noise;
    const B = MC.BIOMES;

    // Slight positive bias on continentalness (~68% land, ~32% oceans) so spawn & exploration feel rich
    const cont = n.contFbm2(wx * 0.0019 + 17.3, wz * 0.0019 - 41.7, 4) + 0.14;
    const temp = n.tempFbm2(wx * 0.0017 - 120.4, wz * 0.0017 + 88.1, 3);
    const humid = n.humidFbm2(wx * 0.0019 + 210.9, wz * 0.0019 + 153.2, 3);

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

    // Ocean floor elevation
    const oceanY = SEA_LEVEL - 16.0 + (cont + 0.45) * 20.0 + hills * 4.5 + detail * 1.2;

    // Land elevation: smooth coastal ramp + rolling biome hills + dramatic snow-capped mountains
    const inlandLift = smoothstep(-0.04, 0.55, cont) * 12.0;
    const hillAmp = lerp(8.5, 4.6, desertFactor);
    const duneDetail = desertFactor * Math.abs(detail) * 1.6;
    const mtnLift = mtnRegion * (16.0 + mtnRidge * mtnRidge * 54.0);
    let landY = SEA_LEVEL + 2.0 + inlandLift + hills * hillAmp + detail * 1.8 + duneDetail + mtnLift;

    let rawH = lerp(oceanY, landY, landMask);

    // Carve smooth winding river valleys inland (dampened inside tall mountain cores)
    const riverStrength = riverMask * smoothstep(0.15, 0.45, landMask) * (1.0 - smoothstep(0.55, 0.85, mtnRegion));
    if (riverStrength > 0.001) {
      const riverBed = SEA_LEVEL - 4.5 + detail * 1.3;
      rawH = lerp(rawH, riverBed, riverStrength * 0.94);
    }

    const height = Math.max(10, Math.min(CHUNK_Y - 12, Math.round(rawH)));

    // Biome classification
    let biome;
    if (landMask < 0.30 && height <= SEA_LEVEL) {
      biome = B.OCEAN;
    } else if (riverStrength > 0.36 && height <= SEA_LEVEL + 2) {
      biome = B.RIVER;
    } else if (height <= SEA_LEVEL + 2 && mtnRegion < 0.34 && desertFactor < 0.45) {
      biome = B.BEACH;
    } else if (mtnRegion > 0.40 || height >= 75) {
      biome = B.MOUNTAINS;
    } else if (temp < -0.20) {
      biome = B.TAIGA;
    } else if (temp > 0.20 && humid < 0.08) {
      biome = B.DESERT;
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

  WorldGen.prototype.getBiome = function (wx, wz) {
    return this.sampleColumn(Math.floor(wx), Math.floor(wz)).biome;
  };

  WorldGen.prototype.getSurfaceHeight = function (wx, wz) {
    return this.sampleColumn(Math.floor(wx), Math.floor(wz)).height;
  };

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

  WorldGen.prototype._stampOreVeins = function (blocks, cx, cz) {
    const BLK = MC.BLOCKS;
    const hash3 = this.noise.hash3;

    function stampVein(blockId, attempts, minY, maxY, minSize, maxSize, salt) {
      const spanY = Math.max(1, maxY - minY + 1);
      for (let i = 0; i < attempts; i++) {
        let vx = 1 + Math.floor(hash3(cx, i, cz, salt) * 14);
        let vy = minY + Math.floor(hash3(cx, i, cz, salt + 1) * spanY);
        let vz = 1 + Math.floor(hash3(cx, i, cz, salt + 2) * 14);
        const count = minSize + Math.floor(hash3(cx, i, cz, salt + 3) * (maxSize - minSize + 1));
        for (let k = 0; k < count; k++) {
          if (vx >= 0 && vx < CHUNK_X && vy >= minY && vy <= maxY && vz >= 0 && vz < CHUNK_Z) {
            const idx = (vy << 8) | (vz << 4) | vx;
            if (blocks[idx] === BLK.STONE) {
              blocks[idx] = blockId;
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

    // Depth-stratified ore veins
    stampVein(BLK.COAL_ORE, 18, 5, 80, 6, 11, 2201);
    stampVein(BLK.IRON_ORE, 14, 4, 56, 4, 8, 2301);
    stampVein(BLK.GOLD_ORE, 4, 4, 28, 3, 6, 2401);
    stampVein(BLK.REDSTONE_ORE, 6, 4, 18, 4, 7, 2501);
    stampVein(BLK.DIAMOND_ORE, 3, 4, 15, 2, 5, 2601);
  };

  WorldGen.prototype._stampTrees = function (blocks, cx, cz) {
    const BLK = MC.BLOCKS;
    const B = MC.BIOMES;
    const hash2 = this.noise.hash2;
    const x0 = cx * CHUNK_X;
    const z0 = cz * CHUNK_Z;

    function setTreeBlock(wx, wy, wz, id, overwriteLogsOnly) {
      if (wy < 1 || wy >= CHUNK_Y - 1) return;
      const lx = wx - x0;
      const lz = wz - z0;
      if (lx < 0 || lx >= CHUNK_X || lz < 0 || lz >= CHUNK_Z) return;
      const idx = (wy << 8) | (lz << 4) | lx;
      const cur = blocks[idx];
      if (overwriteLogsOnly) {
        if (cur === BLK.AIR || cur === BLK.OAK_LEAVES || cur === BLK.BIRCH_LEAVES || cur === BLK.SPRUCE_LEAVES ||
            cur === BLK.TALL_GRASS || cur === BLK.POPPY || cur === BLK.DANDELION) {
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

    // Evaluate deterministic 5x5 world cells across a full 1-chunk-safe margin so canopies never clip
    const CELL = 5;
    const minGx = Math.floor((x0 - 8) / CELL);
    const maxGx = Math.floor((x0 + CHUNK_X + 7) / CELL);
    const minGz = Math.floor((z0 - 8) / CELL);
    const maxGz = Math.floor((z0 + CHUNK_Z + 7) / CELL);

    for (let gx = minGx; gx <= maxGx; gx++) {
      for (let gz = minGz; gz <= maxGz; gz++) {
        const tx = gx * CELL + 1 + Math.floor(hash2(gx, gz, 101) * 3);
        const tz = gz * CELL + 1 + Math.floor(hash2(gx, gz, 102) * 3);

        // Quick bounding check before sampling climate
        if (tx < x0 - 4 || tx > x0 + CHUNK_X + 3 || tz < z0 - 4 || tz > z0 + CHUNK_Z + 3) continue;

        const col = this.sampleColumn(tx, tz);
        const biome = col.biome;
        const h = col.height;

        if (h < SEA_LEVEL + 1 || h > CHUNK_Y - 14) continue;
        if (biome === B.OCEAN || biome === B.BEACH || biome === B.DESERT || biome === B.RIVER) continue;

        const chance = hash2(gx, gz, 103);
        let treeType = -1; // 0 oak, 1 birch, 2 spruce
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
        } else {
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
        }
      }
    }
  };

  WorldGen.prototype._stampFlora = function (blocks, heights, biomes, cx, cz) {
    const BLK = MC.BLOCKS;
    const B = MC.BIOMES;
    const hash2 = this.noise.hash2;
    const noise2 = this.noise.noise2;
    const x0 = cx * CHUNK_X;
    const z0 = cz * CHUNK_Z;

    for (let lz = 0; lz < CHUNK_Z; lz++) {
      for (let lx = 0; lx < CHUNK_X; lx++) {
        const colIdx = (lz << 4) | lx;
        const h = heights[colIdx];
        if (h < SEA_LEVEL || h >= CHUNK_Y - 5) continue;

        const wx = x0 + lx;
        const wz = z0 + lz;
        const biome = biomes[colIdx];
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

        // Desert Cacti (only on sand, spaced from solid neighbors)
        if (biome === B.DESERT && groundId === BLK.SAND && lx > 0 && lx < 15 && lz > 0 && lz < 15) {
          if (hash2(wx, wz, 510) < 0.0085) {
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
    return id === BLK.STONE || id === BLK.DIRT || id === BLK.GRASS ||
           id === BLK.SAND || id === BLK.SANDSTONE || id === BLK.GRAVEL ||
           id === BLK.CLAY || id === BLK.SNOW || id === BLK.COBBLESTONE ||
           id === BLK.MOSSY_COBBLE || id === BLK.BEDROCK;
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

  function setLocalBlock(blocks, lx, y, lz, id) {
    if (lx < 0 || lx >= CHUNK_X || lz < 0 || lz >= CHUNK_Z || y < 1 || y >= CHUNK_Y - 1) return;
    blocks[(y << 8) | (lz << 4) | lx] = id;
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
    const x0 = cx * CHUNK_X;
    const z0 = cz * CHUNK_Z;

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
    for (let y = fy + 1; y <= fy + 8; y++) {
      for (let lz = 3; lz <= 11; lz++) {
        for (let lx = 3; lx <= 11; lx++) {
          setLocalBlock(blocks, lx, y, lz, BLK.AIR);
        }
      }
    }
    // Clear entrance porch air
    for (let y = fy + 1; y <= fy + 4; y++) {
      for (let lx = 5; lx <= 9; lx++) {
        setLocalBlock(blocks, lx, y, 11, BLK.AIR);
        setLocalBlock(blocks, lx, y, 12, BLK.AIR);
      }
    }

    // 2. Cobblestone foundation + stilts + cozy Oak Planks interior floor
    for (let lz = 4; lz <= 10; lz++) {
      for (let lx = 4; lx <= 10; lx++) {
        const isEdge = lx === 4 || lx === 10 || lz === 4 || lz === 10;
        setLocalBlock(blocks, lx, fy, lz, isEdge ? BLK.COBBLESTONE : BLK.OAK_PLANKS);
        fillStilt(blocks, lx, lz, fy - 1, BLK.COBBLESTONE, BLK);
      }
    }

    // Front cobble doorstep and lantern post
    setLocalBlock(blocks, 7, fy, 11, BLK.COBBLESTONE);
    fillStilt(blocks, 7, 11, fy - 1, BLK.COBBLESTONE, BLK);
    setLocalBlock(blocks, 5, fy, 11, BLK.COBBLESTONE);
    fillStilt(blocks, 5, 11, fy - 1, BLK.COBBLESTONE, BLK);
    setLocalBlock(blocks, 5, fy + 1, 11, BLK.OAK_FENCE);
    setLocalBlock(blocks, 5, fy + 2, 11, BLK.TORCH);

    // 3. Walls (y = fy+1..fy+3): Oak Log corners, Oak Planks walls, Glass windows, Oak Door
    for (let dy = 1; dy <= 3; dy++) {
      const wy = fy + dy;
      for (let lz = 4; lz <= 10; lz++) {
        for (let lx = 4; lx <= 10; lx++) {
          const onX = lx === 4 || lx === 10;
          const onZ = lz === 4 || lz === 10;
          if (!onX && !onZ) continue;
          const isCorner = onX && onZ;
          setLocalBlock(blocks, lx, wy, lz, isCorner ? BLK.OAK_LOG : BLK.OAK_PLANKS);
        }
      }
    }

    // Glass windows at y = fy+2
    for (let t = 6; t <= 8; t++) {
      setLocalBlock(blocks, 4, fy + 2, t, BLK.GLASS);
      setLocalBlock(blocks, 10, fy + 2, t, BLK.GLASS);
      setLocalBlock(blocks, t, fy + 2, 4, BLK.GLASS);
    }
    setLocalBlock(blocks, 5, fy + 2, 10, BLK.GLASS);
    setLocalBlock(blocks, 9, fy + 2, 10, BLK.GLASS);

    // Front entrance at (7, fy+1, 10) with open transom at fy+2 so opening door lets player walk straight in
    setLocalBlock(blocks, 7, fy + 1, 10, BLK.OAK_DOOR_CLOSED);
    setLocalBlock(blocks, 7, fy + 2, 10, BLK.AIR);

    // 4. Pitched roof (Oak Planks + Oak Slabs) strictly inside [3..11]
    // Eaves tier (fy + 4)
    for (let lz = 3; lz <= 11; lz++) {
      for (let lx = 3; lx <= 11; lx++) {
        const outer = lx === 3 || lx === 11 || lz === 3 || lz === 11;
        const wall = lx === 4 || lx === 10 || lz === 4 || lz === 10;
        if (outer) {
          setLocalBlock(blocks, lx, fy + 4, lz, BLK.OAK_SLAB);
        } else if (wall) {
          setLocalBlock(blocks, lx, fy + 4, lz, BLK.OAK_PLANKS);
        }
      }
    }
    // Second pitch tier (fy + 5)
    for (let lz = 4; lz <= 10; lz++) {
      setLocalBlock(blocks, 4, fy + 5, lz, BLK.OAK_SLAB);
      setLocalBlock(blocks, 10, fy + 5, lz, BLK.OAK_SLAB);
      setLocalBlock(blocks, 5, fy + 5, lz, BLK.OAK_PLANKS);
      setLocalBlock(blocks, 9, fy + 5, lz, BLK.OAK_PLANKS);
      if (lz === 4 || lz === 10) {
        for (let lx = 6; lx <= 8; lx++) {
          setLocalBlock(blocks, lx, fy + 5, lz, BLK.OAK_PLANKS);
        }
      }
    }
    // Upper pitch tier (fy + 6)
    for (let lz = 4; lz <= 10; lz++) {
      setLocalBlock(blocks, 6, fy + 6, lz, BLK.OAK_SLAB);
      setLocalBlock(blocks, 7, fy + 6, lz, BLK.OAK_PLANKS);
      setLocalBlock(blocks, 8, fy + 6, lz, BLK.OAK_SLAB);
    }
    // Ridge crest (fy + 7)
    for (let lz = 4; lz <= 10; lz++) {
      setLocalBlock(blocks, 7, fy + 7, lz, BLK.OAK_SLAB);
    }

    // 5. Interior furnishings: Crafting Table, Bed, Torches, and Starter Loot Chest
    setLocalBlock(blocks, 5, fy + 1, 5, BLK.CRAFTING_TABLE);
    setLocalBlock(blocks, 9, fy + 1, 5, BLK.BED);
    setLocalBlock(blocks, 9, fy + 1, 9, BLK.TORCH);
    setLocalBlock(blocks, 5, fy + 1, 8, BLK.CHEST);

    if (!Array.isArray(chunk.pendingChests)) chunk.pendingChests = [];
    chunk.pendingChests.push({
      wx: x0 + 5,
      wy: fy + 1,
      wz: z0 + 8,
      lootTable: 'village',
      seed: makeLootSeed(this.seed, x0 + 5, fy + 1, z0 + 8, 7101),
    });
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
    chunk.pendingChests.push({
      wx: x0 + 7,
      wy: by + 1,
      wz: z0 + 7,
      lootTable: 'desert_temple',
      seed: makeLootSeed(this.seed, x0 + 7, by + 1, z0 + 7, 7201),
    });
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
    chunk.pendingChests.push({
      wx: x0 + 5,
      wy: dy + 1,
      wz: z0 + 5,
      lootTable: 'dungeon',
      seed: makeLootSeed(this.seed, x0 + 5, dy + 1, z0 + 5, 7301),
    });
  };

  WorldGen.prototype._stampStructures = function (chunk, heights, biomes, cx, cz) {
    const B = MC.BIOMES;
    const hash2 = this.noise.hash2;

    // Inspect interior flatness and dominant biome across [3..11, 3..11]
    let minH = 255;
    let maxH = 0;
    let hasWet = false;
    const biomeCounts = new Uint16Array(16);
    for (let lz = 3; lz <= 11; lz++) {
      for (let lx = 3; lx <= 11; lx++) {
        const ci = (lz << 4) | lx;
        const h = heights[ci];
        const b = biomes[ci];
        if (h < minH) minH = h;
        if (h > maxH) maxH = h;
        if (b === B.OCEAN || b === B.RIVER || b === B.BEACH || h <= SEA_LEVEL) hasWet = true;
        if (b < 16) biomeCounts[b]++;
      }
    }
    let domBiome = biomes[(7 << 4) | 7];
    let bestCnt = 0;
    for (let b = 0; b < 16; b++) {
      if (biomeCounts[b] > bestCnt) {
        bestCnt = biomeCounts[b];
        domBiome = b;
      }
    }
    const spread = maxH - minH;

    // 1. Guaranteed Village Cottage near spawn OR natural Plains/Forest Village Cottage
    const guaranteed = this.getGuaranteedVillageChunk();
    if (cx === guaranteed.cx && cz === guaranteed.cz) {
      this._stampVillageCottage(chunk, heights, cx, cz);
    } else if (!hasWet && minH >= SEA_LEVEL + 2 && maxH <= 76 && spread <= 4) {
      if (domBiome === B.PLAINS || domBiome === B.FOREST || domBiome === B.BIRCH_FOREST) {
        const threshold = domBiome === B.PLAINS ? 0.065 : 0.028;
        if (hash2(cx, cz, 7101) < threshold &&
            hash2(cx - 1, cz, 7101) >= threshold &&
            hash2(cx, cz - 1, 7101) >= threshold) {
          this._stampVillageCottage(chunk, heights, cx, cz);
        }
      } else if (domBiome === B.DESERT && spread <= 5) {
        if (hash2(cx, cz, 7201) < 0.06 &&
            hash2(cx - 1, cz, 7201) >= 0.06 &&
            hash2(cx, cz - 1, 7201) >= 0.06) {
          this._stampDesertPyramid(chunk, heights, cx, cz);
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
  };

  WorldGen.prototype.findNearestStructure = function (type, wx, wz, maxChunkRadius) {
    const B = MC.BIOMES;
    const hash2 = this.noise.hash2;
    const target = String(type || 'village').toLowerCase();
    const scx = (typeof wx === 'number' && isFinite(wx)) ? (Math.floor(wx) >> 4) : 0;
    const scz = (typeof wz === 'number' && isFinite(wz)) ? (Math.floor(wz) >> 4) : 0;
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

          if (target === 'village') {
            const g = this.getGuaranteedVillageChunk();
            if (cx === g.cx && cz === g.cz) {
              return { cx, cz, wx: x0 + 7, wz: z0 + 7, type: 'village' };
            }
            const c0 = this.sampleColumn(x0 + 7, z0 + 7);
            if (c0.biome === B.PLAINS || c0.biome === B.FOREST || c0.biome === B.BIRCH_FOREST) {
              const thr = c0.biome === B.PLAINS ? 0.065 : 0.028;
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

  function fillNetherChunkData(chunk, n) {
    const BLK = MC.BLOCKS;
    const B = MC.BIOMES;
    const blocks = chunk.blocks;
    const biomes = chunk.biomes;
    const cx = chunk.cx | 0;
    const cz = chunk.cz | 0;
    const x0 = cx * CHUNK_X;
    const z0 = cz * CHUNK_Z;
    const LAVA_LEVEL = 32;

    blocks.fill(BLK.AIR);
    biomes.fill(B.NETHER !== undefined ? B.NETHER : 9);
    chunk.pendingChests = [];
    chunk.dimension = 'nether';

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

    // 5. Scattered Fire patches on flat Netherrack ledges
    for (let lz = 1; lz < CHUNK_Z - 1; lz++) {
      for (let lx = 1; lx < CHUNK_X - 1; lx++) {
        const ci = (lz << 4) | lx;
        const wx = x0 + lx;
        const wz = z0 + lz;
        for (let y = LAVA_LEVEL + 2; y <= 94; y++) {
          const idx = (y << 8) | ci;
          if (blocks[idx] === BLK.NETHERRACK &&
              blocks[((y + 1) << 8) | ci] === BLK.AIR &&
              blocks[((y + 2) << 8) | ci] === BLK.AIR) {
            if (n.hash3(wx, y, wz, 9501) < 0.011) {
              blocks[((y + 1) << 8) | ci] = BLK.FIRE;
            }
            break;
          }
        }
      }
    }

    chunk.generated = true;
    chunk.lit = false;
    chunk.dirty = true;
    return chunk;
  }

  WorldGen.prototype.generateNetherChunk = function (chunk) {
    return fillNetherChunkData(chunk, this.noise);
  };

  WorldGen.generateNetherChunk = function (cx, cz, noiseSet, seed) {
    if (cx && typeof cx === 'object' && cx.blocks) {
      const chunkObj = cx;
      const nWrap = wrapNoiseSet(normalizeSeed(noiseSet !== undefined ? noiseSet : seed), cz);
      return fillNetherChunkData(chunkObj, nWrap);
    }
    const normSeed = normalizeSeed(seed !== undefined ? seed : 1337);
    const nWrap = wrapNoiseSet(normSeed, noiseSet);
    const chunk = {
      cx: cx | 0,
      cz: cz | 0,
      key: (cx | 0) + ',' + (cz | 0),
      dimension: 'nether',
      blocks: new Uint8Array(CHUNK_X * CHUNK_Y * CHUNK_Z),
      light: new Uint8Array(CHUNK_X * CHUNK_Y * CHUNK_Z),
      biomes: new Uint8Array(CHUNK_X * CHUNK_Z),
      pendingChests: [],
      generated: false,
      lit: false,
      dirty: true,
      urgent: false,
      modified: false,
    };
    return fillNetherChunkData(chunk, nWrap);
  };

  WorldGen.prototype.generateChunk = function (chunk, dimension) {
    if (dimension === 'nether' || (chunk && chunk.dimension === 'nether')) {
      return this.generateNetherChunk(chunk);
    }

    const BLK = MC.BLOCKS;
    const B = MC.BIOMES;
    const blocks = chunk.blocks;
    const biomes = chunk.biomes;
    const cx = chunk.cx;
    const cz = chunk.cz;
    const x0 = cx * CHUNK_X;
    const z0 = cz * CHUNK_Z;
    const n = this.noise;

    blocks.fill(BLK.AIR);
    chunk.pendingChests = [];
    chunk.dimension = 'overworld';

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
        }

        // Submerged non-ocean shores turn sandy/muddy
        if (h < SEA_LEVEL && biome !== B.OCEAN && biome !== B.RIVER) {
          topBlock = BLK.SAND;
          subBlock = BLK.DIRT;
          subDepth = 3;
        }

        // Fill solid column
        for (let y = 0; y <= h; y++) {
          const idx = (y << 8) | ci;
          if (y === 0) {
            blocks[idx] = BLK.BEDROCK;
          } else if (y === 1 && n.hash3(wx, y, wz, 11) < 0.65) {
            blocks[idx] = BLK.BEDROCK;
          } else if (y === 2 && n.hash3(wx, y, wz, 12) < 0.28) {
            blocks[idx] = BLK.BEDROCK;
          } else if (y === h) {
            blocks[idx] = topBlock;
          } else if (y >= h - subDepth) {
            blocks[idx] = subBlock;
          } else if ((biome === B.DESERT || biome === B.BEACH) && y >= h - subDepth - 4) {
            blocks[idx] = BLK.SANDSTONE;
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

          // Deep cheese caverns (y = 5..42, safely below surface roof)
          if (!carve && y >= 5 && y <= 42 && nearSurf >= 6) {
            const c0 = lerp(lerp(gCheese[i000], gCheese[i100], fx), lerp(gCheese[i010], gCheese[i110], fx), fz);
            const c1 = lerp(lerp(gCheese[i001], gCheese[i101], fx), lerp(gCheese[i011], gCheese[i111], fx), fz);
            const cVal = lerp(c0, c1, fy);
            if (cVal > 0.44) carve = true;
          }

          if (carve) {
            const idx = (y << 8) | ci;
            const cur = blocks[idx];
            if (cur !== BLK.BEDROCK && cur !== BLK.WATER && cur !== BLK.ICE) {
              blocks[idx] = y <= 8 ? BLK.LAVA : BLK.AIR;
            }
          }
        }
      }
    }

    // 4. Depth-stratified ore veins + underground dirt/gravel pockets
    this._stampOreVeins(blocks, cx, cz);

    // 5. Cross-chunk-safe deterministic trees (Oak, Birch, Spruce)
    this._stampTrees(blocks, cx, cz);

    // 6. Surface flora (Tall Grass, Poppies, Dandelions, Sugar Cane, Desert Cacti)
    this._stampFlora(blocks, heights, biomes, cx, cz);

    // 7. Natural structures (Plains Village Cottages, Desert Pyramids, Underground Dungeons)
    this._stampStructures(chunk, heights, biomes, cx, cz);

    chunk.generated = true;
    chunk.lit = false;
    chunk.dirty = true;
  };

  MC.WorldGen = WorldGen;
})(window.MC = window.MC || {});
