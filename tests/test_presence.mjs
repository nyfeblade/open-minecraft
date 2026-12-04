#!/usr/bin/env node
/**
 * OpenVoxel — Live Presence, Friend Activity, World Invites & Instant Push DM Test Suite
 *
 * Tests:
 *  1. MySQL-compatible schema creation (ov_presence, ov_world_invites)
 *  2. Heartbeat updates, strict enum/length/safety validation, & offline clearing
 *  3. Invisible privacy enforcement (hidden from mutual friends & everyone)
 *  4. Friend-only visibility (strangers & one-way pending friendships cannot enumerate presence or join codes)
 *  5. Mutual blocklist enforcement in both directions on presence, invites, and DM push deltas
 *  6. World invite lifecycle: send, 15-min TTL, server moderation, accept/decline, non-recipient 403, expiry 410, 10/min rate limit
 *  7. Unread DM count & latest DM delta payload via GET /api/presence?since=<ms>
 *  8. SSE burst stream framing (text/event-stream, retry, id, event: presence|invite|dm|reconnect, live mid-stream push)
 *  9. Strict allowlist CORS, Origin/Sec-Fetch-Site CSRF rejection, security headers, 413 body cap, generic 500, 503 missing DB
 * 10. Client MC.Presence module: no external URLs, activity derivation, XSS escaping in badges/toasts/modal,
 *     adaptive SSE + visibilitychange pause/resume, 15s polling fallback, pagehide offline beacon, toast actions
 *
 * Usage: node tests/test_presence.mjs
 */

import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';

import * as authFn from '../functions/api/auth.js';
import * as messagesFn from '../functions/api/messages.js';
import * as presenceFn from '../functions/api/presence.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT = path.resolve(__dirname, '..');
const SRC = path.join(ROOT, 'src');

// =============================================================================
// Minimal MySQL-Compatible D1 Mock (env.DB) — rejects SQLite-only syntax
// =============================================================================

function createMockMySqlDB() {
  const tables = new Map();

  function assertMySqlCompatible(sql) {
    if (/\bAUTOINCREMENT\b/i.test(sql)) throw new Error(`SQLite-only AUTOINCREMENT forbidden: ${sql}`);
    if (/\bINSERT\s+OR\s+REPLACE\b/i.test(sql)) throw new Error(`SQLite-only INSERT OR REPLACE forbidden: ${sql}`);
    if (/\bstrftime\s*\(/i.test(sql)) throw new Error(`SQLite-only strftime() forbidden: ${sql}`);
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

      const inM = s.match(/^([A-Za-z0-9_.]+)\s+IN\s*\((.+)\)$/i);
      if (inM) {
        const col = inM[1].trim();
        const vals = splitTopLevel(inM[2], ',').map((tok) => parseLiteral(tok, params, cursor));
        return (row) => {
          const lhs = resolveCol(row, col);
          return vals.some((v) => lhs === v || (typeof lhs === 'number' && typeof v === 'number' && lhs === v));
        };
      }

      const m = s.match(/^([A-Za-z0-9_.]+)\s*(=|!=|<>|>=|<=|>|<)\s*(.+)$/);
      if (!m) throw new Error(`Unsupported WHERE clause: ${s}`);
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

    return tokenizeExpr(whereSql.trim());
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
          }
        }
        tables.set(tableName, { pk, uniques, rows: [] });
      }
      return { results: [], success: true };
    }

    const insertMatch = sql.match(
      /^INSERT INTO\s+([A-Za-z0-9_]+)\s*\(([^)]+)\)\s*VALUES\s*\(([^)]+)\)(?:\s+ON DUPLICATE KEY UPDATE\s+(.+))?$/i
    );
    if (insertMatch) {
      const tbl = tables.get(insertMatch[1]);
      if (!tbl) throw new Error(`Missing table ${insertMatch[1]}`);
      const cols = insertMatch[2].split(',').map((c) => c.trim());
      const vals = splitTopLevel(insertMatch[3], ',').map((tok) => parseLiteral(tok, params, cursor));
      const newRow = {};
      cols.forEach((c, i) => { newRow[c] = vals[i]; });

      const conflictIdx = tbl.rows.findIndex((r) => {
        if (tbl.pk.length > 0 && tbl.pk.every((k) => r[k] === newRow[k])) return true;
        return tbl.uniques.some((u) => u.every((k) => r[k] === newRow[k]));
      });

      if (conflictIdx !== -1) {
        if (!insertMatch[4]) throw new Error(`Duplicate key on ${insertMatch[1]}`);
        const sets = splitTopLevel(insertMatch[4], ',');
        const target = tbl.rows[conflictIdx];
        for (const s of sets) {
          const sm = s.match(/^([A-Za-z0-9_]+)\s*=\s*(.+)$/);
          if (!sm) continue;
          const col = sm[1].trim();
          const rhs = sm[2].trim();
          const valFn = rhs.match(/^VALUES\s*\(([A-Za-z0-9_]+)\)$/i);
          target[col] = valFn ? newRow[valFn[1].trim()] : parseLiteral(rhs, params, cursor);
        }
      } else {
        tbl.rows.push(newRow);
      }
      return { results: [], success: true };
    }

    const updateMatch = sql.match(/^UPDATE\s+([A-Za-z0-9_]+)\s+SET\s+(.+?)(?:\s+WHERE\s+(.+))?$/i);
    if (updateMatch) {
      const tbl = tables.get(updateMatch[1]);
      if (!tbl) throw new Error(`Missing table ${updateMatch[1]}`);
      const sets = splitTopLevel(updateMatch[2], ',').map((s) => {
        const sm = s.match(/^([A-Za-z0-9_]+)\s*=\s*(.+)$/);
        return { col: sm[1].trim(), val: parseLiteral(sm[2], params, cursor) };
      });
      const pred = makeWherePredicate(updateMatch[3], params, cursor);
      for (const row of tbl.rows) {
        if (pred(row)) {
          for (const st of sets) row[st.col] = st.val;
        }
      }
      return { results: [], success: true };
    }

    const deleteMatch = sql.match(/^DELETE FROM\s+([A-Za-z0-9_]+)(?:\s+WHERE\s+(.+))?$/i);
    if (deleteMatch) {
      const tbl = tables.get(deleteMatch[1]);
      if (!tbl) throw new Error(`Missing table ${deleteMatch[1]}`);
      const pred = makeWherePredicate(deleteMatch[2], params, cursor);
      tbl.rows = tbl.rows.filter((r) => !pred(r));
      return { results: [], success: true };
    }

    const selectMatch = sql.match(
      /^SELECT\s+(.+?)\s+FROM\s+([A-Za-z0-9_]+)(?:\s+WHERE\s+(.+?))?(?:\s+ORDER BY\s+(.+?))?(?:\s+LIMIT\s+(\d+))?$/i
    );
    if (selectMatch) {
      const colsRaw = selectMatch[1].trim();
      const tbl = tables.get(selectMatch[2]);
      if (!tbl) throw new Error(`Missing table ${selectMatch[2]}`);
      const pred = makeWherePredicate(selectMatch[3], params, cursor);
      let matched = tbl.rows.filter(pred).map((r) => ({ ...r }));

      if (/^COUNT\(\*\)\s+AS\s+([A-Za-z0-9_]+)$/i.test(colsRaw)) {
        const alias = colsRaw.match(/^COUNT\(\*\)\s+AS\s+([A-Za-z0-9_]+)$/i)[1];
        return { results: [{ [alias]: matched.length }], success: true };
      }

      if (selectMatch[4]) {
        const orderSpec = selectMatch[4].trim().split(/\s+/);
        const oCol = orderSpec[0];
        const desc = (orderSpec[1] || 'ASC').toUpperCase() === 'DESC';
        matched.sort((a, b) => {
          const av = a[oCol];
          const bv = b[oCol];
          if (av === bv) return 0;
          return desc ? (av < bv ? 1 : -1) : (av < bv ? -1 : 1);
        });
      }

      if (selectMatch[5]) {
        matched = matched.slice(0, Number(selectMatch[5]));
      }

      return { results: matched, success: true };
    }

    throw new Error(`Unsupported SQL in mock DB: ${sql}`);
  }

  return {
    _tables: tables,
    prepare(sql) {
      let bound = [];
      return {
        bind(...args) {
          bound = args;
          return this;
        },
        async run() {
          return execute(sql, bound);
        },
        async all() {
          return execute(sql, bound);
        },
        async first() {
          const res = execute(sql, bound);
          return res.results.length > 0 ? res.results[0] : null;
        }
      };
    }
  };
}

