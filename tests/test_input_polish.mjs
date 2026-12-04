#!/usr/bin/env node
/**
 * OpenVoxel Input Polish Verification Suite
 *
 * Tests src/input_polish.js (MC.InputPolish):
 *   1. Simultaneous KeyA/KeyD strafe + mousemove / pointermove look (end-to-end with MC.Player)
 *   2. High-DPI / Precision Trackpad sub-pixel fractional deltas & getCoalescedEvents()
 *   3. Zero double-counting when both pointermove and legacy main.js mousemove fire
 *   4. Resilient requestPointerLock({ unadjustedMovement: true }) rejection & throw fallback
 *   5. Smooth Arrow-Key camera look while strafing with WASD + toggle + chat/input safety
 *   6. Unlocked drag-look fallback when pointer lock is unavailable or errors
 *   7. Spike clamping sanity (preserves fast trackpad swipes, rejects OS warp spikes)
 *   8. Zero regressions on pointerlockchange release, blur, Ctrl+A/D shortcut guard, UI tip injection, uninstall
 *
 * Usage: node tests/test_input_polish.mjs
 */

import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT = path.resolve(__dirname, '..');

const REGISTRY_PATH = path.join(ROOT, 'src', 'registry.js');
const PLAYER_PATH = path.join(ROOT, 'src', 'player.js');
const INPUT_POLISH_PATH = path.join(ROOT, 'src', 'input_polish.js');

// ===========================================================================
// Lightweight EventTarget + Mock DOM + Sandbox Loader
// ===========================================================================

class MockEventTarget {
  constructor() {
    this._listeners = new Map();
  }
  addEventListener(type, fn, opts) {
    if (!this._listeners.has(type)) this._listeners.set(type, []);
    this._listeners.get(type).push({ fn, capture: typeof opts === 'boolean' ? opts : !!(opts && opts.capture) });
  }
  removeEventListener(type, fn, opts) {
    const list = this._listeners.get(type);
    if (!list) return;
    const cap = typeof opts === 'boolean' ? opts : !!(opts && opts.capture);
    const idx = list.findIndex((entry) => entry.fn === fn && entry.capture === cap);
    if (idx >= 0) list.splice(idx, 1);
  }
  dispatch(type, evt = {}) {
    const list = (this._listeners.get(type) || []).slice();
    const eventObj = Object.assign(
      {
        type,
        defaultPrevented: false,
        preventDefault() { this.defaultPrevented = true; },
        stopPropagation() {},
      },
      evt
    );
    // Capture listeners first, then bubble listeners
    for (const entry of list) {
      if (entry.capture) entry.fn(eventObj);
    }
    for (const entry of list) {
      if (!entry.capture) entry.fn(eventObj);
    }
    return eventObj;
  }
  listenerCount(type) {
    return (this._listeners.get(type) || []).length;
  }
}

class MockElement extends MockEventTarget {
  constructor(tagName, id = '', className = '') {
    super();
    this.tagName = tagName.toUpperCase();
    this.id = id;
    this.className = className;
    this.style = {};
    this.children = [];
    this.innerHTML = '';
    this.textContent = '';
    this._byId = null;
  }
  appendChild(child) {
    this.children.push(child);
    if (this._byId && child.id) this._byId.set(child.id, child);
    return child;
  }
  insertBefore(child, ref) {
    const idx = this.children.indexOf(ref);
    if (idx >= 0) this.children.splice(idx, 0, child);
    else this.children.push(child);
    if (this._byId && child.id) this._byId.set(child.id, child);
    return child;
  }
  querySelector(sel) {
    if (sel.startsWith('.')) {
      const cls = sel.slice(1);
      for (const c of this.children) {
        if (String(c.className).split(/\s+/).includes(cls)) return c;
        const nested = c.querySelector(sel);
        if (nested) return nested;
      }
    }
    return null;
  }
}

function createMockDOM() {
  const byId = new Map();
  const win = new MockEventTarget();
  const doc = new MockEventTarget();
  doc.pointerLockElement = null;
  doc.activeElement = null;

  const canvas = new MockElement('canvas', 'glcanvas');
  canvas.requestPointerLock = () => {
    doc.pointerLockElement = canvas;
    return Promise.resolve();
  };
  byId.set('glcanvas', canvas);

  // Controls & Options DOM scaffolding matching src/shell.html
  const pauseControls = new MockElement('div', 'pause-controls');
  const controlsList = new MockElement('div', '', 'controls-list');
  controlsList._byId = byId;
  const moveRow = new MockElement('div', '', 'ctrl-pair');
  const jumpRow = new MockElement('div', '', 'ctrl-pair');
  controlsList.appendChild(moveRow);
  controlsList.appendChild(jumpRow);
  pauseControls.appendChild(controlsList);
  byId.set('pause-controls', pauseControls);

  const pauseSettings = new MockElement('div', 'pause-settings');
  const optionsGrid = new MockElement('div', '', 'options-grid');
  optionsGrid._byId = byId;
  pauseSettings.appendChild(optionsGrid);
  byId.set('pause-settings', pauseSettings);

  doc.getElementById = (id) => byId.get(id) || null;
  doc.createElement = (tag) => {
    const el = new MockElement(tag);
    el._byId = byId;
    return el;
  };
  doc.exitPointerLock = () => {
    doc.pointerLockElement = null;
    doc.dispatch('pointerlockchange');
  };

  return { win, doc, canvas, byId, controlsList, optionsGrid };
}

