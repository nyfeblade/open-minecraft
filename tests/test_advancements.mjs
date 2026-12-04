#!/usr/bin/env node
/**
 * OpenVoxel v4 — Production Minecraft Advancements & Interactive Recipe Book Test Suite
 *
 * Usage: node tests/test_advancements.mjs
 */

import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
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
    clear() { map.clear(); }
  };
}

function loadSandbox() {
  const localStorage = createMockLocalStorage();
  const audioCalls = [];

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
    Promise,
    Uint8Array,
    Uint16Array,
    Uint32Array,
    Int8Array,
    Int16Array,
    Int32Array,
    Float32Array,
    Float64Array,
    isNaN,
    isFinite,
    parseInt,
    parseFloat,
    localStorage,
    performance: { now: () => Date.now() }
  };
  sandbox.window = sandbox;
  sandbox.self = sandbox;
  sandbox.globalThis = sandbox;
  sandbox.MC = {
    Audio: {
      playToastAdvancement(isChallenge) {
        audioCalls.push({ fn: 'playToastAdvancement', isChallenge: !!isChallenge });
      },
      playClick() {
        audioCalls.push({ fn: 'playClick' });
      }
    }
  };

  const ctx = vm.createContext(sandbox);
  const files = ['registry.js', 'inventory.js', 'advancements.js'];
  for (const file of files) {
    const code = fs.readFileSync(path.join(SRC, file), 'utf8');
    vm.runInContext(code, ctx, { filename: `src/${file}` });
  }

  return { MC: ctx.MC, localStorage, audioCalls, sandbox: ctx };
}

const { MC, localStorage, audioCalls } = loadSandbox();
const B = MC.BLOCKS;
const I = MC.ITEMS;
const Adv = MC.Advancements;
const RB = MC.RecipeBook;
const plain = (v) => JSON.parse(JSON.stringify(v));

const results = [];
let currentSuite = '';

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

function suite(name) {
  currentSuite = name;
  process.stdout.write(`\n=== ${name} ===\n`);
}

// ===========================================================================
// 1. ADVANCEMENTS CATALOG, TREE GRAPH & REGISTRY VALIDATION
// ===========================================================================
suite('1. Advancements Catalog, Tree Integrity & Registry IDs');

await test('40+ authentic advancements across 5 classic tabs with valid schemas and registry item IDs', () => {
  assert.ok(Adv, 'MC.Advancements must be defined');
  assert.equal(Adv.TABS.length, 5, 'Expected 5 classic Minecraft tabs');
  assert.deepEqual(
    plain(Adv.TABS.map((t) => t.id)),
    ['story', 'nether', 'end', 'adventure', 'husbandry']
  );

  assert.ok(Adv.LIST.length >= 40, `Expected at least 40 advancements, got ${Adv.LIST.length}`);

  const tabSet = new Set(Adv.TABS.map((t) => t.id));
  const idSet = new Set();
  const coordsByTab = new Map();
  const rootsByTab = new Map();

  for (const tab of Adv.TABS) {
    assert.ok(MC.Registry.getItemInfo(tab.iconItem), `Tab ${tab.id} iconItem ${tab.iconItem} must exist in registry`);
    coordsByTab.set(tab.id, new Set());
    rootsByTab.set(tab.id, 0);
  }

  for (const adv of Adv.LIST) {
    assert.ok(typeof adv.id === 'string' && adv.id.length > 0, 'Advancement id must be non-empty string');
    assert.equal(idSet.has(adv.id), false, `Duplicate advancement id: ${adv.id}`);
    idSet.add(adv.id);

    assert.ok(tabSet.has(adv.tab), `Invalid tab "${adv.tab}" on ${adv.id}`);
    assert.ok(typeof adv.title === 'string' && adv.title.length > 0, `Missing title on ${adv.id}`);
    assert.ok(typeof adv.description === 'string' && adv.description.length > 0, `Missing description on ${adv.id}`);
    assert.equal(adv.desc, adv.description, `desc alias must match description on ${adv.id}`);

    assert.ok(
      adv.frame === 'task' || adv.frame === 'goal' || adv.frame === 'challenge',
      `Invalid frame "${adv.frame}" on ${adv.id}`
    );
    assert.equal(adv.challenge, adv.frame === 'challenge', `challenge boolean must match frame on ${adv.id}`);

    assert.ok(typeof adv.xpReward === 'number' && adv.xpReward > 0 && Number.isInteger(adv.xpReward), `Invalid xpReward on ${adv.id}`);
    assert.ok(typeof adv.x === 'number' && typeof adv.y === 'number', `Missing x/y coords on ${adv.id}`);

    const coordKey = `${adv.x},${adv.y}`;
    const tabCoords = coordsByTab.get(adv.tab);
    assert.equal(tabCoords.has(coordKey), false, `Overlapping tree coord (${coordKey}) in tab ${adv.tab} on ${adv.id}`);
    tabCoords.add(coordKey);

    assert.equal(adv.iconItem, adv.iconId, `iconItem and iconId must match on ${adv.id}`);
    const itemInfo = MC.Registry.getItemInfo(adv.iconItem);
    assert.ok(itemInfo, `Invalid registry iconItem ${adv.iconItem} on advancement ${adv.id}`);

    if (adv.parent === null) {
      rootsByTab.set(adv.tab, rootsByTab.get(adv.tab) + 1);
    }
  }

  for (const tab of Adv.TABS) {
    assert.equal(rootsByTab.get(tab.id), 1, `Tab ${tab.id} must have exactly 1 root advancement`);
  }
});