// =============================================================================
// Minimal DOM Mock for Testing Client UI, XSS Escaping & Visibility Events
// =============================================================================

function createMockDom() {
  const elementsById = new Map();
  const docListeners = new Map();
  const winListeners = new Map();

  function makeEl(tagName) {
    const el = {
      tagName: String(tagName || 'div').toUpperCase(),
      id: '',
      className: '',
      _innerHTML: '',
      textContent: '',
      value: '',
      children: [],
      parentNode: null,
      isConnected: true,
      attributes: Object.create(null),
      listeners: new Map(),
      style: {},
      setAttribute(k, v) {
        this.attributes[k] = String(v);
        if (k === 'id') {
          this.id = String(v);
          elementsById.set(this.id, this);
        }
      },
      getAttribute(k) {
        return Object.prototype.hasOwnProperty.call(this.attributes, k) ? this.attributes[k] : null;
      },
      appendChild(child) {
        child.parentNode = this;
        child.isConnected = true;
        if (child.id) elementsById.set(child.id, child);
        this.children.push(child);
        return child;
      },
      removeChild(child) {
        const idx = this.children.indexOf(child);
        if (idx !== -1) this.children.splice(idx, 1);
        child.parentNode = null;
        child.isConnected = false;
        if (child.id && elementsById.get(child.id) === child) elementsById.delete(child.id);
        return child;
      },
      addEventListener(type, fn) {
        if (!this.listeners.has(type)) this.listeners.set(type, []);
        this.listeners.get(type).push(fn);
      },
      removeEventListener(type, fn) {
        const arr = this.listeners.get(type);
        if (!arr) return;
        const idx = arr.indexOf(fn);
        if (idx !== -1) arr.splice(idx, 1);
      },
      dispatchClickOnButton(attrName, attrVal) {
        const fakeBtn = {
          getAttribute(k) { return k === attrName ? attrVal : null; },
          closest(sel) { return sel === 'button' ? fakeBtn : null; }
        };
        const ev = { target: fakeBtn };
        for (const fn of (this.listeners.get('click') || []).slice()) fn(ev);
      },
      querySelector(sel) {
        if (sel.startsWith('#')) {
          return elementsById.get(sel.slice(1)) || null;
        }
        return null;
      }
    };
    Object.defineProperty(el, 'innerHTML', {
      get() { return el._innerHTML; },
      set(val) { el._innerHTML = String(val || ''); }
    });
    Object.defineProperty(el, 'id', {
      get() { return el._id || ''; },
      set(val) {
        if (el._id && elementsById.get(el._id) === el) elementsById.delete(el._id);
        el._id = String(val || '');
        if (el._id) elementsById.set(el._id, el);
      }
    });
    return el;
  }

  const head = makeEl('head');
  const body = makeEl('body');
  const documentElement = makeEl('html');
  documentElement.appendChild(head);
  documentElement.appendChild(body);

  const doc = {
    visibilityState: 'visible',
    hidden: false,
    head,
    body,
    documentElement,
    createElement(tag) {
      const e = makeEl(tag);
      e.ownerDocument = doc;
      return e;
    },
    getElementById(id) {
      return elementsById.get(id) || null;
    },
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
    setVisibility(stateStr) {
      this.visibilityState = stateStr;
      this.hidden = stateStr === 'hidden';
      for (const fn of (docListeners.get('visibilitychange') || []).slice()) fn({});
    }
  };

  const storageMap = new Map();
  const win = {
    document: doc,
    localStorage: {
      getItem(k) { return storageMap.has(k) ? storageMap.get(k) : null; },
      setItem(k, v) { storageMap.set(k, String(v)); },
      removeItem(k) { storageMap.delete(k); }
    },
    navigator: {},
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
    dispatchEvent(type) {
      for (const fn of (winListeners.get(type) || []).slice()) fn({});
    }
  };

  return { doc, win };
}

// =============================================================================
// HTTP Request Helpers
// =============================================================================

function makeReq(url, opts = {}) {
  const headers = new Headers(opts.headers || {});
  if (opts.token) headers.set('Authorization', `Bearer ${opts.token}`);
  if (opts.origin !== undefined) {
    if (opts.origin !== null) headers.set('Origin', opts.origin);
  } else if ((opts.method || 'GET') !== 'GET') {
    headers.set('Origin', 'https://openvoxel.space.fast');
  }
  const init = {
    method: opts.method || 'GET',
    headers,
    signal: opts.signal
  };
  if (opts.body !== undefined) {
    headers.set('Content-Type', 'application/json');
    init.body = typeof opts.body === 'string' ? opts.body : JSON.stringify(opts.body);
  }
  return new Request(url, init);
}

async function registerUser(db, username, password = 'StrongPassword123!') {
  const ctx = { env: { DB: db } };
  const req = makeReq('https://openvoxel.space.fast/api/auth', {
    method: 'POST',
    body: { action: 'register', username, password }
  });
  const res = await authFn.POST(req, ctx);
  const data = await res.json();
  assert.equal(res.status, 201, `register ${username} failed: ${JSON.stringify(data)}`);
  return { user: data.user, token: data.token };
}

async function makeMutualFriends(db, userAId, userBId, status = 'accepted') {
  const now = Date.now();
  await db.prepare(
    `CREATE TABLE IF NOT EXISTS ov_friends (
      user_id VARCHAR(64) NOT NULL,
      friend_id VARCHAR(64) NOT NULL,
      status VARCHAR(16) NOT NULL DEFAULT 'accepted',
      created_at BIGINT NOT NULL,
      PRIMARY KEY (user_id, friend_id)
    )`
  ).run();
  await db.prepare(
    'INSERT INTO ov_friends (user_id, friend_id, status, created_at) VALUES (?, ?, ?, ?)'
  ).bind(userAId, userBId, status, now).run();
  await db.prepare(
    'INSERT INTO ov_friends (user_id, friend_id, status, created_at) VALUES (?, ?, ?, ?)'
  ).bind(userBId, userAId, status, now).run();
}

