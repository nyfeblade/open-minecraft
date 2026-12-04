#!/usr/bin/env node
/**
 * OpenVoxel — Cloud World Saves & Multi-World Persistence Test Suite
 *
 * Tests:
 *  - functions/api/worlds.js       (auth, metadata-only list, create/upsert, 10-world quota, size caps, 503 fallback)
 *  - functions/api/worlds/[id].js  (auth, cross-user 404 isolation, full download, optimistic 409 + force override, delete)
 *  - src/cloud_worlds.js           (RLE + gzip encode/decode fidelity, legacy import, 5 merge syncStates, guest->signed-in auto-sync, offline fallback, thumbnail, status)
 *
 * Usage: node tests/test_cloud_worlds.mjs
 */

import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

import * as authFn from '../functions/api/auth.js';
import * as worldsFn from '../functions/api/worlds.js';
import * as worldByIdFn from '../functions/api/worlds/[id].js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT = path.resolve(__dirname, '..');
const SRC = path.join(ROOT, 'src');

// =============================================================================
// In-Memory MySQL-Compatible D1 Mock (env.DB) — matches tests/test_platform_v4.mjs
// Strictly rejects SQLite-only syntax (AUTOINCREMENT, INSERT OR REPLACE, strftime)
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
// HTTP Request Helper & Client Sandbox Loader
// =============================================================================

function makeReq(urlPath, { method = 'GET', body, cookie, bearer, origin } = {}) {
  const headers = new Headers();
  if (body !== undefined) headers.set('Content-Type', 'application/json');
  if (cookie) headers.set('Cookie', cookie);
  if (bearer) headers.set('Authorization', `Bearer ${bearer}`);
  if (origin) headers.set('Origin', origin);
  return new Request(`https://openvoxel.space.fast${urlPath}`, {
    method,
    headers,
    body: body !== undefined ? JSON.stringify(body) : undefined
  });
}

function extractCookiePair(response) {
  const sc = response.headers.get('Set-Cookie') || '';
  const m = sc.match(/(ov_session=[^;]*)/);
  return { rawHeader: sc, pair: m ? m[1] : '' };
}

function createMockLocalStorage() {
  const map = new Map();
  return {
    _map: map,
    get length() { return map.size; },
    key(i) { return Array.from(map.keys())[i] ?? null; },
    getItem(k) { return map.has(String(k)) ? map.get(String(k)) : null; },
    setItem(k, v) { map.set(String(k), String(v)); },
    removeItem(k) { map.delete(String(k)); },
    clear() { map.clear(); }
  };
}

function makeRouterFetch(db) {
  let cookieJar = '';
  return async function mockFetch(url, opts = {}) {
    const fullUrl = url.startsWith('http') ? url : `https://openvoxel.space.fast${url}`;
    const u = new URL(fullUrl);
    const headers = new Headers(opts.headers || {});
    if (cookieJar && !headers.has('Cookie')) {
      headers.set('Cookie', cookieJar);
    }
    const req = new Request(fullUrl, {
      method: opts.method || 'GET',
      headers,
      body: opts.body
    });
    const method = (opts.method || 'GET').toUpperCase();
    let resp;
    if (u.pathname === '/api/auth') {
      resp = await authFn[method](req, { env: { DB: db } });
    } else if (u.pathname === '/api/worlds') {
      resp = await worldsFn[method](req, { env: { DB: db } });
    } else if (u.pathname.startsWith('/api/worlds/')) {
      const id = decodeURIComponent(u.pathname.slice('/api/worlds/'.length));
      resp = await worldByIdFn[method](req, { env: { DB: db }, params: { id } });
    } else {
      resp = new Response(JSON.stringify({ ok: false, error: 'Not found' }), { status: 404 });
    }

    const setCookie = resp.headers.get('Set-Cookie');
    if (setCookie) {
      if (/Max-Age=0/i.test(setCookie)) cookieJar = '';
      else {
        const m = setCookie.match(/(ov_session=[^;]+)/);
        if (m) cookieJar = m[1];
      }
    }
    return resp;
  };
}

function loadClientSandbox(customFetch, opts = {}) {
  const localStorage = opts.localStorage || createMockLocalStorage();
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
    URLSearchParams,
    Uint8Array,
    Uint16Array,
    Uint32Array,
    Int8Array,
    Int16Array,
    Int32Array,
    Float32Array,
    Float64Array,
    ArrayBuffer,
    TextEncoder,
    TextDecoder,
    isNaN,
    isFinite,
    parseInt,
    parseFloat,
    encodeURIComponent,
    decodeURIComponent,
    setTimeout,
    clearTimeout,
    crypto: globalThis.crypto,
    performance: { now: () => Date.now() },
    localStorage,
    fetch: customFetch,
    document: opts.document,
    CompressionStream: opts.includeGzip ? globalThis.CompressionStream : undefined,
    DecompressionStream: opts.includeGzip ? globalThis.DecompressionStream : undefined,
    Blob: opts.includeGzip ? globalThis.Blob : undefined,
    Response: opts.includeGzip ? globalThis.Response : undefined,
    location: {
      origin: 'https://openvoxel.space.fast',
      pathname: '/',
      search: '',
      href: 'https://openvoxel.space.fast/'
    }
  };
  sandbox.window = sandbox;
  sandbox.self = sandbox;
  sandbox.globalThis = sandbox;
  sandbox.MC = {};

  const ctx = vm.createContext(sandbox);
  const files = opts.files || [
    'registry.js',
    'noise.js',
    'worldgen.js',
    'lighting.js',
    'world.js',
    'inventory.js',
    'online_platform.js',
    'cloud_worlds.js'
  ];
  for (const file of files) {
    const code = fs.readFileSync(path.join(SRC, file), 'utf8');
    vm.runInContext(code, ctx, { filename: `src/${file}` });
  }
  return { MC: ctx.MC, localStorage, sandbox: ctx };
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

