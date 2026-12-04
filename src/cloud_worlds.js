(function (MC) {
  'use strict';

  var IDB_NAME = 'openvoxel_worlds_v1';
  var IDB_VERSION = 1;
  var IDB_STORE = 'worlds';
  var IDB_TIMEOUT_MS = 2000;

  var LS_PREFIX = 'openvoxel_worlds_v1:';
  var LS_INDEX_KEY = LS_PREFIX + 'index';
  var LS_WORLD_PREFIX = LS_PREFIX + 'world:';
  var LS_CLOUD_CACHE_KEY = LS_PREFIX + 'cloud_cache';
  var LS_LEGACY_DONE_KEY = LS_PREFIX + 'legacy_imported';

  var PLATFORM_TOKEN_KEY = 'openvoxel_platform_v4_token';
  var LEGACY_SINGLE_KEYS = [
    'openvoxel_world_save',
    'openvoxel_save',
    'open_minecraft_save',
    'mc_world_save',
    'minecraft_world_save',
    'voxel_world_save'
  ];
  var LEGACY_STORAGE_INDEX_KEY = 'open-minecraft:worlds-index';
  var LEGACY_STORAGE_WORLD_PREFIX = 'open-minecraft:world:';

  var MAX_WORLD_DATA_BYTES = 4 * 1024 * 1024; // 4 MB
  var MAX_THUMBNAIL_BYTES = 65536; // 64 KB
  var THUMB_WIDTH = 160;
  var THUMB_HEIGHT = 90;
  var PAYLOAD_FORMAT_VERSION = 1;

  // Internal state
  var memoryWorlds = new Map();
  var activeBackend = null; // null | 'indexeddb' | 'localStorage' | 'memory'
  var idbInstance = null;
  var idbInitPromise = null;
  var legacyChecked = false;
  var cloudCacheByUser = {}; // userId -> { worldId -> meta }

  var config = {
    apiBase: '',
    fetchFn: null,
    getAuthToken: null,
    isSignedIn: null,
    getUserId: null,
    preferGzip: true
  };

  var syncStatus = {
    signedIn: false,
    syncing: false,
    syncedCount: 0,
    pendingCount: 0,
    lastSyncedAt: 0,
    lastError: null
  };

  var statusListeners = [];
  var activeSyncPromise = null;
  var lastAutoSyncedUserId = null;
  var platformUnsub = null;
  var worldWriteQueues = new Map();
  var lastStorageError = null;
  var LS_BACKUP_PREFIX = LS_PREFIX + 'backup:';
  var UNSAFE_KEYS = { __proto__: true, constructor: true, prototype: true };

  // ---------------------------------------------------------------------------
  // Environment & Utility Helpers
  // ---------------------------------------------------------------------------

  function getGlobal() {
    if (typeof window !== 'undefined' && window) return window;
    if (typeof globalThis !== 'undefined' && globalThis) return globalThis;
    return {};
  }

  function isQuotaError(err) {
    if (!err) return false;
    var name = String(err.name || '');
    var code = err.code;
    var msg = String(err.message || '').toLowerCase();
    return name === 'QuotaExceededError' ||
      name === 'NS_ERROR_DOM_QUOTA_REACHED' ||
      code === 22 ||
      code === 1014 ||
      msg.indexOf('quota') !== -1 ||
      msg.indexOf('storage full') !== -1;
  }

  function getLocalStorageRaw() {
    try {
      var g = getGlobal();
      var ls = g && g.localStorage;
      if (!ls || typeof ls.getItem !== 'function' || typeof ls.setItem !== 'function') {
        return null;
      }
      return ls;
    } catch (_) {
      return null;
    }
  }

  function getLocalStorageSafe() {
    var ls = getLocalStorageRaw();
    if (!ls) return null;
    try {
      var probe = LS_PREFIX + '__probe__';
      ls.setItem(probe, '1');
      ls.removeItem(probe);
      return ls;
    } catch (err) {
      if (isQuotaError(err)) return ls;
      return null;
    }
  }

  function getFetchFn() {
    if (typeof config.fetchFn === 'function') return config.fetchFn;
    if (typeof fetch === 'function') return fetch;
    var g = getGlobal();
    if (g && typeof g.fetch === 'function') return g.fetch;
    return null;
  }

  function safeJsonParse(raw) {
    if (typeof raw !== 'string') return null;
    try {
      return JSON.parse(raw, function (k, v) {
        if (UNSAFE_KEYS[k]) return undefined;
        return v;
      });
    } catch (_) {
      return null;
    }
  }

  function safeClone(val) {
    if (val === null || val === undefined) return val;
    try {
      var json = JSON.stringify(val, function (k, v) {
        if (UNSAFE_KEYS[k]) return undefined;
        if (ArrayBuffer.isView(v)) return Array.from(v);
        if (typeof v === 'number' && !Number.isFinite(v)) return 0;
        return v;
      });
      if (json === undefined) return null;
      return JSON.parse(json, function (k, v) {
        if (UNSAFE_KEYS[k]) return undefined;
        return v;
      });
    } catch (_) {
      return null;
    }
  }

  function utf8ByteLength(str) {
    if (typeof TextEncoder !== 'undefined') {
      try {
        return new TextEncoder().encode(String(str)).length;
      } catch (_) {}
    }
    return String(str).length;
  }

  function generateWorldId() {
    var ts = Date.now().toString(36);
    var rand = '';
    var g = getGlobal();
    if (g.crypto && typeof g.crypto.getRandomValues === 'function') {
      var bytes = new Uint8Array(6);
      g.crypto.getRandomValues(bytes);
      for (var i = 0; i < bytes.length; i++) {
        rand += bytes[i].toString(16).padStart(2, '0');
      }
    } else {
      rand = Math.random().toString(36).slice(2, 10) + Math.random().toString(36).slice(2, 6);
    }
    return ('w_' + ts + '_' + rand).slice(0, 48);
  }

  function sanitizeWorldId(raw) {
    if (typeof raw !== 'string') return '';
    var cleaned = raw.trim().replace(/[^A-Za-z0-9_-]/g, '_').slice(0, 48);
    return cleaned;
  }

  function normalizeName(name, fallback) {
    var s = String(name == null ? '' : name)
      .replace(/[\r\n\t]+/g, ' ')
      .trim()
      .slice(0, 80);
    return s || fallback || 'New World';
  }

  function normalizeSeed(seed) {
    if (typeof seed === 'number' && Number.isFinite(seed)) {
      return Math.trunc(seed);
    }
    if (typeof seed === 'string' && seed.trim()) {
      var trimmed = seed.trim();
      if (/^-?\d+$/.test(trimmed)) {
        var n = parseInt(trimmed, 10);
        if (Number.isFinite(n)) return n;
      }
      if (MC.Noise && typeof MC.Noise.stringToSeed === 'function') {
        return MC.Noise.stringToSeed(trimmed);
      }
      var h = 2166136261 >>> 0;
      for (var i = 0; i < trimmed.length; i++) {
        h ^= trimmed.charCodeAt(i);
        h = Math.imul(h, 16777619) >>> 0;
      }
      return (h & 0x7fffffff) || 1;
    }
    return Math.floor(Math.random() * 2147483646) + 1;
  }

  function normalizeMode(raw, fallback) {
    if (typeof raw !== 'string') return fallback;
    var s = raw.trim().toLowerCase().replace(/[\s-]+/g, '_').replace(/[^a-z0-9_]/g, '').slice(0, 24);
    return s || fallback;
  }

  function clampInt(val, min, max, fallback) {
    var n = Number(val);
    if (!Number.isFinite(n)) return fallback;
    return Math.max(min, Math.min(max, Math.floor(n)));
  }

  // Pure-JS Base64 encode/decode so gzip-b64 works in browsers, workers, and VM sandboxes
  var B64_CHARS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';

  function uint8ToBase64(bytes) {
    var out = '';
    var len = bytes.length;
    for (var i = 0; i < len; i += 3) {
      var b0 = bytes[i];
      var b1 = i + 1 < len ? bytes[i + 1] : 0;
      var b2 = i + 2 < len ? bytes[i + 2] : 0;
      var triplet = (b0 << 16) | (b1 << 8) | b2;
      out += B64_CHARS[(triplet >> 18) & 63];
      out += B64_CHARS[(triplet >> 12) & 63];
      out += i + 1 < len ? B64_CHARS[(triplet >> 6) & 63] : '=';
      out += i + 2 < len ? B64_CHARS[triplet & 63] : '=';
    }
    return out;
  }

  function base64ToUint8(b64) {
    var clean = String(b64 || '').replace(/[^A-Za-z0-9+/=]/g, '');
    var len = clean.length;
    var pad = clean.endsWith('==') ? 2 : (clean.endsWith('=') ? 1 : 0);
    var byteLen = ((len * 3) >> 2) - pad;
    var out = new Uint8Array(Math.max(0, byteLen));
    var p = 0;
    for (var i = 0; i < len; i += 4) {
      var c0 = B64_CHARS.indexOf(clean[i]);
      var c1 = B64_CHARS.indexOf(clean[i + 1]);
      var c2 = clean[i + 2] === '=' ? 0 : B64_CHARS.indexOf(clean[i + 2]);
      var c3 = clean[i + 3] === '=' ? 0 : B64_CHARS.indexOf(clean[i + 3]);
      var triplet = (c0 << 18) | (c1 << 12) | (c2 << 6) | c3;
      if (p < byteLen) out[p++] = (triplet >> 16) & 255;
      if (p < byteLen) out[p++] = (triplet >> 8) & 255;
      if (p < byteLen) out[p++] = triplet & 255;
    }
    return out;
  }

  // ---------------------------------------------------------------------------
  // Compact Deterministic RLE + Optional Gzip World Payload Serializer
  // ---------------------------------------------------------------------------

  function encodeSparsePairsRLE(entry) {
    var pairs = [];
    if (Array.isArray(entry)) {
      for (var i = 0; i + 1 < entry.length; i += 2) {
        var idx = entry[i] | 0;
        var val = entry[i + 1];
        if (typeof val !== 'number' || !Number.isFinite(val) || val < 0) {
          return entry;
        }
        pairs.push([idx, val | 0]);
      }
    } else if (entry && typeof entry === 'object' && !Array.isArray(entry)) {
      var keys = Object.keys(entry);
      for (var k = 0; k < keys.length; k++) {
        var idxObj = parseInt(keys[k], 10);
        var valObj = entry[keys[k]];
        if (!Number.isFinite(idxObj) || typeof valObj !== 'number' || valObj < 0) {
          return entry;
        }
        pairs.push([idxObj | 0, valObj | 0]);
      }
    } else {
      return entry;
    }

    if (pairs.length === 0) {
      return { __rleSparse: 1, d: [] };
    }

    pairs.sort(function (a, b) { return a[0] - b[0]; });

    // Deduplicate identical indices (keep last value deterministically)
    var dedup = [];
    for (var dIdx = 0; dIdx < pairs.length; dIdx++) {
      if (dedup.length > 0 && dedup[dedup.length - 1][0] === pairs[dIdx][0]) {
        dedup[dedup.length - 1][1] = pairs[dIdx][1];
      } else {
        dedup.push(pairs[dIdx]);
      }
    }

    var out = [];
    var cursor = 0;
    var p = 0;
    while (p < dedup.length) {
      var startIdx = dedup[p][0];
      var valCur = dedup[p][1];
      var runLen = 1;
      while (
        p + runLen < dedup.length &&
        dedup[p + runLen][0] === startIdx + runLen &&
        dedup[p + runLen][1] === valCur
      ) {
        runLen++;
      }
      var delta = startIdx - cursor;
      if (runLen > 1) {
        out.push(delta, -runLen, valCur);
      } else {
        out.push(delta, valCur);
      }
      cursor = startIdx + runLen;
      p += runLen;
    }

    return { __rleSparse: 1, d: out };
  }

  var MAX_RLE_RUN_LEN = 65536;
  var MAX_RLE_DECODED_SPARSE = 131072;
  var MAX_RLE_DECODED_DENSE = 65536;
  var MAX_DECOMPRESSED_BYTES = 16 * 1024 * 1024;

  function isSafeKey(k) {
    return k !== '__proto__' && k !== 'constructor' && k !== 'prototype';
  }

  function decodeSparsePairsRLE(encoded) {
    if (!encoded || typeof encoded !== 'object' || encoded.__rleSparse !== 1 || !Array.isArray(encoded.d)) {
      return encoded;
    }
    var d = encoded.d;
    var out = [];
    var cursor = 0;
    var i = 0;
    while (i < d.length) {
      var delta = d[i++] | 0;
      cursor += delta;
      if (i >= d.length) break;
      var token = d[i++] | 0;
      if (token < 0) {
        var runLen = -token;
        if (runLen > MAX_RLE_RUN_LEN || (out.length + runLen * 2) > MAX_RLE_DECODED_SPARSE) {
          throw new RangeError('RLE sparse payload exceeds safety bounds');
        }
        var val = d[i++] | 0;
        for (var r = 0; r < runLen; r++) {
          out.push(cursor + r, val);
        }
        cursor += runLen;
      } else {
        if ((out.length + 2) > MAX_RLE_DECODED_SPARSE) {
          throw new RangeError('RLE sparse payload exceeds safety bounds');
        }
        out.push(cursor, token);
        cursor += 1;
      }
    }
    return out;
  }

  function encodeDenseArrayRLE(arr) {
    var len = arr.length;
    var out = [];
    var i = 0;
    while (i < len) {
      var v = arr[i] | 0;
      if (v < 0) return Array.from(arr);
      var run = 1;
      while (i + run < len && (arr[i + run] | 0) === v) {
        run++;
      }
      if (run > 1) {
        out.push(-run, v);
      } else {
        out.push(v);
      }
      i += run;
    }
    return { __rleDense: 1, len: len, d: out };
  }

  function decodeDenseArrayRLE(encoded) {
    if (!encoded || typeof encoded !== 'object' || encoded.__rleDense !== 1 || !Array.isArray(encoded.d)) {
      return encoded;
    }
    var d = encoded.d;
    var out = [];
    var i = 0;
    while (i < d.length) {
      var tok = d[i++] | 0;
      if (tok < 0) {
        var run = -tok;
        if (run > MAX_RLE_RUN_LEN || (out.length + run) > MAX_RLE_DECODED_DENSE) {
          throw new RangeError('RLE dense payload exceeds safety bounds');
        }
        var val = d[i++] | 0;
        for (var r = 0; r < run; r++) out.push(val);
      } else {
        if ((out.length + 1) > MAX_RLE_DECODED_DENSE) {
          throw new RangeError('RLE dense payload exceeds safety bounds');
        }
        out.push(tok);
      }
    }
    return out;
  }

  function encodeChunkMap(chunkMap) {
    if (!chunkMap || typeof chunkMap !== 'object' || Array.isArray(chunkMap)) return chunkMap;
    var out = {};
    var keys = Object.keys(chunkMap).sort();
    for (var i = 0; i < keys.length; i++) {
      var k = keys[i];
      var entry = chunkMap[k];
      if (ArrayBuffer.isView(entry)) {
        out[k] = encodeDenseArrayRLE(entry);
      } else if (Array.isArray(entry) && entry.length >= 4096 && entry.length === 32768) {
        out[k] = encodeDenseArrayRLE(entry);
      } else if (Array.isArray(entry) || (entry && typeof entry === 'object' && !entry.__rleSparse && !entry.__rleDense)) {
        // Check if object is a chunk wrapper with { blocks: Uint8Array|Array, meta?: ... }
        if (entry && typeof entry === 'object' && !Array.isArray(entry) && (ArrayBuffer.isView(entry.blocks) || Array.isArray(entry.blocks))) {
          var wrapped = safeClone(entry) || {};
          wrapped.blocks = encodeDenseArrayRLE(entry.blocks);
          if (ArrayBuffer.isView(entry.meta) || Array.isArray(entry.meta)) {
            wrapped.meta = encodeDenseArrayRLE(entry.meta);
          }
          out[k] = wrapped;
        } else {
          out[k] = encodeSparsePairsRLE(entry);
        }
      } else {
        out[k] = entry;
      }
    }
    return out;
  }

  function decodeChunkMap(chunkMap) {
    if (!chunkMap || typeof chunkMap !== 'object' || Array.isArray(chunkMap)) return chunkMap;
    var out = Object.create(null);
    var keys = Object.keys(chunkMap);
    for (var i = 0; i < keys.length; i++) {
      var k = keys[i];
      if (!isSafeKey(k)) continue;
      var entry = chunkMap[k];
      if (entry && typeof entry === 'object' && entry.__rleSparse === 1) {
        out[k] = decodeSparsePairsRLE(entry);
      } else if (entry && typeof entry === 'object' && entry.__rleDense === 1) {
        out[k] = decodeDenseArrayRLE(entry);
      } else if (entry && typeof entry === 'object' && !Array.isArray(entry) && entry.blocks && entry.blocks.__rleDense === 1) {
        var unwrapped = safeClone(entry) || {};
        unwrapped.blocks = decodeDenseArrayRLE(entry.blocks);
        if (entry.meta && entry.meta.__rleDense === 1) {
          unwrapped.meta = decodeDenseArrayRLE(entry.meta);
        }
        out[k] = unwrapped;
      } else {
        out[k] = entry;
      }
    }
    return out;
  }

  function encodeDimStoreObj(dim) {
    if (!dim || typeof dim !== 'object') return dim;
    var out = safeClone(dim);
    if (!out || typeof out !== 'object') return dim;
    if (dim.chunks && typeof dim.chunks === 'object') {
      out.chunks = encodeChunkMap(dim.chunks);
    }
    if (dim.chunkMeta && typeof dim.chunkMeta === 'object') {
      out.chunkMeta = encodeChunkMap(dim.chunkMeta);
    }
    return out;
  }

  function decodeDimStoreObj(dim) {
    if (!dim || typeof dim !== 'object') return dim;
    var out = safeClone(dim);
    if (!out || typeof out !== 'object') return dim;
    if (dim.chunks && typeof dim.chunks === 'object') {
      out.chunks = decodeChunkMap(dim.chunks);
    }
    if (dim.chunkMeta && typeof dim.chunkMeta === 'object') {
      out.chunkMeta = decodeChunkMap(dim.chunkMeta);
    }
    return out;
  }

  function encodeWorldStateBlock(ws) {
    if (!ws || typeof ws !== 'object') return ws;
    var out = safeClone(ws);
    if (!out || typeof out !== 'object') return ws;

    if (ws.dimensions && typeof ws.dimensions === 'object') {
      var dimsOut = {};
      var dimNames = Object.keys(ws.dimensions).sort();
      for (var i = 0; i < dimNames.length; i++) {
        var dn = dimNames[i];
        dimsOut[dn] = encodeDimStoreObj(ws.dimensions[dn]);
      }
      out.dimensions = dimsOut;

      // Deduplicate top-level Overworld mirror fields ONLY when chunks, chunkMeta, AND blockEntities all match
      var ow = ws.dimensions.overworld;
      if (ow && ws.chunks &&
          JSON.stringify(ws.chunks) === JSON.stringify(ow.chunks) &&
          JSON.stringify(ws.chunkMeta || {}) === JSON.stringify(ow.chunkMeta || {}) &&
          JSON.stringify(ws.blockEntities || {}) === JSON.stringify(ow.blockEntities || {})) {
        delete out.chunks;
        delete out.chunkMeta;
        delete out.blockEntities;
        out.__mirrorOverworld = 1;
      } else {
        if (ws.chunks) out.chunks = encodeChunkMap(ws.chunks);
        if (ws.chunkMeta) out.chunkMeta = encodeChunkMap(ws.chunkMeta);
      }
    } else {
      if (ws.chunks) out.chunks = encodeChunkMap(ws.chunks);
      if (ws.chunkMeta) out.chunkMeta = encodeChunkMap(ws.chunkMeta);
    }
    return out;
  }

  function decodeWorldStateBlock(ws) {
    if (!ws || typeof ws !== 'object') return ws;
    var out = safeClone(ws);
    if (!out || typeof out !== 'object') return ws;

    if (ws.dimensions && typeof ws.dimensions === 'object') {
      var dimsOut = Object.create(null);
      var dimNames = Object.keys(ws.dimensions);
      for (var i = 0; i < dimNames.length; i++) {
        var dn = dimNames[i];
        if (!isSafeKey(dn)) continue;
        dimsOut[dn] = decodeDimStoreObj(ws.dimensions[dn]);
      }
      out.dimensions = dimsOut;
      if (out.__mirrorOverworld === 1 && dimsOut.overworld) {
        delete out.__mirrorOverworld;
        out.chunks = safeClone(dimsOut.overworld.chunks || {});
        out.chunkMeta = safeClone(dimsOut.overworld.chunkMeta || {});
        out.blockEntities = safeClone(dimsOut.overworld.blockEntities || {});
      } else {
        if (ws.chunks) out.chunks = decodeChunkMap(ws.chunks);
        if (ws.chunkMeta) out.chunkMeta = decodeChunkMap(ws.chunkMeta);
      }
    } else {
      if (ws.chunks) out.chunks = decodeChunkMap(ws.chunks);
      if (ws.chunkMeta) out.chunkMeta = decodeChunkMap(ws.chunkMeta);
    }
    return out;
  }

  function countChunkMapBlocks(chunkMap) {
    if (!chunkMap || typeof chunkMap !== 'object') return 0;
    var total = 0;
    var keys = Object.keys(chunkMap);
    for (var i = 0; i < keys.length; i++) {
      var entry = chunkMap[keys[i]];
      if (!entry) continue;
      if (Array.isArray(entry)) {
        if (entry.length === 32768) {
          for (var j = 0; j < entry.length; j++) {
            if (entry[j] !== 0) total++;
          }
        } else {
          total += Math.floor(entry.length / 2);
        }
      } else if (ArrayBuffer.isView(entry)) {
        for (var k = 0; k < entry.length; k++) {
          if (entry[k] !== 0) total++;
        }
      } else if (typeof entry === 'object') {
        if (entry.__rleSparse === 1 && Array.isArray(entry.d)) {
          var d = entry.d;
          var p = 0;
          while (p < d.length) {
            p++; // delta
            if (p >= d.length) break;
            var tok = d[p++];
            if (tok < 0) {
              total += -tok;
              p++; // val
            } else {
              total += 1;
            }
          }
        } else if (entry.__rleDense === 1 && Array.isArray(entry.d)) {
          var dd = entry.d;
          var q = 0;
          while (q < dd.length) {
            var dt = dd[q++];
            if (dt < 0) {
              var dv = dd[q++];
              if (dv !== 0) total += -dt;
            } else if (dt !== 0) {
              total += 1;
            }
          }
        } else if (ArrayBuffer.isView(entry.blocks) || Array.isArray(entry.blocks)) {
          for (var b = 0; b < entry.blocks.length; b++) {
            if (entry.blocks[b] !== 0) total++;
          }
        } else {
          total += Object.keys(entry).length;
        }
      }
    }
    return total;
  }

  function countModifiedBlocks(record) {
    if (!record || typeof record !== 'object') return 0;
    var source = record.worldState || record.modifications || record;
    var count = 0;
    if (source && source.dimensions && typeof source.dimensions === 'object') {
      var dims = Object.keys(source.dimensions);
      for (var i = 0; i < dims.length; i++) {
        var dim = source.dimensions[dims[i]];
        if (dim && dim.chunks) count += countChunkMapBlocks(dim.chunks);
      }
      if (count > 0) return count;
    }
    if (source && source.chunks) {
      count += countChunkMapBlocks(source.chunks);
      if (count > 0) return count;
    }
    if (record.chunks) {
      count += countChunkMapBlocks(record.chunks);
      if (count > 0) return count;
    }
    return clampInt(record.blocksModified !== undefined ? record.blocksModified : record.blocks_modified, 0, 100000000, 0);
  }

  function encodeWorldPayload(worldRecord) {
    var src = (worldRecord && typeof worldRecord === 'object') ? worldRecord : {};
    var rawJson = '';
    try {
      rawJson = JSON.stringify(src, function (_k, v) {
        return ArrayBuffer.isView(v) ? Array.from(v) : v;
      });
    } catch (_) {
      rawJson = '{}';
    }

    var body = safeClone(src) || {};
    // Remove heavy preview thumbnail from world_data blob (stored in dedicated thumbnail column)
    delete body.thumbnail;
    delete body.syncState;
    delete body.hasLocal;
    delete body.hasCloud;
    delete body.localUpdatedAt;
    delete body.cloudUpdatedAt;

    if (src.modifications && typeof src.modifications === 'object') {
      body.modifications = encodeWorldStateBlock(src.modifications);
    }

    if (src.worldState && typeof src.worldState === 'object') {
      if (src.modifications && JSON.stringify(src.worldState) === JSON.stringify(src.modifications)) {
        delete body.worldState;
        body.__mirrorWorldState = 1;
      } else {
        body.worldState = encodeWorldStateBlock(src.worldState);
      }
    }

    if (src.chunks && typeof src.chunks === 'object') {
      body.chunks = encodeChunkMap(src.chunks);
    }
    if (src.chunkMeta && typeof src.chunkMeta === 'object') {
      body.chunkMeta = encodeChunkMap(src.chunkMeta);
    }

    var envelope = {
      __ovPayload: PAYLOAD_FORMAT_VERSION,
      enc: 'rle-json',
      body: body
    };
    var encodedStr = JSON.stringify(envelope);
    return {
      encoding: 'rle-json',
      data: encodedStr,
      blocksModified: countModifiedBlocks(src),
      rawBytes: utf8ByteLength(rawJson),
      encodedBytes: utf8ByteLength(encodedStr)
    };
  }

  function decodeParsedEnvelope(parsed) {
    if (!parsed || typeof parsed !== 'object') return null;
    var body;
    if (parsed.__ovPayload && parsed.body && typeof parsed.body === 'object') {
      body = safeClone(parsed.body);
    } else {
      body = safeClone(parsed);
    }
    if (!body || typeof body !== 'object') return null;

    if (body.modifications && typeof body.modifications === 'object') {
      body.modifications = decodeWorldStateBlock(body.modifications);
    }
    if (body.__mirrorWorldState === 1) {
      delete body.__mirrorWorldState;
      body.worldState = safeClone(body.modifications);
    } else if (body.worldState && typeof body.worldState === 'object') {
      body.worldState = decodeWorldStateBlock(body.worldState);
    }
    if (body.chunks && typeof body.chunks === 'object') {
      body.chunks = decodeChunkMap(body.chunks);
    }
    if (body.chunkMeta && typeof body.chunkMeta === 'object') {
      body.chunkMeta = decodeChunkMap(body.chunkMeta);
    }
    return body;
  }

  function hasGzipStreams() {
    var g = getGlobal();
    return typeof g.CompressionStream === 'function' &&
           typeof g.DecompressionStream === 'function' &&
           typeof g.Response === 'function' &&
           typeof g.Blob === 'function';
  }

  function gzipStringToBase64(text) {
    var g = getGlobal();
    var stream = new g.Blob([String(text)]).stream().pipeThrough(new g.CompressionStream('gzip'));
    return new g.Response(stream).arrayBuffer().then(function (buf) {
      return uint8ToBase64(new Uint8Array(buf));
    });
  }

  function gunzipBase64ToString(b64) {
    var g = getGlobal();
    var bytes = base64ToUint8(b64);
    var stream = new g.Blob([bytes]).stream().pipeThrough(new g.DecompressionStream('gzip'));
    var reader = stream.getReader();
    var chunks = [];
    var total = 0;

    function pump() {
      return reader.read().then(function (step) {
        if (step.done) {
          var combined = new Uint8Array(total);
          var offset = 0;
          for (var i = 0; i < chunks.length; i++) {
            combined.set(chunks[i], offset);
            offset += chunks[i].byteLength;
          }
          if (typeof g.TextDecoder === 'function') {
            return new g.TextDecoder('utf-8').decode(combined);
          }
          var str = '';
          for (var j = 0; j < combined.length; j++) str += String.fromCharCode(combined[j]);
          return str;
        }
        var part = step.value instanceof Uint8Array ? step.value : new Uint8Array(step.value);
        total += part.byteLength;
        if (total > MAX_DECOMPRESSED_BYTES) {
          try { reader.cancel(); } catch (_) {}
          throw new RangeError('Decompressed world payload exceeds 16 MB safety limit');
        }
        chunks.push(part);
        return pump();
      });
    }
    return pump();
  }

  function decodeWorldPayload(payloadOrEnvelope, encoding) {
    var raw = payloadOrEnvelope;
    var enc = encoding || 'rle-json';

    if (raw && typeof raw === 'object' && typeof raw.data === 'string' && typeof raw.encoding === 'string') {
      enc = raw.encoding;
      raw = raw.data;
    }

    if (enc === 'gzip-b64') {
      return decodeWorldPayloadAsync(raw, 'gzip-b64');
    }

    if (typeof raw === 'string') {
      var parsed = JSON.parse(raw);
      return decodeParsedEnvelope(parsed);
    }
    if (raw && typeof raw === 'object') {
      return decodeParsedEnvelope(raw);
    }
    return null;
  }

  function encodeWorldPayloadAsync(worldRecord, options) {
    var opts = options || {};
    var rle = encodeWorldPayload(worldRecord);
    var wantGzip = opts.gzip !== undefined ? Boolean(opts.gzip) : Boolean(config.preferGzip);
    if (!wantGzip || !hasGzipStreams() || rle.encodedBytes < 512) {
      return Promise.resolve(rle);
    }
    return gzipStringToBase64(rle.data).then(function (b64) {
      var gzBytes = utf8ByteLength(b64);
      if (gzBytes < rle.encodedBytes) {
        return {
          encoding: 'gzip-b64',
          data: b64,
          blocksModified: rle.blocksModified,
          rawBytes: rle.rawBytes,
          encodedBytes: gzBytes
        };
      }
      return rle;
    }).catch(function () {
      return rle;
    });
  }

  function decodeWorldPayloadAsync(payloadOrEnvelope, encoding) {
    var raw = payloadOrEnvelope;
    var enc = encoding || 'rle-json';

    if (raw && typeof raw === 'object' && typeof raw.data === 'string' && typeof raw.encoding === 'string') {
      enc = raw.encoding;
      raw = raw.data;
    }

    if (enc === 'gzip-b64' && typeof raw === 'string') {
      if (!hasGzipStreams()) {
        return Promise.reject(new Error('DecompressionStream unavailable for gzip-b64 payload'));
      }
      return gunzipBase64ToString(raw).then(function (jsonStr) {
        return decodeParsedEnvelope(JSON.parse(jsonStr));
      });
    }

    try {
      return Promise.resolve(decodeWorldPayload(raw, enc));
    } catch (err) {
      return Promise.reject(err);
    }
  }

  // ---------------------------------------------------------------------------
  // Record Normalization & Metadata Extraction
  // ---------------------------------------------------------------------------

  function extractMetadata(record) {
    var r = record || {};
    return {
      id: String(r.id || ''),
      name: normalizeName(r.name, 'New World'),
      seed: normalizeSeed(r.seed),
      worldMode: normalizeMode(r.worldMode !== undefined ? r.worldMode : r.world_mode, 'default'),
      gameMode: normalizeMode(r.gameMode !== undefined ? r.gameMode : r.game_mode, 'survival'),
      dayCount: clampInt(r.dayCount !== undefined ? r.dayCount : r.day_count, 1, 1000000, 1),
      playTimeSec: clampInt(r.playTimeSec !== undefined ? r.playTimeSec : r.play_time_sec, 0, 1000000000, 0),
      blocksModified: clampInt(r.blocksModified !== undefined ? r.blocksModified : r.blocks_modified, 0, 100000000, 0),
      thumbnail: typeof r.thumbnail === 'string' ? r.thumbnail : '',
      payloadEncoding: r.payloadEncoding || r.payload_encoding || 'rle-json',
      updatedAt: Number(r.updatedAt !== undefined ? r.updatedAt : r.updated_at) || 0,
      createdAt: Number(r.createdAt !== undefined ? r.createdAt : r.created_at) || 0
    };
  }

  function enqueueWorldWrite(worldId, taskFn) {
    var key = String(worldId || '__new__');
    var prev = worldWriteQueues.get(key) || Promise.resolve();
    var next = prev.catch(function () {}).then(taskFn);
    var cleanup = next.then(function () {
      if (worldWriteQueues.get(key) === cleanup) worldWriteQueues.delete(key);
    }, function () {
      if (worldWriteQueues.get(key) === cleanup) worldWriteQueues.delete(key);
    });
    worldWriteQueues.set(key, cleanup);
    return next;
  }

  function flushPendingWrites() {
    if (worldWriteQueues.size === 0) return Promise.resolve();
    return Promise.all(Array.from(worldWriteQueues.values()).map(function (p) {
      return p.catch(function () {});
    })).then(function () {});
  }

  function pickNewerRecord(a, b) {
    if (!a) return b || null;
    if (!b) return a;
    var at = Number(a.updatedAt) || 0;
    var bt = Number(b.updatedAt) || 0;
    return bt > at ? b : a;
  }

  function compactRecordForLocalStorage(record) {
    var out = safeClone(record);
    if (!out || typeof out !== 'object') return record;
    try {
      if (out.worldState && out.modifications &&
          typeof out.worldState === 'object' && typeof out.modifications === 'object' &&
          JSON.stringify(out.worldState) === JSON.stringify(out.modifications)) {
        delete out.worldState;
        out.__mirrorWorldState = 1;
      }
    } catch (_) {}
    return out;
  }

  function expandRecordFromLocalStorage(record) {
    if (!record || typeof record !== 'object' || Array.isArray(record)) return null;
    var out = safeClone(record);
    if (!out || typeof out !== 'object' || Array.isArray(out)) return null;
    if (out.__mirrorWorldState === 1) {
      delete out.__mirrorWorldState;
      if (!out.worldState && out.modifications && typeof out.modifications === 'object') {
        out.worldState = safeClone(out.modifications);
      }
    }
    return out;
  }

  function normalizeFullWorldRecord(input, existing, opts) {
    var now = Date.now();
    var src = (input && typeof input === 'object' && !Array.isArray(input)) ? input : {};
    var prev = (existing && typeof existing === 'object' && !Array.isArray(existing)) ? existing : null;
    var options = opts || {};

    var id = sanitizeWorldId(src.id) || (prev && prev.id) || generateWorldId();
    var createdAt = (typeof src.createdAt === 'number' && Number.isFinite(src.createdAt) && src.createdAt > 0)
      ? Math.floor(src.createdAt)
      : (typeof src.created_at === 'number' && Number.isFinite(src.created_at) && src.created_at > 0
          ? Math.floor(src.created_at)
          : (prev && prev.createdAt ? prev.createdAt : now));

    var updatedAt;
    if (options.preserveTimestamp && (src.updatedAt || src.updated_at)) {
      updatedAt = Math.floor(Number(src.updatedAt || src.updated_at));
    } else if (typeof src.updatedAt === 'number' && Number.isFinite(src.updatedAt) && src.updatedAt > 0 && options.useProvidedUpdatedAt !== false) {
      updatedAt = Math.floor(src.updatedAt);
    } else if (typeof src.updated_at === 'number' && Number.isFinite(src.updated_at) && src.updated_at > 0 && options.useProvidedUpdatedAt !== false) {
      updatedAt = Math.floor(src.updated_at);
    } else {
      updatedAt = now;
    }

    // Preserve previous fields before overlaying incoming fields so partial updates never wipe world/player data
    var record = {};
    if (prev) {
      var prevCopy = safeClone(prev) || {};
      var pKeys = Object.keys(prevCopy);
      for (var pi = 0; pi < pKeys.length; pi++) {
        var pk = pKeys[pi];
        if (!UNSAFE_KEYS[pk] && pk !== '__mirrorWorldState') {
          record[pk] = prevCopy[pk];
        }
      }
    }
    var srcCopy = safeClone(src) || {};
    var sKeys = Object.keys(srcCopy);
    for (var si = 0; si < sKeys.length; si++) {
      var sk = sKeys[si];
      if (!UNSAFE_KEYS[sk] && sk !== '__mirrorWorldState' && srcCopy[sk] !== undefined) {
        record[sk] = srcCopy[sk];
      }
    }

    record.id = id;
    record.name = normalizeName(src.name !== undefined ? src.name : (prev ? prev.name : 'New World'));
    record.seed = normalizeSeed(src.seed !== undefined ? src.seed : (prev ? prev.seed : undefined));
    record.worldMode = normalizeMode(
      src.worldMode !== undefined ? src.worldMode : (src.world_mode !== undefined ? src.world_mode : (prev ? prev.worldMode : 'default')),
      'default'
    );
    record.gameMode = normalizeMode(
      src.gameMode !== undefined ? src.gameMode : (src.game_mode !== undefined ? src.game_mode : (prev ? prev.gameMode : 'survival')),
      'survival'
    );
    record.dayCount = clampInt(
      src.dayCount !== undefined ? src.dayCount : (src.day_count !== undefined ? src.day_count : (prev ? prev.dayCount : 1)),
      1,
      1000000,
      1
    );
    record.playTimeSec = clampInt(
      src.playTimeSec !== undefined ? src.playTimeSec : (src.play_time_sec !== undefined ? src.play_time_sec : (prev ? prev.playTimeSec : 0)),
      0,
      1000000000,
      0
    );
    var computedBlocks = countModifiedBlocks(record);
    record.blocksModified = computedBlocks > 0
      ? computedBlocks
      : clampInt(
          src.blocksModified !== undefined ? src.blocksModified : (src.blocks_modified !== undefined ? src.blocks_modified : (prev ? prev.blocksModified : 0)),
          0,
          100000000,
          0
        );
    record.thumbnail = typeof src.thumbnail === 'string'
      ? src.thumbnail
      : (prev && typeof prev.thumbnail === 'string' ? prev.thumbnail : '');
    record.createdAt = createdAt;
    record.updatedAt = updatedAt;

    if (record.player && typeof record.player === 'object' && !Array.isArray(record.player)) {
      if (record.player.inventory && (!record.inventory || typeof record.inventory !== 'object')) {
        record.inventory = safeClone(record.player.inventory);
      } else if ((!record.player.inventory || typeof record.player.inventory !== 'object') && record.inventory && typeof record.inventory === 'object') {
        record.player.inventory = safeClone(record.inventory);
      }
      if (!record.player.gameMode && record.gameMode) {
        record.player.gameMode = record.gameMode;
      }
    }

    if (!Array.isArray(record.enderChest)) {
      if (record.worldState && Array.isArray(record.worldState.enderChest)) {
        record.enderChest = safeClone(record.worldState.enderChest);
      } else if (record.modifications && Array.isArray(record.modifications.enderChest)) {
        record.enderChest = safeClone(record.modifications.enderChest);
      } else if (prev && Array.isArray(prev.enderChest)) {
        record.enderChest = safeClone(prev.enderChest);
      }
    }

    return record;
  }

  // ---------------------------------------------------------------------------
  // Local Storage & IndexedDB Layer (openvoxel_worlds_v1)
  // ---------------------------------------------------------------------------

  function lsReadJson(key, fallback) {
    var ls = getLocalStorageRaw();
    if (!ls) return fallback;
    try {
      var raw = ls.getItem(key);
      if (!raw) return fallback;
      var parsed = safeJsonParse(raw);
      return parsed !== null ? parsed : fallback;
    } catch (_) {
      return fallback;
    }
  }

  function lsWriteJson(key, value) {
    var ls = getLocalStorageRaw();
    if (!ls) return false;
    try {
      ls.setItem(key, JSON.stringify(value));
      return true;
    } catch (_) {
      return false;
    }
  }

  function lsPurgeBackups(ls, keepId) {
    try {
      if (typeof ls.length !== 'number' || typeof ls.key !== 'function') return;
      var keys = [];
      for (var i = 0; i < ls.length; i++) {
        var k = ls.key(i);
        if (k && k.indexOf(LS_BACKUP_PREFIX) === 0 && k !== LS_BACKUP_PREFIX + keepId) {
          keys.push(k);
        }
      }
      for (var j = 0; j < keys.length; j++) {
        try { ls.removeItem(keys[j]); } catch (_) {}
      }
    } catch (_) {}
  }

  function lsPutWorld(record) {
    var ls = getLocalStorageRaw();
    if (!ls) return false;
    var primaryKey = LS_WORLD_PREFIX + record.id;
    var backupKey = LS_BACKUP_PREFIX + record.id;
    var compact = compactRecordForLocalStorage(record);

    // Best-effort backup of previous valid entry before overwriting
    try {
      var prevRaw = ls.getItem(primaryKey);
      if (prevRaw && safeJsonParse(prevRaw)) {
        try { ls.setItem(backupKey, prevRaw); } catch (_) {}
      }
    } catch (_) {}

    function writeWithIndex(obj) {
      ls.setItem(primaryKey, JSON.stringify(obj));
      var idx = lsReadJson(LS_INDEX_KEY, {});
      if (!idx || typeof idx !== 'object' || Array.isArray(idx)) idx = {};
      idx[record.id] = extractMetadata(record);
      if (!lsWriteJson(LS_INDEX_KEY, idx)) {
        lsPurgeBackups(ls, record.id);
        lsWriteJson(LS_INDEX_KEY, idx);
      }
      return true;
    }

    try {
      var ok = writeWithIndex(compact);
      if (lastStorageError && lastStorageError.worldId === record.id) lastStorageError = null;
      return ok;
    } catch (err) {
      if (isQuotaError(err)) {
        // Retry without backups and thumbnail (and RLE-encode if still large)
        lsPurgeBackups(ls, record.id);
        try { ls.removeItem(backupKey); } catch (_) {}
        var slim = safeClone(compact) || {};
        slim.thumbnail = '';
        try {
          var ok2 = writeWithIndex(slim);
          lastStorageError = {
            code: 'quota_compacted',
            worldId: record.id,
            message: 'Storage near quota; saved without thumbnail',
            at: Date.now()
          };
          return ok2;
        } catch (err2) {
          lastStorageError = {
            code: 'quota_exceeded',
            worldId: record.id,
            message: (err2 && err2.message) ? err2.message : 'Local storage quota exceeded',
            at: Date.now()
          };
          return false;
        }
      }
      lastStorageError = {
        code: 'storage_write_failed',
        worldId: record.id,
        message: (err && err.message) ? err.message : 'Local storage write failed',
        at: Date.now()
      };
      return false;
    }
  }

  function lsGetWorld(id) {
    var ls = getLocalStorageRaw();
    if (!ls) return null;
    var primaryKey = LS_WORLD_PREFIX + id;
    var backupKey = LS_BACKUP_PREFIX + id;
    try {
      var raw = ls.getItem(primaryKey);
      if (raw) {
        var parsed = safeJsonParse(raw);
        if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
          return expandRecordFromLocalStorage(parsed);
        }
      }
    } catch (_) {}
    // Fallback to backup copy if primary is missing or corrupted
    try {
      var bRaw = ls.getItem(backupKey);
      if (bRaw) {
        var bParsed = safeJsonParse(bRaw);
        if (bParsed && typeof bParsed === 'object' && !Array.isArray(bParsed)) {
          try { ls.setItem(primaryKey, bRaw); } catch (_) {}
          return expandRecordFromLocalStorage(bParsed);
        }
      }
    } catch (_) {}
    return null;
  }

  function lsListWorldMetas() {
    var ls = getLocalStorageRaw();
    if (!ls) return [];
    var idx = lsReadJson(LS_INDEX_KEY, {});
    if (!idx || typeof idx !== 'object' || Array.isArray(idx)) idx = {};
    var byId = new Map();
    var keys = Object.keys(idx);
    for (var i = 0; i < keys.length; i++) {
      var item = idx[keys[i]];
      if (item && item.id) byId.set(String(item.id), extractMetadata(item));
    }
    // Recover orphaned world blobs if index was corrupted or truncated
    var repaired = false;
    try {
      if (typeof ls.length === 'number' && typeof ls.key === 'function') {
        for (var j = 0; j < ls.length; j++) {
          var k = ls.key(j);
          if (!k || k.indexOf(LS_WORLD_PREFIX) !== 0) continue;
          var wid = k.slice(LS_WORLD_PREFIX.length);
          if (!wid || byId.has(wid)) continue;
          var rec = lsGetWorld(wid);
          if (rec && typeof rec === 'object') {
            if (!rec.id) rec.id = wid;
            var meta = extractMetadata(rec);
            byId.set(meta.id, meta);
            idx[meta.id] = meta;
            repaired = true;
          }
        }
      }
    } catch (_) {}
    if (repaired) lsWriteJson(LS_INDEX_KEY, idx);
    return Array.from(byId.values());
  }

  function lsDeleteWorld(id) {
    var ls = getLocalStorageRaw();
    if (!ls) return;
    try {
      ls.removeItem(LS_WORLD_PREFIX + id);
      ls.removeItem(LS_BACKUP_PREFIX + id);
      var idx = lsReadJson(LS_INDEX_KEY, {});
      if (idx && typeof idx === 'object' && Object.prototype.hasOwnProperty.call(idx, id)) {
        delete idx[id];
        lsWriteJson(LS_INDEX_KEY, idx);
      }
    } catch (_) {}
  }

  function loadCloudCache(userId) {
    if (!userId) return {};
    if (cloudCacheByUser[userId]) return cloudCacheByUser[userId];
    var all = lsReadJson(LS_CLOUD_CACHE_KEY, {});
    if (all && typeof all === 'object' && all[userId] && typeof all[userId] === 'object') {
      cloudCacheByUser[userId] = all[userId];
      return cloudCacheByUser[userId];
    }
    cloudCacheByUser[userId] = {};
    return cloudCacheByUser[userId];
  }

  function saveCloudCache(userId, mapObj) {
    if (!userId) return;
    cloudCacheByUser[userId] = mapObj || {};
    var all = lsReadJson(LS_CLOUD_CACHE_KEY, {});
    if (!all || typeof all !== 'object' || Array.isArray(all)) all = {};
    all[userId] = cloudCacheByUser[userId];
    lsWriteJson(LS_CLOUD_CACHE_KEY, all);
  }

  function openIndexedDB() {
    return new Promise(function (resolve) {
      var g = getGlobal();
      var idb;
      try {
        idb = g && g.indexedDB;
      } catch (_) {
        resolve(null);
        return;
      }
      if (!idb || typeof idb.open !== 'function') {
        resolve(null);
        return;
      }

      var settled = false;
      var timer = null;
      function finish(db) {
        if (settled) return;
        settled = true;
        if (timer !== null) {
          clearTimeout(timer);
          timer = null;
        }
        resolve(db);
      }

      try {
        if (typeof setTimeout === 'function') {
          timer = setTimeout(function () { finish(null); }, IDB_TIMEOUT_MS);
        }
        var req = idb.open(IDB_NAME, IDB_VERSION);
        req.onupgradeneeded = function (evt) {
          try {
            var db = evt.target.result;
            if (!db.objectStoreNames.contains(IDB_STORE)) {
              db.createObjectStore(IDB_STORE, { keyPath: 'id' });
            }
          } catch (_) {
            finish(null);
          }
        };
        req.onsuccess = function (evt) {
          var db = evt.target.result;
          if (!db || !db.objectStoreNames || !db.objectStoreNames.contains(IDB_STORE)) {
            finish(null);
            return;
          }
          db.onversionchange = function () {
            try { db.close(); } catch (_) {}
            if (idbInstance === db) {
              idbInstance = null;
              activeBackend = null;
              idbInitPromise = null;
            }
          };
          finish(db);
        };
        req.onerror = function () { finish(null); };
        req.onblocked = function () { finish(null); };
      } catch (_) {
        finish(null);
      }
    });
  }

  function idbOp(mode, fn) {
    return new Promise(function (resolve, reject) {
      if (!idbInstance) {
        reject(new Error('IndexedDB unavailable'));
        return;
      }
      var settled = false;
      function done(err, value) {
        if (settled) return;
        settled = true;
        if (err) reject(err);
        else resolve(value);
      }
      try {
        var tx = idbInstance.transaction(IDB_STORE, mode);
        var waitTxComplete = mode !== 'readonly' && ('oncomplete' in tx);
        var store = tx.objectStore(IDB_STORE);
        var req = fn(store);
        var reqResult;
        req.onsuccess = function () {
          reqResult = req.result;
          if (!waitTxComplete) done(null, reqResult);
        };
        req.onerror = function () { done(req.error || new Error('IndexedDB error')); };
        tx.oncomplete = function () { done(null, reqResult); };
        tx.onerror = function () { done(tx.error || req.error || new Error('IndexedDB transaction error')); };
        tx.onabort = function () { done(tx.error || new Error('IndexedDB aborted')); };
      } catch (err) {
        done(err);
      }
    });
  }

  function demoteFromIDB() {
    if (idbInstance) {
      try { idbInstance.close(); } catch (_) {}
      idbInstance = null;
    }
    activeBackend = getLocalStorageSafe() ? 'localStorage' : 'memory';
  }

  function ensureLocalBackend() {
    if (activeBackend) return Promise.resolve(activeBackend);
    if (!idbInitPromise) {
      idbInitPromise = openIndexedDB().then(function (db) {
        if (db) {
          idbInstance = db;
          activeBackend = 'indexeddb';
          return activeBackend;
        }
        activeBackend = getLocalStorageSafe() ? 'localStorage' : 'memory';
        return activeBackend;
      });
    }
    return idbInitPromise;
  }

  function localPutRecord(record) {
    memoryWorlds.set(record.id, safeClone(record));
    return ensureLocalBackend().then(function (backend) {
      if (backend === 'indexeddb') {
        return idbOp('readwrite', function (store) { return store.put(record); })
          .then(function () {
            if (lastStorageError && lastStorageError.worldId === record.id) lastStorageError = null;
            return record;
          })
          .catch(function (err) {
            if (isQuotaError(err)) {
              var slim = compactRecordForLocalStorage(record);
              slim.thumbnail = '';
              return idbOp('readwrite', function (store) { return store.put(slim); })
                .then(function () {
                  lastStorageError = {
                    code: 'quota_compacted',
                    worldId: record.id,
                    message: 'IndexedDB near quota; saved without thumbnail',
                    at: Date.now()
                  };
                  return record;
                })
                .catch(function () {
                  demoteFromIDB();
                  if (activeBackend === 'localStorage' || getLocalStorageRaw()) lsPutWorld(record);
                  return record;
                });
            }
            demoteFromIDB();
            if (activeBackend === 'localStorage' || getLocalStorageRaw()) lsPutWorld(record);
            return record;
          });
      }
      if (activeBackend === 'localStorage' || getLocalStorageRaw()) {
        lsPutWorld(record);
      }
      return record;
    });
  }

  function localGetRecord(id) {
    return ensureLocalBackend().then(function (backend) {
      var best = null;
      var p = Promise.resolve();
      if (backend === 'indexeddb') {
        p = idbOp('readonly', function (store) { return store.get(id); })
          .then(function (rec) {
            if (rec && typeof rec === 'object') {
              best = pickNewerRecord(best, expandRecordFromLocalStorage(rec));
            }
          })
          .catch(function () {
            demoteFromIDB();
          });
      }
      return p.then(function () {
        var lsRec = lsGetWorld(id);
        if (lsRec) best = pickNewerRecord(best, lsRec);
        if (memoryWorlds.has(id)) {
          best = pickNewerRecord(best, safeClone(memoryWorlds.get(id)));
        }
        return best ? safeClone(best) : null;
      });
    });
  }

  function localListMetas() {
    return ensureLocalBackend().then(function (backend) {
      var byId = new Map();
      var p = Promise.resolve();
      if (backend === 'indexeddb') {
        p = idbOp('readonly', function (store) { return store.getAll(); })
          .then(function (rows) {
            if (Array.isArray(rows)) {
              for (var i = 0; i < rows.length; i++) {
                if (rows[i] && rows[i].id) byId.set(rows[i].id, extractMetadata(rows[i]));
              }
            }
          })
          .catch(function () {
            demoteFromIDB();
          });
      }
      return p.then(function () {
        // Reconcile localStorage (captures fallback & beforeunload sync saves)
        var list = lsListWorldMetas();
        for (var j = 0; j < list.length; j++) {
          var prevLs = byId.get(list[j].id);
          if (!prevLs || list[j].updatedAt > prevLs.updatedAt) {
            byId.set(list[j].id, list[j]);
          }
        }
        memoryWorlds.forEach(function (rec, id) {
          var meta = extractMetadata(rec);
          var prev = byId.get(id);
          if (!prev || meta.updatedAt >= prev.updatedAt) {
            byId.set(id, meta);
          }
        });
        return byId;
      });
    });
  }

  function localDeleteRecord(id) {
    memoryWorlds.delete(id);
    return ensureLocalBackend().then(function (backend) {
      if (backend === 'indexeddb') {
        return idbOp('readwrite', function (store) { return store.delete(id); })
          .catch(function () { demoteFromIDB(); })
          .then(function () {
            lsDeleteWorld(id);
            return true;
          });
      }
      lsDeleteWorld(id);
      return true;
    });
  }

  // ---------------------------------------------------------------------------
  // Automatic Legacy Single-Slot & MC.Storage Save Import
  // ---------------------------------------------------------------------------

  function importLegacySaves(force) {
    if (legacyChecked && !force) return Promise.resolve({ imported: 0, ids: [] });
    legacyChecked = true;

    var ls = getLocalStorageSafe();
    if (!force && ls && ls.getItem(LS_LEGACY_DONE_KEY) === '1') {
      return Promise.resolve({ imported: 0, ids: [] });
    }

    var candidates = [];

    if (ls) {
      // 1. Check known legacy single-slot localStorage keys
      for (var i = 0; i < LEGACY_SINGLE_KEYS.length; i++) {
        var key = LEGACY_SINGLE_KEYS[i];
        try {
          var raw = ls.getItem(key);
          if (!raw) continue;
          var parsed = JSON.parse(raw);
          if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
            if (parsed.seed !== undefined || parsed.worldState || parsed.modifications || parsed.player || parsed.chunks) {
              var legacyRec = safeClone(parsed);
              if (!legacyRec.id) legacyRec.id = sanitizeWorldId('legacy_' + key);
              if (!legacyRec.name) legacyRec.name = 'Imported World';
              candidates.push(legacyRec);
            }
          }
        } catch (_) {}
      }

      // 2. Check legacy MC.Storage (open-minecraft:) localStorage multi-world saves
      try {
        var idxRaw = ls.getItem(LEGACY_STORAGE_INDEX_KEY);
        if (idxRaw) {
          var idxObj = JSON.parse(idxRaw);
          if (idxObj && typeof idxObj === 'object') {
            var ids = Object.keys(idxObj);
            for (var j = 0; j < ids.length; j++) {
              var wRaw = ls.getItem(LEGACY_STORAGE_WORLD_PREFIX + ids[j]);
              if (!wRaw) continue;
              var wParsed = JSON.parse(wRaw);
              if (wParsed && typeof wParsed === 'object' && wParsed.id) {
                candidates.push(safeClone(wParsed));
              }
            }
          }
        }
      } catch (_) {}
    }

    return localListMetas().then(function (existingMap) {
      var importedIds = [];
      var chain = Promise.resolve();
      for (var c = 0; c < candidates.length; c++) {
        (function (cand) {
          var cid = sanitizeWorldId(cand.id) || generateWorldId();
          if (existingMap.has(cid)) return;
          cand.id = cid;
          var normalized = normalizeFullWorldRecord(cand, null, { preserveTimestamp: true });
          chain = chain.then(function () {
            return localPutRecord(normalized).then(function () {
              existingMap.set(cid, extractMetadata(normalized));
              importedIds.push(cid);
            });
          });
        })(candidates[c]);
      }
      return chain.then(function () {
        if (ls) {
          try { ls.setItem(LS_LEGACY_DONE_KEY, '1'); } catch (_) {}
        }
        return { imported: importedIds.length, ids: importedIds };
      });
    });
  }

  // ---------------------------------------------------------------------------
  // Auth & API Request Layer
  // ---------------------------------------------------------------------------

  function getAuthToken() {
    if (typeof config.getAuthToken === 'function') {
      try {
        var t = config.getAuthToken();
        if (t) return t;
      } catch (_) {}
    }
    if (MC.Platform && typeof MC.Platform.getToken === 'function') {
      var pt = MC.Platform.getToken();
      if (pt) return pt;
    }
    return null;
  }

  function getCurrentUserId() {
    if (typeof config.getUserId === 'function') {
      try {
        return config.getUserId() || null;
      } catch (_) {}
    }
    if (MC.Platform && typeof MC.Platform.getUser === 'function') {
      var u = MC.Platform.getUser();
      if (u && !u.offline && u.id) return u.id;
    }
    return null;
  }

  function isSignedIn() {
    if (typeof config.isSignedIn === 'function') {
      try {
        return Boolean(config.isSignedIn());
      } catch (_) {}
    }
    if (MC.Platform && typeof MC.Platform.getUser === 'function') {
      var u = MC.Platform.getUser();
      if (u && !u.offline) {
        if (typeof MC.Platform.isOnline === 'function' && !MC.Platform.isOnline()) {
          return false;
        }
        return true;
      }
      return false;
    }
    return Boolean(getAuthToken());
  }

  function notifyStatusListeners() {
    syncStatus.signedIn = isSignedIn();
    var snapshot = Object.assign({}, syncStatus);
    for (var i = 0; i < statusListeners.length; i++) {
      try {
        statusListeners[i](snapshot);
      } catch (_) {}
    }
  }

  function apiRequest(path, opts) {
    var fetchFn = getFetchFn();
    if (!fetchFn) {
      return Promise.resolve({ networkError: true, status: 0, error: 'fetch unavailable' });
    }
    var cfg = opts || {};
    var headers = { Accept: 'application/json' };
    if (cfg.body !== undefined) {
      headers['Content-Type'] = 'application/json';
    }
    var token = getAuthToken();
    if (token) {
      headers['Authorization'] = 'Bearer ' + token;
    }
    var url = (config.apiBase || '') + path;
    return fetchFn(url, {
      method: cfg.method || 'GET',
      headers: headers,
      credentials: 'same-origin',
      body: cfg.body !== undefined ? JSON.stringify(cfg.body) : undefined
    }).then(function (resp) {
      var status = resp.status;
      return resp.text().then(function (txt) {
        var json = null;
        try {
          json = txt ? safeJsonParse(txt) : null;
        } catch (_) {
          json = null;
        }
        if (status === 503 || status === 502 || status === 504 || !json || typeof json !== 'object' || Array.isArray(json)) {
          return {
            networkError: true,
            status: status,
            dbAvailable: json && json.dbAvailable === false ? false : undefined,
            error: (json && json.error) || 'Cloud storage unavailable'
          };
        }
        return { networkError: false, status: status, data: json };
      }).catch(function () {
        return {
          networkError: true,
          status: status,
          error: 'Failed to read server response'
        };
      });
    }).catch(function (err) {
      return {
        networkError: true,
        status: 0,
        error: err && err.message ? err.message : 'Network error'
      };
    });
  }

  // ---------------------------------------------------------------------------
  // Merge Logic & Sync State Calculation
  // ---------------------------------------------------------------------------

  function computeSyncState(localMeta, cloudMeta, signedIn) {
    if (!signedIn) return 'local-only';
    if (localMeta && !cloudMeta) return 'local-only';
    if (!localMeta && cloudMeta) return 'cloud-only';
    if (localMeta && cloudMeta) {
      if (localMeta.updatedAt > cloudMeta.updatedAt) return 'local-newer';
      if (cloudMeta.updatedAt > localMeta.updatedAt) return 'cloud-newer';
      return 'synced';
    }
    return 'local-only';
  }

  function mergeWorldLists(localMap, cloudMap, signedIn) {
    var ids = new Set();
    localMap.forEach(function (_v, k) { ids.add(k); });
    if (cloudMap) {
      Object.keys(cloudMap).forEach(function (k) { ids.add(k); });
    }

    var merged = [];
    var syncedCount = 0;
    var pendingCount = 0;

    ids.forEach(function (id) {
      var loc = localMap.get(id) || null;
      var cld = (cloudMap && cloudMap[id]) ? cloudMap[id] : null;
      var state = computeSyncState(loc, cld, signedIn);

      if (state === 'synced') syncedCount++;
      else if (state === 'local-only' || state === 'local-newer') pendingCount++;

      var primary = (loc && cld)
        ? (cld.updatedAt > loc.updatedAt ? cld : loc)
        : (loc || cld);

      merged.push({
        id: id,
        name: primary.name,
        seed: primary.seed,
        worldMode: primary.worldMode || 'default',
        gameMode: primary.gameMode || 'survival',
        dayCount: primary.dayCount || 1,
        playTimeSec: primary.playTimeSec || 0,
        blocksModified: primary.blocksModified || 0,
        thumbnail: primary.thumbnail || (loc && loc.thumbnail) || (cld && cld.thumbnail) || '',
        payloadEncoding: primary.payloadEncoding || 'rle-json',
        updatedAt: Math.max(loc ? loc.updatedAt : 0, cld ? cld.updatedAt : 0),
        createdAt: (loc && loc.createdAt) || (cld && cld.createdAt) || 0,
        syncState: state,
        hasLocal: Boolean(loc),
        hasCloud: Boolean(cld),
        localUpdatedAt: loc ? loc.updatedAt : 0,
        cloudUpdatedAt: cld ? cld.updatedAt : 0
      });
    });

    merged.sort(function (a, b) {
      if (b.updatedAt !== a.updatedAt) return b.updatedAt - a.updatedAt;
      if (b.createdAt !== a.createdAt) return b.createdAt - a.createdAt;
      return a.id < b.id ? -1 : (a.id > b.id ? 1 : 0);
    });

    syncStatus.signedIn = signedIn;
    syncStatus.syncedCount = syncedCount;
    syncStatus.pendingCount = pendingCount;
    notifyStatusListeners();

    return merged;
  }

  function fetchCloudWorldMap() {
    var userId = getCurrentUserId() || '_default';
    return apiRequest('/api/worlds', { method: 'GET' }).then(function (res) {
      if (res.networkError) {
        syncStatus.lastError = res.error || 'Offline';
        notifyStatusListeners();
        return { online: false, unauthorized: false, map: loadCloudCache(userId), error: res.error };
      }
      if (res.status === 401) {
        return { online: true, unauthorized: true, map: {}, error: 'Authentication required' };
      }
      if (!res.data || !res.data.ok) {
        syncStatus.lastError = (res.data && res.data.error) || 'Failed to list cloud worlds';
        notifyStatusListeners();
        return { online: false, unauthorized: false, map: loadCloudCache(userId), error: syncStatus.lastError };
      }
      var list = Array.isArray(res.data.worlds) ? res.data.worlds : [];
      var map = {};
      for (var i = 0; i < list.length; i++) {
        var meta = extractMetadata(list[i]);
        if (meta.id) map[meta.id] = meta;
      }
      saveCloudCache(userId, map);
      syncStatus.lastError = null;
      return { online: true, unauthorized: false, map: map };
    });
  }

  // ---------------------------------------------------------------------------
  // Thumbnail Capture (160x90 JPEG)
  // ---------------------------------------------------------------------------

  function captureThumbnail(canvas, options) {
    if (!canvas) return '';
    var opts = options || {};
    var targetW = clampInt(opts.width, 32, 640, THUMB_WIDTH);
    var targetH = clampInt(opts.height, 18, 360, THUMB_HEIGHT);
    var quality = typeof opts.quality === 'number' && opts.quality > 0 && opts.quality <= 1 ? opts.quality : 0.72;

    try {
      var g = getGlobal();
      var doc = g.document;
      if (!doc || typeof doc.createElement !== 'function') return '';
      var srcW = canvas.width || canvas.clientWidth || 0;
      var srcH = canvas.height || canvas.clientHeight || 0;
      if (srcW <= 0 || srcH <= 0) return '';

      var off = doc.createElement('canvas');
      off.width = targetW;
      off.height = targetH;
      var ctx = off.getContext('2d');
      if (!ctx) return '';

      // Center-crop to preserve 16:9 aspect ratio without distortion
      var srcAspect = srcW / srcH;
      var dstAspect = targetW / targetH;
      var sx = 0, sy = 0, sw = srcW, sh = srcH;
      if (srcAspect > dstAspect) {
        sw = Math.round(srcH * dstAspect);
        sx = Math.round((srcW - sw) / 2);
      } else if (srcAspect < dstAspect) {
        sh = Math.round(srcW / dstAspect);
        sy = Math.round((srcH - sh) / 2);
      }

      ctx.drawImage(canvas, sx, sy, sw, sh, 0, 0, targetW, targetH);
      var dataUri = off.toDataURL('image/jpeg', quality);
      if (utf8ByteLength(dataUri) > MAX_THUMBNAIL_BYTES) {
        dataUri = off.toDataURL('image/jpeg', 0.45);
      }
      return utf8ByteLength(dataUri) <= MAX_THUMBNAIL_BYTES ? dataUri : '';
    } catch (_) {
      return '';
    }
  }

  // ---------------------------------------------------------------------------
  // Public CloudWorlds API
  // ---------------------------------------------------------------------------

  function listWorlds(options) {
    var opts = options || {};
    return importLegacySaves(false).then(function () {
      return localListMetas();
    }).then(function (localMap) {
      var signed = isSignedIn();
      if (!signed || opts.localOnly) {
        return mergeWorldLists(localMap, null, false);
      }
      return fetchCloudWorldMap().then(function (cloudRes) {
        if (cloudRes.unauthorized) {
          return mergeWorldLists(localMap, null, false);
        }
        return mergeWorldLists(localMap, cloudRes.map, true);
      });
    });
  }

  function pushRecordToCloud(record, options) {
    var opts = options || {};
    var userId = getCurrentUserId() || '_default';
    return encodeWorldPayloadAsync(record, { gzip: opts.gzip }).then(function (encoded) {
      if (encoded.encodedBytes > MAX_WORLD_DATA_BYTES) {
        return {
          ok: false,
          status: 413,
          error: 'World payload exceeds 4 MB cloud limit'
        };
      }
      var body = {
        id: record.id,
        name: record.name,
        seed: record.seed,
        world_mode: record.worldMode,
        game_mode: record.gameMode,
        day_count: record.dayCount,
        play_time_sec: record.playTimeSec,
        blocks_modified: encoded.blocksModified,
        thumbnail: record.thumbnail || '',
        payload_encoding: encoded.encoding,
        world_data: encoded.data,
        updated_at: record.updatedAt,
        created_at: record.createdAt
      };
      var usePut = Boolean(opts.usePut);
      if (usePut) {
        if (opts.expectedUpdatedAt) body.expected_updated_at = opts.expectedUpdatedAt;
        if (opts.force) body.force = true;
      }
      var endpoint = usePut ? ('/api/worlds/' + encodeURIComponent(record.id)) : '/api/worlds';
      var method = usePut ? 'PUT' : 'POST';

      return apiRequest(endpoint, { method: method, body: body }).then(function (res) {
        if (res.networkError) {
          syncStatus.lastError = res.error || 'Offline';
          notifyStatusListeners();
          return { ok: false, offline: true, status: res.status, error: res.error };
        }
        if (res.status === 409 && res.data && res.data.conflict) {
          var srvMeta = res.data.serverWorld ? extractMetadata(res.data.serverWorld) : null;
          if (srvMeta && srvMeta.id) {
            var conflictCache = loadCloudCache(userId);
            conflictCache[srvMeta.id] = srvMeta;
            saveCloudCache(userId, conflictCache);
          }
          return {
            ok: false,
            conflict: true,
            status: 409,
            serverWorld: srvMeta,
            error: res.data.error || 'Conflict'
          };
        }
        if (!res.data || !res.data.ok) {
          syncStatus.lastError = (res.data && res.data.error) || 'Cloud save failed';
          notifyStatusListeners();
          return {
            ok: false,
            status: res.status,
            code: res.data && res.data.code,
            error: syncStatus.lastError
          };
        }

        var savedMeta = extractMetadata(res.data.world || record);
        var cache = loadCloudCache(userId);
        cache[savedMeta.id] = savedMeta;
        saveCloudCache(userId, cache);

        syncStatus.lastSyncedAt = res.data.syncedAt || Date.now();
        syncStatus.lastError = null;
        notifyStatusListeners();

        return {
          ok: true,
          status: res.status,
          world: savedMeta,
          syncedAt: syncStatus.lastSyncedAt
        };
      });
    });
  }

  function saveWorldSync(worldRecord, options) {
    var opts = options || {};
    var input = safeClone(worldRecord) || {};
    if (!input.thumbnail && opts.canvas) {
      input.thumbnail = captureThumbnail(opts.canvas);
    }
    var incomingId = sanitizeWorldId(input.id);
    var prevMem = incomingId && memoryWorlds.has(incomingId) ? memoryWorlds.get(incomingId) : null;
    var prevLs = incomingId ? lsGetWorld(incomingId) : null;
    var existing = pickNewerRecord(prevMem ? safeClone(prevMem) : null, prevLs);
    var normalized = normalizeFullWorldRecord(input, existing, {
      preserveTimestamp: Boolean(opts.preserveTimestamp),
      useProvidedUpdatedAt: opts.useProvidedUpdatedAt !== false
    });
    memoryWorlds.set(normalized.id, safeClone(normalized));
    lsPutWorld(normalized);
    normalized.syncState = isSignedIn() ? 'local-newer' : 'local-only';
    return normalized;
  }

  function saveWorld(worldRecord, options) {
    var opts = options || {};
    var input = safeClone(worldRecord) || {};

    if (!input.thumbnail && opts.canvas) {
      input.thumbnail = captureThumbnail(opts.canvas);
    }

    var incomingId = sanitizeWorldId(input.id);
    var queueKey = incomingId || '__create__';

    return enqueueWorldWrite(queueKey, function () {
      return (incomingId ? localGetRecord(incomingId) : Promise.resolve(null)).then(function (existing) {
        var normalized = normalizeFullWorldRecord(input, existing, {
          preserveTimestamp: Boolean(opts.preserveTimestamp),
          useProvidedUpdatedAt: opts.useProvidedUpdatedAt !== false
        });

        // Always save locally immediately (instant, offline-safe)
        return localPutRecord(normalized).then(function (savedLocal) {
          var signed = isSignedIn();
          if (!signed || opts.localOnly) {
            savedLocal.syncState = 'local-only';
            return savedLocal;
          }

          var syncTask = pushRecordToCloud(savedLocal, opts).then(function (cloudRes) {
            if (cloudRes.ok) {
              savedLocal.syncState = 'synced';
              savedLocal.syncedAt = cloudRes.syncedAt;
            } else {
              var userId = getCurrentUserId() || '_default';
              var cached = loadCloudCache(userId)[savedLocal.id];
              savedLocal.syncState = cached ? 'local-newer' : 'local-only';
              savedLocal.cloudError = cloudRes.error || 'Sync pending';
            }
            return savedLocal;
          }).catch(function (err) {
            savedLocal.syncState = 'local-only';
            savedLocal.cloudError = err && err.message ? err.message : 'Sync failed';
            return savedLocal;
          });

          if (opts.background) {
            savedLocal.syncState = 'local-newer';
            savedLocal.cloudSyncPromise = syncTask;
            return savedLocal;
          }
          return syncTask;
        });
      });
    });
  }

  function fetchCloudWorldFull(worldId) {
    var userId = getCurrentUserId() || '_default';
    return apiRequest('/api/worlds/' + encodeURIComponent(worldId), { method: 'GET' }).then(function (res) {
      if (res.networkError || !res.data || !res.data.ok || !res.data.world) {
        return {
          ok: false,
          status: res.status,
          offline: Boolean(res.networkError),
          error: (res.data && res.data.error) || res.error || 'Failed to download world'
        };
      }
      var w = res.data.world;
      return decodeWorldPayloadAsync(w.worldData, w.payloadEncoding).then(function (decoded) {
        if (!decoded || typeof decoded !== 'object') {
          return { ok: false, status: res.status, error: 'Corrupt cloud world payload' };
        }
        var merged = Object.assign({}, decoded, {
          id: w.id,
          name: w.name,
          seed: w.seed,
          worldMode: w.worldMode,
          gameMode: w.gameMode,
          dayCount: w.dayCount,
          playTimeSec: w.playTimeSec,
          blocksModified: w.blocksModified,
          thumbnail: w.thumbnail || '',
          payloadEncoding: w.payloadEncoding || 'rle-json',
          updatedAt: w.updatedAt,
          createdAt: w.createdAt
        });
        var normalized = normalizeFullWorldRecord(merged, null, { preserveTimestamp: true });
        return localPutRecord(normalized).then(function (cachedLocal) {
          var cache = loadCloudCache(userId);
          cache[w.id] = extractMetadata(w);
          saveCloudCache(userId, cache);
          cachedLocal.syncState = 'synced';
          return { ok: true, world: cachedLocal };
        });
      }).catch(function (err) {
        return {
          ok: false,
          status: res.status,
          error: (err && err.message) ? err.message : 'Failed to decode cloud world payload'
        };
      });
    });
  }

  function loadWorld(worldId, options) {
    var id = sanitizeWorldId(worldId);
    if (!id) return Promise.resolve(null);
    var opts = options || {};

    return importLegacySaves(false).then(function () {
      return localGetRecord(id);
    }).then(function (localRec) {
      var signed = isSignedIn();
      if (!signed || opts.localOnly) {
        if (!localRec) return null;
        localRec.syncState = 'local-only';
        return localRec;
      }

      var userId = getCurrentUserId() || '_default';
      var cachedCloud = loadCloudCache(userId)[id] || null;

      // Determine whether to check cloud for newer copy
      var shouldCheckCloud = Boolean(opts.preferCloud) || !localRec || (cachedCloud && cachedCloud.updatedAt > localRec.updatedAt);

      var checkPromise = shouldCheckCloud
        ? Promise.resolve(true)
        : fetchCloudWorldMap().then(function (cm) {
            if (!cm.online || cm.unauthorized) return false;
            var latestCloud = cm.map[id] || null;
            return Boolean(latestCloud && latestCloud.updatedAt > localRec.updatedAt);
          });

      return checkPromise.then(function (needDownload) {
        if (!needDownload && localRec) {
          var cld = loadCloudCache(userId)[id] || null;
          localRec.syncState = computeSyncState(extractMetadata(localRec), cld, true);
          return localRec;
        }
        return fetchCloudWorldFull(id).then(function (dl) {
          if (dl.ok && dl.world) {
            return dl.world;
          }
          // Offline or error fallback: return local copy if available
          if (localRec) {
            localRec.syncState = 'local-only';
            return localRec;
          }
          return null;
        });
      });
    });
  }

  function deleteWorld(worldId, options) {
    var id = sanitizeWorldId(worldId);
    if (!id) return Promise.resolve({ ok: false, error: 'Invalid worldId' });
    var opts = options || {};
    var shouldDeleteCloud = opts.deleteCloud !== undefined ? Boolean(opts.deleteCloud) : true;
    var userId = getCurrentUserId() || '_default';

    return enqueueWorldWrite(id, function () {
      return localDeleteRecord(id).then(function () {
        var cache = loadCloudCache(userId);
        if (Object.prototype.hasOwnProperty.call(cache, id)) {
          delete cache[id];
          saveCloudCache(userId, cache);
        }

        if (!shouldDeleteCloud || !isSignedIn()) {
          return { ok: true, id: id, deletedLocal: true, deletedCloud: false };
        }

        return apiRequest('/api/worlds/' + encodeURIComponent(id), { method: 'DELETE' }).then(function (res) {
          if (res.networkError) {
            syncStatus.lastError = res.error || 'Offline';
            notifyStatusListeners();
            return { ok: true, id: id, deletedLocal: true, deletedCloud: false, offline: true };
          }
          var deletedCloud = Boolean((res.data && res.data.ok) || res.status === 404);
          return { ok: true, id: id, deletedLocal: true, deletedCloud: deletedCloud };
        });
      });
    });
  }

  function importWorldJSON(jsonString, options) {
    var parsed;
    if (typeof jsonString === 'string') {
      parsed = safeJsonParse(jsonString);
      if (!parsed) return Promise.reject(new Error('Invalid world JSON: parse failed'));
    } else if (jsonString && typeof jsonString === 'object' && !Array.isArray(jsonString)) {
      parsed = safeClone(jsonString);
    } else {
      return Promise.reject(new Error('Invalid world JSON: expected a JSON string'));
    }
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      return Promise.reject(new Error('Invalid world data: root value must be an object'));
    }
    if (parsed.format !== undefined && parsed.format !== 'open-minecraft-world' && parsed.format !== 'openvoxel-world') {
      return Promise.reject(new Error('Invalid world data: unsupported format'));
    }
    if (parsed.seed === undefined && !(typeof parsed.name === 'string' && parsed.name.trim().length > 0)) {
      return Promise.reject(new Error('Invalid world data: missing required world fields'));
    }
    delete parsed.format;
    delete parsed.schemaVersion;
    delete parsed.exportedAt;
    var incomingId = sanitizeWorldId(parsed.id);
    return (incomingId ? localGetRecord(incomingId) : Promise.resolve(null)).then(function (existing) {
      if (!incomingId || existing) {
        parsed.id = generateWorldId();
      } else {
        parsed.id = incomingId;
      }
      return saveWorld(parsed, options);
    });
  }

  function getLastStorageError() {
    return lastStorageError ? Object.assign({}, lastStorageError) : null;
  }

  function renameWorld(worldId, newName) {
    var id = sanitizeWorldId(worldId);
    var cleaned = normalizeName(newName, '');
    if (!id || !cleaned) return Promise.resolve({ ok: false, error: 'Invalid world id or name' });

    return localGetRecord(id).then(function (localRec) {
      var now = Date.now();
      var updateLocalPromise = Promise.resolve(null);
      if (localRec) {
        localRec.name = cleaned;
        localRec.updatedAt = Math.max(now, (localRec.updatedAt || 0) + 1);
        updateLocalPromise = localPutRecord(localRec);
      }
      return updateLocalPromise.then(function (savedLocal) {
        if (!isSignedIn()) {
          return { ok: true, id: id, name: cleaned, local: savedLocal, synced: false };
        }
        var updatedAt = savedLocal ? savedLocal.updatedAt : now;
        return apiRequest('/api/worlds/' + encodeURIComponent(id), {
          method: 'PUT',
          body: { name: cleaned, updated_at: updatedAt, force: true }
        }).then(function (res) {
          if (!res.networkError && res.data && res.data.ok && res.data.world) {
            var userId = getCurrentUserId() || '_default';
            var cache = loadCloudCache(userId);
            cache[id] = extractMetadata(res.data.world);
            saveCloudCache(userId, cache);
            return { ok: true, id: id, name: cleaned, world: cache[id], synced: true };
          }
          return { ok: true, id: id, name: cleaned, local: savedLocal, synced: false };
        });
      });
    });
  }

  function createWorld(options) {
    var opts = (options && typeof options === 'object') ? options : {};
    var now = Date.now();
    var rec = {
      version: 4,
      id: sanitizeWorldId(opts.id) || generateWorldId(),
      name: normalizeName(opts.name, 'New World'),
      seed: normalizeSeed(opts.seed),
      worldMode: normalizeMode(opts.worldMode !== undefined ? opts.worldMode : opts.world_mode, 'default'),
      gameMode: normalizeMode(opts.gameMode !== undefined ? opts.gameMode : opts.game_mode, 'survival'),
      dayTime: 0.12,
      dayCount: 1,
      playTimeSec: 0,
      weather: 'clear',
      dimension: 'overworld',
      player: null,
      inventory: null,
      modifications: null,
      enderChest: new Array(27).fill(null),
      advancements: { unlocked: {} },
      thumbnail: typeof opts.thumbnail === 'string' ? opts.thumbnail : '',
      createdAt: now,
      updatedAt: now
    };
    return saveWorld(rec, opts);
  }

  function syncAllLocalToCloud(options) {
    var opts = options || {};
    if (!isSignedIn()) {
      return Promise.resolve({
        ok: false,
        reason: 'not_signed_in',
        uploaded: [],
        updated: [],
        cloudOnly: [],
        cloudNewer: [],
        conflicts: [],
        errors: []
      });
    }
    if (activeSyncPromise) return activeSyncPromise;

    syncStatus.syncing = true;
    syncStatus.lastError = null;
    notifyStatusListeners();

    activeSyncPromise = importLegacySaves(false).then(function () {
      return Promise.all([localListMetas(), fetchCloudWorldMap()]);
    }).then(function (pair) {
      var localMap = pair[0];
      var cloudRes = pair[1];
      if (!cloudRes.online || cloudRes.unauthorized) {
        return {
          ok: false,
          reason: cloudRes.unauthorized ? 'unauthorized' : 'offline',
          error: cloudRes.error || 'Cloud unavailable',
          uploaded: [],
          updated: [],
          cloudOnly: [],
          cloudNewer: [],
          conflicts: [],
          errors: []
        };
      }

      var merged = mergeWorldLists(localMap, cloudRes.map, true);
      var uploaded = [];
      var updated = [];
      var cloudOnly = [];
      var cloudNewer = [];
      var conflicts = [];
      var errors = [];

      var chain = Promise.resolve();
      for (var i = 0; i < merged.length; i++) {
        (function (entry) {
          if (entry.syncState === 'local-only') {
            chain = chain.then(function () {
              return localGetRecord(entry.id).then(function (rec) {
                if (!rec) return;
                return pushRecordToCloud(rec, { usePut: false, gzip: opts.gzip }).then(function (r) {
                  if (r.ok) uploaded.push(entry.id);
                  else errors.push({ id: entry.id, error: r.error, code: r.code });
                });
              });
            });
          } else if (entry.syncState === 'local-newer') {
            chain = chain.then(function () {
              return localGetRecord(entry.id).then(function (rec) {
                if (!rec) return;
                return pushRecordToCloud(rec, {
                  usePut: true,
                  expectedUpdatedAt: entry.cloudUpdatedAt,
                  gzip: opts.gzip
                }).then(function (r) {
                  if (r.ok) updated.push(entry.id);
                  else if (r.conflict) conflicts.push({ id: entry.id, serverWorld: r.serverWorld });
                  else errors.push({ id: entry.id, error: r.error, code: r.code });
                });
              });
            });
          } else if (entry.syncState === 'cloud-only') {
            cloudOnly.push(entry.id);
            if (opts.downloadCloudOnly) {
              chain = chain.then(function () {
                return fetchCloudWorldFull(entry.id);
              });
            }
          } else if (entry.syncState === 'cloud-newer') {
            // Never clobber newer cloud edits with stale local copy
            cloudNewer.push(entry.id);
            if (opts.pullNewer) {
              chain = chain.then(function () {
                return fetchCloudWorldFull(entry.id);
              });
            }
          }
        })(merged[i]);
      }

      return chain.then(function () {
        return localListMetas().then(function (freshLocal) {
          var userId = getCurrentUserId() || '_default';
          var freshCloud = loadCloudCache(userId);
          mergeWorldLists(freshLocal, freshCloud, true);
          var now = Date.now();
          syncStatus.lastSyncedAt = now;
          syncStatus.lastError = errors.length > 0 ? errors[0].error : null;
          return {
            ok: true,
            uploaded: uploaded,
            updated: updated,
            syncedCount: uploaded.length + updated.length,
            cloudOnly: cloudOnly,
            cloudNewer: cloudNewer,
            conflicts: conflicts,
            errors: errors,
            syncedAt: now
          };
        });
      });
    }).catch(function (err) {
      syncStatus.lastError = err && err.message ? err.message : 'Sync failed';
      return {
        ok: false,
        error: syncStatus.lastError,
        uploaded: [],
        updated: [],
        cloudOnly: [],
        cloudNewer: [],
        conflicts: [],
        errors: [{ error: syncStatus.lastError }]
      };
    }).finally(function () {
      syncStatus.syncing = false;
      activeSyncPromise = null;
      notifyStatusListeners();
    });

    return activeSyncPromise;
  }

  function getSyncStatus() {
    syncStatus.signedIn = isSignedIn();
    return {
      signedIn: syncStatus.signedIn,
      syncing: syncStatus.syncing,
      syncedCount: syncStatus.syncedCount,
      pendingCount: syncStatus.pendingCount,
      lastSyncedAt: syncStatus.lastSyncedAt,
      lastError: syncStatus.lastError
    };
  }

  function onStatusChange(cb) {
    if (typeof cb !== 'function') return function () {};
    statusListeners.push(cb);
    return function () {
      var idx = statusListeners.indexOf(cb);
      if (idx !== -1) statusListeners.splice(idx, 1);
    };
  }

  function configure(opts) {
    var cfg = opts || {};
    if (typeof cfg.apiBase === 'string') config.apiBase = cfg.apiBase.replace(/\/+$/, '');
    if (cfg.fetch !== undefined) config.fetchFn = cfg.fetch;
    if (cfg.getAuthToken !== undefined) config.getAuthToken = cfg.getAuthToken;
    if (cfg.isSignedIn !== undefined) config.isSignedIn = cfg.isSignedIn;
    if (cfg.getUserId !== undefined) config.getUserId = cfg.getUserId;
    if (cfg.preferGzip !== undefined) config.preferGzip = Boolean(cfg.preferGzip);
    notifyStatusListeners();
  }

  function bindPlatform(platform) {
    var plat = platform || MC.Platform;
    if (!plat || typeof plat.onAuthChange !== 'function') return false;
    if (typeof platformUnsub === 'function') {
      try { platformUnsub(); } catch (_) {}
      platformUnsub = null;
    }
    platformUnsub = plat.onAuthChange(function (user, info) {
      var online = !info || info.online !== false;
      if (user && !user.offline && online) {
        if (lastAutoSyncedUserId !== user.id) {
          lastAutoSyncedUserId = user.id;
          syncAllLocalToCloud();
        }
      } else {
        lastAutoSyncedUserId = null;
        notifyStatusListeners();
      }
    });
    return true;
  }

  // Automatically bind to MC.Platform if already loaded
  if (MC.Platform && typeof MC.Platform.onAuthChange === 'function') {
    bindPlatform(MC.Platform);
  }

  MC.CloudWorlds = {
    DB_NAME: IDB_NAME,
    MAX_WORLD_DATA_BYTES: MAX_WORLD_DATA_BYTES,
    MAX_THUMBNAIL_BYTES: MAX_THUMBNAIL_BYTES,
    configure: configure,
    bindPlatform: bindPlatform,
    importLegacySaves: importLegacySaves,
    encodeWorldPayload: encodeWorldPayload,
    decodeWorldPayload: decodeWorldPayload,
    encodeWorldPayloadAsync: encodeWorldPayloadAsync,
    decodeWorldPayloadAsync: decodeWorldPayloadAsync,
    countModifiedBlocks: countModifiedBlocks,
    captureThumbnail: captureThumbnail,
    listWorlds: listWorlds,
    createWorld: createWorld,
    saveWorld: saveWorld,
    saveWorldSync: saveWorldSync,
    loadWorld: loadWorld,
    deleteWorld: deleteWorld,
    renameWorld: renameWorld,
    importWorldJSON: importWorldJSON,
    getLastStorageError: getLastStorageError,
    flushPendingWrites: flushPendingWrites,
    syncAllLocalToCloud: syncAllLocalToCloud,
    getSyncStatus: getSyncStatus,
    onStatusChange: onStatusChange,
    getBackendName: function () { return activeBackend || 'uninitialized'; }
  };
})(typeof window !== 'undefined' ? (window.MC = window.MC || {}) : (globalThis.MC = globalThis.MC || {}));