async function blockUser(db, blockerId, targetId, targetName = '') {
  await db.prepare(
    'INSERT INTO ov_blocked_users (user_id, blocked_user_id, blocked_username, created_at) VALUES (?, ?, ?, ?)'
  ).bind(blockerId, targetId, targetName, Date.now()).run();
}

async function unblockUser(db, blockerId, targetId) {
  await db.prepare(
    'DELETE FROM ov_blocked_users WHERE user_id = ? AND blocked_user_id = ?'
  ).bind(blockerId, targetId).run();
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
    console.error(`        ${err && err.stack ? err.stack : err}`);
  }
}

console.log('\nOpenVoxel Presence, Invites & Instant Push DM Test Suite\n');

// -----------------------------------------------------------------------------
// 1. Heartbeat, Validation & Invisible Privacy
// -----------------------------------------------------------------------------

await test('1. Heartbeat updates presence & enforces strict enum/field validation', async () => {
  authFn.resetAuthRateLimits();
  presenceFn.resetPresenceRateLimits();
  const db = createMockMySqlDB();
  const ctx = { env: { DB: db } };

  const alice = await registerUser(db, 'AlicePres');

  // Unauthenticated rejected with 401
  const unauthRes = await presenceFn.GET(makeReq('https://openvoxel.space.fast/api/presence'), ctx);
  assert.equal(unauthRes.status, 401);

  // Valid heartbeat
  const hbRes = await presenceFn.POST(makeReq('https://openvoxel.space.fast/api/presence', {
    method: 'POST',
    token: alice.token,
    body: {
      action: 'heartbeat',
      status: 'in_world',
      activity_text: 'In Survival · Day 4',
      world_mode: 'survival',
      day_num: 4,
      join_type: 'room',
      join_target: 'ABCD',
      visibility: 'friends'
    }
  }), ctx);
  assert.equal(hbRes.status, 200);
  const hbData = await hbRes.json();
  assert.equal(hbData.ok, true);
  assert.equal(hbData.presence.status, 'in_world');
  assert.equal(hbData.presence.activityText, 'In Survival · Day 4');
  assert.equal(hbData.presence.worldMode, 'survival');
  assert.equal(hbData.presence.dayNum, 4);
  assert.equal(hbData.presence.joinType, 'room');
  assert.equal(hbData.presence.joinTarget, 'ABCD');
  assert.equal(hbData.presence.visibility, 'friends');

  // Invalid status enum rejected
  const badStatus = await presenceFn.POST(makeReq('https://openvoxel.space.fast/api/presence', {
    method: 'POST',
    token: alice.token,
    body: { action: 'heartbeat', status: 'flying' }
  }), ctx);
  assert.equal(badStatus.status, 400);

  // Invalid visibility enum rejected
  const badVis = await presenceFn.POST(makeReq('https://openvoxel.space.fast/api/presence', {
    method: 'POST',
    token: alice.token,
    body: { action: 'heartbeat', status: 'online', visibility: 'everyone' }
  }), ctx);
  assert.equal(badVis.status, 400);

  // Invalid join_type rejected
  const badJt = await presenceFn.POST(makeReq('https://openvoxel.space.fast/api/presence', {
    method: 'POST',
    token: alice.token,
    body: { action: 'heartbeat', status: 'in_world', join_type: 'teleport', join_target: '1234' }
  }), ctx);
  assert.equal(badJt.status, 400);

  // Invalid join_target characters rejected
  const badTarget = await presenceFn.POST(makeReq('https://openvoxel.space.fast/api/presence', {
    method: 'POST',
    token: alice.token,
    body: { action: 'heartbeat', status: 'in_world', join_type: 'room', join_target: '../bad room!' }
  }), ctx);
  assert.equal(badTarget.status, 400);

  // Overly long activity_text rejected
  const longAct = await presenceFn.POST(makeReq('https://openvoxel.space.fast/api/presence', {
    method: 'POST',
    token: alice.token,
    body: { action: 'heartbeat', status: 'online', activity_text: 'A'.repeat(200) }
  }), ctx);
  assert.equal(longAct.status, 400);

  // Offline heartbeat clears join_type & join_target
  const offRes = await presenceFn.POST(makeReq('https://openvoxel.space.fast/api/presence', {
    method: 'POST',
    token: alice.token,
    body: { action: 'heartbeat', status: 'offline' }
  }), ctx);
  assert.equal(offRes.status, 200);
  const offData = await offRes.json();
  assert.equal(offData.presence.status, 'offline');
  assert.equal(offData.presence.online, false);
  assert.equal(offData.presence.joinType, null);
  assert.equal(offData.presence.joinTarget, null);
});

await test('2. Invisible privacy hides user from mutual friends & everyone', async () => {
  authFn.resetAuthRateLimits();
  presenceFn.resetPresenceRateLimits();
  const db = createMockMySqlDB();
  const ctx = { env: { DB: db } };

  const alice = await registerUser(db, 'AliceInv');
  const bob = await registerUser(db, 'BobInv');
  await makeMutualFriends(db, alice.user.id, bob.user.id, 'accepted');

  // Alice sets invisible while in a private room
  const hbInv = await presenceFn.POST(makeReq('https://openvoxel.space.fast/api/presence', {
    method: 'POST',
    token: alice.token,
    body: {
      action: 'heartbeat',
      status: 'in_world',
      activity_text: 'Secret Base',
      join_type: 'room',
      join_target: 'SECR',
      visibility: 'invisible'
    }
  }), ctx);
  assert.equal(hbInv.status, 200);

  // Bob (mutual friend) must NOT see Alice or her room code
  const bobGet = await presenceFn.GET(makeReq('https://openvoxel.space.fast/api/presence', { token: bob.token }), ctx);
  const bobData = await bobGet.json();
  assert.equal(bobGet.status, 200);
  assert.equal(bobData.friends.length, 0);

  // Alice switches visibility back to 'friends' -> now Bob sees her
  await presenceFn.POST(makeReq('https://openvoxel.space.fast/api/presence', {
    method: 'POST',
    token: alice.token,
    body: {
      action: 'heartbeat',
      status: 'in_world',
      activity_text: 'In Survival · Day 4',
      join_type: 'room',
      join_target: 'SECR',
      visibility: 'friends'
    }
  }), ctx);

  const bobGet2 = await presenceFn.GET(makeReq('https://openvoxel.space.fast/api/presence', { token: bob.token }), ctx);
  const bobData2 = await bobGet2.json();
  assert.equal(bobData2.friends.length, 1);
  assert.equal(bobData2.friends[0].username, 'AliceInv');
  assert.equal(bobData2.friends[0].joinTarget, 'SECR');
});

// -----------------------------------------------------------------------------
// 3. Friend-Only Visibility & Zero Enumeration
// -----------------------------------------------------------------------------