await test('all parent links resolve within the same tab and form strictly acyclic trees', () => {
  for (const adv of Adv.LIST) {
    if (adv.parent !== null) {
      const parent = Adv.getById(adv.parent);
      assert.ok(parent, `Advancement ${adv.id} references missing parent "${adv.parent}"`);
      assert.equal(parent.tab, adv.tab, `Parent ${parent.id} (${parent.tab}) must be in same tab as ${adv.id} (${adv.tab})`);
      assert.ok(parent.x < adv.x, `Tree should flow left-to-right: ${parent.id}(x=${parent.x}) -> ${adv.id}(x=${adv.x})`);
    }

    // Cycle detection by walking parent chain
    const visited = new Set([adv.id]);
    let cur = adv.parent ? Adv.getById(adv.parent) : null;
    let depth = 0;
    while (cur) {
      assert.equal(visited.has(cur.id), false, `Cycle detected at ${cur.id} starting from ${adv.id}`);
      visited.add(cur.id);
      cur = cur.parent ? Adv.getById(cur.parent) : null;
      depth++;
      assert.ok(depth < 30, `Unexpectedly deep tree on ${adv.id}`);
    }

    const prereqs = Adv.getPrerequisites(adv.id);
    assert.equal(prereqs.length, depth, `getPrerequisites length mismatch on ${adv.id}`);
  }
});

await test('all required iconic Minecraft advancements & legacy v3 IDs are present', () => {
  const requiredTitles = [
    'Minecraft', 'Stone Age', 'Getting an Upgrade', 'Acquire Hardware', 'Suit Up',
    'Hot Stuff', "Isn't It Iron Pick", 'Not Today, Thank You', 'Ice Bucket Challenge',
    'Diamonds!', 'Cover Me with Diamonds', 'Enchanter', 'We Need to Go Deeper', 'The End?',
    'Nether', 'Return to Sender', 'A Terrible Fortress', 'Into Fire', 'Local Brewery',
    'Hidden in the Depths', 'Cover Me in Debris', 'Withering Heights',
    'The End', 'Free the End', 'The Next Generation', "Sky's the Limit",
    'Adventure', 'Monster Hunter', 'Take Aim', 'What a Deal!', 'Hired Help',
    'Sneak 100', 'It Spreads', 'Sound of Silence', 'Master Builder', 'Social Butterfly',
    'Husbandry', 'The Parrots and the Bats', 'A Seedy Place', 'Fishy Business',
    'Best Friends Forever', 'A Balanced Diet'
  ];
  const titles = new Set(Adv.LIST.map((a) => a.title));
  for (const title of requiredTitles) {
    assert.ok(titles.has(title), `Missing required advancement title: "${title}"`);
  }

  const legacyIds = [
    'root', 'mine_wood', 'craft_bench', 'craft_pickaxe', 'upgrade_tools',
    'craft_furnace', 'smelt_iron', 'mine_diamond', 'equip_armor', 'enchant_item',
    'anvil_use', 'enter_nether', 'find_fortress', 'get_blaze_rod', 'brew_potion',
    'summon_wither', 'kill_wither', 'follow_ender_eye', 'enter_end', 'kill_dragon',
    'dragon_egg', 'equip_elytra', 'kill_mob', 'shoot_bow', 'trade_villager',
    'ride_minecart', 'play_jukebox', 'tame_wolf', 'breed_animal', 'catch_fish'
  ];
  for (const id of legacyIds) {
    assert.ok(Adv.getById(id), `Missing legacy advancement ID: "${id}"`);
  }
});

// ===========================================================================
// 2. EVENT TRIGGERS, DEDUPLICATION, XP REWARDS & TOAST QUEUE
// ===========================================================================
suite('2. Event Triggers, Deduplication, XP Rewards & Toast Queue');