function loadSandbox(mockClock = { now: 1000 }) {
  const win = { MC: {} };
  const sandbox = {
    window: win,
    globalThis: win,
    console,
    Math,
    Date,
    Number,
    String,
    Array,
    Object,
    Promise,
    Error,
    TypeError,
    Float32Array,
    Uint8Array,
    Uint16Array,
    Int32Array,
    performance: { now: () => mockClock.now },
    setTimeout,
    clearTimeout,
  };
  sandbox.globalThis = sandbox;
  const ctx = vm.createContext(sandbox);

  vm.runInContext(fs.readFileSync(REGISTRY_PATH, 'utf8'), ctx, { filename: 'src/registry.js' });
  vm.runInContext(fs.readFileSync(PLAYER_PATH, 'utf8'), ctx, { filename: 'src/player.js' });
  vm.runInContext(fs.readFileSync(INPUT_POLISH_PATH, 'utf8'), ctx, { filename: 'src/input_polish.js' });

  return win.MC;
}

function createFlatWorld() {
  return {
    dimension: 'overworld',
    getBlock(x, y, z) {
      return y < 64 ? 1 : 0; // Solid grass floor at y <= 63, air at y >= 64
    },
    isSolid(x, y, z) {
      return y < 64;
    },
    isFluid() { return false; },
    getMeta() { return 0; },
    getPackedLight() { return 240; },
    getBiome() { return 2; },
    getSpawnPosition() { return [0.5, 64, 0.5]; },
  };
}

/**
 * Creates a realistic mock Game mirroring src/main.js's exact event handlers & _tickGameplay pipeline.
 */
function createMockGame(MC, dom, opts = {}) {
  const BASE_MOUSE_SENS = 0.0022;
  const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);
  const world = createFlatWorld();
  const player = new MC.Player({ x: 0.5, y: 64, z: 0.5, yaw: 0, pitch: 0, gameMode: 'survival' });

  const toasts = [];
  const game = {
    canvas: dom.canvas,
    world,
    player,
    ui: {
      screen: 'playing',
      isV4ModalOpen: () => false,
      showToast: (msg) => toasts.push(msg),
      _playClick: () => {},
    },
    settings: { sensitivity: BASE_MOUSE_SENS },
    pointerLocked: false,
    _intentionalUnlock: false,
    _dragLooking: false,
    keys: Object.create(null),
    mouseButtons: { left: false, right: false },
    _pendingAttackPress: false,
    _pendingUsePress: false,
    _pendingLookDx: 0,
    _pendingLookDy: 0,
    lastInputSnapshot: null,
    toasts,
    _getSettings() { return this.settings; },
    _clearIntentionalUnlockTimer() {},
    _requestPointerLockSafe() {
      if (this.canvas && this.canvas.requestPointerLock) this.canvas.requestPointerLock();
    },
    _clearInputs() {
      this.keys = Object.create(null);
      this.mouseButtons.left = false;
      this.mouseButtons.right = false;
      this._pendingAttackPress = false;
      this._pendingUsePress = false;
      this._pendingLookDx = 0;
      this._pendingLookDy = 0;
      this._dragLooking = false;
    },
    _tickGameplay(dt, settings) {
      const isInteractive = this.ui.screen === 'playing';
      const input = isInteractive ? {
        forward: !!(this.keys.KeyW || this.keys.ArrowUp),
        back: !!(this.keys.KeyS || this.keys.ArrowDown),
        left: !!(this.keys.KeyA || this.keys.ArrowLeft),
        right: !!(this.keys.KeyD || this.keys.ArrowRight),
        jump: !!this.keys.Space,
        crouch: !!(this.keys.ShiftLeft || this.keys.ShiftRight),
        sprint: !!(this.keys.ControlLeft || this.keys.ControlRight),
        attack: this.mouseButtons.left,
        attackJustPressed: this._pendingAttackPress,
        use: this.mouseButtons.right,
        useJustPressed: this._pendingUsePress,
        lookDx: this._pendingLookDx,
        lookDy: this._pendingLookDy,
      } : {
        forward: false, back: false, left: false, right: false,
        jump: false, crouch: false, sprint: false,
        attack: false, attackJustPressed: false,
        use: false, useJustPressed: false,
        lookDx: 0, lookDy: 0,
      };
      this.lastInputSnapshot = input;
      this._pendingAttackPress = false;
      this._pendingUsePress = false;
      this._pendingLookDx = 0;
      this._pendingLookDy = 0;
      this.player.update(dt, input, this.world, null, null, { settings: settings || this.settings });
    },
  };

  if (opts.bindMainListeners !== false) {
    // Mirror src/main.js lines 1931-2025 & 2264-2270 exactly
    dom.doc.addEventListener('pointerlockerror', () => {
      game._intentionalUnlock = false;
      game._dragLooking = false;
    });
    dom.doc.addEventListener('pointerlockchange', () => {
      const locked = dom.doc.pointerLockElement === game.canvas;
      game.pointerLocked = locked;
      if (!locked) {
        game._clearInputs();
      } else {
        game._dragLooking = false;
      }
    });
    dom.win.addEventListener('mousemove', (e) => {
      if (game.ui.screen !== 'playing') return;
      if (!game.pointerLocked && !game._dragLooking) return;
      const rawSens = game.settings.sensitivity;
      const sens = rawSens > 0.05 ? BASE_MOUSE_SENS * rawSens : rawSens;
      const dx = clamp(e.movementX || 0, -250, 250);
      const dy = clamp(e.movementY || 0, -250, 250);
      game._pendingLookDx += dx * sens;
      game._pendingLookDy -= dy * sens;
    });
    dom.win.addEventListener('keydown', (e) => {
      if (game.ui.screen !== 'playing') return;
      game.keys[e.code] = true;
    });
    dom.win.addEventListener('keyup', (e) => {
      delete game.keys[e.code];
    });
  }

  return game;
}

