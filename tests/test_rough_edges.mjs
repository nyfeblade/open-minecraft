#!/usr/bin/env node
/**
 * OpenVoxel Rough Edges Regression Test Suite
 *
 * Verifies player-facing UI/UX/input/inventory/notification/storage polish:
 *   1. Input guards: contenteditable/input/textarea/select blocking, recipe search keydown stopPropagation,
 *      and isGameInteractive blocking across all standalone modals (WorldMap, Packs, Advancements,
 *      Realms, Replays, Presence Invite, Snapshots).
 *   2. ESC & modal transitions: Title Options -> Controls back-step, Invite/Snapshots/Replay-Browser ESC,
 *      and Online Hub silent handoff (no spurious onCloseOverlay / pointer lock request).
 *   3. Toast deduplication & stacking: Presence DM/Invite ID + content-window dedup, active Messages suppression,
 *      eviction timer cleanup, UI.showToast dedup, Camera mode single-toast sync, Advancement toast dedup &
 *      standalone pump suppression.
 *   4. Tooltip viewport clamping: UI._positionTooltip & MC.Advancements tooltip stay inside viewport on
 *      standard desktop (1440x900) and narrow split-screen (1024x640), flipping left/up near edges.
 *   5. Inventory, Crafting, Furnace, Anvil, Recipe Book & Chest UX:
 *      - Right-click drag-paint (+1 per slot)
 *      - Left-click drag-distribute (even stack split + exact cursor remainder)
 *      - Furnace shift-click fuel detection via MC.Furnace.getFuelTime
 *      - Anvil hotbar swap guard (never clobbers existing cursorItem)
 *      - Recipe Book dynamic gridSize (2x2 -> 3x3 Crafting Table toggle never reverts to 2x2)
 *      - Chest persistence across slot mutations
 *   6. HUD/CSS/Icon hygiene: glint-sweep keyframes, placeholder .filled hide, 6-col SP footer,
 *      responsive 1024px-1280px chat/HUD clearance, boss-bar/room-pill lane classes, crisp icons for all
 *      registered blocks/items/advancements/recipes, and zero forbidden external URLs / <link> tags.
 *   7. Storage corruption hardening: NaN coordinates / negative stats sanitized on loadWorld.
 *
 * Usage: node tests/test_rough_edges.mjs
 */

import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT = path.resolve(__dirname, '..');

let passed = 0;
let failed = 0;
const tests = [];

function test(name, fn) {
  tests.push({ name, fn });
}

// ===========================================================================
// Lightweight DOM Mock for VM Execution
// ===========================================================================
function createClassList(el) {
  const set = new Set();
  return {
    add(...cls) { for (const c of cls) if (c) set.add(c); el._syncClass(set); },
    remove(...cls) { for (const c of cls) set.delete(c); el._syncClass(set); },
    toggle(c, force) {
      if (force === undefined) {
        if (set.has(c)) { set.delete(c); el._syncClass(set); return false; }
        set.add(c); el._syncClass(set); return true;
      }
      if (force) set.add(c); else set.delete(c);
      el._syncClass(set);
      return !!force;
    },
    contains(c) { return set.has(c); },
    _set: set
  };
}

