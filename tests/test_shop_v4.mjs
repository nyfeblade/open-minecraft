#!/usr/bin/env node
/**
 * OpenVoxel v4 — Voxel Market Cosmetic Shop & Progression Economy Test Suite
 *
 * Usage: node tests/test_shop_v4.mjs
 */

import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT = path.resolve(__dirname, '..');
const SRC = path.join(ROOT, 'src');

function createMockLocalStorage() {
  const map = new Map();
  return {
    get length() { return map.size; },
    key(i) { return Array.from(map.keys())[i] ?? null; },
    getItem(k) { return map.has(String(k)) ? map.get(String(k)) : null; },
    setItem(k, v) { map.set(String(k), String(v)); },
    removeItem(k) { map.delete(String(k)); },
    clear() { map.clear(); },
  };
}

function createMockDom() {
  const stylesById = new Map();
  const doc = {
    head: {
      children: [],
      appendChild(node) {
        this.children.push(node);
        if (node.id) stylesById.set(node.id, node);
        return node;
      },
    },
    getElementById(id) {
      return stylesById.get(id) || null;
    },
    createElement(tag) {
      return { tagName: tag.toUpperCase(), id: '', textContent: '' };
    },
  };

  function makeContainer() {
    const listeners = new Map();
    const toastEl = { textContent: '', className: 'ov-shop-toast' };
    return {
      ownerDocument: doc,
      innerHTML: '',
      addEventListener(type, fn) {
        if (!listeners.has(type)) listeners.set(type, new Set());
        listeners.get(type).add(fn);
      },
      removeEventListener(type, fn) {
        if (listeners.has(type)) listeners.get(type).delete(fn);
      },
      querySelector(sel) {
        if (sel === '.ov-shop-toast') return toastEl;
        return null;
      },
      dispatchClick(attrs) {
        const fakeTarget = {
          parentNode: null,
          getAttribute(name) {
            return Object.prototype.hasOwnProperty.call(attrs, name) ? attrs[name] : null;
          },
        };
        const set = listeners.get('click');
        if (set) {
          for (const fn of set) fn({ target: fakeTarget });
        }
      },
      _toastEl: toastEl,
      _listenerCount(type) {
        return listeners.has(type) ? listeners.get(type).size : 0;
      },
    };
  }

  return { doc, makeContainer };
}

function loadShopSandbox(initialStorage = null) {
  const localStorage = createMockLocalStorage();
  if (initialStorage) {
    for (const [k, v] of Object.entries(initialStorage)) {
      localStorage.setItem(k, v);
    }
  }

  const appliedSkins = [];
  const audioEvents = [];

  const sandbox = {
    console,
    Math,
    Date,
    JSON,
    Number,
    String,
    Boolean,
    Array,
    Object,
    Map,
    Set,
    RegExp,
    Error,
    TypeError,
    RangeError,
    isNaN,
    isFinite,
    parseInt,
    parseFloat,
    setTimeout,
    clearTimeout,
    localStorage,
  };
  sandbox.window = sandbox;
  sandbox.self = sandbox;
  sandbox.globalThis = sandbox;
  sandbox.MC = {
    SkinStudio: {
      applyPreset(skinId) {
        appliedSkins.push(skinId);
      },
    },
    Audio: {
      playUiClick() { audioEvents.push('ui'); },
      playLevelUp() { audioEvents.push('level_up'); },
    },
  };

  const ctx = vm.createContext(sandbox);
  const code = fs.readFileSync(path.join(SRC, 'shop.js'), 'utf8');
  vm.runInContext(code, ctx, { filename: 'src/shop.js' });

  return {
    MC: ctx.MC,
    Shop: ctx.MC.Shop,
    localStorage,
    appliedSkins,
    audioEvents,
    sandbox: ctx,
  };
}

const results = [];
let currentSuite = '';

function suite(name) {
  currentSuite = name;
  process.stdout.write(`\n=== ${name} ===\n`);
}