const SAMPLE_THUMB = 'data:image/jpeg;base64,/9j/4AAQSkZJRgABAQEASABIAAD/2wBDAAgGBgcGBQgHBwcJCQgKDBQNDAsLDBkSEw8UHRofHh0aHBwgJC4nICIsIxwcKDcpLDAxNDQ0Hyc5PTgyPC4zNDL/wAALCAABAAEBAREA/8QAFAABAAAAAAAAAAAAAAAAAAAACf/EABQQAQAAAAAAAAAAAAAAAAAAAAD/2gAIAQEAAD8AVN//2Q==';

// =============================================================================
// Suite 1: Backend Auth, Isolation, Schema & Resilience
// =============================================================================

const db = createMockMySqlDB();
const ctx = { env: { DB: db } };

let aliceCookie = '';
let aliceToken = '';
let aliceUser = null;
let bobToken = '';
let bobUser = null;

suite('Backend /api/worlds & /api/worlds/:id (Auth, Isolation, CRUD, Conflicts, Quota)');

await test('Returns graceful 503 with dbAvailable: false when env.DB is absent', async () => {
  const noDbCtx = { env: {} };
  const r1 = await worldsFn.GET(makeReq('/api/worlds'), noDbCtx);
  assert.equal(r1.status, 503);
  const d1 = await r1.json();
  assert.equal(d1.dbAvailable, false);

  const r2 = await worldsFn.POST(makeReq('/api/worlds', { method: 'POST', body: { name: 'X', world_data: '{}' } }), noDbCtx);
  assert.equal(r2.status, 503);
  assert.equal((await r2.json()).dbAvailable, false);

  const r3 = await worldByIdFn.GET(makeReq('/api/worlds/w_1'), { env: {}, params: { id: 'w_1' } });
  assert.equal(r3.status, 503);
  assert.equal((await r3.json()).dbAvailable, false);

  const r4 = await worldByIdFn.PUT(makeReq('/api/worlds/w_1', { method: 'PUT', body: { name: 'Y' } }), { env: {}, params: { id: 'w_1' } });
  assert.equal(r4.status, 503);
  assert.equal((await r4.json()).dbAvailable, false);

  const r5 = await worldByIdFn.DELETE(makeReq('/api/worlds/w_1', { method: 'DELETE' }), { env: {}, params: { id: 'w_1' } });
  assert.equal(r5.status, 503);
  assert.equal((await r5.json()).dbAvailable, false);
});

await test('OPTIONS returns 204 with proper CORS headers matching profile.js', async () => {
  const origin = 'https://openvoxel.space.fast';
  const r1 = await worldsFn.OPTIONS(makeReq('/api/worlds', { method: 'OPTIONS', origin }));
  assert.equal(r1.status, 204);
  assert.equal(r1.headers.get('Access-Control-Allow-Origin'), origin);
  assert.equal(r1.headers.get('Access-Control-Allow-Credentials'), 'true');
  assert.equal(r1.headers.get('Vary'), 'Origin');

  const r2 = await worldByIdFn.OPTIONS(makeReq('/api/worlds/w_1', { method: 'OPTIONS', origin }));
  assert.equal(r2.status, 204);
  assert.equal(r2.headers.get('Access-Control-Allow-Origin'), origin);
});

await test('Rejects all world endpoints with 401 when unauthenticated or token invalid', async () => {
  const rGet = await worldsFn.GET(makeReq('/api/worlds'), ctx);
  assert.equal(rGet.status, 401);

  const rPost = await worldsFn.POST(makeReq('/api/worlds', {
    method: 'POST',
    body: { name: 'Unauthorized World', world_data: '{}' }
  }), ctx);
  assert.equal(rPost.status, 401);

  const rGetOne = await worldByIdFn.GET(makeReq('/api/worlds/w_abc', { bearer: 'bogus_token_1234567890' }), { ...ctx, params: { id: 'w_abc' } });
  assert.equal(rGetOne.status, 401);

  const rPut = await worldByIdFn.PUT(makeReq('/api/worlds/w_abc', { method: 'PUT', body: { name: 'Hacked' } }), { ...ctx, params: { id: 'w_abc' } });
  assert.equal(rPut.status, 401);

  const rDel = await worldByIdFn.DELETE(makeReq('/api/worlds/w_abc', { method: 'DELETE' }), { ...ctx, params: { id: 'w_abc' } });
  assert.equal(rDel.status, 401);
});

