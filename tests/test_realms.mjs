#!/usr/bin/env node
/**
 * OpenVoxel — Shared Persistent Realms with Automatic Host-Handoff Test Suite
 *
 * Tests:
 *  - functions/api/realms.js       (auth, create, 5-realm quota, invite join, member cap, blocklist, public visibility, no secret leaks)
 *  - functions/api/realms/[id].js  (GET with stale lease expiry, claim_host atomic CAS, heartbeat, release_host, append_deltas, visitor RO,
 *                                   checkpoint + delta pruning, env.STORAGE upload/get/delete + MySQL base_blob fallback, owner-only mgmt & delete)
 *  - Security                      (strict CORS allowlist, Origin & Sec-Fetch-Site CSRF rejection, security headers, prototype pollution, 500 hygiene)
 *  - src/realms.js                 (MC.Realms API client, XSS escaping in modal templates, delta coalescing & batching, live guest->host auto-handoff)
 *
 * Usage: node tests/test_realms.mjs
 */

import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';

import * as authFn from '../functions/api/auth.js';
import * as realmsFn from '../functions/api/realms.js';
import * as realmByIdFn from '../functions/api/realms/[id].js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT = path.resolve(__dirname, '..');
const SRC = path.join(ROOT, 'src');

// =============================================================================
// In-Memory MySQL-Compatible DB Mock (env.DB)
// Strictly rejects SQLite-only syntax (AUTOINCREMENT, INSERT OR REPLACE, strftime)
// Supports BIGINT AUTO_INCREMENT PRIMARY KEY, COUNT(*), MAX(col), ORDER BY, LIMIT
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

    // CREATE TABLE IF NOT EXISTS
    const createMatch = sql.match(/^CREATE TABLE IF NOT EXISTS\s+([A-Za-z0-9_]+)\s*\((.+)\)$/i);
    if (createMatch) {
      const tblName = createMatch[1];
      if (!tables.has(tblName)) {
        const body = createMatch[2];
        const defs = splitTopLevel(body, ',');
        const pkCols = [];
        const defaults = {};
        let autoIncCol = null;
        for (const d of defs) {
          const pkMatch = d.match(/^PRIMARY KEY\s*\(([^)]+)\)/i);
          if (pkMatch) {
            pkCols.push(...pkMatch[1].split(',').map((c) => c.trim()));
            continue;
          }
          if (/^(UNIQUE|INDEX|KEY)\b/i.test(d)) continue;
          const colMatch = d.match(/^([A-Za-z0-9_]+)\s+(.+)$/);
          if (colMatch) {
            const colName = colMatch[1];
            const colRest = colMatch[2];
            if (/\bAUTO_INCREMENT\b/i.test(colRest)) {
              autoIncCol = colName;
              if (/\bPRIMARY KEY\b/i.test(colRest) && !pkCols.includes(colName)) {
                pkCols.push(colName);
              }
            }
            const defMatch = colRest.match(/\bDEFAULT\s+('([^']*)'|-?\d+(?:\.\d+)?|NULL)/i);
            if (defMatch) {
              if (defMatch[2] !== undefined) defaults[colName] = defMatch[2];
              else if (/^NULL$/i.test(defMatch[1])) defaults[colName] = null;
              else defaults[colName] = Number(defMatch[1]);
            }
          }
        }
        tables.set(tblName, {
          name: tblName,
          pkCols,
          defaults,
          autoIncCol,
          nextAutoInc: 1,
          rows: []
        });
      }
      return { results: [], meta: { changes: 0 } };
    }

    // INSERT INTO
    const insertMatch = sql.match(/^INSERT INTO\s+([A-Za-z0-9_]+)\s*\(([^)]+)\)\s*VALUES\s*\((.+)\)(?:\s+ON DUPLICATE KEY UPDATE\s+(.+))?$/i);
    if (insertMatch) {
      const tbl = tables.get(insertMatch[1]);
      if (!tbl) throw new Error(`Table does not exist: ${insertMatch[1]}`);
      const cols = insertMatch[2].split(',').map((c) => c.trim());
      const valsRaw = splitTopLevel(insertMatch[3], ',');
      const row = { ...tbl.defaults };
      for (let i = 0; i < cols.length; i++) {
        row[cols[i]] = parseLiteral(valsRaw[i], params, cursor);
      }
      let lastRowId = 0;
      if (tbl.autoIncCol && (row[tbl.autoIncCol] === undefined || row[tbl.autoIncCol] === null)) {
        row[tbl.autoIncCol] = tbl.nextAutoInc++;
        lastRowId = row[tbl.autoIncCol];
      }
      const dupClause = insertMatch[4];
      const matchExisting = tbl.pkCols.length > 0
        ? tbl.rows.find((r) => tbl.pkCols.every((pk) => r[pk] === row[pk]))
        : null;

      if (matchExisting) {
        if (!dupClause) {
          throw new Error(`Duplicate primary key in ${tbl.name}`);
        }
        const assignments = splitTopLevel(dupClause, ',');
        for (const a of assignments) {
          const m = a.match(/^([A-Za-z0-9_]+)\s*=\s*(.+)$/);
          if (!m) continue;
          const col = m[1].trim();
          const rhs = m[2].trim();
          const valFn = rhs.match(/^VALUES\s*\(([A-Za-z0-9_]+)\)$/i);
          if (valFn) {
            matchExisting[col] = row[valFn[1]];
          } else {
            matchExisting[col] = parseLiteral(rhs, params, cursor);
          }
        }
      } else {
        tbl.rows.push(row);
      }
      return { results: [], meta: { changes: 1, last_row_id: lastRowId } };
    }

    // UPDATE
    const updateMatch = sql.match(/^UPDATE\s+([A-Za-z0-9_]+)\s+SET\s+(.+?)(?:\s+WHERE\s+(.+))?$/i);
    if (updateMatch) {
      const tbl = tables.get(updateMatch[1]);
      if (!tbl) throw new Error(`Table does not exist: ${updateMatch[1]}`);
      const setParts = splitTopLevel(updateMatch[2], ',');
      const setOps = setParts.map((part) => {
        const m = part.match(/^([A-Za-z0-9_]+)\s*=\s*(.+)$/);
        if (!m) throw new Error(`Unsupported SET expression: ${part}`);
        const col = m[1].trim();
        const rhs = m[2].trim();
        const inc = rhs.match(/^([A-Za-z0-9_]+)\s*\+\s*(\d+)$/);
        if (inc && inc[1] === col) {
          const delta = Number(inc[2]);
          return (row) => { row[col] = (Number(row[col]) || 0) + delta; };
        }
        const val = parseLiteral(rhs, params, cursor);
        return (row) => { row[col] = val; };
      });
      const pred = makeWherePredicate(updateMatch[3], params, cursor);
      let changes = 0;
      for (const row of tbl.rows) {
        if (pred(row)) {
          for (const op of setOps) op(row);
          changes++;
        }
      }
      return { results: [], meta: { changes } };
    }

    // DELETE
    const deleteMatch = sql.match(/^DELETE FROM\s+([A-Za-z0-9_]+)(?:\s+WHERE\s+(.+))?$/i);
    if (deleteMatch) {
      const tbl = tables.get(deleteMatch[1]);
      if (!tbl) throw new Error(`Table does not exist: ${deleteMatch[1]}`);
      const pred = makeWherePredicate(deleteMatch[2], params, cursor);
      const before = tbl.rows.length;
      tbl.rows = tbl.rows.filter((r) => !pred(r));
      return { results: [], meta: { changes: before - tbl.rows.length } };
    }

    // SELECT
    const selectMatch = sql.match(
      /^SELECT\s+(.+?)\s+FROM\s+([A-Za-z0-9_]+)(?:\s+WHERE\s+(.+?))?(?:\s+ORDER BY\s+(.+?))?(?:\s+LIMIT\s+(\d+|\?))?$/i
    );
    if (selectMatch) {
      const selectColsRaw = selectMatch[1].trim();
      const tbl = tables.get(selectMatch[2]);
      if (!tbl) throw new Error(`Table does not exist: ${selectMatch[2]}`);
      const pred = makeWherePredicate(selectMatch[3], params, cursor);
      let matched = tbl.rows.filter(pred);

      // Aggregates: COUNT(*) / MAX(col)
      const cntMatch = selectColsRaw.match(/^COUNT\(\*\)(?:\s+AS\s+([A-Za-z0-9_]+))?$/i);
      if (cntMatch) {
        const alias = cntMatch[1] || 'COUNT(*)';
        return { results: [{ [alias]: matched.length }], meta: { changes: 0 } };
      }

      const maxMatch = selectColsRaw.match(/^MAX\(([A-Za-z0-9_]+)\)(?:\s+AS\s+([A-Za-z0-9_]+))?$/i);
      if (maxMatch) {
        const col = maxMatch[1];
        const alias = maxMatch[2] || `MAX(${col})`;
        let maxVal = null;
        for (const r of matched) {
          const v = Number(r[col]);
          if (Number.isFinite(v) && (maxVal === null || v > maxVal)) maxVal = v;
        }
        return { results: [{ [alias]: maxVal }], meta: { changes: 0 } };
      }

      if (selectMatch[4]) {
        const orderParts = splitTopLevel(selectMatch[4], ',').map((p) => {
          const m = p.match(/^([A-Za-z0-9_.]+)(?:\s+(ASC|DESC))?$/i);
          return { col: m[1].trim(), desc: m[2] && m[2].toUpperCase() === 'DESC' };
        });
        matched = matched.slice().sort((a, b) => {
          for (const o of orderParts) {
            const va = resolveCol(a, o.col);
            const vb = resolveCol(b, o.col);
            if (va === vb) continue;
            if (typeof va === 'number' && typeof vb === 'number') {
              return o.desc ? vb - va : va - vb;
            }
            const sa = String(va ?? '');
            const sb = String(vb ?? '');
            return o.desc ? (sb < sa ? -1 : 1) : (sa < sb ? -1 : 1);
          }
          return 0;
        });
      }

      if (selectMatch[5]) {
        const lim = selectMatch[5] === '?' ? Number(params[cursor.idx++]) : Number(selectMatch[5]);
        matched = matched.slice(0, lim);
      }

      const colSpecs = selectColsRaw === '*'
        ? null
        : splitTopLevel(selectColsRaw, ',').map((c) => {
            const asM = c.match(/^([A-Za-z0-9_.]+)\s+AS\s+([A-Za-z0-9_]+)$/i);
            return asM ? { src: asM[1].trim(), dst: asM[2].trim() } : { src: c.trim(), dst: c.trim() };
          });

      const results = matched.map((r) => {
        if (!colSpecs) return { ...r };
        const out = {};
        for (const cs of colSpecs) {
          out[cs.dst] = resolveCol(r, cs.src);
        }
        return out;
      });
      return { results, meta: { changes: 0 } };
    }

    throw new Error(`Unsupported SQL in mock MySQL DB: ${sql}`);
  }

  return {
    _tables: tables,
    prepare(sql) {
      let boundParams = [];
      return {
        bind(...args) {
          boundParams = args;
          return this;
        },
        async run() {
          return execute(sql, boundParams);
        },
        async all() {
          const res = execute(sql, boundParams);
          return { results: res.results };
        },
        async first() {
          const res = execute(sql, boundParams);
          return res.results.length > 0 ? res.results[0] : null;
        }
      };
    }
  };
}

