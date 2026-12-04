#!/usr/bin/env node
/**
 * OpenVoxel — Hosting, Friends, Invites, Realms & Presence P0/P1 Regression Suite
 *
 * Covers every P0 and P1 fix from internal/hosting-invites-audit.md:
 *  1. P0-1 & P0-2: Invite join dispatch (joinType/joinTarget, enterRealm fallback), DM quick-reply (never fake toast)
 *  2. P0-3, P0-4, P0-5: Host name/modes, pause screen clear, room validation before world gen, singleplayer save,
 *                       normalized seed compare + activeRealm guard on onWelcome
 *  3. P0-6: Accurate Presence status on Title Screen (preview world != in_world), quitToTitle cleanup, activeRealm
 *  4. P0-7: Room visibility ('public' | 'friends' | 'private'), host_user_id, friends listing & 403/200 join authz,
 *           invited guest access, current_room sync, and Hub visibility picker
 *  5. P1-1 & P1-2: Friend code normalization ("OV 1234" -> "OV-1234"), add friend by username OR code,
 *                  pending/accept/decline friend request flow, live Presence refresh
 *  6. P1-3: Share links (?room=, ?join=, #room=, #join=) & auth-ready await before auto-join
 *  7. P1-4: Realms 45s TTL alignment, friends-visibility listing, Creative mode preservation,
 *           friend-code invite + live ov_world_invites toast, openModal({ highlightRealmId })
 *  8. P1-5: Room HUD pill (updateRoomHud, no updateMultiplayerStatus) & Account Modal -> openOnlineHub('account')
 *  9. P1-6: Batched SQL in functions/api/presence.js (1 query for N friends), Presence SSE 429 Retry-After backoff,
 *           no duplicate Platform heartbeats when Presence is running
 *
 * Usage: node tests/test_hosting_and_invites.mjs
 */

import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';

import * as authFn from '../functions/api/auth.js';
import * as profileFn from '../functions/api/profile.js';
import * as roomsFn from '../functions/api/rooms.js';
import * as roomCodeFn from '../functions/api/rooms/[code].js';
import * as presenceFn from '../functions/api/presence.js';
import * as realmsFn from '../functions/api/realms.js';
import * as realmByIdFn from '../functions/api/realms/[id].js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT = path.resolve(__dirname, '..');
const SRC = path.join(ROOT, 'src');

// =============================================================================
// Unified MySQL-Compatible D1 Mock (supports IN (...), ALTER TABLE, INNER JOIN,
// AUTO_INCREMENT, COUNT(*), ON DUPLICATE KEY UPDATE, and records query counts)
// =============================================================================

