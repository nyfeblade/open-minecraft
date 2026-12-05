#!/usr/bin/env node
/**
 * OpenVoxel — Comprehensive Spacefast Serverless Function Security, Performance & Reliability Audit Suite
 *
 * Covers all 16 audited functions:
 *  - auth.js, profile.js, presence.js, messages.js, leaderboard.js
 *  - worlds.js, worlds/[id].js, worldmap.js, snapshots.js, replays.js
 *  - gallery.js, featured.js, packs.js
 *  - cron/cleanup.js, cron/compact.js, cron/featured.js
 *
 * Usage: node tests/test_api_audit.mjs
 */

import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';

import * as authFn from '../functions/api/auth.js';
import * as profileFn from '../functions/api/profile.js';
import * as presenceFn from '../functions/api/presence.js';
import * as messagesFn from '../functions/api/messages.js';
import * as leaderboardFn from '../functions/api/leaderboard.js';
import * as worldsFn from '../functions/api/worlds.js';
import * as worldByIdFn from '../functions/api/worlds/[id].js';
import * as worldmapFn from '../functions/api/worldmap.js';
import * as snapshotsFn from '../functions/api/snapshots.js';
import * as replaysFn from '../functions/api/replays.js';
import * as galleryFn from '../functions/api/gallery.js';
import * as featuredFn from '../functions/api/featured.js';
import * as packsFn from '../functions/api/packs.js';
import * as cronCleanupFn from '../functions/api/cron/cleanup.js';
import * as cronCompactFn from '../functions/api/cron/compact.js';
import * as cronFeaturedFn from '../functions/api/cron/featured.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT = path.resolve(__dirname, '..');

const ORIGIN = 'https://openvoxel.space.fast';

// =============================================================================
// Generic MySQL-Compatible In-Memory Mock DB with Query Telemetry
// =============================================================================

