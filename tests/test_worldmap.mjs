#!/usr/bin/env node
/**
 * OpenVoxel — Live Web World Map Portal Test Suite
 *
 * Tests:
 *  - functions/api/worldmap.js  (register_world, public/private visibility, upload_tiles, viewport queries,
 *                                marker validation/XSS/50-cap/delete, live pin heartbeat & 90s stale expiry,
 *                                strict CORS/CSRF/security headers, safe 500 error masking, MySQL-only SQL)
 *  - src/worldmap.js            (chunk surface+height+waterDepth+biome encoder/decoder roundtrip, biome tints,
 *                                dirty tracking, escHtml XSS protection, end-to-end syncNow -> API handler)
 *  - map.html                   (static sanity checks: zero external CDN links, dual-mode UI, /api/worldmap,
 *                                visibility-aware refresh, Play OpenVoxel CTA, XSS escaping)
 *
 * Usage: node tests/test_worldmap.mjs
 */

import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

import * as authFn from '../functions/api/auth.js';
import * as worldmapFn from '../functions/api/worldmap.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT = path.resolve(__dirname, '..');

// =============================================================================
// In-Memory MySQL-Compatible D1 Mock (env.DB)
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
      const assigns = splitTopLevel(updMatch[2], ',').map((a) => {
        const am = a.match(/^([A-Za-z0-9_]+)\s*=\s*(.+)$/);
        if (!am) throw new Error(`Bad UPDATE SET: ${a}`);
        return { col: am[1].trim(), val: parseLiteral(am[2], params, cursor) };
      });
      const pred = makeWherePredicate(updMatch[3], params, cursor);
      let changes = 0;
      for (const row of tbl.rows) {
        if (pred(row)) {
          for (const a of assigns) row[a.col] = a.val;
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
      /^SELECT\s+(.+?)\s+FROM\s+([A-Za-z0-9_]+)(?:\s+WHERE\s+(.+?))?(?:\s+ORDER BY\s+(.+?))?(?:\s+LIMIT\s+(\d+|\?))?$/i
    );
    if (selMatch) {
      const selectColsRaw = selMatch[1].trim();
      const tableName = selMatch[2].trim();
      const tbl = tables.get(tableName);
      if (!tbl) throw new Error(`Table does not exist: ${tableName}`);
      const pred = makeWherePredicate(selMatch[3], params, cursor);
      let rows = tbl.rows.filter(pred).map((r) => ({ ...r }));

      const countM = selectColsRaw.match(/^COUNT\(\*\)\s+AS\s+([A-Za-z0-9_]+)$/i);
      if (countM) {
        return { results: [{ [countM[1]]: rows.length }], success: true, meta: { changes: 0 } };
      }

      if (selMatch[4]) {
        const orderSpecs = splitTopLevel(selMatch[4], ',').map((part) => {
          const om = part.trim().match(/^([A-Za-z0-9_.]+)(?:\s+(ASC|DESC))?$/i);
          return { col: om[1], desc: om[2] && om[2].toUpperCase() === 'DESC' };
        });
        rows.sort((a, b) => {
          for (const sp of orderSpecs) {
            const va = resolveCol(a, sp.col);
            const vb = resolveCol(b, sp.col);
            if (va === vb) continue;
            const cmp = va < vb ? -1 : 1;
            return sp.desc ? -cmp : cmp;
          }
          return 0;
        });
      }

      if (selMatch[5]) {
        const lim = selMatch[5] === '?' ? Number(params[cursor.idx++]) : Number(selMatch[5]);
        rows = rows.slice(0, lim);
      }

      if (selectColsRaw !== '*') {
        const cols = splitTopLevel(selectColsRaw, ',').map((c) => {
          const am = c.match(/^([A-Za-z0-9_.]+)\s+AS\s+([A-Za-z0-9_]+)$/i);
          if (am) return { src: am[1], dst: am[2] };
          return { src: c.trim(), dst: c.trim() };
        });
        rows = rows.map((r) => {
          const out = {};
          for (const c of cols) out[c.dst] = resolveCol(r, c.src);
          return out;
        });
      }

      return { results: rows, success: true, meta: { changes: 0 } };
    }

    throw new Error(`Unsupported SQL in mock MySQL DB: ${sql}`);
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
        async first() {
          const r = execute(sql, bound);
          return r.results.length > 0 ? r.results[0] : null;
        },
        async all() {
          return execute(sql, bound);
        }
      };
    }
  };
}

