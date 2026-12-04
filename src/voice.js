(function (MC) {
  'use strict';

  var DEFAULT_MODE = 'ptt';
  var DEFAULT_MASTER_VOLUME = 1.0;
  var DEFAULT_MAX_DISTANCE = 32;
  var DEFAULT_REF_DISTANCE = 5;
  var DEFAULT_ROLLOFF_FACTOR = 1.4;
  var DEFAULT_NOISE_GATE = 0.03;
  var DEFAULT_FFT_SIZE = 256;
  var DEFAULT_SMOOTHING = 0.65;
  var FADE_START_RATIO = 0.85;

  var MAX_MASTER_VOLUME = 1.5;
  var MAX_PEER_VOLUME = 2.0;

  var VALID_MODES = { ptt: true, open: true };

  // ---------------------------------------------------------------------------
  // Utility helpers (zero dependencies, browser + Node safe)
  // ---------------------------------------------------------------------------

  function getGlobalRoot() {
    if (typeof globalThis !== 'undefined') return globalThis;
    if (typeof window !== 'undefined') return window;
    if (typeof self !== 'undefined') return self;
    return {};
  }

  function clamp(v, lo, hi) {
    return v < lo ? lo : (v > hi ? hi : v);
  }

  function finiteOr(v, fallback) {
    return (typeof v === 'number' && isFinite(v)) ? v : fallback;
  }

  function normalizeMode(mode) {
    if (typeof mode !== 'string') return null;
    var cleaned = mode.trim().toLowerCase();
    return VALID_MODES[cleaned] ? cleaned : null;
  }

  function normalizeDimension(dim) {
    if (typeof dim !== 'string') return null;
    var cleaned = dim.trim().toLowerCase();
    return cleaned || null;
  }

  function getAudioContextCtor(root) {
    var r = root || getGlobalRoot();
    if (typeof r.AudioContext === 'function') return r.AudioContext;
    if (typeof r.webkitAudioContext === 'function') return r.webkitAudioContext;
    if (typeof window !== 'undefined') {
      if (typeof window.AudioContext === 'function') return window.AudioContext;
      if (typeof window.webkitAudioContext === 'function') return window.webkitAudioContext;
    }
    if (typeof AudioContext === 'function') return AudioContext;
    if (typeof webkitAudioContext === 'function') return webkitAudioContext;
    return null;
  }

  function getMediaDevicesObj(root) {
    var r = root || getGlobalRoot();
    if (r.navigator && r.navigator.mediaDevices) return r.navigator.mediaDevices;
    if (typeof navigator !== 'undefined' && navigator && navigator.mediaDevices) {
      return navigator.mediaDevices;
    }
    return null;
  }

  function getDocumentObj(root) {
    var r = root || getGlobalRoot();
    if (r.document && typeof r.document.createElement === 'function') return r.document;
    if (typeof document !== 'undefined' && document && typeof document.createElement === 'function') {
      return document;
    }
    return null;
  }

  function setAudioParam(param, value, time) {
    if (!param) return;
    var v = finiteOr(value, 0);
    if (typeof param.setValueAtTime === 'function') {
      try {
        param.setValueAtTime(v, finiteOr(time, 0));
        return;
      } catch (_) {}
    }
    try {
      param.value = v;
    } catch (_) {}
  }

  /**
   * Compute right-handed listener orientation matching OpenVoxel's camera basis:
   *   forward = [ sin(yaw)*cos(pitch),  sin(pitch), -cos(yaw)*cos(pitch) ]
   *   right   = [ cos(yaw),             0,           sin(yaw)            ]
   *   up      = right x forward = [ -sin(yaw)*sin(pitch), cos(pitch), cos(yaw)*sin(pitch) ]
   * Satisfies Web Audio's right-handed convention: forward x up = right.
   */
  function computeListenerOrientation(yaw, pitch) {
    var y = finiteOr(yaw, 0);
    var p = finiteOr(pitch, 0);
    var cp = Math.cos(p);
    var sp = Math.sin(p);
    var sy = Math.sin(y);
    var cy = Math.cos(y);
    return {
      forwardX: sy * cp,
      forwardY: sp,
      forwardZ: -cy * cp,
      upX: -sy * sp,
      upY: cp,
      upZ: cy * sp
    };
  }

  function parseListenerPos(pos, fallbackDim) {
    var x = 0;
    var y = 0;
    var z = 0;
    var dim = normalizeDimension(fallbackDim);

    if (Array.isArray(pos)) {
      x = finiteOr(pos[0], 0);
      y = finiteOr(pos[1], 0);
      z = finiteOr(pos[2], 0);
    } else if (pos && typeof pos === 'object') {
      x = finiteOr(pos.x, 0);
      y = finiteOr(pos.y, 0);
      z = finiteOr(pos.z, 0);
      if (pos.dimension !== undefined) {
        dim = normalizeDimension(pos.dimension) || dim;
      } else if (pos.dim !== undefined) {
        dim = normalizeDimension(pos.dim) || dim;
      }
    }
    return { x: x, y: y, z: z, dimension: dim };
  }

  function lookupPeerData(peersMap, peerId) {
    if (!peersMap || !peerId) return null;
    if (typeof peersMap.get === 'function') {
      return peersMap.get(peerId) || null;
    }
    if (Array.isArray(peersMap)) {
      for (var i = 0; i < peersMap.length; i++) {
        var entry = peersMap[i];
        if (entry && (entry.peerId === peerId || entry.id === peerId)) {
          return entry;
        }
      }
      return null;
    }
    if (typeof peersMap === 'object') {
      if (Object.prototype.hasOwnProperty.call(peersMap, peerId)) {
        return peersMap[peerId] || null;
      }
    }
    return null;
  }

  function computeDistanceGate(distance, refDistance, maxDistance) {
    if (!isFinite(distance) || distance < 0) return 0;
    if (distance > maxDistance) return 0;
    if (maxDistance <= 0) return 0;

    var fadeStart = Math.max(Math.min(refDistance, maxDistance), maxDistance * FADE_START_RATIO);
    if (distance <= fadeStart) return 1.0;
    var span = maxDistance - fadeStart;
    if (span <= 1e-6) return distance <= maxDistance ? 1.0 : 0.0;
    var t = clamp((distance - fadeStart) / span, 0, 1);
    return 1.0 - t;
  }

  function measureAnalyserRms(analyser, floatBuf, byteBuf) {
    if (!analyser) return 0;
    var sumSq = 0;
    var len = 0;
    var i;

    if (typeof analyser.getFloatTimeDomainData === 'function' && floatBuf) {
      try {
        analyser.getFloatTimeDomainData(floatBuf);
        len = floatBuf.length;
        if (len === 0) return 0;
        for (i = 0; i < len; i++) {
          var sample = floatBuf[i];
          sumSq += sample * sample;
        }
        return clamp(Math.sqrt(sumSq / len), 0, 1);
      } catch (_) {}
    }

    if (typeof analyser.getByteTimeDomainData === 'function' && byteBuf) {
      try {
        analyser.getByteTimeDomainData(byteBuf);
        len = byteBuf.length;
        if (len === 0) return 0;
        for (i = 0; i < len; i++) {
          var norm = (byteBuf[i] - 128) / 128;
          sumSq += norm * norm;
        }
        return clamp(Math.sqrt(sumSq / len), 0, 1);
      } catch (_) {}
    }

    return 0;
  }

  function createAnalyserBuffers(analyser) {
    var size = (analyser && typeof analyser.fftSize === 'number' && analyser.fftSize > 0)
      ? analyser.fftSize
      : DEFAULT_FFT_SIZE;
    return {
      floatBuf: typeof Float32Array === 'function' ? new Float32Array(size) : new Array(size),
      byteBuf: typeof Uint8Array === 'function' ? new Uint8Array(size) : new Array(size)
    };
  }

  function safeDisconnect(node) {
    if (!node || typeof node.disconnect !== 'function') return;
    try {
      node.disconnect();
    } catch (_) {}
  }

  function stopStreamTracks(stream) {
    if (!stream || typeof stream.getTracks !== 'function') return;
    try {
      var tracks = stream.getTracks();
      if (Array.isArray(tracks)) {
        for (var i = 0; i < tracks.length; i++) {
          if (tracks[i] && typeof tracks[i].stop === 'function') {
            try { tracks[i].stop(); } catch (_) {}
          }
        }
      }
    } catch (_) {}
  }

  function getAudioTracks(stream) {
    if (!stream) return [];
    if (typeof stream.getAudioTracks === 'function') {
      try {
        var tracks = stream.getAudioTracks();
        return Array.isArray(tracks) ? tracks : [];
      } catch (_) {
        return [];
      }
    }
    if (typeof stream.getTracks === 'function') {
      try {
        var all = stream.getTracks();
        if (!Array.isArray(all)) return [];
        var out = [];
        for (var i = 0; i < all.length; i++) {
          if (all[i] && (!all[i].kind || all[i].kind === 'audio')) {
            out.push(all[i]);
          }
        }
        return out;
      } catch (_) {
        return [];
      }
    }
    return [];
  }

  // ---------------------------------------------------------------------------
  // VoiceChatEngine
  // ---------------------------------------------------------------------------

  function VoiceChatEngine(options) {
    var opts = options && typeof options === 'object' ? options : {};
    this._root = opts.root || null;
    this._injectedAudioContext = opts.audioContext || null;
    this._injectedMultiplayer = opts.multiplayer || null;

    this._audioCtx = null;
    this._ownsAudioCtx = false;
    this._masterGain = null;

    // Local mic state
    this._enabled = false;
    this._enabling = false;
    this._enableSeq = 0;
    this._muted = false;
    this._mode = normalizeMode(opts.mode) || DEFAULT_MODE;
    this._pttActive = false;

    this._localStream = null;
    this._localSource = null;
    this._localAnalyser = null;
    this._localFloatBuf = null;
    this._localByteBuf = null;
    this._localLevel = 0;
    this._localSpeaking = false;

    // Spatial / audio tuning parameters
    this._masterVolume = clamp(finiteOr(opts.masterVolume, DEFAULT_MASTER_VOLUME), 0, MAX_MASTER_VOLUME);
    this._maxDistance = Math.max(1, finiteOr(opts.maxDistance, DEFAULT_MAX_DISTANCE));
    this._refDistance = Math.max(0.1, finiteOr(opts.refDistance, DEFAULT_REF_DISTANCE));
    this._rolloffFactor = Math.max(0, finiteOr(opts.rolloffFactor, DEFAULT_ROLLOFF_FACTOR));
    this._noiseGateThreshold = clamp(finiteOr(opts.noiseGateThreshold, DEFAULT_NOISE_GATE), 0, 1);

    // Status & diagnostics
    this._status = 'disabled'; // 'disabled' | 'enabling' | 'active' | 'unsupported' | 'error'
    this._error = null;

    // Per-peer audio graphs & persistent per-peer user settings
    this._peers = new Map();     // peerId -> peer audio entry
    this._peerPrefs = new Map(); // peerId -> { muted, volume }

    // Event listeners & multiplayer integration subscriptions
    this._stateListeners = [];
    this._mpBound = false;
    this._mpUnsubs = [];
  }

  VoiceChatEngine.prototype._getMultiplayer = function () {
    if (this._injectedMultiplayer) return this._injectedMultiplayer;
    return MC.Multiplayer || null;
  };

  VoiceChatEngine.prototype._isMicSupported = function () {
    var md = getMediaDevicesObj(this._root);
    return !!(md && typeof md.getUserMedia === 'function');
  };

  VoiceChatEngine.prototype._isAudioContextSupported = function () {
    return !!(this._injectedAudioContext || this._audioCtx || getAudioContextCtor(this._root));
  };

  VoiceChatEngine.prototype.isSupported = function () {
    return this._isMicSupported() && this._isAudioContextSupported();
  };

  VoiceChatEngine.prototype._ensureAudioContext = function () {
    if (this._audioCtx) {
      this._resumeContextBestEffort();
      return this._audioCtx;
    }

    if (this._injectedAudioContext) {
      this._audioCtx = this._injectedAudioContext;
      this._ownsAudioCtx = false;
    } else {
      var Ctor = getAudioContextCtor(this._root);
      if (!Ctor) return null;
      try {
        this._audioCtx = new Ctor();
        this._ownsAudioCtx = true;
      } catch (err) {
        this._error = err && err.message ? err.message : 'Failed to initialize AudioContext';
        return null;
      }
    }

    if (this._audioCtx && typeof this._audioCtx.createGain === 'function') {
      try {
        this._masterGain = this._audioCtx.createGain();
        setAudioParam(this._masterGain.gain, this._masterVolume, this._audioCtx.currentTime || 0);
        if (this._audioCtx.destination && typeof this._masterGain.connect === 'function') {
          this._masterGain.connect(this._audioCtx.destination);
        }
      } catch (_) {
        this._masterGain = null;
      }
    }

    this._resumeContextBestEffort();
    return this._audioCtx;
  };

  VoiceChatEngine.prototype._resumeContextBestEffort = function () {
    var ctx = this._audioCtx;
    if (!ctx || ctx.state !== 'suspended' || typeof ctx.resume !== 'function') return;
    try {
      var res = ctx.resume();
      if (res && typeof res.catch === 'function') {
        res.catch(function () {});
      }
    } catch (_) {}
  };

  VoiceChatEngine.prototype._getPeerPref = function (peerId) {
    var pref = this._peerPrefs.get(peerId);
    if (!pref) {
      pref = { muted: false, volume: 1.0 };
      this._peerPrefs.set(peerId, pref);
    }
    return pref;
  };

  VoiceChatEngine.prototype._applyLocalTrackGating = function () {
    var shouldTransmit = this.isTransmitting();
    if (this._localStream) {
      var tracks = getAudioTracks(this._localStream);
      for (var i = 0; i < tracks.length; i++) {
        try {
          tracks[i].enabled = shouldTransmit;
        } catch (_) {}
      }
    }
    if (!shouldTransmit) {
      this._localLevel = 0;
      this._localSpeaking = false;
    }
    return shouldTransmit;
  };

  VoiceChatEngine.prototype._applyPeerGain = function (entry) {
    if (!entry || !entry.gainNode) return;
    var ctxTime = this._audioCtx ? (this._audioCtx.currentTime || 0) : 0;
    var pref = this._getPeerPref(entry.peerId);
    var effective = 0;
    if (!pref.muted && entry.sameDimension && entry.inRange) {
      effective = pref.volume * entry.distanceGate;
    }
    entry.effectiveGain = effective;
    setAudioParam(entry.gainNode.gain, effective, ctxTime);
  };

  VoiceChatEngine.prototype._applyPannerParams = function (panner) {
    if (!panner) return;
    try { panner.panningModel = 'HRTF'; } catch (_) {}
    try { panner.distanceModel = 'inverse'; } catch (_) {}
    try { panner.refDistance = this._refDistance; } catch (_) {}
    try { panner.maxDistance = this._maxDistance; } catch (_) {}
    try { panner.rolloffFactor = this._rolloffFactor; } catch (_) {}
    try { panner.coneInnerAngle = 360; } catch (_) {}
    try { panner.coneOuterAngle = 360; } catch (_) {}
    try { panner.coneOuterGain = 0; } catch (_) {}
  };

  VoiceChatEngine.prototype._setPannerPosition = function (panner, x, y, z) {
    if (!panner) return;
    var ctxTime = this._audioCtx ? (this._audioCtx.currentTime || 0) : 0;
    if (panner.positionX && panner.positionY && panner.positionZ) {
      setAudioParam(panner.positionX, x, ctxTime);
      setAudioParam(panner.positionY, y, ctxTime);
      setAudioParam(panner.positionZ, z, ctxTime);
    } else if (typeof panner.setPosition === 'function') {
      try {
        panner.setPosition(x, y, z);
      } catch (_) {}
    }
  };

  VoiceChatEngine.prototype._setListenerTransform = function (x, y, z, yaw, pitch) {
    var ctx = this._audioCtx;
    if (!ctx || !ctx.listener) return;
    var listener = ctx.listener;
    var ctxTime = ctx.currentTime || 0;
    var orient = computeListenerOrientation(yaw, pitch);

    if (listener.positionX && listener.positionY && listener.positionZ) {
      setAudioParam(listener.positionX, x, ctxTime);
      setAudioParam(listener.positionY, y, ctxTime);
      setAudioParam(listener.positionZ, z, ctxTime);
    } else if (typeof listener.setPosition === 'function') {
      try {
        listener.setPosition(x, y, z);
      } catch (_) {}
    }

    if (
      listener.forwardX && listener.forwardY && listener.forwardZ &&
      listener.upX && listener.upY && listener.upZ
    ) {
      setAudioParam(listener.forwardX, orient.forwardX, ctxTime);
      setAudioParam(listener.forwardY, orient.forwardY, ctxTime);
      setAudioParam(listener.forwardZ, orient.forwardZ, ctxTime);
      setAudioParam(listener.upX, orient.upX, ctxTime);
      setAudioParam(listener.upY, orient.upY, ctxTime);
      setAudioParam(listener.upZ, orient.upZ, ctxTime);
    } else if (typeof listener.setOrientation === 'function') {
      try {
        listener.setOrientation(
          orient.forwardX, orient.forwardY, orient.forwardZ,
          orient.upX, orient.upY, orient.upZ
        );
      } catch (_) {}
    }
  };

  VoiceChatEngine.prototype._notifyStateChange = function () {
    if (this._stateListeners.length === 0) return;
    var snapshot = this.getState();
    var list = this._stateListeners.slice();
    for (var i = 0; i < list.length; i++) {
      try {
        list[i](snapshot);
      } catch (_) {}
    }
  };

  VoiceChatEngine.prototype._bindMultiplayer = function () {
    if (this._mpBound) return;
    var mp = this._getMultiplayer();
    if (!mp) return;

    var self = this;
    var boundAny = false;

    if (typeof mp.onRemoteAudioStream === 'function') {
      var unsubStream = mp.onRemoteAudioStream(function (peerIdOrEvt, maybeStream) {
        var peerId = null;
        var stream = null;
        if (peerIdOrEvt && typeof peerIdOrEvt === 'object') {
          peerId = peerIdOrEvt.peerId || peerIdOrEvt.id || null;
          stream = peerIdOrEvt.stream !== undefined
            ? peerIdOrEvt.stream
            : (peerIdOrEvt.mediaStream !== undefined ? peerIdOrEvt.mediaStream : null);
        } else {
          peerId = typeof peerIdOrEvt === 'string' ? peerIdOrEvt : null;
          stream = maybeStream !== undefined ? maybeStream : null;
        }
        if (!peerId) return;
        if (stream) {
          self.attachRemoteStream(peerId, stream);
        } else {
          self.detachRemoteStream(peerId);
        }
      });
      if (typeof unsubStream === 'function') {
        this._mpUnsubs.push(unsubStream);
      }
      boundAny = true;
    }

    if (typeof mp.onPeerChange === 'function') {
      var unsubPeer = mp.onPeerChange(function (evt) {
        if (!evt || typeof evt !== 'object') return;
        if (evt.type === 'leave' && evt.peer && evt.peer.peerId) {
          self.detachRemoteStream(evt.peer.peerId);
        } else if (evt.type === 'disconnected') {
          self._detachAllRemoteStreams(true);
        }
      });
      if (typeof unsubPeer === 'function') {
        this._mpUnsubs.push(unsubPeer);
      }
      boundAny = true;
    }

    if (boundAny) {
      this._mpBound = true;
    }
  };

  VoiceChatEngine.prototype._unbindMultiplayer = function () {
    for (var i = 0; i < this._mpUnsubs.length; i++) {
      try { this._mpUnsubs[i](); } catch (_) {}
    }
    this._mpUnsubs = [];
    this._mpBound = false;
  };

  VoiceChatEngine.prototype._syncLocalStreamToMultiplayer = function (stream) {
    var mp = this._getMultiplayer();
    if (!mp || typeof mp.setLocalAudioStream !== 'function') return;
    try {
      mp.setLocalAudioStream(stream || null);
    } catch (_) {}
  };

  VoiceChatEngine.prototype._cleanupPeerEntry = function (entry) {
    if (!entry) return;
    safeDisconnect(entry.source);
    safeDisconnect(entry.gainNode);
    safeDisconnect(entry.panner);
    safeDisconnect(entry.analyser);
    entry.source = null;
    entry.gainNode = null;
    entry.panner = null;
    entry.analyser = null;

    if (entry.audioEl) {
      try {
        if (typeof entry.audioEl.pause === 'function') entry.audioEl.pause();
      } catch (_) {}
      try { entry.audioEl.srcObject = null; } catch (_) {}
      try {
        if (entry.audioEl.parentNode && typeof entry.audioEl.parentNode.removeChild === 'function') {
          entry.audioEl.parentNode.removeChild(entry.audioEl);
        }
      } catch (_) {}
      entry.audioEl = null;
    }
  };

  VoiceChatEngine.prototype._detachAllRemoteStreams = function (notify) {
    if (this._peers.size === 0) return;
    var self = this;
    this._peers.forEach(function (entry) {
      self._cleanupPeerEntry(entry);
    });
    this._peers.clear();
    if (notify) {
      this._notifyStateChange();
    }
  };

  // ---------------------------------------------------------------------------
  // Public Lifecycle & Configuration API
  // ---------------------------------------------------------------------------

  VoiceChatEngine.prototype.init = function (options) {
    if (options && typeof options === 'object') {
      if (options.root) this._root = options.root;
      if (options.audioContext) {
        this._injectedAudioContext = options.audioContext;
        if (!this._audioCtx) this._audioCtx = null;
      }
      if (options.multiplayer) {
        this._unbindMultiplayer();
        this._injectedMultiplayer = options.multiplayer;
      }
      if (options.mode !== undefined) {
        var normMode = normalizeMode(options.mode);
        if (normMode) this._mode = normMode;
      }
      if (options.masterVolume !== undefined) {
        this.setMasterVolume(options.masterVolume);
      }
      if (options.maxDistance !== undefined) {
        this.setMaxDistance(options.maxDistance);
      }
      if (options.refDistance !== undefined) {
        this.setRefDistance(options.refDistance);
      }
      if (options.rolloffFactor !== undefined) {
        this.setRolloffFactor(options.rolloffFactor);
      }
      if (options.noiseGateThreshold !== undefined) {
        this.setNoiseGateThreshold(options.noiseGateThreshold);
      }
    }

    this._bindMultiplayer();
    return this.getState();
  };

  VoiceChatEngine.prototype.enable = function (opts) {
    var self = this;
    var cfg = opts && typeof opts === 'object' ? opts : {};

    if (cfg.mode !== undefined) {
      var requestedMode = normalizeMode(cfg.mode);
      if (requestedMode) this._mode = requestedMode;
    }
    if (cfg.noiseGateThreshold !== undefined) {
      this._noiseGateThreshold = clamp(finiteOr(cfg.noiseGateThreshold, this._noiseGateThreshold), 0, 1);
    }

    this._bindMultiplayer();

    if (this._enabled && this._localStream) {
      this._applyLocalTrackGating();
      this._notifyStateChange();
      return Promise.resolve({
        ok: true,
        stream: this._localStream,
        state: this.getState()
      });
    }

    var md = getMediaDevicesObj(this._root);
    if (!md || typeof md.getUserMedia !== 'function') {
      this._status = 'unsupported';
      this._error = 'Microphone capture (navigator.mediaDevices.getUserMedia) is unavailable in this environment';
      this._notifyStateChange();
      return Promise.resolve({
        ok: false,
        error: this._error,
        state: this.getState()
      });
    }

    if (!this._isAudioContextSupported()) {
      this._status = 'unsupported';
      this._error = 'Web Audio API (AudioContext) is unavailable in this environment';
      this._notifyStateChange();
      return Promise.resolve({
        ok: false,
        error: this._error,
        state: this.getState()
      });
    }

    var ctx = this._ensureAudioContext();
    if (!ctx) {
      this._status = 'error';
      this._error = this._error || 'Unable to create AudioContext';
      this._notifyStateChange();
      return Promise.resolve({
        ok: false,
        error: this._error,
        state: this.getState()
      });
    }

    var audioConstraints = {
      echoCancellation: true,
      noiseSuppression: true,
      autoGainControl: true
    };
    if (cfg.deviceId) {
      audioConstraints.deviceId = { exact: cfg.deviceId };
    }
    if (cfg.constraints && typeof cfg.constraints === 'object') {
      var keys = Object.keys(cfg.constraints);
      for (var k = 0; k < keys.length; k++) {
        audioConstraints[keys[k]] = cfg.constraints[keys[k]];
      }
    }

    var seq = ++this._enableSeq;
    this._enabling = true;
    this._status = 'enabling';
    this._error = null;
    this._notifyStateChange();

    // Call resume() and getUserMedia() synchronously inside enable() to preserve
    // browser user-gesture activation when triggered from a click handler.
    this._resumeContextBestEffort();

    var mediaPromise;
    try {
      mediaPromise = Promise.resolve(md.getUserMedia({ audio: audioConstraints }));
    } catch (syncErr) {
      mediaPromise = Promise.reject(syncErr);
    }

    return mediaPromise
      .then(function (stream) {
        // Guard against disable() or a newer enable() having occurred while getUserMedia was pending
        if (seq !== self._enableSeq) {
          stopStreamTracks(stream);
          return {
            ok: false,
            error: 'Voice enable canceled',
            state: self.getState()
          };
        }

        if (!stream) {
          self._enabling = false;
          self._status = 'error';
          self._error = 'Microphone returned an empty media stream';
          self._notifyStateChange();
          return {
            ok: false,
            error: self._error,
            state: self.getState()
          };
        }

        self._localStream = stream;
        self._enabled = true;
        self._enabling = false;
        self._status = 'active';
        self._error = null;

        // Wire local mic -> AnalyserNode (intentionally NOT connected to destination to avoid sidetone echo)
        if (typeof ctx.createMediaStreamSource === 'function' && typeof ctx.createAnalyser === 'function') {
          try {
            self._localSource = ctx.createMediaStreamSource(stream);
            self._localAnalyser = ctx.createAnalyser();
            self._localAnalyser.fftSize = DEFAULT_FFT_SIZE;
            self._localAnalyser.smoothingTimeConstant = DEFAULT_SMOOTHING;
            var bufs = createAnalyserBuffers(self._localAnalyser);
            self._localFloatBuf = bufs.floatBuf;
            self._localByteBuf = bufs.byteBuf;
            if (typeof self._localSource.connect === 'function') {
              self._localSource.connect(self._localAnalyser);
            }
          } catch (_) {
            self._localSource = null;
            self._localAnalyser = null;
          }
        }

        // Handle unexpected OS/browser track revocation cleanly
        var tracks = getAudioTracks(stream);
        for (var i = 0; i < tracks.length; i++) {
          (function (track) {
            try {
              track.onended = function () {
                if (self._localStream === stream && self._enabled) {
                  self.disable();
                }
              };
            } catch (_) {}
          })(tracks[i]);
        }

        self._applyLocalTrackGating();
        self._syncLocalStreamToMultiplayer(stream);
        self._notifyStateChange();

        return {
          ok: true,
          stream: stream,
          state: self.getState()
        };
      })
      .catch(function (err) {
        if (seq !== self._enableSeq) {
          return {
            ok: false,
            error: 'Voice enable canceled',
            state: self.getState()
          };
        }
        self._enabling = false;
        self._enabled = false;
        self._status = 'error';
        self._error = err && err.message ? err.message : 'Microphone permission denied or unavailable';
        self._notifyStateChange();
        return {
          ok: false,
          error: self._error,
          state: self.getState()
        };
      });
  };

  VoiceChatEngine.prototype.disable = function () {
    this._enableSeq++;
    this._enabling = false;

    if (this._localStream) {
      var tracks = getAudioTracks(this._localStream);
      for (var i = 0; i < tracks.length; i++) {
        try { tracks[i].onended = null; } catch (_) {}
      }
      stopStreamTracks(this._localStream);
      this._localStream = null;
    }

    safeDisconnect(this._localSource);
    safeDisconnect(this._localAnalyser);
    this._localSource = null;
    this._localAnalyser = null;
    this._localFloatBuf = null;
    this._localByteBuf = null;

    this._syncLocalStreamToMultiplayer(null);
    this._detachAllRemoteStreams(false);

    this._enabled = false;
    this._pttActive = false;
    this._localLevel = 0;
    this._localSpeaking = false;
    this._status = 'disabled';
    this._error = null;

    this._notifyStateChange();
  };

  VoiceChatEngine.prototype.destroy = function () {
    this.disable();
    this._unbindMultiplayer();
    safeDisconnect(this._masterGain);
    this._masterGain = null;
    if (this._audioCtx && this._ownsAudioCtx && typeof this._audioCtx.close === 'function') {
      try {
        var r = this._audioCtx.close();
        if (r && typeof r.catch === 'function') r.catch(function () {});
      } catch (_) {}
    }
    this._audioCtx = null;
    this._ownsAudioCtx = false;
    this._peerPrefs.clear();
    this._stateListeners = [];
  };

  VoiceChatEngine.prototype.setMuted = function (muted) {
    var next = !!muted;
    if (this._muted === next) {
      this._applyLocalTrackGating();
      return this._muted;
    }
    this._muted = next;
    this._applyLocalTrackGating();
    this._notifyStateChange();
    return this._muted;
  };

  VoiceChatEngine.prototype.toggleMute = function () {
    return this.setMuted(!this._muted);
  };

  VoiceChatEngine.prototype.setMode = function (mode) {
    var normalized = normalizeMode(mode);
    if (!normalized) return this._mode;
    if (this._mode === normalized) {
      this._applyLocalTrackGating();
      return this._mode;
    }
    this._mode = normalized;
    this._applyLocalTrackGating();
    this._notifyStateChange();
    return this._mode;
  };

  VoiceChatEngine.prototype.setPushToTalkActive = function (active) {
    var next = !!active;
    if (this._pttActive === next) {
      this._applyLocalTrackGating();
      return this._pttActive;
    }
    this._pttActive = next;
    this._applyLocalTrackGating();
    this._notifyStateChange();
    return this._pttActive;
  };

  VoiceChatEngine.prototype.setMasterVolume = function (volume) {
    var next = clamp(finiteOr(volume, DEFAULT_MASTER_VOLUME), 0, MAX_MASTER_VOLUME);
    this._masterVolume = next;
    if (this._masterGain) {
      var ctxTime = this._audioCtx ? (this._audioCtx.currentTime || 0) : 0;
      setAudioParam(this._masterGain.gain, next, ctxTime);
    }
    this._notifyStateChange();
    return this._masterVolume;
  };

  VoiceChatEngine.prototype.setMaxDistance = function (blocks) {
    var next = Math.max(1, finiteOr(blocks, DEFAULT_MAX_DISTANCE));
    this._maxDistance = next;
    var self = this;
    this._peers.forEach(function (entry) {
      if (entry.panner) {
        try { entry.panner.maxDistance = next; } catch (_) {}
      }
      if (entry.distance !== null) {
        entry.inRange = entry.sameDimension && entry.distance <= self._maxDistance;
        entry.distanceGate = entry.sameDimension
          ? computeDistanceGate(entry.distance, self._refDistance, self._maxDistance)
          : 0;
        self._applyPeerGain(entry);
        if (!entry.inRange || entry.effectiveGain <= 0) {
          entry.level = 0;
          entry.speaking = false;
        }
      }
    });
    this._notifyStateChange();
    return this._maxDistance;
  };

  VoiceChatEngine.prototype.setRefDistance = function (blocks) {
    var next = Math.max(0.1, finiteOr(blocks, DEFAULT_REF_DISTANCE));
    this._refDistance = next;
    var self = this;
    this._peers.forEach(function (entry) {
      if (entry.panner) {
        try { entry.panner.refDistance = next; } catch (_) {}
      }
      if (entry.distance !== null) {
        entry.distanceGate = computeDistanceGate(entry.distance, self._refDistance, self._maxDistance);
        self._applyPeerGain(entry);
      }
    });
    this._notifyStateChange();
    return this._refDistance;
  };

  VoiceChatEngine.prototype.setRolloffFactor = function (factor) {
    var next = Math.max(0, finiteOr(factor, DEFAULT_ROLLOFF_FACTOR));
    this._rolloffFactor = next;
    this._peers.forEach(function (entry) {
      if (entry.panner) {
        try { entry.panner.rolloffFactor = next; } catch (_) {}
      }
    });
    this._notifyStateChange();
    return this._rolloffFactor;
  };

  VoiceChatEngine.prototype.setNoiseGateThreshold = function (threshold) {
    this._noiseGateThreshold = clamp(finiteOr(threshold, DEFAULT_NOISE_GATE), 0, 1);
    this._notifyStateChange();
    return this._noiseGateThreshold;
  };

  VoiceChatEngine.prototype.setPeerMuted = function (peerId, muted) {
    if (!peerId) return false;
    var id = String(peerId);
    var pref = this._getPeerPref(id);
    var next = !!muted;
    pref.muted = next;
    var entry = this._peers.get(id);
    if (entry) {
      if (next) {
        entry.level = 0;
        entry.speaking = false;
      }
      this._applyPeerGain(entry);
    }
    this._notifyStateChange();
    return pref.muted;
  };

  VoiceChatEngine.prototype.setPeerVolume = function (peerId, volume) {
    if (!peerId) return 1.0;
    var id = String(peerId);
    var pref = this._getPeerPref(id);
    pref.volume = clamp(finiteOr(volume, 1.0), 0, MAX_PEER_VOLUME);
    var entry = this._peers.get(id);
    if (entry) {
      this._applyPeerGain(entry);
    }
    this._notifyStateChange();
    return pref.volume;
  };

  VoiceChatEngine.prototype.isPeerMuted = function (peerId) {
    if (!peerId) return false;
    var pref = this._peerPrefs.get(String(peerId));
    return pref ? pref.muted : false;
  };

  VoiceChatEngine.prototype.getPeerVolume = function (peerId) {
    if (!peerId) return 1.0;
    var pref = this._peerPrefs.get(String(peerId));
    return pref ? pref.volume : 1.0;
  };

  // ---------------------------------------------------------------------------
  // 3D Spatial Audio Graph per Remote Peer
  // ---------------------------------------------------------------------------

  VoiceChatEngine.prototype.attachRemoteStream = function (peerId, mediaStream) {
    if (!peerId) return false;
    var id = String(peerId);
    if (!mediaStream) {
      this.detachRemoteStream(id);
      return false;
    }

    var existing = this._peers.get(id);
    if (existing) {
      if (existing.stream === mediaStream) {
        return true;
      }
      this._cleanupPeerEntry(existing);
      this._peers.delete(id);
    }

    var pref = this._getPeerPref(id);
    var ctx = this._ensureAudioContext();

    // Chrome WebRTC-to-WebAudio workaround: attach stream to a hidden muted <audio> element
    // so Chromium actually pulls RTP audio frames into MediaStreamAudioSourceNode.
    var audioEl = null;
    var doc = getDocumentObj(this._root);
    if (doc) {
      try {
        audioEl = doc.createElement('audio');
        audioEl.muted = true;
        audioEl.autoplay = true;
        audioEl.playsInline = true;
        if (typeof audioEl.setAttribute === 'function') {
          audioEl.setAttribute('playsinline', '');
          audioEl.setAttribute('data-voice-peer', id);
        }
        if (audioEl.style) {
          audioEl.style.display = 'none';
        }
        audioEl.srcObject = mediaStream;
        if (doc.body && typeof doc.body.appendChild === 'function') {
          doc.body.appendChild(audioEl);
        }
        if (typeof audioEl.play === 'function') {
          var playPromise = audioEl.play();
          if (playPromise && typeof playPromise.catch === 'function') {
            playPromise.catch(function () {});
          }
        }
      } catch (_) {
        audioEl = null;
      }
    }

    var source = null;
    var gainNode = null;
    var panner = null;
    var analyser = null;
    var floatBuf = null;
    var byteBuf = null;

    if (
      ctx &&
      typeof ctx.createMediaStreamSource === 'function' &&
      typeof ctx.createGain === 'function' &&
      typeof ctx.createPanner === 'function' &&
      typeof ctx.createAnalyser === 'function'
    ) {
      try {
        source = ctx.createMediaStreamSource(mediaStream);
        gainNode = ctx.createGain();
        panner = ctx.createPanner();
        analyser = ctx.createAnalyser();

        this._applyPannerParams(panner);
        analyser.fftSize = DEFAULT_FFT_SIZE;
        analyser.smoothingTimeConstant = DEFAULT_SMOOTHING;
        var bufs = createAnalyserBuffers(analyser);
        floatBuf = bufs.floatBuf;
        byteBuf = bufs.byteBuf;

        // Exact spatial chain:
        // MediaStreamAudioSourceNode -> GainNode -> PannerNode -> AnalyserNode -> masterGain -> destination
        source.connect(gainNode);
        gainNode.connect(panner);
        panner.connect(analyser);
        if (this._masterGain) {
          analyser.connect(this._masterGain);
        } else if (ctx.destination) {
          analyser.connect(ctx.destination);
        }
      } catch (_) {
        safeDisconnect(source);
        safeDisconnect(gainNode);
        safeDisconnect(panner);
        safeDisconnect(analyser);
        source = gainNode = panner = analyser = null;
      }
    }

    var entry = {
      peerId: id,
      stream: mediaStream,
      audioEl: audioEl,
      source: source,
      gainNode: gainNode,
      panner: panner,
      analyser: analyser,
      floatBuf: floatBuf,
      byteBuf: byteBuf,
      speaking: false,
      level: 0,
      distance: null,
      inRange: true,
      sameDimension: true,
      distanceGate: 1.0,
      effectiveGain: pref.muted ? 0 : pref.volume,
      x: 0,
      y: 0,
      z: 0,
      dimension: null
    };

    this._peers.set(id, entry);
    this._applyPeerGain(entry);
    this._notifyStateChange();
    return true;
  };

  VoiceChatEngine.prototype.detachRemoteStream = function (peerId) {
    if (!peerId) return false;
    var id = String(peerId);
    var entry = this._peers.get(id);
    if (!entry) return false;
    this._cleanupPeerEntry(entry);
    this._peers.delete(id);
    this._notifyStateChange();
    return true;
  };

  // ---------------------------------------------------------------------------
  // Per-Frame 3D Position, Listener Sync & Speaking Detection
  // ---------------------------------------------------------------------------

  VoiceChatEngine.prototype.updateSpatial = function (listenerPos, listenerYaw, listenerPitch, peersMap, listenerDimOverride) {
    var listener = parseListenerPos(listenerPos, listenerDimOverride);
    var yaw = finiteOr(listenerYaw, 0);
    var pitch = finiteOr(listenerPitch, 0);

    this._setListenerTransform(listener.x, listener.y, listener.z, yaw, pitch);

    var stateChanged = false;

    // 1. Measure local mic RMS level & speaking state
    var prevLocalSpeaking = this._localSpeaking;
    if (this._enabled && this.isTransmitting() && this._localAnalyser) {
      var localRms = measureAnalyserRms(this._localAnalyser, this._localFloatBuf, this._localByteBuf);
      this._localLevel = localRms;
      this._localSpeaking = localRms >= this._noiseGateThreshold;
    } else {
      this._localLevel = 0;
      this._localSpeaking = false;
    }
    if (this._localSpeaking !== prevLocalSpeaking) {
      stateChanged = true;
    }

    // 2. Update each remote peer's 3D PannerNode, distance/dimension attenuation, and speaking detection
    var self = this;
    this._peers.forEach(function (entry) {
      var pref = self._getPeerPref(entry.peerId);
      var prevSpeaking = entry.speaking;
      var prevInRange = entry.inRange;
      var prevSameDim = entry.sameDimension;

      var peerData = lookupPeerData(peersMap, entry.peerId);
      if (peerData && typeof peerData === 'object') {
        var px = finiteOr(peerData.x, entry.x);
        var py = finiteOr(peerData.y, entry.y);
        var pz = finiteOr(peerData.z, entry.z);
        entry.x = px;
        entry.y = py;
        entry.z = pz;

        var peerDim = normalizeDimension(
          peerData.dimension !== undefined ? peerData.dimension : peerData.dim
        );
        if (peerDim) entry.dimension = peerDim;

        var sameDim = true;
        if (listener.dimension && entry.dimension) {
          sameDim = listener.dimension === entry.dimension;
        }
        entry.sameDimension = sameDim;

        var dx = px - listener.x;
        var dy = py - listener.y;
        var dz = pz - listener.z;
        var dist = Math.sqrt(dx * dx + dy * dy + dz * dz);
        entry.distance = dist;
        entry.inRange = sameDim && dist <= self._maxDistance;
        entry.distanceGate = sameDim
          ? computeDistanceGate(dist, self._refDistance, self._maxDistance)
          : 0;

        self._setPannerPosition(entry.panner, px, py, pz);
      }

      self._applyPeerGain(entry);

      if (pref.muted || !entry.sameDimension || !entry.inRange || entry.effectiveGain <= 0) {
        entry.level = 0;
        entry.speaking = false;
      } else if (entry.analyser) {
        var peerRms = measureAnalyserRms(entry.analyser, entry.floatBuf, entry.byteBuf);
        entry.level = peerRms;
        entry.speaking = peerRms >= self._noiseGateThreshold;
      } else {
        entry.level = 0;
        entry.speaking = false;
      }

      if (
        entry.speaking !== prevSpeaking ||
        entry.inRange !== prevInRange ||
        entry.sameDimension !== prevSameDim
      ) {
        stateChanged = true;
      }
    });

    if (stateChanged) {
      this._notifyStateChange();
    }
  };

  // ---------------------------------------------------------------------------
  // State, Queries & Event Subscription
  // ---------------------------------------------------------------------------

  VoiceChatEngine.prototype.isEnabled = function () {
    return this._enabled;
  };

  VoiceChatEngine.prototype.isMuted = function () {
    return this._muted;
  };

  VoiceChatEngine.prototype.getMode = function () {
    return this._mode;
  };

  VoiceChatEngine.prototype.isTransmitting = function () {
    if (!this._enabled || this._muted) return false;
    return this._mode === 'open' || this._pttActive;
  };

  VoiceChatEngine.prototype.getLocalStream = function () {
    return this._localStream;
  };

  VoiceChatEngine.prototype.getLocalLevel = function () {
    return this._localLevel;
  };

  VoiceChatEngine.prototype.isLocalSpeaking = function () {
    return this._localSpeaking;
  };

  VoiceChatEngine.prototype.getSpeakingPeers = function () {
    var out = [];
    this._peers.forEach(function (entry) {
      if (entry.speaking) {
        out.push(entry.peerId);
      }
    });
    return out;
  };

  VoiceChatEngine.prototype.isPeerSpeaking = function (peerId) {
    if (!peerId) return false;
    var entry = this._peers.get(String(peerId));
    return entry ? !!entry.speaking : false;
  };

  VoiceChatEngine.prototype.getPeerLevel = function (peerId) {
    if (!peerId) return 0;
    var entry = this._peers.get(String(peerId));
    return entry ? entry.level : 0;
  };

  VoiceChatEngine.prototype.getPeerState = function (peerId) {
    if (!peerId) return null;
    var id = String(peerId);
    var entry = this._peers.get(id);
    if (!entry) return null;
    var pref = this._getPeerPref(id);
    return {
      peerId: id,
      speaking: !!entry.speaking,
      level: entry.level,
      muted: !!pref.muted,
      volume: pref.volume,
      distance: entry.distance,
      inRange: !!entry.inRange,
      sameDimension: !!entry.sameDimension
    };
  };

  VoiceChatEngine.prototype.getState = function () {
    var peers = [];
    var self = this;
    this._peers.forEach(function (entry) {
      var pref = self._getPeerPref(entry.peerId);
      peers.push({
        peerId: entry.peerId,
        speaking: !!entry.speaking,
        level: entry.level,
        muted: !!pref.muted,
        volume: pref.volume,
        distance: entry.distance,
        inRange: !!entry.inRange,
        sameDimension: !!entry.sameDimension
      });
    });

    return {
      supported: this.isSupported(),
      micSupported: this._isMicSupported(),
      audioContextSupported: this._isAudioContextSupported(),
      enabled: this._enabled,
      muted: this._muted,
      mode: this._mode,
      pttActive: this._pttActive,
      transmitting: this.isTransmitting(),
      masterVolume: this._masterVolume,
      maxDistance: this._maxDistance,
      refDistance: this._refDistance,
      rolloffFactor: this._rolloffFactor,
      noiseGateThreshold: this._noiseGateThreshold,
      localSpeaking: this._localSpeaking,
      localLevel: this._localLevel,
      status: this._status,
      error: this._error,
      peers: peers
    };
  };

  VoiceChatEngine.prototype.onStateChange = function (fn) {
    if (typeof fn !== 'function') {
      return function () {};
    }
    if (this._stateListeners.indexOf(fn) === -1) {
      this._stateListeners.push(fn);
    }
    var listeners = this._stateListeners;
    return function unsubscribe() {
      var idx = listeners.indexOf(fn);
      if (idx !== -1) listeners.splice(idx, 1);
    };
  };

  // ---------------------------------------------------------------------------
  // Public Facade
  // ---------------------------------------------------------------------------

  function createFacade(engine) {
    return {
      DEFAULT_MAX_DISTANCE: DEFAULT_MAX_DISTANCE,
      DEFAULT_REF_DISTANCE: DEFAULT_REF_DISTANCE,
      DEFAULT_ROLLOFF_FACTOR: DEFAULT_ROLLOFF_FACTOR,
      DEFAULT_NOISE_GATE: DEFAULT_NOISE_GATE,

      init: function (options) { return engine.init(options); },
      enable: function (opts) { return engine.enable(opts); },
      disable: function () { return engine.disable(); },
      destroy: function () { return engine.destroy(); },

      setMuted: function (muted) { return engine.setMuted(muted); },
      toggleMute: function () { return engine.toggleMute(); },
      setMode: function (mode) { return engine.setMode(mode); },
      setPushToTalkActive: function (active) { return engine.setPushToTalkActive(active); },

      setMasterVolume: function (volume) { return engine.setMasterVolume(volume); },
      setMaxDistance: function (blocks) { return engine.setMaxDistance(blocks); },
      setRefDistance: function (blocks) { return engine.setRefDistance(blocks); },
      setRolloffFactor: function (factor) { return engine.setRolloffFactor(factor); },
      setNoiseGateThreshold: function (threshold) { return engine.setNoiseGateThreshold(threshold); },

      setPeerMuted: function (peerId, muted) { return engine.setPeerMuted(peerId, muted); },
      setPeerVolume: function (peerId, volume) { return engine.setPeerVolume(peerId, volume); },
      isPeerMuted: function (peerId) { return engine.isPeerMuted(peerId); },
      getPeerVolume: function (peerId) { return engine.getPeerVolume(peerId); },

      attachRemoteStream: function (peerId, mediaStream) { return engine.attachRemoteStream(peerId, mediaStream); },
      detachRemoteStream: function (peerId) { return engine.detachRemoteStream(peerId); },

      updateSpatial: function (listenerPos, listenerYaw, listenerPitch, peersMap, listenerDimOverride) {
        return engine.updateSpatial(listenerPos, listenerYaw, listenerPitch, peersMap, listenerDimOverride);
      },

      getSpeakingPeers: function () { return engine.getSpeakingPeers(); },
      getLocalLevel: function () { return engine.getLocalLevel(); },
      isLocalSpeaking: function () { return engine.isLocalSpeaking(); },
      isPeerSpeaking: function (peerId) { return engine.isPeerSpeaking(peerId); },
      getPeerLevel: function (peerId) { return engine.getPeerLevel(peerId); },
      getPeerState: function (peerId) { return engine.getPeerState(peerId); },

      isSupported: function () { return engine.isSupported(); },
      isEnabled: function () { return engine.isEnabled(); },
      isMuted: function () { return engine.isMuted(); },
      isTransmitting: function () { return engine.isTransmitting(); },
      getMode: function () { return engine.getMode(); },
      getLocalStream: function () { return engine.getLocalStream(); },

      getState: function () { return engine.getState(); },
      onStateChange: function (fn) { return engine.onStateChange(fn); },

      computeListenerOrientation: computeListenerOrientation
    };
  }

  var defaultFacade = createFacade(new VoiceChatEngine());
  defaultFacade.createInstance = function (options) {
    return createFacade(new VoiceChatEngine(options));
  };

  MC.Voice = defaultFacade;
})((function () {
  var root = typeof globalThis !== 'undefined'
    ? globalThis
    : (typeof window !== 'undefined' ? window : {});
  root.MC = root.MC || {};
  if (typeof window !== 'undefined' && window !== root) {
    window.MC = root.MC;
  }
  return root.MC;
})());