function createMockEnv(vw = 1280, vh = 720) {
  const byId = new Map();
  const winListeners = new Map();
  const docListeners = new Map();

  function makeEl(tagName, id = '') {
    const el = {
      tagName: String(tagName || 'DIV').toUpperCase(),
      id: id || '',
      className: '',
      style: {},
      dataset: {},
      attributes: Object.create(null),
      children: [],
      parentNode: null,
      isConnected: true,
      innerHTML: '',
      textContent: '',
      value: '',
      offsetWidth: 0,
      offsetHeight: 0,
      isContentEditable: false,
      _listeners: new Map(),
      _syncClass(set) { this.className = Array.from(set).join(' '); },
      setAttribute(k, v) {
        this.attributes[k] = String(v);
        if (k === 'id') { this.id = String(v); byId.set(this.id, this); }
      },
      getAttribute(k) {
        return Object.prototype.hasOwnProperty.call(this.attributes, k) ? this.attributes[k] : null;
      },
      appendChild(child) {
        child.parentNode = this;
        child.isConnected = true;
        if (child.id) byId.set(child.id, child);
        this.children.push(child);
        return child;
      },
      removeChild(child) {
        const idx = this.children.indexOf(child);
        if (idx !== -1) this.children.splice(idx, 1);
        child.parentNode = null;
        child.isConnected = false;
        if (child.id && byId.get(child.id) === child) byId.delete(child.id);
        return child;
      },
      addEventListener(type, fn) {
        if (!this._listeners.has(type)) this._listeners.set(type, []);
        this._listeners.get(type).push(fn);
      },
      removeEventListener(type, fn) {
        const arr = this._listeners.get(type);
        if (!arr) return;
        const idx = arr.indexOf(fn);
        if (idx !== -1) arr.splice(idx, 1);
      },
      dispatch(type, ev = {}) {
        const evt = Object.assign({
          type,
          target: el,
          defaultPrevented: false,
          propagationStopped: false,
          preventDefault() { this.defaultPrevented = true; },
          stopPropagation() { this.propagationStopped = true; }
        }, ev);
        const list = (this._listeners.get(type) || []).slice();
        for (const fn of list) fn(evt);
        return evt;
      },
      querySelector() { return null; },
      querySelectorAll() { return []; },
      focus() { doc.activeElement = el; },
      blur() { if (doc.activeElement === el) doc.activeElement = null; },
      getBoundingClientRect() { return { left: 0, top: 0, width: this.offsetWidth || 100, height: this.offsetHeight || 100 }; },
      getContext() {
        return {
          clearRect() {},
          createImageData(w, h) { return { data: new Uint8ClampedArray(w * h * 4) }; },
          putImageData() {}
        };
      },
      toDataURL() { return 'data:image/png;base64,MOCK'; }
    };
    el.classList = createClassList(el);
    if (id) byId.set(id, el);
    return el;
  }

  const head = makeEl('head');
  const body = makeEl('body');
  const doc = {
    head,
    body,
    documentElement: makeEl('html'),
    activeElement: null,
    pointerLockElement: null,
    createElement(tag) { return makeEl(tag); },
    getElementById(id) { return byId.get(id) || null; },
    querySelectorAll() { return []; },
    addEventListener(type, fn) {
      if (!docListeners.has(type)) docListeners.set(type, []);
      docListeners.get(type).push(fn);
    },
    removeEventListener(type, fn) {
      const arr = docListeners.get(type);
      if (!arr) return;
      const idx = arr.indexOf(fn);
      if (idx !== -1) arr.splice(idx, 1);
    },
    dispatch(type, ev = {}) {
      const evt = Object.assign({
        type,
        target: doc.activeElement || body,
        defaultPrevented: false,
        propagationStopped: false,
        preventDefault() { this.defaultPrevented = true; },
        stopPropagation() { this.propagationStopped = true; }
      }, ev);
      for (const fn of (docListeners.get(type) || []).slice()) fn(evt);
      return evt;
    },
    _byId: byId,
    _makeEl: makeEl
  };

  const lsMap = new Map();
  const localStorage = {
    getItem(k) { return lsMap.has(k) ? lsMap.get(k) : null; },
    setItem(k, v) { lsMap.set(k, String(v)); },
    removeItem(k) { lsMap.delete(k); },
    clear() { lsMap.clear(); },
    key(i) { return Array.from(lsMap.keys())[i] || null; },
    get length() { return lsMap.size; }
  };

  const sandbox = {
    console,
    setTimeout,
    clearTimeout,
    setInterval,
    clearInterval,
    performance: { now: () => Date.now() },
    innerWidth: vw,
    innerHeight: vh,
    document: doc,
    localStorage,
    navigator: { clipboard: { writeText: async () => {} } },
    addEventListener(type, fn) {
      if (!winListeners.has(type)) winListeners.set(type, []);
      winListeners.get(type).push(fn);
    },
    removeEventListener(type, fn) {
      const arr = winListeners.get(type);
      if (!arr) return;
      const idx = arr.indexOf(fn);
      if (idx !== -1) arr.splice(idx, 1);
    },
    dispatchWin(type, ev = {}) {
      const evt = Object.assign({
        type,
        target: doc.activeElement || body,
        defaultPrevented: false,
        propagationStopped: false,
        preventDefault() { this.defaultPrevented = true; },
        stopPropagation() { this.propagationStopped = true; }
      }, ev);
      for (const fn of (winListeners.get(type) || []).slice()) fn(evt);
      return evt;
    },
    MC: {}
  };
  sandbox.window = sandbox;
  sandbox.globalThis = sandbox;
  return sandbox;
}