function makeReq(url, method = 'GET', body = null, headers = {}) {
  const hdrs = new Headers(headers);
  if (body !== null && !hdrs.has('Content-Type')) {
    hdrs.set('Content-Type', 'application/json');
  }
  return new Request(url, {
    method,
    headers: hdrs,
    body: body !== null ? (typeof body === 'string' ? body : JSON.stringify(body)) : undefined
  });
}

async function registerUser(db, username, password) {
  const req = makeReq(
    'https://openvoxel.space.fast/api/auth',
    'POST',
    { action: 'register', username, password },
    { Origin: 'https://openvoxel.space.fast' }
  );
  const res = await authFn.POST(req, { env: { DB: db } });
  const data = await res.json();
  assert.equal(res.status, 201, `Failed registering ${username}: ${JSON.stringify(data)}`);
  return { user: data.user, token: data.token };
}

function sampleTilePayload(tx, tz, fillByte = 100) {
  const rgb = Buffer.alloc(16 * 16 * 3, fillByte);
  const hd = Buffer.alloc(16 * 16 * 2, 64);
  const biomes = Buffer.alloc(16 * 16, 2);
  return {
    tx,
    tz,
    surface_b64: rgb.toString('base64'),
    height_b64: hd.toString('base64'),
    biome_b64: biomes.toString('base64')
  };
}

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

console.log('OpenVoxel Live Web World Map Test Suite\n');

// -----------------------------------------------------------------------------
// 1. Syntax checks
// -----------------------------------------------------------------------------
await test('Syntax checks pass for functions/api/worldmap.js and src/worldmap.js', async () => {
  execFileSync(process.execPath, ['--check', path.join(ROOT, 'functions/api/worldmap.js')]);
  execFileSync(process.execPath, ['--check', path.join(ROOT, 'src/worldmap.js')]);
});

// -----------------------------------------------------------------------------
// 2. Backend API tests: registration, visibility, tiles, markers, pins, security
// -----------------------------------------------------------------------------
const db = createMockMySqlDB();
authFn.resetAuthRateLimits();
worldmapFn.resetWorldMapRateLimits();

const alice = await registerUser(db, 'AliceBuilder', 'StrongPass123!');
const bob = await registerUser(db, 'BobExplorer', 'AnotherPass456!');

await test('register_world creates public & private worlds and enforces ownership', async () => {
  // Register public world as Alice
  const r1 = await worldmapFn.POST(
    makeReq('https://openvoxel.space.fast/api/worldmap', 'POST', {
      action: 'register_world',
      worldId: 'alice_overworld',
      name: 'Alice Citadel',
      seed: 424242,
      mode: 'default',
      isPublic: true,
      spawnX: 12,
      spawnZ: -24
    }, {
      Origin: 'https://openvoxel.space.fast',
      Authorization: `Bearer ${alice.token}`
    }),
    { env: { DB: db } }
  );
  const d1 = await r1.json();
  assert.equal(r1.status, 201);
  assert.equal(d1.ok, true);
  assert.equal(d1.world.worldId, 'alice_overworld');
  assert.equal(d1.world.isPublic, true);
  assert.equal(d1.world.ownerName, 'AliceBuilder');

  // Register private world as Alice
  const r2 = await worldmapFn.POST(
    makeReq('https://openvoxel.space.fast/api/worldmap', 'POST', {
      action: 'register_world',
      worldId: 'alice_secret_base',
      name: 'Secret Bunker',
      seed: 999111,
      mode: 'amplified',
      isPublic: false
    }, {
      Origin: 'https://openvoxel.space.fast',
      Authorization: `Bearer ${alice.token}`
    }),
    { env: { DB: db } }
  );
  const d2 = await r2.json();
  assert.equal(r2.status, 201);
  assert.equal(d2.world.isPublic, false);

  // Bob cannot hijack Alice's world
  const r3 = await worldmapFn.POST(
    makeReq('https://openvoxel.space.fast/api/worldmap', 'POST', {
      action: 'register_world',
      worldId: 'alice_overworld',
      name: 'Hijacked Name'
    }, {
      Origin: 'https://openvoxel.space.fast',
      Authorization: `Bearer ${bob.token}`
    }),
    { env: { DB: db } }
  );
  assert.equal(r3.status, 403);

  // Invalid worldId rejected
  const r4 = await worldmapFn.POST(
    makeReq('https://openvoxel.space.fast/api/worldmap', 'POST', {
      action: 'register_world',
      worldId: '../bad/id!'
    }, {
      Origin: 'https://openvoxel.space.fast',
      Authorization: `Bearer ${alice.token}`
    }),
    { env: { DB: db } }
  );
  assert.equal(r4.status, 400);
});

