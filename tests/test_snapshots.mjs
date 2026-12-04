#!/usr/bin/env node
/**
 * OpenVoxel — Time-Travel World Snapshots, Rollback & Read-Only Visit Links Test Suite
 *
 * Tests:
 *  - functions/api/snapshots.js (auth, env.STORAGE + MySQL payload_blob fallback, SHA-256 dedupe, 15-snapshot pruning,
 *                                atomic rollback + pre_rollback safety snapshot, ownership isolation, public visit links
 *                                with views / expiry / revocation, CORS + Origin/CSRF checks, 5xx hygiene)
 *  - src/snapshots.js           (MC.Snapshots: REST client, auto scheduler, rollback confirm gate, read-only spectator guards,
 *                                banner, modal rendering + XSS escaping, zero literal external URLs)
 *
 * Usage: node tests/test_snapshots.mjs
 */

import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';

import * as authFn from '../functions/api/auth.js';
import * as snapFn from '../functions/api/snapshots.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT = path.resolve(__dirname, '..');
const SRC = path.join(ROOT, 'src');

const ORIGIN = 'https://openvoxel.space.fast';

// =============================================================================
// In-Memory MySQL-Compatible DB Mock (env.DB) — rejects SQLite-only syntax
// =============================================================================

function createMockMySqlDB() {
  const tables = new Map();

  function assertMySqlCompatible(sql) {
    if (/\bAUTOINCREMENT\b/i.test(sql)) {
      throw new Error(`SQLite-only AUTOINCREMENT is forbidden in MySQL SQL: ${sql}`);
    }
    if (/\bINSERT\s+OR\s+REPLACE\b/i.test(sql)) {
      throw new Error(`SQLite-only INSERT OR REPLACE is forbidden in MySQL SQL: ${sql}`);
    }
    if (/\bstrftime\s*\(/i.test(sql)) {
      throw new Error(`SQLite-only strftime() is forbidden in MySQL SQL: ${sql}`);
    }
  }

  function splitTopLevel(str, delim = ',') {
    const parts = [];
    let depth = 0;
    let inStr = false;
    let cur = '';
    for (let i = 0; i < str.length; i++) {
      const ch = str[i];
      if (ch === "'" && str[i - 1] !== '\\') {
        inStr = !inStr;
        cur += ch;
      } else if (!inStr && ch === '(') {
        depth++;
        cur += ch;
      } else if (!inStr && ch === ')') {
        depth--;
        cur += ch;
      } else if (!inStr && depth === 0 && ch === delim) {
        parts.push(cur.trim());
        cur = '';
      } else {
        cur += ch;
      }
    }
    if (cur.trim()) parts.push(cur.trim());
    return parts;
  }

  function parseLiteral(tok, params, cursor) {
    const t = tok.trim();
    if (t === '?') return params[cursor.idx++];
    if (/^'(.*)'$/s.test(t)) return t.slice(1, -1).replace(/''/g, "'");
    if (/^-?\d+(\.\d+)?$/.test(t)) return Number(t);
    if (/^NULL$/i.test(t)) return null;
    return t;
  }

  function resolveCol(row, expr) {
    const k = expr.trim();
    if (Object.prototype.hasOwnProperty.call(row, k)) return row[k];
    const dot = k.indexOf('.');
    if (dot !== -1) {
      const shortName = k.slice(dot + 1);
      if (Object.prototype.hasOwnProperty.call(row, shortName)) return row[shortName];
    }
    return undefined;
  }

  function makeWherePredicate(whereSql, params, cursor) {
    if (!whereSql || !whereSql.trim()) return () => true;
    const raw = whereSql.trim();

    function splitKeywordTopLevel(s, kw) {
      const out = [];
      let depth = 0;
      let inStr = false;
      let start = 0;
      const re = new RegExp(`^\\s+${kw}\\s+`, 'i');
      for (let i = 0; i < s.length; i++) {
        const ch = s[i];
        if (ch === "'" && s[i - 1] !== '\\') inStr = !inStr;
        else if (!inStr && ch === '(') depth++;
        else if (!inStr && ch === ')') depth--;
        else if (!inStr && depth === 0) {
          const slice = s.slice(i);
          const m = slice.match(re);
          if (m) {
            out.push(s.slice(start, i).trim());
            i += m[0].length - 1;
            start = i + 1;
          }
        }
      }
      out.push(s.slice(start).trim());
      return out;
    }

    function tokenizeExpr(expr) {
      const s = expr.trim();
      if (s.startsWith('(') && s.endsWith(')')) {
        let depth = 0;
        let wrapsAll = true;
        for (let i = 0; i < s.length - 1; i++) {
          if (s[i] === '(') depth++;
          else if (s[i] === ')') {
            depth--;
            if (depth === 0) { wrapsAll = false; break; }
          }
        }
        if (wrapsAll) return tokenizeExpr(s.slice(1, -1));
      }

      const orParts = splitKeywordTopLevel(s, 'OR');
      if (orParts.length > 1) {
        const fns = orParts.map((p) => tokenizeExpr(p));
        return (row) => fns.some((fn) => fn(row));
      }

      const andParts = splitKeywordTopLevel(s, 'AND');
      if (andParts.length > 1) {
        const fns = andParts.map((p) => tokenizeExpr(p));
        return (row) => fns.every((fn) => fn(row));
      }

      const m = s.match(/^([A-Za-z0-9_.]+)\s*(=|!=|<>|>=|<=|>|<)\s*(.+)$/);
      if (!m) {
        throw new Error(`Unsupported WHERE clause in mock MySQL DB: ${s}`);
      }
      const col = m[1].trim();
      const op = m[2];
      const val = parseLiteral(m[3], params, cursor);
      return (row) => {
        const lhs = resolveCol(row, col);
        if (op === '=') return lhs === val || (typeof lhs === 'number' && typeof val === 'number' && lhs === val);
        if (op === '!=' || op === '<>') return lhs !== val;
        if (op === '>') return Number(lhs) > Number(val);
        if (op === '<') return Number(lhs) < Number(val);
        if (op === '>=') return Number(lhs) >= Number(val);
        if (op === '<=') return Number(lhs) <= Number(val);
        return false;
      };
    }

    return tokenizeExpr(raw);
  }

  function execute(sqlRaw, params) {
    assertMySqlCompatible(sqlRaw);
    const sql = sqlRaw.replace(/\s+/g, ' ').trim();
    const cursor = { idx: 0 };

    const createMatch = sql.match(/^CREATE TABLE IF NOT EXISTS\s+([A-Za-z0-9_]+)\s*\((.+)\)$/i);
    if (createMatch) {
      const tableName = createMatch[1];
      if (!tables.has(tableName)) {
        const defs = splitTopLevel(createMatch[2], ',');
        const columns = [];
        let pk = [];
        const uniques = [];
        for (const d of defs) {
          const pkM = d.match(/^PRIMARY KEY\s*\(([^)]+)\)/i);
          if (pkM) {
            pk = pkM[1].split(',').map((c) => c.trim());
            continue;
          }
          const uqM = d.match(/^UNIQUE KEY\s+[A-Za-z0-9_]+\s*\(([^)]+)\)/i);
          if (uqM) {
            uniques.push(uqM[1].split(',').map((c) => c.trim()));
            continue;
          }
          if (/^(?:INDEX|KEY)\b/i.test(d)) continue;
          const colM = d.match(/^([A-Za-z0-9_]+)\s+/);
          if (colM) {
            columns.push(colM[1]);
            if (/\bPRIMARY\s+KEY\b/i.test(d)) pk.push(colM[1]);
          }
        }
        tables.set(tableName, { columns, pk, uniques, rows: [] });
      }
      return { results: [], success: true, meta: { changes: 0 } };
    }

    const insMatch = sql.match(
      /^INSERT INTO\s+([A-Za-z0-9_]+)\s*\(([^)]+)\)\s*VALUES\s*\(([^)]+)\)(?:\s+ON DUPLICATE KEY UPDATE\s+(.+))?$/i
    );
    if (insMatch) {
      const tableName = insMatch[1];
      const tbl = tables.get(tableName);
      if (!tbl) throw new Error(`Table does not exist: ${tableName}`);
      const cols = insMatch[2].split(',').map((c) => c.trim());
      const valTokens = splitTopLevel(insMatch[3], ',');
      const newRow = {};
      for (let i = 0; i < cols.length; i++) {
        newRow[cols[i]] = parseLiteral(valTokens[i], params, cursor);
      }

      const conflictRow = tbl.rows.find((existing) => {
        if (tbl.pk.length > 0 && tbl.pk.every((k) => existing[k] === newRow[k])) return true;
        for (const uq of tbl.uniques) {
          if (uq.every((k) => existing[k] === newRow[k])) return true;
        }
        return false;
      });

      if (conflictRow) {
        if (!insMatch[4]) {
          throw new Error(`Duplicate key error on ${tableName}`);
        }
        const assignments = splitTopLevel(insMatch[4], ',');
        for (const a of assignments) {
          const am = a.match(/^([A-Za-z0-9_]+)\s*=\s*(.+)$/);
          if (!am) continue;
          const col = am[1].trim();
          const rhs = am[2].trim();
          const valFn = rhs.match(/^VALUES\(([A-Za-z0-9_]+)\)$/i);
          if (valFn) conflictRow[col] = newRow[valFn[1]];
          else if (Object.prototype.hasOwnProperty.call(conflictRow, rhs)) conflictRow[col] = conflictRow[rhs];
          else conflictRow[col] = parseLiteral(rhs, params, cursor);
        }
        return { results: [], success: true, meta: { changes: 1 } };
      }

      tbl.rows.push(newRow);
      return { results: [], success: true, meta: { changes: 1 } };
    }

    const updMatch = sql.match(/^UPDATE\s+([A-Za-z0-9_]+)\s+SET\s+(.+?)(?:\s+WHERE\s+(.+))?$/i);
    if (updMatch) {
      const tableName = updMatch[1];
      const tbl = tables.get(tableName);
      if (!tbl) throw new Error(`Table does not exist: ${tableName}`);
      const setItems = splitTopLevel(updMatch[2], ',').map((item) => {
        const am = item.match(/^([A-Za-z0-9_]+)\s*=\s*(.+)$/);
        if (!am) throw new Error(`Bad SET clause: ${item}`);
        const col = am[1].trim();
        const rhs = am[2].trim();
        const incM = rhs.match(/^([A-Za-z0-9_]+)\s*\+\s*(\d+)$/);
        if (incM) return { col, incCol: incM[1], incBy: Number(incM[2]) };
        return { col, val: parseLiteral(rhs, params, cursor) };
      });
      const pred = makeWherePredicate(updMatch[3], params, cursor);
      let changes = 0;
      for (const row of tbl.rows) {
        if (pred(row)) {
          for (const s of setItems) {
            if (s.incCol) row[s.col] = (Number(row[s.incCol]) || 0) + s.incBy;
            else row[s.col] = s.val;
          }
          changes++;
        }
      }
      return { results: [], success: true, meta: { changes } };
    }

    const delMatch = sql.match(/^DELETE FROM\s+([A-Za-z0-9_]+)(?:\s+WHERE\s+(.+))?$/i);
    if (delMatch) {
      const tableName = delMatch[1];
      const tbl = tables.get(tableName);
      if (!tbl) throw new Error(`Table does not exist: ${tableName}`);
      const pred = makeWherePredicate(delMatch[2], params, cursor);
      const before = tbl.rows.length;
      tbl.rows = tbl.rows.filter((r) => !pred(r));
      return { results: [], success: true, meta: { changes: before - tbl.rows.length } };
    }

    const selMatch = sql.match(
      /^SELECT\s+(.+?)\s+FROM\s+([A-Za-z0-9_]+)(?:\s+([A-Za-z0-9_]+))?(?:\s+WHERE\s+(.+?))?(?:\s+ORDER BY\s+(.+?))?(?:\s+LIMIT\s+(\d+))?$/i
    );
    if (selMatch) {
      const selectList = selMatch[1].trim();
      const baseTableName = selMatch[2];
      const whereSql = selMatch[4] || '';
      const orderSql = selMatch[5] || '';
      const limitVal = selMatch[6] ? Number(selMatch[6]) : null;

      const baseTbl = tables.get(baseTableName);
      if (!baseTbl) throw new Error(`Table does not exist: ${baseTableName}`);

      const workingRows = baseTbl.rows.map((r) => ({ ...r }));
      const pred = makeWherePredicate(whereSql, params, cursor);
      let filtered = workingRows.filter(pred);

      if (/^COUNT\(\*\)(?:\s+AS\s+([A-Za-z0-9_]+))?$/i.test(selectList)) {
        const m = selectList.match(/^COUNT\(\*\)(?:\s+AS\s+([A-Za-z0-9_]+))?$/i);
        const alias = m[1] || 'COUNT(*)';
        return { results: [{ [alias]: filtered.length }], success: true };
      }

      if (orderSql) {
        const orderSpecs = splitTopLevel(orderSql, ',').map((spec) => {
          const parts = spec.trim().split(/\s+/);
          return { col: parts[0], dir: (parts[1] || 'ASC').toUpperCase() === 'DESC' ? -1 : 1 };
        });
        filtered.sort((a, b) => {
          for (const sp of orderSpecs) {
            const va = resolveCol(a, sp.col);
            const vb = resolveCol(b, sp.col);
            if (va === vb) continue;
            if (typeof va === 'number' && typeof vb === 'number') {
              return (va - vb) * sp.dir;
            }
            return String(va ?? '').localeCompare(String(vb ?? '')) * sp.dir;
          }
          return 0;
        });
      }

      if (limitVal !== null) filtered = filtered.slice(0, limitVal);

      const projCols = selectList === '*' ? null : splitTopLevel(selectList, ',');
      const results = filtered.map((row) => {
        if (!projCols) return { ...row };
        const out = {};
        for (const pc of projCols) {
          const asM = pc.match(/^([A-Za-z0-9_.]+)\s+AS\s+([A-Za-z0-9_]+)$/i);
          if (asM) out[asM[2]] = resolveCol(row, asM[1]);
          else {
            const dot = pc.indexOf('.');
            const outKey = dot !== -1 ? pc.slice(dot + 1) : pc;
            out[outKey] = resolveCol(row, pc);
          }
        }
        return out;
      });

      return { results, success: true };
    }

    throw new Error(`Unsupported SQL in mock MySQL DB: ${sql}`);
  }

  return {
    _tables: tables,
    prepare(sql) {
      let bound = [];
      const stmt = {
        bind(...args) {
          bound = args;
          return stmt;
        },
        async run() { return execute(sql, bound); },
        async all() { return execute(sql, bound); },
        async first() {
          const res = execute(sql, bound);
          return res.results && res.results.length > 0 ? res.results[0] : null;
        }
      };
      return stmt;
    }
  };
}