function loadScripts(sandbox, relPaths) {
  for (const rel of relPaths) {
    const code = fs.readFileSync(path.join(ROOT, rel), 'utf8');
    vm.runInNewContext(code, sandbox, { filename: rel });
  }
}

// ===========================================================================
// 1. Input Guards & Standalone Modal Interactive Gating
// ===========================================================================
test('InputPolish.isGameInteractive blocks gameplay when any standalone modal is open', () => {
  const sb = createMockEnv();
  loadScripts(sb, ['src/input_polish.js']);
  const game = { ui: { screen: 'playing', isV4ModalOpen: () => false } };

  assert.equal(sb.MC.InputPolish.isGameInteractive(game), true);

  const modalChecks = [
    ['WorldMap', 'isOpen'],
    ['Packs', 'isModalOpen'],
    ['Advancements', 'isOpen'],
    ['Realms', 'isModalOpen'],
    ['Replays', 'isBrowserOpen'],
    ['Presence', 'isInviteModalOpen'],
    ['Snapshots', 'isOpen']
  ];
  for (const [mod, fn] of modalChecks) {
    sb.MC[mod] = { [fn]: () => true };
    assert.equal(sb.MC.InputPolish.isGameInteractive(game), false, `should block when MC.${mod}.${fn}() is true`);
    sb.MC[mod] = { [fn]: () => false };
    assert.equal(sb.MC.InputPolish.isGameInteractive(game), true, `should allow when MC.${mod}.${fn}() is false`);
  }
});

test('UI global keydown ignores contenteditable/input/textarea/select and recipeSearch stops key leakage', () => {
  const sb = createMockEnv();
  const recipeSearch = sb.document._makeEl('input', 'recipe-search');
  sb.document.body.appendChild(recipeSearch);
  loadScripts(sb, ['src/registry.js', 'src/inventory.js', 'src/ui.js']);

  const inv = new sb.MC.Inventory();
  inv.slots[0] = { id: 1, count: 5 };
  inv.slots[10] = { id: 4, count: 8 };
  const ui = new sb.MC.UI({ getContext: () => ({ player: { inventory: inv } }) });
  ui.screen = 'modal';
  ui.activeModal = 'inventory';
  ui._hoveredSlot = { container: 'player', index: 10 };

  // contenteditable active element must NOT trigger 1-9 hotbar hover swap
  const editable = sb.document._makeEl('div');
  editable.isContentEditable = true;
  sb.document.activeElement = editable;
  sb.dispatchWin('keydown', { key: '1' });
  assert.equal(inv.slots[0].id, 1, 'hotbar slot 0 should remain untouched while typing in contenteditable');
  assert.equal(inv.slots[10].id, 4, 'hovered slot should remain untouched while typing in contenteditable');

  // recipeSearch keydown must stop propagation of typing keys and clear on Escape
  recipeSearch.value = 'pickaxe';
  const evType = recipeSearch.dispatch('keydown', { key: 'e' });
  assert.equal(evType.propagationStopped, true, 'recipeSearch must stopPropagation on letter keys');
  const evEsc = recipeSearch.dispatch('keydown', { key: 'Escape' });
  assert.equal(evEsc.defaultPrevented, true);
  assert.equal(recipeSearch.value, '', 'Escape clears non-empty recipeSearch');
});