await test('3. Strangers & non-accepted friendships cannot enumerate presence or join codes', async () => {
  authFn.resetAuthRateLimits();
  presenceFn.resetPresenceRateLimits();
  const db = createMockMySqlDB();
  const ctx = { env: { DB: db } };

  const alice = await registerUser(db, 'AlicePriv');
  const bob = await registerUser(db, 'BobFriend');
  const stranger = await registerUser(db, 'EveStranger');
  const oneWay = await registerUser(db, 'PendingGuy');

  await makeMutualFriends(db, alice.user.id, bob.user.id, 'accepted');
  // One-way entry only (not mutual accepted)
  await db.prepare(
    'INSERT INTO ov_friends (user_id, friend_id, status, created_at) VALUES (?, ?, ?, ?)'
  ).bind(oneWay.user.id, alice.user.id, 'accepted', Date.now()).run();

  await presenceFn.POST(makeReq('https://openvoxel.space.fast/api/presence', {
    method: 'POST',
    token: alice.token,
    body: {
      action: 'heartbeat',
      status: 'in_realm',
      activity_text: 'In Realm: Sky Island',
      join_type: 'realm',
      join_target: 'realm_sky_99',
      visibility: 'friends'
    }
  }), ctx);

  // Stranger tries probing with arbitrary query params
  const eveRes = await presenceFn.GET(makeReq(
    `https://openvoxel.space.fast/api/presence?userId=${alice.user.id}&username=AlicePriv`,
    { token: stranger.token }
  ), ctx);
  const eveData = await eveRes.json();
  assert.equal(eveRes.status, 200);
  assert.equal(eveData.friends.length, 0);
  assert.equal(JSON.stringify(eveData).includes('realm_sky_99'), false);

  // One-way friend also cannot see Alice
  const oneWayRes = await presenceFn.GET(makeReq('https://openvoxel.space.fast/api/presence', { token: oneWay.token }), ctx);
  const oneWayData = await oneWayRes.json();
  assert.equal(oneWayData.friends.length, 0);

  // Mutual friend Bob sees Alice
  const bobRes = await presenceFn.GET(makeReq('https://openvoxel.space.fast/api/presence', { token: bob.token }), ctx);
  const bobData = await bobRes.json();
  assert.equal(bobData.friends.length, 1);
  assert.equal(bobData.friends[0].joinType, 'realm');
  assert.equal(bobData.friends[0].joinTarget, 'realm_sky_99');
});

// -----------------------------------------------------------------------------
// 4. Mutual Blocklist Enforcement (Both Directions)
// -----------------------------------------------------------------------------

await test('4. Mutual blocklist blocks presence, invites, and DM push deltas in either direction', async () => {
  authFn.resetAuthRateLimits();
  presenceFn.resetPresenceRateLimits();
  const db = createMockMySqlDB();
  const ctx = { env: { DB: db } };

  const alice = await registerUser(db, 'AliceBlk');
  const bob = await registerUser(db, 'BobBlk');
  await makeMutualFriends(db, alice.user.id, bob.user.id, 'accepted');

  // Both heartbeat online
  await presenceFn.POST(makeReq('https://openvoxel.space.fast/api/presence', {
    method: 'POST', token: alice.token,
    body: { action: 'heartbeat', status: 'in_world', activity_text: 'Building', join_type: 'room', join_target: 'ROOM1' }
  }), ctx);
  await presenceFn.POST(makeReq('https://openvoxel.space.fast/api/presence', {
    method: 'POST', token: bob.token,
    body: { action: 'heartbeat', status: 'online', activity_text: 'Online' }
  }), ctx);

  // Alice sends Bob a pending invite BEFORE block
  const preInv = await presenceFn.POST(makeReq('https://openvoxel.space.fast/api/presence', {
    method: 'POST', token: alice.token,
    body: { action: 'send_invite', to: 'BobBlk', join_type: 'room', join_target: 'ROOM1', world_name: 'Castle' }
  }), ctx);
  assert.equal(preInv.status, 201);
  const invId = (await preInv.json()).invite.id;

  // Bob blocks Alice
  await blockUser(db, bob.user.id, alice.user.id, 'AliceBlk');

  // Neither Alice nor Bob sees the other in GET /api/presence, and Alice's pending invite is hidden from Bob
  const bobView = await (await presenceFn.GET(makeReq('https://openvoxel.space.fast/api/presence', { token: bob.token }), ctx)).json();
  assert.equal(bobView.friends.length, 0);
  assert.equal(bobView.invites.length, 0);

  const aliceView = await (await presenceFn.GET(makeReq('https://openvoxel.space.fast/api/presence', { token: alice.token }), ctx)).json();
  assert.equal(aliceView.friends.length, 0);

  // Alice cannot invite Bob (blocked by recipient)
  const inv1 = await presenceFn.POST(makeReq('https://openvoxel.space.fast/api/presence', {
    method: 'POST', token: alice.token,
    body: { action: 'send_invite', to: 'BobBlk', join_type: 'room', join_target: 'ROOM1' }
  }), ctx);
  assert.equal(inv1.status, 403);

  // Bob cannot invite Alice (blocked by sender)
  const inv2 = await presenceFn.POST(makeReq('https://openvoxel.space.fast/api/presence', {
    method: 'POST', token: bob.token,
    body: { action: 'send_invite', to: 'AliceBlk', join_type: 'room', join_target: 'ROOM1' }
  }), ctx);
  assert.equal(inv2.status, 403);

  // Bob cannot accept the pre-existing invite from blocked Alice
  const accBlocked = await presenceFn.POST(makeReq('https://openvoxel.space.fast/api/presence', {
    method: 'POST', token: bob.token,
    body: { action: 'respond_invite', invite_id: invId, response: 'accepted' }
  }), ctx);
  assert.equal(accBlocked.status, 403);

  // Unblocking restores presence visibility
  await unblockUser(db, bob.user.id, alice.user.id);
  const bobViewAfter = await (await presenceFn.GET(makeReq('https://openvoxel.space.fast/api/presence', { token: bob.token }), ctx)).json();
  assert.equal(bobViewAfter.friends.length, 1);
  assert.equal(bobViewAfter.friends[0].username, 'AliceBlk');
});

// -----------------------------------------------------------------------------
// 5. Invite Send, Moderation, Accept, Decline, Non-Recipient 403, Expiry & Rate Limit
// -----------------------------------------------------------------------------