// =============================================================================
// Helpers
// =============================================================================

function makeReq(urlPath, { method = 'GET', body, rawBody, cookie, bearer, origin, headers: extra } = {}) {
  const headers = new Headers();
  if (body !== undefined || rawBody !== undefined) headers.set('Content-Type', 'application/json');
  if (cookie) headers.set('Cookie', cookie);
  if (bearer) headers.set('Authorization', `Bearer ${bearer}`);
  if (origin) headers.set('Origin', origin);
  if (extra) for (const [k, v] of Object.entries(extra)) headers.set(k, v);
  return new Request(`${ORIGIN}${urlPath}`, {
    method,
    headers,
    body: rawBody !== undefined ? rawBody : (body !== undefined ? JSON.stringify(body) : undefined)
  });
}

function createMockStorage({ failUpload = false } = {}) {
  const objects = new Map();
  let seq = 0;
  return {
    objects,
    uploads: 0,
    deletes: 0,
    async upload(blob) {
      if (failUpload) throw new Error('storage offline');
      this.uploads++;
      const id = `obj_${++seq}_${Math.random().toString(36).slice(2, 8)}`;
      objects.set(id, typeof blob === 'string' ? blob : await blob.text());
      return { id };
    },
    async get(id) {
      if (!objects.has(id)) return null;
      return new Blob([objects.get(id)]);
    },
    async delete(id) {
      this.deletes++;
      objects.delete(id);
    }
  };
}

function worldPayload(tag, extra = 0) {
  const chunks = {};
  for (let i = 0; i < 4 + extra; i++) chunks[`${i},0`] = [i, 1, i + 1, 2, i + 2, 3];
  return JSON.stringify({ tag, worldState: { dimensions: { overworld: { chunks } } } });
}

async function register(ctx, username) {
  const r = await authFn.POST(makeReq('/api/auth', {
    method: 'POST',
    body: { action: 'register', username, password: `${username}Pass123!` }
  }), ctx);
  assert.equal(r.status, 201, `register ${username}`);
  const d = await r.json();
  return { token: d.token, user: d.user, bearer: d.token };
}

function insertWorld(db, { id, userId, name = 'Test World', seed = 4242, data, enc = 'json', mode = 'default', gameMode = 'survival' }) {
  const tbl = db._tables.get('ov_worlds');
  assert.ok(tbl, 'ov_worlds table must exist');
  const existing = tbl.rows.find((r) => r.id === id);
  if (existing) {
    existing.world_data = data;
    existing.payload_encoding = enc;
    return existing;
  }
  const row = {
    id,
    user_id: userId,
    name,
    seed,
    world_mode: mode,
    game_mode: gameMode,
    day_count: 3,
    play_time_sec: 600,
    blocks_modified: 12,
    thumbnail: '',
    payload_encoding: enc,
    world_data: data,
    updated_at: Date.now(),
    created_at: Date.now()
  };
  tbl.rows.push(row);
  return row;
}

function snapRows(db, worldId) {
  return db._tables.get('ov_world_snapshots').rows.filter((r) => !worldId || r.world_id === worldId);
}

async function post(ctx, user, body, opts = {}) {
  const res = await snapFn.POST(makeReq('/api/snapshots', { method: 'POST', body, bearer: user.bearer, ...opts }), ctx);
  return { res, data: await res.json() };
}

async function getJson(ctx, user, query, opts = {}) {
  const res = await snapFn.GET(makeReq(`/api/snapshots${query}`, { bearer: user ? user.bearer : undefined, ...opts }), ctx);
  return { res, data: await res.json() };
}

async function del(ctx, user, query, opts = {}) {
  const res = await snapFn.DELETE(makeReq(`/api/snapshots${query}`, { method: 'DELETE', bearer: user ? user.bearer : undefined, ...opts }), ctx);
  return { res, data: await res.json() };
}

// =============================================================================
// Test Runner
// =============================================================================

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

// =============================================================================
// Suite 1: Backend
// =============================================================================

suite('Backend /api/snapshots');

const db = createMockMySqlDB();
const storage = createMockStorage();
const ctx = { env: { DB: db, STORAGE: storage } };
const ctxNoStorage = { env: { DB: db } };

let alice;
let bob;
const ALICE_WORLD = 'alice_world_1';
const BOB_WORLD = 'bob_world_1';

await test('Returns graceful 503 with dbAvailable: false when env.DB is absent', async () => {
  const noDb = { env: {} };
  const g = await snapFn.GET(makeReq('/api/snapshots?worldId=w1'), noDb);
  assert.equal(g.status, 503);
  assert.equal((await g.json()).dbAvailable, false);
  const p = await snapFn.POST(makeReq('/api/snapshots', { method: 'POST', body: { action: 'create_snapshot' } }), noDb);
  assert.equal(p.status, 503);
  const d = await snapFn.DELETE(makeReq('/api/snapshots?snapshotId=snap_abcd', { method: 'DELETE' }), noDb);
  assert.equal(d.status, 503);
  const pub = await snapFn.GET(makeReq('/api/snapshots?visit=' + 'a'.repeat(48)), noDb);
  assert.equal(pub.status, 503);
});

await test('Unauthenticated owner endpoints return 401 (public visit stays anonymous)', async () => {
  const g1 = await snapFn.GET(makeReq('/api/snapshots?worldId=w1'), ctx);
  assert.equal(g1.status, 401);
  const g2 = await snapFn.GET(makeReq('/api/snapshots?snapshotId=snap_abcd'), ctx);
  assert.equal(g2.status, 401);
  const p = await snapFn.POST(makeReq('/api/snapshots', { method: 'POST', body: { action: 'create_snapshot', worldId: 'w1' } }), ctx);
  assert.equal(p.status, 401);
  const d = await snapFn.DELETE(makeReq('/api/snapshots?snapshotId=snap_abcd', { method: 'DELETE' }), ctx);
  assert.equal(d.status, 401);
  const bad = await snapFn.GET(makeReq('/api/snapshots?worldId=w1', { bearer: 'bogus_token_1234567890' }), ctx);
  assert.equal(bad.status, 401);
  const none = await snapFn.GET(makeReq('/api/snapshots?visit=' + 'b'.repeat(48)), ctx);
  assert.equal(none.status, 404, 'unknown visit token is 404, not 401');
});