// =============================================================================
// In-Memory Spacefast env.STORAGE Mock (upload / get / delete)
// =============================================================================

function createMockStorage() {
  const objects = new Map();
  let seq = 1;
  const stats = { uploads: 0, gets: 0, deletes: 0, lastUploadOpts: null };

  return {
    _objects: objects,
    _stats: stats,
    async upload(blob, opts = {}) {
      stats.uploads++;
      stats.lastUploadOpts = opts;
      let text;
      if (typeof blob === 'string') {
        text = blob;
      } else if (blob && typeof blob.text === 'function') {
        text = await blob.text();
      } else {
        text = String(blob);
      }
      const id = `stg_realm_${seq++}`;
      objects.set(id, { text, public: Boolean(opts.public) });
      return { id };
    },
    async get(id) {
      stats.gets++;
      const item = objects.get(id);
      if (!item) return null;
      return new Blob([item.text], { type: 'application/json' });
    },
    async delete(id) {
      stats.deletes++;
      return objects.delete(id);
    }
  };
}

// =============================================================================
// HTTP Helpers & Account Registration Helper
// =============================================================================

const BASE_ORIGIN = 'https://openvoxel.space.fast';

function makeReq(urlPath, { method = 'GET', token = null, leaseToken = null, body = undefined, headers = {} } = {}) {
  const h = new Headers({
    Origin: BASE_ORIGIN,
    ...headers
  });
  if (token) h.set('Authorization', `Bearer ${token}`);
  if (leaseToken) h.set('X-Realm-Lease-Token', leaseToken);
  if (body !== undefined && !h.has('Content-Type')) {
    h.set('Content-Type', 'application/json');
  }
  const init = { method, headers: h };
  if (body !== undefined) {
    init.body = typeof body === 'string' ? body : JSON.stringify(body);
  }
  return new Request(`${BASE_ORIGIN}${urlPath}`, init);
}

async function readJson(resp) {
  const text = await resp.text();
  return text ? JSON.parse(text) : null;
}

async function registerUser(db, username, password = 'StrongPassword123!') {
  if (typeof authFn.resetAuthRateLimits === 'function') {
    authFn.resetAuthRateLimits();
  }
  const req = makeReq('/api/auth', {
    method: 'POST',
    body: { action: 'register', username, password }
  });
  const resp = await authFn.POST(req, { env: { DB: db } });
  const data = await readJson(resp);
  assert.equal(resp.status, 201, `register ${username} failed: ${JSON.stringify(data)}`);
  return { user: data.user, token: data.token };
}

function loadClientRealmsVM(customGlobals = {}) {
  const code = fs.readFileSync(path.join(SRC, 'realms.js'), 'utf8');
  const windowObj = {
    MC: {},
    addEventListener: () => {},
    removeEventListener: () => {},
    ...customGlobals
  };
  const sandbox = {
    window: windowObj,
    globalThis: windowObj,
    MC: windowObj.MC,
    console,
    Date,
    Math,
    JSON,
    Promise,
    Number,
    String,
    Array,
    Object,
    Boolean,
    Error,
    RegExp,
    encodeURIComponent,
    setTimeout,
    clearTimeout,
    setInterval,
    clearInterval,
    fetch: customGlobals.fetch
  };
  vm.createContext(sandbox);
  vm.runInContext(code, sandbox, { filename: 'src/realms.js' });
  return windowObj.MC.Realms;
}