await test('5. World invite lifecycle: send, moderation, accept/decline, authz, expiry & 10/min rate limit', async () => {
  authFn.resetAuthRateLimits();
  presenceFn.resetPresenceRateLimits();
  const db = createMockMySqlDB();
  const ctx = { env: { DB: db } };

  const alice = await registerUser(db, 'AliceInv2');
  const bob = await registerUser(db, 'BobInv2');
  const charlie = await registerUser(db, 'CharlieThird');
  await makeMutualFriends(db, alice.user.id, bob.user.id, 'accepted');

  // Stranger invite rejected (403)
  const strangerInv = await presenceFn.POST(makeReq('https://openvoxel.space.fast/api/presence', {
    method: 'POST', token: alice.token,
    body: { action: 'send_invite', to: 'CharlieThird', join_type: 'room', join_target: 'SKY1', world_name: 'Sky Island' }
  }), ctx);
  assert.equal(strangerInv.status, 403);

  // Invite with scam URL blocked by server moderation (400)
  const linkInv = await presenceFn.POST(makeReq('https://openvoxel.space.fast/api/presence', {
    method: 'POST', token: alice.token,
    body: {
      action: 'send_invite',
      to: 'BobInv2',
      join_type: 'realm',
      join_target: 'realm_sky',
      world_name: 'Sky Island',
      message: 'Join discord.gg/scam123 for free coins!'
    }
  }), ctx);
  assert.equal(linkInv.status, 400);
  assert.equal((await linkInv.json()).reason, 'unsafe_link');

  // Invite with mild profanity gets masked cleanly
  const maskedInvRes = await presenceFn.POST(makeReq('https://openvoxel.space.fast/api/presence', {
    method: 'POST', token: alice.token,
    body: {
      action: 'send_invite',
      to: 'BobInv2',
      join_type: 'realm',
      join_target: 'realm_sky',
      world_name: 'Sky Island',
      message: 'This creeper blew up my damn bridge!'
    }
  }), ctx);
  assert.equal(maskedInvRes.status, 201);
  const maskedInvData = await maskedInvRes.json();
  assert.equal(maskedInvData.filtered, true);
  assert.ok(maskedInvData.invite.message.includes('****'));
  assert.equal(maskedInvData.invite.expiresAt - maskedInvData.invite.createdAt, 15 * 60 * 1000);

  const inviteId1 = maskedInvData.invite.id;

  // Sender (Alice) CANNOT respond to Bob's invite (403)
  const senderRespond = await presenceFn.POST(makeReq('https://openvoxel.space.fast/api/presence', {
    method: 'POST', token: alice.token,
    body: { action: 'respond_invite', invite_id: inviteId1, response: 'accepted' }
  }), ctx);
  assert.equal(senderRespond.status, 403);

  // Unrelated third party (Charlie) CANNOT respond (403)
  const charlieRespond = await presenceFn.POST(makeReq('https://openvoxel.space.fast/api/presence', {
    method: 'POST', token: charlie.token,
    body: { action: 'respond_invite', invite_id: inviteId1, response: 'declined' }
  }), ctx);
  assert.equal(charlieRespond.status, 403);

  // Bob accepts invite (200)
  const bobAccept = await presenceFn.POST(makeReq('https://openvoxel.space.fast/api/presence', {
    method: 'POST', token: bob.token,
    body: { action: 'respond_invite', invite_id: inviteId1, response: 'accepted' }
  }), ctx);
  assert.equal(bobAccept.status, 200);
  assert.equal((await bobAccept.json()).invite.status, 'accepted');

  // Double-responding rejected (409)
  const bobDouble = await presenceFn.POST(makeReq('https://openvoxel.space.fast/api/presence', {
    method: 'POST', token: bob.token,
    body: { action: 'respond_invite', invite_id: inviteId1, response: 'declined' }
  }), ctx);
  assert.equal(bobDouble.status, 409);

  // Decline invite test
  const inv2Res = await presenceFn.POST(makeReq('https://openvoxel.space.fast/api/presence', {
    method: 'POST', token: alice.token,
    body: { action: 'send_invite', to: 'BobInv2', join_type: 'visit', join_target: 'world_42', world_name: 'Meadow' }
  }), ctx);
  assert.equal(inv2Res.status, 201);
  const inv2Id = (await inv2Res.json()).invite.id;

  const bobDecline = await presenceFn.POST(makeReq('https://openvoxel.space.fast/api/presence', {
    method: 'POST', token: bob.token,
    body: { action: 'respond_invite', invite_id: inv2Id, response: 'decline' }
  }), ctx);
  assert.equal(bobDecline.status, 200);
  assert.equal((await bobDecline.json()).invite.status, 'declined');

  // Expired invite excluded from GET and returns 410 on respond_invite
  const inv3Res = await presenceFn.POST(makeReq('https://openvoxel.space.fast/api/presence', {
    method: 'POST', token: alice.token,
    body: { action: 'send_invite', to: 'BobInv2', join_type: 'room', join_target: 'EXPD', world_name: 'Old World' }
  }), ctx);
  const inv3Id = (await inv3Res.json()).invite.id;
  await db.prepare('UPDATE ov_world_invites SET expires_at = ? WHERE id = ?')
    .bind(Date.now() - 1000, inv3Id).run();

  const bobAfterExp = await (await presenceFn.GET(makeReq('https://openvoxel.space.fast/api/presence', { token: bob.token }), ctx)).json();
  assert.equal(bobAfterExp.invites.some((i) => i.id === inv3Id), false);

  const expResp = await presenceFn.POST(makeReq('https://openvoxel.space.fast/api/presence', {
    method: 'POST', token: bob.token,
    body: { action: 'respond_invite', invite_id: inv3Id, response: 'accepted' }
  }), ctx);
  assert.equal(expResp.status, 410);
  assert.equal((await expResp.json()).code, 'INVITE_EXPIRED');

  // Rate limit: already sent 3 invites in this minute; send 7 more -> total 10 allowed, 11th -> 429
  for (let i = 0; i < 7; i++) {
    const r = await presenceFn.POST(makeReq('https://openvoxel.space.fast/api/presence', {
      method: 'POST', token: alice.token,
      body: { action: 'send_invite', to: 'BobInv2', join_type: 'room', join_target: `RM${i}`, world_name: `W${i}` }
    }), ctx);
    assert.equal(r.status, 201, `Invite #${i + 4} should succeed`);
  }
  const rateLimited = await presenceFn.POST(makeReq('https://openvoxel.space.fast/api/presence', {
    method: 'POST', token: alice.token,
    body: { action: 'send_invite', to: 'BobInv2', join_type: 'room', join_target: 'RM11', world_name: 'TooMany' }
  }), ctx);
  assert.equal(rateLimited.status, 429);
  assert.equal((await rateLimited.json()).code, 'RATE_LIMITED');
});

// -----------------------------------------------------------------------------
// 6. Unread DM Push Delta Payload
// -----------------------------------------------------------------------------

