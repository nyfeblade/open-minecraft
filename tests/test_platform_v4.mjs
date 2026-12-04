#!/usr/bin/env node
/**
 * OpenVoxel v4 — Online Platform Backend, Client SDK & Mini-Games Test Suite
 *
 * Tests:
 *  - functions/api/auth.js        (PBKDF2 accounts, guest upgrade, cookies, Bearer auth, logout)
 *  - functions/api/profile.js     (profile sync, heartbeat, friend code lookup, friends online/join)
 *  - functions/api/gallery.js     (8 curated seeds, filter/search/sort, publish, like, download, delete)
 *  - functions/api/leaderboard.js (indexed metrics, Top 50, user rank, anti-spam bounds)
 *  - src/online_platform.js       (MC.Platform SDK online + offline fallback, Spleef, Build Battle, Skywars)
 *
 * Usage: node tests/test_platform_v4.mjs
 */

import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';

import * as authFn from '../functions/api/auth.js';
import * as profileFn from '../functions/api/profile.js';
import * as galleryFn from '../functions/api/gallery.js';
import * as leaderboardFn from '../functions/api/leaderboard.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT = path.resolve(__dirname, '..');
const SRC = path.join(ROOT, 'src');

// =============================================================================
// In-Memory MySQL-Compatible D1 Mock (env.DB)
// Strictly rejects SQLite-only syntax (AUTOINCREMENT, INSERT OR REPLACE, strftime)
// =============================================================================