// =============================================================================
// Test Runner
// =============================================================================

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
    console.error(err && err.stack ? err.stack : err);
  }
}

console.log('OpenVoxel Realms Test Suite');
console.log('============================================================');

// -----------------------------------------------------------------------------
// 1. Creation, Auth, 5-Realm Quota, Public Listing & Secret Isolation
// -----------------------------------------------------------------------------

await test('Realm creation requires auth, generates high-entropy invite code, enforces 5-realm quota', async () => {
  const db = createMockMySqlDB();
  const storage = createMockStorage();
  const ctx = { env: { DB: db, STORAGE: storage } };

  // Unauthenticated POST rejected
  const unauthResp = await realmsFn.POST(
    makeReq('/api/realms', { method: 'POST', body: { name: 'NoAuth Realm' } }),
    ctx
  );
  assert.equal(unauthResp.status, 401);

  const alice = await registerUser(db, 'AliceRealm');
  const bob = await registerUser(db, 'BobRealm');

  // Create 5 Realms (1 public, 4 private)
  const createdIds = [];
  for (let i = 1; i <= 5; i++) {
    const resp = await realmsFn.POST(
      makeReq('/api/realms', {
        method: 'POST',
        token: alice.token,
        body: {
          name: `Realm #${i}`,
          seed: 1000 + i,
          mode: i === 1 ? 'creative' : 'survival',
          visibility: i === 1 ? 'public' : 'private',
          maxPlayers: 8,
          snapshot: { seed: 1000 + i, blocks: [[1, 64, 1, 2]] }
        }
      }),
      ctx
    );
    const data = await readJson(resp);
    assert.equal(resp.status, 201, `Realm #${i} create failed: ${JSON.stringify(data)}`);
    assert.equal(data.ok, true);
    assert.match(data.realm.inviteCode, /^[A-Z0-9]{4}-[A-Z0-9]{4}-[A-Z0-9]{4}$/);
    assert.equal(data.realm.myRole, 'owner');
    assert.equal(data.storageBacked, true);
    assert.equal(data.realm.host_lease_token_hash, undefined);
    createdIds.push(data.realm.id);
  }

  // 6th Realm rejected with 403 QUOTA_EXCEEDED
  const sixthResp = await realmsFn.POST(
    makeReq('/api/realms', {
      method: 'POST',
      token: alice.token,
      body: { name: 'Too Many Realms' }
    }),
    ctx
  );
  const sixthData = await readJson(sixthResp);
  assert.equal(sixthResp.status, 403);
  assert.equal(sixthData.code, 'QUOTA_EXCEEDED');

  // Bob lists realms: sees public Realm #1, does NOT see private realms, inviteCode, or host_lease_token_hash
  const bobListResp = await realmsFn.GET(
    makeReq('/api/realms', { method: 'GET', token: bob.token }),
    ctx
  );
  const bobList = await readJson(bobListResp);
  assert.equal(bobListResp.status, 200);
  assert.equal(bobList.myRealms.length, 0);
  assert.equal(bobList.publicRealms.length, 1);
  assert.equal(bobList.publicRealms[0].id, createdIds[0]);
  assert.equal(bobList.publicRealms[0].inviteCode, undefined);
  assert.equal(bobList.publicRealms[0].host_lease_token_hash, undefined);

  // Unauthenticated GET also sees public Realms without inviteCode
  const anonListResp = await realmsFn.GET(makeReq('/api/realms', { method: 'GET' }), ctx);
  const anonList = await readJson(anonListResp);
  assert.equal(anonListResp.status, 200);
  assert.equal(anonList.publicRealms.length, 1);
  assert.equal(anonList.publicRealms[0].inviteCode, undefined);
});

// -----------------------------------------------------------------------------
// 2. Invite Join, Member Cap & Blocklist Enforcement
// -----------------------------------------------------------------------------

await test('Invite join supports formatted/unformatted code, respects member cap and blocklist', async () => {
  const db = createMockMySqlDB();
  const ctx = { env: { DB: db } };

  const owner = await registerUser(db, 'OwnerCap');
  const bob = await registerUser(db, 'MemberBob');
  const charlie = await registerUser(db, 'BlockedChar');
  const dave = await registerUser(db, 'ExtraDave');

  // Create private realm with maxPlayers = 2 (owner + 1 member)
  const createResp = await realmsFn.POST(
    makeReq('/api/realms', {
      method: 'POST',
      token: owner.token,
      body: { name: 'Tiny Squad', visibility: 'private', maxPlayers: 2 }
    }),
    ctx
  );
  const { realm } = await readJson(createResp);

  // Owner blocks Charlie in ov_blocked_users
  await db.prepare(
    'INSERT INTO ov_blocked_users (user_id, blocked_user_id, blocked_username, created_at) VALUES (?, ?, ?, ?)'
  ).bind(owner.user.id, charlie.user.id, charlie.user.username, Date.now()).run();

  // Blocked user cannot join even with valid invite code
  const blockedResp = await realmsFn.POST(
    makeReq('/api/realms', {
      method: 'POST',
      token: charlie.token,
      body: { action: 'join_code', inviteCode: realm.inviteCode }
    }),
    ctx
  );
  const blockedData = await readJson(blockedResp);
  assert.equal(blockedResp.status, 403);
  assert.equal(blockedData.code, 'BLOCKED');

  // Invalid invite code returns 404
  const badCodeResp = await realmsFn.POST(
    makeReq('/api/realms', {
      method: 'POST',
      token: bob.token,
      body: { action: 'join_code', inviteCode: 'AAAA-BBBB-CCCC' }
    }),
    ctx
  );
  assert.equal(badCodeResp.status, 404);

  // Bob joins with lowercase hyphen-stripped code
  const joinResp = await realmsFn.POST(
    makeReq('/api/realms', {
      method: 'POST',
      token: bob.token,
      body: { action: 'join_code', inviteCode: realm.inviteCode.replace(/-/g, '').toLowerCase() }
    }),
    ctx
  );
  const joinData = await readJson(joinResp);
  assert.equal(joinResp.status, 200);
  assert.equal(joinData.joined, true);
  assert.equal(joinData.realm.myRole, 'member');
  assert.equal(joinData.realm.inviteCode, realm.inviteCode);

  // Dave rejected by member cap (409 REALM_FULL)
  const fullResp = await realmsFn.POST(
    makeReq('/api/realms', {
      method: 'POST',
      token: dave.token,
      body: { action: 'join_code', inviteCode: realm.inviteCode }
    }),
    ctx
  );
  const fullData = await readJson(fullResp);
  assert.equal(fullResp.status, 409);
  assert.equal(fullData.code, 'REALM_FULL');
});

// -----------------------------------------------------------------------------
// 3. Visitor Read-Only & Owner-Only Role / Delete / Invite Rotation Checks
// -----------------------------------------------------------------------------