await test('Registers Alice & Bob via /api/auth and creates/lists/downloads worlds with metadata-only list', async () => {
  const rAlice = await authFn.POST(makeReq('/api/auth', {
    method: 'POST',
    body: { action: 'register', username: 'Alice_Cloud', password: 'AlicePassword123!' }
  }), ctx);
  assert.equal(rAlice.status, 201);
  const dAlice = await rAlice.json();
  aliceCookie = extractCookiePair(rAlice).pair;
  aliceToken = dAlice.token;
  aliceUser = dAlice.user;

  const rBob = await authFn.POST(makeReq('/api/auth', {
    method: 'POST',
    body: { action: 'register', username: 'Bob_Cloud', password: 'BobPassword123!' }
  }), ctx);
  assert.equal(rBob.status, 201);
  const dBob = await rBob.json();
  bobToken = dBob.token;
  bobUser = dBob.user;

  // Alice creates two worlds (one via cookie, one via Bearer token)
  const w1Payload = JSON.stringify({ chunks: { '0,0': [0, 1, 1, 1] }, player: { x: 10, y: 65, z: -4 } });
  const c1 = await worldsFn.POST(makeReq('/api/worlds', {
    method: 'POST',
    cookie: aliceCookie,
    body: {
      id: 'alice_survival_1',
      name: 'Emerald Valley',
      seed: 133742,
      world_mode: 'default',
      game_mode: 'survival',
      day_count: 14,
      play_time_sec: 4820,
      blocks_modified: 1240,
      thumbnail: SAMPLE_THUMB,
      payload_encoding: 'json',
      world_data: w1Payload,
      updated_at: 1700000100000
    }
  }), ctx);
  assert.equal(c1.status, 201);
  const dc1 = await c1.json();
  assert.equal(dc1.ok, true);
  assert.equal(dc1.created, true);
  assert.equal(dc1.world.id, 'alice_survival_1');
  assert.equal(dc1.world.name, 'Emerald Valley');
  assert.equal(dc1.world.seed, 133742);
  assert.equal(dc1.world.dayCount, 14);
  assert.equal(dc1.world.playTimeSec, 4820);
  assert.equal(dc1.world.blocksModified, 1240);
  assert.equal(dc1.world.thumbnail, SAMPLE_THUMB);
  assert.equal(typeof dc1.syncedAt, 'number');

  const c2 = await worldsFn.POST(makeReq('/api/worlds', {
    method: 'POST',
    bearer: aliceToken,
    body: {
      id: 'alice_skyblock_2',
      name: 'Sky Island',
      seed: 999001,
      world_mode: 'skyblock',
      game_mode: 'creative',
      day_count: 3,
      play_time_sec: 900,
      blocks_modified: 310,
      payload_encoding: 'rle-json',
      world_data: JSON.stringify({ test: 'skyblock_data' }),
      updated_at: 1700000200000
    }
  }), ctx);
  assert.equal(c2.status, 201);

  // List worlds -> ordered by updated_at DESC and excludes heavy world_data!
  const listRes = await worldsFn.GET(makeReq('/api/worlds', { cookie: aliceCookie }), ctx);
  assert.equal(listRes.status, 200);
  const listData = await listRes.json();
  assert.equal(listData.ok, true);
  assert.equal(listData.count, 2);
  assert.equal(listData.maxWorlds, 10);
  assert.equal(listData.worlds[0].id, 'alice_skyblock_2');
  assert.equal(listData.worlds[1].id, 'alice_survival_1');
  assert.equal(listData.worlds[0].worldData, undefined, 'GET /api/worlds must omit worldData');
  assert.equal(listData.worlds[0].world_data, undefined, 'GET /api/worlds must omit world_data');

  // Download full world via GET /api/worlds/:id
  const fullRes = await worldByIdFn.GET(makeReq('/api/worlds/alice_survival_1', { cookie: aliceCookie }), {
    ...ctx,
    params: { id: 'alice_survival_1' }
  });
  assert.equal(fullRes.status, 200);
  const fullData = await fullRes.json();
  assert.equal(fullData.ok, true);
  assert.equal(fullData.world.id, 'alice_survival_1');
  assert.equal(fullData.world.worldData, w1Payload);
});

await test('Strictly enforces cross-user isolation (Bob gets 404 on GET/PUT/DELETE and 403 on POST id collision)', async () => {
  const bobList = await worldsFn.GET(makeReq('/api/worlds', { bearer: bobToken }), ctx);
  const dBobList = await bobList.json();
  assert.equal(dBobList.count, 0, 'Bob must not see Alice worlds');

  const bobGet = await worldByIdFn.GET(makeReq('/api/worlds/alice_survival_1', { bearer: bobToken }), {
    ...ctx,
    params: { id: 'alice_survival_1' }
  });
  assert.equal(bobGet.status, 404);

  const bobPut = await worldByIdFn.PUT(makeReq('/api/worlds/alice_survival_1', {
    method: 'PUT',
    bearer: bobToken,
    body: { name: 'Stolen World', force: true }
  }), { ...ctx, params: { id: 'alice_survival_1' } });
  assert.equal(bobPut.status, 404);

  const bobDel = await worldByIdFn.DELETE(makeReq('/api/worlds/alice_survival_1', {
    method: 'DELETE',
    bearer: bobToken
  }), { ...ctx, params: { id: 'alice_survival_1' } });
  assert.equal(bobDel.status, 404);

  const bobPostCollision = await worldsFn.POST(makeReq('/api/worlds', {
    method: 'POST',
    bearer: bobToken,
    body: { id: 'alice_survival_1', name: 'Overwrite Attempt', world_data: '{}' }
  }), ctx);
  assert.equal(bobPostCollision.status, 403);

  // Verify Alice's world is completely untouched
  const verify = await worldByIdFn.GET(makeReq('/api/worlds/alice_survival_1', { cookie: aliceCookie }), {
    ...ctx,
    params: { id: 'alice_survival_1' }
  });
  assert.equal(verify.status, 200);
  assert.equal((await verify.json()).world.name, 'Emerald Valley');
});