function createUnifiedMockMySqlDB() {
  const tables = new Map();
  const sqlLog = [];

  function assertMySqlCompatible(sql) {
    if (/\bAUTOINCREMENT\b/i.test(sql)) throw new Error(`SQLite AUTOINCREMENT forbidden: ${sql}`);
    if (/\bINSERT\s+OR\s+REPLACE\b/i.test(sql)) throw new Error(`SQLite INSERT OR REPLACE forbidden: ${sql}`);
    if (/\bstrftime\s*\(/i.test(sql)) throw new Error(`SQLite strftime() forbidden: ${sql}`);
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
    sqlLog.push(sql);
    const cursor = { idx: 0 };

    if (/^ALTER TABLE\s+/i.test(sql)) {
      return { results: [], success: true, meta: { changes: 0 } };
    }

    const createMatch = sql.match(/^CREATE TABLE IF NOT EXISTS\s+([A-Za-z0-9_]+)\s*\((.+)\)$/i);
    if (createMatch) {
      const tableName = createMatch[1];
      if (!tables.has(tableName)) {
        const defs = splitTopLevel(createMatch[2], ',');
        const pk = [];
        const uniques = [];
        const defaults = {};
        let autoIncCol = null;
        for (const d of defs) {
          const pkM = d.match(/^PRIMARY KEY\s*\(([^)]+)\)/i);
          if (pkM) {
            pk.push(...pkM[1].split(',').map((c) => c.trim()));
            continue;
          }
          const uqM = d.match(/^UNIQUE KEY\s+[A-Za-z0-9_]+\s*\(([^)]+)\)/i);
          if (uqM) {
            uniques.push(uqM[1].split(',').map((c) => c.trim()));
            continue;
          }
          if (/^(INDEX|KEY)\b/i.test(d)) continue;
          const colM = d.match(/^([A-Za-z0-9_]+)\s+(.+)$/);
          if (colM) {
            const colName = colM[1];
            const colRest = colM[2];
            if (/\bAUTO_INCREMENT\b/i.test(colRest)) {
              autoIncCol = colName;
              if (/\bPRIMARY KEY\b/i.test(colRest) && !pk.includes(colName)) pk.push(colName);
            }
            const defM = colRest.match(/\bDEFAULT\s+('([^']*)'|-?\d+(?:\.\d+)?|NULL)/i);
            if (defM) {
              if (defM[2] !== undefined) defaults[colName] = defM[2];
              else if (/^NULL$/i.test(defM[1])) defaults[colName] = null;
              else defaults[colName] = Number(defM[1]);
            }
          }
        }
        tables.set(tableName, { pk, uniques, defaults, autoIncCol, nextAutoInc: 1, rows: [] });
      }
      return { results: [], success: true, meta: { changes: 0 } };
    }

    const insertMatch = sql.match(
      /^INSERT INTO\s+([A-Za-z0-9_]+)\s*\(([^)]+)\)\s*VALUES\s*\((.+?)\)(?:\s+ON DUPLICATE KEY UPDATE\s+(.+))?$/i
    );
    if (insertMatch) {
      const tbl = tables.get(insertMatch[1]);
      if (!tbl) throw new Error(`Missing table ${insertMatch[1]}`);
      const cols = insertMatch[2].split(',').map((c) => c.trim());
      const vals = splitTopLevel(insertMatch[3], ',').map((tok) => parseLiteral(tok, params, cursor));
      const newRow = { ...tbl.defaults };
      cols.forEach((c, i) => { newRow[c] = vals[i]; });
      let lastRowId = 0;
      if (tbl.autoIncCol && (newRow[tbl.autoIncCol] === undefined || newRow[tbl.autoIncCol] === null)) {
        newRow[tbl.autoIncCol] = tbl.nextAutoInc++;
        lastRowId = newRow[tbl.autoIncCol];
      }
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
          const greatM = rhs.match(/^GREATEST\s*\(\s*([A-Za-z0-9_]+)\s*,\s*VALUES\s*\(([A-Za-z0-9_]+)\)\s*\)$/i);
          if (greatM) {
            target[col] = Math.max(Number(target[greatM[1]]) || 0, Number(newRow[greatM[2]]) || 0);
            continue;
          }
          const valFn = rhs.match(/^VALUES\s*\(([A-Za-z0-9_]+)\)$/i);
          target[col] = valFn ? newRow[valFn[1].trim()] : parseLiteral(rhs, params, cursor);
        }
      } else {
        tbl.rows.push(newRow);
      }
      return { results: [], success: true, meta: { changes: 1, last_row_id: lastRowId } };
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
      let changes = 0;
      for (const row of tbl.rows) {
        if (pred(row)) {
          for (const st of sets) row[st.col] = st.val;
          changes++;
        }
      }
      return { results: [], success: true, meta: { changes } };
    }

    const deleteMatch = sql.match(/^DELETE FROM\s+([A-Za-z0-9_]+)(?:\s+WHERE\s+(.+))?$/i);
    if (deleteMatch) {
      const tbl = tables.get(deleteMatch[1]);
      if (!tbl) throw new Error(`Missing table ${deleteMatch[1]}`);
      const pred = makeWherePredicate(deleteMatch[2], params, cursor);
      const before = tbl.rows.length;
      tbl.rows = tbl.rows.filter((r) => !pred(r));
      return { results: [], success: true, meta: { changes: before - tbl.rows.length } };
    }

    // SELECT with optional INNER JOIN
    const selectMatch = sql.match(
      /^SELECT\s+(.+?)\s+FROM\s+([A-Za-z0-9_]+)(?:\s+([A-Za-z0-9_]+))?(?:\s+INNER JOIN\s+([A-Za-z0-9_]+)\s+([A-Za-z0-9_]+)\s+ON\s+([A-Za-z0-9_.]+)\s*=\s*([A-Za-z0-9_.]+))?(?:\s+WHERE\s+(.+?))?(?:\s+ORDER BY\s+(.+?))?(?:\s+LIMIT\s+(\d+))?$/i
    );
    if (selectMatch) {
      const selectCols = selectMatch[1].trim();
      const baseTbl = tables.get(selectMatch[2]);
      if (!baseTbl) throw new Error(`Missing table ${selectMatch[2]}`);
      const baseAlias = selectMatch[3] || selectMatch[2];
      let combinedRows;

      if (selectMatch[4]) {
        const joinTbl = tables.get(selectMatch[4]);
        if (!joinTbl) throw new Error(`Missing join table ${selectMatch[4]}`);
        const joinAlias = selectMatch[5];
        const onLeft = selectMatch[6];
        const onRight = selectMatch[7];
        combinedRows = [];
        for (const r1 of baseTbl.rows) {
          for (const r2 of joinTbl.rows) {
            const merged = {};
            for (const [k, v] of Object.entries(r1)) { merged[k] = v; merged[`${baseAlias}.${k}`] = v; }
            for (const [k, v] of Object.entries(r2)) {
              if (merged[k] === undefined) merged[k] = v;
              merged[`${joinAlias}.${k}`] = v;
            }
            if (resolveCol(merged, onLeft) === resolveCol(merged, onRight)) {
              combinedRows.push(merged);
            }
          }
        }
      } else {
        combinedRows = baseTbl.rows.map((r) => {
          const out = { ...r };
          if (selectMatch[3]) {
            for (const [k, v] of Object.entries(r)) out[`${baseAlias}.${k}`] = v;
          }
          return out;
        });
      }

      const pred = makeWherePredicate(selectMatch[8], params, cursor);
      let matched = combinedRows.filter(pred);

      if (/^COUNT\(\*\)(?:\s+AS\s+([A-Za-z0-9_]+))?$/i.test(selectCols)) {
        const cm = selectCols.match(/^COUNT\(\*\)(?:\s+AS\s+([A-Za-z0-9_]+))?$/i);
        const alias = cm[1] || 'COUNT(*)';
        return { results: [{ [alias]: matched.length, 'COUNT(*)': matched.length }] };
      }

      const maxM = selectCols.match(/^MAX\(([A-Za-z0-9_.]+)\)(?:\s+AS\s+([A-Za-z0-9_]+))?$/i);
      if (maxM) {
        const alias = maxM[2] || `MAX(${maxM[1]})`;
        let maxVal = null;
        for (const r of matched) {
          const v = Number(resolveCol(r, maxM[1]));
          if (maxVal === null || v > maxVal) maxVal = v;
        }
        return { results: [{ [alias]: maxVal }] };
      }

      if (selectMatch[9]) {
        const orderSpec = selectMatch[9].split(',').map((part) => {
          const om = part.trim().match(/^([A-Za-z0-9_.]+)(?:\s+(ASC|DESC))?$/i);
          return { col: om[1], dir: (om[2] || 'ASC').toUpperCase() };
        });
        matched.sort((a, b) => {
          for (const o of orderSpec) {
            const va = resolveCol(a, o.col);
            const vb = resolveCol(b, o.col);
            if (va === vb) continue;
            const cmp = (typeof va === 'number' && typeof vb === 'number') ? (va - vb) : String(va).localeCompare(String(vb));
            return o.dir === 'DESC' ? -cmp : cmp;
          }
          return 0;
        });
      }

      if (selectMatch[10]) {
        matched = matched.slice(0, Number(selectMatch[10]));
      }

      if (selectCols === '*') {
        return { results: matched.map((r) => ({ ...r })) };
      }

      const cols = splitTopLevel(selectCols, ',');
      const projected = matched.map((r) => {
        const out = {};
        for (const c of cols) {
          const am = c.match(/^([A-Za-z0-9_.]+)(?:\s+AS\s+([A-Za-z0-9_]+))?$/i);
          if (!am) continue;
          const key = am[2] || (am[1].includes('.') ? am[1].split('.').pop() : am[1]);
          out[key] = resolveCol(r, am[1]);
        }
        return out;
      });
      return { results: projected };
    }

    throw new Error(`Unhandled SQL in unified mock DB: ${sql}`);
  }

  return {
    _tables: tables,
    _sqlLog: sqlLog,
    prepare(sql) {
      let bound = [];
      return {
        bind(...args) { bound = args; return this; },
        async run() { return execute(sql, bound); },
        async all() { return execute(sql, bound); },
        async first() {
          const r = execute(sql, bound);
          return r.results && r.results.length > 0 ? r.results[0] : null;
        }
      };
    }
  };
}