await test('Visitors are read-only; member management and deletion are strictly owner-only', async () => {
  const db = createMockMySqlDB();
  const ctx = { env: { DB: db } };

  const owner = await registerUser(db, 'KingOwner');
  const member = await registerUser(db, 'BuilderMem');
  const visitor = await registerUser(db, 'TouristVis');

  const { realm } = await readJson(await realmsFn.POST(
    makeReq('/api/realms', {
      method: 'POST',
      token: owner.token,
      body: { name: 'Castle Realm', visibility: 'private', maxPlayers: 8 }
    }),
    ctx
  ));

  // Owner invites BuilderMem as member and TouristVis as visitor
  const inv1 = await realmByIdFn.POST(
    makeReq(`/api/realms/${realm.id}`, {
      method: 'POST',
      token: owner.token,
      body: { action: 'invite_member', username: 'BuilderMem', role: 'member' }
    }),
    ctx
  );
  assert.equal(inv1.status, 200);

  const inv2 = await realmByIdFn.POST(
    makeReq(`/api/realms/${realm.id}`, {
      method: 'POST',
      token: owner.token,
      body: { action: 'invite_member', username: 'TouristVis', role: 'visitor' }
    }),
    ctx
  );
  assert.equal(inv2.status, 200);

  // Visitor CAN read Realm, but does NOT receive inviteCode
  const visGet = await readJson(await realmByIdFn.GET(
    makeReq(`/api/realms/${realm.id}`, { method: 'GET', token: visitor.token }),
    ctx
  ));
  assert.equal(visGet.ok, true);
  assert.equal(visGet.myRole, 'visitor');
  assert.equal(visGet.realm.inviteCode, undefined);

  // Visitor CANNOT append_deltas (403 READ_ONLY_VISITOR)
  const visDelta = await realmByIdFn.POST(
    makeReq(`/api/realms/${realm.id}`, {
      method: 'POST',
      token: visitor.token,
      body: { action: 'append_deltas', ops: [{ type: 'block', dim: 'overworld', x: 1, y: 64, z: 2, id: 4 }] }
    }),
    ctx
  );
  assert.equal(visDelta.status, 403);
  assert.equal((await readJson(visDelta)).code, 'READ_ONLY_VISITOR');

  // Visitor CANNOT claim_host (403)
  const visHost = await realmByIdFn.POST(
    makeReq(`/api/realms/${realm.id}`, {
      method: 'POST',
      token: visitor.token,
      body: { action: 'claim_host' }
    }),
    ctx
  );
  assert.equal(visHost.status, 403);

  // Non-owner member CANNOT set_role, rotate_invite, remove_member, or DELETE
  for (const body of [
    { action: 'set_role', userId: visitor.user.id, role: 'member' },
    { action: 'rotate_invite' },
    { action: 'remove_member', userId: visitor.user.id }
  ]) {
    const res = await realmByIdFn.POST(
      makeReq(`/api/realms/${realm.id}`, { method: 'POST', token: member.token, body }),
      ctx
    );
    assert.equal(res.status, 403);
  }
  const nonOwnerDel = await realmByIdFn.DELETE(
    makeReq(`/api/realms/${realm.id}`, { method: 'DELETE', token: member.token }),
    ctx
  );
  assert.equal(nonOwnerDel.status, 403);

  // Owner rotates invite code: old code stops working, new code works
  const rotRes = await readJson(await realmByIdFn.POST(
    makeReq(`/api/realms/${realm.id}`, {
      method: 'POST',
      token: owner.token,
      body: { action: 'rotate_invite' }
    }),
    ctx
  ));
  assert.equal(rotRes.ok, true);
  assert.notEqual(rotRes.inviteCode, realm.inviteCode);

  const oldCodeRes = await realmsFn.POST(
    makeReq('/api/realms', {
      method: 'POST',
      token: visitor.token,
      body: { action: 'join_code', inviteCode: realm.inviteCode }
    }),
    ctx
  );
  assert.equal(oldCodeRes.status, 404);

  // Owner demotes member -> visitor and removes visitor
  const setRoleRes = await realmByIdFn.POST(
    makeReq(`/api/realms/${realm.id}`, {
      method: 'POST',
      token: owner.token,
      body: { action: 'set_role', userId: member.user.id, role: 'visitor' }
    }),
    ctx
  );
  assert.equal(setRoleRes.status, 200);

  const remRes = await realmByIdFn.POST(
    makeReq(`/api/realms/${realm.id}`, {
      method: 'POST',
      token: owner.token,
      body: { action: 'remove_member', userId: visitor.user.id }
    }),
    ctx
  );
  assert.equal(remRes.status, 200);
});

// -----------------------------------------------------------------------------
// 4. Host Lease Election, Secret Token Verification, Release & Stale-Lease Handoff
// -----------------------------------------------------------------------------

await test('Host lease election, SHA-256 secret token auth, voluntary release, and >25s stale auto-handoff', async () => {
  const db = createMockMySqlDB();
  const ctx = { env: { DB: db } };

  const alice = await registerUser(db, 'HostAlice');
  const bob = await registerUser(db, 'GuestBob');

  const { realm } = await readJson(await realmsFn.POST(
    makeReq('/api/realms', {
      method: 'POST',
      token: alice.token,
      body: { name: 'Handoff World', visibility: 'private' }
    }),
    ctx
  ));
  await realmsFn.POST(
    makeReq('/api/realms', {
      method: 'POST',
      token: bob.token,
      body: { action: 'join_code', inviteCode: realm.inviteCode }
    }),
    ctx
  );

  // Alice claims host
  const claimA = await readJson(await realmByIdFn.POST(
    makeReq(`/api/realms/${realm.id}`, {
      method: 'POST',
      token: alice.token,
      body: { action: 'claim_host', roomCode: 'ABCD', playerCount: 1 }
    }),
    ctx
  ));
  assert.equal(claimA.ok, true);
  assert.equal(claimA.claimed, true);
  assert.match(claimA.hostLeaseToken, /^rl_[0-9a-f]{64}$/);
  assert.equal(claimA.host.hostId, alice.user.id);
  assert.equal(claimA.host.roomCode, 'ABCD');

  // Verify raw lease token is NOT stored in DB — only its SHA-256 hash
  const rawDbRow = db._tables.get('ov_realms').rows.find((r) => r.id === realm.id);
  assert.notEqual(rawDbRow.host_lease_token_hash, claimA.hostLeaseToken);
  assert.match(rawDbRow.host_lease_token_hash, /^[0-9a-f]{64}$/);

  // Bob cannot hijack active host lease (409 HOST_ACTIVE)
  const claimBBlocked = await realmByIdFn.POST(
    makeReq(`/api/realms/${realm.id}`, {
      method: 'POST',
      token: bob.token,
      body: { action: 'claim_host' }
    }),
    ctx
  );
  assert.equal(claimBBlocked.status, 409);
  assert.equal((await readJson(claimBBlocked)).code, 'HOST_ACTIVE');

  // Unauthorized heartbeat (wrong token & Bob's token) rejected with 403
  const badHb1 = await realmByIdFn.POST(
    makeReq(`/api/realms/${realm.id}`, {
      method: 'POST',
      token: alice.token,
      leaseToken: 'rl_' + '0'.repeat(64),
      body: { action: 'heartbeat', playerCount: 2 }
    }),
    ctx
  );
  assert.equal(badHb1.status, 403);

  const badHb2 = await realmByIdFn.POST(
    makeReq(`/api/realms/${realm.id}`, {
      method: 'POST',
      token: bob.token,
      leaseToken: claimA.hostLeaseToken,
      body: { action: 'heartbeat', playerCount: 2 }
    }),
    ctx
  );
  assert.equal(badHb2.status, 403);

  // Unauthorized checkpoint by Bob (non-owner without host lease) rejected with 403
  const badCkpt = await realmByIdFn.POST(
    makeReq(`/api/realms/${realm.id}`, {
      method: 'POST',
      token: bob.token,
      body: { action: 'checkpoint', snapshot: { v: 2 } }
    }),
    ctx
  );
  assert.equal(badCkpt.status, 403);

  // Alice sends valid heartbeat updating playerCount to 2
  const okHb = await readJson(await realmByIdFn.POST(
    makeReq(`/api/realms/${realm.id}`, {
      method: 'POST',
      token: alice.token,
      leaseToken: claimA.hostLeaseToken,
      body: { action: 'heartbeat', playerCount: 2 }
    }),
    ctx
  ));
  assert.equal(okHb.ok, true);
  assert.equal(okHb.host.playerCount, 2);

  // Simulate Alice crashing (heartbeat > 25s stale)
  rawDbRow.host_heartbeat_at = Date.now() - 30000;

  // GET automatically expires the stale lease
  const staleGet = await readJson(await realmByIdFn.GET(
    makeReq(`/api/realms/${realm.id}`, { method: 'GET', token: bob.token }),
    ctx
  ));
  assert.equal(staleGet.leaseExpired, true);
  assert.equal(staleGet.host.active, false);
  assert.equal(staleGet.host.hostId, '');

  // Bob now claims host cleanly (even if GET hadn't been called, direct claim also works)
  const claimB = await readJson(await realmByIdFn.POST(
    makeReq(`/api/realms/${realm.id}`, {
      method: 'POST',
      token: bob.token,
      body: { action: 'claim_host', roomCode: 'WXYZ', playerCount: 1 }
    }),
    ctx
  ));
  assert.equal(claimB.ok, true);
  assert.equal(claimB.claimed, true);
  assert.equal(claimB.host.hostId, bob.user.id);
  assert.equal(claimB.host.roomCode, 'WXYZ');

  // Alice's old lease token is rejected now
  const oldAliceHb = await realmByIdFn.POST(
    makeReq(`/api/realms/${realm.id}`, {
      method: 'POST',
      token: alice.token,
      leaseToken: claimA.hostLeaseToken,
      body: { action: 'heartbeat', playerCount: 1 }
    }),
    ctx
  );
  assert.equal(oldAliceHb.status, 403);

  // Bob voluntarily releases host while flushing final delta ops
  const relRes = await readJson(await realmByIdFn.POST(
    makeReq(`/api/realms/${realm.id}`, {
      method: 'POST',
      token: bob.token,
      leaseToken: claimB.hostLeaseToken,
      body: {
        action: 'release_host',
        deltas: [{ type: 'block', dim: 'overworld', x: 7, y: 65, z: -3, id: 12, meta: 0 }]
      }
    }),
    ctx
  ));
  assert.equal(relRes.ok, true);
  assert.equal(relRes.released, true);
  assert.equal(relRes.flushedCount, 1);
  assert.ok(relRes.flushedSeq > 0);

  // Confirm lease is now free and final delta persisted
  const afterRel = await readJson(await realmByIdFn.GET(
    makeReq(`/api/realms/${realm.id}?sinceSeq=0`, { method: 'GET', token: alice.token }),
    ctx
  ));
  assert.equal(afterRel.host.active, false);
  assert.equal(afterRel.deltas.length, 1);
  assert.equal(afterRel.deltas[0].ops[0].x, 7);
});