await test('Sets up Alice and Bob with one cloud world each', async () => {
  alice = await register(ctx, 'Alice_Snap');
  bob = await register(ctx, 'Bob_Snap');
  insertWorld(db, { id: ALICE_WORLD, userId: alice.user.id, name: 'Emerald Valley', data: worldPayload('v0') });
  insertWorld(db, { id: BOB_WORLD, userId: bob.user.id, name: 'Bob Base', data: worldPayload('bob0') });
  assert.ok(db._tables.get('ov_world_snapshots'));
  assert.ok(db._tables.get('ov_visit_links'));
});

await test('GET requires a selector parameter and validates identifiers', async () => {
  const a = await getJson(ctx, alice, '');
  assert.equal(a.res.status, 400);
  const b = await getJson(ctx, alice, '?worldId=bad%20id!');
  assert.equal(b.res.status, 400);
  const c = await getJson(ctx, alice, '?snapshotId=x');
  assert.equal(c.res.status, 400);
  const d = await getJson(ctx, null, '?visit=short');
  assert.equal(d.res.status, 400);
});

await test('create_snapshot stores payload in env.STORAGE (no MySQL blob) and lists metadata only', async () => {
  const { res, data } = await post(ctx, alice, { action: 'create_snapshot', worldId: ALICE_WORLD, label: 'First Light' });
  assert.equal(res.status, 201);
  assert.equal(data.ok, true);
  assert.equal(data.deduped, false);
  assert.equal(data.usedStorage, true);
  assert.equal(data.snapshot.kind, 'manual');
  assert.equal(data.snapshot.label, 'First Light');
  assert.equal(data.snapshot.storageBacked, true);
  assert.equal(data.snapshot.chunkCount, 4);
  assert.match(data.snapshot.sha256, /^[0-9a-f]{64}$/);
  assert.equal(storage.objects.size, 1);

  const row = snapRows(db, ALICE_WORLD)[0];
  assert.ok(row.storage_id);
  assert.equal(row.payload_blob, '');

  const list = await getJson(ctx, alice, `?worldId=${ALICE_WORLD}`);
  assert.equal(list.res.status, 200);
  assert.equal(list.data.maxSnapshots, 15);
  assert.equal(list.data.snapshots.length, 1);
  assert.equal(list.data.snapshots[0].id, data.snapshot.id);
  assert.equal(list.data.snapshots[0].payload_blob, undefined);
  assert.equal(list.data.snapshots[0].worldData, undefined);
  assert.equal(list.data.world.name, 'Emerald Valley');

  const full = await getJson(ctx, alice, `?snapshotId=${data.snapshot.id}`);
  assert.equal(full.res.status, 200);
  assert.equal(full.data.snapshot.worldData, worldPayload('v0'));
  assert.equal(full.data.snapshot.encoding, 'json');
  assert.equal(full.data.snapshot.worldMeta.name, 'Emerald Valley');
});

await test('SHA-256 dedupe skips identical consecutive state; force or changed data creates a new snapshot', async () => {
  const before = snapRows(db, ALICE_WORLD).length;
  const dup = await post(ctx, alice, { action: 'create_snapshot', worldId: ALICE_WORLD });
  assert.equal(dup.res.status, 200);
  assert.equal(dup.data.deduped, true);
  assert.equal(snapRows(db, ALICE_WORLD).length, before);

  const dup2 = await post(ctx, alice, { action: 'create_snapshot', worldId: ALICE_WORLD, worldData: worldPayload('v0'), kind: 'auto' });
  assert.equal(dup2.data.deduped, true);

  const changed = await post(ctx, alice, { action: 'create_snapshot', worldId: ALICE_WORLD, worldData: worldPayload('v1', 2), label: 'Added towers' });
  assert.equal(changed.res.status, 201);
  assert.equal(changed.data.deduped, false);
  assert.equal(changed.data.snapshot.chunkCount, 6);

  const forced = await post(ctx, alice, { action: 'create_snapshot', worldId: ALICE_WORLD, worldData: worldPayload('v1', 2), force: true });
  assert.equal(forced.res.status, 201);
  assert.equal(forced.data.deduped, false);
  assert.equal(snapRows(db, ALICE_WORLD).length, before + 2);

  const sha = new Set(snapRows(db, ALICE_WORLD).map((r) => r.sha256));
  assert.equal(sha.size, 2, 'forced duplicate shares fingerprint with its twin');
});

await test('Rejects invalid, oversize and unknown-action requests cleanly', async () => {
  const noWorld = await post(ctx, alice, { action: 'create_snapshot' });
  assert.equal(noWorld.res.status, 400);
  const missing = await post(ctx, alice, { action: 'create_snapshot', worldId: 'nope_world' });
  assert.equal(missing.res.status, 404);
  const bogus = await post(ctx, alice, { action: 'explode' });
  assert.equal(bogus.res.status, 400);
  const huge = await post(ctx, alice, {
    action: 'create_snapshot',
    worldId: ALICE_WORLD,
    worldData: 'x'.repeat(4.6 * 1024 * 1024)
  });
  assert.equal(huge.res.status, 413);
  const badJson = await snapFn.POST(makeReq('/api/snapshots', { method: 'POST', rawBody: '{nope', bearer: alice.bearer }), ctx);
  assert.equal(badJson.status, 400);
  const arr = await snapFn.POST(makeReq('/api/snapshots', { method: 'POST', rawBody: '[1,2]', bearer: alice.bearer }), ctx);
  assert.equal(arr.status, 400);
  const put = await snapFn.PUT(makeReq('/api/snapshots', { method: 'PUT' }));
  assert.equal(put.status, 405);
});

await test('MySQL payload_blob fallback when env.STORAGE is absent or upload fails', async () => {
  insertWorld(db, { id: 'fallback_w', userId: alice.user.id, name: 'Fallback', data: worldPayload('fb0') });
  const a = await post(ctxNoStorage, alice, { action: 'create_snapshot', worldId: 'fallback_w', label: 'No storage' });
  assert.equal(a.res.status, 201);
  assert.equal(a.data.usedStorage, false);
  assert.equal(a.data.snapshot.storageBacked, false);
  let row = snapRows(db, 'fallback_w')[0];
  assert.equal(row.storage_id, '');
  assert.ok(row.payload_blob.length > 0);
  const full = await getJson(ctxNoStorage, alice, `?snapshotId=${a.data.snapshot.id}`);
  assert.equal(full.data.snapshot.worldData, worldPayload('fb0'));

  const failing = { env: { DB: db, STORAGE: createMockStorage({ failUpload: true }) } };
  const b = await post(failing, alice, { action: 'create_snapshot', worldId: 'fallback_w', worldData: worldPayload('fb1') });
  assert.equal(b.res.status, 201);
  assert.equal(b.data.usedStorage, false);
  row = snapRows(db, 'fallback_w').find((r) => r.id === b.data.snapshot.id);
  assert.ok(row.payload_blob.length > 0);
  const full2 = await getJson(failing, alice, `?snapshotId=${b.data.snapshot.id}`);
  assert.equal(full2.data.snapshot.worldData, worldPayload('fb1'));
});

await test('Ownership: Bob cannot list, read, snapshot, roll back, delete, or share Alice\'s world/snapshots', async () => {
  const aliceSnap = snapRows(db, ALICE_WORLD)[0];
  assert.equal((await getJson(ctx, bob, `?worldId=${ALICE_WORLD}`)).res.status, 404);
  assert.equal((await getJson(ctx, bob, `?snapshotId=${aliceSnap.id}`)).res.status, 404);
  assert.equal((await post(ctx, bob, { action: 'create_snapshot', worldId: ALICE_WORLD })).res.status, 404);
  assert.equal((await post(ctx, bob, { action: 'rollback', worldId: ALICE_WORLD, snapshotId: aliceSnap.id })).res.status, 404);
  assert.equal((await post(ctx, bob, { action: 'create_visit_link', worldId: ALICE_WORLD })).res.status, 404);
  assert.equal((await del(ctx, bob, `?snapshotId=${aliceSnap.id}`)).res.status, 404);
  assert.ok(snapRows(db, ALICE_WORLD).some((r) => r.id === aliceSnap.id), 'snapshot survived');

  // Bob cannot target Alice's snapshot even from his own world
  const cross = await post(ctx, bob, { action: 'rollback', worldId: BOB_WORLD, snapshotId: aliceSnap.id });
  assert.equal(cross.res.status, 404);
  const crossLink = await post(ctx, bob, { action: 'create_visit_link', worldId: BOB_WORLD, snapshotId: aliceSnap.id });
  assert.equal(crossLink.res.status, 404);
});

await test('Auto-pruning keeps only 15 snapshots per world, evicting oldest auto first and cleaning env.STORAGE', async () => {
  insertWorld(db, { id: 'prune_w', userId: alice.user.id, name: 'Prune', data: worldPayload('p') });
  const manualIds = [];
  const autoIds = [];
  for (let i = 0; i < 6; i++) {
    const m = await post(ctx, alice, { action: 'create_snapshot', worldId: 'prune_w', kind: 'manual', label: `manual ${i}`, worldData: worldPayload(`m${i}`) });
    assert.equal(m.res.status, 201);
    manualIds.push(m.data.snapshot.id);
  }
  for (let i = 0; i < 14; i++) {
    const a = await post(ctx, alice, { action: 'create_snapshot', worldId: 'prune_w', kind: 'auto', label: `auto ${i}`, worldData: worldPayload(`a${i}`) });
    assert.equal(a.res.status, 201);
    autoIds.push(a.data.snapshot.id);
  }
  const rows = snapRows(db, 'prune_w');
  assert.equal(rows.length, 15);
  const ids = new Set(rows.map((r) => r.id));
  for (const id of manualIds) assert.ok(ids.has(id), 'manual snapshots survive auto pruning');
  assert.ok(!ids.has(autoIds[0]), 'oldest auto was evicted');
  assert.ok(!ids.has(autoIds[4]), 'fifth oldest auto was evicted');
  assert.ok(ids.has(autoIds[13]), 'newest auto kept');

  const storageIds = new Set(rows.map((r) => r.storage_id));
  const liveFromStorage = [...storage.objects.keys()];
  for (const id of liveFromStorage) {
    // objects belonging to the pruned world must all still be referenced by a surviving row
    const referencedAnywhere = db._tables.get('ov_world_snapshots').rows.some((r) => r.storage_id === id);
    assert.ok(referencedAnywhere, `orphaned storage object ${id}`);
  }
  assert.equal([...storageIds].every((s) => storage.objects.has(s)), true);
  assert.ok(storage.deletes >= 5, 'pruned objects were deleted from env.STORAGE');

  const list = await getJson(ctx, alice, '?worldId=prune_w');
  assert.equal(list.data.snapshots.length, 15);
  assert.ok(list.data.snapshots[0].createdAt >= list.data.snapshots[14].createdAt, 'timeline is newest-first');
});