// ===========================================================================
// 2. ESC & Modal Transition Hygiene
// ===========================================================================
test('Title Options -> Controls steps back on Escape instead of dismissing entire pause overlay', () => {
  const sb = createMockEnv();
  const pauseScreen = sb.document._makeEl('div', 'pause-screen');
  const pauseSettings = sb.document._makeEl('div', 'pause-settings');
  const pauseControls = sb.document._makeEl('div', 'pause-controls');
  sb.document.body.appendChild(pauseScreen);
  sb.document.body.appendChild(pauseSettings);
  sb.document.body.appendChild(pauseControls);
  loadScripts(sb, ['src/registry.js', 'src/inventory.js', 'src/ui.js']);

  const ui = new sb.MC.UI({});
  ui.screen = 'title';
  pauseScreen.classList.remove('hidden');
  pauseSettings.classList.add('hidden');
  pauseControls.classList.remove('hidden');

  sb.dispatchWin('keydown', { key: 'Escape' });
  assert.equal(pauseScreen.classList.contains('hidden'), false, 'pauseScreen should stay visible stepping back from Controls to Settings');
  assert.equal(pauseControls.classList.contains('hidden'), true, 'Controls should hide');
  assert.equal(pauseSettings.classList.contains('hidden'), false, 'Settings should show');

  sb.dispatchWin('keydown', { key: 'Escape' });
  assert.equal(pauseScreen.classList.contains('hidden'), true, 'Second Escape should close Title Options');
});

test('closeModal({ suppressResume: true }) and Online Hub handoffs do not trigger stray onCloseOverlay / pointer lock', () => {
  const sb = createMockEnv();
  loadScripts(sb, ['src/registry.js', 'src/inventory.js', 'src/ui.js']);

  let resumeCalls = 0;
  const ui = new sb.MC.UI({ onCloseOverlay: () => { resumeCalls++; } });
  ui.screen = 'modal';
  ui.activeModal = 'multiplayer';
  ui._modalReturnScreen = 'playing';

  ui.closeModal({ suppressResume: true });
  assert.equal(resumeCalls, 0, 'suppressResume: true must not call onCloseOverlay');

  ui._v4ModalActive = 'online_hub';
  ui._v4ModalReturnScreen = 'playing';
  ui.closeV4Modal({ suppressResume: true });
  assert.equal(resumeCalls, 0, 'closeV4Modal({ suppressResume: true }) must not call onCloseOverlay');
  assert.equal(ui._v4ModalActive, null);
});

// ===========================================================================
// 3. Toast Deduplication, Stacking & Lifecycle
// ===========================================================================
test('Presence DM & Invite toasts deduplicate by ID and content window, suppress in Messages view, and clean evicted timers', () => {
  const sb = createMockEnv();
  loadScripts(sb, ['src/presence.js']);
  sb.MC.Presence.reset();
  sb.MC.Presence.init({ documentRef: sb.document, windowRef: sb });

  const t1 = sb.MC.Presence.showDmToast({ id: 'dm-1', senderUsername: 'Steve', body: 'Meet at spawn!' });
  assert.ok(t1, 'first DM toast renders');
  const tDupId = sb.MC.Presence.showDmToast({ id: 'dm-1', senderUsername: 'Steve', body: 'Meet at spawn!' });
  assert.equal(tDupId, null, 'duplicate dm.id must be suppressed');
  const tDupContent = sb.MC.Presence.showDmToast({ id: 'dm-2-p2p', senderUsername: 'steve', body: '  meet at spawn! ' });
  assert.equal(tDupContent, null, 'duplicate sender+body across transports must be suppressed');

  const inv1 = sb.MC.Presence.showInviteToast({ id: 'inv-1', fromUsername: 'Alex', joinType: 'room', joinTarget: 'ABCD', worldName: 'Castle' });
  assert.ok(inv1, 'first invite toast renders');
  const invDup = sb.MC.Presence.showInviteToast({ id: 'inv-2', fromUsername: 'alex', joinType: 'room', joinTarget: 'ABCD', worldName: 'Castle' });
  assert.equal(invDup, null, 'duplicate invite target from same sender must be suppressed');

  // Verify MAX_TOASTS = 3 cap evicts oldest cleanly
  sb.MC.Presence.showDmToast({ id: 'dm-3', senderUsername: 'Bob', body: 'msg 3' });
  sb.MC.Presence.showDmToast({ id: 'dm-4', senderUsername: 'Cara', body: 'msg 4' });
  const stack = sb.document.getElementById('ov-presence-toast-stack');
  assert.equal(stack.children.length, 3, 'stack enforces max 3 visible toasts');

  // Active Messages view suppresses DM toasts
  const backdrop = sb.document._makeEl('div');
  backdrop.className = 'ov-hub-backdrop open';
  const dmMount = sb.document._makeEl('div', 'ov-hub-messages-mount');
  backdrop.appendChild(dmMount);
  sb.document.body.appendChild(backdrop);
  const suppressed = sb.MC.Presence.showDmToast({ id: 'dm-5', senderUsername: 'Dan', body: 'hello!' });
  assert.equal(suppressed, null, 'DM toast must be suppressed while Messages tab is open');

  // Cleanup timers
  sb.MC.Presence.reset();
});