await test('Private vs public visibility enforcement on GET /api/worldmap', async () => {
  // Anonymous list sees only public world
  const anonListRes = await worldmapFn.GET(
    makeReq('https://openvoxel.space.fast/api/worldmap'),
    { env: { DB: db } }
  );
  const anonList = await anonListRes.json();
  assert.equal(anonListRes.status, 200);
  assert.equal(anonList.worlds.length, 1);
  assert.equal(anonList.worlds[0].worldId, 'alice_overworld');

  // Alice list sees both public and own private world
  const aliceListRes = await worldmapFn.GET(
    makeReq('https://openvoxel.space.fast/api/worldmap', 'GET', null, {
      Authorization: `Bearer ${alice.token}`
    }),
    { env: { DB: db } }
  );
  const aliceList = await aliceListRes.json();
  assert.equal(aliceListRes.status, 200);
  assert.equal(aliceList.worlds.length, 2);

  // Anonymous & Bob are blocked (403) from private world detail
  const anonPriv = await worldmapFn.GET(
    makeReq('https://openvoxel.space.fast/api/worldmap?worldId=alice_secret_base'),
    { env: { DB: db } }
  );
  assert.equal(anonPriv.status, 403);
  const anonPrivData = await anonPriv.json();
  assert.equal(anonPrivData.private, true);

  const bobPriv = await worldmapFn.GET(
    makeReq('https://openvoxel.space.fast/api/worldmap?worldId=alice_secret_base', 'GET', null, {
      Authorization: `Bearer ${bob.token}`
    }),
    { env: { DB: db } }
  );
  assert.equal(bobPriv.status, 403);

  // Owner Alice can read own private world
  const alicePriv = await worldmapFn.GET(
    makeReq('https://openvoxel.space.fast/api/worldmap?worldId=alice_secret_base', 'GET', null, {
      Authorization: `Bearer ${alice.token}`
    }),
    { env: { DB: db } }
  );
  const alicePrivData = await alicePriv.json();
  assert.equal(alicePriv.status, 200);
  assert.equal(alicePrivData.canEdit, true);
  assert.equal(alicePrivData.world.name, 'Secret Bunker');
});

await test('upload_tiles batch upsert, limits, ownership, and viewport query', async () => {
  // Owner uploads 4 tiles
  const tiles = [
    sampleTilePayload(0, 0, 110),
    sampleTilePayload(1, 0, 120),
    sampleTilePayload(0, 1, 130),
    sampleTilePayload(5, 5, 140)
  ];
  const upRes = await worldmapFn.POST(
    makeReq('https://openvoxel.space.fast/api/worldmap', 'POST', {
      action: 'upload_tiles',
      worldId: 'alice_overworld',
      tiles
    }, {
      Origin: 'https://openvoxel.space.fast',
      Authorization: `Bearer ${alice.token}`
    }),
    { env: { DB: db } }
  );
  const upData = await upRes.json();
  assert.equal(upRes.status, 200);
  assert.equal(upData.uploaded, 4);
  assert.equal(upData.tileCount, 4);

  // Non-owner upload blocked (403)
  const bobUp = await worldmapFn.POST(
    makeReq('https://openvoxel.space.fast/api/worldmap', 'POST', {
      action: 'upload_tiles',
      worldId: 'alice_overworld',
      tiles: [sampleTilePayload(2, 2)]
    }, {
      Origin: 'https://openvoxel.space.fast',
      Authorization: `Bearer ${bob.token}`
    }),
    { env: { DB: db } }
  );
  assert.equal(bobUp.status, 403);

  // >32 tiles rejected (400)
  const tooMany = Array.from({ length: 33 }, (_, i) => sampleTilePayload(i, 0));
  const batchErr = await worldmapFn.POST(
    makeReq('https://openvoxel.space.fast/api/worldmap', 'POST', {
      action: 'upload_tiles',
      worldId: 'alice_overworld',
      tiles: tooMany
    }, {
      Origin: 'https://openvoxel.space.fast',
      Authorization: `Bearer ${alice.token}`
    }),
    { env: { DB: db } }
  );
  assert.equal(batchErr.status, 400);

  // Invalid base64 rejected
  const badB64 = await worldmapFn.POST(
    makeReq('https://openvoxel.space.fast/api/worldmap', 'POST', {
      action: 'upload_tiles',
      worldId: 'alice_overworld',
      tiles: [{ tx: 0, tz: 0, surface_b64: 'not!valid$base64', height_b64: 'AAAA', biome_b64: '' }]
    }, {
      Origin: 'https://openvoxel.space.fast',
      Authorization: `Bearer ${alice.token}`
    }),
    { env: { DB: db } }
  );
  assert.equal(badB64.status, 400);

  // Viewport query returns bounded subset + full manifest & bounds
  const vpRes = await worldmapFn.GET(
    makeReq('https://openvoxel.space.fast/api/worldmap?worldId=alice_overworld&minTx=0&maxTx=1&minTz=0&maxTz=1'),
    { env: { DB: db } }
  );
  const vpData = await vpRes.json();
  assert.equal(vpRes.status, 200);
  assert.equal(vpData.tiles.length, 3);
  assert.equal(vpData.manifest.length, 4);
  assert.deepEqual(vpData.bounds, { minTx: 0, maxTx: 5, minTz: 0, maxTz: 5 });
  assert.equal(vpData.world.tileCount, 4);

  // Invalid viewport bounds rejected
  const badVp = await worldmapFn.GET(
    makeReq('https://openvoxel.space.fast/api/worldmap?worldId=alice_overworld&minTx=10&maxTx=2&minTz=0&maxTz=1'),
    { env: { DB: db } }
  );
  assert.equal(badVp.status, 400);
});