// -----------------------------------------------------------------------------
// 5. Delta Append, Ordering, sinceSeq Replay, Checkpoint & Storage/MySQL Fallback
// -----------------------------------------------------------------------------

await test('Delta ordering, sinceSeq replay, env.STORAGE upload/get/delete, and MySQL base_blob fallback', async () => {
  const db = createMockMySqlDB();
  const storage = createMockStorage();
  const ctxWithStorage = { env: { DB: db, STORAGE: storage } };
  const ctxFallback = { env: { DB: db } }; // No env.STORAGE

  const alice = await registerUser(db, 'StorageAlice');
  const bob = await registerUser(db, 'StorageBob');

  // A) With env.STORAGE
  const create1 = await readJson(await realmsFn.POST(
    makeReq('/api/realms', {
      method: 'POST',
      token: alice.token,
      body: {
        name: 'Storage Realm',
        snapshot: JSON.stringify({ version: 1, spawn: [0, 64, 0] }),
        encoding: 'json'
      }
    }),
    ctxWithStorage
  ));
  const realmId = create1.realm.id;
  assert.equal(create1.storageBacked, true);
  assert.equal(storage._stats.uploads, 1);
  assert.equal(storage._stats.lastUploadOpts.public, false);

  const dbRow1 = db._tables.get('ov_realms').rows.find((r) => r.id === realmId);
  assert.ok(dbRow1.base_storage_id.startsWith('stg_realm_'));
  assert.equal(dbRow1.base_blob, '');

  // Invite Bob as member
  await realmByIdFn.POST(
    makeReq(`/api/realms/${realmId}`, {
      method: 'POST',
      token: alice.token,
      body: { action: 'invite_member', username: 'StorageBob', role: 'member' }
    }),
    ctxWithStorage
  );

  // Append 3 delta batches from Alice & Bob
  const d1 = await readJson(await realmByIdFn.POST(
    makeReq(`/api/realms/${realmId}`, {
      method: 'POST',
      token: alice.token,
      body: { action: 'append_deltas', ops: [{ type: 'block', dim: 'overworld', x: 1, y: 64, z: 1, id: 5 }] }
    }),
    ctxWithStorage
  ));
  const d2 = await readJson(await realmByIdFn.POST(
    makeReq(`/api/realms/${realmId}`, {
      method: 'POST',
      token: bob.token,
      body: { action: 'append_deltas', ops: [{ type: 'block', dim: 'overworld', x: 2, y: 64, z: 2, id: 17 }] }
    }),
    ctxWithStorage
  ));
  const d3 = await readJson(await realmByIdFn.POST(
    makeReq(`/api/realms/${realmId}`, {
      method: 'POST',
      token: alice.token,
      body: { action: 'append_deltas', ops: [{ type: 'block', dim: 'nether', x: -5, y: 40, z: 9, id: 49 }] }
    }),
    ctxWithStorage
  ));
  assert.ok(d1.seq < d2.seq && d2.seq < d3.seq, 'Delta sequence numbers must be strictly increasing');

  // Replay sinceSeq=d1.seq returns strictly d2, d3 in order + snapshot from env.STORAGE
  const getRes = await readJson(await realmByIdFn.GET(
    makeReq(`/api/realms/${realmId}?sinceSeq=${d1.seq}`, { method: 'GET', token: bob.token }),
    ctxWithStorage
  ));
  assert.equal(getRes.deltas.length, 2);
  assert.equal(getRes.deltas[0].seq, d2.seq);
  assert.equal(getRes.deltas[1].seq, d3.seq);
  assert.equal(getRes.snapshot.storageBacked, true);
  assert.deepEqual(JSON.parse(getRes.snapshot.data), { version: 1, spawn: [0, 64, 0] });

  // Checkpoint compacts up to d2.seq, replaces storage object, deletes old storage object, keeps d3
  const oldStorageId = dbRow1.base_storage_id;
  const ckptRes = await readJson(await realmByIdFn.POST(
    makeReq(`/api/realms/${realmId}`, {
      method: 'POST',
      token: alice.token,
      body: {
        action: 'checkpoint',
        snapshot: JSON.stringify({ version: 2, compacted: true }),
        encoding: 'json',
        upToSeq: d2.seq
      }
    }),
    ctxWithStorage
  ));
  assert.equal(ckptRes.ok, true);
  assert.equal(ckptRes.baseVersion, 2);
  assert.equal(ckptRes.storageBacked, true);
  assert.equal(storage._objects.has(oldStorageId), false, 'Old storage object should be deleted on checkpoint');

  const afterCkpt = await readJson(await realmByIdFn.GET(
    makeReq(`/api/realms/${realmId}?sinceSeq=0`, { method: 'GET', token: alice.token }),
    ctxWithStorage
  ));
  assert.equal(afterCkpt.deltas.length, 1);
  assert.equal(afterCkpt.deltas[0].seq, d3.seq);
  assert.deepEqual(JSON.parse(afterCkpt.snapshot.data), { version: 2, compacted: true });

  // Delete Realm cleans up env.STORAGE object too
  const currentStorageId = dbRow1.base_storage_id;
  const delRes = await readJson(await realmByIdFn.DELETE(
    makeReq(`/api/realms/${realmId}`, { method: 'DELETE', token: alice.token }),
    ctxWithStorage
  ));
  assert.equal(delRes.deleted, true);
  assert.equal(storage._objects.has(currentStorageId), false, 'Storage object should be deleted on Realm deletion');

  // B) Fallback without env.STORAGE -> base_blob in MySQL
  const createFb = await readJson(await realmsFn.POST(
    makeReq('/api/realms', {
      method: 'POST',
      token: alice.token,
      body: {
        name: 'MySQL Fallback Realm',
        snapshot: JSON.stringify({ fallback: true, blocks: [1, 2, 3] }),
        encoding: 'rle-json'
      }
    }),
    ctxFallback
  ));
  assert.equal(createFb.storageBacked, false);
  const fbId = createFb.realm.id;

  const fbGet = await readJson(await realmByIdFn.GET(
    makeReq(`/api/realms/${fbId}`, { method: 'GET', token: alice.token }),
    ctxFallback
  ));
  assert.equal(fbGet.snapshot.storageBacked, false);
  assert.deepEqual(JSON.parse(fbGet.snapshot.data), { fallback: true, blocks: [1, 2, 3] });

  // Oversize snapshot (>4.5 MiB) rejected with 413
  const hugeSnap = 'A'.repeat(Math.floor(4.5 * 1024 * 1024) + 128);
  const hugeResp = await realmByIdFn.POST(
    makeReq(`/api/realms/${fbId}`, {
      method: 'POST',
      token: alice.token,
      body: { action: 'checkpoint', snapshot: hugeSnap }
    }),
    ctxFallback
  );
  assert.equal(hugeResp.status, 413);
});

