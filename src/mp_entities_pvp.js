// OpenVoxel Multiplayer Entities, Bosses, Projectiles, PvP Combat & Seamless HUD Module
// Standalone zero-dependency browser/Node module exporting MC.MPEntitiesPvP.
// Covers:
//   1. Host-Authoritative Mob, Boss, Projectile & Primed-TNT Snapshot Sync + 60fps Guest Interpolation
//   2. Guest-to-Host Mob Hit & Interaction Intents + Live Boss Bar Sync + Seamless Host Migration
//   3. Wired PvP Combat (melee/projectile hit detection, pvpEnabled gate, 500ms i-frames, shield block, Fire Aspect, death chat)
//   4. Authentic Minecraft Tab Player List Overlay, Top-Right Transport/Reconnect Pill & Remote Player Visual Polish
(function (MC) {
  'use strict';

  var BOSS_TYPES = {
    ender_dragon: true,
    wither: true,
    warden: true
  };

  var BOSS_DEFAULT_NAMES = {
    ender_dragon: 'Ender Dragon',
    wither: 'Wither',
    warden: 'Warden'
  };

  var DEFAULT_SNAPSHOT_INTERVAL_MS = 125; // 8Hz (within 5-10Hz budget)
  var DEFAULT_MAX_MOBS = 48;
  var DEFAULT_MAX_PROJECTILES = 32;
  var DEFAULT_MAX_TNTS = 16;
  var DEFAULT_MAX_RADIUS = 96;
  var TELEPORT_SNAP_DIST_SQ = 16 * 16;

  var PLAYER_WIDTH = 0.6;
  var PLAYER_HALF_W = PLAYER_WIDTH * 0.5;
  var PLAYER_HEIGHT = 1.8;
  var PLAYER_CROUCH_HEIGHT = 1.5;
  var PLAYER_EYE_HEIGHT = 1.62;
  var PLAYER_CROUCH_EYE_HEIGHT = 1.35;

  var PVP_IFRAME_MS = 500;
  var SHIELD_IFRAME_MS = 250;
  var SHIELD_DISABLE_SEC = 5.0;
  var PVP_DISABLED_NOTICE = 'PvP is disabled in this room';
  var PVP_NOTICE_COOLDOWN_MS = 1500;

  var MAX_HIT_DAMAGE = 200;
  var MAX_MELEE_INTENT_RANGE = 12.0;
  var MAX_PROJECTILE_INTENT_RANGE = 128.0;
  var FULL_KEYFRAME_INTERVAL = 20;

  var HUD_STYLE_ID = 'ov-mp-hud-styles';
  var HUD_TAB_ID = 'ov-mp-tab-overlay';
  var HUD_PILL_ID = 'ov-mp-conn-pill';

  // ===========================================================================
  // Pure Utility Helpers
  // ===========================================================================

  function getNowMs(overrideNow) {
    return (typeof overrideNow === 'number' && isFinite(overrideNow)) ? overrideNow : Date.now();
  }

  function clamp(v, lo, hi) {
    return v < lo ? lo : (v > hi ? hi : v);
  }

  function round2(n) {
    var v = Number(n);
    if (!isFinite(v)) return 0;
    return Math.round(v * 100) / 100;
  }

  function cleanStr(val, maxLen) {
    var s = String(val == null ? '' : val).replace(/[\x00-\x1f\x7f]+/g, ' ').trim();
    if (maxLen && s.length > maxLen) s = s.slice(0, maxLen);
    return s;
  }

  function lerpAngle(a, b, t) {
    var diff = ((b - a + Math.PI) % (Math.PI * 2) + Math.PI * 2) % (Math.PI * 2) - Math.PI;
    return a + diff * t;
  }

  function normalizeVec3(v) {
    if (!v) return null;
    if (Array.isArray(v)) {
      return [
        isFinite(Number(v[0])) ? Number(v[0]) : 0,
        isFinite(Number(v[1])) ? Number(v[1]) : 0,
        isFinite(Number(v[2])) ? Number(v[2]) : 0
      ];
    }
    if (typeof v === 'object') {
      return [
        isFinite(Number(v.x)) ? Number(v.x) : 0,
        isFinite(Number(v.y)) ? Number(v.y) : 0,
        isFinite(Number(v.z)) ? Number(v.z) : 0
      ];
    }
    return null;
  }

  function extractPos(obj) {
    if (!obj) return null;
    if (Array.isArray(obj) && obj.length >= 3) {
      return [Number(obj[0]) || 0, Number(obj[1]) || 0, Number(obj[2]) || 0];
    }
    var src = obj.position || obj.pos || obj;
    if (Array.isArray(src) && src.length >= 3) {
      return [Number(src[0]) || 0, Number(src[1]) || 0, Number(src[2]) || 0];
    }
    if (src && typeof src.x === 'number' && typeof src.y === 'number' && typeof src.z === 'number') {
      return [src.x, src.y, src.z];
    }
    return null;
  }

  function extractForward(actor) {
    if (actor && typeof actor.getForward === 'function') {
      var f = actor.getForward();
      if (Array.isArray(f) && f.length >= 3) {
        var fl = Math.hypot(f[0], f[1], f[2]) || 1;
        return [f[0] / fl, f[1] / fl, f[2] / fl];
      }
    }
    var yaw = (actor && typeof actor.yaw === 'number' && isFinite(actor.yaw)) ? actor.yaw : 0;
    var pitch = (actor && typeof actor.pitch === 'number' && isFinite(actor.pitch)) ? actor.pitch : 0;
    var cp = Math.cos(pitch);
    return [Math.sin(yaw) * cp, Math.sin(pitch), -Math.cos(yaw) * cp];
  }

  function extractPeerId(actor) {
    if (!actor || typeof actor !== 'object') return '';
    return String(actor.playerId || actor.peerId || actor.id || '');
  }

  function getTntList(entityManager) {
    if (!entityManager) return [];
    if (Array.isArray(entityManager.tnts)) return entityManager.tnts;
    if (Array.isArray(entityManager.primedTnt)) return entityManager.primedTnt;
    return [];
  }

  function ensureTntList(entityManager) {
    if (!entityManager) return [];
    if (Array.isArray(entityManager.tnts)) return entityManager.tnts;
    if (Array.isArray(entityManager.primedTnt)) return entityManager.primedTnt;
    entityManager.tnts = [];
    return entityManager.tnts;
  }

  function isBossMob(mob) {
    if (!mob) return false;
    return Boolean(mob.isBoss || BOSS_TYPES[String(mob.type || '').toLowerCase()]);
  }

  function deriveMobState(mob) {
    if (!mob) return 'idle';
    if (typeof mob.state === 'string' && mob.state) return mob.state;
    if (mob.dying || mob.alive === false) return 'dying';
    if (mob.type === 'ender_dragon' && mob.dragonPhase) return String(mob.dragonPhase);
    if (mob.fusing) return 'fusing';
    if (mob.charging || mob.sonicCharge > 0) return 'charging';
    if (mob.shooting) return 'shooting';
    if (mob.screaming) return 'screaming';
    if (mob.sitting) return 'sitting';
    if (mob.angry) return 'angry';
    var hSpeedSq = (Number(mob.vx) || 0) * (Number(mob.vx) || 0) + (Number(mob.vz) || 0) * (Number(mob.vz) || 0);
    if (hSpeedSq > 0.04) return 'moving';
    return 'idle';
  }

  function isMobOnFire(mob) {
    if (!mob) return false;
    if (typeof mob.fireTimer === 'number' && mob.fireTimer > 0) return true;
    return Boolean(mob.onFire);
  }

  function getMobHurtTimer(mob) {
    if (!mob) return 0;
    if (typeof mob.hurtTimer === 'number' && mob.hurtTimer > 0) return mob.hurtTimer;
    if (typeof mob.hurtCooldown === 'number' && mob.hurtCooldown > 0) return mob.hurtCooldown;
    if (typeof mob.hurtFlash === 'number' && mob.hurtFlash > 0) return mob.hurtFlash * 0.5;
    return 0;
  }

  function parseNetIdNumber(netId) {
    if (typeof netId === 'number' && isFinite(netId)) return Math.floor(netId);
    if (typeof netId !== 'string') return 0;
    var m = /(\d+)$/.exec(netId);
    return m ? parseInt(m[1], 10) : 0;
  }

  function minDistSqToAnchors(x, y, z, anchors) {
    if (!anchors || anchors.length === 0) return 0;
    var best = Infinity;
    for (var i = 0; i < anchors.length; i++) {
      var a = anchors[i];
      var dx = x - a[0];
      var dy = y - a[1];
      var dz = z - a[2];
      var d2 = dx * dx + dy * dy + dz * dz;
      if (d2 < best) best = d2;
    }
    return best;
  }

  function rayIntersectsAABB(origin, dir, minX, minY, minZ, maxX, maxY, maxZ, maxDist) {
    var tMin = 0;
    var tMax = maxDist;
    var axes = [
      [origin[0], dir[0], minX, maxX],
      [origin[1], dir[1], minY, maxY],
      [origin[2], dir[2], minZ, maxZ]
    ];
    for (var i = 0; i < 3; i++) {
      var o = axes[i][0];
      var d = axes[i][1];
      var mn = axes[i][2];
      var mx = axes[i][3];
      if (Math.abs(d) < 1e-8) {
        if (o < mn || o > mx) return -1;
      } else {
        var invD = 1.0 / d;
        var t1 = (mn - o) * invD;
        var t2 = (mx - o) * invD;
        if (t1 > t2) {
          var tmp = t1;
          t1 = t2;
          t2 = tmp;
        }
        if (t1 > tMin) tMin = t1;
        if (t2 < tMax) tMax = t2;
        if (tMin > tMax) return -1;
      }
    }
    return tMin >= 0 && tMin <= maxDist ? tMin : -1;
  }

  function isShieldItem(item) {
    if (!item) return false;
    var shieldId = (MC.ITEMS && MC.ITEMS.SHIELD !== undefined) ? MC.ITEMS.SHIELD : 187;
    if (typeof item === 'number') return item === shieldId;
    if (typeof item === 'string') return item.toLowerCase().indexOf('shield') !== -1 || item === String(shieldId);
    if (typeof item === 'object') {
      if (item.id === shieldId) return true;
      if (typeof item.name === 'string' && item.name.toLowerCase().indexOf('shield') !== -1) return true;
      if (typeof item.type === 'string' && item.type.toLowerCase().indexOf('shield') !== -1) return true;
    }
    return false;
  }

  function normalizeItemLabel(item) {
    if (!item) return '';
    if (typeof item === 'string') return item;
    if (typeof item === 'number') return String(item);
    if (typeof item === 'object') {
      if (typeof item.name === 'string' && item.name) return item.name;
      if (typeof item.type === 'string' && item.type) return item.type;
      if (item.id !== undefined) return String(item.id);
    }
    return '';
  }

  function isAxeWeapon(weapon, source) {
    var w = String(weapon || '').toLowerCase();
    var s = String(source || '').toLowerCase();
    if (s === 'axe' || s === 'vindicator') return true;
    return w.indexOf('axe') !== -1 && w.indexOf('pickaxe') === -1;
  }

  function isProjectileSource(combatEvent) {
    if (!combatEvent) return false;
    if (combatEvent.isArrow || combatEvent.isProjectile) return true;
    var src = String(combatEvent.source || '').toLowerCase();
    return src === 'arrow' || src === 'bow' || src === 'crossbow' || src === 'trident' || src === 'projectile';
  }

  function playAudioSafe(audio, methods) {
    if (!audio) return false;
    for (var i = 0; i < methods.length; i++) {
      var fn = audio[methods[i]];
      if (typeof fn === 'function') {
        try {
          fn.call(audio);
          return true;
        } catch (_) {}
      }
    }
    return false;
  }

  function getPingBars(rttMs, transport) {
    if (transport === 'local' || transport === 'broadcast') return 5;
    if (typeof rttMs !== 'number' || !isFinite(rttMs) || rttMs < 0) {
      return transport === 'http' || transport === 'server_v2' ? 3 : 4;
    }
    if (rttMs < 60) return 5;
    if (rttMs < 120) return 4;
    if (rttMs < 200) return 3;
    if (rttMs < 350) return 2;
    return 1;
  }

  function escapeHtml(text) {
    return String(text == null ? '' : text)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  // ===========================================================================
  // Pure Formatting & Visual Helpers (Testable without DOM)
  // ===========================================================================

  function formatConnectionPill(state, stats) {
    var connState = String(state || 'disconnected').toLowerCase();
    var st = (stats && typeof stats === 'object') ? stats : {};
    var transport = String(st.transport || '').toLowerCase();
    var rtt = (typeof st.avgRttMs === 'number' && isFinite(st.avgRttMs)) ? Math.round(st.avgRttMs) : null;
    var connectedPeers = Number(st.connectedPeers) || 0;
    var totalPeers = Number(st.totalPeers) || 0;

    if (connState === 'offline' || connState === 'solo' || connState === 'none') {
      return { visible: false, tone: 'hidden', label: '', detail: '', transport: 'solo', rttMs: null };
    }

    if (connState === 'reconnecting' || connState === 'connecting') {
      return {
        visible: true,
        tone: 'warn',
        label: 'Reconnecting...',
        detail: transport === 'p2p' ? 'P2P' : 'Syncing',
        transport: transport || 'reconnecting',
        rttMs: rtt
      };
    }

    if (connState === 'disconnected' || connState === 'error' || connState === 'closed') {
      return {
        visible: true,
        tone: 'error',
        label: 'Disconnected',
        detail: '',
        transport: 'none',
        rttMs: null
      };
    }

    if (transport === 'p2p' || transport === 'hybrid') {
      var label = rtt !== null ? ('P2P ' + rtt + 'ms') : 'P2P';
      var detail = (transport === 'hybrid' && totalPeers > 0)
        ? (connectedPeers + '/' + totalPeers + ' P2P')
        : '';
      return {
        visible: true,
        tone: 'good',
        label: label,
        detail: detail,
        transport: transport,
        rttMs: rtt
      };
    }

    if (transport === 'local' || transport === 'broadcast') {
      return {
        visible: true,
        tone: 'local',
        label: 'LOCAL',
        detail: '',
        transport: 'local',
        rttMs: 0
      };
    }

    var httpLabel = rtt !== null ? ('HTTP ' + rtt + 'ms') : 'HTTP';
    return {
      visible: true,
      tone: 'http',
      label: httpLabel,
      detail: '',
      transport: 'http',
      rttMs: rtt
    };
  }

  function buildTabListData(status, transportStats) {
    var st = (status && typeof status === 'object') ? status : {};
    var ts = (transportStats && typeof transportStats === 'object') ? transportStats : {};
    var peerStatsMap = (ts.peerStats && typeof ts.peerStats === 'object') ? ts.peerStats : {};
    var globalTransport = String(ts.transport || st.transport || 'http').toLowerCase();
    var avgRtt = (typeof ts.avgRttMs === 'number' && isFinite(ts.avgRttMs)) ? Math.round(ts.avgRttMs) : null;

    var hostId = String(st.hostId || '');
    var localId = String(st.playerId || st.peerId || 'local');
    var localName = cleanStr(st.playerName || 'You', 24) || 'You';
    var localIsHost = Boolean(st.isHost || (hostId && hostId === localId));
    var pvpEnabled = st.pvpEnabled !== undefined ? Boolean(st.pvpEnabled) : true;
    var roomCode = cleanStr(st.roomCode || st.code || '', 16);
    var maxPlayers = Number(st.maxPlayers) || 8;

    var rows = [];
    var seen = Object.create(null);

    function makeTransportBadge(transport, rttMs, isLocalSelf) {
      if (isLocalSelf) {
        if (globalTransport === 'p2p' || globalTransport === 'hybrid') {
          return avgRtt !== null ? ('P2P ' + avgRtt + 'ms') : 'P2P';
        }
        if (globalTransport === 'local' || globalTransport === 'broadcast') return 'LOCAL';
        return 'HTTP';
      }
      if (transport === 'p2p') {
        return rttMs !== null ? ('P2P ' + rttMs + 'ms') : 'P2P';
      }
      if (transport === 'local' || transport === 'broadcast') return 'LOCAL';
      return rttMs !== null ? ('HTTP ' + rttMs + 'ms') : 'HTTP';
    }

    if (st.connected !== false) {
      seen[localId] = true;
      var localTransport = (globalTransport === 'p2p' || globalTransport === 'hybrid')
        ? 'p2p'
        : ((globalTransport === 'local' || globalTransport === 'broadcast') ? 'local' : 'http');
      rows.push({
        playerId: localId,
        name: localName,
        isHost: localIsHost,
        isLocal: true,
        transport: localTransport,
        rttMs: localTransport === 'p2p' ? avgRtt : (localTransport === 'local' ? 0 : null),
        pingBars: getPingBars(localTransport === 'p2p' ? avgRtt : null, localTransport),
        transportBadge: makeTransportBadge(localTransport, avgRtt, true)
      });
    }

    var rawPeers = Array.isArray(st.players) ? st.players : [];
    for (var i = 0; i < rawPeers.length; i++) {
      var p = rawPeers[i];
      if (!p) continue;
      var pid = String(p.playerId || p.peerId || p.id || '');
      if (!pid || seen[pid]) continue;
      seen[pid] = true;

      var ps = peerStatsMap[pid] || null;
      var pState = ps ? String(ps.state || ps.transport || '').toLowerCase() : '';
      var isP2p = Boolean(ps && (pState === 'open' || pState === 'connected' || pState === 'p2p' || ps.connected === true));
      var pTransport = isP2p
        ? 'p2p'
        : ((globalTransport === 'local' || globalTransport === 'broadcast') ? 'local' : 'http');
      var pRtt = (ps && typeof ps.rttMs === 'number' && isFinite(ps.rttMs))
        ? Math.round(ps.rttMs)
        : (typeof p.rttMs === 'number' && isFinite(p.rttMs) ? Math.round(p.rttMs) : null);

      rows.push({
        playerId: pid,
        name: cleanStr(p.name || 'Player', 24) || 'Player',
        isHost: Boolean(p.isHost || p.role === 'host' || (hostId && hostId === pid)),
        isLocal: false,
        transport: pTransport,
        rttMs: pRtt,
        pingBars: getPingBars(pRtt, pTransport),
        transportBadge: makeTransportBadge(pTransport, pRtt, false)
      });
    }

    rows.sort(function (a, b) {
      if (a.isHost !== b.isHost) return a.isHost ? -1 : 1;
      if (a.isLocal !== b.isLocal) return a.isLocal ? -1 : 1;
      return a.name.localeCompare(b.name);
    });

    return {
      roomCode: roomCode || 'LOCAL',
      playerCount: rows.length,
      maxPlayers: maxPlayers,
      pvpEnabled: pvpEnabled,
      pvpLabel: pvpEnabled ? 'PvP ON' : 'PvP OFF',
      transport: globalTransport,
      avgRttMs: avgRtt,
      players: rows
    };
  }

  function getRemotePlayerVisualState(remotePlayer, nowMs) {
    var rp = (remotePlayer && typeof remotePlayer === 'object') ? remotePlayer : {};
    var now = getNowMs(nowMs);

    var crouching = Boolean(rp.sneaking || rp.crouching || rp.crouch || rp.anim === 'sneak');

    // Smooth sinusoidal arm-swing animation curve
    var swingProgress = 0;
    if (typeof rp.swingProgress === 'number' && isFinite(rp.swingProgress) && rp.swingProgress > 0) {
      swingProgress = clamp(rp.swingProgress, 0, 1);
    } else if (typeof rp.swingStartAt === 'number' && isFinite(rp.swingStartAt)) {
      var elapsedSwing = now - rp.swingStartAt;
      if (elapsedSwing >= 0 && elapsedSwing < 220) {
        swingProgress = clamp(elapsedSwing / 220, 0, 1);
      }
    } else if (typeof rp.swing === 'number' && isFinite(rp.swing) && rp.swing > 0) {
      swingProgress = clamp(rp.swing, 0, 1);
    } else if (rp.swinging) {
      swingProgress = ((now % 240) / 240);
    }
    var swinging = Boolean(rp.swinging || swingProgress > 0.001);
    var swingAngle = swinging ? Math.sin(Math.sqrt(swingProgress) * Math.PI) : 0;

    // Mainhand & offhand shield pose
    var heldItem = normalizeItemLabel(rp.heldItem !== undefined ? rp.heldItem : rp.held);
    var rawOffhand = rp.offhandItem !== undefined ? rp.offhandItem : rp.offhand;
    var offhandItem = normalizeItemLabel(rawOffhand);
    var hasOffhandShield = isShieldItem(rawOffhand);
    var isBlocking = Boolean(rp.isBlocking || rp.blocking);
    var offhandPose = 'none';
    if (hasOffhandShield && isBlocking) offhandPose = 'blocking';
    else if (hasOffhandShield) offhandPose = 'shield_idle';
    else if (offhandItem) offhandPose = 'item';

    // Red hurt flash timer (0..1)
    var hurtFlash = 0;
    if (typeof rp.hurtFlash === 'number' && isFinite(rp.hurtFlash) && rp.hurtFlash > 0) {
      hurtFlash = clamp(rp.hurtFlash, 0, 1);
    } else if (typeof rp.hurtTimer === 'number' && isFinite(rp.hurtTimer) && rp.hurtTimer > 0) {
      hurtFlash = clamp(rp.hurtTimer / 0.5, 0, 1);
    } else if (typeof rp.hurt === 'number' && isFinite(rp.hurt) && rp.hurt > 0) {
      hurtFlash = clamp(rp.hurt > 1 ? (rp.hurt / 10) : rp.hurt, 0, 1);
    } else if (typeof rp.hurtAt === 'number' && isFinite(rp.hurtAt)) {
      var hurtElapsed = now - rp.hurtAt;
      if (hurtElapsed >= 0 && hurtElapsed < 350) {
        hurtFlash = clamp(1 - hurtElapsed / 350, 0, 1);
      }
    }
    var isHurt = hurtFlash > 0.01;

    // Burning flame state
    var burning = Boolean(
      rp.burning ||
      rp.onFire ||
      (typeof rp.fireTimer === 'number' && rp.fireTimer > 0) ||
      (typeof rp.fireTicks === 'number' && rp.fireTicks > 0)
    );
    var flameIntensity = burning ? (0.75 + 0.25 * Math.sin(now * 0.025)) : 0;

    return {
      crouching: crouching,
      sneaking: crouching,
      eyeHeight: crouching ? PLAYER_CROUCH_EYE_HEIGHT : PLAYER_EYE_HEIGHT,
      bodyHeight: crouching ? PLAYER_CROUCH_HEIGHT : PLAYER_HEIGHT,
      bodyPitchOffset: crouching ? 0.36 : 0,
      nametagYOffset: crouching ? 1.88 : 2.18,
      nametagAlpha: crouching ? 0.55 : 1.0,
      swinging: swinging,
      swingProgress: swingProgress,
      swingAngle: swingAngle,
      heldItem: heldItem,
      offhandItem: offhandItem,
      hasOffhandShield: hasOffhandShield,
      isBlocking: isBlocking,
      offhandPose: offhandPose,
      hurtFlash: hurtFlash,
      isHurt: isHurt,
      hurtTint: [1.0, 0.25, 0.25, round2(hurtFlash * 0.55)],
      burning: burning,
      onFire: burning,
      flameIntensity: round2(flameIntensity),
      hp: typeof rp.hp === 'number' ? rp.hp : 20,
      maxHp: typeof rp.maxHp === 'number' ? rp.maxHp : 20,
      gamemode: rp.gamemode || rp.gameMode || 'survival'
    };
  }

  // ===========================================================================
  // Controller Class
  // ===========================================================================

  function MPEntitiesPvPController(opts) {
    var o = opts || {};
    this._multiplayer = o.multiplayer || null;
    this._world = o.world || null;
    this._ui = o.ui || null;
    this._audio = o.audio || null;
    this._sendIntentFn = typeof o.sendIntent === 'function' ? o.sendIntent : null;

    this._isHost = Boolean(o.isHost);
    this._guestManaged = Boolean(o.guestManaged);
    this._nextNetId = 1;
    this._snapSeq = 0;
    this._lastSnapSentAt = 0;
    this._lastAppliedSeq = 0;
    this._snapshotsSinceKeyframe = 0;
    this._lastSentState = Object.create(null); // netId -> serialized signature for delta mode
    this._syncedBoss = null;

    this._lastPvpNoticeAt = 0;
    this._playerIFrameUntil = typeof WeakMap === 'function' ? new WeakMap() : null;

    // HUD state
    this._hudMounted = false;
    this._hudOpts = null;
    this._hudTabOpen = false;
    this._hudConnectionState = 'offline';
    this._hudTransportStats = null;
    this._hudEls = { style: null, tab: null, pill: null };
    this._hudListeners = null;
    this._hudRefreshTimer = null;
  }

  MPEntitiesPvPController.prototype.attach = function (ctx) {
    var c = ctx || {};
    if (c.multiplayer !== undefined) this._multiplayer = c.multiplayer;
    if (c.world !== undefined) this._world = c.world;
    if (c.ui !== undefined) this._ui = c.ui;
    if (c.audio !== undefined) this._audio = c.audio;
    if (typeof c.sendIntent === 'function') this._sendIntentFn = c.sendIntent;
    if (typeof c.isHost === 'boolean') {
      this._isHost = c.isHost;
      this._guestManaged = !c.isHost;
    }
    return this;
  };

  MPEntitiesPvPController.prototype.reset = function () {
    this._isHost = false;
    this._guestManaged = false;
    this._nextNetId = 1;
    this._snapSeq = 0;
    this._lastSnapSentAt = 0;
    this._lastAppliedSeq = 0;
    this._snapshotsSinceKeyframe = 0;
    this._lastSentState = Object.create(null);
    this._syncedBoss = null;
    this._lastPvpNoticeAt = 0;
    return this;
  };

  MPEntitiesPvPController.prototype.isGuestManaged = function () {
    return Boolean(this._guestManaged);
  };

  MPEntitiesPvPController.prototype._ensureNetId = function (entity, prefix) {
    if (!entity) return '';
    if (entity.netId) {
      var n = parseNetIdNumber(entity.netId);
      if (n >= this._nextNetId) this._nextNetId = n + 1;
      return String(entity.netId);
    }
    var id = (prefix || 'e') + (this._nextNetId++);
    entity.netId = id;
    return id;
  };

  MPEntitiesPvPController.prototype.assignNetIds = function (entityManager) {
    if (!entityManager) return 0;
    var assigned = 0;
    var i;
    if (Array.isArray(entityManager.mobs)) {
      for (i = 0; i < entityManager.mobs.length; i++) {
        if (entityManager.mobs[i] && !entityManager.mobs[i].netId) assigned++;
        this._ensureNetId(entityManager.mobs[i], 'm');
      }
    }
    if (Array.isArray(entityManager.arrows)) {
      for (i = 0; i < entityManager.arrows.length; i++) {
        if (entityManager.arrows[i] && !entityManager.arrows[i].netId) assigned++;
        this._ensureNetId(entityManager.arrows[i], 'a');
      }
    }
    if (Array.isArray(entityManager.projectiles)) {
      for (i = 0; i < entityManager.projectiles.length; i++) {
        if (entityManager.projectiles[i] && !entityManager.projectiles[i].netId) assigned++;
        this._ensureNetId(entityManager.projectiles[i], 'p');
      }
    }
    if (Array.isArray(entityManager.witherSkulls)) {
      for (i = 0; i < entityManager.witherSkulls.length; i++) {
        if (entityManager.witherSkulls[i] && !entityManager.witherSkulls[i].netId) assigned++;
        this._ensureNetId(entityManager.witherSkulls[i], 'w');
      }
    }
    var tnts = getTntList(entityManager);
    for (i = 0; i < tnts.length; i++) {
      if (tnts[i] && !tnts[i].netId) assigned++;
      this._ensureNetId(tnts[i], 't');
    }
    return assigned;
  };

  // ===========================================================================
  // 1. Host Snapshot Builder
  // ===========================================================================

  MPEntitiesPvPController.prototype._collectAnchors = function (opts) {
    var anchors = [];
    if (opts && Array.isArray(opts.players)) {
      for (var i = 0; i < opts.players.length; i++) {
        var p = extractPos(opts.players[i]);
        if (p) anchors.push(p);
      }
    }
    if (opts && opts.focusPos) {
      var fp = extractPos(opts.focusPos);
      if (fp) anchors.push(fp);
    }
    return anchors;
  };

  MPEntitiesPvPController.prototype._serializeMob = function (m) {
    var netId = this._ensureNetId(m, 'm');
    var boss = isBossMob(m);
    var entry = {
      netId: netId,
      type: String(m.type || 'pig'),
      x: round2(m.x),
      y: round2(m.y),
      z: round2(m.z),
      vx: round2(m.vx || 0),
      vy: round2(m.vy || 0),
      vz: round2(m.vz || 0),
      yaw: round2(m.yaw || 0),
      hp: round2(typeof m.hp === 'number' ? m.hp : 10),
      maxHp: round2(typeof m.maxHp === 'number' ? m.maxHp : 10),
      hurtTimer: round2(getMobHurtTimer(m)),
      onFire: isMobOnFire(m),
      state: deriveMobState(m),
      isBoss: boss
    };
    if (m.customName) entry.customName = cleanStr(m.customName, 28);
    if (m.isBaby) entry.isBaby = true;
    if (typeof m.size === 'number' && m.size !== 1) entry.size = m.size;
    if (m.tamed) entry.tamed = true;
    if (m.sitting) entry.sitting = true;
    if (m.angry) entry.angry = true;
    if (m.sheared) entry.sheared = true;
    if (m.fusing) {
      entry.fusing = true;
      entry.fuseTimer = round2(m.fuseTimer || 0);
    }
    if (m.dying) {
      entry.dying = true;
      entry.deathProgress = round2(m.deathProgress || 0);
    }
    if (boss) {
      if (m.invulnerable) entry.invulnerable = true;
      if (m.witherArmor) entry.witherArmor = true;
      if (m.type === 'warden') {
        entry.anger = round2(m.anger || 0);
        entry.sonicCharge = round2(m.sonicCharge || 0);
      }
      if (m.type === 'ender_dragon' && m.dragonPhase) {
        entry.dragonPhase = String(m.dragonPhase);
      }
    }
    return entry;
  };

  MPEntitiesPvPController.prototype._serializeProjectile = function (p, sourceList, defaultKind) {
    var prefix = sourceList === 'arrows' ? 'a' : (sourceList === 'witherSkulls' ? 'w' : 'p');
    var netId = this._ensureNetId(p, prefix);
    var entry = {
      netId: netId,
      kind: String(p.kind || p.type || defaultKind || 'projectile'),
      sourceList: sourceList,
      x: round2(p.x),
      y: round2(p.y),
      z: round2(p.z),
      vx: round2(p.vx || 0),
      vy: round2(p.vy || 0),
      vz: round2(p.vz || 0),
      owner: p.owner ? String(p.owner) : ''
    };
    if (p.stuck) entry.stuck = true;
    if (typeof p.damage === 'number') entry.damage = round2(p.damage);
    return entry;
  };

  MPEntitiesPvPController.prototype._serializeTnt = function (t) {
    var netId = this._ensureNetId(t, 't');
    return {
      netId: netId,
      x: round2(t.x),
      y: round2(t.y),
      z: round2(t.z),
      vx: round2(t.vx || 0),
      vy: round2(t.vy || 0),
      vz: round2(t.vz || 0),
      fuse: round2(typeof t.fuse === 'number' ? t.fuse : 3.5),
      maxFuse: round2(typeof t.maxFuse === 'number' ? t.maxFuse : 3.5)
    };
  };

  MPEntitiesPvPController.prototype.buildEntitySnapshot = function (entityManager, opts) {
    if (!entityManager) return null;
    var o = opts || {};
    var now = getNowMs(o.nowMs);
    var intervalMs = (typeof o.intervalMs === 'number' && o.intervalMs >= 0) ? o.intervalMs : DEFAULT_SNAPSHOT_INTERVAL_MS;

    if (!o.force && this._lastSnapSentAt > 0 && (now - this._lastSnapSentAt) < intervalMs) {
      return null;
    }

    var anchors = this._collectAnchors(o);
    var maxMobs = (typeof o.maxMobs === 'number' && o.maxMobs > 0) ? o.maxMobs : DEFAULT_MAX_MOBS;
    var maxProj = (typeof o.maxProjectiles === 'number' && o.maxProjectiles > 0) ? o.maxProjectiles : DEFAULT_MAX_PROJECTILES;
    var maxTnts = (typeof o.maxTnts === 'number' && o.maxTnts > 0) ? o.maxTnts : DEFAULT_MAX_TNTS;
    var maxRadiusSq = Math.pow((typeof o.maxRadius === 'number' && o.maxRadius > 0) ? o.maxRadius : DEFAULT_MAX_RADIUS, 2);

    // 1. Mobs (always prioritize bosses first, then nearest to players)
    var bossEntries = [];
    var mobCandidates = [];
    var rawMobs = Array.isArray(entityManager.mobs) ? entityManager.mobs : [];
    for (var i = 0; i < rawMobs.length; i++) {
      var m = rawMobs[i];
      if (!m || (!m.alive && !m.dying)) continue;
      var d2 = minDistSqToAnchors(m.x || 0, m.y || 0, m.z || 0, anchors);
      if (isBossMob(m)) {
        bossEntries.push({ mob: m, distSq: d2 });
      } else {
        if (anchors.length > 0 && d2 > maxRadiusSq) continue;
        mobCandidates.push({ mob: m, distSq: d2 });
      }
    }
    bossEntries.sort(function (a, b) { return a.distSq - b.distSq; });
    mobCandidates.sort(function (a, b) { return a.distSq - b.distSq; });

    var mobsOut = [];
    for (var bi = 0; bi < bossEntries.length; bi++) {
      mobsOut.push(this._serializeMob(bossEntries[bi].mob));
    }
    var remainingMobSlots = Math.max(0, maxMobs - mobsOut.length);
    for (var mi = 0; mi < mobCandidates.length && mi < remainingMobSlots; mi++) {
      mobsOut.push(this._serializeMob(mobCandidates[mi].mob));
    }

    // 2. Projectiles (arrows + projectiles + witherSkulls)
    var projCandidates = [];
    var rawArrows = Array.isArray(entityManager.arrows) ? entityManager.arrows : [];
    for (var ai = 0; ai < rawArrows.length; ai++) {
      var a = rawArrows[ai];
      if (!a || a.alive === false) continue;
      var ad2 = minDistSqToAnchors(a.x || 0, a.y || 0, a.z || 0, anchors);
      if (anchors.length > 0 && ad2 > maxRadiusSq) continue;
      projCandidates.push({ item: a, list: 'arrows', defaultKind: 'arrow', distSq: ad2 });
    }
    var rawProjs = Array.isArray(entityManager.projectiles) ? entityManager.projectiles : [];
    for (var pi = 0; pi < rawProjs.length; pi++) {
      var pr = rawProjs[pi];
      if (!pr || pr.alive === false) continue;
      var pd2 = minDistSqToAnchors(pr.x || 0, pr.y || 0, pr.z || 0, anchors);
      if (anchors.length > 0 && pd2 > maxRadiusSq) continue;
      projCandidates.push({ item: pr, list: 'projectiles', defaultKind: 'fireball', distSq: pd2 });
    }
    var rawSkulls = Array.isArray(entityManager.witherSkulls) ? entityManager.witherSkulls : [];
    for (var wi = 0; wi < rawSkulls.length; wi++) {
      var ws = rawSkulls[wi];
      if (!ws || ws.alive === false) continue;
      var wd2 = minDistSqToAnchors(ws.x || 0, ws.y || 0, ws.z || 0, anchors);
      if (anchors.length > 0 && wd2 > maxRadiusSq) continue;
      projCandidates.push({ item: ws, list: 'witherSkulls', defaultKind: 'wither_skull', distSq: wd2 });
    }
    projCandidates.sort(function (a, b) { return a.distSq - b.distSq; });

    var projectilesOut = [];
    for (var pk = 0; pk < projCandidates.length && pk < maxProj; pk++) {
      var pc = projCandidates[pk];
      projectilesOut.push(this._serializeProjectile(pc.item, pc.list, pc.defaultKind));
    }

    // 3. Primed TNT
    var tntCandidates = [];
    var rawTnts = getTntList(entityManager);
    for (var ti = 0; ti < rawTnts.length; ti++) {
      var t = rawTnts[ti];
      if (!t || t.alive === false) continue;
      var td2 = minDistSqToAnchors(t.x || 0, t.y || 0, t.z || 0, anchors);
      if (anchors.length > 0 && td2 > maxRadiusSq) continue;
      tntCandidates.push({ item: t, distSq: td2 });
    }
    tntCandidates.sort(function (a, b) { return a.distSq - b.distSq; });

    var tntsOut = [];
    for (var tk = 0; tk < tntCandidates.length && tk < maxTnts; tk++) {
      tntsOut.push(this._serializeTnt(tntCandidates[tk].item));
    }

    // 4. Boss bar summary
    var bossSummary = null;
    if (bossEntries.length > 0) {
      var topBoss = bossEntries[0].mob;
      if (topBoss && topBoss.alive) {
        bossSummary = {
          netId: topBoss.netId,
          type: topBoss.type,
          name: topBoss.customName || BOSS_DEFAULT_NAMES[topBoss.type] || 'Boss',
          hp: Math.max(0, Math.ceil(topBoss.hp)),
          maxHp: topBoss.maxHp,
          invulnerable: Boolean(topBoss.invulnerable),
          witherArmor: Boolean(topBoss.witherArmor),
          anger: topBoss.type === 'warden' ? round2(topBoss.anger || 0) : 0,
          sonicCharge: topBoss.type === 'warden' ? round2(topBoss.sonicCharge || 0) : 0
        };
      }
    }

    // 5. Optional compact delta encoding (with periodic full keyframes)
    var useDelta = Boolean(o.delta) && !o.full && this._snapshotsSinceKeyframe > 0 && this._snapshotsSinceKeyframe < FULL_KEYFRAME_INTERVAL;
    var finalMobs = mobsOut;
    var finalProjs = projectilesOut;
    var finalTnts = tntsOut;
    var removed = [];

    var nextStateMap = Object.create(null);
    var k, sig;
    for (k = 0; k < mobsOut.length; k++) {
      nextStateMap[mobsOut[k].netId] = JSON.stringify(mobsOut[k]);
    }
    for (k = 0; k < projectilesOut.length; k++) {
      nextStateMap[projectilesOut[k].netId] = JSON.stringify(projectilesOut[k]);
    }
    for (k = 0; k < tntsOut.length; k++) {
      nextStateMap[tntsOut[k].netId] = JSON.stringify(tntsOut[k]);
    }

    if (useDelta) {
      finalMobs = [];
      for (k = 0; k < mobsOut.length; k++) {
        sig = nextStateMap[mobsOut[k].netId];
        if (this._lastSentState[mobsOut[k].netId] !== sig) finalMobs.push(mobsOut[k]);
      }
      finalProjs = [];
      for (k = 0; k < projectilesOut.length; k++) {
        sig = nextStateMap[projectilesOut[k].netId];
        if (this._lastSentState[projectilesOut[k].netId] !== sig) finalProjs.push(projectilesOut[k]);
      }
      finalTnts = [];
      for (k = 0; k < tntsOut.length; k++) {
        sig = nextStateMap[tntsOut[k].netId];
        if (this._lastSentState[tntsOut[k].netId] !== sig) finalTnts.push(tntsOut[k]);
      }
      var prevKeys = Object.keys(this._lastSentState);
      for (k = 0; k < prevKeys.length; k++) {
        if (!nextStateMap[prevKeys[k]]) removed.push(prevKeys[k]);
      }
      this._snapshotsSinceKeyframe++;
    } else {
      this._snapshotsSinceKeyframe = 1;
    }

    this._lastSentState = nextStateMap;
    this._lastSnapSentAt = now;
    this._snapSeq += 1;

    return {
      v: 1,
      seq: this._snapSeq,
      ts: now,
      dim: o.dimension || (entityManager.world && entityManager.world.dimension) || 'overworld',
      full: !useDelta,
      mobs: finalMobs,
      projectiles: finalProjs,
      primedTnt: finalTnts,
      removed: removed,
      boss: bossSummary
    };
  };

  // ===========================================================================
  // 2. Guest Snapshot Apply & 60fps Interpolation
  // ===========================================================================

  MPEntitiesPvPController.prototype._createMirroredMob = function (entityManager, entry, now) {
    var mob = null;
    if (typeof entityManager.spawnMob === 'function') {
      try {
        mob = entityManager.spawnMob(entry.type, entry.x, entry.y, entry.z, {
          skipSafeCheck: true,
          yaw: entry.yaw || 0,
          isBaby: Boolean(entry.isBaby),
          size: entry.size,
          customName: entry.customName || null,
          tamed: Boolean(entry.tamed),
          sitting: Boolean(entry.sitting),
          angry: Boolean(entry.angry)
        });
      } catch (_) {
        mob = null;
      }
    }
    if (!mob) {
      mob = {
        id: entityManager._nextId ? entityManager._nextId++ : parseNetIdNumber(entry.netId),
        type: entry.type || 'pig',
        x: entry.x,
        y: entry.y,
        z: entry.z,
        vx: entry.vx || 0,
        vy: entry.vy || 0,
        vz: entry.vz || 0,
        yaw: entry.yaw || 0,
        targetYaw: entry.yaw || 0,
        headYaw: entry.yaw || 0,
        hp: entry.hp,
        maxHp: entry.maxHp,
        hurtTimer: entry.hurtTimer || 0,
        hurtFlash: entry.hurtTimer > 0 ? 1.0 : 0,
        fireTimer: entry.onFire ? 3.0 : 0,
        onFire: Boolean(entry.onFire),
        state: entry.state || 'idle',
        isBoss: Boolean(entry.isBoss || BOSS_TYPES[entry.type]),
        alive: !entry.dying,
        dying: Boolean(entry.dying),
        deathProgress: entry.deathProgress || 0,
        walkPhase: 0,
        walkAmp: 0,
        hw: 0.4,
        h: 1.8
      };
      if (!Array.isArray(entityManager.mobs)) entityManager.mobs = [];
      entityManager.mobs.push(mob);
    }

    mob.netId = entry.netId;
    mob._mpMirrored = true;
    mob._mpTargetX = entry.x;
    mob._mpTargetY = entry.y;
    mob._mpTargetZ = entry.z;
    mob._mpTargetYaw = entry.yaw || 0;
    mob._mpSnapAt = now;
    return mob;
  };

  MPEntitiesPvPController.prototype._updateMirroredMob = function (mob, entry, now, isNew) {
    var dx = entry.x - (mob.x || 0);
    var dy = entry.y - (mob.y || 0);
    var dz = entry.z - (mob.z || 0);
    var distSq = dx * dx + dy * dy + dz * dz;

    if (distSq > TELEPORT_SNAP_DIST_SQ) {
      mob.x = entry.x;
      mob.y = entry.y;
      mob.z = entry.z;
      mob.yaw = entry.yaw || 0;
    }

    mob._mpMirrored = true;
    mob._mpTargetX = entry.x;
    mob._mpTargetY = entry.y;
    mob._mpTargetZ = entry.z;
    mob._mpTargetYaw = entry.yaw || 0;
    mob._mpSnapAt = now;

    mob.vx = entry.vx || 0;
    mob.vy = entry.vy || 0;
    mob.vz = entry.vz || 0;

    var prevHp = typeof mob.hp === 'number' ? mob.hp : entry.hp;
    mob.hp = entry.hp;
    mob.maxHp = entry.maxHp;
    mob.isBoss = Boolean(entry.isBoss || BOSS_TYPES[entry.type]);
    mob.state = entry.state || 'idle';

    var incomingHurt = Number(entry.hurtTimer) || 0;
    var tookNewDamage = !isNew && entry.hp < prevHp;
    if (incomingHurt > 0 || tookNewDamage) {
      mob.hurtTimer = Math.max(incomingHurt, tookNewDamage ? 0.5 : 0);
      mob.hurtCooldown = mob.hurtTimer;
      mob.hurtFlash = Math.max(mob.hurtFlash || 0, 1.0);
    } else {
      mob.hurtTimer = 0;
    }

    if (entry.onFire) {
      mob.fireTimer = Math.max(mob.fireTimer || 0, 2.0);
      try { mob.onFire = true; } catch (_) {}
    } else {
      mob.fireTimer = 0;
      try { mob.onFire = false; } catch (_) {}
    }

    if (entry.customName !== undefined) mob.customName = entry.customName || null;
    if (entry.isBaby !== undefined) mob.isBaby = Boolean(entry.isBaby);
    if (entry.tamed !== undefined) mob.tamed = Boolean(entry.tamed);
    if (entry.sitting !== undefined) mob.sitting = Boolean(entry.sitting);
    if (entry.angry !== undefined) mob.angry = Boolean(entry.angry);
    if (entry.sheared !== undefined) mob.sheared = Boolean(entry.sheared);
    if (entry.fusing !== undefined) {
      mob.fusing = Boolean(entry.fusing);
      if (typeof entry.fuseTimer === 'number') mob.fuseTimer = entry.fuseTimer;
    } else {
      mob.fusing = false;
    }

    if (entry.dying) {
      mob.dying = true;
      mob.alive = false;
      mob.deathProgress = typeof entry.deathProgress === 'number' ? entry.deathProgress : (mob.deathProgress || 0);
    } else {
      mob.dying = false;
      mob.alive = true;
    }

    if (mob.isBoss) {
      mob.invulnerable = Boolean(entry.invulnerable);
      mob.witherArmor = Boolean(entry.witherArmor);
      if (mob.type === 'warden') {
        if (typeof entry.anger === 'number') mob.anger = entry.anger;
        if (typeof entry.sonicCharge === 'number') mob.sonicCharge = entry.sonicCharge;
      }
      if (mob.type === 'ender_dragon' && entry.dragonPhase) {
        mob.dragonPhase = entry.dragonPhase;
      }
    }
  };

  MPEntitiesPvPController.prototype._getProjectileTargetList = function (entityManager, entry) {
    var listName = entry.sourceList;
    if (!listName) {
      if (entry.kind === 'arrow') listName = 'arrows';
      else if (entry.kind === 'wither_skull' || entry.kind === 'blue_wither_skull') listName = 'witherSkulls';
      else listName = 'projectiles';
    }
    if (!Array.isArray(entityManager[listName])) {
      entityManager[listName] = [];
    }
    return entityManager[listName];
  };

  MPEntitiesPvPController.prototype.applyEntitySnapshot = function (entityManager, snapshot, nowMs) {
    if (!entityManager || !snapshot || typeof snapshot !== 'object') {
      return { applied: false, reason: 'invalid_snapshot' };
    }
    var seq = Number(snapshot.seq) || 0;
    if (seq > 0 && seq < this._lastAppliedSeq) {
      return { applied: false, reason: 'stale_seq', seq: seq, lastAppliedSeq: this._lastAppliedSeq };
    }
    if (seq > 0) this._lastAppliedSeq = seq;

    var now = getNowMs(nowMs);
    this._guestManaged = true;
    entityManager._mpGuestManaged = true;

    if (!Array.isArray(entityManager.mobs)) entityManager.mobs = [];
    if (!Array.isArray(entityManager.arrows)) entityManager.arrows = [];
    if (!Array.isArray(entityManager.projectiles)) entityManager.projectiles = [];
    if (!Array.isArray(entityManager.witherSkulls)) entityManager.witherSkulls = [];
    var tntList = ensureTntList(entityManager);

    var isFull = snapshot.full !== false;
    var i, entry;

    // 1. Mobs upsert
    var existingMobs = Object.create(null);
    for (i = 0; i < entityManager.mobs.length; i++) {
      var em = entityManager.mobs[i];
      if (em && em.netId) existingMobs[em.netId] = em;
    }

    var seenMobs = Object.create(null);
    var mobsIn = Array.isArray(snapshot.mobs) ? snapshot.mobs : [];
    var mobsUpserted = 0;
    for (i = 0; i < mobsIn.length; i++) {
      entry = mobsIn[i];
      if (!entry || !entry.netId) continue;
      seenMobs[entry.netId] = true;
      var targetMob = existingMobs[entry.netId];
      var isNewMob = !targetMob;
      if (isNewMob) {
        targetMob = this._createMirroredMob(entityManager, entry, now);
      }
      this._updateMirroredMob(targetMob, entry, now, isNewMob);
      mobsUpserted++;
    }

    // 2. Projectiles upsert (arrows, projectiles, witherSkulls)
    var existingProjs = Object.create(null);
    var projLists = [entityManager.arrows, entityManager.projectiles, entityManager.witherSkulls];
    for (var li = 0; li < projLists.length; li++) {
      var lst = projLists[li];
      for (i = 0; i < lst.length; i++) {
        if (lst[i] && lst[i].netId) existingProjs[lst[i].netId] = lst[i];
      }
    }

    var seenProjs = Object.create(null);
    var projsIn = Array.isArray(snapshot.projectiles) ? snapshot.projectiles : [];
    var projsUpserted = 0;
    for (i = 0; i < projsIn.length; i++) {
      entry = projsIn[i];
      if (!entry || !entry.netId) continue;
      seenProjs[entry.netId] = true;
      var proj = existingProjs[entry.netId];
      if (!proj) {
        proj = {
          id: entityManager._nextId ? entityManager._nextId++ : parseNetIdNumber(entry.netId),
          netId: entry.netId,
          kind: entry.kind || 'projectile',
          type: entry.kind || 'projectile',
          x: entry.x,
          y: entry.y,
          z: entry.z,
          vx: entry.vx || 0,
          vy: entry.vy || 0,
          vz: entry.vz || 0,
          owner: entry.owner || 'mob',
          fromPlayer: entry.owner === 'player',
          damage: typeof entry.damage === 'number' ? entry.damage : 4,
          stuck: Boolean(entry.stuck),
          age: 0,
          maxAge: 9.0,
          alive: true,
          _mpMirrored: true
        };
        this._getProjectileTargetList(entityManager, entry).push(proj);
      }
      proj._mpMirrored = true;
      proj._mpTargetX = entry.x;
      proj._mpTargetY = entry.y;
      proj._mpTargetZ = entry.z;
      proj._mpSnapAt = now;
      proj.vx = entry.vx || 0;
      proj.vy = entry.vy || 0;
      proj.vz = entry.vz || 0;
      proj.stuck = Boolean(entry.stuck);
      proj.alive = true;
      projsUpserted++;
    }

    // 3. Primed TNT upsert
    var existingTnts = Object.create(null);
    for (i = 0; i < tntList.length; i++) {
      if (tntList[i] && tntList[i].netId) existingTnts[tntList[i].netId] = tntList[i];
    }
    var seenTnts = Object.create(null);
    var tntsIn = Array.isArray(snapshot.primedTnt) ? snapshot.primedTnt : [];
    var tntsUpserted = 0;
    for (i = 0; i < tntsIn.length; i++) {
      entry = tntsIn[i];
      if (!entry || !entry.netId) continue;
      seenTnts[entry.netId] = true;
      var tnt = existingTnts[entry.netId];
      if (!tnt) {
        tnt = {
          id: entityManager._nextId ? entityManager._nextId++ : parseNetIdNumber(entry.netId),
          netId: entry.netId,
          x: entry.x,
          y: entry.y,
          z: entry.z,
          vx: entry.vx || 0,
          vy: entry.vy || 0,
          vz: entry.vz || 0,
          hw: 0.49,
          h: 0.98,
          fuse: typeof entry.fuse === 'number' ? entry.fuse : 3.5,
          maxFuse: typeof entry.maxFuse === 'number' ? entry.maxFuse : 3.5,
          smokeTimer: 0,
          onGround: false,
          alive: true,
          _mpMirrored: true
        };
        tntList.push(tnt);
      }
      tnt._mpMirrored = true;
      tnt._mpTargetX = entry.x;
      tnt._mpTargetY = entry.y;
      tnt._mpTargetZ = entry.z;
      tnt._mpSnapAt = now;
      tnt.vx = entry.vx || 0;
      tnt.vy = entry.vy || 0;
      tnt.vz = entry.vz || 0;
      tnt.fuse = typeof entry.fuse === 'number' ? entry.fuse : tnt.fuse;
      if (typeof entry.maxFuse === 'number') tnt.maxFuse = entry.maxFuse;
      tnt.alive = true;
      tntsUpserted++;
    }

    // 4. Remove vanished entities
    var mobsRemoved = 0;
    var removedSet = Object.create(null);
    if (!isFull && Array.isArray(snapshot.removed)) {
      for (i = 0; i < snapshot.removed.length; i++) {
        removedSet[String(snapshot.removed[i])] = true;
      }
    }

    for (i = entityManager.mobs.length - 1; i >= 0; i--) {
      var cm = entityManager.mobs[i];
      var dropMob = isFull
        ? (!cm || !cm.netId || !seenMobs[cm.netId])
        : (cm && cm.netId && removedSet[cm.netId]);
      if (dropMob) {
        entityManager.mobs.splice(i, 1);
        mobsRemoved++;
      }
    }

    for (var pl = 0; pl < projLists.length; pl++) {
      var listRef = projLists[pl];
      for (i = listRef.length - 1; i >= 0; i--) {
        var cp = listRef[i];
        var dropProj = isFull
          ? (!cp || !cp.netId || !seenProjs[cp.netId])
          : (cp && cp.netId && removedSet[cp.netId]);
        if (dropProj) listRef.splice(i, 1);
      }
    }

    for (i = tntList.length - 1; i >= 0; i--) {
      var ct = tntList[i];
      var dropTnt = isFull
        ? (!ct || !ct.netId || !seenTnts[ct.netId])
        : (ct && ct.netId && removedSet[ct.netId]);
      if (dropTnt) tntList.splice(i, 1);
    }

    // 5. Boss bar sync cache
    if (snapshot.boss !== undefined) {
      this._syncedBoss = snapshot.boss ? Object.assign({}, snapshot.boss) : null;
    }

    return {
      applied: true,
      seq: seq,
      mobsUpserted: mobsUpserted,
      mobsRemoved: mobsRemoved,
      projectilesUpserted: projsUpserted,
      tntsUpserted: tntsUpserted
    };
  };

  MPEntitiesPvPController.prototype.interpolateEntities = function (entityManager, dt) {
    if (!entityManager) return 0;
    var clampedDt = clamp(Number(dt) || 0.016, 0.001, 0.1);
    var posAlpha = 1 - Math.exp(-14 * clampedDt);
    var rotAlpha = 1 - Math.exp(-16 * clampedDt);
    var updated = 0;
    var i;

    if (Array.isArray(entityManager.mobs)) {
      for (i = 0; i < entityManager.mobs.length; i++) {
        var m = entityManager.mobs[i];
        if (!m || !m._mpMirrored) continue;

        var prevX = m.x;
        var prevZ = m.z;
        if (typeof m._mpTargetX === 'number') {
          m.x += (m._mpTargetX - m.x) * posAlpha;
          m.y += (m._mpTargetY - m.y) * posAlpha;
          m.z += (m._mpTargetZ - m.z) * posAlpha;
        }
        if (typeof m._mpTargetYaw === 'number') {
          m.yaw = lerpAngle(m.yaw || 0, m._mpTargetYaw, rotAlpha);
          m.targetYaw = m._mpTargetYaw;
          m.headYaw = m.yaw;
        }

        // Drive smooth walking stride animation from interpolated horizontal motion
        var stepDist = Math.hypot(m.x - prevX, m.z - prevZ);
        var moveSpeed = stepDist / clampedDt;
        var targetAmp = clamp(moveSpeed * 0.35, 0, 1);
        m.walkAmp = (m.walkAmp || 0) + (targetAmp - (m.walkAmp || 0)) * posAlpha;
        m.walkPhase = (m.walkPhase || 0) + stepDist * 2.4;

        // Smooth decay of hurt flash / timer
        if (m.hurtTimer > 0) m.hurtTimer = Math.max(0, m.hurtTimer - clampedDt);
        if (m.hurtFlash > 0) m.hurtFlash = Math.max(0, m.hurtFlash - clampedDt * 2.5);
        if (m.dying) {
          m.deathProgress = clamp((m.deathProgress || 0) + clampedDt / (m.deathDuration || 0.75), 0, 1);
        }
        updated++;
      }
    }

    var projLists = [
      Array.isArray(entityManager.arrows) ? entityManager.arrows : null,
      Array.isArray(entityManager.projectiles) ? entityManager.projectiles : null,
      Array.isArray(entityManager.witherSkulls) ? entityManager.witherSkulls : null
    ];
    for (var li = 0; li < projLists.length; li++) {
      var list = projLists[li];
      if (!list) continue;
      for (i = 0; i < list.length; i++) {
        var p = list[i];
        if (!p || !p._mpMirrored) continue;
        if (!p.stuck) {
          // Advance target gently along velocity between snapshots for crisp fast projectiles
          if (typeof p._mpTargetX === 'number') {
            p._mpTargetX += (p.vx || 0) * clampedDt * 0.5;
            p._mpTargetY += (p.vy || 0) * clampedDt * 0.5;
            p._mpTargetZ += (p.vz || 0) * clampedDt * 0.5;
            p.x += (p._mpTargetX - p.x) * posAlpha;
            p.y += (p._mpTargetY - p.y) * posAlpha;
            p.z += (p._mpTargetZ - p.z) * posAlpha;
          }
        } else if (typeof p._mpTargetX === 'number') {
          p.x += (p._mpTargetX - p.x) * posAlpha;
          p.y += (p._mpTargetY - p.y) * posAlpha;
          p.z += (p._mpTargetZ - p.z) * posAlpha;
        }
        updated++;
      }
    }

    var tnts = getTntList(entityManager);
    for (i = 0; i < tnts.length; i++) {
      var t = tnts[i];
      if (!t || !t._mpMirrored) continue;
      if (typeof t._mpTargetX === 'number') {
        t.x += (t._mpTargetX - t.x) * posAlpha;
        t.y += (t._mpTargetY - t.y) * posAlpha;
        t.z += (t._mpTargetZ - t.z) * posAlpha;
      }
      if (typeof t.fuse === 'number' && t.fuse > 0) {
        t.fuse = Math.max(0, t.fuse - clampedDt);
      }
      updated++;
    }

    return updated;
  };

  // ===========================================================================
  // 3. Guest-to-Host Entity Interaction Intents & Boss Bar Sync & Host Migration
  // ===========================================================================

  MPEntitiesPvPController.prototype._dispatchIntent = function (intent, opts) {
    var o = opts || {};
    var sender = typeof o.sendIntent === 'function' ? o.sendIntent : this._sendIntentFn;
    if (sender) {
      try {
        sender(intent);
        return true;
      } catch (_) {
        return false;
      }
    }
    var mp = o.multiplayer || this._multiplayer || (MC.Multiplayer || null);
    if (!mp) return false;
    if (typeof mp.sendEntityIntent === 'function') {
      return Boolean(mp.sendEntityIntent(intent));
    }
    if (mp._fastPath && typeof mp._fastPath.sendReliable === 'function') {
      var res = mp._fastPath.sendReliable(intent.type, intent);
      if (res && res.allDelivered) return true;
    }
    if (typeof mp.broadcastMinigame === 'function') {
      return Boolean(mp.broadcastMinigame(intent.type, intent));
    }
    return false;
  };

  MPEntitiesPvPController.prototype.sendMobHit = function (mobNetId, damage, knockback, weapon, fireAspect, opts) {
    if (!mobNetId) return { ok: false, sent: false, reason: 'missing_net_id', intent: null };
    var kb = normalizeVec3(knockback);
    var intent = {
      type: 'mob_hit',
      netId: String(mobNetId),
      damage: clamp(Number(damage) || 0, 0, MAX_HIT_DAMAGE),
      knockback: kb ? [round2(kb[0]), round2(kb[1]), round2(kb[2])] : null,
      weapon: cleanStr(weapon || '', 48),
      fireAspect: clamp(Math.floor(Number(fireAspect) || 0), 0, 5),
      isArrow: Boolean(opts && opts.isArrow),
      ts: getNowMs(opts && opts.nowMs)
    };
    var sent = this._dispatchIntent(intent, opts);
    return { ok: true, sent: sent, intent: intent };
  };

  MPEntitiesPvPController.prototype.sendMobInteract = function (mobNetId, action, itemId, opts) {
    if (!mobNetId) return { ok: false, sent: false, reason: 'missing_net_id', intent: null };
    var intent = {
      type: 'mob_interact',
      netId: String(mobNetId),
      action: cleanStr(action || 'interact', 32).toLowerCase() || 'interact',
      itemId: itemId !== undefined ? itemId : null,
      customName: (opts && opts.customName) ? cleanStr(opts.customName, 28) : undefined,
      ts: getNowMs(opts && opts.nowMs)
    };
    var sent = this._dispatchIntent(intent, opts);
    return { ok: true, sent: sent, intent: intent };
  };

  MPEntitiesPvPController.prototype._findMobByNetId = function (entityManager, netId) {
    if (!entityManager || !Array.isArray(entityManager.mobs)) return null;
    var key = String(netId);
    for (var i = 0; i < entityManager.mobs.length; i++) {
      var m = entityManager.mobs[i];
      if (!m) continue;
      if (String(m.netId) === key || String(m.id) === key) return m;
    }
    return null;
  };

  MPEntitiesPvPController.prototype.handleHostEntityIntent = function (intent, fromPeerId, entityManager, opts) {
    if (!intent || typeof intent !== 'object' || !entityManager) {
      return { ok: false, reason: 'invalid_args' };
    }
    var o = opts || {};
    if (this._guestManaged && !o.forceHost) {
      return { ok: false, reason: 'not_host' };
    }

    var netId = String(intent.netId || intent.mobNetId || '');
    var mob = this._findMobByNetId(entityManager, netId);
    if (!mob || mob.alive === false) {
      return { ok: false, reason: 'mob_not_found', netId: netId };
    }

    // Optional proximity anti-cheat guard when peer position is known
    if (o.peerPos) {
      var pp = extractPos(o.peerPos);
      if (pp) {
        var maxRange = intent.isArrow ? MAX_PROJECTILE_INTENT_RANGE : MAX_MELEE_INTENT_RANGE;
        var dist = Math.hypot((mob.x || 0) - pp[0], (mob.y || 0) - pp[1], (mob.z || 0) - pp[2]);
        if (dist > maxRange) {
          return { ok: false, reason: 'out_of_range', distance: round2(dist) };
        }
      }
    }

    var audio = o.audio || this._audio || entityManager.audio || null;
    var peerProxy = {
      id: fromPeerId || 'guest',
      playerId: fromPeerId || 'guest',
      pos: extractPos(o.peerPos) || [mob.x || 0, mob.y || 0, mob.z || 0]
    };

    if (intent.type === 'mob_hit') {
      var dmg = clamp(Number(intent.damage) || 0, 0, MAX_HIT_DAMAGE);
      if (dmg <= 0) return { ok: false, reason: 'zero_damage', netId: mob.netId };
      var kb = normalizeVec3(intent.knockback);
      var fireAspect = clamp(Math.floor(Number(intent.fireAspect) || 0), 0, 5);

      var applied = false;
      if (typeof entityManager.damageMob === 'function') {
        applied = Boolean(entityManager.damageMob(mob, dmg, kb, audio, {
          fireAspectLevel: fireAspect,
          weapon: intent.weapon || null,
          isArrow: Boolean(intent.isArrow),
          fromPlayer: true,
          attacker: peerProxy
        }));
      } else {
        // Fallback authoritative hit application for lightweight/mock entity managers
        if (mob.hurtCooldown > 0) {
          return { ok: true, action: 'mob_hit', applied: false, reason: 'mob_invulnerable', netId: mob.netId, hp: mob.hp };
        }
        mob.hp = Math.max(0, (typeof mob.hp === 'number' ? mob.hp : 10) - dmg);
        mob.hurtTimer = 0.5;
        mob.hurtCooldown = 0.5;
        mob.hurtFlash = 1.0;
        if (kb) {
          mob.vx = (mob.vx || 0) + kb[0];
          mob.vy = Math.max(mob.vy || 0, kb[1]);
          mob.vz = (mob.vz || 0) + kb[2];
        }
        if (fireAspect > 0 && !mob.fireImmune) {
          mob.fireTimer = Math.max(mob.fireTimer || 0, fireAspect * 4.0);
          try { mob.onFire = true; } catch (_) {}
        }
        if (mob.hp <= 0) {
          mob.alive = false;
          mob.dying = true;
        }
        applied = true;
      }

      return {
        ok: true,
        action: 'mob_hit',
        netId: mob.netId,
        fromPeerId: fromPeerId || '',
        applied: applied,
        hp: mob.hp,
        maxHp: mob.maxHp,
        alive: mob.alive !== false,
        killed: mob.alive === false || mob.hp <= 0,
        onFire: isMobOnFire(mob)
      };
    }

    if (intent.type === 'mob_interact') {
      var reqAction = cleanStr(intent.action || 'interact', 32).toLowerCase();
      var itemId = intent.itemId;
      var interactRes = null;

      if (typeof entityManager.interactMob === 'function') {
        interactRes = entityManager.interactMob(mob, peerProxy, itemId, audio, {
          action: reqAction,
          customName: intent.customName,
          fromPeerId: fromPeerId
        });
      }

      if (!interactRes) {
        if (reqAction === 'tame') {
          mob.tamed = true;
          mob.owner = fromPeerId || 'guest';
          mob.angry = false;
          mob.provoked = false;
          mob.passive = true;
          if (mob.type === 'wolf') {
            mob.maxHp = Math.max(mob.maxHp || 8, 20);
            mob.hp = mob.maxHp;
          }
          interactRes = { action: 'tamed', consumed: true, mob: mob };
        } else if (reqAction === 'shear' && mob.type === 'sheep' && !mob.sheared) {
          mob.sheared = true;
          interactRes = { action: 'sheared', consumed: false, mob: mob, drop: 'wool' };
        } else if (reqAction === 'milk' && mob.type === 'cow' && !mob.isBaby) {
          interactRes = { action: 'milk', consumed: false, replaceWith: (MC.ITEMS && MC.ITEMS.MILK_BUCKET) || 319, mob: mob };
        } else if (reqAction === 'breed' || reqAction === 'feed') {
          if (typeof mob.hp === 'number' && typeof mob.maxHp === 'number' && mob.hp < mob.maxHp) {
            mob.hp = Math.min(mob.maxHp, mob.hp + 4);
            interactRes = { action: 'healed', consumed: true, mob: mob };
          } else if (!mob.isBaby && !(mob.breedCooldown > 0)) {
            mob.loveTimer = 25.0;
            interactRes = { action: 'breed', consumed: true, mob: mob };
          }
        } else if (reqAction === 'sit' && mob.tamed) {
          mob.sitting = !mob.sitting;
          interactRes = { action: mob.sitting ? 'sit' : 'stand', consumed: false, mob: mob };
        } else if (reqAction === 'trade' && mob.type === 'villager') {
          interactRes = { action: 'trade', consumed: false, mob: mob, profession: mob.profession || 'farmer', trades: mob.trades || [] };
        } else if (reqAction === 'name' && intent.customName && mob.type !== 'ender_dragon') {
          mob.customName = cleanStr(intent.customName, 28);
          mob.persistent = true;
          interactRes = { action: 'named', consumed: true, mob: mob, customName: mob.customName };
        }
      }

      if (!interactRes) {
        return { ok: false, reason: 'interaction_not_applicable', action: reqAction, netId: mob.netId };
      }

      return {
        ok: true,
        action: interactRes.action || reqAction,
        netId: mob.netId,
        fromPeerId: fromPeerId || '',
        result: interactRes
      };
    }

    return { ok: false, reason: 'unknown_intent_type', type: intent.type };
  };

  MPEntitiesPvPController.prototype.getSyncedBossInfo = function (entityManager, refPos) {
    // 1. Prefer live boss mob in entityManager (both host and mirrored guest bosses)
    if (entityManager) {
      if (typeof entityManager.getBossInfo === 'function') {
        var nativeBoss = entityManager.getBossInfo(refPos);
        if (nativeBoss) {
          return {
            netId: (nativeBoss.mob && nativeBoss.mob.netId) || (this._syncedBoss && this._syncedBoss.netId) || null,
            name: nativeBoss.name,
            type: nativeBoss.type,
            hp: nativeBoss.hp,
            maxHp: nativeBoss.maxHp,
            percent: nativeBoss.maxHp > 0 ? clamp((nativeBoss.hp / nativeBoss.maxHp) * 100, 0, 100) : 0,
            invulnerable: Boolean(nativeBoss.invulnerable),
            witherArmor: Boolean(nativeBoss.witherArmor),
            anger: nativeBoss.anger || 0,
            sonicCharge: nativeBoss.sonicCharge || 0,
            mob: nativeBoss.mob || null
          };
        }
      } else if (Array.isArray(entityManager.mobs)) {
        var rp = extractPos(refPos);
        var best = null;
        var bestDist = Infinity;
        for (var i = 0; i < entityManager.mobs.length; i++) {
          var m = entityManager.mobs[i];
          if (!m || !m.alive || !isBossMob(m)) continue;
          var d = rp ? Math.hypot((m.x || 0) - rp[0], (m.y || 0) - rp[1], (m.z || 0) - rp[2]) : i;
          if (d < bestDist) {
            bestDist = d;
            best = m;
          }
        }
        if (best) {
          var bhp = Math.max(0, Math.ceil(best.hp));
          return {
            netId: best.netId || null,
            name: best.customName || BOSS_DEFAULT_NAMES[best.type] || 'Boss',
            type: best.type,
            hp: bhp,
            maxHp: best.maxHp,
            percent: best.maxHp > 0 ? clamp((bhp / best.maxHp) * 100, 0, 100) : 0,
            invulnerable: Boolean(best.invulnerable),
            witherArmor: Boolean(best.witherArmor),
            anger: best.type === 'warden' ? (best.anger || 0) : 0,
            sonicCharge: best.type === 'warden' ? (best.sonicCharge || 0) : 0,
            mob: best
          };
        }
      }
    }

    // 2. Fallback to latest synced boss summary on guests (e.g., boss outside cull range)
    if (this._guestManaged && this._syncedBoss && this._syncedBoss.hp > 0) {
      var sb = this._syncedBoss;
      return {
        netId: sb.netId || null,
        name: sb.name || BOSS_DEFAULT_NAMES[sb.type] || 'Boss',
        type: sb.type,
        hp: sb.hp,
        maxHp: sb.maxHp,
        percent: sb.maxHp > 0 ? clamp((sb.hp / sb.maxHp) * 100, 0, 100) : 0,
        invulnerable: Boolean(sb.invulnerable),
        witherArmor: Boolean(sb.witherArmor),
        anger: sb.anger || 0,
        sonicCharge: sb.sonicCharge || 0,
        mob: null
      };
    }

    return null;
  };

  MPEntitiesPvPController.prototype.onHostChanged = function (isNowHost, entityManager) {
    var promote = Boolean(isNowHost);
    this._isHost = promote;
    this._guestManaged = !promote;

    var preservedCount = 0;
    var maxIdNum = this._nextNetId - 1;

    if (entityManager) {
      entityManager._mpGuestManaged = !promote;
      var lists = [
        { arr: entityManager.mobs, prefix: 'm' },
        { arr: entityManager.arrows, prefix: 'a' },
        { arr: entityManager.projectiles, prefix: 'p' },
        { arr: entityManager.witherSkulls, prefix: 'w' },
        { arr: getTntList(entityManager), prefix: 't' }
      ];

      for (var li = 0; li < lists.length; li++) {
        var arr = lists[li].arr;
        if (!Array.isArray(arr)) continue;
        for (var i = 0; i < arr.length; i++) {
          var ent = arr[i];
          if (!ent) continue;
          if (ent.netId) {
            preservedCount++;
            var num = parseNetIdNumber(ent.netId);
            if (num > maxIdNum) maxIdNum = num;
          }
          if (promote) {
            ent._mpMirrored = false;
            // Snap cleanly to latest interpolated position as new authoritative state
            delete ent._mpTargetX;
            delete ent._mpTargetY;
            delete ent._mpTargetZ;
            delete ent._mpTargetYaw;
            if (!ent.netId) {
              this._nextNetId = Math.max(this._nextNetId, maxIdNum + 1);
              this._ensureNetId(ent, lists[li].prefix);
              maxIdNum = Math.max(maxIdNum, parseNetIdNumber(ent.netId));
            }
          }
        }
      }
    }

    this._nextNetId = Math.max(this._nextNetId, maxIdNum + 1);
    if (promote) {
      // Force full keyframe on next buildEntitySnapshot so all remaining guests resync cleanly
      this._lastSentState = Object.create(null);
      this._snapshotsSinceKeyframe = 0;
      this._lastSnapSentAt = 0;
    } else {
      // Accept new host's sequence numbers cleanly
      this._lastAppliedSeq = 0;
    }

    return {
      isHost: promote,
      guestManaged: !promote,
      preservedCount: preservedCount,
      nextNetId: this._nextNetId
    };
  };

  // ===========================================================================
  // 4. Wired PvP Combat
  // ===========================================================================

  MPEntitiesPvPController.prototype.isPvpAllowed = function (opts) {
    var o = opts || {};
    if (typeof o.pvpEnabled === 'boolean') return o.pvpEnabled;
    var mp = o.multiplayer || this._multiplayer || (MC.Multiplayer || null);
    if (mp && typeof mp.isPvpEnabled === 'function') {
      return Boolean(mp.isPvpEnabled());
    }
    var world = o.world || this._world;
    if (world && typeof world.pvpEnabled === 'boolean') return world.pvpEnabled;
    if (world && typeof world.pvp === 'boolean') return world.pvp;
    return true;
  };

  MPEntitiesPvPController.prototype._notifyPvpDisabled = function (opts) {
    var o = opts || {};
    var now = getNowMs(o.nowMs);
    if (!o.forceNotice && (now - this._lastPvpNoticeAt) < PVP_NOTICE_COOLDOWN_MS) {
      return false;
    }
    this._lastPvpNoticeAt = now;
    if (typeof o.onActionbar === 'function') {
      o.onActionbar(PVP_DISABLED_NOTICE);
      return true;
    }
    var ui = o.ui || this._ui;
    if (ui && typeof ui.showActionbar === 'function') {
      ui.showActionbar(PVP_DISABLED_NOTICE);
      return true;
    }
    return false;
  };

  MPEntitiesPvPController.prototype.checkPvpHit = function (attacker, remotePlayers, opts) {
    var o = opts || {};
    if (!Array.isArray(remotePlayers) || remotePlayers.length === 0) {
      return { hit: false, blocked: false, target: null, targetId: null };
    }

    var attackerId = String(o.attackerId || extractPeerId(attacker) || '');
    var attackerDim = o.dimension || (attacker && attacker.dimension) || '';
    var isProjMode = Boolean(o.mode === 'projectile' || o.projectile);
    var bestTarget = null;
    var bestDist = Infinity;
    var bestHitPoint = null;
    var hitDir = null;

    if (isProjMode) {
      var proj = o.projectile || attacker;
      var pPos = extractPos(proj);
      if (!pPos) return { hit: false, blocked: false, target: null, targetId: null };

      var prevPos = (proj && typeof proj.prevX === 'number')
        ? [proj.prevX, proj.prevY, proj.prevZ]
        : (o.prevPos ? extractPos(o.prevPos) : null);
      var radius = (typeof o.projectileRadius === 'number') ? o.projectileRadius : (Number(proj && proj.radius) || 0.15);
      var ownerId = String(o.ownerId || (proj && (proj.ownerId || proj.ownerPeerId)) || attackerId);

      var segDx = prevPos ? (pPos[0] - prevPos[0]) : 0;
      var segDy = prevPos ? (pPos[1] - prevPos[1]) : 0;
      var segDz = prevPos ? (pPos[2] - prevPos[2]) : 0;
      var segLen = Math.hypot(segDx, segDy, segDz);

      for (var pi = 0; pi < remotePlayers.length; pi++) {
        var rpP = remotePlayers[pi];
        if (!rpP || rpP.dead) continue;
        var rpPId = extractPeerId(rpP);
        if (ownerId && rpPId && ownerId === rpPId) continue;
        if (attackerDim && rpP.dimension && rpP.dimension !== attackerDim) continue;

        var rPosP = extractPos(rpP);
        if (!rPosP) continue;
        var crouchP = Boolean(rpP.sneaking || rpP.crouching || rpP.crouch);
        var hP = crouchP ? PLAYER_CROUCH_HEIGHT : PLAYER_HEIGHT;
        var minXP = rPosP[0] - PLAYER_HALF_W - radius;
        var maxXP = rPosP[0] + PLAYER_HALF_W + radius;
        var minYP = rPosP[1] - radius;
        var maxYP = rPosP[1] + hP + radius;
        var minZP = rPosP[2] - PLAYER_HALF_W - radius;
        var maxZP = rPosP[2] + PLAYER_HALF_W + radius;

        var hitT = -1;
        if (prevPos && segLen > 1e-5) {
          hitT = rayIntersectsAABB(
            prevPos,
            [segDx / segLen, segDy / segLen, segDz / segLen],
            minXP, minYP, minZP, maxXP, maxYP, maxZP,
            segLen
          );
        } else if (
          pPos[0] >= minXP && pPos[0] <= maxXP &&
          pPos[1] >= minYP && pPos[1] <= maxYP &&
          pPos[2] >= minZP && pPos[2] <= maxZP
        ) {
          hitT = 0;
        }

        if (hitT >= 0 && hitT < bestDist) {
          bestDist = hitT;
          bestTarget = rpP;
          bestHitPoint = prevPos && segLen > 1e-5
            ? [prevPos[0] + (segDx / segLen) * hitT, prevPos[1] + (segDy / segLen) * hitT, prevPos[2] + (segDz / segLen) * hitT]
            : [pPos[0], pPos[1], pPos[2]];
          var vLen = Math.hypot(proj.vx || segDx || 0, proj.vz || segDz || 0) || 1;
          hitDir = [(proj.vx || segDx || 0) / vLen, 0, (proj.vz || segDz || 0) / vLen];
        }
      }
    } else {
      if (!attacker) return { hit: false, blocked: false, target: null, targetId: null };
      var aPos = extractPos(attacker);
      if (!aPos) return { hit: false, blocked: false, target: null, targetId: null };
      var aCrouch = Boolean(attacker.sneaking || attacker.crouching);
      var eyeH = (typeof attacker.currentEyeHeight === 'number')
        ? attacker.currentEyeHeight
        : (aCrouch ? PLAYER_CROUCH_EYE_HEIGHT : PLAYER_EYE_HEIGHT);
      var origin = o.origin ? extractPos(o.origin) : [aPos[0], aPos[1] + eyeH, aPos[2]];
      var dir = o.dir ? normalizeVec3(o.dir) : extractForward(attacker);
      var dirLen = Math.hypot(dir[0], dir[1], dir[2]) || 1;
      dir = [dir[0] / dirLen, dir[1] / dirLen, dir[2] / dirLen];

      var reach = (typeof o.reach === 'number' && o.reach > 0)
        ? o.reach
        : (attacker.gameMode === 'creative' ? 4.5 : 3.2);
      var coneCos = (typeof o.coneCos === 'number') ? o.coneCos : 0.88;
      var bestIsExact = false;

      for (var mi = 0; mi < remotePlayers.length; mi++) {
        var rp = remotePlayers[mi];
        if (!rp || rp.dead) continue;
        var rpId = extractPeerId(rp);
        if (attackerId && rpId && attackerId === rpId) continue;
        if (attackerDim && rp.dimension && rp.dimension !== attackerDim) continue;

        var rPos = extractPos(rp);
        if (!rPos) continue;
        var crouch = Boolean(rp.sneaking || rp.crouching || rp.crouch);
        var h = crouch ? PLAYER_CROUCH_HEIGHT : PLAYER_HEIGHT;

        var tRay = rayIntersectsAABB(
          origin, dir,
          rPos[0] - PLAYER_HALF_W, rPos[1], rPos[2] - PLAYER_HALF_W,
          rPos[0] + PLAYER_HALF_W, rPos[1] + h, rPos[2] + PLAYER_HALF_W,
          reach
        );

        if (tRay >= 0) {
          if (!bestIsExact || tRay < bestDist) {
            bestIsExact = true;
            bestDist = tRay;
            bestTarget = rp;
            bestHitPoint = [origin[0] + dir[0] * tRay, origin[1] + dir[1] * tRay, origin[2] + dir[2] * tRay];
            hitDir = [dir[0], 0, dir[2]];
          }
        } else if (!bestIsExact) {
          // Forgiving close-range melee cone check against torso center
          var cx = rPos[0] - origin[0];
          var cy = (rPos[1] + h * 0.55) - origin[1];
          var cz = rPos[2] - origin[2];
          var cDist = Math.hypot(cx, cy, cz);
          if (cDist > 1e-4 && cDist <= reach + PLAYER_HALF_W) {
            var dot = (cx * dir[0] + cy * dir[1] + cz * dir[2]) / cDist;
            if (dot >= coneCos && cDist < bestDist) {
              bestDist = cDist;
              bestTarget = rp;
              bestHitPoint = [rPos[0], rPos[1] + h * 0.55, rPos[2]];
              hitDir = [cx / cDist, 0, cz / cDist];
            }
          }
        }
      }
    }

    if (!bestTarget) {
      return { hit: false, blocked: false, target: null, targetId: null };
    }

    var targetId = extractPeerId(bestTarget);
    if (!this.isPvpAllowed(o)) {
      this._notifyPvpDisabled(o);
      return {
        hit: true,
        blocked: true,
        reason: 'pvp_disabled',
        notice: PVP_DISABLED_NOTICE,
        target: bestTarget,
        targetId: targetId,
        distance: round2(bestDist)
      };
    }

    var dmg = clamp(Number(o.damage !== undefined ? o.damage : (isProjMode && o.projectile && o.projectile.damage) || 4), 0, MAX_HIT_DAMAGE);
    var kbStrength = (typeof o.knockbackStrength === 'number') ? o.knockbackStrength : (isProjMode ? 4.2 : 5.2);
    var kbUp = (typeof o.knockbackUp === 'number') ? o.knockbackUp : 3.4;
    var hLen = hitDir ? (Math.hypot(hitDir[0], hitDir[2]) || 1) : 1;
    var knockback = o.knockback
      ? normalizeVec3(o.knockback)
      : [round2((hitDir ? hitDir[0] : 0) / hLen * kbStrength), round2(kbUp), round2((hitDir ? hitDir[2] : 0) / hLen * kbStrength)];

    var attackerPos = extractPos(attacker);
    var combatEvent = {
      targetId: targetId,
      attackerId: attackerId,
      attackerName: cleanStr(o.attackerName || (attacker && attacker.name) || 'Player', 24),
      damage: dmg,
      knockback: knockback,
      weapon: cleanStr(o.weapon || '', 48),
      source: o.source || (isProjMode ? 'arrow' : 'player'),
      isArrow: Boolean(isProjMode || o.isArrow),
      isAxe: Boolean(o.isAxe || isAxeWeapon(o.weapon, o.source)),
      fireAspect: clamp(Math.floor(Number(o.fireAspect) || 0), 0, 5),
      attackerPos: attackerPos ? [round2(attackerPos[0]), round2(attackerPos[1]), round2(attackerPos[2])] : null
    };

    var sent = false;
    var mp = o.multiplayer || this._multiplayer || (MC.Multiplayer || null);
    if (o.send !== false && mp && typeof mp.sendCombat === 'function') {
      sent = Boolean(mp.sendCombat(targetId, dmg, knockback, combatEvent));
    }

    return {
      hit: true,
      blocked: false,
      sent: sent,
      target: bestTarget,
      targetId: targetId,
      distance: round2(bestDist),
      hitPoint: bestHitPoint,
      knockback: knockback,
      combatEvent: combatEvent
    };
  };

  MPEntitiesPvPController.prototype._getPlayerHp = function (player) {
    if (typeof player.health === 'number') return player.health;
    if (typeof player.hp === 'number') return player.hp;
    return 20;
  };

  MPEntitiesPvPController.prototype._setPlayerHp = function (player, nextHp) {
    var clamped = Math.max(0, nextHp);
    if (typeof player.health === 'number') {
      player.health = clamped;
      if (typeof player.hp === 'number') {
        try { player.hp = clamped; } catch (_) {}
      }
    } else {
      player.hp = clamped;
    }
    return clamped;
  };

  MPEntitiesPvPController.prototype._isFrontalShieldBlock = function (localPlayer, combatEvent) {
    var isBlocking = Boolean(localPlayer.isBlocking || localPlayer.blocking);
    if (!isBlocking || localPlayer.shieldDisabled) return false;

    var yaw = (typeof localPlayer.yaw === 'number' && isFinite(localPlayer.yaw)) ? localPlayer.yaw : 0;
    var fwdX = Math.sin(yaw);
    var fwdZ = -Math.cos(yaw);

    var pPos = extractPos(localPlayer);
    var aPos = extractPos(combatEvent.attackerPos);
    var toAttX = 0;
    var toAttZ = 0;
    var hasDir = false;

    if (pPos && aPos) {
      toAttX = aPos[0] - pPos[0];
      toAttZ = aPos[2] - pPos[2];
      hasDir = Math.hypot(toAttX, toAttZ) > 1e-4;
    } else if (combatEvent.knockback) {
      var kb = normalizeVec3(combatEvent.knockback);
      if (kb && Math.hypot(kb[0], kb[2]) > 1e-4) {
        toAttX = -kb[0];
        toAttZ = -kb[2];
        hasDir = true;
      }
    }

    if (!hasDir) return true;
    var len = Math.hypot(toAttX, toAttZ) || 1;
    var dot = (toAttX / len) * fwdX + (toAttZ / len) * fwdZ;
    return dot >= 0.0; // Authentic 180-degree frontal blocking arc
  };

  MPEntitiesPvPController.prototype.applyIncomingPvpHit = function (localPlayer, combatEvent, opts) {
    var o = opts || {};
    if (!localPlayer || !combatEvent || typeof combatEvent !== 'object') {
      return { applied: false, reason: 'invalid_args' };
    }

    if (!this.isPvpAllowed(o)) {
      return { applied: false, reason: 'pvp_disabled' };
    }
    if (localPlayer.dead) {
      return { applied: false, reason: 'dead' };
    }
    if (localPlayer.gameMode === 'creative') {
      return { applied: false, reason: 'creative' };
    }
    if (o.localPlayerId && combatEvent.targetId && String(o.localPlayerId) !== String(combatEvent.targetId)) {
      return { applied: false, reason: 'wrong_target' };
    }

    var now = getNowMs(o.nowMs);
    var invulnUntil = this._playerIFrameUntil ? (this._playerIFrameUntil.get(localPlayer) || 0) : (localPlayer._pvpInvulnUntil || 0);
    if (invulnUntil > now) {
      return { applied: false, reason: 'invulnerable', remainingMs: invulnUntil - now };
    }
    if (invulnUntil === 0 && typeof localPlayer.invulnTimer === 'number' && localPlayer.invulnTimer > 0) {
      return { applied: false, reason: 'invulnerable', remainingMs: Math.round(localPlayer.invulnTimer * 1000) };
    }

    var rawDamage = clamp(Number(combatEvent.damage) || 0, 0, MAX_HIT_DAMAGE);
    if (rawDamage <= 0) {
      return { applied: false, reason: 'zero_damage' };
    }

    var kb = normalizeVec3(combatEvent.knockback);
    var audio = o.audio || this._audio || null;
    var ui = o.ui || this._ui || null;
    var mp = o.multiplayer || this._multiplayer || null;

    // 1. Frontal Shield Block
    if (this._isFrontalShieldBlock(localPlayer, combatEvent)) {
      var shieldNextUntil = now + SHIELD_IFRAME_MS;
      if (this._playerIFrameUntil) this._playerIFrameUntil.set(localPlayer, shieldNextUntil);
      localPlayer._pvpInvulnUntil = shieldNextUntil;
      localPlayer.invulnTimer = SHIELD_IFRAME_MS / 1000;
      localPlayer.hurtFlash = 0.2;
      localPlayer.lastHitBlocked = true;

      if (kb) {
        localPlayer.vx = (localPlayer.vx || 0) + kb[0] * 0.2;
        localPlayer.vz = (localPlayer.vz || 0) + kb[2] * 0.2;
      }

      // Compute attacker recoil knockback opposite incoming hit direction
      var recoilX = 0;
      var recoilZ = 0;
      if (kb && Math.hypot(kb[0], kb[2]) > 1e-4) {
        var kl = Math.hypot(kb[0], kb[2]);
        recoilX = round2((-kb[0] / kl) * 4.5);
        recoilZ = round2((-kb[2] / kl) * 4.5);
      } else {
        var yawB = localPlayer.yaw || 0;
        recoilX = round2(Math.sin(yawB) * 4.5);
        recoilZ = round2(-Math.cos(yawB) * 4.5);
      }
      var attackerKnockback = [recoilX, 2.2, recoilZ];

      var shieldDisabled = false;
      if (combatEvent.isAxe || isAxeWeapon(combatEvent.weapon, combatEvent.source)) {
        shieldDisabled = true;
        localPlayer.shieldDisabled = true;
        localPlayer.shieldDisableTimer = SHIELD_DISABLE_SEC;
        localPlayer.isBlocking = false;
      }

      playAudioSafe(audio, ['playShieldBlock', 'playHit']);
      if (typeof o.onShieldRecoil === 'function') {
        o.onShieldRecoil({ attackerId: combatEvent.attackerId || combatEvent.from || '', knockback: attackerKnockback });
      }

      return {
        applied: true,
        blockedByShield: true,
        damage: 0,
        rawDamage: rawDamage,
        remainingHp: this._getPlayerHp(localPlayer),
        shieldDisabled: shieldDisabled,
        attackerKnockback: attackerKnockback,
        sound: 'shield_block',
        ignited: false,
        died: false,
        deathMessage: null
      };
    }

    // 2. Unblocked Hit: 500ms i-frames, HP reduction, knockback, Fire Aspect, tilt/flash
    var nextUntil = now + PVP_IFRAME_MS;
    if (this._playerIFrameUntil) this._playerIFrameUntil.set(localPlayer, nextUntil);
    localPlayer._pvpInvulnUntil = nextUntil;
    localPlayer.invulnTimer = PVP_IFRAME_MS / 1000;
    localPlayer.lastHitBlocked = false;

    var prevHp = this._getPlayerHp(localPlayer);
    var remainingHp = this._setPlayerHp(localPlayer, prevHp - rawDamage);

    if (kb) {
      localPlayer.vx = (localPlayer.vx || 0) + kb[0];
      localPlayer.vy = Math.max(localPlayer.vy || 0, kb[1]);
      localPlayer.vz = (localPlayer.vz || 0) + kb[2];
    }

    // Hurt flash & directional camera tilt
    localPlayer.hurtFlash = 1.0;
    var tiltSign = localPlayer._damageTiltSign || 1;
    localPlayer.damageTilt = tiltSign;
    localPlayer._damageTiltSign = -tiltSign;

    // Fire Aspect ignition
    var fireAspect = clamp(Math.floor(Number(combatEvent.fireAspect) || 0), 0, 5);
    var fireResistant = typeof localPlayer.hasEffect === 'function' && localPlayer.hasEffect('fire_resistance');
    var ignited = false;
    if (fireAspect > 0 && !fireResistant) {
      var burnSec = fireAspect * 4.0;
      localPlayer.fireTimer = Math.max(localPlayer.fireTimer || 0, burnSec);
      localPlayer.fireTicks = Math.max(localPlayer.fireTicks || 0, Math.round(burnSec * 20));
      try { localPlayer.onFire = true; } catch (_) {}
      ignited = true;
    }

    playAudioSafe(audio, ['playHurt', 'playDamage']);

    var died = false;
    var deathMessage = null;
    if (remainingHp <= 0) {
      died = true;
      localPlayer.dead = true;
      localPlayer.isBlocking = false;

      var victimName = cleanStr(o.victimName || localPlayer.name || 'Player', 24) || 'Player';
      var attackerName = cleanStr(
        combatEvent.attackerName || combatEvent.fromName || combatEvent.senderName || combatEvent.attackerId || 'Player',
        24
      ) || 'Player';
      var verb = isProjectileSource(combatEvent) ? 'was shot by' : 'was slain by';
      deathMessage = victimName + ' ' + verb + ' ' + attackerName;

      if (ui && typeof ui.addChatMessage === 'function') {
        ui.addChatMessage(deathMessage, 'sys');
      }
      if (typeof o.onDeathChat === 'function') {
        o.onDeathChat(deathMessage);
      }
      if (o.broadcastDeath !== false && mp && typeof mp.sendChat === 'function') {
        try { mp.sendChat(deathMessage); } catch (_) {}
      }
    }

    return {
      applied: true,
      blockedByShield: false,
      damage: rawDamage,
      remainingHp: remainingHp,
      knockback: kb,
      ignited: ignited,
      fireTimer: ignited ? localPlayer.fireTimer : (localPlayer.fireTimer || 0),
      hurtFlash: localPlayer.hurtFlash,
      damageTilt: localPlayer.damageTilt,
      died: died,
      deathMessage: deathMessage
    };
  };

  // ===========================================================================
  // 5. Authentic Minecraft Tab Player List & Transport/Reconnect HUD
  // ===========================================================================

  MPEntitiesPvPController.prototype._getTransportStats = function (overrideStats) {
    if (overrideStats && typeof overrideStats === 'object') return overrideStats;
    var mp = (this._hudOpts && this._hudOpts.multiplayer) || this._multiplayer || (MC.Multiplayer || null);
    if (mp && typeof mp.getTransportStats === 'function') {
      try {
        var s = mp.getTransportStats();
        if (s) return s;
      } catch (_) {}
    }
    if (mp && mp._fastPath && typeof mp._fastPath.getStats === 'function') {
      try {
        var fp = mp._fastPath.getStats();
        if (fp) return fp;
      } catch (_) {}
    }
    return this._hudTransportStats || { transport: 'http', connectedPeers: 0, totalPeers: 0, avgRttMs: null, peerStats: {} };
  };

  MPEntitiesPvPController.prototype._getMultiplayerStatus = function () {
    if (this._hudOpts && typeof this._hudOpts.getStatus === 'function') {
      return this._hudOpts.getStatus();
    }
    var mp = (this._hudOpts && this._hudOpts.multiplayer) || this._multiplayer || (MC.Multiplayer || null);
    if (mp && typeof mp.getStatus === 'function') {
      return mp.getStatus();
    }
    return { connected: false, players: [] };
  };

  MPEntitiesPvPController.prototype._renderTabOverlay = function () {
    var el = this._hudEls.tab;
    if (!el) return;
    if (!this._hudTabOpen) {
      el.style.display = 'none';
      return;
    }
    var status = this._getMultiplayerStatus();
    if (!status || status.connected === false) {
      el.style.display = 'none';
      return;
    }
    var stats = this._getTransportStats();
    var data = buildTabListData(status, stats);

    var rowsHtml = '';
    for (var i = 0; i < data.players.length; i++) {
      var p = data.players[i];
      var barsHtml = '<span class="ov-mp-bars" aria-label="Ping ' + p.pingBars + ' of 5">';
      for (var b = 1; b <= 5; b++) {
        var active = b <= p.pingBars;
        var cls = active ? (p.pingBars >= 4 ? 'on-good' : (p.pingBars >= 3 ? 'on-mid' : 'on-bad')) : 'off';
        barsHtml += '<i class="ov-mp-bar b' + b + ' ' + cls + '"></i>';
      }
      barsHtml += '</span>';

      var badgeCls = p.transport === 'p2p' ? 'p2p' : (p.transport === 'local' ? 'local' : 'http');
      var tags = '';
      if (p.isHost) tags += '<span class="ov-mp-host-tag">(Host)</span>';
      if (p.isLocal) tags += '<span class="ov-mp-you-tag">You</span>';

      rowsHtml +=
        '<div class="ov-mp-row">' +
          '<span class="ov-mp-name">' + escapeHtml(p.name) + tags + '</span>' +
          '<span class="ov-mp-meta">' +
            '<span class="ov-mp-tr ' + badgeCls + '">' + escapeHtml(p.transportBadge) + '</span>' +
            barsHtml +
          '</span>' +
        '</div>';
    }

    var pvpCls = data.pvpEnabled ? 'on' : 'off';
    el.innerHTML =
      '<div class="ov-mp-tab-hdr">' +
        '<span class="ov-mp-room">Room <strong>' + escapeHtml(data.roomCode) + '</strong></span>' +
        '<span class="ov-mp-count">' + data.playerCount + '/' + data.maxPlayers + '</span>' +
        '<span class="ov-mp-pvp ' + pvpCls + '">' + escapeHtml(data.pvpLabel) + '</span>' +
      '</div>' +
      '<div class="ov-mp-tab-list">' + rowsHtml + '</div>';
    el.style.display = 'block';
  };

  MPEntitiesPvPController.prototype._renderConnectionPill = function () {
    var el = this._hudEls.pill;
    if (!el) return;
    if (this._hudOpts && this._hudOpts.showPill === false) {
      el.style.display = 'none';
      return;
    }
    var info = formatConnectionPill(this._hudConnectionState, this._getTransportStats(this._hudTransportStats));
    if (!info.visible) {
      el.style.display = 'none';
      return;
    }
    el.className = 'ov-mp-pill tone-' + info.tone;
    el.innerHTML =
      '<span class="ov-mp-dot"></span>' +
      '<span class="ov-mp-pill-label">' + escapeHtml(info.label) + '</span>' +
      (info.detail ? '<span class="ov-mp-pill-detail">' + escapeHtml(info.detail) + '</span>' : '');
    el.style.display = 'inline-flex';
  };

  MPEntitiesPvPController.prototype.setConnectionState = function (state, stats) {
    this._hudConnectionState = String(state || 'offline').toLowerCase();
    if (stats && typeof stats === 'object') {
      this._hudTransportStats = stats;
    }
    this._renderConnectionPill();
    if (this._hudTabOpen) this._renderTabOverlay();
    return formatConnectionPill(this._hudConnectionState, this._getTransportStats(this._hudTransportStats));
  };

  MPEntitiesPvPController.prototype.initHud = function (opts) {
    if (this._hudMounted) this.destroyHud();
    var o = opts || {};
    this._hudOpts = o;
    if (o.multiplayer) this._multiplayer = o.multiplayer;

    var doc = o.document || (typeof document !== 'undefined' ? document : null);
    var win = o.window || (typeof window !== 'undefined' ? window : null);
    if (!doc || !doc.body || !doc.head) {
      this._hudMounted = true;
      return { mounted: false, headless: true };
    }

    // 1. Inject scoped CSS once
    var styleEl = doc.getElementById(HUD_STYLE_ID);
    if (!styleEl) {
      styleEl = doc.createElement('style');
      styleEl.id = HUD_STYLE_ID;
      styleEl.textContent =
        '#' + HUD_PILL_ID + '{position:fixed;top:10px;right:12px;z-index:1150;display:none;align-items:center;gap:6px;' +
        'padding:4px 9px;border-radius:4px;background:rgba(12,15,20,0.72);border:1px solid rgba(255,255,255,0.14);' +
        'color:#e5e7eb;font:600 11px/1.2 ui-monospace,SFMono-Regular,Menlo,monospace;pointer-events:none;user-select:none;' +
        'text-shadow:0 1px 1px rgba(0,0,0,0.85);backdrop-filter:blur(4px);}' +
        '#' + HUD_PILL_ID + ' .ov-mp-dot{width:7px;height:7px;border-radius:50%;background:#9ca3af;flex:none;}' +
        '#' + HUD_PILL_ID + '.tone-good .ov-mp-dot{background:#22c55e;box-shadow:0 0 6px #22c55e;}' +
        '#' + HUD_PILL_ID + '.tone-local .ov-mp-dot{background:#38bdf8;box-shadow:0 0 6px #38bdf8;}' +
        '#' + HUD_PILL_ID + '.tone-http .ov-mp-dot{background:#94a3b8;}' +
        '#' + HUD_PILL_ID + '.tone-warn{border-color:rgba(245,158,11,0.55);color:#fde68a;}' +
        '#' + HUD_PILL_ID + '.tone-warn .ov-mp-dot{background:#f59e0b;box-shadow:0 0 6px #f59e0b;}' +
        '#' + HUD_PILL_ID + '.tone-error{border-color:rgba(239,68,68,0.55);color:#fecaca;}' +
        '#' + HUD_PILL_ID + '.tone-error .ov-mp-dot{background:#ef4444;}' +
        '#' + HUD_PILL_ID + ' .ov-mp-pill-detail{opacity:0.75;font-weight:500;}' +
        '#' + HUD_TAB_ID + '{position:fixed;top:44px;left:50%;transform:translateX(-50%);z-index:1200;display:none;' +
        'min-width:340px;max-width:460px;background:rgba(10,12,16,0.84);border:2px solid rgba(255,255,255,0.16);' +
        'box-shadow:0 10px 28px rgba(0,0,0,0.55);padding:8px 10px;color:#f3f4f6;' +
        'font:500 12px/1.35 ui-monospace,SFMono-Regular,Menlo,monospace;pointer-events:none;user-select:none;}' +
        '#' + HUD_TAB_ID + ' .ov-mp-tab-hdr{display:flex;align-items:center;justify-content:space-between;gap:10px;' +
        'padding-bottom:6px;margin-bottom:6px;border-bottom:1px solid rgba(255,255,255,0.14);font-size:11px;color:#cbd5e1;}' +
        '#' + HUD_TAB_ID + ' .ov-mp-room strong{color:#fff;letter-spacing:0.06em;}' +
        '#' + HUD_TAB_ID + ' .ov-mp-pvp{padding:1px 6px;border-radius:3px;font-weight:700;font-size:10px;}' +
        '#' + HUD_TAB_ID + ' .ov-mp-pvp.on{background:rgba(34,197,94,0.22);color:#86efac;border:1px solid rgba(34,197,94,0.45);}' +
        '#' + HUD_TAB_ID + ' .ov-mp-pvp.off{background:rgba(148,163,184,0.18);color:#cbd5e1;border:1px solid rgba(148,163,184,0.35);}' +
        '#' + HUD_TAB_ID + ' .ov-mp-row{display:flex;align-items:center;justify-content:space-between;gap:12px;' +
        'padding:4px 6px;background:rgba(255,255,255,0.05);margin-bottom:3px;}' +
        '#' + HUD_TAB_ID + ' .ov-mp-row:last-child{margin-bottom:0;}' +
        '#' + HUD_TAB_ID + ' .ov-mp-name{display:flex;align-items:center;gap:6px;color:#fff;text-shadow:0 1px 0 #000;}' +
        '#' + HUD_TAB_ID + ' .ov-mp-host-tag{color:#fbbf24;font-weight:700;font-size:11px;}' +
        '#' + HUD_TAB_ID + ' .ov-mp-you-tag{color:#93c5fd;font-size:10px;opacity:0.85;}' +
        '#' + HUD_TAB_ID + ' .ov-mp-meta{display:flex;align-items:center;gap:8px;}' +
        '#' + HUD_TAB_ID + ' .ov-mp-tr{font-size:10px;padding:1px 5px;border-radius:3px;font-weight:700;}' +
        '#' + HUD_TAB_ID + ' .ov-mp-tr.p2p{background:rgba(34,197,94,0.2);color:#86efac;}' +
        '#' + HUD_TAB_ID + ' .ov-mp-tr.local{background:rgba(56,189,248,0.2);color:#7dd3fc;}' +
        '#' + HUD_TAB_ID + ' .ov-mp-tr.http{background:rgba(148,163,184,0.2);color:#cbd5e1;}' +
        '#' + HUD_TAB_ID + ' .ov-mp-bars{display:inline-flex;align-items:flex-end;gap:1px;height:11px;}' +
        '#' + HUD_TAB_ID + ' .ov-mp-bar{display:inline-block;width:2px;background:rgba(255,255,255,0.18);}' +
        '#' + HUD_TAB_ID + ' .ov-mp-bar.b1{height:3px;}#' + HUD_TAB_ID + ' .ov-mp-bar.b2{height:5px;}' +
        '#' + HUD_TAB_ID + ' .ov-mp-bar.b3{height:7px;}#' + HUD_TAB_ID + ' .ov-mp-bar.b4{height:9px;}' +
        '#' + HUD_TAB_ID + ' .ov-mp-bar.b5{height:11px;}' +
        '#' + HUD_TAB_ID + ' .ov-mp-bar.on-good{background:#22c55e;}' +
        '#' + HUD_TAB_ID + ' .ov-mp-bar.on-mid{background:#eab308;}' +
        '#' + HUD_TAB_ID + ' .ov-mp-bar.on-bad{background:#ef4444;}';
      doc.head.appendChild(styleEl);
    }

    var pillEl = doc.getElementById(HUD_PILL_ID);
    if (!pillEl) {
      pillEl = doc.createElement('div');
      pillEl.id = HUD_PILL_ID;
      doc.body.appendChild(pillEl);
    }

    var tabEl = doc.getElementById(HUD_TAB_ID);
    if (!tabEl) {
      tabEl = doc.createElement('div');
      tabEl.id = HUD_TAB_ID;
      doc.body.appendChild(tabEl);
    }

    this._hudEls = { style: styleEl, tab: tabEl, pill: pillEl };

    var self = this;
    function isTypingTarget(target) {
      if (!target || !target.tagName) return false;
      var tag = String(target.tagName).toUpperCase();
      return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || Boolean(target.isContentEditable);
    }

    function canShowTab() {
      if (typeof o.isInGame === 'function') return Boolean(o.isInGame());
      return true;
    }

    function onKeyDown(e) {
      if (!e || e.key !== 'Tab') return;
      if (isTypingTarget(e.target) || !canShowTab()) return;
      var st = self._getMultiplayerStatus();
      if (!st || st.connected === false) return;
      if (typeof e.preventDefault === 'function') e.preventDefault();
      if (!self._hudTabOpen) {
        self._hudTabOpen = true;
        self._renderTabOverlay();
      }
    }

    function onKeyUp(e) {
      if (!e || e.key !== 'Tab') return;
      if (self._hudTabOpen) {
        self._hudTabOpen = false;
        self._renderTabOverlay();
      }
    }

    function onBlur() {
      if (self._hudTabOpen) {
        self._hudTabOpen = false;
        self._renderTabOverlay();
      }
    }

    if (win && typeof win.addEventListener === 'function') {
      win.addEventListener('keydown', onKeyDown);
      win.addEventListener('keyup', onKeyUp);
      win.addEventListener('blur', onBlur);
      this._hudListeners = { win: win, onKeyDown: onKeyDown, onKeyUp: onKeyUp, onBlur: onBlur };
    }

    if (typeof setInterval === 'function') {
      this._hudRefreshTimer = setInterval(function () {
        if (self._hudTabOpen) self._renderTabOverlay();
        self._renderConnectionPill();
      }, 500);
      if (this._hudRefreshTimer && typeof this._hudRefreshTimer.unref === 'function') {
        this._hudRefreshTimer.unref();
      }
    }

    this._hudMounted = true;
    this._renderConnectionPill();
    return { mounted: true, headless: false };
  };

  MPEntitiesPvPController.prototype.destroyHud = function () {
    if (this._hudRefreshTimer) {
      clearInterval(this._hudRefreshTimer);
      this._hudRefreshTimer = null;
    }
    if (this._hudListeners && this._hudListeners.win && typeof this._hudListeners.win.removeEventListener === 'function') {
      this._hudListeners.win.removeEventListener('keydown', this._hudListeners.onKeyDown);
      this._hudListeners.win.removeEventListener('keyup', this._hudListeners.onKeyUp);
      this._hudListeners.win.removeEventListener('blur', this._hudListeners.onBlur);
    }
    this._hudListeners = null;
    this._hudTabOpen = false;

    var keys = ['tab', 'pill', 'style'];
    for (var i = 0; i < keys.length; i++) {
      var el = this._hudEls[keys[i]];
      if (el && el.parentNode && typeof el.parentNode.removeChild === 'function') {
        el.parentNode.removeChild(el);
      }
      this._hudEls[keys[i]] = null;
    }

    this._hudMounted = false;
    this._hudOpts = null;
    return true;
  };

  // ===========================================================================
  // Default Singleton + Public API Export
  // ===========================================================================

  var defaultController = new MPEntitiesPvPController();

  var api = {
    Controller: MPEntitiesPvPController,
    BOSS_TYPES: BOSS_TYPES,
    PVP_IFRAME_MS: PVP_IFRAME_MS,
    PVP_DISABLED_NOTICE: PVP_DISABLED_NOTICE,

    create: function (opts) {
      return new MPEntitiesPvPController(opts);
    },
    attach: function (ctx) {
      return defaultController.attach(ctx);
    },
    reset: function () {
      return defaultController.reset();
    },
    assignNetIds: function (entityManager) {
      return defaultController.assignNetIds(entityManager);
    },
    buildEntitySnapshot: function (entityManager, opts) {
      return defaultController.buildEntitySnapshot(entityManager, opts);
    },
    applyEntitySnapshot: function (entityManager, snapshot, nowMs) {
      return defaultController.applyEntitySnapshot(entityManager, snapshot, nowMs);
    },
    isGuestManaged: function () {
      return defaultController.isGuestManaged();
    },
    interpolateEntities: function (entityManager, dt) {
      return defaultController.interpolateEntities(entityManager, dt);
    },
    sendMobHit: function (mobNetId, damage, knockback, weapon, fireAspect, opts) {
      return defaultController.sendMobHit(mobNetId, damage, knockback, weapon, fireAspect, opts);
    },
    sendMobInteract: function (mobNetId, action, itemId, opts) {
      return defaultController.sendMobInteract(mobNetId, action, itemId, opts);
    },
    handleHostEntityIntent: function (intent, fromPeerId, entityManager, opts) {
      return defaultController.handleHostEntityIntent(intent, fromPeerId, entityManager, opts);
    },
    getSyncedBossInfo: function (entityManager, refPos) {
      return defaultController.getSyncedBossInfo(entityManager, refPos);
    },
    onHostChanged: function (isNowHost, entityManager) {
      return defaultController.onHostChanged(isNowHost, entityManager);
    },
    isPvpAllowed: function (opts) {
      return defaultController.isPvpAllowed(opts);
    },
    checkPvpHit: function (attacker, remotePlayers, opts) {
      return defaultController.checkPvpHit(attacker, remotePlayers, opts);
    },
    applyIncomingPvpHit: function (localPlayer, combatEvent, opts) {
      return defaultController.applyIncomingPvpHit(localPlayer, combatEvent, opts);
    },
    initHud: function (opts) {
      return defaultController.initHud(opts);
    },
    destroyHud: function () {
      return defaultController.destroyHud();
    },
    setConnectionState: function (state, stats) {
      return defaultController.setConnectionState(state, stats);
    },
    buildTabListData: buildTabListData,
    formatConnectionPill: formatConnectionPill,
    getRemotePlayerVisualState: getRemotePlayerVisualState
  };

  MC.MPEntitiesPvP = api;
  if (typeof window !== 'undefined') {
    window.MC = window.MC || MC;
    window.MC.MPEntitiesPvP = api;
  }
  if (typeof globalThis !== 'undefined') {
    globalThis.MC = globalThis.MC || MC;
    globalThis.MC.MPEntitiesPvP = api;
  }
  if (typeof module !== 'undefined' && module.exports) {
    module.exports = api;
  }
})(typeof window !== 'undefined' ? (window.MC = window.MC || {}) : (globalThis.MC = globalThis.MC || {}));