await test('all onEvent() event types unlock correct advancements without duplicates', () => {
  Adv.configure({ autoPersist: false });
  Adv.reset();
  audioCalls.length = 0;

  const xpAwards = [];
  Adv.setXpHandler((amount, adv) => xpAwards.push({ amount, id: adv.id }));

  // Block broken & crafted
  Adv.onEvent('block_broken', { blockId: B.OAK_LOG });
  assert.equal(Adv.isUnlocked('root'), true);
  assert.equal(Adv.isUnlocked('mine_wood'), true);

  Adv.onEvent('block_broken', { blockId: B.STONE });
  assert.equal(Adv.isUnlocked('stone_age'), true);

  Adv.onEvent('item_crafted', { id: I.IRON_PICKAXE });
  assert.equal(Adv.isUnlocked('craft_pickaxe'), true);
  assert.equal(Adv.isUnlocked('upgrade_tools'), true);
  assert.equal(Adv.isUnlocked('iron_pickaxe'), true);

  // Duplicate event must NOT re-trigger or double-award XP
  const xpBeforeDup = Adv.getTotalXpEarned();
  const toastsBeforeDup = Adv.getPendingToastCount();
  const dupRes = Adv.onEvent('item_crafted', { id: I.IRON_PICKAXE });
  assert.equal(dupRes.length, 0, 'Duplicate event must return empty newly-unlocked list');
  assert.equal(Adv.getTotalXpEarned(), xpBeforeDup, 'Duplicate event must not award XP again');
  assert.equal(Adv.getPendingToastCount(), toastsBeforeDup, 'Duplicate event must not enqueue duplicate toast');

  // Shield, enchanting, dimensions
  Adv.onEvent('shield_blocked');
  assert.equal(Adv.isUnlocked('shield_block'), true);

  Adv.onEvent('item_enchanted', { itemId: I.DIAMOND_SWORD });
  assert.equal(Adv.isUnlocked('enchant_item'), true);

  Adv.onEvent('dimension_changed', { dimension: 'nether' });
  assert.equal(Adv.isUnlocked('enter_nether'), true);
  assert.equal(Adv.isUnlocked('nether_root'), true);

  Adv.onEvent('dimension_changed', { dimension: 'end' });
  assert.equal(Adv.isUnlocked('enter_end'), true);
  assert.equal(Adv.isUnlocked('end_root'), true);

  // Mob kills (hostile, bow, ghast return to sender, warden, dragon, wither)
  Adv.onEvent('mob_killed', { type: 'zombie', weapon: 'bow' });
  assert.equal(Adv.isUnlocked('adventure_root'), true);
  assert.equal(Adv.isUnlocked('kill_mob'), true);
  assert.equal(Adv.isUnlocked('shoot_bow'), true);

  Adv.onEvent('mob_killed', { type: 'ghast', deflectedFireball: true });
  assert.equal(Adv.isUnlocked('return_to_sender'), true);

  Adv.onEvent('mob_killed', { type: 'warden' });
  assert.equal(Adv.isUnlocked('sneak_100'), true);
  assert.equal(Adv.isUnlocked('it_spreads'), true);
  assert.equal(Adv.isUnlocked('sound_of_silence'), true);

  Adv.onEvent('mob_killed', { type: 'ender_dragon' });
  assert.equal(Adv.isUnlocked('kill_dragon'), true);

  Adv.onEvent('mob_killed', { type: 'wither' });
  assert.equal(Adv.isUnlocked('summon_wither'), true);
  assert.equal(Adv.isUnlocked('kill_wither'), true);

  // Adventure & Social events
  Adv.onEvent('villager_traded');
  assert.equal(Adv.isUnlocked('trade_villager'), true);

  Adv.onEvent('block_placed', { blockId: B.IRON_BLOCK, summonedGolem: true });
  assert.equal(Adv.isUnlocked('hired_help'), true);

  Adv.onEvent('blueprint_pasted', { name: 'Cozy Oak Cottage' });
  assert.equal(Adv.isUnlocked('master_builder'), true);

  Adv.onEvent('multiplayer_joined', { room: 'ABCD' });
  assert.equal(Adv.isUnlocked('social_butterfly'), true);

  // Husbandry events including 5-food Balanced Diet tracking
  Adv.onEvent('animal_bred', { type: 'cow' });
  assert.equal(Adv.isUnlocked('husbandry_root'), true);
  assert.equal(Adv.isUnlocked('breed_animal'), true);

  Adv.onEvent('animal_tamed', { type: 'wolf' });
  assert.equal(Adv.isUnlocked('tame_wolf'), true);

  Adv.onEvent('crop_planted', { blockId: B.WHEAT });
  assert.equal(Adv.isUnlocked('seedy_place'), true);

  Adv.onEvent('fish_caught', { itemId: I.RAW_COD });
  assert.equal(Adv.isUnlocked('catch_fish'), true);

  // Eating same food twice should not count twice
  Adv.onEvent('food_eaten', { itemId: I.APPLE });
  Adv.onEvent('food_eaten', { itemId: I.APPLE });
  Adv.onEvent('food_eaten', { itemId: I.BREAD });
  Adv.onEvent('food_eaten', { itemId: I.COOKED_BEEF });
  Adv.onEvent('food_eaten', { itemId: I.CARROT });
  assert.equal(Adv.isUnlocked('balanced_diet'), false, '4 unique foods must not unlock A Balanced Diet yet');
  Adv.onEvent('food_eaten', { itemId: I.GOLDEN_APPLE });
  assert.equal(Adv.isUnlocked('balanced_diet'), true, '5th unique food must unlock A Balanced Diet');

  // Verify exact XP reward sum matches callback sum
  const sumFromCallback = xpAwards.reduce((acc, x) => acc + x.amount, 0);
  assert.equal(Adv.getTotalXpEarned(), sumFromCallback, 'Total XP earned must equal sum of xpHandler callbacks');
  assert.ok(sumFromCallback > 500, `Expected substantial XP total, got ${sumFromCallback}`);
  assert.ok(audioCalls.some((c) => c.fn === 'playToastAdvancement' && c.isChallenge === true), 'Challenge fanfare must fire');
  assert.ok(audioCalls.some((c) => c.fn === 'playToastAdvancement' && c.isChallenge === false), 'Standard chime must fire');

  Adv.setXpHandler(null);
});