// -----------------------------------------------------------------------------
// 6. Security: Strict CORS Allowlist, CSRF Validation, Security Headers & 500 Hygiene
// -----------------------------------------------------------------------------

await test('Strict CORS allowlist, CSRF Origin/Sec-Fetch-Site rejection, security headers, and error hygiene', async () => {
  const db = createMockMySqlDB();
  const ctx = { env: { DB: db } };
  const alice = await registerUser(db, 'SecAlice');

  // Allowed origin gets reflected + security headers
  const okCors = await realmsFn.OPTIONS(
    makeReq('/api/realms', { method: 'OPTIONS', headers: { Origin: 'https://openvoxel.space.fast' } })
  );
  assert.equal(okCors.headers.get('Access-Control-Allow-Origin'), 'https://openvoxel.space.fast');
  assert.equal(okCors.headers.get('X-Content-Type-Options'), 'nosniff');
  assert.equal(okCors.headers.get('X-Frame-Options'), 'DENY');
  assert.equal(okCors.headers.get('Referrer-Policy'), 'strict-origin-when-cross-origin');

  // Localhost allowed
  const localCors = await realmsFn.OPTIONS(
    makeReq('/api/realms', { method: 'OPTIONS', headers: { Origin: 'http://127.0.0.1:8788' } })
  );
  assert.equal(localCors.headers.get('Access-Control-Allow-Origin'), 'http://127.0.0.1:8788');

  // Evil origin NEVER reflected in CORS header
  const evilCors = await realmsFn.OPTIONS(
    makeReq('/api/realms', { method: 'OPTIONS', headers: { Origin: 'https://evil.attacker.test' } })
  );
  assert.equal(evilCors.headers.get('Access-Control-Allow-Origin'), null);

  // Evil Origin mutation rejected with 403 CSRF
  const csrfOrigin = await realmsFn.POST(
    makeReq('/api/realms', {
      method: 'POST',
      token: alice.token,
      headers: { Origin: 'https://evil.attacker.test' },
      body: { name: 'CSRF Attack' }
    }),
    ctx
  );
  assert.equal(csrfOrigin.status, 403);

  // Cross-site Sec-Fetch-Site without Origin rejected with 403
  const secFetchReq = new Request(`${BASE_ORIGIN}/api/realms`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'Authorization': `Bearer ${alice.token}`,
      'Sec-Fetch-Site': 'cross-site'
    },
    body: JSON.stringify({ name: 'CrossSite Attack' })
  });
  const csrfSecFetch = await realmsFn.POST(secFetchReq, ctx);
  assert.equal(csrfSecFetch.status, 403);

  // Prototype pollution payload is stripped cleanly
  const protoReq = makeReq('/api/realms', {
    method: 'POST',
    token: alice.token,
    body: '{"name":"Safe Realm","__proto__":{"polluted":true},"constructor":{"bad":1}}'
  });
  const protoResp = await realmsFn.POST(protoReq, ctx);
  assert.equal(protoResp.status, 201);
  assert.equal(({}).polluted, undefined);

  // 500 error never leaks raw internal error message
  const brokenDb = {
    prepare() {
      return {
        bind() { return this; },
        async run() { throw new Error('SENSITIVE_SQL_SECRET_12345'); },
        async first() { throw new Error('SENSITIVE_SQL_SECRET_12345'); },
        async all() { throw new Error('SENSITIVE_SQL_SECRET_12345'); }
      };
    }
  };
  const errResp = await realmsFn.GET(makeReq('/api/realms', { method: 'GET' }), { env: { DB: brokenDb } });
  const errData = await readJson(errResp);
  assert.equal(errResp.status, 500);
  assert.equal(errData.error, 'Internal server error');
  assert.equal(JSON.stringify(errData).includes('SENSITIVE_SQL_SECRET'), false);
});

// -----------------------------------------------------------------------------
// 7. Client MC.Realms: XSS Escaping, Delta Coalescing & Live Auto Host-Handoff
// -----------------------------------------------------------------------------

await test('MC.Realms UI escapes all user strings (zero XSS) and coalesces batched block edits', async () => {
  const Realms = loadClientRealmsVM();

  // XSS escaping test
  const payload = '<script>alert("xss")</script>\'`&>';
  const escaped = Realms.escHtml(payload);
  assert.equal(escaped.includes('<script>'), false);
  assert.equal(escaped.includes('"'), false);
  assert.equal(escaped.includes("'"), false);
  assert.equal(escaped.includes('`'), false);

  const cardHtml = Realms.renderRealmCardHtml({
    id: 'rlm_1',
    name: '<img src=x onerror=alert(1)>',
    ownerName: '<b>EvilOwner</b>',
    currentHostName: '"><svg onload=alert(2)>',
    visibility: 'public',
    mode: 'survival',
    hostActive: true,
    playerCount: 2,
    maxPlayers: 8,
    myRole: 'member'
  }, true);
  assert.equal(cardHtml.includes('<img'), false);
  assert.equal(cardHtml.includes('<svg'), false);
  assert.equal(cardHtml.includes('<b>EvilOwner</b>'), false);

  const detailHtml = Realms.renderDetailPaneHtml({
    myRole: 'owner',
    realm: {
      id: 'rlm_1',
      name: '<script>steal()</script>',
      seed: 42,
      mode: 'survival',
      baseVersion: 3,
      maxPlayers: 8,
      inviteCode: 'ABCD-EFGH-JKLM'
    },
    host: { active: true, hostName: '<script>host()</script>', playerCount: 2 },
    members: [{ userId: 'u1', username: '<img onerror=pwn>', role: 'member' }]
  });
  assert.equal(detailHtml.includes('<script>'), false);
  assert.equal(detailHtml.includes('<img'), false);
});