// ===========================================================================
// Test Runner
// ===========================================================================

let passed = 0;
let failed = 0;

async function runTest(name, fn) {
  try {
    await fn();
    passed++;
    console.log(`  PASS  ${name}`);
  } catch (err) {
    failed++;
    console.error(`  FAIL  ${name}`);
    console.error(`        ${err && err.stack ? err.stack : err}`);
  }
}

console.log('Running OpenVoxel InputPolish test suite...\n');

// ---------------------------------------------------------------------------
// 1. Simultaneous KeyA/KeyD strafe + mousemove / pointermove look
// ---------------------------------------------------------------------------
await runTest('1. Simultaneous KeyA strafe + mousemove rotates camera and moves player left', () => {
  const clock = { now: 1000 };
  const MC = loadSandbox(clock);
  const dom = createMockDOM();
  const game = createMockGame(MC, dom);
  MC.InputPolish.install(game, { window: dom.win, document: dom.doc, ignoreSavedPrefs: true });

  // Acquire pointer lock and advance past settle window
  dom.doc.pointerLockElement = dom.canvas;
  dom.doc.dispatch('pointerlockchange');
  clock.now += 200;

  const startX = game.player.x;
  const startYaw = game.player.yaw;

  // Hold KeyA (strafe left) + move cursor right & up
  dom.win.dispatch('keydown', { code: 'KeyA' });
  dom.win.dispatch('mousemove', { movementX: 40, movementY: -20 });

  assert.equal(game.keys.KeyA, true, 'KeyA must remain held after mousemove');
  game._tickGameplay(0.05, game.settings);

  const expectedYaw = startYaw + 40 * 0.0022;
  const expectedPitch = 20 * 0.0022;
  assert.ok(Math.abs(game.player.yaw - expectedYaw) < 1e-6, `Expected yaw ${expectedYaw}, got ${game.player.yaw}`);
  assert.ok(Math.abs(game.player.pitch - expectedPitch) < 1e-6, `Expected pitch ${expectedPitch}, got ${game.player.pitch}`);
  assert.equal(game.lastInputSnapshot.left, true, 'left strafe must be active in input snapshot');
  assert.ok(game.player.x < startX, `Player should strafe left (-X): start=${startX}, after=${game.player.x}`);
});