async function test(name, fn) {
  const full = currentSuite ? `${currentSuite} :: ${name}` : name;
  const t0 = Date.now();
  try {
    await fn();
    results.push({ name: full, ok: true, ms: Date.now() - t0 });
    process.stdout.write(`  [PASS] ${full} (${Date.now() - t0}ms)\n`);
  } catch (err) {
    results.push({ name: full, ok: false, err, ms: Date.now() - t0 });
    process.stdout.write(`  [FAIL] ${full}\n         ${err && err.stack ? err.stack : err}\n`);
  }
}

// ---------------------------------------------------------------------------
// 1. Initialization, Catalog & Build Safety
// ---------------------------------------------------------------------------
suite('Initialization & Catalog');

await test('attaches to globalThis.MC.Shop with 500 VC welcome bonus and free disclaimer', () => {
  const { Shop, localStorage } = loadShopSandbox();
  assert.ok(Shop, 'MC.Shop must exist');
  assert.equal(Shop.CURRENCY_NAME, 'Voxel Coins');
  assert.equal(Shop.CURRENCY_SYMBOL, 'VC');
  assert.equal(Shop.DISCLAIMER_TEXT, '100% Free Fake Currency - Earn by Playing');
  assert.equal(Shop.getBalance(), 500);
  assert.equal(Shop.isOwned('emote_wave'), true);
  assert.deepEqual(Array.from(Shop.getEquipped().emoteWheel), ['emote_wave']);
  assert.ok(localStorage.getItem('openvoxel_shop_v1'), 'initial state persisted to localStorage');
});

await test('catalog contains 30+ cosmetics with all required IDs, prices, and render metadata', () => {
  const { Shop } = loadShopSandbox();
  const all = Shop.getCatalog();
  assert.ok(all.length >= 30, `expected >= 30 items, got ${all.length}`);

  const requiredPrices = {
    cape_crimson: 250, cape_starlight: 450, cape_ender: 600,
    cape_emerald: 350, cape_sunset: 400, cape_warden: 750,
    hat_crown: 400, hat_wizard: 450, hat_viking: 350, hat_halo: 500,
    hat_tophat: 300, hat_catears: 350, hat_visor: 450,
    trail_stars: 300, trail_flame: 400, trail_cherry: 350,
    trail_ender: 500, trail_rainbow: 600, trail_frost: 350,
    skin_cyber_samurai: 500, skin_warden_armor: 700,
    skin_crystal_golem: 550, skin_shadow_phantom: 600,
    emote_wave: 0, emote_dance: 250, emote_cheer: 200,
    emote_sit: 200, emote_backflip: 500, emote_salute: 300,
    bp_grand_castle: 600, bp_sky_villa: 500,
  };

  for (const [id, price] of Object.entries(requiredPrices)) {
    const item = Shop.getItem(id);
    assert.ok(item, `missing required catalog item: ${id}`);
    assert.equal(item.price, price, `price mismatch for ${id}`);
    assert.ok(['common', 'rare', 'epic', 'legendary'].includes(item.rarity), `valid rarity for ${id}`);
  }

  for (const cape of Shop.getCatalog('cape')) {
    assert.ok(cape.pattern && cape.primaryColor && cape.accentColor && cape.emblem, `cape spec complete for ${cape.id}`);
  }
  for (const hat of Shop.getCatalog('hat')) {
    assert.ok(hat.geometryType && hat.primaryColor && hat.accentColor, `hat spec complete for ${hat.id}`);
  }
  for (const trail of Shop.getCatalog('trail')) {
    assert.ok(Array.isArray(trail.colors) && trail.colors.length >= 2 && trail.rate > 0 && trail.style, `trail spec complete for ${trail.id}`);
  }
  for (const skin of Shop.getCatalog('skin')) {
    assert.ok(skin.skinId && skin.colors && skin.colors.primary, `skin spec complete for ${skin.id}`);
  }
});