await test('MC.Realms end-to-end Auto Host-Handoff: Host A -> stale >25s -> Guest B promotes seamlessly', async () => {
  const db = createMockMySqlDB();
  const storage = createMockStorage();
  const ctx = { env: { DB: db, STORAGE: storage } };

  const alice = await registerUser(db, 'EngineAlice');
  const bob = await registerUser(db, 'EngineBob');

  // Wire mock fetch directly into our real Spacefast handlers
  function makeLocalFetch() {
    return async function localFetch(urlStr, opts = {}) {
      const fullUrl = urlStr.startsWith('http') ? urlStr : `${BASE_ORIGIN}${urlStr}`;
      const u = new URL(fullUrl);
      const headers = new Headers(opts.headers || {});
      headers.set('Origin', BASE_ORIGIN);
      const req = new Request(fullUrl, {
        method: opts.method || 'GET',
        headers,
        body: opts.body
      });
      if (u.pathname === '/api/realms') {
        if (req.method === 'GET') return realmsFn.GET(req, ctx);
        if (req.method === 'POST') return realmsFn.POST(req, ctx);
      }
      const m = u.pathname.match(/^\/api\/realms\/([^/]+)$/);
      if (m) {
        const subCtx = { ...ctx, params: { id: decodeURIComponent(m[1]) } };
        if (req.method === 'GET') return realmByIdFn.GET(req, subCtx);
        if (req.method === 'POST') return realmByIdFn.POST(req, subCtx);
        if (req.method === 'DELETE') return realmByIdFn.DELETE(req, subCtx);
      }
      return new Response(JSON.stringify({ ok: false, error: 'Not found' }), { status: 404 });
    };
  }

  // Two isolated MC.Realms client instances (Alice & Bob)
  const realmsA = loadClientRealmsVM();
  const realmsB = loadClientRealmsVM();

  const mpRoomsHosted = [];
  const mpRoomsJoined = [];

  const mockMpA = {
    hostOnlineRoom: async () => { mpRoomsHosted.push('ROOMA1'); return { code: 'ROOMA1' }; },
    joinOnlineRoom: async (code) => { mpRoomsJoined.push({ who: 'A', code }); },
    leaveRoom: () => {},
    getPeerList: () => [{ peerId: 'pA' }, { peerId: 'pB' }]
  };
  const mockMpB = {
    hostOnlineRoom: async () => { mpRoomsHosted.push('ROOMB2'); return { code: 'ROOMB2' }; },
    joinOnlineRoom: async (code) => { mpRoomsJoined.push({ who: 'B', code }); },
    leaveRoom: () => {},
    getPeerList: () => [{ peerId: 'pB' }]
  };

  const replayedByB = [];
  const handoffEventsB = [];

  realmsA.configure({
    fetch: makeLocalFetch(),
    getAuthToken: () => alice.token,
    getUser: () => alice.user,
    multiplayer: mockMpA,
    heartbeatMs: 60000,
    deltaFlushMs: 60000,
    checkpointMs: 600000
  });

  realmsB.configure({
    fetch: makeLocalFetch(),
    getAuthToken: () => bob.token,
    getUser: () => bob.user,
    multiplayer: mockMpB,
    onApplyDelta: (op) => replayedByB.push(op),
    heartbeatMs: 60000,
    deltaFlushMs: 60000,
    guestPollMs: 60000,
    checkpointMs: 600000
  });
  realmsB.onHandoff((evt) => handoffEventsB.push(evt));

  // Alice creates Realm and Bob joins by invite code
  const created = await realmsA.create({
    name: 'Live Handoff Realm',
    seed: 7777,
    mode: 'survival',
    visibility: 'private',
    snapshot: { seed: 7777, base: true }
  });
  assert.equal(created.ok, true);
  const realmId = created.realm.id;

  const joined = await realmsB.joinByCode(created.realm.inviteCode);
  assert.equal(joined.ok, true);

  // Alice enters Realm -> elected Host, opens WebRTC room ROOMA1
  const enterA = await realmsA.enterRealm(realmId);
  assert.equal(enterA.ok, true);
  assert.equal(enterA.isHost, true);
  assert.equal(enterA.roomCode, 'ROOMA1');

  // Alice queues repeated block edits at (10, 64, 10) -> coalesced to 1 op + (11, 64, 10) -> total 2 ops
  realmsA.queueBlockEdit('overworld', 10, 64, 10, 1, 0);
  realmsA.queueBlockEdit('overworld', 10, 64, 10, 4, 2); // replaces previous at same coord
  realmsA.queueBlockEdit('overworld', 11, 64, 10, 5, 0);
  assert.equal(realmsA.getPendingDeltas().length, 2, 'Duplicate coords in batch must coalesce');

  const flushRes = await realmsA.flushDeltas();
  assert.equal(flushRes.ok, true);
  assert.equal(flushRes.flushed, 2);
  assert.equal(realmsA.getPendingDeltas().length, 0);

  // Bob enters Realm -> joins as Guest connected to ROOMA1 and replays Alice's 2 deltas
  const enterB = await realmsB.enterRealm(realmId);
  assert.equal(enterB.ok, true);
  assert.equal(enterB.isHost, false);
  assert.equal(enterB.roomCode, 'ROOMA1');
  assert.equal(replayedByB.length, 2);
  assert.equal(replayedByB[0].id, 4);
  assert.equal(replayedByB[0].meta, 2);
  assert.equal(replayedByB[1].x, 11);
  assert.ok(mpRoomsJoined.some((j) => j.who === 'B' && j.code === 'ROOMA1'));

  // Simulate Alice abruptly disconnecting (tab crash -> lease becomes >25s stale)
  const realmRow = db._tables.get('ov_realms').rows.find((r) => r.id === realmId);
  realmRow.host_heartbeat_at = Date.now() - 30000;

  // Bob's lease watchdog polls -> detects expired host -> automatically claims host & promotes!
  await realmsB.pollRealmOnce();

  const sessB = realmsB.getActiveSession();
  assert.equal(sessB.isHost, true, 'Bob must seamlessly promote to Host after >25s stale lease');
  assert.equal(sessB.roomCode, 'ROOMB2');
  assert.equal(handoffEventsB.length, 1);
  assert.equal(handoffEventsB[0].type, 'promoted');
  assert.equal(realmRow.current_host_id, bob.user.id);
  assert.equal(realmRow.host_room_code, 'ROOMB2');

  // Clean up both sessions so no dangling timers remain
  await realmsA.leaveRealm();
  await realmsB.leaveRealm();
});