await test('checkInventory() automatically grants item-based advancements', () => {
  Adv.reset();
  const inv = new MC.Inventory();
  inv.addItem(B.COBBLESTONE, 12);
  inv.addItem(I.IRON_INGOT, 5);
  inv.addItem(I.LAVA_BUCKET, 1);
  inv.addItem(B.OBSIDIAN, 10);
  inv.addItem(I.DIAMOND, 3);
  inv.addItem(I.BLAZE_ROD, 2);
  inv.addItem(B.DRAGON_EGG, 1);
  inv.addItem(I.ELYTRA, 1);

  const newly = Adv.checkInventory(inv);
  assert.ok(newly.includes('root'));
  assert.ok(newly.includes('stone_age'));
  assert.ok(newly.includes('smelt_iron'));
  assert.ok(newly.includes('hot_stuff'));
  assert.ok(newly.includes('obsidian'));
  assert.ok(newly.includes('mine_diamond'));
  assert.ok(newly.includes('get_blaze_rod'));
  assert.ok(newly.includes('dragon_egg'));
  assert.ok(newly.includes('equip_elytra'));

  // Full diamond armor set triggers Cover Me with Diamonds + Cover Me in Debris
  assert.equal(Adv.isUnlocked('cover_me_in_debris'), false);
  inv.addItem(I.DIAMOND_HELMET, 1);
  inv.addItem(I.DIAMOND_CHESTPLATE, 1);
  inv.addItem(I.DIAMOND_LEGGINGS, 1);
  inv.addItem(I.DIAMOND_BOOTS, 1);
  Adv.onEvent('inventory_changed', { inventory: inv });
  assert.equal(Adv.isUnlocked('diamond_armor'), true);
  assert.equal(Adv.isUnlocked('cover_me_in_debris'), true);
});

await test('toast queue maintains strict FIFO ordering and authentic frame headers', () => {
  Adv.reset();
  Adv.unlock('stone_age');      // task -> "Advancement Made!"
  Adv.unlock('diamond_armor');  // goal -> "Goal Reached!"
  Adv.unlock('kill_dragon');    // challenge -> "Challenge Complete!"

  assert.equal(Adv.getPendingToastCount(), 3);
  assert.equal(Adv.peekToast().id, 'stone_age');

  const t1 = Adv.popToast();
  const t2 = Adv.popToast();
  const t3 = Adv.popToast();
  assert.equal(Adv.popToast(), null);

  assert.equal(t1.id, 'stone_age');
  assert.equal(t1.header, 'Advancement Made!');
  assert.equal(t1.frame, 'task');

  assert.equal(t2.id, 'diamond_armor');
  assert.equal(t2.header, 'Goal Reached!');
  assert.equal(t2.frame, 'goal');

  assert.equal(t3.id, 'kill_dragon');
  assert.equal(t3.header, 'Challenge Complete!');
  assert.equal(t3.frame, 'challenge');
});

// ===========================================================================
// 3. PERSISTENCE (SERIALIZE/DESERIALIZE & PER-WORLD LOCALSTORAGE)
// ===========================================================================
suite('3. Persistence (Serialize/Deserialize & Per-World Storage)');

await test('serialize/deserialize round-trip preserves timestamps, XP, and food stats', () => {
  Adv.configure({ autoPersist: false });
  Adv.reset();
  Adv.setWorldId('world_alpha', false);
  Adv.unlock('root', { timestamp: 1700000001000 });
  Adv.unlock('mine_diamond', { timestamp: 1700000005500 });
  Adv.onEvent('food_eaten', { itemId: I.APPLE });
  Adv.onEvent('food_eaten', { itemId: I.BREAD });

  const snapshot = Adv.serialize();
  assert.equal(snapshot.version, 2);
  assert.equal(snapshot.worldId, 'world_alpha');
  assert.equal(snapshot.unlocked.root, 1700000001000);
  assert.equal(snapshot.unlocked.mine_diamond, 1700000005500);
  assert.equal(snapshot.stats.eatenFoods.length, 2);
  const expectedXp = snapshot.totalXpEarned;

  Adv.reset();
  assert.equal(Adv.getUnlockedCount(), 0);
  assert.equal(Adv.getTotalXpEarned(), 0);

  Adv.deserialize(snapshot);
  assert.equal(Adv.isUnlocked('root'), true);
  assert.equal(Adv.isUnlocked('mine_diamond'), true);
  assert.equal(Adv.getProgress().byId.mine_diamond, 1700000005500);
  assert.equal(Adv.getTotalXpEarned(), expectedXp);
  assert.equal(Adv.getProgress().eatenFoodsCount, 2);
});

