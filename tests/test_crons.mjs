#!/usr/bin/env node
/**
 * OpenVoxel — Scheduled Ops Crons, Public Showcase & sf.jsonc Test Suite
 *
 * Tests:
 *  - sf.jsonc validity, 3 Free-plan simple crons, literal paths, security & cache headers
 *  - Auth gating on /api/cron/cleanup, /api/cron/compact, /api/cron/featured
 *    (rejects unauthenticated/wrong secret with 401/403; accepts x-spacefast-cron & CRON_SECRET)
 *  - Graceful handling when optional tables do not exist yet (records 'skipped')
 *  - /api/cron/cleanup deletion & staleness updates across all 9 target tables
 *  - /api/cron/compact realm delta window compaction, snapshot pruning + env.STORAGE.delete,
 *    and ov_cron_runs 90-row retention cap
 *  - /api/cron/featured seasonal leaderboard rollup, anomaly flagging (without account deletion),
 *    and public-only rotating community showcase
 *  - /api/featured public cached read endpoint (Cache-Control: public, max-age=300,
 *    strict CORS allowlist, security headers, graceful empty fallback)
 *
 * Usage: node tests/test_crons.mjs
 */

import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';

import * as cleanupFn from '../functions/api/cron/cleanup.js';
import * as compactFn from '../functions/api/cron/compact.js';
import * as featuredCronFn from '../functions/api/cron/featured.js';
import * as featuredApiFn from '../functions/api/featured.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT = path.resolve(__dirname, '..');

let passed = 0;
let failed = 0;