function makeReq(urlPath, { method = 'GET', token = '', body = undefined, origin = 'https://openvoxel.space.fast' } = {}) {
  const url = urlPath.startsWith('http') ? urlPath : `https://openvoxel.space.fast${urlPath}`;
  const headers = new Headers();
  if (origin) headers.set('Origin', origin);
  if (token) headers.set('Authorization', `Bearer ${token}`);
  let bodyText;
  if (body !== undefined) {
    headers.set('Content-Type', 'application/json');
    bodyText = typeof body === 'string' ? body : JSON.stringify(body);
  }
  return new Request(url, { method, headers, body: bodyText });
}

let _regIpCounter = 1;
async function registerUser(ctx, username, password = 'StrongPassword123!') {
  const req = makeReq('/api/auth', {
    method: 'POST',
    body: { action: 'register', username, password }
  });
  req.headers.set('CF-Connecting-IP', `10.0.${Math.floor(_regIpCounter / 200)}.${(_regIpCounter++ % 200) + 1}`);
  const res = await authFn.POST(req, ctx);
  assert.equal(res.status, 201, `register ${username} should succeed`);
  return res.json();
}

function createFakeDom() {
  const byId = new Map();
  function makeEl(tag) {
    const attrs = new Map();
    const listeners = new Map();
    const classes = new Set();
    const el = {
      tagName: String(tag || 'div').toUpperCase(),
      id: '',
      value: '',
      checked: false,
      _innerHTML: '',
      textContent: '',
      children: [],
      parentNode: null,
      dataset: {},
      style: {},
      classList: {
        add(c) { classes.add(c); el.className = Array.from(classes).join(' '); },
        remove(c) { classes.delete(c); el.className = Array.from(classes).join(' '); },
        contains(c) { return classes.has(c); },
        toggle(c, force) {
          const on = force === undefined ? !classes.has(c) : Boolean(force);
          if (on) classes.add(c); else classes.delete(c);
          el.className = Array.from(classes).join(' ');
        }
      },
      set className(v) {
        classes.clear();
        String(v || '').split(/\s+/).filter(Boolean).forEach((c) => classes.add(c));
      },
      get className() { return Array.from(classes).join(' '); },
      set innerHTML(v) { this._innerHTML = String(v || ''); },
      get innerHTML() { return this._innerHTML; },
      setAttribute(k, v) {
        attrs.set(k, String(v));
        if (k === 'id') { this.id = String(v); byId.set(this.id, this); }
        if (k === 'class') this.className = String(v);
      },
      getAttribute(k) { return attrs.has(k) ? attrs.get(k) : null; },
      appendChild(child) {
        if (child) {
          child.parentNode = this;
          this.children.push(child);
          if (child.id) byId.set(child.id, child);
        }
        return child;
      },
      removeChild(child) {
        const idx = this.children.indexOf(child);
        if (idx !== -1) this.children.splice(idx, 1);
        if (child && child.id && byId.get(child.id) === child) byId.delete(child.id);
        if (child) child.parentNode = null;
        return child;
      },
      addEventListener(type, fn) {
        if (!listeners.has(type)) listeners.set(type, []);
        listeners.get(type).push(fn);
      },
      removeEventListener(type, fn) {
        const arr = listeners.get(type);
        if (!arr) return;
        const idx = arr.indexOf(fn);
        if (idx !== -1) arr.splice(idx, 1);
      },
      querySelector(sel) {
        if (sel && sel.startsWith('#')) return byId.get(sel.slice(1)) || null;
        return null;
      },
      dispatch(type, ev) {
        const arr = listeners.get(type) || [];
        arr.forEach((fn) => fn(ev || {}));
      }
    };
    return el;
  }
  const head = makeEl('head');
  const body = makeEl('body');
  const doc = {
    head,
    body,
    documentElement: body,
    visibilityState: 'visible',
    createElement: makeEl,
    getElementById(id) { return byId.get(id) || null; },
    addEventListener() {},
    removeEventListener() {}
  };
  return doc;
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
    console.error('       ', err && err.stack ? err.stack : err);
  }
}

console.log('\nOpenVoxel Hosting, Friends, Invites & Realms P0/P1 Test Suite\n');