await test('PUT /api/worlds/:id supports rename, optimistic 409 conflict detection, and force: true override', async () => {
  // Valid newer update (rename + bump dayCount)
  const rUpd = await worldByIdFn.PUT(makeReq('/api/worlds/alice_survival_1', {
    method: 'PUT',
    cookie: aliceCookie,
    body: {
      name: 'Emerald Valley v2',
      day_count: 20,
      updated_at: 1700000500000
    }
  }), { ...ctx, params: { id: 'alice_survival_1' } });
  assert.equal(rUpd.status, 200);
  const dUpd = await rUpd.json();
  assert.equal(dUpd.world.name, 'Emerald Valley v2');
  assert.equal(dUpd.world.dayCount, 20);
  assert.equal(dUpd.world.updatedAt, 1700000500000);

  // Stale update (updated_at strictly older than server's 1700000500000) -> 409 Conflict with serverWorld
  const rConflict = await worldByIdFn.PUT(makeReq('/api/worlds/alice_survival_1', {
    method: 'PUT',
    cookie: aliceCookie,
    body: {
      name: 'Stale Device Edit',
      updated_at: 1700000300000
    }
  }), { ...ctx, params: { id: 'alice_survival_1' } });
  assert.equal(rConflict.status, 409);
  const dConflict = await rConflict.json();
  assert.equal(dConflict.ok, false);
  assert.equal(dConflict.conflict, true);
  assert.equal(dConflict.serverWorld.name, 'Emerald Valley v2');
  assert.equal(dConflict.serverWorld.updatedAt, 1700000500000);

  // Force override succeeds despite older expected_updated_at
  const rForce = await worldByIdFn.PUT(makeReq('/api/worlds/alice_survival_1', {
    method: 'PUT',
    cookie: aliceCookie,
    body: {
      name: 'Forced Rollback Edit',
      expected_updated_at: 1700000100000,
      updated_at: 1700000600000,
      force: true
    }
  }), { ...ctx, params: { id: 'alice_survival_1' } });
  assert.equal(rForce.status, 200);
  const dForce = await rForce.json();
  assert.equal(dForce.world.name, 'Forced Rollback Edit');
  assert.equal(dForce.world.updatedAt, 1700000600000);
});

await test('Enforces 4 MB world_data cap, 64 KB thumbnail cap, 10-world account quota, and DELETE', async () => {
  // Oversized world_data (> 4 MB) -> 413
  const hugePayload = 'A'.repeat(4 * 1024 * 1024 + 128);
  const rBig = await worldsFn.POST(makeReq('/api/worlds', {
    method: 'POST',
    bearer: bobToken,
    body: { name: 'Too Huge', world_data: hugePayload }
  }), ctx);
  assert.equal(rBig.status, 413);

  // Oversized thumbnail (> 64 KB) -> 413
  const bigThumb = 'data:image/jpeg;base64,' + 'A'.repeat(70000);
  const rThumb = await worldsFn.POST(makeReq('/api/worlds', {
    method: 'POST',
    bearer: bobToken,
    body: { name: 'Big Thumb', thumbnail: bigThumb, world_data: '{}' }
  }), ctx);
  assert.equal(rThumb.status, 413);

  // Create exactly 10 worlds for Bob
  for (let i = 1; i <= 10; i++) {
    const r = await worldsFn.POST(makeReq('/api/worlds', {
      method: 'POST',
      bearer: bobToken,
      body: {
        id: `bob_w_${i}`,
        name: `Bob World ${i}`,
        seed: 1000 + i,
        world_data: JSON.stringify({ idx: i }),
        updated_at: 1700001000000 + i * 1000
      }
    }), ctx);
    assert.equal(r.status, 201, `Bob world #${i} should succeed`);
  }

  // 11th new world must fail with quota error (403 QUOTA_EXCEEDED)
  const r11 = await worldsFn.POST(makeReq('/api/worlds', {
    method: 'POST',
    bearer: bobToken,
    body: {
      id: 'bob_w_11',
      name: 'Bob World 11',
      seed: 1011,
      world_data: '{}'
    }
  }), ctx);
  assert.equal(r11.status, 403);
  const d11 = await r11.json();
  assert.equal(d11.code, 'QUOTA_EXCEEDED');
  assert.equal(d11.maxWorlds, 10);

  // Upserting an existing world at quota (10/10) still succeeds!
  const rUpsert = await worldsFn.POST(makeReq('/api/worlds', {
    method: 'POST',
    bearer: bobToken,
    body: {
      id: 'bob_w_1',
      name: 'Bob World 1 Updated',
      seed: 1001,
      world_data: JSON.stringify({ idx: 1, updated: true })
    }
  }), ctx);
  assert.equal(rUpsert.status, 200);
  assert.equal((await rUpsert.json()).world.name, 'Bob World 1 Updated');

  // Delete one world -> frees slot -> new world succeeds, second DELETE returns 404
  const rDel = await worldByIdFn.DELETE(makeReq('/api/worlds/bob_w_10', {
    method: 'DELETE',
    bearer: bobToken
  }), { ...ctx, params: { id: 'bob_w_10' } });
  assert.equal(rDel.status, 200);
  assert.equal((await rDel.json()).deleted, true);

  const rDelAgain = await worldByIdFn.DELETE(makeReq('/api/worlds/bob_w_10', {
    method: 'DELETE',
    bearer: bobToken
  }), { ...ctx, params: { id: 'bob_w_10' } });
  assert.equal(rDelAgain.status, 404);

  const r11Now = await worldsFn.POST(makeReq('/api/worlds', {
    method: 'POST',
    bearer: bobToken,
    body: { id: 'bob_w_11', name: 'Bob World 11 Allowed', seed: 1011, world_data: '{}' }
  }), ctx);
  assert.equal(r11Now.status, 201);
});

// =============================================================================
// Suite 2: Client MC.CloudWorlds — Guardrails, RLE + Gzip Fidelity, Legacy Import
// =============================================================================