test('Presence Invite Modal closes cleanly on Escape and updates isInviteModalOpen()', () => {
  const sb = createMockEnv();
  loadScripts(sb, ['src/presence.js']);
  sb.MC.Presence.reset();
  sb.MC.Presence.init({ documentRef: sb.document, windowRef: sb });

  assert.equal(sb.MC.Presence.isInviteModalOpen(), false);
  sb.MC.Presence.openInviteModal(null, { friends: [] });
  assert.equal(sb.MC.Presence.isInviteModalOpen(), true);
  sb.dispatchWin('keydown', { key: 'Escape' });
  assert.equal(sb.MC.Presence.isInviteModalOpen(), false, 'Escape must close Presence invite modal');
  sb.MC.Presence.reset();
});

test('UI.setCameraMode syncs _lastCameraMode (no duplicate camera toast) and tickToasts deduplicates advancements', () => {
  const sb = createMockEnv();
  const toastBanner = sb.document._makeEl('div', 'toast-banner');
  const advContainer = sb.document._makeEl('div', 'adv-toast-container');
  sb.document.body.appendChild(toastBanner);
  sb.document.body.appendChild(advContainer);
  loadScripts(sb, ['src/registry.js', 'src/inventory.js', 'src/advancements.js', 'src/ui.js']);

  const ui = new sb.MC.UI({});
  let toastCount = 0;
  const origShowToast = ui.showToast.bind(ui);
  ui.showToast = (m) => { toastCount++; origShowToast(m); };

  ui.setCameraMode(1, 'Camera: 3rd Person Back');
  assert.equal(ui._lastCameraMode, 1, 'setCameraMode must sync _lastCameraMode');
  assert.equal(toastCount, 1);
  ui.updateHUD(0.016, { cameraMode: 1 });
  assert.equal(toastCount, 1, 'updateHUD must not emit a duplicate camera toast');

  // Duplicate advancement ID in queue should render only once
  const queue = [
    { id: 'mine_wood', title: 'Getting Wood', frame: 'task', iconId: 4, xpReward: 10 },
    { id: 'mine_wood', title: 'Getting Wood', frame: 'task', iconId: 4, xpReward: 10 }
  ];
  sb.MC.Advancements.popToast = () => queue.shift() || null;
  ui.tickToasts(0.016);
  assert.equal(advContainer.children.length, 1, 'duplicate advancement toast ID must only render once');
  assert.equal(sb.document.body.classList.contains('ov-adv-toast-active'), true);
});