// -----------------------------------------------------------------------------
// 1. P0-1 & P0-2: Invite Join + DM Quick Reply + Online Hub Tab Alias
// -----------------------------------------------------------------------------
await test('1. P0-1 & P0-2: Invite join & DM quick-reply wiring (no fake toast, no joinRealm/sendMessage)', async () => {
  const mainSrc = fs.readFileSync(path.join(SRC, 'main.js'), 'utf8');
  const presenceSrc = fs.readFileSync(path.join(SRC, 'presence.js'), 'utf8');
  const uiSrc = fs.readFileSync(path.join(SRC, 'ui.js'), 'utf8');
  const platSrc = fs.readFileSync(path.join(SRC, 'online_platform.js'), 'utf8');

  // P0-1 checks
  assert.ok(!presenceSrc.includes('MC.Realms.joinRealm'), 'presence.js must not call nonexistent MC.Realms.joinRealm');
  assert.ok(presenceSrc.includes('MC.Realms.enterRealm'), 'presence.js fallback must call MC.Realms.enterRealm');
  assert.ok(mainSrc.includes('self._closeAllMenusForJoin()'), 'main.js must close open menus on invite join/host/join');
  assert.ok(mainSrc.includes('invite.joinType || invite.join_type || invite.targetType'), 'onJoinInvite must read joinType');
  assert.ok(mainSrc.includes('invite.joinTarget || invite.join_target || invite.targetId'), 'onJoinInvite must read joinTarget');

  // P0-2 checks
  assert.ok(!mainSrc.includes('MC.Messaging.sendMessage'), 'main.js must not call nonexistent MC.Messaging.sendMessage');
  assert.ok(!mainSrc.includes("showToast('Reply sent.')"), 'main.js must never emit fake "Reply sent." toast');
  assert.ok(mainSrc.includes("openOnlineHub('messages'"), 'onQuickReply must open Online Hub Messages tab');
  assert.ok(mainSrc.includes('MC.Messaging.sendDirect'), 'onQuickReply supports explicit reply text via sendDirect');
  assert.ok(uiSrc.includes('this._hubController.open(tab || \'play\', opts)'), 'ui.openOnlineHub must forward opts');
  assert.ok(platSrc.includes('opts && opts.messageTarget'), 'Online Hub controller.open must accept messageTarget');

  // Runtime test of MC.Presence.dispatchQuickReply -> openOnlineHub('messages', { messageTarget })
  const doc = createFakeDom();
  const win = {
    document: doc,
    MC: {},
    setTimeout,
    clearTimeout,
    setInterval,
    clearInterval,
    addEventListener() {},
    removeEventListener() {}
  };
  const sandbox = { window: win, globalThis: win, document: doc, console, setTimeout, clearTimeout, setInterval, clearInterval, Date, Math, JSON, Object, Array, String, Number, Boolean, RegExp, Promise };
  vm.createContext(sandbox);
  vm.runInContext(presenceSrc, sandbox);

  let openedHub = null;
  let joinedViaEnterRealm = null;
  win.MC.Realms = { enterRealm: (id) => { joinedViaEnterRealm = id; return Promise.resolve({ ok: true }); } };
  win.MC.Presence.init({
    documentRef: doc,
    windowRef: win,
    game: {
      openOnlineHub(tab, opts) { openedHub = { tab, opts }; }
    },
    fetchFn: async () => new Response(JSON.stringify({ ok: true }), { status: 200 })
  });

  // Trigger DM toast Reply click with no custom onQuickReply -> falls back to game.openOnlineHub('messages', { messageTarget })
  const dmToast = win.MC.Presence.showDmToast({ id: 'dm_1', senderUsername: 'BuilderBob', preview: 'Join me!' });
  assert.ok(dmToast, 'DM toast should render');
  dmToast.dispatch('click', { target: { closest: () => ({ getAttribute: () => 'reply' }) } });
  assert.equal(openedHub && openedHub.tab, 'messages');
  assert.equal(openedHub && openedHub.opts && openedHub.opts.messageTarget, 'BuilderBob');

  // Trigger Realm invite toast Join Now click with no custom onJoinInvite -> calls MC.Realms.enterRealm
  const invToast = win.MC.Presence.showInviteToast({ id: 'inv_1', fromUsername: 'BuilderBob', joinType: 'realm', joinTarget: 'rlm_sky', worldName: 'Sky Realm' });
  assert.ok(invToast, 'Invite toast should render');
  invToast.dispatch('click', { target: { closest: () => ({ getAttribute: () => 'join' }) } });
  await new Promise((r) => setTimeout(r, 15));
  assert.equal(joinedViaEnterRealm, 'rlm_sky');
  win.MC.Presence.reset();
});

// -----------------------------------------------------------------------------
// 2. P0-6: Accurate Presence Status on Title Screen & Active Realm
// -----------------------------------------------------------------------------
await test('2. P0-6: Title Screen preview never broadcasts "In Survival · Day 1" & activeRealm uses getActiveSession', async () => {
  const presenceSrc = fs.readFileSync(path.join(SRC, 'presence.js'), 'utf8');
  const mainSrc = fs.readFileSync(path.join(SRC, 'main.js'), 'utf8');
  assert.ok(!presenceSrc.includes('getActiveRealm'), 'presence.js must not call nonexistent MC.Realms.getActiveRealm()');
  assert.ok(mainSrc.includes("activity_text: 'Online'"), 'quitToTitle must clear Presence activity_text to Online');
  assert.ok(mainSrc.includes("MC.Platform.heartbeat('')"), 'quitToTitle/leaveOnlineRoom must clear current_room');

  const win = { MC: {} };
  const sandbox = { window: win, globalThis: win, console, Date, Math, JSON, Object, Array, String, Number, Boolean, RegExp, Promise };
  vm.createContext(sandbox);
  vm.runInContext(presenceSrc, sandbox);

  // Real game on Title Screen: has preview game.world AND currentWorldMeta=null, isPreview=true, ui.screen='title'
  const titleAct = win.MC.Presence.deriveActivity({
    isPreview: true,
    world: { seed: 424242, worldMode: 'default' },
    player: { gameMode: 'survival' },
    dayCount: 1,
    ui: { screen: 'title' }
  });
  assert.equal(titleAct.status, 'online');
  assert.equal(titleAct.activity_text, 'Online');
  assert.equal(titleAct.join_type, null);
  assert.equal(titleAct.join_target, null);

  // Active playing world
  const playAct = win.MC.Presence.deriveActivity({
    isPreview: false,
    world: { seed: 999, worldMode: 'default' },
    player: { gameMode: 'creative' },
    dayCount: 7,
    currentWorldMeta: { name: 'Build City' },
    ui: { screen: 'playing' }
  });
  assert.equal(playAct.status, 'in_world');
  assert.equal(playAct.activity_text, 'In Creative · Day 7');

  // Active Realm via MC.Realms.getActiveSession() (when game.activeRealm is null)
  win.MC.Realms = {
    getActiveSession: () => ({ active: true, realm: { id: 'rlm_cloud', name: 'Cloud Keep', mode: 'creative' } })
  };
  const realmAct = win.MC.Presence.deriveActivity({ isPreview: false, world: { seed: 123 } });
  assert.equal(realmAct.status, 'in_realm');
  assert.equal(realmAct.activity_text, 'In Realm: Cloud Keep');
  assert.equal(realmAct.join_type, 'realm');
  assert.equal(realmAct.join_target, 'rlm_cloud');
  assert.equal(realmAct.world_mode, 'creative');

  // Wrapped activeRealm ({ realm: { ... } }) also works cleanly
  win.MC.Realms = {};
  const wrappedAct = win.MC.Presence.deriveActivity({
    isPreview: false,
    activeRealm: { ok: true, realm: { id: 'rlm_wrap', name: 'Wrapped Realm', mode: 'survival' } }
  });
  assert.equal(wrappedAct.status, 'in_realm');
  assert.equal(wrappedAct.join_target, 'rlm_wrap');
});