await test('Marker validation (icon allowlist, hex color, XSS handling, 50-cap, delete)', async () => {
  // Invalid icon rejected
  const badIcon = await worldmapFn.POST(
    makeReq('https://openvoxel.space.fast/api/worldmap', 'POST', {
      action: 'upsert_marker',
      worldId: 'alice_overworld',
      label: 'Dragon Lair',
      icon: 'dragon',
      x: 10, y: 64, z: 10,
      color: '#ff0000'
    }, {
      Origin: 'https://openvoxel.space.fast',
      Authorization: `Bearer ${alice.token}`
    }),
    { env: { DB: db } }
  );
  assert.equal(badIcon.status, 400);

  // Invalid hex color rejected
  const badColor = await worldmapFn.POST(
    makeReq('https://openvoxel.space.fast/api/worldmap', 'POST', {
      action: 'upsert_marker',
      worldId: 'alice_overworld',
      label: 'Castle',
      icon: 'castle',
      x: 10, y: 64, z: 10,
      color: 'red;background:url(javascript:alert(1))'
    }, {
      Origin: 'https://openvoxel.space.fast',
      Authorization: `Bearer ${alice.token}`
    }),
    { env: { DB: db } }
  );
  assert.equal(badColor.status, 400);

  // Valid marker with XSS-like label string (stored safely as plain text; length-capped; escaped on render)
  const xssLabel = '<img src=x onerror=alert(1)> Base';
  const okMk = await worldmapFn.POST(
    makeReq('https://openvoxel.space.fast/api/worldmap', 'POST', {
      action: 'upsert_marker',
      worldId: 'alice_overworld',
      label: xssLabel,
      icon: 'home',
      x: 15, y: 70, z: -8,
      color: '#55ff55'
    }, {
      Origin: 'https://openvoxel.space.fast',
      Authorization: `Bearer ${alice.token}`
    }),
    { env: { DB: db } }
  );
  const okMkData = await okMk.json();
  assert.equal(okMk.status, 201);
  const firstMarkerId = okMkData.marker.id;

  // Non-owner cannot add or delete markers
  const bobMk = await worldmapFn.POST(
    makeReq('https://openvoxel.space.fast/api/worldmap', 'POST', {
      action: 'delete_marker',
      worldId: 'alice_overworld',
      id: firstMarkerId
    }, {
      Origin: 'https://openvoxel.space.fast',
      Authorization: `Bearer ${bob.token}`
    }),
    { env: { DB: db } }
  );
  assert.equal(bobMk.status, 403);

  // Fill up to 50 markers total (we already have 1 -> add 49 more)
  for (let i = 0; i < 49; i++) {
    const r = await worldmapFn.POST(
      makeReq('https://openvoxel.space.fast/api/worldmap', 'POST', {
        action: 'upsert_marker',
        worldId: 'alice_overworld',
        label: `Town ${i + 1}`,
        icon: i % 2 === 0 ? 'village' : 'mine',
        x: i * 10, y: 64, z: i * -5,
        color: '#ffd54f'
      }, {
        Origin: 'https://openvoxel.space.fast',
        Authorization: `Bearer ${alice.token}`
      }),
      { env: { DB: db } }
    );
    assert.equal(r.status, 201);
  }

  // 51st marker must be rejected with MARKER_LIMIT
  const capRes = await worldmapFn.POST(
    makeReq('https://openvoxel.space.fast/api/worldmap', 'POST', {
      action: 'upsert_marker',
      worldId: 'alice_overworld',
      label: 'Overflow Marker',
      icon: 'pin',
      x: 0, y: 64, z: 0,
      color: '#ffffff'
    }, {
      Origin: 'https://openvoxel.space.fast',
      Authorization: `Bearer ${alice.token}`
    }),
    { env: { DB: db } }
  );
  const capData = await capRes.json();
  assert.equal(capRes.status, 400);
  assert.equal(capData.code, 'MARKER_LIMIT');

  // Owner deletes first marker -> succeeds and frees slot
  const delRes = await worldmapFn.POST(
    makeReq('https://openvoxel.space.fast/api/worldmap', 'POST', {
      action: 'delete_marker',
      worldId: 'alice_overworld',
      id: firstMarkerId
    }, {
      Origin: 'https://openvoxel.space.fast',
      Authorization: `Bearer ${alice.token}`
    }),
    { env: { DB: db } }
  );
  assert.equal(delRes.status, 200);
});

