// OpenVoxel Multiplayer Co-op World, Container, Sign & Drop Sync Engine
// Standalone zero-dependency browser/Node module exporting MC.MPCoopSync.
// Covers:
//   1. Continuous Day/Night Clock, Weather & Collaborative Sleep Sync
//   2. Shared Block Entities (Containers & Signs) — Live + Persistent with rev/peerId conflict safety
//   3. Shared Q-Dropped Items (drop_spawn, drop_pickup anti-dup race resolution, drop_despawn)
//   4. Host-Authoritative Secondary World Physics Broadcasts (loop-free, coalesced)
(function (MC) {
  'use strict';

  var DAY_CYCLE_SEC = 600;
  var TICKS_PER_DAY = 24000;
  var CLOCK_SNAP_TICKS = 400;
  var CLOCK_JUMP_BROADCAST_TICKS = 80;
  var CLOCK_SYNC_INTERVAL_MS = 2000;
  var CLOCK_CONVERGE_RATE = 4.5;
  var SLEEP_SKIP_DELAY_SEC = 1.2;
  var MAX_BE_PAYLOAD_BYTES = 3500;
  var MAX_BLOCK_COORD = 30000000;
  var MAX_BLOCK_Y = 127;
  var MAX_NET_DROPS = 128;
  var MAX_CLAIMED_HISTORY = 512;
  var MAX_SIGN_LINE_LEN = 48;
  var MAX_CUSTOM_NAME_LEN = 32;
  var MAX_ENCHANTS = 8;
  var ACTIVE_MODAL_SCAN_SEC = 0.15;
  var HOST_BE_TICK_SYNC_SEC = 0.5;

  var VALID_DIMS = { overworld: true, nether: true, end: true };
  var VALID_WEATHERS = ['clear', 'rain', 'snow', 'thunder'];
  var VALID_WEATHER_SET = { clear: true, rain: true, snow: true, thunder: true };

  var EVENT_TYPES = {
    CLOCK_SYNC: 'clock_sync',
    SLEEP_STATE: 'sleep_state',
    SLEEP_SKIP: 'sleep_skip',
    BLOCK_ENTITY_UPDATE: 'block_entity_update',
    DROP_SPAWN: 'drop_spawn',
    DROP_PICKUP: 'drop_pickup',
    DROP_DESPAWN: 'drop_despawn'
  };

  var COOP_PREFIX = 'coop:';
  var worldControllerMap = typeof WeakMap === 'function' ? new WeakMap() : null;
  var globalFluidsPatched = false;
  var globalPhysicsPatched = false;

  // ===========================================================================
  // Pure Utility Helpers
  // ===========================================================================

  function nowMs() {
    return Date.now();
  }

  function clamp(v, lo, hi) {
    return v < lo ? lo : (v > hi ? hi : v);
  }

  function round3(n) {
    var v = Number(n);
    if (!isFinite(v)) return 0;
    return Math.round(v * 1000) / 1000;
  }

  function cleanStr(val, maxLen) {
    var s = String(val == null ? '' : val).replace(/[\x00-\x1f\x7f]+/g, ' ').trim();
    if (maxLen && s.length > maxLen) s = s.slice(0, maxLen);
    return s;
  }

  function normalizeDim(dim) {
    var d = String(dim == null ? 'overworld' : dim).trim().toLowerCase();
    return VALID_DIMS[d] ? d : 'overworld';
  }

  function normalizeWeather(weather) {
    var w = String(weather == null ? 'clear' : weather).trim().toLowerCase();
    return VALID_WEATHER_SET[w] ? w : 'clear';
  }

  function normalizeDayTime(t) {
    var n = Number(t);
    if (!isFinite(n)) return 0.14;
    return ((n % 1) + 1) % 1;
  }

  function dayTimeToTicks(dayTime) {
    return normalizeDayTime(dayTime) * TICKS_PER_DAY;
  }

  function ticksToDayTime(ticks) {
    var n = Number(ticks);
    if (!isFinite(n)) return 0;
    return normalizeDayTime(n / TICKS_PER_DAY);
  }

  function shortestDayTimeDiff(fromNorm, toNorm) {
    var a = normalizeDayTime(fromNorm);
    var b = normalizeDayTime(toNorm);
    var d = b - a;
    if (d > 0.5) d -= 1.0;
    if (d < -0.5) d += 1.0;
    return d;
  }

  function shortestTickDiff(fromTicks, toTicks) {
    var a = ((Number(fromTicks) || 0) % TICKS_PER_DAY + TICKS_PER_DAY) % TICKS_PER_DAY;
    var b = ((Number(toTicks) || 0) % TICKS_PER_DAY + TICKS_PER_DAY) % TICKS_PER_DAY;
    var d = b - a;
    if (d > TICKS_PER_DAY * 0.5) d -= TICKS_PER_DAY;
    if (d < -TICKS_PER_DAY * 0.5) d += TICKS_PER_DAY;
    return d;
  }

  function convergeDayTime(currentNorm, targetNorm, dt, opts) {
    var cur = normalizeDayTime(currentNorm);
    var tgt = normalizeDayTime(targetNorm);
    var snapTicks = (opts && typeof opts.snapTicks === 'number' && opts.snapTicks > 0)
      ? opts.snapTicks
      : CLOCK_SNAP_TICKS;
    var rate = (opts && typeof opts.rate === 'number' && opts.rate > 0)
      ? opts.rate
      : CLOCK_CONVERGE_RATE;
    var diff = shortestDayTimeDiff(cur, tgt);
    var diffTicks = Math.abs(diff) * TICKS_PER_DAY;
    if (diffTicks > snapTicks) {
      return { dayTime: tgt, snapped: true, diffTicks: diffTicks };
    }
    if (diffTicks < 0.05) {
      return { dayTime: tgt, snapped: false, diffTicks: diffTicks };
    }
    var safeDt = Math.max(0, Math.min(1, Number(dt) || 0));
    var alpha = 1 - Math.exp(-rate * safeDt);
    var next = normalizeDayTime(cur + diff * alpha);
    return { dayTime: next, snapped: false, diffTicks: diffTicks };
  }

  function makeBlockEntityKey(dim, x, y, z) {
    return normalizeDim(dim) + ':' + Math.floor(Number(x) || 0) + ',' + Math.floor(Number(y) || 0) + ',' + Math.floor(Number(z) || 0);
  }

  function parseBlockEntityKey(key) {
    var s = String(key || '').trim();
    if (!s) return null;
    var dim = 'overworld';
    var coordStr = s;
    var colonIdx = s.indexOf(':');
    if (colonIdx !== -1) {
      dim = normalizeDim(s.slice(0, colonIdx));
      coordStr = s.slice(colonIdx + 1);
    }
    var parts = coordStr.split(',');
    if (parts.length !== 3) return null;
    var x = Number(parts[0]);
    var y = Number(parts[1]);
    var z = Number(parts[2]);
    if (!Number.isInteger(x) || !Number.isInteger(y) || !Number.isInteger(z)) return null;
    if (Math.abs(x) > MAX_BLOCK_COORD || y < 0 || y > MAX_BLOCK_Y || Math.abs(z) > MAX_BLOCK_COORD) return null;
    return { dim: dim, x: x, y: y, z: z, posKey: x + ',' + y + ',' + z, fullKey: dim + ':' + x + ',' + y + ',' + z };
  }

  function isValidBlockPos(x, y, z) {
    var ix = Number(x);
    var iy = Number(y);
    var iz = Number(z);
    return (
      Number.isInteger(ix) && Math.abs(ix) <= MAX_BLOCK_COORD &&
      Number.isInteger(iy) && iy >= 0 && iy <= MAX_BLOCK_Y &&
      Number.isInteger(iz) && Math.abs(iz) <= MAX_BLOCK_COORD
    );
  }

  // ===========================================================================
  // Deterministic Block Entity Serialization, Validation & Clamping
  // ===========================================================================

  function sanitizeEnchants(raw) {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
    var keys = Object.keys(raw).sort();
    var out = {};
    var count = 0;
    for (var i = 0; i < keys.length && count < MAX_ENCHANTS; i++) {
      var k = String(keys[i]).replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 32);
      if (!k || k === '__proto__' || k === 'constructor' || k === 'prototype') continue;
      var lvl = Math.floor(Number(raw[keys[i]]));
      if (!isFinite(lvl) || lvl < 1) continue;
      out[k] = clamp(lvl, 1, 10);
      count++;
    }
    return count > 0 ? out : null;
  }

  function getMaxStackForItem(itemId) {
    if (MC.Registry && typeof MC.Registry.getItemInfo === 'function') {
      try {
        var info = MC.Registry.getItemInfo(itemId);
        if (info && typeof info.maxStack === 'number' && info.maxStack >= 1) {
          return Math.min(64, Math.floor(info.maxStack));
        }
      } catch (_) {}
    }
    return 64;
  }

  function sanitizeItemSlot(slot, compact) {
    if (!slot || typeof slot !== 'object' || Array.isArray(slot)) return null;
    var id = Math.floor(Number(slot.id));
    if (!isFinite(id) || id < 1 || id > 9999) return null;
    var rawCount = slot.count === undefined ? 1 : Math.floor(Number(slot.count));
    if (!isFinite(rawCount) || rawCount <= 0) return null;
    var maxStack = getMaxStackForItem(id);
    var count = clamp(rawCount, 1, maxStack);

    var out = { id: id, count: count };
    if (typeof slot.durability === 'number' && isFinite(slot.durability)) {
      out.durability = clamp(Math.floor(slot.durability), 0, 100000);
    }
    if (!compact) {
      var ench = sanitizeEnchants(slot.enchants);
      if (ench) out.enchants = ench;
      if (typeof slot.customName === 'string' && slot.customName.trim()) {
        var cn = cleanStr(slot.customName, MAX_CUSTOM_NAME_LEN);
        if (cn) out.customName = cn;
      }
    }
    return out;
  }

  function sanitizeSlotArray(rawSlots, length, compact) {
    var arr = new Array(length);
    var src = Array.isArray(rawSlots) ? rawSlots : [];
    for (var i = 0; i < length; i++) {
      arr[i] = i < src.length ? sanitizeItemSlot(src[i], compact) : null;
    }
    return arr;
  }

  function canonicalBlockEntityType(rawType) {
    var t = String(rawType || '').trim().toLowerCase();
    if (t === 'brewing_stand' || t === 'brewing') return 'brewing';
    if (t === 'chest' || t === 'furnace' || t === 'hopper' ||
        t === 'dispenser' || t === 'dropper' || t === 'jukebox' ||
        t === 'sign' || t === 'campfire') {
      return t;
    }
    return '';
  }

  function buildNormalizedBlockEntity(raw, compact) {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
    var type = canonicalBlockEntityType(raw.type);
    if (!type) return null;

    if (type === 'chest') {
      return {
        type: 'chest',
        slots: sanitizeSlotArray(raw.slots, 27, compact)
      };
    }

    if (type === 'hopper') {
      return {
        type: 'hopper',
        slots: sanitizeSlotArray(raw.slots, 5, compact),
        cooldown: clamp(round3(Number(raw.cooldown) || 0), 0, 10)
      };
    }

    if (type === 'dispenser' || type === 'dropper') {
      return {
        type: type,
        slots: sanitizeSlotArray(raw.slots, 9, compact),
        powered: Boolean(raw.powered)
      };
    }

    if (type === 'furnace') {
      var burnTime = clamp(round3(Number(raw.burnTime) || 0), 0, 10000);
      var burnMaxVal = Number(raw.burnMax !== undefined ? raw.burnMax : raw.maxBurnTime);
      var burnMax = clamp(round3(isFinite(burnMaxVal) && burnMaxVal >= 0 ? burnMaxVal : 0), 0, 10000);
      var cookTime = clamp(round3(Number(raw.cookTime) || 0), 0, 1000);
      var cookMaxVal = Number(raw.cookMax !== undefined ? raw.cookMax : (raw.maxCookTime !== undefined ? raw.maxCookTime : 8));
      var cookMax = clamp(round3(isFinite(cookMaxVal) && cookMaxVal > 0 ? cookMaxVal : 8), 1, 1000);
      return {
        type: 'furnace',
        input: sanitizeItemSlot(raw.input, compact),
        fuel: sanitizeItemSlot(raw.fuel, compact),
        output: sanitizeItemSlot(raw.output, compact),
        burnTime: burnTime,
        burnMax: burnMax,
        maxBurnTime: burnMax,
        cookTime: cookTime,
        cookMax: cookMax,
        maxCookTime: cookMax
      };
    }

    if (type === 'brewing') {
      var rawIng = raw.ingredient !== undefined ? raw.ingredient : raw.ingredients;
      var rawProg = raw.progress !== undefined ? raw.progress : raw.brewTime;
      var prog = clamp(round3(Number(rawProg) || 0), 0, 60);
      var fuelCharges = clamp(Math.floor(Number(raw.fuelCharges) || 0), 0, 20);
      return {
        type: 'brewing',
        ingredient: sanitizeItemSlot(rawIng, compact),
        bottles: sanitizeSlotArray(raw.bottles, 3, compact),
        fuel: sanitizeItemSlot(raw.fuel, compact),
        fuelCharges: fuelCharges,
        progress: prog,
        brewTime: prog
      };
    }

    if (type === 'jukebox') {
      var rawDisc = raw.discId !== undefined ? raw.discId : raw.disc;
      var discId = Math.floor(Number(rawDisc) || 0);
      return {
        type: 'jukebox',
        discId: (isFinite(discId) && discId > 0 && discId <= 9999) ? discId : 0
      };
    }

    if (type === 'sign') {
      var rawLines = Array.isArray(raw.lines) ? raw.lines : [];
      return {
        type: 'sign',
        lines: [
          cleanStr(rawLines[0], MAX_SIGN_LINE_LEN),
          cleanStr(rawLines[1], MAX_SIGN_LINE_LEN),
          cleanStr(rawLines[2], MAX_SIGN_LINE_LEN),
          cleanStr(rawLines[3], MAX_SIGN_LINE_LEN)
        ]
      };
    }

    if (type === 'campfire') {
      var cfRaw = Array.isArray(raw.slots) ? raw.slots : [];
      var cfSlots = [];
      for (var i = 0; i < Math.min(4, cfRaw.length); i++) {
        var entry = cfRaw[i];
        if (!entry || typeof entry !== 'object') {
          cfSlots.push(null);
          continue;
        }
        var cid = Math.floor(Number(entry.id));
        if (!isFinite(cid) || cid < 1 || cid > 9999) {
          cfSlots.push(null);
          continue;
        }
        cfSlots.push({
          id: cid,
          cookTime: clamp(round3(Number(entry.cookTime) || 0), 0, 60)
        });
      }
      return { type: 'campfire', slots: cfSlots };
    }

    return null;
  }

  function serializeBlockEntity(raw, opts) {
    var maxBytes = (opts && typeof opts.maxBytes === 'number' && opts.maxBytes > 128)
      ? opts.maxBytes
      : MAX_BE_PAYLOAD_BYTES;
    var normalized = buildNormalizedBlockEntity(raw, false);
    if (!normalized) return null;
    var json = JSON.stringify(normalized);
    if (json.length <= maxBytes) return normalized;

    // Fallback: strip optional customName/enchants to guarantee payload cap compliance
    var compact = buildNormalizedBlockEntity(raw, true);
    if (!compact) return null;
    if (JSON.stringify(compact).length <= maxBytes) return compact;

    // Hard cap safety: truncate trailing slots if still somehow oversized
    if (Array.isArray(compact.slots)) {
      for (var i = compact.slots.length - 1; i >= 0 && JSON.stringify(compact).length > maxBytes; i--) {
        compact.slots[i] = null;
      }
    }
    return compact;
  }

  function deserializeBlockEntity(raw) {
    return serializeBlockEntity(raw);
  }

  function hashBlockEntity(raw) {
    var ser = serializeBlockEntity(raw);
    return ser ? JSON.stringify(ser) : '';
  }

  function compareInventorySlotMeta(slot, itemId, enchants, customName, durability) {
    if (!slot || slot.id !== itemId || (slot.count | 0) <= 0) return false;
    if (typeof durability === 'number' && slot.durability !== durability) return false;
    if (customName && (slot.customName || '') !== customName) return false;
    if (enchants && JSON.stringify(sanitizeEnchants(slot.enchants)) !== JSON.stringify(sanitizeEnchants(enchants))) {
      return false;
    }
    return true;
  }

  function removeItemFromPlayerInventory(player, itemId, count, meta) {
    if (!player || !player.inventory || !itemId || count <= 0) return 0;
    var remaining = Math.floor(count);
    var removed = 0;
    var inv = player.inventory;
    var enchants = meta && meta.enchants ? meta.enchants : null;
    var customName = meta && meta.customName ? meta.customName : '';
    var durability = (meta && typeof meta.durability === 'number') ? meta.durability : undefined;

    function takeFromArray(arr, strictMeta) {
      if (!Array.isArray(arr)) return;
      for (var i = arr.length - 1; i >= 0 && remaining > 0; i--) {
        var s = arr[i];
        if (!s || s.id !== itemId || (s.count | 0) <= 0) continue;
        if (strictMeta && !compareInventorySlotMeta(s, itemId, enchants, customName, durability)) continue;
        var take = Math.min(remaining, s.count | 0);
        s.count -= take;
        remaining -= take;
        removed += take;
        if (s.count <= 0) arr[i] = null;
      }
    }

    takeFromArray(inv.slots, true);
    if (remaining > 0 && inv.offhand && compareInventorySlotMeta(inv.offhand, itemId, enchants, customName, durability)) {
      var takeOff = Math.min(remaining, inv.offhand.count | 0);
      inv.offhand.count -= takeOff;
      remaining -= takeOff;
      removed += takeOff;
      if (inv.offhand.count <= 0) inv.offhand = null;
    }
    if (remaining > 0) {
      takeFromArray(inv.slots, false);
    }
    if (removed > 0) {
      inv.dirty = true;
    }
    return removed;
  }

  // ===========================================================================
  // Global MC.Fluids & MC.BlockPhysics Delegation Wrappers (Multi-World Safe)
  // ===========================================================================

  function getControllerForWorld(world) {
    if (!world) return null;
    if (worldControllerMap && worldControllerMap.has(world)) {
      return worldControllerMap.get(world);
    }
    if (world._mpCoopController) return world._mpCoopController;
    return null;
  }

  function ensureGlobalFluidsWrapped() {
    if (globalFluidsPatched || !MC.Fluids) return;
    globalFluidsPatched = true;
    var F = MC.Fluids;

    var hostAuthoritativeFns = ['tick', 'onBlockChanged', 'checkReactionsAt', 'tryMeltIceAt'];
    for (var i = 0; i < hostAuthoritativeFns.length; i++) {
      (function (fnName) {
        if (typeof F[fnName] !== 'function') return;
        var orig = F[fnName];
        F[fnName] = function (world) {
          var ctrl = getControllerForWorld(world);
          if (!ctrl || !ctrl.isConnected()) {
            return orig.apply(F, arguments);
          }
          if (!ctrl.isHost()) {
            // Guest defers authoritative fluid simulation to host
            return fnName === 'checkReactionsAt' ? 0 : (fnName === 'tryMeltIceAt' ? false : undefined);
          }
          var args = arguments;
          return ctrl._withPhysicsScope(function () {
            return orig.apply(F, args);
          });
        };
        F[fnName]._mpCoopOrig = orig;
      })(hostAuthoritativeFns[i]);
    }
  }

  function ensureGlobalBlockPhysicsWrapped() {
    if (globalPhysicsPatched || !MC.BlockPhysics) return;
    globalPhysicsPatched = true;
    var BP = MC.BlockPhysics;

    // Wrap defaultEngine methods (world arg index differs per method)
    var eng = BP.defaultEngine;
    if (eng) {
      if (typeof eng.tick === 'function') {
        var origTick = eng.tick;
        eng.tick = function (dt, world, playerPos, ctx) {
          var ctrl = getControllerForWorld(world);
          if (!ctrl || !ctrl.isConnected()) return origTick.apply(this, arguments);
          if (!ctrl.isHost()) return;
          var self = this;
          var args = arguments;
          return ctrl._withPhysicsScope(function () {
            return origTick.apply(self, args);
          });
        };
        eng.tick._mpCoopOrig = origTick;
      }

      var engWorldFirst = ['onBlockChanged', 'propagateBlockUpdates', 'checkGravityAt'];
      for (var j = 0; j < engWorldFirst.length; j++) {
        (function (fnName) {
          if (typeof eng[fnName] !== 'function') return;
          var orig = eng[fnName];
          eng[fnName] = function (world) {
            var ctrl = getControllerForWorld(world);
            if (!ctrl || !ctrl.isConnected()) return orig.apply(this, arguments);
            if (!ctrl.isHost()) return fnName === 'propagateBlockUpdates' ? 0 : false;
            var self = this;
            var args = arguments;
            return ctrl._withPhysicsScope(function () {
              return orig.apply(self, args);
            });
          };
          eng[fnName]._mpCoopOrig = orig;
        })(engWorldFirst[j]);
      }
    }

    // Wrap standalone BP helpers (world is arg 0)
    var bpWorldFirst = ['executeExplosion', 'absorbWaterWithSponge', 'growSapling', 'tickLeafDecayAt', 'tickRandomBlock', 'tickFireAt'];
    for (var k = 0; k < bpWorldFirst.length; k++) {
      (function (fnName) {
        if (typeof BP[fnName] !== 'function') return;
        var orig = BP[fnName];
        BP[fnName] = function (world) {
          var ctrl = getControllerForWorld(world);
          if (!ctrl || !ctrl.isConnected()) return orig.apply(BP, arguments);
          if (!ctrl.isHost()) {
            if (fnName === 'absorbWaterWithSponge') return { absorbed: 0, driedInNether: false };
            return false;
          }
          var args = arguments;
          return ctrl._withPhysicsScope(function () {
            return orig.apply(BP, args);
          });
        };
        BP[fnName]._mpCoopOrig = orig;
      })(bpWorldFirst[k]);
    }
  }

  // ===========================================================================
  // CoopSyncController
  // ===========================================================================

  function CoopSyncController(game, opts) {
    opts = opts || {};
    this._game = game || null;
    this._mp = opts.multiplayer || MC.Multiplayer || null;
    this._transport = opts.transport || null;
    this._nowFn = typeof opts.now === 'function' ? opts.now : nowMs;
    this._sleepRatio = (typeof opts.sleepRatio === 'number' && opts.sleepRatio > 0 && opts.sleepRatio <= 1)
      ? opts.sleepRatio
      : 1.0;
    this._sleepSkipDelaySec = (typeof opts.sleepSkipDelaySec === 'number' && opts.sleepSkipDelaySec >= 0)
      ? opts.sleepSkipDelaySec
      : SLEEP_SKIP_DELAY_SEC;
    this._clockSyncIntervalMs = (typeof opts.clockSyncIntervalMs === 'number' && opts.clockSyncIntervalMs > 0)
      ? opts.clockSyncIntervalMs
      : CLOCK_SYNC_INTERVAL_MS;

    // Echo-loop & physics broadcast state
    this._remoteApplyDepth = 0;
    this._physicsScopeDepth = 0;
    this._physicsBatch = Object.create(null);
    this._physicsBatchOrder = [];

    // Clock & weather sync state
    this._lastEmittedClock = { emitted: false, dayTime: 0.14, dayCount: 1, weather: 'clear', atMs: 0 };
    this._targetClock = { hasTarget: false, dayTime: 0.14, dayCount: 1, weather: 'clear', receivedAtMs: 0 };

    // Collaborative sleep state
    this._sleepingPeers = new Map(); // peerId -> { peerId, name, bedPos, dim, enteredAt }
    this._localSleeping = false;
    this._localBedPos = null;
    this._sleepSkipPending = false;
    this._sleepSkipElapsed = 0;
    this._lastSleepActionbar = '';

    // Block entity sync state: fullKey -> { rev, peerId, hash, updatedAt }
    this._beRevisions = new Map();
    this._modalScanAccum = 0;
    this._hostBeSyncAccum = 0;

    // Shared drop sync state
    this._dropSeq = 0;
    this._dropsByNetId = new Map();      // dropId -> { drop, dim, ownerPeerId, itemId, count, meta, spawnedAt }
    this._claimedDrops = new Map();      // dropId -> { claimerPeerId, claimedAt, authoritative }
    this._localPendingClaims = new Map();// dropId -> { claimerPeerId, claimedAt, itemId, count, meta, resolved }

    // Subscriptions & wrappers for clean detach
    this._unsubs = [];
    this._wrappedWorld = null;
    this._wrappedEntities = null;
    this._wrappedUi = null;
    this._wrappedGameSleep = false;

    // Telemetry counters (handy for diagnostics & tests)
    this._stats = {
      clockSent: 0,
      clockReceived: 0,
      sleepSkips: 0,
      blockEntitiesSent: 0,
      blockEntitiesApplied: 0,
      blockEntitiesRejected: 0,
      dropsSpawned: 0,
      dropsClaimed: 0,
      dropRollbacks: 0,
      physicsBlocksBroadcast: 0,
      physicsEchoSuppressed: 0
    };

    this._bindMultiplayer();
    if (this._game) {
      this._attachToGameObjects(this._game);
    }
  }

  // ---------------------------------------------------------------------------
  // Connection & Transport Helpers
  // ---------------------------------------------------------------------------

  CoopSyncController.prototype._getMp = function () {
    return this._mp || MC.Multiplayer || null;
  };

  CoopSyncController.prototype.isConnected = function () {
    var mp = this._getMp();
    return Boolean(mp && typeof mp.isConnected === 'function' && mp.isConnected());
  };

  CoopSyncController.prototype.isHost = function () {
    var mp = this._getMp();
    return Boolean(mp && typeof mp.isConnected === 'function' && mp.isConnected() &&
      typeof mp.isHost === 'function' && mp.isHost());
  };

  CoopSyncController.prototype.getLocalPeerId = function () {
    var mp = this._getMp();
    if (mp) {
      if (typeof mp.getPeerId === 'function') {
        var pid = mp.getPeerId();
        if (pid) return String(pid);
      }
      if (typeof mp.getPlayerId === 'function') {
        var plId = mp.getPlayerId();
        if (plId) return String(plId);
      }
    }
    return 'local';
  };

  CoopSyncController.prototype.getLocalPlayerName = function () {
    var mp = this._getMp();
    if (mp && typeof mp.getStatus === 'function') {
      var st = mp.getStatus();
      if (st && st.playerName) return String(st.playerName);
    }
    if (this._game && this._game.player && this._game.player.name) {
      return String(this._game.player.name);
    }
    return 'Player';
  };

  CoopSyncController.prototype.isApplyingRemote = function () {
    return this._remoteApplyDepth > 0;
  };

  CoopSyncController.prototype.withRemoteApply = function (fn) {
    this._remoteApplyDepth++;
    try {
      return fn();
    } finally {
      this._remoteApplyDepth = Math.max(0, this._remoteApplyDepth - 1);
    }
  };

  CoopSyncController.prototype._withPhysicsScope = function (fn) {
    this._physicsScopeDepth++;
    try {
      return fn();
    } finally {
      this._physicsScopeDepth = Math.max(0, this._physicsScopeDepth - 1);
      if (this._physicsScopeDepth === 0) {
        this.flushPhysicsBroadcasts();
      }
    }
  };

  CoopSyncController.prototype._sendEvent = function (type, payload) {
    if (!this.isConnected()) return false;
    var safePayload = (payload && typeof payload === 'object') ? payload : {};
    if (this._transport && typeof this._transport.send === 'function') {
      this._transport.send(type, safePayload);
      return true;
    }
    var mp = this._getMp();
    if (!mp) return false;
    if (typeof mp.sendCoopEvent === 'function') {
      return Boolean(mp.sendCoopEvent(type, safePayload));
    }
    if (typeof mp.sendEvent === 'function') {
      return Boolean(mp.sendEvent(type, safePayload));
    }
    if (type === EVENT_TYPES.BLOCK_ENTITY_UPDATE && typeof mp.sendBlockEntityUpdate === 'function') {
      return Boolean(mp.sendBlockEntityUpdate(safePayload));
    }
    if (typeof mp.broadcastMinigame === 'function') {
      return Boolean(mp.broadcastMinigame(COOP_PREFIX + type, safePayload));
    }
    return false;
  };

  CoopSyncController.prototype._sendBlockChange = function (dim, x, y, z, id, meta) {
    if (!this.isConnected()) return false;
    if (this._transport && typeof this._transport.sendBlockChange === 'function') {
      this._transport.sendBlockChange(dim, x, y, z, id, meta);
      return true;
    }
    var mp = this._getMp();
    if (!mp) return false;
    if (typeof mp.sendBlockChange === 'function') {
      return Boolean(mp.sendBlockChange(dim, x, y, z, id, meta));
    }
    if (typeof mp.sendBlockEdit === 'function') {
      return Boolean(mp.sendBlockEdit(dim, x, y, z, id, meta));
    }
    return false;
  };

  CoopSyncController.prototype._bindMultiplayer = function () {
    var mp = this._getMp();
    if (!mp) return;
    var self = this;

    if (typeof mp.onCoopEvent === 'function') {
      this._unsubs.push(mp.onCoopEvent(function (ev) {
        self.handleIncomingEvent(ev);
      }));
    }
    if (typeof mp.onBlockEntity === 'function') {
      this._unsubs.push(mp.onBlockEntity(function (ev) {
        self.handleIncomingEvent({
          type: EVENT_TYPES.BLOCK_ENTITY_UPDATE,
          senderId: (ev && (ev.senderId || ev.peerId)) || '',
          payload: ev && ev.payload ? ev.payload : ev
        });
      }));
    }
    if (typeof mp.onMinigame === 'function') {
      this._unsubs.push(mp.onMinigame(function (evt) {
        if (!evt || typeof evt.subType !== 'string') return;
        if (evt.subType.indexOf(COOP_PREFIX) !== 0) return;
        var coopType = evt.subType.slice(COOP_PREFIX.length);
        self.handleIncomingEvent({
          type: coopType,
          senderId: evt.peerId || evt.playerId || '',
          payload: evt.payload || {}
        });
      }));
    }
    if (typeof mp.onWelcome === 'function') {
      this._unsubs.push(mp.onWelcome(function (welcome) {
        self.handleWelcomeSnapshot(welcome);
      }));
    }
    if (typeof mp.onPeerChange === 'function') {
      this._unsubs.push(mp.onPeerChange(function (evt) {
        self._handlePeerChange(evt);
      }));
    }
    if (typeof mp.onRoomClosed === 'function') {
      this._unsubs.push(mp.onRoomClosed(function () {
        self._resetSessionState();
      }));
    }
    if (typeof mp.onStatusChange === 'function') {
      this._unsubs.push(mp.onStatusChange(function (st) {
        if (st && !st.connected) {
          self._resetSessionState();
        }
      }));
    }
  };

  CoopSyncController.prototype._resetSessionState = function () {
    this._sleepingPeers.clear();
    this._localSleeping = false;
    this._localBedPos = null;
    this._sleepSkipPending = false;
    this._sleepSkipElapsed = 0;
    this._lastSleepActionbar = '';
    this._targetClock.hasTarget = false;
    this._lastEmittedClock.emitted = false;
    this._beRevisions.clear();
    this._dropsByNetId.clear();
    this._claimedDrops.clear();
    this._localPendingClaims.clear();
    this._physicsBatch = Object.create(null);
    this._physicsBatchOrder.length = 0;
  };

  // ---------------------------------------------------------------------------
  // Attaching to Game, World, Entities, UI (Idempotent)
  // ---------------------------------------------------------------------------

  CoopSyncController.prototype._attachToGameObjects = function (game) {
    if (!game) return;
    this._game = game;

    if (game.world && game.world !== this._wrappedWorld) {
      this.wrapPhysicsBroadcasts(game.world, game);
      this._wrapWorldBlockEntityHooks(game.world);
    }
    if (game.entities && game.entities !== this._wrappedEntities) {
      this._wrapEntityDrops(game.entities);
    }
    if (game.ui && game.ui !== this._wrappedUi) {
      this._wrapUiContainerHooks(game.ui);
    }
    if (!this._wrappedGameSleep && typeof game.triggerSleep === 'function') {
      this._wrapGameSleep(game);
    }
  };

  CoopSyncController.prototype._wrapGameSleep = function (game) {
    if (game._mpCoopSleepWrapped) return;
    var self = this;
    var origTriggerSleep = game.triggerSleep;
    game.triggerSleep = function (bedPos) {
      if (self.isConnected()) {
        return self.enterBed(bedPos || null);
      }
      return origTriggerSleep.apply(this, arguments);
    };
    game._mpCoopSleepWrapped = true;
    game._mpCoopOrigTriggerSleep = origTriggerSleep;
    this._wrappedGameSleep = true;
  };

  CoopSyncController.prototype._wrapWorldBlockEntityHooks = function (world) {
    if (!world || world._mpCoopBeWrapped) return;
    var self = this;

    if (typeof world.setSignLines === 'function') {
      var origSetSign = world.setSignLines;
      world.setSignLines = function (wx, wy, wz, lines) {
        var res = origSetSign.apply(this, arguments);
        if (!self.isApplyingRemote() && self.isConnected()) {
          self.syncBlockEntity(this.dimension || 'overworld', Math.floor(wx), Math.floor(wy), Math.floor(wz));
        }
        return res;
      };
      world._mpCoopOrigSetSignLines = origSetSign;
    }

    if (typeof world.playJukeboxDisc === 'function') {
      var origPlayDisc = world.playJukeboxDisc;
      world.playJukeboxDisc = function (wx, wy, wz, discId) {
        var res = origPlayDisc.apply(this, arguments);
        if (res && !self.isApplyingRemote() && self.isConnected()) {
          self.syncBlockEntity(this.dimension || 'overworld', Math.floor(wx), Math.floor(wy), Math.floor(wz));
        }
        return res;
      };
      world._mpCoopOrigPlayJukeboxDisc = origPlayDisc;
    }

    if (typeof world.ejectJukeboxDisc === 'function') {
      var origEjectDisc = world.ejectJukeboxDisc;
      world.ejectJukeboxDisc = function (wx, wy, wz) {
        var discId = origEjectDisc.apply(this, arguments);
        if (discId > 0 && !self.isApplyingRemote() && self.isConnected()) {
          self.notifyBlockEntityRemoved(this.dimension || 'overworld', Math.floor(wx), Math.floor(wy), Math.floor(wz));
        }
        return discId;
      };
      world._mpCoopOrigEjectJukeboxDisc = origEjectDisc;
    }

    if (typeof world.deleteBlockEntity === 'function') {
      var origDelBe = world.deleteBlockEntity;
      world.deleteBlockEntity = function (wx, wy, wz) {
        var ix = Math.floor(wx), iy = Math.floor(wy), iz = Math.floor(wz);
        var had = typeof this.getBlockEntity === 'function' ? Boolean(this.getBlockEntity(ix, iy, iz)) : false;
        var res = origDelBe.apply(this, arguments);
        if (had && !self.isApplyingRemote() && self.isConnected()) {
          self.notifyBlockEntityRemoved(this.dimension || 'overworld', ix, iy, iz);
        }
        return res;
      };
      world._mpCoopOrigDeleteBlockEntity = origDelBe;
    }

    world._mpCoopBeWrapped = true;
  };

  CoopSyncController.prototype._wrapUiContainerHooks = function (ui) {
    if (!ui || ui._mpCoopWrapped) return;
    var self = this;

    if (typeof ui._setSlotItem === 'function') {
      var origSetSlot = ui._setSlotItem;
      ui._setSlotItem = function (container, index, item) {
        var res = origSetSlot.apply(this, arguments);
        if (!self.isApplyingRemote() && self.isConnected() && this.activeBlockPos) {
          if (container === 'chest' || container === 'furnace' ||
              container === 'brewingFuel' || container === 'brewingIng' || container === 'brewingBottle') {
            var pos = this.activeBlockPos;
            var dim = (self._game && self._game.world && self._game.world.dimension) || 'overworld';
            self.syncBlockEntity(dim, pos[0], pos[1], pos[2]);
          }
        }
        return res;
      };
      ui._mpCoopOrigSetSlotItem = origSetSlot;
    }

    if (typeof ui._saveSignEditor === 'function') {
      var origSaveSign = ui._saveSignEditor;
      ui._saveSignEditor = function () {
        var pos = this.activeBlockPos ? this.activeBlockPos.slice() : null;
        var res = origSaveSign.apply(this, arguments);
        if (pos && !self.isApplyingRemote() && self.isConnected()) {
          var dim = (self._game && self._game.world && self._game.world.dimension) || 'overworld';
          self.syncBlockEntity(dim, pos[0], pos[1], pos[2]);
        }
        return res;
      };
      ui._mpCoopOrigSaveSignEditor = origSaveSign;
    }

    ui._mpCoopWrapped = true;
    this._wrappedUi = ui;
  };

  CoopSyncController.prototype._wrapEntityDrops = function (entities) {
    if (!entities || entities._mpCoopWrapped) return;
    var self = this;

    if (typeof entities.spawnDrop === 'function') {
      var origSpawnDrop = entities.spawnDrop;
      entities.spawnDrop = function (x, y, z, itemId, count, opts) {
        var drop = origSpawnDrop.apply(this, arguments);
        if (drop && !self.isApplyingRemote() && self.isConnected()) {
          var dim = (self._game && self._game.world && self._game.world.dimension) || 'overworld';
          self.broadcastDropSpawn(drop, dim);
        }
        return drop;
      };
      entities._mpCoopOrigSpawnDrop = origSpawnDrop;
    }

    if (typeof entities._updateDrops === 'function') {
      var origUpdateDrops = entities._updateDrops;
      entities._updateDrops = function (dt, world, player, playerPos, audio) {
        if (!self.isConnected()) {
          return origUpdateDrops.apply(this, arguments);
        }

        // 1. Purge any drop already claimed remotely before local pickup check runs
        var list = this.drops;
        var preTracked = [];
        if (Array.isArray(list)) {
          for (var i = list.length - 1; i >= 0; i--) {
            var d = list[i];
            if (d && d.netId && self._claimedDrops.has(d.netId)) {
              d.alive = false;
              list.splice(i, 1);
              continue;
            }
            if (d && d.netId) {
              preTracked.push({
                drop: d,
                netId: d.netId,
                itemId: d.itemId,
                count: d.count,
                dim: d.dim || (world && world.dimension) || 'overworld',
                ownerPeerId: d.ownerPeerId || '',
                enchants: d.enchants ? Object.assign({}, d.enchants) : null,
                customName: d.customName || '',
                durability: d.durability
              });
            }
          }
        }

        // 2. Run native drop physics & pickup
        var res = origUpdateDrops.apply(this, arguments);

        // 3. Reconcile removed / decremented networked drops
        for (var j = 0; j < preTracked.length; j++) {
          var rec = preTracked[j];
          var cur = rec.drop;
          var stillPresent = Array.isArray(list) && list.indexOf(cur) !== -1;
          var expired = cur.age >= (cur.maxAge || 300) || cur.y < -16;

          if (!stillPresent || cur.count < rec.count) {
            if (expired) {
              if (rec.ownerPeerId === self.getLocalPeerId() || self.isHost()) {
                self.broadcastDropDespawn(rec.netId, rec.dim, cur.y < -16 ? 'void' : 'expired');
              } else {
                self._dropsByNetId.delete(rec.netId);
              }
            } else if (!stillPresent && cur.count <= 0 && !cur.alive) {
              // Distinguish merge vs player pickup:
              // If player was dead or far away (> 3.0 blocks), it was a drop-stack merge
              var nearPlayer = false;
              if (playerPos && !(player && player.dead)) {
                var pdx = playerPos[0] - cur.x;
                var pdz = playerPos[2] - cur.z;
                var pdy = (playerPos[1] + 0.9) - cur.y;
                nearPlayer = (pdx * pdx + pdy * pdy + pdz * pdz) <= 9.0;
              }
              if (nearPlayer) {
                self.claimDropPickup(rec.netId, rec.count, {
                  dim: rec.dim,
                  itemId: rec.itemId,
                  enchants: rec.enchants,
                  customName: rec.customName,
                  durability: rec.durability,
                  alreadyAddedToInventory: true
                });
              } else if (rec.ownerPeerId === self.getLocalPeerId() || self.isHost()) {
                self.broadcastDropDespawn(rec.netId, rec.dim, 'merged');
              } else {
                self._dropsByNetId.delete(rec.netId);
              }
            } else if (cur.count < rec.count) {
              // Partial pickup
              var taken = rec.count - cur.count;
              self.claimDropPickup(rec.netId, taken, {
                dim: rec.dim,
                itemId: rec.itemId,
                enchants: rec.enchants,
                customName: rec.customName,
                durability: rec.durability,
                partial: true,
                alreadyAddedToInventory: true
              });
            }
          }
        }

        return res;
      };
      entities._mpCoopOrigUpdateDrops = origUpdateDrops;
    }

    entities._mpCoopWrapped = true;
    this._wrappedEntities = entities;
  };

  // ===========================================================================
  // 1. Continuous Day/Night Clock, Weather & Collaborative Sleep Sync
  // ===========================================================================

  CoopSyncController.prototype._mirrorClockToWorld = function () {
    var game = this._game;
    if (!game || !game.world) return;
    game.world.dayTime = normalizeDayTime(game.dayTime);
    game.world.dayCount = Math.max(1, Math.floor(Number(game.dayCount) || 1));
    game.world.weather = normalizeWeather(game.weather);
  };

  CoopSyncController.prototype.broadcastClockState = function (force) {
    var game = this._game;
    if (!game || !this.isHost()) return false;
    var now = this._nowFn();
    var dayTime = normalizeDayTime(game.dayTime);
    var dayCount = Math.max(1, Math.floor(Number(game.dayCount) || 1));
    var weather = normalizeWeather(game.weather);

    this._mirrorClockToWorld();

    var last = this._lastEmittedClock;
    var elapsedMs = last.emitted ? Math.max(0, now - last.atMs) : this._clockSyncIntervalMs;
    var expectedDayTime = last.emitted
      ? normalizeDayTime(last.dayTime + (elapsedMs / 1000) / DAY_CYCLE_SEC)
      : dayTime;
    var jumpTicks = Math.abs(shortestDayTimeDiff(expectedDayTime, dayTime)) * TICKS_PER_DAY;

    var shouldEmit = Boolean(force) ||
      !last.emitted ||
      last.weather !== weather ||
      last.dayCount !== dayCount ||
      jumpTicks > CLOCK_JUMP_BROADCAST_TICKS ||
      elapsedMs >= this._clockSyncIntervalMs;

    if (!shouldEmit) return false;

    last.emitted = true;
    last.dayTime = dayTime;
    last.dayCount = dayCount;
    last.weather = weather;
    last.atMs = now;
    this._stats.clockSent++;

    return this._sendEvent(EVENT_TYPES.CLOCK_SYNC, {
      dayTime: dayTime,
      dayCount: dayCount,
      weather: weather,
      ticks: Math.round(dayTime * TICKS_PER_DAY) % TICKS_PER_DAY,
      ts: now
    });
  };

  CoopSyncController.prototype._ingestRoomMetadataClock = function () {
    if (this.isHost() || !this.isConnected()) return;
    var mp = this._getMp();
    var sess = mp && mp._defaultSession ? mp._defaultSession : mp;
    if (!sess) return;
    if (typeof sess._worldTime === 'number' && isFinite(sess._worldTime)) {
      if (!this._targetClock.hasTarget) {
        this._targetClock.hasTarget = true;
        this._targetClock.dayTime = normalizeDayTime(sess._worldTime);
        this._targetClock.dayCount = Math.max(1, Math.floor(Number(sess._dayCount) || 1));
        this._targetClock.weather = normalizeWeather(sess._weather);
        this._targetClock.receivedAtMs = this._nowFn();
      } else {
        // Only adopt room metadata when newer than our last explicit clock_sync or weather/dayCount changed
        var metaW = normalizeWeather(sess._weather);
        var metaD = Math.max(1, Math.floor(Number(sess._dayCount) || 1));
        var staleMs = this._nowFn() - this._targetClock.receivedAtMs;
        if (staleMs > this._clockSyncIntervalMs * 1.5 || metaW !== this._targetClock.weather || metaD !== this._targetClock.dayCount) {
          this._targetClock.dayTime = normalizeDayTime(sess._worldTime);
          this._targetClock.dayCount = metaD;
          this._targetClock.weather = metaW;
          this._targetClock.receivedAtMs = this._nowFn();
        }
      }
    }
  };

  CoopSyncController.prototype._tickClockSync = function (dt) {
    var game = this._game;
    if (!game || !this.isConnected()) return;

    if (this.isHost()) {
      this._mirrorClockToWorld();
      this.broadcastClockState(false);
      return;
    }

    // Guest: read room metadata fallback and smoothly converge toward host clock/weather
    this._ingestRoomMetadataClock();
    if (!this._targetClock.hasTarget) return;

    var doDaylight = !game.gamerules || game.gamerules.doDaylightCycle !== false;
    if (doDaylight && dt > 0) {
      this._targetClock.dayTime = normalizeDayTime(this._targetClock.dayTime + dt / DAY_CYCLE_SEC);
    }

    var conv = convergeDayTime(game.dayTime, this._targetClock.dayTime, dt);
    game.dayTime = conv.dayTime;
    game.dayCount = this._targetClock.dayCount;
    game.weather = this._targetClock.weather;
    // Prevent guest local random weather cycle from flipping out of sync with host
    if (typeof game.weatherTimer === 'number' && game.weatherTimer < 120) {
      game.weatherTimer = 240;
    }
    this._mirrorClockToWorld();
  };

  CoopSyncController.prototype._handleClockSyncEvent = function (payload) {
    if (!payload || typeof payload !== 'object') return;
    if (this.isHost()) return; // Host is authoritative for clock/weather
    var now = this._nowFn();
    var targetTime = typeof payload.dayTime === 'number' && isFinite(payload.dayTime)
      ? normalizeDayTime(payload.dayTime)
      : (typeof payload.ticks === 'number' && isFinite(payload.ticks) ? ticksToDayTime(payload.ticks) : null);
    if (targetTime === null) return;

    this._targetClock.hasTarget = true;
    this._targetClock.dayTime = targetTime;
    if (typeof payload.dayCount === 'number' && isFinite(payload.dayCount) && payload.dayCount >= 1) {
      this._targetClock.dayCount = Math.floor(payload.dayCount);
    }
    if (payload.weather) {
      this._targetClock.weather = normalizeWeather(payload.weather);
    }
    this._targetClock.receivedAtMs = now;
    this._stats.clockReceived++;

    // Immediate snap if diff > 400 ticks, and immediate weather/dayCount application
    var game = this._game;
    if (game) {
      var diffTicks = Math.abs(shortestDayTimeDiff(game.dayTime, targetTime)) * TICKS_PER_DAY;
      if (diffTicks > CLOCK_SNAP_TICKS) {
        game.dayTime = targetTime;
      }
      game.dayCount = this._targetClock.dayCount;
      game.weather = this._targetClock.weather;
      this._mirrorClockToWorld();
    }
  };

  // --- Collaborative Sleep ---

  CoopSyncController.prototype._getOverworldPlayerIds = function () {
    var ids = [];
    var seen = Object.create(null);
    var game = this._game;
    var localId = this.getLocalPeerId();
    var localDim = (game && game.world && game.world.dimension) ? normalizeDim(game.world.dimension) : 'overworld';
    var localAlive = !(game && game.player && game.player.dead);

    if (localDim === 'overworld' && localAlive) {
      ids.push(localId);
      seen[localId] = true;
    }

    var mp = this._getMp();
    if (mp) {
      var remoteList = typeof mp.getRemotePlayers === 'function'
        ? mp.getRemotePlayers('overworld')
        : (typeof mp.getPeerList === 'function' ? mp.getPeerList() : []);
      if (Array.isArray(remoteList)) {
        for (var i = 0; i < remoteList.length; i++) {
          var p = remoteList[i];
          if (!p) continue;
          var pDim = normalizeDim(p.dimension || 'overworld');
          if (pDim !== 'overworld') continue;
          var pid = String(p.playerId || p.peerId || p.id || '');
          if (!pid || seen[pid]) continue;
          seen[pid] = true;
          ids.push(pid);
        }
      }
    }
    return ids;
  };

  CoopSyncController.prototype.getSleepStatus = function () {
    var overworldIds = this._getOverworldPlayerIds();
    var overworldSet = Object.create(null);
    for (var i = 0; i < overworldIds.length; i++) overworldSet[overworldIds[i]] = true;

    var sleepingIds = [];
    this._sleepingPeers.forEach(function (entry, pid) {
      if (overworldSet[pid]) sleepingIds.push(pid);
    });

    var total = Math.max(1, overworldIds.length);
    var count = sleepingIds.length;
    var required = Math.max(1, Math.ceil(total * this._sleepRatio));
    var readyToSkip = count > 0 && count >= required;
    var message = '';
    if (count > 0) {
      message = readyToSkip
        ? (count + '/' + total + ' players sleeping \u2014 skipping to morning')
        : (count + '/' + total + ' players sleeping');
    }

    return {
      sleepingCount: count,
      totalOverworld: total,
      requiredCount: required,
      readyToSkip: readyToSkip,
      localSleeping: this._localSleeping,
      sleepingPeerIds: sleepingIds,
      message: message
    };
  };

  CoopSyncController.prototype._showActionbar = function (text) {
    var game = this._game;
    if (!game || !game.ui || !text) return;
    if (typeof game.ui.showActionbar === 'function') {
      game.ui.showActionbar(text, false);
    } else if (typeof game.ui.showToast === 'function') {
      game.ui.showToast(text);
    }
  };

  CoopSyncController.prototype._refreshSleepHudAndEvaluate = function () {
    var status = this.getSleepStatus();
    if (status.message && status.message !== this._lastSleepActionbar) {
      this._lastSleepActionbar = status.message;
      this._showActionbar(status.message);
    } else if (!status.message) {
      this._lastSleepActionbar = '';
    }

    if (this.isHost()) {
      if (status.readyToSkip) {
        if (!this._sleepSkipPending) {
          this._sleepSkipPending = true;
          this._sleepSkipElapsed = 0;
          if (this._sleepSkipDelaySec <= 0) {
            this._executeHostSleepSkip(status);
          }
        }
      } else {
        this._sleepSkipPending = false;
        this._sleepSkipElapsed = 0;
      }
    }
    return status;
  };

  CoopSyncController.prototype.enterBed = function (bedPos) {
    var game = this._game;
    if (!game || !game.player || game.isPreview) return false;
    var dim = (game.world && game.world.dimension) ? normalizeDim(game.world.dimension) : 'overworld';
    if (dim !== 'overworld') return false;

    var dtNorm = normalizeDayTime(game.dayTime);
    var isNight = dtNorm >= 0.5;
    var isStorm = normalizeWeather(game.weather) === 'thunder';
    if (!isNight && !isStorm) {
      if (game.ui && typeof game.ui.addChatMessage === 'function') {
        game.ui.addChatMessage('You can only sleep at night or during a thunderstorm.', 'sys');
      }
      return false;
    }

    var localId = this.getLocalPeerId();
    var pos = Array.isArray(bedPos) && bedPos.length >= 3
      ? [Math.floor(bedPos[0]), Math.floor(bedPos[1]), Math.floor(bedPos[2])]
      : [Math.floor(game.player.x || 0), Math.floor(game.player.y || 0), Math.floor(game.player.z || 0)];

    this._localSleeping = true;
    this._localBedPos = pos;
    game._mpSleeping = true;
    game._sleepAlpha = Math.max(game._sleepAlpha || 0, 0.45);

    this._sleepingPeers.set(localId, {
      peerId: localId,
      name: this.getLocalPlayerName(),
      bedPos: pos,
      dim: 'overworld',
      enteredAt: this._nowFn()
    });

    if (game.audio && typeof game.audio.playSleep === 'function') {
      try { game.audio.playSleep(); } catch (_) {}
    }

    this._sendEvent(EVENT_TYPES.SLEEP_STATE, {
      peerId: localId,
      name: this.getLocalPlayerName(),
      sleeping: true,
      bedPos: pos,
      dim: 'overworld'
    });

    this._refreshSleepHudAndEvaluate();
    return true;
  };

  CoopSyncController.prototype.leaveBed = function () {
    if (!this._localSleeping) return false;
    var localId = this.getLocalPeerId();
    this._localSleeping = false;
    this._localBedPos = null;
    this._sleepingPeers.delete(localId);

    var game = this._game;
    if (game) {
      game._mpSleeping = false;
      game._sleepAlpha = 0;
      if (game.player) game.player.sleepFade = 0;
    }

    this._sendEvent(EVENT_TYPES.SLEEP_STATE, {
      peerId: localId,
      name: this.getLocalPlayerName(),
      sleeping: false,
      dim: 'overworld'
    });

    this._refreshSleepHudAndEvaluate();
    return true;
  };

  CoopSyncController.prototype._executeHostSleepSkip = function (status) {
    var game = this._game;
    if (!game || !this.isHost()) return;

    var nextDayCount = Math.max(1, Math.floor(Number(game.dayCount) || 1)) + 1;
    var sleepers = status ? status.sleepingCount : this._sleepingPeers.size;
    var totalOverworld = status ? status.totalOverworld : Math.max(1, this._getOverworldPlayerIds().length);

    game.dayTime = 0;
    game.dayCount = nextDayCount;
    game.weather = 'clear';
    game.weatherTimer = 240;
    this._mirrorClockToWorld();

    this._wakeLocalPlayerCleanly(true);
    this._sleepingPeers.clear();
    this._sleepSkipPending = false;
    this._sleepSkipElapsed = 0;
    this._lastSleepActionbar = '';
    this._stats.sleepSkips++;

    this._sendEvent(EVENT_TYPES.SLEEP_SKIP, {
      dayTime: 0,
      dayCount: nextDayCount,
      weather: 'clear',
      sleepers: sleepers,
      totalOverworld: totalOverworld
    });
    this.broadcastClockState(true);
  };

  CoopSyncController.prototype._wakeLocalPlayerCleanly = function (wasSleepingHeal) {
    var game = this._game;
    var shouldHeal = Boolean(wasSleepingHeal && this._localSleeping);
    this._localSleeping = false;
    this._localBedPos = null;
    if (!game) return;
    game._mpSleeping = false;
    game._sleepState = null;
    game._sleepAlpha = 0;
    if (game.player) {
      game.player.sleepFade = 0;
      if (shouldHeal && !game.player.dead) {
        if (typeof game.player.heal === 'function') {
          game.player.heal(4);
        } else if (typeof game.player.health === 'number') {
          game.player.health = Math.min(game.player.maxHealth || 20, game.player.health + 4);
        }
      }
    }
    if (game.ui && typeof game.ui.addChatMessage === 'function') {
      game.ui.addChatMessage('Slept until dawn!', 'sys');
    }
  };

  CoopSyncController.prototype._handleSleepStateEvent = function (senderId, payload) {
    if (!payload || typeof payload !== 'object') return;
    var pid = String(payload.peerId || senderId || '');
    if (!pid || pid === this.getLocalPeerId()) return;

    if (payload.sleeping) {
      this._sleepingPeers.set(pid, {
        peerId: pid,
        name: cleanStr(payload.name || 'Player', 32),
        bedPos: Array.isArray(payload.bedPos) ? payload.bedPos.slice(0, 3) : null,
        dim: normalizeDim(payload.dim || 'overworld'),
        enteredAt: this._nowFn()
      });
    } else {
      this._sleepingPeers.delete(pid);
    }
    this._refreshSleepHudAndEvaluate();
  };

  CoopSyncController.prototype._handleSleepSkipEvent = function (payload) {
    if (!payload || typeof payload !== 'object') return;
    var game = this._game;
    var nextDayTime = typeof payload.dayTime === 'number' && isFinite(payload.dayTime)
      ? normalizeDayTime(payload.dayTime)
      : 0;
    var nextDayCount = (typeof payload.dayCount === 'number' && isFinite(payload.dayCount) && payload.dayCount >= 1)
      ? Math.floor(payload.dayCount)
      : (game ? (Math.floor(Number(game.dayCount) || 1) + 1) : 2);
    var nextWeather = normalizeWeather(payload.weather || 'clear');

    if (payload.sleepers && payload.totalOverworld) {
      this._showActionbar(payload.sleepers + '/' + payload.totalOverworld + ' players sleeping \u2014 skipping to morning');
    }

    this._targetClock.hasTarget = true;
    this._targetClock.dayTime = nextDayTime;
    this._targetClock.dayCount = nextDayCount;
    this._targetClock.weather = nextWeather;
    this._targetClock.receivedAtMs = this._nowFn();

    if (game) {
      game.dayTime = nextDayTime;
      game.dayCount = nextDayCount;
      game.weather = nextWeather;
      game.weatherTimer = 240;
      this._mirrorClockToWorld();
    }

    this._wakeLocalPlayerCleanly(true);
    this._sleepingPeers.clear();
    this._sleepSkipPending = false;
    this._sleepSkipElapsed = 0;
    this._lastSleepActionbar = '';
    this._stats.sleepSkips++;
  };

  CoopSyncController.prototype._tickSleep = function (dt) {
    var game = this._game;
    if (!this.isConnected()) return;

    // Auto-cancel local sleep if player died, switched dimensions, or moved away from bed
    if (this._localSleeping && game && game.player) {
      var curDim = (game.world && game.world.dimension) ? normalizeDim(game.world.dimension) : 'overworld';
      if (game.player.dead || curDim !== 'overworld') {
        this.leaveBed();
        return;
      }
      if (this._localBedPos && !this._sleepSkipPending) {
        var dx = (game.player.x || 0) - this._localBedPos[0];
        var dz = (game.player.z || 0) - this._localBedPos[2];
        if (dx * dx + dz * dz > 16.0) {
          this.leaveBed();
          return;
        }
      }
    }

    if (this.isHost() && this._sleepSkipPending) {
      var status = this.getSleepStatus();
      if (!status.readyToSkip) {
        this._sleepSkipPending = false;
        this._sleepSkipElapsed = 0;
        return;
      }
      this._sleepSkipElapsed += dt;
      if (game && this._localSleeping) {
        var ratio = this._sleepSkipDelaySec > 0 ? clamp(this._sleepSkipElapsed / this._sleepSkipDelaySec, 0, 1) : 1;
        game._sleepAlpha = 0.45 + ratio * 0.55;
      }
      if (this._sleepSkipElapsed >= this._sleepSkipDelaySec) {
        this._executeHostSleepSkip(status);
      }
    }
  };

  CoopSyncController.prototype._handlePeerChange = function (evt) {
    if (!evt) return;
    if (evt.type === 'leave') {
      var pid = String(evt.peerId || evt.playerId || '');
      if (pid && this._sleepingPeers.has(pid)) {
        this._sleepingPeers.delete(pid);
      }
    }
    if (this._sleepingPeers.size > 0) {
      this._refreshSleepHudAndEvaluate();
    }
    if (evt.type === 'host_migrated' && this.isHost()) {
      this._lastEmittedClock.emitted = false;
      this.broadcastClockState(true);
    }
  };

  // ===========================================================================
  // 2. Shared Block Entities (Containers & Signs) — Live + Persistent
  // ===========================================================================

  CoopSyncController.prototype._getWorldBlockEntityInDim = function (world, dim, x, y, z) {
    if (!world) return null;
    var targetDim = normalizeDim(dim);
    var curDim = normalizeDim(world.dimension || 'overworld');
    var posKey = Math.floor(x) + ',' + Math.floor(y) + ',' + Math.floor(z);
    if (targetDim === curDim) {
      if (typeof world.getBlockEntity === 'function') return world.getBlockEntity(x, y, z);
      return world.blockEntities && typeof world.blockEntities.get === 'function'
        ? (world.blockEntities.get(posKey) || null)
        : null;
    }
    if (world._dimStores && world._dimStores[targetDim] && world._dimStores[targetDim].blockEntities) {
      return world._dimStores[targetDim].blockEntities.get(posKey) || null;
    }
    return null;
  };

  CoopSyncController.prototype._setWorldBlockEntityInDim = function (world, dim, x, y, z, entityOrNull) {
    if (!world) return false;
    var targetDim = normalizeDim(dim);
    var curDim = normalizeDim(world.dimension || 'overworld');
    var ix = Math.floor(x), iy = Math.floor(y), iz = Math.floor(z);
    var posKey = ix + ',' + iy + ',' + iz;

    if (targetDim === curDim) {
      if (entityOrNull) {
        if (typeof world.setBlockEntity === 'function') {
          world.setBlockEntity(ix, iy, iz, entityOrNull);
        } else if (world.blockEntities && typeof world.blockEntities.set === 'function') {
          world.blockEntities.set(posKey, entityOrNull);
        }
      } else {
        if (typeof world.deleteBlockEntity === 'function') {
          world.deleteBlockEntity(ix, iy, iz);
        } else if (world.blockEntities && typeof world.blockEntities.delete === 'function') {
          world.blockEntities.delete(posKey);
        }
      }
      if (entityOrNull && entityOrNull.type === 'sign') {
        var ch = typeof world.getChunk === 'function' ? world.getChunk(ix >> 4, iz >> 4) : null;
        if (ch) {
          ch.dirty = true;
          ch.urgent = true;
        }
      }
      return true;
    }

    if (world._dimStores && world._dimStores[targetDim]) {
      var store = world._dimStores[targetDim];
      if (!store.blockEntities) store.blockEntities = new Map();
      if (entityOrNull) {
        store.blockEntities.set(posKey, entityOrNull);
        if (entityOrNull.type === 'furnace' && store.furnacePositions) {
          store.furnacePositions.add(posKey);
        }
      } else {
        store.blockEntities.delete(posKey);
        if (store.furnacePositions) store.furnacePositions.delete(posKey);
      }
      return true;
    }
    return false;
  };

  CoopSyncController.prototype.syncBlockEntity = function (dim, x, y, z, explicitEntity) {
    if (!this.isConnected() || this.isApplyingRemote()) return false;
    var ix = Math.floor(Number(x));
    var iy = Math.floor(Number(y));
    var iz = Math.floor(Number(z));
    if (!isValidBlockPos(ix, iy, iz)) return false;

    var targetDim = normalizeDim(dim || (this._game && this._game.world && this._game.world.dimension) || 'overworld');
    var world = this._game ? this._game.world : null;
    var raw = explicitEntity !== undefined ? explicitEntity : this._getWorldBlockEntityInDim(world, targetDim, ix, iy, iz);

    if (!raw) {
      return this.notifyBlockEntityRemoved(targetDim, ix, iy, iz);
    }

    var serialized = serializeBlockEntity(raw);
    if (!serialized) return false;
    var hash = JSON.stringify(serialized);
    var fullKey = makeBlockEntityKey(targetDim, ix, iy, iz);
    var prev = this._beRevisions.get(fullKey);
    if (prev && prev.hash === hash) {
      return false; // No actual change
    }

    var nextRev = prev ? (prev.rev + 1) : 1;
    var localId = this.getLocalPeerId();
    this._beRevisions.set(fullKey, {
      rev: nextRev,
      peerId: localId,
      hash: hash,
      updatedAt: this._nowFn()
    });
    this._stats.blockEntitiesSent++;

    return this._sendEvent(EVENT_TYPES.BLOCK_ENTITY_UPDATE, {
      dim: targetDim,
      x: ix,
      y: iy,
      z: iz,
      key: ix + ',' + iy + ',' + iz,
      rev: nextRev,
      peerId: localId,
      type: serialized.type,
      data: serialized,
      deleted: false
    });
  };

  CoopSyncController.prototype.notifyBlockEntityRemoved = function (dim, x, y, z) {
    if (!this.isConnected() || this.isApplyingRemote()) return false;
    var ix = Math.floor(Number(x));
    var iy = Math.floor(Number(y));
    var iz = Math.floor(Number(z));
    if (!isValidBlockPos(ix, iy, iz)) return false;

    var targetDim = normalizeDim(dim || (this._game && this._game.world && this._game.world.dimension) || 'overworld');
    var fullKey = makeBlockEntityKey(targetDim, ix, iy, iz);
    var prev = this._beRevisions.get(fullKey);
    if (prev && prev.hash === '__DELETED__') return false;

    var nextRev = prev ? (prev.rev + 1) : 1;
    var localId = this.getLocalPeerId();
    this._beRevisions.set(fullKey, {
      rev: nextRev,
      peerId: localId,
      hash: '__DELETED__',
      updatedAt: this._nowFn()
    });
    this._stats.blockEntitiesSent++;

    return this._sendEvent(EVENT_TYPES.BLOCK_ENTITY_UPDATE, {
      dim: targetDim,
      x: ix,
      y: iy,
      z: iz,
      key: ix + ',' + iy + ',' + iz,
      rev: nextRev,
      peerId: localId,
      deleted: true,
      data: null
    });
  };

  CoopSyncController.prototype._refreshLiveUiForBlockEntity = function (dim, x, y, z, entityOrNull) {
    var game = this._game;
    if (!game) return;
    var curDim = (game.world && game.world.dimension) ? normalizeDim(game.world.dimension) : 'overworld';
    if (normalizeDim(dim) !== curDim) return;

    // Refresh 3D sign labels if a sign was updated/removed
    if ((!entityOrNull || entityOrNull.type === 'sign') && game.renderer && typeof game.renderer.refreshSignLabels === 'function') {
      try { game.renderer.refreshSignLabels(); } catch (_) {}
    }

    // Jukebox live audio sync
    if (entityOrNull && entityOrNull.type === 'jukebox') {
      if (entityOrNull.discId > 0 && MC.Audio && typeof MC.Audio.playDisc === 'function') {
        var info = MC.Registry && typeof MC.Registry.getItemInfo === 'function'
          ? MC.Registry.getItemInfo(entityOrNull.discId)
          : null;
        var track = (info && info.disc) || 'cat';
        try { MC.Audio.playDisc(track, x + 0.5, y + 0.5, z + 0.5); } catch (_) {}
      }
    }

    var ui = game.ui;
    if (!ui || !ui.activeBlockPos) return;
    var bp = ui.activeBlockPos;
    if ((bp[0] | 0) !== (x | 0) || (bp[1] | 0) !== (y | 0) || (bp[2] | 0) !== (z | 0)) return;

    if (!entityOrNull) {
      if (typeof ui.closeModal === 'function') {
        try { ui.closeModal(); } catch (_) {}
      }
      return;
    }

    if (typeof ui.markInventoryDirty === 'function') {
      try { ui.markInventoryDirty(); } catch (_) {}
    }
    if (typeof ui._renderModalContents === 'function') {
      try { ui._renderModalContents(); } catch (_) {}
    }
    if (ui.activeModal === 'furnace' && typeof ui.updateLiveFurnace === 'function') {
      try { ui.updateLiveFurnace(); } catch (_) {}
    } else if (ui.activeModal === 'brewing' && typeof ui.updateLiveBrewing === 'function') {
      try { ui.updateLiveBrewing(); } catch (_) {}
    } else if (ui.activeModal === 'sign' && entityOrNull.type === 'sign' && Array.isArray(entityOrNull.lines)) {
      var els = ui.el || {};
      var fields = [els.signLine0, els.signLine1, els.signLine2, els.signLine3];
      for (var i = 0; i < 4; i++) {
        if (fields[i] && typeof fields[i].value === 'string') {
          fields[i].value = entityOrNull.lines[i] || '';
        }
      }
    }
    if (typeof ui.onBlockEntitySynced === 'function') {
      try { ui.onBlockEntitySynced(x, y, z, entityOrNull); } catch (_) {}
    }
  };

  CoopSyncController.prototype.applyRemoteBlockEntityUpdate = function (payload, senderId) {
    if (!payload || typeof payload !== 'object') return { applied: false, reason: 'invalid_payload' };
    var parsed = (payload.x !== undefined && payload.y !== undefined && payload.z !== undefined)
      ? (isValidBlockPos(payload.x, payload.y, payload.z)
        ? {
          dim: normalizeDim(payload.dim || payload.dimension || 'overworld'),
          x: Math.floor(Number(payload.x)),
          y: Math.floor(Number(payload.y)),
          z: Math.floor(Number(payload.z))
        }
        : null)
      : parseBlockEntityKey(payload.key);

    if (!parsed) return { applied: false, reason: 'invalid_coords' };

    var dim = parsed.dim;
    var x = parsed.x, y = parsed.y, z = parsed.z;
    var fullKey = makeBlockEntityKey(dim, x, y, z);
    var incomingRev = Math.max(0, Math.floor(Number(payload.rev) || 0));
    var incomingPeer = String(payload.peerId || senderId || '');
    var existing = this._beRevisions.get(fullKey);

    // Monotonic revision + deterministic peerId tie-breaker
    if (existing) {
      if (incomingRev > 0 && incomingRev < existing.rev) {
        this._stats.blockEntitiesRejected++;
        return { applied: false, reason: 'stale_rev' };
      }
      if (incomingRev === existing.rev) {
        if (incomingPeer === existing.peerId || incomingPeer < existing.peerId) {
          this._stats.blockEntitiesRejected++;
          return { applied: false, reason: 'tie_lost' };
        }
      }
    }

    var deleted = Boolean(payload.deleted || payload.data === null);
    var entity = deleted ? null : deserializeBlockEntity(payload.data || payload);
    if (!deleted && !entity) {
      this._stats.blockEntitiesRejected++;
      return { applied: false, reason: 'invalid_entity' };
    }

    var hash = deleted ? '__DELETED__' : JSON.stringify(entity);
    var appliedRev = incomingRev > 0 ? incomingRev : (existing ? existing.rev + 1 : 1);
    this._beRevisions.set(fullKey, {
      rev: appliedRev,
      peerId: incomingPeer,
      hash: hash,
      updatedAt: this._nowFn()
    });

    var world = this._game ? this._game.world : null;
    var self = this;
    this.withRemoteApply(function () {
      if (world) {
        self._setWorldBlockEntityInDim(world, dim, x, y, z, entity);
      }
    });

    this._stats.blockEntitiesApplied++;
    this._refreshLiveUiForBlockEntity(dim, x, y, z, entity);
    return { applied: true, dim: dim, x: x, y: y, z: z, rev: appliedRev, entity: entity };
  };

  CoopSyncController.prototype.hydrateBlockEntities = function (world, snapshot) {
    var targetWorld = world || (this._game ? this._game.world : null);
    if (!targetWorld || !snapshot) return 0;

    var entries = [];
    if (Array.isArray(snapshot)) {
      entries = snapshot;
    } else if (typeof snapshot === 'object') {
      var keys = Object.keys(snapshot);
      for (var i = 0; i < keys.length; i++) {
        var k = keys[i];
        var val = snapshot[k];
        if (!val || typeof val !== 'object') continue;
        var parsed = parseBlockEntityKey(k);
        if (parsed) {
          entries.push({
            dim: val.dim || parsed.dim,
            x: val.x !== undefined ? val.x : parsed.x,
            y: val.y !== undefined ? val.y : parsed.y,
            z: val.z !== undefined ? val.z : parsed.z,
            rev: val.rev || 1,
            peerId: val.peerId || val.updatedBy || '',
            data: val.data || val
          });
        }
      }
    }

    var count = 0;
    var self = this;
    this.withRemoteApply(function () {
      for (var j = 0; j < entries.length; j++) {
        var e = entries[j];
        if (!e || typeof e !== 'object') continue;
        if (!isValidBlockPos(e.x, e.y, e.z)) continue;
        var dim = normalizeDim(e.dim || e.dimension || 'overworld');
        var ix = Math.floor(Number(e.x));
        var iy = Math.floor(Number(e.y));
        var iz = Math.floor(Number(e.z));
        var entity = deserializeBlockEntity(e.data || e);
        if (!entity) continue;
        var fullKey = makeBlockEntityKey(dim, ix, iy, iz);
        var rev = Math.max(1, Math.floor(Number(e.rev) || 1));
        self._beRevisions.set(fullKey, {
          rev: rev,
          peerId: String(e.peerId || e.updatedBy || ''),
          hash: JSON.stringify(entity),
          updatedAt: self._nowFn()
        });
        self._setWorldBlockEntityInDim(targetWorld, dim, ix, iy, iz, entity);
        count++;
      }
    });

    if (count > 0 && this._game && this._game.renderer && typeof this._game.renderer.refreshSignLabels === 'function') {
      try { this._game.renderer.refreshSignLabels(); } catch (_) {}
    }
    return count;
  };

  CoopSyncController.prototype.exportBlockEntitiesSnapshot = function (world) {
    var targetWorld = world || (this._game ? this._game.world : null);
    if (!targetWorld) return [];
    var out = [];
    var self = this;

    function collectMap(dim, beMap) {
      if (!beMap || typeof beMap.forEach !== 'function') return;
      beMap.forEach(function (be, key) {
        var parsed = parseBlockEntityKey(dim + ':' + key);
        if (!parsed) return;
        var ser = serializeBlockEntity(be);
        if (!ser) return;
        var revRec = self._beRevisions.get(parsed.fullKey);
        out.push({
          dim: dim,
          x: parsed.x,
          y: parsed.y,
          z: parsed.z,
          key: parsed.posKey,
          rev: revRec ? revRec.rev : 1,
          peerId: revRec ? revRec.peerId : self.getLocalPeerId(),
          data: ser
        });
      });
    }

    if (targetWorld._dimStores) {
      var dims = ['overworld', 'nether', 'end'];
      for (var i = 0; i < dims.length; i++) {
        if (targetWorld._dimStores[dims[i]] && targetWorld._dimStores[dims[i]].blockEntities) {
          collectMap(dims[i], targetWorld._dimStores[dims[i]].blockEntities);
        }
      }
    } else if (targetWorld.blockEntities) {
      collectMap(normalizeDim(targetWorld.dimension || 'overworld'), targetWorld.blockEntities);
    }
    return out;
  };

  CoopSyncController.prototype._tickBlockEntityMonitors = function (dt) {
    if (!this.isConnected() || !this._game || !this._game.world) return;
    var game = this._game;
    var world = game.world;
    var curDim = normalizeDim(world.dimension || 'overworld');

    // 1. Poll open container modal at ~6.6 Hz to catch shift-clicks & drag-splits immediately
    if (game.ui && game.ui.activeBlockPos &&
        (game.ui.activeModal === 'chest' || game.ui.activeModal === 'furnace' || game.ui.activeModal === 'brewing')) {
      this._modalScanAccum += dt;
      if (this._modalScanAccum >= ACTIVE_MODAL_SCAN_SEC) {
        this._modalScanAccum = 0;
        var pos = game.ui.activeBlockPos;
        this.syncBlockEntity(curDim, pos[0], pos[1], pos[2]);
      }
    } else {
      this._modalScanAccum = 0;
    }

    // 2. Host periodically syncs actively ticking furnaces, brewing stands, and hoppers
    if (this.isHost() && world.blockEntities && typeof world.blockEntities.forEach === 'function') {
      this._hostBeSyncAccum += dt;
      if (this._hostBeSyncAccum >= HOST_BE_TICK_SYNC_SEC) {
        this._hostBeSyncAccum = 0;
        var self = this;
        world.blockEntities.forEach(function (be, key) {
          if (!be) return;
          if (be.type === 'furnace' || be.type === 'brewing' || be.type === 'hopper') {
            var parsed = parseBlockEntityKey(curDim + ':' + key);
            if (parsed) {
              self.syncBlockEntity(curDim, parsed.x, parsed.y, parsed.z, be);
            }
          }
        });
      }
    }
  };

  // ===========================================================================
  // 3. Shared Q-Dropped Items (drop_spawn, drop_pickup, drop_despawn)
  // ===========================================================================

  CoopSyncController.prototype._pruneClaimedHistory = function () {
    if (this._claimedDrops.size <= MAX_CLAIMED_HISTORY) return;
    var overflow = this._claimedDrops.size - MAX_CLAIMED_HISTORY;
    var iter = this._claimedDrops.keys();
    while (overflow > 0) {
      var n = iter.next();
      if (n.done) break;
      this._claimedDrops.delete(n.value);
      overflow--;
    }
  };

  CoopSyncController.prototype._removeDropEntityByNetId = function (dropId) {
    this._dropsByNetId.delete(dropId);
    var entities = this._game ? this._game.entities : null;
    if (!entities || !Array.isArray(entities.drops)) return false;
    var removed = false;
    for (var i = entities.drops.length - 1; i >= 0; i--) {
      var d = entities.drops[i];
      if (d && (d.netId === dropId || d.dropId === dropId)) {
        d.alive = false;
        entities.drops.splice(i, 1);
        removed = true;
      }
    }
    return removed;
  };

  CoopSyncController.prototype.broadcastDropSpawn = function (drop, dim) {
    if (!drop || !this.isConnected() || this.isApplyingRemote()) return null;
    var localId = this.getLocalPeerId();
    var targetDim = normalizeDim(dim || (this._game && this._game.world && this._game.world.dimension) || 'overworld');
    var dropId = drop.netId || (localId + ':' + (++this._dropSeq));
    drop.netId = dropId;
    drop.dropId = dropId;
    drop.ownerPeerId = drop.ownerPeerId || localId;
    drop.dim = targetDim;

    var itemId = Math.floor(Number(drop.itemId));
    var count = clamp(Math.floor(Number(drop.count) || 1), 1, getMaxStackForItem(itemId));
    if (!isFinite(itemId) || itemId < 1 || itemId > 9999) return null;

    var payload = {
      dropId: dropId,
      ownerPeerId: drop.ownerPeerId,
      dim: targetDim,
      x: round3(drop.x),
      y: round3(drop.y),
      z: round3(drop.z),
      vx: clamp(round3(drop.vx), -30, 30),
      vy: clamp(round3(drop.vy), -30, 30),
      vz: clamp(round3(drop.vz), -30, 30),
      itemId: itemId,
      count: count,
      pickupDelay: clamp(round3(drop.pickupDelay || 0), 0, 10)
    };
    if (typeof drop.durability === 'number' && isFinite(drop.durability)) {
      payload.durability = clamp(Math.floor(drop.durability), 0, 100000);
    }
    var ench = sanitizeEnchants(drop.enchants);
    if (ench) payload.enchants = ench;
    if (typeof drop.customName === 'string' && drop.customName.trim()) {
      payload.customName = cleanStr(drop.customName, MAX_CUSTOM_NAME_LEN);
    }

    this._dropsByNetId.set(dropId, {
      drop: drop,
      dim: targetDim,
      ownerPeerId: drop.ownerPeerId,
      itemId: itemId,
      count: count,
      meta: {
        durability: payload.durability,
        enchants: payload.enchants || null,
        customName: payload.customName || ''
      },
      spawnedAt: this._nowFn()
    });
    this._stats.dropsSpawned++;
    this._sendEvent(EVENT_TYPES.DROP_SPAWN, payload);
    return dropId;
  };

  CoopSyncController.prototype._handleDropSpawnEvent = function (senderId, payload) {
    if (!payload || typeof payload !== 'object') return null;
    var dropId = cleanStr(payload.dropId, 80);
    if (!dropId || this._claimedDrops.has(dropId) || this._dropsByNetId.has(dropId)) return null;
    if (this._dropsByNetId.size >= MAX_NET_DROPS) return null;

    var itemId = Math.floor(Number(payload.itemId));
    if (!isFinite(itemId) || itemId < 1 || itemId > 9999) return null;
    var count = clamp(Math.floor(Number(payload.count) || 1), 1, getMaxStackForItem(itemId));
    var x = Number(payload.x), y = Number(payload.y), z = Number(payload.z);
    if (!isFinite(x) || !isFinite(y) || !isFinite(z)) return null;
    if (Math.abs(x) > MAX_BLOCK_COORD || y < -64 || y > 320 || Math.abs(z) > MAX_BLOCK_COORD) return null;

    var dim = normalizeDim(payload.dim || 'overworld');
    var ownerPeerId = cleanStr(payload.ownerPeerId || senderId || '', 64);
    var vx = clamp(Number(payload.vx) || 0, -30, 30);
    var vy = clamp(Number(payload.vy) || 0, -30, 30);
    var vz = clamp(Number(payload.vz) || 0, -30, 30);
    var rawDelay = clamp(Number(payload.pickupDelay) || 0, 0, 10);
    // Non-owner friends can catch a Q-tossed item quickly while the thrower keeps their 1.5s delay
    var effectiveDelay = ownerPeerId && ownerPeerId !== this.getLocalPeerId()
      ? Math.min(rawDelay, 0.25)
      : rawDelay;

    var opts = {
      vx: vx,
      vy: vy,
      vz: vz,
      pickupDelay: effectiveDelay
    };
    if (typeof payload.durability === 'number' && isFinite(payload.durability)) {
      opts.durability = clamp(Math.floor(payload.durability), 0, 100000);
    }
    var ench = sanitizeEnchants(payload.enchants);
    if (ench) opts.enchants = ench;
    if (typeof payload.customName === 'string' && payload.customName.trim()) {
      opts.customName = cleanStr(payload.customName, MAX_CUSTOM_NAME_LEN);
    }

    var game = this._game;
    var curDim = (game && game.world && game.world.dimension) ? normalizeDim(game.world.dimension) : 'overworld';
    var drop = null;
    if (game && game.entities && typeof game.entities.spawnDrop === 'function' && dim === curDim) {
      this.withRemoteApply(function () {
        drop = game.entities.spawnDrop(x, y, z, itemId, count, opts);
      });
      if (drop) {
        drop.netId = dropId;
        drop.dropId = dropId;
        drop.ownerPeerId = ownerPeerId;
        drop.dim = dim;
      }
    }

    this._dropsByNetId.set(dropId, {
      drop: drop,
      dim: dim,
      ownerPeerId: ownerPeerId,
      itemId: itemId,
      count: count,
      meta: {
        durability: opts.durability,
        enchants: opts.enchants || null,
        customName: opts.customName || ''
      },
      spawnedAt: this._nowFn()
    });
    return drop;
  };

  CoopSyncController.prototype.claimDropPickup = function (dropId, count, opts) {
    opts = opts || {};
    var cleanId = cleanStr(dropId, 80);
    if (!cleanId) return { ok: false, reason: 'invalid_drop_id' };

    var localId = this.getLocalPeerId();
    var existingClaim = this._claimedDrops.get(cleanId);
    var rec = this._dropsByNetId.get(cleanId);
    var itemId = opts.itemId || (rec ? rec.itemId : 0);
    var claimCount = Math.max(1, Math.floor(Number(count) || (rec ? rec.count : 1)));
    var meta = {
      durability: opts.durability !== undefined ? opts.durability : (rec && rec.meta ? rec.meta.durability : undefined),
      enchants: opts.enchants || (rec && rec.meta ? rec.meta.enchants : null),
      customName: opts.customName || (rec && rec.meta ? rec.meta.customName : '')
    };

    // Already claimed by another peer -> refuse & rollback if native pickup already added it
    if (existingClaim && existingClaim.claimerPeerId !== localId) {
      if (opts.alreadyAddedToInventory && this._game && this._game.player && itemId) {
        removeItemFromPlayerInventory(this._game.player, itemId, claimCount, meta);
        this._stats.dropRollbacks++;
        if (this._game.ui && typeof this._game.ui.markInventoryDirty === 'function') {
          this._game.ui.markInventoryDirty();
        }
      }
      this._removeDropEntityByNetId(cleanId);
      return { ok: false, reason: 'already_claimed', winnerPeerId: existingClaim.claimerPeerId };
    }

    var now = typeof opts.claimedAt === 'number' && isFinite(opts.claimedAt) ? opts.claimedAt : this._nowFn();
    var isAuth = this.isHost();
    var dim = normalizeDim(opts.dim || (rec ? rec.dim : (this._game && this._game.world && this._game.world.dimension) || 'overworld'));

    // If caller invoked claimDropPickup directly (not from _updateDrops), add item to local player inventory
    if (!opts.alreadyAddedToInventory && this._game && this._game.player && itemId) {
      var inv = this._game.player.inventory;
      if (inv && typeof inv.addItem === 'function') {
        inv.addItem(itemId, claimCount, meta);
      } else if (inv && Array.isArray(inv.slots)) {
        for (var s = 0; s < inv.slots.length; s++) {
          if (!inv.slots[s]) {
            inv.slots[s] = sanitizeItemSlot({
              id: itemId,
              count: claimCount,
              durability: meta.durability,
              enchants: meta.enchants,
              customName: meta.customName
            });
            inv.dirty = true;
            break;
          }
        }
      }
    }

    this._claimedDrops.set(cleanId, {
      claimerPeerId: localId,
      claimedAt: now,
      authoritative: isAuth
    });
    this._pruneClaimedHistory();

    this._localPendingClaims.set(cleanId, {
      claimerPeerId: localId,
      claimedAt: now,
      itemId: itemId,
      count: claimCount,
      meta: meta,
      resolved: isAuth
    });

    if (!opts.partial) {
      this._removeDropEntityByNetId(cleanId);
    }
    this._stats.dropsClaimed++;

    this._sendEvent(EVENT_TYPES.DROP_PICKUP, {
      dropId: cleanId,
      claimerPeerId: localId,
      dim: dim,
      itemId: itemId,
      count: claimCount,
      claimedAt: now,
      authoritative: isAuth
    });

    return { ok: true, dropId: cleanId, claimerPeerId: localId, authoritative: isAuth };
  };

  function doesIncomingClaimWin(existing, incoming) {
    // Host-authoritative decision always wins over non-authoritative
    if (incoming.authoritative && !existing.authoritative) return true;
    if (existing.authoritative && !incoming.authoritative) return false;
    // Earlier timestamp wins; deterministic peerId tie-break if identical
    if (incoming.claimedAt !== existing.claimedAt) {
      return incoming.claimedAt < existing.claimedAt;
    }
    return String(incoming.claimerPeerId) < String(existing.claimerPeerId);
  }

  CoopSyncController.prototype._handleDropPickupEvent = function (senderId, payload) {
    if (!payload || typeof payload !== 'object') return { handled: false };
    var dropId = cleanStr(payload.dropId, 80);
    if (!dropId) return { handled: false };
    var claimerId = cleanStr(payload.claimerPeerId || senderId || '', 64);
    if (!claimerId) return { handled: false };

    var localId = this.getLocalPeerId();
    var incoming = {
      claimerPeerId: claimerId,
      claimedAt: typeof payload.claimedAt === 'number' && isFinite(payload.claimedAt) ? payload.claimedAt : this._nowFn(),
      authoritative: Boolean(payload.authoritative)
    };

    var existing = this._claimedDrops.get(dropId);

    // Host first-claim-wins arbitration: if host receives a valid first claim from a guest,
    // lock it as authoritative and broadcast confirmation so any racing loser rolls back cleanly.
    if (this.isHost()) {
      if (!existing) {
        incoming.authoritative = true;
        this._claimedDrops.set(dropId, incoming);
        this._pruneClaimedHistory();
        this._removeDropEntityByNetId(dropId);
        // Rebroadcast authoritative lock so all guests converge on the first winner
        this._sendEvent(EVENT_TYPES.DROP_PICKUP, {
          dropId: dropId,
          claimerPeerId: claimerId,
          dim: normalizeDim(payload.dim || 'overworld'),
          claimedAt: incoming.claimedAt,
          authoritative: true
        });
        return { handled: true, winnerPeerId: claimerId, authoritative: true };
      }
      if (existing.claimerPeerId !== claimerId) {
        // Re-assert host's locked winner to resolve loser's tentative pickup
        this._sendEvent(EVENT_TYPES.DROP_PICKUP, {
          dropId: dropId,
          claimerPeerId: existing.claimerPeerId,
          dim: normalizeDim(payload.dim || 'overworld'),
          claimedAt: existing.claimedAt,
          authoritative: true
        });
        return { handled: true, winnerPeerId: existing.claimerPeerId, authoritative: true, rejectedDuplicate: true };
      }
      return { handled: true, winnerPeerId: existing.claimerPeerId, authoritative: true };
    }

    // Guest resolution
    if (!existing) {
      this._claimedDrops.set(dropId, incoming);
      this._pruneClaimedHistory();
      this._removeDropEntityByNetId(dropId);
      return { handled: true, winnerPeerId: claimerId };
    }

    if (existing.claimerPeerId === claimerId) {
      if (incoming.authoritative) existing.authoritative = true;
      this._removeDropEntityByNetId(dropId);
      return { handled: true, winnerPeerId: claimerId };
    }

    // Concurrent race between local claim and remote claim!
    if (doesIncomingClaimWin(existing, incoming)) {
      this._claimedDrops.set(dropId, incoming);
      this._removeDropEntityByNetId(dropId);
      var localPending = this._localPendingClaims.get(dropId);
      if (localPending && existing.claimerPeerId === localId && claimerId !== localId) {
        if (this._game && this._game.player && localPending.itemId) {
          removeItemFromPlayerInventory(this._game.player, localPending.itemId, localPending.count, localPending.meta);
          if (this._game.ui && typeof this._game.ui.markInventoryDirty === 'function') {
            this._game.ui.markInventoryDirty();
          }
        }
        this._localPendingClaims.delete(dropId);
        this._stats.dropRollbacks++;
        return { handled: true, winnerPeerId: claimerId, rolledBackLocal: true };
      }
      return { handled: true, winnerPeerId: claimerId };
    }

    // Existing claim won
    this._removeDropEntityByNetId(dropId);
    return { handled: true, winnerPeerId: existing.claimerPeerId, rejectedDuplicate: true };
  };

  CoopSyncController.prototype.broadcastDropDespawn = function (dropId, dim, reason) {
    var cleanId = cleanStr(dropId, 80);
    if (!cleanId) return false;
    this._removeDropEntityByNetId(cleanId);
    if (!this.isConnected() || this.isApplyingRemote()) return false;
    return this._sendEvent(EVENT_TYPES.DROP_DESPAWN, {
      dropId: cleanId,
      dim: normalizeDim(dim || (this._game && this._game.world && this._game.world.dimension) || 'overworld'),
      reason: cleanStr(reason || 'expired', 24)
    });
  };

  CoopSyncController.prototype._handleDropDespawnEvent = function (payload) {
    if (!payload || typeof payload !== 'object') return false;
    var dropId = cleanStr(payload.dropId, 80);
    if (!dropId) return false;
    this._claimedDrops.set(dropId, { claimerPeerId: '__despawned__', claimedAt: this._nowFn(), authoritative: true });
    this._pruneClaimedHistory();
    return this._removeDropEntityByNetId(dropId);
  };

  // ===========================================================================
  // 4. Host-Authoritative Secondary World Physics Broadcasts (Loop-Free)
  // ===========================================================================

  CoopSyncController.prototype._queuePhysicsBlockEdit = function (dim, x, y, z, id, meta) {
    if (this.isApplyingRemote()) {
      this._stats.physicsEchoSuppressed++;
      return false;
    }
    if (!this.isHost()) return false;
    var ix = Math.floor(Number(x));
    var iy = Math.floor(Number(y));
    var iz = Math.floor(Number(z));
    var bid = (Number(id) | 0) & 255;
    var bmeta = (Number(meta) | 0) & 255;
    if (!isValidBlockPos(ix, iy, iz)) return false;

    var d = normalizeDim(dim);
    var key = d + ':' + ix + ':' + iy + ':' + iz;
    var existing = this._physicsBatch[key];
    if (existing) {
      existing.id = bid;
      existing.meta = bmeta;
    } else {
      var entry = { dim: d, x: ix, y: iy, z: iz, id: bid, meta: bmeta };
      this._physicsBatch[key] = entry;
      this._physicsBatchOrder.push(key);
    }
    return true;
  };

  CoopSyncController.prototype.flushPhysicsBroadcasts = function () {
    if (this._physicsBatchOrder.length === 0) return 0;
    if (!this.isHost()) {
      this._physicsBatch = Object.create(null);
      this._physicsBatchOrder.length = 0;
      return 0;
    }
    var count = 0;
    for (var i = 0; i < this._physicsBatchOrder.length; i++) {
      var k = this._physicsBatchOrder[i];
      var b = this._physicsBatch[k];
      if (!b) continue;
      if (this._sendBlockChange(b.dim, b.x, b.y, b.z, b.id, b.meta)) {
        count++;
        this._stats.physicsBlocksBroadcast++;
      }
    }
    this._physicsBatch = Object.create(null);
    this._physicsBatchOrder.length = 0;
    return count;
  };

  CoopSyncController.prototype.wrapPhysicsBroadcasts = function (world, game) {
    if (!world) return null;
    if (game) this._game = game;

    if (worldControllerMap) worldControllerMap.set(world, this);
    world._mpCoopController = this;
    this._wrappedWorld = world;

    ensureGlobalFluidsWrapped();
    ensureGlobalBlockPhysicsWrapped();

    if (world._mpCoopPhysicsWrapped) {
      return world._mpCoopPhysicsHandle;
    }

    var self = this;
    var originals = {};

    // 1. Wrap setBlock: broadcast secondary physics changes ONLY on host when not applying remote
    if (typeof world.setBlock === 'function') {
      originals.setBlock = world.setBlock;
      world.setBlock = function (wx, wy, wz, id, metaOrOpts, maybeOpts) {
        var ctrl = getControllerForWorld(this) || self;
        var changed;
        if (ctrl.isApplyingRemote()) {
          // Suppress inline secondary physics during remote apply so the remote edit itself
          // never echoes and host secondary reactions run cleanly AFTER remote apply completes.
          if (typeof metaOrOpts === 'number') {
            var mergedOpts = Object.assign({}, (maybeOpts && typeof maybeOpts === 'object') ? maybeOpts : {}, {
              triggerFluid: false,
              skipRedstone: true,
              skipPhysics: true
            });
            changed = originals.setBlock.call(this, wx, wy, wz, id, metaOrOpts, mergedOpts);
          } else {
            var mergedObj = Object.assign({}, (metaOrOpts && typeof metaOrOpts === 'object') ? metaOrOpts : {}, {
              triggerFluid: false,
              skipRedstone: true,
              skipPhysics: true
            });
            changed = originals.setBlock.call(this, wx, wy, wz, id, mergedObj);
          }
          if (changed) {
            ctrl._stats.physicsEchoSuppressed++;
          }
          return changed;
        }

        changed = originals.setBlock.apply(this, arguments);
        if (!changed) return changed;

        if (ctrl._physicsScopeDepth > 0 && ctrl.isHost()) {
          var ix = Math.floor(wx), iy = Math.floor(wy), iz = Math.floor(wz);
          var finalId = typeof this.getBlock === 'function' ? this.getBlock(ix, iy, iz) : (id & 255);
          var finalMeta = typeof this.getMeta === 'function' ? this.getMeta(ix, iy, iz)
            : (typeof metaOrOpts === 'number' ? (metaOrOpts & 255) : (metaOrOpts && typeof metaOrOpts.meta === 'number' ? (metaOrOpts.meta & 255) : 0));
          ctrl._queuePhysicsBlockEdit(this.dimension || 'overworld', ix, iy, iz, finalId, finalMeta);
        }
        return changed;
      };
    }

    // 2. Wrap setMeta: broadcast secondary meta mutations (fluid levels, redstone power, door states)
    if (typeof world.setMeta === 'function') {
      originals.setMeta = world.setMeta;
      world.setMeta = function (wx, wy, wz, val, opts) {
        var ctrl = getControllerForWorld(this) || self;
        var changed = originals.setMeta.apply(this, arguments);
        if (!changed) return changed;

        if (ctrl.isApplyingRemote()) {
          ctrl._stats.physicsEchoSuppressed++;
          return changed;
        }
        if (ctrl._physicsScopeDepth > 0 && ctrl.isHost()) {
          var ix = Math.floor(wx), iy = Math.floor(wy), iz = Math.floor(wz);
          var finalId = typeof this.getBlock === 'function' ? this.getBlock(ix, iy, iz) : 0;
          var finalMeta = typeof this.getMeta === 'function' ? this.getMeta(ix, iy, iz) : (val & 255);
          ctrl._queuePhysicsBlockEdit(this.dimension || 'overworld', ix, iy, iz, finalId, finalMeta);
        }
        return changed;
      };
    }

    // 3. Wrap applyRemoteBlockEdit & applyBlockList inside withRemoteApply (zero echo loops!)
    if (typeof world.applyRemoteBlockEdit === 'function') {
      originals.applyRemoteBlockEdit = world.applyRemoteBlockEdit;
      world.applyRemoteBlockEdit = function (dim, wx, wy, wz, id, meta) {
        var ctrl = getControllerForWorld(this) || self;
        var worldSelf = this;
        var args = arguments;
        var ix = Math.floor(wx), iy = Math.floor(wy), iz = Math.floor(wz);
        var oldId = (typeof this.getBlock === 'function') ? this.getBlock(ix, iy, iz) : 0;
        var oldMeta = (typeof this.getMeta === 'function') ? this.getMeta(ix, iy, iz) : 0;

        var res = ctrl.withRemoteApply(function () {
          return originals.applyRemoteBlockEdit.apply(worldSelf, args);
        });

        // If host applied a guest's block edit in the active dim, trigger host-authoritative secondary physics!
        if (res && ctrl.isHost() && normalizeDim(dim) === normalizeDim(this.dimension || 'overworld')) {
          ctrl._withPhysicsScope(function () {
            if (MC.Fluids && typeof MC.Fluids.onBlockChanged === 'function') {
              MC.Fluids.onBlockChanged(worldSelf, ix, iy, iz, oldId, oldMeta, id & 255, (meta || 0) & 255, {});
            }
            if (MC.BlockPhysics && MC.BlockPhysics.defaultEngine && typeof MC.BlockPhysics.defaultEngine.onBlockChanged === 'function') {
              MC.BlockPhysics.defaultEngine.onBlockChanged(worldSelf, ix, iy, iz, oldId, id & 255, {
                entities: worldSelf.entities || worldSelf._lastEntities || null,
                audio: worldSelf._lastAudio || null
              });
            }
            if (typeof originals.updateRedstone === 'function') {
              originals.updateRedstone.call(worldSelf, ix, iy, iz, worldSelf.entities || worldSelf._lastEntities || null);
            }
          });
        }
        return res;
      };
    }

    if (typeof world.applyBlockList === 'function') {
      originals.applyBlockList = world.applyBlockList;
      world.applyBlockList = function (blocks) {
        var ctrl = getControllerForWorld(this) || self;
        var worldSelf = this;
        var args = arguments;
        return ctrl.withRemoteApply(function () {
          return originals.applyBlockList.apply(worldSelf, args);
        });
      };
    }

    // 4. Wrap world simulation methods: host runs inside physics scope & broadcasts; guest defers
    var hostOnlyMethods = [
      'tick',
      'tickRedstone',
      'updateRedstone',
      'explode',
      'tickAutomation',
      '_tickRedstone',
      '_tickGrass',
      '_tickWater',
      '_tickFluidReactions'
    ];
    for (var i = 0; i < hostOnlyMethods.length; i++) {
      (function (methodName) {
        if (typeof world[methodName] !== 'function') return;
        originals[methodName] = world[methodName];
        world[methodName] = function () {
          var ctrl = getControllerForWorld(this) || self;
          if (!ctrl.isConnected()) {
            return originals[methodName].apply(this, arguments);
          }
          if (!ctrl.isHost()) {
            // Guests defer authoritative world physics ticks to host deltas
            return methodName === 'explode' ? false : undefined;
          }
          var worldSelf = this;
          var args = arguments;
          return ctrl._withPhysicsScope(function () {
            return originals[methodName].apply(worldSelf, args);
          });
        };
      })(hostOnlyMethods[i]);
    }

    var handle = {
      unwrap: function () {
        var ks = Object.keys(originals);
        for (var j = 0; j < ks.length; j++) {
          world[ks[j]] = originals[ks[j]];
        }
        delete world._mpCoopPhysicsWrapped;
        delete world._mpCoopPhysicsHandle;
        delete world._mpCoopController;
        if (worldControllerMap) worldControllerMap.delete(world);
      }
    };

    world._mpCoopPhysicsWrapped = true;
    world._mpCoopPhysicsHandle = handle;
    return handle;
  };

  // ===========================================================================
  // Unified Event Router, Welcome Hydration, Tick & Teardown
  // ===========================================================================

  CoopSyncController.prototype.handleIncomingEvent = function (ev) {
    if (!ev || typeof ev !== 'object') return false;
    var rawType = String(ev.type || ev.subType || '').trim();
    if (rawType.indexOf(COOP_PREFIX) === 0) rawType = rawType.slice(COOP_PREFIX.length);
    var senderId = String(ev.senderId || ev.peerId || ev.playerId || '');
    var payload = (ev.payload && typeof ev.payload === 'object') ? ev.payload : ev;

    if (rawType === EVENT_TYPES.CLOCK_SYNC || rawType === 'world_clock') {
      this._handleClockSyncEvent(payload);
      return true;
    }
    if (rawType === EVENT_TYPES.SLEEP_STATE) {
      this._handleSleepStateEvent(senderId, payload);
      return true;
    }
    if (rawType === EVENT_TYPES.SLEEP_SKIP) {
      this._handleSleepSkipEvent(payload);
      return true;
    }
    if (rawType === EVENT_TYPES.BLOCK_ENTITY_UPDATE || rawType === 'block_entity') {
      return this.applyRemoteBlockEntityUpdate(payload, senderId);
    }
    if (rawType === EVENT_TYPES.DROP_SPAWN) {
      return this._handleDropSpawnEvent(senderId, payload);
    }
    if (rawType === EVENT_TYPES.DROP_PICKUP || rawType === 'drop_claim') {
      return this._handleDropPickupEvent(senderId, payload);
    }
    if (rawType === EVENT_TYPES.DROP_DESPAWN) {
      return this._handleDropDespawnEvent(payload);
    }
    return false;
  };

  CoopSyncController.prototype.handleWelcomeSnapshot = function (welcome) {
    if (!welcome || typeof welcome !== 'object') return { hydratedBlockEntities: 0 };
    var room = (welcome.room && typeof welcome.room === 'object') ? welcome.room : welcome;
    var dayTime = typeof welcome.dayTime === 'number' ? welcome.dayTime
      : (typeof room.worldTime === 'number' ? room.worldTime
        : (typeof room.dayTime === 'number' ? room.dayTime : null));
    var dayCount = typeof welcome.dayCount === 'number' ? welcome.dayCount
      : (typeof room.dayCount === 'number' ? room.dayCount : null);
    var weather = welcome.weather || room.weather || null;

    if (dayTime !== null && isFinite(dayTime)) {
      var norm = normalizeDayTime(dayTime);
      this._targetClock.hasTarget = true;
      this._targetClock.dayTime = norm;
      this._targetClock.receivedAtMs = this._nowFn();
      if (this._game) this._game.dayTime = norm;
    }
    if (dayCount !== null && isFinite(dayCount) && dayCount >= 1) {
      var dc = Math.floor(dayCount);
      this._targetClock.dayCount = dc;
      if (this._game) this._game.dayCount = dc;
    }
    if (weather) {
      var w = normalizeWeather(weather);
      this._targetClock.weather = w;
      if (this._game) this._game.weather = w;
    }
    this._mirrorClockToWorld();

    var beSnapshot = welcome.blockEntities || (room && room.blockEntities) || null;
    var hydrated = 0;
    if (beSnapshot && this._game && this._game.world) {
      hydrated = this.hydrateBlockEntities(this._game.world, beSnapshot);
    }
    return { hydratedBlockEntities: hydrated };
  };

  CoopSyncController.prototype.tick = function (dt, gameOverride) {
    var safeDt = Math.max(0, Math.min(0.25, Number(dt) || 0));
    if (gameOverride && gameOverride !== this._game) {
      this._attachToGameObjects(gameOverride);
    } else if (this._game) {
      // Auto-reattach if world/entities/ui were replaced (e.g. joining a new room)
      if ((this._game.world && this._game.world !== this._wrappedWorld) ||
          (this._game.entities && this._game.entities !== this._wrappedEntities) ||
          (this._game.ui && this._game.ui !== this._wrappedUi)) {
        this._attachToGameObjects(this._game);
      }
    }

    if (!this.isConnected()) return;
    this._tickClockSync(safeDt);
    this._tickSleep(safeDt);
    this._tickBlockEntityMonitors(safeDt);
  };

  CoopSyncController.prototype.getStats = function () {
    return Object.assign({}, this._stats, {
      trackedBlockEntities: this._beRevisions.size,
      activeNetworkDrops: this._dropsByNetId.size,
      claimedDropHistory: this._claimedDrops.size,
      sleepingPeers: this._sleepingPeers.size,
      isApplyingRemote: this.isApplyingRemote()
    });
  };

  CoopSyncController.prototype.detach = function () {
    for (var i = 0; i < this._unsubs.length; i++) {
      try { this._unsubs[i](); } catch (_) {}
    }
    this._unsubs.length = 0;

    if (this._wrappedWorld && this._wrappedWorld._mpCoopPhysicsHandle) {
      try { this._wrappedWorld._mpCoopPhysicsHandle.unwrap(); } catch (_) {}
    }
    if (this._wrappedWorld && this._wrappedWorld._mpCoopBeWrapped) {
      if (this._wrappedWorld._mpCoopOrigSetSignLines) this._wrappedWorld.setSignLines = this._wrappedWorld._mpCoopOrigSetSignLines;
      if (this._wrappedWorld._mpCoopOrigPlayJukeboxDisc) this._wrappedWorld.playJukeboxDisc = this._wrappedWorld._mpCoopOrigPlayJukeboxDisc;
      if (this._wrappedWorld._mpCoopOrigEjectJukeboxDisc) this._wrappedWorld.ejectJukeboxDisc = this._wrappedWorld._mpCoopOrigEjectJukeboxDisc;
      if (this._wrappedWorld._mpCoopOrigDeleteBlockEntity) this._wrappedWorld.deleteBlockEntity = this._wrappedWorld._mpCoopOrigDeleteBlockEntity;
      delete this._wrappedWorld._mpCoopBeWrapped;
    }
    if (this._wrappedEntities && this._wrappedEntities._mpCoopWrapped) {
      if (this._wrappedEntities._mpCoopOrigSpawnDrop) this._wrappedEntities.spawnDrop = this._wrappedEntities._mpCoopOrigSpawnDrop;
      if (this._wrappedEntities._mpCoopOrigUpdateDrops) this._wrappedEntities._updateDrops = this._wrappedEntities._mpCoopOrigUpdateDrops;
      delete this._wrappedEntities._mpCoopWrapped;
    }
    if (this._wrappedUi && this._wrappedUi._mpCoopWrapped) {
      if (this._wrappedUi._mpCoopOrigSetSlotItem) this._wrappedUi._setSlotItem = this._wrappedUi._mpCoopOrigSetSlotItem;
      if (this._wrappedUi._mpCoopOrigSaveSignEditor) this._wrappedUi._saveSignEditor = this._wrappedUi._mpCoopOrigSaveSignEditor;
      delete this._wrappedUi._mpCoopWrapped;
    }
    if (this._game && this._game._mpCoopSleepWrapped && this._game._mpCoopOrigTriggerSleep) {
      this._game.triggerSleep = this._game._mpCoopOrigTriggerSleep;
      delete this._game._mpCoopSleepWrapped;
    }

    this._wrappedWorld = null;
    this._wrappedEntities = null;
    this._wrappedUi = null;
    this._wrappedGameSleep = false;
    this._resetSessionState();
  };

  // ===========================================================================
  // Singleton Facade & Idempotent install(MC) / attach(game)
  // ===========================================================================

  var defaultController = null;
  var installedMcRoots = typeof WeakSet === 'function' ? new WeakSet() : null;

  function ensureDefaultController(game, opts) {
    if (!defaultController) {
      defaultController = new CoopSyncController(game || null, opts || {});
    } else if (game) {
      if (opts && opts.multiplayer) defaultController._mp = opts.multiplayer;
      if (opts && opts.transport) defaultController._transport = opts.transport;
      defaultController._attachToGameObjects(game);
    }
    return defaultController;
  }

  var api = {
    version: 1,
    DAY_CYCLE_SEC: DAY_CYCLE_SEC,
    TICKS_PER_DAY: TICKS_PER_DAY,
    CLOCK_SNAP_TICKS: CLOCK_SNAP_TICKS,
    CLOCK_SYNC_INTERVAL_MS: CLOCK_SYNC_INTERVAL_MS,
    MAX_BE_PAYLOAD_BYTES: MAX_BE_PAYLOAD_BYTES,
    VALID_WEATHERS: VALID_WEATHERS.slice(),
    EVENT_TYPES: Object.assign({}, EVENT_TYPES),

    // Idempotent installation onto MC namespace
    install: function (mcRoot) {
      var target = mcRoot || MC;
      if (target) {
        target.MPCoopSync = api;
        if (installedMcRoots && !installedMcRoots.has(target)) {
          installedMcRoots.add(target);
        }
      }
      ensureGlobalFluidsWrapped();
      ensureGlobalBlockPhysicsWrapped();
      return api;
    },

    // Idempotent attachment to a running Game instance
    attach: function (game, opts) {
      api.install(MC);
      return ensureDefaultController(game, opts);
    },

    detach: function () {
      if (defaultController) {
        defaultController.detach();
        defaultController = null;
      }
    },

    createController: function (game, opts) {
      return new CoopSyncController(game, opts);
    },

    getController: function () {
      return defaultController;
    },

    // Pure clock & weather utilities
    normalizeDayTime: normalizeDayTime,
    normalizeWeather: normalizeWeather,
    dayTimeToTicks: dayTimeToTicks,
    ticksToDayTime: ticksToDayTime,
    shortestDayTimeDiff: shortestDayTimeDiff,
    shortestTickDiff: shortestTickDiff,
    convergeDayTime: convergeDayTime,

    // Pure block-entity serialization & validation utilities
    sanitizeItemSlot: sanitizeItemSlot,
    serializeBlockEntity: serializeBlockEntity,
    deserializeBlockEntity: deserializeBlockEntity,
    hashBlockEntity: hashBlockEntity,
    makeBlockEntityKey: makeBlockEntityKey,
    parseBlockEntityKey: parseBlockEntityKey,

    // Physics broadcast wrapper helper
    wrapPhysicsBroadcasts: function (world, game, controller) {
      var ctrl = controller || ensureDefaultController(game || null);
      return ctrl.wrapPhysicsBroadcasts(world, game || null);
    },

    // Delegated singleton runtime helpers
    tick: function (dt, game) {
      return ensureDefaultController(game || null).tick(dt, game);
    },
    isApplyingRemote: function () {
      return defaultController ? defaultController.isApplyingRemote() : false;
    },
    withRemoteApply: function (fn) {
      return ensureDefaultController(null).withRemoteApply(fn);
    },
    broadcastClockState: function (force) {
      return ensureDefaultController(null).broadcastClockState(force);
    },
    enterBed: function (bedPos) {
      return ensureDefaultController(null).enterBed(bedPos);
    },
    leaveBed: function () {
      return ensureDefaultController(null).leaveBed();
    },
    getSleepStatus: function () {
      return ensureDefaultController(null).getSleepStatus();
    },
    syncBlockEntity: function (dim, x, y, z, explicitEntity) {
      return ensureDefaultController(null).syncBlockEntity(dim, x, y, z, explicitEntity);
    },
    notifyBlockEntityRemoved: function (dim, x, y, z) {
      return ensureDefaultController(null).notifyBlockEntityRemoved(dim, x, y, z);
    },
    hydrateBlockEntities: function (world, snapshot) {
      return ensureDefaultController(null).hydrateBlockEntities(world, snapshot);
    },
    exportBlockEntitiesSnapshot: function (world) {
      return ensureDefaultController(null).exportBlockEntitiesSnapshot(world);
    },
    broadcastDropSpawn: function (drop, dim) {
      return ensureDefaultController(null).broadcastDropSpawn(drop, dim);
    },
    claimDropPickup: function (dropId, count, opts) {
      return ensureDefaultController(null).claimDropPickup(dropId, count, opts);
    },
    broadcastDropDespawn: function (dropId, dim, reason) {
      return ensureDefaultController(null).broadcastDropDespawn(dropId, dim, reason);
    },
    handleIncomingEvent: function (ev) {
      return ensureDefaultController(null).handleIncomingEvent(ev);
    },
    handleWelcomeSnapshot: function (welcome) {
      return ensureDefaultController(null).handleWelcomeSnapshot(welcome);
    },
    flushPhysicsBroadcasts: function () {
      return defaultController ? defaultController.flushPhysicsBroadcasts() : 0;
    },
    getStats: function () {
      return defaultController ? defaultController.getStats() : null;
    }
  };

  MC.MPCoopSync = api;
  if (typeof window !== 'undefined') {
    window.MC = window.MC || MC;
    window.MC.MPCoopSync = api;
  }
  if (typeof globalThis !== 'undefined') {
    globalThis.MC = globalThis.MC || MC;
    globalThis.MC.MPCoopSync = api;
  }
})(typeof window !== 'undefined' ? (window.MC = window.MC || {}) : (globalThis.MC = globalThis.MC || {}));
