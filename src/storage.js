(function(MC) {
  'use strict';

  const DB_NAME = 'open-minecraft-db';
  const DB_VERSION = 1;
  const STORE_NAME = 'worlds';
  const IDB_OPEN_TIMEOUT_MS = 2500;

  const LS_PREFIX = 'open-minecraft:';
  const LS_INDEX_KEY = LS_PREFIX + 'worlds-index';
  const LS_WORLD_PREFIX = LS_PREFIX + 'world:';
  const LS_BACKUP_PREFIX = LS_PREFIX + 'backup:';
  const LS_SETTINGS_KEY = LS_PREFIX + 'settings';

  const EXPORT_FORMAT = 'open-minecraft-world';
  const ALT_EXPORT_FORMAT = 'openvoxel-world';
  const SCHEMA_VERSION = 4;
  const VALID_GAMEMODES = { survival: true, creative: true };
  const VALID_WEATHERS = { clear: true, rain: true, snow: true, thunder: true, storm: true };
  const VALID_DIMENSIONS = { overworld: true, nether: true, end: true };
  const VALID_SKINS = { steve: true, alex: true, knight: true, explorer: true };
  const UNSAFE_KEYS = { __proto__: true, constructor: true, prototype: true };

  const DEFAULT_SETTINGS = Object.freeze({
    renderDist: 5,
    fovDeg: 75,
    sensitivity: 0.0022,
    masterVolume: 0.75,
    sfxVolume: 0.85,
    musicVolume: 0.55,
    musicEnabled: true,
    clouds: true,
    smoothLighting: true,
    particles: true,
    viewBobbing: true,
    playerSkin: 'steve'
  });

  // In-memory mirrors / fallbacks ensure operations never fail or throw
  const memoryWorlds = new Map();
  let memorySettings = null;
  const worldWriteQueues = new Map();
  let lastStorageError = null;

  // Backend state: null (uninitialized) | 'indexeddb' | 'localStorage' | 'memory'
  let activeBackend = null;
  let dbInstance = null;
  let initPromise = null;

  function clampNumber(val, min, max, fallback) {
    if (typeof val !== 'number' || !Number.isFinite(val)) return fallback;
    if (val < min) return min;
    if (val > max) return max;
    return val;
  }

  function sanitizeSensitivity(val) {
    const n = Number(val);
    if (!Number.isFinite(n) || n <= 0) return DEFAULT_SETTINGS.sensitivity;
    // Support legacy multiplier sensitivity (0.2..5.0) alongside direct radians/px (0.0005..0.01)
    const rad = n > 0.05 ? n * 0.0022 : n;
    return clampNumber(rad, 0.0005, 0.01, DEFAULT_SETTINGS.sensitivity);
  }

  function sanitizeSkin(val) {
    if (typeof val === 'string') {
      const lower = val.trim().toLowerCase();
      if (VALID_SKINS[lower]) return lower;
    }
    return DEFAULT_SETTINGS.playerSkin;
  }

  function sanitizeSettings(input) {
    const src = (input && typeof input === 'object') ? input : {};
    const fovInput = src.fovDeg !== undefined ? src.fovDeg : src.fov;
    const musicInput = src.musicEnabled !== undefined ? src.musicEnabled : src.music;
    return {
      renderDist: Math.round(clampNumber(Number(src.renderDist), 2, 16, DEFAULT_SETTINGS.renderDist)),
      fovDeg: Math.round(clampNumber(Number(fovInput), 50, 110, DEFAULT_SETTINGS.fovDeg)),
      sensitivity: sanitizeSensitivity(src.sensitivity),
      masterVolume: clampNumber(Number(src.masterVolume), 0, 1, DEFAULT_SETTINGS.masterVolume),
      sfxVolume: clampNumber(Number(src.sfxVolume), 0, 1, DEFAULT_SETTINGS.sfxVolume),
      musicVolume: clampNumber(Number(src.musicVolume), 0, 1, DEFAULT_SETTINGS.musicVolume),
      musicEnabled: typeof musicInput === 'boolean' ? musicInput : DEFAULT_SETTINGS.musicEnabled,
      clouds: typeof src.clouds === 'boolean' ? src.clouds : DEFAULT_SETTINGS.clouds,
      smoothLighting: typeof src.smoothLighting === 'boolean' ? src.smoothLighting : DEFAULT_SETTINGS.smoothLighting,
      particles: typeof src.particles === 'boolean' ? src.particles : DEFAULT_SETTINGS.particles,
      viewBobbing: typeof src.viewBobbing === 'boolean' ? src.viewBobbing : DEFAULT_SETTINGS.viewBobbing,
      playerSkin: sanitizeSkin(src.playerSkin)
    };
  }

  function hashStringSeed(str) {
    let h = 2166136261 >>> 0;
    for (let i = 0; i < str.length; i++) {
      h ^= str.charCodeAt(i);
      h = Math.imul(h, 16777619) >>> 0;
    }
    return (h & 0x7fffffff) || 1;
  }

  function normalizeSeed(seed) {
    if (typeof seed === 'number' && Number.isFinite(seed)) {
      if (MC.Noise && typeof MC.Noise.normalizeSeed === 'function') {
        return MC.Noise.normalizeSeed(seed);
      }
      return seed | 0;
    }
    if (typeof seed === 'string') {
      const trimmed = seed.trim();
      if (trimmed.length === 0) {
        return Math.floor(Math.random() * 2147483647) + 1;
      }
      if (MC.Noise && typeof MC.Noise.normalizeSeed === 'function') {
        return MC.Noise.normalizeSeed(trimmed);
      }
      if (MC.Noise && typeof MC.Noise.stringToSeed === 'function') {
        return MC.Noise.stringToSeed(trimmed);
      }
      if (/^-?\d+$/.test(trimmed)) {
        const parsed = Number(trimmed);
        if (Number.isFinite(parsed)) return parsed | 0;
      }
      return hashStringSeed(trimmed);
    }
    return Math.floor(Math.random() * 2147483647) + 1;
  }

  function normalizeName(name) {
    if (typeof name !== 'string') return 'New World';
    const cleaned = name.trim().slice(0, 64);
    return cleaned.length > 0 ? cleaned : 'New World';
  }

  function normalizeGameMode(mode) {
    if (typeof mode === 'string') {
      const lower = mode.trim().toLowerCase();
      if (VALID_GAMEMODES[lower]) return lower;
    }
    return 'survival';
  }

  function normalizeWeather(weather) {
    if (typeof weather === 'string') {
      const lower = weather.trim().toLowerCase();
      if (VALID_WEATHERS[lower]) return lower;
    }
    return 'clear';
  }

  function normalizeDimension(dim) {
    if (typeof dim === 'string') {
      const lower = dim.trim().toLowerCase();
      if (VALID_DIMENSIONS[lower]) return lower;
    }
    return 'overworld';
  }

  function generateWorldId() {
    const ts = Date.now().toString(36);
    const rand = Math.random().toString(36).slice(2, 8);
    return 'world_' + ts + '_' + rand;
  }

  function safeJsonParse(raw) {
    if (typeof raw !== 'string') return null;
    try {
      return JSON.parse(raw, function(k, v) {
        if (UNSAFE_KEYS[k]) return undefined;
        return v;
      });
    } catch (_err) {
      return null;
    }
  }

  function safeClone(value) {
    if (value === null || value === undefined) return value;
    try {
      const json = JSON.stringify(value, function(k, v) {
        if (UNSAFE_KEYS[k]) return undefined;
        if (ArrayBuffer.isView(v)) {
          return Array.from(v);
        }
        if (typeof v === 'number' && !Number.isFinite(v)) {
          return 0;
        }
        return v;
      });
      if (json === undefined) return null;
      return JSON.parse(json, function(k, v) {
        if (UNSAFE_KEYS[k]) return undefined;
        return v;
      });
    } catch (_err) {
      return null;
    }
  }

  function isQuotaError(err) {
    if (!err) return false;
    const name = String(err.name || '');
    const code = err.code;
    const msg = String(err.message || '').toLowerCase();
    return name === 'QuotaExceededError' ||
      name === 'NS_ERROR_DOM_QUOTA_REACHED' ||
      code === 22 ||
      code === 1014 ||
      msg.indexOf('quota') !== -1 ||
      msg.indexOf('storage full') !== -1;
  }

  function toMetadata(record) {
    return {
      id: String(record.id),
      name: normalizeName(record.name),
      seed: normalizeSeed(record.seed),
      gameMode: normalizeGameMode(record.gameMode),
      updatedAt: typeof record.updatedAt === 'number' && Number.isFinite(record.updatedAt) ? record.updatedAt : 0,
      createdAt: typeof record.createdAt === 'number' && Number.isFinite(record.createdAt) ? record.createdAt : 0
    };
  }

  function sortWorldMetadata(list) {
    return list.sort(function(a, b) {
      if (b.updatedAt !== a.updatedAt) return b.updatedAt - a.updatedAt;
      if (b.createdAt !== a.createdAt) return b.createdAt - a.createdAt;
      return a.id < b.id ? -1 : (a.id > b.id ? 1 : 0);
    });
  }

  function sanitizeEnderChest(arr) {
    const out = new Array(27).fill(null);
    if (!Array.isArray(arr)) return out;
    const len = Math.min(27, arr.length);
    for (let i = 0; i < len; i++) {
      const slot = arr[i];
      if (slot && typeof slot === 'object' && slot.id) {
        out[i] = safeClone(slot);
      }
    }
    return out;
  }

  function expandRecordFromStorage(rec) {
    if (!rec || typeof rec !== 'object' || Array.isArray(rec)) return null;
    const out = safeClone(rec);
    if (!out || typeof out !== 'object' || Array.isArray(out)) return null;
    if (out.__mirrorWorldState) {
      delete out.__mirrorWorldState;
      if (!out.worldState && out.modifications && typeof out.modifications === 'object') {
        out.worldState = safeClone(out.modifications);
      }
    }
    return out;
  }

  function compactRecordForStorage(record) {
    const out = safeClone(record);
    if (!out || typeof out !== 'object') return record;
    try {
      if (out.worldState && out.modifications &&
          typeof out.worldState === 'object' && typeof out.modifications === 'object') {
        if (JSON.stringify(out.worldState) === JSON.stringify(out.modifications)) {
          delete out.worldState;
          out.__mirrorWorldState = true;
        }
      }
    } catch (_err) {
      // Keep full record if comparison fails
    }
    return out;
  }

  function syncPlayerAndInventory(out) {
    if (out.player && typeof out.player === 'object' && !Array.isArray(out.player)) {
      if (out.player.inventory && (!out.inventory || typeof out.inventory !== 'object')) {
        out.inventory = safeClone(out.player.inventory);
      } else if ((!out.player.inventory || typeof out.player.inventory !== 'object') && out.inventory && typeof out.inventory === 'object') {
        out.player.inventory = safeClone(out.inventory);
      }
      if (!out.player.gameMode && out.gameMode) {
        out.player.gameMode = normalizeGameMode(out.gameMode);
      }
    }
  }

  function normalizeLoadedRecord(rec) {
    const out = expandRecordFromStorage(rec);
    if (!out || typeof out !== 'object' || Array.isArray(out)) return null;
    if (typeof out.id !== 'string' || out.id.trim().length === 0) return null;
    out.id = out.id.trim();
    out.name = normalizeName(out.name);
    out.seed = normalizeSeed(out.seed);
    out.gameMode = normalizeGameMode(out.gameMode);
    const dimSource = out.dimension !== undefined
      ? out.dimension
      : (out.worldState && out.worldState.dimension !== undefined
        ? out.worldState.dimension
        : (out.modifications && out.modifications.dimension));
    out.dimension = normalizeDimension(dimSource);
    out.dayTime = (typeof out.dayTime === 'number' && Number.isFinite(out.dayTime))
      ? ((out.dayTime >= 0 && out.dayTime < 1) ? out.dayTime : (((out.dayTime % 1) + 1) % 1))
      : 0.12;
    out.weather = normalizeWeather(out.weather);
    if (typeof out.dayCount === 'number' && Number.isFinite(out.dayCount)) {
      out.dayCount = Math.max(0, Math.floor(out.dayCount));
    }
    if (typeof out.playTimeSec === 'number' && Number.isFinite(out.playTimeSec)) {
      out.playTimeSec = Math.max(0, Math.floor(out.playTimeSec));
    }
    if (out.player !== null && out.player !== undefined && (typeof out.player !== 'object' || Array.isArray(out.player))) {
      out.player = null;
    } else if (out.player && typeof out.player === 'object') {
      if (out.player.x !== undefined && (out.player.x === null || typeof out.player.x !== 'number' || !Number.isFinite(out.player.x))) delete out.player.x;
      if (out.player.y !== undefined && (out.player.y === null || typeof out.player.y !== 'number' || !Number.isFinite(out.player.y))) delete out.player.y;
      if (out.player.z !== undefined && (out.player.z === null || typeof out.player.z !== 'number' || !Number.isFinite(out.player.z))) delete out.player.z;
      if (out.player.health !== undefined && (out.player.health === null || typeof out.player.health !== 'number' || !Number.isFinite(out.player.health) || out.player.health < 0)) out.player.health = 20;
      if (out.player.hunger !== undefined && (out.player.hunger === null || typeof out.player.hunger !== 'number' || !Number.isFinite(out.player.hunger) || out.player.hunger < 0)) out.player.hunger = 20;
      if (out.player.air !== undefined && (out.player.air === null || typeof out.player.air !== 'number' || !Number.isFinite(out.player.air) || out.player.air < 0)) out.player.air = 300;
    }
    if (out.inventory !== null && out.inventory !== undefined && typeof out.inventory !== 'object') {
      out.inventory = null;
    }
    if (out.modifications !== null && out.modifications !== undefined && typeof out.modifications !== 'object') {
      out.modifications = null;
    }
    if (out.worldState !== null && out.worldState !== undefined && typeof out.worldState !== 'object') {
      out.worldState = null;
    }
    syncPlayerAndInventory(out);

    if (Array.isArray(out.enderChest)) {
      out.enderChest = sanitizeEnderChest(out.enderChest);
    } else if (out.worldState && Array.isArray(out.worldState.enderChest)) {
      out.enderChest = sanitizeEnderChest(out.worldState.enderChest);
    } else if (out.modifications && Array.isArray(out.modifications.enderChest)) {
      out.enderChest = sanitizeEnderChest(out.modifications.enderChest);
    } else {
      out.enderChest = new Array(27).fill(null);
    }
    if (!out.advancements || typeof out.advancements !== 'object' || Array.isArray(out.advancements)) {
      out.advancements = { unlocked: {} };
    }
    out.updatedAt = (typeof out.updatedAt === 'number' && Number.isFinite(out.updatedAt)) ? out.updatedAt : 0;
    out.createdAt = (typeof out.createdAt === 'number' && Number.isFinite(out.createdAt)) ? out.createdAt : out.updatedAt;
    return out;
  }

  function buildWorldRecord(input, existing) {
    const now = Date.now();
    const src = (input && typeof input === 'object' && !Array.isArray(input)) ? input : {};
    const prev = (existing && typeof existing === 'object' && !Array.isArray(existing)) ? existing : null;

    const id = (typeof src.id === 'string' && src.id.trim().length > 0)
      ? src.id.trim()
      : (prev && prev.id ? prev.id : generateWorldId());

    const createdAt = (typeof src.createdAt === 'number' && Number.isFinite(src.createdAt))
      ? src.createdAt
      : (prev && typeof prev.createdAt === 'number' && Number.isFinite(prev.createdAt) ? prev.createdAt : now);

    const dayTime = (typeof src.dayTime === 'number' && Number.isFinite(src.dayTime))
      ? ((src.dayTime >= 0 && src.dayTime < 1) ? src.dayTime : (((src.dayTime % 1) + 1) % 1))
      : (prev && typeof prev.dayTime === 'number' && Number.isFinite(prev.dayTime) ? prev.dayTime : 0.12);

    const record = {};
    // Preserve previous extra fields first so partial updates never silently drop state
    if (prev) {
      const prevKeys = Object.keys(prev);
      for (let i = 0; i < prevKeys.length; i++) {
        const pk = prevKeys[i];
        if (UNSAFE_KEYS[pk] || pk === 'format' || pk === 'schemaVersion' || pk === 'exportedAt' || pk === '__mirrorWorldState') continue;
        const pv = prev[pk];
        if (typeof pv !== 'function' && pv !== undefined) {
          record[pk] = safeClone(pv);
        }
      }
    }
    // Overlay incoming serializable fields from worldState
    const keys = Object.keys(src);
    for (let i = 0; i < keys.length; i++) {
      const k = keys[i];
      if (UNSAFE_KEYS[k] || k === 'format' || k === 'schemaVersion' || k === 'exportedAt' || k === '__mirrorWorldState') continue;
      const v = src[k];
      if (typeof v !== 'function' && v !== undefined) {
        record[k] = safeClone(v);
      }
    }

    record.version = SCHEMA_VERSION;
    record.id = id;
    record.name = normalizeName(src.name !== undefined ? src.name : (prev ? prev.name : 'New World'));
    record.seed = normalizeSeed(src.seed !== undefined ? src.seed : (prev ? prev.seed : undefined));
    record.gameMode = normalizeGameMode(src.gameMode !== undefined ? src.gameMode : (prev ? prev.gameMode : 'survival'));
    record.dimension = normalizeDimension(src.dimension !== undefined ? src.dimension : (prev ? prev.dimension : 'overworld'));
    record.dayTime = dayTime;
    record.weather = normalizeWeather(src.weather !== undefined ? src.weather : (prev ? prev.weather : 'clear'));
    record.player = src.player !== undefined ? safeClone(src.player) : (prev ? safeClone(prev.player) : null);
    record.inventory = src.inventory !== undefined ? safeClone(src.inventory) : (prev ? safeClone(prev.inventory) : null);
    record.modifications = src.modifications !== undefined ? safeClone(src.modifications) : (prev ? safeClone(prev.modifications) : null);
    if (src.worldState !== undefined) {
      record.worldState = safeClone(src.worldState);
    } else if (prev && prev.worldState !== undefined) {
      record.worldState = safeClone(prev.worldState);
    }
    syncPlayerAndInventory(record);
    record.dragonDefeated = typeof src.dragonDefeated === 'boolean' ? src.dragonDefeated : (prev ? !!prev.dragonDefeated : false);
    if (Array.isArray(src.enderChest)) {
      record.enderChest = sanitizeEnderChest(src.enderChest);
    } else if (src.worldState && Array.isArray(src.worldState.enderChest)) {
      record.enderChest = sanitizeEnderChest(src.worldState.enderChest);
    } else if (src.modifications && Array.isArray(src.modifications.enderChest)) {
      record.enderChest = sanitizeEnderChest(src.modifications.enderChest);
    } else if (prev && Array.isArray(prev.enderChest)) {
      record.enderChest = sanitizeEnderChest(prev.enderChest);
    } else {
      record.enderChest = new Array(27).fill(null);
    }
    if (src.advancements !== undefined) {
      record.advancements = safeClone(src.advancements);
    } else if (MC.Advancements && typeof MC.Advancements.exportState === 'function') {
      record.advancements = safeClone(MC.Advancements.exportState());
    } else if (prev && prev.advancements !== undefined) {
      record.advancements = safeClone(prev.advancements);
    } else {
      record.advancements = { unlocked: {} };
    }
    if (src.boats !== undefined) record.boats = safeClone(src.boats);
    else if (prev && prev.boats !== undefined) record.boats = safeClone(prev.boats);
    if (src.endCrystals !== undefined) record.endCrystals = safeClone(src.endCrystals);
    else if (prev && prev.endCrystals !== undefined) record.endCrystals = safeClone(prev.endCrystals);
    if (src.playerSkin !== undefined) record.playerSkin = sanitizeSkin(src.playerSkin);
    else if (prev && prev.playerSkin !== undefined) record.playerSkin = sanitizeSkin(prev.playerSkin);
    record.createdAt = createdAt;
    const prevUpdated = (prev && typeof prev.updatedAt === 'number' && Number.isFinite(prev.updatedAt)) ? prev.updatedAt : 0;
    record.updatedAt = now > prevUpdated ? now : (prevUpdated + 1);

    return record;
  }

  // --- Safe localStorage helpers ---

  function getLocalStorageRaw() {
    try {
      const g = (typeof window !== 'undefined' && window) ? window : globalThis;
      const ls = g && g.localStorage;
      if (!ls || typeof ls.getItem !== 'function' || typeof ls.setItem !== 'function') {
        return null;
      }
      return ls;
    } catch (_err) {
      return null;
    }
  }

  function getLocalStorageSafe() {
    const ls = getLocalStorageRaw();
    if (!ls) return null;
    try {
      const probeKey = LS_PREFIX + '__probe__';
      ls.setItem(probeKey, '1');
      ls.removeItem(probeKey);
      return ls;
    } catch (err) {
      // If quota is exceeded, localStorage still exists for reads/deletes/recovery
      if (isQuotaError(err)) return ls;
      return null;
    }
  }

  function lsReadIndex(ls) {
    try {
      const raw = ls.getItem(LS_INDEX_KEY);
      if (!raw) return {};
      const parsed = safeJsonParse(raw);
      return (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) ? parsed : {};
    } catch (_err) {
      return {};
    }
  }

  function lsWriteIndex(ls, indexObj) {
    try {
      ls.setItem(LS_INDEX_KEY, JSON.stringify(indexObj));
      return true;
    } catch (_err) {
      return false;
    }
  }

  function lsPurgeBackups(ls, keepId) {
    try {
      if (typeof ls.length !== 'number' || typeof ls.key !== 'function') return;
      const toRemove = [];
      for (let i = 0; i < ls.length; i++) {
        const k = ls.key(i);
        if (k && k.indexOf(LS_BACKUP_PREFIX) === 0 && k !== LS_BACKUP_PREFIX + keepId) {
          toRemove.push(k);
        }
      }
      for (let j = 0; j < toRemove.length; j++) {
        try { ls.removeItem(toRemove[j]); } catch (_e) {}
      }
    } catch (_err) {}
  }

  function lsPutWorld(record) {
    const ls = getLocalStorageRaw();
    if (!ls) return false;
    const primaryKey = LS_WORLD_PREFIX + record.id;
    const backupKey = LS_BACKUP_PREFIX + record.id;
    const compact = compactRecordForStorage(record);

    // Best-effort snapshot of previous valid primary into backup slot before overwriting
    try {
      const prevRaw = ls.getItem(primaryKey);
      if (prevRaw && safeJsonParse(prevRaw)) {
        try { ls.setItem(backupKey, prevRaw); } catch (_bErr) { /* ignore backup quota */ }
      }
    } catch (_e) {}

    const attemptWrite = function(recObj) {
      const serialized = JSON.stringify(recObj);
      ls.setItem(primaryKey, serialized);
      const idx = lsReadIndex(ls);
      idx[record.id] = toMetadata(record);
      if (!lsWriteIndex(ls, idx)) {
        lsPurgeBackups(ls, record.id);
        lsWriteIndex(ls, idx);
      }
      return true;
    };

    try {
      const ok = attemptWrite(compact);
      if (lastStorageError && lastStorageError.worldId === record.id) lastStorageError = null;
      return ok;
    } catch (err) {
      if (isQuotaError(err)) {
        // Retry 1: free backup slots (other worlds first, then own backup) and strip heavy thumbnail
        lsPurgeBackups(ls, record.id);
        try { ls.removeItem(backupKey); } catch (_e) {}
        const slim = safeClone(compact) || {};
        delete slim.thumbnail;
        try {
          const ok2 = attemptWrite(slim);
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
    const ls = getLocalStorageRaw();
    if (!ls) return null;
    const primaryKey = LS_WORLD_PREFIX + id;
    const backupKey = LS_BACKUP_PREFIX + id;
    try {
      const raw = ls.getItem(primaryKey);
      if (raw) {
        const parsed = safeJsonParse(raw);
        if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
          return parsed;
        }
      }
    } catch (_err) {
      // Fall through to backup slot
    }
    // Primary missing or corrupted: attempt backup recovery
    try {
      const backupRaw = ls.getItem(backupKey);
      if (backupRaw) {
        const backupParsed = safeJsonParse(backupRaw);
        if (backupParsed && typeof backupParsed === 'object' && !Array.isArray(backupParsed)) {
          try { ls.setItem(primaryKey, backupRaw); } catch (_rErr) {}
          return backupParsed;
        }
      }
    } catch (_err2) {}
    return null;
  }

  function lsListWorlds() {
    const ls = getLocalStorageRaw();
    if (!ls) return [];
    const idx = lsReadIndex(ls);
    const byId = new Map();
    const ids = Object.keys(idx);
    for (let i = 0; i < ids.length; i++) {
      const meta = idx[ids[i]];
      if (meta && typeof meta === 'object' && meta.id) {
        byId.set(String(meta.id), toMetadata(meta));
      }
    }
    // Recover any orphaned world entries if index was corrupted or partially written
    let repairedIndex = false;
    try {
      if (typeof ls.length === 'number' && typeof ls.key === 'function') {
        for (let i = 0; i < ls.length; i++) {
          const k = ls.key(i);
          if (!k || k.indexOf(LS_WORLD_PREFIX) !== 0) continue;
          const wid = k.slice(LS_WORLD_PREFIX.length);
          if (!wid || byId.has(wid)) continue;
          const parsed = lsGetWorld(wid);
          if (parsed && typeof parsed === 'object') {
            if (!parsed.id) parsed.id = wid;
            const meta = toMetadata(parsed);
            byId.set(meta.id, meta);
            idx[meta.id] = meta;
            repairedIndex = true;
          }
        }
      }
    } catch (_err) {}
    if (repairedIndex) {
      lsWriteIndex(ls, idx);
    }
    return Array.from(byId.values());
  }

  function lsDeleteWorld(id) {
    const ls = getLocalStorageRaw();
    if (!ls) return;
    try {
      ls.removeItem(LS_WORLD_PREFIX + id);
      ls.removeItem(LS_BACKUP_PREFIX + id);
      const idx = lsReadIndex(ls);
      if (Object.prototype.hasOwnProperty.call(idx, id)) {
        delete idx[id];
        lsWriteIndex(ls, idx);
      }
    } catch (_err) {
      // Ignore storage removal errors
    }
  }

  // --- IndexedDB helpers ---

  function openIndexedDB() {
    return new Promise(function(resolve) {
      let idb;
      try {
        const g = (typeof window !== 'undefined' && window) ? window : globalThis;
        idb = g && g.indexedDB;
      } catch (_err) {
        resolve(null);
        return;
      }
      if (!idb || typeof idb.open !== 'function') {
        resolve(null);
        return;
      }

      let settled = false;
      let timer = null;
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
          timer = setTimeout(function() {
            finish(null);
          }, IDB_OPEN_TIMEOUT_MS);
          if (timer && typeof timer.unref === 'function') timer.unref();
        }

        const req = idb.open(DB_NAME, DB_VERSION);
        req.onupgradeneeded = function(event) {
          try {
            const db = event.target.result;
            if (!db.objectStoreNames.contains(STORE_NAME)) {
              db.createObjectStore(STORE_NAME, { keyPath: 'id' });
            }
          } catch (_err) {
            finish(null);
          }
        };
        req.onsuccess = function(event) {
          const db = event.target.result;
          if (!db || !db.objectStoreNames || !db.objectStoreNames.contains(STORE_NAME)) {
            finish(null);
            return;
          }
          db.onversionchange = function() {
            try { db.close(); } catch (_e) {}
            if (dbInstance === db) {
              dbInstance = null;
              activeBackend = null;
              initPromise = null;
            }
          };
          finish(db);
        };
        req.onerror = function() {
          finish(null);
        };
        req.onblocked = function() {
          finish(null);
        };
      } catch (_err) {
        finish(null);
      }
    });
  }

  function idbRequest(mode, fn) {
    return new Promise(function(resolve, reject) {
      if (!dbInstance) {
        reject(new Error('IndexedDB unavailable'));
        return;
      }
      let settled = false;
      function done(err, value) {
        if (settled) return;
        settled = true;
        if (err) reject(err);
        else resolve(value);
      }
      try {
        const tx = dbInstance.transaction(STORE_NAME, mode);
        const waitTxComplete = mode !== 'readonly' && ('oncomplete' in tx);
        const store = tx.objectStore(STORE_NAME);
        const req = fn(store);
        let reqResult;
        req.onsuccess = function() {
          reqResult = req.result;
          if (!waitTxComplete) {
            done(null, reqResult);
          }
        };
        req.onerror = function() {
          done(req.error || new Error('IndexedDB request failed'));
        };
        tx.oncomplete = function() {
          done(null, reqResult);
        };
        tx.onerror = function() {
          done(tx.error || req.error || new Error('IndexedDB transaction error'));
        };
        tx.onabort = function() {
          done(tx.error || new Error('IndexedDB transaction aborted'));
        };
      } catch (err) {
        done(err);
      }
    });
  }

  function enqueueWorldWrite(worldId, taskFn) {
    const key = String(worldId || '__new__');
    const prev = worldWriteQueues.get(key) || Promise.resolve();
    const next = prev.catch(function() {}).then(taskFn);
    const cleanup = next.finally(function() {
      if (worldWriteQueues.get(key) === cleanup) {
        worldWriteQueues.delete(key);
      }
    });
    worldWriteQueues.set(key, cleanup);
    return next;
  }

  function flushPendingWrites() {
    if (worldWriteQueues.size === 0) return Promise.resolve();
    return Promise.all(Array.from(worldWriteQueues.values()).map(function(p) {
      return p.catch(function() {});
    })).then(function() {});
  }

  function pickNewerRecord(a, b) {
    if (!a) return b || null;
    if (!b) return a;
    const at = typeof a.updatedAt === 'number' && Number.isFinite(a.updatedAt) ? a.updatedAt : 0;
    const bt = typeof b.updatedAt === 'number' && Number.isFinite(b.updatedAt) ? b.updatedAt : 0;
    return bt > at ? b : a;
  }

  function demoteFromIndexedDB() {
    if (dbInstance) {
      try { dbInstance.close(); } catch (_err) {}
      dbInstance = null;
    }
    activeBackend = getLocalStorageSafe() ? 'localStorage' : 'memory';
  }

  async function ensureBackend() {
    if (activeBackend) return activeBackend;
    if (!initPromise) {
      initPromise = (async function() {
        const db = await openIndexedDB();
        if (db) {
          dbInstance = db;
          activeBackend = 'indexeddb';
          return activeBackend;
        }
        activeBackend = getLocalStorageSafe() ? 'localStorage' : 'memory';
        return activeBackend;
      })();
    }
    return initPromise;
  }

  // --- Public Multi-World API ---

  async function listWorlds() {
    try {
      const backend = await ensureBackend();
      const byId = new Map();

      if (backend === 'indexeddb') {
        try {
          const all = await idbRequest('readonly', function(store) {
            return store.getAll();
          });
          if (Array.isArray(all)) {
            for (let i = 0; i < all.length; i++) {
              if (all[i] && all[i].id) {
                byId.set(all[i].id, toMetadata(all[i]));
              }
            }
          }
        } catch (_err) {
          demoteFromIndexedDB();
        }
      }

      // Always reconcile localStorage (covers fallback saves & beforeunload sync saves)
      const lsList = lsListWorlds();
      for (let i = 0; i < lsList.length; i++) {
        const meta = lsList[i];
        const existing = byId.get(meta.id);
        if (!existing || meta.updatedAt > existing.updatedAt) {
          byId.set(meta.id, meta);
        }
      }

      memoryWorlds.forEach(function(rec, id) {
        const existing = byId.get(id);
        const meta = toMetadata(rec);
        if (!existing || meta.updatedAt >= existing.updatedAt) {
          byId.set(id, meta);
        }
      });

      return sortWorldMetadata(Array.from(byId.values()));
    } catch (_err) {
      const fallback = [];
      memoryWorlds.forEach(function(rec) {
        fallback.push(toMetadata(rec));
      });
      return sortWorldMetadata(fallback);
    }
  }

  async function loadWorld(id) {
    if (typeof id !== 'string' || id.trim().length === 0) return null;
    const key = id.trim();

    try {
      const backend = await ensureBackend();
      let best = null;

      if (backend === 'indexeddb') {
        try {
          const rec = await idbRequest('readonly', function(store) {
            return store.get(key);
          });
          if (rec && typeof rec === 'object') {
            best = pickNewerRecord(best, normalizeLoadedRecord(rec));
          }
        } catch (_err) {
          demoteFromIndexedDB();
        }
      }

      const lsRec = lsGetWorld(key);
      if (lsRec) {
        best = pickNewerRecord(best, normalizeLoadedRecord(lsRec));
      }

      if (memoryWorlds.has(key)) {
        best = pickNewerRecord(best, normalizeLoadedRecord(memoryWorlds.get(key)));
      }
      return best;
    } catch (_err) {
      const lsRec = lsGetWorld(key);
      const memRec = memoryWorlds.has(key) ? normalizeLoadedRecord(memoryWorlds.get(key)) : null;
      return pickNewerRecord(lsRec ? normalizeLoadedRecord(lsRec) : null, memRec);
    }
  }

  function saveWorldSync(worldState) {
    try {
      const incomingId = (worldState && typeof worldState.id === 'string' && worldState.id.trim().length > 0)
        ? worldState.id.trim()
        : null;
      const prevMem = incomingId && memoryWorlds.has(incomingId) ? memoryWorlds.get(incomingId) : null;
      const prevLs = incomingId ? lsGetWorld(incomingId) : null;
      const existing = pickNewerRecord(
        prevMem ? normalizeLoadedRecord(prevMem) : null,
        prevLs ? normalizeLoadedRecord(prevLs) : null
      );
      const record = buildWorldRecord(worldState, existing);
      memoryWorlds.set(record.id, safeClone(record));
      lsPutWorld(record);
      return safeClone(record);
    } catch (_err) {
      const record = buildWorldRecord(worldState, null);
      memoryWorlds.set(record.id, safeClone(record));
      return safeClone(record);
    }
  }

  async function saveWorld(worldState) {
    const incomingId = (worldState && typeof worldState.id === 'string' && worldState.id.trim().length > 0)
      ? worldState.id.trim()
      : null;
    const queueKey = incomingId || '__create__';

    return enqueueWorldWrite(queueKey, async function() {
      try {
        const backend = await ensureBackend();
        const existing = incomingId ? await loadWorld(incomingId) : null;
        const record = buildWorldRecord(worldState, existing);

        memoryWorlds.set(record.id, safeClone(record));

        if (backend === 'indexeddb') {
          try {
            await idbRequest('readwrite', function(store) {
              return store.put(record);
            });
            if (lastStorageError && lastStorageError.worldId === record.id) lastStorageError = null;
            return safeClone(record);
          } catch (err) {
            if (isQuotaError(err)) {
              // Retry IDB write without thumbnail & compacted mirror before demoting
              try {
                const compact = compactRecordForStorage(record);
                delete compact.thumbnail;
                await idbRequest('readwrite', function(store) {
                  return store.put(compact);
                });
                lastStorageError = {
                  code: 'quota_compacted',
                  worldId: record.id,
                  message: 'IndexedDB near quota; saved without thumbnail',
                  at: Date.now()
                };
                return safeClone(record);
              } catch (_err2) {
                lastStorageError = {
                  code: 'quota_exceeded',
                  worldId: record.id,
                  message: 'IndexedDB quota exceeded; falling back to localStorage',
                  at: Date.now()
                };
              }
            }
            demoteFromIndexedDB();
          }
        }

        if (activeBackend === 'localStorage' || getLocalStorageRaw()) {
          lsPutWorld(record);
        }

        return safeClone(record);
      } catch (_err) {
        const record = buildWorldRecord(worldState, null);
        memoryWorlds.set(record.id, safeClone(record));
        return safeClone(record);
      }
    });
  }

  async function createWorld(options) {
    const opts = (options && typeof options === 'object') ? options : {};
    const now = Date.now();
    const initial = {
      version: SCHEMA_VERSION,
      id: generateWorldId(),
      name: normalizeName(opts.name),
      seed: normalizeSeed(opts.seed),
      gameMode: normalizeGameMode(opts.gameMode),
      dayTime: 0.12,
      weather: 'clear',
      player: null,
      inventory: null,
      modifications: null,
      enderChest: new Array(27).fill(null),
      advancements: { unlocked: {} },
      createdAt: now,
      updatedAt: now
    };
    return saveWorld(initial);
  }

  async function deleteWorld(id) {
    if (typeof id !== 'string' || id.trim().length === 0) return false;
    const key = id.trim();
    return enqueueWorldWrite(key, async function() {
      memoryWorlds.delete(key);

      try {
        const backend = await ensureBackend();
        if (backend === 'indexeddb') {
          try {
            await idbRequest('readwrite', function(store) {
              return store.delete(key);
            });
          } catch (_err) {
            demoteFromIndexedDB();
          }
        }
        lsDeleteWorld(key);
        return true;
      } catch (_err) {
        lsDeleteWorld(key);
        return true;
      }
    });
  }

  function exportWorldJSON(worldState) {
    const normalized = buildWorldRecord(worldState, null);
    const payload = Object.assign({
      format: EXPORT_FORMAT,
      schemaVersion: SCHEMA_VERSION,
      exportedAt: Date.now()
    }, normalized);
    return JSON.stringify(payload, null, 2);
  }

  async function importWorldJSON(jsonString) {
    let parsed;
    if (typeof jsonString === 'string') {
      try {
        parsed = JSON.parse(jsonString, function(k, v) {
          if (UNSAFE_KEYS[k]) return undefined;
          return v;
        });
      } catch (err) {
        throw new Error('Invalid world JSON: ' + (err && err.message ? err.message : 'parse failed'));
      }
    } else if (jsonString && typeof jsonString === 'object' && !Array.isArray(jsonString)) {
      parsed = jsonString;
    } else {
      throw new Error('Invalid world JSON: expected a JSON string');
    }

    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      throw new Error('Invalid world data: root value must be an object');
    }

    if (parsed.format !== undefined && parsed.format !== EXPORT_FORMAT && parsed.format !== ALT_EXPORT_FORMAT) {
      throw new Error('Invalid world data: unsupported format "' + String(parsed.format) + '"');
    }

    const hasRecognizableWorldField = (
      parsed.format === EXPORT_FORMAT ||
      parsed.format === ALT_EXPORT_FORMAT ||
      parsed.seed !== undefined ||
      (typeof parsed.name === 'string' && parsed.name.trim().length > 0)
    );
    if (!hasRecognizableWorldField) {
      throw new Error('Invalid world data: missing required world fields (name or seed)');
    }

    if (parsed.gameMode !== undefined) {
      if (typeof parsed.gameMode !== 'string' || !VALID_GAMEMODES[parsed.gameMode.trim().toLowerCase()]) {
        throw new Error('Invalid world data: gameMode must be "survival" or "creative"');
      }
    }

    if (parsed.dayTime !== undefined && (typeof parsed.dayTime !== 'number' || !Number.isFinite(parsed.dayTime))) {
      throw new Error('Invalid world data: dayTime must be a finite number');
    }

    if (parsed.weather !== undefined) {
      if (typeof parsed.weather !== 'string' || !VALID_WEATHERS[parsed.weather.trim().toLowerCase()]) {
        throw new Error('Invalid world data: weather must be "clear", "rain", "snow", "thunder", or "storm"');
      }
    }

    if (parsed.dimension !== undefined) {
      if (typeof parsed.dimension !== 'string' || !VALID_DIMENSIONS[parsed.dimension.trim().toLowerCase()]) {
        throw new Error('Invalid world data: dimension must be "overworld", "nether", or "end"');
      }
    }

    if (parsed.player !== undefined && parsed.player !== null && (typeof parsed.player !== 'object' || Array.isArray(parsed.player))) {
      throw new Error('Invalid world data: player must be an object or null');
    }

    if (parsed.inventory !== undefined && parsed.inventory !== null && typeof parsed.inventory !== 'object') {
      throw new Error('Invalid world data: inventory must be an object, array, or null');
    }

    if (parsed.modifications !== undefined && parsed.modifications !== null && typeof parsed.modifications !== 'object') {
      throw new Error('Invalid world data: modifications must be an object, array, or null');
    }

    if (parsed.enderChest !== undefined && parsed.enderChest !== null && !Array.isArray(parsed.enderChest)) {
      throw new Error('Invalid world data: enderChest must be an array or null');
    }

    if (parsed.advancements !== undefined && parsed.advancements !== null && (typeof parsed.advancements !== 'object' || Array.isArray(parsed.advancements))) {
      throw new Error('Invalid world data: advancements must be an object or null');
    }

    const candidate = safeClone(parsed) || {};
    delete candidate.format;
    delete candidate.schemaVersion;
    delete candidate.exportedAt;
    if (candidate.advancements === undefined) {
      candidate.advancements = { unlocked: {} };
    }

    if (typeof candidate.id !== 'string' || candidate.id.trim().length === 0) {
      candidate.id = generateWorldId();
    } else {
      const existing = await loadWorld(candidate.id.trim());
      if (existing) {
        candidate.id = generateWorldId();
      }
    }

    return saveWorld(candidate);
  }

  // --- Settings API (synchronous, localStorage + memory fallback) ---

  function loadSettings() {
    try {
      const ls = getLocalStorageRaw();
      if (ls) {
        const raw = ls.getItem(LS_SETTINGS_KEY);
        if (raw) {
          const parsed = safeJsonParse(raw);
          if (parsed && typeof parsed === 'object') {
            const sanitized = sanitizeSettings(parsed);
            memorySettings = sanitized;
            return Object.assign({}, sanitized);
          }
        }
      }
    } catch (_err) {
      // Fall through to memory/default settings
    }

    if (memorySettings) {
      return Object.assign({}, memorySettings);
    }
    return Object.assign({}, DEFAULT_SETTINGS);
  }

  function saveSettings(settings) {
    const current = loadSettings();
    const merged = Object.assign({}, current, (settings && typeof settings === 'object') ? settings : {});
    const sanitized = sanitizeSettings(merged);
    memorySettings = sanitized;

    try {
      const ls = getLocalStorageRaw();
      if (ls) {
        ls.setItem(LS_SETTINGS_KEY, JSON.stringify(sanitized));
      }
    } catch (_err) {
      // Memory fallback already updated
    }

    return Object.assign({}, sanitized);
  }

  function getBackendName() {
    return activeBackend || 'uninitialized';
  }

  function getLastStorageError() {
    return lastStorageError ? Object.assign({}, lastStorageError) : null;
  }

  MC.Storage = {
    SCHEMA_VERSION: SCHEMA_VERSION,
    DEFAULT_SETTINGS: DEFAULT_SETTINGS,
    listWorlds: listWorlds,
    createWorld: createWorld,
    loadWorld: loadWorld,
    saveWorld: saveWorld,
    saveWorldSync: saveWorldSync,
    deleteWorld: deleteWorld,
    exportWorldJSON: exportWorldJSON,
    importWorldJSON: importWorldJSON,
    loadSettings: loadSettings,
    saveSettings: saveSettings,
    getBackendName: getBackendName,
    getLastStorageError: getLastStorageError,
    flushPendingWrites: flushPendingWrites
  };
})(window.MC = window.MC || {});