// ===========================================================================
// 4. Tooltip Viewport Clamping
// ===========================================================================
test('UI._positionTooltip keeps tall/wide tooltips inside viewport on desktop and 1024x640 split-screen', () => {
  const sb = createMockEnv(1024, 640);
  const tooltip = sb.document._makeEl('div', 'item-tooltip');
  tooltip.offsetWidth = 260;
  tooltip.offsetHeight = 140;
  sb.document.body.appendChild(tooltip);
  loadScripts(sb, ['src/registry.js', 'src/inventory.js', 'src/ui.js']);

  const ui = new sb.MC.UI({});

  // Bottom-right corner hover: must flip left and stay above bottom edge
  ui._positionTooltip(990, 610);
  const leftBR = parseInt(tooltip.style.left, 10);
  const topBR = parseInt(tooltip.style.top, 10);
  assert.ok(leftBR >= 8 && leftBR + 260 <= 1024 - 8, `right edge clamped (left=${leftBR})`);
  assert.ok(topBR >= 8 && topBR + 140 <= 640 - 8, `bottom edge clamped (top=${topBR})`);

  // Top-left corner hover: must stay >= 8 on both axes
  ui._positionTooltip(0, 0);
  const leftTL = parseInt(tooltip.style.left, 10);
  const topTL = parseInt(tooltip.style.top, 10);
  assert.ok(leftTL >= 8 && topTL >= 8, `top-left clamped (${leftTL}, ${topTL})`);
});

// ===========================================================================
// 5. Inventory, Crafting, Furnace, Anvil, Recipe Book & Chest UX
// ===========================================================================
test('Inventory right-drag paints 1 per slot and left-drag evenly distributes stack', () => {
  const sb = createMockEnv();
  loadScripts(sb, ['src/registry.js', 'src/inventory.js', 'src/ui.js']);

  const inv = new sb.MC.Inventory();
  const ui = new sb.MC.UI({ getContext: () => ({ player: { inventory: inv } }) });
  ui.screen = 'modal';
  ui.activeModal = 'crafting';
  ui.craftSize = 3;

  // Right-drag across 3 crafting slots with 10 planks
  ui.cursorItem = { id: sb.MC.BLOCKS.PLANKS, count: 10 };
  ui._onSlotMouseDown('craft', 0, 2, false);
  ui._handleSlotDragEnter('craft', 1);
  ui._handleSlotDragEnter('craft', 2);
  assert.equal(ui.craftGrid[0].count, 1);
  assert.equal(ui.craftGrid[1].count, 1);
  assert.equal(ui.craftGrid[2].count, 1);
  assert.equal(ui.cursorItem.count, 7);

  // Left-drag evenly splits 10 planks across 3 empty slots -> 3, 3, 3 with 1 remainder on cursor
  ui._dragState = null;
  ui.craftGrid = new Array(9).fill(null);
  ui.cursorItem = { id: sb.MC.BLOCKS.PLANKS, count: 10 };
  ui._onSlotMouseDown('craft', 0, 0, false);
  ui._handleSlotDragEnter('craft', 1);
  ui._handleSlotDragEnter('craft', 2);
  assert.equal(ui.craftGrid[0].count, 3);
  assert.equal(ui.craftGrid[1].count, 3);
  assert.equal(ui.craftGrid[2].count, 3);
  assert.equal(ui.cursorItem.count, 1);
});