suite('Client src/cloud_worlds.js (Guardrails, RLE/Gzip Compression, Legacy Import, Thumbnails)');

await test('src/cloud_worlds.js passes node --check and build.mjs static guardrails', async () => {
  const filePath = path.join(SRC, 'cloud_worlds.js');
  execFileSync(process.execPath, ['--check', filePath], { stdio: 'pipe' });
  const srcText = fs.readFileSync(filePath, 'utf8');
  assert.equal(/https?:\/\//i.test(srcText), false, 'Must not contain external http(s):// URLs');
  assert.equal(/<\/script/i.test(srcText), false, 'Must not contain closing script tags');
  assert.equal(/<link\b/i.test(srcText), false, 'Must not contain <link> tags');
});

await test('encodeWorldPayload / decodeWorldPayload RLE roundtrip preserves chunks, metadata, entities & achieves high compression', async () => {
  const { MC } = loadClientSandbox(async () => { throw new Error('offline'); }, { includeGzip: true });
  const CW = MC.CloudWorlds;

  // Build a real MC.World and place a large 16x16 Stone platform + chest + furnace + Nether blocks
  const world = new MC.World(424242);
  const B = MC.BLOCKS;
  for (let z = 0; z < 16; z++) {
    for (let x = 0; x < 16; x++) {
      world.setBlock(x, 64, z, B.STONE, 0);
    }
  }
  world.setBlock(4, 65, 4, B.CHEST, 2);
  world.setBlockEntity(4, 65, 4, {
    type: 'chest',
    slots: [{ id: MC.ITEMS.DIAMOND_SWORD, count: 1, enchants: { sharpness: 5 } }, null]
  });
  world.setBlock(5, 65, 4, B.FURNACE, 3);
  world.setBlockEntity(5, 65, 4, {
    type: 'furnace',
    input: { id: MC.ITEMS.RAW_IRON || 300, count: 12 },
    fuel: { id: MC.ITEMS.COAL || 263, count: 8 },
    output: { id: MC.ITEMS.IRON_INGOT || 265, count: 4 },
    burnTime: 120
  });
  world.enderChest = new Array(27).fill(null);
  world.enderChest[0] = { id: MC.ITEMS.DIAMOND, count: 32 };

  const exported = world.exportModifications();
  const fullSave = {
    version: 4,
    id: 'w_rle_test',
    name: 'RLE Fortress',
    seed: 424242,
    worldMode: 'default',
    gameMode: 'survival',
    dayCount: 12,
    playTimeSec: 3600,
    dimension: 'overworld',
    spawnPoint: { x: 4, y: 66, z: 4 },
    player: { x: 4.5, y: 65, z: 6.5, yaw: 1.2, pitch: -0.1, health: 18, hunger: 16, xp: 450, xpLevel: 9 },
    armor: [{ id: 310, count: 1 }, null, null, null],
    enderChest: world.enderChest,
    entities: [{ type: 'villager', profession: 'librarian', x: 8, y: 65, z: 8 }],
    blueprints: [{ id: 'bp_1', name: 'Watchtower', blocks: [[0, 0, 0, 1]] }],
    modifications: exported,
    worldState: exported
  };

  const encoded = CW.encodeWorldPayload(fullSave);
  assert.equal(encoded.encoding, 'rle-json');
  assert.equal(encoded.blocksModified, 258); // 256 stone + 1 chest + 1 furnace
  assert.ok(encoded.encodedBytes < encoded.rawBytes * 0.4, `Expected >60% compression (raw=${encoded.rawBytes}, encoded=${encoded.encodedBytes})`);

  const decoded = CW.decodeWorldPayload(encoded.data, encoded.encoding);
  assert.equal(decoded.id, 'w_rle_test');
  assert.equal(decoded.seed, 424242);
  assert.equal(decoded.player.health, 18);
  assert.equal(decoded.enderChest[0].count, 32);
  assert.equal(decoded.entities[0].profession, 'librarian');
  assert.equal(decoded.blueprints[0].name, 'Watchtower');
  assert.ok(decoded.worldState && decoded.modifications, 'Both worldState and modifications restored');

  // Re-import into a brand new MC.World and verify every block and block entity!
  const restored = new MC.World(decoded.seed);
  restored.importModifications(decoded.modifications);
  const chunk00 = restored.modifications.get('0,0');
  assert.ok(chunk00 && chunk00.size === 258, 'All 258 modified blocks restored');
  const chestBe = restored.getBlockEntity(4, 65, 4);
  assert.equal(chestBe.type, 'chest');
  assert.equal(chestBe.slots[0].enchants.sharpness, 5);
  const furnaceBe = restored.getBlockEntity(5, 65, 4);
  assert.equal(furnaceBe.type, 'furnace');
  assert.equal(furnaceBe.output.count, 4);

  // Verify async gzip-b64 roundtrip when CompressionStream is available
  const gzEncoded = await CW.encodeWorldPayloadAsync(fullSave, { gzip: true });
  assert.equal(gzEncoded.encoding, 'gzip-b64');
  assert.ok(gzEncoded.encodedBytes < encoded.encodedBytes, 'gzip-b64 should be even smaller than rle-json');
  const gzDecoded = await CW.decodeWorldPayloadAsync(gzEncoded.data, gzEncoded.encoding);
  assert.equal(gzDecoded.name, 'RLE Fortress');
  assert.equal(gzDecoded.player.xpLevel, 9);
  assert.equal(gzDecoded.modifications.chunks['0,0'].length, 258 * 2);
});

await test('Automatically imports legacy single-slot localStorage saves and open-minecraft multi-world saves', async () => {
  const ls = createMockLocalStorage();
  ls.setItem('openvoxel_world_save', JSON.stringify({
    name: 'Legacy Castle',
    seed: 77777,
    gameMode: 'survival',
    dayCount: 9,
    player: { x: 1, y: 70, z: 2 },
    updatedAt: 1700000005000
  }));
  ls.setItem('open-minecraft:worlds-index', JSON.stringify({
    old_multi_1: { id: 'old_multi_1', name: 'Old Multi World', seed: 88888, updatedAt: 1700000009000 }
  }));
  ls.setItem('open-minecraft:world:old_multi_1', JSON.stringify({
    id: 'old_multi_1',
    name: 'Old Multi World',
    seed: 88888,
    gameMode: 'creative',
    updatedAt: 1700000009000
  }));

  const { MC } = loadClientSandbox(async () => { throw new Error('offline'); }, { localStorage: ls });
  const worlds = await MC.CloudWorlds.listWorlds();
  assert.equal(worlds.length, 2);
  assert.ok(worlds.some((w) => w.name === 'Legacy Castle' && w.seed === 77777));
  assert.ok(worlds.some((w) => w.id === 'old_multi_1' && w.name === 'Old Multi World'));
  assert.equal(worlds[0].syncState, 'local-only');
});

await test('captureThumbnail captures a 160x90 JPEG data URI from a mock canvas', async () => {
  let drawArgs = null;
  const mockDoc = {
    createElement(tag) {
      assert.equal(tag, 'canvas');
      return {
        width: 0,
        height: 0,
        getContext(kind) {
          assert.equal(kind, '2d');
          return {
            drawImage(...args) { drawArgs = args; }
          };
        },
        toDataURL(mime, quality) {
          assert.equal(mime, 'image/jpeg');
          assert.ok(quality > 0 && quality <= 1);
          return SAMPLE_THUMB;
        }
      };
    }
  };
  const { MC } = loadClientSandbox(async () => { throw new Error('offline'); }, { document: mockDoc });
  const thumb = MC.CloudWorlds.captureThumbnail({ width: 1280, height: 720 });
  assert.equal(thumb, SAMPLE_THUMB);
  assert.equal(drawArgs[7], 160);
  assert.equal(drawArgs[8], 90);
});

// =============================================================================
// Suite 3: Client Cloud Sync — All 5 Merge States, Guest->Account Migration, Offline
// =============================================================================

suite('Client MC.CloudWorlds Cloud Sync (Merge States, Auto-Migration, Offline Fallback)');

await test('Accurately computes all 5 merge syncStates (synced, local-only, cloud-only, local-newer, cloud-newer) and loads cloud worlds', async () => {
  const syncDb = createMockMySqlDB();
  const syncCtx = { env: { DB: syncDb } };

  // Register account "Dana_Sync" directly on backend
  const rReg = await authFn.POST(makeReq('/api/auth', {
    method: 'POST',
    body: { action: 'register', username: 'Dana_Sync', password: 'DanaPassword123!' }
  }), syncCtx);
  const dReg = await rReg.json();
  const danaToken = dReg.token;

  // Seed 4 cloud worlds on the server for Dana:
  // 1) w_synced      (t = 1000) -> local also at t = 1000
  // 2) w_cloud_only  (t = 2000) -> not on local
  // 3) w_local_newer (t = 3000) -> local at t = 3500
  // 4) w_cloud_newer (t = 4500) -> local at t = 4000
  const seedCloudWorld = async (id, name, updatedAt, extra = {}) => {
    const r = await worldsFn.POST(makeReq('/api/worlds', {
      method: 'POST',
      bearer: danaToken,
      body: {
        id,
        name,
        seed: 555,
        day_count: extra.dayCount || 1,
        payload_encoding: 'json',
        world_data: JSON.stringify({ id, name, seed: 555, marker: extra.marker || id }),
        updated_at: updatedAt
      }
    }), syncCtx);
    assert.equal(r.status, 201);
  };

  await seedCloudWorld('w_synced', 'Synced Realm', 1700001000000);
  await seedCloudWorld('w_cloud_only', 'Cloud Realm', 1700002000000, { marker: 'from_cloud_only', dayCount: 7 });
  await seedCloudWorld('w_local_newer', 'Local Newer Realm', 1700003000000);
  await seedCloudWorld('w_cloud_newer', 'Cloud Newer Realm', 1700004500000, { marker: 'server_wins_newer', dayCount: 99 });

  const routerFetch = makeRouterFetch(syncDb);
  const { MC } = loadClientSandbox(routerFetch);
  const CW = MC.CloudWorlds;

  // Populate local worlds BEFORE signing in (localOnly: true)
  await CW.saveWorld({ id: 'w_synced', name: 'Synced Realm', seed: 555, updatedAt: 1700001000000 }, { localOnly: true });
  await CW.saveWorld({ id: 'w_local_only', name: 'Local Only Realm', seed: 555, updatedAt: 1700001500000 }, { localOnly: true });
  await CW.saveWorld({ id: 'w_local_newer', name: 'Local Newer Edited', seed: 555, updatedAt: 1700003500000 }, { localOnly: true });
  await CW.saveWorld({ id: 'w_cloud_newer', name: 'Stale Local Copy', seed: 555, updatedAt: 1700004000000 }, { localOnly: true });

  // Configure authenticated session manually (without firing auto-sync yet) so we can inspect all 5 merge states!
  CW.configure({
    getAuthToken: () => danaToken,
    isSignedIn: () => true,
    getUserId: () => dReg.user.id
  });

  const merged = await CW.listWorlds();
  const byId = Object.fromEntries(merged.map((w) => [w.id, w]));

  assert.equal(byId.w_synced.syncState, 'synced');
  assert.equal(byId.w_local_only.syncState, 'local-only');
  assert.equal(byId.w_cloud_only.syncState, 'cloud-only');
  assert.equal(byId.w_local_newer.syncState, 'local-newer');
  assert.equal(byId.w_cloud_newer.syncState, 'cloud-newer');

  const st = CW.getSyncStatus();
  assert.equal(st.signedIn, true);
  assert.equal(st.syncedCount, 1);
  assert.equal(st.pendingCount, 2); // local-only + local-newer

  // loadWorld() on cloud-only downloads full payload and caches locally -> becomes 'synced'
  const loadedCloudOnly = await CW.loadWorld('w_cloud_only');
  assert.ok(loadedCloudOnly);
  assert.equal(loadedCloudOnly.marker, 'from_cloud_only');
  assert.equal(loadedCloudOnly.dayCount, 7);
  assert.equal(loadedCloudOnly.syncState, 'synced');

  // loadWorld() on cloud-newer downloads server's newer copy instead of returning stale local copy
  const loadedCloudNewer = await CW.loadWorld('w_cloud_newer');
  assert.ok(loadedCloudNewer);
  assert.equal(loadedCloudNewer.marker, 'server_wins_newer');
  assert.equal(loadedCloudNewer.dayCount, 99);

  // Now run syncAllLocalToCloud(): uploads w_local_only + updates w_local_newer, NEVER clobbers cloud-newer!
  // First reset w_cloud_newer locally to stale timestamp again to double-check syncAllLocalToCloud never clobbers it
  await CW.saveWorld({ id: 'w_cloud_newer', name: 'Stale Local Again', seed: 555, updatedAt: 1700004100000 }, { localOnly: true });
  const syncRes = await CW.syncAllLocalToCloud();
  assert.equal(syncRes.ok, true);
  assert.ok(syncRes.uploaded.includes('w_local_only'));
  assert.ok(syncRes.updated.includes('w_local_newer'));
  assert.ok(syncRes.cloudNewer.includes('w_cloud_newer'));

  // Confirm cloud copy of w_cloud_newer was NOT overwritten by stale local copy
  const checkServer = await worldByIdFn.GET(makeReq('/api/worlds/w_cloud_newer', { bearer: danaToken }), {
    ...syncCtx,
    params: { id: 'w_cloud_newer' }
  });
  const dCheck = await checkServer.json();
  assert.equal(dCheck.world.name, 'Cloud Newer Realm');
  assert.equal(dCheck.world.updatedAt, 1700004500000);

  // Verify deleteWorld removes from both local and cloud
  const delRes = await CW.deleteWorld('w_local_only', { deleteCloud: true });
  assert.equal(delRes.deletedLocal, true);
  assert.equal(delRes.deletedCloud, true);
  const afterDel = await CW.listWorlds();
  assert.equal(afterDel.some((w) => w.id === 'w_local_only'), false);
});

await test('Guest-to-signed-in auto-sync migrates local guest worlds to cloud automatically upon MC.Platform.register()', async () => {
  const migDb = createMockMySqlDB();
  const routerFetch = makeRouterFetch(migDb);
  const { MC } = loadClientSandbox(routerFetch);
  const P = MC.Platform;
  const CW = MC.CloudWorlds;

  await P.init();
  assert.equal(P.getUser(), null);
  assert.equal(CW.getSyncStatus().signedIn, false);

  // Guest creates & saves 2 worlds locally before signing up
  const g1 = await CW.saveWorld({
    id: 'guest_world_1',
    name: 'My Guest Base',
    seed: 12345,
    gameMode: 'survival',
    dayCount: 5,
    modifications: { chunks: { '0,0': [0, 1, 1, 1, 2, 1] } }
  });
  const g2 = await CW.saveWorld({
    id: 'guest_world_2',
    name: 'My Creative Lab',
    seed: 67890,
    gameMode: 'creative',
    worldMode: 'superflat',
    dayCount: 2
  });
  assert.equal(g1.syncState, 'local-only');
  assert.equal(g2.syncState, 'local-only');

  // Guest registers a real account -> MC.Platform emits authChange -> MC.CloudWorlds auto-syncs!
  const reg = await P.register('GuestHero_99', 'HeroPassword123!');
  assert.equal(reg.ok, true);

  // Wait briefly for the background auto-sync triggered by onAuthChange (or await active sync)
  await CW.syncAllLocalToCloud();

  const merged = await CW.listWorlds();
  assert.equal(merged.length, 2);
  for (const w of merged) {
    assert.equal(w.syncState, 'synced', `${w.id} should be synced to cloud after registration`);
    assert.equal(w.hasCloud, true);
    assert.equal(w.hasLocal, true);
  }

  // Verify database directly contains both worlds scoped to the newly registered user
  const rows = migDb._tables.get('ov_worlds').rows.filter((r) => r.user_id === reg.user.id);
  assert.equal(rows.length, 2);
});

await test('Gracefully falls back to localStorage offline when fetch fails or backend returns 503', async () => {
  const offlineFetch = async () => { throw new Error('Simulated offline network'); };
  const { MC } = loadClientSandbox(offlineFetch);
  const CW = MC.CloudWorlds;

  CW.configure({
    getAuthToken: () => 'fake_offline_token_1234567890',
    isSignedIn: () => true,
    getUserId: () => 'usr_offline_tester'
  });

  const saved = await CW.saveWorld({
    id: 'offline_world_1',
    name: 'Bunker Offline',
    seed: 314159,
    gameMode: 'survival',
    dayCount: 8,
    modifications: { chunks: { '0,0': [10, 4, 11, 4, 12, 4] } }
  });
  assert.equal(saved.id, 'offline_world_1');
  assert.equal(saved.syncState, 'local-only');
  assert.ok(saved.cloudError, 'Records non-fatal cloud error while succeeding locally');

  const list = await CW.listWorlds();
  assert.equal(list.length, 1);
  assert.equal(list[0].id, 'offline_world_1');
  assert.equal(list[0].syncState, 'local-only');

  const loaded = await CW.loadWorld('offline_world_1');
  assert.ok(loaded);
  assert.equal(loaded.name, 'Bunker Offline');
  assert.equal(loaded.seed, 314159);
  assert.equal(loaded.modifications.chunks['0,0'].length, 6);

  const status = CW.getSyncStatus();
  assert.equal(status.pendingCount, 1);
  assert.ok(status.lastError);

  const del = await CW.deleteWorld('offline_world_1', { deleteCloud: true });
  assert.equal(del.deletedLocal, true);
  assert.equal(del.offline, true);
  assert.equal((await CW.listWorlds()).length, 0);
});

await test('Uses IndexedDB openvoxel_worlds_v1 when available and supports createWorld + renameWorld + dense Uint8Array RLE', async () => {
  const idbRows = new Map();
  const mockIndexedDB = {
    open(name, version) {
      assert.equal(name, 'openvoxel_worlds_v1');
      assert.equal(version, 1);
      const req = {};
      const storeNames = new Set();
      const dbObj = {
        objectStoreNames: { contains: (n) => storeNames.has(n) },
        createObjectStore(n) { storeNames.add(n); return {}; },
        close() {},
        transaction(storeName) {
          assert.equal(storeName, 'worlds');
          return {
            objectStore() {
              return {
                put(rec) {
                  const r = {};
                  setTimeout(() => { idbRows.set(rec.id, JSON.parse(JSON.stringify(rec))); r.result = rec.id; if (r.onsuccess) r.onsuccess(); }, 0);
                  return r;
                },
                get(key) {
                  const r = {};
                  setTimeout(() => { r.result = idbRows.has(key) ? JSON.parse(JSON.stringify(idbRows.get(key))) : undefined; if (r.onsuccess) r.onsuccess(); }, 0);
                  return r;
                },
                getAll() {
                  const r = {};
                  setTimeout(() => { r.result = Array.from(idbRows.values()).map((v) => JSON.parse(JSON.stringify(v))); if (r.onsuccess) r.onsuccess(); }, 0);
                  return r;
                },
                delete(key) {
                  const r = {};
                  setTimeout(() => { idbRows.delete(key); if (r.onsuccess) r.onsuccess(); }, 0);
                  return r;
                }
              };
            }
          };
        }
      };
      setTimeout(() => {
        if (req.onupgradeneeded) req.onupgradeneeded({ target: { result: dbObj } });
        if (req.onsuccess) req.onsuccess({ target: { result: dbObj } });
      }, 0);
      return req;
    }
  };

  const idbDb = createMockMySqlDB();
  const routerFetch = makeRouterFetch(idbDb);
  const { MC, sandbox } = loadClientSandbox(routerFetch);
  sandbox.indexedDB = mockIndexedDB;
  sandbox.window.indexedDB = mockIndexedDB;

  await MC.Platform.init();
  const reg = await MC.Platform.register('IdbTester_1', 'IdbPassword123!');
  assert.equal(reg.ok, true);

  const created = await MC.CloudWorlds.createWorld({ name: 'IDB Kingdom', seed: 90210, worldMode: 'amplified', gameMode: 'survival' });
  assert.equal(MC.CloudWorlds.getBackendName(), 'indexeddb');
  assert.equal(idbRows.has(created.id), true);
  assert.equal(created.syncState, 'synced');

  const renamed = await MC.CloudWorlds.renameWorld(created.id, 'IDB Empire');
  assert.equal(renamed.ok, true);
  assert.equal(renamed.synced, true);
  assert.equal(idbRows.get(created.id).name, 'IDB Empire');

  // Verify dense Uint8Array chunk RLE roundtrip
  const denseChunk = new Uint8Array(4096);
  denseChunk.fill(1, 0, 2048);
  denseChunk.fill(3, 2048, 3000);
  const enc = MC.CloudWorlds.encodeWorldPayload({ id: 'dense_1', name: 'Dense', seed: 1, chunks: { '0,0': { blocks: denseChunk } } });
  assert.ok(enc.encodedBytes < 300, `Dense RLE should be tiny (got ${enc.encodedBytes} bytes)`);
  const dec = MC.CloudWorlds.decodeWorldPayload(enc.data, enc.encoding);
  assert.equal(dec.chunks['0,0'].blocks.length, 4096);
  assert.equal(dec.chunks['0,0'].blocks[0], 1);
  assert.equal(dec.chunks['0,0'].blocks[2048], 3);
  assert.equal(dec.chunks['0,0'].blocks[3500], 0);
});

// =============================================================================
// Summary
// =============================================================================

const passed = results.filter((r) => r.ok).length;
const failed = results.filter((r) => !r.ok).length;
process.stdout.write(`\n========================================\n`);
process.stdout.write(`OpenVoxel Cloud Worlds Tests: ${passed}/${results.length} passed, ${failed} failed\n`);
process.stdout.write(`========================================\n`);

if (failed > 0) {
  process.exit(1);
}