await test('localStorage isolates advancements per worldId cleanly', () => {
  localStorage.clear();
  Adv.configure({ autoPersist: true });

  Adv.setWorldId('survival_one', true);
  assert.equal(Adv.getUnlockedCount(), 0);
  Adv.unlock('stone_age');
  Adv.unlock('mine_diamond');
  assert.equal(Adv.getUnlockedCount(), 2);

  // Switch to second world -> starts clean
  Adv.setWorldId('skyblock_two', true);
  assert.equal(Adv.getUnlockedCount(), 0);
  Adv.unlock('master_builder');
  assert.equal(Adv.isUnlocked('master_builder'), true);
  assert.equal(Adv.isUnlocked('mine_diamond'), false);

  // Switch back to first world -> restores exact state
  Adv.setWorldId('survival_one', true);
  assert.equal(Adv.isUnlocked('stone_age'), true);
  assert.equal(Adv.isUnlocked('mine_diamond'), true);
  assert.equal(Adv.isUnlocked('master_builder'), false);

  Adv.configure({ autoPersist: false });
});

// ===========================================================================
// 4. INTERACTIVE CRAFTING RECIPE BOOK (MC.RecipeBook)
// ===========================================================================
suite('4. Interactive Crafting Recipe Book (MC.RecipeBook)');

await test('reads real MC.RECIPES, deduplicates _mirror entries, and filters 2x2 vs 3x3 grids accurately', () => {
  assert.ok(RB, 'MC.RecipeBook must be defined');
  assert.equal(RB.CATEGORIES.length, 5);
  assert.deepEqual(
    plain(RB.CATEGORIES.map((c) => c.id)),
    ['all', 'tools_combat', 'building', 'redstone', 'misc']
  );

  const all = RB.getAllRecipes();
  assert.ok(all.length >= 100, `Expected 100+ deduplicated recipes, got ${all.length}`);
  assert.equal(
    all.some((r) => typeof r.id === 'string' && r.id.endsWith('_mirror')),
    false,
    'Mirror recipes must be deduplicated'
  );

  const list2x2 = RB.getRecipes({ gridSize: 2 });
  const list3x3 = RB.getRecipes({ gridSize: 3 });
  assert.ok(list2x2.length > 15, `Expected 15+ 2x2 recipes, got ${list2x2.length}`);
  assert.ok(list3x3.length > list2x2.length + 50, '3x3 grid must unlock many more recipes than 2x2');

  const ids2 = new Set(list2x2.map((e) => e.id));
  const ids3 = new Set(list3x3.map((e) => e.id));

  // Must fit in 2x2
  assert.ok(ids2.has('oak_planks'));
  assert.ok(ids2.has('sticks'));
  assert.ok(ids2.has('crafting_table'));
  assert.ok(ids2.has('torch'));
  assert.ok(ids2.has('lever'));

  // Must NOT fit in 2x2, MUST fit in 3x3
  assert.equal(ids2.has('furnace'), false, 'furnace requires 3x3 table');
  assert.equal(ids2.has('wood_pickaxe'), false, 'wood_pickaxe requires 3x3 table');
  assert.equal(ids2.has('iron_sword'), false, 'iron_sword requires 3x3 table');
  assert.equal(ids2.has('piston'), false, 'piston requires 3x3 table');
  assert.equal(ids2.has('hopper'), false, 'hopper requires 3x3 table');
  assert.ok(ids3.has('furnace'));
  assert.ok(ids3.has('wood_pickaxe'));
  assert.ok(ids3.has('iron_sword'));
  assert.ok(ids3.has('piston'));
  assert.ok(ids3.has('hopper'));
});

await test('category filtering, search filtering, and Showing Craftable filtering work accurately', () => {
  const inv = new MC.Inventory();
  inv.addItem(B.OAK_LOG, 4);
  inv.addItem(B.OAK_PLANKS, 8);
  inv.addItem(I.STICK, 4);
  inv.addItem(I.COAL, 2);
  inv.addItem(B.COBBLESTONE, 8);

  // Every non-all category must return real recipes in 3x3
  for (const cat of ['tools_combat', 'building', 'redstone', 'misc']) {
    const catEntries = RB.getRecipes({ inventory: inv, gridSize: 3, category: cat });
    assert.ok(catEntries.length >= 5, `Category "${cat}" should have at least 5 recipes, got ${catEntries.length}`);
    for (const e of catEntries) {
      assert.equal(e.category, cat, `Recipe ${e.id} returned under wrong category`);
    }
  }

  // Search filtering
  const pickaxes = RB.getRecipes({ inventory: inv, gridSize: 3, search: 'pickaxe' });
  assert.ok(pickaxes.length >= 4, 'Search "pickaxe" should match all 4 pickaxes');
  for (const e of pickaxes) {
    assert.ok(e.name.toLowerCase().includes('pickaxe'));
  }

  // Craftable-only filtering in 2x2 vs 3x3
  const craftable2 = RB.getRecipes({ inventory: inv, gridSize: 2, craftableOnly: true });
  const c2Ids = new Set(craftable2.map((e) => e.id));
  assert.ok(c2Ids.has('oak_planks'));
  assert.ok(c2Ids.has('sticks'));
  assert.ok(c2Ids.has('crafting_table'));
  assert.ok(c2Ids.has('torch'));
  assert.equal(c2Ids.has('furnace'), false, 'furnace cannot be craftable in 2x2');
  for (const e of craftable2) assert.equal(e.craftable, true);

  const craftable3 = RB.getRecipes({ inventory: inv, gridSize: 3, craftableOnly: true });
  const c3Ids = new Set(craftable3.map((e) => e.id));
  assert.ok(c3Ids.has('furnace'), '8 cobblestone must make furnace craftable in 3x3');
  assert.ok(c3Ids.has('stone_pickaxe'), 'cobblestone + sticks must make stone_pickaxe craftable in 3x3');
  assert.equal(c3Ids.has('diamond_pickaxe'), false, 'diamond_pickaxe must not be craftable without diamonds');
});