await test('Pruning with only manual snapshots evicts the oldest manual and revokes its visit links', async () => {
  insertWorld(db, { id: 'manual_w', userId: alice.user.id, name: 'Manual Cap', data: worldPayload('mc') });
  const first = await post(ctx, alice, { action: 'create_snapshot', worldId: 'manual_w', worldData: worldPayload('c0') });
  const link = await post(ctx, alice, { action: 'create_visit_link', worldId: 'manual_w', snapshotId: first.data.snapshot.id });
  assert.equal(link.res.status, 201);
  for (let i = 1; i < 16; i++) {
    const r = await post(ctx, alice, { action: 'create_snapshot', worldId: 'manual_w', worldData: worldPayload(`c${i}`) });
    assert.equal(r.res.status, 201);
  }
  const rows = snapRows(db, 'manual_w');
  assert.equal(rows.length, 15);
  assert.ok(!rows.some((r) => r.id === first.data.snapshot.id), 'oldest manual evicted');
  const pub = await getJson(ctx, null, `?visit=${link.data.visitLink.token}`);
  assert.equal(pub.res.status, 410, 'link to pruned snapshot is revoked');
  assert.equal(pub.data.code, 'LINK_REVOKED');
});

await test('Atomic rollback saves a pre_rollback safety snapshot, restores world data, and is itself undoable', async () => {
  const wid = 'roll_w';
  insertWorld(db, { id: wid, userId: alice.user.id, name: 'Time Machine', seed: 777, data: worldPayload('state-A') });
  const snapA = await post(ctx, alice, { action: 'create_snapshot', worldId: wid, label: 'State A', worldMeta: { dayCount: 9, name: 'Time Machine' } });
  assert.equal(snapA.res.status, 201);

  // World moves on to state B
  const worldRow = db._tables.get('ov_worlds').rows.find((r) => r.id === wid);
  worldRow.world_data = worldPayload('state-B', 3);
  worldRow.day_count = 20;

  const rb = await post(ctx, alice, { action: 'rollback', worldId: wid, snapshotId: snapA.data.snapshot.id });
  assert.equal(rb.res.status, 200);
  assert.equal(rb.data.ok, true);
  assert.equal(rb.data.restoredSnapshotId, snapA.data.snapshot.id);
  assert.equal(rb.data.payload.worldData, worldPayload('state-A'));
  assert.equal(rb.data.preRollbackSnapshot.kind, 'pre_rollback');
  assert.equal(rb.data.world.dayCount, 9);

  assert.equal(worldRow.world_data, worldPayload('state-A'), 'ov_worlds restored');
  assert.equal(worldRow.day_count, 9);

  const safety = snapRows(db, wid).find((r) => r.id === rb.data.preRollbackSnapshot.id);
  assert.ok(safety, 'safety snapshot persisted');
  assert.equal(safety.kind, 'pre_rollback');
  const safetyFull = await getJson(ctx, alice, `?snapshotId=${safety.id}`);
  assert.equal(safetyFull.data.snapshot.worldData, worldPayload('state-B', 3), 'safety snapshot holds the pre-rollback state');

  // Undo by rolling back to the safety snapshot
  const undo = await post(ctx, alice, { action: 'rollback', worldId: wid, snapshotId: safety.id });
  assert.equal(undo.res.status, 200);
  assert.equal(worldRow.world_data, worldPayload('state-B', 3));
});

await test('Rollback validates input and fails without modifying the world when target is missing', async () => {
  const wid = 'roll_w';
  const worldRow = db._tables.get('ov_worlds').rows.find((r) => r.id === wid);
  const before = worldRow.world_data;
  const count = snapRows(db, wid).length;
  const bad = await post(ctx, alice, { action: 'rollback', worldId: wid, snapshotId: 'snap_doesnotexist' });
  assert.equal(bad.res.status, 404);
  const invalid = await post(ctx, alice, { action: 'rollback', worldId: wid });
  assert.equal(invalid.res.status, 400);
  assert.equal(worldRow.world_data, before);
  assert.equal(snapRows(db, wid).length, count, 'no safety snapshot is created for a failed lookup');
});

await test('Rollback at the 15-snapshot cap never evicts the restore target', async () => {
  const wid = 'cap_roll_w';
  insertWorld(db, { id: wid, userId: alice.user.id, name: 'Cap Roll', data: worldPayload('cr') });
  const ids = [];
  for (let i = 0; i < 15; i++) {
    const r = await post(ctx, alice, { action: 'create_snapshot', worldId: wid, kind: 'manual', worldData: worldPayload(`k${i}`) });
    ids.push(r.data.snapshot.id);
  }
  const oldest = ids[0];
  const rb = await post(ctx, alice, { action: 'rollback', worldId: wid, snapshotId: oldest });
  assert.equal(rb.res.status, 200);
  const rows = snapRows(db, wid);
  assert.equal(rows.length, 15);
  assert.ok(rows.some((r) => r.id === oldest), 'target survived pruning');
  assert.ok(rows.some((r) => r.id === rb.data.preRollbackSnapshot.id), 'safety snapshot present');
});

await test('Visit links: create, public read-only fetch with view counting, frozen state, no private leaks', async () => {
  const wid = 'visit_w';
  const wr = insertWorld(db, { id: wid, userId: alice.user.id, name: '<b>Castle</b>', seed: 31337, data: worldPayload('castle-v1') });
  const mk = await post(ctx, alice, { action: 'create_visit_link', worldId: wid, ttl: '7d' });
  assert.equal(mk.res.status, 201);
  const link = mk.data.visitLink;
  assert.match(link.token, /^[0-9a-f]{48}$/);
  assert.equal(link.path, `/?visit=${link.token}`);
  assert.ok(link.url.endsWith(`/?visit=${link.token}`));
  assert.equal(link.active, true);
  assert.equal(link.allowFly, true);
  assert.ok(link.expiresAt > Date.now() + 6 * 24 * 3600 * 1000);
  assert.equal(snapRows(db, wid).length, 1, 'an initial frozen snapshot was auto-captured');
  assert.equal(mk.data.url, link.url);

  // World changes after link creation; visitors still see the frozen snapshot.
  wr.world_data = worldPayload('castle-v2', 5);

  const p1 = await getJson(ctx, null, `?visit=${link.token}`);
  assert.equal(p1.res.status, 200);
  assert.equal(p1.data.readOnly, true);
  assert.equal(p1.data.visit.ownerName, 'Alice_Snap');
  assert.equal(p1.data.visit.worldName, '<b>Castle</b>');
  assert.equal(p1.data.visit.seed, 31337);
  assert.equal(p1.data.visit.views, 1);
  assert.equal(p1.data.snapshot.worldData, worldPayload('castle-v1'));
  const serialized = JSON.stringify(p1.data);
  assert.ok(!serialized.includes(alice.user.id), 'owner id must not leak');
  assert.ok(!/storage_id|storageId|owner_id|ownerId|payload_blob/.test(serialized), 'private columns must not leak');

  const p2 = await getJson(ctx, null, `?visit=${link.token}`);
  assert.equal(p2.data.visit.views, 2);

  const list = await getJson(ctx, alice, `?worldId=${wid}`);
  assert.equal(list.data.visitLinks.length, 1);
  assert.equal(list.data.visitLinks[0].views, 2);

  // Visitor cannot use the public endpoint to mutate: POST/DELETE need auth
  const anonPost = await snapFn.POST(makeReq('/api/snapshots', { method: 'POST', body: { action: 'rollback', worldId: wid, snapshotId: 'snap_whatever' } }), ctx);
  assert.equal(anonPost.status, 401);
});

await test('Visit links can pin an explicit snapshot, honor allowFly=false and never-expire TTL', async () => {
  const wid = 'visit_w';
  const snaps = snapRows(db, wid);
  const pinned = await post(ctx, alice, { action: 'create_visit_link', worldId: wid, snapshotId: snaps[0].id, allowFly: false, ttl: 'never' });
  assert.equal(pinned.res.status, 201);
  assert.equal(pinned.data.visitLink.allowFly, false);
  assert.equal(pinned.data.visitLink.expiresAt, 0);
  assert.equal(pinned.data.visitLink.snapshotId, snaps[0].id);
  const pub = await getJson(ctx, null, `?visit=${pinned.data.visitLink.token}`);
  assert.equal(pub.data.visit.allowFly, false);
  const badSnap = await post(ctx, alice, { action: 'create_visit_link', worldId: wid, snapshotId: 'snap_unknownid' });
  assert.equal(badSnap.res.status, 404);
});

await test('Expired visit links return 410 LINK_EXPIRED and disappear from the active list', async () => {
  const wid = 'visit_w';
  const mk = await post(ctx, alice, { action: 'create_visit_link', worldId: wid, ttl: '1d' });
  const token = mk.data.visitLink.token;
  const row = db._tables.get('ov_visit_links').rows.find((r) => r.token === token);
  row.expires_at = Date.now() - 1000;
  const pub = await getJson(ctx, null, `?visit=${token}`);
  assert.equal(pub.res.status, 410);
  assert.equal(pub.data.code, 'LINK_EXPIRED');
  assert.equal(row.views, 0, 'expired link does not count views');

  const active = await getJson(ctx, alice, `?worldId=${wid}`);
  assert.ok(!active.data.visitLinks.some((l) => l.token === token));
  const all = await getJson(ctx, alice, `?worldId=${wid}&includeInactive=1`);
  const found = all.data.visitLinks.find((l) => l.token === token);
  assert.ok(found);
  assert.equal(found.expired, true);
  assert.equal(found.active, false);
});