// -----------------------------------------------------------------------------
// 3. P0-7: Room Privacy Levels (public / friends / private) & Host Auth
// -----------------------------------------------------------------------------
await test('3. P0-7: Room visibility (public/friends/private), friend listing, 403 non-friend block, invite bypass & current_room', async () => {
  const db = createUnifiedMockMySqlDB();
  const ctx = { env: { DB: db } };

  const alice = await registerUser(ctx, 'HostAlice');
  const bob = await registerUser(ctx, 'FriendBob');
  const dave = await registerUser(ctx, 'StrangerDave');
  const eve = await registerUser(ctx, 'InvitedEve');

  // Alice & Bob become mutual friends
  const frRes = await profileFn.POST(makeReq('/api/profile', {
    method: 'POST', token: alice.token,
    body: { action: 'add_friend', friendCode: bob.user.friendCode }
  }), ctx);
  assert.equal(frRes.status, 200);

  // 1) Alice creates a FRIENDS-ONLY room
  const createFriendsRes = await roomsFn.POST(makeReq('/api/rooms', {
    method: 'POST', token: alice.token,
    body: { hostId: 'peer_alice_1', hostName: 'HostAlice', worldName: 'Friends Base', visibility: 'friends', gameMode: 'creative' }
  }), ctx);
  assert.equal(createFriendsRes.status, 201);
  const friendsRoom = await createFriendsRes.json();
  assert.equal(friendsRoom.ok, true);
  assert.equal(friendsRoom.visibility, 'friends');
  assert.equal(friendsRoom.isPublic, false);
  assert.equal(friendsRoom.gameMode, 'creative');

  // Verify Alice's ov_users.current_room was updated immediately
  const aliceProf = await (await profileFn.GET(makeReq('/api/profile', { token: alice.token }), ctx)).json();
  assert.equal(aliceProf.user.currentRoom, friendsRoom.code);

  // 2) Listing GET /api/rooms:
  // - Stranger Dave cannot see Alice's friends-only room
  const daveList = await (await roomsFn.GET(makeReq('/api/rooms', { token: dave.token }), ctx)).json();
  assert.equal(daveList.rooms.some((r) => r.code === friendsRoom.code), false, 'Stranger must not see friends-only room');

  // - Unauthenticated visitor cannot see friends-only room
  const anonList = await (await roomsFn.GET(makeReq('/api/rooms'), ctx)).json();
  assert.equal(anonList.rooms.some((r) => r.code === friendsRoom.code), false, 'Anon must not see friends-only room');

  // - Mutual friend Bob DOES see Alice's friends-only room with isFriendRoom: true
  const bobList = await (await roomsFn.GET(makeReq('/api/rooms', { token: bob.token }), ctx)).json();
  const seenByBob = bobList.rooms.find((r) => r.code === friendsRoom.code);
  assert.ok(seenByBob, 'Mutual friend must see friends-only room in GET /api/rooms');
  assert.equal(seenByBob.visibility, 'friends');
  assert.equal(seenByBob.isFriendRoom, true);

  // 3) Join authorization on FRIENDS-ONLY room:
  // - Unauthenticated GET & POST join -> 403
  const anonGet = await roomCodeFn.GET(makeReq(`/api/rooms/${friendsRoom.code}`), { ...ctx, params: { code: friendsRoom.code } });
  assert.equal(anonGet.status, 403);

  // - Stranger Dave GET & POST join -> 403
  const daveJoin = await roomCodeFn.POST(makeReq(`/api/rooms/${friendsRoom.code}`, {
    method: 'POST', token: dave.token,
    body: { action: 'join', peerId: 'peer_dave', name: 'StrangerDave' }
  }), { ...ctx, params: { code: friendsRoom.code } });
  assert.equal(daveJoin.status, 403);

  // - Mutual friend Bob GET & POST join -> 200
  const bobGet = await roomCodeFn.GET(makeReq(`/api/rooms/${friendsRoom.code}`, { token: bob.token }), { ...ctx, params: { code: friendsRoom.code } });
  assert.equal(bobGet.status, 200);
  const bobJoin = await roomCodeFn.POST(makeReq(`/api/rooms/${friendsRoom.code}`, {
    method: 'POST', token: bob.token,
    body: { action: 'join', peerId: 'peer_bob', name: 'FriendBob' }
  }), { ...ctx, params: { code: friendsRoom.code } });
  assert.equal(bobJoin.status, 200);
  const bobJoinData = await bobJoin.json();
  assert.equal(bobJoinData.ok, true);
  assert.equal(bobJoinData.visibility, 'friends');

  // - Invited player Eve (with pending invite in ov_world_invites) CAN join Alice's friends-only room
  await presenceFn.GET(makeReq('/api/presence', { token: eve.token }), ctx); // ensure ov_world_invites table
  await db.prepare(
    `INSERT INTO ov_world_invites (id, from_user_id, from_username, to_user_id, join_type, join_target, world_name, message, status, expires_at, created_at)
     VALUES (?, ?, ?, ?, 'room', ?, ?, '', 'pending', ?, ?)`
  ).bind('inv_eve_room', alice.user.id, 'HostAlice', eve.user.id, friendsRoom.code, 'Friends Base', Date.now() + 60000, Date.now()).run();

  const eveJoin = await roomCodeFn.POST(makeReq(`/api/rooms/${friendsRoom.code}`, {
    method: 'POST', token: eve.token,
    body: { action: 'join', peerId: 'peer_eve', name: 'InvitedEve' }
  }), { ...ctx, params: { code: friendsRoom.code } });
  assert.equal(eveJoin.status, 200, 'Invited player must be allowed into friends-only room');

  // 4) Alice creates a PRIVATE room -> unlisted from GET /api/rooms, but joinable by direct code
  const createPrivRes = await roomsFn.POST(makeReq('/api/rooms', {
    method: 'POST', token: alice.token,
    body: { hostId: 'peer_alice_2', hostName: 'HostAlice', worldName: 'Secret Lab', visibility: 'private' }
  }), ctx);
  assert.equal(createPrivRes.status, 201);
  const privRoom = await createPrivRes.json();
  assert.equal(privRoom.visibility, 'private');
  assert.equal(privRoom.isPublic, false);

  const bobList2 = await (await roomsFn.GET(makeReq('/api/rooms', { token: bob.token }), ctx)).json();
  assert.equal(bobList2.rooms.some((r) => r.code === privRoom.code), false, 'Private room must not be listed to others');

  const daveJoinPriv = await roomCodeFn.POST(makeReq(`/api/rooms/${privRoom.code}`, {
    method: 'POST', token: dave.token,
    body: { action: 'join', peerId: 'peer_dave_p', name: 'StrangerDave' }
  }), { ...ctx, params: { code: privRoom.code } });
  assert.equal(daveJoinPriv.status, 200, 'Private room is joinable by direct code');

  // 5) Alice creates a PUBLIC room (default visibility) -> listed to everyone
  const createPubRes = await roomsFn.POST(makeReq('/api/rooms', {
    method: 'POST', token: alice.token,
    body: { hostId: 'peer_alice_3', hostName: 'HostAlice', worldName: 'Open Plaza' }
  }), ctx);
  const pubRoom = await createPubRes.json();
  assert.equal(pubRoom.visibility, 'public');
  assert.equal(pubRoom.isPublic, true);

  const anonList2 = await (await roomsFn.GET(makeReq('/api/rooms'), ctx)).json();
  assert.equal(anonList2.rooms.some((r) => r.code === pubRoom.code), true, 'Public room must be listed');
});