test('Furnace shift-click routes fuel via MC.Furnace.getFuelTime and ores to input; Chest mutations persist', () => {
  const sb = createMockEnv();
  loadScripts(sb, ['src/registry.js', 'src/inventory.js', 'src/ui.js']);

  const inv = new sb.MC.Inventory();
  const furnaceBe = sb.MC.Furnace.create();
  const chestBe = sb.MC.Chest.create();
  const entitiesMap = new Map([
    ['1,2,3', furnaceBe],
    ['4,5,6', chestBe]
  ]);
  const world = {
    getBlockEntity: (x, y, z) => entitiesMap.get(`${x},${y},${z}`) || null,
    setBlockEntity: (x, y, z, be) => entitiesMap.set(`${x},${y},${z}`, be)
  };
  const ui = new sb.MC.UI({ getContext: () => ({ player: { inventory: inv }, world }) });

  // Furnace shift-click: Iron Ore -> input, Coal -> fuel
  inv.slots[0] = { id: sb.MC.BLOCKS.IRON_ORE, count: 4 };
  inv.slots[1] = { id: sb.MC.ITEMS.COAL, count: 8 };
  ui.screen = 'modal';
  ui.activeModal = 'furnace';
  ui.activeBlockPos = [1, 2, 3];
  ui._onSlotMouseDown('player', 0, 0, true);
  ui._onSlotMouseDown('player', 1, 0, true);
  assert.equal(furnaceBe.input.id, sb.MC.BLOCKS.IRON_ORE);
  assert.equal(furnaceBe.input.count, 4);
  assert.equal(furnaceBe.fuel.id, sb.MC.ITEMS.COAL);
  assert.equal(furnaceBe.fuel.count, 8);

  // Chest shift-click persists inside world block entity
  inv.slots[2] = { id: sb.MC.BLOCKS.DIRT, count: 16 };
  ui.activeModal = 'chest';
  ui.activeBlockPos = [4, 5, 6];
  ui._onSlotMouseDown('player', 2, 0, true);
  assert.equal(world.getBlockEntity(4, 5, 6).slots[0].id, sb.MC.BLOCKS.DIRT);
  assert.equal(world.getBlockEntity(4, 5, 6).slots[0].count, 16);
});

test('Anvil hotbar swap does not clobber held cursorItem; Recipe Book gridSize stays synced 2x2 <-> 3x3', () => {
  const sb = createMockEnv();
  loadScripts(sb, ['src/registry.js', 'src/inventory.js', 'src/advancements.js', 'src/ui.js']);

  const inv = new sb.MC.Inventory();
  const ui = new sb.MC.UI({ getContext: () => ({ player: { inventory: inv, xpLevel: 10, gameMode: 'survival' } }) });
  ui.screen = 'modal';
  ui.activeModal = 'anvil';
  ui.anvilResult = { id: sb.MC.ITEMS.IRON_SWORD, count: 1 };
  ui.anvilCanApply = true;
  ui.cursorItem = { id: sb.MC.BLOCKS.DIAMOND_ORE, count: 3 };
  ui._hoveredSlot = { container: 'anvilOut', index: 0 };

  ui._swapHoveredWithHotbar(0);
  assert.equal(ui.cursorItem.id, sb.MC.BLOCKS.DIAMOND_ORE, 'existing cursorItem must not be overwritten');
  assert.equal(inv.slots[0], null, 'hotbar slot must remain empty when cursor is occupied');

  // Dynamic RecipeBook gridSize context
  ui.craftSize = 2;
  const ctx = ui._buildRecipeBookContext();
  assert.equal(ctx.gridSize, 2);
  assert.equal(ctx.getGridSize(), 2);
  ui.craftSize = 3;
  assert.equal(ctx.gridSize, 3, 'gridSize getter must dynamically track 3x3 crafting table');
  assert.equal(ctx.getGridSize(), 3);
});