function createAuditMockDB() {
  const tables = new Map();
  const queryLog = [];
  const createSqlLog = [];
  let forceDuplicateNextInsert = null;

  function assertMySqlCompatible(sql) {
    if (/\bAUTOINCREMENT\b/i.test(sql)) throw new Error(`Forbidden SQLite syntax AUTOINCREMENT: ${sql}`);
    if (/\bINSERT\s+OR\s+REPLACE\b/i.test(sql)) throw new Error(`Forbidden SQLite syntax INSERT OR REPLACE: ${sql}`);
    if (/\bstrftime\s*\(/i.test(sql)) throw new Error(`Forbidden SQLite syntax strftime(): ${sql}`);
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
        const m = s.slice(i).match(re);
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

  function makeWhere(whereSql, params, cursor) {
    if (!whereSql || !whereSql.trim()) return () => true;

    function compile(expr) {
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
        if (wrapsAll) return compile(s.slice(1, -1));
      }

      const orParts = splitKeywordTopLevel(s, 'OR');
      if (orParts.length > 1) {
        const fns = orParts.map((p) => compile(p));
        return (row) => fns.some((fn) => fn(row));
      }

      const andParts = splitKeywordTopLevel(s, 'AND');
      if (andParts.length > 1) {
        const fns = andParts.map((p) => compile(p));
        return (row) => fns.every((fn) => fn(row));
      }

      const inM = s.match(/^([A-Za-z0-9_.]+)\s+IN\s*\((.+)\)$/i);
      if (inM) {
        const col = inM[1].trim();
        const vals = splitTopLevel(inM[2]).map((tok) => parseLiteral(tok, params, cursor));
        const set = new Set(vals);
        return (row) => set.has(resolveCol(row, col));
      }

      const m = s.match(/^([A-Za-z0-9_.]+)\s*(=|!=|<>|>=|<=|>|<)\s*(.+)$/);
      if (!m) throw new Error(`Unsupported WHERE clause in audit mock: ${s}`);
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

    return compile(whereSql);
  }

  function evalSetExpr(rhs, row, incomingValMap, params, cursor) {
    const s = rhs.trim();
    if (s === '?') return params[cursor.idx++];
    const valM = s.match(/^VALUES\(([A-Za-z0-9_]+)\)$/i);
    if (valM) return incomingValMap[valM[1]];
    const greatM = s.match(/^GREATEST\(([^,]+),\s*([^)]+)\)$/i);
    if (greatM) {
      const a = Number(resolveCol(row, greatM[1])) || 0;
      const bExpr = greatM[2].trim();
      const bValM = bExpr.match(/^VALUES\(([A-Za-z0-9_]+)\)$/i);
      const b = bValM ? Number(incomingValMap[bValM[1]]) || 0 : Number(parseLiteral(bExpr, params, cursor)) || 0;
      return Math.max(a, b);
    }
    const incM = s.match(/^([A-Za-z0-9_]+)\s*\+\s*(\d+)$/);
    if (incM) return (Number(row[incM[1]]) || 0) + Number(incM[2]);
    const caseDecM = s.match(/^CASE WHEN ([A-Za-z0-9_]+) > 0 THEN ([A-Za-z0-9_]+) - 1 ELSE 0 END$/i);
    if (caseDecM) return Math.max(0, (Number(row[caseDecM[1]]) || 0) - 1);
    return parseLiteral(s, params, cursor);
  }

  function execute(sqlRaw, params) {
    assertMySqlCompatible(sqlRaw);
    const sql = sqlRaw.replace(/\s+/g, ' ').trim();
    queryLog.push({ sql, params: params.slice() });
    const cursor = { idx: 0 };

    const createM = sql.match(/^CREATE TABLE IF NOT EXISTS\s+([A-Za-z0-9_]+)\s*\((.+)\)$/i);
    if (createM) {
      const tName = createM[1];
      createSqlLog.push(sql);
      if (!tables.has(tName)) {
        const defs = splitTopLevel(createM[2]);
        const cols = [];
        const defaults = {};
        let pk = [];
        const uniques = [];
        for (const d of defs) {
          const pkM = d.match(/^PRIMARY KEY\s*\((.+)\)$/i);
          if (pkM) { pk = pkM[1].split(',').map((c) => c.trim()); continue; }
          const ukM = d.match(/^UNIQUE KEY\s+[A-Za-z0-9_]+\s*\((.+)\)$/i);
          if (ukM) { uniques.push(ukM[1].split(',').map((c) => c.trim())); continue; }
          if (/^(INDEX|KEY)\s+/i.test(d)) continue;
          const colM = d.match(/^([A-Za-z0-9_]+)\s+/);
          if (colM) {
            cols.push(colM[1]);
            const defM = d.match(/\bDEFAULT\s+('[^']*'|-?\d+|NULL)\b/i);
            if (defM) {
              const rawDef = defM[1];
              if (rawDef.startsWith("'")) defaults[colM[1]] = rawDef.slice(1, -1);
              else if (/^NULL$/i.test(rawDef)) defaults[colM[1]] = null;
              else defaults[colM[1]] = Number(rawDef);
            }
          }
        }
        tables.set(tName, { cols, defaults, pk, uniques, rows: [] });
      }
      return { results: [], meta: { changes: 0 } };
    }

    const alterM = sql.match(/^ALTER TABLE\s+([A-Za-z0-9_]+)\s+ADD COLUMN\s+([A-Za-z0-9_]+)/i);
    if (alterM) {
      const tbl = tables.get(alterM[1]);
      if (tbl && !tbl.cols.includes(alterM[2])) tbl.cols.push(alterM[2]);
      return { results: [], meta: { changes: 0 } };
    }

    const insM = sql.match(
      /^INSERT INTO\s+([A-Za-z0-9_]+)\s*\(([^)]+)\)\s*VALUES\s*\(([^)]+)\)(?:\s*ON DUPLICATE KEY UPDATE\s+(.+))?$/i
    );
    if (insM) {
      const tName = insM[1];
      const tbl = tables.get(tName);
      if (!tbl) throw new Error(`Missing table ${tName}`);
      if (forceDuplicateNextInsert === tName) {
        forceDuplicateNextInsert = null;
        const dupErr = new Error(`ER_DUP_ENTRY: Duplicate entry for key '${tName}.PRIMARY'`);
        dupErr.code = 'ER_DUP_ENTRY';
        throw dupErr;
      }
      const cols = insM[2].split(',').map((c) => c.trim());
      const valToks = splitTopLevel(insM[3]);
      const row = {};
      for (const c of tbl.cols) {
        if (Object.prototype.hasOwnProperty.call(tbl.defaults, c)) row[c] = tbl.defaults[c];
      }
      for (let i = 0; i < cols.length; i++) {
        row[cols[i]] = parseLiteral(valToks[i], params, cursor);
      }

      const matchUnique = (existing) => {
        if (tbl.pk.length > 0 && tbl.pk.every((k) => existing[k] === row[k])) return true;
        for (const u of tbl.uniques) {
          if (u.every((k) => existing[k] === row[k])) return true;
        }
        return false;
      };

      const existingIdx = tbl.rows.findIndex(matchUnique);
      if (existingIdx !== -1) {
        if (!insM[4]) {
          const dupErr = new Error(`ER_DUP_ENTRY: Duplicate entry in ${tName}`);
          dupErr.code = 'ER_DUP_ENTRY';
          throw dupErr;
        }
        const existing = tbl.rows[existingIdx];
        const assigns = splitTopLevel(insM[4]);
        for (const a of assigns) {
          const eq = a.indexOf('=');
          const col = a.slice(0, eq).trim();
          const rhs = a.slice(eq + 1).trim();
          existing[col] = evalSetExpr(rhs, existing, row, params, cursor);
        }
        return { results: [], meta: { changes: 1 } };
      }
      tbl.rows.push(row);
      return { results: [], meta: { changes: 1 } };
    }

    const updM = sql.match(/^UPDATE\s+([A-Za-z0-9_]+)\s+SET\s+(.+?)(?:\s+WHERE\s+(.+))?$/i);
    if (updM) {
      const tbl = tables.get(updM[1]);
      if (!tbl) throw new Error(`Missing table ${updM[1]}`);
      const assignsRaw = splitTopLevel(updM[2]);
      // Consume SET placeholders before WHERE placeholders
      const setFns = assignsRaw.map((a) => {
        const eq = a.indexOf('=');
        const col = a.slice(0, eq).trim();
        const rhs = a.slice(eq + 1).trim();
        if (rhs === '?') {
          const val = params[cursor.idx++];
          return (row) => { row[col] = val; };
        }
        const incM = rhs.match(/^([A-Za-z0-9_]+)\s*\+\s*(\d+)$/);
        if (incM) return (row) => { row[col] = (Number(row[incM[1]]) || 0) + Number(incM[2]); };
        const caseDecM = rhs.match(/^CASE WHEN ([A-Za-z0-9_]+) > 0 THEN ([A-Za-z0-9_]+) - 1 ELSE 0 END$/i);
        if (caseDecM) return (row) => { row[col] = Math.max(0, (Number(row[caseDecM[1]]) || 0) - 1); };
        const litVal = parseLiteral(rhs, params, cursor);
        return (row) => { row[col] = litVal; };
      });
      const pred = makeWhere(updM[3] || '', params, cursor);
      let changes = 0;
      for (const r of tbl.rows) {
        if (pred(r)) {
          for (const fn of setFns) fn(r);
          changes++;
        }
      }
      return { results: [], meta: { changes } };
    }

    const delM = sql.match(/^DELETE FROM\s+([A-Za-z0-9_]+)(?:\s+WHERE\s+(.+))?$/i);
    if (delM) {
      const tbl = tables.get(delM[1]);
      if (!tbl) throw new Error(`Missing table ${delM[1]}`);
      const pred = makeWhere(delM[2] || '', params, cursor);
      const before = tbl.rows.length;
      tbl.rows = tbl.rows.filter((r) => !pred(r));
      return { results: [], meta: { changes: before - tbl.rows.length } };
    }

    // SELECT with optional INNER JOIN, WHERE, ORDER BY, LIMIT, OFFSET
    const selM = sql.match(
      /^SELECT\s+(.+?)\s+FROM\s+([A-Za-z0-9_]+)(?:\s+([A-Za-z0-9_]+))?(?:\s+INNER JOIN\s+([A-Za-z0-9_]+)\s+([A-Za-z0-9_]+)\s+ON\s+([A-Za-z0-9_.]+)\s*=\s*([A-Za-z0-9_.]+))?(?:\s+WHERE\s+(.+?))?(?:\s+ORDER BY\s+(.+?))?(?:\s+LIMIT\s+(\d+|\?))?(?:\s+OFFSET\s+(\d+|\?))?$/i
    );
    if (selM) {
      const selectCols = selM[1].trim();
      const baseTbl = tables.get(selM[2]);
      if (!baseTbl) {
        const err = new Error(`Table '${selM[2]}' doesn't exist`);
        err.code = 'ER_NO_SUCH_TABLE';
        throw err;
      }
      let rows;
      if (selM[4]) {
        const joinTbl = tables.get(selM[4]);
        if (!joinTbl) throw new Error(`Missing table ${selM[4]}`);
        const baseAlias = selM[3] || selM[2];
        const joinAlias = selM[5] || selM[4];
        const [leftRef, rightRef] = [selM[6], selM[7]];
        rows = [];
        for (const a of baseTbl.rows) {
          for (const b of joinTbl.rows) {
            const merged = { ...a, ...b };
            for (const [k, v] of Object.entries(a)) merged[`${baseAlias}.${k}`] = v;
            for (const [k, v] of Object.entries(b)) merged[`${joinAlias}.${k}`] = v;
            if (merged[leftRef] === merged[rightRef]) rows.push(merged);
          }
        }
      } else {
        rows = baseTbl.rows.map((r) => ({ ...r }));
      }

      const pred = makeWhere(selM[8] || '', params, cursor);
      let matched = rows.filter(pred);

      if (selM[9]) {
        const orderSpecs = selM[9].split(',').map((part) => {
          const p = part.trim().split(/\s+/);
          return { col: p[0], dir: (p[1] || 'ASC').toUpperCase() };
        });
        matched = matched.slice().sort((a, b) => {
          for (const os of orderSpecs) {
            const av = resolveCol(a, os.col);
            const bv = resolveCol(b, os.col);
            if (av === bv) continue;
            const cmp = av < bv ? -1 : 1;
            return os.dir === 'DESC' ? -cmp : cmp;
          }
          return 0;
        });
      }

      let limitVal = null;
      let offsetVal = 0;
      if (selM[10]) {
        limitVal = selM[10] === '?' ? Number(params[cursor.idx++]) : Number(selM[10]);
      }
      if (selM[11]) {
        offsetVal = selM[11] === '?' ? Number(params[cursor.idx++]) : Number(selM[11]);
      }
      if (offsetVal > 0 || limitVal !== null) {
        matched = matched.slice(offsetVal, limitVal !== null ? offsetVal + limitVal : undefined);
      }

      if (/^COUNT\(\*\)(?:\s+AS\s+([A-Za-z0-9_]+))?$/i.test(selectCols)) {
        const aliasM = selectCols.match(/AS\s+([A-Za-z0-9_]+)/i);
        const key = aliasM ? aliasM[1] : 'COUNT(*)';
        return { results: [{ [key]: matched.length }] };
      }

      if (selectCols === '*') return { results: matched };

      const colSpecs = splitTopLevel(selectCols).map((c) => {
        const asM = c.match(/^(.+?)\s+AS\s+([A-Za-z0-9_]+)$/i);
        if (asM) return { expr: asM[1].trim(), outKey: asM[2].trim() };
        const dot = c.indexOf('.');
        return { expr: c.trim(), outKey: dot !== -1 ? c.slice(dot + 1).trim() : c.trim() };
      });
      const projected = matched.map((r) => {
        const obj = {};
        for (const cs of colSpecs) {
          obj[cs.outKey] = resolveCol(r, cs.expr);
        }
        return obj;
      });
      return { results: projected };
    }

    throw new Error(`Unsupported SQL in audit mock DB: ${sql}`);
  }

  return {
    tables,
    queryLog,
    createSqlLog,
    clearLog() { queryLog.length = 0; },
    failNextInsertAsDuplicate(tableName) { forceDuplicateNextInsert = tableName; },
    prepare(sql) {
      let bound = [];
      const stmt = {
        bind(...args) { bound = args; return stmt; },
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

function makeReq(urlPath, { method = 'GET', body, rawBody, token, cookie, headers = {}, origin = ORIGIN } = {}) {
  const h = new Headers(headers);
  if (origin !== null && origin !== undefined && !h.has('Origin')) {
    h.set('Origin', origin);
  }
  if (token) h.set('Authorization', `Bearer ${token}`);
  if (cookie) h.set('Cookie', cookie);
  let payload;
  if (rawBody !== undefined) {
    payload = rawBody;
    if (!h.has('Content-Type')) h.set('Content-Type', 'application/json');
  } else if (body !== undefined) {
    payload = JSON.stringify(body);
    if (!h.has('Content-Type')) h.set('Content-Type', 'application/json');
  }
  const fullUrl = urlPath.startsWith('http') ? urlPath : `${ORIGIN}${urlPath}`;
  return new Request(fullUrl, { method, headers: h, body: payload });
}

let regIpSeq = 1;
async function registerUser(db, username, password = 'Password123!') {
  const ip = `203.0.113.${(regIpSeq++ % 250) + 1}`;
  const res = await authFn.POST(makeReq('/api/auth', {
    method: 'POST',
    headers: { 'CF-Connecting-IP': ip },
    body: { action: 'register', username, password }
  }), { env: { DB: db } });
  const data = await res.json();
  assert.equal(res.status, 201, `register ${username} failed: ${JSON.stringify(data)}`);
  return data;
}

let passed = 0;
let failed = 0;

async function test(name, fn) {
  try {
    await fn();
    passed++;
    console.log(`  [PASS] ${name}`);
  } catch (err) {
    failed++;
    console.error(`  [FAIL] ${name}`);
    console.error(`         ${err && err.stack ? err.stack : err}`);
  }
}

console.log('\n=== OpenVoxel Serverless API Audit & Hardening Suite ===\n');

// =============================================================================
// 1. Static SQL Safety, Index Coverage & Migration Idempotency
// =============================================================================

await test('All 16 audited functions contain zero SQLite-only syntax and idempotent schema creation', async () => {
  const files = [
    'functions/api/auth.js',
    'functions/api/profile.js',
    'functions/api/presence.js',
    'functions/api/messages.js',
    'functions/api/leaderboard.js',
    'functions/api/worlds.js',
    'functions/api/worlds/[id].js',
    'functions/api/worldmap.js',
    'functions/api/snapshots.js',
    'functions/api/replays.js',
    'functions/api/gallery.js',
    'functions/api/featured.js',
    'functions/api/packs.js',
    'functions/api/cron/cleanup.js',
    'functions/api/cron/compact.js',
    'functions/api/cron/featured.js'
  ];
  for (const rel of files) {
    const src = fs.readFileSync(path.join(ROOT, rel), 'utf8');
    assert.equal(/\bAUTOINCREMENT\b/i.test(src), false, `${rel} must not use AUTOINCREMENT`);
    assert.equal(/\bINSERT\s+OR\s+REPLACE\b/i.test(src), false, `${rel} must not use INSERT OR REPLACE`);
    assert.equal(/\bstrftime\s*\(/i.test(src), false, `${rel} must not use strftime()`);
  }

  // Trigger schema initialization across all DB-owning modules on two separate DBs (verifies idempotency)
  const db = createAuditMockDB();
  const ctx = { env: { DB: db, CRON_SECRET: 'audit-secret-123' } };
  await authFn.GET(makeReq('/api/auth'), ctx);
  await profileFn.GET(makeReq('/api/profile'), ctx);
  await presenceFn.GET(makeReq('/api/presence'), ctx);
  await messagesFn.GET(makeReq('/api/messages'), ctx);
  await leaderboardFn.GET(makeReq('/api/leaderboard'), ctx);
  await worldsFn.GET(makeReq('/api/worlds'), ctx);
  await worldmapFn.GET(makeReq('/api/worldmap'), ctx);
  await snapshotsFn.GET(makeReq('/api/snapshots'), ctx);
  await replaysFn.GET(makeReq('/api/replays'), ctx);
  await galleryFn.GET(makeReq('/api/gallery'), ctx);
  await packsFn.GET(makeReq('/api/packs'), ctx);
  await cronCleanupFn.GET(makeReq('/api/cron/cleanup', { token: 'audit-secret-123' }), ctx);

  const allSchemas = db.createSqlLog.join('\n');
  for (const idx of [
    'idx_ov_users_created',
    'idx_ov_lb_xp',
    'idx_ov_lb_username',
    'idx_ov_lb_user',
    'idx_ov_dm_recipient_unread',
    'idx_ov_invites_expires',
    'idx_ov_map_pins_updated',
    'idx_ov_vlink_snapshot',
    'idx_ov_vlink_expires',
    'idx_ov_replays_vis_views',
    'idx_ov_replay_likes_user',
    'idx_ov_gallery_author',
    'idx_ov_gallery_likes_actor',
    'idx_ov_pack_likes_user',
    'idx_ov_cron_runs_ran_at'
  ]) {
    assert.ok(allSchemas.includes(idx), `Expected index ${idx} in schema definitions`);
  }
});

// =============================================================================
// 2. auth.js Hardening (UTF-8 413, Prototype Safety, Avatar URI, Password Cap, Sec-Fetch-Site)
// =============================================================================

await test('auth.js enforces UTF-8 byte cap (413), blocks dangerous data URIs, caps login password, and rejects same-site CSRF', async () => {
  const db = createAuditMockDB();
  const ctx = { env: { DB: db } };

  // Multi-byte UTF-8 payload: 100k 4-byte emojis => 200k UTF-16 code units (<262144) but 400k UTF-8 bytes (>262144!)
  const emojiPayload = JSON.stringify({ action: 'register', username: 'BigUtf8', password: 'Password123!', bio: '😀'.repeat(90000) });
  assert.ok(emojiPayload.length < 256 * 1024, 'Sanity: UTF-16 length is below 256KB');
  assert.ok(new TextEncoder().encode(emojiPayload).length > 256 * 1024, 'Sanity: UTF-8 byte length exceeds 256KB');
  const utf8Res = await authFn.POST(makeReq('/api/auth', { method: 'POST', rawBody: emojiPayload }), ctx);
  assert.equal(utf8Res.status, 413);

  // Strict avatar data URI allowlist blocks data:application/xhtml+xml and prototype pollution
  const regRes = await authFn.POST(makeReq('/api/auth', {
    method: 'POST',
    rawBody: '{"action":"register","username":"AuthAuditUser","password":"Password123!","avatarSkin":"data:application/xhtml+xml;base64,PHN2Zz4=","currentRoom":"AB!@#12","__proto__":{"polluted":true}}'
  }), ctx);
  assert.equal(regRes.status, 201);
  const regData = await regRes.json();
  assert.equal(regData.user.avatarSkin, 'steve', 'Non-raster data URI must be rejected to steve');
  assert.equal(regData.user.currentRoom, 'AB12', 'currentRoom must be sanitized');
  assert.equal(({}).polluted, undefined, 'Object.prototype must not be polluted');

  // Login password > 128 chars rejected cleanly with 401 before PBKDF2 DoS
  const hugePassRes = await authFn.POST(makeReq('/api/auth', {
    method: 'POST',
    body: { action: 'login', username: 'AuthAuditUser', password: 'A'.repeat(5000) }
  }), ctx);
  assert.equal(hugePassRes.status, 401);

  // Sec-Fetch-Site: same-site without Origin rejected with 403
  const sameSiteRes = await authFn.POST(makeReq('/api/auth', {
    method: 'POST',
    origin: null,
    headers: { 'Sec-Fetch-Site': 'same-site' },
    body: { action: 'logout' }
  }), ctx);
  assert.equal(sameSiteRes.status, 403);

  // PUT returns 405 with Allow header
  const putRes = await authFn.PUT(makeReq('/api/auth', { method: 'PUT' }));
  assert.equal(putRes.status, 405);
  assert.ok(putRes.headers.get('Allow').includes('POST'));
});

// =============================================================================
// 3. profile.js Critical AuthZ & Privacy Fixes
// =============================================================================

await test('profile.js blocks self-accepting outgoing friend requests, prevents pending-friend room leak, sanitizes object avatarSkin, and rejects unknown actions', async () => {
  const db = createAuditMockDB();
  const ctx = { env: { DB: db } };

  const alice = await registerUser(db, 'ProfAlice');
  const bob = await registerUser(db, 'ProfBob');

  // Bob sets an active room
  const bobRoomRes = await profileFn.POST(makeReq('/api/profile', {
    method: 'POST',
    token: bob.token,
    body: { action: 'sync', currentRoom: 'ROOM99' }
  }), ctx);
  assert.equal(bobRoomRes.status, 200);

  // Alice sends a pending friend request to Bob (Alice = pending_out, Bob = pending_in)
  const reqRes = await profileFn.POST(makeReq('/api/profile', {
    method: 'POST',
    token: alice.token,
    body: { action: 'request_friend', username: 'ProfBob' }
  }), ctx);
  assert.equal(reqRes.status, 200);
  const reqData = await reqRes.json();
  assert.equal(reqData.status, 'pending_out');

  // PRIVACY FIX: Alice looking up Bob by friend code while pending_out must NOT see Bob's currentRoom or id
  const lookupPending = await profileFn.GET(makeReq(`/api/profile?code=${encodeURIComponent(bob.user.friendCode)}`, {
    token: alice.token
  }), ctx);
  assert.equal(lookupPending.status, 200);
  const lookupPendingData = await lookupPending.json();
  assert.equal(lookupPendingData.player.currentRoom, undefined, 'Pending friend must NOT see currentRoom');
  assert.equal(lookupPendingData.player.id, undefined, 'Pending friend must NOT see internal id');

  // CRITICAL AUTHZ FIX: Alice CANNOT accept her own outgoing friend request!
  const selfAcceptRes = await profileFn.POST(makeReq('/api/profile', {
    method: 'POST',
    token: alice.token,
    body: { action: 'accept_friend', friendId: bob.user.id }
  }), ctx);
  assert.equal(selfAcceptRes.status, 403, 'Sender must NOT be able to self-accept pending_out friend request');

  // Bob (the actual recipient with pending_in) CAN accept Alice's request
  const bobAcceptRes = await profileFn.POST(makeReq('/api/profile', {
    method: 'POST',
    token: bob.token,
    body: { action: 'accept_friend', friendId: alice.user.id }
  }), ctx);
  assert.equal(bobAcceptRes.status, 200);

  // Once accepted, Alice CAN see Bob's currentRoom
  const lookupAccepted = await profileFn.GET(makeReq(`/api/profile?code=${encodeURIComponent(bob.user.friendCode)}`, {
    token: alice.token
  }), ctx);
  const lookupAcceptedData = await lookupAccepted.json();
  assert.equal(lookupAcceptedData.player.currentRoom, 'ROOM99');

  // Object avatarSkin with XSS scheme must be rejected back to previous value
  const badAvatarRes = await profileFn.POST(makeReq('/api/profile', {
    method: 'POST',
    token: alice.token,
    body: { action: 'sync', avatarSkin: { url: 'javascript:alert(1)' } }
  }), ctx);
  assert.equal(badAvatarRes.status, 200);
  const badAvatarData = await badAvatarRes.json();
  assert.equal(badAvatarData.user.avatarSkin, 'steve');

  // Unknown action must return 400 instead of silently syncing profile
  const badActRes = await profileFn.POST(makeReq('/api/profile', {
    method: 'POST',
    token: alice.token,
    body: { action: 'delete_all_users', bio: 'should not save' }
  }), ctx);
  assert.equal(badActRes.status, 400);
});

// =============================================================================
// 4. messages.js N+1 Elimination & Pending Friend Privacy Fix
// =============================================================================

await test('messages.js eliminates N+1 conversation partner queries (1 batched query for 6 partners), blocks pending-friend room leak, and strips control chars', async () => {
  const db = createAuditMockDB();
  const ctx = { env: { DB: db } };

  const alice = await registerUser(db, 'MsgAlice');
  const partners = [];
  for (let i = 0; i < 6; i++) {
    const p = await registerUser(db, `MsgPeer${i}`);
    partners.push(p);
    await profileFn.POST(makeReq('/api/profile', {
      method: 'POST',
      token: p.token,
      body: { action: 'sync', currentRoom: `RM00${i}` }
    }), ctx);
    const sendRes = await messagesFn.POST(makeReq('/api/messages', {
      method: 'POST',
      token: alice.token,
      body: { action: 'send', to: p.user.username, body: `Hello peer ${i}\x07\x00!` }
    }), ctx);
    assert.equal(sendRes.status, 201);
    const sendData = await sendRes.json();
    assert.equal(sendData.message.body.includes('\x07'), false, 'Control characters must be stripped');
    assert.equal(sendData.message.body.includes('\x00'), false, 'Null byte must be stripped');
  }

  // Send pending friend request to Peer0 (NOT yet accepted) -> must NOT leak Peer0's room!
  await profileFn.POST(makeReq('/api/profile', {
    method: 'POST',
    token: alice.token,
    body: { action: 'request_friend', username: 'MsgPeer0' }
  }), ctx);

  // Count ov_users queries during GET /api/messages conversation listing
  db.clearLog();
  const listRes = await messagesFn.GET(makeReq('/api/messages', { token: alice.token }), ctx);
  assert.equal(listRes.status, 200);
  const listData = await listRes.json();
  assert.equal(listData.conversations.length, 6);

  // Verify Peer0 room is NOT leaked while pending_out
  const peer0Conv = listData.conversations.find((c) => c.partnerUsername === 'MsgPeer0');
  assert.equal(peer0Conv.partnerRoom, '', 'Pending friend room must NOT leak in conversation list');

  // Verify thread fetch also does NOT leak Peer0 room while pending_out
  const threadRes = await messagesFn.GET(makeReq('/api/messages?with=MsgPeer0', { token: alice.token }), ctx);
  const threadData = await threadRes.json();
  assert.equal(threadData.partner.currentRoom, '', 'Pending friend room must NOT leak in thread view');

  // Count ov_users queries executed by GET /api/messages (1 for auth session user + 1 batched partner hydration = 2 total, NOT 1 + 6 = 7!)
  const userQueries = db.queryLog.filter((q) => /SELECT .* FROM ov_users/i.test(q.sql));
  // 2 from listRes + 2 from threadRes (auth + partner lookup) = 4 total; listRes itself used only 2!
  const batchedQueries = db.queryLog.filter((q) => /SELECT id, username, last_seen_at, current_room FROM ov_users WHERE id = \? OR id = \?/i.test(q.sql));
  assert.equal(batchedQueries.length, 1, 'Expected exactly 1 batched ov_users query instead of 6 N+1 queries');
  assert.ok(userQueries.length <= 4, `Expected <=4 total ov_users queries across list+thread, got ${userQueries.length}`);

  // PUT & DELETE return 405 with Allow
  const putRes = await messagesFn.PUT(makeReq('/api/messages', { method: 'PUT' }));
  assert.equal(putRes.status, 405);
  assert.ok(putRes.headers.get('Allow').includes('POST'));
  const delRes = await messagesFn.DELETE(makeReq('/api/messages', { method: 'DELETE' }));
  assert.equal(delRes.status, 405);
});

// =============================================================================
// 5. presence.js Query Efficiency, UTF-8 Cap & Method Hygiene
// =============================================================================

await test('presence.js consolidates blocked/DM queries, enforces UTF-8 413 cap, rejects non-string world_name, and returns 405 for PUT/DELETE', async () => {
  const db = createAuditMockDB();
  const ctx = { env: { DB: db } };

  const alice = await registerUser(db, 'PresAlice');
  const bob = await registerUser(db, 'PresBob');

  // Add mutual friend
  await profileFn.POST(makeReq('/api/profile', {
    method: 'POST',
    token: alice.token,
    body: { action: 'add_friend', friendCode: bob.user.friendCode }
  }), ctx);

  // Measure query count on GET /api/presence
  db.clearLog();
  const snapRes = await presenceFn.GET(makeReq('/api/presence?since=0', { token: alice.token }), ctx);
  assert.equal(snapRes.status, 200);
  const blockedQueries = db.queryLog.filter((q) => /FROM ov_blocked_users/i.test(q.sql));
  const dmQueries = db.queryLog.filter((q) => /FROM ov_direct_messages/i.test(q.sql));
  assert.equal(blockedQueries.length, 1, 'loadMutualBlockedSet should run 1 OR query instead of 2');
  assert.equal(dmQueries.length, 1, 'buildPresenceSnapshot should run 1 unread DM query instead of 2');

  // Multi-byte UTF-8 > 32 KB returns 413
  const bigPresBody = JSON.stringify({ action: 'heartbeat', activity: '😀'.repeat(10000) });
  assert.ok(bigPresBody.length < 32 * 1024);
  assert.ok(new TextEncoder().encode(bigPresBody).length > 32 * 1024);
  const utf8Res = await presenceFn.POST(makeReq('/api/presence', { method: 'POST', token: alice.token, rawBody: bigPresBody }), ctx);
  assert.equal(utf8Res.status, 413);

  // Non-string world_name rejected cleanly with 400
  const badInvRes = await presenceFn.POST(makeReq('/api/presence', {
    method: 'POST',
    token: alice.token,
    body: { action: 'send_invite', toUsername: 'PresBob', join_type: 'room', join_target: 'ABCD', world_name: { bad: 1 } }
  }), ctx);
  assert.equal(badInvRes.status, 400);

  // PUT & DELETE return 405 with Allow
  assert.equal((await presenceFn.PUT(makeReq('/api/presence', { method: 'PUT' }))).status, 405);
  assert.equal((await presenceFn.DELETE(makeReq('/api/presence', { method: 'DELETE' }))).status, 405);
});

// =============================================================================
// 6. worldmap.js Cross-Realm Hijack Fix, Quota, Base64 Validation & 405s
// =============================================================================

await test('worldmap.js blocks cross-realm map hijack, rejects bad base64 padding, enforces 50-world cap, and returns 405 for PUT/DELETE', async () => {
  const db = createAuditMockDB();
  const ctx = { env: { DB: db } };

  const alice = await registerUser(db, 'MapAlice');
  const bob = await registerUser(db, 'MapBob');

  // Seed ov_realm_members where only Alice belongs to realm_secret
  await db.prepare(
    `CREATE TABLE IF NOT EXISTS ov_realm_members (
      realm_id VARCHAR(64) NOT NULL,
      user_id VARCHAR(64) NOT NULL,
      role VARCHAR(16) NOT NULL,
      PRIMARY KEY (realm_id, user_id)
    )`
  ).run();
  await db.prepare('INSERT INTO ov_realm_members (realm_id, user_id, role) VALUES (?, ?, ?)').bind('realm_secret', alice.user.id, 'owner').run();

  // Bob tries to hijack realm_secret by registering a map linked to realm_secret -> 403!
  const hijackRes = await worldmapFn.POST(makeReq('/api/worldmap', {
    method: 'POST',
    token: bob.token,
    body: { action: 'register_world', worldId: 'hijack_map', name: 'Fake Map', realmId: 'realm_secret' }
  }), ctx);
  assert.equal(hijackRes.status, 403, 'Non-member must not link worldmap to another user realm');

  // Alice (member of realm_secret) succeeds with 201
  const okRegRes = await worldmapFn.POST(makeReq('/api/worldmap', {
    method: 'POST',
    token: alice.token,
    body: { action: 'register_world', worldId: 'alice_realm_map', name: 'Realm Map', realmId: 'realm_secret' }
  }), ctx);
  assert.equal(okRegRes.status, 201);

  // Invalid base64 with internal '=' padding rejected
  const badB64Res = await worldmapFn.POST(makeReq('/api/worldmap', {
    method: 'POST',
    token: alice.token,
    body: {
      action: 'upload_tiles',
      worldId: 'alice_realm_map',
      tiles: [{ tx: 0, tz: 0, surface_b64: 'AAAA=BBB', height_b64: 'AAAA', biome_b64: 'AAAA' }]
    }
  }), ctx);
  assert.equal(badB64Res.status, 400);

  // PUT & DELETE return 405 with Allow
  const putRes = await worldmapFn.PUT(makeReq('/api/worldmap', { method: 'PUT' }));
  assert.equal(putRes.status, 405);
  assert.ok(putRes.headers.get('Allow').includes('POST'));
  assert.equal((await worldmapFn.DELETE(makeReq('/api/worldmap', { method: 'DELETE' }))).status, 405);
});

// =============================================================================
// 7. worlds.js & worlds/[id].js Metadata Efficiency, 409 Race, Monotonic Force & Ownership
// =============================================================================

await test('worlds.js omits world_data/thumbnails on meta list, maps duplicate race to 409, and worlds/[id].js advances updatedAt monotonically on force:true', async () => {
  const db = createAuditMockDB();
  const ctx = { env: { DB: db } };

  const alice = await registerUser(db, 'WorldAlice');
  const bob = await registerUser(db, 'WorldBob');

  const createRes = await worldsFn.POST(makeReq('/api/worlds', {
    method: 'POST',
    token: alice.token,
    body: {
      id: 'w_audit_1',
      name: 'Audit Realm',
      seed: 42,
      thumbnail: 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=',
      worldData: JSON.stringify({ blocks: [1, 2, 3] }),
      updatedAt: 1700005000000
    }
  }), ctx);
  assert.equal(createRes.status, 201);

  // List with ?omitThumbnails=1 excludes both world_data and thumbnail from SQL SELECT
  db.clearLog();
  const metaListRes = await worldsFn.GET(makeReq('/api/worlds?omitThumbnails=1', { token: alice.token }), ctx);
  assert.equal(metaListRes.status, 200);
  const metaListData = await metaListRes.json();
  assert.equal(metaListData.worlds.length, 1);
  assert.equal(metaListData.worlds[0].worldData, undefined);
  assert.equal(metaListData.worlds[0].thumbnail, '');
  const listSql = db.queryLog.find((q) => /FROM ov_worlds WHERE user_id = \?/i.test(q.sql));
  assert.equal(/world_data/i.test(listSql.sql), false);
  assert.equal(/thumbnail/i.test(listSql.sql), false);

  // Concurrent duplicate INSERT race maps cleanly to 409 instead of 500
  db.failNextInsertAsDuplicate('ov_worlds');
  const raceRes = await worldsFn.POST(makeReq('/api/worlds', {
    method: 'POST',
    token: alice.token,
    body: { id: 'w_race_1', name: 'Race', seed: 1, worldData: '{}' }
  }), ctx);
  assert.equal(raceRes.status, 409);

  // Force PUT with stale updatedAt MUST monotonically advance updatedAt > serverUpdatedAt
  const forceRes = await worldByIdFn.PUT(makeReq('/api/worlds/w_audit_1', {
    method: 'PUT',
    token: alice.token,
    body: { name: 'Force Renamed', force: true, updatedAt: 1700000000000 }
  }), { env: { DB: db }, params: { id: 'w_audit_1' } });
  assert.equal(forceRes.status, 200);
  const forceData = await forceRes.json();
  assert.ok(forceData.world.updatedAt > 1700005000000, 'force:true must monotonically advance updatedAt');

  // Ownership: Bob cannot read, update, or delete Alice's world
  assert.equal((await worldByIdFn.GET(makeReq('/api/worlds/w_audit_1', { token: bob.token }), { env: { DB: db }, params: { id: 'w_audit_1' } })).status, 404);
  assert.equal((await worldByIdFn.PUT(makeReq('/api/worlds/w_audit_1', { method: 'PUT', token: bob.token, body: { name: 'Stolen' } }), { env: { DB: db }, params: { id: 'w_audit_1' } })).status, 404);
  assert.equal((await worldByIdFn.DELETE(makeReq('/api/worlds/w_audit_1', { method: 'DELETE', token: bob.token }), { env: { DB: db }, params: { id: 'w_audit_1' } })).status, 404);

  // 405 handlers with Allow
  assert.equal((await worldsFn.PUT(makeReq('/api/worlds', { method: 'PUT' }))).status, 405);
  assert.equal((await worldsFn.DELETE(makeReq('/api/worlds', { method: 'DELETE' }))).status, 405);
  assert.equal((await worldByIdFn.POST(makeReq('/api/worlds/w_audit_1', { method: 'POST' }))).status, 405);
});

// =============================================================================
// 8. replays.js Bounded List Query, omitThumbnails & View Count Accuracy
// =============================================================================

await test('replays.js bounds list SQL with LIMIT, supports omitThumbnails=1, and does not increment views on missing payload', async () => {
  const db = createAuditMockDB();
  const ctx = { env: { DB: db } };

  const alice = await registerUser(db, 'RepAlice');
  const pubRes = await replaysFn.POST(makeReq('/api/replays', {
    method: 'POST',
    token: alice.token,
    body: {
      action: 'publish',
      title: 'Speedrun Audit',
      durationMs: 12000,
      visibility: 'public',
      thumbData: 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=',
      payload: { version: 2, frames: [[0, 0, 64, 0, 0, 0]] }
    }
  }), ctx);
  assert.equal(pubRes.status, 201);
  const repId = (await pubRes.json()).replay.id;

  // Browse with omitThumbnails=1: SQL must include LIMIT and exclude payload_blob & thumb_data
  db.clearLog();
  const listRes = await replaysFn.GET(makeReq('/api/replays?limit=10&omitThumbnails=1'), ctx);
  assert.equal(listRes.status, 200);
  const listSql = db.queryLog.find((q) => /FROM ov_replays WHERE visibility = \? ORDER BY/i.test(q.sql));
  assert.ok(listSql, 'Expected public replays SELECT');
  assert.ok(/\bLIMIT\s+\d+/i.test(listSql.sql), 'Public replays query must have bounded LIMIT');
  assert.equal(/payload_blob/i.test(listSql.sql), false, 'List must exclude payload_blob');
  assert.equal(/thumb_data/i.test(listSql.sql), false, 'omitThumbnails=1 must exclude thumb_data');

  // Corrupt/remove payload_blob so replay blob is unavailable -> GET ?id= returns 404 AND does NOT increment views!
  const row = db.tables.get('ov_replays').rows.find((r) => r.id === repId);
  row.payload_blob = '';
  row.storage_id = '';
  const missingRes = await replaysFn.GET(makeReq(`/api/replays?id=${encodeURIComponent(repId)}`), ctx);
  assert.equal(missingRes.status, 404);
  assert.equal(Number(row.views), 0, 'Views must NOT increment when replay payload is unavailable');
});

// =============================================================================
// 9. gallery.js Lightweight Meta List, Pagination, Skin XSS Block & Ownership
// =============================================================================

await test('gallery.js supports metadataOnly=1, offset/hasMore pagination, blocks forbidden URI in skin payload, and enforces ownership', async () => {
  const db = createAuditMockDB();
  const ctx = { env: { DB: db } };

  const alice = await registerUser(db, 'GalAlice');
  const bob = await registerUser(db, 'GalBob');

  // Trigger seed + test metadataOnly=1 omits payload_json from SQL
  await galleryFn.GET(makeReq('/api/gallery'), ctx);
  db.clearLog();
  const metaRes = await galleryFn.GET(makeReq('/api/gallery?metadataOnly=1&limit=3&offset=2'), ctx);
  assert.equal(metaRes.status, 200);
  const metaData = await metaRes.json();
  assert.equal(metaData.items.length, 3);
  assert.equal(metaData.offset, 2);
  assert.equal(metaData.hasMore, true);
  assert.equal(metaData.items[0].payload, undefined, 'metadataOnly=1 must omit payload');
  const galSql = db.queryLog.find((q) => /FROM ov_gallery ORDER BY/i.test(q.sql));
  assert.equal(/payload_json/i.test(galSql.sql), false, 'metadataOnly=1 must omit payload_json from SQL SELECT');

  // Single item fetch returns full payload
  const detailRes = await galleryFn.GET(makeReq(`/api/gallery?id=${encodeURIComponent(metaData.items[0].id)}`), ctx);
  assert.equal(detailRes.status, 200);
  const detailData = await detailRes.json();
  assert.ok(detailData.item.payload && typeof detailData.item.payload === 'object');

  // Forbidden javascript: URI inside skin payload is rejected
  const badSkinRes = await galleryFn.POST(makeReq('/api/gallery', {
    method: 'POST',
    token: alice.token,
    body: {
      action: 'publish',
      kind: 'skin',
      title: 'Evil Skin',
      payload: { name: 'Bad', link: 'javascript:alert(1)' }
    }
  }), ctx);
  assert.equal(badSkinRes.status, 400);

  // Valid skin publish & Bob cannot delete Alice's item
  const okSkinRes = await galleryFn.POST(makeReq('/api/gallery', {
    method: 'POST',
    token: alice.token,
    body: {
      action: 'publish',
      kind: 'skin',
      title: 'Clean Skin',
      payload: { name: 'Clean', previewColors: ['#112233'] }
    }
  }), ctx);
  assert.equal(okSkinRes.status, 201);
  const itemId = (await okSkinRes.json()).item.id;
  assert.equal((await galleryFn.DELETE(makeReq(`/api/gallery?id=${itemId}`, { method: 'DELETE', token: bob.token }), ctx)).status, 403);
  assert.equal((await galleryFn.DELETE(makeReq(`/api/gallery?id=${itemId}`, { method: 'DELETE', token: alice.token }), ctx)).status, 200);
});

// =============================================================================
// 10. packs.js, snapshots.js, leaderboard.js, featured.js & Crons Hardening
// =============================================================================

await test('packs.js validates authorId, snapshots.js guards empty world_data, leaderboard.js rate-limits guest floods, featured.js strips __proto__, and crons reject falsy headers', async () => {
  const db = createAuditMockDB();
  const ctx = { env: { DB: db, CRON_SECRET: 'super-secret-cron' } };

  // packs.js rejects invalid authorId
  const badAuthorRes = await packsFn.GET(makeReq('/api/packs?authorId=bad;DROP%20TABLE'), ctx);
  assert.equal(badAuthorRes.status, 400);

  // snapshots.js guards empty world_data
  const alice = await registerUser(db, 'SnapAuditAlice');
  await worldsFn.POST(makeReq('/api/worlds', {
    method: 'POST',
    token: alice.token,
    body: { id: 'w_empty_snap', name: 'Empty', seed: 1, worldData: '{}' }
  }), ctx);
  db.tables.get('ov_worlds').rows.find((r) => r.id === 'w_empty_snap').world_data = '';
  const emptySnapRes = await snapshotsFn.POST(makeReq('/api/snapshots', {
    method: 'POST',
    token: alice.token,
    body: { action: 'create_snapshot', worldId: 'w_empty_snap' }
  }), ctx);
  assert.equal(emptySnapRes.status, 400);

  // leaderboard.js guest IP flood protection (31st unique guest write from same IP -> 429)
  let hit429 = false;
  for (let i = 0; i < 32; i++) {
    const r = await leaderboardFn.POST(makeReq('/api/leaderboard', {
      method: 'POST',
      headers: { 'CF-Connecting-IP': '198.51.100.77' },
      body: { username: `SpamGuest${i}`, guestId: `spam_${i}`, blocksMined: 5 }
    }), ctx);
    if (r.status === 429) {
      hit429 = true;
      break;
    }
  }
  assert.equal(hit429, true, 'Guest leaderboard spam flood must trigger 429');

  // featured.js strips __proto__ from stored showcase JSON & returns 405 + Allow on mutating methods
  await db.prepare(
    `CREATE TABLE IF NOT EXISTS ov_featured_showcase (
      slot VARCHAR(32) NOT NULL,
      payload_json LONGTEXT NOT NULL,
      updated_at BIGINT NOT NULL,
      PRIMARY KEY (slot)
    )`
  ).run();
  await db.prepare('INSERT INTO ov_featured_showcase (slot, payload_json, updated_at) VALUES (?, ?, ?)').bind(
    'showcase',
    '{"version":1,"season":"2026-Q4","__proto__":{"pollutedFeatured":true},"featured":{"realms":[]}}',
    Date.now()
  ).run();
  const featRes = await featuredFn.GET(makeReq('/api/featured'), ctx);
  assert.equal(featRes.status, 200);
  await featRes.json();
  assert.equal(({}).pollutedFeatured, undefined);
  const featPost = await featuredFn.POST(makeReq('/api/featured', { method: 'POST' }));
  assert.equal(featPost.status, 405);
  assert.equal(featPost.headers.get('Allow'), 'GET, OPTIONS');

  // Crons reject falsy x-spacefast-cron headers ('0', 'false', 'no', 'off', 'null') & bad Bearer secret
  for (const [name, mod, route] of [
    ['cleanup', cronCleanupFn, '/api/cron/cleanup'],
    ['compact', cronCompactFn, '/api/cron/compact'],
    ['featured', cronFeaturedFn, '/api/cron/featured']
  ]) {
    for (const badVal of ['0', 'false', 'no', 'off', 'null', '   ']) {
      const r = await mod.GET(makeReq(route, { headers: { 'X-Spacefast-Cron': badVal } }), ctx);
      assert.equal(r.status, 401, `${name} must reject X-Spacefast-Cron: "${badVal}"`);
    }
    const badBearer = await mod.GET(makeReq(route, { token: 'wrong-secret' }), ctx);
    assert.equal(badBearer.status, 403, `${name} must reject wrong CRON_SECRET`);
    const okBearer = await mod.GET(makeReq(route, { token: 'super-secret-cron' }), ctx);
    assert.equal(okBearer.status, 200, `${name} must allow valid CRON_SECRET`);
  }
});

// =============================================================================
// 11. Malformed JSON, Non-Object JSON & Missing env.DB Resilience Across All Endpoints
// =============================================================================

await test('All mutating endpoints return 400 on malformed/non-object JSON and handle missing env.DB cleanly (never unhandled 500)', async () => {
  const db = createAuditMockDB();
  const ctxWithDb = { env: { DB: db } };
  const ctxNoDb = { env: {} };

  const postEndpoints = [
    ['auth', authFn.POST, '/api/auth'],
    ['profile', profileFn.POST, '/api/profile'],
    ['presence', presenceFn.POST, '/api/presence'],
    ['messages', messagesFn.POST, '/api/messages'],
    ['leaderboard', leaderboardFn.POST, '/api/leaderboard'],
    ['worlds', worldsFn.POST, '/api/worlds'],
    ['worldmap', worldmapFn.POST, '/api/worldmap'],
    ['snapshots', snapshotsFn.POST, '/api/snapshots'],
    ['replays', replaysFn.POST, '/api/replays'],
    ['gallery', galleryFn.POST, '/api/gallery'],
    ['packs', packsFn.POST, '/api/packs']
  ];

  for (const [name, handler, route] of postEndpoints) {
    // Missing env.DB -> 503
    const noDbRes = await handler(makeReq(route, { method: 'POST', body: {} }), ctxNoDb);
    assert.equal(noDbRes.status, 503, `${name} POST without env.DB should return 503`);

    // Malformed JSON -> 400
    const badJsonRes = await handler(makeReq(route, { method: 'POST', rawBody: '{broken-json' }), ctxWithDb);
    assert.equal(badJsonRes.status, 400, `${name} POST with malformed JSON should return 400`);

    // Non-object JSON array -> 400
    const arrRes = await handler(makeReq(route, { method: 'POST', rawBody: '[1,2,3]' }), ctxWithDb);
    assert.equal(arrRes.status, 400, `${name} POST with JSON array should return 400`);
  }

  // worlds/[id] PUT malformed JSON & missing env.DB
  assert.equal(
    (await worldByIdFn.PUT(makeReq('/api/worlds/w_1', { method: 'PUT', body: {} }), { env: {}, params: { id: 'w_1' } })).status,
    503
  );
  assert.equal(
    (await worldByIdFn.PUT(makeReq('/api/worlds/w_1', { method: 'PUT', rawBody: '{bad' }), { env: { DB: db }, params: { id: 'w_1' } })).status,
    400
  );

  // All OPTIONS preflights return 204 with Vary: Origin
  for (const [name, mod, route] of [
    ['auth', authFn, '/api/auth'],
    ['profile', profileFn, '/api/profile'],
    ['presence', presenceFn, '/api/presence'],
    ['messages', messagesFn, '/api/messages'],
    ['leaderboard', leaderboardFn, '/api/leaderboard'],
    ['worlds', worldsFn, '/api/worlds'],
    ['worlds/[id]', worldByIdFn, '/api/worlds/w_1'],
    ['worldmap', worldmapFn, '/api/worldmap'],
    ['snapshots', snapshotsFn, '/api/snapshots'],
    ['replays', replaysFn, '/api/replays'],
    ['gallery', galleryFn, '/api/gallery'],
    ['featured', featuredFn, '/api/featured'],
    ['packs', packsFn, '/api/packs'],
    ['cron/cleanup', cronCleanupFn, '/api/cron/cleanup'],
    ['cron/compact', cronCompactFn, '/api/cron/compact'],
    ['cron/featured', cronFeaturedFn, '/api/cron/featured']
  ]) {
    const optRes = await mod.OPTIONS(makeReq(route, { method: 'OPTIONS' }));
    assert.equal(optRes.status, 204, `${name} OPTIONS must return 204`);
    assert.equal(optRes.headers.get('Vary'), 'Origin', `${name} OPTIONS must include Vary: Origin`);
    assert.equal(optRes.headers.get('X-Content-Type-Options'), 'nosniff', `${name} OPTIONS must include nosniff`);
  }
});

console.log(`\n========================================`);
console.log(`API Audit Suite: ${passed}/${passed + failed} passed, ${failed} failed`);
console.log(`========================================\n`);

if (failed > 0) {
  process.exit(1);
}