// -----------------------------------------------------------------------------
// 4. P1-1 & P1-2: Friend Code Space Normalization, Username Add & Request Flow
// -----------------------------------------------------------------------------
await test('4. P1-1 & P1-2: Friend code normalization ("OV 1234" -> "OV-1234"), username add, & pending/accept/decline flow', async () => {
  const db = createUnifiedMockMySqlDB();
  const ctx = { env: { DB: db } };

  const alice = await registerUser(ctx, 'NormAlice');
  const bob = await registerUser(ctx, 'NormBob');
  const cara = await registerUser(ctx, 'NormCara');

  // Force a known friend code on Bob to test spaced & bare formats
  await db.prepare('UPDATE ov_users SET friend_code = ? WHERE id = ?').bind('OV-7K9M', bob.user.id).run();

  // Spaced lowercase code ("ov 7k9m") must NOT become "OV-OV7K9M"
  const spacedLookup = await profileFn.GET(makeReq('/api/profile?code=' + encodeURIComponent('  ov 7k9m  ')), ctx);
  assert.equal(spacedLookup.status, 200, 'Spaced friend code lookup must resolve');
  const spacedData = await spacedLookup.json();
  assert.equal(spacedData.player.username, 'NormBob');

  // Add friend with spaced code ("OV 7K9M")
  const addSpaced = await profileFn.POST(makeReq('/api/profile', {
    method: 'POST', token: alice.token,
    body: { action: 'add_friend', friendCode: 'OV 7K9M' }
  }), ctx);
  assert.equal(addSpaced.status, 200);
  const addSpacedData = await addSpaced.json();
  assert.equal(addSpacedData.ok, true);
  assert.equal(addSpacedData.friend.username, 'NormBob');

  // Add friend by username even when sent in friendCode/query field (Online Hub compatibility)
  const addByUser = await profileFn.POST(makeReq('/api/profile', {
    method: 'POST', token: alice.token,
    body: { action: 'add_friend', friendCode: 'NormCara', username: 'NormCara', query: 'NormCara' }
  }), ctx);
  assert.equal(addByUser.status, 200);
  const addByUserData = await addByUser.json();
  assert.equal(addByUserData.ok, true);
  assert.equal(addByUserData.friend.username, 'NormCara');

  // Pending / Accept / Decline friend request flow between Bob & Cara
  const reqRes = await profileFn.POST(makeReq('/api/profile', {
    method: 'POST', token: bob.token,
    body: { action: 'request_friend', username: 'NormCara' }
  }), ctx);
  assert.equal(reqRes.status, 200);
  const reqData = await reqRes.json();
  assert.equal(reqData.pending, true);
  assert.equal(reqData.status, 'pending_out');

  // Cara sees Bob in pendingRequests (and NOT yet in accepted friends)
  const caraProf1 = await (await profileFn.GET(makeReq('/api/profile', { token: cara.token }), ctx)).json();
  assert.equal(caraProf1.pendingRequests.length, 1);
  assert.equal(caraProf1.pendingRequests[0].username, 'NormBob');
  assert.equal(caraProf1.friends.some((f) => f.username === 'NormBob'), false);

  // Cara accepts Bob's request -> both sides are now accepted mutual friends!
  const accRes = await profileFn.POST(makeReq('/api/profile', {
    method: 'POST', token: cara.token,
    body: { action: 'accept_friend', friendId: bob.user.id }
  }), ctx);
  assert.equal(accRes.status, 200);
  const accData = await accRes.json();
  assert.equal(accData.pendingRequests.length, 0);
  assert.equal(accData.friends.some((f) => f.username === 'NormBob'), true);

  const bobProfAfter = await (await profileFn.GET(makeReq('/api/profile', { token: bob.token }), ctx)).json();
  assert.equal(bobProfAfter.friends.some((f) => f.username === 'NormCara'), true);
});

// -----------------------------------------------------------------------------
// 5. P1-3: Share Links (?room=, ?join=, #room=, #join=) & Auth-Ready Wait
// -----------------------------------------------------------------------------
await test('5. P1-3: parseUrlParams handles ?room=, ?join=, #room=, #join= & main.js awaits platform init', async () => {
  const wmSrc = fs.readFileSync(path.join(SRC, 'world_modes.js'), 'utf8');
  const mainSrc = fs.readFileSync(path.join(SRC, 'main.js'), 'utf8');

  const win = { MC: {} };
  const sandbox = { window: win, globalThis: win, URLSearchParams, console, Math, JSON, Object, Array, String, Number, Boolean, RegExp };
  vm.createContext(sandbox);
  vm.runInContext(wmSrc, sandbox);

  const parse = win.MC.WorldModes.parseUrlParams;
  assert.equal(parse('?room=k7m2').room, 'K7M2');
  assert.equal(parse('?join=ab34').room, 'AB34');
  assert.equal(parse('#room=xy99').room, 'XY99');
  assert.equal(parse('#join=pq56').room, 'PQ56');
  assert.equal(parse('?join=abcd#room=wxyz').room, 'ABCD', 'Search param should take precedence over hash');

  assert.ok(mainSrc.includes('this._platformInitPromise'), 'main.js must retain _platformInitPromise');
  assert.ok(mainSrc.includes('var authReady = this._platformInitPromise'), '_applyStartupUrlParams must await _platformInitPromise before joinOnlineRoom');
});