await test('one-click fillGrid() returns existing grid items, pulls ingredients cleanly, and matches MC.Crafting', () => {
  const inv = new MC.Inventory();
  inv.addItem(B.OAK_PLANKS, 10);
  inv.addItem(I.STICK, 4);
  inv.addItem(B.COBBLESTONE, 5);

  // Pre-seed 3x3 crafting grid with existing stray items (2 dirt + 1 plank)
  const grid = new Array(9).fill(null);
  grid[0] = MC.Inventory.makeSlot(B.DIRT, 2);
  grid[4] = MC.Inventory.makeSlot(B.OAK_PLANKS, 1);

  let callbackResult = null;
  const fillRes = RB.fillGrid('wood_pickaxe', inv, grid, 3, {
    shift: false,
    onUpdate(res) { callbackResult = res; }
  });

  assert.equal(fillRes.ok, true, 'fillGrid should succeed for wood_pickaxe');
  assert.equal(fillRes.filledCount, 1);
  assert.equal(fillRes.output.id, I.WOOD_PICKAXE);
  assert.equal(fillRes.output.count, 1);
  assert.equal(fillRes.returnedItems.length, 2, 'Both pre-existing grid items must be returned');
  assert.ok(callbackResult && callbackResult.ok === true, 'onUpdate callback must be called');

  // Verify stray Dirt was returned safely to inventory (zero loss!)
  assert.equal(inv.countItem(B.DIRT), 2, 'Existing Dirt in grid must be returned to inventory');
  // 10 + 1 returned - 3 used = 8 planks left
  assert.equal(inv.countItem(B.OAK_PLANKS), 8);
  // 4 - 2 used = 2 sticks left
  assert.equal(inv.countItem(I.STICK), 2);

  // Verify grid matches real MC.Crafting.matchRecipe & crafts cleanly
  const matched = MC.Crafting.matchRecipe(grid, 3);
  assert.ok(matched && matched.id === 'wood_pickaxe');
  const crafted = MC.Crafting.craftOnce(grid, 3, inv);
  assert.ok(crafted && crafted.id === I.WOOD_PICKAXE);
  assert.equal(inv.countItem(I.WOOD_PICKAXE), 1);
});

await test('Shift-click fillGrid() fills maximum craftable stack and respects maxStack=1 items', () => {
  // 1. Stackable recipe in 2x2: Torch (1 Coal + 1 Stick) with 10 Coal and 6 Sticks -> max 6 crafts
  const inv = new MC.Inventory();
  inv.addItem(I.COAL, 10);
  inv.addItem(I.STICK, 6);
  const grid2 = new Array(4).fill(null);

  const res = RB.fillGrid('torch', inv, grid2, 2, { shift: true });
  assert.equal(res.ok, true);
  assert.equal(res.filledCount, 6, 'Shift-click should fill min(10, 6) = 6 torches');
  assert.equal(inv.countItem(I.COAL), 4);
  assert.equal(inv.countItem(I.STICK), 0);
  assert.equal(grid2[0].id, I.COAL);
  assert.equal(grid2[0].count, 6);
  assert.equal(grid2[2].id, I.STICK);
  assert.equal(grid2[2].count, 6);

  const allCrafted = MC.Crafting.craftAll(grid2, 2, inv);
  assert.equal(allCrafted.crafted, 6);
  assert.equal(allCrafted.totalItems, 24);
  assert.equal(inv.countItem(B.TORCH), 24);

  // 2. Unstackable ingredient (Bow, maxStack=1) in Dispenser -> Shift-click must cap at 1
  const inv2 = new MC.Inventory();
  inv2.addItem(B.COBBLESTONE, 32);
  inv2.addItem(I.REDSTONE, 8);
  inv2.addItem(I.BOW, 1);
  inv2.addItem(I.BOW, 1);
  const grid3 = new Array(9).fill(null);

  const dispRes = RB.fillGrid('dispenser', inv2, grid3, 3, { shift: true });
  assert.equal(dispRes.ok, true);
  assert.equal(dispRes.filledCount, 1, 'Unstackable BOW must cap shift-fill at 1');
  assert.equal(MC.Crafting.matchRecipe(grid3, 3).id, 'dispenser');
});