await test('6. Unread DM count & latest DM metadata delta via GET /api/presence?since=<ms>', async () => {
  authFn.resetAuthRateLimits();
  messagesFn.resetServerRateLimits();
  presenceFn.resetPresenceRateLimits();
  const db = createMockMySqlDB();
  const ctx = { env: { DB: db } };

  const alice = await registerUser(db, 'AliceDm');
  const bob = await registerUser(db, 'BobDm');
  const spammer = await registerUser(db, 'BlockedSpammer');

  const t0 = Date.now() - 5000;
  // Send a DM from Alice to Bob via /api/messages
  const dm1Res = await messagesFn.POST(makeReq('https://openvoxel.space.fast/api/messages', {
    method: 'POST', token: alice.token,
    body: { to: 'BobDm', body: 'Hey Bob, hop into Sky Island!' }
  }), ctx);
  assert.equal(dm1Res.status, 201);
  const dm1 = (await dm1Res.json()).message;

  // Send a DM from spammer, then Bob blocks spammer
  const dmSpam = await messagesFn.POST(makeReq('https://openvoxel.space.fast/api/messages', {
    method: 'POST', token: spammer.token,
    body: { to: 'BobDm', body: 'Spam message' }
  }), ctx);
  assert.equal(dmSpam.status, 201);
  await blockUser(db, bob.user.id, spammer.user.id, 'BlockedSpammer');

  // Bob polls /api/presence?since=t0 -> sees unreadCount=1 (spammer excluded) and Alice's DM
  const res1 = await presenceFn.GET(makeReq(`https://openvoxel.space.fast/api/presence?since=${t0}`, { token: bob.token }), ctx);
  assert.equal(res1.status, 200);
  const d1 = await res1.json();
  assert.equal(d1.dms.unreadCount, 1);
  assert.equal(d1.dms.latest.length, 1);
  assert.equal(d1.dms.latest[0].id, dm1.id);
  assert.equal(d1.dms.latest[0].senderUsername, 'AliceDm');
  assert.equal(d1.dms.latest[0].preview, 'Hey Bob, hop into Sky Island!');

  // Subsequent delta with ?since=dm1.createdAt returns latest=[] while unreadCount remains 1
  const res2 = await presenceFn.GET(makeReq(`https://openvoxel.space.fast/api/presence?since=${dm1.createdAt}`, { token: bob.token }), ctx);
  const d2 = await res2.json();
  assert.equal(d2.dms.unreadCount, 1);
  assert.equal(d2.dms.latest.length, 0);
});

// -----------------------------------------------------------------------------
// 7. SSE Stream Response Framing & Live Mid-Stream Push
// -----------------------------------------------------------------------------

await test('7. SSE burst stream (?stream=1) emits properly framed presence, invite, dm & reconnect events', async () => {
  authFn.resetAuthRateLimits();
  messagesFn.resetServerRateLimits();
  presenceFn.resetPresenceRateLimits();
  presenceFn.configureSseTimingForTests({ pollIntervalMs: 25, maxDurationMs: 120 });

  try {
    const db = createMockMySqlDB();
    const ctx = { env: { DB: db } };

    const alice = await registerUser(db, 'AliceSse');
    const bob = await registerUser(db, 'BobSse');
    await makeMutualFriends(db, alice.user.id, bob.user.id, 'accepted');

    await presenceFn.POST(makeReq('https://openvoxel.space.fast/api/presence', {
      method: 'POST', token: alice.token,
      body: { action: 'heartbeat', status: 'in_world', activity_text: 'In Survival · Day 2', join_type: 'room', join_target: 'SSE1' }
    }), ctx);

    const sinceBefore = Date.now() - 10;
    const sseRes = await presenceFn.GET(makeReq(
      `https://openvoxel.space.fast/api/presence?stream=1&since=${sinceBefore}`,
      { token: bob.token, origin: 'https://openvoxel.space.fast' }
    ), ctx);

    assert.equal(sseRes.status, 200);
    assert.ok(sseRes.headers.get('Content-Type').includes('text/event-stream'));
    assert.ok(sseRes.headers.get('Cache-Control').includes('no-cache'));
    assert.equal(sseRes.headers.get('X-Content-Type-Options'), 'nosniff');
    assert.equal(sseRes.headers.get('Access-Control-Allow-Origin'), 'https://openvoxel.space.fast');

    // Inject an invite AND a DM mid-stream (~35ms after open)
    setTimeout(async () => {
      await presenceFn.POST(makeReq('https://openvoxel.space.fast/api/presence', {
        method: 'POST', token: alice.token,
        body: { action: 'send_invite', to: 'BobSse', join_type: 'room', join_target: 'SSE1', world_name: 'Sky SSE' }
      }), ctx);
      await messagesFn.POST(makeReq('https://openvoxel.space.fast/api/messages', {
        method: 'POST', token: alice.token,
        body: { to: 'BobSse', body: 'Instant SSE DM!' }
      }), ctx);
    }, 35);

    const rawText = await sseRes.text();
    assert.ok(rawText.startsWith('retry: 3000\n\n'), 'Must start with retry directive');
    assert.ok(rawText.includes('event: presence\n'), 'Must emit presence event');
    assert.ok(rawText.includes('event: invite\n'), 'Must emit live invite event');
    assert.ok(rawText.includes('event: dm\n'), 'Must emit live dm event');
    assert.ok(rawText.includes('event: reconnect\n'), 'Must emit clean reconnect event on burst close');
    assert.ok(rawText.includes('id: '), 'Must include Last-Event-ID ids');
    assert.ok(rawText.includes('Instant SSE DM!'), 'Must push DM payload');
    assert.ok(rawText.includes('Sky SSE'), 'Must push invite payload');
  } finally {
    presenceFn.configureSseTimingForTests();
  }
});

// -----------------------------------------------------------------------------
// 8. Strict CORS, CSRF, Security Headers, Body Caps & Error Hardening
// -----------------------------------------------------------------------------