await test('Revoking a visit link is owner-only, immediate, and idempotent-safe', async () => {
  const wid = 'visit_w';
  const mk = await post(ctx, alice, { action: 'create_visit_link', worldId: wid });
  const token = mk.data.visitLink.token;
  assert.equal((await getJson(ctx, null, `?visit=${token}`)).res.status, 200);

  const bobTry = await post(ctx, bob, { action: 'revoke_visit_link', token });
  assert.equal(bobTry.res.status, 404);
  assert.equal((await getJson(ctx, null, `?visit=${token}`)).res.status, 200, 'Bob could not revoke');

  const ok = await post(ctx, alice, { action: 'revoke_visit_link', token });
  assert.equal(ok.res.status, 200);
  assert.equal(ok.data.revoked, true);
  const gone = await getJson(ctx, null, `?visit=${token}`);
  assert.equal(gone.res.status, 410);
  assert.equal(gone.data.code, 'LINK_REVOKED');
  assert.equal((await post(ctx, alice, { action: 'revoke_visit_link', token: 'short' })).res.status, 400);
  assert.equal((await post(ctx, alice, { action: 'revoke_visit_link', token: 'z'.repeat(48) })).res.status, 404);
});

await test('DELETE removes the snapshot, cleans env.STORAGE, and revokes dependent visit links', async () => {
  const wid = 'del_w';
  insertWorld(db, { id: wid, userId: alice.user.id, name: 'Delete Me', data: worldPayload('d0') });
  const s = await post(ctx, alice, { action: 'create_snapshot', worldId: wid, worldData: worldPayload('d1') });
  const storageId = snapRows(db, wid)[0].storage_id;
  assert.ok(storage.objects.has(storageId));
  const link = await post(ctx, alice, { action: 'create_visit_link', worldId: wid, snapshotId: s.data.snapshot.id });

  const d = await del(ctx, alice, `?snapshotId=${s.data.snapshot.id}`);
  assert.equal(d.res.status, 200);
  assert.equal(d.data.deleted, true);
  assert.equal(d.data.storageCleaned, true);
  assert.ok(!storage.objects.has(storageId), 'blob removed from env.STORAGE');
  assert.equal(snapRows(db, wid).length, 0);

  const pub = await getJson(ctx, null, `?visit=${link.data.visitLink.token}`);
  assert.equal(pub.res.status, 410);

  assert.equal((await del(ctx, alice, `?snapshotId=${s.data.snapshot.id}`)).res.status, 404);
  assert.equal((await del(ctx, alice, '')).res.status, 400);
  assert.equal((await del(ctx, alice, '?snapshotId=!!')).res.status, 400);
});

await test('Security: CORS allowlist, CSRF Origin checks, security headers, prototype pollution', async () => {
  const opt = await snapFn.OPTIONS(makeReq('/api/snapshots', { method: 'OPTIONS', origin: ORIGIN }));
  assert.equal(opt.status, 204);
  assert.equal(opt.headers.get('Access-Control-Allow-Origin'), ORIGIN);
  assert.equal(opt.headers.get('Access-Control-Allow-Credentials'), 'true');
  assert.match(opt.headers.get('Access-Control-Allow-Methods'), /DELETE/);
  assert.equal(opt.headers.get('Vary'), 'Origin');

  const evilOpt = await snapFn.OPTIONS(makeReq('/api/snapshots', { method: 'OPTIONS', origin: 'https://evil.example' }));
  assert.equal(evilOpt.headers.get('Access-Control-Allow-Origin'), null);

  const evilPost = await snapFn.POST(makeReq('/api/snapshots', {
    method: 'POST', origin: 'https://evil.example', bearer: alice.bearer,
    body: { action: 'create_snapshot', worldId: ALICE_WORLD, force: true }
  }), ctx);
  assert.equal(evilPost.status, 403);
  const evilDel = await snapFn.DELETE(makeReq('/api/snapshots?snapshotId=snap_abcdef', {
    method: 'DELETE', origin: 'https://evil.example', bearer: alice.bearer
  }), ctx);
  assert.equal(evilDel.status, 403);
  const crossSite = await snapFn.POST(makeReq('/api/snapshots', {
    method: 'POST', bearer: alice.bearer, headers: { 'Sec-Fetch-Site': 'cross-site' },
    body: { action: 'create_snapshot', worldId: ALICE_WORLD }
  }), ctx);
  assert.equal(crossSite.status, 403);

  const goodPost = await snapFn.POST(makeReq('/api/snapshots', {
    method: 'POST', origin: ORIGIN, bearer: alice.bearer,
    body: { action: 'create_snapshot', worldId: ALICE_WORLD }
  }), ctx);
  assert.ok([200, 201].includes(goodPost.status));
  assert.equal(goodPost.headers.get('Access-Control-Allow-Origin'), ORIGIN);
  assert.equal(goodPost.headers.get('X-Content-Type-Options'), 'nosniff');
  assert.equal(goodPost.headers.get('X-Frame-Options'), 'DENY');
  assert.equal(goodPost.headers.get('Cache-Control'), 'no-store');

  const localOk = await snapFn.POST(makeReq('/api/snapshots', {
    method: 'POST', origin: 'http://localhost:8080', bearer: alice.bearer,
    body: { action: 'create_snapshot', worldId: ALICE_WORLD }
  }), ctx);
  assert.ok([200, 201].includes(localOk.status));

  const evilGet = await snapFn.GET(makeReq(`/api/snapshots?worldId=${ALICE_WORLD}`, { origin: 'https://evil.example', bearer: alice.bearer }), ctx);
  assert.equal(evilGet.headers.get('Access-Control-Allow-Origin'), null, 'no ACAO for disallowed origin');

  const pollute = await snapFn.POST(makeReq('/api/snapshots', {
    method: 'POST', bearer: alice.bearer,
    rawBody: '{"action":"create_snapshot","worldId":"' + ALICE_WORLD + '","__proto__":{"polluted":true},"worldData":"{\\"__proto__\\":{\\"polluted\\":true},\\"a\\":1}","force":true}'
  }), ctx);
  assert.equal(pollute.status, 201);
  assert.equal(({}).polluted, undefined);
});

await test('Internal DB failures return a sanitized 500 (no stack or SQL leakage)', async () => {
  const brokenDb = {
    prepare() { throw new Error('SELECT secret FROM hidden_table exploded'); }
  };
  const res = await snapFn.GET(makeReq('/api/snapshots?worldId=w1', { bearer: alice.bearer }), { env: { DB: brokenDb } });
  assert.equal(res.status, 500);
  const text = await res.text();
  assert.ok(!/hidden_table|secret|exploded/.test(text));
});

// =============================================================================
// Suite 2: Client MC.Snapshots
// =============================================================================

suite('Client MC.Snapshots (src/snapshots.js)');

function makeEl(tag) {
  const el = {
    tagName: String(tag).toUpperCase(),
    id: '',
    className: '',
    children: [],
    parentNode: null,
    style: {},
    attrs: {},
    listeners: {},
    textContent: '',
    innerHTML: '',
    value: '',
    classes: new Set(),
    classList: null,
    setAttribute(k, v) { this.attrs[k] = String(v); },
    getAttribute(k) { return Object.prototype.hasOwnProperty.call(this.attrs, k) ? this.attrs[k] : null; },
    addEventListener(type, fn) { (this.listeners[type] = this.listeners[type] || []).push(fn); },
    appendChild(child) { child.parentNode = this; this.children.push(child); return child; },
    removeChild(child) {
      const i = this.children.indexOf(child);
      if (i !== -1) this.children.splice(i, 1);
      child.parentNode = null;
      return child;
    },
    remove() { if (this.parentNode) this.parentNode.removeChild(this); },
    click() { for (const fn of this.listeners.click || []) fn({ target: this, preventDefault() {} }); },
    select() {}
  };
  el.classList = {
    add: (c) => el.classes.add(c),
    remove: (c) => el.classes.delete(c),
    contains: (c) => el.classes.has(c)
  };
  return el;
}

function makeFakeDocument() {
  const head = makeEl('head');
  const body = makeEl('body');
  const doc = {
    head,
    body,
    createElement: (t) => makeEl(t),
    getElementById(id) {
      const walk = (n) => {
        if (n.id === id) return n;
        for (const c of n.children) {
          const f = walk(c);
          if (f) return f;
        }
        return null;
      };
      return walk(head) || walk(body);
    },
    execCommand: () => true
  };
  return doc;
}

function findAll(el, pred, out = []) {
  if (pred(el)) out.push(el);
  for (const c of el.children) findAll(c, pred, out);
  return out;
}

function makeRouterFetch(dbCtx, getCalls) {
  return async function routerFetch(url, opts = {}) {
    const u = new URL(url.startsWith('http') ? url : `${ORIGIN}${url}`);
    const headers = new Headers(opts.headers || {});
    const req = new Request(u.toString(), { method: opts.method || 'GET', headers, body: opts.body });
    if (getCalls) getCalls.push({ url: u.pathname + u.search, method: opts.method || 'GET', hasAuth: headers.has('Authorization') });
    const method = (opts.method || 'GET').toUpperCase();
    if (u.pathname === '/api/snapshots') return snapFn[method](req, dbCtx);
    return new Response(JSON.stringify({ ok: false, error: 'Not found' }), { status: 404 });
  };
}

function loadClient({ fetchFn, token, doc, withCloudWorlds = true }) {
  const toasts = [];
  const sandbox = {
    console, Math, Date, JSON, Number, String, Boolean, Array, Object, Map, Set, RegExp, Error, TypeError, RangeError,
    Promise, URLSearchParams, Uint8Array, Uint16Array, Uint32Array, Int8Array, Int16Array, Int32Array, Float32Array, Float64Array,
    ArrayBuffer, TextEncoder, TextDecoder, isNaN, isFinite, parseInt, parseFloat, encodeURIComponent, decodeURIComponent,
    setTimeout, clearTimeout, setInterval, clearInterval,
    crypto: globalThis.crypto,
    performance: { now: () => Date.now() },
    localStorage: { getItem: () => null, setItem() {}, removeItem() {}, key: () => null, length: 0 },
    fetch: fetchFn,
    document: doc,
    CompressionStream: globalThis.CompressionStream,
    DecompressionStream: globalThis.DecompressionStream,
    Blob: globalThis.Blob,
    Response: globalThis.Response,
    navigator: { clipboard: { _last: '', async writeText(t) { this._last = t; } } },
    history: { replaced: [], replaceState(a, b, c) { this.replaced.push(c); } },
    location: { origin: ORIGIN, pathname: '/', search: '', href: `${ORIGIN}/` }
  };
  sandbox.window = sandbox;
  sandbox.self = sandbox;
  sandbox.globalThis = sandbox;
  sandbox.MC = {};
  const vctx = vm.createContext(sandbox);
  if (withCloudWorlds) {
    vm.runInContext(fs.readFileSync(path.join(SRC, 'cloud_worlds.js'), 'utf8'), vctx, { filename: 'src/cloud_worlds.js' });
  }
  vm.runInContext(fs.readFileSync(path.join(SRC, 'snapshots.js'), 'utf8'), vctx, { filename: 'src/snapshots.js' });
  const MC = sandbox.MC;
  MC.Snapshots.configure({ fetchFn, getAuthToken: () => token.value, minAutoGapMs: 0 });
  return { MC, sandbox, toasts, vctx };
}