await test('Live pin heartbeat validation and 90-second stale pin expiry', async () => {
  // Invalid coordinate rejected
  const badPin = await worldmapFn.POST(
    makeReq('https://openvoxel.space.fast/api/worldmap', 'POST', {
      action: 'heartbeat_pin',
      worldId: 'alice_overworld',
      x: 999999999, y: 70, z: 0, yaw: 0, dimension: 'overworld'
    }, {
      Origin: 'https://openvoxel.space.fast',
      Authorization: `Bearer ${alice.token}`
    }),
    { env: { DB: db } }
  );
  assert.equal(badPin.status, 400);

  // Valid heartbeat for Alice and Bob
  const pAlice = await worldmapFn.POST(
    makeReq('https://openvoxel.space.fast/api/worldmap', 'POST', {
      action: 'heartbeat_pin',
      worldId: 'alice_overworld',
      x: 34.5, y: 72, z: -19.25, yaw: 1.57, dimension: 'overworld'
    }, {
      Origin: 'https://openvoxel.space.fast',
      Authorization: `Bearer ${alice.token}`
    }),
    { env: { DB: db } }
  );
  assert.equal(pAlice.status, 200);

  const pBob = await worldmapFn.POST(
    makeReq('https://openvoxel.space.fast/api/worldmap', 'POST', {
      action: 'heartbeat_pin',
      worldId: 'alice_overworld',
      x: -10, y: 65, z: 22, yaw: 0.2, dimension: 'nether'
    }, {
      Origin: 'https://openvoxel.space.fast',
      Authorization: `Bearer ${bob.token}`
    }),
    { env: { DB: db } }
  );
  assert.equal(pBob.status, 200);

  // Both pins returned when fresh
  const freshRes = await worldmapFn.GET(
    makeReq('https://openvoxel.space.fast/api/worldmap?worldId=alice_overworld'),
    { env: { DB: db } }
  );
  const freshData = await freshRes.json();
  assert.equal(freshData.pins.length, 2);

  // Age Bob's pin past 90 seconds (120s old) -> must be excluded from GET
  const pinsTbl = db._tables.get('ov_map_pins');
  const bobRow = pinsTbl.rows.find((r) => r.user_id === bob.user.id);
  bobRow.updated_at = Date.now() - 120000;

  const afterExpiryRes = await worldmapFn.GET(
    makeReq('https://openvoxel.space.fast/api/worldmap?worldId=alice_overworld'),
    { env: { DB: db } }
  );
  const afterExpiry = await afterExpiryRes.json();
  assert.equal(afterExpiry.pins.length, 1);
  assert.equal(afterExpiry.pins[0].username, 'AliceBuilder');
});