await runTest('2. Simultaneous KeyD strafe + pointermove with coalesced sub-pixel trackpad deltas', () => {
  const clock = { now: 2000 };
  const MC = loadSandbox(clock);
  const dom = createMockDOM();
  const game = createMockGame(MC, dom);
  const ctrl = MC.InputPolish.install(game, { window: dom.win, document: dom.doc, ignoreSavedPrefs: true });

  dom.doc.pointerLockElement = dom.canvas;
  dom.doc.dispatch('pointerlockchange');
  clock.now += 200;

  const startX = game.player.x;
  dom.win.dispatch('keydown', { code: 'KeyD' });

  // High-DPI Precision Touchpad sends 4 fractional coalesced events (< 1px each) summing to 1.0px X, -0.5px Y
  dom.win.dispatch('pointermove', {
    movementX: 1,
    movementY: 0,
    getCoalescedEvents() {
      return [
        { movementX: 0.25, movementY: -0.1 },
        { movementX: 0.25, movementY: -0.15 },
        { movementX: 0.25, movementY: -0.15 },
        { movementX: 0.25, movementY: -0.1 },
      ];
    },
  });
  // Paired browser mousemove fires immediately after pointermove — must NOT double-count!
  dom.win.dispatch('mousemove', { movementX: 1, movementY: 0 });

  game._tickGameplay(0.05, game.settings);

  assert.ok(Math.abs(game.player.yaw - 1.0 * 0.0022) < 1e-9, `Sub-pixel sum should equal 1.0*sens, got ${game.player.yaw}`);
  assert.ok(Math.abs(game.player.pitch - 0.5 * 0.0022) < 1e-9, `Sub-pixel pitch sum should equal 0.5*sens, got ${game.player.pitch}`);
  assert.equal(game.lastInputSnapshot.right, true, 'KeyD strafe must stay active');
  assert.ok(game.player.x > startX, 'Player must move right while looking');
  assert.equal(ctrl.getStats().coalescedSamples, 4, 'All 4 coalesced sub-pixel samples counted');
  assert.equal(ctrl.getStats().mouseFallbackEvents, 0, 'Paired mousemove deduplicated cleanly');
});

await runTest('3. Single tiny sub-pixel trackpad delta (0.2px) is preserved without deadzone drop', () => {
  const clock = { now: 3000 };
  const MC = loadSandbox(clock);
  const dom = createMockDOM();
  const game = createMockGame(MC, dom);
  MC.InputPolish.install(game, { window: dom.win, document: dom.doc, ignoreSavedPrefs: true });

  dom.doc.pointerLockElement = dom.canvas;
  dom.doc.dispatch('pointerlockchange');
  clock.now += 200;

  // Send 5 frames of 0.2px each -> total must equal 1.0 * 0.0022
  for (let i = 0; i < 5; i++) {
    clock.now += 16;
    dom.win.dispatch('pointermove', { movementX: 0.2, movementY: 0.1 });
    game._tickGameplay(0.016, game.settings);
  }
  assert.ok(Math.abs(game.player.yaw - 1.0 * 0.0022) < 1e-9, `Expected 0.0022, got ${game.player.yaw}`);
  assert.ok(Math.abs(game.player.pitch - (-0.5 * 0.0022)) < 1e-9, `Expected -0.0011, got ${game.player.pitch}`);
});

await runTest('4. Chromium zeroed getCoalescedEvents() falls back to parent pointermove movementX/Y', () => {
  const clock = { now: 4000 };
  const MC = loadSandbox(clock);
  const dom = createMockDOM();
  const game = createMockGame(MC, dom);
  MC.InputPolish.install(game, { window: dom.win, document: dom.doc, ignoreSavedPrefs: true });

  dom.doc.pointerLockElement = dom.canvas;
  dom.doc.dispatch('pointerlockchange');
  clock.now += 200;

  dom.win.dispatch('pointermove', {
    movementX: 15,
    movementY: -10,
    getCoalescedEvents: () => [{ movementX: 0, movementY: 0 }, { movementX: 0, movementY: 0 }],
  });
  game._tickGameplay(0.016, game.settings);

  assert.ok(Math.abs(game.player.yaw - 15 * 0.0022) < 1e-9);
  assert.ok(Math.abs(game.player.pitch - 10 * 0.0022) < 1e-9);
});

// ---------------------------------------------------------------------------
// 2. Pointer Lock unadjustedMovement rejection & fallback
// ---------------------------------------------------------------------------
await runTest('5. unadjustedMovement NotSupportedError rejection falls back immediately & caches capability', async () => {
  const clock = { now: 5000 };
  const MC = loadSandbox(clock);
  const dom = createMockDOM();
  const calls = [];
  dom.canvas.requestPointerLock = (opts) => {
    calls.push(opts || null);
    if (opts && opts.unadjustedMovement) {
      const err = new Error('unadjustedMovement is not supported on this platform');
      err.name = 'NotSupportedError';
      return Promise.reject(err);
    }
    dom.doc.pointerLockElement = dom.canvas;
    return Promise.resolve();
  };

  const game = createMockGame(MC, dom);
  const ctrl = MC.InputPolish.install(game, { window: dom.win, document: dom.doc, ignoreSavedPrefs: true });

  const res1 = await game._requestPointerLockSafe();
  assert.equal(res1.ok, true);
  assert.equal(res1.unadjusted, false);
  assert.equal(res1.fallback, true);
  assert.equal(calls.length, 2, 'Should try unadjustedMovement first, then fall back to plain');
  assert.equal(calls[0] && calls[0].unadjustedMovement, true);
  assert.equal(calls[1], null);
  assert.equal(ctrl.capability.unadjustedSupported, false);
  assert.equal(ctrl.getStats().unadjustedFallbacks, 1);

  // Unlock and request again: should go straight to plain requestPointerLock() without retrying options
  dom.doc.pointerLockElement = null;
  const res2 = await game._requestPointerLockSafe();
  assert.equal(res2.ok, true);
  assert.equal(res2.fallback, false);
  assert.equal(calls.length, 3, 'Cached capability avoids retrying unadjustedMovement');
  assert.equal(calls[2], null);
});

