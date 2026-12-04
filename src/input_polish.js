(function (MC) {
  'use strict';

  var DEFAULTS = {
    BASE_MOUSE_SENS: 0.0022,
    KEYBOARD_YAW_SPEED: 2.2,      // rad/sec horizontal keyboard look
    KEYBOARD_PITCH_SPEED: 1.65,   // rad/sec vertical keyboard look
    KEYBOARD_LOOK_SPEED: 1.0,     // user multiplier for keyboard look
    MAX_CLAMP_DELTA: 300,         // px per event (preserves fast trackpad swipes)
    SPIKE_REJECT_PX: 500,         // discard impossible OS pointer-lock warp jumps
    LOCK_SETTLE_MS: 60,           // post-lock warp settle window (ms)
    LOCK_SETTLE_MAX_PX: 150,      // max accepted delta during post-lock settle window
    POINTER_DEDUP_MS: 16          // ignore paired mousemove right after pointermove
  };

  var ARROW_CODES = {
    ArrowLeft: true,
    ArrowRight: true,
    ArrowUp: true,
    ArrowDown: true
  };

  var WASD_CODES = {
    KeyW: true,
    KeyA: true,
    KeyS: true,
    KeyD: true
  };

  var PREFS_STORAGE_KEY = 'openvoxel_input_polish_v1';

  function clamp(v, lo, hi) {
    return v < lo ? lo : (v > hi ? hi : v);
  }

  function isFiniteNum(v) {
    return typeof v === 'number' && isFinite(v);
  }

  function nowMs() {
    if (typeof performance !== 'undefined' && typeof performance.now === 'function') {
      return performance.now();
    }
    return Date.now();
  }

  function getDoc(opts) {
    if (opts && opts.document) return opts.document;
    return typeof document !== 'undefined' ? document : null;
  }

  function getWin(opts) {
    if (opts && opts.window) return opts.window;
    return typeof window !== 'undefined' ? window : null;
  }

  function loadSavedPrefs() {
    try {
      if (typeof localStorage !== 'undefined' && localStorage.getItem) {
        var raw = localStorage.getItem(PREFS_STORAGE_KEY);
        if (raw) {
          var parsed = JSON.parse(raw);
          if (parsed && typeof parsed === 'object') return parsed;
        }
      }
    } catch (_) {}
    return null;
  }

  function savePrefs(prefs) {
    try {
      if (typeof localStorage !== 'undefined' && localStorage.setItem) {
        localStorage.setItem(PREFS_STORAGE_KEY, JSON.stringify(prefs));
      }
    } catch (_) {}
  }

  function resolveSensitivity(settings) {
    var rawSens = (settings && isFiniteNum(settings.sensitivity))
      ? settings.sensitivity
      : DEFAULTS.BASE_MOUSE_SENS;
    return rawSens > 0.05 ? (DEFAULTS.BASE_MOUSE_SENS * rawSens) : rawSens;
  }

  function isTypingInField(doc) {
    if (!doc || !doc.activeElement) return false;
    var el = doc.activeElement;
    var tag = el.tagName ? String(el.tagName).toUpperCase() : '';
    if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return true;
    if (el.isContentEditable) return true;
    return false;
  }

  function isGameInteractive(game) {
    if (!game || !game.ui) return false;
    if (game.ui.screen !== 'playing') return false;
    if (typeof game.ui.isV4ModalOpen === 'function' && game.ui.isV4ModalOpen()) return false;
    if (MC.WorldMap && typeof MC.WorldMap.isOpen === 'function' && MC.WorldMap.isOpen()) return false;
    if (MC.Packs && typeof MC.Packs.isModalOpen === 'function' && MC.Packs.isModalOpen()) return false;
    if (MC.Advancements && typeof MC.Advancements.isOpen === 'function' && MC.Advancements.isOpen()) return false;
    if (MC.Realms && typeof MC.Realms.isModalOpen === 'function' && MC.Realms.isModalOpen()) return false;
    if (MC.Replays && typeof MC.Replays.isBrowserOpen === 'function' && MC.Replays.isBrowserOpen()) return false;
    if (MC.Presence && typeof MC.Presence.isInviteModalOpen === 'function' && MC.Presence.isInviteModalOpen()) return false;
    if (MC.Snapshots && typeof MC.Snapshots.isOpen === 'function' && MC.Snapshots.isOpen()) return false;
    return true;
  }

  // =========================================================================
  // 1. Sub-pixel / Fractional Trackpad Accumulator
  // =========================================================================
  function createSubpixelAccumulator() {
    var accumX = 0;
    var accumY = 0;
    return {
      add: function (dx, dy) {
        if (isFiniteNum(dx)) accumX += dx;
        if (isFiniteNum(dy)) accumY += dy;
      },
      peek: function () {
        return { dx: accumX, dy: accumY };
      },
      flush: function () {
        var out = { dx: accumX, dy: accumY };
        accumX = 0;
        accumY = 0;
        return out;
      },
      reset: function () {
        accumX = 0;
        accumY = 0;
      }
    };
  }

  // =========================================================================
  // 2. Spike Filtering (discards OS pointer-lock warp glitches, keeps swipes)
  // =========================================================================
  function filterLookSpike(dx, dy, ctx) {
    var x = isFiniteNum(dx) ? dx : 0;
    var y = isFiniteNum(dy) ? dy : 0;
    var cfg = ctx || {};
    var spikeReject = isFiniteNum(cfg.spikeRejectPx) ? cfg.spikeRejectPx : DEFAULTS.SPIKE_REJECT_PX;
    var maxClamp = isFiniteNum(cfg.maxClampDelta) ? cfg.maxClampDelta : DEFAULTS.MAX_CLAMP_DELTA;
    var settleMs = isFiniteNum(cfg.lockSettleMs) ? cfg.lockSettleMs : DEFAULTS.LOCK_SETTLE_MS;
    var settleMax = isFiniteNum(cfg.lockSettleMaxPx) ? cfg.lockSettleMaxPx : DEFAULTS.LOCK_SETTLE_MAX_PX;

    if (isFiniteNum(cfg.lockAcquiredMs) && isFiniteNum(cfg.now)) {
      var elapsed = cfg.now - cfg.lockAcquiredMs;
      if (elapsed >= 0 && elapsed < settleMs) {
        if (Math.abs(x) > settleMax || Math.abs(y) > settleMax) {
          return { dx: 0, dy: 0, rejected: true, reason: 'lock_settle_spike' };
        }
      }
    }

    if (Math.abs(x) > spikeReject || Math.abs(y) > spikeReject) {
      return { dx: 0, dy: 0, rejected: true, reason: 'warp_spike' };
    }

    return {
      dx: clamp(x, -maxClamp, maxClamp),
      dy: clamp(y, -maxClamp, maxClamp),
      rejected: false,
      reason: null
    };
  }

  // =========================================================================
  // 3. Pointer / Coalesced / Drag-Fallback Delta Extraction
  // =========================================================================
  function extractPointerDeltas(e, state, filterCtx) {
    if (!e) return { dx: 0, dy: 0, samples: 0, rejected: 0 };
    var locked = !!(state && state.pointerLocked);
    var dragLooking = !!(state && state.dragLooking);
    if (!locked && !dragLooking) {
      return { dx: 0, dy: 0, samples: 0, rejected: 0 };
    }

    var coalesced = null;
    if (typeof e.getCoalescedEvents === 'function') {
      try {
        var list = e.getCoalescedEvents();
        if (list && list.length > 0) coalesced = list;
      } catch (_) {}
    }

    var totalDx = 0;
    var totalDy = 0;
    var samples = 0;
    var rejected = 0;

    if (locked) {
      var events = coalesced || [e];
      var nonZeroCoalesced = false;

      for (var i = 0; i < events.length; i++) {
        var ev = events[i];
        if (!ev) continue;
        var rx = isFiniteNum(ev.movementX) ? ev.movementX : 0;
        var ry = isFiniteNum(ev.movementY) ? ev.movementY : 0;
        if (rx !== 0 || ry !== 0) nonZeroCoalesced = true;
        var f = filterLookSpike(rx, ry, filterCtx);
        if (f.rejected) {
          rejected++;
        } else {
          totalDx += f.dx;
          totalDy += f.dy;
          samples++;
        }
      }

      // Chromium/OS quirk: getCoalescedEvents() can return events with movementX/Y === 0
      // while the parent pointermove event carries the real movementX/Y.
      if (coalesced && !nonZeroCoalesced && (isFiniteNum(e.movementX) || isFiniteNum(e.movementY))) {
        var px = isFiniteNum(e.movementX) ? e.movementX : 0;
        var py = isFiniteNum(e.movementY) ? e.movementY : 0;
        if (px !== 0 || py !== 0) {
          var pf = filterLookSpike(px, py, filterCtx);
          if (pf.rejected) {
            rejected++;
          } else {
            totalDx = pf.dx;
            totalDy = pf.dy;
            samples = 1;
          }
        }
      }

      return { dx: totalDx, dy: totalDy, samples: samples, rejected: rejected };
    }

    // Unlocked drag-look fallback: prefer clientX/clientY deltas since movementX/Y is often 0 unlocked
    var dragEvents = coalesced || [e];
    for (var d = 0; d < dragEvents.length; d++) {
      var dev = dragEvents[d];
      if (!dev) continue;
      var ddx = 0;
      var ddy = 0;
      if (isFiniteNum(dev.clientX) && isFiniteNum(dev.clientY)) {
        if (isFiniteNum(state.lastClientX) && isFiniteNum(state.lastClientY)) {
          ddx = dev.clientX - state.lastClientX;
          ddy = dev.clientY - state.lastClientY;
        }
        state.lastClientX = dev.clientX;
        state.lastClientY = dev.clientY;
      } else {
        ddx = isFiniteNum(dev.movementX) ? dev.movementX : 0;
        ddy = isFiniteNum(dev.movementY) ? dev.movementY : 0;
      }

      var df = filterLookSpike(ddx, ddy, filterCtx);
      if (df.rejected) {
        rejected++;
      } else {
        totalDx += df.dx;
        totalDy += df.dy;
        samples++;
      }
    }

    return { dx: totalDx, dy: totalDy, samples: samples, rejected: rejected };
  }

  // =========================================================================
  // 4. Smooth Keyboard Camera Look (Arrow Keys)
  // =========================================================================
  function computeKeyboardLook(arrowKeys, dt, config) {
    if (!arrowKeys || !isFiniteNum(dt) || dt <= 0) {
      return { lookDx: 0, lookDy: 0 };
    }
    var cfg = config || {};
    if (cfg.keyboardLookEnabled === false) {
      return { lookDx: 0, lookDy: 0 };
    }
    var yawSpd = isFiniteNum(cfg.keyboardYawSpeed) ? cfg.keyboardYawSpeed : DEFAULTS.KEYBOARD_YAW_SPEED;
    var pitchSpd = isFiniteNum(cfg.keyboardPitchSpeed) ? cfg.keyboardPitchSpeed : DEFAULTS.KEYBOARD_PITCH_SPEED;
    var scale = isFiniteNum(cfg.keyboardLookSpeed) ? clamp(cfg.keyboardLookSpeed, 0.1, 4.0) : DEFAULTS.KEYBOARD_LOOK_SPEED;

    var yawDir = (arrowKeys.ArrowRight ? 1 : 0) - (arrowKeys.ArrowLeft ? 1 : 0);
    var pitchDir = (arrowKeys.ArrowUp ? 1 : 0) - (arrowKeys.ArrowDown ? 1 : 0);

    return {
      lookDx: yawDir * yawSpd * scale * dt,
      lookDy: pitchDir * pitchSpd * scale * dt
    };
  }

  // =========================================================================
  // 5. Resilient Pointer Lock Acquisition (`unadjustedMovement` + fallback)
  // =========================================================================
  function isSecurityRejection(err) {
    if (!err) return false;
    var name = err.name ? String(err.name) : '';
    return name === 'SecurityError';
  }

  function requestPointerLockSafe(canvas, options) {
    var opts = options || {};
    var doc = getDoc(opts);
    var capability = opts.capability || { unadjustedSupported: true };

    if (!canvas || typeof canvas.requestPointerLock !== 'function') {
      return Promise.resolve({
        ok: false,
        unadjusted: false,
        fallback: false,
        reason: 'unavailable'
      });
    }

    if (doc && doc.pointerLockElement === canvas) {
      return Promise.resolve({
        ok: true,
        alreadyLocked: true,
        unadjusted: !!capability.lastUsedUnadjusted,
        fallback: false
      });
    }

    function invokePlain(wasFallback, origErr) {
      try {
        var plainRes = canvas.requestPointerLock();
        if (plainRes && typeof plainRes.then === 'function') {
          return plainRes.then(function () {
            capability.lastUsedUnadjusted = false;
            return { ok: true, unadjusted: false, fallback: !!wasFallback };
          }, function (err2) {
            return {
              ok: false,
              unadjusted: false,
              fallback: !!wasFallback,
              error: err2 || origErr,
              reason: isSecurityRejection(err2) ? 'security' : 'rejected'
            };
          });
        }
        capability.lastUsedUnadjusted = false;
        return Promise.resolve({ ok: true, unadjusted: false, fallback: !!wasFallback });
      } catch (syncErr2) {
        return Promise.resolve({
          ok: false,
          unadjusted: false,
          fallback: !!wasFallback,
          error: syncErr2 || origErr,
          reason: 'throw'
        });
      }
    }

    var shouldTryUnadjusted = opts.preferUnadjusted !== false && capability.unadjustedSupported !== false;
    if (!shouldTryUnadjusted) {
      return invokePlain(false, null);
    }

    try {
      capability.lastUnadjustedAttemptMs = nowMs();
      var res = canvas.requestPointerLock({ unadjustedMovement: true });
      if (res && typeof res.then === 'function') {
        return res.then(function () {
          capability.lastUsedUnadjusted = true;
          return { ok: true, unadjusted: true, fallback: false };
        }, function (err) {
          if (isSecurityRejection(err)) {
            return {
              ok: false,
              unadjusted: false,
              fallback: false,
              error: err,
              reason: 'security'
            };
          }
          // NotSupportedError / TypeError / driver failure: remember & immediately fall back
          capability.unadjustedSupported = false;
          return invokePlain(true, err);
        });
      }
      capability.lastUsedUnadjusted = true;
      return Promise.resolve({ ok: true, unadjusted: true, fallback: false });
    } catch (syncErr) {
      capability.unadjustedSupported = false;
      return invokePlain(true, syncErr);
    }
  }

  // =========================================================================
  // 6. Controls / Options UI Laptop Trackpad Tip + Arrow-Look Toggle
  // =========================================================================
  var TRACKPAD_TIP_TEXT =
    'If your laptop blocks the trackpad while holding W/A/S/D, that is OS palm rejection. ' +
    'Set Windows Touchpad Sensitivity to "Most sensitive" (or turn off "Disable touchpad while typing"), ' +
    'use a mouse, or use Arrow Keys to look smoothly while strafing.';

  function injectControlsHelp(doc, controller) {
    var d = doc || (typeof document !== 'undefined' ? document : null);
    if (!d || typeof d.getElementById !== 'function' || typeof d.createElement !== 'function') {
      return false;
    }

    var injected = false;

    // 1. Controls screen: add "Look (Keyboard) | Arrow Keys" + Laptop Trackpad Tip card
    var controlsRoot = d.getElementById('pause-controls');
    var controlsList = controlsRoot && typeof controlsRoot.querySelector === 'function'
      ? controlsRoot.querySelector('.controls-list')
      : null;

    if (controlsList) {
      if (!d.getElementById('ov-ctrl-arrow-look')) {
        var row = d.createElement('div');
        row.id = 'ov-ctrl-arrow-look';
        row.className = 'ctrl-pair';
        row.innerHTML = '<span>Look (Keyboard)</span><span class="kbd">Arrow Keys</span>';
        if (controlsList.children && controlsList.children.length > 1) {
          controlsList.insertBefore(row, controlsList.children[1]);
        } else {
          controlsList.appendChild(row);
        }
        injected = true;
      }

      if (!d.getElementById('ov-trackpad-tip-controls')) {
        var tip = d.createElement('div');
        tip.id = 'ov-trackpad-tip-controls';
        tip.style.gridColumn = '1 / -1';
        tip.style.marginTop = '10px';
        tip.style.padding = '10px 12px';
        tip.style.background = 'rgba(0, 0, 0, 0.52)';
        tip.style.border = '2px solid #555555';
        tip.style.color = '#e0e0e0';
        tip.style.fontSize = '13px';
        tip.style.lineHeight = '1.45';
        tip.style.textShadow = '2px 2px 0 #1f1f1f';
        tip.innerHTML =
          '<div style="color:#ffffa0;margin-bottom:4px;">Laptop Trackpad Tip</div>' +
          '<div>' + TRACKPAD_TIP_TEXT + '</div>';
        controlsList.appendChild(tip);
        injected = true;
      }
    }

    // 2. Options screen: add Arrow Keys mode toggle button + concise Laptop Trackpad Tip
    var settingsRoot = d.getElementById('pause-settings');
    var optionsGrid = settingsRoot && typeof settingsRoot.querySelector === 'function'
      ? settingsRoot.querySelector('.options-grid')
      : null;

    if (optionsGrid) {
      var btn = d.getElementById('btn-toggle-arrow-look');
      if (!btn) {
        btn = d.createElement('button');
        btn.id = 'btn-toggle-arrow-look';
        btn.type = 'button';
        btn.className = 'mc-btn';
        optionsGrid.appendChild(btn);
        injected = true;
      }

      var syncBtnLabel = function () {
        var on = controller ? controller.isKeyboardLookEnabled() : true;
        btn.textContent = on ? 'Arrow Keys: Look' : 'Arrow Keys: Move';
      };
      syncBtnLabel();

      if (controller && !btn._ovInputPolishBound && typeof btn.addEventListener === 'function') {
        btn._ovInputPolishBound = true;
        btn.addEventListener('click', function () {
          if (controller.game && controller.game.ui && typeof controller.game.ui._playClick === 'function') {
            controller.game.ui._playClick();
          }
          controller.setKeyboardLookEnabled(!controller.isKeyboardLookEnabled());
          syncBtnLabel();
          if (controller.game && controller.game.ui && typeof controller.game.ui.showToast === 'function') {
            controller.game.ui.showToast(
              controller.isKeyboardLookEnabled()
                ? 'Arrow Keys: Smooth Camera Look'
                : 'Arrow Keys: Movement (Classic)'
            );
          }
        });
      }

      if (!d.getElementById('ov-trackpad-tip-options')) {
        var optTip = d.createElement('div');
        optTip.id = 'ov-trackpad-tip-options';
        optTip.style.gridColumn = '1 / -1';
        optTip.style.marginTop = '4px';
        optTip.style.padding = '8px 10px';
        optTip.style.background = 'rgba(0, 0, 0, 0.48)';
        optTip.style.border = '2px solid #555555';
        optTip.style.color = '#d8d8d8';
        optTip.style.fontSize = '12px';
        optTip.style.lineHeight = '1.4';
        optTip.style.textShadow = '2px 2px 0 #1f1f1f';
        optTip.innerHTML =
          '<span style="color:#ffffa0;">Laptop Trackpad Tip:</span> ' + TRACKPAD_TIP_TEXT;
        optionsGrid.appendChild(optTip);
        injected = true;
      }
    }

    return injected;
  }

  // =========================================================================
  // 7. Full Game Integration: MC.InputPolish.install(game, options)
  // =========================================================================
  function install(game, options) {
    if (!game) return null;
    if (game._inputPolish && game._inputPolish.installed) {
      return game._inputPolish;
    }

    var opts = options || {};
    var win = getWin(opts);
    var doc = getDoc(opts);
    var saved = opts.ignoreSavedPrefs ? null : loadSavedPrefs();

    var config = {
      preferUnadjusted: opts.preferUnadjusted !== undefined ? !!opts.preferUnadjusted : true,
      keyboardLookEnabled: opts.keyboardLookEnabled !== undefined
        ? !!opts.keyboardLookEnabled
        : (saved && typeof saved.keyboardLookEnabled === 'boolean' ? saved.keyboardLookEnabled : true),
      keyboardYawSpeed: isFiniteNum(opts.keyboardYawSpeed) ? opts.keyboardYawSpeed : DEFAULTS.KEYBOARD_YAW_SPEED,
      keyboardPitchSpeed: isFiniteNum(opts.keyboardPitchSpeed) ? opts.keyboardPitchSpeed : DEFAULTS.KEYBOARD_PITCH_SPEED,
      keyboardLookSpeed: isFiniteNum(opts.keyboardLookSpeed) ? opts.keyboardLookSpeed : DEFAULTS.KEYBOARD_LOOK_SPEED,
      unlockedDragLook: opts.unlockedDragLook !== undefined ? !!opts.unlockedDragLook : true,
      maxClampDelta: isFiniteNum(opts.maxClampDelta) ? opts.maxClampDelta : DEFAULTS.MAX_CLAMP_DELTA,
      spikeRejectPx: isFiniteNum(opts.spikeRejectPx) ? opts.spikeRejectPx : DEFAULTS.SPIKE_REJECT_PX,
      lockSettleMs: isFiniteNum(opts.lockSettleMs) ? opts.lockSettleMs : DEFAULTS.LOCK_SETTLE_MS,
      lockSettleMaxPx: isFiniteNum(opts.lockSettleMaxPx) ? opts.lockSettleMaxPx : DEFAULTS.LOCK_SETTLE_MAX_PX
    };

    var capability = {
      unadjustedSupported: true,
      lastUsedUnadjusted: false,
      lastUnadjustedAttemptMs: -1,
      errorFallbackTried: false
    };

    var lookAccum = createSubpixelAccumulator();

    var state = {
      pointerLocked: !!game.pointerLocked,
      dragLooking: false,
      dragPointerId: null,
      lastClientX: null,
      lastClientY: null,
      lockAcquiredMs: -10000,
      lastPointerMoveMs: -10000,
      hasPointerLookThisTick: false,
      arrowKeys: Object.create(null),
      stats: {
        pointerEvents: 0,
        mouseFallbackEvents: 0,
        coalescedSamples: 0,
        spikesRejected: 0,
        unadjustedFallbacks: 0,
        dragLookEvents: 0
      }
    };

    // Ensure touch/trackpad pan gestures don't hijack the WebGL canvas
    if (game.canvas && game.canvas.style) {
      game.canvas.style.touchAction = 'none';
    }

    function resetTransientInput() {
      lookAccum.reset();
      state.dragLooking = false;
      state.dragPointerId = null;
      state.lastClientX = null;
      state.lastClientY = null;
      state.hasPointerLookThisTick = false;
      state.arrowKeys = Object.create(null);
      game._dragLooking = false;
    }

    function getFilterCtx() {
      return {
        now: nowMs(),
        lockAcquiredMs: state.lockAcquiredMs,
        maxClampDelta: config.maxClampDelta,
        spikeRejectPx: config.spikeRejectPx,
        lockSettleMs: config.lockSettleMs,
        lockSettleMaxPx: config.lockSettleMaxPx
      };
    }

    function applyPointerEvent(e, isPointerMove) {
      if (!isGameInteractive(game)) return;
      state.pointerLocked = !!game.pointerLocked;

      if (!state.pointerLocked && !state.dragLooking) return;
      if (state.dragLooking && isPointerMove && state.dragPointerId !== null && e.pointerId !== undefined && e.pointerId !== state.dragPointerId) {
        return;
      }

      var t = nowMs();
      if (isPointerMove) {
        state.lastPointerMoveMs = t;
        state.stats.pointerEvents++;
      } else {
        // Avoid double-counting when browser fires pointermove followed by mousemove
        if (t - state.lastPointerMoveMs < DEFAULTS.POINTER_DEDUP_MS) {
          return;
        }
        state.stats.mouseFallbackEvents++;
      }

      var extracted = extractPointerDeltas(e, state, getFilterCtx());
      state.stats.coalescedSamples += extracted.samples;
      state.stats.spikesRejected += extracted.rejected;
      if (!state.pointerLocked && state.dragLooking && extracted.samples > 0) {
        state.stats.dragLookEvents++;
      }

      if (extracted.dx !== 0 || extracted.dy !== 0) {
        lookAccum.add(extracted.dx, extracted.dy);
        state.hasPointerLookThisTick = true;
      } else if (extracted.rejected > 0) {
        // Ensure a rejected warp spike also overrides main.js's unclamped/250px-clamped mousemove value
        state.hasPointerLookThisTick = true;
      }
    }

    // Wrap Game.prototype._requestPointerLockSafe with resilient unadjustedMovement fallback
    var origRequestPointerLockSafe = typeof game._requestPointerLockSafe === 'function'
      ? game._requestPointerLockSafe
      : null;

    game._requestPointerLockSafe = function () {
      if (typeof this._clearIntentionalUnlockTimer === 'function') {
        this._clearIntentionalUnlockTimer();
      }
      this._intentionalUnlock = false;

      if (!this.canvas || typeof this.canvas.requestPointerLock !== 'function') {
        return Promise.resolve({ ok: false, unadjusted: false, fallback: false, reason: 'unavailable' });
      }
      if (doc && doc.pointerLockElement === this.canvas) {
        this.pointerLocked = true;
        state.pointerLocked = true;
        return Promise.resolve({ ok: true, alreadyLocked: true, unadjusted: capability.lastUsedUnadjusted, fallback: false });
      }

      capability.errorFallbackTried = false;
      var selfGame = this;
      return requestPointerLockSafe(this.canvas, {
        document: doc,
        preferUnadjusted: config.preferUnadjusted,
        capability: capability
      }).then(function (res) {
        if (res && res.fallback) {
          state.stats.unadjustedFallbacks++;
        }
        if (res && res.ok && doc && doc.pointerLockElement === selfGame.canvas) {
          selfGame.pointerLocked = true;
          state.pointerLocked = true;
        }
        return res;
      });
    };

    // Wrap _clearInputs so transient accumulators & arrow keys always clear cleanly on unlock/blur/pause
    var origClearInputs = typeof game._clearInputs === 'function' ? game._clearInputs : null;
    game._clearInputs = function () {
      resetTransientInput();
      if (origClearInputs) {
        return origClearInputs.apply(this, arguments);
      }
      this.keys = Object.create(null);
      if (this.mouseButtons) {
        this.mouseButtons.left = false;
        this.mouseButtons.right = false;
      }
      this._pendingAttackPress = false;
      this._pendingUsePress = false;
      this._pendingLookDx = 0;
      this._pendingLookDy = 0;
      this._dragLooking = false;
    };

    // Wrap _tickGameplay to inject sub-pixel coalesced pointer look + smooth Arrow-key look
    // while keeping WASD strafing 100% independent and preventing double-counting.
    var origTickGameplay = typeof game._tickGameplay === 'function' ? game._tickGameplay : null;
    game._tickGameplay = function (dt, settings) {
      var interactive = isGameInteractive(this);
      var curSettings = settings || (typeof this._getSettings === 'function' ? this._getSettings() : null);

      if (interactive) {
        var sens = resolveSensitivity(curSettings);
        var flushed = lookAccum.flush();
        var ptrDx = flushed.dx * sens;
        var ptrDy = -flushed.dy * sens;

        var kb = computeKeyboardLook(state.arrowKeys, dt, config);

        // When Arrow Keys are in Camera Look mode, strip Arrow* from game.keys so main.js
        // doesn't also move/strafe the player on arrows, while preserving W/A/S/D untouched.
        if (config.keyboardLookEnabled && this.keys) {
          delete this.keys.ArrowLeft;
          delete this.keys.ArrowRight;
          delete this.keys.ArrowUp;
          delete this.keys.ArrowDown;
        }

        if (state.hasPointerLookThisTick) {
          this._pendingLookDx = ptrDx + kb.lookDx;
          this._pendingLookDy = ptrDy + kb.lookDy;
          state.hasPointerLookThisTick = false;
        } else {
          this._pendingLookDx = (this._pendingLookDx || 0) + ptrDx + kb.lookDx;
          this._pendingLookDy = (this._pendingLookDy || 0) + ptrDy + kb.lookDy;
        }
      } else {
        lookAccum.reset();
        state.hasPointerLookThisTick = false;
      }

      if (origTickGameplay) {
        return origTickGameplay.call(this, dt, settings);
      }
    };

    // DOM Listeners (all tracked for clean uninstall)
    var boundListeners = [];
    function listen(target, type, fn, captureOrOpts) {
      if (!target || typeof target.addEventListener !== 'function') return;
      target.addEventListener(type, fn, captureOrOpts);
      boundListeners.push({ target: target, type: type, fn: fn, opts: captureOrOpts });
    }

    // Pointer lock state synchronization + warp-spike settle timer + pointerlockerror fallback
    listen(doc, 'pointerlockchange', function () {
      var locked = !!(doc && doc.pointerLockElement === game.canvas);
      state.pointerLocked = locked;
      if (locked) {
        state.lockAcquiredMs = nowMs();
        state.dragLooking = false;
        state.dragPointerId = null;
        state.lastClientX = null;
        state.lastClientY = null;
        game._dragLooking = false;
      } else {
        resetTransientInput();
      }
    });

    listen(doc, 'pointerlockerror', function () {
      // Some browsers signal unsupported unadjustedMovement via pointerlockerror instead of Promise reject
      var sinceAttempt = nowMs() - capability.lastUnadjustedAttemptMs;
      if (capability.unadjustedSupported && !capability.errorFallbackTried && sinceAttempt >= 0 && sinceAttempt < 250) {
        capability.unadjustedSupported = false;
        capability.errorFallbackTried = true;
        state.stats.unadjustedFallbacks++;
        if (game.canvas && typeof game.canvas.requestPointerLock === 'function') {
          try {
            var retryRes = game.canvas.requestPointerLock();
            if (retryRes && typeof retryRes.catch === 'function') {
              retryRes.catch(function () {});
            }
          } catch (_) {}
        }
      }
    });

    // Unlocked drag-look start on canvas pointerdown/mousedown
    function onCanvasDown(e) {
      if (!config.unlockedDragLook) return;
      if (!isGameInteractive(game)) return;
      if (game.pointerLocked) return;
      var btn = typeof e.button === 'number' ? e.button : 0;
      if (btn !== 0 && btn !== 2) return;
      if (state.dragLooking && e && e.type === 'mousedown' && state.dragPointerId !== null) {
        return;
      }
      state.dragLooking = true;
      state.dragPointerId = e && e.pointerId !== undefined ? e.pointerId : null;
      state.lastClientX = e && isFiniteNum(e.clientX) ? e.clientX : null;
      state.lastClientY = e && isFiniteNum(e.clientY) ? e.clientY : null;
      game._dragLooking = true;
    }

    function onGlobalUp(e) {
      if (!state.dragLooking) return;
      if (state.dragPointerId !== null && e && e.pointerId !== undefined && e.pointerId !== state.dragPointerId) {
        return;
      }
      state.dragLooking = false;
      state.dragPointerId = null;
      state.lastClientX = null;
      state.lastClientY = null;
      game._dragLooking = false;
    }

    if (game.canvas) {
      listen(game.canvas, 'pointerdown', onCanvasDown);
      listen(game.canvas, 'mousedown', onCanvasDown);
    }

    listen(win, 'pointerup', onGlobalUp);
    listen(win, 'pointercancel', onGlobalUp);
    listen(win, 'mouseup', onGlobalUp);

    // High-frequency coalesced pointermove + legacy mousemove fallback
    listen(win, 'pointermove', function (e) {
      applyPointerEvent(e, true);
    });

    listen(win, 'mousemove', function (e) {
      applyPointerEvent(e, false);
    });

    // Keyboard: Arrow-key smooth camera look + prevent Ctrl/Alt+WASD browser shortcuts hijacking focus
    listen(win, 'keydown', function (e) {
      if (!e || !e.code) return;
      if (isTypingInField(doc)) return;
      if (!isGameInteractive(game)) return;

      var code = e.code;

      // Prevent Ctrl+A / Ctrl+S / Ctrl+D / Alt+WASD from opening browser dialogs & dropping focus while strafing
      if (WASD_CODES[code] && (e.ctrlKey || e.altKey)) {
        if (typeof e.preventDefault === 'function') e.preventDefault();
        return;
      }

      if (ARROW_CODES[code]) {
        if (typeof e.preventDefault === 'function') e.preventDefault();
        if (config.keyboardLookEnabled) {
          state.arrowKeys[code] = true;
          if (game.keys) delete game.keys[code];
        }
      }
    }, true);

    listen(win, 'keyup', function (e) {
      if (!e || !e.code) return;
      if (ARROW_CODES[e.code]) {
        delete state.arrowKeys[e.code];
      }
    }, true);

    listen(win, 'blur', function () {
      resetTransientInput();
    });

    var controller = {
      installed: true,
      game: game,
      config: config,
      capability: capability,
      state: state,
      isKeyboardLookEnabled: function () {
        return !!config.keyboardLookEnabled;
      },
      setKeyboardLookEnabled: function (enabled) {
        config.keyboardLookEnabled = !!enabled;
        if (!config.keyboardLookEnabled) {
          state.arrowKeys = Object.create(null);
        }
        savePrefs({
          keyboardLookEnabled: config.keyboardLookEnabled,
          keyboardLookSpeed: config.keyboardLookSpeed
        });
      },
      setKeyboardLookSpeed: function (speed) {
        if (isFiniteNum(speed)) {
          config.keyboardLookSpeed = clamp(speed, 0.1, 4.0);
          savePrefs({
            keyboardLookEnabled: config.keyboardLookEnabled,
            keyboardLookSpeed: config.keyboardLookSpeed
          });
        }
      },
      setUnlockedDragLook: function (enabled) {
        config.unlockedDragLook = !!enabled;
        if (!config.unlockedDragLook) {
          state.dragLooking = false;
          game._dragLooking = false;
        }
      },
      getStats: function () {
        return Object.assign({}, state.stats, {
          unadjustedSupported: capability.unadjustedSupported,
          keyboardLookEnabled: config.keyboardLookEnabled,
          keyboardLookSpeed: config.keyboardLookSpeed,
          dragLooking: state.dragLooking
        });
      },
      uninstall: function () {
        if (!controller.installed) return;
        for (var i = 0; i < boundListeners.length; i++) {
          var b = boundListeners[i];
          if (b.target && typeof b.target.removeEventListener === 'function') {
            b.target.removeEventListener(b.type, b.fn, b.opts);
          }
        }
        boundListeners.length = 0;
        if (origRequestPointerLockSafe) game._requestPointerLockSafe = origRequestPointerLockSafe;
        if (origClearInputs) game._clearInputs = origClearInputs;
        if (origTickGameplay) game._tickGameplay = origTickGameplay;
        resetTransientInput();
        controller.installed = false;
        delete game._inputPolish;
      }
    };

    game._inputPolish = controller;

    if (opts.injectUI !== false) {
      injectControlsHelp(doc, controller);
    }

    return controller;
  }

  function uninstall(game) {
    if (game && game._inputPolish && typeof game._inputPolish.uninstall === 'function') {
      game._inputPolish.uninstall();
      return true;
    }
    return false;
  }

  function getController(game) {
    return (game && game._inputPolish) ? game._inputPolish : null;
  }

  function isInstalled(game) {
    return !!(game && game._inputPolish && game._inputPolish.installed);
  }

  MC.InputPolish = {
    DEFAULTS: DEFAULTS,
    TRACKPAD_TIP_TEXT: TRACKPAD_TIP_TEXT,
    install: install,
    uninstall: uninstall,
    getController: getController,
    isInstalled: isInstalled,
    isGameInteractive: isGameInteractive,
    requestPointerLockSafe: requestPointerLockSafe,
    createSubpixelAccumulator: createSubpixelAccumulator,
    extractPointerDeltas: extractPointerDeltas,
    filterLookSpike: filterLookSpike,
    computeKeyboardLook: computeKeyboardLook,
    injectControlsHelp: injectControlsHelp,
    resolveSensitivity: resolveSensitivity
  };
})(typeof window !== 'undefined' ? (window.MC = window.MC || {}) : (globalThis.MC = globalThis.MC || {}));