function makeMockGame(MC, { worldId, name = 'Client World', initial }) {
  const toasts = [];
  const calls = { started: [], saves: 0, quits: 0, interacts: 0 };
  const game = {
    isPreview: false,
    world: { seed: 5 },
    currentWorldMeta: { id: worldId, name, seed: 5, gameMode: 'survival', worldMode: 'default', createdAt: Date.now() },
    autoSaveTimer: 0,
    ui: { showToast: (m) => toasts.push(String(m)) },
    state: initial,
    toasts,
    calls,
    _buildSavePayload() {
      if (this.isPreview || !this.currentWorldMeta) return null;
      return JSON.parse(JSON.stringify(this.state));
    },
    saveCurrentWorld() {
      calls.saves++;
      return Promise.resolve({ ok: true, syncState: 'synced' });
    },
    quitToTitle() {
      calls.quits++;
      this.saveCurrentWorld(false);
      this.isPreview = true;
      this.currentWorldMeta = null;
      this.player = null;
    },
    _syncPlayerModeAliases() {},
    _startWorldInternal(record, isNew) {
      calls.started.push({ record, isNew });
      this.isPreview = false;
      this.state = JSON.parse(JSON.stringify(record));
      this.currentWorldMeta = { id: record.id, name: record.name, seed: record.seed, gameMode: record.gameMode, worldMode: record.worldMode, createdAt: Date.now() };
      this.autoSaveTimer = 0;
      const self = this;
      this.player = {
        gameMode: record.gameMode || 'survival',
        flying: false,
        setGameMode(m) { this.gameMode = m; },
        interact() { calls.interacts++; return true; },
        tryInteractOrPlace() { calls.interacts++; return true; },
        _completeBlockBreak() { calls.interacts++; return true; },
        _tryAttackMob() { calls.interacts++; return true; },
        _updateMiningAndCombat() { calls.interacts++; }
      };
      void self;
    }
  };
  game.player = {
    gameMode: 'survival', flying: false,
    interact() { calls.interacts++; return true; }
  };
  game._origSave = game.saveCurrentWorld;
  game._origBuild = game._buildSavePayload;
  MC.gameInstance = game;
  return game;
}

function clientRecord(worldId, tag, extra = 0) {
  const chunks = {};
  for (let i = 0; i < 40 + extra; i++) chunks[`${i},0`] = [i, 1, i + 1, 2, i + 2, 3, i + 3, 4];
  return {
    version: 4,
    id: worldId,
    name: 'Client World',
    seed: 5,
    worldMode: 'default',
    gameMode: 'survival',
    dayCount: 2,
    playTimeSec: 120,
    tag,
    thumbnail: 'data:image/jpeg;base64,AAAA',
    player: { x: 1, y: 70, z: 2, flying: false },
    modifications: { dimensions: { overworld: { chunks } } },
    worldState: { dimensions: { overworld: { chunks } } }
  };
}

const cdb = createMockMySqlDB();
const cstorage = createMockStorage();
const cctx = { env: { DB: cdb, STORAGE: cstorage } };
const calls = [];
const tokenRef = { value: null };
const doc = makeFakeDocument();
const client = loadClient({ fetchFn: makeRouterFetch(cctx, calls), token: tokenRef, doc });
const S = client.MC.Snapshots;
let carol;
const CWORLD = 'carol_world_1';
let game;