await runTest('6. unadjustedMovement synchronous throw falls back cleanly to plain requestPointerLock()', async () => {
  const clock = { now: 6000 };
  const MC = loadSandbox(clock);
  const dom = createMockDOM();
  const calls = [];
  dom.canvas.requestPointerLock = (opts) => {
    calls.push(opts || null);
    if (opts && opts.unadjustedMovement) {
      throw new TypeError('Options argument not supported');
    }
    dom.doc.pointerLockElement = dom.canvas;
    return undefined; // Legacy void API
  };

  const game = createMockGame(MC, dom);
  MC.InputPolish.install(game, { window: dom.win, document: dom.doc, ignoreSavedPrefs: true });

  const res = await game._requestPointerLockSafe();
  assert.equal(res.ok, true);
  assert.equal(res.fallback, true);
  assert.equal(res.unadjusted, false);
  assert.equal(calls.length, 2);
});

await runTest('7. SecurityError (ESC cooldown) does not poison unadjustedSupported capability', async () => {
  const clock = { now: 7000 };
  const MC = loadSandbox(clock);
  const dom = createMockDOM();
  dom.canvas.requestPointerLock = () => {
    const err = new Error('User exited lock too recently');
    err.name = 'SecurityError';
    return Promise.reject(err);
  };

  const game = createMockGame(MC, dom);
  const ctrl = MC.InputPolish.install(game, { window: dom.win, document: dom.doc, ignoreSavedPrefs: true });

  const res = await game._requestPointerLockSafe();
  assert.equal(res.ok, false);
  assert.equal(res.reason, 'security');
  assert.equal(ctrl.capability.unadjustedSupported, true, 'SecurityError should not permanently disable unadjustedMovement');
});

// ---------------------------------------------------------------------------
// 3. Smooth Arrow-Key Camera Look while strafing with WASD
// ---------------------------------------------------------------------------
await runTest('8. Smooth Arrow-Key camera look while strafing with KeyA/KeyD (zero movement conflict)', () => {
  const clock = { now: 8000 };
  const MC = loadSandbox(clock);
  const dom = createMockDOM();
  const game = createMockGame(MC, dom);
  const ctrl = MC.InputPolish.install(game, { window: dom.win, document: dom.doc, ignoreSavedPrefs: true });

  const startX = game.player.x;
  // Hold KeyA (strafe left) AND ArrowRight + ArrowUp (look right & up) simultaneously!
  dom.win.dispatch('keydown', { code: 'KeyA' });
  const arrowRightEvt = dom.win.dispatch('keydown', { code: 'ArrowRight' });
  const arrowUpEvt = dom.win.dispatch('keydown', { code: 'ArrowUp' });

  assert.equal(arrowRightEvt.defaultPrevented, true, 'ArrowRight must preventDefault to avoid scrolling');
  assert.equal(arrowUpEvt.defaultPrevented, true, 'ArrowUp must preventDefault to avoid scrolling');

  game._tickGameplay(0.05, game.settings);

  const expectedYaw = MC.InputPolish.DEFAULTS.KEYBOARD_YAW_SPEED * 0.05;
  const expectedPitch = MC.InputPolish.DEFAULTS.KEYBOARD_PITCH_SPEED * 0.05;

  assert.ok(Math.abs(game.player.yaw - expectedYaw) < 1e-9, `ArrowRight yaw expected ${expectedYaw}, got ${game.player.yaw}`);
  assert.ok(Math.abs(game.player.pitch - expectedPitch) < 1e-9, `ArrowUp pitch expected ${expectedPitch}, got ${game.player.pitch}`);
  // Crucial: ArrowRight must NOT also set input.right = true (which would cancel KeyA strafe!)
  assert.equal(game.lastInputSnapshot.left, true, 'KeyA strafe left must be active');
  assert.equal(game.lastInputSnapshot.right, false, 'ArrowRight must NOT trigger move-right while in camera look mode');
  assert.equal(game.lastInputSnapshot.forward, false, 'ArrowUp must NOT trigger move-forward while in camera look mode');
  assert.ok(game.player.x < startX, 'Player must cleanly strafe left while turning camera right with ArrowRight');

  // Test ArrowLeft + ArrowDown + speed multiplier
  dom.win.dispatch('keyup', { code: 'ArrowRight' });
  dom.win.dispatch('keyup', { code: 'ArrowUp' });
  ctrl.setKeyboardLookSpeed(2.0);
  dom.win.dispatch('keydown', { code: 'ArrowLeft' });
  dom.win.dispatch('keydown', { code: 'ArrowDown' });

  const preYaw = game.player.yaw;
  const prePitch = game.player.pitch;
  game._tickGameplay(0.05, game.settings);
  assert.ok(Math.abs((game.player.yaw - preYaw) - (-MC.InputPolish.DEFAULTS.KEYBOARD_YAW_SPEED * 2.0 * 0.05)) < 1e-9);
  assert.ok(Math.abs((game.player.pitch - prePitch) - (-MC.InputPolish.DEFAULTS.KEYBOARD_PITCH_SPEED * 2.0 * 0.05)) < 1e-9);
});