await test('Strict CORS allowlist, CSRF origin/Sec-Fetch-Site checks, security headers & safe 500s', async () => {
  // Allowed production origin
  const okCors = await worldmapFn.OPTIONS(
    makeReq('https://openvoxel.space.fast/api/worldmap', 'OPTIONS', null, {
      Origin: 'https://openvoxel.space.fast'
    })
  );
  assert.equal(okCors.status, 204);
  assert.equal(okCors.headers.get('Access-Control-Allow-Origin'), 'https://openvoxel.space.fast');
  assert.equal(okCors.headers.get('X-Content-Type-Options'), 'nosniff');
  assert.equal(okCors.headers.get('X-Frame-Options'), 'DENY');
  assert.equal(okCors.headers.get('Referrer-Policy'), 'strict-origin-when-cross-origin');

  // Allowed localhost origin
  const localCors = await worldmapFn.GET(
    makeReq('https://openvoxel.space.fast/api/worldmap', 'GET', null, {
      Origin: 'http://127.0.0.1:8788'
    }),
    { env: { DB: db } }
  );
  assert.equal(localCors.headers.get('Access-Control-Allow-Origin'), 'http://127.0.0.1:8788');

  // Evil origin omitted from CORS on GET
  const evilGet = await worldmapFn.GET(
    makeReq('https://openvoxel.space.fast/api/worldmap', 'GET', null, {
      Origin: 'https://evil-attacker.example'
    }),
    { env: { DB: db } }
  );
  assert.equal(evilGet.headers.get('Access-Control-Allow-Origin'), null);

  // Evil Origin rejected with 403 on POST
  const evilPost = await worldmapFn.POST(
    makeReq('https://openvoxel.space.fast/api/worldmap', 'POST', {
      action: 'register_world',
      worldId: 'csrf_test'
    }, {
      Origin: 'https://evil-attacker.example',
      Authorization: `Bearer ${alice.token}`
    }),
    { env: { DB: db } }
  );
  assert.equal(evilPost.status, 403);

  // Cross-site Sec-Fetch-Site without allowed origin rejected with 403 on POST
  const csrfFetchSite = await worldmapFn.POST(
    makeReq('https://openvoxel.space.fast/api/worldmap', 'POST', {
      action: 'register_world',
      worldId: 'csrf_test_2'
    }, {
      'Sec-Fetch-Site': 'cross-site',
      Authorization: `Bearer ${alice.token}`
    }),
    { env: { DB: db } }
  );
  assert.equal(csrfFetchSite.status, 403);

  // Broken DB returns generic 500 without leaking raw err.message
  const brokenDb = {
    prepare() {
      return {
        bind() { return this; },
        async run() { throw new Error('SENSITIVE_MYSQL_CREDENTIALS_LEAK_12345'); },
        async first() { throw new Error('SENSITIVE_MYSQL_CREDENTIALS_LEAK_12345'); },
        async all() { throw new Error('SENSITIVE_MYSQL_CREDENTIALS_LEAK_12345'); }
      };
    }
  };
  const errRes = await worldmapFn.GET(
    makeReq('https://openvoxel.space.fast/api/worldmap'),
    { env: { DB: brokenDb } }
  );
  assert.equal(errRes.status, 500);
  const errBody = await errRes.text();
  assert.ok(!errBody.includes('SENSITIVE_MYSQL_CREDENTIALS_LEAK_12345'), '500 response leaked raw error!');
});

