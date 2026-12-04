#!/usr/bin/env node
/**
 * OpenVoxel — Persistence, Resilience & Platform APIs Hardening Test Suite
 *
 * Verifies:
 *  1. Full Local & Cloud Save/Load round-trip (all player & world state, chests/furnaces/signs/containers)
 *  2. Quota-exceeded compaction, backup recovery, orphan index rebuild, concurrent write serialization & beforeunload sync
 *  3. Offline & 4xx/5xx/corrupt-payload resilience in MC.Storage, MC.CloudWorlds, MC.Snapshots, MC.WorldMap, MC.Packs
 *  4. Leaderboard reset regressions (profile save monotonic GREATEST, mobsKilled/bossesKilled aliases,
 *     ov_users stats write-back, shop_json floor recovery, mode:'delta' cumulative increments)
 *  5. Backend API error-path hardening across all 12 unlocked endpoints (malformed JSON, UTF-8 413 caps,
 *     missing rows, DM idempotency/unknown action/ordering, packs storage fallback/cleanup/remix decrement,
 *     replays/gallery duplicate-like idempotency, auth avatar URI & corrupt-row guards, featured array guard)
 *
 * Usage: node tests/test_persistence_and_apis.mjs
 */

import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';

import * as authFn from '../functions/api/auth.js';
import * as profileFn from '../functions/api/profile.js';
import * as leaderboardFn from '../functions/api/leaderboard.js';
import * as worldsFn from '../functions/api/worlds.js';
import * as worldIdFn from '../functions/api/worlds/[id].js';
import * as snapshotsFn from '../functions/api/snapshots.js';
import * as worldmapFn from '../functions/api/worldmap.js';
import * as packsFn from '../functions/api/packs.js';
import * as messagesFn from '../functions/api/messages.js';
import * as replaysFn from '../functions/api/replays.js';
import * as featuredFn from '../functions/api/featured.js';
import * as galleryFn from '../functions/api/gallery.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT = path.resolve(__dirname, '..');
const SRC = path.join(ROOT, 'src');

let passed = 0;
let failed = 0;

async function test(name, fn) {
  const t0 = Date.now();
  try {
    await fn();
    passed++;
    console.log(`  [PASS] ${name} (${Date.now() - t0}ms)`);
  } catch (err) {
    failed++;
    console.error(`  [FAIL] ${name}`);
    console.error(`         ${err && err.stack ? err.stack : err}`);
  }
}

// =============================================================================
// Helpers: Mock Storage, Mock IndexedDB, Client Sandbox, Mock MySQL DB
// =============================================================================

function createMockLocalStorage({ maxBytes = Infinity } = {}) {
  const map = new Map();
  let usedBytes = 0;
  function recalc() {
    let total = 0;
    for (const [k, v] of map.entries()) total += k.length + v.length;
    usedBytes = total;
  }
  return {
    get length() { return map.size; },
    key(i) { return Array.from(map.keys())[i] ?? null; },
    getItem(k) { return map.has(String(k)) ? map.get(String(k)) : null; },
    setItem(k, v) {
      const ks = String(k);
      const vs = String(v);
      const prevLen = map.has(ks) ? (ks.length + map.get(ks).length) : 0;
      const nextTotal = usedBytes - prevLen + ks.length + vs.length;
      if (nextTotal > maxBytes) {
        const err = new Error('QuotaExceededError: storage quota exceeded');
        err.name = 'QuotaExceededError';
        err.code = 22;
        throw err;
      }
      map.set(ks, vs);
      recalc();
    },
    removeItem(k) {
      map.delete(String(k));
      recalc();
    },
    clear() {
      map.clear();
      usedBytes = 0;
    },
    _map: map
  };
}

function createMockIndexedDB({ failPutOnQuota = false } = {}) {
  const rows = new Map();
  const mock = {
    open(name, version) {
      const req = {};
      const storeNames = new Set();
      const dbObj = {
        objectStoreNames: { contains: (n) => storeNames.has(n) },
        createObjectStore(n) { storeNames.add(n); return {}; },
        close() {},
        transaction(storeName, mode) {
          const tx = {
            oncomplete: null,
            onerror: null,
            onabort: null,
            objectStore() {
              return {
                put(rec) {
                  const r = {};
                  setTimeout(() => {
                    if (failPutOnQuota && rec.thumbnail && rec.thumbnail.length > 50) {
                      const err = new Error('QuotaExceededError');
                      err.name = 'QuotaExceededError';
                      r.error = err;
                      if (r.onerror) r.onerror();
                      return;
                    }
                    rows.set(rec.id, JSON.parse(JSON.stringify(rec)));
                    r.result = rec.id;
                    if (r.onsuccess) r.onsuccess();
                    if (mode !== 'readonly' && tx.oncomplete) tx.oncomplete();
                  }, 0);
                  return r;
                },
                get(key) {
                  const r = {};
                  setTimeout(() => {
                    r.result = rows.has(key) ? JSON.parse(JSON.stringify(rows.get(key))) : undefined;
                    if (r.onsuccess) r.onsuccess();
                  }, 0);
                  return r;
                },
                getAll() {
                  const r = {};
                  setTimeout(() => {
                    r.result = Array.from(rows.values()).map((v) => JSON.parse(JSON.stringify(v)));
                    if (r.onsuccess) r.onsuccess();
                  }, 0);
                  return r;
                },
                delete(key) {
                  const r = {};
                  setTimeout(() => {
                    rows.delete(key);
                    if (r.onsuccess) r.onsuccess();
                    if (mode !== 'readonly' && tx.oncomplete) tx.oncomplete();
                  }, 0);
                  return r;
                }
              };
            }
          };
          return tx;
        }
      };
      setTimeout(() => {
        if (req.onupgradeneeded) req.onupgradeneeded({ target: { result: dbObj } });
        if (req.onsuccess) req.onsuccess({ target: { result: dbObj } });
      }, 0);
      return req;
    },
    _rows: rows
  };
  return mock;
}

function loadClientModules(files, { localStorage, indexedDB, fetch } = {}) {
  const ls = localStorage || createMockLocalStorage();
  const sandbox = {
    console,
    Date,
    Math,
    JSON,
    Map,
    Set,
    WeakSet,
    Promise,
    Array,
    Object,
    String,
    Number,
    Boolean,
    RegExp,
    Error,
    RangeError,
    TypeError,
    Uint8Array,
    Int32Array,
    Float32Array,
    ArrayBuffer,
    TextEncoder,
    TextDecoder,
    Blob,
    URL,
    URLSearchParams,
    btoa: (s) => Buffer.from(s, 'binary').toString('base64'),
    atob: (s) => Buffer.from(s, 'base64').toString('binary'),
    setTimeout,
    clearTimeout,
    setInterval,
    clearInterval,
    encodeURIComponent,
    decodeURIComponent,
    crypto: globalThis.crypto,
    localStorage: ls,
    indexedDB: indexedDB === undefined ? undefined : indexedDB,
    fetch: fetch || (async () => { throw new Error('offline'); }),
    MC: {}
  };
  sandbox.window = sandbox;
  sandbox.globalThis = sandbox;
  sandbox.self = sandbox;
  vm.createContext(sandbox);
  for (const file of files) {
    const code = fs.readFileSync(path.join(SRC, file), 'utf8');
    vm.runInContext(code, sandbox, { filename: `src/${file}` });
  }
  return { MC: sandbox.MC, sandbox, localStorage: ls };
}