await test('8. Strict allowlist CORS, CSRF rejection, security headers, 413 cap & generic 500', async () => {
  authFn.resetAuthRateLimits();
  presenceFn.resetPresenceRateLimits();
  const db = createMockMySqlDB();
  const ctx = { env: { DB: db } };

  const alice = await registerUser(db, 'AliceSec');

  // Allowed origin gets ACAO + security headers
  const optAllowed = await presenceFn.OPTIONS(makeReq('https://openvoxel.space.fast/api/presence', {
    method: 'OPTIONS', origin: 'https://openvoxel.space.fast'
  }));
  assert.equal(optAllowed.status, 204);
  assert.equal(optAllowed.headers.get('Access-Control-Allow-Origin'), 'https://openvoxel.space.fast');
  assert.equal(optAllowed.headers.get('X-Content-Type-Options'), 'nosniff');
  assert.equal(optAllowed.headers.get('X-Frame-Options'), 'DENY');
  assert.equal(optAllowed.headers.get('Referrer-Policy'), 'strict-origin-when-cross-origin');

  // Localhost allowed
  const optLocal = await presenceFn.OPTIONS(makeReq('http://127.0.0.1:8788/api/presence', {
    method: 'OPTIONS', origin: 'http://127.0.0.1:3000'
  }));
  assert.equal(optLocal.headers.get('Access-Control-Allow-Origin'), 'http://127.0.0.1:3000');

  // Disallowed origin gets NO Access-Control-Allow-Origin on OPTIONS/GET
  const optEvil = await presenceFn.OPTIONS(makeReq('https://openvoxel.space.fast/api/presence', {
    method: 'OPTIONS', origin: 'https://evil.example'
  }));
  assert.equal(optEvil.headers.get('Access-Control-Allow-Origin'), null);

  const getEvil = await presenceFn.GET(makeReq('https://openvoxel.space.fast/api/presence', {
    token: alice.token, origin: 'https://evil.example'
  }), ctx);
  assert.equal(getEvil.headers.get('Access-Control-Allow-Origin'), null);

  // Disallowed Origin on POST rejected with 403 CSRF
  const postEvilOrigin = await presenceFn.POST(makeReq('https://openvoxel.space.fast/api/presence', {
    method: 'POST', token: alice.token, origin: 'https://evil.example',
    body: { action: 'heartbeat', status: 'online' }
  }), ctx);
  assert.equal(postEvilOrigin.status, 403);

  // Sec-Fetch-Site: cross-site without Origin rejected with 403
  const postCrossSite = await presenceFn.POST(makeReq('https://openvoxel.space.fast/api/presence', {
    method: 'POST', token: alice.token, origin: null,
    headers: { 'Sec-Fetch-Site': 'cross-site' },
    body: { action: 'heartbeat', status: 'online' }
  }), ctx);
  assert.equal(postCrossSite.status, 403);

  // Oversized payload rejected with 413
  const hugeBody = JSON.stringify({ action: 'heartbeat', activity_text: 'X'.repeat(40000) });
  const res413 = await presenceFn.POST(makeReq('https://openvoxel.space.fast/api/presence', {
    method: 'POST', token: alice.token, body: hugeBody
  }), ctx);
  assert.equal(res413.status, 413);

  // Missing env.DB returns 503
  const res503 = await presenceFn.GET(makeReq('https://openvoxel.space.fast/api/presence', { token: alice.token }), { env: {} });
  assert.equal(res503.status, 503);

  // DB failure returns generic 500 without leaking raw err.message
  const brokenDb = {
    prepare() {
      return {
        bind() { return this; },
        async run() { throw new Error('SENSITIVE_DB_CREDENTIAL_LEAK_12345'); },
        async all() { throw new Error('SENSITIVE_DB_CREDENTIAL_LEAK_12345'); },
        async first() { throw new Error('SENSITIVE_DB_CREDENTIAL_LEAK_12345'); }
      };
    }
  };
  const res500 = await presenceFn.GET(makeReq('https://openvoxel.space.fast/api/presence', { token: alice.token }), { env: { DB: brokenDb } });
  assert.equal(res500.status, 500);
  const body500 = await res500.text();
  assert.equal(body500.includes('SENSITIVE_DB_CREDENTIAL_LEAK_12345'), false);
  assert.ok(body500.includes('Internal server error'));
});

// -----------------------------------------------------------------------------
// 9. Client Module (src/presence.js): Static Check, Activity, XSS, Visibility Pause, Fallback, Beacon
// -----------------------------------------------------------------------------

function loadPresenceClient(extraGlobals = {}) {
  const code = fs.readFileSync(path.join(SRC, 'presence.js'), 'utf8');
  const { doc, win } = createMockDom();
  const sandbox = {
    window: win,
    globalThis: null,
    document: doc,
    localStorage: win.localStorage,
    navigator: win.navigator,
    console,
    setTimeout,
    clearTimeout,
    setInterval,
    clearInterval,
    AbortController,
    TextDecoder,
    TextEncoder,
    Blob,
    Promise,
    Date,
    Math,
    JSON,
    Object,
    Array,
    String,
    Number,
    Boolean,
    RegExp,
    encodeURIComponent,
    isFinite,
    ...extraGlobals
  };
  sandbox.globalThis = sandbox;
  sandbox.MC = sandbox.MC || {};
  win.MC = sandbox.MC;
  vm.runInNewContext(code, sandbox, { filename: 'src/presence.js' });
  return { MC: sandbox.MC, doc, win, code };
}