await test('Direct stale-lease takeover without prior GET, host revocation on kick, and friends visibility', async () => {
  const db = createMockMySqlDB();
  const ctx = { env: { DB: db } };

  const owner = await registerUser(db, 'FriendOwner');
  const friend = await registerUser(db, 'MutualFriend');
  const stranger = await registerUser(db, 'RandomStrgr');

  const { realm } = await readJson(await realmsFn.POST(
    makeReq('/api/realms', {
      method: 'POST',
      token: owner.token,
      body: { name: 'Friends Retreat', visibility: 'friends' }
    }),
    ctx
  ));

  // Add accepted friendship in ov_friends
  await db.prepare(
    'INSERT INTO ov_friends (user_id, friend_id, status, created_at) VALUES (?, ?, ?, ?)'
  ).bind(owner.user.id, friend.user.id, 'accepted', Date.now()).run();

  // Stranger rejected (403); friend allowed to view (200) without inviteCode
  const strGet = await realmByIdFn.GET(
    makeReq(`/api/realms/${realm.id}`, { method: 'GET', token: stranger.token }),
    ctx
  );
  assert.equal(strGet.status, 403);

  const frGet = await readJson(await realmByIdFn.GET(
    makeReq(`/api/realms/${realm.id}`, { method: 'GET', token: friend.token }),
    ctx
  ));
  assert.equal(frGet.ok, true);
  assert.equal(frGet.myRole, 'visitor');
  assert.equal(frGet.realm.inviteCode, undefined);

  // Invite friend as member, let owner claim host, make owner lease >25s stale
  await realmByIdFn.POST(
    makeReq(`/api/realms/${realm.id}`, {
      method: 'POST',
      token: owner.token,
      body: { action: 'invite_member', username: 'MutualFriend', role: 'member' }
    }),
    ctx
  );
  const ownerClaim = await readJson(await realmByIdFn.POST(
    makeReq(`/api/realms/${realm.id}`, {
      method: 'POST',
      token: owner.token,
      body: { action: 'claim_host', roomCode: 'OWN1' }
    }),
    ctx
  ));
  assert.equal(ownerClaim.claimed, true);

  // Force stale lease and let friend claim directly WITHOUT calling GET first
  const row = db._tables.get('ov_realms').rows.find((r) => r.id === realm.id);
  row.host_heartbeat_at = Date.now() - 28000;

  const friendClaim = await readJson(await realmByIdFn.POST(
    makeReq(`/api/realms/${realm.id}`, {
      method: 'POST',
      token: friend.token,
      body: { action: 'claim_host', roomCode: 'FRD2' }
    }),
    ctx
  ));
  assert.equal(friendClaim.ok, true);
  assert.equal(friendClaim.claimed, true);
  assert.equal(friendClaim.host.hostId, friend.user.id);

  // Owner removes friend -> friend's active host lease is immediately revoked
  const kickRes = await realmByIdFn.POST(
    makeReq(`/api/realms/${realm.id}`, {
      method: 'POST',
      token: owner.token,
      body: { action: 'remove_member', userId: friend.user.id }
    }),
    ctx
  );
  assert.equal(kickRes.status, 200);
  assert.equal(row.current_host_id, '');
  assert.equal(row.host_lease_token_hash, '');
});

await test('MC.Realms openModal/closeModal injects styles & DOM and flushes via keepalive on pagehide', async () => {
  const byId = new Map();
  const listeners = new Map();
  let lastFetchOpts = null;

  function makeEl(tag) {
    const classes = new Set();
    const el = {
      tagName: tag.toUpperCase(),
      id: '',
      innerHTML: '',
      textContent: '',
      children: [],
      classList: {
        add: (c) => classes.add(c),
        remove: (c) => classes.delete(c),
        contains: (c) => classes.has(c)
      },
      addEventListener: () => {},
      appendChild: (child) => {
        el.children.push(child);
        if (child.id) byId.set(child.id, child);
        return child;
      }
    };
    return el;
  }

  const mockDoc = {
    head: makeEl('head'),
    body: makeEl('body'),
    createElement: (tag) => makeEl(tag),
    getElementById: (id) => byId.get(id) || null
  };

  const Realms = loadClientRealmsVM({
    document: mockDoc,
    addEventListener: (evt, fn) => listeners.set(evt, fn),
    removeEventListener: (evt) => listeners.delete(evt)
  });

  Realms.configure({
    fetch: async (url, opts) => {
      lastFetchOpts = { url, opts };
      if (url.endsWith('/api/realms') && (!opts || opts.method === 'GET')) {
        return new Response(JSON.stringify({
          ok: true,
          myRealms: [{
            id: 'rlm_ui',
            name: '<script>bad()</script> My Realm',
            ownerName: 'Luke',
            visibility: 'private',
            mode: 'survival',
            hostActive: false,
            playerCount: 0,
            maxPlayers: 8,
            myRole: 'owner'
          }],
          publicRealms: []
        }), { status: 200 });
      }
      if (url.includes('/api/realms/rlm_ui') && (!opts || opts.method === 'GET')) {
        return new Response(JSON.stringify({
          ok: true,
          realm: { id: 'rlm_ui', name: 'My Realm', seed: 1, mode: 'survival', maxPlayers: 8, myRole: 'owner' },
          members: [],
          myRole: 'owner',
          host: { active: false },
          snapshot: { version: 1, data: '' },
          deltas: [],
          latestSeq: 0
        }), { status: 200 });
      }
      const parsedBody = opts && opts.body ? JSON.parse(opts.body) : {};
      if (parsedBody.action === 'claim_host') {
        return new Response(JSON.stringify({
          ok: true,
          claimed: true,
          hostLeaseToken: 'rl_' + 'a'.repeat(64),
          host: { active: true, hostId: 'u1', hostName: 'Luke', playerCount: 1 }
        }), { status: 200 });
      }
      return new Response(JSON.stringify({ ok: true, released: true }), { status: 200 });
    },
    getAuthToken: () => 'tok_1234567890abcdef',
    getUser: () => ({ id: 'u1', username: 'Luke' }),
    heartbeatMs: 60000,
    deltaFlushMs: 60000,
    checkpointMs: 600000
  });

  await Realms.openModal();
  const styleEl = mockDoc.getElementById('ov-realms-styles');
  const modalEl = mockDoc.getElementById('ov-realms-modal');
  assert.ok(styleEl && styleEl.textContent.includes('.ov-realms-dialog'));
  assert.ok(modalEl && modalEl.classList.contains('open'));
  assert.equal(modalEl.innerHTML.includes('<script>bad()</script>'), false);
  assert.ok(modalEl.innerHTML.includes('&lt;script&gt;bad()&lt;/script&gt;'));

  Realms.closeModal();
  assert.equal(modalEl.classList.contains('open'), false);

  // Enter realm as host, queue block edit, trigger pagehide -> release_host sent with keepalive: true
  await Realms.enterRealm('rlm_ui');
  Realms.queueBlockEdit('overworld', 3, 64, 3, 7, 0);
  assert.ok(listeners.has('pagehide'));
  listeners.get('pagehide')();
  assert.equal(lastFetchOpts.opts.keepalive, true);
  const sentBody = JSON.parse(lastFetchOpts.opts.body);
  assert.equal(sentBody.action, 'release_host');
  assert.equal(sentBody.ops.length, 1);

  await Realms.leaveRealm();
});

console.log('============================================================');
console.log(`Results: ${passed} passed, ${failed} failed`);
if (failed > 0) {
  process.exit(1);
}