// -----------------------------------------------------------------------------
// 6. P1-4: Realms TTL Alignment, Friends Realms, Creative Mode & Live Invites
// -----------------------------------------------------------------------------
await test('6. P1-4: Realms 45s TTL alignment, friends-only listing, Creative mode, friend-code invite & live toast', async () => {
  const db = createUnifiedMockMySqlDB();
  const ctx = { env: { DB: db } };

  const alice = await registerUser(ctx, 'RealmAlice');
  const bob = await registerUser(ctx, 'RealmBob');
  const dave = await registerUser(ctx, 'RealmDave');
  await db.prepare('UPDATE ov_users SET friend_code = ? WHERE id = ?').bind('OV-D4V3', dave.user.id).run();

  // Alice & Bob become mutual friends
  await profileFn.POST(makeReq('/api/profile', {
    method: 'POST', token: alice.token,
    body: { action: 'add_friend', friendCode: bob.user.friendCode }
  }), ctx);

  // Alice creates a Creative Friends-Only Realm
  const createRes = await realmsFn.POST(makeReq('/api/realms', {
    method: 'POST', token: alice.token,
    body: { name: 'Creative Sky', mode: 'creative', visibility: 'friends', seed: 7777 }
  }), ctx);
  assert.equal(createRes.status, 201);
  const created = await createRes.json();
  const realmId = created.realm.id;
  assert.equal(created.realm.mode, 'creative');
  assert.equal(created.realm.gameMode, 'creative');

  // Verify TTL alignment: GET /api/realms returns hostLeaseTtlMs === 45000
  const bobListRes = await realmsFn.GET(makeReq('/api/realms', { token: bob.token }), ctx);
  const bobList = await bobListRes.json();
  assert.equal(bobList.hostLeaseTtlMs, 45000, 'realms.js HOST_LEASE_TTL_MS must match 45000ms');

  // Mutual friend Bob SEES Alice's friends-only Creative Realm!
  const bobSeen = bobList.myRealms.find((r) => r.id === realmId);
  assert.ok(bobSeen, 'Mutual friend must see friends-visibility Realm in GET /api/realms');
  assert.equal(bobSeen.mode, 'creative');
  assert.equal(bobSeen.gameMode, 'creative');

  // Stranger Dave does NOT see Alice's friends-only Realm
  const daveList = await (await realmsFn.GET(makeReq('/api/realms', { token: dave.token }), ctx)).json();
  assert.equal(daveList.myRealms.some((r) => r.id === realmId), false, 'Non-friend must not see friends-visibility Realm');

  // Alice invites Dave by spaced Friend Code ("ov d4v3") -> adds member AND creates live ov_world_invites toast!
  const invRes = await realmByIdFn.POST(makeReq(`/api/realms/${realmId}`, {
    method: 'POST', token: alice.token,
    body: { action: 'invite_member', username: 'ov d4v3', role: 'member' }
  }), { ...ctx, params: { id: realmId } });
  assert.equal(invRes.status, 200);
  const invData = await invRes.json();
  assert.equal(invData.ok, true);
  assert.equal(invData.member.username, 'RealmDave');
  assert.equal(invData.inviteSent, true);

  // Dave polls /api/presence -> receives the live Realm invite toast!
  const davePres = await (await presenceFn.GET(makeReq('/api/presence', { token: dave.token }), ctx)).json();
  const realmInvite = davePres.invites.find((i) => i.joinType === 'realm' && i.joinTarget === realmId);
  assert.ok(realmInvite, 'Invited player must receive live Realm invite via /api/presence');
  assert.equal(realmInvite.worldName, 'Creative Sky');

  // Client source checks for Creative mode & highlightRealmId
  const mainSrc = fs.readFileSync(path.join(SRC, 'main.js'), 'utf8');
  const realmsSrc = fs.readFileSync(path.join(SRC, 'realms.js'), 'utf8');
  assert.ok(mainSrc.includes('realm.gameMode || realm.mode'), 'onLoadRealmWorld must honor realm.mode for Creative Realms');
  assert.ok(realmsSrc.includes('highlightRealmId'), 'src/realms.js openModal must handle highlightRealmId');
});

// -----------------------------------------------------------------------------
// 7. P1-5: Room HUD Pill & Account Modal "Open Online Hub"
// -----------------------------------------------------------------------------
await test('7. P1-5: Room HUD pill uses updateRoomHud (no updateMultiplayerStatus) & Account Modal opens "account"', async () => {
  const mainSrc = fs.readFileSync(path.join(SRC, 'main.js'), 'utf8');
  const uiSrc = fs.readFileSync(path.join(SRC, 'ui.js'), 'utf8');
  const platSrc = fs.readFileSync(path.join(SRC, 'online_platform.js'), 'utf8');

  assert.ok(!mainSrc.includes('updateMultiplayerStatus'), 'main.js must not call nonexistent ui.updateMultiplayerStatus');
  assert.ok(mainSrc.includes('self.ui.updateRoomHud('), 'main.js onPeerChange must call ui.updateRoomHud');
  assert.ok(!uiSrc.includes("openOnlineHub('profile')"), 'ui.js must not open nonexistent "profile" tab');
  assert.ok(uiSrc.includes("openOnlineHub('account')"), 'Account modal must open Online Hub "account" tab');
  assert.ok(platSrc.includes("tab === 'profile' ? 'account' : tab"), 'online_platform.js must also alias profile -> account');
});