await test('fillGrid() safely refuses missing ingredients, 2x2 table-only recipes, and full inventory without losing items', () => {
  const inv = new MC.Inventory();
  inv.addItem(B.OAK_PLANKS, 2);
  const grid2 = new Array(4).fill(null);
  grid2[0] = MC.Inventory.makeSlot(I.DIAMOND, 3);

  // Missing ingredients -> grid untouched
  const miss = RB.fillGrid('crafting_table', inv, grid2, 2);
  assert.equal(miss.ok, false);
  assert.equal(miss.reason, 'missing_ingredients');
  assert.equal(grid2[0].id, I.DIAMOND);
  assert.equal(grid2[0].count, 3);

  // 3x3 recipe in 2x2 grid -> refused
  inv.addItem(B.COBBLESTONE, 8);
  const tooSmall = RB.fillGrid('furnace', inv, grid2, 2);
  assert.equal(tooSmall.ok, false);
  assert.equal(tooSmall.reason, 'grid_too_small');

  // Full inventory with non-stackable item in grid -> refuses instead of deleting grid item
  const fullInv = new MC.Inventory();
  for (let i = 0; i < 35; i++) {
    fullInv.setSlot(i, MC.Inventory.makeSlot(I.WOOD_SWORD, 1));
  }
  fullInv.setSlot(35, MC.Inventory.makeSlot(B.OAK_LOG, 2));
  const fullGrid = new Array(4).fill(null);
  fullGrid[0] = MC.Inventory.makeSlot(I.DIAMOND_SWORD, 1);

  const fullRes = RB.fillGrid('oak_planks', fullInv, fullGrid, 2);
  assert.equal(fullRes.ok, false);
  assert.equal(fullRes.reason, 'inventory_full');
  assert.equal(fullGrid[0].id, I.DIAMOND_SWORD, 'Diamond sword in grid must not be lost when inventory is full');
});