await runTest('9. Arrow Keys respect chat/input focus and can toggle back to classic movement', () => {
  const clock = { now: 9000 };
  const MC = loadSandbox(clock);
  const dom = createMockDOM();
  const game = createMockGame(MC, dom);
  const ctrl = MC.InputPolish.install(game, { window: dom.win, document: dom.doc, ignoreSavedPrefs: true });

  // Typing in an INPUT (e.g., chat history): ArrowUp must not rotate camera
  dom.doc.activeElement = { tagName: 'INPUT' };
  dom.win.dispatch('keydown', { code: 'ArrowUp' });
  game._tickGameplay(0.05, game.settings);
  assert.equal(game.player.pitch, 0, 'Arrow keys ignored while typing in INPUT');
  dom.doc.activeElement = null;

  // Toggle keyboard look OFF -> ArrowRight falls back to classic movement, no rotation
  ctrl.setKeyboardLookEnabled(false);
  dom.win.dispatch('keydown', { code: 'ArrowRight' });
  game._tickGameplay(0.05, game.settings);
  assert.equal(game.player.yaw, 0, 'No keyboard yaw when keyboardLookEnabled is false');
  assert.equal(game.lastInputSnapshot.right, true, 'Classic ArrowRight movement restored when keyboardLookEnabled is false');
});

// ---------------------------------------------------------------------------
// 4. Unlocked Drag-Look Fallback + Ctrl+A/D shortcut guard
// ---------------------------------------------------------------------------
await runTest('10. Unlocked drag-look fallback works while strafing even after pointerlockerror', () => {
  const clock = { now: 10000 };
  const MC = loadSandbox(clock);
  const dom = createMockDOM();
  const game = createMockGame(MC, dom);
  MC.InputPolish.install(game, { window: dom.win, document: dom.doc, ignoreSavedPrefs: true });

  // Pointer lock is NOT active; user holds KeyD + drags on canvas even after pointerlockerror
  dom.win.dispatch('keydown', { code: 'KeyD' });
  dom.canvas.dispatch('pointerdown', { button: 0, pointerId: 1, clientX: 200, clientY: 200 });
  dom.doc.dispatch('pointerlockerror'); // main.js resets game._dragLooking = false, InputPolish stays resilient!

  dom.win.dispatch('pointermove', { pointerId: 1, clientX: 230, clientY: 185, movementX: 0, movementY: 0 });
  game._tickGameplay(0.05, game.settings);

  assert.ok(Math.abs(game.player.yaw - 30 * 0.0022) < 1e-9, `Expected unlocked drag yaw ${30 * 0.0022}, got ${game.player.yaw}`);
  assert.ok(Math.abs(game.player.pitch - 15 * 0.0022) < 1e-9, `Expected unlocked drag pitch ${15 * 0.0022}, got ${game.player.pitch}`);
  assert.equal(game.lastInputSnapshot.right, true, 'KeyD strafe continues during unlocked drag-look');

  // Releasing pointer stops drag-look
  dom.win.dispatch('pointerup', { pointerId: 1 });
  const yawAfterRelease = game.player.yaw;
  dom.win.dispatch('pointermove', { pointerId: 1, clientX: 300, clientY: 100, movementX: 0, movementY: 0 });
  game._tickGameplay(0.05, game.settings);
  assert.equal(game.player.yaw, yawAfterRelease, 'No look delta after pointerup');
});