await test('source passes OpenVoxel build.mjs static safety checks (no external URLs, script tags, or links)', () => {
  const source = fs.readFileSync(path.join(SRC, 'shop.js'), 'utf8');
  assert.equal(/<\/script/i.test(source), false, 'no closing script tag');
  assert.equal(/<link\b/i.test(source), false, 'no link tag');
  const urls = source.match(/https?:\/\/[^\s"'`<>)]+/gi) || [];
  const disallowed = urls.filter((u) => u !== 'http://www.w3.org/2000/svg' && u !== 'http://www.w3.org/1999/xhtml');
  assert.deepEqual(disallowed, [], `unexpected external URLs: ${disallowed.join(', ')}`);
});

// ---------------------------------------------------------------------------
// 2. Economy Events & Faucet
// ---------------------------------------------------------------------------
suite('Economy Events & Free Faucet');

await test('recordEvent awards exact VC rates including fractional block_mine carry', () => {
  const { Shop } = loadShopSandbox();
  assert.equal(Shop.getBalance(), 500);

  let r = Shop.recordEvent('block_mine', 3, '2026-12-03');
  assert.equal(r.coinsEarned, 0);
  assert.equal(Shop.getBalance(), 500);

  r = Shop.recordEvent('block_mine', 2, '2026-12-03');
  assert.equal(r.coinsEarned, 1);
  assert.equal(Shop.getBalance(), 501);

  r = Shop.recordEvent('block_mine', 12, '2026-12-03');
  assert.equal(r.coinsEarned, 2);
  assert.equal(Shop.getBalance(), 503);

  r = Shop.recordEvent('block_mine', 3, '2026-12-03');
  assert.equal(r.coinsEarned, 1);
  assert.equal(Shop.getBalance(), 504);

  assert.equal(Shop.recordEvent('mob_kill', 2, '2026-12-03').coinsEarned, 50);
  assert.equal(Shop.recordEvent('boss_kill', 1, '2026-12-03').coinsEarned, 300);
  assert.equal(Shop.recordEvent('advancement', 1, '2026-12-03').coinsEarned, 100);
  assert.equal(Shop.recordEvent('trade', 2, '2026-12-03').coinsEarned, 60);
  assert.equal(Shop.recordEvent('minigame_win', 1, '2026-12-03').coinsEarned, 200);
  assert.equal(Shop.recordEvent('blueprint_publish', 1, '2026-12-03').coinsEarned, 150);

  assert.equal(Shop.getBalance(), 504 + 50 + 300 + 100 + 60 + 200 + 150);

  const bad = Shop.recordEvent('mob_kill', -5, '2026-12-03');
  assert.equal(bad.ok, false);
  assert.equal(bad.coinsEarned, 0);
});

await test('claimFreeStipend adds +1,000 VC anytime without limits', () => {
  const { Shop } = loadShopSandbox();
  const r1 = Shop.claimFreeStipend();
  assert.equal(r1.ok, true);
  assert.equal(r1.coinsEarned, 1000);
  assert.equal(r1.balance, 1500);
  assert.equal(r1.totalFaucetClaims, 1);

  const r2 = Shop.claimFreeStipend();
  assert.equal(r2.balance, 2500);
  assert.equal(r2.totalFaucetClaims, 2);
});

// ---------------------------------------------------------------------------
// 3. Purchases, Insufficient Funds & Daily Deal Discount
// ---------------------------------------------------------------------------
suite('Purchases & Daily Featured Deal');

await test('purchase validates existence, funds, duplicate ownership, and deducts balance', () => {
  const { Shop } = loadShopSandbox();
  // Use a fixed date and find a paid item that is NOT today's daily deal and costs > 500 VC
  const testDate = '2026-12-03';
  const deal = Shop.getDailyDeal(testDate);

  // Unknown item
  const missing = Shop.purchase('nonexistent_item', testDate);
  assert.equal(missing.ok, false);
  assert.equal(missing.reason, 'not_found');

  // Insufficient funds (choose an expensive item > 500 VC that isn't on 50% off deal)
  const expensiveId = deal.itemId === 'cape_warden' ? 'skin_warden_armor' : 'cape_warden';
  const expensivePrice = Shop.getEffectivePrice(expensiveId, testDate);
  assert.ok(expensivePrice > 500);
  const poor = Shop.purchase(expensiveId, testDate);
  assert.equal(poor.ok, false);
  assert.equal(poor.reason, 'insufficient_funds');
  assert.equal(poor.needed, expensivePrice - 500);
  assert.equal(Shop.getBalance(), 500);
  assert.equal(Shop.isOwned(expensiveId), false);

  // Valid regular purchase (non-deal item <= 500 VC)
  const regularId = deal.itemId === 'cape_crimson' ? 'hat_tophat' : 'cape_crimson';
  const regularPrice = Shop.getItem(regularId).price;
  const bought = Shop.purchase(regularId, testDate);
  assert.equal(bought.ok, true);
  assert.equal(bought.wasDailyDeal, false);
  assert.equal(bought.pricePaid, regularPrice);
  assert.equal(Shop.getBalance(), 500 - regularPrice);
  assert.equal(Shop.isOwned(regularId), true);

  // Duplicate purchase rejected without charging
  const dup = Shop.purchase(regularId, testDate);
  assert.equal(dup.ok, false);
  assert.equal(dup.reason, 'already_owned');
  assert.equal(Shop.getBalance(), 500 - regularPrice);
});

await test('daily deal is deterministic per date and applies exact 50% discount on purchase', () => {
  const { Shop } = loadShopSandbox();
  const d1a = Shop.getDailyDeal('2026-12-03');
  const d1b = Shop.getDailyDeal('2026-12-03');
  assert.equal(d1a.itemId, d1b.itemId);
  assert.equal(d1a.discountPercent, 50);
  assert.equal(d1a.salePrice, Math.floor(d1a.originalPrice * 0.5));
  assert.equal(Shop.getEffectivePrice(d1a.itemId, '2026-12-03'), d1a.salePrice);

  // Verify multiple dates vary over a window
  const seen = new Set();
  for (let day = 1; day <= 15; day++) {
    const dd = day < 10 ? `0${day}` : `${day}`;
    seen.add(Shop.getDailyDeal(`2026-12-${dd}`).itemId);
  }
  assert.ok(seen.size >= 5, 'daily deal should rotate across dates');

  // Purchase the daily deal at 50% off
  const res = Shop.purchase(d1a.itemId, '2026-12-03');
  assert.equal(res.ok, true);
  assert.equal(res.wasDailyDeal, true);
  assert.equal(res.pricePaid, d1a.salePrice);
  assert.equal(Shop.getBalance(), 500 - d1a.salePrice);
});

// ---------------------------------------------------------------------------
// 4. Equip / Unequip, Visual Specs & SkinStudio Integration
// ---------------------------------------------------------------------------
suite('Equipping, Visual Specs & Integrations');

await test('equip/unequip enforces ownership, builds renderer specs, and notifies SkinStudio', () => {
  const { Shop, appliedSkins } = loadShopSandbox();
  Shop.claimFreeStipend();
  Shop.claimFreeStipend();
  Shop.claimFreeStipend(); // 3500 VC

  // Unowned equip fails
  assert.equal(Shop.equip('cape_ender').ok, false);
  assert.equal(Shop.equip('cape_ender').reason, 'not_owned');

  // Buy cosmetics across all categories
  assert.equal(Shop.purchase('cape_ender', '2026-12-03').ok, true);
  assert.equal(Shop.purchase('hat_crown', '2026-12-03').ok, true);
  assert.equal(Shop.purchase('trail_rainbow', '2026-12-03').ok, true);
  assert.equal(Shop.purchase('skin_cyber_samurai', '2026-12-03').ok, true);
  assert.equal(Shop.purchase('emote_backflip', '2026-12-03').ok, true);
  assert.equal(Shop.purchase('bp_grand_castle', '2026-12-03').ok, true);

  // Blueprint is unlocked, not equippable
  assert.equal(Shop.isBlueprintUnlocked('bp_grand_castle'), true);
  assert.equal(Shop.isBlueprintUnlocked('grand_castle'), true);
  assert.equal(Shop.getUnlockedBlueprints().length, 1);
  assert.equal(Shop.equip('bp_grand_castle').reason, 'not_equippable');

  // Equip each wearable & emote
  assert.equal(Shop.equip('cape_ender').ok, true);
  assert.equal(Shop.equip('hat_crown').ok, true);
  assert.equal(Shop.equip('trail_rainbow').ok, true);
  assert.equal(Shop.equip('skin_cyber_samurai').ok, true);
  assert.equal(Shop.equip('emote_backflip').ok, true);

  assert.deepEqual(appliedSkins, ['cyber_samurai']);

  const eq = Shop.getEquipped();
  assert.equal(eq.cape, 'cape_ender');
  assert.equal(eq.hat, 'hat_crown');
  assert.equal(eq.trail, 'trail_rainbow');
  assert.equal(eq.skin, 'skin_cyber_samurai');
  assert.deepEqual(Array.from(eq.emoteWheel), ['emote_wave', 'emote_backflip']);

  // Visual specs for renderer.js & multiplayer.js
  assert.equal(eq.specs.cape.pattern, 'dragon_scales');
  assert.equal(eq.specs.cape.primaryColor, '#18181b');
  assert.equal(eq.specs.hat.geometryType, 'crown');
  assert.equal(eq.specs.trail.style, 'music_note');
  assert.equal(eq.specs.skin.skinId, 'cyber_samurai');
  assert.equal(eq.specs.emotes.length, 2);
  assert.deepEqual(Shop.getVisualSpec('hat_crown').geometryType, 'crown');

  // Unequip by slot name and by item ID
  assert.equal(Shop.unequip('cape').ok, true);
  assert.equal(Shop.getEquipped().cape, null);
  assert.equal(Shop.unequip('hat_crown').ok, true);
  assert.equal(Shop.getEquipped().hat, null);
  assert.equal(Shop.unequip('emote_backflip').ok, true);
  assert.deepEqual(Array.from(Shop.getEquipped().emoteWheel), ['emote_wave']);
});

// ---------------------------------------------------------------------------
// 5. Daily Quests & Daily Login Streak
// ---------------------------------------------------------------------------
suite('Daily Quests & Login Streak');

await test('daily quests are deterministic (4/day), track progress via recordEvent, and claim once', () => {
  const { Shop } = loadShopSandbox();
  const dateKey = '2026-12-03';
  const q1 = Shop.getDailyQuests(dateKey);
  const q2 = Shop.getDailyQuests(dateKey);
  assert.equal(q1.length, 4);
  assert.deepEqual(q1.map((q) => q.id), q2.map((q) => q.id));

  // Pick the mining quest (bucket 0)
  const mineQuest = q1.find((q) => q.eventType === 'block_mine');
  assert.ok(mineQuest, 'should include a mining quest');

  // Cannot claim before completion
  const early = Shop.claimQuest(mineQuest.id, dateKey);
  assert.equal(early.ok, false);
  assert.equal(early.reason, 'incomplete');

  // Progress partway
  Shop.recordEvent('block_mine', 10, dateKey);
  let refreshed = Shop.getDailyQuests(dateKey).find((q) => q.id === mineQuest.id);
  assert.equal(refreshed.progress, 10);
  assert.equal(refreshed.completed, false);

  // Finish the quest
  const finishRes = Shop.recordEvent('block_mine', mineQuest.target, dateKey);
  assert.ok(finishRes.completedQuestIds.includes(mineQuest.id));

  const balBeforeClaim = Shop.getBalance();
  const claimRes = Shop.claimQuest(mineQuest.id, dateKey);
  assert.equal(claimRes.ok, true);
  assert.equal(claimRes.coinsEarned, mineQuest.reward);
  assert.equal(Shop.getBalance(), balBeforeClaim + mineQuest.reward);

  // Second claim rejected
  const dupClaim = Shop.claimQuest(mineQuest.id, dateKey);
  assert.equal(dupClaim.ok, false);
  assert.equal(dupClaim.reason, 'already_claimed');

  // Next day resets quest progress cleanly
  const nextDayQuests = Shop.getDailyQuests('2026-12-04');
  assert.equal(nextDayQuests.length, 4);
  for (const q of nextDayQuests) {
    assert.equal(q.progress, 0);
    assert.equal(q.claimed, false);
  }
});

await test('daily login streak progresses Day 1 (+250) -> Day 7 (+1000), blocks double claim, resets on missed day', () => {
  const { Shop } = loadShopSandbox();
  const expected = [250, 350, 450, 600, 750, 850, 1000, 1000];
  let expectedBal = 500;

  for (let i = 0; i < expected.length; i++) {
    const dayStr = `2026-12-${String(i + 1).padStart(2, '0')}`;
    const res = Shop.claimDailyBonus(dayStr);
    assert.equal(res.ok, true, `day ${i + 1} claim should succeed`);
    assert.equal(res.streak, i + 1);
    assert.equal(res.coinsEarned, expected[i]);
    expectedBal += expected[i];
    assert.equal(Shop.getBalance(), expectedBal);

    // Same-day second claim blocked
    const dup = Shop.claimDailyBonus(dayStr);
    assert.equal(dup.ok, false);
    assert.equal(dup.reason, 'already_claimed');
  }

  // Skip a day (jump from Dec 8 -> Dec 10) => streak resets to Day 1 (+250 VC)
  const afterGap = Shop.claimDailyBonus('2026-12-10');
  assert.equal(afterGap.ok, true);
  assert.equal(afterGap.streak, 1);
  assert.equal(afterGap.coinsEarned, 250);
  assert.equal(Shop.getBalance(), expectedBal + 250);
});

// ---------------------------------------------------------------------------
// 6. Serialization, Hydration & Persistence Round-Trip
// ---------------------------------------------------------------------------
suite('Persistence & Sync Serialization');

await test('serializeState / hydrateState round-trips completely and sanitizes untrusted remote payloads', () => {
  const s1 = loadShopSandbox();
  s1.Shop.claimDailyBonus('2026-12-03');
  s1.Shop.claimFreeStipend();
  s1.Shop.purchase('cape_starlight', '2026-12-03');
  s1.Shop.purchase('hat_wizard', '2026-12-03');
  s1.Shop.equip('cape_starlight');
  s1.Shop.equip('hat_wizard');
  s1.Shop.recordEvent('block_mine', 13, '2026-12-03');

  const snapshot = s1.Shop.serializeState();
  const rawStored = s1.localStorage.getItem('openvoxel_shop_v1');
  assert.ok(rawStored);

  // Hydrate into a brand new sandbox
  const s2 = loadShopSandbox();
  let changeEvents = 0;
  const unsub = s2.Shop.subscribe(() => { changeEvents++; });
  s2.Shop.hydrateState(snapshot);
  assert.equal(changeEvents, 1);

  assert.equal(s2.Shop.getBalance(), s1.Shop.getBalance());
  assert.deepEqual(Array.from(s2.Shop.getOwned()), Array.from(s1.Shop.getOwned()));
  assert.equal(s2.Shop.getEquipped().cape, 'cape_starlight');
  assert.equal(s2.Shop.getEquipped().hat, 'hat_wizard');
  assert.equal(s2.Shop.serializeState().counters.blockMineCarry, 3);
  assert.equal(s2.Shop.serializeState().streak.count, 1);

  // Sanitization of corrupted/untrusted remote payload
  s2.Shop.hydrateState({
    coins: -999,
    owned: ['fake_item', 'cape_crimson'],
    equipped: {
      cape: 'cape_warden', // not owned -> must be nulled
      hat: 'hat_crown', // not owned -> must be nulled
      emoteWheel: ['emote_backflip', 'emote_wave'], // backflip not owned -> stripped
    },
  });
  const sanitized = s2.Shop.serializeState();
  assert.equal(sanitized.coins, 500, 'negative coins fallback to default');
  assert.equal(s2.Shop.isOwned('fake_item'), false);
  assert.equal(s2.Shop.isOwned('cape_crimson'), true);
  assert.equal(s2.Shop.isOwned('emote_wave'), true);
  assert.equal(sanitized.equipped.cape, null);
  assert.equal(sanitized.equipped.hat, null);
  assert.deepEqual(Array.from(sanitized.equipped.emoteWheel), ['emote_wave']);

  unsub();
  const prevEvents = changeEvents;
  s2.Shop.claimFreeStipend();
  assert.equal(changeEvents, prevEvents, 'unsubscribed listener should not fire');
});

// ---------------------------------------------------------------------------
// 7. Self-Contained UI Mount
// ---------------------------------------------------------------------------
suite('Self-Contained Shop UI');

await test('mount renders modal, switches tabs, handles faucet/buy/equip/unequip/quests, emits onChange, and unmounts cleanly', () => {
  const { Shop } = loadShopSandbox();
  const { doc, makeContainer } = createMockDom();
  const container = makeContainer();

  const onChangeStates = [];
  let closed = false;

  const handle = Shop.mount(container, {
    onChange(st) { onChangeStates.push(st); },
    onClose() { closed = true; },
  });

  assert.ok(doc.getElementById('ov-shop-styles'), 'scoped CSS injected into document.head');
  assert.ok(container.innerHTML.includes('VOXEL MARKET'));
  assert.ok(container.innerHTML.includes('100% Free Fake Currency - Earn by Playing'));
  assert.ok(container.innerHTML.includes('DAILY FEATURED DEAL - 50% OFF'));
  assert.ok(container.innerHTML.includes('<svg'), 'renders SVG artwork');

  // Switch to Capes tab
  container.dispatchClick({ 'data-shop-tab': 'cape' });
  assert.ok(container.innerHTML.includes('Royal Crimson'));
  assert.ok(container.innerHTML.includes('Deep Dark Sculk'));

  // Tap Faucet button
  container.dispatchClick({ 'data-shop-action': 'faucet' });
  assert.equal(Shop.getBalance(), 1500);
  assert.ok(onChangeStates.length >= 1);

  // Buy & Equip cape_warden via UI action
  container.dispatchClick({ 'data-shop-action': 'buy', 'data-item-id': 'cape_warden' });
  assert.equal(Shop.isOwned('cape_warden'), true);
  container.dispatchClick({ 'data-shop-action': 'equip', 'data-item-id': 'cape_warden' });
  assert.equal(Shop.getEquipped().cape, 'cape_warden');
  assert.ok(container.innerHTML.includes('EQUIPPED'));

  // Unequip via UI action
  container.dispatchClick({ 'data-shop-action': 'unequip', 'data-item-id': 'cape_warden' });
  assert.equal(Shop.getEquipped().cape, null);

  // Switch to Quests tab & claim daily bonus
  container.dispatchClick({ 'data-shop-tab': 'quests' });
  assert.ok(container.innerHTML.includes('Daily Login Streak'));
  assert.ok(container.innerHTML.includes('Daily Quests'));
  container.dispatchClick({ 'data-shop-action': 'claim-daily' });
  assert.equal(Shop.serializeState().streak.count, 1);

  // Close callback
  container.dispatchClick({ 'data-shop-action': 'close' });
  assert.equal(closed, true);

  // Unmount removes listener & clears container
  handle.unmount();
  assert.equal(container._listenerCount('click'), 0);
  assert.equal(container.innerHTML, '');
});

// ---------------------------------------------------------------------------
// Summary
// ---------------------------------------------------------------------------
const passed = results.filter((r) => r.ok).length;
const failed = results.filter((r) => !r.ok).length;
process.stdout.write(`\n========================================\n`);
process.stdout.write(`Voxel Market v4 Tests: ${passed} passed, ${failed} failed (total ${results.length})\n`);
process.stdout.write(`========================================\n`);

if (failed > 0) {
  process.exit(1);
}