// -----------------------------------------------------------------------------
// 3. Client Module (src/worldmap.js) Encoder/Decoder & Sync Integration Tests
// -----------------------------------------------------------------------------
await test('src/worldmap.js chunk encoder/decoder roundtrip, biome tints, XSS escHtml & syncNow', async () => {
  const sandbox = {
    window: {},
    globalThis: {},
    console,
    Date,
    Math,
    Uint8Array,
    Int32Array,
    Map,
    Set,
    Promise,
    setTimeout,
    clearTimeout,
    setInterval,
    clearInterval
  };
  sandbox.window = sandbox;
  sandbox.globalThis = sandbox;
  vm.createContext(sandbox);

  const registrySrc = fs.readFileSync(path.join(ROOT, 'src/registry.js'), 'utf8');
  const worldmapSrc = fs.readFileSync(path.join(ROOT, 'src/worldmap.js'), 'utf8');
  vm.runInContext(registrySrc, sandbox, { filename: 'src/registry.js' });
  vm.runInContext(worldmapSrc, sandbox, { filename: 'src/worldmap.js' });

  const WM = sandbox.MC.WorldMap;
  const BLK = sandbox.MC.BLOCKS;
  const BIO = sandbox.MC.BIOMES;
  assert.ok(WM, 'MC.WorldMap must be exported');

  // Verify escHtml neutralizes XSS payloads
  const escaped = WM.escHtml('<script>alert("xss")</script>&\'');
  assert.equal(escaped, '&lt;script&gt;alert(&quot;xss&quot;)&lt;/script&gt;&amp;&#39;');

  // Build synthetic 16x16x128 chunk with diverse biomes & heights
  const blocks = new Uint8Array(16 * 128 * 16);
  const meta = new Uint8Array(16 * 128 * 16);
  const biomes = new Uint8Array(16 * 16);
  const setBlk = (lx, y, lz, id) => {
    blocks[(y << 8) | (lz << 4) | lx] = id;
  };

  for (let lz = 0; lz < 16; lz++) {
    for (let lx = 0; lx < 16; lx++) {
      const cell = (lz << 4) | lx;
      if (lx < 4) {
        // Ocean column: sand seafloor at y=37, water from y=38..44 (depth 7)
        biomes[cell] = BIO.OCEAN;
        setBlk(lx, 37, lz, BLK.SAND);
        for (let y = 38; y <= 44; y++) setBlk(lx, y, lz, BLK.WATER);
      } else if (lx < 8) {
        // Plains grass at y=60 with tall grass on top (tall grass must be ignored!)
        biomes[cell] = BIO.PLAINS;
        setBlk(lx, 60, lz, BLK.GRASS);
        setBlk(lx, 61, lz, BLK.TALL_GRASS);
      } else if (lx < 12) {
        // Cherry Grove leaves at y=72
        biomes[cell] = BIO.CHERRY_GROVE;
        setBlk(lx, 72, lz, BLK.CHERRY_LEAVES);
      } else {
        // Snowy mountain peak at y=98
        biomes[cell] = BIO.MOUNTAINS;
        setBlk(lx, 98, lz, BLK.SNOW);
      }
    }
  }

  const chunk = { cx: -2, cz: 3, dimension: 'overworld', blocks, meta, biomes, generated: true, modified: false };
  const encoded = WM.encodeChunkTile(chunk);
  assert.equal(encoded.tx, -2);
  assert.equal(encoded.tz, 3);
  assert.ok(encoded.surface_b64.length > 0);
  assert.ok(encoded.height_b64.length > 0);
  assert.ok(encoded.biome_b64.length > 0);

  // Roundtrip decode from base64 strings only
  const decoded = WM.decodeTile({
    tx: encoded.tx,
    tz: encoded.tz,
    surface_b64: encoded.surface_b64,
    height_b64: encoded.height_b64,
    biome_b64: encoded.biome_b64
  });

  // Verify Ocean cell (lx=1, lz=1)
  const oceanIdx = (1 << 4) | 1;
  assert.equal(decoded.heights[oceanIdx], 44);
  assert.equal(decoded.waterDepths[oceanIdx], 7);
  assert.equal(decoded.biomes[oceanIdx], BIO.OCEAN);
  // Blue channel dominates water color
  assert.ok(decoded.surfaceRgb[oceanIdx * 3 + 2] > decoded.surfaceRgb[oceanIdx * 3]);

  // Verify Plains Grass cell (lx=5, lz=2): Tall grass ignored, height=60, green dominates
  const plainsIdx = (2 << 4) | 5;
  assert.equal(decoded.heights[plainsIdx], 60);
  assert.equal(decoded.waterDepths[plainsIdx], 0);
  assert.equal(decoded.biomes[plainsIdx], BIO.PLAINS);
  assert.ok(decoded.surfaceRgb[plainsIdx * 3 + 1] > decoded.surfaceRgb[plainsIdx * 3]);

  // Verify Cherry Leaves cell (lx=9, lz=3): pink tint (R > G)
  const cherryIdx = (3 << 4) | 9;
  assert.equal(decoded.heights[cherryIdx], 72);
  assert.equal(decoded.biomes[cherryIdx], BIO.CHERRY_GROVE);
  assert.ok(decoded.surfaceRgb[cherryIdx * 3] > 220);

  // Verify Mountain Snow peak (lx=14, lz=4): height=98, bright white
  const snowIdx = (4 << 4) | 14;
  assert.equal(decoded.heights[snowIdx], 98);
  assert.ok(decoded.surfaceRgb[snowIdx * 3] > 235 && decoded.surfaceRgb[snowIdx * 3 + 2] > 240);

  // End-to-end syncNow directly into functions/api/worldmap.js handler!
  WM.configure({
    apiBase: 'https://openvoxel.space.fast',
    getAuthToken: () => alice.token,
    getUser: () => alice.user,
    fetchFn: async (url, init) => {
      const req = new Request(url, {
        method: init.method || 'GET',
        headers: Object.assign({ Origin: 'https://openvoxel.space.fast' }, init.headers || {}),
        body: init.body
      });
      if ((init.method || 'GET') === 'POST') {
        return worldmapFn.POST(req, { env: { DB: db } });
      }
      return worldmapFn.GET(req, { env: { DB: db } });
    }
  });

  const fakeWorld = {
    seed: 777888,
    worldMode: 'default',
    dimension: 'overworld',
    chunks: new Map([['-2,3', chunk]])
  };
  const fakeGame = {
    currentWorldMeta: { id: 'client_synced_world', name: 'Synced Kingdom', seed: 777888 },
    world: fakeWorld,
    player: { x: -24, y: 65, z: 52, yaw: 0.75, spawnPos: { x: 0, z: 0 } }
  };

  const syncRes = await WM.syncNow(fakeGame, { forcePin: true });
  assert.equal(syncRes.ok, true);
  assert.equal(syncRes.uploaded, 1);

  // Confirm server stored the synced tile & live pin!
  const verifyRes = await worldmapFn.GET(
    makeReq('https://openvoxel.space.fast/api/worldmap?worldId=client_synced_world'),
    { env: { DB: db } }
  );
  const verifyData = await verifyRes.json();
  assert.equal(verifyRes.status, 200);
  assert.equal(verifyData.world.name, 'Synced Kingdom');
  assert.equal(verifyData.tiles.length, 1);
  assert.equal(verifyData.tiles[0].tx, -2);
  assert.equal(verifyData.tiles[0].tz, 3);
  assert.equal(verifyData.pins.length, 1);
  assert.equal(verifyData.pins[0].username, 'AliceBuilder');
});