await runTest('11. Ctrl+A / Ctrl+D / Ctrl+S while playing prevents browser dialog shortcuts without dropping strafe', () => {
  const clock = { now: 11000 };
  const MC = loadSandbox(clock);
  const dom = createMockDOM();
  const game = createMockGame(MC, dom);
  MC.InputPolish.install(game, { window: dom.win, document: dom.doc, ignoreSavedPrefs: true });

  const ctrlD = dom.win.dispatch('keydown', { code: 'KeyD', ctrlKey: true });
  const ctrlA = dom.win.dispatch('keydown', { code: 'KeyA', ctrlKey: true });
  assert.equal(ctrlD.defaultPrevented, true, 'Ctrl+D must preventDefault to block Bookmark dialog');
  assert.equal(ctrlA.defaultPrevented, true, 'Ctrl+A must preventDefault to block Select All');
  assert.equal(game.keys.KeyD, true, 'KeyD still registers for strafing');
  assert.equal(game.keys.KeyA, true, 'KeyA still registers for strafing');
});

// ---------------------------------------------------------------------------
// 5. Spike Clamping Sanity
// ---------------------------------------------------------------------------
await runTest('12. Spike filter preserves fast trackpad swipes (220px) and rejects warp glitches (900px & lock-settle)', () => {
  const clock = { now: 12000 };
  const MC = loadSandbox(clock);
  const dom = createMockDOM();
  const game = createMockGame(MC, dom);
  const ctrl = MC.InputPolish.install(game, { window: dom.win, document: dom.doc, ignoreSavedPrefs: true });

  // Acquire lock -> within 60ms settle window, a 220px jump is rejected as lock warp spike
  dom.doc.pointerLockElement = dom.canvas;
  dom.doc.dispatch('pointerlockchange');
  clock.now += 15;
  dom.win.dispatch('pointermove', { movementX: 220, movementY: 0 });
  dom.win.dispatch('mousemove', { movementX: 220, movementY: 0 }); // main.js tries to add 220*sens
  game._tickGameplay(0.016, game.settings);
  assert.equal(game.player.yaw, 0, 'Post-lock settle warp spike must be rejected (and override main.js mousemove)');

  // After settle window, a fast valid 220px trackpad swipe MUST pass through intact
  clock.now += 120;
  dom.win.dispatch('pointermove', { movementX: 220, movementY: -40 });
  dom.win.dispatch('mousemove', { movementX: 220, movementY: -40 });
  game._tickGameplay(0.016, game.settings);
  assert.ok(Math.abs(game.player.yaw - 220 * 0.0022) < 1e-9, `Fast 220px swipe must be preserved, got ${game.player.yaw}`);
  assert.ok(Math.abs(game.player.pitch - 40 * 0.0022) < 1e-9);

  // Impossible 900px OS warp glitch must be discarded (0 delta, NOT clamped to 250px spin!)
  const yawBeforeGlitch = game.player.yaw;
  clock.now += 16;
  dom.win.dispatch('pointermove', { movementX: 900, movementY: 0 });
  dom.win.dispatch('mousemove', { movementX: 900, movementY: 0 });
  game._tickGameplay(0.016, game.settings);
  assert.equal(game.player.yaw, yawBeforeGlitch, 'Impossible 900px warp glitch must be completely discarded');
  assert.equal(ctrl.getStats().spikesRejected, 2);
});

// ---------------------------------------------------------------------------
// 6. Zero Regressions on Pointer Lock Release, Blur, UI Injection, Uninstall
// ---------------------------------------------------------------------------
await runTest('13. Pointer lock release and blur clear arrow keys & accumulators with zero drift', () => {
  const clock = { now: 13000 };
  const MC = loadSandbox(clock);
  const dom = createMockDOM();
  const game = createMockGame(MC, dom);
  MC.InputPolish.install(game, { window: dom.win, document: dom.doc, ignoreSavedPrefs: true });

  dom.doc.pointerLockElement = dom.canvas;
  dom.doc.dispatch('pointerlockchange');
  clock.now += 200;

  dom.win.dispatch('keydown', { code: 'KeyA' });
  dom.win.dispatch('keydown', { code: 'ArrowRight' });
  dom.win.dispatch('pointermove', { movementX: 50, movementY: 10 });

  // Pointer lock releases BEFORE tick
  dom.doc.pointerLockElement = null;
  dom.doc.dispatch('pointerlockchange');

  game._tickGameplay(0.05, game.settings);
  assert.equal(game.player.yaw, 0, 'No phantom yaw after pointer lock release');
  assert.equal(game.player.pitch, 0, 'No phantom pitch after pointer lock release');
  assert.equal(game.lastInputSnapshot.left, false, 'Strafe key cleared on pointer lock release');

  // Blur clears held Arrow keys too
  dom.win.dispatch('keydown', { code: 'ArrowLeft' });
  dom.win.dispatch('blur');
  game._tickGameplay(0.05, game.settings);
  assert.equal(game.player.yaw, 0, 'No phantom yaw after window blur');
});