await test('src/snapshots.js has zero literal external URLs and no inline imports', async () => {
  const code = fs.readFileSync(path.join(SRC, 'snapshots.js'), 'utf8');
  assert.ok(!/https?:\/\//i.test(code), 'must not contain literal http(s):// URLs');
  assert.ok(!/\bimport\s*\(|\brequire\s*\(/.test(code));
  assert.ok(/MC\.Snapshots\s*=/.test(code));
  const api = ['openModal', 'closeModal', 'loadVisitLink', 'createSnapshot', 'rollback', 'createVisitLink', 'revokeVisitLink', 'startAutoSnapshots', 'stopAutoSnapshots', 'exitSpectator', 'initFromUrl', 'escHtml'];
  for (const fnName of api) assert.equal(typeof S[fnName], 'function', `MC.Snapshots.${fnName}`);
});

await test('Client setup: register Carol and seed a cloud world', async () => {
  carol = await register(cctx, 'Carol_Snap');
  tokenRef.value = carol.token;
  await snapFn.GET(makeReq('/api/snapshots?worldId=warm'), cctx);
  insertWorld(cdb, { id: CWORLD, userId: carol.user.id, name: 'Client World', data: worldPayload('seed') });
  game = makeMockGame(client.MC, { worldId: CWORLD, initial: clientRecord(CWORLD, 't0') });
});

await test('escHtml neutralizes markup; snapshot/visit rows and modal never emit raw user HTML', async () => {
  assert.equal(S.escHtml('<img src=x onerror="alert(1)">&\'`'), '&lt;img src=x onerror=&quot;alert(1)&quot;&gt;&amp;&#39;&#96;');
  assert.equal(S.escHtml(null), '');
  const evil = '<script>alert("x")</script><img src=x onerror=alert(1)>';
  const row = S.renderSnapshotRowHtml({ id: 'snap_' + 'a'.repeat(10), label: evil, kind: 'manual', byteSize: 2048, chunkCount: 7, createdAt: Date.now() }, Date.now());
  assert.ok(!row.includes('<script'));
  assert.ok(!row.includes('<img'));
  assert.ok(row.includes('&lt;script&gt;'));
  assert.ok(row.includes('2.0 KB'));
  assert.ok(row.includes('7 chunks'));
  assert.ok(row.includes('MANUAL'));
  assert.ok(row.includes('data-action="restore"') && row.includes('data-action="delete"'));
  const vrow = S.renderVisitRowHtml({ token: 'a'.repeat(48), worldName: evil, views: 3, expiresAt: 0, createdAt: Date.now(), allowFly: true }, Date.now());
  assert.ok(!vrow.includes('<script') && !vrow.includes('<img'));
  assert.ok(vrow.includes('3 views') && vrow.includes('data-action="copy"') && vrow.includes('data-action="revoke"'));
  assert.ok(vrow.includes('Never'));
  const kinds = ['auto', 'pre_rollback', 'manual'].map((k) => S.renderSnapshotRowHtml({ id: 'snap_xxxx', label: 'k', kind: k }, Date.now()));
  assert.ok(kinds[0].includes('AUTO') && kinds[1].includes('SAFETY') && kinds[2].includes('MANUAL'));
});

await test('Manual snapshot round-trips through the real backend (gzip/RLE encode) and server dedupes', async () => {
  const r1 = await S.createSnapshot({ game, kind: 'manual', label: 'Client First' });
  assert.equal(r1.ok, true, JSON.stringify(r1));
  assert.equal(r1.deduped, false);
  assert.equal(r1.snapshot.label, 'Client First');
  const stored = await getJson(cctx, carol, `?snapshotId=${r1.snapshot.id}`);
  assert.ok(['gzip-b64', 'rle-json'].includes(stored.data.snapshot.encoding), `unexpected encoding ${stored.data.snapshot.encoding}`);
  assert.equal(r1.snapshot.chunkCount, 40);
  assert.ok(calls.some((c) => c.method === 'POST' && c.hasAuth));

  const full = await getJson(cctx, carol, `?snapshotId=${r1.snapshot.id}`);
  const decoded = await client.MC.CloudWorlds.decodeWorldPayloadAsync(full.data.snapshot.worldData, full.data.snapshot.encoding);
  assert.equal(decoded.tag, 't0');
  assert.equal(decoded.modifications.dimensions.overworld.chunks['3,0'].length >= 6, true);
  assert.equal(decoded.thumbnail, undefined, 'thumbnail is stripped from snapshots');

  const r2 = await S.createSnapshot({ game, kind: 'manual' });
  assert.equal(r2.ok, true);
  assert.equal(r2.deduped, true, 'server SHA-256 dedupe on identical manual snapshot');
  assert.equal(snapRows(cdb, CWORLD).length, 1);
});

await test('Auto scheduler: baseline, clean skip, dirty snapshot, client-side hash dedupe, throttle, signed-out and read-only gates', async () => {
  S.stopAutoSnapshots();
  const cdbCount = () => snapRows(cdb, CWORLD).length;
  const startCount = cdbCount();

  const baseline = await S.autoTick();
  assert.equal(baseline.skipped, 'clean', 'manual snapshot already recorded the fingerprint');

  const clean = await S.autoTick();
  assert.equal(clean.skipped, 'clean');
  assert.equal(cdbCount(), startCount);

  game.state.modifications.dimensions.overworld.chunks['99,0'] = [1, 2, 3, 4];
  game.state.worldState.dimensions.overworld.chunks['99,0'] = [1, 2, 3, 4];
  const dirty = await S.autoTick();
  assert.equal(dirty.ok, true);
  assert.equal(dirty.snapshot.kind, 'auto');
  assert.equal(cdbCount(), startCount + 1);

  const clean2 = await S.autoTick();
  assert.equal(clean2.skipped, 'clean');

  // Throttle: dirty again but inside min gap
  S.configure({ minAutoGapMs: 10 * 60 * 1000 });
  game.state.modifications.dimensions.overworld.chunks['100,0'] = [4, 3, 2, 1];
  const throttled = await S.autoTick();
  assert.equal(throttled.skipped, 'throttled');
  assert.equal(cdbCount(), startCount + 1);
  S.configure({ minAutoGapMs: 0 });

  // markDirty hint forces a snapshot attempt even when fingerprint is unchanged; server dedupe (SHA-256) absorbs it
  S.markDirty();
  const hinted = await S.autoTick();
  assert.equal(hinted.ok, true);

  // Signed-out gate
  tokenRef.value = null;
  game.state.modifications.dimensions.overworld.chunks['101,0'] = [9, 9, 9, 9];
  const signedOut = await S.autoTick();
  assert.equal(signedOut.skipped, 'signed-out');
  tokenRef.value = carol.token;

  // Scheduler timer lifecycle
  assert.equal(S.startAutoSnapshots({ intervalMs: 60000, minGapMs: 0 }), true);
  assert.equal(S.getAutoState().scheduled, true);
  assert.equal(S.getAutoState().intervalMs, 60000);
  S.stopAutoSnapshots();
  assert.equal(S.getAutoState().scheduled, false);
});

await test('Rollback requires explicit confirmation, writes a safety snapshot, and reloads the active world', async () => {
  const snaps = (await getJson(cctx, carol, `?worldId=${CWORLD}`)).data.snapshots;
  const target = snaps[snaps.length - 1];
  assert.equal(target.label, 'Client First');

  const unconfirmed = await S.rollback(CWORLD, target.id);
  assert.equal(unconfirmed.ok, false);
  assert.equal(unconfirmed.needsConfirm, true);
  assert.equal(game.calls.started.length, 0);

  const invalid = await S.rollback('bad world!', target.id, { confirmed: true });
  assert.equal(invalid.ok, false);

  game.state.tag = 'diverged';
  game.state.modifications.dimensions.overworld.chunks['500,0'] = [7, 7, 7, 7];
  game.autoSaveTimer = 12;
  const savesBefore = game.calls.saves;
  const rb = await S.rollback(CWORLD, target.id, { confirmed: true });
  assert.equal(rb.ok, true, JSON.stringify(rb));
  assert.equal(rb.reloaded, true);
  assert.equal(rb.preRollbackSnapshot.kind, 'pre_rollback');
  assert.ok(game.calls.saves > savesBefore, 'live world was flushed to cloud before rollback');
  assert.equal(game.calls.started.length, 1);
  assert.equal(game.calls.started[0].isNew, false);
  assert.equal(game.calls.started[0].record.id, CWORLD);
  assert.equal(game.calls.started[0].record.tag, 't0', 'restored record carries snapshot state');
  assert.equal(game.autoSaveTimer, 0, 'auto-save timer reset by world restart (paused during rollback)');
  assert.equal(snapRows(cdb, CWORLD).some((r) => r.kind === 'pre_rollback'), true);
});

await test('Visit link creation builds a copyable ?visit= URL; revoke and listing work', async () => {
  const mk = await S.createVisitLink(CWORLD, { ttl: '7d' });
  assert.equal(mk.ok, true, JSON.stringify(mk));
  assert.match(mk.visitLink.token, /^[0-9a-f]{48}$/);
  assert.equal(mk.shareUrl, `${ORIGIN}/?visit=${mk.visitLink.token}`);
  const copied = await S.copyVisitLink(mk.visitLink.token);
  assert.equal(copied.ok, true);
  assert.equal(copied.url, mk.shareUrl);
  assert.equal(client.sandbox.navigator.clipboard._last, mk.shareUrl);
  assert.equal(S.buildVisitUrl('abc'), `${ORIGIN}/?visit=abc`);

  const list = await S.list(CWORLD);
  assert.equal(list.ok, true);
  assert.ok(list.visitLinks.some((l) => l.token === mk.visitLink.token));

  const rv = await S.revokeVisitLink(mk.visitLink.token);
  assert.equal(rv.ok, true);
  const list2 = await S.list(CWORLD);
  assert.ok(!list2.visitLinks.some((l) => l.token === mk.visitLink.token));
});

await test('parseVisitToken extracts only well-formed tokens from a query string', async () => {
  const t = 'a1b2c3d4e5f60718293a4b5c6d7e8f90a1b2c3d4e5f60718';
  assert.equal(S.parseVisitToken(`?visit=${t}`), t);
  assert.equal(S.parseVisitToken(`?x=1&visit=${t}&y=2`), t);
  assert.equal(S.parseVisitToken('?visit=short'), '');
  assert.equal(S.parseVisitToken('?visit=<script>alert(1)</script>'), '');
  assert.equal(S.parseVisitToken(''), '');
  assert.equal(S.parseVisitToken('?other=1'), '');
});

let visitToken = '';
let spectatorGame;

await test('loadVisitLink loads the world read-only: flight on, edits/saves blocked, banner rendered with safe text', async () => {
  // Owner's display name contains markup to prove textContent is used
  const urow = cdb._tables.get('ov_users').rows.find((r) => r.id === carol.user.id);
  const originalName = urow.username;
  insertWorld(cdb, { id: 'spec_world', userId: carol.user.id, name: 'Sky <i>Fort</i>', data: worldPayload('spec') });
  const mk = await S.createVisitLink('spec_world', { ttl: '1d' });
  assert.equal(mk.ok, true, JSON.stringify(mk));
  visitToken = mk.visitLink.token;
  // Rewrite stored owner_name with hostile markup to check banner escaping
  cdb._tables.get('ov_visit_links').rows.find((r) => r.token === visitToken).owner_name = '<img src=x onerror=alert(1)>Carol';
  void originalName;

  // Visitor: anonymous (no token)
  tokenRef.value = null;
  calls.length = 0;
  spectatorGame = makeMockGame(client.MC, { worldId: 'own_local', initial: clientRecord('own_local', 'visitor-own') });
  const res = await S.loadVisitLink(spectatorGame, visitToken);
  assert.equal(res.ok, true, JSON.stringify(res));
  assert.equal(res.readOnly, true);
  assert.equal(res.allowFly, true);
  assert.ok(calls.find((c) => c.url.includes('visit=') && !c.hasAuth), 'spectator fetch is anonymous');
  assert.equal(spectatorGame.calls.saves, 1, 'visitor\'s own world was saved once before switching');

  assert.equal(spectatorGame.calls.started.length, 1);
  const rec = spectatorGame.calls.started[0].record;
  assert.equal(rec.id, 'visit_' + visitToken.slice(0, 20), 'visit world never reuses the owner\'s world id');
  assert.equal(rec.gameMode, 'creative');
  assert.equal(rec.name, 'Sky <i>Fort</i>');
  assert.equal(rec.advancements, null);
  assert.equal(spectatorGame.calls.started[0].isNew, false);

  assert.equal(S.isSpectating(), true);
  assert.equal(S.isReadOnly(spectatorGame), true);
  assert.equal(spectatorGame.readOnly, true);
  assert.equal(spectatorGame.player.gameMode, 'creative');
  assert.equal(spectatorGame.player.flying, true);

  // Banner
  const banner = doc.getElementById('ov-spectator-banner');
  assert.ok(banner, 'banner mounted');
  const textEl = findAll(banner, (e) => e.className === 'ov-spec-text')[0];
  assert.equal(textEl.textContent, "Visiting <img src=x onerror=alert(1)>Carol's Sky <i>Fort</i> \u2014 Read-Only Spectator Mode");
  assert.equal(findAll(banner, (e) => e.tagName === 'IMG').length, 0, 'no element injection');
  assert.equal(banner.innerHTML, '', 'banner is built from DOM nodes, not innerHTML');
  const btn = findAll(banner, (e) => e.tagName === 'BUTTON')[0];
  assert.equal(btn.textContent, 'Play Your Own World');
  assert.ok(doc.head.children.some((c) => c.id === 'ov-snapshots-styles'));
});

await test('Spectator guard blocks saving, payload capture, block edits, snapshots, rollback and auto-snapshots', async () => {
  const g = spectatorGame;
  const savesBefore = g.calls.saves;
  const saved = await g.saveCurrentWorld(true);
  assert.equal(saved, null);
  assert.equal(g.calls.saves, savesBefore, 'original save never invoked while spectating');
  assert.equal(g._buildSavePayload(), null);

  const p = g.player;
  p.interact(); p.tryInteractOrPlace(); p._completeBlockBreak(); p._tryAttackMob(); p._updateMiningAndCombat();
  assert.equal(g.calls.interacts, 0, 'all edit/attack entry points are no-ops');
  assert.ok(g.toasts.some((t) => /Read-Only Spectator Mode/.test(t)));

  const snap = await S.createSnapshot({ game: g, kind: 'manual' });
  assert.equal(snap.ok, false);
  assert.equal(snap.readOnly, true);
  const rb = await S.rollback(CWORLD, 'snap_whatever1', { game: g, confirmed: true });
  assert.equal(rb.readOnly, true);
  tokenRef.value = carol.token;
  g.world = { seed: 5 };
  const tick = await S.autoTick();
  assert.equal(tick.skipped, 'read-only');
  tokenRef.value = null;

  assert.equal(cdb._tables.get('ov_worlds').rows.some((r) => r.id.startsWith('visit_')), false, 'no visitor world persisted');
  assert.equal(S.getSpectatorState().views >= 1, true);
});

await test('"Play Your Own World" exits spectator mode: banner removed, guards lifted, quit-to-title without saving the visit world', async () => {
  const g = spectatorGame;
  const banner = doc.getElementById('ov-spectator-banner');
  const btn = findAll(banner, (e) => e.tagName === 'BUTTON')[0];
  const savesBefore = g.calls.saves;
  btn.click();
  assert.equal(g.calls.quits, 1);
  assert.equal(g.calls.saves, savesBefore, 'quitToTitle save was swallowed by the guard (visit world not persisted)');
  assert.equal(S.isSpectating(), false);
  assert.equal(doc.getElementById('ov-spectator-banner'), null);
  assert.equal(g.readOnly, false);
  assert.equal(g.saveCurrentWorld, g._origSave, 'original save method restored');
  assert.equal(g._buildSavePayload, g._origBuild, 'original payload builder restored');
  assert.equal(client.sandbox.history.replaced.slice(-1)[0], '/', 'visit param stripped from URL');
  g.currentWorldMeta = { id: 'again' };
  const s = await g.saveCurrentWorld(false);
  assert.ok(s && s.ok, 'normal saving resumes');
});

await test('Spectator mode auto-ends when another world replaces it (watcher) and restores the original save method', async () => {
  const g = makeMockGame(client.MC, { worldId: 'watch_local', initial: clientRecord('watch_local', 'w') });
  const mk = await S.createVisitLink('spec_world', { ttl: '1d' }).catch(() => null);
  tokenRef.value = carol.token;
  const mk2 = await S.createVisitLink('spec_world', { ttl: '1d' });
  tokenRef.value = null;
  assert.equal(mk2.ok, true);
  void mk;
  const r = await S.loadVisitLink(g, mk2.visitLink.token);
  assert.equal(r.ok, true);
  assert.equal(S.isSpectating(), true);
  // Player picks a different world through the normal menus
  g._startWorldInternal({ id: 'real_world', name: 'Real', seed: 1, gameMode: 'survival' }, false);
  assert.equal(S.checkSpectatorState(), false);
  assert.equal(S.isSpectating(), false);
  assert.equal(doc.getElementById('ov-spectator-banner'), null);
  const saved = await g.saveCurrentWorld(false);
  assert.ok(saved && saved.ok, 'saving works for the new world');
});

await test('loadVisitLink handles revoked, expired, unknown and malformed links without entering spectator mode', async () => {
  tokenRef.value = carol.token;
  const rvk = await S.createVisitLink('spec_world', { ttl: '1d' });
  await S.revokeVisitLink(rvk.visitLink.token);
  const exp = await S.createVisitLink('spec_world', { ttl: '1d' });
  cdb._tables.get('ov_visit_links').rows.find((r) => r.token === exp.visitLink.token).expires_at = Date.now() - 5;
  tokenRef.value = null;

  const g = makeMockGame(client.MC, { worldId: 'err_local', initial: clientRecord('err_local', 'e') });

  const r1 = await S.loadVisitLink(g, rvk.visitLink.token);
  assert.equal(r1.ok, false);
  assert.equal(r1.code, 'LINK_REVOKED');
  assert.ok(g.toasts.some((t) => /revoked/i.test(t)));

  const r2 = await S.loadVisitLink(g, exp.visitLink.token);
  assert.equal(r2.ok, false);
  assert.equal(r2.code, 'LINK_EXPIRED');
  assert.ok(g.toasts.some((t) => /expired/i.test(t)));

  const r3 = await S.loadVisitLink(g, 'f'.repeat(48));
  assert.equal(r3.ok, false);
  assert.equal(r3.status, 404);

  const r4 = await S.loadVisitLink(g, '<script>');
  assert.equal(r4.ok, false);

  const r5 = await S.loadVisitLink(null, 'f'.repeat(48));
  assert.equal(r5.ok, false);

  assert.equal(S.isSpectating(), false);
  assert.equal(g.calls.started.length, 0);
  assert.equal(g.calls.saves, 0);
  assert.equal(doc.getElementById('ov-spectator-banner'), null);
});

await test('initFromUrl auto-enters spectator mode from ?visit=<token> and ignores pages without it', async () => {
  const none = await S.initFromUrl(makeMockGame(client.MC, { worldId: 'init_local', initial: clientRecord('init_local', 'i') }));
  assert.equal(none.skipped, true);

  tokenRef.value = carol.token;
  const mk = await S.createVisitLink('spec_world', { ttl: '1d' });
  tokenRef.value = null;
  client.sandbox.location.search = `?visit=${mk.visitLink.token}`;
  const g = makeMockGame(client.MC, { worldId: 'init_local2', initial: clientRecord('init_local2', 'i2') });
  const r = await S.initFromUrl(g);
  assert.equal(r.ok, true);
  assert.equal(S.isSpectating(), true);
  S.exitSpectator(g, { toTitle: false });
  assert.equal(S.isSpectating(), false);
  assert.equal(doc.getElementById('ov-spectator-banner'), null);
  client.sandbox.location.search = '';
});

await test('Time-Travel modal renders timeline + visit links (escaped) and drives restore / delete / copy / revoke', async () => {
  tokenRef.value = carol.token;
  const g = makeMockGame(client.MC, { worldId: CWORLD, name: '<b>Hax</b> World', initial: clientRecord(CWORLD, 'm0') });

  // Plant hostile labels directly in the DB
  const rows = snapRows(cdb, CWORLD);
  rows[0].label = '<script>alert(1)</script>';
  const link = await S.createVisitLink(CWORLD, { ttl: '30d' });
  assert.equal(link.ok, true);

  await S.openModal(CWORLD, '<b>Hax</b> World');
  const modal = doc.getElementById('ov-snapshots-modal');
  assert.ok(modal, 'modal mounted');
  assert.ok(modal.classes.has('open'));
  assert.ok(modal.innerHTML.includes('Time-Travel Snapshots'));
  assert.ok(modal.innerHTML.includes('&lt;b&gt;Hax&lt;/b&gt; World'));
  assert.ok(!modal.innerHTML.includes('<b>Hax</b>'));
  assert.ok(!modal.innerHTML.includes('<script>alert'));
  assert.ok(modal.innerHTML.includes('&lt;script&gt;alert(1)&lt;/script&gt;'));
  assert.ok(modal.innerHTML.includes('SAFETY') && modal.innerHTML.includes('MANUAL'));
  assert.ok(modal.innerHTML.includes('data-action="restore"') && modal.innerHTML.includes('data-action="delete"'));
  assert.ok(modal.innerHTML.includes(link.visitLink.token));
  assert.ok(modal.innerHTML.includes('Revoke') && modal.innerHTML.includes('Copy'));
  assert.ok(modal.innerHTML.includes('Create Visit Link') && modal.innerHTML.includes('Take Snapshot'));

  const click = (attrs) => {
    const node = {
      id: '',
      parentNode: null,
      getAttribute: (k) => (Object.prototype.hasOwnProperty.call(attrs, k) ? attrs[k] : null)
    };
    modal.listeners.click[0]({ target: node });
    return new Promise((r) => setTimeout(r, 80));
  };

  // Restore -> shows confirmation first
  const restoreTarget = snapRows(cdb, CWORLD).find((r) => r.kind === 'manual');
  const startedBefore = g.calls.started.length;
  await click({ 'data-action': 'restore', 'data-id': restoreTarget.id });
  assert.ok(modal.innerHTML.includes('Pre-Rollback Safety Snapshot'), 'safety confirmation displayed');
  assert.ok(modal.innerHTML.includes('Confirm Rollback'));
  assert.equal(g.calls.started.length, startedBefore, 'no rollback before confirmation');
  const safetyBefore = snapRows(cdb, CWORLD).filter((r) => r.kind === 'pre_rollback').length;
  await click({ 'data-action': 'cancel-confirm' });
  assert.ok(!modal.innerHTML.includes('Confirm Rollback'));
  assert.equal(snapRows(cdb, CWORLD).filter((r) => r.kind === 'pre_rollback').length, safetyBefore);

  await click({ 'data-action': 'restore', 'data-id': restoreTarget.id });
  await click({ 'data-action': 'confirm-rollback' });
  await new Promise((r) => setTimeout(r, 150));
  assert.equal(snapRows(cdb, CWORLD).filter((r) => r.kind === 'pre_rollback').length, safetyBefore + 1, 'safety snapshot added by confirmed rollback');
  assert.ok(modal.innerHTML.includes('World restored'));
  assert.ok(g.calls.started.length > startedBefore, 'active world reloaded after rollback');

  // Copy
  await click({ 'data-action': 'copy', 'data-token': link.visitLink.token });
  assert.equal(client.sandbox.navigator.clipboard._last, `${ORIGIN}/?visit=${link.visitLink.token}`);

  // New link from the toolbar
  const linksBefore = cdb._tables.get('ov_visit_links').rows.filter((r) => r.world_id === CWORLD).length;
  await click({ 'data-action': 'new-link' });
  await new Promise((r) => setTimeout(r, 150));
  assert.equal(cdb._tables.get('ov_visit_links').rows.filter((r) => r.world_id === CWORLD).length, linksBefore + 1);

  // Revoke
  await click({ 'data-action': 'revoke', 'data-token': link.visitLink.token });
  await new Promise((r) => setTimeout(r, 120));
  assert.equal(cdb._tables.get('ov_visit_links').rows.find((r) => r.token === link.visitLink.token).revoked, 1);
  assert.ok(!modal.innerHTML.includes(`data-token="${link.visitLink.token}"`), 'revoked link leaves the manager');

  // Delete (with confirmation)
  const victim = snapRows(cdb, CWORLD).find((r) => r.kind === 'manual' && r.id !== restoreTarget.id) || snapRows(cdb, CWORLD).find((r) => r.kind === 'auto');
  const countBefore = snapRows(cdb, CWORLD).length;
  await click({ 'data-action': 'delete', 'data-id': victim.id });
  assert.ok(modal.innerHTML.includes('Delete Snapshot'));
  assert.equal(snapRows(cdb, CWORLD).length, countBefore);
  await click({ 'data-action': 'confirm-delete' });
  await new Promise((r) => setTimeout(r, 120));
  assert.equal(snapRows(cdb, CWORLD).length, countBefore - 1);

  // Backdrop click closes
  modal.listeners.click[0]({ target: { id: 'ov-snapshots-modal', getAttribute: () => null } });
  assert.equal(modal.classes.has('open'), false);
  S.closeModal();
});

await test('Modal reports auth / missing-world states without throwing', async () => {
  tokenRef.value = null;
  await S.openModal(CWORLD, 'Anon');
  let modal = doc.getElementById('ov-snapshots-modal');
  assert.ok(modal.innerHTML.includes('Sign in to use Time-Travel Snapshots'));
  tokenRef.value = carol.token;
  await S.openModal('ghost_world', 'Ghost');
  modal = doc.getElementById('ov-snapshots-modal');
  assert.ok(modal.innerHTML.includes('not in the cloud yet'));
  S.closeModal();
});

await test('Network failures surface as structured errors instead of exceptions', async () => {
  const offline = loadClient({
    fetchFn: async () => { throw new Error('offline'); },
    token: { value: 'tok_1234567890abcdef' },
    doc: makeFakeDocument(),
    withCloudWorlds: false
  });
  const r = await offline.MC.Snapshots.list('w1');
  assert.equal(r.ok, false);
  assert.equal(r.networkError, true);
  const v = await offline.MC.Snapshots.fetchVisit('a'.repeat(48));
  assert.equal(v.ok, false);
  const g = makeMockGame(offline.MC, { worldId: 'net_w', initial: clientRecord('net_w', 'n') });
  const lv = await offline.MC.Snapshots.loadVisitLink(g, 'a'.repeat(48));
  assert.equal(lv.ok, false);
  assert.ok(g.toasts.some((t) => /reach the server/i.test(t)));
});

// =============================================================================
// Summary
// =============================================================================

const passed = results.filter((r) => r.ok).length;
const failed = results.filter((r) => !r.ok).length;
process.stdout.write('\n========================================\n');
process.stdout.write(`OpenVoxel Snapshots Tests: ${passed}/${results.length} passed, ${failed} failed\n`);
process.stdout.write('========================================\n');

if (failed > 0) {
  process.exit(1);
}
process.exit(0);