function createMockMySqlDB() {
  const tables = new Map(); // tableName -> { columns: [], pk: [], uniques: [[col]], rows: [] }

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

    // Parse into OR-groups of AND-clauses, preserving parenthesized groups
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

      // Split on top-level OR first
      const orParts = splitKeywordTopLevel(s, 'OR');
      if (orParts.length > 1) {
        const fns = orParts.map((p) => tokenizeExpr(p));
        return (row) => fns.some((fn) => fn(row));
      }

      // Split on top-level AND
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

    return tokenizeExpr(raw);
  }

  function execute(sqlRaw, params) {
    assertMySqlCompatible(sqlRaw);
    const sql = sqlRaw.replace(/\s+/g, ' ').trim();
    const cursor = { idx: 0 };

    // 1. CREATE TABLE IF NOT EXISTS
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
          if (colM) columns.push(colM[1]);
        }
        tables.set(tableName, { columns, pk, uniques, rows: [] });
      }
      return { results: [], success: true, meta: { changes: 0 } };
    }

    // 2. INSERT INTO ... [ON DUPLICATE KEY UPDATE ...]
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

      // Check PK or UNIQUE conflicts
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
          if (valFn) {
            conflictRow[col] = newRow[valFn[1]];
          } else if (Object.prototype.hasOwnProperty.call(conflictRow, rhs)) {
            conflictRow[col] = conflictRow[rhs];
          } else {
            conflictRow[col] = parseLiteral(rhs, params, cursor);
          }
        }
        return { results: [], success: true, meta: { changes: 1 } };
      }

      tbl.rows.push(newRow);
      return { results: [], success: true, meta: { changes: 1 } };
    }

    // 3. UPDATE ... SET ... WHERE ...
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
        if (incM) {
          return { col, incCol: incM[1], incBy: Number(incM[2]) };
        }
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

    // 4. DELETE FROM ... WHERE ...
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

    // 5. SELECT ... FROM ... [INNER JOIN ...] [WHERE ...] [ORDER BY ...] [LIMIT ...]
    const selMatch = sql.match(
      /^SELECT\s+(.+?)\s+FROM\s+([A-Za-z0-9_]+)(?:\s+([A-Za-z0-9_]+))?(?:\s+INNER JOIN\s+([A-Za-z0-9_]+)(?:\s+([A-Za-z0-9_]+))?\s+ON\s+([A-Za-z0-9_.]+)\s*=\s*([A-Za-z0-9_.]+))?(?:\s+WHERE\s+(.+?))?(?:\s+ORDER BY\s+(.+?))?(?:\s+LIMIT\s+(\d+))?$/i
    );
    if (selMatch) {
      const selectList = selMatch[1].trim();
      const baseTableName = selMatch[2];
      const baseAlias = selMatch[3] && !/^(?:WHERE|ORDER|LIMIT|INNER)$/i.test(selMatch[3]) ? selMatch[3] : baseTableName;
      const joinTableName = selMatch[4] || null;
      const joinAlias = selMatch[5] || joinTableName;
      const joinOnLeft = selMatch[6] || null;
      const joinOnRight = selMatch[7] || null;
      const whereSql = selMatch[8] || '';
      const orderSql = selMatch[9] || '';
      const limitVal = selMatch[10] ? Number(selMatch[10]) : null;

      const baseTbl = tables.get(baseTableName);
      if (!baseTbl) throw new Error(`Table does not exist: ${baseTableName}`);

      let workingRows;
      if (joinTableName) {
        const joinTbl = tables.get(joinTableName);
        if (!joinTbl) throw new Error(`Join table does not exist: ${joinTableName}`);
        workingRows = [];
        for (const r1 of baseTbl.rows) {
          for (const r2 of joinTbl.rows) {
            const merged = {};
            for (const [k, v] of Object.entries(r1)) {
              merged[k] = v;
              merged[`${baseAlias}.${k}`] = v;
            }
            for (const [k, v] of Object.entries(r2)) {
              merged[k] = v;
              merged[`${joinAlias}.${k}`] = v;
            }
            if (resolveCol(merged, joinOnLeft) === resolveCol(merged, joinOnRight)) {
              workingRows.push(merged);
            }
          }
        }
      } else {
        workingRows = baseTbl.rows.map((r) => ({ ...r }));
      }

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

      if (limitVal !== null) {
        filtered = filtered.slice(0, limitVal);
      }

      const projCols = selectList === '*' ? null : splitTopLevel(selectList, ',');
      const results = filtered.map((row) => {
        if (!projCols) return { ...row };
        const out = {};
        for (const pc of projCols) {
          const asM = pc.match(/^([A-Za-z0-9_.]+)\s+AS\s+([A-Za-z0-9_]+)$/i);
          if (asM) {
            out[asM[2]] = resolveCol(row, asM[1]);
          } else {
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
        async run() {
          return execute(sql, bound);
        },
        async all() {
          return execute(sql, bound);
        },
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
    get length() { return map.size; },
    key(i) { return Array.from(map.keys())[i] ?? null; },
    getItem(k) { return map.has(String(k)) ? map.get(String(k)) : null; },
    setItem(k, v) { map.set(String(k), String(v)); },
    removeItem(k) { map.delete(String(k)); },
    clear() { map.clear(); }
  };
}

function loadClientSandbox(customFetch) {
  const localStorage = createMockLocalStorage();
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
    isNaN,
    isFinite,
    parseInt,
    parseFloat,
    encodeURIComponent,
    decodeURIComponent,
    performance: { now: () => Date.now() },
    localStorage,
    fetch: customFetch,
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
  for (const file of ['registry.js', 'noise.js', 'worldgen.js', 'lighting.js', 'world.js', 'inventory.js', 'blueprints.js', 'online_platform.js']) {
    const code = fs.readFileSync(path.join(SRC, file), 'utf8');
    vm.runInContext(code, ctx, { filename: `src/${file}` });
  }
  return { MC: ctx.MC, localStorage, sandbox: ctx };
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
    const ctx = { env: { DB: db } };
    let mod;
    if (u.pathname === '/api/auth') mod = authFn;
    else if (u.pathname === '/api/profile') mod = profileFn;
    else if (u.pathname === '/api/gallery') mod = galleryFn;
    else if (u.pathname === '/api/leaderboard') mod = leaderboardFn;
    else return new Response(JSON.stringify({ ok: false, error: 'Not found' }), { status: 404 });

    const handler = mod[(opts.method || 'GET').toUpperCase()];
    const resp = await handler(req, ctx);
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

function makeFlatWorld(MC, groundY = 40, chunkRadius = 3) {
  const B = MC.BLOCKS;
  const world = new MC.World(42);
  for (let cz = -chunkRadius; cz <= chunkRadius; cz++) {
    for (let cx = -chunkRadius; cx <= chunkRadius; cx++) {
      const blocks = new Uint8Array(16 * 128 * 16);
      const meta = new Uint8Array(16 * 128 * 16);
      const light = new Uint8Array(16 * 128 * 16);
      const biomes = new Uint8Array(16 * 16);
      for (let z = 0; z < 16; z++) {
        for (let x = 0; x < 16; x++) {
          const base = (z << 4) | x;
          blocks[base] = B.BEDROCK;
          for (let y = 1; y < groundY; y++) blocks[(y << 8) | base] = B.STONE;
          blocks[(groundY << 8) | base] = B.GRASS;
          biomes[base] = MC.BIOMES.PLAINS;
        }
      }
      const key = `${cx},${cz}`;
      world.chunks.set(key, {
        cx, cz, key, dimension: 'overworld',
        blocks, meta, light, biomes,
        dirty: false, generated: true
      });
    }
  }
  return world;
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
// Suite 1: Auth Backend (PBKDF2, Sessions, Cookies, Guest Upgrade)
// =============================================================================

const db = createMockMySqlDB();
const ctx = { env: { DB: db } };

let aliceCookie = '';
let aliceToken = '';
let aliceUser = null;
let bobToken = '';
let bobUser = null;

suite('Backend /api/auth (Accounts, PBKDF2, Sessions)');

await test('Rejects invalid usernames and short passwords on register', async () => {
  const r1 = await authFn.POST(makeReq('/api/auth', {
    method: 'POST',
    body: { action: 'register', username: 'ab', password: 'password123' }
  }), ctx);
  assert.equal(r1.status, 400);

  const r2 = await authFn.POST(makeReq('/api/auth', {
    method: 'POST',
    body: { action: 'register', username: 'Valid_User', password: '123' }
  }), ctx);
  assert.equal(r2.status, 400);
});

await test('Registers account with guest progress migration, PBKDF2 hash & HttpOnly SameSite=Lax cookie', async () => {
  const res = await authFn.POST(makeReq('/api/auth', {
    method: 'POST',
    body: {
      action: 'guest_upgrade',
      username: 'Alice_Voxel',
      password: 'SuperSecretPassword!',
      guestData: {
        coins: 450,
        xp: 1200,
        avatarSkin: 'knight',
        cosmetics: { cape: 'royal_blue', trail: 'sparks' },
        shop: { owned: ['cape_royal_blue'] },
        stats: { blocksMined: 320, mobsSlain: 18 }
      }
    }
  }), ctx);
  assert.equal(res.status, 201);
  const data = await res.json();
  assert.equal(data.ok, true);
  assert.equal(data.authenticated, true);
  assert.equal(data.migratedGuest, true);
  assert.equal(data.user.username, 'Alice_Voxel');
  assert.equal(data.user.coins, 450);
  assert.equal(data.user.xp, 1200);
  assert.equal(data.user.avatarSkin, 'knight');
  assert.equal(data.user.cosmetics.cape, 'royal_blue');
  assert.match(data.user.friendCode, /^OV-[A-Z0-9]{4,}$/);

  const ck = extractCookiePair(res);
  assert.ok(ck.rawHeader.includes('HttpOnly'), 'Session cookie must be HttpOnly');
  assert.ok(ck.rawHeader.includes('SameSite=Lax'), 'Session cookie must be SameSite=Lax');
  assert.ok(ck.pair.startsWith('ov_session='), 'Session cookie pair must be set');

  aliceCookie = ck.pair;
  aliceToken = data.token;
  aliceUser = data.user;

  // Verify DB stores salted PBKDF2 hash, never raw password
  const userRow = db._tables.get('ov_users').rows.find((r) => r.id === aliceUser.id);
  assert.ok(userRow, 'User row exists in ov_users');
  assert.notEqual(userRow.password_hash, 'SuperSecretPassword!');
  assert.equal(userRow.password_hash.length, 64);
  assert.equal(userRow.password_salt.length, 32);
});

await test('Rejects duplicate username (case-insensitive) with 409', async () => {
  const res = await authFn.POST(makeReq('/api/auth', {
    method: 'POST',
    body: { action: 'register', username: 'alice_voxel', password: 'AnotherPassword123' }
  }), ctx);
  assert.equal(res.status, 409);
});

await test('Authenticates via session cookie AND via Bearer token on GET /api/auth', async () => {
  const rCookie = await authFn.GET(makeReq('/api/auth', { cookie: aliceCookie }), ctx);
  const dCookie = await rCookie.json();
  assert.equal(dCookie.authenticated, true);
  assert.equal(dCookie.user.username, 'Alice_Voxel');

  const rBearer = await authFn.GET(makeReq('/api/auth', { bearer: aliceToken }), ctx);
  const dBearer = await rBearer.json();
  assert.equal(dBearer.authenticated, true);
  assert.equal(dBearer.user.id, aliceUser.id);
});

await test('Rejects wrong password with 401 and succeeds with correct PBKDF2 password', async () => {
  const bad = await authFn.POST(makeReq('/api/auth', {
    method: 'POST',
    body: { action: 'login', username: 'Alice_Voxel', password: 'WrongPassword!' }
  }), ctx);
  assert.equal(bad.status, 401);

  const good = await authFn.POST(makeReq('/api/auth', {
    method: 'POST',
    body: { action: 'login', username: 'alice_voxel', password: 'SuperSecretPassword!' }
  }), ctx);
  assert.equal(good.status, 200);
  const dGood = await good.json();
  assert.equal(dGood.ok, true);
  assert.equal(dGood.user.id, aliceUser.id);
  aliceCookie = extractCookiePair(good).pair;
  aliceToken = dGood.token;
});

await test('Logout deletes session row, clears cookie, and invalidates token', async () => {
  const rLogout = await authFn.POST(makeReq('/api/auth', {
    method: 'POST',
    cookie: aliceCookie,
    body: { action: 'logout' }
  }), ctx);
  assert.equal(rLogout.status, 200);
  const ck = extractCookiePair(rLogout);
  assert.ok(ck.rawHeader.includes('Max-Age=0'));

  const rAfter = await authFn.GET(makeReq('/api/auth', { cookie: aliceCookie }), ctx);
  const dAfter = await rAfter.json();
  assert.equal(dAfter.authenticated, false);

  // Log Alice back in for subsequent profile/friends/gallery tests
  const rLogin = await authFn.POST(makeReq('/api/auth', {
    method: 'POST',
    body: { action: 'login', username: 'Alice_Voxel', password: 'SuperSecretPassword!' }
  }), ctx);
  const dLogin = await rLogin.json();
  aliceCookie = extractCookiePair(rLogin).pair;
  aliceToken = dLogin.token;
});

// =============================================================================
// Suite 2: Profiles & Friends Backend (/api/profile)
// =============================================================================

suite('Backend /api/profile (Sync, Friend Code Lookup, Friends)');

await test('Registers Bob and supports public friend code lookup without leaking secrets', async () => {
  const rBob = await authFn.POST(makeReq('/api/auth', {
    method: 'POST',
    body: { action: 'register', username: 'Bob_Builder', password: 'BobPassword99', coins: 200, xp: 600 }
  }), ctx);
  assert.equal(rBob.status, 201);
  const dBob = await rBob.json();
  bobToken = dBob.token;
  bobUser = dBob.user;

  const lookup = await profileFn.GET(makeReq(`/api/profile?code=${encodeURIComponent(bobUser.friendCode)}`), ctx);
  assert.equal(lookup.status, 200);
  const dLookup = await lookup.json();
  assert.equal(dLookup.ok, true);
  assert.equal(dLookup.player.username, 'Bob_Builder');
  assert.equal(dLookup.player.friendCode, bobUser.friendCode);
  assert.equal(dLookup.player.password_hash, undefined);
  assert.equal(dLookup.player.online, true);
});

await test('Syncs profile bio, coins, cosmetics, stats, and currentRoom heartbeat', async () => {
  const res = await profileFn.POST(makeReq('/api/profile', {
    method: 'POST',
    bearer: bobToken,
    body: {
      action: 'sync',
      bio: 'Master Redstone Engineer',
      coins: 880,
      xp: 2500,
      currentRoom: 'K7M2',
      cosmetics: { aura: 'emerald' },
      stats: { blocksMined: 1400, mobsSlain: 65, bossesDefeated: 2, minigameWins: 5, advancements: 14 }
    }
  }), ctx);
  assert.equal(res.status, 200);
  const d = await res.json();
  assert.equal(d.user.bio, 'Master Redstone Engineer');
  assert.equal(d.user.coins, 880);
  assert.equal(d.user.currentRoom, 'K7M2');
});

await test('Adds friend by Friend Code, exposes online + currentRoom, and removes friend', async () => {
  // Reject adding self
  const selfAdd = await profileFn.POST(makeReq('/api/profile', {
    method: 'POST',
    cookie: aliceCookie,
    body: { action: 'add_friend', friendCode: aliceUser.friendCode }
  }), ctx);
  assert.equal(selfAdd.status, 400);

  // Alice adds Bob
  const addRes = await profileFn.POST(makeReq('/api/profile', {
    method: 'POST',
    cookie: aliceCookie,
    body: { action: 'add_friend', friendCode: bobUser.friendCode }
  }), ctx);
  assert.equal(addRes.status, 200);
  const addData = await addRes.json();
  assert.equal(addData.ok, true);
  assert.equal(addData.friends.length, 1);
  assert.equal(addData.friends[0].username, 'Bob_Builder');
  assert.equal(addData.friends[0].online, true);
  assert.equal(addData.friends[0].currentRoom, 'K7M2');

  // Verify bidirectional: Bob also sees Alice in GET /api/profile
  const bobProf = await profileFn.GET(makeReq('/api/profile', { bearer: bobToken }), ctx);
  const dBobProf = await bobProf.json();
  assert.equal(dBobProf.friends.length, 1);
  assert.equal(dBobProf.friends[0].username, 'Alice_Voxel');

  // Remove friend
  const remRes = await profileFn.POST(makeReq('/api/profile', {
    method: 'POST',
    cookie: aliceCookie,
    body: { action: 'remove_friend', friendId: bobUser.id }
  }), ctx);
  const remData = await remRes.json();
  assert.equal(remData.ok, true);
  assert.equal(remData.friends.length, 0);
});

// =============================================================================
// Suite 3: Community Gallery Backend (/api/gallery)
// =============================================================================

suite('Backend /api/gallery (Auto-Seed, Browse, Publish, Like, Download)');

let publishedItemId = '';

await test('Auto-seeds 8 curated starter items (4 blueprints + 4 skins) on first read', async () => {
  const res = await galleryFn.GET(makeReq('/api/gallery'), ctx);
  assert.equal(res.status, 200);
  const d = await res.json();
  assert.equal(d.ok, true);
  assert.equal(d.items.length, 8);

  const bps = d.items.filter((i) => i.kind === 'blueprint');
  const skins = d.items.filter((i) => i.kind === 'skin');
  assert.equal(bps.length, 4);
  assert.equal(skins.length, 4);

  // Verify default popular ordering (likes descending)
  assert.ok(d.items[0].likes >= d.items[1].likes);
});

await test('Filters by kind, searches by query, and sorts by newest', async () => {
  const skinRes = await galleryFn.GET(makeReq('/api/gallery?kind=skin&q=paladin'), ctx);
  const skinData = await skinRes.json();
  assert.equal(skinData.items.length, 1);
  assert.equal(skinData.items[0].title, 'Diamond Paladin');

  const bpRes = await galleryFn.GET(makeReq('/api/gallery?kind=blueprint&sort=newest'), ctx);
  const bpData = await bpRes.json();
  assert.equal(bpData.items.length, 4);
  assert.ok(bpData.items[0].createdAt >= bpData.items[1].createdAt);
});

await test('Publishes new blueprint, increments likes & downloads, and enforces owner delete', async () => {
  const pubRes = await galleryFn.POST(makeReq('/api/gallery', {
    method: 'POST',
    cookie: aliceCookie,
    body: {
      action: 'publish',
      kind: 'blueprint',
      title: 'Quartz Sky Gazebo',
      description: 'Floating sky pavilion with lanterns.',
      tags: ['sky', 'gazebo', 'modern'],
      payload: {
        version: 1,
        name: 'Quartz Sky Gazebo',
        author: 'Alice_Voxel',
        size: [3, 3, 3],
        palette: ['STONE_BRICKS', 'LANTERN'],
        blocks: [[0, 0, 0, 0], [1, 0, 1, 0], [1, 2, 1, 1]]
      }
    }
  }), ctx);
  assert.equal(pubRes.status, 201);
  const pubData = await pubRes.json();
  assert.equal(pubData.item.authorName, 'Alice_Voxel');
  assert.equal(pubData.item.authorId, aliceUser.id);
  publishedItemId = pubData.item.id;

  const likeRes = await galleryFn.POST(makeReq('/api/gallery', {
    method: 'POST',
    body: { action: 'like', id: publishedItemId }
  }), ctx);
  const likeData = await likeRes.json();
  assert.equal(likeData.likes, 1);

  const dlRes = await galleryFn.POST(makeReq('/api/gallery', {
    method: 'POST',
    body: { action: 'download', id: publishedItemId }
  }), ctx);
  const dlData = await dlRes.json();
  assert.equal(dlData.downloads, 1);

  // Bob cannot delete Alice's creation
  const badDel = await galleryFn.DELETE(makeReq(`/api/gallery?id=${encodeURIComponent(publishedItemId)}`, {
    method: 'DELETE',
    bearer: bobToken
  }), ctx);
  assert.equal(badDel.status, 403);

  // Alice can delete her own creation
  const okDel = await galleryFn.DELETE(makeReq(`/api/gallery?id=${encodeURIComponent(publishedItemId)}`, {
    method: 'DELETE',
    cookie: aliceCookie
  }), ctx);
  assert.equal(okDel.status, 200);
});

// =============================================================================
// Suite 4: Global Leaderboards Backend (/api/leaderboard)
// =============================================================================

suite('Backend /api/leaderboard (Indexed Ranking, User Rank, Anti-Spam Bounds)');

await test('Upserts authenticated and guest stats, ranks Top 50, and computes currentUserRank', async () => {
  await leaderboardFn.POST(makeReq('/api/leaderboard', {
    method: 'POST',
    cookie: aliceCookie,
    body: {
      blocksMined: 2200,
      mobsSlain: 110,
      bossesDefeated: 3,
      coins: 1500,
      minigameWins: 8,
      advancements: 22,
      xp: 3800
    }
  }), ctx);

  await leaderboardFn.POST(makeReq('/api/leaderboard', {
    method: 'POST',
    body: {
      username: 'GuestChampion',
      blocksMined: 900,
      mobsSlain: 40,
      bossesDefeated: 1,
      coins: 3200,
      minigameWins: 12,
      advancements: 9,
      xp: 2100
    }
  }), ctx);

  // By blocksMined: Alice (2200) > Bob (1400) > GuestChampion (900)
  const rBlocks = await leaderboardFn.GET(makeReq('/api/leaderboard?metric=blocksMined', { bearer: bobToken }), ctx);
  const dBlocks = await rBlocks.json();
  assert.equal(dBlocks.ok, true);
  assert.equal(dBlocks.entries[0].username, 'Alice_Voxel');
  assert.equal(dBlocks.entries[0].rank, 1);
  assert.equal(dBlocks.entries[1].username, 'Bob_Builder');
  assert.equal(dBlocks.currentUserRank.username, 'Bob_Builder');
  assert.equal(dBlocks.currentUserRank.rank, 2);

  // By minigameWins: GuestChampion (12) > Alice (8) > Bob (5)
  const rWins = await leaderboardFn.GET(makeReq('/api/leaderboard?metric=minigameWins&username=GuestChampion'), ctx);
  const dWins = await rWins.json();
  assert.equal(dWins.entries[0].username, 'GuestChampion');
  assert.equal(dWins.entries[0].score, 12);
  assert.equal(dWins.currentUserRank.rank, 1);
});

await test('Enforces anti-spam bounds on absurd leaderboard spikes', async () => {
  const res = await leaderboardFn.POST(makeReq('/api/leaderboard', {
    method: 'POST',
    cookie: aliceCookie,
    body: {
      blocksMined: 999999999,
      coins: 999999999,
      advancements: 9999
    }
  }), ctx);
  const d = await res.json();
  assert.equal(d.ok, true);
  // Existing blocksMined was 2200; single-post delta capped at +50000 -> 52200
  assert.equal(d.entry.stats.blocksMined, 52200);
  // Existing coins was 1500; single-post delta capped at +50000 -> 51500
  assert.equal(d.entry.stats.coins, 51500);
  // Advancements capped at 200 (or delta +100 from 22 -> 122)
  assert.equal(d.entry.stats.advancements, 122);
});

// =============================================================================
// Suite 5: Client SDK (MC.Platform) — Online & Offline Fallback + Bundle Check
// =============================================================================

suite('Client SDK src/online_platform.js (Online Wired, Offline Fallback, Bundle Guardrails)');

await test('src/online_platform.js passes build.mjs static guardrails (no external URLs, </script>, or <link>)', async () => {
  const srcText = fs.readFileSync(path.join(SRC, 'online_platform.js'), 'utf8');
  assert.equal(/https?:\/\//i.test(srcText), false, 'Must not contain external http(s):// URLs');
  assert.equal(/<\/script/i.test(srcText), false, 'Must not contain closing script tags');
  assert.equal(/<link\b/i.test(srcText), false, 'Must not contain <link> tags');
});

await test('MC.Platform works end-to-end against backend functions via fetch', async () => {
  const { MC } = loadClientSandbox(makeRouterFetch(db));
  const P = MC.Platform;

  const initRes = await P.init();
  assert.equal(initRes.ok, true);
  assert.equal(initRes.online, true);
  assert.equal(initRes.authenticated, false);

  const reg = await P.register('Charlie_SDK', 'CharliePass99', { coins: 150, xp: 300 });
  assert.equal(reg.ok, true);
  assert.equal(reg.online, true);
  assert.equal(P.getUser().username, 'Charlie_SDK');

  const synced = await P.syncProfile({ bio: 'SDK verified', currentRoom: 'ABCD', coins: 350 });
  assert.equal(synced.ok, true);
  assert.equal(synced.user.bio, 'SDK verified');

  const added = await P.addFriendByCode(aliceUser.friendCode);
  assert.equal(added.ok, true);
  assert.equal(added.friend.username, 'Alice_Voxel');

  const gal = await P.listGallery({ kind: 'blueprint' });
  assert.equal(gal.ok, true);
  assert.equal(gal.items.length, 4);

  const liked = await P.likeGalleryItem(gal.items[0].id);
  assert.equal(liked.ok, true);
  assert.equal(liked.likes, gal.items[0].likes + 1);

  const lb = await P.getLeaderboard('blocksMined');
  assert.equal(lb.ok, true);
  assert.ok(lb.entries.length >= 3);

  await P.logout();
  assert.equal(P.getUser(), null);
});

await test('MC.Platform seamlessly falls back to localStorage when offline', async () => {
  const failingFetch = async () => { throw new Error('Network offline'); };
  const { MC } = loadClientSandbox(failingFetch);
  const P = MC.Platform;

  const initRes = await P.init();
  assert.equal(initRes.ok, true);
  assert.equal(initRes.online, false);

  const reg = await P.register('OfflineHero', 'secret123', { coins: 500 });
  assert.equal(reg.ok, true);
  assert.equal(reg.online, false);
  assert.equal(P.getUser().coins, 500);

  const gal = await P.listGallery();
  assert.equal(gal.ok, true);
  assert.equal(gal.online, false);
  assert.equal(gal.items.length, 8);

  const sub = await P.submitStats({ blocksMined: 777, coins: 500, minigameWins: 3 });
  assert.equal(sub.ok, true);
  const lb = await P.getLeaderboard('blocksMined');
  assert.equal(lb.entries[0].username, 'OfflineHero');
  assert.equal(lb.entries[0].score, 777);
});

// =============================================================================
// Suite 6: Multiplayer Mini-Games Engine (Spleef, Build Battle, Skywars)
// =============================================================================

suite('Multiplayer Mini-Games Engine (MC.Platform.MiniGames)');

const { MC: gameMC } = loadClientSandbox(async () => { throw new Error('offline'); });
const MG = gameMC.Platform.MiniGames;
const B = gameMC.BLOCKS;
const I = gameMC.ITEMS;
const plain = (v) => JSON.parse(JSON.stringify(v));

await test('All 4 gallery seeded blueprints pass MC.Blueprints.validate() and paste cleanly', async () => {
  const res = await galleryFn.GET(makeReq('/api/gallery?kind=blueprint'), ctx);
  const d = await res.json();
  assert.equal(d.items.length, 4);
  const world = makeFlatWorld(gameMC, 40, 2);
  for (const item of d.items) {
    const valid = gameMC.Blueprints.validate(item.payload);
    assert.ok(valid.blocks.length > 10, `${item.title} should have >10 blocks`);
    const pasteRes = gameMC.Blueprints.paste(world, valid, 0, 41, 0, 0);
    assert.ok(pasteRes.placedCount > 10, `${item.title} should paste cleanly`);
  }
});

await test('getModes() returns survival, creative, spleef, build_battle, and skywars', async () => {
  const modes = MG.getModes();
  const ids = plain(modes.map((m) => m.id));
  assert.deepEqual(ids, ['survival', 'creative', 'spleef', 'build_battle', 'skywars']);
  assert.equal(MG.BUILD_THEMES.length, 20);
});

await test('buildSpleefArena builds 3-layer 21x21 Snow arena with Lantern rim over Lava, equips Diamond Shovel & awards +200 VC', async () => {
  const world = makeFlatWorld(gameMC, 30, 3);
  const invA = new gameMC.Inventory();
  const invB = new gameMC.Inventory();
  const awards = [];

  const match = MG.buildSpleefArena(world, 0, 50, 0, {
    players: [
      { id: 'pA', name: 'Alice', inventory: invA },
      { id: 'pB', name: 'Bob', inventory: invB }
    ],
    onAwardCoins: (pid, amount) => awards.push({ pid, amount })
  });

  assert.equal(match.arenaSize, 21);
  assert.equal(match.layers.length, 3);
  assert.equal(match.rewardCoins, 200);

  // Verify 3 snow layers cover 21x21 (-10..+10)
  for (const ly of match.layers) {
    assert.equal(world.getBlock(0, ly, 0), B.SNOW);
    assert.equal(world.getBlock(-10, ly, -10), B.SNOW);
    assert.equal(world.getBlock(10, ly, 10), B.SNOW);
    assert.equal(world.getBlock(0, ly + 1, 0), B.AIR);
    // Glowing Lantern rim above outer edge
    assert.equal(world.getBlock(-11, ly + 1, -11), B.LANTERN);
  }

  // Verify lava pit inside obsidian basin
  assert.equal(world.getBlock(0, match.lavaY, 0), B.LAVA);
  assert.equal(world.getBlock(0, match.origin.y, 0), B.OBSIDIAN);

  // Verify Diamond Shovel equipped in slot 0
  assert.equal(invA.getSlot(0).id, I.DIAMOND_SHOVEL);
  assert.equal(invB.getSlot(0).id, I.DIAMOND_SHOVEL);

  // Simulate Bob falling into lava -> Alice wins +200 VC
  const out = plain(match.checkEliminations([
    { id: 'pA', y: match.layers[2] + 1 },
    { id: 'pB', y: match.lavaY + 0.5 }
  ]));
  assert.deepEqual(out, ['pB']);
  const status = match.getStatus();
  assert.equal(status.state, 'finished');
  assert.equal(status.winner.id, 'pA');
  assert.equal(status.winner.rewardCoins, 200);
  assert.deepEqual(awards, [{ pid: 'pA', amount: 200 }]);
});

await test('startBuildBattle creates 15x15 walled plots, picks theme, runs 180s timer, validates 1-5 star voting & awards VC', async () => {
  const world = makeFlatWorld(gameMC, 30, 4);
  const awards = [];
  const match = MG.startBuildBattle(world, 0, 50, 0, [
    { id: 'p1', name: 'Alice' },
    { id: 'p2', name: 'Bob' },
    { id: 'p3', name: 'Charlie' }
  ], {
    seed: 2,
    onAwardCoins: (pid, amount) => awards.push({ pid, amount })
  });

  assert.equal(match.plots.length, 3);
  assert.equal(match.plotSize, 15);
  assert.equal(match.durationSec, 180);
  assert.ok(MG.BUILD_THEMES.includes(match.theme));

  // Verify Plot #1 interior 15x15 floor (0..14), outer stone brick wall (-1 & 15), and corner lantern
  const p1 = match.plots[0];
  assert.equal(world.getBlock(p1.origin.x, 50, p1.origin.z), B.CONCRETE_WHITE);
  assert.equal(world.getBlock(p1.origin.x + 14, 50, p1.origin.z + 14), B.CONCRETE_WHITE);
  assert.equal(world.getBlock(p1.origin.x - 1, 52, p1.origin.z - 1), B.STONE_BRICKS);
  assert.equal(world.getBlock(p1.origin.x - 1, 55, p1.origin.z - 1), B.LANTERN);

  // Verify plot sign entity exists with plot number
  const signEntity = world.getBlockEntity(p1.origin.x + 5, 51, p1.origin.z + 16);
  assert.ok(signEntity && signEntity.type === 'sign');
  assert.equal(signEntity.lines[0], 'PLOT #1');

  // Tick 180s timer -> transitions to voting
  assert.equal(match.getStatus().phase, 'building');
  match.tick(100);
  assert.equal(match.getStatus().phase, 'building');
  assert.equal(match.getStatus().timeRemaining, 80);
  match.tick(85);
  assert.equal(match.getStatus().phase, 'voting');

  // Self-voting rejected
  const selfVote = match.castVote('p1', 'p1', 5);
  assert.equal(selfVote.ok, false);

  // Cast 1-5 star votes
  assert.equal(match.castVote('p1', 'p2', 5).ok, true);
  assert.equal(match.castVote('p3', 'p2', 4).ok, true);
  assert.equal(match.castVote('p2', 'p1', 3).ok, true);
  assert.equal(match.castVote('p1', 'p3', 2).ok, true);

  const fin = match.finishVoting();
  assert.equal(fin.ok, true);
  assert.equal(fin.winner.playerId, 'p2');
  assert.equal(fin.winner.totalStars, 9);
  assert.equal(fin.winner.rewardCoins, 250);
  assert.equal(awards[0].pid, 'p2');
  assert.equal(awards[0].amount, 250);
});

await test('buildSkywarsArena builds floating spawn islands, rich central Diamond island, starter chests & awards +300 VC', async () => {
  const world = makeFlatWorld(gameMC, 20, 4);
  const awards = [];
  const match = MG.buildSkywarsArena(world, 0, 74, 0, 4, {
    players: [
      { id: 's1', name: 'Warrior1' },
      { id: 's2', name: 'Warrior2' },
      { id: 's3', name: 'Warrior3' },
      { id: 's4', name: 'Warrior4' }
    ],
    onAwardCoins: (pid, amount) => awards.push({ pid, amount })
  });

  assert.equal(match.islands.length, 4);
  assert.equal(match.chests.length, 8); // 4 center + 4 starter

  // Center Diamond island checks
  assert.equal(world.getBlock(0, 74, 0), B.DIAMOND_BLOCK);
  assert.equal(world.getBlock(0, 75, 0), B.ENCHANTING_TABLE);
  assert.equal(world.getBlock(3, 75, 0), B.CHEST);
  const centerChest = world.getBlockEntity(3, 75, 0);
  assert.ok(centerChest && Array.isArray(centerChest.slots));
  assert.equal(centerChest.slots[0].id, I.DIAMOND_SWORD);

  // Starter island checks
  const isl0 = match.islands[0];
  assert.equal(world.getBlock(isl0.center.x, isl0.center.y, isl0.center.z), B.GRASS);
  assert.equal(world.getBlock(isl0.chestPos.x, isl0.chestPos.y, isl0.chestPos.z), B.CHEST);
  const starterChest = world.getBlockEntity(isl0.chestPos.x, isl0.chestPos.y, isl0.chestPos.z);
  assert.ok(starterChest && starterChest.slots[0].id === I.IRON_SWORD);

  // Simulate eliminations & void drop
  match.recordElimination('s2', 's1');
  match.recordElimination('s3', 's1');
  const voidOut = plain(match.checkVoidEliminations([
    { id: 's1', y: 76 },
    { id: 's4', y: match.voidY - 1, lastDamagerId: 's1' }
  ]));
  assert.deepEqual(voidOut, ['s4']);

  const st = match.getStatus();
  assert.equal(st.state, 'finished');
  assert.equal(st.winner.id, 's1');
  assert.equal(st.winner.kills, 3);
  assert.equal(st.winner.rewardCoins, 300);
  assert.deepEqual(awards, [{ pid: 's1', amount: 300 }]);
});

await test('mountHub renders tabbed modal and supports open/setTab/close/destroy with mock DOM', async () => {
  const elementsById = new Map();
  function makeEl(tag) {
    const classes = new Set();
    const el = {
      tagName: tag.toUpperCase(),
      id: '',
      className: '',
      textContent: '',
      innerHTML: '',
      children: [],
      parentNode: null,
      attrs: {},
      listeners: {},
      classList: {
        add(c) { classes.add(c); },
        remove(c) { classes.delete(c); },
        contains(c) { return classes.has(c); }
      },
      setAttribute(k, v) { this.attrs[k] = String(v); },
      appendChild(child) {
        child.parentNode = this;
        this.children.push(child);
        if (child.id) elementsById.set(child.id, child);
        return child;
      },
      removeChild(child) {
        this.children = this.children.filter((c) => c !== child);
        child.parentNode = null;
      },
      addEventListener(evt, fn) { this.listeners[evt] = fn; },
      querySelector() { return null; }
    };
    return el;
  }
  const head = makeEl('head');
  const body = makeEl('body');
  const doc = {
    head,
    body,
    documentElement: head,
    createElement: makeEl,
    getElementById(id) { return elementsById.get(id) || null; }
  };
  body.ownerDocument = doc;

  const hub = gameMC.Platform.mountHub(body, {});
  assert.ok(hub.getElement(), 'mountHub returns root element');
  hub.open('play');
  assert.equal(hub.getElement().classList.contains('open'), true);
  assert.ok(hub.getElement().innerHTML.includes('Play Online'));
  assert.ok(hub.getElement().innerHTML.includes('Spleef Arena'));
  await hub.setTab('gallery');
  assert.ok(hub.getElement().innerHTML.includes('Diamond Paladin'));
  await hub.setTab('leaderboard');
  assert.ok(hub.getElement().innerHTML.includes('Blocks Mined'));
  hub.close();
  assert.equal(hub.getElement().classList.contains('open'), false);
  hub.destroy();
  assert.equal(body.children.length, 0);
});

// =============================================================================
// Summary
// =============================================================================

const passed = results.filter((r) => r.ok).length;
const failed = results.filter((r) => !r.ok).length;
process.stdout.write(`\n========================================\n`);
process.stdout.write(`OpenVoxel v4 Platform Tests: ${passed}/${results.length} passed, ${failed} failed\n`);
process.stdout.write(`========================================\n`);

if (failed > 0) {
  process.exit(1);
}