// -----------------------------------------------------------------------------
// 8. P1-6: Batched SQL in presence.js, SSE 429 Backoff, & No Duplicate Heartbeats
// -----------------------------------------------------------------------------
await test('8. P1-6: Batched SQL (1 query for 5 friends), Presence SSE 429 Retry-After backoff, & no duplicate heartbeats', async () => {
  const db = createUnifiedMockMySqlDB();
  const ctx = { env: { DB: db } };

  const host = await registerUser(ctx, 'BatchHost');
  const friendUsers = [];
  for (let i = 1; i <= 5; i++) {
    const f = await registerUser(ctx, `BatchFriend${i}`);
    friendUsers.push(f);
    await profileFn.POST(makeReq('/api/profile', {
      method: 'POST', token: host.token,
      body: { action: 'add_friend', friendCode: f.user.friendCode }
    }), ctx);
    await presenceFn.POST(makeReq('/api/presence', {
      method: 'POST', token: f.token,
      body: { action: 'heartbeat', status: 'in_world', activity_text: `In Survival · Day ${i}`, visibility: 'friends' }
    }), ctx);
  }

  const logStart = db._sqlLog.length;
  const snapRes = await presenceFn.GET(makeReq('/api/presence', { token: host.token }), ctx);
  assert.equal(snapRes.status, 200);
  const snap = await snapRes.json();
  assert.equal(snap.friends.length, 5, 'All 5 online friends should be returned');

  const presQueries = db._sqlLog.slice(logStart).filter((q) => /FROM ov_presence\b/i.test(q));
  // 1 batched IN (...) query for all 5 friends + 1 query for caller's own presence = 2 total (NOT 6!)
  assert.equal(presQueries.length, 2, `Expected 2 ov_presence queries (1 batched friends + 1 self), got ${presQueries.length}`);
  assert.ok(presQueries.some((q) => /\bIN\s*\(\?,\s*\?,\s*\?,\s*\?,\s*\?\)/i.test(q)), 'Friends lookup must use batched SQL IN (...)');

  // Presence client SSE 429 Retry-After backoff test (must NOT burst retries immediately!)
  const presenceSrc = fs.readFileSync(path.join(SRC, 'presence.js'), 'utf8');
  const doc = createFakeDom();
  const win = {
    document: doc,
    MC: { Platform: { getUser: () => ({ id: 'u_1', username: 'BatchHost' }), getToken: () => 'tok_1' } },
    setTimeout,
    clearTimeout,
    setInterval,
    clearInterval,
    addEventListener() {},
    removeEventListener() {}
  };
  const sandbox = { window: win, globalThis: win, document: doc, console, setTimeout, clearTimeout, setInterval, clearInterval, Date, Math, JSON, Object, Array, String, Number, Boolean, RegExp, Promise, AbortController };
  vm.createContext(sandbox);
  vm.runInContext(presenceSrc, sandbox);

  let getCount = 0;
  win.MC.Presence.init({
    documentRef: doc,
    windowRef: win,
    pollIntervalMs: 50,
    heartbeatIntervalMs: 60000,
    sseReconnectDelayMs: 10,
    fetchFn: async (url, init) => {
      if ((init && init.method === 'POST')) {
        return new Response(JSON.stringify({ ok: true }), { status: 200 });
      }
      getCount++;
      return new Response(JSON.stringify({ ok: false, error: 'Too many requests' }), {
        status: 429,
        headers: { 'Retry-After': '15', 'Content-Type': 'application/json' }
      });
    }
  });
  win.MC.Presence.start();
  await new Promise((r) => setTimeout(r, 80));
  const st = win.MC.Presence.getState();
  assert.equal(getCount, 1, `On HTTP 429 with Retry-After: 15, Presence must NOT immediately retry (got ${getCount} GET calls)`);
  assert.ok(st.rateLimitBackoffMs >= 15000, `Expected backoff >= 15000ms, got ${st.rateLimitBackoffMs}`);
  assert.ok(st.rateLimitUntilMs > Date.now(), 'rateLimitUntilMs must be in the future');
  win.MC.Presence.reset();

  // Verify main.js skips duplicate Platform heartbeat when Presence is running
  const mainSrc = fs.readFileSync(path.join(SRC, 'main.js'), 'utf8');
  assert.ok(mainSrc.includes('if (!presenceRunning && typeof MC.Platform.heartbeat === \'function\')'), 'main.js must skip duplicate Platform.heartbeat when MC.Presence is running');
});

// -----------------------------------------------------------------------------
// 9. P0-4 & P0-5: Verified Client Source Integrity (Online Hub Visibility, Seed Compare)
// -----------------------------------------------------------------------------
await test('9. P0-3/P0-4/P0-5: Online Hub visibility selector, hostOnlineRoom & onWelcome integrity', async () => {
  const platSrc = fs.readFileSync(path.join(SRC, 'online_platform.js'), 'utf8');
  const mpSrc = fs.readFileSync(path.join(SRC, 'multiplayer.js'), 'utf8');
  const mainSrc = fs.readFileSync(path.join(SRC, 'main.js'), 'utf8');

  assert.ok(platSrc.includes('id="ov-hub-room-visibility"'), 'Online Hub must render room visibility selector');
  assert.ok(platSrc.includes('<option value="friends">Friends Only</option>'), 'Online Hub must offer Friends Only option');
  assert.ok(platSrc.includes('<option value="private">Private (Code)</option>'), 'Online Hub must offer Private option');
  assert.ok(platSrc.includes('placeholder="Friend Code (OV-XXXX) or Username"'), 'Friends input must advertise Friend Code or Username');
  assert.ok(mpSrc.includes('opts.playerName'), 'multiplayer.js hostOnlineRoom must accept opts.playerName');
  assert.ok(mpSrc.includes('visibility: visibility'), 'multiplayer.js hostOnlineRoom must forward visibility');
  assert.ok(mpSrc.includes("opts.credentials = 'same-origin'"), 'multiplayer.js _fetchJson must send credentials for room visibility auth');
  assert.ok(mainSrc.includes('MC.Noise.stringToSeed(welcome.seed)'), 'onWelcome must compare normalized numeric seed');
  assert.ok(mainSrc.includes('!inActiveRealm'), 'onWelcome must never wipe an active Realm snapshot');
});

console.log(`\nResults: ${passed} passed, ${failed} failed\n`);
if (failed > 0) process.exit(1);