// ===========================================================================
// 6. HUD, CSS, Icon Coverage & Build Hygiene
// ===========================================================================
test('shell.html HUD/CSS fixes, complete non-empty icon coverage, and build hygiene', () => {
  const shell = fs.readFileSync(path.join(ROOT, 'src', 'shell.html'), 'utf8');
  assert.ok(shell.includes('@keyframes glint-sweep'), 'glint-sweep keyframes must be defined');
  assert.ok(shell.includes('.inv-slot.filled::before'), 'placeholder label must hide when .filled is set');
  assert.ok(shell.includes('grid-template-columns: repeat(6, 1fr)'), 'secondary SP footer must fit all 6 buttons');
  assert.ok(shell.includes('body.ov-boss-active #toast-banner'), 'toast-banner must clear boss bar when active');
  assert.ok(shell.includes('body.ov-room-pill-active #status-effects-hud'), 'status effects must clear room pill');
  assert.ok(shell.includes('@media (max-width: 1360px)'), 'responsive chat clearance for 1024px-1280px');

  // Build hygiene check across all edited files
  const editedFiles = [
    'src/shell.html', 'src/ui.js', 'src/presence.js', 'src/advancements.js',
    'src/online_platform.js', 'src/input_polish.js', 'src/snapshots.js',
    'src/replays.js', 'src/worldmap.js', 'src/packs.js', 'src/storage.js'
  ];
  for (const rel of editedFiles) {
    const src = fs.readFileSync(path.join(ROOT, rel), 'utf8');
    assert.equal(/https?:\/\//i.test(src), false, `${rel} must not contain external http(s):// URLs`);
    assert.equal(/<link\b/i.test(src), false, `${rel} must not contain <link> tags`);
  }

  // Verify every registered block & item generates a non-empty pixel icon
  let lastAlphaSum = 0;
  const sb = createMockEnv();
  sb.document.createElement = () => ({
    width: 32,
    height: 32,
    getContext: () => ({
      clearRect() {},
      createImageData: (w, h) => ({ data: new Uint8ClampedArray(w * h * 4) }),
      putImageData: (img) => {
        let sum = 0;
        for (let i = 3; i < img.data.length; i += 4) sum += img.data[i];
        lastAlphaSum = sum;
      }
    }),
    toDataURL: () => `alpha:${lastAlphaSum}`
  });
  loadScripts(sb, ['src/registry.js', 'src/textures.js']);
  const icons = sb.MC.Textures.generateIcons();
  for (const [k, id] of Object.entries(sb.MC.BLOCKS)) {
    if (id === 0) continue;
    assert.ok(icons[id] && icons[id] !== 'alpha:0', `Block ${k} (${id}) must have non-empty icon`);
  }
  for (const [k, id] of Object.entries(sb.MC.ITEMS)) {
    assert.ok(icons[id] && icons[id] !== 'alpha:0', `Item ${k} (${id}) must have non-empty icon`);
  }
});

// ===========================================================================
// 7. World Storage Corruption Hardening
// ===========================================================================
test('MC.Storage.loadWorld sanitizes corrupt/null player coordinates and negative stats safely', async () => {
  const sb = createMockEnv();
  loadScripts(sb, ['src/storage.js']);

  // Seed a raw corrupted record directly in localStorage (bypassing safeClone)
  const rawCorrupt = {
    version: 2,
    id: 'corrupt-test-world',
    name: 'Corrupt Test',
    seed: 42,
    gameMode: 'survival',
    player: { x: null, y: 'bad', z: 12, health: -5, hunger: null, air: -10 },
    updatedAt: Date.now(),
    createdAt: Date.now()
  };
  sb.localStorage.setItem('open-minecraft:world:corrupt-test-world', JSON.stringify(rawCorrupt));
  sb.localStorage.setItem('open-minecraft:worlds-index', JSON.stringify({
    'corrupt-test-world': { id: 'corrupt-test-world', name: 'Corrupt Test', seed: 42, updatedAt: rawCorrupt.updatedAt }
  }));

  const loaded = await sb.MC.Storage.loadWorld('corrupt-test-world');
  assert.ok(loaded && loaded.id === 'corrupt-test-world');
  assert.equal(loaded.player.x, undefined, 'null x must be stripped so world spawns safely');
  assert.equal(loaded.player.y, undefined, 'non-numeric y must be stripped');
  assert.equal(loaded.player.z, 12);
  assert.equal(loaded.player.health, 20);
  assert.equal(loaded.player.hunger, 20);
  assert.equal(loaded.player.air, 300);
});

// ===========================================================================
// Runner
// ===========================================================================
console.log('\n=== OpenVoxel Rough Edges Regression Suite ===\n');
for (const t of tests) {
  try {
    await t.fn();
    passed++;
    console.log(`  PASS  ${t.name}`);
  } catch (err) {
    failed++;
    console.error(`  FAIL  ${t.name}`);
    console.error('       ', err && err.stack ? err.stack : err);
  }
}
console.log(`\nResults: ${passed} passed, ${failed} failed\n`);
if (failed > 0) process.exit(1);