await test('9. Client src/presence.js has zero external URLs and derives all activity states accurately', async () => {
  const { MC, code } = loadPresenceClient();
  // Verify build.mjs external URL constraint
  assert.equal(/https?:\/\//i.test(code), false, 'src/presence.js must not contain literal http(s):// URLs');
  assert.ok(MC.Presence, 'MC.Presence must be exported');

  // Survival · Day 4
  MC.Multiplayer = { getStatus: () => ({ connected: true, roomCode: 'WXYZ', worldName: 'Survival Camp' }) };
  const a1 = MC.Presence.deriveActivity({
    inWorld: true,
    player: { gameMode: 'survival' },
    dayNum: 4,
    currentWorldMeta: { name: 'Survival Camp' }
  });
  assert.equal(a1.status, 'in_world');
  assert.equal(a1.activity_text, 'In Survival · Day 4');
  assert.equal(a1.join_type, 'room');
  assert.equal(a1.join_target, 'WXYZ');

  // Realm
  const a2 = MC.Presence.deriveActivity({
    activeRealm: { id: 'realm_sky', name: 'Sky Island', worldMode: 'survival', dayNum: 12 }
  });
  assert.equal(a2.status, 'in_realm');
  assert.equal(a2.activity_text, 'In Realm: Sky Island');
  assert.equal(a2.join_type, 'realm');
  assert.equal(a2.join_target, 'realm_sky');

  // Skin Studio
  const a3 = MC.Presence.deriveActivity({ ui: { skinStudioOpen: true } });
  assert.equal(a3.status, 'online');
  assert.equal(a3.activity_text, 'In Skin Studio');

  // Title Screen / Online
  MC.Multiplayer = { getStatus: () => ({ connected: false }) };
  const a4 = MC.Presence.deriveActivity({ state: 'title' });
  assert.equal(a4.status, 'online');
  assert.equal(a4.activity_text, 'Online');
});

await test('10. Client strictly escapes XSS payloads in friend badges, invite toasts, DM toasts & invite modal', async () => {
  const { MC, doc, win } = loadPresenceClient();
  const xssName = '"><img src=x onerror=alert(1)>';
  const xssWorld = '<script>window.__xss=1</script>Sky';
  const xssMsg = '<svg/onload=evil()>';

  MC.Presence.init({ documentRef: doc, windowRef: win });

  // Friend badges
  const container = doc.createElement('div');
  const html = MC.Presence.renderFriendBadges(container, {
    friends: [{
      userId: 'u1',
      username: xssName,
      status: 'in_world',
      online: true,
      activityText: xssWorld,
      joinType: 'room',
      joinTarget: 'SAFE1'
    }]
  });
  assert.equal(html.includes('<img'), false, 'Raw <img> tag must not appear');
  assert.equal(html.includes('<script>'), false, 'Raw <script> tag must not appear');
  assert.ok(html.includes('&lt;img'), 'Escaped &lt;img must appear');
  assert.ok(html.includes('&lt;script&gt;'), 'Escaped &lt;script&gt; must appear');

  // Invite toast
  const invEl = MC.Presence.showInviteToast({
    id: 'inv_xss',
    fromUsername: xssName,
    worldName: xssWorld,
    message: xssMsg,
    joinType: 'room',
    joinTarget: 'SAFE1'
  });
  assert.equal(invEl.innerHTML.includes('<img'), false);
  assert.equal(invEl.innerHTML.includes('<script>'), false);
  assert.equal(invEl.innerHTML.includes('<svg'), false);
  assert.ok(invEl.innerHTML.includes('&lt;svg/onload=evil()&gt;'));

  // DM toast
  const dmEl = MC.Presence.showDmToast({
    id: 'dm_xss',
    senderUsername: xssName,
    preview: xssMsg
  });
  assert.equal(dmEl.innerHTML.includes('<img'), false);
  assert.equal(dmEl.innerHTML.includes('<svg'), false);

  // Invite modal
  const modal = MC.Presence.openInviteModal(null, {
    friends: [{ userId: 'u1', username: xssName, status: 'online', online: true, activityText: xssMsg }]
  });
  assert.equal(modal.element.innerHTML.includes('<img'), false);
  assert.equal(modal.element.innerHTML.includes('<svg'), false);
  modal.close();
  MC.Presence.reset();
});

await test('11. Client visibility-pause, SSE delivery, 15s polling fallback, toast actions & pagehide offline beacon', async () => {
  const { MC, doc, win } = loadPresenceClient();
  MC.Platform = {
    getUser: () => ({ id: 'u_me', username: 'Hero' }),
    getToken: () => 'tok_1234567890abcdef',
    isOnline: () => true,
    onAuthChange: () => () => {}
  };

  let sseRequests = 0;
  let sseAborted = 0;
  let pollRequests = 0;
  const postCalls = [];
  let joinedInvite = null;
  let quickReplyUser = null;

  // Custom mock fetch:
  // - first SSE call returns a real ReadableStream with presence + invite + dm events, then stays open until aborted
  // - subsequent SSE calls fail (500) to verify graceful fallback to polling
  const mockFetch = async (url, init = {}) => {
    if ((init.method || 'GET') === 'POST') {
      postCalls.push({ url, body: JSON.parse(init.body || '{}'), keepalive: Boolean(init.keepalive) });
      return new Response(JSON.stringify({ ok: true, presence: { status: 'online' }, invite: { id: 'inv_1', status: 'accepted' } }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' }
      });
    }
    if (String(url).includes('stream=1')) {
      sseRequests++;
      if (sseRequests === 1) {
        const encoder = new TextEncoder();
        const stream = new ReadableStream({
          start(controller) {
            controller.enqueue(encoder.encode(
              'retry: 3000\n\n' +
              'id: 1001\nevent: presence\ndata: ' + JSON.stringify({
                friends: [{ userId: 'u_alex', username: 'Alex', status: 'in_realm', online: true, activityText: 'In Realm: Sky Island', joinType: 'realm', joinTarget: 'realm_sky' }]
              }) + '\n\n' +
              'id: 1002\nevent: invite\ndata: ' + JSON.stringify({
                invites: [{ id: 'inv_1', fromUsername: 'Alex', worldName: 'Sky Island', joinType: 'realm', joinTarget: 'realm_sky', message: 'Come build!' }],
                newInvites: [{ id: 'inv_1', fromUsername: 'Alex', worldName: 'Sky Island', joinType: 'realm', joinTarget: 'realm_sky', message: 'Come build!' }]
              }) + '\n\n' +
              'id: 1003\nevent: dm\ndata: ' + JSON.stringify({
                unreadCount: 1,
                latest: [{ id: 'dm_1', senderUsername: 'Alex', preview: 'Ready to play?', createdAt: 1003 }]
              }) + '\n\n'
            ));
            if (init.signal) {
              init.signal.addEventListener('abort', () => {
                sseAborted++;
                try { controller.close(); } catch (_) {}
              }, { once: true });
            }
          }
        });
        return new Response(stream, {
          status: 200,
          headers: { 'Content-Type': 'text/event-stream; charset=utf-8' }
        });
      }
      // Subsequent SSE attempts fail -> trigger fallback to polling
      return new Response('SSE unavailable', { status: 502 });
    }

    // Standard delta poll
    pollRequests++;
    return new Response(JSON.stringify({
      ok: true,
      friends: [{ userId: 'u_alex', username: 'Alex', status: 'online', online: true, activityText: 'Online' }],
      invites: [],
      dms: { unreadCount: 2, latest: [] },
      cursor: 2000,
      serverTime: 2000
    }), {
      status: 200,
      headers: { 'Content-Type': 'application/json' }
    });
  };

  MC.Presence.init({
    documentRef: doc,
    windowRef: win,
    fetchFn: mockFetch,
    pollIntervalMs: 80,
    heartbeatIntervalMs: 60000,
    sseReconnectDelayMs: 15,
    onJoinInvite: (inv) => { joinedInvite = inv; },
    onQuickReply: (user) => { quickReplyUser = user; }
  });

  MC.Presence.start();
  await new Promise((r) => setTimeout(r, 40));

  assert.equal(MC.Presence.getState().mode, 'sse');
  assert.equal(MC.Presence.getFriends().length, 1);
  assert.equal(MC.Presence.getFriends()[0].username, 'Alex');
  assert.equal(MC.Presence.getInvites().length, 1);
  assert.equal(MC.Presence.getUnreadDmCount(), 1);

  // Verify toast buttons trigger respond_invite + onJoinInvite and onQuickReply
  const stack = doc.getElementById('ov-presence-toast-stack');
  assert.ok(stack && stack.children.length === 2, 'Expected invite toast + DM toast');
  const invToast = stack.children[0];
  const dmToast = stack.children[1];
  invToast.dispatchClickOnButton('data-pres-toast', 'join');
  dmToast.dispatchClickOnButton('data-pres-dm-toast', 'reply');
  await new Promise((r) => setTimeout(r, 20));
  assert.ok(joinedInvite && joinedInvite.joinTarget === 'realm_sky', 'Join Now must invoke onJoinInvite');
  assert.equal(quickReplyUser, 'Alex', 'Reply must invoke onQuickReply');
  assert.ok(postCalls.some((c) => c.body.action === 'respond_invite' && c.body.response === 'accepted'));

  // Switch tab to hidden -> must abort SSE & enter paused mode
  doc.setVisibility('hidden');
  await new Promise((r) => setTimeout(r, 20));
  assert.equal(MC.Presence.getState().mode, 'paused');
  assert.equal(sseAborted, 1, 'SSE stream must abort on tab hide');

  // Switch tab back to visible -> SSE fails twice -> graceful fallback to polling
  doc.setVisibility('visible');
  await new Promise((r) => setTimeout(r, 80));
  assert.equal(MC.Presence.getState().mode, 'poll', 'Must gracefully fall back to polling after SSE errors');
  assert.ok(pollRequests >= 1, 'Polling must execute GET /api/presence delta');
  assert.equal(MC.Presence.getUnreadDmCount(), 2);

  // pagehide triggers offline beacon with keepalive
  win.dispatchEvent('pagehide');
  const offBeacon = postCalls.find((c) => c.body.action === 'heartbeat' && c.body.status === 'offline');
  assert.ok(offBeacon, 'pagehide must send offline heartbeat');
  assert.equal(offBeacon.keepalive, true, 'offline beacon must set keepalive: true');

  MC.Presence.reset();
});

// -----------------------------------------------------------------------------
// Summary
// -----------------------------------------------------------------------------

console.log(`\nResults: ${passed} passed, ${failed} failed\n`);
if (failed > 0) process.exit(1);
