(function (MC) {
  'use strict';

  var DEFAULT_CHUNK_W = 16;
  var DEFAULT_CHUNK_H = 128;
  var DEFAULT_SEA_LEVEL = 44;

  var SKYBLOCK_CHEST_POS = Object.freeze({ x: 0, y: 65, z: 3 });

  var MODE_LIST = Object.freeze([
    Object.freeze({
      id: 'default',
      name: 'Default',
      description: 'Standard OpenVoxel terrain with all biomes, deep caves, villages, and strongholds.',
      icon: 'overworld',
      iconBlock: 'GRASS'
    }),
    Object.freeze({
      id: 'superflat',
      name: 'Superflat',
      description: 'Classic flat creative and redstone world with bedrock, dirt, and endless grass plains.',
      icon: 'superflat',
      iconBlock: 'GRASS'
    }),
    Object.freeze({
      id: 'skyblock',
      name: 'Skyblock',
      description: 'Classic survival floating island above open void with an oak tree, starter chest, sand island, and ore asteroid.',
      icon: 'skyblock',
      iconBlock: 'OAK_LOG'
    }),
    Object.freeze({
      id: 'amplified',
      name: 'Amplified',
      description: 'Dramatic soaring overhangs, 2.2x terrain height amplification, floating cliff arches, and towering mountains.',
      icon: 'amplified',
      iconBlock: 'SNOW'
    })
  ]);

  var MODE_MAP = {};
  for (var i = 0; i < MODE_LIST.length; i++) {
    MODE_MAP[MODE_LIST[i].id] = MODE_LIST[i];
  }

  var MODE_ALIASES = {
    default: 'default',
    normal: 'default',
    standard: 'default',
    overworld: 'default',
    superflat: 'superflat',
    flat: 'superflat',
    creative_flat: 'superflat',
    skyblock: 'skyblock',
    sky: 'skyblock',
    sky_block: 'skyblock',
    void: 'skyblock',
    amplified: 'amplified',
    amp: 'amplified',
    extreme: 'amplified'
  };

  function getSeaLevel() {
    return (MC.CONST && typeof MC.CONST.SEA_LEVEL === 'number')
      ? MC.CONST.SEA_LEVEL
      : DEFAULT_SEA_LEVEL;
  }

  function getBlocksMap(overrideB) {
    return overrideB || MC.BLOCKS || MC.B || {};
  }

  function getItemsMap() {
    return MC.ITEMS || {};
  }

  function makeSpawnPos(x, y, z) {
    var pos = [x, y, z];
    pos.x = x;
    pos.y = y;
    pos.z = z;
    return pos;
  }

  function normalizeMode(m) {
    if (typeof m !== 'string') return 'default';
    var key = m.trim().toLowerCase().replace(/[\s-]+/g, '_');
    return MODE_ALIASES[key] || 'default';
  }

  function getModes() {
    var out = [];
    for (var j = 0; j < MODE_LIST.length; j++) {
      var m = MODE_LIST[j];
      out.push({
        id: m.id,
        name: m.name,
        description: m.description,
        icon: m.icon,
        iconBlock: m.iconBlock
      });
    }
    return out;
  }

  function getMode(m) {
    var id = normalizeMode(m);
    var info = MODE_MAP[id] || MODE_MAP.default;
    return {
      id: info.id,
      name: info.name,
      description: info.description,
      icon: info.icon,
      iconBlock: info.iconBlock
    };
  }

  function getHeightParams(mode) {
    var id = normalizeMode(mode);
    var sea = getSeaLevel();
    if (id === 'superflat') {
      return {
        heightScale: 0.0,
        overhangBoost: 0.0,
        seaLevel: 0,
        spawnYHint: 4
      };
    }
    if (id === 'skyblock') {
      return {
        heightScale: 0.0,
        overhangBoost: 0.0,
        seaLevel: 0,
        spawnYHint: 65
      };
    }
    if (id === 'amplified') {
      return {
        heightScale: 2.2,
        overhangBoost: 1.85,
        seaLevel: sea,
        spawnYHint: null
      };
    }
    return {
      heightScale: 1.0,
      overhangBoost: 0.0,
      seaLevel: sea,
      spawnYHint: null
    };
  }

  function applyAmplifiedHeight(rawH, seaLevel, chunkH, overhangNoise) {
    var sea = typeof seaLevel === 'number' ? seaLevel : getSeaLevel();
    var maxH = typeof chunkH === 'number' ? chunkH : DEFAULT_CHUNK_H;
    var delta = rawH - sea;
    var scaled = delta >= 0 ? (delta * 2.2) : (delta * 1.25);
    var arch = (typeof overhangNoise === 'number' && overhangNoise > 0.25)
      ? ((overhangNoise - 0.25) * 28.0 * 1.85)
      : 0;
    var out = sea + scaled + arch;
    if (out < 8) return 8;
    if (out > maxH - 8) return maxH - 8;
    return out;
  }

  function detHash3(x, y, z) {
    var h = Math.imul(x | 0, 374761393) ^ Math.imul(y | 0, 668265263) ^ Math.imul(z | 0, 2147483647);
    h = Math.imul(h ^ (h >>> 13), 1274126177);
    return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
  }

  function generateSuperflatChunk(blocks, meta, W, H, BLK) {
    var air = BLK.AIR !== undefined ? BLK.AIR : 0;
    var bedrock = BLK.BEDROCK !== undefined ? BLK.BEDROCK : 11;
    var dirt = BLK.DIRT !== undefined ? BLK.DIRT : 2;
    var grass = BLK.GRASS !== undefined ? BLK.GRASS : 1;
    var slice = W * W;

    blocks.fill(air);
    if (meta) meta.fill(0);

    for (var lz = 0; lz < W; lz++) {
      var row = lz * W;
      for (var lx = 0; lx < W; lx++) {
        var col = row + lx;
        if (H > 0) blocks[col] = bedrock;
        if (H > 1) blocks[slice + col] = dirt;
        if (H > 2) blocks[2 * slice + col] = dirt;
        if (H > 3) blocks[3 * slice + col] = grass;
      }
    }
  }

  function generateSkyblockChunk(cx, cz, blocks, meta, W, H, BLK) {
    var air = BLK.AIR !== undefined ? BLK.AIR : 0;
    var grass = BLK.GRASS !== undefined ? BLK.GRASS : 1;
    var dirt = BLK.DIRT !== undefined ? BLK.DIRT : 2;
    var stone = BLK.STONE !== undefined ? BLK.STONE : 3;
    var cobble = BLK.COBBLESTONE !== undefined ? BLK.COBBLESTONE : 4;
    var sand = BLK.SAND !== undefined ? BLK.SAND : 5;
    var sandstone = BLK.SANDSTONE !== undefined ? BLK.SANDSTONE : 6;
    var bedrock = BLK.BEDROCK !== undefined ? BLK.BEDROCK : 11;
    var oakLog = BLK.OAK_LOG !== undefined ? BLK.OAK_LOG : 14;
    var oakLeaves = BLK.OAK_LEAVES !== undefined ? BLK.OAK_LEAVES : 16;
    var coalOre = BLK.COAL_ORE !== undefined ? BLK.COAL_ORE : 23;
    var ironOre = BLK.IRON_ORE !== undefined ? BLK.IRON_ORE : 24;
    var goldOre = BLK.GOLD_ORE !== undefined ? BLK.GOLD_ORE : 25;
    var diamondOre = BLK.DIAMOND_ORE !== undefined ? BLK.DIAMOND_ORE : 26;
    var redstoneOre = BLK.REDSTONE_ORE !== undefined ? BLK.REDSTONE_ORE : 27;
    var chest = BLK.CHEST !== undefined ? BLK.CHEST : 31;
    var cactus = BLK.CACTUS !== undefined ? BLK.CACTUS : 36;
    var obsidian = BLK.OBSIDIAN !== undefined ? BLK.OBSIDIAN : 43;

    var slice = W * W;
    var x0 = cx * W;
    var z0 = cz * W;
    var x1 = x0 + W - 1;
    var z1 = z0 + W - 1;

    blocks.fill(air);
    if (meta) meta.fill(0);

    function setWorld(wx, wy, wz, id, metaVal) {
      if (wx < x0 || wx > x1 || wz < z0 || wz > z1 || wy < 0 || wy >= H) return;
      var lx = wx - x0;
      var lz = wz - z0;
      var idx = wy * slice + lz * W + lx;
      blocks[idx] = id & 255;
      if (meta && metaVal !== undefined) {
        meta[idx] = metaVal & 255;
      }
    }

    // 1. Main starter L-shaped island centered around (0, 64, 0)
    // Bounds: wx in [-1..5], wz in [-2..4]
    if (x1 >= -1 && x0 <= 5 && z1 >= -2 && z0 <= 4) {
      for (var wz = -1; wz <= 4; wz++) {
        for (var wx = -1; wx <= 4; wx++) {
          // Cut out the +X,+Z 3x3 quadrant (wx >= 2 && wz >= 2) to form the classic L-shape
          if (wx >= 2 && wz >= 2) continue;
          setWorld(wx, 62, wz, dirt, 0);
          setWorld(wx, 63, wz, dirt, 0);
          setWorld(wx, 64, wz, grass, 0);
        }
      }

      // Single Bedrock anchor block at the bottom center of the starter island
      setWorld(0, 62, 0, bedrock, 0);

      // Starter Oak Tree at (3, 65..69, 0)
      setWorld(3, 64, 0, dirt, 0);
      for (var ty = 65; ty <= 69; ty++) {
        setWorld(3, ty, 0, oakLog, 0);
      }

      // Oak leaves canopy (y=67..70)
      for (var ly = 67; ly <= 68; ly++) {
        for (var dz = -2; dz <= 2; dz++) {
          for (var dx = -2; dx <= 2; dx++) {
            if (dx === 0 && dz === 0) continue;
            if (Math.abs(dx) === 2 && Math.abs(dz) === 2 && ((dx + dz + ly) & 1) === 0) continue;
            setWorld(3 + dx, ly, dz, oakLeaves, 0);
          }
        }
      }
      for (var dz2 = -1; dz2 <= 1; dz2++) {
        for (var dx2 = -1; dx2 <= 1; dx2++) {
          if (dx2 === 0 && dz2 === 0) continue;
          setWorld(3 + dx2, 69, dz2, oakLeaves, 0);
        }
      }
      setWorld(3, 70, 0, oakLeaves, 0);
      setWorld(2, 70, 0, oakLeaves, 0);
      setWorld(4, 70, 0, oakLeaves, 0);
      setWorld(3, 70, -1, oakLeaves, 0);
      setWorld(3, 70, 1, oakLeaves, 0);

      // Starter Chest at (0, 65, 3) facing -Z (meta=1) toward spawn
      setWorld(SKYBLOCK_CHEST_POS.x, SKYBLOCK_CHEST_POS.y, SKYBLOCK_CHEST_POS.z, chest, 1);
    }

    // 2. Distant floating Sand / Cactus island at (48, 64, 0)
    // Bounds: wx in [46..50], wz in [-2..2]
    if (x1 >= 46 && x0 <= 50 && z1 >= -2 && z0 <= 2) {
      for (var sz = -2; sz <= 2; sz++) {
        for (var sx = -2; sx <= 2; sx++) {
          var distSq = sx * sx + sz * sz;
          if (distSq <= 2) {
            setWorld(48 + sx, 62, sz, sandstone, 0);
          }
          if (distSq <= 5) {
            setWorld(48 + sx, 63, sz, sandstone, 0);
          }
          setWorld(48 + sx, 64, sz, sand, 0);
        }
      }
      // Hidden obsidian anchor underneath the desert island
      setWorld(48, 62, 0, obsidian, 0);
      // 3-block tall Cactus at (48, 65..67, 0)
      setWorld(48, 65, 0, cactus, 0);
      setWorld(48, 66, 0, cactus, 0);
      setWorld(48, 67, 0, cactus, 0);
    }

    // 3. Floating Ore / Stone asteroid at (-48, 68, 32)
    // Bounds: wx in [-51..-45], wz in [29..35]
    if (x1 >= -51 && x0 <= -45 && z1 >= 29 && z0 <= 35) {
      var acx = -48;
      var acy = 68;
      var acz = 32;
      for (var dy = -3; dy <= 3; dy++) {
        for (var dz3 = -3; dz3 <= 3; dz3++) {
          for (var dx3 = -3; dx3 <= 3; dx3++) {
            var r2 = dx3 * dx3 + dy * dy * 1.25 + dz3 * dz3;
            var jitter = (detHash3(dx3 + 17, dy + 31, dz3 + 47) - 0.5) * 2.2;
            if (r2 + jitter > 10.5) continue;

            var bid = stone;
            if ((dx3 === 0 && dy === 0 && dz3 === 0) || (dx3 === 1 && dy === 0 && dz3 === 0)) {
              bid = diamondOre;
            } else if ((dx3 === -1 && dy === 1 && dz3 === 0) || (dx3 === 0 && dy === -1 && dz3 === 1)) {
              bid = goldOre;
            } else if ((dx3 === 1 && dy === -1 && dz3 === -1) || (dx3 === -1 && dy === 0 && dz3 === 1)) {
              bid = redstoneOre;
            } else {
              var h = detHash3(acx + dx3, acy + dy, acz + dz3);
              if (h < 0.14) bid = coalOre;
              else if (h < 0.25) bid = ironOre;
              else if (h < 0.48) bid = cobble;
              else bid = stone;
            }
            setWorld(acx + dx3, acy + dy, acz + dz3, bid, 0);
          }
        }
      }
    }
  }

  function generateSpecialChunk(mode, cx, cz, blocks, meta, chunkW, chunkH, B) {
    var id = normalizeMode(mode);
    if (id !== 'superflat' && id !== 'skyblock') {
      return false;
    }

    var W = (typeof chunkW === 'number' && chunkW > 0)
      ? (chunkW | 0)
      : ((MC.CONST && MC.CONST.CHUNK_X) || DEFAULT_CHUNK_W);
    var H = (typeof chunkH === 'number' && chunkH > 0)
      ? (chunkH | 0)
      : ((MC.CONST && MC.CONST.CHUNK_Y) || DEFAULT_CHUNK_H);
    var BLK = getBlocksMap(B);

    if (id === 'superflat') {
      generateSuperflatChunk(blocks, meta, W, H, BLK);
      return true;
    }

    generateSkyblockChunk(cx | 0, cz | 0, blocks, meta, W, H, BLK);
    return true;
  }

  function getSkyblockChestLoot() {
    var BLK = getBlocksMap();
    var I = getItemsMap();
    var lavaBucketId = I.LAVA_BUCKET !== undefined ? I.LAVA_BUCKET : 141;
    var iceId = BLK.ICE !== undefined ? BLK.ICE : 10;
    var melonSeedsId = I.MELON_SEEDS !== undefined
      ? I.MELON_SEEDS
      : (I.MELON_SLICE !== undefined ? I.MELON_SLICE : (I.WHEAT_SEEDS !== undefined ? I.WHEAT_SEEDS : 302));
    var sugarCaneId = BLK.SUGAR_CANE !== undefined ? BLK.SUGAR_CANE : 40;
    var boneId = I.BONE !== undefined ? I.BONE : 155;
    var appleId = I.APPLE !== undefined ? I.APPLE : 134;

    return [
      { id: lavaBucketId, count: 1, name: 'LAVA_BUCKET', label: 'Lava Bucket', slot: 0 },
      { id: iceId, count: 2, name: 'ICE', label: 'Ice', slot: 1 },
      { id: melonSeedsId, count: 2, name: I.MELON_SEEDS !== undefined ? 'MELON_SEEDS' : 'MELON_SLICE', label: 'Melon Seeds', slot: 2 },
      { id: sugarCaneId, count: 2, name: 'SUGAR_CANE', label: 'Sugar Cane', slot: 3 },
      { id: boneId, count: 2, name: 'BONE', label: 'Bone', slot: 4 },
      { id: appleId, count: 2, name: 'APPLE', label: 'Apple', slot: 5 }
    ];
  }

  function createSkyblockChest() {
    var chest = (MC.Chest && typeof MC.Chest.create === 'function')
      ? MC.Chest.create()
      : { type: 'chest', slots: new Array(27).fill(null) };
    var loot = getSkyblockChestLoot();
    for (var k = 0; k < loot.length; k++) {
      var item = loot[k];
      var slotIdx = typeof item.slot === 'number' ? item.slot : k;
      if (slotIdx >= 0 && slotIdx < chest.slots.length) {
        chest.slots[slotIdx] = { id: item.id, count: item.count };
      }
    }
    return chest;
  }

  function getSpawnPos(mode, defaultSpawnFn) {
    var id = normalizeMode(mode);
    if (id === 'superflat') {
      return makeSpawnPos(0.5, 4.05, 0.5);
    }
    if (id === 'skyblock') {
      return makeSpawnPos(0.5, 65.05, 0.5);
    }
    if (typeof defaultSpawnFn === 'function') {
      return defaultSpawnFn();
    }
    return makeSpawnPos(0.5, getSeaLevel() + 4, 0.5);
  }

  function decodeParamComponent(str) {
    try {
      return decodeURIComponent(String(str).replace(/\+/g, ' '));
    } catch (_) {
      return String(str);
    }
  }

  function parseQueryPairs(raw) {
    var map = {};
    if (typeof raw !== 'string' || !raw) return map;
    var s = raw.trim();
    var hashIdx = s.indexOf('#');
    if (hashIdx !== -1) s = s.slice(0, hashIdx);
    var qIdx = s.indexOf('?');
    if (qIdx !== -1) s = s.slice(qIdx + 1);
    else if (s.indexOf('=') === -1) return map;

    if (!s) return map;
    if (typeof URLSearchParams === 'function') {
      var params = new URLSearchParams(s);
      params.forEach(function (val, key) {
        map[String(key).toLowerCase()] = val;
      });
      return map;
    }

    var parts = s.split('&');
    for (var p = 0; p < parts.length; p++) {
      if (!parts[p]) continue;
      var eq = parts[p].indexOf('=');
      if (eq === -1) {
        map[decodeParamComponent(parts[p]).toLowerCase()] = '';
      } else {
        var k = decodeParamComponent(parts[p].slice(0, eq)).toLowerCase();
        var v = decodeParamComponent(parts[p].slice(eq + 1));
        map[k] = v;
      }
    }
    return map;
  }

  function parseUrlParams(searchStr) {
    var raw = searchStr;
    var hashRaw = '';
    if (raw === undefined || raw === null) {
      if (typeof window !== 'undefined' && window.location) {
        raw = typeof window.location.search === 'string' ? window.location.search : '';
        hashRaw = typeof window.location.hash === 'string' ? window.location.hash.replace(/^#/, '') : '';
      } else {
        raw = '';
      }
    } else {
      var rawStr = String(raw);
      var hIdx = rawStr.indexOf('#');
      if (hIdx !== -1) {
        hashRaw = rawStr.slice(hIdx + 1);
        raw = rawStr.slice(0, hIdx);
      }
    }
    var hashPairs = hashRaw ? parseQueryPairs(hashRaw) : {};
    var searchPairs = parseQueryPairs(String(raw));
    var pairs = Object.assign({}, hashPairs, searchPairs);

    var seed = null;
    if (pairs.seed !== undefined) {
      var sTrim = String(pairs.seed).trim();
      if (sTrim.length > 0) seed = sTrim.slice(0, 128);
    }

    var mode = null;
    if (pairs.mode !== undefined) {
      var mTrim = String(pairs.mode).trim();
      if (mTrim.length > 0) mode = normalizeMode(mTrim);
    }

    var rawRoom = searchPairs.room !== undefined ? searchPairs.room
      : (searchPairs.join !== undefined ? searchPairs.join
      : (hashPairs.room !== undefined ? hashPairs.room : hashPairs.join));
    var room = null;
    if (rawRoom !== undefined) {
      var rClean = String(rawRoom).trim().toUpperCase().replace(/[^A-Z0-9_-]/g, '').slice(0, 16);
      if (rClean.length > 0) room = rClean;
    }

    var bp = null;
    if (pairs.bp !== undefined) {
      var bpTrim = String(pairs.bp).trim();
      if (bpTrim.length > 0) bp = bpTrim.slice(0, 65536);
    }

    return {
      seed: seed,
      mode: mode,
      room: room,
      bp: bp,
      hasParams: !!(seed !== null || mode !== null || room !== null || bp !== null)
    };
  }

  function buildShareUrl(opts) {
    var cfg = opts && typeof opts === 'object' ? opts : {};
    var base = '';
    if (typeof cfg.baseUrl === 'string' && cfg.baseUrl.length > 0) {
      base = cfg.baseUrl.split('?')[0].split('#')[0];
    } else if (typeof window !== 'undefined' && window.location) {
      var origin = window.location.origin;
      var pathname = window.location.pathname || '';
      if (origin && origin !== 'null') {
        base = origin + pathname;
      } else {
        base = pathname;
      }
    }

    var entries = [];
    if (cfg.seed !== undefined && cfg.seed !== null && String(cfg.seed).trim() !== '') {
      entries.push(['seed', String(cfg.seed).trim()]);
    }
    if (cfg.mode !== undefined && cfg.mode !== null && String(cfg.mode).trim() !== '') {
      entries.push(['mode', normalizeMode(String(cfg.mode))]);
    }
    if (cfg.room !== undefined && cfg.room !== null && String(cfg.room).trim() !== '') {
      var rClean = String(cfg.room).trim().toUpperCase().replace(/[^A-Z0-9_-]/g, '').slice(0, 16);
      if (rClean) entries.push(['room', rClean]);
    }
    if (cfg.bp !== undefined && cfg.bp !== null && String(cfg.bp).trim() !== '') {
      entries.push(['bp', String(cfg.bp).trim()]);
    }

    if (entries.length === 0) return base;

    var query;
    if (typeof URLSearchParams === 'function') {
      var usp = new URLSearchParams();
      for (var e = 0; e < entries.length; e++) {
        usp.set(entries[e][0], entries[e][1]);
      }
      query = usp.toString();
    } else {
      var segs = [];
      for (var q = 0; q < entries.length; q++) {
        segs.push(encodeURIComponent(entries[q][0]) + '=' + encodeURIComponent(entries[q][1]));
      }
      query = segs.join('&');
    }

    return base + '?' + query;
  }

  MC.WorldModes = {
    MODES: MODE_LIST,
    SKYBLOCK_CHEST_POS: SKYBLOCK_CHEST_POS,
    getModes: getModes,
    getMode: getMode,
    normalizeMode: normalizeMode,
    generateSpecialChunk: generateSpecialChunk,
    getHeightParams: getHeightParams,
    applyAmplifiedHeight: applyAmplifiedHeight,
    getSpawnPos: getSpawnPos,
    getSkyblockChestLoot: getSkyblockChestLoot,
    createSkyblockChest: createSkyblockChest,
    parseUrlParams: parseUrlParams,
    buildShareUrl: buildShareUrl
  };
})(typeof window !== 'undefined' ? (window.MC = window.MC || {}) : (globalThis.MC = globalThis.MC || {}));