await test('UI state APIs and mock DOM rendering (Advancements tree, slide-in toasts, Recipe Book panel) work cleanly', () => {
  // Lightweight minimal DOM mock to exercise browser rendering paths in Node
  const elementsById = new Map();
  class MockClassList {
    constructor(el) { this.el = el; this.set = new Set(); }
    add(...cls) { cls.forEach((c) => { if (c) this.set.add(c); }); this.el._className = Array.from(this.set).join(' '); }
    remove(...cls) { cls.forEach((c) => this.set.delete(c)); this.el._className = Array.from(this.set).join(' '); }
    toggle(c, force) {
      const on = force !== undefined ? !!force : !this.set.has(c);
      if (on) this.set.add(c); else this.set.delete(c);
      this.el._className = Array.from(this.set).join(' ');
      return on;
    }
    contains(c) { return this.set.has(c); }
  }
  class MockElement {
    constructor(tag) {
      this.tagName = tag.toUpperCase();
      this.children = [];
      this.parentNode = null;
      this.style = {};
      this.attrs = {};
      this.listeners = {};
      this._id = '';
      this._className = '';
      this._innerHTML = '';
      this._textContent = '';
      this.value = '';
      this.classList = new MockClassList(this);
    }
    get id() { return this._id; }
    set id(v) {
      if (this._id) elementsById.delete(this._id);
      this._id = String(v);
      if (this._id) elementsById.set(this._id, this);
    }
    get className() { return this._className; }
    set className(v) {
      this._className = String(v || '');
      this.classList.set = new Set(this._className.split(/\s+/).filter(Boolean));
    }
    get innerHTML() { return this._innerHTML; }
    set innerHTML(v) { this._innerHTML = String(v || ''); this.children = []; }
    get textContent() { return this._textContent; }
    set textContent(v) { this._textContent = String(v || ''); }
    appendChild(child) {
      if (child.parentNode) child.parentNode.removeChild(child);
      child.parentNode = this;
      this.children.push(child);
      return child;
    }
    removeChild(child) {
      const idx = this.children.indexOf(child);
      if (idx !== -1) this.children.splice(idx, 1);
      child.parentNode = null;
      return child;
    }
    setAttribute(k, v) { this.attrs[k] = String(v); }
    getAttribute(k) { return this.attrs[k] ?? null; }
    addEventListener(ev, fn) {
      if (!this.listeners[ev]) this.listeners[ev] = [];
      this.listeners[ev].push(fn);
    }
    click(extra = {}) {
      for (const fn of (this.listeners.click || [])) fn({ shiftKey: !!extra.shiftKey, preventDefault() {} });
    }
  }

  const head = new MockElement('head');
  const body = new MockElement('body');
  const mockDoc = {
    head,
    body,
    createElement(tag) { return new MockElement(tag); },
    getElementById(id) { return elementsById.get(String(id)) || null; }
  };

  const domSandbox = {
    console, Math, Date, JSON, Number, String, Boolean, Array, Object, Map, Set, RegExp, Error,
    isNaN, isFinite, parseInt, parseFloat,
    document: mockDoc,
    localStorage: createMockLocalStorage(),
    performance: { now: () => Date.now() },
    innerWidth: 1280,
    innerHeight: 720,
    addEventListener() {}
  };
  domSandbox.window = domSandbox;
  domSandbox.self = domSandbox;
  domSandbox.globalThis = domSandbox;
  domSandbox.MC = {};

  const domCtx = vm.createContext(domSandbox);
  for (const file of ['registry.js', 'inventory.js', 'advancements.js']) {
    vm.runInContext(fs.readFileSync(path.join(SRC, file), 'utf8'), domCtx, { filename: `src/${file}` });
  }

  const DomAdv = domCtx.MC.Advancements;
  const DomRB = domCtx.MC.RecipeBook;
  DomAdv.configure({ autoPersist: false, standaloneToasts: false });

  // 1. Advancements open/close/toggle + tree render
  assert.equal(DomAdv.isOpen(), false);
  DomAdv.unlock('root');
  DomAdv.unlock('stone_age');
  DomAdv.unlock('kill_dragon');
  DomAdv.open('story');
  assert.equal(DomAdv.isOpen(), true);
  assert.ok(elementsById.get('mc-adv-rb-styles'), 'Stylesheet must be injected');
  const modal = elementsById.get('mc-adv-modal');
  assert.ok(modal && modal.classList.contains('open'), 'Advancements modal must be open');
  DomAdv.toggle();
  assert.equal(DomAdv.isOpen(), false);

  // 2. Slide-in toast queue rendering & 4.5s lifecycle (max 3 visible)
  DomAdv.unlock('mine_diamond');
  DomAdv.tickToasts(0.05);
  const toastHost = elementsById.get('mc-adv-toast-host');
  assert.ok(toastHost, 'Toast host must be mounted');
  assert.equal(toastHost.children.length, 3, 'At most 3 toasts visible concurrently');
  assert.equal(DomAdv.getPendingToastCount(), 1, '4th toast remains cleanly queued');

  // Advance past 4.5s so first 3 expire and 4th slides in
  for (let s = 0; s < 25; s++) DomAdv.tickToasts(0.2);
  assert.equal(toastHost.children.length, 1, 'Queued 4th toast should now be displayed');
  assert.equal(DomAdv.getPendingToastCount(), 0);

  // 3. Recipe Book button, mount, open & click-to-fill
  const inv = new domCtx.MC.Inventory();
  inv.addItem(domCtx.MC.BLOCKS.OAK_PLANKS, 8);
  const grid = new Array(4).fill(null);
  let updated = null;
  const host = mockDoc.createElement('div');
  body.appendChild(host);

  const toggleBtn = DomRB.createToggleButton({ inventory: inv, craftGrid: grid, gridSize: 2, containerEl: host, onGridChanged: (r) => { updated = r; } });
  assert.ok(toggleBtn, 'createToggleButton must return a DOM button');
  assert.equal(DomRB.isOpen(), false);
  toggleBtn.click();
  assert.equal(DomRB.isOpen(), true);
  assert.equal(toggleBtn.classList.contains('active'), true);

  DomRB.setCategory('building');
  DomRB.setSearch('crafting table');
  const rbRoot = elementsById.get('mc-recipe-book');
  assert.ok(rbRoot, 'Recipe Book panel must be mounted');
  const panel = rbRoot.children[1];
  const gridEl = panel.children[2];
  assert.equal(gridEl.children.length, 1, 'Search "crafting table" should show 1 recipe slot');
  assert.equal(gridEl.children[0].classList.contains('uncraftable'), false, 'Crafting Table must be craftable');

  // Click the recipe slot to auto-fill 2x2 grid
  gridEl.children[0].click();
  assert.ok(updated && updated.ok && updated.output.id === domCtx.MC.BLOCKS.CRAFTING_TABLE);
  assert.equal(inv.countItem(domCtx.MC.BLOCKS.OAK_PLANKS), 4);

  DomRB.close();
  assert.equal(DomRB.isOpen(), false);
});

// ===========================================================================
// 5. BUILD & AUTHENTIC MINECRAFT UI HYGIENE CHECK
// ===========================================================================
suite('5. Build & Authentic Minecraft UI Hygiene');

await test('src/advancements.js passes syntax check, zero forbidden URLs/tags, zero rounded corners/glassmorphism', () => {
  const advPath = path.join(SRC, 'advancements.js');
  execFileSync(process.execPath, ['--check', advPath], { stdio: 'pipe' });

  const src = fs.readFileSync(advPath, 'utf8');
  assert.equal(/<\/script/i.test(src), false, 'Must not contain </script');
  assert.equal(/<link\b/i.test(src), false, 'Must not contain <link');
  assert.equal(/https?:\/\//i.test(src), false, 'Must not contain external http(s) URLs');
  assert.equal(/backdrop-filter/i.test(src), false, 'Must not use glassmorphism backdrop-filter');
  assert.equal(/border-radius\s*:\s*[1-9]/i.test(src), false, 'Must not use non-zero border-radius');
});

// ===========================================================================
// Summary
// ===========================================================================
const passed = results.filter((r) => r.ok).length;
const failed = results.filter((r) => !r.ok).length;
process.stdout.write(`\n========================================\n`);
process.stdout.write(`Advancements & RecipeBook Test Suite: ${passed}/${results.length} passed, ${failed} failed\n`);
process.stdout.write(`========================================\n`);

if (failed > 0) {
  process.exit(1);
}