await runTest('14. Controls/Options Laptop Trackpad Tip injection is idempotent & toggle works', () => {
  const clock = { now: 14000 };
  const MC = loadSandbox(clock);
  const dom = createMockDOM();
  const game = createMockGame(MC, dom);
  const ctrl = MC.InputPolish.install(game, { window: dom.win, document: dom.doc, ignoreSavedPrefs: true });

  assert.equal(dom.canvas.style.touchAction, 'none', 'Canvas touch-action must be set to none');
  assert.ok(dom.doc.getElementById('ov-ctrl-arrow-look'), 'Controls row injected');
  assert.ok(dom.doc.getElementById('ov-trackpad-tip-controls'), 'Controls Laptop Trackpad Tip injected');
  assert.ok(dom.doc.getElementById('ov-trackpad-tip-options'), 'Options Laptop Trackpad Tip injected');

  const toggleBtn = dom.doc.getElementById('btn-toggle-arrow-look');
  assert.ok(toggleBtn, 'Options Arrow Keys toggle button injected');
  assert.equal(toggleBtn.textContent, 'Arrow Keys: Look');

  // Click toggle button -> flips to Move
  toggleBtn.dispatch('click');
  assert.equal(ctrl.isKeyboardLookEnabled(), false);
  assert.equal(toggleBtn.textContent, 'Arrow Keys: Move');

  // Re-running injectControlsHelp is idempotent (no duplicate nodes)
  const countBefore = dom.controlsList.children.length;
  const injectedAgain = MC.InputPolish.injectControlsHelp(dom.doc, ctrl);
  assert.equal(injectedAgain, false);
  assert.equal(dom.controlsList.children.length, countBefore);
});

await runTest('15. Uninstall cleans up all listeners and restores wrapped methods', () => {
  const clock = { now: 15000 };
  const MC = loadSandbox(clock);
  const dom = createMockDOM();
  const game = createMockGame(MC, dom, { bindMainListeners: false });

  const origTick = game._tickGameplay;
  const origLock = game._requestPointerLockSafe;
  const origClear = game._clearInputs;

  MC.InputPolish.install(game, { window: dom.win, document: dom.doc, ignoreSavedPrefs: true });
  assert.equal(MC.InputPolish.isInstalled(game), true);
  assert.ok(dom.win.listenerCount('pointermove') > 0);

  const removed = MC.InputPolish.uninstall(game);
  assert.equal(removed, true);
  assert.equal(MC.InputPolish.isInstalled(game), false);
  assert.equal(dom.win.listenerCount('pointermove'), 0);
  assert.equal(dom.win.listenerCount('keydown'), 0);
  assert.equal(game._tickGameplay, origTick);
  assert.equal(game._requestPointerLockSafe, origLock);
  assert.equal(game._clearInputs, origClear);
});

await runTest('16. pointerlockerror right after unadjustedMovement attempt triggers single plain fallback retry', async () => {
  const clock = { now: 16000 };
  const MC = loadSandbox(clock);
  const dom = createMockDOM();
  const calls = [];
  dom.canvas.requestPointerLock = (opts) => {
    calls.push(opts || null);
    return undefined; // Older void browser that signals error via pointerlockerror event
  };

  const game = createMockGame(MC, dom);
  const ctrl = MC.InputPolish.install(game, { window: dom.win, document: dom.doc, ignoreSavedPrefs: true });

  await game._requestPointerLockSafe();
  assert.equal(calls.length, 1);
  assert.equal(calls[0] && calls[0].unadjustedMovement, true);

  // Browser fires pointerlockerror 20ms later -> InputPolish marks unsupported & retries plain once
  clock.now += 20;
  dom.doc.dispatch('pointerlockerror');
  assert.equal(calls.length, 2, 'Should retry plain requestPointerLock() once');
  assert.equal(calls[1], null);
  assert.equal(ctrl.capability.unadjustedSupported, false);

  // A second pointerlockerror must NOT cause an infinite retry loop
  clock.now += 10;
  dom.doc.dispatch('pointerlockerror');
  assert.equal(calls.length, 2, 'Must not loop on repeated pointerlockerror');
});

await runTest('17. src/input_polish.js satisfies build.mjs static validation (no external URLs, <link, or </script)', () => {
  const src = fs.readFileSync(INPUT_POLISH_PATH, 'utf8');
  assert.equal(/https?:\/\//i.test(src), false, 'Must not contain external URLs');
  assert.equal(/<link\b/i.test(src), false, 'Must not contain <link> references');
  assert.equal(/<\/script/i.test(src), false, 'Must not contain stray closing script tag');
});

console.log(`\nResults: ${passed} passed, ${failed} failed.`);
if (failed > 0) process.exit(1);
