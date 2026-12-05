// OpenVoxel Hybrid WebRTC UDP Fast-Path Module
// Non-blocking P2P mesh layered on top of Multiplayer V2 (Spacefast MySQL remains 100% authority).
// Provides:
//   1. Full peer mesh with deterministic polite-peer Perfect Negotiation & SDP glare recovery
//   2. Dual DataChannels per peer: `ov-fast` (unreliable UDP 25Hz transforms/mobs/ping) & `ov-rel` (ordered reliable events)
//   3. Bounded ring-buffer `eid` deduplication cache for seamless P2P + HTTP dual-path delivery
//   4. Piggybacked signaling with ICE candidate batching (~60ms) and bounded retry -> transparent HTTP fallback
//   5. Adaptive HTTP sync interval recommender (~85-92% Spacefast invocation reduction) & EWMA RTT telemetry
(function (MC) {
  'use strict';

  var CHANNEL_FAST = 'ov-fast';
  var CHANNEL_RELIABLE = 'ov-rel';

  var DEFAULT_ICE_SERVERS = [
    { urls: 'stun:stun.l.google.com:19302' },
    { urls: 'stun:stun1.l.google.com:19302' },
    { urls: 'stun:stun.cloudflare.com:3478' }
  ];

  var RELIABLE_KINDS = [
    'block',
    'chat',
    'combat',
    'mob_hit',
    'mob_interact',
    'be_sync',
    'drop_spawn',
    'drop_claim',
    'world_clock',
    'sleep_state',
    'pvp_toggle',
    'peer_state',
    'dm',
    'emote',
    'cosmetics'
  ];

  var FAST_KINDS = ['tx', 'mob_snap', 'ping', 'pong'];

  var DEFAULT_FAST_INTERVAL_MS = 40;        // 25Hz player transform cadence
  var DEFAULT_ICE_BATCH_WINDOW_MS = 60;     // ~60ms ICE candidate batch window
  var DEFAULT_MAX_ICE_PER_BATCH = 12;       // Stay safely below 4KB server event cap
  var DEFAULT_DISCONNECT_GRACE_MS = 4000;   // >4s disconnected -> ICE restart / rebuild
  var DEFAULT_CONNECT_TIMEOUT_MS = 10000;   // Unresponsive NAT handshake timeout
  var DEFAULT_MAX_RETRIES = 3;              // Bounded retries before HTTP fallback
  var DEFAULT_RETRY_BASE_MS = 1000;         // Exponential backoff base (1s, 2s, 4s)
  var DEFAULT_NEGOTIATING_WINDOW_MS = 6000; // First 6s connecting uses 180ms fast signaling sync
  var DEFAULT_PING_INTERVAL_MS = 2000;      // 2s RTT probe cadence on ov-fast
  var DEFAULT_DEDUPE_CAPACITY = 512;        // Bounded ring-buffer for reliable event IDs
  var DEFAULT_MAX_BUFFERED_AMOUNT = 65536;  // Backpressure guard for unreliable UDP channel
  var MAX_INBOUND_MESSAGE_BYTES = 65536;    // Defensive cap for inbound DataChannel frames
  var MAX_VALID_RTT_MS = 30000;

  var HTTP_INTERVAL_NEGOTIATING_MS = 180;
  var HTTP_INTERVAL_FALLBACK_MS = 200;
  var HTTP_INTERVAL_DURABLE_FLUSH_MS = 750;
  var HTTP_INTERVAL_SOLO_MS = 2000;
  var HTTP_INTERVAL_P2P_STEADY_MS = 2500;

  var globalEventCounter = 0;

  function defaultNow() {
    return Date.now();
  }

  function cloneIceServers(list) {
    var src = Array.isArray(list) ? list : DEFAULT_ICE_SERVERS;
    var out = [];
    for (var i = 0; i < src.length; i++) {
      var item = src[i];
      if (!item || typeof item !== 'object') continue;
      var copy = {};
      if (item.urls !== undefined) {
        copy.urls = Array.isArray(item.urls) ? item.urls.slice() : String(item.urls);
      }
      if (item.username !== undefined) copy.username = String(item.username);
      if (item.credential !== undefined) copy.credential = String(item.credential);
      out.push(copy);
    }
    return out;
  }

  function resolvePeerId(entry) {
    if (typeof entry === 'string') return entry.trim();
    if (entry && typeof entry === 'object') {
      var id = entry.peerId || entry.playerId || entry.id || '';
      return String(id).trim();
    }
    return '';
  }

  function serializeDescription(desc) {
    if (!desc) return null;
    if (typeof desc === 'string') return { type: 'offer', sdp: desc };
    if (typeof desc === 'object' && typeof desc.sdp === 'string') {
      return {
        type: desc.type === 'answer' ? 'answer' : 'offer',
        sdp: desc.sdp
      };
    }
    return null;
  }

  function normalizeDescription(raw, fallbackType) {
    if (!raw) return null;
    if (typeof raw === 'string') {
      return { type: fallbackType || 'offer', sdp: raw };
    }
    if (typeof raw === 'object' && typeof raw.sdp === 'string') {
      var t = raw.type === 'answer' || raw.type === 'offer' ? raw.type : (fallbackType || 'offer');
      return { type: t, sdp: raw.sdp };
    }
    return null;
  }

  function serializeCandidate(cand) {
    if (!cand) return null;
    if (typeof cand === 'string') {
      return { candidate: cand, sdpMid: '0', sdpMLineIndex: 0 };
    }
    if (typeof cand === 'object' && typeof cand.candidate === 'string') {
      var out = { candidate: cand.candidate };
      if (cand.sdpMid !== undefined && cand.sdpMid !== null) out.sdpMid = String(cand.sdpMid);
      if (cand.sdpMLineIndex !== undefined && cand.sdpMLineIndex !== null) {
        out.sdpMLineIndex = Number(cand.sdpMLineIndex);
      }
      if (cand.usernameFragment !== undefined && cand.usernameFragment !== null) {
        out.usernameFragment = String(cand.usernameFragment);
      }
      return out;
    }
    return null;
  }

  function safeCall(fn, arg1, arg2, arg3) {
    if (typeof fn !== 'function') return;
    try {
      fn(arg1, arg2, arg3);
    } catch (err) {
      if (typeof console !== 'undefined' && console.warn) {
        console.warn('[MPWebRTCFastPath callback error]', err);
      }
    }
  }

  function generateNonce4() {
    if (typeof crypto !== 'undefined' && crypto && typeof crypto.getRandomValues === 'function') {
      var b = new Uint8Array(2);
      crypto.getRandomValues(b);
      return ((b[0] << 8) | b[1]).toString(36);
    }
    return Math.floor(Math.random() * 46656).toString(36);
  }

  function makeEventId(peerId, kind) {
    globalEventCounter = (globalEventCounter + 1) >>> 0;
    var p = String(peerId || 'local').replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 24) || 'local';
    var k = String(kind || 'ev').replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 16) || 'ev';
    return p + ':' + k + ':' + globalEventCounter.toString(36) + ':' + generateNonce4();
  }

  // Bounded O(1) ring-buffer deduplication cache
  function createDedupeCache(capacity) {
    var cap = (typeof capacity === 'number' && capacity >= 16) ? Math.floor(capacity) : DEFAULT_DEDUPE_CAPACITY;
    var ring = new Array(cap);
    var head = 0;
    var set = new Set();

    return {
      capacity: cap,
      has: function (eid) {
        if (!eid) return false;
        return set.has(String(eid));
      },
      add: function (eid) {
        if (!eid) return false;
        var key = String(eid);
        if (set.has(key)) return false;
        var evicted = ring[head];
        if (evicted !== undefined) {
          set.delete(evicted);
        }
        ring[head] = key;
        head = (head + 1) % cap;
        set.add(key);
        return true;
      },
      checkAndAdd: function (eid) {
        if (!eid) return false;
        var key = String(eid);
        if (set.has(key)) return true;
        this.add(key);
        return false;
      },
      size: function () {
        return set.size;
      },
      clear: function () {
        ring = new Array(cap);
        head = 0;
        set.clear();
      }
    };
  }

  function formatBadgeText(stats) {
    if (!stats || !stats.transport) return 'HTTP';
    if (stats.transport === 'p2p') {
      return stats.avgRttMs !== null && stats.avgRttMs !== undefined
        ? ('P2P ' + Math.round(stats.avgRttMs) + 'ms')
        : 'P2P';
    }
    if (stats.transport === 'hybrid') {
      return stats.avgRttMs !== null && stats.avgRttMs !== undefined
        ? ('P2P ' + Math.round(stats.avgRttMs) + 'ms*')
        : 'HYBRID';
    }
    if (stats.transport === 'solo') return 'SOLO';
    return 'HTTP';
  }

  // ===========================================================================
  // MPWebRTCFastPath Class
  // ===========================================================================

  function MPWebRTCFastPath(opts) {
    opts = opts || {};
    this._localPeerId = String(opts.localPeerId || '').trim();
    this._iceServers = cloneIceServers(opts.iceServers);
    this._RTCPeerConnection = typeof opts.RTCPeerConnection === 'function'
      ? opts.RTCPeerConnection
      : (typeof RTCPeerConnection === 'function' ? RTCPeerConnection : null);

    this._now = typeof opts.now === 'function' ? opts.now : defaultNow;
    this._setTimeout = typeof opts.setTimeout === 'function'
      ? opts.setTimeout
      : function (fn, ms) { return setTimeout(fn, ms); };
    this._clearTimeout = typeof opts.clearTimeout === 'function'
      ? opts.clearTimeout
      : function (id) { clearTimeout(id); };
    this._setInterval = typeof opts.setInterval === 'function'
      ? opts.setInterval
      : function (fn, ms) { return setInterval(fn, ms); };
    this._clearInterval = typeof opts.clearInterval === 'function'
      ? opts.clearInterval
      : function (id) { clearInterval(id); };

    this._fastIntervalMs = (typeof opts.fastIntervalMs === 'number' && opts.fastIntervalMs >= 0)
      ? opts.fastIntervalMs : DEFAULT_FAST_INTERVAL_MS;
    this._iceBatchWindowMs = (typeof opts.iceBatchWindowMs === 'number' && opts.iceBatchWindowMs >= 0)
      ? opts.iceBatchWindowMs : DEFAULT_ICE_BATCH_WINDOW_MS;
    this._maxIcePerBatch = (typeof opts.maxIcePerBatch === 'number' && opts.maxIcePerBatch >= 1)
      ? Math.floor(opts.maxIcePerBatch) : DEFAULT_MAX_ICE_PER_BATCH;
    this._disconnectGraceMs = (typeof opts.disconnectGraceMs === 'number' && opts.disconnectGraceMs >= 0)
      ? opts.disconnectGraceMs : DEFAULT_DISCONNECT_GRACE_MS;
    this._connectTimeoutMs = (typeof opts.connectTimeoutMs === 'number' && opts.connectTimeoutMs > 0)
      ? opts.connectTimeoutMs : DEFAULT_CONNECT_TIMEOUT_MS;
    this._maxRetries = (typeof opts.maxRetries === 'number' && opts.maxRetries >= 0)
      ? Math.floor(opts.maxRetries) : DEFAULT_MAX_RETRIES;
    this._retryBaseMs = (typeof opts.retryBaseMs === 'number' && opts.retryBaseMs >= 0)
      ? opts.retryBaseMs : DEFAULT_RETRY_BASE_MS;
    this._negotiatingWindowMs = (typeof opts.negotiatingWindowMs === 'number' && opts.negotiatingWindowMs >= 0)
      ? opts.negotiatingWindowMs : DEFAULT_NEGOTIATING_WINDOW_MS;
    this._pingIntervalMs = (typeof opts.pingIntervalMs === 'number' && opts.pingIntervalMs > 0)
      ? opts.pingIntervalMs : DEFAULT_PING_INTERVAL_MS;
    this._maxBufferedAmount = (typeof opts.maxBufferedAmount === 'number' && opts.maxBufferedAmount > 0)
      ? opts.maxBufferedAmount : DEFAULT_MAX_BUFFERED_AMOUNT;

    // Callbacks
    this._onSignal = typeof opts.onSignal === 'function' ? opts.onSignal : null;
    this._onTransform = typeof opts.onTransform === 'function' ? opts.onTransform : null;
    this._onMobSnapshot = typeof opts.onMobSnapshot === 'function' ? opts.onMobSnapshot : null;
    this._onFastMessage = typeof opts.onFastMessage === 'function' ? opts.onFastMessage : null;
    this._onReliableEvent = typeof opts.onReliableEvent === 'function' ? opts.onReliableEvent : null;
    this._onPeerState = typeof opts.onPeerState === 'function' ? opts.onPeerState : null;
    this._onStatsChange = typeof opts.onStatsChange === 'function' ? opts.onStatsChange : null;

    this._peers = new Map();
    this._dedupe = createDedupeCache(opts.dedupeCapacity || DEFAULT_DEDUPE_CAPACITY);
    this._localTransformSeq = 0;
    this._localMobSeq = 0;
    this._lastTransformSentAt = -Infinity;
    this._pingTimer = null;
    this._destroyed = false;

    this._lastStatsSignature = '';
  }

  // ---------------------------------------------------------------------------
  // Identity & Dedupe Helpers
  // ---------------------------------------------------------------------------

  MPWebRTCFastPath.prototype.setLocalPeerId = function (peerId) {
    this._localPeerId = String(peerId || '').trim();
  };

  MPWebRTCFastPath.prototype.getLocalPeerId = function () {
    return this._localPeerId;
  };

  MPWebRTCFastPath.prototype.isPoliteFor = function (remotePeerId) {
    return String(this._localPeerId) > String(remotePeerId);
  };

  MPWebRTCFastPath.prototype.makeEventId = function (peerId, kind) {
    return makeEventId(peerId || this._localPeerId, kind);
  };

  MPWebRTCFastPath.prototype.markSeen = function (eid) {
    return this._dedupe.add(eid);
  };

  MPWebRTCFastPath.prototype.isDuplicate = function (eid) {
    return this._dedupe.has(eid);
  };

  MPWebRTCFastPath.prototype.checkAndMark = function (eid) {
    return this._dedupe.checkAndAdd(eid);
  };

  // ---------------------------------------------------------------------------
  // Peer Mesh Management
  // ---------------------------------------------------------------------------

  MPWebRTCFastPath.prototype.syncPeers = function (peerIds) {
    if (this._destroyed) return;
    var desired = new Set();
    if (peerIds && typeof peerIds.forEach === 'function') {
      var self = this;
      peerIds.forEach(function (entry) {
        var pid = resolvePeerId(entry);
        if (pid && pid !== self._localPeerId) desired.add(pid);
      });
    } else if (Array.isArray(peerIds)) {
      for (var i = 0; i < peerIds.length; i++) {
        var id = resolvePeerId(peerIds[i]);
        if (id && id !== this._localPeerId) desired.add(id);
      }
    }

    // Remove departed peers
    var toRemove = [];
    this._peers.forEach(function (_peer, pid) {
      if (!desired.has(pid)) toRemove.push(pid);
    });
    for (var r = 0; r < toRemove.length; r++) {
      this._removePeer(toRemove[r], 'left');
    }

    // Connect to new peers in the background
    var self2 = this;
    desired.forEach(function (pid) {
      if (!self2._peers.has(pid)) {
        self2._addPeer(pid);
      }
    });

    this._refreshPingTimer();
    this._maybeEmitStatsChange();
  };

  MPWebRTCFastPath.prototype.getPeerState = function (remotePeerId) {
    var peer = this._peers.get(String(remotePeerId || ''));
    return peer ? peer.state : null;
  };

  MPWebRTCFastPath.prototype.isPeerOpen = function (remotePeerId) {
    var peer = this._peers.get(String(remotePeerId || ''));
    return Boolean(peer && peer.state === 'open');
  };

  MPWebRTCFastPath.prototype._addPeer = function (remotePeerId) {
    if (this._destroyed || !remotePeerId || remotePeerId === this._localPeerId) return null;
    var existing = this._peers.get(remotePeerId);
    if (existing) return existing;

    var peer = {
      id: remotePeerId,
      isPolite: this.isPoliteFor(remotePeerId),
      state: 'connecting',
      pc: null,
      fastChannel: null,
      relChannel: null,
      makingOffer: false,
      ignoreOffer: false,
      isSettingRemoteAnswerPending: false,
      pendingRemoteCandidates: [],
      outboundCandidates: [],
      iceBatchTimer: null,
      disconnectTimer: null,
      connectTimer: null,
      retryTimer: null,
      retryCount: 0,
      connectStartedAt: this._now(),
      lastTransformSeq: -1,
      lastMobSnapSeq: -1,
      droppedStaleTransforms: 0,
      glareIgnoredCount: 0,
      glareRollbackCount: 0,
      pingSeq: 0,
      lastPingAt: 0,
      lastPongAt: 0,
      rttMs: null,
      signalChain: Promise.resolve(),
      closed: false
    };

    this._peers.set(remotePeerId, peer);

    if (!this._RTCPeerConnection) {
      this._enterFallback(peer, 'webrtc_unavailable');
      return peer;
    }

    this._openPeerConnection(peer);
    return peer;
  };

  MPWebRTCFastPath.prototype._clearPeerTimers = function (peer) {
    if (peer.iceBatchTimer !== null) {
      this._clearTimeout(peer.iceBatchTimer);
      peer.iceBatchTimer = null;
    }
    if (peer.disconnectTimer !== null) {
      this._clearTimeout(peer.disconnectTimer);
      peer.disconnectTimer = null;
    }
    if (peer.connectTimer !== null) {
      this._clearTimeout(peer.connectTimer);
      peer.connectTimer = null;
    }
    if (peer.retryTimer !== null) {
      this._clearTimeout(peer.retryTimer);
      peer.retryTimer = null;
    }
  };

  MPWebRTCFastPath.prototype._detachChannel = function (ch) {
    if (!ch) return;
    try {
      ch.onopen = null;
      ch.onclose = null;
      ch.onerror = null;
      ch.onmessage = null;
    } catch (_) {}
    try {
      if (ch.readyState !== 'closed') ch.close();
    } catch (_) {}
  };

  MPWebRTCFastPath.prototype._closePeerConnectionOnly = function (peer) {
    this._detachChannel(peer.fastChannel);
    this._detachChannel(peer.relChannel);
    peer.fastChannel = null;
    peer.relChannel = null;

    if (peer.pc) {
      try {
        peer.pc.onicecandidate = null;
        peer.pc.onnegotiationneeded = null;
        peer.pc.ondatachannel = null;
        peer.pc.oniceconnectionstatechange = null;
        peer.pc.onconnectionstatechange = null;
        peer.pc.onsignalingstatechange = null;
      } catch (_) {}
      try {
        peer.pc.close();
      } catch (_) {}
      peer.pc = null;
    }

    peer.makingOffer = false;
    peer.ignoreOffer = false;
    peer.isSettingRemoteAnswerPending = false;
    peer.pendingRemoteCandidates = [];
    peer.outboundCandidates = [];
  };

  MPWebRTCFastPath.prototype._removePeer = function (remotePeerId, reason) {
    var peer = this._peers.get(remotePeerId);
    if (!peer) return;
    peer.closed = true;
    this._clearPeerTimers(peer);
    this._closePeerConnectionOnly(peer);
    peer.state = 'closed';
    this._peers.delete(remotePeerId);
    safeCall(this._onPeerState, remotePeerId, 'closed', { reason: reason || 'removed' });
  };

  MPWebRTCFastPath.prototype._setPeerState = function (peer, nextState, info) {
    if (!peer || peer.closed) return;
    if (peer.state === nextState) return;
    peer.state = nextState;
    safeCall(this._onPeerState, peer.id, nextState, info || {});
    this._refreshPingTimer();
    this._maybeEmitStatsChange();
  };

  MPWebRTCFastPath.prototype._openPeerConnection = function (peer) {
    if (this._destroyed || !peer || peer.closed) return;
    this._clearPeerTimers(peer);
    this._closePeerConnectionOnly(peer);

    if (!this._RTCPeerConnection) {
      this._enterFallback(peer, 'webrtc_unavailable');
      return;
    }

    var pc;
    try {
      pc = new this._RTCPeerConnection({ iceServers: this._iceServers });
    } catch (err) {
      this._enterFallback(peer, 'pc_create_failed');
      return;
    }

    peer.pc = pc;
    peer.connectStartedAt = this._now();
    this._setPeerState(peer, 'connecting', { retryCount: peer.retryCount });

    var self = this;

    pc.onicecandidate = function (ev) {
      if (self._destroyed || peer.closed || peer.pc !== pc) return;
      if (ev && ev.candidate) {
        var serialized = serializeCandidate(ev.candidate);
        if (serialized && serialized.candidate !== '') {
          self._queueOutboundIceCandidate(peer, serialized);
        }
      } else {
        // End-of-candidates signal: flush any buffered candidates right away
        self._flushOutboundIceCandidates(peer);
      }
    };

    pc.onnegotiationneeded = function () {
      if (self._destroyed || peer.closed || peer.pc !== pc) return;
      self._enqueuePeerSignalOp(peer, function () {
        return self._createAndSendOffer(peer, false);
      });
    };

    pc.ondatachannel = function (ev) {
      if (self._destroyed || peer.closed || peer.pc !== pc) return;
      var ch = ev && ev.channel;
      if (!ch) return;
      self._bindDataChannel(peer, ch);
    };

    var handleConnState = function () {
      if (self._destroyed || peer.closed || peer.pc !== pc) return;
      self._onPeerConnectionStateChange(peer);
    };
    pc.oniceconnectionstatechange = handleConnState;
    pc.onconnectionstatechange = handleConnState;

    // Connect timeout guard so strict NAT / symmetric firewalls never hang forever in 'connecting'
    this._armConnectTimeout(peer, pc);

    // Impolite peer deterministically creates the dual DataChannels and initiates the offer.
    // Polite peer waits for incoming channels (while still handling simultaneous glare safely if both offer).
    if (!peer.isPolite) {
      try {
        var fastCh = pc.createDataChannel(CHANNEL_FAST, { ordered: false, maxRetransmits: 0 });
        var relCh = pc.createDataChannel(CHANNEL_RELIABLE, { ordered: true });
        this._bindDataChannel(peer, fastCh);
        this._bindDataChannel(peer, relCh);
      } catch (err) {
        this._scheduleRetryOrFallback(peer, 'datachannel_create_failed');
        return;
      }

      // If the environment/mock does not auto-fire onnegotiationneeded, kick off negotiation cleanly
      this._enqueuePeerSignalOp(peer, function () {
        if (self._destroyed || peer.closed || peer.pc !== pc) return;
        if (pc.signalingState === 'stable' && !peer.makingOffer && !pc.localDescription) {
          return self._createAndSendOffer(peer, false);
        }
      });
    }
  };

  MPWebRTCFastPath.prototype._armConnectTimeout = function (peer, pc) {
    if (peer.connectTimer !== null) {
      this._clearTimeout(peer.connectTimer);
      peer.connectTimer = null;
    }
    var self = this;
    peer.connectTimer = this._setTimeout(function () {
      peer.connectTimer = null;
      if (self._destroyed || peer.closed || peer.pc !== pc) return;
      if (peer.state !== 'open') {
        self._scheduleRetryOrFallback(peer, 'connect_timeout');
      }
    }, this._connectTimeoutMs);
  };

  MPWebRTCFastPath.prototype._bindDataChannel = function (peer, ch) {
    if (!ch || !peer || peer.closed) return;
    var label = String(ch.label || '');
    var isFast = label === CHANNEL_FAST;
    var isRel = label === CHANNEL_RELIABLE;
    if (!isFast && !isRel) return;

    if (isFast) {
      if (peer.fastChannel && peer.fastChannel !== ch) {
        this._detachChannel(peer.fastChannel);
      }
      peer.fastChannel = ch;
    } else {
      if (peer.relChannel && peer.relChannel !== ch) {
        this._detachChannel(peer.relChannel);
      }
      peer.relChannel = ch;
    }

    var self = this;

    ch.onopen = function () {
      if (self._destroyed || peer.closed) return;
      self._evaluatePeerChannels(peer);
    };

    ch.onclose = function () {
      if (self._destroyed || peer.closed) return;
      if ((isFast && peer.fastChannel !== ch) || (isRel && peer.relChannel !== ch)) return;
      if (peer.state === 'open') {
        self._startDisconnectGrace(peer, 'channel_closed');
      }
    };

    ch.onerror = function () {
      // Errors on channels are followed by close / connection state transitions
    };

    ch.onmessage = function (ev) {
      if (self._destroyed || peer.closed) return;
      if (!ev || typeof ev.data !== 'string') return;
      if (ev.data.length > MAX_INBOUND_MESSAGE_BYTES) return;
      if (isFast) {
        self._handleFastChannelMessage(peer, ev.data);
      } else {
        self._handleReliableChannelMessage(peer, ev.data);
      }
    };

    if (ch.readyState === 'open') {
      this._evaluatePeerChannels(peer);
    }
  };

  MPWebRTCFastPath.prototype._evaluatePeerChannels = function (peer) {
    if (this._destroyed || !peer || peer.closed) return;
    var fastOpen = Boolean(peer.fastChannel && peer.fastChannel.readyState === 'open');
    var relOpen = Boolean(peer.relChannel && peer.relChannel.readyState === 'open');
    if (fastOpen && relOpen) {
      if (peer.connectTimer !== null) {
        this._clearTimeout(peer.connectTimer);
        peer.connectTimer = null;
      }
      if (peer.disconnectTimer !== null) {
        this._clearTimeout(peer.disconnectTimer);
        peer.disconnectTimer = null;
      }
      if (peer.retryTimer !== null) {
        this._clearTimeout(peer.retryTimer);
        peer.retryTimer = null;
      }
      peer.retryCount = 0;
      var wasOpen = peer.state === 'open';
      this._setPeerState(peer, 'open', { rttMs: peer.rttMs });
      if (!wasOpen) {
        // Send an immediate RTT probe so HUD displays latency right away
        this._sendPingToPeer(peer);
      }
    }
  };

  MPWebRTCFastPath.prototype._onPeerConnectionStateChange = function (peer) {
    if (this._destroyed || !peer || peer.closed || !peer.pc) return;
    var iceState = peer.pc.iceConnectionState || '';
    var connState = peer.pc.connectionState || '';

    if (iceState === 'failed' || connState === 'failed') {
      this._scheduleRetryOrFallback(peer, 'ice_failed');
      return;
    }

    if (iceState === 'disconnected' || connState === 'disconnected') {
      this._startDisconnectGrace(peer, 'ice_disconnected');
      return;
    }

    if (iceState === 'connected' || iceState === 'completed' || connState === 'connected') {
      if (peer.disconnectTimer !== null) {
        this._clearTimeout(peer.disconnectTimer);
        peer.disconnectTimer = null;
      }
      this._evaluatePeerChannels(peer);
    }
  };

  MPWebRTCFastPath.prototype._startDisconnectGrace = function (peer, reason) {
    if (this._destroyed || !peer || peer.closed || peer.state === 'fallback') return;
    if (peer.state === 'open') {
      this._setPeerState(peer, 'disconnected', { reason: reason });
    }
    if (peer.disconnectTimer !== null) return;
    var self = this;
    var pcRef = peer.pc;
    peer.disconnectTimer = this._setTimeout(function () {
      peer.disconnectTimer = null;
      if (self._destroyed || peer.closed || peer.pc !== pcRef) return;
      if (peer.state !== 'open') {
        self._scheduleRetryOrFallback(peer, reason + '_timeout');
      }
    }, this._disconnectGraceMs);
  };

  MPWebRTCFastPath.prototype._scheduleRetryOrFallback = function (peer, reason) {
    if (this._destroyed || !peer || peer.closed || peer.state === 'fallback') return;
    if (peer.retryTimer !== null) return; // Already scheduled

    if (peer.connectTimer !== null) {
      this._clearTimeout(peer.connectTimer);
      peer.connectTimer = null;
    }
    if (peer.disconnectTimer !== null) {
      this._clearTimeout(peer.disconnectTimer);
      peer.disconnectTimer = null;
    }

    if (peer.retryCount >= this._maxRetries) {
      this._enterFallback(peer, reason || 'max_retries_exceeded');
      return;
    }

    peer.retryCount += 1;
    var attempt = peer.retryCount;
    var delayMs = this._retryBaseMs * Math.pow(2, attempt - 1);
    this._setPeerState(peer, 'disconnected', { reason: reason, retryAttempt: attempt, delayMs: delayMs });

    var self = this;
    peer.retryTimer = this._setTimeout(function () {
      peer.retryTimer = null;
      if (self._destroyed || peer.closed || peer.state === 'fallback') return;

      var canIceRestart = attempt === 1 &&
        peer.pc &&
        peer.fastChannel && peer.fastChannel.readyState !== 'closed' &&
        peer.relChannel && peer.relChannel.readyState !== 'closed';

      if (canIceRestart) {
        peer.connectStartedAt = self._now();
        self._setPeerState(peer, 'connecting', { retryAttempt: attempt, mode: 'ice_restart' });
        self._armConnectTimeout(peer, peer.pc);
        self._enqueuePeerSignalOp(peer, function () {
          return self._createAndSendOffer(peer, true);
        });
      } else {
        // Full RTCPeerConnection rebuild
        self._openPeerConnection(peer);
      }
    }, delayMs);
  };

  MPWebRTCFastPath.prototype._enterFallback = function (peer, reason) {
    if (this._destroyed || !peer || peer.closed) return;
    this._clearPeerTimers(peer);
    this._closePeerConnectionOnly(peer);
    this._setPeerState(peer, 'fallback', { reason: reason || 'fallback', retries: peer.retryCount });
  };

  // ---------------------------------------------------------------------------
  // Piggybacked Signaling & Perfect Negotiation Glare Resolution
  // ---------------------------------------------------------------------------

  MPWebRTCFastPath.prototype._emitSignal = function (msg) {
    if (this._destroyed || !msg) return;
    safeCall(this._onSignal, msg);
  };

  MPWebRTCFastPath.prototype._queueOutboundIceCandidate = function (peer, candObj) {
    peer.outboundCandidates.push(candObj);
    if (peer.outboundCandidates.length >= this._maxIcePerBatch) {
      this._flushOutboundIceCandidates(peer);
      return;
    }
    if (peer.iceBatchTimer !== null) return;
    var self = this;
    peer.iceBatchTimer = this._setTimeout(function () {
      peer.iceBatchTimer = null;
      if (self._destroyed || peer.closed) return;
      self._flushOutboundIceCandidates(peer);
    }, this._iceBatchWindowMs);
  };

  MPWebRTCFastPath.prototype._flushOutboundIceCandidates = function (peer) {
    if (!peer || peer.closed) return;
    if (peer.iceBatchTimer !== null) {
      this._clearTimeout(peer.iceBatchTimer);
      peer.iceBatchTimer = null;
    }
    if (peer.outboundCandidates.length === 0) return;
    while (peer.outboundCandidates.length > 0) {
      var batch = peer.outboundCandidates.splice(0, this._maxIcePerBatch);
      this._emitSignal({
        type: 'rtc_ice',
        to: peer.id,
        from: this._localPeerId,
        candidates: batch
      });
    }
  };

  MPWebRTCFastPath.prototype.flushSignals = function () {
    if (this._destroyed) return;
    var self = this;
    this._peers.forEach(function (peer) {
      self._flushOutboundIceCandidates(peer);
    });
  };

  MPWebRTCFastPath.prototype.hasPendingOutboundSignals = function () {
    var pending = false;
    this._peers.forEach(function (peer) {
      if (peer.outboundCandidates.length > 0) pending = true;
    });
    return pending;
  };

  MPWebRTCFastPath.prototype._enqueuePeerSignalOp = function (peer, fn) {
    if (!peer || peer.closed) return Promise.resolve();
    peer.signalChain = peer.signalChain.then(fn, fn).catch(function () {});
    return peer.signalChain;
  };

  MPWebRTCFastPath.prototype._createAndSendOffer = function (peer, iceRestart) {
    if (this._destroyed || !peer || peer.closed || !peer.pc) return Promise.resolve();
    var pc = peer.pc;
    if (peer.makingOffer) return Promise.resolve();
    if (!iceRestart && pc.signalingState !== 'stable') return Promise.resolve();

    peer.makingOffer = true;
    var self = this;
    var offerOpts = iceRestart ? { iceRestart: true } : undefined;

    return Promise.resolve()
      .then(function () {
        return pc.createOffer(offerOpts);
      })
      .then(function (offer) {
        if (self._destroyed || peer.closed || peer.pc !== pc) return null;
        if (!iceRestart && pc.signalingState !== 'stable') return null;
        return Promise.resolve(pc.setLocalDescription(offer)).then(function () {
          return pc.localDescription || offer;
        });
      })
      .then(function (localDesc) {
        if (!localDesc || self._destroyed || peer.closed || peer.pc !== pc) return;
        var sdpObj = serializeDescription(localDesc);
        if (!sdpObj) return;
        self._emitSignal({
          type: 'rtc_offer',
          to: peer.id,
          from: self._localPeerId,
          sdp: sdpObj
        });
      })
      .catch(function () {})
      .then(function () {
        peer.makingOffer = false;
      });
  };

  // Explicit helper for forcing/initiating an offer (useful for reconnects & glare tests)
  MPWebRTCFastPath.prototype.initiateOffer = function (remotePeerId, iceRestart) {
    if (this._destroyed) return Promise.resolve();
    var peer = this._peers.get(String(remotePeerId || ''));
    if (!peer || peer.closed || !peer.pc) return Promise.resolve();
    var self = this;
    return this._enqueuePeerSignalOp(peer, function () {
      return self._createAndSendOffer(peer, Boolean(iceRestart));
    });
  };

  MPWebRTCFastPath.prototype._flushPendingRemoteCandidates = function (peer) {
    if (this._destroyed || !peer || peer.closed || !peer.pc) return Promise.resolve();
    if (!peer.pc.remoteDescription || peer.pendingRemoteCandidates.length === 0) return Promise.resolve();

    var pc = peer.pc;
    var queued = peer.pendingRemoteCandidates.splice(0);
    var p = Promise.resolve();
    for (var i = 0; i < queued.length; i++) {
      (function (cand) {
        p = p.then(function () {
          if (peer.closed || peer.pc !== pc) return;
          return Promise.resolve(pc.addIceCandidate(cand)).catch(function () {});
        });
      })(queued[i]);
    }
    return p;
  };

  MPWebRTCFastPath.prototype.handleSignal = function (ev) {
    if (this._destroyed || !ev || typeof ev !== 'object') return Promise.resolve(false);
    var type = String(ev.type || '').trim().toLowerCase();
    if (type !== 'rtc_offer' && type !== 'rtc_answer' && type !== 'rtc_ice') {
      return Promise.resolve(false);
    }

    var payload = (ev.payload && typeof ev.payload === 'object' && !Array.isArray(ev.payload)) ? ev.payload : ev;
    var from = String(ev.from || ev.senderId || payload.from || '').trim();
    var to = String(ev.to || ev.targetId || payload.to || '').trim();
    if (!from || from === this._localPeerId) return Promise.resolve(false);
    if (to && to !== this._localPeerId) return Promise.resolve(false);

    var peer = this._peers.get(from);
    if (!peer) {
      if (type === 'rtc_offer') {
        peer = this._addPeer(from);
        this._maybeEmitStatsChange();
      } else {
        return Promise.resolve(false);
      }
    }
    if (!peer || peer.closed) return Promise.resolve(false);

    // If peer previously entered fallback or is waiting on a retry timer and remote sends a fresh offer, accept it cleanly
    if (peer.state === 'fallback') {
      if (type === 'rtc_offer' && this._RTCPeerConnection) {
        peer.retryCount = 0;
        this._openPeerConnection(peer);
      } else {
        return Promise.resolve(false);
      }
    } else if (type === 'rtc_offer' && peer.retryTimer !== null) {
      this._clearTimeout(peer.retryTimer);
      peer.retryTimer = null;
      if (!peer.pc && this._RTCPeerConnection) {
        this._openPeerConnection(peer);
      }
    }

    var self = this;
    return this._enqueuePeerSignalOp(peer, function () {
      if (self._destroyed || peer.closed || !peer.pc) return false;
      var pc = peer.pc;

      if (type === 'rtc_ice') {
        var rawCandidates = Array.isArray(ev.candidates) ? ev.candidates : payload.candidates;
        var rawSingle = ev.candidate || payload.candidate;
        var list = [];
        if (Array.isArray(rawCandidates)) {
          for (var i = 0; i < rawCandidates.length; i++) {
            var c = serializeCandidate(rawCandidates[i]);
            if (c) list.push(c);
          }
        } else if (rawSingle) {
          var single = serializeCandidate(rawSingle);
          if (single) list.push(single);
        }
        if (list.length === 0) return true;

        if (!pc.remoteDescription) {
          for (var j = 0; j < list.length; j++) {
            if (peer.pendingRemoteCandidates.length < 64) {
              peer.pendingRemoteCandidates.push(list[j]);
            }
          }
          return true;
        }

        var chain = Promise.resolve();
        for (var k = 0; k < list.length; k++) {
          (function (cand) {
            chain = chain.then(function () {
              if (self._destroyed || peer.closed || peer.pc !== pc) return;
              return Promise.resolve(pc.addIceCandidate(cand)).catch(function () {
                if (!peer.ignoreOffer) {
                  // Ignore stale ICE candidates safely
                }
              });
            });
          })(list[k]);
        }
        return chain.then(function () { return true; });
      }

      // rtc_offer or rtc_answer
      var rawSdp = ev.sdp || ev.description || payload.sdp || payload.description;
      var desc = normalizeDescription(rawSdp, type === 'rtc_offer' ? 'offer' : 'answer');
      if (!desc) return false;
      var isOffer = desc.type === 'offer';

      var readyForOffer = !peer.makingOffer &&
        (pc.signalingState === 'stable' || peer.isSettingRemoteAnswerPending);
      var offerCollision = isOffer && !readyForOffer;

      peer.ignoreOffer = !peer.isPolite && offerCollision;
      if (peer.ignoreOffer) {
        peer.glareIgnoredCount += 1;
        return true;
      }

      var step = Promise.resolve();
      if (isOffer && offerCollision && peer.isPolite) {
        peer.glareRollbackCount += 1;
        if (pc.signalingState === 'have-local-offer') {
          step = step.then(function () {
            if (self._destroyed || peer.closed || peer.pc !== pc) return;
            return pc.setLocalDescription({ type: 'rollback' });
          });
        }
      }

      // Ignore stray rtc_answer if we aren't expecting an answer
      if (!isOffer && pc.signalingState !== 'have-local-offer') {
        return true;
      }

      return step
        .then(function () {
          if (self._destroyed || peer.closed || peer.pc !== pc) return;
          // Active SDP progress received: refresh connect timeout so worldgen/chunk load never prematurely aborts handshake
          if (peer.state !== 'open') self._armConnectTimeout(peer, pc);
          peer.isSettingRemoteAnswerPending = !isOffer;
          return Promise.resolve(pc.setRemoteDescription(desc)).then(
            function () { peer.isSettingRemoteAnswerPending = false; },
            function (err) {
              peer.isSettingRemoteAnswerPending = false;
              throw err;
            }
          );
        })
        .then(function () {
          return self._flushPendingRemoteCandidates(peer);
        })
        .then(function () {
          if (!isOffer || self._destroyed || peer.closed || peer.pc !== pc) return true;
          return Promise.resolve(pc.createAnswer())
            .then(function (answer) {
              if (self._destroyed || peer.closed || peer.pc !== pc) return null;
              return Promise.resolve(pc.setLocalDescription(answer)).then(function () {
                return pc.localDescription || answer;
              });
            })
            .then(function (localAnswer) {
              if (!localAnswer || self._destroyed || peer.closed || peer.pc !== pc) return true;
              var sdpObj = serializeDescription(localAnswer);
              if (sdpObj) {
                self._emitSignal({
                  type: 'rtc_answer',
                  to: peer.id,
                  from: self._localPeerId,
                  sdp: sdpObj
                });
              }
              return true;
            });
        })
        .catch(function () {
          return false;
        });
    });
  };

  // ---------------------------------------------------------------------------
  // Outbound & Inbound Dual DataChannel Messaging
  // ---------------------------------------------------------------------------

  MPWebRTCFastPath.prototype._sendOnFast = function (peer, payloadStr) {
    if (!peer || peer.closed || !peer.fastChannel || peer.fastChannel.readyState !== 'open') {
      return false;
    }
    if (typeof peer.fastChannel.bufferedAmount === 'number' &&
        peer.fastChannel.bufferedAmount > this._maxBufferedAmount) {
      return false;
    }
    try {
      peer.fastChannel.send(payloadStr);
      return true;
    } catch (_) {
      return false;
    }
  };

  MPWebRTCFastPath.prototype._sendOnRel = function (peer, payloadStr) {
    if (!peer || peer.closed || !peer.relChannel || peer.relChannel.readyState !== 'open') {
      return false;
    }
    try {
      peer.relChannel.send(payloadStr);
      return true;
    } catch (_) {
      return false;
    }
  };

  // 25Hz (40ms) player transform broadcast over unreliable `ov-fast`
  MPWebRTCFastPath.prototype.sendTransform = function (transform, opts) {
    if (this._destroyed || !transform || typeof transform !== 'object') {
      return { sent: 0, throttled: false, seq: this._localTransformSeq };
    }
    opts = opts || {};
    var now = this._now();
    if (!opts.force && (now - this._lastTransformSentAt) < this._fastIntervalMs) {
      return { sent: 0, throttled: true, seq: this._localTransformSeq };
    }

    var seq = (this._localTransformSeq += 1);
    this._lastTransformSentAt = now;

    var pkt = {
      t: 'tx',
      seq: seq,
      pos: transform.pos !== undefined ? transform.pos : [
        Number(transform.x) || 0,
        Number(transform.y) || 0,
        Number(transform.z) || 0
      ],
      yaw: Number(transform.yaw) || 0,
      pitch: Number(transform.pitch) || 0,
      crouch: Boolean(transform.crouch !== undefined ? transform.crouch : transform.sneaking),
      swing: Number(transform.swing !== undefined ? transform.swing : (transform.swinging ? 1 : 0)) || 0,
      held: transform.held !== undefined ? transform.held : (transform.heldItem || ''),
      offhand: transform.offhand !== undefined ? transform.offhand : '',
      hp: transform.hp !== undefined ? Number(transform.hp) : 20,
      hurt: Number(transform.hurt) || 0,
      burning: Boolean(transform.burning),
      gamemode: transform.gamemode || transform.gameMode || 'survival',
      ts: transform.ts !== undefined ? Number(transform.ts) : now
    };
    if (transform.dim !== undefined || transform.dimension !== undefined) {
      pkt.dim = String(transform.dim || transform.dimension);
    }
    if (transform.vel !== undefined) {
      pkt.vel = transform.vel;
    }

    var raw = JSON.stringify(pkt);
    var sent = 0;
    var self = this;
    this._peers.forEach(function (peer) {
      if (self._sendOnFast(peer, raw)) sent += 1;
    });

    return { sent: sent, throttled: false, seq: seq };
  };

  // Host -> guest mob/boss/TNT/projectile snapshots over unreliable `ov-fast`
  MPWebRTCFastPath.prototype.sendMobSnapshot = function (snapshot, opts) {
    if (this._destroyed || !snapshot || typeof snapshot !== 'object') {
      return { sent: 0, seq: this._localMobSeq };
    }
    opts = opts || {};
    var seq = (this._localMobSeq += 1);
    var pkt = {
      t: 'mob_snap',
      seq: seq,
      ts: this._now(),
      snap: snapshot
    };
    var raw = JSON.stringify(pkt);
    var sent = 0;

    if (opts.to) {
      var target = this._peers.get(String(opts.to));
      if (this._sendOnFast(target, raw)) sent = 1;
      return { sent: sent, seq: seq };
    }

    var self = this;
    this._peers.forEach(function (peer) {
      if (self._sendOnFast(peer, raw)) sent += 1;
    });
    return { sent: sent, seq: seq };
  };

  // Reliable instant event over ordered `ov-rel` with automatic `eid` tagging & dedupe marking
  MPWebRTCFastPath.prototype.sendReliable = function (kind, data, opts) {
    opts = opts || {};
    var evKind = String(kind || '').trim();
    var eid = opts.eid ? String(opts.eid) : this.makeEventId(this._localPeerId, evKind);
    this.markSeen(eid);

    if (this._destroyed || !evKind) {
      return { eid: eid, sentPeers: [], pendingPeers: [], allDelivered: false };
    }

    var to = opts.to ? String(opts.to) : '';
    var pkt = {
      t: 'rel',
      kind: evKind,
      eid: eid,
      from: this._localPeerId,
      to: to,
      ts: opts.ts !== undefined ? Number(opts.ts) : this._now(),
      data: data !== undefined ? data : {}
    };
    var raw = JSON.stringify(pkt);

    var sentPeers = [];
    var pendingPeers = [];

    if (to) {
      var target = this._peers.get(to);
      if (this._sendOnRel(target, raw)) {
        sentPeers.push(to);
      } else {
        pendingPeers.push(to);
      }
      return {
        eid: eid,
        sentPeers: sentPeers,
        pendingPeers: pendingPeers,
        allDelivered: pendingPeers.length === 0 && sentPeers.length === 1
      };
    }

    var self = this;
    this._peers.forEach(function (peer, pid) {
      if (self._sendOnRel(peer, raw)) {
        sentPeers.push(pid);
      } else {
        pendingPeers.push(pid);
      }
    });

    return {
      eid: eid,
      sentPeers: sentPeers,
      pendingPeers: pendingPeers,
      allDelivered: pendingPeers.length === 0 && this._peers.size > 0
    };
  };

  MPWebRTCFastPath.prototype._handleFastChannelMessage = function (peer, rawStr) {
    var msg;
    try {
      msg = JSON.parse(rawStr);
    } catch (_) {
      return;
    }
    if (!msg || typeof msg !== 'object') return;

    if (msg.t === 'tx') {
      var seq = Number(msg.seq);
      if (isFinite(seq)) {
        if (seq <= peer.lastTransformSeq) {
          peer.droppedStaleTransforms += 1;
          return;
        }
        peer.lastTransformSeq = seq;
      }
      var tx = {
        peerId: peer.id,
        seq: isFinite(seq) ? seq : 0,
        pos: msg.pos,
        yaw: Number(msg.yaw) || 0,
        pitch: Number(msg.pitch) || 0,
        crouch: Boolean(msg.crouch),
        swing: Number(msg.swing) || 0,
        held: msg.held !== undefined ? msg.held : '',
        offhand: msg.offhand !== undefined ? msg.offhand : '',
        hp: msg.hp !== undefined ? Number(msg.hp) : 20,
        hurt: Number(msg.hurt) || 0,
        burning: Boolean(msg.burning),
        gamemode: msg.gamemode || 'survival',
        dim: msg.dim,
        vel: msg.vel,
        ts: Number(msg.ts) || this._now()
      };
      safeCall(this._onTransform, peer.id, tx);
      safeCall(this._onFastMessage, peer.id, tx);
      return;
    }

    if (msg.t === 'mob_snap') {
      var mSeq = Number(msg.seq);
      if (isFinite(mSeq)) {
        if (mSeq <= peer.lastMobSnapSeq) return;
        peer.lastMobSnapSeq = mSeq;
      }
      var snapPayload = {
        peerId: peer.id,
        seq: isFinite(mSeq) ? mSeq : 0,
        ts: Number(msg.ts) || this._now(),
        snap: msg.snap || {}
      };
      safeCall(this._onMobSnapshot, peer.id, snapPayload);
      safeCall(this._onFastMessage, peer.id, snapPayload);
      return;
    }

    if (msg.t === 'ping') {
      var pongStr = JSON.stringify({ t: 'pong', id: msg.id, ts: msg.ts });
      this._sendOnFast(peer, pongStr);
      return;
    }

    if (msg.t === 'pong') {
      var sentTs = Number(msg.ts);
      if (!isFinite(sentTs)) return;
      var now = this._now();
      var sample = now - sentTs;
      if (sample < 0 || sample > MAX_VALID_RTT_MS) return;
      peer.lastPongAt = now;
      if (peer.rttMs === null) {
        peer.rttMs = sample;
      } else {
        // Smoothed EWMA (alpha = 0.3)
        peer.rttMs = peer.rttMs * 0.7 + sample * 0.3;
      }
      this._maybeEmitStatsChange();
      return;
    }

    safeCall(this._onFastMessage, peer.id, msg);
  };

  MPWebRTCFastPath.prototype._handleReliableChannelMessage = function (peer, rawStr) {
    var msg;
    try {
      msg = JSON.parse(rawStr);
    } catch (_) {
      return;
    }
    if (!msg || typeof msg !== 'object') return;
    var kind = String(msg.kind || msg.type || '').trim();
    if (!kind) return;

    var eid = msg.eid ? String(msg.eid) : '';
    if (eid) {
      if (this._dedupe.checkAndAdd(eid)) {
        return; // Already processed (e.g. arrived via HTTP or duplicate P2P frame)
      }
    }

    var ev = {
      kind: kind,
      type: kind,
      eid: eid,
      from: peer.id,
      to: msg.to ? String(msg.to) : '',
      ts: Number(msg.ts) || this._now(),
      data: msg.data !== undefined ? msg.data : (msg.payload !== undefined ? msg.payload : {}),
      transport: 'p2p'
    };
    safeCall(this._onReliableEvent, peer.id, ev);
  };

  // ---------------------------------------------------------------------------
  // Ping/Pong RTT Probes
  // ---------------------------------------------------------------------------

  MPWebRTCFastPath.prototype._sendPingToPeer = function (peer) {
    if (!peer || peer.closed || peer.state !== 'open') return false;
    var now = this._now();
    peer.pingSeq += 1;
    peer.lastPingAt = now;
    return this._sendOnFast(peer, JSON.stringify({
      t: 'ping',
      id: peer.pingSeq,
      ts: now
    }));
  };

  MPWebRTCFastPath.prototype.sendPings = function () {
    if (this._destroyed) return 0;
    var count = 0;
    var self = this;
    this._peers.forEach(function (peer) {
      if (peer.state === 'open' && self._sendPingToPeer(peer)) {
        count += 1;
      }
    });
    return count;
  };

  MPWebRTCFastPath.prototype._refreshPingTimer = function () {
    if (this._destroyed) return;
    var hasOpen = false;
    this._peers.forEach(function (peer) {
      if (peer.state === 'open') hasOpen = true;
    });

    if (hasOpen && this._pingTimer === null) {
      var self = this;
      this._pingTimer = this._setInterval(function () {
        if (self._destroyed) return;
        self.sendPings();
      }, this._pingIntervalMs);
    } else if (!hasOpen && this._pingTimer !== null) {
      this._clearInterval(this._pingTimer);
      this._pingTimer = null;
    }
  };

  // ---------------------------------------------------------------------------
  // Adaptive HTTP Sync Interval Recommender
  // ---------------------------------------------------------------------------

  MPWebRTCFastPath.prototype.getRecommendedHttpIntervalMs = function (opts) {
    opts = opts || {};
    var now = this._now();
    var remotePeerCount = typeof opts.remotePeerCount === 'number' && isFinite(opts.remotePeerCount)
      ? Math.max(0, Math.floor(opts.remotePeerCount))
      : this._peers.size;

    var hasPendingSignals = Boolean(opts.hasPendingSignals) || this.hasPendingOutboundSignals();
    var hasPendingDurableWrites = Boolean(opts.hasPendingDurableWrites);
    var hasPendingUnconnectedEvents = Boolean(opts.hasPendingUnconnectedEvents);

    // Check if any peer is actively negotiating within its first 6s
    var anyActivelyNegotiating = false;
    var openPeers = 0;
    var anyFallbackOrDown = false;

    this._peers.forEach(function (peer) {
      var fastOpen = Boolean(peer.fastChannel && peer.fastChannel.readyState === 'open');
      var relOpen = Boolean(peer.relChannel && peer.relChannel.readyState === 'open');
      if (peer.state === 'open' && fastOpen && relOpen) {
        openPeers += 1;
      } else if (peer.state === 'connecting' && (now - peer.connectStartedAt) <= this._negotiatingWindowMs) {
        anyActivelyNegotiating = true;
      } else {
        anyFallbackOrDown = true;
      }
    }, this);

    // 1. Fast signaling burst while handshaking (<1s connection convergence)
    if (hasPendingSignals || anyActivelyNegotiating) {
      return HTTP_INTERVAL_NEGOTIATING_MS;
    }

    // 2. Solo room (host waiting with zero remote peers)
    if (remotePeerCount === 0) {
      return HTTP_INTERVAL_SOLO_MS;
    }

    // 3. Any peer in HTTP fallback, disconnected, past 6s connecting, or not yet tracked,
    //    or pending events waiting for HTTP-only peers
    var allPeersOpen = !anyFallbackOrDown && openPeers >= remotePeerCount && openPeers === this._peers.size;
    if (!allPeersOpen || hasPendingUnconnectedEvents) {
      return HTTP_INTERVAL_FALLBACK_MS;
    }

    // 4. All remote peers have open P2P channels (`ov-fast` + `ov-rel`)
    if (hasPendingDurableWrites) {
      return HTTP_INTERVAL_DURABLE_FLUSH_MS;
    }

    return HTTP_INTERVAL_P2P_STEADY_MS;
  };

  // ---------------------------------------------------------------------------
  // Telemetry & Lifecycle
  // ---------------------------------------------------------------------------

  MPWebRTCFastPath.prototype.getStats = function () {
    var totalPeers = this._peers.size;
    var connectedPeers = 0;
    var rttSum = 0;
    var rttCount = 0;
    var peerStats = {};

    this._peers.forEach(function (peer, pid) {
      var fastOpen = Boolean(peer.fastChannel && peer.fastChannel.readyState === 'open');
      var relOpen = Boolean(peer.relChannel && peer.relChannel.readyState === 'open');
      var isOpen = peer.state === 'open' && fastOpen && relOpen;
      if (isOpen) {
        connectedPeers += 1;
        if (peer.rttMs !== null && isFinite(peer.rttMs)) {
          rttSum += peer.rttMs;
          rttCount += 1;
        }
      }
      peerStats[pid] = {
        state: peer.state,
        isPolite: peer.isPolite,
        fastOpen: fastOpen,
        relOpen: relOpen,
        rttMs: peer.rttMs !== null ? Math.round(peer.rttMs) : null,
        retries: peer.retryCount,
        droppedStaleTransforms: peer.droppedStaleTransforms,
        glareIgnoredCount: peer.glareIgnoredCount,
        glareRollbackCount: peer.glareRollbackCount,
        lastPingAt: peer.lastPingAt,
        lastPongAt: peer.lastPongAt
      };
    });

    var transport = 'solo';
    if (totalPeers > 0) {
      if (connectedPeers === totalPeers) transport = 'p2p';
      else if (connectedPeers > 0) transport = 'hybrid';
      else transport = 'http';
    }

    var avgRttMs = rttCount > 0 ? Math.round(rttSum / rttCount) : null;

    return {
      transport: transport,
      connectedPeers: connectedPeers,
      totalPeers: totalPeers,
      avgRttMs: avgRttMs,
      peerStats: peerStats
    };
  };

  MPWebRTCFastPath.prototype.getHudLabel = function () {
    return formatBadgeText(this.getStats());
  };

  MPWebRTCFastPath.prototype._maybeEmitStatsChange = function () {
    if (this._destroyed || !this._onStatsChange) return;
    var stats = this.getStats();
    var sig = stats.transport + '|' + stats.connectedPeers + '|' + stats.totalPeers + '|' +
      (stats.avgRttMs === null ? 'n' : stats.avgRttMs);
    if (sig === this._lastStatsSignature) return;
    this._lastStatsSignature = sig;
    safeCall(this._onStatsChange, stats);
  };

  MPWebRTCFastPath.prototype.destroy = function () {
    if (this._destroyed) return;
    this._destroyed = true;

    if (this._pingTimer !== null) {
      this._clearInterval(this._pingTimer);
      this._pingTimer = null;
    }

    var ids = [];
    this._peers.forEach(function (_p, pid) { ids.push(pid); });
    for (var i = 0; i < ids.length; i++) {
      var peer = this._peers.get(ids[i]);
      if (!peer) continue;
      peer.closed = true;
      this._clearPeerTimers(peer);
      this._closePeerConnectionOnly(peer);
      peer.state = 'closed';
    }
    this._peers.clear();
    this._dedupe.clear();
    this._lastTransformSentAt = -Infinity;
    this._localTransformSeq = 0;
    this._localMobSeq = 0;
    this._lastStatsSignature = '';
  };

  // Static helpers & constants
  MPWebRTCFastPath.CHANNEL_FAST = CHANNEL_FAST;
  MPWebRTCFastPath.CHANNEL_RELIABLE = CHANNEL_RELIABLE;
  MPWebRTCFastPath.DEFAULT_ICE_SERVERS = cloneIceServers(DEFAULT_ICE_SERVERS);
  MPWebRTCFastPath.RELIABLE_KINDS = RELIABLE_KINDS.slice();
  MPWebRTCFastPath.FAST_KINDS = FAST_KINDS.slice();
  MPWebRTCFastPath.makeEventId = makeEventId;
  MPWebRTCFastPath.createDedupeCache = createDedupeCache;
  MPWebRTCFastPath.formatBadgeText = formatBadgeText;
  MPWebRTCFastPath.create = function (opts) {
    return new MPWebRTCFastPath(opts);
  };

  MC.MPWebRTCFastPath = MPWebRTCFastPath;
  if (typeof window !== 'undefined') {
    window.MC = window.MC || MC;
    window.MC.MPWebRTCFastPath = MPWebRTCFastPath;
  }
  if (typeof globalThis !== 'undefined') {
    globalThis.MC = globalThis.MC || MC;
    globalThis.MC.MPWebRTCFastPath = MPWebRTCFastPath;
  }
})(typeof window !== 'undefined' ? (window.MC = window.MC || {}) : (globalThis.MC = globalThis.MC || {}));