function createRelationalMockDB() {
  const tables = {
    ov_users: [],
    ov_sessions: [],
    ov_friends: [],
    ov_blocked_users: [],
    ov_direct_messages: [],
    ov_leaderboard: [],
    ov_worlds: [],
    ov_world_snapshots: [],
    ov_visit_links: [],
    ov_packs: [],
    ov_pack_likes: [],
    ov_replays: [],
    ov_replay_likes: [],
    ov_gallery: [],
    ov_gallery_likes: [],
    ov_featured_showcase: [],
    ov_map_worlds: [],
    ov_map_tiles: [],
    ov_map_markers: [],
    ov_map_pins: []
  };

  let failNextInsertTable = null;
  let duplicateNextInsertTable = null;

  function norm(sql) {
    return String(sql).replace(/\s+/g, ' ').trim();
  }

  function prepare(rawSql) {
    const sql = norm(rawSql);
    if (/\bAUTOINCREMENT\b/i.test(sql)) throw new Error(`Forbidden SQLite syntax: ${sql}`);
    if (/\bINSERT\s+OR\s+REPLACE\b/i.test(sql)) throw new Error(`Forbidden SQLite syntax: ${sql}`);
    let params = [];
    const stmt = {
      bind(...args) { params = args; return stmt; },
      async first() { const res = await stmt.all(); return res.results[0] || null; },
      async all() { return { results: runSelect(sql, params) }; },
      async run() { return runWrite(sql, params); }
    };
    return stmt;
  }

  function runSelect(sql, p) {
    if (/FROM ov_sessions WHERE token_hash = \?/i.test(sql)) {
      return tables.ov_sessions.filter((r) => r.token_hash === p[0]).map((r) => ({ ...r }));
    }
    if (/FROM ov_sessions s (?:INNER )?JOIN ov_users u ON u\.id = s\.user_id WHERE s\.token_hash = \?/i.test(sql)) {
      const s = tables.ov_sessions.find((r) => r.token_hash === p[0]);
      if (!s) return [];
      const u = tables.ov_users.find((r) => r.id === s.user_id);
      return u ? [{ ...u, expires_at: s.expires_at }] : [];
    }
    if (/FROM ov_users WHERE username_lower = \?/i.test(sql)) {
      return tables.ov_users.filter((r) => r.username_lower === p[0]).map((r) => ({ ...r }));
    }
    if (/FROM ov_users WHERE friend_code = \?/i.test(sql)) {
      return tables.ov_users.filter((r) => r.friend_code === p[0]).map((r) => ({ ...r }));
    }
    if (/FROM ov_users WHERE id = \?/i.test(sql)) {
      return tables.ov_users.filter((r) => r.id === p[0]).map((r) => ({ ...r }));
    }
    if (/FROM ov_friends f (?:INNER )?JOIN ov_users u/i.test(sql)) {
      return tables.ov_friends.filter((f) => f.user_id === p[0]).map((f) => {
        const u = tables.ov_users.find((x) => x.id === f.friend_id);
        return u ? { ...u, friend_id: f.friend_id, status: f.status || 'accepted', created_at: f.created_at } : null;
      }).filter(Boolean);
    }
    if (/FROM ov_friends WHERE user_id = \? AND friend_id = \?/i.test(sql)) {
      return tables.ov_friends.filter((r) => r.user_id === p[0] && r.friend_id === p[1]).map((r) => ({ ...r }));
    }
    if (/FROM ov_friends WHERE user_id = \?/i.test(sql)) {
      return tables.ov_friends.filter((r) => r.user_id === p[0]).map((r) => ({ ...r }));
    }
    if (/FROM ov_blocked_users WHERE user_id = \? AND blocked_user_id = \?/i.test(sql)) {
      return tables.ov_blocked_users.filter((r) => r.user_id === p[0] && r.blocked_user_id === p[1]).map((r) => ({ ...r }));
    }
    if (/FROM ov_blocked_users WHERE user_id = \?/i.test(sql)) {
      return tables.ov_blocked_users.filter((r) => r.user_id === p[0]).map((r) => ({ ...r }));
    }
    if (/FROM ov_blocked_users WHERE blocked_user_id = \?/i.test(sql)) {
      return tables.ov_blocked_users.filter((r) => r.blocked_user_id === p[0]).map((r) => ({ ...r }));
    }
    if (/SELECT COUNT\(\*\) AS cnt FROM ov_direct_messages WHERE sender_id = \?/i.test(sql)) {
      return [{ cnt: tables.ov_direct_messages.filter((r) => r.sender_id === p[0] && r.created_at >= p[1]).length }];
    }
    if (/FROM ov_direct_messages WHERE \(sender_id = \? AND recipient_id = \?\) OR \(sender_id = \? AND recipient_id = \?\)/i.test(sql)) {
      return tables.ov_direct_messages
        .filter((r) => (r.sender_id === p[0] && r.recipient_id === p[1]) || (r.sender_id === p[2] && r.recipient_id === p[3]))
        .sort((a, b) => (b.created_at || 0) - (a.created_at || 0))
        .map((r) => ({ ...r }));
    }
    if (/FROM ov_direct_messages WHERE sender_id = \? OR recipient_id = \?/i.test(sql)) {
      return tables.ov_direct_messages
        .filter((r) => r.sender_id === p[0] || r.recipient_id === p[1])
        .sort((a, b) => (b.created_at || 0) - (a.created_at || 0))
        .map((r) => ({ ...r }));
    }
    if (/SELECT COUNT\(\*\) AS cnt FROM ov_leaderboard WHERE/i.test(sql)) {
      const m = sql.match(/WHERE ([a-z_]+) > \? OR \(([a-z_]+) = \? AND xp > \?\)/i);
      const col = m ? m[1] : 'blocks_mined';
      const cnt = tables.ov_leaderboard.filter((r) => (Number(r[col]) || 0) > p[0] || ((Number(r[col]) || 0) === p[1] && (Number(r.xp) || 0) > p[2])).length;
      return [{ cnt }];
    }
    if (/SELECT COUNT\(\*\) AS cnt FROM ov_leaderboard$/i.test(sql)) {
      return [{ cnt: tables.ov_leaderboard.length }];
    }
    if (/FROM ov_leaderboard WHERE player_key = \?/i.test(sql)) {
      return tables.ov_leaderboard.filter((r) => r.player_key === p[0]).map((r) => ({ ...r }));
    }
    if (/FROM ov_leaderboard WHERE username = \?/i.test(sql)) {
      return tables.ov_leaderboard.filter((r) => r.username === p[0]).map((r) => ({ ...r }));
    }
    if (/FROM ov_leaderboard\b/i.test(sql)) {
      const m = sql.match(/ORDER BY ([a-z_]+) DESC/i);
      const col = m ? m[1] : 'blocks_mined';
      return tables.ov_leaderboard.slice().sort((a, b) => ((Number(b[col]) || 0) - (Number(a[col]) || 0)) || ((Number(b.xp) || 0) - (Number(a.xp) || 0))).map((r) => ({ ...r }));
    }
    if (/SELECT COUNT\(\*\) AS cnt FROM ov_worlds WHERE user_id = \?/i.test(sql)) {
      return [{ cnt: tables.ov_worlds.filter((r) => r.user_id === p[0]).length }];
    }
    if (/FROM ov_worlds WHERE id = \? AND user_id = \?/i.test(sql)) {
      return tables.ov_worlds.filter((r) => r.id === p[0] && r.user_id === p[1]).map((r) => ({ ...r }));
    }
    if (/FROM ov_worlds WHERE id = \?/i.test(sql)) {
      return tables.ov_worlds.filter((r) => r.id === p[0]).map((r) => ({ ...r }));
    }
    if (/FROM ov_worlds WHERE user_id = \?/i.test(sql)) {
      return tables.ov_worlds.filter((r) => r.user_id === p[0]).map((r) => ({ ...r }));
    }
    if (/FROM ov_world_snapshots WHERE id = \? AND owner_id = \?/i.test(sql)) {
      return tables.ov_world_snapshots.filter((r) => r.id === p[0] && r.owner_id === p[1]).map((r) => ({ ...r }));
    }
    if (/FROM ov_world_snapshots WHERE id = \? AND world_id = \? AND owner_id = \?/i.test(sql)) {
      return tables.ov_world_snapshots.filter((r) => r.id === p[0] && r.world_id === p[1] && r.owner_id === p[2]).map((r) => ({ ...r }));
    }
    if (/FROM ov_world_snapshots WHERE world_id = \? AND owner_id = \?/i.test(sql)) {
      return tables.ov_world_snapshots
        .filter((r) => r.world_id === p[0] && r.owner_id === p[1])
        .sort((a, b) => (b.created_at || 0) - (a.created_at || 0))
        .map((r) => ({ ...r }));
    }
    if (/SELECT COUNT\(\*\) AS cnt FROM ov_packs WHERE author_id = \?/i.test(sql)) {
      return [{ cnt: tables.ov_packs.filter((r) => r.author_id === p[0]).length }];
    }
    if (/FROM ov_packs WHERE id = \?/i.test(sql)) {
      return tables.ov_packs.filter((r) => r.id === p[0]).map((r) => ({ ...r }));
    }
    if (/FROM ov_pack_likes WHERE pack_id = \? AND user_id = \?/i.test(sql)) {
      return tables.ov_pack_likes.filter((r) => r.pack_id === p[0] && r.user_id === p[1]).map((r) => ({ ...r }));
    }
    if (/SELECT COUNT\(\*\) AS cnt FROM ov_replays WHERE owner_id = \?/i.test(sql)) {
      return [{ cnt: tables.ov_replays.filter((r) => r.owner_id === p[0]).length }];
    }
    if (/FROM ov_replays WHERE id = \?/i.test(sql)) {
      return tables.ov_replays.filter((r) => r.id === p[0]).map((r) => ({ ...r }));
    }
    if (/FROM ov_replay_likes WHERE replay_id = \? AND user_id = \?/i.test(sql)) {
      return tables.ov_replay_likes.filter((r) => r.replay_id === p[0] && r.user_id === p[1]).map((r) => ({ ...r }));
    }
    if (/SELECT COUNT\(\*\) AS cnt FROM ov_gallery/i.test(sql)) {
      return [{ cnt: tables.ov_gallery.length }];
    }
    if (/FROM ov_gallery WHERE id = \?/i.test(sql)) {
      return tables.ov_gallery.filter((r) => r.id === p[0]).map((r) => ({ ...r }));
    }
    if (/FROM ov_gallery_likes WHERE item_id = \? AND actor_key = \?/i.test(sql)) {
      return tables.ov_gallery_likes.filter((r) => r.item_id === p[0] && r.actor_key === p[1]).map((r) => ({ ...r }));
    }
    if (/FROM ov_featured_showcase WHERE slot = \?/i.test(sql)) {
      return tables.ov_featured_showcase.filter((r) => r.slot === p[0]).map((r) => ({ ...r }));
    }
    return [];
  }

  function runWrite(sql, p) {
    if (/^CREATE TABLE/i.test(sql)) return { success: true };

    if (/^INSERT INTO ov_users\b/i.test(sql)) {
      tables.ov_users.push({
        id: p[0], username: p[1], username_lower: p[2], password_hash: p[3], password_salt: p[4],
        friend_code: p[5], bio: p[6], avatar_skin: p[7], cosmetics_json: p[8], shop_json: p[9],
        stats_json: p[10], coins: p[11], xp: p[12], created_at: p[13], last_seen_at: p[14], current_room: p[15]
      });
      return { success: true };
    }
    if (/^UPDATE ov_users SET stats_json = \?, xp = \?, last_seen_at = \? WHERE id = \?/i.test(sql)) {
      const u = tables.ov_users.find((r) => r.id === p[3]);
      if (u) { u.stats_json = p[0]; u.xp = p[1]; u.last_seen_at = p[2]; }
      return { success: true };
    }
    if (/^UPDATE ov_users SET bio = \?, avatar_skin = \?, cosmetics_json = \?, shop_json = \?, stats_json = \?, coins = \?, xp = \?, last_seen_at = \?, current_room = \? WHERE id = \?/i.test(sql)) {
      const u = tables.ov_users.find((r) => r.id === p[9]);
      if (u) {
        u.bio = p[0]; u.avatar_skin = p[1]; u.cosmetics_json = p[2]; u.shop_json = p[3];
        u.stats_json = p[4]; u.coins = p[5]; u.xp = p[6]; u.last_seen_at = p[7]; u.current_room = p[8];
      }
      return { success: true };
    }
    if (/^UPDATE ov_users SET last_seen_at = \? WHERE id = \?/i.test(sql)) {
      const u = tables.ov_users.find((r) => r.id === p[1]);
      if (u) u.last_seen_at = p[0];
      return { success: true };
    }
    if (/^INSERT INTO ov_sessions\b/i.test(sql)) {
      tables.ov_sessions.push({ token_hash: p[0], user_id: p[1], expires_at: p[2], created_at: p[3] });
      return { success: true };
    }
    if (/^DELETE FROM ov_sessions/i.test(sql)) return { success: true };

    if (/^INSERT INTO ov_leaderboard\b/i.test(sql)) {
      const incoming = {
        player_key: p[0], user_id: p[1], username: p[2], xp: p[3], level: p[4], badge: p[5],
        blocks_mined: p[6], mobs_slain: p[7], bosses_defeated: p[8], coins: p[9],
        minigame_wins: p[10], advancements: p[11], updated_at: p[12]
      };
      const idx = tables.ov_leaderboard.findIndex((r) => r.player_key === incoming.player_key);
      if (idx >= 0) {
        const cur = tables.ov_leaderboard[idx];
        const usesGreatest = /GREATEST\s*\(/i.test(sql);
        tables.ov_leaderboard[idx] = usesGreatest ? {
          ...cur,
          username: incoming.username,
          xp: Math.max(Number(cur.xp) || 0, Number(incoming.xp) || 0),
          level: Math.max(Number(cur.level) || 1, Number(incoming.level) || 1),
          badge: incoming.badge,
          blocks_mined: Math.max(Number(cur.blocks_mined) || 0, Number(incoming.blocks_mined) || 0),
          mobs_slain: Math.max(Number(cur.mobs_slain) || 0, Number(incoming.mobs_slain) || 0),
          bosses_defeated: Math.max(Number(cur.bosses_defeated) || 0, Number(incoming.bosses_defeated) || 0),
          coins: incoming.coins,
          minigame_wins: Math.max(Number(cur.minigame_wins) || 0, Number(incoming.minigame_wins) || 0),
          advancements: Math.max(Number(cur.advancements) || 0, Number(incoming.advancements) || 0),
          updated_at: incoming.updated_at
        } : incoming;
      } else {
        tables.ov_leaderboard.push(incoming);
      }
      return { success: true };
    }

    if (/^INSERT INTO ov_worlds\b/i.test(sql)) {
      tables.ov_worlds.push({
        id: p[0], user_id: p[1], name: p[2], seed: p[3], world_mode: p[4], game_mode: p[5],
        day_count: p[6], play_time_sec: p[7], blocks_modified: p[8], thumbnail: p[9],
        payload_encoding: p[10], world_data: p[11], updated_at: p[12], created_at: p[13]
      });
      return { success: true };
    }
    if (/^UPDATE ov_worlds SET\b/i.test(sql)) {
      const id = p[p.length - 2];
      const w = tables.ov_worlds.find((r) => r.id === id);
      if (w) {
        if (p.length === 13) {
          w.name = p[0]; w.seed = p[1]; w.world_mode = p[2]; w.game_mode = p[3]; w.day_count = p[4];
          w.play_time_sec = p[5]; w.blocks_modified = p[6]; w.thumbnail = p[7]; w.payload_encoding = p[8];
          w.world_data = p[9]; w.updated_at = p[10];
        } else if (p.length === 12) {
          w.name = p[0]; w.seed = p[1]; w.world_mode = p[2]; w.game_mode = p[3]; w.day_count = p[4];
          w.play_time_sec = p[5]; w.blocks_modified = p[6]; w.payload_encoding = p[7];
          w.world_data = p[8]; w.updated_at = p[9];
        }
      }
      return { success: true };
    }

    if (/^INSERT INTO ov_world_snapshots\b/i.test(sql)) {
      tables.ov_world_snapshots.push({
        id: p[0], world_id: p[1], owner_id: p[2], label: p[3], kind: p[4],
        chunk_count: p[5], byte_size: p[6], sha256: p[7], storage_id: p[8],
        payload_blob: p[9], created_at: p[10]
      });
      return { success: true };
    }

    if (/^INSERT INTO ov_direct_messages\b/i.test(sql)) {
      tables.ov_direct_messages.push({
        id: p[0], sender_id: p[1], sender_username: p[2], recipient_id: p[3],
        recipient_username: p[4], body: p[5], filtered: p[6], read_at: p[7], created_at: p[8]
      });
      return { success: true };
    }

    if (/^INSERT INTO ov_packs\b/i.test(sql)) {
      if (failNextInsertTable === 'ov_packs') {
        failNextInsertTable = null;
        throw new Error('Simulated DB insert failure on ov_packs');
      }
      tables.ov_packs.push({
        id: p[0], kind: p[1], name: p[2], description: p[3], version: p[4], author_id: p[5],
        author_name: p[6], parent_id: p[7], remix_count: 0, downloads: 0, likes: 0,
        tile_count: p[8], preview_json: p[9], storage_id: p[10], payload_blob: p[11],
        byte_size: p[12], created_at: p[13], updated_at: p[14]
      });
      return { success: true };
    }
    if (/^UPDATE ov_packs SET remix_count = remix_count \+ 1/i.test(sql)) {
      const pk = tables.ov_packs.find((r) => r.id === p[1]);
      if (pk) pk.remix_count = (Number(pk.remix_count) || 0) + 1;
      return { success: true };
    }
    if (/^UPDATE ov_packs SET remix_count = CASE/i.test(sql)) {
      const pk = tables.ov_packs.find((r) => r.id === p[0]);
      if (pk) pk.remix_count = Math.max(0, (Number(pk.remix_count) || 0) - 1);
      return { success: true };
    }
    if (/^INSERT INTO ov_pack_likes\b/i.test(sql)) {
      if (duplicateNextInsertTable === 'ov_pack_likes') {
        duplicateNextInsertTable = null;
        throw new Error('Duplicate entry for key PRIMARY');
      }
      tables.ov_pack_likes.push({ pack_id: p[0], user_id: p[1], created_at: p[2] });
      return { success: true };
    }
    if (/^UPDATE ov_packs SET likes = likes \+ 1/i.test(sql)) {
      const pk = tables.ov_packs.find((r) => r.id === p[0]);
      if (pk) pk.likes = (Number(pk.likes) || 0) + 1;
      return { success: true };
    }
    if (/^DELETE FROM ov_pack_likes WHERE pack_id = \?/i.test(sql)) {
      tables.ov_pack_likes = tables.ov_pack_likes.filter((r) => r.pack_id !== p[0]);
      return { success: true };
    }
    if (/^DELETE FROM ov_packs WHERE id = \?/i.test(sql)) {
      tables.ov_packs = tables.ov_packs.filter((r) => r.id !== p[0]);
      return { success: true };
    }

    if (/^INSERT INTO ov_replays\b/i.test(sql)) {
      if (failNextInsertTable === 'ov_replays') {
        failNextInsertTable = null;
        throw new Error('Simulated DB insert failure on ov_replays');
      }
      tables.ov_replays.push({
        id: p[0], owner_id: p[1], owner_name: p[2], title: p[3], description: p[4],
        world_seed: p[5], world_mode: p[6], duration_ms: p[7], event_count: p[8],
        visibility: p[9], share_token: p[10], storage_id: p[11], payload_blob: p[12],
        thumb_data: p[13], views: 0, likes: 0, created_at: p[14]
      });
      return { success: true };
    }
    if (/^INSERT INTO ov_replay_likes\b/i.test(sql)) {
      if (duplicateNextInsertTable === 'ov_replay_likes') {
        duplicateNextInsertTable = null;
        throw new Error('Duplicate entry for key PRIMARY');
      }
      tables.ov_replay_likes.push({ replay_id: p[0], user_id: p[1], created_at: p[2] });
      return { success: true };
    }
    if (/^UPDATE ov_replays SET likes = \? WHERE id = \?/i.test(sql)) {
      const rp = tables.ov_replays.find((r) => r.id === p[1]);
      if (rp) rp.likes = p[0];
      return { success: true };
    }

    if (/^INSERT INTO ov_gallery\b/i.test(sql)) {
      tables.ov_gallery.push({
        id: p[0], kind: p[1], title: p[2], description: p[3], author_id: p[4], author_name: p[5],
        payload_json: p[6], tags: p[7], likes: p.length === 11 ? p[8] : 0, downloads: p.length === 11 ? p[9] : 0,
        created_at: p[p.length - 1]
      });
      return { success: true };
    }
    if (/^INSERT INTO ov_gallery_likes\b/i.test(sql)) {
      if (duplicateNextInsertTable === 'ov_gallery_likes') {
        duplicateNextInsertTable = null;
        throw new Error('Duplicate entry for key PRIMARY');
      }
      tables.ov_gallery_likes.push({ item_id: p[0], actor_key: p[1], created_at: p[2] });
      return { success: true };
    }
    if (/^UPDATE ov_gallery SET likes = likes \+ 1/i.test(sql)) {
      const g = tables.ov_gallery.find((r) => r.id === p[0]);
      if (g) g.likes = (Number(g.likes) || 0) + 1;
      return { success: true };
    }
    if (/^DELETE FROM ov_gallery_likes WHERE item_id = \?/i.test(sql)) {
      tables.ov_gallery_likes = tables.ov_gallery_likes.filter((r) => r.item_id !== p[0]);
      return { success: true };
    }
    if (/^DELETE FROM ov_gallery WHERE id = \?/i.test(sql)) {
      tables.ov_gallery = tables.ov_gallery.filter((r) => r.id !== p[0]);
      return { success: true };
    }

    return { success: true };
  }

  return {
    prepare,
    _tables: tables,
    failNextInsert(t) { failNextInsertTable = t; },
    duplicateNextInsert(t) { duplicateNextInsertTable = t; }
  };
}

function makeReq(url, { method = 'GET', token = null, body = undefined, rawBody = undefined, origin = 'https://openvoxel.space.fast', headers: extra = {} } = {}) {
  const h = new Headers(extra);
  if (token) h.set('Authorization', `Bearer ${token}`);
  if (origin) h.set('Origin', origin);
  if (body !== undefined || rawBody !== undefined) h.set('Content-Type', 'application/json');
  return new Request(url, {
    method,
    headers: h,
    body: rawBody !== undefined ? rawBody : (body !== undefined ? JSON.stringify(body) : undefined)
  });
}

let ipCounter = 1;
async function registerUser(db, username, password = 'StrongPassword123!') {
  const res = await authFn.POST(
    makeReq('https://openvoxel.space.fast/api/auth', {
      method: 'POST',
      body: { action: 'register', username, password },
      headers: { 'CF-Connecting-IP': `10.0.0.${(ipCounter++ % 250) + 1}` }
    }),
    { env: { DB: db } }
  );
  const data = await res.json();
  assert.equal(res.status, 201, `register ${username} failed: ${JSON.stringify(data)}`);
  return { token: data.token, user: data.user };
}

// =============================================================================
// 1. Local & Cloud World Save/Load Integrity Tests
// =============================================================================

console.log('\n=== 1. Local & Cloud World Save/Load Integrity ===');

function buildRichWorldFixture(id = 'w_full_roundtrip') {
  const invSlots = new Array(36).fill(null);
  invSlots[0] = { id: 125, count: 1, durability: 1420, maxDurability: 1561, customName: 'Excalibur', enchants: { sharpness: 5, unbreaking: 3 } };
  invSlots[1] = { id: 162, count: 42 };
  invSlots[15] = { id: 4, count: 64 };
  const armor = [
    { id: 201, count: 1, durability: 300, enchants: { protection: 4 } },
    { id: 322, count: 1, durability: 410 }, // Elytra
    { id: 203, count: 1, durability: 480 },
    { id: 204, count: 1, durability: 420 }
  ];
  const offhand = { id: 215, count: 1, durability: 310 }; // Shield
  const enderChest = new Array(27).fill(null);
  enderChest[3] = { id: 105, count: 16 }; // Diamonds

  const blockEntities = {
    '10,65,12': { type: 'chest', slots: [{ id: 105, count: 8 }, null, { id: 14, count: 32 }] },
    '11,65,12': { type: 'furnace', input: { id: 103, count: 12 }, fuel: { id: 101, count: 4 }, output: { id: 104, count: 5 }, burnTime: 42.5, maxBurnTime: 80, cookTime: 3.2 },
    '12,65,12': { type: 'sign', lines: ['Base Camp', 'X: 12 Z: 12', 'Do not grief!', ''] },
    '13,65,12': { type: 'item_frame', item: { id: 125, count: 1 }, rotation: 2 },
    '14,65,12': { type: 'hopper', slots: [{ id: 4, count: 10 }, null, null, null, null] },
    '15,65,12': { type: 'brewing_stand', bottles: [{ id: 240, count: 1 }, null, null], ingredient: { id: 169, count: 2 }, blazeFuel: 18 }
  };

  const overworldStore = {
    chunks: { '0,0': [100, 31, 101, 32, 102, 94], '1,0': [0, 4, 1, 4, 2, 4, 3, 4] },
    chunkMeta: { '0,0': [102, 3] },
    blockEntities
  };
  const netherStore = {
    chunks: { '0,0': [50, 74, 51, 74] },
    chunkMeta: {},
    blockEntities: { '2,40,3': { type: 'chest', slots: [{ id: 169, count: 6 }] } }
  };
  const endStore = {
    chunks: { '0,0': [20, 79] },
    chunkMeta: {},
    blockEntities: {}
  };
  const worldState = {
    version: 4,
    seed: 987654321,
    worldMode: 'amplified',
    dimension: 'nether',
    dragonDefeated: true,
    enderChest,
    chunks: overworldStore.chunks,
    chunkMeta: overworldStore.chunkMeta,
    blockEntities: overworldStore.blockEntities,
    dimensions: { overworld: overworldStore, nether: netherStore, end: endStore }
  };

  return {
    id,
    name: 'Fortress Alpha',
    seed: 987654321,
    worldMode: 'amplified',
    gameMode: 'survival',
    dimension: 'nether',
    dayTime: 0.735,
    dayCount: 18,
    playTimeSec: 4520,
    weather: 'thunder',
    weatherTimer: 112.5,
    dragonDefeated: true,
    player: {
      x: 42.5, y: 71.0, z: -18.25, yaw: 1.57, pitch: -0.25,
      health: 17, absorptionHp: 4, hunger: 16, saturation: 4.5, air: 240,
      xpLevel: 27, xpProgress: 0.65, xpTotal: 1180,
      gameMode: 'survival', flying: false,
      spawnPos: { x: 10, y: 66, z: 12 },
      spawnPoint: { x: 10, y: 66, z: 12, dimension: 'overworld' },
      inventory: { selectedSlot: 1, slots: invSlots, armor, offhand }
    },
    inventory: { selectedSlot: 1, slots: invSlots, armor, offhand },
    enderChest,
    advancements: { unlocked: { mine_diamond: 1700000000000, enter_nether: 1700000010000 } },
    modifications: worldState,
    worldState,
    entityState: { boats: [{ x: 100, y: 63, z: -40, yaw: 0.5 }] }
  };
}

await test('MC.Storage full round-trip preserves ALL player state, containers, signs, dimensions & weather', async () => {
  const { MC } = loadClientModules(['storage.js']);
  const fixture = buildRichWorldFixture('w_storage_rt');
  await MC.Storage.saveWorld(fixture);
  const loaded = await MC.Storage.loadWorld('w_storage_rt');

  assert.ok(loaded);
  assert.equal(loaded.seed, 987654321);
  assert.equal(loaded.dimension, 'nether');
  assert.equal(loaded.gameMode, 'survival');
  assert.equal(loaded.dayTime, 0.735);
  assert.equal(loaded.dayCount, 18);
  assert.equal(loaded.playTimeSec, 4520);
  assert.equal(loaded.weather, 'thunder');
  assert.equal(loaded.weatherTimer, 112.5);
  assert.equal(loaded.dragonDefeated, true);

  // Player state
  assert.equal(loaded.player.x, 42.5);
  assert.equal(loaded.player.y, 71.0);
  assert.equal(loaded.player.z, -18.25);
  assert.equal(loaded.player.health, 17);
  assert.equal(loaded.player.hunger, 16);
  assert.equal(loaded.player.xpLevel, 27);
  assert.equal(loaded.player.xpTotal, 1180);
  assert.deepEqual(loaded.player.spawnPoint, { x: 10, y: 66, z: 12, dimension: 'overworld' });
  assert.equal(loaded.player.inventory.selectedSlot, 1);
  assert.equal(loaded.player.inventory.slots[0].customName, 'Excalibur');
  assert.deepEqual(loaded.player.inventory.slots[0].enchants, { sharpness: 5, unbreaking: 3 });
  assert.equal(loaded.player.inventory.armor[1].id, 322);
  assert.equal(loaded.player.inventory.offhand.id, 215);
  assert.equal(loaded.enderChest[3].count, 16);

  // World state & block entities across dimensions
  assert.equal(loaded.worldState.blockEntities['10,65,12'].slots[0].count, 8);
  assert.equal(loaded.worldState.blockEntities['11,65,12'].burnTime, 42.5);
  assert.deepEqual(loaded.worldState.blockEntities['12,65,12'].lines, ['Base Camp', 'X: 12 Z: 12', 'Do not grief!', '']);
  assert.equal(loaded.worldState.blockEntities['13,65,12'].item.id, 125);
  assert.equal(loaded.worldState.blockEntities['14,65,12'].slots[0].count, 10);
  assert.equal(loaded.worldState.blockEntities['15,65,12'].blazeFuel, 18);
  assert.equal(loaded.worldState.dimensions.nether.blockEntities['2,40,3'].slots[0].count, 6);
  assert.deepEqual(loaded.worldState.dimensions.end.chunks['0,0'], [20, 79]);

  // Partial metadata update must NOT drop player, inventory, or worldState!
  await MC.Storage.saveWorld({ id: 'w_storage_rt', name: 'Fortress Alpha Renamed' });
  const afterRename = await MC.Storage.loadWorld('w_storage_rt');
  assert.equal(afterRename.name, 'Fortress Alpha Renamed');
  assert.equal(afterRename.player.xpLevel, 27);
  assert.equal(afterRename.worldState.blockEntities['12,65,12'].lines[0], 'Base Camp');
});

await test('MC.CloudWorlds encodeWorldStateBlock does NOT drop edited blockEntities/chunkMeta when chunks match overworld', async () => {
  const { MC } = loadClientModules(['cloud_worlds.js']);
  const fixture = buildRichWorldFixture('w_be_diff');
  // Mutate top-level blockEntities without touching chunks — previously __mirrorOverworld deleted it!
  const mutated = JSON.parse(JSON.stringify(fixture));
  mutated.worldState.blockEntities['99,64,99'] = { type: 'sign', lines: ['Top-Level Sign', 'Must Survive', '', ''] };
  mutated.worldState.chunkMeta['0,0'] = [102, 7];

  const encoded = MC.CloudWorlds.encodeWorldPayload(mutated);
  const decoded = MC.CloudWorlds.decodeWorldPayload(encoded.data, encoded.encoding);

  assert.deepEqual(Array.from(decoded.worldState.blockEntities['99,64,99'].lines), ['Top-Level Sign', 'Must Survive', '', '']);
  assert.deepEqual(Array.from(decoded.worldState.chunkMeta['0,0']), [102, 7]);
  assert.equal(decoded.player.inventory.armor[0].enchants.protection, 4);
  assert.equal(decoded.player.inventory.offhand.id, 215);
  assert.equal(decoded.worldState.dimensions.nether.blockEntities['2,40,3'].slots[0].count, 6);
});

await test('MC.Storage recovers from QuotaExceededError, corrupt primary JSON, corrupt index, and concurrent save races', async () => {
  // 1) Quota-exceeded compaction: strip big thumbnail and save cleanly
  const lsQuota = createMockLocalStorage({ maxBytes: 4500 });
  const { MC: MC1 } = loadClientModules(['storage.js'], { localStorage: lsQuota });
  const bigThumb = 'data:image/jpeg;base64,' + 'A'.repeat(4000);
  await MC1.Storage.saveWorld({
    id: 'w_quota_1',
    name: 'Compact World',
    seed: 1234,
    thumbnail: bigThumb,
    modifications: { chunks: { '0,0': [1, 4, 2, 4] } },
    worldState: { chunks: { '0,0': [1, 4, 2, 4] } }
  });
  const loadedQ = await MC1.Storage.loadWorld('w_quota_1');
  assert.ok(loadedQ);
  assert.equal(loadedQ.name, 'Compact World');
  const errInfo = MC1.Storage.getLastStorageError();
  assert.ok(errInfo && errInfo.code === 'quota_compacted', `expected quota_compacted, got ${JSON.stringify(errInfo)}`);

  // 2) Corrupt primary JSON recovers automatically from backup slot
  const lsCorrupt = createMockLocalStorage();
  const { MC: MC2 } = loadClientModules(['storage.js'], { localStorage: lsCorrupt });
  await MC2.Storage.saveWorld({ id: 'w_bak', name: 'Safe V1', seed: 101 });
  await MC2.Storage.saveWorld({ id: 'w_bak', name: 'Safe V2', seed: 101 });
  // Corrupt primary key & index on disk, reload in fresh instance
  lsCorrupt.setItem('open-minecraft:world:w_bak', '{corrupt json!!!');
  lsCorrupt.setItem('open-minecraft:worlds-index', 'not-valid-json');
  const { MC: MC2Fresh } = loadClientModules(['storage.js'], { localStorage: lsCorrupt });
  const recovered = await MC2Fresh.Storage.loadWorld('w_bak');
  assert.ok(recovered, 'should recover from backup slot');
  assert.equal(recovered.name, 'Safe V1');
  const listAfterOrphan = await MC2Fresh.Storage.listWorlds();
  assert.equal(listAfterOrphan.length, 1);
  assert.equal(listAfterOrphan[0].id, 'w_bak');

  // 3) Concurrent saves serialize cleanly; final state matches last queued save
  const { MC: MC3 } = loadClientModules(['storage.js'], { indexedDB: createMockIndexedDB() });
  const p1 = MC3.Storage.saveWorld({ id: 'w_race', name: 'Step 1', seed: 7, dayCount: 1 });
  const p2 = MC3.Storage.saveWorld({ id: 'w_race', name: 'Step 2', seed: 7, dayCount: 2 });
  const p3 = MC3.Storage.saveWorld({ id: 'w_race', name: 'Step 3', seed: 7, dayCount: 3 });
  await Promise.all([p1, p2, p3]);
  const finalRec = await MC3.Storage.loadWorld('w_race');
  assert.equal(finalRec.name, 'Step 3');
  assert.equal(finalRec.dayCount, 3);

  // 4) Prototype pollution stripped & colliding importWorldJSON allocates new ID
  const polluted = '{"format":"open-minecraft-world","id":"w_race","name":"Imported","seed":55,"__proto__":{"polluted":true}}';
  const imported = await MC3.Storage.importWorldJSON(polluted);
  assert.notEqual(imported.id, 'w_race', 'import must not overwrite colliding world id');
  assert.equal(({}).polluted, undefined);
  assert.equal((await MC3.Storage.loadWorld('w_race')).name, 'Step 3');
});

await test('MC.Storage & MC.CloudWorlds saveWorldSync survives tab teardown and reconciles over stale IndexedDB', async () => {
  const ls = createMockLocalStorage();
  const idb = createMockIndexedDB();

  // Save v1 to IDB
  const { MC: MC1 } = loadClientModules(['cloud_worlds.js'], { localStorage: ls, indexedDB: idb });
  await MC1.CloudWorlds.saveWorld({ id: 'w_sync_guard', name: 'Before Unload', seed: 42, dayCount: 3, updatedAt: 1000 }, { localOnly: true });
  assert.equal(MC1.CloudWorlds.getBackendName(), 'indexeddb');

  // Simulate synchronous beforeunload flush with newer state (IDB still holds dayCount: 3, updatedAt: 1000)
  MC1.CloudWorlds.saveWorldSync({ id: 'w_sync_guard', name: 'After Unload Sync', seed: 42, dayCount: 9, updatedAt: 5000 });

  // Fresh boot with same IDB (stale) and localStorage (fresh sync save)
  const { MC: MC2 } = loadClientModules(['cloud_worlds.js'], { localStorage: ls, indexedDB: idb });
  const loaded = await MC2.CloudWorlds.loadWorld('w_sync_guard', { localOnly: true });
  assert.ok(loaded);
  assert.equal(loaded.name, 'After Unload Sync');
  assert.equal(loaded.dayCount, 9);
});

await test('MC.CloudWorlds falls back to local copy when cloud returns corrupt payload', async () => {
  const ls = createMockLocalStorage();
  const corruptFetch = async (url) => {
    if (String(url).includes('/api/worlds/w_corrupt_cloud')) {
      return new Response(JSON.stringify({
        ok: true,
        world: {
          id: 'w_corrupt_cloud',
          name: 'Corrupt Cloud',
          seed: 7,
          payloadEncoding: 'json',
          worldData: '<<<NOT_VALID_JSON>>>',
          updatedAt: Date.now() + 60000
        }
      }), { status: 200, headers: { 'Content-Type': 'application/json' } });
    }
    return new Response(JSON.stringify({ ok: true, worlds: [] }), { status: 200 });
  };

  const { MC } = loadClientModules(['cloud_worlds.js'], { localStorage: ls, fetch: corruptFetch });
  MC.CloudWorlds.configure({
    fetch: corruptFetch,
    isSignedIn: () => true,
    getUserId: () => 'usr_1',
    getAuthToken: () => 'tok_1'
  });

  await MC.CloudWorlds.saveWorld({ id: 'w_corrupt_cloud', name: 'Good Local Save', seed: 7, dayCount: 5 }, { localOnly: true });
  const loaded = await MC.CloudWorlds.loadWorld('w_corrupt_cloud', { preferCloud: true });
  assert.ok(loaded, 'must fall back to local save instead of rejecting');
  assert.equal(loaded.name, 'Good Local Save');
  assert.equal(loaded.dayCount, 5);
});

// =============================================================================
// 2. Client Resilience (Snapshots, WorldMap, Packs) Offline / 4xx / 5xx / Null JSON
// =============================================================================

console.log('\n=== 2. Client Resilience (Snapshots, WorldMap, Packs) ===');

await test('MC.WorldMap handles null JSON, primitive JSON, 500/503, and offline fetch without throwing TypeError', async () => {
  let mode = 'null_json';
  const flakyFetch = async () => {
    if (mode === 'null_json') return new Response('null', { status: 500, headers: { 'Content-Type': 'application/json' } });
    if (mode === 'array_json') return new Response('[1,2,3]', { status: 502, headers: { 'Content-Type': 'application/json' } });
    if (mode === 'html_503') return new Response('<html>503</html>', { status: 503 });
    throw new Error('Network unreachable');
  };

  const { MC } = loadClientModules(['worldmap.js'], { fetch: flakyFetch });
  MC.WorldMap.configure({ fetchFn: flakyFetch, getAuthToken: () => 'tok_1' });

  for (const m of ['null_json', 'array_json', 'html_503', 'offline']) {
    mode = m;
    const res = await MC.WorldMap.upsertMarker({ label: 'Base', x: 10, z: 20, icon: 'home' });
    assert.equal(res.ok, false, `mode ${m} must return ok: false without throwing`);
  }
});

await test('MC.Packs handles QuotaExceededError atomically, clears corrupt saved pack, and flags 5xx as networkError', async () => {
  const lsSmall = createMockLocalStorage({ maxBytes: 40 });
  const errFetch = async () => new Response('Internal error', { status: 502 });
  const { MC } = loadClientModules(['packs.js'], { localStorage: lsSmall, fetch: errFetch });

  // Custom pack fails localStorage quota -> must NOT leave a dangling active ID key
  const bigPixels = new Array(256).fill('#33aa55');
  MC.Packs.applyResourcePack({
    id: 'pk_rp_custom1',
    name: 'Huge Custom',
    tiles: { GRASS_TOP: bigPixels }
  }, null);
  assert.equal(lsSmall.getItem('openvoxel_active_pack_id'), null, 'dangling ID must not be left on quota error');

  // Corrupt saved pack entry is cleared on restoreSavedPack instead of crashing
  const lsCorrupt = createMockLocalStorage();
  lsCorrupt.setItem('openvoxel_active_pack_id', 'pk_rp_broken');
  lsCorrupt.setItem('openvoxel_active_pack_data', '{broken json');
  const { MC: MC2 } = loadClientModules(['packs.js'], { localStorage: lsCorrupt, fetch: errFetch });
  const restored = MC2.Packs.restoreSavedPack(null);
  assert.equal(restored, null);
  assert.equal(lsCorrupt.getItem('openvoxel_active_pack_id'), null);

  // 502 non-JSON response marks networkError: true
  const apiRes = await MC2.Packs.apiFetchPacks({ kind: 'resource_pack' });
  assert.equal(apiRes.ok, false);
  assert.equal(apiRes.networkError, true);
});

await test('MC.Snapshots handles 5xx/offline, backs off autoTick, and restores autoSaveTimer if rollback reload throws', async () => {
  let calls = 0;
  const failFetch = async () => {
    calls++;
    return new Response('<html>503</html>', { status: 503 });
  };
  const { MC } = loadClientModules(['snapshots.js'], { fetch: failFetch });

  const mockGame = {
    currentWorldMeta: { id: 'w_snap_1', name: 'Test' },
    world: { seed: 1 },
    autoSaveTimer: 12,
    _buildSavePayload: () => ({ id: 'w_snap_1', name: 'Test', seed: 1, modifications: { chunks: { '0,0': [1, 2] } } }),
    _startWorldInternal: () => { throw new Error('Simulated renderer crash'); }
  };
  MC.Snapshots.configure({ fetchFn: failFetch, getAuthToken: () => 'tok_1', getGame: () => mockGame, minAutoGapMs: 0 });

  // Baseline + dirty autoTick hits 503 -> triggers backoff
  const t0 = Date.now();
  const r1 = await MC.Snapshots.autoTick(t0);
  assert.equal(r1.skipped, 'baseline');
  MC.Snapshots.markDirty();
  const r2 = await MC.Snapshots.autoTick(t0 + 100);
  assert.equal(r2.ok, false);
  assert.equal(r2.networkError, true);
  const callsBefore = calls;
  const r3 = await MC.Snapshots.autoTick(t0 + 200);
  assert.equal(r3.skipped, 'backoff');
  assert.equal(calls, callsBefore, 'backoff must suppress repeated failing network calls');

  // Rollback reload failure restores autoSaveTimer instead of leaving it frozen at -3600
  const rollbackFetch = async () => new Response(JSON.stringify({
    ok: true,
    world: { id: 'w_snap_1', name: 'Test', seed: 1, updatedAt: Date.now() },
    payload: { encoding: 'json', worldMeta: { name: 'Test', seed: 1 }, worldData: JSON.stringify({ seed: 1 }) }
  }), { status: 200, headers: { 'Content-Type': 'application/json' } });
  MC.Snapshots.configure({ fetchFn: rollbackFetch });
  const rb = await MC.Snapshots.rollback('w_snap_1', 'snap_abcdef123456', { confirmed: true, game: mockGame });
  assert.equal(rb.reloaded, false);
  assert.ok(rb.reloadError);
  assert.equal(mockGame.autoSaveTimer, 12, 'autoSaveTimer must be restored if reload throws');
});

// =============================================================================
// 3. Leaderboard Reset Regressions (Profile / Leaderboard / shop_json Recovery)
// =============================================================================

console.log('\n=== 3. Leaderboard Reset Regressions ===');

await test('Saving profile/shop/coins NEVER resets leaderboard stats; mobsKilled/bossesKilled aliases & ov_users sync work', async () => {
  const db = createRelationalMockDB();
  const { token, user } = await registerUser(db, 'LukeMiner');

  // Step 1: Submit real gameplay stats using main.js field names (mobsKilled / bossesKilled)
  const lbRes = await leaderboardFn.POST(
    makeReq('https://openvoxel.space.fast/api/leaderboard', {
      method: 'POST',
      token,
      body: {
        blocksMined: 320,
        mobsKilled: 45,
        bossesKilled: 2,
        advancements: 11,
        coins: 500
      }
    }),
    { env: { DB: db } }
  );
  const lbData = await lbRes.json();
  assert.equal(lbRes.status, 200);
  assert.equal(lbData.entry.stats.blocksMined, 320);
  assert.equal(lbData.entry.stats.mobsSlain, 45);
  assert.equal(lbData.entry.stats.bossesDefeated, 2);
  assert.equal(lbData.entry.stats.advancements, 11);

  // Verify ov_users.stats_json and ov_users.xp were updated so ov_users and ov_leaderboard stay in sync
  const userRowAfterLb = db._tables.ov_users.find((u) => u.id === user.id);
  const parsedUserStats = JSON.parse(userRowAfterLb.stats_json);
  assert.equal(parsedUserStats.blocksMined, 320);
  assert.equal(parsedUserStats.mobsSlain, 45);
  assert.equal(parsedUserStats.bossesDefeated, 2);
  assert.ok(userRowAfterLb.xp >= 320 + 45 * 5 + 2 * 250);

  // Step 2: Simulate stale client saving shop/coins via /api/profile (even if ov_users.stats_json were emptied!)
  userRowAfterLb.stats_json = '{}';
  userRowAfterLb.xp = 0;

  const profRes = await profileFn.POST(
    makeReq('https://openvoxel.space.fast/api/profile', {
      method: 'POST',
      token,
      body: {
        coins: 120,
        cosmetics: { cape: 'gold' },
        shop: { owned: ['cape_gold'], counters: { events: { block_mine: 100 } } }
      }
    }),
    { env: { DB: db } }
  );
  assert.equal(profRes.status, 200);

  // Verify leaderboard stats were NOT reset to 0 (only coins updated to 120!)
  const getLb = await leaderboardFn.GET(
    makeReq('https://openvoxel.space.fast/api/leaderboard?metric=blocksMined', { token }),
    { env: { DB: db } }
  );
  const getLbData = await getLb.json();
  assert.equal(getLb.status, 200);
  assert.equal(getLbData.currentUserRank.stats.blocksMined, 320, 'blocksMined must NEVER reset on profile save');
  assert.equal(getLbData.currentUserRank.stats.mobsSlain, 45, 'mobsSlain must NEVER reset on profile save');
  assert.equal(getLbData.currentUserRank.stats.bossesDefeated, 2, 'bossesDefeated must NEVER reset on profile save');
  assert.equal(getLbData.currentUserRank.stats.advancements, 11, 'advancements must NEVER reset on profile save');
  assert.equal(getLbData.currentUserRank.stats.coins, 120, 'coins should reflect legitimate shop balance');
  assert.ok(getLbData.currentUserRank.xp >= 1045, 'xp must NEVER reset on profile save');
});

await test('Zeroed leaderboard row automatically recovers real progress from ov_users.shop_json.counters.events', async () => {
  const db = createRelationalMockDB();
  const { token, user } = await registerUser(db, 'RecoveredHero');

  // Seed user with real shop_json counters and a zeroed-out ov_leaderboard row (exact production bug state!)
  const uRow = db._tables.ov_users.find((u) => u.id === user.id);
  uRow.shop_json = JSON.stringify({
    owned: ['hat_crown'],
    counters: {
      events: {
        block_mine: 480,
        mob_kill: 62,
        boss_kill: 3,
        advancement: 14
      }
    }
  });
  uRow.stats_json = '{}';
  db._tables.ov_leaderboard.push({
    player_key: `u:${user.id}`,
    user_id: user.id,
    username: user.username,
    xp: 0,
    level: 1,
    badge: 'Novice',
    blocks_mined: 0,
    mobs_slain: 0,
    bosses_defeated: 0,
    coins: 250,
    minigame_wins: 0,
    advancements: 0,
    updated_at: Date.now() - 5000
  });

  // 1) GET /api/leaderboard heals the zeroed row immediately
  const getRes = await leaderboardFn.GET(
    makeReq('https://openvoxel.space.fast/api/leaderboard?metric=blocksMined', { token }),
    { env: { DB: db } }
  );
  const getData = await getRes.json();
  assert.equal(getRes.status, 200);
  assert.equal(getData.currentUserRank.stats.blocksMined, 480);
  assert.equal(getData.currentUserRank.stats.mobsSlain, 62);
  assert.equal(getData.currentUserRank.stats.bossesDefeated, 3);
  assert.equal(getData.currentUserRank.stats.advancements, 14);
  assert.ok(getData.currentUserRank.xp >= 480 + 62 * 5 + 3 * 250);

  // 2) Also verify profile save recovers from shop_json if leaderboard row was zeroed again
  db._tables.ov_leaderboard[0].blocks_mined = 0;
  db._tables.ov_leaderboard[0].mobs_slain = 0;
  db._tables.ov_leaderboard[0].bosses_defeated = 0;
  const profRes = await profileFn.POST(
    makeReq('https://openvoxel.space.fast/api/profile', {
      method: 'POST',
      token,
      body: { bio: 'Still mining!' }
    }),
    { env: { DB: db } }
  );
  assert.equal(profRes.status, 200);
  assert.equal(db._tables.ov_leaderboard[0].blocks_mined, 480);
  assert.equal(db._tables.ov_leaderboard[0].mobs_slain, 62);
  assert.equal(db._tables.ov_leaderboard[0].bosses_defeated, 3);
  assert.equal(db._tables.ov_leaderboard[0].advancements, 14);
});

await test('POST /api/leaderboard mode: "delta" cumulatively adds session counters while enforcing anti-cheat caps', async () => {
  const db = createRelationalMockDB();
  const { token } = await registerUser(db, 'DeltaMiner');

  // Session 1: mine 100 blocks
  const s1 = await leaderboardFn.POST(
    makeReq('https://openvoxel.space.fast/api/leaderboard', {
      method: 'POST',
      token,
      body: { mode: 'delta', blocksMined: 100, mobsKilled: 10 }
    }),
    { env: { DB: db } }
  );
  const d1 = await s1.json();
  assert.equal(d1.entry.stats.blocksMined, 100);
  assert.equal(d1.entry.stats.mobsSlain, 10);

  // Session 2 after page reload: mine 25 more blocks -> total 125 (not dropped!)
  const s2 = await leaderboardFn.POST(
    makeReq('https://openvoxel.space.fast/api/leaderboard', {
      method: 'POST',
      token,
      body: { mode: 'delta', blocksMined: 25, mobsKilled: 4, bossesKilled: 1 }
    }),
    { env: { DB: db } }
  );
  const d2 = await s2.json();
  assert.equal(d2.entry.stats.blocksMined, 125);
  assert.equal(d2.entry.stats.mobsSlain, 14);
  assert.equal(d2.entry.stats.bossesDefeated, 1);

  // Anti-cheat bound still clamps absurd delta
  const s3 = await leaderboardFn.POST(
    makeReq('https://openvoxel.space.fast/api/leaderboard', {
      method: 'POST',
      token,
      body: { mode: 'delta', blocksMined: 99999999 }
    }),
    { env: { DB: db } }
  );
  const d3 = await s3.json();
  assert.equal(d3.entry.stats.blocksMined, 125 + 50000);
});

// =============================================================================
// 4. Backend API Error-Path Hardening Across All 12 Unlocked Endpoints
// =============================================================================

console.log('\n=== 4. Backend API Error-Path Hardening ===');

await test('All POST endpoints reject malformed JSON, non-object JSON, and oversized UTF-8 payloads cleanly', async () => {
  const db = createRelationalMockDB();
  const { token } = await registerUser(db, 'FuzzTester');
  const endpoints = [
    ['worlds', worldsFn.POST, 'https://openvoxel.space.fast/api/worlds'],
    ['snapshots', snapshotsFn.POST, 'https://openvoxel.space.fast/api/snapshots'],
    ['worldmap', worldmapFn.POST, 'https://openvoxel.space.fast/api/worldmap'],
    ['packs', packsFn.POST, 'https://openvoxel.space.fast/api/packs'],
    ['messages', messagesFn.POST, 'https://openvoxel.space.fast/api/messages'],
    ['profile', profileFn.POST, 'https://openvoxel.space.fast/api/profile'],
    ['auth', authFn.POST, 'https://openvoxel.space.fast/api/auth'],
    ['replays', replaysFn.POST, 'https://openvoxel.space.fast/api/replays'],
    ['gallery', galleryFn.POST, 'https://openvoxel.space.fast/api/gallery'],
    ['leaderboard', leaderboardFn.POST, 'https://openvoxel.space.fast/api/leaderboard']
  ];

  for (const [name, handler, url] of endpoints) {
    const rBad = await handler(makeReq(url, { method: 'POST', token, rawBody: '{broken' }), { env: { DB: db } });
    assert.equal(rBad.status, 400, `${name}: malformed JSON must return 400`);
    const rArr = await handler(makeReq(url, { method: 'POST', token, rawBody: '[1,2,3]' }), { env: { DB: db } });
    assert.equal(rArr.status, 400, `${name}: array JSON must return 400`);
    // Security header check
    assert.equal(rBad.headers.get('X-Content-Type-Options'), 'nosniff', `${name}: missing X-Content-Type-Options`);
  }

  // Multi-byte UTF-8 body exceeding MAX_BODY_BYTES (32KB on messages) returns 413 even though text.length < 32768
  const multiByteBody = JSON.stringify({ to: 'Nobody', body: '\u{1F600}'.repeat(9000) }); // 18k UTF-16 chars, >36KB UTF-8 bytes
  const r413 = await messagesFn.POST(
    makeReq('https://openvoxel.space.fast/api/messages', { method: 'POST', token, rawBody: multiByteBody }),
    { env: { DB: db } }
  );
  assert.equal(r413.status, 413, 'UTF-8 byte length overflow must return 413');
});

await test('functions/api/messages.js rejects unknown actions, deduplicates clientMsgId retries, and returns 405 on PUT/DELETE', async () => {
  const db = createRelationalMockDB();
  const alice = await registerUser(db, 'MsgAlice');
  const bob = await registerUser(db, 'MsgBob');

  // Unknown explicit action must return 400 instead of falling through to send DM
  const badAct = await messagesFn.POST(
    makeReq('https://openvoxel.space.fast/api/messages', {
      method: 'POST',
      token: alice.token,
      body: { action: 'delete_all', to: 'MsgBob', body: 'should not send' }
    }),
    { env: { DB: db } }
  );
  assert.equal(badAct.status, 400);
  assert.equal(db._tables.ov_direct_messages.length, 0);

  // Idempotent clientMsgId prevents duplicate DMs on retry
  const dm1 = await messagesFn.POST(
    makeReq('https://openvoxel.space.fast/api/messages', {
      method: 'POST',
      token: alice.token,
      body: { to: 'MsgBob', body: 'Meet at spawn!', clientMsgId: 'cmsg_retry_1' }
    }),
    { env: { DB: db } }
  );
  const d1 = await dm1.json();
  assert.equal(dm1.status, 201);

  const dmRetry = await messagesFn.POST(
    makeReq('https://openvoxel.space.fast/api/messages', {
      method: 'POST',
      token: alice.token,
      body: { to: 'MsgBob', body: 'Meet at spawn!', clientMsgId: 'cmsg_retry_1' }
    }),
    { env: { DB: db } }
  );
  const dRetry = await dmRetry.json();
  assert.equal(dmRetry.status, 200);
  assert.equal(dRetry.deduped, true);
  assert.equal(dRetry.message.id, d1.message.id);
  assert.equal(db._tables.ov_direct_messages.length, 1, 'retry must not insert duplicate DM');

  // Same-ms consecutive messages have strictly monotonic created_at
  const dm2 = await messagesFn.POST(
    makeReq('https://openvoxel.space.fast/api/messages', {
      method: 'POST',
      token: alice.token,
      body: { to: 'MsgBob', body: 'Second message!' }
    }),
    { env: { DB: db } }
  );
  const d2 = await dm2.json();
  assert.ok(d2.message.createdAt > d1.message.createdAt);

  // PUT / DELETE return clean 405 with CORS headers
  const rPut = await messagesFn.PUT(makeReq('https://openvoxel.space.fast/api/messages', { method: 'PUT' }));
  assert.equal(rPut.status, 405);
  assert.equal(rPut.headers.get('Access-Control-Allow-Origin'), 'https://openvoxel.space.fast');
  const rDel = await messagesFn.DELETE(makeReq('https://openvoxel.space.fast/api/messages', { method: 'DELETE' }));
  assert.equal(rDel.status, 405);
});

await test('functions/api/worlds.js enforces optimistic 409 conflict on POST when expected_updated_at is stale', async () => {
  const db = createRelationalMockDB();
  const { token } = await registerUser(db, 'WorldOwner');

  const t1 = Date.now() - 10000;
  const t2 = Date.now() - 5000;
  const r1 = await worldsFn.POST(
    makeReq('https://openvoxel.space.fast/api/worlds', {
      method: 'POST',
      token,
      body: { id: 'w_conflict_post', name: 'V1', seed: 1, world_data: '{"chunks":{}}', updated_at: t2 }
    }),
    { env: { DB: db } }
  );
  assert.equal(r1.status, 201);

  const rConflict = await worldsFn.POST(
    makeReq('https://openvoxel.space.fast/api/worlds', {
      method: 'POST',
      token,
      body: { id: 'w_conflict_post', name: 'Stale V1', seed: 1, world_data: '{"chunks":{}}', expected_updated_at: t1 }
    }),
    { env: { DB: db } }
  );
  assert.equal(rConflict.status, 409);
  const cData = await rConflict.json();
  assert.equal(cData.conflict, true);
  assert.equal(cData.serverWorld.name, 'V1');
});

await test('functions/api/snapshots.js handles corrupt snapshot blob cleanly (no null-deref) & bumps rollback timestamp monotonically', async () => {
  const db = createRelationalMockDB();
  const { token, user } = await registerUser(db, 'SnapOwner');

  const futureishTs = Date.now() + 5000;
  db._tables.ov_worlds.push({
    id: 'w_snap_err', user_id: user.id, name: 'World', seed: 9, world_mode: 'default',
    game_mode: 'survival', day_count: 1, play_time_sec: 10, blocks_modified: 5,
    thumbnail: '', payload_encoding: 'json', world_data: '{"chunks":{}}',
    updated_at: futureishTs, created_at: futureishTs - 1000
  });
  db._tables.ov_world_snapshots.push({
    id: 'snap_corrupt0001', world_id: 'w_snap_err', owner_id: user.id,
    label: 'Corrupt', kind: 'manual', chunk_count: 1, byte_size: 10,
    sha256: 'abc', storage_id: '', payload_blob: '{"v":1,"worldData":123}', created_at: futureishTs - 500
  });
  const goodBlob = JSON.stringify({ encoding: 'json', worldMeta: { name: 'Restored', seed: 9 }, worldData: '{"chunks":{"0,0":[1,2]}}' });
  db._tables.ov_world_snapshots.push({
    id: 'snap_good000001', world_id: 'w_snap_err', owner_id: user.id,
    label: 'Good', kind: 'manual', chunk_count: 1, byte_size: goodBlob.length,
    sha256: 'def', storage_id: '', payload_blob: goodBlob, created_at: futureishTs - 200
  });

  // Corrupt blob returns structured 500 JSON (no uncaught TypeError crash!)
  const rBad = await snapshotsFn.GET(
    makeReq('https://openvoxel.space.fast/api/snapshots?snapshotId=snap_corrupt0001', { token }),
    { env: { DB: db } }
  );
  assert.equal(rBad.status, 500);
  const badData = await rBad.json();
  assert.equal(badData.ok, false);

  // Rollback updates world.updated_at strictly > previous updated_at even under clock skew
  const rRb = await snapshotsFn.POST(
    makeReq('https://openvoxel.space.fast/api/snapshots', {
      method: 'POST',
      token,
      body: { action: 'rollback', worldId: 'w_snap_err', snapshotId: 'snap_good000001' }
    }),
    { env: { DB: db } }
  );
  const rbData = await rRb.json();
  assert.equal(rRb.status, 200);
  assert.ok(rbData.world.updatedAt > futureishTs, 'rollback updatedAt must be strictly monotonic');
});

await test('functions/api/packs.js falls back when storage.upload throws, cleans up on DB fail, handles duplicate like & remix delete decrement', async () => {
  const db = createRelationalMockDB();
  const { token } = await registerUser(db, 'PackCreator');
  const validTile = new Array(256).fill('#44aa44');

  // 1) storage.upload throwing falls back to payload_blob (201 instead of 500!)
  const brokenStorage = {
    async upload() { throw new Error('R2 temporarily offline'); },
    async get() { return null; },
    async delete() {}
  };
  const rPub = await packsFn.POST(
    makeReq('https://openvoxel.space.fast/api/packs', {
      method: 'POST',
      token,
      body: { action: 'publish', kind: 'resource_pack', name: 'Forest Pack', payload: { tiles: { GRASS_TOP: validTile } } }
    }),
    { env: { DB: db, STORAGE: brokenStorage } }
  );
  const pubData = await rPub.json();
  assert.equal(rPub.status, 201);
  assert.equal(pubData.storageMode, 'db_fallback');
  const parentId = pubData.pack.id;

  // 2) DB insert failure after storage.upload cleans up orphaned storage blob
  const deletedBlobs = [];
  const trackingStorage = {
    async upload() { return { id: 'obj_orphan_1' }; },
    async get() { return null; },
    async delete(id) { deletedBlobs.push(id); }
  };
  db.failNextInsert('ov_packs');
  const rFail = await packsFn.POST(
    makeReq('https://openvoxel.space.fast/api/packs', {
      method: 'POST',
      token,
      body: { action: 'publish', kind: 'resource_pack', name: 'Will Fail DB', payload: { tiles: { GRASS_TOP: validTile } } }
    }),
    { env: { DB: db, STORAGE: trackingStorage } }
  );
  assert.equal(rFail.status, 500);
  assert.deepEqual(deletedBlobs, ['obj_orphan_1'], 'orphaned storage blob must be deleted on DB insert error');

  // 3) Duplicate-key race on like is idempotent (200, not 500)
  db.duplicateNextInsert('ov_pack_likes');
  const rLike = await packsFn.POST(
    makeReq('https://openvoxel.space.fast/api/packs', {
      method: 'POST',
      token,
      body: { action: 'like', id: parentId }
    }),
    { env: { DB: db } }
  );
  assert.equal(rLike.status, 200);
  assert.equal((await rLike.json()).liked, true);

  // 4) Publish a remix and delete it -> parent remix_count increments to 1 then decrements back to 0
  const rRemix = await packsFn.POST(
    makeReq('https://openvoxel.space.fast/api/packs', {
      method: 'POST',
      token,
      body: { action: 'publish', kind: 'resource_pack', name: 'Forest Remix', parentId, payload: { tiles: { GRASS_TOP: validTile } } }
    }),
    { env: { DB: db } }
  );
  const remixData = await rRemix.json();
  assert.equal(rRemix.status, 201);
  assert.equal(db._tables.ov_packs.find((p) => p.id === parentId).remix_count, 1);

  const rDelRemix = await packsFn.DELETE(
    makeReq(`https://openvoxel.space.fast/api/packs?id=${remixData.pack.id}`, { method: 'DELETE', token }),
    { env: { DB: db } }
  );
  assert.equal(rDelRemix.status, 200);
  assert.equal(db._tables.ov_packs.find((p) => p.id === parentId).remix_count, 0, 'deleting remix must decrement parent remix_count');
});

await test('functions/api/auth.js, replays.js, gallery.js, and featured.js harden edge cases cleanly', async () => {
  const db = createRelationalMockDB();

  // 1) auth.js rejects javascript: and SVG data URI in avatarSkin on registration
  const regXss = await authFn.POST(
    makeReq('https://openvoxel.space.fast/api/auth', {
      method: 'POST',
      body: { action: 'register', username: 'AvatarGuard', password: 'StrongPassword123!', avatarSkin: 'data:image/svg+xml,<svg onload=alert(1)>' }
    }),
    { env: { DB: db } }
  );
  const regData = await regXss.json();
  assert.equal(regXss.status, 201);
  assert.equal(regData.user.avatarSkin, 'steve', 'SVG avatar URI must be sanitized to steve');

  // Corrupt DB user row missing password_salt returns 401 (not 500)
  const uRow = db._tables.ov_users.find((u) => u.username === 'AvatarGuard');
  uRow.password_salt = '';
  const badLogin = await authFn.POST(
    makeReq('https://openvoxel.space.fast/api/auth', {
      method: 'POST',
      body: { action: 'login', username: 'AvatarGuard', password: 'StrongPassword123!' }
    }),
    { env: { DB: db } }
  );
  assert.equal(badLogin.status, 401);

  // 2) replays.js cleans up storage blob on DB insert fail & handles duplicate like idempotently
  const repUser = await registerUser(db, 'ReplayGuard');
  const repDeleted = [];
  const repStorage = {
    async upload() { return { id: 'rep_obj_1' }; },
    async get() { return null; },
    async delete(id) { repDeleted.push(id); }
  };
  db.failNextInsert('ov_replays');
  const rRepFail = await replaysFn.POST(
    makeReq('https://openvoxel.space.fast/api/replays', {
      method: 'POST',
      token: repUser.token,
      body: { action: 'publish', title: 'Test Replay', durationMs: 5000, eventCount: 1, payload: { version: 1, frames: [{ t: 0, x: 0, y: 64, z: 0 }] } }
    }),
    { env: { DB: db, STORAGE: repStorage } }
  );
  assert.equal(rRepFail.status, 500);
  assert.deepEqual(repDeleted, ['rep_obj_1']);

  // 3) gallery.js cleans up ov_gallery_likes on DELETE & handles duplicate like idempotently
  const rGal = await galleryFn.POST(
    makeReq('https://openvoxel.space.fast/api/gallery', {
      method: 'POST',
      token: repUser.token,
      body: {
        action: 'publish',
        kind: 'skin',
        title: 'Clean Skin',
        payload: { version: 1, base: 'steve', palette: { skin: '#c89676' }, previewColors: ['#c89676'] }
      }
    }),
    { env: { DB: db } }
  );
  const galItem = (await rGal.json()).item;
  assert.equal(rGal.status, 201);
  db.duplicateNextInsert('ov_gallery_likes');
  const rGalLike = await galleryFn.POST(
    makeReq('https://openvoxel.space.fast/api/gallery', {
      method: 'POST',
      token: repUser.token,
      body: { action: 'like', id: galItem.id }
    }),
    { env: { DB: db } }
  );
  assert.equal(rGalLike.status, 200);
  assert.equal((await rGalLike.json()).alreadyLiked, true);
  db._tables.ov_gallery_likes.push({ item_id: galItem.id, actor_key: `u:${repUser.user.id}`, created_at: Date.now() });
  const rGalDel = await galleryFn.DELETE(
    makeReq(`https://openvoxel.space.fast/api/gallery?id=${galItem.id}`, { method: 'DELETE', token: repUser.token }),
    { env: { DB: db } }
  );
  assert.equal(rGalDel.status, 200);
  assert.equal(db._tables.ov_gallery_likes.filter((l) => l.item_id === galItem.id).length, 0);

  // 4) featured.js ignores malformed JSON arrays in DB row without leaking numeric keys
  db._tables.ov_featured_showcase.push({
    slot: 'current',
    payload_json: JSON.stringify({ version: 1, leaderboard: ['bad'], featured: ['bad'] }),
    updated_at: Date.now()
  });
  const rFeat = await featuredFn.GET(makeReq('https://openvoxel.space.fast/api/featured'), { env: { DB: db } });
  const featData = await rFeat.json();
  assert.equal(rFeat.status, 200);
  assert.equal(featData.leaderboard['0'], undefined);
  assert.equal(featData.featured['0'], undefined);
});

// =============================================================================
// Summary
// =============================================================================

console.log('\n========================================');
console.log(`Persistence & APIs Hardening Suite: ${passed}/${passed + failed} passed, ${failed} failed`);
console.log('========================================\n');

if (failed > 0) process.exit(1);