async function test(name, fn) {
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

// =============================================================================
// In-Memory MySQL-Compatible D1 Mock (env.DB) + Object Storage Mock (env.STORAGE)
// Strictly rejects SQLite-only syntax and simulates ER_NO_SUCH_TABLE for missing tables.
// =============================================================================

function createCronMockDB(initialTables = {}) {
  const tables = new Map();
  for (const [name, rows] of Object.entries(initialTables)) {
    tables.set(name, rows.map((r) => ({ ...r })));
  }

  function assertMySql(sql) {
    if (/\bAUTOINCREMENT\b/i.test(sql)) {
      throw new Error(`Forbidden SQLite syntax AUTOINCREMENT: ${sql}`);
    }
    if (/\bINSERT\s+OR\s+REPLACE\b/i.test(sql)) {
      throw new Error(`Forbidden SQLite syntax INSERT OR REPLACE: ${sql}`);
    }
    if (/\bstrftime\s*\(/i.test(sql)) {
      throw new Error(`Forbidden SQLite syntax strftime(): ${sql}`);
    }
  }

  function getTableOrThrow(tableName) {
    if (!tables.has(tableName)) {
      const err = new Error(`Table '${tableName}' doesn't exist`);
      err.code = 'ER_NO_SUCH_TABLE';
      throw err;
    }
    return tables.get(tableName);
  }

  function norm(sql) {
    return String(sql).replace(/\s+/g, ' ').trim();
  }

  function executeSelect(sql, p) {
    if (/^SELECT id, base_version FROM ov_realms$/i.test(sql)) {
      return getTableOrThrow('ov_realms').map((r) => ({ id: r.id, base_version: r.base_version }));
    }
    if (/^SELECT seq FROM ov_realm_deltas WHERE realm_id = \? AND seq <= \? ORDER BY seq DESC$/i.test(sql)) {
      return getTableOrThrow('ov_realm_deltas')
        .filter((r) => r.realm_id === p[0] && Number(r.seq) <= Number(p[1]))
        .sort((a, b) => Number(b.seq) - Number(a.seq))
        .map((r) => ({ seq: r.seq }));
    }
    if (/^SELECT id, world_id, kind, storage_id, created_at FROM ov_world_snapshots ORDER BY created_at DESC$/i.test(sql)) {
      return getTableOrThrow('ov_world_snapshots')
        .slice()
        .sort((a, b) => Number(b.created_at) - Number(a.created_at))
        .map((r) => ({ ...r }));
    }
    if (/^SELECT id, ran_at FROM ov_cron_runs ORDER BY ran_at DESC, id DESC$/i.test(sql)) {
      return getTableOrThrow('ov_cron_runs')
        .slice()
        .sort((a, b) => (Number(b.ran_at) - Number(a.ran_at)) || String(b.id).localeCompare(String(a.id)))
        .map((r) => ({ id: r.id, ran_at: r.ran_at }));
    }
    if (/^SELECT slot, payload_json, updated_at FROM ov_featured_showcase WHERE slot = \?$/i.test(sql)) {
      return getTableOrThrow('ov_featured_showcase')
        .filter((r) => r.slot === p[0])
        .map((r) => ({ ...r }));
    }
    if (/FROM ov_leaderboard ORDER BY xp DESC LIMIT 250$/i.test(sql)) {
      return getTableOrThrow('ov_leaderboard')
        .slice()
        .sort((a, b) => Number(b.xp) - Number(a.xp))
        .slice(0, 250)
        .map((r) => ({ ...r }));
    }
    if (/^SELECT id, stats_json, created_at FROM ov_users LIMIT 500$/i.test(sql)) {
      return getTableOrThrow('ov_users')
        .slice(0, 500)
        .map((r) => ({ id: r.id, stats_json: r.stats_json, created_at: r.created_at }));
    }
    if (/FROM ov_realms WHERE visibility = 'public' ORDER BY player_count DESC, updated_at DESC LIMIT 24$/i.test(sql)) {
      return getTableOrThrow('ov_realms')
        .filter((r) => r.visibility === 'public')
        .sort((a, b) => (Number(b.player_count) - Number(a.player_count)) || (Number(b.updated_at) - Number(a.updated_at)))
        .slice(0, 24)
        .map((r) => ({ ...r }));
    }
    if (/FROM ov_map_worlds WHERE is_public = 1 ORDER BY tile_count DESC, updated_at DESC LIMIT 24$/i.test(sql)) {
      return getTableOrThrow('ov_map_worlds')
        .filter((r) => Number(r.is_public) === 1)
        .sort((a, b) => (Number(b.tile_count) - Number(a.tile_count)) || (Number(b.updated_at) - Number(a.updated_at)))
        .slice(0, 24)
        .map((r) => ({ ...r }));
    }
    if (/FROM ov_replays WHERE visibility = 'public' ORDER BY likes DESC, views DESC, created_at DESC LIMIT 24$/i.test(sql)) {
      return getTableOrThrow('ov_replays')
        .filter((r) => r.visibility === 'public')
        .sort((a, b) => (Number(b.likes) - Number(a.likes)) || (Number(b.views) - Number(a.views)) || (Number(b.created_at) - Number(a.created_at)))
        .slice(0, 24)
        .map((r) => ({ ...r }));
    }
    if (/FROM ov_packs ORDER BY likes DESC, downloads DESC, created_at DESC LIMIT 24$/i.test(sql)) {
      return getTableOrThrow('ov_packs')
        .slice()
        .sort((a, b) => (Number(b.likes) - Number(a.likes)) || (Number(b.downloads) - Number(a.downloads)) || (Number(b.created_at) - Number(a.created_at)))
        .slice(0, 24)
        .map((r) => ({ ...r }));
    }
    if (/FROM ov_gallery ORDER BY likes DESC, downloads DESC, created_at DESC LIMIT 24$/i.test(sql)) {
      return getTableOrThrow('ov_gallery')
        .slice()
        .sort((a, b) => (Number(b.likes) - Number(a.likes)) || (Number(b.downloads) - Number(a.downloads)) || (Number(b.created_at) - Number(a.created_at)))
        .slice(0, 24)
        .map((r) => ({ ...r }));
    }
    throw new Error(`Unhandled SELECT in cron mock DB: ${sql}`);
  }

  function deleteMatching(tableName, pred) {
    const rows = getTableOrThrow(tableName);
    const before = rows.length;
    const kept = rows.filter((r) => !pred(r));
    tables.set(tableName, kept);
    return { meta: { changes: before - kept.length } };
  }

  function executeWrite(sql, p) {
    const createMatch = sql.match(/^CREATE TABLE IF NOT EXISTS ([A-Za-z0-9_]+)/i);
    if (createMatch) {
      const tbl = createMatch[1];
      if (!tables.has(tbl)) tables.set(tbl, []);
      return { meta: { changes: 0 } };
    }

    if (/^INSERT INTO ov_cron_runs /i.test(sql)) {
      const rows = getTableOrThrow('ov_cron_runs');
      rows.push({
        id: p[0],
        job: p[1],
        status: p[2],
        summary_json: p[3],
        ran_at: Number(p[4])
      });
      return { meta: { changes: 1 } };
    }

    if (/^INSERT INTO ov_featured_showcase /i.test(sql)) {
      const rows = getTableOrThrow('ov_featured_showcase');
      const idx = rows.findIndex((r) => r.slot === p[0]);
      const rec = { slot: p[0], payload_json: p[1], updated_at: Number(p[2]) };
      if (idx >= 0) rows[idx] = rec;
      else rows.push(rec);
      return { meta: { changes: 1 } };
    }

    if (/^DELETE FROM ov_sessions WHERE expires_at < \?$/i.test(sql)) {
      return deleteMatching('ov_sessions', (r) => Number(r.expires_at) < Number(p[0]));
    }
    if (/^DELETE FROM ov_rooms WHERE updated_at < \?$/i.test(sql)) {
      return deleteMatching('ov_rooms', (r) => Number(r.updated_at) < Number(p[0]));
    }
    if (/^DELETE FROM ov_room_signals WHERE created_at < \?$/i.test(sql)) {
      return deleteMatching('ov_room_signals', (r) => Number(r.created_at) < Number(p[0]));
    }
    if (/^DELETE FROM ov_signals WHERE created_at < \?$/i.test(sql)) {
      return deleteMatching('ov_signals', (r) => Number(r.created_at) < Number(p[0]));
    }
    if (/^DELETE FROM ov_relay_events WHERE created_at < \?$/i.test(sql)) {
      return deleteMatching('ov_relay_events', (r) => Number(r.created_at) < Number(p[0]));
    }
    if (/^DELETE FROM ov_world_invites WHERE expires_at > 0 AND expires_at < \?$/i.test(sql)) {
      return deleteMatching('ov_world_invites', (r) => Number(r.expires_at) > 0 && Number(r.expires_at) < Number(p[0]));
    }
    if (/^UPDATE ov_presence SET status = 'offline' WHERE status != 'offline' AND updated_at < \?$/i.test(sql)) {
      const rows = getTableOrThrow('ov_presence');
      let changed = 0;
      for (const r of rows) {
        if (r.status !== 'offline' && Number(r.updated_at) < Number(p[0])) {
          r.status = 'offline';
          changed++;
        }
      }
      return { meta: { changes: changed } };
    }
    if (/^DELETE FROM ov_visit_links WHERE \(expires_at > 0 AND expires_at < \?\) OR \(revoked = 1 AND created_at < \?\)$/i.test(sql)) {
      return deleteMatching('ov_visit_links', (r) => {
        const expiredOld = Number(r.expires_at) > 0 && Number(r.expires_at) < Number(p[0]);
        const revokedOld = Number(r.revoked) === 1 && Number(r.created_at) < Number(p[1]);
        return expiredOld || revokedOld;
      });
    }
    if (/^DELETE FROM ov_map_pins WHERE updated_at < \?$/i.test(sql)) {
      return deleteMatching('ov_map_pins', (r) => Number(r.updated_at) < Number(p[0]));
    }
    if (/^DELETE FROM ov_realm_deltas WHERE realm_id = \? AND seq <= \?$/i.test(sql)) {
      return deleteMatching('ov_realm_deltas', (r) => r.realm_id === p[0] && Number(r.seq) <= Number(p[1]));
    }
    if (/^DELETE FROM ov_world_snapshots WHERE id = \?$/i.test(sql)) {
      return deleteMatching('ov_world_snapshots', (r) => r.id === p[0]);
    }
    if (/^DELETE FROM ov_cron_runs WHERE id = \?$/i.test(sql)) {
      return deleteMatching('ov_cron_runs', (r) => r.id === p[0]);
    }

    throw new Error(`Unhandled WRITE in cron mock DB: ${sql}`);
  }

  return {
    tables,
    prepare(rawSql) {
      const sql = norm(rawSql);
      assertMySql(sql);
      let params = [];
      const stmt = {
        bind(...args) {
          params = args;
          return stmt;
        },
        async first() {
          const res = await stmt.all();
          return res.results[0] || null;
        },
        async all() {
          return { results: executeSelect(sql, params) };
        },
        async run() {
          return executeWrite(sql, params);
        }
      };
      return stmt;
    }
  };
}

function createMockStorage(initialObjects = {}) {
  const objects = new Map(Object.entries(initialObjects));
  const deletedKeys = [];
  return {
    objects,
    deletedKeys,
    async delete(key) {
      deletedKeys.push(key);
      objects.delete(key);
    }
  };
}

function makeReq(urlPath, headers = {}, method = 'GET') {
  return new Request(`https://openvoxel.space.fast${urlPath}`, {
    method,
    headers
  });
}

// =============================================================================
// 1. sf.jsonc Configuration Tests
// =============================================================================

console.log('\n[1/5] Validating sf.jsonc Spacefast configuration...');

await test('sf.jsonc exists, is valid JSON, and declares official $schema & cleanUrls', async () => {
  const sfPath = path.join(ROOT, 'sf.jsonc');
  assert.equal(fs.existsSync(sfPath), true, 'sf.jsonc must exist at project root');
  const raw = fs.readFileSync(sfPath, 'utf8');
  assert.ok(Buffer.byteLength(raw, 'utf8') < 256 * 1024, 'sf.jsonc must stay under 256 KiB cap');
  const cfg = JSON.parse(raw);

  assert.equal(cfg.$schema, 'https://spacefast.com/schemas/sf.json');
  assert.equal(cfg.cleanUrls, true);
  assert.ok(Array.isArray(cfg.crons), 'crons must be an array');
  assert.ok(Array.isArray(cfg.headers), 'headers must be an array');
});

await test('sf.jsonc declares exactly 3 Free-plan simple crons with valid literal paths', async () => {
  const cfg = JSON.parse(fs.readFileSync(path.join(ROOT, 'sf.jsonc'), 'utf8'));
  assert.equal(cfg.crons.length, 3, 'Free / Personal plan supports exactly 3 simple crons');

  const pathRe = /^\/[^*:?#\s\\]*$/;
  const simpleScheduleRe = /^(hourly|daily|twicedaily|weekly|[1-9]\d*[hdw])$/;
  const slugKeys = new Set();

  for (const cron of cfg.crons) {
    assert.equal(typeof cron.path, 'string');
    assert.ok(cron.path.length <= 512, `Cron path too long: ${cron.path}`);
    assert.match(cron.path, pathRe, `Invalid Spacefast literal cron path: ${cron.path}`);
    assert.match(cron.schedule, simpleScheduleRe, `Schedule must be a simple cron: ${cron.schedule}`);
    const slugKey = cron.path.replace(/^\/+/, '').replace(/[^A-Za-z0-9]+/g, '-').toLowerCase();
    assert.ok(/[a-z0-9]/.test(slugKey), `Slug key must contain alphanumeric chars: ${cron.path}`);
    assert.equal(slugKeys.has(slugKey), false, `Duplicate cron slug key: ${slugKey}`);
    slugKeys.add(slugKey);
  }

  assert.deepEqual(cfg.crons, [
    { path: '/api/cron/cleanup', schedule: 'hourly' },
    { path: '/api/cron/compact', schedule: 'daily' },
    { path: '/api/cron/featured', schedule: 'daily' }
  ]);
});

await test('sf.jsonc declares valid security headers and /assets/* immutable cache headers', async () => {
  const cfg = JSON.parse(fs.readFileSync(path.join(ROOT, 'sf.jsonc'), 'utf8'));
  const headerNameRe = /^[A-Za-z0-9-]+$/;
  const reservedRe = /^(x-spacefast-|strict-transport-security|set-cookie|content-encoding|content-length|transfer-encoding|host|date|server|basic-auth)/i;

  for (const rule of cfg.headers) {
    assert.equal(typeof rule.source, 'string');
    assert.ok(Array.isArray(rule.headers) && rule.headers.length > 0);
    // Spacefast pattern grammar allows at most one wildcard `*`
    const wildcardCount = (rule.source.match(/\*/g) || []).length;
    assert.ok(wildcardCount <= 1, `Header source "${rule.source}" must not contain more than one '*'`);
    for (const h of rule.headers) {
      assert.match(h.key, headerNameRe);
      assert.equal(reservedRe.test(h.key), false, `Header "${h.key}" is platform-reserved`);
      assert.equal(typeof h.value, 'string');
    }
  }

  const globalRule = cfg.headers.find((r) => r.source === '/*');
  assert.ok(globalRule, 'Catch-all /* security header rule must exist');
  const globalMap = Object.fromEntries(globalRule.headers.map((h) => [h.key, h.value]));
  assert.equal(globalMap['X-Content-Type-Options'], 'nosniff');
  assert.equal(globalMap['X-Frame-Options'], 'DENY');
  assert.equal(globalMap['Referrer-Policy'], 'strict-origin-when-cross-origin');
  assert.equal(globalMap['Permissions-Policy'], 'camera=(), geolocation=(), payment=()');

  const assetsRule = cfg.headers.find((r) => r.source === '/assets/*');
  assert.ok(assetsRule, '/assets/* cache header rule must exist');
  const assetsMap = Object.fromEntries(assetsRule.headers.map((h) => [h.key, h.value]));
  assert.equal(assetsMap['Cache-Control'], 'public, max-age=31536000, immutable');
});

// =============================================================================
// 2. Cron Authentication & Security Tests
// =============================================================================

console.log('\n[2/5] Testing cron auth gating, secret comparison & HTTP methods...');

const CRON_ROUTES = [
  { name: 'cleanup', path: '/api/cron/cleanup', mod: cleanupFn },
  { name: 'compact', path: '/api/cron/compact', mod: compactFn },
  { name: 'featured', path: '/api/cron/featured', mod: featuredCronFn }
];

for (const route of CRON_ROUTES) {
  await test(`${route.path} rejects unauthenticated public requests with 401`, async () => {
    const db = createCronMockDB();
    const res = await route.mod.GET(makeReq(route.path), { env: { DB: db, CRON_SECRET: 'top-secret-key-123' } });
    assert.equal(res.status, 401);
    assert.equal(res.headers.get('Cache-Control'), 'no-store');
    assert.equal(res.headers.get('X-Content-Type-Options'), 'nosniff');
    assert.equal(res.headers.get('X-Frame-Options'), 'DENY');
    const body = await res.json();
    assert.equal(body.ok, false);
  });

  await test(`${route.path} rejects falsy x-spacefast-cron headers ("false" / "0")`, async () => {
    const db = createCronMockDB();
    const r1 = await route.mod.GET(makeReq(route.path, { 'x-spacefast-cron': 'false' }), { env: { DB: db } });
    const r2 = await route.mod.GET(makeReq(route.path, { 'x-spacefast-cron': '0' }), { env: { DB: db } });
    assert.equal(r1.status, 401);
    assert.equal(r2.status, 401);
  });

  await test(`${route.path} rejects wrong Bearer CRON_SECRET with 403`, async () => {
    const db = createCronMockDB();
    const res = await route.mod.GET(
      makeReq(route.path, { Authorization: 'Bearer wrong-secret-value' }),
      { env: { DB: db, CRON_SECRET: 'correct-secret-value' } }
    );
    assert.equal(res.status, 403);
    const body = await res.json();
    assert.equal(body.ok, false);
  });

  await test(`${route.path} rejects Bearer token when CRON_SECRET is unset`, async () => {
    const db = createCronMockDB();
    const res = await route.mod.GET(
      makeReq(route.path, { Authorization: 'Bearer anything' }),
      { env: { DB: db } }
    );
    assert.equal(res.status, 403);
  });

  await test(`${route.path} rejects unauthenticated call even when env.DB is missing (no info leak)`, async () => {
    const res = await route.mod.GET(makeReq(route.path), { env: {} });
    assert.equal(res.status, 401);
  });

  await test(`${route.path} succeeds (200) with x-spacefast-cron header on empty DB (graceful skipped)`, async () => {
    const db = createCronMockDB();
    const res = await route.mod.GET(makeReq(route.path, { 'x-spacefast-cron': '1' }), { env: { DB: db } });
    assert.equal(res.status, 200);
    const body = await res.json();
    assert.equal(body.ok, true);
    assert.equal(body.job, route.name);
    assert.ok(Array.isArray(body.skipped) && body.skipped.length > 0, 'Missing tables must be reported in skipped');
    assert.equal(db.tables.get('ov_cron_runs').length, 1, 'Receipt must be logged in ov_cron_runs');
  });

  await test(`${route.path} succeeds (200) with valid Bearer CRON_SECRET`, async () => {
    const db = createCronMockDB();
    const res = await route.mod.GET(
      makeReq(route.path, { Authorization: 'Bearer super-secret-cron-token-2026' }),
      { env: { DB: db, CRON_SECRET: 'super-secret-cron-token-2026' } }
    );
    assert.equal(res.status, 200);
    const body = await res.json();
    assert.equal(body.ok, true);
    assert.equal(body.job, route.name);
  });

  await test(`${route.path} rejects POST/PUT/DELETE with 405 and enforces strict CORS on OPTIONS`, async () => {
    const rPost = await route.mod.POST(makeReq(route.path, {}, 'POST'));
    assert.equal(rPost.status, 405);
    assert.equal(rPost.headers.get('Allow'), 'GET, OPTIONS');

    const rOptGood = await route.mod.OPTIONS(makeReq(route.path, { Origin: 'https://openvoxel.space.fast' }, 'OPTIONS'));
    assert.equal(rOptGood.status, 204);
    assert.equal(rOptGood.headers.get('Access-Control-Allow-Origin'), 'https://openvoxel.space.fast');

    const rOptBad = await route.mod.OPTIONS(makeReq(route.path, { Origin: 'https://attacker.example' }, 'OPTIONS'));
    assert.equal(rOptBad.status, 204);
    assert.equal(rOptBad.headers.get('Access-Control-Allow-Origin'), null);
  });
}

// =============================================================================
// 3. /api/cron/cleanup Functional Tests
// =============================================================================

console.log('\n[3/5] Testing /api/cron/cleanup deletion & staleness behavior...');

await test('cleanup purges expired/stale records and preserves active rows across all tables', async () => {
  const now = Date.now();
  const min = 60 * 1000;
  const day = 24 * 60 * 60 * 1000;

  const db = createCronMockDB({
    ov_sessions: [
      { token_hash: 'expired_1', user_id: 'u1', expires_at: now - 5 * min, created_at: now - 10 * day },
      { token_hash: 'expired_2', user_id: 'u2', expires_at: now - 1000, created_at: now - 5 * day },
      { token_hash: 'active_1', user_id: 'u3', expires_at: now + 10 * day, created_at: now - day }
    ],
    ov_rooms: [
      { code: 'OLD1', updated_at: now - 45 * min },
      { code: 'ACT1', updated_at: now - 5 * min }
    ],
    ov_room_signals: [
      { id: 'rs_old', created_at: now - 40 * min },
      { id: 'rs_new', created_at: now - 2 * min }
    ],
    ov_signals: [
      { id: 's_old_1', created_at: now - 60 * min },
      { id: 's_old_2', created_at: now - 35 * min },
      { id: 's_new', created_at: now - 1 * min }
    ],
    ov_relay_events: [
      { id: 1, created_at: now - 90 * min },
      { id: 2, created_at: now - 2 * min }
    ],
    ov_world_invites: [
      { id: 'inv_exp', expires_at: now - 10 * min },
      { id: 'inv_ok', expires_at: now + 30 * min }
    ],
    ov_presence: [
      { user_id: 'p_stale', status: 'online', updated_at: now - 15 * min },
      { user_id: 'p_already_off', status: 'offline', updated_at: now - 30 * min },
      { user_id: 'p_fresh', status: 'online', updated_at: now - 2 * min }
    ],
    ov_visit_links: [
      { token: 'vl_exp_old', expires_at: now - 9 * day, revoked: 0, created_at: now - 20 * day },
      { token: 'vl_rev_old', expires_at: 0, revoked: 1, created_at: now - 10 * day },
      { token: 'vl_exp_recent', expires_at: now - 2 * day, revoked: 0, created_at: now - 5 * day },
      { token: 'vl_perm_ok', expires_at: 0, revoked: 0, created_at: now - 30 * day }
    ],
    ov_map_pins: [
      { world_id: 'w1', user_id: 'u1', updated_at: now - 10 * min },
      { world_id: 'w1', user_id: 'u2', updated_at: now - 6 * min },
      { world_id: 'w1', user_id: 'u3', updated_at: now - 1 * min }
    ]
  });

  const res = await cleanupFn.GET(makeReq('/api/cron/cleanup', { 'x-spacefast-cron': 'hourly' }), { env: { DB: db } });
  assert.equal(res.status, 200);
  const body = await res.json();

  assert.equal(body.ok, true);
  assert.equal(body.job, 'cleanup');
  assert.equal(body.status, 'ok');
  assert.deepEqual(body.skipped, []);

  assert.equal(body.counts.ov_sessions, 2);
  assert.equal(body.counts.ov_rooms, 1);
  assert.equal(body.counts.ov_room_signals, 1);
  assert.equal(body.counts.ov_signals, 2);
  assert.equal(body.counts.ov_relay_events, 1);
  assert.equal(body.counts.ov_world_invites, 1);
  assert.equal(body.counts.ov_presence, 1);
  assert.equal(body.counts.ov_visit_links, 2);
  assert.equal(body.counts.ov_map_pins, 2);
  assert.equal(body.totalAffected, 13);

  // Verify surviving rows
  assert.equal(db.tables.get('ov_sessions').length, 1);
  assert.equal(db.tables.get('ov_sessions')[0].token_hash, 'active_1');
  assert.equal(db.tables.get('ov_rooms').length, 1);
  assert.equal(db.tables.get('ov_rooms')[0].code, 'ACT1');
  assert.equal(db.tables.get('ov_presence').find((p) => p.user_id === 'p_stale').status, 'offline');
  assert.equal(db.tables.get('ov_presence').find((p) => p.user_id === 'p_fresh').status, 'online');
  assert.equal(db.tables.get('ov_visit_links').length, 2);
  assert.equal(db.tables.get('ov_map_pins').length, 1);
  assert.equal(db.tables.get('ov_map_pins')[0].user_id, 'u3');

  // Receipt logged
  const receipts = db.tables.get('ov_cron_runs');
  assert.equal(receipts.length, 1);
  assert.equal(receipts[0].job, 'cleanup');
  const parsedSummary = JSON.parse(receipts[0].summary_json);
  assert.equal(parsedSummary.totalAffected, 13);
});

// =============================================================================
// 4. /api/cron/compact Functional Tests
// =============================================================================

console.log('\n[4/5] Testing /api/cron/compact delta compaction, snapshot/STORAGE pruning & run cap...');

await test('compact prunes old realm deltas, excess auto snapshots + env.STORAGE objects, and >90 cron runs', async () => {
  const now = Date.now();

  // Realm r1 has base_version = 30 and 35 deltas (seq 1..35) -> should keep 11..30 (20 safety window) + 31..35 (uncompacted) and prune 1..10 (10 rows)
  // Realm r2 has base_version = 1 and 5 deltas -> 0 pruned
  const realmDeltas = [];
  for (let s = 1; s <= 35; s++) {
    realmDeltas.push({ seq: s, realm_id: 'r1', author_id: 'u1', ops_json: '[]', created_at: now - (40 - s) * 1000 });
  }
  for (let s = 1; s <= 5; s++) {
    realmDeltas.push({ seq: s + 100, realm_id: 'r2', author_id: 'u2', ops_json: '[]', created_at: now - s * 1000 });
  }

  // World w1 has 20 snapshots: 4 manual + 16 auto -> should prune 5 oldest auto snapshots (keeping 15 total & all 4 manual)
  const snapshots = [];
  const storageInit = {};
  for (let i = 1; i <= 16; i++) {
    const sid = i <= 6 ? `blob_auto_${i}` : '';
    if (sid) storageInit[sid] = `payload-${i}`;
    snapshots.push({
      id: `snap_auto_${i}`,
      world_id: 'w1',
      kind: 'auto',
      storage_id: sid,
      created_at: now - (30 - i) * 60000
    });
  }
  for (let i = 1; i <= 4; i++) {
    const sid = `blob_manual_${i}`;
    storageInit[sid] = `manual-payload-${i}`;
    snapshots.push({
      id: `snap_manual_${i}`,
      world_id: 'w1',
      kind: 'manual',
      storage_id: sid,
      created_at: now - (50 - i) * 60000 // older than auto snapshots, must STILL be preserved!
    });
  }
  // World w2 has 5 snapshots -> untouched
  for (let i = 1; i <= 5; i++) {
    snapshots.push({
      id: `snap_w2_${i}`,
      world_id: 'w2',
      kind: 'auto',
      storage_id: `blob_w2_${i}`,
      created_at: now - i * 60000
    });
    storageInit[`blob_w2_${i}`] = `w2-${i}`;
  }

  // 95 prior ov_cron_runs rows -> should prune 6 oldest so 89 + 1 new = 90 total
  const priorRuns = [];
  for (let i = 1; i <= 95; i++) {
    priorRuns.push({
      id: `old_run_${String(i).padStart(3, '0')}`,
      job: 'cleanup',
      status: 'ok',
      summary_json: '{}',
      ran_at: now - (100 - i) * 60000
    });
  }

  const db = createCronMockDB({
    ov_realms: [
      { id: 'r1', base_version: 30 },
      { id: 'r2', base_version: 1 }
    ],
    ov_realm_deltas: realmDeltas,
    ov_world_snapshots: snapshots,
    ov_cron_runs: priorRuns
  });
  const storage = createMockStorage(storageInit);

  const res = await compactFn.GET(
    makeReq('/api/cron/compact', { Authorization: 'Bearer daily-compact-secret' }),
    { env: { DB: db, STORAGE: storage, CRON_SECRET: 'daily-compact-secret' } }
  );
  assert.equal(res.status, 200);
  const body = await res.json();

  assert.equal(body.ok, true);
  assert.equal(body.job, 'compact');
  assert.equal(body.counts.ov_realm_deltas, 10);
  assert.equal(body.counts.ov_world_snapshots, 5);
  assert.equal(body.counts.storage_objects_deleted, 5);
  assert.equal(body.counts.ov_cron_runs, 6);

  // Verify realm deltas remaining
  const r1Left = db.tables.get('ov_realm_deltas').filter((d) => d.realm_id === 'r1');
  assert.equal(r1Left.length, 25); // 20 safety window (11..30) + 5 newer (31..35)
  assert.equal(Math.min(...r1Left.map((d) => d.seq)), 11);
  assert.equal(db.tables.get('ov_realm_deltas').filter((d) => d.realm_id === 'r2').length, 5);

  // Verify snapshots remaining & STORAGE deletions
  const w1Snaps = db.tables.get('ov_world_snapshots').filter((s) => s.world_id === 'w1');
  assert.equal(w1Snaps.length, 15);
  assert.equal(w1Snaps.filter((s) => s.kind === 'manual').length, 4, 'Manual snapshots must never be pruned');
  assert.deepEqual(
    storage.deletedKeys.slice().sort(),
    ['blob_auto_1', 'blob_auto_2', 'blob_auto_3', 'blob_auto_4', 'blob_auto_5']
  );
  assert.equal(storage.objects.has('blob_auto_6'), true, 'Unpruned auto snapshot blob must remain');
  assert.equal(storage.objects.has('blob_manual_1'), true, 'Manual snapshot blob must remain');

  // Verify ov_cron_runs capped at 90 total rows
  assert.equal(db.tables.get('ov_cron_runs').length, 90);
  assert.equal(db.tables.get('ov_cron_runs').some((r) => r.id === 'old_run_001'), false);
  assert.equal(db.tables.get('ov_cron_runs').some((r) => r.id === body.runId), true);
});

// =============================================================================
// 5. /api/cron/featured & Public GET /api/featured Tests
// =============================================================================

console.log('\n[5/5] Testing /api/cron/featured rollup, anomaly flagging & public /api/featured...');

await test('GET /api/featured returns graceful empty default before cron runs + CDN cache & security headers', async () => {
  const db = createCronMockDB(); // ov_featured_showcase does not exist yet
  const res = await featuredApiFn.GET(
    makeReq('/api/featured', { Origin: 'https://openvoxel.space.fast' }),
    { env: { DB: db } }
  );
  assert.equal(res.status, 200);
  assert.equal(res.headers.get('Cache-Control'), 'public, max-age=300');
  assert.equal(res.headers.get('X-Content-Type-Options'), 'nosniff');
  assert.equal(res.headers.get('X-Frame-Options'), 'DENY');
  assert.equal(res.headers.get('Referrer-Policy'), 'strict-origin-when-cross-origin');
  assert.equal(res.headers.get('Permissions-Policy'), 'camera=(), geolocation=(), payment=()');
  assert.equal(res.headers.get('Access-Control-Allow-Origin'), 'https://openvoxel.space.fast');

  const body = await res.json();
  assert.equal(body.ok, true);
  assert.equal(body.generated, false);
  assert.deepEqual(body.leaderboard.topByXp, []);
  assert.deepEqual(body.featured.realms, []);
  assert.deepEqual(body.featured.gallery, []);

  // Rejects disallowed CORS origin (does not echo Access-Control-Allow-Origin)
  const badCors = await featuredApiFn.GET(
    makeReq('/api/featured', { Origin: 'https://malicious.example' }),
    { env: { DB: db } }
  );
  assert.equal(badCors.status, 200);
  assert.equal(badCors.headers.get('Access-Control-Allow-Origin'), null);

  // Read-only enforcement
  const postRes = await featuredApiFn.POST(makeReq('/api/featured', {}, 'POST'));
  assert.equal(postRes.status, 405);
  assert.equal(postRes.headers.get('Cache-Control'), 'no-store');
});

await test('featured cron computes seasonal rollup, flags anomalies without deleting accounts, and serves public showcase', async () => {
  const now = Date.now();
  const day = 24 * 60 * 60 * 1000;

  const db = createCronMockDB({
    ov_users: [
      { id: 'u_alice', stats_json: JSON.stringify({ blocksPlaced: 42000 }), created_at: now - 30 * day },
      { id: 'u_bob', stats_json: JSON.stringify({ blocksPlaced: 18500 }), created_at: now - 20 * day },
      { id: 'u_cheater_1', stats_json: JSON.stringify({ blocksPlaced: 100 }), created_at: now - 10 * day },
      { id: 'u_cheater_2', stats_json: JSON.stringify({ blocksPlaced: 90000 }), created_at: now - 5 * 60 * 1000 } // brand new 5m old account!
    ],
    ov_leaderboard: [
      {
        player_key: 'u:u_alice', user_id: 'u_alice', username: 'AliceBuilder',
        xp: 120000, level: 50, badge: 'Mythic', blocks_mined: 35000, mobs_slain: 420,
        bosses_defeated: 8, coins: 25000, minigame_wins: 12, advancements: 48, updated_at: now - 1000
      },
      {
        player_key: 'u:u_bob', user_id: 'u_bob', username: 'BobSlayer',
        xp: 85000, level: 42, badge: 'Legend', blocks_mined: 12000, mobs_slain: 3100,
        bosses_defeated: 22, coins: 19000, minigame_wins: 30, advancements: 64, updated_at: now - 2000
      },
      {
        player_key: 'u:u_cheater_1', user_id: 'u_cheater_1', username: 'SpikeBot',
        xp: 9999999, level: 448, badge: 'Mythic', blocks_mined: 10, mobs_slain: 0,
        bosses_defeated: 0, coins: 0, minigame_wins: 0, advancements: 5, updated_at: now - 500
      },
      {
        player_key: 'u:u_cheater_2', user_id: 'u_cheater_2', username: 'FreshSpeedhack',
        xp: 250000, level: 71, badge: 'Mythic', blocks_mined: 95000, mobs_slain: 500,
        bosses_defeated: 2, coins: 5000, minigame_wins: 0, advancements: 10, updated_at: now - 300
      }
    ],
    ov_realms: [
      { id: 'rm_pub1', name: 'Sky Citadel', seed: 101, mode: 'survival', owner_name: 'AliceBuilder', visibility: 'public', base_version: 4, player_count: 6, max_players: 8, updated_at: now - 1000 },
      { id: 'rm_priv1', name: 'Secret Base', seed: 202, mode: 'survival', owner_name: 'BobSlayer', visibility: 'private', base_version: 2, player_count: 2, max_players: 8, updated_at: now - 500 }
    ],
    ov_map_worlds: [
      { world_id: 'mw_pub1', owner_name: 'AliceBuilder', name: 'Emerald Archipelago', seed: 777, mode: 'default', is_public: 1, realm_id: 'rm_pub1', spawn_x: 0, spawn_z: 0, tile_count: 144, updated_at: now - 1000 },
      { world_id: 'mw_priv1', owner_name: 'BobSlayer', name: 'Hidden Bunker', seed: 888, mode: 'default', is_public: 0, realm_id: '', spawn_x: 10, spawn_z: 10, tile_count: 500, updated_at: now - 500 }
    ],
    ov_replays: [
      { id: 'rep_pub1', title: 'Warden No-Hit Boss Run', description: 'Clean victory', owner_name: 'BobSlayer', world_mode: 'hardcore', duration_ms: 94000, visibility: 'public', views: 512, likes: 88, created_at: now - 3000 },
      { id: 'rep_priv1', title: 'Private Draft', description: 'WIP', owner_name: 'AliceBuilder', world_mode: 'creative', duration_ms: 12000, visibility: 'private', views: 1, likes: 0, created_at: now - 1000 }
    ],
    ov_packs: [
      { id: 'pk_1', kind: 'resource_pack', name: 'Crisp Pastel 16x', description: 'Warm blocks', version: '1.2.0', author_name: 'PixelCraft', remix_count: 4, downloads: 320, likes: 75, created_at: now - 5000 }
    ],
    ov_gallery: [
      { id: 'gal_1', kind: 'blueprint', title: 'Medieval Guard Tower', description: 'Stone tower', author_name: 'OpenVoxel Builders', tags: 'medieval,tower', likes: 92, downloads: 210, created_at: now - 6000 }
    ]
  });

  // Trigger daily featured cron
  const cronRes = await featuredCronFn.GET(
    makeReq('/api/cron/featured', { 'x-spacefast-cron': 'daily' }),
    { env: { DB: db } }
  );
  assert.equal(cronRes.status, 200);
  const cronBody = await cronRes.json();

  assert.equal(cronBody.ok, true);
  assert.equal(cronBody.job, 'featured');
  assert.equal(cronBody.anomaliesFlagged, 2);
  assert.equal(cronBody.counts.ov_leaderboard, 2);
  assert.equal(cronBody.counts.ov_realms, 1);
  assert.equal(cronBody.counts.ov_map_worlds, 1);
  assert.equal(cronBody.counts.ov_replays, 1);
  assert.equal(cronBody.counts.ov_packs, 1);
  assert.equal(cronBody.counts.ov_gallery, 1);

  // Critical invariant: anomaly accounts must NOT be deleted!
  assert.equal(db.tables.get('ov_leaderboard').length, 4, 'Anomalies must be flagged for review, never deleted');
  assert.equal(db.tables.get('ov_users').length, 4, 'User accounts must never be deleted by cron');

  // Verify internal anomalies review slot
  const anomalySlot = db.tables.get('ov_featured_showcase').find((r) => r.slot === 'anomalies');
  assert.ok(anomalySlot, 'Anomalies review slot must be persisted');
  const anomalyData = JSON.parse(anomalySlot.payload_json);
  assert.equal(anomalyData.count, 2);
  const spikeEntry = anomalyData.flagged.find((a) => a.username === 'SpikeBot');
  const velEntry = anomalyData.flagged.find((a) => a.username === 'FreshSpeedhack');
  assert.ok(spikeEntry && spikeEntry.reasons.includes('xp_out_of_bounds'));
  assert.ok(velEntry && velEntry.reasons.includes('impossible_new_account_velocity'));
  assert.equal(spikeEntry.action, 'review_only');

  // Now read via public GET /api/featured
  const pubRes = await featuredApiFn.GET(
    makeReq('/api/featured', { Origin: 'https://openvoxel.space.fast' }),
    { env: { DB: db } }
  );
  assert.equal(pubRes.status, 200);
  assert.equal(pubRes.headers.get('Cache-Control'), 'public, max-age=300');
  const pubBody = await pubRes.json();

  assert.equal(pubBody.ok, true);
  assert.equal(pubBody.generated, true);
  assert.equal(pubBody.leaderboard.totalPlayers, 2);
  assert.equal(pubBody.leaderboard.topByXp[0].username, 'AliceBuilder');
  assert.equal(pubBody.leaderboard.topByBlocksPlaced[0].username, 'AliceBuilder');
  assert.equal(pubBody.leaderboard.topByBlocksPlaced[0].blocksPlaced, 42000);
  assert.equal(pubBody.leaderboard.topByMobsDefeated[0].username, 'BobSlayer');
  assert.equal(pubBody.leaderboard.topByAchievements[0].username, 'BobSlayer');

  // Ensure anomalies are NOT in public top lists and internal flagged list is not exposed
  assert.equal(pubBody.leaderboard.topByXp.some((e) => e.username === 'SpikeBot' || e.username === 'FreshSpeedhack'), false);
  assert.equal(pubBody.flagged, undefined);

  // Verify public-only featured showcase items
  assert.equal(pubBody.featured.realms.length, 1);
  assert.equal(pubBody.featured.realms[0].id, 'rm_pub1');
  assert.equal(pubBody.featured.mapWorlds.length, 1);
  assert.equal(pubBody.featured.mapWorlds[0].worldId, 'mw_pub1');
  assert.equal(pubBody.featured.replays.length, 1);
  assert.equal(pubBody.featured.replays[0].id, 'rep_pub1');
  assert.equal(pubBody.featured.replays[0].durationSec, 94);
  assert.equal(pubBody.featured.packs.length, 1);
  assert.equal(pubBody.featured.packs[0].title, 'Crisp Pastel 16x');
  assert.equal(pubBody.featured.gallery.length, 1);
  assert.equal(pubBody.featured.gallery[0].title, 'Medieval Guard Tower');
});

// =============================================================================
// Summary
// =============================================================================

console.log(`\nCron & Showcase Suite: ${passed} passed, ${failed} failed.\n`);
if (failed > 0) {
  process.exit(1);
}