// -----------------------------------------------------------------------------
// 4. map.html Static Sanity & Security Checks
// -----------------------------------------------------------------------------
await test('map.html static sanity checks (zero CDN deps, dual-mode, API, XSS safety, CTA)', async () => {
  const htmlPath = path.join(ROOT, 'map.html');
  assert.ok(fs.existsSync(htmlPath), 'map.html must exist');
  const html = fs.readFileSync(htmlPath, 'utf8');

  assert.ok(html.startsWith('<!DOCTYPE html>'), 'Must start with <!DOCTYPE html>');
  assert.ok(html.includes('</html>'), 'Must have closing </html>');

  // Zero external CDN links / scripts / stylesheets
  assert.ok(!/<script[^>]+src\s*=\s*["']https?:\/\//i.test(html), 'Must not load external scripts');
  assert.ok(!/<link[^>]+href\s*=\s*["']https?:\/\//i.test(html), 'Must not load external stylesheets');
  assert.ok(!/@import\s+url\(\s*["']?https?:\/\//i.test(html), 'Must not import external CSS');

  // Required features present
  assert.ok(html.includes('/api/worldmap'), 'Must query /api/worldmap');
  assert.ok(html.includes('renderTopDown') && html.includes('renderIsometric3D'), 'Must include both Top-Down & Isometric 3D renderers');
  assert.ok(html.includes('escHtml('), 'Must use escHtml for XSS escaping');
  assert.ok(html.includes('visibilityState'), 'Must guard 10s live refresh with document.visibilityState');
  assert.ok(html.includes('href="/"') && html.includes('Play OpenVoxel'), 'Must include Play OpenVoxel button linking to /');

  // Verify inline script parses cleanly with Node VM
  const scriptMatch = html.match(/<script>([\s\S]*?)<\/script>/);
  assert.ok(scriptMatch && scriptMatch[1], 'Must contain inline portal script');
  new vm.Script(scriptMatch[1], { filename: 'map.html' });
});

console.log(`\nResults: ${passed} passed, ${failed} failed`);
if (failed > 0) {
  process.exit(1);
}
